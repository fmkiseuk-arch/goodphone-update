#!/usr/bin/env bash
# 굳폰 재고 시험 앱(APK)을 만들어요. 테스트가 모두 통과해야 빌드해요.
# 결과: inventory/dist/goodphone-scan-test-<버전>.apk (시험용 키로 서명, 저장소에 올리지 않아요)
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

echo "== 1. 러스트 테스트"
(cd "$ROOT" && cargo test -p goodphone-core -q)

echo "== 2. 빌드(release, $MODE)"
# 플러그인 Gradle 모듈 설정(gen/android/tauri.settings.gradle)은 이 빌드가 만들어요. 그래서 코틀린 테스트보다 먼저 해요.
OUTPUTS="$ROOT/app/src-tauri/gen/android/app/build/outputs/apk"
case "$MODE" in
  split) (cd "$ROOT/app" && cargo tauri android build --apk --split-per-abi --target aarch64 armv7) ;;
  arm64) (cd "$ROOT/app" && cargo tauri android build --apk --split-per-abi --target aarch64) ;;
  *) (cd "$ROOT/app" && cargo tauri android build --apk --target aarch64 armv7) ;;
esac

echo "== 3. 코틀린 테스트"
(cd "$ROOT/app/src-tauri/gen/android" && ./gradlew -q :tauri-plugin-boxscan:testDebugUnitTest)
echo "테스트 통과"

echo "== 4. 시험용 키로 서명(테스트가 모두 통과했을 때만)"
# 시험용 키는 저장소 밖에 둬요. 키가 바뀌면 폰에서 앱을 지우고 다시 깔아야 해요.
KS="${GOODPHONE_TEST_KEYSTORE:-$HOME/.goodphone/scan-test.jks}"
PASS="${GOODPHONE_TEST_KEYSTORE_PASS:-goodphone-test}"
if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -storepass "$PASS" -keypass "$PASS" -alias scantest \
    -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Goodphone Scan Test" >/dev/null
fi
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
sign() { # <서명 안 된 apk> <결과 apk>
  "$BT/zipalign" -f -p 4 "$1" "$2.aligned"
  "$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --out "$2" "$2.aligned"
  rm -f "$2.aligned" "$2.idsig"
  "$BT/apksigner" verify "$2"
  # R8이 ML Kit 등록기 생성자를 지우지 않았는지(지우면 폰에서 스캐너가 안 열려요)
  python3 -I "$ROOT/scripts/check-apk.py" "$2" "$BT" "$ROOT/app/plugins/boxscan/src/mobile.rs"
  size_ok "$2"
  ls -la "$2"
  sha256sum "$2"
}
case "$MODE" in
  split)
    sign "$OUTPUTS/arm64/release/app-arm64-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION-64bit.apk"
    sign "$OUTPUTS/arm/release/app-arm-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION-32bit.apk"
    ;;
  arm64) sign "$OUTPUTS/arm64/release/app-arm64-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION-64bit.apk" ;;
  *) sign "$OUTPUTS/universal/release/app-universal-release-unsigned.apk" "$ROOT/dist/goodphone-scan-test-$VERSION.apk" ;;
esac
