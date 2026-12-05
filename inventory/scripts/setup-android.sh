#!/usr/bin/env bash
# 굳폰 재고 앱을 안드로이드용으로 빌드할 준비를 해요(여러 번 실행해도 돼요).
# 받는 것: Android 명령줄 도구, SDK 35, build-tools 35.0.0, NDK r27, 러스트 안드로이드 대상, tauri-cli 2.x
set -euo pipefail

SDK="${ANDROID_HOME:-$HOME/android-sdk}"
NDK_VERSION="27.2.12479018"
TOOLS_ZIP="commandlinetools-linux-11076708_latest.zip"

mkdir -p "$SDK"
if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/$TOOLS_ZIP" "https://dl.google.com/android/repository/$TOOLS_ZIP"
  unzip -q "$tmp/$TOOLS_ZIP" -d "$tmp"
  mkdir -p "$SDK/cmdline-tools"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$tmp/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -rf "$tmp"
fi

SDKMANAGER="$SDK/cmdline-tools/latest/bin/sdkmanager"
# yes는 sdkmanager가 끝나면 SIGPIPE로 멈춰요. 그 종료값은 무시하고 sdkmanager 결과만 봐요.
( set +o pipefail; yes | "$SDKMANAGER" --sdk_root="$SDK" --licenses >/dev/null )
"$SDKMANAGER" --sdk_root="$SDK" \
  "platform-tools" "platforms;android-35" "build-tools;35.0.0" "ndk;$NDK_VERSION" >/dev/null

rustup target add aarch64-linux-android armv7-linux-androideabi

if ! cargo tauri --version 2>/dev/null | grep -q '^tauri-cli 2\.'; then
  cargo install tauri-cli --version '^2' --locked
fi

echo "ANDROID_HOME=$SDK"
echo "NDK_HOME=$SDK/ndk/$NDK_VERSION"
echo "# 빌드 전에: export ANDROID_HOME=$SDK NDK_HOME=$SDK/ndk/$NDK_VERSION"
