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

    // 0.1.0 시험4(매장 27대): 박스 여러 개를 잇달아 비추면 마지막 폰만 기다려서 앞 박스는 라벨을 한두 번만 읽고 지나갔어요.
    // 이제 신호를 아직 안 울린 폰을 모두 기다려요.

    @Test fun waitsForEveryPhoneInASweep() {
        val w = DoneWait()
        w.add("1111111", at = 0)
        w.add("2222222", at = 1000)
        val first = w.check({ it == "2222222" }, textReady = true, now = 1500)
        assertEquals(Done.WAIT, first.done)                       // 마지막 폰은 이름이 나왔지만 앞 폰이 아직이에요
        assertEquals(listOf("1111111"), first.unnamed)
        assertEquals(Done.NAMED, w.check({ true }, textReady = true, now = 2000).done)
        assertEquals(Done.WAIT, w.check({ true }, textReady = true, now = 2100).done) // 신호는 한 번
    }

    @Test fun noNameCountsFromTheLastAddAndListsTheUnnamed() {
        val w = DoneWait()
        w.add("1111111", at = 0)
        w.add("2222222", at = 3000)
        val named: (String) -> Boolean? = { it == "2222222" }
        assertEquals(Done.WAIT, w.check(named, textReady = true, now = 6500).done) // 마지막으로 넣은 뒤 3.5초
        val late = w.check(named, textReady = true, now = 3000 + DONE_WAIT_MS)
        assertEquals(Done.NO_NAME, late.done)
        assertEquals(listOf("1111111"), late.unnamed)
        assertEquals(Done.WAIT, w.check(named, textReady = true, now = 20_000).done)
    }

    @Test fun phonesLeavingTheListLeaveTheWait() {
        val w = DoneWait()
        w.add("1111111", at = 0)
        w.add("2222222", at = 1000)
        // 앞 폰을 지웠거나 고쳤어요(null): 남은 폰만 봐요
        assertEquals(Done.NAMED, w.check({ if (it == "1111111") null else true }, textReady = true, now = 1200).done)
        w.add("3333333", at = 2000)
        assertEquals(Done.WAIT, w.check({ null }, textReady = true, now = 2000 + DONE_WAIT_MS).done) // 다 빠지면 울리지 않아요
    }

    @Test fun groupWithoutTextReaderSignalsAtOnce() {
        val w = DoneWait()
        w.add("1111111", at = 0)
        w.add("2222222", at = 1000)
        assertEquals(Done.NAMED, w.check({ false }, textReady = false, now = 1000).done)
    }

    @Test fun waitingNoteCountsOtherBoxes() {
        assertEquals("앞 박스 2대 라벨 읽는 중 · 진동이 올 때까지 비춰 주세요", waitingNote(2))
    }
}
