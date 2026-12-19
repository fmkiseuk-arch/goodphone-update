#!/usr/bin/env python3
"""라벨 사진 → 앱과 같은 엔진(zxing-cpp 3.1.1)·같은 옵션으로 읽어서, 앱 보고서와 같은 모양의 reads JSON을 출력해요.

사용:
  python3 -m venv /tmp/zx && /tmp/zx/bin/pip install "zxing-cpp==3.1.1" pillow
  /tmp/zx/bin/python -I inventory/scripts/read-label-photo.py 사진.jpg > reads.json
  (cd inventory && cargo run -p goodphone-core --example analyze_json -- ../reads.json)

사진에는 실제 IMEI·일련번호가 있으니 저장소에 넣지 마세요(공개 저장소).
"""
import json
import sys

import zxingcpp
from PIL import Image, ImageOps

# 앱(ScanJson.FORMATS)과 같은 형식, 같은 이름
NAMES = {"Code128": "CODE_128", "Code39": "CODE_39", "EAN13": "EAN_13", "UPCA": "UPC_A",
         "DataMatrix": "DATA_MATRIX", "QRCode": "QR_CODE"}
FORMATS = [zxingcpp.BarcodeFormat.Code128, zxingcpp.BarcodeFormat.Code39, zxingcpp.BarcodeFormat.EAN13,
           zxingcpp.BarcodeFormat.UPCA, zxingcpp.BarcodeFormat.DataMatrix, zxingcpp.BarcodeFormat.QRCode]


def main() -> None:
    img = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("L")
    reads = []
    # 앱의 한 장 찍기와 같아요: 돌아간 라벨, 검은 바탕 흰 바코드, 줄인 크기까지 찾기
    for r in zxingcpp.read_barcodes(img, formats=FORMATS, try_rotate=True, try_downscale=True, try_invert=True):
        p = r.position
        xs = [p.top_left.x, p.top_right.x, p.bottom_right.x, p.bottom_left.x]
        ys = [p.top_left.y, p.top_right.y, p.bottom_right.y, p.bottom_left.y]
        reads.append({"raw": r.text, "format": NAMES.get(r.format.name, r.format.name),
                      "bbox": [min(xs), min(ys), max(xs), max(ys)]})
    json.dump(reads, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
