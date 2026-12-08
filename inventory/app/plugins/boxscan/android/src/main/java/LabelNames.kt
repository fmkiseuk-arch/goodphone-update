package kr.goodphone.boxscan

import org.json.JSONArray
import org.json.JSONObject

/**
 * 폰 한 대의 라벨 이름(0.0.14). [from] = `own`(자기 라벨에서 정해진 이름), `gtin`·`code`(그 열쇠가 같은 박스의 라벨 이름: 이번 목록, 없으면 배운 이름표).
 * [key] = own이면 라벨 열쇠(부품 번호를 못 읽은 아이폰은 null), gtin·code면 그 열쇠.
 * [labelKey] = 이 이름을 낸 라벨 열쇠. 그 라벨이 이 박스에 통째로 맞을 때만 있어요(자기 라벨, 같은 상품 바코드, 색이 하나인 모델 코드):
 * 사장님이 그 라벨 열쇠의 이름을 고쳤으면 이 박스도 고친 이름으로 보여요.
 */
data class LabelName(val name: ModelName, val key: String?, val from: String, val labelKey: String? = null)

/** 결과 JSON의 폰마다 `label`(0.0.14 설계 점검 1.2): 자기 라벨에서 정해진 것만 `{model, colour, capacity, key}`, 없으면 null. */
fun LabelText?.json(): Any {
    val l = this ?: return JSONObject.NULL
    return JSONObject().put("model", l.name.model).put("colour", l.name.colour).put("capacity", l.name.capacity).put("key", l.key ?: JSONObject.NULL)
}

/** 결과 JSON의 맨 위 `label_keys` 값 하나: `{model, colour, capacity, label_key, sources}`. */
fun KeyName.json(): JSONObject = JSONObject()
    .put("model", name.model).put("colour", name.colour).put("capacity", name.capacity)
    .put("label_key", labelKey ?: JSONObject.NULL).put("sources", JSONArray(sources))

/**
 * 결과 JSON 폰 한 대에 0.0.14 칸(설계 점검 1.2)을 더해요(찍는 화면·사진에서 읽기가 같이 써요): 자기 라벨에서 정해진 이름(`label`),
 * 같은 열쇠의 이름을 옮기지 않을 박스인지(`label_doubt`), 모델 코드가 색 하나를 정하는지(`code_one_colour`, 결과 화면이 코드 이름에 색 칸을 보일지),
 * 모델 코드만으로 앱 표에서 낸 이름(`code_name` = `{model, colour, capacity}`, 없으면 null. 0.1.0 이름 찾는 순서 ⑥, [LabelTables.codeName]).
 */
fun JSONObject.putLabel(set: LabelSet, number: String, keys: Keys?): JSONObject = this
    .put("label", set.own[number].json())
    .put("label_doubt", number in set.doubted)
    .put("code_one_colour", keys?.code?.let { LabelTables.codeColourSure(it) } ?: false)
    .put("code_name", keys?.code?.let { LabelTables.codeName(it) }?.let { JSONObject().put("model", it.model).put("colour", it.colour).put("capacity", it.capacity) } ?: JSONObject.NULL)
    .put("self_dist", set.own[number]?.selfDist ?: false) // 0.1.0: 자기 라벨의 갤럭시 색 줄이 자가유통용

/** 결과 JSON 맨 위 `label_keys`: 열쇠(상품 바코드·모델 코드) → 옮길 이름과 그 이름을 낸 박스 번호들. */
fun LabelSet.keysJson(): JSONObject = JSONObject().apply { byKey.forEach { (key, name) -> put(key, name.json()) } }

/**
 * 배운 이름표에 적을 것(설계 점검 1.3, 바꾸지 않고 지워요): [put] = 이번 목록에서 번호가 다른 두 박스 넘게 같은 이름(없던 열쇠면 적고 적힌 것과 다르면 지워요),
 * [drop] = 서로 다른 이름이 나온 열쇠(지워요), [single] = 한 박스뿐인 열쇠(적힌 이름과 다를 때 지우기만 해요).
 */
data class Lessons(val put: Map<String, ModelName>, val drop: Set<String>, val single: Map<String, ModelName> = emptyMap())

/**
 * 열쇠(상품 바코드·모델 코드) 하나로 옮길 이름(③⑤, 결과 JSON의 `label_keys`). [labelKey] = 그 이름을 낸 라벨 열쇠(라벨이 이 열쇠에 통째로 맞을 때만),
 * [sources] = 이번 목록에서 그 이름을 낸 박스 번호들(배운 이름표면 빈 목록).
 */
data class KeyName(val name: ModelName, val labelKey: String?, val sources: List<String>)

/**
 * 이번 목록의 라벨 이름 모음([LabelNames.collect]). [own] = 번호 → ①에 쓸 자기 라벨, [byKey] = 열쇠 → 옮길 이름,
 * [doubted] = ③⑤를 붙이지 않을 번호(결과 JSON의 `label_doubt`), [blocked] = 이번 목록에서 이름이 서로 다른 열쇠(옮기지도 배우지도 않아요).
 */
class LabelSet(val own: Map<String, LabelText>, val byKey: Map<String, KeyName>, val doubted: Set<String>, val blocked: Set<String> = emptySet())

/**
 * 이름 찾는 순서(스펙 '라벨 글씨로 모델·색상·용량 자동 인식 (0.0.14)' 7):
 * ① 자기 라벨(그 라벨 열쇠의 이름표가 있으면 그것) → ② 이름표의 상품 바코드 → ③ 같은 상품 바코드 박스의 라벨 이름(이번 목록, 없으면 배운 이름표)
 * → ④ 이름표의 모델 코드 → ⑤ 같은 모델 코드 박스의 라벨 이름 → ⑥ 모델 코드(0.1.0: 앱 표로 모델 코드에서 바로 낸 이름, [LabelTables.codeName]) → 모델 모름.
 * ⑥은 옮긴 이름이 아니라 그 박스 자기 번호 바코드의 것이라서 의심 박스에도 붙여요. 배운 이름표에는 적지 않아요([lessons]는 자기 라벨만).
 * 모델 코드에 색이 둘일 수 있으면(앱 표에 없는 모델, 색 둘이 같은 코드) 코드로는 색을 옮기지 않아요. 같은 열쇠에 서로 다른 라벨 이름이 있으면 그 열쇠로는 옮기지 않아요.
 * 이름은 빈칸을 빼고 견줘요([ModelName.plain]).
 */
object LabelNames {
    const val OWN = "own"
    const val GTIN = "gtin"
    const val CODE = "code"

    const val FROM_LABEL = "라벨 글씨"
    const val FROM_SAME = "같은 모델 박스"
    const val FROM_BOOK = "이름표"
    const val FROM_CODE = "모델 코드"

    /** 한 열쇠에 이번 목록에서 정해진 라벨 이름들(빈칸 뺀 모양 → 처음 이름), 그 라벨 열쇠들, 그 박스 번호들. */
    private class Seen {
        val names = LinkedHashMap<String, ModelName>()
        val labelKeys = LinkedHashSet<String?>()
        val sources = LinkedHashSet<String>()

        fun add(name: ModelName, labelKey: String?, number: String) {
            names.getOrPut(name.plain) { name }
            labelKeys += labelKey
            sources += number
        }
    }

    /** 모델 코드로 옮길 이름: 그 코드가 색 하나를 정하지 않으면 색을 빼요. */
    private fun codeName(code: String, n: ModelName): ModelName = if (LabelTables.codeColourSure(code)) n else n.copy(colour = "")

    /**
     * 라벨 글씨 표([labels])에서 바로 모아요(찍는 화면·사진에서 읽기가 같이 써요): 폰마다 자기 라벨([LabelTracker.labelFor])을 꺼내고,
     * 자기 라벨이 안 정해졌는데 표와 어긋난 읽기가 있는 박스는 같은 열쇠의 이름을 옮기지 않을 박스로 넘겨요(설계 점검 2.12).
     * [number] = 그 폰의 라벨을 읽은 번호(고친 아이폰 번호는 읽힌 번호).
     */
    fun collect(phones: List<Phone>, labels: LabelTracker, keys: Map<String, Keys?>, learned: ModelBook?, number: (Phone) -> String = { it.number }): LabelSet {
        val own = phones.associate { it.number to labels.labelFor(it) }
        val doubtful = phones.filter { own[it.number] == null && labels.doubts(number(it)) > 0 }.map { it.number }.toSet()
        return collect(phones, own, keys, learned, doubtful)
    }

    /**
     * 이번 목록의 라벨 이름 모으기(스펙 7, 설계 점검 2.8·2.9·2.12). [own] = 번호 → 자기 라벨에서 정해진 것(`LabelTracker.labelFor`),
     * [keys] = 번호 → 열쇠(`KeyTracker.keysFor`), [learned] = 배운 이름표(없으면 null), [doubtful] = 표와 어긋난 읽기가 있고 안 정해진 번호.
     * - 같은 상품 바코드 박스들의 자기 라벨 이름이 서로 다르면(빈칸은 상관없이) 그 박스들의 라벨은 모두 안 써요(①도 ③⑤도).
     * - 열쇠마다 옮길 이름: 이번 목록에서 그 열쇠의 라벨 이름이 하나면 그것(모델 코드는 색이 하나로 정해질 때만 색·라벨 열쇠까지),
     *   둘 이상이면 없어요(배운 것도 안 써요). 이번 목록에 그 열쇠의 라벨이 없으면 배운 이름표.
     * - ③⑤를 붙이지 않을 번호: [doubtful], 다툰 박스, 모델 코드가 같은 상품 바코드 라벨의 SKU와 어긋나는 박스(상품 바코드가 옆 박스 것일 수 있어요),
     *   모델 코드가 그 상품 바코드로 옮길 이름(배운 이름표의 것도)과 어긋나는 박스([LabelTables.codeNameAgrees]).
     */
    fun collect(phones: List<Phone>, own: Map<String, LabelText?>, keys: Map<String, Keys?>, learned: ModelBook?, doubtful: Set<String>): LabelSet {
        val gtinNames = LinkedHashMap<String, MutableSet<String>>()
        for (p in phones) {
            val l = own[p.number] ?: continue
            keys[p.number]?.gtin?.let { gtinNames.getOrPut(it) { LinkedHashSet() } += l.name.plain }
        }
        val clash = gtinNames.filterValues { it.size > 1 }.keys
        val used = LinkedHashMap<String, LabelText>()
        val doubted = LinkedHashSet(doubtful)
        for (p in phones) {
            val l = own[p.number] ?: continue
            if (keys[p.number]?.gtin in clash) doubted += p.number else used[p.number] = l
        }
        val seen = LinkedHashMap<String, Seen>()
        for (p in phones) {
            val l = used[p.number] ?: continue
            val k = keys[p.number] ?: continue
            k.gtin?.let { seen.getOrPut(it) { Seen() }.add(l.name, l.key, p.number) }
            k.code?.let { c -> seen.getOrPut(c) { Seen() }.add(codeName(c, l.name), if (LabelTables.codeColourSure(c)) l.key else null, p.number) }
        }
        val blocked = LinkedHashSet<String>(clash)
        val byKey = LinkedHashMap<String, KeyName>()
        for ((key, s) in seen) {
            if (s.names.size == 1) byKey[key] = KeyName(s.names.values.first(), s.labelKeys.singleOrNull(), s.sources.toList()) else blocked += key
        }
        if (learned != null) {
            for (p in phones) {
                val k = keys[p.number] ?: continue
                for (key in listOfNotNull(k.gtin, k.code)) {
                    if (key in byKey || key in blocked) continue
                    val n = learned.nameOfKey(key) ?: continue
                    byKey[key] = KeyName(if (key == k.code) codeName(key, n) else n, null, emptyList())
                }
            }
        }
        for (p in phones) {
            if (p.number in used) continue
            val k = keys[p.number] ?: continue
            val code = k.code ?: continue
            val gtin = k.gtin ?: continue
            val skus = seen[gtin]?.labelKeys.orEmpty()
            // 배운 이름표의 이름은 라벨 열쇠가 없어서 이름으로 맞춰 봐요(최종 검토 C2)
            val copied = byKey[gtin]?.name
            if (skus.any { it != null && LabelTables.codeAgrees(code, it) == false } || (copied != null && LabelTables.codeNameAgrees(code, copied) == false)) {
                doubted += p.number
            }
        }
        return LabelSet(used, byKey, doubted, blocked)
    }

    /**
     * 폰마다 라벨 이름(번호 → 이름, 없으면 null): ① [LabelSet.own], 의심 박스는 없음, ③ 상품 바코드, ⑤ 모델 코드([LabelSet.byKey]).
     * 이름표(사장님이 붙인 것, ②④)는 [line]에서 봐요.
     */
    fun resolve(phones: List<Phone>, set: LabelSet, keys: Map<String, Keys?>): Map<String, LabelName?> {
        val out = LinkedHashMap<String, LabelName?>()
        for (p in phones) {
            val l = set.own[p.number]
            out[p.number] = when {
                l != null -> LabelName(l.name, l.key, OWN, l.key)
                p.number in set.doubted -> null
                else -> keys[p.number].let { k -> via(k?.gtin, set, GTIN) ?: via(k?.code, set, CODE) }
            }
        }
        return out
    }

    private fun via(key: String?, set: LabelSet, from: String): LabelName? {
        val n = set.byKey[key ?: return null] ?: return null
        return LabelName(n.name, key, from, n.labelKey)
    }

    /**
     * [완료] 때 배운 이름표에 적을 것: [LabelSet.own]의 상품 바코드·모델 코드 → 그 이름(사장님이 라벨 열쇠 이름을 고쳤으면 [book]의 고친 이름,
     * 모델 코드는 색이 하나로 정해질 때만 색까지). 두 박스 넘게 같으면 put, 한 박스면 single, 이름이 다르면(이번 목록에서 다툰 열쇠도) drop.
     */
    fun lessons(phones: List<Phone>, set: LabelSet, keys: Map<String, Keys?>, book: ModelBook? = null): Lessons {
        val seen = LinkedHashMap<String, Seen>()
        for (p in phones) {
            val l = set.own[p.number] ?: continue
            val k = keys[p.number] ?: continue
            val name = l.key?.let { book?.nameOfKey(it) } ?: l.name
            k.gtin?.let { seen.getOrPut(it) { Seen() }.add(name, null, p.number) }
            k.code?.let { c -> seen.getOrPut(c) { Seen() }.add(codeName(c, name), null, p.number) }
        }
        val put = LinkedHashMap<String, ModelName>()
        val single = LinkedHashMap<String, ModelName>()
        val drop = LinkedHashSet(set.blocked)
        for ((key, s) in seen) {
            when {
                s.names.size > 1 -> drop += key
                s.sources.size > 1 -> put[key] = s.names.values.first()
                else -> single[key] = s.names.values.first()
            }
        }
        return Lessons(put, drop, single)
    }

    /**
     * 폰 한 대의 모델 줄과 어디서 왔는지(`라벨 글씨`·`같은 모델 박스`·`이름표`·`모델 코드`, 이름이 없으면 null: 0.0.13 안내).
     * 순서는 ①~⑤ 뒤에 ⑥ 모델 코드(앱 표로 코드에서 바로 낸 이름, 색이 하나이고 용량을 알 때만)예요.
     */
    fun line(label: LabelName?, keys: Keys?, book: ModelBook, style: LineStyle): Pair<ModelLine, String?> {
        fun named(n: ModelName, source: String) = ModelLine(n.text, ModelState.NAMED) to source
        fun fixed(l: LabelName) = l.labelKey?.let { book.nameOfKey(it) }
        if (label?.from == OWN) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_LABEL)
        keys?.gtin?.let { book.nameOfKey(it) }?.let { return named(it, FROM_BOOK) }
        if (label?.from == GTIN) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_SAME)
        keys?.code?.let { book.nameOfKey(it) }?.let { return named(it, FROM_BOOK) }
        if (label?.from == CODE) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_SAME)
        keys?.code?.let { LabelTables.codeName(it) }?.let { return named(it, FROM_CODE) }
        return book.line(keys, style) to null
    }
}
