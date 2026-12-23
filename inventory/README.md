# 굳폰 재고

휴대폰 박스 라벨의 바코드를 폰으로 찍어서 입고·이동·판매·재고조사를 하는 앱이에요. 폰클의 재고 관리를 대신해요.
설계는 [`docs/superpowers/specs/2026-12-02-inventory-design.md`](../docs/superpowers/specs/2026-12-02-inventory-design.md)에 있어요.

**지금 단계: 1단계 앱(0.1.0)을 매장에서 쓰는 중, 2단계(서버·앱 0.2.0)는 만들어 두고 켜기 전.** [입고]에서 [등록]하면 번호와 라벨 사진이 우리 재고 서버(가게 PC)로 가요. [그냥 찍기(0단계 시험)]는 지금처럼 아무것도 보내지 않아요.
0.0.14부터 라벨의 모델·색상·용량 글씨를 구글 ML Kit(한국어 글씨 읽기)으로 **폰 안에서** 읽어요. 라벨 글씨 읽기는 폰 안에서 해요. [등록]한 입고의 라벨 사진만 우리 재고 서버로 가요.
다만 ML Kit이 구글에 사용 기록(성능·사용량)을 보내고, 글씨 읽기 부품은 처음 한 번 구글 플레이 서비스가 인터넷으로 내려받아요.
0.0.15는 0.0.14 시험에서 "모델 모름"으로 남은 갤럭시 라벨(폴드8의 두 줄 라벨, 한 글자 다르게 읽힌 색 이름)이 읽히게 고친 판이에요(설계 문서 6장 '라벨 글씨 인식 고치기 (0.0.15)').
1단계 앱 쓰는 법은 [`docs/1단계-앱-안내.md`](docs/1단계-앱-안내.md), 0단계 시험 방법은 [`docs/0단계-시험-안내.md`](docs/0단계-시험-안내.md)에 있어요.
2단계(판매·이동·재고조사·현황)로 올리는 순서와 쓰는 법은 [`docs/2단계-안내.md`](docs/2단계-안내.md)에 있어요.
판매 ①(제로노트 자료 매일 받기 · PC·폰 [상담] · 매장 PC 직원 로그인)을 켜는 차례와 쓰는 법은 [`docs/판매1-안내.md`](docs/판매1-안내.md)에 있어요.
판매 ②(손님 접수 → '★굳폰' 시트의 '굳폰' 탭 · [내 접수])를 켜는 차례와 쓰는 법은 [`docs/판매2-안내.md`](docs/판매2-안내.md)에 있어요.
판매 ③(서식지·견적서·안내장 인쇄 · PC [상담]의 [서식지 인쇄]·[견적서·안내장])을 켜는 차례와 쓰는 법은 [`docs/판매3-안내.md`](docs/판매3-안내.md)에 있어요.
판매 ④(단가표 · PC [상담]의 단가표 칸 · 접수의 '단가표 기준 받을 금액')를 켜는 차례와 쓰는 법은 [`docs/판매4-안내.md`](docs/판매4-안내.md)에 있어요.

## 폴더

| 폴더 | 내용 |
|---|---|
| `core/` | 공용 번호 규칙(`goodphone-core`): 바코드마다 폰클 번호 찾기(`number_of`), 번호 하나 = 한 대, IMEI 등 붙이기(참고용), 갤럭시 모델 코드, 보내는 글(`share_text`: 번호 바코드에서 나온 것과 화면이 찾은 모델 이름(라벨 글씨·이름표), 모델별 대수). 앱과 나중의 서버가 같이 써요 |
| `app/src-tauri/` | Tauri 2 안드로이드 앱(러스트) |
| `app/client/` | 앱의 재고 서버 쪽(`goodphone-client`): 로그인·초안·보내기 대기·영수증 다시 보내기·번호 찾기(러스트, 폰 없이 시험해요) |
| `app/ui/` | 앱 화면(HTML/JS). 0단계 화면은 `app.js`, 1단계 화면은 `inv/`. 화면 시험(`app/ui-test/`)은 APK에 들어가지 않아요 |
| `app/plugins/boxscan/` | 카메라 플러그인(코틀린): 찍는 화면(가이드 네모, CameraX + zxing-cpp 3.1.1), 사진 파일에서 읽기(공유·사진첩), 그림 처리(곧게 세우기·키워 읽기), 번호가 읽힌 순간의 라벨 사진 남기기, 번호와 사진 보내기, 모델 열쇠(같은 라벨 칸의 상품 바코드·갤럭시 모델 코드) 모으기와 모델 이름표(`models.txt`), 라벨 글씨 읽기(0.0.14: ML Kit 한국어를 플레이 서비스 부품으로 — 라벨 칸 자르기·글씨 풀기·앱 안 갤럭시/아이폰 표·표 모으기·같은 열쇠 박스에 붙이기·배운 이름표 `label-models.txt`) |
| `scripts/` | 빌드 준비·APK 빌드 |

## 쓸 수 있는 폰

안드로이드 7(API 24)부터 깔려요. 화면을 그리는 부품(Android System WebView, 폰에 따라 Chrome)은 **80부터** 돼요: 화면 코드가 `?.` · `??`를 써요.
이 숫자는 ui-test(`needs_webview`)가 코드에서 다시 찾아 맞춰 봐요. 더 옛것이면 `app/ui/old-webview.js`가 빈 화면 대신 업데이트하라고 알려요.
80~85에 없는 `replaceChildren`도 그 파일이 채워요. 80~83에서는 단추 사이의 틈(flex의 `gap`)만 안 보여요.

## 빌드

```bash
bash inventory/scripts/setup-android.sh   # 처음 한 번: Android SDK·NDK, 러스트 대상, tauri-cli
# 재고 서버 주소는 빌드할 때마다 넣어요(앱에 박혀요). 사장님 도메인은 공개 저장소에 적지 않아서 여기에도 시험 주소만 적어요
GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --arm64   # 64비트 앱 하나만(0.1.0 전달)
# 결과: inventory/dist/goodphone-scan-test-<버전>-64bit.apk (저장소에 올리지 않아요)
GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh           # 테스트 → release 빌드 → 시험용 키로 서명(한 파일)
GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --split   # 폰 종류별로 나눠요: -64bit.apk(대부분), -32bit.apk(아주 오래된 폰)
```

- 주소(`GOODPHONE_INV_URL`, `https://inv…` 모양)가 없거나 모양이 다르면 테스트·빌드 전에 멈춰요. 빌드 뒤 앱의 러스트 라이브러리에 그 주소가 없어도 실패해요.
- 시험용 서명 키는 `~/.goodphone/scan-test.jks`(저장소 밖)에 있어야 해요. **스크립트가 새로 만들지 않아요**: 없거나 저장소 안에 있으면 멈춰요.
  0.0.x와 같은 키여야 옛 앱 위에 깔려요(키가 바뀌면 폰에서 앱을 지우고 다시 깔아야 해서 이름표·보내기 대기를 잃어요). 비밀번호는 환경 변수(`GOODPHONE_TEST_KEYSTORE_PASS`)로만 건네요.
- 서명 뒤 `versionName`이 `tauri.conf.json`의 판과 다르면 실패해요.
- 서명한 APK는 `scripts/check-apk.py`로 검사해요: 바코드 엔진, ML Kit 등록기의 빈 생성자, 글씨 엔진이 있으면 등록기 셋과 부품 이름(`ocr_korean`),
  플러그인 명령·인자 이름. 그리고 7,400,000바이트를 넘으면 실패해요(사장님께 보내는 구글 드라이브가 한 번에 약 7.5MB까지라서요).
- **GitHub Release에 올리지 마세요.** 이 저장소의 Releases는 굳폰 통합문의 PC 프로그램 자동 업데이트에 쓰여요.
- 클라우드 환경에서 Gradle이 Maven Central에서 `429 Too Many Requests`를 받으면, `~/.gradle/init.d/`에 구글의 Maven Central 미러(`https://maven-central.storage-download.googleapis.com/maven2/`)를 먼저 쓰는 init 스크립트를 두고, `~/.gradle/gradle.properties`에 `org.gradle.workers.max=2`를 적으세요. 저장소 설정은 바꾸지 않아요.

## 테스트

```bash
cd inventory && cargo test -p goodphone-core          # 번호 규칙·라벨 묶기·모델 코드·보내는 글·보고서 이름
cd inventory && cargo test -p goodphone-client        # 로그인·초안·[등록] 본문·보내기 대기·고치기·영수증 다시 보내기(가짜 서버로)
cd inventory/app && node --test ui-test/static.test.mjs   # 화면 코드가 글을 HTML로 넣지 않는지·인라인 스크립트 없음·안내서 글
cd inventory/app && node ui-test/ui.e2e.cjs               # 화면 끝에서 끝(이미 깔린 Playwright·Chromium으로, 가짜 타우리. 설치하지 않아요)
# 코틀린 테스트는 안드로이드 빌드를 한 번 한 뒤에 돼요(build-apk.sh가 순서대로 해요)
export ANDROID_HOME=$HOME/android-sdk
cd inventory/app/src-tauri/gen/android && ./gradlew :tauri-plugin-boxscan:testDebugUnitTest   # 그림 처리·읽는 순서·좌표·음영·라벨 사진
```

- **화면까지 폰 없이 시험해요(Robolectric).** 찍는 화면의 흐름(`LiveScanActivityTest`: 번호 넣기·1초 쉬기·고치기·지우기·직접 넣기·영상에서 라벨 사진 저장·[완료] 결과),
  사진에서 읽기 화면(`PhotoImportActivityTest`), 카톡 등의 [공유]로 온 글 받기(`TextShareActivityTest`), 보내기·작은 그림 명령(`BoxScanPluginTest`: 실제로 나가는 보내기 요청).
  찍던 목록을 잃지 않는 길도 여기서 시험해요: 화면을 떠날 때·목록이 바뀔 때 임시 저장, 닫힌 화면의 목록 돌려주기,
  결과 화면이 받았다고 할 때까지 결과 파일을 지우지 않기, 앱이 켜질 때 못 받은 결과 되살리기, 깨진 파일,
  저장 공간이 없을 때(파일 쓰기가 실패하는 상황을 `ScanJson.write`에 끼워서), 목록을 건넨 뒤 그 화면이 더 쓰지 않기,
  임시 목록조차 못 적는 폰(못 적은 목록·파일로 못 쓴 [완료] 결과를 들고 있다가 건네기, 찍는 화면의 경고), 읽지 못한 파일을 숨기지 않고 알리기.
  찍는 화면이 건네는 결과의 모양을 러스트 모델이 읽는지는 `core/tests/boxscan_models.rs`에서 봐요(플러그인 모델 파일을 그대로 가져와 시험해요).
  카메라와 바코드 엔진은 폰에서만 돌아서 가짜(`ScanEngine`)를 끼워요.
- 모델·색상·용량(0.0.13): 같은 라벨 칸(`ModelLinkTest`, PC와 같이 읽는 자리 표 `ModelLinkCasesTest`, 박스 하나를 들고 비출 때 안 늦어지는지 `HoldSimTest`, 실제 라벨 사진의 읽기 기록으로 `ModelLinkToolTest`), 표 모으기(`ModelKeysTest`),
  이름표 파일(`ModelBookTest`: 깨진 줄은 `models.txt.bad`로·못 읽으면 잠그기·쓰기 실패·넣기와 바꾸기), 찍는 화면·사진에서 읽기의 모델 줄과 결과의 열쇠.
- 라벨 글씨(0.0.14): 글씨 풀기(`LabelParseTest`), 앱 안 표(`LabelTablesTest`), 한글 자모로 풀기·앞부분 편집 거리(`HangulTest`, 0.0.15: 한 글자 다르게 읽힌 색 이름 알아보기),
  표 모으기와 정확도 규칙(`LabelTrackerTest`), 이름 찾는 순서(`LabelNamesTest`),
  라벨 칸 자르기·줄 고르기(`TextLinkTest`), 한 번에 하나씩 읽기(`TextQueueTest`), 찍는 화면(`LiveTextTest`), 사진 한 장(`PhotoTextTest`),
  사진에서 읽기(`PhotoImportTextTest`), 배운 이름표(`ModelBookTest`). ML Kit은 폰에서만 돌아서 가짜 글씨 엔진을 끼워요. 실제 글씨 읽기와 부품 내려받기는 폰 시험으로 확인해요.
- 저장하는 라벨 사진(자르기·돌리기·테두리·아래 띠)은 **실제 안드로이드 그래픽 엔진**으로 픽셀까지 시험해요(`EvidenceMakerTest`).
  Robolectric은 처음 한 번 안드로이드 런타임(약 150MB)을 Maven Central에서 받아요. 거기가 막힌 환경에서는
  `ROBOLECTRIC_REPO=https://maven-central.storage-download.googleapis.com/maven2`처럼 다른 저장소를 알려 주세요.
- 실제 라벨 사진에 앱이 그리는 표시를 눈으로 보려면(사진은 저장소 밖에 두세요):
  `EVIDENCE_IN=<사진과 .reads.json 폴더> EVIDENCE_OUT=<내보낼 폴더> ./gradlew :tauri-plugin-boxscan:testDebugUnitTest --tests '*EvidenceToolTest*'`

## 실제 라벨 사진으로 미리 확인하기

앱의 바코드 엔진(zxing-cpp 3.1.1)과 같은 버전의 파이썬 패키지로, 사장님이 보낸 라벨 사진을 여기서 그대로 읽어 볼 수 있어요.
**사진에는 실제 IMEI·일련번호가 있어서 저장소에 넣지 않아요**(공개 저장소). 작업 폴더 밖에 두고 쓰세요.

```bash
python3 -m venv /tmp/zx && /tmp/zx/bin/pip install "zxing-cpp==3.1.1" pillow
/tmp/zx/bin/python -I inventory/scripts/read-label-photo.py 사진.jpg > /tmp/reads.json   # 사진 → reads JSON
cd inventory && cargo run -p goodphone-core --example analyze_json -- /tmp/reads.json       # 몇 대, 폰클 번호
```

2026-12-02 확인한 라벨: 아이폰 18 Pro(은색·검정), 갤럭시 A17(국내), 갤럭시 S947N(국내, 검은 바탕) — 모두 폰클 번호가 맞게 나왔어요.

### 앱의 그림 처리를 폰 없이 확인하기

줄 바코드는 3~4도만 기울어도, 줄 하나가 2픽셀이 안 돼도 엔진이 못 읽어요. 그래서 앱은 번호가 안 나오면 기울기를 재서
**거의 곧으면 2배로 키우고(`Luma.upscaled`), 기울었으면 곧게 세우면서 2배로(`Luma.rotated(각도, 2)`, 한 번의 표본으로)** 다시 읽어요(`readLabel`).
이 처리는 순수 코틀린이라 PC에서 돌릴 수 있어요.

```bash
# PGM(흑백) 그림 폴더에 앱 코드를 돌려 out/에 결과를 써요 → 그 결과를 같은 엔진(파이썬 zxing-cpp 3.1.1 또는 아래 C++ 도구)으로 읽어요
# out/<이름>.up2.pgm(돌리지 않고 2배) · .rs2.pgm(세우면서 2배) · .desk.pgm(세우기만) · .old2.pgm(예전 방식, 비교용) · skew.txt(잰 기울기)
cd inventory/app/src-tauri/gen/android
LUMA_IN=/tmp/pics ./gradlew :tauri-plugin-boxscan:cleanTestDebugUnitTest :tauri-plugin-boxscan:testDebugUnitTest --tests '*LumaToolTest*'
```

2026-12-02 결과(실제 라벨 사진으로 만든 그림, 앱 코드 + 같은 엔진, 틀린 번호 0):

| 그림 | 장수 | 그대로만 | 예전 순서(세운 뒤 다시 2배) | 지금 순서 |
|---|---|---|---|---|
| 곧게 든 아이폰 라벨(가는 막대) | 60 | 14 | 36 | 48 (사진은 51) |
| 손으로 든 것처럼 ±1도 + 잡음 | 120 | 42 | 86 | 106 (사진은 108) |
| 0~25도 기울인 라벨 4종 | 88 | 50 | 87 | 88 |
| 카톡 크기로 줄인 사진(0·7·15도) | 48 | 26 | 36 | 44 (아이폰 24장 중 12 → 20) |
| 가는 막대 + 0~6도 | 208 | 106 | 139 | 156 (사진은 158) |

3배로 키우는 읽기는 뺐어요. 시간은 가장 많이 쓰는데(27MP) 위 그림들에서 2배보다 더 읽힌 것이 거의 없었어요.

2026-12-23부터는 한 장을 막대 · 네모 코드 · 뒤집힌 색으로 나눠 같이 읽고(`ScanSplit.kt`), 번호는 막대에서 먼저 꺼내요(`FrameReader.kt`). 키워도 번호가 없으면
또렷하게 해서 막대만 한 번 더 읽어요. 번진 막대에서 나온 없는 번호(소문자가 섞였거나, 한 막대에서 서로 다르게 나온 것)는 버려요. 재 본 전과 후는 설계 문서(`docs/superpowers/specs/2026-12-02-inventory-design.md`의 '한 장을 나눠서 같이 읽어요')에 있어요.
폰에서 걸린 시간은 0단계 시험 화면으로 찍을 때 맨 윗줄에, 시험용으로 만든 앱이면 기록에도(`adb logcat -s boxscan`) 1초에 한 번 나와요.

### 앱이 저장한 "안 읽힌 화면"을 같은 엔진(C++)으로 읽어 보기

파이썬 패키지는 `downscaleFactor` 같은 옵션을 못 바꿔서, 앱과 같은 C++ 엔진을 빌드해 옵션별로 비교해요(0.0.10부터 앱이 안 읽힌 영상을 사진첩 "굳폰재고 시험"에 저장해요).

```bash
bash inventory/scripts/build-zxing-harness.sh /tmp/zxh                                        # 엔진 빌드(한 번)
python3 -c "from PIL import Image; Image.open('frame.jpg').convert('L').save('/tmp/f.pgm')"  # 흑백 PGM으로
/tmp/zxh/b/harness /tmp/f.pgm 1        # 지금 앱 설정(줄인 층 1/3)
/tmp/zxh/b/harness /tmp/f.pgm 1 f2     # 앱의 두 번째 읽기(줄인 층 1/2·1/4)
```
