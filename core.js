/*
 * modudot 이미지 툴 — 순수 함수 코어
 * ------------------------------------------------------------------
 *  · EXIF / GPS / PNG 텍스트·eXIf / WebP EXIF·XMP 청크 검사
 *  · 파일명 정리 · 출력 파일명 생성
 *  · 크기 제한 계산 · 포맷 선택
 *  · 무압축(STORE) ZIP 생성 (외부 라이브러리 없음)
 *
 *  모든 함수는 브라우저 안에서만 동작하며 어떤 값도 서버로 보내지 않습니다.
 *  브라우저(globalThis.ImageToolCore)와 테스트(Node module.exports)에서 함께 씁니다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ImageToolCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_FILE_BYTES = 50 * 1024 * 1024;
  var ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'];
  var EXT_TO_MIME = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jfif: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    avif: 'image/avif'
  };
  var MIME_TO_EXT = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
  };
  var HEIC_EXTENSIONS = ['heic', 'heif', 'hif'];
  var HEIC_MIMES = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'];
  var TARGET_PRESETS_KB = [100, 200, 500, 1024];
  var MIN_TARGET_KB = 1;
  var MAX_TARGET_KB = 20480;
  var SHEET_4X6 = {
    id: '4x6',
    name: '4×6인치 (10×15cm)',
    wCm: 10.16,
    hCm: 15.24,
    dpi: 300,
    width: 1200,
    height: 1800,
    margin: 30,
    gap: 12
  };
  var ID_PHOTO_SPECS = [
    { id: 'passport', name: '여권', wCm: 3.5, hCm: 4.5, dpi: 300, width: 413, height: 531, desc: '3.5×4.5cm · 300dpi · 413×531px' },
    { id: 'half', name: '반명함', wCm: 3, hCm: 4, dpi: 300, width: 354, height: 472, desc: '3×4cm · 300dpi · 354×472px' },
    { id: 'license', name: '운전면허', wCm: 3.5, hCm: 4.5, dpi: 300, width: 413, height: 531, desc: '3.5×4.5cm · 300dpi · 413×531px' },
    { id: 'resident', name: '주민등록증', wCm: 3.5, hCm: 4.5, dpi: 300, width: 413, height: 531, desc: '3.5×4.5cm · 300dpi · 413×531px' },
    { id: 'resume', name: '이력서', wCm: 3, hCm: 4, dpi: 300, width: 354, height: 472, desc: '3×4cm · 300dpi · 354×472px' }
  ];
  var ORIENTATION_LABELS = {
    1: '정상',
    2: '좌우 반전',
    3: '180° 회전',
    4: '상하 반전',
    5: '90° 회전 후 좌우 반전',
    6: '시계 방향 90° 회전',
    7: '90° 회전 후 상하 반전',
    8: '시계 반대 방향 90° 회전'
  };

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    throw new TypeError('Uint8Array 또는 ArrayBuffer가 필요합니다.');
  }

  function normalizeMime(mime) {
    var m = String(mime || '').trim().toLowerCase();
    if (m === 'image/jpg' || m === 'image/pjpeg') return 'image/jpeg';
    if (m === 'image/x-png') return 'image/png';
    return m;
  }

  function extensionForMime(mime) {
    return MIME_TO_EXT[normalizeMime(mime)] || '';
  }

  function mimeLabel(mime) {
    var m = normalizeMime(mime);
    if (m === 'image/jpeg') return 'JPG';
    if (m === 'image/png') return 'PNG';
    if (m === 'image/webp') return 'WebP';
    if (m === 'image/gif') return 'GIF';
    if (m === 'image/bmp') return 'BMP';
    if (m === 'image/avif') return 'AVIF';
    return m ? m.replace('image/', '').toUpperCase() : '이미지';
  }

  /* ------------------------------------------------------------------ */
  /* 파일 검증 · 이름 정리                                               */
  /* ------------------------------------------------------------------ */

  function validateImageFile(fileInfo) {
    var info = fileInfo || {};
    var name = String(info.name || '');
    var type = normalizeMime(info.type);
    var size = Number(info.size);

    if (!Number.isFinite(size) || size <= 0) {
      return { ok: false, code: 'empty', message: '비어 있는 파일입니다.' };
    }
    if (size > MAX_FILE_BYTES) {
      return {
        ok: false,
        code: 'too_large',
        message: '50MB를 넘는 파일은 처리할 수 없습니다. (최대 50MB/장)'
      };
    }
    var extMatch = name.match(/\.([a-z0-9]+)$/i);
    var ext = extMatch ? extMatch[1].toLowerCase() : '';
    var mimeFromExt = EXT_TO_MIME[ext] || null;

    if (type === 'image/svg+xml' || ext === 'svg') {
      return { ok: false, code: 'unsupported', message: 'SVG 벡터 이미지는 지원하지 않습니다.' };
    }
    if (HEIC_MIMES.indexOf(type) !== -1 || HEIC_EXTENSIONS.indexOf(ext) !== -1) {
      return {
        ok: false,
        code: 'heic',
        message: 'HEIC/HEIF(아이폰 사진)는 이 페이지에서 바로 열지 않습니다. HEIC 변환기(heic.html)에서 JPG·PNG·WebP로 바꿔 주세요.'
      };
    }
    var mimeOk = ALLOWED_MIMES.indexOf(type) !== -1;
    var extOk = !!mimeFromExt;

    if (!mimeOk && !extOk) {
      return {
        ok: false,
        code: 'type',
        message: 'JPG · PNG · WebP · GIF · BMP · AVIF 이미지 파일만 지원합니다.'
      };
    }
    if (!mimeOk && !extOk) return { ok: false, code: 'type', message: '지원하지 않는 파일 형식입니다.' };

    var mime = mimeOk ? type : mimeFromExt;
    return { ok: true, mime: mime, ext: ext };
  }

  function sanitizeFilename(name, fallback) {
    var fb = fallback || 'image';
    var raw = String(name == null ? '' : name);
    // 경로 구분자·제어문자·양방향 제어문자 제거, 마지막 경로 요소만 사용
    raw = raw.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '');
    raw = raw.split(/[\\/]/).pop() || '';
    raw = raw.trim();
    // 윈도우·macOS·리눅스에서 문제를 일으키는 문자 치환
    raw = raw.replace(/[<>:"\\|?*]/g, '_');
    raw = raw.replace(/\s+/g, ' ');
    raw = raw.replace(/^\.+/, '').replace(/[. ]+$/g, '');
    if (!raw) raw = fb;

    var extMatch = raw.match(/(\.[A-Za-z0-9]{1,8})$/);
    var ext = extMatch ? extMatch[1].toLowerCase() : '';
    var base = ext ? raw.slice(0, -extMatch[1].length) : raw;
    if (!base) base = fb;
    if (base.length > 96) base = base.slice(0, 96).replace(/[. ]+$/g, '') || fb;
    var out = base + ext;
    if (out.length > 120) out = out.slice(0, 120);
    return out || fb;
  }

  function buildOutputFilename(originalName, mime, suffix) {
    var clean = sanitizeFilename(originalName, 'image');
    var extMatch = clean.match(/\.([a-z0-9]{2,5})$/i);
    var base = clean;
    if (extMatch && (EXT_TO_MIME[extMatch[1].toLowerCase()] || HEIC_EXTENSIONS.indexOf(extMatch[1].toLowerCase()) !== -1)) {
      base = clean.slice(0, -extMatch[0].length);
    }
    var sfx = String(suffix || '');
    if (sfx) {
      // 같은 접미사가 이미 붙어 있으면 중복으로 붙이지 않음
      var lowerBase = base.toLowerCase();
      var lowerSfx = sfx.toLowerCase();
      if (lowerBase.length > lowerSfx.length && lowerBase.slice(-lowerSfx.length) === lowerSfx) {
        base = base.slice(0, -sfx.length);
      }
    }
    var ext = extensionForMime(mime) || 'img';
    var maxBase = Math.max(1, 96 - sfx.length - ext.length - 1);
    if (base.length > maxBase) base = base.slice(0, maxBase).replace(/[. ]+$/g, '') || 'image';
    return sanitizeFilename(base + sfx + '.' + ext, 'image.' + ext);
  }

  function ensureUniqueName(name, usedLower, maxLength) {
    var limit = maxLength || 120;
    var original = String(name || 'file');
    var key = original.toLowerCase();
    if (!usedLower || typeof usedLower.has !== 'function') {
      return original;
    }
    if (!usedLower.has(key)) {
      usedLower.add(key);
      return original;
    }
    var dot = original.lastIndexOf('.');
    var base = dot > 0 ? original.slice(0, dot) : original;
    var ext = dot > 0 ? original.slice(dot) : '';
    for (var i = 1; i < 10000; i++) {
      var suffix = ' (' + i + ')';
      var cut = Math.max(1, limit - suffix.length - ext.length);
      var candidate = base.slice(0, cut) + suffix + ext;
      var ck = candidate.toLowerCase();
      if (!usedLower.has(ck)) {
        usedLower.add(ck);
        return candidate;
      }
    }
    var fallback = 'file-' + Date.now() + ext;
    usedLower.add(fallback.toLowerCase());
    return fallback;
  }

  /* ------------------------------------------------------------------ */
  /* 크기 · 포맷 · 표시 도우미                                           */
  /* ------------------------------------------------------------------ */

  function computeOutputSize(width, height, maxDim) {
    var w = Math.max(1, Math.round(Number(width) || 0));
    var h = Math.max(1, Math.round(Number(height) || 0));
    var limit = Number(maxDim);
    if (!Number.isFinite(limit) || limit <= 0) return { width: w, height: h, scaled: false };
    var longest = Math.max(w, h);
    if (longest <= limit) return { width: w, height: h, scaled: false };
    var scale = limit / longest;
    return {
      width: Math.max(1, Math.round(w * scale)),
      height: Math.max(1, Math.round(h * scale)),
      scaled: true
    };
  }

  function fallbackMimeForWebp(sourceMime) {
    var s = normalizeMime(sourceMime);
    if (s === 'image/png' || s === 'image/gif' || s === 'image/webp' || s === 'image/bmp') {
      return 'image/png';
    }
    return 'image/jpeg';
  }

  function pickOutputMime(sourceMime, choice, webpSupported) {
    var src = normalizeMime(sourceMime);
    var pick = String(choice || 'original').toLowerCase();
    if (pick === 'original') {
      if (src === 'image/jpeg' || src === 'image/png' || src === 'image/webp') return src;
      return 'image/png';
    }
    if (pick === 'jpg' || pick === 'jpeg' || pick === 'image/jpeg') return 'image/jpeg';
    if (pick === 'png' || pick === 'image/png') return 'image/png';
    if (pick === 'webp' || pick === 'image/webp') {
      return webpSupported ? 'image/webp' : fallbackMimeForWebp(src);
    }
    return src === 'image/jpeg' || src === 'image/png' || src === 'image/webp' ? src : 'image/png';
  }

  /* ------------------------------------------------------------------ */
  /* 목표 용량 압축 도우미                                               */
  /* ------------------------------------------------------------------ */

  function bytesFromKB(kb) {
    var n = Number(kb);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 1024);
  }

  function validateTargetKB(kb) {
    var n = Number(kb);
    if (!Number.isFinite(n) || Math.floor(n) !== n || n < MIN_TARGET_KB || n > MAX_TARGET_KB) {
      return { ok: false, message: '목표 용량은 ' + MIN_TARGET_KB + '~' + MAX_TARGET_KB + 'KB 사이의 정수로 입력해 주세요.' };
    }
    return { ok: true, kb: n, bytes: n * 1024 };
  }

  function targetLabel(kb) {
    var n = Number(kb);
    if (!Number.isFinite(n) || n <= 0) return '';
    n = Math.round(n);
    if (n >= 1024 && n % 1024 === 0) {
      var mb = n / 1024;
      return (Math.floor(mb) === mb ? mb : mb.toFixed(1)) + 'MB';
    }
    return n + 'KB';
  }

  function targetSuffix(kb) {
    var n = Number(kb);
    if (!Number.isFinite(n) || n <= 0) return '';
    n = Math.round(n);
    if (n >= 1024 && n % 1024 === 0) return '-' + (n / 1024) + 'mb';
    return '-' + n + 'kb';
  }

  // 목표 용량 압축은 손실 압축(JPG·WebP)에서만 동작합니다.
  function pickTargetMime(sourceMime, formatChoice, webpSupported) {
    var pick = String(formatChoice || '').toLowerCase();
    if (pick === 'webp' || pick === 'image/webp') {
      return webpSupported ? 'image/webp' : 'image/jpeg';
    }
    if (pick === 'original' && normalizeMime(sourceMime) === 'image/webp' && webpSupported) {
      return 'image/webp';
    }
    return 'image/jpeg';
  }

  // 현재 인코딩 크기(sizeBytes)가 목표(targetBytes)를 넘을 때 다음 해상도 배율
  // (픽셀 수가 대략 면적에 비례한다고 보고 sqrt 비율에 안전 여유를 곱한다)
  function downscaleFactor(sizeBytes, targetBytes) {
    var s = Number(sizeBytes);
    var t = Number(targetBytes);
    if (!Number.isFinite(s) || !Number.isFinite(t) || s <= 0 || t <= 0 || s <= t) return 1;
    var f = Math.sqrt(t / s) * 0.96;
    return Math.max(0.4, Math.min(0.9, f));
  }

  /* ------------------------------------------------------------------ */
  /* 증명사진 규격 · 4×6 인화 시트 배치                                   */
  /* ------------------------------------------------------------------ */

  function getIdPhotoSpec(id) {
    for (var i = 0; i < ID_PHOTO_SPECS.length; i++) {
      if (ID_PHOTO_SPECS[i].id === id) return ID_PHOTO_SPECS[i];
    }
    return ID_PHOTO_SPECS[0];
  }

  function computeSheetLayout(photoW, photoH, options) {
    var opts = options || {};
    var sw = Number(opts.sheetWidth) || SHEET_4X6.width;
    var sh = Number(opts.sheetHeight) || SHEET_4X6.height;
    var margin = opts.margin == null ? SHEET_4X6.margin : Number(opts.margin);
    var gap = opts.gap == null ? SHEET_4X6.gap : Number(opts.gap);
    var pw = Math.max(1, Math.round(Number(photoW) || 1));
    var ph = Math.max(1, Math.round(Number(photoH) || 1));
    var cols = Math.floor((sw - 2 * margin + gap) / (pw + gap));
    var rows = Math.floor((sh - 2 * margin + gap) / (ph + gap));
    cols = Math.max(0, cols);
    rows = Math.max(0, rows);
    var totalW = cols * pw + Math.max(0, cols - 1) * gap;
    var totalH = rows * ph + Math.max(0, rows - 1) * gap;
    var offsetX = Math.round((sw - totalW) / 2);
    var offsetY = Math.round((sh - totalH) / 2);
    var cells = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        cells.push({
          x: offsetX + c * (pw + gap),
          y: offsetY + r * (ph + gap),
          width: pw,
          height: ph
        });
      }
    }
    return {
      sheetWidth: sw,
      sheetHeight: sh,
      cols: cols,
      rows: rows,
      count: cells.length,
      offsetX: offsetX,
      offsetY: offsetY,
      totalWidth: totalW,
      totalHeight: totalH,
      cells: cells
    };
  }

  /* ------------------------------------------------------------------ */
  /* HEIC · HEIF 파일 검증                                               */
  /* ------------------------------------------------------------------ */

  function fileExtension(name) {
    var m = String(name || '').match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function isHeicFile(fileInfo) {
    var info = fileInfo || {};
    if (HEIC_MIMES.indexOf(normalizeMime(info.type)) !== -1) return true;
    return HEIC_EXTENSIONS.indexOf(fileExtension(info.name)) !== -1;
  }

  function validateHeicFile(fileInfo) {
    var info = fileInfo || {};
    var size = Number(info.size);
    if (!Number.isFinite(size) || size <= 0) {
      return { ok: false, code: 'empty', message: '비어 있는 파일입니다.' };
    }
    if (size > MAX_FILE_BYTES) {
      return { ok: false, code: 'too_large', message: '50MB를 넘는 파일은 변환할 수 없습니다. (최대 50MB/장)' };
    }
    if (!isHeicFile(info)) {
      return { ok: false, code: 'type', message: 'HEIC · HEIF(아이폰 사진) 파일만 추가할 수 있습니다.' };
    }
    return { ok: true, mime: 'image/heic' };
  }

  function computeSavingsPercent(beforeBytes, afterBytes) {
    var b = Number(beforeBytes);
    var a = Number(afterBytes);
    if (!Number.isFinite(b) || !Number.isFinite(a) || b <= 0) return 0;
    return Math.round((1 - a / b) * 1000) / 10;
  }

  function formatBytes(bytes) {
    var n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 1024) return Math.round(n) + ' B';
    var kb = n / 1024;
    if (kb < 1024) {
      return kb.toFixed(kb < 10 ? 2 : kb < 100 ? 1 : 0) + ' KB';
    }
    var mb = kb / 1024;
    return mb.toFixed(mb < 10 ? 2 : mb < 100 ? 1 : 0) + ' MB';
  }

  function formatExifDate(value) {
    var s = String(value || '').trim();
    if (!s) return '';
    var m = s.match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return s;
    return m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] + (m[6] ? ':' + m[6] : '');
  }

  function orientationLabel(value) {
    var n = Number(value) || 1;
    return ORIENTATION_LABELS[n] || ('방향 ' + n);
  }

  /* ------------------------------------------------------------------ */
  /* TIFF / EXIF 파서                                                    */
  /* ------------------------------------------------------------------ */

  var TIFF_TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  function readTiffMetadata(bytes, tiffStart, tiffEnd) {
    var start = Number(tiffStart) || 0;
    var end = tiffEnd == null ? bytes.length : Math.min(Number(tiffEnd), bytes.length);
    if (start < 0 || start + 8 > end) return null;

    var regLen = end - start;
    var view;
    try {
      view = new DataView(bytes.buffer, bytes.byteOffset + start, regLen);
    } catch (e) {
      return null;
    }

    var order = String.fromCharCode(view.getUint8(0), view.getUint8(1));
    var le;
    if (order === 'II') le = true;
    else if (order === 'MM') le = false;
    else return null;
    if (view.getUint16(2, le) !== 42) return null;

    function inRange(off, size) {
      return off >= 0 && size >= 0 && off + size <= regLen;
    }

    function readIFD(ifdOffset) {
      if (!inRange(ifdOffset, 2)) return [];
      var count = view.getUint16(ifdOffset, le);
      var maxEntries = Math.min(count, Math.floor((regLen - ifdOffset - 2) / 12));
      var entries = [];
      for (var i = 0; i < maxEntries; i++) {
        var off = ifdOffset + 2 + i * 12;
        entries.push({
          tag: view.getUint16(off, le),
          type: view.getUint16(off + 2, le),
          count: view.getUint32(off + 4, le),
          entryOff: off
        });
      }
      return entries;
    }

    function findEntry(entries, tag) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].tag === tag) return entries[i];
      }
      return null;
    }

    function dataLocation(entry) {
      if (!entry) return null;
      var size = TIFF_TYPE_SIZES[entry.type];
      if (!size) return null;
      var total = size * entry.count;
      if (!Number.isFinite(total) || total < 0 || total > 8 * 1024 * 1024) return null;
      var off;
      if (total <= 4) {
        off = entry.entryOff + 8;
      } else {
        off = view.getUint32(entry.entryOff + 8, le);
      }
      if (!inRange(off, total)) return null;
      return { off: off, total: total, size: size };
    }

    function readAscii(entry) {
      var loc = dataLocation(entry);
      if (!loc) return null;
      var out = '';
      var max = Math.min(entry.count, loc.total, 512);
      for (var i = 0; i < max; i++) {
        var b = view.getUint8(loc.off + i);
        if (b === 0) break;
        if (b === 9 || b === 10 || b === 13) out += ' ';
        else if (b >= 32 && b < 127) out += String.fromCharCode(b);
      }
      out = out.replace(/\s+/g, ' ').trim();
      return out || null;
    }

    function readNumbers(entry, limit) {
      var loc = dataLocation(entry);
      if (!loc) return [];
      var max = Math.min(entry.count, limit || 16);
      var values = [];
      for (var i = 0; i < max; i++) {
        var p;
        if (entry.type === 1 || entry.type === 7) {
          values.push(view.getUint8(loc.off + i));
        } else if (entry.type === 3) {
          values.push(view.getUint16(loc.off + i * 2, le));
        } else if (entry.type === 4) {
          values.push(view.getUint32(loc.off + i * 4, le));
        } else if (entry.type === 9) {
          values.push(view.getInt32(loc.off + i * 4, le));
        } else if (entry.type === 5 || entry.type === 10) {
          p = loc.off + i * 8;
          var num = entry.type === 5 ? view.getUint32(p, le) : view.getInt32(p, le);
          var den = entry.type === 5 ? view.getUint32(p + 4, le) : view.getInt32(p + 4, le);
          values.push({ num: num, den: den, value: den !== 0 ? num / den : null });
        }
      }
      return values;
    }

    function readStringTag(entries, tag) {
      var e = findEntry(entries, tag);
      return e && e.type === 2 ? readAscii(e) : null;
    }

    function readScalarTag(entries, tag) {
      var e = findEntry(entries, tag);
      if (!e) return null;
      var vals = readNumbers(e, 1);
      if (!vals.length) return null;
      var v = vals[0];
      if (v && typeof v === 'object') return v.value;
      return v;
    }

    function readRationalsTag(entries, tag) {
      var e = findEntry(entries, tag);
      if (!e) return null;
      var vals = readNumbers(e, 8);
      if (!vals.length) return null;
      if (typeof vals[0] === 'number') return vals[0];
      return vals;
    }

    function firstValue(v) {
      if (Array.isArray(v)) {
        if (!v.length) return null;
        var x = v[0];
        return x && typeof x === 'object' ? x.value : x;
      }
      if (v && typeof v === 'object') return v.value;
      return v;
    }

    function formatExposure(v) {
      var n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return '';
      if (n < 1) return '1/' + Math.round(1 / n) + '초';
      return (n < 10 ? n.toFixed(1) : Math.round(n)) + '초';
    }

    function dmsText(values, ref) {
      if (!Array.isArray(values) || values.length < 3) return '';
      var d = firstValue(values[0]);
      var m = firstValue(values[1]);
      var s = firstValue(values[2]);
      if (![d, m, s].every(Number.isFinite)) return '';
      return Math.floor(d) + '°' + Math.floor(m) + "'" + s.toFixed(2) + '"' + (ref || '');
    }

    function dmsDecimal(values, ref) {
      if (!Array.isArray(values) || values.length < 3) return null;
      var d = firstValue(values[0]);
      var m = firstValue(values[1]);
      var s = firstValue(values[2]);
      if (![d, m, s].every(Number.isFinite)) return null;
      var dec = Math.abs(d) + Math.abs(m) / 60 + Math.abs(s) / 3600;
      if (!Number.isFinite(dec)) return null;
      var r = String(ref || '').trim().toUpperCase().charAt(0);
      if (r === 'S' || r === 'W') dec = -dec;
      return Math.round(dec * 1e7) / 1e7;
    }

    var header = readIFD(view.getUint32(4, le));
    if (!header.length) return null;

    var exifOffset = firstValue(readScalarTag(header, 0x8769));
    var gpsOffset = firstValue(readScalarTag(header, 0x8825));
    var exifIfd = exifOffset ? readIFD(exifOffset) : [];
    var gpsIfd = gpsOffset ? readIFD(gpsOffset) : [];

    var make = readStringTag(header, 0x010F);
    var model = readStringTag(header, 0x0110);
    var software = readStringTag(header, 0x0131);
    var dateTime = readStringTag(header, 0x0132);
    var orientation = firstValue(readScalarTag(header, 0x0112)) || 1;

    var dateTimeOriginal = readStringTag(exifIfd, 0x9003);
    var dateTimeDigitized = readStringTag(exifIfd, 0x9004);
    var offsetTimeOriginal = readStringTag(exifIfd, 0x9011);
    var lensModel = readStringTag(exifIfd, 0xA434);

    var exposureVal = readRationalsTag(exifIfd, 0x829A);
    var fNumberVal = readRationalsTag(exifIfd, 0x829D);
    var isoVal = firstValue(readScalarTag(exifIfd, 0x8827));
    var focalVal = readRationalsTag(exifIfd, 0x920A);

    var latRef = readStringTag(gpsIfd, 0x0001) || '';
    var latVals = readRationalsTag(gpsIfd, 0x0002);
    var lonRef = readStringTag(gpsIfd, 0x0003) || '';
    var lonVals = readRationalsTag(gpsIfd, 0x0004);
    var altitudeRef = firstValue(readScalarTag(gpsIfd, 0x0005));
    var altitudeVal = readRationalsTag(gpsIfd, 0x0006);
    var gpsDateStamp = readStringTag(gpsIfd, 0x001D);

    var lat = dmsDecimal(latVals, latRef);
    var lon = dmsDecimal(lonVals, lonRef);
    var gps = null;
    if (lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      var alt = altitudeVal && typeof altitudeVal === 'object' && !Array.isArray(altitudeVal)
        ? altitudeVal.value
        : firstValue(altitudeVal);
      if (alt != null && altitudeRef === 1) alt = -Math.abs(alt);
      gps = {
        latitude: lat,
        longitude: lon,
        latitudeRef: latRef.trim().toUpperCase().charAt(0) || (lat >= 0 ? 'N' : 'S'),
        longitudeRef: lonRef.trim().toUpperCase().charAt(0) || (lon >= 0 ? 'E' : 'W'),
        latitudeDms: dmsText(latVals, latRef),
        longitudeDms: dmsText(lonVals, lonRef),
        altitude: alt,
        dateStamp: gpsDateStamp || null
      };
    }

    var exposure = firstValue(exposureVal);
    var fNumber = firstValue(fNumberVal);
    var focal = firstValue(focalVal);

    return {
      present: true,
      make: make || null,
      model: model || null,
      software: software || null,
      lensModel: lensModel || null,
      dateTime: dateTimeOriginal || dateTimeDigitized || dateTime || null,
      dateTimeOriginal: dateTimeOriginal || null,
      dateTimeDigitized: dateTimeDigitized || null,
      offsetTimeOriginal: offsetTimeOriginal || null,
      orientation: orientation,
      orientationLabel: orientationLabel(orientation),
      gps: gps,
      hasGps: !!gps,
      iso: Number.isFinite(isoVal) ? isoVal : null,
      exposureText: formatExposure(exposure),
      fNumberText: Number.isFinite(fNumber) && fNumber > 0 ? ('f/' + (fNumber % 1 === 0 ? fNumber.toFixed(0) : fNumber.toFixed(1))) : '',
      focalLengthText: Number.isFinite(focal) && focal > 0 ? (focal % 1 === 0 ? focal.toFixed(0) : focal.toFixed(1)) + 'mm' : ''
    };
  }

  /* ------------------------------------------------------------------ */
  /* JPEG · PNG · WebP 메타데이터 검사                                   */
  /* ------------------------------------------------------------------ */

  function emptyResult(format) {
    return {
      format: format || 'other',
      supported: format === 'jpeg' || format === 'png' || format === 'webp',
      hasExif: false,
      hasGps: false,
      xmp: false,
      iptc: false,
      icc: false,
      comments: 0,
      textChunks: [],
      exif: null,
      gps: null,
      hasText: false,
      hasPrivacyMetadata: false,
      hasAnyMetadata: false,
      warnings: []
    };
  }

  function finalizeResult(r) {
    r.hasGps = !!(r.gps || (r.exif && r.exif.hasGps));
    r.hasText = r.textChunks.length > 0;
    r.hasPrivacyMetadata = !!(r.hasExif || r.hasGps || r.xmp || r.iptc || r.hasText || r.comments > 0);
    r.hasAnyMetadata = !!(r.hasPrivacyMetadata || r.icc);
    return r;
  }

  function startsWithAscii(bytes, offset, text) {
    if (offset < 0 || offset + text.length > bytes.length) return false;
    for (var i = 0; i < text.length; i++) {
      if (bytes[offset + i] !== text.charCodeAt(i)) return false;
    }
    return true;
  }

  function readAsciiBytes(bytes, offset, length) {
    var out = '';
    var end = Math.min(bytes.length, offset + length);
    for (var i = offset; i < end; i++) {
      var b = bytes[i];
      if (b === 0) break;
      out += b >= 32 && b < 127 ? String.fromCharCode(b) : ' ';
    }
    return out;
  }

  function inspectJpeg(bytes) {
    var r = emptyResult('jpeg');
    if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) {
      r.warnings.push('JPEG 시그니처가 아닙니다.');
      return finalizeResult(r);
    }
    var len = bytes.length;
    var pos = 2;
    var guard = 0;
    while (pos + 1 < len && guard++ < 4096) {
      while (pos < len && bytes[pos] !== 0xFF) pos++;
      if (pos >= len) break;
      while (pos < len && bytes[pos] === 0xFF) pos++;
      if (pos >= len) break;
      var marker = bytes[pos++];
      if (marker === 0xD9 || marker === 0xDA) break; // EOI / SOS(영상 데이터 시작)
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue;
      if (pos + 2 > len) break;
      var segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > len) break;
      var dataStart = pos + 2;
      var segEnd = pos + segLen;

      if (marker === 0xE1) { // APP1
        if (segEnd - dataStart >= 6 && startsWithAscii(bytes, dataStart, 'Exif\u0000\u0000')) {
          r.hasExif = true;
          var parsed = readTiffMetadata(bytes, dataStart + 6, segEnd);
          if (parsed && !r.exif) {
            r.exif = parsed;
            if (parsed.gps) r.gps = parsed.gps;
          }
        } else if (
          startsWithAscii(bytes, dataStart, 'http://ns.adobe.com/xap/1.0/\u0000') ||
          startsWithAscii(bytes, dataStart, 'http://ns.adobe.com/xmp/extension/\u0000')
        ) {
          r.xmp = true;
        }
      } else if (marker === 0xED) { // APP13 Photoshop / IPTC
        if (startsWithAscii(bytes, dataStart, 'Photoshop 3.0')) r.iptc = true;
      } else if (marker === 0xE2) { // APP2 ICC profile
        if (startsWithAscii(bytes, dataStart, 'ICC_PROFILE')) r.icc = true;
      } else if (marker === 0xFE) { // COM
        r.comments++;
      }
      pos = segEnd;
    }
    return finalizeResult(r);
  }

  function inspectPng(bytes) {
    var r = emptyResult('png');
    var sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    if (bytes.length < 8 || !sig.every(function (v, i) { return bytes[i] === v; })) {
      r.warnings.push('PNG 시그니처가 아닙니다.');
      return finalizeResult(r);
    }
    var len = bytes.length;
    var pos = 8;
    var guard = 0;
    while (pos + 12 <= len && guard++ < 10000) {
      var chunkLen = ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
      var type = readAsciiBytes(bytes, pos + 4, 4);
      var dataStart = pos + 8;
      var dataEnd = dataStart + chunkLen;
      if (chunkLen < 0 || dataEnd + 4 > len) break;

      if (type === 'eXIf') {
        r.hasExif = true;
        var tiffStart = dataStart;
        if (dataEnd - dataStart >= 6 && startsWithAscii(bytes, dataStart, 'Exif\u0000\u0000')) tiffStart += 6;
        var parsed = readTiffMetadata(bytes, tiffStart, dataEnd);
        if (parsed && !r.exif) {
          r.exif = parsed;
          if (parsed.gps) r.gps = parsed.gps;
        }
      } else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
        var keyword = '';
        var maxKw = Math.min(chunkLen, 80);
        for (var i = 0; i < maxKw; i++) {
          var c = bytes[dataStart + i];
          if (c === 0) break;
          keyword += c >= 32 && c < 127 ? String.fromCharCode(c) : '?';
        }
        if (r.textChunks.length < 30) {
          r.textChunks.push({ type: type, keyword: keyword || '(키워드 없음)' });
        }
        if (/XML:com\.adobe\.xmp/i.test(keyword)) r.xmp = true;
        if (/Raw profile type\s+exif/i.test(keyword)) r.hasExif = true;
        if (/Raw profile type\s+iptc/i.test(keyword)) r.iptc = true;
      } else if (type === 'iCCP') {
        r.icc = true;
      }

      pos = dataEnd + 4; // length + type + data + CRC
      if (type === 'IEND') break;
    }
    return finalizeResult(r);
  }

  function inspectWebp(bytes) {
    var r = emptyResult('webp');
    if (bytes.length < 12 || !startsWithAscii(bytes, 0, 'RIFF') || !startsWithAscii(bytes, 8, 'WEBP')) {
      r.warnings.push('WebP 시그니처가 아닙니다.');
      return finalizeResult(r);
    }
    var len = bytes.length;
    var pos = 12;
    var guard = 0;
    while (pos + 8 <= len && guard++ < 2048) {
      var fourcc = readAsciiBytes(bytes, pos, 4);
      var size = (bytes[pos + 4] | (bytes[pos + 5] << 8) | (bytes[pos + 6] << 16) | (bytes[pos + 7] << 24)) >>> 0;
      var dataStart = pos + 8;
      var dataEnd = dataStart + size;
      if (size < 0 || dataEnd > len) break;

      if (fourcc === 'EXIF') {
        r.hasExif = true;
        var tiffStart = dataStart;
        if (dataEnd - dataStart >= 6 && startsWithAscii(bytes, dataStart, 'Exif\u0000\u0000')) tiffStart += 6;
        var parsed = readTiffMetadata(bytes, tiffStart, dataEnd);
        if (parsed && !r.exif) {
          r.exif = parsed;
          if (parsed.gps) r.gps = parsed.gps;
        }
      } else if (fourcc === 'XMP ') {
        r.xmp = true;
      } else if (fourcc === 'ICCP') {
        r.icc = true;
      }
      pos = dataEnd + (size % 2);
    }
    return finalizeResult(r);
  }

  function inspectImageMetadata(input) {
    var bytes = toBytes(input);
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xD8) return inspectJpeg(bytes);
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
      return inspectPng(bytes);
    }
    if (bytes.length >= 12 && startsWithAscii(bytes, 0, 'RIFF') && startsWithAscii(bytes, 8, 'WEBP')) {
      return inspectWebp(bytes);
    }
    var r = emptyResult('other');
    r.warnings.push('JPEG · PNG · WebP 형식만 메타데이터를 검사할 수 있습니다.');
    return finalizeResult(r);
  }

  /* ------------------------------------------------------------------ */
  /* ZIP (STORE, 무압축)                                                 */
  /* ------------------------------------------------------------------ */

  var CRC_TABLE = null;
  function getCrcTable() {
    if (CRC_TABLE) return CRC_TABLE;
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[n] = c >>> 0;
    }
    CRC_TABLE = table;
    return table;
  }

  function crc32(input) {
    var bytes = toBytes(input);
    var table = getCrcTable();
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) {
      c = table[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function encodeUtf8(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(text));
    var s = unescape(encodeURIComponent(String(text)));
    var arr = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i);
    return arr;
  }

  function dosDateTime(dateObj) {
    var d = dateObj instanceof Date && !isNaN(dateObj.getTime()) ? dateObj : new Date();
    var year = Math.max(1980, d.getFullYear());
    var dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    return { time: dosTime & 0xFFFF, date: dosDate & 0xFFFF };
  }

  function createZipBlob(entries, options) {
    if (typeof Blob === 'undefined') throw new Error('Blob을 사용할 수 없는 환경입니다.');
    if (!Array.isArray(entries) || entries.length === 0) throw new Error('ZIP에 넣을 파일이 없습니다.');
    if (entries.length > 65535) throw new Error('ZIP에는 65,535개까지 넣을 수 있습니다.');

    var opts = options || {};
    var dt = dosDateTime(opts.date);
    var used = new Set();
    var localParts = [];
    var centralParts = [];
    var centralSize = 0;
    var offset = 0;

    function makeHeader(size) {
      var u8 = new Uint8Array(size);
      return { u8: u8, dv: new DataView(u8.buffer) };
    }

    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i] || {};
      var name = sanitizeFilename(entry.name || ('file-' + (i + 1)), 'file');
      name = ensureUniqueName(name, used, 120);
      var nameBytes = encodeUtf8(name);
      var data = toBytes(entry.bytes || entry.data || new Uint8Array(0));
      var size = data.length;
      if (size > 0xFFFFFFFE || offset > 0xFFFFFFFE) throw new Error('4GB를 넘는 ZIP은 지원하지 않습니다.');
      var crc = crc32(data);

      // Local file header (30 bytes + name)
      var lh = makeHeader(30);
      lh.dv.setUint32(0, 0x04034B50, true);
      lh.dv.setUint16(4, 20, true); // version needed
      lh.dv.setUint16(6, 0x0800, true); // UTF-8 파일명
      lh.dv.setUint16(8, 0, true); // method = store
      lh.dv.setUint16(10, dt.time, true);
      lh.dv.setUint16(12, dt.date, true);
      lh.dv.setUint32(14, crc, true);
      lh.dv.setUint32(18, size, true);
      lh.dv.setUint32(22, size, true);
      lh.dv.setUint16(26, nameBytes.length, true);
      lh.dv.setUint16(28, 0, true);

      localParts.push(lh.u8, nameBytes, data);
      offset += 30 + nameBytes.length + size;

      // Central directory header (46 bytes + name)
      var ch = makeHeader(46);
      ch.dv.setUint32(0, 0x02014B50, true);
      ch.dv.setUint16(4, 20, true); // version made by
      ch.dv.setUint16(6, 20, true); // version needed
      ch.dv.setUint16(8, 0x0800, true);
      ch.dv.setUint16(10, 0, true);
      ch.dv.setUint16(12, dt.time, true);
      ch.dv.setUint16(14, dt.date, true);
      ch.dv.setUint32(16, crc, true);
      ch.dv.setUint32(20, size, true);
      ch.dv.setUint32(24, size, true);
      ch.dv.setUint16(28, nameBytes.length, true);
      ch.dv.setUint16(30, 0, true); // extra len
      ch.dv.setUint16(32, 0, true); // comment len
      ch.dv.setUint16(34, 0, true); // disk start
      ch.dv.setUint16(36, 0, true); // internal attr
      ch.dv.setUint32(38, 0, true); // external attr
      ch.dv.setUint32(42, offset - (30 + nameBytes.length + size), true); // local header offset
      centralParts.push(ch.u8, nameBytes);
      centralSize += 46 + nameBytes.length;
    }

    var cdOffset = offset;
    var eocd = makeHeader(22);
    eocd.dv.setUint32(0, 0x06054B50, true);
    eocd.dv.setUint16(4, 0, true);
    eocd.dv.setUint16(6, 0, true);
    eocd.dv.setUint16(8, entries.length, true);
    eocd.dv.setUint16(10, entries.length, true);
    eocd.dv.setUint32(12, centralSize, true);
    eocd.dv.setUint32(16, cdOffset, true);
    eocd.dv.setUint16(20, 0, true);

    return new Blob(localParts.concat(centralParts, [eocd.u8]), { type: 'application/zip' });
  }

  return {
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    ALLOWED_MIMES: ALLOWED_MIMES,
    EXT_TO_MIME: EXT_TO_MIME,
    normalizeMime: normalizeMime,
    extensionForMime: extensionForMime,
    mimeLabel: mimeLabel,
    validateImageFile: validateImageFile,
    HEIC_EXTENSIONS: HEIC_EXTENSIONS,
    HEIC_MIMES: HEIC_MIMES,
    TARGET_PRESETS_KB: TARGET_PRESETS_KB,
    MIN_TARGET_KB: MIN_TARGET_KB,
    MAX_TARGET_KB: MAX_TARGET_KB,
    SHEET_4X6: SHEET_4X6,
    ID_PHOTO_SPECS: ID_PHOTO_SPECS,
    getIdPhotoSpec: getIdPhotoSpec,
    computeSheetLayout: computeSheetLayout,
    bytesFromKB: bytesFromKB,
    validateTargetKB: validateTargetKB,
    targetLabel: targetLabel,
    targetSuffix: targetSuffix,
    pickTargetMime: pickTargetMime,
    downscaleFactor: downscaleFactor,
    isHeicFile: isHeicFile,
    validateHeicFile: validateHeicFile,
    sanitizeFilename: sanitizeFilename,
    buildOutputFilename: buildOutputFilename,
    ensureUniqueName: ensureUniqueName,
    computeOutputSize: computeOutputSize,
    pickOutputMime: pickOutputMime,
    fallbackMimeForWebp: fallbackMimeForWebp,
    computeSavingsPercent: computeSavingsPercent,
    formatBytes: formatBytes,
    formatExifDate: formatExifDate,
    orientationLabel: orientationLabel,
    inspectImageMetadata: inspectImageMetadata,
    crc32: crc32,
    createZipBlob: createZipBlob
  };
});
