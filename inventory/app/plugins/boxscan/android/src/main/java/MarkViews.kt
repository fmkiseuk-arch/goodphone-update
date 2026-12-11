package kr.goodphone.boxscan

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.view.View
import kotlin.math.max

/**
 * 읽힌 바코드 자리에 음영을 칠해요(찍는 화면, 찍은 사진 보기, 사진 파일 보기가 같이 써요).
 * - 폰 번호: 초록 음영 + 테두리 + "✔ 번호" 꼬리표. 완성본(찍는 화면): 이름이 아직 다 안 나왔으면 파랑 "읽는 중 번호",
 *   더 가까이 대야 하면 노랑 "가까이 번호", 라벨 글씨 칸이 잘렸으면 노랑 "라벨 잘림 번호"([MarkKind], [markTag])
 * - 지운 번호: 회색 음영 + "지운 번호"
 * - 그 밖의 바코드(IMEI 등): 흰 테두리만("라벨은 보이는데 번호는 아직")
 */
class MarkPainter(private val density: Float, scaledDensity: Float) {
    private val fill = Paint()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 13f * scaledDensity
        typeface = Typeface.DEFAULT_BOLD
    }
    private val tag = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rect = RectF()

    /** [maxW]: 그릴 수 있는 폭(꼬리표가 화면 밖으로 나가지 않게). */
    fun draw(canvas: Canvas, shades: List<Shade>, maxW: Float) {
        for (s in shades) {
            val a = s.strength.coerceIn(0f, 1f)
            val boxes = s.boxes.map { grown(it, 18f * density, 4f * density) }
            for (g in boxes) {
                rect.set(g.l, g.t, g.r, g.b)
                when (s.kind) {
                    MarkKind.NUMBER, MarkKind.PENDING, MarkKind.CLOSER, MarkKind.CUT -> {
                        val rgb = tint(s.kind)
                        fill.color = Color.argb((95 * a).toInt(), Color.red(rgb), Color.green(rgb), Color.blue(rgb))
                        canvas.drawRect(rect, fill)
                        stroke.color = Color.argb((255 * a).toInt(), Color.red(rgb), Color.green(rgb), Color.blue(rgb))
                        stroke.strokeWidth = 3f * density
                        canvas.drawRect(rect, stroke)
                    }
                    MarkKind.REMOVED -> {
                        fill.color = Color.argb((95 * a).toInt(), 170, 170, 170)
                        canvas.drawRect(rect, fill)
                        stroke.color = Color.argb((230 * a).toInt(), 200, 200, 200)
                        stroke.strokeWidth = 2f * density
                        canvas.drawRect(rect, stroke)
                    }
                    MarkKind.OTHER -> {
                        stroke.color = Color.argb((200 * a).toInt(), 255, 255, 255)
                        stroke.strokeWidth = 1.5f * density
                        canvas.drawRect(rect, stroke)
                    }
                }
            }
            if (boxes.isEmpty()) continue
            // 꼬리표: 맨 위 상자 위에(자리가 없으면 맨 아래 상자 아래에)
            val label = markTag(s.kind, s.label) ?: continue
            val topBox = boxes.minByOrNull { it.t } ?: continue
            val bottomBox = boxes.maxByOrNull { it.b } ?: continue
            val tw = text.measureText(label)
            val th = text.textSize
            val padX = 6f * density
            val x = max(0f, minOf(topBox.l, maxW - tw - 2 * padX))
            var baseline = topBox.t - 6f * density
            if (baseline - th < 0f) baseline = bottomBox.b + th + 4f * density
            tag.color = Color.argb((205 * a).toInt(), 0, 0, 0)
            rect.set(x, baseline - th - 2f * density, x + tw + 2 * padX, baseline + 5f * density)
            canvas.drawRoundRect(rect, 6f * density, 6f * density, tag)
            val ink = tagInk(s.kind)
            text.color = Color.argb((255 * a).toInt(), Color.red(ink), Color.green(ink), Color.blue(ink))
            canvas.drawText(label, x + padX, baseline, text)
        }
    }

    /** 번호 표시의 음영·테두리 색: 초록(끝), 파랑(읽는 중), 노랑(가까이·라벨 잘림). */
    private fun tint(kind: MarkKind): Int = when (kind) {
        MarkKind.PENDING -> Color.rgb(66, 165, 245)
        MarkKind.CLOSER, MarkKind.CUT -> Color.rgb(255, 193, 7)
        else -> Color.rgb(46, 204, 113)
    }

    /** 꼬리표 글씨 색. */
    private fun tagInk(kind: MarkKind): Int = when (kind) {
        MarkKind.NUMBER -> Color.rgb(140, 255, 180)
        MarkKind.PENDING -> Color.rgb(170, 215, 255)
        MarkKind.CLOSER, MarkKind.CUT -> Color.rgb(255, 230, 140)
        else -> Color.rgb(230, 230, 230)
    }
}

/** 사진의 읽은 바코드([reads], 바로 선 사진 좌표, 사진 폭 [photoW])를 화면 폭 [viewW]에 맞춘 음영으로 바꿔요. */
fun photoShades(reads: List<RawRead>, photoW: Int, viewW: Float, isRemoved: (String) -> Boolean = { false }): List<Shade> {
    if (photoW <= 0) return emptyList()
    val k = viewW / photoW
    return reads.groupBy { it.raw }.map { (raw, group) ->
        val number = phoneNumberOf(raw, group.first().format)?.second
        val kind = when {
            number == null -> MarkKind.OTHER
            isRemoved(number) -> MarkKind.REMOVED
            else -> MarkKind.NUMBER
        }
        Shade(raw, group.map { Box(it.box.l * k, it.box.t * k, it.box.r * k, it.box.b * k) }, kind, number ?: "", 1f)
    }
}

/**
 * 사진 한 장을 화면 폭에 맞춰 보여 주고, 읽힌 바코드에 음영을 칠해요(사진 파일에서 읽기 화면에서 사진을 눌렀을 때).
 * 어느 박스가 읽혔고 어느 박스가 안 읽혔는지 한눈에 보여요.
 */
class MarkedPhotoView(context: Context, private val bitmap: Bitmap, private val reads: List<RawRead>, private val photoW: Int) : View(context) {
    private val painter = MarkPainter(resources.displayMetrics.density, resources.displayMetrics.scaledDensity)
    private val dst = RectF()
    private val smooth = Paint(Paint.FILTER_BITMAP_FLAG)

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = if (bitmap.width > 0) (w.toLong() * bitmap.height / bitmap.width).toInt() else 0
        setMeasuredDimension(w, h)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (bitmap.isRecycled) return
        dst.set(0f, 0f, width.toFloat(), height.toFloat())
        canvas.drawBitmap(bitmap, null, dst, smooth)
        painter.draw(canvas, photoShades(reads, photoW, width.toFloat()), width.toFloat())
    }
}
