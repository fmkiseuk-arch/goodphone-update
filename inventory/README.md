# 굳폰 재고

휴대폰 박스 라벨의 바코드를 폰으로 찍어서 입고·이동·판매·재고조사를 하는 앱이에요. 폰클의 재고 관리를 대신해요.
설계는 [`docs/superpowers/specs/2026-12-02-inventory-design.md`](../docs/superpowers/specs/2026-12-02-inventory-design.md)에 있어요.

**지금 단계: 0단계 시험 앱.** 바코드가 얼마나 잘 읽히는지만 확인해요. 서버와 통신하지 않아요.
사장님 시험 방법은 [`docs/0단계-시험-안내.md`](docs/0단계-시험-안내.md)에 있어요.

## 폴더

| 폴더 | 내용 |
|---|---|
| `core/` | 공용 번호 규칙(`goodphone-core`): 바코드마다 폰클 번호 찾기(`number_of`), 번호 하나 = 한 대, IMEI 등 붙이기. 앱과 나중의 서버가 같이 써요 |
| `app/src-tauri/` | Tauri 2 안드로이드 앱(러스트) |
| `app/ui/` | 앱 화면(HTML/JS) |
| `app/plugins/boxscan/` | 카메라 플러그인(코틀린): 한 장 찍기·훑기(CameraX + zxing-cpp 3.1.1), 결과 공유 |
| `scripts/` | 빌드 준비·APK 빌드 |

## 빌드

```bash
bash inventory/scripts/setup-android.sh   # 처음 한 번: Android SDK·NDK, 러스트 대상, tauri-cli
bash inventory/scripts/build-apk.sh       # 테스트 → release 빌드 → 시험용 키로 서명
# 결과: inventory/dist/goodphone-scan-test-<버전>.apk (저장소에 올리지 않아요)
bash inventory/scripts/build-apk.sh --split   # 폰 종류별로 나눠요: -64bit.apk(대부분), -32bit.apk(아주 오래된 폰). 파일 하나가 7MB 안쪽
```

- 시험용 서명 키는 `~/.goodphone/scan-test.jks`에 처음 빌드할 때 만들어져요(저장소 밖). 키가 바뀌면 폰에서 앱을 지우고 다시 깔아야 해요.
- **GitHub Release에 올리지 마세요.** 이 저장소의 Releases는 굳폰 통합문의 PC 프로그램 자동 업데이트에 쓰여요.
- 클라우드 환경에서 Gradle이 Maven Central에서 `429 Too Many Requests`를 받으면, `~/.gradle/init.d/`에 구글의 Maven Central 미러(`https://maven-central.storage-download.googleapis.com/maven2/`)를 먼저 쓰는 init 스크립트를 두고, `~/.gradle/gradle.properties`에 `org.gradle.workers.max=2`를 적으세요. 저장소 설정은 바꾸지 않아요.

## 테스트

```bash
cd inventory && cargo test -p goodphone-core          # 번호 규칙·라벨 묶기·보고서 이름
# 코틀린 테스트는 안드로이드 빌드를 한 번 한 뒤에 돼요(build-apk.sh가 순서대로 해요)
export ANDROID_HOME=$HOME/android-sdk
cd inventory/app/src-tauri/gen/android && ./gradlew :tauri-plugin-boxscan:testDebugUnitTest   # 조각 나누기·좌표·훑기 필터·방향
```

## 실제 라벨 사진으로 미리 확인하기

앱의 바코드 엔진(zxing-cpp 3.1.1)과 같은 버전의 파이썬 패키지로, 사장님이 보낸 라벨 사진을 여기서 그대로 읽어 볼 수 있어요.
**사진에는 실제 IMEI·일련번호가 있어서 저장소에 넣지 않아요**(공개 저장소). 작업 폴더 밖에 두고 쓰세요.

```bash
python3 -m venv /tmp/zx && /tmp/zx/bin/pip install "zxing-cpp==3.1.1" pillow
/tmp/zx/bin/python -I inventory/scripts/read-label-photo.py 사진.jpg > /tmp/reads.json   # 사진 → reads JSON
cd inventory && cargo run -p goodphone-core --example analyze_json -- /tmp/reads.json       # 몇 대, 폰클 번호
```

2026-12-02 확인한 라벨: 아이폰 18 Pro(은색·검정), 갤럭시 A17(국내), 갤럭시 S947N(국내, 검은 바탕) — 모두 폰클 번호가 맞게 나왔어요.

### 앱이 저장한 "안 읽힌 화면"을 같은 엔진(C++)으로 읽어 보기

파이썬 패키지는 `downscaleFactor` 같은 옵션을 못 바꿔서, 앱과 같은 C++ 엔진을 빌드해 옵션별로 비교해요(0.0.10부터 앱이 안 읽힌 영상을 사진첩 "굳폰재고 시험"에 저장해요).

```bash
bash inventory/scripts/build-zxing-harness.sh /tmp/zxh                                        # 엔진 빌드(한 번)
python3 -c "from PIL import Image; Image.open('frame.jpg').convert('L').save('/tmp/f.pgm')"  # 흑백 PGM으로
/tmp/zxh/b/harness /tmp/f.pgm 1        # 지금 앱 설정(줄인 층 1/3)
/tmp/zxh/b/harness /tmp/f.pgm 1 f2     # 앱의 두 번째 읽기(줄인 층 1/2·1/4)
```
