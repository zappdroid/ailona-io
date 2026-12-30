# LumaPDF

Browser-only PDF editor for lumapdf.ailona.io. Static files, no build step: PDF.js renders, pdf-lib writes, everything runs on the user's device.

- `js/state.js` document model + undo/redo (objects live in page "base space": PDF points, unrotated, y down)
- `js/load.js` opening PDFs/images, existing form fields, text extraction
- `js/viewer.js` pages, editing layer, all pointer tools
- `js/export.js` writes edits into a real PDF (text, images, shapes, annotations, AcroForm fields, raster redaction)
- `js/props.js`, `js/dialogs.js`, `js/app.js` UI
- `vendor/` pinned pdf.js 4.10.38, pdf-lib 1.17.1, fflate (licenses alongside)

Server tools (`services/pdf-api`, PyMuPDF): true edits of original text, OCR, and compression (`/api/pdf/compress`: photos resampled to the dpi they are drawn at + optimized JPEG, fonts subset, streams re-deflated; levels basic/recommended/strong or an exact target size).

Signature requests: `js/esign.js` (sender), `sign/` + `js/signpage.js` (client), `css/esign.css`; server in `services/motion-api/sign.py`, which explains the security model.

Not yet: PDF→Word/Excel, password encryption, phone codes, UAE Pass.
