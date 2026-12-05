package kr.goodphone.boxscan

/** 찍는 화면의 영상 한 장이 내는 표. */
const val FRAME_WEIGHT = 1

/** 사진 한 장이 내는 표(크고 또렷해서 영상보다 믿어요: 한 장으로 정해져요). */
const val PHOTO_WEIGHT = 2

/**
 * 폰 한 대의 모델 열쇠: [code] 삼성 모델 코드(라벨의 번호 바코드에 든 것), [gtin] 같은 라벨의 상품 바코드(표로 정한 것),
 * [doubt] 옆 박스와 헷갈려서 상품 바코드를 정하지 못함. 이름표에서 이 열쇠로 모델·색상·용량을 찾아요.
 */
data class Keys(val brand: String, val code: String?, val gtin: String?, val doubt: Boolean)

/**
 * 표 모으기: 영상·사진마다 [ModelLink]로 같은 라벨 칸의 답을 내고, 번호마다 값별 표와 의심 표를 모아요.
 * 가장 많은 값의 표가 2표 이상이고 (다른 값 표 + 의심 표)의 3배 이상이면 그 값으로 정해요.
 * 표는 계속 쌓여서, 한 번 정한 것도 다른 답이 쌓이면 풀려요(옆 박스와 붙여 찍다가 떨어뜨려 찍으면 다시 정해져요).
 * 모델 코드는 처음 본 것을 지켜요. 화면 스레드 한 곳에서만 써요.
 */
class KeyTracker {
    private class Tally(val brand: String) {
        var code: String? = null
        val votes = LinkedHashMap<String, Int>()
        var doubts = 0

        fun keys(): Keys {
            val top = votes.entries.maxByOrNull { it.value }
            val topVotes = top?.value ?: 0
            val others = votes.values.sum() - topVotes
            val gtin = if (top != null && topVotes >= 2 && topVotes >= 3 * (others + doubts)) top.key else null
            return Keys(brand, code, gtin, gtin == null && doubts > 0 && doubts >= topVotes)
        }
    }

    private val tallies = HashMap<String, Tally>()

    /** 영상·사진 하나([weight] 표)를 보태고, 열쇠(모델 코드·상품 바코드·의심)가 바뀐 번호들을 돌려줘요. */
    fun see(reads: List<RawRead>, weight: Int): Set<String> {
        val links = ModelLink.link(reads)
        val changed = LinkedHashSet<String>()
        for ((number, brand) in links.brands) {
            val old = tallies[number]
            val before = old?.keys()
            val tally = old ?: Tally(brand).also { tallies[number] = it }
            if (tally.code == null) tally.code = links.codes[number]
            links.gtins[number]?.let { tally.votes[it] = (tally.votes[it] ?: 0) + weight }
            if (number in links.doubts) tally.doubts += weight
            val after = tally.keys()
            val was = before ?: Keys(brand, null, null, false)
            if (after != was) changed += number
        }
        return changed
    }

    /** 그 번호의 열쇠(본 적 없으면 null). */
    fun keys(number: String): Keys? = tallies[number]?.keys()
}

/**
 * 목록의 폰 한 대의 열쇠. 손으로 고친 번호가 잘못 읽힌 것을 고친 것이면([misreadFix]) 읽힌 번호의 라벨 것을,
 * 아니면(다른 박스로 바꿈) 고친 번호의 것을 써요(이 화면에서 그 라벨을 본 적 없으면 null). 브랜드가 다르면 그 라벨이 아니에요.
 */
fun KeyTracker.keysFor(p: Phone): Keys? {
    val read = p.original
    val label = if (read != null && misreadFix(read, p.number, p.brand)) read else p.number
    return keys(label)?.takeIf { it.brand == p.brand }
}

/**
 * 고친 번호가 읽힌 번호를 바로잡은 것인지: 아이폰은 길이가 같고 두 글자까지만 다를 때.
 * 갤럭시는 늘 아니에요(0.0.14 설계 점검 2.10): 번호 바코드에 검사 글자가 있어서 잘못 읽힐 일이 거의 없고,
 * 한 상자의 박스들은 번호 끝자리만 달라서 고친 번호는 옆 박스예요.
 */
internal fun misreadFix(read: String, typed: String, brand: String): Boolean =
    brand != "갤럭시" && read.length == typed.length && read.indices.count { read[it] != typed[it] } <= 2
