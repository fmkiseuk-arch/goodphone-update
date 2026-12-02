package kr.goodphone.boxscan

import kotlin.math.max

/**
 * 번호가 읽힌 순간의 라벨 사진(사장님: 사진과 일련번호를 같이 보내기).
 * 번호마다 사진 한 장을 기억해요(번호 → 파일 경로). 영상을 읽는 작업 스레드, 사진을 저장하는 스레드, 화면 스레드가 같이 써요.
 */
class EvidenceBook {
    private val claimed = HashSet<String>() // 사진을 만들기 시작했거나 이미 있는 번호
    private val paths = HashMap<String, String>()

    /** 이 번호의 사진을 지금 만들어도 되는지. 처음이면 true(그리고 맡아 둬요: 다음 프레임에서 또 만들지 않게). */
    @Synchronized fun claim(number: String): Boolean = claimed.add(number)

    /** 사진을 못 만들었을 때 다음에 다시 만들 수 있게 풀어요. 이미 사진이 있으면 그대로 둬요. */
    @Synchronized fun release(number: String) {
        if (number !in paths) claimed.remove(number)
    }

    /** 사진을 적어 둬요. 이미 있으면 처음 것을 지키고 false. */
    @Synchronized fun put(number: String, path: String): Boolean {
        claimed += number
        if (number in paths) return false
        paths[number] = path
        return true
    }

    /** 번호를 손으로 고쳤을 때: 그 라벨 사진은 그대로 그 박스의 사진이라 고친 번호에도 붙여요. */
    @Synchronized fun carry(from: String, to: String) {
        val path = paths[from] ?: return
        if (to !in paths) {
            paths[to] = path
            claimed += to
        }
    }

    @Synchronized fun pathOf(number: String): String? = paths[number]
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
        val gx = (guide.r - guide.l) / 10f
        val gy = (guide.b - guide.t) / 10f
        val grown = Box(
            (guide.l - gx).coerceIn(0f, fw), (guide.t - gy).coerceIn(0f, fh),
            (guide.r + gx).coerceIn(0f, fw), (guide.b + gy).coerceIn(0f, fh),
        )
        if (number.l >= grown.l && number.t >= grown.t && number.r <= grown.r && number.b <= grown.b) return grown
        h = (guide.b - guide.t) + 2f * gy
    }
    // 가이드가 찌그러져 있어도(화면 나누기 등으로 자리가 없을 때) 라벨이 들어갈 만큼은 잘라요
    h = max(max(h, fw / 4f), (number.b - number.t) * 1.2f).coerceAtMost(fh)
    val top = ((number.t + number.b) / 2f - h / 2f).coerceIn(0f, fh - h)
    return Box(0f, top, fw, top + h)
}

/**
 * 저장하는 사진에 표시할 폰 번호 하나. [boxes] = 그 번호가 든 바코드 자리들(사진 조각 좌표),
 * [index] = 번호표(1부터. 사진에 번호가 하나뿐이면 0: 번호표가 필요 없어요).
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
 * 사진 아래 띠에 적을 글들. 번호가 하나면 "✔ 브랜드 번호", 여럿이면 "1. 브랜드 번호" …,
 * 직접 넣은 번호([manual])는 그 말을 그대로 맨 앞에 적어요.
 */
fun footerTexts(notes: List<EvidenceNote>, manual: String?): List<String> =
    listOfNotNull(manual) + notes.map { n -> if (n.index == 0) "✔ ${n.brand} ${n.number}" else "${n.index}. ${n.brand} ${n.number}" }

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
