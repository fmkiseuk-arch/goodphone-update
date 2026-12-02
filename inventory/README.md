# 굳폰 재고

휴대폰 박스 라벨의 바코드를 폰으로 찍어서 입고·이동·판매·재고조사를 하는 앱이에요. 폰클의 재고 관리를 대신해요.
설계는 [`docs/superpowers/specs/2026-12-02-inventory-design.md`](../docs/superpowers/specs/2026-12-02-inventory-design.md)에 있어요.

**지금 단계: 0단계 시험 앱.** 바코드가 얼마나 잘 읽히는지만 확인해요. 서버와 통신하지 않아요.
사장님 시험 방법은 [`docs/0단계-시험-안내.md`](docs/0단계-시험-안내.md)에 있어요.

## 폴더

| 폴더 | 내용 |
|---|---|
| `core/` | 공용 번호 규칙(`goodphone-core`): IMEI·Luhn, 아이폰/갤럭시 구분, 라벨 묶기, 대표 번호. 앱과 나중의 서버가 같이 써요 |
| `app/src-tauri/` | Tauri 2 안드로이드 앱(러스트) |
| `app/ui/` | 앱 화면(HTML/JS) |
| `app/plugins/boxscan/` | 카메라 플러그인(코틀린): 한 장 찍기·훑기(CameraX + ML Kit), 결과 공유 |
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
