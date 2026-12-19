package kr.goodphone.boxscan

import androidx.camera.core.ImageProxy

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
}

/** zxing-cpp 엔진. 만들 때 네이티브 라이브러리를 불러와서, 실패하면 예외가 나요(부르는 쪽이 받아서 알려 줘요). */
class ZxingEngine : ScanEngine {
    // 꼼꼼히 읽어요(tryHarder). 아이폰 라벨 바코드는 가늘고 촘촘해서, 빠르게만 보면 놓쳐요.
    private val reader = ScanJson.reader(harder = true)
    private val lumaReader = LumaReader(reader)

    override fun read(proxy: ImageProxy, tMs: Long): List<RawRead> = reader.read(proxy).mapNotNull { ScanJson.toRead(it, tMs) }

    override fun read(luma: Luma): List<RawRead> = lumaReader.read(luma)

    override val mode: String get() = lumaReader.mode
}
