package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Test

/** 찍는 화면의 "끝" 신호(사장님 제안 2026-12-08): 바코드가 읽힌 순간이 아니라 이름이 나왔을 때 울려요. */
class ScanDoneTest {
    @Test fun namedOrNoTextSignalsAtOnce() {
        assertEquals(Done.NAMED, doneSignal(named = true, textReady = true, waitedMs = 0))
        assertEquals(Done.NAMED, doneSignal(named = false, textReady = false, waitedMs = 0)) // 글씨 읽기를 못 쓰면 기다려도 소용없어요
        assertEquals(Done.NAMED, doneSignal(named = true, textReady = true, waitedMs = 9000))
    }

    @Test fun waitsUntilDoneWaitThenNoName() {
        assertEquals(Done.WAIT, doneSignal(named = false, textReady = true, waitedMs = 0))
        assertEquals(Done.WAIT, doneSignal(named = false, textReady = true, waitedMs = 5999))
        assertEquals(Done.NO_NAME, doneSignal(named = false, textReady = true, waitedMs = DONE_WAIT_MS))
        assertEquals(6000L, DONE_WAIT_MS)
    }
}
