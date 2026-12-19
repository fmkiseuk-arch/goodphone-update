package kr.goodphone.boxscan

import android.content.Context
import android.graphics.Rect
import android.media.Image
import android.os.Looper
import android.os.Vibrator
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
import org.robolectric.shadows.ShadowVibrator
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

    /**
     * 글씨 스레드가 맡은 읽기를 끝내고 표에 넣었는지. [FakeTextReader.reads]는 읽기가 시작될 때 늘어서, 그것만 보고 시계를 넘기거나
     * [완료]를 누르면 글씨 스레드와 경주가 돼요(표에 넣을 때 넘긴 시각이 찍히거나, 보고서에 그 읽기가 빠져요).
     * 글씨 줄 세우기는 화면 안에 숨어 있어서 시험에서만 들여다봐요.
     */
    private fun textIdle(activity: LiveScanActivity): Boolean {
        val field = LiveScanActivity::class.java.getDeclaredField("textQueue").apply { isAccessible = true }
        return (field.get(activity) as TextQueue?)?.busy != true
    }

    /**
     * 같은 번호의 [n]번째 라벨 읽기가 시작될 때까지 [bar]가 보이는 영상을 넣어요. 같은 번호는 지난 읽기를 표에 넣은 때부터
     * [READ_GAP_MS] 뒤에 다시 읽어서, 지난 읽기가 표에 들어간 뒤에 시계를 넘겨요.
     */
    private fun readUntil(activity: LiveScanActivity, bar: RawRead, n: Int) {
        waitUntil("${n - 1}번째 읽기를 표에 넣음") { textIdle(activity) }
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(READ_GAP_MS + 100))
        waitUntil("${n}번째 읽기") {
            if (reader.reads.get() < n) {
                engine.next = listOf(bar)
                activity.analyze(WhiteFrame())
            }
            reader.reads.get() >= n
        }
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
        assertEquals("SM-A175NZAA", own.getString("key"))
        assertEquals("그레이", own.getString("colour"))
        assertEquals(1, result.getJSONObject("labels").getJSONObject("1112223").getInt("reads"))
        assertTrue(phones.getJSONObject(1).isNull("label")) // 같은 모델 코드의 이름은 맨 위 label_keys에
        assertEquals("SM-A175NZAA", result.getJSONObject("label_keys").getJSONObject("SMA175AA").getString("label_key"))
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

    /**
     * 모델 코드가 없는 번호 바코드의 갤럭시 라벨 [lines]: 한 번 읽혀서는 이름이 없고, 1초 뒤 한 번 더 같게 읽히면 아래 칸에 [name]이 나와요
     * (한 표짜리 읽기는 두 번 같게 읽혀야 정해져요).
     */
    private fun settlesAfterTwoReads(lines: List<PixelLine>, name: String) {
        reader = FakeTextReader(TextState.READY, lines)
        val activity = launch()
        val bar = galaxyNumber(FakeLabel.S947)
        engine.next = listOf(bar)
        activity.analyze(WhiteFrame())
        waitUntil("첫 읽기") { reader.reads.get() == 1 }
        waitUntil("첫 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        assertFalse("${texts(root(activity))}", texts(root(activity)).contains("$name · 라벨 글씨"))
        assertEquals(1, reader.reads.get())
        readUntil(activity, bar, 2) // 시계를 1.1초 넘겨요(같은 번호는 1초 안에 다시 읽지 않아요)
        waitUntil("두 번 읽힌 뒤의 라벨 이름") { texts(root(activity)).contains("$name · 라벨 글씨") }
        assertEquals(2, reader.reads.get())
    }

    @Test fun liveFold8SettlesAfterTwoReads() {
        // 폴드8 두 줄 라벨(0.0.15): 용량이 모델 줄 오른쪽 끝(u +0.34)에 있고 색 줄에 제조연월이 붙어 읽혀요.
        // 폴드8 울트라와 글씨가 같은 색이라(숫자 하나 차이 모델) 두 번 같게 읽혀야 정해져요(0.0.14: 안 나와요)
        settlesAfterTwoReads(FakeTextReader.FOLD8_GRAPHITE, "갤럭시 Z 폴드8 그라파이트 256GB")
    }

    @Test fun liveVioletNearSettlesAfterTwoReads() {
        // S26 코발트 바이올렛이 한 글자 다르게(`코발트 바이울렛`) 읽혀도 두 번 같게 읽히면 표의 이름으로 정해져요(0.0.15. 0.0.14: 안 나와요)
        settlesAfterTwoReads(FakeTextReader.S26_VIOLET_NEAR, "갤럭시 S26 코발트 바이올렛 256GB")
    }

    /** 마지막 진동의 모양(Robolectric sdk 34): 한 번 진동 [ONE_BUZZ], 짧게 두 번 [TWO_BUZZES], 아직 없으면 null. 진동기 기록은 모든 화면이 같이 써요. */
    private fun vibration(): List<Long>? =
        shadowOf(RuntimeEnvironment.getApplication().getSystemService(Context.VIBRATOR_SERVICE) as Vibrator).pattern?.toList()

    private val ONE_BUZZ = listOf(80L)
    private val TWO_BUZZES = listOf(0L, 60L, 120L, 60L)

    @Test fun vibratesWhenNamedNotWhenRead() {
        // 사장님 제안: 진동은 번호가 읽힌 순간이 아니라 이름이 나왔을 때 한 번(80ms) = "끝". 진동 올 때까지 대고 있으면 라벨 글씨가 더 읽혀요.
        // 두 번 같게 읽혀야 정해지는 박스(S26 코발트 바이올렛이 한 글자 다르게 읽힘)
        reader = FakeTextReader(TextState.READY, FakeTextReader.S26_VIOLET_NEAR)
        val activity = launch()
        val bar = galaxyNumber(FakeLabel.S947)
        engine.next = listOf(bar)
        activity.analyze(WhiteFrame())
        waitUntil("첫 읽기") { reader.reads.get() == 1 }
        waitUntil("첫 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 4445556"))
        assertNull("번호가 들어간 순간에는 안 울려요", vibration())
        readUntil(activity, bar, 2)
        waitUntil("두 번 읽힌 뒤의 라벨 이름") { texts(root(activity)).contains("갤럭시 S26 코발트 바이올렛 256GB · 라벨 글씨") }
        assertEquals(ONE_BUZZ, vibration())
        // 폰마다 신호는 한 번: 기다리는 시간이 지나도 더 울리지 않아요
        ShadowVibrator.reset()
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(DONE_WAIT_MS + 1000))
        idle()
        assertNull(vibration())
    }

    @Test fun vibratesTwiceWhenNoName() {
        // 6초를 기다려도 이름이 안 나오면 짧은 진동 두 번(소리 없음) = "이름은 못 읽었어요, 넘어가도 돼요". 번호 밑 줄은 라벨 글씨가 보이게 비춰 달라고 해요
        reader = FakeTextReader(TextState.READY, emptyList())
        val activity = launch()
        val bar = galaxyNumber(FakeLabel.galaxy("SMA186AA1112223")) // 앱 표에 없는 모델 코드: ⑥ 모델 코드 이름이 없어요
        engine.next = listOf(bar)
        activity.analyze(WhiteFrame())
        waitUntil("첫 읽기") { reader.reads.get() == 1 }
        waitUntil("첫 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        assertNull("번호가 들어간 순간에는 안 울려요", vibration())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(DONE_WAIT_MS - 500))
        idle()
        assertNull("아직 기다려요", vibration())
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(600))
        idle()
        assertEquals(TWO_BUZZES, vibration())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
    }

    @Test fun sweepWaitsForEveryBox() {
        // 0.1.0 시험4(매장 27대): 박스를 잇달아 비추면 마지막 박스만 기다려서 앞 박스는 라벨을 한두 번만 읽고 지나갔어요.
        // 이제 앞 박스까지 이름이 나와야 '삑' + 진동 한 번이고, 그동안 아래 칸에 앞 박스를 읽는 중이라고 보여요
        reader = FakeTextReader(TextState.READY, emptyList())
        val activity = launch()
        val first = galaxyNumber(FakeLabel.S947) // 모델 코드 없는 줄 바코드: 라벨 글씨로만 이름이 나와요
        engine.next = listOf(first)
        activity.analyze(WhiteFrame())
        waitUntil("앞 박스 첫 읽기") { reader.reads.get() == 1 }
        waitUntil("앞 박스 첫 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(1100))
        engine.next = listOf(galaxyNumber(FakeLabel.A17B)) // 모델 코드 SMA175AA: 바로 이름이 나와요(⑥)
        activity.analyze(WhiteFrame())
        waitUntil("둘째 박스") { texts(root(activity)).any { it.contains("갤럭시 7778889") } }
        waitUntil("둘째 박스 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        assertNull("앞 박스가 아직이라 안 울려요", vibration())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(waitingNote(1)))
        // 앞 박스를 다시 비추면 라벨 이름이 나오고 그때 한 번 울려요
        reader.lines = FakeTextReader.A17_GREY
        readUntil(activity, first, reader.reads.get() + 1)
        waitUntil("앞 박스 이름이 나오고 울림") { vibration() == ONE_BUZZ }
        assertFalse("${texts(root(activity))}", texts(root(activity)).contains(waitingNote(1)))
    }

    /**
     * 네모 코드(데이터매트릭스)만 보이는 갤럭시 박스: 네모 코드 자리로 찾은 라벨 칸이 [galaxyNumber]의 칸과 같게(번호 줄 바코드 가운데 (240, 420), L 200).
     * 네모 코드 너비 0.095 L, 가운데 u +0.845 · v +0.11.
     */
    private fun matrixOnly() = labelBar(FakeLabel.DM, "DATA_MATRIX", 240f + 0.845f * 200f, 420f + 0.11f * 200f, len = 0.095f * 200f)

    /** 네모 코드 칸 기준 A17 그레이 라벨 줄들([withNumber]면 번호 줄 `CTKSM1112223`도). */
    private fun matrixLines(withNumber: Boolean): List<PixelLine> {
        val w = TextWindows.GALAXY_MATRIX
        val rows = listOf(
            FakeTextReader.at(w, -0.27f, -0.33f, "SM-A175NZAAKOC"),
            FakeTextReader.at(w, -0.27f, -0.25f, "이통사용 / 그레이"),
            FakeTextReader.at(w, -0.20f, -0.18f, "제조연월 : 202606 (128GB)"),
        )
        return if (withNumber) listOf(FakeTextReader.at(w, -0.30f, -0.42f, "CTKSM1112223")) + rows else rows
    }

    @Test fun dataMatrixOnlyBoxReadsLabelWithOwnNumber() {
        // 0.1.0 시험5(매장 20대 중 13대): 라벨 오른쪽 네모 코드만 읽힌 박스 4대는 라벨 글씨를 아예 안 읽었어요.
        // 이제 네모 코드 자리로 라벨 칸을 찾아 읽어요. 글씨에 그 박스 번호가 있을 때만 받고, 늘 한 표라서 두 번 같게 읽혀야 정해져요
        reader = FakeTextReader(TextState.READY, matrixLines(withNumber = true))
        val activity = launch()
        val dm = matrixOnly()
        engine.next = listOf(dm)
        activity.analyze(WhiteFrame())
        waitUntil("첫 읽기") { reader.reads.get() == 1 }
        waitUntil("첫 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 1112223"))
        assertFalse("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨"))
        readUntil(activity, dm, 2)
        waitUntil("두 번 읽힌 뒤의 라벨 이름") { texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
    }

    @Test fun dataMatrixOnlyIgnoresLabelWithoutOwnNumber() {
        // 글씨에 그 박스 번호가 없으면 옆 박스 라벨일 수 있어서 받지 않아요(읽기는 해요)
        reader = FakeTextReader(TextState.READY, matrixLines(withNumber = false))
        val activity = launch()
        val dm = matrixOnly()
        engine.next = listOf(dm)
        activity.analyze(WhiteFrame())
        waitUntil("첫 읽기") { reader.reads.get() == 1 }
        readUntil(activity, dm, 2)
        waitUntil("둘째 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        assertEquals(2, reader.reads.get())
        assertFalse("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨"))
    }

    @Test fun vibratesAtOnceWithoutEngine() {
        // 글씨 읽기를 못 쓰면 기다려도 소용없어서 읽히는 순간 울려요(지금 그대로). 이름이 없는 박스도요
        reader = FakeTextReader(TextState.UNAVAILABLE, emptyList())
        val activity = launch()
        engine.next = listOf(galaxyNumber(FakeLabel.galaxy("SMA186AA1112223")))
        activity.analyze(WhiteFrame())
        idle()
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 1112223"))
        assertEquals(ONE_BUZZ, vibration())
    }

    @Test fun liveWithoutEngine() {
        for (state in listOf(TextState.UNAVAILABLE, TextState.PREPARING)) {
            ShadowVibrator.reset() // 진동 기록은 화면 둘이 같이 써요
            reader = FakeTextReader(state, FakeTextReader.A17_GREY)
            val activity = launch()
            assertTrue("화면이 뜰 때 준비를 부탁해요", reader.prepares.get() >= 1)
            engine.next = listOf(galaxyNumber())
            activity.analyze(WhiteFrame())
            idle()
            assertEquals("글씨 읽기를 못 쓰면 읽히는 순간 울려요", ONE_BUZZ, vibration())
            val shown = texts(root(activity))
            assertEquals(0, reader.reads.get())
            // 글씨 읽기 없이 열쇠·이름표로 찾아요. 0.1.0: 이름표에 없는 모델 코드도 앱 표에 있으면 ⑥ 모델 코드 이름(0.0.13 줄은 표로 못 낼 때만)
            assertTrue("$shown", shown.contains("갤럭시 A17 그레이 128GB · 모델 코드"))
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
        assertEquals("SM-A175NZAA", result.getJSONArray("phones").getJSONObject(0).getJSONObject("label").getString("key"))
    }

    @Test fun doneDuringPhotoSkipsText() {
        // 최종 검토 A2: [사진으로 읽기] 사진을 읽는 중에 [완료]를 누르면 라벨 글씨는 읽지 않아요(사진을 기다리는 시간을 글씨 읽기로 쓰지 않게).
        // 사진의 번호는 그대로 목록에 들어가요
        val activity = launch()
        val file = File(ScanJson.scansDir(activity), "photo-1.jpg")
        val white = android.graphics.Bitmap.createBitmap(1200, 900, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.WHITE) }
        file.outputStream().use { white.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) }
        val bar = labelBar(FakeLabel.A17, "CODE_128", 600f, 600f, len = 300f)
        val decoding = CountDownLatch(1)
        val gate = CountDownLatch(1)
        LiveScanActivity.photoDecoder = {
            decoding.countDown()
            gate.await()
            PhotoResult(1200, 900, listOf(bar), 10, listOf(1, 0))
        }
        activity.photoWorker.execute { activity.photoSaved(file) }
        assertTrue(decoding.await(5, java.util.concurrent.TimeUnit.SECONDS))
        button(root(activity), "완료").performClick() // 사진의 바코드를 읽는 중에 [완료]
        gate.countDown()
        waitUntil("화면이 닫힘") { activity.isFinishing }
        val result = JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
        assertEquals(0, reader.reads.get())
        assertEquals(0, result.getJSONObject("text").getInt("photo_reads"))
        assertEquals(1, result.getJSONArray("phones").length())
    }

    @Test fun iphoneLabelFromText() {
        reader = FakeTextReader(TextState.READY, FakeTextReader.IPHONE_17_PRO)
        val activity = launch()
        val bar = labelBar(FakeLabel.IPHONE_A, "CODE_128", 160f, 420f, len = 200f)
        engine.next = listOf(bar)
        activity.analyze(WhiteFrame())
        waitUntil("첫 읽기") { reader.reads.get() == 1 }
        waitUntil("첫 읽기를 표에 넣음") { textIdle(activity) }
        idle()
        // 아이폰은 한 번 읽어서는 안 정해요(색 이름이 여러 세대에 겹쳐요): 1초 뒤 다른 영상에서 한 번 더 같게 읽혀야 해요
        assertFalse(texts(root(activity)).contains("아이폰 17 Pro 실버 256GB · 라벨 글씨"))
        activity.analyze(WhiteFrame()) // 1초 안에는 같은 번호를 다시 읽지 않아요
        idle()
        assertEquals(1, reader.reads.get())
        readUntil(activity, bar, 2)
        waitUntil("아이폰 라벨 이름") { texts(root(activity)).contains("아이폰 17 Pro 실버 256GB · 라벨 글씨") }
        assertEquals(2, reader.reads.get())
        val label = done(activity).getJSONArray("phones").getJSONObject(0).getJSONObject("label")
        assertEquals("MJRP4KH/A", label.getString("key")) // 사장님이 이 부품 번호의 이름을 고치면 이 박스도 고친 이름으로
    }

    @Test fun needsInternetNote() {
        // 글씨 읽기 부품이 아직 없고 인터넷도 없으면 그렇다고 알려요(처음 한 번 내려받아야 해요). 이름은 0.0.13처럼 찾아요.
        reader = FakeTextReader(TextState.NEEDS_INTERNET, FakeTextReader.A17_GREY)
        reader.lastError = "부품 없음 · 인터넷 없음"
        val activity = launch()
        engine.next = listOf(galaxyNumber())
        activity.analyze(WhiteFrame())
        idle()
        val shown = texts(root(activity))
        assertEquals(0, reader.reads.get())
        assertTrue("$shown", shown.contains("글씨 읽기를 처음 한 번 내려받아야 해요 · 인터넷에 연결해 주세요"))
        assertTrue("$shown", shown.contains("갤럭시 A17 그레이 128GB · 모델 코드")) // 0.1.0 ⑥: 앱 표에 있는 모델 코드
        val text = done(activity).getJSONObject("text")
        assertEquals("NEEDS_INTERNET", text.getString("state"))
        assertEquals("부품 없음 · 인터넷 없음", text.getString("error"))
    }

    @Test fun givenUpShowsOldLine() {
        // 이름이 없는 동안: 6번까지 "라벨 글씨 읽는 중", 그 뒤 "라벨 글씨가 보이게 비춰 주세요", 30번 읽어도 안 정해지면 그만 읽고 0.0.13 안내(설계 점검 1.9)
        reader = FakeTextReader(TextState.READY, emptyList())
        val activity = launch()
        // 앱 표에 없는 모델의 코드: 앱 표에 있는 코드는 0.1.0부터 ⑥ 모델 코드로 이름이 있어서 이 안내가 안 나와요
        val bar = galaxyNumber(FakeLabel.galaxy("SMA186AA1112223"))
        for (i in 1..MAX_TEXT_READS) {
            readUntil(activity, bar, i)
            idle()
            if (i == 1) assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
            if (i == 8) assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
        }
        waitUntil("0.0.13 안내") { texts(root(activity)).contains("처음 보는 모델 · [완료] 뒤에 이름을 한 번만 붙여 주세요") }
        assertFalse(texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
        engine.next = listOf(bar)
        activity.analyze(WhiteFrame())
        idle()
        assertEquals(MAX_TEXT_READS, reader.reads.get())
    }

    @Test fun codeDisagreementLeavesNoName() {
        // 번호 바코드의 모델 코드(SMA175AK = 블랙 코드)와 라벨 SKU(SM-A175NZAA = 그레이)가 어긋나면 이름을 정하지 않아요(의심 하나)
        val activity = launch()
        engine.next = listOf(labelBar(FakeLabel.galaxy("SMA175AK4445556"), "CODE_128", 240f, 420f, len = 200f))
        activity.analyze(WhiteFrame())
        waitUntil("라벨 읽기") { reader.reads.get() == 1 }
        waitUntil("라벨 읽기를 표에 넣음") { textIdle(activity) }
        val result = done(activity)
        assertTrue(result.getJSONArray("phones").getJSONObject(0).isNull("label"))
        assertEquals(1, result.getJSONObject("labels").getJSONObject("4445556").getInt("doubts"))
    }

    @Test fun resultCarriesOwnLabelAndKeyNames() {
        // 결과 JSON(설계 점검 1.2·1.5): 폰마다 자기 라벨만(label), 의심 표시(label_doubt), 모델 코드가 색 하나를 정하는지(code_one_colour).
        // 맨 위에 열쇠별 이름(label_keys, 이름을 낸 박스 번호들), 번호별 라벨 글씨 보고서(labels), 글씨 읽기 상태(text)
        val activity = launch()
        engine.next = listOf(galaxyNumber())
        activity.analyze(WhiteFrame())
        waitUntil("라벨 이름") { texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(1100))
        activity.onFrame(listOf(labelBar(FakeLabel.A17B, "CODE_128", 240f, 420f, len = 200f)), 0.5f, LiveScanActivity.NUMBER)
        idle()
        val result = done(activity)
        val phones = result.getJSONArray("phones")
        val first = phones.getJSONObject(0)
        val own = first.getJSONObject("label")
        assertEquals(listOf("갤럭시 A17", "그레이", "128GB", "SM-A175NZAA"), listOf("model", "colour", "capacity", "key").map { own.getString(it) })
        assertFalse(own.has("from"))
        assertFalse(first.getBoolean("label_doubt"))
        assertTrue(first.getBoolean("code_one_colour"))
        assertFalse(first.has("labels"))
        val second = phones.getJSONObject(1)
        assertEquals("7778889", second.getString("number"))
        assertTrue(second.isNull("label"))
        assertFalse(second.getBoolean("label_doubt"))
        assertTrue(second.getBoolean("code_one_colour"))
        val byCode = result.getJSONObject("label_keys").getJSONObject("SMA175AA")
        assertEquals(listOf("갤럭시 A17", "그레이", "128GB", "SM-A175NZAA"), listOf("model", "colour", "capacity", "label_key").map { byCode.getString(it) })
        assertEquals("1112223", byCode.getJSONArray("sources").getString(0))
        assertEquals(1, byCode.getJSONArray("sources").length())
        val reports = result.getJSONObject("labels")
        assertEquals(1, reports.getJSONObject("1112223").getInt("reads"))
        assertEquals(0, reports.getJSONObject("7778889").getInt("reads"))
        val text = result.getJSONObject("text")
        assertEquals("READY", text.getString("state"))
        assertTrue(text.isNull("error"))
    }
}
