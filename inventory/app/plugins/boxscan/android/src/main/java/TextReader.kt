package kr.goodphone.boxscan

import android.content.Context
import android.os.SystemClock
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.MlKitException
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/** 글씨 읽기 하나에 기다리는 시간. 넘기면 그 읽기는 버려요(한 번 읽은 것으로 세요). */
const val TEXT_TIMEOUT_MS = 5_000L

/** 글씨 읽기 엔진 상태: 준비됨 / 준비 중(플레이 서비스가 부품을 처음 한 번 내려받는 중) / 못 씀(플레이 서비스가 없는 폰 등). */
enum class TextState { READY, PREPARING, UNAVAILABLE }

/** 글씨 읽기 엔진. [read]는 작업 스레드에서만 불러요(기다려요). 엔진이 없거나 실패·시간 넘김이면 null. */
interface TextReader {
    val state: TextState

    /** 준비 부탁(여러 번 불러도 돼요). 준비되면 [state]가 READY가 돼요. */
    fun prepare()

    /** 회색조 그림 [img]의 글씨 줄들(줄마다 글과 그림 안 가운데 점). */
    fun read(img: Luma, timeoutMs: Long): List<PixelLine>?

    fun close()
}

/**
 * 글씨 읽기 줄 세우기(0.0.14, 스펙 '찍는 화면에서 언제 읽나'): 한 번에 하나만 읽어요(읽는 중이면 [offer]가 false).
 * 엔진이 준비되지 않았으면 읽지 않고 준비만 부탁해요(번호마다 읽은 횟수를 쓰지 않게). [close] 뒤에 끝난 읽기는 버려요.
 * 엔진이 실패해도(예외) 찍는 화면은 꺼지지 않아요: 그 읽기는 null로 끝나요.
 */
class TextQueue(private val reader: TextReader, private val executor: Executor) {
    private val running = AtomicBoolean(false)

    @Volatile
    private var closed = false
    private val count = AtomicInteger(0)
    private val totalMs = AtomicLong(0)

    /** 지금 읽는 중인지. */
    val busy: Boolean get() = running.get()

    /** 엔진으로 읽은 횟수(실패·시간 넘김 포함). */
    val reads: Int get() = count.get()

    /** 한 번 읽는 데 걸린 평균 시간(ms). */
    val avgMs: Long get() = count.get().let { n -> if (n == 0) 0L else totalMs.get() / n }

    val state: TextState get() = reader.state

    /**
     * 번호 [number]의 라벨 칸 그림 [crop]을 읽어 달라고 맡겨요. 맡았으면 true: 다 읽으면 작업 스레드에서 [done](번호, 줄 칸 [win] 안의 줄. 못 읽었으면 null).
     * 읽는 중이거나, 엔진이 준비되지 않았거나(준비를 부탁해요), 닫혔으면 false(맡지 않아요, [done]도 부르지 않아요).
     */
    fun offer(number: String, crop: Luma, win: TextWindow, done: (String, List<TextLine>?) -> Unit): Boolean {
        if (closed) return false
        if (reader.state != TextState.READY) {
            reader.prepare()
            return false
        }
        if (!running.compareAndSet(false, true)) return false
        try {
            executor.execute {
                val t0 = System.nanoTime()
                val lines = try {
                    reader.read(crop, TEXT_TIMEOUT_MS)
                } catch (e: Throwable) {
                    null
                }
                totalMs.addAndGet((System.nanoTime() - t0) / 1_000_000)
                count.incrementAndGet()
                running.set(false)
                if (!closed) done(number, lines?.let { linesIn(win, it) })
            }
        } catch (e: RejectedExecutionException) {
            running.set(false)
            return false
        }
        return true
    }

    /** 엔진 준비 부탁(준비 중이거나 못 쓰는 동안 가끔 불러요, 엔진이 알아서 띄엄띄엄 봐요). 닫힌 뒤에는 아무것도 안 해요. */
    fun prepare() {
        if (!closed) reader.prepare()
    }

    /** 닫기: 그 뒤에 끝나는 읽기는 버리고 엔진을 닫아요. */
    fun close() {
        closed = true
        reader.close()
    }
}

/**
 * 구글 ML Kit 글씨 읽기(한국어 모델, 영어·숫자도). 읽기 부품은 구글 플레이 서비스가 갖고 있어요(앱에 넣지 않아요):
 * 없으면 [prepare]가 한 번 내려받기를 부탁하고 10초마다 다시 봐요. 플레이 서비스가 없거나 물어볼 수 없으면 UNAVAILABLE(10초 뒤 다시 봐요).
 * 그림과 글씨는 폰 밖으로 나가지 않아요.
 */
class MlKitTextReader(context: Context) : TextReader {
    private val ctx = context.applicationContext

    @Volatile
    override var state: TextState = TextState.PREPARING
        private set

    @Volatile
    private var client: TextRecognizer? = null
    private val checking = AtomicBoolean(false)

    @Volatile
    private var lastCheck = 0L

    @Volatile
    private var installAsked = false

    @Volatile
    private var closed = false

    override fun prepare() {
        if (closed || state == TextState.READY) return
        val now = SystemClock.elapsedRealtime()
        if (lastCheck != 0L && now - lastCheck < RECHECK_MS) return
        if (!checking.compareAndSet(false, true)) return
        lastCheck = now
        try {
            val c = client ?: TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build()).also { client = it }
            val modules = ModuleInstall.getClient(ctx)
            modules.areModulesAvailable(c)
                .addOnSuccessListener { r ->
                    if (r.areModulesAvailable()) {
                        state = TextState.READY
                    } else {
                        state = TextState.PREPARING
                        if (!installAsked) {
                            installAsked = true
                            modules.installModules(ModuleInstallRequest.newBuilder().addApi(c).build())
                        }
                    }
                    checking.set(false)
                }
                .addOnFailureListener {
                    state = TextState.UNAVAILABLE
                    checking.set(false)
                }
        } catch (e: Throwable) {
            state = TextState.UNAVAILABLE
            checking.set(false)
        }
    }

    override fun read(img: Luma, timeoutMs: Long): List<PixelLine>? {
        val c = client ?: return null
        if (closed || state != TextState.READY) return null
        return try {
            val input = InputImage.fromByteArray(nv21(img), even(img.w), even(img.h), 0, InputImage.IMAGE_FORMAT_NV21)
            val text = Tasks.await(c.process(input), timeoutMs, TimeUnit.MILLISECONDS)
            text.textBlocks.flatMap { b ->
                b.lines.mapNotNull { l -> l.boundingBox?.let { bb -> PixelLine(l.text, bb.exactCenterX(), bb.exactCenterY()) } }
            }
        } catch (e: Throwable) {
            val cause = (e as? java.util.concurrent.ExecutionException)?.cause ?: e
            if (cause is MlKitException && cause.errorCode == MlKitException.UNAVAILABLE) {
                // 부품이 없어졌어요(업데이트 중 등): 다시 준비해요
                state = TextState.PREPARING
                lastCheck = 0L
            }
            null
        }
    }

    override fun close() {
        closed = true
        state = TextState.UNAVAILABLE
        try {
            client?.close()
        } catch (ignored: Throwable) {
        }
        client = null
    }

    companion object {
        private const val RECHECK_MS = 10_000L

        private fun even(n: Int) = n + (n and 1)

        /** 회색조 → NV21(밝기 = 그림, 색 = 128). 가로·세로가 홀수면 흰색 한 줄을 더해 짝수로 맞춰요. */
        internal fun nv21(img: Luma): ByteArray {
            val w = even(img.w)
            val h = even(img.h)
            val out = ByteArray(w * h * 3 / 2)
            java.util.Arrays.fill(out, 0, w * h, 255.toByte())
            for (y in 0 until img.h) System.arraycopy(img.px, y * img.w, out, y * w, img.w)
            java.util.Arrays.fill(out, w * h, out.size, 128.toByte())
            return out
        }
    }
}
