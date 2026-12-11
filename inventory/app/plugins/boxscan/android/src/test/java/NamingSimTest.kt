package kr.goodphone.boxscan

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.util.Random

/**
 * 가상 매장 시험(완성본): 진짜 상품을 아는 가상의 박스 목록을 수천 개 만들어 이름 찾기([LabelNames])를 통째로 돌려 봐요.
 * 바코드(모델 코드·네모 코드)와 정해진 라벨 글씨는 늘 진짜이고 빠질 수만 있어요(멀어서 안 읽힘). 거짓말은 옆 박스의 상품 바코드 하나예요.
 * 지키는 것:
 * (가) 앞뒤가 맞는 목록에서는 이름을 낼 수 있는 박스에 모두 진짜 이름이 나와요(괜한 의심으로 이름을 버리지 않아요).
 * (나) 옆 박스의 상품 바코드가 붙어도 틀린 이름은 나오지 않고(이름 없음은 돼요), 그 상품 바코드와 상관없는 박스는 그대로예요.
 *     그 상품 바코드가 다른 박스에도 있으면(모델 코드가 둘) 모두에서 빠져요. 앞뒤가 맞는 목록에서는 아무 박스의 상품 바코드도 빠지지 않아요.
 * (다) 목록의 순서를 바꿔도 같은 답이에요.
 * (라) 엉뚱한 값이 와도 죽지 않아요.
 * 모든 값은 지어낸 것이에요(모델·색·용량은 앱 안 표의 것).
 */
@RunWith(RobolectricTestRunner::class) // org.json
class NamingSimTest {
    @get:Rule val tmp = TemporaryFolder()

    /** 상품 하나: 라벨 열쇠, 진짜 이름, 번호 줄 바코드의 모델 코드, 네모 코드 앞 3자, 상품 바코드. */
    private class Sku(val key: String, val name: ModelName, val code: String, val matrix: String, val gtin: String)

    /** 박스 하나와 이번에 읽힌 것: 줄 바코드([line]), 네모 코드([square]), 상품 바코드([gtin]), 정해진 라벨 글씨([label]), 어긋난 읽기([doubtful]). */
    private class Box(val number: String, val sku: Sku, val line: Boolean, val square: Boolean, val gtin: String?, val label: Boolean, val doubtful: Boolean) {
        fun keys() = Keys("갤럭시", if (line) sku.code else null, gtin, false, if (square) sku.matrix else null)
        fun with(gtin: String?) = Box(number, sku, line, square, gtin, label, doubtful)
    }

    private val matrixTable = mapOf(
        "S731N" to "AXD", "A175N" to "AXE", "S948N" to "AXP", "S947N" to "AXS", "S942N" to "AXU", "F776N" to "AYC", "F976N" to "AYE", "F971N" to "AYH",
    )
    private val unknownMatrix = HashMap<String, String>()

    /** 모델 5자의 네모 코드 앞 3자: 앱 안 표의 것, 표에 없는 모델은 모델마다 지어낸 것(`AZA`, `AZB`, …). */
    private fun matrixOf(key: String): String {
        val model5 = key.substring(3, 8)
        return matrixTable[model5] ?: unknownMatrix.getOrPut(model5) { "AZ" + ('A' + unknownMatrix.size) }
    }

    /** 이통사 박스의 모델 코드: `SM` + 모델 4자 + 메모리 글자(폴드는 라벨 P·I ↔ 코드 A·E) + 색 코드 둘째 글자. */
    private fun carrierCode(key: String): String {
        val model4 = key.substring(3, 7)
        val storage = key[10]
        val letter = if (model4 in setOf("F966", "F971", "F976")) mapOf('P' to 'A', 'I' to 'E').getValue(storage) else storage
        return "SM$model4$letter${key[9]}"
    }

    private val skus: List<Sku> = run {
        val out = ArrayList<Sku>()
        fun add(key: String, code: String, name: ModelName? = null) {
            val n = name ?: LabelTables.skuName(key) ?: error("앱 안 표에 없는 SKU $key")
            out += Sku(key, n, code, matrixOf(key), FakeLabel.ean("88060970" + "%04d".format(out.size + 1)))
        }
        // 자가유통 박스: 씨앗이 있는 짧은 모델 코드
        for (code in listOf("CT03M", "CT4ZM", "CTJYM", "CTKCM", "CTKSM", "CTLSM", "CTNQM", "CTPJM", "CTN6M")) add(LabelTables.codeSku(code)!!, code)
        // 자가유통 박스: 씨앗이 없는 짧은 모델 코드(지어낸 코드)
        listOf("SM-S947NZKA", "SM-S942NZVE", "SM-A175NZKA", "SM-F776NLIA", "SM-F971NZKP", "SM-S948NZWA").forEachIndexed { i, key -> add(key, "CZ0${i + 1}M") }
        // 앱 안 표에 없는 모델(라벨 글씨 그대로의 이름)
        add("SM-A999NZAA", "CZ09M", ModelName("SM-A999N", "그레이", "128GB"))
        // 이통사 박스: 색 하나를 정하는 코드, 색 둘이 같은 코드(S25 네이비·아이스블루, S25 울트라 블랙·제트블랙)
        for (key in listOf("SM-A175NZAA", "SM-F976NZVP", "SM-S942NZKE", "SM-S931NDBE", "SM-S931NLBE", "SM-S938NZKA", "SM-S938NAKA")) add(key, carrierCode(key))
        out
    }

    /**
     * 사장님 이름표 몇 권(첫 권은 빈 것): 진짜 사실(상품 바코드 → 이름, 모델 코드 → 이름)의 아무 일부.
     * 색 둘이 같은 모델 코드는 색 없이 적어요(결과 화면이 그런 코드에는 색 칸을 안 줘요).
     */
    private fun ownerBooks(rnd: Random): List<ModelBook> = (0 until 4).map { i ->
        val book = ModelBook.load(File(tmp.root, "owner-$i.txt"), repair = true)
        if (i > 0) {
            for (s in skus) {
                if (rnd.nextInt(100) < 25) assertEquals(null, book.put(s.gtin, s.name))
                if (rnd.nextInt(100) < 15) assertEquals(null, book.put(s.code, if (LabelTables.codeColourSure(s.code)) s.name else s.name.copy(colour = "")))
            }
        }
        book
    }

    /** 배운 이름표 몇 권: 진짜 사실(상품 바코드 → 이름, 모델 코드 → 이름)의 아무 일부. */
    private fun learnedBooks(rnd: Random): List<ModelBook> = (0 until 6).map { i ->
        val book = ModelBook.load(File(tmp.root, "learned-$i.txt"), repair = true)
        for (s in skus) {
            if (rnd.nextInt(100) < 35) assertEquals(null, book.put(s.gtin, s.name))
            if (rnd.nextInt(100) < 35) assertEquals(null, book.put(s.code, s.name)) // 색 둘이 같은 코드는 색 없이 적혀요
        }
        book
    }

    private fun label(s: Sku) = LabelText("갤럭시", s.key, s.key, s.name, sure = LabelTables.skuName(s.key) != null)

    /** 앞뒤가 맞는 박스 목록 하나(같은 상품이 여러 대 있게 상품 몇 가지에서만 뽑아요). */
    private fun shelf(rnd: Random): List<Box> {
        val kinds = (0 until 1 + rnd.nextInt(4)).map { skus[rnd.nextInt(skus.size)] }
        return (0 until 1 + rnd.nextInt(10)).map { i ->
            val sku = kinds[rnd.nextInt(kinds.size)]
            val line = rnd.nextInt(100) < 70
            val square = !line || rnd.nextInt(100) < 55
            val label = rnd.nextInt(100) < 35
            Box(
                number = "%07d".format(1000001 + i),
                sku = sku,
                line = line,
                square = square,
                gtin = if (line && rnd.nextInt(100) < 35) sku.gtin else null,
                label = label,
                doubtful = !label && rnd.nextInt(100) < 15,
            )
        }
    }

    /** 이름 찾기 한 번의 답: 박스마다 모델 줄과 출처, 상품 바코드가 빠진 박스들. */
    private data class Outcome(val lines: Map<String, Pair<ModelLine, String?>>, val strangers: Set<String>)

    /** 화면이 하는 그대로: 모으기 → 박스마다 줄([LabelNames.lines]). */
    private fun name(boxes: List<Box>, learned: ModelBook?, owner: ModelBook): Outcome {
        val phones = boxes.map { Phone("갤럭시", it.number, "자동") }
        val keys = boxes.associate { it.number to it.keys() }
        val own = boxes.filter { it.label }.associate { it.number to label(it.sku) }
        val doubtful = boxes.filter { it.doubtful && !it.label }.map { it.number }.toSet()
        val set = LabelNames.collect(phones, own, keys, learned, doubtful, owner)
        for (p in phones) {
            val k = set.trusted(p.number, keys[p.number])
            assertEquals(keys[p.number]?.copy(gtin = if (p.number in set.strangers) null else keys[p.number]?.gtin), k)
        }
        return Outcome(LabelNames.lines(phones, set, keys, owner, LineStyle.SHORT), set.strangers)
    }

    /** 보인 이름이 그 박스의 진짜 상품과 다르면 그 까닭(맞거나 이름이 없으면 null). 색 둘이 같은 코드의 이름은 색이 없어도 맞아요. */
    private fun wrong(box: Box, line: Pair<ModelLine, String?>): String? {
        if (line.first.state != ModelState.NAMED) return null
        val truth = box.sku.name
        val shown = line.first.text
        val ok = if (line.second == LabelNames.FROM_MATRIX) shown == truth.model else shown == truth.text || shown == truth.copy(colour = "").text
        return if (ok) null else "${box.sku.key}(${truth.text}) 박스에 '$shown'(${line.second})"
    }

    /** 그 박스 자기 것(라벨 글씨, 자기 번호 바코드의 모델 코드)만으로 이름이 다 나와야 하는지. */
    private fun ownEvidence(b: Box, all: List<Box>, learned: ModelBook?, owner: ModelBook): Boolean {
        if (b.label) return true
        if (!b.line) return false
        val code = b.sku.code
        return LabelTables.seedName(code) != null || LabelTables.codeName(code) != null || learned?.nameOfKey(code) != null ||
            owner.nameOfKey(code) != null || all.any { it.label && it.line && it.sku.code == code }
    }

    /**
     * 그 박스 자기 열쇠로 이름이 나왔는지(모델만 아는 ⑦은 아니에요). 색 둘이 같은 모델 코드로 붙인 이름은 색이 빠져도 나온 이름이에요
     * (다 나온 것은 아니에요: 그 박스의 라벨 글씨가 읽혀야 색이 나와요, [LabelNames.complete], 완성본 검토 S2).
     */
    private fun named(line: Pair<ModelLine, String?>) = line.first.state == ModelState.NAMED && line.second != LabelNames.FROM_MATRIX

    private fun describe(boxes: List<Box>): String = boxes.joinToString("\n") {
        "  ${it.number} ${it.sku.key} code=${if (it.line) it.sku.code else "-"} matrix=${if (it.square) it.sku.matrix else "-"} gtin=${it.gtin ?: "-"} label=${it.label} doubtful=${it.doubtful}"
    }

    @Test
    fun consistentShelvesAreNamedTruthfullyAndFully() {
        val rnd = Random(20261208L)
        val books = learnedBooks(rnd)
        val owners = ownerBooks(rnd)
        repeat(3000) { round ->
            val boxes = shelf(rnd)
            val learned = if (rnd.nextInt(3) == 0) null else books[rnd.nextInt(books.size)]
            val owner = owners[rnd.nextInt(owners.size)]
            val got = name(boxes, learned, owner)
            assertEquals("$round 번째 목록: 앞뒤가 맞는 목록인데 상품 바코드를 뺐어요\n${describe(boxes)}", emptySet<String>(), got.strangers)
            for (b in boxes) {
                val line = got.lines.getValue(b.number)
                wrong(b, line)?.let { fail("$round 번째 목록: $it\n${describe(boxes)}") }
                // 색이 빠진 줄([ModelLine.colourMissing])은 딱 색 없이 보인 이름이에요(모델만 아는 ⑦은 따로 봐요)
                if (named(line)) {
                    assertEquals("$round 번째 목록: ${b.number}(${b.sku.key})의 색 빠짐 표시가 달라요: $line\n${describe(boxes)}", line.first.text != b.sku.name.text, line.first.colourMissing)
                } else {
                    assertEquals("$round 번째 목록: ${b.number}(${b.sku.key}) $line", false, line.first.colourMissing)
                }
                // 상품 바코드로 나오는 이름: 사장님 이름표(②)는 늘, 같은 상품 바코드 박스의 라벨·배운 이름표(③)는 라벨 글씨가 어긋나게 읽힌 박스가 아닐 때
                val gtinNamed = b.gtin != null &&
                    (owner.nameOfKey(b.gtin) != null || (!b.doubtful && (learned?.nameOfKey(b.gtin) != null || boxes.any { it.label && it.gtin == b.gtin })))
                if (ownEvidence(b, boxes, learned, owner) || gtinNamed) {
                    assertTrue("$round 번째 목록: ${b.number}(${b.sku.key})의 이름이 나오지 않았어요: $line\n${describe(boxes)}", named(line))
                    // 다 나온 이름(끝 신호·초록 ✔): 자기 라벨, 상품 바코드의 이름, 색 하나를 정하는 모델 코드의 이름. 색 둘이 같은 코드로만 아는 박스는 색이 빠진 이름이에요(완성본 검토 S2)
                    val full = b.label || gtinNamed || LabelTables.codeColourSure(b.sku.code)
                    assertEquals("$round 번째 목록: ${b.number}(${b.sku.key})의 이름이 다 나왔는지가 달라요: $line\n${describe(boxes)}", full, LabelNames.complete(line))
                } else if (b.square && (LabelTables.matrixModel(b.sku.matrix) != null || boxes.any { it.label && it.square && it.sku.matrix == b.sku.matrix })) {
                    assertEquals("$round 번째 목록: ${b.number}(${b.sku.key})에 모델도 안 나왔어요\n${describe(boxes)}", ModelState.NAMED, line.first.state)
                }
            }
        }
    }

    @Test
    fun aNeighboursProductBarcodeNeverMakesAWrongName() {
        val rnd = Random(8806097L)
        val books = learnedBooks(rnd)
        val owners = ownerBooks(rnd)
        var lies = 0
        var gaps = 0
        var splits = 0
        repeat(6000) { round ->
            val honest = shelf(rnd)
            val learned = if (rnd.nextInt(3) == 0) null else books[rnd.nextInt(books.size)]
            val owner = owners[rnd.nextInt(owners.size)]
            val victims = honest.filter { it.line }
            if (victims.isEmpty()) return@repeat
            val victim = victims[rnd.nextInt(victims.size)]
            // 옆 박스의 상품 바코드: 모델 코드가 다른 상품의 것(코드가 같으면 바코드로는 가를 수 없는 같은 코드의 다른 색이에요. 남은 틈 1).
            // 열에 여섯은 이 목록에 있는 박스의 것이고(진짜 옆 박스: 그 박스의 상품 바코드도 읽혔으면 더 먼저), 나머지는 목록에 없는 상품의 것이에요
            val near = honest.filter { it.sku.code != victim.sku.code }
            val nearRead = near.filter { it.gtin != null }
            val others = skus.filter { it.code != victim.sku.code }
            val stolen = when {
                nearRead.isNotEmpty() && rnd.nextInt(10) < 4 -> nearRead[rnd.nextInt(nearRead.size)].sku
                near.isNotEmpty() && rnd.nextInt(10) < 4 -> near[rnd.nextInt(near.size)].sku
                else -> others[rnd.nextInt(others.size)]
            }
            val boxes = honest.map { if (it === victim) it.with(stolen.gtin) else it }
            lies++
            // 남은 틈 2(문서에 적은 것): 그 상품 바코드를 가진 박스가 목록에 이 박스뿐이고(진짜 주인 박스가 목록에 없어요), 이름표(배운 것·사장님 것)가 그 상품 바코드를 알고,
            // 이 박스의 모델 코드로는 견줄 이름이 하나도 없을 때(씨앗·같은 코드 박스의 라벨·이름표의 이름이 모두 없는 짧은 코드)
            val holders = boxes.filter { it.number != victim.number && it.gtin == stolen.gtin }.map { it.number }.toSet()
            val alone = holders.isEmpty()
            val code = victim.sku.code
            val mates = boxes.any { it.label && it.line && it.sku.code == code }
            val bare = LabelTables.shortCode(code) && LabelTables.seedName(code) == null && !mates &&
                learned?.nameOfKey(code) == null && owner.nameOfKey(code) == null
            val known = learned?.nameOfKey(stolen.gtin) != null || owner.nameOfKey(stolen.gtin) != null
            val gap = !victim.label && alone && known && bare
            if (gap) gaps++
            val before = name(honest, learned, owner).lines
            val told = name(boxes, learned, owner)
            val after = told.lines
            // 그 상품 바코드가 다른 박스에도 있으면(모델 코드가 둘) 모두에서 빼요. 그 상품 바코드와 상관없는 박스의 상품 바코드는 빼지 않아요
            if (!alone) {
                splits++
                assertEquals("$round 번째 목록: 모델 코드가 둘인 상품 바코드가 남았어요\n${describe(boxes)}", holders + victim.number, told.strangers)
            } else {
                assertTrue("$round 번째 목록: 상관없는 박스의 상품 바코드를 뺐어요 ${told.strangers}\n${describe(boxes)}", told.strangers.all { it == victim.number })
            }
            for (b in boxes) {
                val line = after.getValue(b.number)
                if (!(gap && b.number == victim.number)) wrong(b, line)?.let { fail("$round 번째 목록(훔친 상품 바코드 ${stolen.key} → ${victim.number}): $it\n${describe(boxes)}") }
                // 그 상품 바코드(와 이 박스가 잃은 진짜 상품 바코드)와 상관없는 박스는 그대로
                if (b.number != victim.number && b.gtin != stolen.gtin && (victim.gtin == null || b.gtin != victim.gtin)) {
                    assertEquals("$round 번째 목록: 상관없는 박스 ${b.number}의 이름이 바뀌었어요\n${describe(boxes)}", before.getValue(b.number), line)
                }
            }
            // 자기 것(라벨 글씨·자기 모델 코드)으로 이름이 나오는 박스는 옆 박스의 상품 바코드가 붙어도 이름을 잃지 않아요
            if (ownEvidence(victim, honest, learned, owner)) {
                val line = after.getValue(victim.number)
                assertTrue("$round 번째 목록: ${victim.number}가 이름을 잃었어요: $line\n${describe(boxes)}", named(line))
            }
        }
        assertTrue("거짓말을 넣은 목록이 너무 적어요: $lies", lies > 4000)
        assertTrue("모델 코드가 둘인 목록이 너무 적어요: $splits", splits > 200)
        assertTrue("남은 틈이 드물어야 해요: $gaps / $lies", gaps * 20 < lies)
    }

    @Test
    fun theOrderOfTheListDoesNotMatter() {
        val rnd = Random(424242L)
        val books = learnedBooks(rnd)
        val owners = ownerBooks(rnd)
        repeat(1500) { round ->
            var boxes = shelf(rnd)
            // 절반은 옆 박스의 상품 바코드 하나를 섞어요(다툼이 있는 목록도 순서와 상관없어야 해요)
            if (rnd.nextBoolean()) {
                val i = rnd.nextInt(boxes.size)
                if (boxes[i].line) boxes = boxes.mapIndexed { j, b -> if (j == i) b.with(skus[rnd.nextInt(skus.size)].gtin) else b }
            }
            val learned = if (rnd.nextInt(3) == 0) null else books[rnd.nextInt(books.size)]
            val owner = owners[rnd.nextInt(owners.size)]
            val shuffled = boxes.toMutableList().also { it.shuffle(rnd) }
            assertEquals("$round 번째 목록\n${describe(boxes)}", name(boxes, learned, owner), name(shuffled, learned, owner))
        }
    }

    @Test
    fun strangeValuesNeverCrash() {
        val rnd = Random(77L)
        val bits = listOf("", " ", "CTKSM", "ctksm", "CT00M", "SMA175AA", "SMS931EB", "SM", "SM-A175NZAA", "8806097679431", "0195951419190", "AYE", "axe", "RFC", "한글", "C?!@M", "SMZZZZZZZZZZZZ", "\u0000")
        val names = listOf(
            ModelName("갤럭시 A17", "그레이", "128GB"), ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB"), ModelName("갤럭시 A17", "블랙", ""), ModelName("아이폰 18 Pro", "블랙", "256GB"),
            ModelName("SM-A999N", "", ""), ModelName("사장님이 적은 이름", "아무 색", "아무 용량"), ModelName("갤럭시 S25", "네이비", ""),
        )
        fun pick(): String? = if (rnd.nextInt(4) == 0) null else bits[rnd.nextInt(bits.size)]
        val learned = ModelBook.load(File(tmp.root, "strange.txt"), repair = true)
        learned.put("CTKSM", names[0])
        learned.put("8806097679431", names[1])
        learned.put("SMS931EB", names[6])
        val owner = ModelBook.load(File(tmp.root, "strange-owner.txt"), repair = true)
        owner.put("CT00M", names[0])
        owner.put("8806097679431", names[2])
        owner.put("SM-A175NZAA", names[5])
        repeat(3000) {
            val phones = (0 until 1 + rnd.nextInt(6)).map { i ->
                val brand = if (rnd.nextInt(5) == 0) "아이폰" else "갤럭시"
                Phone(brand, "%07d".format(2000001 + i), "자동", original = if (rnd.nextInt(6) == 0) "%07d".format(2000001 + rnd.nextInt(6)) else null)
            }
            val keys = phones.associate { p -> p.number to if (rnd.nextInt(6) == 0) null else Keys(p.brand, pick(), pick(), rnd.nextBoolean(), pick()) }
            val own = phones.filter { rnd.nextInt(3) == 0 }.associate { p ->
                val n = names[rnd.nextInt(names.size)]
                p.number to LabelText(p.brand, pick() ?: "x", pick(), n, sure = rnd.nextBoolean())
            }
            val doubtful = phones.filter { rnd.nextInt(4) == 0 }.map { it.number }.toSet()
            val set = LabelNames.collect(phones, own, keys, if (rnd.nextBoolean()) learned else null, doubtful, if (rnd.nextBoolean()) owner else null)
            val resolved = LabelNames.resolve(phones, set, keys)
            LabelNames.lessons(phones, set, keys, owner) { rnd.nextBoolean() }
            set.keysJson()
            val lines = LabelNames.lines(phones, set, keys, owner, LineStyle.LIVE)
            for (p in phones) {
                val trusted = set.trusted(p.number, keys[p.number])
                val line = LabelNames.line(resolved[p.number], trusted, owner, LineStyle.LIVE)
                assertEquals(line, lines[p.number])
                assertTrue(line.first.text.isNotEmpty())
                // 빼는 것은 상품 바코드뿐이에요
                assertEquals(keys[p.number]?.copy(gtin = trusted?.gtin), trusted)
                val j = JSONObject().putLabel(set, p.number, trusted)
                assertTrue(j.has("label") && j.has("label_doubt") && j.has("code_name") && j.has("matrix_name") && j.has("code_one_colour"))
                // 네모 코드 이름은 모델만
                (j.opt("matrix_name") as? JSONObject)?.let { m -> assertEquals("", m.getString("colour") + m.getString("capacity")) }
            }
        }
    }
}
