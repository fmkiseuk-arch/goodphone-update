package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 라벨 글씨 풀기(0.0.14): 라벨 칸 안의 줄 → 모델·색상·용량, 표를 모을 값, 라벨 열쇠, 아는 색인지.
 * 줄은 모두 지어낸 것이에요(번호·IMEI 없음). 글씨 엔진이 흔히 틀리는 모양(빈칸 섞임, `SM`이 `I`로, `GB`가 `68`로)도 넣었어요.
 */
class LabelParseTest {
    private fun lines(vararg t: String) = t.mapIndexed { i, s -> TextLine(s, -0.3f, -0.4f + i * 0.07f) }

    @Test
    fun galaxyCarrierLabel() {
        val r = LabelParse.parse("갤럭시", lines("SM-A175NZAAKOC", "이통사용 / 그레이", "제조연월 : 202606 (128GB)"))!!
        assertEquals("SM-A175NZAA", r.vote)
        assertEquals("SM-A175NZAA", r.key)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), r.name)
        assertTrue(r.sure)
    }

    @Test
    fun galaxyNoisyOcr() {
        val s947 = LabelParse.parse("갤럭시", lines("I-S947NZVAKOD-", "#88 / 코발트 바이올렛", "연월: (256GB)"))!!
        assertEquals("SM-S947NZVA", s947.vote)
        assertEquals(ModelName("갤럭시 S26+", "코발트 바이올렛", "256GB"), s947.name)
        assertTrue(s947.sure)
        val spaced = LabelParse.parse("갤럭시", lines("SM-A175NZAAKOC", "이 통 사 용 / 그레이 8", "제 조 연 월 : (12868)"))!!
        assertTrue(spaced.sure)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), spaced.name)
        // 빈칸으로 끊긴 모델 줄, 하이픈 없음
        assertEquals("SM-A175NZAA", LabelParse.parse("갤럭시", lines("SM A175N ZAAKOC"))!!.vote)
        assertEquals("SM-A175NZAA", LabelParse.parse("갤럭시", lines("SMA175NZAAKOC"))!!.vote)
    }

    @Test
    fun digitLetterFixes() {
        assertEquals("SM-A175NZAA", LabelParse.parse("갤럭시", lines("SM-AI75NZAAKOC"))!!.vote)
        assertEquals("SM-A175NZAA", LabelParse.parse("갤럭시", lines("SM-A17SNZAAKOC"))!!.vote)
        assertEquals("SM-A175NZAA", LabelParse.parse("갤럭시", lines("SM-A175N2AAKOC"))!!.vote)
        assertEquals("SM-S948NLBW", LabelParse.parse("갤럭시", lines("SM-S948NL8WKOD"))!!.vote)
    }

    @Test
    fun truncatedColourStillSure() {
        val cut = LabelParse.parse("갤럭시", lines("SM-S947NZVAKOD", "자가유통용 / 코발트 바이올", "(256GB)"))!!
        assertTrue(cut.sure)
        assertEquals("코발트 바이올렛", cut.name.colour)
        // 티타늄(3자)은 티타늄 블랙(5자)의 60%라서 아는 색이 아니에요(티타늄 제트블랙과 헷갈릴 수 있어요)
        val short = LabelParse.parse("갤럭시", lines("SM-S938NZKAKOO", "자급제 / 티타늄", "(256GB)"))!!
        assertFalse(short.sure)
        assertEquals(ModelName("갤럭시 S25 울트라", "티타늄 블랙", "256GB"), short.name)
    }

    @Test
    fun colourMismatchNotSure() {
        val r = LabelParse.parse("갤럭시", lines("SM-A175NZAAKOC", "이통사용 / 블랙", "(128GB)"))!!
        assertFalse(r.sure)
        assertEquals("그레이", r.name.colour) // 모델 줄의 색 코드(ZA)를 표로 바꾼 것
    }

    @Test
    fun skuWithoutColourLine() {
        val r = LabelParse.parse("갤럭시", lines("SM-A175NZAAKOC"))!!
        assertFalse(r.sure)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), r.name)
    }

    @Test
    fun unknownModelNeedsSm() {
        val r = LabelParse.parse("갤럭시", lines("SM-A186NZKAKOC", "이통사용 / 블랙", "(128GB)"))!!
        assertEquals("SM-A186NZKA", r.vote)
        assertEquals(ModelName("SM-A186N", "블랙", "128GB"), r.name)
        assertFalse(r.sure)
        // 앞의 SM이 안 읽힌 새 모델은 받지 않아요(아무 글자나 모델로 잡지 않게)
        assertNull(LabelParse.parse("갤럭시", lines("A186NZKAKOC", "이통사용 / 블랙")))
        // 표에 있는 모델인데 모르는 색 코드: 읽은 한글 색을 써요(아는 색은 아니에요)
        val odd = LabelParse.parse("갤럭시", lines("SM-A175NZXAKOC", "이통사용 / 실버"))!!
        assertEquals(ModelName("갤럭시 A17", "실버", "128GB"), odd.name)
        assertFalse(odd.sure)
    }

    @Test
    fun hriIsNotSku() {
        // 번호 줄 바코드 아래 글씨(모델 코드 + 숫자): 지역 글자 자리가 맞지 않아요
        assertNull(LabelParse.parse("갤럭시", lines("SMA175AA0000000X")))
        assertNull(LabelParse.parse("갤럭시", lines("IMEI1: 000000000000000")))
    }

    @Test
    fun iphoneLine() {
        val r = LabelParse.parse("아이폰", lines("MJRP4KH/A iPhone 18 Pro, Black, 256GB Model A3714", "Product of China"))!!
        assertEquals("IPHONE|18 PRO|BLACK|256GB", r.vote)
        assertEquals("MJRP4KH/A", r.key)
        assertEquals(ModelName("아이폰 18 Pro", "블랙", "256GB"), r.name)
        assertTrue(r.sure)
        val max = LabelParse.parse("아이폰", lines("iPhone 15 Pro Max, Natural Titanium, 1TB"))!!
        assertEquals(ModelName("아이폰 15 Pro Max", "내추럴 티타늄", "1TB"), max.name)
        assertNull(max.key)
        assertTrue(max.sure)
        assertEquals(ModelName("아이폰 Air", "스카이 블루", "256GB"), LabelParse.parse("아이폰", lines("iPhone Air, Sky Blue, 256GB"))!!.name)
        assertEquals(ModelName("아이폰 16e", "화이트", "128GB"), LabelParse.parse("아이폰", lines("iPhone 16e, White, 128GB"))!!.name)
    }

    @Test
    fun iphoneUnknownModelNotSure() {
        val r = LabelParse.parse("아이폰", lines("iPhone 19 Pro, Black, 256GB"))!!
        assertFalse(r.sure)
        assertEquals(ModelName("아이폰 19 Pro", "블랙", "256GB"), r.name)
    }

    @Test
    fun iphoneWrongColourForModel() {
        // 18을 16으로 잘못 읽은 것: 16 Pro에는 블랙이 없어요(블랙 티타늄) → 아는 색이 아니에요
        assertFalse(LabelParse.parse("아이폰", lines("iPhone 16 Pro, Black, 256GB"))!!.sure)
    }

    @Test
    fun iphoneSplitLines() {
        val split = listOf(TextLine("Black, 256GB Model A3714", 0.9f, -0.47f), TextLine("MJRP4KH/A iPhone 18 Pro,", -0.1f, -0.46f))
        val r = LabelParse.parse("아이폰", split)!!
        assertEquals("IPHONE|18 PRO|BLACK|256GB", r.vote)
        assertEquals("MJRP4KH/A", r.key)
    }

    @Test
    fun noLabelText() {
        assertNull(LabelParse.parse("아이폰", lines("Product of China Origin of other items as marked thereon")))
        assertNull(LabelParse.parse("갤럭시", lines("이통사용 / 그레이", "(128GB)")))
        assertNull(LabelParse.parse("아이폰", lines("iPhone 18 Pro, Black, 250GB"))) // 없는 용량
        assertNull(LabelParse.parse("갤럭시", emptyList()))
    }
}
