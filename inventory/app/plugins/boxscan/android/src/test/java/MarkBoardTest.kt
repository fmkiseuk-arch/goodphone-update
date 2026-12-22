package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * 읽힌 바코드 자리에 칠하는 음영(사장님 제안): 여러 박스를 비출 때 어느 것이 읽혔는지 화면에서 바로 보이게.
 * 프레임마다 읽혔다 안 읽혔다 해도 깜빡이지 않게 잠깐 기억하고, 서서히 옅어져요. 번호는 모두 가짜예요.
 */
class MarkBoardTest {
    private val a = Box(100f, 100f, 400f, 130f)
    private val b = Box(100f, 300f, 400f, 330f)

    @Test fun a_read_number_stays_shaded_for_a_moment_then_fades_out() {
        val board = MarkBoard(keepMs = 1200)
        board.frame(0, listOf(Seen("SMA175AA1234567Z", a, MarkKind.NUMBER, "1234567")))
        assertEquals(1f, board.visible(0).single().strength, 0.01f)
        // 다음 프레임들에서 안 읽혀도 남아 있고, 시간이 갈수록 옅어져요
        board.frame(300, emptyList())
        assertEquals(1, board.visible(300).size)
        assertEquals(true, board.visible(900).single().strength < board.visible(300).single().strength)
        assertEquals(0, board.visible(1300).size)
    }

    @Test fun seeing_it_again_moves_the_shade_and_makes_it_strong_again() {
        val board = MarkBoard(keepMs = 1200)
        board.frame(0, listOf(Seen("SQW3RT5YU8P", a, MarkKind.NUMBER, "QW3RT5YU8P")))
        board.frame(1000, listOf(Seen("SQW3RT5YU8P", b, MarkKind.NUMBER, "QW3RT5YU8P")))
        val m = board.visible(1000).single()
        assertEquals(listOf(b), m.boxes) // 옛 자리에 자국이 남지 않아요
        assertEquals(1f, m.strength, 0.01f)
    }

    // 갤럭시 라벨은 같은 줄 바코드가 두 줄이에요. 둘 다 칠해요.
    @Test fun both_rows_of_a_galaxy_label_are_shaded() {
        val board = MarkBoard()
        val raw = "SMA175AA1234567Z"
        board.frame(0, listOf(Seen(raw, a, MarkKind.NUMBER, "1234567"), Seen(raw, b, MarkKind.NUMBER, "1234567")))
        assertEquals(listOf(a, b), board.visible(0).single().boxes)
    }

    // 번호가 아닌 바코드(IMEI 등)는 테두리만 잠깐: 오래 남기지 않아요.
    @Test fun other_barcodes_disappear_quickly() {
        val board = MarkBoard(keepMs = 1200, otherKeepMs = 400)
        board.frame(0, listOf(Seen("352593000000016", a, MarkKind.OTHER, "")))
        assertEquals(1, board.visible(300).size)
        assertEquals(0, board.visible(500).size)
    }

    @Test fun several_boxes_in_view_are_all_shaded() {
        val board = MarkBoard()
        board.frame(0, listOf(Seen("SMA175AA1234567Z", a, MarkKind.NUMBER, "1234567"), Seen("CT85M7654321I", b, MarkKind.NUMBER, "7654321")))
        assertEquals(listOf("1234567", "7654321"), board.visible(100).map { it.label })
    }

    // 음영이 너무 납작하면(줄 바코드는 세로로 얇아요) 안 보여요. 가운데를 지키며 최소 높이로 키워요.
    @Test fun thin_boxes_are_grown_to_a_visible_height() {
        val g = grown(Box(100f, 200f, 400f, 206f), minHeight = 40f, pad = 6f)
        assertEquals(Box(94f, 183f, 406f, 223f), g)
        // 이미 충분히 크면 여백만 더해요
        assertEquals(Box(94f, 94f, 406f, 206f), grown(Box(100f, 100f, 400f, 200f), minHeight = 40f, pad = 6f))
    }

    // ── 완성본: 번호 표시는 이름이 다 나왔을 때만 초록 ✔ ──

    @Test fun number_mark_follows_the_naming_state() {
        // 그 전에는 파랑 "읽는 중", 더 가까이 대야 하면 노랑 "가까이"
        assertEquals(MarkKind.REMOVED, numberMark(removed = true, textReady = true, named = true, cut = true, closer = true))
        assertEquals(MarkKind.NUMBER, numberMark(removed = false, textReady = true, named = true, cut = true, closer = true))
        assertEquals(MarkKind.CLOSER, numberMark(removed = false, textReady = true, named = false, cut = false, closer = true))
        assertEquals(MarkKind.PENDING, numberMark(removed = false, textReady = true, named = false, cut = false, closer = false))
        // 라벨 글씨 칸이 화면 밖으로 잘렸으면 "가까이"가 아니라 "라벨 잘림"이에요(더 가까이 대면 더 잘려요)
        assertEquals(MarkKind.CUT, numberMark(removed = false, textReady = true, named = false, cut = true, closer = true))
        assertEquals(MarkKind.CUT, numberMark(removed = false, textReady = true, named = false, cut = true, closer = false))
        // 글씨 읽기를 못 쓰면 기다려도 소용없어서 모두 초록이에요(0.1.0 그대로)
        assertEquals(MarkKind.NUMBER, numberMark(removed = false, textReady = false, named = false, cut = true, closer = true))
    }

    @Test fun a_number_not_in_the_list_yet_is_never_green_without_text_reading() {
        // 최종 점검 APPSCAN-2: 글씨 읽기를 못 쓸 때도 목록에 들어간 박스만 초록이에요. 아직이면 들어갈 때까지 "읽는 중"이에요
        assertEquals(MarkKind.PENDING, numberMark(removed = false, textReady = false, named = false, cut = true, closer = true, listed = false))
        assertEquals(MarkKind.NUMBER, numberMark(removed = false, textReady = false, named = false, cut = true, closer = true, listed = true))
        assertEquals(MarkKind.REMOVED, numberMark(removed = true, textReady = false, named = false, cut = false, closer = false, listed = false))
        // 글씨를 읽을 수 있으면 목록에 있든 없든 전과 같아요
        assertEquals(MarkKind.CUT, numberMark(removed = false, textReady = true, named = false, cut = true, closer = true, listed = false))
        assertEquals(MarkKind.CLOSER, numberMark(removed = false, textReady = true, named = false, cut = false, closer = true, listed = false))
        assertEquals(MarkKind.PENDING, numberMark(removed = false, textReady = true, named = false, cut = false, closer = false, listed = false))
    }

    @Test fun mark_tags_say_what_to_do() {
        assertEquals("✔ 1234567", markTag(MarkKind.NUMBER, "1234567"))
        assertEquals("읽는 중 1234567", markTag(MarkKind.PENDING, "1234567"))
        assertEquals("가까이 1234567", markTag(MarkKind.CLOSER, "1234567"))
        assertEquals("라벨 잘림 1234567", markTag(MarkKind.CUT, "1234567"))
        assertEquals("지운 번호 1234567", markTag(MarkKind.REMOVED, "1234567"))
        assertNull(markTag(MarkKind.OTHER, ""))
        assertNull(markTag(MarkKind.NUMBER, ""))
    }

    @Test fun counts_boxes_by_mark_kind_while_they_are_shown() {
        val board = MarkBoard(keepMs = 1200)
        board.frame(
            0,
            listOf(
                Seen("LINE-A", a, MarkKind.CLOSER, "1111111"),
                Seen("SQUARE-A", b, MarkKind.CLOSER, "1111111"), // 같은 번호의 바코드 둘(줄 + 네모)은 한 대
                Seen("LINE-B", b, MarkKind.PENDING, "2222222"),
                Seen("LINE-C", a, MarkKind.NUMBER, "3333333"),
                Seen("IMEI", a, MarkKind.OTHER, ""),
            ),
        )
        assertEquals(1, board.count(100, MarkKind.CLOSER))
        assertEquals(1, board.count(100, MarkKind.PENDING))
        assertEquals(1, board.count(100, MarkKind.NUMBER))
        // 그 번호의 이름이 나오면 이번에 안 읽힌 바코드의 표시도 같이 초록으로 바뀌어요(한 박스가 두 색으로 보이지 않게)
        board.frame(500, listOf(Seen("LINE-A", a, MarkKind.NUMBER, "1111111")))
        assertEquals(0, board.count(600, MarkKind.CLOSER))
        assertEquals(2, board.count(600, MarkKind.NUMBER))
        assertEquals(listOf(MarkKind.NUMBER, MarkKind.NUMBER), board.visible(600).filter { it.label == "1111111" }.map { it.kind })
        // 사라진 표시는 세지 않아요
        assertEquals(0, board.count(5000, MarkKind.NUMBER))
    }
}
