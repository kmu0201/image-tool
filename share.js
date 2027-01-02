/* 모두닷 이미지 편집기 — 결과 공유 (공통 모듈)
 *
 *  - 결과 화면의 [data-share-tool] 버튼 하나로 "이 페이지 링크 + 한 줄 요약"을 공유합니다.
 *    · 모바일(navigator.share 지원): 기기 기본 공유 시트(제목 + 요약 + 주소)
 *    · 데스크톱(navigator.share 미지원): 클립보드에 복사 + 짧은 안내 토스트
 *  - 공유 문구에는 결과 크기·형식·파일 수 같은 집계 수치만 넣습니다.
 *    사진 내용·파일 이름·워터마크 문구·EXIF 등 입력 내용은 읽지 않으며 서버로 보내지 않습니다.
 *  - DOM API(createElement·textContent)만 사용합니다. HTML 문자열 주입·eval·외부 요청 없음.
 */
(function () {
  'use strict';

  var MIME_LABEL = { 'image/png': 'PNG', 'image/jpeg': 'JPG', 'image/webp': 'WebP' };

  function rootData() {
    return document.documentElement ? document.documentElement.dataset : {};
  }

  /* "1200x800:image/png" / "1200x800:image/jpeg:center" 에서 크기·형식만 읽습니다. */
  function parseSaved(raw) {
    var m = /^(\d{2,6})x(\d{2,6}):(image\/[a-z0-9.+-]+)/i.exec(String(raw || ''));
    if (!m) return null;
    return {
      width: m[1],
      height: m[2],
      ext: MIME_LABEL[m[3].toLowerCase()] || '이미지'
    };
  }

  function cropSaved() { return parseSaved(rootData().cropSaved); }
  function wmSaved() { return parseSaved(rootData().wmSaved); }

  function faviconCount() {
    var n = parseInt(String(rootData().favCount || ''), 10);
    return (isFinite(n) && n > 0) ? n : 0;
  }

  /* 도구별 공유 문구 — 결과 수치(크기·형식·개수)만 사용합니다. */
  var CONFIG = {
    crop: {
      title: '이미지 자르기·회전',
      desc: '사진 비율 자르기·회전·반전과 EXIF 위치정보 제거를 브라우저에서 하는 무료 도구',
      ready: function () { return !!cropSaved(); },
      summary: function () {
        var s = cropSaved();
        return s ? '이미지 자르기로 ' + s.width + '×' + s.height + ' ' + s.ext + ' 이미지를 만들었어요' : '';
      }
    },
    watermark: {
      title: '이미지 워터마크',
      desc: '한글·영문 문구로 투명도·회전·바둑판 워터마크를 넣는 무료 도구',
      ready: function () { return !!wmSaved(); },
      summary: function () {
        var s = wmSaved();
        return s ? '워터마크를 넣어 ' + s.width + '×' + s.height + ' ' + s.ext + ' 이미지를 만들었어요' : '';
      }
    },
    favicon: {
      title: '파비콘 생성기',
      desc: '이미지 하나로 16~512px PNG와 favicon.ico, HTML 코드를 만드는 무료 도구',
      ready: function () { return String(rootData().favReady || '') === 'true' && faviconCount() > 0; },
      summary: function () {
        var n = faviconCount();
        return n ? '파비콘 파일 ' + n + '개를 만들었어요' : '';
      }
    }
  };

  function pageUrl() {
    return location.origin + location.pathname;
  }

  function buildShare(key) {
    var cfg = CONFIG[key];
    var url = pageUrl();
    var summary = '';
    try { summary = String(cfg.summary() || ''); } catch (e) { summary = ''; }
    summary = summary.replace(/\s+/g, ' ').trim().slice(0, 140) || cfg.desc;
    return {
      title: cfg.title,
      text: '[' + cfg.title + '] ' + summary,
      url: url,
      clipboard: '[' + cfg.title + '] ' + summary + '\n' + url
    };
  }

  function isReady(key) {
    var cfg = CONFIG[key];
    if (!cfg) return false;
    try { return !!cfg.ready(); } catch (e) { return false; }
  }

  /* ---------- 클립보드 복사 ---------- */
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.className = 'share-copy-proxy';
    ta.textContent = text;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.setAttribute('tabindex', '-1');
    document.body.appendChild(ta);
    var ok = false;
    try {
      ta.select();
      ok = !!document.execCommand('copy');
    } catch (e) { ok = false; }
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return legacyCopy(text); }
      );
    }
    return Promise.resolve(legacyCopy(text));
  }

  /* ---------- 안내 토스트 ---------- */
  var toastEl = null;
  var toastTimer = null;

  function showToast(message) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'share-toast';
      toastEl.className = 'share-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('is-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-show');
    }, 2200);
  }

  function copyResult(data) {
    copyText(data.clipboard).then(function (ok) {
      if (ok) showToast('링크와 요약을 복사했어요');
      else showToast('자동 복사가 안 됐어요. 주소창의 링크를 직접 복사해 주세요.');
    });
  }

  function onShareClick(btn) {
    var key = btn.getAttribute('data-share-tool');
    if (!CONFIG[key]) return;
    if (!isReady(key)) {
      showToast('결과가 나오면 공유할 수 있어요.');
      return;
    }
    var data = buildShare(key);
    if (typeof navigator.share === 'function') {
      navigator.share({ title: data.title + ' — 모두닷', text: data.text, url: data.url })
        .catch(function (err) {
          if (err && err.name === 'AbortError') return; /* 사용자가 공유 시트를 닫음 */
          copyResult(data); /* 공유 시트를 못 열면 클립보드 복사로 대체 */
        });
    } else {
      copyResult(data);
    }
  }

  var buttons = [];
  function sync() {
    buttons.forEach(function (btn) {
      var hide = !isReady(btn.getAttribute('data-share-tool'));
      if (btn.hidden !== hide) btn.hidden = hide;
    });
  }

  function init() {
    buttons = Array.prototype.slice.call(document.querySelectorAll('[data-share-tool]'));
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () { onShareClick(btn); });
    });
    sync();
    if (typeof MutationObserver === 'function') {
      var mo = new MutationObserver(sync);
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-crop-saved', 'data-wm-saved', 'data-fav-ready', 'data-fav-count']
      });
      mo.observe(document.body, {
        attributes: true, subtree: true,
        attributeFilter: ['hidden']
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
