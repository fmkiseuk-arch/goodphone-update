package kr.goodphone.boxscan

/**
 * 읽힌 바코드의 종류: 폰 번호(목록에 있거나 곧 들어갈 것), 지운 번호(읽혔지만 사장님이 목록에서 지운 것), 그 밖의 바코드(IMEI 등).
 * 완성본: 폰 번호는 이름(모델·색·용량)이 다 나왔을 때만 [NUMBER](초록 ✔)이에요. 아직이면 [PENDING](파랑, 라벨 글씨 읽는 중),
 * 더 가까이 대야 하면 [CLOSER](노랑), 라벨 글씨 칸이 화면 밖으로 잘렸으면 [CUT](노랑)이에요([numberMark]).
 */
enum class MarkKind { NUMBER, PENDING, CLOSER, CUT, REMOVED, OTHER }

/** 한 프레임에서 읽힌 바코드 하나: 원문, 화면에서의 자리, 종류, 음영 옆에 적을 글(폰 번호). */
class Seen(val raw: String, val box: Box, val kind: MarkKind, val label: String)

/** 화면에 칠할 음영 하나. [strength]는 1(방금 읽음)에서 0(사라짐)으로 줄어요. 같은 바코드가 두 줄이면 [boxes]가 둘이에요. */
class Shade(val raw: String, val boxes: List<Box>, val kind: MarkKind, val label: String, val strength: Float)

/**
 * 읽힌 바코드 자리를 잠깐 기억해요(사장님 제안: 여러 박스를 비출 때 어느 것이 읽혔는지 음영으로 보이게).
 * - 폰 번호는 [keepMs] 동안 남고 서서히 옅어져요. 프레임마다 읽혔다 안 읽혔다 해도 깜빡이지 않아요.
 * - 다시 읽히면 자리를 새로 잡고 다시 진해져요(옛 자리에 자국이 남지 않아요).
 * - 그 밖의 바코드는 [otherKeepMs]만 남아요.
 */
class MarkBoard(private val keepMs: Long = 1200, private val otherKeepMs: Long = 400) {
    private class Entry(val boxes: List<Box>, var kind: MarkKind, val label: String, val seenAt: Long)

    private val entries = LinkedHashMap<String, Entry>()

    private fun keepFor(kind: MarkKind) = if (kind == MarkKind.OTHER) otherKeepMs else keepMs

    /** 한 프레임에서 읽힌 것들을 넣어요([now]는 ms). 안 읽힌 것은 그대로 두고, 때가 지난 것은 지워요. */
    fun frame(now: Long, seen: List<Seen>) {
        for ((raw, group) in seen.groupBy { it.raw }) {
            val first = group.first()
            entries.remove(raw)
            entries[raw] = Entry(group.map { it.box }, first.kind, first.label, now)
        }
        // 같은 번호의 다른 바코드(줄 바코드 둘 + 네모 코드)도 이번에 정한 종류로 맞춰요(한 박스가 두 색으로 보이지 않게)
        val kinds = seen.filter { it.label.isNotEmpty() }.associate { it.label to it.kind }
        if (kinds.isNotEmpty()) for (e in entries.values) kinds[e.label]?.let { e.kind = it }
        entries.entries.removeAll { now - it.value.seenAt >= keepFor(it.value.kind) }
    }

    /** 지금 칠할 음영들(읽힌 순서). 처음 3분의 1 동안은 진하고, 그 뒤로 서서히 옅어져요. */
    fun visible(now: Long): List<Shade> = entries.mapNotNull { (raw, e) ->
        val keep = keepFor(e.kind)
        val age = now - e.seenAt
        if (age >= keep || age < 0) return@mapNotNull null
        val hold = keep / 3
        val strength = if (age <= hold) 1f else 1f - (age - hold).toFloat() / (keep - hold)
        Shade(raw, e.boxes, e.kind, e.label, strength)
    }

    /** 지금 보이는 표시 가운데 종류가 [kind]인 번호의 수(같은 번호의 바코드 여럿은 한 대로 세요). 찍는 화면의 안내 줄이 봐요. */
    fun count(now: Long, kind: MarkKind): Int = entries.values
        .filter { it.kind == kind && it.label.isNotEmpty() && now - it.seenAt in 0 until keepFor(it.kind) }
        .map { it.label }.distinct().size

    fun clear() = entries.clear()
}

/**
 * 찍는 화면에서 읽힌 폰 번호의 표시(완성본). 지운 번호면 [MarkKind.REMOVED]. 이름이 다 나왔거나([named]) 글씨 읽기를 못 쓰면
 * (![textReady]: 기다려도 소용없어요) 초록 [MarkKind.NUMBER]. 아직이면 라벨 글씨 칸이 화면 밖으로 잘린 박스([cut])는 [MarkKind.CUT],
 * 더 가까이 대야 하는 박스([closer]: 라벨이 작게 보이거나 여러 번 읽어도 안 정해져요)는 [MarkKind.CLOSER], 그 밖에는 읽는 중 [MarkKind.PENDING].
 * 글씨 읽기를 못 쓸 때도 아직 목록에 안 들어간 박스([listed]가 false)는 들어갈 때까지 [MarkKind.PENDING]이에요: 여럿을 비추면 한 번에 한 대씩
 * 1초 간격으로 넣는데, 초록이면 다 된 줄 알고 넘어가서 그 박스가 빠져요(최종 점검 APPSCAN-2).
 */
fun numberMark(removed: Boolean, textReady: Boolean, named: Boolean, cut: Boolean, closer: Boolean, listed: Boolean = true): MarkKind = when {
    removed -> MarkKind.REMOVED
    !textReady && !listed -> MarkKind.PENDING
    named || !textReady -> MarkKind.NUMBER
    cut -> MarkKind.CUT
    closer -> MarkKind.CLOSER
    else -> MarkKind.PENDING
}

/** 음영 옆 꼬리표의 글(무엇을 하면 되는지). 번호가 아닌 바코드나 번호 글이 없으면 null(꼬리표 없음). */
fun markTag(kind: MarkKind, label: String): String? = if (label.isEmpty()) null else when (kind) {
    MarkKind.NUMBER -> "✔ $label"
    MarkKind.PENDING -> "읽는 중 $label"
    MarkKind.CLOSER -> "가까이 $label"
    MarkKind.CUT -> "라벨 잘림 $label"
    MarkKind.REMOVED -> "지운 번호 $label"
    MarkKind.OTHER -> null
}

/**
 * 음영을 칠할 사각형: 줄 바코드는 세로로 얇아서 그대로 칠하면 안 보여요.
 * 가운데를 지키며 높이를 [minHeight]까지 키우고, 이미 충분히 크면 사방에 [pad]만 더해요.
 */
fun grown(b: Box, minHeight: Float, pad: Float): Box {
    val h = b.b - b.t
    val extra = if (h + 2 * pad < minHeight) (minHeight - h) / 2f else pad
    return Box(b.l - pad, b.t - extra, b.r + pad, b.b + extra)
}
