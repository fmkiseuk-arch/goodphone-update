package kr.goodphone.boxscan

import android.app.Dialog
import android.content.DialogInterface
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.camera.core.ImageProxy
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

/**
 * 찍는 화면의 흐름을 폰 없이 돌려 봐요(Robolectric): 화면이 뜨고, 읽힌 번호가 들어가고, 1초 쉬고, 고치고 지우고,
 * 직접 넣고, [완료]로 결과(JSON)를 돌려주는 것까지. 카메라와 바코드 엔진은 폰에서만 돌아서 끄거나 가짜를 끼우고,
 * 작업 스레드가 화면에 넘기는 것(onFrame)을 직접 불러요. 번호는 모두 가짜예요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LiveScanActivityTest {
    private class FakeEngine : ScanEngine {
        override fun read(proxy: ImageProxy, tMs: Long): List<RawRead> = emptyList()
        override fun read(luma: Luma): List<RawRead> = emptyList()
        override val mode: String get() = "가짜"
    }

    private val iphone = RawRead("SQW3RT5YU8P", "CODE_128", Box(100f, 300f, 400f, 320f), 1200)
    private val galaxy = "SMA175AA1234567".let { RawRead(it + check43(it), "CODE_128", Box(100f, 500f, 420f, 530f), 2400) }
    private val imei = RawRead("352593000000016", "CODE_128", Box(100f, 360f, 400f, 380f), 1200)

    private fun check43(body: String): Char {
        val table = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%"
        return table[body.sumOf { table.indexOf(it) } % 43]
    }

    @Before fun setUp() {
        LiveScanActivity.engineFactory = { FakeEngine() }
        LiveScanActivity.useCamera = false
    }

    @After fun restore() {
        LiveScanActivity.engineFactory = { ZxingEngine() }
        LiveScanActivity.useCamera = true
    }

    private fun launch(): LiveScanActivity = Robolectric.buildActivity(LiveScanActivity::class.java).setup().get()

    private fun root(activity: LiveScanActivity): View = activity.findViewById(android.R.id.content)

    private fun texts(view: View, out: MutableList<String> = mutableListOf()): List<String> {
        if (view is TextView) out += view.text.toString()
        if (view is ViewGroup) for (i in 0 until view.childCount) texts(view.getChildAt(i), out)
        return out
    }

    private fun <T : View> find(view: View, type: Class<T>, match: (T) -> Boolean = { true }): T? {
        if (type.isInstance(view) && match(type.cast(view)!!)) return type.cast(view)
        if (view is ViewGroup) for (i in 0 until view.childCount) find(view.getChildAt(i), type, match)?.let { return it }
        return null
    }

    private fun button(view: View, label: String): Button = find(view, Button::class.java) { it.text.toString() == label } ?: throw AssertionError("[$label] 버튼이 없어요: ${texts(view)}")

    private fun overlay(activity: LiveScanActivity): GuideOverlay = find(root(activity), GuideOverlay::class.java)!!

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /** 방금 뜬 창(번호 넣기·지우기 확인). */
    private fun dialog(): AlertDialog {
        idle()
        val d: Dialog = ShadowDialog.getLatestDialog() ?: throw AssertionError("창이 안 떴어요")
        assertTrue(d.isShowing)
        return d as AlertDialog
    }

    private fun typeAndSave(text: String): AlertDialog {
        val d = dialog()
        find(d.window!!.decorView, EditText::class.java)!!.setText(text)
        d.getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        idle()
        return d
    }

    @Test fun the_screen_opens_with_a_guide_an_empty_list_and_all_buttons() {
        val activity = launch()
        assertFalse(activity.isFinishing)
        val shown = texts(root(activity))
        assertTrue("$shown", shown.contains("아직 없어요"))
        assertTrue("$shown", shown.contains("0대 · 아이폰 0 · 갤럭시 0"))
        for (label in listOf("1×", "2×", "3×", "손전등", "화면 저장", "목록", "직접 넣기", "사진으로 읽기", "완료")) button(root(activity), label)
        assertFalse(button(root(activity), "목록").isEnabled) // 빈 목록
        val guide = overlay(activity)
        assertEquals("라벨을 네모 안에 크게 맞춰 주세요", guide.statusText)
        // 가이드 네모가 화면 안, 위 줄 아래에 놓여요
        val box = guide.shownGuide
        assertNotNull("가이드 네모가 놓여야 해요", box)
        box!!
        assertTrue("$box / ${guide.width}×${guide.height}", box.l >= 0f && box.r <= guide.width && box.t > 0f && box.b <= guide.height && box.r - box.l > guide.width * 0.8f)
    }

    @Test fun a_read_number_goes_in_once_and_the_next_box_waits_a_second() {
        val activity = launch()
        activity.onFrame(listOf(imei, iphone), 0.5f, LiveScanActivity.NUMBER)
        var shown = texts(root(activity))
        assertTrue("$shown", shown.contains("아이폰 QW3RT5YU8P"))
        assertTrue("$shown", shown.contains("1대 · 아이폰 1 · 갤럭시 0"))
        assertTrue("$shown", shown.contains("SQW3RT5YU8P에서 읽었어요"))
        assertEquals("✔ 아이폰 QW3RT5YU8P", overlay(activity).statusText)
        assertTrue(button(root(activity), "목록").isEnabled)

        // 바로 다음 박스를 비춰도 1초 동안은 넣지 않아요(맞는지 볼 시간)
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        assertTrue(texts(root(activity)).contains("1대 · 아이폰 1 · 갤럭시 0"))
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        shown = texts(root(activity))
        assertTrue("$shown", shown.contains("갤럭시 1234567"))
        assertTrue("$shown", shown.contains("2대 · 아이폰 1 · 갤럭시 1"))

        // 이미 넣은 박스를 다시 비추면 그렇다고 알려 주고, 또 넣지 않아요
        ShadowSystemClock.advanceBy(Duration.ofMillis(2000))
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        assertEquals("이미 목록에 있어요 · 아이폰 QW3RT5YU8P", overlay(activity).statusText)
        assertTrue(texts(root(activity)).contains("2대 · 아이폰 1 · 갤럭시 1"))
    }

    @Test fun a_wrong_number_can_be_fixed_and_its_label_photo_follows() {
        val activity = launch()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        activity.evidence.put("QW3RT5YU8P", "/scans/label-QW3RT5YU8P-1.jpg") // 그 번호가 읽힌 순간의 라벨 사진
        button(root(activity), "고치기").performClick()
        // 형식이 틀리면 창이 그대로 있고 이유를 알려 줘요
        val d = typeAndSave("123")
        assertTrue(d.isShowing)
        assertEquals(PhoneList.WRONG_FORMAT, find(d.window!!.decorView, EditText::class.java)!!.error.toString())
        typeAndSave("QW3RT5YU8X")
        assertFalse(d.isShowing)
        val shown = texts(root(activity))
        assertTrue("$shown", shown.contains("아이폰 QW3RT5YU8X"))
        assertTrue("$shown", shown.contains("고쳤어요 (읽힌 번호 QW3RT5YU8P)"))
        assertEquals("/scans/label-QW3RT5YU8P-1.jpg", activity.evidence.pathOf("QW3RT5YU8X"))
        // 고치기 전 번호는 다시 비춰도 자동으로 안 들어가요
        ShadowSystemClock.advanceBy(Duration.ofMillis(2000))
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        assertTrue(texts(root(activity)).contains("1대 · 아이폰 1 · 갤럭시 0"))
        assertEquals("지운 번호예요(QW3RT5YU8P) · 넣으려면 [직접 넣기]", overlay(activity).statusText)
    }

    @Test fun a_number_can_be_deleted_and_typed_in_by_hand() {
        val activity = launch()
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        button(root(activity), "지우기").performClick()
        dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        idle()
        assertTrue(texts(root(activity)).contains("아직 없어요"))
        assertTrue(texts(root(activity)).contains("0대 · 아이폰 0 · 갤럭시 0"))

        button(root(activity), "직접 넣기").performClick()
        typeAndSave("12-34 567") // 빈칸·하이픈은 빼고 읽어요
        val shown = texts(root(activity))
        assertTrue("$shown", shown.contains("갤럭시 1234567"))
        assertTrue("$shown", shown.contains("직접 넣었어요"))
        assertTrue("$shown", shown.contains("1대 · 아이폰 0 · 갤럭시 1"))
    }

    @Test fun done_returns_the_list_the_reads_and_the_label_photos() {
        val activity = launch()
        activity.onFrame(listOf(imei, iphone), 0.5f, LiveScanActivity.NUMBER)
        activity.evidence.put("QW3RT5YU8P", "/scans/label-QW3RT5YU8P-1.jpg")
        button(root(activity), "직접 넣기").performClick()
        typeAndSave("7654321")
        button(root(activity), "완료").performClick()
        idle()
        assertTrue(activity.isFinishing)
        val data = shadowOf(activity).resultIntent
        assertNull(data.getStringExtra(ScanJson.EXTRA_ERROR))
        val json = JSONObject(data.getStringExtra(ScanJson.EXTRA_RESULT)!!)
        val phones = json.getJSONArray("phones")
        assertEquals(2, phones.length())
        val first = phones.getJSONObject(0)
        assertEquals("아이폰", first.getString("brand"))
        assertEquals("QW3RT5YU8P", first.getString("number"))
        assertEquals("자동", first.getString("source"))
        assertEquals("SQW3RT5YU8P", first.getString("raw"))
        assertEquals("/scans/label-QW3RT5YU8P-1.jpg", first.getString("photo"))
        val second = phones.getJSONObject(1)
        assertEquals("갤럭시", second.getString("brand"))
        assertEquals("7654321", second.getString("number"))
        assertEquals("직접", second.getString("source"))
        assertTrue(second.isNull("photo")) // 카메라가 꺼져 있어서 남긴 화면이 없어요
        assertTrue(second.isNull("raw"))
        // 읽은 바코드 원문(보고서용): 값, 형식, 자리, 시각
        val reads = json.getJSONArray("reads")
        assertEquals(2, reads.length())
        val raws = (0 until reads.length()).map { reads.getJSONObject(it).getString("raw") }
        assertEquals(listOf("352593000000016", "SQW3RT5YU8P"), raws)
        assertEquals(1200L, reads.getJSONObject(1).getLong("t_ms"))
        assertEquals(4, reads.getJSONObject(1).getJSONArray("bbox").length())
        assertTrue(json.getString("scans_dir").endsWith("/scans"))
        assertEquals(0, json.getJSONArray("photos").length())
        assertTrue(json.has("device") && json.has("duration_ms"))
    }

    // 뒤로 가기도 목록을 잃지 않게 [완료]와 똑같이 돌려줘요.
    @Test fun back_returns_the_list_too() {
        val activity = launch()
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        activity.onBackPressedDispatcher.onBackPressed()
        idle()
        assertTrue(activity.isFinishing)
        val json = JSONObject(shadowOf(activity).resultIntent.getStringExtra(ScanJson.EXTRA_RESULT)!!)
        assertEquals("1234567", json.getJSONArray("phones").getJSONObject(0).getString("number"))
        // 닫힌 뒤에 늦게 온 영상 결과는 버려요(닫힌 화면에서 소리를 내다 앱이 꺼지지 않게)
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
    }

    // 바코드 엔진을 못 켜는 폰이면(라이브러리가 없음) 꺼지지 않고, 이유를 돌려주며 닫혀요.
    @Test fun a_phone_that_cannot_start_the_engine_gets_a_message_not_a_crash() {
        LiveScanActivity.engineFactory = { throw UnsatisfiedLinkError("libzxingcpp_android.so 없음") }
        val activity = launch()
        assertTrue(activity.isFinishing)
        val error = shadowOf(activity).resultIntent.getStringExtra(ScanJson.EXTRA_ERROR)
        assertTrue("$error", error!!.startsWith("바코드 읽는 기능을 시작하지 못했어요"))
    }

    // [목록]: 읽은 폰 전체가 뜨고, 줄을 누르면 고치기 창이 떠요.
    @Test fun the_list_shows_every_phone() {
        val activity = launch()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        button(root(activity), "목록").performClick()
        val list = dialog()
        val shown = texts(list.window!!.decorView)
        assertTrue("$shown", shown.contains("읽은 폰 2대"))
        assertTrue("$shown", shown.contains("아이폰 QW3RT5YU8P") && shown.contains("갤럭시 1234567"))
    }
}
