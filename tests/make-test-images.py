#!/usr/bin/env python3
"""테스트용 이미지 파일 생성 (Pillow 필요).

  python3 tests/make-test-images.py [출력 디렉터리]

만드는 파일
  gps-photo.jpg         1600×1200 JPEG, 카메라·촬영일·GPS(서울시청 37.5665, 126.9780) EXIF 포함
  transparent-banner.png 800×600 투명 PNG, tEXt·iTXt(XMP)·eXIf(GPS) 청크 포함
  clean-photo.jpg       800×600 EXIF 없는 JPEG
  sample.heic           1600×1200 HEIC (pillow-heif 필요, GPS EXIF 포함)
  portrait.heic         800×600 HEIC (pillow-heif 필요)
  not-image.txt         이미지가 아닌 텍스트
"""
import io
import pathlib
import random
import sys

from PIL import Image, ImageDraw, ImageFilter, PngImagePlugin, TiffImagePlugin


def make_scene_image(size=(1600, 1200)):
    """사진처럼 부드러운 하늘·건물 풍경 (JPEG 압축률이 의미 있게 나오도록)."""
    w, h = size
    img = Image.new("RGB", size)
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        if t < 0.62:
            u = t / 0.62
            r, g, b = int(35 + 180 * u), int(100 + 100 * u), int(190 - 70 * u)
        else:
            u = (t - 0.62) / 0.38
            r, g, b = int(215 - 110 * u), int(200 - 120 * u), int(120 - 50 * u)
        for x in range(w):
            px[x, y] = (r, g, b)
    d = ImageDraw.Draw(img)
    d.ellipse([w * 0.68, h * 0.18, w * 0.82, h * 0.38], fill=(255, 225, 140))
    d.polygon([(0, h * 0.64), (w * 0.18, h * 0.42), (w * 0.33, h * 0.60), (w * 0.48, h * 0.38), (w * 0.68, h * 0.62), (w * 0.84, h * 0.45), (w, h * 0.64), (w, h), (0, h)], fill=(64, 92, 120))
    d.polygon([(0, h * 0.74), (w * 0.22, h * 0.56), (w * 0.42, h * 0.72), (w * 0.60, h * 0.55), (w * 0.78, h * 0.72), (w, h * 0.60), (w, h), (0, h)], fill=(46, 72, 88))
    rng = random.Random(7)
    for i in range(14):
        bx = i * (w // 14) + rng.randint(0, 30)
        bw = rng.randint(40, 90)
        bh = rng.randint(70, 210)
        by = h - 70 - bh
        col = (rng.randint(40, 90), rng.randint(50, 100), rng.randint(60, 110))
        d.rectangle([bx, by, bx + bw, h - 70], fill=col)
        for wy in range(by + 10, h - 90, 20):
            for wx in range(bx + 8, bx + bw - 8, 18):
                if rng.random() < 0.55:
                    d.rectangle([wx, wy, wx + 8, wy + 10], fill=(255, 214, 120))
    d.rectangle([0, h - 70, w, h], fill=(65, 68, 74))
    for x in range(20, w, 100):
        d.rectangle([x, h - 40, x + 50, h - 33], fill=(235, 230, 210))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    try:
        import numpy as np
        arr = np.array(img).astype(np.int16)
        noise = np.random.default_rng(123).normal(0, 2.4, arr.shape)
        img = Image.fromarray(np.clip(arr + noise, 0, 255).astype(np.uint8), "RGB")
    except Exception:
        pass
    return img


def make_pattern_jpeg(size=(1600, 1200), quality=92, exif=None):
    img = make_scene_image(size)
    buf = io.BytesIO()
    kwargs = {"format": "JPEG", "quality": quality}
    if exif is not None:
        kwargs["exif"] = exif
    img.save(buf, **kwargs)
    return buf.getvalue()


def make_gps_exif():
    exif = Image.Exif()
    exif[0x010F] = "ModuCam"
    exif[0x0110] = "ModuCam X100"
    exif[0x0112] = 1
    exif[0x0132] = "2026:12:26 09:30:00"
    R = TiffImagePlugin.IFDRational
    exif[0x8769] = {
        0x9003: "2026:12:26 09:30:00",
        0x829A: R(1, 125),
        0x829D: R(28, 10),
        0x8827: 200,
        0x920A: R(35, 1),
    }
    exif[0x8825] = {
        0x0001: "N",
        0x0002: (R(37, 1), R(33, 1), R(594, 10)),
        0x0003: "E",
        0x0004: (R(126, 1), R(58, 1), R(408, 10)),
        0x0005: 0,
        0x0006: R(425, 10),
    }
    return exif.tobytes()


def make_transparent_png_with_metadata():
    img = Image.new("RGBA", (800, 600), (0, 0, 0, 0))
    px = img.load()
    for y in range(600):
        for x in range(800):
            if (x - 400) ** 2 + (y - 300) ** 2 < 220 ** 2:
                px[x, y] = (14, 159, 110, 220)
    info = PngImagePlugin.PngInfo()
    info.add_text("Author", "ModuCam User")
    info.add_text("Comment", "GPS test")
    info.add_itxt("XML:com.adobe.xmp", '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF/></x:xmpmeta>')
    R = TiffImagePlugin.IFDRational
    exif = Image.Exif()
    exif[0x010F] = "ModuCam"
    exif[0x0110] = "PNG Cam"
    exif[0x8825] = {
        1: "N",
        2: (R(37, 1), R(33, 1), R(594, 10)),
        3: "E",
        4: (R(126, 1), R(58, 1), R(408, 10)),
    }
    buf = io.BytesIO()
    img.save(buf, format="PNG", pnginfo=info, exif=exif.tobytes())
    return buf.getvalue()


def make_heic_fixtures(out):
    """HEIC 픽스처 — pillow-heif가 설치되어 있을 때만 생성한다."""
    try:
        from pillow_heif import register_heif_opener
    except Exception:
        print("pillow-heif 미설치: HEIC 픽스처(sample.heic, portrait.heic)는 건너뜀")
        return
    register_heif_opener()
    img = make_scene_image((1600, 1200))
    img.save(out / "sample.heic", format="HEIF", quality=85, exif=make_gps_exif())
    small = make_scene_image((800, 600))
    small.save(out / "portrait.heic", format="HEIF", quality=85)


def main():
    out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else (pathlib.Path(__file__).parent / "fixtures"))
    out.mkdir(parents=True, exist_ok=True)
    (out / "gps-photo.jpg").write_bytes(make_pattern_jpeg(exif=make_gps_exif()))
    (out / "transparent-banner.png").write_bytes(make_transparent_png_with_metadata())
    (out / "clean-photo.jpg").write_bytes(make_pattern_jpeg(size=(800, 600), quality=88))
    (out / "not-image.txt").write_text("not an image\n", encoding="utf-8")
    make_heic_fixtures(out)
    for f in sorted(out.iterdir()):
        print(f, f.stat().st_size)


if __name__ == "__main__":
    main()
