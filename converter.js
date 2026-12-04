const fileInput = document.getElementById('fileInput');
const convertTo = document.getElementById('convertTo');

async function convertFiles() {
  const files = fileInput.files;
  const format = convertTo.value;

  if (!files.length) return alert('Please select a file first.');

  showLoader("Converting files...");

  try {
    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      showLoader(`Converting ${idx + 1} of ${files.length}: ${file.name}`);
      if (format === 'docx') {
        await convertToWord(file);
      } else if (file.type.startsWith('image/')) {
        await convertImageFile(file, format);
      } else if (file.type === 'application/pdf') {
        await convertPDFFile(file, format);
      }
    }
  } catch (err) {
    alert("Conversion error: " + err.message);
  } finally {
    hideLoader();
  }
}

function convertImageFile(file, format) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.getContext('2d').drawImage(img, 0, 0);

        if (format === 'pdf') {
          const { jsPDF } = window.jspdf;
          const pdf = new jsPDF({
            orientation: img.width > img.height ? "l" : "p",
            unit: "px",
            format: [img.width, img.height]
          });
          pdf.addImage(canvas.toDataURL('image/jpeg', 1.0), 'JPEG', 0, 0, img.width, img.height);
          triggerDownload(pdf.output('blob'), `${file.name.split('.')[0]}.${format}`);
        } else {
          triggerDownload(canvas.toDataURL(`image/${format}`), `${file.name.split('.')[0]}.${format}`);
        }
        resolve();
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function convertPDFFile(file, format) {
  if (format === 'pdf') return triggerDownload(file, file.name);

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');

    await page.render({ canvasContext: ctx, viewport }).promise;
    triggerDownload(canvas.toDataURL(`image/${format}`), `${file.name.split('.')[0]}_page${pageNum}.${format}`);
  }
}

function triggerDownload(content, filename) {
  const link = document.createElement('a');
  const url = typeof content === 'string' ? content : URL.createObjectURL(content);
  link.href = url;
  link.download = filename;
  // Must be in the DOM for Firefox; revoked afterwards to avoid blob URL leaks.
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (url !== content) setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function baseName(filename) {
  return (filename || 'document').replace(/\.[^.]+$/, '') || 'document';
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Group pdf.js text items into lines (top-to-bottom) and reading order (left-to-right).
function pdfItemsToParagraphs(items) {
  const lines = new Map();
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const key = Math.round(it.transform[5] / 4) * 4;
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push(it);
  }
  return [...lines.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, parts]) => {
      parts.sort((a, b) => a.transform[4] - b.transform[4]);
      let text = '';
      for (const p of parts) {
        if (text && !text.endsWith(' ') && !p.str.startsWith(' ')) text += ' ';
        text += p.str;
      }
      return text.trim();
    })
    .filter(Boolean);
}

function paragraphsToWordHTML(title, pages) {
  const body = pages
    .map(paras => paras.length
      ? paras.map(p => `<p>${escapeHtml(p)}</p>`).join('')
      : '<p>&nbsp;</p>')
    .join('<p style="page-break-before: always;">&nbsp;</p>');
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>${body}</body></html>`;
}

async function convertToWord(file) {
  if (file.type === 'application/pdf') {
    await convertPDFToWord(file);
  } else if (file.type.startsWith('image/')) {
    await convertImageToWord(file);
  } else {
    alert(`Word export does not support: ${file.name}`);
  }
}

// PDF -> editable Word: extracts the text layer (fast, no rasterizing).
// Falls back to Word-compatible HTML if the docx CDN is unreachable.
async function convertPDFToWord(file) {
  const base = baseName(file.name);
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const pages = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    pages.push(pdfItemsToParagraphs(textContent.items));
  }

  // No text layer (scanned PDF) -> fall back to on-device OCR.
  let content = pages.some(p => p.length) ? pages : [];
  if (!content.length) {
    if (!window.Tesseract) {
      alert(`No extractable text found in ${file.name}, and the OCR library failed to load. Check your connection and try again.`);
      return;
    }
    content = await ocrPdfPages(pdf);
    if (!content.length) {
      alert(`Could not read any text from ${file.name}, even with OCR. The scan may be too blurry.`);
      return;
    }
  }

  await downloadWordPages(base, content);
}

async function downloadWordPages(base, pages) {
  if (window.docx) {
    const children = [];
    pages.forEach((paras, i) => {
      for (const text of (paras.length ? paras : [''])) children.push(new docx.Paragraph(text));
      if (i < pages.length - 1) children.push(new docx.Paragraph({ children: [new docx.PageBreak()] }));
    });
    const doc = new docx.Document({ sections: [{ children }] });
    triggerDownload(await docx.Packer.toBlob(doc), `${base}.docx`);
  } else {
    triggerDownload(
      new Blob(['\ufeff' + paragraphsToWordHTML(base, pages)], { type: 'application/msword' }),
      `${base}.doc`
    );
  }
}

function ocrTextToParagraphs(text) {
  return text.split(/\n+/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

// Rasterize each page and read it with Tesseract (English). Slow on big files — loader shows live progress.
async function ocrPdfPages(pdf) {
  const pages = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    showLoader(`OCR: reading page ${pageNum} of ${pdf.numPages}...`);
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;

    const { data } = await Tesseract.recognize(canvas, 'eng', {
      logger: m => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          showLoader(`OCR: page ${pageNum} of ${pdf.numPages} — ${Math.round(m.progress * 100)}%`);
        }
      }
    });
    pages.push(ocrTextToParagraphs(data.text || ''));
  }
  return pages.some(p => p.length) ? pages : [];
}

function loadImageSize(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.width, height: img.height });
    img.onerror = reject;
    img.src = url;
  });
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Image -> editable Word: embeds the image in a .docx (or .doc fallback).
async function convertImageToWord(file) {
  const base = baseName(file.name);
  const url = URL.createObjectURL(file);
  try {
    const { width, height } = await loadImageSize(url);
    const scale = Math.min(1, 600 / width);
    const w = Math.round(width * scale), h = Math.round(height * scale);

    if (window.docx) {
      const buffer = await file.arrayBuffer();
      const doc = new docx.Document({
        sections: [{ children: [new docx.Paragraph({ children: [new docx.ImageRun({ data: buffer, transformation: { width: w, height: h } })] })] }]
      });
      triggerDownload(await docx.Packer.toBlob(doc), `${base}.docx`);
    } else {
      const dataUrl = await readAsDataURL(file);
      const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${escapeHtml(base)}</title></head><body><p><img src="${dataUrl}" width="${w}" height="${h}"></p></body></html>`;
      triggerDownload(new Blob(['\ufeff' + html], { type: 'application/msword' }), `${base}.doc`);
    }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}