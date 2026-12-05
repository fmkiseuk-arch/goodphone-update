package kr.goodphone.boxscan

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * 시험 도구(평소에는 건너뛰어요): 실제 라벨 사진에서 읽은 바코드로 같은 라벨 칸을 정해 보고, 파이썬 판과 같은 답인지 맞춰 봐요.
 * 사용: MODELLINK_IN=<폴더> ./gradlew :tauri-plugin-boxscan:testDebugUnitTest --tests '*ModelLinkToolTest*'
 * 폴더에는 <이름>.reads.json([{raw, format, bbox:[왼,위,오,아래], axis:[x0,y0,x1,y1]}])과, 있으면 파이썬 답 expected.json
 * ({이름: {brands, codes, gtins, doubts}})을 둬요. 실제 라벨에는 진짜 일련번호가 있으니 저장소 밖의 폴더만 쓰세요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ModelLinkToolTest {
    private fun floats(a: JSONArray) = (0 until a.length()).map { a.getDouble(it).toFloat() }

    private fun strings(o: JSONObject): Map<String, String> = o.keys().asSequence().associateWith { o.getString(it) }

    @Test fun link_real_label_reads() {
        val dir = System.getenv("MODELLINK_IN")
        assumeTrue("MODELLINK_IN이 없으면 건너뛰어요", dir != null)
        val expected = File(dir!!, "expected.json").takeIf { it.isFile }?.let { JSONObject(it.readText()) }
        var same = 0
        var linked = 0
        var doubted = 0
        val differ = mutableListOf<String>()
        for (f in File(dir).listFiles { f -> f.name.endsWith(".reads.json") }!!.sortedBy { it.name }) {
            val name = f.name.removeSuffix(".reads.json")
            val arr = JSONArray(f.readText())
            val reads = (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                val b = floats(o.getJSONArray("bbox"))
                val a = o.optJSONArray("axis")?.let(::floats)
                RawRead(o.getString("raw"), o.getString("format"), Box(b[0], b[1], b[2], b[3]), axis = a?.let { Axis(it[0], it[1], it[2], it[3]) })
            }
            val got = ModelLink.link(reads)
            linked += got.gtins.size
            doubted += got.doubts.size
            println("$name: 바코드 ${reads.size} · 번호 ${got.brands.size} · 붙음 ${got.gtins.size} · 헷갈림 ${got.doubts.size}")
            val e = expected?.optJSONObject(name) ?: continue
            val doubts = e.getJSONArray("doubts").let { d -> (0 until d.length()).map { d.getString(it) }.toSet() }
            val want = FrameLinks(strings(e.getJSONObject("brands")), strings(e.getJSONObject("codes")), strings(e.getJSONObject("gtins")), doubts)
            if (want == got) {
                same++
            } else {
                differ += "$name: 파이썬 붙음 ${want.gtins.size}·헷갈림 ${want.doubts.size}·코드 ${want.codes.size} / 코틀린 붙음 ${got.gtins.size}·헷갈림 ${got.doubts.size}·코드 ${got.codes.size}"
            }
        }
        println("파이썬과 같음 $same, 다름 ${differ.size} (붙음 모두 $linked, 헷갈림 모두 $doubted)")
        assertTrue(differ.joinToString("\n"), differ.isEmpty())
    }
}
