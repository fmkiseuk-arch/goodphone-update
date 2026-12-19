package kr.goodphone.boxscan

import org.json.JSONArray
import org.json.JSONObject

/**
 * 폰 한 대의 라벨 이름(0.0.14). [from] = `own`(자기 라벨에서 정해진 이름), `gtin`·`code`(그 열쇠가 같은 박스의 라벨 이름: 이번 목록, 없으면 배운 이름표),
 * 완성본부터 `seed`(짧은 모델 코드의 앱 안 씨앗 이름), `matrix`(네모 코드 앞 3자의 모델: 색·용량은 빈칸).
 * [key] = own이면 라벨 열쇠(부품 번호를 못 읽은 아이폰은 null), gtin·code·seed면 그 열쇠, matrix면 null.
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

private fun ModelName.nameJson(): JSONObject = JSONObject().put("model", model).put("colour", colour).put("capacity", capacity)

/**
 * 결과 JSON 폰 한 대에 0.0.14 칸(설계 점검 1.2)을 더해요(찍는 화면·사진에서 읽기가 같이 써요): 자기 라벨에서 정해진 이름(`label`),
 * 같은 상품 바코드의 이름을 옮기지 않을 박스인지(`label_doubt`. 완성본: 같은 모델 코드의 이름은 붙여요),
 * 모델 코드가 색 하나를 정하는지(`code_one_colour`, 결과 화면이 코드 이름에 색 칸을 보일지),
 * 모델 코드만으로 앱 표에서 낸 이름(`code_name` = `{model, colour, capacity}`, 없으면 null. 0.1.0 이름 찾는 순서 ⑥: 이통사 코드는 [LabelTables.codeName],
 * 완성본부터 짧은 모델 코드는 이번 목록에서 쓸 수 있는 씨앗 이름 [LabelSet.seeded]),
 * 네모 코드 앞 3자의 모델(`matrix_name` = `{model, colour: "", capacity: ""}`, 없으면 null. 완성본 ⑦, [LabelSet.byMatrix]).
 */
fun JSONObject.putLabel(set: LabelSet, number: String, keys: Keys?): JSONObject = this
    .put("label", set.own[number].json())
    .put("label_doubt", number in set.doubted)
    .put("code_one_colour", keys?.code?.let { LabelTables.codeColourSure(it) } ?: false)
    .put("code_name", keys?.code?.let { LabelTables.codeName(it) ?: set.seeded[it]?.name }?.nameJson() ?: JSONObject.NULL)
    .put("matrix_name", keys?.matrix?.let { set.byMatrix[it] }?.let { ModelName(it).nameJson() } ?: JSONObject.NULL)
    .put("self_dist", set.own[number]?.selfDist ?: false) // 0.1.0: 자기 라벨의 갤럭시 색 줄이 자가유통용

/** 결과 JSON 맨 위 `label_keys`: 열쇠(상품 바코드·모델 코드) → 옮길 이름과 그 이름을 낸 박스 번호들. */
fun LabelSet.keysJson(): JSONObject = JSONObject().apply { byKey.forEach { (key, name) -> put(key, name.json()) } }

/**
 * 배운 이름표에 적을 것(설계 점검 1.3, 바꾸지 않고 지워요): [put] = 이번 목록에서 번호가 다른 두 박스 넘게 같은 이름(없던 열쇠면 적고 적힌 것과 다르면 지워요.
 * 완성본: 색까지 정하는 모델 코드는 라벨이 또렷하게 정해진 한 박스로도),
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
 * [doubted] = 같은 상품 바코드의 이름(③)을 붙이지 않을 번호(결과 JSON의 `label_doubt`. 완성본: 같은 모델 코드의 이름 ⑤는 그 박스 자기 번호 바코드의 것이라 붙여요),
 * [blocked] = 이번 목록에서 이름이 서로 다른 열쇠(옮기지도 배우지도 않아요).
 * 완성본: [seeded] = 짧은 모델 코드 → 이번 목록에서 쓸 수 있는 씨앗 이름(⑥, 라벨 열쇠 = 씨앗 SKU), [byMatrix] = 네모 코드 앞 3자 → 모델 이름(⑦),
 * [strangers] = 상품 바코드가 옆 박스 것으로 드러난 번호(그 박스의 열쇠에서 상품 바코드를 빼요, [trusted]).
 */
class LabelSet(
    val own: Map<String, LabelText>,
    val byKey: Map<String, KeyName>,
    val doubted: Set<String>,
    val blocked: Set<String> = emptySet(),
    val seeded: Map<String, KeyName> = emptyMap(),
    val byMatrix: Map<String, String> = emptyMap(),
    val strangers: Set<String> = emptySet(),
) {
    /**
     * 그 박스의 믿을 열쇠(완성본): 상품 바코드가 옆 박스 것으로 드러난 박스([strangers])는 상품 바코드를 뺀 열쇠예요.
     * 이름 줄([LabelNames.lines])·배우기([LabelNames.lessons])·결과 JSON의 `gtin`이 모두 이것으로 봐요: 사장님 이름표의 그 상품 바코드 이름(②)도 안 붙고,
     * 결과 화면의 이름 붙이기와 서버로 가는 열쇠도 그 박스 자기 번호 바코드의 모델 코드가 돼요.
     */
    fun trusted(number: String, keys: Keys?): Keys? = if (keys?.gtin != null && number in strangers) keys.copy(gtin = null) else keys
}

/**
 * 이름 찾는 순서(스펙 '라벨 글씨로 모델·색상·용량 자동 인식 (0.0.14)' 7):
 * ① 자기 라벨(그 라벨 열쇠의 이름표가 있으면 그것) → ② 이름표의 상품 바코드 → ③ 같은 상품 바코드 박스의 라벨 이름(이번 목록, 없으면 배운 이름표)
 * → ④ 이름표의 모델 코드 → ⑤ 같은 모델 코드 박스의 라벨 이름 → ⑥ 모델 코드(0.1.0: 앱 표로 모델 코드에서 바로 낸 이름, [LabelTables.codeName].
 * 완성본: 짧은 모델 코드는 앱 안 씨앗 이름 [LabelTables.seedName]) → ⑦ 네모 코드(완성본: 앞 3자의 모델만, 색·용량은 빈칸) → 모델 모름.
 * ⑥⑦은 옮긴 이름이 아니라 그 박스 자기 바코드의 것이라서 의심 박스에도 붙여요. 배운 이름표에는 적지 않아요([lessons]는 자기 라벨만).
 * 완성본: 믿는 차례는 자기 라벨 글씨 > 자기 번호 바코드의 모델 코드 > 상품 바코드예요(상품 바코드만 옆 박스 것이 붙을 수 있어요).
 * 그래서 ⑤(같은 모델 코드 박스의 이름)도 의심 박스에 붙이고, 모델 코드와 어긋나는 상품 바코드는 그 박스에서 빼요([LabelSet.strangers]).
 * ⑦은 이름이 다 나온 것이 아니에요([complete]): 끝 신호를 내지 않고, 가까이 비추라고 알려요.
 * 모델 코드에 색이 둘일 수 있으면(앱 표에 없는 모델, 색 둘이 같은 코드) 코드로는 색을 옮기지 않아요. 같은 열쇠에 서로 다른 라벨 이름이 있으면 그 열쇠로는 옮기지 않아요.
 * 이름은 빈칸을 빼고 견줘요([ModelName.plain]).
 */
object LabelNames {
    const val OWN = "own"
    const val GTIN = "gtin"
    const val CODE = "code"
    const val SEED = "seed"
    const val MATRIX = "matrix"

    const val FROM_LABEL = "라벨 글씨"
    const val FROM_SAME = "같은 모델 박스"
    const val FROM_BOOK = "이름표"
    const val FROM_CODE = "모델 코드"
    const val FROM_MATRIX = "네모 코드"

    /**
     * 이름이 다 나온 줄인지(완성본, [line]의 답으로): 이름이 있고, 네모 코드로 모델만 아는 것(⑦)도,
     * 색이 둘일 수 있는 모델 코드로 붙여서 색이 빠진 것([ModelLine.colourMissing], 완성본 검토 S2)도 아니에요.
     * 끝 신호·초록 표시·글씨 읽는 차례가 이것으로 봐요.
     */
    fun complete(line: Pair<ModelLine, String?>): Boolean =
        line.first.state == ModelState.NAMED && line.second != FROM_MATRIX && !line.first.colourMissing

    private fun plainModel(model: String) = model.filterNot { it.isWhitespace() }.uppercase()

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
    fun collect(
        phones: List<Phone>,
        labels: LabelTracker,
        keys: Map<String, Keys?>,
        learned: ModelBook?,
        number: (Phone) -> String = { it.number },
        book: ModelBook? = null,
    ): LabelSet {
        val own = phones.associate { it.number to labels.labelFor(it) }
        val doubtful = phones.filter { own[it.number] == null && labels.doubts(number(it)) > 0 }.map { it.number }.toSet()
        return collect(phones, own, keys, learned, doubtful, book)
    }

    /**
     * 이번 목록의 라벨 이름 모으기(스펙 7, 설계 점검 2.8·2.9·2.12). [own] = 번호 → 자기 라벨에서 정해진 것(`LabelTracker.labelFor`),
     * [keys] = 번호 → 열쇠(`KeyTracker.keysFor`), [learned] = 배운 이름표(없으면 null), [doubtful] = 표와 어긋난 읽기가 있고 안 정해진 번호,
     * [book] = 사장님 이름표(옆 박스의 상품 바코드를 가려낼 때만 봐요. 이름표의 이름 ②④를 붙이는 것은 [line]).
     * - 한 상품 바코드가 모델 코드가 서로 다른 박스들에 붙었으면(완성본) 한 박스에는 옆 박스 것이 붙은 거예요(한 상품 바코드는 한 상품이고 한 상품의 모델 코드는 하나).
     *   어느 박스 것인지 알 수 없어서 그 상품 바코드가 붙은 박스 모두에서 빼요([LabelSet.strangers]). 아래는 모두 뺀 뒤의 열쇠로 해요(이번 목록에 없던 상품 바코드로 쳐요).
     * - 같은 상품 바코드 박스들의 자기 라벨 이름이 서로 다르면(빈칸은 상관없이) 그 박스들의 라벨은 모두 안 써요(①도 ③⑤도).
     * - 열쇠마다 옮길 이름: 이번 목록에서 그 열쇠의 라벨 이름이 하나면 그것(모델 코드는 색이 하나로 정해질 때만 색·라벨 열쇠까지),
     *   둘 이상이면 없어요(배운 것도 안 써요). 이번 목록에 그 열쇠의 라벨이 없으면 배운 이름표.
     *   모델 코드는 위에서 버린 라벨(같은 상품 바코드인데 이름이 다른 박스들)까지 세요: 한 코드의 라벨이 서로 다르게 읽혔으면 그 코드로는 아무 이름도 안 붙여요(완성본 검토 N2).
     * - ③을 붙이지 않을 번호([LabelSet.doubted]): [doubtful], 다툰 박스, 그리고 자기 모델 코드가 상품 바코드와 어긋나는 박스.
     *   어긋나는 박스 = 모델 코드가 같은 상품 바코드 라벨의 SKU와 어긋나거나([LabelTables.codeAgrees]),
     *   그 상품 바코드의 이름(이번 목록의 라벨, 배운 이름표, 사장님 이름표)과 어긋나는 박스([LabelTables.codeNameAgrees]).
     *   짧은 모델 코드(완성본)는 글자로 견줄 수 없어서 그 코드의 SKU(이번 목록의 그 코드 박스 라벨, 없으면 씨앗)와 견주고([LabelTables.skuNameAgrees]),
     *   그 코드의 이름(이번 목록의 그 코드 박스 라벨, 배운 이름표, 사장님 이름표)이 있으면 그 이름과도 견줘요([LabelTables.namesClash]).
     *   모델 코드는 그 박스 자기 번호 바코드에 든 것이라서, 어긋나면 상품 바코드가 옆 박스 것이에요: 그 박스에서 상품 바코드를 빼요([LabelSet.strangers]).
     * - 씨앗(완성본 ⑥, [LabelSet.seeded]): 가장 약한 증거예요. 이번 목록에 그 코드 박스의 라벨이 있거나(같은 이름이면 ⑤로 붙고, 서로 다르면 아무것도 안 붙어요)
     *   배운 이름표에 그 코드가 있으면 안 써요. 그 코드 박스의 네모 코드 앞 3자가 앱 안 표에서 다른 모델일 때도 안 쓰고, 그 앞 글자로도 말하지 않아요(둘 중 하나가 틀린 것).
     * - 네모 코드 앞 3자의 모델(완성본 ⑦, [LabelSet.byMatrix]): 이번 목록에서 그 앞 글자 박스의 자기 바코드·라벨로 아는 모델(자기 라벨, 이통사 코드의 앱 표 이름, 씨앗)이
     *   하나이고 앱 안 표와 어긋나지 않으면 그 모델, 그런 박스가 없으면 앱 안 표([LabelTables.matrixModel]). 서로 다르면 말하지 않아요.
     */
    fun collect(
        phones: List<Phone>,
        own: Map<String, LabelText?>,
        keys: Map<String, Keys?>,
        learned: ModelBook?,
        doubtful: Set<String>,
        book: ModelBook? = null,
    ): LabelSet {
        // 모델 코드가 둘인 상품 바코드: 그 상품 바코드가 붙은 박스 모두에서 빼요(모델 코드를 모르는 박스에서도)
        val gtinCodes = LinkedHashMap<String, MutableSet<String>>()
        for (p in phones) {
            val k = keys[p.number] ?: continue
            gtinCodes.getOrPut(k.gtin ?: continue) { LinkedHashSet() } += k.code ?: continue
        }
        val split = gtinCodes.filterValues { it.size > 1 }.keys
        val strangers = LinkedHashSet<String>()
        @Suppress("NAME_SHADOWING")
        val keys = phones.associate { p ->
            val k = keys[p.number]
            p.number to if (k?.gtin != null && k.gtin in split) k.copy(gtin = null).also { strangers += p.number } else k
        }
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
        // 같은 모델 코드 박스들의 자기 라벨 이름이 서로 다르면 그 코드는 막아요. 같은 상품 바코드라서 버린 라벨([clash])도 여기서는 세요
        // (완성본 검토 N2: 버린 라벨은 [seen]에 없어서, 안 세면 서로 다르게 읽힌 그 코드에 씨앗·배운 이름이나 다른 박스의 이름이 붙어요)
        val codeNames = LinkedHashMap<String, MutableSet<String>>()
        for (p in phones) {
            val l = own[p.number] ?: continue
            val c = keys[p.number]?.code ?: continue
            codeNames.getOrPut(c) { LinkedHashSet() } += codeName(c, l.name).plain
        }
        blocked += codeNames.filterValues { it.size > 1 }.keys
        val byKey = LinkedHashMap<String, KeyName>()
        for ((key, s) in seen) {
            if (key in blocked) continue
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
        // 씨앗과 네모 코드 앞 3자의 앱 안 표가 서로 다른 모델이면 둘 다 안 써요
        val seedClash = LinkedHashSet<String>()
        val matrixClash = LinkedHashSet<String>()
        for (p in phones) {
            val k = keys[p.number] ?: continue
            val code = k.code ?: continue
            val matrix = k.matrix ?: continue
            val seed = LabelTables.seedName(code) ?: continue
            val model = LabelTables.matrixModel(matrix) ?: continue
            if (plainModel(seed.model) != plainModel(model)) {
                seedClash += code
                matrixClash += matrix
            }
        }
        val seeded = LinkedHashMap<String, KeyName>()
        for (p in phones) {
            val code = keys[p.number]?.code ?: continue
            // byKey에 있으면 이번 목록의 라벨이나 배운 이름표가 말한 코드, blocked면 이번 목록에서 다툰 코드예요
            if (code in seeded || code in byKey || code in blocked || code in seedClash) continue
            val sku = LabelTables.codeSku(code) ?: continue
            seeded[code] = KeyName(LabelTables.skuName(sku) ?: continue, sku, emptyList())
        }
        for (p in phones) {
            if (p.number in used) continue
            val k = keys[p.number] ?: continue
            val code = k.code ?: continue
            val gtin = k.gtin ?: continue
            val skus = seen[gtin]?.labelKeys.orEmpty()
            // 그 상품 바코드의 이름들: 이번 목록의 라벨이나 배운 이름표([byKey]), 사장님 이름표. 라벨 열쇠가 없는 이름은 이름으로 맞춰 봐요(최종 검토 C2)
            val copied = listOfNotNull(byKey[gtin]?.name, book?.nameOfKey(gtin))
            // 짧은 모델 코드의 SKU: 이번 목록의 그 코드 박스 라벨, 없으면 씨앗
            val codeSkus = when {
                !LabelTables.shortCode(code) -> emptyList()
                seen[code] != null -> seen.getValue(code).labelKeys.filterNotNull()
                else -> listOfNotNull(seeded[code]?.labelKey)
            }
            // 이 박스 자기 모델 코드의 이름들(완성본): 이번 목록의 그 코드 박스 라벨이나 배운 이름표([byKey]), 사장님 이름표
            val mine = listOfNotNull(byKey[code]?.name, book?.nameOfKey(code))
            val clash = skus.any { it != null && LabelTables.codeAgrees(code, it) == false } ||
                copied.any { LabelTables.codeNameAgrees(code, it) == false } ||
                (codeSkus.isNotEmpty() && skus.any { it != null && it !in codeSkus }) ||
                copied.any { c -> codeSkus.any { LabelTables.skuNameAgrees(it, c) == false } } ||
                copied.any { c -> mine.any { LabelTables.namesClash(it, c) } }
            if (clash) {
                doubted += p.number
                strangers += p.number
            }
        }
        // 네모 코드 앞 3자 → 이번 목록에서 그 박스 자기 것으로 아는 모델들(빈칸 뺀 모양 → 처음 이름)
        val matrixSeen = LinkedHashMap<String, LinkedHashMap<String, String>>()
        for (p in phones) {
            val k = keys[p.number] ?: continue
            val matrix = k.matrix ?: continue
            val model = used[p.number]?.name?.model
                ?: k.code?.let { c -> LabelTables.codeName(c)?.model ?: seeded[c]?.name?.model }
                ?: continue
            matrixSeen.getOrPut(matrix) { LinkedHashMap() }.getOrPut(plainModel(model)) { model }
        }
        val byMatrix = LinkedHashMap<String, String>()
        for (p in phones) {
            val matrix = keys[p.number]?.matrix ?: continue
            if (matrix in byMatrix || matrix in matrixClash) continue
            val table = LabelTables.matrixModel(matrix)
            val here = matrixSeen[matrix]
            val model = when {
                here == null -> table
                here.size > 1 -> null
                table != null && plainModel(table) != here.keys.single() -> null
                else -> here.values.single()
            }
            if (model != null) byMatrix[matrix] = model
        }
        return LabelSet(used, byKey, doubted, blocked, seeded, byMatrix, strangers)
    }

    /**
     * 폰마다 라벨 이름(번호 → 이름, 없으면 null): ① [LabelSet.own], ③ 상품 바코드([LabelSet.byKey]. 의심 박스에는 안 붙여요), ⑤ 모델 코드([LabelSet.byKey]),
     * 완성본: 그다음 씨앗([LabelSet.seeded]), 네모 코드 앞 3자의 모델([LabelSet.byMatrix]).
     * ⑤와 이 둘은 그 박스 자기 바코드의 것이라 의심 박스에도 붙여요(완성본부터 ⑤도). 열쇠는 믿을 열쇠([LabelSet.trusted])로 봐요.
     * 이름표(사장님이 붙인 것, ②④)와 이통사 코드의 앱 표 이름(⑥)은 [line]에서 봐요.
     */
    fun resolve(phones: List<Phone>, set: LabelSet, keys: Map<String, Keys?>): Map<String, LabelName?> {
        val out = LinkedHashMap<String, LabelName?>()
        for (p in phones) {
            val l = set.own[p.number]
            val k = set.trusted(p.number, keys[p.number])
            out[p.number] = if (l != null) {
                LabelName(l.name, l.key, OWN, l.key)
            } else {
                (if (p.number in set.doubted) null else via(k?.gtin, set, GTIN))
                    ?: via(k?.code, set, CODE)
                    ?: k?.code?.let { c -> set.seeded[c]?.let { LabelName(it.name, c, SEED, it.labelKey) } }
                    ?: k?.matrix?.let { m -> set.byMatrix[m]?.let { LabelName(ModelName(it), null, MATRIX, null) } }
            }
        }
        return out
    }

    /**
     * 폰마다 모델 줄과 출처(번호 → [line], 완성본: 찍는 화면·목록·사진에서 읽기가 같이 써요): [resolve]의 이름을 믿을 열쇠([LabelSet.trusted])로 줄로 만들어요.
     * 상품 바코드가 옆 박스 것으로 드러난 박스에는 사장님 이름표의 그 상품 바코드 이름(②)도 안 붙어요.
     */
    fun lines(phones: List<Phone>, set: LabelSet, keys: Map<String, Keys?>, book: ModelBook, style: LineStyle): Map<String, Pair<ModelLine, String?>> {
        val names = resolve(phones, set, keys)
        return phones.associate { it.number to line(names[it.number], set.trusted(it.number, keys[it.number]), book, style) }
    }

    private fun via(key: String?, set: LabelSet, from: String): LabelName? {
        val n = set.byKey[key ?: return null] ?: return null
        return LabelName(n.name, key, from, n.labelKey)
    }

    /**
     * [완료] 때 배운 이름표에 적을 것: [LabelSet.own]의 상품 바코드·모델 코드 → 그 이름(사장님이 라벨 열쇠 이름을 고쳤으면 [book]의 고친 이름,
     * 모델 코드는 색이 하나로 정해질 때만 색까지). 두 박스 넘게 같으면 put, 한 박스면 single, 이름이 다르면(이번 목록에서 다툰 열쇠도) drop.
     * 완성본: 색까지 하나로 정하는 모델 코드([LabelTables.codeColourSure]: 짧은 모델 코드, 색이 하나인 이통사 코드)는 그 박스의 라벨이 또렷하게 정해졌으면
     * ([strong], [LabelTracker.strong]) 한 박스여도 put이에요: 모델 코드는 그 박스 자기 번호 바코드라서 옆 박스 것일 수 없어요. 상품 바코드는 그대로 두 박스가 있어야 해요.
     * 옆 박스 것으로 드러난 상품 바코드([LabelSet.strangers])는 적지도 지우지도 않아요(믿을 열쇠 [LabelSet.trusted]로 봐요).
     */
    fun lessons(phones: List<Phone>, set: LabelSet, keys: Map<String, Keys?>, book: ModelBook? = null, strong: (Phone) -> Boolean = { false }): Lessons {
        val seen = LinkedHashMap<String, Seen>()
        val clear = LinkedHashSet<String>()
        for (p in phones) {
            val l = set.own[p.number] ?: continue
            val k = set.trusted(p.number, keys[p.number]) ?: continue
            val name = l.key?.let { book?.nameOfKey(it) } ?: l.name
            k.gtin?.let { seen.getOrPut(it) { Seen() }.add(name, null, p.number) }
            k.code?.let { c ->
                seen.getOrPut(c) { Seen() }.add(codeName(c, name), null, p.number)
                if (LabelTables.codeColourSure(c) && strong(p)) clear += c
            }
        }
        val put = LinkedHashMap<String, ModelName>()
        val single = LinkedHashMap<String, ModelName>()
        val drop = LinkedHashSet(set.blocked)
        for ((key, s) in seen) {
            when {
                // 이번 목록에서 다툰 열쇠([LabelSet.blocked])는 쓰인 라벨이 하나여도 적지 않아요(완성본 검토 N2)
                key in drop || s.names.size > 1 -> drop += key
                s.sources.size > 1 || key in clear -> put[key] = s.names.values.first()
                else -> single[key] = s.names.values.first()
            }
        }
        return Lessons(put, drop, single)
    }

    /**
     * 폰 한 대의 모델 줄과 어디서 왔는지(`라벨 글씨`·`같은 모델 박스`·`이름표`·`모델 코드`·`네모 코드`, 이름이 없으면 null: 0.0.13 안내).
     * 순서는 ①~⑤ 뒤에 ⑥ 모델 코드(앱 표로 코드에서 바로 낸 이름: 이통사 코드는 색이 하나이고 용량을 알 때만, 짧은 모델 코드는 씨앗), ⑦ 네모 코드(모델만)예요.
     * ⑦의 줄은 이름이 있는 줄이지만 다 나온 것이 아니에요([complete]).
     * 완성본 검토 S2: ④⑤로 붙인 이름이 색 없는 이름이고 그 모델 코드가 색 하나를 정하지 못하면(S25 네이비·아이스블루처럼 색 둘이 같은 코드, 앱 표에 없는 모델)
     * 색이 빠진 줄이에요([ModelLine.colourMissing]): 이름은 보여 주되 다 나온 것이 아니에요. 사장님이 상품 바코드·라벨 열쇠에 붙인 이름은 색 칸이 비어도 사장님이 정한 이름이에요.
     */
    fun line(label: LabelName?, keys: Keys?, book: ModelBook, style: LineStyle): Pair<ModelLine, String?> {
        // [byCode] = 그 이름을 붙인 모델 코드(④⑤일 때만)
        fun named(n: ModelName, source: String, byCode: String? = null) =
            ModelLine(n.text, ModelState.NAMED, colourMissing = byCode != null && n.colour.isBlank() && !LabelTables.codeColourSure(byCode)) to source
        fun fixed(l: LabelName) = l.labelKey?.let { book.nameOfKey(it) }
        if (label?.from == OWN) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_LABEL)
        keys?.gtin?.let { book.nameOfKey(it) }?.let { return named(it, FROM_BOOK) }
        if (label?.from == GTIN) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_SAME)
        keys?.code?.let { c -> book.nameOfKey(c)?.let { return named(it, FROM_BOOK, c) } }
        if (label?.from == CODE) return fixed(label)?.let { named(it, FROM_BOOK) } ?: named(label.name, FROM_SAME, label.key)
        if (label?.from == SEED) return named(label.name, FROM_CODE)
        keys?.code?.let { LabelTables.codeName(it) }?.let { return named(it, FROM_CODE) }
        if (label?.from == MATRIX) return named(label.name, FROM_MATRIX)
        return book.line(keys, style) to null
    }
}
