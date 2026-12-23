package kr.goodphone.boxscan

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

class ScanMathTest {
    @Test fun dedup_keeps_largest_box() {
        val out = dedup(listOf(RawRead("A", "CODE_128", Box(0f, 0f, 10f, 10f)), RawRead("A", "CODE_128", Box(0f, 0f, 20f, 20f))))
        assertEquals(1, out.size); assertEquals(20f, out[0].box.r)
    }

    @Test fun stable_filter_needs_two_frames_and_reports_once() {
        val f = StableFilter(2)
        assertEquals(emptyList<String>(), f.feed(listOf("A")))
        assertEquals(listOf("A"), f.feed(listOf("A")))
        assertEquals(emptyList<String>(), f.feed(listOf("A")))
    }

    @Test fun upright_rotate90_maps_box_into_portrait() {
        // 4000x3000 가로로 저장된 사진, 세워 보려면 시계 방향 90도
        assertEquals(Box(2700f, 100f, 2900f, 400f), upright(Box(100f, 100f, 400f, 300f), 90, 4000, 3000))
    }

    @Test fun upright_rotate270_and_180() {
        assertEquals(Box(100f, 3600f, 300f, 3900f), upright(Box(100f, 100f, 400f, 300f), 270, 4000, 3000))
        assertEquals(Box(3600f, 2700f, 3900f, 2900f), upright(Box(100f, 100f, 400f, 300f), 180, 4000, 3000))
        assertEquals(Box(100f, 100f, 400f, 300f), upright(Box(100f, 100f, 400f, 300f), 0, 4000, 3000))
    }

    @Test fun dedup_keeps_far_apart_duplicates() {
        // 같은 모델 박스 두 개의 모델 코드: 값은 같아도 자리가 멀면 둘 다 남아요.
        val out = dedup(listOf(RawRead("SM-S948N", "CODE_128", Box(0f, 0f, 100f, 20f)), RawRead("SM-S948N", "CODE_128", Box(500f, 0f, 600f, 20f))))
        assertEquals(2, out.size)
    }

    @Test fun stable_filter_reports_again_after_absence() {
        val f = StableFilter(need = 2, forgetAfter = 3)
        f.feed(listOf("M")); assertEquals(listOf("M"), f.feed(listOf("M")))
        repeat(3) { f.feed(emptyList()) }
        assertEquals(emptyList<String>(), f.feed(listOf("M")))
        assertEquals(listOf("M"), f.feed(listOf("M")))
    }

    @Test fun stable_filter_short_gap_does_not_report_again() {
        val f = StableFilter(need = 2, forgetAfter = 3)
        f.feed(listOf("M")); f.feed(listOf("M"))
        f.feed(emptyList())
        f.feed(listOf("M"))
        assertEquals(emptyList<String>(), f.feed(listOf("M")))
    }

    @Test fun rotation_follows_how_the_phone_is_held() {
        assertEquals(0, rotationFor(10))      // 세로
        assertEquals(3, rotationFor(90))      // 오른쪽으로 눕힘 → ROTATION_270
        assertEquals(2, rotationFor(180))
        assertEquals(1, rotationFor(270))     // 왼쪽으로 눕힘 → ROTATION_90
        assertEquals(0, rotationFor(350))
        assertEquals(null, rotationFor(-1))   // 평평하게 놓음(알 수 없음)
    }

    // 러스트 number_of와 같은 경우들(훑기 화면의 "폰 N대" 표시용, 최종 판정은 러스트)
    @Test fun phone_number_from_each_barcode_type() {
        assertEquals(Pair("아이폰", "QW3RT5YU8P"), phoneNumberOf("SQW3RT5YU8P", "CODE_128"))
        assertEquals(Pair("갤럭시", "1234567"), phoneNumberOf("SMA175AA1234567Z", "CODE_128"))
        assertEquals(Pair("갤럭시", "1112899"), phoneNumberOf("CSB7M1112899P", "CODE_128"))
        assertEquals(Pair("갤럭시", "1112279"), phoneNumberOf("CT0WM1112279W", "CODE_128"))
        assertEquals(Pair("갤럭시", "1112899"), phoneNumberOf("AVS1112899E", "DATA_MATRIX"))
    }

    @Test fun other_barcodes_are_not_phone_numbers() {
        assertEquals(null, phoneNumberOf("352593000000016", "CODE_128"))
        assertEquals(null, phoneNumberOf("8806097679431", "EAN_13"))
        assertEquals(null, phoneNumberOf("89049032000000000000000000000017", "CODE_128"))
        assertEquals(null, phoneNumberOf("SM-A175NZAAKOC", "CODE_128"))
        assertEquals(null, phoneNumberOf("89033023520000000000000000000022", "QR_CODE"))
        assertEquals(null, phoneNumberOf("SQW3RT5YU8P", "DATA_MATRIX"))
    }

    @Test fun stable_filter_need_one_reports_first_sighting() {
        val f = StableFilter(need = 1)
        assertEquals(listOf("A"), f.feed(listOf("A")))
        assertEquals(emptyList<String>(), f.feed(listOf("A")))
    }

    // 0.0.6 사장님 화면 "확대 ×1.0": 카메라가 영상을 보내기 전에 건 확대는 카메라가 취소하고 ×1로 되돌려요.
    // 그래서 영상이 오는 동안 원하는 배율과 지금 배율을 비교해서, 다르면 다시 걸어요.
    @Test fun zoom_is_reapplied_when_camera_dropped_it() {
        assertEquals(2f, zoomToApply(current = 1f, min = 1f, max = 8f, wanted = 2f))
        assertEquals(null, zoomToApply(current = 2f, min = 1f, max = 8f, wanted = 2f))
        assertEquals(1.8f, zoomToApply(current = 1f, min = 1f, max = 1.8f, wanted = 2f))
        // 확대를 못 하는 카메라, [1배로]를 누른 경우, 1배보다 넓게 줄인 경우는 그대로 둬요.
        assertEquals(null, zoomToApply(current = 1f, min = 1f, max = 1f, wanted = 2f))
        assertEquals(null, zoomToApply(current = 1f, min = 1f, max = 8f, wanted = 1f))
        assertEquals(null, zoomToApply(current = 0.8f, min = 0.6f, max = 8f, wanted = 0.8f))
    }

    // 폴드(SM-F971N) 검은 라벨 줄 바코드: "SMF971EV" + 7자리 + 끝 1자 (가짜 번호)
    @Test fun fold_label_barcode_gives_seven_digits() {
        assertEquals(Pair("갤럭시", "1234567"), phoneNumberOf("SMF971EV1234567Q", "CODE_128"))
    }

    // 0.0.7 사장님 화면: S948N "CT5PM…%", 폴드 "SMF971EV…-"는 바코드는 읽혔는데 끝 글자가 기호라서 버려졌어요.
    // 갤럭시 끝 글자는 Code 39 mod 43 검사 글자예요: 숫자·영어 또는 - . 빈칸 $ / + % (가짜 번호, 값은 따로 계산).
    @Test fun samsung_check_character_can_be_a_symbol() {
        assertEquals(Pair("갤럭시", "1007999"), phoneNumberOf("CT5PM1007999%", "CODE_128"))
        assertEquals(Pair("갤럭시", "2999900"), phoneNumberOf("SMF971EV2999900-", "CODE_128"))
        assertEquals(Pair("갤럭시", "1003999"), phoneNumberOf("CT0UM1003999 ", "CODE_128"))
        assertEquals(Pair("갤럭시", "1000003"), phoneNumberOf("CT85M1000003.", "CODE_128"))
        assertEquals(Pair("갤럭시", "1000001"), phoneNumberOf("CSB7M1000001$", "CODE_128"))
        assertEquals(Pair("갤럭시", "1000499"), phoneNumberOf("AYH1000499+", "DATA_MATRIX"))
        assertEquals(Pair("갤럭시", "1000029"), phoneNumberOf("AXS1000029/", "DATA_MATRIX"))
    }

    // 검사 글자가 안 맞으면 잘못 읽었거나 다른 바코드예요. 폰으로 세지 않아요.
    @Test fun samsung_wrong_check_character_is_not_a_phone() {
        assertEquals(null, phoneNumberOf("CT5PM1007999A", "CODE_128"))
        assertEquals(null, phoneNumberOf("SMA175AA1234567%", "CODE_128"))
        assertEquals(null, phoneNumberOf("AXS7654321E", "DATA_MATRIX"))
        assertEquals(null, phoneNumberOf("CT0UM1003999", "CODE_128"))
    }

    // 0.0.8 사장님 화면: 아이폰 라벨의 IMEI·EID는 보이는데 가는 일련번호 바코드만 안 읽혀요.
    // 바코드는 보이는데 폰 번호가 1.5초 넘게 안 나오면 "더 가까이" 안내를 띄우고, 번호가 나오거나 라벨이 사라지면 내려요.
    @Test fun closer_hint_after_label_without_number() {
        val h = CloserHint(waitMs = 1500)
        assertEquals(false, h.feed(nowMs = 0, sawBarcode = true, sawNumber = false))
        assertEquals(false, h.feed(nowMs = 1000, sawBarcode = true, sawNumber = false))
        assertEquals(true, h.feed(nowMs = 1600, sawBarcode = true, sawNumber = false))
        assertEquals(false, h.feed(nowMs = 1700, sawBarcode = true, sawNumber = true))
        assertEquals(false, h.feed(nowMs = 2000, sawBarcode = true, sawNumber = false))
    }

    @Test fun closer_hint_survives_short_gaps_but_resets_after_label_is_gone() {
        val h = CloserHint(waitMs = 1500)
        h.feed(nowMs = 0, sawBarcode = true, sawNumber = false)
        // 프레임 몇 장에서 바코드를 놓쳐도(0.3초) 계속 세요
        assertEquals(false, h.feed(nowMs = 300, sawBarcode = false, sawNumber = false))
        assertEquals(true, h.feed(nowMs = 1600, sawBarcode = true, sawNumber = false))
        // 라벨이 1초 넘게 안 보이면 내려요
        assertEquals(false, h.feed(nowMs = 2700, sawBarcode = false, sawNumber = false))
        assertEquals(false, h.feed(nowMs = 2800, sawBarcode = true, sawNumber = false))
    }

    // 0.0.9 사장님 화면: 앱이 실제로 본 영상을 볼 수 없어서, 안 읽힐 때 그 영상을 사진첩에 남겨요.
    // "더 가까이" 안내가 떠 있을 때만, 3초에 한 장, 한 번 찍기에 최대 [max]장.
    @Test fun failed_frame_saving_is_limited() {
        val p = FrameSavePolicy(max = 2, gapMs = 3000)
        assertEquals(false, p.shouldSave(nowMs = 0, closerOn = false))
        assertEquals(true, p.shouldSave(nowMs = 100, closerOn = true))
        assertEquals(false, p.shouldSave(nowMs = 2000, closerOn = true))
        assertEquals(true, p.shouldSave(nowMs = 3200, closerOn = true))
        assertEquals(false, p.shouldSave(nowMs = 9000, closerOn = true))
        assertEquals(2, p.saved)
    }

    // 카메라 영상의 밝기(Y) 줄 끝에는 빈칸이 붙어 있어요(줄 간격 > 폭). 마지막 줄은 빈칸이 없을 수도 있어요.
    @Test fun luma_rows_drop_row_padding() {
        val buf = java.nio.ByteBuffer.wrap(byteArrayOf(1, 2, 3, 0, 0, 4, 5, 6))
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5, 6), packRows(buf, rowStride = 5, width = 3, height = 2))
    }

    // --- 읽는 방향(axis): 같은 라벨의 상품 바코드를 찾을 때 번호 바코드가 읽히는 방향이 기준이에요 ---
    // 사진을 바로 세울 때 방향도 같이 돌아야 해요. 안 돌면 "라벨 오른쪽 위" 칸이 엉뚱한 쪽으로 가요.

    @Test fun axis_follows_upright_rotation() {
        val r = RawRead("A", "CODE_128", Box(100f, 100f, 400f, 140f), axis = Axis(100f, 120f, 400f, 120f))
        // 4000 × 3000 가로 사진을 시계 방향 90도: (x, y) → (3000 − y, x)
        assertEquals(Axis(2880f, 100f, 2880f, 400f), r.moved(uprightPoint(90, 4000, 3000)).axis)
        // 180도: (x, y) → (4000 − x, 3000 − y)
        assertEquals(Axis(3900f, 2880f, 3600f, 2880f), r.moved(uprightPoint(180, 4000, 3000)).axis)
        // 270도: (x, y) → (y, 4000 − x)
        assertEquals(Axis(120f, 3900f, 120f, 3600f), r.moved(uprightPoint(270, 4000, 3000)).axis)
        assertEquals(r.axis, r.moved(uprightPoint(0, 4000, 3000)).axis)
    }

    @Test fun moved_box_matches_upright_for_every_rotation() {
        val r = RawRead("A", "CODE_128", Box(100f, 100f, 400f, 300f))
        assertEquals(Box(2700f, 100f, 2900f, 400f), r.moved(uprightPoint(90, 4000, 3000)).box)
        assertEquals(Box(3600f, 2700f, 3900f, 2900f), r.moved(uprightPoint(180, 4000, 3000)).box)
        assertEquals(Box(100f, 3600f, 300f, 3900f), r.moved(uprightPoint(270, 4000, 3000)).box)
        assertEquals(r.box, r.moved(uprightPoint(0, 4000, 3000)).box)
        assertEquals(null, r.moved(uprightPoint(90, 4000, 3000)).axis) // 방향을 모르면 모르는 채로
    }

    // 찍는 화면의 '곧게 2배' 읽기는 자리를 비스듬히 되돌려요. 그러면 감싸는 사각형이 네모 코드보다 커져서, 거기서 재면 비스듬한 라벨이 정면으로 보이고
    // 옆 박스의 상품 바코드가 제자리에 있는 것처럼 가까워져요.
    @Test fun flatness_of_a_square_code_survives_turning_and_scaling() {
        // 10도 돌아간 바코드(길이 × 높이 픽셀)
        val (c, s) = Math.toRadians(10.0).let { Pair(cos(it).toFloat(), sin(it).toFloat()) }
        fun leaning(raw: String, format: String, long: Float, high: Float): RawRead {
            val (w, h) = Pair(long * c + high * s, long * s + high * c)
            val (x, y) = Pair(long / 2 * c, long / 2 * s)
            return RawRead(raw, format, Box(500 - w / 2, 500 - h / 2, 500 + w / 2, 500 + h / 2), axis = Axis(500 - x, 500 - y, 500 + x, 500 + y))
        }
        // 위아래가 0.8배로 눌린 네모 코드
        val square = leaning(FakeLabel.DM, "DATA_MATRIX", 100f, 80f)
        assertEquals(0.8f, square.flatness()!!, 0.001f)
        val back = unrotatePoint(30f, 2000, 1500)
        val moved = square.moved { x, y -> back(x / 2, y / 2) }
        assertEquals(0.8f, moved.flatness()!!, 0.001f)
        assertEquals(0.8f, moved.moved(uprightPoint(90, 2000, 1500)).flatness()!!, 0.001f)
        // 옆에서 비추면 거꾸로 길쭉해 보여요. 끝없이 믿지는 않아요
        fun tall(h: Float) = RawRead(FakeLabel.DM, "DATA_MATRIX", Box(100f, 100f, 200f, 100f + h), axis = Axis(100f, 100f + h / 2, 200f, 100f + h / 2)).flatness()!!
        assertEquals(listOf(1.3f, 1.6f, 0.3f), listOf(130f, 200f, 20f).map { tall(it) })
        // 줄 바코드의 높이도 그대로예요(번호 바코드의 위 끝을 이것으로 재요)
        val line = leaning("A", "CODE_128", 300f, 30f).moved(back)
        assertEquals(0.1f, line.moved(uprightPoint(90, 2000, 1500)).tallness()!!, 0.001f)
        // 줄 바코드와, 방향을 모르는 네모 코드로는 얼마나 비스듬한지 몰라요
        assertEquals(null, line.flatness())
        assertEquals(null, square.copy(axis = null).moved(back).flatness())
    }

    @Test fun axis_of_corners_runs_from_start_to_end() {
        // 엔진이 주는 네 귀퉁이(바코드 자신의 방향으로): 왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래
        assertEquals(Axis(10f, 15f, 110f, 15f), axisOf(10f, 10f, 110f, 10f, 110f, 20f, 10f, 20f))
        // 거꾸로 붙은 라벨(180도): 바코드의 시작이 그림의 오른쪽이에요
        assertEquals(Axis(110f, 15f, 10f, 15f), axisOf(110f, 20f, 10f, 20f, 10f, 10f, 110f, 10f))
        assertEquals(100f, Axis(10f, 15f, 110f, 15f).length, 0.001f)
    }

    // 사진에서 읽기: 줄여 연 그림의 자리를 원래 크기로, 그리고 EXIF대로 바로 세워요. 방향도 똑같이.
    @Test fun photo_reads_are_scaled_and_turned_with_their_direction() {
        val r = RawRead("A", "CODE_128", Box(50f, 50f, 200f, 70f), axis = Axis(50f, 60f, 200f, 60f))
        val big = photoUnscaled(listOf(r), 0.5f).single()
        assertEquals(Box(100f, 100f, 400f, 140f), big.box)
        assertEquals(Axis(100f, 120f, 400f, 120f), big.axis)
        val turned = photoUpright(listOf(big), 90, 4000, 3000).single()
        assertEquals(Axis(2880f, 100f, 2880f, 400f), turned.axis)
        assertEquals(Box(2860f, 100f, 2900f, 400f), turned.box)
    }
}
