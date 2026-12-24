package kr.goodphone.boxscan

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.SystemClock
import android.view.View

/**
 * 카메라 화면 위에 그리는 안내.
 * - **가이드 네모**(라벨을 여기에 맞추세요)와 네모 밖을 살짝 어둡게: 유명 바코드 앱들의 뷰파인더와 같은 역할이에요.
 * - **읽힌 바코드에 음영**(사장님 제안): 폰 번호가 읽힌 자리는 초록으로 칠하고 "✔ 번호"를 붙여요. 1초 남짓 남아 있다가 옅어져요.
 *   완성본: 초록 ✔는 이름이 다 나온 박스예요. 아직이면 파랑 "읽는 중", 더 가까이 대야 하면 노랑 "가까이"([MarkKind]).
 *   여러 박스를 비출 때 어느 것이 읽혔는지 바로 보여요. 번호가 아닌 바코드는 흰 테두리만 그려요.
 * - 네모 아래 한 줄 안내.
 * - **찍은 사진 잠깐 보기**([freeze]): [사진으로 읽기] 뒤에 찍힌 사진을 띄우고 읽힌 박스를 칠해요.
 * 좌표는 모두 이 뷰(= 미리보기)의 픽셀이에요.
 */
class GuideOverlay(context: Context) : View(context) {
    companion object {
        const val WHITE = Color.WHITE
        const val GREEN = 0xFF2ECC71.toInt()
        const val YELLOW = 0xFFFFE066.toInt()
    }

    private val density = resources.displayMetrics.density
    private val dim = Paint().apply { color = Color.argb(110, 0, 0, 0) }
    private val frame = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
        color = Color.argb(160, 255, 255, 255)
    }
    private val corner = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 5f * density
        strokeCap = Paint.Cap.ROUND
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 16f * resources.displayMetrics.scaledDensity
        textAlign = Paint.Align.CENTER
        typeface = Typeface.DEFAULT_BOLD
        setShadowLayer(4f * density, 0f, 0f, Color.BLACK)
    }
    private val smooth = Paint(Paint.FILTER_BITMAP_FLAG)
    private val black = Paint().apply { color = Color.BLACK }
    private val painter = MarkPainter(density, resources.displayMetrics.scaledDensity)
    private val board = MarkBoard()
    private val rect = RectF()

    private var guide: Box? = null
    private var shownW = 0f // 실제로 보이는 미리보기 폭(화면이 낮으면 화면 폭보다 좁아요)
    private var status: String = ""
    private var color: Int = WHITE

    // 찍은 사진 잠깐 보기
    private var frozen: Bitmap? = null
    private var frozenReads: List<RawRead> = emptyList()
    private var frozenPhotoW = 0
    private var frozenRemoved: (String) -> Boolean = { false }

    /** 찍은 사진을 보여 주는 중인지. */
    val isFrozen: Boolean get() = frozen != null

    /** 지금 네모 아래에 보이는 안내 글과, 놓인 가이드 네모(화면 흐름 시험에서 확인하려고). */
    internal val statusText: String get() = status
    internal val statusColor: Int get() = color
    internal val shownGuide: Box? get() = guide
    internal val shownMarks: List<Shade> get() = board.visible(SystemClock.elapsedRealtime())

    /** 지금 보이는 번호 표시 가운데 종류가 [kind]인 박스 수(안내 줄이 봐요). */
    fun count(kind: MarkKind): Int = board.count(SystemClock.elapsedRealtime(), kind)

    /** 가이드 네모와, 실제로 보이는 미리보기 폭([shownWidth]: 찍은 사진도 이 폭에 맞춰 그려요). */
    fun setGuide(box: Box?, shownWidth: Float) {
        guide = box
        shownW = shownWidth
        invalidate()
    }

    /** 이번 프레임에서 읽힌 바코드들(화면 좌표). 안 읽힌 것은 잠깐 남아 있다가 옅어져요. */
    fun see(seen: List<Seen>) {
        board.frame(SystemClock.elapsedRealtime(), seen)
        invalidate()
    }

    /** 네모 아래 안내 한 줄과 네모 모서리 색([WHITE]: 기다림, [YELLOW]: 더 가까이, [GREEN]: 읽었어요). */
    fun setStatus(text: String, tint: Int) {
        if (text == status && tint == color) return
        status = text
        color = tint
        invalidate()
    }

    /**
     * 찍은 사진([bitmap], 바로 선 것)을 화면에 띄우고 읽힌 바코드([reads], 바로 선 사진 좌표, 사진 폭 [photoW])를 칠해요.
     * [unfreeze]를 부를 때까지 보여요.
     */
    fun freeze(bitmap: Bitmap, reads: List<RawRead>, photoW: Int, isRemoved: (String) -> Boolean) {
        frozen?.recycle()
        frozen = bitmap
        frozenReads = reads
        frozenPhotoW = photoW
        frozenRemoved = isRemoved
        board.clear()
        invalidate()
    }

    fun unfreeze() {
        frozen?.recycle()
        frozen = null
        frozenReads = emptyList()
        invalidate()
    }

    override fun onDetachedFromWindow() {
        frozen?.recycle()
        frozen = null
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        val photo = frozen
        if (photo != null && !photo.isRecycled) {
            // 찍은 사진: 미리보기와 같은 자리(왼쪽 위, 보이는 폭)에 그려요. 화면보다 길면 높이에 맞춰 줄여요. 나머지는 검게.
            var pw = if (shownW > 0f) shownW else w
            var ph = if (photo.width > 0) pw * photo.height / photo.width else 0f
            if (ph > h && ph > 0f) {
                pw *= h / ph
                ph = h
            }
            canvas.drawRect(0f, 0f, w, h, black)
            rect.set(0f, 0f, pw, ph)
            canvas.drawBitmap(photo, null, rect, smooth)
            painter.draw(canvas, photoShades(frozenReads, frozenPhotoW, pw, frozenRemoved), pw)
            drawStatus(canvas, pw, ph - 70f * density)
            return
        }
        val g = guide ?: return
        // 네모 밖을 살짝 어둡게(위, 아래, 왼쪽, 오른쪽)
        canvas.drawRect(0f, 0f, w, g.t, dim)
        canvas.drawRect(0f, g.b, w, h, dim)
        canvas.drawRect(0f, g.t, g.l, g.b, dim)
        canvas.drawRect(g.r, g.t, w, g.b, dim)

        rect.set(g.l, g.t, g.r, g.b)
        canvas.drawRect(rect, frame)
        // 모서리 네 곳을 굵게
        corner.color = color
        val len = 26f * density
        canvas.drawLine(g.l, g.t, g.l + len, g.t, corner); canvas.drawLine(g.l, g.t, g.l, g.t + len, corner)
        canvas.drawLine(g.r, g.t, g.r - len, g.t, corner); canvas.drawLine(g.r, g.t, g.r, g.t + len, corner)
        canvas.drawLine(g.l, g.b, g.l + len, g.b, corner); canvas.drawLine(g.l, g.b, g.l, g.b - len, corner)
        canvas.drawLine(g.r, g.b, g.r - len, g.b, corner); canvas.drawLine(g.r, g.b, g.r, g.b - len, corner)

        // 읽힌 바코드 음영(옅어지는 동안 계속 다시 그려요)
        val shades = board.visible(SystemClock.elapsedRealtime())
        if (shades.isNotEmpty()) {
            painter.draw(canvas, shades, w)
            postInvalidateOnAnimation()
        }
        drawStatus(canvas, w, g.b + 30f * density)
    }

    /** 안내 한 줄(길면 두 줄)을 [top] 아래에 가운데로 그려요. */
    private fun drawStatus(canvas: Canvas, w: Float, top: Float) {
        if (status.isEmpty()) return
        textPaint.color = color
        // 긴 안내는 두 줄로(가운데 빈칸에서 나눠요)
        val lines = if (textPaint.measureText(status) > w * 0.94f) splitInTwo(status) else listOf(status)
        var y = top
        for (line in lines) {
            canvas.drawText(line, w / 2f, y, textPaint)
            y += textPaint.textSize * 1.3f
        }
    }

    private fun splitInTwo(text: String): List<String> {
        val mid = text.length / 2
        val cut = (0..mid).firstNotNullOfOrNull { d ->
            when {
                text.getOrNull(mid + d) == ' ' -> mid + d
                text.getOrNull(mid - d) == ' ' -> mid - d
                else -> null
            }
        } ?: return listOf(text)
        return listOf(text.substring(0, cut), text.substring(cut + 1))
    }
}
