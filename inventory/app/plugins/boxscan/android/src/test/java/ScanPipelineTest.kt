package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Test

/** 읽기 순서(그대로 → 곧게 세워서 → 키워서)와 좌표 되돌리기. 엔진은 가짜를 끼워서 시험해요. 번호는 모두 가짜예요. */
class ScanPipelineTest {
    private val serial = RawRead("SQW3RT5YU8P", "CODE_128", Box(10f, 10f, 110f, 20f))
    private val imei = RawRead("352593000000016", "CODE_128", Box(10f, 30f, 110f, 40f))
    private fun pic(w: Int = 200, h: Int = 100) = Luma(w, h, ByteArray(w * h) { 200.toByte() })

    @Test fun stops_at_the_first_pass_that_finds_a_number() {
        val seen = mutableListOf<Int>()
        val r = readLabel(pic(), maxUp = 3, all = false) { l -> seen += l.w; listOf(serial) }
        assertEquals(listOf(200), seen)
        assertEquals(listOf("그대로"), r.passes)
        assertEquals(listOf(serial), r.reads)
    }

    @Test fun tries_upright_then_bigger_until_a_number_shows() {
        // 가짜 엔진: 그림이 2배 이상 커야 번호가 읽혀요(가는 바코드 흉내). 그 전에는 IMEI만 읽혀요.
        val widths = mutableListOf<Int>()
        val r = readLabel(pic(), maxUp = 3, all = false) { l ->
            widths += l.w
            if (l.w >= 400) listOf(RawRead(serial.raw, serial.format, Box(20f, 20f, 220f, 40f))) else listOf(imei)
        }
        assertEquals(listOf(200, 400), widths) // 기울지 않은 그림이라 '곧게 세우기'는 건너뛰고 바로 2배
        assertEquals(listOf("그대로", "2배"), r.passes)
        // 2배 그림에서 읽은 자리는 원래 그림 좌표로(절반) 되돌려요
        val got = r.reads.first { it.raw == serial.raw }
        assertEquals(Box(10f, 10f, 110f, 20f), got.box)
        assertEquals(2, r.reads.size) // IMEI는 한 번만
    }

    @Test fun photo_mode_runs_every_pass_and_merges() {
        val names = mutableListOf<String>()
        val r = readLabel(pic(), maxUp = 3, all = true) { l -> names += "${l.w}"; if (l.w == 600) listOf(serial) else emptyList() }
        assertEquals(listOf("200", "400", "600"), names)
        assertEquals(listOf("그대로", "2배", "3배"), r.passes)
        assertEquals(1, r.reads.size)
    }

    @Test fun rotated_positions_go_back_to_the_original_picture() {
        // 가로 300 × 세로 100 그림을 시계 반대 방향으로 90도 돌리면 가로 100 × 세로 300. 돌린 그림의 맨 위는 원래 그림의 오른쪽 끝이에요.
        val back = unrotate(Box(40f, 0f, 60f, 20f), 90f, 300, 100)
        assertEquals(279.5f, back.l, 1f); assertEquals(299.5f, back.r, 1f)
        assertEquals(39.5f, back.t, 1f); assertEquals(59.5f, back.b, 1f)
    }

    @Test fun sensor_box_is_the_inverse_of_upright() {
        val b = Box(100f, 200f, 400f, 300f)
        for (rotation in listOf(0, 90, 180, 270)) {
            assertEquals("$rotation", b, toSensor(upright(b, rotation, 1920, 1440), rotation, 1920, 1440))
        }
    }

    // 화면의 가이드 네모 → 분석 영상에서 자를 범위. 미리보기는 폭을 맞춰 왼쪽 위에 붙어 있어요(화면 1080 = 영상 1440).
    @Test fun guide_on_screen_maps_to_the_analysis_frame() {
        // 세로로 든 폰: 카메라 영상은 가로 1920 × 세로 1440, 90도 돌려야 바로 서요(바로 선 영상 1440 × 1920).
        val crop = guideToSensor(Box(54f, 300f, 1026f, 840f), viewW = 1080f, sensorW = 1920, sensorH = 1440, rotation = 90)
        // 바로 선 영상에서: x 72..1368, y 400..1120 → 센서 좌표: x = y(400..1120), y = 1440 − x(72..1368)
        assertEquals(Box(400f, 72f, 1120f, 1368f), crop)
        // 영상 밖으로 나가면 잘라 내요
        val clipped = guideToSensor(Box(-50f, 1300f, 1200f, 1600f), 1080f, 1920, 1440, 90)
        assertEquals(Box(1733f, 0f, 1920f, 1440f), Box(Math.floor(clipped.l.toDouble()).toFloat(), clipped.t, clipped.r, clipped.b))
    }
}
