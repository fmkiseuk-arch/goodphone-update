package kr.goodphone.boxscan

import kotlin.math.max

/**
 * 번호가 읽힌 순간의 라벨 사진(사장님: 사진과 일련번호를 같이 보내기).
 * 번호마다 사진 한 장을 기억해요(번호 → 파일 경로). 영상을 읽는 작업 스레드, 사진을 저장하는 스레드, 화면 스레드가 같이 써요.
 *
 * 사진에는 두 급이 있어요. **네모 안 사진**(번호가 가이드 네모 안에서 읽힌 순간: 라벨이 온전히 들어와 있어요)과
 * 그 밖의 사진(라벨이 화면에 막 들어오는 중이었을 수 있고, 사진 전체 사본·직접 넣은 번호의 화면도 여기에 들어요).
 * 그 밖의 사진만 있는 번호가 나중에 네모 안에서 읽히면 한 번 더 찍어서 바꿔요.
 */
class EvidenceBook {
    private class Entry(var path: String? = null, var inGuide: Boolean = false, var manual: Boolean = false, var busy: Boolean = false)

    private val entries = HashMap<String, Entry>()

    /**
     * 이 번호의 사진을 지금 만들어도 되는지([inGuide] = 지금 가이드 네모 안에서 읽혔는지). 되면 true(그리고 맡아 둬요:
     * 만드는 동안 다음 프레임에서 또 만들지 않게). 사진이 없을 때, 또는 네모 밖 사진뿐인데 지금 네모 안일 때만 돼요.
     */
    @Synchronized fun claim(number: String, inGuide: Boolean = false): Boolean {
        val e = entries.getOrPut(number) { Entry() }
        if (e.busy || (e.path != null && (e.inGuide || !inGuide))) return false
        e.busy = true
        return true
    }

    /** 사진을 못 만들었을 때 다음에 다시 만들 수 있게 풀어요. 이미 있는 사진은 그대로 둬요. */
    @Synchronized fun release(number: String) {
        entries[number]?.busy = false
    }

    /**
     * 사진을 적어 둬요. 이미 같은 급이거나 더 좋은 사진이 있으면 그것을 지키고 false.
     * 직접 넣은 번호의 화면([manual])은 앞서 직접 넣은 화면도 바꿔요: 같은 번호를 또 직접 넣는 것은 앞의 것을 지우거나 고친 뒤라, 앞 화면은 다른 박스의 것일 수 있어요.
     */
    @Synchronized fun put(number: String, path: String, inGuide: Boolean = false, manual: Boolean = false): Boolean {
        val e = entries.getOrPut(number) { Entry() }
        e.busy = false
        if (e.path != null && (e.inGuide || !inGuide) && !(manual && e.manual)) return false
        e.path = path
        e.inGuide = inGuide
        e.manual = manual
        return true
    }

    /**
     * 앞서 직접 넣은 화면이 남아 있으면 빼요. 그 번호가 이제 다른 폰의 것이 됐는데 붙일 사진이 없을 때 써요: 남은 화면은 앞서 그 번호를 넣었던
     * 다른 박스의 것이에요. 바코드로 읽힌 사진은 그 번호의 박스라 그대로 둬요. 뺐으면 true.
     */
    @Synchronized fun dropManual(number: String): Boolean {
        val e = entries[number]?.takeIf { it.manual } ?: return false
        e.path = null
        e.manual = false
        return true
    }

    @Synchronized fun pathOf(number: String): String? = entries[number]?.path
}

/** 가이드 네모를 사방으로 10%씩 넓힌 범위(영상 안으로 잘라요). 라벨 위쪽의 모델·색상·용량 글씨까지 들어가요. */
private fun widenedGuide(guide: Box, fw: Float, fh: Float): Box {
    val gx = (guide.r - guide.l) / 10f
    val gy = (guide.b - guide.t) / 10f
    return Box((guide.l - gx).coerceIn(0f, fw), (guide.t - gy).coerceIn(0f, fh), (guide.r + gx).coerceIn(0f, fw), (guide.b + gy).coerceIn(0f, fh))
}

/** 번호 바코드([number])가 넓힌 가이드 네모 안에 온전히 들어 있는지(그때 찍은 사진이 '네모 안 사진'이에요). */
fun insideGuide(number: Box, guide: Box?, frameW: Int, frameH: Int): Boolean {
    if (guide == null) return false
    val g = widenedGuide(guide, frameW.toFloat(), frameH.toFloat())
    return number.l >= g.l && number.t >= g.t && number.r <= g.r && number.b <= g.b
}

/**
 * 남길 라벨 사진의 범위(바로 선 영상 좌표, 영상은 가로 [frameW] × 세로 [frameH]).
 * - 번호 바코드([number])가 가이드 네모([guide], 같은 좌표) 안에서 읽혔으면: 네모를 사방으로 10%씩 넓힌 범위
 *   (라벨 위쪽의 모델·색상·용량 글씨까지 들어가게).
 * - 네모 밖에서 읽혔으면(박스 여러 개를 한 화면에 비출 때): 같은 크기를 그 바코드 가운데에 맞춰요.
 * - 가이드가 아직 없으면: 영상 폭 전체 × 폭의 절반 높이.
 * 바코드가 그보다 길면(옆으로 누운 라벨) 다 들어가게 늘리고, 영상 밖으로는 나가지 않아요.
 */
fun evidenceCrop(number: Box, guide: Box?, frameW: Int, frameH: Int): Box {
    val fw = frameW.toFloat()
    val fh = frameH.toFloat()
    var h = fw / 2f
    if (guide != null) {
        if (insideGuide(number, guide, frameW, frameH)) return widenedGuide(guide, fw, fh)
        h = (guide.b - guide.t) + 2f * ((guide.b - guide.t) / 10f)
    }
    // 가이드가 찌그러져 있어도(화면 나누기 등으로 자리가 없을 때) 라벨이 들어갈 만큼은 잘라요
    h = max(max(h, fw / 4f), (number.b - number.t) * 1.2f).coerceAtMost(fh)
    val top = ((number.t + number.b) / 2f - h / 2f).coerceIn(0f, fh - h)
    return Box(0f, top, fw, top + h)
}

/**
 * 저장하는 사진에 표시할 폰 번호 하나. [boxes] = 그 번호가 든 바코드 자리들(사진 조각 좌표),
 * [index] = 번호표 순서(1부터. 사진에 번호가 하나뿐이면 0: 번호표가 필요 없어요). 사진에는 글자(A, B …)로 적어요([badgeLabel]).
 */
class EvidenceNote(val index: Int, val brand: String, val number: String, val boxes: List<Box>)

/**
 * 저장하는 사진에 표시할 것: 읽은 바코드([reads], 원래 그림 좌표) 중 폰 번호만 골라
 * 사진 조각의 좌표로 바꿔요(조각의 왼쪽 위 [originX],[originY]를 빼고 [scale]을 곱해요). [only]가 있으면 그 번호들만.
 * 같은 번호가 바코드 두 개에 있으면(갤럭시) 자리는 둘, 번호는 하나예요.
 * 번호가 여럿이면 위에서 아래로(같은 높이면 왼쪽부터) 번호표를 매겨요: 쌓인 박스를 위에서부터 세는 순서예요.
 */
fun evidenceNotes(reads: List<RawRead>, originX: Float, originY: Float, scale: Float, only: Set<String>? = null): List<EvidenceNote> {
    class Found(val brand: String, val boxes: MutableList<Box> = mutableListOf())
    val byNumber = LinkedHashMap<String, Found>()
    for (r in reads) {
        val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
        if (only != null && number !in only) continue
        byNumber.getOrPut(number) { Found(brand) }.boxes +=
            Box((r.box.l - originX) * scale, (r.box.t - originY) * scale, (r.box.r - originX) * scale, (r.box.b - originY) * scale)
    }
    val ordered = byNumber.entries.sortedWith(compareBy({ e -> e.value.boxes.minOf { it.t } }, { e -> e.value.boxes.minOf { it.l } }))
    val single = ordered.size == 1
    return ordered.mapIndexed { i, e -> EvidenceNote(if (single) 0 else i + 1, e.value.brand, e.key, e.value.boxes) }
}

/**
 * 번호표에 적을 글자: 1 → A, 2 → B … 26 → Z, 27 → AA. 0(번호가 하나뿐)이면 빈 글.
 * 숫자가 아니라 글자를 써요: 같이 보내는 글의 목록이 "1. 2. 3."이라, 사진에도 숫자를 쓰면 같은 "1"이 서로 다른 폰을 가리켜요.
 */
fun badgeLabel(index: Int): String {
    var n = index
    val out = StringBuilder()
    while (n > 0) {
        n -= 1
        out.insert(0, 'A' + n % 26)
        n /= 26
    }
    return out.toString()
}

/**
 * 사진 아래 띠에 적을 글들. 번호가 하나면 "✔ 브랜드 번호", 여럿이면 "A. 브랜드 번호", "B. …",
 * 직접 넣은 번호([manual])는 그 말을 그대로 맨 앞에 적어요.
 */
fun footerTexts(notes: List<EvidenceNote>, manual: String?): List<String> =
    listOfNotNull(manual) + notes.map { n -> if (n.index == 0) "✔ ${n.brand} ${n.number}" else "${badgeLabel(n.index)}. ${n.brand} ${n.number}" }

/**
 * 띠에 적을 글들(폭 [widths])을 줄에 나눠 담아요. 한 줄의 폭(사이 [gap] 포함)이 [maxWidth]를 넘지 않게,
 * 순서대로 채워요. 혼자서도 넘는 긴 글은 한 줄을 통째로 써요. 돌려주는 것은 줄마다의 글 번호예요.
 */
fun flowRows(widths: List<Float>, maxWidth: Float, gap: Float): List<List<Int>> {
    val rows = mutableListOf<MutableList<Int>>()
    var used = 0f
    for ((i, w) in widths.withIndex()) {
        val row = rows.lastOrNull()
        if (row == null || used + gap + w > maxWidth) {
            rows += mutableListOf(i)
            used = w
        } else {
            row += i
            used += gap + w
        }
    }
    return rows
}

/** 라벨 사진 파일 이름. 번호를 넣어 둬서 파일만 봐도 어느 폰인지 알 수 있어요. */
fun evidenceName(number: String, epochMs: Long): String =
    "label-${number.filter { it in 'A'..'Z' || it in '0'..'9' }}-$epochMs.jpg"
