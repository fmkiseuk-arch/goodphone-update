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
