package kr.goodphone.boxscan

/** 읽힌 바코드의 종류: 폰 번호(목록에 있거나 곧 들어갈 것), 지운 번호(읽혔지만 사장님이 목록에서 지운 것), 그 밖의 바코드(IMEI 등). */
enum class MarkKind { NUMBER, REMOVED, OTHER }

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
    private class Entry(val boxes: List<Box>, val kind: MarkKind, val label: String, val seenAt: Long)

    private val entries = LinkedHashMap<String, Entry>()

    private fun keepFor(kind: MarkKind) = if (kind == MarkKind.OTHER) otherKeepMs else keepMs

    /** 한 프레임에서 읽힌 것들을 넣어요([now]는 ms). 안 읽힌 것은 그대로 두고, 때가 지난 것은 지워요. */
    fun frame(now: Long, seen: List<Seen>) {
        for ((raw, group) in seen.groupBy { it.raw }) {
            val first = group.first()
            entries.remove(raw)
            entries[raw] = Entry(group.map { it.box }, first.kind, first.label, now)
        }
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

    fun clear() = entries.clear()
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
