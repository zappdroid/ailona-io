"""LumaPDF server tools (runs on the ailona VPS behind nginx at /api/pdf/).

POST /api/pdf/edit-text
  multipart form: file = the PDF, edits = JSON list of
    { page: 0-based index, rect: [x0, y0, x1, y1] in PDF user space (y up),
      text: new text ("\\n" for new lines),
      baseline: [x, y] in PDF user space, or null to keep the original position,
      size, color ("#rrggbb"), font ("Helvetica" | "Times" | "Courier"), bold, italic: null = keep original,
      lineHeight }
  The original characters inside each rect are removed from the page content (not covered),
  then the new text is written at the same baseline, same size, colour, weight and style:
    1. in the PDF's own embedded font when it already holds every letter typed (exact match),
    2. else in the full font of the same family and weight (installed, or fetched from Google Fonts),
    3. else in the closest free family (Arial -> Liberation Sans, Calibri -> Carlito, Gotham -> Montserrat...).
  X-LumaPDF-Fallback counts edits that had to use a different family.
  Returns the edited PDF. Nothing is written to disk.

POST /api/pdf/ocr       give scanned pages a real text layer
POST /api/pdf/compress  shrink photos to the dpi they are drawn at (see compress.py)
"""
import io, json, re
import pymupdf as fitz
from flask import Flask, request, send_file, jsonify

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 60 * 1024 * 1024

RTL = re.compile(r"[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]")

BASE14 = {
    ("Helvetica", False, False): "helv", ("Helvetica", True, False): "hebo", ("Helvetica", False, True): "heit", ("Helvetica", True, True): "hebi",
    ("Times", False, False): "tiro", ("Times", True, False): "tibo", ("Times", False, True): "tiit", ("Times", True, True): "tibi",
    ("Courier", False, False): "cour", ("Courier", True, False): "cobo", ("Courier", False, True): "coit", ("Courier", True, True): "cobi",
}


@app.after_request
def cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Expose-Headers"] = "X-LumaPDF-Fallback, X-LumaPDF-Missed, X-LumaPDF-OCR-Pages, X-LumaPDF-Compress"
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.get("/api/pdf/health")
def health():
    td = tessdata()
    import os
    langs = sorted(f[:-12] for f in os.listdir(td) if f.endswith(".traineddata")) if td and os.path.isdir(td) else []
    return jsonify(ok=True, pymupdf=fitz.VersionBind, ocr=bool(langs), ocr_languages=langs)


def hex_rgb(h):
    h = (h or "#000000").lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def sample_colors(page, rect):
    """Paper and ink colour inside rect on a scanned page (median border pixel, darkest pixel)."""
    try:
        pix = page.get_pixmap(clip=rect, dpi=150, alpha=False)
        w, h, n, sm = pix.width, pix.height, pix.n, pix.samples
        px = lambda x, y: tuple(sm[(y * w + x) * n:(y * w + x) * n + 3])
        border = [px(x, 0) for x in range(w)] + [px(x, h - 1) for x in range(w)] + [px(0, y) for y in range(h)] + [px(w - 1, y) for y in range(h)]
        bg = tuple(sorted(c[i] for c in border)[len(border) // 2] / 255 for i in range(3))
        ink = min((px(x, y) for y in range(h) for x in range(w)), key=sum)
        return bg, tuple(v / 255 for v in ink)
    except Exception:
        return (1, 1, 1), (0, 0, 0)


def int_rgb(c):
    return ((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255


def family_of(fontname):
    n = fontname.lower()
    if "courier" in n or "mono" in n:
        return "Courier"
    if ("times" in n or "serif" in n or "roman" in n or "georgia" in n or "garamond" in n) and "sans" not in n:
        return "Times"
    return "Helvetica"


def strip_subset(name):
    return re.sub(r"^[A-Z]{6}\+", "", name or "")


def spans_in(page, r):
    """Spans whose box overlaps r substantially, left to right."""
    out = []
    d = page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)
    for b in d["blocks"]:
        for line in b.get("lines", []):
            for s in line["spans"]:
                sb = fitz.Rect(s["bbox"])
                inter = sb & r
                if inter.is_empty or not s["text"].strip():
                    continue
                if inter.get_area() >= 0.35 * min(sb.get_area(), r.get_area()):
                    out.append(s)
    out.sort(key=lambda s: (round(s["origin"][1]), s["origin"][0]))
    return out


# ---------- full font files: installed, or downloaded from Google Fonts on demand ----------
# A PDF usually embeds only the letters it uses, so typing a new letter needs the full font.
STYLE_WORDS = re.compile(r"(thin|hairline|extralight|ultralight|light|regular|normal|book|roman|medium|semibold|demibold|"
                         r"extrabold|ultrabold|bold|black|heavy|italic|oblique|variable|psmt|mt|ps|std|pro\b|[-_,\s])", re.I)
WEIGHTS = [("hairline", 100), ("thin", 100), ("extralight", 200), ("ultralight", 200), ("semibold", 600), ("demibold", 600),
           ("extrabold", 800), ("ultrabold", 800), ("light", 300), ("medium", 500), ("bold", 700), ("black", 900), ("heavy", 900)]
# fonts that are not free: the closest free family (metric-compatible where one exists)
ALIASES = {"arial": "Liberation Sans", "helvetica": "Liberation Sans", "helveticaneue": "Liberation Sans", "arimo": "Liberation Sans",
           "timesnewroman": "Liberation Serif", "times": "Liberation Serif", "tinos": "Liberation Serif",
           "couriernew": "Liberation Mono", "courier": "Liberation Mono", "cousine": "Liberation Mono",
           "calibri": "Carlito", "cambria": "Caladea", "georgia": "Gelasio", "verdana": "DejaVu Sans", "tahoma": "DejaVu Sans",
           "segoeui": "Open Sans", "gotham": "Montserrat", "proximanova": "Montserrat", "avenir": "Nunito Sans", "avenirnext": "Nunito Sans",
           "futura": "Jost", "gillsans": "Lato", "garamond": "EB Garamond", "adobegaramond": "EB Garamond", "palatino": "Gelasio",
           "palatinolinotype": "Gelasio", "bookantiqua": "Gelasio", "sfpro": "Inter", "sfprodisplay": "Inter", "sfprotext": "Inter",
           "trebuchetms": "Fira Sans", "centurygothic": "Questrial", "franklingothic": "Libre Franklin", "myriadpro": "PT Sans",
           "myriad": "PT Sans", "minionpro": "Crimson Pro", "sourcesanspro": "Source Sans 3", "sourceserifpro": "Source Serif 4"}
CLASS_DEFAULT = {"Helvetica": "Liberation Sans", "Times": "Liberation Serif", "Courier": "Liberation Mono"}
FONT_CACHE = "/tmp/lumapdf-fonts"


def norm_family(name):
    return STYLE_WORDS.sub("", strip_subset(name).lower())


def font_style(name, flags=0):
    """(weight, italic) from a font name such as ABCDEF+Montserrat-SemiBoldItalic."""
    n = strip_subset(name).lower().replace(" ", "").replace("-", "").replace("_", "")
    w = next((v for k, v in WEIGHTS if k in n), 700 if flags & 16 else 400)
    return w, bool(re.search("italic|oblique", n)) or bool(flags & 2)


def display_family(name):
    """'ABCDEF+OpenSans-SemiBold' -> 'Open Sans' (how Google Fonts names it)."""
    base = re.split(r"[-,_]", strip_subset(name))[0]
    base = re.sub(r"(MT|PS|PSMT|Std|Pro)$", "", base) or base
    return re.sub(r"(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z])(?=[A-Z][a-z])", " ", base).strip()


def build_font_index():
    import glob
    idx = {}
    for p in glob.glob("/usr/share/fonts/**/*.[ot]tf", recursive=True) + glob.glob(FONT_CACHE + "/*.ttf"):
        try:
            f = fitz.Font(fontfile=p)
        except Exception:
            continue
        fam = norm_family(f.name)
        if not fam or "variable" in p.lower() or "[" in p:
            continue
        w, it = font_style(f.name + " " + p.rsplit("/", 1)[-1], 16 if f.is_bold else 0)
        idx.setdefault(fam, {}).setdefault((w, it or bool(f.is_italic)), p)
    return idx


FONT_INDEX = build_font_index()
_GF_MISS = set()


def google_font(family, weight, italic):
    """Download one style of a Google Fonts family (cached on disk). Returns a file path or None."""
    import os, urllib.request, urllib.parse
    key = (family.lower(), weight, italic)
    if not family or key in _GF_MISS:
        return None
    os.makedirs(FONT_CACHE, exist_ok=True)
    path = f"{FONT_CACHE}/{re.sub('[^a-z0-9]', '', family.lower())}-{weight}{'i' if italic else ''}.ttf"
    if os.path.exists(path):
        return path
    try:
        q = urllib.parse.quote(family) + f":ital,wght@{1 if italic else 0},{weight}"
        css = urllib.request.urlopen(urllib.request.Request(f"https://fonts.googleapis.com/css2?family={q}",
                                     headers={"User-Agent": "curl/8.5.0"}), timeout=8).read().decode()
        url = re.search(r"url\((https://fonts\.gstatic\.com/[^)]+\.ttf)\)", css).group(1)
        data = urllib.request.urlopen(url, timeout=15).read()
        fitz.Font(fontbuffer=data)                 # must load
        with open(path, "wb") as fh:
            fh.write(data)
        FONT_INDEX.setdefault(norm_family(family), {})[(weight, italic)] = path
        return path
    except Exception:
        _GF_MISS.add(key)
        return None


def pick_style(styles, weight, italic):
    if not styles:
        return None
    best = min(styles, key=lambda k: (k[1] != italic, abs(k[0] - weight)))
    return styles[best]


def font_file(span_font, fam_class, weight, italic):
    """(path, same_family) for the closest full font to span_font."""
    fam = norm_family(span_font)
    styles = FONT_INDEX.get(fam)
    if styles and (weight, italic) in styles:
        return styles[(weight, italic)], True
    if fam not in ALIASES:
        p = google_font(display_family(span_font), weight, italic)
        if p:
            return p, True
        if styles:
            return pick_style(styles, weight, italic), True
    for cand in (ALIASES.get(fam), CLASS_DEFAULT[fam_class]):
        if not cand:
            continue
        st = FONT_INDEX.get(norm_family(cand), {})
        p = st.get((weight, italic)) or google_font(cand, weight, italic) or pick_style(st, weight, italic)
        if p:
            return p, cand == ALIASES.get(fam)
    return None, False


# ---------- write with the PDF's own embedded font when it has every letter ----------
def parse_tounicode(data):
    """code (bytes) -> unicode string, from a ToUnicode CMap."""
    out = {}
    txt = data.decode("latin-1")
    hx = lambda h: bytes.fromhex(h)
    def uni(h):
        try:
            return bytes.fromhex(h).decode("utf-16-be")
        except Exception:
            return None
    for blk in re.findall(r"beginbfchar(.*?)endbfchar", txt, re.S):
        for src, dst in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>", blk):
            u = uni(dst)
            if u:
                out[hx(src)] = u
    for blk in re.findall(r"beginbfrange(.*?)endbfrange", txt, re.S):
        for lo, hi, rest in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]+>)", blk):
            n, a, b = len(lo) // 2, int(lo, 16), int(hi, 16)
            if b - a > 4096:
                continue
            if rest.startswith("["):
                for i, d in enumerate(re.findall(r"<([0-9A-Fa-f]*)>", rest)):
                    u = uni(d)
                    if u:
                        out[(a + i).to_bytes(n, "big")] = u
            else:
                start = bytes.fromhex(rest[1:-1])
                for i in range(b - a + 1):
                    d = start[:-2] + (int.from_bytes(start[-2:], "big") + i).to_bytes(2, "big") if len(start) >= 2 else start
                    try:
                        out[(a + i).to_bytes(n, "big")] = d.decode("utf-16-be")
                    except Exception:
                        pass
    return out


def font_encoder(doc, fxref, cache):
    """A function text -> raw code bytes for this font, or None when a character is not in it."""
    if fxref in cache:
        return cache[fxref]
    enc = None
    try:
        rev, simple_widths = {}, None
        tu = doc.xref_get_key(fxref, "ToUnicode")
        subtype = doc.xref_get_key(fxref, "Subtype")[1]
        if subtype != "/Type0":
            fc = doc.xref_get_key(fxref, "FirstChar")[1]
            w = doc.xref_get_key(fxref, "Widths")
            if fc.isdigit() and w[0] in ("array", "xref"):
                warr = w[1] if w[0] == "array" else doc.xref_object(int(w[1].split()[0]))
                nums = [float(x) for x in re.findall(r"-?[\d.]+", warr)]
                simple_widths = {int(fc) + i: v for i, v in enumerate(nums)}
        if tu[0] == "xref":
            for code, u in parse_tounicode(doc.xref_stream(int(tu[1].split()[0]))).items():
                if subtype != "/Type0" and simple_widths is not None and not simple_widths.get(code[0]):
                    continue                       # glyph not in the subset
                rev.setdefault(u, code)
        elif subtype in ("/TrueType", "/Type1") and simple_widths is not None:
            e = doc.xref_get_key(fxref, "Encoding")[1]
            if e in ("/WinAnsiEncoding", "null", "/StandardEncoding"):
                for c, wv in simple_widths.items():
                    if wv and 32 <= c < 256:
                        try:
                            rev.setdefault(bytes([c]).decode("cp1252"), bytes([c]))
                        except Exception:
                            pass
        if rev:
            longest = max(len(k) for k in rev)
            def enc(text, rev=rev, longest=longest):
                out, i = b"", 0
                while i < len(text):
                    for L in range(min(longest, len(text) - i), 0, -1):
                        code = rev.get(text[i:i + L])
                        if code is not None:
                            out += code; i += L; break
                    else:
                        return None
                return out
    except Exception:
        enc = None
    cache[fxref] = enc
    return enc


def span_font_xref(page, span):
    name = strip_subset(span["font"])
    return [x[0] for x in page.get_fonts(full=True) if strip_subset(x[3]) == name and x[0]]


def add_font_resource(doc, page, fxref, resname):
    doc.xref_set_key(page.xref, "Resources/Font/" + resname, f"{fxref} 0 R")


def append_content(doc, page, data):
    xref = doc.get_new_xref()
    doc.update_object(xref, "<<>>")
    doc.update_stream(xref, data)
    conts = page.get_contents()
    doc.xref_set_key(page.xref, "Contents", "[" + " ".join(f"{c} 0 R" for c in conts + [xref]) + "]")


@app.post("/api/pdf/edit-text")
def edit_text():
    f = request.files.get("file")
    if not f:
        return jsonify(error="No PDF sent."), 400
    try:
        edits = json.loads(request.form.get("edits", "[]"))
    except ValueError:
        return jsonify(error="Bad edits."), 400
    try:
        doc = fitz.open(stream=f.read(), filetype="pdf")
    except Exception:
        return jsonify(error="That file is not a readable PDF."), 400
    if doc.needs_pass:
        return jsonify(error="This PDF is password-protected."), 400

    fallback = missed = 0
    by_page = {}
    for e in edits:
        if isinstance(e, dict) and 0 <= int(e.get("page", -1)) < doc.page_count:
            by_page.setdefault(int(e["page"]), []).append(e)

    for pno, items in by_page.items():
        page = doc[pno]
        rot = page.rotation
        if rot:
            page.set_rotation(0)
        m = page.transformation_matrix          # PDF user space -> page space (y down)
        fcache, plans, scan_pixels = {}, [], False
        for e in items:
            x0, y0, x1, y1 = [float(v) for v in e["rect"]]
            r = (fitz.Rect(x0, y0, x1, y1) * m).normalize()
            spans = spans_in(page, r)
            if not spans:
                missed += 1
                continue
            s0 = spans[0]
            colors = None
            if e.get("scan"):
                # scanned page: the visible words are pixels, so paint them out with the paper colour
                area = fitz.Rect(spans[0]["bbox"])
                for s in spans[1:]:
                    area |= fitz.Rect(s["bbox"])
                area = fitz.Rect(area.x0 - 1.5, area.y0 - 1.5, area.x1 + 1.5, area.y1 + 1.5)
                colors = sample_colors(page, area)
                page.add_redact_annot(area, fill=colors[0], cross_out=False)
                scan_pixels = True
            else:
                # remove exactly the characters of the matched spans (tight boxes, so neighbours survive)
                for s in spans:
                    sb = fitz.Rect(s["bbox"]) & r
                    h = sb.height
                    page.add_redact_annot(fitz.Rect(sb.x0, sb.y0 + h * 0.18, sb.x1, sb.y1 - h * 0.18), fill=None, cross_out=False)
            plans.append((e, s0, r, colors, span_font_xref(page, s0)))   # before redaction drops unused fonts
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_PIXELS if scan_pixels else fitz.PDF_REDACT_IMAGE_NONE,
                              graphics=fitz.PDF_REDACT_LINE_ART_NONE, text=fitz.PDF_REDACT_TEXT_REMOVE)

        wrapped = False
        for k, (e, s0, r, colors, fxrefs) in enumerate(plans):
            text = str(e.get("text", ""))
            if not text.strip():
                continue
            size = float(e["size"]) if e.get("size") else float(s0["size"])
            color = hex_rgb(e["color"]) if e.get("color") else (colors[1] if colors else int_rgb(s0["color"]))
            o_weight, orig_italic = font_style(s0["font"], s0["flags"])
            orig_bold = o_weight >= 600
            bold = orig_bold if e.get("bold") is None else bool(e["bold"])
            italic = orig_italic if e.get("italic") is None else bool(e["italic"])
            weight = o_weight if bold == orig_bold else (700 if bold else 400)
            fam = e.get("font") or family_of(s0["font"])
            style_changed = e.get("font") is not None or bold != orig_bold or italic != orig_italic or bool(colors)
            if e.get("baseline"):
                ox, oy = fitz.Point(float(e["baseline"][0]), float(e["baseline"][1])) * m
            else:
                ox, oy = s0["origin"]
            lh = size * float(e.get("lineHeight") or 1.2)
            lines = text.split("\n")

            # 1) the PDF's own embedded font, when it already holds every letter typed
            done = False
            if not style_changed and not any(RTL.search(l) for l in lines):
                for fx in fxrefs:
                    encode = font_encoder(doc, fx, fcache)
                    coded = [encode(l) if encode else None for l in lines]
                    if encode and all(c is not None for c in coded):
                        res = f"LPE{pno}x{k}"
                        add_font_resource(doc, page, fx, res)
                        inv = ~m
                        ops = [b"q BT", f"/{res} {size:.3f} Tf {color[0]:.4f} {color[1]:.4f} {color[2]:.4f} rg".encode()]
                        for i, c in enumerate(coded):
                            if not c:
                                continue
                            pt = fitz.Point(ox, oy + i * lh) * inv
                            ops.append(f"1 0 0 1 {pt.x:.3f} {pt.y:.3f} Tm <{c.hex()}> Tj".encode())
                        ops.append(b"ET Q")
                        if not wrapped:
                            page.wrap_contents(); wrapped = True
                        append_content(doc, page, b"\n".join(ops))
                        done = True
                        break
            if done:
                continue

            # 2) the full font of the same family and weight (installed, or from Google Fonts), else the closest match
            if colors and e.get("font") is None:
                fam = "Helvetica"                 # OCR text has no real font: use a clean sans
            want = s0["font"] if e.get("font") is None and not colors else (e.get("font") or fam)
            path, same = font_file(want, fam, weight, italic)
            if path:
                try:
                    fnt = fitz.Font(fontfile=path)
                    if not all(fnt.has_glyph(ord(c)) for c in text if not c.isspace()):
                        path, same = "/usr/share/fonts/truetype/dejavu/DejaVuSans" + ("-Bold" if bold else "") + ".ttf", False
                except Exception:
                    pass
            if not style_changed and not same:
                fallback += 1
            if path:
                fontname = f"LF{pno}x{k}"
                page.insert_font(fontname=fontname, fontfile=path)
            else:
                fontname = BASE14[(fam, bold, italic)]
            right = r.x1 + (ox - s0["origin"][0])          # right edge, for right-to-left lines
            css_color = "#%02x%02x%02x" % tuple(int(round(v * 255)) for v in color)
            for i, line in enumerate(lines):
                if not line:
                    continue
                y = oy + i * lh
                if RTL.search(line):
                    # Arabic/Hebrew need shaping and right-to-left order: use the HTML layout engine
                    box = fitz.Rect(page.rect.x0 + 2, y - size * 1.25, right + 1, y + size * 0.6)
                    page.insert_htmlbox(box, line, css=f"* {{font-family: sans-serif; font-size: {size:.2f}px; color: {css_color}; "
                                                       f"direction: rtl; margin: 0; padding: 0; line-height: 1.25;}}")
                else:
                    page.insert_text((ox, y), line, fontname=fontname, fontsize=size, color=color)
        if rot:
            page.set_rotation(rot)

    out = io.BytesIO(doc.tobytes(garbage=1, deflate=True))
    doc.close()
    resp = send_file(out, mimetype="application/pdf", download_name="edited.pdf")
    resp.headers["X-LumaPDF-Fallback"] = str(fallback)
    resp.headers["X-LumaPDF-Missed"] = str(missed)
    return resp


# ---------- OCR: give scanned pages a real (invisible) text layer, one line at a time ----------
def tessdata():
    try:
        return fitz.get_tessdata()
    except Exception:
        import glob
        hits = glob.glob("/usr/share/tesseract-ocr/*/tessdata")
        return hits[0] if hits else None


OCR_FONT = None
for _p in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",):
    try:
        import os
        if os.path.exists(_p):
            OCR_FONT = _p
    except Exception:
        pass


def ocr_page(page, language, dpi=300):
    """Recognise a page and write each line as invisible text over the image. Returns lines written."""
    tp = page.get_textpage_ocr(dpi=dpi, full=True, language=language, tessdata=tessdata())
    d = page.get_text("dict", textpage=tp)
    if OCR_FONT:
        page.insert_font(fontname="LumaOCR", fontfile=OCR_FONT)
        fname, font = "LumaOCR", fitz.Font(fontfile=OCR_FONT)
    else:
        fname, font = "helv", fitz.Font("helv")
    n = 0
    for b in d["blocks"]:
        for line in b.get("lines", []):
            spans = [s for s in line["spans"] if s["text"]]
            text = "".join(s["text"] for s in spans).strip()
            if not text or line["dir"][1] != 0:
                continue
            words = [s for s in spans if s["text"].strip()]
            sizes = sorted(s["size"] for s in words) or [12]
            size = sizes[len(sizes) // 2]
            x0 = words[0]["bbox"][0]
            x1 = words[-1]["bbox"][2]
            base = sorted(s["origin"][1] for s in words)[len(words) // 2]
            w = font.text_length(text, fontsize=size)
            if w <= 0:
                continue
            sx = (x1 - x0) / w
            org = fitz.Point(x0, base)
            page.insert_text(org, text, fontname=fname, fontsize=size, render_mode=3, morph=(org, fitz.Matrix(sx, 1)))
            n += 1
    return n


@app.post("/api/pdf/ocr")
def ocr():
    f = request.files.get("file")
    if not f:
        return jsonify(error="No PDF sent."), 400
    language = request.form.get("language", "eng")
    if not re.fullmatch(r"[a-z_]{3,8}(\+[a-z_]{3,8}){0,3}", language):
        return jsonify(error="Bad language."), 400
    pages = request.form.get("pages")
    try:
        doc = fitz.open(stream=f.read(), filetype="pdf")
    except Exception:
        return jsonify(error="That file is not a readable PDF."), 400
    if doc.needs_pass:
        return jsonify(error="This PDF is password-protected."), 400
    want = None
    if pages:
        try:
            want = {int(x) for x in pages.split(",") if x.strip() != ""}
        except ValueError:
            return jsonify(error="Bad page list."), 400
    done = []
    for page in doc:
        if want is not None and page.number not in want:
            continue
        if page.get_text().strip():
            continue                      # already has real text
        rot = page.rotation
        if rot:
            page.set_rotation(0)
        try:
            if ocr_page(page, language):
                done.append(page.number)
        finally:
            if rot:
                page.set_rotation(rot)
    out = io.BytesIO(doc.tobytes(garbage=1, deflate=True))
    doc.close()
    resp = send_file(out, mimetype="application/pdf", download_name="ocr.pdf")
    resp.headers["X-LumaPDF-OCR-Pages"] = ",".join(map(str, done))
    return resp


# ---------- Compress ----------
@app.post("/api/pdf/ocr-image")
def ocr_image():
    """LumaPixel › Convert to Text Layers: find the text lines in an image.
    Returns JSON in image pixels: [{text, bbox:[x0,y0,x1,y1], size, base, words:[[x0,y0,x1,y1],...]}]."""
    f = request.files.get("file")
    if not f:
        return jsonify(error="No image sent."), 400
    language = request.form.get("language", "eng")
    if not re.fullmatch(r"[a-z_]{3,8}(\+[a-z_]{3,8}){0,3}", language):
        return jsonify(error="Bad language."), 400
    data = f.read()
    try:
        pix = fitz.Pixmap(data)
    except Exception:
        return jsonify(error="That file is not a readable image."), 400
    w, h = pix.width, pix.height
    if w * h > 40_000_000:
        return jsonify(error="Image too large (max 40 MP)."), 400
    doc = fitz.open()
    page = doc.new_page(width=w, height=h)          # 1 pt = 1 image pixel
    page.insert_image(page.rect, stream=data)
    # small images are upscaled for Tesseract (it likes ~30 px tall letters)
    dpi = 144 if max(w, h) <= 2500 else 72
    try:
        tp = page.get_textpage_ocr(dpi=dpi, full=True, language=language, tessdata=tessdata())
    except Exception as e:
        return jsonify(error="OCR failed: %s" % e), 500
    d = page.get_text("dict", textpage=tp)
    lines = []
    for b in d["blocks"]:
        for line in b.get("lines", []):
            if line["dir"][1] != 0:
                continue
            words = [s for s in line["spans"] if s["text"].strip()]
            if not words:
                continue
            text = " ".join(s["text"].strip() for s in words)
            sizes = sorted(s["size"] for s in words)
            base = sorted(s["origin"][1] for s in words)[len(words) // 2]
            x0 = min(s["bbox"][0] for s in words); y0 = min(s["bbox"][1] for s in words)
            x1 = max(s["bbox"][2] for s in words); y1 = max(s["bbox"][3] for s in words)
            lines.append({
                "text": text,
                "bbox": [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)],
                "size": round(sizes[len(sizes) // 2], 1),
                "base": round(base, 1),
                "words": [[round(v, 1) for v in s["bbox"]] for s in words],
            })
    doc.close()
    return jsonify(width=w, height=h, lines=lines)


@app.post("/api/pdf/compress")
def compress():
    """multipart: file = PDF, level = basic | recommended | strong, target = wanted size in bytes (optional).
    Returns the smaller PDF. X-LumaPDF-Compress = JSON {dpi, quality, images, kept_original, fits}."""
    try:
        from compress import compress_pdf
    except ImportError:          # new packages land when the pdfapi container restarts
        return jsonify(error="Compression is still being set up on the server. Try again in a few minutes."), 503
    f = request.files.get("file")
    if not f:
        return jsonify(error="No PDF sent."), 400
    level = request.form.get("level", "recommended")
    target = request.form.get("target")
    try:
        target = int(target) if target else None
    except ValueError:
        return jsonify(error="Bad target size."), 400
    if target is not None and target < 20 * 1024:
        return jsonify(error="Target size must be at least 20 KB."), 400
    src = f.read()
    try:
        data, info = compress_pdf(src, fitz, level, target)
    except ValueError as e:
        return jsonify(error=str(e)), 400
    except Exception:
        try:
            fitz.open(stream=src, filetype="pdf")
        except Exception:
            return jsonify(error="That file is not a readable PDF."), 400
        app.logger.exception("compress failed")
        return jsonify(error="This PDF could not be compressed."), 500
    resp = send_file(io.BytesIO(data), mimetype="application/pdf", download_name="compressed.pdf")
    resp.headers["X-LumaPDF-Compress"] = json.dumps(info)
    return resp


@app.post("/api/pdf/compress/estimate")
def compress_estimate():
    """multipart: file = PDF. Returns JSON {size, levels: {basic, recommended, strong}} with real output sizes."""
    try:
        from compress import estimate_levels
    except ImportError:
        return jsonify(error="Compression is still being set up on the server."), 503
    f = request.files.get("file")
    if not f:
        return jsonify(error="No PDF sent."), 400
    src = f.read()
    try:
        levels = estimate_levels(src, fitz)
    except ValueError as e:
        return jsonify(error=str(e)), 400
    except Exception:
        app.logger.exception("estimate failed")
        return jsonify(error="Could not estimate."), 500
    return jsonify(size=len(src), levels=levels)


@app.errorhandler(413)
def too_big(_):
    return jsonify(error="That PDF is over 60 MB."), 413
