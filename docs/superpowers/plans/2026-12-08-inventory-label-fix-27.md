# 라벨 인식 고치기 (0.0.15 현장 시험 27대) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사장님 0.0.15 시험(27대 중 이름 9대)에서 "모델 모름"으로 남은 박스의 이름이 나오게 해요(이 묶음으로 24대쯤). 틀린 이름 대신 "모델 모름"은 그대로 지켜요.

**Architecture:** 고칠 곳은 순수 함수와 결과를 나르는 칸뿐이에요.
- `LabelTables`: 모델 코드(번호 바코드 `SMS942EV`)의 메모리 글자를 라벨의 메모리 글자와 따로 봐요(코드 글자 → 용량 표). 표 줄 몇 개를 더해요(워치 2줄, 메모리 글자 2개). 모델 코드만으로 이름을 내는 `codeName`.
- `LabelParse`: 용량 오독(`(256GD)`·`(258G0)`), 짧은 색 오독(`평크`), 워치 색 줄(`ZE 크림`), `T`→`7`, 표에 없는 메모리 글자, 아이폰 `İ`.
- 이름 찾는 순서 끝(모델 모름 앞)에 ⑥ "모델 코드"(앱 표로 코드에서 바로 낸 이름)를 더해요: 코틀린 `LabelNames.line`, 결과 JSON 폰마다 `code_name`, 러스트 구조체(그대로 나르기), 결과 화면 `ui/app.js` `nameInfo`.
글씨 엔진·찍는 화면·라벨 칸·표 모으기(`LabelTracker`)·배운 이름표 규칙은 건드리지 않아요.

**Tech Stack:** Kotlin(플러그인 `kr.goodphone.boxscan`, JUnit4 + Robolectric), Rust(serde 구조체), JS(ES 모듈 화면, node 시험).

**Spec:** `docs/superpowers/specs/2026-12-02-inventory-design.md` 6장의 0.0.14·0.0.15 라벨 블록(이 계획은 그 규칙 가운데 아래에 적은 곳만 바꿔요. Task 4가 스펙에 이 블록을 더해요).

## 현장 근거 (사장님 보고서, 2026-12-08)

- 이통사 폴드: 라벨 `SM-F971NZKPKOC`(메모리 글자 P = 256GB) ↔ 번호 바코드 모델 코드 `SMF971AK`(A). `SM-F976NZVPKOC` ↔ `SMF976AV`. 512GB는 라벨 I ↔ 코드 E(`SMF971EW`).
  0.0.15는 코드의 메모리 글자와 라벨의 메모리 글자를 그대로 견줘서 이 박스들이 모두 의심만 쌓였어요(6번 읽어 의심 6).
- S26 새 묶음: 라벨 `SM-S942NZVWKOC`(W, 256GB) ↔ 코드 `SMS942EV`(E). W는 표에 없어서 표도 없고 코드와도 어긋났어요.
- 용량 오독: `(256GD)`·`(256G0)`·`(256GA)`·`(256Ga)`·`(258G0)`·`(250G8)`·`(258GD)`.
- 짧은 색 오독: `핑크` → `평크`·`광크`, `크림` → `크럼`. 짧은 이름(자모 10개 미만)은 비슷함이 없어서 표가 없었어요.
- 워치9 라벨: `SM-L345NZEAKOD` / `ZE 크림`(또는 `2E 크림`) / `32GB`(괄호 없음), `SM-L355NZSAKOD` / `ZS 실버`. 앱 표에 워치가 없었어요.
- `SM-F9T6NZWPKOD`(7 → T), `İPhone 18 Pro`(점 있는 İ), 부품 번호 `…KHJA`(/ → J).
- 번호 바코드로 모델 코드는 읽혔는데 라벨 글씨가 0~1번만 읽힌 박스가 많았어요(빨리 찍음): 코드만으로 이름을 내면 9대가 더 나와요.

## Global Constraints

- 저장소는 공개예요: 시험 값은 모두 지어낸 것(번호·IMEI·일련번호 없음). 모델 줄(`SM-F971NZKPKOD`)·모델 코드(`SMF971AK`)·색 이름·용량·부품 번호 모양은 상품 정보라 써도 돼요.
- 시험을 먼저 쓰고, 틀리는 것을 보고, 고쳐요(RED → GREEN). 새 시험이 처음부터 통과하면 멈추고 그 시험을 다시 봐요('지킴'이라고 적힌 단언은 지금도 통과하는 것이 맞아요).
- 소스: `inventory/app/plugins/boxscan/android/src/main/java/`, 시험: `inventory/app/plugins/boxscan/android/src/test/java/` (패키지 디렉터리 없이 파일이 바로 있어요).
- 시험 명령:
  - 코틀린 전체: `cd inventory/app/src-tauri/gen/android && ./gradlew :tauri-plugin-boxscan:testDebugUnitTest` (한 반만: 끝에 `--tests 'kr.goodphone.boxscan.LabelParseTest'`)
  - 러스트: `cd inventory && cargo test -p goodphone-client --locked` 그리고 `cargo test -p tauri-plugin-boxscan --locked`(패키지 이름은 `app/plugins/boxscan/Cargo.toml`에서 확인)
  - 화면: `cd inventory/app && node --check ui/app.js && node --test ui-test/static.test.mjs`, 끝에서 끝 `NODE_PATH=/usr/local/lib/node_modules_global node ui-test/ui.e2e.cjs`
  - 긴 출력은 파일로 보내고 끝만 읽어요. 빌드나 시험이 도는 동안에는 소스를 고치거나 커밋하지 않아요.
- 표 모으기 규칙(아는 색 2표·나머지 1표·2표 이상이고 나머지+의심의 3배 이상)·30번·10번·1초·라벨 칸·0.045 L는 그대로예요.
- 앱 표의 모델 이름(특히 `F971N` 갤럭시 Z 폴드8, `F976N` 갤럭시 Z 폴드8 울트라)은 바꾸지 않아요: 사장님께 묻는 중이라 관리자가 나중에 바꿔요. 시험은 이름을 글자로 적지 말고 `LabelTables.galaxy("F971N")!!.name`처럼 표에서 꺼내 써요.
- 주석과 화면 글은 쉬운 한국어(해요체). 커밋 메시지도 한국어. 끝에 이 두 줄:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_014WDFEZHP5JKkFV4x29CAqc`
- 커밋은 이 계획이 적은 파일만 `git add` 해요(`-A`·`.` 금지). push·태그·릴리스·새 브랜치 없음. `/home/user/goodphone-update`는 건드리지 않아요.

## Review Focus

1. 코드의 메모리 글자를 용량으로 바꾸면서 진짜 용량 어긋남(256 코드 ↔ 512 라벨)을 놓치는 길 — 두 용량을 다 알 때는 견줘요(`LabelTablesTest.codeAgreesByCapacity`).
2. 모델 코드 이름(⑥)이 색 둘일 수 있는 코드·모르는 메모리 글자에 색이나 용량을 지어내는 길 — 그런 코드는 이름이 없어요(`LabelTablesTest.codeNameOnlyWhenSure`).
3. 흐린 용량(숫자 하나 차이)이 다른 용량으로 바뀌는 길 — 흐린 용량은 표의 용량을 맞다고만 할 수 있고 어긋남(의심)은 만들지 않아요(`LabelParseTest.capacityOneDigitOff`).
4. 짧은 색 오독을 받으면서 다른 색 이름을 받아 주는 길 — 표의 다른 색 이름이면 그대로 의심(`LabelParseTest.garbledShortColourIsOneVote`의 지킴 단언).
5. 워치 색 줄 모양(`ZE 크림`)이 휴대폰 라벨의 다른 줄을 색으로 잘못 잡는 길 — 두 글자가 모델 줄의 색 코드와 같을 때만 색 줄이에요(`LabelParseTest.watchColourCodeLine`).

---

### Task 1: 모델 코드의 메모리 글자와 코드 이름 (`LabelTables`)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LabelTables.kt`
- Test: `inventory/app/plugins/boxscan/android/src/test/java/LabelTablesTest.kt`

**Interfaces:**
- Produces: `LabelTables.codeCapacity(code: String): String?`, `LabelTables.codeName(code: String): ModelName?`;
  바뀐 뜻: `codeAgrees`, `codeColourSure`, `codeNameAgrees`(아래).

- [ ] **Step 1: 시험 쓰기** (`LabelTablesTest`에 더해요)

```kotlin
@Test fun codeAgreesByCapacity() {
    assertEquals(true, LabelTables.codeAgrees("SMF971AK", "SM-F971NZKP"))   // 코드 A = 256GB = 라벨 P
    assertEquals(true, LabelTables.codeAgrees("SMF976AV", "SM-F976NZVP"))
    assertEquals(true, LabelTables.codeAgrees("SMF971EW", "SM-F971NZWI"))   // 512GB
    assertEquals(false, LabelTables.codeAgrees("SMF971EK", "SM-F971NZKP"))  // 512 ↔ 256
    assertEquals(true, LabelTables.codeAgrees("SMS942EV", "SM-S942NZVW"))   // 라벨 W = 256GB
    assertEquals(true, LabelTables.codeAgrees("SMS942EV", "SM-S942NZVE"))   // 지킴
    assertEquals(false, LabelTables.codeAgrees("SMS942FV", "SM-S942NZVE"))  // 512 ↔ 256
    assertEquals(false, LabelTables.codeAgrees("SMS942EK", "SM-S942NZVE"))  // 색 둘째 글자(지킴)
    assertEquals(false, LabelTables.codeAgrees("SMS947EV", "SM-S942NZVE"))  // 모델(지킴)
    assertEquals(true, LabelTables.codeAgrees("SMA186AV", "SM-A186NZVX"))   // 표에 없는 모델: 모델 4자·색 둘째 글자만
    assertEquals(null, LabelTables.codeAgrees("SMS942E", "SM-S942NZVE"))    // 모양이 아니면 견주지 않아요(지킴)
}

@Test fun codeCapacityLetters() {
    assertEquals("256GB", LabelTables.codeCapacity("SMF971AK"))
    assertEquals("512GB", LabelTables.codeCapacity("SMF976EV"))
    assertEquals("256GB", LabelTables.codeCapacity("SMS942EV"))
    assertEquals("256GB", LabelTables.codeCapacity("SMF776AI"))
    assertEquals("32GB", LabelTables.codeCapacity("SML345AE"))
    assertNull(LabelTables.codeCapacity("SMF971XK"))   // 모르는 글자
    assertNull(LabelTables.codeCapacity("SMA999AA"))   // 모르는 모델
}

@Test fun codeNameOnlyWhenSure() {
    val fold8 = LabelTables.galaxy("F971N")!!.name
    assertEquals(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), LabelTables.codeName("SMS942EV"))
    assertEquals(ModelName(fold8, "크림", "512GB"), LabelTables.codeName("SMF971EW"))
    assertEquals(ModelName(fold8, "그라파이트", "256GB"), LabelTables.codeName("SMF971AK"))
    assertEquals(ModelName("갤럭시 Z 플립8", "핑크", "256GB"), LabelTables.codeName("SMF776AI"))
    assertEquals(ModelName("갤럭시 워치9 40mm LTE", "크림", "32GB"), LabelTables.codeName("SML345AE"))
    assertNull(LabelTables.codeName("SMF971XK"))   // 모르는 메모리 글자
    assertNull(LabelTables.codeName("SMA999AA"))   // 표에 없는 모델
    assertNull(LabelTables.codeName("SMF971AQ"))   // 그 둘째 글자의 색이 없어요
    assertNull(LabelTables.codeName("SMS931EB"))   // 색이 둘(S25 네이비 DB · 아이스블루 LB)
    assertTrue(LabelTables.codeColourSure("SMF971AK"))
    assertTrue(LabelTables.codeColourSure("SML345AE"))
}

@Test fun codeNameAgreesUsesCodeLetters() {
    val fold8 = LabelTables.galaxy("F971N")!!.name
    assertEquals(true, LabelTables.codeNameAgrees("SMF971AK", ModelName(fold8, "그라파이트", "256GB")))
    assertEquals(false, LabelTables.codeNameAgrees("SMF971AK", ModelName(fold8, "그라파이트", "512GB")))
}

@Test fun watchRowsAndNewLetters() {
    val w40 = LabelTables.galaxy("L345N")!!
    assertEquals("갤럭시 워치9 40mm LTE", w40.name)
    assertEquals(mapOf("ZE" to "크림"), w40.colours)
    assertEquals(mapOf('A' to "32GB"), w40.storage)
    assertEquals("갤럭시 워치9 44mm LTE", LabelTables.galaxy("L355N")!!.name)
    assertEquals("256GB", LabelTables.galaxy("S942N")!!.storage['W'])
    assertEquals("256GB", LabelTables.galaxy("S948N")!!.storage['A'])
}
```

지금 시험 `codeColourSureOnlyWhenOneColour`의 `assertFalse(LabelTables.codeColourSure("SMF971EV"))`는 옛 뜻(라벨 글자만)이에요. 새 뜻에서는 이통사 폴드 코드 E = 512GB이고 둘째 글자 V는 라벤더(LV) 하나라서 `assertTrue`로 바꾸고 주석도 고쳐요(Ruling으로 적어요).

- [ ] **Step 2: 돌려서 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.LabelTablesTest'`. Expected: 새 시험 5개가 FAIL(`codeCapacity`·`codeName` 없음은 컴파일 오류이니 먼저 빈 몸통 `= null`로 두고 단언이 틀리는 것을 봐요).

- [ ] **Step 3: 구현**
- 표 줄: `S942N` 메모리에 `W 256GB` 더하기, `S948N` 메모리에 `A 256GB` 더하기(사장님 자가유통 라벨 `SM-S948NZKAKOD`·`SM-S948NLBAKOD`가 256GB). 새 줄
  `"L345N|갤럭시 워치9 40mm LTE|ZE 크림|A 32GB"`, `"L355N|갤럭시 워치9 44mm LTE|ZS 실버|A 32GB"`(삼성 판매 페이지 SM-L355NZSAKOO·나무위키 갤럭시 워치9, 확인한 색만).
- 코드 글자 → 용량 표(비공개 `CODE_STORAGE: Map<String /*모델 4자*/, Map<Char, String>>`): 모델 4자가 같은 표 줄들의 라벨 메모리 글자를 모두 모아요(같은 글자가 줄마다 다른 용량이면 그 글자는 빼요).
  그리고 코드에만 쓰는 글자(사장님 박스에서 봄, 2026-12): `F966`·`F971`·`F976`은 `A` → 256GB, `E` → 512GB. 1TB 코드 글자는 모르니 넣지 않아요.
- `codeCapacity(code)`: 코드 모양(`CODE` 정규식)이 아니거나 글자를 모르면 null.
- `codeAgrees(code, labelKey)`: 모델 4자와 색 코드 둘째 글자가 같고, 코드의 용량(`codeCapacity`)과 라벨 열쇠의 용량(표 `galaxy(모델 4자 + 지역).storage[라벨 메모리 글자]`)을 둘 다 알면 그 둘도 같을 때 true. 하나라도 모르면 용량은 견주지 않아요. 모양이 아니면 null(그대로). `LABEL_KEY` 정규식은 지역 글자도 잡게 바꿔요.
- `codeColourSure(code)`: 코드 용량을 알 때만(모르면 false, 지금처럼). 모델 4자가 같은 표 줄 가운데 그 용량이 메모리에 있는 줄들의 색 가운데 둘째 글자가 같은 색 이름이 딱 하나일 때 true.
- `codeNameAgrees(code, name)`: 그 모델의 용량을 `g.storage[storage[0]]` 대신 `codeCapacity(code)`로 봐요(나머지 그대로).
- `codeName(code)`: `codeColourSure(code)`이고, 위의 줄들(모델 4자 같고 그 용량이 있는 줄)의 이름이 하나뿐이면 `ModelName(이름, 그 색, 코드 용량)`. 아니면 null.
- KDoc을 새 뜻으로 고쳐요(이통사 폴드 코드는 A·E, 라벨은 P·I).

- [ ] **Step 4: 돌려서 통과 보기** — `LabelTablesTest` 전체 PASS, 그다음 코틀린 전체(다른 반이 바뀐 `codeAgrees` 뜻 때문에 틀리면 그 시험이 옛 뜻(메모리 글자 그대로 견주기)을 지키던 것인지 보고, 맞으면 새 뜻으로 고치고 Ruling으로 적어요).

- [ ] **Step 5: 커밋** — `git add` 위 두 파일. 메시지 예: `라벨 표: 모델 코드의 메모리 글자를 용량으로 견줘요(이통사 폴드·S26 새 묶음), 워치9 줄, 코드 이름`

---

### Task 2: 글씨 풀기 (`LabelParse`)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LabelParse.kt`
- Test: `inventory/app/plugins/boxscan/android/src/test/java/LabelParseTest.kt`

**Interfaces:**
- Consumes: Task 1의 `codeAgrees`(새 뜻), 표 줄(워치·새 메모리 글자), `LabelTables.galaxy`.
- Produces: `LabelParse.parse`의 바뀐 결과(아래). 함수 모양은 그대로예요.

- [ ] **Step 1: 시험 쓰기** (`LabelParseTest`에 더해요. 도우미 `galaxy(...)`·`voted(...)`는 파일에 있는 것을 써요)

```kotlin
@Test fun carrierFoldAgreesWithCode() {
    val f976 = voted(galaxy("SM-F976NZVPKOC", "이통사용/바이올렛 쉐도우", "(256GB)", code = "SMF976AV"))
    assertEquals("SM-F976NZVP", f976.vote); assertTrue(f976.sure)
    assertTrue(voted(galaxy("SM-F971NZKPKOC", "이통사용/그라파이트", "(256GB)", code = "SMF971AK")).sure)
    assertTrue(galaxy("SM-F971NZKPKOC", "이통사용/그라파이트", "(256GB)", code = "SMF971EK")!!.doubt) // 512 코드(지킴)
}

@Test fun s26NewBatchLetter() {
    val r = voted(galaxy("SM-S942NZVWKOC", "이통사용/코발트 바이올렛", "(256GB)", code = "SMS942EV"))
    assertTrue(r.sure)
    assertEquals(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), r.name)
}

@Test fun capacityUnitMisreads() {
    for (cap in listOf("(256GD)", "(256G0)", "(256GA)", "(256Ga)", "(256GO)", "(256G8)")) {
        assertEquals(cap, "256GB", voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", cap)).name.capacity)
    }
    assertNull(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(256)"))   // 단위가 없으면 아니에요
}

@Test fun capacityOneDigitOff() {
    for (cap in listOf("(258G0)", "(250G8)", "(258GD)")) {
        val r = voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", cap))
        assertEquals(cap, "256GB", r.name.capacity)
        assertFalse(cap, r.sure)                                          // 흐린 용량은 한 표
    }
    assertTrue(voted(galaxy("SM-F776NZWAKOC", "이통사용 / 크림", "(258G0)", code = "SMF776AW")).sure) // 코드가 맞다고 하면 아는 색
    assertNull(galaxy("SM-S942NZVEKOC", "이통사용/코발트 바이올렛", "(516GB)"))   // 다른 용량(512)에 가까워요: 의심 아니고 표 없음
}

@Test fun garbledShortColourIsOneVote() {
    val r = voted(galaxy("SM-F776NLIAKOC", "이통사용/평크", "(256GB)"))
    assertFalse(r.sure)
    assertEquals(ModelName("갤럭시 Z 플립8", "핑크", "256GB"), r.name)
    assertTrue(voted(galaxy("SM-F776NLIAKOC", "이통사용/광크", "(256GB)", code = "SMF776AI")).sure)
    assertTrue(galaxy("SM-F776NLIAKOC", "이통사용/민트", "(256GB)")!!.doubt)    // 표의 다른 색 이름(지킴)
    assertNull(galaxy("SM-F776NLIAKOC", "이통사용/평크"))                        // 용량이 없으면 표 없음(지킴)
}

@Test fun watchColourCodeLine() {
    val w = voted(galaxy("자가유통용", "SM-L355NZSAKOD", "ZS 실버", "32GB"))
    assertTrue(w.sure)
    assertEquals(ModelName("갤럭시 워치9 44mm LTE", "실버", "32GB"), w.name)
    assertEquals("32GB", voted(galaxy("이통사용", "SM-L345NZEAKOC", "2E 크림", "디엠비")).name.capacity) // 용량이 하나뿐인 모델은 용량 줄이 없어도 돼요
    assertFalse(voted(galaxy("SM-L345NZEAKOD", "ZE 크럼", "32GB")).sure)        // 색 오독은 한 표
    assertTrue(galaxy("SM-L345NZEAKOD", "ZE 크림", "64GB")!!.doubt)             // 괄호 없는 용량도 워치는 견줘요
    assertNull(galaxy("SM-L345NZEAKOD", "ZK 크림", "32GB"))                     // 두 글자가 색 코드와 다르면 색 줄이 아니에요
    // 휴대폰 라벨: 괄호 없는 용량은 지금처럼 받지 않아요(지킴)
    assertNull(galaxy("SM-S942NZVEKOC", "이통사용/코발트 바이올렛", "256GB"))
}

@Test fun tMisreadAsSeven() {
    assertEquals("SM-F976NZWP", voted(galaxy("SM-F9T6NZWPKOD", "자가유통용/크림", "(256GB)")).vote)
    assertEquals("SM-F776NLIA", voted(galaxy("SM-FT76NLIAKOC", "이통사용/핑크", "(256GB)")).vote)
}

@Test fun unknownStorageLetterUsesReadCapacity() {
    val r = voted(galaxy("SM-S947NZVXKOD", "자가유통용 / 코발트 바이올렛", "(256GB)"))
    assertFalse(r.sure)
    assertEquals("256GB", r.name.capacity)
    assertNull(galaxy("SM-S947NZVXKOD", "자가유통용 / 코발트 바이올렛", "(1TB)"))  // 그 모델에 없는 용량
    assertNull(galaxy("SM-S947NZVXKOD", "자가유통용 / 코발트 바이올렛"))          // 용량이 없으면 표 없음
}

@Test fun iphoneDottedIAndSlashAsJ() {
    val r = LabelParse.parse("아이폰", lines("MABC4KH/A İPhone 18 Pro, Black, 256GB Model A0000"))!!
    assertEquals("IPHONE|18 PRO|BLACK|256GB", r.vote)
    assertEquals("MXYZ4KH/A", LabelParse.parse("아이폰", lines("MXYZ4KHJA IPhone Air, Space Black, 512GB"))!!.key)
}
```

`S947N`에 `X`가 메모리 글자로 없는지, `F776N` 색에 `민트`가 다른 색 이름으로 있는지(표: `LG 민트`) 시험 전에 표를 보고 맞춰요(다르면 표에 실제로 있는 다른 값으로 바꾸고 Ruling에 적어요).

- [ ] **Step 2: 돌려서 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.LabelParseTest'`. Expected: 새 시험 9개 FAIL(지킴 단언은 통과하는 것이 맞아요). 각 시험이 왜 틀리는지 한 줄씩 보고 이유가 맞는지 확인해요.

- [ ] **Step 3: 구현** (KDoc도 새 규칙으로 고쳐요)
- R6 `digitFix`: `'T' -> '7'` 더하기.
- R3a `CAPACITY` 단위: `GB|TB|G8|6B|68|T8`에 `G` 뒤 `B 8 D 0 O A`를 더해요(대문자로 바꾼 글에서 찾아요: `G[B8D0OA]|6B|68|T[B8]`). 숫자·괄호 규칙은 그대로.
- R3b 흐린 용량: 표 모델이고 괄호 안(또는 앞 괄호만 빠진) 용량이 안 나왔을 때만, 같은 줄들에서 `(` + 3자리 + 위 단위 + `)` 모양의 숫자가 표의 그 SKU 용량과 숫자 하나만 다르고 그 모델의 다른 용량과는 하나 차이가 아니면 그 용량으로 쳐요(흐림). 흐린 용량은 어긋남을 만들지 않고(다른 용량에 가까우면 그냥 표 없음), 그 읽기는 코드가 맞다고 할 때만 아는 색이에요.
- R4 짧은 색 오독: 지금 `colour != SAME && colour != NEAR`면 표가 없는 곳에서, 한글 색이 읽혔고(빈칸 빼고 두 글자 이상, `koreanColour`가 준 것) `OTHER`가 아니고 용량이 맞으면 한 표(`sure` = 코드가 맞다고 할 때만). 이름의 색은 표의 색이에요.
- R5 워치:
  - 색 줄 하나 더: 줄 앞(또는 빈칸 뒤)의 영어·숫자 두 글자(`letterFix`로 고쳐서) + 빈칸 + 한글이고 그 두 글자가 모델 줄의 색 코드와 같으면 그 한글이 색이에요(`ZE 크림`·`2E 크림`). `koreanColour`가 없을 때만 봐요. '제조연월' 떼기는 같은 규칙.
  - 표에서 메모리 글자가 하나뿐인 모델(워치)은 용량 줄이 없어도 돼요(있으면 견줘서 다르면 의심). 그런 모델만 괄호 없는 `32GB`(앞뒤가 숫자·영문이 아닌 `\d{2,4}\s*GB`)도 용량으로 받아요.
- 표에 없는 메모리 글자: 표 모델이고 색 코드는 있는데 메모리 글자가 없으면, 읽힌 용량(괄호 용량, 흐린 것 말고)이 그 모델의 용량 가운데 하나이고 색이 `OTHER`가 아닐 때 한 표(`sure=false`), 이름의 용량은 읽힌 것. 그 밖은 지금처럼 표 없음.
- R7 아이폰: 대문자로 바꾸기 전에 `İ`(U+0130)·`ı`(U+0131)를 `I`·`i`로 바꿔요. `PART`는 `/` 자리에 `J`도 받아요(`KH\s*[/J]\s*A`), 열쇠는 늘 `…KH/A`로 적어요.

- [ ] **Step 4: 돌려서 통과 보기** — `LabelParseTest` PASS, 그다음 코틀린 전체 PASS(지금 시험이 새 규칙과 부딪치면 그 시험이 무엇을 지키는지 보고 판단해서 Ruling으로 적어요).

- [ ] **Step 5: 커밋** — `git add` 위 두 파일. 메시지 예: `라벨 글씨: 용량·짧은 색 오독, 워치 색 줄, T→7, 모르는 메모리 글자, 아이폰 İ`

---

### Task 3: ⑥ 모델 코드 이름 (코틀린·러스트·결과 화면)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LabelNames.kt`
- Modify: `inventory/app/plugins/boxscan/src/models.rs`, `inventory/app/client/src/scan.rs`, `inventory/app/client/src/draft.rs` (`code_one_colour`가 있는 곳마다 `code_name`을 같이 날라요: `grep -rn code_one_colour inventory/app --include=*.rs`)
- Modify: `inventory/app/ui/app.js` (`FROM`, `nameInfo`)
- Modify: `inventory/app/ui-test/fake-tauri.js`, `inventory/app/ui-test/ui.e2e.cjs`
- Test: `LabelNamesTest.kt`, 그 러스트 파일들의 시험(또는 `client/tests/t05_draft.rs`), `ui.e2e.cjs`

**Interfaces:**
- Consumes: `LabelTables.codeName(code): ModelName?`.
- Produces: `LabelNames.FROM_CODE = "모델 코드"`; 결과 JSON 폰마다 `code_name`(`{model, colour, capacity}` 또는 `null`); 화면 `FROM.CODE = '모델 코드'`.

이름 찾는 순서는 ① 자기 라벨 → ② 이름표 상품 바코드 → ③ 같은 상품 바코드 박스 → ④ 이름표 모델 코드 → ⑤ 같은 모델 코드 박스 → **⑥ 모델 코드(앱 표)** → 0.0.13 줄. ⑥은 `label_doubt` 박스에도 붙여요(모델 코드는 그 박스 자기 번호 바코드라서 옆 박스 것이 아니에요). ⑥ 이름은 배운 이름표에 적지 않아요(`lessons`는 그대로).

- [ ] **Step 1: 시험 쓰기**
  - `LabelNamesTest.lineNamesFromCodeTable`: 라벨 없음, 열쇠 `code = "SMS942EV"`, 빈 이름표 → `ModelLine(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB").text, NAMED)`와 출처 `"모델 코드"`.
    같은 코드가 이름표에 있으면 이름표(`이름표`)가 이겨요. ⑤(같은 모델 코드 박스의 라벨 이름)가 있으면 ⑤가 이겨요. 모르는 메모리 글자 코드(`SMF971XK`)는 지금처럼 0.0.13 줄(처음 보는 모델).
  - `LabelNamesTest.putLabelHasCodeName`: `putLabel` 결과에 `code_name`이 `{"model":"갤럭시 S26","colour":"코발트 바이올렛","capacity":"256GB"}`, 코드가 없거나 `codeName`이 null이면 `JSONObject.NULL`.
  - 러스트: 결과 JSON의 폰에 `code_name`이 있으면 입고 초안 JSON에도 그대로 나와요(`code_one_colour`를 시험하는 곳 옆에 같은 모양으로). 없으면 `null`.
  - 화면 끝에서 끝: 가짜 스캔 결과에 `{code: 'SMS942EV', label: null, code_name: {model: '갤럭시 S26', colour: '코발트 바이올렛', capacity: '256GB'}}` 폰을 넣으면 목록 카드에 `갤럭시 S26 코발트 바이올렛 256GB`와 출처 `모델 코드`가 보이고, 이름 붙이기 목록에 그 코드가 없어요. `code_name`이 없는 예전 결과는 지금처럼이에요.
- [ ] **Step 2: 돌려서 틀리는 것 보기** — 각 시험 FAIL(이유 확인).
- [ ] **Step 3: 구현**
  - 코틀린: `FROM_CODE`, `line()`의 ⑤ 뒤 `keys?.code?.let { LabelTables.codeName(it) }?.let { return named(it, FROM_CODE) }`, `putLabel`에 `code_name`. KDoc의 순서 설명을 고쳐요(⑥).
  - 러스트: `code_one_colour` 옆에 `code_name: Option<serde_json::Value>`(같은 serde 속성), 초안 JSON에 `"code_name": … .unwrap_or(Value::Null)`.
  - 화면: `FROM.CODE = '모델 코드'`. `nameInfo`의 ⑤ 뒤: `labelled(p)`이고 `k.code`가 있고 `p.code_name && p.code_name.model`이면 `named(p.code_name, FROM.CODE, 'code', k.code)`(고치기 열쇠는 그 모델 코드: [이름 고치기]가 이름표의 모델 코드에 적으면 ④가 이겨요). 주석의 순서 설명도 ⑥까지.
- [ ] **Step 4: 돌려서 통과 보기** — 코틀린 전체, 러스트 두 꾸러미, 화면(`node --check`, static, E2E) 모두 PASS.
- [ ] **Step 5: 커밋** — 위 파일만 `git add`. 메시지 예: `이름 찾기 ⑥: 모델 코드만 읽혀도 앱 표로 이름을 내요(코틀린·결과 화면)`

---

### Task 4: 스펙 블록과 시험 APK

**Files:**
- Modify: `docs/superpowers/specs/2026-12-02-inventory-design.md` (6장 0.0.15 블록 뒤에 '라벨 인식 고치기 (0.1.0, 0.0.15 현장 시험 27대)' 블록)

- [ ] **Step 1:** 스펙 블록: 위 '현장 근거'를 짧게, 바뀐 규칙(코드 메모리 글자 → 용량 견주기, ⑥ 모델 코드 이름, 용량 오독·흐린 용량, 짧은 색 오독 한 표, 워치 색 줄·용량 하나뿐인 모델, T→7, 모르는 메모리 글자, 아이폰 İ·J), 지킨 것(표 모으기 규칙, 의심 규칙, 배운 이름표 규칙). 쉬운 한국어.
- [ ] **Step 2:** 모든 시험 다시: 코틀린 전체, `cargo test -p goodphone-client --locked`, 플러그인 꾸러미, 화면 static·E2E. 숫자를 원장에 적어요.
- [ ] **Step 3:** 시험 APK를 계획 4 Task 14처럼 다시 빌드해요(`GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --arm64`, 열쇠 상자 `~/.goodphone/scan-test.jks`, 비밀번호는 출력하지 않아요). 확인: arm64-v8a만, 7,400,000바이트 아래, versionName 0.1.0, versionCode 1000, 인증서 SHA-256 `0f4ebc46c9fe372d2fc929ccba066c56ef4970e2eb7b5ad25821e7b20de8b0bb`. 숫자를 원장에 적어요.
- [ ] **Step 4: 커밋** — 스펙 파일만. 메시지 예: `스펙: 0.0.15 현장 시험 27대 라벨 인식 고치기`
