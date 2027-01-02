# 🖼️ 이미지 툴 (image-tool)

`https://imagetool.modudot.com/` — 사진을 서버로 보내지 않고 **브라우저 안에서만** 압축·크기 조절·포맷 변환·EXIF/GPS 위치정보 제거, **개인정보 마스킹·모자이크**(`mask.html`), **증명사진 규격·4×6 인화 시트**(`id-photo.html`), **아이폰 HEIC → JPG·PNG·WebP 변환**(`heic.html`), **이미지 자르기·회전·반전**(`crop.html`), **이미지 워터마크**(`watermark.html`), **파비콘 생성기**(`favicon.html`)를 처리하는 무료 정적 웹앱입니다. 빌드 도구·프레임워크·외부 CDN 라이브러리 없이 HTML/CSS/바닐라 JS로 동작하며, GitHub Pages에 그대로 배포할 수 있습니다. (유일한 서드파티 라이브러리인 HEIC 디코더 heic2any만 `vendor/`에 로컬 번들·지연 로딩합니다.)

- 배포 주소: <https://imagetool.modudot.com/> · <https://imagetool.modudot.com/crop.html> · <https://imagetool.modudot.com/watermark.html> · <https://imagetool.modudot.com/mask.html> · <https://imagetool.modudot.com/id-photo.html> · <https://imagetool.modudot.com/heic.html> · <https://imagetool.modudot.com/favicon.html>
- 저장소: <https://github.com/kmu0201/image-tool>
- 기준일: 2027-01-02

## 주요 기능

| 기능 | 내용 |
| --- | --- |
| 이미지 압축 · 리사이즈 | 화질 10~100%(기본 82%), 긴 변 기준 최대 크기(원본 · 1920 · 1280 · 800 · 직접 입력 16~10,000px), 비율 유지, 처리 전후 용량·해상도·절감률 실시간 표시 |
| 목표 용량 압축 | 처리 설정의 **`고급 설정` 접이식(`details.adv-settings`)** 안에 있고, 적용 중이면 접힌 상태에서도 요약에 `목표 100KB 이하 적용 중` 배지 표시. `100KB` · `200KB` · `500KB` · `1MB` 프리셋 + 직접 입력 KB(1~20,480). JPG·WebP 화질을 이진 탐색(5~95%, 7회)으로 찾고 그래도 넘으면 해상도를 단계적으로 축소(최소 24px)해 목표 이하를 보장, 실제 바이트 수·달성 배지·화질·단계 표시, 목표 초과 시 미달성 경고. 선택 시 출력 포맷을 JPG·WebP로 제한하고 화질 슬라이더는 자동으로 전환 |
| 포맷 변환 | 원본 유지 · JPG · PNG · WebP, 투명 PNG→JPG 배경색 선택(기본 `#ffffff`), WebP 미지원 브라우저 안내 후 PNG/JPG 폴백 |
| EXIF · GPS 확인 및 제거 | 순수 JS JPEG APP1/EXIF 파서(제조사·모델·촬영 일시·Orientation·GPS 도분초→십진수), PNG `tEXt`/`iTXt`/`zTXt`/`eXIf` 청크, WebP `EXIF`/`XMP ` 청크 탐지, Canvas 재인코딩 후 결과 파일 재검사 |
| 빠른 프리셋(원클릭) | 처리 설정 맨 위 가로 칩 3개 — `위치정보·EXIF만 제거`(100%·원본), `웹 업로드용 압축`(JPG 80%·1920px), `WebP 변환`(82%·원본) |
| 여러 장 일괄 처리 | 드래그 앤 드롭·파일 선택·붙여넣기, 이미지 MIME/확장자 검증, 장당 50MB 제한, 개별 다운로드, 자체 구현 무압축(STORE) ZIP 일괄 다운로드 |
| 신뢰 · SEO | 상단 `🔒 100% 기기 내부 처리 · 서버 전송 없음` 배지, 사용 가이드·FAQ(2,700자 이상), `FAQPage` JSON-LD, canonical·OG·sitemap·robots·ads.txt |
| 처리 설정 레이아웃 · 모니터 대응 | index 처리 설정은 전체 너비 카드 안 **빠른 프리셋 칩 3개 한 줄 + 핵심 옵션(출력 포맷·화질·최대 크기) 3열 그리드**(≥960px, 681~959px 2열, ≤560px 1열)이고 목표 용량만 `고급 설정` 접이식에 넣어 데스크톱 패널 높이를 960px → 328px로 줄였습니다. 상단 히어로·교차 링크·드롭존을 데스크톱에서 가로 한 줄로 압축해 1280×800·1366×768·1440×900·1920×1080·2560×1440·3840×2160·768×1024 첫 화면에 드롭존과 처리 설정이 모두 들어옵니다. 컨테이너 `--max: clamp(1040px, 90vw, 1360px)`(≥2400px 1440px), 글자 크기 1800px↑ 17px·2800px↑ 18px |
| 가독성 · 메뉴 | 모든 도구 페이지가 같은 **3그룹 7개 `모두닷 서비스` 드롭다운**(💰 생활·금융 / 📁 문서·이미지 / 💼 비즈니스, 딥 네이비 `#0b2545` 버튼)을 쓰고, 모바일 390px 첫 화면(≤650px)에 드롭존이 들어오도록 1줄 히어로·1줄 44px 교차 링크 칩을 적용했습니다(본문 글씨 최소 13px). FAQ 8~10개 페이지는 첫 4개 + `질문 더 보기` 접힘(내용·DOM 유지) |
| 개인정보 마스킹 (`mask.html`) | 신분증·통장사본·계약서·번호판 사진에 드래그·터치로 사각형 영역 그리기, 모자이크(블록 크기)·블러(강도)·단색 채우기(검정·흰색·회색·직접 색상), 실행 취소(Ctrl+Z)·전체 지우기·클릭 선택·개별 영역 삭제·Delete 키, JPG/PNG/WebP 저장과 화질 조절, 저장 시 EXIF·GPS·XMP·IPTC 자동 제거 및 결과 재검사, 신분증은 단색 채우기 권장 안내(모자이크 복원 위험), FAQ 10개(가이드+FAQ 3,100자 이상) |
| 증명사진 규격 (`id-photo.html`) | 규격 프리셋 여권(3.5×4.5cm, 413×531px)·반명함(3×4cm, 354×472px)·운전면허·주민등록증·이력서, 캔버스 드래그·확대(100~400%)·회전(-180~180°)·휠·방향키로 얼굴 위치 맞추기, 얼굴 타원·눈선·어깨선 가이드라인(저장 시 미포함), JPG·PNG 단일 저장(EXIF·GPS 제거 재검사), 4×6인치(10×15cm, 300dpi 1200×1800px) 인화 시트 자동 배치(413×531→2×3 6장, 354×472→3×3 9장)와 자르기 가이드선 옵션, 정부 제출용 공식 규격 확인 안내·개인정보 안내, FAQ 5개 |
| 아이폰 HEIC 변환 (`heic.html`) | HEIC·HEIF 여러 장 일괄 선택(장당 50MB), JPG·PNG·WebP 변환과 화질 조절(기본 82%), 개별·ZIP 일괄 다운로드, Canvas 재인코딩으로 EXIF·GPS 제거 후 재검사, `vendor/heic2any.min.js`(1.35MB, MIT/LGPL-3.0 고지)를 **첫 HEIC 선택 시에만 지연 로딩**(외부 CDN 없음·`sw.js` 프리캐시 제외), FAQ 5개 |
| 이미지 자르기·회전 (`crop.html`) | 자유·1:1·4:3·16:9·3:4 비율 프리셋(가운데 최대 정비율), 드래그로 자르기 영역 그리기 · 영역 안 끌기 이동 · 모서리 손잡이 리사이즈(비율 잠금 유지), 방향키 미세 조정, 왼쪽/오른쪽 90° 회전(자르기 영역도 함께 회전), 좌우·상하 반전, 처음 상태로, PNG·JPG·WebP 저장과 화질 조절, 저장 시 EXIF·GPS 제거 재검사, FAQ 8개(가이드+FAQ 2,400자 이상) |
| 이미지 워터마크 (`watermark.html`) | 한글·영문 문구(최대 60자), 글자 크기(사진 너비 2~24%, px 표시), 투명도 5~100%, 색상(흰색·검정·회색·직접 선택), 회전 -90~90°, 위치 9곳, 바둑판 반복(타일) 패턴, 가독성 그림자 자동 색상, 원본 유지·PNG·JPG·WebP 저장과 화질 조절, 저장 시 EXIF·GPS 제거 재검사, FAQ 8개(가이드+FAQ 2,300자 이상) |
| 파비콘 생성기 (`favicon.html`) | 이미지 한 장으로 16·32·48·180·192·512px PNG 6종 + 16·32·48px PNG 임베드 멀티 프레임 `favicon.ico`, 투명 배경/배경색/여백(0~20%), 정사각형 contain 배치, 개별 다운로드 · 전체 ZIP(7개 파일), head용 `<link>` HTML 복붙 코드와 원클릭 복사, 512px 미만·비정사각형 안내 배지, FAQ 8개(가이드+FAQ 2,600자 이상) |
| 광고 슬롯 사전 예약 | 정책 3종(`about`·`privacy`·`terms`) 제외 전 콘텐츠 페이지에 표준 `.ad-slot` 3개(top·after-result·bottom, `guide-exif`는 2개). `:empty{display:none}`으로 승인 전 빈 칸 0, 승인 후 광고 삽입 시 `min-height:90px`·상단 `광고` 라벨·26px 여백(≥24px), 인쇄 시 숨김. 비YMYL 푸터에 `최종 검토일 2027-01-02`·`© 2027` 통일 |

## 구성

```
index.html            메인 도구(압축·목표 용량·변환·EXIF 제거) + 사용 가이드 + FAQ(FAQPage JSON-LD)
mask.html             개인정보 마스킹·모자이크기 + 사용 가이드 + FAQ(FAQPage JSON-LD), index.html과 양방향 배너 링크
id-photo.html         증명사진 규격 맞추기 + 4×6 인화 시트 + 사용 가이드 + FAQ(FAQPage JSON-LD)
heic.html             아이폰 HEIC → JPG·PNG·WebP 일괄 변환기 + 사용 가이드 + FAQ(FAQPage JSON-LD)
crop.html             이미지 자르기·회전·반전 (비율 프리셋·90° 회전·좌우/상하 반전) + 사용 가이드 + FAQ
watermark.html        이미지 워터마크 (한글·영문 텍스트·투명도·회전·위치 9곳·바둑판 패턴) + 사용 가이드 + FAQ
favicon.html          파비콘 생성기 (16~512px PNG 세트·favicon.ico·HTML 코드·ZIP) + 사용 가이드 + FAQ
about.html            사이트 소개
privacy.html          개인정보 처리방침 (사진 미전송·AdSense 쿠키 안내)
terms.html            이용약관 및 면책 고지
404.html              GitHub Pages 404
styles.css            공통 스타일 (화이트 + 네이비 + 에메랄드, 320px~3840px 반응형 · 모니터 크기별 컴팩트 레이아웃)
core.js               순수 함수 코어 (EXIF/PNG/WebP 파서, 파일명 정리, 크기 계산, 목표 용량 도우미, 증명사진 규격·시트 배치, HEIC 검증, CRC32·ZIP STORE) — 모든 도구가 공유
app.js                압축·변환기 화면 동작 (Canvas 처리, 목표 용량 이진 탐색·해상도 축소, 목록·검증 표시, 다운로드)
mask.js               마스킹 에디터 화면 동작 (캔버스 드래그·터치 영역, 모자이크·블러·단색 렌더링, 실행 취소, 저장·재검증)
id-photo.js           증명사진 에디터 화면 동작 (규격 프리셋, 캔버스 드래그·확대·회전, 가이드라인, 증명사진·4×6 시트 저장·재검증)
heic.js               HEIC 변환기 화면 동작 (HEIC 검증, heic2any 지연 로딩, Canvas 변환, 목록·ZIP 다운로드)
crop.js               자르기·회전 화면 동작 (방향 행렬 렌더링, 비율 잠금 리사이즈, 회전·반전, 저장·재검증)
watermark.js          워터마크 화면 동작 (캔버스 텍스트 렌더링, 9곳 위치, 바둑판 타일 패턴, 저장·재검증)
favicon.js            파비콘 화면 동작 (512px 마스터 → 크기별 PNG, 멀티 프레임 ICO 조립, ZIP·HTML 코드·복사)
vendor/               heic2any.min.js(1,351,840 bytes)와 MIT·LGPL-3.0 라이선스 고지·README — sw.js 프리캐시 제외
favicon.svg
sw.js / pwa.js    오프라인 캐시 서비스 워커(v18, 네트워크 우선 · 대형 디코더 제외)·등록 스크립트 (앱 설치는 모두닷 통합 앱)
icon-192.png · icon-512.png · icon-maskable-*.png · apple-touch-icon.png    홈 화면 앱 아이콘
CNAME robots.txt sitemap.xml ads.txt _config.yml   (Jekyll exclude: tests·README.md·*.py·vendor/README.txt 배포 제외)
tests/
  make-test-images.py   Pillow(+선택 pillow-heif)로 GPS EXIF JPEG·PNG·HEIC 픽스처 생성
  check-site.py         메타·SEO·FAQ JSON-LD 일치·가독성·3그룹 메뉴·보안 위생·광고 슬롯·최종 검토일 정적 검사 (692항목)
  browser-check.py      Playwright Chromium 실제 업로드·목표 용량 압축·변환·다운로드·ZIP·마스킹·증명사진·HEIC·모바일 검사 (417항목)
  browser-check-tools.py 신규 도구 3종(자르기·회전 픽셀 검증, 워터마크 위치·타일 픽셀 검증, 파비콘 PNG·ICO·ZIP·HTML 코드)과 전 콘텐츠 페이지 광고 슬롯 사전 예약 검사 (244항목)
```

## 보안 위생

- 사용자 입력·파일명·EXIF 문자열을 `innerHTML`에 넣지 않고 `createElement` + `textContent`로만 표시합니다.
- 다운로드 파일명은 경로 구분자·제어문자·양방향 제어문자·`<>:"\|?*`를 제거하고 길이를 120자로 제한합니다.
- 결과 ZIP의 파일명은 경로 순회를 제거하고 중복 이름을 자동 구분합니다.
- `app.js`·`crop.js`·`watermark.js`·`mask.js`·`id-photo.js`·`heic.js`·`favicon.js`는 `localStorage`/`sessionStorage`/`fetch`/`XMLHttpRequest`/`sendBeacon`을 사용하지 않습니다. 사진 파일과 메타데이터·가린 영역·증명사진은 기기 밖으로 나가지 않습니다.
- 마스킹 결과 파일명도 `core.js`의 sanitizer를 거쳐 `-masked.jpg`처럼 저장하며, 화면 표시는 모두 `createElement` + `textContent`로만 합니다. 증명사진·HEIC 변환 결과 파일명도 같은 sanitizer를 거칩니다.
- `heic.js`는 `./vendor/heic2any.min.js`를 첫 HEIC 선택 시 동적 `<script>`로 한 번만 불러오며(외부 CDN 없음), `sw.js`의 프리캐시(CORE)에서 제외했습니다. 디코더 파일 원본은 수정하지 않았고 MIT·LGPL-3.0 고지와 SHA-256을 `vendor/README.txt`에 기록했습니다.
- `target="_blank"` 외부 링크에는 모두 `rel="noopener noreferrer"`를 붙였습니다.
- 페이지의 외부 스크립트는 Google AdSense 하나뿐이며, 압축·변환·EXIF 파서·ZIP 생성·증명사진 편집은 외부 라이브러리 없이 직접 구현했습니다. HEIC 디코더만 예외로 로컬 벤더 번들을 지연 로딩합니다.

## 검증 실행

```bash
# 픽스처 생성 (Pillow 필요, HEIC 픽스처는 pillow-heif가 있으면 함께 생성)
python3 tests/make-test-images.py

# 정적 검사
python3 tests/check-site.py

# 로컬 서버 + Playwright 브라우저 검사
python3 -m http.server 8777 --bind 127.0.0.1 --directory . &
PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright python3 tests/browser-check.py
```

## 배포

`main` 브랜치에 푸시하면 GitHub Pages가 `https://imagetool.modudot.com/`로 배포합니다. `_config.yml`(Jekyll `exclude`)이 `tests/`·`README.md`·`*.py`·`vendor/README.txt`를 배포 산출물에서 제외하므로 개발 파일은 라이브로 서빙되지 않습니다(`.nojekyll`을 두면 전체가 그대로 공개되므로 두지 않습니다). `CNAME`·`sitemap.xml`·`robots.txt`·`canonical`·`og:url`의 주소를 바꿀 때는 함께 수정하세요. 새 페이지(`mask.html`·`id-photo.html`·`heic.html`)를 추가할 때는 `sitemap.xml`·`sw.js` CORE·`tests/check-site.py`의 필수 파일 목록과 페이지 간 배너 링크(`crosslink-banner`), 푸터 링크도 같이 갱신합니다.
