"""Turns a LumaMotion edit into a finished file.

Each clip is decoded by its own ffmpeg process (trim, speed, frame rate, colour LUT), frames are
composited here with OpenCV using the same rules as the browser preview (sites/lumamotion/js/core.js
`layersAt` and the shader in engine.js: keep the three in step), then encoded by one ffmpeg.
"""
import json, math, os, re, subprocess
import cv2
import numpy as np
from PIL import Image, ImageFilter, ImageOps

Image.MAX_IMAGE_PIXELS = 120_000_000
cv2.setNumThreads(2)
SR = 48000
MAX_SECONDS = 45 * 60
# only real media containers: no playlists or concat scripts that could point at other files
SAFE = ["-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,mp4,m4a,matroska,webm,avi,mp3,wav,ogg,flac,aac,mpegts,mpeg,asf"]
TRANS = {"dissolve", "dip", "wipe", "slide", "zoom"}


class SpecError(Exception): pass
class Cancelled(Exception): pass


def num(v, lo, hi, d):
    try: v = float(v)
    except (TypeError, ValueError): return d
    return min(hi, max(lo, v)) if math.isfinite(v) else d


RANGE = dict(x=(-5, 5, 0), y=(-5, 5, 0), scale=(0, 20, 1), rot=(-3600, 3600, 0), op=(0, 1, 1), vol=(0, 4, 1))


def clean_spec(d, ready):
    """Checks every value from the browser; nothing it sends reaches an ffmpeg command as text."""
    W, H = int(num(d.get("w"), 64, 2560, 1280)) // 2 * 2, int(num(d.get("h"), 64, 2560, 720)) // 2 * 2
    if W * H > 2560 * 1440: raise SpecError("That size is too big for the server")
    s = dict(w=W, h=H, fps=int(num(d.get("fps"), 10, 60, 30)), quality=d.get("quality") if d.get("quality") in ("small", "good", "best") else "good",
             format="mp3" if d.get("format") == "mp3" else "mp4", loud=bool(d.get("loud")), dur=num(d.get("dur"), 0, 1e6, 0), t0=num(d.get("from"), 0, 1e6, 0), tracks=[], captions=[], pack=None)
    bg = str(d.get("bg") or "#000000")
    s["bg"] = hex_rgb(bg)
    if s["dur"] < .04: raise SpecError("The timeline is empty")
    if s["dur"] > MAX_SECONDS: raise SpecError(f"The server renders up to {MAX_SECONDS // 60} minutes per export")
    count = 0
    for tr in (d.get("tracks") or [])[:40]:
        clips = []
        for c in tr.get("clips") or []:
            count += 1
            if count > 2500: raise SpecError("Too many clips for one export")
            kind = c.get("kind")
            if kind not in ("video", "audio", "image", "color", "adjust"): raise SpecError("Unknown clip type")
            o = dict(kind=kind, start=num(c.get("start"), 0, 1e6, 0), dur=num(c.get("dur"), 0, 1e6, 0), speed=num(c.get("speed"), .1, 8, 1),
                     sw=num(c.get("sw"), 1, 16384, W), sh=num(c.get("sh"), 1, 16384, H), flip=bool(c.get("flip")), clean=bool(c.get("clean")),
                     fi=num(c.get("fi"), 0, 60, 0), fo=num(c.get("fo"), 0, 60, 0), blend=c.get("blend") if c.get("blend") in ("screen", "multiply", "add") else "normal")
            o["in"] = num(c.get("in"), 0, 1e6, 0)
            if o["dur"] <= 0: continue
            if kind == "adjust": pass
            elif kind == "color": o["rgb"] = hex_rgb(str(c.get("color")))
            else: o["path"] = ready(c.get("media"), *(("video", "audio") if kind == "audio" else (kind,)))
            p, kf = c.get("p") or {}, c.get("kf") or {}
            o["p"] = {k: num(p.get(k), *r) for k, r in RANGE.items()}
            o["kf"] = {k: sorted(((num(q.get("t"), -1e6, 1e6, 0), num(q.get("v"), *r)) for q in kf[k][:3000]), key=lambda q: q[0]) for k, r in RANGE.items() if kf.get(k)}
            cr = c.get("crop") or {}
            o["crop"] = [num(cr.get(k), 0, .95, 0) for k in "ltrb"]
            for k in ("tin", "tout"):
                t = c.get(k) or {}
                o[k] = (t["type"], num(t.get("dur"), .02, 30, .5)) if t.get("type") in TRANS else None
            if c.get("lut"): o["lut"] = ready(c["lut"], "lut")
            ky = c.get("key") or {}
            if ky.get("on"): o["key"] = (hex_rgb(str(ky.get("color"))), num(ky.get("sim"), .01, 1, .15), num(ky.get("blend"), 0, 1, .08))
            clips.append(o)
        clips.sort(key=lambda c: c["start"])
        s["tracks"].append(dict(video=not tr.get("audioOnly") and not tr.get("hide"), audio=not tr.get("mute"), clips=clips))
    if d.get("captions"):
        s["pack"] = ready(d.get("pack"), "pack")
        size = os.path.getsize(s["pack"])
        for q in d["captions"][:20000]:
            o, n = int(num(q.get("o"), 0, 1e10, 0)), int(num(q.get("n"), 0, 1e8, 0))
            if o + n > size: raise SpecError("Bad captions")
            s["captions"].append((num(q.get("s"), 0, 1e6, 0), num(q.get("e"), 0, 1e6, 0), int(num(q.get("x"), 0, 8192, 0)), int(num(q.get("y"), 0, 8192, 0)), o, n))
        s["captions"].sort()
    return s


def hex_rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5)) if re.fullmatch(r"#[0-9a-fA-F]{6}", h) else (0, 0, 0)


def kfval(c, k, lt):
    """Keyframed value at clip time lt, eased between keys (same as kfval in core.js)."""
    ks = c["kf"].get(k)
    if not ks: return c["p"][k]
    if lt <= ks[0][0]: return ks[0][1]
    for (t0, v0), (t1, v1) in zip(ks, ks[1:]):
        if lt < t1:
            u = (lt - t0) / max(1e-6, t1 - t0)
            return v0 + (v1 - v0) * u * u * (3 - 2 * u)
    return ks[-1][1]


def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", *SAFE, "-show_streams", "-of", "json", path], capture_output=True, text=True, timeout=60)
    try: st = json.loads(r.stdout)["streams"]
    except Exception: st = []
    v = next((x for x in st if x["codec_type"] == "video"), None)
    return dict(video=v, audio=any(x["codec_type"] == "audio" for x in st))


class Frames:
    """Sequential frames of one clip; past the end it holds the last one."""
    def __init__(self, c, info, s, seconds, tmp):
        W, H = s["w"], s["h"]
        fit = min(W / c["sw"], H / c["sh"])
        top = max([c["p"]["scale"]] + [v for _, v in c["kf"].get("scale", [])])
        k = min(1, fit * max(top, .05))
        self.w, self.h = max(2, round(c["sw"] * k)), max(2, round(c["sh"] * k))
        self.i, self.last, self.proc = -1, None, None
        lut = f"format=gbrp,lut3d=file={c['lut_file']}," if c.get("lut_file") else ""
        if c["kind"] == "video":
            v = info["video"] or {}
            vf = ""
            if v.get("color_transfer") in ("arib-std-b67", "smpte2084"):
                vf += "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,"
            elif v.get("color_space") in (None, "unknown") and v.get("height", 0) >= 720:
                vf += "setparams=colorspace=bt709,"
            vf += f"setpts=PTS/{c['speed']:.6f},fps={s['fps']}:start_time=0,scale={self.w}:{self.h}:flags=bicubic,{lut}format=rgb24"
            self.proc = subprocess.Popen(["ffmpeg", "-v", "error", "-nostdin", *SAFE, "-ss", f"{c['in']:.6f}", "-i", c["path"], "-t", f"{seconds + .5:.4f}",
                                          "-map", "0:v:0", "-vf", vf, "-f", "rawvideo", "pipe:1"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=self.w * self.h * 3)
            self.alpha = None
        else:
            try: im = ImageOps.exif_transpose(Image.open(c["path"], formats=["PNG", "JPEG", "WEBP"])).convert("RGBA").resize((self.w, self.h), Image.LANCZOS)
            except Exception: raise SpecError("One of the images can't be read by the server")
            if lut:
                a = im.getchannel("A")
                r = subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{self.w}x{self.h}", "-i", "pipe:0", "-vf", lut + "format=rgb24", "-f", "rawvideo", "pipe:1"],
                                   input=im.convert("RGB").tobytes(), capture_output=True)
                im = Image.frombytes("RGB", (self.w, self.h), r.stdout); im.putalpha(a)
            arr = np.array(im)
            self.last, al = arr[:, :, :3].copy(), arr[:, :, 3].copy()
            self.alpha = None if al.min() == 255 else al
            self.box = None
            if self.alpha is not None:
                self.last = cv2.multiply(self.last, cv2.merge([al] * 3), scale=1 / 255)
                self.box = cv2.boundingRect(al)

    def get(self, i):
        while self.proc and self.i < i:
            buf = self.proc.stdout.read(self.w * self.h * 3)
            if len(buf) < self.w * self.h * 3: self.close(); break
            self.last = np.frombuffer(buf, np.uint8).reshape(self.h, self.w, 3); self.i += 1
        return self.last

    def close(self):
        if self.proc: self.proc.kill(); self.proc.stdout.close(); self.proc.wait(); self.proc = None


def key_table(key):
    """alpha for every (Cb, Cr) pair: same distance formula as the preview shader."""
    (r, g, b), sim, bl = key
    kb, kr = -.168736 * r - .331264 * g + .5 * b + 128, .5 * r - .418688 * g - .081312 * b + 128
    cb, cr = np.meshgrid(np.arange(256), np.arange(256), indexing="ij")
    d = np.sqrt(((cb - kb) ** 2 + (cr - kr) ** 2) / (255 ** 2 * 2))
    a = np.clip((d - sim) / max(bl, .0001), 0, 1)
    return (a * 255).astype(np.uint8), 1 if g > r and g > b else 2 if b > r and b > g else None


def blend(dst, rgb, a, op, mode):
    """rgb is premultiplied; a is None when fully opaque."""
    if op <= 0: return
    if mode == "normal" and a is None:
        if op >= .999: dst[:] = rgb
        else: cv2.addWeighted(rgb, op, dst, 1 - op, 0, dst)
        return
    if op < .999: rgb = cv2.convertScaleAbs(rgb, alpha=op)
    if mode == "add": cv2.add(dst, rgb, dst); return
    if mode == "screen": cv2.add(cv2.multiply(dst, 255 - rgb, scale=1 / 255), rgb, dst); return
    if a is None: a = np.full(rgb.shape[:2], 255, np.uint8)
    if op < .999: a = cv2.convertScaleAbs(a, alpha=op)
    under = cv2.multiply(dst, cv2.merge([255 - a] * 3), scale=1 / 255)
    cv2.add(under, cv2.multiply(dst, rgb, scale=1 / 255) if mode == "multiply" else rgb, dst)


def draw(out, c, fr, img, x, y, scale, rot, op, wipe):
    H, W = out.shape[:2]
    if op <= 0 or scale <= 0 or img is None: return
    a = fr.alpha
    h, w = img.shape[:2]
    cl, ct, cr, cb = c["crop"]
    x0, y0, x1, y1 = round(w * cl), round(h * ct), round(w * (1 - cr)), round(h * (1 - cb))
    if getattr(fr, "box", None):
        bx, by, bw, bh = fr.box
        x0, y0, x1, y1 = max(x0, bx), max(y0, by), min(x1, bx + bw), min(y1, by + bh)
    if x1 <= x0 or y1 <= y0: return
    img = img[y0:y1, x0:x1]
    if a is not None: a = a[y0:y1, x0:x1]
    if c.get("key"):
        table, ch = c["key_table"]
        ycc = cv2.cvtColor(img, cv2.COLOR_RGB2YCrCb)
        ka = table[ycc[:, :, 2], ycc[:, :, 1]]
        a = ka if a is None else cv2.multiply(a, ka, scale=1 / 255)
        if ch is not None:
            p = list(cv2.split(img)); o = [p[i] for i in range(3) if i != ch]
            p[ch] = cv2.min(p[ch], cv2.max(o[0], o[1])); img = cv2.merge(p)
        img = cv2.multiply(img, cv2.merge([ka] * 3), scale=1 / 255)
    s = min(W / c["sw"], H / c["sh"]) * scale
    sx, sy = s * c["sw"] / w * (-1 if c["flip"] else 1), s * c["sh"] / h
    r = math.radians(rot); co, si = math.cos(r), math.sin(r)
    A = np.array([[co * sx, -si * sy], [si * sx, co * sy]])
    b = np.array([W / 2 + x * W, H / 2 + y * H]) + A @ np.array([x0 - w / 2, y0 - h / 2])
    iw, ih = x1 - x0, y1 - y0
    pts = np.array([A @ np.array(p) + b for p in ((0, 0), (iw, 0), (0, ih), (iw, ih))])
    straight = abs(rot % 90) < 1e-6
    rnd = np.round if straight else (lambda v: v)
    lo, hi = np.floor(rnd(pts.min(0)) + 1e-6).astype(int), np.ceil(rnd(pts.max(0)) - 1e-6).astype(int)
    X0, Y0, X1, Y1 = max(0, lo[0]), max(0, lo[1]), min(W if wipe is None else round(W * wipe), hi[0]), min(H, hi[1])
    if X1 <= X0 or Y1 <= Y0: return
    roi = out[Y0:Y1, X0:X1]
    if straight and abs(rot % 360) < 1e-6 and sx > 0 and abs(sx - 1) < .002 and abs(sy - 1) < .002 and hi[0] - lo[0] == iw and hi[1] - lo[1] == ih:
        sl = np.s_[Y0 - lo[1]:Y1 - lo[1], X0 - lo[0]:X1 - lo[0]]
        blend(roi, img[sl], None if a is None else a[sl], op, c["blend"]); return
    M = np.column_stack([A, b + A @ np.array([.5, .5]) - .5 - np.array([X0, Y0])])
    size = (X1 - X0, Y1 - Y0)
    img2 = cv2.warpAffine(img, M, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE if straight and a is None else cv2.BORDER_CONSTANT)
    if a is None and not straight: a = np.full((ih, iw), 255, np.uint8)
    blend(roi, img2, None if a is None else cv2.warpAffine(a, M, size, flags=cv2.INTER_LINEAR), op, c["blend"])


def ease(u): return u * u * (3 - 2 * u)


def paint(out, tr, t, fps, frames_for):
    H, W = out.shape[:2]
    cl = tr["clips"]
    for i in tr["live"](t):
        c, lt = cl[i], t - cl[i]["start"]
        x, y, sc, rot, op = (kfval(c, k, lt) for k in ("x", "y", "scale", "rot", "op"))
        if c["kind"] == "adjust":                      # recolours everything painted so far
            if c["tin"] and lt < c["tin"][1]: op *= lt / c["tin"][1]
            if c["tout"] and c["dur"] - lt < c["tout"][1]: op *= max(0, (c["dur"] - lt) / c["tout"][1])
            if c.get("lut3d") and op > 0 and lt < c["dur"]: blend(out, np.asarray(Image.fromarray(out).filter(c["lut3d"])), None, op, "normal")
            continue
        wipe, after = None, 0
        fx = []
        if c["tin"] and lt < c["tin"][1]: fx.append((c["tin"][0], lt / c["tin"][1], 1))
        left = c["dur"] - lt
        if c["tout"] and not c["ext"] and left < c["tout"][1]: fx.append((c["tout"][0], max(0, left / c["tout"][1]), -1))
        for kind, u, d in fx:
            if kind == "dissolve": op *= u
            elif kind == "dip":
                if d == 1: blend(out, np.zeros_like(out), None, min(1, 2 * u), "normal"); op *= max(0, 2 * u - 1)
                else: after = 1 - u
            elif kind == "wipe": wipe = u
            elif kind == "slide": x += d * (1 - ease(u))
            elif kind == "zoom": sc *= .6 + .4 * ease(u); op *= u
        fr = frames_for(c)
        draw(out, c, fr, fr.get(round(lt * fps)), x, y, sc, rot, op, wipe)
        if after: blend(out, np.zeros_like(out), None, after, "normal")


def mix_audio(s, infos, tmp, tick):
    n = int((s["t0"] + s["dur"]) * SR) + 1
    path = os.path.join(tmp, "mix.f32")
    mix = np.memmap(path, np.float32, "w+", shape=(n, 2))
    todo = [c for tr in s["tracks"] if tr["audio"] for c in tr["clips"] if c["kind"] in ("video", "audio") and infos[c["path"]]["audio"]]
    for q, c in enumerate(todo):
        tick(q / max(1, len(todo)))
        af, sp = [], c["speed"]
        while sp > 2: af.append("atempo=2"); sp /= 2
        while sp < .5: af.append("atempo=0.5"); sp /= .5
        if abs(sp - 1) > 1e-4: af.append(f"atempo={sp:.6f}")
        if c["clean"]: af += ["highpass=f=80", "afftdn=nr=18:nf=-35:tn=1"]
        af.append(f"aresample={SR}:async=1:first_pts=0")
        p = subprocess.Popen(["ffmpeg", "-v", "error", "-nostdin", *SAFE, "-ss", f"{c['in']:.6f}", "-t", f"{c['dur'] * c['speed']:.6f}", "-i", c["path"], "-map", "0:a:0", "-af", ",".join(af),
                              "-ac", "2", "-ar", str(SR), "-f", "f32le", "pipe:1"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        pos, i0, end = 0, int(c["start"] * SR), int(c["dur"] * SR)
        while pos < end:
            buf = p.stdout.read(SR * 8 * 2)
            if not buf: break
            a = np.frombuffer(buf[:len(buf) // 8 * 8], np.float32).reshape(-1, 2)[:end - pos]
            m = min(len(a), n - i0 - pos)
            if m <= 0: break
            tt = (pos + np.arange(0, m + 480, 480)) / SR
            g = [kfval(c, "vol", t) * min(1, t / c["fi"] if c["fi"] else 1) * min(1, max(0, (c["dur"] - t) / c["fo"]) if c["fo"] else 1) for t in tt]
            env = np.interp(pos + np.arange(m), pos + np.arange(0, m + 480, 480), g).astype(np.float32)
            mix[i0 + pos:i0 + pos + m] += a[:m] * env[:, None]
            pos += m
        p.kill(); p.stdout.close(); p.wait()
    mix.flush()
    return path, bool(todo)


def run(job, tmp):
    s = job["spec"]
    os.makedirs(tmp, exist_ok=True)
    fps, W, H = s["fps"], s["w"], s["h"]
    infos = {}
    def check():
        if job["cancel"]: raise Cancelled()
    for tr in s["tracks"]:
        cl = tr["clips"]
        for i, c in enumerate(cl):
            if c["kind"] in ("video", "audio") and c["path"] not in infos:
                infos[c["path"]] = probe(c["path"])
                if not infos[c["path"]]["video"] and not infos[c["path"]]["audio"]: raise SpecError("One of the files can't be read by the server")
            if c["kind"] == "video" and tr["video"] and not infos[c["path"]]["video"]: raise SpecError("One of the videos can't be read by the server")
            nx = cl[i + 1] if i + 1 < len(cl) else None
            c["ext"] = nx["tin"][1] if nx and nx["tin"] and abs(nx["start"] - c["start"] - c["dur"]) < .02 else 0
            if c.get("key"): c["key_table"] = key_table(c["key"])
            if c.get("lut") and tr["video"]:
                lut = np.fromfile(c["lut"], np.float32)
                size = round((len(lut) / 3) ** (1 / 3))
                if size < 2 or size ** 3 * 3 != len(lut) or not np.isfinite(lut).all(): raise SpecError("Bad colour table")
                if c["kind"] == "adjust": c["lut3d"] = ImageFilter.Color3DLUT(size, np.clip(lut, 0, 1).tolist()); continue
                c["lut_file"] = os.path.join(tmp, os.path.basename(c["lut"]).replace("-", "_") + ".cube")
                if not os.path.exists(c["lut_file"]):
                    with open(c["lut_file"], "w") as f:
                        f.write(f"LUT_3D_SIZE {size}\n"); np.savetxt(f, np.clip(lut.reshape(-1, 3), 0, 1), "%.5f")
        tr["live"] = lambda t, cl=cl: [i for i, c in enumerate(cl) if c["start"] - 1e-6 <= t < c["start"] + c["dur"] + c["ext"] - 1e-6]
    job["stage"] = "Mixing sound"
    def tick(p): job["progress"] = p * .08; check()
    mix, has_audio = mix_audio(s, infos, tmp, tick)
    af = "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000" if s["loud"] and has_audio else "alimiter=limit=0.97:level=disabled"
    audio_in = ["-ss", f"{s['t0']:.6f}", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", mix]
    if s["format"] == "mp3":
        job["stage"] = "Saving MP3"
        out = os.path.join(tmp, "out.mp3")
        subprocess.run(["ffmpeg", "-v", "error", "-y", *audio_in, "-af", af, "-b:a", "256k", out], check=True)
        os.remove(mix)
        return out
    job["stage"] = "Rendering"
    out = os.path.join(tmp, "out.mp4")
    crf, preset = dict(small=("27", "veryfast"), good=("21", "veryfast"), best=("17", "fast"))[s["quality"]]
    errlog = open(os.path.join(tmp, "enc.log"), "wb")
    enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "pipe:0", *audio_in, "-map", "0:v", "-map", "1:a",
                            "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", preset, "-crf", crf, "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                            "-af", af, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", out], stdin=subprocess.PIPE, stderr=errlog)
    open_frames = {}
    cap_i, cap_key, cap_img = 0, None, None
    pack = open(s["pack"], "rb") if s["pack"] else None
    base = np.empty((H, W, 3), np.uint8); base[:] = s["bg"]
    solid = {}
    total = max(1, round(s["dur"] * fps))
    try:
        def frames_for(c):
            fr = open_frames.get(id(c))
            if fr is None:
                if c["kind"] == "color":
                    class Solid: alpha = None; get = staticmethod(lambda i, im=np.full((H, W, 3), c["rgb"], np.uint8): im); close = staticmethod(lambda: None)
                    c["sw"], c["sh"] = W, H
                    fr = Solid()
                else: fr = Frames(c, infos.get(c["path"]), s, c["dur"] + c["ext"], tmp)
                open_frames[id(c)] = fr
            return fr
        for n in range(total):
            if n % 10 == 0: check(); job["progress"] = .08 + .91 * n / total
            t = s["t0"] + n / fps
            img = base.copy()
            for tr in s["tracks"]:
                if tr["video"]:
                    paint(img, tr, t, fps, frames_for)
                    for c in tr["clips"]:
                        if id(c) in open_frames and t >= c["start"] + c["dur"] + c["ext"]: open_frames.pop(id(c)).close()
            while cap_i < len(s["captions"]) and s["captions"][cap_i][1] <= t: cap_i += 1
            if cap_i < len(s["captions"]) and s["captions"][cap_i][0] <= t:
                _, _, x, y, o, k = s["captions"][cap_i]
                if cap_key != cap_i:
                    import io
                    pack.seek(o); a = np.array(Image.open(io.BytesIO(pack.read(k)), formats=["PNG"]).convert("RGBA"))
                    a = a[:max(0, H - y), :max(0, W - x)]
                    cap_img = (cv2.multiply(a[:, :, :3].copy(), cv2.merge([a[:, :, 3]] * 3), scale=1 / 255), a[:, :, 3].copy()) if a.size else None
                    cap_key = cap_i
                if cap_img:
                    h, w = cap_img[1].shape
                    roi = img[y:y + h, x:x + w]
                    blend(roi, cap_img[0], cap_img[1], 1, "normal")
            try: enc.stdin.write(img.data)
            except BrokenPipeError: raise RuntimeError("The encoder stopped early")
        enc.stdin.close()
        job["stage"] = "Finishing"
        if enc.wait() != 0: raise RuntimeError("The encoder failed")
    finally:
        for fr in open_frames.values(): fr.close()
        if enc.poll() is None: enc.kill(); enc.wait()
        if pack: pack.close()
        errlog.close()
        try: os.remove(mix)
        except OSError: pass
    return out
