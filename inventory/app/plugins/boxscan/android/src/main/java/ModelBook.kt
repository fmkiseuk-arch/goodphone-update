package kr.goodphone.boxscan

import java.io.File

/** 사장님이 붙인 이름: 모델(꼭) · 색상 · 용량. [text]는 채운 칸만 빈칸 하나씩 띄워 이어 붙인 것(예: 아이폰 18 Pro 실버 256GB). */
data class ModelName(val model: String, val colour: String = "", val capacity: String = "") {
    val text: String get() = listOf(model, colour, capacity).filter { it.isNotBlank() }.joinToString(" ")

    /** 빈칸을 뺀 모양: 이름이 같은지 견줄 때 써요(0.0.14 설계 점검 2.16, `갤럭시A17`과 `갤럭시 A17`은 같은 이름). */
    val plain: String get() = listOf(model, colour, capacity).joinToString("|") { s -> s.filterNot { it.isWhitespace() } }
}

/** 폰 한 대의 모델 상태: 이름 있음 / 열쇠는 있는데 이름이 없음 / 옆 박스와 헷갈림 / 열쇠가 없음. */
enum class ModelState { NAMED, NEW, DOUBT, UNKNOWN }

/** 모델 줄을 어디에 보이는지: 찍는 화면(무엇을 하면 되는지까지), 사진에서 읽기, 짧게(목록). */
enum class LineStyle { LIVE, PHOTO, SHORT }

/**
 * 모델 줄 하나. [colourMissing] = 색이 둘일 수 있는 모델 코드로 붙인 이름이라 색이 빠졌어요(완성본 검토 S2: 이름은 보여 주되 다 나온 것이 아니에요, [LabelNames.complete]).
 */
data class ModelLine(val text: String, val state: ModelState, val colourMissing: Boolean = false)

/** 이름표 글 넣기 결과: 새로 넣음·바뀜·그대로·못 읽은 줄 수, 아예 못 넣었으면 그 까닭. */
data class ImportOutcome(val added: Int, val changed: Int, val same: Int, val skipped: Int, val conflicts: Int = 0, val error: String? = null)

/**
 * 모델 이름표: 열쇠(상품 바코드 13자리, 갤럭시 모델 코드 `SM…`, 0.0.14부터 라벨 열쇠 `SM-A175NZAA`·`MJRP4KH/A`) → 사장님이 한 번 붙인 모델·색상·용량.
 * 0.0.14부터는 라벨에서 배운 이름표(`files/label-models.txt`)도 같은 모양이에요.
 * 폰 안 파일([file], `files/models.txt`)에 [exportText] 글 그대로(UTF-8) 통째로 써요(임시 파일에 다 쓰고 이름 바꾸기).
 * 파일에 못 읽는 줄이 있으면([bad]) 읽을 수 있는 줄만 쓰고, [load]의 repair = true일 때만 원본을 `models.txt.bad`로 옆에 두고 다시 써요.
 * 파일 자체를 못 읽으면([locked]) 고치기를 모두 거절해요(빈 이름표로 덮어써서 앞서 붙인 이름을 잃지 않게).
 * 한 스레드에서만 써요(플러그인의 이름표 작업 스레드, 또는 읽기만 하는 찍는 화면).
 */
class ModelBook private constructor(
    private val file: File,
    private var names: LinkedHashMap<String, ModelName>,
    val bad: Boolean,
    val locked: Boolean,
) {
    /** 넣은 순서대로. */
    val entries: Map<String, ModelName> get() = names

    /** 파일을 쓰는 일. 시험에서 '저장 공간이 없는' 상황을 흉내 내려고 바꿔 끼워요. */
    internal var write: (File, String) -> Unit = { f, text -> writeWhole(f, text) }

    /**
     * 이름: 상품 바코드 먼저(모델·색상·용량마다 달라서 정확해요), 없으면 모델 코드(번호 바코드 자체라 그 폰 것이 확실하지만
     * 색상 글자가 하나뿐이라 두 색상이 같은 코드를 쓰는 모델이 있어요. 그래서 코드 이름에는 그 코드가 색 하나를 정할 때만 색상을 적어요: [cleanName]).
     */
    fun nameOf(keys: Keys?): ModelName? = keys?.gtin?.let { names[it] } ?: keys?.code?.let { names[it] }

    /** 열쇠 하나의 이름(대문자로 바꿔 찾아요). 없으면 null. */
    fun nameOfKey(key: String): ModelName? = names[key.trim().uppercase()]

    /** 고칠 열쇠: 이름이 있으면 그 이름을 준 열쇠, 없으면 정확한 쪽(상품 바코드, 없으면 모델 코드). */
    fun keyFor(keys: Keys?): String? {
        if (keys == null) return null
        keys.gtin?.let { if (names.containsKey(it)) return it }
        keys.code?.let { if (names.containsKey(it)) return it }
        return keys.gtin ?: keys.code
    }

    /** 이름 붙이기·고치기. null = 됐어요, 아니면 까닭. */
    fun put(key: String, name: ModelName): String? {
        if (locked) return LOCKED
        val k = key.trim().uppercase()
        if (!validKey(k)) return BAD_KEY
        val clean = cleanName(k, name) ?: return NO_MODEL
        val next = LinkedHashMap(names)
        next[k] = clean
        return save(next)
    }

    /** 지우기. 없는 열쇠면 그대로(됐어요). */
    fun remove(key: String): String? {
        if (locked) return LOCKED
        val k = key.trim().uppercase()
        if (!names.containsKey(k)) return null
        val next = LinkedHashMap(names)
        next.remove(k)
        return save(next)
    }

    /**
     * 라벨에서 배운 것 적기(배운 이름표 `label-models.txt`에만 써요, 0.0.14 설계 점검 1.3): 적힌 이름은 바꾸지 않고 지워요.
     * [Lessons.drop]은 지우고, [Lessons.put](두 박스 넘게 같은 이름)은 없던 열쇠면 적고 적힌 이름과 다르면(빈칸은 상관없이) 지우고,
     * [Lessons.single](한 박스)은 적힌 이름과 다를 때 지우기만 해요. 열쇠가 아니거나 모델이 빈 것은 건너뛰어요.
     * 바뀐 것이 없으면 파일을 다시 쓰지 않아요. null = 됐어요, 아니면 까닭.
     */
    fun learn(l: Lessons): String? {
        if (locked) return LOCKED
        val next = LinkedHashMap(names)
        for (k in l.drop) next.remove(k.trim().uppercase())
        for ((key, name) in l.put) {
            val k = key.trim().uppercase()
            if (!validKey(k)) continue
            val clean = cleanName(k, name) ?: continue
            val old = next[k]
            if (old == null) next[k] = clean else if (old.plain != clean.plain) next.remove(k)
        }
        for ((key, name) in l.single) {
            val k = key.trim().uppercase()
            val old = next[k] ?: continue
            val clean = cleanName(k, name) ?: continue
            if (old.plain != clean.plain) next.remove(k)
        }
        if (next == names) return null
        return save(next)
    }

    private fun save(next: LinkedHashMap<String, ModelName>): String? = try {
        write(file, textOf(next))
        names = next
        null
    } catch (e: Throwable) {
        WRITE_FAILED
    }

    /** 이름표 글: 머리줄 + 한 줄에 `열쇠 | 모델 | 색상 | 용량`(뒤쪽 빈 칸은 빼요). 파일도 이 글 그대로예요. */
    fun exportText(): String = textOf(names)

    /**
     * 이름표 글 넣기. 이미 다른 이름이 있는 열쇠는 그대로 두고 [ImportOutcome.conflicts]로 세요(사장님이 고친 이름을 옛 글로 덮지 않게).
     * [replace]면 그 열쇠들도 넣은 이름으로 바꿔요. 머리줄·`#` 줄·빈 줄은 세지 않아요. 새로 넣거나 바꾼 것이 있을 때만 파일을 써요.
     */
    fun importText(text: String, replace: Boolean = false): ImportOutcome {
        if (locked) return ImportOutcome(0, 0, 0, 0, error = LOCKED)
        val lines = text.removePrefix("﻿").lines().map { it.trim().removePrefix("﻿") }.filter { it.isNotEmpty() && !it.startsWith("#") }
        if (lines.size > IMPORT_MAX_LINES) return ImportOutcome(0, 0, 0, 0, error = TOO_MANY)
        val next = LinkedHashMap(names)
        var added = 0
        var changed = 0
        var same = 0
        var skipped = 0
        var conflicts = 0
        for (line in lines) {
            val (key, name) = parse(line) ?: run { skipped++; null } ?: continue
            when (next[key]) {
                null -> { added++; next[key] = name }
                name -> same++
                else -> if (replace) { changed++; next[key] = name } else conflicts++
            }
        }
        if (added + changed > 0) save(next)?.let { return ImportOutcome(0, 0, 0, 0, error = it) }
        return ImportOutcome(added, changed, same, skipped, conflicts)
    }

    /** 폰 한 대의 모델 줄(이름, 아니면 상태별 안내). */
    fun line(keys: Keys?, style: LineStyle): ModelLine {
        nameOf(keys)?.let { return ModelLine(it.text, ModelState.NAMED) }
        val state = when {
            keys?.code != null || keys?.gtin != null -> ModelState.NEW
            keys?.doubt == true -> ModelState.DOUBT
            else -> ModelState.UNKNOWN
        }
        return ModelLine(TEXTS.getValue(state)[style.ordinal], state)
    }

    companion object {
        const val MODEL_MAX = 40
        const val COLOUR_MAX = 30
        const val CAPACITY_MAX = 20
        const val IMPORT_MAX_LINES = 5000
        const val HEADER = "# 굳폰 재고 모델 이름표 (열쇠 | 모델 | 색상 | 용량)"

        /** 사장님이 붙인 이름표 파일(`files/` 안). */
        const val BOOK_FILE = "models.txt"

        /** 라벨에서 배운 이름표 파일(0.0.14, `files/` 안). 찍는 화면·사진에서 읽기가 끝날 때 적어요. */
        const val LEARNED_FILE = "label-models.txt"

        const val NO_MODEL = "모델 이름을 적어 주세요"
        const val BAD_KEY = "열쇠가 맞지 않아요"
        const val LOCKED = "이름표 파일을 읽지 못해서 지금은 고칠 수 없어요. 앱을 완전히 껐다가 다시 켜 주세요"
        const val WRITE_FAILED = "이름표를 저장하지 못했어요. 폰의 저장 공간을 확인해 주세요"
        const val TOO_MANY = "한 번에 넣을 수 있는 줄은 ${IMPORT_MAX_LINES}줄까지예요"

        /** 상태별 글: LIVE, PHOTO, SHORT 차례(NAMED는 이름을 써요). JS 결과 화면의 짧은 글과 똑같아야 해요. */
        private val TEXTS = mapOf(
            ModelState.NEW to listOf("처음 보는 모델 · [완료] 뒤에 이름을 한 번만 붙여 주세요", "처음 보는 모델 · 결과 화면에서 이름을 붙여 주세요", "처음 보는 모델"),
            ModelState.DOUBT to listOf("모델을 정하지 못했어요 · 옆 박스와 떨어뜨려 비춰 주세요", "모델을 정하지 못했어요(옆 박스 바코드와 헷갈려요)", "모델 정하지 못함"),
            ModelState.UNKNOWN to listOf("모델 아직 모름 · 라벨 오른쪽 위 상품 바코드도 비춰 주세요", "모델 모름(상품 바코드가 안 보여요)", "모델 모름"),
        )

        private val CODE = Regex("^SM[A-Z0-9]{4,10}$")
        private val LABEL_GALAXY = Regex("^SM-[A-Z][0-9]{3}[A-Z]{4}$")
        private val LABEL_PART = Regex("^[A-Z0-9]{5}KH/A$")

        /**
         * 열쇠인지: 대문자로 바꿔서 갤럭시 모델 코드(`SM` + 4~10자, 완성본부터 짧은 모델 코드 `C` + 3자 + `M`도), 검사 숫자가 맞는 13자리 상품 바코드,
         * 또는 라벨 열쇠(0.0.14: 갤럭시 `SM-` + 모델 4자 + 지역 + 색 코드 2자 + 메모리, 아이폰 부품 번호 영어·숫자 5자 + `KH/A`).
         */
        fun validKey(key: String): Boolean {
            val k = key.uppercase()
            return CODE.matches(k) || LabelTables.shortCode(k) || LABEL_GALAXY.matches(k) || LABEL_PART.matches(k) || ModelLink.gtinOf(k, "EAN_13") == k
        }

        /** 칸 글 다듬기: `|`·줄바꿈·제어 글자는 빈칸으로, 빈칸은 하나로, 앞뒤 빈칸 빼고 [max]자까지(이모지를 반쪽으로 자르지 않게). */
        fun clean(s: String, max: Int): String {
            val spaced = s.map { if (it == '|' || it.isISOControl() || it.isWhitespace()) ' ' else it }.joinToString("")
            var t = spaced.trim().replace(Regex(" +"), " ")
            if (t.length > max) {
                t = t.substring(0, max)
                if (t.last().isHighSurrogate()) t = t.dropLast(1)
            }
            return t.trim()
        }

        /** 칸 다듬기. 모델이 비면 null. */
        internal fun cleanName(n: ModelName): ModelName? {
            val model = clean(n.model, MODEL_MAX)
            if (model.isEmpty()) return null
            return ModelName(model, clean(n.colour, COLOUR_MAX), clean(n.capacity, CAPACITY_MAX))
        }

        /**
         * 열쇠 [key]에 적을 이름: 칸을 다듬고, 갤럭시 모델 코드 열쇠는 그 코드가 색 하나를 정할 때만([LabelTables.codeColourSure]) 색을 남겨요
         * (0.0.14 설계 점검 1.4: 색 둘이 같은 코드, 앱 표에 없는 코드는 색 없이). 붙이기·글 넣기·파일 읽기·배우기가 모두 써요. 모델이 비면 null.
         */
        internal fun cleanName(key: String, n: ModelName): ModelName? {
            val c = cleanName(n) ?: return null
            val k = key.trim().uppercase()
            return if (CODE.matches(k) && !LabelTables.codeColourSure(k)) c.copy(colour = "") else c
        }

        /** 한 줄 `열쇠 | 모델 | 색상 | 용량`(색상·용량은 없어도 돼요). 못 읽으면 null. */
        private fun parse(line: String): Pair<String, ModelName>? {
            val parts = line.split('|')
            if (parts.size !in 2..4) return null
            val key = parts[0].trim().uppercase()
            if (!validKey(key)) return null
            val name = cleanName(key, ModelName(parts[1], parts.getOrElse(2) { "" }, parts.getOrElse(3) { "" })) ?: return null
            return key to name
        }

        private fun textOf(names: Map<String, ModelName>): String = buildString {
            append(HEADER).append('\n')
            for ((key, n) in names) {
                val fields = mutableListOf(key, n.model, n.colour, n.capacity)
                while (fields.size > 2 && fields.last().isEmpty()) fields.removeAt(fields.size - 1)
                append(fields.joinToString(" | ")).append('\n')
            }
        }

        /**
         * [완료](찍는 화면·사진에서 읽기, 0.0.14): 이번 목록에서 배운 것([LabelNames.lessons])을 [dir]의 배운 이름표([LEARNED_FILE])에 적어요([learn]).
         * 배울 것이 없으면 파일을 열지 않아요. 못 적어도(저장 공간 부족) 그대로 가요: 이번 결과에는 이름이 다 들어가요.
         */
        fun learnInto(dir: File, lessons: Lessons) {
            if (lessons.put.isEmpty() && lessons.drop.isEmpty() && lessons.single.isEmpty()) return
            try {
                load(File(dir, LEARNED_FILE), repair = true).learn(lessons)
            } catch (e: Throwable) {
                // 배운 이름표를 못 적어도 결과는 그대로 돌려줘요
            }
        }

        /**
         * 파일에서 이름표를 읽어요. 파일이 없으면 빈 이름표. 못 읽는 줄이 있으면 읽을 수 있는 줄만 쓰고([bad]),
         * [repair]면 원본을 `models.txt.bad`로 옆에 두고 파일을 다시 써요(찍는 화면은 읽기만 해서 false).
         * 원본을 옆에 두지 못하면 고치기를 막아요(못 읽는 줄을 백업 없이 지우지 않게).
         */
        fun load(file: File, repair: Boolean): ModelBook {
            if (!file.exists()) return ModelBook(file, LinkedHashMap(), bad = false, locked = false)
            val text = try {
                if (!file.isFile) throw java.io.IOException("파일이 아니에요")
                file.readText(Charsets.UTF_8)
            } catch (e: Throwable) {
                return ModelBook(file, LinkedHashMap(), bad = false, locked = true)
            }
            val names = LinkedHashMap<String, ModelName>()
            var bad = false
            for (raw in text.removePrefix("﻿").lines()) {
                val line = raw.trim()
                if (line.isEmpty() || line.startsWith("#")) continue
                val got = parse(line)
                if (got == null) bad = true else names[got.first] = got.second
            }
            if (bad && repair) {
                try {
                    file.copyTo(File(file.path + ".bad"), overwrite = true)
                } catch (e: Throwable) {
                    return ModelBook(file, names, bad = true, locked = true)
                }
                try {
                    writeWhole(file, textOf(names))
                } catch (ignored: Throwable) {
                    // 원본은 옆에 있어요. 다음에 이름을 붙일 때 읽을 수 있는 줄만 다시 써요.
                }
            }
            return ModelBook(file, names, bad, locked = false)
        }
    }
}
