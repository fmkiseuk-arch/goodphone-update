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
        assertFalse(LabelTables.codeColourSure("SMF971EV")) // 폴드8: 그 모델에 없는 메모리 글자(코드 모양이 달라요)
        assertFalse(LabelTables.codeColourSure("SMA175AX")) // 그 둘째 글자의 색이 없어요
        assertFalse(LabelTables.codeColourSure("8806097679431"))
    }

    @Test
    fun iphoneColoursKnown() {
        assertTrue("COSMIC ORANGE" in LabelTables.iphoneColours("17 PRO")!!)
        assertFalse("BLACK" in LabelTables.iphoneColours("16 PRO")!!) // 16 Pro는 블랙 티타늄
        assertEquals(setOf("BLACK", "SILVER"), LabelTables.iphoneColours("18 PRO"))
        assertTrue("SKY BLUE" in LabelTables.iphoneColours("AIR")!!)
        assertNull(LabelTables.iphoneColours("19 PRO"))
    }

    @Test
    fun appleColourKo() {
        assertEquals("블랙 티타늄", LabelTables.appleColourKo("BLACK TITANIUM"))
        assertEquals("딥 블루", LabelTables.appleColourKo("Deep Blue"))
        assertEquals("실버", LabelTables.appleColourKo("SILVER"))
        // 모르는 낱말은 영어 그대로(아는 낱말만 바꿔요)
        assertEquals("Foo 블랙", LabelTables.appleColourKo("Foo Black"))
    }
}
