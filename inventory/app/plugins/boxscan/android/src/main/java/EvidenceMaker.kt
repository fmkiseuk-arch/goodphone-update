package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import androidx.camera.core.ImageProxy
import java.io.File
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt

/** 영상에서 잘라 낸 라벨 조각(바로 선 그림)과, 그 조각의 왼쪽 위가 바로 선 영상에서 어디인지. */
class EvidencePiece(val bitmap: Bitmap, val originX: Float, val originY: Float)

/**
 * 번호가 읽힌 순간의 라벨 사진을 만들어 저장해요(사장님: 사진과 일련번호를 같이 보내기).
 * - 찍는 화면: 그 순간의 영상에서 라벨 부분을 잘라([cut]), 읽힌 바코드에 초록 음영과 "✔ 번호"를 그려 저장해요([saveLabel]).
 * - 사진([사진으로 읽기], 사진 파일): 사진 전체를 줄인 사본에 읽힌 박스들을 칠해서 저장해요([savePhotoCopy]).
 * 사진을 못 만들어도 읽기에는 지장이 없게, 실패하면 null·false만 돌려줘요.
 */
object EvidenceMaker {
    private const val MAX_LABEL_SIDE = 1600
    private const val MAX_PHOTO_SIDE = 2000
    private const val QUALITY = 88

    /** 카메라 영상 전체를 색 있는 그림으로(카메라가 준 방향 그대로, 돌리거나 자르지 않은 것). 안 되면 null: 그때는 흑백으로 잘라요. */
    fun colorFrame(proxy: ImageProxy): Bitmap? = try {
        proxy.toBitmap()
    } catch (e: Throwable) {
        null
    }

    /**
     * 영상에서 [crop](바로 선 영상 좌표)만 잘라 바로 세운 조각을 만들어요. 영상을 닫기 전에(작업 스레드에서) 불러야 해요.
     * [color]([colorFrame]의 결과)가 있으면 색 있는 그림에서, 없으면 밝기만으로 흑백 조각을 만들어요.
     */
    fun cut(proxy: ImageProxy, color: Bitmap?, crop: Box, rotation: Int): EvidencePiece? = try {
        val w = proxy.width
        val h = proxy.height
        val s = toSensor(crop, rotation, w, h)
        val l = floor(s.l).toInt().coerceIn(0, w)
        val t = floor(s.t).toInt().coerceIn(0, h)
        val cw = ceil(s.r).toInt().coerceIn(0, w) - l
        val ch = ceil(s.b).toInt().coerceIn(0, h) - t
        if (cw < 16 || ch < 16) {
            null
        } else {
            // 실제로 자른 범위(픽셀에 맞춘 것)가 바로 선 영상에서 어디인지: 음영을 맞는 자리에 그리려고
            val origin = upright(Box(l.toFloat(), t.toFloat(), (l + cw).toFloat(), (t + ch).toFloat()), rotation, w, h)
            val bitmap = if (color != null && color.width == w && color.height == h) {
                val piece = Bitmap.createBitmap(color, l, t, cw, ch, Matrix().apply { postRotate(rotation.toFloat()) }, false)
                // 돌릴 것도 자를 것도 없으면 같은 그림을 돌려줄 수 있어요. 원본은 부른 쪽이 치우니 따로 떠요.
                if (piece === color) color.copy(Bitmap.Config.ARGB_8888, true) else piece
            } else {
                val plane = proxy.planes[0]
                gray(packRegion(plane.buffer, plane.rowStride, l, t, cw, ch).turned(rotation))
            }
            if (bitmap == null) null else EvidencePiece(bitmap, origin.l, origin.t)
        }
    } catch (e: Throwable) {
        null
    }

    private fun gray(l: Luma): Bitmap {
        val px = IntArray(l.w * l.h)
        for (i in px.indices) {
            val v = l.px[i].toInt() and 0xFF
            px[i] = (0xFF shl 24) or (v shl 16) or (v shl 8) or v
        }
        return Bitmap.createBitmap(px, l.w, l.h, Bitmap.Config.ARGB_8888)
    }

    /**
     * 라벨 조각에 음영을 그려 [file](JPEG)에 저장해요. [reads]는 바로 선 영상 좌표예요. [only]가 있으면 그 번호들만 칠해요.
     * [caption]이 있으면 왼쪽 위에 한 줄 적어요(직접 넣은 번호: 칠할 바코드가 없어요). 조각은 여기서 치워요. 저장했으면 true.
     */
    fun saveLabel(piece: EvidencePiece, reads: List<RawRead>, only: Set<String>?, caption: String?, file: File): Boolean =
        finish(piece.bitmap, MAX_LABEL_SIDE, 360f, caption, file) { scale -> evidenceShades(reads, piece.originX, piece.originY, scale, only) }

    /**
     * 사진([source])을 줄인 사본에 읽힌 박스들을 칠해 [file](JPEG)에 저장해요.
     * [reads]는 바로 선 사진 좌표, [photoW]는 바로 선 사진의 폭이에요. [only]가 있으면 그 번호들만 칠해요. 저장했으면 true.
     */
    fun savePhotoCopy(source: File, reads: List<RawRead>, photoW: Int, only: Set<String>?, file: File): Boolean {
        if (photoW <= 0) return false
        val bmp = PhotoDecoder.preview(source, 1600) ?: return false
        val shown = bmp.width.toFloat() / photoW // 연 그림이 원래 사진보다 얼마나 작은지
        return finish(bmp, MAX_PHOTO_SIDE, 420f, null, file) { scale -> evidenceShades(reads, 0f, 0f, shown * scale, only) }
    }

    /**
     * [src]를 긴 변 [maxSide] 안쪽으로 줄이고, 음영과 글을 그려 JPEG로 저장해요. [src]는 여기서 치워요.
     * 글씨·선 굵기는 그림 폭을 폰 화면 폭([widthDp]dp)으로 보고 정해요(화면에서 보던 것과 같은 비율).
     */
    private fun finish(src: Bitmap, maxSide: Int, widthDp: Float, caption: String?, file: File, shades: (Float) -> List<Shade>): Boolean {
        var work: Bitmap? = null
        return try {
            val srcW = src.width
            val long = max(src.width, src.height)
            var canvasBitmap = if (long > maxSide) {
                val k = maxSide.toFloat() / long
                Bitmap.createScaledBitmap(src, max(1, (src.width * k).roundToInt()), max(1, (src.height * k).roundToInt()), true)
            } else {
                src
            }
            work = canvasBitmap
            if (!canvasBitmap.isMutable) {
                val copy = canvasBitmap.copy(Bitmap.Config.ARGB_8888, true) ?: return false
                if (canvasBitmap !== src) canvasBitmap.recycle()
                canvasBitmap = copy
                work = copy
            }
            val density = canvasBitmap.width / widthDp
            val painter = MarkPainter(density, density)
            val canvas = Canvas(canvasBitmap)
            painter.draw(canvas, shades(canvasBitmap.width.toFloat() / srcW), canvasBitmap.width.toFloat())
            if (caption != null) painter.caption(canvas, caption)
            val ok = file.outputStream().use { canvasBitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
            if (!ok) file.delete()
            ok
        } catch (e: Throwable) {
            // 메모리가 모자라거나 저장 공간이 없어도 읽기는 계속해요. 반쯤 쓴 파일은 지워요.
            try { file.delete() } catch (_: Exception) {}
            false
        } finally {
            if (work != null && work !== src) work.recycle()
            src.recycle()
        }
    }
}
