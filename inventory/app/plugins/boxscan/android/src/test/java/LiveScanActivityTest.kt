package kr.goodphone.boxscan

import android.app.Dialog
import android.content.DialogInterface
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.media.Image
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.camera.core.ImageInfo
import androidx.camera.core.ImageProxy
import androidx.core.graphics.ColorUtils
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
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
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowLog
import org.robolectric.shadows.ShadowSystemClock
import java.io.File
import java.nio.ByteBuffer
import java.time.Duration
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Semaphore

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
        // 0.0.13 흐름은 글씨 읽기 없이(플레이 서비스가 없는 폰처럼) 봐요. 라벨 글씨는 LiveTextTest에서 봐요.
        LiveScanActivity.textReaderFactory = { FakeTextReader(TextState.UNAVAILABLE) }
    }

    private val realWrite = ScanJson.write

    @After fun restore() {
        LiveScanActivity.engineFactory = { ZxingEngine() }
        LiveScanActivity.useCamera = true
        LiveScanActivity.textReaderFactory = { MlKitTextReader(it) }
        ScanJson.write = realWrite
        ScanJson.forgetUnwritten() // 파일에 못 적어 들고 있던 목록이 다음 시험으로 넘어가지 않게
    }

    /** 저장 공간이 없는 상황: 이 뒤로 파일 쓰기가 모두 실패해요. */
    private fun storageFull() {
        ScanJson.write = { _, _ -> throw java.io.IOException("가짜: 저장 공간이 없어요") }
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

    /** 아래 칸에 "목록을 폰에 적어 두지 못하고 있어요" 줄이 보이는지 */
    private fun unsavedShown(activity: LiveScanActivity): Boolean =
        find(root(activity), TextView::class.java) { it.text.toString() == LiveScanActivity.UNSAVED_TEXT }?.visibility == View.VISIBLE

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /** 저장 스레드의 일이 끝나 화면에 반영될 때까지 기다려요. */
    private fun waitUntil(what: String, done: () -> Boolean) {
        val until = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < until) {
            idle()
            if (done()) return
            Thread.sleep(20)
        }
        throw AssertionError("기다렸는데 안 됐어요: $what")
    }

    /** [완료]를 누르고, 화면이 닫히며 돌려준 결과(JSON)를 받아요. */
    private fun done(activity: LiveScanActivity): JSONObject {
        button(root(activity), "완료").performClick()
        waitUntil("화면이 닫힘") { activity.isFinishing }
        val data = shadowOf(activity).resultIntent
        assertNull(data.getStringExtra(ScanJson.EXTRA_ERROR))
        return JSONObject(ScanJson.readResult(data)!!.first)
    }

    /** 흰 바탕에 검은 막대들이 있는 사진 파일(앱의 사진 폴더에). */
    private fun photoFile(activity: LiveScanActivity, name: String, w: Int, h: Int, bars: List<Box>): File {
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        val canvas = Canvas(bmp)
        for (b in bars) canvas.drawRect(b.l, b.t, b.r, b.b, Paint().apply { color = Color.BLACK })
        return File(ScanJson.scansDir(activity), name).also { f -> f.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 92, it) } }
    }

    private fun isOutline(c: Int) = Color.green(c) > 150 && Color.red(c) < 110 && Color.blue(c) in 60..170
    private fun isWhite(c: Int) = Color.red(c) > 235 && Color.green(c) > 235 && Color.blue(c) > 235

    /** 방금 뜬 창(번호 넣기·지우기 확인). */
    private fun dialog(): AlertDialog {
        idle()
        val d: Dialog = ShadowDialog.getLatestDialog() ?: throw AssertionError("창이 안 떴어요")
        assertTrue(d.isShowing)
        return d as AlertDialog
    }

    /** 창 [d]의 글 [t]가 바탕에서 얼마나 또렷한지(명암비, 작은 글씨는 4.5부터 읽기 쉬워요). 바탕은 위로 올라가며 처음 만나는 색이고, 없으면 창의 바탕색이에요. */
    private fun contrast(d: AlertDialog, t: TextView): Double {
        val own = generateSequence<View>(t) { it.parent as? View }.mapNotNull { (it.background as? ColorDrawable)?.color }.firstOrNull { Color.alpha(it) == 255 }
        val under = own ?: TypedValue().also { assertTrue(d.context.theme.resolveAttribute(androidx.appcompat.R.attr.colorBackgroundFloating, it, true)) }.data
        return ColorUtils.calculateContrast(t.currentTextColor, under)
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
        for (label in listOf("1×", "2×", "3×", "손전등", "목록", "직접 넣기", "사진으로 읽기", "완료")) button(root(activity), label)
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
        assertTrue("$shown", shown.contains("모델 아직 모름 · 라벨 오른쪽 위 상품 바코드도 비춰 주세요")) // 어디서 읽었는지는 [목록]에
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

    // --- 모델·색상·용량(0.0.13): 번호 밑 줄에 이름표의 이름, 아니면 무엇을 하면 되는지 ---

    private fun modelsFile() = File(RuntimeEnvironment.getApplication().filesDir, "models.txt")

    /** 이름표 파일(화면이 뜰 때 읽어요). */
    private fun bookOf(vararg lines: String) = modelsFile().writeText(ModelBook.HEADER + "\n" + lines.joinToString("") { "$it\n" })

    private fun shownText(activity: LiveScanActivity, text: String): TextView? = find(root(activity), TextView::class.java) { it.text.toString() == text }

    @Test fun galaxy_code_shows_the_name_from_the_book() {
        bookOf("SMA175AA | 갤럭시 A17 |  | 128GB", "8806097679431 | 갤럭시 A17 | 그레이 | 128GB")
        val activity = launch()
        // 상품 바코드가 안 보여도 번호 바코드의 모델 코드로 이름이 나와요
        activity.onFrame(listOf(labelBar(FakeLabel.A17, "CODE_128", 500f, 600f)), 0.5f, LiveScanActivity.NUMBER)
        assertTrue(texts(root(activity)).contains("갤럭시 1112223"))
        val name = shownText(activity, "갤럭시 A17 128GB · 이름표")
        assertNotNull("${texts(root(activity))}", name)
        assertTrue("이름은 진한 글씨", name!!.typeface?.isBold == true)
        // 그 라벨의 상품 바코드가 정해지면 색상까지 나와요
        repeat(2) { activity.onFrame(galaxyLabel(), 0.5f, LiveScanActivity.NUMBER) }
        assertNotNull("${texts(root(activity))}", shownText(activity, "갤럭시 A17 그레이 128GB · 이름표"))
        // 갤럭시 번호를 손으로 고치면 다른 박스예요(번호에 검사 글자가 있어 잘못 읽힌 채 들어오지 않아요): 읽힌 라벨의 이름이 따라가지 않아요
        button(root(activity), "고치기").performClick()
        typeAndSave("1112224")
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("고쳤어요 (읽힌 번호 1112223)"))
        assertFalse("${texts(root(activity))}", texts(root(activity)).any { it.contains("갤럭시 A17") })
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1112224", phone.getString("number"))
        assertTrue(phone.isNull("code"))
        assertTrue(phone.isNull("gtin"))
    }

    @Test fun new_key_asks_to_name_it_after_done() {
        val activity = launch() // 이름표가 비어 있어요
        // 앱 표에 없는 모델의 코드(SMA186AA): 0.1.0부터 앱 표에 있는 코드(SMA175AA)는 ⑥ 모델 코드로 이름이 나와서 묻지 않아요
        activity.onFrame(galaxyLabel(FakeLabel.galaxy("SMA186AA1112223")), 0.5f, LiveScanActivity.NUMBER)
        val ask = shownText(activity, "처음 보는 모델 · [완료] 뒤에 이름을 한 번만 붙여 주세요")
        assertNotNull("${texts(root(activity))}", ask)
        assertFalse(ask!!.typeface?.isBold == true)
    }

    @Test fun iphone_gets_its_model_after_two_frames() {
        bookOf("0195951419190 | 아이폰 18 Pro | 실버 | 256GB")
        val activity = launch()
        activity.onFrame(iphoneLabel(), 0.5f, LiveScanActivity.NUMBER)
        assertTrue("한 장으로는 안 정해요", texts(root(activity)).contains("모델 아직 모름 · 라벨 오른쪽 위 상품 바코드도 비춰 주세요"))
        activity.onFrame(iphoneLabel(), 0.5f, LiveScanActivity.NUMBER) // 1초 쉬는 동안에도 표는 모여요
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("아이폰 18 Pro 실버 256GB · 이름표"))
    }

    @Test fun neighbour_product_barcode_is_not_taken() {
        bookOf("0195951419190 | 아이폰 18 Pro | 실버 | 256GB")
        val activity = launch()
        // 아이폰 두 박스의 라벨이 번호 바코드 길이의 4분의 1만 떨어져서, 위 박스의 상품 바코드가 두 번호의 칸에 다 걸려요
        val upper = labelBar(FakeLabel.IPHONE_A, "CODE_128", 500f, 600f)
        val lower = labelBar(FakeLabel.IPHONE_B, "CODE_128", 500f, 675f)
        val frame = listOf(upper, lower, labelPlaced(FakeLabel.UPC_A, "UPC_A", upper, 1.89f, -0.21f, 0.91f))
        repeat(3) {
            activity.onFrame(frame, 0.5f, LiveScanActivity.NUMBER)
            ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        }
        assertTrue(texts(root(activity)).contains("2대 · 아이폰 2 · 갤럭시 0"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("모델을 정하지 못했어요 · 옆 박스와 떨어뜨려 비춰 주세요"))
        val phones = done(activity).getJSONArray("phones")
        for (i in 0 until phones.length()) {
            assertTrue(phones.getJSONObject(i).isNull("gtin"))
            assertTrue(phones.getJSONObject(i).getBoolean("doubt"))
        }
    }

    @Test fun snapshot_photo_counts_twice() {
        bookOf("8806097679431 | 갤럭시 A17 | 그레이 | 128GB")
        val activity = launch()
        val photo = photoFile(activity, "photo-3.jpg", 1200, 900, emptyList())
        activity.onSnapshot(PhotoResult(1200, 900, galaxyLabel(), 10, listOf(2, 0)), photo, null)
        assertTrue("사진 한 장(2표)으로 정해져요: ${texts(root(activity))}", texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 이름표"))
    }

    @Test fun snapshot_of_a_listed_phone_fills_in_its_model() {
        bookOf("0195951419190 | 아이폰 18 Pro | 실버 | 256GB")
        val activity = launch()
        activity.onFrame(listOf(iphoneLabel()[0]), 0.5f, LiveScanActivity.NUMBER) // 번호 바코드만 보였어요
        assertTrue(texts(root(activity)).contains("모델 아직 모름 · 라벨 오른쪽 위 상품 바코드도 비춰 주세요"))
        // 새 폰이 없는 사진이어도, 이미 있는 폰의 모델이 정해지면 화면에 바로 나와요
        val photo = photoFile(activity, "photo-4.jpg", 1200, 900, emptyList())
        activity.onSnapshot(PhotoResult(1200, 900, iphoneLabel(), 10, listOf(2, 0)), photo, null)
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("아이폰 18 Pro 실버 256GB · 이름표"))
    }

    @Test fun result_json_carries_code_gtin_and_doubt() {
        val activity = launch()
        activity.onFrame(galaxyLabel(), 0.5f, LiveScanActivity.NUMBER)
        activity.onFrame(galaxyLabel(), 0.5f, LiveScanActivity.NUMBER)
        button(root(activity), "직접 넣기").performClick()
        typeAndSave("QW3RT5YU8X")
        val phones = done(activity).getJSONArray("phones")
        val galaxy = phones.getJSONObject(0)
        assertEquals("SMA175AA", galaxy.getString("code"))
        assertEquals(FakeLabel.EAN_A, galaxy.getString("gtin"))
        assertFalse(galaxy.getBoolean("doubt"))
        val manual = phones.getJSONObject(1)
        assertEquals("QW3RT5YU8X", manual.getString("number"))
        assertTrue(manual.isNull("code"))
        assertTrue(manual.isNull("gtin"))
        assertFalse(manual.getBoolean("doubt"))
    }

    @Test fun product_barcode_on_two_model_codes_is_left_out() {
        // 완성본: 한 상품 바코드가 모델 코드가 다른 두 박스에 붙었으면 한 박스에는 옆 박스 것이 붙은 거예요. 어느 박스 것인지 몰라서 두 박스 모두에서 빼요:
        // 사장님 이름표에 그 상품 바코드의 이름(그레이)이 있어도 블랙 코드 박스에 안 붙이고, 결과에도 안 실어요(이름 붙이기·서버의 열쇠는 모델 코드예요)
        bookOf("8806097679431 | 갤럭시 A17 | 그레이 | 128GB")
        val activity = launch()
        val grey = galaxyLabel()
        val black = galaxyLabel(line = FakeLabel.galaxy("SMA175AK4445556"))
        repeat(2) { activity.onFrame(grey, 0.5f, LiveScanActivity.NUMBER) }
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100)) // 한 대를 넣은 뒤 1초는 다음 폰을 안 넣어요
        repeat(2) { activity.onFrame(black, 0.5f, LiveScanActivity.NUMBER) }
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 A17 블랙 128GB · 모델 코드"))
        button(root(activity), "목록").performClick()
        val rows = texts(dialog().window!!.decorView)
        assertTrue("$rows", rows.any { it.startsWith("갤럭시 A17 블랙 128GB") })
        assertEquals("$rows", 1, rows.count { it.startsWith("갤럭시 A17 그레이 128GB") })
        dialog().dismiss()
        val phones = done(activity).getJSONArray("phones")
        assertEquals(listOf("SMA175AA", "SMA175AK"), (0 until 2).map { phones.getJSONObject(it).getString("code") })
        for (i in 0 until 2) {
            assertTrue(phones.getJSONObject(i).isNull("gtin"))
            assertFalse(phones.getJSONObject(i).getBoolean("label_doubt"))
        }
    }

    @Test fun deciding_a_model_writes_the_draft_again() {
        val activity = launch()
        activity.onFrame(iphoneLabel(), 0.5f, LiveScanActivity.NUMBER)
        saved(activity)
        assertTrue(JSONObject(draftFile(activity).readText()).getJSONArray("phones").getJSONObject(0).isNull("gtin"))
        activity.onFrame(iphoneLabel(), 0.5f, LiveScanActivity.NUMBER) // 둘째 표: 정해져요(목록은 그대로)
        saved(activity)
        assertEquals("0195951419190", JSONObject(draftFile(activity).readText()).getJSONArray("phones").getJSONObject(0).getString("gtin"))
    }

    @Test fun list_rows_show_the_model() {
        bookOf("0195951419190 | 아이폰 18 Pro | 실버 | 256GB")
        val activity = launch()
        activity.onFrame(iphoneLabel(), 0.5f, LiveScanActivity.NUMBER)
        activity.onFrame(iphoneLabel(), 0.5f, LiveScanActivity.NUMBER)
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(labelBar(FakeLabel.A17, "CODE_128", 500f, 600f)), 0.5f, LiveScanActivity.NUMBER)
        button(root(activity), "목록").performClick()
        val rows = texts(dialog().window!!.decorView)
        assertTrue("$rows", rows.contains("아이폰 18 Pro 실버 256GB · ${FakeLabel.IPHONE_A}에서 읽음"))
        // 이름표에 없는 A17 코드도 앱 표로 이름이 나와요(0.1.0 ⑥ 모델 코드)
        assertTrue("$rows", rows.contains("갤럭시 A17 그레이 128GB · ${FakeLabel.A17}에서 읽음"))
    }

    @Test fun manual_phone_does_not_ask_for_the_product_barcode() {
        val activity = launch()
        button(root(activity), "직접 넣기").performClick()
        typeAndSave("1234567")
        val shown = texts(root(activity))
        assertTrue("$shown", shown.contains("직접 넣었어요"))
        assertFalse("$shown", shown.any { it.startsWith("모델 아직 모름") })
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
        // 고치기 전 번호는 다시 비춰도 자동으로 안 들어가요
        ShadowSystemClock.advanceBy(Duration.ofMillis(2000))
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        assertTrue(texts(root(activity)).contains("1대 · 아이폰 1 · 갤럭시 0"))
        assertEquals("지운 번호예요(QW3RT5YU8P) · 넣으려면 [직접 넣기]", overlay(activity).statusText)
        assertEquals("/scans/label-QW3RT5YU8P-1.jpg", done(activity).getJSONArray("phones").getJSONObject(0).getString("photo"))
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
        // 지우기 전에 읽힌 그 번호의 모델 코드(SMA175AA)로 앱 표 이름이 나와요(0.1.0 ⑥ 모델 코드)
        assertTrue("$shown", shown.contains("직접 넣었어요 · 갤럭시 A17 그레이 128GB · 모델 코드"))
        assertTrue("$shown", shown.contains("1대 · 아이폰 0 · 갤럭시 1"))
    }

    // 직접 넣은 번호의 사진에는 띠에 "직접 넣음 · 그 번호"가 적혀 있어요. 그 번호를 고치면 사진을 버리지 않고(손으로 넣은 번호는 라벨 사진이 있어야
    // 입고가 등록돼요, 최종 점검 APPSCAN-1), 같은 사진 아래에 "고쳐 넣음 · 고친 번호"를 한 줄 더 적어서 고친 번호에 붙여요.
    // 읽힌 번호를 고친 경우는 글에 "읽힌 번호 …"가 같이 나가서 그 사진 그대로예요.
    @Test fun the_photo_of_a_hand_typed_number_is_stamped_again_after_a_correction() {
        val activity = launch()
        val bar = barInGuide(activity, 0.5f)
        typeByHand(activity, bar, "1234567")
        val old = File(activity.evidence.pathOf("1234567")!!) // 직접 넣은 순간의 라벨 사진
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        assertTrue(texts(root(activity)).contains("갤럭시 1234568"))
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1234568", phone.getString("number"))
        assertEquals("직접", phone.getString("source"))
        assertFalse("고친 번호에도 라벨 사진이 있어야 해요", phone.isNull("photo"))
        val photo = File(phone.getString("photo"))
        assertTrue("$photo", photo.isFile && photo.name.startsWith("label-1234568-") && photo.parentFile == ScanJson.scansDir(activity))
        // 그 박스의 사진은 그대로이고, 맨 아래에 고친 번호를 적은 띠가 더 붙어요(틀린 번호만 적힌 사진은 붙이지 않아요)
        val before = BitmapFactory.decodeFile(old.absolutePath)
        val after = BitmapFactory.decodeFile(photo.absolutePath)
        assertEquals(before.width, after.width)
        assertTrue("띠가 더 붙어요: ${before.height} → ${after.height}", after.height > before.height)
        assertTrue("라벨의 막대", shows(activity, photo.absolutePath, bar))
        assertTrue("새 띠", Color.red(after.getPixel(3, after.height - 3)) < 60)
        // 새 띠에 적힌 번호는 고친 번호예요: 앞 사진에 그 글을 적어 만든 사진과 바이트까지 같아요
        val want = File(ScanJson.scansDir(activity), "want.jpg")
        assertTrue(EvidenceMaker.saveLabel(EvidencePiece(PhotoDecoder.preview(old, 1600)!!, 0f, 0f), emptyList(), null, "고쳐 넣음 · 갤럭시 1234568", want))
        assertArrayEquals("띠의 번호", want.readBytes(), photo.readBytes())
    }

    // 잘못 넣은 번호가 진짜인 옆 박스를 네모에 비추면("이미 목록에 있어요") 그 번호의 사진은 옆 박스 것으로 바뀌어요. 그 뒤에 고쳐도 고친 번호에는
    // 직접 넣은 그 박스의 사진이 붙어요(고친 코드 검토에서 찾음: 옆 박스 사진에 "고쳐 넣음"을 적어 붙이고 있었어요).
    @Test fun a_corrected_hand_typed_number_keeps_its_own_box_after_the_next_box_was_scanned() {
        val engine = ScriptedEngine()
        LiveScanActivity.engineFactory = { engine }
        val activity = launch()
        val mine = barInGuide(activity, 0.25f) // 안 읽히는 박스(진짜 번호 1234568)
        val next = barInGuide(activity, 0.75f) // 옆 박스(진짜 번호 1234567)
        typeByHand(activity, mine, "1234567") // 끝자리를 틀려서 옆 박스의 번호를 넣었어요
        val typed = activity.evidence.pathOf("1234567")!!
        ShadowSystemClock.advanceBy(Duration.ofMillis(3000))
        Thread.sleep(5) // 파일 이름(시각)이 달라지게
        engine.next = listOf(galaxy.copy(box = next))
        activity.analyze(Frame(next, true))
        settle(activity)
        assertEquals("이미 목록에 있어요 · 갤럭시 1234567", overlay(activity).statusText)
        assertTrue("시험 전제: 그 번호의 사진이 옆 박스 것으로 바뀌어요", activity.evidence.pathOf("1234567") != typed && shows(activity, activity.evidence.pathOf("1234567")!!, next))
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        typeByHand(activity, next, "1234567") // 고치기 전 번호는 자동으로 안 들어가서 옆 박스도 직접 넣어요
        val phones = done(activity).getJSONArray("phones")
        assertEquals(listOf("1234568", "1234567"), (0 until phones.length()).map { phones.getJSONObject(it).getString("number") })
        val corrected = phones.getJSONObject(0).getString("photo")
        assertTrue("고친 번호의 사진은 직접 넣은 그 박스예요", shows(activity, corrected, mine))
        assertFalse("옆 박스가 아니에요", shows(activity, corrected, next))
        assertTrue("옆 박스의 번호에는 옆 박스 사진", shows(activity, phones.getJSONObject(1).getString("photo"), next))
    }

    // 넣은 번호에 이미 바코드로 읽힌 옆 박스의 사진이 있어도(한 대를 넣고 쉬는 1초나 번호를 넣는 창이 떠 있는 동안에도 읽힌 번호의 사진은 남겨요)
    // 직접 넣은 순간의 화면을 버리지 않아요: 고치면 그 화면에서 사진을 만들어요.
    @Test fun a_corrected_hand_typed_number_keeps_its_own_box_when_the_typed_number_already_had_a_photo() {
        val activity = launch()
        val mine = barInGuide(activity, 0.25f)
        val next = photoFile(activity, "label-1234567-1.jpg", 480, 300, emptyList()) // 먼저 읽힌 옆 박스(진짜 번호 1234567)
        activity.evidence.put("1234567", next.absolutePath, inGuide = true)
        typeByHand(activity, mine, "1234567")
        assertEquals("바코드로 읽힌 사진은 그대로 둬요", next.absolutePath, activity.evidence.pathOf("1234567"))
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertFalse("고친 번호에도 라벨 사진이 있어야 해요", phone.isNull("photo"))
        assertTrue("고친 번호의 사진은 직접 넣은 그 박스예요", shows(activity, phone.getString("photo"), mine))
    }

    // 잘못 넣은 번호를 고치거나 지운 뒤 그 번호가 진짜인 박스에 다시 직접 넣으면(자동으로는 안 들어가는 번호예요) 새로 잡은 화면이 그 번호의 사진이에요.
    // 앞 박스의 사진이 남아 있으면 번호와 사진이 서로 다른 박스예요. 그 번호도 틀려서 또 고치면 이 박스의 사진이 따라가요.
    @Test fun a_number_typed_again_for_another_box_takes_the_new_picture() {
        for (how in listOf("고치기", "지우기")) {
            val activity = launch()
            val first = barInGuide(activity, 0.25f)
            val second = barInGuide(activity, 0.75f)
            typeByHand(activity, first, "1234567")
            button(root(activity), how).performClick()
            if (how == "고치기") typeAndSave("1234568") else dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
            settle(activity)
            Thread.sleep(5) // 파일 이름(시각)이 달라지게
            typeByHand(activity, second, "1234567")
            val again = activity.evidence.pathOf("1234567")!!
            assertTrue("$how 뒤 다시 넣은 박스의 사진", shows(activity, again, second) && !shows(activity, again, first))
            button(root(activity), "고치기").performClick()
            typeAndSave("1234569")
            val phones = done(activity).getJSONArray("phones")
            val last = phones.getJSONObject(phones.length() - 1)
            assertEquals("1234569", last.getString("number"))
            val photo = last.getString("photo")
            assertTrue("$how 또 고친 번호의 사진", shows(activity, photo, second) && !shows(activity, photo, first))
            if (how == "고치기") assertTrue("앞 박스는 그대로", shows(activity, phones.getJSONObject(0).getString("photo"), first))
        }
    }

    // 고친 번호가 앞서 다른 박스에 잘못 넣었던 번호여도, 그 다른 박스의 사진이 아니라 이 박스의 사진이 붙어요.
    @Test fun a_correction_to_a_number_once_typed_for_another_box_takes_its_own_picture() {
        val activity = launch()
        val other = barInGuide(activity, 0.25f)
        val mine = barInGuide(activity, 0.75f)
        typeByHand(activity, other, "1234568")
        button(root(activity), "고치기").performClick()
        typeAndSave("1234569")
        typeByHand(activity, mine, "1234567")
        Thread.sleep(5) // 파일 이름(시각)이 달라지게
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        val phones = done(activity).getJSONArray("phones")
        assertEquals(listOf("1234569", "1234568"), (0 until phones.length()).map { phones.getJSONObject(it).getString("number") })
        assertTrue(shows(activity, phones.getJSONObject(0).getString("photo"), other))
        val photo = phones.getJSONObject(1).getString("photo")
        assertTrue("이 박스의 사진", shows(activity, photo, mine) && !shows(activity, photo, other))
    }

    // 고친 번호도 틀려서 또 고치면 그 박스의 사진이 끝까지 따라가요.
    @Test fun a_hand_typed_number_corrected_twice_still_has_its_photo() {
        val activity = launch()
        val bar = barInGuide(activity, 0.25f)
        typeByHand(activity, bar, "1234567")
        for (number in listOf("1234568", "1234569")) {
            button(root(activity), "고치기").performClick()
            typeAndSave(number)
        }
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1234569", phone.getString("number"))
        assertTrue(File(phone.getString("photo")).name.startsWith("label-1234569-"))
        assertTrue(shows(activity, phone.getString("photo"), bar))
    }

    // 화면을 못 잡은 채 넣은 번호(영상이 아직 안 왔을 때)를 고치면, 앞서 같은 번호를 넣었던 다른 박스의 사진을 빌려 오지 않아요(사진 없음이 맞아요).
    @Test fun a_correction_never_borrows_the_picture_of_another_box() {
        val activity = launch()
        typeByHand(activity, barInGuide(activity, 0.25f), "1234567")
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        button(root(activity), "직접 넣기").performClick()
        typeAndSave("1234567")
        button(root(activity), "고치기").performClick()
        typeAndSave("1234569")
        val phones = done(activity).getJSONArray("phones")
        assertEquals(listOf("1234568", "1234569"), (0 until phones.length()).map { phones.getJSONObject(it).getString("number") })
        assertFalse(phones.getJSONObject(0).isNull("photo"))
        assertTrue("다른 박스의 사진이에요", phones.getJSONObject(1).isNull("photo"))
    }

    // 고치거나 지운 번호를 다른 박스에 다시 직접 넣을 때 화면을 못 잡으면(사진을 찍는 중이라 영상이 안 와요) 사진 없음이 맞아요. 그 번호에 앞 박스의
    // 화면이 남아 있으면 번호와 사진이 서로 다른 박스인데도 말없이 등록돼요(고친 코드 검토에서 찾음). 사진이 없으면 등록할 때 다시 찍으라고 알려 줘요.
    @Test fun a_number_typed_again_without_a_picture_does_not_keep_the_picture_of_another_box() {
        for (how in listOf("고치기", "지우기")) {
            val activity = launch()
            typeByHand(activity, barInGuide(activity, 0.25f), "1234567")
            button(root(activity), how).performClick()
            if (how == "고치기") typeAndSave("1234568") else dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
            settle(activity)
            button(root(activity), "직접 넣기").performClick()
            typeAndSave("1234567")
            val phones = done(activity).getJSONArray("phones")
            val last = phones.getJSONObject(phones.length() - 1)
            assertEquals("1234567", last.getString("number"))
            assertTrue("$how 뒤 다시 넣은 번호에 앞 박스의 사진이 남았어요", last.isNull("photo"))
            if (how == "고치기") assertFalse("앞 박스의 사진은 그대로", phones.getJSONObject(0).isNull("photo"))
        }
    }

    // 화면은 잡았는데 사진 파일을 못 만들었을 때도(저장 공간이 없음) 앞 박스의 화면을 남겨 두지 않아요.
    @Test fun a_picture_that_could_not_be_saved_does_not_leave_the_picture_of_another_box() {
        val activity = launch()
        typeByHand(activity, barInGuide(activity, 0.25f), "1234567")
        button(root(activity), "지우기").performClick()
        dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 저장하기 전에 사진 폴더를 치워 둬요
        button(root(activity), "직접 넣기").performClick()
        activity.analyze(Frame(barInGuide(activity, 0.75f), true))
        typeAndSave("1234567")
        val scans = ScanJson.scansDir(activity)
        val away = File(scans.parentFile, "scans-away")
        assertTrue(scans.renameTo(away))
        gate.countDown()
        settle(activity)
        assertTrue(away.renameTo(scans))
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1234567", phone.getString("number"))
        assertTrue("다른 박스의 사진이에요", phone.isNull("photo"))
    }

    // 이 박스의 사진이 없는데(화면을 못 잡았거나 사진 파일을 못 열어요) 앞서 다른 박스에 넣었던 번호로 고쳐도, 그 번호에 남아 있던 다른 박스의 사진이 붙지 않아요.
    @Test fun a_correction_without_its_own_picture_does_not_take_one_left_by_another_box() {
        for (why in listOf("화면을 못 잡음", "사진을 못 엶")) {
            val activity = launch()
            typeByHand(activity, barInGuide(activity, 0.25f), "1234568")
            button(root(activity), "고치기").performClick()
            typeAndSave("1234569")
            if (why == "화면을 못 잡음") {
                button(root(activity), "직접 넣기").performClick()
                typeAndSave("1234567")
            } else {
                typeByHand(activity, barInGuide(activity, 0.75f), "1234567")
                assertTrue(File(activity.evidence.pathOf("1234567")!!).delete())
            }
            button(root(activity), "고치기").performClick()
            typeAndSave("1234568")
            val phones = done(activity).getJSONArray("phones")
            assertEquals(listOf("1234569", "1234568"), (0 until phones.length()).map { phones.getJSONObject(it).getString("number") })
            assertFalse(phones.getJSONObject(0).isNull("photo"))
            assertTrue("$why: 다른 박스의 사진이에요", phones.getJSONObject(1).isNull("photo"))
        }
    }

    // 읽힌 번호를, 앞서 다른 박스에 직접 넣었던 번호로 고쳐도 읽힌 그 박스의 사진이 따라가요. [사진으로 읽기]로 읽은 번호의 사진은 닫을 때 만들어서
    // 고치는 순간에는 아직 없지만, 그때도 다른 박스의 사진이 남지 않고 닫을 때 만든 이 박스의 사진이 붙어요.
    @Test fun a_corrected_read_number_takes_its_own_picture_not_one_typed_for_another_box() {
        for (how in listOf("영상", "사진으로 읽기")) {
            val engine = ScriptedEngine()
            LiveScanActivity.engineFactory = { engine }
            val activity = launch()
            val other = barInGuide(activity, 0.25f)
            val mine = barInGuide(activity, 0.75f)
            typeByHand(activity, other, "1234568")
            button(root(activity), "고치기").performClick()
            typeAndSave("1234569")
            settle(activity)
            if (how == "영상") {
                ShadowSystemClock.advanceBy(Duration.ofMillis(3000))
                engine.next = listOf(galaxy.copy(box = mine))
                activity.analyze(Frame(mine, true))
                settle(activity)
            } else {
                val bar = Box(300f, 450f, 900f, 490f)
                val photo = photoFile(activity, "photo-1.jpg", 1200, 900, listOf(bar))
                activity.onSnapshot(PhotoResult(1200, 900, listOf(galaxy.copy(box = bar)), 10, listOf(1, 0)), photo, null)
            }
            assertTrue("시험 전제: 읽혀서 들어갔어요", texts(root(activity)).contains("갤럭시 1234567"))
            button(root(activity), "고치기").performClick()
            typeAndSave("1234568")
            val phones = done(activity).getJSONArray("phones")
            assertEquals(listOf("1234569", "1234568"), (0 until phones.length()).map { phones.getJSONObject(it).getString("number") })
            assertTrue("직접 넣은 박스의 사진은 그대로", shows(activity, phones.getJSONObject(0).getString("photo"), other))
            val photo = phones.getJSONObject(1).getString("photo")
            if (how == "영상") assertTrue("읽힌 그 박스의 사진", shows(activity, photo, mine) && !shows(activity, photo, other))
            else assertEquals("읽힌 그 사진", "marked-photo-1.jpg", File(photo).name)
        }
    }

    // 네모 밖에서 읽힌 번호를 옆 박스의 번호로 잘못 고친 뒤 그 옆 박스를 네모에 비추면, 그 번호의 사진은 옆 박스 것으로 바뀌어요.
    // 그 뒤에 제대로 고치면 처음에 읽힌 번호의 사진(이 박스)이 붙어요.
    @Test fun a_read_number_corrected_twice_keeps_its_own_box_after_the_next_box_was_scanned() {
        val engine = ScriptedEngine()
        LiveScanActivity.engineFactory = { engine }
        val activity = launch()
        val low = Box(60f, 600f, 420f, 620f) // 영상 맨 아래쪽(네모 밖)
        engine.next = listOf("SMA175AA7654321".let { RawRead(it + check43(it), "CODE_128", low) })
        activity.analyze(Frame(low, true))
        settle(activity)
        val own = activity.evidence.pathOf("7654321")!!
        button(root(activity), "고치기").performClick()
        typeAndSave("1234567")
        val next = barInGuide(activity, 0.5f)
        ShadowSystemClock.advanceBy(Duration.ofMillis(3000))
        engine.next = listOf(galaxy.copy(box = next))
        activity.analyze(Frame(next, true))
        settle(activity)
        assertTrue("시험 전제: 그 번호의 사진이 옆 박스 것으로 바뀌어요", activity.evidence.pathOf("1234567") != own)
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1234568", phone.getString("number"))
        assertEquals("이 박스의 사진", own, phone.getString("photo"))
    }

    // 줄을 잘못 골라 읽힌 번호를 옆 박스의 번호로 고쳤다가 되돌리거나 지우면, 옆 박스의 번호는 이제 자동으로 안 들어가서 직접 넣어요.
    // 그 번호에 앞 박스의 라벨 사진이 남지 않고, 직접 넣은 순간의 옆 박스가 붙어요(화면을 못 잡았으면 사진 없음).
    @Test fun a_number_typed_after_a_mistaken_correction_does_not_keep_the_picture_of_the_first_box() {
        for (how in listOf("고치기", "지우기")) for (caught in listOf(true, false)) {
            val engine = ScriptedEngine()
            LiveScanActivity.engineFactory = { engine }
            val activity = launch()
            val first = barInGuide(activity, 0.25f)
            val next = barInGuide(activity, 0.75f)
            engine.next = listOf(galaxy.copy(box = first))
            activity.analyze(Frame(first, true))
            settle(activity)
            engine.next = emptyList()
            button(root(activity), "고치기").performClick()
            typeAndSave("1234568") // 옆 박스의 번호를 이 줄에 넣었어요
            button(root(activity), how).performClick()
            if (how == "고치기") typeAndSave("1234567") else dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
            settle(activity)
            if (caught) typeByHand(activity, next, "1234568") else {
                button(root(activity), "직접 넣기").performClick()
                typeAndSave("1234568")
            }
            val phones = done(activity).getJSONArray("phones")
            val typed = phones.getJSONObject(phones.length() - 1)
            assertEquals("1234568", typed.getString("number"))
            if (caught) assertTrue("$how 뒤 직접 넣은 번호의 사진은 옆 박스예요", shows(activity, typed.getString("photo"), next) && !shows(activity, typed.getString("photo"), first))
            else assertTrue("$how 뒤 직접 넣은 번호에 앞 박스의 사진이 남았어요", typed.isNull("photo"))
            if (how == "고치기") assertTrue("앞 박스는 그대로", shows(activity, phones.getJSONObject(0).getString("photo"), first))
        }
    }

    // 고친 번호가 바코드로 읽힌 적이 있으면 그 사진이 그 번호의 박스예요: 읽힌 번호의 사진보다 먼저 써요.
    @Test fun a_corrected_number_that_was_read_before_keeps_its_own_label_picture() {
        val activity = launch()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        activity.evidence.put("QW3RT5YU8P", "/scans/label-QW3RT5YU8P-1.jpg")
        activity.evidence.put("QW3RT5YU8X", "/scans/label-QW3RT5YU8X-1.jpg")
        button(root(activity), "고치기").performClick()
        typeAndSave("QW3RT5YU8X")
        assertEquals("/scans/label-QW3RT5YU8X-1.jpg", done(activity).getJSONArray("phones").getJSONObject(0).getString("photo"))
    }

    // 직접 넣은 순간의 화면이 아직 저장되는 중에 바로 고쳐도 사진을 잃지 않아요(저장 스레드는 맡긴 순서대로 하나씩 해요).
    @Test fun a_correction_right_after_typing_keeps_the_picture_that_is_still_being_saved() {
        val activity = launch()
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 저장 스레드가 다른 일로 바쁜 중
        button(root(activity), "직접 넣기").performClick()
        activity.analyze(Frame(Box(100f, 300f, 380f, 320f), true)) // 번호를 넣는 동안의 화면
        typeAndSave("1234567")
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        assertNull("아직 저장하기 전이에요", activity.evidence.pathOf("1234567"))
        gate.countDown()
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1234568", phone.getString("number"))
        assertFalse("고친 번호에도 라벨 사진이 있어야 해요", phone.isNull("photo"))
        val photo = File(phone.getString("photo"))
        assertTrue("$photo", photo.isFile && photo.name.startsWith("label-1234568-"))
    }

    // 고쳤다가 처음 번호로 되돌리면 처음 사진 그대로예요(이 박스의 처음 사진이 붙어 있는 번호에는 새로 만들지 않아요).
    @Test fun correcting_a_hand_typed_number_back_keeps_its_first_photo() {
        val activity = launch()
        typeByHand(activity, barInGuide(activity, 0.5f), "1234567")
        val first = activity.evidence.pathOf("1234567")!!
        for (number in listOf("1234568", "1234567")) {
            button(root(activity), "고치기").performClick()
            typeAndSave(number)
        }
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1234567", phone.getString("number"))
        assertEquals(first, phone.getString("photo"))
    }

    // 고치기 전 번호의 사진을 못 열면(지워졌거나 깨짐) 사진 없이 둬요: 틀린 번호만 적힌 사진을 대신 붙이지 않고, 화면도 꺼지지 않아요.
    @Test fun a_corrected_hand_typed_number_has_no_photo_when_the_old_one_cannot_be_opened() {
        val activity = launch()
        typeByHand(activity, barInGuide(activity, 0.5f), "1234567")
        assertTrue(File(activity.evidence.pathOf("1234567")!!).delete())
        button(root(activity), "고치기").performClick()
        typeAndSave("1234568")
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("1234568", phone.getString("number"))
        assertTrue(phone.isNull("photo"))
    }

    @Test fun done_returns_the_list_the_reads_and_the_label_photos() {
        val activity = launch()
        activity.onFrame(listOf(imei, iphone), 0.5f, LiveScanActivity.NUMBER)
        activity.evidence.put("QW3RT5YU8P", "/scans/label-QW3RT5YU8P-1.jpg")
        button(root(activity), "직접 넣기").performClick()
        typeAndSave("7654321")
        val json = done(activity)
        val phones = json.getJSONArray("phones")
        assertEquals(2, phones.length())
        val first = phones.getJSONObject(0)
        assertEquals("아이폰", first.getString("brand"))
        assertEquals("QW3RT5YU8P", first.getString("number"))
        assertEquals("자동", first.getString("source"))
        assertEquals("SQW3RT5YU8P", first.getString("raw"))
        assertEquals("CODE_128", first.getString("format"))
        assertEquals(false, first.getBoolean("self_dist"))
        assertEquals("/scans/label-QW3RT5YU8P-1.jpg", first.getString("photo"))
        val second = phones.getJSONObject(1)
        assertEquals("갤럭시", second.getString("brand"))
        assertEquals("7654321", second.getString("number"))
        assertEquals("직접", second.getString("source"))
        assertTrue(second.isNull("photo")) // 카메라가 꺼져 있어서 남긴 화면이 없어요
        assertTrue(second.isNull("raw"))
        assertTrue(second.isNull("format"))
        assertEquals(false, second.getBoolean("self_dist"))
        // 덩치 큰 자료를 뺀 결과에도 폰마다의 format·self_dist는 남아요
        val slim = ScanJson.slim(JSONObject(json.toString())).getJSONArray("phones")
        assertEquals("CODE_128", slim.getJSONObject(0).getString("format"))
        assertTrue(slim.getJSONObject(1).isNull("format"))
        assertEquals(false, slim.getJSONObject(0).getBoolean("self_dist"))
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
        waitUntil("화면이 닫힘") { activity.isFinishing }
        val json = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
        assertEquals("1234567", json.getJSONArray("phones").getJSONObject(0).getString("number"))
        // 닫힌 뒤에 늦게 온 영상 결과는 버려요(닫힌 화면에서 소리를 내다 앱이 꺼지지 않게)
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
    }

    // 바코드 엔진을 못 켜는 폰이면(라이브러리가 없음) 꺼지지 않고, 이유를 돌려주며 닫혀요.
    @Test fun a_phone_that_cannot_start_the_engine_gets_a_message_not_a_crash() {
        LiveScanActivity.engineFactory = { throw UnsatisfiedLinkError("libzxingcpp_android.so 없음") }
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        assertTrue(activity.isFinishing)
        val error = shadowOf(activity).resultIntent.getStringExtra(ScanJson.EXTRA_ERROR)
        assertTrue("$error", error!!.startsWith("바코드 읽는 기능을 시작하지 못했어요"))
        controller.pause().stop().destroy() // 화면을 만들기 전에 닫혔어도, 사라질 때 꺼지지 않아요
    }

    // 화면이 사라질 때(완료 뒤, 또는 마무리 창이 떠 있는 채로 시스템이 닫을 때) 꺼지지 않고 창을 치워요.
    @Test fun the_screen_can_be_destroyed_at_any_point() {
        val normal = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        normal.get().onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        normal.pause().stop().destroy()

        val closing = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = closing.get()
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 저장 스레드가 바빠서 마무리 창이 떠 있는 상태
        button(root(activity), "완료").performClick()
        idle()
        val waiting = dialog()
        closing.pause().stop().destroy()
        assertFalse("마무리 창이 남지 않아요", waiting.isShowing)
        gate.countDown()
        idle()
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
        // 이 화면의 창은 어두운 바탕이에요. 목록 글씨는 짙은 색이라, 밝은 바탕을 깔지 않으면 번호와 ✕가 거의 안 보여요(설치 전 최종 점검 ANDREAL-4)
        for (text in listOf("아이폰 QW3RT5YU8P", "갤럭시 1234567", "✕", "읽은 폰 2대", "닫기")) {
            val ratio = contrast(list, find(list.window!!.decorView, TextView::class.java) { it.text.toString() == text }!!)
            assertTrue("'$text' 글씨가 바탕에서 잘 안 보여요: 명암비 $ratio", ratio >= 4.5)
        }
    }

    // 스무 대 넘게 찍으면 [목록]이 한 화면에 다 안 들어가요. 줄이 딱 떨어지면 잘린 줄도 없어서, 아래에 더 있다는 표시는 오른쪽 막대뿐이에요.
    // 막대 색은 테마에서 와요: 어두운 테마의 흰 막대를 흰 바탕에 그리면 안 보여서, 목록이 거기서 끝난 줄 알아요(설치 전 최종 점검 ANDREAL-4 검토)
    @Test fun a_long_list_shows_its_scroll_bar() {
        val activity = launch()
        for (i in 1..25) {
            val body = "SMA175AA%07d".format(1000000 + i)
            activity.onFrame(listOf(RawRead(body + check43(body), "CODE_128", Box(100f, 500f, 420f, 530f), 2400)), 0.5f, LiveScanActivity.NUMBER)
            ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        }
        button(root(activity), "목록").performClick()
        val shown = dialog().window!!.decorView
        assertTrue("${texts(shown)}", texts(shown).contains("읽은 폰 25대"))
        val list = find(shown, ScrollView::class.java)!!
        assertTrue("목록이 한 화면보다 길어야 막대를 볼 수 있어요", list.canScrollVertically(1))
        val shot = Bitmap.createBitmap(list.width, list.height, Bitmap.Config.ARGB_8888).also { list.draw(Canvas(it)) }
        // 오른쪽 끝 4dp에는 막대만 그려져요(글과 ✕는 더 안쪽이에요): 막대가 있는 곳과 없는 곳의 밝기가 눈에 띄게 달라야 해요
        val x = list.width - (2 * list.resources.displayMetrics.density).toInt()
        val light = (0 until list.height).map { ColorUtils.calculateLuminance(shot.getPixel(x, it)) }
        val ratio = (light.max() + 0.05) / (light.min() + 0.05)
        assertTrue("[목록]의 오른쪽 막대가 바탕에서 안 보여요: 명암비 $ratio", ratio >= 1.5)
    }

    // --- [완료]는 하던 일을 마저 하고 닫아요(검토에서 찾음: 바로 닫으면 읽던 사진의 번호와 저장 중인 라벨 사진이 말없이 빠져요) ---

    @Test fun done_waits_for_label_pictures_that_are_still_being_saved() {
        val activity = launch()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 저장 스레드가 다른 일로 바쁜 중
        activity.photoWorker.execute { activity.evidence.put("QW3RT5YU8P", "/scans/label-QW3RT5YU8P-1.jpg") } // 그 뒤에 줄 선 라벨 사진 저장
        button(root(activity), "완료").performClick()
        idle()
        assertFalse("저장이 끝나기 전에는 닫지 않아요", activity.isFinishing)
        assertTrue(texts(dialog().window!!.decorView).any { it.contains("마무리하는 중") })
        // 마무리하는 동안에는 한 번 더 눌러도, 새 번호가 읽혀도 달라지지 않아요
        ShadowSystemClock.advanceBy(Duration.ofMillis(2000))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        gate.countDown()
        waitUntil("화면이 닫힘") { activity.isFinishing }
        val phones = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first).getJSONArray("phones")
        assertEquals(1, phones.length())
        assertEquals("/scans/label-QW3RT5YU8P-1.jpg", phones.getJSONObject(0).getString("photo"))
    }

    @Test fun done_during_a_photo_read_waits_for_the_photo_and_keeps_its_numbers() {
        val activity = launch()
        activity.snapshotBusy = true // [사진으로 읽기]를 눌러 사진을 읽는 중
        button(root(activity), "완료").performClick()
        idle()
        assertFalse(activity.isFinishing)
        assertTrue(texts(dialog().window!!.decorView).any { it.contains("사진을 다 읽으면 닫을게요") })
        // 사진 읽기가 끝났어요: 갤럭시 한 대
        val bar = Box(300f, 450f, 900f, 490f)
        val photo = photoFile(activity, "photo-1.jpg", 1200, 900, listOf(bar))
        activity.onSnapshot(PhotoResult(1200, 900, listOf(galaxy.copy(box = bar)), 10, listOf(1, 0)), photo, null)
        waitUntil("화면이 닫힘") { activity.isFinishing }
        val json = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
        val phone = json.getJSONArray("phones").getJSONObject(0)
        assertEquals("1234567", phone.getString("number"))
        assertEquals("사진", phone.getString("source"))
        val copy = File(phone.getString("photo"))
        assertTrue(copy.isFile && copy.name == "marked-photo-1.jpg")
        assertEquals(listOf(photo.absolutePath), (0 until json.getJSONArray("photos").length()).map { json.getJSONArray("photos").getString(it) })
    }

    // 사진으로 읽은 뒤에 한 대를 지우면, 보내는 사진에는 남은 폰만 표시돼요(사본은 닫을 때 '지금 목록'으로 만들어요).
    @Test fun a_phone_deleted_after_a_photo_is_not_marked_on_the_copy_that_gets_sent() {
        val activity = launch()
        val top = Box(300f, 200f, 900f, 240f)
        val bottom = Box(300f, 600f, 900f, 640f)
        val photo = photoFile(activity, "photo-2.jpg", 1200, 900, listOf(top, bottom))
        activity.onSnapshot(PhotoResult(1200, 900, listOf(iphone.copy(box = top), galaxy.copy(box = bottom)), 10, listOf(2, 0)), photo, null)
        assertTrue(texts(root(activity)).contains("2대 · 아이폰 1 · 갤럭시 1"))
        button(root(activity), "지우기").performClick() // 방금 들어간 갤럭시를 지워요
        dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        idle()
        val phones = done(activity).getJSONArray("phones")
        assertEquals(1, phones.length())
        assertEquals("QW3RT5YU8P", phones.getJSONObject(0).getString("number"))
        val copy = BitmapFactory.decodeFile(phones.getJSONObject(0).getString("photo"))
        assertEquals(1200, copy.width)
        assertTrue("아래에 띠가 붙어요", copy.height > 900)
        assertTrue("남은 폰의 바코드에는 테두리", (185..200).any { isOutline(copy.getPixel(600, it)) })
        assertTrue("지운 폰의 바코드 둘레는 그대로", (575..599).all { isWhite(copy.getPixel(600, it)) } && (641..665).all { isWhite(copy.getPixel(600, it)) })
    }

    // --- 영상 한 장을 읽는 길 전체(작업 스레드가 하는 일): 번호를 읽음 → 화면에 넣음 → 그 영상에서 라벨 사진을 잘라 저장 → 결과에 붙임 ---

    /** 가짜 엔진: 다음 영상에서 읽힐 바코드를 시험이 정해요(읽은 자리는 바로 선 영상 좌표). */
    private class ScriptedEngine : ScanEngine {
        @Volatile var next: List<RawRead> = emptyList()
        override fun read(proxy: ImageProxy, tMs: Long): List<RawRead> = next.map { it.copy(tMs = tMs) }
        override fun read(luma: Luma): List<RawRead> = emptyList()
        override val mode: String get() = "가짜"
    }

    /** 가짜 카메라 영상(가로 640 × 세로 480, 90도 돌려야 바로 섬 → 바로 선 영상 480 × 640): 흰 바탕에 [bar] 자리(바로 선 좌표)의 검은 막대. */
    private class Frame(bar: Box, private val colourWorks: Boolean) : ImageProxy {
        private val bitmap = Bitmap.createBitmap(640, 480, Bitmap.Config.ARGB_8888).apply {
            eraseColor(Color.WHITE)
            val s = toSensor(bar, 90, 640, 480)
            Canvas(this).drawRect(s.l, s.t, s.r, s.b, Paint().apply { color = Color.BLACK })
        }
        private val luma: ByteArray = IntArray(640 * 480).let { px ->
            bitmap.getPixels(px, 0, 640, 0, 0, 640, 480)
            lumaOf(px, 640, 480).px
        }
        private val info = java.lang.reflect.Proxy.newProxyInstance(ImageInfo::class.java.classLoader, arrayOf(ImageInfo::class.java)) { _, method, _ ->
            when (method.name) {
                "getRotationDegrees" -> 90
                "getTimestamp" -> 0L
                else -> null
            }
        } as ImageInfo

        override fun close() {}
        override fun getCropRect() = Rect(0, 0, 640, 480)
        override fun setCropRect(rect: Rect?) {}
        override fun getFormat() = 35
        override fun getWidth() = 640
        override fun getHeight() = 480
        override fun getImageInfo(): ImageInfo = info
        override fun getImage(): Image? = null
        override fun toBitmap(): Bitmap = if (colourWorks) bitmap.copy(Bitmap.Config.ARGB_8888, true) else throw UnsupportedOperationException("색 변환이 안 되는 폰")
        override fun getPlanes(): Array<ImageProxy.PlaneProxy> = arrayOf(
            object : ImageProxy.PlaneProxy {
                override fun getRowStride() = 640
                override fun getPixelStride() = 1
                override fun getBuffer(): ByteBuffer = ByteBuffer.wrap(luma)
            },
        )
    }

    /** 가이드 네모를 영상(바로 선 480 × 640) 좌표로. 미리보기는 폭을 화면에 맞춰 보여요. */
    private fun guideInFrame(activity: LiveScanActivity): Box {
        val view = overlay(activity)
        val g = view.shownGuide!!
        val k = 480f / shownPreviewWidth(view.width.toFloat(), view.height.toFloat(), 4f / 3f)
        return Box(g.l * k, g.t * k, g.r * k, g.b * k)
    }

    /** 가이드 네모 안의 가로 막대(위에서 [at]만큼 내려온 자리, 바로 선 영상 좌표). 박스마다 자리를 다르게 둬서 어느 박스를 찍은 사진인지 알아봐요. */
    private fun barInGuide(activity: LiveScanActivity, at: Float): Box {
        val guide = guideInFrame(activity)
        val y = guide.t + (guide.b - guide.t) * at
        return Box(guide.l + 60f, y - 10f, guide.r - 60f, y + 10f)
    }

    /** 라벨 사진(가이드 네모를 10% 넓힌 범위)에 영상의 [bar] 자리 막대가 찍혔는지. */
    private fun shows(activity: LiveScanActivity, photo: String, bar: Box): Boolean {
        val guide = guideInFrame(activity)
        val top = Math.floor((guide.t - (guide.b - guide.t) / 10f).toDouble()).toInt().coerceAtLeast(0) // 조각의 맨 위가 영상에서 어디인지
        return Color.red(BitmapFactory.decodeFile(photo).getPixel(240, ((bar.t + bar.b) / 2f).toInt() - top)) < 60
    }

    /** 저장 스레드에 맡긴 일이 끝나고 화면에 반영될 때까지 기다려요. */
    private fun settle(activity: LiveScanActivity) {
        idle()
        activity.photoWorker.submit {}.get()
        idle()
    }

    /** [직접 넣기]로 [number]를 넣어요: 누른 순간의 화면에는 막대가 [bar]에 있는 박스가 보이고, 그 화면이 사진으로 저장될 때까지 기다려요. */
    private fun typeByHand(activity: LiveScanActivity, bar: Box, number: String) {
        button(root(activity), "직접 넣기").performClick()
        activity.analyze(Frame(bar, true))
        typeAndSave(number)
        settle(activity)
    }

    @Test fun a_number_read_in_a_frame_is_added_and_its_label_picture_is_saved_and_returned() {
        for (colourWorks in listOf(true, false)) {
            val engine = ScriptedEngine()
            LiveScanActivity.engineFactory = { engine }
            val activity = launch()
            val guide = guideInFrame(activity)
            val middle = (guide.t + guide.b) / 2f
            val bar = Box(guide.l + 60f, middle - 10f, guide.r - 60f, middle + 10f) // 가이드 네모 한가운데의 번호 바코드
            engine.next = listOf(iphone.copy(box = bar))
            activity.analyze(Frame(bar, colourWorks))
            idle()
            assertTrue(texts(root(activity)).contains("아이폰 QW3RT5YU8P"))
            waitUntil("라벨 사진 저장") { activity.evidence.pathOf("QW3RT5YU8P") != null }
            val file = File(activity.evidence.pathOf("QW3RT5YU8P")!!)
            assertTrue(file.isFile && file.name.startsWith("label-QW3RT5YU8P-") && file.parentFile == ScanJson.scansDir(activity))
            // 사진은 가이드 네모를 10% 넓힌 범위(영상 폭 전체)이고, 바코드가 그 안의 제자리에 테두리와 함께 있어요
            val picture = BitmapFactory.decodeFile(file.absolutePath)
            assertEquals(480, picture.width)
            val top = Math.floor((guide.t - (guide.b - guide.t) / 10f).toDouble()).toInt().coerceAtLeast(0) // 조각의 맨 위가 영상에서 어디인지
            val y = (middle - top).toInt()
            val centre = picture.getPixel(240, y)
            assertTrue("막대(색 ${colourWorks}): $centre", Color.red(centre) < 60 && Color.green(centre) < 90 && Color.blue(centre) < 70)
            assertTrue("테두리(색 ${colourWorks})", (y - 22..y - 10).any { isOutline(picture.getPixel(240, it)) })
            assertTrue("아래 띠(색 ${colourWorks})", Color.red(picture.getPixel(3, picture.height - 3)) < 60)
            // 같은 영상이 또 와도 사진을 또 만들지 않아요
            val before = ScanJson.scansDir(activity).listFiles()!!.count { it.name.startsWith("label-") }
            activity.analyze(Frame(bar, colourWorks))
            idle()
            activity.photoWorker.submit {}.get()
            assertEquals(before, ScanJson.scansDir(activity).listFiles()!!.count { it.name.startsWith("label-") })
            // [완료]: 결과에 그 사진이 붙어요
            val phone = done(activity).getJSONArray("phones").getJSONObject(0)
            assertEquals(file.absolutePath, phone.getString("photo"))
        }
    }

    // 영상 한 장을 여러 스레드가 같이 읽어도, 영상은 모두 읽은 뒤에 딱 한 번만 닫혀요(엔진이 보는 중에 닫으면 앱이 꺼져요). 화면을 닫으면 돕는 스레드도 사라져요.
    @Test fun a_shared_frame_is_closed_once_after_everyone_is_done_and_no_thread_stays() {
        for (what in listOf("번호가 막대에서", "번호가 네모에서", "번호가 키운 막대에서 먼저", "아무것도 없음", "모두 실패")) {
            val gate = Semaphore(0)
            val parts = WorldParts(emptyList()) { part ->
                if (!part.startsWith("조각") && part != "막대") gate.acquireUninterruptibly() // 네모 코드 둘은 시험이 놓아줄 때까지 읽는 중이에요
                if (what == "모두 실패") throw IllegalStateException("가짜")
            }
            LiveScanActivity.engineFactory = { SplitEngine(parts, ScanCrew()) }
            val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
            val view = overlay(controller.get())
            parts.spot = guideSpot(view.shownGuide!!, shownPreviewWidth(view.width.toFloat(), view.height.toFloat(), 4f / 3f), 640, 480, 90)!!
            parts.world = when (what) {
                "번호가 막대에서" -> listOf(Code(labelBar(FakeLabel.A17, "CODE_128", 200f, 100f)))
                "번호가 키운 막대에서 먼저" -> parts.spot.run { listOf(Code(labelBar(FakeLabel.IPHONE_A, "CODE_128", l + w / 2f, t + h / 2f, len = 60f), needs = 2)) }
                "아무것도 없음" -> emptyList()
                else -> listOf(Code(labelBar(FakeLabel.DM, "DATA_MATRIX", 400f, 110f, len = 30f)))
            }
            repeat(2) {
                val frame = TestFrame(rotation = 90)
                val worker = Thread { controller.get().analyze(frame) }.apply { start() }
                while (worker.isAlive && worker.state != Thread.State.WAITING) Thread.sleep(1) // 제 몫을 다 하고 기다리거나, (틀렸으면) 닫고 끝나요
                assertEquals("$what: 읽는 중에 닫았어요", 0, frame.closed.get())
                gate.release(2)
                worker.join(20_000)
                assertEquals(what, 1, frame.closed.get())
            }
            idle()
            val shown = texts(root(controller.get()))
            assertEquals("$what: $shown", what.startsWith("번호가"), shown.contains(if ("키운" in what) "아이폰 QW3RT5YU8P" else "갤럭시 1112223"))
            controller.pause().stop().destroy()
            assertTrue("$what: 화면을 닫으면 돕는 스레드가 남지 않아요", crewGone())
        }
    }

    // 메모리가 2GB인 폰은 혼자 읽어요(같이 읽으면 큰 사진에서 그림을 서너 벌 들고 있어서 모자라요). 3GB 폰은 시스템이 2.8GB쯤으로 알려 줘요. 읽는 화면마다 열 때 봐요.
    @Test fun a_phone_with_little_memory_reads_alone() {
        val cores = ScanCrew.fits(Runtime.getRuntime().availableProcessors(), roomy = true)
        for (screen in listOf(LiveScanActivity::class.java, PhotoScanActivity::class.java, PhotoImportActivity::class.java)) {
            for ((gb, lowRam, together) in listOf(Triple(2.8, false, cores), Triple(1.9, false, false), Triple(7.4, false, cores), Triple(7.4, true, false))) {
                phoneMemory(gb, lowRam)
                val controller = Robolectric.buildActivity(screen).create()
                assertEquals("${screen.simpleName} ${gb}GB $lowRam", together, ScanCrew.forPhone() != null)
                controller.destroy()
            }
        }
    }

    // 창이 떠 있는 동안 읽은 것은 음영으로만 보여요. 네모 안을 키워 읽지 않고, 영상마다 읽은 만큼(길어도 0.3초) 쉬어서 폰이 덜 뜨거워져요.
    @Test fun reading_takes_breaks_while_a_dialog_is_up() {
        var cost = 200L
        val parts = WorldParts(emptyList()) { if (it == "막대") ShadowSystemClock.advanceBy(Duration.ofMillis(cost)) }
        LiveScanActivity.engineFactory = { SplitEngine(parts, null) }
        val activity = launch()
        fun spent(frame: ImageProxy = TestFrame(rotation = 90)): Long {
            parts.asked.clear()
            val t = SystemClock.elapsedRealtime()
            activity.analyze(frame)
            assertTrue("음영은 계속 보여요", "막대" in parts.asked)
            return SystemClock.elapsedRealtime() - t
        }
        fun enlarged() = parts.asked.any { it.startsWith("조각") }
        assertEquals(200, spent())
        assertTrue(enlarged())
        val pressed = object : ImageProxy by TestFrame(rotation = 90) {
            override fun close() {
                button(root(activity), "직접 넣기").performClick()
            }
        }
        assertTrue("[직접 넣기]가 기다리는 다음 영상을 늦추지 않아요", spent(pressed) < 300) // 창을 띄우느라 가짜 시계가 조금 더 가요
        assertEquals(400, spent())
        assertFalse(enlarged())
        cost = 1000
        assertEquals(1300, spent())
        ShadowDialog.getLatestDialog().dismiss()
        idle()
        assertEquals(1000, spent())
        assertTrue(enlarged())
    }

    // 화면이 닫히는 순간 읽던 영상도 끝까지 읽고 닫아요.
    @Test fun a_frame_being_read_while_the_screen_closes_is_still_closed() {
        val begun = CountDownLatch(1)
        val gate = CountDownLatch(1)
        LiveScanActivity.engineFactory = { SplitEngine(WorldParts(emptyList()) { if (it == "네모") { begun.countDown(); gate.await() } }, ScanCrew()) }
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val frame = TestFrame()
        val worker = Thread { controller.get().analyze(frame) }
        worker.start()
        begun.await()
        controller.pause().stop().destroy()
        assertEquals("아직 읽는 중", 0, frame.closed.get())
        gate.countDown()
        worker.join(20_000)
        assertEquals(1, frame.closed.get())
        assertTrue(crewGone())
    }

    /** 가짜 엔진: 영상 전체에서는 못 읽고, 가이드 네모 조각(카메라 센서 방향 그대로)에서만 번호를 읽어요. */
    private class CropEngine : ScanEngine {
        override fun read(proxy: ImageProxy, tMs: Long): List<RawRead> = emptyList()
        override fun read(luma: Luma): List<RawRead> =
            listOf(RawRead("SQW3RT5YU8P", "CODE_128", Box(10f, 10f, 110f, 20f), axis = Axis(10f, 15f, 110f, 15f)))
        override val mode: String get() = "가짜"
    }

    // 네모 조각에서 읽은 바코드도 읽는 방향을 바로 선 영상 좌표로 돌려 둬요(같은 라벨의 상품 바코드를 찾는 기준).
    @Test fun a_barcode_read_from_the_guide_crop_keeps_its_direction_in_frame_coordinates() {
        LiveScanActivity.engineFactory = { CropEngine() }
        val activity = launch()
        val guide = guideInFrame(activity)
        val middle = (guide.t + guide.b) / 2f
        val bar = Box(guide.l + 60f, middle - 10f, guide.r - 60f, middle + 10f)
        activity.analyze(Frame(bar, true))
        idle()
        assertTrue(texts(root(activity)).contains("아이폰 QW3RT5YU8P"))
        val reads = done(activity).getJSONArray("reads")
        val read = (0 until reads.length()).map { reads.getJSONObject(it) }.single { it.getString("raw") == "SQW3RT5YU8P" }
        val axis = read.getJSONArray("axis").let { a -> (0 until 4).map { a.getDouble(it).toFloat() } }
        val bbox = read.getJSONArray("bbox").let { a -> (0 until 4).map { a.getDouble(it).toFloat() } }
        // 센서의 오른쪽(+x)은 90도 돌려 바로 세운 영상에서 아래쪽(+y)이에요
        assertEquals(axis[0], axis[2], 0.01f)
        assertEquals(100f, axis[3] - axis[1], 0.01f)
        // 방향의 양 끝은 그 바코드 자리 안에 있어요
        assertTrue("axis $axis bbox $bbox", axis[0] in bbox[0]..bbox[2] && axis[1] in bbox[1]..bbox[3] && axis[3] in bbox[1]..bbox[3])
    }

    // 라벨이 화면에 막 들어올 때(네모 밖) 처음 읽혔으면 사진이 잘렸을 수 있어요. 네모 안에서 다시 읽히면 한 번 더 좋은 사진으로 바꿔요.
    @Test fun a_label_first_read_outside_the_guide_gets_a_better_picture_once_inside() {
        val engine = ScriptedEngine()
        LiveScanActivity.engineFactory = { engine }
        val activity = launch()
        val guide = guideInFrame(activity)
        val low = Box(60f, 600f, 420f, 620f) // 영상 맨 아래쪽(네모 밖)
        assertTrue("시험 전제: 네모 밖", low.t > guide.b + (guide.b - guide.t) / 10f)
        engine.next = listOf(iphone.copy(box = low))
        activity.analyze(Frame(low, true))
        waitUntil("첫 사진") { activity.evidence.pathOf("QW3RT5YU8P") != null }
        val first = activity.evidence.pathOf("QW3RT5YU8P")!!
        val middle = (guide.t + guide.b) / 2f
        val centred = Box(guide.l + 60f, middle - 10f, guide.r - 60f, middle + 10f)
        engine.next = listOf(iphone.copy(box = centred))
        Thread.sleep(5) // 파일 이름(시각)이 달라지게
        activity.analyze(Frame(centred, true))
        waitUntil("네모 안 사진으로 바뀜") { activity.evidence.pathOf("QW3RT5YU8P") != first }
        val second = activity.evidence.pathOf("QW3RT5YU8P")!!
        assertTrue(File(first).isFile && File(second).isFile)
        // 세 번째로 읽혀도 더 바꾸지 않아요
        activity.analyze(Frame(centred, true))
        activity.photoWorker.submit {}.get()
        idle()
        assertEquals(second, activity.evidence.pathOf("QW3RT5YU8P"))
        assertEquals("폰은 한 대", 1, done(activity).getJSONArray("phones").length())
    }

    // --- 시험용 화면 저장은 0단계 시험 화면에서 연 찍기에서만(2차 점검 SCAN-1): 일하는 폰의 사진첩에 영상이 쌓이지 않게 ---

    /** 사진첩(MediaStore 사진)에 넣은 횟수. (로보렉트릭이 넣은 것을 보여 주는 길이 이것뿐이에요.) */
    @Suppress("DEPRECATION")
    private fun galleryInserts(activity: LiveScanActivity): Int =
        shadowOf(activity.contentResolver).insertStatements.count { it.uri.toString().startsWith(MediaStore.Images.Media.EXTERNAL_CONTENT_URI.toString()) }

    private fun frameFiles(activity: LiveScanActivity): Int = ScanJson.scansDir(activity).listFiles()!!.count { it.name.startsWith("frame-") }

    /** 시험 줄("영상 640×480 · 바코드 …")이 보이는지. */
    private fun diagShown(activity: LiveScanActivity): Boolean =
        find(root(activity), TextView::class.java) { it.text.toString().startsWith("영상 ") }?.let { it.isShown } ?: false

    /** 번호가 아닌 바코드(IMEI)만 [seconds]초 동안 보여요("더 가까이"가 떠 있는 상태). */
    private fun stuckFor(activity: LiveScanActivity, engine: ScriptedEngine, seconds: Int) {
        val bar = Box(60f, 300f, 420f, 320f)
        engine.next = listOf(imei.copy(box = bar))
        repeat(seconds * 4) {
            ShadowSystemClock.advanceBy(Duration.ofMillis(250))
            activity.analyze(Frame(bar, true))
        }
        activity.photoWorker.submit {}.get()
        idle()
    }

    @Test fun a_work_scan_never_saves_frames_to_the_gallery_and_shows_no_test_tools() {
        val engine = ScriptedEngine()
        LiveScanActivity.engineFactory = { engine }
        val activity = launch() // 입고·재고조사·번호 찾기·접수가 여는 찍기(시험 표시 없음)
        assertNull("일하는 찍기에는 [화면 저장]이 없어요", find(root(activity), Button::class.java) { it.text.toString() == "화면 저장" })
        stuckFor(activity, engine, 20)
        assertEquals("영상을 저절로 남기지 않아요", 0, activity.savedFrames.get())
        assertEquals(0, frameFiles(activity))
        assertEquals("사진첩에 넣지 않아요", 0, galleryInserts(activity))
        assertFalse("시험 줄이 안 보여요", diagShown(activity))
        // 손전등·확대 버튼은 그대로예요
        for (label in listOf("1×", "2×", "3×", "손전등")) assertTrue(button(root(activity), label).isShown)
    }

    @Test fun the_test_entry_keeps_the_save_button_and_only_a_pressed_save_goes_to_the_gallery() {
        val engine = ScriptedEngine()
        LiveScanActivity.engineFactory = { engine }
        val intent = Intent(RuntimeEnvironment.getApplication(), LiveScanActivity::class.java).putExtra(LiveScanActivity.EXTRA_TEST, true)
        val activity = Robolectric.buildActivity(LiveScanActivity::class.java, intent).setup().get()
        // [화면 저장]을 누르면 다음 영상 한 장을 남기고 사진첩에도 넣어요
        button(root(activity), "화면 저장").performClick()
        activity.analyze(Frame(Box(60f, 300f, 420f, 320f), true))
        activity.photoWorker.submit {}.get()
        idle()
        assertEquals(1, activity.savedFrames.get())
        assertEquals(1, frameFiles(activity))
        assertEquals(1, galleryInserts(activity))
        // 안 읽혀 저절로 남기는 영상은 앱 안(scans)에만 두고 사진첩에는 넣지 않아요(7일 뒤 지워져요)
        stuckFor(activity, engine, 20)
        assertTrue("저절로도 남겨요: ${activity.savedFrames.get()}", activity.savedFrames.get() > 1)
        assertEquals(activity.savedFrames.get(), frameFiles(activity))
        assertEquals("누른 것만 사진첩에", 1, galleryInserts(activity))
        assertTrue("시험 줄이 보여요", diagShown(activity))
    }

    // 읽는 데 걸린 시간(막대 · 네모 · 뒤집힌 색 · 세워 읽기)은 시험 줄에 보이고, 시험용으로 만든 앱에서만 기록(logcat)에도 남아요. 읽은 번호는 적지 않아요.
    @Test fun reading_times_go_to_the_log_only_in_a_debug_build() {
        for (debug in listOf(true, false)) {
            ShadowLog.clear()
            LiveScanActivity.engineFactory = { SplitEngine(WorldParts(listOf(Code(labelBar(FakeLabel.A17, "CODE_128", 200f, 100f)))), null) }
            val controller = Robolectric.buildActivity(LiveScanActivity::class.java)
            controller.get().applicationInfo.run { flags = if (debug) flags or ApplicationInfo.FLAG_DEBUGGABLE else flags and ApplicationInfo.FLAG_DEBUGGABLE.inv() }
            val activity = controller.setup().get()
            ShadowSystemClock.advanceBy(Duration.ofSeconds(2))
            activity.analyze(TestFrame())
            val lines = ShadowLog.getLogsForTag("boxscan").map { it.msg }.filter { it.startsWith("영상 ") }
            assertEquals("$lines", if (debug) 1 else 0, lines.size)
            for (line in lines) {
                assertTrue(line, Regex("""영상 640×480 · 바코드 1개 · 읽기 \d+ms\(막대 \d+ · 네모 \d+\)""").containsMatchIn(line))
                assertFalse(line, "1112223" in line)
            }
            controller.pause().stop().destroy()
        }
    }

    // --- 찍던 목록을 잃지 않게: 목록이 바뀔 때마다, 그리고 화면을 떠나는 순간에 임시로 적어 둬요 ---

    private fun draftFile(activity: LiveScanActivity) = File(ScanJson.scansDir(activity), ScanJson.DRAFT_FILE)

    /** 임시 저장이 끝날 때까지 기다려요(정해진 시간이 지나면 저장 스레드에 맡기고, 그 스레드가 써요). */
    private fun saved(activity: LiveScanActivity) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(LiveScanActivity.DRAFT_DELAY_MS + 100))
        activity.draftWorker.submit {}.get()
        idle()
    }

    private fun draftNumbers(activity: LiveScanActivity): List<String> {
        val phones = JSONObject(draftFile(activity).readText()).getJSONArray("phones")
        return (0 until phones.length()).map { phones.getJSONObject(it).getString("number") }
    }

    @Test fun leaving_the_screen_saves_the_list_and_coming_back_continues() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(imei, iphone), 0.5f, LiveScanActivity.NUMBER)
        activity.evidence.put("QW3RT5YU8P", "/scans/label-QW3RT5YU8P-1.jpg")
        // 화면을 떠나는 순간(가려지기 전)에 이미 적어요. 안드로이드가 이 화면을 닫으면, 첫 화면은 이 화면이 완전히 가려지기 전에 결과를 받아요.
        controller.pause()
        val saved = JSONObject(draftFile(activity).readText())
        assertTrue(saved.getBoolean("draft"))
        assertEquals("QW3RT5YU8P", saved.getJSONArray("phones").getJSONObject(0).getString("number"))
        assertEquals("/scans/label-QW3RT5YU8P-1.jpg", saved.getJSONArray("phones").getJSONObject(0).getString("photo"))
        assertEquals(2, saved.getJSONArray("reads").length())
        controller.stop() // 홈 버튼
        assertEquals(listOf("QW3RT5YU8P"), draftNumbers(activity))
        // 최근 앱 목록으로 돌아오면 이어서 찍어요
        controller.restart().start().resume()
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        val json = done(activity)
        assertEquals(2, json.getJSONArray("phones").length())
        assertFalse("제대로 끝낸 결과는 임시 목록이 아니에요", json.optBoolean("draft", false))
        assertFalse("완료하면 임시로 적어 둔 것은 지워요", draftFile(activity).exists())
    }

    // 찍는 중에 앱이 갑자기 꺼져도(화면을 떠난 적이 없어도) 목록이 남게, 목록이 바뀌면 곧바로(1.5초 안에) 적어요.
    @Test fun the_list_is_saved_soon_after_every_change() {
        val activity = launch()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        assertFalse("바로 쓰지는 않아요(연달아 바뀔 때 한 번만 쓰려고)", draftFile(activity).exists())
        saved(activity)
        assertEquals(listOf("QW3RT5YU8P"), draftNumbers(activity))
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        saved(activity)
        assertEquals(listOf("QW3RT5YU8P", "1234567"), draftNumbers(activity))
        // 지우면 적어 둔 것에서도 빠져요
        button(root(activity), "지우기").performClick()
        dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        saved(activity)
        assertEquals(listOf("QW3RT5YU8P"), draftNumbers(activity))
        // 다 지우면 적어 둔 것도 없어져요(지운 번호가 나중에 되살아나지 않게)
        button(root(activity), "지우기").performClick()
        dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        saved(activity)
        assertFalse(draftFile(activity).exists())
    }

    // 박스를 쉬지 않고 계속 찍어도(1.5초가 지나기 전에 또 바뀌어도) 저장이 뒤로 밀리기만 하지 않아요.
    @Test fun saving_is_not_put_off_forever_while_the_list_keeps_changing() {
        val activity = launch()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1200))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER) // 저장 전에 또 바뀜
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(400)) // 처음 바뀐 때부터 1.6초
        activity.draftWorker.submit {}.get()
        assertEquals(listOf("QW3RT5YU8P", "1234567"), draftNumbers(activity))
    }

    // 사진을 읽느라 저장 스레드가 오래 바빠도(큰 사진은 수십 초) 임시 저장은 밀리지 않아요. 그 사이에 앱이 꺼질 수도 있으니까요.
    @Test fun the_list_is_saved_even_while_a_photo_is_being_read() {
        val activity = launch()
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 사진을 읽는 중
        try {
            activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
            saved(activity)
            assertEquals(listOf("QW3RT5YU8P"), draftNumbers(activity))
        } finally {
            gate.countDown()
        }
    }

    // 라벨 사진은 번호보다 조금 늦게 저장돼요. 저장되면(목록의 번호는 그대로여도) 적어 둔 목록에 사진이 붙어요.
    @Test fun a_label_picture_saved_later_reaches_the_saved_list() {
        val engine = ScriptedEngine()
        LiveScanActivity.engineFactory = { engine }
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        val guide = guideInFrame(activity)
        val middle = (guide.t + guide.b) / 2f
        val bar = Box(guide.l + 60f, middle - 10f, guide.r - 60f, middle + 10f)
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 저장 스레드가 바빠서 라벨 사진이 늦게 저장돼요
        engine.next = listOf(iphone.copy(box = bar))
        activity.analyze(Frame(bar, true))
        idle()
        // 번호는 벌써 목록에 있지만 사진은 아직이에요. 그 상태로 한 번 적혀요(화면을 잠깐 떠났다 돌아옴).
        controller.pause()
        assertTrue(JSONObject(draftFile(activity).readText()).getJSONArray("phones").getJSONObject(0).isNull("photo"))
        controller.resume()
        gate.countDown()
        waitUntil("라벨 사진 저장") { activity.evidence.pathOf("QW3RT5YU8P") != null }
        saved(activity)
        val phone = JSONObject(draftFile(activity).readText()).getJSONArray("phones").getJSONObject(0)
        assertEquals(activity.evidence.pathOf("QW3RT5YU8P"), phone.getString("photo"))
    }

    // 앞 박스의 화면은 저장 스레드가 빼요(그 화면이 아직 저장 중일 수 있어서 맡긴 순서대로 해요). 그 전에 적어 둔 목록에도 남지 않게, 빼고 나면 다시 적어요.
    @Test fun a_picture_of_another_box_is_dropped_from_the_saved_list_too() {
        val activity = launch()
        typeByHand(activity, barInGuide(activity, 0.25f), "1234567")
        button(root(activity), "지우기").performClick()
        dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 저장 스레드가 사진을 찍고 읽느라 바쁜 중(그래서 영상도 안 와요)
        button(root(activity), "직접 넣기").performClick()
        typeAndSave("1234567")
        saved(activity)
        gate.countDown()
        settle(activity)
        saved(activity)
        assertEquals(listOf("1234567"), draftNumbers(activity))
        assertTrue("다른 박스의 사진이에요", JSONObject(draftFile(activity).readText()).getJSONArray("phones").getJSONObject(0).isNull("photo"))
    }

    @Test fun an_empty_list_leaves_nothing_behind() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        controller.pause().stop()
        assertFalse(draftFile(controller.get()).exists())
    }

    // 홈 버튼을 누르고 곧바로(이 화면이 다 가려지기 전에) 앱 아이콘을 누르면: 떠남(pause) → 안드로이드가 이 화면을 닫기로 함
    // → 첫 화면이 임시 목록을 결과로 받아 감 → (잠시 뒤) 가려짐(stop) → 사라짐. 안드로이드는 닫기로 한 것을 이 화면에 바로 알려 주지 않아서,
    // 사라지기 전까지 이 화면은 살아 있고 카메라도 켜져 있어요. 그 사이에 번호를 더 넣거나 임시 목록을 다시 적으면 안 돼요
    // (받아 간 목록에는 없는 폰이 '삑' 하거나, 주인 없는 목록이 남아 다음에 앱을 켤 때 이미 받은 목록이 또 떠요).
    @Test fun a_screen_being_closed_does_not_write_the_list_again_after_it_was_taken() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        controller.pause()
        assertFalse("안드로이드가 닫는 중이라고 아직 알려 주지 않았어요", activity.isFinishing)
        assertTrue(draftFile(activity).isFile)
        // 첫 화면이 그 목록을 받아 가요('못 받은 결과'로 이름을 바꿔서 건네고, 띄운 뒤 "받았어요" 하면 지워요)
        val handed = ScanJson.parkDraft(activity)!!
        assertTrue(ScanJson.ack(activity, handed.name))
        // 그 뒤에 늦게 온 영상(늦게 저장된 라벨 사진·가려짐이 먼저 오는 경우는 아래의 다른 시험에서 봐요)
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(LiveScanActivity.DRAFT_DELAY_MS + 100))
        activity.draftWorker.submit {}.get()
        idle()
        assertTrue("건넨 뒤에는 번호를 더 넣지 않아요", texts(root(activity)).none { it.contains("1234567") })
        assertTrue("목록이 넘어갔으니 스스로 닫아요", activity.isFinishing)
        controller.stop().destroy()
        assertFalse(draftFile(activity).exists())
        assertTrue("주인 없는 목록이 남지 않아요", ScanJson.scansDir(activity).listFiles()!!.none { it.name.startsWith("result-") })
    }

    // 화면을 떠나 있는 동안(홈 버튼을 누른 직후 등)에 읽힌 번호는 기다리지 않고 바로 적어요.
    // 이때는 언제든 첫 화면이 임시 목록을 받아 갈 수 있어서, 1~2초 뒤에 적으면 '삑' 한 폰이 받아 간 목록에서 빠져요.
    @Test fun a_number_read_while_the_screen_is_away_is_saved_at_once() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        controller.pause()
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER) // 떠나는 사이에 늦게 온 영상에서 '삑'
        assertEquals("기다리지 않고 바로 적어요", listOf("QW3RT5YU8P", "1234567"), draftNumbers(activity))
        // 돌아오면 다시 평소처럼(조금 모아서) 적어요
        controller.resume()
        button(root(activity), "지우기").performClick()
        dialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick()
        assertEquals(2, draftNumbers(activity).size)
        saved(activity)
        assertEquals(listOf("QW3RT5YU8P"), draftNumbers(activity))
    }

    // [완료]를 누르고 마무리하는 사이에 홈 → 앱 아이콘: 첫 화면이 임시 목록을 받아 간 뒤에 마무리가 끝나도 결과를 또 만들지 않아요
    // (또 만들면 받는 사람 없는 결과 파일이 남아, 다음에 앱을 켤 때 같은 목록이 한 번 더 떠요).
    @Test fun no_second_result_is_made_after_the_list_was_handed_out() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 라벨 사진을 저장하는 중이라 마무리가 기다려요
        try {
            button(root(activity), "완료").performClick()
            idle()
            assertFalse("마무리하는 중", activity.isFinishing)
            controller.pause()
            val handed = ScanJson.parkDraft(activity)!! // 첫 화면이 받아 감
            assertEquals(1, JSONObject(handed.readText()).getJSONArray("phones").length())
            assertTrue(ScanJson.ack(activity, handed.name))
        } finally {
            gate.countDown() // 기다리던 마무리가 뒤늦게 끝나요
        }
        waitUntil("화면이 닫힘") { activity.isFinishing }
        idle()
        assertNull("결과를 또 돌려주지 않아요", shadowOf(activity).resultIntent)
        assertTrue("받는 사람 없는 결과가 남지 않아요", ScanJson.scansDir(activity).listFiles()!!.none { it.name.startsWith("result-") })
        assertNull("마무리 창도 치워요", ShadowDialog.getShownDialogs().firstOrNull { it.isShowing })
    }

    // 저장 공간이 없어 [완료] 결과를 파일로 못 쓰면 결과를 통째로 실어 보내요. 그때는 앞서 적어 둔 임시 목록을 지우지 않아요:
    // 실어 보낸 결과가 첫 화면에 닿지 못하면(화면이 그 사이 새로 만들어짐, 너무 커서 못 건넴) 폰에 남은 것이 그것뿐이에요.
    @Test fun when_the_result_cannot_be_filed_the_saved_list_is_kept() {
        val activity = launch()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        saved(activity) // 여기까지는 적혔어요
        ScanJson.write = { _, _ -> throw java.io.IOException("가짜: 저장 공간이 없어요") }
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER) // 이 폰은 임시 목록에 못 적어요
        saved(activity)
        button(root(activity), "완료").performClick()
        waitUntil("화면이 닫힘") { activity.isFinishing }
        val data = shadowOf(activity).resultIntent
        assertNull("파일을 못 썼어요", data.getStringExtra(ScanJson.EXTRA_RESULT_FILE))
        assertEquals("결과는 통째로 실려 가요", 2, JSONObject(data.getStringExtra(ScanJson.EXTRA_RESULT)!!).getJSONArray("phones").length())
        assertEquals("앞서 적어 둔 목록은 그대로 남아요", listOf("QW3RT5YU8P"), draftNumbers(activity))
    }

    // 시스템이 닫는 중인 화면은 목록을 더 바꾸지 않아요: 방금 적은 목록이 곧 결과로 넘어가니, 그 뒤에 읽힌 번호가 말없이 빠지면 안 돼요.
    @Test fun a_screen_being_closed_by_the_system_takes_no_more_numbers() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        activity.finish() // 안드로이드가 닫는 중(앱 아이콘으로 돌아옴)
        controller.pause()
        assertEquals(listOf("QW3RT5YU8P"), draftNumbers(activity))
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER) // 닫히는 사이에 늦게 온 영상
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1600))
        activity.draftWorker.submit {}.get()
        assertEquals("건넨 목록 그대로", listOf("QW3RT5YU8P"), draftNumbers(activity))
    }

    // 목록은 그대로여도 그 뒤에 읽힌 바코드(모델 바코드 등)는 화면을 떠날 때 같이 적어요.
    @Test fun barcodes_read_after_the_last_change_are_saved_when_leaving() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        saved(activity)
        assertEquals(1, JSONObject(draftFile(activity).readText()).getJSONArray("reads").length())
        activity.onFrame(listOf(iphone, imei), 0.5f, LiveScanActivity.NUMBER) // 번호는 그대로, 바코드 하나 더
        controller.pause()
        assertEquals(2, JSONObject(draftFile(activity).readText()).getJSONArray("reads").length())
    }

    // 시스템이 앱을 껐다가 이 화면을 다시 만들면(다른 앱을 오래 쓰다 돌아옴) 목록은 메모리에서 사라져 있어요.
    // 빈 화면으로 다시 시작하지 않고, 적어 둔 목록을 결과로 돌려줘요.
    @Test fun recreated_after_the_app_was_killed_it_returns_the_saved_list() {
        val first = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        first.get().onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        first.pause().stop() // 여기서 시스템이 앱을 꺼요
        val again = Robolectric.buildActivity(LiveScanActivity::class.java).create(android.os.Bundle()).get()
        assertTrue(again.isFinishing)
        val json = JSONObject(ScanJson.readResult(shadowOf(again).resultIntent)!!.first)
        assertEquals("QW3RT5YU8P", json.getJSONArray("phones").getJSONObject(0).getString("number"))
        assertTrue(json.getBoolean("draft"))
        assertFalse(draftFile(again).exists())
    }

    // 새로 찍기 시작할 때 아직 아무도 못 본 목록이 남아 있으면 섞지도 지우지도 않고 '못 받은 결과'로 옮겨 둬요(다음에 앱이 켜질 때 보여 줘요).
    @Test fun a_fresh_start_parks_an_unseen_list_instead_of_deleting_or_mixing_it() {
        val old = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        old.get().onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        old.pause().stop().destroy()
        assertTrue(draftFile(old.get()).exists())
        val activity = launch()
        assertFalse(draftFile(activity).exists())
        val parked = ScanJson.scansDir(activity).listFiles()!!.single { it.name.startsWith("result-live-") }
        assertEquals("QW3RT5YU8P", JSONObject(parked.readText()).getJSONArray("phones").getJSONObject(0).getString("number"))
        assertEquals(0, done(activity).getJSONArray("phones").length())
    }

    // --- 0.0.12: 저장 공간이 꽉 찬 폰, 목록을 건넨 뒤 처음 오는 일(독립 검토에서 찾음) ---

    // 저장 공간이 꽉 찬 폰에서는 임시 목록을 파일에 한 번도 못 적어요. 그래도 찍다가 홈 → 앱 아이콘으로 돌아오면
    // 찍은 폰이 모두 넘어가요(앱이 살아 있는 동안에는 들고 있다가 건네요). 떠나 있는 사이에 '삑' 한 폰도 들어가요.
    @Test fun a_list_that_cannot_be_written_survives_home_then_app_icon() {
        storageFull()
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        controller.pause() // 홈 버튼
        ShadowSystemClock.advanceBy(Duration.ofMillis(1100))
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER) // 떠나는 사이에 늦게 온 영상에서 '삑'
        assertFalse("파일에는 못 적었어요", draftFile(activity).exists())
        val out = ScanJson.handOut(activity) // 앱 아이콘 → 첫 화면이 목록을 받아 가요
        val phones = out.json()!!.getJSONArray("phones")
        assertEquals(listOf("QW3RT5YU8P", "1234567"), (0 until phones.length()).map { phones.getJSONObject(it).getString("number") })
        assertTrue(out.json()!!.getBoolean("draft"))
        // 목록이 넘어갔으니 이 화면은 번호를 더 넣지 않고 스스로 닫아요
        activity.onFrame(listOf(imei), 0.5f, LiveScanActivity.NUMBER)
        assertTrue(activity.isFinishing)
        assertTrue(ScanJson.ack(activity, out.token!!))
    }

    // 임시 목록을 폰에 못 적고 있으면 찍는 화면에서 계속 알려요: 이때 앱이 꺼지면(다른 앱을 오래 씀, 배터리) 찍은 목록을 되살릴 수 없어요.
    // 번호를 읽은 순간의 "✔ 번호"는 그대로 보여 주고, 그 뒤에 다시 알려요. 다시 적히기 시작하면 내려요.
    @Test fun the_scan_screen_warns_while_the_list_cannot_be_saved() {
        val activity = launch()
        storageFull()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        assertEquals("✔ 아이폰 QW3RT5YU8P", overlay(activity).statusText)
        assertFalse(unsavedShown(activity))
        saved(activity) // 적어 보려다 실패
        // 아래 칸의 경고 줄은 안내 줄의 다른 글에 가려지지 않아요: 이미 넣은 박스를 계속 비추면 안내 줄은 "이미 목록에 있어요"가 차지해요.
        assertTrue("아래 칸에 경고", unsavedShown(activity))
        ShadowSystemClock.advanceBy(Duration.ofMillis(2000))
        idle()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        assertTrue(overlay(activity).statusText.startsWith("이미 목록에 있어요"))
        assertTrue("안내 줄이 다른 말을 해도 아래 칸 경고는 그대로", unsavedShown(activity))
        ShadowSystemClock.advanceBy(Duration.ofMillis(5000))
        idle()
        assertEquals(LiveScanActivity.UNSAVED_TEXT, overlay(activity).statusText)
        // 다시 적히면 경고를 내려요
        ScanJson.write = realWrite
        activity.onFrame(listOf(galaxy), 0.5f, LiveScanActivity.NUMBER)
        saved(activity)
        assertFalse("다시 적히면 아래 칸 경고도 내려요", unsavedShown(activity))
        ShadowSystemClock.advanceBy(Duration.ofMillis(5000))
        idle()
        assertFalse("다시 적히면 내려요", overlay(activity).statusText == LiveScanActivity.UNSAVED_TEXT)
        // 다시 못 적게 되면 또 알려요
        storageFull()
        activity.onFrame(listOf(iphone.copy(raw = "SQW3RT5YU8X")), 0.5f, LiveScanActivity.NUMBER)
        assertTrue(texts(root(activity)).contains("3대 · 아이폰 2 · 갤럭시 1"))
        saved(activity)
        assertTrue(unsavedShown(activity))
        ShadowSystemClock.advanceBy(Duration.ofMillis(5000))
        idle()
        assertEquals(LiveScanActivity.UNSAVED_TEXT, overlay(activity).statusText)
    }

    // 못 적고 있다가 자리를 비우고 돌아오면(다른 앱에서 사진을 지움) 바로 다시 적어 봐요. 다음 폰을 찍을 때까지 기다리지 않아요.
    @Test fun coming_back_to_the_screen_tries_to_save_the_list_again() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        storageFull()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        saved(activity)
        assertTrue(unsavedShown(activity))
        controller.pause() // 떠날 때도 못 적어요
        assertFalse(draftFile(activity).exists())
        ScanJson.write = realWrite // 그 사이 자리를 비웠어요
        controller.resume()
        saved(activity)
        assertEquals(listOf("QW3RT5YU8P"), draftNumbers(activity))
        assertFalse("적혔으니 경고를 내려요", unsavedShown(activity))
    }

    // 목록을 건넨 뒤 '처음 오는 일'이 무엇이든(늦게 온 영상만이 아니라) 그 화면은 스스로 닫아요.
    // 가려짐(stop)이 먼저 오는 경우:
    @Test fun a_screen_whose_list_was_taken_closes_itself_when_it_is_covered() {
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        activity.onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        controller.pause()
        assertTrue(ScanJson.ack(activity, ScanJson.parkDraft(activity)!!.name)) // 첫 화면이 받아 가서 띄웠어요
        assertFalse(activity.isFinishing)
        controller.stop()
        assertTrue("목록이 넘어갔으니 스스로 닫아요", activity.isFinishing)
        assertFalse(draftFile(activity).exists())
    }

    // 늦게 저장된 라벨 사진이 먼저 오는 경우(화면이 떠 있는 채로 목록이 넘어갔을 때도 1~2초 기다리지 않고 바로 닫아요):
    @Test fun a_screen_whose_list_was_taken_closes_itself_when_a_late_label_picture_arrives() {
        val engine = ScriptedEngine()
        LiveScanActivity.engineFactory = { engine }
        val controller = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        val activity = controller.get()
        val guide = guideInFrame(activity)
        val middle = (guide.t + guide.b) / 2f
        val bar = Box(guide.l + 60f, middle - 10f, guide.r - 60f, middle + 10f)
        val gate = CountDownLatch(1)
        activity.photoWorker.execute { gate.await() } // 저장 스레드가 바빠서 라벨 사진이 늦게 저장돼요
        try {
            engine.next = listOf(iphone.copy(box = bar))
            activity.analyze(Frame(bar, true))
            idle()
            ScanJson.parkDraft(activity) // 누가 이 화면의 목록을 가져갔어요
            assertFalse(activity.isFinishing)
        } finally {
            gate.countDown()
        }
        waitUntil("라벨 사진 저장") { activity.evidence.pathOf("QW3RT5YU8P") != null }
        idle() // 저장됐다는 알림이 화면 스레드에 닿아요
        assertTrue("늦게 저장된 라벨 사진이 건넨 뒤 처음 온 일이어도 바로 닫아요", activity.isFinishing)
        assertFalse(draftFile(activity).exists())
    }

    // 시스템이 이 화면만 없앴다가 다시 만들 때(앱은 살아 있어요) 파일에 못 적은 목록도 결과로 돌려줘요.
    // 목록을 통째로 실어 보내지 않고 이름표만 보내요(큰 목록도 건넬 수 있게). 받았다고 알릴 때까지 들고 있어요.
    @Test fun recreated_while_the_app_lives_it_returns_the_list_that_could_not_be_written() {
        storageFull()
        val first = Robolectric.buildActivity(LiveScanActivity::class.java).setup()
        first.get().onFrame(listOf(iphone), 0.5f, LiveScanActivity.NUMBER)
        first.pause().stop().destroy()
        val again = Robolectric.buildActivity(LiveScanActivity::class.java).create(android.os.Bundle()).get()
        assertTrue(again.isFinishing)
        val data = shadowOf(again).resultIntent
        assertNull("목록을 통째로 싣지 않아요", data.getStringExtra(ScanJson.EXTRA_RESULT))
        val got = ScanJson.readResult(data)!!
        val json = JSONObject(got.first)
        assertEquals("QW3RT5YU8P", json.getJSONArray("phones").getJSONObject(0).getString("number"))
        assertTrue(json.getBoolean("draft"))
        assertTrue("받았다고 알리면 끝", ScanJson.ack(again, got.second!!))
        assertNull(ScanJson.pending(again, "live"))
    }

    // [완료]를 누른 뒤 기다리는 시간은 만들 사진 사본 수만큼 늘어나요(사진으로 여러 번 읽었으면 사본을 만드는 데 시간이 걸려요).
    @Test fun the_close_timeout_grows_with_the_photo_copies_to_make() {
        assertEquals(10_000L, LiveScanActivity.closeWaitMs(copies = 0, photoBusy = false))
        assertEquals(10_000L + 5 * 3_000L, LiveScanActivity.closeWaitMs(copies = 5, photoBusy = false))
        assertEquals(30_000L, LiveScanActivity.closeWaitMs(copies = 0, photoBusy = true))
    }
}
