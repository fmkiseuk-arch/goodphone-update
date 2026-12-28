package kr.goodphone.boxscan

import android.app.ActivityManager
import android.content.Context
import androidx.camera.core.ImageProxy
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.cos

// 한 장을 나눠서 읽기. 엔진에 한꺼번에 시키면 시간의 80%쯤을 네모 코드와 뒤집힌 색 찾기가 써서(같은 엔진으로 PC에서 잰 것), 짧게 걸리는 막대도
// 그것을 다 기다려요. 그래서 막대는 부른 스레드가 먼저 읽고, 네모 코드와 뒤집힌 색은 돕는 스레드 둘([ScanCrew])이 같이 읽어요.
// 합친 답은 한꺼번에 시킨 답과 같고(지어낸 라벨 그림 460장으로 확인), 검은 라벨의 흰 막대가 더 읽혀요. 번호와 상품 바코드를 잇는 규칙은 같은 영상에서 본 것을 한 묶음으로 받아요.

/**
 * 엔진이 하는 읽기 하나하나. 진짜([ZxingEngine])는 폰에서만 돌아서 시험에서는 가짜를 끼워요. 나누고 합치는 일은 [SplitEngine]이 해요.
 * 여러 스레드가 같은 영상을 함께 읽어요. 자리는 [ScanEngine]처럼 카메라 영상이면 바로 선 좌표, 밝기 그림이면 그 그림의 좌표예요.
 */
interface PartReader {
    /** 줄 바코드만. 검은 바탕의 흰 막대는 못 읽어요. [sure]면 같은 값이 여러 줄([ScanJson.SURE_LINES])에서 나와야 받아요. */
    fun bars(proxy: ImageProxy, tMs: Long, sure: Boolean = false): List<RawRead>
    fun bars(luma: Luma, sure: Boolean = false): List<RawRead>

    /** 네모 코드만. [both]면 뒤집힌 색(검은 바탕의 흰 코드)까지 한 번에 봐요. */
    fun squares(proxy: ImageProxy, tMs: Long, both: Boolean): List<RawRead>
    fun squares(luma: Luma, both: Boolean): List<RawRead>

    val mode: String
}

/** 맡긴 읽기 하나. 돕는 스레드와 기다리는 스레드 가운데 먼저 손댄 쪽이 딱 한 번 해요(돕는 스레드가 늦거나 없어도 멈추지 않게). */
class Errand(val name: String, private val job: () -> List<RawRead>) : Runnable {
    private val taken = AtomicBoolean(false)
    private val done = CountDownLatch(1)
    @Volatile private var answer: Result<List<RawRead>> = Result.success(emptyList())

    /** 읽는 데 걸린 시간(시험용 표시). */
    @Volatile var ms = 0L
        private set

    override fun run() {
        if (!taken.compareAndSet(false, true)) return
        val t0 = System.nanoTime()
        try {
            answer = runCatching(job)
        } finally {
            ms = (System.nanoTime() - t0) / 1_000_000
            done.countDown()
        }
    }

    /** 끝난 답. 아직이면(시작도 안 했거나 읽는 중) null. */
    fun ready(): List<RawRead>? = if (done.count == 0L) answer.getOrDefault(emptyList()) else null

    /** 끝날 때까지 기다려 답을 받아요. 아직 아무도 시작하지 않았으면 이 스레드가 바로 해요. */
    fun finish(): Result<List<RawRead>> {
        run()
        waitDone()
        return answer
    }

    /** 이미 시작했으면 끝날 때까지 기다리고, 시작하지 않았으면 앞으로도 하지 않게 해요. */
    fun drop() {
        if (taken.compareAndSet(false, true)) done.countDown() else waitDone()
    }

    // 엔진의 읽기는 도중에 멈출 수 없고 그동안 영상을 닫으면 앱이 꺼져서, 스레드를 멈추라는 신호가 와도 끝까지 기다린 뒤에 그 신호를 되살려요
    private fun waitDone() {
        var interrupted = false
        while (true) {
            try {
                done.await()
                break
            } catch (e: InterruptedException) {
                interrupted = true
            }
        }
        if (interrupted) Thread.currentThread().interrupt()
    }
}

/** 막대 말고 나머지(네모 코드 · 뒤집힌 색) 읽기. 영상을 닫기 전에 꼭 [release]를 불러요. */
class RestRead(private val errands: List<Errand>, crew: ScanCrew? = null) {
    /** 돕는 스레드가 맡았는지: 그렇다면 [parts]를 부르기 전까지 부른 스레드는 다른 일을 해도 돼요. */
    val shared: Boolean = crew != null && errands.isNotEmpty()

    init {
        if (crew != null) errands.forEach(crew::give)
    }

    /** 지금까지 끝난 답들(기다리지 않아요). */
    fun soFar(): List<RawRead> = errands.flatMap { it.ready() ?: emptyList() }

    /** 가장 오래 걸린 읽기의 시간(끝난 뒤에). 같이 읽는 폰에서는 이만큼이 기다리는 시간이에요. */
    val ms: Long get() = errands.maxOfOrNull { it.ms } ?: 0

    /** 모두 끝날 때까지 기다린 답들(실패한 것은 실패로). */
    fun parts(): List<Result<List<RawRead>>> = errands.map { it.finish() }

    /** 시작한 읽기가 모두 끝날 때까지 기다려요(시작하지 않은 것은 하지 않아요). 여러 번 불러도 돼요. */
    fun release() = errands.forEach { it.drop() }

    /** 시험용 표시: " · 네모 120 · 뒤집힌 색 140" */
    val note: String get() = errands.joinToString("") { " · ${it.name} ${it.ms}" }

    companion object {
        val NONE = RestRead(emptyList())
    }
}

/**
 * 나눠 읽은 답을 한 묶음으로 합쳐요. 하나가 실패해도 나머지 답은 그대로 쓰고, 모두 실패했을 때만 그 까닭을 던져요.
 * 차례는 한꺼번에 시킨 엔진처럼 위에서 아래로예요(번호를 어느 바코드에서 읽었는지는 먼저 나온 것을 적어요).
 * 한 답 안의 것은 거르지 않아요: 갤럭시 라벨에는 값이 같은 줄 바코드가 둘 있고, 기울면 둘을 감싼 네모가 겹쳐요.
 */
fun joinReads(parts: List<Result<List<RawRead>>>): List<RawRead> {
    if (parts.isNotEmpty() && parts.all { it.isFailure }) throw parts[0].exceptionOrNull()!!
    val out = ArrayList<RawRead>()
    for (part in parts) {
        val before = out.size
        for (r in part.getOrDefault(emptyList())) {
            if ((0 until before).none { out[it].raw == r.raw && out[it].format == r.format && sameSpot(out[it].box, r.box) }) out += r
        }
    }
    return out.sortedWith(compareBy({ it.box.t }, { it.box.l }))
}

/**
 * 막대를 틀리게 읽은 번호예요. 라벨의 번호는 늘 대문자인데, 번진 막대는 글자 몇이 소문자로 나오기도 해요(지어낸 라벨 그림에서 나온 틀린 번호가 거의 이 모양이에요).
 * 번호 규칙([phoneNumberOf], 러스트 `number_of`)은 손으로 친 번호와 PC 찍개 때문에 소문자도 받아서, 엔진의 답에서 빼야 없는 번호가 한 대로 들어가지 않아요.
 */
private fun misread(r: RawRead): Boolean = r.raw.any { it in 'a'..'z' } && phoneNumberOf(r.raw, r.format) != null

/** 막대가 틀리게 읽혀도 번호처럼 보이는 번호(아이폰)면 그 번호. 갤럭시 번호는 끝에 검사 글자가 있어서 틀리게 읽힌 값은 번호가 되지 않아요(null). */
internal fun uncheckedNumber(r: RawRead): String? = phoneNumberOf(r.raw, r.format)?.takeIf { it.first == "아이폰" }?.second

/**
 * 한 막대에서 서로 다른 아이폰 번호가 나왔으면 그 자리의 번호를 모두 빼요: 번진 막대는 줄마다 다르게 읽히기도 하는데 어느 쪽이 맞는지 알 수 없고, 둘 다 받으면
 * 한 대가 두 대로 들어가요. [reads]는 영상 한 장(또는 사진 한 장)에서 읽은 것 모두예요. 여기서 빠진 번호는 다음 영상에서, 사진이면 다시 찍어서 읽어요.
 * 갤럭시는 막대가 아무리 가까워도 그대로 둬요: 쌓은 박스 하나가 뒤로 들어가 있거나 거꾸로 놓이면 두 박스의 막대가 붙어 보이는데, 둘 다 진짜 번호예요.
 */
fun withoutClashes(reads: List<RawRead>): List<RawRead> {
    val lines = reads.mapNotNull { r -> uncheckedNumber(r)?.let { r to it } }
    val clashing = lines.filter { (a, number) -> lines.any { (b, other) -> other != number && sameBars(a, b) } }.map { it.first }
    return if (clashing.isEmpty()) reads else reads.filter { r -> clashing.none { it === r } }
}

/**
 * 다른 막대로 보는 거리(막대 길이의 몇 배). 한 막대를 다르게 읽은 것은 막대의 높이 안에 있어요: 아이폰 번호 막대는 높이가 0.06배이고, 번진 그림에서 재면
 * 0.03배쯤까지 떨어져 나와요(옆에서 비스듬히 보면 길이가 눌려서 조금 늘어요). 더 넓게 보면 번호 바코드를 좁게 줄줄이 찍은 종이에서 진짜 번호를 버려요.
 */
private const val OTHER_BARS = 0.1f

/** 두 줄 바코드가 같은 막대를 읽은 것인지: 나란하고, 길이의 절반 넘게 겹치고, 위아래로 가까워요. 방향을 모르면 아니라고 봐요. */
internal fun sameBars(p: RawRead, q: RawRead): Boolean {
    val a = p.axis ?: return false
    val b = q.axis ?: return false
    val (long, short) = if (a.length >= b.length) a to b else b to a
    if (short.length <= 1f) return false
    val ux = (long.x1 - long.x0) / long.length
    val uy = (long.y1 - long.y0) / long.length
    val from = (short.x0 - long.x0) * ux + (short.y0 - long.y0) * uy
    val to = (short.x1 - long.x0) * ux + (short.y1 - long.y0) * uy
    if (abs(to - from) < short.length * cos(Math.toRadians(ModelLink.MAX_DEG.toDouble()))) return false
    val shared = minOf(long.length, maxOf(from, to)) - maxOf(0f, minOf(from, to))
    val apart = abs((short.cy - long.cy) * ux - (short.cx - long.cx) * uy)
    return shared >= short.length / 2 && apart <= long.length * OTHER_BARS
}

/**
 * 돕는 스레드 둘. 코어가 넷 이상이고 메모리가 넉넉한 폰에서만 만들어요([forPhone]이 null이면 부른 스레드가 혼자 차례로 읽어요).
 * [IDLE_SECONDS]초 놀면 스스로 사라지고(화면을 떠나 있는 동안), [close] 뒤에는 맡은 일만 마치고 사라져요.
 */
class ScanCrew(threads: ThreadFactory = ThreadFactory { Thread(it, THREAD_NAME) }) {
    private val pool = ThreadPoolExecutor(SIZE, SIZE, IDLE_SECONDS, TimeUnit.SECONDS, LinkedBlockingQueue<Runnable>(), threads)
        .apply { allowCoreThreadTimeOut(true) }

    /** 일을 맡겨요. 못 맡겼으면(화면이 닫히는 중, 메모리가 모자라 스레드를 못 만듦) 그 답을 기다리는 스레드가 직접 해요([Errand.finish]). */
    fun give(errand: Errand) {
        try {
            pool.execute(errand)
        } catch (e: RejectedExecutionException) {
        } catch (e: OutOfMemoryError) {
        }
    }

    fun close() = pool.shutdown()

    companion object {
        const val SIZE = 2
        const val IDLE_SECONDS = 5L
        const val THREAD_NAME = "goodphone-scan"

        /** 이보다 메모리가 작은 폰(2GB)은 혼자 읽어요: 같이 읽으면 큰 사진에서 그림을 서너 벌 들고 있어요. */
        private const val ROOMY_BYTES = 2_500_000_000L

        @Volatile private var roomy = true

        /** 이 폰의 메모리를 봐 둬요. 읽는 화면을 열 때 불러요(사진 읽기는 화면을 몰라요). */
        fun look(context: Context) {
            val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return
            val memory = ActivityManager.MemoryInfo().also { manager.getMemoryInfo(it) }
            roomy = !manager.isLowRamDevice && memory.totalMem >= ROOMY_BYTES
        }

        /** 나눠 읽을 수 있는 폰이면 돕는 스레드들, 아니면 null. */
        fun forPhone(): ScanCrew? = if (fits(Runtime.getRuntime().availableProcessors(), roomy)) ScanCrew() else null

        /** 읽는 스레드 셋이 돌아도 화면과 카메라가 쓸 코어가 하나는 남아야 해요. */
        internal fun fits(cores: Int, roomy: Boolean): Boolean = cores >= SIZE + 2 && roomy
    }
}

/** 읽기를 나누고 합치는 엔진. [crew]가 없으면 막대를 읽은 다음 네모 코드와 뒤집힌 색을 한 번에 읽어요. */
class SplitEngine(private val parts: PartReader, private val crew: ScanCrew?) : ScanEngine {
    private var flip: ByteBuffer? = null // 뒤집은 영상을 담는 곳(뒤집힌 색을 맡은 스레드 하나만 써요). 영상마다 새로 만들지 않아요

    override val mode: String get() = parts.mode

    override fun bars(proxy: ImageProxy, tMs: Long): List<RawRead> = parts.bars(proxy, tMs).filterNot(::misread)

    override fun bars(luma: Luma, sure: Boolean): List<RawRead> = parts.bars(luma, sure).filterNot(::misread)

    override fun rest(proxy: ImageProxy, tMs: Long): RestRead =
        if (crew == null) RestRead(listOf(Errand("네모") { parts.squares(proxy, tMs, both = true) }))
        else RestRead(listOf(Errand("네모") { parts.squares(proxy, tMs, both = false) }, Errand("뒤집힌 색") { dark(proxy, tMs) }), crew)

    override fun rest(luma: Luma): RestRead =
        if (crew == null) RestRead(listOf(Errand("네모") { parts.squares(luma, both = true) }))
        else RestRead(listOf(Errand("네모") { parts.squares(luma, both = false) }, Errand("뒤집힌 색") { dark(luma) }), crew)

    // 검은 라벨이면(뒤집힌 네모 코드가 읽혔으면) 그 라벨의 흰 막대도 뒤집은 그림에서 읽어요. 엔진은 막대를 뒤집힌 색으로 찾지 않아서, 전에는
    // 검은 라벨(갤럭시 S947N)의 상품 바코드와 번호 줄 바코드를 못 읽었어요
    private fun dark(proxy: ImageProxy, tMs: Long): List<RawRead> {
        val luma = flipped(proxy.planes[0].buffer, flip).also { flip = it }
        val frame = FlippedFrame(proxy, luma)
        val squares = parts.squares(frame, tMs, both = false)
        return if (squares.isEmpty()) squares else squares + parts.bars(frame, tMs, sure = true).filterNot(::misread)
    }

    private fun dark(luma: Luma): List<RawRead> {
        val turned = luma.inverted()
        val squares = parts.squares(turned, both = false)
        return if (squares.isEmpty()) squares else squares + bars(turned, sure = true)
    }

    override fun read(proxy: ImageProxy, tMs: Long): List<RawRead> {
        val rest = rest(proxy, tMs)
        return joinReads(listOf(runCatching { bars(proxy, tMs) }) + rest.parts())
    }

    // 사진은 다음 영상이 없어서 한 몫이라도 말없이 빠지면 안 돼요. 하나라도 실패하면(같이 읽느라 메모리가 모자람) 혼자 차례로 한 번 더 하고, 그래도 안 되면
    // 부른 쪽에 알려요(메모리가 모자라면 사진을 줄여서 다시 하고, 아니면 '사진을 읽지 못했어요'가 떠요)
    override fun read(luma: Luma): List<RawRead> {
        val rest = rest(luma)
        val answers = listOf(runCatching { bars(luma) }) + rest.parts()
        val failed = answers.mapNotNull { it.exceptionOrNull() }
        if (failed.isEmpty()) return joinReads(answers)
        if (crew == null) throw failed.firstOrNull { it is OutOfMemoryError } ?: failed[0]
        return joinReads(listOf(Result.success(bars(luma)), Result.success(parts.squares(luma, both = true))))
    }

    override fun close() {
        crew?.close()
    }
}

/**
 * 밝기를 뒤집은 카메라 영상. 엔진은 밝기 평면만 봐서 그것만 뒤집어 담아요. 원래 영상을 닫는 일은 부르는 쪽이 해요.
 */
internal class FlippedFrame(private val proxy: ImageProxy, private val luma: ByteBuffer) : ImageProxy by proxy {
    override fun getPlanes(): Array<ImageProxy.PlaneProxy> = arrayOf(
        object : ImageProxy.PlaneProxy {
            override fun getRowStride(): Int = proxy.planes[0].rowStride
            override fun getPixelStride(): Int = 1
            override fun getBuffer(): ByteBuffer = luma
        },
    )

    override fun close() {}
}

/** [src]의 밝기를 모두 뒤집어 [reuse]에 담아요(크기가 모자라면 새로 만들어요). [src]의 읽는 자리는 건드리지 않아요. */
internal fun flipped(src: ByteBuffer, reuse: ByteBuffer?): ByteBuffer {
    val from = src.duplicate().apply { rewind() } // 엔진도 평면의 맨 앞부터 봐요
    val n = from.remaining()
    val out = if (reuse != null && reuse.capacity() >= n) reuse else ByteBuffer.allocateDirect(n)
    out.clear()
    val chunk = ByteArray(minOf(n, 1 shl 16))
    var left = n
    while (left > 0) {
        val k = minOf(left, chunk.size)
        from.get(chunk, 0, k)
        for (i in 0 until k) chunk[i] = (chunk[i].toInt() xor 0xFF).toByte()
        out.put(chunk, 0, k)
        left -= k
    }
    out.flip()
    return out
}
