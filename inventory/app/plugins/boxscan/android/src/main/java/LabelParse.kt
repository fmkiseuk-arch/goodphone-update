package kr.goodphone.boxscan

import kotlin.math.abs
import kotlin.math.ceil

/** 라벨 칸 안에서 읽힌 글씨 한 줄: 글과 가운데 자리(u, v: 번호 바코드 기준, 단위 L. 0.0.13 같은 라벨 칸과 같은 좌표). */
data class TextLine(val text: String, val u: Float, val v: Float)

/**
 * 라벨 글씨를 한 번 읽은 것(0.0.14).
 * [vote] = 표를 모으는 값(갤럭시 `SM-A175NZAA`, 앱 표에 없는 갤럭시는 `SM-A186NZKA|코발트바이올렛|128GB`, 아이폰 `IPHONE|18 PRO|BLACK|256GB`),
 * [key] = 라벨 열쇠(갤럭시 = `SM-A175NZAA`, 아이폰 = 부품 번호, 없으면 null), [name] = 보여 줄 이름,
 * [sure] = 아는 색(두 표), [doubt] = 앱 표나 모델 코드와 어긋난 읽기(표 대신 의심 하나: 숫자 하나를 잘못 읽었다는 뜻이에요).
 * [selfDist] = 갤럭시 색 줄이 자가유통용으로 읽힘(0.1.0, 미리 고르는 데만 써요: 틀리게 읽혀도 돼요).
 */
data class LabelText(
    val brand: String,
    val vote: String,
    val key: String?,
    val name: ModelName,
    val sure: Boolean,
    val doubt: Boolean = false,
    val selfDist: Boolean = false,
)

/**
 * 라벨 칸 안의 줄 → [LabelText]. 모르는 모양이거나 줄이 모자라거나(앱 표에 있는 갤럭시는 모델·한글 색·용량 세 줄 다)
 * 다른 박스의 줄이 섞였으면(값이 다른 모델 줄 둘, 가장 아래 모델 줄과 그 아래에 서로 다른 색·용량 둘) null: 그 읽기는 표가 없어요(읽은 횟수만 세요).
 * 0.0.15부터 엉터리로 읽힌 글(그 모델에 없는 색 코드)도 의심이 아니라 표가 없는 읽기예요.
 * 의심은 분명히 어긋날 때만이에요: 번호 바코드의 모델 코드와 다름, 읽힌 용량이 표와 다름, 한글 색이 표의 다른 색 이름.
 * 0.1.0(0.0.15 현장 시험 27대): 용량 단위 오독(`(256GD)`)·흐린 용량(`(258G0)`, 한 표), 짧은 색 오독(`평크`, 한 표), 워치 색 줄(`ZE 크림`)·용량이 하나뿐인 모델,
 * 모델 숫자 자리의 `T`(→ `7`), 표에 없는 메모리 글자(읽힌 용량으로 한 표), 아이폰 `İ`·부품 번호의 `J`(→ `/`)를 받아요.
 */
object LabelParse {
    /**
     * [code] = 그 번호의 모델 코드(번호 바코드가 `SM…`인 갤럭시, [ModelLink.samsungCode]). 라벨과 어긋나면 의심이에요.
     * 짧은 모델 코드(`CTKSM`, 완성본)는 의심을 내지 않아요: 앱 안 씨앗과 같으면 아는 색(두 표), 다르면 한 표예요.
     * [partial] = 갤럭시 줄 칸이 영상 밖으로 조금 나간 읽기(0.1.0 시험5, [textTarget]): 표 모델만 받고 의심은 세지 않아요(잘린 글씨가 어긋나 보일 수 있어요).
     */
    fun parse(brand: String, lines: List<TextLine>, code: String? = null, partial: Boolean = false): LabelText? {
        if (lines.isEmpty()) return null
        val ordered = readingOrder(lines)
        return when (brand) {
            "갤럭시" -> galaxy(ordered, code, partial)
            "아이폰" -> iphone(ordered)
            else -> null
        }
    }

    /** 위→아래, 같은 줄(v 차이 0.03 L 안)은 왼쪽→오른쪽. 아이폰 줄을 잇는 데 써요(갤럭시는 0.0.15부터 줄의 자리로 봐서 이 순서에 기대지 않아요). */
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

    /** [repaired] = 겹친 숫자 하나가 빠진 모델 줄을 앱 표로 고친 것([repairedAt], 0.1.0). 늘 한 표예요. */
    private class Sku(val model5: String, val colour: String, val storage: Char, val sm: Boolean, val repaired: Boolean = false) {
        val vote: String get() = "SM-$model5$colour$storage"
    }

    private fun letterFix(c: Char): Char = when (c) {
        '0' -> 'O'; '1' -> 'I'; '5' -> 'S'; '8' -> 'B'; '2' -> 'Z'; '6' -> 'G'
        else -> c
    }

    private fun digitFix(c: Char): Char = when (c) {
        'O', 'D', 'Q' -> '0'; 'I', 'L' -> '1'; 'S' -> '5'; 'B' -> '8'; 'Z' -> '2'; 'G' -> '6'; 'T' -> '7'
        else -> c
    }

    /**
     * [t]의 [i]부터 모델 4자 + 지역 + 색 코드 2자 + 메모리 1자(헷갈리는 글자는 자리에 맞게 고쳐서).
     * 뒤에 숫자가 4자 넘게 바로 이어지면 번호 바코드 아래 글씨(`SMS928NK1234567…`: 모델 코드 + 번호)라서 받지 않아요.
     */
    private fun skuAt(t: String, i: Int, sm: Boolean): Sku? {
        if (i < 0 || i + 8 > t.length) return null
        if (t.drop(i + 8).takeWhile { it.isDigit() }.length >= SERIAL_DIGITS) return null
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

    /**
     * 겹친 숫자 하나가 빠진 모델 줄(0.1.0 시험: `SM-F776NZWAKOD`가 두 번 다 `SM-F76NZWAKOD`로): [t]의 [i]부터 7자
     * = 모델 글자 + 숫자 2 + 지역 + 색 코드 2자 + 메모리 1자. 뒤에 숫자가 [SERIAL_DIGITS]자 넘게 이어지면 번호 글씨라서 받지 않아요([skuAt]과 같아요).
     * 첫 숫자를 겹친 모델과 둘째 숫자를 겹친 모델 가운데 앱 표에 있고 그 색 코드·메모리 글자가 다 있는 것이 하나뿐일 때만 그 모델이에요
     * (`ZK`처럼 플립7·플립8에 다 있으면 null). 고친 줄은 늘 한 표예요([Sku.repaired]).
     */
    private fun repairedAt(t: String, i: Int): Sku? {
        if (i < 0 || i + 7 > t.length) return null
        if (t.drop(i + 7).takeWhile { it.isDigit() }.length >= SERIAL_DIGITS) return null
        val m0 = letterFix(t[i])
        if (m0 !in 'A'..'Z') return null
        val d1 = digitFix(t[i + 1])
        val d2 = digitFix(t[i + 2])
        if (d1 !in '0'..'9' || d2 !in '0'..'9') return null
        val region = letterFix(t[i + 3])
        if (region !in REGIONS) return null
        val colour = "${letterFix(t[i + 4])}${letterFix(t[i + 5])}"
        if (colour.any { it !in 'A'..'Z' }) return null
        val storage = letterFix(t[i + 6])
        if (storage !in 'A'..'Z') return null
        val fits = listOf("$m0$d1$d1$d2$region", "$m0$d1$d2$d2$region").distinct().filter { m ->
            val model = LabelTables.galaxy(m)
            model != null && colour in model.colours && storage in model.storage
        }
        val model5 = fits.singleOrNull() ?: return null
        return Sku(model5, colour, storage, sm = true, repaired = true)
    }

    /**
     * 모델 줄 하나: `SM` 뒤(구분 글자 하나는 건너뛰어도 돼요)에서 먼저, 없으면 앱 표에 있는 모델이 나오는 곳에서.
     * 둘 다 없을 때만 `SM` 뒤에서 겹친 숫자 하나가 빠진 모델 줄을 앱 표로 고쳐요([repairedAt], 0.1.0 시험 `SM-F76NZWAKOD` → `SM-F776NZWA`).
     */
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
        idx = t.indexOf("SM")
        while (idx >= 0) {
            for (skip in 0..1) repairedAt(t, idx + 2 + skip)?.let { return it }
            idx = t.indexOf("SM", idx + 1)
        }
        return null
    }

    /** 색 줄의 나눔 글자. 0.1.0 시험: `/`가 `7`로 읽힌 줄(`자가유용용 7크림`)도 받게 `용` 뒤 `7`도 나눔 글자예요(`/`가 있는 줄은 그대로). */
    private val KO_COLOUR = Regex("(?:/|통사용|유통용|급제|용\\s*7)\\s*[|/]?\\s*([가-힣][가-힣 ]*)")
    /**
     * 괄호 안 용량. 단위는 `GB`가 `G8`·`6B`·`68`로, `G` 뒤 `B`가 `D`·`0`·`O`·`A`로(0.1.0: `(256GD)`·`(256G0)`·`(256Ga)`), `TB`가 `T8`로 읽힌 것도 받아요
     * (대문자로 바꾼 글에서 찾아요). 숫자는 있는 용량일 때만이에요.
     */
    private val CAPACITY = Regex("[(\\[{]\\s*(\\d{1,4}?)\\s*(G[B8D0OA]|6B|68|T[B8])\\s*[)\\]}]")

    /** 흐린 용량(0.1.0): 괄호 안 숫자 3자리 + GB 단위(위의 오독 모양까지). 숫자가 있는 용량이 아닐 때 [blurryCapacity]가 봐요. */
    private val CAPACITY_BLURRY = Regex("[(\\[{]\\s*(\\d{3})\\s*(?:G[B8D0OA]|6B|68)\\s*[)\\]}]")

    /** 단위가 글자 하나로 읽힌 용량(0.1.0 시험4: `(256GB)` → `(2560)`·`(256G)`): 괄호 안 숫자 3자리 + `0`·`O`·`G` 하나. 흐린 용량으로만 봐요([blurryCapacity]). */
    private val CAPACITY_UNIT_LOST = Regex("[(\\[{]\\s*(\\d{3})\\s*[0OG]\\s*[)\\]}]")

    /** 괄호 없는 용량(0.1.0, 워치 라벨 `32GB`): 앞뒤가 숫자·영문이 아니에요. 용량이 하나뿐인 워치 모델([oneCapacityWatch])만 받아요. */
    private val CAPACITY_BARE = Regex("(?<![0-9A-Z])(\\d{2,4})\\s*GB(?![0-9A-Z])")

    /**
     * 앞 괄호가 안 읽힌 용량(`256GB)`, 옆 QR이 붙은 `256GB)마`, 0.0.15): 숫자 앞이 숫자·영문이 아니고 단위가 `GB`·`TB`로 또렷하고 닫는 괄호가 있을 때만
     * (대문자로 바꾼 글에서 찾아요). 앞 글자가 빠져서 다른 '있는 용량'이 되는 일은 없어요(`56GB)`·`12GB)`는 없는 용량).
     */
    private val CAPACITY_OPEN_LOST = Regex("(?<![0-9A-Z])(\\d{1,4})\\s*(GB|TB)\\s*[)\\]}]")

    /** '제조연월' 낱말(틀리게 읽힌 것도): `제`로 시작하는 2 ~ 4자, `제조`로 시작하거나 `연`·`년`·`월`이 들어 있어요(`제조연`·`제소연`·`제연`. `제트블랙`은 아니에요). */
    private fun dateWord(w: String) = w.length in 2..4 && w[0] == '제' && (w.startsWith("제조") || w.any { it == '연' || it == '년' || it == '월' })

    /** 색 낱말에 붙어 읽힌 '제조연월'(`그라파이트제조연월`). */
    private val DATE_TAIL = Regex("제조[연년]월?$")

    /**
     * 색 줄: `/`(또는 이통사용·자가유통용·자급제) 뒤의 한글. 빈칸 빼고 두 글자는 돼야 해요.
     * 끝에 붙어 읽힌 '제조연월'은 떼요(0.0.15. 폴드8의 두 줄 라벨은 색 줄이 `자가유통용 / 그라파이트 제조연월 : 202609`로 읽혀요):
     * 끝에서부터 [dateWord]인 낱말을 떼고(첫 낱말은 안 떼요), 그다음 마지막 낱말 끝에 붙은 것([DATE_TAIL])을 떼요(뗀 나머지가 두 글자는 될 때만).
     * '제조연월' 낱말 하나만 남았으면 색이 안 읽힌 것이에요(null).
     */
    private fun koreanColour(text: String): String? {
        val m = KO_COLOUR.find(text) ?: return null
        return colourWords(m.groupValues[1])
    }

    /** 색 글([raw])에서 끝의 '제조연월' 낱말을 떼요([koreanColour]의 규칙). 빈칸 빼고 두 글자가 안 되면 null. */
    private fun colourWords(raw: String): String? {
        val words = raw.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.toMutableList()
        while (words.size > 1 && dateWord(words.last())) words.removeAt(words.lastIndex)
        val last = words.lastOrNull() ?: return null
        val tail = DATE_TAIL.find(last)
        if (tail != null && tail.range.first >= 2) words[words.lastIndex] = last.substring(0, tail.range.first)
        if (words.size == 1 && dateWord(words[0])) return null
        val c = words.joinToString(" ")
        return if (c.filterNot { it == ' ' }.length >= 2) c else null
    }

    /** 워치 색 줄(0.1.0): 줄 앞이나 빈칸 뒤의 영어·숫자 두 글자 + 빈칸 + 한글(`ZE 크림`, `2E 크림`). */
    private val WATCH_COLOUR = Regex("(?:^|\\s)([A-Z0-9]{2})\\s+([가-힣][가-힣 ]*)")

    /**
     * 워치 색 줄의 한글 색(0.1.0): 두 글자를 [letterFix]로 고친 것이 모델 줄의 색 코드 [colourCode]와 같을 때만(`2E 크림` → `ZE`).
     * 휴대폰 라벨의 다른 줄을 색으로 잡지 않게, 색 코드와 다르면 색 줄이 아니에요. '제조연월' 떼기는 [koreanColour]와 같아요.
     */
    private fun watchColour(text: String, colourCode: String): String? {
        for (m in WATCH_COLOUR.findAll(text.uppercase())) {
            val two = m.groupValues[1].map { letterFix(it) }.joinToString("")
            if (two == colourCode) return colourWords(m.groupValues[2])
        }
        return null
    }

    /** 한 줄의 한글 색: [koreanColour]가 없을 때만 워치 색 줄([watchColour])을 봐요. */
    private fun colourOf(text: String, colourCode: String): String? = koreanColour(text) ?: watchColour(text, colourCode)

    /** 표에서 메모리 글자가 하나뿐인 워치(0.1.0): 용량 줄이 없어도 되고, 괄호 없는 용량(`32GB`)도 받아요. 휴대폰은 그대로 세 줄이 다 읽혀야 해요. */
    private fun oneCapacityWatch(model: GalaxyModel): Boolean = model.storage.size == 1 && model.name.startsWith("갤럭시 워치")

    /**
     * 글 하나의 용량(있는 용량일 때만). 먼저 괄호 안 용량(`(128GB)`, 글씨 엔진이 GB를 68로 읽은 것도. 0.0.14 그대로)을 찾고,
     * 그 글에서 있는 용량이 하나도 안 나왔을 때만 앞 괄호가 안 읽힌 용량([CAPACITY_OPEN_LOST], 0.0.15)을 찾아요.
     */
    private fun capacityOf(text: String, bare: Boolean = false): String? {
        val upper = text.uppercase()
        for (m in CAPACITY.findAll(upper)) {
            val n = m.groupValues[1].toIntOrNull() ?: continue
            val tb = m.groupValues[2].startsWith("T")
            capacity(n, tb)?.let { return it }
        }
        for (m in CAPACITY_OPEN_LOST.findAll(upper)) {
            val n = m.groupValues[1].toIntOrNull() ?: continue
            capacity(n, tb = m.groupValues[2] == "TB")?.let { return it }
        }
        if (bare) for (m in CAPACITY_BARE.findAll(upper)) {
            val n = m.groupValues[1].toIntOrNull() ?: continue
            capacity(n, tb = false)?.let { return it }
        }
        return null
    }

    /**
     * 흐린 용량(0.1.0, 앱 표 모델에서 있는 용량이 하나도 안 읽혔을 때만): 줄들의 `(` + 숫자 3자리 + GB 단위 + `)`가 하나이고(`(258G0)`,
     * 0.1.0 시험4: 단위가 글자 하나로 읽힌 `(2560)`도 [CAPACITY_UNIT_LOST]),
     * 그 숫자가 표의 그 SKU 용량 [tableCapacity]와 같거나 숫자 하나만 다르고 그 모델의 다른 용량과는 그렇지 않으면 [tableCapacity].
     * 아니면 null(다른 용량에 가까우면 의심이 아니라 용량이 없는 읽기예요). 흐린 용량은 표의 용량을 맞다고만 할 수 있어요.
     */
    private fun blurryCapacity(lines: List<TextLine>, model: GalaxyModel, tableCapacity: String): String? {
        if (!tableCapacity.endsWith("GB")) return null
        val n = lines.flatMap { l ->
            val t = l.text.uppercase()
            (CAPACITY_BLURRY.findAll(t) + CAPACITY_UNIT_LOST.findAll(t)).map { it.groupValues[1] }.toList()
        }.distinct().singleOrNull() ?: return null
        fun oneOff(other: String) = other.endsWith("GB") && other.length - 2 == n.length && n.indices.count { n[it] != other[it] } <= 1
        if (!oneOff(tableCapacity)) return null
        if (model.storage.values.any { it != tableCapacity && oneOff(it) }) return null
        return tableCapacity
    }

    private fun capacity(n: Int, tb: Boolean): String? = when {
        tb && n in TB_SIZES -> "${n}TB"
        !tb && n in GB_SIZES -> "${n}GB"
        else -> null
    }

    /** 읽은 한글 색이 표의 색과 같은지(빈칸 빼고). 끝이 잘려 읽혔으면 앞에서 70% 넘게 같을 때만. '비슷함'은 같은 것으로 치지 않아요. */
    internal fun colourMatches(read: String, expected: String): Boolean = colourCheck(read, expected, null) == Colour.SAME

    /**
     * 읽은 색과 표의 색(0.0.15):
     * - [SAME] 같음(아는 색): 똑같거나, 끝이 잘려 읽혔어도 앞에서 70% 넘게 같아요.
     * - [NEAR] 비슷함(한 표): 표의 이름 뒤에 모르는 글이 붙었거나, 긴 이름이 자모 하나만 다르게 읽혔어요.
     * - [SHORT] 앞만 같은데 너무 짧음, [UNKNOWN] 모름(엉터리로 읽힌 글): 맞는지 몰라서 표도 의심도 아니에요.
     * - [OTHER] 다름(의심): 앱 표의 다른 색 이름이에요.
     */
    private enum class Colour { SAME, NEAR, SHORT, OTHER, UNKNOWN }

    /**
     * 읽은 한글 색 [read]('제조연월'을 뗀 것)를 표의 그 색 코드 이름 [expected]와 맞춰 봐요(둘 다 빈칸을 빼고, 아래 순서로. 0.0.15).
     * 1. 똑같으면 같음. 읽은 글이 그 이름의 앞부분뿐이면 70% 넘을 때 같음, 아니면 너무 짧음(0.0.14 그대로).
     * 2. 앱 표의 다른 색 이름([LabelTables.galaxyColours])과 똑같으면 다름.
     * 3. 그 이름으로 시작하고 뒤에 글이 붙었을 때: 그 이름으로 시작하는 더 긴 표 색 이름(`블루` → `블루블랙`·`블루쉐도우`)으로 시작하면 다름,
     *    그런 더 긴 이름이 표에 있기만 해도 모름(더 긴 이름이 잘려 읽힌 것일 수 있어요), 없으면 비슷함(`그레이 으`).
     * 4. 표의 이름이 자모 [NEAR_MIN_JAMO]개 이상이고, 읽은 글의 앞부분이 그 이름과 자모 하나만 다르고(바뀜·빠짐·더함),
     *    그 모델([model])의 다른 색 이름 모두와는 자모 [NEAR_OTHER_MIN]개 이상 다르면 비슷함(`코발트 바이울렛` ↔ `코발트 바이올렛`).
     *    [model]을 모르면 이 길은 보지 않아요.
     * 5. 그 밖(읽은 글이나 표의 이름이 빈 것도)은 모름.
     */
    private fun colourCheck(read: String, expected: String, model: GalaxyModel?): Colour {
        val r = noSpaces(read)
        val e = noSpaces(expected)
        if (r.isEmpty() || e.isEmpty()) return Colour.UNKNOWN
        if (r == e) return Colour.SAME
        if (e.startsWith(r)) return if (r.length >= ceil(e.length * PREFIX_SHARE)) Colour.SAME else Colour.SHORT
        val all = LabelTables.galaxyColours
        if (r in all) return Colour.OTHER
        if (r.startsWith(e)) {
            val longer = all.filter { it != e && it.startsWith(e) }
            return when {
                longer.any { r.startsWith(it) } -> Colour.OTHER
                longer.isNotEmpty() -> Colour.UNKNOWN
                else -> Colour.NEAR
            }
        }
        if (model != null) {
            val expectedJamo = Hangul.jamo(e)
            val readJamo = Hangul.jamo(r)
            if (expectedJamo.length >= NEAR_MIN_JAMO && Hangul.prefixDistance(expectedJamo, readJamo) <= 1) {
                val others = model.colours.values.map { noSpaces(it) }.filter { it != e }
                if (others.all { Hangul.prefixDistance(Hangul.jamo(it), readJamo) >= NEAR_OTHER_MIN }) return Colour.NEAR
            }
        }
        return Colour.UNKNOWN
    }

    private fun noSpaces(s: String) = s.filterNot { it.isWhitespace() }

    /**
     * 색 줄이 자가유통용인지(0.1.0): 색 이름 앞 글(빈칸 빼고)에 `자가유통`이 있어요. `자가유통용 / 블랙`·`자 가 유 통 용/블랙`처럼 `/` 앞에 있거나,
     * `/` 없이 `자가유통용`이 색 앞 나눔 글자로 읽힌 줄(`자가유통용 블랙`)이에요. `이통사용`·`/`만 있으면 아니에요.
     */
    private fun selfDistOf(text: String): Boolean {
        val m = KO_COLOUR.find(text) ?: return false
        val colourAt = m.groups[1]?.range?.first ?: return false
        return noSpaces(text.substring(0, colourAt)).contains("자가유통")
    }

    /**
     * 갤럭시(0.0.15부터 줄의 순서가 아니라 자리로 봐요).
     * - 모델 줄: 칸 안의 모델 줄들의 값이 서로 다르면 표가 없어요. 값이 같은 줄이 여럿이면(같은 상품이 쌓임) 가장 아래(번호 바코드에 가장 가까운) 줄이 기준이에요.
     * - 한글 색·용량: 기준 줄보다 [ROW_ABOVE] L 위부터 아래에 있는 줄에서만 찾아요(하나씩만. 서로 다른 색이나 용량이 둘이면 표가 없어요).
     *   모델 줄 오른쪽 끝의 용량이 조금 비스듬히 위에 읽혀도 받고, 위 박스의 색·용량 줄은 버려요. 워치 색 줄(`ZE 크림`)도 색 줄이에요([watchColour]).
     * - [code]와 모델 4자·색 둘째 글자·용량([LabelTables.codeAgrees])이 다르면 의심(맨 먼저 봐요).
     * - 앱 표에 없는 모델: `SM`이 읽혔고 한글 색·용량이 다 있을 때만 한 표(셋을 같이 모아요).
     * - 앱 표에 있는 모델: 색 코드가 그 모델에 없으면 엉터리로 읽힌 모델 줄이라 표가 없어요(0.0.14는 의심이었어요).
     *   메모리 글자가 그 모델에 없으면(0.1.0) 읽힌 용량(괄호 용량)이 그 모델의 용량 가운데 하나이고 한글 색이 읽혔고 다른 색 이름이 아닐 때 한 표(이름의 용량은 읽힌 것).
     *   읽힌 용량이 표와 다르거나 한글 색이 표의 다른 색 이름이면([Colour.OTHER]) 의심.
     *   용량이 안 읽혔거나(흐린 용량([blurryCapacity])·용량이 하나뿐인 워치는 표의 용량) 한글 색이 안 읽혔으면 표가 없어요
     *   (색만으로는 S26·S26+를, 용량만으로는 같은 모델의 다른 색 코드를 가르지 못해요).
     *   아는 색(두 표)은 [code]가 맞다고 할 때, 또는 색이 같음이고 용량이 흐리지 않고 숫자 하나 차이인 표 모델과 색·용량까지 같은 SKU([LabelTables.lookalike])가 아닐 때예요.
     *   그 밖(색이 비슷함, 0.1.0: 짧은 색 오독처럼 색이 같음·비슷함이 아닌 것, 흐린 용량, 숫자 하나 차이 모델이 있는 SKU)은 한 표라서 두 번 같게 읽혀야 정해져요.
     *   0.1.0 시험(20대): 겹친 숫자 하나가 빠져서 앱 표로 고친 모델 줄([Sku.repaired])도 [code]가 맞다고 하지 않으면 늘 한 표예요.
     *   보여 주는 색은 늘 표의 이름이에요.
     */
    private fun galaxy(lines: List<TextLine>, code: String?, partial: Boolean = false): LabelText? {
        val found = lines.mapNotNull { l -> skuOf(l.text)?.let { l to it } }
        if (found.isEmpty() || found.map { it.second.vote }.distinct().size > 1) return null
        val (anchor, sku) = found.maxBy { it.first.v }
        val model = LabelTables.galaxy(sku.model5)
        if (model == null && !sku.sm) return null
        if (partial && model == null) return null // 조금 잘린 읽기는 표 모델만(색·용량을 표로 맞춰 봐요)
        val watch = model != null && oneCapacityWatch(model)
        val below = lines.filter { it.v >= anchor.v - ROW_ABOVE }
        val colours = below.mapNotNull { colourOf(it.text, sku.colour) }.distinctBy { noSpaces(it) }
        val selfDist = below.any { koreanColour(it.text) != null && selfDistOf(it.text) }
        val capacities = below.mapNotNull { capacityOf(it.text, bare = watch) }.distinct()
        if (colours.size > 1 || capacities.size > 1) return null
        val koColour = colours.firstOrNull()
        val readCapacity = capacities.firstOrNull()
        val tableColour = model?.colours?.get(sku.colour)
        val tableCapacity = model?.storage?.get(sku.storage)
        val name = ModelName(model?.name ?: "SM-${sku.model5}", tableColour ?: koColour ?: "", tableCapacity ?: readCapacity ?: "")
        fun doubt() = if (partial) null else LabelText("갤럭시", sku.vote, sku.vote, name, sure = false, doubt = true, selfDist = selfDist)
        if (code != null && LabelTables.codeAgrees(code, sku.vote) == false) return doubt()
        if (model == null) {
            if (koColour == null || readCapacity == null) return null
            return LabelText("갤럭시", "${sku.vote}|${noSpaces(koColour)}|$readCapacity", sku.vote, name, sure = false, selfDist = selfDist)
        }
        // 색 코드가 그 모델에 없으면 잘못 읽혔다는 것만 알 수 있어요: 표도 의심도 아니에요(0.0.15)
        if (tableColour == null) return null
        // 표에 없는 메모리 글자(0.1.0, S26 새 묶음 `W`처럼 표가 늦은 것): 읽힌 용량이 그 모델에 있는 용량이면 한 표
        if (tableCapacity == null) {
            if (koColour == null || readCapacity == null || readCapacity !in model.storage.values) return null
            if (colourCheck(koColour, tableColour, model) == Colour.OTHER) return null
            return LabelText("갤럭시", sku.vote, sku.vote, name, sure = false, selfDist = selfDist)
        }
        if (readCapacity != null && readCapacity != tableCapacity) return doubt()
        val colour = koColour?.let { colourCheck(it, tableColour, model) }
        if (colour == Colour.OTHER) return doubt()
        if (koColour == null) return null
        // 용량: 읽힌 용량, 아니면 흐린 용량(한 표), 아니면 용량이 하나뿐인 워치의 표 용량
        val blurry = readCapacity == null && !watch && blurryCapacity(below, model, tableCapacity) != null
        if (readCapacity == null && !blurry && !watch) return null
        // 모델 코드가 맞다고 하면 아는 색. 아니면 색이 똑같이 읽혔고 용량이 흐리지 않고 숫자 하나 차이인 표 모델과 색·용량까지 같지 않을 때만이에요(최종 검토 C1)
        // 짧은 모델 코드(완성본)는 글자로 맞춰 볼 수 없어서 앱 안 씨앗 SKU([LabelTables.codeSku])와 같으면 맞다고 해요.
        // 씨앗과 다르게 읽힌 라벨은 의심은 아니지만 늘 한 표예요: 옆 박스 글씨가 한 번 읽혀서 바로 정해지지 않고, 두 번 같게 읽혀야 씨앗을 이겨요.
        val seed = code?.let { LabelTables.codeSku(it) }
        val codeOk = code != null && (LabelTables.codeAgrees(code, sku.vote) == true || seed == sku.vote)
        val sure = codeOk ||
            (seed == null && !sku.repaired && colour == Colour.SAME && !blurry && !LabelTables.lookalike(sku.model5, sku.colour, sku.storage))
        return LabelText("갤럭시", sku.vote, sku.vote, name, sure = sure, selfDist = selfDist)
    }

    // ---- 아이폰 ----

    /**
     * 아이폰 줄(대문자로 바꾼 글): `iPhone` + 모델 + `,` + 색 + `,` + 용량.
     * 0.1.0 시험(20대): 맨 앞 `i`가 빠지거나 `l`·`1`·`|`로 읽힌 `Phone`(`Phone Air`), 용량 단위 오독(`512G8`·`2566B`·`1T8`, 갤럭시 [CAPACITY]와 같은 모양)도 받아요.
     * 모델·색·용량·쉼표 꼴은 그대로 다 있어야 해요.
     */
    private val IPHONE = Regex(
        "(?:[IL1|]\\s*)?PH[O0]NE\\s*((?:\\d{2}E?|AIR|SE)(?:\\s*(?:PRO\\s*MAX|PRO|PLUS|MINI))?)\\s*[,.]\\s*([A-Z(][A-Z() ]*?)\\s*[,.]\\s*(\\d{1,4})\\s*(G[B8D0OA]|6B|68|T[B8])",
    )
    /** 부품 번호(`MJRP4KH/A`). `/`가 `J`로 읽힌 것도 받아요(0.1.0, `…KHJA`). 열쇠는 늘 `…KH/A`로 적어요. */
    private val PART = Regex("\\b([A-Z0-9]{5})\\s*KH\\s*[/J]\\s*A\\b")

    /** 라벨의 모델 표기(대문자) → 보여 줄 모양(`18 Pro`, `15 Pro Max`, `Air`, `16e`). */
    private fun modelShown(model: String): String = model.split(' ').joinToString(" ") { w ->
        when (w) {
            "PRO" -> "Pro"; "MAX" -> "Max"; "PLUS" -> "Plus"; "MINI" -> "mini"; "AIR" -> "Air"
            else -> if (w.length == 3 && w.endsWith("E") && w[0].isDigit()) w.dropLast(1) + "e" else w
        }
    }

    /** 아이폰 줄 하나의 모델·색·용량(라벨 표기 대문자). 모르는 모양이면 null. */
    private fun iphoneOf(m: MatchResult): Triple<String, String, String>? {
        val model = m.groupValues[1].replace(Regex("\\s+"), " ").trim()
        val colour = m.groupValues[2].replace(Regex("\\s+"), " ").trim()
        val cap = capacity(m.groupValues[3].toIntOrNull() ?: return null, m.groupValues[4].startsWith("T")) ?: return null
        if (colour.isEmpty()) return null
        // 표에 있는 모델이면 글자 하나 오독을 표의 색으로(0.1.0 시험4 `Burqundy`)
        return Triple(model, LabelTables.iphoneColour(model, colour), cap)
    }

    /**
     * 아이폰: 칸 안의 `iPhone …` 줄(하나만. 둘이면 나란히 놓인 박스가 섞인 것). 늘 한 표예요: 세대가 달라도 색이 같고(15·16 블랙, Pro·Pro Max)
     * 숫자 하나·낱말 하나를 잘못 읽으면 다른 모델의 같은 색이 돼서, 두 번 같게 읽혀야 정해요(설계 점검 2.2). 부품 번호는 하나일 때만.
     * 점 있는 `İ`(U+0130)·점 없는 `ı`(U+0131)는 대문자로 바꾸기 전에 `I`·`i`로 바꿔요(0.1.0: `İPhone 18 Pro`).
     */
    private fun iphone(lines: List<TextLine>): LabelText? {
        val text = lines.joinToString(" ") { it.text }.replace('\u0130', 'I').replace('\u0131', 'i').uppercase()
        val found = IPHONE.findAll(text).mapNotNull { iphoneOf(it) }.distinct().toList()
        val (model, colour, cap) = found.singleOrNull() ?: return null
        val part = PART.findAll(text).map { it.groupValues[1] + "KH/A" }.distinct().singleOrNull()
        val name = ModelName("아이폰 ${modelShown(model)}", LabelTables.appleColourKo(colour), cap)
        return LabelText("아이폰", "IPHONE|$model|$colour|$cap", part, name, sure = false)
    }

    private const val ROW_GAP = 0.03f

    /** 모델 줄보다 이만큼 위까지는 같은 줄이에요(오른쪽 끝의 용량이 비스듬할 때). 그보다 위는 위 박스의 줄이라 버려요(0.0.15). */
    private const val ROW_ABOVE = 0.045f

    /** 모델 줄 뒤에 이만큼 숫자가 이어지면 번호 바코드 아래 글씨예요(갤럭시 번호 7자리). */
    private const val SERIAL_DIGITS = 4
    private const val PREFIX_SHARE = 0.7

    /** 이보다 짧은 색 이름(자모 수)은 자모 하나 차이를 받지 않아요(`블랙` ↔ `블럭`). */
    private const val NEAR_MIN_JAMO = 10

    /** 자모 하나 차이를 받으려면 그 모델의 다른 색과는 자모 이만큼은 달라야 해요(`티타늄 블랙` ↔ `티타늄 블루`는 둘 차이라 받지 않아요). */
    private const val NEAR_OTHER_MIN = 3

    private val REGIONS = setOf('N', 'S', 'K', 'L')
    private val GB_SIZES = setOf(16, 32, 64, 128, 256, 512)
    private val TB_SIZES = setOf(1, 2)
}
