package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.SystemClock
import androidx.exifinterface.media.ExifInterface
import java.io.File
import kotlin.math.max

/** 줄여 연 그림([scale] = 그림 폭 / 사진 폭)에서 읽은 자리와 방향을 원래 사진 크기로. */
internal fun photoUnscaled(reads: List<RawRead>, scale: Float): List<RawRead> = reads.map { r -> r.moved { x, y -> Pair(x / scale, y / scale) } }

/** 사진(가로 [w] × 세로 [h])을 EXIF대로 [rotation]도 돌려 바로 세운 좌표로(자리와 방향을 같이). */
internal fun photoUpright(reads: List<RawRead>, rotation: Int, w: Int, h: Int): List<RawRead> {
    val map = uprightPoint(rotation, w, h)
    return reads.map { it.moved(map) }
}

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

/** 파일 속 방향 그대로 연 사진의 밝기 그림([PhotoDecoder.openRaw]): EXIF 회전 [rotation], 그림 폭 / 사진 폭 [scale]. */
internal class RawPhoto(val luma: Luma, val rotation: Int, val scale: Float)

/**
 * 사진 한 장에서 바코드를 모두 찾아요(찍는 화면의 [사진으로 읽기], 사진 파일에서 읽기, 예전 한 장 찍기가 같이 써요).
 * 읽는 순서는 [readLabel]을 따라요.
 * - 큰 사진(긴 변 2600px 넘음, 폰으로 찍은 사진): 원래 크기(긴 변 4096px 안쪽)로 그대로, 기울었으면 곧게 세워서, 그리고 절반 크기로 한 번 더.
 * - 작은 사진(카톡으로 줄어든 사진): 그대로, 2배로 키워서, 기울었으면 곧게 세우면서 2배로. 가는 아이폰 바코드가 여기서 읽혀요. 키운 그림을 또렷하게 해서 폰 번호만 한 번 더.
 */
object PhotoDecoder {
    /** 바코드 엔진을 만드는 일. 시험에서는 가짜를 끼워요(진짜는 폰에서만 돌아요). */
    internal var engineFactory: () -> ScanEngine = { ZxingEngine(ScanCrew.forPhone()) }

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

    /** 비트맵을 밝기 그림으로. 큰 사진을 한 번에 다 펼치면 메모리를 많이 써서 몇 줄씩 나눠 바꿔요. */
    private fun lumaOfBitmap(bmp: Bitmap): Luma {
        val w = bmp.width
        val h = bmp.height
        val out = ByteArray(w * h)
        val rows = max(1, 262_144 / w)
        val buf = IntArray(w * rows)
        var y = 0
        while (y < h) {
            val n = minOf(rows, h - y)
            bmp.getPixels(buf, 0, w, 0, y, w, n)
            lumaInto(buf, w * n, out, y * w)
            y += n
        }
        return Luma(w, h, out)
    }

    /** 사진을 [sample]만큼 줄여 연 밝기 그림. */
    private fun openLuma(file: File, sample: Int): Luma {
        val bmp = open(file, sample)
        return try {
            lumaOfBitmap(bmp)
        } finally {
            bmp.recycle()
        }
    }

    private fun readAt(engine: ScanEngine, file: File, sample: Int, w: Int): List<RawRead> {
        val luma = openLuma(file, sample)
        return photoUnscaled(engine.read(luma), luma.w.toFloat() / w)
    }

    /**
     * [sample]만큼 줄여 연 그림을 [readLabel] 순서로 읽어요([maxUp] = 2면 키워서도, 1이면 키우지 않고).
     * 읽은 자리는 원래 사진 좌표로 돌려줘요. 키운 그림이 이 폰 메모리에 안 들어가면 키우지 않고 다시 해요.
     * 키운 그림은 또렷하게 해서 폰 번호만 한 번 더 읽어요([crispNumbers], 막대가 서 있는 쪽은 EXIF 회전 [rotation]으로 알아요).
     */
    private fun readHard(engine: ScanEngine, file: File, sample: Int, w: Int, maxUp: Int, rotation: Int): LabelRead {
        val luma = openLuma(file, sample)
        val scale = luma.w.toFloat() / w
        var up = maxUp
        while (true) {
            try {
                var crisp = emptyList<RawRead>()
                val r = readLabel(luma, up, all = true, again = { crisp = crispNumbers(engine, it, rotation) }) { engine.read(it) }
                if (up < 2) return LabelRead(photoUnscaled(r.reads, scale), r.skew, r.passes, r.measured)
                val numbered = r.reads.filter { phoneNumberOf(it.raw, it.format) != null }
                val more = crisp.filter { x -> numbered.none { (it.raw == x.raw || uncheckedNumber(x) != null) && (sameBars(it, x) || sameSpot(it.box, x.box)) } }
                return LabelRead(photoUnscaled(r.reads + more, scale), r.skew, r.passes + "또렷하게", r.measured)
            } catch (e: OutOfMemoryError) {
                if (up <= 1) throw e
                up--
            }
        }
    }

    /**
     * 카톡으로 줄어든 사진의 번진 막대: 키운 그림([big])을 또렷하게 해서 읽어요. 폰 번호만 받아요: 번진 상품 바코드는 가끔 틀리게 나오는데, 사진은 한 장으로 모델을 정해요([PHOTO_WEIGHT]).
     * 번호가 이미 읽힌 자리에서 나온 아이폰 번호는 부르는 쪽이 버려요: 같은 막대가 다르게 나왔으면 틀린 값이에요([uncheckedNumber]).
     * 덤으로 하는 읽기라 실패하면(메모리가 엔진 안에서 모자라면 OutOfMemoryError가 아닌 오류로 와요) 그만두고, 앞에서 읽은 것은 그대로 써요.
     */
    private fun crispNumbers(engine: ScanEngine, big: LabelPicture, rotation: Int): List<RawRead> = try {
        engine.bars(big.luma.sharpened(CRISP_REACH, upDown = rotation % 180 != 0), sure = true)
            .filter { phoneNumberOf(it.raw, it.format) != null }.map { it.moved(big.back) }
    } catch (e: Throwable) {
        emptyList()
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

    /**
     * 글씨 읽기용(0.0.14): 사진을 [decode]와 같은 크기(긴 변 4096px 안쪽)로 연 밝기 그림. EXIF로 돌리기 전의 파일 속 방향 그대로예요.
     * [RawPhoto.rotation] = EXIF 회전, [RawPhoto.scale] = 그림 폭 / 사진 폭(바로 세운 사진 좌표에 곱하면 이 그림의 바로 세운 좌표).
     */
    internal fun openRaw(file: File): RawPhoto {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val w = bounds.outWidth
        val h = bounds.outHeight
        if (w <= 0 || h <= 0) throw IllegalStateException("사진 파일을 열지 못했어요")
        val rotation = ExifInterface(file.absolutePath).rotationDegrees
        var sample = 1
        while (max(w, h) / sample > 4096) sample *= 2
        val luma = openLuma(file, sample)
        return RawPhoto(luma, rotation, luma.w.toFloat() / w)
    }

    fun decode(file: File): PhotoResult {
        val engine = engineFactory()
        return try {
            decode(engine, file)
        } finally {
            engine.close()
        }
    }

    private fun decode(engine: ScanEngine, file: File): PhotoResult {
        val started = SystemClock.elapsedRealtime()
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val w = bounds.outWidth
        val h = bounds.outHeight
        if (w <= 0 || h <= 0) throw IllegalStateException("사진 파일을 열지 못했어요")
        val rotation = ExifInterface(file.absolutePath).rotationDegrees

        var sample = 1
        while (max(w, h) / sample > 4096) sample *= 2
        val long = max(w, h) / sample
        // 큰 사진(폰으로 찍은 12MP 등)은 이미 픽셀이 충분해서 키우지 않아요: 그대로 → 기울었으면 곧게 세워서.
        // 작은 사진(카톡으로 줄어든 사진, 긴 변 2600px까지)은 2배로 키워서도 읽어요.
        val maxUp = if (long > 2600) 1 else photoScales(long, long).max().toInt().coerceAtLeast(1)
        val hard = try {
            readHard(engine, file, sample, w, maxUp, rotation)
        } catch (e: OutOfMemoryError) {
            // 이 폰 메모리에 원래 크기가 안 들어가면 절반으로 줄여서 읽어요
            readHard(engine, file, sample * 2, w, 1, rotation)
        }
        // 큰 사진만: 절반으로 줄인 그림도 한 번(흐리거나 아주 큰 바코드는 작게 볼 때 더 잘 읽혀요)
        val half = try {
            if (long > 2600) readAt(engine, file, sample * 2, w) else emptyList()
        } catch (e: Throwable) {
            emptyList() // [crispNumbers]처럼 덤으로 하는 읽기예요. 어떻게 실패하든 앞에서 읽은 것은 그대로 써요
        }

        val upW = if (rotation % 180 == 0) w else h
        val upH = if (rotation % 180 == 0) h else w
        val reads = photoUpright(withoutClashes(dedup(hard.reads + half)), rotation, w, h)
        // 시험용 표시: 실제로 한 읽기들과, 잰 기울기(돌리지 않았어도 얼마로 재졌는지)
        val tilt = if (kotlin.math.abs(hard.measured) >= 0.3f) listOf("기울기 ${"%.1f".format(hard.measured)}°") else emptyList()
        val steps = (if (long <= 2600) hard.passes else hard.passes + "절반") + tilt
        return PhotoResult(upW, upH, reads, SystemClock.elapsedRealtime() - started, listOf(hard.reads.size, half.size), steps, hard.skew)
    }
}
