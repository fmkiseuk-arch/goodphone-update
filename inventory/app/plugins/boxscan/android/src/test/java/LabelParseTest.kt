package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 라벨 글씨 풀기(0.0.14): 라벨 칸 안의 줄 → 모델·색상·용량, 표를 모을 값, 라벨 열쇠, 아는 색인지, 표와 어긋나는지(의심).
 * 줄은 모두 지어낸 것이에요(번호·IMEI 없음). 글씨 엔진이 흔히 틀리는 모양(빈칸 섞임, `SM`이 `I`로, `GB`가 `68`로)도 넣었어요.
 * 설계 점검 뒤: 앱 표에 있는 갤럭시 모델은 세 줄이 다 읽히고 표와 맞아야 표가 되고(용량까지), 어긋나면 의심이에요.
 */
class LabelParseTest {
    private fun lines(vararg t: String) = t.mapIndexed { i, s -> TextLine(s, -0.3f, -0.4f + i * 0.07f) }

    private fun galaxy(vararg t: String, code: String? = null) = LabelParse.parse("갤럭시", lines(*t), code)

    @Test
    fun galaxyCarrierLabel() {
        val r = galaxy("SM-A175NZAAKOC", "이통사용 / 그레이", "제조연월 : 202606 (128GB)")!!
        assertEquals("SM-A175NZAA", r.vote)
        assertEquals("SM-A175NZAA", r.key)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), r.name)
        assertTrue(r.sure)
        assertFalse(r.doubt)
    }

    @Test
    fun galaxyNoisyOcr() {
        val s947 = galaxy("I-S947NZVAKOD-", "#88 / 코발트 바이올렛", "연월: (256GB)")!!
        assertEquals("SM-S947NZVA", s947.vote)
        assertEquals(ModelName("갤럭시 S26+", "코발트 바이올렛", "256GB"), s947.name)
        assertTrue(s947.sure)
        val spaced = galaxy("SM-A175NZAAKOC", "이 통 사 용 / 그레이 8", "제 조 연 월 : (12868)")!!
        assertTrue(spaced.sure)
        assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), spaced.name)
        // 빈칸으로 끊긴 모델 줄, 하이픈 없음
        assertEquals("SM-A175NZAA", galaxy("SM A175N ZAAKOC", "이통사용 / 그레이", "(128GB)")!!.vote)
        assertEquals("SM-A175NZAA", galaxy("SMA175NZAAKOC", "/ 그레이", "(128GB)")!!.vote)
    }

    @Test
    fun digitLetterFixes() {
        assertEquals("SM-A175NZAA", galaxy("SM-AI75NZAAKOC", "/ 그레이", "(128GB)")!!.vote)
        assertEquals("SM-A175NZAA", galaxy("SM-A17SNZAAKOC", "/ 그레이", "(128GB)")!!.vote)
        assertEquals("SM-A175NZAA", galaxy("SM-A175N2AAKOC", "/ 그레이", "(128GB)")!!.vote)
        assertEquals("SM-S948NLBW", galaxy("SM-S948NL8WKOD", "/ 스카이 블루", "(512GB)")!!.vote)
    }

    @Test
    fun truncatedColourStillSure() {
        val cut = galaxy("SM-S947NZVAKOD", "자가유통용 / 코발트 바이올", "(256GB)")!!
        assertTrue(cut.sure)
        assertEquals("코발트 바이올렛", cut.name.colour)
        // 티타늄(3자)은 티타늄 블랙(5자)의 60%라서 맞는지 알 수 없어요(티타늄 제트블랙일 수도): 표가 없어요(어긋난 것도 아니라서 의심도 아니에요)
        assertNull(galaxy("SM-S938NZKAKOO", "자급제 / 티타늄", "(256GB)"))
    }

    @Test
    fun sureNeedsCapacityToo() {
        // S26 코발트 바이올렛 256GB: 세 줄이 다 맞으면 아는 색
        val ok = galaxy("SM-S942NZVEKOD", "자가유통용 / 코발트 바이올렛", "(256GB)")!!
        assertTrue(ok.sure)
        assertEquals(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), ok.name)
        // 2를 7로 잘못 읽음: S26+의 메모리 글자 E는 512GB인데 라벨은 256GB → 의심
        val s947 = galaxy("SM-S947NZVEKOD", "자가유통용 / 코발트 바이올렛", "(256GB)")!!
        assertTrue(s947.doubt)
        assertFalse(s947.sure)
        // E를 F로 잘못 읽음: S26의 F는 512GB → 의심
        assertTrue(galaxy("SM-S942NZVFKOD", "자가유통용 / 코발트 바이올렛", "(256GB)")!!.doubt)
    }

    @Test
    fun contradictionIsDoubt() {
        // 한글 색이 표의 그 색 코드 이름과 달라요
        assertTrue(galaxy("SM-A175NZAAKOC", "이통사용 / 블랙", "(128GB)")!!.doubt)
        // 그 모델에 없는 색 코드(용량은 맞아도)
        assertTrue(galaxy("SM-A175NZXAKOC", "이통사용 / 실버", "(128GB)")!!.doubt)
        // 그 모델에 없는 메모리 글자(색·용량 줄이 빠져도 의심)
        assertTrue(galaxy("SM-F971NLVEKOC", "이통사용 / 라벤더")!!.doubt)
        // S25+ 블루블랙을 울트라로 잘못 읽음(S938N ZK = 티타늄 블랙)
        assertTrue(galaxy("SM-S938NZKAKOO", "자급제 / 블루블랙", "(256GB)")!!.doubt)
        // 용량만 읽혀도 표와 다르면 의심
        assertTrue(galaxy("SM-S942NZVFKOD", "(256GB)")!!.doubt)
    }

    @Test
    fun partialTableReadHasNoVote() {
        assertNull(galaxy("SM-A175NZAAKOC")) // 모델 줄만
        assertNull(galaxy("SM-A175NZAAKOC", "이통사용 / 그레이")) // 용량 없음
        assertNull(galaxy("SM-A175NZAAKOC", "(128GB)")) // 색 없음
    }

    @Test
    fun newModelVotesColourAndCapacity() {
        val r = galaxy("SM-A186NZKAKOC", "이통사용 / 코발트 바이올렛", "(128GB)")!!
        assertEquals("SM-A186NZKA|코발트바이올렛|128GB", r.vote)
        assertEquals("SM-A186NZKA", r.key)
        assertEquals(ModelName("SM-A186N", "코발트 바이올렛", "128GB"), r.name)
        assertFalse(r.sure)
        assertFalse(r.doubt)
        // 띄어쓰기만 다르면 같은 표
        assertEquals(r.vote, galaxy("SM-A186NZKAKOC", "이통사용 / 코발트바이올렛", "(128GB)")!!.vote)
        // 색이나 용량이 없으면 표가 없어요(보여 줄 색·용량도 두 번 같게 읽혀야 해서)
        assertNull(galaxy("SM-A186NZKAKOC", "(128GB)"))
        assertNull(galaxy("SM-A186NZKAKOC", "이통사용 / 블랙"))
        // 앞의 SM이 안 읽힌 새 모델은 받지 않아요(아무 글자나 모델로 잡지 않게)
        assertNull(galaxy("A186NZKAKOC", "이통사용 / 블랙", "(128GB)"))
    }

    @Test
    fun codeDisagreementIsDoubt() {
        val a17 = arrayOf("SM-A175NZAAKOC", "이통사용 / 그레이", "제조연월 : 202606 (128GB)")
        assertTrue(galaxy(*a17, code = "SMA175AA")!!.sure)
        // 번호 바코드의 모델 코드(SM + 모델 4자 + 메모리 + 색 둘째 글자)와 모델 4자가 달라요
        assertTrue(galaxy(*a17, code = "SMA165AA")!!.doubt)
        // 메모리 글자가 달라요
        assertTrue(galaxy(*a17, code = "SMA175EA")!!.doubt)
        // 색 둘째 글자가 달라요
        assertTrue(galaxy(*a17, code = "SMA175AK")!!.doubt)
        // 표에 없는 모델도 모델 코드와 맞춰 봐요
        assertTrue(galaxy("SM-S957NZVEKOC", "/ 코발트 바이올렛", "(256GB)", code = "SMS951EV")!!.doubt)
        assertFalse(galaxy("SM-S951NZVEKOC", "/ 코발트 바이올렛", "(256GB)", code = "SMS951EV")!!.doubt)
        // 모델 코드 모양이 아니면 보지 않아요
        assertTrue(galaxy(*a17, code = "SMA17")!!.sure)
    }

    @Test
    fun lookalikeNeedsCode() {
        // 최종 검토 C1: A36·A37은 모델 숫자 하나만 다르고 어썸 라벤더 128GB(LV, A)가 같아요. 숫자 하나를 잘못 읽으면 색·용량 줄로도 못 가려서,
        // 모델 코드가 없는 박스(자급제)에서는 한 번 읽어서 정하지 않아요(한 표: 두 번 같게 읽혀야 해요)
        val a37 = galaxy("SM-A376NLVAKOD", "자급제 / 어썸 라벤더", "(128GB)")!!
        assertEquals(ModelName("갤럭시 A37 5G", "어썸 라벤더", "128GB"), a37.name)
        assertEquals("SM-A376NLVA", a37.vote)
        assertFalse(a37.sure)
        assertFalse(a37.doubt)
        // 번호 바코드의 모델 코드가 맞다고 하면 아는 색(두 표)
        assertTrue(galaxy("SM-A376NLVAKOD", "이통사용 / 어썸 라벤더", "(128GB)", code = "SMA376AV")!!.sure)
        // 폴드8 ↔ 폴드8 울트라(1 ↔ 6): 크림 512GB
        assertFalse(galaxy("SM-F976NZWIKOD", "자급제 / 크림", "(512GB)")!!.sure)
        // 쌍둥이가 없는 색은 그대로 아는 색(A37 어썸 화이트 ZW: A36에는 ZW가 없어요)
        assertTrue(galaxy("SM-A376NZWAKOD", "자급제 / 어썸 화이트", "(128GB)")!!.sure)
    }

    @Test
    fun stackLinesHaveNoVote() {
        // 위 박스(S25 FE)의 세 줄이 칸 위쪽에, 이 박스(S25 네이비)의 세 줄이 아래에: 모델 줄이 둘이라 표가 없어요
        assertNull(galaxy("SM-S731NZKWKOD", "자급제 / 제트블랙", "(256GB)", "SM-S931NDBEKOD", "자급제 / 네이비", "(256GB)"))
        // 위 박스의 색·용량 줄만 들어왔으면 모델 줄부터 아래만 봐요
        val own = galaxy("자급제 / 제트블랙", "(512GB)", "SM-S931NDBEKOD", "자급제 / 네이비", "(256GB)")!!
        assertTrue(own.sure)
        assertEquals(ModelName("갤럭시 S25", "네이비", "256GB"), own.name)
        // 모델 줄 아래에 색이 둘이거나 용량이 둘이면 표가 없어요
        assertNull(galaxy("SM-S931NDBEKOD", "자급제 / 네이비", "자급제 / 아이스블루", "(256GB)"))
        assertNull(galaxy("SM-S931NDBEKOD", "자급제 / 네이비", "(256GB)", "(512GB)"))
        // 아이폰 줄이 둘이면(나란히 놓인 박스) 표가 없어요
        assertNull(LabelParse.parse("아이폰", lines("iPhone 17 Pro, Silver, 256GB", "iPhone 17 Pro Max, Silver, 256GB")))
    }

    @Test
    fun numberBarcodeTextIsNotAModelLine() {
        // 번호 바코드 아래 글씨(모델 코드 + 번호): 메모리 글자 N이 지역 자리에 맞아도 모델 줄로 잡지 않아요(뒤에 숫자가 이어져요)
        assertNull(galaxy("SMS928NK12345678", "자급제 / 티타늄 블랙", "(1TB)"))
        assertNull(galaxy("SMA175AA0000000X"))
        assertNull(galaxy("IMEI1: 000000000000000"))
        // 위 박스의 번호 글씨가 이 박스 모델 줄 위에 있어도 이 박스 것만
        val r = galaxy("SMS928NK12345678", "SM-A175NZAAKOC", "이통사용 / 그레이", "(128GB)")!!
        assertTrue(r.sure)
        assertEquals("SM-A175NZAA", r.vote)
    }

    @Test
    fun iphoneNeverSure() {
        val r = LabelParse.parse("아이폰", lines("MJRP4KH/A iPhone 18 Pro, Black, 256GB Model A3714", "Product of China"))!!
        assertEquals("IPHONE|18 PRO|BLACK|256GB", r.vote)
        assertEquals("MJRP4KH/A", r.key)
        assertEquals(ModelName("아이폰 18 Pro", "블랙", "256GB"), r.name)
        // 아이폰은 세대가 달라도 색이 같아서(15·16 블랙, Pro·Pro Max) 한 번 읽어서는 정하지 않아요
        assertFalse(r.sure)
        assertFalse(r.doubt)
        val max = LabelParse.parse("아이폰", lines("iPhone 15 Pro Max, Natural Titanium, 1TB"))!!
        assertEquals(ModelName("아이폰 15 Pro Max", "내추럴 티타늄", "1TB"), max.name)
        assertNull(max.key)
        assertFalse(max.sure)
        assertEquals(ModelName("아이폰 Air", "스카이 블루", "256GB"), LabelParse.parse("아이폰", lines("iPhone Air, Sky Blue, 256GB"))!!.name)
        assertEquals(ModelName("아이폰 16e", "화이트", "128GB"), LabelParse.parse("아이폰", lines("iPhone 16e, White, 128GB"))!!.name)
        // 부품 번호가 둘이면(다른 박스 것이 섞임) 라벨 열쇠는 없어요
        assertNull(LabelParse.parse("아이폰", lines("MJRP4KH/A iPhone 17 Pro, Silver, 256GB", "MJRQ4KH/A"))!!.key)
    }

    @Test
    fun iphoneUnknownModelNotSure() {
        val r = LabelParse.parse("아이폰", lines("iPhone 19 Pro, Black, 256GB"))!!
        assertFalse(r.sure)
        assertEquals(ModelName("아이폰 19 Pro", "블랙", "256GB"), r.name)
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
        assertNull(galaxy("이통사용 / 그레이", "(128GB)"))
        assertNull(LabelParse.parse("아이폰", lines("iPhone 18 Pro, Black, 250GB"))) // 없는 용량
        assertNull(LabelParse.parse("갤럭시", emptyList()))
    }
}
