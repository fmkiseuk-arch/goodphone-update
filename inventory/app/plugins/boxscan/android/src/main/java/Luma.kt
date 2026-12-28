package kr.goodphone.boxscan

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/** 밝기의 차이로 나올 수 있는 값의 수(-255 ~ 255). */
private const val WAYS = 511

/** 밝기가 변하는 쪽마다의 각도 칸 + 1(아직 재지 않았으면 0). 한 번 잰 것은 다음 그림에서도 써요. */
private val wayBins = ShortArray(WAYS * WAYS)

/** 밝기가 [i]번째 쪽(옆으로 [i] % [WAYS] - 255, 아래로 [i] / [WAYS] - 255)으로 변할 때의 각도가 드는 0.25도 칸. 여러 스레드가 같이 재도 같은 값을 적어요. */
private fun wayBin(i: Int): Int {
    if (wayBins[i].toInt() == 0) {
        var a = Math.toDegrees(atan2((i / WAYS - 255).toDouble(), (i % WAYS - 255).toDouble())) + 45.0
        a -= floor(a / 90.0) * 90.0 // 0..90 (원래 -45..45)
        wayBins[i] = ((a * 4.0).toInt().coerceIn(0, 359) + 1).toShort()
    }
    return wayBins[i] - 1
}

/**
 * 밝기(0~255)만 있는 그림. 사진이나 카메라 영상을 **키우거나 잘라서 다시 읽을 때** 써요.
 * 가는 바코드(아이폰 일련번호)는 줄 하나가 2픽셀이 안 되면 그대로는 못 읽는데, 2배로 키워서 읽으면 읽혀요.
 * (실제 라벨 사진으로 확인: 그대로는 긴 변 1600픽셀쯤까지, 2배로 키우면 1100~1300픽셀까지 읽혔어요.)
 * 엔진에는 ALPHA_8 비트맵(1픽셀 1바이트)으로 넘겨요.
 */
class Luma(val w: Int, val h: Int, val px: ByteArray) {
    /** [n]배로 키워요(쌍선형: 가장자리에 중간 밝기가 생겨서 줄 위치를 더 잘게 알 수 있어요). */
    fun upscaled(n: Int): Luma {
        if (n <= 1 || w == 0 || h == 0) return this
        // 표본 k(0..n-1)마다: 왼쪽 원본 자리(상대)와 오른쪽 원본의 무게(0~256)
        val off = IntArray(n)
        val wt = IntArray(n)
        for (k in 0 until n) {
            val s = (k + 0.5f) / n - 0.5f
            val f = floor(s)
            off[k] = f.toInt()
            wt[k] = ((s - f) * 256f + 0.5f).toInt()
        }
        val ow = w * n
        val oh = h * n
        val wide = ByteArray(ow * h)
        for (y in 0 until h) {
            val row = y * w
            var o = y * ow
            for (x in 0 until w) {
                for (k in 0 until n) {
                    val a = (x + off[k]).coerceIn(0, w - 1)
                    val b = (x + off[k] + 1).coerceIn(0, w - 1)
                    val va = px[row + a].toInt() and 0xFF
                    val vb = px[row + b].toInt() and 0xFF
                    wide[o++] = ((va * (256 - wt[k]) + vb * wt[k] + 128) shr 8).toByte()
                }
            }
        }
        val out = ByteArray(ow * oh)
        for (y in 0 until h) {
            for (k in 0 until n) {
                val ra = (y + off[k]).coerceIn(0, h - 1) * ow
                val rb = (y + off[k] + 1).coerceIn(0, h - 1) * ow
                val o = (y * n + k) * ow
                val wb = wt[k]
                val wa = 256 - wb
                for (x in 0 until ow) {
                    out[o + x] = (((wide[ra + x].toInt() and 0xFF) * wa + (wide[rb + x].toInt() and 0xFF) * wb + 128) shr 8).toByte()
                }
            }
        }
        return Luma(ow, oh, out)
    }

    /** 밝기를 뒤집은 그림(검은 바탕의 흰 막대를 엔진이 읽을 수 있게). */
    fun inverted(): Luma = Luma(w, h, ByteArray(px.size) { (px[it].toInt() xor 0xFF).toByte() })

    /**
     * 번진 막대를 또렷하게: 제 밝기의 두 배에서 [reach]픽셀 떨어진 양옆의 평균을 빼요(PC 사진 읽기 `barcode-math.js`의 `sharpen`과 같은 식).
     * 막대를 가로지르는 쪽의 양옆이어야 해서, 누워서 온 카메라 영상이면 [upDown]으로 위아래를 봐요.
     */
    fun sharpened(reach: Int, upDown: Boolean): Luma {
        val out = ByteArray(px.size)
        for (y in 0 until h) {
            val row = y * w
            val up = max(0, y - reach) * w
            val down = min(h - 1, y + reach) * w
            for (x in 0 until w) {
                val a = px[if (upDown) up + x else row + max(0, x - reach)].toInt() and 0xFF
                val b = px[if (upDown) down + x else row + min(w - 1, x + reach)].toInt() and 0xFF
                out[row + x] = ((4 * (px[row + x].toInt() and 0xFF) - a - b) shr 1).coerceIn(0, 255).toByte()
            }
        }
        return Luma(w, h, out)
    }

    /** 그림에 무늬가 얼마나 있는지(밝기의 표준편차). 빈 벽·책상이면 0에 가깝고, 라벨이 있으면 수십이에요. */
    fun contrast(): Float {
        if (px.isEmpty()) return 0f
        val step = max(1, px.size / 20_000) or 1 // 홀수로(줄무늬와 박자가 맞지 않게)
        var n = 0
        var sum = 0.0
        var squares = 0.0
        var i = 0
        while (i < px.size) {
            val v = px[i].toInt() and 0xFF
            sum += v
            squares += v * v
            n++
            i += step
        }
        val mean = sum / n
        return sqrt(max(0.0, squares / n - mean * mean)).toFloat()
    }

    /** 가장 흔한 밝기쯤(가운데값). 돌릴 때 새로 생기는 귀퉁이를 이 밝기로 채워요(가짜 가장자리가 안 생기게). */
    fun median(): Int {
        if (px.isEmpty()) return 0
        val hist = IntArray(256)
        for (b in px) hist[b.toInt() and 0xFF]++
        var seen = 0
        for (v in 0..255) {
            seen += hist[v]
            if (seen * 2 >= px.size) return v
        }
        return 255
    }

    /**
     * 화면에서 볼 때 시계 반대 방향으로 [deg]도 돌리면서 [n]배로 키워요(쌍선형, **한 번의 표본**으로).
     * 돌린 그림을 다시 키우면 두 번 흐려져서 가는 막대가 뭉개져요(곧은 아이폰 라벨 120장: 두 번 86장 → 한 번 103장, 검토에서 잼).
     * 잘리지 않게 그림을 넓히고, 빈 귀퉁이는 가운데값으로 채워요. 돌릴 게 없으면 그냥 키워요.
     */
    fun rotated(deg: Float, n: Int = 1): Luma {
        val k = n.coerceAtLeast(1)
        if (abs(deg) < 0.05f || w == 0 || h == 0) return upscaled(k)
        val rad = Math.toRadians(deg.toDouble())
        val c = cos(rad)
        val s = sin(rad)
        // 돌린 그림(1배)의 크기와 가운데. [unrotate]가 같은 식으로 되돌려요.
        val rw = ceil(abs(w * c) + abs(h * s) - 1e-4).toInt().coerceAtLeast(1)
        val rh = ceil(abs(w * s) + abs(h * c) - 1e-4).toInt().coerceAtLeast(1)
        val ow = rw * k
        val oh = rh * k
        val cxIn = (w - 1) / 2.0
        val cyIn = (h - 1) / 2.0
        val cxOut = (rw - 1) / 2.0
        val cyOut = (rh - 1) / 2.0
        val fill = median()
        val out = ByteArray(ow * oh)
        // 나온 그림의 표본 xo → 돌린 그림(1배)의 자리 (xo + 0.5) / k − 0.5 → 원래 그림의 자리: x = c·dx − s·dy, y = s·dx + c·dy
        val dx0 = 0.5 / k - 0.5 - cxOut
        val stepX = c / k
        val stepY = s / k
        val lastX = (w - 1).toDouble()
        val lastY = (h - 1).toDouble()
        for (yo in 0 until oh) {
            val dy = (yo + 0.5) / k - 0.5 - cyOut
            var xi = c * dx0 - s * dy + cxIn
            var yi = s * dx0 + c * dy + cyIn
            val row = yo * ow
            for (xo in 0 until ow) {
                if (xi >= 0.0 && yi >= 0.0 && xi < lastX && yi < lastY) {
                    // 그림 안쪽(대부분): 네 점을 바로 읽어요. 내림(floor)은 느려서, 음수가 아니면 소수점 아래만 버려요
                    val x0 = xi.toInt()
                    val y0 = yi.toInt()
                    val i = y0 * w + x0
                    val fx = xi - x0
                    val fy = yi - y0
                    val v00 = px[i].toInt() and 0xFF
                    val v10 = px[i + 1].toInt() and 0xFF
                    val v01 = px[i + w].toInt() and 0xFF
                    val v11 = px[i + w + 1].toInt() and 0xFF
                    val top = v00 + (v10 - v00) * fx
                    val bottom = v01 + (v11 - v01) * fx
                    out[row + xo] = (top + (bottom - top) * fy + 0.5).toInt().toByte()
                } else if (xi < -1.0 || yi < -1.0 || xi >= w || yi >= h) {
                    out[row + xo] = fill.toByte()
                } else {
                    val x0 = floor(xi).toInt()
                    val y0 = floor(yi).toInt()
                    val fx = xi - x0
                    val fy = yi - y0
                    val v00 = at(x0, y0, fill)
                    val v10 = at(x0 + 1, y0, fill)
                    val v01 = at(x0, y0 + 1, fill)
                    val v11 = at(x0 + 1, y0 + 1, fill)
                    val top = v00 + (v10 - v00) * fx
                    val bottom = v01 + (v11 - v01) * fx
                    out[row + xo] = (top + (bottom - top) * fy + 0.5).toInt().coerceIn(0, 255).toByte()
                }
                xi += stepX
                yi += stepY
            }
        }
        return Luma(ow, oh, out)
    }

    private fun at(x: Int, y: Int, fill: Int): Int =
        if (x < 0 || y < 0 || x >= w || y >= h) fill else px[y * w + x].toInt() and 0xFF

    /**
     * 기울기(도, -45~45). 밝기가 변하는 방향이 가장 많이 몰린 각도예요. 바코드 막대는 길고 진한 선이라 한 방향이 압도적이에요.
     * 막대가 곧으면 0, [rotated]에 이 값을 그대로 넣으면 곧게 서요. 가로·세로 라벨을 가리지 않게 90도마다 같은 것으로 봐요.
     * 진한 가장자리(위 20%)만 0.25도 칸에 세기를 무게로 쌓고, 꼭대기 주변의 무게 중심을 잡아요.
     * 밝기가 정수라 한쪽 변화가 딱 0인 점이 아주 많은데(각도가 정확히 0으로 몰린 가짜 꼭대기), 그런 점은 빼요.
     * 정말 0도인 그림은 '그대로 읽기'가 먼저 처리해요.
     */
    fun skewDegrees(): Float {
        if (w < 3 || h < 3) return 0f
        // 표본이 40만 개쯤 되게 건너뛰어요(큰 사진에서도 빠르게)
        val step = max(1, sqrt((w.toDouble() * h) / 400_000.0).toInt())
        // 밝기가 옆으로 gx, 아래로 gy만큼 변하는 점이 몇인지부터 세요. 그 둘이 같으면 각도도 세기도 같아서, 느린 각도 재기를 점마다 하지 않아도 돼요
        val counts = IntArray(WAYS * WAYS)
        var y = 1
        while (y < h - 1) {
            val row = y * w
            var x = 1
            while (x < w - 1) {
                val gx = (px[row + x + 1].toInt() and 0xFF) - (px[row + x - 1].toInt() and 0xFF)
                val gy = (px[row + w + x].toInt() and 0xFF) - (px[row - w + x].toInt() and 0xFF)
                counts[(gy + 255) * WAYS + gx + 255]++
                x += step
            }
            y += step
        }
        for (k in 0 until WAYS) { // 한쪽 변화가 0인 점들
            counts[255 * WAYS + k] = 0
            counts[k * WAYS + 255] = 0
        }
        fun strength(i: Int): Int = (i % WAYS - 255).let { it * it } + (i / WAYS - 255).let { it * it }
        val n = counts.sum()
        if (n < 50) return 0f
        // 세기 위 20% 문턱(세기 분포를 4096칸으로)
        val scale = 4096.0 / 130051.0
        val dist = IntArray(4096)
        for (i in counts.indices) if (counts[i] > 0) dist[(strength(i) * scale).toInt()] += counts[i]
        var need = n / 5
        var cut = 4095
        while (cut > 0 && need > dist[cut]) {
            need -= dist[cut]
            cut--
        }
        val hist = DoubleArray(360)
        for (i in counts.indices) if (counts[i] > 0 && (strength(i) * scale).toInt() >= cut) hist[wayBin(i)] += strength(i).toDouble() * counts[i]
        // 둥글게 이어서 부드럽게(1 2 3 4 3 2 1)
        val kernel = intArrayOf(1, 2, 3, 4, 3, 2, 1)
        val smooth = DoubleArray(360)
        var best = 0
        for (i in 0 until 360) {
            var v = 0.0
            for (k in kernel.indices) v += hist[(i + k - 3 + 360) % 360] * kernel[k]
            smooth[i] = v
            if (v > smooth[best]) best = i
        }
        if (smooth[best] <= 0.0) return 0f
        var sum = 0.0
        var moment = 0.0
        for (d in -6..6) {
            val v = smooth[(best + d + 360) % 360]
            sum += v
            moment += v * (best + d)
        }
        return ((moment / sum + 0.5) * 0.25 - 45.0).toFloat()
    }

    /**
     * 처음 잰 기울기([first])를 한 번 더 다듬어요: 그 각도로 세운 그림에서 다시 재서 남은 기울기를 더해요.
     * 가는 막대는 한 번 재면 1~3도 틀려요(픽셀 격자 때문에). 잰 값이 거의 0이면 0.
     */
    fun refineSkew(first: Float): Float {
        if (abs(first) < 0.3f) return 0f
        val rest = rotated(first).skewDegrees()
        return if (abs(rest) < 0.3f) first else first + rest
    }

    /**
     * 세울 각도(도). 거의 곧으면 0이에요: 곧게 든 라벨도 재 보면 ±1~2도로 나와서(실제 사진·영상 65장 모두),
     * 처음 잰 값이 [STRAIGHT_DEG] 안쪽이면 믿지 않고 돌리지 않아요. 괜히 돌리면 흐려지기만 해요.
     */
    fun uprightAngle(): Float {
        val first = skewDegrees()
        return if (abs(first) < STRAIGHT_DEG) 0f else refineSkew(first)
    }

    /** 기울었으면 곧게 세운 그림과 돌린 각도(도)를, 거의 곧으면 이 그림 그대로와 0을 돌려줘요. 원래 그림을 한 번만 돌려요. */
    fun deskewed(): Pair<Luma, Float> {
        val angle = uprightAngle()
        return if (abs(angle) < 0.3f) Pair(this, 0f) else Pair(rotated(angle), angle)
    }

    /**
     * 시계 방향으로 [rotation]도(90·180·270) 정확히 돌려요. 카메라 영상은 눕혀서 와서, 저장할 때 바로 세워요.
     * 자리는 [upright]가 말하는 자리와 같아요. 다른 각도는 그대로 돌려줘요.
     */
    fun turned(rotation: Int): Luma {
        val out: Luma
        when (((rotation % 360) + 360) % 360) {
            90 -> {
                out = Luma(h, w, ByteArray(w * h))
                for (y in 0 until w) for (x in 0 until h) out.px[y * h + x] = px[(h - 1 - x) * w + y]
            }
            180 -> {
                out = Luma(w, h, ByteArray(w * h))
                for (i in px.indices) out.px[i] = px[px.size - 1 - i]
            }
            270 -> {
                out = Luma(h, w, ByteArray(w * h))
                for (y in 0 until w) for (x in 0 until h) out.px[y * h + x] = px[x * w + (w - 1 - y)]
            }
            else -> return this
        }
        return out
    }

    /** 사각형([l],[t])~([r],[b])만 잘라요. 그림 밖은 잘라 내요. */
    fun cropped(l: Int, t: Int, r: Int, b: Int): Luma {
        val x0 = l.coerceIn(0, w)
        val y0 = t.coerceIn(0, h)
        val x1 = r.coerceIn(x0, w)
        val y1 = b.coerceIn(y0, h)
        val cw = x1 - x0
        val ch = y1 - y0
        val out = ByteArray(cw * ch)
        for (y in 0 until ch) System.arraycopy(px, (y0 + y) * w + x0, out, y * cw, cw)
        return Luma(cw, ch, out)
    }
}

/** ARGB 픽셀을 밝기로. 엔진(zxing)과 같은 무게예요: (306·R + 601·G + 117·B + 512) / 1024 */
fun lumaOf(argb: IntArray, w: Int, h: Int): Luma {
    val out = ByteArray(w * h)
    lumaInto(argb, w * h, out, 0)
    return Luma(w, h, out)
}

/** ARGB 픽셀 [count]개를 밝기로 바꿔 [out]의 [offset]부터 담아요(큰 사진을 몇 줄씩 나눠 바꿀 때). */
fun lumaInto(argb: IntArray, count: Int, out: ByteArray, offset: Int) {
    for (i in 0 until count) {
        val c = argb[i]
        out[offset + i] = ((306 * ((c shr 16) and 0xFF) + 601 * ((c shr 8) and 0xFF) + 117 * (c and 0xFF) + 512) shr 10).toByte()
    }
}

/** 처음 잰 기울기가 이 각도(도) 안쪽이면 '곧다'로 봐요(재는 값이 그만큼은 흔들려요). */
const val STRAIGHT_DEG = 2f

/**
 * 사진(가로 [w] × 세로 [h])을 어떤 크기로 읽을지. 1 = 그대로, 0.5 = 절반(큰 사진의 흐린 바코드), 2 = 키워서(작은 사진의 가는 바코드).
 * 키운 그림이 너무 커지지 않게(메모리) 긴 변 2600픽셀까지만 2배로 해요.
 * 3배는 하지 않아요: 시간을 가장 많이 쓰는데(27MP) 실제 라벨 그림 300여 장에서 2배보다 더 읽힌 게 거의 없었어요.
 */
fun photoScales(w: Int, h: Int): List<Float> {
    val long = max(w, h)
    return buildList {
        add(1f)
        if (long > 2000) add(0.5f)
        if (long <= 2600) add(2f)
    }
}
