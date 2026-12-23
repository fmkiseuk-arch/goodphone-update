package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 표 모으기: 영상(1표)·사진(2표)마다 같은 라벨 칸의 답을 모아서, 충분히 모이면 폰의 상품 바코드를 정해요.
 * 한 번 정한 것도 다른 답이 쌓이면 풀어요. 번호·바코드 값은 모두 가짜예요.
 */
class ModelKeysTest {
    private val iphone = iphoneLabel() // QW3RT5YU8P ↔ 0195951419190
    private val other = iphoneLabel(upc = FakeLabel.UPC_B) // 같은 번호인데 칸에 다른 상품 바코드

    /** 아이폰 라벨 둘이 번호 바코드 길이의 4분의 1만 떨어져, 한 상품 바코드가 두 번호의 칸에 걸친 영상(둘 다 의심). */
    private fun doubtFrame(): List<RawRead> {
        val upper = labelBar(FakeLabel.IPHONE_A, "CODE_128", 500f, 600f)
        val lower = labelBar(FakeLabel.IPHONE_B, "CODE_128", 500f, 675f)
        return listOf(upper, lower, labelPlaced(FakeLabel.UPC_A, "UPC_A", upper, 1.89f, -0.21f, 0.91f))
    }

    @Test fun two_frames_decide_one_does_not() {
        val t = KeyTracker()
        assertNull(t.keys("QW3RT5YU8P"))
        t.see(iphone, FRAME_WEIGHT)
        assertEquals(Keys("아이폰", null, null, false), t.keys("QW3RT5YU8P"))
        t.see(iphone, FRAME_WEIGHT)
        assertEquals(Keys("아이폰", null, "0195951419190", false), t.keys("QW3RT5YU8P"))
    }

    @Test fun one_photo_decides() {
        val t = KeyTracker()
        t.see(iphone, PHOTO_WEIGHT)
        assertEquals(Keys("아이폰", null, "0195951419190", false), t.keys("QW3RT5YU8P"))
    }

    @Test fun three_to_one_decides_two_to_one_does_not() {
        val t = KeyTracker()
        repeat(2) { t.see(iphone, FRAME_WEIGHT) }
        t.see(other, FRAME_WEIGHT)
        assertNull(t.keys("QW3RT5YU8P")!!.gtin) // 2 : 1
        t.see(iphone, FRAME_WEIGHT)
        assertEquals("0195951419190", t.keys("QW3RT5YU8P")!!.gtin) // 3 : 1
        t.see(other, FRAME_WEIGHT)
        assertNull(t.keys("QW3RT5YU8P")!!.gtin) // 3 : 2 → 풀려요
    }

    @Test fun doubts_block_and_can_revoke() {
        val t = KeyTracker()
        repeat(2) { t.see(iphone, FRAME_WEIGHT) }
        assertEquals("0195951419190", t.keys("QW3RT5YU8P")!!.gtin)
        t.see(doubtFrame(), FRAME_WEIGHT)
        assertEquals(Keys("아이폰", null, null, false), t.keys("QW3RT5YU8P")) // 2 < 3 × 1: 풀림, 의심 1 < 2라 의심 표시는 아니에요
        repeat(4) { t.see(iphone, FRAME_WEIGHT) }
        assertEquals("0195951419190", t.keys("QW3RT5YU8P")!!.gtin) // 6 ≥ 3 × 1
    }

    @Test fun code_comes_from_any_line_barcode_of_that_number() {
        val t = KeyTracker()
        t.see(listOf(labelBar(FakeLabel.DM, "DATA_MATRIX", 900f, 600f, len = 80f)), FRAME_WEIGHT)
        assertEquals(Keys("갤럭시", null, null, false, "RFC"), t.keys("1112223")) // 데이터매트릭스에는 모델 코드가 없어요(앞 3자만 있어요)
        t.see(galaxyLabel(), FRAME_WEIGHT)
        assertEquals("SMA175AA", t.keys("1112223")!!.code)
        // 완성본: 처음 본 코드를 끝까지 지키지 않고 표로 정해요. 한 번 다르게 읽히면(1 대 1) 정하지 않고, 3배가 되면 다시 정해요
        t.see(listOf(labelBar(FakeLabel.galaxy("SMS942EV1112223"), "CODE_128", 500f, 600f)), FRAME_WEIGHT)
        assertNull(t.keys("1112223")!!.code)
        repeat(2) { t.see(galaxyLabel(), FRAME_WEIGHT) }
        assertEquals("SMA175AA", t.keys("1112223")!!.code)
    }

    @Test fun see_reports_only_numbers_whose_keys_changed() {
        val t = KeyTracker()
        assertEquals(emptySet<String>(), t.see(listOf(labelBar(FakeLabel.IPHONE_A, "CODE_128", 500f, 600f)), FRAME_WEIGHT)) // 번호만: 열쇠 없음
        assertEquals(emptySet<String>(), t.see(iphone, FRAME_WEIGHT)) // 1표: 아직 그대로
        assertEquals(setOf("QW3RT5YU8P"), t.see(iphone, FRAME_WEIGHT)) // 정해짐
        assertEquals(emptySet<String>(), t.see(iphone, FRAME_WEIGHT)) // 표만 늘어요
        assertEquals(setOf("1112223"), t.see(galaxyLabel(), FRAME_WEIGHT)) // 모델 코드는 바로
        assertEquals(setOf("1112223"), t.see(galaxyLabel(), FRAME_WEIGHT)) // 상품 바코드는 2표에
        // 3표로 정한 것에 사진 한 장(2표)의 의심: 풀려요. 옆 번호는 처음부터 의심.
        assertEquals(setOf("QW3RT5YU8P", "ZX9CV2BN4M"), t.see(doubtFrame(), PHOTO_WEIGHT))
        assertEquals(Keys("아이폰", null, null, true), t.keys("ZX9CV2BN4M"))
    }

    @Test fun keys_for_edited_phone_use_original_number_and_brand() {
        val t = KeyTracker()
        t.see(galaxyLabel(), PHOTO_WEIGHT)
        val keys = Keys("갤럭시", "SMA175AA", FakeLabel.EAN_A, false)
        assertEquals(keys, t.keys("1112223"))
        assertEquals(keys, t.keysFor(Phone("갤럭시", "1112223", "자동")))
        // 갤럭시 번호를 고친 것은 다른 박스예요(번호에 검사 글자가 있어서 잘못 읽힐 일이 거의 없어요, 0.0.14 설계 점검 2.10)
        assertNull(t.keysFor(Phone("갤럭시", "1112229", "고침", original = "1112223")))
        assertNull(t.keysFor(Phone("아이폰", "QW3RT5YU8X", "고침", original = "1112223"))) // 브랜드가 바뀌면 그 라벨이 아니에요
        assertNull(t.keysFor(Phone("갤럭시", "5555555", "직접"))) // 본 적 없는 번호
    }

    @Test fun number_changed_to_another_box_uses_that_boxs_keys() {
        val t = KeyTracker()
        t.see(galaxyLabel(), PHOTO_WEIGHT) // 1112223 ↔ SMA175AA · EAN_A
        // 갤럭시는 두 글자만 달라도 다른 박스로 바꾼 것: 읽힌 라벨의 모델을 쓰지 않아요(0.0.14 설계 점검 2.10)
        assertNull(t.keysFor(Phone("갤럭시", "1112299", "고침", original = "1112223")))
        assertNull(t.keysFor(Phone("갤럭시", "1112999", "고침", original = "1112223"))) // 세 글자
        assertNull(t.keysFor(Phone("갤럭시", "1119999", "고침", original = "1112223")))
        assertNull(t.keysFor(Phone("갤럭시", "11122230", "고침", original = "1112223"))) // 길이가 달라요
        // 바꾼 번호의 라벨을 이 화면에서 봤으면 그 라벨의 모델
        t.see(galaxyLabel(line = FakeLabel.A17B, product = FakeLabel.EAN_B), PHOTO_WEIGHT) // 7778889
        assertEquals(Keys("갤럭시", "SMA175AA", FakeLabel.EAN_B, false), t.keysFor(Phone("갤럭시", "7778889", "고침", original = "1112223")))
    }

    @Test fun doubt_flag_only_when_doubts_dominate() {
        val t = KeyTracker()
        t.see(doubtFrame(), FRAME_WEIGHT)
        assertEquals(Keys("아이폰", null, null, true), t.keys("QW3RT5YU8P")) // 의심 1, 표 0
        t.see(iphone, FRAME_WEIGHT)
        assertEquals(Keys("아이폰", null, null, true), t.keys("QW3RT5YU8P")) // 의심 1 ≥ 표 1
        t.see(iphone, FRAME_WEIGHT)
        assertEquals(Keys("아이폰", null, null, false), t.keys("QW3RT5YU8P")) // 의심 1 < 표 2, 그래도 2 < 3 × 1이라 아직 안 정해요
    }

    @Test fun misread_fix_only_for_iphone() {
        // 아이폰: 길이가 같고 두 글자까지 다르면 잘못 읽힌 것을 고친 것
        assertTrue(misreadFix("QW3RT5YU8P", "QW3RT5YU8X", "아이폰"))
        assertFalse(misreadFix("QW3RT5YU8P", "QZZRT5YU8X", "아이폰"))
        // 갤럭시: 늘 다른 박스(고친 번호의 것만)
        assertFalse(misreadFix("1112223", "1112229", "갤럭시"))
    }

    // ---- 완성본(0.1.0-6): 모델 코드도 표로 정해요, 네모 코드 앞 3자 ----

    private fun line(body: String) = labelBar(FakeLabel.galaxy(body), "CODE_128", 500f, 600f)
    private fun square(body: String) = labelBar(FakeLabel.galaxy(body), "DATA_MATRIX", 800f, 620f, len = 40f)

    @Test fun code_is_voted_not_first_seen() {
        val t = KeyTracker()
        // 번호 7자리가 같은 다른 상품(아주 드물어요): 먼저 본 것을 지키지 않고 3배 넘게 본 값만 정해요
        assertEquals(setOf("1234567"), t.see(listOf(line("SMF776AW1234567")), FRAME_WEIGHT))
        assertEquals("SMF776AW", t.keys("1234567")!!.code) // 한 번만 봤어도 다른 값이 없으면 그 값
        assertEquals(setOf("1234567"), t.see(listOf(line("CTKSM1234567")), FRAME_WEIGHT))
        assertNull(t.keys("1234567")!!.code) // 1 대 1
        assertEquals(emptySet<String>(), t.see(listOf(line("CTKSM1234567")), FRAME_WEIGHT))
        assertNull(t.keys("1234567")!!.code) // 2 대 1
        assertEquals(setOf("1234567"), t.see(listOf(line("CTKSM1234567")), FRAME_WEIGHT))
        assertEquals("CTKSM", t.keys("1234567")!!.code) // 3 대 1
    }

    @Test fun short_code_is_the_code_key() {
        val t = KeyTracker()
        t.see(listOf(line("CTKSM1234567")), FRAME_WEIGHT)
        assertEquals(Keys("갤럭시", "CTKSM", null, false), t.keys("1234567"))
    }

    @Test fun matrix_prefix_is_voted() {
        val t = KeyTracker()
        assertEquals(setOf("1234567"), t.see(listOf(square("AYE1234567")), FRAME_WEIGHT))
        assertEquals(Keys("갤럭시", null, null, false, "AYE"), t.keys("1234567"))
        assertEquals(emptySet<String>(), t.see(listOf(square("AYE1234567")), FRAME_WEIGHT)) // 그대로면 바뀐 것이 없어요
        t.see(listOf(square("AXD1234567")), FRAME_WEIGHT)
        assertNull(t.keys("1234567")!!.matrix) // 2 대 1은 3배가 안 돼요
        repeat(4) { t.see(listOf(square("AYE1234567")), FRAME_WEIGHT) }
        assertEquals("AYE", t.keys("1234567")!!.matrix) // 6 대 1
        // 줄 바코드와 네모 코드가 같이 보이면 둘 다
        t.see(listOf(line("CTKSM1234567"), square("AYE1234567")), FRAME_WEIGHT)
        assertEquals(Keys("갤럭시", "CTKSM", null, false, "AYE"), t.keys("1234567"))
    }
}
