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
import org.robolectric.shadows.ShadowSystemClock
import java.io.File
import java.nio.ByteBuffer
import java.time.Duration
import java.util.concurrent.atomic.AtomicInteger

/**
 * 완성본의 찍는 화면: 통신사 박스는 번호 바코드 앞 글자(짧은 모델 코드)만으로 이름이 나오고, 네모 코드로만 읽힌 박스는 모델만 먼저 보여 주면서
 * 그 줄 바코드를 키워서 다시 읽어요. 번호 표시는 이름이 다 나왔을 때만 초록 ✔이고, 그 전에는 파랑 "읽는 중", 더 가까이 대야 하면 노랑 "가까이"예요.
 * 번호는 모두 가짜예요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LiveFinalTest {
    /** 가짜 바코드 엔진: 다음 영상에서 읽힐 바코드와, 조각 그림(줄 바코드 다시 읽기)에서 읽힐 바코드를 시험이 정해요. */
    private class ScriptedEngine : ScanEngine {
        @Volatile var next: List<RawRead> = emptyList()
        @Volatile var onLuma: (Luma) -> List<RawRead> = { emptyList() }
        val lumaReads = AtomicInteger()
        override fun read(proxy: ImageProxy, tMs: Long): List<RawRead> = next.map { it.copy(tMs = tMs) }
        override fun read(luma: Luma): List<RawRead> {
            lumaReads.incrementAndGet()
            return onLuma(luma)
        }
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
        reader = FakeTextReader(TextState.READY, emptyList()) // 라벨 글씨는 하나도 안 읽혀요(시험마다 바꿔요)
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

    private fun overlay(activity: LiveScanActivity): GuideOverlay = find(root(activity), GuideOverlay::class.java)!!

    /** 지금 화면에 칠해진 번호 [number]의 표시 종류(그 번호의 바코드마다 하나). */
    private fun marks(activity: LiveScanActivity, number: String): List<MarkKind> = overlay(activity).shownMarks.filter { it.label == number }.map { it.kind }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun advance(ms: Long) = ShadowSystemClock.advanceBy(Duration.ofMillis(ms))

    private fun waitUntil(what: String, done: () -> Boolean) {
        val until = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < until) {
            idle()
            if (done()) return
            Thread.sleep(20)
        }
        throw AssertionError("기다렸는데 안 됐어요: $what")
    }

    /** 글씨 스레드가 맡은 읽기를 끝내고 표에 넣었는지([LiveTextTest.textIdle]과 같아요). */
    private fun textIdle(activity: LiveScanActivity): Boolean {
        val field = LiveScanActivity::class.java.getDeclaredField("textQueue").apply { isAccessible = true }
        return (field.get(activity) as TextQueue?)?.busy != true
    }

    /** 영상 한 장을 넣고, 글씨 읽기가 맡겨졌으면 표에 들어갈 때까지 기다려요. */
    private fun frame(activity: LiveScanActivity, reads: List<RawRead>, picture: ImageProxy = WhiteFrame()) {
        engine.next = reads
        activity.analyze(picture)
        waitUntil("글씨 읽기를 표에 넣음") { textIdle(activity) }
        idle()
    }

    /** 글씨 읽기가 모두 [n]번이 될 때까지 [reads]가 보이는 영상을 넣어요(같은 번호는 [READ_GAP_MS] 뒤에 다시 읽어요). */
    private fun readUntil(activity: LiveScanActivity, reads: List<RawRead>, n: Int) {
        var guard = 0
        while (reader.reads.get() < n) {
            if (guard++ > 100) throw AssertionError("글씨 읽기가 ${n}번이 안 돼요: ${reader.reads.get()}")
            advance(READ_GAP_MS + 100)
            frame(activity, reads)
        }
    }

    private fun done(activity: LiveScanActivity): JSONObject {
        button(root(activity), "완료").performClick()
        waitUntil("화면이 닫힘") { activity.isFinishing }
        return JSONObject(ScanJson.readResult(shadowOf(activity).resultIntent)!!.first)
    }

    private fun vibration(): List<Long>? =
        shadowOf(RuntimeEnvironment.getApplication().getSystemService(Context.VIBRATOR_SERVICE) as Vibrator).pattern?.toList()

    private val ONE_BUZZ = listOf(80L)
    private val TWO_BUZZES = listOf(0L, 60L, 120L, 60L)

    private fun learnedFile() = File(RuntimeEnvironment.getApplication().filesDir, "label-models.txt")

    /** 바로 선 영상(480 × 640)의 갤럭시 번호 줄 바코드(길이 [len]px, 위쪽 라벨 글씨가 영상 안). */
    private fun bar(body: String, cy: Float = 420f, len: Float = 200f) = labelBar(FakeLabel.galaxy(body), "CODE_128", 240f, cy, len = len)

    /** 줄 바코드가 (240, 420), 길이 [l]px인 라벨의 네모 코드(가운데 u +0.845 · v +0.11, 너비 0.095 L). */
    private fun square(body: String, l: Float = 220f) =
        labelBar(FakeLabel.galaxy(body), "DATA_MATRIX", 240f + MATRIX_U * l, 420f + MATRIX_V * l, len = MATRIX_SIZE * l)

    private val CREAM = "갤럭시 Z 폴드8 울트라 크림 256GB"

    @Test fun carrierBoxIsNamedFromItsNumberBarcodeAlone() {
        // 통신사 박스의 번호 줄 바코드 "CTKSM…": 라벨 글씨를 하나도 못 읽어도 앱 안 씨앗으로 모델·색·용량이 나오고 바로 끝 신호가 와요
        val activity = launch()
        frame(activity, listOf(bar("CTKSM1112223")))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("$CREAM · 모델 코드"))
        assertEquals(ONE_BUZZ, vibration())
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("CTKSM", phone.getString("code"))
        assertTrue(phone.getBoolean("code_one_colour"))
        val name = phone.getJSONObject("code_name")
        assertEquals(listOf("갤럭시 Z 폴드8 울트라", "크림", "256GB"), listOf("model", "colour", "capacity").map { name.getString(it) })
        assertTrue(phone.isNull("matrix_name"))
        assertTrue(phone.isNull("label"))
        assertFalse("씨앗 이름은 배운 이름표에 적지 않아요", learnedFile().exists())
    }

    @Test fun squareCodeAloneShowsTheModelAndKeepsAsking() {
        // 네모 코드만 읽힌 박스: 앞 3자(AYE)로 모델만 알아요. 이름이 다 나온 것이 아니라서 끝 신호 대신 더 가까이 비추라고 해요
        val activity = launch()
        val dm = square("AYE1112223")
        frame(activity, listOf(dm))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 Z 폴드8 울트라 · ${LiveScanActivity.MODEL_ONLY_HINT}"))
        assertNull("모델만 알 때는 끝 신호가 아니에요", vibration())
        // 후속 검토 C1: 모델만 아는 박스는 초록 ✔가 아니에요(네모 아래 안내도, 번호 표시도). 파랑 "읽는 중"이다가 6초를 기다려도 안 나오면 노랑 "가까이"
        assertEquals("번호 읽음 · 갤럭시 1112223", overlay(activity).statusText)
        assertEquals(GuideOverlay.WHITE, overlay(activity).statusColor)
        activity.onFrame(listOf(dm), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "1112223"))
        advance(DONE_WAIT_MS + 100)
        idle()
        assertEquals(TWO_BUZZES, vibration())
        activity.onFrame(listOf(dm), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "1112223"))
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        val name = phone.getJSONObject("matrix_name")
        assertEquals(listOf("갤럭시 Z 폴드8 울트라", "", ""), listOf("model", "colour", "capacity").map { name.getString(it) })
        assertTrue(phone.isNull("code"))
        assertTrue(phone.isNull("code_name"))
    }

    @Test fun lineBarcodeNextToASquareCodeIsReadAgain() {
        // 네모 코드만 읽힌 박스: 그 옆 줄 바코드 자리를 키워서 한 번 더 읽어요. 읽히면 앞 글자(CTKSM)로 색·용량까지 나와요
        val line = FakeLabel.galaxy("CTKSM1112223")
        engine.onLuma = { crop -> listOf(labelBar(line, "CODE_128", crop.w / 2f, crop.h / 2f, len = crop.w / (RESCUE_SPAN.u1 - RESCUE_SPAN.u0))) }
        val activity = launch()
        val dm = square("AYE1112223")
        frame(activity, listOf(dm))
        assertEquals(1, engine.lumaReads.get())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("$CREAM · 모델 코드"))
        assertEquals(ONE_BUZZ, vibration())
        // 같은 번호는 잠깐 쉬었다가 한 번 더(두 번 읽히면 그만해요)
        frame(activity, listOf(dm))
        assertEquals(1, engine.lumaReads.get())
        advance(RESCUE_GAP_MS + 50)
        frame(activity, listOf(dm))
        assertEquals(2, engine.lumaReads.get())
        advance(RESCUE_GAP_MS + 50)
        frame(activity, listOf(dm))
        assertEquals(2, engine.lumaReads.get())
        val phone = done(activity).getJSONArray("phones").getJSONObject(0)
        assertEquals("CTKSM", phone.getString("code"))
    }

    @Test fun lineBarcodeIsNotReadAgainWhenTheFrameHasIt() {
        val activity = launch()
        frame(activity, listOf(bar("CTKSM1112223"), square("AYE1112223")))
        assertEquals(0, engine.lumaReads.get())
    }

    @Test fun marksTurnGreenOnlyWhenTheNameIsComplete() {
        val activity = launch()
        // 씨앗으로 이름이 다 나온 박스: 들어가자마자 초록 ✔
        val seeded = bar("CTKSM1112223")
        activity.onFrame(listOf(seeded), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.NUMBER), marks(activity, "1112223"))
        advance(1600) // "✔ 번호" 안내가 내려간 뒤
        activity.onFrame(listOf(seeded), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals("이미 목록에 있어요 · 갤럭시 1112223", overlay(activity).statusText)
        // 이름이 아직 없는 박스(씨앗이 없는 코드): 파랑 "읽는 중"
        val plain = bar("CT85M7778889")
        activity.onFrame(listOf(plain), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "7778889"))
        advance(1600)
        activity.onFrame(listOf(plain), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(LiveScanActivity.READING_TEXT, overlay(activity).statusText)
        // 여러 번 읽어도 안 정해지면 노랑 "가까이"
        readUntil(activity, listOf(plain), 6)
        advance(1600)
        activity.onFrame(listOf(plain), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "7778889"))
        assertEquals(LiveScanActivity.closerText(1), overlay(activity).statusText)
        // 라벨이 읽혀서 이름이 나오면 초록 ✔
        reader.lines = FakeTextReader.A17_GREY
        readUntil(activity, listOf(plain), 7)
        waitUntil("라벨 이름") { texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
        activity.onFrame(listOf(plain), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.NUMBER), marks(activity, "7778889"))
    }

    @Test fun cutOffLabelAsksForTheWholeLabel() {
        // 라벨 글씨 칸이 화면 밖으로 나가 있으면(너무 가까이 대거나 치우침) "가까이"가 아니라 라벨이 다 보이게 비추라고 해요
        val activity = launch()
        val cut = bar("CT85M4445556", cy = 60f, len = 300f)
        frame(activity, listOf(cut))
        assertEquals(0, reader.reads.get())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        advance(1600)
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(LiveScanActivity.cutText(1), overlay(activity).statusText)
    }

    @Test fun rescueIsCountedInTheReport() {
        // 다시 읽힌 줄 바코드의 길이는 네모 코드로 어림한 길이(220px)의 1.1배(242px)예요(후속 검토 C4: 어느 쪽이 글씨 칸 기준인지 갈리게)
        val line = FakeLabel.galaxy("CTKSM1112223")
        engine.onLuma = { crop -> listOf(labelBar(line, "CODE_128", crop.w / 2f, crop.h / 2f, len = 1.1f * crop.w / (RESCUE_SPAN.u1 - RESCUE_SPAN.u0))) }
        val activity = launch()
        frame(activity, listOf(square("AYE1112223")))
        val result = done(activity)
        val rescue = result.getJSONObject("text").getJSONObject("rescue")
        assertEquals(1, rescue.getInt("tries"))
        assertEquals(1, rescue.getInt("found"))
        // 다시 읽힌 줄 바코드는 그 박스의 글씨 칸 기준이 돼요(네모 코드로 어림한 칸이 아니라): 그 줄 바코드의 길이가 라벨 크기로 보고서에 남아요
        val scale = result.getJSONObject("labels").getJSONObject("1112223").getJSONArray("scale")
        assertEquals(242.0, scale.getDouble(0), 1.5)
        assertEquals(242.0, scale.getDouble(1), 1.5)
    }

    @Test fun faintLineBesideASquareCodeIsReadAfterSharpening() {
        // 네모 코드 옆 줄 바코드가 번져서 안 읽히면 같은 자리를 또렷하게 해서 한 번 더 봐요(다시 읽기 한 번으로 쳐요). 손본 그림이라 여러 줄에서 나온 값만 받아요
        val plain = ArrayList<Luma>()
        LiveScanActivity.engineFactory = {
            object : ScanEngine by engine {
                override fun bars(luma: Luma, sure: Boolean): List<RawRead> {
                    if (!sure) plain += luma
                    if (!sure || !luma.px.contentEquals(plain.last().sharpened(CRISP_REACH, upDown = false).px)) return emptyList()
                    return listOf(labelBar(FakeLabel.galaxy("CTKSM1112223"), "CODE_128", luma.w / 2f, luma.h / 2f, len = 1.1f * luma.w / (RESCUE_SPAN.u1 - RESCUE_SPAN.u0)))
                }
            }
        }
        val activity = launch()
        // 막대처럼 세로로 선 줄무늬 영상: 막대를 가로질러(옆으로) 또렷하게 한 것만 그림이 달라져요
        frame(activity, listOf(square("AYE1112223")), TestFrame(rotation = 90))
        val rescue = done(activity).getJSONObject("text").getJSONObject("rescue")
        assertEquals(1, plain.size)
        assertFalse(plain[0].px.contentEquals(plain[0].sharpened(CRISP_REACH, upDown = false).px))
        assertEquals(1, rescue.getInt("tries"))
        assertEquals(1, rescue.getInt("found"))
    }

    @Test fun marksStayGreenWhenTextReadingIsUnavailable() {
        // 글씨 읽기를 못 쓰는 폰: 기다려도 소용없어서 0.1.0처럼 모두 초록이에요
        reader = FakeTextReader(TextState.UNAVAILABLE, emptyList())
        val activity = launch()
        activity.onFrame(listOf(bar("CT85M7778889")), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.NUMBER), marks(activity, "7778889"))
    }

    @Test fun aBoxNotInTheListYetIsNotGreenWhenTextReadingIsUnavailable() {
        // 최종 점검 APPSCAN-2: 박스 여럿을 한꺼번에 비추면 한 번에 한 대씩 1초 간격으로 넣어요. 글씨 읽기를 못 쓰는 동안(첫날 부품을 내려받는 중 등)
        // 아직 안 들어간 박스까지 초록 ✔면 다 된 줄 알고 넘어가서 그 박스가 빠져요. 들어갈 때까지는 "읽는 중"이에요
        for (state in listOf(TextState.UNAVAILABLE, TextState.PREPARING)) {
            reader = FakeTextReader(state, emptyList())
            val activity = launch()
            val two = listOf(bar("CT85M7778889", cy = 200f), bar("CT85M4445556", cy = 500f))
            activity.onFrame(two, 0.5f, LiveScanActivity.NUMBER)
            idle()
            assertTrue("$state ${texts(root(activity))}", texts(root(activity)).contains("1대 · 아이폰 0 · 갤럭시 1"))
            assertEquals("$state", listOf(MarkKind.NUMBER), marks(activity, "7778889"))
            assertEquals("$state 아직 목록에 없는 박스", listOf(MarkKind.PENDING), marks(activity, "4445556"))
            assertEquals("✔ 갤럭시 7778889", overlay(activity).statusText)
            advance(1100)
            activity.onFrame(two, 0.5f, LiveScanActivity.NUMBER)
            idle()
            assertTrue("$state ${texts(root(activity))}", texts(root(activity)).contains("2대 · 아이폰 0 · 갤럭시 2"))
            assertEquals("$state", listOf(MarkKind.NUMBER), marks(activity, "7778889"))
            assertEquals("$state", listOf(MarkKind.NUMBER), marks(activity, "4445556"))
        }
    }

    @Test fun smallLabelIsNotReadUntilItComesCloser() {
        // 멀어서 라벨 글씨가 작으면 읽지 않고(틀리게 읽은 표가 쌓이지 않게) 가까이 대라고 해요
        reader = FakeTextReader(TextState.READY, FakeTextReader.A17_GREY)
        val activity = launch()
        val far = bar("CT85M4445556", len = MIN_TEXT_L - 50f)
        frame(activity, listOf(far))
        assertEquals(0, reader.reads.get())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_COME_CLOSER))
        activity.onFrame(listOf(far), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        // 가까이 오면 읽어요
        frame(activity, listOf(bar("CT85M4445556", len = MIN_TEXT_L)))
        waitUntil("라벨 이름") { texts(root(activity)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
        assertEquals(1, reader.reads.get())
    }

    @Test fun namedBoxesGiveTheirTurnToUnnamedOnes() {
        // 다른 길(씨앗)로 이름이 이미 다 나온 박스는 글씨를 가장 나중에 읽어요: 이름이 없는 박스가 먼저예요
        val activity = launch()
        val plain = bar("CT85M7778889", cy = 200f)
        val seeded = bar("CTKSM1112223", cy = 500f)
        frame(activity, listOf(plain))
        readUntil(activity, listOf(plain), 2)
        advance(1100) // 새 폰을 넣고 쉬는 1초가 지나게
        frame(activity, listOf(seeded, plain)) // 씨앗 박스가 처음 보인 영상: 아직 목록에 없어서 덜 읽은 쪽(씨앗 박스)을 읽어요
        assertEquals(3, reader.reads.get())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("$CREAM · 모델 코드"))
        readUntil(activity, listOf(seeded, plain), 5)
        val labels = done(activity).getJSONObject("labels")
        assertEquals(1, labels.getJSONObject("1112223").getInt("reads"))
        assertEquals(4, labels.getJSONObject("7778889").getInt("reads"))
    }

    @Test fun oneClearlyReadBoxTeachesItsShortCode() {
        // 씨앗이 없는 짧은 코드(CT85M): 라벨이 또렷하게(두 번, 어긋남 없이) 읽힌 한 박스로 그 코드의 이름을 배워요
        reader = FakeTextReader(TextState.READY, FakeTextReader.A17_GREY)
        val first = launch()
        val box = bar("CT85M4445556")
        frame(first, listOf(box))
        waitUntil("라벨 이름") { texts(root(first)).contains("갤럭시 A17 그레이 128GB · 라벨 글씨") }
        readUntil(first, listOf(box), 2)
        done(first)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), ModelBook.load(learnedFile(), repair = false).nameOfKey("CT85M"))
        // 다음에 찍을 때: 같은 코드의 다른 박스는 글씨를 못 읽어도 이름이 나와요
        reader = FakeTextReader(TextState.READY, emptyList())
        val second = launch()
        frame(second, listOf(bar("CT85M7778889")))
        assertTrue("${texts(root(second))}", texts(root(second)).contains("갤럭시 A17 그레이 128GB · 같은 모델 박스"))
    }

    @Test fun partlyCutLabelIsMarkedCutNotCloser() {
        // 완성본 검토 S1: 라벨 글씨 칸이 화면 밖으로 조금 나간 박스(가운데는 안)는 잘린 채로 읽어 봐요.
        // 여러 번 읽어도 안 정해지면 "가까이"가 아니라 "라벨 잘림"이에요(더 가까이 대면 더 잘려요)
        val activity = launch()
        val cut = bar("CT85M4445556", cy = 120f, len = 300f)
        frame(activity, listOf(cut))
        assertEquals("잘린 칸도 읽어 봐요", 1, reader.reads.get())
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        readUntil(activity, listOf(cut), 6)
        advance(1600)
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        assertEquals(LiveScanActivity.cutText(1), overlay(activity).statusText)
        // 후속 검토 C6: 물러나서 라벨이 다 보이면 바로 "가까이"가 아니에요(잘린 채 읽은 횟수는 치지 않아요. 따라 하면 다시 잘려요).
        // 다 보이는 라벨을 읽는 동안은 파랑 "읽는 중"이고, 그 라벨을 여섯 번 읽어도 안 정해지면 그때 "가까이"
        val whole = bar("CT85M4445556")
        frame(activity, listOf(whole))
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        readUntil(activity, listOf(whole), 11) // 다 보이는 라벨은 다섯 번째(잘린 채 읽은 여섯 번은 세지 않아요)
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        readUntil(activity, listOf(whole), 12)
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
    }

    @Test fun pulledBackLabelIsReadBeforeAskingToComeCloser() {
        // 후속 검토 C6: 조금 잘린 라벨로 6초를 기다렸으면(짧은 진동 두 번) "라벨 잘림"이에요. 물러나서 라벨이 다 보이면 그때부터 다시 봐요:
        // 다 보이는 라벨을 읽는 동안은 "읽는 중"이고, 그 뒤로 6초가 지나도 이름이 안 나오면 "가까이"
        val activity = launch()
        val cut = bar("CT85M4445556", cy = 120f, len = 300f)
        frame(activity, listOf(cut))
        advance(DONE_WAIT_MS + 100)
        idle()
        assertEquals(TWO_BUZZES, vibration())
        frame(activity, listOf(cut)) // 진동이 올 때까지 잘린 채로 대고 있었어요
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        val whole = bar("CT85M4445556")
        advance(LiveScanActivity.OFF_HOLD_MS) // 나아진 모양은 0.7초 뒤에 화면에 반영해요(마지막 검토 B: 문턱에서 깜빡이지 않게)
        frame(activity, listOf(whole))
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        advance(DONE_WAIT_MS + 100)
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
    }

    @Test fun labelBackInViewIsReadBeforeAskingToComeCloser() {
        // 후속 검토 C6: 라벨 글씨 칸이 화면 밖이라 아예 못 읽던 박스도 같아요. 6초가 지난 뒤에 라벨이 다 보이게 비추면 "가까이"가 아니라 "읽는 중"부터예요
        val activity = launch()
        val out = bar("CT85M4445556", cy = 60f, len = 300f)
        frame(activity, listOf(out))
        advance(DONE_WAIT_MS + 100)
        idle()
        assertEquals(TWO_BUZZES, vibration())
        frame(activity, listOf(out)) // 진동이 올 때까지 라벨이 화면 밖이었어요
        assertEquals(0, reader.reads.get())
        val whole = bar("CT85M4445556")
        advance(LiveScanActivity.OFF_HOLD_MS) // 나아진 모양은 0.7초 뒤에 화면에 반영해요(마지막 검토 B)
        frame(activity, listOf(whole))
        assertEquals(1, reader.reads.get())
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        // 다 보이는 라벨을 여섯 번 읽어도 안 정해지면 "가까이"
        readUntil(activity, listOf(whole), 6)
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
    }

    @Test fun givenUpLabelAsksToComeCloserRightAfterACut() {
        // 후속 검토 C6: 읽을 만큼 읽어서 그만 읽는 박스(다 보이는 라벨 30번)는 잠깐 잘렸다가 다 보이게 된 직후에도 "가까이"예요
        // (더 읽지 않는데 "읽는 중"이라고 하면 안 돼요. 더 가까이 오면 다시 읽어요)
        val activity = launch()
        val whole = bar("CT85M4445556")
        readUntil(activity, listOf(whole), 27)
        frame(activity, listOf(bar("CT85M4445556", cy = 60f, len = 300f))) // 잠깐 라벨이 화면 밖으로 나갔어요
        readUntil(activity, listOf(whole), 30)
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        // 그만 읽어요: 더 비춰도 읽은 횟수가 그대로예요
        advance(READ_GAP_MS + 100)
        frame(activity, listOf(whole))
        assertEquals(30, reader.reads.get())
    }

    @Test fun labelThatCameCloserIsReadBeforeAskingAgain() {
        // 후속 검토: 멀어서 작게 보이던 박스(노랑 "가까이")로 6초가 지났어도(짧은 진동 두 번), 가까이 와서 글씨를 읽을 수 있게 되면 "읽는 중"부터예요
        // (읽기 시작한 박스에 계속 "가까이"라고 하면 더 다가가다 라벨이 잘려요). 그 뒤로 6초가 지나도 이름이 안 나오면 다시 "가까이"
        val activity = launch()
        val far = bar("CT85M4445556", len = MIN_TEXT_L - 50f)
        frame(activity, listOf(far))
        advance(DONE_WAIT_MS + 100)
        idle()
        assertEquals(TWO_BUZZES, vibration())
        frame(activity, listOf(far)) // 진동이 올 때까지 멀리 있었어요
        activity.onFrame(listOf(far), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        val near = bar("CT85M4445556", len = MIN_TEXT_L)
        advance(LiveScanActivity.OFF_HOLD_MS) // 나아진 모양은 0.7초 뒤에 화면에 반영해요(마지막 검토 B)
        frame(activity, listOf(near))
        assertEquals(1, reader.reads.get())
        activity.onFrame(listOf(near), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        advance(DONE_WAIT_MS + 100)
        activity.onFrame(listOf(near), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
    }

    @Test fun labelHoveringAtTheSmallLimitStillTurnsAmber() {
        // 후속 검토: 작게 보였다 크게 보였다 하는 박스(천천히 오락가락)는 읽은 횟수를 이어서 세요. 다 보이는 라벨을 여섯 번 읽어도 안 정해지면
        // 조금 전에 작게 보였어도 "가까이"예요(작게 보일 때마다 다시 세면 끝없이 "읽는 중"이에요)
        val activity = launch()
        val far = bar("CT85M4445556", len = MIN_TEXT_L - 50f)
        val near = bar("CT85M4445556", len = MIN_TEXT_L)
        frame(activity, listOf(far))
        advance(DONE_WAIT_MS + 100)
        idle()
        assertEquals(TWO_BUZZES, vibration())
        var guard = 0
        while (reader.reads.get() < 6) {
            if (guard++ > 50) throw AssertionError("여섯 번이 안 돼요: ${reader.reads.get()}")
            frame(activity, listOf(far))
            advance(LiveScanActivity.OFF_HOLD_MS + 100) // 작게 보인 지 0.7초가 지나야 표시가 바뀌어요(마지막 검토 B)
            frame(activity, listOf(near))
            activity.onFrame(listOf(near), 0.5f, LiveScanActivity.NUMBER)
            idle()
            if (reader.reads.get() < 6) assertEquals("${reader.reads.get()}번 읽음", listOf(MarkKind.PENDING), marks(activity, "4445556"))
        }
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
    }

    @Test fun labelHoveringAtTheCutEdgeKeepsItsMark() {
        // 마지막 검토 B: 라벨이 화면 가장자리에서 잘려 보였다 다 보였다 하면(손이 떨려서 영상마다 달라요) 번호 표시·네모 아래 안내·번호 밑 줄이
        // 영상마다 바뀌어 깜빡였어요. 나아진 모양은 0.7초 이어져야 화면에 반영해요(읽기는 미루지 않아요): 그 전에는 "라벨 잘림" 그대로예요
        val activity = launch()
        val cut = bar("CT85M4445556", cy = 120f, len = 300f)
        val whole = bar("CT85M4445556")
        readUntil(activity, listOf(cut), 6)
        advance(1600) // "번호 읽음" 안내가 내려간 뒤
        frame(activity, listOf(cut))
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
        repeat(3) {
            advance(100)
            frame(activity, listOf(whole)) // 다 보여요(잘려 보인 지 0.1초)
            activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
            idle()
            assertEquals("${it + 1}번째", listOf(MarkKind.CUT), marks(activity, "4445556"))
            assertEquals(LiveScanActivity.cutText(1), overlay(activity).statusText)
            assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
            advance(100)
            frame(activity, listOf(cut)) // 다시 잘려 보여요
            activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
            idle()
            assertEquals("${it + 1}번째", listOf(MarkKind.CUT), marks(activity, "4445556"))
        }
        // 다 보이는 채로 0.7초가 지나면 그때부터 다시 봐요: 파랑 "읽는 중"
        advance(LiveScanActivity.OFF_HOLD_MS)
        frame(activity, listOf(whole))
        activity.onFrame(listOf(whole), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertEquals(LiveScanActivity.READING_TEXT, overlay(activity).statusText)
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        // 나빠진 모양은 바로 반영해요: 다시 잘려 보이면 그 영상에서 바로 "라벨 잘림"
        frame(activity, listOf(cut))
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
    }

    @Test fun labelHoveringAtTheSmallLimitKeepsItsMark() {
        // 마지막 검토 B: 멀어서 작게 보였다 읽을 만하게 보였다 하는 박스도 같아요. 읽을 수 있는 영상에서는 바로 읽지만(읽기는 미루지 않아요)
        // 번호 표시·안내는 작게 보인 지 0.7초가 지나야 "읽는 중"으로 바뀌어요
        val activity = launch()
        val far = bar("CT85M4445556", len = MIN_TEXT_L - 50f)
        val near = bar("CT85M4445556", len = MIN_TEXT_L)
        frame(activity, listOf(far))
        advance(1600) // "번호 읽음" 안내가 내려간 뒤
        frame(activity, listOf(far))
        activity.onFrame(listOf(far), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_COME_CLOSER))
        advance(100)
        frame(activity, listOf(near)) // 읽을 만하게 보여요(작게 보인 지 0.1초)
        assertEquals("읽기는 미루지 않아요", 1, reader.reads.get())
        activity.onFrame(listOf(near), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        assertEquals(LiveScanActivity.closerText(1), overlay(activity).statusText)
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_COME_CLOSER))
        advance(100)
        frame(activity, listOf(far)) // 다시 작게 보여요
        activity.onFrame(listOf(far), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        // 읽을 만하게 보이는 채로 0.7초가 지나면 파랑 "읽는 중"
        advance(LiveScanActivity.OFF_HOLD_MS)
        frame(activity, listOf(near))
        activity.onFrame(listOf(near), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        // 나빠진 모양은 바로 반영해요: 다시 작게 보이면 그 영상에서 바로 "가까이"
        frame(activity, listOf(far))
        activity.onFrame(listOf(far), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
    }

    @Test fun labelComingCloserButCutKeepsItsMarkForAMoment() {
        // 마지막 검토 B: 멀어서 작게 보이던 라벨(노랑 "가까이")이 다가오다가 조금 잘린 모양으로 보여도 같아요. 잘린 칸은 바로 읽어 보지만
        // 번호 표시·안내는 작게 보인 지 0.7초가 지나야 "읽는 중"으로 바뀌어요
        val activity = launch()
        val far = bar("CT85M4445556", len = MIN_TEXT_L - 50f)
        val cut = bar("CT85M4445556", cy = 120f, len = 300f)
        frame(activity, listOf(far))
        advance(1600) // "번호 읽음" 안내가 내려간 뒤
        frame(activity, listOf(far))
        activity.onFrame(listOf(far), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        advance(100)
        frame(activity, listOf(cut)) // 가까이 왔는데 조금 잘려 보여요(작게 보인 지 0.1초)
        assertEquals("읽기는 미루지 않아요", 1, reader.reads.get())
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_COME_CLOSER))
        // 조금 잘린 채로 계속 보여도 기다리는 0.7초는 작게 보인 때부터 세요(잘려 보일 때마다 다시 세면 "가까이"가 끝내 안 풀려요)
        advance(300)
        frame(activity, listOf(cut))
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        advance(LiveScanActivity.OFF_HOLD_MS - 300) // 작게 보인 지 0.8초(조금 잘려 보인 지는 0.4초)
        frame(activity, listOf(cut))
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
    }

    @Test fun labelMovingBackIntoViewKeepsItsMarkForAMoment() {
        // 마지막 검토 B: 글씨 칸이 화면 밖이던 라벨(노랑 "라벨 잘림")이 조금만 잘린 모양으로 보여도 같아요. 잘린 칸은 바로 읽어 보지만
        // 번호 표시·안내는 화면 밖으로 보인 지 0.7초가 지나야 "읽는 중"으로 바뀌어요
        val activity = launch()
        val out = bar("CT85M4445556", cy = 60f, len = 300f)
        val cut = bar("CT85M4445556", cy = 120f, len = 300f)
        frame(activity, listOf(out))
        advance(1600) // "번호 읽음" 안내가 내려간 뒤
        frame(activity, listOf(out))
        activity.onFrame(listOf(out), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        assertEquals(LiveScanActivity.cutText(1), overlay(activity).statusText)
        advance(100)
        frame(activity, listOf(cut)) // 조금만 잘려 보여요(화면 밖으로 보인 지 0.1초)
        assertEquals("읽기는 미루지 않아요", 1, reader.reads.get())
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        assertEquals(LiveScanActivity.cutText(1), overlay(activity).statusText)
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
        // 조금 잘린 채로 계속 보여도 기다리는 0.7초는 화면 밖으로 보인 때부터 세요(잘려 보일 때마다 다시 세면 "라벨 잘림"이 끝내 안 풀려요)
        advance(300)
        frame(activity, listOf(cut))
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        advance(LiveScanActivity.OFF_HOLD_MS - 300) // 화면 밖으로 보인 지 0.8초(조금 잘려 보인 지는 0.4초)
        frame(activity, listOf(cut))
        activity.onFrame(listOf(cut), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "4445556"))
        assertEquals(LiveScanActivity.READING_TEXT, overlay(activity).statusText)
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
    }

    @Test fun settledBoxWithoutANameIsNotLeftReading() {
        // 마지막 검토 A: 라벨은 정해졌는데 그 이름을 못 쓰는 박스(같은 상품 바코드의 두 박스가 서로 다른 이름으로 읽혀서 둘 다 버려요)는
        // 정해진 뒤의 확인 읽기를 다 쓰면 더 읽지 않아요. 그런 박스가 잠깐 잘려 보였다고 "읽는 중"으로 돌아가면 끝없이 "읽는 중"이에요: 노랑 "가까이" 그대로여야 해요
        reader = FakeTextReader(TextState.READY, FakeTextReader.A17_GREY)
        val activity = launch()
        val first = bar("CT85M4445556")
        val firstLabel = listOf(first, labelPlaced(FakeLabel.EAN_A, "EAN_13", first, 0.65f, -0.27f, 0.53f))
        readUntil(activity, firstLabel, 1 + CONFIRM_READS)
        advance(READ_GAP_MS + 100)
        frame(activity, firstLabel)
        assertEquals("정해진 뒤의 확인 읽기를 다 썼어요", 1 + CONFIRM_READS, reader.reads.get())
        activity.onFrame(firstLabel, 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.NUMBER), marks(activity, "4445556"))
        // 같은 상품 바코드의 둘째 박스가 다른 이름으로 정해져요: 두 박스 모두 라벨 이름을 못 써요
        reader.lines = FakeTextReader.FOLD8_GRAPHITE
        val second = bar("CT85M7778889")
        val secondLabel = listOf(second, labelPlaced(FakeLabel.EAN_A, "EAN_13", second, 0.65f, -0.27f, 0.53f))
        var guard = 0
        do {
            if (guard++ > 5) throw AssertionError("둘째 박스의 라벨이 안 정해져요: ${texts(root(activity))}")
            readUntil(activity, secondLabel, reader.reads.get() + 1)
            activity.onFrame(listOf(first), 0.5f, LiveScanActivity.NUMBER)
            idle()
        } while (marks(activity, "4445556") == listOf(MarkKind.NUMBER))
        assertEquals("여섯 번 넘게 읽은 박스예요", listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        val reads = reader.reads.get()
        // 첫 박스가 잠깐 화면 밖으로 잘려 보였다가 다시 다 보여요
        frame(activity, listOf(bar("CT85M4445556", cy = 60f, len = 300f)))
        advance(LiveScanActivity.OFF_HOLD_MS)
        frame(activity, listOf(first))
        assertEquals("더 읽지 않는 박스예요", reads, reader.reads.get())
        activity.onFrame(listOf(first), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals("더 읽지 않는데 읽는 중이라고 하면 안 돼요", listOf(MarkKind.CLOSER), marks(activity, "4445556"))
    }

    @Test fun hintCatchesUpWhenNothingIsInView() {
        // 마지막 검토 C: 짧은 진동 두 번이 울릴 때 "읽는 중"이던 번호 밑 줄(조금 전에 라벨이 잘려 보였다가 다시 읽기 시작한 박스)은,
        // 그 뒤로 화면에 바코드가 하나도 안 보여도 때가 되면(잘려 보인 뒤로 6초) 라벨 글씨가 보이게 비추라는 말로 바뀌어요
        val activity = launch()
        val whole = bar("CT85M4445556")
        frame(activity, listOf(whole))
        advance(3000)
        frame(activity, listOf(bar("CT85M4445556", cy = 60f, len = 300f))) // 3초 뒤 잠깐 라벨이 화면 밖으로 나갔어요
        advance(LiveScanActivity.OFF_HOLD_MS)
        frame(activity, listOf(whole)) // 다시 다 보여서 읽는 중이에요
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        advance(DONE_WAIT_MS - 3000 - LiveScanActivity.OFF_HOLD_MS + 100) // 넣은 지 6초
        idle()
        assertEquals(TWO_BUZZES, vibration())
        assertTrue("다시 읽기 시작한 지 6초가 안 됐어요: ${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
        frame(activity, emptyList()) // 박스를 치웠어요: 바코드가 하나도 안 보여요
        advance(3000) // 잘려 보인 뒤로 6초가 지났어요
        frame(activity, emptyList())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_SHOW_LABEL))
        assertFalse("${texts(root(activity))}", texts(root(activity)).contains(LiveScanActivity.TEXT_READING))
    }

    @Test fun sixSecondsWithoutANameTurnTheMarkAmber() {
        // 후속 검토 C2: 여섯 번을 다 못 읽었어도 6초를 기다려 이름이 안 나오면(짧은 진동 두 번) 그 박스가 노랑 "가까이"가 돼요
        val activity = launch()
        val plain = bar("CT85M7778889")
        frame(activity, listOf(plain))
        activity.onFrame(listOf(plain), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "7778889"))
        advance(DONE_WAIT_MS + 100)
        idle()
        assertEquals(TWO_BUZZES, vibration())
        assertTrue("여섯 번을 다 읽기 전이에요: ${reader.reads.get()}", reader.reads.get() < 6)
        activity.onFrame(listOf(plain), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "7778889"))
        assertEquals("노란 표시 박스 1대는 더 가까이 비춰 주세요", overlay(activity).statusText)
    }

    /** 박스 둘([first] 먼저)을 목록에 넣고, 넣었다는 안내가 내려간 뒤의 화면을 만들어요(번호 표시와 네모 아래 안내를 보려고). */
    private fun showTwo(activity: LiveScanActivity, first: RawRead, second: RawRead) {
        val both = listOf(first, second)
        frame(activity, both)
        advance(LiveScanActivity.CONFIRM_PAUSE_MS + 100) // 새 폰을 넣고 쉬는 1초가 지나게
        frame(activity, both)
        advance(1600) // "번호 읽음" 안내가 내려간 뒤
        activity.onFrame(both, 0.5f, LiveScanActivity.NUMBER)
        idle()
    }

    @Test fun closerBoxComesBeforeTheReadingOne() {
        // 후속 검토 C2: 네모 아래 안내의 차례. 노랑 "가까이" 박스가 있으면 파랑 "읽는 중" 박스가 있어도 더 가까이 비추라고 해요
        val activity = launch()
        showTwo(activity, bar("CT85M4445556", cy = 200f, len = MIN_TEXT_L - 50f), bar("CT85M7778889", cy = 500f))
        assertEquals(listOf(MarkKind.CLOSER), marks(activity, "4445556"))
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "7778889"))
        assertEquals("노란 표시 박스 1대는 더 가까이 비춰 주세요", overlay(activity).statusText)
        assertEquals(GuideOverlay.YELLOW, overlay(activity).statusColor)
    }

    @Test fun readingBoxComesBeforeTheCutOne() {
        // 후속 검토 C2: 파랑 "읽는 중" 박스가 있으면 노랑 "라벨 잘림" 박스가 있어도 기다리라고 해요(훑는 동안 가장자리 박스는 늘 잘려 보여요)
        val activity = launch()
        showTwo(activity, bar("CT85M4445556", cy = 60f, len = 300f), bar("CT85M7778889", cy = 500f))
        assertEquals(listOf(MarkKind.CUT), marks(activity, "4445556"))
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "7778889"))
        assertEquals("라벨 글씨 읽는 중 · 초록 ✔가 될 때까지 가만히 비춰 주세요", overlay(activity).statusText)
        assertEquals(GuideOverlay.WHITE, overlay(activity).statusColor)
    }

    @Test fun cutOffReadsAreCountedApart() {
        // 완성본 검토 S1: 잘린 채로 읽은 횟수는 따로 세서 보고서에 남겨요(다 보이는 라벨을 읽을 횟수를 쓰지 않아요)
        val activity = launch()
        readUntil(activity, listOf(bar("CT85M4445556", cy = 120f, len = 300f)), 3)
        readUntil(activity, listOf(bar("CT85M4445556")), 5)
        val report = done(activity).getJSONObject("labels").getJSONObject("4445556")
        assertEquals(5, report.getInt("reads"))
        assertEquals(3, report.optInt("partial", -1))
    }

    @Test fun greenCheckTextOnlyForACompleteName() {
        // 완성본 검토 S3: 네모 아래 안내의 초록 "✔ 번호"도 이름이 다 나온 박스만이에요(번호 표시와 같게). 아직이면 흰 글씨로 번호를 읽었다고만 해요
        val activity = launch()
        activity.onFrame(listOf(bar("CTKSM1112223")), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals("✔ 갤럭시 1112223", overlay(activity).statusText)
        assertEquals(GuideOverlay.GREEN, overlay(activity).statusColor)
        advance(1600)
        val plain = bar("CT85M7778889")
        activity.onFrame(listOf(plain), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals("번호 읽음 · 갤럭시 7778889", overlay(activity).statusText)
        assertEquals(GuideOverlay.WHITE, overlay(activity).statusColor)
        // 이미 넣은 박스를 다시 비췄을 때의 말은 지금처럼 초록이에요(이름이 다 나온 박스만 이 말이 나와요)
        advance(1600)
        activity.onFrame(listOf(bar("CTKSM1112223")), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals("이미 목록에 있어요 · 갤럭시 1112223", overlay(activity).statusText)
        assertEquals(GuideOverlay.GREEN, overlay(activity).statusColor)
    }

    @Test fun squareCodeBoxWithACutLabelAsksForTheWholeLabel() {
        // 완성본 검토 S4: 네모 코드로 모델만 아는 박스의 라벨 글씨 칸이 화면 밖이면 "더 가까이"가 아니라 라벨이 다 보이게 비추라고 해요
        val activity = launch()
        val l = 220f
        val dm = labelBar(FakeLabel.galaxy("AYE1112223"), "DATA_MATRIX", 240f + MATRIX_U * l, 40f + MATRIX_V * l, len = MATRIX_SIZE * l)
        frame(activity, listOf(dm))
        assertEquals(0, reader.reads.get())
        val shown = texts(root(activity))
        assertTrue("$shown", shown.contains("갤럭시 Z 폴드8 울트라 · ${LiveScanActivity.MODEL_ONLY_CUT_HINT}"))
    }

    @Test fun hintUnderTheNumberFollowsTheLabel() {
        // 후속 검토 X1: 번호 밑 줄의 안내는 그 박스의 라벨이 지금 어떻게 보이는지를 따라가요(글씨를 읽은 때에만 바뀌면 번호 표시와 다른 말을 해요).
        // 라벨이 화면 밖이던 박스가 멀리서 다 보이게 되면(멀어서 글씨는 안 읽어요) "라벨이 다 보이게"가 "더 가까이"로 바뀌어요
        val activity = launch()
        val l = 220f
        frame(activity, listOf(labelBar(FakeLabel.galaxy("AYE1112223"), "DATA_MATRIX", 240f + MATRIX_U * l, 40f + MATRIX_V * l, len = MATRIX_SIZE * l)))
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 Z 폴드8 울트라 · ${LiveScanActivity.MODEL_ONLY_CUT_HINT}"))
        frame(activity, listOf(square("AYE1112223", l = MIN_TEXT_L - 50f)))
        assertEquals(0, reader.reads.get())
        assertTrue("${texts(root(activity))}", texts(root(activity)).contains("갤럭시 Z 폴드8 울트라 · ${LiveScanActivity.MODEL_ONLY_HINT}"))
    }

    @Test fun colourlessCodeNameWithACutLabelAsksForTheWholeLabel() {
        // 후속 검토 C2: 색이 빠진 이름(색이 둘일 수 있는 이통사 코드)의 박스도 라벨이 잘려 있으면 라벨이 다 보이게 비추라고 해요
        assertNull(ModelBook.load(learnedFile(), repair = false).put("SMS931EB", ModelName("갤럭시 S25", "", "256GB")))
        val activity = launch()
        frame(activity, listOf(bar("SMS931EB1112223", cy = 120f, len = 300f)))
        val shown = texts(root(activity))
        assertTrue("$shown", shown.contains("갤럭시 S25 256GB · 색은 라벨이 다 보이게 비추면 읽어요"))
    }

    @Test fun colourlessCodeNameKeepsReadingTheLabel() {
        // 완성본 검토 S2: 색이 둘일 수 있는 이통사 코드(SMS931EB)의 배운 이름은 색이 없어요.
        // 이름을 보여 주되 끝 신호·초록 ✔ 없이 그 박스의 라벨 글씨를 계속 읽고, 읽히면 색까지 나와요
        assertNull(ModelBook.load(learnedFile(), repair = false).put("SMS931EB", ModelName("갤럭시 S25", "", "256GB")))
        val activity = launch()
        val box = bar("SMS931EB1112223")
        frame(activity, listOf(box))
        val shown = texts(root(activity))
        assertTrue("$shown", shown.contains("갤럭시 S25 256GB · ${LiveScanActivity.COLOUR_HINT}"))
        assertNull("색을 모를 때는 끝 신호가 아니에요", vibration())
        activity.onFrame(listOf(box), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.PENDING), marks(activity, "1112223"))
        reader.lines = listOf(
            FakeTextReader.at(TextWindows.GALAXY, -0.27f, -0.33f, "SM-S931NDBEKOC"),
            FakeTextReader.at(TextWindows.GALAXY, -0.27f, -0.25f, "이통사용 / 네이비"),
            FakeTextReader.at(TextWindows.GALAXY, -0.20f, -0.18f, "제조연월 : 202606 (256GB)"),
        )
        readUntil(activity, listOf(box), 2)
        waitUntil("라벨 이름") { texts(root(activity)).contains("갤럭시 S25 네이비 256GB · 라벨 글씨") }
        assertEquals(ONE_BUZZ, vibration())
        activity.onFrame(listOf(box), 0.5f, LiveScanActivity.NUMBER)
        idle()
        assertEquals(listOf(MarkKind.NUMBER), marks(activity, "1112223"))
    }

    @Test fun lineBarcodeOutsideTheFrameIsNotReadAgain() {
        // 완성본 검토 S5: 네모 코드 왼쪽의 줄 바코드 자리가 영상 밖이면 다시 읽어 보지 않아요(횟수만 써 버려요)
        val activity = launch()
        val l = 220f
        // 줄 바코드 가운데가 x 60이라 왼쪽 끝이 x −50(0.23 L 밖)
        frame(activity, listOf(labelBar(FakeLabel.galaxy("AYE1112223"), "DATA_MATRIX", 60f + MATRIX_U * l, 420f + MATRIX_V * l, len = MATRIX_SIZE * l)))
        assertEquals(0, engine.lumaReads.get())
    }
}
