package kr.goodphone.boxscan

import android.os.SystemClock
import androidx.camera.core.ImageProxy
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** 가이드 네모가 카메라가 준 영상(센서 방향)에서 차지하는 자리. */
internal class GuideSpot(val l: Int, val t: Int, val w: Int, val h: Int)

/** 화면의 가이드 네모([guide], 화면 폭 [viewW])가 영상(가로 [w] × 세로 [h], [rotation]도 돌려야 바로 섬)에서 차지하는 자리. 너무 작으면 null. */
internal fun guideSpot(guide: Box, viewW: Float, w: Int, h: Int, rotation: Int): GuideSpot? {
    val crop = guideToSensor(guide, viewW, w, h, rotation)
    val l = floor(crop.l).toInt().coerceIn(0, w)
    val t = floor(crop.t).toInt().coerceIn(0, h)
    val cw = ceil(crop.r).toInt().coerceIn(0, w) - l
    val ch = ceil(crop.b).toInt().coerceIn(0, h) - t
    return if (cw >= 64 && ch >= 64) GuideSpot(l, t, cw, ch) else null
}

/** 2배로 키운 그림에서 막대를 또렷하게 할 때 견주는 양옆까지의 거리(PC 사진 읽기의 `crispOf(2)`와 같아요). */
internal const val CRISP_REACH = 3

/**
 * 막대가 안 읽힌 그림([luma], 2배로 키운 것)을 손본 것들: 번진 막대를 또렷하게, 검은 바탕이면 뒤집어서(엔진은 흰 막대를 못 읽어요).
 * 필요할 때 하나씩 만들어요. [upDown]은 누워서 온 카메라 영상이에요([Luma.sharpened]).
 */
internal fun retouched(luma: Luma, upDown: Boolean): Sequence<Pair<String, Luma>> = sequence {
    yield("또렷하게" to luma.sharpened(CRISP_REACH, upDown))
    if (luma.darkBackground()) yield("뒤집어" to luma.inverted())
}

/**
 * 카메라 영상 한 장에서 바코드를 읽는 차례(작업 스레드만 써요).
 * ① 영상 전체: 막대부터 읽고, 네모 코드와 뒤집힌 색은 돕는 스레드가 읽어요([ScanEngine.rest]).
 * ② 번호가 없으면 가이드 네모 안을 그대로, 그래도 없으면 2배로 키워서(기울었으면 곧게 세우면서): 막대부터(안 읽히면 손본 그림에서도, [retouched]), 그다음 네모 코드.
 *    돕는 스레드가 있으면 ①의 네모 코드를 읽는 동안 ②를 시작하고, 네모 코드에서 번호가 나오면 거기서 그만둬요(그 번호를 늦추지 않게).
 *    ②는 그림을 재고 돌리느라 오래 걸려서, 네모 코드를 기다린 시간보다 더 걸린 만큼 쉬어요. 쉬는 동안의 영상은 빨리 지나가서 옮겨 간 박스가 금방 읽혀요.
 * 번호와 상품 바코드를 잇는 규칙([ModelLink])은 한 영상에서 보이는 것을 다 받아야 틀린 짝을 가려요. 그래서 네모 코드를 안 보고 넘기는 것은
 * [barsAreEnough]일 때뿐이고, 나머지 영상은 한꺼번에 읽던 때와 똑같이 다 읽은 뒤에 넘겨요.
 */
internal class FrameReader(private val engine: ScanEngine, private val clock: () -> Long = { SystemClock.elapsedRealtime() }) {
    private var rest = RestRead.NONE
    private var near = RestRead.NONE // 가이드 네모를 자른 그대로 크기의 네모 코드
    private val told = HashSet<String>() // 이미 넘긴 번호
    private val seenOnce = HashMap<String, Long>() // 손본 그림에서 나온, 번호가 아닌 값들과 마지막으로 나온 때
    private var squareNumber = false // 앞 영상의 번호가 네모 코드에서만 나왔어요: 이번에도 그럴 테니 미리 키워 읽지 않아요
    private var restUntil = 0L // ②는 이때까지 쉬어요
    private var brokenUntil = 0L // ②가 실패하면 이때까지 해 보지 않아요
    private var hardNote = ""

    /** 시험용 줄에 적을 것: 읽은 시간들(막대 · 네모 · 뒤집힌 색 · 세워 읽기, ms). */
    var note = ""
        private set

    /**
     * [spot]은 ②를 할 자리(하지 않을 때는 null). 자리는 바로 선 영상 좌표로 돌려줘요.
     * 돌려준 뒤에도 돕는 스레드가 영상을 읽는 중일 수 있어요: 영상을 닫기 전에 꼭 [release]를 불러요.
     */
    fun read(proxy: ImageProxy, now: Long, spot: GuideSpot?): List<RawRead> {
        val t0 = clock()
        val first = runCatching { engine.bars(proxy, now) }
        val bars = first.getOrDefault(emptyList())
        val barMs = clock() - t0
        if (barsAreEnough(bars)) return tell(bars, "읽기 ${barMs}ms(막대 $barMs)")
        rest = engine.rest(proxy, now)
        val guide = if (spot == null || hasPhoneNumber(bars) || t0 < restUntil || t0 < brokenUntil) null else GuideRead(proxy, spot, now)
        if (guide != null && rest.shared && !squareNumber) {
            attempt(guide) { guide.bars { hasPhoneNumber(rest.soFar()) } }
            val sum = guide.addedTo(bars)
            if (barsAreEnough(sum)) return tell(sum, "읽기 ${clock() - t0}ms(막대 $barMs)")
        }
        val whole = joinReads(listOf(first) + rest.parts())
        val fast = "읽기 ${clock() - t0}ms(막대 $barMs${rest.note})"
        squareNumber = !hasPhoneNumber(bars) && hasPhoneNumber(whole)
        if (guide == null || hasPhoneNumber(whole)) return tell(whole, fast)
        if (guide.tried) {
            guide.free = min(guide.ms, rest.ms)
        } else {
            attempt(guide) { guide.bars() }
            val sum = guide.addedTo(whole)
            if (barsAreEnough(sum)) return tell(sum, fast)
        }
        // 키운 막대에서 번호가 나왔어도 같은 그림의 네모 코드까지 봐야 그 영상에 보이는 것이 다예요
        attempt(guide) { guide.squares() }
        return tell(guide.addedTo(whole), fast)
    }

    /** 돕는 스레드가 아직 읽는 중이면 끝날 때까지 기다려요. 시작하지 않은 것은 하지 않아요. */
    fun release() {
        near.release()
        rest.release()
    }

    private fun tell(seen: List<RawRead>, fast: String): List<RawRead> {
        val found = withoutClashes(seen)
        val numbers = found.mapNotNull { phoneNumberOf(it.raw, it.format)?.second }
        told += numbers
        if (numbers.isNotEmpty()) restUntil = 0L
        note = fast + hardNote
        return found
    }

    /** ②가 실패해도 ①에서 읽은 것은 그대로 써요. 1초 쉬었다가 다시 해 보고, 까닭은 시험용 줄에 보여 줘요. */
    private fun attempt(guide: GuideRead, job: () -> Unit) {
        val t = clock()
        try {
            job()
            guide.ms += clock() - t
            guide.describe()?.let { hardNote = it }
        } catch (e: Throwable) {
            hardNote = " · 세워 읽기 실패(${e.javaClass.simpleName})"
            brokenUntil = clock() + BROKEN_MS
        }
    }

    /**
     * 막대만으로 넘겨도 되는지: 처음 보는 아이폰 번호가 나왔고 갤럭시 라벨은 안 보여요. 아이폰 라벨의 모델은 막대(상품 바코드)로만 정해서 네모 코드를
     * 기다릴 것이 없어요. 넘긴 번호는 다음 영상부터 다 읽어요(함께 보이는 네모 코드만 있는 박스를 놓치지 않게).
     */
    private fun barsAreEnough(reads: List<RawRead>): Boolean {
        val numbers = withoutClashes(reads).mapNotNull { phoneNumberOf(it.raw, it.format) }
        return numbers.any { it.second !in told } && numbers.all { it.first == "아이폰" } &&
            reads.none { it.format == "EAN_13" && it.raw.startsWith(GALAXY_PRODUCT) }
    }

    /**
     * 손본 그림에서 읽은 것 가운데 받을 것: 폰 번호는 바로, 상품 바코드 같은 나머지는 조금 전([AGAIN_MS]) 손본 그림에서도 같은 값이 나왔을 때부터.
     * 상품 바코드는 틀린 값을 걸러 주는 것이 검사 숫자 하나뿐이라 번진 그림에서 가끔 틀리게 나오는데, 그 값으로 모델이 정해져요.
     */
    private fun trusted(found: List<RawRead>): List<RawRead> {
        val t = clock()
        val ok = found.filter { phoneNumberOf(it.raw, it.format) != null || t - (seenOnce[it.raw] ?: -AGAIN_MS) < AGAIN_MS }
        for (r in found) seenOnce[r.raw] = t // 거른 다음에 적어요: 같은 모델의 박스 둘이 한 그림에 보이면 같은 값이 두 번 나와요
        return ok
    }

    /** ② 가이드 네모 안을 키워 읽기. */
    private inner class GuideRead(private val proxy: ImageProxy, private val spot: GuideSpot, private val now: Long) {
        /** 읽은 것(바로 선 영상 좌표). */
        var reads: List<RawRead> = emptyList()
            private set
        var ms = 0L
        var free = 0L // 그 가운데 어차피 네모 코드를 기다리던 시간
        var tried = false
            private set
        private val pictures = ArrayList<LabelPicture>()
        private var label: LabelRead? = null
        private val extraPasses = ArrayList<String>()
        private var squareNote = ""

        /** 네모 코드에서 번호가 나오면 다음 일을 시작하지 않고 그만둬요: 영상 전체에서([found]) 나왔으면 바로, 이 조각에서 나왔으면 그대로 크기의 막대까지만. */
        fun bars(found: () -> Boolean = { false }) {
            tried = true
            val plane = proxy.planes[0]
            val luma = packRegion(plane.buffer, plane.rowStride, spot.l, spot.t, spot.w, spot.h)
            if (luma.contrast() < MIN_CONTRAST) return
            val squares = engine.rest(luma).also { near = it }
            fun stop() = found() || hasPhoneNumber(if (squares.shared) squares.soFar() else joinReads(squares.parts()))
            val read = readLabel(luma, maxUp = 2, all = false, shown = pictures, stop = ::stop) {
                if (if (pictures.isEmpty()) found() else stop()) emptyList() else engine.bars(it)
            }
            label = read
            reads = inFrame(read.reads)
            if (hasPhoneNumber(reads) || stop()) return
            // 그래도 번호가 없으면 가장 키운 그림을 손봐서 막대만 한 번씩 더
            val last = pictures.last()
            for ((name, picture) in retouched(last.luma, upDown = proxy.imageInfo.rotationDegrees % 180 != 0)) {
                if (stop()) return
                extraPasses += name
                add(trusted(engine.bars(picture, sure = true)).map { it.moved(last.back) })
                if (hasPhoneNumber(reads)) return
            }
        }

        private fun add(found: List<RawRead>) {
            reads = reads + inFrame(found).filter { x -> reads.none { it.raw == x.raw && sameSpot(it.box, x.box) } }
        }

        /**
         * 네모 코드도 막대를 읽은 두 크기에서 찾아요(키우면 오히려 안 읽히는 네모 코드가 있어요). 번호가 막대 없이 그대로 크기의 네모 코드에서 나왔으면
         * 예전처럼 거기까지만 해요.
         */
        fun squares() {
            val picture = pictures.lastOrNull() ?: return
            val t = clock()
            val fromBars = hasPhoneNumber(reads)
            add(joinReads(near.parts()))
            if (pictures.size > 1 && (fromBars || !hasPhoneNumber(reads))) add(joinReads(engine.rest(picture.luma).parts()).map { it.moved(picture.back) })
            squareNote = "·네모 ${clock() - t}"
            restUntil = clock() + max(MIN_REST_MS, ms - free + clock() - t)
        }

        /** [base]에 없는 값만 보태요. */
        fun addedTo(base: List<RawRead>): List<RawRead> = base + reads.filter { x -> base.none { it.raw == x.raw } }

        fun describe(): String? {
            val r = label ?: return null
            val tilt = if (abs(r.measured) >= 0.3f) " 기울기 ${"%.1f".format(r.measured)}°" else ""
            return " · 세워 읽기 ${ms}ms(${(r.passes + extraPasses).joinToString("·")}$squareNote$tilt·${engine.mode})"
        }

        // 조각의 점 → 카메라 영상의 점 → 바로 선 영상의 점(자리와 읽는 방향을 같이 옮겨요)
        private fun inFrame(found: List<RawRead>): List<RawRead> {
            val toFrame = uprightPoint(proxy.imageInfo.rotationDegrees, proxy.width, proxy.height)
            return found.map { x -> x.moved { px, py -> toFrame(px + spot.l, py + spot.t) }.copy(tMs = now) }
        }
    }

    companion object {
        /** 가이드 네모 안의 무늬(밝기의 표준편차)가 이보다 작으면 라벨이 없는 것으로 보고 다시 읽지 않아요. */
        private const val MIN_CONTRAST = 12f

        /** 갤럭시 라벨의 상품 바코드는 한국 번호로 시작해요([ModelLink]와 같은 기준). */
        private const val GALAXY_PRODUCT = "880"
        private const val BROKEN_MS = 1000L

        /** 손본 그림의 같은 값이 또 나왔다고 보는 사이. 느린 폰은 쉬어 가며 읽어서 손본 그림끼리 1초쯤 떨어져요. */
        const val AGAIN_MS = 2000L

        /** ②를 끝까지 한 뒤 쉬는 가장 짧은 시간. 넘으면 걸린 시간만큼 쉬어요. */
        const val MIN_REST_MS = 60L
    }
}
