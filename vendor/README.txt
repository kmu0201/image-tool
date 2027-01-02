vendor/ — 로컬 번들 서드파티 라이브러리 (외부 CDN·서버 전송 없음)
====================================================================

heic2any.min.js
  - 패키지: heic2any 0.0.4 (npm)
  - 출처: https://github.com/alexcorvi/heic2any  /  https://registry.npmjs.org/heic2any/-/heic2any-0.0.4.tgz
  - 라이선스: MIT (heic2any 래퍼) — vendor/heic2any.MIT-LICENSE.txt
  - 크기: 1,351,840 bytes (약 1.29MB), gzip 약 338KB
  - SHA-256: 0963cfa50e9e1e7e6af929a40a81e3e898a673f1270eafa6917dd137e4968164
  - 내용: HEIC/HEIF 디코더 libheif(https://github.com/strukturag/libheif, LGPL-3.0)를
    자바스크립트로 컴파일한 코드가 함께 번들되어 있음 — vendor/LGPL-3.0.txt
  - heic.html에서만 사용하며, HEIC 파일을 처음 선택했을 때 지연 로딩합니다.
    sw.js 프리캐시(CORE)에는 넣지 않습니다. (첫 사용 뒤에는 서비스 워커 런타임 캐시에 저장)

파일 내용은 패키지 원본 dist/heic2any.min.js 그대로이며 수정하지 않았습니다.
