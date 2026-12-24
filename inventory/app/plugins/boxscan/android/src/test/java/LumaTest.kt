package kr.goodphone.boxscan

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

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

    // 번진 막대: 양옆보다 어두운 곳은 더 어둡게, 밝은 곳은 더 밝게. 고른 곳은 그대로예요(PC의 사진 읽기와 같은 식).
    @Test fun blurred_bars_become_crisp_only_across_the_bars() {
        val row = luma(5, 1, 100, 100, 60, 100, 100)
        assertEquals(listOf(100, 120, 20, 120, 100), ints(row.sharpened(1, upDown = false)))
        assertEquals("위아래로는 고른 그림", ints(row), ints(row.sharpened(1, upDown = true)))
        val column = luma(1, 5, 100, 100, 60, 100, 100)
        assertEquals(listOf(100, 120, 20, 120, 100), ints(column.sharpened(1, upDown = true)))
        assertEquals(ints(column), ints(column.sharpened(1, upDown = false)))
        // 더 먼 양옆을 볼 수도 있고, 그림 끝에서는 끝 픽셀을 봐요. 밝기는 0~255를 넘지 않아요
        assertEquals(listOf(255, 0, 135, 145), ints(luma(4, 1, 200, 0, 100, 130).sharpened(1, upDown = false)))
        assertEquals(listOf(110, 90, 50, 130), ints(luma(4, 1, 100, 100, 80, 120).sharpened(2, upDown = false)))
    }

    // 빠르게 고친 셈이 예전 식(그대로 옮겨 적은 것)과 한 점도 다르지 않은지: 다르면 읽히는 라벨이 달라져요.
    @Test fun the_fast_formulas_give_exactly_the_old_answers() {
        val random = java.util.Random(3)
        var tilted = 0
        repeat(40) { round ->
            val w = 3 + random.nextInt(if (round % 8 == 0) 900 else 160)
            val h = 3 + random.nextInt(if (round % 8 == 0) 700 else 120)
            val lean = random.nextDouble() * 90 - 45
            val (c, s) = Pair(Math.cos(Math.toRadians(lean)), Math.sin(Math.toRadians(lean)))
            val wide = 2 + random.nextInt(6)
            val noise = 1 + random.nextInt(if (round % 5 == 4) 255 else 40)
            val l = Luma(w, h, ByteArray(w * h) { i -> // 기운 줄무늬(막대)에 잡음을 얹은 그림
                val bar = Math.floorMod(Math.floor(((i % w) * c + (i / w) * s) / wide).toInt(), 2) * 200
                (bar + random.nextInt(noise)).coerceAtMost(255).toByte()
            })
            val want = oldSkew(l)
            if (abs(want) > 2f) tilted++
            assertEquals("$round ${w}×$h", want, l.skewDegrees(), 0f)
            for (deg in listOf(want, 0.04f, -7.3f, 90f, 133f)) for (n in 1..3) {
                assertArrayEquals("$round ${deg}도 ${n}배", oldRotated(l, deg, n), l.rotated(deg, n).px)
            }
            for (reach in listOf(1, 3)) for (upDown in listOf(true, false)) {
                val got = l.sharpened(reach, upDown).px
                for (i in got.indices) {
                    val (x, y) = Pair(i % w, i / w)
                    fun at(dx: Int, dy: Int) = l.px[(y + dy).coerceIn(0, h - 1) * w + (x + dx).coerceIn(0, w - 1)].toInt() and 0xFF
                    val sides = if (upDown) at(0, -reach) + at(0, reach) else at(-reach, 0) + at(reach, 0)
                    if (((4 * at(0, 0) - sides) shr 1).coerceIn(0, 255).toByte() != got[i]) org.junit.Assert.fail("또렷하게 $round $x,$y")
                }
            }
        }
        assertTrue("기운 그림이 넉넉히 있어야 해요 $tilted", tilted >= 20)
    }

    /** 점마다 각도를 재던 예전 식. */
    private fun oldSkew(l: Luma): Float {
        val (w, h, px) = Triple(l.w, l.h, l.px)
        val step = maxOf(1, Math.sqrt((w.toDouble() * h) / 400_000.0).toInt())
        val found = ArrayList<Pair<Int, Int>>() // 세기, 각도 칸
        for (y in 1 until h - 1 step step) for (x in 1 until w - 1 step step) {
            val gx = (px[y * w + x + 1].toInt() and 0xFF) - (px[y * w + x - 1].toInt() and 0xFF)
            val gy = (px[(y + 1) * w + x].toInt() and 0xFF) - (px[(y - 1) * w + x].toInt() and 0xFF)
            if (gx == 0 || gy == 0) continue
            var a = Math.toDegrees(kotlin.math.atan2(gy.toDouble(), gx.toDouble())) + 45.0
            a -= Math.floor(a / 90.0) * 90.0
            found += Pair(gx * gx + gy * gy, (a * 4.0).toInt().coerceIn(0, 359))
        }
        if (found.size < 50) return 0f
        val scale = 4096.0 / 130051.0
        val dist = IntArray(4096)
        for ((mag, _) in found) dist[(mag * scale).toInt()]++
        var need = found.size / 5
        var cut = 4095
        while (cut > 0 && need > dist[cut]) {
            need -= dist[cut]
            cut--
        }
        val hist = DoubleArray(360)
        for ((mag, bin) in found) if ((mag * scale).toInt() >= cut) hist[bin] += mag.toDouble()
        val kernel = intArrayOf(1, 2, 3, 4, 3, 2, 1)
        val smooth = DoubleArray(360) { i -> kernel.indices.sumOf { k -> hist[(i + k - 3 + 360) % 360] * kernel[k] } }
        val best = smooth.indices.maxByOrNull { smooth[it] }!!
        if (smooth[best] <= 0.0) return 0f
        var sum = 0.0
        var moment = 0.0
        for (d in -6..6) {
            sum += smooth[(best + d + 360) % 360]
            moment += smooth[(best + d + 360) % 360] * (best + d)
        }
        return ((moment / sum + 0.5) * 0.25 - 45.0).toFloat()
    }

    /** 점마다 내림([Math.floor])을 부르던 예전 식. */
    private fun oldRotated(l: Luma, deg: Float, k: Int): ByteArray {
        if (abs(deg) < 0.05f) return l.upscaled(k).px
        val (w, h) = Pair(l.w, l.h)
        val rad = Math.toRadians(deg.toDouble())
        val (c, s) = Pair(Math.cos(rad), Math.sin(rad))
        val rw = Math.ceil(Math.abs(w * c) + Math.abs(h * s) - 1e-4).toInt().coerceAtLeast(1)
        val rh = Math.ceil(Math.abs(w * s) + Math.abs(h * c) - 1e-4).toInt().coerceAtLeast(1)
        val fill = l.median()
        fun at(x: Int, y: Int): Int = if (x < 0 || y < 0 || x >= w || y >= h) fill else l.px[y * w + x].toInt() and 0xFF
        val out = ByteArray(rw * k * rh * k)
        for (yo in 0 until rh * k) {
            val dy = (yo + 0.5) / k - 0.5 - (rh - 1) / 2.0
            var xi = c * (0.5 / k - 0.5 - (rw - 1) / 2.0) - s * dy + (w - 1) / 2.0
            var yi = s * (0.5 / k - 0.5 - (rw - 1) / 2.0) + c * dy + (h - 1) / 2.0
            for (xo in 0 until rw * k) {
                val x0 = Math.floor(xi).toInt()
                val y0 = Math.floor(yi).toInt()
                val top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * (xi - x0)
                val bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * (xi - x0)
                out[yo * rw * k + xo] = (top + (bottom - top) * (yi - y0) + 0.5).toInt().coerceIn(0, 255).toByte()
                xi += c / k
                yi += s / k
            }
        }
        return out
    }

    @Test fun inverting_swaps_dark_and_light() = assertEquals(listOf(255, 0, 155), ints(luma(3, 1, 0, 255, 100).inverted()))

    @Test fun crop_takes_a_rectangle_and_clamps_to_the_picture() {
        val l = luma(3, 3, 1, 2, 3, 4, 5, 6, 7, 8, 9)
        val c = l.cropped(1, 1, 5, 5)
        assertEquals(2, c.w); assertEquals(2, c.h)
        assertEquals(listOf(5, 6, 8, 9), ints(c))
    }

    // 사진 크기에 따라 어떤 크기로 읽을지: 큰 사진은 그대로+절반, 작은 사진(카톡으로 줄어든 사진)은 2배로 키워서도 읽어요.
    // 3배는 하지 않아요: 시간은 가장 많이 쓰는데(27MP) 실제 라벨 그림 300여 장에서 2배보다 더 읽힌 게 거의 없었어요(검토에서 잼).
    @Test fun photo_passes_depend_on_photo_size() {
        assertEquals(listOf(1f, 0.5f), photoScales(4000, 3000))
        assertEquals(listOf(1f, 0.5f, 2f), photoScales(2600, 1950))
        assertEquals(listOf(1f, 2f), photoScales(1500, 2000))
        assertEquals(listOf(1f, 2f), photoScales(800, 600))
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

    // --- 세우기와 키우기를 한 번에(검토에서 찾음): 돌린 그림을 다시 키우면 두 번 흐려져서 가는 막대가 뭉개져요. ---

    @Test fun rotating_and_enlarging_in_one_pass_matches_the_two_steps_at_a_right_angle() {
        // 90도는 표본이 픽셀에 딱 맞아서 흐려지지 않아요. 한 번에 한 것과 돌린 뒤 키운 것이 같아야 해요(반올림 차이 1까지).
        val l = luma(3, 2, 10, 80, 250, 40, 120, 200)
        val one = l.rotated(90f, 2)
        val two = l.rotated(90f).upscaled(2)
        assertEquals(two.w, one.w); assertEquals(two.h, one.h)
        // 맨 바깥 한 줄은 빼요(그림 밖과 섞이는 자리라, 키우기는 끝 픽셀을 늘이고 돌리기는 채움 밝기와 섞어요)
        for (y in 1 until one.h - 1) for (x in 1 until one.w - 1) {
            val i = y * one.w + x
            assertEquals("($x, $y)", ints(two)[i].toFloat(), ints(one)[i].toFloat(), 1f)
        }
    }

    @Test fun enlarging_without_rotation_is_plain_upscaling() {
        val l = luma(4, 1, 200, 0, 200, 200)
        assertArrayEquals(l.upscaled(2).px, l.rotated(0f, 2).px)
        assertArrayEquals(l.px, l.rotated(0f, 1).px)
    }

    // 점 하나를 돌리고(키우고) 나서 찾은 자리를 되돌리면 원래 자리여야 해요(읽힌 바코드에 음영을 맞는 곳에 칠하려고).
    @Test fun a_dot_goes_back_to_where_it_was() {
        val w = 120; val h = 80
        val src = Luma(w, h, ByteArray(w * h)).also { for (dy in 0..2) for (dx in 0..2) it.px[(30 + dy) * w + 70 + dx] = 255.toByte() } // 가운데 (71, 31)
        for (deg in listOf(7.3f, -20f, 90f, 135f)) for (n in listOf(1, 2)) {
            val r = src.rotated(deg, n)
            var sum = 0.0; var mx = 0.0; var my = 0.0
            for (i in r.px.indices) {
                val v = (r.px[i].toInt() and 0xFF).toDouble()
                sum += v; mx += v * (i % r.w + 0.5); my += v * (i / r.w + 0.5)
            }
            // 키운 그림의 자리(픽셀 가장자리 기준) → n으로 나눠 돌린 그림의 자리(픽셀 가운데 기준) → 되돌리기
            val x = (mx / sum / n - 0.5).toFloat(); val y = (my / sum / n - 0.5).toFloat()
            val back = unrotate(Box(x, y, x, y), deg, w, h)
            assertEquals("$deg ${n}배 x", 71f, back.l, 0.5f)
            assertEquals("$deg ${n}배 y", 31f, back.t, 0.5f)
        }
    }

    // 곧게 든 라벨도 재 보면 ±1~2도로 나와요(실제 사진·영상 65장 모두). 그 안쪽은 '곧다'로 보고 돌리지 않아요.
    // 괜히 돌리면 흐려지기만 해요(검토에서 찾음: 곧은 아이폰 라벨 120장에서 86장 → 106장).
    @Test fun nearly_straight_pictures_are_not_rotated() {
        val rnd = java.util.Random(7)
        val w = 400; val h = 240
        for (period in listOf(4, 6, 8)) {
            val l = Luma(w, h, ByteArray(w * h) { i ->
                val base = if (((i % w) / (period / 2)) % 2 == 0) 40 else 215
                (base + rnd.nextGaussian() * 4).toInt().coerceIn(0, 255).toByte()
            })
            val (same, turned) = l.deskewed()
            assertEquals("주기 $period", true, same === l)
            assertEquals(0f, turned, 0f)
        }
    }

    @Test fun small_tilts_are_left_alone_and_real_tilts_are_measured_twice() {
        assertEquals(0f, stripes(240, 160, 1.0, period = 16.0).uprightAngle(), 0f) // 2도 안쪽은 곧다고 봐요
        assertEquals(9f, stripes(240, 160, 9.0).uprightAngle(), 0.8f)
    }
}
