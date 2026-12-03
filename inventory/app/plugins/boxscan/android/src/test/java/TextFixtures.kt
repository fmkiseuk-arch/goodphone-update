package kr.goodphone.boxscan

import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger

/**
 * 가짜 글씨 엔진(시험용, ML Kit은 폰에서만 돌아요): 정해 둔 줄을 돌려줘요. [gate]가 있으면 그것이 열릴 때까지 읽기가 끝나지 않아요(늦게 오는 결과).
 */
class FakeTextReader(@Volatile override var state: TextState = TextState.READY, @Volatile var lines: List<PixelLine>? = emptyList()) : TextReader {
    @Volatile var gate: CountDownLatch? = null
    val prepares = AtomicInteger()
    val reads = AtomicInteger()

    @Volatile var closed = false

    @Volatile override var lastError: String? = null

    override fun prepare() {
        prepares.incrementAndGet()
    }

    override fun read(img: Luma, timeoutMs: Long): List<PixelLine>? {
        reads.incrementAndGet()
        gate?.await()
        return lines
    }

    /** 진짜 엔진([MlKitTextReader.close])처럼 닫으면 못 쓰는 상태가 돼요(닫기 전에 상태를 읽어야 보고서에 맞는 상태가 남아요). */
    override fun close() {
        closed = true
        state = TextState.UNAVAILABLE
    }

    companion object {
        /** 라벨 칸 [win] 기준 (u, v) 자리의 줄을 자른 그림의 픽셀 자리로. */
        fun at(win: TextWindow, u: Float, v: Float, text: String) =
            PixelLine(text, (u - win.crop.u0) * TEXT_PX_PER_L, (v - win.crop.v0) * TEXT_PX_PER_L)

        /** 갤럭시 A17 그레이 128GB 라벨의 세 줄(사장님 사진에서 잰 자리). */
        val A17_GREY = listOf(
            at(TextWindows.GALAXY, -0.27f, -0.33f, "SM-A175NZAAKOC"),
            at(TextWindows.GALAXY, -0.27f, -0.25f, "이통사용 / 그레이"),
            at(TextWindows.GALAXY, -0.20f, -0.18f, "제조연월 : 202606 (128GB)"),
        )

        /** 아이폰 라벨 한 줄(부품 번호 + 모델·색·용량). */
        val IPHONE_17_PRO = listOf(
            at(TextWindows.IPHONE, 0.28f, -0.46f, "MJRP4KH/A iPhone 17 Pro, Silver, 256GB Model A3256"),
        )
    }
}
