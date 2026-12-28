#!/usr/bin/env bash
# 굳폰 재고 시험 앱(APK)을 만들어요. 테스트가 모두 통과해야 빌드해요.
# 결과: inventory/dist/goodphone-scan-test-<버전>.apk (시험용 키로 서명, 저장소에 올리지 않아요)
# 꼭 넣어요: GOODPHONE_INV_URL=https://inv.<도메인> — 앱이 붙는 재고 서버 주소(빌드에 박혀요). 사장님 도메인은 저장소에 적지 않아서 빌드할 때만 넣어요.
#   --split: 폰 종류별로 나눠요 → goodphone-scan-test-<버전>-64bit.apk(대부분의 갤럭시), -32bit.apk(아주 오래된 폰)
#            구글 드라이브로 보낼 때처럼 파일 하나가 작아야 할 때 써요.
#   --arm64: 64비트 앱 하나만 만들어요 → goodphone-scan-test-<버전>-64bit.apk (0.0.14: 구형폰 32비트 앱은 사장님이 요청하실 때)
set -euo pipefail

MODE=universal
case "${1:-}" in
  --split) MODE=split ;;
  --arm64) MODE=arm64 ;;
  "") ;;
  *) echo "모르는 옵션: $1 (--split 또는 --arm64)" >&2; exit 2 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_HOME:-$HOME/android-sdk}"
export ANDROID_HOME="$SDK"
export NDK_HOME="${NDK_HOME:-$SDK/ndk/27.2.12479018}"
BT="$SDK/build-tools/35.0.0"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/app/src-tauri/tauri.conf.json" | head -1)"
# 사장님께는 구글 드라이브로 보내요. 드라이브 커넥터는 한 번에 10MB 요청(파일로는 약 7.5MB)까지라서 여유를 두고 이 크기를 넘으면 실패해요.
# (0.0.14: ML Kit 글씨 읽기를 앱 안에 통째로 넣으면 10MB가 넘어서, 플레이 서비스가 부품을 갖는 방식을 써요. 그게 바뀌어 커지면 여기서 멈춰요.)
MAX_APK_BYTES=7400000

echo "== 0. 서버 주소·서명 열쇠 확인(시험·빌드보다 먼저)"
URL_RE='^https://inv[a-z0-9-]*\.[a-z0-9.-]+$'
if [ -z "${GOODPHONE_INV_URL:-}" ] || ! [[ "$GOODPHONE_INV_URL" =~ $URL_RE ]]; then
  echo "서버 주소(GOODPHONE_INV_URL)를 넣어 주세요" >&2
  exit 1
fi
export GOODPHONE_INV_URL
# 서명 열쇠는 저장소 밖에 둬요. 여기서 새로 만들지 않아요: 0.0.x와 다른 열쇠로 서명하면 옛 앱 위에 깔리지 않아요(지우면 이름표·보내기 대기를 잃어요).
KS="${GOODPHONE_TEST_KEYSTORE:-$HOME/.goodphone/scan-test.jks}"
if [ ! -f "$KS" ]; then
  echo "서명 열쇠가 없어요: $KS. 0.0.x와 같은 열쇠가 있어야 옛 앱 위에 깔려요" >&2
  exit 1
fi
REPO="$(cd "$ROOT/.." && pwd -P)"
case "$(realpath "$KS")" in
  "$REPO"/*) echo "열쇠를 저장소 안에 두지 마세요" >&2; exit 1 ;;
esac
# 비밀번호는 환경 변수로만 apksigner에 건네요(명령 줄·로그에 글이 나오지 않아요)
export GOODPHONE_TEST_KEYSTORE_PASS="${GOODPHONE_TEST_KEYSTORE_PASS:-goodphone-test}"

echo "== 1. 러스트 테스트 · 화면 글 테스트"
(cd "$ROOT" && cargo test -p goodphone-core --locked -q)
(cd "$ROOT" && cargo test -p goodphone-client --locked -q)
# 화면 글 테스트: 앱 쪽 복사본이 PC 정본과 같은 바이트인지, 화면이 부르는 명령이 등록돼 있는지 등을 봐요(CI 결과를 안 보고 빌드해도 걸러요).
(cd "$ROOT" && node --test app/ui-test/static.test.mjs app/ui-test/app-extra.test.mjs app/ui-test/price-data.test.mjs)
# 같이 쓰는 파일(돈 · 날짜 계산)의 PC 단위 시험: 양쪽을 같이 고쳐 바이트가 같아도 계산이 틀리면 여기서 멈춰요.
(cd "$ROOT/server" && node --test pc/test/sales-calc.test.mjs pc/test/sales-text.test.mjs pc/test/consult-extra.test.mjs pc/test/slip-fields.test.mjs pc/test/price-calc.test.mjs pc/test/price-box.test.mjs pc/test/paste-read.test.mjs pc/test/customer-split.test.mjs)

echo "== 2. 빌드(release, $MODE)"
# 플러그인 Gradle 모듈 설정(gen/android/tauri.settings.gradle)은 이 빌드가 만들어요. 그래서 코틀린 테스트보다 먼저 해요.
OUTPUTS="$ROOT/app/src-tauri/gen/android/app/build/outputs/apk"
case "$MODE" in
  split) (cd "$ROOT/app" && cargo tauri android build --apk --split-per-abi --target aarch64 armv7) ;;
  arm64) (cd "$ROOT/app" && cargo tauri android build --apk --split-per-abi --target aarch64) ;;
  *) (cd "$ROOT/app" && cargo tauri android build --apk --target aarch64 armv7) ;;
esac

echo "== 3. 코틀린 테스트"
# 코틀린 테스트는 CI에서 돌지 않아요(위 빌드가 만든 안드로이드 프로젝트가 있어야 해서요). 여기서만 도니까 이 단계를 빼지 마세요.
(cd "$ROOT/app/src-tauri/gen/android" && ./gradlew -q :tauri-plugin-boxscan:testDebugUnitTest)
echo "테스트 통과"

echo "== 4. 시험용 키로 서명(테스트가 모두 통과했을 때만)"
# 시험용 키(위 0번에서 확인한 KS)는 저장소 밖에 둬요. 키가 바뀌면 폰에서 앱을 지우고 다시 깔아야 해요.
mkdir -p "$ROOT/dist"
size_ok() { # <apk>: 드라이브로 보낼 수 있는 크기인지. 넘으면 그 파일을 지우고 실패해요(보낼 수 없는 파일이 dist에 남지 않게)
  local size
  size=$(stat -c %s "$1")
  if [ "$size" -gt "$MAX_APK_BYTES" ]; then
    echo "APK가 너무 커요: $(basename "$1") $size 바이트 > $MAX_APK_BYTES 바이트(드라이브로 보낼 수 없어요)" >&2
    rm -f "$1"
    return 1
  fi
}
url_ok() { # <apk> <ABI>: 러스트 라이브러리에 서버 주소가 박혔는지. 없으면 그 파일을 지우고 실패해요
  local n
  n=$(unzip -p "$1" "lib/$2/libgoodphone_inventory_lib.so" | grep -a -c -F "$GOODPHONE_INV_URL" || true)
  if [ "${n:-0}" = 0 ]; then
    echo "APK에 서버 주소가 없어요: $(basename "$1") (lib/$2)" >&2
    rm -f "$1"
    return 1
  fi
}
version_ok() { # <apk>: APK의 versionName이 tauri.conf.json의 판과 같은지
  local name
  name=$("$BT/aapt" dump badging "$1" | sed -n "s/.*versionName='\([^']*\)'.*/\1/p" | head -1)
  if [ "$name" != "$VERSION" ]; then
    echo "APK의 판($name)이 tauri.conf.json의 판($VERSION)과 달라요: $(basename "$1")" >&2
    rm -f "$1"
    return 1
  fi
}
sign() { # <서명 안 된 apk> <결과 apk> <러스트 라이브러리 ABI>
  "$BT/zipalign" -f -P 16 4 "$1" "$2.aligned"
  "$BT/apksigner" sign --ks "$KS" --ks-pass env:GOODPHONE_TEST_KEYSTORE_PASS --key-pass env:GOODPHONE_TEST_KEYSTORE_PASS --out "$2" "$2.aligned"
  rm -f "$2.aligned" "$2.idsig"
  "$BT/apksigner" verify "$2"
  version_ok "$2"
  url_ok "$2" "$3"
  # R8이 ML Kit 등록기 생성자를 지우지 않았는지(지우면 폰에서 스캐너가 안 열려요)
  python3 -I "$ROOT/scripts/check-apk.py" "$2" "$BT" "$ROOT/app/plugins/boxscan/src/mobile.rs"
  size_ok "$2"
  ls -la "$2"
  sha256sum "$2"
}
case "$MODE" in
  split)
    sign "$OUTPUTS/arm64/release/app-arm64-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION-64bit.apk" arm64-v8a
    sign "$OUTPUTS/arm/release/app-arm-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION-32bit.apk" armeabi-v7a
    ;;
  arm64) sign "$OUTPUTS/arm64/release/app-arm64-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION-64bit.apk" arm64-v8a ;;
  *) sign "$OUTPUTS/universal/release/app-universal-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION.apk" arm64-v8a ;;
esac
echo "폰에 나눠 주기 전에: 깃허브 Actions의 [앱 안드로이드](가상 폰 시험)와 [앱 켜지는지]가 앱 $VERSION에서 초록색인지 꼭 보세요"
