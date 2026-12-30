"""LumaPDF signature requests (served at /api/sign/).

The owner (signed in, see account.py) uploads a PDF, marks where each person signs, and gives each person's email
plus the last 4 characters of their Emirates ID or passport. Each person gets a private link by email only; the link
opens the document after those 4 characters are typed. When everybody has signed, the server
  1. stamps the signatures on the page,  2. adds a signing record,  3. seals the file (PAdES signature that forbids changes).

  who signed      private link (sent only to their email) + ID characters + time, IP address and device in the record
  what was signed SHA-256 of the document, printed in the record; the seal breaks if one byte of the finished file changes

Kept in the data volume, never in the repo: the seal's private key, documents, requests. The ID characters are stored only as a
keyed hash: wiped when a request is cancelled, declined or expires, and deleted with a finished one. Links are stored as hashes too, so a lost link is replaced, not looked up.
Finished, declined, cancelled and expired requests are deleted after KEEP_DAYS.
"""
import base64, datetime, hashlib, hmac, html, io, json, os, re, secrets, shutil, sqlite3, threading, time
import pymupdf
from PIL import Image
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from flask import Blueprint, g, jsonify, make_response, request, send_file
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import fields as sigfields, signers as hk, timestamps
import account, mailer

HOME = os.path.join(account.HOME, "sign")
SITE = os.environ.get("SIGN_SITE", "https://lumapdf.ailona.io")
TSA = os.environ.get("SIGN_TSA", "http://timestamp.digicert.com")        # independent clock for the seal; optional
MB = 1024 * 1024
MAX_PDF, MAX_PAGES, MAX_SIGNERS, MAX_FIELDS = 25 * MB, 200, 6, 60
TRIES, PASS_MINUTES, KEEP_DAYS, ATTACH_MAX = 5, 45, 30, 15 * MB
os.makedirs(HOME, mode=0o700, exist_ok=True)
bp = Blueprint("sign", __name__)
lock = threading.Lock()
err = account.err
sha = lambda b: hashlib.sha256(b if isinstance(b, bytes) else b.encode()).hexdigest()
esc = lambda s: html.escape(str(s or ""))
clean = lambda s, n: re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", " ", str(s or ""))).strip()[:n]
ID_NAME = {"eid": "Emirates ID", "passport": "passport"}


def secret():
    p = os.path.join(HOME, "secret")
    if not os.path.exists(p):
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f: f.write(secrets.token_bytes(32))
    with open(p, "rb") as f: return f.read()


KEY = secret()
mac = lambda *a: hmac.new(KEY, "|".join(map(str, a)).encode(), hashlib.sha256).hexdigest()


def connect():
    c = sqlite3.connect(os.path.join(HOME, "sign.db"), timeout=20, isolation_level=None)
    c.row_factory = sqlite3.Row
    return c


with connect() as c0:
    c0.executescript("""PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, owner TEXT, sender TEXT, title TEXT, note TEXT, status TEXT, made REAL, expires REAL, ended REAL, pages INTEGER, sha TEXT, final_sha TEXT, clock TEXT);
      CREATE TABLE IF NOT EXISTS signers(rid TEXT, idx INTEGER, name TEXT, email TEXT, id_type TEXT, pin TEXT, tries INTEGER DEFAULT 0, link TEXT, mail TEXT, status TEXT, signed REAL, ip TEXT, ua TEXT, fields TEXT, PRIMARY KEY(rid, idx));
      CREATE TABLE IF NOT EXISTS events(rid TEXT, at REAL, who TEXT, what TEXT, ip TEXT, ua TEXT);""")
c0.close()


def db():
    if "sign_db" not in g: g.sign_db = connect()
    return g.sign_db


@bp.teardown_app_request
def close_db(_):
    c = g.pop("sign_db", None)
    if c is not None: c.close()


def log(c, rid, who, what, ip="", ua=""):
    c.execute("INSERT INTO events VALUES(?,?,?,?,?,?)", (rid, time.time(), who, what, ip, ua))


def here(): return (request.headers.get("X-Client-IP") or request.remote_addr or "?")[:60], clean(request.headers.get("User-Agent"), 300)


def folder(rid): return os.path.join(HOME, "r_" + rid)
def fpath(rid, name): return os.path.join(folder(rid), name)


def device(ua):
    o = next((n for k, n in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"), ("Mac OS", "Mac"), ("Linux", "Linux")) if k in ua), "Unknown device")
    b = next((n for k, n in (("Edg", "Edge"), ("SamsungBrowser", "Samsung Internet"), ("Firefox", "Firefox"), ("CriOS", "Chrome"), ("Chrome", "Chrome"), ("Safari", "Safari")) if k in ua), "")
    return f"{b} on {o}" if b else o


def when(t, sec=False): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%d %b %Y, %H:%M" + (":%S" if sec else "") + " UTC")


# ---------- email ----------
def page_mail(title, body, button=None, foot=""):
    b = f'<p style="margin:26px 0"><a href="{esc(button[1])}" style="background:#0f9f98;color:#fff;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:999px;display:inline-block">{esc(button[0])}</a></p>' if button else ""
    return f'<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#121826;line-height:1.5"><p style="letter-spacing:2px;font-weight:bold">LUMA&bull;PDF</p><h2 style="font-size:20px;margin:18px 0 8px">{title}</h2>{body}{b}<p style="color:#5a6779;font-size:13px">{foot}</p></div>'


def deliver(rid, idx, again=False):
    """New private link for one signer, by email. Runs in the background."""
    c = connect()
    try:
        r = c.execute("SELECT * FROM requests WHERE id=? AND status='open'", (rid,)).fetchone()
        s = c.execute("SELECT * FROM signers WHERE rid=? AND idx=? AND status='waiting'", (rid, idx)).fetchone()
        if not r or not s: return
        tok = secrets.token_urlsafe(32)
        c.execute("UPDATE signers SET link=?, tries=0, mail='sending' WHERE rid=? AND idx=?", (sha(tok), rid, idx))
        url, doc = f"{SITE}/sign/#{tok}", ID_NAME[s["id_type"]]
        need = f"To open it you will need the last 4 {'digits' if s['id_type'] == 'eid' else 'characters'} of your {doc} number."
        until = f"The link works until {when(r['expires'])}. It is only for you, so please don't forward it."
        text = f"Hello {s['name']},\n\n{r['sender']} is asking you to sign: {r['title']}\n" + (f"\n{r['note']}\n" if r["note"] else "") + f"\nOpen and sign it here:\n{url}\n\n{need}\n{until}\n\nNot expecting this? Ignore this email, or reply to ask {r['sender']}."
        body = f"<p>Hello {esc(s['name'])},</p><p>{esc(r['sender'])} is asking you to sign <b>{esc(r['title'])}</b>.</p>" + (f'<p style="border-left:3px solid #ddd;padding-left:12px">{esc(r["note"])}</p>' if r["note"] else "") + f"<p>{esc(need)}</p>"
        try:
            mailer.send(s["email"], ("Reminder: " if again else "") + f"{r['sender']} asks you to sign {r['title']}", text, page_mail("A document is waiting for your signature", body, ("Open the document", url), esc(until) + f"<br>Not expecting this? Ignore this email, or reply to ask {esc(r['sender'])}."), reply_to=r["owner"], name="LumaPDF")
            c.execute("UPDATE signers SET mail='sent' WHERE rid=? AND idx=?", (rid, idx))
            log(c, rid, s["name"], f"Private link emailed to {s['email']}" + (" again; the earlier link stopped working" if again else ""))
        except Exception as e:
            print("sign mail failed:", type(e).__name__, str(e)[:200], flush=True)
            c.execute("UPDATE signers SET mail='failed' WHERE rid=? AND idx=?", (rid, idx))
            log(c, rid, s["name"], f"The email to {s['email']} could not be delivered")
    finally: c.close()


def tell_owner(c, r, subject, line):
    try: mailer.send(r["owner"], subject, line + f"\n\n{SITE}/", page_mail(esc(subject), f"<p>{esc(line)}</p>"), reply_to=r["owner"], name="LumaPDF")
    except Exception as e: print("sign mail failed:", type(e).__name__, flush=True)


def bg(fn, *a): threading.Thread(target=fn, args=a, daemon=True).start()


def bg_tell(rid, subject, line):
    c = connect()
    try:
        r = c.execute("SELECT * FROM requests WHERE id=?", (rid,)).fetchone()
        if r: tell_owner(c, r, subject, line)
    finally: c.close()


# ---------- the seal ----------
def seal_files():
    kp, cp = os.path.join(HOME, "seal.key"), os.path.join(HOME, "seal.crt")
    with lock:
        if not (os.path.exists(kp) and os.path.exists(cp)):
            k = rsa.generate_private_key(public_exponent=65537, key_size=3072)
            n = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "LumaPDF document seal"), x509.NameAttribute(x509.NameOID.ORGANIZATION_NAME, "ailona.io")])
            now = datetime.datetime.now(datetime.timezone.utc)
            crt = (x509.CertificateBuilder().subject_name(n).issuer_name(n).public_key(k.public_key()).serial_number(x509.random_serial_number())
                   .not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=3650))
                   .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
                   .add_extension(x509.KeyUsage(True, True, False, False, False, False, False, False, False), True)
                   .add_extension(x509.SubjectKeyIdentifier.from_public_key(k.public_key()), False).sign(k, hashes.SHA256()))
            with open(cp, "wb") as f: f.write(crt.public_bytes(serialization.Encoding.PEM))
            fd = os.open(kp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "wb") as f: f.write(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return kp, cp


def seal(pdf, reason):
    """Returns (sealed bytes, clock) where clock says whose time is inside: 'independent' or 'server'."""
    kp, cp = seal_files()
    signer = hk.SimpleSigner.load(kp, cp)
    meta = hk.PdfSignatureMetadata(field_name="LumaPDF seal", md_algorithm="sha256", reason=reason, name="LumaPDF document seal", certify=True,
                                   docmdp_permissions=sigfields.MDPPerm.NO_CHANGES, subfilter=sigfields.SigSeedSubFilter.PADES)
    for clock in (["independent"] if TSA else []) + ["server"]:
        try:
            ts = timestamps.HTTPTimeStamper(TSA, timeout=12) if clock == "independent" else None
            return hk.PdfSigner(meta, signer=signer, timestamper=ts).sign_pdf(IncrementalPdfFileWriter(io.BytesIO(pdf))).getvalue(), clock
        except Exception as e:
            if clock == "server": raise
            print("time stamp service not used:", type(e).__name__, str(e)[:200], flush=True)


CSS = "body{font-family:sans-serif;font-size:9.5px;color:#1a2230} h1{font-size:18px;margin:0 0 4px} h2{font-size:12px;margin:14px 0 4px} p{margin:2px 0 5px} .e{font-size:9px;margin:0 0 4px} .m{color:#5a6779} .h{font-family:monospace;font-size:8px}"


def record_pages(doc, r, people, events):
    """Signing record, added at the end of the document."""
    story = f"<h1>Signing record</h1><p class='m'>Added by LumaPDF when everybody had signed. Times are UTC, from the LumaPDF server.</p><h2>Document</h2><p><b>{esc(r['title'])}</b>, {r['pages']} page{'s' if r['pages'] != 1 else ''}</p>"
    story += f"<p>Sent by {esc(r['sender'])} ({esc(r['owner'])})</p><p>Request number {r['id']}</p><p>Fingerprint (SHA-256) of the document sent for signature:<br/><span class='h'>{r['sha'][:32]} {r['sha'][32:]}</span></p>"
    for s in people:
        story += (f"<h2>{esc(s['name'])}</h2><p>Signed {when(s['signed'], True)}</p><p>Opened with a private link sent to {esc(s['email'])}, and the last 4 characters of the {ID_NAME[s['id_type']]} number given by the sender.</p>"
                  f"<p>IP address {esc(s['ip'])}, {esc(device(s['ua']))}</p><p>Agreed to sign electronically.</p>")
    story += "<h2>What happened</h2>" + "".join(f"<p class='e'>{when(e['at'], True)} &#160; {esc(e['who'])}: {esc(e['what'])}{esc(' (IP ' + e['ip'] + ')') if e['ip'] else ''}</p>" for e in events)
    story += "<h2>How to check this file</h2><p>Open it in Adobe Acrobat Reader and look at the signature panel. The seal shows whether the file changed after it was sealed. The seal belongs to LumaPDF, not to the people who signed; who signed is shown by the steps above. This record does not show that an ID document was inspected.</p>"
    buf = io.BytesIO(); w = pymupdf.DocumentWriter(buf); st = pymupdf.Story(html=story, user_css=CSS); more = 1
    while more:
        dev = w.begin_page(pymupdf.paper_rect("a4")); more, _ = st.place(pymupdf.Rect(48, 48, 547, 794)); st.draw(dev); w.end_page()
    w.close(); buf.seek(0)
    with pymupdf.open("pdf", buf.getvalue()) as rec: doc.insert_pdf(rec)


def stamp(doc, s, png):
    """Draw one person's signature in each of their boxes. Boxes are fractions of the page as people see it."""
    im = Image.open(io.BytesIO(png)); ratio = im.width / im.height
    for f in json.loads(s["fields"]):
        p = doc[f["page"]]; W, H = p.rect.width, p.rect.height
        box = pymupdf.Rect(f["x"] * W, f["y"] * H, (f["x"] + f["w"]) * W, (f["y"] + f["h"]) * H)
        cap = min(11, box.height * .24); area = pymupdf.Rect(box.x0, box.y0, box.x1, box.y1 - cap)
        w = min(area.width, area.height * ratio); h = w / ratio
        pic = pymupdf.Rect(area.x0, area.y1 - h, area.x0 + w, area.y1)
        d = p.derotation_matrix
        p.insert_image(pic * d, stream=png, rotate=p.rotation, keep_proportion=True)
        p.insert_htmlbox(pymupdf.Rect(box.x0, box.y1 - cap, box.x1, box.y1) * d, f"<p style='margin:0;font-family:sans-serif;font-size:{cap * .72:.1f}px;color:#444;white-space:nowrap'>{when(s['signed'])} &#160; {esc(s['name'])}</p>", rotate=p.rotation, scale_low=0)


def build_final(r, people, events, original, pngs):
    with pymupdf.open("pdf", original) as doc:
        for s in people:
            for f in {f["page"] for f in json.loads(s["fields"])}: doc[f].wrap_contents()
        for s in people: stamp(doc, s, pngs[s["idx"]])
        record_pages(doc, r, people, events)
        return seal(doc.tobytes(garbage=3, deflate=True), "Sealed after everybody signed")


def finish(rid):
    """All signatures are in: build, seal, then send everyone a copy. Safe to run again after a restart."""
    c = connect()
    try:
        r = c.execute("SELECT * FROM requests WHERE id=? AND status='sealing'", (rid,)).fetchone()
        if not r: return
        people = c.execute("SELECT * FROM signers WHERE rid=? ORDER BY idx", (rid,)).fetchall()
        with open(fpath(rid, "original.pdf"), "rb") as f: original = f.read()
        if sha(original) != r["sha"]: raise RuntimeError("stored document changed")
        pngs = {}
        for s in people:
            with open(fpath(rid, f"sig{s['idx']}.png"), "rb") as f: pngs[s["idx"]] = f.read()
        out, clock = build_final(r, people, c.execute("SELECT * FROM events WHERE rid=? ORDER BY at", (rid,)).fetchall(), original, pngs)
        with open(fpath(rid, "final.tmp"), "wb") as f: f.write(out)
        os.replace(fpath(rid, "final.tmp"), fpath(rid, "final.pdf"))
        c.execute("UPDATE requests SET status='done', ended=?, final_sha=?, clock=? WHERE id=?", (time.time(), sha(out), clock, rid))
        log(c, rid, "LumaPDF", "Document sealed")
        fits, name = len(out) <= ATTACH_MAX, filename(r)
        for to in dict.fromkeys([r["owner"]] + [s["email"] for s in people]):
            line = f"Everybody has signed {r['title']}. " + ("The sealed copy is attached. Keep it: it is your original." if fits else f"The file is too big for email, so {'download it from LumaPDF' if to == r['owner'] else 'open your signing link to download it'} within {KEEP_DAYS} days.")
            fp = f"Fingerprint (SHA-256) of the sealed file: {sha(out)}"
            try:
                mailer.send(to, f"Signed: {r['title']}", f"{line}\n\n{fp}", page_mail("Everybody has signed", f"<p>{esc(line)}</p>", None, esc(fp)), reply_to=r["owner"], name="LumaPDF", files=[(name, out)] if fits else [])
                log(c, rid, "LumaPDF", f"Sealed copy emailed to {to}" if fits else f"Finished notice emailed to {to}")
            except Exception as e:
                print("sign mail failed:", type(e).__name__, str(e)[:200], flush=True); log(c, rid, "LumaPDF", f"The sealed copy could not be emailed to {to}")
    except Exception as e:
        print("sealing failed:", rid, type(e).__name__, str(e)[:300], flush=True)
        log(c, rid, "LumaPDF", "Sealing failed; it will be tried again")
    finally: c.close()


def filename(r): return (re.sub(r"[^\w._-]+", " ", re.sub(r"\.pdf$", "", r["title"], flags=re.I)).strip() or "document")[:90] + " (signed).pdf"


# ---------- owner ----------
def owner():
    s = account.who()
    return s["email"] if s else None


@bp.before_request
def gate():
    if request.path.startswith("/api/sign/requests"):
        g.me = owner()
        if not g.me: return err("Sign in to continue", 401)


def mine(rid): return db().execute("SELECT * FROM requests WHERE id=? AND owner=?", (rid, g.me)).fetchone()


def outline(r):
    people = [{k: s[k] for k in ("idx", "name", "email", "id_type", "mail", "status", "signed")} | {"locked": s["tries"] >= TRIES} for s in db().execute("SELECT * FROM signers WHERE rid=? ORDER BY idx", (r["id"],))]
    return {k: r[k] for k in ("id", "title", "status", "made", "expires", "ended", "pages")} | {"signers": people, "deletes": r["ended"] + KEEP_DAYS * 86400 if r["ended"] else None}


@bp.get("/api/sign/requests")
def listing(): return jsonify(requests=[outline(r) for r in db().execute("SELECT * FROM requests WHERE owner=? ORDER BY made DESC LIMIT 200", (g.me,)).fetchall()], keep=KEEP_DAYS)


@bp.post("/api/sign/requests")
def create():
    request.max_content_length = MAX_PDF + MB
    if mailer.status() != "ready": return err("The email service isn't ready, so links can't be sent right now.", 503)
    try: d = json.loads(request.form.get("meta", ""))
    except ValueError: d = None
    up = request.files.get("pdf")
    if not isinstance(d, dict) or not up: return err("Bad request")
    data, title, sender, note = up.read(), clean(d.get("title"), 120), clean(d.get("sender"), 80), clean(d.get("note"), 500)
    if len(data) > MAX_PDF: return err("That PDF is too big. The limit is 25 MB, so compress it first.", 413)
    if not title or not sender: return err("Add your name and a document title.")
    try:
        with pymupdf.open("pdf", data) as doc:
            if doc.needs_pass or doc.is_encrypted: return err("That PDF is password-protected.")
            pages = doc.page_count
    except Exception: return err("That PDF could not be read.")
    if not 0 < pages <= MAX_PAGES: return err(f"The limit is {MAX_PAGES} pages.")
    people, L = [], d.get("signers")
    if not isinstance(L, list) or not 0 < len(L) <= MAX_SIGNERS: return err(f"Add between 1 and {MAX_SIGNERS} people.")
    for s in L:
        if not isinstance(s, dict): return err("Bad request")
        name, email, kind, code = clean(s.get("name"), 80), clean(s.get("email"), 200).lower(), s.get("id_type"), norm(s.get("code"))
        if not name: return err("Every person needs a name.")
        if not re.fullmatch(r"[^@\s<>,;\"]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,}", email): return err(f"Check the email address for {name}.")
        if kind not in ID_NAME: return err("Choose Emirates ID or passport.")
        if not re.fullmatch(r"\d{4}" if kind == "eid" else r"[A-Z0-9]{4}", code): return err(f"Type the last 4 {'digits' if kind == 'eid' else 'characters'} of {name}'s {ID_NAME[kind]} number.")
        F = s.get("fields")
        if not isinstance(F, list) or not 0 < len(F) <= MAX_FIELDS: return err(f"Mark where {name} should sign.")
        box = []
        for f in F:
            try: b = dict(page=int(f["page"]), **{k: float(f[k]) for k in "xywh"})
            except (TypeError, KeyError, ValueError): return err("Bad signature box")
            if not (0 <= b["page"] < pages and 0 <= b["x"] and 0 <= b["y"] and .01 <= b["w"] and .005 <= b["h"] and b["x"] + b["w"] <= 1.001 and b["y"] + b["h"] <= 1.001): return err("Bad signature box")
            box.append(b)
        people.append((name, email, kind, code, box))
    if len({p[1] for p in people}) < len(people): return err("Each person needs their own email address.")
    days = d.get("days") if d.get("days") in (3, 7, 14, 30) else 14
    if shutil.disk_usage(HOME).free < 5 * 1024 * MB: return err("The server's disk is nearly full", 507)
    rid, now, c, (ip, ua) = secrets.token_hex(8), time.time(), db(), here()
    os.makedirs(folder(rid), mode=0o700)
    with open(fpath(rid, "original.pdf"), "wb") as f: f.write(data)
    c.execute("BEGIN")
    c.execute("INSERT INTO requests VALUES(?,?,?,?,?,'open',?,?,NULL,?,?,NULL,NULL)", (rid, g.me, sender, title, note, now, now + days * 86400, pages, sha(data)))
    for i, (name, email, kind, code, box) in enumerate(people):
        c.execute("INSERT INTO signers(rid,idx,name,email,id_type,pin,mail,status,fields) VALUES(?,?,?,?,?,?,'sending','waiting',?)", (rid, i, name, email, kind, mac("pin", rid, i, code), json.dumps(box)))
    log(c, rid, sender, "Request created", ip, ua)
    c.execute("COMMIT")
    for i in range(len(people)): bg(deliver, rid, i)
    return jsonify(outline(mine(rid)))


@bp.get("/api/sign/requests/<rid>")
def detail(rid):
    r = mine(rid)
    if not r: return err("That request was deleted", 404)
    return jsonify(outline(r) | {"events": [dict(at=e["at"], who=e["who"], what=e["what"]) for e in db().execute("SELECT * FROM events WHERE rid=? ORDER BY at", (rid,))]})


@bp.get("/api/sign/requests/<rid>/file")
def owner_file(rid):
    r = mine(rid)
    if not r or r["status"] != "done": return err("Not finished yet", 404)
    return send_file(fpath(rid, "final.pdf"), mimetype="application/pdf", as_attachment=True, download_name=filename(r))


@bp.post("/api/sign/requests/<rid>/again/<int:idx>")
def again(rid, idx):
    r = mine(rid)
    if not r or r["status"] != "open" or r["expires"] < time.time(): return err("This request is closed", 409)
    with lock:
        last = db().execute("SELECT MAX(at) FROM events WHERE rid=? AND what LIKE 'New link asked%'", (rid,)).fetchone()[0]
        if last and time.time() - last < 30: return err("Wait half a minute before sending again.", 429)
        s = db().execute("SELECT * FROM signers WHERE rid=? AND idx=? AND status='waiting'", (rid, idx)).fetchone()
        if not s: return err("That person has already signed", 409)
        log(db(), rid, r["sender"], f"New link asked for {s['name']}")
        db().execute("UPDATE signers SET mail='sending' WHERE rid=? AND idx=?", (rid, idx))
    bg(deliver, rid, idx, True)
    return jsonify(ok=True)


def close(c, rid, status):
    """Ends an open request. Only one caller can win. The ID hashes go at once."""
    if c.execute("UPDATE requests SET status=?, ended=? WHERE id=? AND status='open'", (status, time.time(), rid)).rowcount != 1: return False
    c.execute("UPDATE signers SET pin='', link='' WHERE rid=?", (rid,))
    return True


@bp.post("/api/sign/requests/<rid>/cancel")
def cancel(rid):
    r = mine(rid)
    if not r or not close(db(), rid, "cancelled"): return err("This request is already closed", 409)
    log(db(), rid, r["sender"], "Request cancelled")
    return jsonify(ok=True)


def wipe(c, rid):
    for t, k in (("events", "rid"), ("signers", "rid"), ("requests", "id")): c.execute(f"DELETE FROM {t} WHERE {k}=?", (rid,))
    shutil.rmtree(folder(rid), ignore_errors=True)


@bp.delete("/api/sign/requests/<rid>")
def delete(rid):
    r = mine(rid)
    if not r: return err("gone", 404)
    if r["status"] in ("open", "sealing"): return err("Cancel the request first", 409)
    wipe(db(), rid)
    return jsonify(ok=True)


# ---------- the person signing ----------
def norm(code): return re.sub(r"[^A-Z0-9]", "", str(code or "").upper())


def visitor():
    """The signer behind the private link, or an answer explaining why it can't be used."""
    tok = request.headers.get("X-Sign-Link", "")
    s = db().execute("SELECT * FROM signers WHERE link=?", (sha(tok),)).fetchone() if len(tok) > 20 else None
    r = s and db().execute("SELECT * FROM requests WHERE id=?", (s["rid"],)).fetchone()
    if not r: return None, None, err("This link no longer works. It may have been replaced, cancelled or finished. Ask the sender for a new one.", 410)
    if r["status"] == "open" and r["expires"] < time.time(): return None, None, err("This link has expired. Ask the sender for a new one.", 410)
    return r, s, None


def passed(r, s):
    t = request.headers.get("X-Sign-Pass", "").split(".")
    return len(t) == 2 and t[0].isdigit() and int(t[0]) > time.time() and hmac.compare_digest(t[1], mac("pass", r["id"], s["idx"], s["link"], t[0]))


def inside():
    r, s, no = visitor()
    if no is None and not passed(r, s): no = err("Type your 4 characters again to continue", 401)
    return r, s, no


@bp.get("/api/sign/me")
def me():
    r, s, no = visitor()
    if no is not None: return no
    return jsonify(name=s["name"], sender=r["sender"], id_type=s["id_type"], locked=s["tries"] >= TRIES, status=s["status"], request=r["status"])


@bp.post("/api/sign/me/open")
def unlock():
    r, s, no = visitor()
    if no is not None: return no
    ip, ua = here()
    code = norm((request.get_json(force=True, silent=True) or {}).get("code"))
    if len(code) != 4: return err("Type 4 characters")
    with lock:                                             # one at a time, so parallel guesses can't beat the limit
        if db().execute("UPDATE signers SET tries=tries+1 WHERE rid=? AND idx=? AND link=? AND tries<?", (r["id"], s["idx"], s["link"], TRIES)).rowcount != 1:
            return err("Too many wrong tries, so this link is locked. Ask the sender for a new one.", 423)
        good = hmac.compare_digest(s["pin"], mac("pin", r["id"], s["idx"], code))
        left = TRIES - db().execute("SELECT tries FROM signers WHERE rid=? AND idx=?", (r["id"], s["idx"])).fetchone()[0]
        if good: db().execute("UPDATE signers SET tries=0 WHERE rid=? AND idx=?", (r["id"], s["idx"]))
        log(db(), r["id"], s["name"], f"{ID_NAME[s['id_type']]} characters matched; document opened" if good else "Wrong ID characters typed" + ("; link locked" if not left else ""), ip, ua)
    if not good:
        if left: return err(f"That doesn't match. {left} {'tries' if left > 1 else 'try'} left.", 401)
        bg(bg_tell, r["id"], f"Signing link locked: {r['title']}", f"{s['name']}'s link was locked after {TRIES} wrong tries. If it was really them, send a new link from LumaPDF.")
        return err("Too many wrong tries, so this link is locked. Ask the sender for a new one.", 423)
    exp = int(time.time() + PASS_MINUTES * 60)
    return jsonify({"pass": f"{exp}.{mac('pass', r['id'], s['idx'], s['link'], exp)}", "title": r["title"], "sender": r["sender"], "note": r["note"], "name": s["name"], "status": s["status"], "request": r["status"], "fields": json.loads(s["fields"]),
                    "others": [o["name"] for o in db().execute("SELECT name FROM signers WHERE rid=? AND idx<>? ORDER BY idx", (r["id"], s["idx"]))]})


@bp.get("/api/sign/me/pdf")
def signer_pdf():
    r, s, no = inside()
    if no is not None: return no
    done = r["status"] == "done"
    return send_file(fpath(r["id"], "final.pdf" if done else "original.pdf"), mimetype="application/pdf", as_attachment=done, download_name=filename(r))


def read_png(data):
    raw = base64.b64decode(str(data or "").split(",")[-1], validate=True)
    if not 0 < len(raw) <= 2 * MB: raise ValueError
    im = Image.open(io.BytesIO(raw))
    if im.format not in ("PNG", "JPEG") or im.width * im.height > 12_000_000: raise ValueError
    im = im.convert("RGBA")
    if im.getchannel("A").getextrema()[1] < 20: raise ValueError                          # nothing drawn
    white = Image.new("RGBA", im.size, (255, 255, 255, 255)); white.alpha_composite(im)
    if white.convert("L").getextrema()[0] > 170: raise ValueError                         # can't be seen on paper
    im.thumbnail((1400, 700)); out = io.BytesIO(); im.save(out, "PNG", optimize=True)
    return out.getvalue()


@bp.post("/api/sign/me/sign")
def do_sign():
    request.max_content_length = 4 * MB
    r, s, no = inside()
    if no is not None: return no
    d = request.get_json(force=True, silent=True) or {}
    if d.get("agree") is not True: return err("Tick the box to agree first")
    try: png = read_png(d.get("image"))
    except Exception: return err("Add your signature first")
    ip, ua = here(); c = db(); rid = r["id"]
    with lock:
        if c.execute("SELECT status FROM requests WHERE id=?", (rid,)).fetchone()[0] != "open": return err("This request is closed", 409)
        if s["status"] != "waiting": return err("You have already signed this", 409)
        with open(fpath(rid, f"sig{s['idx']}.png"), "wb") as f: f.write(png)
        if c.execute("UPDATE signers SET status='signed', signed=?, ip=?, ua=? WHERE rid=? AND idx=? AND status='waiting' AND link=?", (time.time(), ip, ua, rid, s["idx"], s["link"])).rowcount != 1: return err("This link was replaced. Use the newest email.", 409)
        log(c, rid, s["name"], "Agreed to sign electronically and signed", ip, ua)
        last = not c.execute("SELECT 1 FROM signers WHERE rid=? AND status<>'signed'", (rid,)).fetchone()
        if last: c.execute("UPDATE requests SET status='sealing' WHERE id=? AND status='open'", (rid,))
    if last: bg(finish, rid)
    return jsonify(ok=True, last=last)


@bp.post("/api/sign/me/decline")
def decline():
    r, s, no = inside()
    if no is not None: return no
    why = clean((request.get_json(force=True, silent=True) or {}).get("why"), 300)
    with lock:
        if s["status"] != "waiting" or not close(db(), r["id"], "declined"): return err("This request is closed", 409)
    log(db(), r["id"], s["name"], "Declined to sign" + (f": {why}" if why else ""), *here())
    bg(bg_tell, r["id"], f"Declined: {r['title']}", f"{s['name']} declined to sign." + (f" Reason: {why}" if why else ""))
    return jsonify(ok=True)


# ---------- upkeep ----------
def tidy():
    c, now = connect(), time.time()
    try:
        for r in c.execute("SELECT * FROM requests WHERE status='open' AND expires<?", (now,)).fetchall():
            if close(c, r["id"], "expired"): log(c, r["id"], "LumaPDF", "The request expired"); tell_owner(c, r, f"Expired: {r['title']}", "Not everybody signed in time, so the signing links stopped working.")
        for r in c.execute("SELECT id FROM requests WHERE status NOT IN ('open','sealing') AND ended<?", (now - KEEP_DAYS * 86400,)).fetchall(): wipe(c, r["id"])
        for r in c.execute("SELECT id FROM requests WHERE status='sealing'").fetchall():
            t = c.execute("SELECT MAX(at) FROM events WHERE rid=?", (r["id"],)).fetchone()[0] or 0
            if now - t > 240: finish(r["id"])
        for s in c.execute("SELECT s.rid, s.idx FROM signers s JOIN requests r ON r.id=s.rid WHERE r.status='open' AND s.mail='sending' AND s.status='waiting' AND r.made<?", (now - 240,)).fetchall(): deliver(s["rid"], s["idx"])
    finally: c.close()


def selftest():
    """Signs, seals and re-checks a sample document, then changes one byte to prove that the change is noticed."""
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko_certvalidator import ValidationContext
    d = pymupdf.open(); d.new_page().insert_text((72, 90), "LumaPDF self test"); raw = d.tobytes(); d.close()
    im = io.BytesIO(); Image.new("RGBA", (300, 100), (20, 40, 160, 255)).save(im, "PNG"); now = time.time()
    r = dict(id="selftest", title="Self test", sender="LumaPDF", owner="-", pages=1, sha=sha(raw))
    s = dict(idx=0, name="Ñandú محمد", email="-", id_type="eid", signed=now, ip="-", ua="", fields=json.dumps([dict(page=0, x=.1, y=.2, w=.3, h=.07)]))
    out, clock = build_final(r, [s], [dict(at=now, who="LumaPDF", what="Self test", ip="")], raw, {0: im.getvalue()})
    from pyhanko.keys import load_cert_from_pemder
    vc = lambda: ValidationContext(trust_roots=[load_cert_from_pemder(seal_files()[1])], allow_fetching=False)

    def intact(b):
        try: st = validate_pdf_signature(PdfFileReader(io.BytesIO(b)).embedded_signatures[0], vc()); return bool(st.intact and st.valid)
        except Exception: return False
    bad = bytearray(out); bad[len(raw) // 3] ^= 1
    return dict(ok=intact(out) and not intact(bytes(bad)), clock=clock)
