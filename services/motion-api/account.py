"""Private access for LumaMotion: sign-in by emailed code, and the signed-in person's stored files and projects.

Settings come from the environment (set in Hostinger, never in this public repo):
  LM_ALLOWED      email addresses that may sign in, comma separated
  LM_MAIL_TOKEN   Hostinger Mail API token of the mailbox that sends the codes
"""
import hashlib, hmac, json, os, re, secrets, shutil, sqlite3, threading, time, urllib.request
from flask import Blueprint, g, jsonify, make_response, request, send_file

HOME = os.environ.get("MOTION_HOME", "/tmp/lumamotion-home")
FILES = os.path.join(HOME, "files")
ALLOWED = {e.strip().lower() for e in os.environ.get("LM_ALLOWED", "").split(",") if e.strip()}
MAIL_TOKEN = os.environ.pop("LM_MAIL_TOKEN", "")          # not passed on to ffmpeg and other child processes
MAIL_API = os.environ.get("LM_MAIL_API", "https://api.mail.hostinger.com")
DAYS = 7
CODE_MINUTES, TRIES = 10, 5
GB = 1024 ** 3
QUOTA = int(os.environ.get("MOTION_KEEP_GB", "40")) * GB
CHUNK = 4 * 1024 * 1024
MIME = {"mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/quicktime", "webm": "video/webm", "mkv": "video/x-matroska", "mp3": "audio/mpeg", "wav": "audio/wav", "m4a": "audio/mp4", "aac": "audio/aac",
        "ogg": "audio/ogg", "opus": "audio/ogg", "flac": "audio/flac", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp"}
COOKIE = "lm_session"
bp = Blueprint("account", __name__)
os.makedirs(FILES, exist_ok=True)
lock = threading.Lock()


def db():
    if "db" not in g:
        g.db = connect()
    return g.db


def connect():
    c = sqlite3.connect(os.path.join(HOME, "lumamotion.db"), timeout=20, isolation_level=None)
    c.row_factory = sqlite3.Row
    return c


with connect() as c0:
    c0.executescript("""PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, email TEXT, expires REAL);
      CREATE TABLE IF NOT EXISTS files(id TEXT, email TEXT, kind TEXT, ext TEXT, size INTEGER, got INTEGER, made REAL, PRIMARY KEY(email, id));
      CREATE TABLE IF NOT EXISTS projects(id TEXT, email TEXT, name TEXT, data TEXT, media TEXT, clips INTEGER, saved REAL, rev INTEGER, gone INTEGER DEFAULT 0, PRIMARY KEY(email, id));""")
c0.close()


@bp.teardown_app_request
def close_db(_):
    c = g.pop("db", None)
    if c is not None: c.close()


def err(msg, code=400, **k):
    return make_response(jsonify(error=msg, **k), code)


sha = lambda s: hashlib.sha256(s.encode()).hexdigest()


# ---------- sign in ----------
asks, sent, sent_ip = {}, [], {}                          # codes waiting to be typed; recent sends


def mail_call(path, body=None):
    r = urllib.request.Request(MAIL_API + path, data=None if body is None else json.dumps(body).encode(), method="GET" if body is None else "POST",
                               headers={"Authorization": "Bearer " + MAIL_TOKEN, "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "LumaMotion/1.0"})
    with urllib.request.urlopen(r, timeout=25) as f:
        t = f.read()
        return json.loads(t) if t else {}


def mailbox():
    d = mail_call("/api/v1/me")["data"]
    return (d.get("mailboxes") or d.get("mailBoxes"))[0]["resourceId"]


def mail_ok():
    if not MAIL_TOKEN or not ALLOWED: return "not set up"
    try: mailbox(); return "ready"
    except Exception as e: return "failing: " + type(e).__name__ + " " + str(getattr(e, "code", ""))


def send_code(to, code):
    text = f"Your LumaMotion sign-in code is {code}\n\nIt works for {CODE_MINUTES} minutes and keeps this device signed in for {DAYS} days.\nIf you didn't ask for it, ignore this email. Nobody can sign in without the code."
    html = f"""<div style="font-family:Arial,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#121826"><p style="letter-spacing:2px;font-weight:bold">LUMA&bull;MOTION</p><p>Your sign-in code:</p>
<p style="font-size:34px;font-weight:bold;letter-spacing:8px;margin:12px 0">{code}</p><p>It works for {CODE_MINUTES} minutes and keeps this device signed in for {DAYS} days.</p><p style="color:#5a6779;font-size:13px">If you didn't ask for it, ignore this email. Nobody can sign in without the code.</p></div>"""
    mail_call(f"/api/v1/mailboxes/{mailbox()}/send", dict(to=[to], displayName="LumaMotion", subject=f"{code} is your LumaMotion code", text=text, html=html))


@bp.post("/api/motion/auth/start")
def auth_start():
    email = str((request.get_json(force=True, silent=True) or {}).get("email", "")).strip().lower()
    if not re.fullmatch(r"[^@\s]{1,64}@[^@\s]{1,190}", email): return err("Type your email address")
    now, ip = time.time(), request.headers.get("X-Client-IP") or request.remote_addr or "?"
    with lock:
        for k in [k for k, a in asks.items() if a["until"] < now]: asks.pop(k)
        sent[:] = [t for t in sent if t > now - 3600]
        for k in list(sent_ip):
            sent_ip[k] = [t for t in sent_ip[k] if t > now - 3600]
            if not sent_ip[k]: sent_ip.pop(k)
        mine = sent_ip.setdefault(ip, [])
        if len(mine) >= 5 or len(sent) >= 12: return err("Too many codes were requested. Try again in an hour.", 429)
        if mine and now - mine[-1] < 30: return err("Wait half a minute before asking for another code.", 429)
        mine.append(now)
        ask, code = secrets.token_urlsafe(24), f"{secrets.randbelow(10 ** 6):06d}"
        ok = email in ALLOWED
        if ok: sent.append(now)
        asks[ask] = dict(email=email if ok else None, hash=sha(ask + code), until=now + CODE_MINUTES * 60, tries=0)
    if ok:
        try: send_code(email, code)
        except Exception as e:
            print("mail failed:", type(e).__name__, getattr(e, "code", ""), flush=True)
            asks.pop(ask, None)
            return err("The code email couldn't be sent. Try again in a minute.", 502)
    return jsonify(ask=ask)                                # same answer for every address, so nobody can probe who has access


@bp.post("/api/motion/auth/verify")
def auth_verify():
    d = request.get_json(force=True, silent=True) or {}
    ask, code = str(d.get("ask", "")), re.sub(r"\D", "", str(d.get("code", "")))
    with lock:
        a = asks.get(ask)
        if not a or a["until"] < time.time(): return err("That code has expired. Ask for a new one.", 410)
        a["tries"] += 1
        good = hmac.compare_digest(a["hash"], sha(ask + code)) and a["email"]
        if good or a["tries"] >= TRIES: asks.pop(ask)
    if not good: return err("Too many wrong tries. Ask for a new code." if a["tries"] >= TRIES else "That code isn't right", 410 if a["tries"] >= TRIES else 401)
    tok, until = secrets.token_urlsafe(32), time.time() + DAYS * 86400
    db().execute("DELETE FROM sessions WHERE expires<?", (time.time(),))
    db().execute("INSERT INTO sessions VALUES(?,?,?)", (sha(tok), a["email"], until))
    r = jsonify(email=a["email"], until=until)
    r.set_cookie(COOKIE, tok, max_age=DAYS * 86400, secure=True, httponly=True, samesite="Lax", path="/")
    return r


def who():
    t = request.cookies.get(COOKIE)
    if not t: return None
    s = db().execute("SELECT * FROM sessions WHERE hash=? AND expires>?", (sha(t), time.time())).fetchone()
    return s if s and s["email"] in ALLOWED else None


OPEN = {"/api/motion/health", "/api/motion/auth/start", "/api/motion/auth/verify"}


@bp.before_app_request
def guard():
    if request.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site"): return err("Not allowed", 403)
    if request.path.startswith("/api/motion/") and request.path not in OPEN:
        s = who()
        if not s: return err("Sign in to continue", 401)
        g.email, g.until = s["email"], s["expires"]


@bp.get("/api/motion/auth/me")
def me(): return jsonify(email=g.email, until=g.until)


@bp.post("/api/motion/auth/out")
def sign_out():
    db().execute("DELETE FROM sessions WHERE hash=?", (sha(request.cookies.get(COOKIE, "")),))
    r = jsonify(ok=True); r.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="Lax")
    return r


# ---------- files ----------
ID = re.compile(r"[a-z0-9]{8,40}")


def disk(email, fid): return os.path.join(FILES, sha(email)[:16] + "_" + fid)


def row(fid): return db().execute("SELECT * FROM files WHERE email=? AND id=?", (g.email, fid)).fetchone() if ID.fullmatch(fid) else None


def stored(fid, kinds):
    """Path of a finished stored file, for renders."""
    f = row(fid) if isinstance(fid, str) else None
    return disk(g.email, fid) if f and f["got"] == f["size"] and f["kind"] in kinds else None


def used(): return db().execute("SELECT COALESCE(SUM(size),0) FROM files").fetchone()[0]


@bp.post("/api/motion/files")
def file_new():
    d = request.get_json(force=True, silent=True) or {}
    fid, kind, size, ext = str(d.get("id", "")), d.get("kind"), d.get("size"), str(d.get("ext", "")).lower()
    if not ID.fullmatch(fid) or kind not in ("video", "audio", "image", "lut") or not isinstance(size, int) or not 0 < size <= 10 * GB: return err("Bad file")
    f = row(fid)
    if f:
        if f["size"] != size: return err("Bad file")
        return jsonify(got=f["got"], chunk=CHUNK)
    with lock:
        if used() + size > QUOTA: return err(f"Your {QUOTA // GB} GB of storage is full. Delete an old project to make room.", 507)
        if shutil.disk_usage(HOME).free - size < 8 * GB: return err("The server's disk is nearly full", 507)
        open(disk(g.email, fid), "wb").close()
        db().execute("INSERT INTO files VALUES(?,?,?,?,?,0,?)", (fid, g.email, kind, ext if ext in MIME else "", size, time.time()))
    return jsonify(got=0, chunk=CHUNK)


@bp.put("/api/motion/files/<fid>")
def file_put(fid):
    f = row(fid)
    if not f: return err("gone", 404)
    off, body = request.args.get("offset", type=int), request.get_data(cache=False)
    with lock:
        f = row(fid)
        if off != f["got"]: return err("offset", 409, got=f["got"])
        if off + len(body) > f["size"]: return err("Too many bytes")
        with open(disk(g.email, fid), "r+b") as h: h.seek(off); h.write(body)
        db().execute("UPDATE files SET got=? WHERE email=? AND id=?", (off + len(body), g.email, fid))
    return jsonify(got=off + len(body))


@bp.get("/api/motion/files/<fid>")
def file_get(fid):
    f = row(fid)
    if not f or f["got"] != f["size"]: return err("gone", 404)
    r = send_file(disk(g.email, fid), mimetype=MIME.get(f["ext"], "application/octet-stream"), conditional=True, etag=fid)
    g.cache = "private, max-age=604800"
    return r


def drop_unused(email, c, older, only=None):
    """Delete stored files that no project uses any more (only: just these ids)."""
    keep = {m for (t,) in c.execute("SELECT media FROM projects WHERE email=? AND gone=0", (email,)) for m in json.loads(t)}
    for f in c.execute("SELECT id FROM files WHERE email=? AND made<?", (email, time.time() - older)).fetchall():
        if f["id"] in keep or (only is not None and f["id"] not in only): continue
        c.execute("DELETE FROM files WHERE email=? AND id=?", (email, f["id"]))
        try: os.remove(disk(email, f["id"]))
        except OSError: pass


def tidy():
    c = connect()
    try:
        for (e,) in c.execute("SELECT DISTINCT email FROM files").fetchall(): drop_unused(e, c, 7 * 86400)
    finally: c.close()


# ---------- projects ----------
@bp.get("/api/motion/projects")
def projects():
    L = [dict(p) for p in db().execute("SELECT id,name,clips,saved,rev FROM projects WHERE email=? AND gone=0 ORDER BY saved DESC", (g.email,))]
    return jsonify(projects=L, gone=[p[0] for p in db().execute("SELECT id FROM projects WHERE email=? AND gone=1", (g.email,))], used=used(), quota=QUOTA)


@bp.get("/api/motion/projects/<pid>")
def project(pid):
    p = db().execute("SELECT * FROM projects WHERE email=? AND id=? AND gone=0", (g.email, pid)).fetchone()
    if not p: return err("That project was deleted", 404)
    return jsonify(data=json.loads(p["data"]), rev=p["rev"], files=[f["id"] for f in db().execute("SELECT id FROM files WHERE email=? AND got=size", (g.email,))])


@bp.put("/api/motion/projects/<pid>")
def project_put(pid):
    d = request.get_json(force=True, silent=True) or {}
    p = d.get("data")
    if not ID.fullmatch(pid) or not isinstance(p, dict) or p.get("id") != pid or not isinstance(p.get("media"), list) or not isinstance(p.get("clips"), list): return err("Bad project")
    media = json.dumps([m["id"] for m in p["media"] if isinstance(m, dict) and isinstance(m.get("id"), str)])
    with lock:
        old = db().execute("SELECT rev,gone FROM projects WHERE email=? AND id=?", (g.email, pid)).fetchone()
        if old and (old["gone"] or old["rev"] != d.get("rev")): return err("changed elsewhere", 409, gone=bool(old["gone"]), rev=old["rev"])
        rev = (old["rev"] if old else 0) + 1
        db().execute("INSERT OR REPLACE INTO projects VALUES(?,?,?,?,?,?,?,?,0)", (pid, g.email, str(p.get("name", ""))[:80], json.dumps(p), media, len(p["clips"]), time.time() * 1000, rev))
    return jsonify(rev=rev)


@bp.delete("/api/motion/projects/<pid>")
def project_del(pid):
    p = db().execute("SELECT media FROM projects WHERE email=? AND id=?", (g.email, pid)).fetchone()
    if not p: return err("gone", 404)
    db().execute("UPDATE projects SET gone=1,data='{}',media='[]' WHERE email=? AND id=?", (g.email, pid))
    drop_unused(g.email, db(), 0, set(json.loads(p["media"])))
    return jsonify(ok=True)
