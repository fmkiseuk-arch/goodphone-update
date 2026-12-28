package kr.goodphone.boxscan

import android.app.Activity
import android.graphics.Insets
import android.graphics.Rect
import android.os.Looper
import android.view.DisplayCutout
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsets.Type
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** 웹 화면이 시스템 막대 · 카메라 구멍 · 키보드를 피하는 자리([padForWebPage])를 진짜 안드로이드 14와 17의 코드로 봐요. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34, 37])
class InsetsTest {
    /** 웹뷰 자리: 안쪽까지 알려 온 여백을 차례로 적어 둬요. */
    private class Page(activity: Activity) : View(activity) {
        val told = mutableListOf<WindowInsets>()
        override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
            told += insets
            return insets
        }
    }

    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val page = Page(activity)
    private val root = FrameLayout(activity).also {
        padForWebPage(it)
        it.addView(page, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        activity.setContentView(it)
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** 폰이 알려 오는 모양: 위는 상태 표시줄, 아래나 오른쪽은 내비게이션 바. */
    private fun insets(bars: Insets, keyboard: Int = 0, hole: Insets? = null) = WindowInsets.Builder()
        .setInsets(Type.statusBars(), Insets.of(0, bars.top, 0, 0))
        .setInsets(Type.navigationBars(), Insets.of(0, 0, bars.right, bars.bottom))
        .setInsets(Type.ime(), Insets.of(0, 0, 0, keyboard))
        .apply {
            if (hole != null) {
                setInsets(Type.displayCutout(), hole)
                setDisplayCutout(DisplayCutout(hole, null, Rect(300, 0, 420, hole.top), null, null))
            }
        }
        .build()

    /** 폰이 새 여백을 알려 온 뒤 비운 자리(왼 · 위 · 오른 · 아래). */
    private fun room(insets: WindowInsets): List<Int> {
        page.told.clear()
        root.dispatchApplyWindowInsets(insets)
        assertEquals("웹뷰에도 알려요(아예 안 알리면 앞의 키보드 높이를 들고 있을 수 있어요)", 1, page.told.size)
        val inside = page.told[0]
        for (t in listOf(Type.systemBars(), Type.displayCutout(), Type.ime())) {
            assertEquals("비운 자리는 0으로 알려요(새 웹뷰가 또 비우지 않게)", Insets.NONE, inside.getInsets(t))
        }
        assertNull(inside.displayCutout)
        return listOf(root.paddingLeft, root.paddingTop, root.paddingRight, root.paddingBottom)
    }

    @Test fun the_page_stays_between_the_bars_and_above_the_keyboard() {
        val bars = Insets.of(0, 48, 0, 96)
        assertEquals(listOf(0, 48, 0, 96), room(insets(bars)))
        assertEquals("키보드 높이에는 아래 막대가 들어 있어요(더하지 않아요)", listOf(0, 48, 0, 598), room(insets(bars, keyboard = 598)))
        assertEquals("키보드가 내려가면 돌아와요", listOf(0, 48, 0, 96), room(insets(bars)))
    }

    @Test fun the_page_avoids_the_camera_hole_and_side_bars() {
        assertEquals("구멍이 상태 표시줄보다 크면 구멍만큼", listOf(0, 88, 0, 48), room(insets(Insets.of(0, 48, 0, 48), hole = Insets.of(0, 88, 0, 0))))
        assertEquals("옆으로 돌린 폰: 왼쪽 구멍 · 오른쪽 막대", listOf(88, 48, 96, 0), room(insets(Insets.of(0, 48, 96, 0), hole = Insets.of(88, 0, 0, 0))))
    }

    @Test fun the_room_looks_like_the_page() {
        assertEquals(PAGE_COLOR, (root.background as android.graphics.drawable.ColorDrawable).color)
    }
}
