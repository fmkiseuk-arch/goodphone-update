#!/usr/bin/env bash
# 앱 파일마다 가상 폰에 깔고 세 번씩 켜서, 켜자마자 꺼지는지만 봐요. 깃허브의 '앱 켜지는지' 작업이 불러요.
# 쓰는 법: IMAGE='system-images;android-36;google_apis_ps16k;x86_64' open.sh <앱.apk>...
# 끝 상태: 마지막 파일이 세 번 다 켜져 있으면 0, 아니면 1, 가상 폰을 못 켜면 3.
set -uo pipefail
SDK="${ANDROID_HOME:?}"; export PATH="$SDK/platform-tools:$SDK/emulator:$SDK/cmdline-tools/latest/bin:$PATH"
APP=kr.goodphone.inventory
OUT="${GP_OUT:-$PWD/gp-open-out}"; mkdir -p "$OUT"
ANDROID_AVD_HOME="$(mktemp -d -p "${RUNNER_TEMP:-/tmp}")"; export ANDROID_AVD_HOME
EMU=""
trap '[ -n "$EMU" ] && kill -9 "$EMU" 2>/dev/null; rm -rf "$ANDROID_AVD_HOME"' EXIT
phone() { timeout 90 adb -s emulator-5554 shell "$@" 2>/dev/null | tr -d '\r'; }

echo no | avdmanager --silent create avd --force --name gp --package "$IMAGE" || exit 3
api="${IMAGE#*android-}"; api="${api%%;*}"
sed -i "s/^target=.*/target=android-${api%%.*}/" "$ANDROID_AVD_HOME/gp.ini"
for kv in hw.lcd.width=720 hw.lcd.height=1600 hw.lcd.density=320 hw.ramSize=4096 hw.cpu.ncore=4 hw.gpu.enabled=yes disk.dataPartition.size=4G; do
  sed -i "/^${kv%%=*} *=/d" "$ANDROID_AVD_HOME/gp.avd/config.ini"; echo "$kv" >> "$ANDROID_AVD_HOME/gp.avd/config.ini"
done
for gpu in swiftshader lavapipe; do
  emulator -avd gp -port 5554 -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -accel on -gpu "$gpu" -timezone Asia/Seoul -memory 4096 -cores 4 > "$OUT/emulator-$gpu.log" 2>&1 &
  EMU=$!
  end=$((SECONDS + 420))
  until [ "$(phone getprop sys.boot_completed)" = 1 ] && [ -n "$(phone pm path android)" ]; do
    kill -0 "$EMU" 2>/dev/null && [ "$SECONDS" -lt "$end" ] || { tail -n 20 "$OUT/emulator-$gpu.log"; kill -9 "$EMU" 2>/dev/null; EMU=""; break; }
    sleep 3
  done
  [ -n "$EMU" ] && break
done
[ -n "$EMU" ] || { echo "가상 폰을 못 켰어요"; exit 3; }
echo "안드로이드 $(phone getprop ro.build.version.release) · 쪽 크기 $(phone getconf PAGE_SIZE) · ABI $(phone getprop ro.product.cpu.abilist)"
phone 'settings put global verifier_verify_adb_installs 0; settings put global hide_error_dialogs 1; svc power stayon true; wm dismiss-keyguard; logcat -G 16M'
sleep 20

last=1
for apk in "$@"; do
  name="$(basename "$apk" .apk)"; good=0
  adb -s emulator-5554 uninstall "$APP" > /dev/null 2>&1
  timeout 240 adb -s emulator-5554 install -r "$apk" 2>&1 | tail -n 2
  for n in 1 2 3; do
    phone "am force-stop $APP; logcat -c; logcat -b crash -c"
    phone "am start -W -n $APP/.MainActivity" | grep -E 'Status|TotalTime|Error' | tr '\n' ' '
    sleep 20
    pid="$(phone pidof "$APP")"
    top="$(phone dumpsys activity activities | grep -m1 ResumedActivity)"
    if [ -n "$pid" ]; then case "$top" in *"$APP"*) good=$((good + 1)); say="켜져 있어요" ;; *) say="살아 있지만 앞에 없어요: $top" ;; esac; else say="꺼졌어요"; fi
    echo "[$name $n번째] $say"
    timeout 60 adb -s emulator-5554 logcat -d > "$OUT/$name-$n.log" 2>/dev/null
    timeout 60 adb -s emulator-5554 logcat -b crash -d > "$OUT/$name-$n-crash.log" 2>/dev/null
    timeout 60 adb -s emulator-5554 exec-out screencap -p > "$OUT/$name-$n.png" 2>/dev/null
    [ -n "$pid" ] || head -n 40 "$OUT/$name-$n-crash.log"
    grep -hiE "16 ?KB|page.?size|dlopen failed|UnsatisfiedLink|app_compat|RustStdoutStderr.*panick" "$OUT/$name-$n.log" | cut -c1-260 | sort -u -k6 | head -n 12
  done
  echo "== $name: 세 번 가운데 $good번 켜졌어요"
  [ "$good" = 3 ] && last=0 || last=1
done
exit "$last"
