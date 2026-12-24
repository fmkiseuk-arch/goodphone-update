#!/usr/bin/env bash
# 가상 폰을 켜고 앱 둘(내보내는 판 · 시험 판)을 깔아 시험해요. 깃허브의 '앱 안드로이드' 작업이 불러요(무엇을 보는지는 README.md).
# 있어야 하는 것: KVM이 되는 리눅스, 안드로이드 SDK(platform-tools · emulator · system-images;android-<판>;google_apis;x86_64), playwright-core(NODE_PATH).
# 넣는 값(앞의 셋은 꼭):
#   GP_SERVER_BIN   시험 서버(inventory/server의 testkit_server)
#   GP_APK_RELEASE  내보내는 판, GP_APK_DEBUG 시험 판(둘 다 x86_64, 박힌 주소는 http://10.0.2.2:<GP_PORT>)
#   GP_API          안드로이드 판(34. 17부터는 37.0처럼 점까지)
#   GP_PORT         앱에 박힌 포트(18311)
#   GP_OUT          그림과 기록을 남길 폴더(inventory/target/android-e2e)
#   GP_END          이 시각(date +%s)까지 끝내요(지금부터 30분)
# 끝 상태: 모두 되면 0, 떨어진 걸음이나 걸리는 점이 있으면 1, 가상 폰을 못 켜면 3.
set -uo pipefail
cd "$(dirname "$0")" || exit 2

export GP_API="${GP_API:-34}" GP_PORT="${GP_PORT:-18311}" GP_END="${GP_END:-$(($(date +%s) + 30 * 60))}"
export GP_OUT="${GP_OUT:-$(cd ../.. && pwd)/target/android-e2e}"
export GP_SERIAL=emulator-5554
SDK="${ANDROID_HOME:?안드로이드 SDK 자리를 ANDROID_HOME에 넣어 주세요}"
export PATH="$SDK/platform-tools:$SDK/emulator:$SDK/cmdline-tools/latest/bin:$PATH"
IMAGE="system-images;android-$GP_API;google_apis;x86_64"
for f in "${GP_SERVER_BIN:?시험 서버를 넣어 주세요}" "${GP_APK_RELEASE:?내보내는 판을 넣어 주세요}" "${GP_APK_DEBUG:?시험 판을 넣어 주세요}"; do
  [ -f "$f" ] || { echo "파일이 없어요: $f" >&2; exit 2; }
done
[ -w /dev/kvm ] || { echo "KVM을 쓸 수 없어요(/dev/kvm). 가상 폰이 너무 느려서 돌리지 않아요" >&2; exit 3; }
mkdir -p "$GP_OUT"

# 가상 폰의 파일은 기록 폴더 밖에 둬요(몇 GB예요). 만드는 쪽과 켜는 쪽이 같은 자리를 보게 자리를 못 박아요.
ANDROID_AVD_HOME="$(mktemp -d -p "${RUNNER_TEMP:-/tmp}")"
export ANDROID_AVD_HOME
EMU=""
GPUS="swiftshader lavapipe" # 화면을 그리는 방법. 앞의 것이 안 되면 다음 것으로 해요(된 것을 적어 두고 다음에는 그것만 써요)
df -h "$ANDROID_AVD_HOME" | tail -n 1
adb start-server >/dev/null 2>&1

phone() { timeout 60 adb -s "$GP_SERIAL" shell "$@" 2>/dev/null | tr -d '\r'; }
# 컴퓨터가 가진 만큼만(많아도 넷). 없는 것까지 달라고 하면 가상 폰이 느려져요.
CORES="$(nproc)"
[ "$CORES" -le 4 ] || CORES=4
left() { echo $((GP_END - $(date +%s))); }

stop_phone() {
  [ -n "$EMU" ] || return 0
  timeout 20 adb -s "$GP_SERIAL" emu kill >/dev/null 2>&1
  for _ in $(seq 30); do
    kill -0 "$EMU" 2>/dev/null || break
    sleep 1
  done
  kill -9 "$EMU" 2>/dev/null
  wait "$EMU" 2>/dev/null
  EMU=""
}
trap 'stop_phone; node phone.cjs mask "$GP_OUT"; rm -rf "$ANDROID_AVD_HOME"' EXIT
trap 'exit 130' INT TERM

make_phone() {
  echo no | avdmanager --silent create avd --force --name gp --package "$IMAGE" || return 1
  # 깃허브의 avdmanager(12.0)는 점이 든 판(37.0)을 몰라서 0이라고 적어요. 가상 폰은 이 숫자로 켜는 방법을 골라서, 바로 적어 줘요.
  sed -i "s/^target=.*/target=android-${GP_API%%.*}/" "$ANDROID_AVD_HOME/gp.ini" || return 1
  local conf="$ANDROID_AVD_HOME/gp.avd/config.ini" kv
  # 요즘 매장 폰과 비슷한 화면(360×800dp). 화면 키보드가 뜨게 진짜 자판은 없는 것으로 해요.
  for kv in hw.lcd.width=720 hw.lcd.height=1600 hw.lcd.density=320 skin.name=720x1600 skin.path=720x1600 skin.dynamic=yes showDeviceFrame=no \
    hw.keyboard=no hw.mainKeys=no hw.ramSize=4096 hw.cpu.ncore=4 hw.gpu.enabled=yes hw.gpu.mode=auto vm.heapSize=256M \
    hw.camera.back=emulated hw.camera.front=emulated hw.sdCard=no disk.dataPartition.size=4G; do
    sed -i "/^${kv%%=*} *=/d" "$conf" && echo "$kv" >> "$conf" || return 1
  done
}

ready() { # 다 켜졌고 앱 관리와 설정이 답해요
  [ "$(phone getprop sys.boot_completed)" = 1 ] && [ -n "$(phone pm path android)" ] && [ -n "$(phone settings get global device_provisioned)" ]
}

booted() { # 켜지는 것을 기다려요. 가상 폰이 꺼졌거나 4분이 지났거나 남은 시간이 없으면 1
  local end=$((SECONDS + 240))
  until ready; do
    kill -0 "$EMU" 2>/dev/null || { echo "가상 폰이 켜지다가 꺼졌어요"; return 1; }
    [ "$SECONDS" -lt "$end" ] && [ "$(left)" -gt 60 ] || { echo "$((SECONDS - end + 240))초가 지나도 가상 폰이 다 안 켜졌어요"; return 1; }
    sleep 2
  done
}

start_phone() { # <뒤 카메라> <기록 이름>
  local gpu log t0=$SECONDS
  for gpu in $GPUS; do
    log="$GP_OUT/가상폰-$2-$gpu.log"
    echo "가상 폰 켜기: 안드로이드 $GP_API · 그리기 $gpu · 뒤 카메라 $1"
    emulator -avd gp -port 5554 -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -accel on -gpu "$gpu" \
      -camera-back "$1" -camera-front emulated -timezone Asia/Seoul -memory 4096 -cores "$CORES" -verbose > "$log" 2>&1 &
    EMU=$!
    if booted; then
      echo "가상 폰이 켜졌어요($((SECONDS - t0))초)"
      GPUS="$gpu"
      return 0
    fi
    tail -n 40 "$log"
    stop_phone
  done
  return 1
}

at_home() { # 홈 화면이 앞에 있고, 아래 막대가 단추 셋이에요
  case "$(phone dumpsys activity activities | grep ResumedActivity)" in *[Ll]auncher*) ;; *) return 1 ;; esac
  [ "$(phone settings get secure navigation_mode)" = 0 ]
}

settle_phone() { # 시험하기 좋게: 움직임 없음, 화면 안 꺼짐, 위에서 내려오는 알림 없음, 화면 키보드, 단추 셋짜리 아래 막대(가리는 것을 보기에 가장 까다로워요)
  phone '
    for s in window_animation_scale transition_animation_scale animator_duration_scale heads_up_notifications_enabled; do settings put global $s 0; done
    settings put global hide_error_dialogs 1
    settings put global verifier_verify_adb_installs 0
    settings put secure show_ime_with_hard_keyboard 1
    settings put secure stylus_handwriting_enabled 0
    settings put system screen_off_timeout 1800000
    settings put system accelerometer_rotation 0
    settings put system user_rotation 0
    svc power stayon true
    wm dismiss-keyguard
    cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
    logcat -G 16M' >/dev/null
  local end=$((SECONDS + 90))
  until at_home; do
    [ "$SECONDS" -lt "$end" ] || { echo "홈 화면이나 단추 셋짜리 막대가 90초 안에 안 나왔어요. 그대로 가요: $(phone dumpsys activity activities | grep ResumedActivity | tail -n 1)"; break; }
    sleep 2
  done
  echo "안드로이드 $(phone getprop ro.build.version.release)($(phone getprop ro.build.id)) · 남은 자리 $(phone df -h /data | awk 'NR==2{print $4}')"
}

wait_play() { # 웹뷰 116보다 옛것은 구글 글꼴 파일을 열어 둔 채라, 플레이 서비스가 다시 켜지면 안드로이드가 앱까지 꺼요(크로미움이 116에서 고쳤어요).
  # 안드로이드 14 그림(웹뷰 113)의 플레이 서비스는 처음 켜고 1분쯤에 한 번 다시 켜져요. 시험하는 중에 그러지 않게 먼저 기다려요(길어야 110초).
  local web t0=$SECONDS
  web="$(phone dumpsys package com.google.android.webview | sed -n 's/^ *versionName=\([0-9]*\)\..*/\1/p' | head -n 1)"
  [ "$GP_API" = 34 ] && [ "${web:-999}" -lt 116 ] || return 0
  until phone logcat -d -s ActivityManager:I | grep -q 'com\.google\.android\.gms\.persistent (pid [0-9]*) has died'; do
    [ "$((SECONDS - t0))" -lt 110 ] || { echo "플레이 서비스가 110초 안에 다시 켜지지 않았어요. 그대로 가요(웹뷰 $web)"; return 0; }
    sleep 2
  done
  echo "플레이 서비스가 한 번 다시 켜졌어요(웹뷰 $web, $((SECONDS - t0))초 기다림)"
  sleep 5
}

make_phone || { echo "가상 폰을 못 만들었어요" >&2; exit 3; }
start_phone emulated 1 || { echo "가상 폰을 못 켰어요. 위의 기록을 봐 주세요" >&2; exit 3; }
settle_phone
wait_play
node app.e2e.cjs main
code=$?
kill -0 "$EMU" 2>/dev/null || { echo "시험하는 동안 가상 폰이 꺼졌어요"; tail -n 40 "$GP_OUT"/가상폰-1-*.log; }

# 나9: 카메라에 라벨 그림을 비춰 다시 켜요(가상 카메라가 그림을 보여 주는 자리는 phone.cjs에). 네 판 모두에서 두 번 잇달아 돼서 이제 떨어지면 빨간색이에요.
# 가상 폰이 다시 안 켜졌거나 시간이 모자란 것은 앱의 잘못이 아니라서 알리기만 해요.
if [ "$(left)" -gt 270 ]; then
  stop_phone
  label="$ANDROID_AVD_HOME/label.png"
  if node phone.cjs label SGPTEST0009 "$label" camera && start_phone "imagefile:$label" 2; then
    settle_phone
    node app.e2e.cjs camera || { echo "::error::카메라에 비춘 라벨(나9)이 안 됐어요. 까닭은 위 기록과 올린 그림에 있어요"; code=1; }
  else
    echo "::warning::카메라에 라벨을 비춰 가상 폰을 켜지 못했어요(나9는 못 봤어요)"
  fi
else
  echo "::warning::시간이 모자라서 카메라에 비춘 라벨(나9)은 안 봤어요"
fi

exit "$code"
