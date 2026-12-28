package kr.goodphone.boxscan

import android.app.Activity
import android.os.Build
import android.os.Looper
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import app.tauri.plugin.Invoke
import com.fasterxml.jackson.annotation.JsonAutoDetect
import com.fasterxml.jackson.annotation.PropertyAccessor
import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.ObjectMapper
import org.json.JSONObject
import org.junit.After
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
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowActivity
import org.robolectric.util.ReflectionHelpers

/** 로보렉트릭에는 안드로이드 13+의 '최근 앱 그림 끄기' 값을 볼 길이 없어서, 그 부름을 받아 적어요. */
@Implements(Activity::class)
class RecentsShotShadow : ShadowActivity() {
    /** 최근 앱 목록에 화면 그림을 남기는지(안드로이드 기본은 남겨요). */
    var recentsShots = true

    @Implementation(minSdk = 33)
    fun setRecentsScreenshotEnabled(enabled: Boolean) {
        recentsShots = enabled
    }
}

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

    @After fun restore() {
        HideRecents.remember(activity, false) // 폰에 적어 둔 값도 지워요(시험끼리 섞이지 않게)
        LiveScanActivity.engineFactory = { ZxingEngine() }
        LiveScanActivity.useCamera = true
        LiveScanActivity.textReaderFactory = { MlKitTextReader(it) }
        PhotoImportActivity.textReaderFactory = { MlKitTextReader(it) }
    }

    /** 관리자 [설정] 값이 첫 화면에 온 것처럼 플러그인 명령으로 켜고 꺼요. */
    private fun setting(on: Boolean) {
        val invoke = Invoke(1L, "setHideRecents", 0L, 1L, { _, _ -> }, JSONObject().put("on", on).toString(), mapper)
        BoxScanPlugin(activity).setHideRecents(invoke)
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** 카메라·바코드·글씨 읽기 없이 찍기·사진에서 읽기 화면을 만들어요(화면을 만들 때 가리는지만 봐요). */
    private fun noCamera() {
        LiveScanActivity.engineFactory = {
            object : ScanEngine {
                override fun read(proxy: androidx.camera.core.ImageProxy, tMs: Long): List<RawRead> = emptyList()
                override fun read(luma: Luma): List<RawRead> = emptyList()
                override val mode: String get() = "가짜"
            }
        }
        LiveScanActivity.useCamera = false
        LiveScanActivity.textReaderFactory = { FakeTextReader(TextState.UNAVAILABLE) }
        PhotoImportActivity.textReaderFactory = { FakeTextReader(TextState.UNAVAILABLE) }
    }

    private fun shots(a: Activity) = Shadow.extract<RecentsShotShadow>(a).recentsShots
    private fun secured(a: Activity) = a.window.attributes.flags and FLAG_SECURE != 0

    // 2차 점검 SCAN-4: 가리기를 켰으면 플러그인이 여는 화면(찍기·한 장 찍기·사진에서 읽기)도 만들 때부터 가려요.
    // 가리기는 화면마다 따로라서, 첫 화면에만 걸면 찍기 화면(찍은 일련번호 목록)이 최근 앱 목록 그림에 그대로 보여요.
    @Test @Config(shadows = [RecentsShotShadow::class])
    fun scan_and_import_screens_hide_from_recents_when_set() {
        noCamera()
        setting(true)
        assertEquals("첫 화면", false, shots(activity))
        val live = Robolectric.buildActivity(LiveScanActivity::class.java).setup().get()
        assertEquals("찍기 화면", false, shots(live))
        assertEquals("안드로이드 13부터는 화면 캡처는 그대로", false, secured(live))
        val photo = Robolectric.buildActivity(PhotoScanActivity::class.java).create().get()
        assertEquals("한 장 찍기 화면", false, shots(photo))
        val import = Robolectric.buildActivity(PhotoImportActivity::class.java).setup().get()
        assertEquals("사진에서 읽기 화면", false, shots(import))
        setting(false)
        assertEquals("끄면 첫 화면도 다시 보여요", true, shots(activity))
        assertEquals("끈 뒤에 연 찍기 화면은 가리지 않아요", true, shots(Robolectric.buildActivity(LiveScanActivity::class.java).setup().get()))
    }

    // SCAN-4 다시 보기: 앱이 꺼진 채 카톡 [공유] → [굳폰 재고]로 사진에서 읽기만 바로 열리면 첫 화면이 아직 설정을 못 받았어요.
    // 그래도 지난번에 받은 값(폰에 적어 둔 값)으로 가려요. 끈 값도 적어 두어서, 끈 뒤에는 가리지 않아요.
    @Test @Config(shadows = [RecentsShotShadow::class])
    fun a_cold_start_from_a_share_still_hides_with_the_last_setting() {
        noCamera()
        setting(true)
        HideRecents.wanted = false // 앱(프로세스)이 꺼졌다 켜져서 메모리 값은 사라졌어요
        val import = Robolectric.buildActivity(PhotoImportActivity::class.java).setup().get()
        assertEquals("사진에서 읽기 화면", false, shots(import))
        assertEquals("찍기 화면", false, shots(Robolectric.buildActivity(LiveScanActivity::class.java).setup().get()))
        setting(false)
        HideRecents.wanted = false
        assertEquals("끈 값도 기억해요", true, shots(Robolectric.buildActivity(PhotoImportActivity::class.java).setup().get()))
    }

    // 안드로이드 12 이하 폰은 FLAG_SECURE로 가려요. (내려받아 둔 로보렉트릭 판이 14뿐이라 판 번호만 12로 바꿔 봐요.)
    @Test fun on_android_12_the_scan_screen_turns_flag_secure_on() {
        noCamera()
        setting(true)
        val sdk = Build.VERSION.SDK_INT
        ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", 32)
        try {
            val live = Robolectric.buildActivity(LiveScanActivity::class.java).setup().get()
            assertTrue("찍기 화면", secured(live))
            val import = Robolectric.buildActivity(PhotoImportActivity::class.java).setup().get()
            assertTrue("사진에서 읽기 화면", secured(import))
        } finally {
            ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", sdk)
        }
    }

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
