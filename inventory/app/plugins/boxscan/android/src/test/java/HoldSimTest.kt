package kr.goodphone.boxscan

import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Random
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * 박스 하나를 손에 들고 비추는 흉내: 비스듬히(0 ~ 40도) · 가까이/멀리 들고 조금씩 흔들 때, 상품 바코드가 정해지기까지 영상이 몇 장 드는지 세요.
 * 같은 라벨 칸을 좁힐수록 옆 박스의 것이 안 붙지만, 박스 하나만 비출 때 늦어지거나 끝내 안 붙으면 안 돼요.
 * 바늘구멍 카메라로 바코드의 네 귀퉁이를 그려요(가까운 쪽이 커 보이는 것까지). 읽히는지는 가장 가는 줄이 몇 픽셀인지로 어림해서, 장 수는
 * 진짜 폰의 시간이 아니라 규칙끼리 견주는 값이에요.
 */
class HoldSimTest {
    /** 라벨 위의 바코드 하나(mm): 번호 바코드(두 줄이면 그 가운데)의 가운데에서 옆 [u] · 아래 [v], 길이 [long], 높이 [high], 가장 가는 줄로 센 너비 [modules]. */
    private class Bar(val raw: String, val format: String, val u: Float, val v: Float, val long: Float, val high: Float, val modules: Int)

    private class Shape(val name: String, val number: String, val gtin: String, val bars: List<Bar>)

    /** 매장 라벨에서 잰 자리예요. 번호 바코드는 두 줄이고 엔진이 하나로 합쳐요. 번호가 긴 라벨(S26 · 폴드)은 S947과 같은 라벨에 번호 바코드만 오른쪽으로 길어요. */
    private val shapes = listOf(
        galaxy("갤럭시 A17", "SMA175AA", "1112223", 52f, 2.6f, 180, Bar(FakeLabel.EAN_A, "EAN_13", 33.7f, -15.3f, 27.6f, 3.3f, 95), 43.9f, 0f, 5.7f),
        galaxy("갤럭시 S947", "CT85M", "4445556", 42.5f, 3.2f, 156, Bar(FakeLabel.EAN_A, "EAN_13", 20.8f, -13f, 22.5f, 2.7f, 95), 36.2f, -1.9f, 4.3f),
        galaxy("갤럭시 긴 번호", "SMS942EV", "7778889", 51.8f, 3.2f, 200, Bar(FakeLabel.EAN_A, "EAN_13", 16.1f, -13f, 22.5f, 2.7f, 95), 31.5f, -1.9f, 4.3f),
        Shape("아이폰", "QW3RT5YU8P", "0${FakeLabel.UPC_A}", listOf(
            Bar(FakeLabel.IPHONE_A, "CODE_128", 0f, 0f, 25f, 1.6f, 156), Bar(FakeLabel.UPC_A, "UPC_A", 47.2f, -5.3f, 22.7f, 2.1f, 95),
        )),
    )

    private fun galaxy(name: String, code: String, number: String, long: Float, row: Float, modules: Int, product: Bar, u: Float, v: Float, size: Float): Shape {
        val line = FakeLabel.galaxy(code + number)
        return Shape(name, number, FakeLabel.EAN_A, listOf(
            Bar(line, "CODE_128", 0f, -row, long, 2.6f, modules), Bar(line, "CODE_128", 0f, row, long, 2.6f, modules),
            product, Bar(FakeLabel.galaxy("AXE$number"), "DATA_MATRIX", u, v, size, size, 18),
        ))
    }

    /** 영상 한 장: [tilt]도 기울고 [dir]은 기운 쪽, [roll]은 영상 안에서 돌아간 각도, [far]는 거리(mm), [dx] · [dy]는 가운데에서 벗어난 만큼(mm). */
    private class Pose(val tilt: Double, val dir: Double, val roll: Double, val far: Double, val dx: Double, val dy: Double)

    /** 라벨의 점(mm, 라벨의 한가운데에서)이 영상의 어디에 보이는지. */
    private fun Pose.see(x: Double, y: Double): Pair<Double, Double> {
        val (t, d, r) = Triple(Math.toRadians(tilt), Math.toRadians(dir), Math.toRadians(roll))
        val along = (x * cos(d) + y * sin(d)) * (1 - cos(t))
        val (px, py) = Pair(x * cos(t) + cos(d) * along, y * cos(t) + sin(d) * along)
        val z = far + (cos(d) * y - sin(d) * x) * sin(t)
        return Pair(W / 2 + FOCAL * (px * cos(r) - py * sin(r) + dx) / z, H / 2 + FOCAL * (px * sin(r) + py * cos(r) + dy) / z)
    }

    /** 그 영상에서 읽힌 바코드들. [glare]는 바코드마다 읽힐 확률의 배수(빛 반사 · 손가락). */
    private fun shot(s: Shape, p: Pose, glare: List<Double>, dice: Random): List<RawRead> {
        val (left, right) = Pair(s.bars.minOf { it.u - it.long / 2 }, s.bars.maxOf { it.u + it.long / 2 })
        val quads = s.bars.map { b ->
            val noise = if (b.format == "DATA_MATRIX") 1.0 else 1.5
            listOf(-1 to -1, 1 to -1, 1 to 1, -1 to 1).map { (i, j) ->
                val (x, y) = p.see((b.u + i * b.long / 2 - (left + right) / 2).toDouble(), (b.v + j * b.high / 2 + 6).toDouble())
                Pair((x + (dice.nextDouble() * 2 - 1) * noise).toFloat(), (y + (dice.nextDouble() * 2 - 1) * noise).toFloat())
            }
        }
        val seen = s.bars.indices.filter { i ->
            val q = quads[i]
            val thin = hypot(q[1].first - q[0].first, q[1].second - q[0].second) / s.bars[i].modules
            dice.nextDouble() < 0.9 * glare[i] * (thin - 1.3).coerceIn(0.0, 1.0) && q.all { (x, y) -> x >= 0 && y >= 0 && x < W && y < H }
        }
        // 같은 번호의 두 줄이 다 읽히면 엔진이 하나로 합쳐요: 윗줄의 위 귀퉁이와 아랫줄의 아래 귀퉁이
        return seen.groupBy { s.bars[it].raw }.map { (raw, same) ->
            val (top, bottom) = Pair(quads[same.first()], quads[same.last()])
            val q = listOf(top[0], top[1], bottom[2], bottom[3])
            val box = Box(q.minOf { it.first }, q.minOf { it.second }, q.maxOf { it.first }, q.maxOf { it.second })
            RawRead(raw, s.bars[same.first()].format, box, axis = axisOf(q[0].first, q[0].second, q[1].first, q[1].second, q[2].first, q[2].second, q[3].first, q[3].second))
        }
    }

    /** [way] 쪽(도)으로 [n]번 들어 보고 정해지기까지의 영상 수를 작은 것부터(끝내 안 정해지면 [FRAMES] + 1). */
    private fun hold(s: Shape, tilt: IntRange, far: IntRange, n: Int, way: IntRange = 0..360): List<Int> = (0 until n).map { k ->
        val dice = Random(k * 7919L + tilt.first * 31 + far.first)
        fun between(r: IntRange) = r.first + dice.nextDouble() * (r.last - r.first)
        val base = Pose(between(tilt), between(way) + k % 2 * 180, between(0..360), between(far), between(-6..6), between(-6..6))
        val glare = s.bars.map { if (dice.nextDouble() < 0.15) 0.25 else 1.0 }
        val votes = KeyTracker()
        fun shake(size: Double) = dice.nextGaussian() * size
        (1..FRAMES).firstOrNull {
            val now = Pose(base.tilt + shake(2.0), base.dir + shake(5.0), base.roll + shake(2.0), base.far * (1 + shake(0.02)), base.dx + shake(2.0), base.dy + shake(2.0))
            votes.see(shot(s, now, glare, dice), FRAME_WEIGHT)
            votes.keys(s.number)?.gtin?.also { got -> assertTrue("${s.name}: 다른 상품 바코드 $got", got == s.gtin) } != null
        } ?: (FRAMES + 1)
    }.sorted()

    /**
     * 넓은 칸이던 때는 갤럭시가 가운데 2장 · 열에 아홉은 8장 안, 끝내 안 정해지는 것이 200번에 한 번 아래였어요. 칸을 좁힌 뒤에도 가운데는 한 장까지만
     * 늘고, 열에 아홉은 14장 안이에요(많이 비스듬하면 17장). 옆에서 비스듬히 비추면(라벨의 왼쪽이나 오른쪽이 더 가까워요) 라벨의 길이가 눌려서, 네모 코드가
     * 읽혀야 그만큼을 되돌려요. 큰 라벨을 가까이에서 비추면 네모 코드가 화면 밖일 때가 많아서 열에 하나까지는 끝내 안 정해져요. 멀리서 비춘 아이폰과 멀리
     * 옆에서 비춘 것은 줄이 가늘어서 덜 읽히는 것이라(칸과 상관없어요) 재기만 해요.
     */
    @Test fun one_box_in_the_hand_is_decided_soon() {
        val (tilts, places) = Pair(listOf(0..10, 10..20, 20..30, 30..40), listOf("가까이" to 150..250, "멀리" to 250..420))
        val poses = tilts.map { Triple("", it, 0..360) } + listOf(30..40, 40..50).map { Triple(" 옆에서", it, 80..100) }
        val late = mutableListOf<String>()
        println("라벨 · 기울기 · 거리: 가운데 값 / 열에 아홉은 이 안에 / 끝내 안 정해짐($FRAMES 장)")
        for (s in shapes) for ((from, tilt, way) in poses) for ((place, far) in places) {
            val got = hold(s, tilt, far, HOLDS, way)
            val (middle, most) = Pair(got[HOLDS / 2], got[HOLDS * 9 / 10])
            val never = got.count { it > FRAMES } * 100.0 / HOLDS
            val line = "%-9s%s %2d~%2d도 %s: %2d / %2d / %.1f%%".format(s.name, from, tilt.first, tilt.last, place, middle, most, never)
            println(line)
            val soon = if (from.isEmpty()) middle <= 4 && most <= 20 && never <= 3.0 else middle <= 5 && never <= 12.0
            if (!soon && (place == "가까이" || s.name != "아이폰" && from.isEmpty())) late += line
        }
        assertTrue("늦어졌어요:\n" + late.joinToString("\n"), late.isEmpty())
    }

    private companion object {
        /** 바로 선 분석 영상(2560 × 1920을 세로로 든 것)과, 2배로 확대했을 때의 초점 거리(픽셀). */
        const val W = 1920.0
        const val H = 2560.0
        const val FOCAL = 3800.0
        const val FRAMES = 60
        const val HOLDS = 300
    }
}
