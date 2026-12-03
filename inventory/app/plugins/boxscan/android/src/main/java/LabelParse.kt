package kr.goodphone.boxscan

import kotlin.math.abs
import kotlin.math.ceil

/** 라벨 칸 안에서 읽힌 글씨 한 줄: 글과 가운데 자리(u, v: 번호 바코드 기준, 단위 L. 0.0.13 같은 라벨 칸과 같은 좌표). */
data class TextLine(val text: String, val u: Float, val v: Float)

/**
 * 라벨 글씨를 한 번 읽은 것(0.0.14).
 * [vote] = 표를 모으는 값(갤럭시 `SM-A175NZAA`, 아이폰 `IPHONE|18 PRO|BLACK|256GB`), [key] = 라벨 열쇠(갤럭시 = vote, 아이폰 = 부품 번호, 없으면 null),
 * [name] = 보여 줄 이름, [sure] = 아는 색(표에 있는 모델이고 그 모델의 색이 맞아요. 두 표).
 */
data class LabelText(val brand: String, val vote: String, val key: String?, val name: ModelName, val sure: Boolean)

/** 라벨 칸 안의 줄 → [LabelText]. 모르는 모양이면 null(그 읽기는 표가 없어요). */
object LabelParse {
    fun parse(brand: String, lines: List<TextLine>): LabelText? {
        if (lines.isEmpty()) return null
        val ordered = readingOrder(lines)
        return when (brand) {
            "갤럭시" -> galaxy(ordered)
            "아이폰" -> iphone(ordered)
            else -> null
        }
    }

    /** 위→아래, 같은 줄(v 차이 0.03 L 안)은 왼쪽→오른쪽. */
    private fun readingOrder(lines: List<TextLine>): List<TextLine> {
        val byV = lines.sortedBy { it.v }
        val out = ArrayList<TextLine>()
        var row = ArrayList<TextLine>()
        for (l in byV) {
            if (row.isNotEmpty() && abs(l.v - row[0].v) >= ROW_GAP) {
                out += row.sortedBy { it.u }
                row = ArrayList()
            }
            row += l
        }
        out += row.sortedBy { it.u }
        return out
    }

    // ---- 갤럭시 ----

    private class Sku(val model5: String, val colour: String, val storage: Char, val sm: Boolean) {
        val vote: String get() = "SM-$model5$colour$storage"
    }

    private fun letterFix(c: Char): Char = when (c) {
        '0' -> 'O'; '1' -> 'I'; '5' -> 'S'; '8' -> 'B'; '2' -> 'Z'; '6' -> 'G'
        else -> c
    }

    private fun digitFix(c: Char): Char = when (c) {
        'O', 'D', 'Q' -> '0'; 'I', 'L' -> '1'; 'S' -> '5'; 'B' -> '8'; 'Z' -> '2'; 'G' -> '6'
        else -> c
    }

    /** [t]의 [i]부터 모델 4자 + 지역 + 색 코드 2자 + 메모리 1자(헷갈리는 글자는 자리에 맞게 고쳐서). */
    private fun skuAt(t: String, i: Int, sm: Boolean): Sku? {
        if (i < 0 || i + 8 > t.length) return null
        val m0 = letterFix(t[i])
        if (m0 !in 'A'..'Z') return null
        val digits = (1..3).map { digitFix(t[i + it]) }
        if (digits.any { it !in '0'..'9' }) return null
        val region = letterFix(t[i + 4])
        if (region !in REGIONS) return null
        val colour = "${letterFix(t[i + 5])}${letterFix(t[i + 6])}"
        if (colour.any { it !in 'A'..'Z' }) return null
        val storage = letterFix(t[i + 7])
        if (storage !in 'A'..'Z') return null
        return Sku("$m0${digits.joinToString("")}$region", colour, storage, sm)
    }

    /** 모델 줄 하나: `SM` 뒤(구분 글자 하나는 건너뛰어도 돼요)에서 먼저, 없으면 앱 표에 있는 모델이 나오는 곳에서. */
    private fun skuOf(text: String): Sku? {
        val t = text.uppercase().filterNot { it.isWhitespace() }
        var idx = t.indexOf("SM")
        while (idx >= 0) {
            for (skip in 0..1) skuAt(t, idx + 2 + skip, sm = true)?.let { return it }
            idx = t.indexOf("SM", idx + 1)
        }
        for (i in t.indices) {
            val s = skuAt(t, i, sm = false) ?: continue
            if (LabelTables.galaxy(s.model5) != null) return s
        }
        return null
    }

    private val KO_COLOUR = Regex("(?:/|통사용|유통용|급제)\\s*[|/]?\\s*([가-힣][가-힣 ]*)")
    private val CAPACITY = Regex("[(\\[{]\\s*(\\d{1,4}?)\\s*(GB|TB|G8|6B|68|T8)\\s*[)\\]}]")

    /** 색 줄: `/`(또는 이통사용·자가유통용·자급제) 뒤의 한글. 두 글자 넘어야 해요. */
    private fun koreanColour(text: String): String? {
        val m = KO_COLOUR.find(text) ?: return null
        val c = m.groupValues[1].trim().replace(Regex("\\s+"), " ")
        return if (c.filterNot { it == ' ' }.length >= 2) c else null
    }

    /** 괄호 안 용량(`(128GB)`, 글씨 엔진이 GB를 68로 읽은 것도). 있는 용량일 때만. */
    private fun capacityOf(text: String): String? {
        for (m in CAPACITY.findAll(text.uppercase())) {
            val n = m.groupValues[1].toIntOrNull() ?: continue
            val tb = m.groupValues[2].startsWith("T")
            capacity(n, tb)?.let { return it }
        }
        return null
    }

    private fun capacity(n: Int, tb: Boolean): String? = when {
        tb && n in TB_SIZES -> "${n}TB"
        !tb && n in GB_SIZES -> "${n}GB"
        else -> null
    }

    /** 읽은 한글 색이 표의 색과 같은지(빈칸 빼고). 끝이 잘려 읽혔으면 앞에서 70% 넘게 같을 때만. */
    internal fun colourMatches(read: String, expected: String): Boolean {
        val r = read.filterNot { it.isWhitespace() }
        val e = expected.filterNot { it.isWhitespace() }
        if (r.isEmpty() || e.isEmpty()) return false
        return r == e || (e.startsWith(r) && r.length >= ceil(e.length * PREFIX_SHARE))
    }

    private fun galaxy(lines: List<TextLine>): LabelText? {
        val sku = lines.firstNotNullOfOrNull { skuOf(it.text) } ?: return null
        val model = LabelTables.galaxy(sku.model5)
        if (model == null && !sku.sm) return null
        val koColour = lines.firstNotNullOfOrNull { koreanColour(it.text) }
        val readCapacity = lines.firstNotNullOfOrNull { capacityOf(it.text) }
        val tableColour = model?.colours?.get(sku.colour)
        val tableCapacity = model?.storage?.get(sku.storage)
        val name = ModelName(
            model?.name ?: "SM-${sku.model5}",
            tableColour ?: koColour ?: "",
            tableCapacity ?: readCapacity ?: "",
        )
        val sure = tableColour != null && tableCapacity != null && koColour != null && colourMatches(koColour, tableColour)
        return LabelText("갤럭시", sku.vote, sku.vote, name, sure)
    }

    // ---- 아이폰 ----

    private val IPHONE = Regex(
        "IPH[O0]NE\\s*((?:\\d{2}E?|AIR|SE)(?:\\s*(?:PRO\\s*MAX|PRO|PLUS|MINI))?)\\s*[,.]\\s*([A-Z(][A-Z() ]*?)\\s*[,.]\\s*(\\d{1,4})\\s*(GB|TB)",
    )
    private val PART = Regex("\\b([A-Z0-9]{5})\\s*KH\\s*/\\s*A\\b")

    /** 라벨의 모델 표기(대문자) → 보여 줄 모양(`18 Pro`, `15 Pro Max`, `Air`, `16e`). */
    private fun modelShown(model: String): String = model.split(' ').joinToString(" ") { w ->
        when (w) {
            "PRO" -> "Pro"; "MAX" -> "Max"; "PLUS" -> "Plus"; "MINI" -> "mini"; "AIR" -> "Air"
            else -> if (w.length == 3 && w.endsWith("E") && w[0].isDigit()) w.dropLast(1) + "e" else w
        }
    }

    private fun iphone(lines: List<TextLine>): LabelText? {
        val text = lines.joinToString(" ") { it.text }.uppercase()
        val m = IPHONE.find(text) ?: return null
        val model = m.groupValues[1].replace(Regex("\\s+"), " ").trim()
        val colour = m.groupValues[2].replace(Regex("\\s+"), " ").trim()
        val cap = capacity(m.groupValues[3].toIntOrNull() ?: return null, m.groupValues[4] == "TB") ?: return null
        if (colour.isEmpty()) return null
        val part = PART.find(text)?.let { it.groupValues[1] + "KH/A" }
        val sure = LabelTables.iphoneColours(model)?.contains(colour) == true
        val name = ModelName("아이폰 ${modelShown(model)}", LabelTables.appleColourKo(colour), cap)
        return LabelText("아이폰", "IPHONE|$model|$colour|$cap", part, name, sure)
    }

    private const val ROW_GAP = 0.03f
    private const val PREFIX_SHARE = 0.7
    private val REGIONS = setOf('N', 'S', 'K', 'L')
    private val GB_SIZES = setOf(16, 32, 64, 128, 256, 512)
    private val TB_SIZES = setOf(1, 2)
}
