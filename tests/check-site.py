#!/usr/bin/env python3
"""이미지 툴 정적 검사 — 메타·SEO·보안 위생·FAQ 구조화 데이터 일치."""
import html
import json
import pathlib
import re
import sys
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
LEAK_EMAIL_PART = "tgseyeeulb"[::-1]
errors = []
checks = 0


def check(cond, label):
    global checks
    checks += 1
    if cond:
        print("  ✓", label)
    else:
        errors.append(label)
        print("  ✗", label)


def norm(s):
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def extract_menu_block(text):
    """id="modudot-menu-life" 인 div 전체(중첩 div 포함)를 균형 있게 잘라낸다."""
    m = re.search(r'<div class="nav-menu nav-menu-tools" id="modudot-menu-life"[^>]*>', text)
    if not m:
        return None
    i = m.end()
    depth = 1
    while depth > 0:
        nxt_open = text.find("<div", i)
        nxt_close = text.find("</div>", i)
        if nxt_close == -1:
            return None
        if nxt_open != -1 and nxt_open < nxt_close:
            depth += 1
            i = nxt_open + 4
        else:
            depth -= 1
            i = nxt_close + 6
    return text[m.start():i]


def main():
    print("== 파일 · 도메인 메타 ==")
    required = ["index.html", "crop.html", "watermark.html", "mask.html", "id-photo.html", "heic.html", "favicon.html", "guide-exif.html", "about.html", "privacy.html", "terms.html", "404.html",
                "styles.css", "core.js", "app.js", "crop.js", "watermark.js", "mask.js", "id-photo.js", "heic.js", "favicon.js", "share.js", "pwa.js", "favicon.svg", "CNAME", "robots.txt", "sitemap.xml", "ads.txt", "_config.yml",
                "vendor/heic2any.min.js", "vendor/README.txt", "vendor/heic2any.MIT-LICENSE.txt", "vendor/LGPL-3.0.txt"]
    for f in required:
        check((ROOT / f).is_file(), f"{f} 존재")
    cfg = (ROOT / "_config.yml").read_text(encoding="utf-8") if (ROOT / "_config.yml").is_file() else ""
    check("exclude:" in cfg and "tests" in cfg and "README.md" in cfg, "_config.yml: tests·README.md 배포 산출물 제외")
    check(not (ROOT / ".nojekyll").exists(), ".nojekyll 없음(Jekyll exclude 적용)")
    check((ROOT / "CNAME").read_text(encoding="utf-8").strip() == "imagetool.modudot.com", "CNAME = imagetool.modudot.com")
    check((ROOT / "ads.txt").read_text(encoding="utf-8").strip() == "google.com, pub-3354868182171200, DIRECT, f08c47fec0942fa0", "ads.txt 정확히 일치")
    robots = (ROOT / "robots.txt").read_text(encoding="utf-8")
    check("User-agent: *" in robots and "Allow: /" in robots and "Sitemap: https://imagetool.modudot.com/sitemap.xml" in robots, "robots.txt 내용")
    st = ET.parse(ROOT / "sitemap.xml").getroot()
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = [e.text.strip() for e in st.findall(".//s:loc", ns)]
    lastmods = [e.text.strip() for e in st.findall(".//s:lastmod", ns)]
    check(locs[0] == "https://imagetool.modudot.com/" and lastmods[0] == "2026-12-26", "sitemap 첫 URL·lastmod 2026-12-26")
    check(all(u.startswith("https://imagetool.modudot.com/") for u in locs), "sitemap 모든 URL이 imagetool.modudot.com")
    mask_entry = [(u, m) for u, m in zip(locs, lastmods) if u == "https://imagetool.modudot.com/mask.html"]
    check(len(mask_entry) == 1 and mask_entry[0][1] == "2026-12-26", "sitemap에 mask.html (lastmod 2026-12-26) 포함")
    guide_entry = [(u, m) for u, m in zip(locs, lastmods) if u == "https://imagetool.modudot.com/guide-exif.html"]
    check(len(guide_entry) == 1 and guide_entry[0][1] == "2026-12-26", "sitemap에 guide-exif.html (lastmod 2026-12-26) 포함")
    for slug in ("id-photo.html", "heic.html"):
        entry = [(u, m) for u, m in zip(locs, lastmods) if u == f"https://imagetool.modudot.com/{slug}"]
        check(len(entry) == 1 and entry[0][1] == "2026-12-26", f"sitemap에 {slug} (lastmod 2026-12-26) 포함")
    for slug in ("crop.html", "watermark.html", "favicon.html"):
        entry = [(u, m) for u, m in zip(locs, lastmods) if u == f"https://imagetool.modudot.com/{slug}"]
        check(len(entry) == 1 and entry[0][1] == "2027-01-02", f"sitemap에 {slug} (lastmod 2027-01-02) 포함")
    check(len(locs) == 11, f"sitemap URL 11개 ({len(locs)})")

    index = (ROOT / "index.html").read_text(encoding="utf-8")
    print("== index.html 메타·SEO·보안 위생 ==")
    check('<html lang="ko">' in index and 'name="viewport"' in index, "한국어 문서 + viewport")
    check('<link rel="canonical" href="https://imagetool.modudot.com/">' in index, "canonical = https://imagetool.modudot.com/")
    for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:url", "og:locale"]:
        check(f'property="{prop}"' in index, f"{prop} 메타 존재")
    check('property="og:url" content="https://imagetool.modudot.com/"' in index, "og:url 일치")
    check('name="twitter:card"' in index, "twitter:card 메타")
    check("100% 기기 내부 처리 · 서버 전송 없음" in index and 'class="trust-badge"' in index and "🔒" not in index, "상단 기기 내부 처리 배지 문구 (1줄, 라인 SVG 자물쇠)")
    check(index.count("https://imagetool.modudot.com/") >= 3, "도메인 메타 반영")
    check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in index, "AdSense 스크립트 포함")
    check('id="target-size"' in index and 'id="custom-target"' in index and 'id="custom-target-row"' in index, "index 목표 용량 UI (100KB·200KB·500KB·1MB + 직접 입력)")
    for opt in [">100KB 이하<", ">200KB 이하<", ">500KB 이하<", ">1MB 이하<", ">직접 입력 (KB)<"]:
        check(opt in index, f"index 목표 용량 프리셋 {opt.strip('<>')}")
    check('href="./id-photo.html"' in index and 'href="./heic.html"' in index, "index → id-photo.html·heic.html 바로가기·푸터 링크")
    idx_footer = re.search(r'<nav class="footer-links".*?</nav>', index, re.S)
    check(bool(idx_footer) and 'href="./id-photo.html"' in idx_footer.group(0) and 'href="./heic.html"' in idx_footer.group(0), "index 푸터에 id-photo.html·heic.html 링크")
    for fname in ["index.html", "mask.html", "id-photo.html", "heic.html"]:
        fhtml = (ROOT / fname).read_text(encoding="utf-8")
        fb = re.search(r'<div class="wrap footer-bottom">(.*?)</div>', fhtml, re.S)
        check(bool(fb) and '<a href="mailto:contact@modudot.com">contact@modudot.com</a>' in fb.group(1),
              f"{fname}: 푸터에 문의 메일 링크 mailto:contact@modudot.com")
    heic_faq = "HEIC 사진은 <a href=\"./heic.html\">HEIC → JPG·PNG·WebP 변환기에서</a> 브라우저 안에서"
    check(heic_faq in index, "index HEIC 안내 문구가 heic.html 링크로 업데이트됨")
    check('class="crosslink-banner" href="./id-photo.html"' in index and 'class="crosslink-banner" href="./heic.html"' in index, "index 상단 바로가기에 id-photo·heic 배너")

    # 외부 스크립트는 AdSense만 (CDN 의존 없음)
    srcs = re.findall(r'<script[^>]+src="([^"]+)"', index)
    allowed = [s for s in srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(srcs == allowed, f"외부 스크립트는 AdSense뿐 ({srcs})")
    check("./core.js" in index and "./app.js" in index, "로컬 core.js·app.js 로드")
    check(not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="https?://|href="https?://[^"]+"[^>]*rel="stylesheet"', index), "외부 CSS/CDN 링크 없음")

    # 모든 HTML 공통 메뉴·링크 위생
    print("== 모든 HTML 페이지 공통 메뉴·링크 ==")
    html_files = sorted(ROOT.glob("*.html"))
    for f in html_files:
        text = f.read_text(encoding="utf-8")
        if f.name == "404.html":
            continue
        check(text.count('href="https://calculator.modudot.com/"') >= 1 and
              text.count('href="https://networktool.modudot.com/"') >= 1 and
              text.count('href="https://imagetool.modudot.com/"') >= 1 and
              text.count('href="https://pdftool.modudot.com/"') >= 1 and
              text.count('href="https://qrtool.modudot.com/"') >= 1 and
              text.count('href="https://sheettool.modudot.com/"') >= 1 and
              text.count('href="https://seotool.modudot.com/"') >= 1 and
              text.count('href="https://doccheck.modudot.com/"') >= 1 and
              text.count('href="https://exchange.modudot.com/"') >= 1,
              f"{f.name}: 모두닷 서비스 9개 링크")
        # 메뉴: 최종 3그룹 9개 서비스 (그룹 제목·순서)
        menu = extract_menu_block(text)
        if not menu:
            check(False, f"{f.name}: 모두닷 서비스 메뉴 존재")
        else:
            names = re.findall(r'<a\b[^>]*>([^<>]+)</a>', menu)
            check(names == ["생활·금융 계산기", "계약·서류 점검", "오늘 환율", "이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기", "QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"], f"{f.name}: 서비스 메뉴 9개 순서 {names}")
            titles = re.findall(r'<span class="modudot-menu-title"[^>]*>([^<>]+)</span>', menu)
            check(titles == ["💰 생활·금융", "📁 문서·이미지", "💼 비즈니스"], f"{f.name}: 서비스 메뉴 3그룹 제목 {titles}")
            groups = re.findall(r'<div class="modudot-menu-group"[^>]*>(.*?)</div>', menu, re.S)
            check([g.count("<a ") for g in groups] == [3, 3, 3], f"{f.name}: 그룹별 링크 수 {[g.count('<a ') for g in groups]}")
            check('href="https://seotool.modudot.com/"' in menu, f"{f.name}: SEO·마케팅 도구 링크 포함")
            cur = re.search(r'<a href="https://imagetool\.modudot\.com/"[^>]*>', menu)
            check(bool(cur) and 'aria-current="page"' in cur.group(0), f"{f.name}: 현재 페이지(이미지 편집기) aria-current")
        check(text.count('<header class="site-header">') == 1 and "modudot-bar" not in text and "modudot-toggle" not in text,
              f"{f.name}: 1줄 유리 네이비 헤더 1개 (옛 2단 헤더 없음)")
        nav_html = text.split('class="site-nav"', 1)[1].split("</nav>", 1)[0] if 'class="site-nav"' in text else ""
        order = [nav_html.find('class="pwa-install-btn" href="https://modudot.com/install"'), nav_html.find('<details class="nav-tools">'),
                 nav_html.find('class="nav-link" href="./guide-exif.html"'),
                 nav_html.find('class="nav-link" href="https://modudot.com/about"'), nav_html.find('id="navMoreToggle"')]
        check(-1 not in order and order == sorted(order),
              f"{f.name}: 헤더 순서 [↓ 설치] · 전체 도구 ▾ · 가이드 · 소개 · ≡ ({order})")
        check('id="navMoreMenu"' in nav_html and 'href="./privacy.html"' in nav_html and 'href="./terms.html"' in nav_html
              and 'href="./id-photo.html"' in nav_html and 'href="./mask.html"' in nav_html and 'href="./heic.html"' in nav_html,
              f"{f.name}: 모바일 ≡ 시트에 주요 페이지·가이드·소개·정책 연결")
        check('aria-current="page"' in text and 'href="https://imagetool.modudot.com/" aria-current="page">이미지 편집기</a>' in text,
              f"{f.name}: 현재 서비스 이미지 편집기 표시")
        for m in re.finditer(r'<a\b[^>]*target="_blank"[^>]*>', text):
            check('rel="noopener noreferrer"' in m.group(0), f"{f.name}: _blank 링크 rel=noopener noreferrer")
        check('rel="icon"' in text and 'lang="ko"' in text, f"{f.name}: lang·favicon")

    print("== mask.html 메타·SEO·보안 위생 ==")
    mask = (ROOT / "mask.html").read_text(encoding="utf-8")
    check('<link rel="canonical" href="https://imagetool.modudot.com/mask.html">' in mask, "mask canonical = https://imagetool.modudot.com/mask.html")
    check('property="og:url" content="https://imagetool.modudot.com/mask.html"' in mask, "mask og:url 일치")
    for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:locale"]:
        check(f'property="{prop}"' in mask, f"mask {prop} 메타 존재")
    check('name="twitter:card"' in mask, "mask twitter:card 메타")
    check("100% 기기 내부 처리 — 신분증·계약서가 서버로 전송되지 않습니다" in mask and "🔒" not in mask, "mask 상단 기기 내부 처리 배지 문구")
    check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in mask, "mask AdSense 스크립트 포함")
    mask_srcs = re.findall(r'<script[^>]+src="([^"]+)"', mask)
    mask_allowed = [s for s in mask_srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(mask_srcs == mask_allowed, f"mask 외부 스크립트는 AdSense뿐 ({mask_srcs})")
    check("./core.js" in mask and "./mask.js" in mask, "mask 로컬 core.js·mask.js 로드")
    check(not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="https?://|href="https?://[^"]+"[^>]*rel="stylesheet"', mask), "mask 외부 CSS/CDN 링크 없음")
    check('href="./mask.html"' in index and 'href="./index.html"' in mask, "index ↔ mask 양방향 배너 링크")
    check('href="./index.html"' in mask and mask.count('href="./index.html"') >= 1, "mask에서 압축·변환기로 이동 링크")

    print("== guide-exif.html 가이드 페이지 ==")
    guide_html = (ROOT / "guide-exif.html").read_text(encoding="utf-8")
    check('<link rel="canonical" href="https://imagetool.modudot.com/guide-exif.html">' in guide_html, "guide canonical = https://imagetool.modudot.com/guide-exif.html")
    check('property="og:url" content="https://imagetool.modudot.com/guide-exif.html"' in guide_html, "guide og:url 일치")
    check('property="og:type" content="article"' in guide_html, "guide og:type article")
    for prop in ["og:site_name", "og:title", "og:description", "og:locale"]:
        check(f'property="{prop}"' in guide_html, f"guide {prop} 메타 존재")
    check('name="twitter:card"' in guide_html, "guide twitter:card 메타")
    check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in guide_html, "guide AdSense 스크립트 포함")
    guide_srcs = re.findall(r'<script[^>]+src="([^"]+)"', guide_html)
    guide_allowed = [s for s in guide_srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(guide_srcs == guide_allowed, f"guide 외부 스크립트는 AdSense뿐 ({guide_srcs})")
    check('href="./index.html#tool"' in guide_html, "guide → 이미지 툴 도구 CTA 버튼")
    check('href="./index.html#guide"' in guide_html and 'href="./mask.html"' in guide_html, "guide → 사용 가이드·마스킹 페이지 링크")
    check('href="./guide-exif.html"' in index, "index → guide-exif.html 내부 링크")
    check('href="./guide-exif.html"' in mask, "mask → guide-exif.html 내부 링크")
    check('href="./guide-exif.html"' in (ROOT / "id-photo.html").read_text(encoding="utf-8"), "id-photo → guide-exif.html 내부 링크")
    check('href="./guide-exif.html"' in (ROOT / "heic.html").read_text(encoding="utf-8"), "heic → guide-exif.html 내부 링크")
    gld_scripts = re.findall(r'<script type="application/ld\+json">(.*?)</script>', guide_html, re.S)
    check(len(gld_scripts) == 1, "guide: JSON-LD 스크립트 1개")
    gld = json.loads(gld_scripts[0])
    ggraph = gld.get("@graph", [])
    gtypes = [x.get("@type") for x in ggraph]
    check("Article" in gtypes and "BreadcrumbList" in gtypes and "FAQPage" in gtypes, "guide: JSON-LD Article·BreadcrumbList·FAQPage")
    gfaq = next(x for x in ggraph if x.get("@type") == "FAQPage")
    gqs = gfaq["mainEntity"]
    check(len(gqs) >= 3, f"guide: FAQPage 질문 {len(gqs)}개 (≥3)")
    check(all(q["acceptedAnswer"]["text"].strip() for q in gqs), "guide: 모든 FAQ 답변 비어 있지 않음")
    gvisible = re.findall(r'<details class="faq-item">\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', guide_html, re.S)
    check(len(gvisible) == len(gqs), f"guide: 화면 FAQ 개수 == JSON-LD ({len(gvisible)}/{len(gqs)})")
    gmatch = True
    for (vq, va), lq in zip(gvisible, gqs):
        if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
            gmatch = False
            print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
    check(gmatch, "guide: 화면 FAQ 문구 == FAQPage JSON-LD 문구")
    garticle = re.search(r'<article class="prose">.*?</article>', guide_html, re.S)
    gkorean = len(re.sub(r"\s+", "", norm(garticle.group(0) if garticle else "")))
    check(gkorean >= 1200, f"guide: 본문 분량 {gkorean}자 (≥1,200)")

    print("== id-photo.html 증명사진 규격 페이지 ==")
    idp = (ROOT / "id-photo.html").read_text(encoding="utf-8")
    check('<link rel="canonical" href="https://imagetool.modudot.com/id-photo.html">' in idp, "id-photo canonical = https://imagetool.modudot.com/id-photo.html")
    check('property="og:url" content="https://imagetool.modudot.com/id-photo.html"' in idp, "id-photo og:url 일치")
    for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:locale"]:
        check(f'property="{prop}"' in idp, f"id-photo {prop} 메타 존재")
    check('name="twitter:card"' in idp, "id-photo twitter:card 메타")
    check("100% 기기 내부 처리 · 서버 전송 없음" in idp and "🔒" not in idp, "id-photo 상단 기기 내부 처리 배지 문구 (1줄)")
    check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in idp, "id-photo AdSense 스크립트 포함")
    idp_srcs = re.findall(r'<script[^>]+src="([^"]+)"', idp)
    idp_allowed = [s for s in idp_srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(idp_srcs == idp_allowed, f"id-photo 외부 스크립트는 AdSense뿐 ({idp_srcs})")
    check("./core.js" in idp and "./id-photo.js" in idp, "id-photo 로컬 core.js·id-photo.js 로드")
    check(not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="https?://|href="https?://[^"]+"[^>]*rel="stylesheet"', idp), "id-photo 외부 CSS/CDN 링크 없음")
    idp_specs = {"여권": "passport", "반명함": "half", "운전면허": "license", "주민등록증": "resident", "이력서": "resume"}
    for label, val in idp_specs.items():
        check(f'value="{val}"' in idp and label in idp, f"id-photo 규격 프리셋 {label}")
    check("413×531" in idp and "354×472" in idp, "id-photo 413×531·354×472 규격 표기")
    check("1200×1800" in idp and "4×6" in idp, "id-photo 4×6 인화 시트(1200×1800px) 표기")
    check('id="id-overlay"' in idp and 'id="id-zoom"' in idp and 'id="id-rotate"' in idp and 'id="id-guides"' in idp, "id-photo 드래그·확대·회전·가이드라인 컨트롤")
    check('id="sheet-guides"' in idp and 'id="save-sheet-btn"' in idp and 'id="save-photo-btn"' in idp, "id-photo 단일 저장·시트 저장·자르기 가이드선 옵션")
    check("정부 제출용 공식 규격" in idp and "최종 접수 전에" in idp, "id-photo 정부 제출용 공식 규격 확인 안내 문구")
    check("개인정보 안내 — 사진은 기기 밖으로 나가지 않습니다" in idp, "id-photo 개인정보 안내 문구")
    check('href="./index.html"' in idp and 'href="./mask.html"' in idp and 'href="./heic.html"' in idp, "id-photo 페이지 간 내부 링크")
    check('href="./id-photo.html"' in mask and 'href="./heic.html"' in mask, "mask 푸터에 id-photo·heic 링크")

    print("== heic.html HEIC 변환 페이지 ==")
    heic = (ROOT / "heic.html").read_text(encoding="utf-8")
    check('<link rel="canonical" href="https://imagetool.modudot.com/heic.html">' in heic, "heic canonical = https://imagetool.modudot.com/heic.html")
    check('property="og:url" content="https://imagetool.modudot.com/heic.html"' in heic, "heic og:url 일치")
    for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:locale"]:
        check(f'property="{prop}"' in heic, f"heic {prop} 메타 존재")
    check('name="twitter:card"' in heic, "heic twitter:card 메타")
    check("100% 기기 내부 처리 · 서버 전송 없음" in heic and "🔒" not in heic, "heic 상단 기기 내부 처리 배지 문구 (1줄)")
    check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in heic, "heic AdSense 스크립트 포함")
    heic_srcs = re.findall(r'<script[^>]+src="([^"]+)"', heic)
    heic_allowed = [s for s in heic_srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(heic_srcs == heic_allowed, f"heic 외부 스크립트는 AdSense뿐 ({heic_srcs})")
    check("./core.js" in heic and "./heic.js" in heic, "heic 로컬 core.js·heic.js 로드")
    check("vendor/heic2any.min.js" not in heic, "heic HTML에 벤더 디코더 정적 script 태그 없음(지연 로딩)")
    check(not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="https?://|href="https?://[^"]+"[^>]*rel="stylesheet"', heic), "heic 외부 CSS/CDN 링크 없음")
    check('id="heic-format"' in heic and 'id="heic-quality"' in heic and 'id="heic-file-input"' in heic and 'multiple' in heic.split('id="heic-file-input"')[1][:200], "heic 포맷·화질·일괄 선택 입력")
    heic_fmts = {"JPG": "jpg", "PNG": "png", "WebP": "webp"}
    for label, val in heic_fmts.items():
        check(f'value="{val}"' in heic and label in heic, f"heic 출력 포맷 옵션 {label}")
    check('id="zip-btn"' in heic and 'href="./index.html"' in heic and 'href="./id-photo.html"' in heic, "heic ZIP 다운로드·내부 링크")
    heic_js = (ROOT / "heic.js").read_text(encoding="utf-8")
    check("./vendor/heic2any.min.js" in heic_js and "document.createElement('script')" in heic_js, "heic.js: 벤더 디코더 지연 로딩 스크립트 주입(local vendor)")
    check("https://" not in heic_js.split("function ")[0] and "cdn" not in heic_js.lower(), "heic.js: 외부 CDN URL 없음")
    vend = ROOT / "vendor" / "heic2any.min.js"
    check(vend.is_file() and vend.stat().st_size > 1000000, f"vendor/heic2any.min.js 로컬 번들 존재 ({vend.stat().st_size if vend.is_file() else 0} bytes)")
    check("MIT" in (ROOT / "vendor" / "heic2any.MIT-LICENSE.txt").read_text(encoding="utf-8"), "heic2any MIT 라이선스 포함")
    check("LESSER GENERAL PUBLIC LICENSE" in (ROOT / "vendor" / "LGPL-3.0.txt").read_text(encoding="utf-8"), "libheif LGPL-3.0 라이선스 포함")

    print("== FAQ · JSON-LD · 본문 분량 ==")
    pages = [("index.html", index), ("mask.html", mask),
             ("id-photo.html", (ROOT / "id-photo.html").read_text(encoding="utf-8")),
             ("heic.html", (ROOT / "heic.html").read_text(encoding="utf-8")),
             ("crop.html", (ROOT / "crop.html").read_text(encoding="utf-8")),
             ("watermark.html", (ROOT / "watermark.html").read_text(encoding="utf-8")),
             ("favicon.html", (ROOT / "favicon.html").read_text(encoding="utf-8"))]
    for page_name, text in pages:
        is_tool = page_name in ("index.html", "mask.html", "crop.html", "watermark.html", "favicon.html")
        ld_scripts = re.findall(r'<script type="application/ld\+json">(.*?)</script>', text, re.S)
        check(len(ld_scripts) == 1, f"{page_name}: JSON-LD 스크립트 1개")
        ld = json.loads(ld_scripts[0])
        graph = ld.get("@graph", [])
        types = [g.get("@type") for g in graph]
        check("WebApplication" in types and "WebSite" in types and "FAQPage" in types, f"{page_name}: JSON-LD WebApplication·WebSite·FAQPage")
        faq_ld = next(g for g in graph if g.get("@type") == "FAQPage")
        qs = faq_ld["mainEntity"]
        if is_tool:
            check(len(qs) >= 8, f"{page_name}: FAQPage 질문 {len(qs)}개")
        else:
            check(len(qs) >= 3, f"{page_name}: FAQPage 질문 {len(qs)}개 (≥3)")
        check(all(q["acceptedAnswer"]["text"].strip() for q in qs), f"{page_name}: 모든 FAQ 답변 비어 있지 않음")

        visible_q = re.findall(r'<details class="faq-item">\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', text, re.S)
        check(len(visible_q) == len(qs), f"{page_name}: 화면 FAQ 개수 == JSON-LD ({len(visible_q)}/{len(qs)})")
        match = True
        for (vq, va), lq in zip(visible_q, qs):
            if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
                match = False
                print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
        check(match, f"{page_name}: 화면 FAQ 문구 == FAQPage JSON-LD 문구")

        guide = re.search(r'<section[^>]+id="guide".*?</section>', text, re.S)
        faq = re.search(r'<section[^>]+id="faq".*?</section>', text, re.S)
        content = norm((guide.group(0) if guide else "") + " " + (faq.group(0) if faq else ""))
        korean_chars = len(re.sub(r"\s+", "", content))
        check(korean_chars >= 1500, f"{page_name}: 가이드+FAQ 본문 분량 {korean_chars}자 (≥1,500)")

    print("== JS 보안 위생 ==")
    for f in ["app.js", "core.js", "crop.js", "watermark.js", "mask.js", "id-photo.js", "heic.js", "favicon.js", "share.js"]:
        js = (ROOT / f).read_text(encoding="utf-8")
        check(not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write", js), f"{f}: HTML 주입 API 미사용")
    app_js = (ROOT / "app.js").read_text(encoding="utf-8")
    check("textContent" in app_js and "createElement" in app_js, "app.js: createElement + textContent 사용")
    check("eval(" not in app_js and "new Function" not in app_js, "app.js: eval/new Function 없음")
    check("localStorage" not in app_js and "sessionStorage" not in app_js, "app.js: 브라우저 저장소 미사용")
    check("fetch(" not in app_js and "XMLHttpRequest" not in app_js and "sendBeacon" not in app_js, "app.js: 파일 전송 API 없음")
    mask_js = (ROOT / "mask.js").read_text(encoding="utf-8")
    check("textContent" in mask_js and "createElement" in mask_js, "mask.js: createElement + textContent 사용")
    check("eval(" not in mask_js and "new Function" not in mask_js, "mask.js: eval/new Function 없음")
    check("localStorage" not in mask_js and "sessionStorage" not in mask_js, "mask.js: 브라우저 저장소 미사용")
    check("fetch(" not in mask_js and "XMLHttpRequest" not in mask_js and "sendBeacon" not in mask_js, "mask.js: 파일 전송 API 없음")
    check("inspectImageMetadata" in mask_js and "buildOutputFilename" in mask_js, "mask.js: core.js EXIF 탐지기·파일명 정리 재사용")
    idp_js = (ROOT / "id-photo.js").read_text(encoding="utf-8")
    check("textContent" in idp_js and "createElement" in idp_js, "id-photo.js: createElement + textContent 사용")
    check("eval(" not in idp_js and "new Function" not in idp_js, "id-photo.js: eval/new Function 없음")
    check("localStorage" not in idp_js and "sessionStorage" not in idp_js, "id-photo.js: 브라우저 저장소 미사용")
    check("fetch(" not in idp_js and "XMLHttpRequest" not in idp_js and "sendBeacon" not in idp_js, "id-photo.js: 파일 전송 API 없음")
    check("ID_PHOTO_SPECS" in idp_js or "getIdPhotoSpec" in idp_js, "id-photo.js: core.js 규격 프리셋 재사용")
    check("computeSheetLayout" in idp_js and "inspectImageMetadata" in idp_js, "id-photo.js: core.js 인화 배치·EXIF 재검사 재사용")
    check("textContent" in heic_js and "createElement" in heic_js, "heic.js: createElement + textContent 사용")
    check("eval(" not in heic_js and "new Function" not in heic_js, "heic.js: eval/new Function 없음")
    check("localStorage" not in heic_js and "sessionStorage" not in heic_js, "heic.js: 브라우저 저장소 미사용")
    check("fetch(" not in heic_js and "XMLHttpRequest" not in heic_js and "sendBeacon" not in heic_js, "heic.js: 파일 전송 API 없음")
    check("validateHeicFile" in heic_js and "inspectImageMetadata" in heic_js and "createZipBlob" in heic_js, "heic.js: core.js HEIC 검증·EXIF 재검사·ZIP 재사용")
    core_js = (ROOT / "core.js").read_text(encoding="utf-8")
    check("innerHTML" not in core_js and "fetch(" not in core_js, "core.js: DOM 주입·네트워크 미사용")
    check("CRC_TABLE" in core_js and "createZipBlob" in core_js, "core.js: 자체 ZIP 구현")
    for sym in ["bytesFromKB", "validateTargetKB", "targetLabel", "targetSuffix", "pickTargetMime", "downscaleFactor", "ID_PHOTO_SPECS", "computeSheetLayout", "validateHeicFile", "isHeicFile"]:
        check(sym in core_js, f"core.js: {sym} 포함")
    check("passport" in core_js and "width: 413, height: 531" in core_js and "width: 354, height: 472" in core_js, "core.js: 규격 프리셋 413×531·354×472")
    check("width: 1200" in core_js and "height: 1800" in core_js, "core.js: 4×6 시트 1200×1800")
    app_js = (ROOT / "app.js").read_text(encoding="utf-8")
    check("encodeToTarget" in app_js and "canvasToBlob(canvas, mime, 0.05)" in app_js and "canvasToBlob(canvas, mime, mid)" in app_js, "app.js: 목표 용량 이진 탐색·해상도 단계 축소 구현")
    check("targetAchieved" in app_js and "목표 " in app_js and "달성" in app_js, "app.js: 목표 달성 배지·결과 표시")

    print("== 가독성: 1줄 히어로 · 모바일 교차 링크 칩 · FAQ 더보기 ==")
    idx_cross = re.search(r'<div class="crosslink-grid">(.*?)</div>\s*</nav>', index, re.S)
    check('<h1>이미지 편집기</h1>' in index, "index h1 1줄 간결 제목(이미지 편집기)")
    check(bool(idx_cross) and idx_cross.group(1).count('class="crosslink-banner"') == 6, "index: 교차 링크 칩 6개")
    check(bool(idx_cross) and idx_cross.group(1).count('class="crosslink-short"') == 6 and idx_cross.group(1).count('class="crosslink-desc"') == 6,
          "index: 교차 링크 모바일 칩 + 데스크톱 설명 분리(텍스트 유지)")
    check('class="crosslink-banner crosslink-wide"' not in index, "index: 253px 교차 카드(.crosslink-wide) 제거")
    idp_cross = re.search(r'<div class="crosslink-grid">(.*?)</div>\s*</nav>', idp, re.S)
    check('<h1>증명사진 만들기</h1>' in idp, "id-photo h1 1줄 간결 제목(증명사진 만들기)")
    check(bool(idp_cross) and idp_cross.group(1).count('class="crosslink-banner"') == 6 and idp_cross.group(1).count('class="crosslink-short"') == 6,
          "id-photo: 교차 링크 칩 6개(모바일 2줄)")
    heic_cross = re.search(r'<div class="crosslink-grid">(.*?)</div>\s*</nav>', heic, re.S)
    check('<h1>HEIC → JPG 변환</h1>' in heic, "heic h1 1줄 간결 제목(HEIC → JPG 변환)")
    check(bool(heic_cross) and heic_cross.group(1).count('class="crosslink-banner"') == 6 and heic_cross.group(1).count('class="crosslink-short"') == 6,
          "heic: 교차 링크 칩 6개(모바일 2줄)")
    for nm, txt, total in [("index.html", index, 8), ("mask.html", mask, 10)]:
        sec = re.search(r'<section[^>]+id="faq".*?</section>', txt, re.S)
        sec_txt = sec.group(0) if sec else ""
        fm_idx = sec_txt.find('<details class="faq-more">')
        check(fm_idx != -1 and "질문 더 보기" in sec_txt[fm_idx:fm_idx + 160], f"{nm}: 질문 더보기 details.faq-more 존재")
        before = sec_txt[:fm_idx] if fm_idx != -1 else ""
        check(len(re.findall(r'<details class="faq-item">', before)) == 4, f"{nm}: 바로 보이는 FAQ 4개")
        check(len(re.findall(r'<details class="faq-item">', sec_txt)) == total and len(re.findall(r'<details class="faq-item">', sec_txt[fm_idx:])) == total - 4,
              f"{nm}: FAQ {total}개 전부 DOM 유지(더보기 {total - 4}개)")
    read_css = (ROOT / "styles.css").read_text(encoding="utf-8")
    check('font-size: 0.82rem' in read_css, "보조 글씨 최소 13px(0.82rem) 상향 규칙 존재")
    check('.faq-more' in read_css and '.crosslink-short' in read_css and '.modudot-menu-group' in read_css, "FAQ 더보기·교차 칩·메뉴 그룹 CSS 존재")
    check('height: 44px' in read_css, "모바일 교차 링크 칩 44px 높이 규칙")

    print("== 이미지 편집기 처리 설정 레이아웃 (컴팩트 그리드 · 고급 설정 접기) ==")
    check('class="workspace img-workspace"' in index, "index: 처리 설정 전용 작업 영역(img-workspace)")
    check(index.count('<div class="core-grid">') == 1 and index.count('id="format-group"') == 1 and index.count('id="quality-group"') == 1 and index.count('id="size-group"') == 1,
          "index: 핵심 옵션 3종(출력 포맷·화질·최대 크기)이 core-grid 안에")
    adv_m = re.search(r'<details class="adv-settings">(.*?)</details>', index, re.S)
    check(bool(adv_m) and "<summary>" in adv_m.group(1) and "고급 설정" in adv_m.group(1) and 'id="target-size"' in adv_m.group(1) and 'id="adv-state"' in adv_m.group(1),
          "index: 고급 설정 details 안에 목표 용량 압축·상태 배지")
    check(index.count('name="naver-site-verification"') == 1 and 'content="3fde655ab728be276a52a45a4dd21c16990ecf7c"' in index, "index: naver-site-verification 메타 1회 유지")
    check('property="og:site_name" content="모두닷"' in index, "index: og:site_name 모두닷")
    csp_m = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)"', index)
    csp = csp_m.group(1) if csp_m else ""
    check("https://static.cloudflareinsights.com" in csp.split("script-src")[1].split(";")[0] and "https://cloudflareinsights.com" in csp.split("connect-src")[1].split(";")[0],
          "index: CSP에 Cloudflare Web Analytics 허용 유지(script-src·connect-src)")
    check("$('adv-state')" in (ROOT / "app.js").read_text(encoding="utf-8") and "updateAdvancedState" in (ROOT / "app.js").read_text(encoding="utf-8"),
          "app.js: 고급 설정 목표 용량 상태 배지 갱신")

    print("== 신규 도구 페이지 3종 (crop·watermark·favicon) ==")
    new_tools = {
        "crop.html": {"js": "crop.js", "h1": "이미지 자르기 · 회전", "slot": "crop", "ids": ["crop-canvas", "crop-overlay", "crop-format", "crop-quality", "crop-download-btn", "crop-result-canvas", "crop-file-input", "crop-rotate-left", "crop-rotate-right", "crop-flip-h", "crop-flip-v"]},
        "watermark.html": {"js": "watermark.js", "h1": "이미지 워터마크", "slot": "watermark", "ids": ["wm-canvas", "wm-text", "wm-size", "wm-opacity", "wm-color", "wm-rotate", "wm-position", "wm-tile", "wm-shadow", "wm-format", "wm-quality", "wm-download-btn", "wm-file-input"]},
        "favicon.html": {"js": "favicon.js", "h1": "파비콘 만들기", "slot": "favicon", "ids": ["fav-file-input", "fav-transparent", "fav-bg-color", "fav-padding", "fav-grid", "fav-zip-btn", "fav-code", "fav-copy-btn"]},
    }
    for slug, info in new_tools.items():
        txt = (ROOT / slug).read_text(encoding="utf-8")
        check(f'<link rel="canonical" href="https://imagetool.modudot.com/{slug}">' in txt, f"{slug}: canonical 일치")
        check(f'property="og:url" content="https://imagetool.modudot.com/{slug}"' in txt, f"{slug}: og:url 일치")
        for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:locale"]:
            check(f'property="{prop}"' in txt, f"{slug}: {prop} 메타 존재")
        check('name="twitter:card"' in txt and "| 모두닷</title>" in txt, f"{slug}: twitter:card · title 모두닷")
        check(f"<h1>{info['h1']}</h1>" in txt, f"{slug}: h1 1줄 간결 제목({info['h1']})")
        check("100% 기기 내부 처리 · 서버 전송 없음" in txt and 'class="trust-badge"' in txt, f"{slug}: 상단 기기 내부 처리 배지")
        check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in txt, f"{slug}: AdSense 스크립트 포함")
        nsrcs = re.findall(r'<script[^>]+src="([^"]+)"', txt)
        nallowed = [x for x in nsrcs if x.startswith("https://pagead2.googlesyndication.com/") or x.startswith("./")]
        check(nsrcs == nallowed, f"{slug}: 외부 스크립트는 AdSense뿐 ({nsrcs})")
        check(f"./core.js?v=18" in txt and f"./{info['js']}?v=18" in txt and "./pwa.js?v=18" in txt, f"{slug}: core.js·{info['js']}·pwa.js v18 로드")
        check('href="./styles.css?v=18"' in txt, f"{slug}: styles.css?v=18")
        check(not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="https?://', txt), f"{slug}: 외부 CSS/CDN 링크 없음")
        for el_id in info["ids"]:
            check(f'id="{el_id}"' in txt, f"{slug}: #{el_id} 컨트롤 존재")
        navb = txt.split('crosslink-wrap', 1)[1].split("</nav>", 1)[0] if 'crosslink-wrap' in txt else ""
        check(navb.count('class="crosslink-banner"') == 6 and f'href="./{slug}"' not in navb, f"{slug}: 교차 링크 칩 6개(자기 자신 제외)")
        check(f'<link rel="icon" href="./favicon.svg"' in txt and 'name="referrer" content="strict-origin-when-cross-origin"' in txt, f"{slug}: favicon·referrer")
        check('http-equiv="Content-Security-Policy"' in txt and "object-src 'none'" in txt, f"{slug}: CSP meta")
        check('datetime' not in txt and '"dateModified": "2027-01-02"' in txt, f"{slug}: JSON-LD dateModified 2027-01-02")
    crop_txt = (ROOT / "crop.html").read_text(encoding="utf-8")
    for r in ['data-ratio="free"', 'data-ratio="1:1"', 'data-ratio="4:3"', 'data-ratio="16:9"', 'data-ratio="3:4"']:
        check(r in crop_txt, f"crop: 비율 프리셋 {r}")
    for opt in ['value="png"', 'value="jpg"', 'value="webp"']:
        check(opt in crop_txt, f"crop: 저장 포맷 {opt}")
    wm_txt = (ROOT / "watermark.html").read_text(encoding="utf-8")
    for pos in ["top-left", "top-center", "top-right", "middle-left", "center", "middle-right", "bottom-left", "bottom-center", "bottom-right"]:
        check(f'value="{pos}"' in wm_txt, f"watermark: 위치 옵션 {pos}")
    check('id="wm-tile"' in wm_txt and "바둑판 반복" in wm_txt, "watermark: 바둑판 반복 패턴 옵션")
    fav_txt = (ROOT / "favicon.html").read_text(encoding="utf-8")
    check("16·32·48·180·192·512px" in fav_txt and "favicon.ico" in fav_txt, "favicon: 크기 세트·favicon.ico 안내")
    for nm, txt in [("crop.js", (ROOT / "crop.js").read_text(encoding="utf-8")),
                    ("watermark.js", (ROOT / "watermark.js").read_text(encoding="utf-8")),
                    ("favicon.js", (ROOT / "favicon.js").read_text(encoding="utf-8"))]:
        check("textContent" in txt and "createElement" in txt, f"{nm}: createElement + textContent 사용")
        check("eval(" not in txt and "new Function" not in txt, f"{nm}: eval/new Function 없음")
        check("localStorage" not in txt and "sessionStorage" not in txt, f"{nm}: 브라우저 저장소 미사용")
        check("fetch(" not in txt and "XMLHttpRequest" not in txt and "sendBeacon" not in txt, f"{nm}: 파일 전송 API 없음")
    fav_js = (ROOT / "favicon.js").read_text(encoding="utf-8")
    check("buildIco" in fav_js and "createZipBlob" in fav_js and "favicon.ico" in fav_js, "favicon.js: ICO 멀티 프레임 생성·core.js ZIP 재사용")
    check("favicon-16x16.png" in fav_js and "favicon-32x32.png" in fav_js and "favicon-48x48.png" in fav_js and "apple-touch-icon.png" in fav_js
          and "android-chrome-192x192.png" in fav_js and "android-chrome-512x512.png" in fav_js, "favicon.js: PNG 6종 파일명")
    check("clipboard" in fav_js and "copy" in fav_js, "favicon.js: HTML 코드 복사 기능")
    wm_js = (ROOT / "watermark.js").read_text(encoding="utf-8")
    check("paintWatermark" in wm_js and "wm-tile" in wm_js and "measureText" in wm_js, "watermark.js: 캔버스 텍스트 렌더링·타일 패턴")
    check("inspectImageMetadata" in wm_js and "buildOutputFilename" in wm_js, "watermark.js: EXIF 재검사·파일명 재사용")
    crop_js = (ROOT / "crop.js").read_text(encoding="utf-8")
    check("paintOriented" in crop_js and "rotateImage" in crop_js and "flipImage" in crop_js, "crop.js: 회전·반전 행렬 렌더링")
    check("inspectImageMetadata" in crop_js and "buildOutputFilename" in crop_js, "crop.js: EXIF 재검사·파일명 재사용")
    check("rectFromAnchor" in crop_js and "rectFromTwoPoints" in crop_js, "crop.js: 비율 유지 리사이즈")

    print("== 광고 슬롯 사전 예약 · 최종 검토일 · 캐시 버스팅 ==")
    content_pages = ["index.html", "crop.html", "watermark.html", "mask.html", "id-photo.html", "heic.html", "favicon.html", "guide-exif.html"]
    policy_pages = ["about.html", "privacy.html", "terms.html"]
    for pname in content_pages:
        txt = (ROOT / pname).read_text(encoding="utf-8")
        slots = re.findall(r'<div class="ad-slot" data-ad-slot="([a-z0-9-]+)" aria-hidden="true"></div>', txt)
        stem = pname.replace(".html", "")
        expect_prefix = "index" if stem == "index" else stem
        if pname == "guide-exif.html":
            check(len(slots) >= 2 and all(s.startswith("guide-exif-") for s in slots), f"{pname}: 광고 슬롯 {len(slots)}개 (guide-exif-top/bottom)")
        else:
            check(len(slots) == 3 and set(slots) == {f"{expect_prefix}-top", f"{expect_prefix}-after-result", f"{expect_prefix}-bottom"},
                  f"{pname}: 표준 .ad-slot 3개(top·after-result·bottom) {slots}")
        check(txt.count('<div class="ad-slot"') == len(slots), f"{pname}: .ad-slot 이 모두 빈 사전 예약 컨테이너")
        # after-result 슬롯은 도구 섹션이 끝난 뒤, 가이드 섹션 전에 온다(결과/다운로드 버튼과 분리)
        if f"{expect_prefix}-after-result" in txt:
            ar = txt.index(f'data-ad-slot="{expect_prefix}-after-result"')
            gi = txt.index('id="guide"')
            check(ar < gi and txt.index("</section>", txt.index('id="tool"')) < ar, f"{pname}: after-result 슬롯이 도구 섹션 뒤·가이드 앞")
        check("최종 검토일 2027-01-02" in txt, f"{pname}: 푸터 최종 검토일 2027-01-02")
    for pname in policy_pages:
        txt = (ROOT / pname).read_text(encoding="utf-8")
        check('class="ad-slot"' not in txt and "adsbygoogle.push" not in txt, f"{pname}: 정책 페이지 광고 슬롯 0개")
        check("최종 검토일 2027-01-02" in txt, f"{pname}: 푸터 최종 검토일 2027-01-02")
    for pname in content_pages + policy_pages:
        txt = (ROOT / pname).read_text(encoding="utf-8")
        check("© 2027 모두닷." in txt and "© 2026" not in txt, f"{pname}: © 2027 표기")
        check("?v=15" not in txt and "?v=18" in txt, f"{pname}: ?v=18 캐시 버스팅")
        check(f'href="./crop.html"' in txt and f'href="./watermark.html"' in txt and f'href="./favicon.html"' in txt, f"{pname}: 푸터에 새 도구 3종 링크")
        check('id="nav-more-pages"' in txt and f'href="./crop.html"' in txt.split('id="nav-more-pages"')[1].split("</div>")[0], f"{pname}: 모바일 메뉴 주요 페이지에 새 도구")
    css_ad = (ROOT / "styles.css").read_text(encoding="utf-8")
    check(".ad-slot { margin: 26px 0; }" in css_ad and ".ad-slot:empty { display: none; }" in css_ad, "CSS: .ad-slot 여백 26px · 빈 슬롯 완전 숨김")
    ad_i = css_ad.find(".ad-slot:not(:empty) {")
    ad_block = css_ad[ad_i:ad_i + 700]
    check(ad_i != -1 and "min-height: 90px;" in ad_block and 'content: "광고";' in css_ad, "CSS: 승인 후 광고 삽입 시 min-height 90px · 상단 광고 라벨")
    check("@media print { .ad-slot { display: none !important; } }" in css_ad, "CSS: 인쇄 시 광고 슬롯 숨김")

    print("== 개인정보 문자열 위생 ==")
    leak = []
    for p in sorted(list(ROOT.glob("*.html")) + list(ROOT.glob("*.js")) + list(ROOT.glob("*.css")) + [ROOT / "README.md", ROOT / "robots.txt", ROOT / "sitemap.xml", ROOT / "ads.txt"]):
        if p.is_file() and LEAK_EMAIL_PART in p.read_text(encoding="utf-8", errors="ignore").lower():
            leak.append(p.name)
    check(not leak, f"개인 이메일 문자열 노출 0건 {leak}")

    print("== 결과 공유 (share.js) ==")
    share_js = (ROOT / "share.js").read_text(encoding="utf-8")
    check("navigator.share" in share_js and "navigator.clipboard" in share_js, "share.js: Web Share API + 클립보드 대체")
    check("링크와 요약을 복사했어요" in share_js, "share.js: 데스크톱 복사 토스트 문구")
    check("fetch(" not in share_js and "XMLHttpRequest" not in share_js and "localStorage" not in share_js, "share.js: 네트워크·저장소 미사용")
    check(".value" not in share_js and all(x not in share_js for x in ["fav-code", "crop-format", "wm-text", "wm-text-input", "crop-quality"]),
          "share.js: 입력 값·워터마크 문구 요소 미참조(결과 수치만 사용)")
    for slug, tool in [("crop.html", "crop"), ("watermark.html", "watermark"), ("favicon.html", "favicon")]:
        body = (ROOT / slug).read_text(encoding="utf-8")
        check('data-share-tool="%s"' % tool in body and "</svg> 공유</button>" in body, "%s: 공유 버튼(data-share-tool=%s)" % (slug, tool))
        check('<script src="./share.js?v=18" defer></script>' in body, "%s: share.js?v=18 로드" % slug)
    check("data-crop-saved" in share_js and "data-wm-saved" in share_js and "data-fav-ready" in share_js, "share.js: 결과 준비 상태(데이터셋) 감지")
    css_share = (ROOT / "styles.css").read_text(encoding="utf-8")
    check(".share-toast {" in css_share and ".share-btn[hidden]" in css_share and ".share-row" in css_share, "CSS: 공유 버튼·토스트 스타일")

    print("== 빈 기본값 (샘플 입력값 미리 채움 없음) ==")
    wmh_s = (ROOT / "watermark.html").read_text(encoding="utf-8")
    m = re.search(r'<input[^>]*id="wm-text"[^>]*>', wmh_s)
    check(m is not None and "value=" not in m.group(0) and "placeholder=" in m.group(0), "watermark #wm-text: 기본 빈 칸·placeholder 유지")
    wmjs_s = (ROOT / "watermark.js").read_text(encoding="utf-8")
    check("text: ''" in wmjs_s and "text: '© 2027 모두닷'" not in wmjs_s and "title=" not in m.group(0), "watermark.js: 기본 문구 빈 칸(© 2027 모두닷 미리 채움 없음)")

    print("== PWA (오프라인 캐시 · 개별 앱 설치 UI 없음) ==")
    check(not (ROOT / "manifest.json").exists(), "PWA: 개별 manifest.json 없음")
    check(all((ROOT / f).is_file() for f in ["icon-192.png", "icon-512.png", "icon-maskable-192.png", "icon-maskable-512.png", "apple-touch-icon.png"]), "PWA: 아이콘·파비콘 파일 유지")
    sw_js = (ROOT / "sw.js").read_text(encoding="utf-8") if (ROOT / "sw.js").is_file() else ""
    check("const VERSION = 'v18';" in sw_js, "PWA sw.js: VERSION v18")
    check("'./share.js?v=18'" in sw_js, "PWA sw.js: CORE에 share.js?v=18 포함")
    pwa_core = re.findall(r"'\./[^']*'", sw_js.split("const CORE = [")[1].split("];")[0]) if "const CORE = [" in sw_js else []
    check(len(pwa_core) >= 10 and all(c == "'./'" or (ROOT / c.strip("'").lstrip("./").split("?")[0]).exists() for c in pwa_core),
          f"PWA sw.js: 프리캐시 CORE {len(pwa_core)}개 모두 로컬 파일 존재")
    check("'./guide-exif.html'" in pwa_core, "PWA sw.js: 프리캐시 CORE에 guide-exif.html 포함")
    for precache in ["'./id-photo.html'", "'./heic.html'", "'./id-photo.js?v=18'", "'./heic.js?v=18'",
                     "'./crop.html'", "'./watermark.html'", "'./favicon.html'",
                     "'./crop.js?v=18'", "'./watermark.js?v=18'", "'./favicon.js?v=18'"]:
        check(precache in pwa_core, f"PWA sw.js: 프리캐시 CORE에 {precache.strip(chr(39))} 포함")
    check(all("heic2any" not in c and "vendor" not in c for c in pwa_core), "PWA sw.js: 대형 HEIC 디코더(vendor/heic2any.min.js) 프리캐시 제외")
    check("./manifest.json" not in sw_js and "manifest.json" not in sw_js.split("const CORE = [")[1].split("];")[0],
          "PWA sw.js: 프리캐시에 manifest.json 없음")
    check("skipWaiting" in sw_js and "clients.claim" in sw_js and "caches.delete" in sw_js,
          "PWA sw.js: skipWaiting·clients.claim·옛 캐시 삭제")
    pwa_js = (ROOT / "pwa.js").read_text(encoding="utf-8") if (ROOT / "pwa.js").is_file() else ""
    check("serviceWorker.register" in pwa_js and "sw.js" in pwa_js and "innerHTML" not in pwa_js,
          "PWA pwa.js: 서비스 워커 등록 (?v= 포함)·innerHTML 미사용")
    check(not any(t in pwa_js for t in ["beforeinstallprompt", "pwaInstallBtn", "pwaInstallTip", "appinstalled", "pwa-install-bar"]),
          "PWA pwa.js: 옛 헤더 설치 버튼 코드 없음 (설치 안내는 https://modudot.com/install 페이지 담당)")
    for pname in ['index.html', 'crop.html', 'watermark.html', 'mask.html', 'id-photo.html', 'heic.html', 'favicon.html', 'guide-exif.html', 'about.html', 'privacy.html', 'terms.html']:
        body = (ROOT / pname).read_text(encoding="utf-8")
        check(not ('rel="manifest"' in body or 'apple-mobile-web-app' in body or 'pwaInstallBar' in body
                   or 'pwa-install-bar' in body),
              f"PWA {pname}: 개별 manifest·설치 바 없음")
        check('<link rel="apple-touch-icon" href="./apple-touch-icon.png">' in body
              and '<script src="./pwa.js?v=18" defer></script>' in body,
              f"PWA {pname}: apple 아이콘·pwa.js?v=18 연결 유지")
        check('class="pwa-install-btn" href="https://modudot.com/install"' in body and 'pwaInstallTip' not in body and 'pwaInstallBtn' not in body,
              f"PWA {pname}: 헤더 [↓ 설치] https://modudot.com/install 고정 링크")

    # 헤더 CSS — 모두닷 홈·계산기와 같은 토큰
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    hi = css.index(".site-header {")
    hj = css.index("/* ---------------- 히어로 ---------------- */", hi)
    header_css = css[hi:hj]
    for need in ["background: rgba(11, 37, 69, 0.92);", "backdrop-filter: saturate(140%) blur(14px);",
                 "border-bottom: 1px solid rgba(255, 255, 255, 0.10);", "min-height: 60px;", "min-height: 54px;",
                 "background: rgba(255, 255, 255, 0.10);", "border: 1px solid rgba(255, 255, 255, 0.22);",
                 "border-radius: 999px;", ".nav-tools > summary", ".nav-more-toggle", ".pwa-install-btn"]:
        check(need in header_css, "CSS 헤더: %s" % need)
    for gone in ["modudot-bar", "modudot-toggle", "modudot-brand", ".pwa-install-tip", ".pwa-install-btn[hidden]"]:
        check(gone not in css, "CSS: 옛 헤더 '%s' 잔존 없음" % gone)
    check("text-decoration: none;" in header_css and '.pwa-install-btn[aria-current="page"]' in header_css,
          "CSS: [↓ 설치] 고정 링크 스타일(hover·aria-current)")
    check(".hero {\n  background: #0b2545;" in css, "CSS: 히어로 단색 #0b2545")
    check(".ico {" in css and ".trust-badge .ico" in css, "CSS: 단색 라인 SVG 아이콘 규칙")

    print(f"\n결과: {checks - len(errors)}/{checks} 통과")
    if errors:
        for e in errors:
            print(" -", e)
        sys.exit(1)


if __name__ == "__main__":
    main()
