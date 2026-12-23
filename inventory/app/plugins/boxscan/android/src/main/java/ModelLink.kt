package kr.goodphone.boxscan

import kotlin.math.cos
import kotlin.math.hypot

/**
 * 한 영상(또는 사진 한 장)에서 번호마다 같은 라벨에 붙은 것. 키는 모두 폰 번호예요.
 * [brands]: 이 영상에 보인 번호 전부(데이터매트릭스 포함) → "아이폰"/"갤럭시".
 * [codes]: 삼성 모델 코드(번호와 같은 줄 바코드에 든 것, 예: SMA175AA).
 * [gtins]: 같은 라벨 칸에 하나뿐인 상품 바코드(EAN-13, 13자리).
 * [doubts]: 칸이 헷갈린 번호(한 상품 바코드가 두 번호의 칸에 걸침, 또는 칸에 다른 상품 바코드가 둘).
 * [matrices]: 갤럭시 네모 코드(데이터매트릭스)로 읽힌 번호 → 그 값의 앞 3자(완성본, 모델마다 달라요).
 */
data class FrameLinks(
    val brands: Map<String, String>,
    val codes: Map<String, String>,
    val gtins: Map<String, String>,
    val doubts: Set<String>,
    val matrices: Map<String, String> = emptyMap(),
)

/**
 * 같은 라벨 칸: 폰 번호 줄 바코드의 읽는 방향([RawRead.axis])을 기준으로, 같은 라벨의 상품 바코드가 있는 자리를 정해요.
 * 자리는 번호 바코드 길이 L 단위의 u(바코드 방향)·v(그 오른쪽 직각 방향, 그림에서 아래쪽)와 길이비·각도예요.
 * 사장님 박스 사진에서 잰 자리(아이폰 u 1.89·v −0.21·0.91배, 갤럭시 u 0.49~0.65·v −0.38~−0.20·0.53배)를 감싸되, 옆 박스의 상품 바코드는
 * 쌓거나 나란히 놓았을 때도, 앞뒤로 어긋난 채 비스듬히 비추거나 조금 돌아가 있어도 들어오지 않게 정했어요.
 * 규칙과 값은 서버 · PC의 것(core `label.rs`의 `label_gtins`)과 똑같아요. 한쪽만 바꾸면 둘이 같이 읽는 자리 표
 * (core/tests/data/same_label_cases.txt)의 시험이 떨어져요. 앱에만 있는 것은 헷갈린 번호([FrameLinks.doubts])를 따로 알려 주는 것이에요.
 * 라벨이 어떻게 돌아가 있든 같은 답이 나와요(방향을 기준으로 재니까요).
 */
object ModelLink {
    /** 상품 바코드와 번호 바코드의 방향 차이가 이보다 크면 같은 라벨이 아니에요(도). */
    const val MAX_DEG = 20f

    private class Window(val u: ClosedFloatingPointRange<Float>, val v: ClosedFloatingPointRange<Float>, val ratio: ClosedFloatingPointRange<Float>)

    private val GALAXY = Window(0.10f..1.20f, -0.45f..-0.10f, 0.30f..0.85f)
    private val IPHONE = Window(0.90f..3.00f, -0.50f..0.30f, 0.50f..1.60f)

    /**
     * 갤럭시의 상품 바코드는 번호 바코드의 위 끝에서 번호 바코드 길이의 0.30배, 제 길이의 0.55배까지만 위에 있어요. 앞뒤로 어긋난 박스의 것은 그보다 더 위에
     * 보여요. 위 끝에서 재는 까닭: 번호 바코드는 두 줄인데 하나로 합쳐 읽히기도, 윗줄만 읽히기도 하고, 그래도 위 끝은 같아요.
     */
    private const val UP_BY_NUMBER = 0.30f
    private const val UP_BY_PRODUCT = 0.55f

    /**
     * 제 네모 코드가 안 읽히면 얼마나 비스듬한지 몰라요. 정면이라고 믿지 않고 30도쯤이라고 봐요. 옆 박스의 것이 안 눌려 보여도 그래요: 가까이에서 비추면 같은
     * 영상에서도 박스마다 다르게 눌려 보여요.
     */
    private const val FLAT_UNKNOWN = 0.85f

    /** 상품 바코드 값(13자리 EAN-13). UPC-A(12자리)는 앞에 0을 붙여요. 검사 숫자가 틀리거나 다른 형식이면 null. */
    fun gtinOf(raw: String, format: String): String? {
        val v = raw.trim()
        return when (format) {
            "UPC_A" -> if (v.length == 12 && eanOk("0$v")) "0$v" else null
            "EAN_13" -> if (eanOk(v)) v else null
            else -> null
        }
    }

    private fun eanOk(d: String): Boolean =
        d.length == 13 && d.all { it in '0'..'9' } && d.withIndex().sumOf { (i, c) -> (c - '0') * (if (i % 2 == 1) 3 else 1) } % 10 == 0

    /**
     * 갤럭시 줄 바코드(데이터매트릭스 아님)에 든 모델 코드: 끝 8자(번호 7자리 + 검사 글자)를 뺀 앞부분이
     * SM으로 시작하고 6자 이상이면 그것(이통사용 박스, 러스트 `samsung_model_code`와 같은 규칙),
     * 또는 짧은 모델 코드 모양(`C` + 3자 + `M`, 자가유통용 박스. 완성본 [LabelTables.shortCode])이면 그것.
     */
    fun samsungCode(raw: String, format: String): String? {
        if (format == "DATA_MATRIX") return null
        if (phoneNumberOf(raw, format)?.first != "갤럭시") return null
        val v = raw.uppercase()
        val prefix = v.substring(0, v.length - 8)
        return if ((prefix.startsWith("SM") && prefix.length >= 6) || LabelTables.shortCode(prefix)) prefix else null
    }

    /** 갤럭시 네모 코드(데이터매트릭스) 번호의 앞 3자(대문자, 완성본). 그 모양의 번호가 아니면 null. */
    fun matrixOf(raw: String, format: String): String? {
        if (format != "DATA_MATRIX") return null
        if (phoneNumberOf(raw, format)?.first != "갤럭시") return null
        return raw.uppercase().substring(0, 3)
    }

    /** 방향을 아는 번호 바코드. [high]는 보이는 높이(픽셀), [flat]은 라벨의 위아래가 눌려 보이는 만큼이에요(정면이면 1). */
    private class Anchor(val number: String, val galaxy: Boolean, val axis: Axis, val high: Float, val flat: Float)
    private class Product(val gtin: String, val axis: Axis)

    private val Axis.ux: Float get() = (x1 - x0) / length
    private val Axis.uy: Float get() = (y1 - y0) / length

    /** 두 바코드가 나란한지(한 라벨의 바코드는 모두 나란해요). */
    private fun sameWay(a: Axis, b: Axis): Boolean = a.ux * b.ux + a.uy * b.uy >= cos(Math.toRadians(MAX_DEG.toDouble()))

    /** [way]의 방향으로 재서 [to]가 [from]보다 얼마나 아래에 있는지(픽셀). */
    private fun below(from: Axis, to: Axis, way: Axis): Float = (to.cy - from.cy) * way.ux - (to.cx - from.cx) * way.uy

    /** 상품 바코드가 이 번호 바코드의 칸에 드는지. */
    private fun inWindow(a: Anchor, p: Product): Boolean {
        // 상품 바코드 첫 세 자리 880은 한국에서 만든 물건이에요: 갤럭시 라벨의 상품 바코드는 880, 아이폰은 아니에요.
        if (a.galaxy != p.gtin.startsWith("880")) return false
        val w = if (a.galaxy) GALAXY else IPHONE
        val l = a.axis.length
        val u = ((p.axis.cx - a.axis.cx) * a.axis.ux + (p.axis.cy - a.axis.cy) * a.axis.uy) / l
        val down = below(a.axis, p.axis, a.axis)
        if (u !in w.u || down / (l * a.flat) !in w.v || p.axis.length / l !in w.ratio || !sameWay(a.axis, p.axis)) return false
        if (a.galaxy) return (-down - a.high / 2) / a.flat <= minOf(UP_BY_NUMBER * l, UP_BY_PRODUCT * p.axis.length)
        // 손으로 겹쳐 쌓은 아이폰은 서로 조금 돌아가 있어요. 상품 바코드가 멀어서 번호의 방향으로만 재면 옆 박스의 것이 제자리로 보여요
        return below(a.axis, p.axis, p.axis) / l in w.v
    }

    fun link(reads: List<RawRead>): FrameLinks {
        val brands = LinkedHashMap<String, String>()
        val codes = LinkedHashMap<String, String>()
        val matrices = LinkedHashMap<String, String>()
        val lines = ArrayList<Anchor>()
        val squares = ArrayList<Anchor>()
        val products = ArrayList<Product>()
        for (r in reads) {
            val found = phoneNumberOf(r.raw, r.format)
            if (found != null) {
                val (brand, number) = found
                brands.putIfAbsent(number, brand)
                samsungCode(r.raw, r.format)?.let { codes.putIfAbsent(number, it) }
                matrixOf(r.raw, r.format)?.let { matrices.putIfAbsent(number, it) }
                val axis = r.axis
                val tall = r.tallness()
                if (axis != null && tall != null) {
                    val flat = r.flatness()
                    val anchor = Anchor(number, brand == "갤럭시", axis, tall * axis.length, flat ?: 1f)
                    if (flat != null) squares += anchor else lines += anchor
                }
            }
            val gtin = gtinOf(r.raw, r.format)
            val axis = r.axis
            if (gtin != null && axis != null && axis.length > 1f) products += Product(gtin, axis)
        }
        // 거울처럼 뒤집힌 사진(앞 카메라)이면 안 붙여요: 쌓은 박스가 뒤집히면 아래 박스의 상품 바코드가 제자리에 있는 것처럼 보여요. 네모 코드는 엔진이
        // ㄴ자 모서리로 방향을 알아서, 뒤집힌 사진에서만 같은 번호의 줄 바코드와 나란하지 않아요.
        if (squares.any { s -> lines.any { it.number == s.number && !sameWay(it.axis, s.axis) } }) {
            return FrameLinks(brands, codes, emptyMap(), emptySet(), matrices)
        }
        // 데이터매트릭스는 작아서 자리의 기준으로 쓰지 않고, 갤럭시 라벨이 얼마나 눌려 보이는지만 재요(제 것, 안 읽혔으면 가장 가까운 것).
        val anchors = lines.map { a ->
            if (!a.galaxy) return@map a
            val near = squares.minByOrNull { if (it.number == a.number) -1f else hypot(it.axis.cx - a.axis.cx, it.axis.cy - a.axis.cy) }
            val flat = if (near?.number == a.number) near.flat else minOf(near?.flat ?: FLAT_UNKNOWN, FLAT_UNKNOWN)
            Anchor(a.number, true, a.axis, a.high, flat)
        }
        // 방향을 모르는 번호(데이터매트릭스만 읽힘 등)가 있으면 그 라벨의 칸을 몰라요. 쌓인 박스를 비스듬히 비추면
        // 그 라벨의 상품 바코드가 옆 번호의 칸에 들어와도 가려낼 수 없으니, 그 장면에서는 같은 브랜드의 상품 바코드를 붙이지 않아요.
        val blind = brands.filterKeys { number -> anchors.none { it.number == number } }.values.toSet()
        val usable = anchors.filter { (if (it.galaxy) "갤럭시" else "아이폰") !in blind }
        // 상품 바코드마다 칸에 든 번호들, 번호마다 칸에 든 상품 바코드들
        val numbersOf = products.map { p -> usable.filter { inWindow(it, p) }.map { it.number }.toSet() }
        val productsOf = LinkedHashMap<String, MutableSet<Int>>()
        numbersOf.forEachIndexed { i, numbers -> numbers.forEach { productsOf.getOrPut(it) { LinkedHashSet() } += i } }
        val gtins = LinkedHashMap<String, String>()
        val doubts = LinkedHashSet<String>()
        for ((number, mine) in productsOf) {
            // 칸에 든 상품 바코드 하나라도 다른 번호의 칸에도 걸치면(옆 박스와 붙어 있음) 정하지 않아요
            if (mine.any { numbersOf[it].size > 1 }) {
                doubts += number
                continue
            }
            val values = mine.map { products[it].gtin }.toSet()
            if (values.size == 1) gtins[number] = values.single() else doubts += number
        }
        return FrameLinks(brands, codes, gtins, doubts, matrices)
    }
}
