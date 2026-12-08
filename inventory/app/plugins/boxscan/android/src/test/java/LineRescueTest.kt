package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * 줄 바코드 다시 읽기의 차례(완성본): 네모 코드(데이터매트릭스)로만 읽힌 갤럭시 박스는 번호는 알아도 모델 코드(줄 바코드 앞 글자)를 몰라요.
 * 그 줄 바코드 자리를 키워서 한 번 더 읽어 보는데, 영상 한 장에 한 번호만, 같은 번호는 잠깐 쉬었다가, 정해진 횟수까지만 해요. 번호는 모두 가짜예요.
 */
class LineRescueTest {
    private fun square(body: String = "AYE1112223", cx: Float = 800f, cy: Float = 620f, len: Float = 40f) =
        labelBar(FakeLabel.galaxy(body), "DATA_MATRIX", cx, cy, len = len)

    private fun line(body: String = "CTKSM1112223") = labelBar(FakeLabel.galaxy(body), "CODE_128", 400f, 600f)

    @Test fun picks_a_galaxy_number_read_only_by_its_square_code() {
        val r = LineRescue()
        val dm = square()
        val (number, axis) = r.pick(listOf(dm), 0)!!
        assertEquals("1112223", number)
        assertEquals(matrixAxis(listOf(dm), "1112223"), axis)
    }

    @Test fun not_while_the_line_barcode_is_in_the_frame() {
        assertNull(LineRescue().pick(listOf(square(), line()), 0))
    }

    @Test fun stops_once_the_line_barcode_was_seen_twice() {
        // 줄 바코드가 두 번 읽혔으면(영상에서든 다시 읽기에서든) 그 번호는 더 하지 않아요: 모델 코드 표가 이미 있어요
        val r = LineRescue()
        assertNull(r.pick(listOf(square(), line()), 0)) // 한 번 봄
        assertNotNull(r.pick(listOf(square()), 1000)) // 아직 해요
        r.tried("1112223", 1000, ok = true) // 두 번째
        assertNull(r.pick(listOf(square()), 5000))
    }

    @Test fun waits_between_tries_of_the_same_number() {
        val r = LineRescue()
        assertNotNull(r.pick(listOf(square()), 0))
        r.tried("1112223", 0, ok = false)
        assertNull(r.pick(listOf(square()), RESCUE_GAP_MS - 1))
        assertNotNull(r.pick(listOf(square()), RESCUE_GAP_MS))
    }

    @Test fun gives_up_after_many_tries() {
        val r = LineRescue()
        var t = 0L
        repeat(RESCUE_MAX_TRIES) {
            assertNotNull(r.pick(listOf(square()), t))
            r.tried("1112223", t, ok = false)
            t += RESCUE_GAP_MS
        }
        assertNull(r.pick(listOf(square()), t + 10_000))
    }

    @Test fun several_boxes_take_turns() {
        val r = LineRescue()
        val a = square("AYE1112223", cx = 300f)
        val b = square("AYE7778889", cx = 900f)
        val first = r.pick(listOf(a, b), 0)!!.first
        r.tried(first, 0, ok = false)
        val second = r.pick(listOf(a, b), 10)!!.first // 다른 번호는 쉬지 않고 바로
        assertNotEquals(first, second)
    }

    @Test fun skips_tiny_labels_iphones_and_other_barcodes() {
        val r = LineRescue()
        assertNull(r.pick(listOf(square(len = RESCUE_MIN_L * MATRIX_SIZE - 1f)), 0)) // 어림한 번호 바코드 길이가 너무 짧아요
        assertNull(r.pick(listOf(labelBar(FakeLabel.IPHONE_A, "CODE_128", 400f, 600f)), 0))
        assertNull(r.pick(listOf(labelBar(FakeLabel.EAN_A, "EAN_13", 400f, 600f)), 0))
        assertNull(r.pick(emptyList(), 0))
    }

    @Test fun does_not_try_while_the_line_barcode_is_outside_the_frame() {
        // 완성본 검토 S5: 네모 코드는 보이는데 그 왼쪽 줄 바코드 자리가 영상 밖이면(라벨이 잘림) 다시 읽어 봐야 소용없어요. 횟수를 쓰지 않고 건너뛰어요
        val r = LineRescue()
        val w = 1200
        val h = 900
        val cutOff = square(cx = 300f) // 어림한 줄 바코드가 x −266 ~ 155: 왼쪽 끝이 영상 밖
        var t = 0L
        repeat(RESCUE_MAX_TRIES + 5) {
            assertNull(r.pick(listOf(cutOff), t, w, h))
            t += RESCUE_GAP_MS
        }
        // 라벨이 다 보이면 처음부터 정해진 횟수만큼 해요
        val whole = square(cx = 800f)
        repeat(RESCUE_MAX_TRIES) {
            assertNotNull(r.pick(listOf(whole), t, w, h))
            r.tried("1112223", t, ok = false)
            t += RESCUE_GAP_MS
        }
        assertNull(r.pick(listOf(whole), t, w, h))
        // 어림이 조금 틀릴 수 있어서 0.1 L까지는 밖이어도 해 봐요(L = 421px)
        assertNotNull(LineRescue().pick(listOf(square(cx = 540f)), 0, w, h)) // 왼쪽 끝이 26px 밖
        assertNull(LineRescue().pick(listOf(square(cx = 500f)), 0, w, h)) // 66px 밖
        // 아래쪽으로 나간 것도 같아요(세워 든 라벨)
        assertNull(LineRescue().pick(listOf(labelBar(FakeLabel.galaxy("AYE1112223"), "DATA_MATRIX", 600f, 450f, len = 40f, deg = -90f)), 0, w, h))
        // 영상 크기를 모르면(0) 보지 않아요
        assertNotNull(LineRescue().pick(listOf(cutOff), 0))
    }
}
