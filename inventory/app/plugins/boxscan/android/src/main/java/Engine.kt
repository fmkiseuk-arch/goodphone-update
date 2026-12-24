package kr.goodphone.boxscan

import androidx.camera.core.ImageProxy
import zxingcpp.BarcodeReader

/**
 * 바코드 엔진. 폰에서는 zxing-cpp([ZxingEngine])이고, 시험에서는 가짜를 끼워요.
 * 엔진의 네이티브 라이브러리는 폰에서만 돌아서, 찍는 화면의 흐름(번호가 들어가고, 고치고, 결과를 돌려주는 것)을
 * 폰 없이 시험하려면 갈아 끼울 수 있어야 해요.
 */
interface ScanEngine {
    /** 카메라 영상 전체를 읽어요. 읽은 자리는 바로 선 영상 좌표, [tMs]는 그 영상의 시각(찍기 시작부터 ms). */
    fun read(proxy: ImageProxy, tMs: Long): List<RawRead>

    /** 밝기 그림을 읽어요. 읽은 자리는 그 그림의 좌표예요. */
    fun read(luma: Luma): List<RawRead>

    /** 시험용 표시: 밝기 그림을 엔진에 넘긴 방식("A8" 또는 "ARGB"). */
    val mode: String

    /** [read]를 둘로 나눈 앞쪽: 짧게 걸리는 줄 바코드만. 나누지 않는 엔진은 여기서 다 읽고 [rest]는 비어요. */
    fun bars(proxy: ImageProxy, tMs: Long): List<RawRead> = read(proxy, tMs)

    /** [read]를 둘로 나눈 뒤쪽(네모 코드 · 뒤집힌 색). 영상을 닫기 전에 꼭 [RestRead.release]를 불러요. */
    fun rest(proxy: ImageProxy, tMs: Long): RestRead = RestRead.NONE

    /** [sure]는 손본 그림(또렷하게 · 뒤집어)을 읽을 때: 같은 값이 여러 줄에서 나와야 받아요([ScanJson.SURE_LINES]). */
    fun bars(luma: Luma, sure: Boolean = false): List<RawRead> = read(luma)

    fun rest(luma: Luma): RestRead = RestRead.NONE

    /** 다 썼어요: 돕는 스레드를 돌려보내요. 읽는 중이던 것은 마저 해요. */
    fun close() {}
}

/**
 * zxing-cpp 엔진. 만들 때 네이티브 라이브러리를 불러와서, 실패하면 예외가 나요(부르는 쪽이 받아서 알려 줘요).
 * [crew]가 있으면 한 장을 나눠서 같이 읽어요.
 */
class ZxingEngine(crew: ScanCrew? = null) : ScanEngine by SplitEngine(ZxingParts(), crew)

/** 나눠 읽는 몫마다 엔진에 시키는 것. 엔진은 폰에서만 돌아서, 시험이 이것만이라도 볼 수 있게 읽개와 따로 둬요. */
internal object PartOptions {
    val bars = ScanJson.options(ScanJson.BARS)
    val sure = ScanJson.options(ScanJson.BARS, minLines = ScanJson.SURE_LINES)
    val squares = ScanJson.options(ScanJson.SQUARES)
    val both = ScanJson.options(ScanJson.SQUARES, invert = true)
}

/** 진짜 읽기. 읽개는 시키는 것만 들고 있어서 여러 스레드가 같이 써도 돼요. */
private class ZxingParts : PartReader {
    private val barReader = BarcodeReader(PartOptions.bars)
    private val sureReader = BarcodeReader(PartOptions.sure)
    private val squareReader = BarcodeReader(PartOptions.squares)
    private val bothReader = BarcodeReader(PartOptions.both)
    private val lumaBars = LumaReader(barReader)
    private val lumaSure = LumaReader(sureReader)
    private val lumaSquares = LumaReader(squareReader)
    private val lumaBoth = LumaReader(bothReader)

    private fun BarcodeReader.frame(proxy: ImageProxy, tMs: Long): List<RawRead> = read(proxy).mapNotNull { ScanJson.toRead(it, tMs) }

    override fun bars(proxy: ImageProxy, tMs: Long, sure: Boolean): List<RawRead> = (if (sure) sureReader else barReader).frame(proxy, tMs)
    override fun bars(luma: Luma, sure: Boolean): List<RawRead> = (if (sure) lumaSure else lumaBars).read(luma)
    override fun squares(proxy: ImageProxy, tMs: Long, both: Boolean): List<RawRead> = (if (both) bothReader else squareReader).frame(proxy, tMs)
    override fun squares(luma: Luma, both: Boolean): List<RawRead> = (if (both) lumaBoth else lumaSquares).read(luma)
    override val mode: String get() = lumaBars.mode
}
