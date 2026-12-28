#!/usr/bin/env python3
"""빌드한 APK를 검사해요. 문제가 있으면 1로 끝나요.

1) 바코드 엔진(zxing-cpp)이 들어 있는지
   - 네이티브 라이브러리 lib/<폰 종류>/libzxingcpp_android.so
   - zxingcpp.BarcodeReader의 네이티브 함수 이름(readBitmap, readYBuffer)이 R8에 바뀌지 않았는지
     (바뀌면 폰에서 찍는 순간 UnsatisfiedLinkError로 꺼져요)
2) manifest에 Firebase 등록기(ComponentRegistrar)가 있으면, 등록기마다 빈 생성자 <init>()V가 있는지
   - 예전 ML Kit 때 R8이 생성자를 지워서 폰에서 스캐너가 안 열렸어요(2026-12-02, 0.0.1).
   - 0.0.14부터 라벨 글씨 읽기(ML Kit 한국어)가 들어가요: 글씨 엔진이 있으면 글씨 읽기가 쓰는 등록기 셋
     (글씨 TextRegistrar·VisionCommonRegistrar·CommonComponentRegistrar)이 이름 그대로 manifest에 있어야 하고,
     부품 이름(com.google.mlkit.vision.DEPENDENCIES = ocr_korean)도 있어야 해요.
     글씨 엔진은 dex의 글자 표에 남는 라이브러리 이름으로 알아봐요. 릴리스 빌드는 R8이 ML Kit 클래스 이름을 바꿔서
     클래스 이름으로는 못 찾아요(manifest에 적힌 등록기만 이름이 남아요).
3) 플러그인 명령(찍기·사진에서 읽기·보내기·작은 그림)과 그 인자 클래스의 이름이 그대로인지
   - 타우리는 명령을 이름으로 찾고(리플렉션), 인자는 Jackson이 set… 함수로 채워요. R8이 이름을 바꾸면 버튼을 눌러도 아무 일도 안 일어나요.
4) 라벨 사진을 색 있게 저장하는 데 쓰는 카메라 라이브러리의 변환 함수가 있는지(없으면 흑백으로 저장돼요)
5) 앱이 켜질 때 러스트(타우리)가 이름으로 부르는 함수가 있는지
   - 앱 0.7.5가 진짜 폰에서 켜자마자 꺼졌어요(2026-12-28). TauriActivity.getPluginManager를 R8이 지웠어요: 지우지 말라는 규칙
     (proguard-tauri.pro)은 타우리가 만들어 주는데, 다른 나무에서 만든 target을 같이 쓰면 그 일이 건너뛰어져요.
6) 64비트 라이브러리가 16KB 쪽 크기 폰에서도 열리는지(정렬이 4KB면 안드로이드 15의 그런 폰에서 켜자마자 꺼져요)

사용: check-apk.py <apk> <build-tools 폴더> [러스트 mobile.rs 경로]
"""
import os
import re
import struct
import subprocess
import sys
import tempfile
import zipfile


def manifest_text(apk: str, build_tools: str) -> str:
    return subprocess.run(
        [os.path.join(build_tools, "aapt2"), "dump", "xmltree", apk, "--file", "AndroidManifest.xml"],
        check=True, capture_output=True, text=True,
    ).stdout


def manifest_registrars(apk: str, build_tools: str) -> list[str]:
    return sorted(set(re.findall(r'"com\.google\.firebase\.components:([\w.$]+)"', manifest_text(apk, build_tools))))


def dex_dump(apk: str, build_tools: str) -> str:
    text = []
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(apk) as z:
        for name in z.namelist():
            if re.fullmatch(r"classes\d*\.dex", name):
                path = z.extract(name, tmp)
                out = subprocess.run(
                    [os.path.join(build_tools, "dexdump"), path], check=True, capture_output=True,
                ).stdout
                text.append(out.decode("utf-8", errors="replace"))
    return "\n".join(text)


def _uleb128(data: bytes, i: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        byte = data[i]
        i += 1
        value |= (byte & 0x7F) << shift
        shift += 7
        if byte < 0x80:
            return value, i


def dex_strings(apk: str) -> set[str]:
    """dex 파일마다 글자 표(string_ids)의 글자를 모두 꺼내요. 코드가 쓰는 글자는 R8이 이름을 바꿔도 그대로 남아요."""
    found = set()
    with zipfile.ZipFile(apk) as z:
        for name in z.namelist():
            if not re.fullmatch(r"classes\d*\.dex", name):
                continue
            dex = z.read(name)
            size, offset = struct.unpack_from("<II", dex, 0x38)
            for k in range(size):
                (data,) = struct.unpack_from("<I", dex, offset + 4 * k)
                _, start = _uleb128(dex, data)
                found.add(dex[start:dex.index(b"\0", start)].decode("utf-8", errors="replace"))
    return found


def class_block(dump: str, cls: str) -> str | None:
    descriptor = "L" + cls.replace(".", "/") + ";"
    for block in re.split(r"\nClass #\d+\s+-\n", dump):
        if f"Class descriptor  : '{descriptor}'" in block:
            return block
    return None


def page_problems(data: bytes) -> list[str]:
    """64비트 .so가 16KB 쪽 크기 폰에서 열리는지: LOAD 정렬, 그리고 RELRO(읽기만 하게 잠그는 자리)와 한 쪽을 나눠 쓰는 쓰는 자리가 없는지."""
    if data[:4] != b"\x7fELF" or data[4] != 2:
        return []  # 32비트 폰에는 16KB 쪽이 없어요
    (phoff,) = struct.unpack_from("<Q", data, 0x20)
    size, count = struct.unpack_from("<HH", data, 0x36)
    heads = [struct.unpack_from("<IIQQQQQQ", data, phoff + size * k) for k in range(count)]
    loads = [h for h in heads if h[0] == 1]
    bad = {f"LOAD 정렬이 {h[7]:#x}예요(16KB = {PAGE:#x}가 돼야 해요)" for h in loads if h[7] < PAGE}
    for h in heads:
        if h[0] != 0x6474E552:
            continue
        end = h[3] + h[6]
        locked = -(-end // PAGE) * PAGE  # 폰은 쪽 하나를 통째로 잠가요
        for _, flags, _, vaddr, _, _, memsz, _ in loads:
            if flags & 2 and vaddr < locked and vaddr + memsz > end:
                bad.add(f"RELRO 끝({end:#x})과 쓰는 자리가 한 쪽에 있어요(폰이 그 자리까지 잠가서 꺼져요)")
    return sorted(bad)


def has_default_constructor(dump: str, cls: str) -> bool | None:
    """None: 클래스가 dex에 없음."""
    descriptor = "L" + cls.replace(".", "/") + ";"
    for block in re.split(r"\nClass #\d+\s+-\n", dump):
        if f"Class descriptor  : '{descriptor}'" in block:
            return re.search(r"name\s+: '<init>'\n\s+type\s+: '\(\)V'", block) is not None
    return None


# 켜질 때 러스트가 JNI로 부르는 함수(tauri 2.13 src/plugin/mobile.rs). 하나라도 없으면 화면이 뜨기 전에 앱이 꺼져요.
START_METHODS = {
    "kr.goodphone.inventory.TauriActivity": ("getPluginManager",),
    "app.tauri.plugin.PluginManager": ("load", "runCommand"),
}
PAGE = 0x4000

PLUGIN = "kr.goodphone.boxscan.BoxScanPlugin"
# 명령(@Command), 화면이 닫힐 때 불리는 함수(@ActivityCallback), 권한 답을 받는 함수(@PermissionCallback)
PLUGIN_METHODS = (
    "scanPhoto", "scanLive", "pendingResult", "ackResult", "importPhotos", "share", "readClipboard",
    "takeSharedText", "thumb", "models", "setModel", "importModels", "forgetLearned",
    "photoDone", "liveDone", "importDone", "photoPermission", "livePermission",
)
ARG_SETTERS = {
    "kr.goodphone.boxscan.ShareArgs": ("setText", "setPaths", "setTitle", "setCopy"),
    "kr.goodphone.boxscan.ThumbArgs": ("setPath", "setSide"),
    "kr.goodphone.boxscan.AckArgs": ("setToken",),
    # 모델 이름표(0.0.13): 이름 붙이기·이름표 넣기. 이름이 바뀌면 저장한 이름이 빈칸으로 가요.
    "kr.goodphone.boxscan.ModelArgs": ("setKey", "setModel", "setColour", "setCapacity"),
    "kr.goodphone.boxscan.ImportArgs": ("setText", "setReplace"),
}
# 글씨 읽기(0.0.14) 라이브러리가 자기 이름으로 dex에 남기는 글자(플레이 서비스가 부품을 갖는 한국어 글씨 읽기)
TEXT_LIBRARY = "play-services-mlkit-text-recognition-korean"
# 글씨 읽기(0.0.14)가 쓰는 ML Kit 등록기. 하나라도 manifest에 없으면 폰에서 글씨 읽기가 안 열려요(빌드는 돼요).
TEXT_REGISTRARS = (
    "com.google.mlkit.vision.text.internal.TextRegistrar",
    "com.google.mlkit.vision.common.internal.VisionCommonRegistrar",
    "com.google.mlkit.common.internal.CommonComponentRegistrar",
)


def main() -> int:
    apk, build_tools = sys.argv[1], sys.argv[2]
    mobile_rs = sys.argv[3] if len(sys.argv) > 3 else None
    registrars = manifest_registrars(apk, build_tools)
    dump = dex_dump(apk, build_tools)
    bad = []
    warn = []

    with zipfile.ZipFile(apk) as z:
        abis = sorted({n.split("/")[1] for n in z.namelist() if n.startswith("lib/") and n.endswith(".so")})
        for abi in abis:
            if f"lib/{abi}/libzxingcpp_android.so" not in z.namelist():
                bad.append(f"lib/{abi}/libzxingcpp_android.so: 바코드 엔진 라이브러리가 없어요")
    block = class_block(dump, "zxingcpp.BarcodeReader")
    if block is None:
        bad.append("zxingcpp.BarcodeReader: dex에 클래스가 없어요")
    else:
        for native in ("readBitmap", "readYBuffer"):
            if f"name          : '{native}'" not in block:
                bad.append(f"zxingcpp.BarcodeReader.{native}: 네이티브 함수 이름이 없어요(R8이 바꿨어요)")

    # 5) 켜질 때 러스트가 부르는 함수
    for cls, names in START_METHODS.items():
        block = class_block(dump, cls)
        if block is None:
            bad.append(f"{cls}: dex에 클래스가 없어요(앱이 켜지자마자 꺼져요)")
            continue
        for name in names:
            if f"name          : '{name}'" not in block:
                bad.append(f"{cls}.{name}: 없어요(R8이 지웠어요. 앱이 켜지자마자 꺼져요)")
    # 6) 16KB 쪽 크기 폰
    with zipfile.ZipFile(apk) as z:
        for so in sorted(n for n in z.namelist() if n.startswith("lib/") and n.endswith(".so")):
            bad += [f"{so}: {why}" for why in page_problems(z.read(so))]

    # 3) 플러그인 명령과 인자 클래스(이름으로 찾는 것들)
    plugin = class_block(dump, PLUGIN)
    if plugin is None:
        bad.append(f"{PLUGIN}: dex에 클래스가 없어요")
    else:
        for name in PLUGIN_METHODS:
            if f"name          : '{name}'" not in plugin:
                bad.append(f"{PLUGIN}.{name}: 명령 이름이 없어요(R8이 바꿨어요)")
    for cls, setters in ARG_SETTERS.items():
        block = class_block(dump, cls)
        if block is None:
            bad.append(f"{cls}: dex에 클래스가 없어요")
            continue
        for name in setters:
            if f"name          : '{name}'" not in block:
                bad.append(f"{cls}.{name}: 인자 이름이 없어요(R8이 바꿨어요)")
        # Jackson은 빈 생성자로 만든 뒤 set… 함수로 채워요
        if not has_default_constructor(dump, cls):
            bad.append(f"{cls}: 빈 생성자 <init>()가 없어요(R8이 지웠어요)")
    # 러스트(mobile.rs)가 부르는 명령 이름이 코틀린 플러그인에 모두 있는지(한쪽만 이름이 바뀌면 버튼이 조용히 안 돼요)
    if mobile_rs:
        with open(mobile_rs, encoding="utf-8") as f:
            called = sorted(set(re.findall(r'run_mobile_plugin(?:_async)?\(\s*"(\w+)"', f.read())))
        if not called:
            bad.append(f"{mobile_rs}: 플러그인 명령을 하나도 못 찾았어요(검사 방법을 고쳐야 해요)")
        for name in called:
            if plugin is not None and f"name          : '{name}'" not in plugin:
                bad.append(f"{PLUGIN}.{name}: 러스트가 부르는 명령이 플러그인에 없어요")

    # 4) 색 있는 라벨 사진(영상 → 색 그림 변환)
    with zipfile.ZipFile(apk) as z:
        for abi in abis:
            if f"lib/{abi}/libimage_processing_util_jni.so" not in z.namelist():
                bad.append(f"lib/{abi}/libimage_processing_util_jni.so: 색 변환 라이브러리가 없어요(라벨 사진이 흑백이 돼요)")
    # 카메라 라이브러리 안쪽 이름이라 버전이 바뀌면 달라질 수 있어요. 없어도 앱은 흑백 사진으로 돌아가니 알리기만 해요.
    block = class_block(dump, "androidx.camera.core.ImageProcessingUtil")
    if block is None or "name          : 'nativeConvertAndroid420ToBitmap'" not in block:
        warn.append("androidx.camera.core.ImageProcessingUtil.nativeConvertAndroid420ToBitmap을 못 찾았어요: 라벨 사진이 흑백이 될 수 있어요(카메라 라이브러리가 바뀌었는지 확인)")

    # 2-1) 라벨 글씨 읽기(0.0.14)
    text_engine = TEXT_LIBRARY in dex_strings(apk)
    if text_engine:
        for cls in TEXT_REGISTRARS:
            if cls not in registrars:
                bad.append(f"{cls}: 글씨 엔진이 있는데 이 등록기가 manifest에 없어요(글씨 읽기가 안 열려요)")
        manifest = manifest_text(apk, build_tools)
        if not re.search(r'"com\.google\.mlkit\.vision\.DEPENDENCIES".*?"[^"]*ocr_korean', manifest, re.S):
            bad.append("manifest에 글씨 읽기 부품 이름(com.google.mlkit.vision.DEPENDENCIES = ocr_korean)이 없어요")
    for cls in registrars:
        ok = has_default_constructor(dump, cls)
        if ok is None:
            bad.append(f"{cls}: dex에 클래스가 없어요")
        elif not ok:
            bad.append(f"{cls}: 빈 생성자 <init>()가 없어요(R8이 지웠어요)")
    if bad:
        print(f"검사 실패: {os.path.basename(apk)}")
        for line in bad:
            print("  - " + line)
        return 1
    for line in warn:
        print("  ! " + line)
    print(f"검사 통과: {os.path.basename(apk)} — 바코드 엔진 있음, 글씨 엔진 {'있음' if text_engine else '없음'}, 플러그인 명령 {len(PLUGIN_METHODS)}개 이름 그대로, 색 변환 {'있음' if not warn else '확인 필요'}, 등록기 {len(registrars)}개 생성자 있음")
    return 0


if __name__ == "__main__":
    sys.exit(main())
