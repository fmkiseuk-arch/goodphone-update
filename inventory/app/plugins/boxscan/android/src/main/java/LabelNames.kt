package kr.goodphone.boxscan

import org.json.JSONObject

/**
 * 폰 한 대의 라벨 이름(0.0.14). [from] = `own`(자기 라벨에서 정해진 이름), `gtin`·`code`(그 열쇠가 같은 박스의 라벨 이름: 이번 목록, 없으면 배운 이름표).
 * [key] = own이면 라벨 열쇠(부품 번호를 못 읽은 아이폰은 null), gtin·code면 그 열쇠.
 * [labelKey] = 이 이름을 낸 라벨 열쇠. 그 라벨이 이 박스에 통째로 맞을 때만 있어요(자기 라벨, 같은 상품 바코드, 색이 하나인 모델 코드):
 * 사장님이 그 라벨 열쇠의 이름을 고쳤으면 이 박스도 고친 이름으로 보여요.
 */
data class LabelName(val name: ModelName, val key: String?, val from: String, val labelKey: String? = null)

/** 결과 JSON의 폰마다 `label`: `{name, model, colour, capacity, key, from, label_key}`, 없으면 null. */
fun LabelName?.json(): Any {
    val l = this ?: return JSONObject.NULL
    return JSONObject()
        .put("name", l.name.text).put("model", l.name.model).put("colour", l.name.colour).put("capacity", l.name.capacity)
        .put("key", l.key ?: JSONObject.NULL).put("from", l.from).put("label_key", l.labelKey ?: JSONObject.NULL)
}

/** 배운 이름표에 적을 것: [put] 열쇠 → 이름(같은 열쇠는 새것으로), [drop] 이번 목록에서 서로 다른 이름이 나온 열쇠(지워요). */
data class Lessons(val put: Map<String, ModelName>, val drop: Set<String>)

/**
 * 이름 찾는 순서(스펙 '라벨 글씨로 모델·색상·용량 자동 인식 (0.0.14)' 7):
 * ① 자기 라벨(그 라벨 열쇠의 이름표가 있으면 그것) → ② 이름표의 상품 바코드 → ③ 같은 상품 바코드 박스의 라벨 이름(이번 목록, 없으면 배운 이름표)
 * → ④ 이름표의 모델 코드 → ⑤ 같은 모델 코드 박스의 라벨 이름 → 모델 모름.
 * 모델 코드에 색이 둘일 수 있으면(앱 표에 없는 모델, 색 둘이 같은 코드) 코드로는 색을 옮기지 않아요. 같은 열쇠에 서로 다른 라벨 이름이 있으면 그 열쇠로는 옮기지 않아요.
 */
object LabelNames {
    const val OWN = "own"
    const val GTIN = "gtin"
    const val CODE = "code"

    const val FROM_LABEL = "라벨 글씨"
    const val FROM_SAME = "같은 모델 박스"
    const val FROM_BOOK = "이름표"

    /** 한 열쇠에 이번 목록에서 정해진 라벨 이름들과 그 라벨 열쇠들. */
    private class Seen {
        val names = LinkedHashSet<ModelName>()
        val labelKeys = LinkedHashSet<String?>()
    }

    /** 모델 코드로 옮길 이름: 그 코드가 색 하나를 정하지 않으면 색을 빼요. */
    private fun codeName(code: String, n: ModelName): ModelName = if (LabelTables.codeColourSure(code)) n else n.copy(colour = "")

    /**
     * 폰마다 라벨 이름(번호 → 이름, 없으면 null). [own] = 번호 → 자기 라벨에서 정해진 것(`LabelTracker.labelFor`),
     * [keys] = 번호 → 열쇠(`KeyTracker.keysFor`), [learned] = 배운 이름표(없으면 null). 이름표(사장님이 붙인 것)는 [line]에서 봐요.
     */
    fun resolve(phones: List<Phone>, own: Map<String, LabelText?>, keys: Map<String, Keys?>, learned: ModelBook?): Map<String, LabelName?> {
        val byGtin = LinkedHashMap<String, Seen>()
        val byCode = LinkedHashMap<String, Seen>()
        for (p in phones) {
            val l = own[p.number] ?: continue
            val k = keys[p.number] ?: continue
            k.gtin?.let { g -> byGtin.getOrPut(g) { Seen() }.also { it.names += l.name; it.labelKeys += l.key } }
            k.code?.let { c ->
                val sure = LabelTables.codeColourSure(c)
                byCode.getOrPut(c) { Seen() }.also { it.names += codeName(c, l.name); it.labelKeys += if (sure) l.key else null }
            }
        }
        val out = LinkedHashMap<String, LabelName?>()
        for (p in phones) {
            val l = own[p.number]
            if (l != null) {
                out[p.number] = LabelName(l.name, l.key, OWN, l.key)
                continue
            }
            val k = keys[p.number]
            out[p.number] = via(k?.gtin, byGtin, learned, GTIN) ?: via(k?.code, byCode, learned, CODE)
        }
        return out
    }

    /** 열쇠 [key]로 옮긴 이름: 이번 목록의 라벨이 먼저(이름이 둘 이상이면 이 열쇠로는 안 옮겨요, 배운 이름표로도), 없으면 배운 이름표. */
    private fun via(key: String?, seen: Map<String, Seen>, learned: ModelBook?, from: String): LabelName? {
        if (key == null) return null
        seen[key]?.let { s ->
            if (s.names.size != 1) return null
            return LabelName(s.names.first(), key, from, s.labelKeys.singleOrNull())
        }
        val n = learned?.nameOfKey(key) ?: return null
        return LabelName(if (from == CODE) codeName(key, n) else n, key, from, null)
    }

    /**
     * [완료] 때 배운 이름표에 적을 것: 자기 라벨이 정해진 폰의 상품 바코드·모델 코드 → 그 이름(사장님이 라벨 열쇠 이름을 고쳤으면 [book]의 고친 이름,
     * 모델 코드는 색이 하나로 정해질 때만 색까지). 이번 목록에서 한 열쇠에 이름이 둘 이상이면 그 열쇠는 지워요.
     */
    fun lessons(phones: List<Phone>, own: Map<String, LabelText?>, keys: Map<String, Keys?>, book: ModelBook? = null): Lessons {
        val byKey = LinkedHashMap<String, LinkedHashSet<ModelName>>()
        for (p in phones) {
            val l = own[p.number] ?: continue
            val k = keys[p.number] ?: continue
            val name = l.key?.let { book?.nameOfKey(it) } ?: l.name
            k.gtin?.let { byKey.getOrPut(it) { LinkedHashSet() } += name }
            k.code?.let { c -> byKey.getOrPut(c) { LinkedHashSet() } += codeName(c, name) }
        }
        val put = LinkedHashMap<String, ModelName>()
        val drop = LinkedHashSet<String>()
        for ((k, names) in byKey) if (names.size == 1) put[k] = names.first() else drop += k
        return Lessons(put, drop)
    }

    /** 폰 한 대의 모델 줄과 어디서 왔는지(`라벨 글씨`·`같은 모델 박스`·`이름표`, 이름이 없으면 null: 0.0.13 안내). */
    fun line(label: LabelName?, keys: Keys?, book: ModelBook, style: LineStyle): Pair<ModelLine, String?> {
        fun named(n: ModelName, source: String) = ModelLine(n.text, ModelState.NAMED) to source
        fun fixed(l: LabelName) = l.labelKey?.let { book.nameOfKey(it) }
        if (label?.from == OWN) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_LABEL)
        keys?.gtin?.let { book.nameOfKey(it) }?.let { return named(it, FROM_BOOK) }
        if (label?.from == GTIN) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_SAME)
        keys?.code?.let { book.nameOfKey(it) }?.let { return named(it, FROM_BOOK) }
        if (label?.from == CODE) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_SAME)
        return book.line(keys, style) to null
    }
}
