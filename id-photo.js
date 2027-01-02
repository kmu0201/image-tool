/*
 * modudot 이미지 툴 — 증명사진 규격·4×6 인화 시트 화면 동작
 * ------------------------------------------------------------------
 *  · 사진 열기(드래그 앤 드롭·파일 선택) · EXIF/GPS 사전 검사
 *  · 규격 프리셋(여권·반명함·운전면허·주민등록증·이력서)
 *  · 캔버스 에디터: 드래그·확대·회전으로 얼굴 위치 맞추기 + 가이드라인(저장 시 미포함)
 *  · JPG·PNG 단일 증명사진 저장 · 4×6인치(1200×1800px) 인화 시트 자동 배치 저장
 *  · Canvas 재인코딩으로 EXIF·GPS·XMP·IPTC 제거 후 결과 파일 재검사
 *
 *  사용자 입력·파일명·EXIF 문자열은 textContent로만 DOM에 넣습니다.
 *  모든 처리는 브라우저 안에서만 이뤄지며 어떤 값도 서버로 보내지 않습니다.
 */
(function () {
  'use strict';

  var C = window.ImageToolCore;
  if (!C) {
    if (window.console) console.error('ImageToolCore를 불러오지 못했습니다.');
    return;
  }

  var $ = function (id) { return document.getElementById(id); };

  var PREVIEW_SCALE = 2;      // 미리보기 캔버스 해상도 배율 (저장은 규격 픽셀 그대로)
  var MIN_ZOOM = 100;
  var MAX_ZOOM = 400;
  var SHEET_JPEG_QUALITY = 0.92;
  var ARROW_STEP = 4;         // 키보드 이동(px, 규격 픽셀 기준)

  var els = {
    dropzone: $('dropzone'),
    pickBtn: $('pick-btn'),
    fileInput: $('id-file-input'),
    alert: $('alert'),
    workspace: $('idphoto-workspace'),
    fileName: $('editor-file-name'),
    changeImageBtn: $('change-image-btn'),
    resetBtn: $('reset-btn'),
    badges: $('id-badges'),
    spec: $('id-spec'),
    specDesc: $('spec-desc'),
    zoom: $('id-zoom'),
    zoomValue: $('id-zoom-value'),
    rotate: $('id-rotate'),
    rotateValue: $('id-rotate-value'),
    guides: $('id-guides'),
    stage: $('id-stage'),
    canvas: $('id-canvas'),
    overlay: $('id-overlay'),
    sheetCanvas: $('sheet-canvas'),
    sheetInfo: $('sheet-info'),
    sheetCountChip: $('sheet-count-chip'),
    sheetGuides: $('sheet-guides'),
    saveSheetBtn: $('save-sheet-btn'),
    sheetNote: $('sheet-note'),
    format: $('id-format'),
    formatHint: $('id-format-hint'),
    quality: $('id-quality'),
    qualityValue: $('id-quality-value'),
    qualityGroup: $('id-quality-group'),
    savePhotoBtn: $('save-photo-btn'),
    resultStats: $('id-result-stats'),
    resultVerify: $('id-result-verify'),
    resultNote: $('id-result-note')
  };

  var state = {
    fileName: '',
    size: 0,
    mime: '',
    img: null,
    closeImage: null,
    width: 0,
    height: 0,
    spec: C.getIdPhotoSpec('passport'),
    zoom: 100,
    rotate: 0,
    offsetX: 0,
    offsetY: 0,
    showGuides: true,
    sheetGuides: true,
    loading: false,
    saving: false,
    preMeta: null,
    preMetaFailed: false,
    output: { format: 'jpg', quality: 92 },
    result: null,
    activePointer: null,
    dragStart: null,
    renderQueued: false,
    layout: null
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

  function joinParts(parts) {
    return parts.filter(function (p) { return !!p; }).join(' · ');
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

  function triggerDownload(url, filename) {
    var a = document.createElement('a');
    a.href = url;
    a.download = C.sanitizeFilename(filename || 'id-photo', 'id-photo');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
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
  /* 변환 계산                                                            */
  /* ------------------------------------------------------------------ */

  // 규격 칸을 항상 꽉 채우도록(빈 배경이 보이지 않도록) 회전까지 고려한 배율과 여백을 계산
  function transformForSpec() {
    var W = state.spec.width;
    var H = state.spec.height;
    var iw = state.width || 1;
    var ih = state.height || 1;
    var rad = state.rotate * Math.PI / 180;
    var cos = Math.abs(Math.cos(rad));
    var sin = Math.abs(Math.sin(rad));
    var coverScale = Math.max(W / iw, H / ih);
    var rotCover = Math.max(W / (cos * iw + sin * ih), H / (sin * iw + cos * ih));
    var wantScale = coverScale * (state.zoom / 100);
    var scale = Math.max(wantScale, rotCover);
    var bw = (cos * iw * scale + sin * ih * scale) / 2;
    var bh = (sin * iw * scale + cos * ih * scale) / 2;
    var maxX = Math.max(0, bw - W / 2);
    var maxY = Math.max(0, bh - H / 2);
    return {
      scale: scale,
      maxX: maxX,
      maxY: maxY,
      minScale: rotCover,
      coverScale: coverScale
    };
  }

  function clampOffsets() {
    var t = transformForSpec();
    state.offsetX = clamp(state.offsetX, -t.maxX, t.maxX);
    state.offsetY = clamp(state.offsetY, -t.maxY, t.maxY);
  }

  function drawPhotoInto(ctx, outW, outH, scaleMul) {
    var t = transformForSpec();
    var s = t.scale * (scaleMul || 1);
    ctx.save();
    ctx.translate((outW / 2) + state.offsetX * (scaleMul || 1), (outH / 2) + state.offsetY * (scaleMul || 1));
    ctx.rotate(state.rotate * Math.PI / 180);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.img, -(state.width * s) / 2, -(state.height * s) / 2, state.width * s, state.height * s);
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* 가이드라인 · 미리보기                                                 */
  /* ------------------------------------------------------------------ */

  function drawGuides() {
    var overlay = els.overlay;
    var ow = overlay.width;
    var oh = overlay.height;
    var ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, ow, oh);
    if (!state.showGuides || !state.img) return;

    var lw = Math.max(2, Math.round(ow * 0.0042));
    ctx.save();
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(14, 159, 110, 0.95)';
    ctx.setLineDash([Math.round(ow * 0.024), Math.round(ow * 0.018)]);

    // 머리(얼굴) 타원 — 여권 기준 머리 길이 3.2~3.6cm(사진 높이의 71~80%)에 맞춘 안내선
    ctx.beginPath();
    ctx.ellipse(ow * 0.5, oh * 0.45, ow * 0.23, oh * 0.375, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 눈 위치선
    ctx.beginPath();
    ctx.moveTo(ow * 0.18, oh * 0.45);
    ctx.lineTo(ow * 0.82, oh * 0.45);
    ctx.stroke();

    // 가운데 세로선
    ctx.beginPath();
    ctx.moveTo(ow * 0.5, 0);
    ctx.lineTo(ow * 0.5, oh);
    ctx.stroke();

    // 어깨선
    ctx.beginPath();
    ctx.moveTo(ow * 0.06, oh);
    ctx.quadraticCurveTo(ow * 0.2, oh * 0.86, ow * 0.5, oh * 0.86);
    ctx.quadraticCurveTo(ow * 0.8, oh * 0.86, ow * 0.94, oh);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.restore();
  }

  function renderPreview() {
    if (!state.img) return;
    var W = state.spec.width;
    var H = state.spec.height;
    clampOffsets();

    var pw = W * PREVIEW_SCALE;
    var ph = H * PREVIEW_SCALE;
    if (els.canvas.width !== pw) els.canvas.width = pw;
    if (els.canvas.height !== ph) els.canvas.height = ph;
    if (els.overlay.width !== pw) els.overlay.width = pw;
    if (els.overlay.height !== ph) els.overlay.height = ph;

    var ctx = els.canvas.getContext('2d');
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pw, ph);
    ctx.restore();
    drawPhotoInto(ctx, pw, ph, PREVIEW_SCALE);

    drawGuides();
    renderSheet();
    syncDatasets();
  }

  function updateSheetInfo() {
    var layout = C.computeSheetLayout(state.spec.width, state.spec.height, {});
    state.layout = layout;
    var sheet = C.SHEET_4X6;
    if (els.sheetInfo) {
      els.sheetInfo.textContent = sheet.name + ' · ' + sheet.dpi + 'dpi ' + sheet.width + '×' + sheet.height + 'px · '
        + layout.cols + '열 × ' + layout.rows + '행 = ' + layout.count + '장 배치';
    }
    if (els.sheetCountChip) els.sheetCountChip.textContent = layout.count + '장 배치';
    if (els.sheetNote) {
      els.sheetNote.textContent = 'JPG 92% · 한 장에 같은 사진을 ' + layout.count + '장 배치' + (state.sheetGuides ? ' · 가이드선 포함' : ' · 가이드선 없음');
    }
    if (els.saveSheetBtn) {
      els.saveSheetBtn.textContent = '⬇ 4×6 인화 시트 저장 (' + sheet.width + '×' + sheet.height + 'px, ' + layout.count + '장)';
    }
    setDataset('idPhotoSheetCount', layout.count);
    setDataset('idPhotoSheetCols', layout.cols);
    setDataset('idPhotoSheetRows', layout.rows);
    return layout;
  }

  // 규격 크기의 증명사진 한 장을 임시 캔버스에 그려 반환
  function renderPhotoCanvas(targetW, targetH) {
    var c = document.createElement('canvas');
    c.width = targetW;
    c.height = targetH;
    var ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas를 사용할 수 없어 이미지를 처리하지 못했습니다.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    // targetW/targetH 가 규격과 같은 비율이면 그대로 그리고, 다르면 비율을 맞춰 스케일
    var ratio = Math.min(targetW / state.spec.width, targetH / state.spec.height);
    drawPhotoInto(ctx, targetW, targetH, ratio > 0 ? ratio : 1);
    return c;
  }

  function drawSheet(canvas, withGuides) {
    if (!state.img) return null;
    var layout = updateSheetInfo();
    var sheet = C.SHEET_4X6;
    if (canvas.width !== sheet.width) canvas.width = sheet.width;
    if (canvas.height !== sheet.height) canvas.height = sheet.height;
    var ctx = canvas.getContext('2d');
    if (!ctx) return layout;
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sheet.width, sheet.height);

    var photo = renderPhotoCanvas(state.spec.width, state.spec.height);
    layout.cells.forEach(function (cell) {
      ctx.drawImage(photo, cell.x, cell.y, cell.width, cell.height);
    });

    if (withGuides) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.9)';
      ctx.setLineDash([12, 9]);
      layout.cells.forEach(function (cell) {
        ctx.strokeRect(cell.x + 1, cell.y + 1, cell.width - 2, cell.height - 2);
      });
      ctx.setLineDash([]);
    }
    ctx.restore();
    return layout;
  }

  function renderSheet() {
    if (!state.img) return;
    drawSheet(els.sheetCanvas, state.sheetGuides);
  }

  function syncDatasets() {
    setDataset('idPhotoSpec', state.spec.id);
    setDataset('idPhotoSpecWidth', state.spec.width);
    setDataset('idPhotoSpecHeight', state.spec.height);
    setDataset('idPhotoZoom', state.zoom);
    setDataset('idPhotoRotate', state.rotate);
    setDataset('idPhotoOffsetX', Math.round(state.offsetX));
    setDataset('idPhotoOffsetY', Math.round(state.offsetY));
    setDataset('idPhotoGuides', state.showGuides ? 'true' : 'false');
  }

  function scheduleRender() {
    if (state.renderQueued) return;
    state.renderQueued = true;
    var run = function () {
      state.renderQueued = false;
      renderPreview();
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function syncControls() {
    if (els.zoom) els.zoom.value = String(state.zoom);
    if (els.zoomValue) els.zoomValue.textContent = state.zoom + '%';
    if (els.rotate) els.rotate.value = String(state.rotate);
    if (els.rotateValue) els.rotateValue.textContent = state.rotate + '°';
    if (els.guides) els.guides.checked = !!state.showGuides;
    if (els.sheetGuides) els.sheetGuides.checked = !!state.sheetGuides;
    if (els.savePhotoBtn) {
      els.savePhotoBtn.textContent = '⬇ 증명사진 저장 (' + state.spec.width + '×' + state.spec.height + 'px)';
    }
    if (els.specDesc) {
      els.specDesc.textContent = state.spec.name + ' · ' + state.spec.desc;
    }
    var isPng = state.output.format === 'png';
    if (els.quality) els.quality.disabled = isPng;
    if (els.qualityGroup) els.qualityGroup.classList.toggle('is-disabled', isPng);
    if (els.qualityValue) els.qualityValue.textContent = isPng ? '무손실' : (state.output.quality + '%');
    if (els.formatHint) {
      els.formatHint.textContent = isPng
        ? 'PNG로 저장합니다. 무손실이라 화질 값이 적용되지 않습니다.'
        : 'JPG로 저장합니다. 화질 슬라이더가 적용됩니다.';
    }
    if (els.savePhotoBtn) els.savePhotoBtn.disabled = !state.img || state.saving;
    if (els.saveSheetBtn) els.saveSheetBtn.disabled = !state.img || state.saving;
  }

  /* ------------------------------------------------------------------ */
  /* 결과 표시                                                            */
  /* ------------------------------------------------------------------ */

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
      els.resultVerify.className = 'verify-line is-pending';
      els.resultVerify.textContent = '저장 버튼을 누르면 결과 파일을 만들고 EXIF·GPS·XMP·IPTC가 제거됐는지 다시 검사합니다.';
      els.resultNote.hidden = true;
      els.resultNote.textContent = '';
      setDataset('idPhotoResult', '');
      return;
    }
    if (res.kind === 'sheet') {
      els.resultStats.textContent = '4×6 인화 시트 · ' + res.width + ' × ' + res.height + 'px · ' + C.mimeLabel(res.mime) + ' · ' + C.formatBytes(res.size)
        + ' — ' + res.cols + '열 × ' + res.rows + '행 = ' + res.count + '장 배치' + (res.guides ? ' · 자르기 가이드선 포함' : ' · 가이드선 없음');
    } else {
      var savePct = C.computeSavingsPercent(state.size, res.size);
      var saveText = savePct >= 0 ? savePct.toFixed(1) + '% 절감' : Math.abs(savePct).toFixed(1) + '% 증가';
      els.resultStats.textContent = '증명사진 (' + res.specName + ') · ' + res.width + ' × ' + res.height + 'px · ' + C.mimeLabel(res.mime) + ' · ' + C.formatBytes(res.size)
        + ' — 원본 ' + C.formatBytes(state.size) + ' (' + saveText + ')';
    }

    if (res.cleaned) {
      els.resultVerify.className = 'verify-line';
      els.resultVerify.textContent = '✅ 저장 결과 메타데이터 없음 — EXIF · GPS · XMP · IPTC 없음';
      setDataset('idPhotoResult', 'clean');
    } else {
      els.resultVerify.className = 'verify-line is-fail';
      els.resultVerify.textContent = '⚠️ 저장 결과에 메타데이터가 남았습니다: ' + describeLeftoverMeta(res.afterMeta);
      setDataset('idPhotoResult', 'fail');
    }
    els.resultNote.textContent = '저장 파일명: ' + res.name;
    els.resultNote.hidden = false;
  }

  /* ------------------------------------------------------------------ */
  /* 저장                                                                 */
  /* ------------------------------------------------------------------ */

  async function buildPhotoResult() {
    var mime = state.output.format === 'png' ? 'image/png' : 'image/jpeg';
    var out = renderPhotoCanvas(state.spec.width, state.spec.height);
    var quality = mime === 'image/png' ? undefined : state.output.quality / 100;
    var blob = await canvasToBlob(out, mime, quality);
    var actualMime = C.normalizeMime(blob.type) || mime;
    var bytes = new Uint8Array(await blob.arrayBuffer());
    var afterMeta = C.inspectImageMetadata(bytes);
    var cleaned = afterMeta.supported && !afterMeta.hasPrivacyMetadata;
    var name = C.buildOutputFilename(state.fileName, actualMime, '-id-' + state.spec.id);
    return {
      kind: 'photo',
      blob: blob,
      url: URL.createObjectURL(blob),
      name: name,
      size: blob.size,
      width: state.spec.width,
      height: state.spec.height,
      mime: actualMime,
      afterMeta: afterMeta,
      cleaned: cleaned,
      specName: state.spec.name
    };
  }

  async function buildSheetResult() {
    var sheet = C.SHEET_4X6;
    var layout = C.computeSheetLayout(state.spec.width, state.spec.height, {});
    var canvas = document.createElement('canvas');
    canvas.width = sheet.width;
    canvas.height = sheet.height;
    var ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas를 사용할 수 없어 인화 시트를 만들지 못했습니다.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    var photo = renderPhotoCanvas(state.spec.width, state.spec.height);
    layout.cells.forEach(function (cell) {
      ctx.drawImage(photo, cell.x, cell.y, cell.width, cell.height);
    });
    if (state.sheetGuides) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.9)';
      ctx.setLineDash([12, 9]);
      layout.cells.forEach(function (cell) {
        ctx.strokeRect(cell.x + 1, cell.y + 1, cell.width - 2, cell.height - 2);
      });
      ctx.setLineDash([]);
    }

    var blob = await canvasToBlob(canvas, 'image/jpeg', SHEET_JPEG_QUALITY);
    var bytes = new Uint8Array(await blob.arrayBuffer());
    var afterMeta = C.inspectImageMetadata(bytes);
    var cleaned = afterMeta.supported && !afterMeta.hasPrivacyMetadata;
    var name = C.buildOutputFilename(state.fileName, 'image/jpeg', '-id-' + state.spec.id + '-4x6-sheet');
    return {
      kind: 'sheet',
      blob: blob,
      url: URL.createObjectURL(blob),
      name: name,
      size: blob.size,
      width: sheet.width,
      height: sheet.height,
      mime: 'image/jpeg',
      afterMeta: afterMeta,
      cleaned: cleaned,
      cols: layout.cols,
      rows: layout.rows,
      count: layout.count,
      guides: !!state.sheetGuides
    };
  }

  async function handleSave(kind) {
    if (!state.img || state.saving) return;
    state.saving = true;
    setDataset('idPhotoSaving', 'true');
    syncControls();
    try {
      var res = kind === 'sheet' ? await buildSheetResult() : await buildPhotoResult();
      if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
      state.result = res;
      renderResult(res);
      triggerDownload(res.url, res.name);
    } catch (err) {
      showAlert(['저장하지 못했습니다: ' + ((err && err.message) ? err.message : '알 수 없는 오류')]);
    } finally {
      state.saving = false;
      setDataset('idPhotoSaving', 'false');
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

  function resetTransform(silent) {
    state.zoom = 100;
    state.rotate = 0;
    state.offsetX = 0;
    state.offsetY = 0;
    syncControls();
    if (!silent) scheduleRender();
  }

  function resetToDropzone() {
    disposeCurrent();
    state.fileName = '';
    state.size = 0;
    state.mime = '';
    state.width = 0;
    state.height = 0;
    state.preMeta = null;
    state.preMetaFailed = false;
    els.workspace.hidden = true;
    els.dropzone.hidden = false;
    showAlert([]);
    clearChildren(els.badges);
    renderResult(null);
    setDataset('idPhotoReady', 'false');
  }

  async function decodeImageFile(file) {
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

  function renderBadges(meta) {
    clearChildren(els.badges);
    if (state.preMetaFailed) {
      els.badges.appendChild(el('span', 'badge warn', '메타데이터 검사 실패'));
      return;
    }
    if (!meta) return;
    if (!meta.supported) {
      els.badges.appendChild(el('span', 'badge', '입력 메타데이터 검사 미지원'));
      return;
    }
    var add = function (cls, text) {
      els.badges.appendChild(el('span', 'badge' + (cls ? ' ' + cls : ''), text));
    };
    if (meta.hasGps || meta.gps) add('danger', '⚠️ 위치정보 포함');
    else if (meta.hasExif) add('warn', 'EXIF 있음');
    if (meta.xmp) add('warn', 'XMP 있음');
    if (meta.iptc) add('warn', 'IPTC 있음');
    if (meta.hasText) add('warn', '텍스트 메타데이터 ' + meta.textChunks.length + '개');
    if (meta.comments) add('warn', '주석 ' + meta.comments + '개');
    if (meta.icc) add(null, 'ICC 색상 프로파일');
    if (!meta.hasPrivacyMetadata) add('ok', '메타데이터 없음');
  }

  function renderFileInfo() {
    els.fileName.textContent = joinParts([
      state.fileName || '사진',
      state.width + ' × ' + state.height + 'px',
      C.mimeLabel(state.mime),
      C.formatBytes(state.size)
    ]);
  }

  async function openFile(file) {
    if (!file || state.loading) return;
    var v = C.validateImageFile({ name: file.name, type: file.type, size: file.size });
    if (!v.ok) {
      if (v.code === 'heic') {
        showAlert([{
          text: safeDisplayName(file.name) + ': HEIC/HEIF(아이폰 사진)는 이 페이지에서 바로 열지 않습니다.',
          href: './heic.html',
          linkLabel: 'HEIC 변환기에서 JPG로 바꾸기 →'
        }]);
      } else {
        showAlert([safeDisplayName(file.name) + ': ' + v.message]);
      }
      return;
    }

    state.loading = true;
    showAlert([]);
    disposeCurrent();
    setDataset('idPhotoReady', 'false');
    try {
      var decoded = await decodeImageFile(file);
      state.img = decoded.source;
      state.closeImage = decoded.close;
      state.width = decoded.width;
      state.height = decoded.height;
      state.fileName = file.name || 'photo';
      state.size = file.size;
      state.mime = v.mime || C.normalizeMime(file.type) || 'image/jpeg';
      state.preMeta = null;
      state.preMetaFailed = false;

      try {
        var buf = await file.arrayBuffer();
        state.preMeta = C.inspectImageMetadata(new Uint8Array(buf));
      } catch (e) {
        state.preMetaFailed = true;
      }

      resetTransform(true);
      els.dropzone.hidden = true;
      els.workspace.hidden = false;
      renderFileInfo();
      renderBadges(state.preMetaFailed ? null : state.preMeta);
      renderResult(null);
      renderPreview();
      setDataset('idPhotoReady', 'true');
    } catch (err) {
      disposeCurrent();
      appendAlert(['사진을 열지 못했습니다: ' + ((err && err.message) ? err.message : '알 수 없는 오류')]);
    } finally {
      state.loading = false;
    }
  }

  function appendAlert(messages) {
    if (!els.alert.hidden && els.alert.textContent) {
      messages.forEach(function (m) { els.alert.appendChild(el('div', null, m)); });
      els.alert.hidden = false;
    } else {
      showAlert(messages);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 드래그 · 키보드 · 휠                                                 */
  /* ------------------------------------------------------------------ */

  function outputScaleFromEvent() {
    var rect = els.overlay.getBoundingClientRect();
    if (!rect.width) return 1;
    return state.spec.width / rect.width;
  }

  function onPointerDown(e) {
    if (!state.img || state.saving) return;
    if (e.button != null && e.button !== 0 && e.pointerType === 'mouse') return;
    state.activePointer = e.pointerId;
    state.dragStart = {
      clientX: e.clientX,
      clientY: e.clientY,
      offsetX: state.offsetX,
      offsetY: state.offsetY,
      scale: outputScaleFromEvent()
    };
    els.overlay.classList.add('is-dragging');
    try { els.overlay.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (state.activePointer == null || e.pointerId !== state.activePointer || !state.dragStart) return;
    var ds = state.dragStart;
    var k = ds.scale || outputScaleFromEvent();
    state.offsetX = ds.offsetX + (e.clientX - ds.clientX) * k;
    state.offsetY = ds.offsetY + (e.clientY - ds.clientY) * k;
    scheduleRender();
    e.preventDefault();
  }

  function endPointer(e) {
    if (state.activePointer == null || (e && e.pointerId !== state.activePointer)) return;
    state.activePointer = null;
    state.dragStart = null;
    els.overlay.classList.remove('is-dragging');
    if (e) { try { els.overlay.releasePointerCapture(e.pointerId); } catch (err) {} }
  }

  function onWheel(e) {
    if (!state.img) return;
    e.preventDefault();
    var delta = e.deltaY < 0 ? 10 : -10;
    state.zoom = clamp(state.zoom + delta, MIN_ZOOM, MAX_ZOOM);
    syncControls();
    scheduleRender();
  }

  function onOverlayKeydown(e) {
    if (!state.img) return;
    var step = e.shiftKey ? ARROW_STEP * 3 : ARROW_STEP;
    var handled = true;
    if (e.key === 'ArrowLeft') state.offsetX -= step;
    else if (e.key === 'ArrowRight') state.offsetX += step;
    else if (e.key === 'ArrowUp') state.offsetY -= step;
    else if (e.key === 'ArrowDown') state.offsetY += step;
    else handled = false;
    if (handled) {
      e.preventDefault();
      scheduleRender();
    }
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
      if (els.fileInput.files && els.fileInput.files.length) openFile(els.fileInput.files[0]);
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
        openFile(e.dataTransfer.files[0]);
      }
    });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    els.changeImageBtn.addEventListener('click', function () {
      els.fileInput.click();
    });
    els.resetBtn.addEventListener('click', function () {
      if (!state.img) return;
      resetTransform(false);
    });

    els.spec.addEventListener('change', function () {
      state.spec = C.getIdPhotoSpec(els.spec.value);
      state.offsetX = 0;
      state.offsetY = 0;
      syncControls();
      renderResult(null);
      scheduleRender();
    });

    els.zoom.addEventListener('input', function () {
      state.zoom = clamp(parseInt(els.zoom.value, 10) || MIN_ZOOM, MIN_ZOOM, MAX_ZOOM);
      els.zoomValue.textContent = state.zoom + '%';
      scheduleRender();
    });

    els.rotate.addEventListener('input', function () {
      state.rotate = clamp(parseInt(els.rotate.value, 10) || 0, -180, 180);
      els.rotateValue.textContent = state.rotate + '°';
      scheduleRender();
    });

    els.guides.addEventListener('change', function () {
      state.showGuides = !!els.guides.checked;
      drawGuides();
      syncDatasets();
    });

    els.sheetGuides.addEventListener('change', function () {
      state.sheetGuides = !!els.sheetGuides.checked;
      renderSheet();
      updateSheetInfo();
    });

    els.format.addEventListener('change', function () {
      state.output.format = els.format.value === 'png' ? 'png' : 'jpg';
      syncControls();
    });
    els.quality.addEventListener('input', function () {
      state.output.quality = clamp(parseInt(els.quality.value, 10) || 92, 10, 100);
      els.qualityValue.textContent = state.output.quality + '%';
    });

    els.savePhotoBtn.addEventListener('click', function () { handleSave('photo'); });
    els.saveSheetBtn.addEventListener('click', function () { handleSave('sheet'); });

    els.overlay.addEventListener('pointerdown', onPointerDown);
    els.overlay.addEventListener('pointermove', onPointerMove);
    els.overlay.addEventListener('pointerup', endPointer);
    els.overlay.addEventListener('pointercancel', endPointer);
    els.overlay.addEventListener('wheel', onWheel, { passive: false });
    els.overlay.addEventListener('keydown', onOverlayKeydown);
  }

  function init() {
    setDataset('idPhotoReady', 'false');
    setDataset('idPhotoResult', '');
    setDataset('idPhotoSaving', 'false');
    state.spec = C.getIdPhotoSpec(els.spec.value);
    syncControls();
    updateSheetInfo();
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
