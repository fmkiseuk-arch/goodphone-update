package kr.goodphone.boxscan

import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/**
 * 시험 도구(평소에는 건너뛰어요): 앱의 그림 처리(기울기 바로잡기·키우기)를 실제 그림에 돌려서 결과를 PGM으로 내보내요.
 * 그 결과를 앱과 같은 엔진(zxing-cpp 3.1.1, scripts/build-zxing-harness.sh 또는 파이썬 패키지)으로 읽어 보면,
 * 폰 없이도 "앱 코드 + 같은 엔진"으로 인식률을 확인할 수 있어요.
 * 사용: LUMA_IN=<PGM 폴더> ./gradlew :tauri-plugin-boxscan:cleanTestDebugUnitTest :tauri-plugin-boxscan:testDebugUnitTest --tests '*LumaToolTest*'
 * 결과: 같은 폴더의 out/<이름>.desk.pgm(곧게 세움), .desk2.pgm(2배), .desk3.pgm(3배), skew.txt(잰 기울기)
 */
class LumaToolTest {
    private fun readPgm(f: File): Luma {
        val bytes = f.readBytes()
        var pos = 0
        fun token(): String {
            while (bytes[pos].toInt().toChar().isWhitespace()) pos++
            val start = pos
            while (!bytes[pos].toInt().toChar().isWhitespace()) pos++
            return String(bytes, start, pos - start)
        }
        check(token() == "P5") { "P5 PGM만 읽어요: ${f.name}" }
        val w = token().toInt()
        val h = token().toInt()
        token() // 최대 밝기(255)
        pos++ // 머리말 뒤 공백 한 칸
        return Luma(w, h, bytes.copyOfRange(pos, pos + w * h))
    }

    private fun writePgm(f: File, l: Luma) = f.outputStream().use {
        it.write("P5\n${l.w} ${l.h}\n255\n".toByteArray())
        it.write(l.px)
    }

    @Test fun run_luma_pipeline_on_a_folder_of_pictures() {
        val dir = System.getenv("LUMA_IN")
        assumeTrue("LUMA_IN이 없으면 건너뛰어요", dir != null)
        val out = File(dir, "out").apply { mkdirs() }
        val skew = StringBuilder()
        for (f in File(dir!!).listFiles { x -> x.name.endsWith(".pgm") }!!.sortedBy { it.name }) {
            val src = readPgm(f)
            val t0 = System.nanoTime()
            val (fixed, turned) = src.deskewed()
            val t1 = System.nanoTime()
            val up2 = fixed.upscaled(2)
            val t2 = System.nanoTime()
            val base = f.name.removeSuffix(".pgm")
            writePgm(File(out, "$base.desk.pgm"), fixed)
            writePgm(File(out, "$base.desk2.pgm"), up2)
            writePgm(File(out, "$base.desk3.pgm"), fixed.upscaled(3))
            // 세우지 않고 키운 것(작은 기울기에서는 돌리면서 생기는 흐림이 더 손해일 수 있어서 비교용)
            writePgm(File(out, "$base.up2.pgm"), src.upscaled(2))
            writePgm(File(out, "$base.up3.pgm"), src.upscaled(3))
            skew.append("$base ${"%.2f".format(turned)} deskew_ms=${(t1 - t0) / 1_000_000} up2_ms=${(t2 - t1) / 1_000_000} size=${src.w}x${src.h}\n")
        }
        File(out, "skew.txt").writeText(skew.toString())
    }
}
