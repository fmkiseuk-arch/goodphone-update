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

    // --- 기울기 바로잡기: 줄 바코드는 3~4도만 기울어도 엔진이 못 읽어요(가로줄 한 줄이 바코드 전체를 지나가야 해서). ---

    /** 세로 줄무늬를 [deg]도 기울인 그림(밝기가 변하는 방향이 deg도). */
    private fun stripes(w: Int, h: Int, deg: Double, period: Double = 8.0): Luma {
        val c = Math.cos(Math.toRadians(deg)); val s = Math.sin(Math.toRadians(deg))
        return Luma(w, h, ByteArray(w * h) { i ->
            val x = i % w; val y = i / w
            (128 + 100 * Math.sin(2 * Math.PI * (x * c + y * s) / period)).toInt().toByte()
        })
    }

    @Test fun rotation_turns_the_picture_counter_clockwise_and_makes_room() {
        // 오른쪽 끝만 밝은 가로 3칸 → 왼쪽으로 90도 돌리면 세로 3칸, 맨 위가 밝아요.
        val r = luma(3, 1, 0, 0, 255).rotated(90f)
        assertEquals(1, r.w); assertEquals(3, r.h)
        assertEquals(listOf(255, 0, 0), ints(r))
    }

    @Test fun rotation_fills_new_corners_with_the_usual_brightness() {
        val r = Luma(40, 20, ByteArray(800) { 77 }).rotated(10f)
        assertEquals(true, r.w > 40 && r.h > 20)
        assertEquals(true, ints(r).all { it == 77 })
    }

    @Test fun skew_is_measured_from_the_direction_of_the_bars() {
        for (deg in listOf(-15.0, -7.0, 4.0, 12.0)) {
            val got = stripes(240, 160, deg, period = 16.0).skewDegrees()
            assertEquals("$deg", deg.toFloat(), got, 0.6f)
        }
    }

    // 가는 막대(주기 6~8픽셀)는 한 번 재면 1~3도 틀려요(픽셀 격자 때문에). 세운 그림에서 한 번 더 재서 맞춰요.
    @Test fun deskew_makes_tilted_fine_bars_upright_again() {
        for ((deg, period) in listOf(9.0 to 8.0, -20.0 to 6.0, 25.0 to 8.0)) {
            val (fixed, turned) = stripes(240, 160, deg, period).deskewed()
            assertEquals("$deg", deg.toFloat(), turned, 0.8f)
            assertEquals("$deg", 0f, fixed.skewDegrees(), 0.8f)
        }
    }

    @Test fun flat_pictures_have_no_skew() {
        assertEquals(0f, Luma(64, 64, ByteArray(64 * 64) { 90 }).skewDegrees(), 0.001f)
    }

    // 큰 사진을 한 번에 다 펼치면 메모리를 많이 써서, 몇 줄씩 나눠 밝기로 바꿔요. 나눠 해도 결과는 같아야 해요.
    @Test fun argb_can_be_converted_piece_by_piece() {
        val argb = intArrayOf(0xFFFFFFFF.toInt(), 0xFF000000.toInt(), 0xFFFF0000.toInt(), 0xFF00FF00.toInt(), 0xFF0000FF.toInt(), 0xFF808080.toInt())
        val whole = lumaOf(argb, 3, 2)
        val out = ByteArray(6)
        lumaInto(argb.copyOfRange(0, 3), 3, out, 0)
        lumaInto(argb.copyOfRange(3, 6), 3, out, 3)
        assertArrayEquals(whole.px, out)
    }

    // 카메라 영상은 눕혀서 와요(세로로 든 폰: 시계 방향으로 90도 돌려야 바로 서요). 라벨 사진을 저장할 때 정확히 4분의 1바퀴씩 돌려요.
    @Test fun quarter_turns_are_exact() {
        // 2×3 그림        1 2
        //                 3 4
        //                 5 6
        val l = luma(2, 3, 1, 2, 3, 4, 5, 6)
        val r90 = l.turned(90) // 시계 방향 90도: 3×2 →  5 3 1 / 6 4 2
        assertEquals(3, r90.w); assertEquals(2, r90.h)
        assertEquals(listOf(5, 3, 1, 6, 4, 2), ints(r90))
        assertEquals(listOf(6, 5, 4, 3, 2, 1), ints(l.turned(180)))
        val r270 = l.turned(270) // 시계 반대 방향 90도 →  2 4 6 / 1 3 5
        assertEquals(listOf(2, 4, 6, 1, 3, 5), ints(r270))
        assertArrayEquals(l.px, l.turned(0).px)
        assertArrayEquals(l.px, l.turned(90).turned(270).px)
    }

    // 돌린 그림의 자리는 ScanMath.upright()가 말하는 자리와 같아야 해요(음영을 맞는 곳에 칠하려고).
    @Test fun quarter_turn_matches_the_upright_box_mapping() {
        val w = 6; val h = 4
        val l = Luma(w, h, ByteArray(w * h) { 0 }).also { it.px[1 * w + 4] = 99.toByte() } // (x=4, y=1)에 점 하나
        for (rotation in listOf(90, 180, 270)) {
            val t = l.turned(rotation)
            val box = upright(Box(4f, 1f, 5f, 2f), rotation, w, h) // 그 점이 차지하는 칸
            assertEquals("$rotation", 99, t.px[box.t.toInt() * t.w + box.l.toInt()].toInt())
        }
    }
}
