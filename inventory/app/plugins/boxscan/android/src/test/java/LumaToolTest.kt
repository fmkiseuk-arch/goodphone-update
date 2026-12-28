package kr.goodphone.boxscan

import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/**
 * 시험 도구(평소에는 건너뛰어요): 앱의 그림 처리(기울기 바로잡기·키우기)를 실제 그림에 돌려서 결과를 PGM으로 내보내요.
 * 그 결과를 앱과 같은 엔진(zxing-cpp 3.1.1, scripts/build-zxing-harness.sh 또는 파이썬 패키지)으로 읽어 보면,
 * 폰 없이도 "앱 코드 + 같은 엔진"으로 인식률을 확인할 수 있어요.
 * 사용: LUMA_IN=<PGM 폴더> ./gradlew :tauri-plugin-boxscan:cleanTestDebugUnitTest :tauri-plugin-boxscan:testDebugUnitTest --tests '*LumaToolTest*'
 * 결과: 같은 폴더의 out/<이름>.up2.pgm(돌리지 않고 2배), .rs2.pgm(세우면서 2배, 한 번에), .desk.pgm(세우기만),
 *       .old2.pgm(예전 방식: 세운 뒤 다시 2배. 비교용), skew.txt(이름, 처음 잰 기울기, 다듬은 각도, 걸린 시간)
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
            val first = src.skewDegrees()
            val t1 = System.nanoTime()
            val angle = src.refineSkew(first)
            val t2 = System.nanoTime()
            val rs2 = src.rotated(angle, 2)
            val t3 = System.nanoTime()
            val up2 = src.upscaled(2)
            val t4 = System.nanoTime()
            val base = f.name.removeSuffix(".pgm")
            val desk = src.rotated(angle)
            writePgm(File(out, "$base.up2.pgm"), up2)
            writePgm(File(out, "$base.rs2.pgm"), rs2)
            writePgm(File(out, "$base.desk.pgm"), desk)
            writePgm(File(out, "$base.old2.pgm"), desk.upscaled(2))
            fun ms(a: Long, b: Long) = (b - a) / 1_000_000
            skew.append("$base ${"%.2f".format(first)} ${"%.2f".format(angle)} skew_ms=${ms(t0, t1)} refine_ms=${ms(t1, t2)} rs2_ms=${ms(t2, t3)} up2_ms=${ms(t3, t4)} size=${src.w}x${src.h}\n")
        }
        File(out, "skew.txt").writeText(skew.toString())
    }
}
