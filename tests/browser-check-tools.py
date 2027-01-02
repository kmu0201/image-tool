#!/usr/bin/env python3
"""로컬 HTTP 서버 + Playwright(Chromium)로 신규 도구 3종(crop·watermark·favicon)과
전 콘텐츠 페이지 광고 슬롯 사전 예약을 검증한다.

준비:
  python3 tests/make-test-images.py
  python3 -m http.server 8777 --bind 127.0.0.1 --directory . &

실행:
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
  LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \
  python3 tests/browser-check-tools.py
"""
import io
import os
import pathlib
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
FIX = ROOT / "tests" / "fixtures"
BASE = os.environ.get("IMAGE_TOOL_URL", "http://127.0.0.1:8777")
TMP = pathlib.Path(tempfile.mkdtemp(prefix="imagetool-tools-"))
if not (FIX / "gps-photo.jpg").exists():
    subprocess.run([sys.executable, str(ROOT / "tests" / "make-test-images.py")], check=True)

errors = []
console_errors = []
checks = 0

MENU_ITEMS = ["생활·금융 계산기", "계약·서류 점검", "오늘 환율", "이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기", "QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"]
MENU_GROUPS = ["💰 생활·금융", "📁 문서·이미지", "💼 비즈니스"]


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
        if msg.type == "error" and "ERR_FAILED" not in msg.text and "ERR_ABORTED" not in msg.text
        else None,
    )


def block_external(route):
    url = route.request.url
    if url.startswith(BASE):
        route.continue_()
    else:
        route.abort()


def new_page(browser, tag, width=1280, height=900):
    ctx = browser.new_context(viewport={"width": width, "height": height}, locale="ko-KR", accept_downloads=True, service_workers="block")
    page = ctx.new_page()
    attach(page, tag)
    page.route("**/*", block_external)
    return ctx, page


def overlay_box(page):
    page.evaluate("() => document.getElementById('crop-overlay').scrollIntoView({block: 'center', behavior: 'instant'})")
    page.wait_for_timeout(120)
    return page.locator("#crop-overlay").bounding_box()


def overflow(page):
    return page.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")


def red_pixels(png_path, box=None):
    im = Image.open(png_path).convert("RGB")
    if box:
        im = im.crop(box)
    px = im.load()
    w, h = im.size
    n = 0
    for y in range(0, h, 2):
        for x in range(0, w, 2):
            r, g, b = px[x, y]
            if r > 170 and g < 100 and b < 100:
                n += 1
    return n


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox"])

        # ------------------------------------------------------------------
        print("== 1. 신규 페이지 기본 구조 · 메뉴 · 교차 링크 · 광고 슬롯(빈 칸 숨김) ==")
        for slug, tag, title_needle in [("crop.html", "crop", "이미지 자르기"), ("watermark.html", "watermark", "이미지 워터마크"), ("favicon.html", "favicon", "파비콘")]:
            ctx, page = new_page(browser, tag)
            page.goto(f"{BASE}/{slug}", wait_until="load")
            page.wait_for_timeout(300)
            check(title_needle in page.title() and "모두닷" in page.title(), f"{tag}: title에 {title_needle}·모두닷")
            check(page.locator(".trust-badge").inner_text().strip() == "100% 기기 내부 처리 · 서버 전송 없음", f"{tag}: 상단 기기 내부 처리 배지")
            check(page.locator("#modudot-menu-life a").all_text_contents() == MENU_ITEMS, f"{tag}: 모두닷 서비스 메뉴 9개 순서")
            check(page.locator("#modudot-menu-life .modudot-menu-title").all_text_contents() == MENU_GROUPS, f"{tag}: 서비스 메뉴 3그룹")
            check(page.locator('.site-header a.pwa-install-btn').get_attribute("href") == "https://modudot.com/install", f"{tag}: [↓ 설치] → https://modudot.com/install")
            chips = page.locator(".crosslink-grid .crosslink-banner")
            hrefs = [chips.nth(i).get_attribute("href") for i in range(chips.count())]
            check(chips.count() == 6 and f"./{slug}" not in hrefs, f"{tag}: 교차 링크 칩 6개(자기 자신 제외) {hrefs}")
            check(page.locator("#faq details.faq-item").count() == 8 and page.locator("#faq details.faq-item:visible").count() == 4, f"{tag}: FAQ 8개 DOM · 첫 화면 4개")
            page.locator("#faq details.faq-more > summary").click()
            check(page.locator("#faq details.faq-item:visible").count() == 8, f"{tag}: 질문 더 보기 열면 FAQ 8개 전부 표시")
            check("최종 검토일 2027-01-02" in page.locator(".footer-bottom").inner_text(), f"{tag}: 푸터 최종 검토일 2027-01-02")
            check("© 2027 모두닷." in page.locator(".footer-bottom").inner_text(), f"{tag}: 푸터 © 2027")
            flinks = page.locator(".footer-links a").evaluate_all("els => els.map(e => e.getAttribute('href'))")
            check("./crop.html" in flinks and "./watermark.html" in flinks and "./favicon.html" in flinks, f"{tag}: 푸터에 새 도구 3종 링크")
            # 모바일 메뉴(≡)에 새 도구 — ≡ 버튼은 모바일 폭에서만 보인다
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(120)
            page.locator("#navMoreToggle").click()
            more = page.locator("#navMoreMenu").inner_text()
            check(all(x in more for x in ["이미지 자르기·회전", "이미지 워터마크", "파비콘 생성기"]), f"{tag}: 모바일 메뉴에 새 도구 3종")
            page.keyboard.press("Escape")
            check(page.locator("#navMoreMenu").is_hidden(), f"{tag}: 모바일 메뉴 Escape 닫힘")
            page.set_viewport_size({"width": 1280, "height": 900})
            page.wait_for_timeout(120)

            # 광고 슬롯: 승인 전 빈 칸 완전 숨김
            slots = page.locator(".ad-slot")
            check(slots.count() == 3, f"{tag}: .ad-slot 3개 (top·after-result·bottom)")
            slot_state = page.evaluate(
                """() => Array.from(document.querySelectorAll('.ad-slot')).map(el => {
                    const cs = getComputedStyle(el);
                    return {id: el.dataset.adSlot, display: cs.display, h: el.getBoundingClientRect().height, marginTop: cs.marginTop};
                })"""
            )
            check(all(s["display"] == "none" and s["h"] == 0 for s in slot_state), f"{tag}: 빈 광고 슬롯은 display:none · 높이 0 (빈 칸 노출 0)")
            check(all(s["marginTop"] == "26px" for s in slot_state), f"{tag}: 광고 슬롯 여백 26px (≥24px)")
            # 승인 후 광고 삽입 시: min-height 90px · 상단 '광고' 라벨
            styled = page.evaluate(
                """() => {
                    const el = document.querySelector('.ad-slot');
                    el.textContent = '광고 테스트';
                    const cs = getComputedStyle(el);
                    const before = getComputedStyle(el, '::before');
                    return {display: cs.display, minH: cs.minHeight, h: Math.round(el.getBoundingClientRect().height), label: before.content};
                }"""
            )
            check(styled["display"] != "none" and styled["minH"] == "90px" and styled["h"] >= 90, f"{tag}: 광고 삽입 시 표시·min-height 90px ({styled})")
            check(styled["label"] == '"광고"', f"{tag}: 광고 삽입 시 상단 '광고' 라벨")
            page.evaluate("() => { document.querySelector('.ad-slot').textContent = ''; }")
            check(page.evaluate("() => getComputedStyle(document.querySelector('.ad-slot')).display") == "none", f"{tag}: 광고 다시 비우면 숨김")

            ov = overflow(page)
            check(ov["doc"] <= ov["w"] and ov["body"] <= ov["w"] and ov["doc"] == 1280, f"{tag}: 데스크톱 1280px 가로 넘침 0")
            ctx.close()

        # ------------------------------------------------------------------
        print("== 2. crop.html — 자르기 · 비율 프리셋 · 회전 · 반전 · 저장 ==")
        ctx, page = new_page(browser, "crop")
        page.goto(f"{BASE}/crop.html", wait_until="load")
        check(page.locator("#dropzone").is_visible() and page.locator("#crop-workspace").is_hidden(), "crop: 초기 드롭존 표시 · 에디터 숨김")
        check(page.locator("#crop-download-btn").is_disabled(), "crop: 이미지 없을 때 저장 버튼 비활성")

        reqs = []
        page.on("request", lambda r: reqs.append(r.url) if r.url.startswith(BASE) and not r.url.endswith((".js", ".css", ".svg", ".png", ".html")) else None)
        page.set_input_files("#crop-file-input", str(FIX / "gps-photo.jpg"))
        page.wait_for_function("() => document.documentElement.dataset.cropReady === 'true'", timeout=15000)
        check(page.locator("#crop-workspace").is_visible() and page.locator("#dropzone").is_hidden(), "crop: 사진 열면 에디터 표시")
        info = page.locator("#editor-file-name").inner_text()
        check("gps-photo.jpg" in info and "1600 × 1200px" in info and "JPG" in info, f"crop: 파일 정보 표시 ({info})")
        check("⚠️ 위치정보 포함" in page.locator("#crop-badges").inner_text(), "crop: ⚠️ 위치정보 포함 배지")
        check(page.evaluate("() => { const c = document.getElementById('crop-canvas'); return [c.width, c.height]; }") == [1600, 1200], "crop: 미리보기 캔버스 1600×1200")
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "1600x1200", "crop: 초기 자르기 영역 = 원본 전체 1600x1200")
        check(page.locator("#crop-download-btn").is_enabled(), "crop: 사진 열면 저장 버튼 활성")
        check(page.locator("#crop-rotate-right").is_enabled() and page.locator("#crop-flip-h").is_enabled(), "crop: 회전·반전 버튼 활성")

        # 1:1 프리셋
        page.click('.ratio-btn[data-ratio="1:1"]')
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "1200x1200", "crop: 1:1 프리셋 → 1200×1200 중앙")
        check("1200 × 1200px" in page.locator("#crop-dims").inner_text() and "비율 1:1" in page.locator("#crop-dims").inner_text(), f"crop: 크기 표시 ({page.locator('#crop-dims').inner_text()})")
        check(page.locator('.ratio-btn[data-ratio="1:1"]').get_attribute("aria-pressed") == "true" and page.locator('.ratio-btn[data-ratio="free"]').get_attribute("aria-pressed") == "false", "crop: 비율 버튼 활성 표시")
        # 결과 미리보기 캔버스 비율 1:1
        rc = page.evaluate("() => { const c = document.getElementById('crop-result-canvas'); return [c.width, c.height]; }")
        check(rc[0] == rc[1] and rc[0] > 100, f"crop: 결과 미리보기 1:1 캔버스 {rc}")

        # PNG 다운로드 → 1200×1200
        with page.expect_download() as dl:
            page.click("#crop-download-btn")
        d = dl.value
        out_1to1 = TMP / "crop-1to1.png"
        d.save_as(str(out_1to1))
        check(d.suggested_filename == "gps-photo-crop.png", f"crop: 결과 파일명 ({d.suggested_filename})")
        im = Image.open(out_1to1)
        check(im.format == "PNG" and im.size == (1200, 1200), f"crop: 1:1 다운로드 1200×1200 PNG ({im.format}, {im.size})")
        src = Image.open(FIX / "gps-photo.jpg").convert("RGB")
        center_out = im.convert("RGB").getpixel((600, 600))
        center_src = src.getpixel((800, 600))
        check(sum(abs(a - b) for a, b in zip(center_out, center_src)) <= 6, f"crop: 중앙 픽셀이 원본 중앙과 일치 ({center_out} vs {center_src})")
        vtxt = page.locator("#crop-result-verify").inner_text()
        check("✅" in vtxt and "EXIF" in vtxt, f"crop: 저장 후 메타데이터 재검사 ✅ ({vtxt})")
        check("1200 × 1200px" in page.locator("#crop-result-stats").inner_text(), "crop: 저장 결과 통계 표시")
        check(len(im.getexif()) == 0 and "exif" not in im.info, "crop: 다운로드 PNG에 EXIF 없음")

        # 4:3 → 1600×1200 (전체), 16:9 → 1600×900, 3:4 → 900×1200
        page.click('.ratio-btn[data-ratio="4:3"]')
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "1600x1200", "crop: 4:3 프리셋 → 1600×1200")
        page.click('.ratio-btn[data-ratio="16:9"]')
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "1600x900", "crop: 16:9 프리셋 → 1600×900")
        page.click('.ratio-btn[data-ratio="3:4"]')
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "900x1200", "crop: 3:4 프리셋 → 900×1200")

        # 자유 + 초기화 → 1600×1200, 회전 오른쪽 90° → 1200×1600
        page.click("#crop-reset")
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "1600x1200", "crop: 처음 상태로 → 1600×1200")
        check(page.locator('.ratio-btn[data-ratio="free"]').get_attribute("aria-pressed") == "true", "crop: 초기화 후 비율 자유")
        page.click("#crop-rotate-right")
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "1200x1600", "crop: 오른쪽 90° 회전 → 1200×1600")
        check(page.evaluate("() => { const c = document.getElementById('crop-canvas'); return [c.width, c.height]; }") == [1200, 1600], "crop: 회전 후 미리보기 캔버스 1200×1600")
        with page.expect_download() as dl:
            page.click("#crop-download-btn")
        out_rot = TMP / "crop-rot.png"
        dl.value.save_as(str(out_rot))
        im_rot = Image.open(out_rot)
        check(im_rot.size == (1200, 1600), f"crop: 회전 결과 1200×1600 ({im_rot.size})")
        # 시계 방향 90°: 원본 (0,0) 픽셀은 회전 후 오른쪽 위 (1199, 0) 근처로 이동
        src_tl = src.getpixel((5, 5))
        rot_px = im_rot.convert("RGB").getpixel((1190, 5))
        check(sum(abs(a - b) for a, b in zip(src_tl, rot_px)) <= 12, f"crop: 시계 방향 90° 픽셀 회전 확인 ({src_tl} → {rot_px})")
        page.click("#crop-rotate-left")
        check(page.evaluate("() => document.documentElement.dataset.cropResult") == "1600x1200", "crop: 왼쪽 90° 회전으로 원복 → 1600×1200")

        # 좌우 반전 → 픽셀 확인
        page.click("#crop-flip-h")
        check(page.locator("#crop-flip-h").get_attribute("aria-pressed") == "true", "crop: 좌우 반전 버튼 상태 표시")
        page.select_option("#crop-format", "png")
        with page.expect_download() as dl:
            page.click("#crop-download-btn")
        out_flip = TMP / "crop-fliph.png"
        dl.value.save_as(str(out_flip))
        im_flip = Image.open(out_flip).convert("RGB")
        src_tr = src.getpixel((1590, 10))
        flip_tl = im_flip.getpixel((10, 10))
        check(sum(abs(a - b) for a, b in zip(src_tr, flip_tl)) <= 12, f"crop: 좌우 반전 시 왼쪽 위 = 원본 오른쪽 위 ({src_tr} → {flip_tl})")
        page.click("#crop-flip-h")
        check(page.locator("#crop-flip-h").get_attribute("aria-pressed") == "false", "crop: 좌우 반전 다시 해제")
        # 상하 반전
        page.click("#crop-flip-v")
        with page.expect_download() as dl:
            page.click("#crop-download-btn")
        out_flipv = TMP / "crop-flipv.png"
        dl.value.save_as(str(out_flipv))
        im_flipv = Image.open(out_flipv).convert("RGB")
        src_bl = src.getpixel((10, 1190))
        flipv_tl = im_flipv.getpixel((10, 10))
        check(sum(abs(a - b) for a, b in zip(src_bl, flipv_tl)) <= 12, f"crop: 상하 반전 시 왼쪽 위 = 원본 왼쪽 아래 ({src_bl} → {flipv_tl})")
        page.click("#crop-reset")

        # 드래그로 자유 자르기: (0.25,0.25) → (0.75,0.75) ≈ 800×600
        box = overlay_box(page)
        page.mouse.move(box["x"] + box["width"] * 0.25, box["y"] + box["height"] * 0.25)
        page.mouse.down()
        page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5, steps=5)
        page.mouse.move(box["x"] + box["width"] * 0.75, box["y"] + box["height"] * 0.75, steps=5)
        page.mouse.up()
        res_drag = page.evaluate("() => document.documentElement.dataset.cropResult")
        m = re.match(r"(\d+)x(\d+)", res_drag)
        check(bool(m) and abs(int(m.group(1)) - 800) <= 6 and abs(int(m.group(2)) - 600) <= 6, f"crop: 드래그로 자유 자르기 ≈ 800×600 ({res_drag})")

        # 영역 안 끌기(이동) + 모서리 손잡이(크기 조절)
        page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5)
        page.mouse.down()
        page.mouse.move(box["x"] + box["width"] * 0.5 - box["width"] * 0.1, box["y"] + box["height"] * 0.5 - box["height"] * 0.1, steps=4)
        page.mouse.up()
        res_move = page.evaluate("() => document.documentElement.dataset.cropResult")
        check(res_move == res_drag, f"crop: 영역 안을 끌면 크기 유지한 채 이동 ({res_drag} → {res_move})")
        # 1:1 프리셋에서 모서리 리사이즈 → 비율 유지
        page.click('.ratio-btn[data-ratio="1:1"]')
        box = overlay_box(page)
        # 오른쪽 아래 손잡이(정규 좌표 0.875, 0.75)를 안쪽으로 끌어 축소
        hx = box["x"] + box["width"] * (200 + 1200) / 1600
        hy = box["y"] + box["height"] * 0.995
        page.mouse.move(hx, hy)
        page.mouse.down()
        page.mouse.move(hx - box["width"] * 0.15, hy - box["height"] * 0.15, steps=5)
        page.mouse.up()
        m2 = re.match(r"(\d+)x(\d+)", page.evaluate("() => document.documentElement.dataset.cropResult"))
        check(bool(m2) and abs(int(m2.group(1)) - int(m2.group(2))) <= 2 and int(m2.group(1)) < 1200, f"crop: 1:1 잠금 상태 모서리 리사이즈 → 정사각형 유지 ({m2.group(0) if m2 else None})")

        # JPG·WebP 저장
        page.click("#crop-reset")
        page.select_option("#crop-format", "jpg")
        with page.expect_download() as dl:
            page.click("#crop-download-btn")
        out_jpg = TMP / "crop.jpg"
        dl.value.save_as(str(out_jpg))
        check(dl.value.suggested_filename == "gps-photo-crop.jpg", f"crop: JPG 파일명 ({dl.value.suggested_filename})")
        imj = Image.open(out_jpg)
        check(imj.format == "JPEG" and imj.size == (1600, 1200) and len(imj.getexif()) == 0, f"crop: JPG 저장 1600×1200 · EXIF 없음 ({imj.format})")
        page.select_option("#crop-format", "webp")
        with page.expect_download() as dl:
            page.click("#crop-download-btn")
        out_webp = TMP / "crop.webp"
        dl.value.save_as(str(out_webp))
        imw = Image.open(out_webp)
        check(imw.format == "WEBP" and imw.size == (1600, 1200), f"crop: WebP 저장 1600×1200 ({imw.format})")
        check(len(reqs) == 0, f"crop: 처리 중 추가 네트워크 요청 0건 ({reqs})")

        # 잘못된 파일 안내
        page.set_input_files("#crop-file-input", str(FIX / "not-image.txt"))
        page.wait_for_timeout(200)
        check(page.locator("#alert").is_visible() and "not-image.txt" in page.locator("#alert").inner_text(), "crop: 이미지 아닌 파일 안내")

        # 모바일 가로 넘침
        for w, h in [(390, 844), (320, 700)]:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_timeout(150)
            ov = overflow(page)
            check(ov["doc"] <= ov["w"] and ov["body"] <= ov["w"], f"crop: 모바일 {w}px 편집 화면 가로 넘침 0 ({ov})")
        ctx.close()

        # ------------------------------------------------------------------
        print("== 3. watermark.html — 문구 · 크기 · 투명도 · 색상 · 회전 · 위치 · 바둑판 · 저장 ==")
        ctx, page = new_page(browser, "watermark")
        page.goto(f"{BASE}/watermark.html", wait_until="load")
        check(page.locator("#dropzone").is_visible() and page.locator("#wm-workspace").is_hidden(), "watermark: 초기 드롭존 표시 · 에디터 숨김")
        check(page.locator("#wm-download-btn").is_disabled(), "watermark: 이미지 없을 때 저장 버튼 비활성")
        page.set_input_files("#wm-file-input", str(FIX / "gps-photo.jpg"))
        page.wait_for_function("() => document.documentElement.dataset.wmReady === 'true'", timeout=15000)
        check(page.locator("#wm-workspace").is_visible(), "watermark: 사진 열면 에디터 표시")
        info = page.locator("#wm-file-name").inner_text()
        check("gps-photo.jpg" in info and "1600 × 1200px" in info, f"watermark: 파일 정보 표시 ({info})")
        check("⚠️ 위치정보 포함" in page.locator("#wm-badges").inner_text(), "watermark: ⚠️ 위치정보 포함 배지")
        check(page.evaluate("() => { const c = document.getElementById('wm-canvas'); return [c.width, c.height]; }") == [1600, 1200], "watermark: 미리보기 캔버스 1600×1200")
        check(page.locator("#wm-text").input_value() == "", "watermark: 문구 기본값 빈 칸 (샘플 미리 채움 없음)")
        check(page.locator("#wm-download-btn").is_disabled() and page.locator("#wm-preview-hint").is_visible(), "watermark: 빈 문구면 저장 잠김·안내 표시")

        # 빨간색·불투명·큰 글씨로 바꿔 픽셀 검출이 쉽게 한다
        page.fill("#wm-text", "테스트 워터마크")
        check(page.locator("#wm-download-btn").is_enabled(), "watermark: 문구를 넣으면 저장 버튼 활성")
        page.evaluate(
            """() => {
                const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); };
                set('wm-color', '#ff0000');
                set('wm-opacity', '100');
                set('wm-size', '10');
            }"""
        )
        page.wait_for_timeout(250)
        check(page.evaluate("() => document.documentElement.dataset.wmSettings").startswith("bottom-right:single:10:100:0:#ff0000"), f"watermark: 설정 상태 반영 ({page.evaluate('() => document.documentElement.dataset.wmSettings')})")
        check("px" in page.locator("#wm-size-value").inner_text() and "10%" in page.locator("#wm-size-value").inner_text(), f"watermark: 글자 크기 px 표시 ({page.locator('#wm-size-value').inner_text()})")

        def preview_red(box):
            return page.evaluate(
                """([x0, y0, x1, y1]) => {
                    const c = document.getElementById('wm-canvas');
                    const ctx = c.getContext('2d');
                    const w = c.width, h = c.height;
                    const sx = Math.round(w * x0), sy = Math.round(h * y0), sw = Math.max(1, Math.round(w * (x1 - x0))), sh = Math.max(1, Math.round(h * (y1 - y0)));
                    const d = ctx.getImageData(sx, sy, sw, sh).data;
                    let n = 0;
                    for (let i = 0; i < d.length; i += 4) { if (d[i] > 170 && d[i + 1] < 100 && d[i + 2] < 100) n++; }
                    return n;
                }""",
                box,
            )

        br_red = preview_red([0.55, 0.7, 1.0, 1.0])
        center_red = preview_red([0.35, 0.35, 0.65, 0.65])
        check(br_red > 200, f"watermark: 우하단 미리보기에 문구 픽셀 {br_red}개")
        check(center_red == 0, f"watermark: 한 곳 모드에서 가운데는 비어 있음 ({center_red})")

        # 투명도 낮추면 픽셀 감소
        page.evaluate("() => { const el = document.getElementById('wm-opacity'); el.value = '20'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        page.wait_for_timeout(200)
        red_low = page.evaluate(
            """() => {
                const c = document.getElementById('wm-canvas');
                const ctx = c.getContext('2d');
                const d = ctx.getImageData(Math.round(c.width * 0.55), Math.round(c.height * 0.7), Math.round(c.width * 0.45), Math.round(c.height * 0.3)).data;
                let n = 0;
                for (let i = 0; i < d.length; i += 4) { if (d[i] > 190 && d[i + 1] < 120 && d[i + 2] < 120 && d[i] > d[i + 1] + 70) n++; }
                return n;
            }"""
        )
        check(red_low < br_red, f"watermark: 투명도 20%로 내리면 문구 대비 감소 ({red_low} < {br_red})")
        page.evaluate("() => { const el = document.getElementById('wm-opacity'); el.value = '100'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        page.wait_for_timeout(200)

        # 위치: 가운데
        page.select_option("#wm-position", "center")
        page.wait_for_timeout(200)
        check(preview_red([0.35, 0.35, 0.65, 0.65]) > 200, "watermark: 위치 가운데 → 중앙에 문구 표시")
        check(preview_red([0.55, 0.7, 1.0, 1.0]) == 0, "watermark: 위치 가운데일 때 우하단 비어 있음")
        page.select_option("#wm-position", "bottom-right")

        # 회전
        page.evaluate("() => { const el = document.getElementById('wm-rotate'); el.value = '-30'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        page.wait_for_timeout(200)
        check(page.locator("#wm-rotate-value").inner_text() == "-30°", "watermark: 회전 -30° 표시")
        check(preview_red([0.3, 0.45, 1.0, 1.0]) > 200, "watermark: 회전 -30° 문구가 사진 안에 유지")
        page.evaluate("() => { const el = document.getElementById('wm-rotate'); el.value = '0'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        page.wait_for_timeout(150)

        # 바둑판 반복 패턴
        single_total = preview_red([0.0, 0.0, 1.0, 1.0])
        page.check("#wm-tile")
        page.wait_for_timeout(250)
        tile_total = preview_red([0.0, 0.0, 1.0, 1.0])
        tile_center = preview_red([0.35, 0.35, 0.65, 0.65])
        check(page.locator("#wm-position").is_disabled(), "watermark: 바둑판 모드에서 위치 선택 잠김")
        check(page.evaluate("() => document.documentElement.dataset.wmSettings").startswith("bottom-right:tile:"), "watermark: 타일 모드 상태 반영")
        check(tile_center > 100, f"watermark: 바둑판 패턴이 가운데에도 표시 ({tile_center}px)")
        check(tile_total > single_total * 1.8, f"watermark: 반복 패턴 픽셀 > 한 곳 모드 ({tile_total} > {single_total})")

        # PNG 저장 (바둑판)
        page.select_option("#wm-format", "png")
        with page.expect_download() as dl:
            page.click("#wm-download-btn")
        out_wm = TMP / "wm-tile.png"
        dl.value.save_as(str(out_wm))
        check(dl.value.suggested_filename == "gps-photo-watermark.png", f"watermark: 결과 파일명 ({dl.value.suggested_filename})")
        imw = Image.open(out_wm)
        check(imw.format == "PNG" and imw.size == (1600, 1200), f"watermark: 다운로드 1600×1200 PNG ({imw.size})")
        check(red_pixels(out_wm, (560, 420, 1040, 780)) > 100, "watermark: 다운로드 이미지 가운데에도 워터마크 픽셀")
        check(len(imw.getexif()) == 0 and "exif" not in imw.info, "watermark: 다운로드 PNG에 EXIF 없음")
        check("✅" in page.locator("#wm-result-verify").inner_text(), "watermark: 저장 후 메타데이터 재검사 ✅")

        # 한 곳 모드 + JPG 저장
        page.uncheck("#wm-tile")
        page.select_option("#wm-position", "top-left")
        page.select_option("#wm-format", "jpg")
        page.wait_for_timeout(200)
        with page.expect_download() as dl:
            page.click("#wm-download-btn")
        out_wmj = TMP / "wm.jpg"
        dl.value.save_as(str(out_wmj))
        imj = Image.open(out_wmj)
        check(imj.format == "JPEG" and imj.size == (1600, 1200) and len(imj.getexif()) == 0, f"watermark: JPG 저장 1600×1200 · EXIF 없음 ({imj.format})")
        tl_red = red_pixels(out_wmj, (0, 0, 800, 350))
        br_no = red_pixels(out_wmj, (800, 700, 1600, 1200))
        check(tl_red > 100 and br_no == 0, f"watermark: 좌상단 배치 확인 (좌상단 {tl_red}, 우하단 {br_no})")

        # 문구 비우면 저장 잠김
        page.fill("#wm-text", "   ")
        check(page.locator("#wm-download-btn").is_disabled() and page.locator("#wm-preview-hint").is_visible(), "watermark: 문구를 비우면 저장 잠김·안내 표시")
        page.fill("#wm-text", "© 모두닷")

        for w, h in [(390, 844), (320, 700)]:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_timeout(150)
            ov = overflow(page)
            check(ov["doc"] <= ov["w"] and ov["body"] <= ov["w"], f"watermark: 모바일 {w}px 편집 화면 가로 넘침 0 ({ov})")
        ctx.close()

        # ------------------------------------------------------------------
        print("== 4. favicon.html — 7개 파일 · ICO · ZIP · HTML 코드 · 배경/여백 ==")
        ctx, page = new_page(browser, "favicon")
        try:
            ctx.grant_permissions(["clipboard-read", "clipboard-write"])
        except Exception:
            pass
        page.goto(f"{BASE}/favicon.html", wait_until="load")
        check(page.locator("#dropzone").is_visible() and page.locator("#fav-workspace").is_hidden(), "favicon: 초기 드롭존 표시 · 결과 숨김")
        check(page.locator("#fav-zip-btn").is_disabled() and page.locator("#fav-copy-btn").is_disabled(), "favicon: 이미지 없을 때 ZIP·복사 비활성")
        page.set_input_files("#fav-file-input", str(FIX / "transparent-banner.png"))
        page.wait_for_function("() => document.documentElement.dataset.favReady === 'true' && Number(document.documentElement.dataset.favGen) >= 1", timeout=15000)
        check(page.locator("#fav-workspace").is_visible(), "favicon: 이미지 열면 결과 표시")
        check(page.evaluate("() => document.documentElement.dataset.favCount") == "7", "favicon: 생성 파일 7개")
        check(page.locator("#fav-grid .fav-item").count() == 7, "favicon: 결과 목록 7칸 표시")
        files_order = page.locator("#fav-grid .fav-item").evaluate_all("els => els.map(e => e.dataset.file)")
        check(files_order == ["favicon-16x16.png", "favicon-32x32.png", "favicon-48x48.png", "favicon.ico", "apple-touch-icon.png", "android-chrome-192x192.png", "android-chrome-512x512.png"], f"favicon: 파일 순서 {files_order}")
        check(page.locator("#fav-transparent").is_checked(), "favicon: PNG 원본은 투명 배경 기본 켜짐")
        check("정사각형으로 비율 유지 배치" in page.locator("#fav-badges").inner_text(), "favicon: 비정사각형 원본 안내 배지")
        imgs_ok = page.evaluate("() => Array.from(document.querySelectorAll('#fav-grid img')).every(i => i.complete && i.naturalWidth > 0)")
        check(imgs_ok, "favicon: 미리보기 이미지 7개 모두 로드")

        code = page.locator("#fav-code").input_value()
        check("/favicon.ico" in code and 'sizes="any"' in code, "favicon: HTML 코드에 favicon.ico 링크")
        for token in ['sizes="16x16" href="/favicon-16x16.png"', 'sizes="32x32" href="/favicon-32x32.png"', 'sizes="48x48" href="/favicon-48x48.png"',
                      'rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"', 'sizes="192x192" href="/android-chrome-192x192.png"',
                      'sizes="512x512" href="/android-chrome-512x512.png"']:
            check(token in code, f"favicon: HTML 코드 — {token[:44]}")
        check(code.count("<link") == 7, f"favicon: HTML link 줄 7개 ({code.count('<link')})")
        summary = page.locator("#fav-summary").inner_text()
        check("파일 7개" in summary and "favicon.ico" in summary, f"favicon: 요약 문구 ({summary[:60]}…)")

        # ZIP 다운로드
        with page.expect_download() as dl:
            page.click("#fav-zip-btn")
        zip_name = dl.value.suggested_filename
        zip_path = TMP / "favicon.zip"
        dl.value.save_as(str(zip_path))
        check(zip_name.startswith("modudot-favicon-") and zip_name.endswith(".zip"), f"favicon: ZIP 파일명 ({zip_name})")
        zz = zipfile.ZipFile(zip_path)
        names = zz.namelist()
        check(zz.testzip() is None, "favicon: ZIP CRC 검증 통과")
        check(sorted(names) == sorted(["favicon-16x16.png", "favicon-32x32.png", "favicon-48x48.png", "favicon.ico", "apple-touch-icon.png", "android-chrome-192x192.png", "android-chrome-512x512.png"]), f"favicon: ZIP 구성 7개 {names}")
        size_expect = {"favicon-16x16.png": 16, "favicon-32x32.png": 32, "favicon-48x48.png": 48, "apple-touch-icon.png": 180, "android-chrome-192x192.png": 192, "android-chrome-512x512.png": 512}
        for nm, sz in size_expect.items():
            data = zz.read(nm)
            check(data[:8] == b"\x89PNG\r\n\x1a\n", f"favicon: {nm} PNG 시그니처")
            im = Image.open(io.BytesIO(data))
            check(im.format == "PNG" and im.size == (sz, sz), f"favicon: {nm} {sz}×{sz} ({im.size})")
        ico = zz.read("favicon.ico")
        reserved, typ, count = struct.unpack("<HHH", ico[:6])
        check(reserved == 0 and typ == 1 and count == 3, f"favicon: favicon.ico 멀티 프레임 헤더 (count={count})")
        widths = []
        ok_png = True
        for i in range(count):
            w, h, cc, res, planes, bpp, nbytes, off = struct.unpack("<BBBBHHII", ico[6 + 16 * i:22 + 16 * i])
            widths.append(w)
            ok_png = ok_png and ico[off:off + 8] == b"\x89PNG\r\n\x1a\n" and nbytes > 0
            check(planes == 1 and bpp == 32 and w == h, f"favicon: ICO 프레임 {i} {w}px · 32bpp")
        check(widths == [16, 32, 48] and ok_png, f"favicon: ICO 프레임 16·32·48px PNG 임베드 {widths}")
        ico_im = Image.open(io.BytesIO(ico))
        check(ico_im.format == "ICO" and ico_im.size in [(16, 16), (32, 32), (48, 48)], f"favicon: Pillow로 ICO 열기 성공 ({ico_im.format}, {ico_im.size})")

        # 투명 배경: 16px 모서리는 투명, 가운데는 초록 도형
        f16 = Image.open(io.BytesIO(zz.read("favicon-16x16.png"))).convert("RGBA")
        corner = f16.getpixel((0, 0))
        center = f16.getpixel((8, 8))
        check(corner[3] == 0, f"favicon: 투명 배경 16px 모서리 알파 0 ({corner})")
        check(center[3] > 150 and center[1] > center[0] and center[1] > center[2], f"favicon: 16px 가운데 초록 도형 유지 ({center})")
        f512 = Image.open(io.BytesIO(zz.read("android-chrome-512x512.png"))).convert("RGBA")
        check(f512.getpixel((0, 0))[3] == 0 and f512.getpixel((256, 256))[1] > f512.getpixel((256, 256))[0], "favicon: 512px 투명 배경·가운데 도형 유지")

        # 개별 다운로드
        with page.expect_download() as dl:
            page.locator('[data-download="favicon-32x32.png"]').click()
        out32 = TMP / "fav32.png"
        dl.value.save_as(str(out32))
        check(dl.value.suggested_filename == "favicon-32x32.png", f"favicon: 개별 다운로드 파일명 ({dl.value.suggested_filename})")
        check(Image.open(out32).size == (32, 32), "favicon: 개별 32px PNG 크기")
        with page.expect_download() as dl:
            page.locator('[data-download="favicon.ico"]').click()
        outico = TMP / "favicon.ico"
        dl.value.save_as(str(outico))
        check(dl.value.suggested_filename == "favicon.ico" and outico.read_bytes()[:4] == b"\x00\x00\x01\x00", "favicon: 개별 favicon.ico 다운로드")

        # 코드 복사
        page.click("#fav-copy-btn")
        page.wait_for_timeout(250)
        check(page.evaluate("() => document.documentElement.dataset.favCopy") == "ok" and "복사됨" in page.locator("#fav-copy-status").inner_text(), "favicon: HTML 코드 복사 성공 표시")
        try:
            clip = page.evaluate("() => navigator.clipboard.readText()")
            check(clip == code, "favicon: 클립보드 내용 = HTML 코드")
        except Exception as exc:
            check(False, f"favicon: 클립보드 읽기 실패 ({exc})")

        # 배경색(검정) + 투명 끄기 → 다시 생성
        gen0 = int(page.evaluate("() => document.documentElement.dataset.favGen"))
        page.uncheck("#fav-transparent")
        page.click('.fav-swatch[data-color="#000000"]')
        page.wait_for_function(f"() => Number(document.documentElement.dataset.favGen) > {gen0}", timeout=10000)
        check(page.locator("#fav-bg-color").is_enabled(), "favicon: 투명 끄면 배경색 선택 활성")
        with page.expect_download() as dl:
            page.locator('[data-download="favicon-32x32.png"]').click()
        out32b = TMP / "fav32b.png"
        dl.value.save_as(str(out32b))
        f32b = Image.open(out32b).convert("RGBA")
        check(f32b.getpixel((0, 0))[:3] == (0, 0, 0) and f32b.getpixel((0, 0))[3] == 255, f"favicon: 검정 배경으로 채워짐 ({f32b.getpixel((0, 0))})")
        check(f32b.getpixel((16, 16))[1] > f32b.getpixel((16, 16))[0], "favicon: 배경색 변경 후에도 가운데 도형 유지")

        # 여백 20% → 다시 생성
        gen1 = int(page.evaluate("() => document.documentElement.dataset.favGen"))
        page.evaluate("() => { const el = document.getElementById('fav-padding'); el.value = '20'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
        page.wait_for_function(f"() => Number(document.documentElement.dataset.favGen) > {gen1}", timeout=10000)
        check(page.locator("#fav-padding-value").inner_text() == "20%", "favicon: 여백 20% 표시")
        check("여백 20%" in page.locator("#fav-summary").inner_text(), "favicon: 요약에 여백 반영")

        # JPG 원본은 투명 기본 꺼짐
        page.set_input_files("#fav-file-input", str(FIX / "clean-photo.jpg"))
        page.wait_for_function("() => document.querySelector('#fav-file-name').textContent.includes('clean-photo.jpg') && document.documentElement.dataset.favReady === 'true'", timeout=15000)
        check(not page.locator("#fav-transparent").is_checked(), "favicon: JPG 원본은 투명 배경 기본 꺼짐")
        check("clean-photo.jpg" in page.locator("#fav-file-name").inner_text(), f"favicon: 다른 이미지 교체 ({page.locator('#fav-file-name').inner_text()})")
        check("정사각형으로 비율 유지 배치" in page.locator("#fav-badges").inner_text(), "favicon: JPG 비정사각형 안내 배지")
        small = TMP / "tiny-logo.png"
        Image.new("RGB", (256, 256), (20, 90, 200)).save(small)
        page.set_input_files("#fav-file-input", str(small))
        page.wait_for_function("() => document.querySelector('#fav-file-name').textContent.includes('tiny-logo.png') && document.documentElement.dataset.favReady === 'true'", timeout=15000)
        check("512px 미만" in page.locator("#fav-badges").inner_text(), "favicon: 512px 미만 원본 안내 배지")

        for w, h in [(390, 844), (320, 700)]:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_timeout(150)
            ov = overflow(page)
            check(ov["doc"] <= ov["w"] and ov["body"] <= ov["w"], f"favicon: 모바일 {w}px 편집 화면 가로 넘침 0 ({ov})")
        ctx.close()

        # ------------------------------------------------------------------
        print("== 5. 기존 페이지 회귀 — 로드 오류 0 · 광고 슬롯 숨김 · 푸터 · 모바일 넘침 0 ==")
        for slug in ["index.html", "mask.html", "id-photo.html", "heic.html", "guide-exif.html", "about.html", "privacy.html", "terms.html"]:
            ctx, page = new_page(browser, f"reg-{slug}")
            page.goto(f"{BASE}/{slug}", wait_until="load")
            page.wait_for_timeout(250)
            ov = overflow(page)
            check(ov["doc"] <= ov["w"] and ov["body"] <= ov["w"], f"{slug}: 데스크톱 1280px 가로 넘침 0")
            check("최종 검토일 2027-01-02" in page.locator(".footer-bottom").inner_text(), f"{slug}: 최종 검토일 2027-01-02")
            check("© 2027 모두닷." in page.locator(".footer-bottom").inner_text(), f"{slug}: © 2027")
            n_slots = page.locator(".ad-slot").count()
            if slug in ("about.html", "privacy.html", "terms.html"):
                check(n_slots == 0, f"{slug}: 정책 페이지 광고 슬롯 0개")
            else:
                expect_slots = 2 if slug == "guide-exif.html" else 3
                check(n_slots == expect_slots, f"{slug}: 광고 슬롯 {expect_slots}개 ({n_slots})")
                st = page.evaluate("() => Array.from(document.querySelectorAll('.ad-slot')).every(el => getComputedStyle(el).display === 'none' && el.getBoundingClientRect().height === 0)")
                check(st, f"{slug}: 빈 광고 슬롯 완전 숨김(빈 칸 0)")
            if slug in ("index.html", "mask.html", "id-photo.html", "heic.html"):
                chips = page.locator(".crosslink-grid .crosslink-banner").count()
                check(chips == 6, f"{slug}: 교차 링크 칩 6개 ({chips})")
            # 모바일 390
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(150)
            ov2 = overflow(page)
            check(ov2["doc"] <= ov2["w"] and ov2["body"] <= ov2["w"], f"{slug}: 모바일 390px 가로 넘침 0 ({ov2})")
            ctx.close()

        # index: after-result 슬롯이 도구 섹션(결과·다운로드 버튼) 뒤에 24px+ 간격으로 자리 잡는지
        ctx, page = new_page(browser, "index-slot")
        page.goto(f"{BASE}/index.html", wait_until="load")
        page.evaluate("() => { document.querySelectorAll('.ad-slot').forEach(el => { el.textContent = '광고'; }); }")
        pos = page.evaluate(
            """() => {
                const tool = document.getElementById('tool').getBoundingClientRect();
                const slot = document.querySelector('[data-ad-slot="index-after-result"]').getBoundingClientRect();
                const guide = document.getElementById('guide').getBoundingClientRect();
                return {gap: Math.round(slot.top - tool.bottom), slotTop: Math.round(slot.top), slotBottom: Math.round(slot.bottom), guideTop: Math.round(guide.top + scrollY)};
            }"""
        )
        check(pos["gap"] >= 24 and pos["gap"] <= 40, f"index: 결과(도구 섹션) 아래 광고 슬롯 간격 {pos['gap']}px ≥ 24px")
        ctx.close()

        # 모바일에서 교차 링크 칩 6개가 2줄(3+3)로 표시되고 넘침 0
        ctx, page = new_page(browser, "chips-mobile", 390, 844)
        page.goto(f"{BASE}/crop.html", wait_until="load")
        chips = page.evaluate(
            """() => Array.from(document.querySelectorAll('.crosslink-grid .crosslink-banner')).map(a => {
                const r = a.getBoundingClientRect(); return {top: Math.round(r.top + scrollY), h: Math.round(r.height)};
            })"""
        )
        tops = sorted({c["top"] for c in chips})
        check(len(chips) == 6 and all(c["h"] <= 44 for c in chips) and len(tops) == 2, f"모바일 390px: 교차 링크 칩 6개 2줄(3+3) ≤44px ({[c['h'] for c in chips]}, tops {tops})")
        ctx.close()

        browser.close()

    real_console = [e for e in console_errors]
    check(len(real_console) == 0, f"전체 콘솔·페이지 오류 0건 ({len(real_console)})")
    if real_console:
        for e in real_console[:20]:
            print("   ", e)

    print(f"\n결과: {checks - len(errors)}/{checks} 통과")
    if errors:
        for e in errors:
            print(" -", e)
        sys.exit(1)


if __name__ == "__main__":
    main()
