package kr.goodphone.boxscan

import android.graphics.Rect
import android.media.Image
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import androidx.camera.core.ImageInfo
import androidx.camera.core.ImageProxy
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch

/**
 * 찍는 화면의 라벨 글씨(0.0.14): 번호가 읽힌 영상에서 그 라벨 칸을 잘라 글씨 엔진(가짜)에 넘기고, 정해진 이름을 아래 칸과 결과에 넣어요.
 * 엔진이 없거나 준비 중이면 0.0.13과 똑같이 동작하고, [완료] 뒤에 늦게 온 글씨는 버려요. 번호는 모두 가짜예요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LiveTextTest {
    /** 가짜 바코드 엔진: 다음 영상에서 읽힐 바코드를 시험이 정해요(바로 선 영상 좌표). */
    private class ScriptedEngine : ScanEngine {
        @Volatile var next: List<RawRead> = emptyList()
        override fun read(proxy: ImageProxy, tMs: Long): List<RawRead> = next.map { it.copy(tMs = tMs) }
        override fun read(luma: Luma): List<RawRead> = emptyList()
        override val mode: String get() = "가짜"
    }

    /** 흰 카메라 영상(가로 640 × 세로 480, 90도 돌려야 바로 섬 → 바로 선 영상 480 × 640). */
    private class WhiteFrame : ImageProxy {
        private val luma = ByteArray(640 * 480) { 235.toByte() }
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
        override fun toBitmap() = throw UnsupportedOperationException("색 변환이 안 되는 폰")
        override fun getPlanes(): Array<ImageProxy.PlaneProxy> = arrayOf(
            object : ImageProxy.PlaneProxy {
                override fun getRowStride() = 640
                override fun getPixelStride() = 1
                override fun getBuffer(): ByteBuffer = ByteBuffer.wrap(luma)
            },
        )
    }

    private val engine = ScriptedEngine()
    private lateinit var reader: FakeTextReader

    @Before fun setUp() {
        reader = FakeTextReader(TextState.READY, FakeTextReader.A17_GREY)
        LiveScanActivity.engineFactory = { engine }
        LiveScanActivity.textReaderFactory = { reader }
        LiveScanActivity.useCamera = false
    }

    @After fun restore() {
        LiveScanActivity.engineFactory = { ZxingEngine() }
        LiveScanActivity.textReaderFactory = { MlKitTextReader(it) }
        LiveScanActivity.photoDecoder = { PhotoDecoder.decode(it) }
        LiveScanActivity.useCamera = true
        ScanJson.forgetUnwritten()
    }

    private fun launch(): LiveScanActivity = Robolectric.buildActivity(LiveScanActivity::class.java).setup().get()

    private fun root(activity: LiveScanActivity): View = activity.findViewById(android.R.id.content)

    private fun texts(view: View, out: MutableList<String> = mutableListOf()): List<String> {
        if (view is TextView && view.visibility == View.VISIBLE) out += view.text.toString()
        if (view is ViewGroup) for (i in 0 until view.childCount) texts(view.getChildAt(i), out)
        return out
    }

    private fun <T : View> find(view: View, type: Class<T>, match: (T) -> Boolean = { true }): T? {
        if (type.isInstance(view) && match(type.cast(view)!!)) return type.cast(view)
        if (view is ViewGroup) for (i in 0 until view.childCount) find(view.getChildAt(i), type, match)?.let { return it }
        return null
    }

    private fun button(view: View, label: String): Button = find(view, Button::class.java) { it.text.toString() == label }!!

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun waitUntil(what: String, done: () -> Boolean) {
        val until = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < until) {
            idle()
            if (done()) return
            Thread.sleep(20)
        }
        throw AssertionError("기다렸는데 안 됐어요: $what")
    }

    private fun done(activity: LiveScanActivity): JSONObject {
        button(root(activity), "완료").performClick()
        waitUntil("화면이 닫힘") { activity.isFinishing }
        return JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
    }

    /** 바로 선 영상(480 × 640) 가운데쯤의 갤럭시 번호 줄 바코드(길이 200px, 위쪽 라벨 글씨가 영상 안). */
    private fun galaxyNumber(line: String = FakeLabel.A17) = labelBar(line, "CODE_128", 240f, 420f, len = 200f)

    private fun learnedFile() = File(RuntimeEnvironment.getApplication().filesDir, "label-models.txt")

    @Test fun liveLabelSettles() {
        val activity = launch()
        engine.next = listOf(galaxyNumber())
        activity.analyze(WhiteFrame())
        waitUntil("라벨 이름") { texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
        assertEquals(1, reader.reads.get()) // 표의 모델·색·용량이 모두 맞아서 한 번으로 정해져요(같은 번호는 1초 안에 다시 읽지 않아요)
        activity.analyze(WhiteFrame())
        idle()
        assertEquals(1, reader.reads.get())
        // 라벨을 못 읽은 박스(모델 코드가 같은 A17)는 같은 모델 박스의 이름
        activity.onFrame(listOf(labelBar(FakeLabel.A17B, "CODE_128", 240f, 420f, len = 200f)), 0.5f, LiveScanActivity.NUMBER)
        idle()
        // 1초 쉬는 중이라 아직 안 들어갔을 수 있어요
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(1100))
        activity.onFrame(listOf(labelBar(FakeLabel.A17B, "CODE_128", 240f, 420f, len = 200f)), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 같은 모델 박스"))
        val result = done(activity)
        val phones = result.getJSONArray("phones")
        val own = phones.getJSONObject(0).getJSONObject("label")
        assertEquals("own", own.getString("from"))
        assertEquals("SM-A175NZAA", own.getString("key"))
        assertEquals("갤럭시 A17 그레이 128GB", own.getString("name"))
        assertEquals(1, phones.getJSONObject(0).getJSONObject("labels").getInt("reads"))
        val same = phones.getJSONObject(1).getJSONObject("label")
        assertEquals("code", same.getString("from"))
        assertEquals("SMA175AA", same.getString("key"))
        val text = result.getJSONObject("text")
        assertEquals("READY", text.getString("state"))
        assertEquals(1, text.getInt("reads"))
        // 자기 라벨이 정해진 박스가 하나뿐이면 배운 이름표에 적지 않아요(두 박스 넘게 같은 이름일 때만)
        assertFalse(learnedFile().exists())
    }

    @Test fun liveLearnsFromTwoBoxes() {
        // [완료] 때 두 박스 넘게 같은 이름으로 정해진 열쇠를 배운 이름표에 적어요(모델 코드 SMA175AA는 색이 하나라 색까지)
        val activity = launch()
        engine.next = listOf(galaxyNumber())
        activity.analyze(WhiteFrame())
        waitUntil("첫 박스 라벨") { texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(1100))
        engine.next = listOf(galaxyNumber(FakeLabel.A17B))
        activity.analyze(WhiteFrame())
        idle()
        waitUntil("둘째 박스 라벨") {
            val shown = texts(root(activity))
            reader.reads.get() == 2 && shown.contains("갤럭시 A17 그레이 128GB · 라벨 글씨") && !shown.contains("갤럭시 A17 그레이 128GB · 같은 모델 박스")
        }
        val phones = done(activity).getJSONArray("phones")
        assertEquals(2, phones.length())
        val learned = ModelBook.load(learnedFile(), repair = false)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), learned.nameOfKey("SMA175AA"))
    }

    @Test fun liveWithoutEngine() {
        for (state in listOf(TextState.UNAVAILABLE, TextState.PREPARING)) {
            reader = FakeTextReader(state, FakeTextReader.A17_GREY)
            val activity = launch()
            assertTrue("화면이 뜰 때 준비를 부탁해요", reader.prepares.get() >= 1)
            engine.next = listOf(galaxyNumber())
            activity.analyze(WhiteFrame())
            idle()
            val shown = texts(root(activity))
            assertEquals(0, reader.reads.get())
            // 0.0.13처럼: 이름표에 없는 모델 코드는 처음 보는 모델
            assertTrue("$shown", shown.contains("처음 보는 모델 · [완료] 뒤에 이름을 한 번만 붙여 주세요"))
            val note = if (state == TextState.UNAVAILABLE) "글씨 읽기를 못 써요 · 이름표로 찾아요" else "글씨 읽기 준비 중(처음 한 번 내려받아요)"
            assertTrue("$shown", shown.contains(note))
            val result = done(activity)
            val phone = result.getJSONArray("phones").getJSONObject(0)
            assertTrue(phone.isNull("label"))
            assertEquals("SMA175AA", phone.getString("code"))
            assertEquals(state.name, result.getJSONObject("text").getString("state"))
            assertFalse(learnedFile().exists())
        }
    }

    @Test fun liveLateText() {
        val gate = CountDownLatch(1)
        reader.gate = gate
        val activity = launch()
        engine.next = listOf(galaxyNumber())
        activity.analyze(WhiteFrame())
        idle()
        waitUntil("글씨 읽기 시작") { reader.reads.get() == 1 }
        val result = done(activity) // 글씨를 읽는 중에 [완료]
        gate.countDown()
        Thread.sleep(200)
        idle()
        assertTrue(reader.closed)
        assertTrue(result.getJSONArray("phones").getJSONObject(0).isNull("label"))
        assertFalse(learnedFile().exists())
    }

    @Test fun snapshotReadsLabelText() {
        // [사진으로 읽기]: 찍은 사진의 바코드를 읽은 뒤(가짜) 그 사진에서 라벨 글씨도 읽어요. 아는 색이라 사진 한 장으로 정해져요.
        val activity = launch()
        val file = File(ScanJson.scansDir(activity), "photo-1.jpg")
        val white = android.graphics.Bitmap.createBitmap(1200, 900, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.WHITE) }
        file.outputStream().use { white.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) }
        val bar = labelBar(FakeLabel.A17, "CODE_128", 600f, 600f, len = 300f)
        LiveScanActivity.photoDecoder = { PhotoResult(1200, 900, listOf(bar), 10, listOf(1, 0)) }
        activity.photoWorker.execute { activity.photoSaved(file) }
        waitUntil("사진의 라벨 이름") { texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
        val result = done(activity)
        assertEquals(1, result.getJSONObject("text").getInt("photo_reads"))
        assertEquals("own", result.getJSONArray("phones").getJSONObject(0).getJSONObject("label").getString("from"))
    }

    @Test fun iphoneLabelFromText() {
        reader = FakeTextReader(TextState.READY, FakeTextReader.IPHONE_17_PRO)
        val activity = launch()
        val bar = labelBar(FakeLabel.IPHONE_A, "CODE_128", 160f, 420f, len = 200f)
        engine.next = listOf(bar)
        activity.analyze(WhiteFrame())
        waitUntil("첫 읽기") { reader.reads.get() == 1 }
        idle()
        // 아이폰은 한 번 읽어서는 안 정해요(색 이름이 여러 세대에 겹쳐요): 1초 뒤 다른 영상에서 한 번 더 같게 읽혀야 해요
        assertFalse(texts(root(activity)).contains("아이폰 17 Pro 실버 256GB · 라벨 글씨"))
        activity.analyze(WhiteFrame()) // 1초 안에는 같은 번호를 다시 읽지 않아요
        idle()
        assertEquals(1, reader.reads.get())
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(1100))
        engine.next = listOf(bar)
        activity.analyze(WhiteFrame())
        waitUntil("아이폰 라벨 이름") { texts(root(activity)).contains("아이폰 17 Pro 실버 256GB · 라벨 글씨") }
        assertEquals(2, reader.reads.get())
        val label = done(activity).getJSONArray("phones").getJSONObject(0).getJSONObject("label")
        assertEquals("MJRP4KH/A", label.getString("key"))
        assertEquals("MJRP4KH/A", label.getString("label_key")) // 사장님이 이 부품 번호의 이름을 고치면 이 박스도 고친 이름으로
    }
}
