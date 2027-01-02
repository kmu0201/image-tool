/*
 * modudot 이미지 툴 — 아이폰 HEIC → JPG·PNG·WebP 변환기 화면 동작
 * ------------------------------------------------------------------
 *  · HEIC/HEIF 파일 추가(드래그 앤 드롭·파일 선택) · 형식·크기 검증
 *  · heic2any 디코더(vendor/heic2any.min.js)는 첫 HEIC 파일을 추가할 때 지연 로딩
 *  · 브라우저 안에서 JPG·PNG·WebP로 변환(Canvas 재인코딩) · 화질 조절
 *  · 결과 파일 재검사(EXIF·GPS·XMP·IPTC 없음) · 개별 다운로드 · ZIP 일괄 다운로드
 *
 *  사용자 입력·파일명은 textContent로만 DOM에 넣습니다.
 *  사진과 변환 결과는 기기 밖으로 나가지 않습니다.
 */
(function () {
  'use strict';

  var C = window.ImageToolCore;
  if (!C) {
    if (window.console) console.error('ImageToolCore를 불러오지 못했습니다.');
    return;
  }

  var $ = function (id) { return document.getElementById(id); };
  var DECODER_URL = './vendor/heic2any.min.js';

  var els = {
    dropzone: $('dropzone'),
    pickBtn: $('pick-btn'),
    fileInput: $('heic-file-input'),
    alert: $('alert'),
    webpWarning: $('webp-warning'),
    format: $('heic-format'),
    formatHint: $('heic-format-hint'),
    quality: $('heic-quality'),
    qualityValue: $('heic-quality-value'),
    qualityHint: $('heic-quality-hint'),
    qualityGroup: $('heic-quality-group'),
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
    processing: false,
    progress: { done: 0, total: 0 },
    progressMessage: '',
    runCount: 0
  };

  var processTimer = null;
  var activeToken = 0;
  var activeRun = false;
  var restartWanted = false;
  var decoderPromise = null;

  /* ------------------------------------------------------------------ */
  /* 작은 도우미                                                          */
  /* ------------------------------------------------------------------ */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function setDataset(key, value) {
    document.documentElement.dataset[key] = String(value);
  }

  function safeDisplayName(name) {
    return C.sanitizeFilename(name || '파일', '파일');
  }

  function appendTextWithSpinner(parent, text) {
    var sp = el('span', 'spinner');
    sp.setAttribute('aria-hidden', 'true');
    parent.appendChild(sp);
    parent.appendChild(document.createTextNode(text));
  }

  function showAlert(messages) {
    clearChildren(els.alert);
    if (!messages || !messages.length) {
      els.alert.hidden = true;
      return;
    }
    messages.forEach(function (msg) {
      if (msg && typeof msg === 'object' && msg.text) {
        var row = el('div', null, msg.text + ' ');
        if (msg.href) {
          var a = el('a', null, msg.linkLabel || msg.href);
          a.href = msg.href;
          row.appendChild(a);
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

  /* ------------------------------------------------------------------ */
  /* HEIC 디코더 지연 로딩                                                */
  /* ------------------------------------------------------------------ */

  function loadDecoder() {
    if (typeof window.heic2any === 'function') {
      setDataset('heicDecoder', 'ready');
      return Promise.resolve(window.heic2any);
    }
    if (decoderPromise) return decoderPromise;
    setDataset('heicDecoder', 'loading');
    decoderPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = DECODER_URL;
      s.async = true;
      s.onload = function () {
        if (typeof window.heic2any === 'function') {
          setDataset('heicDecoder', 'ready');
          resolve(window.heic2any);
        } else {
          decoderPromise = null;
          setDataset('heicDecoder', 'error');
          reject(new Error('HEIC 디코더를 초기화하지 못했습니다.'));
        }
      };
      s.onerror = function () {
        decoderPromise = null;
        setDataset('heicDecoder', 'error');
        reject(new Error('HEIC 디코더를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'));
      };
      document.head.appendChild(s);
    });
    return decoderPromise;
  }

  /* ------------------------------------------------------------------ */
  /* 설정                                                                 */
  /* ------------------------------------------------------------------ */

  function updateFormatUI() {
    var f = els.format.value;
    var supported = state.webpSupported;
    if (f === 'jpg') {
      els.formatHint.textContent = 'JPG로 변환합니다. 가장 널리 호환되고 화질 슬라이더가 적용됩니다.';
    } else if (f === 'png') {
      els.formatHint.textContent = 'PNG로 변환합니다. 무손실이라 화질 값이 적용되지 않으며 용량이 커집니다.';
    } else if (f === 'webp') {
      els.formatHint.textContent = supported
        ? 'WebP로 변환합니다. 화질 슬라이더가 적용되고 같은 화질에서 JPG보다 용량이 작습니다.'
        : '이 브라우저는 WebP 인코딩을 지원하지 않아 PNG로 자동 저장합니다.';
    }
    els.webpWarning.hidden = !(supported === false && f === 'webp');
  }

  function getSettings() {
    var q = parseInt(els.quality.value, 10);
    if (!Number.isFinite(q)) q = 82;
    q = Math.max(10, Math.min(100, q));
    return { format: els.format.value, quality: q };
  }

  /* ------------------------------------------------------------------ */
  /* 파일 추가 · 제거                                                      */
  /* ------------------------------------------------------------------ */

  function revokeItem(item) {
    if (!item) return;
    if (item.result && item.result.url) {
      URL.revokeObjectURL(item.result.url);
      item.result.url = null;
    }
  }

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var warnings = [];
    var added = 0;

    files.forEach(function (file) {
      var v = C.validateHeicFile({ name: file.name, type: file.type, size: file.size });
      if (!v.ok) {
        if (v.code === 'type') {
          warnings.push({
            text: safeDisplayName(file.name) + ': HEIC · HEIF(아이폰 사진) 파일만 추가할 수 있습니다. JPG·PNG 사진을 줄이려면',
            href: './index.html',
            linkLabel: '이미지 압축·변환기 →'
          });
        } else {
          warnings.push(safeDisplayName(file.name) + ': ' + v.message);
        }
        return;
      }
      state.items.push({
        id: state.nextId++,
        file: file,
        fileName: file.name || 'photo.heic',
        size: file.size,
        status: 'pending',
        error: '',
        result: null,
        originalWidth: null,
        originalHeight: null
      });
      added++;
    });

    showAlert(warnings);
    render();
    if (added) requestReprocess(0);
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
      document.documentElement.dataset.heicBusy = 'false';
      document.documentElement.dataset.heicPending = 'false';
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
    document.documentElement.dataset.heicBusy = 'false';
    document.documentElement.dataset.heicPending = 'false';
    showAlert([]);
    render();
  }

  /* ------------------------------------------------------------------ */
  /* 변환                                                                 */
  /* ------------------------------------------------------------------ */

  async function bitmapFromBlob(blob) {
    if (typeof createImageBitmap === 'function') {
      try {
        var bmp = await createImageBitmap(blob);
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
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || img.width;
        var h = img.naturalHeight || img.height;
        if (!w || !h) {
          URL.revokeObjectURL(url);
          reject(new Error('변환 결과 크기를 읽지 못했습니다.'));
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
        reject(new Error('변환 결과를 다시 읽지 못했습니다.'));
      };
      img.src = url;
    });
  }

  async function convertOne(item, token, settings) {
    if (token !== activeToken || state.items.indexOf(item) === -1) return;
    var decoded = null;
    try {
      var heic2any = await loadDecoder();
      if (token !== activeToken || state.items.indexOf(item) === -1) return;

      var inputBlob = new Blob([await item.file.arrayBuffer()], { type: 'image/heic' });
      if (token !== activeToken || state.items.indexOf(item) === -1) return;

      var out = await heic2any({ blob: inputBlob, toType: 'image/png', multiple: false });
      if (token !== activeToken || state.items.indexOf(item) === -1) return;
      var pngBlob = Array.isArray(out) ? out[0] : out;
      if (!pngBlob) throw new Error('HEIC 사진에서 이미지를 읽지 못했습니다.');

      decoded = await bitmapFromBlob(pngBlob);
      if (token !== activeToken || state.items.indexOf(item) === -1) return;
      item.originalWidth = decoded.width;
      item.originalHeight = decoded.height;

      var targetMime = C.pickOutputMime('image/png', settings.format, state.webpSupported);
      var blob;
      var actualMime;
      var fallbackNote = '';

      if (targetMime === 'image/png') {
        // 디코더가 만든 PNG는 무손실이고 메타데이터도 없으므로 그대로 사용
        blob = pngBlob;
        actualMime = 'image/png';
      } else {
        var canvas = document.createElement('canvas');
        canvas.width = decoded.width;
        canvas.height = decoded.height;
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas를 사용할 수 없어 변환하지 못했습니다.');
        if (targetMime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, decoded.width, decoded.height);
        }
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(decoded.source, 0, 0, decoded.width, decoded.height);
        blob = await canvasToBlob(canvas, targetMime, settings.quality / 100);
        if (token !== activeToken || state.items.indexOf(item) === -1) return;
        actualMime = C.normalizeMime(blob.type) || targetMime;
        if (targetMime === 'image/webp' && actualMime !== 'image/webp') {
          actualMime = C.normalizeMime(blob.type) || 'image/png';
          fallbackNote = 'WebP 인코딩을 지원하지 않아 ' + C.mimeLabel(actualMime) + '로 저장했습니다.';
        }
      }

      var outBytes = new Uint8Array(await blob.arrayBuffer());
      if (token !== activeToken || state.items.indexOf(item) === -1) return;
      var afterMeta = C.inspectImageMetadata(outBytes);
      var cleaned = afterMeta.supported && !afterMeta.hasPrivacyMetadata;
      var outputName = C.buildOutputFilename(item.fileName, actualMime, '');
      var newUrl = URL.createObjectURL(blob);
      if (item.result && item.result.url) URL.revokeObjectURL(item.result.url);

      item.result = {
        blob: blob,
        url: newUrl,
        name: outputName,
        size: blob.size,
        width: decoded.width,
        height: decoded.height,
        mime: actualMime,
        afterMeta: afterMeta,
        cleaned: cleaned,
        savings: C.computeSavingsPercent(item.size, blob.size),
        note: fallbackNote
      };
      item.status = 'done';
      item.error = '';
    } catch (err) {
      if (token !== activeToken || state.items.indexOf(item) === -1) return;
      if (item.result && item.result.url) URL.revokeObjectURL(item.result.url);
      item.result = null;
      item.status = 'error';
      item.error = 'HEIC 사진을 해석하지 못했습니다. 손상되었거나 지원하지 않는 HEIC/HEIF 형식일 수 있습니다.'
        + ((err && err.message) ? ' (' + err.message + ')' : '');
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
    document.documentElement.dataset.heicPending = 'true';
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
      document.documentElement.dataset.heicPending = 'false';
      document.documentElement.dataset.heicBusy = 'false';
      render();
      return;
    }
    var settings = getSettings();
    state.progressMessage = '';
    activeRun = true;
    restartWanted = false;
    var token = ++activeToken;
    state.processing = true;
    state.progress = { done: 0, total: state.items.length };
    state.runCount++;
    document.documentElement.dataset.heicPending = 'false';
    document.documentElement.dataset.heicRun = String(state.runCount);
    document.documentElement.dataset.heicBusy = 'true';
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
      await convertOne(item, token, settings);
      if (token !== activeToken) return;
      state.progress.done++;
      render();
    }
    if (token !== activeToken) return;

    state.processing = false;
    activeRun = false;
    document.documentElement.dataset.heicBusy = 'false';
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
      var zipName = C.sanitizeFilename('modudot-heic-' + stamp + '.zip', 'modudot-heic.zip');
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
    setDataset('heicDone', doneCount);

    els.emptyState.hidden = total > 0;
    els.clearBtn.disabled = total === 0;
    els.zipBtn.disabled = doneCount === 0 || state.processing;
    els.zipBtn.textContent = '⬇ ZIP 일괄 다운로드' + (doneCount ? ' (' + doneCount + '장)' : '');

    if (total === 0) {
      els.summary.textContent = '아직 추가된 사진이 없습니다.';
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
      }
      els.summary.textContent = parts.join(' · ');
    }

    if (state.processing) {
      els.progress.hidden = false;
      els.progress.textContent = '변환 중… ' + Math.min(state.progress.done, state.progress.total) + ' / ' + state.progress.total + '장';
    } else if (state.progressMessage) {
      els.progress.hidden = false;
      els.progress.textContent = state.progressMessage;
    } else {
      els.progress.hidden = true;
      els.progress.textContent = '';
    }
  }

  function addBadge(container, className, text) {
    var b = el('span', 'badge' + (className ? ' ' + className : ''), text);
    container.appendChild(b);
    return b;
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
    if (item.status === 'done' && item.result && item.result.url) {
      var img = el('img');
      img.src = item.result.url;
      img.alt = item.fileName + ' 변환 결과 미리보기';
      img.decoding = 'async';
      thumb.appendChild(img);
    } else {
      var label = el('span', 'thumb-label', 'HEIC');
      thumb.appendChild(label);
    }

    var main = el('div', 'file-main');

    var top = el('div', 'file-top');
    top.appendChild(el('p', 'file-name', item.fileName));
    var removeBtn = el('button', 'btn icon-btn', '✕');
    removeBtn.type = 'button';
    removeBtn.title = '목록에서 제거';
    removeBtn.setAttribute('aria-label', item.fileName + ' 목록에서 제거');
    removeBtn.addEventListener('click', function () { removeItem(item.id); });
    top.appendChild(removeBtn);
    main.appendChild(top);

    var badges = el('div', 'badges');
    if (item.status === 'processing') {
      var b = el('span', 'badge info');
      appendTextWithSpinner(b, '변환 중');
      badges.appendChild(b);
    } else if (item.status === 'error') {
      addBadge(badges, 'danger', '변환 오류');
    } else if (item.status === 'done' && item.result) {
      addBadge(badges, 'ok', '변환 완료');
      if (item.result.cleaned) addBadge(badges, 'ok', '메타데이터 없음');
      else addBadge(badges, 'warn', '메타데이터 남음');
    } else {
      addBadge(badges, 'info', '대기 중');
    }
    main.appendChild(badges);

    var stats = el('div', 'stats');

    var beforeBlock = el('div', 'stat-block before');
    beforeBlock.appendChild(el('span', 'stat-label', '원본 HEIC'));
    beforeBlock.appendChild(el('span', 'stat-value', item.originalWidth && item.originalHeight
      ? item.originalWidth + ' × ' + item.originalHeight + 'px'
      : '해상도 확인 중'));
    beforeBlock.appendChild(el('span', 'stat-sub', C.formatBytes(item.size) + ' · HEIC'));
    stats.appendChild(beforeBlock);

    var afterBlock = el('div', 'stat-block after');
    afterBlock.appendChild(el('span', 'stat-label', '변환 후'));
    if (item.status === 'done' && item.result) {
      var res = item.result;
      afterBlock.appendChild(el('span', 'stat-value', res.width + ' × ' + res.height + 'px'));
      afterBlock.appendChild(el('span', 'stat-sub', C.formatBytes(res.size) + ' · ' + C.mimeLabel(res.mime)));
      var savings = Number(res.savings) || 0;
      var pill;
      if (savings > 0.05) pill = el('span', 'savings-pill', savings.toFixed(1) + '% 절감');
      else if (savings < -0.05) pill = el('span', 'savings-pill is-increase', Math.abs(savings).toFixed(1) + '% 증가');
      else pill = el('span', 'savings-pill', '용량 동일');
      afterBlock.appendChild(pill);
    } else if (item.status === 'error') {
      afterBlock.appendChild(el('span', 'stat-value', '변환하지 못했습니다'));
      afterBlock.appendChild(el('span', 'stat-sub', '오류'));
    } else if (item.status === 'processing') {
      var val = el('span', 'stat-value');
      appendTextWithSpinner(val, '변환 중…');
      afterBlock.appendChild(val);
      afterBlock.appendChild(el('span', 'stat-sub', 'HEIC 디코딩 · 변환 · 메타데이터 제거 중'));
    } else {
      afterBlock.appendChild(el('span', 'stat-value', '대기 중'));
      afterBlock.appendChild(el('span', 'stat-sub', '곧 변환을 시작합니다'));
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

      var actions = el('div', 'file-actions');
      var dlBtn = el('button', 'btn tiny', '⬇ 다운로드');
      dlBtn.type = 'button';
      dlBtn.setAttribute('aria-label', item.fileName + ' 변환 결과 다운로드');
      dlBtn.addEventListener('click', function () { downloadItem(item); });
      actions.appendChild(dlBtn);
      var noteText = '저장 파일명: ' + res2.name;
      if (res2.note) noteText += ' · ' + res2.note;
      actions.appendChild(el('span', 'file-note', noteText));
      main.appendChild(actions);
    } else if (item.status === 'error') {
      main.appendChild(el('div', 'verify-line is-fail', '⚠️ ' + (item.error || 'HEIC 사진을 변환하지 못했습니다.')));
    } else if (item.status === 'processing') {
      main.appendChild(el('div', 'verify-line is-pending', '변환 후 결과 파일을 다시 검사해 위치정보·메타데이터가 없는지 확인합니다.'));
    }

    li.appendChild(thumb);
    li.appendChild(main);
    return li;
  }

  function renderList() {
    clearChildren(els.fileList);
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
    els.dropzone.addEventListener('click', function (e) {
      if (e.target === els.pickBtn || (e.target && e.target.closest && e.target.closest('#pick-btn'))) return;
      if (e.target && e.target.closest && e.target.closest('a')) return;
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

    els.format.addEventListener('change', function () {
      updateFormatUI();
      syncQualityUI();
      requestReprocess(0);
    });
    els.quality.addEventListener('input', function () {
      els.qualityValue.textContent = els.quality.value + '%';
      requestReprocess(160);
    });

    els.zipBtn.addEventListener('click', downloadZip);
    els.clearBtn.addEventListener('click', clearAll);
  }

  function init() {
    setDataset('heicBusy', 'false');
    setDataset('heicPending', 'false');
    setDataset('heicRun', '0');
    setDataset('heicDone', '0');
    setDataset('heicDecoder', 'idle');
    state.webpSupported = detectWebpSupport();
    updateFormatUI();
    syncQualityUI();
    bindEvents();
    render();
  }

  function syncQualityUI() {
    var isPng = els.format.value === 'png';
    els.quality.disabled = isPng;
    if (els.qualityGroup) els.qualityGroup.classList.toggle('is-disabled', isPng);
    els.qualityValue.textContent = isPng ? '무손실' : (els.quality.value + '%');
    if (els.qualityHint) {
      els.qualityHint.textContent = isPng
        ? 'PNG는 무손실 저장이라 화질 값이 적용되지 않습니다.'
        : 'JPG · WebP에 적용됩니다. PNG는 무손실 저장이라 화질 값이 적용되지 않습니다.';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
