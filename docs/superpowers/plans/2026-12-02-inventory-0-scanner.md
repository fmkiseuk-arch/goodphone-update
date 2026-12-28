# 굳폰 재고 0단계: 스캐너 확인 앱 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사장님이 안드로이드 폰에 깔아서 실제 휴대폰 박스 라벨을 찍어 보는 시험용 앱(APK)을 만들어요. 이 앱으로 바코드가 얼마나 빨리, 얼마나 잘 읽히는지, 라벨에 무엇이 들어 있는지, 갤럭시 7자리 번호가 IMEI 뒤 7자리인지 확인해요. 이 앱이 그대로 굳폰 재고 앱의 뼈대가 돼요.

**Architecture:** 러스트 작업 공간 `inventory/` 안에 세 부분을 둬요.
- 공용 번호 규칙 크레이트 `goodphone-core`: 분류, Luhn, 라벨 묶기, 한 대 추정. 서버도 나중에 같이 써요.
- Tauri 2 안드로이드 앱 `inventory/app`
- 코틀린 카메라 플러그인 `tauri-plugin-boxscan`: CameraX + ML Kit

화면은 순수 HTML/JS예요. 결과는 JSON 보고서와 사진으로 저장하고, 공유 버튼으로 카톡 등에 보내요.

**Tech Stack:** Rust 1.97(edition 2021), Tauri 2.x(`tauri`, `tauri-cli`, `tauri-build`, `tauri-plugin`), serde/serde_json, Kotlin, CameraX 1.4.x, ML Kit `com.google.mlkit:barcode-scanning:17.3.0`(기기 안 모델, 인터넷 없이), Android SDK 35 / NDK r27, JUnit4

**Spec:** `docs/superpowers/specs/2026-12-02-inventory-design.md` (특히 6장 스캐너, 9장 0단계)

## 전체 계획 목록 (이 문서는 계획 1)

1. **0단계 스캐너 확인 앱** ← 이 문서
2. 서버 기본: 기록·상태 표, 출퇴근 연결, 로그인·기기 등록, 입고 + 자동 검사 + 개통실 확인, 번호 찾기 + 앱 입고 화면
3. 이동(출고·회수), 판매(개통)·고객분출·반품·분실, 재고조사 (서버 + 앱)
4. PC 화면, 폰클 엑셀 가져오기·엑셀대량입고 파일, 카톡 보내기, 텔레그램 알림, 판매 장부 대조
5. 운영 배포(서버·백업·Play 내부 테스트)와 한 매장 시범 운영

계획 2는 계획 1의 결과(실제 라벨 보고서)를 테스트 자료로 써요.

## Global Constraints

- 저장소: 이 저장소의 `inventory/` 폴더(출퇴근 앱의 `attendance/`처럼). 새 저장소를 만들지 않아요.
- **GitHub Release를 만들지 마세요.** 이 저장소 Releases는 굳폰 통합문의 PC 프로그램 자동 업데이트(`releases/latest`)에 쓰여요. 시험 APK는 채팅으로 사장님께 보내요(Task 5).
- 화면 글은 한국어 해요체, 쉬운 말(출퇴근 앱과 같게). 예: "박스 라벨에 비춰 주세요".
- 안드로이드 최소 버전: minSdk 24(Android 7.0). Task 5에서 가장 오래된 업무폰의 버전을 확인해요. 24보다 낮으면 멈추고 사장님께 알려요.
- 빌드 대상: arm64(`aarch64`)와 32비트 ARM(`armv7`) 둘 다. 구형 갤럭시에 32비트 안드로이드가 있을 수 있어요.
- ML Kit은 **번들 모델**(`barcode-scanning`)을 써요. `play-services-mlkit-barcode-scanning`(내려받는 모델)은 쓰지 않아요. 처음 켤 때 인터넷이 없어도 돼야 해요.
- 읽을 바코드 형식: CODE_128, CODE_39, EAN_13, UPC_A, DATA_MATRIX, QR_CODE.
- 이 앱은 서버와 통신하지 않아요. 손님 정보는 다루지 않아요.
- 시험 앱 패키지 이름: `kr.goodphone.inventory`, 앱 이름: `굳폰 재고(시험)`.
- 커밋 메시지 끝에는 세션의 공동 작성자 줄을 붙여요.

## Review Focus

1. **박스에 붙은 다른 바코드**(택배 송장, 박스의 QR, 액세서리 EAN)가 사진에 같이 찍혀도 한 대로 세면 안 돼요. 라벨 묶음에 IMEI도 일련번호도 없으면 "폰 라벨 아님"으로 따로 보여 줘요. → Task 1 `ignores_group_without_phone_numbers`
2. **같은 라벨이 겹친 조각이나 연속 프레임에서 두 번 읽혀도** 한 번만 세야 해요. → Task 1 `dedupes_same_raw_value`, Task 3 `Dedup` 테스트
3. **나란히 놓인 두 박스의 라벨**이 한 대로 합쳐지면 안 돼요. 한 묶음에 서로 다른 일련번호가 2개 이상이면 문제로 표시해요. → Task 1 `splits_two_stacked_labels`, `flags_group_with_two_serials`
4. **15자리인데 Luhn이 안 맞는 숫자**(잘못 읽힘)는 IMEI로 받아들이지 말고 문제로 표시해요. → Task 1 `rejects_imei_with_bad_check_digit`
5. **오래된 폰에서 고화질 사진**을 조각낼 때 메모리가 모자라 꺼지면 안 돼요. 조각 하나는 4,000,000픽셀 이하로 줄여서 읽어요. 카메라 권한을 거절하면 "카메라를 허용해 주세요" 안내가 떠야 해요. → Task 3 `tile_never_exceeds_max_pixels`, Task 5 기기 확인 목록

---

### Task 1: 공용 번호 규칙 크레이트 `goodphone-core`

**Files:**
- Create: `inventory/Cargo.toml` (workspace: members `core`, `app/src-tauri`)
- Create: `inventory/.gitignore` (`target/`, `app/src-tauri/gen/android/**/build/`, `app/src-tauri/gen/android/.gradle/`, `dist/`)
- Create: `inventory/core/Cargo.toml` (package `goodphone-core`, deps: `serde` with derive)
- Create: `inventory/core/src/lib.rs` (pub mod 선언과 re-export)
- Create: `inventory/core/src/codes.rs` (분류·검증)
- Create: `inventory/core/src/label.rs` (라벨 묶기·한 대 추정)
- Test: `inventory/core/tests/codes.rs`, `inventory/core/tests/label.rs`

**Interfaces:**
- Produces (Task 4와 계획 2가 써요):
  - `pub fn luhn_ok(digits: &str) -> bool`
  - `pub fn ean13_ok(digits: &str) -> bool`
  - `pub fn galaxy_rep_no(imei: &str) -> Option<String>`: 올바른 IMEI면 뒤 7자리
  - `#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)] pub enum Kind { Imei, Alnum10, Alnum11, Alnum12, SamsungModel, ApplePart, Ean13, Other }`
  - `pub fn classify(raw: &str) -> (Kind, String)`: 두 번째 값은 정리한 값(앞뒤 공백 제거, 대문자)
  - `#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)] pub struct Read { pub raw: String, pub format: String, pub bbox: [f32; 4] }` (`bbox` = 왼쪽, 위, 오른쪽, 아래, 사진 픽셀)
  - `#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)] pub enum Brand { Apple, Samsung, Unknown }`
  - `#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)] pub struct UnitGuess { pub brand: Brand, pub rep_no: Option<String>, pub imeis: Vec<String>, pub serial: Option<String>, pub model: Option<String>, pub ean: Option<String>, pub others: Vec<String>, pub problems: Vec<String>, pub bbox: [f32; 4] }`
  - `pub fn group_reads(reads: &[Read]) -> Vec<Vec<usize>>`
  - `pub fn guess_unit(reads: &[Read]) -> UnitGuess`
  - `#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)] pub struct Analysis { pub units: Vec<UnitGuess>, pub not_phone: Vec<UnitGuess> }`
  - `pub fn analyze(reads: &[Read]) -> Analysis`: 같은 `raw` 값 중복 제거(큰 bbox 하나 남김) → 묶기 → 추정 → IMEI·일련번호가 하나도 없는 묶음은 `not_phone`으로

**분류 규칙 (임시. 실제 라벨을 본 뒤 계획 2에서 확정)**
- `Imei`: 숫자 15자리이고 `luhn_ok`. 15자리인데 Luhn이 틀리면 `Other`
- `Ean13`: 숫자 13자리이고 `ean13_ok`. 숫자 12자리(UPC-A)는 앞에 `0`을 붙여 13자리로 정리
- `SamsungModel`: `SM-`로 시작
- `ApplePart`: `/A`로 끝나고 길이 8~10 (예: `MYMJ3KH/A`)
- `Alnum10`·`Alnum11`·`Alnum12`: 영어 대문자·숫자만 있고, 영어와 숫자가 둘 다 들어 있는 10·11·12자리
- 나머지: `Other`

**한 대 추정 규칙 (`guess_unit`)**
- 브랜드: `SamsungModel`이 있으면 Samsung. `ApplePart`가 있거나, `SamsungModel` 없이 `Alnum10`이 있으면 Apple. 아니면 Unknown.
- Apple 일련번호: `Alnum10`. 없으면 `S`로 시작하는 `Alnum11`의 `S`를 뗀 10자리. 없으면 `Alnum12`.
- Samsung 일련번호(S/N): `Alnum11`
- `rep_no`: Apple → 일련번호. Samsung → 첫 IMEI의 `galaxy_rep_no`. Unknown → 첫 IMEI의 뒤 7자리.
- `problems`(화면 글 그대로):
  - 15자리 숫자인데 Luhn이 틀린 값이 있으면 `"IMEI 검증 숫자가 안 맞아요: {값}"`
  - 일련번호 후보(`Alnum10`/`Alnum11`/`Alnum12`)가 서로 다른 값으로 2개 이상이면 `"한 라벨에 일련번호가 여러 개예요. 라벨 두 개가 붙었을 수 있어요"`
  - IMEI가 3개 이상이면 같은 문장
- `bbox`: 묶음 전체를 감싸는 사각형

**라벨 묶기 규칙 (`group_reads`)**: union-find. 두 바코드 a, b를 같은 라벨로 보는 조건은 둘 다 맞을 때예요.
- 가로로 겹치는 길이 ≥ 0.5 × min(a 너비, b 너비)
- 세로 간격(겹치면 0) ≤ 1.5 × max(a 높이, b 높이)

- [ ] **Step 1: 실패하는 테스트 쓰기** `inventory/core/tests/codes.rs`

```rust
use goodphone_core::*;
#[test] fn luhn_accepts_valid_imei() { assert!(luhn_ok("490154203237518")); }
#[test] fn luhn_rejects_changed_digit() { assert!(!luhn_ok("490154203237519")); }
#[test] fn galaxy_rep_no_is_last_seven() { assert_eq!(galaxy_rep_no("490154203237518").as_deref(), Some("3237518")); }
#[test] fn galaxy_rep_no_none_for_bad_imei() { assert_eq!(galaxy_rep_no("490154203237519"), None); }
#[test] fn classify_imei() { assert_eq!(classify(" 490154203237518 ").0, Kind::Imei); }
#[test] fn rejects_imei_with_bad_check_digit() { assert_eq!(classify("490154203237519").0, Kind::Other); }
#[test] fn classify_apple_serial() { assert_eq!(classify("k7qx2mpl4d"), (Kind::Alnum10, "K7QX2MPL4D".into())); }
#[test] fn classify_samsung_model() { assert_eq!(classify("SM-S948NZKEKOO").0, Kind::SamsungModel); }
#[test] fn classify_apple_part() { assert_eq!(classify("MYMJ3KH/A").0, Kind::ApplePart); }
#[test] fn classify_ean13() { assert_eq!(classify("8806095426280").0, Kind::Ean13); }
#[test] fn classify_upca_pads_zero() { assert_eq!(classify("194253397199"), (Kind::Ean13, "0194253397199".into())); }
#[test] fn all_digits_ten_is_other() { assert_eq!(classify("1234567890").0, Kind::Other); }
```

(`8806095426280`, `0194253397199`는 검증 숫자가 맞는 값이에요. `490154203237518`, `356938035643809`는 Luhn이 맞는 IMEI예요.)

- [ ] **Step 2: 실패 확인**

Run: `cd inventory && cargo test -p goodphone-core`
Expected: 컴파일 실패(`luhn_ok` 등 없음)

- [ ] **Step 3: `codes.rs`에 `luhn_ok`, `ean13_ok`, `galaxy_rep_no`, `Kind`, `classify`를 위 규칙대로 구현**

- [ ] **Step 4: 통과 확인**

Run: `cd inventory && cargo test -p goodphone-core --test codes`
Expected: 12 passed

- [ ] **Step 5: 실패하는 테스트 쓰기** `inventory/core/tests/label.rs`

먼저 `fn r(raw: &str, l: f32, t: f32, w: f32, h: f32) -> Read`를 도우미로 만들어요. `bbox`는 `[l, t, l+w, t+h]`이에요.

```rust
#[test] fn one_label_four_barcodes_is_one_group() {
    // 같은 라벨: 왼쪽 정렬, 높이 40, 간격 20
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("356938035643809",100.,160.,300.,40.),
                     r("R3CT40ABCDE",100.,220.,250.,40.), r("SM-S948NZKEKOO",100.,280.,280.,40.)];
    assert_eq!(group_reads(&reads).len(), 1);
}
#[test] fn splits_two_stacked_labels() {
    // 아래 박스 라벨은 300px(높이의 7.5배) 떨어짐
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("R3CT40ABCDE",100.,160.,250.,40.),
                     r("356938035643809",100.,500.,300.,40.), r("R3CT40ZZZZZ",100.,560.,250.,40.)];
    assert_eq!(group_reads(&reads).len(), 2);
}
#[test] fn side_by_side_labels_are_separate() {
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("356938035643809",700.,100.,300.,40.)];
    assert_eq!(group_reads(&reads).len(), 2);
}
#[test] fn samsung_unit_guess() {
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("R3CT40ABCDE",100.,160.,250.,40.),
                     r("SM-S948NZKEKOO",100.,220.,280.,40.)];
    let u = guess_unit(&reads);
    assert_eq!(u.brand, Brand::Samsung);
    assert_eq!(u.rep_no.as_deref(), Some("3237518"));
    assert_eq!(u.serial.as_deref(), Some("R3CT40ABCDE"));
    assert!(u.problems.is_empty());
}
#[test] fn apple_unit_guess_strips_s_prefix() {
    let reads = vec![r("SK7QX2MPL4D",100.,100.,300.,40.), r("356938035643809",100.,160.,300.,40.), r("MYMJ3KH/A",100.,220.,200.,40.)];
    let u = guess_unit(&reads);
    assert_eq!(u.brand, Brand::Apple);
    assert_eq!(u.rep_no.as_deref(), Some("K7QX2MPL4D"));
}
#[test] fn flags_group_with_two_serials() {
    let reads = vec![r("K7QX2MPL4D",100.,100.,300.,40.), r("T9WR3VN8HB",100.,160.,300.,40.)];
    assert!(guess_unit(&reads).problems.iter().any(|p| p.contains("라벨 두 개")));
}
#[test] fn dedupes_same_raw_value() {
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("490154203237518",102.,101.,300.,40.)];
    assert_eq!(analyze(&reads).units.len(), 1);
    assert_eq!(analyze(&reads).units[0].imeis.len(), 1);
}
#[test] fn ignores_group_without_phone_numbers() {
    // 택배 송장 바코드 하나만 따로 있음
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("6012345678909",900.,900.,300.,60.)];
    let a = analyze(&reads);
    assert_eq!(a.units.len(), 1);
    assert_eq!(a.not_phone.len(), 1);
}
```

- [ ] **Step 6: 실패 확인**

Run: `cd inventory && cargo test -p goodphone-core --test label`
Expected: 컴파일 실패

- [ ] **Step 7: `label.rs`에 `Read`, `Brand`, `UnitGuess`, `Analysis`, `group_reads`, `guess_unit`, `analyze`를 위 규칙대로 구현**

- [ ] **Step 8: 통과 확인**

Run: `cd inventory && cargo test -p goodphone-core && cargo clippy -p goodphone-core -- -D warnings`
Expected: 20 passed, clippy 경고 없음

- [ ] **Step 9: 커밋**

```bash
git add inventory/Cargo.toml inventory/.gitignore inventory/core
git commit -m "재고: 공용 번호 규칙(goodphone-core) — 분류, Luhn, 라벨 묶기"
```

---

### Task 2: 안드로이드 빌드 환경과 빈 Tauri 앱

**Files:**
- Create: `inventory/scripts/setup-android.sh`
  - Android cmdline-tools를 `$HOME/android-sdk`에 설치하고 `platform-tools`, `platforms;android-35`, `build-tools;35.0.0`, `ndk;27.2.12479018`을 받아요.
  - 러스트 대상 `aarch64-linux-android`, `armv7-linux-androideabi`를 추가해요.
  - `tauri-cli` 2.x를 설치해요(`cargo install tauri-cli --version '^2' --locked`).
  - 마지막에 `export` 할 줄(`ANDROID_HOME`, `NDK_HOME`)을 출력해요.
  - 여러 번 실행해도 되게 만들어요.
- Create: `inventory/app/src-tauri/Cargo.toml` (package `goodphone-inventory`, lib name `goodphone_inventory_lib`, crate-type `["staticlib","cdylib","rlib"]`, deps: `tauri` 2, `serde`, `serde_json`, `goodphone-core = { path = "../../core" }`)
- Create: `inventory/app/src-tauri/tauri.conf.json` (`productName` `굳폰 재고(시험)`, `identifier` `kr.goodphone.inventory`, `build.frontendDist` `../ui`, `version` `0.0.1`)
- Create: `inventory/app/src-tauri/src/lib.rs`, `src/main.rs`, `build.rs`, `capabilities/default.json`
- Create: `inventory/app/ui/index.html` (지금은 제목 "굳폰 재고(시험)"만)
- Generate: `inventory/app/src-tauri/gen/android/` (`cargo tauri android init`)
  - 생성된 파일은 커밋해요. 빌드 결과물은 `.gitignore`에 넣어요.
  - `app/build.gradle.kts`에서 `minSdk = 24`를 확인해요.

**Interfaces:**
- Produces: `inventory/app` 아래에서 `cargo tauri android build --apk --debug --target aarch64 armv7`가 성공해요. Task 3·4가 여기에 플러그인과 화면을 붙여요.

- [ ] **Step 1: `setup-android.sh` 작성 후 실행**

Run: `bash inventory/scripts/setup-android.sh`
Expected: 마지막 줄에 `ANDROID_HOME=…`, `NDK_HOME=…`이 나와요. `$HOME/android-sdk/ndk/27.2.12479018`이 있어요.

- [ ] **Step 2: Tauri 앱 파일 작성, `cargo tauri android init` 실행**

Run: `cd inventory/app && cargo tauri android init`
Expected: `src-tauri/gen/android/` 생성

- [ ] **Step 3: 빈 앱 빌드**

Run: `cd inventory/app && cargo tauri android build --apk --debug --target aarch64 armv7`
Expected: 성공. `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`(또는 Tauri가 알려 주는 경로)가 생겨요.

- [ ] **Step 4: 작업 공간 테스트가 그대로인지 확인**

Run: `cd inventory && cargo test -p goodphone-core`
Expected: 20 passed

- [ ] **Step 5: 커밋**

```bash
git add inventory/scripts inventory/app inventory/.gitignore inventory/Cargo.toml
git commit -m "재고: 안드로이드 빌드 환경과 빈 Tauri 앱"
```

---

### Task 3: 코틀린 카메라 플러그인 `tauri-plugin-boxscan`

**Files:**
- Generate/Create: `inventory/app/plugins/boxscan/`
  - Tauri 2 플러그인 틀로 만들어요. `cargo tauri plugin new boxscan --android`를 쓰되, 실제 옵션은 `--help`로 확인해요.
  - 데스크톱 쪽은 "안드로이드에서만 돼요" 오류를 돌려줘요.
- Create: `inventory/app/plugins/boxscan/src/{lib.rs,mobile.rs,models.rs,commands.rs}`
- Create: `inventory/app/plugins/boxscan/android/src/main/java/BoxScanPlugin.kt` (Tauri `@TauriPlugin`, 명령 연결)
- Create: `inventory/app/plugins/boxscan/android/src/main/java/PhotoScanActivity.kt` (CameraX `ImageCapture` 최고 화질 → ML Kit)
- Create: `inventory/app/plugins/boxscan/android/src/main/java/LiveScanActivity.kt` (CameraX `ImageAnalysis` → ML Kit, 화면 가운데 네모, 읽은 대수, [완료])
- Create: `inventory/app/plugins/boxscan/android/src/main/java/ScanMath.kt` (JVM에서 테스트되는 순수 함수만)
- Modify: `inventory/app/plugins/boxscan/android/build.gradle.kts`
  - deps: `androidx.camera:camera-camera2`, `camera-lifecycle`, `camera-view` 1.4.x, `com.google.mlkit:barcode-scanning:17.3.0`, `junit:junit:4.13.2`(test)
- Modify: `inventory/app/src-tauri/Cargo.toml`, `src/lib.rs` (`.plugin(tauri_plugin_boxscan::init())`), `capabilities/default.json` (`boxscan:default`)
- Test: `inventory/app/plugins/boxscan/android/src/test/java/ScanMathTest.kt`

**Interfaces:**
- Consumes: Task 2의 앱
- Produces (JS에서 `invoke`):
  - `plugin:boxscan|scan_photo` → `PhotoScan { width: u32, height: u32, photo_path: String, decode_ms: u64, device: Device, reads: Vec<Read> }`
  - `plugin:boxscan|scan_live` → `LiveScan { duration_ms: u64, device: Device, reads: Vec<Read> }`
    - `Read`는 `goodphone-core::Read`와 같은 JSON 모양(`raw`, `format`, `bbox`)이에요.
    - 훑기의 `bbox`는 그 프레임 기준이에요.
  - `plugin:boxscan|share` 인자 `{ text: String, paths: Vec<String> }` → `()`: 안드로이드 공유 창(`ACTION_SEND_MULTIPLE`, `FileProvider`)
  - `Device { model: String, sdk: u32 }`
  - JSON 키는 위 이름 그대로(snake_case)예요. 코틀린 `RawRead.box`는 JSON에서 `bbox: [l, t, r, b]` 배열로 바꿔 보내요.
  - 사용자가 취소하면 `reads`가 빈 결과로 와요(오류 아님). 카메라 권한을 거절하면 오류 메시지 `"카메라를 허용해 주세요. 설정 → 앱 → 굳폰 재고(시험) → 권한"`이 와요.
- `ScanMath.kt` (순수 함수):
  - `data class Box(val l: Float, val t: Float, val r: Float, val b: Float)`
  - `data class Tile(val x: Int, val y: Int, val w: Int, val h: Int, val scale: Float)`
  - `fun tiles(width: Int, height: Int, grid: Int, overlap: Float, maxPixels: Int = 4_000_000): List<Tile>`
    - 격자 하나의 조각을 `overlap` 비율만큼 겹치게 잘라요.
    - 조각 넓이가 `maxPixels`보다 크면 `scale < 1`로 줄여서 읽을 크기를 정해요.
  - `fun toPhoto(tile: Tile, box: Box): Box`: 조각 안의 좌표를 사진 좌표로 바꿔요(`scale` 되돌림 포함).
  - `data class RawRead(val raw: String, val format: String, val box: Box)`
  - `fun dedup(reads: List<RawRead>): List<RawRead>`: 같은 `raw`는 넓이가 가장 큰 상자 하나만 남겨요.
  - `class StableFilter(val need: Int = 2)`: `fun feed(frame: List<String>): List<String>`. 연속 `need` 프레임에 나온 값을 처음 한 번만 돌려줘요.

**한 장 찍기 읽는 순서 (`PhotoScanActivity`)**: 사진 전체(긴 변 4000px 이하로 줄임) → `tiles(grid=2, overlap=0.2)` → `tiles(grid=3, overlap=0.2)` 순서로 ML Kit을 돌려요. 모든 결과를 `toPhoto`로 옮긴 뒤 `dedup`해요. 원본 JPEG는 앱 데이터 폴더 `scans/`에 저장하고 그 경로를 돌려줘요.

**훑기 (`LiveScanActivity`)**:
- 해상도 1920×1080 분석, `STRATEGY_KEEP_ONLY_LATEST`
- 화면 가운데 60% 네모 안에 중심이 있는 바코드만 받아요.
- `StableFilter(2)`를 통과한 값이 새로 들어오면 삑 소리(`ToneGenerator.TONE_PROP_BEEP`)와 진동 80ms를 내요.
- 위에 "읽은 바코드 N개", 아래에 [완료] 버튼

- [ ] **Step 1: 실패하는 테스트 쓰기** `ScanMathTest.kt`

```kotlin
@Test fun grid2_covers_whole_photo() {
    val t = tiles(4000, 3000, grid = 2, overlap = 0.2f)
    assertEquals(4, t.size)
    assertEquals(0, t.minOf { it.x }); assertEquals(4000, t.maxOf { it.x + it.w })
    assertEquals(0, t.minOf { it.y }); assertEquals(3000, t.maxOf { it.y + it.h })
}
@Test fun neighbouring_tiles_overlap() {
    val t = tiles(4000, 3000, grid = 2, overlap = 0.2f).sortedBy { it.x }
    assertTrue(t.last().x < t.first().x + t.first().w)
}
@Test fun tile_never_exceeds_max_pixels() {
    tiles(8000, 6000, grid = 2, overlap = 0.2f, maxPixels = 4_000_000).forEach {
        assertTrue((it.w * it.scale) * (it.h * it.scale) <= 4_000_000f + 1f)
    }
}
@Test fun toPhoto_undoes_offset_and_scale() {
    val tile = Tile(x = 1000, y = 500, w = 2000, h = 2000, scale = 0.5f)
    assertEquals(Box(1200f, 700f, 1400f, 900f), toPhoto(tile, Box(100f, 100f, 200f, 200f)))
}
@Test fun dedup_keeps_largest_box() {
    val out = dedup(listOf(RawRead("A", "CODE_128", Box(0f,0f,10f,10f)), RawRead("A", "CODE_128", Box(0f,0f,20f,20f))))
    assertEquals(1, out.size); assertEquals(20f, out[0].box.r)
}
@Test fun stable_filter_needs_two_frames_and_reports_once() {
    val f = StableFilter(2)
    assertEquals(emptyList<String>(), f.feed(listOf("A")))
    assertEquals(listOf("A"), f.feed(listOf("A")))
    assertEquals(emptyList<String>(), f.feed(listOf("A")))
}
```

- [ ] **Step 2: 실패 확인**

Run: `cd inventory/app/src-tauri/gen/android && ./gradlew projects` 으로 플러그인 모듈 이름을 확인한 뒤 `./gradlew :<플러그인 모듈>:testDebugUnitTest`
Expected: 컴파일 실패(`tiles` 없음)

- [ ] **Step 3: `ScanMath.kt` 구현**

- [ ] **Step 4: 통과 확인**

Run: `./gradlew :<플러그인 모듈>:testDebugUnitTest`
Expected: 6 tests passed

- [ ] **Step 5: 플러그인 러스트 쪽, `BoxScanPlugin.kt`, 두 Activity, 공유를 위 인터페이스대로 구현.** `AndroidManifest.xml`에 `CAMERA`, `VIBRATE` 권한과 `FileProvider`를 넣어요.

- [ ] **Step 6: 빌드 확인**

Run: `cd inventory/app && cargo tauri android build --apk --debug --target aarch64 armv7`
Expected: 성공

- [ ] **Step 7: 커밋**

```bash
git add inventory/app
git commit -m "재고: 카메라 플러그인(한 장 찍기·훑기·공유)"
```

---

### Task 4: 시험 화면과 결과 보고서

**Files:**
- Modify: `inventory/app/src-tauri/src/lib.rs`
  - `#[tauri::command] fn analyze(reads: Vec<goodphone_core::Read>) -> goodphone_core::Analysis`
  - `#[tauri::command] fn save_report(app: tauri::AppHandle, report: serde_json::Value) -> Result<String, String>`: 앱 데이터 폴더 `scans/report-YYYYMMDD-HHMMSS.json`에 저장하고 경로를 돌려줘요.
- Create: `inventory/app/src-tauri/src/report.rs` (`pub fn report_file_name(epoch_ms: u64) -> String`: UTC 기준 `report-YYYYMMDD-HHMMSS.json`, 날짜 크레이트를 추가하지 않고 계산)
- Create: `inventory/app/ui/index.html`, `inventory/app/ui/app.js`, `inventory/app/ui/style.css`
- Test: `inventory/app/src-tauri/src/report.rs` 안 `#[cfg(test)]`

**Interfaces:**
- Consumes: Task 1 `analyze`, `Analysis`, `UnitGuess`; Task 3 `scan_photo`, `scan_live`, `share`
- Produces: 계획 2가 테스트 자료로 쓰는 **보고서 JSON**

  ```json
  { "app": "0.0.1", "mode": "photo|live", "device": {"model":"SM-G930N","sdk":26},
    "decode_ms": 1234, "duration_ms": null, "photo": {"w":4000,"h":3000,"path":"…jpg"},
    "expected": 10, "reads": [ … ], "analysis": { "units": [ … ], "not_phone": [ … ] },
    "note": "사장님이 적은 메모" }
  ```

**화면 (해요체, 큰 버튼)**
- 첫 화면
  - [한 장 찍기]: 누르기 전에 "몇 대를 찍나요?" 숫자 칸(선택). 위 보고서의 `expected`예요.
  - [훑기]
  - 아래 작은 글씨: 폰 모델과 안드로이드 버전
- 결과 화면
  - 맨 위: `N대 읽음 / 기대 M대`(기대를 안 넣었으면 `N대 읽음`), 걸린 시간(`1.2초`)
  - 한 대마다 카드
    - 브랜드, **대표 번호**(크게), IMEI 목록, 일련번호, 모델, EAN
    - 문제가 있으면 빨간 글씨
    - 접힌 칸에 읽은 바코드 원문
  - "폰 라벨이 아닌 바코드" 묶음은 회색으로 따로 보여 줘요.
  - [메모 적기], [결과 보내기]
    - 보고서를 저장한 다음, `share`로 보내요. 글: `굳폰 재고 시험 결과 · 폰 모델 · N대`, 파일: 보고서 JSON + 사진
  - [다시 찍기]
- 훑기 결과도 같은 결과 화면이에요(사진만 없음).

- [ ] **Step 1: 실패하는 테스트 쓰기** (`report.rs`)

```rust
#[test] fn report_name_from_epoch() {
    // 2026-12-02 01:02:03 UTC
    assert_eq!(report_file_name(1_796_173_323_000), "report-20261202-010203.json");
}
#[test] fn report_name_pads_single_digits() {
    // 1970-01-01 00:00:00 UTC
    assert_eq!(report_file_name(0), "report-19700101-000000.json");
}
```

- [ ] **Step 2: 실패 확인**

Run: `cd inventory && cargo test -p goodphone-inventory report`
Expected: 컴파일 실패

- [ ] **Step 3: `report_file_name(epoch_ms: u64) -> String`, `analyze`, `save_report` 구현. 화면 3개 파일 작성**

- [ ] **Step 4: 통과 확인과 빌드**

Run: `cd inventory && cargo test --workspace && cd app && cargo tauri android build --apk --debug --target aarch64 armv7`
Expected: 테스트 모두 통과, APK 빌드 성공

- [ ] **Step 5: 커밋**

```bash
git add inventory/app
git commit -m "재고: 시험 화면과 결과 보고서"
```

---

### Task 5: APK 전달과 사장님 시험 안내

**Files:**
- Create: `inventory/scripts/build-apk.sh`
  - 테스트(`cargo test --workspace`, 플러그인 JVM 테스트)를 먼저 돌리고, 통과하면 APK를 빌드해요.
  - 결과를 `inventory/dist/goodphone-scan-test-0.0.1.apk`로 복사하고 SHA-256을 출력해요.
- Create: `inventory/docs/0단계-시험-안내.md` (사장님용, 해요체)
  1. 설치: 받은 APK 열기 → "출처를 알 수 없는 앱 허용" → 설치(시험용이라 한 번만 필요하다고 설명)
  2. 찍을 것
     - 갤럭시 박스 5개 이상, 아이폰 박스 5개 이상을 **한 대씩 훑기**
     - 라벨이 보이게 **10대를 모아 한 장 찍기**: 최신 폰으로 3번, **가장 오래된 업무폰**으로 3번
     - 가능하면 20대 한 장
  3. 결과마다 [결과 보내기] → 카톡 '나와의 채팅'에 보냄 → 그 파일을 Claude 채팅에 올리기
  4. **갤럭시 박스 2개**: 폰클에 적힌 7자리 번호를 메모 칸에 적기(IMEI 뒤 7자리 확인용)
  5. 가장 오래된 업무폰의 모델명을 알려 주기
- Modify: `inventory/README.md` (없으면 만들기. 무엇인지, 빌드 방법 `setup-android.sh` → `build-apk.sh`, 테스트 명령)

**Interfaces:**
- Consumes: Task 4 APK
- Produces: 사장님 폰에서 돌아가는 시험 앱, 보고서 JSON(계획 2의 테스트 자료)

- [ ] **Step 1: 빌드 스크립트 작성과 실행**

Run: `bash inventory/scripts/build-apk.sh`
Expected: 테스트 통과 줄 다음에 `inventory/dist/goodphone-scan-test-0.0.1.apk`와 SHA-256 출력

- [ ] **Step 2: APK 안 확인**

Run: `$ANDROID_HOME/build-tools/35.0.0/aapt2 dump badging inventory/dist/goodphone-scan-test-0.0.1.apk | head -5`
Expected: `package: name='kr.goodphone.inventory'`, `minSdkVersion:'24'`, `application-label:'굳폰 재고(시험)'`, `native-code: 'arm64-v8a' 'armeabi-v7a'`

- [ ] **Step 3: 안내 문서와 README 작성, 커밋, 푸시**

```bash
git add inventory/scripts/build-apk.sh inventory/docs inventory/README.md
git commit -m "재고: 시험 APK 빌드 스크립트와 사장님 시험 안내"
git push origin ccr-880a1e86-rwmdpf
```

- [ ] **Step 4: 사장님께 APK와 안내 보내기** (`SendUserFile`. APK는 `display: attach`)

- [ ] **Step 5: 기기 확인 목록 (사장님 결과를 받은 뒤 채워요)**
  - 설치되고 아이콘 이름이 `굳폰 재고(시험)`인가요?
  - 카메라 권한을 거절했다가 [한 장 찍기]를 누르면 권한 안내 글이 나오나요?
  - 오래된 업무폰에서 한 장 찍기가 꺼지지 않나요?
  - 훑기: 박스 한 대에 1.5초 안쪽인가요?
  - 한 장 찍기(10대): 최신 폰에서 8대 이상, 오래된 폰에서 몇 대 읽히나요?
  - 갤럭시 7자리 = IMEI 뒤 7자리인가요?
  - 아이폰 일련번호 바코드에 앞 글자(`S` 등)가 붙어 있나요?
  - **판단**: 한 장 찍기가 최신 폰에서 10대 중 8대 미만이면, 계획 2의 입고 화면은 훑기를 기본으로 하고 사장님께 알려요(설계 9장 0단계).
