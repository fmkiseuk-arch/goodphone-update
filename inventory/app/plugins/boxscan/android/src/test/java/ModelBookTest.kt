package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * 이름표: 열쇠(갤럭시 모델 코드, 상품 바코드) → 사장님이 한 번 붙인 모델·색상·용량. 폰 안 파일(models.txt)에 글 그대로 적어요.
 * 파일이 깨져도, 못 읽어도, 저장 공간이 없어도 앞서 붙인 이름을 잃지 않게요.
 */
class ModelBookTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun file() = File(tmp.root, "models.txt")

    private val a17 = ModelName("갤럭시 A17", "그레이", "128GB")
    private val pro = ModelName("아이폰 18 Pro", "실버", "256GB")

    @Test fun put_then_load_round_trips() {
        val book = ModelBook.load(file(), repair = true)
        assertTrue(book.entries.isEmpty())
        assertFalse(book.bad || book.locked)
        assertNull(book.put("8806097679431", a17))
        assertNull(book.put("0195951419190", pro))
        val again = ModelBook.load(file(), repair = false)
        assertEquals(listOf("8806097679431" to a17, "0195951419190" to pro), again.entries.toList())
        assertEquals(book.exportText(), file().readText(Charsets.UTF_8))
        assertTrue(file().readText().startsWith(ModelBook.HEADER + "\n"))
        // 같은 열쇠에 다시 붙이면 그 자리에서 바뀌어요(순서 그대로)
        assertNull(book.put("8806097679431", ModelName("갤럭시 A17", "블랙", "128GB")))
        assertEquals(listOf("8806097679431", "0195951419190"), ModelBook.load(file(), repair = false).entries.keys.toList())
        assertEquals("블랙", ModelBook.load(file(), repair = false).entries["8806097679431"]!!.colour)
        // 지우기
        assertNull(book.remove("8806097679431"))
        assertEquals(listOf("0195951419190" to pro), ModelBook.load(file(), repair = false).entries.toList())
        assertNull(book.remove("8806097679431")) // 없는 것을 지워도 그대로
    }

    @Test fun name_text_joins_the_filled_fields() {
        assertEquals("아이폰 18 Pro 실버 256GB", pro.text)
        assertEquals("아이폰 18 Pro 256GB", ModelName("아이폰 18 Pro", "", "256GB").text)
        assertEquals("갤럭시 A17", ModelName("갤럭시 A17").text)
    }

    @Test fun fields_are_cleaned_and_limited() {
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put(" sma175aa ", ModelName("  갤럭시|A17\n특별  ", "그레이\r\n", "128GB\t")))
        assertEquals(ModelName("갤럭시 A17 특별", "그레이", "128GB"), book.entries["SMA175AA"]) // 0.0.14: 모델 코드에도 색상까지
        assertNull(book.put(" 8806097679431 ", ModelName("갤럭시 A17", " 그레이|\r\n", "128GB")))
        assertEquals("그레이", book.entries["8806097679431"]!!.colour)
        assertNull(book.put("8806097000013", ModelName("가".repeat(45), "나".repeat(35), "1".repeat(25))))
        val long = book.entries["8806097000013"]!!
        assertEquals(ModelBook.MODEL_MAX, long.model.length)
        assertEquals(ModelBook.COLOUR_MAX, long.colour.length)
        assertEquals(ModelBook.CAPACITY_MAX, long.capacity.length)
        assertEquals("갤럭시 A17", ModelBook.clean("갤럭시   A17", 40)) // 빈칸은 하나로
        assertEquals("ab", ModelBook.clean("ab😀", 3)) // 이모지를 반쪽으로 자르지 않아요
        // 모델이 비면 안 붙여요(파일도 그대로)
        val before = file().readText()
        assertEquals("모델 이름을 적어 주세요", book.put("SMS942EV", ModelName(" | ", "바이올렛", "256GB")))
        assertEquals(before, file().readText())
        assertNull(book.entries["SMS942EV"])
    }

    @Test fun keys_must_be_a_samsung_code_or_a_valid_gtin() {
        for (good in listOf("SMA175AA", "sma175aa", "SMS942", "SM1234567890", "8806097679431", "0195951419190")) assertTrue(good, ModelBook.validKey(good))
        for (bad in listOf("", "SMA17", "SM12345678901", "SM-A175", "XYA175AA", "8806097679432", "195951419190", "88060976794310", "SMA175AA ")) assertFalse(bad, ModelBook.validKey(bad))
        val book = ModelBook.load(file(), repair = true)
        assertEquals("열쇠가 맞지 않아요", book.put("8806097679432", a17))
        assertFalse(file().exists())
    }

    @Test fun name_lookup_prefers_product_barcode_then_code() {
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("SMA175AA", a17)) // 코드: 갤럭시 A17 · 128GB
        assertNull(book.put("8806097679431", a17))
        // 상품 바코드가 정확한 모델이에요(색상까지)
        val both = Keys("갤럭시", "SMA175AA", "8806097679431", false)
        assertEquals(a17, book.nameOf(both))
        assertEquals("8806097679431", book.keyFor(both))
        // 상품 바코드에 이름이 아직 없으면 모델 코드의 이름(0.0.14: 사장님이 적은 색상까지), 고칠 열쇠는 그 이름을 준 코드
        val otherColour = Keys("갤럭시", "SMA175AA", "8806097000013", false)
        assertEquals(a17, book.nameOf(otherColour))
        assertEquals("SMA175AA", book.keyFor(otherColour))
        // 상품 바코드가 안 보이거나 헷갈리면 모델 코드
        assertEquals(a17, book.nameOf(Keys("갤럭시", "SMA175AA", null, true)))
        // 이름이 없으면: 정확한 쪽(상품 바코드), 없으면 모델 코드
        assertEquals("8806097000013", book.keyFor(Keys("갤럭시", "SMB111BB", "8806097000013", false)))
        assertEquals("SMB111BB", book.keyFor(Keys("갤럭시", "SMB111BB", null, false)))
        assertEquals("0195951419190", book.keyFor(Keys("아이폰", null, "0195951419190", false)))
        assertNull(book.keyFor(Keys("아이폰", null, null, true)))
        assertNull(book.nameOf(Keys("아이폰", null, null, false)))
        assertNull(book.nameOf(null))
        assertNull(book.keyFor(null))
    }

    @Test fun export_then_import_gives_the_same_book() {
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("SMA175AA", a17))
        assertNull(book.put("0195951419190", ModelName("아이폰 18 Pro", "", "256GB")))
        assertNull(book.put("8806097679431", ModelName("갤럭시 A17 자급제")))
        // 카톡으로 보내고 받는 글: 뒤쪽 빈 칸은 빼요(가운데 빈 칸은 자리를 지켜요)
        assertEquals(
            ModelBook.HEADER + "\n" +
                "SMA175AA | 갤럭시 A17 | 그레이 | 128GB\n" + // 0.0.14: 모델 코드에도 색상까지
                "0195951419190 | 아이폰 18 Pro |  | 256GB\n" +
                "8806097679431 | 갤럭시 A17 자급제\n",
            book.exportText(),
        )
        val other = ModelBook.load(File(tmp.root, "other.txt"), repair = true)
        assertEquals(ImportOutcome(added = 3, changed = 0, same = 0, skipped = 0), other.importText(book.exportText()))
        assertEquals(book.entries.toList(), other.entries.toList())
        assertEquals(book.exportText(), File(tmp.root, "other.txt").readText())
    }

    @Test fun import_keeps_names_already_given_unless_asked() {
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("SMA175AA", ModelName("X")))
        val text = listOf(
            "﻿" + ModelBook.HEADER, // 메모장에서 저장한 글(맨 앞 BOM)
            "# 메모",
            "",
            "SMA175AA | X", // 그대로
            "SMS942EV | 갤럭시 S25 | 바이올렛 | 256GB", // 새것
            "8806097679431|갤럭시 A17|블랙|128GB", // 새것(빈칸 없이)
            "sma175aa | Y", // 이미 다른 이름이 있음: 그대로 둬요(사장님이 고친 이름을 옛 글로 덮지 않게)
            "아무 글", // 못 읽음
            "8806097679432 | 틀린 열쇠", // 못 읽음
            "SMS942EK | ", // 못 읽음(모델 없음)
            "SMS942EW | a | b | c | d", // 못 읽음(칸이 너무 많음)
        ).joinToString("\r\n")
        assertEquals(ImportOutcome(added = 2, changed = 0, same = 1, skipped = 4, conflicts = 1), book.importText(text))
        assertEquals(ModelName("X"), book.entries["SMA175AA"])
        assertEquals(ModelName("갤럭시 S25", "바이올렛", "256GB"), book.entries["SMS942EV"]) // 0.0.14: 모델 코드에도 색상까지
        assertEquals(ModelName("갤럭시 A17", "블랙", "128GB"), ModelBook.load(file(), repair = false).entries["8806097679431"])
        // [넣은 이름으로 바꾸기]: 같은 글을 바꾸기로 다시 넣어요(같은 열쇠가 두 번 나오면 뒤엣것)
        assertEquals(ImportOutcome(added = 0, changed = 1, same = 3, skipped = 4), book.importText(text, replace = true))
        assertEquals(ModelName("Y"), ModelBook.load(file(), repair = false).entries["SMA175AA"])
        // 바뀐 것이 없으면 파일을 다시 쓰지 않아요(다른 이름이 있어도)
        file().setLastModified(1_000_000L)
        assertEquals(ImportOutcome(added = 0, changed = 0, same = 1, skipped = 0), book.importText("SMA175AA | Y"))
        assertEquals(ImportOutcome(added = 0, changed = 0, same = 0, skipped = 0, conflicts = 1), book.importText("SMA175AA | Z"))
        assertEquals(1_000_000L, file().lastModified())
        assertEquals(ModelName("Y"), book.entries["SMA175AA"])
    }

    @Test fun import_refuses_too_many_lines() {
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("SMA175AA", a17))
        val before = file().readText()
        val tooMany = (0..ModelBook.IMPORT_MAX_LINES).joinToString("\n") { "SMS942EV | 갤럭시 S25" }
        val outcome = book.importText(tooMany)
        assertEquals(0, outcome.added + outcome.changed + outcome.same)
        assertEquals("한 번에 넣을 수 있는 줄은 ${ModelBook.IMPORT_MAX_LINES}줄까지예요", outcome.error)
        assertEquals(before, file().readText())
        assertEquals(listOf("SMA175AA"), book.entries.keys.toList())
        // 딱 그만큼은 돼요
        val most = (1..ModelBook.IMPORT_MAX_LINES).joinToString("\n") { "SMS942EV | 갤럭시 S25" }
        assertEquals(ImportOutcome(added = 1, changed = 0, same = ModelBook.IMPORT_MAX_LINES - 1, skipped = 0), book.importText(most))
    }

    @Test fun broken_lines_are_set_aside_and_good_lines_kept() {
        val broken = listOf(ModelBook.HEADER, "SMA175AA | 갤럭시 A17 | 그레이 | 128GB", "깨진 줄 ∅", "0195951419190 | 아이폰 18 Pro | 실버 | 256GB", "").joinToString("\n")
        file().writeText(broken)
        // 찍는 화면은 읽기만 해요: 파일을 건드리지 않아요
        val looking = ModelBook.load(file(), repair = false)
        assertTrue(looking.bad)
        assertFalse(looking.locked)
        assertEquals(listOf("SMA175AA", "0195951419190"), looking.entries.keys.toList())
        assertEquals(broken, file().readText())
        assertFalse(File(tmp.root, "models.txt.bad").exists())
        // 이름표를 고치는 쪽은 원본을 옆에 두고 읽을 수 있는 줄만 다시 써요
        val fixing = ModelBook.load(file(), repair = true)
        assertTrue(fixing.bad)
        assertEquals(broken, File(tmp.root, "models.txt.bad").readText())
        assertEquals(fixing.exportText(), file().readText())
        assertFalse(ModelBook.load(file(), repair = true).bad)
        assertEquals(looking.entries, ModelBook.load(file(), repair = false).entries)
    }

    @Test fun unreadable_file_locks_the_book() {
        file().mkdirs() // 파일 자리에 폴더: 읽을 수 없어요
        val book = ModelBook.load(file(), repair = true)
        assertTrue(book.locked)
        assertTrue(book.entries.isEmpty())
        val locked = "이름표 파일을 읽지 못해서 지금은 고칠 수 없어요. 앱을 완전히 껐다가 다시 켜 주세요"
        assertEquals(locked, book.put("SMA175AA", a17))
        assertEquals(locked, book.remove("SMA175AA"))
        assertEquals(locked, book.importText("SMA175AA | 갤럭시 A17").error)
        assertTrue(file().isDirectory)
    }

    @Test fun broken_lines_without_a_backup_lock_the_book() {
        val broken = listOf("SMA175AA | 갤럭시 A17 | 그레이 | 128GB", "깨진 줄 ∅", "").joinToString("\n")
        file().writeText(broken)
        val bad = File(tmp.root, "models.txt.bad")
        bad.mkdirs()
        File(bad, "막힘").writeText("x") // 원본을 옆에 둘 자리가 막혀 있어요(비어 있지 않은 폴더)
        val book = ModelBook.load(file(), repair = true)
        assertTrue(book.bad)
        assertTrue(book.locked)
        assertEquals(listOf("SMA175AA"), book.entries.keys.toList()) // 보이기는 해요
        assertEquals(ModelBook.LOCKED, book.put("SMS942EV", ModelName("갤럭시 S25")))
        assertEquals(broken, file().readText()) // 못 읽는 줄을 백업 없이 지우지 않아요
    }

    @Test fun failed_write_keeps_the_old_book() {
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("8806097679431", a17))
        val before = file().readText()
        book.write = { _, _ -> throw java.io.IOException("가짜: 저장 공간이 없어요") }
        val full = "이름표를 저장하지 못했어요. 폰의 저장 공간을 확인해 주세요"
        assertEquals(full, book.put("0195951419190", pro))
        assertEquals(full, book.remove("8806097679431"))
        val outcome = book.importText("SMS942EV | 갤럭시 S25")
        assertEquals(full, outcome.error)
        assertEquals(0, outcome.added)
        assertEquals(listOf("8806097679431" to a17), book.entries.toList())
        assertEquals(before, file().readText())
    }

    @Test fun line_texts_for_each_state_and_style() {
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("SMA175AA", a17))
        val named = Keys("갤럭시", "SMA175AA", null, false)
        val fresh = Keys("아이폰", null, "0195951419190", false)
        val doubt = Keys("아이폰", null, null, true)
        val unknown = Keys("아이폰", null, null, false)
        for (style in LineStyle.values()) assertEquals(ModelLine("갤럭시 A17 그레이 128GB", ModelState.NAMED), book.line(named, style))
        assertEquals(ModelLine("처음 보는 모델 · [완료] 뒤에 이름을 한 번만 붙여 주세요", ModelState.NEW), book.line(fresh, LineStyle.LIVE))
        assertEquals(ModelLine("처음 보는 모델 · 결과 화면에서 이름을 붙여 주세요", ModelState.NEW), book.line(fresh, LineStyle.PHOTO))
        assertEquals(ModelLine("처음 보는 모델", ModelState.NEW), book.line(fresh, LineStyle.SHORT))
        assertEquals(ModelLine("모델을 정하지 못했어요 · 옆 박스와 떨어뜨려 비춰 주세요", ModelState.DOUBT), book.line(doubt, LineStyle.LIVE))
        assertEquals(ModelLine("모델을 정하지 못했어요(옆 박스 바코드와 헷갈려요)", ModelState.DOUBT), book.line(doubt, LineStyle.PHOTO))
        assertEquals(ModelLine("모델 정하지 못함", ModelState.DOUBT), book.line(doubt, LineStyle.SHORT))
        assertEquals(ModelLine("모델 아직 모름 · 라벨 오른쪽 위 상품 바코드도 비춰 주세요", ModelState.UNKNOWN), book.line(unknown, LineStyle.LIVE))
        assertEquals(ModelLine("모델 모름(상품 바코드가 안 보여요)", ModelState.UNKNOWN), book.line(unknown, LineStyle.PHOTO))
        assertEquals(ModelLine("모델 모름", ModelState.UNKNOWN), book.line(unknown, LineStyle.SHORT))
        assertEquals(ModelState.UNKNOWN, book.line(null, LineStyle.SHORT).state) // 본 적 없는 번호(직접 넣은 폰)
        // 모델 코드가 있으면 상품 바코드가 헷갈려도 이름을 붙일 수 있어요
        assertEquals(ModelState.NEW, book.line(Keys("갤럭시", "SMS942EV", null, true), LineStyle.SHORT).state)
    }

    // ---- 0.0.14 ----

    @Test fun codeKeyColourOnlyWhenOneColour() {
        // 모델 코드 열쇠는 그 코드가 색 하나를 정할 때만 색을 적어요(S25 네이비·아이스블루는 코드가 같아요: SMS931EB, 앱 표에 없는 코드도 색 없이)
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("SMS931EB", ModelName("갤럭시 S25", "네이비", "256GB")))
        assertEquals(ModelName("갤럭시 S25", "", "256GB"), book.entries["SMS931EB"])
        assertNull(book.put("SMX999AA", ModelName("새 모델", "그레이", "128GB")))
        assertEquals(ModelName("새 모델", "", "128GB"), book.entries["SMX999AA"])
        assertNull(book.put("SMA175AA", ModelName("갤럭시 A17", "그레이", "128GB")))
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), book.entries["SMA175AA"]) // 색이 하나인 코드
        // 상품 바코드·라벨 열쇠는 색까지
        assertNull(book.put("8806097000013", ModelName("갤럭시 S25", "네이비", "256GB")))
        assertEquals("네이비", book.entries["8806097000013"]!!.colour)
        assertNull(book.put("SM-S931NDBE", ModelName("갤럭시 S25", "네이비", "256GB")))
        assertEquals("네이비", book.nameOfKey("SM-S931NDBE")!!.colour)
        // 글 넣기: 색만 다른 줄은 같은 이름이에요
        assertEquals(ImportOutcome(added = 0, changed = 0, same = 1, skipped = 0), book.importText("SMS931EB | 갤럭시 S25 | 아이스블루 | 256GB"))
        val fresh = ModelBook.load(File(tmp.root, "fresh.txt"), repair = true)
        assertEquals(ImportOutcome(added = 1, changed = 0, same = 0, skipped = 0), fresh.importText("SMS931EB | 갤럭시 S25 | 아이스블루 | 256GB"))
        assertEquals(ModelName("갤럭시 S25", "", "256GB"), fresh.entries["SMS931EB"])
        // 파일 읽기(0.0.14 시험판이 색까지 적은 줄)·배우기도 같아요
        val old = File(tmp.root, "old.txt").apply { writeText(ModelBook.HEADER + "\nSMS931EB | 갤럭시 S25 | 네이비 | 256GB\n", Charsets.UTF_8) }
        val loaded = ModelBook.load(old, repair = false)
        assertFalse(loaded.bad)
        assertEquals(ModelName("갤럭시 S25", "", "256GB"), loaded.entries["SMS931EB"])
        val learned = ModelBook.load(File(tmp.root, "learned.txt"), repair = true)
        assertNull(learned.learn(Lessons(mapOf("SMS931EB" to ModelName("갤럭시 S25", "네이비", "256GB")), emptySet())))
        assertEquals(ModelName("갤럭시 S25", "", "256GB"), learned.entries["SMS931EB"])
    }

    @Test fun learnDeletesOnDisagreement() {
        // 배운 이름표는 바꾸지 않고 지워요: 이번 목록의 이름이 적힌 이름과 다르면(빈칸은 상관없이) 그 열쇠를 지워요
        val a17 = ModelName("갤럭시 A17", "그레이", "128GB")
        val iphone = ModelName("아이폰 18 Pro", "실버", "256GB")
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("8806097679431", ModelName("갤럭시 A17", "블랙", "128GB")))
        assertNull(book.put("8806097000013", a17))
        assertNull(book.put("0195951419190", iphone))
        assertNull(book.put("8806097000020", a17))
        val lessons = Lessons(
            put = mapOf("8806097679431" to a17, "8806097000013" to ModelName("갤럭시A17", "그레이", "128 GB"), "SMA175AA" to a17),
            drop = emptySet(),
            single = mapOf("0195951419190" to ModelName("아이폰 18 Pro", "블랙", "256GB"), "8806097000020" to a17, "SMS931EB" to ModelName("갤럭시 S25")),
        )
        assertNull(book.learn(lessons))
        val again = ModelBook.load(file(), repair = false)
        assertNull(again.nameOfKey("8806097679431")) // 두 박스가 적힌 것과 다른 이름 → 지워요(바꾸지 않아요)
        assertEquals(a17, again.nameOfKey("8806097000013")) // 빈칸만 다르면 같은 이름(그대로)
        assertEquals(a17, again.nameOfKey("SMA175AA")) // 새 열쇠는 두 박스가 같을 때 적어요
        assertNull(again.nameOfKey("0195951419190")) // 한 박스라도 다르면 지워요
        assertEquals(a17, again.nameOfKey("8806097000020")) // 한 박스가 같으면 그대로
        assertNull(again.nameOfKey("SMS931EB")) // 한 박스로는 새로 적지 않아요
        // 배울 것이 없으면 파일을 다시 쓰지 않아요
        val before = file().readText()
        assertNull(again.learn(Lessons(emptyMap(), emptySet(), mapOf("8806097000020" to a17))))
        assertEquals(before, file().readText())
    }

    @Test fun labelKeysValid() {
        // 라벨 열쇠: 갤럭시 `SM-` + 모델 4자 + 지역 + 색 코드 2자 + 메모리(판매 경로는 빼요), 아이폰 부품 번호(영어·숫자 5자 + KH/A)
        for (good in listOf("SM-A175NZAA", "sm-s947nzva", "SM-F971NZKP", "MJRP4KH/A", "mjrp4kh/a", "A1B2CKH/A")) assertTrue(good, ModelBook.validKey(good))
        for (bad in listOf("SM-A175N", "SM-A175NZAAKOC", "SM-A175NZA", "SM-1175NZAA", "MJRP4KH", "MJRP4/A", "MJRPKH/A", "MJRP44KH/A")) assertFalse(bad, ModelBook.validKey(bad))
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("SM-A175NZAA", ModelName("A17", "그레이", "128G")))
        assertNull(book.put("MJRP4KH/A", ModelName("아이폰 18 Pro", "블랙", "256G")))
        val again = ModelBook.load(file(), repair = false)
        assertFalse(again.bad)
        assertEquals(ModelName("A17", "그레이", "128G"), again.nameOfKey("SM-A175NZAA"))
        assertEquals(ModelName("아이폰 18 Pro", "블랙", "256G"), again.nameOfKey("MJRP4KH/A"))
        assertTrue(book.exportText().contains("MJRP4KH/A | 아이폰 18 Pro | 블랙 | 256G\n"))
        assertEquals(ImportOutcome(added = 0, changed = 0, same = 2, skipped = 0), again.importText(book.exportText()))
    }

    @Test fun oldFileStillLoads() {
        // 0.0.13이 쓴 이름표 파일(모델 코드는 색상 없이, 상품 바코드는 색상까지)은 그대로 읽혀요
        file().writeText(
            ModelBook.HEADER + "\n" +
                "SMA175AA | 갤럭시 A17 | | 128GB\n" +
                "8806097679431 | 갤럭시 A17 | 그레이 | 128GB\n" +
                "0195951419190 | 아이폰 18 Pro | 실버 | 256GB\n" +
                "SMS942EV | 갤럭시 S26\n",
            Charsets.UTF_8,
        )
        val book = ModelBook.load(file(), repair = true)
        assertFalse(book.bad || book.locked)
        assertEquals(
            listOf(
                "SMA175AA" to ModelName("갤럭시 A17", "", "128GB"),
                "8806097679431" to ModelName("갤럭시 A17", "그레이", "128GB"),
                "0195951419190" to ModelName("아이폰 18 Pro", "실버", "256GB"),
                "SMS942EV" to ModelName("갤럭시 S26"),
            ),
            book.entries.toList(),
        )
        assertFalse(File(file().path + ".bad").exists())
    }

    // ---- 완성본(0.1.0-6): 짧은 모델 코드 열쇠 ----

    @Test fun short_code_key_keeps_colour() {
        val ultra = ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB")
        assertTrue(ModelBook.validKey("CTKSM"))
        assertTrue(ModelBook.validKey("ctksm"))
        assertTrue(ModelBook.validKey("CSB7M"))
        assertFalse(ModelBook.validKey("CTKSN"))
        assertFalse(ModelBook.validKey("AYE")) // 네모 코드 앞 3자는 열쇠가 아니에요
        val book = ModelBook.load(file(), repair = true)
        assertNull(book.put("ctksm", ultra))
        // 색·용량까지 하나로 정하는 열쇠라서 색을 남겨요(이통사 코드는 색이 하나일 때만)
        assertEquals(ultra, book.nameOfKey("CTKSM"))
        assertEquals(ultra, book.nameOf(Keys("갤럭시", "CTKSM", null, false)))
        val again = ModelBook.load(file(), repair = false)
        assertFalse(again.bad)
        assertEquals(ultra, again.nameOfKey("CTKSM"))
        // 배우기도 색까지
        val learned = ModelBook.load(File(tmp.root, "label-models.txt"), repair = true)
        assertNull(learned.learn(Lessons(mapOf("CT03M" to ModelName("갤럭시 S25 FE", "네이비", "256GB")), emptySet())))
        assertEquals(ModelName("갤럭시 S25 FE", "네이비", "256GB"), learned.nameOfKey("CT03M"))
    }
}
