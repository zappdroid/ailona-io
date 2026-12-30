"""Sends mail straight from this server as <LM_MAIL_FROM>, signed with DKIM.

Needs two DNS records on the sender's domain (status() says which are missing, dns_records() gives the values):
  SPF   says this server may send for the domain
  DKIM  holds the public half of the signing key; the private half is created here and stays in the data volume
"""
import email.message, email.utils, os, re, smtplib, ssl, time
import dkim, dns.resolver
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

FROM = os.environ.get("LM_MAIL_FROM", "login@ailona.io")
DOMAIN = FROM.split("@")[1]
IP = os.environ.get("LM_MAIL_IP", "191.215.49.4")
HELO = os.environ.get("LM_MAIL_HELO", "srv2268656.hstgr.cloud")   # the VPS's own name, matching its reverse DNS
SELECTOR = "luma"
TEST = os.environ.get("LM_MAIL_TEST", "")                          # host:port of a local test server
KEY = os.path.join(os.environ.get("MOTION_HOME", "/tmp/lumamotion-home"), "dkim.pem")
dnsr = dns.resolver.Resolver(configure=False); dnsr.nameservers = ["1.1.1.1", "8.8.8.8"]; dnsr.lifetime = 8


def key():
    if not os.path.exists(KEY):
        os.makedirs(os.path.dirname(KEY), exist_ok=True)
        k = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        fd = os.open(KEY, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f: f.write(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()))
    with open(KEY, "rb") as f: return f.read()


def public():
    pem = serialization.load_pem_private_key(key(), None).public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    return "".join(pem.strip().split("\n")[1:-1])


def dns_records():
    return [("TXT", "@", f"v=spf1 ip4:{IP} ~all"), ("TXT", f"{SELECTOR}._domainkey", f"v=DKIM1; k=rsa; p={public()}")]


def txt(name):
    try: return [b"".join(r.strings).decode("utf-8", "replace") for r in dnsr.resolve(name, "TXT")]
    except (dns.resolver.NXDOMAIN, dns.resolver.NoAnswer): return []


seen = {"at": 0, "is": ""}


def status():
    if TEST: return "ready"
    if time.time() - seen["at"] < (3600 if seen["is"] == "ready" else 20): return seen["is"]
    try:
        miss = []
        if not any(t.startswith("v=spf1") and f"ip4:{IP}" in t for t in txt(DOMAIN)): miss.append("SPF")
        if not any(public() in re.sub(r"\s", "", t) for t in txt(f"{SELECTOR}._domainkey.{DOMAIN}")): miss.append("DKIM")
        r = "waiting for DNS: " + ", ".join(miss) if miss else "ready"
    except Exception as e: r = "DNS check failed: " + type(e).__name__
    seen.update({"at": time.time(), "is": r})
    return r


def port_open():
    try:
        with smtplib.SMTP("gmail-smtp-in.l.google.com", 25, local_hostname=HELO, timeout=15) as s: return s.noop()[0] == 250
    except Exception as e: return type(e).__name__


def send(to, subject, text, html, reply_to, name="LumaMotion", files=()):
    m = email.message.EmailMessage()
    m["From"], m["To"], m["Subject"], m["Reply-To"] = f"{name} <{FROM}>", to, subject, reply_to
    m["Date"], m["Message-ID"], m["Auto-Submitted"] = email.utils.formatdate(), email.utils.make_msgid(domain=DOMAIN), "auto-generated"
    m.set_content(text); m.add_alternative(html, subtype="html")
    for fn, data in files: m.add_attachment(data, maintype="application", subtype="pdf", filename=fn)
    raw = re.sub(rb"\r?\n", b"\r\n", m.as_bytes())
    raw = dkim.sign(raw, SELECTOR.encode(), DOMAIN.encode(), key(), include_headers=[b"from", b"to", b"subject", b"date", b"message-id", b"reply-to"]) + raw
    if TEST: hosts = [TEST.split(":")]
    else: hosts = [(str(r.exchange).rstrip("."), 25) for r in sorted(dnsr.resolve(to.split("@")[1], "MX"), key=lambda r: r.preference)][:3]
    last = None
    for host, port in hosts:
        try:
            s = smtplib.SMTP(local_hostname=HELO, timeout=20)
            s.connect(host if TEST else str(dnsr.resolve(host, "A")[0]), int(port))       # IPv4, the address in the SPF record
            s._host = host
            s.ehlo()
            if s.has_extn("starttls"): s.starttls(context=ssl.create_default_context()); s.ehlo()
            s.sendmail(FROM, [to], raw); s.quit()
            return
        except smtplib.SMTPResponseException as e:
            last = e
            if e.smtp_code >= 500: break
        except Exception as e: last = e
    raise last
