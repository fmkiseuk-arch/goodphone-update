package kr.goodphone.boxscan

/**
 * 사진 한 장을 읽은 결과(사진 파일에서 읽기 화면의 한 줄).
 * [added]: 이 사진에서 새로 목록에 들어간 폰, [already]: 읽었지만 이미 목록에 있던 폰 수,
 * [barcodes]: 읽은 바코드 수(폰 번호가 아닌 것도 포함), [failed]: 사진 파일을 열지 못함
 */
data class PhotoOutcome(val added: List<Phone>, val already: Int, val barcodes: Int, val failed: Boolean = false) {
    /** 이 사진에서 폰 번호를 하나도 못 읽었는지(이미 있는 번호를 읽은 것은 읽은 거예요). */
    val unread: Boolean get() = added.isEmpty() && already == 0
}

/** 사진 한 장의 결과를 말로: 몇 대 찾았는지, 못 찾았으면 왜인지(이미 있는 번호 / 번호가 아닌 바코드만 / 아무것도 못 읽음). */
fun outcomeText(o: PhotoOutcome): String = when {
    o.failed -> "사진을 열지 못했어요"
    o.added.isNotEmpty() && o.already > 0 -> "${o.added.size}대 찾았어요 (이미 있는 번호 ${o.already}대는 빼고)"
    o.added.isNotEmpty() -> "${o.added.size}대 찾았어요"
    o.already > 0 -> "새 번호는 없어요 (이미 목록에 있는 ${o.already}대)"
    o.barcodes > 0 -> "번호를 못 찾았어요 (다른 바코드 ${o.barcodes}개는 읽었어요)"
    else -> "바코드를 하나도 못 읽었어요"
}

/** 사진 파일에서 읽기 화면의 한 줄. */
fun photoLine(index: Int, o: PhotoOutcome): String = "사진 $index · ${outcomeText(o)}"

/** 화면 맨 위 한 줄: 사진 몇 장, 몇 대(아이폰·갤럭시), 못 읽은 사진, 아직 읽는 중인 사진([waiting]). */
fun importSummary(outcomes: List<PhotoOutcome>, waiting: Int): String {
    val reading = if (waiting > 0) "${waiting}장 읽는 중…" else ""
    if (outcomes.isEmpty()) return reading.ifEmpty { "사진을 골라 주세요" }
    val phones = outcomes.flatMap { it.added }
    val unread = outcomes.count { it.unread }
    return listOf(
        "사진 ${outcomes.size}장",
        "${phones.size}대",
        "아이폰 ${phones.count { it.brand == "아이폰" }}",
        "갤럭시 ${phones.count { it.brand == "갤럭시" }}",
        if (unread > 0) "못 읽은 사진 ${unread}장" else "",
        reading,
    ).filter { it.isNotEmpty() }.joinToString(" · ")
}

/** 폰클이나 엑셀에 붙여 넣기 좋게: 한 줄에 한 대, 종류와 번호 사이는 탭. */
fun clipboardText(phones: List<Phone>): String = phones.joinToString("\n") { "${it.brand}\t${it.number}" }

/** 사진 파일 앞부분([head], 12바이트면 충분)으로 종류를 알아내요: jpg, png, webp, heic. 모르면 img. */
fun imageExtension(head: ByteArray): String {
    fun at(i: Int) = if (i < head.size) head[i].toInt() and 0xFF else -1
    fun text(from: Int, s: String) = s.indices.all { at(from + it) == s[it].code }
    return when {
        at(0) == 0xFF && at(1) == 0xD8 -> "jpg"
        at(0) == 0x89 && text(1, "PNG") -> "png"
        text(0, "RIFF") && text(8, "WEBP") -> "webp"
        text(4, "ftyp") && (text(8, "heic") || text(8, "heix") || text(8, "heif") || text(8, "mif1")) -> "heic"
        else -> "img"
    }
}
