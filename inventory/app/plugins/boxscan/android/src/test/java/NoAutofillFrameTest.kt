package kr.goodphone.boxscan

import android.app.Activity
import android.app.assist.AssistStructure
import android.content.Context
import android.graphics.Insets
import android.os.Looper
import android.view.View
import android.view.ViewStructure
import android.view.WindowInsets
import android.webkit.WebView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * 웹 화면을 감싸는 틀([NoAutofillFrame])을 진짜 안드로이드 14와 17의 코드로 봐요(설치 전 최종 점검 ANDREAL-3 검토).
 * 두 판을 다 봐요: 17은 웹 화면에 '중요하지 않음' 표시가 있어도 물어서, 14만 보면 표시 하나로 막히는 것처럼 보여요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34, 37])
class NoAutofillFrameTest {
    /** 폰의 비밀번호 저장(구글 · 삼성 패스)이 안쪽 글 칸을 물은 횟수를 세는 웹 화면. */
    private class AskedWebView(context: Context) : WebView(context) {
        var asked = 0
        override fun onProvideAutofillVirtualStructure(structure: ViewStructure, flags: Int) {
            asked++
        }
    }

    /** 받은 여백(상태 표시줄 · 아래 막대 · 키보드)을 적어 두는 화면. */
    private class Inside(context: Context) : View(context) {
        var insets: WindowInsets? = null
        override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
            this.insets = insets
            return super.onApplyWindowInsets(insets)
        }
    }

    /** [top]을 앱 화면에 올려요. */
    private fun <T : View> show(top: (Activity) -> T): T {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        return top(activity).also {
            activity.setContentView(it)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    /**
     * 비밀번호 저장이 화면을 볼 때 안드로이드가 하는 일: 화면 구조를 만들어 구글 · 삼성 패스에 넘겨요. 그 구조의 칸을 모두 돌려줘요.
     * [flags] 0은 글 칸을 누를 때 저절로 묻는 것, 1은 사람이 [자동 완성]을 직접 누른 것이에요.
     */
    private fun ask(shown: View, flags: Int): List<AssistStructure.ViewNode> {
        val made = AssistStructure::class.java
            .getDeclaredConstructor(Activity::class.java, Boolean::class.javaPrimitiveType, Int::class.javaPrimitiveType)
            .newInstance(shown.context, true, flags)
        fun walk(n: AssistStructure.ViewNode): List<AssistStructure.ViewNode> = listOf(n) + (0 until n.childCount).flatMap { walk(n.getChildAt(it)) }
        return (0 until made.windowNodeCount).flatMap { walk(made.getWindowNodeAt(it).rootViewNode) }
    }

    @Test fun the_phone_never_asks_what_is_typed_inside() {
        for (flags in listOf(0, View.AUTOFILL_FLAG_INCLUDE_NOT_IMPORTANT_VIEWS)) {
            val bare = show { AskedWebView(it) }
            ask(bare, flags)
            assertTrue("감싸지 않은 웹 화면은 물어요(이 시험이 진짜로 묻는지 보는 것, flags $flags)", bare.asked > 0)
            val framed = show { NoAutofillFrame(AskedWebView(it)) }
            val told = ask(framed, flags).filter { it.autofillId == framed.autofillId }
            assertEquals("감싼 웹 화면은 묻지 않아요(flags $flags)", 0, (framed.getChildAt(0) as AskedWebView).asked)
            assertEquals("틀은 자기 한 칸만 알려요(flags $flags)", listOf(0), told.map { it.childCount })
        }
    }

    // 감싼 티가 나지 않아요: 안쪽 화면의 크기 · 자리와, 안쪽까지 오는 여백(상태 표시줄 · 아래 막대 · 키보드)이 감싸지 않은 것과 같아요.
    @Test fun the_screen_inside_stays_the_same() {
        val bare = show { Inside(it) }
        val frame = show { NoAutofillFrame(Inside(it)) }
        val framed = frame.getChildAt(0) as Inside
        fun place(v: View) = IntArray(2).also { v.getLocationInWindow(it) }.toList() + listOf(v.width, v.height)
        assertTrue("${place(bare)}", bare.width > 0 && bare.height > 0)
        assertEquals(place(bare), place(framed))
        val insets = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 24, 0, 48))
            .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, 300))
            .build()
        frame.dispatchApplyWindowInsets(insets)
        assertEquals(insets, framed.insets)
    }
}
