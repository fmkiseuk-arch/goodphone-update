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

    // 저장하는 사진에는 바코드마다 얇은 초록 테두리만 두르고, 번호는 사진 아래 띠에 적어요.
    // (화면에서처럼 바코드 옆에 꼬리표를 붙이면 라벨에 인쇄된 색상·용량·일련번호 글씨를 가려요. 실제 라벨에 그려 보고 바꿨어요.)
    @Test fun notes_for_the_saved_picture_are_only_phone_numbers_in_picture_coordinates() {
        val galaxy = "SMA175AA" + "1140566"
        val raw = galaxy + check43(galaxy)
        val reads = listOf(
            RawRead(raw, "CODE_128", Box(300f, 700f, 900f, 730f)),
            RawRead("8806097835707", "EAN_13", Box(300f, 800f, 700f, 860f)), // 번호가 아닌 바코드는 표시하지 않아요
            RawRead("SQW3RT5YU8P", "CODE_128", Box(100f, 500f, 800f, 520f)),
        )
        // 조각의 왼쪽 위가 (0, 328)이고 절반으로 줄여 저장할 때
        val notes = evidenceNotes(reads, originX = 0f, originY = 328f, scale = 0.5f)
        // 번호표는 위에서 아래로(같은 높이면 왼쪽부터) 매겨요: 아이폰 바코드(y 500)가 갤럭시(y 700)보다 위예요
        assertEquals(listOf("QW3RT5YU8P", "1140566"), notes.map { it.number })
        assertEquals(listOf("아이폰", "갤럭시"), notes.map { it.brand })
        assertEquals(listOf(1, 2), notes.map { it.index })
        assertEquals(listOf(Box(150f, 186f, 450f, 201f)), notes[1].boxes)
        // 한 번호만(영상에서 번호 하나씩 사진을 남길 때): 번호표가 필요 없어요(0)
        val one = evidenceNotes(reads, 0f, 328f, 0.5f, only = setOf("QW3RT5YU8P"))
        assertEquals(listOf("QW3RT5YU8P"), one.map { it.number })
        assertEquals(0, one[0].index)
    }

    @Test fun the_same_number_on_two_barcodes_is_one_note_with_two_boxes() {
        val line = "SMA175AA1140566".let { it + check43(it) }
        val matrix = "AXE1140566".let { it + check43(it) }
        val reads = listOf(
            RawRead(line, "CODE_128", Box(300f, 700f, 900f, 730f)),
            RawRead(matrix, "DATA_MATRIX", Box(1000f, 650f, 1100f, 750f)),
        )
        val notes = evidenceNotes(reads, 0f, 0f, 1f)
        assertEquals(1, notes.size)
        assertEquals(2, notes[0].boxes.size)
        assertEquals(0, notes[0].index)
    }

    @Test fun the_strip_under_the_picture_names_every_number() {
        fun note(index: Int, brand: String, number: String) = EvidenceNote(index, brand, number, emptyList())
        assertEquals(listOf("✔ 갤럭시 1140566"), footerTexts(listOf(note(0, "갤럭시", "1140566")), null))
        assertEquals(
            listOf("1. 아이폰 QW3RT5YU8P", "2. 갤럭시 1140566"),
            footerTexts(listOf(note(1, "아이폰", "QW3RT5YU8P"), note(2, "갤럭시", "1140566")), null),
        )
        // 직접 넣은 번호: 읽힌 바코드가 없으니 그 말만 적어요
        assertEquals(listOf("직접 넣음 · 갤럭시 1234567"), footerTexts(emptyList(), "직접 넣음 · 갤럭시 1234567"))
        assertEquals(emptyList<String>(), footerTexts(emptyList(), null))
    }

    @Test fun strip_items_flow_into_rows_that_fit_the_width() {
        // 폭 100에 30짜리 넷, 사이 10: 한 줄에 셋(30+10+30+10+30 = 110 > 100이라 둘) …
        assertEquals(listOf(listOf(0, 1), listOf(2, 3)), flowRows(listOf(30f, 30f, 30f, 30f), maxWidth = 100f, gap = 10f))
        assertEquals(listOf(listOf(0, 1, 2)), flowRows(listOf(30f, 30f, 20f), 100f, 10f))
        // 폭보다 긴 것도 혼자 한 줄을 차지해요(빠지지 않아요)
        assertEquals(listOf(listOf(0), listOf(1)), flowRows(listOf(150f, 20f), 100f, 10f))
        assertEquals(emptyList<List<Int>>(), flowRows(emptyList(), 100f, 10f))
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
