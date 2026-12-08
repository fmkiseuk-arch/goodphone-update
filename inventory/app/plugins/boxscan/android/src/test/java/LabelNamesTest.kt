package kr.goodphone.boxscan

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
        // 모델 코드가 같은(또는 없는) 박스끼리의 다툼이에요. 코드가 다르면 그 상품 바코드를 아예 빼요([productBarcodeSharedByTwoCodesIsTakenOff])
        val keys = mapOf(one.number to a17Keys, two.number to a17Keys, unread.number to a17Keys)
        val set = LabelNames.collect(phones, mapOf(one.number to a17Label, two.number to black), keys, learned, emptySet())
        assertEquals(emptySet<String>(), set.own.keys)
        assertEquals(setOf(one.number, two.number), set.doubted)
        // 어느 박스의 것이 틀렸는지 몰라요: 상품 바코드는 그대로 두 박스의 열쇠예요(사장님이 사진을 보고 이름을 붙이거나 [숫자가 달라요]를 눌러요)
        assertEquals(emptySet<String>(), set.strangers)
        assertEquals(a17Keys, set.trusted(one.number, keys[one.number]))
        assertEquals(emptySet<String>(), set.byKey.keys)
        val got = LabelNames.resolve(phones, set, keys)
        assertEquals(listOf(null, null, null), phones.map { got[it.number] })
        // 배운 이름표에서는 그 상품 바코드를 지워요. 두 박스의 모델 코드도 같아서 그 코드도 다툰 열쇠예요(완성본 검토 N2: 옮기지도 배우지도 않고 지워요)
        assertEquals(setOf("8806097679431", "SMA175AA"), set.blocked)
        val lessons = LabelNames.lessons(phones, set, keys)
        assertEquals(Lessons(emptyMap(), setOf("8806097679431", "SMA175AA")), lessons)
        // 빈칸만 다르면 다툼이 아니에요
        val spaced = a17Label.copy(name = ModelName("갤럭시A17", "그레이", "128 GB"))
        val same = mapOf(one.number to a17Keys, two.number to a17Keys, unread.number to a17Keys)
        val ok = LabelNames.collect(phones, mapOf(one.number to a17Label, two.number to spaced), same, null, emptySet())
        assertEquals(setOf(one.number, two.number), ok.own.keys)
        assertEquals(a17, LabelNames.resolve(phones, ok, same)[unread.number]!!.name)
    }

    @Test
    fun noCopyOntoDoubtedBox() {
        // 자기 라벨에서 표와 어긋난 읽기가 나온(아직 안 정해진) 박스에는 같은 상품 바코드의 이름을 옮기지 않아요(③, 배운 이름표로도).
        // 완성본: 같은 모델 코드 박스의 이름(⑤)은 붙여요. 모델 코드는 그 박스 자기 번호 바코드에 든 것이라 옆 박스 것일 수 없어요
        val read = galaxy("1112223")
        val doubtful = galaxy("4445556")
        val phones = listOf(read, doubtful)
        val keys = mapOf(read.number to a17Keys, doubtful.number to a17Keys.copy(code = null))
        val own = mapOf(read.number to a17Label)
        val set = LabelNames.collect(phones, own, keys, null, setOf(doubtful.number))
        assertTrue(doubtful.number in set.doubted)
        // 라벨 글씨가 어긋나게 읽힌 것은 상품 바코드가 옆 박스 것이라는 증거가 아니에요: 상품 바코드는 그대로 그 박스의 열쇠예요
        assertEquals(emptySet<String>(), set.strangers)
        val got = LabelNames.resolve(phones, set, keys)
        assertNull(got[doubtful.number])
        assertEquals("own", got[read.number]!!.from)
        val coded = mapOf(read.number to a17Keys, doubtful.number to a17Keys)
        val byCode = LabelNames.collect(phones, own, coded, null, setOf(doubtful.number))
        assertTrue(doubtful.number in byCode.doubted)
        assertEquals(a17Keys, byCode.trusted(doubtful.number, coded[doubtful.number]))
        assertEquals(LabelName(a17, "SMA175AA", "code", "SM-A175NZAA"), LabelNames.resolve(phones, byCode, coded)[doubtful.number])
        // 의심이 없으면 옮겨요
        assertEquals(LabelName(a17, "8806097679431", "gtin", "SM-A175NZAA"), names(phones, own, keys)[doubtful.number])
        val learned = book("label-models.txt")
        assertNull(learned.put("8806097679431", a17))
        assertNull(names(listOf(doubtful), emptyMap(), keys, learned, setOf(doubtful.number))[doubtful.number])
        assertEquals(a17, names(listOf(doubtful), emptyMap(), keys, learned)[doubtful.number]!!.name)
    }

    @Test
    fun noGtinCopyWhenCodeContradicts() {
        // 상품 바코드가 같아도 그 박스의 모델 코드(번호 바코드 자체)가 그 상품 바코드 라벨의 SKU와 어긋나면(SMA175AK = 블랙 코드) 옮기지 않아요:
        // 그 상품 바코드는 옆 박스 것이에요. 완성본: 그 박스에서는 상품 바코드를 빼요([LabelSet.strangers])
        val read = galaxy("1112223")
        val black = galaxy("4445556")
        val noCode = galaxy("2223334")
        val phones = listOf(read, black, noCode)
        // 라벨이 읽힌 박스의 모델 코드를 모를 때예요(모델 코드가 둘 보이면 그 상품 바코드는 모두에서 빼요: 아래)
        val keys = mapOf(
            read.number to a17Keys.copy(code = null),
            black.number to a17Keys.copy(code = "SMA175AK"),
            noCode.number to a17Keys.copy(code = null),
        )
        val own = mapOf(read.number to a17Label)
        val set = LabelNames.collect(phones, own, keys, null, emptySet())
        assertEquals(setOf(black.number), set.doubted)
        assertEquals(setOf(black.number), set.strangers)
        val trusted = set.trusted(black.number, keys[black.number])
        assertEquals(Keys("갤럭시", "SMA175AK", null, false), trusted)
        assertEquals(keys[noCode.number], set.trusted(noCode.number, keys[noCode.number]))
        val got = LabelNames.resolve(phones, set, keys)
        assertNull(got[black.number])
        assertEquals("gtin", got[noCode.number]!!.from)
        // 사장님 이름표에 그 상품 바코드의 이름이 있어도(②) 이 박스에는 자기 모델 코드의 이름(⑥)이에요
        val owner = book()
        assertNull(owner.put("8806097679431", a17))
        assertEquals(ModelLine("갤럭시 A17 블랙 128GB", ModelState.NAMED) to "모델 코드", LabelNames.line(got[black.number], trusted, owner, LineStyle.LIVE))
        assertEquals(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED) to "이름표", LabelNames.line(got[noCode.number], keys[noCode.number], owner, LineStyle.LIVE))
        val lines = LabelNames.lines(phones, set, keys, owner, LineStyle.LIVE)
        assertEquals(ModelLine("갤럭시 A17 블랙 128GB", ModelState.NAMED) to "모델 코드", lines[black.number])
        assertEquals(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED) to "이름표", lines[noCode.number])
        // 모델 코드가 둘 보이면(그레이 코드 박스도 같은 상품 바코드) 어느 박스 것인지 몰라서 모두에서 빼요: 코드가 있는 박스는 자기 코드로 이름이 나와요
        val grey = galaxy("7778889")
        val four = phones + grey
        val keys4 = keys + (read.number to a17Keys) + (grey.number to a17Keys)
        val split = LabelNames.collect(four, own, keys4, null, emptySet())
        assertEquals(four.map { it.number }.toSet(), split.strangers)
        assertEquals(emptySet<String>(), split.doubted)
        val names4 = LabelNames.resolve(four, split, keys4)
        assertEquals("own", names4[read.number]!!.from)
        assertEquals(LabelName(a17, "SMA175AA", "code", "SM-A175NZAA"), names4[grey.number])
        assertNull(names4[black.number])
        assertNull(names4[noCode.number])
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
        // 박스 하나씩(그 상품 바코드가 붙은 박스의 모델 코드가 하나일 때)
        fun alone(p: Phone): LabelSet = LabelNames.collect(listOf(p), emptyMap(), keys, learned, emptySet())
        for (wrong in listOf(a17Box, s26Big)) {
            val set = alone(wrong)
            assertEquals(setOf(wrong.number), set.doubted)
            assertEquals(setOf(wrong.number), set.strangers) // 완성본: 그 박스에서 상품 바코드를 빼요
            assertNull(LabelNames.resolve(listOf(wrong), set, keys)[wrong.number])
        }
        for (right in listOf(s26Box, noCode)) { // 모델 코드가 없으면 견줄 것이 없어요
            val set = alone(right)
            assertEquals(emptySet<String>(), set.doubted)
            assertEquals(emptySet<String>(), set.strangers)
            assertEquals(LabelName(s26, s26Gtin, "gtin", null), LabelNames.resolve(listOf(right), set, keys)[right.number])
        }
        val pair = listOf(s26Box, noCode)
        assertEquals(listOf("gtin", "gtin"), pair.map { LabelNames.resolve(pair, LabelNames.collect(pair, emptyMap(), keys, learned, emptySet()), keys)[it.number]!!.from })
        // 완성본: 한 목록에서 그 상품 바코드에 모델 코드가 여럿이면 어느 박스 것인지 몰라서 모두에서 빼요(이름은 자기 모델 코드로: 앱 표 ⑥)
        val set = LabelNames.collect(phones, emptyMap(), keys, learned, emptySet())
        assertEquals(phones.map { it.number }.toSet(), set.strangers)
        assertEquals(emptySet<String>(), set.doubted)
        assertEquals(listOf(null, null, null, null), phones.map { LabelNames.resolve(phones, set, keys)[it.number] })
        val lines = LabelNames.lines(phones, set, keys, book(), LineStyle.LIVE)
        assertEquals(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED) to "모델 코드", lines[a17Box.number])
        assertEquals(ModelLine("갤럭시 S26 블랙 256GB", ModelState.NAMED) to "모델 코드", lines[s26Box.number])
        assertEquals(ModelLine("갤럭시 S26 블랙 512GB", ModelState.NAMED) to "모델 코드", lines[s26Big.number])
        assertEquals(ModelState.UNKNOWN, lines.getValue(noCode.number).first.state)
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

    // ---- 완성본(0.1.0-6): 짧은 모델 코드의 씨앗(⑥), 네모 코드 앞 3자의 모델(⑦), 또렷한 한 박스로 배우기 ----

    private val ultraCream = ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB")
    private val ultraGraphite = ModelName("갤럭시 Z 폴드8 울트라", "그라파이트", "256GB")
    private val creamLabel = LabelText("갤럭시", "SM-F976NZWP", "SM-F976NZWP", ultraCream, sure = false)
    private val graphiteLabel = LabelText("갤럭시", "SM-F976NZKP", "SM-F976NZKP", ultraGraphite, sure = false)
    private fun short(code: String = "CTKSM", gtin: String? = null, matrix: String? = null) = Keys("갤럭시", code, gtin, false, matrix)
    private fun nameJson(j: JSONObject) = listOf("model", "colour", "capacity").map { j.getString(it) }

    @Test
    fun seedNamesABoxFromItsNumberBarcodeAlone() {
        val p = galaxy("1112223")
        val keys = mapOf(p.number to short())
        val set = LabelNames.collect(listOf(p), emptyMap(), keys, null, emptySet())
        assertEquals(mapOf("CTKSM" to KeyName(ultraCream, "SM-F976NZWP", emptyList())), set.seeded)
        val got = LabelNames.resolve(listOf(p), set, keys)
        assertEquals(LabelName(ultraCream, "CTKSM", "seed", "SM-F976NZWP"), got[p.number])
        val line = LabelNames.line(got[p.number], keys[p.number], book(), LineStyle.LIVE)
        assertEquals(ModelLine(ultraCream.text, ModelState.NAMED) to "모델 코드", line)
        assertTrue(LabelNames.complete(line))
        // 결과 JSON: JS의 ⑥이 쓰는 code_name에 씨앗 이름, 색 칸을 보일 코드
        val j = JSONObject().putLabel(set, p.number, keys[p.number])
        assertEquals(listOf("갤럭시 Z 폴드8 울트라", "크림", "256GB"), nameJson(j.getJSONObject("code_name")))
        assertEquals(true, j.getBoolean("code_one_colour"))
        // ④ 이름표의 모델 코드(사장님이 붙인 이름)가 씨앗보다 앞
        val b = book()
        assertNull(b.put("CTKSM", ModelName("폴드8U", "크림", "256")))
        assertEquals(ModelLine("폴드8U 크림 256", ModelState.NAMED) to "이름표", LabelNames.line(got[p.number], keys[p.number], b, LineStyle.LIVE))
        // 씨앗이 없는 짧은 코드는 처음 보는 모델(이름을 한 번 붙이면 그 코드 박스가 모두 그 이름)
        val q = galaxy("4445556")
        val unknown = mapOf(q.number to short("CT00M"))
        val none = LabelNames.collect(listOf(q), emptyMap(), unknown, null, emptySet())
        assertEquals(emptyMap<String, KeyName>(), none.seeded)
        assertNull(LabelNames.resolve(listOf(q), none, unknown)[q.number])
        assertEquals(ModelLine("처음 보는 모델", ModelState.NEW) to null, LabelNames.line(null, unknown[q.number], book(), LineStyle.SHORT))
        val nj = JSONObject().putLabel(none, q.number, unknown[q.number])
        assertEquals(JSONObject.NULL, nj.get("code_name"))
        assertEquals(true, nj.getBoolean("code_one_colour"))
    }

    @Test
    fun sessionLabelBeatsSeed() {
        // 이번 목록에서 그 코드 박스의 라벨이 정해졌으면 씨앗은 안 써요(씨앗과 달라도 두 번 같게 읽힌 라벨이 이겨요)
        val read = galaxy("1112223")
        val unread = galaxy("4445556")
        val phones = listOf(read, unread)
        val keys = mapOf(read.number to short(), unread.number to short())
        val set = LabelNames.collect(phones, mapOf(read.number to graphiteLabel), keys, null, emptySet())
        assertEquals(emptyMap<String, KeyName>(), set.seeded)
        val got = LabelNames.resolve(phones, set, keys)
        assertEquals(LabelName(ultraGraphite, "SM-F976NZKP", "own", "SM-F976NZKP"), got[read.number])
        assertEquals(LabelName(ultraGraphite, "CTKSM", "code", "SM-F976NZKP"), got[unread.number])
        // 의심 박스에도 씨앗 이름이 붙지 않게 code_name은 비워요
        assertEquals(JSONObject.NULL, JSONObject().putLabel(set, unread.number, keys[unread.number]).get("code_name"))
        // 그 코드 박스들의 라벨이 서로 다르면 옮기지도, 씨앗을 쓰지도 않아요
        val third = galaxy("7778889")
        val three = listOf(read, unread, third)
        val keys3 = keys + (third.number to short())
        val clash = LabelNames.collect(three, mapOf(read.number to graphiteLabel, third.number to creamLabel), keys3, null, emptySet())
        assertTrue("CTKSM" in clash.blocked)
        assertEquals(emptyMap<String, KeyName>(), clash.seeded)
        assertNull(LabelNames.resolve(three, clash, keys3)[unread.number])
    }

    @Test
    fun learnedCodeNameBeatsSeed() {
        // 배운 이름표에 그 코드가 있으면(앞선 목록에서 라벨로 배운 것) 씨앗 대신 배운 이름
        val learned = book("label-models.txt")
        assertNull(learned.put("CTKSM", ultraGraphite))
        val p = galaxy("1112223")
        val keys = mapOf(p.number to short())
        val set = LabelNames.collect(listOf(p), emptyMap(), keys, learned, emptySet())
        assertEquals(emptyMap<String, KeyName>(), set.seeded)
        assertEquals(LabelName(ultraGraphite, "CTKSM", "code", null), LabelNames.resolve(listOf(p), set, keys)[p.number])
    }

    @Test
    fun seedSurvivesANeighboursProductBarcode() {
        // 씨앗이 있는 박스에 옆 박스의 상품 바코드가 붙었으면(그 상품 바코드 라벨의 SKU가 씨앗과 다름) 옮기지 않고 씨앗 이름
        val mine = galaxy("1112223")
        val neighbour = galaxy("4445556")
        val gtin = "8806097000013"
        val phones = listOf(mine, neighbour)
        // 옆 박스의 모델 코드를 모를 때(코드가 둘 보이면 그 상품 바코드는 아예 안 써요: [productBarcodeSharedByTwoCodesIsTakenOff])
        val keys = mapOf(mine.number to short("CTKSM", gtin), neighbour.number to Keys("갤럭시", null, gtin, false))
        val set = LabelNames.collect(phones, mapOf(neighbour.number to graphiteLabel), keys, null, emptySet())
        assertEquals(setOf(mine.number), set.doubted)
        assertEquals(setOf(mine.number), set.strangers)
        assertEquals(short("CTKSM"), set.trusted(mine.number, keys[mine.number]))
        // 사장님 이름표에 그 상품 바코드의 이름이 있어도(②) 이 박스에는 씨앗 이름이에요
        val owner = book()
        assertNull(owner.put(gtin, ultraGraphite))
        assertEquals(
            ModelLine("갤럭시 Z 폴드8 울트라 크림 256GB", ModelState.NAMED) to "모델 코드",
            LabelNames.lines(phones, set, keys, owner, LineStyle.LIVE)[mine.number],
        )
        assertEquals(LabelName(ultraCream, "CTKSM", "seed", "SM-F976NZWP"), LabelNames.resolve(phones, set, keys)[mine.number])
        val j = JSONObject().putLabel(set, mine.number, keys[mine.number])
        assertEquals(true, j.getBoolean("label_doubt"))
        assertEquals(listOf("갤럭시 Z 폴드8 울트라", "크림", "256GB"), nameJson(j.getJSONObject("code_name")))
        // 배운 이름표의 상품 바코드 이름이 씨앗과 어긋나도 같아요
        val learned = book("label-models.txt")
        assertNull(learned.put(gtin, ultraGraphite))
        val alone = mapOf(mine.number to short("CTKSM", gtin))
        val byBook = LabelNames.collect(listOf(mine), emptyMap(), alone, learned, emptySet())
        assertEquals(setOf(mine.number), byBook.doubted)
        assertEquals(setOf(mine.number), byBook.strangers)
        assertEquals("seed", LabelNames.resolve(listOf(mine), byBook, alone)[mine.number]!!.from)
        // 상품 바코드 이름이 씨앗과 맞으면 순서대로 ③(같은 모델 박스)
        val agreeing = book("agreeing.txt")
        assertNull(agreeing.put(gtin, ultraCream))
        val ok = LabelNames.collect(listOf(mine), emptyMap(), alone, agreeing, emptySet())
        assertEquals(emptySet<String>(), ok.doubted)
        assertEquals(emptySet<String>(), ok.strangers)
        // 사장님 이름표의 상품 바코드 이름이 씨앗과 어긋날 때도 그 상품 바코드를 빼요(배운 이름표가 없어도)
        val byOwner = LabelNames.collect(listOf(mine), emptyMap(), alone, null, emptySet(), owner)
        assertEquals(setOf(mine.number), byOwner.strangers)
        assertEquals(
            ModelLine("갤럭시 Z 폴드8 울트라 크림 256GB", ModelState.NAMED) to "모델 코드",
            LabelNames.lines(listOf(mine), byOwner, alone, owner, LineStyle.LIVE)[mine.number],
        )
        // 견줄 이름이 하나도 없으면(이름표를 안 넘김) 빼지 않아요
        val blind = LabelNames.collect(listOf(mine), emptyMap(), alone, null, emptySet())
        assertEquals(emptySet<String>(), blind.strangers)
        assertEquals(LabelName(ultraCream, gtin, "gtin", null), LabelNames.resolve(listOf(mine), ok, alone)[mine.number])
    }

    @Test
    fun noGtinCopyWhenSessionCodeLabelContradicts() {
        // 짧은 코드는 글자만으로 SKU를 알 수 없어서, 이번 목록에서 그 코드 박스의 라벨 SKU와 견줘요:
        // 같은 코드 박스의 라벨(크림)과 그 박스에 붙은 상품 바코드의 라벨(그라파이트. 모델 코드를 모르는 박스)이 다르면 상품 바코드로는 옮기지 않아요
        val a = galaxy("1112223")
        val b = galaxy("4445556")
        val d = galaxy("7778889")
        val gtin = "8806097000013"
        val phones = listOf(a, b, d)
        val keys = mapOf(a.number to short("CT00M"), b.number to short("CT00M", gtin), d.number to Keys("갤럭시", null, gtin, false))
        val set = LabelNames.collect(phones, mapOf(a.number to creamLabel, d.number to graphiteLabel), keys, null, emptySet())
        assertEquals(setOf(b.number), set.doubted)
        assertEquals(setOf(b.number), set.strangers)
        // 상품 바코드의 이름(그라파이트)은 안 붙이고, 자기 모델 코드의 이름(크림, ⑤)을 붙여요
        assertEquals(LabelName(ultraCream, "CT00M", "code", "SM-F976NZWP"), LabelNames.resolve(phones, set, keys)[b.number])
        // 같은 SKU면 그대로 옮겨요
        val same = LabelNames.collect(phones, mapOf(a.number to creamLabel, d.number to creamLabel), keys, null, emptySet())
        assertEquals(emptySet<String>(), same.doubted)
        assertEquals(emptySet<String>(), same.strangers)
        assertEquals("gtin", LabelNames.resolve(phones, same, keys)[b.number]!!.from)
    }

    @Test
    fun productBarcodeSharedByTwoCodesIsTakenOff() {
        // 완성본: 한 상품 바코드에 모델 코드가 둘이면 한 박스에는 옆 박스의 상품 바코드가 붙은 거예요(같은 상품이면 코드도 같아요).
        // 어느 박스 것인지 알 수 없어서 그 박스들 모두에서 빼요: 옮기지도, 이름표에서 찾지도, 배우지도, 결과에 싣지도 않아요(이번 목록에 없던 것으로 쳐요).
        // 씨앗도 배운 이름도 없는 코드(CT00M) 박스가 옆 박스(CT11M)의 라벨 이름을 받지 않아요
        val mine = galaxy("1112223")
        val neighbour = galaxy("4445556")
        val gtin = "8806097000013"
        val phones = listOf(mine, neighbour)
        val keys = mapOf(mine.number to short("CT00M", gtin), neighbour.number to short("CT11M", gtin))
        val learned = book("label-models.txt")
        assertNull(learned.put(gtin, ultraGraphite))
        val set = LabelNames.collect(phones, mapOf(neighbour.number to graphiteLabel), keys, learned, emptySet())
        assertEquals(setOf(mine.number, neighbour.number), set.strangers)
        assertEquals(short("CT00M"), set.trusted(mine.number, keys[mine.number]))
        assertEquals(short("CT11M"), set.trusted(neighbour.number, keys[neighbour.number]))
        assertFalse(gtin in set.byKey)
        assertFalse(gtin in set.blocked)
        assertEquals(emptySet<String>(), set.doubted)
        val got = LabelNames.resolve(phones, set, keys)
        assertNull(got[mine.number])
        assertEquals("own", got[neighbour.number]!!.from)
        // 사장님 이름표에 그 상품 바코드의 이름이 있어도(②) 안 붙여요: 이름 없는 박스는 자기 모델 코드로 이름을 붙이게 돼요
        val owner = book()
        assertNull(owner.put(gtin, ultraGraphite))
        val lines = LabelNames.lines(phones, set, keys, owner, LineStyle.LIVE)
        assertEquals(ModelState.NEW, lines.getValue(mine.number).first.state)
        assertEquals(ModelLine("갤럭시 Z 폴드8 울트라 그라파이트 256GB", ModelState.NAMED) to "라벨 글씨", lines[neighbour.number])
        val alone = LabelNames.collect(phones, emptyMap(), keys, learned, emptySet())
        assertEquals(listOf(null, null), phones.map { LabelNames.resolve(phones, alone, keys)[it.number] })
        // 두 박스 모두 자기 라벨이 있으면 둘 다 자기 라벨 그대로예요(라벨 다툼이 아니에요: 코드가 다른 상품이라고 말해 줘요). 같은 코드 박스로는 옮겨요
        val third = galaxy("7778889")
        val three = phones + third
        val keys3 = keys + (third.number to short("CT00M"))
        val both = LabelNames.collect(three, mapOf(mine.number to creamLabel, neighbour.number to graphiteLabel), keys3, null, emptySet())
        assertEquals(setOf(mine.number, neighbour.number), both.own.keys)
        assertEquals(emptySet<String>(), both.doubted)
        assertEquals(setOf(mine.number, neighbour.number), both.strangers)
        assertEquals(LabelName(ultraCream, "CT00M", "code", "SM-F976NZWP"), LabelNames.resolve(three, both, keys3)[third.number])
        // 배운 이름표에 그 상품 바코드는 적지도 지우지도 않고, 모델 코드는 그대로 배워요
        assertEquals(
            Lessons(mapOf("CT00M" to ultraCream, "CT11M" to ultraGraphite), emptySet()),
            LabelNames.lessons(three, both, keys3, strong = { true }),
        )
        // 코드가 같으면(같은 상품) 상품 바코드로 옮겨요. 모델 코드를 모르는 박스가 끼어도 같아요
        val same = mapOf(mine.number to short("CT11M", gtin), neighbour.number to short("CT11M", gtin), third.number to Keys("갤럭시", null, gtin, false))
        val ok = LabelNames.collect(three, mapOf(neighbour.number to graphiteLabel), same, null, emptySet())
        assertEquals(emptySet<String>(), ok.strangers)
        assertEquals(LabelName(ultraGraphite, gtin, "gtin", "SM-F976NZKP"), LabelNames.resolve(three, ok, same)[mine.number])
        assertEquals(LabelName(ultraGraphite, gtin, "gtin", "SM-F976NZKP"), LabelNames.resolve(three, ok, same)[third.number])
        // 아이폰은 모델 코드가 없어서 이 규칙과 상관없어요
        val iphones = listOf(Phone("아이폰", "QW3RT5YU8P", "자동"), Phone("아이폰", "ZX9CV2BN4M", "자동"))
        val upc = iphones.associate { it.number to Keys("아이폰", null, "0195951419190", false) }
        assertEquals(emptySet<String>(), LabelNames.collect(iphones, emptyMap(), upc, null, emptySet()).strangers)
    }

    @Test
    fun codeNameReachesADoubtedBox() {
        // 완성본: 같은 모델 코드 박스의 라벨 이름(⑤)은 그 박스 자기 번호 바코드의 코드로 붙는 이름이라, 라벨 글씨가 어긋나게 읽힌 박스에도 붙여요
        val read = galaxy("1112223")
        val troubled = galaxy("4445556")
        val phones = listOf(read, troubled)
        val keys = mapOf(read.number to short("CT00M"), troubled.number to short("CT00M"))
        val set = LabelNames.collect(phones, mapOf(read.number to creamLabel), keys, null, setOf(troubled.number))
        assertEquals(setOf(troubled.number), set.doubted)
        assertEquals(emptySet<String>(), set.strangers)
        val got = LabelNames.resolve(phones, set, keys)
        assertEquals(LabelName(ultraCream, "CT00M", "code", "SM-F976NZWP"), got[troubled.number])
        assertTrue(LabelNames.complete(LabelNames.line(got[troubled.number], keys[troubled.number], book(), LineStyle.LIVE)))
        // 배운 이름표의 코드 이름도 붙여요
        val learned = book("label-models.txt")
        assertNull(learned.put("CT00M", ultraCream))
        val one = mapOf(troubled.number to short("CT00M"))
        val byBook = LabelNames.collect(listOf(troubled), emptyMap(), one, learned, setOf(troubled.number))
        assertEquals(LabelName(ultraCream, "CT00M", "code", null), LabelNames.resolve(listOf(troubled), byBook, one)[troubled.number])
        // 색이 둘일 수 있는 이통사 코드는 지금처럼 색 없이
        val s25 = mapOf(read.number to s25Keys, troubled.number to Keys("갤럭시", "SMS931EB", null, false))
        val navy = LabelNames.collect(phones, mapOf(read.number to s25Label), s25, null, setOf(troubled.number))
        assertEquals(LabelName(ModelName("갤럭시 S25", "", "256GB"), "SMS931EB", "code", null), LabelNames.resolve(phones, navy, s25)[troubled.number])
    }

    @Test
    fun learnedCodeNameGuardsAgainstANeighboursProductBarcode() {
        // 완성본: 씨앗이 없는 짧은 코드라도 배운 이름표에 그 코드의 이름이 있으면, 그 박스에 붙은 상품 바코드의 이름과 견줘요(앱 안 표로 가를 수 있는 이름끼리).
        // 다른 상품이면 상품 바코드의 이름은 안 붙이고 자기 코드의 이름을 붙여요
        val gtin = "8806097000013"
        val p = galaxy("1112223")
        val keys = mapOf(p.number to short("CT00M", gtin))
        val learned = book("label-models.txt")
        assertNull(learned.put("CT00M", ultraCream))
        assertNull(learned.put(gtin, ultraGraphite))
        val set = LabelNames.collect(listOf(p), emptyMap(), keys, learned, emptySet())
        assertEquals(setOf(p.number), set.doubted)
        assertEquals(setOf(p.number), set.strangers)
        assertEquals(short("CT00M"), set.trusted(p.number, keys[p.number]))
        assertEquals(LabelName(ultraCream, "CT00M", "code", null), LabelNames.resolve(listOf(p), set, keys)[p.number])
        // 같은 상품이면 순서대로 ③
        val agreeing = book("agreeing.txt")
        assertNull(agreeing.put("CT00M", ultraCream))
        assertNull(agreeing.put(gtin, ultraCream))
        val ok = LabelNames.collect(listOf(p), emptyMap(), keys, agreeing, emptySet())
        assertEquals(emptySet<String>(), ok.doubted)
        assertEquals(emptySet<String>(), ok.strangers)
        assertEquals("gtin", LabelNames.resolve(listOf(p), ok, keys)[p.number]!!.from)
        // 사장님이 고쳐 적어서 배운 이름(앱 안 표에 없는 이름)은 견주지 않아요
        val typed = book("typed.txt")
        assertNull(typed.put("CT00M", ModelName("폴드8U", "크림", "256")))
        assertNull(typed.put(gtin, ultraCream))
        val loose = LabelNames.collect(listOf(p), emptyMap(), keys, typed, emptySet())
        assertEquals(emptySet<String>(), loose.doubted)
        assertEquals(emptySet<String>(), loose.strangers)
        // 사장님 이름표의 모델 코드 이름(④)과 상품 바코드 이름이 다른 상품일 때도 그 상품 바코드를 빼요: 모델 코드는 이 박스 자기 것이에요
        val owner = book()
        assertNull(owner.put("CT00M", ultraCream))
        val gtinOnly = book("gtin-only.txt")
        assertNull(gtinOnly.put(gtin, ultraGraphite))
        val byOwner = LabelNames.collect(listOf(p), emptyMap(), keys, gtinOnly, emptySet(), owner)
        assertEquals(setOf(p.number), byOwner.strangers)
        assertEquals(
            ModelLine("갤럭시 Z 폴드8 울트라 크림 256GB", ModelState.NAMED) to "이름표",
            LabelNames.lines(listOf(p), byOwner, keys, owner, LineStyle.LIVE)[p.number],
        )
    }

    @Test
    fun seedIsDroppedWhenTheSquareCodeSaysAnotherModel() {
        // 씨앗(폴드8 울트라)과 그 박스 네모 코드 앞 3자의 모델(AYH = 폴드8)이 다르면 둘 다 안 써요(앱 안 표가 틀렸거나 코드가 다시 쓰인 것)
        val p = galaxy("1112223")
        val keys = mapOf(p.number to short("CTKSM", matrix = "AYH"))
        val set = LabelNames.collect(listOf(p), emptyMap(), keys, null, emptySet())
        assertEquals(emptyMap<String, KeyName>(), set.seeded)
        assertEquals(emptyMap<String, String>(), set.byMatrix)
        assertNull(LabelNames.resolve(listOf(p), set, keys)[p.number])
        // 맞으면 씨앗 이름(네모 코드보다 앞)
        val ok = mapOf(p.number to short("CTKSM", matrix = "AYE"))
        val agreed = LabelNames.collect(listOf(p), emptyMap(), ok, null, emptySet())
        assertEquals("seed", LabelNames.resolve(listOf(p), agreed, ok)[p.number]!!.from)
    }

    @Test
    fun matrixNamesTheModelOnly() {
        // ⑦ 네모 코드만 읽힌 먼 박스: 앞 3자로 모델만(색·용량은 몰라요). 이름이 다 나온 것으로 치지 않아요
        val p = galaxy("1112223")
        val keys = mapOf(p.number to Keys("갤럭시", null, null, false, "AYE"))
        val set = LabelNames.collect(listOf(p), emptyMap(), keys, null, emptySet())
        assertEquals(mapOf("AYE" to "갤럭시 Z 폴드8 울트라"), set.byMatrix)
        val got = LabelNames.resolve(listOf(p), set, keys)
        assertEquals(LabelName(ModelName("갤럭시 Z 폴드8 울트라"), null, "matrix", null), got[p.number])
        val line = LabelNames.line(got[p.number], keys[p.number], book(), LineStyle.LIVE)
        assertEquals(ModelLine("갤럭시 Z 폴드8 울트라", ModelState.NAMED) to "네모 코드", line)
        assertFalse(LabelNames.complete(line))
        assertFalse(LabelNames.complete(ModelLine("처음 보는 모델", ModelState.NEW) to null))
        assertTrue(LabelNames.complete(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED) to "라벨 글씨"))
        val j = JSONObject().putLabel(set, p.number, keys[p.number])
        assertEquals(listOf("갤럭시 Z 폴드8 울트라", "", ""), nameJson(j.getJSONObject("matrix_name")))
        assertEquals(JSONObject.NULL, j.get("code_name"))
        // 모르는 앞 글자, 열쇠가 없는 폰은 null
        assertEquals(JSONObject.NULL, JSONObject().putLabel(set, p.number, Keys("갤럭시", null, null, false, "RFC")).get("matrix_name"))
        assertEquals(JSONObject.NULL, JSONObject().putLabel(set, p.number, null).get("matrix_name"))
        // 이통사 코드의 앱 표 이름(⑥)이 있으면 그것이 앞
        val coded = Keys("갤럭시", "SMF976AV", null, false, "AYE")
        val both = LabelNames.collect(listOf(p), emptyMap(), mapOf(p.number to coded), null, emptySet())
        val byCode = LabelNames.line(LabelNames.resolve(listOf(p), both, mapOf(p.number to coded))[p.number], coded, book(), LineStyle.LIVE)
        assertEquals(ModelLine("갤럭시 Z 폴드8 울트라 바이올렛 쉐도우 256GB", ModelState.NAMED) to "모델 코드", byCode)
        // 의심 박스에도 붙여요(옮긴 이름이 아니라 그 박스 자기 네모 코드의 것)
        val doubted = LabelNames.collect(listOf(p), emptyMap(), keys, null, setOf(p.number))
        assertEquals("matrix", LabelNames.resolve(listOf(p), doubted, keys)[p.number]!!.from)
    }

    @Test
    fun matrixLearnsFromThisListAndStaysSilentOnConflict() {
        val read = galaxy("1112223")
        val far = galaxy("4445556")
        val phones = listOf(read, far)
        fun square(prefix: String) = Keys("갤럭시", null, null, false, prefix)
        // 앱 안 표에 없는 앞 글자: 이번 목록에서 그 앞 글자 박스의 자기 라벨 모델이 하나면 그 모델
        val keys = mapOf(read.number to square("AZZ"), far.number to square("AZZ"))
        val set = LabelNames.collect(phones, mapOf(read.number to a17Label), keys, null, emptySet())
        assertEquals(mapOf("AZZ" to "갤럭시 A17"), set.byMatrix)
        assertEquals(LabelName(ModelName("갤럭시 A17"), null, "matrix", null), LabelNames.resolve(phones, set, keys)[far.number])
        // 그 앞 글자 박스들의 라벨 모델이 서로 다르면 말하지 않아요
        val third = galaxy("7778889")
        val three = phones + third
        val keys3 = keys + (third.number to square("AZZ"))
        val clash = LabelNames.collect(three, mapOf(read.number to a17Label, third.number to s25Label), keys3, null, emptySet())
        assertEquals(emptyMap<String, String>(), clash.byMatrix)
        assertNull(LabelNames.resolve(three, clash, keys3)[far.number])
        // 앱 안 표(AYE = 폴드8 울트라)와 이번 목록의 라벨(A17)이 다르면 그 앞 글자로는 말하지 않아요
        val aye = mapOf(read.number to square("AYE"), far.number to square("AYE"))
        val odd = LabelNames.collect(phones, mapOf(read.number to a17Label), aye, null, emptySet())
        assertEquals(emptyMap<String, String>(), odd.byMatrix)
        assertNull(LabelNames.resolve(phones, odd, aye)[far.number])
        // 같은 모델이면 그대로
        val sameModel = LabelNames.collect(phones, mapOf(read.number to creamLabel), aye, null, emptySet())
        assertEquals(mapOf("AYE" to "갤럭시 Z 폴드8 울트라"), sameModel.byMatrix)
        // 후속 검토 C3: 라벨을 못 읽은 박스도 자기 모델 코드로 그 앞 글자의 모델을 알려 줘요(씨앗이 있는 짧은 코드)
        val watch = mapOf(read.number to Keys("갤럭시", "CTN6M", null, false, "AZZ"), far.number to square("AZZ"))
        val byCode = LabelNames.collect(phones, emptyMap(), watch, null, emptySet())
        assertEquals(mapOf("AZZ" to "갤럭시 워치9 44mm LTE"), byCode.byMatrix)
        assertEquals(LabelName(ModelName("갤럭시 워치9 44mm LTE"), null, "matrix", null), LabelNames.resolve(phones, byCode, watch)[far.number])
        // 그 모델 코드의 모델(앱 표의 SMA175AA = A17)이 앱 안 표의 앞 글자(AYE = 폴드8 울트라)와 다르면 그 앞 글자로는 말하지 않아요
        val mixed = mapOf(read.number to Keys("갤럭시", "SMA175AA", null, false, "AYE"), far.number to square("AYE"))
        val silent = LabelNames.collect(phones, emptyMap(), mixed, null, emptySet())
        assertEquals(emptyMap<String, String>(), silent.byMatrix)
        assertNull(LabelNames.resolve(phones, silent, mixed)[far.number])
    }

    @Test
    fun oneStrongBoxTeachesItsCode() {
        // 색·용량까지 하나로 정하는 모델 코드는 한 박스여도 라벨이 또렷하게 정해졌으면(4표 넘게, 다른 표·의심 없이) 배워요. 상품 바코드는 그대로 두 박스가 있어야 해요
        val one = galaxy("1112223")
        val gtin = "8806097000013"
        val keys = mapOf(one.number to short("CT00M", gtin))
        val set = LabelNames.collect(listOf(one), mapOf(one.number to creamLabel), keys, null, emptySet())
        assertEquals(Lessons(emptyMap(), emptySet(), mapOf(gtin to ultraCream, "CT00M" to ultraCream)), LabelNames.lessons(listOf(one), set, keys))
        assertEquals(
            Lessons(mapOf("CT00M" to ultraCream), emptySet(), mapOf(gtin to ultraCream)),
            LabelNames.lessons(listOf(one), set, keys, strong = { it.number == one.number }),
        )
        // 색이 둘일 수 있는 이통사 코드는 한 박스로는 안 배워요
        val s25 = galaxy("4445556")
        val s25Only = mapOf(s25.number to s25Keys)
        val s25Set = LabelNames.collect(listOf(s25), mapOf(s25.number to s25Label), s25Only, null, emptySet())
        assertEquals(emptyMap<String, ModelName>(), LabelNames.lessons(listOf(s25), s25Set, s25Only, strong = { true }).put)
        // 색이 하나인 이통사 코드는 배워요
        val a17Only = mapOf(one.number to a17Keys)
        val a17Set = LabelNames.collect(listOf(one), mapOf(one.number to a17Label), a17Only, null, emptySet())
        assertEquals(mapOf("SMA175AA" to a17), LabelNames.lessons(listOf(one), a17Set, a17Only, strong = { true }).put)
    }

    @Test
    fun ownersHandTypedGtinNameIsNotANeighbour() {
        // 완성본 검토 N1: 사장님 이름표의 상품 바코드 이름에 손으로 적은 용량("256")이 있어도 그 박스 자기 상품 바코드예요. 빼지 않고 이름표 이름을 보여요
        val p = galaxy("1112223")
        val keys = mapOf(p.number to s25Keys)
        val b = book()
        assertNull(b.put("8806097000013", ModelName("갤럭시 S25", "네이비", "256")))
        val set = LabelNames.collect(listOf(p), emptyMap(), keys, null, emptySet(), b)
        assertEquals(emptySet<String>(), set.strangers)
        assertEquals(emptySet<String>(), set.doubted)
        assertEquals(
            ModelLine("갤럭시 S25 네이비 256", ModelState.NAMED) to "이름표",
            LabelNames.lines(listOf(p), set, keys, b, LineStyle.LIVE)[p.number],
        )
        // 앱 표의 다른 용량(512GB)으로 적힌 이름은 지금처럼 옆 박스의 상품 바코드예요
        val other = book("other.txt")
        assertNull(other.put("8806097000013", ModelName("갤럭시 S25", "네이비", "512GB")))
        assertEquals(setOf(p.number), LabelNames.collect(listOf(p), emptyMap(), keys, null, emptySet(), other).strangers)
    }

    @Test
    fun labelsOfOneCodeThatDifferBlockTheCodeEvenWithASharedGtin() {
        // 완성본 검토 N2: 같은 모델 코드 박스들의 자기 라벨이 서로 다르면 그 코드로는 이름을 붙이지 않아요.
        // 두 박스의 상품 바코드가 같아서 라벨을 둘 다 버릴 때도 그래요(씨앗·배운 이름도 안 써요)
        val a = galaxy("1112223")
        val b = galaxy("4445556")
        val phones = listOf(a, b)
        val gtin = "8806097000099"
        val keys = mapOf(a.number to short(gtin = gtin), b.number to short(gtin = gtin))
        val violet = LabelText("갤럭시", "SM-F976NZVP", "SM-F976NZVP", ModelName("갤럭시 Z 폴드8 울트라", "바이올렛 쉐도우", "256GB"), sure = false)
        val own = mapOf(a.number to graphiteLabel, b.number to violet)
        val set = LabelNames.collect(phones, own, keys, null, emptySet())
        assertTrue("CTKSM" in set.blocked)
        assertEquals(emptyMap<String, KeyName>(), set.seeded)
        val got = LabelNames.resolve(phones, set, keys)
        assertNull(got[a.number])
        assertNull(got[b.number])
        assertTrue("CTKSM" in LabelNames.lessons(phones, set, keys).drop)
        // 배운 이름표에 그 코드가 있어도 안 써요
        val learned = book("label-models.txt")
        assertNull(learned.put("CTKSM", ultraCream))
        val withLearned = LabelNames.collect(phones, own, keys, learned, emptySet())
        assertNull(LabelNames.resolve(phones, withLearned, keys)[a.number])
        // 그 코드의 다른 박스 하나만 라벨이 쓰여도(상품 바코드가 없는 박스) 그 이름을 옮기지도 배우지도 않아요: 배운 것은 지우기만 해요
        val d = galaxy("7778889")
        val three = phones + d
        val keys3 = keys + (d.number to short())
        val set3 = LabelNames.collect(three, own + (d.number to creamLabel), keys3, null, emptySet())
        assertTrue("CTKSM" in set3.blocked)
        val got3 = LabelNames.resolve(three, set3, keys3)
        assertNull(got3[a.number])
        assertEquals(LabelName(ultraCream, "SM-F976NZWP", "own", "SM-F976NZWP"), got3[d.number])
        val lessons = LabelNames.lessons(three, set3, keys3, strong = { true })
        assertTrue("CTKSM" in lessons.drop)
        assertFalse("CTKSM" in lessons.put)
        assertFalse("CTKSM" in lessons.single)
        // 두 라벨이 같으면 지금처럼 막지 않아요
        val same = LabelNames.collect(phones, mapOf(a.number to graphiteLabel, b.number to graphiteLabel), keys, null, emptySet())
        assertFalse("CTKSM" in same.blocked)
        assertEquals(LabelName(ultraGraphite, "SM-F976NZKP", "own", "SM-F976NZKP"), LabelNames.resolve(phones, same, keys)[a.number])
    }

    @Test
    fun colourlessCodeNameIsNotComplete() {
        // 완성본 검토 S2: 색이 둘일 수 있는 모델 코드(S25 네이비·아이스블루 = SMS931EB)로 붙인 이름은 색이 없어요.
        // 이름은 보여 주되 다 나온 것이 아니에요(끝 신호·초록 ✔를 내지 않고 그 박스의 라벨 글씨를 계속 읽어요)
        val read = galaxy("1112223")
        val unread = galaxy("4445556")
        val phones = listOf(read, unread)
        val keys = mapOf(read.number to s25Keys, unread.number to Keys("갤럭시", "SMS931EB", null, false))
        val set = LabelNames.collect(phones, mapOf(read.number to s25Label), keys, null, emptySet())
        val lines = LabelNames.lines(phones, set, keys, book(), LineStyle.LIVE)
        assertEquals(ModelLine("갤럭시 S25 256GB", ModelState.NAMED, colourMissing = true) to "같은 모델 박스", lines[unread.number])
        assertFalse(LabelNames.complete(lines.getValue(unread.number)))
        assertEquals(ModelLine("갤럭시 S25 네이비 256GB", ModelState.NAMED) to "라벨 글씨", lines[read.number])
        assertTrue(LabelNames.complete(lines.getValue(read.number)))
        // 사장님 이름표의 그 코드 이름도 색이 없어요(이름표가 색을 빼고 적어요)
        val alone = listOf(unread)
        val aloneKeys = mapOf(unread.number to keys.getValue(unread.number))
        val owner = book("owner.txt")
        assertNull(owner.put("SMS931EB", ModelName("갤럭시 S25", "네이비", "256GB")))
        val byOwner = LabelNames.lines(alone, LabelNames.collect(alone, emptyMap(), aloneKeys, null, emptySet(), owner), aloneKeys, owner, LineStyle.LIVE).getValue(unread.number)
        assertEquals(ModelLine("갤럭시 S25 256GB", ModelState.NAMED, colourMissing = true) to "이름표", byOwner)
        assertFalse(LabelNames.complete(byOwner))
        // 배운 이름표의 그 코드 이름도 마찬가지
        val learned = book("label-models.txt")
        assertNull(learned.put("SMS931EB", ModelName("갤럭시 S25", "", "256GB")))
        val byLearned = LabelNames.lines(alone, LabelNames.collect(alone, emptyMap(), aloneKeys, learned, emptySet()), aloneKeys, book("empty.txt"), LineStyle.LIVE).getValue(unread.number)
        assertEquals(ModelLine("갤럭시 S25 256GB", ModelState.NAMED, colourMissing = true) to "같은 모델 박스", byLearned)
        assertFalse(LabelNames.complete(byLearned))
        // 사장님이 상품 바코드에 붙인 이름은 색 칸이 비어도 사장님이 정한 이름이에요: 다 나온 이름
        val gtinBook = book("gtin.txt")
        assertNull(gtinBook.put("8806097000013", ModelName("S25 256", "", "")))
        val one = listOf(read)
        val oneKeys = mapOf(read.number to s25Keys)
        val byGtin = LabelNames.lines(one, LabelNames.collect(one, emptyMap(), oneKeys, null, emptySet(), gtinBook), oneKeys, gtinBook, LineStyle.LIVE).getValue(read.number)
        assertEquals(ModelLine("S25 256", ModelState.NAMED) to "이름표", byGtin)
        assertTrue(LabelNames.complete(byGtin))
    }
}
