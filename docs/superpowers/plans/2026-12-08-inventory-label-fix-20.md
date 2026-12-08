# 라벨 인식 고치기 (0.1.0 시험 20대) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사장님 0.1.0 시험(20대 중 이름 12대)에서 글씨는 읽혔는데 규칙 때문에 표가 안 된 박스와, 아이폰 글씨 칸이 영상 밖이라 아예 안 읽힌 박스의 이름이 나오게 해요. 틀린 이름 대신 "모델 모름"은 그대로 지켜요.

**Architecture:** 고칠 곳은 순수 함수 세 곳과 그것을 부르는 두 줄뿐이에요.
- `LabelParse` 아이폰: 용량 단위 오독(`512G8`·`2566B`·`1T8`)과 맨 앞 `i`가 빠지거나 `l`·`1`·`|`로 읽힌 `Phone`을 받아요.
- `LabelParse` 갤럭시: 모델 줄에서 겹친 숫자 하나가 빠진 것(`SM-F76NZWAKOD` ← `SM-F776NZWAKOD`)을 앱 표로 고쳐요(고칠 모델이 하나뿐일 때만, 늘 한 표). 색 줄의 `/`가 `7`로 읽힌 것(`자가유용용 7크림`)을 받아요.
- `TextLink` 새 `textInFrame`: 아이폰은 글씨 칸 네 귀퉁이가 다 안 들어와도 줄 칸 가운데가 영상 안이면 읽어요(밖은 이미 흰색으로 채워요). 갤럭시는 그대로 네 귀퉁이 다예요. `LiveScanActivity.offerText`와 `PhotoText`가 이것을 불러요.
글씨 엔진·라벨 칸 크기·표 모으기(`LabelTracker`)·이름 찾는 순서·앱 표의 줄은 건드리지 않아요.

**Tech Stack:** Kotlin(플러그인 `kr.goodphone.boxscan`, JUnit4 + Robolectric).

**Spec:** `docs/superpowers/specs/2026-12-02-inventory-design.md` 6장의 0.0.14·0.0.15 라벨 블록과 "라벨 인식 고치기 (0.1.0, 0.0.15 현장 시험 27대)" 블록. Task 4가 이 계획의 블록을 더해요.

## 현장 근거 (사장님 보고서, 2026-12-08, 0.1.0 시험 20대)

- 아이폰 Air 스페이스 블랙 512GB: 두 번 읽혔는데 표 0. `MG2Q4KH/A IPhone Air, Space Black, 512G8 Model A3517`(단위 `G8`), `MG2Q4KH/A Phone Air, Space Black, 512GB Model A3517`(앞 `I` 빠짐).
- 플립8 크림: 두 번 다 `SM-F76NZWAKOD`(7 하나 빠짐. 진짜는 `SM-F776NZWAKOD`). 색 줄은 `자가유용용 7크림`(`/`가 `7`)과 `자가유름용/크림`, 용량은 `(258GB)`와 `256GB)`.
  표에서 숫자 하나를 겹친 모델은 `F776N`(플립8)·`F766N`(플립7)인데 색 코드 `ZW`는 플립8에만 있어요.
- 아이폰 두 대는 한 번도 안 읽혔어요(글씨 칸이 영상 밖이라 막힘. 아이폰 칸은 바코드 길이의 2.8배라 가까이 찍으면 귀퉁이가 나가요).
- 그대로 두는 것: 아이폰은 두 번 같게 읽혀야 정해요(한 번 읽힌 아이폰 17 두 대). S26+·S26 울트라 닮은 SKU는 한 번 읽기로 정하지 않아요(현장에서 `SMS947EVO`처럼 숫자 오독이 실제로 있었어요). 데이터매트릭스만 읽힌 박스는 이번에 안 고쳐요.

## Global Constraints

- 저장소는 공개예요: 시험 값은 모두 지어낸 것(번호·IMEI·일련번호 없음). 모델 줄·모델 코드·색 이름·용량·부품 번호 모양은 상품 정보라 써도 돼요.
- 주석·화면 글·커밋 메시지는 한국어예요. 커밋은 `build-0017`에만, `git add`는 그 Task가 적은 파일만.
- 앱 표의 모델 이름은 바꾸지 않아요(F971N/F976N 이름은 사장님께 묻는 중).
- 틀린 이름보다 모델 모름: 새로 받는 읽기는 모두 한 표(sure = false)예요. 모델 코드가 맞다고 할 때만 예외(지금 규칙 그대로).
- 시험 명령(Kotlin): `cd inventory/app/src-tauri/gen/android && ./gradlew :tauri-plugin-boxscan:testDebugUnitTest --tests '<클래스>'`, 전체는 `--tests` 없이.

## Review Focus

1. 겹친 숫자 고치기는 보통 풀기(`skuAt`)가 그 줄에서 아무것도 못 찾았을 때만, `SM` 뒤에서만 해야 해요. 바르게 읽힌 줄이나 번호 바코드 아래 글씨(`SMS928NK1234567`)를 다른 모델로 바꾸면 안 돼요.
2. 고칠 모델이 둘이면(색 코드·메모리 글자가 두 모델에 다 있음, 예: `ZK`) 표가 없어야 해요.
3. 아이폰 `PHONE` 앞 글자를 느슨하게 받아도 모델·색·용량·쉼표 꼴은 그대로 다 있어야 해요(`Air, Space Black, 512GB`만으로는 아니에요).
4. 색 줄 `용 7` 받기가 `/`가 있는 줄의 결과를 바꾸면 안 돼요(`자가유통용 / 크림`은 그대로 `크림`).
5. 아이폰 칸이 반쯤 밖일 때: 줄 칸 가운데가 밖이면 여전히 막혀야 하고(`TEXT_SHOW_LABEL` 안내가 그대로 나와야 해요), 갤럭시는 귀퉁이 하나만 밖이어도 막혀요.

---

### Task 1: 아이폰 줄 오독 (`LabelParse`)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LabelParse.kt` (`IPHONE` 정규식, `iphoneOf`)
- Test: `inventory/app/plugins/boxscan/android/src/test/java/LabelParseTest.kt`

**Interfaces:** Consumes/Produces: 없음(`LabelParse.parse("아이폰", …)`의 결과만 바뀌어요).

- [ ] **Step 1: 시험 쓰기** — `LabelParseTest`에 더해요(`lines(...)`는 이 파일의 도우미):

```kotlin
@Test fun iphoneUnitMisreadsAndLostI() {
    fun read(t: String) = LabelParse.parse("아이폰", lines(t))
    // 0.1.0 시험: 단위 G8, 앞 I가 빠진 Phone
    assertEquals("IPHONE|AIR|SPACE BLACK|512GB", read("MG2Q4KH/A IPhone Air, Space Black, 512G8 Model A3517")!!.vote)
    assertEquals("IPHONE|AIR|SPACE BLACK|512GB", read("MG2Q4KH/A Phone Air, Space Black, 512GB Model A3517")!!.vote)
    assertEquals("IPHONE|17|BLACK|256GB", read("MG6J4KH/A lPhone 17, Black, 2566B Model A3520")!!.vote)
    assertEquals("IPHONE|17 PRO|SILVER|1TB", read("1Phone 17 Pro, Silver, 1T8")!!.vote)
    assertEquals("IPHONE|17|BLACK|256GB", read("|Phone 17, Black, 25668")!!.vote)
    assertFalse(read("Phone Air, Space Black, 512G8")!!.sure)   // 아이폰은 늘 한 표
    assertNull(read("Air, Space Black, 512GB"))                   // PHONE이 없으면 아니에요
    assertNull(read("Phone Air, Space Black, 500G8"))             // 없는 용량
    assertNull(read("Phone Air, Space Black"))                    // 용량이 없으면 아니에요
}
```

- [ ] **Step 2: 돌려서 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.LabelParseTest'`. Expected: `iphoneUnitMisreadsAndLostI`가 FAIL(첫 단언에서 null).
- [ ] **Step 3: 고치기** — `IPHONE`: 앞을 `(?:[IL1|]\s*)?PH[O0]NE`로(대문자로 바꾼 글이라 `l`은 `L`), 단위를 `(G[B8D0OA]|6B|68|T[B8])`로(갤럭시 `CAPACITY`와 같은 모양). `iphoneOf`의 TB 판정은 `groupValues[4].startsWith("T")`. 주석에 0.1.0 시험 근거를 한 줄 적어요.
- [ ] **Step 4: 돌려서 통과 보기** — 같은 명령. Expected: PASS(기존 아이폰 시험 `iphoneNeverSure`·`iphoneSplitLines`·`iphoneDottedIAndSlashAsJ` 포함).
- [ ] **Step 5: 커밋** — `git add` 두 파일, 메시지 `라벨 글씨: 아이폰 용량 단위 오독(G8·6B·T8)과 앞 i가 빠진 Phone을 받아요(0.1.0 시험)`.

### Task 2: 갤럭시 겹친 숫자 빠짐과 `7`로 읽힌 `/` (`LabelParse`)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LabelParse.kt` (`Sku`, `skuOf`, 새 `repairedAt`, `KO_COLOUR`, `galaxy`의 `sure`)
- Test: `inventory/app/plugins/boxscan/android/src/test/java/LabelParseTest.kt`

**Interfaces:** Consumes: `LabelTables.galaxy(model5): GalaxyModel?`(`colours: Map<String, String>`, `storage: Map<Char, String>`). Produces: 없음(결과만 바뀌어요).

- [ ] **Step 1: 시험 쓰기** — `LabelParseTest`에 더해요(`galaxy(...)`·`voted(...)`는 이 파일의 도우미):

```kotlin
@Test fun galaxyDroppedRepeatedDigit() {
    // 0.1.0 시험: SM-F776NZWAKOD가 두 번 다 SM-F76NZWAKOD로(겹친 7 하나 빠짐). 숫자 하나를 겹친 표 모델 가운데 색 코드·메모리 글자가 맞는 것이 하나뿐이면 한 표
    val r = voted(galaxy("SM-F76NZWAKOD", "자가유통용 / 크림", "(256GB)"))
    assertEquals("SM-F776NZWA", r.vote)
    assertEquals("SM-F776NZWA", r.key)
    assertEquals(ModelName("갤럭시 Z 플립8", "크림", "256GB"), r.name)
    assertFalse(r.sure)
    // 현장 두 읽기 그대로(번호 줄은 뺐어요): 둘 다 같은 표가 돼요
    assertEquals("SM-F776NZWA", voted(galaxy("SM-F76NZWAKOD", "자가유용용 7크림", "(258GB)", "제초면 : 202609")).vote)
    assertEquals("SM-F776NZWA", voted(galaxy("SM-F76NZWAKOD", "자가유름용/크림", "256GB)", "제초면 : 202609")).vote)
    // 모델 코드가 맞다고 하면 아는 색(지금 규칙 그대로)
    assertTrue(voted(galaxy("SM-F76NZWAKOD", "자가유통용 / 크림", "(256GB)", code = "SMF776AW")).sure)
    // ZK는 플립7(F766N)·플립8(F776N) 둘 다 있어서 어느 것인지 몰라요
    assertNull(galaxy("SM-F76NZKAKOD", "자가유통용 / 그라파이트", "(256GB)"))
    // 고친 모델에 없는 색 코드·메모리 글자면 아니에요
    assertNull(galaxy("SM-F76NZXAKOD", "자가유통용 / 크림", "(256GB)"))
    assertNull(galaxy("SM-F76NZWXKOD", "자가유통용 / 크림", "(256GB)"))
    // SM이 안 읽힌 줄은 고치지 않아요
    assertNull(galaxy("F76NZWAKOD", "자가유통용 / 크림", "(256GB)"))
    // 바르게 읽힌 줄은 그대로(고치기를 거치지 않아요)
    assertTrue(voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")).sure)
}

@Test fun colourAfterSlashReadAsSeven() {
    // 색 줄의 `/`가 `7`로 읽힘(`자가유용용 7크림`): `용` 뒤 `7`도 나눔 글자예요
    assertEquals(ModelName("갤럭시 Z 플립8", "크림", "256GB"), voted(galaxy("SM-F776NZWAKOD", "자가유용용 7크림", "(256GB)")).name)
    assertEquals(ModelName("갤럭시 Z 플립8", "크림", "256GB"), voted(galaxy("SM-F776NZWAKOD", "이통사용 7크림", "(256GB)")).name)
    // `/`가 있는 줄은 그대로
    assertTrue(voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")).sure)
    // `용` 없이 `7` 뒤 한글은 색 줄이 아니에요
    assertNull(galaxy("SM-F776NZWAKOD", "제조 7크림", "(256GB)"))
}
```

- [ ] **Step 2: 돌려서 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.LabelParseTest'`. Expected: 새 시험 둘이 FAIL(`voted`에서 null). 지킴 단언(`assertNull`·바른 줄)이 고치기 전에 통과하는 것은 맞아요.
- [ ] **Step 3: 고치기**
  - `Sku`에 `val repaired: Boolean = false`.
  - 새 `private fun repairedAt(t: String, i: Int): Sku?` — `t[i]`부터 7자: 모델 글자 1(`letterFix`) + 숫자 2(`digitFix`) + 지역(`REGIONS`) + 색 코드 2 + 메모리 1. 뒤에 숫자가 `SERIAL_DIGITS`개 넘게 이어지면 null(`skuAt`과 같은 규칙). 후보 둘(첫 숫자를 겹침, 둘째 숫자를 겹침)을 `distinct()`하고, `LabelTables.galaxy(후보)`가 있고 색 코드가 그 모델 `colours`에, 메모리 글자가 `storage`에 있는 것만 남겨요. 하나뿐이면 `Sku(후보, 색, 메모리, sm = true, repaired = true)`, 아니면 null.
  - `skuOf`: 지금의 두 길(`SM` 뒤, 표 모델 찾기)이 다 못 찾았을 때만 `SM` 뒤(구분 글자 하나 건너뛰기 0..1)에서 `repairedAt`.
  - `galaxy`: `sure = codeOk || (!sku.repaired && colour == Colour.SAME && !blurry && !lookalike(...))`.
  - `KO_COLOUR`: 나눔 글자에 `용\s*7`을 더해요(`(?:/|통사용|유통용|급제|용\s*7)`).
  - KDoc(`skuOf`·`galaxy`·`KO_COLOUR`)에 0.1.0 시험 근거와 규칙을 한 줄씩 적어요.
- [ ] **Step 4: 돌려서 통과 보기** — `LabelParseTest` 전체 PASS, 그다음 Kotlin 전체 시험 PASS(바뀐 기존 단언이 있으면 Ruling으로 적어요).
- [ ] **Step 5: 커밋** — 메시지 `라벨 글씨: 모델 줄에서 겹친 숫자 하나가 빠진 것을 앱 표로 고치고, 7로 읽힌 색 줄 /를 받아요(0.1.0 시험)`.

### Task 3: 아이폰 글씨 칸이 반쯤 밖일 때 (`TextLink`, `LiveScanActivity`, `PhotoText`)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/TextLink.kt` (새 `textInFrame`), `LiveScanActivity.kt:831`, `PhotoText.kt:30`
- Test: `inventory/app/plugins/boxscan/android/src/test/java/TextLinkTest.kt`

**Interfaces:** Produces: `fun textInFrame(brand: String, axis: Axis, win: TextWindow, w: Int, h: Int): Boolean` (TextLink.kt, 최상위).

- [ ] **Step 1: 시험 쓰기** — `TextLinkTest`에 더해요:

```kotlin
@Test
fun iphoneReadsWhenLineCentreInFrame() {
    // 0.1.0 시험: 아이폰 칸(바코드 길이의 2.8배)은 가까이 찍으면 귀퉁이가 나가서 아예 안 읽혔어요. 아이폰 줄은 앞(Phone)과 끝(용량 단위)이 다 있어야
    // 표가 되니 잘린 줄이 다른 이름이 되지 않아요: 줄 칸 가운데가 영상 안이면 읽어요(밖은 흰색). 갤럭시는 그대로 네 귀퉁이 다예요.
    val axis = Axis(400f, 600f, 700f, 600f) // 길이 300, 줄 칸 u -0.60 ~ 1.40 → x 370 ~ 970, 가운데 x 670
    assertTrue(textInFrame("아이폰", axis, TextWindows.IPHONE, 1000, 1000))
    assertFalse(windowInFrame(axis, TextWindows.IPHONE, 700, 1000))
    assertTrue(textInFrame("아이폰", axis, TextWindows.IPHONE, 700, 1000))   // 오른쪽 귀퉁이만 밖
    assertFalse(textInFrame("아이폰", axis, TextWindows.IPHONE, 600, 1000))  // 가운데도 밖
    assertFalse(textInFrame("아이폰", Axis(400f, 100f, 700f, 100f), TextWindows.IPHONE, 1000, 1000)) // 줄이 영상 위로 나갔어요
    assertFalse(textInFrame("갤럭시", axis, TextWindows.GALAXY, 620, 1000)) // 갤럭시는 귀퉁이 하나만 밖이어도 막혀요
    assertTrue(textInFrame("갤럭시", axis, TextWindows.GALAXY, 1000, 1000))
}
```

- [ ] **Step 2: 돌려서 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.TextLinkTest'`. Expected: 컴파일 오류(`textInFrame` 없음) → 먼저 몸통을 `windowInFrame(axis, win, w, h)`로 두고 `assertTrue(... 700, 1000)`이 FAIL하는 것을 봐요.
- [ ] **Step 3: 고치기** — `textInFrame`: 브랜드가 `"아이폰"`이면 줄 칸(`win.lines`) 가운데 점(u = (u0+u1)/2, v = (v0+v1)/2)이 영상 안인지(`windowInFrame`과 같은 좌표 식), 아니면 `windowInFrame`. `LiveScanActivity.offerText`와 `PhotoText`의 `windowInFrame` 부름을 `textInFrame(brand, …)`로 바꾸고, `offerText` KDoc의 "글씨 칸이 영상 밖인 번호" 설명에 아이폰 규칙을 더해요. `windowInFrame` KDoc에 "갤럭시 규칙, 아이폰은 [textInFrame]" 한 줄.
- [ ] **Step 4: 돌려서 통과 보기** — `TextLinkTest`, `LiveTextTest`, `PhotoTextTest`, `PhotoImportTextTest` PASS, 그다음 Kotlin 전체 PASS.
- [ ] **Step 5: 커밋** — 메시지 `글씨 칸: 아이폰은 줄 칸 가운데가 영상 안이면 읽어요(0.1.0 시험에서 가까이 찍은 아이폰이 아예 안 읽힘)`.

### Task 4: 스펙 블록과 시험 APK

**Files:**
- Modify: `docs/superpowers/specs/2026-12-02-inventory-design.md` (6장, "라벨 인식 고치기 (0.1.0, 0.0.15 현장 시험 27대)" 블록 바로 뒤)

- [ ] **Step 1:** 스펙에 블록 "라벨 인식 고치기 (0.1.0 시험 20대)"를 더해요: 현장 근거 3줄(위 "현장 근거"를 줄여서), 규칙 4줄(아이폰 단위·앞 i, 겹친 숫자 고치기와 늘 한 표, `용 7`, 아이폰 칸 가운데 규칙), 그대로 두는 것 1줄.
- [ ] **Step 2:** 커밋 — 메시지 `스펙: 0.1.0 시험 20대 라벨 인식 고치기`.
- [ ] **Step 3:** 전체 시험: Kotlin 전체, `cd inventory && cargo test -p goodphone-client --locked`, `cd inventory/app && node --check ui/app.js && node --test ui-test/static.test.mjs`. Expected: 모두 PASS(숫자를 원장에 적어요).
- [ ] **Step 4:** 시험 APK를 지난번처럼 다시 빌드해요(`GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --arm64`, 열쇠 상자 `~/.goodphone/scan-test.jks`, 비밀번호는 출력하지 않아요). 확인: arm64-v8a만, 7,400,000바이트 아래, versionName 0.1.0, versionCode 1000, 인증서 SHA-256 `0f4ebc46c9fe372d2fc929ccba066c56ef4970e2eb7b5ad25821e7b20de8b0bb`. 숫자와 APK 경로를 원장에 적어요.

## 덧붙임 (사장님 제안, 2026-12-08): 진동은 "끝났을 때"

사장님: "찍히면 진동오잖아요 그걸로 완료되면 진동주는걸로해요 그럼 이 규칙을 모르는 사람도 진동 올 때까지 대고 있을 거니까요."
지금은 번호 바코드가 읽히는 순간 '삑' + 진동이라, 사람들이 거기서 떼고 라벨 글씨가 한두 번밖에 안 읽혀요(0.1.0 시험의 한 번 읽힌 박스들).

규칙(제 판단으로 정한 것 포함):
- 바코드가 읽혀 목록에 들어가는 순간: 소리·진동 없음(화면의 ✔ 번호·반짝임은 그대로).
- 그 폰의 이름이 나오면(찍는 화면 번호 밑 줄이 이름, `ModelState.NAMED`, 어느 길로 나온 이름이든): 지금의 '삑' + 진동(80ms) 한 번 = "끝".
- 글씨 읽기를 못 쓰는 동안(`TextState`가 `READY`가 아님): 읽히는 순간 바로 '삑' + 진동(지금 그대로. 기다려도 소용없어요).
- 읽힌 뒤 [DONE_WAIT_MS] = 6000ms가 지나도 이름이 안 나오면: 짧은 진동 두 번(소리 없음) = "이름은 못 읽었어요, 넘어가도 돼요". 그 폰의 번호 밑 줄은 `TEXT_SHOW_LABEL`. 읽기는 지금처럼 뒤에서 계속돼요(나중에 정해져도 다시 울리지 않아요: 폰마다 신호는 한 번).
- 한 폰을 기다리는 중에 다음 폰이 들어오면(또는 그 폰을 지우거나 고치면) 앞 폰의 신호는 조용히 버려요.
- 사진 찍기·사진에서 읽기의 신호(`signal()` 1453줄 근처)는 그대로예요.

### Task 5: 끝났을 때 울리기 (`ScanDone.kt`, `LiveScanActivity`)

**Files:**
- Create: `inventory/app/plugins/boxscan/android/src/main/java/ScanDone.kt`
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LiveScanActivity.kt` (`onFrame`의 자동 넣기, `render`, `signal`, 닫을 때 예약 지우기)
- Test: `inventory/app/plugins/boxscan/android/src/test/java/ScanDoneTest.kt`(새), `LiveTextTest.kt`

**Interfaces:** Produces:
```kotlin
enum class Done { WAIT, NAMED, NO_NAME }
const val DONE_WAIT_MS = 6000L
/** 읽힌 폰 하나를 [waitedMs] 기다린 지금 울릴 신호: 이름이 나왔거나 글씨 읽기를 못 쓰면 NAMED, 기다린 시간이 다 되면 NO_NAME, 아니면 WAIT. */
fun doneSignal(named: Boolean, textReady: Boolean, waitedMs: Long): Done
```

- [ ] **Step 1: 시험 쓰기**
  - `ScanDoneTest`: `doneSignal(true, true, 0) == NAMED`, `doneSignal(false, false, 0) == NAMED`, `doneSignal(false, true, 0) == WAIT`, `doneSignal(false, true, 5999) == WAIT`, `doneSignal(false, true, 6000) == NO_NAME`, `doneSignal(true, true, 9000) == NAMED`.
  - `LiveTextTest`(Robolectric `ShadowVibrator`로 봐요. 한 번 진동과 두 번 진동을 가를 수 있는 값(`milliseconds`·`pattern`·효과 목록 등, 4.18.1에 있는 것)으로 단언해요):
    - `vibratesWhenNamedNotWhenRead`: 라벨 글씨가 두 번 읽혀야 정해지는 박스(이 파일의 `settlesAfterTwoReads` 꼴)를 찍어요. 번호가 들어간 직후엔 진동 없음, 이름이 나온 뒤 진동 한 번(80ms). 그 뒤 6초를 더 지나도 진동이 더 없음.
    - `vibratesTwiceWhenNoName`: 글씨가 안 읽히는 박스(엔진이 빈 줄을 돌려줌)를 찍고 시계를 6초 넘게 보내요(`ShadowSystemClock.advanceBy` + 메인 루퍼 `idleFor`/`idle`). 두 번 진동 한 번, 번호 밑 줄은 `TEXT_SHOW_LABEL`.
    - `liveWithoutEngine`(있는 시험)에 단언 하나: 글씨 읽기를 못 쓰면 읽히는 순간 진동 한 번(지금 그대로).
- [ ] **Step 2: 돌려서 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.ScanDoneTest'`(빈 몸통 `= Done.WAIT`로 컴파일되게 하고 단언 FAIL), `--tests 'kr.goodphone.boxscan.LiveTextTest'`(새 둘 FAIL: 읽히는 순간 진동함).
- [ ] **Step 3: 고치기**
  - `ScanDone.kt`: 위 Interfaces 그대로. KDoc에 사장님 제안 한 줄.
  - `LiveScanActivity`: 자동 넣기(`onFrame`의 `signal()`)를 "기다리는 폰"(번호 + 들어간 시각)으로 바꾸고, `guideLayer.postDelayed(doneTick, DONE_WAIT_MS + 30)`(예약은 하나만. `statusTick`과 같은 꼴). `render()`에서 마지막 폰이 기다리는 폰이면 `doneSignal(named, textState == READY, now - since)`을 보고 NAMED → `signal()`, NO_NAME → 새 `signalNoName()`(두 번 짧은 진동, 소리 없음: API 26+ `VibrationEffect.createWaveform(longArrayOf(0, 60, 120, 60), -1)`, 아래는 `vibrate(longArrayOf(...), -1)`), 둘 다 기다리는 폰을 지워요. 마지막 폰이 기다리는 폰이 아니면 조용히 지워요. 기다림이 끝난(NO_NAME) 폰의 번호 밑 줄은 `readingText`가 `TEXT_SHOW_LABEL`을 내게 해요. `over()`이거나 닫을 때 `doneTick`을 지워요.
  - KDoc: `onFrame`("새 폰 번호면 목록에 넣고 '삑'" → 끝났을 때 울림), `signal()`, 새 함수들.
- [ ] **Step 4: 돌려서 통과 보기** — 두 클래스 PASS, 그다음 Kotlin 전체 PASS(진동 때를 기대하던 기존 시험이 있으면 Ruling으로 적어요).
- [ ] **Step 5: 커밋** — 이 덧붙임을 계획 파일 끝에 붙여서 같이 커밋해요. 메시지 `찍는 화면: 진동은 바코드가 읽힐 때가 아니라 이름이 나왔을 때(6초 안에 못 읽으면 짧게 두 번)·사장님 제안`.

### Task 6: 스펙 한 줄과 시험 APK

- [ ] **Step 1:** Task 4에서 더한 스펙 블록에 "끝났을 때 울리기" 규칙을 3줄로 더하고 커밋(`스펙: 이름이 나왔을 때 울리기`).
- [ ] **Step 2:** 전체 시험(Task 4 Step 3과 같은 셋) PASS.
- [ ] **Step 3:** Task 4 Step 4의 시험 APK 빌드와 확인(이제 여기서 해요).
