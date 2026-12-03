# 0.0.14 라벨 글씨로 모델·색상·용량 자동 인식 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 번호를 읽을 때 그 라벨의 글씨(갤럭시 `SM-…` 줄·한글 색·용량, 아이폰 `iPhone …` 줄)를 폰 안에서 읽어 모델·색상·용량 이름을 저절로 붙이고, 틀릴 수 있으면 "모델 모름"으로 둬요.

**Architecture:** 코틀린 플러그인에 순수 함수(표·글씨 풀기·자르기·표 모으기·이름 찾기)를 두고 단위 시험으로 확인해요. ML Kit은 `TextReader` 뒤에 숨겨서 시험에서는 가짜를 끼워요.
찍는 화면은 분석 스레드에서 라벨 칸을 잘라 글씨 스레드 하나에 넘기고, 결과를 화면 스레드에서 표로 모아요. [완료] 때 폰마다 `label`을 결과 JSON에 넣고 배운 이름표에 적어요. JS는 이름 찾는 순서 ①~⑤로 보여 줘요.

**Tech Stack:** Kotlin(플러그인 `kr.goodphone.boxscan`), `com.google.android.gms:play-services-mlkit-text-recognition-korean:16.0.2`, JUnit4 + Robolectric, Rust(serde 통과 칸), JS(app.js) + Playwright UI 확인(스크래치 `uicheck`).

**Spec:** `docs/superpowers/specs/2026-12-02-inventory-design.md` 6장 '라벨 글씨로 모델·색상·용량 자동 인식 (0.0.14)' (그 위 0.0.13 블록 위에 쌓아요).

## Global Constraints

- 이름을 정하는 규칙: 값별 표, 가장 많은 값 ≥ 2표 그리고 ≥ (나머지 합 + 의심) × 3. 아는 색 = 2표, 그 밖 = 1표. 앱 표에 없는 모델은 늘 1표.
  설계 점검 뒤(Task 7b): 갤럭시 아는 색은 라벨의 용량까지 표와 같아야 해요. 앱 표에 있는 모델은 세 줄(모델·한글 색·용량)이 다 읽혀야 표가 되고, 표와 어긋나면 표 대신 의심 하나예요.
  표에 없는 모델은 모델·색·용량이 다 읽혀야 한 표(셋을 같이 모아요). 아이폰은 늘 한 표. 모델 코드와 어긋나면 의심. 줄에 모델 줄이 둘이면 표가 없어요.
- 이름 찾는 순서: ① 자기 라벨(이름표에 라벨 열쇠가 있으면 그 이름) ② 이름표 gtin ③ 같은 gtin 박스 라벨 ④ 이름표 code ⑤ 같은 code 박스 라벨 → 모델 모름.
- 라벨 열쇠: 갤럭시 `SM-` + 모델 4자 + 지역 1자 + 색 코드 2자 + 메모리 1자(예 `SM-A175NZAA`), 아이폰 부품 번호(예 `MJRP4KH/A`).
- 자르기: 1 L = 640px. 자르는 칸 갤럭시 u −0.95~+0.45, v −0.66~0.00 / 아이폰 u −1.10~+1.70, v −0.66~−0.24. 줄 칸 갤럭시 u −0.80~+0.30, v −0.60~−0.04 / 아이폰 u −0.60~+1.40, v −0.62~−0.30.
- 한 번호를 30번 읽어도 안 정해지면 그만 읽어요(정해진 번호는 10번까지 가장 나중 순서로 더 읽어요). 같은 번호는 1초 안에 다시 읽지 않아요. 한 번에 하나만 읽어요.
  글씨 읽기는 엔진이 끝날 때까지 기다려요(20초 넘으면 실패로 세요. 설계 점검 1.6 결정 — 처음 계획의 "5초 넘으면 버려요"를 바꿨어요).
- 저장소는 공개예요: 시험의 번호·IMEI·바코드는 모두 가짜. 사장님 사진·읽은 글은 스크래치 밖으로 안 나가요.
- 배달은 64비트 APK 하나(7.5MB 미만). 깃허브 릴리스는 만들지 않아요.
- 화면 글·주석은 쉬운 한국어(해요체).

## Review Focus

1. 쌓인 박스(0.62 L 간격)·옆 박스의 글씨가 이 박스 이름으로 들어오는 길 — 줄 칸 밖 줄은 버려야 해요(`TextLinkTest.neighbourLinesOutside`).
2. 색 둘이 같은 모델 코드(S931 등)로 이름을 옮길 때 색이 붙는 길 — 색을 빼야 해요(`LabelNamesTest.ambiguousCodeDropsColour`).
3. 글씨 읽기 결과가 [완료]·화면이 닫힌 뒤에 늦게 와서 앱이 꺼지는 길 — 버려야 해요(찍는 화면 통합 단계의 `finished`/`isDestroyed` 확인, `TextQueueTest.lateResultDropped`).
4. ML Kit 부품이 아직 없을 때(처음 켤 때) 화면이 멈추거나 오류로 꺼지는 길 — 0.0.13처럼 동작해야 해요(`FakeTextReader` UNAVAILABLE 시험).
5. 예전(0.0.13 이전) 결과와 0.0.13 이름표 파일 — 그대로 읽혀야 해요(`ModelBookTest.oldFileStillLoads`, UI `check-models` 예전 결과).

---

### Task 1: 앱 안 표 (`LabelTables`)

**Files:**
- Create: `inventory/app/plugins/boxscan/android/src/main/java/LabelTables.kt`
- Test: `inventory/app/plugins/boxscan/android/src/test/java/LabelTablesTest.kt`

**Interfaces:**
- Produces:
  - `data class GalaxyModel(val name: String, val colours: Map<String, String>, val storage: Map<Char, String>)`
  - `object LabelTables { fun galaxy(model5: String): GalaxyModel?; fun iphoneColours(model: String): Set<String>?; fun appleColourKo(colour: String): String; fun codeColourSure(code: String): Boolean }`
  - `model5` = 모델 4자 + 지역 1자(`A175N`). 아이폰 `model` = 라벨 표기를 대문자·빈칸 하나로(`18 PRO`, `AIR`, `16E`). 색도 대문자(`BLACK TITANIUM`).

- [ ] **Step 1: 시험 쓰기** — `galaxyNameColourStorage`(`A175N` → `갤럭시 A17`, `ZA`→`그레이`, `A`→`128GB`; `S948N` R→`1TB`), `unknownModelIsNull`(`A186N`),
  `codeColourSureOnlyWhenOneColour`(`SMA175AA` true, `SMS931EB` false(DB·LB), `SMS938AK` false(ZK·AK), `SMM156AB` false, `SMS947AV` true, 표에 없는 `SMA186AK` false, 그 모델에 없는 메모리 `SMF971EV` false),
  `iphoneColoursKnown`(`17 PRO` ⊇ `COSMIC ORANGE`, `16 PRO` ∌ `BLACK`, `18 PRO` = {BLACK, SILVER}), `appleColourKo`(`BLACK TITANIUM`→`블랙 티타늄`, `DEEP BLUE`→`딥 블루`, 모르는 `FOO BLACK`→`FOO 블랙`).
- [ ] **Step 2: 실패 확인** — `./gradlew :tauri-plugin-boxscan:testDebugUnitTest --tests 'kr.goodphone.boxscan.LabelTablesTest'` → FAIL(없는 이름).
- [ ] **Step 3: 구현** — 갤럭시 표는 스펙 '알게 된 것'과 연구 결과(모델 39개: A15·A16·A17·A18·A25·A35·A36·A37·버디3·버디4·버디5·퀀텀5·퀀텀6·와이드7·8·9·점프4·점프5(이름만)·S24·S24+·S24 울트라·S24 FE·S25·S25+·S25 엣지·S25 울트라·S25 FE·S26·S26+·S26 울트라·S26 FE·플립6·플립7·플립7 FE·플립8·폴드6·폴드7·폴드8·폴드8 울트라).
  `codeColourSure(code)`: `^SM([A-Z]\d{3})([A-Z0-9])([A-Z0-9])$`를 풀어 모델 4자가 같은 표의 모델(지역 상관없이)을 모두 보고, 그 메모리 글자를 가진 모델의 색 코드 가운데 둘째 글자가 같은 것이 정확히 하나일 때만 true.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS.
- [ ] **Step 5: 커밋** — `feat(scan): 0.0.14 앱 안 갤럭시·아이폰 표`

### Task 2: 글씨 풀기 (`LabelParse`)

**Files:**
- Create: `.../main/java/LabelParse.kt`
- Test: `.../test/java/LabelParseTest.kt`

**Interfaces:**
- Consumes: Task 1 `LabelTables`, 0.0.13 `ModelName`.
- Produces:
  - `data class TextLine(val text: String, val u: Float, val v: Float)`
  - `data class LabelText(val brand: String, val vote: String, val key: String?, val name: ModelName, val sure: Boolean)`
  - `object LabelParse { fun parse(brand: String, lines: List<TextLine>): LabelText? }` — 줄은 v, 같으면 u 순서로 이어 읽어요.

- [ ] **Step 1: 시험 쓰기** (줄은 모두 가짜 값, 번호·IMEI 없음)
  - `galaxyCarrierLabel`: [`SM-A175NZAAKOC`, `이통사용 / 그레이`, `제조연월 : 202606 (128GB)`] → vote `SM-A175NZAA`, key 같음, name (`갤럭시 A17`,`그레이`,`128GB`), sure.
  - `galaxyNoisyOcr`: [`I-S947NZVAKOD-`, `#88 / 코발트 바이올렛`, `(256GB)`] → `SM-S947NZVA`, sure; [`이 통 사 용 / 그레이`] 빈칸 섞여도 같은 색; `(12868)` → 128GB.
  - `digitLetterFixes`: `SM-AI75NZAAKOC` → `A175`; `SM-A175N2AAKOC` → 색 `ZA`.
  - `truncatedColourStillSure`: `코발트 바이올`(86%) sure, `티타늄`(S938 `ZK` 티타늄 블랙의 60%) not sure.
  - `colourMismatchNotSure`: `SM-A175NZAAKOC` + `/ 블랙` → sure=false, 색은 표의 `그레이`.
  - `skuWithoutColourLine`: SKU 줄만 → 표 색·용량으로 이름, sure=false.
  - `unknownModelNeedsSm`: `SM-A186NZKAKOC` + `/ 블랙` + `(128GB)` → name (`SM-A186N`,`블랙`,`128GB`), sure=false; `SM` 없는 `A186NZKAKOC` → null.
  - `hriIsNotSku`: [`SMA175AA1234567X`] → null.
  - `iphoneLine`: [`MJRP4KH/A iPhone 18 Pro, Black, 256GB Model A3714`] → vote `IPHONE|18 PRO|BLACK|256GB`, key `MJRP4KH/A`, name(`아이폰 18 Pro`,`블랙`,`256GB`), sure.
  - `iphoneUnknownModelNotSure`: `iPhone 19 Pro, Black, 256GB` → sure=false. `iphoneWrongColourForModel`: `iPhone 16 Pro, Black, 256GB` → sure=false.
  - `iphoneSplitLines`: 같은 줄이 두 줄(`MJRP4KH/A iPhone 18 Pro,` / `Black, 256GB Model A3714`)로 와도 같은 결과.
  - `noLabelText`: [`Product of China`] → null.
- [ ] **Step 2: 실패 확인** — `--tests 'kr.goodphone.boxscan.LabelParseTest'` → FAIL.
- [ ] **Step 3: 구현** — 갤럭시 모델 줄 정규식은 빈칸을 뺀 대문자 글에서 `(SM)?[-–—_.]?([A-Z][0-9OILSBZ]{3})([NSKL])([A-Z0-9]{2})([A-Z0-9])([A-Z0-9]{3})?`, 숫자 자리·영어 자리를 각각 고쳐 읽기(스펙 3번). 지역 뒤 색 코드는 영어로 고친 뒤 `[A-Z]{2}`여야 해요.
  색 줄: `/` 뒤 한글(빈칸 빼고 비교). 일치 = 같거나, 읽은 것이 표 이름의 앞부분이고 길이가 70% 이상. 용량 = 괄호 안 `(\d+?)(GB|TB|G8|6B|68)` + 허용 숫자.
  아이폰: `iPhone\s*((?:\d{2}[eE]?|Air|SE)(?:\s*(?:Pro\s*Max|Pro|Plus|mini))?)\s*[,.]\s*([A-Za-z()][A-Za-z() ]*?)\s*[,.]\s*(\d{2,4})\s*(GB|TB)`, 부품 `\b([A-Z0-9]{5}KH/A)\b`(O→0은 하지 않아요).
- [ ] **Step 4: 통과 확인** → PASS.
- [ ] **Step 5: 커밋** — `feat(scan): 0.0.14 라벨 글씨 풀기`

### Task 3: 라벨 칸 자르기와 줄 고르기 (`TextLink`)

**Files:**
- Create: `.../main/java/TextLink.kt`
- Test: `.../test/java/TextLinkTest.kt`

**Interfaces:**
- Consumes: `Axis`, `RawRead`, `Luma`, `phoneNumberOf` (ScanMath/Luma).
- Produces:
  - `data class Span(val u0: Float, val u1: Float, val v0: Float, val v1: Float)`; `data class TextWindow(val crop: Span, val lines: Span)`; `object TextWindows { val GALAXY: TextWindow; val IPHONE: TextWindow; fun of(brand: String): TextWindow }`; `const val TEXT_PX_PER_L = 640f`.
  - `class LumaSource(buf: java.nio.ByteBuffer, rowStride: Int, w: Int, h: Int, rotation: Int)` — `fun at(x: Float, y: Float): Int`(바로 선 좌표, 밖이면 255, 두 줄 섞기). `companion fun of(l: Luma): LumaSource`(rotation 0).
  - `fun textAxis(reads: List<RawRead>, number: String): Axis?` — 그 번호의 방향 있는 바코드(데이터매트릭스 빼고). 둘 이상이면 v가 가장 작은 것.
  - `fun windowInFrame(axis: Axis, win: TextWindow, w: Int, h: Int): Boolean` — 줄 칸 가운데 점이 영상 안인지.
  - `fun labelCrop(src: LumaSource, axis: Axis, win: TextWindow, pxPerL: Float = TEXT_PX_PER_L): Luma` — 회색조, 어두운 바탕이면 뒤집은 것.
  - `fun Luma.darkBackground(): Boolean` — p50−p5 < p95−p50.
  - `data class PixelLine(val text: String, val cx: Float, val cy: Float)`; `fun linesIn(win: TextWindow, lines: List<PixelLine>, pxPerL: Float = TEXT_PX_PER_L): List<TextLine>` — 자른 그림 좌표 → u·v, 줄 칸 안의 것만.
- [ ] **Step 1: 시험 쓰기** — `cropIsUpright`(가짜 영상에 칸 하나를 칠하고 0°·90°·180°·270° 회전 영상과 기울어진 axis에서 같은 자리에 나오는지), `cropOutsideIsWhite`, `darkBackgroundInverted`,
  `textAxisPicksUpperOfTwo`(같은 번호 줄 바코드 둘, 0.14 L 위아래), `textAxisIgnoresDataMatrix`, `neighbourLinesOutside`(v −0.80·+0.25의 줄은 빠지고 v −0.28은 남아요), `windowInFrameFalseAtEdge`.
- [ ] **Step 2: 실패 확인** — `--tests 'kr.goodphone.boxscan.TextLinkTest'` → FAIL.
- [ ] **Step 3: 구현** — u축 = axis 시작→끝 단위 벡터, v축 = 그것을 시계 방향 90°(ModelLink `inWindow`와 같은 정의). 출력 (i, j) → u = crop.u0 + (i+0.5)/px, v = crop.v0 + (j+0.5)/px → 바로 선 좌표 = 가운데 + L·(u·û + v·v̂) → `src.at`.
- [ ] **Step 4: 통과 확인** → PASS.
- [ ] **Step 5: 커밋** — `feat(scan): 0.0.14 라벨 칸 자르기와 줄 고르기`

### Task 4: 표 모으기와 읽을 번호 고르기 (`LabelTracker`)

**Files:**
- Create: `.../main/java/LabelTracker.kt`
- Test: `.../test/java/LabelTrackerTest.kt`

**Interfaces:**
- Consumes: Task 2 `LabelText`, 0.0.13 `Phone`, `misreadFix`.
- Produces: `class LabelTracker { fun see(number: String, read: LabelText?); fun settled(number: String): LabelText?; fun attempts(number: String): Int; fun wantsRead(number: String): Boolean; fun pick(visible: List<String>): String?; fun labelFor(p: Phone): LabelText?; fun report(number: String): JSONObject }`, `const val MAX_TEXT_READS = 30`. 모두 `@Synchronized`.
  - `settled`이 돌려주는 것: 이긴 값의 읽기 가운데 가장 많이 나온 이름(같으면 아는 색 쪽), key는 이긴 값의 읽기 가운데 가장 많이 나온 null 아닌 것.
- [ ] **Step 1: 시험 쓰기** — `oneSureReadSettles`, `twoPlainReadsSettle`, `onePlainReadDoesNot`, `conflictNeedsThreeToOne`(sure A 2표 + B 1표 → 안 정함, A 한 번 더 → 정함), `nullReadsCountAttemptsOnly`,
  `stopsAfterThirty`, `pickFewestAttemptsUnsettled`, `editedNumberRule`(두 글자 고침 → 읽힌 번호의 것, 다른 번호 → 고친 번호의 것만), `reportMasksLongDigits`.
- [ ] **Step 2: 실패 확인** → FAIL. **Step 3: 구현.** **Step 4: 통과** → PASS.
- [ ] **Step 5: 커밋** — `feat(scan): 0.0.14 라벨 글씨 표 모으기`

### Task 5: 이름표 바꾸기와 이름 찾는 순서 (`ModelBook`, `LabelNames`)

**Files:**
- Modify: `.../main/java/ModelBook.kt` (cleanName이 모델 코드 색을 버리지 않게, `validKey`가 라벨 열쇠도 받게, `nameOfKey(key: String): ModelName?`)
- Create: `.../main/java/LabelNames.kt`
- Test: `.../test/java/ModelBookTest.kt`(더하기), `.../test/java/LabelNamesTest.kt`

**Interfaces:**
- Consumes: Task 1 `codeColourSure`, Task 4 `LabelTracker`, 0.0.13 `Keys`, `ModelBook`.
- Produces:
  - `data class LabelName(val name: ModelName, val key: String?, val from: String)` (`own`·`gtin`·`code`), `fun LabelName?.json(): Any`.
  - `object LabelNames { fun resolve(phones: List<Phone>, own: Map<String, LabelText?>, keys: Map<String, Keys?>, learned: ModelBook?): Map<String, LabelName?>; fun lessons(phones: List<Phone>, own: Map<String, LabelText?>, keys: Map<String, Keys?>): Lessons; fun line(label: LabelName?, keys: Keys?, book: ModelBook, style: LineStyle): Pair<ModelLine, String?> }`
  - `data class Lessons(val put: Map<String, ModelName>, val drop: Set<String>)`, `fun ModelBook.learn(l: Lessons): String?`
  - `line`의 두 번째 값 = 어디서 왔는지(`라벨 글씨`·`같은 모델 박스`·`이름표`, 이름이 없으면 null).
- [ ] **Step 1: 시험 쓰기**
  - ModelBook: `codeKeyKeepsColour`, `labelKeysValid`(`SM-A175NZAA`, `MJRP4KH/A` 받고 `SM-A175N` 거절), `oldFileStillLoads`(0.0.13 글 그대로).
  - LabelNames: `ownWins`, `sameGtinInSession`, `ambiguousCodeDropsColour`(S931 `SMS931EB`), `conflictingNamesNotSpread`, `learnedBookUsedWhenNoSession`,
    `lessonsNewestAndConflictDrop`, `lineOrder`(① 라벨 열쇠 이름표 > 자기 라벨, ② 이름표 gtin > ③ 같은 gtin 라벨 > ④ 이름표 code > ⑤ 같은 code 라벨).
- [ ] **Step 2: 실패 확인** → FAIL. **Step 3: 구현.** **Step 4: 통과** → PASS(0.0.13 ModelBook 시험 가운데 "코드 열쇠는 색을 버림"을 확인하던 것은 새 규칙으로 바꿔요 — Ruling으로 적어요).
- [ ] **Step 5: 커밋** — `feat(scan): 0.0.14 라벨 이름 찾는 순서와 배운 이름표`

### Task 6: 글씨 읽기 엔진 (`TextReader`, ML Kit, 빌드 검사)

**Files:**
- Create: `.../main/java/TextReader.kt` (인터페이스 + `MlKitTextReader`)
- Modify: `inventory/app/plugins/boxscan/android/build.gradle.kts` (의존성), `.../android/consumer-rules.pro` (등록기 생성자 유지), `.../android/src/main/AndroidManifest.xml` (meta-data `com.google.mlkit.vision.DEPENDENCIES` = `ocr_korean`),
  `inventory/scripts/check-apk.py` (manifest 등록기마다 dex 빈 생성자 검사 다시), `inventory/scripts/build-apk.sh` (`--arm64`: 64비트만 서명)
- Test: `.../test/java/TextQueueTest.kt`

**Interfaces:**
- Produces:
  - `enum class TextState { READY, PREPARING, UNAVAILABLE }`
  - `interface TextReader { val state: TextState; fun prepare(); fun read(img: Luma, timeoutMs: Long): List<PixelLine>?; fun close() }` — `read`는 작업 스레드에서만, 엔진이 없으면 null.
  - `class TextQueue(reader: TextReader, executor: java.util.concurrent.Executor)` — `fun offer(number: String, crop: Luma, win: TextWindow, done: (String, List<TextLine>?) -> Unit): Boolean`(바쁘면 false), `fun close()`(그 뒤 결과는 버려요), `val reads: Int`, `val avgMs: Long`.
- [ ] **Step 1: 시험 쓰기** — `oneAtATime`, `unavailableGivesNullAndPrepares`, `lateResultDropped`(close 뒤 끝난 읽기는 done을 부르지 않아요), `timeoutCountsAsFailure`(가짜가 null).
- [ ] **Step 2: 실패 확인** → FAIL. **Step 3: 구현** — `MlKitTextReader`: `TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())`, NV21(Y=그림, UV=128) `InputImage.fromByteArray`,
  `Tasks.await(task, timeoutMs, MILLISECONDS)`, UNAVAILABLE이면 `ModuleInstall.getClient(ctx).installModules(...)`를 한 번 부탁하고 10초마다 `areModulesAvailable`로 다시 확인. 줄 = 블록의 줄 `boundingBox` 가운데.
- [ ] **Step 4: 통과** → PASS. 그리고 `cargo tauri android build --apk --split-per-abi --target aarch64`가 컴파일되는지(아래 Task 11에서 서명·검사).
- [ ] **Step 5: 커밋** — `feat(scan): 0.0.14 글씨 읽기 엔진(ML Kit, 플레이 서비스 부품)과 APK 검사`

### Task 7: 찍는 화면에 넣기 (`LiveScanActivity`)

**Files:**
- Modify: `.../main/java/LiveScanActivity.kt` (분석 스레드: 고르기·자르기·넘기기, 화면 스레드: `labels.see`, 아래 칸 줄, `resultJson`의 `label`, 보고서, [사진으로 읽기] `onSnapshot`의 글씨 읽기, [완료] 때 배운 이름표 적기), `.../main/java/ScanJson.kt`(보고서 칸)
- Test: `.../test/java/LiveTextTest.kt` (Robolectric, 가짜 `TextReader`)

**Interfaces:**
- Consumes: Task 2~6 전부.
- Produces: 결과 JSON의 폰마다 `label`(스펙 '데이터'), 보고서 `labels`·`text`.
- [ ] **Step 1: 시험 쓰기** — 가짜 reader가 정해진 줄을 돌려주게 하고, 번호 바코드가 든 프레임 두 장을 `analyze`에 넣어 `label.from == "own"`이 결과에 들어가는지(`liveLabelSettles`), 엔진 UNAVAILABLE이면 0.0.13 결과와 같고 아래 칸이 "글씨 읽기 준비 중"인지(`liveWithoutEngine`), [완료] 뒤 늦은 결과가 버려지는지(`liveLateText`).
- [ ] **Step 2~4** RED → 구현 → GREEN. 아래 칸 줄은 `LabelNames.line`(LIVE). 글씨 스레드는 `onDestroy`에서 닫아요.
- [ ] **Step 5: 커밋** — `feat(scan): 찍는 화면에서 라벨 글씨 읽기`

### Task 7b: 설계 점검 고치기 (코틀린)

설계 점검(에이전트 둘, 38가지)의 결정은 장부(`progress.md`)의 `Design check: Ruling:` 줄이에요. 여기서는 코틀린 쪽을 고쳐요. JS·러스트 쪽은 Task 9·10에 더했어요.

**Files:**
- Modify: `.../main/java/LabelParse.kt`, `LabelTracker.kt`, `LabelNames.kt`, `ModelBook.kt`, `ModelKeys.kt`(`misreadFix`에 브랜드), `TextLink.kt`(`windowInFrame` 네 귀퉁이), `TextReader.kt`, `LiveScanActivity.kt`, `PhotoText.kt`, `ScanJson.kt`, `.../android/src/main/AndroidManifest.xml`(`ACCESS_NETWORK_STATE`)
- Test: `LabelParseTest`, `LabelTrackerTest`, `LabelNamesTest`, `ModelBookTest`, `ModelKeysTest`, `TextLinkTest`, `TextQueueTest`, `LiveTextTest`, `PhotoTextTest`, `ScanJsonTest`

**Interfaces:**
- Produces:
  - `LabelText(brand, vote, key, name, sure, doubt: Boolean = false)` — `doubt` = 표와 어긋난 읽기(표 없이 의심 하나). `LabelParse.parse(brand, lines, code: String? = null)`: null = 표 없음(횟수만).
  - `fun codeAgrees(code: String, sku: String): Boolean?` (LabelTables) — 모델 코드 `SM`+모델 4자+메모리+색 둘째 글자와 라벨 `SM-`+모델 4자+지역+색 2자+메모리가 맞는지, 코드 모양이 아니면 null.
  - `LabelTracker(clock: () -> Long = SystemClock::elapsedRealtime)`: `see(number, read, lines = null, at = clock())`, `pick(visible, now = clock())`, `doubts(number)`, `givenUp(number)`, `const val CONFIRM_READS = 10`, `const val READ_GAP_MS = 1000L`, `mask(s, number)`.
  - `data class KeyName(val name: ModelName, val labelKey: String?, val sources: List<String>)`, `class LabelSet(val own: Map<String, LabelText>, val byKey: Map<String, KeyName>, val doubted: Set<String>)`,
    `LabelNames.collect(phones, own, keys, learned, doubtful: Set<String>): LabelSet`, `resolve(phones, set, keys): Map<String, LabelName?>`, `lessons(phones, set, keys, book): Lessons`.
  - `data class Lessons(val put: Map<String, ModelName>, val drop: Set<String>, val single: Map<String, ModelName> = emptyMap())` — put = 두 박스 넘게 같은 이름, single = 한 박스(적힌 이름과 다르면 지워요).
  - `ModelBook.cleanName(key, name)` — 모델 코드 열쇠는 `codeColourSure`일 때만 색을 남겨요.
  - `enum class TextState { READY, PREPARING, NEEDS_INTERNET, UNAVAILABLE }`, `TextReader.lastError: String?`, `const val TEXT_READ_CAP_MS = 20_000L`(`TEXT_TIMEOUT_MS` 대신).
  - 결과 JSON: 폰마다 `label` = 자기 라벨만 `{model, colour, capacity, key}` 또는 null, `label_doubt`, `code_one_colour`. 맨 위 `label_keys` = `{열쇠: {model, colour, capacity, label_key, sources}}`, `labels` = `{번호: {reads, votes, doubts, settled, text}}`(slim이 지워요), `text` = `{state, reads, avg_ms, photo_reads, error}`.
- [ ] **Step 1: 읽기·표 시험 쓰기** — LabelParse: `sureNeedsCapacityToo`, `contradictionIsDoubt`, `partialTableReadHasNoVote`, `newModelVotesColourAndCapacity`, `codeDisagreementIsDoubt`, `stackLinesHaveNoVote`, `numberBarcodeTextIsNotAModelLine`, `iphoneNeverSure`.
  LabelTracker: `doubtsCountAgainst`, `settledKeepsReadingThenUnsettles`, `readGapOneSecond`, `iphonePartNeedsTwoReads`, `givenUpAfterThirty`, `galaxyEditUsesTypedNumber`, `reportMasksNumberAndSerials`, `namesIgnoreSpaces`. ModelKeys: 갤럭시 고친 번호는 고친 번호의 열쇠만.
- [ ] **Step 2: 실패 확인 → 구현 → 통과 → 커밋** — `fix(scan): 라벨 글씨 표를 더 엄격하게(용량·모델 코드·쌓인 박스)`
- [ ] **Step 3: 이름·배우기 시험 쓰기** — LabelNames: `sameGtinOwnConflictIgnoresBoth`, `noCopyOntoDoubtedBox`, `noGtinCopyWhenCodeContradicts`, `lessonsNeedTwoBoxes`, `keyNamesForResult`. ModelBook: `codeKeyColourOnlyWhenOneColour`, `learnDeletesOnDisagreement`.
- [ ] **Step 4: 실패 확인 → 구현 → 통과 → 커밋** — `fix(scan): 같은 열쇠로 붙이기와 배운 이름표를 더 조심스럽게`
- [ ] **Step 5: 엔진·화면 시험 쓰기** — TextQueue: `doneBeforeSlotFrees`, `slowReadIsUsed`, `moduleNeedsInternet`. TextLink: `windowCornersMustBeInFrame`. LiveText: `needsInternetNote`, `givenUpShowsOldLine`, `resultCarriesOwnLabelAndKeyNames`(iphone 시험은 두 번 읽기로). ScanJson: `slimClearsLabelDiagnostics`(300대).
- [ ] **Step 6: 실패 확인 → 구현 → 통과 → 전체 시험 → 커밋** — `fix(scan): 글씨 엔진 기다리기·인터넷 안내·결과 칸`

### Task 8: 사진에서 읽기에 넣기 (`PhotoImportActivity`)

**Files:** Modify `.../main/java/PhotoImportActivity.kt`; Test `.../test/java/PhotoImportTextTest.kt`
- [ ] 사진마다 `PhotoText.read`(번호의 모델 코드 같이) → `LabelTracker.see`. 같은 사진(내용 해시)은 두 번 읽지 않아요. 결과 JSON은 Task 7b와 같은 칸(`label`·`label_doubt`·`code_one_colour`·`label_keys`·`labels`·`text`), 끝낼 때 배운 이름표(Task 7b `lessons`).
  글씨 읽기가 끝난 뒤에 끝내요(글씨 작업은 `shutdownNow` 말고 `shutdown`). 시험: 가짜 decoder + 가짜 reader로 `photoLabelSettlesWhenSure`, `photoPlainReadStaysUnknown`, `samePhotoTwiceReadOnce`.
- [ ] 커밋 — `feat(scan): 사진에서 읽기에도 라벨 글씨`

### Task 9: 러스트 통과 칸

**Files:** Modify `inventory/app/plugins/boxscan/src/models.rs` (`Phone.label: Option<Label>`, `Label {model, colour, capacity, key: Option<String>}`, `Phone.label_doubt`·`code_one_colour`(serde default),
`LiveScan`·`PhotoImport`의 `label_keys: Option<Map>`·`labels: Option<Value>`·`text: Option<Value>`, `Models.learned: u32`); 플러그인 `bookReply`에 `learned`, 명령 `forget_learned`(배운 이름표 지우기).
- [ ] 시험: models.rs의 serde 왕복 시험에 새 칸(없는 예전 0.0.13 JSON도 읽힘). `cargo test -p tauri-plugin-boxscan` → PASS.
- [ ] 커밋 — `feat(core): label 칸 통과`

### Task 10: 결과 화면·첫 화면 (app.js)

**Files:** Modify `inventory/app/ui/app.js`, `inventory/app/ui/index.html`(필요하면); UI 확인 스크래치 `uicheck/check-models.js`에 0.0.14 경우 더하기.
- [ ] `nameInfo(p)` = 이름 찾는 순서 ①~⑤ → `{text, state, source, fixKey}`: ① `p.label`(버린 라벨이 아니면, 이름표에 라벨 열쇠가 있으면 그 이름) ② 이름표 gtin ③ `label_doubt`가 아니면 `label_keys[gtin]`(sources 가운데 상품 바코드를 버리지 않았고 라벨을 버리지 않은 폰이 하나라도 있거나 sources가 비었으면)
  ④ 이름표 code ⑤ `label_keys[code]`(같은 규칙) → 0.0.13. 갤럭시 고친 번호는 고친 번호의 열쇠만(2.10). `keyType(key)` = code·gtin·라벨 열쇠("라벨 열쇠"로 보여요).
  `modelSummary`·`paintCard`(이름 옆 작은 출처)·`namingNeeds`(이름이 하나도 없을 때만)·`openFix`/`saveFix`: 자기 라벨 이름을 고칠 때 용량과 모델 숫자가 라벨과 같으면 라벨 열쇠로("같은 라벨 박스 모두 바뀌어요"), 다르거나 부품 번호 없는 아이폰이면 gtin·code로 적고 이 박스의 라벨을 버려요(2.4).
  `nameFields`: 코드 열쇠의 색상 칸은 `code_one_colour`일 때만(아니면 0.0.13 안내), gtin 카드에 코드 이름의 색을 미리 채우지 않아요. 첫 화면 "라벨에서 배운 이름 n개 [지우기]"(확인 뒤 `forget_learned`). 보내는 글 `buildReport`에 `text`·`labels`.
- [ ] UI 확인: `ownLabelShown`, `sameBoxShown`, `bookBeatsSameBox`, `labelKeyFix`, `misreadFixGoesToGtin`, `droppedSourceStopsCopy`, `noNamingWhenLabelled`, `codeColourFieldOnlyOneColour`, `forgetLearned`, 예전 결과 그대로.
- [ ] 커밋 — `feat(ui): 라벨 글씨 이름과 출처`

### Task 11: 문서·판 번호·빌드

**Files:** `inventory/docs/0단계-시험-안내.md`(시험 5 고쳐 쓰기), `inventory/README.md`(ML Kit이 구글에 사용 기록을 보내요 — 그림과 글씨는 폰 밖으로 안 나가요), `inventory/app/src-tauri/tauri.conf.json`·`app.js` APP_VERSION → `0.0.14`,
`inventory/scripts/check-apk.py`(글씨 엔진이 있으면 등록기 셋 — 글씨·VisionCommon·Common — 을 이름으로), `inventory/scripts/build-apk.sh`(7.5MB 넘으면 실패).
- [ ] `scripts/build-apk.sh --arm64` → `dist/goodphone-scan-test-0.0.14-64bit.apk`, 검사 통과(등록기 생성자 포함), 크기 7.5MB 미만 확인.
- [ ] 커밋 — `0.0.14: 판 번호, 시험 안내, README`
