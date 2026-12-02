#!/usr/bin/env python3
"""빌드한 APK를 검사해요. 문제가 있으면 1로 끝나요.

1) manifest에 적힌 ML Kit·Firebase 등록기(ComponentRegistrar)마다 빈 생성자 <init>()V가 있는지
   - ML Kit은 이 이름으로 등록기를 리플렉션으로 만들어요. R8이 생성자를 지우면 폰에서
     "Attempt to read from field ... on a null object reference"로 스캐너가 안 열려요(2026-12-02).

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
    if not registrars:
        print(f"검사 실패: {apk} manifest에 등록기가 하나도 없어요")
        return 1
    dump = dex_dump(apk, build_tools)
    bad = []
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
    print(f"검사 통과: {os.path.basename(apk)} — 등록기 {len(registrars)}개 모두 생성자 있음")
    return 0


if __name__ == "__main__":
    sys.exit(main())
