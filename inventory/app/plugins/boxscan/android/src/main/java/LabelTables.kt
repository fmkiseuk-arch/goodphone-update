package kr.goodphone.boxscan

/** 갤럭시 모델 하나: 이름, 색 코드(라벨 `SM-A175NZAA…`의 `ZA`) → 색 이름, 메모리 글자(`A`) → 용량. */
data class GalaxyModel(val name: String, val colours: Map<String, String>, val storage: Map<Char, String>)

/**
 * 앱 안 표(0.0.14). 라벨 글씨의 모델 번호를 이름으로 바꾸고, 읽은 색이 맞는지 맞춰 보는 데 써요.
 * 갤럭시는 삼성 공식 판매 페이지 제목(모델·색·용량·SKU)으로 모았어요(2026-12). 아이폰 색은 라벨에 찍히는 영어 그대로예요.
 * 표에 없는 모델은 라벨 글씨 그대로 보여 주고, 두 번 같게 읽혀야 이름으로 정해요(스펙 0.0.14 '틀린 이름을 막는 표 모으기').
 */
object LabelTables {
    /** 모델 4자 + 지역 1자 | 이름 | 색 코드 색 이름, … | 메모리 글자 용량, … (색·메모리를 모르는 모델은 빈칸) */
    private val GALAXY_ROWS = listOf(
        "A155N|갤럭시 A15|LB 라이트 블루, ZY 옐로우, ZK 블루 블랙|E 128GB",
        "A165N|갤럭시 A16|LG 라이트 그린, ZA 그레이, ZK 블랙|E 128GB",
        "A175N|갤럭시 A17|LB 라이트 블루, ZA 그레이, ZK 블랙|A 128GB",
        "A185N|갤럭시 A18|ZK 블랙, LB 라이트 블루, ZS 실버|A 128GB",
        "A256N|갤럭시 A25 5G|ZK 블루 블랙, LB 라이트 블루, ZY 옐로우|A 128GB",
        "A356N|갤럭시 A35 5G|ZK 어썸 네이비, LB 어썸 아이스블루, LV 어썸 라일락|W 128GB",
        "A366N|갤럭시 A36 5G|LV 어썸 라벤더, ZA 어썸 화이트, ZK 어썸 블랙|A 128GB",
        "A376N|갤럭시 A37 5G|LV 어썸 라벤더, ZW 어썸 화이트, ZA 어썸 차콜|A 128GB",
        "A156L|갤럭시 버디3|LB 라이트 블루, ZK 블루 블랙, ZY 옐로우|A 128GB",
        "A166L|갤럭시 버디4|ZA 라이트 그레이, ZD 골드, ZK 블루 블랙|E 128GB",
        "A176L|갤럭시 버디5|ZK 블랙, ZA 그레이, ZB 블루|E 128GB",
        "A556S|갤럭시 퀀텀5|LB 어썸 아이스블루, LV 어썸 라일락, ZK 어썸 네이비|B 128GB",
        "A566S|갤럭시 퀀텀6|ZA 어썸 라이트그레이, ZK 어썸 그라파이트|B 128GB",
        "M156S|갤럭시 와이드7|DB 다크 블루, LB 라이트 블루, ZA 그레이|A 128GB",
        "M166S|갤럭시 와이드8|LG 라이트 그린, ZK 블랙, LI 라이트 핑크|A 128GB",
        "M176S|갤럭시 와이드9|ZK 블랙, ZS 실버|A 128GB",
        "M366K|갤럭시 점프4|LG 라이트 그린, ZK 블랙|C 128GB",
        "A276K|갤럭시 점프5||", // 색 코드·메모리 글자를 아직 확인하지 못했어요(이름만)
        "S921N|갤럭시 S24|ZA 마블 그레이, ZK 오닉스 블랙, ZV 코발트 바이올렛, ZY 앰버 옐로우, LG 제이드 그린, LB 사파이어 블루, ZO 샌드스톤 오렌지|E 256GB, F 512GB",
        "S926N|갤럭시 S24+|ZA 마블 그레이, ZK 오닉스 블랙, ZV 코발트 바이올렛, ZY 앰버 옐로우, LG 제이드 그린, LB 사파이어 블루, ZO 샌드스톤 오렌지|A 256GB, E 512GB",
        "S928N|갤럭시 S24 울트라|ZK 티타늄 블랙, ZT 티타늄 그레이, ZV 티타늄 바이올렛, ZY 티타늄 옐로우, LG 티타늄 그린, LB 티타늄 블루, ZO 티타늄 오렌지|E 256GB, F 512GB, N 1TB",
        "S721N|갤럭시 S24 FE|LB 블루, ZA 그레이, ZK 그라파이트, ZY 옐로우|W 256GB",
        "S931N|갤럭시 S25|DB 네이비, LB 아이스블루, LG 민트, ZS 실버 쉐도우, ZK 블루블랙, ZR 코랄레드, ZD 핑크골드|E 256GB, F 512GB",
        "S936N|갤럭시 S25+|DB 네이비, LB 아이스블루, LG 민트, ZS 실버 쉐도우, ZK 블루블랙, ZR 코랄레드, ZD 핑크골드|A 256GB, E 512GB",
        "S937N|갤럭시 S25 엣지|LB 티타늄 아이스블루, ZK 티타늄 제트블랙, ZS 티타늄 실버|B 256GB, W 512GB",
        "S938N|갤럭시 S25 울트라|ZB 티타늄 실버블루, ZT 티타늄 그레이, ZS 티타늄 화이트실버, ZK 티타늄 블랙, AK 티타늄 제트블랙, ZG 티타늄 제이드그린, ZD 티타늄 핑크골드|A 256GB, E 512GB, F 1TB",
        "S731N|갤럭시 S25 FE|DB 네이비, LB 아이스블루, ZK 제트블랙, ZW 화이트|W 256GB",
        "S942N|갤럭시 S26|ZV 코발트 바이올렛, LB 스카이 블루, ZK 블랙, ZW 화이트, ZD 핑크 골드, ZS 실버 쉐도우|E 256GB, F 512GB, W 256GB", // W: 새 묶음 라벨(SM-S942NZVWKOC, 0.1.0)
        "S947N|갤럭시 S26+|ZV 코발트 바이올렛, LB 스카이 블루, ZK 블랙, ZW 화이트, ZD 핑크 골드, ZS 실버 쉐도우|A 256GB, E 512GB",
        "S948N|갤럭시 S26 울트라|ZV 코발트 바이올렛, LB 스카이 블루, ZK 블랙, ZW 화이트, ZD 핑크 골드, ZS 실버 쉐도우|B 256GB, W 512GB, R 1TB, A 256GB", // A: 자급제 라벨(SM-S948NZKAKOD, 0.1.0)
        "S741N|갤럭시 S26 FE|LG 피스타치오, ZK 그라파이트, ZV 블루베리|W 256GB",
        "F741N|갤럭시 Z 플립6|LB 블루, ZY 옐로우, LG 민트, ZS 실버 쉐도우, AK 크래프티드 블랙, ZW 화이트, ZO 피치|A 256GB, E 512GB",
        "F766N|갤럭시 Z 플립7|DB 블루 쉐도우, ZK 제트블랙, ZR 코랄레드, LG 민트|A 256GB, E 512GB",
        "F761N|갤럭시 Z 플립7 FE|ZK 블랙, ZW 화이트|V 256GB",
        "F776N|갤럭시 Z 플립8|LI 핑크, ZK 그라파이트, ZW 크림, LG 민트|A 256GB, E 512GB",
        "F956N|갤럭시 Z 폴드6|ZS 실버 쉐도우, LI 핑크, DB 네이비, AK 크래프티드 블랙, ZW 화이트|A 256GB, E 512GB, F 1TB",
        "F966N|갤럭시 Z 폴드7|DB 블루 쉐도우, ZS 실버 쉐도우, ZK 제트블랙, LG 민트|P 256GB, I 512GB, V 1TB",
        "F971N|갤럭시 Z 폴드8|LV 라벤더, ZK 그라파이트, ZW 크림, ZG 피스타치오|P 256GB, I 512GB, V 1TB",
        "F976N|갤럭시 Z 폴드8 울트라|ZV 바이올렛 쉐도우, ZK 그라파이트, ZW 크림, DG 그린 쉐도우|P 256GB, I 512GB, V 1TB",
        // 워치9 LTE(0.1.0): 삼성 판매 페이지(SM-L355NZSAKOO)·사장님 라벨(SM-L345NZEAKOD / ZE 크림 / 32GB)에서 확인한 색만
        "L345N|갤럭시 워치9 40mm LTE|ZE 크림, ZK 그라파이트|A 32GB", // ZK: 0.1.0 시험4 매장 라벨(SM-L345NZKAKOC / ZK 그라파이트)
        "L355N|갤럭시 워치9 44mm LTE|ZS 실버|A 32GB",
    )

    private val GALAXY: Map<String, GalaxyModel> = GALAXY_ROWS.associate { row ->
        val (model, name, colours, storage) = row.split('|')
        model to GalaxyModel(
            name,
            colours.split(',').map { it.trim() }.filter { it.isNotEmpty() }.associate { it.substring(0, 2) to it.substring(3) },
            storage.split(',').map { it.trim() }.filter { it.isNotEmpty() }.associate { it[0] to it.substring(2) },
        )
    }

    /** 라벨 표기 모델(대문자, 빈칸 하나) → 그 모델의 색(라벨 표기 대문자). 18 Pro는 사장님 라벨에서 본 세 색만 넣었어요(버건디는 0.1.0 시험4 매장 라벨). */
    private val IPHONE: Map<String, Set<String>> = listOf(
        "13, 13 MINI|MIDNIGHT, STARLIGHT, BLUE, PINK, GREEN, (PRODUCT)RED",
        "13 PRO, 13 PRO MAX|GRAPHITE, GOLD, SILVER, SIERRA BLUE, ALPINE GREEN",
        "14, 14 PLUS|MIDNIGHT, STARLIGHT, BLUE, PURPLE, YELLOW, (PRODUCT)RED",
        "14 PRO, 14 PRO MAX|SPACE BLACK, SILVER, GOLD, DEEP PURPLE",
        "15, 15 PLUS|BLACK, BLUE, GREEN, YELLOW, PINK",
        "15 PRO, 15 PRO MAX|BLACK TITANIUM, WHITE TITANIUM, BLUE TITANIUM, NATURAL TITANIUM",
        "16, 16 PLUS|BLACK, WHITE, PINK, TEAL, ULTRAMARINE",
        "16 PRO, 16 PRO MAX|BLACK TITANIUM, WHITE TITANIUM, NATURAL TITANIUM, DESERT TITANIUM",
        "16E|BLACK, WHITE",
        "17|BLACK, WHITE, MIST BLUE, SAGE, LAVENDER",
        "AIR|SPACE BLACK, CLOUD WHITE, LIGHT GOLD, SKY BLUE",
        "17 PRO, 17 PRO MAX|SILVER, COSMIC ORANGE, DEEP BLUE",
        "18 PRO|BLACK, SILVER, BURGUNDY",
    ).flatMap { row ->
        val (models, colours) = row.split('|')
        val set = colours.split(',').map { it.trim() }.toSet()
        models.split(',').map { it.trim() to set }
    }.toMap()

    /** 애플 한국 이름: 색 이름 전체를 먼저, 없으면 낱말마다. */
    private val APPLE_PHRASES = mapOf(
        "SIERRA BLUE" to "시에라 블루", "ALPINE GREEN" to "알파인 그린", "SPACE BLACK" to "스페이스 블랙", "DEEP PURPLE" to "딥 퍼플",
        "MIST BLUE" to "미스트 블루", "CLOUD WHITE" to "클라우드 화이트", "LIGHT GOLD" to "라이트 골드", "SKY BLUE" to "스카이 블루",
        "COSMIC ORANGE" to "코스믹 오렌지", "DEEP BLUE" to "딥 블루",
    )
    private val APPLE_WORDS = mapOf(
        "BLACK" to "블랙", "WHITE" to "화이트", "SILVER" to "실버", "GOLD" to "골드", "BLUE" to "블루", "PINK" to "핑크", "GREEN" to "그린",
        "YELLOW" to "옐로", "PURPLE" to "퍼플", "RED" to "레드", "ORANGE" to "오렌지", "MIDNIGHT" to "미드나이트", "STARLIGHT" to "스타라이트",
        "GRAPHITE" to "그래파이트", "TITANIUM" to "티타늄", "NATURAL" to "내추럴", "DESERT" to "데저트", "TEAL" to "틸", "ULTRAMARINE" to "울트라마린",
        "SAGE" to "세이지", "LAVENDER" to "라벤더", "SPACE" to "스페이스", "DEEP" to "딥", "LIGHT" to "라이트", "CLOUD" to "클라우드", "SKY" to "스카이",
        "COSMIC" to "코스믹", "BURGUNDY" to "버건디", "MIST" to "미스트", "SIERRA" to "시에라", "ALPINE" to "알파인", "GRAY" to "그레이", "GREY" to "그레이",
    )

    /** 갤럭시 모델(모델 4자 + 지역 1자, 예 `A175N`). 표에 없으면 null. */
    fun galaxy(model5: String): GalaxyModel? = GALAXY[model5.uppercase()]

    /**
     * 갤럭시 표의 모든 색 이름(빈칸을 뺀 것, 0.0.15). 라벨에서 읽은 한글 색이 표의 다른 색 이름인지,
     * 표의 색 이름으로 시작하는 더 긴 색 이름이 있는지(`블루` → `블루블랙`·`블루쉐도우`) 볼 때 써요([LabelParse]의 색 맞춰 보기).
     */
    internal val galaxyColours: Set<String> =
        GALAXY.values.flatMap { it.colours.values }.map { name -> name.filterNot { it.isWhitespace() } }.toSet()

    /**
     * 아이폰 라벨에서 읽은 색(대문자)을 표의 색으로 맞춰요(0.1.0 시험4: `Burgundy`가 한 번 `Burqundy`로 읽혀서 다른 값의 표가 됐고 2 대 1이라 안 정해졌어요).
     * 표에 있는 모델이고 표의 색 가운데 글자 하나만 다른(바뀜·빠짐·더해짐) 색이 하나뿐이면 그 색, 아니면 읽은 그대로(표에 없는 새 색도 그대로 표가 돼요).
     */
    fun iphoneColour(model: String, colour: String): String {
        val known = iphoneColours(model) ?: return colour
        if (colour in known) return colour
        return known.filter { oneEdit(it, colour) }.singleOrNull() ?: colour
    }

    /** [a]와 [b]가 글자 하나만 다른지(바뀜·빠짐·더해짐 하나). 같으면 아니에요. */
    private fun oneEdit(a: String, b: String): Boolean {
        if (a == b || kotlin.math.abs(a.length - b.length) > 1) return false
        var i = 0
        while (i < a.length && i < b.length && a[i] == b[i]) i++
        return when {
            a.length == b.length -> a.substring(i + 1) == b.substring(i + 1)
            a.length > b.length -> a.substring(i + 1) == b.substring(i)
            else -> a.substring(i) == b.substring(i + 1)
        }
    }

    /** 아이폰 모델(라벨 표기를 대문자·빈칸 하나로, 예 `18 PRO`)의 색들. 표에 없으면 null. */
    fun iphoneColours(model: String): Set<String>? = IPHONE[model.uppercase().trim().replace(Regex("\\s+"), " ")]

    /** 아이폰 색(라벨의 영어)을 한국 이름으로. 모르는 낱말은 라벨 그대로 둬요. */
    fun appleColourKo(colour: String): String {
        val words = colour.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        APPLE_PHRASES[words.joinToString(" ").uppercase()]?.let { return it }
        return words.joinToString(" ") { APPLE_PHRASES[it.uppercase()] ?: APPLE_WORDS[it.uppercase()] ?: it }
    }

    private val CODE = Regex("^SM([A-Z][0-9]{3})([A-Z0-9])([A-Z0-9])$")

    /**
     * 모델 코드에만 쓰는 메모리 글자(사장님 박스에서 봄, 2026-12): 이통사 폴드는 라벨의 메모리 글자가 P(256GB)·I(512GB)인데
     * 번호 바코드의 모델 코드는 A·E예요(`SM-F971NZKPKOC` ↔ `SMF971AK`). 1TB의 코드 글자는 몰라서 넣지 않아요.
     */
    private val CODE_ONLY_STORAGE: Map<String, Map<Char, String>> =
        listOf("F966", "F971", "F976").associateWith { mapOf('A' to "256GB", 'E' to "512GB") }

    /**
     * 모델 코드의 메모리 글자 → 용량(모델 4자별, 0.1.0). 모델 4자가 같은 표 줄들의 라벨 메모리 글자를 모두 모으고 [CODE_ONLY_STORAGE]를 더해요.
     * 같은 글자가 줄마다 다른 용량이면 그 글자는 빼요(모르는 글자).
     */
    private val CODE_STORAGE: Map<String, Map<Char, String>> = run {
        val letters = HashMap<String, HashMap<Char, MutableSet<String>>>()
        fun add(model4: String, storage: Map<Char, String>) {
            val m = letters.getOrPut(model4) { HashMap() }
            for ((letter, cap) in storage) m.getOrPut(letter) { mutableSetOf() }.add(cap)
        }
        for ((model5, g) in GALAXY) add(model5.take(4), g.storage)
        for ((model4, storage) in CODE_ONLY_STORAGE) add(model4, storage)
        letters.mapValues { (_, m) -> m.filterValues { it.size == 1 }.mapValues { it.value.first() } }
    }

    /**
     * 모델 코드(`SM` + 모델 4자 + 메모리 글자 + 색 코드 둘째 글자, 예 `SMF971AK`)의 용량(0.1.0).
     * 코드 모양이 아니거나 그 모델 4자의 메모리 글자를 모르면 null.
     */
    fun codeCapacity(code: String): String? {
        val m = CODE.matchEntire(code.uppercase()) ?: return null
        val (model4, storage, _) = m.destructured
        return CODE_STORAGE[model4]?.get(storage[0])
    }

    /** 모델 코드의 표 줄들(모델 4자가 같고 코드의 용량이 메모리에 있는 줄)과 색 코드 둘째 글자. 코드 모양이 아니거나 용량을 모르면 null. */
    private fun codeRows(code: String): Pair<List<GalaxyModel>, Char>? {
        val cap = codeCapacity(code) ?: return null
        val (model4, _, second) = CODE.matchEntire(code.uppercase())!!.destructured
        return GALAXY.filterKeys { it.startsWith(model4) }.values.filter { cap in it.storage.values } to second[0]
    }

    /** 모델 코드가 정하는 색 이름: [codeRows]의 색 가운데 둘째 글자가 같은 색 이름이 딱 하나일 때만. */
    private fun codeColour(code: String): String? {
        val (rows, second) = codeRows(code) ?: return null
        return rows.flatMap { g -> g.colours.filterKeys { it[1] == second }.values }.toSet().singleOrNull()
    }

    /**
     * 0.0.13 모델 코드 열쇠(`SM` + 모델 4자 + 메모리 글자 + 색 코드 둘째 글자, 예 `SMA175AA`)가 색 하나를 정하는지.
     * 코드의 메모리 글자를 용량으로 바꿔서([codeCapacity], 0.1.0: 이통사 폴드 코드 A·E는 라벨의 P·I예요), 그 모델 4자의 표 모델(지역 글자는 상관없이)
     * 가운데 그 용량이 있는 것의 색 코드에서 둘째 글자가 같은 색이 딱 하나일 때만 true.
     * 표에 없는 모델·모르는 메모리 글자는 false(색이 둘일 수도 있어서 색을 옮기지 않아요).
     * 짧은 모델 코드([shortCode], 완성본)는 늘 true: 한 코드가 모델·색·용량 하나예요.
     */
    fun codeColourSure(code: String): Boolean = shortCode(code) || codeColour(code) != null

    /**
     * 모델 코드만으로 낸 이름(0.1.0, 이름 찾는 순서 ⑥ "모델 코드"): [codeColourSure]이고 그 줄들의 모델 이름이 하나뿐이면
     * 그 이름 + 그 색 + 코드의 용량. 아니면 null(색이 둘일 수 있는 코드·모르는 메모리 글자·표에 없는 모델에 색이나 용량을 지어내지 않아요).
     */
    fun codeName(code: String): ModelName? {
        val colour = codeColour(code) ?: return null
        val (rows, _) = codeRows(code) ?: return null
        val name = rows.map { it.name }.toSet().singleOrNull() ?: return null
        return ModelName(name, colour, codeCapacity(code) ?: return null)
    }

    private fun plain(s: String) = s.filterNot { it.isWhitespace() }.uppercase()

    /**
     * 읽은 한글 색 하나가 두 색 모두와 맞을 수 있는지([LabelParse.colourMatches]처럼: 빈칸 빼고 같거나, 끝이 잘려 읽혀도 앞에서 70% 넘게 같으면 맞아요).
     * 두 색의 같은 앞부분이 두 색 모두의 70%를 넘으면 그만큼만 읽힌 색은 둘 다와 맞아요.
     */
    private fun coloursConfusable(a: String, b: String): Boolean {
        val x = plain(a)
        val y = plain(b)
        if (x == y) return true
        val common = x.zip(y).takeWhile { (p, q) -> p == q }.size
        return common >= maxOf(ceil(x.length * 0.7), ceil(y.length * 0.7))
    }

    private fun ceil(v: Double): Int = kotlin.math.ceil(v).toInt()

    /**
     * 숫자(글자) 하나만 잘못 읽으면 다른 표 모델이 되는 SKU들(`모델 5자|색 코드|메모리 글자`, 최종 검토 C1).
     * 모델 5자가 한 글자만 다른 표 모델에 같은 색 코드(한글 색도 맞을 수 있는)와 같은 메모리 글자(같은 용량)가 있으면 색·용량 줄로도 가를 수 없어요.
     */
    private val LOOKALIKES: Set<String> = buildSet {
        for ((m, g) in GALAXY) for ((m2, g2) in GALAXY) {
            if (m == m2 || m.length != m2.length || m.indices.count { m[it] != m2[it] } != 1) continue
            for ((code, ko) in g.colours) {
                val other = g2.colours[code] ?: continue
                if (!coloursConfusable(ko, other)) continue
                for ((letter, cap) in g.storage) if (g2.storage[letter] == cap) add("$m|$code|$letter")
            }
        }
    }

    /**
     * 라벨 SKU(모델 5자 [model5], 색 코드 [colour], 메모리 글자 [storage])가 숫자 하나 차이인 표 모델과 색·용량까지 같은지(최종 검토 C1).
     * 그런 읽기는 모델 코드가 맞다고 할 때만 아는 색이에요(모델 코드가 없는 자급제 박스는 두 번 같게 읽혀야 정해요).
     */
    fun lookalike(model5: String, colour: String, storage: Char): Boolean =
        "${model5.uppercase()}|${colour.uppercase()}|${storage.uppercaseChar()}" in LOOKALIKES

    private val RAW_MODEL = Regex("^SM-?([A-Z][0-9]{3})[A-Z]?$")

    /**
     * 모델 코드([code], 번호 바코드라 확실해요)와 이름([name], 라벨 열쇠가 없는 배운 이름표의 상품 바코드 이름)이 맞는지(설계 점검 2.12, 최종 검토 C2).
     * - 이름의 모델이 앱 표의 모델 이름이면: 그 모델 4자, 코드의 메모리 글자의 용량([codeCapacity])을 알고 이름의 용량이 그 모델의 표 용량 글이면 그 용량,
     *   이름의 색이 그 모델의 색이면 그 색 코드의 둘째 글자. 사장님이 손으로 적은 용량(`256`·`256G`)·색은 견주지 않아요(완성본 검토 N1: 견주면 맞는 상품 바코드를 옆 박스 것으로 봐요).
     * - 앱 표에 없는 갤럭시(라벨 글씨 그대로 `SM-A186N`)면 모델 4자만.
     * - 아이폰 이름이면 늘 false(갤럭시 모델 코드예요).
     * 코드 모양이 아니거나 이름이 그 어느 것도 아니면(사장님이 고쳐 적은 이름) null: 견주지 않아요.
     */
    fun codeNameAgrees(code: String, name: ModelName): Boolean? {
        val c = CODE.matchEntire(code.uppercase()) ?: return null
        val (model4, _, second) = c.destructured
        val model = plain(name.model)
        if (model.startsWith("아이폰") || model.startsWith("IPHONE")) return false
        val row = GALAXY.entries.firstOrNull { plain(it.value.name) == model }
        if (row == null) {
            val raw = RAW_MODEL.matchEntire(model) ?: return null
            return raw.groupValues[1] == model4
        }
        if (!row.key.startsWith(model4)) return false
        val g = row.value
        val cap = codeCapacity(code)
        if (cap != null && tableCapacity(g, name.capacity) && plain(cap) != plain(name.capacity)) return false
        val codes = g.colours.filterValues { plain(it) == plain(name.colour) }.keys
        if (codes.isNotEmpty() && codes.none { it[1] == second[0] }) return false
        return true
    }

    /** [capacity]가 그 모델의 표 용량 글인지(빈칸·대소문자는 상관없이). 사장님이 손으로 적은 용량(`256`·`256G`)과 빈칸은 아니에요: 그런 글은 견주지 않아요. */
    private fun tableCapacity(g: GalaxyModel, capacity: String): Boolean = g.storage.values.any { plain(it) == plain(capacity) }

    private val LABEL_KEY = Regex("^SM-([A-Z][0-9]{3})([A-Z])([A-Z])([A-Z])([A-Z])$")

    private val SHORT_CODE = Regex("^C[A-Z0-9]{3}M$")

    /**
     * 짧은 모델 코드(완성본 0.1.0-6): 자가유통용(`…KOD`) 박스의 번호 줄 바코드 앞 5자, `C` + 영어·숫자 3자 + `M`(예 `CTKSM`·`CT03M`, 옛 박스 `CSB7M`).
     * 가운데 3자는 삼성이 상품마다 차례로 매긴 번호라서 글자만으로는 모델을 알 수 없지만, 한 코드는 모델·색·용량 하나예요
     * (매장 시험 보고서 5개의 12개 코드 35대에서 어긋난 것이 없었어요. 색이 다르면 코드도 달라요).
     */
    fun shortCode(code: String): Boolean = SHORT_CODE.matches(code.uppercase())

    /**
     * 씨앗(완성본): 짧은 모델 코드 → 라벨 SKU. 매장 시험 보고서에서 그 코드 박스의 라벨 글씨가 정해진 것만 넣었어요
     * (여러 박스이거나 여러 번의 시험에서 같은 SKU. 한 번만 읽힌 코드와 라벨을 못 본 코드는 넣지 않았어요).
     * 가장 약한 증거예요: 이번 목록이나 배운 이름표에 그 코드의 라벨 이름이 있으면 그쪽을 써요([LabelNames.collect]).
     */
    private val CODE_SEEDS: Map<String, String> = listOf(
        "CT03M|SM-S731NDBW",
        "CT4ZM|SM-S948NZKA",
        "CTJYM|SM-F976NZKP",
        "CTKCM|SM-F976NZVP",
        "CTKSM|SM-F976NZWP",
        "CTLSM|SM-F776NZKA",
        "CTNQM|SM-F776NZWA",
        "CTPJM|SM-F971NZWP",
        "CTN6M|SM-L355NZSA",
    ).associate { it.substringBefore('|') to it.substringAfter('|') }

    /** 짧은 모델 코드의 씨앗 SKU(라벨 열쇠 모양 `SM-F976NZWP`). 없으면 null. */
    fun codeSku(code: String): String? = CODE_SEEDS[code.uppercase()]

    /** 라벨 열쇠(`SM-F976NZWP`)의 앱 표 이름: 모델·색 코드·메모리 글자가 다 표에 있을 때만(하나라도 없으면 null: 지어내지 않아요). */
    fun skuName(labelKey: String): ModelName? {
        val k = LABEL_KEY.matchEntire(labelKey.uppercase()) ?: return null
        val (model4, region, c1, c2, storage) = k.destructured
        val g = galaxy(model4 + region) ?: return null
        return ModelName(g.name, g.colours[c1 + c2] ?: return null, g.storage[storage[0]] ?: return null)
    }

    /** 짧은 모델 코드의 씨앗 이름(이름 찾는 순서 ⑥ "모델 코드"). 씨앗이 없으면 null. */
    fun seedName(code: String): ModelName? = codeSku(code)?.let { skuName(it) }

    /**
     * 갤럭시 네모 코드(데이터매트릭스) 번호의 앞 3자 → 모델 5자(완성본). 모델마다 달라요(보고서 5개·옛 라벨 사진: 한 앞 글자는 늘 한 모델).
     * 색·용량은 몰라요: 멀어서 네모 코드만 읽힌 박스에 모델만 알려 줘요(⑦).
     */
    private val MATRIX_SEEDS = mapOf(
        "AXD" to "S731N", "AXE" to "A175N", "AXP" to "S948N", "AXS" to "S947N",
        "AXU" to "S942N", "AYC" to "F776N", "AYE" to "F976N", "AYH" to "F971N",
    )

    /** 네모 코드 앞 3자의 모델 이름(앱 표). 모르는 앞 글자면 null. */
    fun matrixModel(prefix: String): String? = MATRIX_SEEDS[prefix.uppercase()]?.let { galaxy(it)?.name }

    /**
     * 라벨 열쇠([labelKey] = `SM-F976NZWP`)와 이름([name], 라벨 열쇠가 없는 배운 이름표의 상품 바코드 이름)이 맞는지(완성본: 씨앗이 있는 박스에 옆 박스의 상품 바코드가 붙었는지 볼 때).
     * [codeNameAgrees]와 같은 생각인데 라벨 열쇠라서 더 꼼꼼해요: 모델 5자, 그 메모리 글자의 용량(이름의 용량이 그 모델의 표 용량 글일 때만), 이름의 색이 그 모델의 색이면 색 코드까지.
     * 앱 표에 없는 모양으로 적힌 갤럭시(`SM-F976N`)는 모델 4자만, 아이폰 이름은 늘 false. 라벨 열쇠 모양이 아니거나 사장님이 고쳐 적은 이름이면 null(견주지 않아요).
     */
    fun skuNameAgrees(labelKey: String, name: ModelName): Boolean? {
        val k = LABEL_KEY.matchEntire(labelKey.uppercase()) ?: return null
        val (kModel, kRegion, c1, c2, kStorage) = k.destructured
        val model = plain(name.model)
        if (model.startsWith("아이폰") || model.startsWith("IPHONE")) return false
        val row = GALAXY.entries.firstOrNull { plain(it.value.name) == model }
        if (row == null) {
            val raw = RAW_MODEL.matchEntire(model) ?: return null
            return raw.groupValues[1] == kModel
        }
        if (row.key != kModel + kRegion) return false
        val g = row.value
        val cap = g.storage[kStorage[0]]
        if (cap != null && tableCapacity(g, name.capacity) && plain(cap) != plain(name.capacity)) return false
        val codes = g.colours.filterValues { plain(it) == plain(name.colour) }.keys
        if (codes.isNotEmpty() && (c1 + c2) !in codes) return false
        return true
    }

    /**
     * 두 이름이 앱 안 표로 보아 분명히 다른 상품인지(완성본: 한 박스의 모델 코드 이름과 그 박스에 붙은 상품 바코드의 이름을 견줘요.
     * 다르면 그 상품 바코드는 옆 박스 것이에요, [LabelNames.collect]).
     * - 둘 다 앱 표의 모델 이름: 다른 모델이면 true. 같은 모델이면 두 색이 모두 그 모델의 색인데 서로 다를 때, 두 용량이 모두 그 모델의 용량인데 서로 다를 때 true.
     * - 하나라도 앱 표에 없는 갤럭시(라벨 글씨 그대로 `SM-A186N`)면 모델 4자가 다를 때만 true.
     * - 그 밖에는(빈칸, 사장님이 고쳐 적은 이름, 아이폰 이름) false: 가를 수 없으면 견주지 않아요.
     */
    fun namesClash(a: ModelName, b: ModelName): Boolean {
        val modelA = plain(a.model)
        val modelB = plain(b.model)
        val rowA = GALAXY.entries.firstOrNull { plain(it.value.name) == modelA }
        val rowB = GALAXY.entries.firstOrNull { plain(it.value.name) == modelB }
        if (rowA != null && rowB != null) {
            if (rowA.key != rowB.key) return true
            // 두 값이 모두 이 모델의 것([known])일 때만 견줘요
            fun differ(x: String, y: String, known: Collection<String>): Boolean {
                val all = known.map { plain(it) }
                return plain(x) in all && plain(y) in all && plain(x) != plain(y)
            }
            return differ(a.colour, b.colour, rowA.value.colours.values) || differ(a.capacity, b.capacity, rowA.value.storage.values)
        }
        val fourA = rowA?.key?.take(4) ?: RAW_MODEL.matchEntire(modelA)?.groupValues?.get(1) ?: return false
        val fourB = rowB?.key?.take(4) ?: RAW_MODEL.matchEntire(modelB)?.groupValues?.get(1) ?: return false
        return fourA != fourB
    }

    /**
     * 모델 코드(`SMA175AA` = `SM` + 모델 4자 + 메모리 글자 + 색 코드 둘째 글자, 번호 바코드라 확실해요)와
     * 라벨 열쇠(`SM-A175NZAA` = `SM-` + 모델 4자 + 지역 + 색 코드 2자 + 메모리 글자)가 맞는지. 둘 중 하나가 그 모양이 아니면 null(맞춰 보지 않아요).
     * 모델 4자와 색 코드 둘째 글자가 같아야 해요. 메모리 글자는 그대로 견주지 않고 용량으로 견줘요(0.1.0):
     * 코드의 글자와 라벨의 글자가 다를 수 있어요(이통사 폴드 코드 A·E ↔ 라벨 P·I, S26 새 묶음 코드 E ↔ 라벨 W).
     * 코드의 용량([codeCapacity])과 라벨 열쇠의 용량(표의 그 모델·메모리 글자)을 둘 다 알 때만 견줘요(256GB 코드 ↔ 512GB 라벨은 어긋남).
     */
    fun codeAgrees(code: String, labelKey: String): Boolean? {
        val c = CODE.matchEntire(code.uppercase()) ?: return null
        val k = LABEL_KEY.matchEntire(labelKey.uppercase()) ?: return null
        val (model4, _, second) = c.destructured
        val (kModel, kRegion, _, kSecond, kStorage) = k.destructured
        if (kModel != model4 || kSecond != second) return false
        val codeCap = codeCapacity(code) ?: return true
        val labelCap = galaxy(kModel + kRegion)?.storage?.get(kStorage[0]) ?: return true
        return codeCap == labelCap
    }
}
