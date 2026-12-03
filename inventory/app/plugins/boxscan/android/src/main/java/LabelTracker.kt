package kr.goodphone.boxscan

import org.json.JSONArray
import org.json.JSONObject

/** 한 번호의 라벨 글씨를 이만큼 읽어도 안 정해지면 그만 읽어요(글씨가 가려졌거나 다른 모양의 라벨). */
const val MAX_TEXT_READS = 30

/** 보고서에 남길 읽은 글(번호마다 처음 몇 번). */
private const val REPORT_SAMPLES = 3

/**
 * 번호마다 라벨 글씨 읽기의 표(0.0.14, 스펙 '틀린 이름을 막는 표 모으기').
 * 읽을 때마다 읽은 값에 한 표, 아는 색이면 두 표. 가장 많은 값이 2표 이상이고 나머지 표의 3배 이상일 때만 그 번호의 라벨 이름으로 정해요.
 * 화면 스레드와 글씨 스레드가 같이 써서 모두 잠가요.
 */
class LabelTracker {
    private class Entry {
        var attempts = 0
        val weights = LinkedHashMap<String, Int>()
        val reads = LinkedHashMap<String, MutableList<LabelText>>()
        val samples = ArrayList<String>()
    }

    private val entries = LinkedHashMap<String, Entry>()

    /** 번호 [number]의 라벨을 한 번 읽었어요. [read]가 null이면 라벨 글씨를 못 찾은 것(횟수만 세요). [lines]는 보고서용. */
    @Synchronized
    fun see(number: String, read: LabelText?, lines: List<TextLine>? = null) {
        val e = entries.getOrPut(number) { Entry() }
        e.attempts++
        if (lines != null && e.samples.size < REPORT_SAMPLES) e.samples += mask(lines.joinToString(" / ") { it.text })
        if (read == null) return
        e.weights[read.vote] = (e.weights[read.vote] ?: 0) + (if (read.sure) 2 else 1)
        e.reads.getOrPut(read.vote) { ArrayList() } += read
    }

    /** 정해진 라벨 이름. 아직이면 null. */
    @Synchronized
    fun settled(number: String): LabelText? {
        val e = entries[number] ?: return null
        val top = e.weights.maxByOrNull { it.value } ?: return null
        val rest = e.weights.values.sum() - top.value
        if (top.value < 2 || top.value < rest * 3) return null
        val reads = e.reads.getValue(top.key)
        // 보여 줄 이름: 가장 많이 나온 것(같으면 아는 색 쪽). 열쇠: 이긴 값의 읽기에서 가장 많이 나온 것.
        val name = reads.groupBy { it.name }.maxWithOrNull(compareBy({ it.value.size }, { g -> g.value.count { it.sure } }))!!.key
        val key = reads.mapNotNull { it.key }.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key
        return LabelText(reads[0].brand, top.key, key, name, reads.any { it.sure })
    }

    @Synchronized
    fun attempts(number: String): Int = entries[number]?.attempts ?: 0

    /** 더 읽을지: 아직 안 정해졌고 [MAX_TEXT_READS]번 안 읽었으면. */
    @Synchronized
    fun wantsRead(number: String): Boolean = settled(number) == null && attempts(number) < MAX_TEXT_READS

    /** 이번 영상에 보이는 번호 가운데 읽을 것: 더 읽어야 하는 것 가운데 가장 덜 읽은 것(같으면 먼저 나온 것). */
    @Synchronized
    fun pick(visible: List<String>): String? = visible.distinct().filter { wantsRead(it) }.minByOrNull { attempts(it) }

    /**
     * 폰 한 대의 라벨 이름: 0.0.13 열쇠와 같은 규칙(KeyTracker.keysFor). 번호를 고쳤어도 잘못 읽힌 것을 고친 것이면(두 글자까지)
     * 읽힌 라벨의 것, 다른 박스 번호로 바꿨으면 고친 번호의 것만. 브랜드가 다르면 그 라벨이 아니에요.
     */
    @Synchronized
    fun labelFor(p: Phone): LabelText? {
        val read = p.original
        val number = if (read != null && misreadFix(read, p.number)) read else p.number
        return settled(number)?.takeIf { it.brand == p.brand }
    }

    /** 보고서: 읽은 횟수, 값별 표, 정한 값, 읽은 글 몇 줄(6자리 넘게 이어진 숫자는 가려요). */
    @Synchronized
    fun report(number: String): JSONObject {
        val e = entries[number] ?: return JSONObject().put("reads", 0)
        val votes = JSONObject()
        e.weights.forEach { (k, v) -> votes.put(k, v) }
        return JSONObject()
            .put("reads", e.attempts)
            .put("votes", votes)
            .put("settled", settled(number)?.vote ?: JSONObject.NULL)
            .put("text", JSONArray(e.samples))
    }

    /** 표가 있는 번호들(보고서용). */
    @Synchronized
    fun numbers(): List<String> = entries.keys.toList()

    companion object {
        private val LONG_DIGITS = Regex("\\d{6,}")

        /** IMEI·일련번호처럼 6자리 넘게 이어진 숫자는 `#`으로 가려요(보고서가 사장님 대화방으로 가요). */
        fun mask(s: String): String = LONG_DIGITS.replace(s) { "#".repeat(it.value.length) }
    }
}
