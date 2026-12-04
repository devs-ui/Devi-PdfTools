const signPdfInput = document.getElementById('signPdfInput');
const signPad = document.getElementById('signPad');
const signCtx = signPad.getContext('2d');
const signImageInput = document.getElementById('signImageInput');
const signPreview = document.getElementById('signPreview');
const signPageLabel = document.getElementById('signPageLabel');
const signSizeInput = document.getElementById('signSize');
const signStatus = document.getElementById('signStatus');
const signKind = document.getElementById('signKind');
const signFieldValue = document.getElementById('signFieldValue');
const signDateFormat = document.getElementById('signDateFormat');
const signRotate = document.getElementById('signRotate');
const signThumbs = document.getElementById('signThumbs');
const signZoomLabel = document.getElementById('signZoomLabel');
const signUndoBtn = document.getElementById('signUndo');
const signRedoBtn = document.getElementById('signRedo');

const SIGN_SCALE = 1.5;
const SIGN_BG_THRESHOLD = 200; // brighter than this -> transparent
const SIGN_TEXT_PT = 14;

let signPdfBytes = null;
let signPdfDoc = null;
let signPageNum = 1;
let signPlacements = []; // { id, page, x, y (pt, top-left), w, angle, kind, imgBytes?, aspect?, text?, fontSize? }
let signSelectedId = null; // placement targeted by the size slider
let signRedoStack = [];
let signPlacementId = 0;
let signLocked = false;
let signZoom = 1;
let signPadHasInk = false;
let signUploadedImg = null;
let signDrawing = false;
let signDrag = null; // placement id being dragged
let signMode = 'place'; // 'place' | 'move' — explicit modes so dragging never places
let signBase = document.createElement('canvas');
const signImgCache = new Map(); // placement id -> ImageBitmap

signCtx.lineWidth = 4;
signCtx.lineCap = 'round';
signCtx.lineJoin = 'round';
signCtx.strokeStyle = '#111827';

document.getElementById('signInkColor').addEventListener('input', e => {
  signCtx.strokeStyle = e.target.value;
});

/* ---------- signature pad ---------- */

function signPadPos(e) {
  const rect = signPad.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (signPad.width / rect.width),
    y: (e.clientY - rect.top) * (signPad.height / rect.height)
  };
}

signPad.addEventListener('pointerdown', e => {
  e.preventDefault();
  try { signPad.setPointerCapture(e.pointerId); } catch (_) { /* non-fatal */ }
  signDrawing = true;
  const p = signPadPos(e);
  signCtx.beginPath();
  signCtx.moveTo(p.x, p.y);
});

signPad.addEventListener('pointermove', e => {
  if (!signDrawing) return;
  e.preventDefault();
  const p = signPadPos(e);
  signCtx.lineTo(p.x, p.y);
  signCtx.stroke();
  signPadHasInk = true;
});

['pointerup', 'pointercancel', 'pointerleave'].forEach(ev =>
  signPad.addEventListener(ev, () => {
    const wasDrawing = signDrawing;
    signDrawing = false;
    if (wasDrawing && ev === 'pointerup') updateSignPreview();
  })
);

function getSignatureCanvas() {
  const src = document.createElement('canvas');
  if (signUploadedImg) {
    src.width = signUploadedImg.naturalWidth;
    src.height = signUploadedImg.naturalHeight;
    src.getContext('2d').drawImage(signUploadedImg, 0, 0);
  } else {
    src.width = signPad.width;
    src.height = signPad.height;
    src.getContext('2d').drawImage(signPad, 0, 0);
  }
  const ctx = src.getContext('2d');
  const img = ctx.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const brightness = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    if (brightness > SIGN_BG_THRESHOLD) d[i + 3] = 0;
  }
  ctx.putImageData(img, 0, 0);
  return src;
}

function signatureReady() {
  return signPadHasInk || signUploadedImg;
}

function updateSignPreview() {
  const thumb = document.getElementById('signPreviewImg');
  if (!thumb) return;
  if (signatureReady()) {
    thumb.src = getSignatureCanvas().toDataURL('image/png');
    thumb.style.display = 'block';
    signStatus.innerText = 'Signature ready — click the page to place it.';
  } else {
    thumb.removeAttribute('src');
    thumb.style.display = 'none';
    signStatus.innerText = '';
  }
}

function loadUploadedSignature(file, done) {
  const img = new Image();
  img.onload = () => {
    signUploadedImg = img;
    URL.revokeObjectURL(img.src);
    updateSignPreview();
    if (done) done();
  };
  img.src = URL.createObjectURL(file);
}

document.getElementById('signClearPad').addEventListener('click', () => {
  signCtx.clearRect(0, 0, signPad.width, signPad.height);
  signPadHasInk = false;
  signUploadedImg = null;
  signImageInput.value = '';
  updateSignPreview();
});

signImageInput.addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  loadUploadedSignature(file, () => showToast('Signature image loaded — click the page to place it.'));
});

/* ---------- camera capture ---------- */

const cameraModal = document.getElementById('cameraModal');
const cameraVideo = document.getElementById('cameraVideo');
let cameraStream = null;

async function openCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return alert('Camera is not available in this browser. Please upload a photo instead.');
  }
  cameraModal.style.display = 'flex';
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' }, audio: false
    });
    cameraVideo.srcObject = cameraStream;
    await cameraVideo.play();
  } catch (err) {
    closeCamera();
    alert('Could not access the camera: ' + err.message);
  }
}

function closeCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(t => t.stop());
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
  cameraModal.style.display = 'none';
}

document.getElementById('signCamera').addEventListener('click', openCamera);
document.getElementById('cameraCancel').addEventListener('click', closeCamera);

document.getElementById('cameraCapture').addEventListener('click', () => {
  if (!cameraVideo.videoWidth) return alert('Camera not ready yet — try again in a second.');
  const c = document.createElement('canvas');
  c.width = cameraVideo.videoWidth;
  c.height = cameraVideo.videoHeight;
  c.getContext('2d').drawImage(cameraVideo, 0, 0);
  c.toBlob(blob => {
    closeCamera();
    if (!blob) return alert('Capture failed — please try again.');
    loadUploadedSignature(new File([blob], 'captured-signature.png', { type: 'image/png' }),
      () => showToast('Photo captured — background will be removed automatically.'));
  }, 'image/png');
});

/* ---------- field kinds ---------- */

function refreshFieldInputs() {
  const kind = signKind.value;
  signFieldValue.style.display = (kind === 'name' || kind === 'text') ? '' : 'none';
  signDateFormat.style.display = kind === 'date' ? '' : 'none';
  if (kind === 'name') signFieldValue.placeholder = 'Full name';
  if (kind === 'text') signFieldValue.placeholder = 'Custom text (title, company, ref…)';
}

signKind.addEventListener('change', refreshFieldInputs);
refreshFieldInputs();

function formatSignDate(fmt) {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (fmt === 'short') return `${m}/${d}/${now.getFullYear()}`;
  if (fmt === 'iso') return `${now.getFullYear()}-${m}-${d}`;
  return `${months[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
}

function fieldTextFor(kind) {
  if (kind === 'date') return formatSignDate(signDateFormat.value);
  if (kind === 'name') return (signFieldValue.value || '').trim() || 'Full Name';
  return (signFieldValue.value || '').trim() || 'Text';
}

/* ---------- PDF loading, preview, ghosts ---------- */

signPdfInput.addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  showLoader('Loading PDF...');
  try {
    signPdfBytes = new Uint8Array(await file.arrayBuffer());
    signPdfDoc = await pdfjsLib.getDocument({ data: signPdfBytes.slice() }).promise;
    signPageNum = 1;
    signPlacements = [];
    signRedoStack = [];
    signImgCache.clear();
    await renderSignPage();
    await renderSignThumbs();
    updateUndoRedo();
    signStatus.innerText = '';
  } catch (err) {
    alert('Could not open PDF: ' + err.message);
  } finally {
    hideLoader();
  }
});

async function renderSignPage() {
  if (!signPdfDoc) return;
  const page = await signPdfDoc.getPage(signPageNum);
  const viewport = page.getViewport({ scale: SIGN_SCALE });
  signBase.width = viewport.width;
  signBase.height = viewport.height;
  await page.render({ canvasContext: signBase.getContext('2d'), viewport }).promise;
  signPageLabel.textContent = `Page ${signPageNum} / ${signPdfDoc.numPages}`;
  drawSignGhosts();
}

function drawSignGhosts() {
  signPreview.width = signBase.width;
  signPreview.height = signBase.height;
  const ctx = signPreview.getContext('2d');
  ctx.drawImage(signBase, 0, 0);
  for (const p of signPlacements.filter(q => q.page === signPageNum)) {
    if (p.kind === 'sig') {
      const bmp = signImgCache.get(p.id);
      if (!bmp) continue;
      ctx.save();
      ctx.translate(p.x * SIGN_SCALE, p.y * SIGN_SCALE);
      ctx.rotate((p.angle || 0) * Math.PI / 180);
      ctx.drawImage(bmp, 0, 0, p.w * SIGN_SCALE, (p.w * p.aspect) * SIGN_SCALE);
      ctx.restore();
    } else {
      ctx.save();
      ctx.font = `${(p.fontSize || SIGN_TEXT_PT) * SIGN_SCALE}px Helvetica, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#111827';
      ctx.fillText(p.text, p.x * SIGN_SCALE, p.y * SIGN_SCALE);
      ctx.restore();
    }
    // Selection ring for live resizing.
    if (p.id === signSelectedId) {
      ctx.save();
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      if (p.kind === 'sig') {
        ctx.strokeRect(p.x * SIGN_SCALE - 5, p.y * SIGN_SCALE - 5, p.w * SIGN_SCALE + 10, p.w * p.aspect * SIGN_SCALE + 10);
      } else {
        const fs = (p.fontSize || SIGN_TEXT_PT) * SIGN_SCALE;
        ctx.strokeRect(p.x * SIGN_SCALE - 5, p.y * SIGN_SCALE - 5, Math.max(48, p.text.length * fs * 0.55) + 10, fs + 10);
      }
      ctx.restore();
    }
  }
}

// Select a placement: the size slider now edits it live.
function selectSign(id) {
  signSelectedId = id;
  const p = signPlacements.find(q => q.id === id);
  if (p) {
    signSizeInput.value = p.kind === 'sig' ? p.w : Math.round((p.fontSize || SIGN_TEXT_PT) * 10);
    refreshSignSizeLabel();
  }
  drawSignGhosts();
}

function refreshSignSizeLabel() {
  const p = signPlacements.find(q => q.id === signSelectedId);
  document.getElementById('signSizeVal').textContent =
    p && p.kind !== 'sig' ? `${Math.round(p.fontSize || SIGN_TEXT_PT)} pt` : `${signSizeInput.value} pt`;
}

async function decodePlacementImage(p) {
  try {
    const bmp = await createImageBitmap(new Blob([p.imgBytes], { type: 'image/png' }));
    signImgCache.set(p.id, bmp);
  } catch (_) { /* ghost skipped; export still works */ }
}

async function renderSignThumbs() {
  signThumbs.innerHTML = '';
  if (!signPdfDoc) return;
  const withMarks = new Set(signPlacements.map(p => p.page));
  for (let n = 1; n <= signPdfDoc.numPages; n++) {
    const page = await signPdfDoc.getPage(n);
    const viewport = page.getViewport({ scale: 0.25 });
    const c = document.createElement('canvas');
    c.width = viewport.width;
    c.height = viewport.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport }).promise;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'thumb' + (n === signPageNum ? ' active' : '');
    btn.title = `Go to page ${n}`;
    btn.appendChild(c);
    if (withMarks.has(n)) {
      const dot = document.createElement('span');
      dot.className = 'thumb-dot';
      btn.appendChild(dot);
    }
    btn.addEventListener('click', async () => {
      signPageNum = n;
      await renderSignPage();
      await renderSignThumbs();
    });
    signThumbs.appendChild(btn);
  }
}

/* ---------- placing, dragging, undo/redo ---------- */

function signPreviewPos(e) {
  const rect = signPreview.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (signPreview.width / rect.width) / SIGN_SCALE,
    y: (e.clientY - rect.top) * (signPreview.height / rect.height) / SIGN_SCALE
  };
}

function hitPlacement(pt) {
  const list = signPlacements.filter(p => p.page === signPageNum);
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    const fs = p.fontSize || SIGN_TEXT_PT;
    const w = p.kind === 'sig' ? p.w : Math.max(48, p.text.length * fs * 0.55);
    const h = p.kind === 'sig' ? p.w * p.aspect : fs * 1.2;
    if (pt.x >= p.x - 8 && pt.x <= p.x + w + 8 && pt.y >= p.y - 8 && pt.y <= p.y + h + 8) return p;
  }
  return null;
}

function setSignMode(m) {
  signMode = m;
  signDrag = null;
  document.getElementById('signModePlace').classList.toggle('active', m === 'place');
  document.getElementById('signModeMove').classList.toggle('active', m === 'move');
  signPreview.style.cursor = m === 'move' ? 'grab' : 'copy';
  signStatus.innerText = m === 'move'
    ? 'Move mode — drag a placed signature. Nothing new will be placed.'
    : '';
  if (m === 'place') updateSignCount();
}

document.getElementById('signModePlace').addEventListener('click', () => setSignMode('place'));
document.getElementById('signModeMove').addEventListener('click', () => setSignMode('move'));

signPreview.addEventListener('pointerdown', e => {
  if (!signPdfDoc || signLocked || signMode !== 'move') return;
  const target = hitPlacement(signPreviewPos(e));
  if (target) {
    e.preventDefault();
    try { signPreview.setPointerCapture(e.pointerId); } catch (_) {}
    signDrag = target.id;
    selectSign(target.id);
    signPreview.style.cursor = 'grabbing';
  } else {
    selectSign(null);
  }
});

signPreview.addEventListener('pointermove', e => {
  if (!signDrag) return;
  e.preventDefault();
  const p = signPlacements.find(q => q.id === signDrag);
  if (!p) return;
  const pt = signPreviewPos(e);
  const w = p.kind === 'sig' ? p.w : 120;
  p.x = Math.max(0, pt.x - w / 2);
  p.y = Math.max(0, pt.y - 10);
  drawSignGhosts();
});

['pointerup', 'pointercancel'].forEach(ev => signPreview.addEventListener(ev, () => {
  signDrag = null;
  if (signMode === 'move') signPreview.style.cursor = 'grab';
}));

function canvasToBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      b => (b ? resolve(b.arrayBuffer()) : reject(new Error('Could not read signature.'))),
      'image/png'
    );
  });
}

signPreview.addEventListener('click', async e => {
  if (signMode !== 'place' || signDrag) return;
  if (!signPdfDoc) return alert('Please select a PDF first.');
  if (signLocked) return alert('Placements are locked — unlock to add more.');
  const kind = signKind.value;
  if (kind === 'sig' && !signatureReady()) return alert('Draw, upload, or photograph your signature first.');

  const pt = signPreviewPos(e);
  const placement = {
    id: ++signPlacementId,
    page: signPageNum,
    x: Math.max(0, pt.x),
    y: Math.max(0, pt.y),
    w: parseFloat(signSizeInput.value) || 150,
    angle: parseFloat(signRotate.value) || 0,
    kind
  };

  if (kind === 'sig') {
    placement.imgBytes = await canvasToBytes(getSignatureCanvas());
    const probe = await createImageBitmap(new Blob([placement.imgBytes], { type: 'image/png' })).catch(() => null);
    if (!probe) return alert('Could not read the signature image.');
    placement.aspect = probe.height / probe.width;
    signImgCache.set(placement.id, probe);
  } else {
    placement.text = fieldTextFor(kind);
    placement.fontSize = SIGN_TEXT_PT;
  }

  signPlacements.push(placement);
  signRedoStack = [];
  selectSign(placement.id);
  await renderSignThumbs();
  updateUndoRedo();
  updateSignCount();
});

function updateSignCount() {
  const n = signPlacements.length;
  signStatus.innerText = n
    ? `${n} placement${n === 1 ? '' : 's'} set. Drag to reposition, or download.`
    : '';
}

function updateUndoRedo() {
  const n = signPlacements.length;
  signUndoBtn.innerHTML = n ? `Undo <span class="undo-count">${n}</span>` : 'Undo placement';
  signRedoBtn.innerHTML = signRedoStack.length
    ? `Redo <span class="undo-count">${signRedoStack.length}</span>`
    : 'Redo';
}

signUndoBtn.addEventListener('click', async () => {
  const p = signPlacements.pop();
  if (!p) return;
  signImgCache.delete(p.id);
  if (p.id === signSelectedId) signSelectedId = null;
  signRedoStack.push(p);
  drawSignGhosts();
  await renderSignThumbs();
  updateUndoRedo();
  updateSignCount();
});

signRedoBtn.addEventListener('click', async () => {
  const p = signRedoStack.pop();
  if (!p) return;
  if (p.kind === 'sig' && !signImgCache.has(p.id)) await decodePlacementImage(p);
  signPlacements.push(p);
  selectSign(p.id);
  await renderSignThumbs();
  updateUndoRedo();
  updateSignCount();
});

document.getElementById('signDuplicate').addEventListener('click', async () => {
  const last = signPlacements[signPlacements.length - 1];
  if (!last) return alert('Place a signature or field first.');
  const copy = { ...last, id: ++signPlacementId, x: last.x + 20, y: last.y + 20 };
  if (copy.kind === 'sig') {
    copy.imgBytes = last.imgBytes.slice(0);
    await decodePlacementImage(copy);
  }
  signPlacements.push(copy);
  signRedoStack = [];
  selectSign(copy.id);
  await renderSignThumbs();
  updateUndoRedo();
  updateSignCount();
});

document.getElementById('signPrev').addEventListener('click', async () => {
  if (signPdfDoc && signPageNum > 1) {
    signPageNum--;
    await renderSignPage();
    await renderSignThumbs();
  }
});

document.getElementById('signNext').addEventListener('click', async () => {
  if (signPdfDoc && signPageNum < signPdfDoc.numPages) {
    signPageNum++;
    await renderSignPage();
    await renderSignThumbs();
  }
});

document.getElementById('signLock').addEventListener('change', e => {
  signLocked = e.target.checked;
  showToast(signLocked ? 'Placements locked' : 'Placements unlocked');
});

signSizeInput.addEventListener('input', () => {
  refreshSignSizeLabel();
  // Live-resize the selected placement as the slider moves.
  const p = signPlacements.find(q => q.id === signSelectedId);
  if (p && p.page === signPageNum) {
    if (p.kind === 'sig') {
      p.w = Math.max(20, parseFloat(signSizeInput.value) || 150);
    } else {
      p.fontSize = Math.max(6, Math.round((parseFloat(signSizeInput.value) || 140) / 10));
      refreshSignSizeLabel();
    }
    drawSignGhosts();
  }
});

signRotate.addEventListener('input', () => {
  document.getElementById('signRotateVal').textContent = `${signRotate.value}°`;
});

document.getElementById('signZoomOut').addEventListener('click', () => setSignZoom(signZoom - 0.25));
document.getElementById('signZoomIn').addEventListener('click', () => setSignZoom(signZoom + 0.25));

function setSignZoom(z) {
  signZoom = Math.min(2, Math.max(0.75, Math.round(z * 100) / 100));
  signPreview.style.width = `${signZoom * 100}%`;
  signZoomLabel.textContent = `${Math.round(signZoom * 100)}%`;
}

/* ---------- export ---------- */

document.getElementById('signDownload').addEventListener('click', async () => {
  if (!signPdfBytes) return alert('Please select a PDF first.');
  if (!signPlacements.length) return alert('Click on the page preview to place your signature first.');

  showLoader('Signing document...');
  try {
    const pdfDoc = await PDFLib.PDFDocument.load(signPdfBytes.slice());
    const font = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
    const embedded = new Map(); // placement id -> embedded image

    for (const p of signPlacements) {
      const page = pdfDoc.getPage(p.page - 1);
      const { height } = page.getSize();

      if (p.kind === 'sig') {
        if (!embedded.has(p.id)) embedded.set(p.id, await pdfDoc.embedPng(p.imgBytes));
        const sigImg = embedded.get(p.id);
        const w = p.w, h = w * p.aspect;
        page.drawImage(sigImg, {
          x: p.x, y: height - p.y - h, width: w, height: h,
          rotate: PDFLib.degrees(p.angle || 0)
        });
      } else {
        const fs = p.fontSize || SIGN_TEXT_PT;
        page.drawText(p.text, {
          x: p.x, y: height - p.y - fs,
          size: fs, font, color: PDFLib.rgb(0.07, 0.09, 0.15)
        });
      }
    }

    const out = await pdfDoc.save();
    triggerDownload(new Blob([out], { type: 'application/pdf' }), 'signed.pdf');
    showToast(`Signed with ${signPlacements.length} placement(s).`);
  } catch (err) {
    alert('Signing failed: ' + err.message);
  } finally {
    hideLoader();
  }
});

window.addEventListener('resize', () => {
  if (signPdfDoc) drawSignGhosts();
});
