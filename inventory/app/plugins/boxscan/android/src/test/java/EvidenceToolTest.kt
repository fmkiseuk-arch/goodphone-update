package kr.goodphone.boxscan

import org.json.JSONArray
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * 시험 도구(평소에는 건너뛰어요): 실제 라벨 사진에 앱이 그리는 음영·꼬리표를 그려서 내보내요(폰 없이 눈으로 확인).
 * 사용: EVIDENCE_IN=<사진 폴더> EVIDENCE_OUT=<내보낼 폴더> ./gradlew :tauri-plugin-boxscan:testDebugUnitTest --tests '*EvidenceToolTest*'
 * 사진 폴더에는 사진(<이름>.jpg/.webp/.png)과 읽은 바코드(<이름>.reads.json: [{raw, format, bbox:[왼,위,오,아래]}], 바로 선 사진 좌표)를 둬요.
 * 실제 라벨에는 진짜 일련번호가 있으니 저장소 밖의 폴더만 쓰세요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EvidenceToolTest {
    @Test fun paint_real_label_photos() {
        val dir = System.getenv("EVIDENCE_IN")
        val out = System.getenv("EVIDENCE_OUT")
        assumeTrue("EVIDENCE_IN·EVIDENCE_OUT이 없으면 건너뛰어요", dir != null && out != null)
        File(out!!).mkdirs()
        for (photo in File(dir!!).listFiles { f -> f.extension.lowercase() in setOf("jpg", "jpeg", "png", "webp") }!!.sortedBy { it.name }) {
            val json = File(photo.parentFile, "${photo.nameWithoutExtension}.reads.json")
            if (!json.isFile) continue
            val arr = JSONArray(json.readText())
            val reads = (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                val b = o.getJSONArray("bbox")
                RawRead(o.optString("raw", o.optString("text")), o.getString("format"), Box(b.getDouble(0).toFloat(), b.getDouble(1).toFloat(), b.getDouble(2).toFloat(), b.getDouble(3).toFloat()))
            }
            // 사진의 바로 선 폭: 읽은 좌표가 이 폭 기준이에요
            val width = PhotoDecoder.preview(photo, 100_000)?.let { b -> b.width.also { b.recycle() } } ?: continue
            val ok = EvidenceMaker.savePhotoCopy(photo, reads, width, null, File(out, "marked-${photo.nameWithoutExtension}.jpg"))
            println("${photo.name}: ${if (ok) "저장" else "실패"} · 폭 $width · 바코드 ${reads.size}개 · 번호 ${reads.count { phoneNumberOf(it.raw, it.format) != null }}개")
        }
    }
}
