#!/usr/bin/env bash
# 굳폰 재고 시험 앱(APK)을 만들어요. 테스트가 모두 통과해야 빌드해요.
# 결과: inventory/dist/goodphone-scan-test-<버전>.apk (시험용 키로 서명, 저장소에 올리지 않아요)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_HOME:-$HOME/android-sdk}"
export ANDROID_HOME="$SDK"
export NDK_HOME="${NDK_HOME:-$SDK/ndk/27.2.12479018}"
BT="$SDK/build-tools/35.0.0"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/app/src-tauri/tauri.conf.json" | head -1)"

echo "== 1. 러스트 테스트"
(cd "$ROOT" && cargo test -p goodphone-core -q)

echo "== 2. 빌드(release, arm64 + armv7)"
# 플러그인 Gradle 모듈 설정(gen/android/tauri.settings.gradle)은 이 빌드가 만들어요. 그래서 코틀린 테스트보다 먼저 해요.
(cd "$ROOT/app" && cargo tauri android build --apk --target aarch64 armv7)
UNSIGNED="$ROOT/app/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk"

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
OUT="$ROOT/dist/goodphone-scan-test-$VERSION.apk"
"$BT/zipalign" -f -p 4 "$UNSIGNED" "$OUT.aligned"
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --out "$OUT" "$OUT.aligned"
rm -f "$OUT.aligned" "$OUT.idsig"
"$BT/apksigner" verify "$OUT"

ls -la "$OUT"
sha256sum "$OUT"
