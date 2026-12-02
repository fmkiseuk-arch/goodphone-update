package kr.goodphone.boxscan

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.view.View

/**
 * 카메라 화면 위에 그리는 안내: **가이드 네모**(라벨을 여기에 맞추세요), 네모 밖을 살짝 어둡게,
 * 방금 읽은 바코드 자리(번호 바코드는 초록, 다른 바코드는 흰 선), 네모 아래 한 줄 안내.
 * 유명 바코드 앱들의 뷰파인더와 같은 역할이에요. 좌표는 모두 이 뷰(= 미리보기)의 픽셀이에요.
 */
class GuideOverlay(context: Context) : View(context) {
    /** 읽은 바코드 하나의 자리. [number] = 폰 번호 바코드인지 */
    class Mark(val box: Box, val number: Boolean)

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
    private val markPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 16f * resources.displayMetrics.scaledDensity
        textAlign = Paint.Align.CENTER
        typeface = Typeface.DEFAULT_BOLD
        setShadowLayer(4f * density, 0f, 0f, Color.BLACK)
    }
    private val rect = RectF()

    private var guide: Box? = null
    private var marks: List<Mark> = emptyList()
    private var status: String = ""
    private var color: Int = WHITE

    fun setGuide(box: Box?) {
        guide = box
        invalidate()
    }

    fun setMarks(list: List<Mark>) {
        if (list.isEmpty() && marks.isEmpty()) return
        marks = list
        invalidate()
    }

    /** 네모 아래 안내 한 줄과 네모 모서리 색([WHITE]: 기다림, [YELLOW]: 더 가까이, [GREEN]: 읽었어요). */
    fun setStatus(text: String, tint: Int) {
        if (text == status && tint == color) return
        status = text
        color = tint
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val g = guide ?: return
        val w = width.toFloat()
        val h = height.toFloat()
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

        for (m in marks) {
            markPaint.color = if (m.number) GREEN else Color.argb(200, 255, 255, 255)
            markPaint.strokeWidth = (if (m.number) 4f else 1.5f) * density
            rect.set(m.box.l, m.box.t, m.box.r, m.box.b)
            canvas.drawRect(rect, markPaint)
        }

        if (status.isNotEmpty()) {
            textPaint.color = color
            // 긴 안내는 두 줄로(가운데 빈칸에서 나눠요)
            val lines = if (textPaint.measureText(status) > w * 0.94f) splitInTwo(status) else listOf(status)
            var y = g.b + 30f * density
            for (line in lines) {
                canvas.drawText(line, w / 2f, y, textPaint)
                y += textPaint.textSize * 1.3f
            }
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
