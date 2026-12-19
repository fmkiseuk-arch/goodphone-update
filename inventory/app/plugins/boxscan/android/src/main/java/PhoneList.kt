package kr.goodphone.boxscan

/**
 * 찍는 화면 아래 목록의 폰 한 대.
 * [source]: "자동"(비춰서 읽음), "사진"(사진으로 읽기), "직접"(손으로 넣음), "고침"(읽은 번호를 손으로 고침)
 * [original]: 고친 경우 원래 읽힌 번호, [raw]: 번호를 꺼낸 바코드 원문(어떻게 읽혔는지 보여 주려고),
 * [format]: 번호를 꺼낸 바코드의 종류(`CODE_128` 등, 0.1.0. 직접 넣기·고침은 null)
 */
data class Phone(
    val brand: String,
    val number: String,
    val source: String,
    val original: String? = null,
    val raw: String? = null,
    val format: String? = null,
)

/**
 * 손으로 넣은 글자를 폰클 번호로 바꿔요. 공백·하이픈은 빼고 대문자로.
 * 영어·숫자가 섞인 10자리(바코드처럼 앞에 S를 붙여도 돼요) → 아이폰, 숫자 7자리 → 갤럭시. 아니면 null.
 */
fun manualNumber(text: String): Pair<String, String>? {
    val v = text.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }
    val core = if (v.length == 11 && v[0] == 'S') v.substring(1) else v
    if (core.length == 10 && core.any { it in 'A'..'Z' } && core.any { it in '0'..'9' }) return Pair("아이폰", core)
    if (v.length == 7 && v.all { it in '0'..'9' }) return Pair("갤럭시", v)
    return null
}

/** 찍는 화면의 폰 목록. 같은 번호는 한 번만, 지우거나 고친 번호는 다시 읽혀도 자동으로 안 넣어요. */
class PhoneList {
    companion object {
        const val WRONG_FORMAT = "아이폰은 영어·숫자 10자리, 갤럭시는 숫자 7자리예요"
        const val DUPLICATE = "이미 목록에 있어요"
    }

    private val list = mutableListOf<Phone>()
    private val blocked = mutableSetOf<String>()

    /** 들어간 순서대로(화면에서는 최근 것을 위에 보여 줘요). */
    val items: List<Phone> get() = list
    val size: Int get() = list.size

    fun count(brand: String): Int = list.count { it.brand == brand }

    /** 읽혔지만 사장님이 지우거나 고친 번호인지(다시 비춰도 자동으로 안 들어가는 번호). 화면 음영을 회색으로 칠해요. */
    fun isRemoved(number: String): Boolean = number in blocked && list.none { it.number == number }

    /** 읽은 번호를 넣어요. 새로 들어가면 true. */
    fun addScanned(brand: String, number: String, source: String = "자동", raw: String? = null, format: String? = null): Boolean {
        if (number in blocked || list.any { it.number == number }) return false
        list += Phone(brand, number, source, raw = raw, format = format)
        return true
    }

    /** 손으로 넣어요. 들어가면 null, 아니면 이유. */
    fun addManual(text: String): String? {
        val (brand, number) = manualNumber(text) ?: return WRONG_FORMAT
        if (list.any { it.number == number }) return DUPLICATE
        blocked -= number
        list += Phone(brand, number, "직접")
        return null
    }

    /** [index]번째 번호를 고쳐요. 고쳐지면 null, 아니면 이유. */
    fun edit(index: Int, text: String): String? {
        val (brand, number) = manualNumber(text) ?: return WRONG_FORMAT
        val old = list[index]
        if (number == old.number) return null
        if (list.any { it.number == number }) return DUPLICATE
        blocked += old.number
        val source = if (old.source == "직접") "직접" else "고침"
        list[index] = Phone(brand, number, source, original = old.original ?: old.number.takeIf { source == "고침" })
        return null
    }

    fun delete(index: Int) {
        blocked += list.removeAt(index).number
    }
}
