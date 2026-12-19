package kr.goodphone.boxscan

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.CountDownLatch

/**
 * 사진에서 읽기의 라벨 글씨(0.0.14): 사진마다 읽힌 번호의 라벨 칸을 글씨 엔진에 넘겨 표를 모으고, 목록 줄·결과(JSON)·배운 이름표에 써요.
 * 바코드 엔진과 글씨 엔진은 폰에서만 돌아서 둘 다 가짜예요. 가짜 글씨 엔진은 라벨 칸의 제자리에 정해 둔 줄을 돌려줘요. 번호는 모두 가짜예요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PhotoImportTextTest {
    private val app: Context get() = RuntimeEnvironment.getApplication()

    @Before fun fakes() {
        PhotoImportActivity.decoder = ::decoder
    }

    @After fun restore() {
        PhotoImportActivity.decoder = { PhotoDecoder.decode(it) }
        PhotoImportActivity.textReaderFactory = { MlKitTextReader(it) }
    }

    /** 흰 사진(JPEG 바이트). 바코드 자리는 가짜 엔진이 정해요(가로 폭으로 어느 라벨인지). */
    private fun photo(w: Int, h: Int): ByteArray {
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        Canvas(bmp).drawRect(20f, 20f, 60f, 60f, Paint().apply { color = Color.BLACK })
        return java.io.ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, 92, it) }.toByteArray()
    }

    /** 다른 앱이 건넨 사진 주소처럼 꾸며요. */
    private fun shared(name: String, bytes: ByteArray): Uri {
        val uri = Uri.parse("content://kr.test.photos/$name")
        shadowOf(app.contentResolver).registerInputStreamSupplier(uri) { ByteArrayInputStream(bytes) }
        return uri
    }

    /** 가짜 바코드 엔진: 가로 1000 = 갤럭시 1112223(A17) 라벨, 1100 = 갤럭시 7778889(같은 모델, 같은 상품 바코드), 1200 = 아이폰 QW3RT5YU8P 라벨. */
    private fun decoder(file: File): PhotoResult {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val reads = when (bounds.outWidth) {
            1000 -> galaxyLabel()
            1100 -> galaxyLabel(FakeLabel.A17B)
            1200 -> iphoneLabel()
            else -> emptyList()
        }
        return PhotoResult(bounds.outWidth, bounds.outHeight, reads, 12, listOf(reads.size, 0), listOf("그대로"), 0f)
    }

    /** 앱 첫 화면이 연 것처럼(결과를 돌려줘요) 사진들을 공유로 넘겨 열어요. */
    private fun launch(uris: List<Uri>): PhotoImportActivity {
        val intent = Intent(app, PhotoImportActivity::class.java).apply {
            type = "image/*"
            if (uris.size == 1) {
                action = Intent.ACTION_SEND
                putExtra(Intent.EXTRA_STREAM, uris[0])
            } else {
                action = Intent.ACTION_SEND_MULTIPLE
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
            }
        }
        val controller = Robolectric.buildActivity(PhotoImportActivity::class.java, intent)
        shadowOf(controller.get()).setCallingActivity(ComponentName(app.packageName, "kr.goodphone.Main"))
        return controller.setup().get()
    }

    private fun texts(view: View, out: MutableList<String> = mutableListOf()): List<String> {
        if (view is TextView) out += view.text.toString()
        if (view is ViewGroup) for (i in 0 until view.childCount) texts(view.getChildAt(i), out)
        return out
    }

    private fun shownText(view: View, text: String): TextView? {
        if (view is TextView && view.text.toString() == text) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) shownText(view.getChildAt(i), text)?.let { return it }
        return null
    }

    private fun button(view: View, label: String): Button? {
        if (view is Button && view.text.toString() == label) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) button(view.getChildAt(i), label)?.let { return it }
        return null
    }

    private fun root(activity: PhotoImportActivity): View = activity.findViewById(android.R.id.content)

    /** [ok]가 될 때까지 화면 스레드를 돌리며 기다려요(작업 스레드의 사진·글씨 읽기). */
    private fun waitFor(what: String, ok: () -> Boolean) {
        val until = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < until) {
            shadowOf(Looper.getMainLooper()).idle()
            if (ok()) return
            Thread.sleep(30)
        }
        throw AssertionError("$what: 기다려도 안 됐어요")
    }

    /** 사진 [photos]장의 결과 줄이 화면에 나올 때까지. */
    private fun settle(activity: PhotoImportActivity, photos: Int) =
        waitFor("사진 ${photos}장의 결과 줄") { texts(root(activity)).count { Regex("^사진 \\d+ · ").containsMatchIn(it) } >= photos }

    /** 닫힐 때까지 기다려 돌려준 결과(JSON)를 꺼내요. */
    private fun result(activity: PhotoImportActivity): JSONObject {
        waitFor("닫히기") { activity.isFinishing }
        return JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
    }

    /** [완료]를 누르고 결과를 받아요(읽는 중인 글씨가 있으면 마저 읽고 닫혀요). */
    private fun finish(activity: PhotoImportActivity): JSONObject {
        button(root(activity), "완료")!!.performClick()
        return result(activity)
    }

    @Test fun photoLabelSettlesWhenSure() {
        // 갤럭시 A17 그레이(앱 표에 있는 색): 사진 한 장에 한 번 읽어도 바로 정해져서 목록 줄에도, 결과에도 나와요
        val reader = FakeTextReader(TextState.READY, FakeTextReader.A17_GREY)
        PhotoImportActivity.textReaderFactory = { reader }
        val activity = launch(listOf(shared("a17.jpg", photo(1000, 900))))
        settle(activity, 1)
        waitFor("목록 줄의 라벨 이름") { shownText(root(activity), "갤럭시 A17 그레이 128GB") != null }
        assertTrue("열 때 글씨 읽기 부품을 부탁해요", reader.prepares.get() >= 1)
        val json = finish(activity)
        val phone = json.getJSONArray("phones").getJSONObject(0)
        val label = phone.getJSONObject("label")
        assertEquals("갤럭시 A17", label.getString("model"))
        assertEquals("그레이", label.getString("colour"))
        assertEquals("128GB", label.getString("capacity"))
        assertEquals("SM-A175NZAA", label.getString("key"))
        assertFalse(phone.getBoolean("label_doubt"))
        val byGtin = json.getJSONObject("label_keys").getJSONObject(FakeLabel.EAN_A)
        assertEquals("갤럭시 A17", byGtin.getString("model"))
        assertEquals("1112223", byGtin.getJSONArray("sources").getString(0))
        assertEquals(1, json.getJSONObject("labels").getJSONObject("1112223").getInt("reads"))
        val text = json.getJSONObject("text")
        assertEquals("READY", text.getString("state"))
        assertEquals(1, text.getInt("photo_reads"))
    }

    @Test fun photoPlainReadStaysUnknown() {
        // 아이폰은 늘 한 표라 사진 한 장(한 번 읽기)으로는 안 정해져요
        val reader = FakeTextReader(TextState.READY, FakeTextReader.IPHONE_17_PRO)
        PhotoImportActivity.textReaderFactory = { reader }
        val activity = launch(listOf(shared("iphone.jpg", photo(1200, 900))))
        settle(activity, 1)
        val json = finish(activity)
        assertEquals(1, reader.reads.get())
        assertTrue(json.getJSONArray("phones").getJSONObject(0).isNull("label"))
        assertEquals(1, json.getJSONObject("labels").getJSONObject("QW3RT5YU8P").getInt("reads"))
        assertTrue(json.getJSONObject("label_keys").length() == 0)
    }

    @Test fun samePhotoTwiceReadOnce() {
        // 같은 사진을 두 번 넣어도 글씨는 한 번만 읽어요: 같은 그림을 두 번 읽은 것을 '두 번 같게'로 세면 아이폰이 사진 한 장으로 정해져요
        val reader = FakeTextReader(TextState.READY, FakeTextReader.IPHONE_17_PRO)
        PhotoImportActivity.textReaderFactory = { reader }
        val bytes = photo(1200, 900)
        val activity = launch(listOf(shared("iphone.jpg", bytes), shared("iphone-again.jpg", bytes)))
        settle(activity, 2)
        val json = finish(activity)
        assertEquals(1, reader.reads.get())
        assertTrue(json.getJSONArray("phones").getJSONObject(0).isNull("label"))
        assertEquals(1, json.getJSONObject("labels").getJSONObject("QW3RT5YU8P").getInt("reads"))
    }

    @Test fun finishWaitsForTextReads() {
        // [완료]를 눌러도 읽는 중인 라벨 글씨는 마저 읽고 끝내요(끊으면 그 박스는 모델 모름이 돼요)
        val reader = FakeTextReader(TextState.READY, FakeTextReader.A17_GREY).apply { gate = CountDownLatch(1) }
        PhotoImportActivity.textReaderFactory = { reader }
        val activity = launch(listOf(shared("a17.jpg", photo(1000, 900))))
        settle(activity, 1)
        waitFor("글씨 읽기 시작") { reader.reads.get() == 1 }
        button(root(activity), "완료")!!.performClick()
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse("아직 읽는 중이라 안 닫혀요", activity.isFinishing)
        assertNotNull(texts(root(activity)).toString(), shownText(root(activity), PhotoImportActivity.TEXT_FINISHING))
        reader.gate!!.countDown()
        val json = result(activity)
        assertEquals("갤럭시 A17", json.getJSONArray("phones").getJSONObject(0).getJSONObject("label").getString("model"))
    }

    @Test fun secondPressFinishesNow() {
        // 기다리는 중에 한 번 더 누르면 읽은 데까지로 바로 끝내요(그 박스는 이름 없이)
        val reader = FakeTextReader(TextState.READY, FakeTextReader.A17_GREY).apply { gate = CountDownLatch(1) }
        PhotoImportActivity.textReaderFactory = { reader }
        try {
            val activity = launch(listOf(shared("a17.jpg", photo(1000, 900))))
            settle(activity, 1)
            waitFor("글씨 읽기 시작") { reader.reads.get() == 1 }
            button(root(activity), "완료")!!.performClick()
            shadowOf(Looper.getMainLooper()).idle()
            assertFalse(activity.isFinishing)
            button(root(activity), "완료")!!.performClick()
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("두 번째 누름에 바로 닫혀요", activity.isFinishing)
            val json = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
            assertTrue(json.getJSONArray("phones").getJSONObject(0).isNull("label"))
        } finally {
            reader.gate!!.countDown() // 멈춰 둔 읽기를 풀어 줘요
        }
    }

    @Test fun notReadyAsksAndSkips() {
        // 글씨 읽기 부품을 받는 중이면: 열 때 내려받기를 부탁하고, 사진의 글씨는 읽지 않아요(0.0.13처럼 열쇠·이름표로만). 기다리지 않고 닫혀요
        val reader = FakeTextReader(TextState.PREPARING, FakeTextReader.A17_GREY)
        PhotoImportActivity.textReaderFactory = { reader }
        val activity = launch(listOf(shared("a17.jpg", photo(1000, 900))))
        settle(activity, 1)
        button(root(activity), "완료")!!.performClick()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue("기다리지 않고 바로 닫혀요", activity.isFinishing)
        assertTrue(reader.prepares.get() >= 1)
        assertEquals(0, reader.reads.get())
        val json = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
        assertTrue(json.getJSONArray("phones").getJSONObject(0).isNull("label"))
        assertEquals("PREPARING", json.getJSONObject("text").getString("state"))
    }

    @Test fun finishLearnsFromTwoBoxes() {
        // 끝낼 때 찍는 화면처럼 배운 이름표에 적어요(번호가 다른 두 박스가 같은 이름으로 정해진 열쇠만)
        PhotoImportActivity.textReaderFactory = { FakeTextReader(TextState.READY, FakeTextReader.A17_GREY) }
        val activity = launch(listOf(shared("a.jpg", photo(1000, 900)), shared("b.jpg", photo(1100, 900))))
        settle(activity, 2)
        val json = finish(activity)
        assertEquals(2, json.getJSONArray("phones").length())
        val learned = ModelBook.load(File(app.filesDir, ModelBook.LEARNED_FILE), repair = false)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), learned.nameOfKey(FakeLabel.EAN_A))
    }
}
