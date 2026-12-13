"""LumaMonitor ingest + API.

Receives the official OpenTelemetry (OTLP/HTTP) feeds that Claude Code and OpenAI Codex
(CLI and the Codex inside the ChatGPT desktop app) already emit, keeps one row per model
request in SQLite, and serves a small JSON API for the dashboard.

  POST /otlp/v1/logs      usage events (JSON or protobuf, optionally gzip)  <- the one that matters
  POST /otlp/v1/metrics   accepted and ignored (counters would double-count the log events)
  POST /otlp/v1/traces    accepted and ignored
  GET  /api/monitor/...   dashboard API (Bearer key)

One key protects everything. Set LUMAMONITOR_KEY, or leave it unset and a key is generated
on first start, saved to /data/ingest.key and printed to the container log.
"""
import gzip
import json
import os
import secrets
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask, g, jsonify, request

DATA = Path(os.environ.get("LUMAMONITOR_DATA", "/data"))
DATA.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA / "lumamonitor.db"
HERE = Path(__file__).parent

app = Flask(__name__)


# ---------------------------------------------------------------- key

def _load_key():
    env = os.environ.get("LUMAMONITOR_KEY", "").strip()
    if env:
        return env
    f = DATA / "ingest.key"
    if f.exists():
        return f.read_text().strip()
    k = "lm_" + secrets.token_urlsafe(24)
    try:
        fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as fh:
            fh.write(k)
    except FileExistsError:  # another gunicorn worker won the race
        return f.read_text().strip()
    print(f"[lumamonitor] generated key: {k}  (saved to {f})", flush=True)
    return k


KEY = _load_key()
if os.environ.get("LUMAMONITOR_KEY", "").strip():
    print("[lumamonitor] key in use: from LUMAMONITOR_KEY", flush=True)
else:
    print(f"[lumamonitor] key in use: {KEY}  (from {DATA / 'ingest.key'})", flush=True)


def _authorized():
    h = request.headers.get("Authorization", "")
    tok = h[7:].strip() if h.lower().startswith("bearer ") else h.strip()
    tok = tok or request.headers.get("X-LumaMonitor-Key", "")
    return bool(tok) and secrets.compare_digest(tok, KEY)


# ---------------------------------------------------------------- db

SCHEMA = """
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY,
  ts REAL NOT NULL,
  source TEXT NOT NULL,          -- claude_code | codex | claude_desktop | other
  client TEXT,                   -- cli, desktop app, vscode ... when the feed says
  session_id TEXT,
  prompt_id TEXT,
  model TEXT,
  input_tokens INTEGER DEFAULT 0,
  output_tokens INTEGER DEFAULT 0,
  cache_read_tokens INTEGER DEFAULT 0,
  cache_write_tokens INTEGER DEFAULT 0,
  reasoning_tokens INTEGER DEFAULT 0,
  cost_usd REAL,                 -- as reported by the tool (Claude Code reports it)
  duration_ms REAL,
  event TEXT,
  fingerprint TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS usage_ts ON usage(ts);
CREATE INDEX IF NOT EXISTS usage_session ON usage(session_id);
CREATE TABLE IF NOT EXISTS session_meta (
  session_id TEXT PRIMARY KEY,
  label TEXT,
  client_tag TEXT,
  merged_into TEXT,
  hidden INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS manual (
  id INTEGER PRIMARY KEY,
  ts REAL NOT NULL,
  source TEXT NOT NULL,
  label TEXT,
  client_tag TEXT,
  tokens INTEGER DEFAULT 0,
  cost_usd REAL DEFAULT 0,
  note TEXT
);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS raw (
  id INTEGER PRIMARY KEY,
  ts REAL NOT NULL,
  path TEXT,
  service TEXT,
  event TEXT,
  attrs TEXT
);
"""


def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH, timeout=15)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA journal_mode=WAL")
    return g.db


@app.teardown_appcontext
def _close(_exc):
    d = g.pop("db", None)
    if d is not None:
        d.close()


with sqlite3.connect(DB_PATH) as _c:
    _c.executescript(SCHEMA)


# ---------------------------------------------------------------- pricing / plans

DEFAULT_SETTINGS = json.loads((HERE / "defaults.json").read_text())


def get_settings():
    rows = db().execute("SELECT k, v FROM settings").fetchall()
    s = json.loads(json.dumps(DEFAULT_SETTINGS))
    for r in rows:
        try:
            s[r["k"]] = json.loads(r["v"])
        except ValueError:
            pass
    return s


def price_for(model, pricing):
    """Longest matching prefix in the pricing table (USD per million tokens)."""
    m = (model or "").lower()
    best, best_len = None, -1
    for prefix, rates in pricing.items():
        p = prefix.lower()
        if not m.startswith(p) or len(p) <= best_len:
            continue
        nxt = m[len(p):len(p) + 1]
        if nxt and (nxt == "." or nxt.isdigit()):  # "gpt-5" must not swallow "gpt-5.6"
            continue
        best, best_len = rates, len(p)
    return best


def row_cost(r, pricing):
    """(cost, estimated?) — the tool's own figure when it gave one, else the table."""
    if r["cost_usd"] is not None:
        return r["cost_usd"], False
    rates = price_for(r["model"], pricing)
    if not rates:
        return 0.0, True
    M = 1_000_000
    c = (r["input_tokens"] * rates.get("input", 0)
         + r["output_tokens"] * rates.get("output", 0)
         + r["reasoning_tokens"] * rates.get("output", 0) * (0 if rates.get("reasoning_in_output", True) else 1)
         + r["cache_read_tokens"] * rates.get("cache_read", rates.get("input", 0))
         + r["cache_write_tokens"] * rates.get("cache_write", rates.get("input", 0))) / M
    return c, True


# ---------------------------------------------------------------- OTLP decoding

def _body_bytes():
    data = request.get_data()
    if request.headers.get("Content-Encoding", "").lower() == "gzip" or data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return data


def _decode_logs(data):
    """Return OTLP ExportLogsServiceRequest as a dict in OTLP/JSON shape."""
    ctype = request.headers.get("Content-Type", "").lower()
    if "json" in ctype or data[:1] in (b"{", b"["):
        return json.loads(data)
    from google.protobuf.json_format import MessageToDict
    from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import ExportLogsServiceRequest
    msg = ExportLogsServiceRequest()
    msg.ParseFromString(data)
    return MessageToDict(msg)


def _anyvalue(v):
    if not isinstance(v, dict):
        return v
    for k in ("stringValue", "string_value"):
        if k in v:
            return v[k]
    for k in ("intValue", "int_value"):
        if k in v:
            try:
                return int(v[k])
            except (TypeError, ValueError):
                return v[k]
    for k in ("doubleValue", "double_value"):
        if k in v:
            return float(v[k])
    for k in ("boolValue", "bool_value"):
        if k in v:
            return bool(v[k])
    if "arrayValue" in v:
        return [_anyvalue(x) for x in v["arrayValue"].get("values", [])]
    if "kvlistValue" in v:
        return _attrs(v["kvlistValue"].get("values", []))
    return None


def _attrs(lst):
    return {a.get("key"): _anyvalue(a.get("value")) for a in (lst or []) if a.get("key")}


def _num(d, *keys):
    for k in keys:
        if k in d and d[k] not in (None, ""):
            try:
                return float(d[k])
            except (TypeError, ValueError):
                pass
    return None


def _first(d, *keys):
    for k in keys:
        if d.get(k) not in (None, ""):
            return str(d[k])
    return None


IN_KEYS = ("input_tokens", "input_token_count", "gen_ai.usage.input_tokens", "prompt_tokens")
OUT_KEYS = ("output_tokens", "output_token_count", "gen_ai.usage.output_tokens", "completion_tokens")
CR_KEYS = ("cache_read_tokens", "cached_token_count", "cached_input_tokens", "cache_read_input_tokens")
CW_KEYS = ("cache_creation_tokens", "cache_creation_input_tokens", "cache_write_tokens")
RS_KEYS = ("reasoning_token_count", "reasoning_tokens", "reasoning_output_tokens")


def _source(service, event, attrs):
    s = (service or "").lower()
    e = (event or "").lower()
    if "claude" in s or e.startswith("claude_code"):
        # The Claude desktop app runs Claude Code underneath; its entrypoint tells them apart.
        ep = str(attrs.get("entrypoint") or attrs.get("app.entrypoint") or attrs.get("terminal.type") or "").lower()
        if "desktop" in ep:
            return "claude_desktop"
        return "claude_code"
    if "codex" in s or e.startswith("codex"):
        return "codex"
    return "other"


def _extract(rec, res_attrs, service):
    """One usage row from one log record, or None if it isn't a model-request event."""
    attrs = {**res_attrs, **_attrs(rec.get("attributes"))}
    body = _anyvalue(rec.get("body")) if rec.get("body") else None
    event = _first(attrs, "event.name", "event.kind_name") or rec.get("eventName") or (body if isinstance(body, str) else None)

    # Codex logs every streamed SSE event; only response.completed carries the totals.
    kind = attrs.get("event.kind")
    if kind and kind != "response.completed":
        return None, attrs, event

    inp, out = _num(attrs, *IN_KEYS), _num(attrs, *OUT_KEYS)
    if inp is None and out is None:
        return None, attrs, event

    ns = rec.get("timeUnixNano") or rec.get("observedTimeUnixNano")
    ts = int(ns) / 1e9 if ns and int(ns) > 0 else time.time()
    if attrs.get("event.timestamp"):
        try:
            ts = datetime.fromisoformat(str(attrs["event.timestamp"]).replace("Z", "+00:00")).timestamp()
        except ValueError:
            pass

    src = _source(service, event, attrs)
    row = {
        "ts": ts,
        "source": src,
        "client": _first(attrs, "originator", "session_source", "entrypoint", "terminal.type"),
        "session_id": _first(attrs, "session.id", "conversation.id", "thread.id", "thread_id"),
        "prompt_id": _first(attrs, "prompt.id", "turn.id", "response.id"),
        "model": _first(attrs, "model", "gen_ai.request.model", "gen_ai.response.model"),
        "input_tokens": int(inp or 0),
        "output_tokens": int(out or 0),
        "cache_read_tokens": int(_num(attrs, *CR_KEYS) or 0),
        "cache_write_tokens": int(_num(attrs, *CW_KEYS) or 0),
        "reasoning_tokens": int(_num(attrs, *RS_KEYS) or 0),
        "cost_usd": _num(attrs, "cost_usd", "cost"),
        "duration_ms": _num(attrs, "duration_ms"),
        "event": event,
    }
    # Codex counts cached tokens inside input_token_count; store them once.
    if src == "codex" and row["cache_read_tokens"] and row["input_tokens"] >= row["cache_read_tokens"]:
        row["input_tokens"] -= row["cache_read_tokens"]
    if not any(row[k] for k in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens")):
        return None, attrs, event
    row["fingerprint"] = "|".join(str(row[k]) for k in (
        "source", "session_id", "prompt_id", "model", "input_tokens", "output_tokens",
        "cache_read_tokens", "cache_write_tokens")) + "|" + str(ns or row["ts"])
    return row, attrs, event


COLS = ("ts", "source", "client", "session_id", "prompt_id", "model", "input_tokens", "output_tokens",
        "cache_read_tokens", "cache_write_tokens", "reasoning_tokens", "cost_usd", "duration_ms", "event", "fingerprint")


@app.post("/otlp/v1/logs")
def otlp_logs():
    if not _authorized():
        return jsonify(error="unauthorized"), 401
    try:
        payload = _decode_logs(_body_bytes())
    except Exception as exc:  # noqa: BLE001
        return jsonify(error=f"could not decode OTLP logs: {exc}"), 400

    d = db()
    stored = 0
    raw_rows = []
    for rl in payload.get("resourceLogs", payload.get("resource_logs", [])):
        res_attrs = _attrs((rl.get("resource") or {}).get("attributes"))
        service = res_attrs.get("service.name", "")
        for sl in rl.get("scopeLogs", rl.get("scope_logs", [])):
            for rec in sl.get("logRecords", sl.get("log_records", [])):
                row, attrs, event = _extract(rec, res_attrs, service)
                # keep a small sample of what arrives, for checking field names (never prompt text)
                safe = {k: v for k, v in attrs.items() if "prompt" not in k.lower() or k in ("prompt.id", "prompt_length")}
                raw_rows.append((time.time(), "logs", service, event, json.dumps(safe)[:4000]))
                if row:
                    cur = d.execute(
                        f"INSERT OR IGNORE INTO usage ({','.join(COLS)}) VALUES ({','.join('?' * len(COLS))})",
                        [row[c] for c in COLS])
                    stored += cur.rowcount
    if raw_rows:
        d.executemany("INSERT INTO raw (ts, path, service, event, attrs) VALUES (?,?,?,?,?)", raw_rows[-50:])
        d.execute("DELETE FROM raw WHERE id NOT IN (SELECT id FROM raw ORDER BY id DESC LIMIT 300)")
    d.commit()
    return jsonify(partialSuccess={}, stored=stored)


@app.post("/otlp/v1/metrics")
@app.post("/otlp/v1/traces")
def otlp_ignored():
    if not _authorized():
        return jsonify(error="unauthorized"), 401
    return jsonify(partialSuccess={})


# ---------------------------------------------------------------- dashboard API

@app.before_request
def _api_auth():
    if request.path.startswith("/api/monitor/") and request.path != "/api/monitor/health":
        if not _authorized():
            return jsonify(error="unauthorized"), 401
    return None


@app.get("/api/monitor/health")
def health():
    return jsonify(ok=True)


def _month_bounds(month):
    y, m = (int(x) for x in month.split("-"))
    start = datetime(y, m, 1, tzinfo=timezone.utc)
    end = datetime(y + (m == 12), m % 12 + 1, 1, tzinfo=timezone.utc)
    return start.timestamp(), end.timestamp()


@app.get("/api/monitor/summary")
def summary():
    month = request.args.get("month") or datetime.now(timezone.utc).strftime("%Y-%m")
    tz_off = int(request.args.get("tz", "0"))  # minutes east of UTC, for day buckets
    start, end = _month_bounds(month)
    start -= tz_off * 60
    end -= tz_off * 60
    s = get_settings()
    pricing = s["pricing"]
    d = db()

    meta = {r["session_id"]: dict(r) for r in d.execute("SELECT * FROM session_meta")}
    rows = d.execute("SELECT * FROM usage WHERE ts >= ? AND ts < ? ORDER BY ts", (start, end)).fetchall()

    tasks, by_source, by_day, by_model = {}, {}, {}, {}
    totals = dict(input=0, output=0, cache_read=0, cache_write=0, reasoning=0, cost=0.0, cost_estimated=0.0, requests=0)
    unpriced = set()
    for r in rows:
        cost, est = row_cost(r, pricing)
        if est and r["cost_usd"] is None and not price_for(r["model"], pricing):
            unpriced.add(r["model"] or "?")
        sid = r["session_id"] or f"nosession-{r['source']}-{int(r['ts'] // 3600)}"
        m = meta.get(sid, {})
        while m.get("merged_into"):
            sid = m["merged_into"]
            m = meta.get(sid, {})
        if m.get("hidden"):
            continue
        t = tasks.setdefault(sid, dict(
            session_id=sid, label=m.get("label"), client_tag=m.get("client_tag"), source=r["source"],
            client=r["client"], models=set(), start=r["ts"], end=r["ts"], requests=0, input=0, output=0,
            cache_read=0, cache_write=0, reasoning=0, cost=0.0, estimated=False, prompts=set(), manual=False))
        t["models"].add(r["model"] or "?")
        t["end"] = max(t["end"], r["ts"])
        t["requests"] += 1
        if r["prompt_id"]:
            t["prompts"].add(r["prompt_id"])
        for k, col in (("input", "input_tokens"), ("output", "output_tokens"), ("cache_read", "cache_read_tokens"),
                       ("cache_write", "cache_write_tokens"), ("reasoning", "reasoning_tokens")):
            t[k] += r[col]
            totals[k] += r[col]
        t["cost"] += cost
        t["estimated"] |= est
        totals["cost"] += cost
        totals["requests"] += 1
        if est:
            totals["cost_estimated"] += cost
        tok = r["input_tokens"] + r["output_tokens"] + r["cache_read_tokens"] + r["cache_write_tokens"]
        bs = by_source.setdefault(r["source"], dict(tokens=0, cost=0.0, requests=0))
        bs["tokens"] += tok
        bs["cost"] += cost
        bs["requests"] += 1
        day = datetime.fromtimestamp(r["ts"] + tz_off * 60, timezone.utc).strftime("%Y-%m-%d")
        bd = by_day.setdefault(day, {})
        bd[r["source"]] = bd.get(r["source"], 0.0) + cost
        bm = by_model.setdefault(r["model"] or "?", dict(tokens=0, cost=0.0, source=r["source"]))
        bm["tokens"] += tok
        bm["cost"] += cost

    for mrow in d.execute("SELECT * FROM manual WHERE ts >= ? AND ts < ?", (start, end)):
        sid = f"manual-{mrow['id']}"
        tasks[sid] = dict(
            session_id=sid, label=mrow["label"], client_tag=mrow["client_tag"], source=mrow["source"], client="manual",
            models={"estimate"}, start=mrow["ts"], end=mrow["ts"], requests=0, input=mrow["tokens"], output=0,
            cache_read=0, cache_write=0, reasoning=0, cost=mrow["cost_usd"] or 0.0, estimated=True, prompts=set(),
            manual=True, note=mrow["note"])
        totals["cost"] += mrow["cost_usd"] or 0.0
        totals["cost_estimated"] += mrow["cost_usd"] or 0.0
        bs = by_source.setdefault(mrow["source"], dict(tokens=0, cost=0.0, requests=0))
        bs["tokens"] += mrow["tokens"] or 0
        bs["cost"] += mrow["cost_usd"] or 0.0
        day = datetime.fromtimestamp(mrow["ts"] + tz_off * 60, timezone.utc).strftime("%Y-%m-%d")
        by_day.setdefault(day, {})
        by_day[day][mrow["source"]] = by_day[day].get(mrow["source"], 0.0) + (mrow["cost_usd"] or 0.0)

    task_list = []
    for t in tasks.values():
        t["models"] = sorted(t["models"])
        t["prompts"] = len(t["prompts"])
        t["tokens"] = t["input"] + t["output"] + t["cache_read"] + t["cache_write"]
        task_list.append(t)
    task_list.sort(key=lambda t: t["end"], reverse=True)

    # plan comparison: API-equivalent spend per vendor vs the plan you pay for
    vendor_of = {"claude_code": "anthropic", "claude_desktop": "anthropic", "codex": "openai"}
    api_by_vendor = {}
    for src, v in by_source.items():
        ven = vendor_of.get(src, "other")
        api_by_vendor[ven] = api_by_vendor.get(ven, 0.0) + v["cost"]

    last = d.execute("SELECT MAX(ts) AS t, COUNT(*) AS n FROM usage").fetchone()
    return jsonify(
        month=month, totals=totals, by_source=by_source, by_day=by_day,
        by_model=dict(sorted(by_model.items(), key=lambda kv: -kv[1]["cost"])),
        tasks=task_list, api_by_vendor=api_by_vendor, settings=s, unpriced_models=sorted(unpriced),
        last_event=last["t"], all_time_requests=last["n"])


@app.get("/api/monitor/task/<path:sid>")
def task_detail(sid):
    pricing = get_settings()["pricing"]
    ids = [sid] + [r["session_id"] for r in db().execute("SELECT session_id FROM session_meta WHERE merged_into = ?", (sid,))]
    q = f"SELECT * FROM usage WHERE session_id IN ({','.join('?' * len(ids))}) ORDER BY ts"
    out = []
    for r in db().execute(q, ids):
        cost, est = row_cost(r, pricing)
        item = dict(r)
        item.update(cost=cost, estimated=est)
        item.pop("fingerprint", None)
        out.append(item)
    return jsonify(requests=out)


@app.post("/api/monitor/task/<path:sid>")
def task_update(sid):
    body = request.get_json(force=True) or {}
    d = db()
    if sid.startswith("manual-"):
        mid = int(sid.split("-", 1)[1])
        if body.get("delete"):
            d.execute("DELETE FROM manual WHERE id = ?", (mid,))
        else:
            for k in ("label", "client_tag"):
                if k in body:
                    d.execute(f"UPDATE manual SET {k} = ? WHERE id = ?", (body[k] or None, mid))
        d.commit()
        return jsonify(ok=True)
    d.execute("INSERT OR IGNORE INTO session_meta (session_id) VALUES (?)", (sid,))
    for k in ("label", "client_tag", "merged_into"):
        if k in body:
            val = body[k] or None
            if k == "merged_into" and val == sid:
                val = None
            d.execute(f"UPDATE session_meta SET {k} = ? WHERE session_id = ?", (val, sid))
    if "hidden" in body:
        d.execute("UPDATE session_meta SET hidden = ? WHERE session_id = ?", (1 if body["hidden"] else 0, sid))
    d.commit()
    return jsonify(ok=True)


@app.post("/api/monitor/manual")
def manual_add():
    b = request.get_json(force=True) or {}
    ts = time.time()
    if b.get("date"):
        try:
            ts = datetime.fromisoformat(b["date"]).replace(tzinfo=timezone.utc).timestamp() + 12 * 3600
        except ValueError:
            pass
    db().execute(
        "INSERT INTO manual (ts, source, label, client_tag, tokens, cost_usd, note) VALUES (?,?,?,?,?,?,?)",
        (ts, b.get("source") or "claude_desktop", b.get("label"), b.get("client_tag"),
         int(b.get("tokens") or 0), float(b.get("cost_usd") or 0), b.get("note")))
    db().commit()
    return jsonify(ok=True)


@app.post("/api/monitor/settings")
def settings_save():
    b = request.get_json(force=True) or {}
    d = db()
    for k in ("plans", "pricing"):
        if k in b:
            d.execute("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                      (k, json.dumps(b[k])))
    d.commit()
    return jsonify(ok=True, settings=get_settings())


@app.get("/api/monitor/raw")
def raw_recent():
    rows = db().execute("SELECT * FROM raw ORDER BY id DESC LIMIT 40").fetchall()
    return jsonify(events=[dict(r) | {"attrs": json.loads(r["attrs"])} for r in rows])
