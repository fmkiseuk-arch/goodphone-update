package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.SystemClock
import androidx.exifinterface.media.ExifInterface
import java.io.File
import kotlin.math.max

/** 사진 한 장을 읽은 결과. [reads]는 바로 세운 사진의 좌표예요. */
data class PhotoResult(val width: Int, val height: Int, val reads: List<RawRead>, val decodeMs: Long, val passes: List<Int>)

/**
 * 사진 한 장에서 바코드를 모두 찾아요(찍는 화면의 [사진으로 읽기]와 예전 한 장 찍기가 같이 써요).
 * 1) 원래 화질에 가깝게(긴 변 4096px 안쪽) 2) 절반 크기로 한 번 더 — 흐리거나 아주 큰 바코드는 작게 볼 때 더 잘 읽혀요.
 */
object PhotoDecoder {
    private fun unscale(box: Box, scale: Float): Box = Box(box.l / scale, box.t / scale, box.r / scale, box.b / scale)

    /** 사진을 [sample]만큼 줄여서 열어요. 메모리가 모자라면 더 줄여서 다시 열어요(오래된 폰). */
    private fun open(file: File, sample: Int): Bitmap {
        var s = sample
        while (true) {
            try {
                return BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = s })
                    ?: throw IllegalStateException("사진 파일을 열지 못했어요")
            } catch (e: OutOfMemoryError) {
                if (s >= 16) throw e
                s *= 2
            }
        }
    }

    private fun readAt(file: File, sample: Int, w: Int): List<RawRead> {
        val bmp = open(file, sample)
        val scale = bmp.width.toFloat() / w
        return try {
            ScanJson.reader(harder = true).read(bmp).mapNotNull { r -> ScanJson.toRead(r)?.let { it.copy(box = unscale(it.box, scale)) } }
        } finally {
            bmp.recycle()
        }
    }

    fun decode(file: File): PhotoResult {
        val started = SystemClock.elapsedRealtime()
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val w = bounds.outWidth
        val h = bounds.outHeight
        val rotation = ExifInterface(file.absolutePath).rotationDegrees

        var sample = 1
        while (max(w, h) / sample > 4096) sample *= 2
        val full = readAt(file, sample, w)
        val half = readAt(file, sample * 2, w)

        val upW = if (rotation % 180 == 0) w else h
        val upH = if (rotation % 180 == 0) h else w
        val reads = dedup(full + half).map { it.copy(box = upright(it.box, rotation, w, h)) }
        return PhotoResult(upW, upH, reads, SystemClock.elapsedRealtime() - started, listOf(full.size, half.size))
    }
}
