package kr.goodphone.boxscan

import kotlin.math.floor
import kotlin.math.max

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
    for (i in 0 until w * h) {
        val c = argb[i]
        out[i] = ((306 * ((c shr 16) and 0xFF) + 601 * ((c shr 8) and 0xFF) + 117 * (c and 0xFF) + 512) shr 10).toByte()
    }
    return Luma(w, h, out)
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
