package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Test

/** 사진 파일에서 읽기(카톡으로 받은 사진을 공유하거나 사진첩에서 고르기) 화면의 글자 규칙. 번호는 모두 가짜예요. */
class ImportMathTest {
    private val iphone = Phone("아이폰", "QW3RT5YU8P", "사진", raw = "SQW3RT5YU8P")
    private val galaxy = Phone("갤럭시", "1234567", "사진", raw = "SMA175AA1234567Z")

    @Test fun photo_line_says_how_many_phones_were_found() {
        assertEquals("사진 1 · 2대 찾았어요", photoLine(1, PhotoOutcome(added = listOf(iphone, galaxy), already = 0, barcodes = 7)))
        assertEquals("사진 2 · 1대 찾았어요 (이미 있는 번호 1대는 빼고)", photoLine(2, PhotoOutcome(added = listOf(galaxy), already = 1, barcodes = 4)))
    }

    // 0.0.7~0.0.9: 이미 목록에 있는 번호만 읽혀도 "못 찾았어요"라고 해서, 읽은 건지 못 읽은 건지 알 수 없었어요.
    @Test fun photo_line_tells_already_listed_apart_from_not_read() {
        assertEquals("사진 3 · 새 번호는 없어요 (이미 목록에 있는 1대)", photoLine(3, PhotoOutcome(added = emptyList(), already = 1, barcodes = 3)))
        assertEquals("사진 4 · 번호를 못 찾았어요 (다른 바코드 2개는 읽었어요)", photoLine(4, PhotoOutcome(added = emptyList(), already = 0, barcodes = 2)))
        assertEquals("사진 5 · 바코드를 하나도 못 읽었어요", photoLine(5, PhotoOutcome(added = emptyList(), already = 0, barcodes = 0)))
        assertEquals("사진 6 · 사진을 열지 못했어요", photoLine(6, PhotoOutcome(added = emptyList(), already = 0, barcodes = 0, failed = true)))
    }

    @Test fun summary_counts_photos_phones_and_unread_photos() {
        val outcomes = listOf(
            PhotoOutcome(listOf(iphone, galaxy), 0, 7),
            PhotoOutcome(emptyList(), 1, 3),
            PhotoOutcome(emptyList(), 0, 0),
        )
        assertEquals("사진 3장 · 2대 · 아이폰 1 · 갤럭시 1 · 못 읽은 사진 1장", importSummary(outcomes, waiting = 0))
        assertEquals("사진 3장 · 2대 · 아이폰 1 · 갤럭시 1 · 못 읽은 사진 1장 · 2장 읽는 중…", importSummary(outcomes, waiting = 2))
        assertEquals("사진을 골라 주세요", importSummary(emptyList(), waiting = 0))
        assertEquals("1장 읽는 중…", importSummary(emptyList(), waiting = 1))
    }

    // 폰클이나 엑셀에 붙여 넣기 좋게: 한 줄에 한 대, 종류와 번호 사이는 탭
    @Test fun clipboard_text_is_one_phone_per_line() {
        assertEquals("아이폰\tQW3RT5YU8P\n갤럭시\t1234567", clipboardText(listOf(iphone, galaxy)))
        assertEquals("", clipboardText(emptyList()))
    }

    // 공유로 받은 사진은 이름이 없을 수 있어요. 내용 앞부분으로 종류를 알아내 확장자를 붙여요(보고서로 보낼 때 사진으로 열리게).
    @Test fun image_extension_is_sniffed_from_the_first_bytes() {
        assertEquals("jpg", imageExtension(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte())))
        assertEquals("png", imageExtension(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)))
        assertEquals("webp", imageExtension("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ".toByteArray(Charsets.ISO_8859_1)))
        assertEquals("heic", imageExtension("\u0000\u0000\u0000\u0018ftypheic".toByteArray(Charsets.ISO_8859_1)))
        assertEquals("img", imageExtension(byteArrayOf(1, 2, 3)))
        assertEquals("img", imageExtension(byteArrayOf()))
    }

    // 찍는 화면의 [사진으로 읽기]도 같은 말을 써요(사진 번호 없이).
    @Test fun outcome_text_is_shared_with_the_scanning_screen() {
        assertEquals("새 번호는 없어요 (이미 목록에 있는 2대)", outcomeText(PhotoOutcome(emptyList(), 2, 5)))
        assertEquals("1대 찾았어요", outcomeText(PhotoOutcome(listOf(galaxy), 0, 3)))
    }
}
