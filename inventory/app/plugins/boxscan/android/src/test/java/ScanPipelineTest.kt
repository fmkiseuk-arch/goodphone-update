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

    // 가이드 네모: 위 안내 줄 아래 ~ 아래 칸 위 사이, 폭은 화면의 92%, 높이는 폭의 45%(자리가 모자라면 줄여요).
    @Test fun guide_box_sits_in_the_free_camera_area() {
        val g = guideBox(viewW = 1080f, areaTop = 250f, areaBottom = 1440f)
        assertEquals(43.2f, g.l, 0.5f); assertEquals(1036.8f, g.r, 0.5f)
        assertEquals(447f, g.b - g.t, 1f)
        assertEquals(true, g.t > 250f && g.b < 1440f)
        // 자리가 좁으면(오래된 16:9 폰에서 아래 칸이 카메라를 가릴 때) 높이를 줄여서 그 안에 들어가요
        val tight = guideBox(1080f, 250f, 560f)
        assertEquals(true, tight.t >= 250f && tight.b <= 560f && tight.b - tight.t >= 200f)
    }

    // 카메라 영상(Y)에서 네모 부분만 꺼내요. 줄 끝 빈칸(줄 간격 > 폭)은 건너뛰어요.
    @Test fun region_is_copied_out_of_the_camera_plane() {
        val plane = java.nio.ByteBuffer.wrap(byteArrayOf(1, 2, 3, 4, 0, 0, 5, 6, 7, 8, 0, 0, 9, 10, 11, 12))
        val l = packRegion(plane, rowStride = 6, left = 1, top = 1, width = 2, height = 2)
        assertEquals(2, l.w); assertEquals(2, l.h)
        assertEquals(listOf(6, 7, 10, 11), l.px.map { it.toInt() })
    }

    // 빈 벽이나 책상을 비추고 있을 때는 무거운 읽기를 건너뛰려고, 그림에 무늬가 얼마나 있는지 봐요.
    @Test fun contrast_tells_blank_from_label() {
        assertEquals(0f, Luma(64, 64, ByteArray(64 * 64) { 120 }).contrast(), 0.01f)
        val bars = Luma(64, 64, ByteArray(64 * 64) { i -> if ((i % 64) / 4 % 2 == 0) 20 else 230.toByte() })
        assertEquals(true, bars.contrast() > 60f)
    }

    // 사진: 조금만 기운 그림(4도 안쪽)은 돌리면서 생기는 흐림이 손해일 수 있어서, 돌리지 않은 원본을 키운 것도 읽어요.
    @Test fun photo_mode_also_enlarges_the_untilted_original_when_the_tilt_is_small() {
        fun stripes(deg: Double) = Luma(240, 160, ByteArray(240 * 160) { i ->
            val x = i % 240; val y = i / 240
            (128 + 100 * Math.sin(2 * Math.PI * (x * Math.cos(Math.toRadians(deg)) + y * Math.sin(Math.toRadians(deg))) / 16.0)).toInt().toByte()
        })
        val small = readLabel(stripes(2.0), maxUp = 2, all = true) { emptyList() }
        assertEquals(listOf("그대로", "곧게", "2배", "원본 2배"), small.passes)
        val large = readLabel(stripes(12.0), maxUp = 2, all = true) { emptyList() }
        assertEquals(listOf("그대로", "곧게", "2배"), large.passes)
        // 찍는 화면(빨라야 해요)은 하지 않아요
        assertEquals(listOf("그대로", "곧게", "2배"), readLabel(stripes(2.0), maxUp = 2, all = false) { emptyList() }.passes)
    }

    // 미리보기는 보통 폭을 화면에 맞추지만, 화면이 낮으면(폴드 안쪽 화면, 화면 나누기) 높이를 맞춰서 화면보다 좁게 보여요.
    // 가이드 네모·음영·자르기는 모두 '실제로 보이는 폭'을 써야 어긋나지 않아요(검토에서 찾음).
    @Test fun shown_preview_width_follows_the_shorter_side() {
        assertEquals(1080f, shownPreviewWidth(viewW = 1080f, viewH = 2100f, aspect = 4f / 3f), 0.5f) // 보통 폰
        assertEquals(1500f, shownPreviewWidth(viewW = 1812f, viewH = 2000f, aspect = 4f / 3f), 0.5f) // 폴드 안쪽 화면
        assertEquals(0f, shownPreviewWidth(0f, 0f, 4f / 3f), 0.01f)
    }

    // 번호가 읽힌 순간의 라벨 사진(사장님: 사진과 일련번호를 같이 보내기). 저장할 범위(바로 선 영상 좌표)를 정해요.
    @Test fun evidence_crop_is_the_guide_when_the_number_is_inside_it() {
        val guide = Box(72f, 400f, 1368f, 1120f)
        val crop = evidenceCrop(Box(300f, 700f, 900f, 730f), guide, frameW = 1440, frameH = 1920)
        // 가이드 네모를 사방으로 10%쯤 넓혀서(라벨 위쪽 글씨까지 들어가게)
        assertEquals(Box(0f, 328f, 1440f, 1192f), crop)
    }

    @Test fun evidence_crop_follows_the_barcode_when_it_is_outside_the_guide() {
        val guide = Box(72f, 400f, 1368f, 1120f)
        // 박스 여러 개를 한 화면에 비추면 네모 밖에서도 읽혀요. 같은 크기(폭 전체 × 864)를 그 바코드 가운데에 맞춰요.
        val crop = evidenceCrop(Box(200f, 1500f, 900f, 1530f), guide, frameW = 1440, frameH = 1920)
        assertEquals(Box(0f, 1056f, 1440f, 1920f), crop) // 가운데(1515)에 맞추면 아래로 넘쳐서 위로 당겨요
        // 네모에 걸쳐 있기만 한 바코드도 잘리지 않게 바코드를 따라가요
        val edge = evidenceCrop(Box(200f, 1180f, 900f, 1210f), guide, 1440, 1920)
        assertEquals(Box(0f, 763f, 1440f, 1627f), edge)
    }

    @Test fun evidence_crop_without_a_guide_is_a_band_around_the_barcode() {
        // 가이드가 아직 없을 때(화면이 뜨기 전): 폭 전체 × 폭의 절반 높이
        assertEquals(Box(0f, 0f, 1440f, 720f), evidenceCrop(Box(200f, 100f, 900f, 130f), null, 1440, 1920))
        assertEquals(Box(0f, 640f, 1440f, 1360f), evidenceCrop(Box(200f, 990f, 900f, 1010f), null, 1440, 1920))
    }

    @Test fun evidence_crop_grows_for_a_tall_barcode_and_never_leaves_the_frame() {
        // 라벨이 옆으로 누워 있으면 줄 바코드가 세로로 길어요. 바코드가 다 들어가게 높이를 늘려요.
        val tall = evidenceCrop(Box(700f, 300f, 740f, 1500f), null, 1440, 1920)
        assertEquals(true, tall.t <= 300f && tall.b >= 1500f)
        assertEquals(true, tall.t >= 0f && tall.b <= 1920f)
        // 영상보다 큰 범위는 영상 전체로
        assertEquals(Box(0f, 0f, 1440f, 1000f), evidenceCrop(Box(0f, 0f, 1440f, 1000f), null, 1440, 1000))
    }
}
