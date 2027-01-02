/*
 * modudot 이미지 툴 — 이미지 자르기·회전·반전 화면 동작 (crop.html)
 * ------------------------------------------------------------------
 *  · 이미지 열기(드래그 앤 드롭·파일 선택) · EXIF/GPS 사전 검사
 *  · 캔버스 에디터: 드래그로 자르기 영역 지정 · 이동 · 모서리 크기 조절
 *  · 비율 프리셋(자유 · 1:1 · 4:3 · 16:9 · 3:4) · 90° 회전 · 좌우/상하 반전
 *  · Canvas 재인코딩으로 EXIF·GPS·XMP·IPTC 제거 후 결과 파일 재검사
 *  · PNG · JPG · WebP 저장 + 화질 조절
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

  var CROP_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
  var MAX_PREVIEW_DIM = 1600;
  var MIN_CROP_PX = 16;
  var HANDLE_HIT_PX = 20;
  var MAX_RESULT_PREVIEW = 460;
  var RATIOS = {
    'free': null,
    '1:1': [1, 1],
    '4:3': [4, 3],
    '16:9': [16, 9],
    '3:4': [3, 4]
  };

  var els = {
    dropzone: $('dropzone'),
    pickBtn: $('pick-btn'),
    fileInput: $('crop-file-input'),
    alert: $('alert'),
    webpWarning: $('webp-warning'),
    workspace: $('crop-workspace'),
    editorPanel: document.querySelector('.crop-editor'),
    fileName: $('editor-file-name'),
    changeImageBtn: $('change-image-btn'),
    resetBtn: $('crop-reset'),
    badges: $('crop-badges'),
    ratioButtons: Array.prototype.slice.call(document.querySelectorAll('.ratio-btn')),
    rotateLeftBtn: $('crop-rotate-left'),
    rotateRightBtn: $('crop-rotate-right'),
    flipHBtn: $('crop-flip-h'),
    flipVBtn: $('crop-flip-v'),
    stage: $('crop-stage'),
    canvas: $('crop-canvas'),
    overlay: $('crop-overlay'),
    dims: $('crop-dims'),
    resultCanvas: $('crop-result-canvas'),
    resultStats: $('crop-result-stats'),
    resultVerify: $('crop-result-verify'),
    resultNote: $('crop-result-note'),
    format: $('crop-format'),
    quality: $('crop-quality'),
    qualityValue: $('crop-quality-value'),
    qualityHint: $('crop-quality-hint'),
    qualityGroup: $('crop-quality-group'),
    downloadBtn: $('crop-download-btn')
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
    rotation: 0,
    flipH: false,
    flipV: false,
    ratio: 'free',
    crop: null,
    previewScale: 1,
    previewW: 0,
    previewH: 0,
    preMeta: null,
    preMetaFailed: false,
    output: { format: 'png', quality: 92 },
    result: null,
    resultStale: false,
    activePointer: null,
    drag: null,
    webpSupported: true
  };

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

  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function setDataset(key, value) {
    document.documentElement.dataset[key] = String(value);
  }

  function safeDisplayName(name) {
    return C.sanitizeFilename(name || '사진', '사진');
  }

  function showAlert(lines) {
    clearChildren(els.alert);
    if (!lines || !lines.length) {
      els.alert.hidden = true;
      return;
    }
    lines.forEach(function (msg) {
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

  /* ------------------------------------------------------------------ */
  /* 이미지 디코딩 · 인코딩 · 다운로드                                    */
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

  function triggerDownload(url, filename) {
    var a = document.createElement('a');
    a.href = url;
    a.download = C.sanitizeFilename(filename || 'cropped', 'cropped');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ------------------------------------------------------------------ */
  /* 방향(회전·반전) 계산                                                 */
  /* ------------------------------------------------------------------ */

  function orientedWidth() {
    return (state.rotation % 180 === 90) ? state.height : state.width;
  }

  function orientedHeight() {
    return (state.rotation % 180 === 90) ? state.width : state.height;
  }

  // 회전·반전을 적용한 이미지를 (ox, oy)에서 scale 배율로 그린다.
  // 캔버스 좌표 = 방향이 적용된(oriented) 좌표 * scale + (ox, oy)
  function paintOriented(ctx, scale, ox, oy) {
    var oW = orientedWidth();
    var oH = orientedHeight();
    ctx.save();
    ctx.translate(ox + oW * scale / 2, oy + oH * scale / 2);
    ctx.rotate(state.rotation * Math.PI / 180);
    ctx.scale((state.flipH ? -1 : 1) * scale, (state.flipV ? -1 : 1) * scale);
    ctx.drawImage(state.img, -state.width / 2, -state.height / 2, state.width, state.height);
    ctx.restore();
  }

  function ratioValue() {
    var r = RATIOS[state.ratio];
    if (!r) return null;
    return r[0] / r[1];
  }

  function fullCrop() {
    return { x: 0, y: 0, w: orientedWidth(), h: orientedHeight() };
  }

  function isFullCrop() {
    if (!state.crop) return true;
    var oW = orientedWidth();
    var oH = orientedHeight();
    return state.crop.x <= 0.5 && state.crop.y <= 0.5 && state.crop.w >= oW - 1 && state.crop.h >= oH - 1;
  }

  function centeredRatioCrop(ratio) {
    var oW = orientedWidth();
    var oH = orientedHeight();
    var w, h;
    if (oW / oH > ratio) {
      h = oH;
      w = h * ratio;
    } else {
      w = oW;
      h = w / ratio;
    }
    w = Math.max(MIN_CROP_PX, Math.min(oW, w));
    h = Math.max(MIN_CROP_PX, Math.min(oH, h));
    return { x: (oW - w) / 2, y: (oH - h) / 2, w: w, h: h };
  }

  function clampCrop(rect) {
    var oW = orientedWidth();
    var oH = orientedHeight();
    var w = clamp(rect.w, MIN_CROP_PX, oW);
    var h = clamp(rect.h, MIN_CROP_PX, oH);
    var r = ratioValue();
    if (r) {
      if (w / h > r) w = h * r; else h = w / r;
      w = clamp(w, MIN_CROP_PX, oW);
      h = clamp(h, MIN_CROP_PX, oH);
      if (w / h > r) w = h * r; else h = w / r;
    }
    var x = clamp(rect.x, 0, Math.max(0, oW - w));
    var y = clamp(rect.y, 0, Math.max(0, oH - h));
    return { x: x, y: y, w: w, h: h };
  }

  function setRatio(ratio) {
    if (!(ratio in RATIOS)) return;
    state.ratio = ratio;
    var r = ratioValue();
    if (r) {
      state.crop = centeredRatioCrop(r);
      state.crop = clampCrop(state.crop);
      afterGeometryChange();
    } else {
      syncRatioButtons();
    }
  }

  function rotateImage(dir) {
    if (!state.img) return;
    if (dir !== 1 && dir !== -1) return;
    var oW = orientedWidth();
    var oH = orientedHeight();
    var c = state.crop || fullCrop();
    var next;
    if (dir === 1) {
      // 시계 방향 90°: (x, y) → (oH - y, x)
      next = { x: oH - (c.y + c.h), y: c.x, w: c.h, h: c.w };
      state.rotation = (state.rotation + 90) % 360;
    } else {
      // 반시계 방향 90°: (x, y) → (y, oW - x)
      next = { x: c.y, y: oW - (c.x + c.w), w: c.h, h: c.w };
      state.rotation = (state.rotation + 270) % 360;
    }
    state.crop = next;
    preparePreview();
    markResultStale();
  }

  function flipImage(axis) {
    if (!state.img) return;
    var oW = orientedWidth();
    var oH = orientedHeight();
    var c = state.crop || fullCrop();
    if (axis === 'h') {
      state.flipH = !state.flipH;
      state.crop = { x: oW - (c.x + c.w), y: c.y, w: c.w, h: c.h };
    } else {
      state.flipV = !state.flipV;
      state.crop = { x: c.x, y: oH - (c.y + c.h), w: c.w, h: c.h };
    }
    preparePreview();
    markResultStale();
  }

  function resetImage() {
    if (!state.img) return;
    state.rotation = 0;
    state.flipH = false;
    state.flipV = false;
    state.ratio = 'free';
    state.crop = fullCrop();
    preparePreview();
    markResultStale();
  }

  /* ------------------------------------------------------------------ */
  /* 미리보기 · 오버레이                                                  */
  /* ------------------------------------------------------------------ */

  function preparePreview() {
    var oW = orientedWidth();
    var oH = orientedHeight();
    var scale = Math.min(1, MAX_PREVIEW_DIM / Math.max(oW, oH));
    state.previewScale = scale;
    state.previewW = Math.max(1, Math.round(oW * scale));
    state.previewH = Math.max(1, Math.round(oH * scale));

    els.canvas.width = state.previewW;
    els.canvas.height = state.previewH;
    els.overlay.width = state.previewW;
    els.overlay.height = state.previewH;

    renderPreview();
    drawOverlay();
    updateGeometryText();
    updateResultPreview();
    syncRatioButtons();
    syncFlipButtons();
    syncControls();
  }

  function syncFlipButtons() {
    [els.flipHBtn, els.flipVBtn].forEach(function (btn) {
      if (!btn) return;
      var on = btn === els.flipHBtn ? state.flipH : state.flipV;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function renderPreview() {
    if (!state.img) return;
    var ctx = els.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, state.previewW, state.previewH);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    paintOriented(ctx, state.previewScale, 0, 0);
  }

  function cropPreviewRect() {
    var s = state.previewScale;
    var c = state.crop || fullCrop();
    return { x: c.x * s, y: c.y * s, w: c.w * s, h: c.h * s };
  }

  function drawOverlay() {
    if (!state.img) return;
    var ctx = els.overlay.getContext('2d');
    if (!ctx) return;
    var w = state.previewW;
    var h = state.previewH;
    var cp = cropPreviewRect();
    var u = Math.max(1, w / 640);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 자르기 영역 바깥 어둡게
    ctx.fillStyle = 'rgba(11, 37, 69, 0.55)';
    ctx.fillRect(0, 0, w, h);
    ctx.clearRect(cp.x, cp.y, cp.w, cp.h);

    // 3분할 격자
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = Math.max(1, 1 * u);
    ctx.beginPath();
    for (var i = 1; i <= 2; i++) {
      var gx = cp.x + cp.w * i / 3;
      var gy = cp.y + cp.h * i / 3;
      ctx.moveTo(gx, cp.y);
      ctx.lineTo(gx, cp.y + cp.h);
      ctx.moveTo(cp.x, gy);
      ctx.lineTo(cp.x + cp.w, gy);
    }
    ctx.stroke();
    ctx.restore();

    // 테두리
    ctx.save();
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2 * u;
    ctx.strokeRect(cp.x + 1 * u, cp.y + 1 * u, Math.max(0, cp.w - 2 * u), Math.max(0, cp.h - 2 * u));

    // 모서리 손잡이
    var hs = 9 * u;
    var pts = [
      [cp.x, cp.y], [cp.x + cp.w, cp.y],
      [cp.x, cp.y + cp.h], [cp.x + cp.w, cp.y + cp.h]
    ];
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2 * u;
    pts.forEach(function (p) {
      var hx = clamp(p[0] - hs / 2, 0, w - hs);
      var hy = clamp(p[1] - hs / 2, 0, h - hs);
      ctx.fillRect(hx, hy, hs, hs);
      ctx.strokeRect(hx, hy, hs, hs);
    });
    ctx.restore();
  }

  function updateGeometryText() {
    var oW = orientedWidth();
    var oH = orientedHeight();
    var c = state.crop || fullCrop();
    var cw = Math.max(1, Math.round(c.w));
    var ch = Math.max(1, Math.round(c.h));
    els.dims.textContent = '자르기 영역 ' + cw + ' × ' + ch + 'px · 원본 ' + oW + ' × ' + oH + 'px'
      + ' · 비율 ' + (state.ratio === 'free' ? '자유' : state.ratio);
    setDataset('cropResult', cw + 'x' + ch);
  }

  function updateResultPreview() {
    if (!state.img) return;
    var c = state.crop || fullCrop();
    var cw = Math.max(1, Math.round(c.w));
    var ch = Math.max(1, Math.round(c.h));
    var ps = Math.min(1, MAX_RESULT_PREVIEW / Math.max(cw, ch));
    var rw = Math.max(1, Math.round(cw * ps));
    var rh = Math.max(1, Math.round(ch * ps));
    els.resultCanvas.width = rw;
    els.resultCanvas.height = rh;
    var ctx = els.resultCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, rw, rh);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    paintOriented(ctx, ps, -c.x * ps, -c.y * ps);
  }

  function afterGeometryChange() {
    drawOverlay();
    updateGeometryText();
    updateResultPreview();
    syncRatioButtons();
    markResultStale();
  }

  function markResultStale() {
    if (state.result) {
      state.resultStale = true;
      els.resultVerify.className = 'verify-line is-pending';
      els.resultVerify.textContent = '자르기 영역이나 설정이 바뀌었습니다 — 다시 저장하면 새 결과를 만들고 메타데이터를 재검증합니다.';
      setDataset('cropResultState', 'stale');
      return;
    }
    els.resultVerify.className = 'verify-line is-pending';
    els.resultVerify.textContent = '저장 버튼을 누르면 잘라낸 결과를 만들고 EXIF·GPS·XMP·IPTC가 제거됐는지 다시 검사합니다.';
    setDataset('cropResultState', 'pending');
  }

  /* ------------------------------------------------------------------ */
  /* 포인터로 자르기 영역 조절                                            */
  /* ------------------------------------------------------------------ */

  function clientToPreview(e) {
    var rect = els.overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: clamp((e.clientX - rect.left) / rect.width * state.previewW, 0, state.previewW),
      y: clamp((e.clientY - rect.top) / rect.height * state.previewH, 0, state.previewH)
    };
  }

  function previewToBase(pt) {
    return { x: pt.x / state.previewScale, y: pt.y / state.previewScale };
  }

  function hitHandle(pt) {
    var cp = cropPreviewRect();
    var cands = [
      { name: 'nw', x: cp.x, y: cp.y },
      { name: 'ne', x: cp.x + cp.w, y: cp.y },
      { name: 'sw', x: cp.x, y: cp.y + cp.h },
      { name: 'se', x: cp.x + cp.w, y: cp.y + cp.h }
    ];
    var best = null;
    var bestDist = HANDLE_HIT_PX;
    cands.forEach(function (h) {
      var d = Math.sqrt((h.x - pt.x) * (h.x - pt.x) + (h.y - pt.y) * (h.y - pt.y));
      if (d <= bestDist) {
        bestDist = d;
        best = h.name;
      }
    });
    return best;
  }

  function insideCrop(pt) {
    var cp = cropPreviewRect();
    return pt.x >= cp.x && pt.x <= cp.x + cp.w && pt.y >= cp.y && pt.y <= cp.y + cp.h;
  }

  function rectFromTwoPoints(a, b) {
    var r = ratioValue();
    var oW = orientedWidth();
    var oH = orientedHeight();
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var w = Math.abs(dx);
    var h = Math.abs(dy);
    if (r) {
      if (w / Math.max(h, 1) > r) h = w / r; else w = h * r;
    }
    var maxW = dx >= 0 ? oW - a.x : a.x;
    var maxH = dy >= 0 ? oH - a.y : a.y;
    if (r) {
      if (w > maxW) { w = maxW; h = w / r; }
      if (h > maxH) { h = maxH; w = h * r; }
    } else {
      w = Math.min(w, maxW);
      h = Math.min(h, maxH);
    }
    w = Math.max(Math.min(w, oW), 1);
    h = Math.max(Math.min(h, oH), 1);
    var x = dx >= 0 ? a.x : a.x - w;
    var y = dy >= 0 ? a.y : a.y - h;
    return { x: clamp(x, 0, Math.max(0, oW - w)), y: clamp(y, 0, Math.max(0, oH - h)), w: w, h: h };
  }

  function rectFromAnchor(anchor, pt, corner) {
    var oW = orientedWidth();
    var oH = orientedHeight();
    var r = ratioValue();
    var left, top, right, bottom;
    if (corner === 'se') {
      left = anchor.x; top = anchor.y;
      right = clamp(Math.max(pt.x, anchor.x + MIN_CROP_PX), anchor.x + MIN_CROP_PX, oW);
      bottom = clamp(Math.max(pt.y, anchor.y + MIN_CROP_PX), anchor.y + MIN_CROP_PX, oH);
      var w = right - left, h = bottom - top;
      if (r) {
        if (w / h > r) w = h * r; else h = w / r;
        w = Math.min(w, oW - left); h = Math.min(h, oH - top);
        if (w / h > r) w = h * r; else h = w / r;
        right = left + w; bottom = top + h;
      }
    } else if (corner === 'nw') {
      right = anchor.x; bottom = anchor.y;
      left = clamp(Math.min(pt.x, anchor.x - MIN_CROP_PX), 0, anchor.x - MIN_CROP_PX);
      top = clamp(Math.min(pt.y, anchor.y - MIN_CROP_PX), 0, anchor.y - MIN_CROP_PX);
      var w2 = right - left, h2 = bottom - top;
      if (r) {
        if (w2 / h2 > r) w2 = h2 * r; else h2 = w2 / r;
        w2 = Math.min(w2, right); h2 = Math.min(h2, bottom);
        if (w2 / h2 > r) w2 = h2 * r; else h2 = w2 / r;
        left = right - w2; top = bottom - h2;
      }
    } else if (corner === 'ne') {
      left = anchor.x; bottom = anchor.y;
      right = clamp(Math.max(pt.x, anchor.x + MIN_CROP_PX), anchor.x + MIN_CROP_PX, oW);
      top = clamp(Math.min(pt.y, anchor.y - MIN_CROP_PX), 0, anchor.y - MIN_CROP_PX);
      var w3 = right - left, h3 = bottom - top;
      if (r) {
        if (w3 / h3 > r) w3 = h3 * r; else h3 = w3 / r;
        w3 = Math.min(w3, oW - left); h3 = Math.min(h3, bottom);
        if (w3 / h3 > r) w3 = h3 * r; else h3 = w3 / r;
        right = left + w3; top = bottom - h3;
      }
    } else { // sw
      right = anchor.x; top = anchor.y;
      left = clamp(Math.min(pt.x, anchor.x - MIN_CROP_PX), 0, anchor.x - MIN_CROP_PX);
      bottom = clamp(Math.max(pt.y, anchor.y + MIN_CROP_PX), anchor.y + MIN_CROP_PX, oH);
      var w4 = right - left, h4 = bottom - top;
      if (r) {
        if (w4 / h4 > r) w4 = h4 * r; else h4 = w4 / r;
        w4 = Math.min(w4, right); h4 = Math.min(h4, oH - top);
        if (w4 / h4 > r) w4 = h4 * r; else h4 = w4 / r;
        left = right - w4; bottom = top + h4;
      }
    }
    return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
  }

  function onPointerDown(e) {
    if (!state.img) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { els.overlay.setPointerCapture(e.pointerId); } catch (err) {}
    var pt = clientToPreview(e);
    var handle = hitHandle(pt);
    var mode;
    if (handle) mode = 'resize';
    else if (insideCrop(pt) && !isFullCrop()) mode = 'move';
    else mode = 'new';
    var base = previewToBase(pt);
    var c = state.crop || fullCrop();
    var anchor = null;
    if (mode === 'resize') {
      anchor = {
        x: (handle === 'nw' || handle === 'sw') ? c.x + c.w : c.x,
        y: (handle === 'nw' || handle === 'ne') ? c.y + c.h : c.y
      };
    }
    state.activePointer = e.pointerId;
    state.drag = {
      mode: mode,
      handle: handle,
      startBase: base,
      startCrop: { x: c.x, y: c.y, w: c.w, h: c.h },
      anchor: anchor,
      moved: false
    };
  }

  function onPointerMove(e) {
    if (state.activePointer !== e.pointerId || !state.drag) return;
    e.preventDefault();
    var pt = clientToPreview(e);
    var base = previewToBase(pt);
    var d = state.drag;
    var prevX = state.crop.x, prevY = state.crop.y, prevW = state.crop.w, prevH = state.crop.h;
    if (d.mode === 'move') {
      var oW = orientedWidth();
      var oH = orientedHeight();
      var nx = clamp(d.startCrop.x + (base.x - d.startBase.x), 0, Math.max(0, oW - d.startCrop.w));
      var ny = clamp(d.startCrop.y + (base.y - d.startBase.y), 0, Math.max(0, oH - d.startCrop.h));
      state.crop = { x: nx, y: ny, w: d.startCrop.w, h: d.startCrop.h };
    } else if (d.mode === 'resize') {
      state.crop = rectFromAnchor(d.anchor, base, d.handle);
    } else {
      state.crop = rectFromTwoPoints(d.startBase, base);
    }
    if (state.crop.x !== prevX || state.crop.y !== prevY || state.crop.w !== prevW || state.crop.h !== prevH) {
      d.moved = true;
    }
    drawOverlay();
    updateGeometryText();
    updateResultPreview();
    syncControls();
  }

  function onPointerUp(e) {
    if (state.activePointer !== e.pointerId) return;
    try { els.overlay.releasePointerCapture(e.pointerId); } catch (err) {}
    var d = state.drag;
    state.activePointer = null;
    state.drag = null;
    if (!d) return;
    if (d.mode === 'new' && state.crop && (state.crop.w < 8 || state.crop.h < 8)) {
      state.crop = d.startCrop;
      afterGeometryChange();
      return;
    }
    if (d.mode === 'new' && d.startCrop && (state.crop.w >= 8 && state.crop.h >= 8)) {
      state.crop = clampCrop(state.crop);
      afterGeometryChange();
      return;
    }
    if (d.moved) {
      state.crop = clampCrop(state.crop);
      afterGeometryChange();
    }
  }

  function onPointerCancel(e) {
    if (state.activePointer !== e.pointerId) return;
    state.activePointer = null;
    state.drag = null;
    drawOverlay();
  }

  /* ------------------------------------------------------------------ */
  /* 결과 만들기 · 저장                                                   */
  /* ------------------------------------------------------------------ */

  function targetMime() {
    if (state.output.format === 'jpg') return 'image/jpeg';
    if (state.output.format === 'webp') return 'image/webp';
    return 'image/png';
  }

  async function buildResult() {
    var c = state.crop || fullCrop();
    var cw = Math.max(1, Math.round(c.w));
    var ch = Math.max(1, Math.round(c.h));
    var out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    var ctx = out.getContext('2d');
    if (!ctx) throw new Error('Canvas를 사용할 수 없어 저장하지 못했습니다.');
    var wantMime = targetMime();
    if (wantMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
    }
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    paintOriented(ctx, 1, -c.x, -c.y);

    var quality = wantMime === 'image/png' ? undefined : state.output.quality / 100;
    var blob = await canvasToBlob(out, wantMime, quality);
    var actualMime = C.normalizeMime(blob.type) || wantMime;
    var fallbackNote = '';
    if (wantMime === 'image/webp' && actualMime !== 'image/webp') {
      actualMime = C.normalizeMime(blob.type) || 'image/png';
      fallbackNote = 'WebP 인코딩을 지원하지 않아 ' + C.mimeLabel(actualMime) + '로 저장했습니다.';
    }
    var bytes = new Uint8Array(await blob.arrayBuffer());
    var afterMeta = C.inspectImageMetadata(bytes);
    var cleaned = afterMeta.supported && !afterMeta.hasPrivacyMetadata;
    var name = C.buildOutputFilename(state.fileName, actualMime, '-crop');

    return {
      blob: blob,
      url: URL.createObjectURL(blob),
      name: name,
      size: blob.size,
      width: cw,
      height: ch,
      mime: actualMime,
      afterMeta: afterMeta,
      cleaned: cleaned,
      note: fallbackNote
    };
  }

  function renderResult(res) {
    clearChildren(els.resultStats);
    if (!res) {
      els.resultStats.textContent = '아직 저장하지 않았습니다.';
      els.resultNote.hidden = true;
      return;
    }
    var saving = C.computeSavingsPercent(state.size, res.size);
    var savingText = saving > 0
      ? '원본보다 ' + Math.round(saving) + '% 작음'
      : (saving < 0 ? '원본보다 ' + Math.round(-saving) + '% 큼' : '원본과 비슷');
    els.resultStats.textContent = res.width + ' × ' + res.height + 'px · ' + C.mimeLabel(res.mime) + ' · ' + C.formatBytes(res.size)
      + ' — 원본 ' + C.formatBytes(state.size) + ' (' + savingText + ')';
    els.resultVerify.className = 'verify-line ' + (res.cleaned ? '' : 'is-warn');
    if (res.cleaned) {
      els.resultVerify.textContent = '✅ 저장 결과에 EXIF · GPS 위치정보 · XMP · IPTC가 없습니다.';
    } else if (!res.afterMeta.supported) {
      els.resultVerify.textContent = '저장은 완료했지만 이 형식은 메타데이터 재검사를 지원하지 않습니다.';
    } else {
      els.resultVerify.textContent = '⚠️ 저장 결과에서 메타데이터 흔적이 발견됐습니다. 다른 형식으로 다시 저장해 보세요.';
    }
    if (res.note) {
      els.resultNote.textContent = res.note;
      els.resultNote.hidden = false;
    } else {
      els.resultNote.hidden = true;
    }
  }

  async function handleDownload() {
    if (!state.img || state.saving) return;
    state.saving = true;
    setDataset('cropSaving', 'true');
    syncControls();
    try {
      var res = await buildResult();
      if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
      state.result = res;
      state.resultStale = false;
      renderResult(res);
      setDataset('cropSaved', res.width + 'x' + res.height + ':' + res.mime);
      triggerDownload(res.url, res.name);
    } catch (err) {
      showAlert(['저장하지 못했습니다: ' + ((err && err.message) ? err.message : '알 수 없는 오류')]);
    } finally {
      state.saving = false;
      setDataset('cropSaving', 'false');
      syncControls();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 파일 열기 · 닫기                                                     */
  /* ------------------------------------------------------------------ */

  function disposeCurrent() {
    if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
    if (state.img && state.closeImage) {
      try { state.closeImage(); } catch (e) {}
    }
    state.result = null;
    state.img = null;
    state.closeImage = null;
  }

  function resetToDropzone() {
    disposeCurrent();
    state.file = null;
    state.fileName = '';
    state.size = 0;
    state.mime = '';
    state.width = 0;
    state.height = 0;
    state.rotation = 0;
    state.flipH = false;
    state.flipV = false;
    state.ratio = 'free';
    state.crop = null;
    state.preMeta = null;
    state.preMetaFailed = false;
    state.activePointer = null;
    state.drag = null;
    els.canvas.width = 1;
    els.canvas.height = 1;
    els.overlay.width = 1;
    els.overlay.height = 1;
    els.workspace.hidden = true;
    els.dropzone.hidden = false;
    setDataset('cropReady', 'false');
    setDataset('cropResult', '');
    syncRatioButtons();
    syncFlipButtons();
    syncControls();
  }

  function renderFileInfo() {
    els.fileName.textContent = safeDisplayName(state.fileName) + ' · ' + state.width + ' × ' + state.height + 'px · '
      + C.mimeLabel(state.mime) + ' · ' + C.formatBytes(state.size);
  }

  function renderBadges() {
    clearChildren(els.badges);
    var list = [];
    list.push({ text: C.mimeLabel(state.mime), cls: 'badge info' });
    list.push({ text: state.width + ' × ' + state.height + 'px', cls: 'badge' });
    var m = state.preMeta;
    if (m && m.supported) {
      if (m.hasGps) list.push({ text: '⚠️ 위치정보 포함', cls: 'badge danger' });
      else if (m.hasPrivacyMetadata) list.push({ text: 'EXIF·메타데이터 있음', cls: 'badge warn' });
      else list.push({ text: '메타데이터 없음', cls: 'badge ok' });
      list.push({ text: '저장 시 EXIF·GPS 자동 제거', cls: 'badge ok' });
    } else {
      list.push({ text: '저장 시 EXIF·GPS 자동 제거', cls: 'badge ok' });
    }
    list.forEach(function (b) {
      els.badges.appendChild(el('span', b.cls, b.text));
    });
  }

  async function loadFile(file) {
    if (!file || state.loading) return;
    var v = C.validateImageFile({ name: file.name, type: file.type, size: file.size });
    if (!v.ok) {
      showAlert([safeDisplayName(file.name) + ': ' + v.message]);
      return;
    }
    if (CROP_MIMES.indexOf(v.mime) === -1) {
      showAlert([safeDisplayName(file.name) + ': 이 페이지는 JPG · PNG · WebP 사진만 열 수 있습니다. 다른 형식은 압축·변환기에서 JPG나 PNG로 바꾼 뒤 이용하세요.']);
      return;
    }

    state.loading = true;
    setDataset('cropReady', 'false');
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
      state.rotation = 0;
      state.flipH = false;
      state.flipV = false;
      state.ratio = 'free';
      state.crop = { x: 0, y: 0, w: decoded.width, h: decoded.height };
      state.preMeta = preMeta;
      state.preMetaFailed = preMetaFailed;
      state.result = null;
      state.resultStale = false;
      state.activePointer = null;
      state.drag = null;

      showAlert([]);
      els.dropzone.hidden = true;
      els.workspace.hidden = false;
      setDataset('cropSaved', '');

      renderFileInfo();
      renderBadges();
      renderResult(null);
      preparePreview();
      markResultStale();
      setDataset('cropReady', 'true');

      if (window.innerWidth < 960 && els.editorPanel && els.editorPanel.scrollIntoView) {
        try { els.editorPanel.scrollIntoView({ block: 'start' }); } catch (e) {}
      }
    } catch (err) {
      showAlert(['이미지를 열지 못했습니다: ' + ((err && err.message) ? err.message : '지원하지 않는 형식이거나 손상된 파일일 수 있습니다.')]);
      setDataset('cropReady', state.img ? 'true' : 'false');
    } finally {
      state.loading = false;
      syncControls();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 컨트롤 동기화                                                        */
  /* ------------------------------------------------------------------ */

  function syncRatioButtons() {
    els.ratioButtons.forEach(function (btn) {
      var r = btn.getAttribute('data-ratio');
      var active = r === state.ratio;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncControls() {
    var hasImage = !!state.img;
    els.downloadBtn.disabled = !hasImage || state.saving;
    els.rotateLeftBtn.disabled = !hasImage;
    els.rotateRightBtn.disabled = !hasImage;
    els.flipHBtn.disabled = !hasImage;
    els.flipVBtn.disabled = !hasImage;
    els.resetBtn.disabled = !hasImage;
    els.ratioButtons.forEach(function (btn) { btn.disabled = !hasImage; });

    var isPng = state.output.format === 'png';
    els.quality.disabled = isPng;
    if (els.qualityGroup) els.qualityGroup.classList.toggle('is-disabled', isPng);
    if (els.qualityHint) {
      els.qualityHint.textContent = isPng
        ? 'PNG는 무손실 저장이라 화질 값이 적용되지 않습니다.'
        : 'JPG · WebP에 적용됩니다. 숫자가 높을수록 원본에 가깝습니다.';
    }
    if (els.webpWarning) els.webpWarning.hidden = state.webpSupported;
  }

  /* ------------------------------------------------------------------ */
  /* 이벤트 연결                                                          */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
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

    els.ratioButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!state.img) return;
        setRatio(btn.getAttribute('data-ratio'));
      });
    });
    els.rotateLeftBtn.addEventListener('click', function () { rotateImage(-1); });
    els.rotateRightBtn.addEventListener('click', function () { rotateImage(1); });
    els.flipHBtn.addEventListener('click', function () { flipImage('h'); });
    els.flipVBtn.addEventListener('click', function () { flipImage('v'); });
    els.resetBtn.addEventListener('click', resetImage);

    els.overlay.addEventListener('pointerdown', onPointerDown);
    els.overlay.addEventListener('pointermove', onPointerMove);
    els.overlay.addEventListener('pointerup', onPointerUp);
    els.overlay.addEventListener('pointercancel', onPointerCancel);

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
    els.downloadBtn.addEventListener('click', handleDownload);

    els.overlay.addEventListener('keydown', function (e) {
      if (!state.img || !state.crop) return;
      var step = e.shiftKey ? 10 : 1;
      var oW = orientedWidth();
      var oH = orientedHeight();
      var c = state.crop;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        state.crop = clampCrop({ x: clamp(c.x - step, 0, oW - c.w), y: c.y, w: c.w, h: c.h });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        state.crop = clampCrop({ x: clamp(c.x + step, 0, oW - c.w), y: c.y, w: c.w, h: c.h });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.crop = clampCrop({ x: c.x, y: clamp(c.y - step, 0, oH - c.h), w: c.w, h: c.h });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.crop = clampCrop({ x: c.x, y: clamp(c.y + step, 0, oH - c.h), w: c.w, h: c.h });
      } else {
        return;
      }
      afterGeometryChange();
    });
  }

  function init() {
    state.webpSupported = detectWebpSupport();
    setDataset('cropReady', 'false');
    setDataset('cropResult', '');
    setDataset('cropResultState', 'pending');
    setDataset('cropSaving', 'false');
    setDataset('cropSaved', '');
    bindEvents();
    syncRatioButtons();
    syncControls();
    renderResult(null);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
