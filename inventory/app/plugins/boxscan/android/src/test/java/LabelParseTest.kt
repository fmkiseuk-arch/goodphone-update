package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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

    private fun at(u: Float, v: Float, text: String) = TextLine(text, u, v)
    private fun galaxyAt(vararg l: TextLine, code: String? = null) = LabelParse.parse("갤럭시", l.toList(), code)

    /** 의심이 아닌 표. 표가 없거나 의심이면 시험이 틀려요(의심도 vote·name이 같아서 그것만 견주면 0.0.14에서도 통과해요). */
    private fun voted(r: LabelText?): LabelText {
        assertNotNull("표가 있어야 해요", r)
        assertFalse("의심이면 안 돼요", r!!.doubt)
        return r
    }

    // 폴드8 자급제 라벨(두 줄)을 실제 엔진이 읽은 모양: 용량은 모델 줄 오른쪽 끝, 색 줄에 제조연월이 붙어요
    private fun fold8(sku: String = "SM-F971NZKPKOD", cap: String = "(256GB)", row2: String = "자가유통용 / 그라파이트 제조연월 : 202609") =
        arrayOf(at(-0.355f, -0.247f, sku), at(0.29f, -0.239f, cap), at(-0.08f, -0.165f, row2))

    @Test
    fun selfDistFromColourRow() {
        val own = galaxy("SM-S947NZVAKOD", "자가유통용 / 코발트 바이올렛", "(256GB)")!!
        assertTrue(own.selfDist)
        assertEquals("코발트 바이올렛", own.name.colour)
        val spaced = galaxy("SM-A175NZKAKOC", "자 가 유 통 용/블랙", "(128GB)")!!
        assertTrue(spaced.selfDist)
        assertEquals("블랙", spaced.name.colour)
        val carrier = galaxy("SM-A175NZKAKOC", "이통사용 / 블랙", "(128GB)")!!
        assertFalse(carrier.selfDist)
        assertEquals("블랙", carrier.name.colour)
        // '/' 없이 자가유통용이 색 앞 나눔 글자로 읽힌 줄
        val noSlash = galaxy("SM-S947NZVAKOD", "자가유통용 코발트 바이올렛", "(256GB)")!!
        assertTrue(noSlash.selfDist)
        assertEquals("코발트 바이올렛", noSlash.name.colour)
        assertFalse(galaxy("SM-A175NZKAKOC", "/ 블랙", "(128GB)")!!.selfDist)
        assertFalse(LabelParse.parse("아이폰", lines("iPhone 15 Pro Max, Natural Titanium, 1TB"))!!.selfDist)
    }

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
        // S26 울트라(S948N)의 A도 256GB라서 숫자 하나 차이 모델이에요(0.1.0): 모델 코드가 없으면 두 번 같게 읽혀야 해요
        assertFalse(s947.sure)
        assertTrue(galaxy("I-S947NZVEKOD-", "#88 / 코발트 바이올렛", "연월: (512GB)")!!.sure)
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
        val cut = galaxy("SM-S942NZVEKOD", "자가유통용 / 코발트 바이올", "(256GB)")!!
        assertTrue(cut.sure)
        assertEquals("코발트 바이올렛", cut.name.colour)
        // 티타늄(3자)은 티타늄 블랙(5자)의 60%라서 맞는지 알 수 없어요(티타늄 제트블랙일 수도): 아는 색이 아니에요(어긋난 것도 아니라서 의심도 아니에요).
        // 0.1.0: 한글 색이 읽혔고 다른 색 이름이 아니면 한 표예요(색은 모델 줄의 색 코드, 0.0.15: 표 없음)
        assertFalse(voted(galaxy("SM-S938NZKAKOO", "자급제 / 티타늄", "(256GB)")).sure)
        // 핑크 골드의 앞(핑크)만 읽혔어요. 핑크는 다른 모델의 색 이름이기도 하지만, 앞부분을 먼저 보니 의심이 아니에요(0.0.15 점검: 견주는 순서). 0.1.0: 한 표
        val pinkGold = voted(galaxy("SM-S942NZDEKOD", "자가유통용 / 핑크", "(256GB)"))
        assertFalse(pinkGold.sure)
        assertEquals("핑크 골드", pinkGold.name.colour)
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
        // 엉터리로 읽힌 모델 줄(그 모델에 없는 색 코드·메모리 글자): 표도 의심도 아니에요(0.0.15)
        assertNull(galaxy("SM-A175NZXAKOC", "이통사용 / 실버", "(128GB)"))   // 그 모델에 없는 색 코드
        assertNull(galaxy("SM-F971NLVEKOC", "이통사용 / 라벤더"))             // 그 모델에 없는 메모리 글자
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
        // 메모리 글자의 용량이 달라요(코드 F = 512GB ↔ 라벨 E = 256GB)
        assertTrue(galaxy("SM-S942NZVEKOD", "이통사용 / 코발트 바이올렛", "(256GB)", code = "SMS942FV")!!.doubt)
        // 코드의 메모리 글자를 모르면 용량은 견주지 않아요(0.1.0: 코드와 라벨의 메모리 글자가 다를 수 있어요. 이통사 폴드 코드 A ↔ 라벨 P)
        assertFalse(galaxy(*a17, code = "SMA175EA")!!.doubt)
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

    @Test fun colourRowWithDateAttached() {
        val r = voted(galaxyAt(*fold8()))                                    // 0.0.14: 의심
        assertEquals("SM-F971NZKP", r.vote)
        assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), r.name)
        assertFalse(r.sure)                                                   // 폴드8 울트라와 숫자 하나 차이: 두 번 같게 읽혀야 해요
        for (row2 in listOf("자가유통용/ 그라파이트 제조연:202609", "자가유통용 / 그라파이트 제소연 :20260", "자가유통용/ 그라파이트제조연월:202609"))
            assertEquals(row2, "SM-F971NZKP", voted(galaxyAt(*fold8(row2 = row2))).vote)
        assertEquals("SM-F971NZKP", voted(galaxyAt(*fold8(sku = "SM-F97INZKPKOD", cap = "(256GB) D"))).vote)
        // 숫자 하나 차이 모델이 없는 색(라벤더)은 한 번 읽어서 아는 색
        assertTrue(voted(galaxyAt(*fold8(sku = "SM-F971NLVPKOD", row2 = "자가유통용 / 라벤더 제조연월 : 202609"))).sure)
        // '제조연월' 낱말을 뗐는지는 라벤더로 봐야 드러나요: 떼면 같음(아는 색), 못 떼면 비슷함(한 표)이에요(0.0.15 점검)
        for (row2 in listOf("자가유통용 / 라벤더 제연:202609", "자가유통용 / 라벤더 제조얼 : 202609", "자가유통용 / 라벤더 제소연 :20260", "자가유통용/ 라벤더제조연:202609"))
            assertTrue(row2, voted(galaxyAt(*fold8(sku = "SM-F971NLVPKOD", row2 = row2))).sure)
        // 낱말에 붙은 '제조연월'을 떼고 남은 두 글자(블루)도 색이에요
        assertTrue(voted(galaxy("SM-F741NLBAKOD", "자급제 / 블루제조연월:202609", "(256GB)")).sure)
        // 지킴(0.0.14도 의심): '제조연월'을 떼고 보니 표의 다른 색 이름이에요
        assertTrue(galaxyAt(*fold8(row2 = "자가유통용 / 크림 제조연월 : 202609"))!!.doubt)
    }

    @Test fun capacityABitAboveTheModelRow() {
        // 모델 줄 오른쪽의 용량이 비스듬해서 0.035 L 위에 읽혔어요(0.0.14: 모델 줄보다 앞이라 버려서 표가 없어요)
        val sku = at(-0.355f, -0.247f, "SM-F971NZKPKOD")
        val colour = at(-0.30f, -0.165f, "자가유통용 / 그라파이트")
        assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), voted(galaxyAt(sku, at(0.29f, -0.282f, "(256GB)"), colour)).name)
        // 지킴(0.0.14도 표 없음): 0.045 L 넘게 위에 있는 용량은 이 줄의 것이 아니에요
        assertNull(galaxyAt(sku, at(0.29f, -0.307f, "(256GB)"), colour))
        // 0.045 L 경계를 양쪽에서 지켜요(0.0.15 점검): 0.043 L 위는 받고 0.047 L 위는 버려요
        assertEquals("SM-F971NZKP", voted(galaxyAt(sku, at(0.29f, -0.290f, "(256GB)"), colour)).vote)
        assertNull(galaxyAt(sku, at(0.29f, -0.294f, "(256GB)"), colour))
    }

    @Test fun upperBoxRowsAreIgnored() {
        val own = arrayOf(at(-0.355f, -0.152f, "SM-F971NZKPKOD"), at(0.18f, -0.142f, "(256GB)"), at(-0.157f, -0.087f, "자가유통용 / 그라파이트 제조연월 : 202609"))
        // 같은 값의 모델 줄이 위에도 보이면(같은 상품이 쌓임) 가장 아래 줄이 기준: 위 박스의 다른 용량 줄에 걸리지 않아요(0.0.14: 용량 둘이라 표가 없어요)
        val sameAbove = arrayOf(at(-0.355f, -0.50f, "SM-F971NZKPKOD"), at(0.18f, -0.49f, "(512GB)"))
        assertEquals("SM-F971NZKP", voted(galaxyAt(*sameAbove, *own)).vote)
        // 위 박스(크림 512GB)의 색·용량 줄이 칸 위쪽에 들어왔어요: 모델 줄보다 0.045 L 넘게 위라서 버려요(0.0.14: 의심)
        val upper = arrayOf(at(0.18f, -0.50f, "(512GB)"), at(-0.16f, -0.44f, "자가유통용/ 크림 제조연:202609"), at(-0.30f, -0.33f, "IMEI1: 000000000000000"))
        assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), voted(galaxyAt(*upper, *own)).name)
        // 지킴(0.0.14도 표 없음): 값이 다른 모델 줄이 둘이면 표가 없어요
        assertNull(galaxyAt(at(-0.355f, -0.50f, "SM-F971NZWPKOD"), *own))
    }

    @Test fun nearColourIsOneVote() {
        // 코발트 바이올렛이 한 글자(자모 하나) 다르게 읽혔어요(0.0.14: 의심)
        val r = voted(galaxyAt(at(-0.34f, -0.215f, "SM-S942NZVEKOD"), at(-0.30f, -0.146f, "자가유통용 / 코발트 바이울렛"), at(-0.30f, -0.085f, "제프연 202611 (256GB)")))
        assertEquals("SM-S942NZVE", r.vote)
        assertEquals(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), r.name)   // 보여 주는 색은 표의 이름
        assertFalse(r.sure)
        // 번호 바코드의 모델 코드가 맞다고 하면 아는 색
        assertTrue(voted(galaxy("SM-S942NZVEKOD", "이통사용 / 코발트 바이울렛", "(256GB)", code = "SMS942EV")).sure)
        // 지킴(0.0.14도 의심): 모델 코드가 다르다고 하거나 용량이 다르면 그대로 의심
        assertTrue(galaxy("SM-S942NZVEKOD", "이통사용 / 코발트 바이울렛", "(256GB)", code = "SMS947EV")!!.doubt)
        assertTrue(galaxy("SM-S942NZVEKOD", "자가유통용 / 코발트 바이울렛", "(512GB)")!!.doubt)
        // 자모가 딱 10개인 그라파이트도 한 글자 차이를 받아요(크림과는 자모 셋 차이)(0.0.15 점검)
        assertFalse(voted(galaxyAt(*fold8(row2 = "자가유통용 / 그라파이드 제조연월 : 202609"))).sure)
        // 앞부분만 견줘요: 한 글자 다르게 읽힌 색 뒤에 모르는 글이 붙어도 한 표예요(0.0.15 점검)
        assertEquals("SM-S942NZVE", voted(galaxy("SM-S942NZVEKOD", "자가유통용 / 코발트 바이울렛 으", "(256GB)")).vote)
    }

    @Test fun nearColourNeedsClearMargin() {
        // '비슷함'이 아닌 색 글(0.0.15: 표 없음, 0.0.14: 의심). 0.1.0: 다른 색 이름이 아니라서 한 표지만, 모델 코드 없이는 아는 색이 아니에요(의심도 아니에요)
        // 짧은 색 이름(자모 10개 미만)은 한 글자 차이를 '비슷함'으로 받지 않아요
        assertFalse(voted(galaxy("SM-S942NZKEKOD", "자가유통용 / 블럭", "(256GB)")).sure)
        // S24 울트라의 티타늄 블랙·티타늄 블루는 자모 둘 차이: 그 사이로 읽힌 글은 어느 쪽인지 몰라요
        assertFalse(voted(galaxy("SM-S928NZKEKOD", "자급제 / 티타늄 블럭", "(256GB)")).sure)
        // 자모 둘이 다르면 '비슷함'이 아니에요
        assertFalse(voted(galaxy("SM-S942NZVEKOD", "자가유통용 / 코발트 바이울랫", "(256GB)")).sure)
        // 티타늄 블랙과는 자모 하나지만 같은 모델의 티타늄 블루와 자모 둘(셋 미만)이라 '비슷함'이 아니에요(0.0.15 점검)
        assertFalse(voted(galaxy("SM-S928NZKEKOD", "자급제 / 티타늄 플랙", "(256GB)")).sure)
        // 코랄레드는 자모 9개라서 한 글자 차이를 '비슷함'으로 받지 않아요(0.0.15 점검)
        assertFalse(voted(galaxy("SM-S931NZREKOD", "자급제 / 코랄래드", "(256GB)")).sure)
    }

    @Test fun unknownTailIsOneVote() {
        // 표의 색 이름 뒤에 모르는 글이 붙어 읽혔어요: 한 표(0.0.14: 의심)
        val r = voted(galaxy("SM-A175NZAAKOC", "이통사용 / 그레이 으", "(128GB)"))
        assertEquals("SM-A175NZAA", r.vote)
        assertFalse(r.sure)
        assertTrue(voted(galaxy("SM-A175NZAAKOC", "이통사용 / 그레이 으", "(128GB)", code = "SMA175AA")).sure)
        // '제조연월'이 낱말 모양으로 안 읽혀서 못 뗀 것도 한 표(라벤더는 숫자 하나 차이 모델이 없지만, 똑같이 읽힌 것이 아니라서 아는 색이 아니에요)
        val lavender = voted(galaxyAt(*fold8(sku = "SM-F971NLVPKOD", row2 = "자가유통용 / 라벤더 체조언월 : 202609")))
        assertEquals("SM-F971NLVP", lavender.vote)
        assertFalse(lavender.sure)
        // 그 이름으로 시작하는 더 긴 색 이름이 표에 있으면(블루 → 블루블랙·블루 쉐도우) 뒤에 붙은 글을 '비슷함'으로 받지 않아요: 의심도 아니에요(0.0.14: 의심).
        // 0.1.0: 다른 색 이름이 아니라서 한 표(0.0.15: 표 없음), 모델 코드 없이는 아는 색이 아니에요
        for (row in listOf("자급제 / 블루블", "자급제 / 블루 블럭", "자급제 / 블루 으"))
            assertFalse(row, voted(galaxy("SM-F741NLBAKOD", row, "(256GB)")).sure)
    }

    @Test fun longerColourIsOther() {
        // '제조연월'을 떼면 표의 색(블루)만 남아요: 같음(0.0.14: 의심)
        assertTrue(voted(galaxy("SM-F741NLBAKOD", "자급제 / 블루 제조연월 : 202609", "(256GB)")).sure)
        // 지킴(0.0.14도 의심): 표의 색(블루)으로 시작하지만 더 긴 다른 색 이름(블루 쉐도우)이에요
        assertTrue(galaxy("SM-F741NLBAKOD", "자급제 / 블루 쉐도우 제조연월 : 202609", "(256GB)")!!.doubt)
        assertTrue(galaxy("SM-F741NLBAKOD", "자급제 / 블루 쉐도우 으", "(256GB)")!!.doubt)
    }

    @Test fun garbageIsNotDoubt() {
        // 색 코드가 그 모델에 없어요(엉터리로 읽힌 모델 줄): 표도 의심도 아니에요(0.0.14: 의심)
        assertNull(galaxyAt(*fold8(sku = "SM-F97INEPKOO")))
        // 엉터리로 읽힌 색 글(0.0.14: 의심, 0.0.15: 표 없음). 0.1.0: 다른 색 이름이 아니라서 한 표(아는 색 아님), 보여 주는 색은 표의 색
        for (row2 in listOf("차카/그리이트 2040", "가/그이트")) {
            val r = voted(galaxyAt(*fold8(row2 = row2)))
            assertFalse(row2, r.sure)
            assertEquals(row2, "그라파이트", r.name.colour)
        }
    }

    @Test fun newModelColourDropsDateWord() {
        // 앱 표에 없는 모델: 보여 줄 색에 '제조연월'이 붙지 않아요(0.0.14: `그라파이트제조연월`)
        val r = voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD")))
        assertEquals("SM-F981NZKP|그라파이트|256GB", r.vote)
        assertEquals(ModelName("SM-F981N", "그라파이트", "256GB"), r.name)
        assertEquals(r.vote, voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", row2 = "자가유통용/ 그라파이트제조연월:202609"))).vote)
        // 지킴: 제트블랙은 '제조연월' 낱말이 아니에요
        assertEquals("SM-F981NZKP|티타늄제트블랙|256GB", voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", row2 = "자급제 / 티타늄 제트블랙"))).vote)
        // 색이 안 읽히고 '제조연월'만 남았으면 색이 없는 것(0.0.14: 색 이름이 `제조연월`인 한 표)
        assertNull(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", row2 = "자가유통용 / 제조연월 : 202609")))
    }

    @Test fun capacityWithoutOpeningBracket() {
        // 용량의 앞 괄호가 안 읽혔어요(실제 엔진: 옆 QR이 붙은 `256GB)마`, 그냥 `256GB)`). 0.0.14·괄호가 꼭 있어야 하는 규칙: 용량이 없어서 표가 없어요
        val r = voted(galaxyAt(*fold8(cap = "256GB)마")))
        assertEquals("SM-F971NZKP", r.vote)
        assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), r.name)
        assertEquals("SM-F971NZKP", voted(galaxyAt(*fold8(cap = "256GB)"))).vote)
        assertEquals("SM-F971NZKV", voted(galaxyAt(*fold8(sku = "SM-F971NZKVKOD", cap = "1tb]"))).vote)
        // 앱 표에 없는 모델도 같아요
        assertEquals("SM-F981NZKP|그라파이트|256GB", voted(galaxyAt(*fold8(sku = "SM-F981NZKPKOD", cap = "256GB)마"))).vote)
        // 표와 다른 용량이면 괄호가 다 있을 때처럼 의심이에요
        assertTrue(galaxyAt(*fold8(cap = "512GB)"))!!.doubt)
        // 받지 않는 것(표가 없어요): 닫는 괄호도 없음 / 단위가 흐림 / 숫자가 흐림 / 숫자 앞에 숫자가 붙음 / 영문이 붙음 / 없는 용량
        for (cap in listOf("256GB 마", "256G8)마", "25668)마", "2566B)", "2S6GB)므", "10256GB)", "X256GB)", "56GB)")) assertNull(cap, galaxyAt(*fold8(cap = cap)))
        assertNull(galaxyAt(*fold8(sku = "SM-F971NZKVKOD", cap = "1T8]")))
        // 괄호가 다 있는 용량 옆에 앞 괄호가 빠진 다른 용량이 있으면 용량이 둘이라 표가 없어요
        assertNull(galaxyAt(*fold8(), at(0.0f, -0.10f, "512GB)")))
    }

    @Test fun carrierFoldAgreesWithCode() {
        val f976 = voted(galaxy("SM-F976NZVPKOC", "이통사용/바이올렛 쉐도우", "(256GB)", code = "SMF976AV"))
        assertEquals("SM-F976NZVP", f976.vote); assertTrue(f976.sure)
        assertTrue(voted(galaxy("SM-F971NZKPKOC", "이통사용/그라파이트", "(256GB)", code = "SMF971AK")).sure)
        assertTrue(galaxy("SM-F971NZKPKOC", "이통사용/그라파이트", "(256GB)", code = "SMF971EK")!!.doubt) // 512 코드(지킴)
    }

    @Test fun s26NewBatchLetter() {
        val r = voted(galaxy("SM-S942NZVWKOC", "이통사용/코발트 바이올렛", "(256GB)", code = "SMS942EV"))
        assertTrue(r.sure)
        assertEquals(ModelName("갤럭시 S26", "코발트 바이올렛", "256GB"), r.name)
    }

    @Test fun capacityUnitMisreads() {
        for (cap in listOf("(256GD)", "(256G0)", "(256GA)", "(256Ga)", "(256GO)", "(256G8)")) {
            assertEquals(cap, "256GB", voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", cap)).name.capacity)
        }
        assertNull(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(256)"))   // 단위가 없으면 아니에요
    }

    @Test fun capacityOneDigitOff() {
        for (cap in listOf("(258G0)", "(250G8)", "(258GD)")) {
            val r = voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", cap))
            assertEquals(cap, "256GB", r.name.capacity)
            assertFalse(cap, r.sure)                                          // 흐린 용량은 한 표
        }
        assertTrue(voted(galaxy("SM-F776NZWAKOC", "이통사용 / 크림", "(258G0)", code = "SMF776AW")).sure) // 코드가 맞다고 하면 아는 색
        assertNull(galaxy("SM-S942NZVEKOC", "이통사용/코발트 바이올렛", "(516GB)"))   // 다른 용량(512)에 가까워요: 의심 아니고 표 없음
    }

    @Test fun garbledShortColourIsOneVote() {
        val r = voted(galaxy("SM-F776NLIAKOC", "이통사용/평크", "(256GB)"))
        assertFalse(r.sure)
        assertEquals(ModelName("갤럭시 Z 플립8", "핑크", "256GB"), r.name)
        assertTrue(voted(galaxy("SM-F776NLIAKOC", "이통사용/광크", "(256GB)", code = "SMF776AI")).sure)
        assertTrue(galaxy("SM-F776NLIAKOC", "이통사용/민트", "(256GB)")!!.doubt)    // 표의 다른 색 이름(지킴)
        assertNull(galaxy("SM-F776NLIAKOC", "이통사용/평크"))                        // 용량이 없으면 표 없음(지킴)
    }

    @Test fun watchColourCodeLine() {
        val w = voted(galaxy("자가유통용", "SM-L355NZSAKOD", "ZS 실버", "32GB"))
        assertTrue(w.sure)
        assertEquals(ModelName("갤럭시 워치9 44mm LTE", "실버", "32GB"), w.name)
        assertEquals("32GB", voted(galaxy("이통사용", "SM-L345NZEAKOC", "2E 크림", "디엠비")).name.capacity) // 용량이 하나뿐인 모델은 용량 줄이 없어도 돼요
        assertFalse(voted(galaxy("SM-L345NZEAKOD", "ZE 크럼", "32GB")).sure)        // 색 오독은 한 표
        assertTrue(galaxy("SM-L345NZEAKOD", "ZE 크림", "64GB")!!.doubt)             // 괄호 없는 용량도 워치는 견줘요
        assertNull(galaxy("SM-L345NZEAKOD", "ZK 크림", "32GB"))                     // 두 글자가 색 코드와 다르면 색 줄이 아니에요
        // 휴대폰 라벨: 괄호 없는 용량은 지금처럼 받지 않아요(지킴)
        assertNull(galaxy("SM-S942NZVEKOC", "이통사용/코발트 바이올렛", "256GB"))
    }

    @Test fun tMisreadAsSeven() {
        assertEquals("SM-F976NZWP", voted(galaxy("SM-F9T6NZWPKOD", "자가유통용/크림", "(256GB)")).vote)
        assertEquals("SM-F776NLIA", voted(galaxy("SM-FT76NLIAKOC", "이통사용/핑크", "(256GB)")).vote)
    }

    @Test fun unknownStorageLetterUsesReadCapacity() {
        val r = voted(galaxy("SM-S947NZVXKOD", "자가유통용 / 코발트 바이올렛", "(256GB)"))
        assertFalse(r.sure)
        assertEquals("256GB", r.name.capacity)
        assertNull(galaxy("SM-S947NZVXKOD", "자가유통용 / 코발트 바이올렛", "(1TB)"))  // 그 모델에 없는 용량
        assertNull(galaxy("SM-S947NZVXKOD", "자가유통용 / 코발트 바이올렛"))          // 용량이 없으면 표 없음
    }

    @Test fun iphoneDottedIAndSlashAsJ() {
        val r = LabelParse.parse("아이폰", lines("MABC4KH/A İPhone 18 Pro, Black, 256GB Model A0000"))!!
        assertEquals("IPHONE|18 PRO|BLACK|256GB", r.vote)
        assertEquals("MXYZ4KH/A", LabelParse.parse("아이폰", lines("MXYZ4KHJA IPhone Air, Space Black, 512GB"))!!.key)
    }

    @Test fun iphoneUnitMisreadsAndLostI() {
        fun read(t: String) = LabelParse.parse("아이폰", lines(t))
        // 0.1.0 시험: 단위 G8, 앞 I가 빠진 Phone
        assertEquals("IPHONE|AIR|SPACE BLACK|512GB", read("MG2Q4KH/A IPhone Air, Space Black, 512G8 Model A3517")!!.vote)
        assertEquals("IPHONE|AIR|SPACE BLACK|512GB", read("MG2Q4KH/A Phone Air, Space Black, 512GB Model A3517")!!.vote)
        assertEquals("IPHONE|17|BLACK|256GB", read("MG6J4KH/A lPhone 17, Black, 2566B Model A3520")!!.vote)
        assertEquals("IPHONE|17 PRO|SILVER|1TB", read("1Phone 17 Pro, Silver, 1T8")!!.vote)
        assertEquals("IPHONE|17|BLACK|256GB", read("|Phone 17, Black, 25668")!!.vote)
        assertFalse(read("Phone Air, Space Black, 512G8")!!.sure)   // 아이폰은 늘 한 표
        assertNull(read("Air, Space Black, 512GB"))                   // PHONE이 없으면 아니에요
        assertNull(read("Phone Air, Space Black, 500G8"))             // 없는 용량
        assertNull(read("Phone Air, Space Black"))                    // 용량이 없으면 아니에요
    }

    @Test fun galaxyDroppedRepeatedDigit() {
        // 0.1.0 시험: SM-F776NZWAKOD가 두 번 다 SM-F76NZWAKOD로(겹친 7 하나 빠짐). 숫자 하나를 겹친 표 모델 가운데 색 코드·메모리 글자가 맞는 것이 하나뿐이면 한 표
        val r = voted(galaxy("SM-F76NZWAKOD", "자가유통용 / 크림", "(256GB)"))
        assertEquals("SM-F776NZWA", r.vote)
        assertEquals("SM-F776NZWA", r.key)
        assertEquals(ModelName("갤럭시 Z 플립8", "크림", "256GB"), r.name)
        assertFalse(r.sure)
        // 현장 두 읽기 그대로(번호 줄은 뺐어요): 둘 다 같은 표가 돼요
        assertEquals("SM-F776NZWA", voted(galaxy("SM-F76NZWAKOD", "자가유용용 7크림", "(258GB)", "제초면 : 202609")).vote)
        assertEquals("SM-F776NZWA", voted(galaxy("SM-F76NZWAKOD", "자가유름용/크림", "256GB)", "제초면 : 202609")).vote)
        // 모델 코드가 맞다고 하면 아는 색(지금 규칙 그대로)
        assertTrue(voted(galaxy("SM-F76NZWAKOD", "자가유통용 / 크림", "(256GB)", code = "SMF776AW")).sure)
        // ZK는 플립7(F766N)·플립8(F776N) 둘 다 있어서 어느 것인지 몰라요
        assertNull(galaxy("SM-F76NZKAKOD", "자가유통용 / 그라파이트", "(256GB)"))
        // 고친 모델에 없는 색 코드·메모리 글자면 아니에요
        assertNull(galaxy("SM-F76NZXAKOD", "자가유통용 / 크림", "(256GB)"))
        assertNull(galaxy("SM-F76NZWXKOD", "자가유통용 / 크림", "(256GB)"))
        // SM이 안 읽힌 줄은 고치지 않아요
        assertNull(galaxy("F76NZWAKOD", "자가유통용 / 크림", "(256GB)"))
        // 바르게 읽힌 줄은 그대로(고치기를 거치지 않아요)
        assertTrue(voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")).sure)
    }

    @Test fun colourAfterSlashReadAsSeven() {
        // 색 줄의 `/`가 `7`로 읽힘(`자가유용용 7크림`): `용` 뒤 `7`도 나눔 글자예요
        assertEquals(ModelName("갤럭시 Z 플립8", "크림", "256GB"), voted(galaxy("SM-F776NZWAKOD", "자가유용용 7크림", "(256GB)")).name)
        assertEquals(ModelName("갤럭시 Z 플립8", "크림", "256GB"), voted(galaxy("SM-F776NZWAKOD", "이통사용 7크림", "(256GB)")).name)
        // `/`가 있는 줄은 그대로
        assertTrue(voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")).sure)
        // `용` 없이 `7` 뒤 한글은 색 줄이 아니에요
        assertNull(galaxy("SM-F776NZWAKOD", "제조 7크림", "(256GB)"))
    }

    // ---- 0.1.0 시험4(매장 27대) ----

    @Test fun iphoneColourMisreadVotesForTheTableColour() {
        // `Burgundy`가 한 번 `Burqundy`로 읽혀도 같은 값의 표예요
        val r = LabelParse.parse("아이폰", lines("MABC4KH/A İPhone 18 Pro, Burqundy, 256GB Model A0000"))!!
        assertEquals("IPHONE|18 PRO|BURGUNDY|256GB", r.vote)
        assertEquals(ModelName("아이폰 18 Pro", "버건디", "256GB"), r.name)
    }

    @Test fun watch40Graphite() {
        val w = voted(galaxy("이통사용", "SM-L345NZKAKOC", "ZK 그라파이트", "32GB"))
        assertTrue(w.sure)
        assertEquals(ModelName("갤럭시 워치9 40mm LTE", "그라파이트", "32GB"), w.name)
    }

    @Test fun capacityUnitLostIsBlurry() {
        // `(256GB)`의 단위가 `0`·`G` 하나로 읽힌 것(`(2560)`): 표의 용량과 같으면 흐린 용량(한 표)
        for (cap in listOf("제조연 202609 (2560)", "(256O)", "(256G)", "(2580)")) {
            val r = voted(galaxy("SM-S731NDBWKOD", "자가유통용 /네이비", cap))
            assertEquals(cap, ModelName("갤럭시 S25 FE", "네이비", "256GB"), r.name)
            assertFalse(cap, r.sure)
        }
        assertNull(galaxy("SM-F971NZKPKOD", "자가유통용 / 그라파이트", "(5120)"))     // 다른 용량(표는 256GB)이면 표 없음
        assertNull(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(256)"))           // 단위가 아예 없으면 지금처럼 아니에요(지킴)
    }

    // ---- 0.1.0 시험5(매장 20대 중 13대) ----

    @Test fun partialReadOnlyForTableModelsWithoutDoubts() {
        // 가까이 대서 라벨 끝이 잘린 읽기: 표 모델은 색·용량을 표에서 가져오니 받아요. 표에 없는 모델은 잘린 색을 믿을 수 없어요
        fun part(vararg t: String) = LabelParse.parse("갤럭시", lines(*t), partial = true)
        assertEquals(LabelParse.parse("갤럭시", lines("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")), voted(part("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")))
        assertNotNull(galaxy("SM-A186NZKAKOD", "자가유통용 / 블랙", "(128GB)"))
        assertNull(part("SM-A186NZKAKOD", "자가유통용 / 블랙", "(128GB)"))
        // 잘린 읽기는 의심을 세지 않아요(잘린 글씨가 표와 어긋나 보일 수 있어요)
        assertTrue(galaxy("SM-F776NZWAKOD", "자가유통용 / 민트", "(256GB)")!!.doubt)
        assertNull(part("SM-F776NZWAKOD", "자가유통용 / 민트", "(256GB)"))
    }

    @Test fun matrixReadNeedsOwnNumberAndIsOneVote() {
        // 네모 코드 자리로 찾은 라벨 칸: 글씨에 그 박스 번호가 있을 때만 받고(옆 박스 라벨일 수 있어요) 늘 한 표예요
        val t = TextTarget(Axis(0f, 0f, 600f, 0f), TextWindows.GALAXY_MATRIX, partial = false, matrix = true)
        val withNumber = lines("CTKSM1125653", "SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")
        val r = voted(parseTarget("갤럭시", "1125653", t, withNumber, null))
        assertFalse(r.sure)
        assertEquals("SM-F776NZWA", r.vote)
        assertNull(parseTarget("갤럭시", "1125653", t, lines("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)"), null))
        assertNull(parseTarget("갤럭시", "1125653", t, null, null))
        // 줄 바코드 칸은 지금 그대로
        val bar = t.copy(matrix = false)
        val plain = lines("SM-F776NZWAKOD", "자가유통용 / 크림", "(256GB)")
        assertEquals(LabelParse.parse("갤럭시", plain), parseTarget("갤럭시", "1125653", bar, plain, null))
    }

    // ---- 완성본(0.1.0-6): 짧은 모델 코드의 씨앗 ----

    @Test
    fun seedAgreementIsSure() {
        // 숫자 하나 차이 모델(폴드8)과 색·용량까지 같은 SKU는 혼자서는 한 표예요
        assertFalse(voted(galaxy("SM-F976NZWPKOD", "자가유통용 / 크림", "(256GB)")).sure)
        // 그 박스 번호 바코드의 짧은 코드 씨앗이 같은 SKU라고 하면 아는 색(두 표, 한 번 읽기로 정해져요)
        assertTrue(voted(galaxy("SM-F976NZWPKOD", "자가유통용 / 크림", "(256GB)", code = "CTKSM")).sure)
        assertTrue(voted(galaxy("SM-F976NZWPKOD", "자가유통용 / 크림", "(256GB)", code = "ctksm")).sure)
        // 겹친 숫자가 빠져 고친 모델 줄, 흐린 용량도 씨앗이 맞다고 하면 아는 색(이통사 코드가 맞다고 할 때와 같아요)
        assertTrue(voted(galaxy("SM-F76NZWAKOD", "자가유통용 / 크림", "(256GB)", code = "CTNQM")).sure)
        assertTrue(voted(galaxy("SM-F776NZWAKOD", "자가유통용 / 크림", "(258G0)", code = "CTNQM")).sure)
    }

    @Test
    fun seedDisagreementIsNotADoubt() {
        // 씨앗과 다르게 읽힌 라벨은 의심이 아니라 보통 읽기예요: 틀린 씨앗은 라벨이 두 번 같게 읽혀서 고쳐요
        val other = voted(galaxy("SM-F971NZWPKOD", "자가유통용 / 크림", "(256GB)", code = "CTKSM"))
        assertEquals("SM-F971NZWP", other.vote)
        assertFalse(other.sure)
        // 숫자 하나 차이 모델이 없는 SKU도 씨앗과 다르면 한 표예요(옆 박스 글씨가 한 번 읽혀서 바로 정해지지 않게): 두 번 같게 읽혀야 씨앗을 이겨요
        val stray = voted(galaxy("SM-S731NDBWKOD", "자가유통용 / 네이비", "(256GB)", code = "CTKSM"))
        assertEquals("SM-S731NDBW", stray.vote)
        assertFalse(stray.sure)
        assertTrue(voted(galaxy("SM-S731NDBWKOD", "자가유통용 / 네이비", "(256GB)", code = "CT03M")).sure)
        // 씨앗이 없는 짧은 코드는 코드가 없는 것과 같아요
        assertFalse(voted(galaxy("SM-F976NZWPKOD", "자가유통용 / 크림", "(256GB)", code = "CT00M")).sure)
        assertTrue(voted(galaxy("SM-S731NDBWKOD", "자가유통용 / 네이비", "(256GB)", code = "CT00M")).sure)
    }
}
