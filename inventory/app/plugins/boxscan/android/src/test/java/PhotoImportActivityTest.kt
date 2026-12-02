package kr.goodphone.boxscan

import android.content.ClipboardManager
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

/**
 * 사진 파일에서 읽기 화면을 폰 없이 처음부터 끝까지 돌려 봐요(Robolectric): 카톡 [공유]로 열림 → 사진을 앱 폴더로 옮김
 * → 읽기 → 화면에 표시 → 읽힌 박스를 표시한 사본 저장 → [완료]로 결과(JSON) 돌려주기.
 * 바코드 엔진은 폰에서만 돌아서 가짜를 끼워요(엔진과 그림 처리는 다른 시험과 실제 라벨 그림으로 따로 확인해요). 번호는 모두 가짜예요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PhotoImportActivityTest {
    private val app: Context get() = RuntimeEnvironment.getApplication()
    private val serial = "SQW3RT5YU8P"

    @After fun restore() {
        PhotoImportActivity.decoder = { PhotoDecoder.decode(it) }
    }

    /** 흰 바탕에 검은 막대 하나가 있는 사진(JPEG 바이트). */
    private fun photo(w: Int, h: Int): ByteArray {
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        Canvas(bmp).drawRect(w * 0.25f, h * 0.5f, w * 0.75f, h * 0.5f + 40f, Paint().apply { color = Color.BLACK })
        return java.io.ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, 92, it) }.toByteArray()
    }

    /** 다른 앱이 건넨 사진 주소처럼 꾸며요. */
    private fun shared(name: String, bytes: ByteArray): Uri {
        val uri = Uri.parse("content://kr.test.photos/$name")
        shadowOf(app.contentResolver).registerInputStreamSupplier(uri) { ByteArrayInputStream(bytes) }
        return uri
    }

    /** 가짜 엔진: 가로 1200짜리 사진에서는 아이폰 번호와 IMEI를, 다른 사진에서는 아무것도 못 읽어요. 사진이 아니면 오류. */
    private fun fakeDecoder(file: File): PhotoResult {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        if (bounds.outWidth <= 0) throw IllegalStateException("사진 파일을 열지 못했어요")
        val reads = if (bounds.outWidth == 1200) {
            listOf(
                RawRead(serial, "CODE_128", Box(300f, 450f, 900f, 490f)),
                RawRead("352593000000016", "CODE_128", Box(300f, 600f, 900f, 640f)),
            )
        } else {
            emptyList()
        }
        return PhotoResult(bounds.outWidth, bounds.outHeight, reads, 12, listOf(reads.size, 0), listOf("그대로"), 0f)
    }

    private fun launch(uris: List<Uri>, fromApp: Boolean): PhotoImportActivity {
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
        // 앱 첫 화면이 열었을 때만 결과를 돌려줘요. 다른 앱의 공유로 열리면 부른 쪽이 없어요.
        if (fromApp) shadowOf(controller.get()).setCallingActivity(ComponentName(app.packageName, "kr.goodphone.Main"))
        return controller.setup().get()
    }

    private fun texts(view: View, out: MutableList<String> = mutableListOf()): List<String> {
        if (view is TextView) out += view.text.toString()
        if (view is ViewGroup) for (i in 0 until view.childCount) texts(view.getChildAt(i), out)
        return out
    }

    /** 사진마다 한 줄씩 나오는 결과("사진 1 · …")의 수. 맨 위 요약("사진 2장 · …")은 세지 않아요. */
    private fun rows(root: View) = texts(root).count { Regex("^사진 \\d+ · ").containsMatchIn(it) }

    private fun button(view: View, label: String): Button? {
        if (view is Button && view.text.toString() == label) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) button(view.getChildAt(i), label)?.let { return it }
        return null
    }

    /** 작업 스레드가 사진을 다 읽고 화면이 그 결과를 받을 때까지 기다려요. */
    private fun settle(activity: PhotoImportActivity, photos: Int) {
        val root = activity.findViewById<View>(android.R.id.content)
        val until = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < until) {
            shadowOf(Looper.getMainLooper()).idle()
            if (rows(root) >= photos) return
            Thread.sleep(30)
        }
        throw AssertionError("사진 ${photos}장의 결과가 화면에 안 나왔어요: ${texts(root)}")
    }

    @Test fun shared_photos_are_read_shown_and_returned_with_their_marked_copies() {
        PhotoImportActivity.decoder = ::fakeDecoder
        val activity = launch(listOf(shared("label.jpg", photo(1200, 900)), shared("desk.jpg", photo(800, 600))), fromApp = true)
        settle(activity, 2)
        val root = activity.findViewById<View>(android.R.id.content)
        val shown = texts(root)
        assertTrue("번호가 화면에 보여요: $shown", shown.any { it == "아이폰 QW3RT5YU8P" })
        assertEquals("못 읽은 사진도 한 줄로 알려요: $shown", 2, rows(root))

        // [번호 복사]
        button(root, "번호 복사")!!.performClick()
        val clip = (activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip
        assertEquals("아이폰\tQW3RT5YU8P", clip!!.getItemAt(0).text.toString())

        // [완료] → 결과(JSON)
        button(root, "완료")!!.performClick()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(activity.isFinishing)
        val json = JSONObject(shadowOf(activity).resultIntent.getStringExtra(ScanJson.EXTRA_RESULT)!!)
        val photos = json.getJSONArray("photos")
        assertEquals(2, photos.length())
        val first = (0 until 2).map { photos.getJSONObject(it) }.first { it.getInt("width") == 1200 }
        assertEquals(1, first.getInt("found"))
        assertEquals(2, first.getJSONArray("reads").length())
        assertFalse(first.optBoolean("failed", false))
        assertTrue(File(first.getString("path")).isFile) // 앱 폴더로 옮겨 담은 사진
        val phones = json.getJSONArray("phones")
        assertEquals(1, phones.length())
        val phone = phones.getJSONObject(0)
        assertEquals("아이폰", phone.getString("brand"))
        assertEquals("QW3RT5YU8P", phone.getString("number"))
        assertEquals("사진", phone.getString("source"))
        // 번호가 읽힌 사진의 사본(읽힌 박스에 테두리, 아래 띠에 번호)이 붙어요
        val marked = File(phone.getString("photo"))
        assertTrue(marked.isFile && marked.name.startsWith("marked-import-") && marked.parentFile == ScanJson.scansDir(activity))
        val copy = BitmapFactory.decodeFile(marked.absolutePath)
        assertEquals(1200, copy.width)
        assertTrue("아래에 띠가 붙어요: ${copy.height}", copy.height > 900)
    }

    @Test fun a_file_that_is_not_a_photo_is_reported_not_dropped() {
        PhotoImportActivity.decoder = ::fakeDecoder
        val activity = launch(listOf(shared("broken.jpg", byteArrayOf(1, 2, 3, 4, 5))), fromApp = true)
        settle(activity, 1)
        val root = activity.findViewById<View>(android.R.id.content)
        button(root, "완료")!!.performClick()
        val json = JSONObject(shadowOf(activity).resultIntent.getStringExtra(ScanJson.EXTRA_RESULT)!!)
        // 못 연 사진도 결과에 남겨요(결과 화면이 "열지 못한 사진 1장"이라고 알려 줘요)
        assertEquals(1, json.getJSONArray("photos").length())
        assertTrue(json.getJSONArray("photos").getJSONObject(0).getBoolean("failed"))
        assertEquals(0, json.getJSONArray("phones").length())
    }

    // 다른 앱(카톡)의 [공유]로 열렸으면 결과를 돌려주지 않고 그냥 닫혀요.
    @Test fun opened_from_another_app_it_returns_nothing() {
        PhotoImportActivity.decoder = ::fakeDecoder
        val activity = launch(listOf(shared("label.jpg", photo(1200, 900))), fromApp = false)
        settle(activity, 1)
        button(activity.findViewById(android.R.id.content), "완료")!!.performClick()
        assertTrue(activity.isFinishing)
        assertNull(shadowOf(activity).resultIntent)
    }

    // 파일 경로를 직접 건네는 주소(file://)는 받지 않아요.
    @Test fun file_scheme_uris_are_ignored() {
        PhotoImportActivity.decoder = ::fakeDecoder
        val activity = launch(listOf(Uri.parse("file:///data/data/other.app/secret.jpg")), fromApp = true)
        shadowOf(Looper.getMainLooper()).idle()
        val root = activity.findViewById<View>(android.R.id.content)
        assertNotNull(button(root, "완료"))
        assertEquals(0, rows(root))
    }
}
