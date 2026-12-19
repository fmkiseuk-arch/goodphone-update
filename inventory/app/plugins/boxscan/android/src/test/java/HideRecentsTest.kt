package kr.goodphone.boxscan

import android.app.Activity
import android.os.Looper
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import app.tauri.plugin.Invoke
import com.fasterxml.jackson.annotation.JsonAutoDetect
import com.fasterxml.jackson.annotation.PropertyAccessor
import com.fasterxml.jackson.databind.DeserializationFeature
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
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * 최근 앱 목록 화면 가리기(관리자 [설정] ⑩, 사장님 요청 2026-12-19). 안드로이드 13(API 33)부터는 최근 앱 목록 그림만
 * 끄고(화면 캡처는 그대로), 그 아래 폰은 FLAG_SECURE로 가려요(캡처도 막혀요).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HideRecentsTest {
    private val mapper = ObjectMapper()
        .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
        .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
        .setVisibility(PropertyAccessor.FIELD, JsonAutoDetect.Visibility.ANY)

    private lateinit var activity: Activity

    @Before fun setUp() {
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    }

    private fun secureOn() = activity.window.attributes.flags and FLAG_SECURE != 0

    @Test fun android_13_and_up_hide_only_the_recents_picture() {
        assertEquals(HideRecents.Way.RECENTS, HideRecents.way(33))
        assertEquals(HideRecents.Way.RECENTS, HideRecents.way(37))
        assertEquals(HideRecents.Way.SECURE, HideRecents.way(32))
        assertEquals(HideRecents.Way.SECURE, HideRecents.way(24))
    }

    @Test fun older_phones_turn_flag_secure_on_and_off() {
        HideRecents.secure(activity.window, true)
        assertTrue(secureOn())
        HideRecents.secure(activity.window, false)
        assertEquals(false, secureOn())
    }

    @Test fun on_android_14_screenshots_stay_allowed() {
        HideRecents.apply(activity, true)
        assertEquals(false, secureOn())
        HideRecents.apply(activity, false)
        assertEquals(false, secureOn())
    }

    @Test fun plugin_command_answers_with_the_value() {
        val plugin = BoxScanPlugin(activity)
        var ok: String? = null
        var error: String? = null
        val invoke = Invoke(1L, "setHideRecents", 0L, 1L, { fn, data -> if (fn == 0L) ok = data else error = data },
            JSONObject().put("on", true).toString(), mapper)
        plugin.setHideRecents(invoke)
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(error)
        assertEquals(true, JSONObject(ok!!).getBoolean("on"))
    }
}
