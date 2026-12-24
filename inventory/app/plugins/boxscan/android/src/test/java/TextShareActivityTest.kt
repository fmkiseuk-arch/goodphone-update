package kr.goodphone.boxscan

import android.app.Activity
import android.app.ActivityManager
import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import app.tauri.plugin.Invoke
import com.fasterxml.jackson.databind.ObjectMapper
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAppTask
import org.robolectric.shadows.ShadowToast

/** 카톡의 [공유]로 온 글: 메모리에만 맡아 두고 앱을 앞으로 불러와요. 글은 화면(웹)이 한 번만 가져가요. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TextShareActivityTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val main = ComponentName(app.packageName, "kr.goodphone.inventory.MainActivity")

    @Before fun setUp() {
        SharedText.take() // 맡아 둔 글은 프로세스가 살아 있는 동안 남아요. 시험끼리 섞이지 않게 비워요.
        shadowOf(app.packageManager).addActivityIfNotPresent(main)
        shadowOf(app.packageManager).addIntentFilterForActivity(main, IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) })
    }

    /** 다른 앱이 글을 공유해요. 화면 없는 창은 열리자마자 끝나야 해요(안 그러면 안드로이드가 앱을 멈춰요). */
    private fun share(text: CharSequence?, action: String? = Intent.ACTION_SEND): Intent? {
        val intent = Intent(app, TextShareActivity::class.java).setAction(action).setType("text/plain")
        if (text != null) intent.putExtra(Intent.EXTRA_TEXT, text)
        val activity = Robolectric.buildActivity(TextShareActivity::class.java, intent).create().get()
        assertTrue("열리자마자 끝나요", activity.isFinishing)
        return shadowOf(activity).nextStartedActivity
    }

    /** 화면(웹)이 부르는 명령. */
    private fun take(): String {
        var ok: String? = null
        val plugin = BoxScanPlugin(Robolectric.buildActivity(Activity::class.java).setup().get())
        plugin.takeSharedText(Invoke(1L, "takeSharedText", 0L, 1L, { fn, data -> if (fn == 0L) ok = data }, "{}", ObjectMapper()))
        return JSONObject(ok!!).getString("text")
    }

    @Test fun shared_text_waits_in_memory_and_is_given_once() {
        val chat = "가상폰 256 블랙 1234567\nQW3RT5YU8P"
        val opened = share(chat)!!
        assertEquals("앱을 열어요", main, opened.component)
        assertTrue(opened.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
        assertNull("글은 부르는 요청에 싣지 않아요(최근 앱 목록에 적힐 수 있어요)", opened.extras)
        assertEquals(chat, take())
        assertEquals("한 번만 줘요", "", take())
    }

    @Test fun a_second_text_is_added_not_swapped() {
        share("1234567")
        share("7654321")
        assertEquals("1234567\n7654321", take())
    }

    @Test fun a_very_long_text_is_cut_like_the_clipboard() {
        share("1".repeat(PASTE_MAX + 5))
        assertEquals(PASTE_MAX, take().length)
    }

    // 글이 없거나 다른 까닭으로 불렸으면 앱을 열지 않고 말만 해요.
    @Test fun nothing_to_share_opens_nothing() {
        for (none in listOf(share(null), share("  \n"), share("1234567", null), share("1234567", Intent.ACTION_VIEW))) assertNull(none)
        assertEquals("받은 글이 없어요. 글을 복사한 다음 [입고]의 [붙여넣기]를 눌러 주세요", ShadowToast.getTextOfLatestToast())
        assertEquals("", take())
    }

    private fun task(top: ComponentName?): ShadowAppTask {
        val task = ShadowAppTask.newInstance()
        shadowOf(task).setTaskInfo(ActivityManager.RecentTaskInfo().apply {
            baseIntent = Intent(Intent.ACTION_MAIN).setComponent(main)
            topActivity = top
        })
        shadowOf(app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).setAppTasks(listOf(task))
        return shadowOf(task)
    }

    // 앱이 떠 있으면 보던 화면 그대로 앞으로만 불러와요. 새로 열면(singleTask) 그 위의 찍는 화면이 닫혀 찍던 것이 끊겨요.
    @Test fun an_open_app_comes_forward_as_it_was() {
        val here = task(main)
        assertNull(share("1234567"))
        assertTrue(here.hasMovedToFront())
        assertNull("붙여넣기 창이 바로 보이니 따로 안 알려요", ShadowToast.getTextOfLatestToast())
        // 찍는 화면이 위에 있으면 붙여넣기 창이 아직 안 보여서 알려요
        val scanning = task(ComponentName(app, LiveScanActivity::class.java))
        assertNull(share("7654321"))
        assertTrue(scanning.hasMovedToFront())
        assertEquals("글을 받았어요. 이 화면을 마치면 붙여넣기 창이 열려요", ShadowToast.getTextOfLatestToast())
        assertEquals("1234567\n7654321", take())
    }

    // [공유] 목록에는 글일 때만 떠요(사진은 '사진에서 번호 읽기'가 받아요).
    @Test fun only_plain_text_is_offered() {
        fun targets(type: String) = app.packageManager.queryIntentActivities(Intent(Intent.ACTION_SEND).setType(type), PackageManager.MATCH_DEFAULT_ONLY)
            .map { it.activityInfo.name }
        assertEquals(listOf(TextShareActivity::class.java.name), targets("text/plain"))
        assertEquals(listOf(PhotoImportActivity::class.java.name), targets("image/jpeg"))
    }
}
