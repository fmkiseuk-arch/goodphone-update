package kr.goodphone.boxscan

import android.app.Activity
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Looper
import android.util.Base64
import app.tauri.plugin.Invoke
import com.fasterxml.jackson.annotation.JsonAutoDetect
import com.fasterxml.jackson.annotation.PropertyAccessor
import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.ObjectMapper
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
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
import java.io.File

/**
 * 플러그인 명령(보내기·작은 그림)을 폰 없이 시험해요(Robolectric). 타우리가 하는 것처럼 JSON 인자를 넘기고,
 * 안드로이드에 실제로 어떤 보내기 요청(Intent)이 나가는지, 글이 복사되는지, 어떤 답이 돌아오는지 확인해요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BoxScanPluginTest {
    // 타우리(PluginManager)와 같은 설정: 모르는 칸은 넘어가고, 숫자·참거짓 칸에 null이 오면 오류
    private val mapper = ObjectMapper()
        .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
        .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
        .setVisibility(PropertyAccessor.FIELD, JsonAutoDetect.Visibility.ANY)

    private class Reply {
        @Volatile var ok: String? = null
        @Volatile var error: String? = null
        val done: Boolean get() = ok != null || error != null
    }

    private lateinit var activity: Activity
    private lateinit var plugin: BoxScanPlugin
    private lateinit var scans: File

    @Before fun setUp() {
        // 시험마다 앱 폴더가 새로 만들어져요. FileProvider는 폴더 자리를 한 번 알아내면 기억해 두므로(폰에서는 폴더가 안 바뀌어요) 시험 사이에 지워 줘요.
        try {
            val cache = androidx.core.content.FileProvider::class.java.getDeclaredField("sCache").apply { isAccessible = true }.get(null)
            @Suppress("UNCHECKED_CAST")
            synchronized(cache as Any) { (cache as MutableMap<String, Any>).clear() }
        } catch (e: ReflectiveOperationException) {
            // 라이브러리가 바뀌어 그 칸이 없으면 그대로 가요
        }
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        plugin = BoxScanPlugin(activity)
        scans = ScanJson.scansDir(activity)
    }

    private fun call(command: String, args: JSONObject, reply: Reply) =
        Invoke(1L, command, 0L, 1L, { fn, data -> if (fn == 0L) reply.ok = data else reply.error = data }, args.toString(), mapper)

    private fun file(name: String) = File(scans, name).apply { writeBytes(byteArrayOf(1, 2, 3)) }

    /** 보내기를 부르고, 안드로이드에 나간 '보낼 곳 고르기' 요청을 돌려줘요. */
    private fun share(args: JSONObject): Pair<Intent, Reply> {
        val reply = Reply()
        plugin.share(call("share", args, reply))
        shadowOf(Looper.getMainLooper()).idle()
        val chooser = shadowOf(activity).nextStartedActivity
        assertNotNull("보내기 요청이 나가야 해요: ${reply.error}", chooser)
        assertEquals(Intent.ACTION_CHOOSER, chooser.action)
        return Pair(chooser, reply)
    }

    @Suppress("DEPRECATION")
    private fun inner(chooser: Intent): Intent = chooser.getParcelableExtra(Intent.EXTRA_INTENT)!!

    private fun clipboardText(): String? =
        (activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip?.getItemAt(0)?.text?.toString()

    // [번호와 사진 보내기]: 라벨 사진 여러 장 + 번호 목록 글. 없는 파일과 같은 파일은 빼고, 글은 복사도 해 둬요.
    @Test @Suppress("DEPRECATION")
    fun photos_go_out_as_images_with_the_text_and_the_text_is_copied() {
        val a = file("label-1234567-1.jpg")
        val b = file("marked-photo-2.jpg")
        val text = "굳폰 재고 2대 (갤럭시 2)\n1. 갤럭시 1234567\n2. 갤럭시 7654321"
        val paths = JSONArray(listOf(a.path, File(scans, "gone.jpg").path, b.path, a.path, ""))
        val (chooser, reply) = share(JSONObject().put("text", text).put("paths", paths).put("title", "번호와 사진 보내기").put("copy", true))
        assertEquals("번호와 사진 보내기", chooser.getStringExtra(Intent.EXTRA_TITLE))
        val send = inner(chooser)
        assertEquals(Intent.ACTION_SEND_MULTIPLE, send.action)
        assertEquals("image/*", send.type)
        val uris = send.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)!!
        assertEquals(2, uris.size)
        assertTrue(uris.all { it.scheme == "content" && it.authority == "${activity.packageName}.boxscan.fileprovider" })
        assertEquals(listOf("label-1234567-1.jpg", "marked-photo-2.jpg"), uris.map { it.lastPathSegment })
        assertEquals(text, send.getStringExtra(Intent.EXTRA_TEXT))
        // 받는 앱이 사진을 읽을 수 있게: 읽기 권한 표시 + 주소를 ClipData에도(권한은 ClipData의 주소에 붙어요)
        assertTrue(send.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals(2, send.clipData!!.itemCount)
        assertEquals(uris[1], send.clipData!!.getItemAt(1).uri)
        // 보낼 곳 목록에서 이 앱의 '사진에서 번호 읽기'는 빼요
        val excluded = chooser.getParcelableArrayExtra(Intent.EXTRA_EXCLUDE_COMPONENTS)!!
        assertEquals(ComponentName(activity, PhotoImportActivity::class.java), excluded.single())
        // 카톡이 글을 빼도 붙여 넣을 수 있게 복사해 둬요
        assertEquals(text, clipboardText())
        assertEquals(2, JSONObject(reply.ok!!).getInt("files"))
        assertNull(reply.error)
    }

    @Test @Suppress("DEPRECATION")
    fun a_single_photo_is_sent_as_one_item() {
        val a = file("label-1234567-1.jpg")
        val (chooser, reply) = share(JSONObject().put("text", "1대").put("paths", JSONArray(listOf(a.path))).put("title", "번호와 사진 보내기").put("copy", true))
        val send = inner(chooser)
        assertEquals(Intent.ACTION_SEND, send.action)
        assertEquals("image/*", send.type)
        assertEquals("label-1234567-1.jpg", send.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)!!.lastPathSegment)
        assertEquals(1, send.clipData!!.itemCount)
        assertEquals(1, JSONObject(reply.ok!!).getInt("files"))
    }

    // 라벨 사진이 하나도 없으면(직접 넣은 번호뿐) 글만 보내요.
    @Test fun without_photos_only_the_text_is_sent() {
        val (chooser, reply) = share(JSONObject().put("text", "굳폰 재고 1대").put("paths", JSONArray()).put("title", "번호와 사진 보내기").put("copy", true))
        val send = inner(chooser)
        assertEquals(Intent.ACTION_SEND, send.action)
        assertEquals("text/plain", send.type)
        assertEquals("굳폰 재고 1대", send.getStringExtra(Intent.EXTRA_TEXT))
        @Suppress("DEPRECATION")
        assertNull(send.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
        // 안드로이드가 글을 ClipData에도 옮겨 담아요. 파일 주소는 없어야 해요.
        val clip = send.clipData
        assertTrue(clip == null || (0 until clip.itemCount).all { clip.getItemAt(it).uri == null })
        assertEquals("굳폰 재고 1대", clipboardText())
        assertEquals(0, JSONObject(reply.ok!!).getInt("files"))
    }

    // [시험 결과 보내기]: 보고서(json)와 사진이 섞이면 '아무 파일'로 보내고, 글은 복사하지 않아요. 제목·복사 칸이 없어도 돼요.
    @Test fun the_test_report_goes_out_as_plain_files_without_copying() {
        val report = file("report-20261202-101500.json")
        val photo = file("frame-1.jpg")
        val (chooser, reply) = share(JSONObject().put("text", "굳폰 재고 시험 결과").put("paths", JSONArray(listOf(report.path, photo.path))))
        assertEquals("결과 보내기", chooser.getStringExtra(Intent.EXTRA_TITLE))
        val send = inner(chooser)
        assertEquals(Intent.ACTION_SEND_MULTIPLE, send.action)
        assertEquals("*/*", send.type)
        assertNull(clipboardText())
        assertEquals(2, JSONObject(reply.ok!!).getInt("files"))
    }

    // 찍는 화면·사진 화면의 결과는 파일로 건네받아요. 폰이 수백 대면 화면 사이로 직접 건네기에는 너무 커서(안드로이드 한도 약 1MB)
    // [완료]를 누르는 순간 목록을 통째로 잃을 수 있어요(검토에서 찾음).
    @Test fun a_scan_result_comes_back_through_a_file() {
        val big = JSONObject().put("duration_ms", 1).put("scans_dir", scans.path).put("device", JSONObject().put("model", "T").put("sdk", 34))
            .put("reads", JSONArray()).put("photos", JSONArray())
            .put("phones", JSONArray((1..3000).map { JSONObject().put("brand", "갤럭시").put("number", (1000000 + it).toString()).put("source", "자동") }))
        val data = ScanJson.resultIntent(activity, big)
        assertNull("결과를 통째로 싣지 않아요", data.getStringExtra(ScanJson.EXTRA_RESULT))
        val file = File(data.getStringExtra(ScanJson.EXTRA_RESULT_FILE)!!)
        assertTrue(file.isFile && file.parentFile == scans)
        val reply = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_OK, data))
        assertNull(reply.error)
        assertEquals(3000, JSONObject(reply.ok!!).getJSONArray("phones").length())
        assertTrue("읽은 뒤에는 지워요", !file.exists())
    }

    @Test fun a_cancelled_scan_gives_an_empty_result_and_an_error_is_passed_on() {
        val empty = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), empty), androidx.activity.result.ActivityResult(Activity.RESULT_CANCELED, null))
        assertEquals(0, JSONObject(empty.ok!!).getJSONArray("reads").length())
        val failed = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), failed), androidx.activity.result.ActivityResult(Activity.RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "카메라를 열지 못했어요")))
        assertNull(failed.ok)
        assertTrue(failed.error!!.contains("카메라를 열지 못했어요"))
        // 결과 파일이 사라졌으면(저장 공간 등) 꺼지지 않고 이유를 알려 줘요
        val lost = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), lost), androidx.activity.result.ActivityResult(Activity.RESULT_OK, Intent().putExtra(ScanJson.EXTRA_RESULT_FILE, File(scans, "none.json").path)))
        assertNull(lost.ok)
        assertNotNull(lost.error)
    }

    // --- 찍던 목록을 잃지 않게(마지막 검토에서 찾음): 화면이 가려질 때 임시로 적어 두고, 어떤 길로든 첫 화면에 되돌려요 ---

    private fun liveJson(vararg numbers: String) = JSONObject().put("duration_ms", 1).put("scans_dir", scans.path)
        .put("device", JSONObject().put("model", "T").put("sdk", 34)).put("reads", JSONArray()).put("photos", JSONArray())
        .put("phones", JSONArray(numbers.map { JSONObject().put("brand", "갤럭시").put("number", it).put("source", "자동") }))

    private fun pending(): JSONObject {
        val reply = Reply()
        plugin.pendingResult(call("pendingResult", JSONObject(), reply))
        assertNull(reply.error)
        return JSONObject(reply.ok!!)
    }

    // 찍다가 홈으로 나갔다가 앱 아이콘으로 돌아오면 안드로이드가 찍는 화면을 결과 없이 닫아요.
    // 그때는 화면이 가려질 때 적어 둔 목록을 돌려줘요(빈 결과가 아니라).
    @Test fun a_scan_screen_closed_by_the_system_gives_back_the_list_it_saved() {
        ScanJson.writeDraft(activity, liveJson("1234567", "7654321"))
        val reply = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_CANCELED, null))
        val json = JSONObject(reply.ok!!)
        assertEquals(2, json.getJSONArray("phones").length())
        assertTrue("임시로 적어 둔 목록이라는 표시", json.getBoolean("draft"))
        assertNull("꺼낸 뒤에는 지워요", ScanJson.takeDraft(activity))
        // 적어 둔 것이 없으면 예전처럼 빈 결과
        val empty = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), empty), androidx.activity.result.ActivityResult(Activity.RESULT_CANCELED, null))
        assertEquals(0, JSONObject(empty.ok!!).getJSONArray("reads").length())
    }

    // 결과를 받을 첫 화면이 그 사이에 새로 만들어졌으면(폰을 펼침, 시스템이 앱을 껐다 켬) 결과가 전해지지 못해요.
    // 앱이 켜질 때 "아직 못 받은 결과"를 물어서 되살려요.
    @Test fun an_unreceived_result_is_offered_again_when_the_app_starts() {
        assertTrue("받을 것이 없으면 없음", pending().isNull("result"))
        // [완료]까지 했지만 첫 화면이 못 받은 결과
        ScanJson.resultIntent(activity, liveJson("1234567"))
        assertEquals(1, pending().getJSONObject("result").getJSONArray("phones").length())
        assertTrue("한 번 꺼내면 끝", pending().isNull("result"))
        // 임시로 적어 둔 목록도 꺼내요
        ScanJson.writeDraft(activity, liveJson("1111111", "2222222"))
        val draft = pending().getJSONObject("result")
        assertEquals(2, draft.getJSONArray("phones").length())
        assertTrue(draft.getBoolean("draft"))
        // 둘 다 있으면 더 새것부터
        ScanJson.writeDraft(activity, liveJson("1111111"))
        File(scans, ScanJson.DRAFT_FILE).setLastModified(System.currentTimeMillis() - 60_000)
        ScanJson.resultIntent(activity, liveJson("3333333", "4444444", "5555555"))
        assertEquals(3, pending().getJSONObject("result").getJSONArray("phones").length())
        assertEquals(1, pending().getJSONObject("result").getJSONArray("phones").length())
        // 12시간 넘게 지난 것은 꺼내지 않아요(오래된 목록이 갑자기 뜨지 않게)
        ScanJson.writeDraft(activity, liveJson("9999999"))
        File(scans, ScanJson.DRAFT_FILE).setLastModified(System.currentTimeMillis() - 13 * 60 * 60 * 1000L)
        assertTrue(pending().isNull("result"))
        // 사진에서 읽기 결과는 여기서 꺼내지 않아요(모양이 달라요)
        ScanJson.resultIntent(activity, JSONObject().put("photos", JSONArray()).put("phones", JSONArray()), "import")
        assertTrue(pending().isNull("result"))
    }

    private fun waitFor(reply: Reply) {
        val until = System.currentTimeMillis() + 10_000
        while (!reply.done && System.currentTimeMillis() < until) Thread.sleep(20)
        assertTrue("답이 와야 해요", reply.done)
    }

    // 결과 화면의 작은 라벨 사진: 사진 폴더 안의 파일을 줄여서 data URL로 돌려줘요.
    @Test fun a_thumbnail_comes_back_as_a_small_jpeg_data_url() {
        val big = File(scans, "label-1234567-9.jpg")
        Bitmap.createBitmap(1600, 900, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(200, 30, 30)) }.let { b ->
            big.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        }
        val reply = Reply()
        plugin.thumb(call("thumb", JSONObject().put("path", big.path).put("side", 480), reply))
        waitFor(reply)
        assertNull(reply.error)
        val json = JSONObject(reply.ok!!)
        val data = json.getString("data")
        assertTrue(data.startsWith("data:image/jpeg;base64,"))
        val bytes = Base64.decode(data.substringAfter(","), Base64.DEFAULT)
        val small = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        assertEquals(800, small.width) // 긴 변이 480~960 사이가 되게 절반으로
        assertEquals(450, small.height)
        assertEquals(800, json.getInt("width"))
        assertTrue(Color.red(small.getPixel(400, 200)) > 150)
    }

    // 사진 폴더 밖의 파일은 열지 않아요(웹 화면이 아무 파일이나 읽지 못하게).
    @Test fun a_thumbnail_outside_the_scans_folder_is_refused() {
        val outside = File(activity.filesDir, "secret.jpg").apply { writeBytes(byteArrayOf(1)) }
        for (path in listOf(outside.path, File(scans, "../secret.jpg").path, File(scans, "none.jpg").path, "")) {
            val reply = Reply()
            plugin.thumb(call("thumb", JSONObject().put("path", path).put("side", 480), reply))
            waitFor(reply)
            assertNull("$path", reply.ok)
            assertNotNull("$path", reply.error)
        }
    }
}
