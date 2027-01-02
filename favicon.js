/*
 * modudot 이미지 툴 — 파비콘 생성기 화면 동작 (favicon.html)
 * ------------------------------------------------------------------
 *  · 이미지 열기(드래그 앤 드롭·파일 선택) · 정사각형으로 리사이즈
 *  · 16 / 32 / 48 / 180 / 192 / 512px PNG 세트 + favicon.ico(16·32·48 멀티 프레임)
 *  · 배경 투명/색상 · 여백 조절
 *  · <link> HTML 복붙 코드 생성 · 개별 다운로드 · 전체 ZIP 다운로드
 *
 *  사용자 입력·파일명은 textContent로만 DOM에 넣습니다.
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

  var FAV_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
  var SIZES = [
    { size: 16, name: 'favicon-16x16.png' },
    { size: 32, name: 'favicon-32x32.png' },
    { size: 48, name: 'favicon-48x48.png' },
    { size: 180, name: 'apple-touch-icon.png' },
    { size: 192, name: 'android-chrome-192x192.png' },
    { size: 512, name: 'android-chrome-512x512.png' }
  ];
  var ICO_SIZES = [16, 32, 48];
  var ICO_NAME = 'favicon.ico';
  var COLOR_NAMES = { '#ffffff': '흰색', '#000000': '검정', '#808080': '회색' };

  var els = {
    dropzone: $('dropzone'),
    pickBtn: $('pick-btn'),
    fileInput: $('fav-file-input'),
    alert: $('alert'),
    webpWarning: $('webp-warning'),
    workspace: $('fav-workspace'),
    fileName: $('fav-file-name'),
    changeImageBtn: $('fav-change-image-btn'),
    badges: $('fav-badges'),
    transparent: $('fav-transparent'),
    bgColor: $('fav-bg-color'),
    bgHex: $('fav-bg-hex'),
    bgGroup: $('fav-bg-group'),
    swatches: Array.prototype.slice.call(document.querySelectorAll('.fav-swatch')),
    padding: $('fav-padding'),
    paddingValue: $('fav-padding-value'),
    summary: $('fav-summary'),
    grid: $('fav-grid'),
    zipBtn: $('fav-zip-btn'),
    code: $('fav-code'),
    copyBtn: $('fav-copy-btn'),
    copyStatus: $('fav-copy-status'),
    resultVerify: $('fav-result-verify')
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
    preMeta: null,
    preMetaFailed: false,
    options: { transparent: true, bgColor: '#ffffff', padding: 0 },
    outputs: [],       // [{name, size, blob, url, bytes, dim}]
    ico: null,         // {name, blob, url, bytes, dim}
    code: '',
    gen: 0,
    regenerateTimer: null,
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
      return canvas.toDataURL('image/webp').indexOf('image/webp') >= 0;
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

  function canvasToBlob(canvas, mime) {
    return new Promise(function (resolve, reject) {
      try {
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('PNG로 저장하지 못했습니다.'));
        }, mime);
      } catch (e) {
        reject(e);
      }
    });
  }

  function triggerDownload(url, filename) {
    var a = document.createElement('a');
    a.href = url;
    a.download = C.sanitizeFilename(filename || 'favicon', 'favicon');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ------------------------------------------------------------------ */
  /* 정사각형 렌더링 · ICO 생성                                           */
  /* ------------------------------------------------------------------ */

  // 512px 마스터 캔버스: 이미지를 정사각형 안에 비율 유지(contain)로 배치
  function buildMaster() {
    var master = document.createElement('canvas');
    master.width = 512;
    master.height = 512;
    var ctx = master.getContext('2d');
    if (!ctx) return null;
    if (!state.options.transparent) {
      ctx.fillStyle = state.options.bgColor;
      ctx.fillRect(0, 0, 512, 512);
    }
    var pad = Math.round(512 * (state.options.padding / 100));
    var inner = Math.max(1, 512 - pad * 2);
    var scale = Math.min(inner / state.width, inner / state.height);
    var dw = Math.max(1, Math.round(state.width * scale));
    var dh = Math.max(1, Math.round(state.height * scale));
    var dx = Math.round((512 - dw) / 2);
    var dy = Math.round((512 - dh) / 2);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.img, dx, dy, dw, dh);
    return master;
  }

  function renderSize(master, size) {
    var canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, size, size);
    if (size === 512) {
      ctx.drawImage(master, 0, 0);
    } else {
      ctx.drawImage(master, 0, 0, 512, 512, 0, 0, size, size);
    }
    return canvas;
  }

  // PNG 데이터를 담은 표준 ICO(멀티 프레임, Windows Vista 이상·모든 최신 브라우저 지원)
  function buildIco(entries) {
    var count = entries.length;
    var headerLen = 6 + 16 * count;
    var total = headerLen;
    entries.forEach(function (e) { total += e.bytes.length; });
    var out = new Uint8Array(total);
    var dv = new DataView(out.buffer);
    dv.setUint16(0, 0, true);     // reserved
    dv.setUint16(2, 1, true);     // type = icon
    dv.setUint16(4, count, true); // image count
    var offset = headerLen;
    entries.forEach(function (e, i) {
      var o = 6 + 16 * i;
      out[o] = e.size >= 256 ? 0 : e.size;      // width
      out[o + 1] = e.size >= 256 ? 0 : e.size;  // height
      out[o + 2] = 0;                            // color palette
      out[o + 3] = 0;                            // reserved
      dv.setUint16(o + 4, 1, true);              // planes
      dv.setUint16(o + 6, 32, true);             // bits per pixel
      dv.setUint32(o + 8, e.bytes.length, true); // bytes in resource
      dv.setUint32(o + 12, offset, true);        // offset
      out.set(e.bytes, offset);
      offset += e.bytes.length;
    });
    return out;
  }

  function buildCode() {
    var lines = [];
    lines.push('<link rel="icon" href="/' + ICO_NAME + '" sizes="any">');
    SIZES.forEach(function (s) {
      if (s.name === 'apple-touch-icon.png') {
        lines.push('<link rel="apple-touch-icon" sizes="' + s.size + 'x' + s.size + '" href="/' + s.name + '">');
      } else {
        lines.push('<link rel="icon" type="image/png" sizes="' + s.size + 'x' + s.size + '" href="/' + s.name + '">');
      }
    });
    return lines.join('\n');
  }

  function revokeOutputs() {
    state.outputs.forEach(function (o) { if (o.url) URL.revokeObjectURL(o.url); });
    if (state.ico && state.ico.url) URL.revokeObjectURL(state.ico.url);
    state.outputs = [];
    state.ico = null;
  }

  async function regenerate() {
    if (!state.img) return;
    var master = buildMaster();
    if (!master) return;
    var gen = ++state.gen;
    setDataset('favReady', 'false');
    try {
      var outputs = [];
      var icoEntries = [];
      for (var i = 0; i < SIZES.length; i++) {
        var item = SIZES[i];
        var canvas = renderSize(master, item.size);
        var blob = await canvasToBlob(canvas, 'image/png');
        var bytes = new Uint8Array(await blob.arrayBuffer());
        outputs.push({
          name: item.name,
          size: item.size,
          dim: item.size + 'x' + item.size,
          blob: blob,
          bytes: bytes,
          url: URL.createObjectURL(blob)
        });
        if (ICO_SIZES.indexOf(item.size) !== -1) {
          icoEntries.push({ size: item.size, bytes: bytes });
        }
      }
      if (gen !== state.gen) {
        outputs.forEach(function (o) { URL.revokeObjectURL(o.url); });
        return;
      }
      icoEntries.sort(function (a, b) { return a.size - b.size; });
      var icoBytes = buildIco(icoEntries);
      var icoBlob = new Blob([icoBytes], { type: 'image/x-icon' });
      var ico = {
        name: ICO_NAME,
        size: 0,
        dim: icoEntries.map(function (e) { return e.size; }).join('/') + 'px',
        blob: icoBlob,
        bytes: icoBytes,
        url: URL.createObjectURL(icoBlob)
      };

      revokeOutputs();
      state.outputs = outputs;
      state.ico = ico;
      state.code = buildCode();
      state.paddingBg = state.options.padding;
      renderGrid();
      renderSummary();
      els.code.value = state.code;
      setDataset('favCount', String(outputs.length + 1));
      setDataset('favGen', String(gen));
      setDataset('favCodeReady', 'true');
      setDataset('favReady', 'true');
      syncControls();
    } catch (err) {
      showAlert(['파비콘을 만들지 못했습니다: ' + ((err && err.message) ? err.message : '알 수 없는 오류')]);
    }
  }

  function scheduleRegenerate(immediate) {
    if (!state.img) return;
    if (state.regenerateTimer) {
      window.clearTimeout(state.regenerateTimer);
      state.regenerateTimer = null;
    }
    if (immediate) {
      regenerate();
      return;
    }
    state.regenerateTimer = window.setTimeout(function () {
      state.regenerateTimer = null;
      regenerate();
    }, 140);
  }

  /* ------------------------------------------------------------------ */
  /* 화면 표시                                                            */
  /* ------------------------------------------------------------------ */

  function allFiles() {
    if (!state.ico) return [];
    var list = [];
    var icoInserted = false;
    state.outputs.forEach(function (o) {
      list.push(o);
      if (!icoInserted && o.size === 48) {
        list.push(state.ico);
        icoInserted = true;
      }
    });
    if (!icoInserted) list.push(state.ico);
    return list;
  }

  function renderGrid() {
    clearChildren(els.grid);
    allFiles().forEach(function (f) {
      var isIco = f === state.ico;
      var item = el('div', 'fav-item');
      item.setAttribute('data-file', f.name);
      var thumb = el('div', 'fav-thumb');
      var img = document.createElement('img');
      img.src = f.url;
      img.alt = f.name + ' 미리보기';
      img.width = Math.min(76, Math.max(16, Math.round(f.size || 48)));
      img.height = img.width;
      thumb.appendChild(img);
      item.appendChild(thumb);
      item.appendChild(el('div', 'fav-name', f.name));
      item.appendChild(el('div', 'fav-meta', (isIco ? 'ICO · ' + f.dim : f.size + '×' + f.size + 'px') + ' · ' + C.formatBytes(f.blob.size)));
      var btn = el('button', 'btn tiny fav-dl', isIco ? '⬇ favicon.ico 저장' : '⬇ PNG 저장');
      btn.type = 'button';
      btn.setAttribute('data-download', f.name);
      btn.addEventListener('click', function () {
        triggerDownload(f.url, f.name);
      });
      item.appendChild(btn);
      els.grid.appendChild(item);
    });
  }

  function renderSummary() {
    if (!state.ico) return;
    var total = 0;
    allFiles().forEach(function (f) { total += f.blob.size; });
    els.summary.textContent = '파일 ' + (state.outputs.length + 1) + '개 · 전체 ' + C.formatBytes(total)
      + ' — PNG ' + SIZES.map(function (s) { return s.size; }).join('·') + 'px + favicon.ico(16·32·48px 멀티 프레임). '
      + '배경 ' + (state.options.transparent ? '투명' : state.options.bgColor) + ' · 여백 ' + state.options.padding + '%';
    if (els.resultVerify) {
      els.resultVerify.className = 'verify-line';
      els.resultVerify.textContent = '✅ 7개 파일을 모두 이 브라우저 안에서 만들었습니다. 서버로 전송된 이미지·파일은 없습니다.';
    }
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
    if (state.width === state.height) list.push({ text: '정사각형 원본', cls: 'badge ok' });
    else list.push({ text: '정사각형으로 비율 유지 배치', cls: 'badge warn' });
    if (state.width < 512 || state.height < 512) list.push({ text: '512px 미만 — 큰 아이콘은 다소 흐릴 수 있음', cls: 'badge warn' });
    var m = state.preMeta;
    if (m && m.supported && m.hasPrivacyMetadata) list.push({ text: '원본 메타데이터 있음 — 결과물은 새로 그림', cls: 'badge' });
    list.forEach(function (b) {
      els.badges.appendChild(el('span', b.cls, b.text));
    });
  }

  function setBgColor(color) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(color || ''))) return;
    var c = String(color).toLowerCase();
    state.options.bgColor = c;
    els.bgColor.value = c;
    els.bgHex.textContent = c + (COLOR_NAMES[c] ? ' (' + COLOR_NAMES[c] + ')' : '');
    els.swatches.forEach(function (btn) {
      var on = btn.getAttribute('data-color') === c;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    scheduleRegenerate(false);
  }

  function syncControls() {
    var hasImage = !!state.img;
    els.zipBtn.disabled = !hasImage || !state.ico;
    els.copyBtn.disabled = !hasImage || !state.code;
    els.transparent.disabled = !hasImage;
    els.bgColor.disabled = !hasImage || state.options.transparent;
    els.swatches.forEach(function (btn) { btn.disabled = !hasImage || state.options.transparent; });
    if (els.bgGroup) els.bgGroup.classList.toggle('is-disabled', state.options.transparent);
    els.padding.disabled = !hasImage;
    if (els.webpWarning) els.webpWarning.hidden = state.webpSupported;
  }

  /* ------------------------------------------------------------------ */
  /* 파일 열기 · 닫기                                                     */
  /* ------------------------------------------------------------------ */

  function disposeCurrent() {
    revokeOutputs();
    if (state.img && state.closeImage) {
      try { state.closeImage(); } catch (e) {}
    }
    state.img = null;
    state.closeImage = null;
    state.code = '';
  }

  async function loadFile(file) {
    if (!file || state.loading) return;
    var v = C.validateImageFile({ name: file.name, type: file.type, size: file.size });
    if (!v.ok) {
      showAlert([safeDisplayName(file.name) + ': ' + v.message]);
      return;
    }
    if (FAV_MIMES.indexOf(v.mime) === -1) {
      showAlert([safeDisplayName(file.name) + ': 이 페이지는 JPG · PNG · WebP 사진만 열 수 있습니다. 다른 형식은 압축·변환기에서 JPG나 PNG로 바꾼 뒤 이용하세요.']);
      return;
    }

    state.loading = true;
    setDataset('favReady', 'false');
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

      // JPG는 투명 배경을 기본으로 끄고 흰 배경으로 시작한다.
      state.options = {
        transparent: v.mime !== 'image/jpeg',
        bgColor: '#ffffff',
        padding: 0
      };
      els.transparent.checked = state.options.transparent;
      els.bgColor.value = state.options.bgColor;
      els.bgHex.textContent = state.options.bgColor + ' (흰색)';
      els.padding.value = '0';
      els.paddingValue.textContent = '0%';
      els.swatches.forEach(function (btn) {
        var on = btn.getAttribute('data-color') === state.options.bgColor;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });

      showAlert([]);
      els.dropzone.hidden = true;
      els.workspace.hidden = false;
      renderFileInfo();
      renderBadges();
      syncControls();
      await regenerate();

      if (window.innerWidth < 960 && els.workspace.scrollIntoView) {
        try { els.workspace.scrollIntoView({ block: 'start' }); } catch (e) {}
      }
    } catch (err) {
      showAlert(['이미지를 열지 못했습니다: ' + ((err && err.message) ? err.message : '지원하지 않는 형식이거나 손상된 파일일 수 있습니다.')]);
      setDataset('favReady', state.img ? 'true' : 'false');
    } finally {
      state.loading = false;
      syncControls();
    }
  }

  /* ------------------------------------------------------------------ */
  /* ZIP · 복사                                                           */
  /* ------------------------------------------------------------------ */

  function handleZip() {
    if (!state.ico || !state.outputs.length) return;
    var entries = [];
    var used = {};
    allFiles().forEach(function (f) {
      var name = C.ensureUniqueName(C.sanitizeFilename(f.name, 'icon'), used, 120);
      entries.push({ name: name, bytes: f.bytes });
    });
    var zipBlob = C.createZipBlob(entries, { date: new Date() });
    var d = new Date();
    var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var stamp = d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
    var zipName = C.sanitizeFilename('modudot-favicon-' + stamp + '.zip', 'modudot-favicon.zip');
    var url = URL.createObjectURL(zipBlob);
    setDataset('favZip', zipName);
    triggerDownload(url, zipName);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  async function handleCopy() {
    if (!state.code) return;
    var ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(state.code);
        ok = true;
      }
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      try {
        els.code.focus();
        els.code.select();
        ok = document.execCommand('copy');
      } catch (e) {
        ok = false;
      }
    }
    els.copyStatus.textContent = ok ? '복사됨 ✓ — <head> 안에 붙여 넣으세요.' : '복사하지 못했습니다 — 코드 상자를 직접 선택해 복사하세요.';
    setDataset('favCopy', ok ? 'ok' : 'fail');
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

    els.transparent.addEventListener('change', function () {
      state.options.transparent = !!els.transparent.checked;
      syncControls();
      scheduleRegenerate(false);
    });
    els.bgColor.addEventListener('input', function () {
      setBgColor(els.bgColor.value);
    });
    els.swatches.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setBgColor(btn.getAttribute('data-color'));
      });
    });
    els.padding.addEventListener('input', function () {
      state.options.padding = clamp(parseInt(els.padding.value, 10) || 0, 0, 20);
      els.paddingValue.textContent = state.options.padding + '%';
      scheduleRegenerate(false);
    });

    els.zipBtn.addEventListener('click', handleZip);
    els.copyBtn.addEventListener('click', handleCopy);
  }

  function init() {
    state.webpSupported = detectWebpSupport();
    setDataset('favReady', 'false');
    setDataset('favGen', '0');
    setDataset('favCount', '0');
    setDataset('favCodeReady', 'false');
    setDataset('favCopy', '');
    els.paddingValue.textContent = '0%';
    els.bgHex.textContent = '#ffffff (흰색)';
    bindEvents();
    syncControls();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
