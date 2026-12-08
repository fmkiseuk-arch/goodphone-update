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
 * 같은 상품 바코드 박스들의 자기 라벨이 서로 다르면 모두 안 쓰고, 의심 박스(어긋난 읽기·모델 코드가 라벨 SKU와 어긋남)에는 옮기지 않아요.
 * 배운 이름표에는 두 박스 넘게 같은 이름일 때만 적고, 다르면 지워요(바꾸지 않아요).
 */
@RunWith(RobolectricTestRunner::class) // json()(org.json)
class LabelNamesTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun book(name: String = "models.txt") = ModelBook.load(File(tmp.root, name), repair = true)

    private val a17 = ModelName("갤럭시 A17", "그레이", "128GB")
    private val a17Label = LabelText("갤럭시", "SM-A175NZAA", "SM-A175NZAA", a17, sure = true)
    private val a17Keys = Keys("갤럭시", "SMA175AA", "8806097679431", false)

    @Test fun putLabelHasSelfDist() {
        val own = a17Label.copy(selfDist = true)
        val set = LabelSet(mapOf("1112223" to own), emptyMap(), emptySet())
        assertEquals(true, JSONObject().putLabel(set, "1112223", a17Keys).getBoolean("self_dist"))
        assertEquals(false, JSONObject().putLabel(set, "4445556", a17Keys).getBoolean("self_dist"))
        val plain = LabelSet(mapOf("1112223" to a17Label), emptyMap(), emptySet())
        assertEquals(false, JSONObject().putLabel(plain, "1112223", a17Keys).getBoolean("self_dist"))
    }

    private val s25Navy = ModelName("갤럭시 S25", "네이비", "256GB")
    private val s25Label = LabelText("갤럭시", "SM-S931NDBE", "SM-S931NDBE", s25Navy, sure = true)
    private val s25Keys = Keys("갤럭시", "SMS931EB", "8806097000013", false)

    private fun galaxy(n: String) = Phone("갤럭시", n, "자동")

    /** 이름 찾기 한 번: 모으기([LabelNames.collect]) → 폰마다 이름([LabelNames.resolve]). */
    private fun names(
        phones: List<Phone>,
        own: Map<String, LabelText?>,
        keys: Map<String, Keys?>,
        learned: ModelBook? = null,
        doubtful: Set<String> = emptySet(),
    ): Map<String, LabelName?> = LabelNames.resolve(phones, LabelNames.collect(phones, own, keys, learned, doubtful), keys)

    @Test
    fun ownWins() {
        val p = galaxy("1112223")
        val got = names(listOf(p), mapOf(p.number to a17Label), mapOf(p.number to a17Keys))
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
        val got = names(
            listOf(read, unread, noKeys),
            mapOf(read.number to a17Label),
            mapOf(read.number to a17Keys, unread.number to a17Keys.copy(code = null)),
        )
        assertEquals(LabelName(a17, "8806097679431", "gtin", "SM-A175NZAA"), got[unread.number])
        assertNull(got[noKeys.number])
        val (line, source) = LabelNames.line(got[unread.number], a17Keys.copy(code = null), book(), LineStyle.SHORT)
        assertEquals(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED), line)
        assertEquals("같은 모델 박스", source)
        // 모델 코드만 같아도(색 하나인 코드) 색까지 옮겨요
        val codeOnly = galaxy("2223334")
        val byCode = names(
            listOf(read, codeOnly),
            mapOf(read.number to a17Label),
            mapOf(read.number to a17Keys, codeOnly.number to Keys("갤럭시", "SMA175AA", null, true)),
        )
        assertEquals(LabelName(a17, "SMA175AA", "code", "SM-A175NZAA"), byCode[codeOnly.number])
    }

    @Test
    fun ambiguousCodeDropsColour() {
        // S25 네이비(DB)와 아이스블루(LB)는 모델 코드가 같아요(SMS931EB): 코드로는 모델·용량만 옮기고, 라벨 열쇠도 옮기지 않아요
        val read = galaxy("1112223")
        val unread = galaxy("4445556")
        val got = names(
            listOf(read, unread),
            mapOf(read.number to s25Label),
            mapOf(read.number to s25Keys, unread.number to Keys("갤럭시", "SMS931EB", null, false)),
        )
        assertEquals(LabelName(ModelName("갤럭시 S25", "", "256GB"), "SMS931EB", "code", null), got[unread.number])
        // 배운 이름표에도 코드 열쇠는 색 없이 적어요(두 박스가 같은 이름일 때)
        val twin = galaxy("7778889")
        val pair = listOf(read, twin)
        val pairKeys = mapOf(read.number to s25Keys, twin.number to s25Keys)
        val pairOwn = mapOf(read.number to s25Label, twin.number to s25Label)
        val lessons = LabelNames.lessons(pair, LabelNames.collect(pair, pairOwn, pairKeys, null, emptySet()), pairKeys)
        assertEquals(ModelName("갤럭시 S25", "", "256GB"), lessons.put["SMS931EB"])
        assertEquals(s25Navy, lessons.put["8806097000013"])
        // 표에 없는 모델도 코드로는 색을 옮기지 않아요
        val unknown = LabelText("갤럭시", "SM-A999NZAA|그레이|128GB", "SM-A999NZAA", ModelName("SM-A999N", "그레이", "128GB"), sure = false)
        val other = names(
            listOf(read, unread),
            mapOf(read.number to unknown),
            mapOf(read.number to Keys("갤럭시", "SMA999AA", null, false), unread.number to Keys("갤럭시", "SMA999AA", null, false)),
        )
        assertEquals(ModelName("SM-A999N", "", "128GB"), other[unread.number]!!.name)
    }

    @Test
    fun sameGtinOwnConflictIgnoresBoth() {
        // 같은 상품 바코드 두 박스의 자기 라벨이 다르면(그레이·블랙) 하나는 잘못 읽혔거나 상품 바코드가 옆 박스 것이에요:
        // 둘 다 안 써요(자기 라벨 ①도, 다른 박스로 옮기기 ③⑤도, 배운 이름표로 붙이기도)
        val one = galaxy("1112223")
        val two = galaxy("4445556")
        val unread = galaxy("7778889")
        val black = LabelText("갤럭시", "SM-A175NZKA", "SM-A175NZKA", ModelName("갤럭시 A17", "블랙", "128GB"), sure = true)
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097679431", a17))
        val phones = listOf(one, two, unread)
        val keys = mapOf(one.number to a17Keys, two.number to a17Keys.copy(code = "SMA175AK"), unread.number to a17Keys)
        val set = LabelNames.collect(phones, mapOf(one.number to a17Label, two.number to black), keys, learned, emptySet())
        assertEquals(emptySet<String>(), set.own.keys)
        assertEquals(setOf(one.number, two.number), set.doubted)
        assertEquals(emptySet<String>(), set.byKey.keys)
        val got = LabelNames.resolve(phones, set, keys)
        assertEquals(listOf(null, null, null), phones.map { got[it.number] })
        // 배운 이름표에서는 그 상품 바코드를 지워요
        val lessons = LabelNames.lessons(phones, set, keys)
        assertEquals(Lessons(emptyMap(), setOf("8806097679431")), lessons)
        // 빈칸만 다르면 다툼이 아니에요
        val spaced = a17Label.copy(name = ModelName("갤럭시A17", "그레이", "128 GB"))
        val same = mapOf(one.number to a17Keys, two.number to a17Keys, unread.number to a17Keys)
        val ok = LabelNames.collect(phones, mapOf(one.number to a17Label, two.number to spaced), same, null, emptySet())
        assertEquals(setOf(one.number, two.number), ok.own.keys)
        assertEquals(a17, LabelNames.resolve(phones, ok, same)[unread.number]!!.name)
    }

    @Test
    fun noCopyOntoDoubtedBox() {
        // 자기 라벨에서 표와 어긋난 읽기가 나온(아직 안 정해진) 박스에는 같은 열쇠의 이름을 옮기지 않아요(③⑤, 배운 이름표로도)
        val read = galaxy("1112223")
        val doubtful = galaxy("4445556")
        val phones = listOf(read, doubtful)
        val keys = mapOf(read.number to a17Keys, doubtful.number to a17Keys)
        val own = mapOf(read.number to a17Label)
        val set = LabelNames.collect(phones, own, keys, null, setOf(doubtful.number))
        assertTrue(doubtful.number in set.doubted)
        val got = LabelNames.resolve(phones, set, keys)
        assertNull(got[doubtful.number])
        assertEquals("own", got[read.number]!!.from)
        // 의심이 없으면 옮겨요
        assertEquals(LabelName(a17, "8806097679431", "gtin", "SM-A175NZAA"), names(phones, own, keys)[doubtful.number])
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097679431", a17))
        assertNull(names(listOf(doubtful), emptyMap(), keys, learned, setOf(doubtful.number))[doubtful.number])
        assertEquals(a17, names(listOf(doubtful), emptyMap(), keys, learned)[doubtful.number]!!.name)
    }

    @Test
    fun noGtinCopyWhenCodeContradicts() {
        // 상품 바코드가 같아도 그 박스의 모델 코드(번호 바코드 자체)가 라벨 SKU와 어긋나면(SMA175AK = 블랙 코드) 옮기지 않아요:
        // 그 상품 바코드가 옆 박스 것일 수 있어요
        val read = galaxy("1112223")
        val black = galaxy("4445556")
        val grey = galaxy("7778889")
        val noCode = galaxy("2223334")
        val phones = listOf(read, black, grey, noCode)
        val keys = mapOf(
            read.number to a17Keys,
            black.number to a17Keys.copy(code = "SMA175AK"),
            grey.number to a17Keys,
            noCode.number to a17Keys.copy(code = null),
        )
        val set = LabelNames.collect(phones, mapOf(read.number to a17Label), keys, null, emptySet())
        assertEquals(setOf(black.number), set.doubted)
        val got = LabelNames.resolve(phones, set, keys)
        assertNull(got[black.number])
        assertEquals("gtin", got[grey.number]!!.from)
        assertEquals("gtin", got[noCode.number]!!.from)
    }

    @Test
    fun learnedGtinNameCheckedAgainstCode() {
        // 최종 검토 C2: 배운 이름표의 상품 바코드 이름도 박스의 모델 코드와 맞춰 봐요(라벨 열쇠가 없어서 이름으로).
        // 옆 박스(S26)의 상품 바코드가 붙은 A17 박스(모델 코드 SMA175AA)에는 그 이름을 옮기지 않아요
        val learned = book("label-models.txt")
        val s26Gtin = "8806097000037"
        val s26 = ModelName("갤럭시 S26", "블랙", "256GB")
        assertNull(learned.put(s26Gtin, s26))
        val a17Box = galaxy("4445556")
        val s26Box = galaxy("7778889")
        val s26Big = galaxy("2223334")
        val noCode = galaxy("5556667")
        val phones = listOf(a17Box, s26Box, s26Big, noCode)
        val keys = mapOf(
            a17Box.number to Keys("갤럭시", "SMA175AA", s26Gtin, false),
            s26Box.number to Keys("갤럭시", "SMS942EK", s26Gtin, false),
            s26Big.number to Keys("갤럭시", "SMS942FK", s26Gtin, false), // 같은 모델이어도 512GB 코드
            noCode.number to Keys("갤럭시", null, s26Gtin, false),
        )
        val set = LabelNames.collect(phones, emptyMap(), keys, learned, emptySet())
        assertEquals(setOf(a17Box.number, s26Big.number), set.doubted)
        val got = LabelNames.resolve(phones, set, keys)
        assertNull(got[a17Box.number])
        assertNull(got[s26Big.number])
        assertEquals(LabelName(s26, s26Gtin, "gtin", null), got[s26Box.number])
        assertEquals(LabelName(s26, s26Gtin, "gtin", null), got[noCode.number]) // 모델 코드가 없으면 견줄 것이 없어요
    }

    @Test
    fun keyNamesForResult() {
        // 결과 JSON의 label_keys: 열쇠 → 옮길 이름, 그 라벨 열쇠(통째로 맞을 때만), 이름을 낸 박스 번호들(배운 이름표면 빈 목록)
        val one = galaxy("1112223")
        val two = galaxy("4445556")
        val s25 = galaxy("7778889")
        val fold = galaxy("2223334")
        val foldName = ModelName("갤럭시 Z 폴드8", "실버 섀도우", "512GB")
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097000020", foldName))
        assertNull(learned.put("8806097679431", ModelName("옛 이름")))
        val phones = listOf(one, two, s25, fold)
        val keys = mapOf(
            one.number to a17Keys,
            two.number to a17Keys,
            s25.number to s25Keys,
            fold.number to Keys("갤럭시", null, "8806097000020", false),
        )
        val own = mapOf(one.number to a17Label, two.number to a17Label, s25.number to s25Label)
        val set = LabelNames.collect(phones, own, keys, learned, emptySet())
        assertEquals(
            mapOf(
                "8806097679431" to KeyName(a17, "SM-A175NZAA", listOf(one.number, two.number)), // 이번 목록이 배운 것보다 앞
                "SMA175AA" to KeyName(a17, "SM-A175NZAA", listOf(one.number, two.number)),
                "8806097000013" to KeyName(s25Navy, "SM-S931NDBE", listOf(s25.number)),
                "SMS931EB" to KeyName(ModelName("갤럭시 S25", "", "256GB"), null, listOf(s25.number)), // 색이 둘인 코드: 색·라벨 열쇠 빼고
                "8806097000020" to KeyName(foldName, null, emptyList()),
            ),
            set.byKey,
        )
    }

    @Test
    fun learnedBookUsedWhenNoSession() {
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097679431", a17))
        assertNull(learned.put("SMS931EB", ModelName("갤럭시 S25", "", "256GB")))
        val p = galaxy("4445556")
        val q = galaxy("7778889")
        val got = names(
            listOf(p, q),
            emptyMap(),
            mapOf(p.number to a17Keys, q.number to Keys("갤럭시", "SMS931EB", null, false)),
            learned,
        )
        assertEquals(LabelName(a17, "8806097679431", "gtin", null), got[p.number])
        assertEquals(LabelName(ModelName("갤럭시 S25", "", "256GB"), "SMS931EB", "code", null), got[q.number])
        // 이번 목록에 같은 열쇠의 라벨이 있으면 배운 것보다 앞이에요
        val r = galaxy("1112223")
        assertNull(learned.put("8806097679431", ModelName("옛 이름")))
        val again = names(listOf(r, p), mapOf(r.number to a17Label), mapOf(r.number to a17Keys, p.number to a17Keys), learned)
        assertEquals(a17, again[p.number]!!.name)
    }

    @Test
    fun lessonsNeedTwoBoxes() {
        // 배운 이름표에는 이번 목록에서 번호가 다른 두 박스 넘게 같은 이름(빈칸은 상관없이)으로 정해진 열쇠만 적어요(put).
        // 한 박스뿐이면 single(적힌 이름과 다를 때 지우기만), 서로 다른 이름이면 drop.
        val one = galaxy("1112223")
        val two = galaxy("4445556")
        val unread = galaxy("7778889")
        val phones = listOf(one, two, unread)
        val keys = mapOf(one.number to a17Keys, two.number to a17Keys, unread.number to a17Keys)
        val spaced = a17Label.copy(name = ModelName("갤럭시A17", "그레이", "128 GB"))
        fun lessons(own: Map<String, LabelText>, book: ModelBook? = null) =
            LabelNames.lessons(phones, LabelNames.collect(phones, own, keys, null, emptySet()), keys, book)
        assertEquals(Lessons(mapOf("8806097679431" to a17, "SMA175AA" to a17), emptySet()), lessons(mapOf(one.number to a17Label, two.number to spaced)))
        assertEquals(Lessons(emptyMap(), emptySet(), mapOf("8806097679431" to a17, "SMA175AA" to a17)), lessons(mapOf(one.number to a17Label)))
        // 모델 코드가 같은데 이름이 다르면(앱 표에 없는 모델의 용량) 그 코드를 지워요
        val unknown = LabelText("갤럭시", "SM-A999NZAA|그레이|128GB", "SM-A999NZAA", ModelName("SM-A999N", "그레이", "128GB"), sure = false)
        val code = Keys("갤럭시", "SMA999AA", null, false)
        val codeKeys = mapOf(one.number to code, two.number to code)
        val mixed = mapOf(one.number to unknown, two.number to unknown.copy(name = ModelName("SM-A999N", "그레이", "256GB")))
        val pair = listOf(one, two)
        assertEquals(Lessons(emptyMap(), setOf("SMA999AA")), LabelNames.lessons(pair, LabelNames.collect(pair, mixed, codeKeys, null, emptySet()), codeKeys))
        // 사장님이 라벨 열쇠 이름을 고쳤으면 고친 이름을 배워요
        val manual = book()
        assertNull(manual.put("SM-A175NZAA", ModelName("A17", "그레이", "128G")))
        assertEquals(ModelName("A17", "그레이", "128G"), lessons(mapOf(one.number to a17Label, two.number to a17Label), manual).put["8806097679431"])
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
    fun lineNamesFromCodeTable() {
        // ⑥ 모델 코드(0.1.0): 라벨 글씨를 못 읽었어도 번호 바코드의 모델 코드만으로 앱 표에서 이름을 내요(색이 하나이고 용량을 알 때만)
        val b = book()
        val s26 = ModelName("갤럭시 S26", "코발트 바이올렛", "256GB")
        val keys = Keys("갤럭시", "SMS942EV", null, false)
        assertEquals(ModelLine(s26.text, ModelState.NAMED) to "모델 코드", LabelNames.line(null, keys, b, LineStyle.LIVE))
        // ⑤ 같은 모델 코드 박스의 라벨 이름이 ⑥보다 앞
        val sameCode = LabelName(s26, "SMS942EV", "code", null)
        assertEquals(ModelLine(s26.text, ModelState.NAMED) to "같은 모델 박스", LabelNames.line(sameCode, keys, b, LineStyle.LIVE))
        // ④ 이름표의 모델 코드가 ⑥보다 앞
        val byBook = ModelName("S26 바이올렛", "", "")
        assertNull(b.put("SMS942EV", byBook))
        assertEquals(ModelLine(byBook.text, ModelState.NAMED) to "이름표", LabelNames.line(null, keys, b, LineStyle.LIVE))
        // 모르는 메모리 글자의 코드는 지금처럼 0.0.13 줄(처음 보는 모델, 출처 없음)
        val (line, source) = LabelNames.line(null, Keys("갤럭시", "SMF971XK", null, false), b, LineStyle.SHORT)
        assertEquals(ModelState.NEW, line.state)
        assertNull(source)
    }

    @Test
    fun putLabelHasCodeName() {
        // 결과 JSON 폰마다 code_name(0.1.0): 앱 표로 모델 코드에서 바로 낸 이름 {model, colour, capacity}, 없으면 null
        val set = LabelSet(emptyMap(), emptyMap(), emptySet())
        val j = JSONObject().putLabel(set, "1112223", Keys("갤럭시", "SMS942EV", null, false)).getJSONObject("code_name")
        assertEquals(listOf("갤럭시 S26", "코발트 바이올렛", "256GB"), listOf("model", "colour", "capacity").map { j.getString(it) })
        assertEquals(3, j.length())
        for (k in listOf(Keys("갤럭시", "SMF971XK", null, false), Keys("갤럭시", "SMS931EB", null, false), Keys("아이폰", null, "0195951419190", false), null)) {
            assertEquals(k.toString(), JSONObject.NULL, JSONObject().putLabel(set, "1112223", k).get("code_name"))
        }
    }

    @Test
    fun jsonShape() {
        // 결과 JSON(설계 점검 1.2): 폰마다 label은 자기 라벨에서 정해진 것만, 열쇠로 옮길 이름은 맨 위 label_keys에
        val own = a17Label.json() as JSONObject
        assertEquals(listOf("갤럭시 A17", "그레이", "128GB", "SM-A175NZAA"), listOf("model", "colour", "capacity", "key").map { own.getString(it) })
        assertEquals(4, own.length())
        val iphone = LabelText("아이폰", "IPHONE|18 PRO|BLACK|256GB", null, ModelName("아이폰 18 Pro", "블랙", "256GB"), sure = false).json() as JSONObject
        assertTrue(iphone.isNull("key"))
        assertEquals(JSONObject.NULL, (null as LabelText?).json())
        val key = KeyName(a17, "SM-A175NZAA", listOf("1112223", "4445556")).json()
        assertEquals(listOf("갤럭시 A17", "그레이", "128GB", "SM-A175NZAA"), listOf("model", "colour", "capacity", "label_key").map { key.getString(it) })
        assertEquals(listOf("1112223", "4445556"), key.getJSONArray("sources").let { a -> (0 until a.length()).map { a.getString(it) } })
        val learned = KeyName(ModelName("갤럭시 S25", "", "256GB"), null, emptyList()).json()
        assertTrue(learned.isNull("label_key"))
        assertEquals(0, learned.getJSONArray("sources").length())
        assertEquals("", learned.getString("colour"))
    }
}
