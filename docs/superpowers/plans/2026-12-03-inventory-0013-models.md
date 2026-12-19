# 굳폰 재고 0.0.13: 모델·색상·용량 표시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 찍은 폰마다 모델·색상·용량을 보여 주고(찍는 화면 아래 칸, 목록, 결과 화면, 보내는 글), 처음 보는 모델은 결과 화면에서 한 번만 이름을 붙이게 해요.

**Architecture:** 코틀린이 프레임(또는 사진)마다 번호 바코드 기준의 "같은 라벨 칸"으로 상품 바코드를 그 폰에 붙이고(`ModelLink`), 표를 모아 정해요(`KeyTracker`).
폰마다 열쇠(`code` = 갤럭시 번호 바코드 앞부분, `gtin` = 같은 라벨의 상품 바코드)를 결과에 싣고, 폰 안 이름표(`ModelBook`, `files/models.txt`)로 이름을 찾아요.
결과 화면(JS)이 이름표를 플러그인 명령으로 읽고 고치며, 보내는 글(러스트)에 이름을 넣어요.

**Tech Stack:** Kotlin(CameraX, zxing-cpp 3.1.1, Robolectric 4.18.1 시험), Rust(goodphone-core, tauri-plugin-boxscan, serde), HTML/JS(Playwright 가짜 브리지 확인)

**Spec:** `docs/superpowers/specs/2026-12-02-inventory-design.md` 6장 '모델·색상·용량 표시 (0.0.13)', '모델 이름표', 11장

## Global Constraints

- 결과 JSON은 칸을 **더하기만** 해요. 칸의 종류는 바꾸지 않아요. 0.0.12가 적어 둔 결과(칸 없음)를 그대로 읽어야 해요.
- 코틀린 JSON → 러스트 serde 모델 → JS: 새 칸은 러스트 모델(`Read`, `Phone`, 이름표 응답)에 꼭 더해요. 안 더하면 조용히 빠져요.
- 저장소는 공개예요. 실제 일련번호·IMEI·라벨 사진·화면 사진을 넣지 않아요(시험 번호는 가짜, 상품 바코드 `8806097679431`·`0195951419190`은 이미 시험에 있는 상품 번호라 써도 돼요).
- 화면 글은 한국어 해요체. 모델이 확실하지 않으면 이름을 보여 주지 않아요("모델 모름"이 틀린 이름보다 나아요).
- 칸 값(스펙): 갤럭시 u 0.10~1.20, v −0.62~−0.02, 길이비 0.30~0.85, 상품 바코드 `880`으로 시작 / 아이폰 u 0.90~3.00, v −1.20~+0.80, 길이비 0.50~1.60, `880`으로 시작하지 않음 / 방향 차이 20° 이하 / 데이터매트릭스는 기준 아님.
- 표: 비추기 한 영상 1표, 사진 1장 2표. 가장 많은 값이 2표 이상이고 (나머지 값 + 의심)의 3배 이상이면 정해요.
- 이름표 칸: 모델(꼭, 40자) · 색상(30자) · 용량(20자), `|`·줄바꿈·탭은 빈칸으로. 이름 = "모델 색상 용량"(빈 칸 빼고 빈칸 하나로).
- GitHub Release를 만들지 않아요. 커밋 끝에 세션의 공동 작성자 줄.
- 빌드나 코틀린 변이 시험이 도는 동안에는 소스를 고치거나 커밋하지 않아요.

## Review Focus

1. **섞인 더미**(아이폰과 갤럭시 박스가 같이 보임, 같은 모델 박스가 쌓임, 나란히 놓임): 옆 박스의 상품 바코드가 붙으면 안 돼요. → Task 2 `stacked_galaxy_boxes_each_get_their_own`, `side_by_side_iphones_each_get_their_own`, `brand_guard_*`, `product_in_two_windows_links_to_neither`
2. **예전 판 결과**(0.0.12 임시 목록·못 받은 결과, 칸 없음): 그대로 뜨고 모델은 "모델 모름"(갤럭시는 분석의 모델 코드로 이름 찾기). → Task 8 `old_phone_json_without_keys_still_reads`, Task 9 확인 13
3. **이름표 파일이 깨졌거나 못 읽거나 저장 공간이 꽉 참**: 붙인 이름을 말없이 잃으면 안 돼요. 깨진 줄만 빼고 원본은 옆에 두고, 못 읽으면 고치기를 막고, 못 쓰면 그대로 두고 알려요. → Task 4 `broken_lines_are_set_aside_and_good_lines_kept`, `unreadable_file_locks_the_book`, `failed_write_keeps_the_old_book`
4. **손으로 고친 번호**: 그 라벨에서 모은 열쇠를 그대로 써요. 브랜드가 바뀌면 버려요. → Task 3 `keys_for_edited_phone_use_original_number_and_brand`
5. **한 열쇠의 이름을 고치면 그 열쇠의 폰이 모두 바뀜**: 몇 대가 바뀌는지 보여 주고, 결과 화면의 카드·요약·보내는 글이 같이 바뀌어요. → Task 9 확인 7·8

---

### Task 1: 읽는 방향(axis)을 읽은 바코드에 싣기

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/ScanMath.kt` (Axis, RawRead.axis, moved, uprightPoint; `upright`는 uprightPoint로)
- Modify: `.../ScanPipeline.kt` (unrotatePoint; `unrotate`는 unrotatePoint로; readLabel의 `add`가 점 함수를 받음)
- Modify: `.../ScanJson.kt` (`axisOf`, `toRead`가 axis 계산, `reads()`가 `"axis"` 적기)
- Modify: `.../PhotoDecoder.kt` (unscale·upright를 `moved`로)
- Modify: `.../LiveScanActivity.kt:623-626` (잘라 읽은 것: 자른 자리만큼 옮기고 바로 세우기를 `moved`로)
- Modify: `inventory/core/src/label.rs` (`Read.axis`), `inventory/core/tests/numbers.rs`, `inventory/core/tests/share.rs` (`axis: None`)
- Test: `.../test/java/ScanMathTest.kt`, `.../test/java/ScanPipelineTest.kt`, `.../test/java/BoxScanPluginTest.kt`(JSON), `inventory/core/tests/numbers.rs`

**Interfaces:**
- Produces:
  - `data class Axis(val x0: Float, val y0: Float, val x1: Float, val y1: Float)` + `val length: Float`, `val cx: Float`, `val cy: Float`(가운데), `fun map(f: (Float, Float) -> Pair<Float, Float>): Axis`
  - `data class RawRead(val raw: String, val format: String, val box: Box, val tMs: Long? = null, val axis: Axis? = null)`
  - `fun RawRead.moved(f: (Float, Float) -> Pair<Float, Float>): RawRead` — 상자는 네 귀퉁이를 옮겨 감싼 사각형, axis는 두 점을 옮김
  - `fun uprightPoint(rotation: Int, w: Int, h: Int): (Float, Float) -> Pair<Float, Float>`, `fun unrotatePoint(deg: Float, srcW: Int, srcH: Int): (Float, Float) -> Pair<Float, Float>`
  - `fun axisOf(tlx: Float, tly: Float, trx: Float, try_: Float, brx: Float, bry: Float, blx: Float, bly: Float): Axis` = (TL·BL 가운데) → (TR·BR 가운데)
  - JSON `reads[i].axis = [x0, y0, x1, y1]`(있을 때만), 러스트 `pub axis: Option<[f32; 4]>` (`#[serde(default, skip_serializing_if = "Option::is_none")]`)

- [ ] **Step 1: 실패하는 시험 쓰기**
  - `ScanMathTest.axis_follows_upright_rotation`: `RawRead("A","CODE_128",Box(100f,100f,400f,140f), axis = Axis(100f,120f,400f,120f)).moved(uprightPoint(90, 4000, 3000))` → axis `Axis(2880f,100f,2880f,400f)`, 상자는 `upright(box, 90, 4000, 3000)`과 같음. 180·270·0도도 같은 식으로.
  - `ScanMathTest.moved_box_matches_upright_for_every_rotation`: 0/90/180/270에서 `moved(uprightPoint(..)).box == upright(box, ..)`.
  - `ScanMathTest.axis_of_corners_runs_from_start_to_end`: 귀퉁이 TL(10,10) TR(110,10) BR(110,20) BL(10,20) → `Axis(10f,15f,110f,15f)`. 거꾸로 읽힌 것(TL이 오른쪽) → 방향도 거꾸로.
  - `ScanPipelineTest.read_label_maps_axis_back_like_the_box`: 2배 판에서 axis `(20,30)→(220,30)`로 읽힌 번호 → 결과 axis `(10,15)→(110,15)`. 기운 그림(곧게 세우는 판)에서는 axis 두 점이 `unrotatePoint`로 옮긴 값이고 결과 상자 안에 들어 있음.
  - `BoxScanPluginTest.reads_json_carries_axis_only_when_known`: `ScanJson.reads(listOf(axis 있는 것, 없는 것))` → 첫째 `axis` = `[x0,y0,x1,y1]`, 둘째는 `axis` 없음.
  - `numbers.rs::read_axis_is_optional`: `{"raw":..,"format":..,"bbox":[..]}` → `axis == None`; `axis` 있는 JSON → 그 값, 다시 적으면 같은 JSON.
- [ ] **Step 2: 시험이 실패하는지 확인** — 코틀린: `export ANDROID_HOME=/root/android-sdk ROBOLECTRIC_REPO=https://maven-central.storage-download.googleapis.com/maven2 && cd inventory/app/src-tauri/gen/android && ./gradlew :tauri-plugin-boxscan:testDebugUnitTest --offline -q` (컴파일 오류 = 실패), 러스트: `cd inventory && cargo test -p goodphone-core`
- [ ] **Step 3: 구현** — `upright(box,..)`·`unrotate(box,..)`는 점 함수로 다시 쓰되 결과는 그대로(기존 시험이 지켜 줘요). `readLabel`의 `add(name, found, back)`의 `back`을 점 함수로 바꾸고 `r.moved(back)`. `toRead`는 `axisOf(p.topLeft.x, …)`. 러스트 시험의 `Read { .. }` 8곳에 `axis: None`.
- [ ] **Step 4: 시험 통과 확인** (같은 명령, 코틀린 178개 + 새 시험, 러스트 52개 + 새 시험)
- [ ] **Step 5: 커밋** `feat(scan): carry each barcode's reading direction`

### Task 2: 같은 라벨 칸 (`ModelLink`)

**Files:**
- Create: `inventory/app/plugins/boxscan/android/src/main/java/ModelLink.kt`
- Test: `.../test/java/ModelLinkTest.kt`, `.../test/java/ModelLinkToolTest.kt`(평소 건너뜀: `MODELLINK_IN`에 `<이름>.reads.json`(axis 포함) 폴더 → 붙은 결과를 찍어 보여 줌. 실제 라벨은 저장소 밖 폴더만)

**Interfaces:**
- Consumes: `RawRead.axis`, `Axis`, `phoneNumberOf(raw, format)`, `RawRead.moved`
- Produces:
  - `object ModelLink { fun gtinOf(raw: String, format: String): String?; fun samsungCode(raw: String, format: String): String?; fun link(reads: List<RawRead>): FrameLinks }`
  - `data class FrameLinks(val brands: Map<String, String>, val codes: Map<String, String>, val gtins: Map<String, String>, val doubts: Set<String>)` — 키는 모두 폰 번호. `brands`는 이 프레임에 보인 번호 전부(데이터매트릭스 포함).
  - `gtinOf`: `UPC_A` 12자리 → `"0"+값`(EAN-13 검사 숫자 맞을 때), `EAN_13` 13자리(검사 숫자 맞을 때) → 그대로, 앞뒤 빈칸 무시, 나머지 null.
  - `samsungCode`: 갤럭시 줄 바코드(데이터매트릭스 아님)의 `raw.uppercase()`에서 끝 8자를 뺀 앞부분이 `SM`으로 시작하고 6자 이상이면 그것(러스트 `samsung_model_code`와 같은 규칙).

- [ ] **Step 1: 실패하는 시험 쓰기** — 시험 도우미 `placed(raw, format, anchor: RawRead, u, v, ratio, deg = 0f): RawRead`(번호 바코드의 axis 기준 u·v·길이비·각도에 놓은 바코드, 상자는 axis ± 10px). 번호는 가짜(`SQW3RT5YU8P`, `SMA175AA`+`1112223`+검사 글자, `CT85M`+`4445556`+검사 글자).
  - `iphone_product_barcode_on_its_label_is_linked` (u 1.89, v −0.21, 길이비 0.91, `UPC_A` `195951419190`) → `gtins[번호] == "0195951419190"`
  - `galaxy_product_barcode_on_its_label_is_linked` (A17 u 0.65, v −0.27, 0.53 / S947 u 0.49, v −0.30, 0.53, `8806097679431`) → 붙음, A17의 `codes == "SMA175AA"`, `CT85M…`은 code 없음
  - `stacked_galaxy_boxes_each_get_their_own` (v 방향 0.62 L 간격 두 라벨, 서로 다른 EAN) → 각자 제 것
  - `side_by_side_iphones_each_get_their_own` (u 방향 3.5 L 간격) → 각자 제 것
  - `brand_guard_galaxy_ignores_019_and_iphone_ignores_880` (칸 안에 놓아도 안 붙고 의심도 아님)
  - `product_in_two_windows_links_to_neither` → 두 번호 모두 `doubts`
  - `two_different_products_in_one_window_is_a_doubt`
  - `same_product_read_twice_in_one_window_still_links` (같은 값, 두 자리)
  - `data_matrix_is_never_an_anchor` (데이터매트릭스 기준 칸에 EAN → 안 붙음, 의심 아님, `brands`에는 번호가 있음)
  - `product_tilted_more_than_20_degrees_is_not_linked` (25° 안 붙음, 15° 붙음)
  - `window_edges` : 갤럭시 v −0.03 붙음 / −0.01 안 붙음, u 1.19 붙음 / 1.21 안 붙음, 길이비 0.29·0.86 안 붙음, 아이폰 u 0.89 안 붙음 / 0.91 붙음, v 0.79 붙음 / 0.81 안 붙음
  - `links_do_not_change_when_the_frame_is_rotated` (프레임 전체를 `moved(uprightPoint(r, W, H))`로 90·180·270 → 같은 결과)
  - `gtin_of_checks_digits_and_formats`, `samsung_code_matches_the_rust_rule`
- [ ] **Step 2: 실패 확인** (코틀린 명령, 컴파일 오류)
- [ ] **Step 3: 구현** — 파이썬 판(검증용, 저장소 밖 `S/link/assoc.py`)과 같은 계산:
  ```
  L = |anchor.axis|, (ux, uy) = 단위 방향, (cx, cy) = anchor.axis 가운데, (px, py) = 상품 axis 가운데
  du = ((px-cx)*ux + (py-cy)*uy) / L ;  dv = (-(px-cx)*uy + (py-cy)*ux) / L
  ratio = |product.axis| / L ;  ang = 상품 방향각 - 번호 방향각, (-180, 180]로
  ```
  기준: 폰 번호이고 데이터매트릭스가 아니고 axis 길이 > 1. 상품: `gtinOf != null`, axis 길이 > 1. 상품마다 칸에 든 번호 집합 → 번호마다: 그 상품 가운데 둘 이상 번호의 칸에 든 것이 있으면 의심, 아니면 값이 하나면 붙임, 둘 이상이면 의심.
- [ ] **Step 4: 통과 확인**, 그리고 실제 라벨로 맞춰 보기: 파이썬으로 `S/labels`·찍는 화면 사진의 reads(axis 포함)를 `S/modellink-in/`에 만들고 `MODELLINK_IN=… ./gradlew … --tests '*ModelLinkToolTest*'` → 파이썬 `assoc.py`와 같은 결과
- [ ] **Step 5: 커밋** `feat(scan): link product barcodes on the same label`

### Task 3: 표 모으기 (`KeyTracker`)

**Files:**
- Create: `.../main/java/ModelKeys.kt`
- Test: `.../test/java/ModelKeysTest.kt`

**Interfaces:**
- Consumes: `ModelLink.link`, `FrameLinks`, `Phone`
- Produces:
  - `data class Keys(val brand: String, val code: String?, val gtin: String?, val doubt: Boolean)`
  - `class KeyTracker { fun see(reads: List<RawRead>, weight: Int): Set<String>; fun keys(number: String): Keys? }` — `see`는 열쇠(`code`·`gtin`·`doubt`)가 바뀐 번호들을 돌려줘요
  - `fun KeyTracker.keysFor(p: Phone): Keys?` = `keys(p.original ?: p.number)`이고 브랜드가 같을 때만
  - `const val FRAME_WEIGHT = 1`, `const val PHOTO_WEIGHT = 2`
  - 정하기: 값별 표, 의심 표. 가장 많은 값 `top`이 `top >= 2 && top >= 3 * (다른 값 표 합 + 의심 표)`이면 `gtin = 그 값`. `doubt = gtin == null && 의심 > 0 && 의심 >= (가장 많은 값의 표, 없으면 0)`. `code`는 처음 본 것을 지켜요.
- [ ] **Step 1: 실패하는 시험** — `two_frames_decide_one_does_not`, `one_photo_decides`, `three_to_one_decides_two_to_one_does_not`, `doubts_block_and_can_revoke`(2표로 정한 뒤 의심 1표 → 풀림), `code_comes_from_any_line_barcode_of_that_number`(처음엔 데이터매트릭스만), `see_reports_only_numbers_whose_keys_changed`, `keys_for_edited_phone_use_original_number_and_brand`, `doubt_flag_only_when_doubts_dominate`
- [ ] **Step 2: 실패 확인** · **Step 3: 구현** · **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(scan): decide each phone's product barcode by votes`

### Task 4: 이름표 (`ModelBook`)

**Files:**
- Create: `.../main/java/ModelBook.kt`
- Test: `.../test/java/ModelBookTest.kt` (JUnit + TemporaryFolder, 안드로이드 없이)

**Interfaces:**
- Consumes: `Keys`
- Produces:
  - `data class ModelName(val model: String, val colour: String = "", val capacity: String = "") { val text: String }` — 빈 칸 빼고 빈칸 하나로 이어 붙임
  - `enum class ModelState { NAMED, NEW, DOUBT, UNKNOWN }`, `enum class LineStyle { LIVE, PHOTO, SHORT }`, `data class ModelLine(val text: String, val state: ModelState)`
  - `class ModelBook` — `companion object { fun load(file: File, repair: Boolean): ModelBook; fun validKey(key: String): Boolean; fun clean(s: String, max: Int): String; const val MODEL_MAX = 40; const val COLOUR_MAX = 30; const val CAPACITY_MAX = 20; const val IMPORT_MAX_LINES = 5000; const val HEADER = "# 굳폰 재고 모델 이름표 (열쇠 | 모델 | 색상 | 용량)" }`
  - `val entries: Map<String, ModelName>`(넣은 순서), `val bad: Boolean`(깨진 줄이 있어 원본을 `models.txt.bad`로 남김), `val locked: Boolean`(파일을 못 읽음 → 고치기 거절)
  - `fun nameOf(keys: Keys?): ModelName?` (`code` 먼저, 없으면 `gtin`), `fun keyFor(keys: Keys?): String?` (이름이 있으면 그 이름을 준 열쇠, 없으면 `code ?: gtin`)
  - `fun put(key: String, name: ModelName): String?`, `fun remove(key: String): String?` (null = 됨, 아니면 까닭)
  - `fun exportText(): String` (HEADER + 한 줄에 `열쇠 | 모델 | 색상 | 용량`), `fun importText(text: String): ImportOutcome` — `data class ImportOutcome(val added: Int, val changed: Int, val same: Int, val skipped: Int, val error: String? = null)`
  - `fun line(keys: Keys?, style: LineStyle): ModelLine`
  - 파일 = `exportText()` 그대로(UTF-8), 임시 파일에 다 쓰고 이름 바꾸기(`internal var write: (File, String) -> Unit` 끼울 자리)
  - 열쇠: 대문자로 바꾼 뒤 `^SM[A-Z0-9]{4,10}$` 또는 EAN-13 검사가 맞는 13자리
- 글(스펙, 그대로):

  | 상태 | LIVE | PHOTO | SHORT |
  |---|---|---|---|
  | NAMED | 이름 | 이름 | 이름 |
  | NEW | 처음 보는 모델 · [완료] 뒤에 이름을 한 번만 붙여 주세요 | 처음 보는 모델 · 결과 화면에서 이름을 붙여 주세요 | 처음 보는 모델 |
  | DOUBT | 모델을 정하지 못했어요 · 옆 박스와 떨어뜨려 비춰 주세요 | 모델을 정하지 못했어요(옆 박스 바코드와 헷갈려요) | 모델 정하지 못함 |
  | UNKNOWN | 모델 아직 모름 · 라벨 오른쪽 위 상품 바코드도 비춰 주세요 | 모델 모름(상품 바코드가 안 보여요) | 모델 모름 |

  상태: 이름이 있으면 NAMED, 열쇠가 있으면 NEW, `doubt`면 DOUBT, 아니면 UNKNOWN. 거절 까닭: 모델 빈칸 "모델 이름을 적어 주세요", 열쇠 "열쇠가 맞지 않아요", 잠김 "이름표 파일을 읽지 못해서 지금은 고칠 수 없어요. 앱을 완전히 껐다가 다시 켜 주세요", 쓰기 실패 "이름표를 저장하지 못했어요. 폰의 저장 공간을 확인해 주세요".
- [ ] **Step 1: 실패하는 시험** — `put_then_load_round_trips`(한글), `fields_are_cleaned_and_limited`, `keys_must_be_a_samsung_code_or_a_valid_gtin`, `name_lookup_prefers_code_then_gtin`, `export_then_import_gives_the_same_book`, `import_counts_added_changed_same_and_skipped`(머리줄·`#` 줄·빈 줄은 안 셈), `import_refuses_too_many_lines`, `broken_lines_are_set_aside_and_good_lines_kept`(repair=true만 `.bad`를 남김, repair=false는 파일을 안 건드림), `unreadable_file_locks_the_book`(파일 자리에 폴더), `failed_write_keeps_the_old_book`(메모리·파일 그대로), `line_texts_for_each_state_and_style`
- [ ] **Step 2: 실패 확인** · **Step 3: 구현** · **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(scan): phone-side model name table`

### Task 5: 이름표 명령 (플러그인 코틀린 + 러스트)

**Files:**
- Modify: `.../main/java/BoxScanPlugin.kt` (`ModelArgs`, `ImportArgs`, `models`, `setModel`, `importModels`, `bookWorker`)
- Modify: `inventory/app/plugins/boxscan/src/{models.rs, commands.rs, mobile.rs, desktop.rs, lib.rs}`, `build.rs`, `permissions/default.toml`, 새 `permissions/autogenerated/commands/{models,set_model,import_models}.toml`(빌드가 만든 것을 커밋)
- Test: `.../test/java/BoxScanPluginTest.kt`, `inventory/core/tests/boxscan_models.rs`

**Interfaces:**
- Consumes: `ModelBook`
- Produces (JS가 부름):
  - `plugin:boxscan|models` → `{entries: [{key, model, colour, capacity}], bad, locked, text, added: 0, changed: 0, same: 0, skipped: 0}`
  - `plugin:boxscan|set_model {key, model, colour, capacity}` → 같은 모양(모델이 빈칸이면 그 열쇠를 지움), 거절이면 까닭 글
  - `plugin:boxscan|import_models {text}` → 같은 모양 + 센 수
  - 러스트: `ModelEntry {key, model, colour, capacity}`, `Models {entries, bad, locked, text, added, changed, same, skipped}`(`#[serde(default)]`), `ModelRequest`, `ImportModelsRequest`
  - 파일: `File(activity.filesDir, "models.txt")`, 명령마다 `ModelBook.load(file, repair = true)`(단일 작업 스레드)
- [ ] **Step 1: 실패하는 시험** — `BoxScanPluginTest.book_commands_round_trip`(set → models에 보임, 빈 모델로 지움), `book_import_reports_counts`, `book_command_rejects_bad_key_with_reason`; `boxscan_models.rs::models_reply_reads_with_defaults`
- [ ] **Step 2: 실패 확인** · **Step 3: 구현**(명령 이름은 코틀린 camelCase `setModel`/`importModels`, 러스트·JS는 snake_case) · **Step 4: 통과 확인** + `cargo check --target aarch64-linux-android -p tauri-plugin-boxscan`
- [ ] **Step 5: 커밋** `feat(plugin): commands to read, change and import the model table`

### Task 6: 찍는 화면에 모델 보이기

**Files:**
- Modify: `.../main/java/LiveScanActivity.kt` (KeyTracker, ModelBook, 아래 칸 줄, 목록 줄, 사진 2표, 결과·임시 목록의 열쇠)
- Test: `.../test/java/LiveScanActivityTest.kt`

**Interfaces:**
- Consumes: `KeyTracker`, `keysFor`, `ModelBook.load(file, repair = false)`, `ModelBook.line`
- Produces: 결과·임시 목록 JSON `phones[i].code`(문자열|null), `.gtin`(문자열|null), `.doubt`(bool). `ListSnapshot`에 `keys: Map<String, Keys?>`(폰 번호 → 열쇠, 화면 스레드에서 만듦).
- 아래 칸: `latestHow` = 자동·사진 폰은 `line(keys, LIVE).text`(이름이면 진한 글씨), 직접 폰은 "직접 넣었어요", 고친 폰은 "고쳤어요 (읽힌 번호 …)", 이름이 있으면 뒤에 ` · 이름`. 최대 2줄. 목록 줄: 번호 아래에 `line(keys, SHORT)`와 "…에서 읽음".
- `onFrame`·`onSnapshot`은 맨 앞에서 `keys.see(found, FRAME_WEIGHT / PHOTO_WEIGHT)`. 바뀐 번호가 목록의 폰이면 `listChanged()`·`render()`.
- [ ] **Step 1: 실패하는 시험** — `galaxy_code_shows_the_name_from_the_book`, `new_key_asks_to_name_it_after_done`, `iphone_gets_its_model_after_two_frames`, `neighbour_product_barcode_is_not_taken`, `snapshot_photo_counts_twice`, `result_json_carries_code_gtin_and_doubt`, `deciding_a_model_writes_the_draft_again`, `list_rows_show_the_model`, `manual_phone_does_not_ask_for_the_product_barcode`. (기존 "…에서 읽었어요" 시험은 목록 줄로 옮겨 고쳐요.)
- [ ] **Step 2: 실패 확인** · **Step 3: 구현** · **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(scan): show model, colour and capacity while scanning`

### Task 7: 사진에서 읽기에 모델 보이기

**Files:**
- Modify: `.../main/java/PhotoImportActivity.kt`
- Test: `.../test/java/PhotoImportActivityTest.kt`

**Interfaces:**
- Consumes: Task 3·4·6과 같음. 사진 1장마다 `keys.see(reads, PHOTO_WEIGHT)` 뒤에 폰을 넣어요. 줄 = `line(keys, PHOTO)`. 결과 `phones[i]`에 `code`·`gtin`·`doubt`.
- [ ] **Step 1: 실패하는 시험** — `photo_rows_show_model_names`, `import_result_phones_carry_keys`
- [ ] **Step 2~4** · **Step 5: 커밋** `feat(import): show models for phones read from photos`

### Task 8: 보내는 글과 결과 모델(러스트)

**Files:**
- Modify: `inventory/core/src/share.rs`, `inventory/app/plugins/boxscan/src/models.rs`(`Phone.code`, `.gtin`, `.doubt`), `inventory/app/src-tauri/src/lib.rs`(설명 글만)
- Test: `inventory/core/tests/share.rs`, `inventory/core/tests/boxscan_models.rs`

**Interfaces:**
- Produces: `Listed { brand, number, source, original, #[serde(default)] name: Option<String>, #[serde(default)] code: Option<String> }`
  - 줄: 이름이 있으면 ` · 이름`, 없으면 0.0.12처럼 ` · 모델 코드`(`Listed.code` 먼저, 없으면 분석의 code), 둘 다 없으면 번호만
  - 이름이 하나라도 있으면 둘째 줄: `모델별 · 이름 n대 · 이름 n대 · 모델 모름 n대`(많은 순, 같으면 먼저 나온 순, 이름 없는 폰은 "모델 모름"으로 묶음)
- [ ] **Step 1: 실패하는 시험** — `share.rs::names_replace_codes_and_summary_counts_models`, `share.rs::code_from_the_phone_is_used_without_analysis`, `share.rs::without_names_the_0012_text_is_unchanged`(기존 시험 그대로 통과), `boxscan_models.rs::old_phone_json_without_keys_still_reads`, `boxscan_models.rs::phone_keys_round_trip`
- [ ] **Step 2~4** · **Step 5: 커밋** `feat(share): model names in the sent list`

### Task 9: 결과 화면·첫 화면(JS)

**Files:**
- Modify: `inventory/app/ui/app.js`, `inventory/app/ui/index.html`, `inventory/app/ui/style.css`
- Test(저장소 밖, 가짜 브리지): `S/uicheck/check-models.js` 새로, `check-recover.js`·`check.js`·`check-batch.js`의 가짜에 `plugin:boxscan|models` 빈 이름표 답 추가

**Interfaces:**
- Consumes: Task 5 명령, Task 6·7 `phones[i].code/gtin/doubt`, Task 8 `share_text`의 `name`·`code`
- Produces(화면): `#sum-models`(`#sum-ident` 자리), `#naming`(이름 붙이기, `#units` 위), 카드의 `.model`, 첫 화면 `#book`(`#book-line`, `#btn-book-view`, `#btn-book-send`, `#btn-book-import`, `#book-list`, `#book-import`, `#book-msg`)
- 규칙: 열쇠 = `p.code || 분석 unit.code`(예전 결과), `p.gtin`. 이름 = 이름표[code] ?? 이름표[gtin]. 상태와 글은 Task 4 표의 SHORT와 같아요. 이름 붙이기 칸 하나 = 열쇠 하나(처음 나온 폰 순서): 라벨 사진(그 열쇠의 폰 가운데 사진 있는 첫 폰), "열쇠 … · n대", 갤럭시 코드면 "갤럭시 모델 코드", 상품 바코드면 "라벨 상품 바코드 아래 숫자와 같아요", 입력 3개(모델·색상은 이름표에 있는 값으로 `datalist`), 용량 단추 `64GB 128GB 256GB 512GB 1TB`, [저장]. [이름 고치기]는 이름을 준 열쇠를 고치고 "같은 모델 n대가 모두 바뀌어요"를 보여 줘요. 저장하면 요약·이름 붙이기·카드만 다시 그려요(사진을 다시 불러오지 않게).
- [ ] **Step 1: 실패하는 확인 쓰기(check-models.js)** — 1 결과 화면 요약에 모델별 대수, 2 처음 보는 열쇠마다 이름 붙이기 칸 하나(같은 열쇠 두 대 → 칸 하나 "2대"), 3 저장 → `set_model` 인자, 칸이 사라지고 카드·요약에 이름, 4 빈 모델 저장 → 까닭 글, `set_model` 안 부름, 5 거절 → 까닭 글 그대로, 6 용량 단추 → 입력 칸, 7 [이름 고치기] → 이름을 준 열쇠로 `set_model`, "n대" 글, 8 고친 뒤 보내는 글(`share_text`)의 `name`이 새 이름, 9 의심 폰 → "모델 정하지 못함", 열쇠 없는 폰 → "모델 모름", 10 첫 화면 "모델 이름표 n개", [이름표 보기] 목록·[지우기], 11 [이름표 보내기] → `share`에 `text`·`copy: true`, 12 [이름표 넣기] → `import_models` 센 수 글, 13 예전 결과(칸 없음)·갤럭시 분석 code로 이름, 14 이름표를 못 불러옴 → 결과는 그대로 뜨고 알림, 15 bad·locked 알림 글, 16 보고서에 `models` 칸
- [ ] **Step 2: 실패 확인** `cd S/uicheck && node check-models.js /home/user/goodphone-update/inventory/app/ui S/uicheck` (모두 FAIL)
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `check-models.js`, `check-recover.js`(71), `check.js`, `check-batch.js` 모두 통과, 360px 화면 사진을 눈으로 확인
- [ ] **Step 5: 커밋** `feat(ui): name models once and show them on the result`

### Task 10: 확인·문서·판 번호·빌드·전달

**Files:**
- Modify: 스펙(바뀐 결정), `inventory/docs/0단계-시험-안내.md`(모델 이름 붙이기), `inventory/app/ui/app.js`(`APP_VERSION = '0.0.13'`), `inventory/app/src-tauri/tauri.conf.json`(`0.0.13`)
- [ ] **Step 1:** 변이 시험(코틀린 `S/mutants/run.py`: 칸 경계·브랜드 거름·의심 규칙·3배 규칙·코드 우선·잠김·깨진 줄, JS `S/ui-mut/run.py`: 상태 글·열쇠 고르기·이름 붙이기 칸 묶기) — 살아남은 것은 시험을 더하거나 같은 동작임을 적어요
- [ ] **Step 2:** 독립 점검(워크플로, 읽기 전용 사본): 틀린 모델이 보이는 경우, 이름표 잃는 경우, 예전 결과
- [ ] **Step 3:** 문서·판 번호 → 커밋 → 빌드 `bash inventory/scripts/build-apk.sh --split`(백그라운드, 로그 `S/build-0.0.13.log`) → check-apk → 드라이브 올리기 → 사장님 보고 → 0.0.12 파일 휴지통(마지막)
