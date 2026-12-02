package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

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
        assertEquals(Pair("갤럭시", "1234567"), phoneNumberOf("SMA175AA12345673", "CODE_128"))
        assertEquals(Pair("갤럭시", "1112223"), phoneNumberOf("CSB7M1112223P", "CODE_128"))
        assertEquals(Pair("갤럭시", "4445556"), phoneNumberOf("CT0WM4445556W", "CODE_128"))
        assertEquals(Pair("갤럭시", "1112223"), phoneNumberOf("AVS1112223E", "DATA_MATRIX"))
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
}
