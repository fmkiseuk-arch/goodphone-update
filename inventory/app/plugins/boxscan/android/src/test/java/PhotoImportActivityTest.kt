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
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.CountDownLatch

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

    /** 글씨 읽기(0.0.14)는 못 쓰는 것으로: 이 시험들은 0.0.13 그대로예요(진짜 ML Kit은 폰에서만 만들어요). */
    @Before fun noText() {
        PhotoImportActivity.textReaderFactory = { FakeTextReader(TextState.UNAVAILABLE) }
    }

    @After fun restore() {
        PhotoImportActivity.decoder = { PhotoDecoder.decode(it) }
        PhotoImportActivity.textReaderFactory = { MlKitTextReader(it) }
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

    /** 옆 박스와 붙여 쌓은 아이폰 두 대(모델 시험의 헷갈리는 사진). 번호 KL7MN8BV9C, JH6GF5DS4A. */
    private val stackUpper = labelBar("SKL7MN8BV9C", "CODE_128", 500f, 600f)
    private val stackLower = labelBar("SJH6GF5DS4A", "CODE_128", 500f, 750f)

    /**
     * 가짜 엔진(모델 시험): 사진 가로 폭마다 다른 라벨을 읽어요.
     * 1200 = 아이폰 QW3RT5YU8P 라벨 전체, 1000 = 갤럭시 1112223(A17) 라벨 전체, 900 = 아이폰 QW3RT5YU8P 번호 바코드만,
     * 800 = 아이폰 ZX9CV2BN4M 번호 바코드만, 700 = 쌓인 아이폰 두 대(위 박스의 상품 바코드가 두 번호의 칸에 다 걸려요),
     * 600 = 갤럭시 4445556(A17 블랙 코드) 라벨에 그레이 박스의 상품 바코드(옆 박스 것이 붙음).
     */
    private fun modelDecoder(file: File): PhotoResult {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val reads = when (bounds.outWidth) {
            1200 -> iphoneLabel()
            1000 -> galaxyLabel()
            900 -> listOf(iphoneLabel()[0])
            800 -> listOf(iphoneLabel(FakeLabel.IPHONE_B)[0])
            700 -> listOf(stackUpper, stackLower, labelPlaced(FakeLabel.UPC_A, "UPC_A", stackUpper, 1.89f, -0.21f, 0.91f))
            600 -> galaxyLabel(line = FakeLabel.galaxy("SMA175AK4445556"))
            else -> emptyList()
        }
        return PhotoResult(bounds.outWidth, bounds.outHeight, reads, 12, listOf(reads.size, 0), listOf("그대로"), 0f)
    }

    private fun bookOf(vararg lines: String) =
        File(app.filesDir, "models.txt").writeText(ModelBook.HEADER + "\n" + lines.joinToString("") { "$it\n" })

    private fun shownText(view: View, text: String): TextView? {
        if (view is TextView && view.text.toString() == text) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) shownText(view.getChildAt(i), text)?.let { return it }
        return null
    }

    private fun launch(uris: List<Uri>, fromApp: Boolean): PhotoImportActivity = open(uris, fromApp).get()

    private fun open(uris: List<Uri>, fromApp: Boolean): ActivityController<PhotoImportActivity> {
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
        return controller.setup()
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
        val json = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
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
        val json = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
        // 못 연 사진도 결과에 남겨요(결과 화면이 "열지 못한 사진 1장"이라고 알려 줘요)
        assertEquals(1, json.getJSONArray("photos").length())
        assertTrue(json.getJSONArray("photos").getJSONObject(0).getBoolean("failed"))
        assertEquals(0, json.getJSONArray("phones").length())
    }

    // --- 최종 점검 APPSCAN-4: 아직 읽는 사진이 있는데 [완료]·뒤로를 누르면 말없이 빼고 닫지 않고 물어봐요 ---

    /** 두 장 가운데 첫 장은 다 읽었고, 둘째 장은 [gate]가 열릴 때까지 읽는 중인 화면. */
    private fun halfRead(gate: CountDownLatch): ActivityController<PhotoImportActivity> {
        PhotoImportActivity.decoder = { file -> fakeDecoder(file).also { if (it.width == 800) gate.await() } }
        val screen = open(listOf(shared("label.jpg", photo(1200, 900)), shared("desk.jpg", photo(800, 600))), fromApp = true)
        settle(screen.get(), 1)
        return screen
    }

    /** 떠 있는 물음 창(하나뿐이어야 해요)에서 [label] 버튼을 눌러요. 창의 글을 돌려줘요. */
    private fun answer(label: String): List<String> {
        shadowOf(Looper.getMainLooper()).idle()
        val view = ShadowDialog.getShownDialogs().single { it.isShowing }.window!!.decorView
        val shown = texts(view)
        (button(view, label) ?: throw AssertionError("[$label] 버튼이 없어요: $shown")).performClick()
        shadowOf(Looper.getMainLooper()).idle()
        return shown
    }

    private fun result(activity: PhotoImportActivity) = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)

    @Test fun finishing_while_photos_are_still_being_read_asks_and_can_wait() {
        val gate = CountDownLatch(1)
        val activity = halfRead(gate).get()
        val root = activity.findViewById<View>(android.R.id.content)
        try {
            button(root, "완료")!!.performClick()
            button(root, "완료")!!.performClick() // 급하게 두 번 눌러도 창은 하나예요
            assertFalse("읽는 중인 사진을 말없이 빼고 닫지 않아요", activity.isFinishing)
            val shown = answer("더 기다리기")
            assertTrue("$shown", shown.any { it.contains("아직 1장을 읽는 중") })
            assertFalse(activity.isFinishing)
            // 뒤로 가기도 똑같이 물어봐요
            activity.onBackPressedDispatcher.onBackPressed()
            assertFalse(activity.isFinishing)
            answer("더 기다리기")
            assertFalse(activity.isFinishing)
        } finally {
            gate.countDown()
        }
        settle(activity, 2)
        button(root, "완료")!!.performClick() // 다 읽었으면 묻지 않고 바로 끝나요
        assertTrue(activity.isFinishing)
        assertEquals(2, result(activity).getJSONArray("photos").length())
    }

    @Test fun finishing_now_returns_only_the_photos_read_so_far() {
        val gate = CountDownLatch(1)
        val activity = halfRead(gate).get()
        try {
            button(activity.findViewById(android.R.id.content), "완료")!!.performClick()
            assertFalse("읽는 중인 사진을 말없이 빼고 닫지 않아요", activity.isFinishing)
            answer("지금 끝내기")
            assertTrue(activity.isFinishing)
            val json = result(activity)
            assertEquals(1, json.getJSONArray("photos").length())
            assertEquals("QW3RT5YU8P", json.getJSONArray("phones").getJSONObject(0).getString("number"))
        } finally {
            gate.countDown()
        }
    }

    // 물음 창이 떠 있는 채로 시스템이 화면을 닫아도(다른 앱을 오래 쓴 뒤 등) 창이 남거나 앱이 꺼지지 않아요.
    @Test fun the_question_goes_away_with_the_screen() {
        val gate = CountDownLatch(1)
        val screen = halfRead(gate)
        try {
            button(screen.get().findViewById(android.R.id.content), "완료")!!.performClick()
            shadowOf(Looper.getMainLooper()).idle()
            val dialog = ShadowDialog.getShownDialogs().single { it.isShowing }
            screen.pause().stop().destroy()
            assertFalse("물음 창이 남지 않아요", dialog.isShowing)
        } finally {
            gate.countDown()
        }
    }

    @Test fun photo_rows_show_model_names() {
        bookOf("0195951419190 | 아이폰 18 Pro | 실버 | 256GB")
        PhotoImportActivity.decoder = ::modelDecoder
        val photos = listOf(shared("a.jpg", photo(1200, 900)), shared("b.jpg", photo(1000, 900)), shared("c.jpg", photo(800, 600)), shared("d.jpg", photo(700, 600)))
        val activity = launch(photos, fromApp = true)
        settle(activity, 4)
        val root = activity.findViewById<View>(android.R.id.content)
        val name = shownText(root, "아이폰 18 Pro 실버 256GB")
        assertNotNull("${texts(root)}", name)
        assertTrue("이름은 진한 글씨", name!!.typeface?.isBold == true)
        // 갤럭시 A17: 이름표에 없지만 모델 코드(SMA175AA)로 앱 표 이름이 나와요(0.1.0 ⑥ 모델 코드)
        val byCode = shownText(root, "갤럭시 A17 그레이 128GB")
        assertNotNull("${texts(root)}", byCode)
        assertTrue("이름은 진한 글씨", byCode!!.typeface?.isBold == true)
        val unknown = shownText(root, "모델 모름(상품 바코드가 안 보여요)")
        assertNotNull("${texts(root)}", unknown)
        assertFalse("이름이 없으면 보통 글씨", unknown!!.typeface?.isBold == true)
        assertEquals("${texts(root)}", 2, texts(root).count { it == "모델을 정하지 못했어요(옆 박스 바코드와 헷갈려요)" })
    }

    @Test fun import_result_phones_carry_keys() {
        PhotoImportActivity.decoder = ::modelDecoder
        val photos = listOf(shared("a.jpg", photo(1200, 900)), shared("b.jpg", photo(1000, 900)), shared("c.jpg", photo(800, 600)), shared("d.jpg", photo(700, 600)))
        val activity = launch(photos, fromApp = true)
        settle(activity, 4)
        button(activity.findViewById(android.R.id.content), "완료")!!.performClick()
        val phones = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first).getJSONArray("phones")
        val byNumber = (0 until phones.length()).map { phones.getJSONObject(it) }.associateBy { it.getString("number") }
        val iphone = byNumber.getValue("QW3RT5YU8P")
        assertTrue(iphone.isNull("code"))
        assertEquals("0195951419190", iphone.getString("gtin"))
        assertFalse(iphone.getBoolean("doubt"))
        val galaxy = byNumber.getValue("1112223")
        assertEquals("SMA175AA", galaxy.getString("code"))
        assertEquals(FakeLabel.EAN_A, galaxy.getString("gtin"))
        assertFalse(galaxy.getBoolean("doubt"))
        val bare = byNumber.getValue("ZX9CV2BN4M")
        assertTrue(bare.isNull("code"))
        assertTrue(bare.isNull("gtin"))
        assertFalse(bare.getBoolean("doubt"))
        for (number in listOf("KL7MN8BV9C", "JH6GF5DS4A")) {
            assertTrue(byNumber.getValue(number).isNull("gtin"))
            assertTrue(byNumber.getValue(number).getBoolean("doubt"))
        }
    }

    @Test fun product_barcode_on_two_model_codes_is_left_out() {
        // 완성본: 한 상품 바코드가 모델 코드가 다른 두 박스에 붙었으면 두 박스 모두에서 빼요(찍는 화면과 같아요).
        // 사장님 이름표에 그 상품 바코드의 이름(그레이)이 있어도 블랙 코드 박스에는 자기 모델 코드의 이름이 나와요
        bookOf("8806097679431 | 갤럭시 A17 | 그레이 | 128GB")
        PhotoImportActivity.decoder = ::modelDecoder
        val activity = launch(listOf(shared("b.jpg", photo(1000, 900)), shared("e.jpg", photo(600, 500))), fromApp = true)
        settle(activity, 2)
        val root = activity.findViewById<View>(android.R.id.content)
        assertNotNull("${texts(root)}", shownText(root, "갤럭시 A17 블랙 128GB"))
        assertEquals("${texts(root)}", 1, texts(root).count { it == "갤럭시 A17 그레이 128GB" })
        button(root, "완료")!!.performClick()
        val phones = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first).getJSONArray("phones")
        val byNumber = (0 until phones.length()).map { phones.getJSONObject(it) }.associateBy { it.getString("number") }
        assertEquals(setOf("1112223", "4445556"), byNumber.keys)
        for (p in byNumber.values) assertTrue(p.isNull("gtin"))
        assertEquals("SMA175AK", byNumber.getValue("4445556").getString("code"))
    }

    // 이미 목록에 있는 박스를 다시 찍은 사진(새 번호 없음)이어도, 앞 사진 줄의 모델이 채워져요.
    @Test fun a_later_photo_fills_in_an_earlier_row() {
        bookOf("0195951419190 | 아이폰 18 Pro | 실버 | 256GB")
        PhotoImportActivity.decoder = ::modelDecoder
        val activity = launch(listOf(shared("far.jpg", photo(900, 600)), shared("near.jpg", photo(1200, 900))), fromApp = true)
        settle(activity, 2)
        val root = activity.findViewById<View>(android.R.id.content)
        assertTrue("${texts(root)}", texts(root).contains("사진 2 · 새 번호는 없어요 (이미 목록에 있는 1대)"))
        assertNotNull("${texts(root)}", shownText(root, "아이폰 18 Pro 실버 256GB"))
        assertFalse("${texts(root)}", texts(root).contains("모델 모름(상품 바코드가 안 보여요)"))
    }

    // 카톡 [공유]로 열리면 결과 화면이 없어서 "결과 화면에서 이름을 붙여 주세요"라고 하지 않아요.
    @Test fun shared_photo_does_not_point_to_the_result_screen() {
        PhotoImportActivity.decoder = ::modelDecoder
        // 이름표에 없는 아이폰 상품 바코드(갤럭시 A17 코드는 0.1.0부터 ⑥ 모델 코드로 이름이 나와요)
        val activity = launch(listOf(shared("a.jpg", photo(1200, 900))), fromApp = false)
        settle(activity, 1)
        val root = activity.findViewById<View>(android.R.id.content)
        assertNotNull("${texts(root)}", shownText(root, "처음 보는 모델"))
        assertFalse("${texts(root)}", texts(root).contains("처음 보는 모델 · 결과 화면에서 이름을 붙여 주세요"))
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
