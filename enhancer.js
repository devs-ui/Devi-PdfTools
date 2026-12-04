const enhancerFileInput = document.getElementById('fileUpload');
const enhancerDarknessInput = document.getElementById('darkness');
const enhancerWhitenessInput = document.getElementById('whiteness');
const enhancerCanvasContainer = document.getElementById('canvasContainer');
const enhancerDownloadFormat = document.getElementById('downloadFormat');

let originalImagesData = [];

enhancerFileInput.addEventListener('change', async (e) => {
  const files = e.target.files;
  if (!files.length) return;

  showLoader("Loading document...");
  enhancerCanvasContainer.innerHTML = '';
  originalImagesData = [];

  for (let file of files) {
    if (file.type === 'application/pdf') {
      const buffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        storeAndRenderEnhancerCanvas(canvas);
      }
    } else {
      const img = new Image();
      img.src = URL.createObjectURL(file);
      await new Promise(res => img.onload = res);
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext('2d').drawImage(img, 0, 0);
      storeAndRenderEnhancerCanvas(canvas);
    }
  }
  hideLoader();
});

function storeAndRenderEnhancerCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  originalImagesData.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
  
  const displayCanvas = document.createElement('canvas');
  displayCanvas.className = "glass-panel";
  displayCanvas.style.maxWidth = '100%';
  displayCanvas.width = canvas.width;
  displayCanvas.height = canvas.height;
  enhancerCanvasContainer.appendChild(displayCanvas);
  
  applyEnhancerFilters();
}

function applyEnhancerFilters() {
  const darkness = parseInt(enhancerDarknessInput.value);
  const whiteness = parseInt(enhancerWhitenessInput.value);
  
  document.getElementById('darknessVal').textContent = darkness;
  document.getElementById('whitenessVal').textContent = whiteness;

  const canvases = enhancerCanvasContainer.querySelectorAll('canvas');
  
  canvases.forEach((canvas, index) => {
    const ctx = canvas.getContext('2d');
    const originalData = originalImagesData[index];
    if (!originalData) return;

    const imgData = new ImageData(
      new Uint8ClampedArray(originalData.data),
      originalData.width,
      originalData.height
    );

    for (let i = 0; i < imgData.data.length; i += 4) {
      let r = imgData.data[i], g = imgData.data[i+1], b = imgData.data[i+2];

      if (darkness > 0 && r < 150 && g < 150 && b < 150) {
        imgData.data[i] = Math.max(0, r - darkness);
        imgData.data[i+1] = Math.max(0, g - darkness);
        imgData.data[i+2] = Math.max(0, b - darkness);
      }

      if (whiteness > 0 && r > 100 && g > 100 && b > 100) {
        imgData.data[i] = Math.min(255, r + whiteness);
        imgData.data[i+1] = Math.min(255, g + whiteness);
        imgData.data[i+2] = Math.min(255, b + whiteness);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  });
}

enhancerDarknessInput.addEventListener('input', applyEnhancerFilters);
enhancerWhitenessInput.addEventListener('input', applyEnhancerFilters);

async function handleDownload() {
  if (!originalImagesData.length) return alert('No file to download');
  
  const format = enhancerDownloadFormat.value;
  showLoader("Generating download...");
  const canvases = enhancerCanvasContainer.querySelectorAll('canvas');

  if (format === 'pdf') {
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF();
    
    canvases.forEach((canvas, i) => {
      if (i > 0) pdf.addPage();
      const imgData = canvas.toDataURL('image/jpeg', 1.0);
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
      pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
    });
    pdf.save('Enhanced_Document.pdf');
  } else {
    canvases.forEach((canvas, i) => {
      const link = document.createElement('a');
      link.href = canvas.toDataURL(`image/${format}`);
      link.download = `Enhanced_Page_${i + 1}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    });
  }
  hideLoader();
}