#!/usr/bin/env python3
"""로컬 HTTP 서버 + Playwright(Chromium)로 이미지 툴 전체 동작을 검증한다.

준비:
  python3 tests/make-test-images.py
  python3 -m http.server 8777 --bind 127.0.0.1 --directory . &

실행:
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
  LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \
  python3 tests/browser-check.py
"""
import io
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
FIX = ROOT / "tests" / "fixtures"
BASE = os.environ.get("IMAGE_TOOL_URL", "http://127.0.0.1:8777")
TMP = pathlib.Path(tempfile.mkdtemp(prefix="imagetool-test-"))
if not (FIX / "gps-photo.jpg").exists():
    subprocess.run([sys.executable, str(ROOT / "tests" / "make-test-images.py")], check=True)

errors = []
console_errors = []
checks = 0

MENU_ITEMS = ["생활·금융 계산기", "계약·서류 점검", "오늘 환율", "이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기", "QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"]
MENU_GROUPS = ["💰 생활·금융", "📁 문서·이미지", "💼 비즈니스"]

MOBILE_READABILITY_JS = r"""() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const dz = document.getElementById('dropzone');
  const sp = document.querySelector('.settings-panel');
  const cross = Array.from(document.querySelectorAll('.crosslink-grid .crosslink-banner')).map(a => {
    const r = a.getBoundingClientRect();
    return { top: Math.round(r.top + scrollY), h: Math.round(r.height), bottom: Math.round(r.bottom + scrollY) };
  });
  const toggle = document.querySelector('.nav-tools > summary');
  const main = document.querySelector('main') || document.body;
  const skip = new Set(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','SVG','CANVAS','OPTION','TITLE']);
  let total = 0, small = 0;
  const w = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const s = norm(n.nodeValue); if (!s) continue;
    const p = n.parentElement; if (!p || skip.has(p.tagName)) continue;
    const cs = getComputedStyle(p);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
    const d = p.closest('details'); if (d && !d.open && !p.closest('summary')) continue;
    if (p.closest('[hidden], [aria-hidden="true"]')) continue;
    const br = p.getBoundingClientRect(); if (br.width === 0 || br.height === 0) continue;
    total += s.length;
    if (parseFloat(cs.fontSize) < 13) small += s.length;
  }
  const h1 = document.querySelector('h1');
  const h1cs = h1 ? getComputedStyle(h1) : null;
  return {
    vw, vh,
    overflow: document.documentElement.scrollWidth - vw,
    bodyOverflow: document.body.scrollWidth - vw,
    dropzoneTop: dz ? Math.round(dz.getBoundingClientRect().top + scrollY) : null,
    settingsTop: sp ? Math.round(sp.getBoundingClientRect().top + scrollY) : null,
    cross,
    toggleBg: toggle ? getComputedStyle(toggle).backgroundColor : null,
    smallChars: small, totalChars: total,
    h1Lines: h1 && h1cs ? Math.round(h1.getBoundingClientRect().height / (parseFloat(h1cs.lineHeight) || 20)) : null,
    h1Text: h1 ? norm(h1.innerText) : '',
  };
}"""


def check_mobile_readability(page, tag):
    m = page.evaluate(MOBILE_READABILITY_JS)
    check(m["dropzoneTop"] is not None and m["dropzoneTop"] <= 650, f"{tag} 390×844: 드롭존 top {m['dropzoneTop']}px ≤ 650px")
    if tag == "index":
        check(m["settingsTop"] is not None and m["settingsTop"] <= 780, f"index 390×844: 처리 설정 top {m['settingsTop']}px ≤ 780px (첫 화면에 진입)")
    check(m["overflow"] <= 0 and m["bodyOverflow"] <= 0, f"{tag} 390×844: 가로 넘침 0 (doc={m['overflow']}, body={m['bodyOverflow']})")
    check(m["toggleBg"] == "rgba(255, 255, 255, 0.1)", f"{tag} 390×844: 전체 도구 유리 버튼 rgba(255,255,255,.1) ({m['toggleBg']})")
    check(m["smallChars"] == 0, f"{tag} 390×844: 13px 미만 본문 글자 0자 ({m['smallChars']}/{m['totalChars']})")
    check(m["h1Lines"] == 1, f"{tag} 390×844: h1 1줄 ({m['h1Text']!r}, {m['h1Lines']}줄)")
    chips = m["cross"]
    rows = {}
    for c in chips:
        rows[c["top"]] = rows.get(c["top"], 0) + 1
    check(len(chips) == 6 and all(c["h"] <= 44 for c in chips) and sorted(rows.values()) == [3, 3],
          f"{tag} 390×844: 교차 링크 칩 6개 2줄(3+3) ≤44px ({[c['h'] for c in chips]} / tops {[c['top'] for c in chips]})")
    return m


def check(cond, label):
    global checks
    checks += 1
    if cond:
        print("  ✓", label)
    else:
        errors.append(label)
        print("  ✗", label)


def attach(page, tag):
    page.on("pageerror", lambda exc: console_errors.append(f"[{tag}] pageerror: {exc}"))
    page.on(
        "console",
        lambda msg: console_errors.append(f"[{tag}] console.{msg.type}: {msg.text}")
        if msg.type == "error" and "ERR_FAILED" not in msg.text
        else None,
    )


def block_external(route):
    url = route.request.url
    if url.startswith(BASE):
        route.continue_()
    else:
        route.abort()


def prev_run(page):
    return page.evaluate("() => Number(document.documentElement.dataset.toolRun || '0')")


def wait_run_done(page, prev, expect_done=None, timeout_ms=20000):
    page.wait_for_function(
        """([prev, expect]) => {
            const d = document.documentElement.dataset;
            if (!(Number(d.toolRun || '0') > prev)) return false;
            if (d.toolPending === 'true' || d.toolBusy === 'true') return false;
            const s = document.getElementById('summary').textContent || '';
            if (!s.includes('완료')) return false;
            if (expect != null) {
                const m = s.match(/(\\d+)장 완료/);
                if (!m || Number(m[1]) !== expect) return false;
            }
            return true;
        }""",
        arg=[prev, expect_done],
        timeout=timeout_ms,
    )


def parse_size_bytes(text):
    m = re.search(r"([\d.]+)\s*(B|KB|MB)", text)
    if not m:
        return None
    val = float(m.group(1))
    unit = m.group(2)
    return val * {"B": 1, "KB": 1024, "MB": 1024 * 1024}[unit]


def wait_summary(page, prev, needle, timeout_ms=60000):
    page.wait_for_function(
        """([prev, needle]) => {
            const d = document.documentElement.dataset;
            if (!(Number(d.toolRun || '0') > prev)) return false;
            if (d.toolPending === 'true' || d.toolBusy === 'true') return false;
            const s = document.getElementById('summary').textContent || '';
            return s.includes(needle);
        }""",
        arg=[prev, needle],
        timeout=timeout_ms,
    )


def prev_heic_run(page):
    return page.evaluate("() => Number(document.documentElement.dataset.heicRun || '0')")


def wait_heic_run(page, prev, expect_done=None, timeout_ms=60000):
    page.wait_for_function(
        """([prev, expect]) => {
            const d = document.documentElement.dataset;
            if (!(Number(d.heicRun || '0') > prev)) return false;
            if (d.heicPending === 'true' || d.heicBusy === 'true') return false;
            const s = document.getElementById('summary').textContent || '';
            if (!s.includes('완료')) return false;
            if (expect != null) {
                const m = s.match(/(\\d+)장 완료/);
                if (!m || Number(m[1]) !== expect) return false;
            }
            return true;
        }""",
        arg=[prev, expect_done],
        timeout=timeout_ms,
    )


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox"])
        ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", accept_downloads=True)
        page = ctx.new_page()
        attach(page, "main")
        page.route("**/*", block_external)
        page.goto(f"{BASE}/index.html", wait_until="load")

        print("== 1. 첫 화면 · modudot 메뉴 · 보안 배지 ==")
        check("이미지 툴" in page.title(), "title에 이미지 툴 포함")
        check("100% 기기 내부 처리 · 서버 전송 없음" in page.locator(".trust-badge").inner_text() and page.locator(".trust-badge svg").count() == 1, "상단 100% 기기 내부 처리 배지(1줄, 라인 SVG 자물쇠)")
        check(page.locator("#modudot-menu-life a").all_text_contents() == MENU_ITEMS, "모두닷 서비스 메뉴 9개 순서")
        check(page.locator("#modudot-menu-life .modudot-menu-group").count() == 3 and page.locator("#modudot-menu-life .modudot-menu-title").all_text_contents() == MENU_GROUPS, "모두닷 서비스 메뉴 3그룹(생활·금융/문서·이미지/비즈니스)")
        check(page.locator('#modudot-menu-life a[aria-current="page"]').text_content() == "이미지 편집기", "현재 페이지 이미지 편집기 표시")
        check(page.locator(".site-header").count() == 1 and page.locator(".nav-tools").count() == 1, "1줄 유리 네이비 헤더 · 전체 도구 메뉴 1개만 유지")
        toggle = page.locator('.nav-tools > summary[aria-controls="modudot-menu-life"]')
        toggle.click()
        check(page.locator("#modudot-menu-life").is_visible(), "모두닷 서비스 드롭다운 열림")
        check(page.locator("#modudot-menu-life a:visible").count() == 9, "열린 드롭다운에 9개 항목 표시")
        check(page.locator("#modudot-menu-life .modudot-menu-title:visible").count() == 3, "열린 드롭다운에 3그룹 제목 표시")
        page.keyboard.press("Escape")
        check(not page.locator("#modudot-menu-life").is_visible(), "Escape로 드롭다운 닫힘")
        page.evaluate("() => document.activeElement && document.activeElement.blur()")
        page.mouse.move(8, 300)  # hover·focus 해제 후 0.15s 색 전환 완료를 기다린다
        page.wait_for_timeout(250)
        check(page.evaluate("() => getComputedStyle(document.querySelector('.nav-tools > summary')).backgroundColor") == "rgba(255, 255, 255, 0.1)", "전체 도구 버튼 무채색 유리 rgba(255,255,255,.1)")
        # FAQ: 첫 4개만 바로 보이고 나머지는 '질문 더 보기'로 접힘 (DOM 8개 그대로)
        check(page.locator("#faq details.faq-item").count() == 8, "index FAQ 8개 DOM 유지")
        check(page.locator("#faq details.faq-item:visible").count() == 4, "index FAQ 첫 화면 4개만 보임")
        faq_more = page.locator("#faq details.faq-more")
        check(faq_more.count() == 1 and "질문 더 보기" in page.locator("#faq details.faq-more > summary").inner_text(), "index '질문 더 보기 (4개)' 접힘 존재")
        page.locator("#faq details.faq-more > summary").click()
        check(page.locator("#faq details.faq-item:visible").count() == 8, "index 질문 더 보기 열면 FAQ 8개 전부 표시")
        page.locator("#faq details.faq-more > summary").click()
        check(page.locator("#faq details.faq-item:visible").count() == 4, "index 질문 더 보기 다시 접힘")
        check(page.locator("#zip-btn").is_disabled(), "파일 없을 때 ZIP 버튼 비활성")
        check(page.locator("#empty-state").is_visible(), "초기 빈 상태 안내 표시")

        overflow_desktop = page.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
        check(overflow_desktop["doc"] <= overflow_desktop["w"] and overflow_desktop["body"] <= overflow_desktop["w"], "데스크톱 1280px 가로 넘침 0")

        # 처리 설정: 컴팩트 3열 그리드 + 고급 설정 접이식(details) + 결과 패널 전체 너비
        lay = page.evaluate(
            """() => {
                const sp = document.querySelector('.settings-panel');
                const rp = document.querySelector('.results-panel');
                const cg = document.querySelector('.core-grid');
                const adv = document.querySelector('details.adv-settings');
                const cols = cg ? getComputedStyle(cg).gridTemplateColumns.split(' ').filter(Boolean).length : 0;
                return {
                    settingsH: sp ? Math.round(sp.getBoundingClientRect().height) : null,
                    settingsW: sp ? Math.round(sp.getBoundingClientRect().width) : null,
                    resultsW: rp ? Math.round(rp.getBoundingClientRect().width) : null,
                    cols, advCount: document.querySelectorAll('details.adv-settings').length,
                    advOpen: adv ? adv.open : null,
                    advSummary: adv ? adv.querySelector('summary').innerText : '',
                    targetInAdv: !!(adv && adv.querySelector('#target-size')),
                    presetRow: Array.from(document.querySelectorAll('.preset-btn')).map(b => Math.round(b.getBoundingClientRect().top)).every((t, i, a) => i === 0 || t === a[0]),
                };
            }"""
        )
        check(lay["cols"] == 3, f"index 데스크톱: 핵심 옵션 3열 그리드 ({lay['cols']}열)")
        check(lay["settingsH"] is not None and lay["settingsH"] <= 420, f"index 데스크톱: 처리 설정 패널 높이 {lay['settingsH']}px ≤ 420px")
        check(lay["settingsW"] == lay["resultsW"] and lay["settingsW"] >= 900, f"index 데스크톱: 설정·결과 패널 나란히 전체 너비 ({lay['settingsW']}/{lay['resultsW']})")
        check(lay["presetRow"], "index 데스크톱: 빠른 프리셋 3개 칩 한 줄")
        check(lay["advCount"] == 1 and lay["advOpen"] is False and "고급 설정" in lay["advSummary"] and lay["targetInAdv"], "index 데스크톱: 고급 설정 details 접힘 · 목표 용량은 안쪽")
        check(not page.locator("#target-size").is_visible(), "index 데스크톱: 접힌 상태에서 목표 용량 컨트롤 숨김")
        page.locator("details.adv-settings > summary").click()
        check(page.locator("details.adv-settings").evaluate("el => el.open") and page.locator("#target-size").is_visible(), "index 데스크톱: 고급 설정 열면 목표 용량 컨트롤 표시")
        page.locator("details.adv-settings > summary").click()
        check(not page.locator("#target-size").is_visible(), "index 데스크톱: 고급 설정 다시 접힘")

        print("== 1-1. 반응형 해상도별 레이아웃 (가로 넘침 0 · 첫 화면에 입력·설정 · 중앙 정렬) ==")
        for vw, vh in [(768, 1024), (1280, 800), (1366, 768), (1440, 900), (1920, 1080), (2560, 1440), (3840, 2160)]:
            page.set_viewport_size({"width": vw, "height": vh})
            page.evaluate("() => window.scrollTo(0, 0)")
            page.wait_for_timeout(120)
            rr = page.evaluate(
                """() => {
                    const q = s => document.querySelector(s);
                    const sp = q('.settings-panel'), dz = q('#dropzone'), cg = q('.core-grid'), wrap = q('.wrap');
                    return {
                        overflow: document.documentElement.scrollWidth - innerWidth,
                        settingsBottom: Math.round(sp.getBoundingClientRect().bottom + scrollY),
                        dropzoneBottom: Math.round(dz.getBoundingClientRect().bottom + scrollY),
                        cols: getComputedStyle(cg).gridTemplateColumns.split(' ').filter(Boolean).length,
                        wrapW: Math.round(wrap.getBoundingClientRect().width),
                        wrapLeft: Math.round(wrap.getBoundingClientRect().left),
                        vw: innerWidth,
                    };
                }"""
            )
            check(rr["overflow"] <= 0, f"반응형 {vw}×{vh}: 가로 넘침 0 ({rr['overflow']})")
            check(rr["dropzoneBottom"] <= vh and rr["settingsBottom"] <= vh,
                  f"반응형 {vw}×{vh}: 첫 화면에 드롭존({rr['dropzoneBottom']}px)·처리 설정({rr['settingsBottom']}px) ≤ {vh}px")
            exp_cols = 3 if vw >= 960 else 2
            check(rr["cols"] == exp_cols, f"반응형 {vw}×{vh}: 핵심 옵션 그리드 {exp_cols}열 ({rr['cols']}열)")
            if vw >= 1280:
                centered = abs(rr["wrapLeft"] - (rr["vw"] - rr["wrapLeft"] - rr["wrapW"])) <= 1
                check(centered and 1040 <= rr["wrapW"] <= 1440, f"반응형 {vw}×{vh}: 컨테이너 {rr['wrapW']}px 중앙 정렬 (≤1440px)")
        page.set_viewport_size({"width": 1280, "height": 900})
        page.wait_for_timeout(100)

        print("== 2. 순수 함수 코어 (검증 · 파일명 · 크기 · 포맷 · ZIP) ==")
        core = page.evaluate(
            """() => {
                const C = window.ImageToolCore;
                const r = {};
                r.tooLarge = C.validateImageFile({name: 'big.jpg', type: 'image/jpeg', size: 51 * 1024 * 1024});
                r.txt = C.validateImageFile({name: 'note.txt', type: 'text/plain', size: 10});
                r.svg = C.validateImageFile({name: 'x.svg', type: 'image/svg+xml', size: 10});
                r.mimeOnly = C.validateImageFile({name: 'photo', type: 'image/png', size: 1234});
                r.extOnly = C.validateImageFile({name: 'photo.JPG', type: '', size: 1234});
                r.sanitize = C.sanitizeFilename('../../etc/<img src=x>\\u202e.JPG');
                r.sanitizeLong = C.sanitizeFilename('a'.repeat(300) + '.png').length;
                r.out1 = C.buildOutputFilename('photo.JPG', 'image/webp', '-web');
                r.out2 = C.buildOutputFilename('photo-web.jpg', 'image/webp', '-web');
                r.out3 = C.buildOutputFilename('..\\\\..\\\\evil?.<jpg>.jpeg', 'image/jpeg', '-clean');
                r.size1 = C.computeOutputSize(4000, 3000, 1280);
                r.size2 = C.computeOutputSize(500, 300, 1920);
                r.size3 = C.computeOutputSize(1600, 1200, null);
                r.gifOrig = C.pickOutputMime('image/gif', 'original', true);
                r.webpOn = C.pickOutputMime('image/png', 'webp', true);
                r.webpOffPng = C.pickOutputMime('image/png', 'webp', false);
                r.webpOffJpg = C.pickOutputMime('image/jpeg', 'webp', false);
                r.savings = C.computeSavingsPercent(1000, 250);
                r.bytes = [C.formatBytes(512), C.formatBytes(1536), C.formatBytes(2.5 * 1024 * 1024)];
                return r;
            }"""
        )
        check(core["tooLarge"]["ok"] is False and core["tooLarge"]["code"] == "too_large", "50MB 초과 파일 거부")
        check(core["txt"]["ok"] is False and core["txt"]["code"] == "type", "이미지 아닌 파일 거부")
        check(core["svg"]["ok"] is False, "SVG 거부")
        check(core["mimeOnly"]["ok"] is True and core["extOnly"]["ok"] is True, "MIME 또는 확장자만 있어도 허용")
        check("/" not in core["sanitize"] and "<" not in core["sanitize"] and "\u202e" not in core["sanitize"], "위험 문자·경로·양방향문자 제거")
        check(core["sanitizeLong"] <= 120, "긴 파일명 길이 제한(≤120)")
        check(core["out1"] == "photo-web.webp", "출력 파일명 접미사·확장자 생성")
        check(core["out2"] == "photo-web.webp", "같은 접미사 중복 방지")
        check(core["out3"].endswith("-clean.jpg") and "<" not in core["out3"] and ".." not in core["out3"] and "/" not in core["out3"] and "?" not in core["out3"], "위험 파일명 출력 이름 정리")
        check(core["size1"] == {"width": 1280, "height": 960, "scaled": True}, "4000×3000 → 1280×960 비율 유지")
        check(core["size2"] == {"width": 500, "height": 300, "scaled": False}, "제한보다 작으면 원본 유지")
        check(core["size3"]["width"] == 1600, "원본 유지 옵션")
        check(core["gifOrig"] == "image/png" and core["webpOn"] == "image/webp", "GIF→PNG, WebP 선택")
        check(core["webpOffPng"] == "image/png" and core["webpOffJpg"] == "image/jpeg", "WebP 미지원 시 PNG/JPG 폴백")
        check(gif_ok := abs(core["savings"] - 75.0) < 0.01, "절감률 계산")
        check(core["bytes"] == ["512 B", "1.50 KB", "2.50 MB"], "용량 표시 형식")

        zip_bytes = page.evaluate(
            """async () => {
                const C = window.ImageToolCore;
                const b1 = new TextEncoder().encode('hello modudot');
                const b2 = new Uint8Array([0, 1, 2, 255]);
                const blob = C.createZipBlob([
                    {name: '한글 사진.jpg', bytes: b1},
                    {name: '한글 사진.jpg', bytes: b2},
                    {name: '../evil.txt', bytes: new TextEncoder().encode('safe')}
                ]);
                const u8 = new Uint8Array(await blob.arrayBuffer());
                return Array.from(u8);
            }"""
        )
        z = zipfile.ZipFile(io.BytesIO(bytes(zip_bytes)))
        names = z.namelist()
        check(len(names) == 3, "ZIP STORE 생성: 항목 3개")
        check(z.testzip() is None, "ZIP CRC 검증 통과")
        check(names[0] == "한글 사진.jpg" and names[1] == "한글 사진 (1).jpg", "ZIP 중복 파일명 자동 구분 + UTF-8 파일명")
        check("/" not in names[2] and ".." not in names[2], "ZIP 경로 순회 파일명 정리")
        check(z.read(names[0]) == b"hello modudot" and z.read(names[1]) == bytes([0, 1, 2, 255]), "ZIP 내용 일치")

        print("== 3. 실제 EXIF/GPS 이미지 파싱 ==")
        parsed = page.evaluate(
            """async () => {
                const C = window.ImageToolCore;
                const j = await (await fetch('/tests/fixtures/gps-photo.jpg')).arrayBuffer();
                const p = await (await fetch('/tests/fixtures/transparent-banner.png')).arrayBuffer();
                const c = await (await fetch('/tests/fixtures/clean-photo.jpg')).arrayBuffer();
                const mj = C.inspectImageMetadata(new Uint8Array(j));
                const mp = C.inspectImageMetadata(new Uint8Array(p));
                const mc = C.inspectImageMetadata(new Uint8Array(c));
                return {j: mj, p: mp, c: mc};
            }"""
        )
        mj = parsed["j"]
        check(mj["format"] == "jpeg" and mj["hasExif"] and mj["hasGps"], "JPEG EXIF·GPS 탐지")
        check(abs(mj["gps"]["latitude"] - 37.5665) < 1e-5 and abs(mj["gps"]["longitude"] - 126.978) < 1e-5, "도분초→십진수 GPS 변환 (37.5665, 126.978)")
        check(mj["exif"]["make"] == "ModuCam" and mj["exif"]["model"] == "ModuCam X100", "카메라 제조사·모델 판독")
        check(mj["exif"]["orientation"] == 1 and mj["exif"]["orientationLabel"] == "정상", "Orientation 판독")
        check("2026-12-26 09:30:00" == mj["exif"]["dateTimeOriginal"].replace(":", "-", 2) or mj["exif"]["dateTimeOriginal"] == "2026:12:26 09:30:00", "촬영 일시 판독")
        check(mj["exif"]["exposureText"] == "1/125초" and mj["exif"]["fNumberText"] == "f/2.8", "노출·조리개 판독")
        mp = parsed["p"]
        check(mp["format"] == "png" and mp["hasExif"] and mp["hasGps"] and mp["xmp"], "PNG eXIf·GPS·XMP 탐지")
        check(len(mp["textChunks"]) == 3 and {c["keyword"] for c in mp["textChunks"]} == {"Author", "Comment", "XML:com.adobe.xmp"}, "PNG tEXt·iTXt 청크 탐지")
        check(not parsed["c"]["hasExif"] and not parsed["c"]["hasPrivacyMetadata"], "EXIF 없는 JPEG는 깨끗함으로 판정")

        print("== 4. 잘못된 파일 안내 ==")
        page.set_input_files("#file-input", [str(FIX / "not-image.txt")])
        page.wait_for_timeout(200)
        check(page.locator("#alert").is_visible(), "이미지 아닌 파일 경고 표시")
        check("not-image.txt" in page.locator("#alert").inner_text() and "JPG" in page.locator("#alert").inner_text(), "거부 사유와 파일명 표시")
        check(page.locator(".file-item").count() == 0, "잘못된 파일은 목록에 추가하지 않음")

        print("== 5. GPS 사진 + 투명 PNG 업로드 · 기본 처리 ==")
        requests_during_upload = []
        page.on("request", lambda req: requests_during_upload.append(req.url) if "127.0.0.1" in req.url else None)
        prev = prev_run(page)
        page.set_input_files("#file-input", [str(FIX / "gps-photo.jpg"), str(FIX / "transparent-banner.png")])
        wait_run_done(page, prev, expect_done=2)
        check(len(requests_during_upload) == 0, "업로드·처리 중 추가 네트워크 요청 0건 (기기 내부 처리)")
        check(page.locator(".file-item").count() == 2, "파일 2장 목록 표시")
        check(not page.locator("#alert").is_visible(), "정상 파일 추가 시 경고 숨김")

        gps_item = page.locator(".file-item").nth(0)
        gps_text = gps_item.inner_text()
        check("⚠️ 위치정보 포함" in gps_item.locator(".badges").inner_text(), "GPS 사진에 ⚠️ 위치정보 포함 배지")
        check("37.566500, 126.978000" in gps_text, "GPS 십진수 좌표 표시")
        check("37°33'59.40\"N" in gps_text, "GPS 도분초 표시")
        check("ModuCam X100" in gps_text and "2026-12-26 09:30:00" in gps_text, "카메라·촬영 일시 표시")
        check("1/125초 · f/2.8 · ISO 200 · 35mm" in gps_text, "노출 정보 표시")
        check("✅ 위치·메타데이터 없음" in gps_text, "처리 후 메타데이터 없음 검증 표시")
        check("gps-photo-min.jpg" in gps_text, "결과 파일명 표시")
        before_b = parse_size_bytes(gps_item.locator(".stat-block.before .stat-sub").inner_text())
        after_b = parse_size_bytes(gps_item.locator(".stat-block.after .stat-sub").inner_text())
        check(before_b and after_b and after_b < before_b * 0.8, f"기본 82% 압축 용량 감소 ({before_b} → {after_b})")
        check("절감" in gps_item.locator(".savings-pill").inner_text(), "절감률 배지 표시")
        check("1600 × 1200px" in gps_item.locator(".stat-block.before .stat-value").inner_text(), "처리 전 해상도 표시")

        png_item = page.locator(".file-item").nth(1)
        png_text = png_item.inner_text()
        check("⚠️ 위치정보 포함" in png_item.locator(".badges").inner_text(), "PNG eXIf GPS에도 위치정보 배지")
        check("XMP 있음" in png_text and "텍스트 메타데이터 3개" in png_item.locator(".badges").inner_text(), "PNG XMP·텍스트 배지")
        check("✅ 위치·메타데이터 없음" in png_text, "PNG 원본 유지 처리 후 메타데이터 없음")
        check("transparent-banner-min.png" in png_text, "PNG 출력 파일명")
        check("2장 완료" in page.locator("#summary").inner_text(), "요약 2장 완료")
        check(not page.locator("#zip-btn").is_disabled(), "완료 후 ZIP 버튼 활성")
        page.screenshot(path=str(TMP / "local-desktop.png"), full_page=True)

        print("== 6. 프리셋: 웹 업로드용 압축 (JPG · 80% · 최대 1920px) ==")
        prev = prev_run(page)
        page.click('.preset-btn[data-preset="web"]')
        check(page.locator("#quality-value").inner_text() == "80%", "프리셋 화질 80%")
        check(page.locator("#format").input_value() == "jpg" and page.locator("#bg-row").is_visible(), "프리셋 JPG + 배경색 표시")
        check(page.locator("#max-size").input_value() == "1920", "프리셋 최대 1920px")
        wait_run_done(page, prev, expect_done=2)
        gps_item = page.locator(".file-item").nth(0)
        png_item = page.locator(".file-item").nth(1)
        check("gps-photo-web.jpg" in gps_item.inner_text(), "GPS 사진 JPG 결과 파일명")
        check("800 × 600px" in png_item.locator(".stat-block.after .stat-value").inner_text() and "JPG" in png_item.locator(".stat-block.after .stat-sub").inner_text(), "PNG → 800×600 JPG 변환")
        check("✅ 위치·메타데이터 없음" in png_item.inner_text(), "JPG 변환 후 메타데이터 없음")
        with page.expect_download() as dl_info:
            png_item.locator(".file-actions button").click()
        d = dl_info.value
        out_jpg = TMP / "png-to-jpg.jpg"
        d.save_as(str(out_jpg))
        check(d.suggested_filename == "transparent-banner-web.jpg", "개별 다운로드 파일명")
        im = Image.open(out_jpg)
        corner = im.convert("RGB").getpixel((0, 0))
        center = im.convert("RGB").getpixel((400, 300))
        check(im.format == "JPEG" and im.size == (800, 600), "다운로드 JPG 열기 성공")
        check(all(v >= 250 for v in corner), f"투명 PNG → JPG 배경 흰색 (corner={corner})")
        check(center[1] > center[0] and center[1] > center[2], f"JPG 중앙 초록 도형 유지 (center={center})")
        check(len(im.getexif()) == 0 and "exif" not in im.info, "다운로드 JPG에 EXIF 없음")

        print("== 7. 프리셋: 위치정보·EXIF만 제거 ==")
        prev = prev_run(page)
        page.click('.preset-btn[data-preset="strip"]')
        check(page.locator("#quality-value").inner_text() == "100%" and page.locator("#format").input_value() == "original", "프리셋 화질 100%·원본 포맷")
        check("재인코딩으로 용량이 커질 수 있음" in page.locator('.preset-btn[data-preset="strip"]').inner_text(), "strip 프리셋 라벨에 재인코딩 시 용량 증가 가능 안내")
        wait_run_done(page, prev, expect_done=2)
        gps_item = page.locator(".file-item").nth(0)
        png_item = page.locator(".file-item").nth(1)
        check("gps-photo-clean.jpg" in gps_item.inner_text(), "EXIF 제거 프리셋 결과 파일명")
        check("1600 × 1200px" in gps_item.locator(".stat-block.after .stat-value").inner_text(), "원본 해상도 유지")
        check("✅ 위치·메타데이터 없음" in gps_item.inner_text(), "EXIF 제거 후 재검사 통과")
        check("transparent-banner-clean.png" in png_item.inner_text(), "PNG 결과 파일명")
        with page.expect_download() as dl_info:
            gps_item.locator(".file-actions button").click()
        out_jpg2 = TMP / "gps-clean.jpg"
        dl_info.value.save_as(str(out_jpg2))
        im2 = Image.open(out_jpg2)
        check(len(im2.getexif()) == 0 and "exif" not in im2.info, "다운로드 JPG에서 GPS·EXIF 제거 확인")
        with page.expect_download() as dl_info:
            png_item.locator(".file-actions button").click()
        out_png = TMP / "banner-clean.png"
        dl_info.value.save_as(str(out_png))
        im3 = Image.open(out_png)
        check(im3.mode == "RGBA" and im3.convert("RGBA").getpixel((0, 0))[3] == 0, "PNG 투명도 유지")
        check("exif" not in im3.info and "XML:com.adobe.xmp" not in im3.info and not any(k in im3.info for k in ("Author", "Comment")), "PNG 텍스트·eXIf·XMP 제거 확인")

        print("== 8. 프리셋: WebP 변환 + ZIP 일괄 다운로드 ==")
        prev = prev_run(page)
        page.click('.preset-btn[data-preset="webp"]')
        wait_run_done(page, prev, expect_done=2)
        gps_item = page.locator(".file-item").nth(0)
        png_item = page.locator(".file-item").nth(1)
        check("gps-photo-webp.webp" in gps_item.inner_text() and "WebP" in gps_item.locator(".stat-block.after .stat-sub").inner_text(), "GPS 사진 WebP 변환")
        check("transparent-banner-webp.webp" in png_item.inner_text(), "PNG WebP 변환")
        check("✅ 위치·메타데이터 없음" in gps_item.inner_text() and "✅ 위치·메타데이터 없음" in png_item.inner_text(), "WebP 결과 재검사 통과")
        before_zip = page.locator("#summary").inner_text()
        with page.expect_download() as dl_info:
            page.click("#zip-btn")
        zip_path = TMP / "batch.zip"
        dl_info.value.save_as(str(zip_path))
        check(dl_info.value.suggested_filename.startswith("modudot-images-") and dl_info.value.suggested_filename.endswith(".zip"), "ZIP 파일명")
        zz = zipfile.ZipFile(zip_path)
        check(zz.testzip() is None, "ZIP 일괄 다운로드 CRC 통과")
        check(sorted(zz.namelist()) == ["gps-photo-webp.webp", "transparent-banner-webp.webp"], f"ZIP 구성 {sorted(zz.namelist())}")
        with tempfile.NamedTemporaryFile(suffix=".webp", delete=False) as f:
            f.write(zz.read("transparent-banner-webp.webp"))
            wp = f.name
        im4 = Image.open(wp)
        check(im4.format == "WEBP" and im4.size == (800, 600), "ZIP 내 WebP 이미지 열기")
        check(im4.convert("RGBA").getpixel((0, 0))[3] == 0, "WebP 투명도 유지")
        check(len(im4.getexif()) == 0 and "exif" not in im4.info, "WebP EXIF 없음")
        check("완료" in page.locator("#summary").inner_text(), "ZIP 후 요약 유지")
        page.screenshot(path=str(TMP / "local-webp.png"), full_page=True)

        print("== 9. 직접 입력 크기 · 화질 슬라이더 · 잘못된 입력 ==")
        page.select_option("#format", "jpg")
        page.select_option("#max-size", "custom")
        check(page.locator("#custom-size-row").is_visible(), "직접 입력 칸 표시")
        prev = prev_run(page)
        page.fill("#custom-size", "640")
        wait_run_done(page, prev, expect_done=2)
        gps_item = page.locator(".file-item").nth(0)
        check("640 × 480px" in gps_item.locator(".stat-block.after .stat-value").inner_text(), "직접 입력 640px → 640×480")
        check("gps-photo-min.jpg" in gps_item.inner_text(), "수동 설정 결과 파일명 -min")
        page.fill("#custom-size", "5")
        page.wait_for_timeout(150)
        check(page.locator("#custom-size-error").is_visible(), "16 미만 직접 입력 오류 표시")
        check("16~10,000" in page.locator("#progress").inner_text(), "잘못된 크기 안내 문구")
        prev = prev_run(page)
        page.fill("#custom-size", "1600")
        wait_run_done(page, prev, expect_done=2)

        # 품질 82% vs 40% (JPG, 원본 크기)
        prev = prev_run(page)
        page.select_option("#max-size", "original")
        wait_run_done(page, prev, expect_done=2)
        prev = prev_run(page)
        page.eval_on_selector("#quality", "el => { el.value = '82'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        wait_run_done(page, prev, expect_done=2)
        size82 = parse_size_bytes(page.locator(".file-item").nth(0).locator(".stat-block.after .stat-sub").inner_text())
        prev = prev_run(page)
        page.eval_on_selector("#quality", "el => { el.value = '40'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        wait_run_done(page, prev, expect_done=2)
        size40 = parse_size_bytes(page.locator(".file-item").nth(0).locator(".stat-block.after .stat-sub").inner_text())
        check(size82 and size40 and size40 < size82 * 0.75, f"화질 40%가 82%보다 작음 ({size82} → {size40})")

        print("== 10. 파일명 XSS · 전부 삭제 ==")
        evil_name = "<img src=x onerror=window.__xss=1>.jpg"
        evil_file = TMP / evil_name.replace("/", "_")
        shutil.copyfile(FIX / "gps-photo.jpg", evil_file)
        prev = prev_run(page)
        page.set_input_files("#file-input", [str(evil_file)])
        wait_run_done(page, prev, expect_done=3)
        check(page.evaluate("() => window.__xss === undefined"), "파일명 스크립트 주입 실행 안 됨")
        check(page.locator(".file-item").nth(2).locator(".file-name img").count() == 0, "파일명이 HTML로 해석되지 않음")
        check("<img src=x" in page.locator(".file-item").nth(2).locator(".file-name").inner_text(), "파일명 원문 그대로 텍스트 표시")
        note = page.locator(".file-item").nth(2).locator(".file-note").inner_text()
        check("<" not in note and ">" not in note, f"저장 파일명에서 위험 문자 제거 ({note})")
        page.click("#clear-btn")
        check(page.locator(".file-item").count() == 0 and page.locator("#empty-state").is_visible(), "전체 삭제 후 빈 상태")

        print("== 11. 모바일·데스크톱 가로 넘침 ==")
        for w, h in [(320, 700), (390, 844), (414, 896)]:
            page.set_viewport_size({"width": w, "height": h})
            prev = prev_run(page)
            page.set_input_files("#file-input", [str(FIX / "gps-photo.jpg")])
            wait_run_done(page, prev, expect_done=1)
            page.click('.nav-tools > summary[aria-controls="modudot-menu-life"]')
            m = page.evaluate(
                """() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth,
                          links: Array.from(document.querySelectorAll('#modudot-menu-life a')).filter(a => a.offsetParent !== null).length})"""
            )
            check(m["doc"] <= m["w"] and m["body"] <= m["w"], f"모바일 {w}px 가로 넘침 0 (doc={m['doc']}, w={m['w']})")
            check(m["links"] == 9, f"모바일 {w}px 드롭다운 9개 항목 표시")
            if w == 390:
                check_mobile_readability(page, "index")
                page.screenshot(path=str(TMP / "local-mobile.png"), full_page=True)
            page.keyboard.press("Escape")
            page.click("#clear-btn")
            page.wait_for_timeout(100)
        page.set_viewport_size({"width": 1280, "height": 900})

        print("== 12. 개인정보 마스킹 페이지 (mask.html) ==")
        mask_ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", accept_downloads=True)
        mp = mask_ctx.new_page()
        attach(mp, "mask")
        mp.route("**/*", block_external)
        mp.goto(f"{BASE}/mask.html", wait_until="load")

        check("개인정보 마스킹" in mp.title(), "mask: title에 개인정보 마스킹 포함")
        check("100% 기기 내부 처리 — 신분증·계약서가 서버로 전송되지 않습니다" in mp.locator(".trust-badge").inner_text() and mp.locator(".trust-badge svg").count() == 1, "mask: 상단 100% 기기 내부 처리 배지")
        check(mp.locator("#modudot-menu-life a").all_text_contents() == MENU_ITEMS, "mask: 모두닷 서비스 메뉴 9개 순서")
        check(mp.locator("#modudot-menu-life .modudot-menu-title").all_text_contents() == MENU_GROUPS, "mask: 모두닷 서비스 메뉴 3그룹 제목")
        check(mp.locator("#faq details.faq-item").count() == 10, "mask: FAQ 10개 DOM 유지")
        check(mp.locator("#faq details.faq-item:visible").count() == 4, "mask: FAQ 첫 화면 4개만 보임")
        mfaq = mp.locator("#faq details.faq-more")
        check(mfaq.count() == 1 and "질문 더 보기" in mp.locator("#faq details.faq-more > summary").inner_text(), "mask: '질문 더 보기 (6개)' 접힘 존재")
        mp.locator("#faq details.faq-more > summary").click()
        check(mp.locator("#faq details.faq-item:visible").count() == 10, "mask: 질문 더 보기 열면 FAQ 10개 전부 표시")
        mp.locator("#faq details.faq-more > summary").click()
        check(mp.locator('#modudot-menu-life a[aria-current="page"]').text_content() == "이미지 편집기", "mask: 현재 페이지 이미지 편집기 표시")
        mask_chips = [a.get_attribute("href") for a in mp.locator(".crosslink-wrap a.crosslink-banner").all()]
        check(len(mask_chips) == 6 and "./index.html" in mask_chips and "./mask.html" not in mask_chips, "mask: 상단 다른 이미지 도구 6개 배너(자기 자신 제외)")
        check(mp.locator(".mask-settings a.crosslink-banner").get_attribute("href") == "./index.html", "mask: '가린 뒤 더 줄이기' 링크")
        check(mp.locator("#dropzone").is_visible() and mp.locator("#mask-workspace").is_hidden(), "mask: 초기 드롭존 표시 · 에디터 숨김")
        check(mp.locator("#download-btn").is_disabled(), "mask: 이미지 없을 때 저장 버튼 비활성")
        ov = mp.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
        check(ov["doc"] <= ov["w"] and ov["body"] <= ov["w"], "mask: 데스크톱 1280px 가로 넘침 0")

        def mask_sample(nx1, ny1, nx2, ny2, step=12):
            return mp.evaluate(
                """([nx1, ny1, nx2, ny2, step]) => {
                    const c = document.getElementById('mask-canvas');
                    const ctx = c.getContext('2d');
                    const x0 = Math.round(c.width * nx1), y0 = Math.round(c.height * ny1);
                    const x1 = Math.round(c.width * nx2), y1 = Math.round(c.height * ny2);
                    const w = Math.max(1, x1 - x0);
                    const data = ctx.getImageData(x0, y0, w, Math.max(1, y1 - y0)).data;
                    const out = [];
                    for (let i = 0; i < data.length; i += 4 * step) out.push(data[i], data[i + 1], data[i + 2]);
                    return out;
                }""",
                [nx1, ny1, nx2, ny2, step],
            )

        def sample_diff(a, b, threshold=24):
            n = min(len(a), len(b)) // 3
            changed = 0
            for i in range(n):
                if abs(a[i * 3] - b[i * 3]) + abs(a[i * 3 + 1] - b[i * 3 + 1]) + abs(a[i * 3 + 2] - b[i * 3 + 2]) > threshold:
                    changed += 1
            return changed

        def mask_scroll_overlay():
            mp.evaluate("() => document.getElementById('mask-overlay').scrollIntoView({block: 'center', behavior: 'instant'})")
            mp.wait_for_timeout(80)
            return mp.locator("#mask-overlay").bounding_box()

        def mask_drag(x1, y1, x2, y2):
            box = mask_scroll_overlay()
            mp.mouse.move(box["x"] + box["width"] * x1, box["y"] + box["height"] * y1)
            mp.mouse.down()
            mp.mouse.move(box["x"] + box["width"] * ((x1 + x2) / 2), box["y"] + box["height"] * ((y1 + y2) / 2), steps=4)
            mp.mouse.move(box["x"] + box["width"] * x2, box["y"] + box["height"] * y2, steps=4)
            mp.mouse.up()

        def mask_pixel(nx, ny):
            return mp.evaluate(
                """([nx, ny]) => {
                    const c = document.getElementById('mask-canvas');
                    return Array.from(c.getContext('2d').getImageData(Math.round(c.width * nx), Math.round(c.height * ny), 1, 1).data);
                }""",
                [nx, ny],
            )

        def mask_regions():
            return mp.evaluate("() => document.documentElement.dataset.maskRegions")

        MASK_IMG = pathlib.Path("/workspace/modudot-verify/gps-test.jpg")
        if not MASK_IMG.exists():
            MASK_IMG = FIX / "gps-photo.jpg"

        mask_requests = []
        mp.on("request", lambda req: mask_requests.append(req.url) if req.url.startswith(BASE) else None)
        mp.set_input_files("#mask-file-input", [str(MASK_IMG)])
        mp.wait_for_function("() => document.documentElement.dataset.maskReady === 'true'", timeout=15000)

        print("-- 12-1. 사진 열기 · EXIF/GPS 사전 감지")
        info = mp.locator("#editor-file-name").inner_text()
        check("gps-test.jpg" in info and "1600 × 1200px" in info and "JPG" in info, f"mask: 파일 정보 표시 ({info})")
        check("⚠️ 위치정보 포함" in mp.locator("#mask-badges").inner_text(), "mask: ⚠️ 위치정보 포함 배지")
        meta_text = mp.locator("#mask-meta-box").inner_text()
        check("37.566500, 126.978000" in meta_text and "ModuCam X100" in meta_text, "mask: GPS 좌표·카메라 판독")
        check("2026-12-26 09:30:00" in meta_text and "1/125초 · f/2.8 · ISO 200 · 35mm" in meta_text, "mask: 촬영 일시·노출 정보")
        check(mp.locator("#region-count").inner_text() == "0개" and mp.locator("#region-empty").is_visible(), "mask: 영역 0개 안내")
        check(mp.locator("#undo-btn").is_disabled() and mp.locator("#clear-regions-btn").is_disabled(), "mask: 실행 취소·전체 지우기 초기 비활성")
        check(mp.locator("#mosaic-value").inner_text() == "20px", "mask: 기본 모자이크 블록 크기 20px (해상도 비례)")
        check(mp.locator("#download-btn").inner_text() == "⬇ 저장 (EXIF만 제거)", "mask: 영역 없을 때 저장 버튼 문구")
        check(mp.locator("#download-btn").is_enabled(), "mask: 이미지 열면 저장 버튼 활성")
        check(mp.evaluate("() => { const c = document.getElementById('mask-canvas'); return [c.width, c.height]; }") == [1600, 1200], "mask: 미리보기 캔버스 1600×1200")

        print("-- 12-2. 모자이크 영역 그리기")
        MOSAIC = (0.06, 0.72, 0.36, 0.93)
        SOLID = (0.55, 0.40, 0.80, 0.60)
        BLUR = (0.68, 0.16, 0.84, 0.34)
        before_mosaic = mask_sample(*MOSAIC)
        before_solid = mask_sample(*SOLID)
        solid_center = ((SOLID[0] + SOLID[2]) / 2, (SOLID[1] + SOLID[3]) / 2)
        solid_before_px = mask_pixel(*solid_center)
        mask_drag(*MOSAIC)
        check(mask_regions() == "1", "mask: 영역 1개 생성")
        check("1. 모자이크 20px" in mp.locator("#region-list").inner_text(), "mask: 영역 목록 '1. 모자이크 20px'")
        mosaic_changed = sample_diff(before_mosaic, mask_sample(*MOSAIC))
        check(mosaic_changed >= 10, f"mask: 모자이크 영역 미리보기 픽셀 변화 {mosaic_changed}개")
        check(mp.locator("#undo-btn").is_enabled() and mp.locator("#clear-regions-btn").is_enabled(), "mask: 영역 생성 후 실행 취소·전체 지우기 활성")
        check(mp.locator("#download-btn").inner_text() == "⬇ 가린 이미지 저장", "mask: 영역 생성 후 저장 버튼 문구")
        check(mp.locator(".region-chip.is-selected").count() == 0, "mask: 그린 직후에는 선택 상태 아님")

        print("-- 12-3. 단색 채우기 영역 그리기")
        mp.click('.mode-btn[data-mode="solid"]')
        check(mp.locator("#solid-opt").is_visible() and mp.locator("#mosaic-opt").is_hidden(), "mask: 단색 채우기 설정 표시")
        check("1. 모자이크 20px" in mp.locator("#region-list").inner_text(), "mask: 방식 전환해도 기존 영역 유지")
        check(mp.locator(".swatch-black").get_attribute("aria-pressed") == "true", "mask: 기본 색상 검정 선택")
        mp.click(".swatch-white")
        check(mp.locator("#solid-hex").inner_text() == "#ffffff" and mp.locator(".swatch-white").get_attribute("aria-pressed") == "true", "mask: 흰색 스와치 선택")
        mp.click(".swatch-black")
        check(mp.locator("#solid-hex").inner_text() == "#000000", "mask: 검정 스와치 되선택")
        mask_drag(*SOLID)
        check(mask_regions() == "2", "mask: 영역 2개 생성")
        check("2. 단색 #000000 (검정)" in mp.locator("#region-list").inner_text(), "mask: 영역 목록 '2. 단색 #000000 (검정)'")
        solid_px = mask_pixel(*solid_center)
        check(solid_px[:3] == [0, 0, 0], f"mask: 단색 영역 미리보기 픽셀 검정 {solid_px}")
        check(sample_diff(before_solid, mask_sample(*SOLID)) >= 20, "mask: 단색 영역 미리보기 픽셀 변화")
        mp.screenshot(path=str(TMP / "mask-desktop.png"), full_page=True)

        print("-- 12-4. 실행 취소(Undo)")
        mp.click("#undo-btn")
        check(mask_regions() == "1", "mask: Undo 1회 → 영역 1개")
        check("단색" not in mp.locator("#region-list").inner_text(), "mask: Undo로 단색 영역 제거")
        check(mask_pixel(*solid_center) == solid_before_px, "mask: Undo 후 단색 영역 원래 픽셀로 복원")
        mp.click("#undo-btn")
        check(mask_regions() == "0" and mp.locator("#undo-btn").is_disabled(), "mask: Undo 2회 → 영역 0개 · Undo 비활성")
        mp.click('.mode-btn[data-mode="mosaic"]')
        mask_drag(*MOSAIC)
        mp.click('.mode-btn[data-mode="solid"]')
        mask_drag(*SOLID)
        check(mask_regions() == "2", "mask: 두 영역 다시 그리기")

        print("-- 12-5. 클릭 선택 · 선택 영역 설정 변경 · 개별 삭제 · Ctrl+Z")
        box = mask_scroll_overlay()
        mp.mouse.click(box["x"] + box["width"] * 0.21, box["y"] + box["height"] * 0.82)
        check(mp.locator(".region-chip.is-selected").count() == 1, "mask: 영역 클릭 선택")
        check("1. 모자이크 20px" in mp.locator(".region-chip.is-selected").inner_text(), "mask: 1번 모자이크 영역 선택 표시")
        check(mp.locator("#select-note").is_visible() and "1번 영역" in mp.locator("#select-note").inner_text(), "mask: 선택 안내 문구 표시")
        check(mp.locator(".mode-btn.is-active").get_attribute("data-mode") == "mosaic" and mp.locator("#mosaic-size").input_value() == "20", "mask: 선택한 영역의 설정이 컨트롤에 반영")
        mp.eval_on_selector("#mosaic-size", "el => { el.value = '40'; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); }")
        check("1. 모자이크 40px" in mp.locator("#region-list").inner_text(), "mask: 선택 영역 블록 크기 40px로 변경")
        mp.keyboard.press("Control+z")
        check("1. 모자이크 20px" in mp.locator("#region-list").inner_text(), "mask: Ctrl+Z로 블록 크기 되돌림")
        mp.click('.mode-btn[data-mode="blur"]')
        check("1. 블러 12px" in mp.locator("#region-list").inner_text() and mp.locator("#blur-opt").is_visible(), "mask: 선택 영역을 블러로 전환 (강도 12px)")
        mp.keyboard.press("Control+z")
        check("1. 모자이크 20px" in mp.locator("#region-list").inner_text(), "mask: Ctrl+Z로 모자이크 복원")
        mp.keyboard.press("Escape")
        check(mp.locator(".region-chip.is-selected").count() == 0 and mp.locator("#select-note").is_hidden(), "mask: Esc로 선택 해제")
        mp.click(".region-chip:nth-child(2) .region-x")
        check(mask_regions() == "1" and "단색" not in mp.locator("#region-list").inner_text(), "mask: 목록 ✕로 개별 영역 삭제")
        mp.click("#undo-btn")
        check(mask_regions() == "2" and "단색" in mp.locator("#region-list").inner_text(), "mask: 삭제 Undo 복원")

        mp.click('.mode-btn[data-mode="blur"]')
        before_blur = mask_sample(*BLUR)
        mask_drag(*BLUR)
        check(mask_regions() == "3" and "3. 블러 12px" in mp.locator("#region-list").inner_text(), "mask: 블러 영역 새로 그리기")
        blur_changed = sample_diff(before_blur, mask_sample(*BLUR))
        check(blur_changed >= 5, f"mask: 블러 영역 미리보기 픽셀 변화 {blur_changed}개")
        mp.click(".region-chip:nth-child(3) .region-x")
        check(mask_regions() == "2", "mask: 블러 영역 삭제 후 2개")
        check(len(mask_requests) == 0, f"mask: 열기·그리기·삭제 중 네트워크 요청 0건 ({mask_requests[:2]})")

        print("-- 12-6. 저장 · 가림 픽셀 · EXIF 없음 재검증")
        with mp.expect_download() as dl_info:
            mp.click("#download-btn")
        d = dl_info.value
        out_jpg = TMP / "masked.jpg"
        d.save_as(str(out_jpg))
        mp.wait_for_function("() => document.documentElement.dataset.maskResult === 'clean' && document.documentElement.dataset.maskSaving === 'false'", timeout=15000)
        check(d.suggested_filename == "gps-test-masked.jpg", f"mask: 저장 파일명 {d.suggested_filename}")
        verify_text = mp.locator("#result-verify").inner_text()
        check("✅ 저장 결과 메타데이터 없음" in verify_text, f"mask: 저장 결과 메타데이터 없음 검증 표시 ({verify_text})")
        stats_text = mp.locator("#result-stats").inner_text()
        check("1600 × 1200px" in stats_text and "JPG" in stats_text and "가린 영역 2개" in stats_text, f"mask: 저장 결과 요약 ({stats_text})")
        check("gps-test-masked.jpg" in mp.locator("#result-note").inner_text(), "mask: 저장 파일명 안내")
        raw_jpg = out_jpg.read_bytes()
        m_img = Image.open(out_jpg)
        check(m_img.format == "JPEG" and m_img.size == (1600, 1200), "mask: 다운로드 JPG 열기 성공")
        check(len(m_img.getexif()) == 0 and "exif" not in m_img.info, "mask: 다운로드 JPG에 EXIF 없음")
        check(b"Exif\x00\x00" not in raw_jpg and b"ModuCam" not in raw_jpg and b"http://ns.adobe.com/xap" not in raw_jpg, "mask: 다운로드 바이트에 EXIF·GPS·XMP 없음")

        orig_im = Image.open(MASK_IMG).convert("RGB")
        out_rgb = m_img.convert("RGB")

        def grad(im, rect):
            g = im.convert("L")
            px = g.load()
            x0, y0, x1, y1 = int(1600 * rect[0]), int(1200 * rect[1]), int(1600 * rect[2]), int(1200 * rect[3])
            tot = cnt = 0
            for y in range(y0, y1, 2):
                for x in range(x0, x1 - 1, 2):
                    tot += abs(px[x, y] - px[x + 1, y])
                    cnt += 1
            return tot / max(1, cnt)

        def mad(rect):
            a, b = orig_im.load(), out_rgb.load()
            x0, y0, x1, y1 = int(1600 * rect[0]), int(1200 * rect[1]), int(1600 * rect[2]), int(1200 * rect[3])
            tot = cnt = 0
            for y in range(y0, y1, 2):
                for x in range(x0, x1, 2):
                    ca, cb = a[x, y], b[x, y]
                    tot += abs(ca[0] - cb[0]) + abs(ca[1] - cb[1]) + abs(ca[2] - cb[2])
                    cnt += 1
            return tot / max(1, cnt) / 3

        gm0, gm1 = grad(orig_im, MOSAIC), grad(out_rgb, MOSAIC)
        check(gm1 < gm0 * 0.5, f"mask: 모자이크 영역 디테일 감소 ({gm0:.2f} → {gm1:.2f})")
        sx0, sy0, sx1, sy1 = int(1600 * SOLID[0] + 4), int(1200 * SOLID[1] + 4), int(1600 * SOLID[2] - 4), int(1200 * SOLID[3] - 4)
        opx = out_rgb.load()
        dark = all(max(opx[x, y]) <= 8 for y in range(sy0, sy1, 12) for x in range(sx0, sx1, 12))
        check(dark, "mask: 다운로드 단색 영역 내부 검정")
        mad_mosaic, mad_solid, mad_untouched = mad(MOSAIC), mad(SOLID), mad((0.08, 0.08, 0.30, 0.20))
        check(mad_mosaic > 5 and mad_solid > 20 and mad_untouched < 3, f"mask: 영역별 픽셀 변화 (mosaic {mad_mosaic:.1f}, solid {mad_solid:.1f}, untouched {mad_untouched:.2f})")

        print("-- 12-7. 저장 포맷 PNG · WebP")
        mp.select_option("#mask-format", "png")
        check(mp.locator("#mask-quality").is_disabled(), "mask: PNG 선택 시 화질 슬라이더 비활성")
        check("is-pending" in (mp.locator("#result-verify").get_attribute("class") or ""), "mask: 설정 변경 시 재검증 안내")
        with mp.expect_download() as dl_info:
            mp.click("#download-btn")
        d2 = dl_info.value
        out_png = TMP / "masked.png"
        d2.save_as(str(out_png))
        mp.wait_for_function("() => document.documentElement.dataset.maskResult === 'clean' && document.documentElement.dataset.maskSaving === 'false'", timeout=15000)
        check(d2.suggested_filename == "gps-test-masked.png", f"mask: PNG 저장 파일명 {d2.suggested_filename}")
        p_img = Image.open(out_png)
        check(p_img.format == "PNG" and p_img.size == (1600, 1200) and len(p_img.getexif()) == 0 and "exif" not in p_img.info, "mask: PNG 저장 · EXIF 없음")
        check(b"Exif\x00\x00" not in out_png.read_bytes() and b"eXIf" not in out_png.read_bytes(), "mask: PNG 바이트에 EXIF·eXIf 청크 없음")
        mp.select_option("#mask-format", "webp")
        check(mp.locator("#mask-quality").is_enabled(), "mask: WebP 선택 시 화질 슬라이더 활성")
        with mp.expect_download() as dl_info:
            mp.click("#download-btn")
        d3 = dl_info.value
        out_webp = TMP / "masked.webp"
        d3.save_as(str(out_webp))
        mp.wait_for_function("() => document.documentElement.dataset.maskResult === 'clean' && document.documentElement.dataset.maskSaving === 'false'", timeout=15000)
        check(d3.suggested_filename == "gps-test-masked.webp", f"mask: WebP 저장 파일명 {d3.suggested_filename}")
        w_img = Image.open(out_webp)
        check(w_img.format == "WEBP" and len(w_img.getexif()) == 0 and "exif" not in w_img.info, "mask: WebP 저장 · EXIF 없음")
        check("✅ 저장 결과 메타데이터 없음" in mp.locator("#result-verify").inner_text(), "mask: WebP 결과도 메타데이터 없음")
        mp.select_option("#mask-format", "original")

        print("-- 12-8. 파일명 XSS · 다른 사진 열기")
        evil_name = "<img src=x onerror=window.__maskXss=1>.jpg"
        evil_file = TMP / evil_name
        shutil.copyfile(MASK_IMG, evil_file)
        mp.set_input_files("#mask-file-input", [str(evil_file)])
        mp.wait_for_function("() => document.documentElement.dataset.maskReady === 'true' && document.getElementById('editor-file-name').textContent.indexOf('img src=x') !== -1", timeout=15000)
        check(mp.evaluate("() => window.__maskXss === undefined"), "mask: 파일명 스크립트 주입 실행 안 됨")
        check(mp.locator("#editor-file-name img").count() == 0, "mask: 파일명이 HTML로 해석되지 않음")
        check("<img src=x" in mp.locator("#editor-file-name").inner_text(), "mask: 파일명 원문 그대로 텍스트 표시")
        check(mask_regions() == "0", "mask: 다른 사진 열면 영역 초기화")
        with mp.expect_download() as dl_info:
            mp.click("#download-btn")
        d4 = dl_info.value
        check("<" not in d4.suggested_filename and ">" not in d4.suggested_filename and d4.suggested_filename.endswith("-masked.jpg"), f"mask: 위험 문자 제거된 저장 파일명 {d4.suggested_filename}")
        check("✅ 저장 결과 메타데이터 없음" in mp.locator("#result-verify").inner_text(), "mask: 위험 파일명 결과도 메타데이터 없음")
        mask_ctx.close()

        print("-- 12-9. 모바일 390px · 터치로 영역 그리기")
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR", has_touch=True, is_mobile=True, device_scale_factor=2, accept_downloads=True)
        mob = mctx.new_page()
        attach(mob, "mask-mobile")
        mob.route("**/*", block_external)
        mob.goto(f"{BASE}/mask.html", wait_until="load")
        mo = mob.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
        check(mo["doc"] <= mo["w"] and mo["body"] <= mo["w"], f"mask 모바일: 초기 390px 가로 넘침 0 (doc={mo['doc']}, w={mo['w']})")
        mob.set_input_files("#mask-file-input", [str(MASK_IMG)])
        mob.wait_for_function("() => document.documentElement.dataset.maskReady === 'true'", timeout=15000)
        mob.wait_for_timeout(200)
        mo = mob.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
        check(mo["doc"] <= mo["w"] and mo["body"] <= mo["w"], f"mask 모바일: 사진 연 뒤 가로 넘침 0 (doc={mo['doc']}, w={mo['w']})")
        mob.evaluate("() => document.getElementById('mask-overlay').scrollIntoView({block: 'center', behavior: 'instant'})")
        mob.wait_for_timeout(120)
        mbox = mob.locator("#mask-overlay").bounding_box()
        cdp = mctx.new_cdp_session(mob)

        def touch_drag(x1, y1, x2, y2):
            sx, sy = mbox["x"] + mbox["width"] * x1, mbox["y"] + mbox["height"] * y1
            ex, ey = mbox["x"] + mbox["width"] * x2, mbox["y"] + mbox["height"] * y2
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy, "id": 1}]})
            for i in range(1, 6):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx + (ex - sx) * i / 5, "y": sy + (ey - sy) * i / 5, "id": 1}]})
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

        touch_drag(0.2, 0.2, 0.5, 0.45)
        check(mob.evaluate("() => document.documentElement.dataset.maskRegions") == "1", "mask 모바일: 터치 드래그로 영역 1개 생성")
        check("1. 모자이크 20px" in mob.locator("#region-list").inner_text(), "mask 모바일: 영역 목록 표시")
        mo = mob.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
        check(mo["doc"] <= mo["w"] and mo["body"] <= mo["w"], f"mask 모바일: 영역 그린 뒤 가로 넘침 0 (doc={mo['doc']}, w={mo['w']})")
        mob.screenshot(path=str(TMP / "mask-mobile.png"), full_page=True)
        mctx.close()

        print("== 13. index 목표 용량 압축 (100KB · 직접 입력 KB · 해상도 자동 축소) ==")
        page.set_viewport_size({"width": 1280, "height": 900})
        prev = prev_run(page)
        page.set_input_files("#file-input", [str(FIX / "gps-photo.jpg")])
        wait_run_done(page, prev, expect_done=1)
        # 목표 용량은 '고급 설정' 접이식 안에 있으므로 먼저 펼칩니다.
        page.locator("details.adv-settings > summary").click()
        check(page.locator("#target-size").is_visible(), "고급 설정 펼치면 목표 용량 선택 표시")
        prev = prev_run(page)
        page.select_option("#target-size", "100")
        check(page.locator("#adv-state").is_visible() and "목표 100KB" in page.locator("#adv-state").inner_text(), f"고급 설정 요약에 목표 용량 상태 표시 ({page.locator('#adv-state').inner_text()})")
        check(page.locator("#quality").is_disabled() and page.locator("#quality-value").inner_text() == "자동", "목표 용량 선택 시 화질 자동 잠금")
        check(page.locator("#format").input_value() == "jpg", "목표 용량 선택 시 포맷 JPG 자동 선택")
        check(page.locator('#format option[value="original"]').is_disabled() and page.locator('#format option[value="png"]').is_disabled(), "목표 용량 모드에서 원본 유지·PNG 옵션 잠금")
        wait_summary(page, prev, "목표 100KB 달성")
        item = page.locator(".file-item").nth(0)
        item_text = item.inner_text()
        check("🎯 목표 100KB 달성" in item.locator(".badges").inner_text(), "목표 100KB 달성 배지")
        tline = item.locator(".target-line").inner_text()
        check("목표 100KB 이하 달성" in tline and "화질" in tline and "1600 × 1200px" in tline, f"목표 달성 상세 문구 ({tline[:48]}…)")
        after_100 = parse_size_bytes(item.locator(".stat-block.after .stat-sub").inner_text())
        check(after_100 is not None and after_100 <= 100 * 1024, f"100KB 목표 결과 크기 ≤ 102,400 bytes ({after_100})")
        check("목표 100KB 달성 1/1장" in page.locator("#summary").inner_text(), "요약에 목표 100KB 달성 1/1장 표시")
        check("✅ 위치·메타데이터 없음" in item_text and "gps-photo-100kb.jpg" in item_text, "목표 압축과 EXIF 제거 동시 동작·파일명 -100kb")
        with page.expect_download() as dl_info:
            item.locator(".file-actions button").click()
        d = dl_info.value
        out_t100 = TMP / "target-100.jpg"
        d.save_as(str(out_t100))
        check(d.suggested_filename == "gps-photo-100kb.jpg", "목표 압축 다운로드 파일명")
        check(out_t100.stat().st_size <= 100 * 1024, f"다운로드 파일 실측 ≤ 100KB ({out_t100.stat().st_size} bytes)")
        im_t100 = Image.open(out_t100)
        check(im_t100.format == "JPEG" and im_t100.size == (1600, 1200), "목표 압축 결과 JPG 열기 성공")
        check(len(im_t100.getexif()) == 0 and "exif" not in im_t100.info, "목표 압축 결과 EXIF 없음")

        prev = prev_run(page)
        page.select_option("#target-size", "custom")
        check(page.locator("#custom-target-row").is_visible(), "직접 입력 KB 칸 표시")
        wait_summary(page, prev, "목표 300KB 달성")
        prev = prev_run(page)
        page.fill("#custom-target", "15")
        wait_summary(page, prev, "목표 15KB 달성")
        item = page.locator(".file-item").nth(0)
        tline = item.locator(".target-line").inner_text()
        dims_text = item.locator(".stat-block.after .stat-value").inner_text()
        after_15 = parse_size_bytes(item.locator(".stat-block.after .stat-sub").inner_text())
        check("목표 15KB 이하 달성" in tline, f"직접 입력 15KB 목표 달성 ({tline[:44]}…)")
        check(after_15 is not None and after_15 <= 15 * 1024, f"15KB 결과 ≤ 15,360 bytes ({after_15})")
        check(dims_text != "1600 × 1200px", f"목표가 작으면 해상도 자동 축소 ({dims_text})")
        check("🎯 목표 15KB 달성" in item.locator(".badges").inner_text(), "목표 15KB 달성 배지")
        check("gps-photo-15kb.jpg" in item.inner_text(), "직접 입력 목표 파일명 -15kb")
        with page.expect_download() as dl_info:
            item.locator(".file-actions button").click()
        out_15 = TMP / "target-15.jpg"
        dl_info.value.save_as(str(out_15))
        im_15 = Image.open(out_15)
        check(im_15.format == "JPEG" and im_15.size[0] < 1600 and im_15.size[1] < 1200, f"15KB 결과 해상도 축소 확인 {im_15.size}")
        check(out_15.stat().st_size <= 15 * 1024, "15KB 다운로드 실측 크기 확인")

        page.fill("#custom-target", "0")
        page.wait_for_timeout(200)
        check(page.locator("#custom-target-error").is_visible(), "목표 용량 0 입력 오류 표시")
        check("목표 용량" in page.locator("#progress").inner_text(), "목표 용량 잘못된 입력 안내 문구")
        prev = prev_run(page)
        page.select_option("#target-size", "100")
        wait_summary(page, prev, "목표 100KB 달성")
        prev = prev_run(page)
        page.select_option("#format", "webp")
        wait_summary(page, prev, "목표 100KB 달성")
        item = page.locator(".file-item").nth(0)
        check("WebP" in item.locator(".stat-block.after .stat-sub").inner_text() and "목표 100KB 이하 달성" in item.locator(".target-line").inner_text(), "목표 100KB + WebP 압축")
        after_webp = parse_size_bytes(item.locator(".stat-block.after .stat-sub").inner_text())
        check(after_webp is not None and after_webp <= 100 * 1024, f"WebP 목표 결과 ≤ 100KB ({after_webp})")
        check("gps-photo-100kb.webp" in item.inner_text(), "WebP 목표 파일명 -100kb.webp")

        prev = prev_run(page)
        page.click('.preset-btn[data-preset="strip"]')
        wait_run_done(page, prev, expect_done=1)
        check(page.locator("#target-size").input_value() == "none", "프리셋 클릭 시 목표 용량 해제")
        check(not page.locator("#adv-state").is_visible(), "프리셋 클릭 시 고급 설정 목표 상태 배지 사라짐")
        check(page.locator("#quality").is_enabled() and not page.locator('#format option[value="original"]').is_disabled(), "목표 해제 후 화질·포맷 옵션 복원")
        check(page.locator(".target-line").count() == 0, "목표 해제 후 목표 배지·문구 사라짐")
        page.click("#clear-btn")
        check(page.locator(".file-item").count() == 0, "목표 압축 테스트 후 목록 비움")

        print("== 14. 증명사진 규격 페이지 (id-photo.html) ==")
        id_ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", accept_downloads=True)
        ip = id_ctx.new_page()
        attach(ip, "id-photo")
        ip.route("**/*", block_external)
        ip.goto(f"{BASE}/id-photo.html", wait_until="load")

        check("증명사진 규격" in ip.title(), "id-photo: title에 증명사진 규격 포함")
        check("100% 기기 내부 처리 · 서버 전송 없음" in ip.locator(".trust-badge").inner_text() and ip.locator(".trust-badge svg").count() == 1, "id-photo: 상단 100% 기기 내부 처리 배지(1줄)")
        check(ip.locator("#modudot-menu-life a").all_text_contents() == MENU_ITEMS, "id-photo: 모두닷 서비스 메뉴 9개 순서")
        check(ip.locator("#modudot-menu-life .modudot-menu-title").all_text_contents() == MENU_GROUPS, "id-photo: 모두닷 서비스 메뉴 3그룹 제목")
        check(ip.locator('#modudot-menu-life a[aria-current="page"]').text_content() == "이미지 편집기", "id-photo: 현재 페이지 이미지 편집기 표시")
        check(ip.locator('.crosslink-wrap a[href="./index.html"]').count() >= 1 and ip.locator('.crosslink-wrap a[href="./heic.html"]').count() >= 1, "id-photo: 압축·변환기·HEIC 변환기 바로가기 배너")
        check(ip.locator("#dropzone").is_visible() and ip.locator("#idphoto-workspace").is_hidden(), "id-photo: 초기 드롭존 표시 · 에디터 숨김")
        check(ip.locator("#save-photo-btn").is_disabled() and ip.locator("#save-sheet-btn").is_disabled(), "id-photo: 사진 없을 때 저장 버튼 비활성")
        iov = ip.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
        check(iov["doc"] <= iov["w"] and iov["body"] <= iov["w"], "id-photo: 데스크톱 1280px 가로 넘침 0")

        id_requests = []
        ip.on("request", lambda req: id_requests.append(req.url) if req.url.startswith(BASE) else None)
        ip.set_input_files("#id-file-input", [str(FIX / "gps-photo.jpg")])
        ip.wait_for_function("() => document.documentElement.dataset.idPhotoReady === 'true'", timeout=15000)

        print("-- 14-1. 사진 열기 · 규격 프리셋 · 가이드라인")
        info = ip.locator("#editor-file-name").inner_text()
        check("gps-photo.jpg" in info and "1600 × 1200px" in info and "JPG" in info, f"id-photo: 파일 정보 표시 ({info})")
        check("⚠️ 위치정보 포함" in ip.locator("#id-badges").inner_text(), "id-photo: ⚠️ 위치정보 포함 배지")
        ds = ip.evaluate("() => Object.assign({}, document.documentElement.dataset)")
        check(ds.get("idPhotoSpec") == "passport" and ds.get("idPhotoSpecWidth") == "413" and ds.get("idPhotoSpecHeight") == "531", "id-photo: 기본 규격 여권 413×531")
        check(ds.get("idPhotoSheetCount") == "6" and ds.get("idPhotoSheetCols") == "2" and ds.get("idPhotoSheetRows") == "3", "id-photo: 4×6 시트 2열×3행 6장 배치")
        check("2열 × 3행 = 6장 배치" in ip.locator("#sheet-info").inner_text() and "1200×1800" in ip.locator("#sheet-info").inner_text(), "id-photo: 시트 정보 문구")
        check(ip.evaluate("() => { const c = document.getElementById('id-canvas'); return [c.width, c.height]; }") == [826, 1062], "id-photo: 미리보기 캔버스 2배 해상도 826×1062")
        check(ip.locator("#save-photo-btn").inner_text() == "⬇ 증명사진 저장 (413×531px)", "id-photo: 저장 버튼에 규격 픽셀 표시")
        check(ip.locator("#save-photo-btn").is_enabled() and ip.locator("#save-sheet-btn").is_enabled(), "id-photo: 사진 열면 저장 버튼 활성")
        check("여권" in ip.locator("#spec-desc").inner_text() and "413×531" in ip.locator("#spec-desc").inner_text(), "id-photo: 규격 설명 표시")

        def id_overlay_alpha_count():
            return ip.evaluate(
                """() => {
                    const c = document.getElementById('id-overlay');
                    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                    let n = 0;
                    for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++;
                    return n;
                }"""
            )

        def id_canvas_samples(pts=((0.08, 0.08), (0.5, 0.2), (0.92, 0.08), (0.1, 0.5), (0.9, 0.5), (0.15, 0.9), (0.85, 0.9), (0.5, 0.5))):
            return ip.evaluate(
                """(pts) => {
                    const c = document.getElementById('id-canvas');
                    const ctx = c.getContext('2d');
                    return pts.map(([nx, ny]) => Array.from(ctx.getImageData(Math.round(c.width * nx), Math.round(c.height * ny), 1, 1).data).slice(0, 3));
                }""",
                list(pts),
            )

        def id_diff(a, b, threshold=24):
            return sum(1 for x, y in zip(a, b) if abs(x[0] - y[0]) + abs(x[1] - y[1]) + abs(x[2] - y[2]) > threshold)

        guide_px = id_overlay_alpha_count()
        check(guide_px > 500, f"id-photo: 얼굴·어깨 가이드라인 오버레이 그려짐 ({guide_px} px)")
        ip.uncheck("#id-guides")
        check(id_overlay_alpha_count() == 0 and ip.evaluate("() => document.documentElement.dataset.idPhotoGuides") == "false", "id-photo: 가이드라인 끄면 오버레이 지워짐")
        ip.check("#id-guides")
        check(id_overlay_alpha_count() > 500, "id-photo: 가이드라인 다시 켜기")

        print("-- 14-2. 드래그 · 확대 · 회전 · 초기화")
        ip.evaluate("() => document.getElementById('id-overlay').scrollIntoView({block: 'center', behavior: 'instant'})")
        ip.wait_for_timeout(80)
        box = ip.locator("#id-overlay").bounding_box()
        before_drag = id_canvas_samples()
        cx, cy = box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5
        ip.mouse.move(cx, cy)
        ip.mouse.down()
        ip.mouse.move(cx + 30, cy + 10, steps=4)
        ip.mouse.move(cx + 60, cy + 20, steps=4)
        ip.mouse.up()
        ip.wait_for_function("() => document.documentElement.dataset.idPhotoOffsetX !== '0'", timeout=5000)
        ds = ip.evaluate("() => Object.assign({}, document.documentElement.dataset)")
        check(int(ds["idPhotoOffsetX"]) > 10, f"id-photo: 드래그로 사진 이동 (offset {ds['idPhotoOffsetX']}, {ds['idPhotoOffsetY']})")
        check(ds["idPhotoOffsetY"] == "0", "id-photo: 화면을 꽉 채운 세로 방향은 빈 배경이 생기지 않게 고정")
        expected_dx = 60 * 413 / box["width"]
        check(abs(int(ds["idPhotoOffsetX"]) - expected_dx) < 4, f"id-photo: 드래그 거리 반영 ({ds['idPhotoOffsetX']} ≈ {expected_dx:.1f}px)")
        ip.wait_for_timeout(80)
        after_drag = id_canvas_samples()
        check(id_diff(before_drag, after_drag) >= 2, "id-photo: 드래그 후 미리보기 픽셀 변화")

        ip.eval_on_selector("#id-zoom", "el => { el.value = '180'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        ip.wait_for_timeout(120)
        ds = ip.evaluate("() => Object.assign({}, document.documentElement.dataset)")
        check(ds["idPhotoZoom"] == "180" and ip.locator("#id-zoom-value").inner_text() == "180%", "id-photo: 확대 180% 적용")
        after_zoom = id_canvas_samples()
        check(id_diff(after_drag, after_zoom) >= 2, "id-photo: 확대 후 미리보기 픽셀 변화")

        ip.eval_on_selector("#id-rotate", "el => { el.value = '30'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        ip.wait_for_timeout(120)
        ds = ip.evaluate("() => Object.assign({}, document.documentElement.dataset)")
        check(ds["idPhotoRotate"] == "30" and ip.locator("#id-rotate-value").inner_text() == "30°", "id-photo: 회전 30° 적용")
        after_rot = id_canvas_samples()
        check(id_diff(after_zoom, after_rot) >= 2, "id-photo: 회전 후 미리보기 픽셀 변화")
        # 회전해도 빈 배경이 비치지 않는지 (모서리 픽셀이 흰색이 아님)
        check(all(not (r >= 250 and g >= 250 and b >= 250) for r, g, b in after_rot), "id-photo: 회전·확대 후에도 빈 배경 없이 채워짐")

        ip.click("#reset-btn")
        ip.wait_for_timeout(100)
        ds = ip.evaluate("() => Object.assign({}, document.documentElement.dataset)")
        check(ds["idPhotoZoom"] == "100" and ds["idPhotoRotate"] == "0" and ds["idPhotoOffsetX"] == "0" and ds["idPhotoOffsetY"] == "0", "id-photo: 처음 위치로 초기화")

        print("-- 14-3. 규격 프리셋 변경 (반명함 3×4cm) · 가이드라인 저장 제외")
        ip.select_option("#id-spec", "half")
        ip.wait_for_timeout(150)
        ds = ip.evaluate("() => Object.assign({}, document.documentElement.dataset)")
        check(ds["idPhotoSpec"] == "half" and ds["idPhotoSpecWidth"] == "354" and ds["idPhotoSpecHeight"] == "472", "id-photo: 반명함 규격 354×472")
        check(ds["idPhotoSheetCount"] == "9" and ds["idPhotoSheetCols"] == "3" and ds["idPhotoSheetRows"] == "3", "id-photo: 반명함 4×6 시트 3열×3행 9장")
        check("3열 × 3행 = 9장 배치" in ip.locator("#sheet-info").inner_text(), "id-photo: 반명함 시트 정보 문구")
        check("354×472px" in ip.locator("#save-photo-btn").inner_text(), "id-photo: 규격 변경 시 저장 버튼 갱신")
        check(ip.evaluate("() => { const c = document.getElementById('id-canvas'); return [c.width, c.height]; }") == [708, 944], "id-photo: 반명함 미리보기 캔버스 708×944")
        ip.select_option("#id-spec", "license")
        ip.wait_for_timeout(120)
        check(ip.evaluate("() => document.documentElement.dataset.idPhotoSpecWidth") == "413" and ip.locator("#sheet-count-chip").inner_text() == "6장 배치", "id-photo: 운전면허 프리셋 413×531·6장")
        ip.select_option("#id-spec", "passport")
        ip.wait_for_timeout(120)

        print("-- 14-4. 단일 증명사진 저장 (JPG · PNG, EXIF 제거 · 가이드라인 미포함)")
        check(ip.evaluate("() => document.documentElement.dataset.idPhotoGuides") == "true", "id-photo: 저장 전 가이드라인 켬 상태")
        with ip.expect_download() as dl_info:
            ip.click("#save-photo-btn")
        d = dl_info.value
        out_id_jpg = TMP / "id-photo.jpg"
        d.save_as(str(out_id_jpg))
        ip.wait_for_function("() => document.documentElement.dataset.idPhotoResult === 'clean' && document.documentElement.dataset.idPhotoSaving === 'false'", timeout=15000)
        check(d.suggested_filename == "gps-photo-id-passport.jpg", f"id-photo: 저장 파일명 {d.suggested_filename}")
        check("✅ 저장 결과 메타데이터 없음" in ip.locator("#id-result-verify").inner_text(), "id-photo: 저장 결과 메타데이터 없음 검증 표시")
        stats_text = ip.locator("#id-result-stats").inner_text()
        check("413 × 531px" in stats_text and "JPG" in stats_text and "여권" in stats_text, f"id-photo: 결과 요약 ({stats_text[:56]})")
        check("gps-photo-id-passport.jpg" in ip.locator("#id-result-note").inner_text(), "id-photo: 저장 파일명 안내")
        raw_id_jpg = out_id_jpg.read_bytes()
        im_id = Image.open(out_id_jpg)
        check(im_id.format == "JPEG" and im_id.size == (413, 531), f"id-photo: JPG 413×531 열기 성공 {im_id.size}")
        check(len(im_id.getexif()) == 0 and "exif" not in im_id.info, "id-photo: JPG EXIF 없음")
        check(b"Exif\x00\x00" not in raw_id_jpg and b"ModuCam" not in raw_id_jpg, "id-photo: JPG 바이트에 EXIF·GPS 없음")
        # 가이드라인 미포함: 하단 어깨선 위치(85% 높이)에 초록 가이드 픽셀이 없어야 함
        im_id_rgb = im_id.convert("RGB")
        shoulder = [im_id_rgb.getpixel((x, int(531 * 0.86))) for x in range(120, 300, 8)]
        check(not any(g > r + 45 and g > b + 30 and g > 120 for r, g, b in shoulder), "id-photo: 저장 JPG에 가이드라인 미포함")

        ip.select_option("#id-format", "png")
        check(ip.locator("#id-quality").is_disabled(), "id-photo: PNG 선택 시 화질 슬라이더 비활성")
        with ip.expect_download() as dl_info:
            ip.click("#save-photo-btn")
        d2 = dl_info.value
        out_id_png = TMP / "id-photo.png"
        d2.save_as(str(out_id_png))
        ip.wait_for_timeout(150)
        check(d2.suggested_filename == "gps-photo-id-passport.png", f"id-photo: PNG 저장 파일명 {d2.suggested_filename}")
        p_id = Image.open(out_id_png)
        check(p_id.format == "PNG" and p_id.size == (413, 531) and len(p_id.getexif()) == 0 and "exif" not in p_id.info, "id-photo: PNG 413×531 저장 · EXIF 없음")
        check(b"Exif\x00\x00" not in out_id_png.read_bytes() and b"eXIf" not in out_id_png.read_bytes(), "id-photo: PNG 바이트에 EXIF·eXIf 없음")
        check("✅ 저장 결과 메타데이터 없음" in ip.locator("#id-result-verify").inner_text(), "id-photo: PNG 결과도 메타데이터 없음")
        ip.select_option("#id-format", "jpg")
        ip.wait_for_timeout(80)

        print("-- 14-5. 4×6 인화 시트 저장 (1200×1800px · 자동 배치 · 자르기 가이드선)")
        with ip.expect_download() as dl_info:
            ip.click("#save-sheet-btn")
        d3 = dl_info.value
        out_sheet = TMP / "id-photo-sheet.jpg"
        d3.save_as(str(out_sheet))
        ip.wait_for_function("() => document.getElementById('id-result-stats').textContent.includes('4×6 인화 시트')", timeout=15000)
        check(d3.suggested_filename == "gps-photo-id-passport-4x6-sheet.jpg", f"id-photo: 시트 저장 파일명 {d3.suggested_filename}")
        s_stats = ip.locator("#id-result-stats").inner_text()
        check("1200 × 1800px" in s_stats and "2열 × 3행 = 6장 배치" in s_stats and "가이드선 포함" in s_stats, f"id-photo: 시트 결과 요약 ({s_stats[:64]})")
        check("✅ 저장 결과 메타데이터 없음" in ip.locator("#id-result-verify").inner_text(), "id-photo: 시트 결과 메타데이터 없음")
        sh_im = Image.open(out_sheet)
        check(sh_im.format == "JPEG" and sh_im.size == (1200, 1800), f"id-photo: 시트 JPG 1200×1800 열기 성공 {sh_im.size}")
        check(len(sh_im.getexif()) == 0 and "exif" not in sh_im.info, "id-photo: 시트 EXIF 없음")
        sh_rgb = sh_im.convert("RGB")
        check(all(v >= 248 for v in sh_rgb.getpixel((4, 4))), f"id-photo: 시트 여백 흰색 ({sh_rgb.getpixel((4, 4))})")

        # 셀 배치 계산 (여권 413×531, 여백 30, 간격 12, 1200×1800)
        cw, ch, margin, gap = 413, 531, 30, 12
        cols, rows = 2, 3
        ox = round((1200 - (cols * cw + (cols - 1) * gap)) / 2)
        oy = round((1800 - (rows * ch + (rows - 1) * gap)) / 2)

        def runs_along(pixels):
            runs, cur = [], 0
            for is_photo in pixels:
                if is_photo:
                    cur += 1
                elif cur:
                    runs.append(cur)
                    cur = 0
            if cur:
                runs.append(cur)
            return runs

        def is_photo_px(p):
            return not (p[0] >= 244 and p[1] >= 244 and p[2] >= 244)

        row_scan = [is_photo_px(sh_rgb.getpixel((x, oy + 260))) for x in range(1200)]
        col_scan = [is_photo_px(sh_rgb.getpixel((ox + 200, y))) for y in range(1800)]
        hruns = [n for n in runs_along(row_scan) if n > 100]
        vruns = [n for n in runs_along(col_scan) if n > 100]
        check(len(hruns) == 2 and all(abs(n - cw) <= 2 for n in hruns), f"id-photo: 시트 가로 2장 배치 (run {hruns})")
        check(len(vruns) == 3 and all(abs(n - ch) <= 2 for n in vruns), f"id-photo: 시트 세로 3장 배치 (run {vruns})")

        def greyish(p):
            r, g, b = p[:3]
            return abs(r - g) < 36 and abs(g - b) < 36 and 70 <= r <= 180

        def guide_hit(x0, y0):
            hits = 0
            for dx in range(2, 12, 2):
                for dy in (0, 1, 2):
                    if greyish(sh_rgb.getpixel((x0 + dx, y0 + dy))):
                        hits += 1
            return hits

        guide_on_hits = guide_hit(ox, oy) + guide_hit(ox + cw + gap, oy)
        check(guide_on_hits >= 4, f"id-photo: 자르기 가이드선 저장에 포함 ({guide_on_hits} hits)")

        ip.uncheck("#sheet-guides")
        ip.wait_for_timeout(120)
        check("가이드선 없음" in ip.locator("#sheet-note").inner_text(), "id-photo: 가이드선 끄기 안내 갱신")
        with ip.expect_download() as dl_info:
            ip.click("#save-sheet-btn")
        d4 = dl_info.value
        out_sheet2 = TMP / "id-photo-sheet-noguide.jpg"
        d4.save_as(str(out_sheet2))
        ip.wait_for_function("() => document.getElementById('id-result-stats').textContent.includes('가이드선 없음')", timeout=15000)
        check("가이드선 없음" in ip.locator("#id-result-stats").inner_text(), "id-photo: 가이드선 없이 저장 결과 요약")
        sh2 = Image.open(out_sheet2).convert("RGB")
        noguide_hits = 0
        for dx in range(2, 12, 2):
            for dy in (0, 1, 2):
                if greyish(sh2.getpixel((ox + dx, oy + dy))):
                    noguide_hits += 1
        check(noguide_hits == 0, f"id-photo: 가이드선 끄면 저장 시트에 선 없음 ({noguide_hits} hits)")
        ip.check("#sheet-guides")

        print("-- 14-6. 파일명 XSS · HEIC 안내 · 다른 사진")
        evil_name = "<img src=x onerror=window.__idXss=1>.jpg"
        evil_file = TMP / evil_name
        shutil.copyfile(FIX / "gps-photo.jpg", evil_file)
        ip.set_input_files("#id-file-input", [str(evil_file)])
        ip.wait_for_function("() => document.documentElement.dataset.idPhotoReady === 'true' && document.getElementById('editor-file-name').textContent.indexOf('img src=x') !== -1", timeout=15000)
        check(ip.evaluate("() => window.__idXss === undefined"), "id-photo: 파일명 스크립트 주입 실행 안 됨")
        check(ip.locator("#editor-file-name img").count() == 0, "id-photo: 파일명이 HTML로 해석되지 않음")
        check("<img src=x" in ip.locator("#editor-file-name").inner_text(), "id-photo: 파일명 원문 그대로 텍스트 표시")
        with ip.expect_download() as dl_info:
            ip.click("#save-photo-btn")
        d5 = dl_info.value
        check("<" not in d5.suggested_filename and ">" not in d5.suggested_filename and d5.suggested_filename.endswith("-id-passport.jpg"), f"id-photo: 위험 문자 제거된 저장 파일명 {d5.suggested_filename}")
        ip.wait_for_function("() => document.documentElement.dataset.idPhotoResult === 'clean'", timeout=10000)
        check("✅ 저장 결과 메타데이터 없음" in ip.locator("#id-result-verify").inner_text(), "id-photo: 위험 파일명 결과도 메타데이터 없음")
        ip.set_input_files("#id-file-input", [str(FIX / "sample.heic")])
        ip.wait_for_timeout(250)
        check(ip.locator("#alert").is_visible() and "HEIC" in ip.locator("#alert").inner_text(), "id-photo: HEIC 파일 안내")
        check(ip.locator("#alert a").get_attribute("href") == "./heic.html", "id-photo: HEIC 안내에 heic.html 링크")
        check(len(id_requests) == 0, f"id-photo: 열기·편집·저장 중 추가 네트워크 요청 0건 ({id_requests[:2]})")
        id_ctx.close()

        print("-- 14-7. 모바일 390px 증명사진 페이지 ==")
        imctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR", has_touch=True, is_mobile=True, device_scale_factor=2, accept_downloads=True)
        imob = imctx.new_page()
        attach(imob, "id-photo-mobile")
        imob.route("**/*", block_external)
        imob.goto(f"{BASE}/id-photo.html", wait_until="load")
        mo = imob.evaluate("() => ({doc: document.documentElement.scrollWidth, w: window.innerWidth})")
        check(mo["doc"] <= mo["w"], f"id-photo 모바일: 초기 390px 가로 넘침 0 (doc={mo['doc']}, w={mo['w']})")
        check_mobile_readability(imob, "id-photo")
        imob.set_input_files("#id-file-input", [str(FIX / "gps-photo.jpg")])
        imob.wait_for_function("() => document.documentElement.dataset.idPhotoReady === 'true'", timeout=15000)
        imob.wait_for_timeout(200)
        mo = imob.evaluate("() => ({doc: document.documentElement.scrollWidth, w: window.innerWidth})")
        check(mo["doc"] <= mo["w"], f"id-photo 모바일: 사진 연 뒤 가로 넘침 0 (doc={mo['doc']}, w={mo['w']})")
        check(imob.locator("#sheet-canvas").is_visible() and imob.locator("#id-canvas").is_visible(), "id-photo 모바일: 미리보기·시트 캔버스 표시")
        imob.screenshot(path=str(TMP / "id-photo-mobile.png"), full_page=True)
        imctx.close()

        print("== 15. 아이폰 HEIC 변환 페이지 (heic.html) ==")
        h_ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", accept_downloads=True)
        hp = h_ctx.new_page()
        attach(hp, "heic")
        hp.route("**/*", block_external)
        h_vendor_reqs = []
        hp.on("request", lambda req: h_vendor_reqs.append(req.url) if "vendor/" in req.url else None)
        h_api_reqs = []
        hp.on("request", lambda req: h_api_reqs.append(req.url) if req.url.startswith(BASE) and "/tests/" not in req.url else None)
        hp.goto(f"{BASE}/heic.html", wait_until="load")
        hp.wait_for_timeout(200)

        check("HEIC" in hp.title() and "JPG" in hp.title(), "heic: title에 HEIC→JPG 변환 포함")
        check("100% 기기 내부 처리 · 서버 전송 없음" in hp.locator(".trust-badge").inner_text() and hp.locator(".trust-badge svg").count() == 1, "heic: 상단 100% 기기 내부 처리 배지(1줄)")
        check(hp.locator("#modudot-menu-life a").all_text_contents() == MENU_ITEMS, "heic: 모두닷 서비스 메뉴 9개 순서")
        check(hp.locator("#modudot-menu-life .modudot-menu-title").all_text_contents() == MENU_GROUPS, "heic: 모두닷 서비스 메뉴 3그룹 제목")
        check(hp.locator('#modudot-menu-life a[aria-current="page"]').text_content() == "이미지 편집기", "heic: 현재 페이지 이미지 편집기 표시")
        check(hp.locator('#heic-format').input_value() == "jpg" and hp.locator("#heic-quality").input_value() == "82", "heic: 기본 JPG·화질 82%")
        check(hp.locator("#zip-btn").is_disabled() and hp.locator("#empty-state").is_visible(), "heic: 초기 ZIP 비활성·빈 상태 안내")
        check(len(h_vendor_reqs) == 0 and hp.evaluate("() => document.documentElement.dataset.heicDecoder") == "idle", "heic: 페이지 진입만으로는 디코더를 내려받지 않음(지연 로딩)")
        check(hp.locator('script[src*="heic2any"]').count() == 0, "heic: HTML에 디코더 script 태그 없음")
        hov = hp.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
        check(hov["doc"] <= hov["w"] and hov["body"] <= hov["w"], "heic: 데스크톱 1280px 가로 넘침 0")

        print("-- 15-1. 잘못된 파일 안내 --")
        hp.set_input_files("#heic-file-input", [str(FIX / "not-image.txt"), str(FIX / "clean-photo.jpg")])
        hp.wait_for_timeout(250)
        check(hp.locator("#alert").is_visible() and "HEIC" in hp.locator("#alert").inner_text(), "heic: HEIC 아닌 파일 거부 안내")
        check(hp.locator("#alert a").first.get_attribute("href") == "./index.html", "heic: JPG 파일 안내에 압축·변환기 링크")
        check(hp.locator(".file-item").count() == 0 and len(h_vendor_reqs) == 0, "heic: 거부된 파일은 목록·디코더 로드 없음")

        print("-- 15-2. HEIC 일괄 추가 · JPG 변환 · 위치정보 제거 --")
        hv_ok = hp.evaluate("() => typeof window.heic2any")
        check(hv_ok == "undefined", "heic: 첫 HEIC 선택 전까지 heic2any 전역 없음")
        prev = prev_heic_run(hp)
        hp.set_input_files("#heic-file-input", [str(FIX / "sample.heic"), str(FIX / "portrait.heic")])
        wait_heic_run(hp, prev, expect_done=2)
        check(len(h_vendor_reqs) == 1 and h_vendor_reqs[0].startswith(BASE + "/vendor/heic2any.min.js"), f"heic: HEIC 선택 시 로컬 vendor 디코더 1회 로드 ({h_vendor_reqs})")
        check(hp.evaluate("() => document.documentElement.dataset.heicDecoder") == "ready" and hp.evaluate("() => typeof window.heic2any") == "function", "heic: 디코더 준비 완료")
        check(hp.locator(".file-item").count() == 2, "heic: 파일 2장 목록 표시")
        h_summary = hp.locator("#summary").inner_text()
        check("2장 완료" in h_summary and "% 절감" in h_summary, f"heic: 요약 2장 완료·절감률 ({h_summary})")
        h_item = hp.locator(".file-item").nth(0)
        h_text = h_item.inner_text()
        check("1600 × 1200px" in h_text and "1600 × 1200px" in h_item.locator(".stat-block.after .stat-value").inner_text(), "heic: 결과 해상도 표시")
        check("변환 완료" in h_item.locator(".badges").inner_text() and "JPG" in h_item.locator(".stat-block.after .stat-sub").inner_text(), "heic: 변환 완료 배지·JPG 표시")
        check("✅ 위치·메타데이터 없음" in h_text, "heic: 결과 파일 메타데이터 없음 검증 표시")
        check("sample.jpg" in h_text, "heic: 저장 파일명 sample.jpg 안내")
        check(not hp.locator("#zip-btn").is_disabled(), "heic: 완료 후 ZIP 버튼 활성")
        check(hp.locator(".file-item .thumb img").count() == 2, "heic: 변환 결과 썸네일 표시")

        try:
            from pillow_heif import register_heif_opener
            register_heif_opener()
            src_heic = Image.open(FIX / "sample.heic")
            check(len(src_heic.getexif()) > 0, "heic: 원본 HEIC 픽스처에 EXIF(GPS) 포함 확인")
        except Exception as exc:  # pragma: no cover
            print("    (pillow-heif 없음: 원본 HEIC EXIF 확인 건너뜀)", exc)

        with hp.expect_download() as dl_info:
            h_item.locator(".file-actions button").click()
        d = dl_info.value
        out_h_jpg = TMP / "heic-sample.jpg"
        d.save_as(str(out_h_jpg))
        check(d.suggested_filename == "sample.jpg", f"heic: 개별 다운로드 파일명 {d.suggested_filename}")
        im_h = Image.open(out_h_jpg)
        check(im_h.format == "JPEG" and im_h.size == (1600, 1200), f"heic: JPG 열기 성공 {im_h.size}")
        check(len(im_h.getexif()) == 0 and "exif" not in im_h.info, "heic: JPG EXIF 없음")
        raw_h = out_h_jpg.read_bytes()
        check(b"Exif\x00\x00" not in raw_h and b"ModuCam" not in raw_h, "heic: JPG 바이트에 EXIF·GPS 없음")

        print("-- 15-3. WebP · PNG 변환 · 화질 조절 --")
        prev = prev_heic_run(hp)
        hp.select_option("#heic-format", "webp")
        wait_heic_run(hp, prev, expect_done=2)
        h_item = hp.locator(".file-item").nth(0)
        check("WebP" in h_item.locator(".stat-block.after .stat-sub").inner_text() and "sample.webp" in h_item.inner_text(), "heic: WebP 변환·파일명")
        with hp.expect_download() as dl_info:
            h_item.locator(".file-actions button").click()
        out_h_webp = TMP / "heic-sample.webp"
        dl_info.value.save_as(str(out_h_webp))
        im_hw = Image.open(out_h_webp)
        check(im_hw.format == "WEBP" and im_hw.size == (1600, 1200) and len(im_hw.getexif()) == 0 and "exif" not in im_hw.info, "heic: WebP 열기·EXIF 없음")

        prev = prev_heic_run(hp)
        hp.select_option("#heic-format", "png")
        wait_heic_run(hp, prev, expect_done=2)
        check(hp.locator("#heic-quality").is_disabled() and hp.locator("#heic-quality-value").inner_text() == "무손실", "heic: PNG 선택 시 화질 비활성·무손실 표시")
        h_item = hp.locator(".file-item").nth(0)
        check("PNG" in h_item.locator(".stat-block.after .stat-sub").inner_text() and "sample.png" in h_item.inner_text(), "heic: PNG 변환·파일명")
        with hp.expect_download() as dl_info:
            h_item.locator(".file-actions button").click()
        out_h_png = TMP / "heic-sample.png"
        dl_info.value.save_as(str(out_h_png))
        im_hp = Image.open(out_h_png)
        check(im_hp.format == "PNG" and im_hp.size == (1600, 1200) and len(im_hp.getexif()) == 0 and "exif" not in im_hp.info, "heic: PNG 열기·EXIF 없음")
        check(b"eXIf" not in out_h_png.read_bytes() and b"Exif\x00\x00" not in out_h_png.read_bytes(), "heic: PNG 바이트에 EXIF·eXIf 없음")

        prev = prev_heic_run(hp)
        hp.select_option("#heic-format", "jpg")
        wait_heic_run(hp, prev, expect_done=2)
        hp.wait_for_timeout(120)
        size_h82 = parse_size_bytes(hp.locator(".file-item").nth(0).locator(".stat-block.after .stat-sub").inner_text())
        prev = prev_heic_run(hp)
        hp.eval_on_selector("#heic-quality", "el => { el.value = '35'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        wait_heic_run(hp, prev, expect_done=2)
        size_h35 = parse_size_bytes(hp.locator(".file-item").nth(0).locator(".stat-block.after .stat-sub").inner_text())
        check(size_h82 and size_h35 and size_h35 < size_h82 * 0.7, f"heic: 화질 35%가 82%보다 작음 ({size_h82} → {size_h35})")
        check(hp.locator("#heic-quality-value").inner_text() == "35%", "heic: 화질 표시 35%")

        print("-- 15-4. ZIP 일괄 다운로드 --")
        with hp.expect_download() as dl_info:
            hp.click("#zip-btn")
        zip_path = TMP / "heic-batch.zip"
        dl_info.value.save_as(str(zip_path))
        check(dl_info.value.suggested_filename.startswith("modudot-heic-") and dl_info.value.suggested_filename.endswith(".zip"), "heic: ZIP 파일명")
        hz = zipfile.ZipFile(zip_path)
        check(hz.testzip() is None, "heic: ZIP CRC 검증 통과")
        check(sorted(hz.namelist()) == ["portrait.jpg", "sample.jpg"], f"heic: ZIP 구성 {sorted(hz.namelist())}")
        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as f:
            f.write(hz.read("sample.jpg"))
            hz_sample = f.name
        im_hz = Image.open(hz_sample)
        check(im_hz.format == "JPEG" and im_hz.size == (1600, 1200) and len(im_hz.getexif()) == 0, "heic: ZIP 내 JPG 열기·EXIF 없음")

        print("-- 15-5. 파일명 XSS · 전체 삭제 --")
        evil_heic = TMP / "<img src=x onerror=window.__heicXss=1>.heic"
        shutil.copyfile(FIX / "sample.heic", evil_heic)
        prev = prev_heic_run(hp)
        hp.set_input_files("#heic-file-input", [str(evil_heic)])
        wait_heic_run(hp, prev, expect_done=3)
        check(hp.evaluate("() => window.__heicXss === undefined"), "heic: 파일명 스크립트 주입 실행 안 됨")
        evil_item = hp.locator(".file-item").nth(2)
        check(evil_item.locator(".file-name img").count() == 0 and "<img src=x" in evil_item.locator(".file-name").inner_text(), "heic: 파일명 원문 그대로 텍스트 표시")
        evil_note = evil_item.locator(".file-note").inner_text()
        check("<" not in evil_note and ">" not in evil_note and evil_note.endswith(".jpg"), f"heic: 위험 문자 제거된 저장 파일명 ({evil_note[:60]})")
        hp.click("#clear-btn")
        check(hp.locator(".file-item").count() == 0 and hp.locator("#empty-state").is_visible() and hp.locator("#zip-btn").is_disabled(), "heic: 전체 삭제 후 빈 상태")
        check(len(h_vendor_reqs) == 1, f"heic: 디코더는 다시 내려받지 않고 1회만 로드 ({len(h_vendor_reqs)}회)")
        h_ctx.close()

        print("-- 15-6. 모바일 390px HEIC 페이지 --")
        hmctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR", has_touch=True, is_mobile=True, device_scale_factor=2, accept_downloads=True)
        hmob = hmctx.new_page()
        attach(hmob, "heic-mobile")
        hmob.route("**/*", block_external)
        hmob.goto(f"{BASE}/heic.html", wait_until="load")
        mo = hmob.evaluate("() => ({doc: document.documentElement.scrollWidth, w: window.innerWidth})")
        check(mo["doc"] <= mo["w"], f"heic 모바일: 초기 390px 가로 넘침 0 (doc={mo['doc']}, w={mo['w']})")
        check_mobile_readability(hmob, "heic")
        prev = prev_heic_run(hmob)
        hmob.set_input_files("#heic-file-input", [str(FIX / "portrait.heic")])
        wait_heic_run(hmob, prev, expect_done=1)
        mo = hmob.evaluate("() => ({doc: document.documentElement.scrollWidth, w: window.innerWidth})")
        check(mo["doc"] <= mo["w"], f"heic 모바일: 변환 뒤 가로 넘침 0 (doc={mo['doc']}, w={mo['w']})")
        check("800 × 600px" in hmob.locator(".file-item").nth(0).locator(".stat-block.after .stat-value").inner_text(), "heic 모바일: 결과 해상도 800×600")
        hmob.screenshot(path=str(TMP / "heic-mobile.png"), full_page=True)
        hmctx.close()

        check(not console_errors, "콘솔/페이지 오류 없음: " + " | ".join(console_errors[:3]))
        browser.close()

    print(f"\n결과: {checks - len(errors)}/{checks} 통과")
    if errors:
        print("실패 항목:")
        for e in errors:
            print(" -", e)
        sys.exit(1)
    print("임시 스크린샷:", TMP)


if __name__ == "__main__":
    main()
