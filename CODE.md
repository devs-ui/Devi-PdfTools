# Dev's Productivity Studio

A browser-native, client-side document & media processing studio. All file transformations run entirely in the browser — no server, no data transmission.

## Overview

- **Type:** Static web application (HTML + CSS + vanilla JavaScript)
- **Architecture:** 100% client-side. Files are processed in-memory via Canvas API and bundled browser libraries (PDF.js, pdf-lib, jsPDF, Cropper.js).
- **Entry point:** `index.html`

## File Structure

| File | Purpose |
|------|---------|
| `index.html` | Single-page layout, tab navigation, all UI markup |
| `style.css` | Styling (glassmorphism/neumorphic design) |
| `main.js` | Tab switching, global loader/toast, dropzone drag & drop, clipboard paste, feedback modal |
| `signature.js` | Signature cropping + background removal module |
| `enhancer.js` | PDF/image brightness & contrast enhancer |
| `converter.js` | Universal format converter (image, PDF & Word) |
| `compressor.js` | PDF compressor (rasterize → JPEG → re-embed) |
| `sign.js` | E-signature: draw/upload, click-to-place, pdf-lib overlay |
| `repair.js` | PDF repair: structural rebuild, raster-rebuild fallback |
| `ocr.js` | Searchable PDFs: Tesseract words → invisible text layer |
| `edit.js` | PDF annotation: pen/text/shapes/arrow/highlight, vector export |

## External Dependencies (CDN)

Loaded in `index.html`:

- **Cropper.js** 1.5.13 — crop UI for the signature module
- **PDF.js** 2.14.305 (`pdfjsLib`) — PDF rendering to canvas
- **jsPDF** 2.5.0 (`window.jspdf`) — PDF generation
- **pdf-lib** (`PDFLib`) — PDF document creation/embedding
- **docx** 8.5.0 (`window.docx`) — editable Word (.docx) generation; converter falls back to Word-compatible HTML (.doc) if the CDN is unreachable
- **Tesseract.js** 5 (`window.Tesseract`) — on-device OCR (English) for scanned PDFs with no text layer

These are loaded from cloudflare CDN / unpkg. The worker for PDF.js is also fetched from CDN (see `main.js`).

## Global Utilities (`main.js`)

- `switchTab(tabId)` — toggles between tool sections and their nav buttons.
- `showLoader(text)` / `hideLoader()` — shows/hides the global full-screen loader overlay.
- **Dropzones** — every tool section has a `<div class="dropzone">`; `main.js` wires up:
  - **Drag & drop** file assignment (`dragover`, `dragleave`, `drop`).
  - **Clipboard paste** (Ctrl+V) — routes pasted files to the currently active tab, filtered by the input's `accept` attribute via `matchesAccept()`, targeting `getActiveDropzone()`.
  - **File info badge** — displays selected filenames with a remove (✕) button via `updateFileInfo()` / `clearSelectedFile()`.
- `showToast(message)` — transient toast notification (3s).
- **Feedback modal** — `sendFeedback()` opens the user's mail client with a pre-filled feedback email.

## Modules

### 1. Signature Extractor (`signature.js`)
**Tab:** ⌂ → 🖋 Cropper · Input: a single image

- User uploads an image; Cropper.js is initialized (`viewMode: 1`, `autoCropArea: 0.5`).
- Clicking **Extract Signature** crops the selected region onto a hidden canvas.
- `processSignature()` applies color-keying per pixel:
  - Computes brightness with the standard luminance formula `0.299R + 0.587G + 0.114B`.
  - Pixels brighter than threshold (160) become **transparent** (alpha = 0).
  - Darker pixels (the "ink") are recolored to the chosen target color (default black) with alpha 255.
- The processed result is shown as a PNG and can be either **downloaded** or **copied to clipboard** (`ClipboardItem`).

### 2. PDF Legibility Enhancer (`enhancer.js`)
**Tab:** 📄 Enhancer · Input: PDF / PNG / JPEG (multi-file)

- Rendering:
  - PDF pages are rasterized at scale 2 via PDF.js.
  - Images are drawn to canvas directly.
  - Original pixel data is stored in `originalImagesData` (module-level array); each render also creates a preview canvas.
- **Live filtering** driven by two sliders, re-run on every `input` event:
  - `darkness` (−100..100): darkens pixels currently below RGB 150 (each channel minus `darkness`, floored at 0).
  - `whiteness` (−100..100): brightens pixels currently above RGB 100 (each channel plus `whiteness`, capped at 255).
  - Filters are applied on an independent copy of the original `ImageData`, so originals are never mutated.
- Export: slides-output as **PDF** (one page per canvas via jsPDF) or as **PNG/JPEG** files (`Enhanced_Page_N.*`).

### 3. Universal Format Converter (`converter.js`)
**Tab:** 🔁 Converter · Input: images + PDF (multi-file) → output: PDF / JPEG / PNG / WebP / Word (DOCX)

- `convertFiles()` iterates each selected file and dispatches by MIME type (Word output branches to `convertToWord()` first).
- **Image → target format:** drawn to canvas; if PDF, wrapped with jsPDF (landscape/portrait chosen by aspect ratio), otherwise exported directly as data URL of the chosen format.
- **PDF → image format:** each page rasterized at scale 2 and downloaded individually as `<name>_page<N>.<ext>`.
- **PDF → Word:** text-layer extraction via `getTextContent()` (no rasterizing), lines regrouped by `pdfItemsToParagraphs()` into `docx.Paragraph`s with page breaks → editable `.docx`. If no text layer exists (scanned PDF), pages are rasterized and read with Tesseract OCR (`ocrPdfPages()`, English, live progress in the loader). Both paths share `downloadWordPages()`.
- **Image → Word:** image embedded in a `.docx` capped at 600 px wide.
- PDF → PDF just re-downloads the original file.
- Each result downloads via `triggerDownload()`, which appends the anchor to the DOM (Firefox-safe) and revokes blob URLs after 4 s to avoid leaks.

### 4. Dynamic PDF Compressor (`compressor.js`)
**Tab:** 📉 Compressor · Input: single PDF

- Warns (via `confirm`) if the source is already under 1 MB.
- Rasterizes every page at scale **2.5** to a canvas, converts to a JPEG data URL at the chosen quality (0.05–1, default 0.5), then embeds the JPEG into a new pdf-lib document.
- Page dimensions are scaled back by 2.5 to preserve original physical size.
- Saves the result as `compressed.pdf` and reports the new size via toast.
- `updateQualityLabel()` maps the quality slider value to a friendly preset name.

### 5. Sign PDF (`sign.js`)
**Tab:** ✍️ Sign · Input: single PDF + drawn/uploaded/photographed signature

- Sources: `#signPad` drawing (ink color picker), file upload, or device camera (`getUserMedia` modal). `getSignatureCanvas()` keys out light pixels (brightness > 200) so paper/photo backgrounds never embed as opaque boxes; a live thumbnail shows exactly what gets stamped.
- Placement kinds: signature image, auto date (3 formats), name, or custom text. Each signature placement snapshots its image bytes, so multiple different signatures/initials coexist in one document.
- Preview renders true ghosts (image + rotation) over the page. An explicit 📍 Place / ✋ Move mode toggle separates placing from dragging, so grabbing a signature can never spawn a new one; Move mode drags via pointer capture, Place mode only places.
- Clicking (Move) or placing selects a signature (dashed ring); the Size slider then live-resizes it — width for images, font size for date/name/text fields, in both preview and export.
- Export embeds each image once and `drawImage`s placements with rotation (Y-flipped origin); text fields use Helvetica → `signed.pdf`. UI carries an honest "not a certificate-based digital signature" note.

### 6. Repair PDF (`repair.js`)
**Tab:** 🛠️ Repair · Input: one or more PDFs

- **Fast path:** `PDFDocument.load()` + `save()` rewrites broken cross-reference tables; output is re-loaded to verify it opens.
- **Fallback:** pages rendered via PDF.js and rebuilt as JPEGs (vector content is rasterized — labeled honestly in the results list).
- Per-file result rows report method, page count, size delta, and a download link.

### 7. PDF OCR (`ocr.js`)
**Tab:** 🔍 OCR · Input: PDFs + images (multi-file) → output: searchable PDF per file

- Each page rasterized at scale 2, recognized with Tesseract (`eng/spa/fra/deu` selectable), word boxes returned via `data.words`.
- Output built in pdf-lib: page image + every word drawn with `opacity: 0` Helvetica at word height → invisible but selectable/searchable text. Page size = pixels / 2 (= original points for PDF sources).
- No PDF/A export and no deskewing — deliberately out of scope.

### 8. Edit PDF (`edit.js` → `PDFEditor` IIFE)
**Tab:** ✏️ Edit · Input: single PDF

- Architecture: encapsulated module — `CONFIG` (scale, cursors, fonts, icons), centralized `state` (doc, page, zoom, outputScale, tool, anns, redo, styles, pan, live-text, search), `DOM` registry filled by `initDOM()`, `imgCache`/`fontCache`, offscreen `baseCanvas`. All listeners bound in `init()` (runs on `DOMContentLoaded`); public API is `{ init, setZoom, renderPage, gotoPage, editUndo, editRedo }`.
- HiDPI rendering: `renderPDFPage()` rasterizes at viewport × DPR (capped at 2) with a canvas transform, so pages stay sharp on retina displays. Canvas space is therefore device px — coords, export factor `k`, zoom sizing, Fit math, and search boxes all normalize through `state.outputScale`.

- Fullscreen Photoshop shell (`#tab-edit.active` → fixed overlay, z-index 90 so loader/toast/modals stay above): top action bar (file/page/zoom/search/undo/export) that wraps at any width with non-shrinking buttons, flat icon toolbar, thumbnail sidebar (auto-hides when empty), checkerboard canvas well, right properties + layers dock, bottom status bar. Shell CSS lives in `style.css`; mobile stacks via a ≤900px query.
- Keyboard: single-key tool shortcuts (V/H/P/T/I/S/R/O/C/L/A/D/M/E, shown in rail tooltips) active only on the Edit tab while not typing; Ctrl/Cmd+Z, Ctrl+Y / Ctrl+Shift+Z for history.
- Toolbar is a flat labeled list (no flyout groups — `initRail` safely no-ops); `.tool-btn` activation, per-tool memory, and contextual panels work unchanged against the new markup.
- Photoshop skin scoped to `#tab-edit`: flat charcoal panels, square dense controls, uppercase micro-headers, grouped rail separators, dark canvas well, and a live status bar (page · zoom · layer count).
- Layers panel (`renderEditLayers()`): per-page annotation list with show/hide eye and delete (deletions feed the redo stack); `hidden` layers are skipped in both canvas redraw and PDF export.
- Right panel: permanent Color section (stroke/text color, swatches, fill + opacity) plus contextual property groups — Text (font/size/B-I-U-S/default text), Shape (line width), Draw (line width), Image (upload), Stamp (preset); property rows are stable elements re-parented by `showPropsFor()` so listeners survive, and the eraser shows a hint instead.
- Canvas editor over a pristine offscreen page render. Tools: pen, live text, image (PNG/JPG/WebP normalized to PNG), stamp (one-click APPROVED/DRAFT/… bold marks), box, rounded rect, circle, line, arrow, double arrow, highlight, eraser (bbox hit-test delete).
- Marker color swatches (yellow/magenta/green/cyan/red) set the shared color in one tap; each tool additionally remembers its own last-used style (snapshot/restore on switch) as built-in presets.
- Text is typed into a live overlay (`.live-text-overlay`) styled with the exact size/family/color/B/I/U/S — Enter commits, Esc cancels, switching any property re-styles it mid-typing.
- Navigation: thumbnail strip, jump-to-page, pixel-exact zoom (10–800%, canvas sized in px so zoom is absolute and Fit math is correct) + fit-width/fit-height + auto-fit on file load; `#editCanvas`/`#signPreview` explicitly opt out of the global `canvas { max-width: 100% }` rule, which otherwise clamps every zoom level. Search steps sequentially through matches (‹/› with wraparound) with a live result counter.
- Move tool (↖️, rail top): click to select any annotation (dashed ring, Esc deselects), drag to reposition text/shapes/strokes/images; annotations carry stable ids assigned in `pushAnn()`. Hold Shift while dragging shapes: lines/arrows snap to 15°, boxes/circles/highlights constrain to squares.
- Contained app frame (desktop ≥1024px): fixed `100dvh`-based workspace height; only the canvas well scrolls (`overscroll-behavior: contain`), rail/nav/thumbs/search/colors stay pinned; mobile uses a bounded `70dvh` well. Empty-state placeholder until a file loads. The well uses start-aligned overflow (never `center`) so zoomed pages stay fully pannable, and the canvas is `flex: none` so flex-shrink can't squeeze it back down.
- Viewport tools: ✋ Hand rail slot + spacebar-held pan (pointer-capture drag on scroll offsets), Ctrl/Cmd+wheel zoom anchored at the cursor. Shared `editUndo()`/`editRedo()` behind buttons and Ctrl/Cmd+Z, Ctrl+Y / Ctrl+Shift+Z (skipped while typing); per-tool cursors via `EDIT_CURSORS`.
- Live-text integrity: open editors commit on tool/property-unrelated page changes (nav, search jump, thumbs, zoom, well scroll) and discard on file change, so text can never land on the wrong page.
- Shapes: stroke color/width + optional fill, solid by default with a dedicated fill-opacity slider (10–100%); highlight keeps its fixed translucency.
- Undo/redo stacks with live count badges; search indexes `getTextContent()` per page with jump-to-page result rows and temporary highlight overlay (never exported); CSS zoom keeps stored coordinates valid.
- Export reloads original bytes in pdf-lib and redraws every annotation in **vector** form (`drawText/drawRectangle/drawEllipse/drawLine/drawSvgPath`); fonts resolve lazily to the 12 Helvetica/Times/Courier variants (cache cleared per document). Original page content is preserved underneath.
- Deliberately out of scope: certified redaction (overlays can't remove underlying text), comments/threads, layer ordering, page organize/merge, watermarks.

## Data Flow Summary

```
File input (drop / click / paste)
   → Canvas rasterization (PDF.js or Image element)
   → Per-pixel / quality processing (ImageData or canvas.toDataURL)
   → Re-packaging (pdf-lib, jsPDF) or direct data-URL/blob download
```

## Configuration Points

- PDF worker source: `main.js:2` (Cloudflare CDN path for pdf.min.js 2.14.305).
- Signature luminance threshold: `signature.js:65` (`160`).
- Enhancer RGB cutoffs: `enhancer.js` (`150` dark / `100` light).
- Compressor render scale: `compressor.js:29` (`2.5`); converter/enhancer scale: `2`.
- Feedback email: `main.js:144`.