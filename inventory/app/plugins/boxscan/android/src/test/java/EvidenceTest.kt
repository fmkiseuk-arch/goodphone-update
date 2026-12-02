package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 번호가 읽힌 순간의 라벨 사진(사장님: 사진과 일련번호를 같이 보내기)에 쓰는 계산. */
class EvidenceTest {
    @Test fun a_number_is_claimed_only_once() {
        val book = EvidenceBook()
        assertTrue(book.claim("1140566")) // 처음 읽힘 → 사진을 만들어요
        assertFalse(book.claim("1140566")) // 다음 프레임에서 또 읽혀도 다시 만들지 않아요
        assertTrue(book.claim("QW3RT5YU8P"))
    }

    @Test fun a_failed_save_can_be_tried_again() {
        val book = EvidenceBook()
        assertTrue(book.claim("1140566"))
        book.release("1140566") // 저장 실패
        assertTrue(book.claim("1140566"))
        book.put("1140566", "/scans/a.jpg")
        book.release("1140566") // 이미 사진이 있으면 그대로 둬요
        assertFalse(book.claim("1140566"))
        assertEquals("/scans/a.jpg", book.pathOf("1140566"))
    }

    @Test fun the_first_photo_of_a_number_is_kept() {
        val book = EvidenceBook()
        assertTrue(book.put("1140566", "/scans/first.jpg"))
        assertFalse(book.put("1140566", "/scans/second.jpg"))
        assertEquals("/scans/first.jpg", book.pathOf("1140566"))
        assertNull(book.pathOf("7654321"))
        assertFalse(book.claim("1140566")) // 사진으로 읽어서 이미 있는 번호는 영상에서 다시 만들지 않아요
    }

    @Test fun a_corrected_number_keeps_the_photo_of_the_label() {
        val book = EvidenceBook()
        book.put("1140566", "/scans/a.jpg")
        book.carry("1140566", "1140568") // [고치기]: 그 라벨 사진은 그대로 그 박스의 사진이에요
        assertEquals("/scans/a.jpg", book.pathOf("1140568"))
        book.carry("0000000", "1111111") // 사진이 없던 번호를 고치면 아무 일도 없어요
        assertNull(book.pathOf("1111111"))
        // 고친 번호에 이미 사진이 있으면 그것을 지켜요
        book.put("2222222", "/scans/b.jpg")
        book.carry("1140566", "2222222")
        assertEquals("/scans/b.jpg", book.pathOf("2222222"))
    }

    @Test fun shades_for_the_saved_picture_are_only_phone_numbers_in_picture_coordinates() {
        val galaxy = "SMA175AA" + "1140566" // 검사 글자를 붙여요
        val raw = galaxy + check43(galaxy)
        val reads = listOf(
            RawRead(raw, "CODE_128", Box(300f, 700f, 900f, 730f)),
            RawRead("8806097835707", "EAN_13", Box(300f, 800f, 700f, 860f)), // 번호가 아닌 바코드는 칠하지 않아요
            RawRead("SQW3RT5YU8P", "CODE_128", Box(100f, 500f, 800f, 520f)),
        )
        // 조각의 왼쪽 위가 (0, 328)이고 절반으로 줄여 저장할 때
        val shades = evidenceShades(reads, originX = 0f, originY = 328f, scale = 0.5f)
        assertEquals(listOf("1140566", "QW3RT5YU8P"), shades.map { it.label })
        assertEquals(listOf(MarkKind.NUMBER, MarkKind.NUMBER), shades.map { it.kind })
        assertEquals(listOf(Box(150f, 186f, 450f, 201f)), shades[0].boxes)
        assertEquals(1f, shades[0].strength, 0f)
        // 한 번호만 칠하기(영상에서 번호 하나씩 사진을 남길 때)
        val one = evidenceShades(reads, 0f, 328f, 0.5f, only = setOf("QW3RT5YU8P"))
        assertEquals(listOf("QW3RT5YU8P"), one.map { it.label })
    }

    @Test fun the_same_number_on_two_barcodes_is_one_shade_with_two_boxes() {
        val line = "SMA175AA1140566".let { it + check43(it) }
        val matrix = "AXE1140566".let { it + check43(it) }
        val reads = listOf(
            RawRead(line, "CODE_128", Box(300f, 700f, 900f, 730f)),
            RawRead(matrix, "DATA_MATRIX", Box(1000f, 650f, 1100f, 750f)),
        )
        val shades = evidenceShades(reads, 0f, 0f, 1f)
        assertEquals(1, shades.size) // 꼬리표("✔ 번호")는 한 번만
        assertEquals(2, shades[0].boxes.size)
    }

    @Test fun picture_file_names_carry_the_number() {
        assertEquals("label-1140566-1700000000123.jpg", evidenceName("1140566", 1_700_000_000_123))
        // 번호에 파일 이름으로 못 쓰는 글자가 있으면 빼요(직접 넣은 번호도 영어·숫자뿐이지만 한 번 더)
        assertEquals("label-AB12-5.jpg", evidenceName("../A B/12", 5))
    }

    /** 시험용: Code 39 mod 43 검사 글자. */
    private fun check43(body: String): Char {
        val table = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%"
        return table[body.sumOf { table.indexOf(it) } % 43]
    }
}
