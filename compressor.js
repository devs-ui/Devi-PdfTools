const pdfInput = document.getElementById('pdfInput');
const qualityInput = document.getElementById('quality');
const statusDiv = document.getElementById('status');

async function compressPDF() {
  if (!pdfInput.files.length) return alert("Please select a PDF file.");

  const file = pdfInput.files[0];
  const fileSizeKB = file.size / 1024;
  
  if (fileSizeKB < 1000) {
    if (!confirm(`Original size: ${fileSizeKB.toFixed(2)} KB.\nPDF is already small. Continue compression?`)) {
      statusDiv.innerText = "Compression canceled.";
      return;
    }
  }

  showLoader("Compressing PDF pages... Please wait.");

  try {
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
    const newPdf = await PDFLib.PDFDocument.create();
    const jpegQuality = Math.max(0.05, Math.min(1, parseFloat(qualityInput.value) || 0.3));

    for (let i = 1; i <= pdf.numPages; i++) {
      showLoader(`Compressing page ${i} of ${pdf.numPages}...`);
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 2.5 }); 
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;

      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;

      const dataUrl = canvas.toDataURL("image/jpeg", jpegQuality);
      const imageBytes = await fetch(dataUrl).then(res => res.arrayBuffer());

      const embeddedImg = await newPdf.embedJpg(imageBytes);
      const pdfWidth = viewport.width / 2.5; 
      const pdfHeight = viewport.height / 2.5;
      
      const newPage = newPdf.addPage([pdfWidth, pdfHeight]);
      newPage.drawImage(embeddedImg, { x: 0, y: 0, width: pdfWidth, height: pdfHeight });
    }

    const compressedBytes = await newPdf.save();
    const compressedSizeKB = (compressedBytes.byteLength / 1024).toFixed(2);

    const blob = new Blob([compressedBytes], { type: "application/pdf" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = "compressed.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);

    statusDiv.innerText = "";
    showToast(`Compressed to ${compressedSizeKB} KB`);
  } catch (err) {
    alert("Compression failed: " + err.message);
  } finally {
    hideLoader();
  }
}

function updateQualityLabel() {
  const val = parseFloat(qualityInput.value);
  const label = document.getElementById('qualityLabel');
  
  if (val <= 0.1) label.textContent = 'Ultra Compress';
  else if (val <= 0.3) label.textContent = 'Low Quality';
  else if (val <= 0.7) label.textContent = 'Medium Quality';
  else if (val < 1.0) label.textContent = 'High Quality';
  else label.textContent = 'Max Quality';
}