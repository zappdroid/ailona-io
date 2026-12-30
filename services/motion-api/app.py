"""LumaMotion server tools (runs on the ailona VPS behind nginx at /api/motion/).

  POST /api/motion/upload            {kind, size}            -> {id}
  PUT  /api/motion/upload/<id>?offset=N   raw bytes (small chunks, resumable)
  POST /api/motion/render            the edit as JSON        -> {job}
  POST /api/motion/transcribe        {media, language, model} -> {job}
  GET  /api/motion/jobs/<id>         state, progress, result
  POST /api/motion/jobs/<id>/cancel
  GET  /api/motion/jobs/<id>/file    the finished video

Everything except /health and /auth needs a signed-in session: see account.py.
One job runs at a time. Files get random names and are deleted a few hours after last use.
Must run as ONE gunicorn worker with threads: the job queue lives in memory.
"""
import json, os, queue, secrets, shutil, subprocess, sys, threading, time
from flask import Flask, abort, g, jsonify, request, send_file
import render
import account
try: import sign                      # LumaPDF signature requests; its libraries arrive when the container restarts
except ImportError as e: sign = None; print("signature requests are off:", e, flush=True)

DATA = os.environ.get("MOTION_DATA", "/tmp/lumamotion")
MB = 1024 * 1024
LIMITS = {"video": 2048 * MB, "audio": 500 * MB, "image": 60 * MB, "lut": 1 * MB, "pack": 200 * MB}
STORE_MAX = int(os.environ.get("MOTION_STORE_GB", "12")) * 1024 * MB
KEEP = 3 * 3600
CHUNK = 8 * MB
MAX_QUEUE, MAX_PER_IP = 8, 2

shutil.rmtree(DATA, ignore_errors=True)
os.makedirs(DATA, exist_ok=True)
app = Flask(__name__)
app.register_blueprint(account.bp)
if sign: app.register_blueprint(sign.bp)
app.config["MAX_CONTENT_LENGTH"] = CHUNK + MB
media, jobs, waiting, lock = {}, {}, queue.Queue(), threading.Lock()


def bad(msg, code=400):
    r = jsonify(error=msg); r.status_code = code; abort(r)


def client_ip():
    # nginx sets X-Client-IP from what Traefik saw
    return request.headers.get("X-Client-IP") or request.remote_addr or "?"


@app.after_request
def headers(resp):
    resp.headers["Cache-Control"] = g.get("cache", "no-store")
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


@app.get("/api/motion/health")
def health():
    try:
        import importlib.util
        whisper = importlib.util.find_spec("faster_whisper") is not None
    except Exception:
        whisper = False
    return jsonify(ok=True, transcribe=whisper, queued=waiting.qsize(), mail=account.mail_ok(), selftest=SELFTEST)   # public: no personal details here


@app.post("/api/motion/upload")
def new_upload():
    d = request.get_json(force=True, silent=True) or {}
    kind, size = d.get("kind"), d.get("size")
    if kind not in LIMITS or not isinstance(size, int) or size <= 0: bad("Bad upload request")
    if size > LIMITS[kind]: bad(f"That file is too big for the server (limit {LIMITS[kind] // MB} MB)", 413)
    with lock:
        if sum(m["size"] for m in media.values()) + size > STORE_MAX or shutil.disk_usage(DATA).free - size < 3 * 1024 * MB:
            bad("The server is full right now. Try again in a while, or use the browser export.", 507)
        mid = secrets.token_urlsafe(18)
        path = os.path.join(DATA, "m_" + mid)
        open(path, "wb").close()
        media[mid] = dict(kind=kind, size=size, path=path, got=0, used=time.time())
    return jsonify(id=mid, chunk=CHUNK // 2)


@app.put("/api/motion/upload/<mid>")
def put_chunk(mid):
    m = media.get(mid) or bad("Upload expired, start again", 404)
    off = request.args.get("offset", type=int)
    if off != m["got"]: return jsonify(got=m["got"]), 409
    body = request.get_data(cache=False)
    if off + len(body) > m["size"]: bad("Too many bytes")
    with open(m["path"], "r+b") as f:
        f.seek(off); f.write(body)
    m["got"], m["used"] = off + len(body), time.time()
    return jsonify(got=m["got"])


@app.get("/api/motion/upload/<mid>")
def has_upload(mid):
    m = media.get(mid) or bad("gone", 404)
    m["used"] = time.time()
    return jsonify(got=m["got"], size=m["size"])


def ready(mid, *kinds):
    kept = account.stored(mid, kinds)          # a file from the signed-in person's own storage
    if kept: return kept
    m = media.get(mid) if isinstance(mid, str) else None
    if not m or m["got"] != m["size"]: bad("A file is missing on the server, export again", 409)
    if m["kind"] not in kinds: bad("Wrong kind of file")
    m["used"] = time.time()
    return m["path"]


def enqueue(kind, spec):
    ip = client_ip()
    with lock:
        live = [j for j in jobs.values() if j["state"] in ("queued", "running")]
        if len(live) >= MAX_QUEUE: bad("The server is busy. Try again in a few minutes.", 429)
        if sum(j["ip"] == ip for j in live) >= MAX_PER_IP: bad("You already have exports running. Wait for one to finish.", 429)
        jid = secrets.token_urlsafe(18)
        jobs[jid] = dict(kind=kind, spec=spec, ip=ip, state="queued", progress=0, stage="Waiting", cancel=False, made=time.time())
    waiting.put(jid)
    return jsonify(job=jid)


@app.post("/api/motion/render")
def start_render():
    d = request.get_json(force=True, silent=True)
    if not isinstance(d, dict): bad("Bad project")
    try:
        spec = render.clean_spec(d, ready)
    except render.SpecError as e:
        bad(str(e))
    except (TypeError, AttributeError, KeyError, ValueError):
        bad("Bad project")
    return enqueue("render", spec)


@app.post("/api/motion/transcribe")
def start_transcribe():
    d = request.get_json(force=True, silent=True) or {}
    lang = d.get("language") or ""
    if lang and not (isinstance(lang, str) and lang.isalpha() and len(lang) <= 3): bad("Bad language")
    model = d.get("model") if d.get("model") in ("base", "small") else "base"
    return enqueue("transcribe", dict(path=ready(d.get("media"), "audio"), lang=lang, model=model))


@app.get("/api/motion/jobs/<jid>")
def job_state(jid):
    j = jobs.get(jid) or bad("That job is gone. The server may have restarted, so start it again.", 404)
    out = {k: j[k] for k in ("state", "progress", "stage")}
    if j["state"] == "queued":
        out["ahead"] = sum(1 for x in jobs.values() if x["state"] == "running" or (x["state"] == "queued" and x["made"] < j["made"]))
    if j["state"] == "error": out["error"] = j["error"]
    if j["state"] == "done": out.update(result=j.get("result"), size=j.get("size"))
    return jsonify(out)


@app.post("/api/motion/jobs/<jid>/cancel")
def cancel(jid):
    j = jobs.get(jid) or bad("gone", 404)
    j["cancel"] = True
    if j["state"] == "queued": j["state"] = "cancelled"
    return jsonify(ok=True)


@app.get("/api/motion/jobs/<jid>/file")
def job_file(jid):
    j = jobs.get(jid)
    if not j or j["state"] != "done" or not j.get("file"): bad("gone", 404)
    ext = j["file"].rsplit(".", 1)[-1]
    name = "".join(ch for ch in request.args.get("name", "") if ch.isalnum() or ch in " ._-").strip()[:80] or "LumaMotion"
    return send_file(j["file"], mimetype="audio/mpeg" if ext == "mp3" else "video/mp4", as_attachment=True, download_name=f"{name}.{ext}", conditional=True)


def run_transcribe(j):
    """Separate process, so the speech model's memory is given back when it finishes."""
    s = j["spec"]
    p = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "transcribe.py"), s["path"], s["model"], s["lang"]],
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    errs = []
    threading.Thread(target=lambda: errs.extend(p.stderr.readlines()[-5:]), daemon=True).start()
    result = None
    for line in p.stdout:
        if j["cancel"]: p.kill(); break
        m = json.loads(line)
        if "progress" in m: j["progress"] = m["progress"]
        if "stage" in m: j["stage"] = m["stage"]
        if "words" in m: result = m
    p.wait()
    if j["cancel"]: raise render.Cancelled()
    if result is None:
        app.logger.error("transcribe failed: %s", "".join(errs))
        raise RuntimeError("Speech recognition failed on the server")
    j["result"] = result


SELFTEST = {"started": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())}


def selftest(j, tmp):
    """Once per start: a spoken test sentence and a 5 s 1080p render. Also downloads the speech model, so the first user doesn't wait."""
    os.makedirs(tmp, exist_ok=True)
    SELFTEST["mail_port"] = account.mailer.port_open()
    for r in account.mailer.dns_records(): print("DNS record for", account.mailer.DOMAIN, *r, sep=" | ", flush=True)   # public values
    try: SELFTEST["sign"] = sign.selftest() if sign else dict(ok=False, error="not loaded")
    except Exception as e: app.logger.exception("selftest sign"); SELFTEST["sign"] = dict(ok=False, error=type(e).__name__)
    say, clip = os.path.join(tmp, "say.wav"), os.path.join(tmp, "clip.mp4")
    ff = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i"]
    try:
        t = time.time()
        subprocess.run([*ff, "testsrc2=s=1920x1080:r=30:d=5", "-f", "lavfi", "-i", "sine=440:d=5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", clip], check=True, timeout=120)
        spec = render.clean_spec(dict(w=1920, h=1080, fps=30, dur=5, tracks=[dict(clips=[dict(kind="video", dur=5, media="x", sw=1920, sh=1080, tout=dict(type="dissolve", dur=1))])]), lambda *_: clip)
        t = time.time()
        out = render.run(dict(spec=spec, cancel=False), os.path.join(tmp, "r"))
        SELFTEST["render"] = dict(ok=os.path.getsize(out) > 10000, seconds=round(time.time() - t, 1), video="5 s 1080p")
    except Exception as e:
        app.logger.exception("selftest render"); SELFTEST["render"] = dict(ok=False, error=type(e).__name__)
    try:
        subprocess.run([*ff, "flite=text='Welcome to Dubai Marina. This apartment has two bedrooms.':voice=slt", "-ar", "16000", "-ac", "1", say], check=True, timeout=60)
        for model in ("base", "small"):
            t = time.time()
            q = dict(spec=dict(path=say, model=model, lang="en"), cancel=False)
            run_transcribe(q)
            SELFTEST["speech_" + model] = dict(ok=True, heard=" ".join(w["w"] for w in q["result"]["words"]), seconds=round(time.time() - t, 1))
    except Exception as e:
        app.logger.exception("selftest speech"); SELFTEST["speech"] = dict(ok=False, error=type(e).__name__)


def worker():
    while True:
        jid = waiting.get()
        j = jobs.get(jid)
        if not j or j["state"] != "queued": continue
        j["state"] = "running"
        try:
            if j["kind"] == "render":
                j["file"] = render.run(j, os.path.join(DATA, "j_" + jid))
                j["size"] = os.path.getsize(j["file"])
            elif j["kind"] == "selftest":
                selftest(j, os.path.join(DATA, "j_" + jid))
                shutil.rmtree(os.path.join(DATA, "j_" + jid), ignore_errors=True)
            else:
                run_transcribe(j)
            j["progress"], j["state"] = 1, "done"
        except render.Cancelled:
            j["state"] = "cancelled"
        except Exception as e:
            app.logger.exception("job failed")
            j["error"] = str(e) if isinstance(e, (render.SpecError, RuntimeError)) else "The render failed on the server"
            j["state"] = "error"
        j["ended"] = time.time()
        if j["state"] != "done": shutil.rmtree(os.path.join(DATA, "j_" + jid), ignore_errors=True)


def cleaner():
    while True:
        time.sleep(300)
        for part in filter(None, (account, sign)):
            try: part.tidy()
            except Exception: app.logger.exception("tidy")
        now = time.time()
        busy = any(j["state"] in ("queued", "running") for j in jobs.values())
        for jid, j in list(jobs.items()):
            if j["state"] not in ("queued", "running") and now - j.get("ended", j["made"]) > KEEP:
                shutil.rmtree(os.path.join(DATA, "j_" + jid), ignore_errors=True); jobs.pop(jid, None)
        if not busy:
            for mid, m in list(media.items()):
                if now - m["used"] > KEEP:
                    media.pop(mid, None)
                    try: os.remove(m["path"])
                    except OSError: pass


if os.environ.get("HF_HOME"):   # only on the server
    enqueue_self = secrets.token_urlsafe(18)
    jobs[enqueue_self] = dict(kind="selftest", spec=None, ip="-", state="queued", progress=0, stage="Self test", cancel=False, made=time.time())
    waiting.put(enqueue_self)
threading.Thread(target=worker, daemon=True).start()
threading.Thread(target=cleaner, daemon=True).start()
