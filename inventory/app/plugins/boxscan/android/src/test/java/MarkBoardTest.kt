package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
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
}
