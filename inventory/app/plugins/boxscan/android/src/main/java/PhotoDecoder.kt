package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.SystemClock
import androidx.exifinterface.media.ExifInterface
import java.io.File
import kotlin.math.max

/**
 * 사진 한 장을 읽은 결과. [reads]는 바로 세운 사진의 좌표예요.
 * [passes] = 단계별로 읽은 바코드 수, [steps] = 실제로 한 읽기들("그대로", "곧게", "2배"…), [skew] = 잰 기울기(도). 시험용 표시예요.
 */
data class PhotoResult(
    val width: Int,
    val height: Int,
    val reads: List<RawRead>,
    val decodeMs: Long,
    val passes: List<Int>,
    val steps: List<String> = emptyList(),
    val skew: Float = 0f,
)

/**
 * 사진 한 장에서 바코드를 모두 찾아요(찍는 화면의 [사진으로 읽기], 사진 파일에서 읽기, 예전 한 장 찍기가 같이 써요).
 * - 큰 사진(긴 변 2600px 넘음): 원래 화질에 가깝게(긴 변 4096px 안쪽) 한 번 읽고, 절반쯤으로 줄인 그림을 아래 순서로 읽어요.
 * - 그 뒤(작은 사진은 처음부터): 그대로 → 기울었으면 곧게 세워서 → 2배로 키워서 → (긴 변 2000px 안쪽이면) 3배로.
 *   카톡으로 줄어든 사진의 가는 아이폰 바코드, 비스듬히 찍은 사진이 이 순서에서 읽혀요([readLabel]).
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

    /** 줄인 그림을 밝기 그림으로 바꿔 [readLabel] 순서로 읽어요. 읽은 자리는 원래 사진 좌표로 돌려줘요. */
    private fun readHard(file: File, sample: Int, w: Int): LabelRead {
        val bmp = open(file, sample)
        val scale = bmp.width.toFloat() / w
        val luma = try {
            val px = IntArray(bmp.width * bmp.height)
            bmp.getPixels(px, 0, bmp.width, 0, 0, bmp.width, bmp.height)
            lumaOf(px, bmp.width, bmp.height)
        } finally {
            bmp.recycle()
        }
        val engine = LumaReader(ScanJson.reader(harder = true))
        var up = photoScales(luma.w, luma.h).max().toInt().coerceAtLeast(1)
        while (true) {
            try {
                val r = readLabel(luma, up, all = true) { engine.read(it) }
                return LabelRead(r.reads.map { it.copy(box = unscale(it.box, scale)) }, r.skew, r.passes)
            } catch (e: OutOfMemoryError) {
                // 키운 그림이 이 폰 메모리에 안 들어가면 한 단계 덜 키워서 다시 해요
                if (up <= 1) throw e
                up--
            }
        }
    }

    /**
     * 화면에 보여 줄 사진(바로 세워서, 긴 변이 [maxSide]의 1~2배쯤 되게 줄여서). 못 열면 null.
     * 찍은 사진 위에 읽힌 바코드를 칠해 보여 줄 때와 작은 그림(썸네일)에 써요.
     */
    fun preview(file: File, maxSide: Int): Bitmap? = try {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
        val bmp = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
        val rotation = ExifInterface(file.absolutePath).rotationDegrees
        if (bmp != null && rotation != 0) {
            val turned = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, android.graphics.Matrix().apply { postRotate(rotation.toFloat()) }, true)
            if (turned !== bmp) bmp.recycle()
            turned
        } else {
            bmp
        }
    } catch (e: Throwable) {
        null
    }

    fun decode(file: File): PhotoResult {
        val started = SystemClock.elapsedRealtime()
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val w = bounds.outWidth
        val h = bounds.outHeight
        if (w <= 0 || h <= 0) throw IllegalStateException("사진 파일을 열지 못했어요")
        val rotation = ExifInterface(file.absolutePath).rotationDegrees

        var sample = 1
        while (max(w, h) / sample > 4096) sample *= 2
        var small = sample
        while (max(w, h) / small > 2600) small *= 2
        // 큰 사진만: 원래 화질에 가까운 그림을 한 번 읽어요(작은 바코드가 많은 사진). 작은 사진은 아래 순서의 '그대로'가 같은 일이에요.
        val full = if (small > sample) readAt(file, sample, w) else emptyList()
        val hard = readHard(file, small, w)

        val upW = if (rotation % 180 == 0) w else h
        val upH = if (rotation % 180 == 0) h else w
        val reads = dedup(full + hard.reads).map { it.copy(box = upright(it.box, rotation, w, h)) }
        return PhotoResult(upW, upH, reads, SystemClock.elapsedRealtime() - started, listOf(full.size, hard.reads.size), hard.passes, hard.skew)
    }
}
