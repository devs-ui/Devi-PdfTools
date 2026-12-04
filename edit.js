/**
 * PDF Editor Module — encapsulated state, DOM registry & canvas controller.
 * Single vector-annotation pipeline: canvas overlay editing, pdf-lib export.
 * Depends on globals from main.js / converter.js: showLoader, hideLoader,
 * showToast, triggerDownload, pdfjsLib, PDFLib, Tesseract-free (text layer only).
 */
const PDFEditor = (() => {
  // --- Constants & Config ---
  const CONFIG = {
    scale: 1.5,
    fillAlpha: 0.35, // highlight + search-hit translucency (shape fills use per-ann opacity)
    maxImgWidth: 1200, // upload downscale cap, px
    placedImgWidth: 400, // default placed width, canvas px
    zoomMin: 0.1,
    zoomMax: 8,
    cursors: { text: 'text', hand: 'grab', eraser: 'pointer', move: 'move', default: 'crosshair' },
    fontStack: { sans: 'sans-serif', serif: 'serif', mono: 'monospace' },
    pdfFonts: { sans: 'Helvetica', serif: 'TimesRoman', mono: 'Courier' },
    fontVariants: {
      Helvetica: { '': 'Helvetica', B: 'HelveticaBold', I: 'HelveticaOblique', BI: 'HelveticaBoldOblique' },
      TimesRoman: { '': 'TimesRoman', B: 'TimesBold', I: 'TimesItalic', BI: 'TimesBoldItalic' },
      Courier: { '': 'Courier', B: 'CourierBold', I: 'CourierOblique', BI: 'CourierBoldOblique' }
    },
    layerIcons: {
      pen: 'P', text: 'T', image: '▣', rect: '□', rrect: '▢',
      ellipse: '○', line: '╱', arrow: '→', arrow2: '↔', highlight: '▮'
    }
  };

  // --- Centralized State ---
  const state = {
    bytes: null,
    doc: null,
    pageNum: 1,
    zoom: 1,
    outputScale: 1, // device-pixel factor of the last page render
    tool: 'pen',
    anns: {}, // pageNum -> Array<Annotation>
    redoStack: [], // Array<{ page, ann }>
    textStyles: { b: false, i: false, u: false, s: false },
    pendingImg: null, // { dataUrl, img, aspect, bytes }
    toolMemory: {}, // tool -> last-used props snapshot (built-in presets)
    stroke: null, // in-progress shape
    isMouseDown: false,
    panStart: null, // { x, y, sl, st } — active viewport pan
    spacePan: false, // spacebar-held temporary pan
    selectedId: null, // move-tool selection (annotation id)
    moveTarget: null, // { id, lx, ly } — annotation being dragged
    liveText: null, // { x, y (canvas px), el } — open inline text editor
    searchHi: null, // { page, boxes: [{x,y,w,h}] in PDF points, top-left origin }
    searchMatches: [],
    searchMatchIdx: -1
  };

  // --- Cache Engines ---
  const imgCache = new Map(); // dataUrl -> HTMLImageElement
  const fontCache = new Map(); // variant key -> embedded PDF font (per-document!)
  let annSeq = 0; // annotation ids for move-tool selection
  const baseCanvas = document.createElement('canvas'); // pristine page render

  // --- DOM Registry ---
  const DOM = {};

  function initDOM() {
    [
      'editPdfInput', 'editCanvas', 'editPageLabel', 'editPageJump', 'editPageGo',
      'editPrev', 'editNext', 'editThumbs', 'editColor', 'editWidth',
      'editTextInput', 'editStatus', 'editFill', 'editFillColor', 'editFillOpacity',
      'editFillOpacityVal', 'editFontSize', 'editFontFamily', 'editUndo', 'editRedo',
      'editClearPage', 'editDownload', 'editImageInput', 'editStampPreset',
      'editSearch', 'editSearchBtn', 'editSearchPrev', 'editSearchNext',
      'editSearchResults', 'editSearchCount', 'editZoomOut', 'editZoomIn',
      'editZoomSelect', 'editZoomFit', 'editZoomFitH', 'editLayers',
      'editStatusLine', 'editEmpty', 'colorRows', 'groupHint', 'colorRowLabel'
    ].forEach(id => { DOM[id] = document.getElementById(id); });

    DOM.ctx = DOM.editCanvas.getContext('2d');
    DOM.well = DOM.editCanvas.parentElement; // scrollable canvas viewport
  }

  // --- State Utilities ---
  function getPageAnns(page = state.pageNum) {
    if (!state.anns[page]) state.anns[page] = [];
    return state.anns[page];
  }

  function pushAnn(ann) {
    if (ann.id == null) ann.id = ++annSeq;
    getPageAnns().push(ann);
    state.redoStack = [];
  }

  // Shift an annotation by a delta (move tool).
  function shiftAnn(a, dx, dy) {
    if (a.tool === 'pen') {
      a.points.forEach(pt => { pt.x += dx; pt.y += dy; });
    } else if (a.tool === 'text' || a.tool === 'image') {
      a.x += dx; a.y += dy;
    } else {
      a.x0 += dx; a.x1 += dx; a.y0 += dy; a.y1 += dy;
    }
  }

  // Hold Shift while dragging: lines/arrows snap to 15°, boxes go square.
  function constrainStroke(s) {
    if (s.tool === 'line' || s.tool === 'arrow' || s.tool === 'arrow2') {
      const dx = s.x1 - s.x0, dy = s.y1 - s.y0;
      const snap = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
      const len = Math.hypot(dx, dy);
      s.x1 = s.x0 + Math.cos(snap) * len;
      s.y1 = s.y0 + Math.sin(snap) * len;
    } else if (s.x0 !== undefined) {
      const dx = s.x1 - s.x0, dy = s.y1 - s.y0;
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      s.x1 = s.x0 + Math.sign(dx || 1) * side;
      s.y1 = s.y0 + Math.sign(dy || 1) * side;
    }
  }

  function restoreCursor() {
    DOM.editCanvas.style.cursor = CONFIG.cursors[state.tool] || CONFIG.cursors.default;
  }

  function getCanvasPos(e) {
    const rect = DOM.editCanvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (DOM.editCanvas.width / rect.width),
      y: (e.clientY - rect.top) * (DOM.editCanvas.height / rect.height)
    };
  }

  function isTabActive() {
    const tab = document.getElementById('tab-edit');
    return !!tab && tab.classList.contains('active');
  }

  function isTypingTarget(el) {
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }

  // --- Canvas Rendering Pipeline ---
  function redraw() {
    DOM.ctx.clearRect(0, 0, DOM.editCanvas.width, DOM.editCanvas.height);
    DOM.ctx.drawImage(baseCanvas, 0, 0);

    // Temporary search-hit highlights (never exported).
    if (state.searchHi && state.searchHi.page === state.pageNum) {
      DOM.ctx.save();
      DOM.ctx.globalAlpha = 0.45;
      DOM.ctx.fillStyle = '#facc15';
      state.searchHi.boxes.forEach(b => {
        const s = CONFIG.scale * state.outputScale;
        DOM.ctx.fillRect(b.x * s, b.y * s, b.w * s, b.h * s);
      });
      DOM.ctx.restore();
    }

    getPageAnns().forEach(a => { if (!a.hidden) drawAnnotation(DOM.ctx, a); });
    if (state.stroke) drawAnnotation(DOM.ctx, state.stroke);
    // Move-tool selection ring.
    const sel = state.selectedId != null && getPageAnns().find(a => a.id === state.selectedId);
    if (sel && !sel.hidden) {
      const b = annBBox(sel);
      DOM.ctx.save();
      DOM.ctx.strokeStyle = '#38bdf8';
      DOM.ctx.lineWidth = 1.5;
      DOM.ctx.setLineDash([6, 4]);
      DOM.ctx.strokeRect(b.x, b.y, b.w, b.h);
      DOM.ctx.restore();
    }
  }

  function drawAnnotation(ctx, a) {
    ctx.save();
    ctx.strokeStyle = a.color;
    ctx.fillStyle = a.color;
    ctx.lineWidth = a.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    switch (a.tool) {
      case 'pen':
        ctx.beginPath();
        a.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
        break;

      case 'text': {
        const st = a.styles || {};
        ctx.font = `${st.i ? 'italic ' : ''}${st.b ? 'bold ' : ''}${a.size}px ${CONFIG.fontStack[a.font] || 'sans-serif'}`;
        ctx.textBaseline = 'top';
        ctx.fillText(a.text, a.x, a.y);
        const tw = ctx.measureText(a.text).width;
        ctx.save();
        ctx.strokeStyle = a.color;
        ctx.lineWidth = Math.max(1, a.size / 14);
        ctx.beginPath();
        if (st.u) { ctx.moveTo(a.x, a.y + a.size * 1.05); ctx.lineTo(a.x + tw, a.y + a.size * 1.05); }
        if (st.s) { ctx.moveTo(a.x, a.y + a.size * 0.55); ctx.lineTo(a.x + tw, a.y + a.size * 0.55); }
        ctx.stroke();
        ctx.restore();
        break;
      }

      case 'image': {
        const img = imageFor(a);
        if (img) ctx.drawImage(img, a.x, a.y, a.w, a.h);
        break;
      }

      case 'rect':
        if (a.fill) {
          ctx.save();
          ctx.globalAlpha = a.fillOpacity ?? 1;
          ctx.fillStyle = a.fill;
          ctx.fillRect(a.x0, a.y0, a.x1 - a.x0, a.y1 - a.y0);
          ctx.restore();
        }
        ctx.strokeRect(a.x0, a.y0, a.x1 - a.x0, a.y1 - a.y0);
        break;

      case 'highlight':
        ctx.globalAlpha = CONFIG.fillAlpha;
        ctx.fillRect(Math.min(a.x0, a.x1), Math.min(a.y0, a.y1), Math.abs(a.x1 - a.x0), Math.abs(a.y1 - a.y0));
        break;

      case 'ellipse':
        ctx.beginPath();
        ctx.ellipse((a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2, Math.abs(a.x1 - a.x0) / 2, Math.abs(a.y1 - a.y0) / 2, 0, 0, Math.PI * 2);
        if (a.fill) {
          ctx.save();
          ctx.globalAlpha = a.fillOpacity ?? 1;
          ctx.fillStyle = a.fill;
          ctx.fill();
          ctx.restore();
        }
        ctx.stroke();
        break;

      case 'rrect':
        rrectPath(ctx, a.x0, a.y0, a.x1, a.y1);
        if (a.fill) {
          ctx.save();
          ctx.globalAlpha = a.fillOpacity ?? 1;
          ctx.fillStyle = a.fill;
          ctx.fill();
          ctx.restore();
        }
        ctx.stroke();
        break;

      case 'line':
        ctx.beginPath();
        ctx.moveTo(a.x0, a.y0);
        ctx.lineTo(a.x1, a.y1);
        ctx.stroke();
        break;

      case 'arrow':
        drawArrowShape(ctx, a.x0, a.y0, a.x1, a.y1, a.width, false);
        break;

      case 'arrow2':
        drawArrowShape(ctx, a.x0, a.y0, a.x1, a.y1, a.width, true);
        break;
    }
    ctx.restore();
  }

  function rrectPath(ctx, x0, y0, x1, y1) {
    const x = Math.min(x0, x1), y = Math.min(y0, y1);
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    const r = Math.min(14, w / 2, h / 2);
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
  }

  // Lazily decoded <img> per annotation; triggers a repaint when ready.
  function imageFor(a) {
    let img = imgCache.get(a.dataUrl);
    if (!img) {
      img = new Image();
      img.onload = () => redraw();
      img.src = a.dataUrl;
      imgCache.set(a.dataUrl, img);
      return null;
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  function drawArrowShape(ctx, x0, y0, x1, y1, w, double) {
    const ang = Math.atan2(y1 - y0, x1 - x0);
    const head = Math.max(10, w * 3);
    const wing = Math.PI / 7;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - head * Math.cos(ang - wing), y1 - head * Math.sin(ang - wing));
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - head * Math.cos(ang + wing), y1 - head * Math.sin(ang + wing));
    if (double) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + head * Math.cos(ang - wing), y0 + head * Math.sin(ang - wing));
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + head * Math.cos(ang + wing), y0 + head * Math.sin(ang + wing));
    }
    ctx.stroke();
  }

  // --- Document Render Controller ---
  // HiDPI-aware render: internal resolution = viewport × DPR for sharpness,
  // display size stays in CSS px. Canvas pixel space is therefore device px —
  // every consumer (coords, zoom, export) goes through outputScale.
  async function renderPDFPage(page, canvas) {
    const viewport = page.getViewport({ scale: CONFIG.scale });
    const outputScale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
    canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
    const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, transform }).promise;
    return outputScale;
  }

  async function renderPage() {
    if (!state.doc) return;
    const page = await state.doc.getPage(state.pageNum);
    state.outputScale = await renderPDFPage(page, baseCanvas);

    DOM.editCanvas.width = baseCanvas.width;
    DOM.editCanvas.height = baseCanvas.height;
    applyZoom();

    DOM.editPageLabel.textContent = `Page ${state.pageNum} / ${state.doc.numPages}`;
    DOM.editPageJump.value = state.pageNum;

    redraw();
    renderLayers();
    updateStatusLine();
    updateThumbActive();
  }

  // Pixel-exact zoom: px from rendered size, never % of wrapper.
  function applyZoom() {
    if (!DOM.editCanvas.width) return;
    const cssW = DOM.editCanvas.width / state.outputScale;
    DOM.editCanvas.style.width = `${Math.max(1, Math.round(cssW * state.zoom))}px`;
    DOM.editCanvas.style.height = 'auto';
  }

  function setZoom(val) {
    closeLiveText(true);
    state.zoom = Math.min(CONFIG.zoomMax, Math.max(CONFIG.zoomMin, Math.round(val * 100) / 100));
    applyZoom();
    updateStatusLine();
    const sel = DOM.editZoomSelect;
    if (sel && [...sel.options].some(o => parseFloat(o.value) === state.zoom)) {
      sel.value = String(state.zoom);
    }
    styleLiveText();
  }

  function gotoPage(n) {
    if (!state.doc) return Promise.resolve();
    closeLiveText(true);
    state.pageNum = Math.min(state.doc.numPages, Math.max(1, n));
    return renderPage();
  }

  // --- Status, Layers, Undo/Redo ---
  function statusCounts() {
    const total = Object.values(state.anns).reduce((t, arr) => t + arr.length, 0);
    return { total, onPage: getPageAnns().length, redo: state.redoStack.length };
  }

  function updateStatus() {
    const { total, onPage, redo } = statusCounts();
    DOM.editStatus.innerText = total ? `${total} annotation(s) placed.` : '';
    renderLayers();
    updateStatusLine();
    DOM.editUndo.innerHTML = onPage ? `Undo <span class="undo-count">${onPage}</span>` : 'Undo';
    DOM.editRedo.innerHTML = redo ? `Redo <span class="undo-count">${redo}</span>` : 'Redo';
  }

  function updateStatusLine() {
    if (!DOM.editStatusLine) return;
    if (!state.doc) {
      DOM.editStatusLine.textContent = 'No document open';
      return;
    }
    const { total } = statusCounts();
    DOM.editStatusLine.textContent =
      `Page ${state.pageNum} of ${state.doc.numPages} · ${Math.round(state.zoom * 100)}% · ${total} layer${total === 1 ? '' : 's'}`;
    const live = document.getElementById('editZoomLive');
    if (live) live.textContent = `${Math.round(state.zoom * 100)}%`;
  }

  function layerLabel(a) {
    switch (a.tool) {
      case 'text': return `Text: ${a.text.length > 22 ? a.text.slice(0, 22) + '…' : a.text}`;
      case 'pen': return `Pen stroke (${a.points.length} pts)`;
      case 'image': return 'Image';
      case 'highlight': return 'Highlight';
      case 'rect': return 'Rectangle';
      case 'rrect': return 'Rounded rect';
      case 'ellipse': return 'Ellipse';
      case 'line': return 'Line';
      case 'arrow': return 'Arrow';
      case 'arrow2': return 'Double arrow';
      default: return a.tool;
    }
  }

  function renderLayers() {
    if (!DOM.editLayers) return;
    DOM.editLayers.innerHTML = '';
    const anns = getPageAnns();
    if (!anns.length) {
      DOM.editLayers.innerHTML = '<div class="empty-layers">No layers on this page yet.</div>';
      return;
    }
    anns.forEach(a => {
      const row = document.createElement('div');
      row.className = 'layer-row' + (a.hidden ? ' off' : '');
      const icon = document.createElement('span');
      icon.textContent = CONFIG.layerIcons[a.tool] || '•';
      const name = document.createElement('span');
      name.className = 'l-name';
      name.textContent = layerLabel(a);
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'layer-eye';
      eye.title = a.hidden ? 'Show layer' : 'Hide layer';
      eye.setAttribute('aria-label', a.hidden ? 'Show layer' : 'Hide layer');
      eye.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${a.hidden ? 'eye-off' : 'eye'}"></use></svg>`;
      eye.addEventListener('click', () => {
        a.hidden = !a.hidden;
        redraw();
        renderLayers();
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'layer-del';
      del.title = 'Delete layer';
      del.setAttribute('aria-label', 'Delete layer');
      del.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>';
      del.addEventListener('click', () => {
        const arr = getPageAnns();
        const ix = arr.indexOf(a);
        if (ix > -1) {
          state.redoStack.push({ page: state.pageNum, ann: arr[ix] });
          arr.splice(ix, 1);
        }
        redraw();
        updateStatus();
      });
      row.append(icon, name, eye, del);
      DOM.editLayers.appendChild(row);
    });
  }

  function editUndo() {
    if (!state.doc) return;
    const ann = getPageAnns().pop();
    if (ann) state.redoStack.push({ page: state.pageNum, ann });
    redraw();
    updateStatus();
  }

  function editRedo() {
    if (!state.doc) return;
    const entry = state.redoStack.pop();
    if (!entry) return;
    if (!state.anns[entry.page]) state.anns[entry.page] = [];
    state.anns[entry.page].push(entry.ann);
    redraw();
    updateStatus();
  }

  // --- Live Inline Text Editor ---
  function liveTextFont(cssScale) {
    const size = parseFloat(DOM.editFontSize.value) || 20;
    return `${state.textStyles.i ? 'italic ' : ''}${state.textStyles.b ? 'bold ' : ''}${size * cssScale}px ${CONFIG.fontStack[DOM.editFontFamily.value] || 'sans-serif'}`;
  }

  function styleLiveText() {
    if (!state.liveText) return;
    const rect = DOM.editCanvas.getBoundingClientRect();
    const cssScale = rect.width / DOM.editCanvas.width;
    state.liveText.el.style.font = liveTextFont(cssScale);
    state.liveText.el.style.color = DOM.editColor.value;
    const deco = `${state.textStyles.u ? 'underline ' : ''}${state.textStyles.s ? 'line-through' : ''}`.trim();
    state.liveText.el.style.textDecoration = deco;
  }

  function closeLiveText(commit) {
    if (!state.liveText) return;
    const { x, y, el } = state.liveText;
    const text = el.value.trim();
    el.remove();
    state.liveText = null;
    if (commit && text) {
      pushAnn({
        tool: 'text', x, y, text,
        color: DOM.editColor.value,
        size: parseFloat(DOM.editFontSize.value) || 20,
        font: DOM.editFontFamily.value || 'sans',
        styles: { ...state.textStyles }
      });
      updateStatus();
    }
    redraw();
  }

  function openLiveText(p) {
    closeLiveText(true); // commit any in-progress edit first
    const wrap = DOM.well;
    const canvasRect = DOM.editCanvas.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const sx = canvasRect.width / DOM.editCanvas.width;
    const sy = canvasRect.height / DOM.editCanvas.height;

    const ta = document.createElement('textarea');
    ta.rows = 1;
    ta.className = 'live-text-overlay';
    ta.placeholder = 'Type here… (Enter to place, Esc to cancel)';
    ta.maxLength = 200;
    ta.value = DOM.editTextInput.value || '';
    const left = (canvasRect.left - wrapRect.left) + p.x * sx;
    const top = (canvasRect.top - wrapRect.top) + p.y * sy;
    ta.style.left = `${left}px`;
    ta.style.top = `${top}px`;
    ta.style.width = `${Math.max(140, Math.min(340, wrapRect.width - left - 16))}px`;
    wrap.appendChild(ta);
    state.liveText = { x: p.x, y: p.y, el: ta };
    styleLiveText();
    ta.focus();
    ta.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        closeLiveText(true);
      } else if (ev.key === 'Escape') {
        closeLiveText(false);
      }
    });
    DOM.editStatus.innerText = 'Typing… Enter to place, Esc to cancel.';
  }

  // --- Tool System: memory, swatches, rail, contextual panels ---
  function snapshotToolProps() {
    return {
      color: DOM.editColor.value, width: DOM.editWidth.value,
      fill: DOM.editFill.checked, fillColor: DOM.editFillColor.value, fillOpacity: DOM.editFillOpacity.value,
      fontSize: DOM.editFontSize.value, fontFamily: DOM.editFontFamily.value,
      styles: { ...state.textStyles }
    };
  }

  function applyToolProps(s) {
    if (!s) return;
    DOM.editColor.value = s.color;
    DOM.editWidth.value = s.width;
    DOM.editFill.checked = s.fill;
    DOM.editFillColor.value = s.fillColor;
    DOM.editFillOpacity.value = s.fillOpacity;
    DOM.editFillOpacityVal.textContent = `${s.fillOpacity}%`;
    DOM.editFontSize.value = s.fontSize;
    DOM.editFontFamily.value = s.fontFamily;
    state.textStyles = { ...s.styles };
    document.querySelectorAll('.tool-style').forEach(b => b.classList.toggle('active', !!state.textStyles[b.dataset.style]));
  }

  const TOOL_PROP_GROUP = {
    text: 'groupText',
    rect: 'groupShape', rrect: 'groupShape', ellipse: 'groupShape',
    line: 'groupShape', arrow: 'groupShape', arrow2: 'groupShape',
    pen: 'groupDraw', highlight: 'groupDraw',
    image: 'groupImage', stamp: 'groupStamp', hand: null, move: null, eraser: null
  };
  const GROUP_ROWS = {
    groupText: ['rowFont', 'rowSize', 'rowStyles', 'rowText'],
    groupShape: ['rowLine'],
    groupDraw: ['rowLine'],
    groupImage: ['rowImageBtn'],
    groupStamp: ['rowStamp']
  };

  function showPropsFor(tool) {
    const active = TOOL_PROP_GROUP[tool];
    for (const [groupId, rows] of Object.entries(GROUP_ROWS)) {
      const group = document.getElementById(groupId);
      const on = groupId === active;
      group.hidden = !on;
      if (on) for (const r of rows) group.appendChild(document.getElementById(r));
    }
    document.getElementById('groupHint').hidden = tool !== 'eraser';
    if (DOM.colorRowLabel) DOM.colorRowLabel.textContent = tool === 'text' ? 'Color' : 'Stroke';
    styleLiveText();
  }

  function setTool(tool) {
    state.toolMemory[state.tool] = snapshotToolProps();
    state.tool = tool;
    document.querySelectorAll('.tool-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.tool === tool));
    applyToolProps(state.toolMemory[tool]);
    restoreCursor();
    showPropsFor(tool);
    styleLiveText();
  }

  function closeAllFlyouts() {
    document.querySelectorAll('.flyout').forEach(f => { f.hidden = true; });
  }

  function initRail() {
    document.querySelectorAll('.tool-group').forEach(group => {
      const main = group.querySelector('.tool-btn');
      const toggle = group.querySelector('.flyout-toggle');
      const flyout = group.querySelector('.flyout');
      if (!toggle || !flyout) return;
      toggle.addEventListener('click', e => {
        e.stopPropagation();
        const willOpen = flyout.hidden;
        closeAllFlyouts();
        flyout.hidden = !willOpen;
      });
      flyout.querySelectorAll('button').forEach(item => {
        item.addEventListener('click', () => {
          main.dataset.tool = item.dataset.tool;
          main.textContent = item.querySelector('span').textContent;
          main.title = item.textContent.trim();
          closeAllFlyouts();
          setTool(item.dataset.tool);
        });
      });
    });
    document.addEventListener('click', closeAllFlyouts);
  }

  // --- Pointer Interaction (draw / place / erase / pan) ---
  function annBBox(a) {
    if (a.tool === 'pen') {
      const xs = a.points.map(p => p.x), ys = a.points.map(p => p.y);
      return { x: Math.min(...xs) - 8, y: Math.min(...ys) - 8, w: Math.max(...xs) - Math.min(...xs) + 16, h: Math.max(...ys) - Math.min(...ys) + 16 };
    }
    if (a.tool === 'text') {
      return { x: a.x - 4, y: a.y - 4, w: a.text.length * a.size * 0.6 + 8, h: a.size + 8 };
    }
    if (a.tool === 'image') {
      return { x: a.x, y: a.y, w: a.w, h: a.h };
    }
    return { x: Math.min(a.x0, a.x1), y: Math.min(a.y0, a.y1), w: Math.abs(a.x1 - a.x0), h: Math.abs(a.y1 - a.y0) };
  }

  function onPointerDown(e) {
    if (!state.doc) { alert('Please select a PDF first.'); return; }
    if (state.liveText) closeLiveText(true);
    if (state.spacePan || state.tool === 'hand') {
      e.preventDefault();
      state.panStart = { x: e.clientX, y: e.clientY, sl: DOM.well.scrollLeft, st: DOM.well.scrollTop };
      try { DOM.editCanvas.setPointerCapture(e.pointerId); } catch (_) {}
      DOM.editCanvas.style.cursor = 'grabbing';
      return;
    }
    e.preventDefault();
    try { DOM.editCanvas.setPointerCapture(e.pointerId); } catch (_) {}
    state.isMouseDown = true;

    const p = getCanvasPos(e);
    const color = DOM.editColor.value;
    const width = parseFloat(DOM.editWidth.value) || 4;
    const fillable = state.tool === 'rect' || state.tool === 'ellipse' || state.tool === 'rrect';
    const fill = fillable && DOM.editFill.checked ? DOM.editFillColor.value : null;
    const fillOpacity = fill ? (parseFloat(DOM.editFillOpacity.value) || 100) / 100 : null;

    if (state.tool === 'move') {
      const anns = getPageAnns();
      state.moveTarget = null;
      for (let i = anns.length - 1; i >= 0; i--) {
        if (anns[i].hidden) continue;
        const b = annBBox(anns[i]);
        if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
          state.selectedId = anns[i].id;
          state.moveTarget = { id: anns[i].id, lx: p.x, ly: p.y };
          break;
        }
      }
      if (!state.moveTarget) state.selectedId = null;
      state.isMouseDown = true;
      redraw();
      return;
    }
    if (state.tool === 'pen') {
      state.stroke = { tool: 'pen', points: [p], color, width };
    } else if (state.tool === 'eraser') {
      const anns = getPageAnns();
      for (let i = anns.length - 1; i >= 0; i--) {
        if (anns[i].hidden) continue;
        const b = annBBox(anns[i]);
        if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
          state.redoStack.push({ page: state.pageNum, ann: anns[i] });
          anns.splice(i, 1);
          break;
        }
      }
      state.stroke = null;
      state.isMouseDown = false;
      redraw();
      updateStatus();
    } else if (state.tool === 'image') {
      if (!state.pendingImg) {
        alert('Upload an image first (Image button).');
        state.isMouseDown = false;
        return;
      }
      const w = Math.min(CONFIG.placedImgWidth, state.pendingImg.img.naturalWidth);
      pushAnn({
        tool: 'image', x: p.x, y: p.y, w, h: w * state.pendingImg.aspect,
        dataUrl: state.pendingImg.dataUrl, bytes: state.pendingImg.bytes
      });
      state.stroke = null;
      state.isMouseDown = false;
      redraw();
      updateStatus();
    } else if (state.tool === 'stamp') {
      pushAnn({
        tool: 'text', x: p.x, y: p.y,
        text: document.getElementById('editStampPreset').value || 'APPROVED',
        color, size: 40, font: DOM.editFontFamily.value || 'sans',
        styles: { b: true, i: false, u: false, s: false }
      });
      state.stroke = null;
      state.isMouseDown = false;
      redraw();
      updateStatus();
    } else if (state.tool === 'text') {
      state.stroke = null;
      state.isMouseDown = false;
      openLiveText(p);
    } else {
      state.stroke = { tool: state.tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y, color, width, fill, fillOpacity };
    }
  }

  function onPointerMove(e) {
    if (state.panStart) {
      e.preventDefault();
      DOM.well.scrollLeft = state.panStart.sl - (e.clientX - state.panStart.x);
      DOM.well.scrollTop = state.panStart.st - (e.clientY - state.panStart.y);
      return;
    }
    if (state.moveTarget) {
      e.preventDefault();
      const p = getCanvasPos(e);
      const ann = getPageAnns().find(a => a.id === state.moveTarget.id);
      if (ann) {
        shiftAnn(ann, p.x - state.moveTarget.lx, p.y - state.moveTarget.ly);
        state.moveTarget.lx = p.x;
        state.moveTarget.ly = p.y;
        redraw();
      }
      return;
    }
    if (!state.isMouseDown || !state.stroke) return;
    e.preventDefault();
    const p = getCanvasPos(e);
    if (state.stroke.tool === 'pen') {
      state.stroke.points.push(p);
    } else {
      state.stroke.x1 = p.x;
      state.stroke.y1 = p.y;
      if (e.shiftKey) constrainStroke(state.stroke);
    }
    redraw();
  }

  function onPointerUp() {
    if (state.isMouseDown && state.stroke) {
      pushAnn(state.stroke);
      updateStatus();
    }
    state.isMouseDown = false;
    state.stroke = null;
    state.panStart = null;
    state.moveTarget = null;
    if (!state.spacePan) restoreCursor();
    redraw();
  }

  // --- File Loading, Thumbnails, Search ---
  async function loadFile(file) {
    if (!file) return;
    closeLiveText(false); // in-progress typing belongs to the previous document
    showLoader('Loading PDF...');
    try {
      state.bytes = new Uint8Array(await file.arrayBuffer());
      state.doc = await pdfjsLib.getDocument({ data: state.bytes.slice() }).promise;
      state.pageNum = 1;
      state.anns = {};
      state.redoStack = [];
      state.selectedId = null;
      state.moveTarget = null;
      annSeq = 0;
      state.searchMatches = [];
      state.searchMatchIdx = -1;
      state.searchHi = null;
      DOM.editSearchResults.innerHTML = '';
      DOM.editSearchCount.hidden = true;
      await renderPage();
      await renderThumbs();
      DOM.editCanvas.hidden = false;
      DOM.editEmpty.hidden = true;
      // Auto-fit the page to the stage on load so it fills the workspace.
      const fitAvail = DOM.well.clientWidth - 24;
      if (fitAvail > 0 && DOM.editCanvas.width > 0) {
        setZoom(fitAvail / (DOM.editCanvas.width / state.outputScale));
      }
      updateStatus();
    } catch (err) {
      alert('Could not open PDF: ' + err.message);
    } finally {
      hideLoader();
    }
  }

  async function renderThumbs() {
    DOM.editThumbs.innerHTML = '';
    if (!state.doc) return;
    for (let n = 1; n <= state.doc.numPages; n++) {
      const page = await state.doc.getPage(n);
      const vp = page.getViewport({ scale: 0.25 });
      const c = document.createElement('canvas');
      c.width = vp.width;
      c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'thumb' + (n === state.pageNum ? ' active' : '');
      btn.title = `Go to page ${n}`;
      btn.appendChild(c);
      btn.addEventListener('click', () => gotoPage(n).then(() => { state.searchHi = null; redraw(); }));
      DOM.editThumbs.appendChild(btn);
    }
  }

  function updateThumbActive() {
    [...DOM.editThumbs.children].forEach((b, i) => b.classList.toggle('active', i + 1 === state.pageNum));
  }

  async function showSearchMatch(i) {
    if (!state.searchMatches.length) return;
    closeLiveText(true);
    searchMatchIdxFix(i);
    const h = state.searchMatches[state.searchMatchIdx];
    const total = state.searchMatches.reduce((t, m) => t + m.boxes.length, 0);
    state.pageNum = h.page;
    state.searchHi = h;
    await renderPage();
    DOM.editSearchCount.hidden = false;
    DOM.editSearchCount.textContent = `${state.searchMatchIdx + 1} of ${state.searchMatches.length} pages · ${total} hits`;
  }

  function searchMatchIdxFix(i) {
    state.searchMatchIdx = ((i % state.searchMatches.length) + state.searchMatches.length) % state.searchMatches.length;
  }

  async function runSearch() {
    const q = (DOM.editSearch.value || '').trim().toLowerCase();
    DOM.editSearchResults.innerHTML = '';
    state.searchMatches = [];
    state.searchMatchIdx = -1;
    DOM.editSearchCount.hidden = true;
    state.searchHi = null;
    redraw();
    if (!state.doc) { alert('Please select a PDF first.'); return; }
    if (!q) return;

    showLoader('Searching document...');
    try {
      const hits = [];
      for (let n = 1; n <= state.doc.numPages; n++) {
        const page = await state.doc.getPage(n);
        const vp1 = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const boxes = [];
        for (const it of tc.items) {
          if (!it.str || !it.str.toLowerCase().includes(q)) continue;
          const fs = Math.max(4, Math.hypot(it.transform[2], it.transform[3]));
          boxes.push({
            x: it.transform[4],
            y: vp1.height - it.transform[5] - fs * 0.8,
            w: it.str.length * fs * 0.5,
            h: fs
          });
        }
        if (boxes.length) hits.push({ page: n, boxes });
      }

      const total = hits.reduce((t, h) => t + h.boxes.length, 0);
      if (!total) {
        const row = document.createElement('div');
        row.className = 'result-row glass-inset bad';
        const bad = document.createElement('span');
        bad.className = 'r-bad';
        bad.textContent = 'No results';
        const meta = document.createElement('span');
        meta.className = 'r-meta';
        meta.textContent = `Nothing matched “${DOM.editSearch.value.trim()}”.`;
        row.append(bad, meta);
        DOM.editSearchResults.appendChild(row);
        return;
      }

      state.searchMatches = hits;
      DOM.editSearchResults.hidden = false;
      hits.forEach((h, gi) => {
        const row = document.createElement('div');
        row.className = 'result-row glass-inset ok';
        const label = document.createElement('span');
        label.className = 'r-ok';
        label.textContent = `${h.boxes.length} match${h.boxes.length === 1 ? '' : 'es'}`;
        const meta = document.createElement('span');
        meta.className = 'r-meta';
        meta.textContent = `Page ${h.page}`;
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'btn btn-neumorphic';
        go.textContent = `Go to page ${h.page}`;
        go.addEventListener('click', () => showSearchMatch(gi));
        row.append(label, meta, go);
        DOM.editSearchResults.appendChild(row);
      });
      showSearchMatch(0);
    } finally {
      hideLoader();
    }
  }

  // --- PDF Export (vector annotations over original pages) ---
  function hexToPdfRgb(hex) {
    const r = parseInt(hex.substr(1, 2), 16) / 255;
    const g = parseInt(hex.substr(3, 2), 16) / 255;
    const b = parseInt(hex.substr(5, 2), 16) / 255;
    return PDFLib.rgb(r, g, b);
  }

  async function variantFont(pdfDoc, family, b, i) {
    const fam = CONFIG.pdfFonts[family] || 'Helvetica';
    const stdKey = CONFIG.fontVariants[fam][(b ? 'B' : '') + (i ? 'I' : '')];
    if (!fontCache.has(stdKey)) {
      fontCache.set(stdKey, await pdfDoc.embedFont(PDFLib.StandardFonts[stdKey]));
    }
    return fontCache.get(stdKey);
  }

  function pdfArrowHead(page, tipX, tipY, ang, head, borderWidth, color) {
    const wing = Math.PI / 7;
    page.drawLine({ start: { x: tipX, y: tipY }, end: { x: tipX - head * Math.cos(ang - wing), y: tipY - head * Math.sin(ang - wing) }, thickness: borderWidth, color });
    page.drawLine({ start: { x: tipX, y: tipY }, end: { x: tipX - head * Math.cos(ang + wing), y: tipY - head * Math.sin(ang + wing) }, thickness: borderWidth, color });
  }

  async function exportPDF() {
    if (!state.bytes) { alert('Please select a PDF first.'); return; }
    const total = Object.values(state.anns).reduce((t, arr) => t + arr.length, 0);
    if (!total) { alert('Add at least one annotation first.'); return; }

    showLoader('Applying annotations...');
    try {
      const pdfDoc = await PDFLib.PDFDocument.load(state.bytes.slice());
      fontCache.clear(); // embedded fonts belong to one document instance
      const libPages = pdfDoc.getPages();

      for (const [pageKey, anns] of Object.entries(state.anns)) {
        if (!anns.length) continue;
        const page = libPages[Number(pageKey) - 1];
        const { width: pw, height: ph } = page.getSize();
        const k = pw / baseCanvas.width || 1; // canvas px -> PDF points
        const X = v => v * k;
        const Y = v => ph - v * k;

        for (const a of anns) {
          if (a.hidden) continue; // hidden layers stay out of the exported file
          const color = hexToPdfRgb(a.color);
          const borderWidth = a.width * k;

          if (a.tool === 'pen') {
            const d = a.points.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(2)} ${Y(p.y).toFixed(2)}`).join(' ');
            page.drawSvgPath(d, { borderColor: color, borderWidth });
          } else if (a.tool === 'text') {
            const size = a.size * k;
            const st = a.styles || {};
            const font = await variantFont(pdfDoc, a.font, st.b, st.i);
            const yBase = Y(a.y) - size;
            page.drawText(a.text, { x: X(a.x), y: yBase, size, font, color });
            const tw = font.widthOfTextAtSize(a.text, size);
            const lt = Math.max(1, size / 14);
            if (st.u) page.drawLine({ start: { x: X(a.x), y: yBase - size * 0.08 }, end: { x: X(a.x) + tw, y: yBase - size * 0.08 }, thickness: lt, color });
            if (st.s) page.drawLine({ start: { x: X(a.x), y: yBase + size * 0.35 }, end: { x: X(a.x) + tw, y: yBase + size * 0.35 }, thickness: lt, color });
          } else if (a.tool === 'image') {
            const img = await pdfDoc.embedPng(a.bytes);
            page.drawImage(img, { x: X(a.x), y: Y(a.y) - a.h * k, width: a.w * k, height: a.h * k });
          } else if (a.tool === 'rect') {
            const x = X(Math.min(a.x0, a.x1)), yTop = Y(Math.min(a.y0, a.y1));
            const w = Math.abs(a.x1 - a.x0) * k, h = Math.abs(a.y1 - a.y0) * k;
            page.drawRectangle({
              x, y: yTop - h, width: w, height: h,
              borderColor: color, borderWidth,
              ...(a.fill ? { color: hexToPdfRgb(a.fill), opacity: a.fillOpacity ?? 1 } : {})
            });
          } else if (a.tool === 'highlight') {
            const x = X(Math.min(a.x0, a.x1)), yTop = Y(Math.min(a.y0, a.y1));
            const w = Math.abs(a.x1 - a.x0) * k, h = Math.abs(a.y1 - a.y0) * k;
            page.drawRectangle({ x, y: yTop - h, width: w, height: h, color, opacity: CONFIG.fillAlpha });
          } else if (a.tool === 'ellipse') {
            page.drawEllipse({
              x: X((a.x0 + a.x1) / 2), y: Y((a.y0 + a.y1) / 2),
              xScale: (Math.abs(a.x1 - a.x0) / 2) * k,
              yScale: (Math.abs(a.y1 - a.y0) / 2) * k,
              borderColor: color, borderWidth,
              ...(a.fill ? { color: hexToPdfRgb(a.fill), opacity: a.fillOpacity ?? 1 } : {})
            });
          } else if (a.tool === 'line' || a.tool === 'arrow' || a.tool === 'arrow2') {
            const x0 = X(a.x0), y0 = Y(a.y0), x1 = X(a.x1), y1 = Y(a.y1);
            page.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: borderWidth, color });
            if (a.tool !== 'line') {
              const ang = Math.atan2(y0 - y1, x1 - x0); // y-flipped space
              const head = Math.max(8 * k, borderWidth * 3);
              pdfArrowHead(page, x1, y1, ang, head, borderWidth, color);
              if (a.tool === 'arrow2') pdfArrowHead(page, x0, y0, ang + Math.PI, head, borderWidth, color);
            }
          } else if (a.tool === 'rrect') {
            const rx0 = X(Math.min(a.x0, a.x1)), rx1 = X(Math.max(a.x0, a.x1));
            const ryTop = Y(Math.min(a.y0, a.y1)), ryBot = Y(Math.max(a.y0, a.y1));
            const rr = Math.min(14 * k, (rx1 - rx0) / 2, (ryTop - ryBot) / 2);
            const f = v => Math.round(v * 100) / 100;
            const d = `M${f(rx0 + rr)} ${f(ryTop)}H${f(rx1 - rr)}Q${f(rx1)} ${f(ryTop)} ${f(rx1)} ${f(ryTop - rr)}`
              + `V${f(ryBot + rr)}Q${f(rx1)} ${f(ryBot)} ${f(rx1 - rr)} ${f(ryBot)}`
              + `H${f(rx0 + rr)}Q${f(rx0)} ${f(ryBot)} ${f(rx0)} ${f(ryBot + rr)}`
              + `V${f(ryTop - rr)}Q${f(rx0)} ${f(ryTop)} ${f(rx0 + rr)} ${f(ryTop)}Z`;
            page.drawSvgPath(d, {
              borderColor: color, borderWidth,
              ...(a.fill ? { color: hexToPdfRgb(a.fill), opacity: a.fillOpacity ?? 1 } : {})
            });
          }
        }
      }

      const out = await pdfDoc.save();
      triggerDownload(new Blob([out], { type: 'application/pdf' }), 'edited.pdf');
      showToast(`Applied ${total} annotation(s).`);
    } catch (err) {
      alert('Export failed: ' + err.message);
    } finally {
      hideLoader();
    }
  }

  // --- Wiring (all listeners live here) ---
  function init() {
    initDOM();

    // Text-style toggles
    document.querySelectorAll('.tool-style').forEach(btn => {
      btn.addEventListener('click', () => {
        const style = btn.dataset.style;
        state.textStyles[style] = !state.textStyles[style];
        btn.classList.toggle('active', state.textStyles[style]);
        styleLiveText();
      });
    });

    // Any property tweak re-styles the open live editor in real time.
    document.getElementById('tab-edit').addEventListener('input', () => styleLiveText());

    // Drag & drop onto the workspace (the shell has no classic dropzone).
    const workspace = document.getElementById('editWorkspace');
    if (workspace) {
      workspace.addEventListener('dragover', e => { e.preventDefault(); });
      workspace.addEventListener('drop', e => {
        e.preventDefault();
        const f = [...(e.dataTransfer.files || [])].find(x => x.type === 'application/pdf');
        if (f) loadFile(f);
        else if (e.dataTransfer.files.length) alert('Please drop a PDF file.');
      });
    }

    // Hidden Go button: Enter in the page field jumps instead.
    DOM.editPageJump.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('editPageGo').click();
      }
    });

    // Tool activation (memory + cursor + contextual panels)
    document.querySelectorAll('.tool-btn').forEach(btn => {
      btn.addEventListener('click', () => setTool(btn.dataset.tool));
    });

    // Marker color swatches
    document.querySelectorAll('.sw').forEach(btn => {
      btn.addEventListener('click', () => {
        DOM.editColor.value = btn.dataset.c;
        styleLiveText();
      });
    });

    initRail();

    // Colors live permanently in the right-hand color panel.
    DOM.colorRows.append(
      document.getElementById('rowColor'),
      document.getElementById('rowFill')
    );
    showPropsFor('pen');

    // File + canvas + viewport
    DOM.editPdfInput.addEventListener('change', e => loadFile(e.target.files[0]));
    DOM.editCanvas.addEventListener('pointerdown', onPointerDown);
    DOM.editCanvas.addEventListener('pointermove', onPointerMove);
    ['pointerup', 'pointercancel'].forEach(ev => DOM.editCanvas.addEventListener(ev, onPointerUp));

    DOM.well.addEventListener('wheel', e => {
      if (!state.doc || (!e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      const rect = DOM.editCanvas.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width;
      const fy = (e.clientY - rect.top) / rect.height;
      const oldW = rect.width, oldH = rect.height;
      setZoom(state.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
      const grown = DOM.editCanvas.getBoundingClientRect();
      DOM.well.scrollLeft += (grown.width - oldW) * fx;
      DOM.well.scrollTop += (grown.height - oldH) * fy;
    }, { passive: false });

    DOM.well.addEventListener('scroll', () => {
      if (state.liveText) closeLiveText(true);
    });

    // Actions
    document.getElementById('editUndo').addEventListener('click', editUndo);
    DOM.editRedo.addEventListener('click', editRedo);
    document.getElementById('editClearPage').addEventListener('click', () => {
      for (const ann of getPageAnns()) state.redoStack.push({ page: state.pageNum, ann });
      state.anns[state.pageNum] = [];
      redraw();
      updateStatus();
    });
    DOM.editDownload.addEventListener('click', exportPDF);

    // Image upload
    DOM.editImageInput.addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, CONFIG.maxImgWidth / img.naturalWidth);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const dataUrl = c.toDataURL('image/png');
        c.toBlob(blob => {
          if (!blob) { alert('Could not read that image.'); return; }
          blob.arrayBuffer().then(bytes => {
            const el = new Image();
            el.onload = () => {
              state.pendingImg = { dataUrl, img: el, aspect: el.naturalHeight / el.naturalWidth, bytes };
              imgCache.set(dataUrl, el);
              document.querySelector('.tool-btn[data-tool="image"]').click();
              showToast('Image ready — click the page to place it.');
            };
            el.src = dataUrl;
          });
        }, 'image/png');
      };
      img.onerror = () => { URL.revokeObjectURL(url); alert('Could not read that image.'); };
      img.src = url;
    });

    // Zoom controls
    document.getElementById('editZoomOut').addEventListener('click', () => setZoom(state.zoom - 0.25));
    document.getElementById('editZoomIn').addEventListener('click', () => setZoom(state.zoom + 0.25));
    DOM.editZoomSelect.addEventListener('change', e => {
      setZoom(parseFloat(e.target.value) || 1);
    });
    DOM.editZoomFit.addEventListener('click', () => {
      if (!state.doc || !DOM.editCanvas.width) return;
      const avail = DOM.well.clientWidth - 24;
      if (avail > 0) setZoom(avail / (DOM.editCanvas.width / state.outputScale));
    });
    DOM.editZoomFitH.addEventListener('click', () => {
      if (!state.doc || !DOM.editCanvas.width) return;
      const avail = DOM.well.clientHeight - 24;
      if (avail > 0) setZoom(avail / (DOM.editCanvas.height / state.outputScale));
    });

    // Page navigation
    DOM.editPrev.addEventListener('click', () => {
      if (state.doc && state.pageNum > 1) {
        closeLiveText(true);
        state.pageNum--;
        renderPage();
      }
    });

    DOM.editNext.addEventListener('click', () => {
      if (state.doc && state.pageNum < state.doc.numPages) {
        closeLiveText(true);
        state.pageNum++;
        renderPage();
      }
    });
    DOM.editPageGo.addEventListener('click', () => {
      if (!state.doc) return;
      closeLiveText(true);
      state.pageNum = Math.min(state.doc.numPages, Math.max(1, parseInt(DOM.editPageJump.value) || 1));
      state.searchHi = null;
      renderPage();
    });

    // Search
    DOM.editSearchBtn.addEventListener('click', runSearch);
    document.getElementById('editSearchPrev').addEventListener('click', () => showSearchMatch(state.searchMatchIdx - 1));
    document.getElementById('editSearchNext').addEventListener('click', () => showSearchMatch(state.searchMatchIdx + 1));

    // Global keys: space-pan + Ctrl/Cmd+Z / Ctrl+Y / Ctrl+Shift+Z
    document.addEventListener('keydown', e => {
      if (e.code === 'Space' && !e.repeat && isTabActive() && !isTypingTarget(e.target) && state.doc) {
        state.spacePan = true;
        e.preventDefault();
        DOM.editCanvas.style.cursor = 'grab';
        return;
      }
      // Single-key tool shortcuts (Photoshop-style): no modifiers, not typing.
      if (!e.ctrlKey && !e.metaKey && !e.altKey && isTabActive() && !isTypingTarget(e.target) && state.doc) {
        const toolKey = {
          v: 'move', h: 'hand', p: 'pen', t: 'text', i: 'image', s: 'stamp',
          r: 'rect', o: 'rrect', c: 'ellipse', l: 'line', a: 'arrow',
          d: 'arrow2', m: 'highlight', e: 'eraser'
        }[e.key.toLowerCase()];
        if (toolKey) {
          document.querySelector(`#tab-edit .tool-btn[data-tool="${toolKey}"]`)?.click();
          return;
        }
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || !isTabActive() || isTypingTarget(e.target) || !state.doc) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (state.liveText) closeLiveText(true);
        editUndo();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        if (state.liveText) closeLiveText(true);
        editRedo();
      }
    });

    document.addEventListener('keyup', e => {
      if (e.code === 'Space' && state.spacePan) {
        state.spacePan = false;
        restoreCursor();
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        closeAllFlyouts();
        if (state.selectedId != null && !isTypingTarget(e.target)) {
          state.selectedId = null;
          redraw();
        }
      }
    });
  }

  // --- Public API ---
  return {
    init,
    setZoom,
    renderPage,
    gotoPage,
    editUndo,
    editRedo
  };
})();

document.addEventListener('DOMContentLoaded', PDFEditor.init);
