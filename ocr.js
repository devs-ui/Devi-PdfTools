const ocrInput = document.getElementById('ocrInput');
const ocrLang = document.getElementById('ocrLang');
const ocrStatus = document.getElementById('ocrStatus');

const OCR_SCALE = 2; // raster scale; page size (pt) = pixels / OCR_SCALE

async function ocrCanvas(canvas, lang, label) {
  const { data } = await Tesseract.recognize(canvas, lang, {
    logger: m => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        showLoader(`${label} — ${Math.round(m.progress * 100)}%`);
      }
    }
  });
  return (data.words || [])
    .filter(w => w.text && w.text.trim())
    .map(w => ({ text: w.text.trim(), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));
}

async function ocrPdfFile(file, lang) {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    showLoader(`OCR: page ${n} of ${pdf.numPages} (${file.name})...`);
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: OCR_SCALE });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const imgBytes = await fetch(canvas.toDataURL('image/jpeg', 0.85)).then(r => r.arrayBuffer());
    const words = await ocrCanvas(canvas, lang, `OCR: page ${n} of ${pdf.numPages}`);
    pages.push({ imgBytes, w: viewport.width / OCR_SCALE, h: viewport.height / OCR_SCALE, words });
  }
  return pages;
}

function ocrImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxW = 2200;
      const scale = Math.min(1, maxW / img.naturalWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image.')); };
    img.src = url;
  });
}

document.getElementById('ocrBtn').addEventListener('click', async () => {
  const files = ocrInput.files;
  if (!files.length) return alert('Please select a file first.');
  if (!window.Tesseract) return alert('OCR library failed to load. Check your connection and try again.');

  const lang = ocrLang.value || 'eng';
  showLoader('Running OCR...');
  ocrStatus.innerText = '';

  try {
    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      let pages = [];

      if (file.type === 'application/pdf') {
        pages = await ocrPdfFile(file, lang);
      } else if (file.type.startsWith('image/')) {
        showLoader(`OCR: reading image (${file.name})...`);
        const canvas = await ocrImageFile(file);
        const imgBytes = await fetch(canvas.toDataURL('image/jpeg', 0.9)).then(r => r.arrayBuffer());
        const words = await ocrCanvas(canvas, lang, 'OCR: reading image');
        // Page size is defined from the same canvas, so word boxes map 1:1.
        pages = [{ imgBytes, w: canvas.width / OCR_SCALE, h: canvas.height / OCR_SCALE, words }];
      } else {
        ocrStatus.innerText = `Skipped unsupported file: ${file.name}`;
        continue;
      }

      const found = pages.reduce((n, p) => n + p.words.length, 0);
      if (!found) {
        ocrStatus.innerText = `No text recognized in ${file.name}. The scan may be too blurry.`;
        continue;
      }

      showLoader('Building searchable PDF...');
      const outDoc = await PDFLib.PDFDocument.create();
      const font = await outDoc.embedFont(PDFLib.StandardFonts.Helvetica);

      for (const p of pages) {
        const img = await outDoc.embedJpg(p.imgBytes);
        const page = outDoc.addPage([p.w, p.h]);
        page.drawImage(img, { x: 0, y: 0, width: p.w, height: p.h });
        // Invisible but selectable/searchable text over the scan.
        for (const w of p.words) {
          const size = Math.max(4, ((w.y1 - w.y0) / OCR_SCALE) * 0.95);
          page.drawText(w.text, {
            x: w.x0 / OCR_SCALE,
            y: p.h - w.y1 / OCR_SCALE,
            size, font,
            color: PDFLib.rgb(0, 0, 0),
            opacity: 0
          });
        }
      }

      const out = await outDoc.save();
      const base = (file.name || 'scan').replace(/\.[^.]+$/, '') || 'scan';
      triggerDownload(new Blob([out], { type: 'application/pdf' }), `${base}_searchable.pdf`);
      ocrStatus.innerText = `Done: ${file.name} → ${found} words recognized.`;
    }
  } catch (err) {
    alert('OCR failed: ' + err.message);
  } finally {
    hideLoader();
  }
});
