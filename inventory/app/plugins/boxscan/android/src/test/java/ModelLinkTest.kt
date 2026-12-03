package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

/**
 * 같은 라벨 칸: 폰 번호 바코드의 읽는 방향을 기준으로, 같은 라벨의 상품 바코드(EAN-13)가 있는 자리를 정해요.
 * 자리(u 가로·v 세로, 번호 바코드 길이 L 단위)는 사장님 박스 사진(아이폰 2, 갤럭시 2)에서 잰 값이에요:
 * 아이폰 u 1.89·v −0.21·길이비 0.91, 갤럭시 A17 u 0.65·v −0.27·0.53, S947 u 0.49·v −0.30·0.53.
 * 번호·상품 바코드 값은 모두 가짜예요(공개 저장소). 8806097679431·0195951419190은 모델 단위 값이라 이미 시험에 있어요.
 */
class ModelLinkTest {
    private fun check43(body: String): Char {
        val table = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%"
        return table[body.sumOf { table.indexOf(it) } % 43]
    }

    private fun galaxy(body: String) = body + check43(body)

    /** EAN-13 검사 숫자를 붙여요. */
    private fun ean(body12: String): String =
        body12 + ((10 - body12.withIndex().sumOf { (i, c) -> (c - '0') * (if (i % 2 == 1) 3 else 1) } % 10) % 10)

    private val iphoneA = "SQW3RT5YU8P" // 번호 QW3RT5YU8P
    private val iphoneB = "SZX9CV2BN4M" // 번호 ZX9CV2BN4M
    private val a17 = galaxy("SMA175AA1112223") // 번호 1112223, 모델 코드 SMA175AA
    private val a17b = galaxy("SMA175AA7778889") // 번호 7778889
    private val s947 = galaxy("CT85M4445556") // 번호 4445556, 모델 코드 없는 줄 바코드
    private val dm = galaxy("RFC1112223") // 데이터매트릭스(번호 1112223)
    private val upcA = "195951419190" // 아이폰 상품 바코드(UPC-A로 읽혀요) → 0195951419190
    private val upcB = ean("019594900001").substring(1)
    private val eanA = "8806097679431"
    private val eanB = ean("880609700001")

    /** 가운데 ([cx], [cy])에서 [deg]도 방향으로 길이 [len]인 바코드(상자는 방향 ± 10픽셀). */
    private fun at(raw: String, format: String, cx: Float, cy: Float, len: Float = 300f, deg: Float = 0f): RawRead {
        val rad = Math.toRadians(deg.toDouble())
        val dx = (cos(rad) * len / 2).toFloat()
        val dy = (sin(rad) * len / 2).toFloat()
        val axis = Axis(cx - dx, cy - dy, cx + dx, cy + dy)
        return withAxis(raw, format, axis)
    }

    private fun withAxis(raw: String, format: String, axis: Axis): RawRead {
        val box = Box(minOf(axis.x0, axis.x1) - 10f, minOf(axis.y0, axis.y1) - 10f, maxOf(axis.x0, axis.x1) + 10f, maxOf(axis.y0, axis.y1) + 10f)
        return RawRead(raw, format, box, axis = axis)
    }

    /** 번호 바코드 [anchor]의 방향을 기준으로 u·v(L 단위), 길이비, 각도(번호 바코드에 대해)에 놓은 바코드. */
    private fun placed(raw: String, format: String, anchor: RawRead, u: Float, v: Float, ratio: Float, deg: Float = 0f): RawRead {
        val a = anchor.axis!!
        val l = a.length
        val ux = (a.x1 - a.x0) / l
        val uy = (a.y1 - a.y0) / l
        val cx = a.cx + u * l * ux - v * l * uy
        val cy = a.cy + u * l * uy + v * l * ux
        val base = Math.toDegrees(atan2(uy.toDouble(), ux.toDouble())).toFloat()
        return at(raw, format, cx, cy, ratio * l, base + deg)
    }

    private fun iphoneProduct(anchor: RawRead, upc: String = upcA, u: Float = 1.89f, v: Float = -0.21f, ratio: Float = 0.91f, deg: Float = 0f) =
        placed(upc, "UPC_A", anchor, u, v, ratio, deg)

    private fun galaxyProduct(anchor: RawRead, code: String = eanA, u: Float = 0.65f, v: Float = -0.27f, ratio: Float = 0.53f, deg: Float = 0f) =
        placed(code, "EAN_13", anchor, u, v, ratio, deg)

    @Test fun iphone_product_barcode_on_its_label_is_linked() {
        val number = at(iphoneA, "CODE_128", 500f, 600f)
        val links = ModelLink.link(listOf(number, iphoneProduct(number)))
        assertEquals("0195951419190", links.gtins["QW3RT5YU8P"])
        assertEquals("아이폰", links.brands["QW3RT5YU8P"])
        assertTrue(links.doubts.isEmpty())
        assertTrue(links.codes.isEmpty())
    }

    @Test fun galaxy_product_barcode_on_its_label_is_linked() {
        val number = at(a17, "CODE_128", 500f, 600f)
        val links = ModelLink.link(listOf(number, galaxyProduct(number)))
        assertEquals(eanA, links.gtins["1112223"])
        assertEquals("SMA175AA", links.codes["1112223"])
        assertEquals("갤럭시", links.brands["1112223"])

        val other = at(s947, "CODE_128", 500f, 600f)
        val more = ModelLink.link(listOf(other, galaxyProduct(other, eanB, u = 0.49f, v = -0.30f, ratio = 0.53f)))
        assertEquals(eanB, more.gtins["4445556"])
        assertNull(more.codes["4445556"])
    }

    @Test fun stacked_galaxy_boxes_each_get_their_own() {
        // 박스를 위아래로 쌓으면 라벨 사이가 번호 바코드 길이의 0.62배쯤이에요(사진에서 잰 가장 가까운 쌓기)
        val top = at(a17, "CODE_128", 500f, 600f)
        val bottom = at(a17b, "CODE_128", 500f, 600f + 0.62f * 300f)
        val links = ModelLink.link(listOf(top, bottom, galaxyProduct(top, eanA), galaxyProduct(bottom, eanB)))
        assertEquals(eanA, links.gtins["1112223"])
        assertEquals(eanB, links.gtins["7778889"])
        assertTrue(links.doubts.isEmpty())
    }

    @Test fun side_by_side_iphones_each_get_their_own() {
        val left = at(iphoneA, "CODE_128", 400f, 600f)
        val right = at(iphoneB, "CODE_128", 400f + 3.5f * 300f, 600f)
        val links = ModelLink.link(listOf(left, right, iphoneProduct(left, upcA), iphoneProduct(right, upcB)))
        assertEquals("0$upcA", links.gtins["QW3RT5YU8P"])
        assertEquals("0$upcB", links.gtins["ZX9CV2BN4M"])
        assertTrue(links.doubts.isEmpty())
    }

    @Test fun brand_guard_galaxy_ignores_019_and_iphone_ignores_880() {
        val g = at(a17, "CODE_128", 500f, 600f)
        val forG = ModelLink.link(listOf(g, placed(upcA, "UPC_A", g, 0.65f, -0.27f, 0.53f)))
        assertTrue(forG.gtins.isEmpty())
        assertTrue(forG.doubts.isEmpty())
        val i = at(iphoneA, "CODE_128", 500f, 600f)
        val forI = ModelLink.link(listOf(i, placed(eanA, "EAN_13", i, 1.89f, -0.21f, 0.91f)))
        assertTrue(forI.gtins.isEmpty())
        assertTrue(forI.doubts.isEmpty())
    }

    @Test fun product_in_two_windows_links_to_neither() {
        // 아이폰 라벨 둘이 절반 길이만 떨어져 있으면, 한 상품 바코드가 두 칸에 다 들어가요
        val upper = at(iphoneA, "CODE_128", 500f, 600f)
        val lower = at(iphoneB, "CODE_128", 500f, 600f + 0.5f * 300f)
        val links = ModelLink.link(listOf(upper, lower, iphoneProduct(upper)))
        assertTrue(links.gtins.isEmpty())
        assertEquals(setOf("QW3RT5YU8P", "ZX9CV2BN4M"), links.doubts)
    }

    @Test fun two_different_products_in_one_window_is_a_doubt() {
        val number = at(iphoneA, "CODE_128", 500f, 600f)
        val links = ModelLink.link(listOf(number, iphoneProduct(number, upcA), iphoneProduct(number, upcB, u = 2.6f, v = 0.5f)))
        assertNull(links.gtins["QW3RT5YU8P"])
        assertEquals(setOf("QW3RT5YU8P"), links.doubts)
    }

    @Test fun same_product_read_twice_in_one_window_still_links() {
        val number = at(iphoneA, "CODE_128", 500f, 600f)
        val links = ModelLink.link(listOf(number, iphoneProduct(number), iphoneProduct(number, u = 1.95f, v = -0.18f)))
        assertEquals("0$upcA", links.gtins["QW3RT5YU8P"])
        assertTrue(links.doubts.isEmpty())
    }

    @Test fun data_matrix_is_never_an_anchor() {
        val square = at(dm, "DATA_MATRIX", 500f, 600f, len = 80f)
        val links = ModelLink.link(listOf(square, placed(eanA, "EAN_13", square, 0.65f, -0.27f, 0.53f)))
        assertTrue(links.gtins.isEmpty())
        assertTrue(links.doubts.isEmpty())
        assertEquals("갤럭시", links.brands["1112223"])
    }

    @Test fun product_tilted_more_than_20_degrees_is_not_linked() {
        val number = at(iphoneA, "CODE_128", 500f, 600f)
        assertTrue(ModelLink.link(listOf(number, iphoneProduct(number, deg = 25f))).gtins.isEmpty())
        assertEquals("0$upcA", ModelLink.link(listOf(number, iphoneProduct(number, deg = 15f))).gtins["QW3RT5YU8P"])
        assertEquals("0$upcA", ModelLink.link(listOf(number, iphoneProduct(number, deg = -15f))).gtins["QW3RT5YU8P"])
        assertTrue(ModelLink.link(listOf(number, iphoneProduct(number, deg = -25f))).gtins.isEmpty())
    }

    // 거꾸로 놓인 라벨(178도)에서 상품 바코드가 조금(5도) 더 기울면 방향각이 180도를 넘어가요(−177도). 그래도 차이는 5도예요.
    @Test fun upside_down_label_with_a_slightly_tilted_product_links() {
        val number = at(iphoneA, "CODE_128", 900f, 700f, deg = 178f)
        assertEquals("0$upcA", ModelLink.link(listOf(number, iphoneProduct(number, deg = 5f))).gtins["QW3RT5YU8P"])
        val galaxy = at(a17, "CODE_128", 900f, 700f, deg = -179f)
        assertEquals(eanA, ModelLink.link(listOf(galaxy, galaxyProduct(galaxy, deg = -4f))).gtins["1112223"])
    }

    // 멀리서 찍어 작게 나온 라벨도, 가까이서 크게 나온 라벨도 같아요(모두 번호 바코드 길이 기준이에요).
    @Test fun labels_far_and_near_link_the_same() {
        for (len in listOf(120f, 700f)) {
            val number = at(iphoneA, "CODE_128", 1500f, 1500f, len = len)
            assertEquals("길이 $len", "0$upcA", ModelLink.link(listOf(number, iphoneProduct(number))).gtins["QW3RT5YU8P"])
            val galaxy = at(a17, "CODE_128", 1500f, 1500f, len = len)
            assertEquals("길이 $len", eanA, ModelLink.link(listOf(galaxy, galaxyProduct(galaxy))).gtins["1112223"])
        }
    }

    @Test fun window_edges() {
        val g = at(a17, "CODE_128", 500f, 600f)
        fun galaxyLinked(u: Float = 0.65f, v: Float = -0.27f, ratio: Float = 0.53f) =
            ModelLink.link(listOf(g, galaxyProduct(g, u = u, v = v, ratio = ratio))).gtins["1112223"] != null
        assertEquals(true, galaxyLinked(v = -0.03f))
        assertEquals(false, galaxyLinked(v = -0.01f))
        assertEquals(true, galaxyLinked(v = -0.61f))
        assertEquals(false, galaxyLinked(v = -0.63f))
        assertEquals(true, galaxyLinked(u = 1.19f))
        assertEquals(false, galaxyLinked(u = 1.21f))
        assertEquals(true, galaxyLinked(u = 0.11f))
        assertEquals(false, galaxyLinked(u = 0.09f))
        assertEquals(false, galaxyLinked(ratio = 0.29f))
        assertEquals(true, galaxyLinked(ratio = 0.31f))
        assertEquals(true, galaxyLinked(ratio = 0.84f))
        assertEquals(false, galaxyLinked(ratio = 0.86f))

        val i = at(iphoneA, "CODE_128", 500f, 600f)
        fun iphoneLinked(u: Float = 1.89f, v: Float = -0.21f, ratio: Float = 0.91f) =
            ModelLink.link(listOf(i, iphoneProduct(i, u = u, v = v, ratio = ratio))).gtins["QW3RT5YU8P"] != null
        assertEquals(false, iphoneLinked(u = 0.89f))
        assertEquals(true, iphoneLinked(u = 0.91f))
        assertEquals(true, iphoneLinked(u = 2.99f))
        assertEquals(false, iphoneLinked(u = 3.01f))
        assertEquals(true, iphoneLinked(v = 0.79f))
        assertEquals(false, iphoneLinked(v = 0.81f))
        assertEquals(true, iphoneLinked(v = -1.19f))
        assertEquals(false, iphoneLinked(v = -1.21f))
        assertEquals(false, iphoneLinked(ratio = 0.49f))
        assertEquals(true, iphoneLinked(ratio = 1.59f))
        assertEquals(false, iphoneLinked(ratio = 1.61f))
    }

    @Test fun links_do_not_change_when_the_frame_is_rotated() {
        // 쌓은 갤럭시 둘 + 아이폰 하나 + 두 칸에 걸친 것 없는 사진 한 장
        val top = at(a17, "CODE_128", 500f, 400f)
        val bottom = at(a17b, "CODE_128", 500f, 400f + 0.62f * 300f)
        val phone = at(iphoneA, "CODE_128", 400f, 1100f)
        val frame = listOf(top, bottom, phone, galaxyProduct(top, eanA), galaxyProduct(bottom, eanB), iphoneProduct(phone))
        val straight = ModelLink.link(frame)
        assertEquals(3, straight.gtins.size)
        for (r in listOf(90, 180, 270)) {
            assertEquals("${r}도", straight, ModelLink.link(frame.map { it.moved(uprightPoint(r, 2000, 1500)) }))
        }
        // 비스듬히 놓인 박스(37도)도 같아요
        val rad = Math.toRadians(37.0)
        val turn: (Float, Float) -> Pair<Float, Float> = { x, y ->
            Pair((1000 + (x - 1000) * cos(rad) - (y - 750) * sin(rad)).toFloat(), (750 + (x - 1000) * sin(rad) + (y - 750) * cos(rad)).toFloat())
        }
        assertEquals("37도", straight, ModelLink.link(frame.map { it.moved(turn) }))
    }

    @Test fun reads_without_a_direction_link_nothing() {
        val number = at(iphoneA, "CODE_128", 500f, 600f)
        val product = iphoneProduct(number)
        assertTrue(ModelLink.link(listOf(number.copy(axis = null), product)).gtins.isEmpty())
        assertTrue(ModelLink.link(listOf(number, product.copy(axis = null))).gtins.isEmpty())
        // 길이가 1픽셀 이하인 방향도 기준으로 안 써요
        val dot = withAxis(iphoneA, "CODE_128", Axis(500f, 600f, 500.5f, 600f))
        assertTrue(ModelLink.link(listOf(dot, product)).gtins.isEmpty())
        assertEquals("아이폰", ModelLink.link(listOf(dot, product)).brands["QW3RT5YU8P"])
    }

    @Test fun gtin_of_checks_digits_and_formats() {
        assertEquals("0195951419190", ModelLink.gtinOf("195951419190", "UPC_A"))
        assertEquals("8806097679431", ModelLink.gtinOf("8806097679431", "EAN_13"))
        assertEquals("8806097679431", ModelLink.gtinOf(" 8806097679431 ", "EAN_13"))
        assertNull(ModelLink.gtinOf("8806097679432", "EAN_13")) // 검사 숫자가 틀림
        assertNull(ModelLink.gtinOf("195951419191", "UPC_A"))
        assertNull(ModelLink.gtinOf("8806097679431", "CODE_128")) // 상품 바코드 형식이 아님
        assertNull(ModelLink.gtinOf("8806097679431", "UPC_A")) // UPC-A는 12자리
        assertNull(ModelLink.gtinOf("880609767943", "EAN_13"))
        assertNull(ModelLink.gtinOf("88060976794A1", "EAN_13"))
        assertNull(ModelLink.gtinOf("", "EAN_13"))
    }

    @Test fun samsung_code_matches_the_rust_rule() {
        assertEquals("SMA175AA", ModelLink.samsungCode(a17, "CODE_128"))
        assertEquals("SMA175AA", ModelLink.samsungCode(a17.lowercase(), "CODE_128"))
        assertNull(ModelLink.samsungCode(s947, "CODE_128")) // SM으로 시작하지 않아요
        assertNull(ModelLink.samsungCode(galaxy("SMA11112223"), "CODE_128")) // 앞부분이 6자보다 짧아요
        assertEquals("SMA1X2", ModelLink.samsungCode(galaxy("SMA1X21112223"), "CODE_128"))
        assertNull(ModelLink.samsungCode(dm, "DATA_MATRIX"))
        assertNull(ModelLink.samsungCode(iphoneA, "CODE_128"))
        assertNull(ModelLink.samsungCode("SMA175AA1112223X", "CODE_128")) // 검사 글자가 틀리면 폰 번호가 아니에요
    }
}
