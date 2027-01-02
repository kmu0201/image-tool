/*
 * modudot 이미지 툴 — 이미지 워터마크 화면 동작 (watermark.html)
 * ------------------------------------------------------------------
 *  · 이미지 열기(드래그 앤 드롭·파일 선택) · EXIF/GPS 사전 검사
 *  · 한글·영문 텍스트 워터마크: 글자 크기 · 투명도 · 색상 · 회전 · 위치 9곳
 *  · 바둑판 반복(타일) 패턴 · 가독성 그림자
 *  · Canvas 재인코딩으로 EXIF·GPS·XMP·IPTC 제거 후 결과 파일 재검사
 *  · 원본 유지 · PNG · JPG · WebP 저장 + 화질 조절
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

  var WM_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
  var MAX_PREVIEW_DIM = 1600;
  var MAX_RESULT_PREVIEW = 460;
  var MAX_TILES = 600;
  var COLOR_NAMES = { '#ffffff': '흰색', '#000000': '검정', '#808080': '회색' };
  var POSITION_LABELS = {
    'top-left': '좌상단', 'top-center': '상단 중앙', 'top-right': '우상단',
    'middle-left': '좌측 중앙', 'center': '가운데', 'middle-right': '우측 중앙',
    'bottom-left': '좌하단', 'bottom-center': '하단 중앙', 'bottom-right': '우하단'
  };
  var FONT_STACK = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif';

  var els = {
    dropzone: $('dropzone'),
    pickBtn: $('pick-btn'),
    fileInput: $('wm-file-input'),
    alert: $('alert'),
    webpWarning: $('webp-warning'),
    workspace: $('wm-workspace'),
    editorPanel: document.querySelector('.wm-editor'),
    fileName: $('wm-file-name'),
    changeImageBtn: $('wm-change-image-btn'),
    badges: $('wm-badges'),
    text: $('wm-text'),
    size: $('wm-size'),
    sizeValue: $('wm-size-value'),
    opacity: $('wm-opacity'),
    opacityValue: $('wm-opacity-value'),
    swatches: Array.prototype.slice.call(document.querySelectorAll('.wm-swatch')),
    color: $('wm-color'),
    hex: $('wm-hex'),
    rotate: $('wm-rotate'),
    rotateValue: $('wm-rotate-value'),
    position: $('wm-position'),
    tile: $('wm-tile'),
    shadow: $('wm-shadow'),
    previewHint: $('wm-preview-hint'),
    canvas: $('wm-canvas'),
    resultCanvas: $('wm-result-canvas'),
    resultStats: $('wm-result-stats'),
    resultVerify: $('wm-result-verify'),
    resultNote: $('wm-result-note'),
    format: $('wm-format'),
    quality: $('wm-quality'),
    qualityValue: $('wm-quality-value'),
    qualityGroup: $('wm-quality-group'),
    qualityHint: $('wm-quality-hint'),
    downloadBtn: $('wm-download-btn')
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
    preMeta: null,
    preMetaFailed: false,
    previewW: 0,
    previewH: 0,
    settings: {
      text: '',
      sizePct: 8,
      opacity: 45,
      color: '#ffffff',
      rotate: 0,
      position: 'bottom-right',
      tile: false,
      shadow: true
    },
    output: { format: 'original', quality: 92 },
    result: null,
    resultStale: false,
    webpSupported: true,
    renderQueued: false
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
    a.download = C.sanitizeFilename(filename || 'watermarked', 'watermarked');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ------------------------------------------------------------------ */
  /* 워터마크 렌더링 (미리보기 · 결과 공통, 캔버스 크기에 비례)             */
  /* ------------------------------------------------------------------ */

  function isLightColor(hex) {
    var m = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''));
    if (!m) return true;
    var n = parseInt(m[1], 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150;
  }

  function paintWatermark(ctx, W, H) {
    var s = state.settings;
    var text = String(s.text || '').trim();
    if (!text) return;
    var fontSize = Math.max(6, W * (s.sizePct / 100));
    ctx.save();
    ctx.font = '700 ' + fontSize + 'px ' + FONT_STACK;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = s.color;
    ctx.globalAlpha = clamp(s.opacity / 100, 0.01, 1);
    if (s.shadow) {
      if (isLightColor(s.color)) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      } else {
        ctx.shadowColor = 'rgba(255, 255, 255, 0.6)';
      }
      ctx.shadowBlur = fontSize * 0.14;
      ctx.shadowOffsetY = fontSize * 0.04;
    }

    var rad = s.rotate * Math.PI / 180;
    var absCos = Math.abs(Math.cos(rad));
    var absSin = Math.abs(Math.sin(rad));
    var tw = ctx.measureText(text).width;
    var th = fontSize * 1.15;

    if (s.tile) {
      var rotW = absCos * tw + absSin * th;
      var rotH = absSin * tw + absCos * th;
      var pad = Math.min(W, H) * 0.035;
      var stepX = Math.max(rotW + fontSize * 1.4 + pad, W * 0.16);
      var stepY = Math.max(rotH + fontSize * 1.4 + pad, H * 0.12);
      var cols = Math.ceil(W / stepX) + 2;
      var rows = Math.ceil(H / stepY) + 2;
      if (cols * rows > MAX_TILES) {
        var grow = Math.sqrt((cols * rows) / MAX_TILES);
        stepX *= grow;
        stepY *= grow;
        cols = Math.ceil(W / stepX) + 2;
        rows = Math.ceil(H / stepY) + 2;
      }
      for (var r = -1; r < rows; r++) {
        var cy = r * stepY + stepY / 2;
        var rowShift = (Math.abs(r) % 2 === 1) ? stepX / 2 : 0;
        for (var c = -1; c < cols; c++) {
          var cx = c * stepX + rowShift + stepX / 2;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(rad);
          ctx.fillText(text, 0, 0);
          ctx.restore();
        }
      }
      ctx.restore();
      return;
    }

    var bw = absCos * tw + absSin * th;
    var bh = absSin * tw + absCos * th;
    var edge = Math.max(4, Math.min(W, H) * 0.04);
    var bx = (W - bw) / 2;
    var by = (H - bh) / 2;
    if (s.position.indexOf('left') !== -1) bx = edge;
    else if (s.position.indexOf('right') !== -1) bx = W - edge - bw;
    if (s.position.indexOf('top') === 0) by = edge;
    else if (s.position.indexOf('bottom') === 0) by = H - edge - bh;

    var centerX = bx + bw / 2;
    var centerY = by + bh / 2;
    ctx.translate(centerX, centerY);
    ctx.rotate(rad);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  function renderPreview() {
    if (!state.img) return;
    var ctx = els.canvas.getContext('2d');
    if (!ctx) return;
    var w = state.previewW;
    var h = state.previewH;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.img, 0, 0, w, h);
    paintWatermark(ctx, w, h);
  }

  function renderResultPreview() {
    if (!state.img) return;
    var W = state.width;
    var H = state.height;
    var ps = Math.min(1, MAX_RESULT_PREVIEW / Math.max(W, H));
    var rw = Math.max(1, Math.round(W * ps));
    var rh = Math.max(1, Math.round(H * ps));
    els.resultCanvas.width = rw;
    els.resultCanvas.height = rh;
    var ctx = els.resultCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, rw, rh);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.img, 0, 0, rw, rh);
    paintWatermark(ctx, rw, rh);
  }

  function scheduleRender() {
    if (state.renderQueued) return;
    state.renderQueued = true;
    var run = function () {
      state.renderQueued = false;
      renderPreview();
      renderResultPreview();
      markResultStale();
      setDataset('wmSettings', state.settings.position + ':' + (state.settings.tile ? 'tile' : 'single')
        + ':' + state.settings.sizePct + ':' + state.settings.opacity + ':' + state.settings.rotate + ':' + state.settings.color);
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
    else window.setTimeout(run, 16);
  }

  function markResultStale() {
    if (state.result) {
      state.resultStale = true;
      els.resultVerify.className = 'verify-line is-pending';
      els.resultVerify.textContent = '워터마크 설정이 바뀌었습니다 — 다시 저장하면 새 결과를 만들고 메타데이터를 재검증합니다.';
      setDataset('wmResultState', 'stale');
      return;
    }
    els.resultVerify.className = 'verify-line is-pending';
    els.resultVerify.textContent = '저장 버튼을 누르면 워터마크를 넣은 결과를 만들고 EXIF·GPS·XMP·IPTC가 제거됐는지 다시 검사합니다.';
    setDataset('wmResultState', 'pending');
  }

  /* ------------------------------------------------------------------ */
  /* 결과 만들기 · 저장                                                   */
  /* ------------------------------------------------------------------ */

  function targetMime() {
    var f = state.output.format;
    if (f === 'jpg') return 'image/jpeg';
    if (f === 'png') return 'image/png';
    if (f === 'webp') return 'image/webp';
    if (state.mime === 'image/jpeg' || state.mime === 'image/png' || state.mime === 'image/webp') return state.mime;
    return 'image/png';
  }

  async function buildResult() {
    var W = state.width;
    var H = state.height;
    var out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    var ctx = out.getContext('2d');
    if (!ctx) throw new Error('Canvas를 사용할 수 없어 저장하지 못했습니다.');
    var wantMime = targetMime();
    if (wantMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.img, 0, 0, W, H);
    paintWatermark(ctx, W, H);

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
    var name = C.buildOutputFilename(state.fileName, actualMime, '-watermark');

    return {
      blob: blob,
      url: URL.createObjectURL(blob),
      name: name,
      size: blob.size,
      width: W,
      height: H,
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
    if (!String(state.settings.text || '').trim()) {
      showAlert(['워터마크 문구를 입력해 주세요.']);
      els.text.focus();
      return;
    }
    state.saving = true;
    setDataset('wmSaving', 'true');
    syncControls();
    try {
      var res = await buildResult();
      if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
      state.result = res;
      state.resultStale = false;
      renderResult(res);
      setDataset('wmSaved', res.width + 'x' + res.height + ':' + res.mime + ':'
        + (state.settings.tile ? 'tile' : state.settings.position));
      triggerDownload(res.url, res.name);
    } catch (err) {
      showAlert(['저장하지 못했습니다: ' + ((err && err.message) ? err.message : '알 수 없는 오류')]);
    } finally {
      state.saving = false;
      setDataset('wmSaving', 'false');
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
    state.preMeta = null;
    state.preMetaFailed = false;
    els.canvas.width = 1;
    els.canvas.height = 1;
    els.workspace.hidden = true;
    els.dropzone.hidden = false;
    setDataset('wmReady', 'false');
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
    }
    list.push({ text: '저장 시 EXIF·GPS 자동 제거', cls: 'badge ok' });
    list.forEach(function (b) {
      els.badges.appendChild(el('span', b.cls, b.text));
    });
  }

  function preparePreview() {
    var scale = Math.min(1, MAX_PREVIEW_DIM / Math.max(state.width, state.height));
    state.previewW = Math.max(1, Math.round(state.width * scale));
    state.previewH = Math.max(1, Math.round(state.height * scale));
    els.canvas.width = state.previewW;
    els.canvas.height = state.previewH;
  }

  async function loadFile(file) {
    if (!file || state.loading) return;
    var v = C.validateImageFile({ name: file.name, type: file.type, size: file.size });
    if (!v.ok) {
      showAlert([safeDisplayName(file.name) + ': ' + v.message]);
      return;
    }
    if (WM_MIMES.indexOf(v.mime) === -1) {
      showAlert([safeDisplayName(file.name) + ': 이 페이지는 JPG · PNG · WebP 사진만 열 수 있습니다. 다른 형식은 압축·변환기에서 JPG나 PNG로 바꾼 뒤 이용하세요.']);
      return;
    }

    state.loading = true;
    setDataset('wmReady', 'false');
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
      state.result = null;
      state.resultStale = false;

      showAlert([]);
      els.dropzone.hidden = true;
      els.workspace.hidden = false;
      setDataset('wmSaved', '');

      renderFileInfo();
      renderBadges();
      renderResult(null);
      preparePreview();
      renderPreview();
      renderResultPreview();
      updateSizeOutput();
      markResultStale();
      syncControls();
      setDataset('wmSettings', state.settings.position + ':' + (state.settings.tile ? 'tile' : 'single')
        + ':' + state.settings.sizePct + ':' + state.settings.opacity + ':' + state.settings.rotate + ':' + state.settings.color);
      setDataset('wmReady', 'true');

      if (window.innerWidth < 960 && els.editorPanel && els.editorPanel.scrollIntoView) {
        try { els.editorPanel.scrollIntoView({ block: 'start' }); } catch (e) {}
      }
    } catch (err) {
      showAlert(['이미지를 열지 못했습니다: ' + ((err && err.message) ? err.message : '지원하지 않는 형식이거나 손상된 파일일 수 있습니다.')]);
      setDataset('wmReady', state.img ? 'true' : 'false');
    } finally {
      state.loading = false;
      syncControls();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 컨트롤                                                              */
  /* ------------------------------------------------------------------ */

  function updateSizeOutput() {
    var px = state.img ? Math.round(state.width * (state.settings.sizePct / 100)) : 0;
    els.sizeValue.textContent = state.settings.sizePct + '%' + (px ? ' (' + px + 'px)' : '');
  }

  function setColor(color, fromPicker) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(color || ''))) return;
    var c = String(color).toLowerCase();
    state.settings.color = c;
    els.color.value = c;
    els.hex.textContent = c + (COLOR_NAMES[c] ? ' (' + COLOR_NAMES[c] + ')' : '');
    els.swatches.forEach(function (btn) {
      var on = btn.getAttribute('data-color') === c;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    void fromPicker;
    scheduleRender();
  }

  function syncControls() {
    var hasImage = !!state.img;
    var hasText = !!String(state.settings.text || '').trim();
    els.downloadBtn.disabled = !hasImage || !hasText || state.saving;
    els.position.disabled = !hasImage || state.settings.tile;
    els.size.disabled = !hasImage;
    els.opacity.disabled = !hasImage;
    els.rotate.disabled = !hasImage;
    els.tile.disabled = !hasImage;
    els.shadow.disabled = !hasImage;
    els.color.disabled = !hasImage;
    els.swatches.forEach(function (btn) { btn.disabled = !hasImage; });
    if (els.previewHint) els.previewHint.hidden = hasText || !hasImage;

    var isPng = state.output.format === 'png' || (state.output.format === 'original' && state.mime === 'image/png');
    els.quality.disabled = isPng || !hasImage;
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

    els.text.addEventListener('input', function () {
      state.settings.text = els.text.value;
      scheduleRender();
      syncControls();
    });

    els.size.addEventListener('input', function () {
      state.settings.sizePct = clamp(parseInt(els.size.value, 10) || 8, 2, 24);
      updateSizeOutput();
      scheduleRender();
    });

    els.opacity.addEventListener('input', function () {
      state.settings.opacity = clamp(parseInt(els.opacity.value, 10) || 45, 5, 100);
      els.opacityValue.textContent = state.settings.opacity + '%';
      scheduleRender();
    });

    els.swatches.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setColor(btn.getAttribute('data-color'));
      });
    });
    els.color.addEventListener('input', function () {
      setColor(els.color.value, true);
    });

    els.rotate.addEventListener('input', function () {
      state.settings.rotate = clamp(parseInt(els.rotate.value, 10) || 0, -90, 90);
      els.rotateValue.textContent = state.settings.rotate + '°';
      scheduleRender();
    });

    els.position.addEventListener('change', function () {
      if (!(els.position.value in POSITION_LABELS)) return;
      state.settings.position = els.position.value;
      scheduleRender();
    });

    els.tile.addEventListener('change', function () {
      state.settings.tile = !!els.tile.checked;
      syncControls();
      scheduleRender();
    });

    els.shadow.addEventListener('change', function () {
      state.settings.shadow = !!els.shadow.checked;
      scheduleRender();
    });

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
  }

  function init() {
    state.webpSupported = detectWebpSupport();
    setDataset('wmReady', 'false');
    setDataset('wmResultState', 'pending');
    setDataset('wmSaving', 'false');
    setDataset('wmSaved', '');
    els.sizeValue.textContent = state.settings.sizePct + '%';
    els.opacityValue.textContent = state.settings.opacity + '%';
    els.rotateValue.textContent = state.settings.rotate + '°';
    els.hex.textContent = state.settings.color + (COLOR_NAMES[state.settings.color] ? ' (' + COLOR_NAMES[state.settings.color] + ')' : '');
    els.text.value = state.settings.text;
    els.size.value = String(state.settings.sizePct);
    els.opacity.value = String(state.settings.opacity);
    els.rotate.value = String(state.settings.rotate);
    els.position.value = state.settings.position;
    els.tile.checked = state.settings.tile;
    els.shadow.checked = state.settings.shadow;
    bindEvents();
    syncControls();
    renderResult(null);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
