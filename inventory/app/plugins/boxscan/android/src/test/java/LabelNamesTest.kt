package kr.goodphone.boxscan

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/**
 * 이름 찾는 순서(0.0.14): ① 자기 라벨(라벨 열쇠 이름표가 있으면 그것) → ② 이름표의 상품 바코드 → ③ 같은 상품 바코드 박스의 라벨(이번 목록, 없으면 배운 이름표)
 * → ④ 이름표의 모델 코드 → ⑤ 같은 모델 코드 박스의 라벨 → 모델 모름. 색 둘이 같은 모델 코드로는 색을 옮기지 않고, 서로 다른 이름이 붙은 열쇠로는 옮기지 않아요.
 */
@RunWith(RobolectricTestRunner::class) // json()(org.json)
class LabelNamesTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun book(name: String = "models.txt") = ModelBook.load(File(tmp.root, name), repair = true)

    private val a17 = ModelName("갤럭시 A17", "그레이", "128GB")
    private val a17Label = LabelText("갤럭시", "SM-A175NZAA", "SM-A175NZAA", a17, sure = true)
    private val a17Keys = Keys("갤럭시", "SMA175AA", "8806097679431", false)

    private val s25Navy = ModelName("갤럭시 S25", "네이비", "256GB")
    private val s25Label = LabelText("갤럭시", "SM-S931NDBE", "SM-S931NDBE", s25Navy, sure = true)
    private val s25Keys = Keys("갤럭시", "SMS931EB", "8806097000013", false)

    private fun galaxy(n: String) = Phone("갤럭시", n, "자동")

    @Test
    fun ownWins() {
        val p = galaxy("1112223")
        val got = LabelNames.resolve(listOf(p), mapOf(p.number to a17Label), mapOf(p.number to a17Keys), learned = null)
        assertEquals(LabelName(a17, "SM-A175NZAA", "own", "SM-A175NZAA"), got[p.number])
        // 이름표에 상품 바코드·모델 코드 이름이 있어도 자기 라벨이 앞이에요
        val b = book()
        assertNull(b.put("8806097679431", ModelName("갤럭시 A17", "블랙", "128GB")))
        assertNull(b.put("SMA175AA", ModelName("A17", "", "")))
        assertEquals(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED) to "라벨 글씨", LabelNames.line(got[p.number], a17Keys, b, LineStyle.LIVE))
    }

    @Test
    fun sameGtinInSession() {
        val read = galaxy("1112223")
        val unread = galaxy("4445556")
        val noKeys = galaxy("7778889")
        val got = LabelNames.resolve(
            listOf(read, unread, noKeys),
            mapOf(read.number to a17Label),
            mapOf(read.number to a17Keys, unread.number to a17Keys.copy(code = null)),
            learned = null,
        )
        assertEquals(LabelName(a17, "8806097679431", "gtin", "SM-A175NZAA"), got[unread.number])
        assertNull(got[noKeys.number])
        val (line, source) = LabelNames.line(got[unread.number], a17Keys.copy(code = null), book(), LineStyle.SHORT)
        assertEquals(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED), line)
        assertEquals("같은 모델 박스", source)
        // 모델 코드만 같아도(색 하나인 코드) 색까지 옮겨요
        val codeOnly = galaxy("2223334")
        val byCode = LabelNames.resolve(
            listOf(read, codeOnly),
            mapOf(read.number to a17Label),
            mapOf(read.number to a17Keys, codeOnly.number to Keys("갤럭시", "SMA175AA", null, true)),
            learned = null,
        )
        assertEquals(LabelName(a17, "SMA175AA", "code", "SM-A175NZAA"), byCode[codeOnly.number])
    }

    @Test
    fun ambiguousCodeDropsColour() {
        // S25 네이비(DB)와 아이스블루(LB)는 모델 코드가 같아요(SMS931EB): 코드로는 모델·용량만 옮기고, 라벨 열쇠도 옮기지 않아요
        val read = galaxy("1112223")
        val unread = galaxy("4445556")
        val got = LabelNames.resolve(
            listOf(read, unread),
            mapOf(read.number to s25Label),
            mapOf(read.number to s25Keys, unread.number to Keys("갤럭시", "SMS931EB", null, false)),
            learned = null,
        )
        assertEquals(LabelName(ModelName("갤럭시 S25", "", "256GB"), "SMS931EB", "code", null), got[unread.number])
        // 배운 이름표에도 코드 열쇠는 색 없이 적어요
        val lessons = LabelNames.lessons(listOf(read, unread), mapOf(read.number to s25Label), mapOf(read.number to s25Keys))
        assertEquals(ModelName("갤럭시 S25", "", "256GB"), lessons.put["SMS931EB"])
        assertEquals(s25Navy, lessons.put["8806097000013"])
        // 표에 없는 모델도 코드로는 색을 옮기지 않아요
        val unknown = LabelText("갤럭시", "SM-A999NZAA", "SM-A999NZAA", ModelName("SM-A999N", "그레이", "128GB"), sure = false)
        val other = LabelNames.resolve(
            listOf(read, unread),
            mapOf(read.number to unknown),
            mapOf(read.number to Keys("갤럭시", "SMA999AA", null, false), unread.number to Keys("갤럭시", "SMA999AA", null, false)),
            learned = null,
        )
        assertEquals(ModelName("SM-A999N", "", "128GB"), other[unread.number]!!.name)
    }

    @Test
    fun conflictingNamesNotSpread() {
        val one = galaxy("1112223")
        val two = galaxy("4445556")
        val unread = galaxy("7778889")
        val black = LabelText("갤럭시", "SM-A175NZKA", "SM-A175NZKA", ModelName("갤럭시 A17", "블랙", "128GB"), sure = true)
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097679431", ModelName("갤럭시 A17", "라이트 블루", "128GB")))
        val got = LabelNames.resolve(
            listOf(one, two, unread),
            mapOf(one.number to a17Label, two.number to black),
            mapOf(one.number to a17Keys, two.number to a17Keys, unread.number to a17Keys.copy(code = null)),
            learned,
        )
        // 같은 상품 바코드에 서로 다른 라벨 이름: 그 열쇠로는(배운 이름표로도) 붙이지 않아요
        assertNull(got[unread.number])
        assertEquals("own", got[one.number]!!.from)
        assertEquals(ModelName("갤럭시 A17", "블랙", "128GB"), got[two.number]!!.name)
        // 상품 바코드가 막혀도 모델 코드가 한 이름이면 그것으로
        val withCode = LabelNames.resolve(
            listOf(one, two, unread),
            mapOf(one.number to a17Label, two.number to black),
            mapOf(one.number to a17Keys, two.number to a17Keys.copy(code = "SMA175AK"), unread.number to a17Keys),
            learned,
        )
        assertEquals(LabelName(a17, "SMA175AA", "code", "SM-A175NZAA"), withCode[unread.number])
    }

    @Test
    fun learnedBookUsedWhenNoSession() {
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097679431", a17))
        assertNull(learned.put("SMS931EB", ModelName("갤럭시 S25", "", "256GB")))
        val p = galaxy("4445556")
        val q = galaxy("7778889")
        val got = LabelNames.resolve(
            listOf(p, q),
            emptyMap(),
            mapOf(p.number to a17Keys, q.number to Keys("갤럭시", "SMS931EB", null, false)),
            learned,
        )
        assertEquals(LabelName(a17, "8806097679431", "gtin", null), got[p.number])
        assertEquals(LabelName(ModelName("갤럭시 S25", "", "256GB"), "SMS931EB", "code", null), got[q.number])
        // 이번 목록에 같은 열쇠의 라벨이 있으면 배운 것보다 앞이에요
        val r = galaxy("1112223")
        val fresh = LabelText("갤럭시", "SM-A175NZAA", "SM-A175NZAA", ModelName("갤럭시 A17", "그레이", "128GB"), sure = true)
        assertNull(learned.put("8806097679431", ModelName("옛 이름")))
        val again = LabelNames.resolve(listOf(r, p), mapOf(r.number to fresh), mapOf(r.number to a17Keys, p.number to a17Keys), learned)
        assertEquals(a17, again[p.number]!!.name)
    }

    @Test
    fun lessonsNewestAndConflictDrop() {
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097679431", ModelName("옛 이름", "그레이", "128GB")))
        assertNull(learned.put("SMS942EV", ModelName("갤럭시 S26", "코발트 바이올렛", "256GB")))
        assertNull(learned.put("0195951419190", ModelName("아이폰 18 Pro", "실버", "256GB")))
        val one = galaxy("1112223")
        val two = galaxy("4445556")
        val black = LabelText("갤럭시", "SM-S942NZKE", "SM-S942NZKE", ModelName("갤럭시 S26", "블랙", "256GB"), sure = true)
        val violet = LabelText("갤럭시", "SM-S942NZVE", "SM-S942NZVE", ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), sure = true)
        val s26Keys = Keys("갤럭시", "SMS942EV", null, false)
        val lessons = LabelNames.lessons(
            listOf(one, two, galaxy("7778889")),
            mapOf(one.number to a17Label, two.number to black, "7778889" to violet),
            mapOf(one.number to a17Keys, two.number to s26Keys, "7778889" to s26Keys),
        )
        // 같은 열쇠는 새것으로, 서로 다른 이름이면 그 열쇠를 지워요(모델 코드 SMS942EV: 블랙·코발트 바이올렛)
        assertEquals(mapOf("8806097679431" to a17, "SMA175AA" to a17), lessons.put)
        assertEquals(setOf("SMS942EV"), lessons.drop)
        assertNull(learned.learn(lessons))
        val again = ModelBook.load(File(tmp.root, "label-models.txt"), repair = false)
        assertEquals(a17, again.nameOfKey("8806097679431"))
        assertEquals(a17, again.nameOfKey("SMA175AA"))
        assertNull(again.nameOfKey("SMS942EV"))
        assertEquals(ModelName("아이폰 18 Pro", "실버", "256GB"), again.nameOfKey("0195951419190")) // 이번에 안 본 열쇠는 그대로
        // 배울 것이 없으면 파일을 다시 쓰지 않아요
        val before = File(tmp.root, "label-models.txt").readText()
        assertNull(again.learn(Lessons(emptyMap(), emptySet())))
        assertEquals(before, File(tmp.root, "label-models.txt").readText())
        // 사장님이 라벨 열쇠 이름을 고쳤으면 고친 이름을 배워요
        val manual = book()
        assertNull(manual.put("SM-A175NZAA", ModelName("A17", "그레이", "128G")))
        val fixed = LabelNames.lessons(listOf(one), mapOf(one.number to a17Label), mapOf(one.number to a17Keys), manual)
        assertEquals(ModelName("A17", "그레이", "128G"), fixed.put["8806097679431"])
    }

    @Test
    fun lineOrder() {
        val b = book()
        val own = LabelName(a17, "SM-A175NZAA", "own", "SM-A175NZAA")
        val sameGtin = LabelName(a17, "8806097679431", "gtin", "SM-A175NZAA")
        val sameCode = LabelName(a17, "SMA175AA", "code", null)
        fun named(n: ModelName, source: String) = ModelLine(n.text, ModelState.NAMED) to source
        val byGtin = ModelName("갤럭시 A17 (상품 바코드)", "그레이", "128GB")
        val byCode = ModelName("갤럭시 A17 (모델 코드)", "그레이", "128GB")
        val byLabel = ModelName("A17", "그레이", "128G")
        // 이름표가 비었으면 라벨 이름 그대로
        assertEquals(named(a17, "라벨 글씨"), LabelNames.line(own, a17Keys, b, LineStyle.LIVE))
        assertEquals(named(a17, "같은 모델 박스"), LabelNames.line(sameGtin, a17Keys, b, LineStyle.LIVE))
        assertEquals(named(a17, "같은 모델 박스"), LabelNames.line(sameCode, a17Keys, b, LineStyle.LIVE))
        // ④ 이름표 모델 코드 > ⑤ 같은 모델 코드 라벨, 하지만 ③ 같은 상품 바코드 라벨이 ④보다 앞
        assertNull(b.put("SMA175AA", byCode))
        assertEquals(named(byCode, "이름표"), LabelNames.line(sameCode, a17Keys, b, LineStyle.LIVE))
        assertEquals(named(a17, "같은 모델 박스"), LabelNames.line(sameGtin, a17Keys, b, LineStyle.LIVE))
        // ② 이름표 상품 바코드 > ③ 같은 상품 바코드 라벨, 하지만 ① 자기 라벨이 ②보다 앞
        assertNull(b.put("8806097679431", byGtin))
        assertEquals(named(byGtin, "이름표"), LabelNames.line(sameGtin, a17Keys, b, LineStyle.LIVE))
        assertEquals(named(a17, "라벨 글씨"), LabelNames.line(own, a17Keys, b, LineStyle.LIVE))
        // ① 라벨 열쇠의 이름표 > 자기 라벨. 같은 라벨 열쇠로 붙인 박스도 고친 이름이에요(그 박스는 ② 이름표 상품 바코드가 없을 때)
        assertNull(b.put("SM-A175NZAA", byLabel))
        assertEquals(named(byLabel, "이름표"), LabelNames.line(own, a17Keys, b, LineStyle.LIVE))
        assertEquals(named(byGtin, "이름표"), LabelNames.line(sameGtin, a17Keys, b, LineStyle.LIVE))
        assertEquals(named(byLabel, "이름표"), LabelNames.line(sameGtin, a17Keys.copy(gtin = "8806097000013"), b, LineStyle.LIVE))
        // 이름이 하나도 없으면 0.0.13 안내(출처 없음)
        val none = LabelNames.line(null, Keys("아이폰", null, "0195951419190", false), b, LineStyle.SHORT)
        assertEquals(ModelLine("처음 보는 모델", ModelState.NEW) to null, none)
        assertEquals(ModelState.UNKNOWN, LabelNames.line(null, null, b, LineStyle.SHORT).first.state)
        assertEquals(named(byCode, "이름표"), LabelNames.line(null, Keys("갤럭시", "SMA175AA", null, false), b, LineStyle.SHORT))
    }

    @Test
    fun jsonShape() {
        val j = LabelName(a17, "8806097679431", "gtin", "SM-A175NZAA").json() as JSONObject
        assertEquals("갤럭시 A17 그레이 128GB", j.getString("name"))
        assertEquals("갤럭시 A17", j.getString("model"))
        assertEquals("그레이", j.getString("colour"))
        assertEquals("128GB", j.getString("capacity"))
        assertEquals("8806097679431", j.getString("key"))
        assertEquals("gtin", j.getString("from"))
        assertEquals("SM-A175NZAA", j.getString("label_key"))
        val own = LabelName(ModelName("아이폰 18 Pro", "블랙", "256GB"), null, "own", null).json() as JSONObject
        assertTrue(own.isNull("key"))
        assertTrue(own.isNull("label_key"))
        assertEquals(JSONObject.NULL, (null as LabelName?).json())
    }
}
