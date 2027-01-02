/*
 * modudot 이미지 툴 — 화면 동작
 * ------------------------------------------------------------------
 *  · 파일 추가 · 드래그 앤 드롭 · 붙여넣기
 *  · Canvas 재인코딩(압축·리사이즈·포맷 변환·EXIF 제거)
 *  · 처리 전/후 메타데이터 검사 결과 표시
 *  · 개별 다운로드 · ZIP 일괄 다운로드
 *
 *  사용자 입력·파일명·EXIF 문자열은 textContent로만 DOM에 넣습니다.
 */
(function () {
  'use strict';

  var C = window.ImageToolCore;
  if (!C) {
    if (window.console) console.error('ImageToolCore를 불러오지 못했습니다.');
    return;
  }

  var $ = function (id) { return document.getElementById(id); };

  var els = {
    dropzone: $('dropzone'),
    pickBtn: $('pick-btn'),
    fileInput: $('file-input'),
    alert: $('alert'),
    webpWarning: $('webp-warning'),
    quality: $('quality'),
    qualityValue: $('quality-value'),
    qualityGroup: $('quality-group'),
    qualityHint: $('quality-hint'),
    targetSize: $('target-size'),
    customTargetRow: $('custom-target-row'),
    customTarget: $('custom-target'),
    customTargetError: $('custom-target-error'),
    targetHint: $('target-hint'),
    advState: $('adv-state'),
    maxSize: $('max-size'),
    customSizeRow: $('custom-size-row'),
    customSize: $('custom-size'),
    customSizeError: $('custom-size-error'),
    format: $('format'),
    formatHint: $('format-hint'),
    bgRow: $('bg-row'),
    bgColor: $('bg-color'),
    bgHex: $('bg-hex'),
    bgReset: $('bg-reset'),
    zipBtn: $('zip-btn'),
    clearBtn: $('clear-btn'),
    summary: $('summary'),
    progress: $('progress'),
    emptyState: $('empty-state'),
    fileList: $('file-list')
  };

  var state = {
    items: [],
    nextId: 1,
    webpSupported: true,
    activePreset: null,
    processing: false,
    progress: { done: 0, total: 0 },
    progressMessage: '',
    runCount: 0
  };

  var processTimer = null;
  var activeToken = 0;
  var activeRun = false;
  var restartWanted = false;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function truncate(text, max) {
    var s = String(text == null ? '' : text);
    if (s.length <= max) return s;
    return s.slice(0, Math.max(0, max - 1)) + '…';
  }

  function appendTextWithSpinner(parent, text) {
    var sp = el('span', 'spinner');
    sp.setAttribute('aria-hidden', 'true');
    parent.appendChild(sp);
    parent.appendChild(document.createTextNode(text));
  }

  /* ------------------------------------------------------------------ */
  /* 알림 · 요약                                                          */
  /* ------------------------------------------------------------------ */

  function showAlert(messages) {
    while (els.alert.firstChild) els.alert.removeChild(els.alert.firstChild);
    if (!messages || !messages.length) {
      els.alert.hidden = true;
      return;
    }
    messages.forEach(function (msg) {
      if (msg && typeof msg === 'object' && msg.text) {
        var row = el('div', null, msg.text + ' ');
        if (msg.href) {
          var link = el('a', null, msg.linkLabel || msg.href);
          link.href = msg.href;
          row.appendChild(link);
        }
        els.alert.appendChild(row);
      } else {
        els.alert.appendChild(el('div', null, msg));
      }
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
  /* 설정                                                                 */
  /* ------------------------------------------------------------------ */

  function updatePresetButtons() {
    var buttons = document.querySelectorAll('.preset-btn');
    for (var i = 0; i < buttons.length; i++) {
      var active = buttons[i].getAttribute('data-preset') === state.activePreset;
      buttons[i].classList.toggle('is-active', active);
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function updateFormatUI() {
    var f = els.format.value;
    var supported = state.webpSupported;
    var targetOn = isTargetModeOn();
    els.bgRow.hidden = f !== 'jpg';
    if (f === 'original') {
      els.formatHint.textContent = 'JPG·PNG·WebP는 그대로, GIF·BMP는 PNG로 저장';
    } else if (f === 'jpg') {
      els.formatHint.textContent = targetOn ? '목표 용량 압축: JPG로 저장 · 투명 영역은 배경색으로 채움' : 'JPG로 변환 · 투명 영역은 아래 배경색으로 채움';
    } else if (f === 'png') {
      els.formatHint.textContent = 'PNG로 변환 · 투명도 유지, 화질 값은 적용 안 됨';
    } else if (f === 'webp') {
      if (!supported) {
        els.formatHint.textContent = 'WebP 미지원 브라우저 · PNG 또는 JPG로 자동 저장';
      } else {
        els.formatHint.textContent = targetOn ? '목표 용량 압축: WebP로 저장 · 화질·투명도 적용' : 'WebP로 변환 · 화질 슬라이더 적용, 투명도 유지';
      }
    }
    els.webpWarning.hidden = !(supported === false && f === 'webp');
  }

  function readTargetSelection() {
    var sel = els.targetSize.value;
    if (sel === 'none') return { enabled: false, valid: true, kb: null };
    if (sel === 'custom') {
      var n = Number(els.customTarget.value);
      var v = C.validateTargetKB(els.customTarget.value);
      var ok = v.ok && String(els.customTarget.value).trim() !== '';
      return { enabled: ok, valid: ok, kb: ok ? v.kb : null };
    }
    var kb = parseInt(sel, 10);
    if (!Number.isFinite(kb) || kb <= 0) return { enabled: false, valid: true, kb: null };
    return { enabled: true, valid: true, kb: kb };
  }

  function isTargetModeOn() {
    return readTargetSelection().enabled;
  }

  // 고급 설정을 접어 두어도 목표 용량이 적용 중인지 요약에 표시합니다.
  function updateAdvancedState() {
    if (!els.advState) return;
    var sel = els.targetSize.value;
    var t = readTargetSelection();
    if (sel === 'none') {
      els.advState.hidden = true;
      els.advState.textContent = '';
      return;
    }
    if (sel === 'custom' && !t.valid) {
      els.advState.hidden = false;
      els.advState.textContent = '직접 입력 확인 필요';
      return;
    }
    if (t.enabled) {
      els.advState.hidden = false;
      els.advState.textContent = '목표 ' + C.targetLabel(t.kb) + ' 이하 적용 중';
      return;
    }
    els.advState.hidden = true;
    els.advState.textContent = '';
  }

  function updateTargetUI() {
    var sel = els.targetSize.value;
    var isCustom = sel === 'custom';
    els.customTargetRow.hidden = !isCustom;
    var t = readTargetSelection();
    if (isCustom) {
      els.customTargetError.hidden = t.valid;
      els.customTarget.setAttribute('aria-invalid', t.valid ? 'false' : 'true');
    } else {
      els.customTargetError.hidden = true;
      els.customTarget.setAttribute('aria-invalid', 'false');
    }

    // 목표 용량 모드에서는 화질을 자동 조절하므로 슬라이더를 잠급니다.
    els.quality.disabled = t.enabled;
    if (els.qualityGroup) els.qualityGroup.classList.toggle('is-disabled', t.enabled);
    els.qualityValue.textContent = t.enabled ? '자동' : (els.quality.value + '%');
    if (els.qualityHint) {
      els.qualityHint.textContent = t.enabled
        ? '목표 용량 압축 중에는 화질을 자동 조절합니다'
        : 'JPG·WebP에 적용 · PNG는 무손실 저장';
    }

    // 목표 용량은 손실 압축(JPG·WebP)에서만 동작하므로 원본 유지·PNG 선택지를 잠급니다.
    var origOpt = els.format.querySelector('option[value="original"]');
    var pngOpt = els.format.querySelector('option[value="png"]');
    if (origOpt) origOpt.disabled = t.enabled;
    if (pngOpt) pngOpt.disabled = t.enabled;
    if (t.enabled && (els.format.value === 'original' || els.format.value === 'png')) {
      els.format.value = 'jpg';
    }
    updateAdvancedState();
    return t;
  }

  function updateCustomSizeUI() {
    var isCustom = els.maxSize.value === 'custom';
    els.customSizeRow.hidden = !isCustom;
    var value = Number(els.customSize.value);
    var valid = !isCustom || (Number.isFinite(value) && value >= 16 && value <= 10000 && Math.floor(value) === value);
    els.customSizeError.hidden = valid;
    els.customSize.setAttribute('aria-invalid', valid ? 'false' : 'true');
    return valid;
  }

  function getSettings() {
    var q = parseInt(els.quality.value, 10);
    if (!Number.isFinite(q)) q = 82;
    q = Math.max(10, Math.min(100, q));

    var maxSel = els.maxSize.value;
    var maxDim = null;
    var customSize = null;
    var valid = true;
    var errorMessage = '';
    if (maxSel === 'custom') {
      customSize = Number(els.customSize.value);
      if (!Number.isFinite(customSize) || customSize < 16 || customSize > 10000 || Math.floor(customSize) !== customSize) {
        valid = false;
        errorMessage = '최대 크기: 16~10,000px 사이의 숫자를 입력해 주세요.';
      } else {
        maxDim = customSize;
      }
    } else if (maxSel !== 'original') {
      maxDim = parseInt(maxSel, 10);
      if (!Number.isFinite(maxDim) || maxDim <= 0) maxDim = null;
    }

    var target = readTargetSelection();
    if (!target.valid) {
      valid = false;
      if (!errorMessage) {
        errorMessage = '목표 용량: ' + C.MIN_TARGET_KB + '~' + C.MAX_TARGET_KB + 'KB 사이의 정수를 입력해 주세요.';
      }
    }

    var bg = /^#[0-9a-fA-F]{6}$/.test(els.bgColor.value) ? els.bgColor.value.toLowerCase() : '#ffffff';
    return {
      quality: q,
      maxSize: maxSel,
      maxDim: maxDim,
      customSize: customSize,
      format: els.format.value,
      bg: bg,
      preset: state.activePreset,
      targetEnabled: target.enabled,
      targetKB: target.enabled ? target.kb : null,
      valid: valid,
      errorMessage: errorMessage
    };
  }

  function suffixFor(settings, actualMime, targetKB) {
    if (settings.preset === 'strip') return '-clean';
    if (settings.preset === 'web') return '-web';
    if (settings.preset === 'webp') return actualMime === 'image/webp' ? '-webp' : '-min';
    if (targetKB) return C.targetSuffix(targetKB);
    return '-min';
  }

  function applyPreset(name) {
    var presets = {
      strip: { quality: 100, maxSize: 'original', format: 'original', bg: '#ffffff' },
      web: { quality: 80, maxSize: '1920', format: 'jpg', bg: '#ffffff' },
      webp: { quality: 82, maxSize: 'original', format: 'webp', bg: '#ffffff' }
    };
    var p = presets[name];
    if (!p) return;
    state.activePreset = name;
    els.targetSize.value = 'none';
    els.quality.value = String(p.quality);
    els.qualityValue.textContent = p.quality + '%';
    els.maxSize.value = p.maxSize;
    updateTargetUI();
    els.format.value = p.format;
    els.bgColor.value = p.bg;
    els.bgHex.textContent = p.bg;
    updateCustomSizeUI();
    updateFormatUI();
    updatePresetButtons();
    requestReprocess(0);
  }

  /* ------------------------------------------------------------------ */
  /* 파일 추가 · 제거                                                      */
  /* ------------------------------------------------------------------ */

  function revokeItem(item) {
    if (!item) return;
    if (item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
      item.previewUrl = null;
    }
    if (item.result && item.result.url) {
      URL.revokeObjectURL(item.result.url);
      item.result.url = null;
    }
  }

  function safeDisplayName(name) {
    return C.sanitizeFilename(name || '파일', '파일');
  }

  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var warnings = [];
    var newItems = [];

    files.forEach(function (file) {
      var v = C.validateImageFile({ name: file.name, type: file.type, size: file.size });
      if (!v.ok) {
        if (v.code === 'heic') {
          warnings.push({
            text: safeDisplayName(file.name) + ': HEIC/HEIF(아이폰 사진)는 이 페이지에서 바로 열지 않습니다.',
            href: './heic.html',
            linkLabel: 'HEIC 변환기에서 바꾸기 →'
          });
        } else {
          warnings.push(safeDisplayName(file.name) + ': ' + v.message);
        }
        return;
      }
      var item = {
        id: state.nextId++,
        file: file,
        fileName: file.name || 'image',
        size: file.size,
        mime: v.mime,
        previewUrl: URL.createObjectURL(file),
        metadata: null,
        metadataInspectFailed: false,
        metadataError: '',
        status: 'pending',
        error: '',
        result: null,
        originalWidth: null,
        originalHeight: null
      };
      state.items.push(item);
      newItems.push(item);
    });

    showAlert(warnings);
    render();

    // 메타데이터를 먼저 검사해 압축 전에 위치정보 여부를 바로 보여 줍니다.
    for (var i = 0; i < newItems.length; i++) {
      var item = newItems[i];
      try {
        var buf = await item.file.arrayBuffer();
        var meta = C.inspectImageMetadata(new Uint8Array(buf));
        if (state.items.indexOf(item) === -1) continue;
        item.metadata = meta;
      } catch (e) {
        if (state.items.indexOf(item) === -1) continue;
        item.metadataInspectFailed = true;
        item.metadataError = '메타데이터를 검사하지 못했습니다.';
      }
      render();
    }

    if (newItems.length) requestReprocess(0);
  }

  function removeItem(id) {
    var idx = state.items.findIndex(function (it) { return it.id === id; });
    if (idx === -1) return;
    var item = state.items.splice(idx, 1)[0];
    revokeItem(item);
    if (!state.items.length) {
      activeToken++;
      activeRun = false;
      state.processing = false;
      restartWanted = false;
      state.progressMessage = '';
      document.documentElement.dataset.toolBusy = 'false';
      document.documentElement.dataset.toolPending = 'false';
    }
    render();
  }

  function clearAll() {
    activeToken++;
    if (processTimer) {
      clearTimeout(processTimer);
      processTimer = null;
    }
    activeRun = false;
    restartWanted = false;
    state.processing = false;
    state.progress = { done: 0, total: 0 };
    state.progressMessage = '';
    state.items.forEach(revokeItem);
    state.items = [];
    document.documentElement.dataset.toolBusy = 'false';
    document.documentElement.dataset.toolPending = 'false';
    showAlert([]);
    render();
  }

  /* ------------------------------------------------------------------ */
  /* 이미지 디코딩 · Canvas 인코딩                                         */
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
        // fallback to HTMLImageElement 아래에서 처리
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
          else reject(new Error(C.mimeLabel(mime) + ' 형식으로 저장할 수 없습니다.'));
        }, mime];
        if (typeof quality === 'number') args.push(quality);
        canvas.toBlob.apply(canvas, args);
      } catch (e) {
        reject(e);
      }
    });
  }

  async function encodeToTarget(decoded, mime, bg, baseSize, targetBytes, isCancelled) {
    // 목표 용량 이하로 맞추기: 화질 이진 탐색 → 그래도 넘으면 해상도를 단계적으로 낮춤
    var baseW = Math.max(1, baseSize.width);
    var baseH = Math.max(1, baseSize.height);
    var scale = 1;
    var best = null;
    var rounds = 0;
    var encodes = 0;
    var MIN_SIDE = 24;

    while (rounds < 18) {
      rounds++;
      var w = Math.max(1, Math.round(baseW * scale));
      var h = Math.max(1, Math.round(baseH * scale));
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas를 사용할 수 없어 이미지를 처리하지 못했습니다.');
      if (mime === 'image/jpeg') {
        ctx.fillStyle = /^#[0-9a-fA-F]{6}$/.test(bg) ? bg : '#ffffff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded.source, 0, 0, w, h);

      // 1) 가장 낮은 화질에서도 목표를 넘으면 해상도를 낮춰 다시 시도
      var lowBlob = await canvasToBlob(canvas, mime, 0.05);
      encodes++;
      if (isCancelled && isCancelled()) return null;
      if (lowBlob.size > targetBytes) {
        best = { blob: lowBlob, width: w, height: h, quality: 5, achieved: false };
        if (Math.max(w, h) <= MIN_SIDE) break;
        var f = C.downscaleFactor(lowBlob.size, targetBytes);
        var nextW = Math.max(1, Math.round(w * f));
        var nextH = Math.max(1, Math.round(h * f));
        if (Math.max(nextW, nextH) < MIN_SIDE) {
          nextW = Math.max(1, Math.round(w * (MIN_SIDE / Math.max(w, h))));
          nextH = Math.max(1, Math.round(h * (MIN_SIDE / Math.max(w, h))));
        }
        if (nextW >= w && nextH >= h) {
          nextW = Math.max(1, w - 1);
          nextH = Math.max(1, h - 1);
        }
        scale = Math.min(nextW / baseW, nextH / baseH);
        continue;
      }

      // 2) 최고 화질(95%)에서도 목표 이하이면 그대로 사용
      var topBlob = await canvasToBlob(canvas, mime, 0.95);
      encodes++;
      if (isCancelled && isCancelled()) return null;
      if (topBlob.size <= targetBytes) {
        best = { blob: topBlob, width: w, height: h, quality: 95, achieved: true };
        break;
      }

      // 3) 이진 탐색: 목표 이하를 만족하는 가장 높은 화질 찾기
      var lo = 0.05;
      var hi = 0.95;
      best = { blob: lowBlob, width: w, height: h, quality: 5, achieved: true };
      for (var i = 0; i < 7; i++) {
        var mid = (lo + hi) / 2;
        var midBlob = await canvasToBlob(canvas, mime, mid);
        encodes++;
        if (isCancelled && isCancelled()) return null;
        if (midBlob.size <= targetBytes) {
          lo = mid;
          best = { blob: midBlob, width: w, height: h, quality: Math.round(mid * 100), achieved: true };
        } else {
          hi = mid;
        }
        if (hi - lo < 0.02) break;
      }
      break;
    }

    if (!best) best = { blob: null, width: baseW, height: baseH, quality: 5 };
    best.mime = mime;
    best.rounds = rounds;
    best.encodes = encodes;
    best.achieved = !!best.blob && best.blob.size <= targetBytes;
    return best;
  }

  async function processOne(item, token, settings) {
    if (token !== activeToken) return;
    if (state.items.indexOf(item) === -1) return;

    // 사전 메타데이터 검사가 아직 안 된 경우(예: 이전 검사 실패 뒤 재시도)
    if (!item.metadata && !item.metadataInspectFailed) {
      try {
        var preBuf = await item.file.arrayBuffer();
        if (token !== activeToken || state.items.indexOf(item) === -1) return;
        item.metadata = C.inspectImageMetadata(new Uint8Array(preBuf));
      } catch (e) {
        item.metadataInspectFailed = true;
      }
    }

    var decoded = null;
    try {
      decoded = await decodeImage(item.file);
      if (token !== activeToken || state.items.indexOf(item) === -1) {
        if (decoded) decoded.close();
        return;
      }
      item.originalWidth = decoded.width;
      item.originalHeight = decoded.height;

      var targetKB = settings.targetEnabled ? settings.targetKB : null;
      var targetBytes = targetKB ? C.bytesFromKB(targetKB) : null;
      var outSize = C.computeOutputSize(decoded.width, decoded.height, settings.maxDim);

      var isCancelled = function () {
        return token !== activeToken || state.items.indexOf(item) === -1;
      };

      var produced;
      var targetMime = null;
      if (targetBytes) {
        targetMime = C.pickTargetMime(item.mime, settings.format, state.webpSupported);
        produced = await encodeToTarget(decoded, targetMime, settings.bg, outSize, targetBytes, isCancelled);
        if (!produced || !produced.blob) return;
      } else {
        targetMime = C.pickOutputMime(item.mime, settings.format, state.webpSupported);
        var canvas = document.createElement('canvas');
        canvas.width = outSize.width;
        canvas.height = outSize.height;
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas를 사용할 수 없어 이미지를 처리하지 못했습니다.');

        if (targetMime === 'image/jpeg') {
          ctx.fillStyle = /^#[0-9a-fA-F]{6}$/.test(settings.bg) ? settings.bg : '#ffffff';
          ctx.fillRect(0, 0, outSize.width, outSize.height);
        }
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(decoded.source, 0, 0, outSize.width, outSize.height);

        var quality = targetMime === 'image/png' ? undefined : settings.quality / 100;
        var blob0 = await canvasToBlob(canvas, targetMime, quality);
        if (token !== activeToken || state.items.indexOf(item) === -1) return;
        produced = { blob: blob0, width: outSize.width, height: outSize.height, quality: settings.quality };
      }

      var blob = produced.blob;
      var actualMime = C.normalizeMime(blob.type) || produced.mime || targetMime;
      var fallbackNote = '';
      if (targetMime === 'image/webp' && actualMime !== 'image/webp') {
        actualMime = C.normalizeMime(blob.type) || 'image/png';
        fallbackNote = 'WebP 인코딩을 지원하지 않아 ' + C.mimeLabel(actualMime) + '로 저장했습니다.';
      }

      var outBytes = new Uint8Array(await blob.arrayBuffer());
      if (token !== activeToken || state.items.indexOf(item) === -1) return;

      var afterMeta = C.inspectImageMetadata(outBytes);
      // 개인정보와 관련된 EXIF·GPS·XMP·IPTC·텍스트·주석이 없으면 통과.
      // (브라우저가 JPEG에 자동으로 넣는 sRGB ICC 색상 프로파일은 개인정보가 아니므로 별도로 봅니다.)
      var cleaned = afterMeta.supported && !afterMeta.hasPrivacyMetadata;
      var outputName = C.buildOutputFilename(item.fileName, actualMime, suffixFor(settings, actualMime, targetKB));
      var newUrl = URL.createObjectURL(blob);

      if (item.result && item.result.url) URL.revokeObjectURL(item.result.url);
      item.result = {
        blob: blob,
        url: newUrl,
        name: outputName,
        size: blob.size,
        width: produced.width,
        height: produced.height,
        mime: actualMime,
        afterMeta: afterMeta,
        cleaned: cleaned,
        savings: C.computeSavingsPercent(item.size, blob.size),
        note: fallbackNote,
        targetKB: targetBytes ? targetKB : null,
        targetBytes: targetBytes,
        targetAchieved: targetBytes ? !!produced.achieved : null,
        targetQuality: targetBytes ? produced.quality : null,
        targetRounds: targetBytes ? produced.rounds : null,
        quality: produced.quality
      };
      item.status = 'done';
      item.error = '';
    } catch (err) {
      if (token !== activeToken || state.items.indexOf(item) === -1) return;
      if (item.result && item.result.url) URL.revokeObjectURL(item.result.url);
      item.result = null;
      item.status = 'error';
      item.error = (err && err.message) ? err.message : '이미지를 처리하는 중 오류가 발생했습니다.';
    } finally {
      if (decoded) decoded.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 처리 실행 관리                                                       */
  /* ------------------------------------------------------------------ */

  function requestReprocess(delay) {
    if (processTimer) {
      clearTimeout(processTimer);
      processTimer = null;
    }
    document.documentElement.dataset.toolPending = 'true';
    var ms = typeof delay === 'number' ? delay : 0;
    processTimer = setTimeout(function () {
      processTimer = null;
      beginRun();
    }, ms);
  }

  function beginRun() {
    if (activeRun) {
      restartWanted = true;
      return;
    }
    if (!state.items.length) {
      state.processing = false;
      state.progressMessage = '';
      document.documentElement.dataset.toolPending = 'false';
      document.documentElement.dataset.toolBusy = 'false';
      render();
      return;
    }
    var settings = getSettings();
    if (!settings.valid) {
      state.processing = false;
      state.progressMessage = settings.errorMessage || '최대 크기: 16~10,000px 사이의 숫자를 입력해 주세요.';
      document.documentElement.dataset.toolPending = 'false';
      document.documentElement.dataset.toolBusy = 'false';
      render();
      return;
    }
    state.progressMessage = '';
    activeRun = true;
    restartWanted = false;
    var token = ++activeToken;
    state.processing = true;
    state.progress = { done: 0, total: state.items.length };
    state.runCount++;
    document.documentElement.dataset.toolPending = 'false';
    document.documentElement.dataset.toolRun = String(state.runCount);
    document.documentElement.dataset.toolBusy = 'true';
    runAll(token, settings);
  }

  async function runAll(token, settings) {
    state.items.forEach(function (item) {
      if (item.result && item.result.url) URL.revokeObjectURL(item.result.url);
      item.result = null;
      item.status = 'processing';
      item.error = '';
    });
    render();

    var snapshot = state.items.slice();
    for (var i = 0; i < snapshot.length; i++) {
      if (token !== activeToken) return;
      var item = snapshot[i];
      if (state.items.indexOf(item) === -1) continue;
      await processOne(item, token, settings);
      if (token !== activeToken) return;
      state.progress.done++;
      render();
    }
    if (token !== activeToken) return;

    state.processing = false;
    activeRun = false;
    document.documentElement.dataset.toolBusy = 'false';
    render();
    if (restartWanted) {
      restartWanted = false;
      beginRun();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 다운로드                                                             */
  /* ------------------------------------------------------------------ */

  function triggerDownload(url, filename, revokeAfterMs) {
    var a = document.createElement('a');
    a.href = url;
    a.download = C.sanitizeFilename(filename || 'download', 'download');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (revokeAfterMs) {
      setTimeout(function () { URL.revokeObjectURL(url); }, revokeAfterMs);
    }
  }

  function downloadItem(item) {
    if (!item || !item.result) return;
    triggerDownload(item.result.url, item.result.name, 0);
  }

  async function downloadZip() {
    var done = state.items.filter(function (it) { return it.status === 'done' && it.result; });
    if (!done.length) return;
    var originalLabel = els.zipBtn.textContent;
    els.zipBtn.disabled = true;
    els.zipBtn.textContent = 'ZIP 만드는 중…';
    try {
      var entries = [];
      var used = new Set();
      for (var i = 0; i < done.length; i++) {
        var res = done[i].result;
        var buf = await res.blob.arrayBuffer();
        var name = C.ensureUniqueName(C.sanitizeFilename(res.name, 'image'), used, 120);
        entries.push({ name: name, bytes: new Uint8Array(buf) });
      }
      var zipBlob = C.createZipBlob(entries, { date: new Date() });
      var now = new Date();
      var pad = function (n) { return String(n).padStart(2, '0'); };
      var stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes());
      var zipName = C.sanitizeFilename('modudot-images-' + stamp + '.zip', 'modudot-images.zip');
      var url = URL.createObjectURL(zipBlob);
      triggerDownload(url, zipName, 15000);
    } catch (err) {
      showAlert(['ZIP 파일을 만들지 못했습니다: ' + ((err && err.message) ? err.message : '알 수 없는 오류')]);
    } finally {
      els.zipBtn.textContent = originalLabel;
      renderSummary();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 화면 그리기                                                          */
  /* ------------------------------------------------------------------ */

  function renderSummary() {
    var total = state.items.length;
    var doneItems = state.items.filter(function (it) { return it.status === 'done' && it.result; });
    var errorItems = state.items.filter(function (it) { return it.status === 'error'; });
    var doneCount = doneItems.length;

    els.emptyState.hidden = total > 0;
    els.clearBtn.disabled = total === 0;
    els.zipBtn.disabled = doneCount === 0 || state.processing;
    els.zipBtn.textContent = '⬇ ZIP 일괄 다운로드' + (doneCount ? ' (' + doneCount + '장)' : '');

    if (total === 0) {
      els.summary.textContent = '아직 추가된 이미지가 없습니다.';
    } else if (state.processing) {
      els.summary.textContent = '총 ' + total + '장 · 처리 중 ' + Math.min(state.progress.done, total) + '/' + total + '장';
    } else {
      var parts = [total + '장'];
      if (doneCount) parts.push(doneCount + '장 완료');
      if (errorItems.length) parts.push(errorItems.length + '장 오류');
      if (doneCount) {
        var before = 0;
        var after = 0;
        doneItems.forEach(function (it) {
          before += it.size;
          after += it.result.size;
        });
        var savings = C.computeSavingsPercent(before, after);
        var saveText = savings >= 0
          ? savings.toFixed(1) + '% 절감'
          : Math.abs(savings).toFixed(1) + '% 증가';
        parts.push(C.formatBytes(before) + ' → ' + C.formatBytes(after) + ' (' + saveText + ')');
        var targetItems = doneItems.filter(function (it) { return it.result.targetBytes; });
        if (targetItems.length) {
          var achievedCount = targetItems.filter(function (it) { return it.result.targetAchieved; }).length;
          parts.push('목표 ' + C.targetLabel(targetItems[0].result.targetKB) + ' 달성 ' + achievedCount + '/' + targetItems.length + '장');
        }
      }
      els.summary.textContent = parts.join(' · ');
    }

    if (state.processing) {
      els.progress.hidden = false;
      els.progress.textContent = '처리 중… ' + Math.min(state.progress.done, state.progress.total) + ' / ' + state.progress.total + '장';
    } else if (state.progressMessage) {
      els.progress.hidden = false;
      els.progress.textContent = state.progressMessage;
    } else {
      els.progress.hidden = true;
      els.progress.textContent = '';
    }
  }

  function addMetaRow(dl, term, value, valueClass) {
    if (value == null || value === '') return;
    dl.appendChild(el('dt', null, term));
    var dd = el('dd', valueClass || null, value);
    dl.appendChild(dd);
  }

  function joinParts(parts) {
    return parts.filter(function (p) { return !!p; }).join(' · ');
  }

  function renderMetadataBox(item) {
    var meta = item.metadata;
    if (!meta && !item.metadataInspectFailed) {
      var pending = el('div', 'meta-box');
      pending.appendChild(el('p', 'meta-title', '메타데이터 검사 중…'));
      return pending;
    }

    var box = el('div', 'meta-box');
    if (item.metadataInspectFailed) {
      box.appendChild(el('p', 'meta-title', '⚠️ 메타데이터 검사 실패'));
      box.appendChild(el('p', 'file-note', item.metadataError || '사전 검사 결과를 표시하지 못했습니다. 처리 결과는 다시 검사합니다.'));
      return box;
    }

    if (!meta.supported) {
      box.appendChild(el('p', 'meta-title', '입력 형식 메타데이터 검사'));
      box.appendChild(el('p', 'file-note', 'GIF·BMP·AVIF 같은 입력 형식은 사전 메타데이터 검사를 지원하지 않습니다. 처리 결과(JPEG·PNG·WebP)는 자동으로 다시 검사합니다.'));
      return box;
    }

    var hasGps = !!(meta.hasGps || meta.gps);
    if (hasGps) box.classList.add('has-gps');
    var title;
    if (hasGps) title = '⚠️ 처리 전 위치정보·EXIF 발견';
    else if (meta.hasPrivacyMetadata || meta.exif) title = '처리 전 메타데이터';
    else title = '처리 전 메타데이터 검사 결과';
    box.appendChild(el('p', 'meta-title', title));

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
    box.appendChild(dl);
    return box;
  }

  function addBadge(container, className, text) {
    var b = el('span', 'badge' + (className ? ' ' + className : ''), text);
    container.appendChild(b);
    return b;
  }

  function renderBadges(item, container) {
    if (item.status === 'processing') {
      var b = el('span', 'badge info');
      appendTextWithSpinner(b, '처리 중');
      container.appendChild(b);
    } else if (item.status === 'error') {
      addBadge(container, 'danger', '처리 오류');
    } else if (item.status === 'done' && item.result && item.result.targetBytes) {
      var tLabel = C.targetLabel(item.result.targetKB);
      if (item.result.targetAchieved) addBadge(container, 'ok', '🎯 목표 ' + tLabel + ' 달성');
      else addBadge(container, 'warn', '⚠️ 목표 ' + tLabel + ' 미달성');
    }

    var meta = item.metadata;
    if (item.metadataInspectFailed) {
      addBadge(container, 'warn', '사전 검사 실패');
      return;
    }
    if (!meta) {
      if (item.status !== 'processing' && item.status !== 'error') addBadge(container, 'info', '메타데이터 검사 중');
      return;
    }
    if (!meta.supported) {
      addBadge(container, null, '입력 메타데이터 검사 미지원');
      return;
    }

    if (meta.hasGps || meta.gps) addBadge(container, 'danger', '⚠️ 위치정보 포함');
    else if (meta.hasExif) addBadge(container, 'warn', 'EXIF 있음');

    if (meta.xmp) addBadge(container, 'warn', 'XMP 있음');
    if (meta.iptc) addBadge(container, 'warn', 'IPTC 있음');
    if (meta.hasText) addBadge(container, 'warn', '텍스트 메타데이터 ' + meta.textChunks.length + '개');
    if (meta.comments) addBadge(container, 'warn', '주석 ' + meta.comments + '개');
    if (meta.icc) addBadge(container, null, 'ICC 색상 프로파일');
    if (!meta.hasPrivacyMetadata) addBadge(container, 'ok', '메타데이터 없음');
  }

  function renderResultMetaFailure(meta) {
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

  function renderItem(item) {
    var li = el('li', 'file-item');
    li.dataset.id = String(item.id);
    if (item.status === 'error') li.classList.add('is-error');

    var thumb = el('div', 'thumb');
    var img = el('img');
    img.src = item.previewUrl;
    img.alt = item.fileName + ' 미리보기';
    img.decoding = 'async';
    img.loading = 'lazy';
    thumb.appendChild(img);

    var main = el('div', 'file-main');

    var top = el('div', 'file-top');
    var name = el('p', 'file-name', item.fileName);
    var removeBtn = el('button', 'btn icon-btn', '✕');
    removeBtn.type = 'button';
    removeBtn.title = '목록에서 제거';
    removeBtn.setAttribute('aria-label', item.fileName + ' 목록에서 제거');
    removeBtn.addEventListener('click', function () { removeItem(item.id); });
    top.appendChild(name);
    top.appendChild(removeBtn);
    main.appendChild(top);

    var badges = el('div', 'badges');
    renderBadges(item, badges);
    main.appendChild(badges);

    main.appendChild(renderMetadataBox(item));

    var stats = el('div', 'stats');

    var beforeBlock = el('div', 'stat-block before');
    beforeBlock.appendChild(el('span', 'stat-label', '처리 전'));
    var beforeDims = item.originalWidth && item.originalHeight
      ? item.originalWidth + ' × ' + item.originalHeight + 'px'
      : '해상도 확인 중';
    beforeBlock.appendChild(el('span', 'stat-value', beforeDims));
    beforeBlock.appendChild(el('span', 'stat-sub', C.formatBytes(item.size) + ' · ' + C.mimeLabel(item.mime)));
    stats.appendChild(beforeBlock);

    var afterBlock = el('div', 'stat-block after');
    afterBlock.appendChild(el('span', 'stat-label', '처리 후'));
    if (item.status === 'done' && item.result) {
      var res = item.result;
      afterBlock.appendChild(el('span', 'stat-value', res.width + ' × ' + res.height + 'px'));
      afterBlock.appendChild(el('span', 'stat-sub', C.formatBytes(res.size) + ' · ' + C.mimeLabel(res.mime)));
      var savings = Number(res.savings) || 0;
      var pill;
      if (savings > 0.05) {
        pill = el('span', 'savings-pill', savings.toFixed(1) + '% 절감');
      } else if (savings < -0.05) {
        pill = el('span', 'savings-pill is-increase', Math.abs(savings).toFixed(1) + '% 증가');
      } else {
        pill = el('span', 'savings-pill', '용량 동일');
      }
      afterBlock.appendChild(pill);
    } else if (item.status === 'error') {
      afterBlock.appendChild(el('span', 'stat-value', '처리하지 못했습니다'));
      afterBlock.appendChild(el('span', 'stat-sub', item.error || '오류'));
    } else if (item.status === 'processing') {
      var val = el('span', 'stat-value');
      appendTextWithSpinner(val, '처리 중…');
      afterBlock.appendChild(val);
      afterBlock.appendChild(el('span', 'stat-sub', '압축 · 변환 · 메타데이터 제거 중'));
    } else {
      afterBlock.appendChild(el('span', 'stat-value', '대기 중'));
      afterBlock.appendChild(el('span', 'stat-sub', '설정을 확인하는 중입니다'));
    }
    stats.appendChild(afterBlock);
    main.appendChild(stats);

    if (item.status === 'done' && item.result) {
      var res2 = item.result;
      var verify = el('div', 'verify-line' + (res2.cleaned ? '' : ' is-fail'));
      if (res2.cleaned) {
        verify.textContent = '✅ 위치·메타데이터 없음 — 결과 파일 재검사 통과 (EXIF · GPS · XMP · IPTC 없음)';
      } else {
        verify.textContent = '⚠️ 결과 파일에서 메타데이터가 남았습니다: ' + renderResultMetaFailure(res2.afterMeta);
      }
      main.appendChild(verify);

      if (item.size > 0 && res2.size > item.size) {
        main.appendChild(el('div', 'verify-line is-warn', '⚠️ 재인코딩으로 결과 파일이 원본보다 커졌습니다 (' + C.formatBytes(item.size) + ' → ' + C.formatBytes(res2.size) + '). 위치정보·메타데이터를 지우려고 다시 저장한 결과라 원본보다 커질 수 있습니다.'));
      }

      if (res2.targetBytes) {
        var tLabel = C.targetLabel(res2.targetKB);
        var tline = el('div', 'target-line ' + (res2.targetAchieved ? 'is-ok' : 'is-fail'));
        if (res2.targetAchieved) {
          tline.textContent = '🎯 목표 ' + tLabel + ' 이하 달성 — 결과 ' + C.formatBytes(res2.size) + ' (화질 ' + res2.targetQuality + '% · '
            + res2.width + ' × ' + res2.height + 'px · 자동 조절 ' + res2.targetRounds + '단계)';
        } else {
          tline.textContent = '⚠️ 목표 ' + tLabel + ' 미달성 — 가장 작게 줄인 결과가 ' + C.formatBytes(res2.size)
            + '입니다 (화질 ' + res2.targetQuality + '% · ' + res2.width + ' × ' + res2.height + 'px)';
        }
        main.appendChild(tline);
      }

      var actions = el('div', 'file-actions');
      var dlBtn = el('button', 'btn tiny', '⬇ 다운로드');
      dlBtn.type = 'button';
      dlBtn.setAttribute('aria-label', item.fileName + ' 결과 다운로드');
      dlBtn.addEventListener('click', function () { downloadItem(item); });
      actions.appendChild(dlBtn);
      var noteText = '저장 파일명: ' + res2.name;
      if (res2.note) noteText += ' · ' + res2.note;
      actions.appendChild(el('span', 'file-note', noteText));
      main.appendChild(actions);
    } else if (item.status === 'error') {
      var errLine = el('div', 'verify-line is-fail', '⚠️ ' + (item.error || '이미지를 처리하지 못했습니다.'));
      main.appendChild(errLine);
    } else if (item.status === 'processing') {
      main.appendChild(el('div', 'verify-line is-pending', '처리 후 결과 파일을 다시 검사해 메타데이터가 없는지 확인합니다.'));
    }

    li.appendChild(thumb);
    li.appendChild(main);
    return li;
  }

  function renderList() {
    while (els.fileList.firstChild) els.fileList.removeChild(els.fileList.firstChild);
    state.items.forEach(function (item) {
      els.fileList.appendChild(renderItem(item));
    });
  }

  function render() {
    renderSummary();
    renderList();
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
    els.fileInput.addEventListener('change', function () {
      if (els.fileInput.files && els.fileInput.files.length) addFiles(els.fileInput.files);
      els.fileInput.value = '';
    });

    // 드래그 앤 드롭
    ['dragenter', 'dragover'].forEach(function (evName) {
      els.dropzone.addEventListener(evName, function (e) {
        e.preventDefault();
        e.stopPropagation();
        els.dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (evName) {
      els.dropzone.addEventListener(evName, function (e) {
        if (e.target === els.dropzone || !els.dropzone.contains(e.relatedTarget)) {
          els.dropzone.classList.remove('is-dragover');
        }
      });
    });
    els.dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      els.dropzone.classList.remove('is-dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        addFiles(e.dataTransfer.files);
      }
    });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    // 붙여넣기(스크린샷 등)
    document.addEventListener('paste', function (e) {
      if (!e.clipboardData || !e.clipboardData.files || !e.clipboardData.files.length) return;
      addFiles(e.clipboardData.files);
    });

    // 프리셋
    var presetButtons = document.querySelectorAll('.preset-btn');
    for (var i = 0; i < presetButtons.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          applyPreset(btn.getAttribute('data-preset'));
        });
      })(presetButtons[i]);
    }

    // 목표 용량
    els.targetSize.addEventListener('change', function () {
      var t = updateTargetUI();
      updateFormatUI();
      state.activePreset = null;
      updatePresetButtons();
      if (els.targetSize.value === 'custom') {
        try { els.customTarget.focus(); } catch (e) {}
      }
      if (t.valid) requestReprocess(0);
      else beginRun();
    });
    els.customTarget.addEventListener('input', function () {
      var t = updateTargetUI();
      updateFormatUI();
      state.activePreset = null;
      updatePresetButtons();
      if (t.valid) requestReprocess(220);
      else beginRun();
    });

    // 화질 슬라이더
    els.quality.addEventListener('input', function () {
      els.qualityValue.textContent = els.quality.value + '%';
      state.activePreset = null;
      updatePresetButtons();
      requestReprocess(160);
    });

    // 최대 크기
    els.maxSize.addEventListener('change', function () {
      var valid = updateCustomSizeUI();
      state.activePreset = null;
      updatePresetButtons();
      if (els.maxSize.value === 'custom' && valid) {
        try { els.customSize.focus(); } catch (e) {}
      }
      requestReprocess(0);
    });
    els.customSize.addEventListener('input', function () {
      var valid = updateCustomSizeUI();
      state.activePreset = null;
      updatePresetButtons();
      if (valid) requestReprocess(200);
      else beginRun();
    });

    // 포맷
    els.format.addEventListener('change', function () {
      updateFormatUI();
      state.activePreset = null;
      updatePresetButtons();
      requestReprocess(0);
    });

    // 배경색
    els.bgColor.addEventListener('input', function () {
      els.bgHex.textContent = (els.bgColor.value || '#ffffff').toLowerCase();
      state.activePreset = null;
      updatePresetButtons();
      requestReprocess(160);
    });
    els.bgReset.addEventListener('click', function () {
      els.bgColor.value = '#ffffff';
      els.bgHex.textContent = '#ffffff';
      state.activePreset = null;
      updatePresetButtons();
      requestReprocess(160);
    });

    // 전체 동작
    els.zipBtn.addEventListener('click', downloadZip);
    els.clearBtn.addEventListener('click', clearAll);
  }

  function init() {
    document.documentElement.dataset.toolBusy = 'false';
    document.documentElement.dataset.toolPending = 'false';
    document.documentElement.dataset.toolRun = '0';
    state.webpSupported = detectWebpSupport();
    updateTargetUI();
    updateCustomSizeUI();
    updateFormatUI();
    updatePresetButtons();
    bindEvents();
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
