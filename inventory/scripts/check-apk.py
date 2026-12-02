#!/usr/bin/env python3
"""빌드한 APK를 검사해요. 문제가 있으면 1로 끝나요.

1) 바코드 엔진(zxing-cpp)이 들어 있는지
   - 네이티브 라이브러리 lib/<폰 종류>/libzxingcpp_android.so
   - zxingcpp.BarcodeReader의 네이티브 함수 이름(readBitmap, readYBuffer)이 R8에 바뀌지 않았는지
     (바뀌면 폰에서 찍는 순간 UnsatisfiedLinkError로 꺼져요)
2) manifest에 Firebase 등록기(ComponentRegistrar)가 있으면, 등록기마다 빈 생성자 <init>()V가 있는지
   - 예전 ML Kit 때 R8이 생성자를 지워서 폰에서 스캐너가 안 열렸어요(2026-12-02, 0.0.1).

사용: check-apk.py <apk> <build-tools 폴더>
"""
import os
import re
import subprocess
import sys
import tempfile
import zipfile


def manifest_registrars(apk: str, build_tools: str) -> list[str]:
    out = subprocess.run(
        [os.path.join(build_tools, "aapt2"), "dump", "xmltree", apk, "--file", "AndroidManifest.xml"],
        check=True, capture_output=True, text=True,
    ).stdout
    return sorted(set(re.findall(r'"com\.google\.firebase\.components:([\w.$]+)"', out)))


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


def class_block(dump: str, cls: str) -> str | None:
    descriptor = "L" + cls.replace(".", "/") + ";"
    for block in re.split(r"\nClass #\d+\s+-\n", dump):
        if f"Class descriptor  : '{descriptor}'" in block:
            return block
    return None


def has_default_constructor(dump: str, cls: str) -> bool | None:
    """None: 클래스가 dex에 없음."""
    descriptor = "L" + cls.replace(".", "/") + ";"
    for block in re.split(r"\nClass #\d+\s+-\n", dump):
        if f"Class descriptor  : '{descriptor}'" in block:
            return re.search(r"name\s+: '<init>'\n\s+type\s+: '\(\)V'", block) is not None
    return None


def main() -> int:
    apk, build_tools = sys.argv[1], sys.argv[2]
    registrars = manifest_registrars(apk, build_tools)
    dump = dex_dump(apk, build_tools)
    bad = []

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
    print(f"검사 통과: {os.path.basename(apk)} — 바코드 엔진 있음, 등록기 {len(registrars)}개 생성자 있음")
    return 0


if __name__ == "__main__":
    sys.exit(main())
