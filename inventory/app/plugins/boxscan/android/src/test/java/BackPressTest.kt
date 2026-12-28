package kr.goodphone.boxscan

import android.os.Bundle
import android.os.Looper
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config

/** 뒤로 가기 한 번의 규칙([BackPress]): 페이지가 갔으면 그대로 있고, 아니면 한 번만 물러나요. 안드로이드 없이 봐요. */
class BackPressTest {
    private val asked = mutableListOf<(String?) -> Unit>()
    private val timers = mutableListOf<Pair<Long, () -> Unit>>()
    private var left = 0
    private val back = BackPress(ask = { asked += it }, later = { ms, run -> timers += ms to run }, leave = { left++ })

    @Test fun stays_when_the_page_went_back_itself() {
        back.press()
        asked[0]("1")
        assertEquals(0, left)
        timers[0].second() // 답이 온 뒤의 시간 초과
        assertEquals(0, left)
    }

    @Test fun leaves_once_when_the_page_has_nowhere_to_go() {
        for (answer in listOf("0", "null", "\"1\"", null)) {
            left = 0
            back.press()
            asked.last()(answer)
            timers.last().second()
            asked.last()(answer)
            assertEquals("답 $answer", 1, left)
        }
    }

    @Test fun leaves_after_a_second_when_the_page_is_stuck() {
        back.press()
        assertEquals(1000L, timers[0].first)
        assertEquals("기다리는 동안은 그대로 있어요", 0, left)
        timers[0].second()
        assertEquals(1, left)
        asked[0]("0") // 물러난 뒤에 온 답
        assertEquals(1, left)
    }

    // 다시 켠 앱을 앞의 뒤로 가기가 밀어내면 안 돼요.
    @Test fun an_old_answer_or_timer_does_not_touch_the_next_press() {
        back.press()
        asked[0]("0")
        assertEquals(1, left)
        back.press()
        timers[0].second()
        asked[0]("0")
        assertEquals("앞 것의 시간 초과와 답은 이번 뒤로 가기와 상관없어요", 1, left)
        asked[1]("0")
        assertEquals(2, left)
    }

    @Test fun pressing_again_while_waiting_is_the_same_press() {
        back.press()
        back.press()
        assertEquals("페이지에 한 번만 물어요", 1, asked.size)
        timers.forEach { it.second() }
        assertEquals(1, left)
        back.press()
        assertEquals("끝난 뒤에는 다시 물어요", 2, asked.size)
    }
}

/**
 * 콜백의 차례를 진짜 안드로이드 14와 17의 코드로 봐요: 타우리의 것(AppPlugin)이 켜져 있으면 타우리가, 꺼져 있으면 우리가 받아요.
 * 껐다 켜진 뒤(물러났다 돌아온 뒤)에도 그 차례 그대로예요. 어느 쪽이든 화면은 끝나지 않아요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34, 37])
class BackPressOrderTest {
    /** MainActivity와 같은 차례: 우리 것 → super.onCreate → 타우리의 것. */
    class Screen : ComponentActivity() {
        var page: WebView? = null
        var tauri = 0
        val plugin = object : OnBackPressedCallback(false) {
            override fun handleOnBackPressed() {
                tauri++
            }
        }

        override fun onCreate(savedInstanceState: Bundle?) {
            BackPress.on(this) { page }
            super.onCreate(savedInstanceState)
            onBackPressedDispatcher.addCallback(this, plugin)
        }
    }

    private val control: ActivityController<Screen> = Robolectric.buildActivity(Screen::class.java).setup()
    private val screen: Screen = control.get()

    private fun back() {
        screen.onBackPressedDispatcher.onBackPressed()
    }

    private fun movedBack() = shadowOf(screen).isTaskMovedToBack

    @Test fun ours_is_asked_only_when_tauri_is_off() {
        val page = WebView(screen).also { screen.page = it }
        repeat(2) { round ->
            screen.plugin.isEnabled = true
            back()
            assertEquals("타우리의 것이 켜져 있으면 타우리가 받아요(${round + 1}번째)", round + 1, screen.tauri)
            assertEquals(null, shadowOf(page).lastEvaluatedJavascript.takeIf { round == 0 })
            screen.plugin.isEnabled = false
            back()
            assertEquals("꺼져 있으면 우리가 페이지에 물어요(${round + 1}번째)", BackPress.ASK, shadowOf(page).lastEvaluatedJavascript)
            assertEquals(round + 1, screen.tauri)
            shadowOf(page).lastEvaluatedJavascriptCallback.onReceiveValue("1")
            assertFalse(movedBack())
            // 물러났다 돌아온 것처럼
            control.pause().stop().restart().start().resume()
        }
        assertFalse(screen.isFinishing)
    }

    @Test fun leaves_without_finishing_the_screen() {
        val page = WebView(screen).also { screen.page = it }
        back()
        assertFalse("답이 오기 전에는 그대로 있어요", movedBack())
        shadowOf(page).lastEvaluatedJavascriptCallback.onReceiveValue("0")
        assertTrue(movedBack())
        assertFalse("화면을 끝내면 앱이 꺼지는 사이에 다시 켠 앱까지 죽어요", screen.isFinishing)
    }

    @Test fun leaves_when_there_is_no_page_or_it_is_stuck() {
        back()
        assertTrue("물을 페이지가 없으면 바로 물러나요", movedBack())
        val again = Robolectric.buildActivity(Screen::class.java).setup().get()
        again.page = WebView(again)
        again.onBackPressedDispatcher.onBackPressed()
        val main = shadowOf(Looper.getMainLooper())
        main.idleFor(BackPress.WAIT_MS - 1, TimeUnit.MILLISECONDS)
        assertFalse(shadowOf(again).isTaskMovedToBack)
        main.idleFor(1, TimeUnit.MILLISECONDS)
        assertTrue("페이지가 멈췄으면 1초 뒤에 물러나요", shadowOf(again).isTaskMovedToBack)
        assertFalse(again.isFinishing)
    }
}
