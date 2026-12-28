#!/usr/bin/env bash
# 앱과 같은 바코드 엔진(zxing-cpp 3.1.1, C++)으로 시험 프로그램을 빌드해요. 필요: python3 -m pip, cmake, ninja, g++.
# 사용: bash inventory/scripts/build-zxing-harness.sh <작업 폴더>   → <작업 폴더>/b/harness
# 그림은 흑백 PGM으로: python3 -c "from PIL import Image; Image.open('frame.jpg').convert('L').save('frame.pgm')"
# 사장님 라벨 사진·화면에는 실제 IMEI·일련번호가 있으니 저장소에 넣지 마세요(공개 저장소).
set -euo pipefail
work="${1:?작업 폴더를 주세요}"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$work/src"
python3 -m pip download --no-deps --no-binary :all: zxing-cpp==3.1.1 -d "$work" -q
tar -xzf "$work"/zxing_cpp-3.1.1.tar.gz -C "$work/src"
cmake -S "$here/zxing-harness" -B "$work/b" -G Ninja -DCMAKE_BUILD_TYPE=Release -DZXING_SRC="$work/src/zxing_cpp-3.1.1" > "$work/cmake.log"
ninja -C "$work/b" harness > "$work/build.log"
echo "빌드 완료: $work/b/harness"
