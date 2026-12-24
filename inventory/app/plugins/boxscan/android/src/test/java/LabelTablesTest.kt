package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 앱 안 표(0.0.14): 라벨의 갤럭시 모델 번호 → 이름, 색 코드 → 색, 메모리 글자 → 용량. 아이폰은 모델별 색(라벨 표기)과 한국 이름.
 * 0.0.13 모델 코드 열쇠(`SMS931EB`)가 색 하나를 정하는지도 이 표로 봐요(색 둘이 같은 코드면 색을 옮기지 않게).
 */
class LabelTablesTest {
    @Test
    fun galaxyNameColourStorage() {
        val a17 = LabelTables.galaxy("A175N")!!
        assertEquals("갤럭시 A17", a17.name)
        assertEquals("그레이", a17.colours["ZA"])
        assertEquals("128GB", a17.storage['A'])
        val ultra = LabelTables.galaxy("S948N")!!
        assertEquals("갤럭시 S26 울트라", ultra.name)
        assertEquals("1TB", ultra.storage['R'])
        assertEquals("코발트 바이올렛", LabelTables.galaxy("S947N")!!.colours["ZV"])
        // 통신사 전용 모델은 지역 글자가 달라요(퀀텀6 = SKT `S`)
        assertEquals("갤럭시 퀀텀6", LabelTables.galaxy("A566S")!!.name)
    }

    @Test
    fun unknownModelIsNull() {
        assertNull(LabelTables.galaxy("A186N"))
        // 지역 글자까지 같아야 해요(A175N은 있지만 A175K는 표에 없어요)
        assertNull(LabelTables.galaxy("A175K"))
    }

    @Test
    fun codeColourSureOnlyWhenOneColour() {
        assertTrue(LabelTables.codeColourSure("SMA175AA")) // A17 128GB 그레이(ZA)만 둘째 글자 A
        assertTrue(LabelTables.codeColourSure("SMS947AV")) // S26+ 256GB 코발트 바이올렛만 V
        assertFalse(LabelTables.codeColourSure("SMS931EB")) // S25 네이비 DB · 아이스블루 LB
        assertFalse(LabelTables.codeColourSure("SMS936AB")) // S25+
        assertFalse(LabelTables.codeColourSure("SMS731WB")) // S25 FE
        assertFalse(LabelTables.codeColourSure("SMS938AK")) // S25 울트라 티타늄 블랙 ZK · 티타늄 제트블랙 AK
        assertFalse(LabelTables.codeColourSure("SMM156AB")) // 와이드7 다크 블루 DB · 라이트 블루 LB
        assertFalse(LabelTables.codeColourSure("SMA186AK")) // 표에 없는 모델
        assertTrue(LabelTables.codeColourSure("SMF971EV")) // 이통사 폴드8 코드 E = 512GB(라벨 I), 둘째 글자 V는 라벤더(LV) 하나
        assertFalse(LabelTables.codeColourSure("SMF971XV")) // 모르는 메모리 글자
        assertFalse(LabelTables.codeColourSure("SMA175AX")) // 그 둘째 글자의 색이 없어요
        assertFalse(LabelTables.codeColourSure("8806097679431"))
    }

    @Test
    fun lookalikes() {
        // 최종 검토 C1: 모델 한 글자만 다르고 색 코드·한글 색·메모리 글자·용량이 같은 표 모델(숫자 하나를 잘못 읽으면 표로도 못 가려요)
        assertTrue(LabelTables.lookalike("A376N", "LV", 'A')) // A37 ↔ A36 어썸 라벤더
        assertTrue(LabelTables.lookalike("A366N", "LV", 'A'))
        assertTrue(LabelTables.lookalike("A175N", "LB", 'A')) // A17 ↔ A18 라이트 블루
        assertTrue(LabelTables.lookalike("F971N", "ZW", 'I')) // 폴드8 ↔ 폴드8 울트라 크림 512GB
        assertTrue(LabelTables.lookalike("F976N", "ZK", 'V'))
        assertTrue(LabelTables.lookalike("S741N", "ZK", 'W')) // S26 FE ↔ S24 FE 그라파이트
        assertTrue(LabelTables.lookalike("m166s", "ZK", 'A')) // 와이드8 ↔ 와이드9(소문자도)
        assertFalse(LabelTables.lookalike("A175N", "ZA", 'A')) // A18에는 ZA가 없어요
        assertFalse(LabelTables.lookalike("A376N", "ZA", 'A')) // A36의 ZA는 어썸 화이트(A37은 어썸 차콜)
        assertTrue(LabelTables.lookalike("S947N", "ZV", 'A')) // S26+ ↔ S26 울트라 코발트 바이올렛 256GB(울트라 자급제 라벨의 A도 256GB, 0.1.0)
        assertFalse(LabelTables.lookalike("S948N", "ZV", 'B')) // S26·S26+에는 메모리 글자 B가 없어요
        assertFalse(LabelTables.lookalike("S942N", "ZV", 'E')) // S26+의 E는 512GB
        assertFalse(LabelTables.lookalike("A186N", "ZK", 'A')) // 표에 없는 모델
    }

    @Test
    fun codeNameAgrees() {
        // 최종 검토 C2: 모델 코드(번호 바코드)와 이름(배운 이름표의 상품 바코드 이름)이 맞는지: 모델, 그 메모리 글자의 용량, 색 코드 둘째 글자
        val s26 = ModelName("갤럭시 S26", "블랙", "256GB")
        assertEquals(true, LabelTables.codeNameAgrees("SMS942EK", s26))
        assertEquals(true, LabelTables.codeNameAgrees("SMS942EK", ModelName("갤럭시S26", "", ""))) // 빈칸·빈 칸은 상관없어요
        assertEquals(false, LabelTables.codeNameAgrees("SMA175AA", s26)) // 다른 모델(옆 박스의 상품 바코드)
        assertEquals(false, LabelTables.codeNameAgrees("SMS942FK", s26)) // 같은 모델의 512GB
        assertEquals(false, LabelTables.codeNameAgrees("SMS942EW", s26)) // 화이트
        assertEquals(false, LabelTables.codeNameAgrees("SMS947AK", s26)) // S26+
        // 표에 없는 모델의 이름(라벨 글씨 그대로 SM-A186N)은 모델 번호로
        val raw = ModelName("SM-A186N", "코발트 바이올렛", "128GB")
        assertEquals(true, LabelTables.codeNameAgrees("SMA186AV", raw))
        assertEquals(false, LabelTables.codeNameAgrees("SMA175AA", raw))
        // 아이폰 이름은 갤럭시 모델 코드와 늘 어긋나요
        assertEquals(false, LabelTables.codeNameAgrees("SMA175AA", ModelName("아이폰 17 Pro", "실버", "256GB")))
        // 표 이름도 SM 번호도 아닌 이름(사장님이 고쳐 적은 것), 모델 코드 모양이 아니면 견주지 않아요
        assertNull(LabelTables.codeNameAgrees("SMA175AA", ModelName("A17 회색", "", "")))
        assertNull(LabelTables.codeNameAgrees("8806097679431", s26))
    }

    @Test
    fun iphoneColoursKnown() {
        assertTrue("COSMIC ORANGE" in LabelTables.iphoneColours("17 PRO")!!)
        assertFalse("BLACK" in LabelTables.iphoneColours("16 PRO")!!) // 16 Pro는 블랙 티타늄
        assertEquals(setOf("BLACK", "SILVER", "BURGUNDY"), LabelTables.iphoneColours("18 PRO")) // 버건디: 0.1.0 시험4 매장 라벨
        assertTrue("SKY BLUE" in LabelTables.iphoneColours("AIR")!!)
        assertNull(LabelTables.iphoneColours("19 PRO"))
    }

    @Test
    fun appleColourKo() {
        assertEquals("블랙 티타늄", LabelTables.appleColourKo("BLACK TITANIUM"))
        assertEquals("딥 블루", LabelTables.appleColourKo("Deep Blue"))
        assertEquals("실버", LabelTables.appleColourKo("SILVER"))
        assertEquals("버건디", LabelTables.appleColourKo("BURGUNDY"))
        // 모르는 낱말은 영어 그대로(아는 낱말만 바꿔요)
        assertEquals("Foo 블랙", LabelTables.appleColourKo("Foo Black"))
    }

    @Test fun codeAgreesByCapacity() {
        assertEquals(true, LabelTables.codeAgrees("SMF971AK", "SM-F971NZKP"))   // 코드 A = 256GB = 라벨 P
        assertEquals(true, LabelTables.codeAgrees("SMF976AV", "SM-F976NZVP"))
        assertEquals(true, LabelTables.codeAgrees("SMF971EW", "SM-F971NZWI"))   // 512GB
        assertEquals(false, LabelTables.codeAgrees("SMF971EK", "SM-F971NZKP"))  // 512 ↔ 256
        assertEquals(true, LabelTables.codeAgrees("SMS942EV", "SM-S942NZVW"))   // 라벨 W = 256GB
        assertEquals(true, LabelTables.codeAgrees("SMS942EV", "SM-S942NZVE"))   // 지킴
        assertEquals(false, LabelTables.codeAgrees("SMS942FV", "SM-S942NZVE"))  // 512 ↔ 256
        assertEquals(false, LabelTables.codeAgrees("SMS942EK", "SM-S942NZVE"))  // 색 둘째 글자(지킴)
        assertEquals(false, LabelTables.codeAgrees("SMS947EV", "SM-S942NZVE"))  // 모델(지킴)
        assertEquals(true, LabelTables.codeAgrees("SMA186AV", "SM-A186NZVX"))   // 표에 없는 모델: 모델 4자·색 둘째 글자만
        assertEquals(null, LabelTables.codeAgrees("SMS942E", "SM-S942NZVE"))    // 모양이 아니면 견주지 않아요(지킴)
    }

    @Test fun codeCapacityLetters() {
        assertEquals("256GB", LabelTables.codeCapacity("SMF971AK"))
        assertEquals("512GB", LabelTables.codeCapacity("SMF976EV"))
        assertEquals("256GB", LabelTables.codeCapacity("SMS942EV"))
        assertEquals("256GB", LabelTables.codeCapacity("SMF776AI"))
        assertEquals("32GB", LabelTables.codeCapacity("SML345AE"))
        assertNull(LabelTables.codeCapacity("SMF971XK"))   // 모르는 글자
        assertNull(LabelTables.codeCapacity("SMA999AA"))   // 모르는 모델
    }

    @Test fun codeNameOnlyWhenSure() {
        val fold8 = LabelTables.galaxy("F971N")!!.name
        assertEquals(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), LabelTables.codeName("SMS942EV"))
        assertEquals(ModelName(fold8, "크림", "512GB"), LabelTables.codeName("SMF971EW"))
        assertEquals(ModelName(fold8, "그라파이트", "256GB"), LabelTables.codeName("SMF971AK"))
        assertEquals(ModelName("갤럭시 Z 플립8", "핑크", "256GB"), LabelTables.codeName("SMF776AI"))
        assertEquals(ModelName("갤럭시 워치9 40mm LTE", "크림", "32GB"), LabelTables.codeName("SML345AE"))
        assertNull(LabelTables.codeName("SMF971XK"))   // 모르는 메모리 글자
        assertNull(LabelTables.codeName("SMA999AA"))   // 표에 없는 모델
        assertNull(LabelTables.codeName("SMF971AQ"))   // 그 둘째 글자의 색이 없어요
        assertNull(LabelTables.codeName("SMS931EB"))   // 색이 둘(S25 네이비 DB · 아이스블루 LB)
        assertTrue(LabelTables.codeColourSure("SMF971AK"))
        assertTrue(LabelTables.codeColourSure("SML345AE"))
    }

    @Test fun codeNameAgreesUsesCodeLetters() {
        val fold8 = LabelTables.galaxy("F971N")!!.name
        assertEquals(true, LabelTables.codeNameAgrees("SMF971AK", ModelName(fold8, "그라파이트", "256GB")))
        assertEquals(false, LabelTables.codeNameAgrees("SMF971AK", ModelName(fold8, "그라파이트", "512GB")))
    }

    @Test fun watchRowsAndNewLetters() {
        val w40 = LabelTables.galaxy("L345N")!!
        assertEquals("갤럭시 워치9 40mm LTE", w40.name)
        assertEquals(mapOf("ZE" to "크림", "ZK" to "그라파이트"), w40.colours) // 그라파이트: 0.1.0 시험4 매장 라벨
        assertEquals(mapOf('A' to "32GB"), w40.storage)
        assertEquals("갤럭시 워치9 44mm LTE", LabelTables.galaxy("L355N")!!.name)
        assertEquals("256GB", LabelTables.galaxy("S942N")!!.storage['W'])
        assertEquals("256GB", LabelTables.galaxy("S948N")!!.storage['A'])
    }

    @Test fun galaxyColourVocabulary() {
        val all = LabelTables.galaxyColours
        assertTrue("코발트바이올렛" in all)
        assertTrue("그라파이트" in all)
        assertTrue("블루블랙" in all)          // 표에 `블루 블랙`·`블루블랙` 둘 다 있어도 하나
        assertFalse("코발트 바이올렛" in all)   // 빈칸 뺀 것만
        assertFalse("제조연월" in all)
        assertTrue(all.size >= 60)
    }

    @Test fun iphoneColourSnapsOneLetterToTable() {
        // 0.1.0 시험4: `Burgundy`가 한 번 `Burqundy`로 읽혀서 다른 값의 표가 됐어요(2 대 1이라 안 정해짐)
        assertEquals("BURGUNDY", LabelTables.iphoneColour("18 PRO", "BURQUNDY"))
        assertEquals("BURGUNDY", LabelTables.iphoneColour("18 PRO", "BURGUNDY"))
        assertEquals("SPACE BLACK", LabelTables.iphoneColour("AIR", "SPACE BLAK"))   // 글자 하나 빠짐
        assertEquals("WHITE", LabelTables.iphoneColour("16", "WHITTE"))              // 글자 하나 더해짐
        assertEquals("BURQUNDY", LabelTables.iphoneColour("19 PRO", "BURQUNDY"))     // 표에 없는 모델은 그대로
        assertEquals("BRONZE", LabelTables.iphoneColour("18 PRO", "BRONZE"))         // 표에 없는 새 색도 그대로(두 글자 넘게 달라요)
        assertEquals("GOLD", LabelTables.iphoneColour("14 PRO", "GOLD"))
    }

    // ---- 완성본(0.1.0-6): 짧은 모델 코드(자가유통 박스 번호 바코드 앞 5자)와 네모 코드 앞 3자 ----

    @Test
    fun shortCodeShape() {
        assertTrue(LabelTables.shortCode("CTKSM"))
        assertTrue(LabelTables.shortCode("ct03m")) // 소문자도
        assertTrue(LabelTables.shortCode("CSB7M")) // 가운데 3자는 차례 번호라서 둘째 글자도 바뀌어요
        assertFalse(LabelTables.shortCode("SMF976AV"))
        assertFalse(LabelTables.shortCode("CTKS"))
        assertFalse(LabelTables.shortCode("CTKSMX"))
        assertFalse(LabelTables.shortCode("DTKSM"))
        assertFalse(LabelTables.shortCode("CTKSN"))
        assertFalse(LabelTables.shortCode("CT-SM"))
        assertFalse(LabelTables.shortCode(""))
    }

    @Test
    fun shortCodeDecidesOneColour() {
        // 짧은 코드는 색·용량까지 하나로 정하는 열쇠예요(씨앗이 없는 코드도)
        assertTrue(LabelTables.codeColourSure("CTKSM"))
        assertTrue(LabelTables.codeColourSure("CT00M"))
        // 이통사 코드의 앱 표 이름(⑥)과 용량은 그대로 `SM…` 코드에서만 나와요
        assertNull(LabelTables.codeName("CTKSM"))
        assertNull(LabelTables.codeCapacity("CTKSM"))
        assertNull(LabelTables.codeAgrees("CTKSM", "SM-F976NZWP"))
        assertNull(LabelTables.codeNameAgrees("CTKSM", ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB")))
    }

    @Test
    fun skuNameNeedsTableColourAndStorage() {
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), LabelTables.skuName("SM-A175NZAA"))
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), LabelTables.skuName("sm-a175nzaa"))
        assertNull(LabelTables.skuName("SM-A175NXXA")) // 그 모델에 없는 색 코드
        assertNull(LabelTables.skuName("SM-A175NZAZ")) // 그 모델에 없는 메모리 글자
        assertNull(LabelTables.skuName("SM-A186NZKA")) // 표에 없는 모델
        assertNull(LabelTables.skuName("MJRP4KH/A"))
        assertNull(LabelTables.skuName("SMA175AA"))
    }

    @Test
    fun seedsAreFullTableNames() {
        // 보고서 5개에서 라벨 글씨가 정해진 것을 본 짧은 코드 → 라벨 SKU
        val seeds = mapOf(
            "CT03M" to ModelName("갤럭시 S25 FE", "네이비", "256GB"),
            "CT4ZM" to ModelName("갤럭시 S26 울트라", "블랙", "256GB"),
            "CTJYM" to ModelName("갤럭시 Z 폴드8 울트라", "그라파이트", "256GB"),
            "CTKCM" to ModelName("갤럭시 Z 폴드8 울트라", "바이올렛 쉐도우", "256GB"),
            "CTKSM" to ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB"),
            "CTLSM" to ModelName("갤럭시 Z 플립8", "그라파이트", "256GB"),
            "CTNQM" to ModelName("갤럭시 Z 플립8", "크림", "256GB"),
            "CTPJM" to ModelName("갤럭시 Z 폴드8", "크림", "256GB"),
            "CTN6M" to ModelName("갤럭시 워치9 44mm LTE", "실버", "32GB"),
        )
        for ((code, name) in seeds) {
            assertEquals(code, name, LabelTables.seedName(code))
            assertEquals(code, name, LabelTables.skuName(LabelTables.codeSku(code)!!))
        }
        assertEquals("SM-F976NZWP", LabelTables.codeSku("ctksm"))
        // 한 번만(한 표) 읽힌 코드, 라벨을 못 본 코드는 씨앗이 없어요
        for (code in listOf("CTL6M", "CT4MM", "CTN0M", "CT85M", "CT5PM", "CSB7M", "SMF976AV", "")) {
            assertNull(code, LabelTables.codeSku(code))
            assertNull(code, LabelTables.seedName(code))
        }
    }

    @Test
    fun matrixModelSeeds() {
        // 네모 코드 앞 3자 → 모델(색·용량은 몰라요)
        assertEquals("갤럭시 S25 FE", LabelTables.matrixModel("AXD"))
        assertEquals("갤럭시 A17", LabelTables.matrixModel("AXE"))
        assertEquals("갤럭시 S26 울트라", LabelTables.matrixModel("AXP"))
        assertEquals("갤럭시 S26+", LabelTables.matrixModel("AXS"))
        assertEquals("갤럭시 S26", LabelTables.matrixModel("AXU"))
        assertEquals("갤럭시 Z 플립8", LabelTables.matrixModel("AYC"))
        assertEquals("갤럭시 Z 폴드8 울트라", LabelTables.matrixModel("AYE"))
        assertEquals("갤럭시 Z 폴드8", LabelTables.matrixModel("AYH"))
        assertEquals("갤럭시 Z 폴드8", LabelTables.matrixModel("ayh"))
        assertNull(LabelTables.matrixModel("RFC"))
        assertNull(LabelTables.matrixModel("AY"))
        assertNull(LabelTables.matrixModel(""))
    }

    @Test
    fun skuNameAgreement() {
        val sku = "SM-F976NZWP" // 폴드8 울트라 크림 256GB
        assertEquals(true, LabelTables.skuNameAgrees(sku, ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB")))
        assertEquals(true, LabelTables.skuNameAgrees(sku, ModelName("갤럭시Z폴드8울트라", "크 림", "256 GB"))) // 빈칸은 상관없어요
        assertEquals(true, LabelTables.skuNameAgrees(sku, ModelName("갤럭시 Z 폴드8 울트라"))) // 색·용량을 안 적은 이름
        assertEquals(true, LabelTables.skuNameAgrees(sku, ModelName("갤럭시 Z 폴드8 울트라", "아이보리", "256GB"))) // 표에 없는 색 글은 견주지 않아요
        assertEquals(false, LabelTables.skuNameAgrees(sku, ModelName("갤럭시 Z 폴드8", "크림", "256GB"))) // 다른 모델
        assertEquals(false, LabelTables.skuNameAgrees(sku, ModelName("갤럭시 Z 폴드8 울트라", "그라파이트", "256GB"))) // 그 모델의 다른 색
        assertEquals(false, LabelTables.skuNameAgrees(sku, ModelName("갤럭시 Z 폴드8 울트라", "크림", "512GB")))
        assertEquals(false, LabelTables.skuNameAgrees(sku, ModelName("아이폰 18 Pro", "블랙", "256GB")))
        assertEquals(false, LabelTables.skuNameAgrees(sku, ModelName("SM-F971N", "크림", "256GB"))) // 표에 없는 모양으로 적힌 다른 모델
        assertEquals(true, LabelTables.skuNameAgrees(sku, ModelName("SM-F976N", "크림", "256GB")))
        assertNull(LabelTables.skuNameAgrees(sku, ModelName("폴드8울트라 크림"))) // 사장님이 고쳐 적은 이름은 견주지 않아요
        assertNull(LabelTables.skuNameAgrees("MJRP4KH/A", ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB")))
    }

    @Test
    fun namesClashOnlyWhenTheTableCanTell() {
        // 완성본: 두 이름이 앱 안 표로 보아 분명히 다른 상품인지. 못 가르면 false(견주지 않아요)
        val cream = ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB")
        fun clash(a: ModelName, b: ModelName) = LabelTables.namesClash(a, b).also { assertEquals(it, LabelTables.namesClash(b, a)) }
        assertFalse(clash(cream, cream))
        assertFalse(clash(cream, ModelName("갤럭시Z폴드8울트라", "크 림", "256 gb")))
        assertTrue(clash(cream, ModelName("갤럭시 Z 폴드8 울트라", "그라파이트", "256GB")))
        assertTrue(clash(cream, ModelName("갤럭시 Z 폴드8 울트라", "크림", "512GB")))
        assertTrue(clash(cream, ModelName("갤럭시 Z 폴드8", "크림", "256GB")))
        // 색이나 용량이 빈칸이면(색 둘이 같은 모델 코드의 이름) 있는 칸만 견줘요
        assertFalse(clash(cream, ModelName("갤럭시 Z 폴드8 울트라", "", "256GB")))
        assertFalse(clash(cream, ModelName("갤럭시 Z 폴드8 울트라")))
        assertTrue(clash(cream, ModelName("갤럭시 Z 폴드8 울트라", "", "512GB")))
        // 표에 없는 색·용량 글(사장님이 고쳐 적은 것)은 견주지 않아요
        assertFalse(clash(cream, ModelName("갤럭시 Z 폴드8 울트라", "아이보리", "256GB")))
        assertFalse(clash(cream, ModelName("갤럭시 Z 폴드8 울트라", "크림", "256")))
        assertFalse(clash(cream, ModelName("폴드8U", "크림", "256GB")))
        // 표에 없는 모델(라벨 글씨 그대로 SM-A999N)은 모델 4자만 견줘요
        val raw = ModelName("SM-A999N", "그레이", "128GB")
        assertTrue(clash(cream, raw))
        assertTrue(clash(raw, ModelName("SM-A998N", "그레이", "128GB")))
        assertFalse(clash(raw, ModelName("SM-A999N", "블랙", "256GB")))
        assertFalse(clash(raw, ModelName("sm a999n", "", "")))
        assertFalse(clash(ModelName("SM-F976N", "크림", "256GB"), cream))
        assertTrue(clash(ModelName("SM-F971N", "크림", "256GB"), cream))
        // 아이폰 이름과 갤럭시 이름은 여기서 견주지 않아요(상품 바코드 첫 세 자리로 이미 갈라요)
        assertFalse(clash(cream, ModelName("아이폰 18 Pro", "블랙", "256GB")))
    }

    @Test
    fun handTypedCapacityIsNotComparedWithTheCode() {
        // 완성본 검토 N1: 사장님이 손으로 적은 용량("256", "256G", "256기가")은 앱 표의 용량 글이 아니에요. 모델 코드와 견주면 맞는 상품 바코드를 옆 박스 것으로 봐요
        for (cap in listOf("256", "256G", "256기가")) {
            assertEquals(cap, true, LabelTables.codeNameAgrees("SMS931EB", ModelName("갤럭시 S25", "네이비", cap)))
            assertEquals(cap, true, LabelTables.skuNameAgrees("SM-F976NZWP", ModelName("갤럭시 Z 폴드8 울트라", "크림", cap)))
        }
        // 앱 표의 용량 글이면 지금처럼 견줘요(빈칸·대소문자는 상관없이)
        assertEquals(false, LabelTables.codeNameAgrees("SMS931EB", ModelName("갤럭시 S25", "네이비", "512GB")))
        assertEquals(false, LabelTables.codeNameAgrees("SMS931EB", ModelName("갤럭시 S25", "네이비", "512 gb")))
        assertEquals(true, LabelTables.codeNameAgrees("SMS931EB", ModelName("갤럭시 S25", "네이비", "256 GB")))
        assertEquals(false, LabelTables.skuNameAgrees("SM-F976NZWP", ModelName("갤럭시 Z 폴드8 울트라", "크림", "512GB")))
        assertEquals(true, LabelTables.skuNameAgrees("SM-F976NZWP", ModelName("갤럭시 Z 폴드8 울트라", "크림", "256GB")))
    }
}
