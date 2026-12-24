package kr.goodphone.boxscan

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

/**
 * 시험용 라벨(모두 가짜 값, 공개 저장소). 같은 라벨 칸·표 모으기·찍는 화면·사진 시험이 같이 써요.
 * 자리는 사장님 박스 사진에서 잰 값: 아이폰 상품 바코드 u 1.89·v −0.21·길이비 0.91, 갤럭시 u 0.65·v −0.27·0.53.
 */
object FakeLabel {
    private const val CODE39 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%"

    /** 삼성 바코드 끝 검사 글자(Code 39 mod 43). */
    fun check43(body: String): Char = CODE39[body.sumOf { CODE39.indexOf(it) } % 43]

    fun galaxy(body: String) = body + check43(body)

    /** EAN-13 검사 숫자를 붙여요. */
    fun ean(body12: String): String =
        body12 + ((10 - body12.withIndex().sumOf { (i, c) -> (c - '0') * (if (i % 2 == 1) 3 else 1) } % 10) % 10)

    const val IPHONE_A = "SQW3RT5YU8P" // 번호 QW3RT5YU8P
    const val IPHONE_B = "SZX9CV2BN4M" // 번호 ZX9CV2BN4M
    val A17 = galaxy("SMA175AA1112223") // 번호 1112223, 모델 코드 SMA175AA
    val A17B = galaxy("SMA175AA7778889") // 번호 7778889
    val S947 = galaxy("CT85M4445556") // 번호 4445556, 짧은 모델 코드 CT85M(자가유통 박스. 앱 안 표에 씨앗이 없는 코드)
    val DM = galaxy("RFC1112223") // 데이터매트릭스(번호 1112223)
    const val UPC_A = "195951419190" // 아이폰 상품 바코드(UPC-A로 읽혀요) → 0195951419190
    val UPC_B = ean("019594900001").substring(1)
    const val EAN_A = "8806097679431"
    val EAN_B = ean("880609700001")
}

/** 가운데 ([cx], [cy])에서 [deg]도 방향으로 길이 [len]인 바코드(상자는 방향 ± 10픽셀, 네모 코드는 정사각형을 감싸요). */
fun labelBar(raw: String, format: String, cx: Float, cy: Float, len: Float = 300f, deg: Float = 0f): RawRead {
    val rad = Math.toRadians(deg.toDouble())
    val dx = (cos(rad) * len / 2).toFloat()
    val dy = (sin(rad) * len / 2).toFloat()
    return labelBarWithAxis(raw, format, Axis(cx - dx, cy - dy, cx + dx, cy + dy))
}

fun labelBarWithAxis(raw: String, format: String, axis: Axis): RawRead {
    // 네모 코드가 납작하면 그만큼 비스듬히 비춘 라벨로 봐요
    val half = (abs(axis.x1 - axis.x0) + abs(axis.y1 - axis.y0)) / 2f
    val box = if (format == "DATA_MATRIX") Box(axis.cx - half, axis.cy - half, axis.cx + half, axis.cy + half)
    else Box(minOf(axis.x0, axis.x1) - 10f, minOf(axis.y0, axis.y1) - 10f, maxOf(axis.x0, axis.x1) + 10f, maxOf(axis.y0, axis.y1) + 10f)
    return RawRead(raw, format, box, axis = axis)
}

/** 번호 바코드 [anchor]의 방향을 기준으로 u·v(L 단위), 길이비, 각도(번호 바코드에 대해)에 놓은 바코드. */
fun labelPlaced(raw: String, format: String, anchor: RawRead, u: Float, v: Float, ratio: Float, deg: Float = 0f): RawRead {
    val a = anchor.axis!!
    val l = a.length
    val ux = (a.x1 - a.x0) / l
    val uy = (a.y1 - a.y0) / l
    val cx = a.cx + u * l * ux - v * l * uy
    val cy = a.cy + u * l * uy + v * l * ux
    val base = Math.toDegrees(atan2(uy.toDouble(), ux.toDouble())).toFloat()
    return labelBar(raw, format, cx, cy, ratio * l, base + deg)
}

/** 아이폰 라벨 한 장: 번호 바코드와 제자리의 상품 바코드(UPC-A). */
fun iphoneLabel(serial: String = FakeLabel.IPHONE_A, upc: String = FakeLabel.UPC_A, cx: Float = 500f, cy: Float = 600f): List<RawRead> {
    val number = labelBar(serial, "CODE_128", cx, cy)
    return listOf(number, labelPlaced(upc, "UPC_A", number, 1.89f, -0.21f, 0.91f))
}

/** 갤럭시 라벨 한 장: 번호 줄 바코드와 제자리의 상품 바코드(EAN-13). */
fun galaxyLabel(line: String = FakeLabel.A17, product: String = FakeLabel.EAN_A, cx: Float = 500f, cy: Float = 600f): List<RawRead> {
    val number = labelBar(line, "CODE_128", cx, cy)
    return listOf(number, labelPlaced(product, "EAN_13", number, 0.65f, -0.27f, 0.53f))
}
