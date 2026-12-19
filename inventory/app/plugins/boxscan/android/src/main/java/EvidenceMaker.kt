package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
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
 * - 찍는 화면: 그 순간의 영상에서 라벨 부분을 잘라([cut]), 읽힌 바코드에 초록 테두리를 두르고 아래 띠에 번호를 적어 저장해요([saveLabel]).
 * - 사진([사진으로 읽기], 사진 파일): 사진 전체를 줄인 사본에 읽힌 박스들을 표시해 저장해요([savePhotoCopy]).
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
     * 라벨 조각을 [file](JPEG)에 저장해요. 읽힌 번호 바코드에는 얇은 초록 테두리를 두르고, 번호는 사진 아래 검은 띠에 적어요
     * (화면에서처럼 바코드 옆에 꼬리표를 붙이면 라벨에 인쇄된 색상·용량·일련번호 글씨를 가려요).
     * [reads]는 바로 선 영상 좌표예요. [only]가 있으면 그 번호들만 표시해요.
     * [manual]이 있으면 띠에 그 말을 적어요(직접 넣은 번호: 표시할 바코드가 없어요). 조각은 여기서 치워요. 저장했으면 true.
     */
    fun saveLabel(piece: EvidencePiece, reads: List<RawRead>, only: Set<String>?, manual: String?, file: File): Boolean =
        finish(piece.bitmap, MAX_LABEL_SIDE, manual, file) { scale -> evidenceNotes(reads, piece.originX, piece.originY, scale, only) }

    /**
     * 사진([source])을 줄인 사본에 읽힌 번호 바코드들을 표시해 [file](JPEG)에 저장해요.
     * [reads]는 바로 선 사진 좌표, [photoW]는 바로 선 사진의 폭이에요. [only]가 있으면 그 번호들만 표시해요. 저장했으면 true.
     */
    fun savePhotoCopy(source: File, reads: List<RawRead>, photoW: Int, only: Set<String>?, file: File): Boolean {
        if (photoW <= 0) return false
        val bmp = PhotoDecoder.preview(source, 1600) ?: return false
        val shown = bmp.width.toFloat() / photoW // 연 그림이 원래 사진보다 얼마나 작은지
        return finish(bmp, MAX_PHOTO_SIDE, null, file) { scale -> evidenceNotes(reads, 0f, 0f, shown * scale, only) }
    }

    /**
     * [src]를 긴 변 [maxSide] 안쪽으로 줄여 그리고, 번호 바코드에 테두리(번호가 여럿이면 번호표)를 그리고,
     * 아래에 띠를 붙여 번호를 적어서 JPEG로 저장해요. [src]는 여기서 치워요.
     */
    private fun finish(src: Bitmap, maxSide: Int, manual: String?, file: File, notes: (Float) -> List<EvidenceNote>): Boolean {
        var out: Bitmap? = null
        return try {
            val long = max(src.width, src.height)
            val k = if (long > maxSide) maxSide.toFloat() / long else 1f
            val w = max(1, (src.width * k).roundToInt())
            val h = max(1, (src.height * k).roundToInt())
            val items = notes(w.toFloat() / src.width)
            val painter = EvidencePainter(w)
            val rows = painter.rows(footerTexts(items, manual))
            val strip = painter.stripHeight(rows.size)
            val canvasBitmap = Bitmap.createBitmap(w, h + strip, Bitmap.Config.ARGB_8888)
            out = canvasBitmap
            val canvas = Canvas(canvasBitmap)
            canvas.drawBitmap(src, null, RectF(0f, 0f, w.toFloat(), h.toFloat()), Paint(Paint.FILTER_BITMAP_FLAG))
            painter.marks(canvas, items, w, h)
            painter.strip(canvas, rows, h, strip)
            val ok = file.outputStream().use { canvasBitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
            if (!ok) file.delete()
            ok
        } catch (e: Throwable) {
            // 메모리가 모자라거나 저장 공간이 없어도 읽기는 계속해요. 반쯤 쓴 파일은 지워요.
            try { file.delete() } catch (_: Exception) {}
            false
        } finally {
            out?.recycle()
            src.recycle()
        }
    }
}

/**
 * 저장하는 사진에 그리는 표시. 글씨 크기는 사진 폭에 맞춰요(폭의 30분의 1: 카톡에서 사진을 폰 폭으로 볼 때 읽히는 크기).
 * - 번호 바코드: 얇은 초록 테두리와 아주 옅은 초록(막대와 주변 글씨가 그대로 보여요)
 * - 번호가 여럿이면 바코드 왼쪽 위 모서리에 번호표(초록 동그라미에 A, B …)
 * - 사진 아래 검은 띠: "✔ 갤럭시 1234567" 또는 "A. … B. …"
 */
private class EvidencePainter(private val width: Int) {
    private val size = max(12f, width / 30f)
    private val pad = size * 0.5f
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = size
        typeface = Typeface.DEFAULT_BOLD
        color = Color.rgb(150, 255, 190)
    }
    private val fill = Paint().apply { color = Color.argb(36, GREEN_R, GREEN_G, GREEN_B) }
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = max(2f, size * 0.09f)
        color = Color.rgb(GREEN_R, GREEN_G, GREEN_B)
    }
    private val badge = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(GREEN_R, GREEN_G, GREEN_B) }
    private val digit = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.DEFAULT_BOLD
        textAlign = Paint.Align.CENTER
        color = Color.BLACK
    }
    private val black = Paint().apply { color = Color.BLACK }
    private val rect = RectF()

    /** 띠에 적을 글들을 줄로 나눠요(한 줄에 들어가는 만큼씩, 사이는 글자 두 개 폭). 폭보다 긴 글이 있으면 글씨를 줄여요. */
    fun rows(texts: List<String>): List<String> {
        if (texts.isEmpty()) return emptyList()
        val room = width - 2 * pad
        val widest = texts.maxOf { text.measureText(it) }
        if (widest > room && widest > 0f) text.textSize = max(8f, text.textSize * room / widest)
        val gap = text.textSize * 1.6f
        return flowRows(texts.map { text.measureText(it) }, room, gap).map { row -> row.joinToString("   ") { texts[it] } }
    }

    fun stripHeight(rows: Int): Int = if (rows == 0) 0 else (rows * text.textSize * 1.45f + pad).roundToInt()

    /** 번호 바코드마다 테두리, 번호가 여럿이면 번호표. 사진(가로 [w] × 세로 [h]) 안에만 그려요. */
    fun marks(canvas: Canvas, notes: List<EvidenceNote>, w: Int, h: Int) {
        val grow = max(3f, size * 0.12f)
        canvas.save()
        canvas.clipRect(0f, 0f, w.toFloat(), h.toFloat())
        for (n in notes) {
            for (b in n.boxes) {
                rect.set(b.l - grow, b.t - grow, b.r + grow, b.b + grow)
                canvas.drawRect(rect, fill)
                canvas.drawRect(rect, stroke)
            }
            if (n.index <= 0 || n.boxes.isEmpty()) continue
            // 번호표: 맨 위(같으면 맨 왼쪽) 바코드의 왼쪽 위 모서리에. 사진 밖으로 나가지 않게 당겨요.
            val first = n.boxes.minWith(compareBy({ it.t }, { it.l }))
            val r = size * 0.62f
            val cx = (first.l - grow).coerceIn(r, max(r, w - r))
            val cy = (first.t - grow).coerceIn(r, max(r, h - r))
            canvas.drawCircle(cx, cy, r, badge)
            val label = badgeLabel(n.index)
            digit.textSize = size * if (label.length <= 1) 0.9f else 0.62f
            canvas.drawText(label, cx, cy - (digit.ascent() + digit.descent()) / 2f, digit)
        }
        canvas.restore()
    }

    /** 사진 아래([top]부터 높이 [height])의 검은 띠와 글. */
    fun strip(canvas: Canvas, rows: List<String>, top: Int, height: Int) {
        if (height <= 0) return
        canvas.drawRect(0f, top.toFloat(), width.toFloat(), (top + height).toFloat(), black)
        val line = text.textSize * 1.45f
        var baseline = top + pad * 0.5f + text.textSize
        for (row in rows) {
            canvas.drawText(row, pad, baseline, text)
            baseline += line
        }
    }

    private companion object {
        const val GREEN_R = 46
        const val GREEN_G = 204
        const val GREEN_B = 113
    }
}
