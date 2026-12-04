let cropper;
const uploadInput = document.getElementById('upload');
const cropImage = document.getElementById('cropImage');
const cropWrapper = document.getElementById('cropWrapper');
const cropperControls = document.getElementById('cropperControls');
const colorControls = document.getElementById('colorControls');
const resultImage = document.getElementById('resultImage');
const signatureActions = document.getElementById('signatureActions');
const filteredCanvas = document.getElementById('filteredCanvas');
const ctx = filteredCanvas.getContext('2d');
const colorPicker = document.getElementById('colorPicker');

uploadInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    cropImage.src = event.target.result;
    cropImage.style.display = 'block';
    cropWrapper.style.display = 'block';
    cropperControls.style.display = 'flex';
    
    if (cropper) cropper.destroy();
    
    cropper = new Cropper(cropImage, {
      viewMode: 1,
      autoCropArea: 0.5,
      background: false,
      zoomable: true
    });
  };
  reader.readAsDataURL(file);
});

document.getElementById('cropButton').addEventListener('click', () => {
  if (!cropper) return;
  const croppedCanvas = cropper.getCroppedCanvas();
  
  filteredCanvas.width = croppedCanvas.width;
  filteredCanvas.height = croppedCanvas.height;
  ctx.drawImage(croppedCanvas, 0, 0);

  processSignature();

  filteredCanvas.style.display = 'block';
  resultImage.style.display = 'block';
  signatureActions.style.display = 'flex';
  colorControls.style.display = 'flex';
});

colorPicker.addEventListener('input', () => {
  if (resultImage.src) processSignature();
});

function processSignature() {
  const imgData = ctx.getImageData(0, 0, filteredCanvas.width, filteredCanvas.height);
  const data = imgData.data;

  const hex = colorPicker.value;
  const rT = parseInt(hex.substr(1, 2), 16);
  const gT = parseInt(hex.substr(3, 2), 16);
  const bT = parseInt(hex.substr(5, 2), 16);

  const threshold = 160;

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i], g = data[i+1], b = data[i+2];

    const brightness = (r * 0.299 + g * 0.587 + b * 0.114);

    if (brightness > threshold) {
      data[i + 3] = 0; 
    } else {
      data[i] = rT;
      data[i+1] = gT;
      data[i+2] = bT;
      data[i+3] = 255; 
    }
  }

  ctx.putImageData(imgData, 0, 0);
  resultImage.src = filteredCanvas.toDataURL('image/png');
}

document.getElementById('download').addEventListener('click', () => {
  if (!resultImage.src) return;
  const link = document.createElement('a');
  link.download = 'signature_extracted.png';
  link.href = resultImage.src;
  document.body.appendChild(link);
  link.click();
  link.remove();
});

document.getElementById('copyButton').addEventListener('click', () => {
  filteredCanvas.toBlob(blob => {
    try {
      navigator.clipboard.write([new ClipboardItem({'image/png': blob})]);
      showToast('Copied to clipboard');
    } catch (err) {
      alert('Copy failed: ' + err);
    }
  });
});