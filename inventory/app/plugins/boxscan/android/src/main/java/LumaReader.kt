package kr.goodphone.boxscan

import android.graphics.Bitmap
import zxingcpp.BarcodeReader
import java.nio.ByteBuffer

/**
 * 밝기 그림([Luma])을 바코드 엔진에 넘겨요.
 * 엔진은 ALPHA_8 비트맵(1픽셀 1바이트)을 밝기 그림으로 읽어요(zxing-cpp 안드로이드 JNI: A_8 → Lum).
 * 혹시 안 되는 폰이면 ARGB 비트맵으로 바꿔서 넘기고, 그 뒤로는 계속 그렇게 해요.
 */
class LumaReader(private val reader: BarcodeReader) {
    @Volatile private var useArgb = false

    /** 지금 어떤 방식으로 넘기는지(시험용 표시). */
    val mode: String get() = if (useArgb) "ARGB" else "A8"

    fun read(l: Luma): List<RawRead> {
        if (l.w == 0 || l.h == 0) return emptyList()
        if (!useArgb) {
            try {
                return decode(alpha8(l))
            } catch (e: RuntimeException) {
                // 엔진이 이 비트맵 형식을 못 받는 폰일 때만 바꿔요. 다른 오류(메모리 부족 등)는 그대로 알려요.
                if (e.message?.contains("Unsupported image format") != true) throw e
                useArgb = true
            }
        }
        return decode(argb(l))
    }

    private fun decode(bmp: Bitmap): List<RawRead> = try {
        reader.read(bmp).mapNotNull { ScanJson.toRead(it) }
    } finally {
        bmp.recycle()
    }

    private fun alpha8(l: Luma): Bitmap {
        val bmp = Bitmap.createBitmap(l.w, l.h, Bitmap.Config.ALPHA_8)
        if (bmp.rowBytes == l.w) {
            bmp.copyPixelsFromBuffer(ByteBuffer.wrap(l.px))
        } else {
            // 줄마다 빈칸이 붙는 폰: 줄 간격에 맞춰 옮겨 담아요
            val buf = ByteBuffer.allocate(bmp.rowBytes * l.h)
            for (y in 0 until l.h) {
                buf.position(y * bmp.rowBytes)
                buf.put(l.px, y * l.w, l.w)
            }
            buf.rewind()
            bmp.copyPixelsFromBuffer(buf)
        }
        return bmp
    }

    private fun argb(l: Luma): Bitmap {
        val px = IntArray(l.w * l.h) { i ->
            val v = l.px[i].toInt() and 0xFF
            (0xFF shl 24) or (v shl 16) or (v shl 8) or v
        }
        return Bitmap.createBitmap(px, l.w, l.h, Bitmap.Config.ARGB_8888)
    }
}
