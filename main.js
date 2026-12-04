if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.14.305/pdf.worker.min.js';
}

const TAB_LABELS = {
  home: 'Local Document Studio',
  signature: 'Signature Extractor',
  enhancer: 'PDF Legibility Enhancer',
  converter: 'Universal Converter',
  compressor: 'PDF Compressor',
  sign: 'Sign PDF',
  repair: 'Repair PDF',
  ocr: 'PDF OCR',
  edit: 'Edit PDF'
};

let currentTab = null;

function applyTab(tabId) {
  if (!document.getElementById(`tab-${tabId}`)) tabId = 'home';

  document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));

  const activeTab = document.getElementById(`tab-${tabId}`);
  if (activeTab) activeTab.classList.add('active');

  document.querySelectorAll('.nav-btn').forEach(btn => {
    const isActive = btn.dataset.tab === tabId;
    btn.classList.toggle('active', isActive);
    if (isActive) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  document.title = `Dev's Tools — ${TAB_LABELS[tabId] || 'Local Document Studio'}`;

  if (currentTab !== tabId) {
    currentTab = tabId;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function switchTab(tabId, updateHash = true) {
  applyTab(tabId);
  if (updateHash && location.hash.slice(1) !== tabId) {
    location.hash = tabId;
  }
}

// Any element carrying data-tab navigates without a full page load.
document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-tab]');
  if (!trigger) return;
  const tabId = trigger.dataset.tab;
  if (!tabId) return;
  event.preventDefault();
  switchTab(tabId);
});

window.addEventListener('hashchange', () => {
  const tabId = (location.hash || '#home').slice(1);
  if (document.getElementById(`tab-${tabId}`)) applyTab(tabId);
});

// Global Loader Utility Functions
function showLoader(text = 'Processing...') {
  const loader = document.getElementById('globalLoader');
  const loaderText = document.getElementById('loaderText');
  if (loader && loaderText) {
    loaderText.textContent = text;
    loader.style.display = 'flex';
  }
}

function hideLoader() {
  const loader = document.getElementById('globalLoader');
  if (loader) loader.style.display = 'none';
}

document.querySelectorAll('.dropzone').forEach(dropzone => {
  const input = dropzone.querySelector('input[type="file"]');
  const info = dropzone.querySelector('.file-info');
  if (!input || !info) return;

  const defaultText = info.textContent.trim();
  dropzone.dataset.defaultText = defaultText;

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-active');
  });

  dropzone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-active');
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-active');
    if (e.dataTransfer.files.length) {
      input.files = e.dataTransfer.files;
      updateFileInfo(input, info, defaultText);
      input.dispatchEvent(new Event('change'));
    }
  });

  input.addEventListener('change', () => {
    updateFileInfo(input, info, defaultText);
  });
});

function matchesAccept(fileType, acceptAttr) {
  if (!acceptAttr) return true;
  const type = fileType.toLowerCase();
  return acceptAttr.split(',').map(a => a.trim().toLowerCase()).some(pattern => {
    if (pattern === '*/*') return true;
    if (pattern.endsWith('/*')) return type.startsWith(pattern.slice(0, -1));
    return type === pattern;
  });
}

function getActiveDropzone() {
  const activeTab = document.querySelector('.tab-content.active');
  return activeTab ? activeTab.querySelector('.dropzone') : null;
}

document.addEventListener('paste', (e) => {
  if (!e.clipboardData) return;
  const files = Array.from(e.clipboardData.items)
    .filter(item => item.kind === 'file')
    .map(item => item.getAsFile())
    .filter(Boolean);
  if (!files.length) return;

  const dropzone = getActiveDropzone();
  if (!dropzone) return;

  const input = dropzone.querySelector('input[type="file"]');
  const info = dropzone.querySelector('.file-info');

  const acceptedFiles = files.filter(f => matchesAccept(f.type, input.accept));
  if (!acceptedFiles.length) {
    e.preventDefault();
    showToast('Pasted file type not supported by this tool');
    return;
  }

  e.preventDefault();
  const allowed = acceptedFiles.slice(0, input.multiple ? acceptedFiles.length : 1);
  const dt = new DataTransfer();
  allowed.forEach(f => dt.items.add(f));
  input.files = dt.files;
  updateFileInfo(input, info);
  input.dispatchEvent(new Event('change'));
  showToast(`Pasted: ${allowed.map(f => f.name).join(', ')}`);
});

function updateFileInfo(input, infoElement, defaultText) {
  const fallback = defaultText || infoElement.closest('.dropzone')?.dataset.defaultText || 'Choose or drag a file';

  if (!input.files.length) {
    infoElement.textContent = fallback;
    return;
  }

  const fileNames = Array.from(input.files).map(f => f.name).join(', ');

  const badge = document.createElement('span');
  badge.className = 'file-badge-wrapper';

  const name = document.createElement('span');
  name.className = 'filename';
  name.textContent = fileNames;
  name.title = fileNames;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'btn-remove-file';
  remove.setAttribute('aria-label', 'Remove selected file');
  remove.textContent = '×';
  remove.addEventListener('click', (event) => clearSelectedFile(event, input.id));

  badge.append(name, remove);
  infoElement.replaceChildren(badge);
}

function clearSelectedFile(event, inputId) {
  event.stopPropagation();
  event.preventDefault();
  const input = document.getElementById(inputId);
  if (!input) return;
  input.value = '';
  const dropzone = input.closest('.dropzone');
  if (!dropzone) return;
  const info = dropzone.querySelector('.file-info');
  if (info) info.textContent = dropzone.dataset.defaultText || 'Choose or drag a file';
}

// --- Modals ---
function openFeedback() {
  const modal = document.getElementById('feedbackModal');
  if (!modal) return;
  modal.classList.add('open');
  const field = document.getElementById('feedbackMsg');
  if (field) setTimeout(() => field.focus(), 0);
}

function closeFeedback() {
  const modal = document.getElementById('feedbackModal');
  if (modal) modal.classList.remove('open');
}

function sendFeedback() {
  const field = document.getElementById('feedbackMsg');
  const msg = field ? field.value.trim() : '';
  if (!msg) {
    showToast('Enter a feedback message first');
    return;
  }
  window.location.href = `mailto:fernandezdeviroy+feedback@gmail.com?subject=Dev%20Tools%20Feedback&body=${encodeURIComponent(msg)}`;
  closeFeedback();
}

// Close whichever dialog is open on Escape, and allow overlay clicks to dismiss.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const feedback = document.getElementById('feedbackModal');
  const camera = document.getElementById('cameraModal');
  if (feedback && getComputedStyle(feedback).display !== 'none') closeFeedback();
  if (camera && getComputedStyle(camera).display !== 'none') {
    document.getElementById('cameraCancel')?.click();
  }
});

document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', (event) => {
    if (event.target !== overlay) return;
    if (overlay.id === 'feedbackModal') closeFeedback();
    if (overlay.id === 'cameraModal') document.getElementById('cameraCancel')?.click();
  });
});

// --- Toast ---
let toastTimer = null;

function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
}

// Boot on the tab named in the URL hash, defaulting to Home.
applyTab((location.hash || '#home').slice(1));
