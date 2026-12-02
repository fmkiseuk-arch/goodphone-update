package kr.goodphone.boxscan

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * 밝기(0~255)만 있는 그림. 사진이나 카메라 영상을 **키우거나 잘라서 다시 읽을 때** 써요.
 * 가는 바코드(아이폰 일련번호)는 줄 하나가 2픽셀이 안 되면 그대로는 못 읽는데, 2~3배로 키워서 읽으면 읽혀요.
 * (실제 라벨 사진으로 확인: 그대로는 긴 변 1600픽셀까지, 3배로 키우면 1080픽셀까지 읽혔어요.)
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
     * 화면에서 볼 때 시계 반대 방향으로 [deg]도 돌려요(쌍선형). 잘리지 않게 그림을 넓히고, 빈 귀퉁이는 가운데값으로 채워요.
     */
    fun rotated(deg: Float): Luma {
        if (abs(deg) < 0.05f || w == 0 || h == 0) return this
        val rad = Math.toRadians(deg.toDouble())
        val c = cos(rad)
        val s = sin(rad)
        val ow = ceil(abs(w * c) + abs(h * s) - 1e-4).toInt().coerceAtLeast(1)
        val oh = ceil(abs(w * s) + abs(h * c) - 1e-4).toInt().coerceAtLeast(1)
        val cxIn = (w - 1) / 2.0
        val cyIn = (h - 1) / 2.0
        val cxOut = (ow - 1) / 2.0
        val cyOut = (oh - 1) / 2.0
        val fill = median()
        val out = ByteArray(ow * oh)
        for (yo in 0 until oh) {
            val dy = yo - cyOut
            // 나온 그림의 점 → 원래 그림의 자리: x = c·dx − s·dy, y = s·dx + c·dy
            var xi = -c * cxOut - s * dy + cxIn
            var yi = -s * cxOut + c * dy + cyIn
            val row = yo * ow
            for (xo in 0 until ow) {
                val x0 = floor(xi).toInt()
                val y0 = floor(yi).toInt()
                if (x0 < -1 || y0 < -1 || x0 >= w || y0 >= h) {
                    out[row + xo] = fill.toByte()
                } else {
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
                xi += c
                yi += s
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
        val cap = ((w - 2) / step + 1) * ((h - 2) / step + 1)
        val mags = IntArray(cap)
        val bins = ShortArray(cap)
        var n = 0
        var y = 1
        while (y < h - 1) {
            val row = y * w
            var x = 1
            while (x < w - 1) {
                val gx = (px[row + x + 1].toInt() and 0xFF) - (px[row + x - 1].toInt() and 0xFF)
                val gy = (px[row + w + x].toInt() and 0xFF) - (px[row - w + x].toInt() and 0xFF)
                if (gx != 0 && gy != 0) {
                    var a = Math.toDegrees(atan2(gy.toDouble(), gx.toDouble())) + 45.0
                    a -= floor(a / 90.0) * 90.0 // 0..90 (원래 -45..45)
                    mags[n] = gx * gx + gy * gy
                    bins[n] = (a * 4.0).toInt().coerceIn(0, 359).toShort()
                    n++
                }
                x += step
            }
            y += step
        }
        if (n < 50) return 0f
        // 세기 위 20% 문턱(세기 분포를 4096칸으로)
        val scale = 4096.0 / 130051.0
        val dist = IntArray(4096)
        for (i in 0 until n) dist[(mags[i] * scale).toInt()]++
        var need = n / 5
        var cut = 4095
        while (cut > 0 && need > dist[cut]) {
            need -= dist[cut]
            cut--
        }
        val hist = DoubleArray(360)
        for (i in 0 until n) if ((mags[i] * scale).toInt() >= cut) hist[bins[i].toInt()] += mags[i].toDouble()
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
     * 기울기를 재서 곧게 세워요. 한 번 재면 가는 막대에서는 조금 덜 재져서, 세운 그림에서 한 번 더 재요([rounds]번).
     * 항상 원래 그림을 한 번만 돌려요(여러 번 돌리면 흐려져요). 돌린 그림과 돌린 각도(도)를 돌려줘요.
     */
    fun deskewed(rounds: Int = 2): Pair<Luma, Float> {
        var total = 0f
        var cur = this
        repeat(rounds) {
            val e = cur.skewDegrees()
            if (abs(e) < 0.3f) return Pair(cur, total)
            total += e
            cur = rotated(total)
        }
        return Pair(cur, total)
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

/**
 * 사진(가로 [w] × 세로 [h])을 어떤 크기로 읽을지. 1 = 그대로, 0.5 = 절반(큰 사진의 흐린 바코드), 2·3 = 키워서(작은 사진의 가는 바코드).
 * 키운 그림이 너무 커지지 않게(메모리) 긴 변 2600픽셀까지만 2배, 2000픽셀까지만 3배로 해요.
 */
fun photoScales(w: Int, h: Int): List<Float> {
    val long = max(w, h)
    return buildList {
        add(1f)
        if (long > 2000) add(0.5f)
        if (long <= 2600) add(2f)
        if (long <= 2000) add(3f)
    }
}
