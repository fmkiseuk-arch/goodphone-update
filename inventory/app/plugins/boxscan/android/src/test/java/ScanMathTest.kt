package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ScanMathTest {
    @Test fun grid2_covers_whole_photo() {
        val t = tiles(4000, 3000, grid = 2, overlap = 0.2f)
        assertEquals(4, t.size)
        assertEquals(0, t.minOf { it.x }); assertEquals(4000, t.maxOf { it.x + it.w })
        assertEquals(0, t.minOf { it.y }); assertEquals(3000, t.maxOf { it.y + it.h })
    }

    @Test fun neighbouring_tiles_overlap() {
        val t = tiles(4000, 3000, grid = 2, overlap = 0.2f).sortedBy { it.x }
        assertTrue(t.last().x < t.first().x + t.first().w)
    }

    @Test fun tile_never_exceeds_max_pixels() {
        tiles(8000, 6000, grid = 2, overlap = 0.2f, maxPixels = 4_000_000).forEach {
            assertTrue((it.w * it.scale) * (it.h * it.scale) <= 4_000_000f + 1f)
        }
    }

    @Test fun toPhoto_undoes_offset_and_scale() {
        val tile = Tile(x = 1000, y = 500, w = 2000, h = 2000, scale = 0.5f)
        assertEquals(Box(1200f, 700f, 1400f, 900f), toPhoto(tile, Box(100f, 100f, 200f, 200f)))
    }

    @Test fun dedup_keeps_largest_box() {
        val out = dedup(listOf(RawRead("A", "CODE_128", Box(0f, 0f, 10f, 10f)), RawRead("A", "CODE_128", Box(0f, 0f, 20f, 20f))))
        assertEquals(1, out.size); assertEquals(20f, out[0].box.r)
    }

    @Test fun stable_filter_needs_two_frames_and_reports_once() {
        val f = StableFilter(2)
        assertEquals(emptyList<String>(), f.feed(listOf("A")))
        assertEquals(listOf("A"), f.feed(listOf("A")))
        assertEquals(emptyList<String>(), f.feed(listOf("A")))
    }

    @Test fun upright_rotate90_maps_box_into_portrait() {
        // 4000x3000 가로로 저장된 사진, 세워 보려면 시계 방향 90도
        assertEquals(Box(2700f, 100f, 2900f, 400f), upright(Box(100f, 100f, 400f, 300f), 90, 4000, 3000))
    }

    @Test fun upright_rotate270_and_180() {
        assertEquals(Box(100f, 3600f, 300f, 3900f), upright(Box(100f, 100f, 400f, 300f), 270, 4000, 3000))
        assertEquals(Box(3600f, 2700f, 3900f, 2900f), upright(Box(100f, 100f, 400f, 300f), 180, 4000, 3000))
        assertEquals(Box(100f, 100f, 400f, 300f), upright(Box(100f, 100f, 400f, 300f), 0, 4000, 3000))
    }

    @Test fun in_center_uses_middle_sixty_percent() {
        assertTrue(inCenter(Box(450f, 450f, 550f, 550f), 1000, 1000))
        assertTrue(!inCenter(Box(0f, 0f, 100f, 100f), 1000, 1000))
        assertTrue(!inCenter(Box(850f, 450f, 950f, 550f), 1000, 1000))
    }

    @Test fun dedup_keeps_far_apart_duplicates() {
        // 같은 모델 박스 두 개의 모델 코드: 값은 같아도 자리가 멀면 둘 다 남아요.
        val out = dedup(listOf(RawRead("SM-S948N", "CODE_128", Box(0f, 0f, 100f, 20f)), RawRead("SM-S948N", "CODE_128", Box(500f, 0f, 600f, 20f))))
        assertEquals(2, out.size)
    }

    @Test fun stable_filter_reports_again_after_absence() {
        val f = StableFilter(need = 2, forgetAfter = 3)
        f.feed(listOf("M")); assertEquals(listOf("M"), f.feed(listOf("M")))
        repeat(3) { f.feed(emptyList()) }
        assertEquals(emptyList<String>(), f.feed(listOf("M")))
        assertEquals(listOf("M"), f.feed(listOf("M")))
    }

    @Test fun stable_filter_short_gap_does_not_report_again() {
        val f = StableFilter(need = 2, forgetAfter = 3)
        f.feed(listOf("M")); f.feed(listOf("M"))
        f.feed(emptyList())
        f.feed(listOf("M"))
        assertEquals(emptyList<String>(), f.feed(listOf("M")))
    }

    @Test fun rotation_follows_how_the_phone_is_held() {
        assertEquals(0, rotationFor(10))      // 세로
        assertEquals(3, rotationFor(90))      // 오른쪽으로 눕힘 → ROTATION_270
        assertEquals(2, rotationFor(180))
        assertEquals(1, rotationFor(270))     // 왼쪽으로 눕힘 → ROTATION_90
        assertEquals(0, rotationFor(350))
        assertEquals(null, rotationFor(-1))   // 평평하게 놓음(알 수 없음)
    }
}
