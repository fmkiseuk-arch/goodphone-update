package kr.goodphone.boxscan

import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject

/** 한 번호의 라벨 글씨를 이만큼 읽어도 안 정해지면 그만 읽어요(글씨가 가려졌거나 다른 모양의 라벨). */
const val MAX_TEXT_READS = 30

/** 정해진 번호도 정해진 뒤에 이만큼 더 가장 나중 순서로 읽어요(어긋난 읽기가 오면 다시 안 정해지게, 설계 점검 2.0·최종 검토 C4). */
const val CONFIRM_READS = 10

/** 같은 번호는 이만큼(ms) 안에 다시 읽지 않아요(같은 영상을 두 번 읽은 것이 '두 번 같게'로 세지 않게, 설계 점검 2.7). */
const val READ_GAP_MS = 1_000L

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
        var doubts = 0
        var lastAt = Long.MIN_VALUE
        val weights = LinkedHashMap<String, Int>()
        val reads = LinkedHashMap<String, MutableList<LabelText>>()
        val samples = ArrayList<String>()

        /** 정해진 때의 읽은 횟수(안 정해졌으면 null): 늦게 정해져도 그때부터 [CONFIRM_READS]번 더 읽어요(최종 검토 C4). */
        var settledAt: Int? = null
    }

    private val entries = LinkedHashMap<String, Entry>()

    /**
     * 번호 [number]의 라벨을 한 번 읽었어요([at] = 그 영상의 때). [read]가 null이면 표가 없는 읽기(횟수만 세요),
     * [LabelText.doubt]면 의심 하나. [lines]는 보고서용(번호·긴 숫자는 가려요).
     */
    @Synchronized
    fun see(number: String, read: LabelText?, lines: List<TextLine>? = null, at: Long = clock()) {
        val e = entries.getOrPut(number) { Entry() }
        e.attempts++
        e.lastAt = at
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

    /** 표와 어긋난 읽기 수. */
    @Synchronized
    fun doubts(number: String): Int = entries[number]?.doubts ?: 0

    /** 더 읽을지: 안 정해졌으면 [MAX_TEXT_READS]번까지, 정해졌으면 정해진 뒤 [CONFIRM_READS]번 더. */
    @Synchronized
    fun wantsRead(number: String): Boolean {
        val e = entries[number] ?: return true
        val at = e.settledAt ?: return e.attempts < MAX_TEXT_READS
        return e.attempts < at + CONFIRM_READS
    }

    /** [MAX_TEXT_READS]번 읽어도 못 정해서 그만 읽은 번호(찍는 화면은 0.0.13 줄로 돌아가요). */
    @Synchronized
    fun givenUp(number: String): Boolean = settled(number) == null && attempts(number) >= MAX_TEXT_READS

    /**
     * 이번 영상에 보이는 번호 가운데 읽을 것: 더 읽어야 하고 [READ_GAP_MS] 안에 읽지 않은 번호 가운데
     * 안 정해진 것 먼저, 그 가운데 가장 덜 읽은 것(같으면 먼저 나온 것). 정해진 번호는 그다음.
     */
    @Synchronized
    fun pick(visible: List<String>, now: Long = clock()): String? = visible.distinct()
        .filter { wantsRead(it) && (entries[it]?.lastAt?.let { at -> now - at >= READ_GAP_MS } ?: true) }
        .minWithOrNull(compareBy({ settled(it) != null }, { attempts(it) }))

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

    /** 보고서: 읽은 횟수, 값별 표, 의심 수, 정한 값, 처음 몇 번 읽은 글(가린 것). */
    @Synchronized
    fun report(number: String): JSONObject {
        val e = entries[number] ?: return JSONObject().put("reads", 0)
        val votes = JSONObject()
        e.weights.forEach { (k, v) -> votes.put(k, v) }
        return JSONObject()
            .put("reads", e.attempts)
            .put("votes", votes)
            .put("doubts", e.doubts)
            .put("settled", settled(number)?.vote ?: JSONObject.NULL)
            .put("text", JSONArray(e.samples))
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
