const repairInput = document.getElementById('repairInput');
const repairResults = document.getElementById('repairResults');

function kb(bytes) {
  return (bytes / 1024).toFixed(1) + ' KB';
}

function repairRow({ name, ok, meta, blob, outName }) {
  const row = document.createElement('div');
  row.className = 'result-row glass-inset ' + (ok ? 'ok' : 'bad');

  const badge = document.createElement('span');
  badge.className = ok ? 'r-ok' : 'r-bad';
  badge.textContent = ok ? 'Repaired' : 'Failed';

  const title = document.createElement('span');
  title.className = 'r-name';
  title.textContent = name;

  const info = document.createElement('span');
  info.className = 'r-meta';
  info.textContent = meta;

  row.append(badge, title, info);

  if (ok && blob) {
    const link = document.createElement('a');
    link.className = 'btn btn-neumorphic-primary';
    link.href = URL.createObjectURL(blob);
    link.download = outName;
    link.textContent = 'Download';
    row.appendChild(link);
  }
  repairResults.prepend(row);
}

// Last resort: render every readable page and rebuild the file from images.
async function rasterRebuild(bytes) {
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
  const outDoc = await PDFLib.PDFDocument.create();
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const imgBytes = await fetch(canvas.toDataURL('image/jpeg', 0.85)).then(r => r.arrayBuffer());
    const img = await outDoc.embedJpg(imgBytes);
    const w = viewport.width / 2, h = viewport.height / 2;
    outDoc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  return { saved: await outDoc.save(), pages: pdf.numPages };
}

document.getElementById('repairBtn').addEventListener('click', async () => {
  const files = repairInput.files;
  if (!files.length) return alert('Please select a PDF file first.');

  showLoader('Repairing PDFs...');
  try {
    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      showLoader(`Repairing ${idx + 1} of ${files.length}: ${file.name}`);
      const bytes = await file.arrayBuffer();
      const outName = file.name.replace(/\.pdf$/i, '') + '_repaired.pdf';

      try {
        // Fast path: reload + resave rewrites broken cross-reference tables.
        const doc = await PDFLib.PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
        const saved = await doc.save();
        await PDFLib.PDFDocument.load(saved.slice()); // verify the output opens
        repairRow({
          name: file.name, ok: true,
          meta: `${doc.getPageCount()} pages · ${kb(file.size)} → ${kb(saved.byteLength)} · structure rebuilt`,
          blob: new Blob([saved], { type: 'application/pdf' }), outName
        });
      } catch (structuralErr) {
        try {
          const { saved, pages } = await rasterRebuild(bytes);
          repairRow({
            name: file.name, ok: true,
            meta: `${pages} readable pages · ${kb(file.size)} → ${kb(saved.byteLength)} · rebuilt from page images (vector content rasterized)`,
            blob: new Blob([saved], { type: 'application/pdf' }), outName
          });
        } catch (rasterErr) {
          repairRow({
            name: file.name, ok: false,
            meta: `Unrecoverable: ${rasterErr.message || structuralErr.message}`
          });
        }
      }
    }
  } finally {
    hideLoader();
  }
});
