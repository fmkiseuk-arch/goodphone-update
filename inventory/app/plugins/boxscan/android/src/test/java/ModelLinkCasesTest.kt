package kr.goodphone.boxscan

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.cos
import kotlin.math.sin

/**
 * 같은 라벨 자리 표(inventory/core/tests/data/same_label_cases.txt)로 [ModelLink.link]를 시험해요. 서버 · PC의 규칙(core `label_gtins`)도
 * 같은 파일을 읽어요(core/tests/same_label_cases.rs): 두 규칙이 갈라지면 앱에서는 붙고 PC에서는 안 붙는(또는 거꾸로) 박스가 생겨요.
 * 줄의 뜻은 그 파일 머리에 있어요.
 */
class ModelLinkCasesTest {
    /** 갤럭시인지, 번호 바코드의 높이, 상품 바코드의 옆 · 아래 · 길이, 네모 코드의 옆 · 아래 · 크기. */
    private class Label(val galaxy: Boolean, val high: Float, val product: List<Float>, val square: List<Float>?)

    /** 라벨 위의 바코드 하나: 옆 [u] · 아래 [v] · 길이 [long] · 높이 [high](번호 바코드 길이의 배수), 더 돌아간 각도 [deg]. */
    private class Bar(val name: String, val raw: String, val format: String, val u: Float, val v: Float, val long: Float, val high: Float, val deg: Float)

    private fun turned(x: Float, y: Float, deg: Float): Pair<Float, Float> {
        val rad = Math.toRadians(deg.toDouble())
        return Pair((x * cos(rad) - y * sin(rad)).toFloat(), (x * sin(rad) + y * cos(rad)).toFloat())
    }

    /** [deg]도 돌려 찍은 사진의 바코드들과, 글자마다의 값(A → 번호, a → 상품 바코드). */
    private fun photo(labels: Map<String, Label>, shot: String, boxes: String, deg: Float): Pair<List<RawRead>, Map<String, String>> {
        val how = shot.split(" ").filter { it.isNotEmpty() }
        val mirrored = "거울" in how
        val pressed = (how - "거울").firstOrNull()?.removePrefix("눌림=")?.toFloat() ?: 1f
        val reads = ArrayList<RawRead>()
        val names = LinkedHashMap<String, String>()
        for (one in boxes.split(";")) {
            val words = one.trim().split(" ")
            val label = labels.getValue(words[0])
            val more = words.drop(3).associate { it.substringBefore("=") to it.substringAfter("=") }
            assertTrue("모르는 말: $one", more.keys.all { it in WORDS })
            fun of(key: String, or: Float) = more[key]?.toFloat() ?: or
            fun has(key: String, what: String) = what in more[key].orEmpty().split(",")
            val (n, p) = words.subList(1, 3).map { "abc".indexOf(it.lowercase()) }
            val number = if (label.galaxy) "100000${n + 1}" else SERIALS[n]
            val gtin = FakeLabel.ean((if (label.galaxy) GALAXY_BODIES else IPHONE_BODIES)[p])
            val at = more["상품"]?.split(",")?.map { it.toFloat() } ?: (label.product + 0f)
            val bars = listOfNotNull(
                Bar("번호", if (label.galaxy) FakeLabel.galaxy("SMA175AA$number") else "S$number", "CODE_128", 0f, 0f, 1f, of("높이", label.high), 0f),
                Bar("상품", gtin, "EAN_13", at[0], at[1], at[2], 0.06f, at[3]),
                label.square?.let { Bar("네모", FakeLabel.galaxy("AXE$number"), "DATA_MATRIX", it[0], it[1], it[2], it[2], 0f) },
            )
            for (b in bars.filterNot { has("없음", it.name) }) {
                // 라벨 위의 자리 → 박스가 놓인 자리(돌리고, 눌러 보이게 하고, 옮겨요) → 사진
                fun seen(i: Int, j: Int): Pair<Float, Float> {
                    val (x, y) = turned(i * b.long / 2, j * b.high / 2, b.deg)
                    val (bx, by) = turned((b.u + x) * of("크기", 1f), (b.v + y) * of("크기", 1f), of("돌림", 0f))
                    val sx = bx + of("옆", 0f)
                    val (px, py) = turned(if (mirrored) -sx else sx, by * of("눌림", pressed) + of("아래", 0f), deg)
                    return Pair(px * L, py * L)
                }
                val corners = listOf(seen(-1, -1), seen(1, -1), seen(1, 1), seen(-1, 1))
                // 엔진은 네모 코드의 방향을 ㄴ자 모서리로 알아서, 뒤집힌 사진이면 아래에서 위로 읽힌 것처럼 봐요
                val (a, c, d, e) = if (mirrored && b.name == "네모") listOf(corners[3], corners[0], corners[1], corners[2]) else corners
                val box = Box(corners.minOf { it.first }, corners.minOf { it.second }, corners.maxOf { it.first }, corners.maxOf { it.second })
                val axis = axisOf(a.first, a.second, c.first, c.second, d.first, d.second, e.first, e.second)
                reads += RawRead(b.raw, b.format, box, axis = if (has("방향없음", b.name)) null else axis)
            }
            names[words[1]] = number
            names[words[2]] = gtin
        }
        return Pair(reads, names)
    }

    @Test fun every_shared_case_gives_its_answer() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "core/tests/data/same_label_cases.txt") }.first { it.isFile }
        val labels = HashMap<String, Label>()
        val counts = HashMap<String, Int>()
        val wrong = ArrayList<String>()
        file.readLines().forEachIndexed { row, line ->
            if (line.isBlank() || line.startsWith("#")) return@forEachIndexed
            if (line.startsWith("라벨 ")) {
                val w = line.split(" ")
                assertTrue(line, w[4] == "상품" && (w.size == 8 || w[8] == "네모"))
                fun three(from: Int) = w.subList(from, from + 3).map { it.toFloat() }
                labels[w[1]] = Label(w[2] == "갤럭시", w[3].toFloat(), three(5), if (w.size > 8) three(9) else null)
                return@forEachIndexed
            }
            val (what, shot, boxes, answer) = line.split("|").map { it.trim() }
            val answers = answer.split(" ").associate { it.substringBefore("=") to it.substringAfter("=") }
            answers.values.forEach { counts.merge(if (it in "?-") it else "붙음", 1, Int::plus) }
            for (deg in listOf(0f, 33f, 90f, 147f, 180f, 270f, -61f)) {
                val (reads, names) = photo(labels, shot, boxes, deg)
                assertTrue("${row + 1}째 줄: $answer", names.keys.containsAll(answers.keys))
                val links = ModelLink.link(reads)
                val numbers = names.filterKeys { it[0].isUpperCase() }
                val want = numbers.mapValues { answers[it.key] ?: "-" }
                val got = numbers.mapValues { (_, number) ->
                    links.gtins[number]?.let { gtin -> names.entries.first { it.value == gtin }.key } ?: if (number in links.doubts) "?" else "-"
                }
                if (got != want) {
                    wrong += "${row + 1}째 줄 $what (${deg}도): $got, 답은 $want"
                    break
                }
            }
        }
        assertTrue("${wrong.size}개:\n" + wrong.joinToString("\n"), wrong.isEmpty())
        assertTrue("없음 · 의심 · 붙음이 모두 있어야 해요: $counts", counts.size == 3 && counts.getValue("-") > 20 && counts.getValue("붙음") > 20)
    }

    private companion object {
        /** 번호 바코드 길이(픽셀). */
        const val L = 400f
        val WORDS = setOf("옆", "아래", "돌림", "크기", "눌림", "없음", "방향없음", "상품", "높이")
        val SERIALS = listOf("QW3RT5YU8P", "V7M2K9QXD4", "K7QX2MPL4D")
        val GALAXY_BODIES = listOf("880609767943", "880609512345", "880609700001")
        val IPHONE_BODIES = listOf("019595141919", "019595140001", "019595140002")
    }
}
