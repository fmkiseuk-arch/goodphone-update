#!/usr/bin/env python3
"""라벨 사진을 줄여서(=찍는 화면의 영상 해상도 흉내) 바코드가 몇 픽셀 폭일 때까지 읽히는지 봐요.

사용: python -I barcode-density.py 사진.jpg <찾을 바코드 값> <사진 속 그 바코드 폭(px)>
2026-12-02 결과: 아이폰 일련번호 바코드는 선명하면 약 280px, 조금 흐리면 약 330px 폭이 있어야 읽혀요.
사진은 저장소에 넣지 마세요(실제 IMEI·일련번호)."""
import sys, zxingcpp
from PIL import Image, ImageOps, ImageFilter
FORMATS = [zxingcpp.BarcodeFormat.Code128, zxingcpp.BarcodeFormat.EAN13, zxingcpp.BarcodeFormat.DataMatrix, zxingcpp.BarcodeFormat.QRCode]
img = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("L")
target = sys.argv[2]            # 찾을 바코드 값(일련번호 바코드)
base_w = float(sys.argv[3])     # 원본 사진에서 그 바코드의 폭(픽셀)
for blur in (0, 1.0):
    row = []
    for bw in (330, 280, 240, 200, 170, 140, 120, 100):
        s = bw / base_w
        im = img.resize((max(1, int(img.width * s)), max(1, int(img.height * s))), Image.LANCZOS)
        if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
        found = {r.text for r in zxingcpp.read_barcodes(im, formats=FORMATS, try_rotate=True, try_downscale=True, try_invert=True)}
        row.append(f"{bw}px:{'O' if target in found else '-'}({len(found)})")
    print(f"흐림 {blur}: " + "  ".join(row))
