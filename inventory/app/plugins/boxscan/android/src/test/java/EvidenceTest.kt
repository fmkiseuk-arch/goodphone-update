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

    // 사진은 번호가 처음 읽힌 순간에 남겨요. 그때 라벨이 화면에 막 들어오는 중이었다면(가이드 네모 밖) 라벨이 잘렸을 수 있어요.
    // 그래서 나중에 네모 안에서 다시 읽히면 딱 한 번 더 좋은 사진으로 바꿔요(검토에서 찾음).
    @Test fun a_picture_taken_outside_the_guide_is_upgraded_once_inside_it() {
        val book = EvidenceBook()
        assertTrue(book.claim("1140566", inGuide = false)) // 네모 밖에서 처음 읽힘
        assertFalse(book.claim("1140566", inGuide = false)) // 밖에서 또 읽혀도 다시 만들지 않아요
        assertTrue(book.put("1140566", "/scans/far.jpg", inGuide = false))
        assertTrue(book.claim("1140566", inGuide = true)) // 네모 안에서 읽힘 → 한 번 더
        assertFalse(book.claim("1140566", inGuide = true)) // 만드는 중에는 또 만들지 않아요
        assertTrue(book.put("1140566", "/scans/near.jpg", inGuide = true))
        assertEquals("/scans/near.jpg", book.pathOf("1140566"))
        assertFalse(book.claim("1140566", inGuide = true)) // 좋은 사진이 있으면 끝
        assertFalse(book.claim("1140566", inGuide = false))
    }

    @Test fun a_failed_upgrade_keeps_the_first_picture_and_can_be_tried_again() {
        val book = EvidenceBook()
        book.claim("1140566", inGuide = false)
        book.put("1140566", "/scans/far.jpg", inGuide = false)
        assertTrue(book.claim("1140566", inGuide = true))
        book.release("1140566") // 좋은 사진 저장 실패
        assertEquals("/scans/far.jpg", book.pathOf("1140566")) // 처음 사진은 그대로
        assertTrue(book.claim("1140566", inGuide = true)) // 다음에 다시
        assertFalse(book.claim("1140566", inGuide = false))
    }

    @Test fun a_picture_taken_inside_the_guide_is_never_replaced_by_a_worse_one() {
        val book = EvidenceBook()
        assertTrue(book.claim("1140566", inGuide = true))
        assertTrue(book.put("1140566", "/scans/near.jpg", inGuide = true))
        assertFalse(book.put("1140566", "/scans/far.jpg", inGuide = false))
        assertFalse(book.put("1140566", "/scans/other.jpg", inGuide = true))
        assertEquals("/scans/near.jpg", book.pathOf("1140566"))
        // 사진(사진으로 읽기·직접 넣기)으로 붙인 것은 '네모 밖' 사진처럼 다뤄요: 네모 안에서 읽히면 라벨 사진으로 바꿔요
        book.put("7654321", "/scans/marked-photo.jpg")
        assertTrue(book.claim("7654321", inGuide = true))
    }

    // 같은 번호를 또 직접 넣는 것은 앞의 것을 지우거나 고친 뒤예요. 앞서 직접 넣은 화면은 다른 박스의 것일 수 있어서 새 화면으로 바꿔요.
    // 바코드로 읽힌 사진은 그 번호의 박스라 직접 넣은 화면으로 바꾸지 않아요.
    @Test fun a_hand_typed_picture_replaces_only_an_earlier_hand_typed_one() {
        val book = EvidenceBook()
        assertTrue(book.put("1140566", "/scans/typed.jpg", manual = true))
        assertFalse(book.put("1140566", "/scans/far.jpg"))
        assertTrue(book.put("1140566", "/scans/typed-again.jpg", manual = true))
        assertEquals("/scans/typed-again.jpg", book.pathOf("1140566"))
        assertTrue(book.claim("1140566", inGuide = true))
        assertTrue(book.put("1140566", "/scans/near.jpg", inGuide = true)) // 네모 안에서 읽히면 그 사진으로
        assertFalse(book.put("1140566", "/scans/typed-late.jpg", manual = true))
        assertEquals("/scans/near.jpg", book.pathOf("1140566"))
        book.put("7654321", "/scans/far.jpg") // 네모 밖에서 읽힌 사진도 그 번호의 박스예요
        assertFalse(book.put("7654321", "/scans/typed.jpg", manual = true))
        assertEquals("/scans/far.jpg", book.pathOf("7654321"))
    }

    @Test fun inside_the_guide_means_fully_inside_the_widened_guide() {
        val guide = Box(72f, 400f, 1368f, 1120f)
        assertTrue(insideGuide(Box(300f, 700f, 900f, 730f), guide, 1440, 1920))
        assertTrue(insideGuide(Box(10f, 340f, 900f, 370f), guide, 1440, 1920)) // 10% 넓힌 범위 안
        assertFalse(insideGuide(Box(200f, 1180f, 900f, 1210f), guide, 1440, 1920)) // 걸쳐 있음
        assertFalse(insideGuide(Box(200f, 1500f, 900f, 1530f), guide, 1440, 1920))
        assertFalse(insideGuide(Box(300f, 700f, 900f, 730f), null, 1440, 1920))
    }

    // 그 번호가 다른 폰의 것이 됐는데 붙일 사진이 없으면, 앞서 직접 넣은 화면(다른 박스)은 빼고 바코드로 읽힌 사진(그 번호의 박스)은 둬요.
    @Test fun only_a_hand_typed_picture_is_dropped() {
        val book = EvidenceBook()
        assertFalse(book.dropManual("1140566"))
        book.put("1140566", "/scans/typed.jpg", manual = true)
        assertTrue(book.dropManual("1140566"))
        assertNull(book.pathOf("1140566"))
        assertFalse(book.dropManual("1140566"))
        assertTrue(book.claim("1140566")) // 이제 바코드로 읽히면 그 사진을 붙여요
        assertTrue(book.put("1140566", "/scans/a.jpg"))
        assertFalse(book.dropManual("1140566"))
        assertEquals("/scans/a.jpg", book.pathOf("1140566"))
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
        // 번호가 여럿이면 글자(A, B, C …)로 구분해요. 보내는 글의 목록이 "1. 2. 3."이라, 사진에도 숫자를 쓰면
        // 같은 "1"이 서로 다른 폰을 가리키게 돼요(검토에서 찾음).
        assertEquals(
            listOf("A. 아이폰 QW3RT5YU8P", "B. 갤럭시 1140566"),
            footerTexts(listOf(note(1, "아이폰", "QW3RT5YU8P"), note(2, "갤럭시", "1140566")), null),
        )
        // 직접 넣은 번호: 읽힌 바코드가 없으니 그 말만 적어요
        assertEquals(listOf("직접 넣음 · 갤럭시 1234567"), footerTexts(emptyList(), "직접 넣음 · 갤럭시 1234567"))
        assertEquals(emptyList<String>(), footerTexts(emptyList(), null))
    }

    @Test fun badges_are_letters_and_run_past_z() {
        assertEquals("", badgeLabel(0)) // 번호가 하나뿐이면 번호표가 없어요
        assertEquals("A", badgeLabel(1))
        assertEquals("Z", badgeLabel(26))
        assertEquals("AA", badgeLabel(27))
        assertEquals("AB", badgeLabel(28))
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
