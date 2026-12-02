package kr.goodphone.boxscan

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

/** 밝기 그림(Luma): 사진·영상을 키우거나 잘라서 다시 읽을 때 써요. */
class LumaTest {
    private fun luma(w: Int, h: Int, vararg v: Int) = Luma(w, h, ByteArray(v.size) { v[it].toByte() })
    private fun ints(l: Luma) = l.px.map { it.toInt() and 0xFF }

    @Test fun argb_pixels_become_brightness_with_the_engine_weights() {
        // 엔진(zxing)과 같은 가중치: (306·R + 601·G + 117·B + 512) / 1024
        val l = lumaOf(intArrayOf(0xFFFFFFFF.toInt(), 0xFF000000.toInt(), 0xFFFF0000.toInt(), 0xFF00FF00.toInt(), 0xFF0000FF.toInt()), 5, 1)
        assertEquals(listOf(255, 0, 76, 150, 29), ints(l))
    }

    @Test fun upscaling_keeps_flat_areas_and_blends_edges() {
        // 검은 줄 하나(0)와 흰 바탕(200): 2배로 키우면 가장자리에 중간 밝기가 생겨요(줄 위치를 더 잘게 알 수 있어요).
        val up = luma(4, 1, 200, 0, 200, 200).upscaled(2)
        assertEquals(8, up.w); assertEquals(2, up.h)
        assertEquals(listOf(200, 150, 50, 50, 150, 200, 200, 200), ints(up).take(8))
        assertEquals(ints(up).take(8), ints(up).drop(8)) // 세로로도 같은 줄
    }

    @Test fun upscaling_by_three_keeps_every_source_pixel() {
        val up = luma(2, 2, 10, 250, 10, 250).upscaled(3)
        assertEquals(6, up.w); assertEquals(6, up.h)
        // 가운데 표본은 원래 값 그대로, 사이는 1/3씩 섞여요
        assertEquals(listOf(10, 10, 90, 170, 250, 250), ints(up).take(6))
    }

    @Test fun upscaling_by_one_returns_the_same_picture() {
        val l = luma(2, 1, 5, 6)
        assertArrayEquals(l.px, l.upscaled(1).px)
    }

    @Test fun crop_takes_a_rectangle_and_clamps_to_the_picture() {
        val l = luma(3, 3, 1, 2, 3, 4, 5, 6, 7, 8, 9)
        val c = l.cropped(1, 1, 5, 5)
        assertEquals(2, c.w); assertEquals(2, c.h)
        assertEquals(listOf(5, 6, 8, 9), ints(c))
    }

    // 사진 크기에 따라 어떤 크기로 읽을지: 큰 사진은 그대로+절반, 작은 사진(카톡으로 줄어든 사진)은 2배·3배로 키워서도 읽어요.
    @Test fun photo_passes_depend_on_photo_size() {
        assertEquals(listOf(1f, 0.5f), photoScales(4000, 3000))
        assertEquals(listOf(1f, 0.5f, 2f), photoScales(2600, 1950))
        assertEquals(listOf(1f, 2f, 3f), photoScales(1500, 2000))
        assertEquals(listOf(1f, 2f, 3f), photoScales(800, 600))
    }
}
