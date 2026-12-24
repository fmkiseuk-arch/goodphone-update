package kr.goodphone.boxscan

import android.app.Activity
import android.content.ClipData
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

    private val realWrite = ScanJson.write

    @After fun restoreWriting() {
        ScanJson.write = realWrite
        ScanJson.forgetUnwritten() // 파일에 못 적어 들고 있던 목록은 앱(프로세스)이 살아 있는 동안 남아요. 시험끼리 섞이지 않게 비워요.
    }

    /** 저장 공간이 없는 상황: 이 뒤로 파일 쓰기가 모두 실패해요. */
    private fun storageFull() {
        ScanJson.write = { _, _ -> throw java.io.IOException("가짜: 저장 공간이 없어요") }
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
        // 보낼 곳 목록에서 이 앱의 '사진에서 번호 읽기' · '붙여넣기로 입고'는 빼요
        val excluded = chooser.getParcelableArrayExtra(Intent.EXTRA_EXCLUDE_COMPONENTS)!!
        assertEquals(listOf(ComponentName(activity, PhotoImportActivity::class.java), ComponentName(activity, TextShareActivity::class.java)), excluded.toList())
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

    /** [붙여넣기]를 누른 것처럼 클립보드를 읽어요. 못 읽어도 오류가 아니라 빈 글이에요. */
    private fun pasted(from: BoxScanPlugin = plugin): String {
        val reply = Reply()
        from.readClipboard(call("readClipboard", JSONObject(), reply))
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(reply.error)
        return JSONObject(reply.ok!!).getString("text")
    }

    // [붙여넣기]: 복사해 둔 글을 그대로 돌려줘요. 글이 아니면(비었음 · 사진 주소뿐) 빈 글이라 화면이 붙이는 칸을 열어요.
    @Test fun the_copied_text_comes_back_and_a_clip_without_text_is_empty() {
        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        assertEquals("", pasted())
        val sheet = "UIP17PR-256 (아이폰 17 프로 256G)\tQW3RT5YU8P\n1234567"
        clipboard.setPrimaryClip(ClipData.newPlainText("", sheet))
        assertEquals(sheet, pasted())
        // 읽어도 복사해 둔 글은 그대로 있어요
        assertEquals(sheet, clipboardText())
        clipboard.setPrimaryClip(ClipData.newHtmlText("", "1234567", "<b>1234567</b>"))
        assertEquals("1234567", pasted())
        clipboard.setPrimaryClip(ClipData.newRawUri("", Uri.parse("content://kr.test.photos/a.jpg")))
        assertEquals("", pasted())
        // 여러 조각으로 복사하는 앱: 글만 줄로 이어요
        clipboard.setPrimaryClip(ClipData.newPlainText("", "1234567").apply {
            addItem(ClipData.Item(Uri.parse("content://kr.test.photos/a.jpg")))
            addItem(ClipData.Item("QW3RT5YU8P"))
        })
        assertEquals("1234567\nQW3RT5YU8P", pasted())
    }

    // 40,000자까지만 건네요. 잘린 글은 꼭 그 길이예요: 화면이 길이를 보고 '뒤가 잘렸을 수 있어요'라고 알려요.
    @Test fun a_very_long_clip_is_cut_to_the_exact_length() {
        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("", "1".repeat(PASTE_MAX + 5)))
        assertEquals(40_000, pasted().length)
        // 줄바꿈이 두 글자인 글: 화면의 칸은 한 글자로 세요
        clipboard.setPrimaryClip(ClipData.newPlainText("", "1234567\r\n".repeat(PASTE_MAX / 8 + 1)))
        assertEquals("1234567\n".repeat(PASTE_MAX / 8), pasted())
        // 그림 글자 한가운데서 잘렸거나 처음부터 반쪽인 글자는 러스트로 못 건너가요
        clipboard.setPrimaryClip(ClipData.newPlainText("", "1".repeat(PASTE_MAX - 1) + "\uD83D\uDCF1"))
        assertEquals("1".repeat(39_999) + "?", pasted())
        clipboard.setPrimaryClip(ClipData.newPlainText("", "\uD83D\uDCF1 1234567 \uDCF1"))
        assertEquals("\uD83D\uDCF1 1234567 ?", pasted())
    }

    /** 클립보드를 못 읽게 막은 폰. */
    class ClipboardDenied : Activity() {
        override fun getSystemService(name: String): Any? =
            if (name == Context.CLIPBOARD_SERVICE) throw SecurityException("가짜: 읽지 못해요") else super.getSystemService(name)
    }

    @Test fun a_phone_that_refuses_the_clipboard_gives_an_empty_text() {
        assertEquals("", pasted(BoxScanPlugin(Robolectric.buildActivity(ClipboardDenied::class.java).setup().get())))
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
        assertTrue("쓰다 만 임시 파일이 남지 않아요", scans.listFiles()!!.none { it.name.endsWith(".tmp") })
        val reply = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_OK, data))
        assertNull(reply.error)
        val json = JSONObject(reply.ok!!)
        assertEquals(3000, json.getJSONArray("phones").length())
        // 결과 화면이 실제로 띄운 뒤 "받았어요"라고 알려 줄 때까지 파일은 그대로 있어요.
        // (받는 화면이 그 사이 사라졌다면 이 답은 아무도 못 봐요. 그때는 다음에 앱이 켜질 때 다시 꺼내 줘요.)
        assertTrue("받았다고 하기 전에는 지우지 않아요", file.isFile)
        assertEquals(file.name, json.getString("ack"))
        val ack = Reply()
        plugin.ackResult(call("ackResult", JSONObject().put("token", json.getString("ack")), ack))
        assertNull(ack.error)
        assertTrue("받았다고 하면 지워요", !file.exists())
    }

    // 받았다는 표시는 결과·임시 목록 파일에만 통해요(다른 파일을 지우는 데 쓸 수 없어요).
    @Test fun an_ack_only_removes_result_files() {
        val photo = file("label-1234567-1.jpg")
        val outside = File(activity.filesDir, "keep.json").apply { writeText("{}") }
        for (token in listOf("label-1234567-1.jpg", "../keep.json", "result-live-1/../../keep.json", "", "result-.json", "result-live-abc.json")) {
            val reply = Reply()
            plugin.ackResult(call("ackResult", JSONObject().put("token", token), reply))
            assertTrue("$token", reply.done)
        }
        assertTrue(photo.isFile && outside.isFile)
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

    private fun pending(args: JSONObject = JSONObject()): JSONObject {
        val reply = Reply()
        plugin.pendingResult(call("pendingResult", args, reply))
        assertNull(reply.error)
        return JSONObject(reply.ok!!)
    }

    private fun ack(token: String) = plugin.ackResult(call("ackResult", JSONObject().put("token", token), Reply()))

    // 0단계 시험 화면([찍기 시작])에서 연 찍기만 시험 표시를 달아요(2차 점검 SCAN-1). 입고·재고조사 등 일하는 찍기는 인자가 없어요.
    @Test fun only_the_test_entry_opens_the_scan_screen_in_test_mode() {
        val test = plugin.liveIntent(call("scanLive", JSONObject().put("test", true), Reply()))
        assertEquals(LiveScanActivity::class.java.name, test.component!!.className)
        assertTrue(test.getBooleanExtra(LiveScanActivity.EXTRA_TEST, false))
        for (args in listOf("{}", "{\"test\":false}", "null", "{\"test\":\"x\"}")) {
            val work = plugin.liveIntent(Invoke(1L, "scanLive", 0L, 1L, { _, _ -> }, args, mapper))
            assertEquals(LiveScanActivity::class.java.name, work.component!!.className)
            assertFalse(args, work.getBooleanExtra(LiveScanActivity.EXTRA_TEST, false))
        }
    }

    // 찍다가 홈으로 나갔다가 앱 아이콘으로 돌아오면 안드로이드가 찍는 화면을 결과 없이 닫아요.
    // 그때는 임시로 적어 둔 목록을 돌려줘요(빈 결과가 아니라).
    @Test fun a_scan_screen_closed_by_the_system_gives_back_the_list_it_saved() {
        assertTrue(ScanJson.writeDraft(activity, liveJson("1234567", "7654321")))
        val reply = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_CANCELED, null))
        val json = JSONObject(reply.ok!!)
        assertEquals(2, json.getJSONArray("phones").length())
        assertTrue("임시로 적어 둔 목록이라는 표시", json.getBoolean("draft"))
        // 건넨 목록은 '못 받은 결과'로 이름이 바뀌어 남아요(다음에 찍는 목록과 섞이지 않고, 받았다고 할 때까지 지워지지 않아요)
        assertTrue(!File(scans, ScanJson.DRAFT_FILE).exists())
        val handed = File(scans, json.getString("ack"))
        assertTrue(handed.name.startsWith("result-live-"))
        assertTrue("받았다고 하기 전에는 지우지 않아요", handed.isFile)
        ack(json.getString("ack"))
        assertTrue(!handed.exists())
        // 적어 둔 것이 없으면 예전처럼 빈 결과
        val empty = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), empty), androidx.activity.result.ActivityResult(Activity.RESULT_CANCELED, null))
        assertEquals(0, JSONObject(empty.ok!!).getJSONArray("reads").length())
        assertTrue(!JSONObject(empty.ok!!).has("ack"))
    }

    // 임시 목록을 쓰다가 저장 공간이 떨어지거나 앱이 꺼지면 파일이 깨질 수 있어요. 그래도 앱이 꺼지지 않고,
    // 새로 쓰기에 실패해도 앞서 적어 둔 온전한 목록은 그대로 남아요(임시 파일에 쓴 뒤 바꿔치기해요).
    @Test fun a_broken_saved_list_never_crashes_the_app() {
        File(scans, ScanJson.DRAFT_FILE).writeText("{\"phones\":[{\"brand\":\"갤") // 쓰다 만 파일
        val reply = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_CANCELED, null))
        assertNull(reply.error)
        assertEquals(0, JSONObject(reply.ok!!).getJSONArray("reads").length()) // 빈 결과
        // 깨진 파일은 다시 내놓지 않게 옆으로 치워요. 지우지는 않아요(안에 남은 번호를 나중에라도 꺼내 볼 수 있게).
        assertTrue("깨진 파일은 다시 내놓지 않아요", scans.listFiles()!!.none { it.name.startsWith("result-") && it.name.endsWith(".json") })
        val aside = scans.listFiles()!!.single { it.name.endsWith(".bad") }
        assertEquals("{\"phones\":[{\"brand\":\"갤", aside.readText())
        File(scans, ScanJson.DRAFT_FILE).writeText("")
        assertTrue(pending().isNull("live"))
        assertTrue("또 물어도 그대로 없어요", pending().isNull("live"))
        // 온전한 목록 위에 새로 쓰기: 끝까지 쓴 뒤에만 바꿔요
        assertTrue(ScanJson.writeDraft(activity, liveJson("1234567")))
        assertTrue(ScanJson.writeDraft(activity, liveJson("1234567", "7654321")))
        assertEquals(2, JSONObject(File(scans, ScanJson.DRAFT_FILE).readText()).getJSONArray("phones").length())
        assertTrue(scans.listFiles()!!.none { it.name.endsWith(".tmp") })
    }

    // 2차 점검 SCAN-3: 찍다가 꺼진 목록(배터리가 다 됨)을 12시간 넘어 앱을 켜서 이어 받을 때(resume)도 꺼내요(재고조사 80대가 '없는 것'이 되지 않게).
    // 그냥 켤 때(0단계 첫 화면)는 12시간 넘은 목록을 갑자기 띄우지 않고, 건너뛴 찍기 결과 수(stale)만 알려 줘요.
    @Test fun a_cut_off_list_older_than_12_hours_is_still_given_to_a_resume() {
        val hours = 60 * 60 * 1000L
        ScanJson.markRound(activity, System.currentTimeMillis() - 14 * hours) // 이번 찍기를 연 때(그 뒤에 적은 목록이 이번 찍기의 것)
        ScanJson.writeDraft(activity, liveJson("1234567", "7654321"))
        File(scans, ScanJson.DRAFT_FILE).setLastModified(System.currentTimeMillis() - 13 * hours)
        val plain = pending()
        assertTrue(plain.isNull("live"))
        assertEquals("건너뛴 것을 알려요", 1, plain.getInt("stale"))
        val parked = scans.listFiles()!!.single { it.name.startsWith("result-live-") }
        assertEquals(2, ScanJson.pending(activity, "live", maxAgeMs = ScanJson.RESUME_MAX_AGE_MS)!!.second.getJSONArray("phones").length())
        val resumed = pending(JSONObject().put("resume", true))
        assertEquals(2, resumed.getJSONObject("live").getJSONArray("phones").length())
        assertEquals(parked.name, resumed.getJSONObject("live").getString("ack"))
        assertEquals(0, resumed.getInt("stale"))
        ack(parked.name)
        assertTrue(pending(JSONObject().put("resume", true)).isNull("live"))
        // 7일(앱이 찍은 파일을 지우는 날수)보다 오래된 것은 이어 받기도 꺼내지 않고 건너뛴 수로 알려요
        ScanJson.markRound(activity, System.currentTimeMillis() - 9 * 24 * hours)
        ScanJson.writeDraft(activity, liveJson("1111111"))
        File(scans, ScanJson.DRAFT_FILE).setLastModified(System.currentTimeMillis() - 8 * 24 * hours)
        val tooOld = pending(JSONObject().put("resume", true))
        assertTrue(tooOld.isNull("live"))
        assertEquals(1, tooOld.getInt("stale"))
        // 값을 못 읽으면(예전 판) 그냥 켤 때와 같아요
        val reply = Reply()
        plugin.pendingResult(Invoke(1L, "pendingResult", 0L, 1L, { fn, data -> if (fn == 0L) reply.ok = data else reply.error = data }, "null", mapper))
        assertTrue(JSONObject(reply.ok!!).isNull("live"))
    }

    // SCAN-3 다시 보기: 이어 받기가 7일까지 꺼내는 것은 '이번에 꺼진 찍기'(마지막으로 찍기를 연 뒤에 적은 것)의 목록뿐이에요.
    // 그 전에 다른 일(번호 찾기 등)에서 남은 받지 않은 목록은 12시간 규칙 그대로예요: 이번 찍기가 0대로 꺼졌을 때 사흘 전 다른 목록이
    // 재고조사에 '찍음'으로 붙으면 안 되고, 이번 찍기에서 잃은 것도 없으니 "불러오지 못했어요"라고 알리지도 않아요.
    @Test fun a_resume_never_takes_an_older_list_from_another_scan() {
        val days = 24 * 60 * 60 * 1000L
        ScanJson.writeDraft(activity, liveJson("1234567", "7654321"))
        File(scans, ScanJson.DRAFT_FILE).setLastModified(System.currentTimeMillis() - 3 * days)
        assertTrue("그냥 켤 때는 12시간이 넘어 건너뛰어요", pending().isNull("live"))
        val other = scans.listFiles()!!.single { it.name.startsWith("result-live-") }
        // 언제 찍기를 열었는지 모르면(예전 판에서 연 찍기) 오래된 목록을 붙이지 않고, 못 꺼냈다고 알려요
        val unknown = pending(JSONObject().put("resume", true))
        assertTrue(unknown.isNull("live"))
        assertEquals(1, unknown.getInt("stale"))
        // 사흘 뒤 재고조사 찍기를 열었는데 한 대도 찍기 전에 꺼졌어요
        plugin.scanLive(call("scanLive", JSONObject(), Reply()))
        val resumed = pending(JSONObject().put("resume", true))
        assertTrue("다른 일의 목록을 붙이지 않아요", resumed.isNull("live"))
        assertEquals("이번 찍기에서 잃은 것은 없어요", 0, resumed.getInt("stale"))
        assertTrue("지우지는 않아요", other.isFile)
    }

    // SCAN-3 다시 보기: 이어 받는 화면은 찍던 목록(live)을 못 읽은 수(live_unreadable)만 봐요. 사진에서 읽기(import)의 깨진 파일은
    // 전체 수(unreadable, 0단계 첫 화면이 알려요)에만 들어가요. 그것 때문에 재고조사에 "다시 찍어 주세요"가 뜨면 안 돼요.
    @Test fun a_broken_photo_import_is_not_a_lost_scan_list() {
        File(scans, "result-import-1.json").writeText("깨진 파일")
        val photo = pending(JSONObject().put("resume", true))
        assertEquals(1, photo.getInt("unreadable"))
        assertEquals(0, photo.getInt("live_unreadable"))
        File(scans, "result-live-2.json").writeText("깨진 파일")
        val live = pending(JSONObject().put("resume", true))
        assertEquals(1, live.getInt("unreadable"))
        assertEquals(1, live.getInt("live_unreadable"))
    }

    // 결과를 받을 첫 화면이 그 사이에 새로 만들어졌으면(폰을 펼침, 시스템이 앱을 껐다 켬) 결과가 전해지지 못해요.
    // 앱이 켜질 때 "아직 못 받은 결과"를 물어서 되살려요.
    @Test fun an_unreceived_result_is_offered_again_when_the_app_starts() {
        assertTrue("받을 것이 없으면 없음", pending().isNull("live") && pending().isNull("import"))
        // [완료]까지 했지만 첫 화면이 못 받은 결과
        ScanJson.resultIntent(activity, liveJson("1234567"))
        val first = pending().getJSONObject("live")
        assertEquals(1, first.getJSONArray("phones").length())
        assertEquals("받았다고 하기 전에는 또 물어도 그대로 줘요", 1, pending().getJSONObject("live").getJSONArray("phones").length())
        ack(first.getString("ack"))
        assertTrue("받았다고 하면 끝", pending().isNull("live"))
        // 임시로 적어 둔 목록도 꺼내요
        ScanJson.writeDraft(activity, liveJson("1111111", "2222222"))
        val draft = pending().getJSONObject("live")
        assertEquals(2, draft.getJSONArray("phones").length())
        assertTrue(draft.getBoolean("draft"))
        ack(draft.getString("ack"))
        // 둘 다 있으면 더 새것부터
        ScanJson.writeDraft(activity, liveJson("1111111"))
        File(scans, ScanJson.DRAFT_FILE).setLastModified(System.currentTimeMillis() - 60_000)
        ScanJson.resultIntent(activity, liveJson("3333333", "4444444", "5555555"))
        val newer = pending().getJSONObject("live")
        assertEquals(3, newer.getJSONArray("phones").length())
        ack(newer.getString("ack"))
        val older = pending().getJSONObject("live")
        assertEquals(1, older.getJSONArray("phones").length())
        ack(older.getString("ack"))
        // 12시간 넘게 지난 것은 꺼내지 않아요(오래된 목록이 갑자기 뜨지 않게)
        ScanJson.writeDraft(activity, liveJson("9999999"))
        File(scans, ScanJson.DRAFT_FILE).setLastModified(System.currentTimeMillis() - 13 * 60 * 60 * 1000L)
        assertTrue(pending().isNull("live"))
        // 사진에서 읽기의 못 받은 결과는 따로 알려 줘요(모양이 달라요)
        ScanJson.resultIntent(activity, JSONObject().put("duration_ms", 1).put("photos", JSONArray()).put("phones", JSONArray()), "import")
        val imported = pending()
        assertTrue(imported.isNull("live"))
        assertTrue(imported.getJSONObject("import").has("ack"))
    }

    // 받는 화면이 같은 앱 안에서 새로 만들어진 경우(검토에서 찾음): 예전 화면이 맡긴 답이 먼저 불려서 결과를 읽지만,
    // 그 답은 사라진 화면으로 가요. 파일을 지우지 않았으니 새 화면이 켜지며 다시 물으면 그대로 받아요.
    @Test fun a_result_read_for_a_screen_that_is_gone_is_still_there_for_the_new_one() {
        val data = ScanJson.resultIntent(activity, liveJson("1234567", "7654321"))
        plugin.liveDone(call("scanLive", JSONObject(), Reply()), androidx.activity.result.ActivityResult(Activity.RESULT_OK, data)) // 사라진 화면으로 간 답
        val again = pending().getJSONObject("live") // 새 화면이 켜지며 물어요
        assertEquals(2, again.getJSONArray("phones").length())
    }

    // 새로 찍기 시작할 때 아직 아무도 못 본 임시 목록이 남아 있으면, 지우지 않고 '못 받은 결과'로 옮겨 둬요.
    @Test fun an_unseen_saved_list_is_parked_not_deleted_when_a_new_scan_starts() {
        ScanJson.writeDraft(activity, liveJson("1234567"))
        ScanJson.parkDraft(activity)
        assertTrue(!File(scans, ScanJson.DRAFT_FILE).exists())
        val parked = pending().getJSONObject("live")
        assertEquals(1, parked.getJSONArray("phones").length())
        assertTrue(parked.getString("ack").startsWith("result-live-"))
        ScanJson.parkDraft(activity) // 없으면 아무 일도 없어요
    }

    // 임시 목록은 두 스레드가 써요(평소에는 저장 스레드, 화면을 떠날 때는 화면 스레드). 늦게 끝난 옛 목록이 새 목록을 덮으면 안 돼요.
    @Test fun an_older_list_never_overwrites_a_newer_one() {
        val book = DraftBook(activity)
        fun numbers() = JSONObject(File(scans, ScanJson.DRAFT_FILE).readText()).getJSONArray("phones").length()
        var built = 0
        book.save(2) { liveJson("1234567", "7654321") }
        book.save(1) { built++; liveJson("1234567") } // 줄 서 있다가 늦게 온 옛 판
        assertEquals(2, numbers())
        book.save(2) { built++; liveJson("1234567") } // 같은 판
        assertEquals("옛 판·같은 판은 만들지도 않아요", 0, built)
        assertEquals(2, numbers())
        book.save(3) { null } // 목록이 비었어요
        assertTrue(!File(scans, ScanJson.DRAFT_FILE).exists())
        book.save(4) { liveJson("1234567") }
        assertEquals(1, numbers())
        // 화면이 끝난 뒤에는(결과를 돌려주고 임시 목록을 지운 뒤) 늦게 온 쓰기가 파일을 되살리지 않아요
        book.close()
        ScanJson.clearDraft(activity)
        book.save(5) { liveJson("1234567", "7654321") }
        assertTrue(!File(scans, ScanJson.DRAFT_FILE).exists())
    }

    // 임시 저장은 안전장치예요. 목록을 글로 바꾸다 실패해도(메모리 부족 등) 앱이 꺼지면 안 되고, 앞서 적은 목록은 그대로 남아야 해요.
    @Test fun a_failed_save_neither_crashes_nor_destroys_the_last_good_list() {
        val book = DraftBook(activity)
        book.save(1) { liveJson("1234567") }
        book.save(2) { throw OutOfMemoryError("가짜") }
        book.save(3) { throw IllegalStateException("가짜") }
        assertEquals(1, JSONObject(File(scans, ScanJson.DRAFT_FILE).readText()).getJSONArray("phones").length())
        book.save(4) { liveJson("1234567", "7654321") } // 그 뒤에는 다시 잘 적어요
        assertEquals(2, JSONObject(File(scans, ScanJson.DRAFT_FILE).readText()).getJSONArray("phones").length())
    }

    // 바코드 자리가 숫자가 아닌 값(계산이 0으로 나뉜 경우 등)이어도 결과를 만들다 멈추지 않아요(JSON은 그런 수를 못 담아요).
    @Test fun a_broken_coordinate_never_breaks_the_result() {
        val reads = ScanJson.reads(listOf(RawRead("SQW3RT5YU8P", "CODE_128", Box(Float.NaN, 1f, Float.POSITIVE_INFINITY, 2f), 5L)))
        val box = reads.getJSONObject(0).getJSONArray("bbox")
        assertEquals(listOf(0.0, 1.0, 0.0, 2.0), (0 until 4).map { box.getDouble(it) })
        assertEquals("SQW3RT5YU8P", reads.getJSONObject(0).getString("raw"))
    }

    // 읽는 방향은 알 때만 적어요(러스트·보고서가 그대로 받아요. 예전 결과처럼 없으면 칸이 없어요).
    @Test fun reads_json_carries_axis_only_when_known() {
        val reads = ScanJson.reads(
            listOf(
                RawRead("SQW3RT5YU8P", "CODE_128", Box(10f, 10f, 110f, 20f), 5L, Axis(10f, 15f, 110f, 15f)),
                RawRead("352593000000016", "CODE_128", Box(10f, 30f, 110f, 40f)),
            ),
        )
        val axis = reads.getJSONObject(0).getJSONArray("axis")
        assertEquals(listOf(10.0, 15.0, 110.0, 15.0), (0 until 4).map { axis.getDouble(it) })
        assertEquals(false, reads.getJSONObject(1).has("axis"))
    }

    // --- 마지막 독립 확인에서 찾은 것: 저장 공간이 없을 때, 전원이 꺼질 때, 목록을 건넨 뒤 ---

    // 저장 공간이 없어 결과 파일을 못 쓰면 결과를 통째로 실어 보내요. 너무 크면(안드로이드가 못 건네요) 확인용 바코드 원문을 빼고 폰 목록만 실어요.
    @Test fun when_the_result_cannot_be_filed_it_still_travels_and_a_huge_one_is_slimmed() {
        storageFull()
        val small = ScanJson.resultIntent(activity, liveJson("1234567"))
        assertNull(small.getStringExtra(ScanJson.EXTRA_RESULT_FILE))
        assertEquals(1, JSONObject(small.getStringExtra(ScanJson.EXTRA_RESULT)!!).getJSONArray("phones").length())
        val manyReads = JSONArray((1..4000).map { JSONObject().put("raw", "SMS942EV" + (1000000 + it)).put("format", "CODE_128").put("bbox", JSONArray(listOf(1.5, 2.5, 3.5, 4.5))).put("t_ms", it) })
        val huge = liveJson(*(1..150).map { (1000000 + it).toString() }.toTypedArray()).put("reads", manyReads)
        assertTrue("시험 전제: 통째로 싣기에는 커요", huge.toString().length > ScanJson.INLINE_MAX_CHARS)
        val text = ScanJson.resultIntent(activity, huge).getStringExtra(ScanJson.EXTRA_RESULT)!!
        assertTrue("건넬 수 있는 크기", text.length <= ScanJson.INLINE_MAX_CHARS)
        assertEquals("폰 목록은 그대로", 150, JSONObject(text).getJSONArray("phones").length())
        assertEquals(0, JSONObject(text).getJSONArray("reads").length())
        // 뺐다는 표시를 붙여요(결과 화면이 "모델 코드를 붙이지 못했어요"라고 알려 줘요). 빼지 않은 결과에는 없어요.
        assertTrue(JSONObject(text).getBoolean("slim"))
        assertFalse(JSONObject(small.getStringExtra(ScanJson.EXTRA_RESULT)!!).has("slim"))
        // 사진에서 읽기 결과는 사진마다 든 바코드 원문을 빼요
        val photos = JSONArray((1..40).map { JSONObject().put("path", "/scans/p$it.jpg").put("found", 2).put("reads", JSONArray((1..100).map { n -> JSONObject().put("raw", "SMS942EV" + (1000000 + n)).put("format", "CODE_128").put("bbox", JSONArray(listOf(1.5, 2.5, 3.5, 4.5))) })) })
        val imported = JSONObject().put("duration_ms", 1).put("scans_dir", scans.path).put("device", JSONObject().put("model", "T").put("sdk", 34)).put("photos", photos)
            .put("phones", JSONArray((1..80).map { JSONObject().put("brand", "갤럭시").put("number", (1000000 + it).toString()).put("source", "사진") }))
        assertTrue(imported.toString().length > ScanJson.INLINE_MAX_CHARS)
        val slim = JSONObject(ScanJson.resultIntent(activity, imported, "import").getStringExtra(ScanJson.EXTRA_RESULT)!!)
        assertEquals(80, slim.getJSONArray("phones").length())
        assertEquals(40, slim.getJSONArray("photos").length())
        assertEquals("/scans/p1.jpg", slim.getJSONArray("photos").getJSONObject(0).getString("path"))
        assertEquals(0, slim.getJSONArray("photos").getJSONObject(0).getJSONArray("reads").length())
        assertTrue(slim.getBoolean("slim"))
    }

    // 0.0.14: 라벨 글씨 보고서(맨 위 labels: 번호마다 읽은 횟수·표·가린 글씨 몇 줄)도 확인용이라, 너무 큰 결과에서는 빼요.
    // 폰마다의 label·label_doubt·code_one_colour와 맨 위 label_keys·text는 그대로예요(결과 화면이 이름을 붙이는 데 써요).
    @Test fun slimClearsLabelDiagnostics() {
        storageFull()
        val numbers = (1..300).map { (1000000 + it).toString() }
        val sample = "SM-A175NZAAKOC 이통사용 / 그레이 제조연월 : 202606 (128GB) IMEI1: ############### " .repeat(3)
        val labels = JSONObject()
        numbers.forEach { n ->
            labels.put(n, JSONObject().put("reads", 30).put("votes", JSONObject().put("SM-A175NZAA", 2)).put("doubts", 1).put("settled", JSONObject.NULL).put("text", JSONArray(List(3) { sample })))
        }
        val json = liveJson(*numbers.toTypedArray()).put("labels", labels)
            .put("label_keys", JSONObject().put("SMA175AA", JSONObject().put("model", "갤럭시 A17").put("colour", "그레이").put("capacity", "128GB").put("label_key", "SM-A175NZAA").put("sources", JSONArray(listOf("1000001")))))
            .put("text", ScanJson.text(TextState.READY, 300, 400L, 0, null))
        val phones = json.getJSONArray("phones")
        for (i in 0 until phones.length()) {
            phones.getJSONObject(i).put("label", JSONObject().put("model", "갤럭시 A17").put("colour", "그레이").put("capacity", "128GB").put("key", "SM-A175NZAA"))
                .put("label_doubt", false).put("code_one_colour", true)
        }
        assertTrue("시험 전제: 통째로 싣기에는 커요", json.toString().length > ScanJson.INLINE_MAX_CHARS)
        val text = ScanJson.resultIntent(activity, json).getStringExtra(ScanJson.EXTRA_RESULT)!!
        assertTrue("건넬 수 있는 크기", text.length <= ScanJson.INLINE_MAX_CHARS)
        val slim = JSONObject(text)
        assertTrue(slim.getBoolean("slim"))
        assertEquals(0, slim.getJSONObject("labels").length())
        assertEquals(300, slim.getJSONArray("phones").length())
        val last = slim.getJSONArray("phones").getJSONObject(299)
        assertEquals("SM-A175NZAA", last.getJSONObject("label").getString("key"))
        assertTrue(last.getBoolean("code_one_colour"))
        assertEquals("SM-A175NZAA", slim.getJSONObject("label_keys").getJSONObject("SMA175AA").getString("label_key"))
        assertEquals("READY", slim.getJSONObject("text").getString("state"))
        assertTrue(slim.getJSONObject("text").isNull("error"))
    }

    // 결과가 파일 없이 통째로 왔으면(저장 공간이 없어 [완료] 결과를 파일로 못 썼어요) 그 결과는 이 답 한 벌뿐이에요.
    // 답이 사라진 화면으로 가면 통째로 잃으니, 화면이 띄웠다고 알려 줄 때까지 앱이 들고 있어요.
    // 찍는 화면이 남겨 둔 옛 임시 목록 파일은 '못 받은 결과'로 옮겨 두고(앱이 꺼지면 이것이라도 남게), 받았다고 하면 같이 지워요.
    @Test fun a_result_that_came_without_a_file_is_kept_until_it_is_shown() {
        assertTrue(ScanJson.writeDraft(activity, liveJson("1234567", "7654321"))) // 저장 공간이 떨어지기 전에 적어 둔 것
        val inline = Intent().putExtra(ScanJson.EXTRA_RESULT, liveJson("1234567", "7654321", "1111111").toString())
        val reply = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_OK, inline))
        val json = JSONObject(reply.ok!!)
        assertEquals("화면에는 온전한 결과를 보여 줘요", 3, json.getJSONArray("phones").length())
        assertFalse("[완료]로 끝낸 결과예요", json.optBoolean("draft", false))
        val token = json.getString("ack")
        assertFalse(File(scans, ScanJson.DRAFT_FILE).exists())
        val parked = scans.listFiles { f -> f.name.startsWith("result-live-") }!!
        assertEquals("옛 임시 목록은 '못 받은 결과'로 옮겨 둬요", 1, parked.size)
        // 답이 사라진 화면으로 갔으면: 새 화면이 물을 때 옛 목록(2대)이 아니라 온전한 결과(3대)를 줘요
        val again = pending().getJSONObject("live")
        assertEquals(3, again.getJSONArray("phones").length())
        assertFalse(again.optBoolean("draft", false))
        assertEquals("같은 결과예요", token, again.getString("ack"))
        ack(token)
        assertTrue("받았다고 하면 끝", pending().isNull("live"))
        assertFalse("옛 임시 목록도 같이 지워요(이미 본 목록의 옛 판이 또 뜨지 않게)", parked[0].exists())
        // 남겨 둔 임시 목록이 없어도 마찬가지로 들고 있어요
        val bare = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), bare), androidx.activity.result.ActivityResult(Activity.RESULT_OK, Intent().putExtra(ScanJson.EXTRA_RESULT, liveJson("1234567").toString())))
        val bareToken = JSONObject(bare.ok!!).getString("ack")
        assertEquals(1, pending().getJSONObject("live").getJSONArray("phones").length())
        ack(bareToken)
        assertTrue(pending().isNull("live"))
        // 한 장 찍기(임시 목록을 쓰지 않는 화면)의 결과는 찍는 화면의 임시 목록을 건드리지 않아요
        assertTrue(ScanJson.writeDraft(activity, liveJson("2222222")))
        val photo = Reply()
        plugin.photoDone(call("scanPhoto", JSONObject(), photo), androidx.activity.result.ActivityResult(Activity.RESULT_OK, Intent().putExtra(ScanJson.EXTRA_RESULT, ScanJson.emptyPhoto(activity).toString())))
        assertNull(photo.error)
        assertTrue(File(scans, ScanJson.DRAFT_FILE).isFile)
    }

    // 임시 저장에 실패했으면(저장 공간이 잠깐 모자랐어요) 같은 목록을 다음에 다시 적어 봐요.
    // "적으려 해 봤다"를 "적었다"로 치면, 화면을 떠나는 순간의 저장이 건너뛰어져서 마지막 폰이 빠져요.
    @Test fun a_save_that_failed_is_tried_again() {
        val book = DraftBook(activity)
        fun numbers() = JSONObject(File(scans, ScanJson.DRAFT_FILE).readText()).getJSONArray("phones").length()
        book.save(1) { liveJson("1234567") }
        storageFull()
        book.save(2) { liveJson("1234567", "7654321") }
        assertEquals("못 적었어요(앞의 것은 그대로)", 1, numbers())
        ScanJson.write = realWrite
        book.save(2) { liveJson("1234567", "7654321") } // 화면을 떠나는 순간, 같은 판을 다시
        assertEquals(2, numbers())
        var built = 0
        book.save(2) { built++; liveJson("1234567") }
        assertEquals("적은 판은 다시 만들지 않아요", 0, built)
    }

    // 찍는 화면의 임시 목록을 누가 가져가면(첫 화면이 결과로 받아 감) 그 화면은 더는 쓰지 않아요.
    // 가져간 뒤에 다시 쓰면 주인 없는 목록이 남아서, 다음에 앱을 켤 때 이미 받은 목록이 또 떠요.
    @Test fun a_list_that_was_handed_out_is_never_written_again_by_its_screen() {
        val mine = ScanJson.draftSession()
        val book = DraftBook(activity, mine)
        book.save(1) { liveJson("1234567") }
        val handed = ScanJson.parkDraft(activity)!!
        assertTrue("가져가면 차례가 바뀌어요", ScanJson.draftSession() != mine)
        book.save(2) { liveJson("1234567", "7654321") } // 그 화면에 줄 서 있던 쓰기
        assertFalse(File(scans, ScanJson.DRAFT_FILE).exists())
        assertFalse(ScanJson.writeDraft(activity, liveJson("1234567"), mine))
        assertFalse(File(scans, ScanJson.DRAFT_FILE).exists())
        // 그 뒤에 새로 찍기 시작한 화면의 목록을 예전 화면이 지우지도 못해요
        assertTrue(ScanJson.writeDraft(activity, liveJson("9999999")))
        assertFalse(ScanJson.clearDraft(activity, mine))
        book.save(3) { null }
        assertTrue(File(scans, ScanJson.DRAFT_FILE).isFile)
        assertEquals(1, JSONObject(handed.readText()).getJSONArray("phones").length())
        // 가져갈 것이 없어도(빈 목록) 차례는 바뀌어요: 닫히는 화면이 그 뒤에 새 목록을 적어 남기면 안 돼요
        val before = ScanJson.draftSession()
        ScanJson.clearDraft(activity)
        assertNull(ScanJson.parkDraft(activity))
        assertTrue(ScanJson.draftSession() != before)
    }

    // --- 0.0.12: 저장 공간이 꽉 찬 폰에서도 찍던 목록을 넘겨요(독립 검토에서 찾음) ---

    /** 찍는 화면이 결과 없이 닫혔을 때(홈 → 앱 아이콘) 첫 화면이 받는 답. */
    private fun cancelledScan(): JSONObject {
        val reply = Reply()
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_CANCELED, null))
        assertNull(reply.error)
        return JSONObject(reply.ok!!)
    }

    private fun phoneCount(json: JSONObject) = json.optJSONArray("phones")?.length() ?: 0

    // 저장 공간이 없어 임시 목록을 파일에 못 적어도, 앱이 살아 있는 동안에는 그 목록을 들고 있다가 건네요.
    // 들고 있지 않으면: 찍다가 홈 → 앱 아이콘으로 돌아왔을 때 건넬 파일이 없어서, 찍은 폰이 모두 말없이 사라져요.
    @Test fun a_list_that_could_not_be_written_is_still_handed_over_while_the_app_lives() {
        val book = DraftBook(activity)
        book.save(1) { liveJson("1234567") } // 자리가 있을 때 적은 것(1대)
        storageFull()
        book.save(2) { liveJson("1234567", "7654321", "1111111") } // 못 적은 더 새 목록(3대)
        val json = cancelledScan()
        assertEquals("못 적은 더 새 목록을 건네요", 3, phoneCount(json))
        assertTrue("임시로 적어 둔 목록이라는 표시", json.getBoolean("draft"))
        // 파일에 남아 있던 옛 목록(1대)은 '못 받은 결과'로 옮겨 둬요(앱이 꺼지면 이것이라도 남게). 화면이 새 목록을 띄웠다고 하면 같이 지워요.
        assertFalse(File(scans, ScanJson.DRAFT_FILE).exists())
        val older = scans.listFiles()!!.single { it.name.startsWith("result-live-") }
        assertEquals(1, JSONObject(older.readText()).getJSONArray("phones").length())
        ack(json.getString("ack"))
        assertFalse(older.exists())
        // 한 번 받은 것은 다시 내놓지 않아요
        assertTrue(pending().isNull("live"))
        assertEquals(0, phoneCount(cancelledScan()))
        // 처음부터 자리가 없어서 파일이 아예 없어도 건네요
        DraftBook(activity).save(1) { liveJson("5555555", "6666666") }
        val bare = cancelledScan()
        assertEquals(2, phoneCount(bare))
        assertTrue(bare.getBoolean("draft"))
        ack(bare.getString("ack"))
        assertTrue(pending().isNull("live"))
    }

    // 건네는 순간에 자리가 다시 났으면 그때라도 파일에 적어서 건네요(결과 화면이 못 받고 앱이 꺼져도 폰에 남게).
    @Test fun an_unwritten_list_is_written_at_hand_over_when_there_is_room_again() {
        storageFull()
        DraftBook(activity).save(1) { liveJson("1234567", "7654321") }
        assertFalse(File(scans, ScanJson.DRAFT_FILE).exists())
        ScanJson.write = realWrite // 그 사이 자리가 났어요
        val json = cancelledScan()
        assertEquals(2, phoneCount(json))
        assertEquals("이제 파일에 있어요", 2, JSONObject(File(scans, json.getString("ack")).readText()).getJSONArray("phones").length())
    }

    // 들고 있는 목록은 늘 가장 새 목록이어야 해요.
    @Test fun the_unwritten_list_kept_in_memory_is_always_the_newest() {
        // 늦게 온 옛 판이 새 판을 밀어내지 않아요(임시 목록은 두 스레드가 적어요)
        storageFull()
        val book = DraftBook(activity)
        var built = 0
        book.save(2) { liveJson("1234567", "7654321") }
        book.save(1) { built++; liveJson("1234567") }
        assertEquals("더 새 판을 적어 본 뒤에는 옛 판을 만들지도 않아요", 0, built)
        val first = cancelledScan()
        assertEquals(2, phoneCount(first))
        ack(first.getString("ack"))
        // 그 뒤에 적는 데 성공하면 들고 있던 것은 버려요(파일이 가장 새것이에요)
        val next = DraftBook(activity)
        next.save(1) { liveJson("1234567") } // 못 적음
        ScanJson.write = realWrite
        next.save(2) { liveJson("1234567", "7654321") } // 적음
        val second = cancelledScan()
        assertEquals(2, phoneCount(second))
        assertEquals(2, JSONObject(File(scans, second.getString("ack")).readText()).getJSONArray("phones").length())
        ack(second.getString("ack"))
        // 목록을 다 지우면 들고 있던 것도 버려요(지운 번호가 되살아나지 않게)
        storageFull()
        val third = DraftBook(activity)
        third.save(1) { liveJson("1234567") }
        third.save(2) { null }
        assertEquals(0, phoneCount(cancelledScan()))
        // 차례가 지난 화면이 뒤늦게 적으려던 것은 들고 있지 않아요(이미 건넨 목록이에요)
        val old = ScanJson.draftSession()
        ScanJson.parkDraft(activity)
        assertFalse(ScanJson.writeDraft(activity, liveJson("9999999"), old))
        assertEquals(0, phoneCount(cancelledScan()))
        assertTrue(pending().isNull("live"))
    }

    // 파일 없이 건넨 목록은, 결과 화면이 띄웠다고 알려 줄 때까지 들고 있어요(파일로 건넨 결과와 같아요).
    // 답이 사라진 화면으로 갔거나 화면이 다른 일을 하느라 못 띄웠으면, 다시 물을 때 또 줘요.
    @Test fun an_unwritten_list_stays_until_the_page_says_it_was_shown() {
        storageFull()
        DraftBook(activity).save(1) { liveJson("1234567", "7654321") }
        val lost = cancelledScan() // 이 답은 사라진 화면으로 갔어요
        assertEquals(2, phoneCount(lost))
        val again = pending().getJSONObject("live") // 새 화면이 켜지며 물어요
        assertEquals(2, again.getJSONArray("phones").length())
        assertTrue(again.getBoolean("draft"))
        assertEquals("같은 목록이에요", lost.getString("ack"), again.getString("ack"))
        assertEquals("받았다고 하기 전에는 또 물어도 줘요", 2, pending().getJSONObject("live").getJSONArray("phones").length())
        ack(again.getString("ack"))
        assertTrue("받았다고 하면 끝", pending().isNull("live"))
        // 첫 화면이 새로 만들어져 물을 때, 찍는 화면이 못 적고 들고 있던 목록도 같이 건네요
        val book = DraftBook(activity)
        book.save(1) { liveJson("3333333") }
        val asked = pending().getJSONObject("live")
        assertEquals(1, asked.getJSONArray("phones").length())
        assertTrue(asked.getBoolean("draft"))
        ack(asked.getString("ack"))
        assertTrue(pending().isNull("live"))
    }

    // 받는 쪽이 끝내 받았다고 하지 않는 일이 되풀이돼도, 들고 있는 목록이 끝없이 쌓이지 않아요(가장 새것 네 개만 들고 있어요).
    @Test fun lists_kept_in_memory_do_not_pile_up_without_bound() {
        storageFull()
        val tokens = (1..6).map { n ->
            DraftBook(activity).save(1) { liveJson(*Array(n) { i -> "${1000000 + i}" }) }
            val lost = cancelledScan() // 이 답들은 모두 사라진 화면으로 갔어요
            assertEquals(n, phoneCount(lost))
            lost.getString("ack")
        }
        assertEquals("이름표는 서로 달라요", 6, tokens.toSet().size)
        // 새 화면이 물으면 가장 새것부터 하나씩 줘요. 네 개까지만 남아 있어요.
        val got = ArrayList<Int>()
        while (got.size < 10) {
            val live = pending().optJSONObject("live") ?: break
            got.add(live.getJSONArray("phones").length())
            ack(live.getString("ack"))
        }
        assertEquals(listOf(6, 5, 4, 3), got)
    }

    // [완료]로 끝낸 결과가 통째로 왔으면(파일을 못 썼어요) 그 결과가 온전한 목록이에요.
    // 찍는 동안 못 적고 들고 있던 옛 임시 목록은 버려요(이미 본 목록의 옛 판이 다시 뜨면 두 번 세게 돼요).
    // 그 대신 온전한 결과를 화면이 받았다고 할 때까지 들고 있어요: 이 답이 사라진 화면으로 가면 그것이 하나뿐인 목록이에요.
    @Test fun a_finished_result_that_could_not_be_filed_is_kept_until_the_page_shows_it() {
        storageFull()
        DraftBook(activity).save(1) { liveJson("1234567") }
        val reply = Reply()
        val inline = Intent().putExtra(ScanJson.EXTRA_RESULT, liveJson("1234567", "7654321").toString())
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_OK, inline))
        assertEquals(2, phoneCount(JSONObject(reply.ok!!)))
        val token = JSONObject(reply.ok!!).getString("ack")
        // 이 답이 사라진 화면으로 갔어요. 새 화면이 물으면 온전한 결과를 줘요(옛 임시 목록 1대가 아니라).
        val again = pending().getJSONObject("live")
        assertEquals(2, again.getJSONArray("phones").length())
        assertFalse("[완료]로 끝낸 결과예요", again.optBoolean("draft", false))
        assertEquals(token, again.getString("ack"))
        assertEquals("받았다고 하기 전에는 또 물어도 줘요", 2, pending().getJSONObject("live").getJSONArray("phones").length())
        ack(token)
        assertTrue("받았다고 하면 끝", pending().isNull("live"))
        assertEquals("못 적고 들고 있던 옛 임시 목록이 다시 나오지 않아요", 0, phoneCount(cancelledScan()))
    }

    // 이름표로 온 결과인데 그 목록이 이미 없으면(그 사이 받았다고 했거나 밀려났어요) 빈 결과예요. 앱이 멈추지 않아요.
    @Test fun a_name_tag_for_a_list_that_is_gone_gives_an_empty_result() {
        val reply = Reply()
        val gone = Intent().putExtra(ScanJson.EXTRA_RESULT_HELD, "held-999")
        plugin.liveDone(call("scanLive", JSONObject(), reply), androidx.activity.result.ActivityResult(Activity.RESULT_OK, gone))
        assertNull(reply.error)
        assertEquals(0, phoneCount(JSONObject(reply.ok!!)))
        assertFalse(JSONObject(reply.ok!!).has("ack"))
    }

    // 앞의 찍기가 못 적고 남긴 목록은 다음 찍기와 섞이지 않아요: 따로 '못 받은 결과'가 돼요.
    @Test fun a_list_left_unwritten_by_one_scan_never_mixes_into_the_next() {
        fun numbers(json: JSONObject) = (0 until json.getJSONArray("phones").length()).map { json.getJSONArray("phones").getJSONObject(it).getString("number") }
        storageFull()
        DraftBook(activity).save(1) { liveJson("1111111", "2222222") } // 앞의 찍기가 못 적은 목록(그 답은 아무도 못 받았어요)
        ScanJson.parkDraft(activity) // 새로 찍기 시작
        DraftBook(activity).save(1) { liveJson("3333333") }
        val closed = cancelledScan()
        assertEquals(listOf("3333333"), numbers(closed))
        ack(closed.getString("ack"))
        val older = pending().getJSONObject("live")
        assertEquals(listOf("1111111", "2222222"), numbers(older))
        ack(older.getString("ack"))
        assertTrue(pending().isNull("live"))
    }

    // 더 새 판을 못 적은 뒤에 자리가 났는데, 늦게 온 옛 판이 먼저 적히면 안 돼요(옛 판이 파일이 되고 새 판은 버려져요).
    @Test fun an_older_version_that_arrives_late_is_not_written_over_a_newer_unwritten_one() {
        storageFull()
        val book = DraftBook(activity)
        book.save(2) { liveJson("1234567", "7654321") } // 못 적음
        ScanJson.write = realWrite // 그 사이 자리가 났어요
        book.save(1) { liveJson("1234567") } // 늦게 온 옛 판
        assertFalse(File(scans, ScanJson.DRAFT_FILE).exists())
        assertEquals("건넬 때 새 판을 적어서 건네요", 2, phoneCount(cancelledScan()))
    }

    // 적어 둔 목록을 읽지 못했으면 말없이 '0대'로 보이지 않게 알려 줘요. 깨진 것만 옆으로 치우고, 잠깐 못 읽은 것은 그대로 둬요.
    @Test fun a_saved_list_that_cannot_be_read_is_reported_not_hidden() {
        File(scans, ScanJson.DRAFT_FILE).writeText("{\"phones\":[{\"brand\":\"갤")
        val closed = cancelledScan()
        assertEquals(0, phoneCount(closed))
        assertEquals("찍던 목록이 있었는데 읽지 못했다고 알려요", 1, closed.getInt("unreadable"))
        assertEquals("적어 둔 것이 없었으면 그런 표시도 없어요", 0, cancelledScan().optInt("unreadable", 0))
        // 앱이 켜질 때 묻는 길도 같아요: 깨진 결과는 옆으로 치우고, 있었다는 것은 알려요. 더 오래된 멀쩡한 것은 그대로 줘요.
        ScanJson.resultIntent(activity, liveJson("1234567"))
        val good = scans.listFiles()!!.single { it.name.startsWith("result-live-") && it.name.endsWith(".json") }
        good.setLastModified(System.currentTimeMillis() - 60_000)
        // 깨진 파일은 멀쩡한 결과와 다른 이름이어야 해요. 예전에는 지금 시각으로 이름을 지어서, 결과와 같은 1/1000초에 만들면
        // 이름이 같아 멀쩡한 결과를 덮어썼어요(그래서 이 시험이 가끔 틀렸어요).
        val broken = File(scans, "result-live-1-9.json")
        assertFalse("멀쩡한 결과를 덮어쓰지 않아요", broken.exists())
        broken.writeText("깨진 파일")
        val first = pending()
        assertEquals(1, first.getInt("unreadable"))
        assertEquals(1, first.getJSONObject("live").getJSONArray("phones").length())
        assertEquals("한 번만 알려요", 0, pending().getInt("unreadable"))
        // 잠깐 못 읽은 것(깨진 것이 아님)은 치우지 않아요: 멀쩡한 목록일 수 있으니 다음에 다시 읽어 봐요
        val unreadableNow = File(scans, "result-live-1.json").apply { mkdir() } // 읽으려 하면 오류가 나는 것
        assertNull(ScanJson.load(unreadableNow))
        assertTrue(unreadableNow.exists())
        assertFalse(File(scans, "result-live-1.json.bad").exists())
    }

    private fun waitFor(reply: Reply) {
        val until = System.currentTimeMillis() + 10_000
        while (!reply.done && System.currentTimeMillis() < until) Thread.sleep(20)
        assertTrue("답이 와야 해요", reply.done)
    }

    /** 모델 이름표 명령을 부르고 답을 기다려요(이름표 일은 작업 스레드에서 해요). */
    private fun book(command: String, args: JSONObject = JSONObject()): Reply {
        val reply = Reply()
        val invoke = call(command, args, reply)
        when (command) {
            "models" -> plugin.models(invoke)
            "setModel" -> plugin.setModel(invoke)
            "importModels" -> plugin.importModels(invoke)
            "forgetLearned" -> plugin.forgetLearned(invoke)
            else -> error(command)
        }
        waitFor(reply)
        return reply
    }

    private fun modelsFile() = File(activity.filesDir, "models.txt")

    // 모델 이름표: 결과 화면이 이름을 붙이고(빈 모델이면 지움), 첫 화면이 이름표를 보여 줘요. 파일은 앱 폴더의 models.txt 하나예요.
    @Test fun book_commands_round_trip() {
        val empty = JSONObject(book("models").ok!!)
        assertEquals(0, empty.getJSONArray("entries").length())
        assertFalse(empty.getBoolean("bad"))
        assertFalse(empty.getBoolean("locked"))
        assertEquals(ModelBook.HEADER + "\n", empty.getString("text"))
        val set = book("setModel", JSONObject().put("key", "8806097679431").put("model", "갤럭시 A17").put("colour", "그레이").put("capacity", "128GB"))
        assertNull(set.error)
        val after = JSONObject(set.ok!!)
        val e = after.getJSONArray("entries").getJSONObject(0)
        assertEquals("8806097679431", e.getString("key"))
        assertEquals("갤럭시 A17", e.getString("model"))
        assertEquals("그레이", e.getString("colour"))
        assertEquals("128GB", e.getString("capacity"))
        assertEquals(ModelBook.HEADER + "\n8806097679431 | 갤럭시 A17 | 그레이 | 128GB\n", after.getString("text"))
        assertEquals(after.getString("text"), modelsFile().readText())
        // 색상·용량은 안 보내도 돼요
        assertNull(book("setModel", JSONObject().put("key", "SMS942EV").put("model", "갤럭시 S25")).error)
        val again = JSONObject(book("models").ok!!).getJSONArray("entries")
        assertEquals(2, again.length())
        assertEquals("", again.getJSONObject(1).getString("colour"))
        // 모델이 빈칸이면 그 열쇠를 지워요
        val removed = JSONObject(book("setModel", JSONObject().put("key", "8806097679431").put("model", " ")).ok!!)
        assertEquals(listOf("SMS942EV"), (0 until removed.getJSONArray("entries").length()).map { removed.getJSONArray("entries").getJSONObject(it).getString("key") })
    }

    private fun learnedFile() = File(activity.filesDir, ModelBook.LEARNED_FILE)

    // 0.0.14: 라벨에서 배운 이름(label-models.txt)의 수가 이름표 답에 같이 와요(첫 화면 "라벨에서 배운 이름 n개 [지우기]").
    @Test fun book_reply_counts_learned_names() {
        assertEquals(0, JSONObject(book("models").ok!!).getInt("learned"))
        learnedFile().writeText(ModelBook.HEADER + "\n8806097679431 | 갤럭시 A17 | 그레이 | 128GB\nSMA175AA | 갤럭시 A17 |  | 128GB\n")
        val reply = JSONObject(book("models").ok!!)
        assertEquals(2, reply.getInt("learned"))
        assertEquals("배운 이름은 이름표 목록에 섞이지 않아요", 0, reply.getJSONArray("entries").length())
        assertEquals(2, JSONObject(book("setModel", JSONObject().put("key", "SMS942EV").put("model", "갤럭시 S25")).ok!!).getInt("learned"))
    }

    // [지우기]: 배운 이름만 모두 지워요. 사장님이 붙인 이름표(models.txt)는 그대로예요.
    @Test fun forget_learned_clears_learned_names_only() {
        assertNull(book("setModel", JSONObject().put("key", "SMS942EV").put("model", "갤럭시 S25")).error)
        learnedFile().writeText(ModelBook.HEADER + "\n8806097679431 | 갤럭시 A17 | 그레이 | 128GB\n")
        val reply = book("forgetLearned")
        assertNull(reply.error)
        val after = JSONObject(reply.ok!!)
        assertEquals(0, after.getInt("learned"))
        assertEquals(1, after.getJSONArray("entries").length())
        assertFalse(learnedFile().exists())
        assertTrue(modelsFile().readText().contains("SMS942EV | 갤럭시 S25"))
        // 지울 것이 없어도 돼요
        assertEquals(0, JSONObject(book("forgetLearned").ok!!).getInt("learned"))
    }

    @Test fun book_import_reports_counts() {
        assertNull(book("setModel", JSONObject().put("key", "SMA175AA").put("model", "X")).error)
        val text = "SMA175AA | Y\nSMS942EV | 갤럭시 S25 |  | 256GB\n아무 글\n"
        val first = JSONObject(book("importModels", JSONObject().put("text", text)).ok!!)
        assertEquals(listOf(1, 0, 0, 1, 1), listOf("added", "changed", "same", "skipped", "conflicts").map { first.getInt(it) })
        assertEquals(2, first.getJSONArray("entries").length())
        assertEquals("X", first.getJSONArray("entries").getJSONObject(0).getString("model")) // 이미 붙인 이름은 그대로
        // [넣은 이름으로 바꾸기]
        val again = JSONObject(book("importModels", JSONObject().put("text", text).put("replace", true)).ok!!)
        assertEquals(listOf(0, 1, 1, 1, 0), listOf("added", "changed", "same", "skipped", "conflicts").map { again.getInt(it) })
        assertEquals("Y", again.getJSONArray("entries").getJSONObject(0).getString("model"))
        // 이름표만 읽을 때는 센 수가 0이에요
        val plain = JSONObject(book("models").ok!!)
        assertEquals(listOf(0, 0, 0, 0, 0), listOf("added", "changed", "same", "skipped", "conflicts").map { plain.getInt(it) })
    }

    @Test fun book_command_rejects_bad_key_with_reason() {
        val bad = book("setModel", JSONObject().put("key", "8806097679432").put("model", "갤럭시 A17"))
        assertNull(bad.ok)
        assertTrue(bad.error!!, bad.error!!.contains(ModelBook.BAD_KEY))
        assertFalse(modelsFile().exists())
        val tooMany = book("importModels", JSONObject().put("text", (0..ModelBook.IMPORT_MAX_LINES).joinToString("\n") { "SMS942EV | 갤럭시 S25" }))
        assertTrue(tooMany.error!!, tooMany.error!!.contains(ModelBook.TOO_MANY))
        // 이름표 파일 자리가 폴더면(읽을 수 없음) 잠겨서 고치기를 모두 거절해요
        modelsFile().mkdirs()
        assertTrue(JSONObject(book("models").ok!!).getBoolean("locked"))
        assertTrue(book("setModel", JSONObject().put("key", "SMA175AA").put("model", "X")).error!!.contains(ModelBook.LOCKED))
        assertTrue(book("importModels", JSONObject().put("text", "SMA175AA | X")).error!!.contains(ModelBook.LOCKED))
        assertTrue(modelsFile().isDirectory)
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

    // 2차 점검 SCAN-2: [고치기 → 초안으로] 되돌린 입고 초안의 사진은 [등록]이 만든 사본(앱 폴더 inv/photos/<sha>.jpg)을 가리켜요.
    // 그 폴더의 사진도 작은 그림으로 보여요(안 그러면 2/3 카드마다 '라벨 사진을 열지 못했어요').
    @Test fun a_thumbnail_of_a_registered_copy_comes_back() {
        val copies = File(activity.dataDir, "inv/photos").apply { mkdirs() }
        val copy = File(copies, "a".repeat(64) + ".jpg")
        Bitmap.createBitmap(400, 300, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(30, 30, 200)) }.let { b ->
            copy.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        }
        val reply = Reply()
        plugin.thumb(call("thumb", JSONObject().put("path", copy.path).put("side", 480), reply))
        waitFor(reply)
        assertNull(reply.error)
        assertTrue(JSONObject(reply.ok!!).getString("data").startsWith("data:image/jpeg;base64,"))
        // 그 옆·위 폴더의 파일은 여전히 안 열어요
        val beside = File(activity.dataDir, "inv/secret.jpg").apply { copy.copyTo(this, overwrite = true) }
        val deeper = File(copies, "sub/x.jpg").apply { parentFile!!.mkdirs(); copy.copyTo(this, overwrite = true) }
        for (path in listOf(beside.path, File(copies, "../secret.jpg").path, deeper.path)) {
            val refused = Reply()
            plugin.thumb(call("thumb", JSONObject().put("path", path).put("side", 480), refused))
            waitFor(refused)
            assertNull(path, refused.ok)
            assertNotNull(path, refused.error)
        }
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
