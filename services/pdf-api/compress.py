# LumaPDF compressor, used by app.py (POST /api/pdf/compress).
# ---------- Compress: shrink photos to what the page actually needs, then rebuild the file lean ----------
# Every image is measured where it is drawn (its size on the page, in inches), resampled with Lanczos to the
# target DPI for that size (never upscaled) and re-encoded as an optimized progressive JPEG (grey when the
# image has no colour). Fonts are subset, editor junk (/PieceInfo, page thumbnails) is dropped and every
# stream is re-deflated into object streams. If a step would make an image bigger, the original is kept;
# if the whole file comes out bigger, the original file is returned.
import io
import numpy as np
from PIL import Image

LEVELS = {                       # target dpi on the page, JPEG quality
    "basic":       (200, 82),
    "recommended": (150, 72),
    "strong":      (120, 64),
}
# for "target size": from gentle to hard; the first one that fits wins
LADDER = [(200, 82), (170, 78), (150, 72), (135, 68), (120, 64), (110, 60), (100, 56), (90, 52), (80, 48), (72, 45)]
MIN_PIXELS = 96                  # icons and tiny logos stay untouched
MIN_BYTES = 12 * 1024


def _image_uses(doc, fitz):
    """xref -> largest drawn size on any page, in inches (w, h)."""
    uses = {}
    for page in doc:
        try:
            infos = page.get_image_info(xrefs=True)
        except Exception:
            continue
        for info in infos:
            x = info.get("xref") or 0
            if x <= 0:
                continue
            a, b, c, d = info["transform"][:4]
            w, h = (a * a + b * b) ** 0.5 / 72, (c * c + d * d) ** 0.5 / 72
            if w <= 0 or h <= 0:
                continue
            pw, ph = uses.get(x, (0, 0))
            uses[x] = (max(pw, w), max(ph, h))
    return uses


def _key(doc, xref, k):
    t, v = doc.xref_get_key(xref, k)
    return None if t == "null" else v


def _load_images(doc, fitz):
    """Decode every image worth shrinking once. Returns list of dicts."""
    out = []
    for xref, (win, hin) in _image_uses(doc, fitz).items():
        try:
            if _key(doc, xref, "Subtype") != "/Image" or _key(doc, xref, "ImageMask") == "true":
                continue
            mask = doc.xref_get_key(xref, "Mask")
            if mask[0] == "array":            # colour-key masks break under lossy compression
                continue
            bpc = _key(doc, xref, "BitsPerComponent")
            if bpc == "1":                    # bitonal scans: already tiny (CCITT/JBIG2)
                continue
            raw = len(doc.xref_stream_raw(xref) or b"")
            w0, h0 = int(_key(doc, xref, "Width")), int(_key(doc, xref, "Height"))
            if max(w0, h0) < MIN_PIXELS or raw < MIN_BYTES:
                continue
            pix = fitz.Pixmap(doc, xref)
            if pix.alpha:
                pix = fitz.Pixmap(pix, 0)
            if pix.n not in (1, 3):
                pix = fitz.Pixmap(fitz.csRGB, pix)
            im = Image.frombytes("L" if pix.n == 1 else "RGB", (pix.width, pix.height), pix.samples)
            if im.mode == "RGB":              # colourless photos/scans → grey (a third of the data)
                a = np.asarray(im.reduce(4) if min(im.size) > 64 else im, dtype=np.int16)
                if np.abs(a[..., 0] - a[..., 1]).max() <= 6 and np.abs(a[..., 1] - a[..., 2]).max() <= 6:
                    im = im.convert("L")
            smask = None
            sx = _key(doc, xref, "SMask")
            if sx and sx.endswith(" R"):
                sxref = int(sx.split()[0])
                sp = fitz.Pixmap(doc, sxref)
                if sp.n == 1 and not sp.alpha:
                    smask = (sxref, Image.frombytes("L", (sp.width, sp.height), sp.samples))
            out.append(dict(xref=xref, w_in=win, h_in=hin, raw=raw, im=im, smask=smask))
        except Exception:
            continue
    return out


def _encode(im, quality):
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=quality, optimize=True, progressive=True, subsampling=2 if im.mode == "RGB" else 0)
    return buf.getvalue()


def _fit(im, w_in, h_in, dpi):
    """Resample to the target dpi for its drawn size. Never upscale."""
    tw, th = round(w_in * dpi), round(h_in * dpi)
    if tw >= im.width and th >= im.height:
        return im
    s = max(tw / im.width, th / im.height)          # keep aspect, use the larger need
    s = min(1.0, s)
    nw, nh = max(1, round(im.width * s)), max(1, round(im.height * s))
    return im.resize((nw, nh), Image.LANCZOS, reducing_gap=3.0)


def _rewrite(src, images, dpi, quality, fitz):
    doc = fitz.open(stream=src, filetype="pdf")
    for it in images:
        x = it["xref"]
        im = _fit(it["im"], it["w_in"], it["h_in"], dpi)
        data = _encode(im, quality)
        if len(data) >= it["raw"] * 0.95:            # no real gain: keep the original
            continue
        doc.update_stream(x, data, compress=0)
        doc.xref_set_key(x, "Filter", "/DCTDecode")
        doc.xref_set_key(x, "Width", str(im.width))
        doc.xref_set_key(x, "Height", str(im.height))
        doc.xref_set_key(x, "BitsPerComponent", "8")
        doc.xref_set_key(x, "ColorSpace", "/DeviceGray" if im.mode == "L" else "/DeviceRGB")
        for k in ("DecodeParms", "Decode", "Length1"):
            doc.xref_set_key(x, k, "null")
        if it["smask"]:
            sxref, sm = it["smask"]
            if sm.width > im.width or sm.height > im.height:
                sm = sm.resize(im.size, Image.LANCZOS)
                doc.update_stream(sxref, sm.tobytes())    # flate-compressed by update_stream
                doc.xref_set_key(sxref, "Width", str(sm.width))
                doc.xref_set_key(sxref, "Height", str(sm.height))
                doc.xref_set_key(sxref, "BitsPerComponent", "8")
                doc.xref_set_key(sxref, "ColorSpace", "/DeviceGray")
                for k in ("DecodeParms", "Decode"):
                    doc.xref_set_key(sxref, k, "null")
                doc.xref_set_key(sxref, "Filter", "/FlateDecode")
    _lean(doc)
    data = doc.tobytes(garbage=4, deflate=True, deflate_images=True, deflate_fonts=True, clean=True, use_objstms=1, compression_effort=9)
    doc.close()
    return data


def _lean(doc):
    try:
        doc.subset_fonts()
    except Exception:
        pass
    for page in doc:                                  # editor private data and embedded thumbnails
        for k in ("PieceInfo", "Thumb"):
            try:
                if doc.xref_get_key(page.xref, k)[0] != "null":
                    doc.xref_set_key(page.xref, k, "null")
            except Exception:
                pass
    try:
        cat = doc.pdf_catalog()
        if doc.xref_get_key(cat, "PieceInfo")[0] != "null":
            doc.xref_set_key(cat, "PieceInfo", "null")
    except Exception:
        pass


def compress_pdf(src, fitz, level="recommended", target=None):
    """Returns (bytes, info). target = wanted size in bytes (optional, overrides level)."""
    doc = fitz.open(stream=src, filetype="pdf")
    if doc.needs_pass:
        raise ValueError("This PDF is password-protected.")
    images = _load_images(doc, fitz)
    doc.close()
    tried = []
    if target:
        # binary search on the ladder for the gentlest setting that fits. When nothing fits the search
        # ends on the hardest rung, so `smallest` is that file: the best we can do.
        lo, hi, best, smallest = 0, len(LADDER) - 1, None, None
        while lo <= hi:
            mid = (lo + hi) // 2
            data = _rewrite(src, images, *LADDER[mid], fitz)
            tried.append(LADDER[mid])
            if smallest is None or len(data) < len(smallest[0]):
                smallest = (data, LADDER[mid])
            if len(data) <= target:
                best, hi = (data, LADDER[mid]), mid - 1
            else:
                lo = mid + 1
        data, (dpi, q) = best or smallest
    else:
        dpi, q = LEVELS.get(level, LEVELS["recommended"])
        data = _rewrite(src, images, dpi, q, fitz)
    kept = False
    if len(data) >= len(src):
        data, kept = src, True
    return data, dict(dpi=dpi, quality=q, images=len(images), kept_original=kept, fits=(not target or len(data) <= target))


def estimate_levels(src, fitz):
    """Real output size for every level, decoding the images only once. {level: bytes}."""
    doc = fitz.open(stream=src, filetype="pdf")
    if doc.needs_pass:
        raise ValueError("This PDF is password-protected.")
    images = _load_images(doc, fitz)
    doc.close()
    out = {}
    for name, (dpi, q) in LEVELS.items():
        out[name] = min(len(src), len(_rewrite(src, images, dpi, q, fitz)))
    return out
