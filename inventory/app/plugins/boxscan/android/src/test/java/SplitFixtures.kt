package kr.goodphone.boxscan

import android.app.ActivityManager
import android.content.Context
import android.graphics.Rect
import android.media.Image
import androidx.camera.core.ImageInfo
import androidx.camera.core.ImageProxy
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger

/**
 * 지어낸 장면 속 바코드 하나: 바로 선 영상의 자리, 검은 바탕에 흰색인지([dark]), 몇 배로 키워야 읽히는지([needs]), 번져서 또렷하게 해야 읽히는지([faint]),
 * 두 줄에서만 나온 헛값인지([stray], 꼼꼼히 읽으면 안 나와요), 가이드 네모를 자른 그대로 크기에서만 읽히는지([tight], 영상 전체에서도 키워도 안 읽혀요).
 * 번호는 모두 가짜예요.
 */
internal class Code(val read: RawRead, val dark: Boolean = false, val needs: Int = 1, val faint: Boolean = false, val stray: Boolean = false, val tight: Boolean = false) {
    val square: Boolean get() = read.format == "DATA_MATRIX" || read.format == "QR_CODE"
}

/**
 * 가짜 카메라 영상. 바로 선 화면에서 세로로 선 줄무늬(막대처럼)라 라벨이 있는 것처럼 보여요. [ground]이면 검은 바탕이 더 넓어요.
 * 닫힌 뒤에 밝기를 보면 바로 알 수 있게 예외를 던져요.
 */
internal class TestFrame(private val w: Int = 640, private val h: Int = 480, private val rotation: Int = 0, ground: Boolean = false) : ImageProxy {
    val closed = AtomicInteger(0)
    private val luma = ByteBuffer.allocateDirect(w * h).also { b ->
        for (i in 0 until w * h) b.put(i, (if ((if (rotation % 180 == 0) i % w else i / w) / 8 % (if (ground) 3 else 2) == 0) 230 else 30).toByte())
    }
    private val info = java.lang.reflect.Proxy.newProxyInstance(ImageInfo::class.java.classLoader, arrayOf(ImageInfo::class.java)) { _, method, _ ->
        if (method.name == "getRotationDegrees") rotation else null
    } as ImageInfo

    override fun close() {
        closed.incrementAndGet()
    }

    override fun getCropRect() = Rect()
    override fun setCropRect(rect: Rect?) {}
    override fun getFormat() = 35
    override fun getWidth() = w
    override fun getHeight() = h
    override fun getImageInfo(): ImageInfo = info
    override fun getImage(): Image? = null
    override fun getPlanes(): Array<ImageProxy.PlaneProxy> {
        check(closed.get() == 0) { "닫힌 영상을 읽었어요" }
        return arrayOf(
            object : ImageProxy.PlaneProxy {
                override fun getRowStride() = w
                override fun getPixelStride() = 1
                override fun getBuffer(): ByteBuffer = luma
            },
        )
    }
}

/**
 * 진짜 엔진처럼 장면 [world]를 읽는 가짜: 막대만 또는 네모만, 보이는 색만. 밝기 그림은 가이드 네모 [spot]의 조각으로 보고, 폭으로 몇 배인지 알아요.
 * 읽기마다 [during]을 불러서, 시험이 그 읽기를 늦추거나 실패하게 할 수 있어요.
 */
internal class WorldParts(var world: List<Code>, var spot: GuideSpot = GuideSpot(0, 0, 640, 480), private val during: (String) -> Unit = {}) : PartReader {
    val asked: MutableList<String> = java.util.Collections.synchronizedList(ArrayList())

    private fun frame(what: String, proxy: ImageProxy, tMs: Long, pick: (Code) -> Boolean): List<RawRead> {
        val dark = proxy.planes[0].buffer.get(0) >= 0 // 줄무늬의 첫 줄은 밝아요(230 → 바이트로는 음수). 뒤집은 영상이면 어두워요
        val name = if (dark) "뒤집힌 $what" else what
        asked += name
        during(name)
        proxy.planes // 읽는 내내 영상이 열려 있어야 해요
        return world.filter { it.needs == 1 && !it.faint && !it.tight && pick(it) && (it.dark == dark || what == "네모 둘 다") }.map { it.read.copy(tMs = tMs) }.sortedBy { it.box.t }
    }

    private fun picture(what: String, luma: Luma, pick: (Code) -> Boolean): List<RawRead> {
        val dark = luma.px[0] >= 0
        val crisp = !dark && luma.px.any { it == 0xFF.toByte() } // 줄무늬의 밝은 쪽(230)이 더 밝아졌어요
        val k = luma.w / spot.w
        val name = "조각 ${if (dark) "뒤집힌 " else if (crisp) "또렷한 " else ""}$what ${k}배"
        asked += name
        during(name)
        return world.filter { c -> c.needs <= k && (crisp || !c.faint) && (k == 1 || !c.tight) && pick(c) && (c.dark == dark || what == "네모 둘 다") && c.read.box.let { it.l >= spot.l && it.t >= spot.t && it.r <= spot.l + spot.w && it.b <= spot.t + spot.h } }
            .map { c -> c.read.moved { x, y -> Pair((x - spot.l) * k, (y - spot.t) * k) } }
    }

    override fun bars(proxy: ImageProxy, tMs: Long, sure: Boolean) = frame("막대", proxy, tMs) { !it.square && !(sure && it.stray) }
    override fun squares(proxy: ImageProxy, tMs: Long, both: Boolean) = frame(if (both) "네모 둘 다" else "네모", proxy, tMs) { it.square }
    override fun bars(luma: Luma, sure: Boolean) = picture("막대", luma) { !it.square && !(sure && it.stray) }
    override fun squares(luma: Luma, both: Boolean) = picture(if (both) "네모 둘 다" else "네모", luma) { it.square }
    override val mode: String get() = "가짜"
}

/** 엔진의 읽기처럼 기다려요: 스레드를 멈추라는 신호가 와도 끊기지 않고, 신호는 남아 있어요. */
internal fun CountDownLatch.hold() {
    var interrupted = false
    while (true) {
        try {
            await()
            break
        } catch (e: InterruptedException) {
            interrupted = true
        }
    }
    if (interrupted) Thread.currentThread().interrupt()
}

/** 지금 살아 있는 돕는 스레드들. */
internal fun crewThreads(): List<Thread> = Thread.getAllStackTraces().keys.filter { it.name == ScanCrew.THREAD_NAME && it.isAlive }

/** 돕는 스레드가 [ms] 안에 모두 사라지는지. 놀다가 저절로 사라지는 시간([ScanCrew.IDLE_SECONDS])보다 짧게 봐야 닫혀서 사라진 것이에요. */
internal fun crewGone(ms: Long = 3_000): Boolean {
    val until = System.currentTimeMillis() + ms
    while (crewThreads().isNotEmpty()) {
        if (System.currentTimeMillis() > until) return false
        Thread.sleep(10)
    }
    return true
}

/** 시스템이 알려 주는 이 폰의 메모리를 정해요(로보렉트릭). 읽는 화면이 열릴 때 봐요. */
internal fun phoneMemory(gb: Double, lowRam: Boolean = false) {
    val manager = shadowOf(RuntimeEnvironment.getApplication().getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager)
    manager.setMemoryInfo(ActivityManager.MemoryInfo().apply { totalMem = (gb * 1e9).toLong() })
    manager.setIsLowRamDevice(lowRam)
}
