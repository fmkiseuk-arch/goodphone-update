package kr.goodphone.boxscan

import android.os.SystemClock
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

/** 한 번호의 라벨 글씨를 이만큼 읽어도 안 정해지면 그만 읽어요(글씨가 가려졌거나 다른 모양의 라벨). */
const val MAX_TEXT_READS = 30

/** 정해진 번호도 정해진 뒤에 이만큼 더 가장 나중 순서로 읽어요(어긋난 읽기가 오면 다시 안 정해지게, 설계 점검 2.0·최종 검토 C4). */
const val CONFIRM_READS = 10

/**
 * 같은 번호는 이만큼(ms) 안에 다시 읽지 않아요(같은 영상을 두 번 읽은 것이 '두 번 같게'로 세지 않게, 설계 점검 2.7).
 * 완성본: 1초 → 0.5초(영상은 1초에 30장이라 0.5초 뒤는 다른 장면이에요. 박스 한두 개를 비출 때 두 번 읽기가 반으로 줄어요).
 */
const val READ_GAP_MS = 500L

/** 가까이 올 때마다 [MAX_TEXT_READS]번씩 더 읽되, 모두 합쳐 이 배수까지만(완성본). */
const val MAX_BUDGET_TIERS = 4

/** 글씨를 읽은 가장 작은 크기보다 이 배수만큼 가까이 올 때마다 한 묶음([MAX_TEXT_READS]번) 더 읽어요(완성본). */
const val CLOSER_STEP = 1.25

/** 또렷하게 정해진 라벨([LabelTracker.strong]): 이긴 값이 이만큼 표를 받고 다른 표·의심이 없어요. */
const val STRONG_VOTES = 4

/** 보고서에 남길 읽은 글(번호마다 처음 몇 번). */
private const val REPORT_SAMPLES = 3

/**
 * 번호마다 라벨 글씨 읽기의 표(0.0.14, 스펙 '틀린 이름을 막는 표 모으기').
 * 읽을 때마다 읽은 값에 한 표, 아는 색이면 두 표, 앱 표·모델 코드와 어긋난 읽기는 의심 하나.
 * 가장 많은 값이 2표 이상이고 (나머지 표 + 의심)의 3배 이상일 때만 그 번호의 라벨 이름으로 정해요. 표는 계속 쌓여서 정한 것도 풀릴 수 있어요.
 * 화면 스레드와 글씨 스레드가 같이 써서 모두 잠가요. [clock]은 읽은 때(ms, 시험에서 바꿔 끼워요).
 */
class LabelTracker(private val clock: () -> Long = { SystemClock.elapsedRealtime() }) {
    private class Entry {
        var attempts = 0

        /** 그 가운데 라벨 글씨 칸이 영상 밖으로 조금 잘린 채 읽은 횟수(완성본 검토 S1): 다 보이는 라벨을 읽을 횟수([limit])와 따로 세요. */
        var partial = 0

        /** 다 보이는 라벨을 읽은 횟수. */
        val whole: Int get() = attempts - partial
        var doubts = 0
        var lastAt = Long.MIN_VALUE
        val weights = LinkedHashMap<String, Int>()
        val reads = LinkedHashMap<String, MutableList<LabelText>>()
        val samples = ArrayList<String>()

        /** 정해진 때의 읽은 횟수(안 정해졌으면 null): 늦게 정해져도 그때부터 [CONFIRM_READS]번 더 읽어요(최종 검토 C4). */
        var settledAt: Int? = null

        /** 글씨를 읽은 때의 라벨 크기(번호 바코드 길이, 영상 픽셀) 가운데 가장 작은 것과, 본 크기 가운데 가장 큰 것(완성본). 0 = 몰라요(사진에서 읽기). */
        var minScale = 0f
        var maxScale = 0f

        /**
         * 안 정해진 번호를 읽을 횟수(완성본): [MAX_TEXT_READS]번. 멀리서 다 써 버려도, 글씨를 읽은 가장 작은 크기보다 [CLOSER_STEP]배 가까이 올 때마다
         * 한 묶음씩 더 읽어요(모두 [MAX_BUDGET_TIERS]묶음까지. 가려졌거나 다른 모양의 라벨을 끝없이 읽지 않게).
         */
        fun limit(): Int {
            if (minScale <= 0f || maxScale <= minScale) return MAX_TEXT_READS
            val closer = floor(ln((maxScale / minScale).toDouble()) / ln(CLOSER_STEP) + 1e-6).toInt()
            return MAX_TEXT_READS * (1 + closer).coerceIn(1, MAX_BUDGET_TIERS)
        }
    }

    private val entries = LinkedHashMap<String, Entry>()

    /**
     * 번호 [number]의 라벨을 한 번 읽었어요([at] = 그 영상의 때). [read]가 null이면 표가 없는 읽기(횟수만 세요),
     * [LabelText.doubt]면 의심 하나. [lines]는 보고서용(번호·긴 숫자는 가려요). [scale] = 그때 라벨 크기(번호 바코드 길이, 영상 픽셀. 모르면 0).
     * [partial] = 라벨 글씨 칸이 영상 밖으로 조금 잘린 채 읽은 것([TextTarget.partial], 완성본 검토 S1).
     */
    @Synchronized
    fun see(number: String, read: LabelText?, lines: List<TextLine>? = null, at: Long = clock(), scale: Float = 0f, partial: Boolean = false) {
        val e = entries.getOrPut(number) { Entry() }
        e.attempts++
        if (partial) e.partial++
        e.lastAt = at
        if (scale > 0f) {
            if (e.minScale <= 0f || scale < e.minScale) e.minScale = scale
            if (scale > e.maxScale) e.maxScale = scale
        }
        if (lines != null && e.samples.size < REPORT_SAMPLES) e.samples += mask(lines.joinToString(" / ") { it.text }, number)
        when {
            read == null -> {}
            read.doubt -> e.doubts++
            else -> {
                e.weights[read.vote] = (e.weights[read.vote] ?: 0) + (if (read.sure) 2 else 1)
                e.reads.getOrPut(read.vote) { ArrayList() } += read
            }
        }
        e.settledAt = if (settled(number) == null) null else e.settledAt ?: e.attempts
    }

    /**
     * 정해진 라벨 이름. 아직이면 null. 보여 줄 이름은 이긴 값의 읽기에서 가장 많이 나온 것(같으면 아는 색 쪽).
     * 라벨 열쇠: 갤럭시는 이긴 값 자체(`SM-A175NZAA`), 아이폰 부품 번호는 이긴 읽기 둘 넘게에 같은 것이 있고 다른 것이 없을 때만(설계 점검 2.11).
     */
    @Synchronized
    fun settled(number: String): LabelText? {
        val e = entries[number] ?: return null
        val top = e.weights.maxByOrNull { it.value } ?: return null
        val rest = e.weights.values.sum() - top.value + e.doubts
        if (top.value < 2 || top.value < rest * 3) return null
        val reads = e.reads.getValue(top.key)
        val name = reads.groupBy { it.name }.maxWithOrNull(compareBy({ it.value.size }, { g -> g.value.count { it.sure } }))!!.key
        val brand = reads[0].brand
        val key = if (brand == "아이폰") {
            val parts = reads.mapNotNull { it.key }
            parts.distinct().singleOrNull()?.takeIf { parts.size >= 2 }
        } else {
            reads[0].key
        }
        // 0.1.0: 이긴 값의 읽기 하나라도 자가유통용 색 줄이면 자가유통(미리 고르는 데만 써요)
        return LabelText(brand, top.key, key, name, reads.any { it.sure }, selfDist = reads.any { it.selfDist })
    }

    @Synchronized
    fun attempts(number: String): Int = entries[number]?.attempts ?: 0

    /** 다 보이는 라벨을 읽은 횟수(라벨 글씨 칸이 조금 잘린 채 읽은 것은 빼요. 후속 검토 C6: 찍는 화면이 "가까이"라고 할지 볼 때 써요). */
    @Synchronized
    fun whole(number: String): Int = entries[number]?.whole ?: 0

    /** 표와 어긋난 읽기 수. */
    @Synchronized
    fun doubts(number: String): Int = entries[number]?.doubts ?: 0

    /**
     * 더 읽을지: 안 정해졌으면 [MAX_TEXT_READS]번까지(가까이 오면 더, [Entry.limit]), 정해졌으면 정해진 뒤 [CONFIRM_READS]번 더.
     * 완성본 검토 S1: 라벨 글씨 칸이 영상 밖으로 조금 잘린 읽기([partial])는 따로 [MAX_TEXT_READS]번까지만 해요. 다 보이는 라벨을 읽을 횟수는 쓰지 않아요
     * (너무 가까이 대서 잘린 채로 다 써 버리면, 뒤로 물러나 라벨이 다 보여도 다시 안 읽었어요: 물러나면 라벨이 작아져서 [Entry.limit]이 늘지 않아요).
     */
    @Synchronized
    fun wantsRead(number: String, partial: Boolean = false): Boolean {
        val e = entries[number] ?: return true
        val at = e.settledAt ?: return if (partial) e.partial < MAX_TEXT_READS else e.whole < e.limit()
        return e.attempts < at + CONFIRM_READS
    }

    /**
     * 읽을 만큼 읽어도 못 정해서 그만 읽은 번호(찍는 화면은 0.0.13 줄로 돌아가요). 더 가까이 오면 다시 읽어요([Entry.limit]).
     * 조금 잘린 채 읽은 횟수는 세지 않아요(완성본 검토 S1: 라벨이 다 보이면 읽을 수 있어요).
     */
    @Synchronized
    fun givenUp(number: String): Boolean {
        val e = entries[number] ?: return false
        return settled(number) == null && e.whole >= e.limit()
    }

    /**
     * 또렷하게 정해진 라벨인지(완성본): 이긴 값이 [STRONG_VOTES]표 넘게 받았고 다른 값의 표도 의심도 없어요.
     * 그런 라벨은 한 박스여도 그 박스의 모델 코드 이름으로 배워요([LabelNames.lessons]).
     */
    @Synchronized
    fun strong(number: String): Boolean {
        val e = entries[number] ?: return false
        return e.doubts == 0 && e.weights.size == 1 && e.weights.values.first() >= STRONG_VOTES
    }

    /**
     * 이번 영상에 보이는 번호 가운데 읽을 것: 더 읽어야 하고 [READ_GAP_MS] 안에 읽지 않은 번호 가운데
     * 안 정해진 것 먼저, 그 가운데 이름이 아직 없는 것 먼저([later] = 다른 길로 이름이 이미 다 나온 번호: 모델 코드·같은 모델 박스. 완성본),
     * 그 가운데 가장 덜 읽은 것(같으면 먼저 나온 것). 정해진 번호는 그다음.
     * [scales] = 이번 영상에서 본 라벨 크기(번호 → 번호 바코드 길이): 가까이 온 번호는 다시 읽어요([Entry.limit]).
     * [partial] = 이번 영상에서 라벨 글씨 칸이 조금 잘린 번호: 잘린 읽기의 횟수로 봐요([wantsRead]).
     */
    @Synchronized
    fun pick(
        visible: List<String>,
        now: Long = clock(),
        later: Set<String> = emptySet(),
        scales: Map<String, Float> = emptyMap(),
        partial: Set<String> = emptySet(),
    ): String? {
        for ((number, scale) in scales) entries[number]?.let { if (scale > it.maxScale) it.maxScale = scale }
        return visible.distinct()
            .filter { wantsRead(it, it in partial) && (entries[it]?.lastAt?.let { at -> now - at >= READ_GAP_MS } ?: true) }
            .minWithOrNull(compareBy({ settled(it) != null }, { it in later }, { attempts(it) }))
    }

    /**
     * 폰 한 대의 라벨 이름. 번호를 고친 폰: 아이폰은 0.0.13 열쇠와 같은 규칙(두 글자까지 고친 것이면 읽힌 라벨의 것),
     * 갤럭시는 늘 고친 번호의 것만([misreadFix]). 브랜드가 다르면 그 라벨이 아니에요.
     */
    @Synchronized
    fun labelFor(p: Phone): LabelText? {
        val read = p.original
        val number = if (read != null && misreadFix(read, p.number, p.brand)) read else p.number
        return settled(number)?.takeIf { it.brand == p.brand }
    }

    /** 보고서: 읽은 횟수(그 가운데 조금 잘린 채 읽은 횟수 `partial`), 값별 표, 의심 수, 정한 값, 처음 몇 번 읽은 글(가린 것). */
    @Synchronized
    fun report(number: String): JSONObject {
        val e = entries[number] ?: return JSONObject().put("reads", 0)
        val votes = JSONObject()
        e.weights.forEach { (k, v) -> votes.put(k, v) }
        return JSONObject()
            .put("reads", e.attempts)
            .put("partial", e.partial)
            .put("votes", votes)
            .put("doubts", e.doubts)
            .put("settled", settled(number)?.vote ?: JSONObject.NULL)
            .put("text", JSONArray(e.samples))
            // 완성본: 글씨를 읽은 가장 작은 라벨 크기와 본 가장 큰 크기(번호 바코드 길이, 영상 픽셀. 사진에서 읽은 것은 0)
            .put("scale", JSONArray(listOf(e.minScale.roundToInt(), e.maxScale.roundToInt())))
    }

    /** 표가 있는 번호들(보고서용). */
    @Synchronized
    fun numbers(): List<String> = entries.keys.toList()

    companion object {
        private val LONG_DIGITS = Regex("\\d{6,}")
        private val SERIAL_LIKE = Regex("[A-Z0-9]{8,}", RegexOption.IGNORE_CASE)

        /**
         * 보고서가 사장님 대화방으로 가서 가려요: 그 박스 번호 [number], 6자리 넘게 이어진 숫자(IMEI 등),
         * 숫자가 4자 넘게 섞인 8자 넘는 영어·숫자 낱말(일련번호 모양)은 `#`으로.
         */
        fun mask(s: String, number: String? = null): String {
            var t = if (number.isNullOrEmpty()) s else s.replace(number, "#".repeat(number.length), ignoreCase = true)
            t = LONG_DIGITS.replace(t) { "#".repeat(it.value.length) }
            return SERIAL_LIKE.replace(t) { m -> if (m.value.count { it.isDigit() } >= 4) "#".repeat(m.value.length) else m.value }
        }
    }
}
