/*
 * modudot 이미지 툴 — 개인정보 마스킹·모자이크기 화면 동작
 * ------------------------------------------------------------------
 *  · 이미지 열기(드래그 앤 드롭·파일 선택) · EXIF/GPS 사전 검사
 *  · 캔버스 에디터: 드래그·터치로 영역 그리기 · 클릭 선택 · 삭제 · 실행 취소
 *  · 가리기 3종: 모자이크(블록 크기) · 블러(강도) · 단색 채우기(색상)
 *  · Canvas 재인코딩으로 EXIF·GPS·XMP·IPTC 제거 후 결과 파일 재검사
 *  · JPG · PNG · WebP 저장 + 화질 조절
 *
 *  사용자 입력·파일명·EXIF 문자열은 textContent로만 DOM에 넣습니다.
 *  모든 처리는 브라우저 안에서만 실행되며 어떤 값도 서버로 보내지 않습니다.
 */
(function () {
  'use strict';

  var C = window.ImageToolCore;
  if (!C) {
    if (window.console) console.error('ImageToolCore를 불러오지 못했습니다.');
    return;
  }

  var $ = function (id) { return document.getElementById(id); };

  var MASK_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
  var MAX_PREVIEW_DIM = 1600;
  var MAX_UNDO = 50;
  var SOLID_COLOR_NAMES = { '#000000': '검정', '#ffffff': '흰색', '#808080': '회색' };
  var MIN_REGION_PX = 4;

  var els = {
    dropzone: $('dropzone'),
    pickBtn: $('pick-btn'),
    fileInput: $('mask-file-input'),
    alert: $('alert'),
    webpWarning: $('webp-warning'),
    workspace: $('mask-workspace'),
    editorPanel: document.querySelector('.mask-editor'),
    fileName: $('editor-file-name'),
    changeImageBtn: $('change-image-btn'),
    undoBtn: $('undo-btn'),
    deleteBtn: $('delete-region-btn'),
    clearBtn: $('clear-regions-btn'),
    badges: $('mask-badges'),
    modeButtons: Array.prototype.slice.call(document.querySelectorAll('.mode-btn')),
    mosaicOpt: $('mosaic-opt'),
    mosaicSize: $('mosaic-size'),
    mosaicValue: $('mosaic-value'),
    blurOpt: $('blur-opt'),
    blurStrength: $('blur-strength'),
    blurValue: $('blur-value'),
    solidOpt: $('solid-opt'),
    selectNote: $('select-note'),
    solidColor: $('solid-color'),
    solidHex: $('solid-hex'),
    swatches: Array.prototype.slice.call(document.querySelectorAll('.swatch')),
    stage: $('mask-stage'),
    canvas: $('mask-canvas'),
    overlay: $('mask-overlay'),
    regionCount: $('region-count'),
    regionEmpty: $('region-empty'),
    regionList: $('region-list'),
    metaBox: $('mask-meta-box'),
    resultStats: $('result-stats'),
    resultVerify: $('result-verify'),
    resultNote: $('result-note'),
    format: $('mask-format'),
    formatHint: $('mask-format-hint'),
    quality: $('mask-quality'),
    qualityValue: $('mask-quality-value'),
    qualityHint: $('mask-quality-hint'),
    downloadBtn: $('download-btn')
  };

  var state = {
    file: null,
    fileName: '',
    size: 0,
    mime: '',
    img: null,
    closeImage: null,
    width: 0,
    height: 0,
    loading: false,
    saving: false,
    previewScale: 1,
    previewW: 0,
    previewH: 0,
    baseCanvas: null,
    regions: [],
    nextId: 1,
    selectedId: null,
    undoStack: [],
    editUndoPushed: false,
    settings: { mode: 'mosaic', mosaic: 20, blur: 12, color: '#000000' },
    output: { format: 'original', quality: 92 },
    preMeta: null,
    preMetaFailed: false,
    result: null,
    activePointer: null,
    startPoint: null,
    startClient: null,
    draft: null,
    dragging: false,
    webpSupported: true,
    supportsFilter: true
  };

  var scratchCanvas = null;

  /* ------------------------------------------------------------------ */
  /* 작은 도우미                                                          */
  /* ------------------------------------------------------------------ */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function truncate(text, max) {
    var s = String(text == null ? '' : text);
    if (s.length <= max) return s;
    return s.slice(0, Math.max(0, max - 1)) + '…';
  }

  function safeDisplayName(name) {
    return C.sanitizeFilename(name || '사진', '사진');
  }

  function joinParts(parts) {
    return parts.filter(function (p) { return !!p; }).join(' · ');
  }

  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function showAlert(messages) {
    clearChildren(els.alert);
    if (!messages || !messages.length) {
      els.alert.hidden = true;
      return;
    }
    messages.forEach(function (msg) {
      els.alert.appendChild(el('div', null, msg));
    });
    els.alert.hidden = false;
  }

  function detectWebpSupport() {
    try {
      var canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      return canvas.toDataURL('image/webp').indexOf('data:image/webp') === 0;
    } catch (e) {
      return false;
    }
  }

  function detectFilterSupport() {
    try {
      var ctx = document.createElement('canvas').getContext('2d');
      return !!ctx && typeof ctx.filter === 'string';
    } catch (e) {
      return false;
    }
  }

  function setDataset(key, value) {
    document.documentElement.dataset[key] = String(value);
  }

  /* ------------------------------------------------------------------ */
  /* 이미지 디코딩 · 인코딩                                               */
  /* ------------------------------------------------------------------ */

  async function decodeImage(file) {
    if (typeof createImageBitmap === 'function') {
      try {
        var bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        return {
          source: bmp,
          width: bmp.width,
          height: bmp.height,
          close: function () { try { bmp.close(); } catch (e) {} }
        };
      } catch (e) {
        // 아래 HTMLImageElement 방식으로 재시도
      }
    }
    return await new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || img.width;
        var h = img.naturalHeight || img.height;
        if (!w || !h) {
          URL.revokeObjectURL(url);
          reject(new Error('이미지 크기를 읽지 못했습니다.'));
          return;
        }
        resolve({
          source: img,
          width: w,
          height: h,
          close: function () { URL.revokeObjectURL(url); }
        });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('브라우저가 이 이미지를 열지 못했습니다. 지원하지 않는 형식이거나 손상된 파일일 수 있습니다.'));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      try {
        var args = [function (blob) {
          if (blob) resolve(blob);
          else reject(new Error(C.mimeLabel(mime) + ' 형식으로 저장하지 못했습니다.'));
        }, mime];
        if (typeof quality === 'number') args.push(quality);
        canvas.toBlob.apply(canvas, args);
      } catch (e) {
        reject(e);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 가리기 렌더링 (미리보기 · 저장 공통)                                  */
  /* ------------------------------------------------------------------ */

  function getScratch() {
    if (!scratchCanvas) scratchCanvas = document.createElement('canvas');
    return scratchCanvas;
  }

  function applyMosaic(ctx, base, rx, ry, rw, rh, blockPx) {
    var bw = Math.max(1, Math.round(rw / blockPx));
    var bh = Math.max(1, Math.round(rh / blockPx));
    var scratch = getScratch();
    scratch.width = bw;
    scratch.height = bh;
    var sctx = scratch.getContext('2d');
    if (!sctx) return;
    sctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in sctx) sctx.imageSmoothingQuality = 'high';
    sctx.clearRect(0, 0, bw, bh);
    sctx.drawImage(base, rx, ry, rw, rh, 0, 0, bw, bh);
    var prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(scratch, 0, 0, bw, bh, rx, ry, rw, rh);
    ctx.imageSmoothingEnabled = prevSmooth;
  }

  function applyBlur(ctx, base, rx, ry, rw, rh, radius, canvasW, canvasH) {
    if (!state.supportsFilter) {
      // ctx.filter를 지원하지 않는 브라우저는 모자이크 방식으로 대신 흐리게 처리
      applyMosaic(ctx, base, rx, ry, rw, rh, Math.max(2, radius));
      return;
    }
    var pad = Math.ceil(radius * 3);
    var sx = Math.max(0, rx - pad);
    var sy = Math.max(0, ry - pad);
    var ex = Math.min(canvasW, rx + rw + pad);
    var ey = Math.min(canvasH, ry + rh + pad);
    var sw = ex - sx;
    var sh = ey - sy;
    if (sw <= 0 || sh <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx, ry, rw, rh);
    ctx.clip();
    ctx.filter = 'blur(' + radius + 'px)';
    ctx.drawImage(base, sx, sy, sw, sh, sx, sy, sw, sh);
    ctx.restore();
  }

  function paintRegions(ctx, base, canvasW, canvasH, regions, scale) {
    for (var i = 0; i < regions.length; i++) {
      var r = regions[i];
      var x0 = clamp(Math.round(r.rect.x * scale), 0, canvasW);
      var y0 = clamp(Math.round(r.rect.y * scale), 0, canvasH);
      var x1 = clamp(Math.round((r.rect.x + r.rect.w) * scale), 0, canvasW);
      var y1 = clamp(Math.round((r.rect.y + r.rect.h) * scale), 0, canvasH);
      var rw = x1 - x0;
      var rh = y1 - y0;
      if (rw <= 0 || rh <= 0) continue;
      if (r.type === 'mosaic') {
        applyMosaic(ctx, base, x0, y0, rw, rh, Math.max(1, r.block * scale));
      } else if (r.type === 'blur') {
        applyBlur(ctx, base, x0, y0, rw, rh, Math.max(0.5, r.radius * scale), canvasW, canvasH);
      } else {
        ctx.fillStyle = /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color : '#000000';
        ctx.fillRect(x0, y0, rw, rh);
      }
    }
  }

  function preparePreview() {
    var scale = Math.min(1, MAX_PREVIEW_DIM / Math.max(state.width, state.height));
    state.previewScale = scale;
    state.previewW = Math.max(1, Math.round(state.width * scale));
    state.previewH = Math.max(1, Math.round(state.height * scale));

    var base = document.createElement('canvas');
    base.width = state.previewW;
    base.height = state.previewH;
    var bctx = base.getContext('2d');
    if (bctx) {
      bctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in bctx) bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(state.img, 0, 0, state.previewW, state.previewH);
    }
    state.baseCanvas = base;

    els.canvas.width = state.previewW;
    els.canvas.height = state.previewH;
    els.overlay.width = state.previewW;
    els.overlay.height = state.previewH;

    renderEffect();
    drawOverlay();
  }

  function renderEffect() {
    if (!state.img || !state.baseCanvas) return;
    var ctx = els.canvas.getContext('2d');
    if (!ctx) return;
    var w = state.previewW;
    var h = state.previewH;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.baseCanvas, 0, 0);
    paintRegions(ctx, state.baseCanvas, w, h, state.regions, state.previewScale);
  }

  /* ------------------------------------------------------------------ */
  /* 선택 테두리 · 번호 표시 (오버레이 캔버스)                             */
  /* ------------------------------------------------------------------ */

  function roundedRectPath(ctx, x, y, w, h, r) {
    var rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.arcTo(x + w, y, x + w, y + rad, rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    ctx.lineTo(x + rad, y + h);
    ctx.arcTo(x, y + h, x, y + h - rad, rad);
    ctx.lineTo(x, y + rad);
    ctx.arcTo(x, y, x + rad, y, rad);
    ctx.closePath();
  }

  function drawHandles(ctx, x, y, w, h, u) {
    var size = 8 * u;
    var pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]];
    ctx.save();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2 * u;
    pts.forEach(function (p) {
      ctx.fillRect(p[0] - size / 2, p[1] - size / 2, size, size);
      ctx.strokeRect(p[0] - size / 2, p[1] - size / 2, size, size);
    });
    ctx.restore();
  }

  function drawIndexLabel(ctx, n, x, y, u, selected) {
    var text = String(n);
    var fs = Math.round(11 * u);
    ctx.save();
    ctx.font = '700 ' + fs + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    var bw = Math.max(fs + 6 * u, ctx.measureText(text).width + 8 * u);
    var bh = fs + 6 * u;
    var bx = clamp(x + 3 * u, 0, Math.max(0, state.previewW - bw));
    var by = clamp(y + 3 * u, 0, Math.max(0, state.previewH - bh));
    ctx.fillStyle = selected ? '#10b981' : 'rgba(11, 37, 69, 0.82)';
    roundedRectPath(ctx, bx, by, bw, bh, 4 * u);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, bx + bw / 2, by + bh / 2 + 0.5 * u);
    ctx.restore();
  }

  function drawOverlay() {
    if (!state.img) return;
    var ctx = els.overlay.getContext('2d');
    if (!ctx) return;
    var w = state.previewW;
    var h = state.previewH;
    var s = state.previewScale;
    var u = Math.max(1, w / 640);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    state.regions.forEach(function (r, idx) {
      var rx = r.rect.x * s;
      var ry = r.rect.y * s;
      var rw = r.rect.w * s;
      var rh = r.rect.h * s;
      var selected = r.id === state.selectedId;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 3 * u;
      if (selected) {
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 3.2 * u;
        ctx.setLineDash([]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();
        drawHandles(ctx, rx, ry, rw, rh, u);
      } else {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8 * u;
        ctx.setLineDash([6 * u, 4 * u]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();
      }
      drawIndexLabel(ctx, idx + 1, rx, ry, u, selected);
    });

    if (state.draft) {
      var d = state.draft;
      var dx = d.x * s;
      var dy = d.y * s;
      var dw = d.w * s;
      var dh = d.h * s;
      ctx.save();
      ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
      ctx.fillRect(dx, dy, dw, dh);
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2 * u;
      ctx.setLineDash([6 * u, 4 * u]);
      ctx.strokeRect(dx, dy, dw, dh);
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 영역 · 실행 취소                                                    */
  /* ------------------------------------------------------------------ */

  function activeRegion() {
    if (state.selectedId == null) return null;
    for (var i = 0; i < state.regions.length; i++) {
      if (state.regions[i].id === state.selectedId) return state.regions[i];
    }
    return null;
  }

  function copyRegion(r) {
    return {
      id: r.id,
      type: r.type,
      block: r.block,
      radius: r.radius,
      color: r.color,
      rect: { x: r.rect.x, y: r.rect.y, w: r.rect.w, h: r.rect.h }
    };
  }

  function snapshot() {
    return {
      regions: state.regions.map(copyRegion),
      selectedId: state.selectedId
    };
  }

  function pushUndo() {
    state.undoStack.push(snapshot());
    if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  }

  function syncSettingsFromRegion(r) {
    if (!r) return;
    state.settings.mode = r.type;
    state.settings.mosaic = r.block;
    state.settings.blur = r.radius;
    state.settings.color = r.color;
  }

  function undo() {
    if (!state.undoStack.length) return;
    var snap = state.undoStack.pop();
    state.regions = snap.regions.map(copyRegion);
    state.selectedId = snap.selectedId;
    state.editUndoPushed = false;
    syncSettingsFromRegion(activeRegion());
    refreshAfterChange();
  }

  function invokeUndoForSelection() {
    if (!state.editUndoPushed) {
      pushUndo();
      state.editUndoPushed = true;
    }
  }

  function normalizeRect(x, y, w, h) {
    return {
      x: Math.min(x, x + w),
      y: Math.min(y, y + h),
      w: Math.abs(w),
      h: Math.abs(h)
    };
  }

  function clampRectToImage(r) {
    var x1 = clamp(Math.min(r.x, r.x + r.w), 0, state.width);
    var y1 = clamp(Math.min(r.y, r.y + r.h), 0, state.height);
    var x2 = clamp(Math.max(r.x, r.x + r.w), 0, state.width);
    var y2 = clamp(Math.max(r.y, r.y + r.h), 0, state.height);
    var x = Math.round(x1);
    var y = Math.round(y1);
    var xe = Math.round(x2);
    var ye = Math.round(y2);
    return { x: x, y: y, w: Math.max(0, xe - x), h: Math.max(0, ye - y) };
  }

  function hitTest(x, y) {
    for (var i = state.regions.length - 1; i >= 0; i--) {
      var r = state.regions[i];
      if (x >= r.rect.x && x <= r.rect.x + r.rect.w && y >= r.rect.y && y <= r.rect.y + r.rect.h) {
        return r;
      }
    }
    return null;
  }

  function selectRegion(id) {
    state.selectedId = id;
    state.editUndoPushed = false;
    syncSettingsFromRegion(activeRegion());
    drawOverlay();
    renderRegionList();
    syncControls();
  }

  function deleteRegionById(id) {
    var idx = -1;
    for (var i = 0; i < state.regions.length; i++) {
      if (state.regions[i].id === id) { idx = i; break; }
    }
    if (idx === -1) return;
    pushUndo();
    state.regions.splice(idx, 1);
    if (state.selectedId === id) state.selectedId = null;
    state.editUndoPushed = false;
    refreshAfterChange();
  }

  function deleteSelected() {
    if (state.selectedId == null) return;
    deleteRegionById(state.selectedId);
  }

  function clearRegions() {
    if (!state.regions.length) return;
    pushUndo();
    state.regions = [];
    state.selectedId = null;
    state.editUndoPushed = false;
    refreshAfterChange();
  }

  function refreshAfterChange() {
    renderEffect();
    drawOverlay();
    renderRegionList();
    syncControls();
    markResultStale();
    setDataset('maskRegions', state.regions.length);
  }

  function markResultStale() {
    if (state.result) {
      state.resultStale = true;
      els.resultVerify.className = 'verify-line is-pending';
      els.resultVerify.textContent = '영역이나 설정이 바뀌었습니다 — 다시 저장하면 새 결과를 만들고 메타데이터를 재검증합니다.';
      setDataset('maskResult', 'stale');
      return;
    }
    els.resultVerify.className = 'verify-line is-pending';
    if (state.regions.length) {
      els.resultVerify.textContent = '저장 버튼을 누르면 가린 결과를 만들고 EXIF·GPS·XMP·IPTC가 제거됐는지 다시 검사합니다.';
    } else {
      els.resultVerify.textContent = '아직 가린 영역이 없습니다. 저장 버튼을 누르면 EXIF·위치정보만 제거해 저장하고 결과를 검사합니다.';
    }
  }

  /* ------------------------------------------------------------------ */
  /* 포인터로 영역 그리기 · 클릭 선택                                     */
  /* ------------------------------------------------------------------ */

  function clientToNatural(clientX, clientY) {
    var rect = els.overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    var x = (clientX - rect.left) / rect.width * state.width;
    var y = (clientY - rect.top) / rect.height * state.height;
    return { x: clamp(x, 0, state.width), y: clamp(y, 0, state.height) };
  }

  function onPointerDown(e) {
    if (!state.img) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { els.overlay.setPointerCapture(e.pointerId); } catch (err) {}
    state.activePointer = e.pointerId;
    state.startPoint = clientToNatural(e.clientX, e.clientY);
    state.startClient = { x: e.clientX, y: e.clientY };
    state.draft = { x: state.startPoint.x, y: state.startPoint.y, w: 0, h: 0 };
    state.dragging = false;
  }

  function onPointerMove(e) {
    if (state.activePointer !== e.pointerId || !state.draft) return;
    e.preventDefault();
    var pt = clientToNatural(e.clientX, e.clientY);
    var dx = e.clientX - state.startClient.x;
    var dy = e.clientY - state.startClient.y;
    if (!state.dragging && Math.sqrt(dx * dx + dy * dy) >= 5) state.dragging = true;
    state.draft = clampRectToImage(normalizeRect(state.startPoint.x, state.startPoint.y, pt.x - state.startPoint.x, pt.y - state.startPoint.y));
    drawOverlay();
  }

  function onPointerUp(e) {
    if (state.activePointer !== e.pointerId) return;
    try { els.overlay.releasePointerCapture(e.pointerId); } catch (err) {}
    var wasDragging = state.dragging;
    var pt = clientToNatural(e.clientX, e.clientY);
    state.activePointer = null;
    state.dragging = false;
    state.draft = null;

    if (!wasDragging) {
      var hit = hitTest(pt.x, pt.y);
      selectRegion(hit ? hit.id : null);
      drawOverlay();
      return;
    }
    var rect = clampRectToImage(normalizeRect(
      state.startPoint.x, state.startPoint.y,
      pt.x - state.startPoint.x, pt.y - state.startPoint.y
    ));
    if (rect.w >= MIN_REGION_PX && rect.h >= MIN_REGION_PX) {
      pushUndo();
      var s = state.settings;
      var region = {
        id: state.nextId++,
        type: s.mode,
        block: s.mosaic,
        radius: s.blur,
        color: s.color,
        rect: rect
      };
      state.regions.push(region);
      state.selectedId = null;
      state.editUndoPushed = false;
      refreshAfterChange();
    } else {
      drawOverlay();
    }
  }

  function onPointerCancel(e) {
    if (state.activePointer !== e.pointerId) return;
    state.activePointer = null;
    state.dragging = false;
    state.draft = null;
    drawOverlay();
  }

  /* ------------------------------------------------------------------ */
  /* 설정 컨트롤                                                          */
  /* ------------------------------------------------------------------ */

  function setMode(mode) {
    if (mode !== 'mosaic' && mode !== 'blur' && mode !== 'solid') return;
    var r = activeRegion();
    var changed = state.settings.mode !== mode;
    state.settings.mode = mode;
    if (r && r.type !== mode) {
      pushUndo();
      r.type = mode;
      if (mode === 'mosaic') r.block = state.settings.mosaic;
      else if (mode === 'blur') r.radius = state.settings.blur;
      else r.color = state.settings.color;
      changed = true;
    }
    if (!changed) {
      syncControls();
      return;
    }
    afterSettingChange();
  }

  function setColor(color, continuous) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(color || ''))) return;
    var normalized = String(color).toLowerCase();
    state.settings.color = normalized;
    var r = activeRegion();
    if (r && r.color !== normalized) {
      if (continuous) invokeUndoForSelection();
      else pushUndo();
      r.color = normalized;
      afterSettingChange();
      return;
    }
    syncControls();
    if (r) markResultStale();
  }

  function afterSettingChange() {
    renderEffect();
    drawOverlay();
    renderRegionList();
    syncControls();
    markResultStale();
  }

  function regionLabel(r, idx) {
    var prefix = (idx + 1) + '. ';
    if (r.type === 'mosaic') return prefix + '모자이크 ' + r.block + 'px';
    if (r.type === 'blur') return prefix + '블러 ' + r.radius + 'px';
    var name = SOLID_COLOR_NAMES[String(r.color).toLowerCase()];
    return prefix + '단색 ' + r.color + (name ? ' (' + name + ')' : '');
  }

  function renderRegionList() {
    clearChildren(els.regionList);
    els.regionCount.textContent = state.regions.length + '개';
    els.regionEmpty.hidden = state.regions.length > 0;
    state.regions.forEach(function (r, idx) {
      var li = el('li', 'region-chip' + (r.id === state.selectedId ? ' is-selected' : ''));
      var pick = el('button', 'region-pick', regionLabel(r, idx));
      pick.type = 'button';
      pick.setAttribute('aria-pressed', r.id === state.selectedId ? 'true' : 'false');
      pick.addEventListener('click', function () {
        selectRegion(r.id === state.selectedId ? null : r.id);
      });
      var del = el('button', 'region-x', '✕');
      del.type = 'button';
      del.setAttribute('aria-label', (idx + 1) + '번 영역 삭제');
      del.addEventListener('click', function () { deleteRegionById(r.id); });
      li.appendChild(pick);
      li.appendChild(del);
      els.regionList.appendChild(li);
    });
  }

  function formatHintFor(fmt) {
    if (fmt === 'jpg') return 'JPG로 저장합니다. 투명한 PNG는 흰색 배경으로 채워집니다.';
    if (fmt === 'png') return 'PNG로 저장합니다. 무손실이라 화질 값이 적용되지 않습니다.';
    if (fmt === 'webp') {
      return state.webpSupported
        ? 'WebP로 저장합니다. 화질 값이 적용됩니다.'
        : '이 브라우저는 WebP 인코딩을 지원하지 않아 PNG 또는 JPG로 자동 저장합니다.';
    }
    return '원본 형식 그대로 저장합니다. (JPG · PNG · WebP)';
  }

  function syncControls() {
    var s = state.settings;

    els.modeButtons.forEach(function (btn) {
      var active = btn.getAttribute('data-mode') === s.mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    els.mosaicOpt.hidden = s.mode !== 'mosaic';
    els.blurOpt.hidden = s.mode !== 'blur';
    els.solidOpt.hidden = s.mode !== 'solid';

    var selRegion = activeRegion();
    if (els.selectNote) {
      if (selRegion) {
        var selIdx = state.regions.indexOf(selRegion) + 1;
        els.selectNote.hidden = false;
        els.selectNote.textContent = selIdx + '번 영역이 선택되었습니다 — 아래 설정을 바꾸면 선택한 영역에 바로 적용됩니다. 빈 곳을 클릭하거나 Esc를 누르면 선택이 풀려 새 영역을 그릴 수 있습니다.';
      } else {
        els.selectNote.hidden = true;
        els.selectNote.textContent = '';
      }
    }

    els.mosaicSize.value = String(s.mosaic);
    els.mosaicValue.textContent = s.mosaic + 'px';
    els.blurStrength.value = String(s.blur);
    els.blurValue.textContent = s.blur + 'px';
    els.solidColor.value = s.color;
    els.solidHex.textContent = s.color;

    els.swatches.forEach(function (sw) {
      var active = String(sw.getAttribute('data-color') || '').toLowerCase() === String(s.color).toLowerCase();
      sw.classList.toggle('is-active', active);
      sw.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    els.format.value = state.output.format;
    els.formatHint.textContent = formatHintFor(state.output.format);
    els.quality.value = String(state.output.quality);
    els.qualityValue.textContent = state.output.quality + '%';
    var effective = C.pickOutputMime(state.mime || 'image/jpeg', state.output.format, state.webpSupported);
    var isPng = effective === 'image/png';
    els.quality.disabled = isPng;
    els.qualityHint.textContent = isPng
      ? 'PNG는 무손실 저장이라 화질 값이 적용되지 않습니다.'
      : 'JPG · WebP에 적용됩니다. 글자가 많은 서류는 95~100%를 권장합니다.';
    els.webpWarning.hidden = !(state.output.format === 'webp' && !state.webpSupported);

    els.undoBtn.disabled = state.undoStack.length === 0;
    els.deleteBtn.disabled = state.selectedId == null;
    els.clearBtn.disabled = state.regions.length === 0;
    els.downloadBtn.disabled = !state.img || state.saving;
    if (state.saving) els.downloadBtn.textContent = '저장 중…';
    else if (state.regions.length) els.downloadBtn.textContent = '⬇ 가린 이미지 저장';
    else els.downloadBtn.textContent = '⬇ 저장 (EXIF만 제거)';
  }

  /* ------------------------------------------------------------------ */
  /* 메타데이터 · 결과 표시                                               */
  /* ------------------------------------------------------------------ */

  function addMetaRow(dl, term, value, valueClass) {
    if (value == null || value === '') return;
    dl.appendChild(el('dt', null, term));
    dl.appendChild(el('dd', valueClass || null, value));
  }

  function renderBadges() {
    clearChildren(els.badges);
    function add(className, text) {
      els.badges.appendChild(el('span', 'badge' + (className ? ' ' + className : ''), text));
    }
    if (state.preMetaFailed) {
      add('warn', '사전 검사 실패');
      return;
    }
    var meta = state.preMeta;
    if (!meta) return;
    if (!meta.supported) {
      add(null, '입력 메타데이터 검사 미지원');
      return;
    }
    if (meta.hasGps || meta.gps) add('danger', '⚠️ 위치정보 포함');
    else if (meta.hasExif) add('warn', 'EXIF 있음');
    if (meta.xmp) add('warn', 'XMP 있음');
    if (meta.iptc) add('warn', 'IPTC 있음');
    if (meta.hasText) add('warn', '텍스트 메타데이터 ' + meta.textChunks.length + '개');
    if (meta.comments) add('warn', '주석 ' + meta.comments + '개');
    if (meta.icc) add(null, 'ICC 색상 프로파일');
    if (!meta.hasPrivacyMetadata) add('ok', '메타데이터 없음');
  }

  function renderMetaBox() {
    clearChildren(els.metaBox);
    els.metaBox.className = 'meta-box';

    if (state.preMetaFailed) {
      els.metaBox.appendChild(el('p', 'meta-title', '⚠️ 처리 전 메타데이터 검사 실패'));
      els.metaBox.appendChild(el('p', 'file-note', '사전 검사 결과를 표시하지 못했습니다. 저장 결과는 다시 검사합니다.'));
      return;
    }
    var meta = state.preMeta;
    if (!meta) {
      els.metaBox.appendChild(el('p', 'meta-title', '메타데이터 검사 중…'));
      return;
    }
    if (!meta.supported) {
      els.metaBox.appendChild(el('p', 'meta-title', '처리 전 메타데이터 검사'));
      els.metaBox.appendChild(el('p', 'file-note', '이 입력 형식은 사전 메타데이터 검사를 지원하지 않습니다. 저장 결과는 자동으로 다시 검사합니다.'));
      return;
    }

    var hasGps = !!(meta.hasGps || meta.gps);
    if (hasGps) els.metaBox.classList.add('has-gps');
    var title;
    if (hasGps) title = '⚠️ 처리 전 위치정보·EXIF 발견 — 저장하면 모두 제거됩니다';
    else if (meta.hasPrivacyMetadata || meta.exif) title = '처리 전 메타데이터 — 저장하면 모두 제거됩니다';
    else title = '처리 전 메타데이터 검사 결과 — 위치정보·EXIF 없음';
    els.metaBox.appendChild(el('p', 'meta-title', title));

    var dl = el('dl', 'meta-list');
    var rowsAdded = 0;
    var exif = meta.exif;

    if (meta.gps) {
      var gps = meta.gps;
      var coord = gps.latitude.toFixed(6) + ', ' + gps.longitude.toFixed(6) + ' (' + (gps.latitudeRef || '') + '/' + (gps.longitudeRef || '') + ')';
      addMetaRow(dl, 'GPS 위치', coord, 'gps-coord');
      rowsAdded++;
      if (gps.latitudeDms || gps.longitudeDms) {
        addMetaRow(dl, '도분초', joinParts([gps.latitudeDms, gps.longitudeDms]));
        rowsAdded++;
      }
      if (Number.isFinite(gps.altitude)) {
        addMetaRow(dl, '고도', gps.altitude.toFixed(1) + ' m');
        rowsAdded++;
      }
    }

    if (exif) {
      var camera = joinParts([exif.make, exif.model]);
      if (camera) { addMetaRow(dl, '카메라', truncate(camera, 120)); rowsAdded++; }
      if (exif.dateTime) {
        var dateText = C.formatExifDate(exif.dateTime) + (exif.offsetTimeOriginal ? ' (' + exif.offsetTimeOriginal + ')' : '');
        addMetaRow(dl, '촬영 일시', truncate(dateText, 80));
        rowsAdded++;
      }
      if (exif.orientation) {
        var orient = exif.orientationLabel + (Number(exif.orientation) !== 1 ? ' (Orientation ' + exif.orientation + ')' : '');
        addMetaRow(dl, '방향', orient);
        rowsAdded++;
      }
      var shot = joinParts([
        exif.exposureText,
        exif.fNumberText,
        exif.iso ? 'ISO ' + exif.iso : '',
        exif.focalLengthText
      ]);
      if (shot) { addMetaRow(dl, '촬영 정보', truncate(shot, 120)); rowsAdded++; }
      if (exif.lensModel) { addMetaRow(dl, '렌즈', truncate(exif.lensModel, 100)); rowsAdded++; }
      if (exif.software) { addMetaRow(dl, '소프트웨어', truncate(exif.software, 100)); rowsAdded++; }
    } else if (meta.hasExif) {
      addMetaRow(dl, 'EXIF', 'EXIF 세그먼트가 있지만 세부 정보를 읽지 못했습니다.');
      rowsAdded++;
    }

    if (meta.xmp) { addMetaRow(dl, 'XMP', 'XMP 메타데이터 있음'); rowsAdded++; }
    if (meta.iptc) { addMetaRow(dl, 'IPTC', 'IPTC 메타데이터 있음'); rowsAdded++; }
    if (meta.hasText) {
      var keywords = meta.textChunks.slice(0, 4).map(function (c) { return c.type + ' "' + truncate(c.keyword, 40) + '"'; }).join(', ');
      var extra = meta.textChunks.length > 4 ? ' 외 ' + (meta.textChunks.length - 4) + '개' : '';
      addMetaRow(dl, 'PNG 텍스트', truncate(keywords + extra, 180));
      rowsAdded++;
    }
    if (meta.comments) { addMetaRow(dl, 'JPEG 주석', meta.comments + '개'); rowsAdded++; }
    if (meta.icc) { addMetaRow(dl, '색상 프로파일', 'ICC 프로파일 포함'); rowsAdded++; }

    if (!rowsAdded) {
      addMetaRow(dl, '결과', 'EXIF · GPS · XMP · IPTC 메타데이터 없음');
    }
    els.metaBox.appendChild(dl);
  }

  function renderFileInfo() {
    els.fileName.textContent = joinParts([
      state.fileName || '사진',
      state.width + ' × ' + state.height + 'px',
      C.mimeLabel(state.mime),
      C.formatBytes(state.size)
    ]);
  }

  function describeLeftoverMeta(meta) {
    var parts = [];
    if (meta.hasGps || meta.gps) parts.push('GPS 위치정보');
    if (meta.hasExif) parts.push('EXIF');
    if (meta.xmp) parts.push('XMP');
    if (meta.iptc) parts.push('IPTC');
    if (meta.hasText) parts.push('텍스트 청크 ' + meta.textChunks.length + '개');
    if (meta.comments) parts.push('주석 ' + meta.comments + '개');
    if (meta.icc) parts.push('ICC 색상 프로파일');
    if (!parts.length) parts.push('기타 메타데이터');
    return parts.join(', ');
  }

  function renderResult(res) {
    if (!res) {
      els.resultStats.textContent = '아직 저장하지 않았습니다.';
      els.resultNote.hidden = true;
      els.resultNote.textContent = '';
      els.resultVerify.className = 'verify-line is-pending';
      markResultStale();
      return;
    }
    var savings = C.computeSavingsPercent(state.size, res.size);
    var savingText = savings >= 0
      ? savings.toFixed(1) + '% 절감'
      : Math.abs(savings).toFixed(1) + '% 증가';
    els.resultStats.textContent = res.width + ' × ' + res.height + 'px · ' + C.mimeLabel(res.mime) + ' · ' + C.formatBytes(res.size)
      + ' — 원본 ' + C.formatBytes(state.size) + ' (' + savingText + ') · 가린 영역 ' + res.regionCount + '개';

    if (res.cleaned) {
      els.resultVerify.className = 'verify-line';
      els.resultVerify.textContent = '✅ 저장 결과 메타데이터 없음 — EXIF · GPS · XMP · IPTC 없음';
      setDataset('maskResult', 'clean');
    } else {
      els.resultVerify.className = 'verify-line is-fail';
      els.resultVerify.textContent = '⚠️ 저장 결과에 메타데이터가 남았습니다: ' + describeLeftoverMeta(res.afterMeta);
      setDataset('maskResult', 'fail');
    }

    var noteText = '저장 파일명: ' + res.name;
    if (!res.regionCount) noteText += ' · 가린 영역 없음 (EXIF만 제거)';
    if (res.note) noteText += ' · ' + res.note;
    els.resultNote.textContent = noteText;
    els.resultNote.hidden = false;
  }

  /* ------------------------------------------------------------------ */
  /* 저장                                                                 */
  /* ------------------------------------------------------------------ */

  async function buildResult() {
    var targetMime = C.pickOutputMime(state.mime, state.output.format, state.webpSupported);
    var w = state.width;
    var h = state.height;

    var base = document.createElement('canvas');
    base.width = w;
    base.height = h;
    var bctx = base.getContext('2d');
    if (!bctx) throw new Error('Canvas를 사용할 수 없어 저장하지 못했습니다.');
    bctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in bctx) bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(state.img, 0, 0, w, h);

    var out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    var ctx = out.getContext('2d');
    if (!ctx) throw new Error('Canvas를 사용할 수 없어 저장하지 못했습니다.');
    if (targetMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(base, 0, 0);
    paintRegions(ctx, base, w, h, state.regions, 1);

    var quality = targetMime === 'image/png' ? undefined : state.output.quality / 100;
    var blob = await canvasToBlob(out, targetMime, quality);
    var actualMime = C.normalizeMime(blob.type) || targetMime;
    var fallbackNote = '';
    if (targetMime === 'image/webp' && actualMime !== 'image/webp') {
      actualMime = C.normalizeMime(blob.type) || 'image/png';
      fallbackNote = 'WebP 인코딩을 지원하지 않아 ' + C.mimeLabel(actualMime) + '로 저장했습니다.';
    }

    var bytes = new Uint8Array(await blob.arrayBuffer());
    var afterMeta = C.inspectImageMetadata(bytes);
    var cleaned = afterMeta.supported && !afterMeta.hasPrivacyMetadata;
    var name = C.buildOutputFilename(state.fileName, actualMime, '-masked');

    return {
      blob: blob,
      url: URL.createObjectURL(blob),
      name: name,
      size: blob.size,
      width: w,
      height: h,
      mime: actualMime,
      afterMeta: afterMeta,
      cleaned: cleaned,
      note: fallbackNote,
      regionCount: state.regions.length
    };
  }

  function triggerDownload(url, filename) {
    var a = document.createElement('a');
    a.href = url;
    a.download = C.sanitizeFilename(filename || 'masked', 'masked');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handleDownload() {
    if (!state.img || state.saving) return;
    state.saving = true;
    setDataset('maskSaving', 'true');
    syncControls();
    try {
      var res = await buildResult();
      if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
      state.result = res;
      state.resultStale = false;
      renderResult(res);
      triggerDownload(res.url, res.name);
    } catch (err) {
      showAlert(['저장하지 못했습니다: ' + ((err && err.message) ? err.message : '알 수 없는 오류')]);
    } finally {
      state.saving = false;
      setDataset('maskSaving', 'false');
      syncControls();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 파일 열기 · 닫기                                                     */
  /* ------------------------------------------------------------------ */

  function disposeCurrent() {
    if (state.result && state.result.url) {
      URL.revokeObjectURL(state.result.url);
    }
    if (state.img && state.closeImage) {
      try { state.closeImage(); } catch (e) {}
    }
    state.result = null;
    state.img = null;
    state.closeImage = null;
    state.baseCanvas = null;
  }

  function resetToDropzone() {
    disposeCurrent();
    state.file = null;
    state.fileName = '';
    state.size = 0;
    state.mime = '';
    state.width = 0;
    state.height = 0;
    state.regions = [];
    state.nextId = 1;
    state.selectedId = null;
    state.undoStack = [];
    state.editUndoPushed = false;
    state.preMeta = null;
    state.preMetaFailed = false;
    state.activePointer = null;
    state.draft = null;
    state.dragging = false;
    state.previewW = 0;
    state.previewH = 0;
    state.previewScale = 1;
    els.canvas.width = 1;
    els.canvas.height = 1;
    els.overlay.width = 1;
    els.overlay.height = 1;
    els.workspace.hidden = true;
    els.dropzone.hidden = false;
    setDataset('maskReady', 'false');
    setDataset('maskRegions', '0');
    setDataset('maskResult', '');
    syncControls();
  }

  async function loadFile(file) {
    if (!file || state.loading) return;
    var v = C.validateImageFile({ name: file.name, type: file.type, size: file.size });
    if (!v.ok) {
      showAlert([safeDisplayName(file.name) + ': ' + v.message]);
      return;
    }
    if (MASK_MIMES.indexOf(v.mime) === -1) {
      showAlert([safeDisplayName(file.name) + ': 이 페이지는 JPG · PNG · WebP 사진만 열 수 있습니다. 다른 형식은 압축·변환기에서 JPG나 PNG로 바꾼 뒤 이용하세요.']);
      return;
    }

    state.loading = true;
    setDataset('maskReady', 'false');
    try {
      var decoded = await decodeImage(file);
      var preMeta = null;
      var preMetaFailed = false;
      try {
        var buf = await file.arrayBuffer();
        preMeta = C.inspectImageMetadata(new Uint8Array(buf));
      } catch (e) {
        preMetaFailed = true;
      }

      disposeCurrent();
      state.file = file;
      state.fileName = file.name || 'image';
      state.size = file.size;
      state.mime = v.mime;
      state.img = decoded.source;
      state.closeImage = decoded.close;
      state.width = decoded.width;
      state.height = decoded.height;
      state.preMeta = preMeta;
      state.preMetaFailed = preMetaFailed;
      state.regions = [];
      state.nextId = 1;
      state.selectedId = null;
      state.undoStack = [];
      state.editUndoPushed = false;
      state.result = null;
      state.activePointer = null;
      state.draft = null;
      state.dragging = false;

      var minDim = Math.min(state.width, state.height);
      state.settings = {
        mode: 'mosaic',
        mosaic: clamp(Math.round(minDim / 60), 6, 120),
        blur: clamp(Math.round(minDim / 100), 4, 80),
        color: '#000000'
      };

      showAlert([]);
      els.dropzone.hidden = true;
      els.workspace.hidden = false;
      setDataset('maskRegions', '0');
      setDataset('maskResult', '');

      preparePreview();
      renderFileInfo();
      renderBadges();
      renderMetaBox();
      renderRegionList();
      renderResult(null);
      syncControls();
      drawOverlay();
      setDataset('maskReady', 'true');

      if (window.innerWidth < 960 && els.editorPanel && els.editorPanel.scrollIntoView) {
        try { els.editorPanel.scrollIntoView({ block: 'start' }); } catch (e) {}
      }
    } catch (err) {
      showAlert(['이미지를 열지 못했습니다: ' + ((err && err.message) ? err.message : '지원하지 않는 형식이거나 손상된 파일일 수 있습니다.')]);
      setDataset('maskReady', state.img ? 'true' : 'false');
    } finally {
      state.loading = false;
      syncControls();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 이벤트 연결                                                          */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    // 업로드 영역
    els.dropzone.addEventListener('click', function (e) {
      if (e.target === els.pickBtn || (e.target && e.target.closest && e.target.closest('#pick-btn'))) return;
      els.fileInput.click();
    });
    els.dropzone.addEventListener('keydown', function (e) {
      if (e.target !== els.dropzone) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        els.fileInput.click();
      }
    });
    els.pickBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      els.fileInput.click();
    });
    els.changeImageBtn.addEventListener('click', function () { els.fileInput.click(); });
    els.fileInput.addEventListener('change', function () {
      var files = els.fileInput.files;
      if (files && files.length) loadFile(files[0]);
      els.fileInput.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (evName) {
      els.dropzone.addEventListener(evName, function (e) {
        e.preventDefault();
        els.dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (evName) {
      els.dropzone.addEventListener(evName, function (e) {
        e.preventDefault();
        els.dropzone.classList.remove('is-dragover');
      });
    });
    els.dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      els.dropzone.classList.remove('is-dragover');
      var dt = e.dataTransfer;
      if (dt && dt.files && dt.files.length) loadFile(dt.files[0]);
    });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      if (e.target && els.dropzone.contains(e.target)) return;
      if (els.workspace.hidden) return;
      var dt = e.dataTransfer;
      if (dt && dt.files && dt.files.length) loadFile(dt.files[0]);
    });

    // 가리기 방식
    els.modeButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setMode(btn.getAttribute('data-mode'));
      });
    });

    els.mosaicSize.addEventListener('input', function () {
      var v = clamp(parseInt(els.mosaicSize.value, 10) || 2, 2, 120);
      state.settings.mosaic = v;
      els.mosaicValue.textContent = v + 'px';
      var r = activeRegion();
      if (r) {
        invokeUndoForSelection();
        r.block = v;
      }
      afterSettingChange();
    });
    els.mosaicSize.addEventListener('change', function () {
      state.editUndoPushed = false;
      syncControls();
    });

    els.blurStrength.addEventListener('input', function () {
      var v = clamp(parseInt(els.blurStrength.value, 10) || 1, 1, 120);
      state.settings.blur = v;
      els.blurValue.textContent = v + 'px';
      var r = activeRegion();
      if (r) {
        invokeUndoForSelection();
        r.radius = v;
      }
      afterSettingChange();
    });
    els.blurStrength.addEventListener('change', function () {
      state.editUndoPushed = false;
      syncControls();
    });

    els.swatches.forEach(function (sw) {
      sw.addEventListener('click', function () {
        setColor(sw.getAttribute('data-color'), false);
      });
    });
    els.solidColor.addEventListener('input', function () {
      setColor(els.solidColor.value, true);
    });
    els.solidColor.addEventListener('change', function () {
      state.editUndoPushed = false;
      syncControls();
    });

    // 저장 설정
    els.format.addEventListener('change', function () {
      state.output.format = els.format.value;
      syncControls();
      markResultStale();
    });
    els.quality.addEventListener('input', function () {
      var q = parseInt(els.quality.value, 10);
      if (!Number.isFinite(q)) q = 92;
      state.output.quality = clamp(q, 10, 100);
      els.qualityValue.textContent = state.output.quality + '%';
      markResultStale();
    });

    // 동작 버튼
    els.undoBtn.addEventListener('click', undo);
    els.deleteBtn.addEventListener('click', deleteSelected);
    els.clearBtn.addEventListener('click', clearRegions);
    els.downloadBtn.addEventListener('click', handleDownload);

    // 캔버스 포인터
    els.overlay.addEventListener('pointerdown', onPointerDown);
    els.overlay.addEventListener('pointermove', onPointerMove);
    els.overlay.addEventListener('pointerup', onPointerUp);
    els.overlay.addEventListener('pointercancel', onPointerCancel);

    // 키보드 단축키
    document.addEventListener('keydown', function (e) {
      var t = e.target;
      var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || !!(t && t.isContentEditable);
      if (typing) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedId != null) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'Escape' && state.selectedId != null) {
        selectRegion(null);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
        if (state.undoStack.length) {
          e.preventDefault();
          undo();
        }
      }
    });
  }

  function init() {
    state.webpSupported = detectWebpSupport();
    state.supportsFilter = detectFilterSupport();
    setDataset('maskReady', 'false');
    setDataset('maskRegions', '0');
    setDataset('maskResult', '');
    setDataset('maskSaving', 'false');
    bindEvents();
    syncControls();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
