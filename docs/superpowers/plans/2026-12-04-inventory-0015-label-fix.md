# 0.0.15 라벨 글씨 인식 고치기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 0.0.14 시험에서 "모델 모름"으로 남은 폴드8·S26 코발트 바이올렛 박스의 이름이 나오게 해요. 틀린 이름 대신 "모델 모름"은 그대로 지켜요.

**Architecture:** 고칠 곳은 순수 함수뿐이에요. 글씨 풀기(`LabelParse`), 앱 안 표의 색 이름 모음(`LabelTables.galaxyColours`), 라벨 칸(`TextWindows`), 그리고 새 도우미 `Hangul`(자모로 풀기·앞부분 편집 거리).
글씨 엔진·찍는 화면·표 모으기(`LabelTracker`)·이름 찾기(`LabelNames`)·'숫자 하나 차이 모델' 판정(`LabelTables.lookalike`)·화면·데이터는 건드리지 않아요.

**Tech Stack:** Kotlin(플러그인 `kr.goodphone.boxscan`), JUnit4 + Robolectric.

**Spec:** `docs/superpowers/specs/2026-12-02-inventory-design.md` 6장 '라벨 글씨 인식 고치기 (0.0.15)' (그 위 0.0.14 블록의 규칙 가운데 바뀌는 곳만 적혀 있어요. 둘 다 읽어요).

## Global Constraints

- 저장소는 공개예요: 시험 값은 모두 지어낸 것(번호·IMEI 없음). 모델 줄(`SM-F971NZKPKOD`)·색 이름·용량은 상품 정보라 써도 돼요.
- 시험을 먼저 쓰고, 틀리는 것을 보고, 고쳐요(RED → GREEN). 새 시험이 처음부터 통과하면 멈추고 그 시험을 다시 봐요('지킴'이라고 적힌 단언은 0.0.14에서도 통과하는 것이 맞아요).
- 소스 경로: `inventory/app/plugins/boxscan/android/src/main/java/`, 시험: `inventory/app/plugins/boxscan/android/src/test/java/` (패키지 디렉터리 없이 파일이 바로 있어요).
- 시험 돌리기(전체): `cd inventory/app/src-tauri/gen/android && ./gradlew :tauri-plugin-boxscan:testDebugUnitTest`
  한 반만: 끝에 `--tests 'kr.goodphone.boxscan.LabelParseTest'`. 빌드나 시험이 도는 동안에는 소스를 고치거나 커밋하지 않아요.
- 숫자(스펙 0.0.15): 갤럭시 자르는 칸 u −0.95 ~ +0.60, v −0.66 ~ 0.00 · 줄 칸 u −0.80 ~ +0.55, v −0.52 ~ −0.04. 모델 줄보다 0.045 L 위부터 아래만 봐요.
  비슷함(자모): 표의 색 이름 자모 10개 이상, 읽은 글 앞부분과 자모 1 이하 차이, 그 모델의 다른 색과는 3 이상. 표 모으기 규칙(2표, 3배)·30번·10번·1초는 그대로예요.
  용량: 괄호가 다 있는 것은 0.0.14 그대로. 앞 괄호만 빠진 것(`256GB)`)은 숫자 앞이 숫자·영문이 아니고, 단위가 `GB`·`TB`로 또렷하고, 닫는 괄호가 있고, 있는 용량일 때만 받아요.
- 주석과 화면 글은 쉬운 한국어(해요체). 커밋 메시지도 한국어.
- 커밋은 이 계획이 적은 파일만 `git add` 해요(`git add -A`·`git add .` 금지: 다른 작업의 파일이 저장소에 같이 있어요). push 하지 않아요. 깃허브 릴리스·태그를 만들지 않아요.

## Review Focus

1. 위 박스의 색·용량 줄이 이 박스의 것으로 섞이는 길 — 모델 줄보다 0.045 L 넘게 위에 있는 줄은 버려요(`LabelParseTest.upperBoxRowsAreIgnored`, `capacityABitAboveTheModelRow`).
2. '비슷함'(자모 하나 차이)이 같은 모델의 다른 색을 받아 주는 길 — 다른 색과 자모 3 미만이면 받지 않아요(`LabelParseTest.nearColourNeedsClearMargin`).
   이 자모 여유는 자모 하나 차이 길에만 있어요. 뒤에 모르는 글이 붙은 길은 표의 색 이름이 글자 그대로 앞에 있어야 해서, 다른 색을 받으려면 모델 줄의 색 코드까지 잘못 읽혀야 해요(0.0.15 점검에서 정함, 한 표라 두 번 같게 읽혀야 해요).
3. 뒤에 글이 붙은 색 줄에서 더 긴 다른 색을 짧은 색으로 받아 주는 길(`블루` ↔ `블루블랙`·`블루 쉐도우`) — 더 긴 이름이 표에 있는 색은 뒤에 붙은 글을 받지 않아요(`LabelParseTest.unknownTailIsOneVote`, `longerColourIsOther`).
4. 엉터리 읽기를 의심으로 세지 않게 바꾸면서 진짜 어긋남까지 놓치는 길 — 모델 코드·용량·다른 색 이름은 그대로 의심이에요(`LabelParseTest.contradictionIsDoubt`, `nearColourIsOneVote`의 지킴 단언).
5. 줄 칸을 오른쪽으로 넓히면서 옆 글씨가 들어오는 길, 위쪽을 좁히면서 이 박스 모델 줄을 버리는 길(`TextLinkTest.neighbourLinesOutside`, `TextLinkTest.galaxyWindowKeepsOwnRows`).
6. 앞 괄호가 빠진 용량을 받으면서 엉터리 글을 용량으로 받는 길(틀린 용량은 의심이 돼서 이름이 늦게 정해져요) — 숫자 앞에 숫자·영문이 붙었거나 단위·숫자가 흐리거나 닫는 괄호가 없으면 받지 않아요(`LabelParseTest.capacityWithoutOpeningBracket`).

---

### Task 1: 자모 도우미 (`Hangul`)

**Files:**
- Create: `inventory/app/plugins/boxscan/android/src/main/java/Hangul.kt`
- Test: `inventory/app/plugins/boxscan/android/src/test/java/HangulTest.kt`

**Interfaces:**
- Produces: `internal object Hangul { fun jamo(s: String): String; fun prefixDistance(whole: String, text: String): Int }`
  - `jamo`: 한글 음절(U+AC00 ~ U+D7A3)을 초성(U+1100 + 초성 번호)·중성(U+1161 + 중성 번호)·종성(있을 때만, U+11A7 + 종성 번호)으로 풀어요. 빈칸은 빼고, 그 밖의 글자는 그대로 둬요.
    (음절 번호 i = 글자 − 0xAC00, 초성 = i / 588, 중성 = (i % 588) / 28, 종성 = i % 28)
  - `prefixDistance(whole, text)`: `whole` 전체와 `text`의 **앞부분 가운데 가장 가까운 것**의 편집 거리(바뀜·빠짐·더함이 하나씩. `text` 뒤에 다른 글이 붙어 있어도 돼요. 빈 앞부분도 쳐요).

- [ ] **Step 1: 틀리는 시험 쓰기** — `HangulTest`

```kotlin
class HangulTest {
    private fun j(s: String) = Hangul.jamo(s)

    @Test fun jamoSplitsSyllables() {
        assertEquals("올", j("올"))              // ㅇ ㅗ ㄹ
        assertEquals("가", j("가"))                    // 받침이 없으면 둘
        assertEquals(17, j("코발트 바이올렛").length)             // 빈칸은 빼요
        assertEquals(10, j("그라파이트").length)
        assertEquals("A1" + j("가"), j("A1 가"))                 // 한글이 아닌 글자는 그대로
    }

    @Test fun prefixDistanceIgnoresWhatFollows() {
        assertEquals(0, Hangul.prefixDistance(j("블랙"), j("블랙")))
        assertEquals(0, Hangul.prefixDistance(j("그라파이트"), j("그라파이트제조연월")))
        assertEquals(1, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바이울렛")))
        assertEquals(1, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바이울렛제조연월")))
        assertEquals(2, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바이울랫")))
        assertEquals(1, Hangul.prefixDistance(j("티타늄블루"), j("티타늄블럭")))
        assertEquals(6, Hangul.prefixDistance(j("블랙"), ""))      // 블랙 = 자모 6개
        assertEquals(0, Hangul.prefixDistance("", j("블랙")))
    }
}
```

- [ ] **Step 2: 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.HangulTest'` → 컴파일 오류(`Hangul` 없음).
- [ ] **Step 3: `Hangul.kt` 만들기** (위 Interfaces 그대로. 주석은 해요체로 "0.0.15 색 이름 '비슷함' 판정에 써요").
- [ ] **Step 4: 통과 보기** — 같은 명령 → PASS.
- [ ] **Step 5: 커밋** — `git add` 두 파일, 메시지 `0.0.15: 한글 자모로 풀기와 앞부분 편집 거리`.

### Task 2: 색 이름 모음과 글씨 풀기 (`LabelTables.galaxyColours`, `LabelParse`)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LabelTables.kt` (`galaxyColours`만 더해요. `coloursConfusable`·`lookalike`는 그대로)
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/LabelParse.kt`
- Test: `inventory/app/plugins/boxscan/android/src/test/java/LabelTablesTest.kt`, `LabelParseTest.kt`

**Interfaces:**
- Consumes: `Hangul.jamo`, `Hangul.prefixDistance` (Task 1)
- Produces: `LabelTables.galaxyColours: Set<String>` — 갤럭시 표의 모든 색 이름(빈칸 뺀 것). `internal val`.
  `LabelParse.parse(brand, lines, code)`의 모양은 그대로. 바뀌는 것은 갤럭시 결과뿐이에요.

**정한 것(스펙 0.0.15 '고친 것' 2 ~ 6):**

```kotlin
private const val ROW_ABOVE = 0.045f      // 모델 줄보다 이만큼 위까지는 같은 줄이에요(오른쪽 끝의 용량이 비스듬할 때)
private const val NEAR_MIN_JAMO = 10      // 이보다 짧은 색 이름은 자모 하나 차이를 받지 않아요
private const val NEAR_OTHER_MIN = 3      // 그 모델의 다른 색과는 자모 이만큼은 달라야 해요

private enum class Colour { SAME, NEAR, SHORT, OTHER, UNKNOWN }   // 같음 / 비슷함(한 표) / 앞만 같은데 너무 짧음 / 다름(의심) / 모름

/** '제조연월' 낱말(틀리게 읽힌 것도): `제`로 시작하는 2 ~ 4자, `제조`로 시작하거나 `연`·`년`·`월`이 들어 있어요. */
private fun dateWord(w: String) = w.length in 2..4 && w[0] == '제' && (w.startsWith("제조") || w.any { it == '연' || it == '년' || it == '월' })
private val DATE_TAIL = Regex("제조[연년]월?$")   // 색 낱말에 붙어 읽힌 것

/** 앞 괄호가 안 읽힌 용량(`256GB)`, 옆 QR이 붙은 `256GB)마`): 숫자 앞이 숫자·영문이 아니고 단위가 또렷할 때만(대문자로 바꾼 글에서 찾아요). */
private val CAPACITY_OPEN_LOST = Regex("(?<![0-9A-Z])(\\d{1,4})\\s*(GB|TB)\\s*[)\\]}]")
```

- `koreanColour(text)`: `KO_COLOUR`로 `/` 뒤 한글을 꺼내 낱말로 나눠요. **끝에서부터** `dateWord`인 낱말을 떼요(첫 낱말은 안 떼요).
  그다음 마지막 낱말 끝이 `DATE_TAIL`이고 그것을 뗀 나머지가 2자 이상이면 떼요. 남은 것이 한 낱말이고 그것이 `dateWord`면 null. 빈칸 하나로 이어서, 빈칸 빼고 2자 이상일 때만 돌려줘요.
- `capacityOf(text)`: 먼저 0.0.14 그대로 `CAPACITY`(괄호가 다 있는 것, `68`·`G8`로 읽힌 단위까지)로 찾아요. **그 글에서 있는 용량이 하나도 안 나왔을 때만** `CAPACITY_OPEN_LOST`로 다시 찾아요
  (있는 용량 `capacity(n, tb)`일 때만. `CAPACITY`는 고치지 않아요). 줄마다 따로 보는 것, 서로 다른 용량이 둘이면 표가 없는 것, 표와 다르면 의심인 것은 그대로예요.
- `colourCheck(read, expected, model: GalaxyModel?)` (r = 빈칸 뺀 `read`, e = 빈칸 뺀 `expected`, V = `LabelTables.galaxyColours`), **이 순서로**:
  1. r이나 e가 비었으면 UNKNOWN.
  2. `r == e`면 SAME.
  3. `e.startsWith(r)`: `r.length >= ceil(e.length * 0.7)`이면 SAME, 아니면 SHORT. (0.0.14 그대로)
  4. `r in V`면 OTHER. (표의 다른 색 이름과 똑같아요)
  5. `r.startsWith(e)` (뒤에 글이 붙었어요): `longer = V.filter { it != e && it.startsWith(e) }`. `longer` 가운데 `r.startsWith(c)`인 c가 있으면 OTHER,
     없고 `longer`가 비어 있지 않으면 UNKNOWN, `longer`가 비었으면 NEAR.
  6. `model != null`이고 `jamo(e).length >= NEAR_MIN_JAMO`이고 `prefixDistance(jamo(e), jamo(r)) <= 1`이고
     그 모델의 다른 색(빈칸 뺀 것, e 빼고) 모두가 `prefixDistance(jamo(c), jamo(r)) >= NEAR_OTHER_MIN`이면 NEAR.
  7. 그 밖은 UNKNOWN.
  `colourMatches(read, expected)`는 `colourCheck(read, expected, null) == Colour.SAME`으로 남겨요.
- `galaxy(lines, code)`:
  1. 모델 줄 찾기는 그대로(값이 다른 모델 줄이 둘이면 null). **기준 줄 = v가 가장 큰(가장 아래) 모델 줄.**
  2. `below = lines.filter { it.v >= 기준.v - ROW_ABOVE }`. 색·용량은 `below`에서만(서로 다른 색 둘·용량 둘이면 null: 그대로. 색은 `koreanColour` 결과를 빈칸 빼고 견줘요).
  3. 모델 코드와 어긋나면 의심(그대로, 맨 먼저).
  4. 앱 표에 없는 모델: 그대로(색·용량 둘 다 있어야 한 표, `SKU|색|용량`).
  5. 앱 표에 있는 모델: 색 코드나 메모리 글자가 그 모델에 없으면 **null**(0.0.14는 의심).
     읽힌 용량이 표와 다르면 의심. 색이 OTHER면 의심. 용량이 없거나 색이 SAME·NEAR가 아니면 null.
     `codeOk = code != null && codeAgrees(code, vote) == true`, `sure = codeOk || (색 == SAME && !lookalike(...))`.
  주석(반 설명·`galaxy`·`colourCheck` 설명)도 새 규칙으로 고쳐요. `readingOrder`는 아이폰이 쓰니 그대로 둬요(갤럭시는 자리로 보니 순서에 기대지 않아요).

- [ ] **Step 1: 틀리는 시험 쓰기**
  - `LabelTablesTest`에 더해요:

```kotlin
@Test fun galaxyColourVocabulary() {
    val all = LabelTables.galaxyColours
    assertTrue("코발트바이올렛" in all)
    assertTrue("그라파이트" in all)
    assertTrue("블루블랙" in all)          // 표에 `블루 블랙`·`블루블랙` 둘 다 있어도 하나
    assertFalse("코발트 바이올렛" in all)   // 빈칸 뺀 것만
    assertFalse("제조연월" in all)
    assertTrue(all.size >= 60)
}
```

  - `LabelParseTest`에 도우미를 더해요(`assertNotNull` import도):

```kotlin
private fun at(u: Float, v: Float, text: String) = TextLine(text, u, v)
private fun galaxyAt(vararg l: TextLine, code: String? = null) = LabelParse.parse("갤럭시", l.toList(), code)

/** 의심이 아닌 표. 표가 없거나 의심이면 시험이 틀려요(의심도 vote·name이 같아서 그것만 견주면 0.0.14에서도 통과해요). */
private fun voted(r: LabelText?): LabelText {
    assertNotNull("표가 있어야 해요", r)
    assertFalse("의심이면 안 돼요", r!!.doubt)
    return r
}

// 폴드8 자급제 라벨(두 줄)을 실제 엔진이 읽은 모양: 용량은 모델 줄 오른쪽 끝, 색 줄에 제조연월이 붙어요
private fun fold8(sku: String = "SM-F971NZKPKOD", cap: String = "(256GB)", row2: String = "자가유통용 / 그라파이트 제조연월 : 202609") =
    arrayOf(at(-0.355f, -0.247f, sku), at(0.29f, -0.239f, cap), at(-0.08f, -0.165f, row2))
```

  - 새 시험 9개(괄호는 0.0.14 코드의 결과. '지킴'은 0.0.14에서도 통과하는 단언이에요):

```kotlin
@Test fun colourRowWithDateAttached() {
    val r = voted(galaxyAt(*fold8()))                                    // 0.0.14: 의심
    assertEquals("SM-F971NZKP", r.vote)
    assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), r.name)
    assertFalse(r.sure)                                                   // 폴드8 울트라와 숫자 하나 차이: 두 번 같게 읽혀야 해요
    for (row2 in listOf("자가유통용/ 그라파이트 제조연:202609", "자가유통용 / 그라파이트 제소연 :20260", "자가유통용/ 그라파이트제조연월:202609"))
        assertEquals(row2, "SM-F971NZKP", voted(galaxyAt(*fold8(row2 = row2))).vote)
    assertEquals("SM-F971NZKP", voted(galaxyAt(*fold8(sku = "SM-F97INZKPKOD", cap = "(256GB) D"))).vote)
    // 숫자 하나 차이 모델이 없는 색(라벤더)은 한 번 읽어서 아는 색
    assertTrue(voted(galaxyAt(*fold8(sku = "SM-F971NLVPKOD", row2 = "자가유통용 / 라벤더 제조연월 : 202609"))).sure)
    // 지킴(0.0.14도 의심): '제조연월'을 떼고 보니 표의 다른 색 이름이에요
    assertTrue(galaxyAt(*fold8(row2 = "자가유통용 / 크림 제조연월 : 202609"))!!.doubt)
}

@Test fun capacityABitAboveTheModelRow() {
    // 모델 줄 오른쪽의 용량이 비스듬해서 0.035 L 위에 읽혔어요(0.0.14: 모델 줄보다 앞이라 버려서 표가 없어요)
    val sku = at(-0.355f, -0.247f, "SM-F971NZKPKOD")
    val colour = at(-0.30f, -0.165f, "자가유통용 / 그라파이트")
    assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), voted(galaxyAt(sku, at(0.29f, -0.282f, "(256GB)"), colour)).name)
    // 지킴(0.0.14도 표 없음): 0.045 L 넘게 위에 있는 용량은 이 줄의 것이 아니에요
    assertNull(galaxyAt(sku, at(0.29f, -0.307f, "(256GB)"), colour))
}

@Test fun upperBoxRowsAreIgnored() {
    val own = arrayOf(at(-0.355f, -0.152f, "SM-F971NZKPKOD"), at(0.18f, -0.142f, "(256GB)"), at(-0.157f, -0.087f, "자가유통용 / 그라파이트 제조연월 : 202609"))
    // 같은 값의 모델 줄이 위에도 보이면(같은 상품이 쌓임) 가장 아래 줄이 기준: 위 박스의 다른 용량 줄에 걸리지 않아요(0.0.14: 용량 둘이라 표가 없어요)
    val sameAbove = arrayOf(at(-0.355f, -0.50f, "SM-F971NZKPKOD"), at(0.18f, -0.49f, "(512GB)"))
    assertEquals("SM-F971NZKP", voted(galaxyAt(*sameAbove, *own)).vote)
    // 위 박스(크림 512GB)의 색·용량 줄이 칸 위쪽에 들어왔어요: 모델 줄보다 0.045 L 넘게 위라서 버려요(0.0.14: 의심)
    val upper = arrayOf(at(0.18f, -0.50f, "(512GB)"), at(-0.16f, -0.44f, "자가유통용/ 크림 제조연:202609"), at(-0.30f, -0.33f, "IMEI1: 000000000000000"))
    assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), voted(galaxyAt(*upper, *own)).name)
    // 지킴(0.0.14도 표 없음): 값이 다른 모델 줄이 둘이면 표가 없어요
    assertNull(galaxyAt(at(-0.355f, -0.50f, "SM-F971NZWPKOD"), *own))
}

@Test fun nearColourIsOneVote() {
    // 코발트 바이올렛이 한 글자(자모 하나) 다르게 읽혔어요(0.0.14: 의심)
    val r = voted(galaxyAt(at(-0.34f, -0.215f, "SM-S942NZVEKOD"), at(-0.30f, -0.146f, "자가유통용 / 코발트 바이울렛"), at(-0.30f, -0.085f, "제프연 202611 (256GB)")))
    assertEquals("SM-S942NZVE", r.vote)
    assertEquals(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), r.name)   // 보여 주는 색은 표의 이름
    assertFalse(r.sure)
    // 번호 바코드의 모델 코드가 맞다고 하면 아는 색
    assertTrue(voted(galaxy("SM-S942NZVEKOD", "이통사용 / 코발트 바이울렛", "(256GB)", code = "SMS942EV")).sure)
    // 지킴(0.0.14도 의심): 모델 코드가 다르다고 하거나 용량이 다르면 그대로 의심
    assertTrue(galaxy("SM-S942NZVEKOD", "이통사용 / 코발트 바이울렛", "(256GB)", code = "SMS947EV")!!.doubt)
    assertTrue(galaxy("SM-S942NZVEKOD", "자가유통용 / 코발트 바이울렛", "(512GB)")!!.doubt)
}

@Test fun nearColourNeedsClearMargin() {
    // 짧은 색 이름(자모 10개 미만)은 한 글자 차이를 받지 않아요: 표도 의심도 아니에요(0.0.14: 의심)
    assertNull(galaxy("SM-S942NZKEKOD", "자가유통용 / 블럭", "(256GB)"))
    // S24 울트라의 티타늄 블랙·티타늄 블루는 자모 둘 차이: 그 사이로 읽힌 글은 어느 쪽인지 몰라요(0.0.14: 의심)
    assertNull(galaxy("SM-S928NZKEKOD", "자급제 / 티타늄 블럭", "(256GB)"))
    // 자모 둘이 다르면 받지 않아요(0.0.14: 의심)
    assertNull(galaxy("SM-S942NZVEKOD", "자가유통용 / 코발트 바이울랫", "(256GB)"))
}

@Test fun unknownTailIsOneVote() {
    // 표의 색 이름 뒤에 모르는 글이 붙어 읽혔어요: 한 표(0.0.14: 의심)
    val r = voted(galaxy("SM-A175NZAAKOC", "이통사용 / 그레이 으", "(128GB)"))
    assertEquals("SM-A175NZAA", r.vote)
    assertFalse(r.sure)
    assertTrue(voted(galaxy("SM-A175NZAAKOC", "이통사용 / 그레이 으", "(128GB)", code = "SMA175AA")).sure)
    // '제조연월'이 낱말 모양으로 안 읽혀서 못 뗀 것도 한 표(라벤더는 숫자 하나 차이 모델이 없지만, 똑같이 읽힌 것이 아니라서 아는 색이 아니에요)
    val lavender = voted(galaxyAt(*fold8(sku = "SM-F971NLVPKOD", row2 = "자가유통용 / 라벤더 체조언월 : 202609")))
    assertEquals("SM-F971NLVP", lavender.vote)
    assertFalse(lavender.sure)
    // 그 이름으로 시작하는 더 긴 색 이름이 표에 있으면(블루 → 블루블랙·블루 쉐도우) 뒤에 붙은 글을 받지 않아요: 표도 의심도 아니에요(0.0.14: 의심)
    assertNull(galaxy("SM-F741NLBAKOD", "자급제 / 블루블", "(256GB)"))
    assertNull(galaxy("SM-F741NLBAKOD", "자급제 / 블루 블럭", "(256GB)"))
    assertNull(galaxy("SM-F741NLBAKOD", "자급제 / 블루 으", "(256GB)"))
}

@Test fun longerColourIsOther() {
    // '제조연월'을 떼면 표의 색(블루)만 남아요: 같음(0.0.14: 의심)
    assertTrue(voted(galaxy("SM-F741NLBAKOD", "자급제 / 블루 제조연월 : 202609", "(256GB)")).sure)
    // 지킴(0.0.14도 의심): 표의 색(블루)으로 시작하지만 더 긴 다른 색 이름(블루 쉐도우)이에요
    assertTrue(galaxy("SM-F741NLBAKOD", "자급제 / 블루 쉐도우 제조연월 : 202609", "(256GB)")!!.doubt)
    assertTrue(galaxy("SM-F741NLBAKOD", "자급제 / 블루 쉐도우 으", "(256GB)")!!.doubt)
}

@Test fun garbageIsNotDoubt() {
    // 색 코드가 그 모델에 없어요(엉터리로 읽힌 모델 줄): 표도 의심도 아니에요(0.0.14: 의심)
    assertNull(galaxyAt(*fold8(sku = "SM-F97INEPKOO")))
    // 엉터리로 읽힌 색 글(0.0.14: 의심)
    assertNull(galaxyAt(*fold8(row2 = "차카/그리이트 2040")))
    assertNull(galaxyAt(*fold8(row2 = "가/그이트")))
}

@Test fun newModelColourDropsDateWord() {
    // 앱 표에 없는 모델: 보여 줄 색에 '제조연월'이 붙지 않아요(0.0.14: `그라파이트제조연월`)
    val r = voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD")))
    assertEquals("SM-F981NZKP|그라파이트|256GB", r.vote)
    assertEquals(ModelName("SM-F981N", "그라파이트", "256GB"), r.name)
    assertEquals(r.vote, voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", row2 = "자가유통용/ 그라파이트제조연월:202609"))).vote)
    // 지킴: 제트블랙은 '제조연월' 낱말이 아니에요
    assertEquals("SM-F981NZKP|티타늄제트블랙|256GB", voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", row2 = "자급제 / 티타늄 제트블랙"))).vote)
    // 색이 안 읽히고 '제조연월'만 남았으면 색이 없는 것(0.0.14: 색 이름이 `제조연월`인 한 표)
    assertNull(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", row2 = "자가유통용 / 제조연월 : 202609")))
}

@Test fun capacityWithoutOpeningBracket() {
    // 용량의 앞 괄호가 안 읽혔어요(실제 엔진: 옆 QR이 붙은 `256GB)마`, 그냥 `256GB)`). 0.0.14·괄호가 꼭 있어야 하는 규칙: 용량이 없어서 표가 없어요
    val r = voted(galaxyAt(*fold8(cap = "256GB)마")))
    assertEquals("SM-F971NZKP", r.vote)
    assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), r.name)
    assertEquals("SM-F971NZKP", voted(galaxyAt(*fold8(cap = "256GB)"))).vote)
    assertEquals("SM-F971NZKV", voted(galaxyAt(*fold8(sku = "SM-F971NZKVKOD", cap = "1tb]"))).vote)
    // 앱 표에 없는 모델도 같아요
    assertEquals("SM-F981NZKP|그라파이트|256GB", voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", cap = "256GB)마"))).vote)
    // 표와 다른 용량이면 괄호가 다 있을 때처럼 의심이에요
    assertTrue(galaxyAt(*fold8(cap = "512GB)"))!!.doubt)
    // 받지 않는 것(표가 없어요): 닫는 괄호도 없음 / 단위가 흐림 / 숫자가 흐림 / 숫자 앞에 숫자가 붙음 / 영문이 붙음 / 없는 용량
    for (cap in listOf("256GB 마", "256G8)마", "2S6GB)므", "10256GB)", "X256GB)", "56GB)")) assertNull(cap, galaxyAt(*fold8(cap = cap)))
    // 괄호가 다 있는 용량 옆에 앞 괄호가 빠진 다른 용량이 있으면 용량이 둘이라 표가 없어요
    assertNull(galaxyAt(*fold8(), at(0.0f, -0.10f, "512GB)")))
}
```

  - 있던 시험에서 바꿀 곳(`contradictionIsDoubt`): 아래 둘은 `assertNull(…)`로 바꾸고 주석을 "표도 의심도 아니에요(0.0.15)"로 고쳐요. 나머지 줄(다른 색 이름 `블랙`·`블루블랙`, 용량 어긋남)은 그대로 의심이어야 해요.

```kotlin
assertNull(galaxy("SM-A175NZXAKOC", "이통사용 / 실버", "(128GB)"))   // 그 모델에 없는 색 코드
assertNull(galaxy("SM-F971NLVEKOC", "이통사용 / 라벤더"))             // 그 모델에 없는 메모리 글자
```

- [ ] **Step 2: 틀리는 것 보기** — `--tests 'kr.goodphone.boxscan.LabelTablesTest' --tests 'kr.goodphone.boxscan.LabelParseTest'` → 먼저 컴파일 오류(`galaxyColours` 없음).
  `galaxyColours`만 먼저 더해서(Step 3의 첫 줄) 다시 돌리면 `LabelParseTest`의 새 시험 10개와 `contradictionIsDoubt`가 틀려요(괄호에 적은 0.0.14 결과로). 통과하는 새 시험이 있으면 멈추고 그 시험을 다시 봐요.
- [ ] **Step 3: 고치기** — `LabelTables.galaxyColours`(`GALAXY`의 모든 색 이름에서 빈칸을 뺀 것의 모음), 그다음 `LabelParse.kt`(위 '정한 것' 그대로).
- [ ] **Step 4: 통과 보기** — 같은 명령 → 있던 시험까지 모두 PASS.
- [ ] **Step 5: 커밋** — `git add` 네 파일, 메시지 `0.0.15: 색 줄에 붙은 제조연월·한 글자 다른 색 받기, 의심은 분명히 어긋날 때만`.

### Task 3: 라벨 칸과 흐름 시험 (`TextWindows`)

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/TextLink.kt` (`TextWindows.GALAXY`와 그 주석. `TEXT_PX_PER_L`·아이폰 칸은 그대로)
- Modify: `inventory/app/plugins/boxscan/android/src/test/java/TextFixtures.kt`
- Test: `inventory/app/plugins/boxscan/android/src/test/java/TextLinkTest.kt`, `LiveTextTest.kt`, `PhotoTextTest.kt`

**Interfaces:**
- Consumes: Task 2의 `LabelParse`(폴드8 줄이 한 표가 되고, 한 글자 다른 바이올렛이 한 표가 돼요)
- Produces: `TextWindows.GALAXY = TextWindow(Span(-0.95f, 0.60f, -0.66f, 0.00f), Span(-0.80f, 0.55f, -0.52f, -0.04f))`
  `FakeTextReader.FOLD8_GRAPHITE`, `FakeTextReader.S26_VIOLET_NEAR` (아래)

- [ ] **Step 1: 틀리는 시험 쓰기**
  - `TextFixtures.kt`의 `FakeTextReader.companion`에 더해요(자리는 실제 엔진이 읽은 것을 옮긴 값):

```kotlin
/** 갤럭시 Z 폴드8 그라파이트 256GB 자급제 라벨(두 줄): 용량이 모델 줄 오른쪽 끝(옆 QR이 글자로 붙음), 색 줄에 제조연월이 붙어 읽혀요(0.0.15). */
val FOLD8_GRAPHITE = listOf(
    at(TextWindows.GALAXY, -0.355f, -0.247f, "SM-F971NZKPKOD"),
    at(TextWindows.GALAXY, 0.34f, -0.239f, "(256GB) D"),
    at(TextWindows.GALAXY, -0.08f, -0.165f, "자가유통용 / 그라파이트 제조연월 : 202609"),
)

/** 갤럭시 S26 코발트 바이올렛 256GB 라벨(세 줄): 색이 한 글자 다르게 읽힌 모양(0.0.15). */
val S26_VIOLET_NEAR = listOf(
    at(TextWindows.GALAXY, -0.34f, -0.215f, "SM-S942NZVEKOD"),
    at(TextWindows.GALAXY, -0.30f, -0.146f, "자가유통용 / 코발트 바이울렛"),
    at(TextWindows.GALAXY, -0.30f, -0.085f, "제프연 202611 (256GB)"),
)
```

  - `TextLinkTest`:
    - `neighbourLinesOutside`의 옆 글씨 자리를 `at(0.58f, -0.20f, "옆 글씨")`로 바꾸고(새 칸의 오른쪽 밖), 줄 하나를 더해요: `at(-0.27f, -0.56f, "위 박스 줄")` → 결과에 없어야 해요(0.0.14: 들어와요). 결과는 그대로 `listOf("SM-A175NZAAKOC")`.
    - 새 시험 `galaxyWindowKeepsOwnRows`: `linesIn(TextWindows.GALAXY, FakeTextReader.FOLD8_GRAPHITE)`가 세 줄 모두(0.0.14: 용량 줄이 빠져요),
      `linesIn(TextWindows.GALAXY, FakeTextReader.S26_VIOLET_NEAR)`가 세 줄 모두, 그리고 가장 위에 있을 수 있는 이 박스 모델 줄 `FakeTextReader.at(TextWindows.GALAXY, -0.34f, -0.45f, "SM-S942NZVEKOD")`도 남아요.
    - 새 시험 `galaxyCropSize`: `labelCrop(LumaSource.of(흰 그림), axis, TextWindows.GALAXY)`(1 L = 640px 기본값)의 크기가 992 × 422(0.0.14: 896 × 422). 있는 시험의 그림 만드는 법을 따라요.
  - `PhotoTextTest`에 새 시험 `photoLookalikeNeedsTwoPhotos`: 모델 코드가 없는 번호 바코드 `labelBar(FakeLabel.S947, "CODE_128", 600f, 1000f, len = 400f)`(번호 `4445556`)로 `photo("fold.jpg", 1200, 1600, bar, 0)`을 만들고,
    엔진 `FakeTextReader(lines = FakeTextReader.FOLD8_GRAPHITE)`로 `PhotoText.read`를 한 번 → `labels.settled("4445556") == null`, `labels.doubts("4445556") == 0`, `labels.attempts("4445556") == 1`.
    같은 사진으로 한 번 더 → `labels.settled("4445556")!!.name == ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB")`. (0.0.14: 의심만 쌓여 안 정해져요.)
  - `LiveTextTest`에 새 시험 `liveFold8SettlesAfterTwoReads`: `liveLabelSettles`를 본떠 `reader = FakeTextReader(TextState.READY, FakeTextReader.FOLD8_GRAPHITE)`와 `galaxyNumber(FakeLabel.S947)`로
    한 번 읽힌 뒤에는 이름이 없고(`reader.reads.get() == 1`), 시계를 1.1초 넘겨 한 번 더 읽힌 뒤 아래 칸에 `갤럭시 Z 폴드8 그라파이트 256GB · 라벨 글씨`가 나와요(0.0.14: 안 나와요).
    새 줄 칸은 오른쪽으로 0.55 L까지라 `galaxyNumber`(가운데 240, 길이 200)의 오른쪽 귀퉁이가 350이에요(영상 가로 480 안).
    그리고 `liveVioletNearSettlesAfterTwoReads`: 같은 방법으로 `S26_VIOLET_NEAR`가 두 번 읽힌 뒤 `갤럭시 S26 코발트 바이올렛 256GB · 라벨 글씨`가 나와요(0.0.14: 안 나와요).
- [ ] **Step 2: 틀리는 것 보기** — 세 반(`TextLinkTest`, `PhotoTextTest`, `LiveTextTest`)을 돌려요. Task 2가 끝난 뒤라 `photoLookalikeNeedsTwoPhotos`·`liveFold8SettlesAfterTwoReads`는 0.0.14 칸(오른쪽 끝 0.30)에서 용량 줄(u 0.34)이 빠져 틀리고,
  `galaxyWindowKeepsOwnRows`·`galaxyCropSize`·`neighbourLinesOutside`도 칸 숫자 때문에 틀려요. `liveVioletNearSettlesAfterTwoReads`는 Task 2만으로 통과해요(세 줄이 0.0.14 칸 안이라서요. 지킴이에요).
- [ ] **Step 3: `TextWindows.GALAXY`를 바꿔요.** 주석도 고쳐요: 0.0.15에 다시 잰 값(모델 줄 v −0.15 ~ −0.33, 통신사 라벨은 −0.45까지, 폴드8 용량 u +0.18 ~ +0.34, 쌓인 박스 0.44 ~ 0.55 L, 위 박스 모델 줄은 v −0.64보다 위).
- [ ] **Step 4: 통과 보기** — **전체 시험**(`./gradlew :tauri-plugin-boxscan:testDebugUnitTest`) → 모두 PASS. 칸 숫자에 기대던 다른 시험이 틀리면 그 시험의 뜻을 지키며 숫자를 새 칸에 맞게 고치고, 무엇을 왜 고쳤는지 보고에 적어요.
- [ ] **Step 5: 커밋** — `0.0.15: 갤럭시 라벨 칸을 오른쪽으로 넓히고 위쪽은 좁히기, 폴드8·S26 흐름 시험`.

### Task 4: 판 번호와 문서

**Files:**
- Modify: `inventory/app/src-tauri/tauri.conf.json` (`"version": "0.0.15"`), `inventory/app/ui/app.js` (`APP_VERSION = '0.0.15'`)
- Modify: `inventory/docs/0단계-시험-안내.md`, `inventory/README.md`

- [ ] **Step 1: 판 번호** 두 곳을 0.0.15로. (`gen/android/.../assets/tauri.conf.json`은 빌드가 만드는 파일이라 건드리지 않아요.)
- [ ] **Step 2: 시험 안내** — 설치 파일 이름을 `굳폰재고-시험-0.0.15-64비트(대부분 갤럭시).apk`로. '시험 5' 제목 아래에 **0.0.15에서 고친 것**을 쉬운 말로 3 ~ 5줄 더해요:
  폴드8처럼 두 줄짜리 라벨(색 옆에 제조연월이 붙은 것), 한 글자 다르게 읽힌 긴 색 이름(두 번 같게 읽히면 정해요), 모델 줄 오른쪽 끝의 용량, 엉터리로 읽힌 글씨는 이제 의심으로 세지 않아요.
  폴드8 그라파이트·크림은 폴드8 울트라와 글씨가 같아서 **두 번 같게 읽혀야** 정해지고(찍는 화면은 1 ~ 2초 비추면 돼요), 사진에서 읽기는 같은 박스 사진이 두 장 있어야 한다는 것도 적어요.
  갤럭시 라벨 설명의 "번호 바코드 위 왼쪽 세 줄"에 두 줄짜리 모양(`SM-F971NZKPKOD (256GB)` / `자가유통용 / 그라파이트 제조연월 : 202609`)도 적어요.
  이름이 안 나온 박스가 있으면 [완료] → [시험 결과 보내기]로 보내 달라는 줄(읽은 글씨 기록이 같이 와요)을 '시험 5' 끝에 더해요(이미 있으면 그대로).
- [ ] **Step 3: README** — 0.0.14 설명 줄 옆에 0.0.15 한 줄(라벨 글씨 인식 고치기: 스펙 블록 이름)을 더하고, 시험 목록에 `HangulTest`를 더해요.
- [ ] **Step 4: 전체 시험 한 번 더** → PASS. `cd inventory/app && node --check ui/app.js` → 오류 없음.
- [ ] **Step 5: 커밋** — `0.0.15: 판 번호, 시험 안내, README`.
