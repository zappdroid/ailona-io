"""LumaPDF server tools (runs on the ailona VPS behind nginx at /api/pdf/).

POST /api/pdf/edit-text
  multipart form: file = the PDF, edits = JSON list of
    { page: 0-based index, rect: [x0, y0, x1, y1] in PDF user space (y up),
      text: new text ("\\n" for new lines),
      baseline: [x, y] in PDF user space, or null to keep the original position,
      size, color ("#rrggbb"), font ("Helvetica" | "Times" | "Courier"), bold, italic: null = keep original,
      lineHeight }
  The original characters inside each rect are removed from the page content (not covered),
  then the new text is written at the same baseline, in the PDF's own embedded font when it
  has every glyph needed, otherwise in the closest standard font.
  Returns the edited PDF. Nothing is written to disk.
"""
import io, json, re
import pymupdf as fitz
from flask import Flask, request, send_file, jsonify

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 60 * 1024 * 1024

BASE14 = {
    ("Helvetica", False, False): "helv", ("Helvetica", True, False): "hebo", ("Helvetica", False, True): "heit", ("Helvetica", True, True): "hebi",
    ("Times", False, False): "tiro", ("Times", True, False): "tibo", ("Times", False, True): "tiit", ("Times", True, True): "tibi",
    ("Courier", False, False): "cour", ("Courier", True, False): "cobo", ("Courier", False, True): "coit", ("Courier", True, True): "cobi",
}


@app.after_request
def cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Expose-Headers"] = "X-LumaPDF-Fallback, X-LumaPDF-Missed"
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.get("/api/pdf/health")
def health():
    return jsonify(ok=True, pymupdf=fitz.VersionBind)


def hex_rgb(h):
    h = (h or "#000000").lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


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


# ---------- installed font families (apt: fonts-liberation2 fonts-crosextra-carlito/caladea fonts-dejavu-core) ----------
STYLE_WORDS = re.compile(r"(bold|italic|oblique|regular|book|roman|medium|semibold|demibold|light|black|heavy|psmt|mt|ps|-|_|,|\s)", re.I)
ALIASES = {"arial": "liberationsans", "helvetica": "liberationsans", "arimo": "liberationsans", "timesnewroman": "liberationserif",
           "times": "liberationserif", "tinos": "liberationserif", "couriernew": "liberationmono", "courier": "liberationmono",
           "cousine": "liberationmono", "calibri": "carlito", "cambria": "caladea", "verdana": "dejavusans", "georgia": "dejavuserif"}
CLASS_DEFAULT = {"Helvetica": "liberationsans", "Times": "liberationserif", "Courier": "liberationmono"}


def norm_family(name):
    return STYLE_WORDS.sub("", strip_subset(name).lower())


def build_font_index():
    import glob
    idx = {}
    for p in glob.glob("/usr/share/fonts/**/*.[ot]tf", recursive=True):
        try:
            f = fitz.Font(fontfile=p)
        except Exception:
            continue
        fam = norm_family(f.name)
        if not fam:
            continue
        key = (bool(f.is_bold) or "bold" in f.name.lower(), bool(f.is_italic) or bool(re.search("italic|oblique", f.name, re.I)))
        idx.setdefault(fam, {}).setdefault(key, p)
    return idx


FONT_INDEX = build_font_index()


def installed_font(span_font, fam_class, bold, italic):
    fam = norm_family(span_font)
    for cand in (fam, ALIASES.get(fam), CLASS_DEFAULT[fam_class]):
        styles = FONT_INDEX.get(cand or "")
        if styles:
            p = styles.get((bold, italic)) or styles.get((bold, False)) or styles.get((False, False))
            if p:
                return p
    return None


def embedded_font(doc, page, span, cache):
    """The span's own embedded font as a pymupdf Font, or None."""
    name = strip_subset(span["font"])
    for xref, ext, ftype, basefont, *_ in page.get_fonts(full=True):
        if strip_subset(basefont) != name or not xref:
            continue
        if xref in cache:
            return cache[xref]
        font = None
        try:
            _, fext, _, buf = doc.extract_font(xref)
            if buf and fext in ("ttf", "otf", "cff", "pfa", "pfb", "cid"):
                font = (fitz.Font(fontbuffer=buf), buf)
        except Exception:
            font = None
        cache[xref] = font
        return font
    return None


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
        fcache, plans = {}, []
        for e in items:
            x0, y0, x1, y1 = [float(v) for v in e["rect"]]
            r = (fitz.Rect(x0, y0, x1, y1) * m).normalize()
            spans = spans_in(page, r)
            if not spans:
                missed += 1
                continue
            s0 = spans[0]
            # remove exactly the characters of the matched spans (tight boxes, so neighbours survive)
            for s in spans:
                sb = fitz.Rect(s["bbox"]) & r
                h = sb.height
                page.add_redact_annot(fitz.Rect(sb.x0, sb.y0 + h * 0.18, sb.x1, sb.y1 - h * 0.18), fill=None, cross_out=False)
            plans.append((e, s0, r))
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE, text=fitz.PDF_REDACT_TEXT_REMOVE)

        for k, (e, s0, r) in enumerate(plans):
            text = str(e.get("text", ""))
            if not text.strip():
                continue
            size = float(e["size"]) if e.get("size") else float(s0["size"])
            color = hex_rgb(e["color"]) if e.get("color") else int_rgb(s0["color"])
            orig_bold, orig_italic = bool(s0["flags"] & 16), bool(s0["flags"] & 2)
            bold = orig_bold if e.get("bold") is None else bool(e["bold"])
            italic = orig_italic if e.get("italic") is None else bool(e["italic"])
            fam = e.get("font") or family_of(s0["font"])
            style_changed = e.get("font") is not None or bold != orig_bold or italic != orig_italic
            fontname = None
            if not style_changed:
                emb = embedded_font(doc, page, s0, fcache)
                if emb and all(emb[0].has_glyph(ord(c)) for c in text if not c.isspace()):
                    fontname = f"LP{pno}x{k}"
                    page.insert_font(fontname=fontname, fontbuffer=emb[1])
            if not fontname:
                if not style_changed:
                    fallback += 1
                path = installed_font(s0["font"] if e.get("font") is None else e["font"], fam, bold, italic)
                if path:
                    fontname = f"LF{pno}x{k}"
                    page.insert_font(fontname=fontname, fontfile=path)
                else:
                    fontname = BASE14[(fam, bold, italic)]
            if e.get("baseline"):
                ox, oy = fitz.Point(float(e["baseline"][0]), float(e["baseline"][1])) * m
            else:
                ox, oy = s0["origin"]
            lh = size * float(e.get("lineHeight") or 1.2)
            for i, line in enumerate(text.split("\n")):
                if line:
                    page.insert_text((ox, oy + i * lh), line, fontname=fontname, fontsize=size, color=color)
        if rot:
            page.set_rotation(rot)

    out = io.BytesIO(doc.tobytes(garbage=1, deflate=True))
    doc.close()
    resp = send_file(out, mimetype="application/pdf", download_name="edited.pdf")
    resp.headers["X-LumaPDF-Fallback"] = str(fallback)
    resp.headers["X-LumaPDF-Missed"] = str(missed)
    return resp


@app.errorhandler(413)
def too_big(_):
    return jsonify(error="That PDF is over 60 MB."), 413
