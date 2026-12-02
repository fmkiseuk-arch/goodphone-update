package kr.goodphone.boxscan

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import zxingcpp.BarcodeReader
import java.io.File

/** 카메라 화면과 플러그인이 주고받는 결과(JSON 문자열). 키 이름은 러스트 모델과 같아요(snake_case). */
object ScanJson {
    const val EXTRA_RESULT = "kr.goodphone.boxscan.RESULT"
    const val EXTRA_ERROR = "kr.goodphone.boxscan.ERROR"
    const val CAMERA_DENIED = "카메라를 허용해 주세요. 설정 → 앱 → 굳폰 재고(시험) → 권한"

    /** 읽을 바코드 형식: 줄 바코드(Code128·39), EAN·UPC, 데이터매트릭스(갤럭시 7자리), QR. */
    val FORMATS = setOf(
        BarcodeReader.Format.CODE_128, BarcodeReader.Format.CODE_39, BarcodeReader.Format.EAN_13,
        BarcodeReader.Format.UPC_A, BarcodeReader.Format.DATA_MATRIX, BarcodeReader.Format.QR_CODE,
    )

    /**
     * 바코드 엔진(zxing-cpp) 설정. 돌아간 라벨(tryRotate), 검은 바탕 흰 바코드(tryInvert, 갤럭시 S947N),
     * 큰 사진의 작은 바코드(tryDownscale)까지 찾아요. 사진은 [harder]로 더 꼼꼼히 봐요.
     * [downscaleFactor]: 줄인 층을 몇 배씩 줄일지(엔진 기본 3 → 1/3, 1/9). 2로 하면 절반·4분의 1 층을 봐요.
     */
    fun reader(harder: Boolean, downscaleFactor: Int = 3): BarcodeReader = BarcodeReader(
        BarcodeReader.Options(
            formats = FORMATS,
            tryHarder = harder,
            tryRotate = true,
            tryInvert = true,
            tryDownscale = true,
            downscaleFactor = downscaleFactor,
        ),
    )

    /** 러스트 공용 규칙(goodphone-core)이 쓰는 형식 이름. */
    fun formatName(format: BarcodeReader.Format): String = when (format) {
        BarcodeReader.Format.CODE_128 -> "CODE_128"
        BarcodeReader.Format.CODE_39 -> "CODE_39"
        BarcodeReader.Format.EAN_13 -> "EAN_13"
        BarcodeReader.Format.UPC_A -> "UPC_A"
        BarcodeReader.Format.DATA_MATRIX -> "DATA_MATRIX"
        BarcodeReader.Format.QR_CODE -> "QR_CODE"
        else -> format.name
    }

    /** 엔진 결과 하나를 [RawRead]로(모서리 네 점을 감싸는 사각형). 글자가 없으면 null. */
    fun toRead(r: BarcodeReader.Result, tMs: Long? = null): RawRead? {
        val text = r.text?.takeIf { it.isNotBlank() } ?: return null
        val p = r.position
        val xs = listOf(p.topLeft.x, p.topRight.x, p.bottomRight.x, p.bottomLeft.x)
        val ys = listOf(p.topLeft.y, p.topRight.y, p.bottomRight.y, p.bottomLeft.y)
        val box = Box(xs.min().toFloat(), ys.min().toFloat(), xs.max().toFloat(), ys.max().toFloat())
        return RawRead(text, formatName(r.format), box, tMs)
    }

    fun scansDir(context: Context): File = File(context.filesDir, "scans").apply { mkdirs() }

    /** 시험 사진·보고서가 폰에 쌓이지 않게, [days]일 지난 것은 지워요(작업 스레드에서 불러요). */
    fun pruneScans(context: Context, days: Int = 7) {
        val cutoff = System.currentTimeMillis() - days * 24L * 60 * 60 * 1000
        try {
            scansDir(context).listFiles()?.forEach { if (it.isFile && it.lastModified() < cutoff) it.delete() }
        } catch (e: Exception) {
            // 못 지워도 읽기에는 지장이 없어요
        }
    }

    fun device(): JSONObject = JSONObject()
        .put("model", Build.MODEL ?: "")
        .put("sdk", Build.VERSION.SDK_INT)

    fun reads(list: List<RawRead>): JSONArray = JSONArray().apply {
        list.forEach { r ->
            put(
                JSONObject()
                    .put("raw", r.raw)
                    .put("format", r.format)
                    .put("bbox", JSONArray().put(r.box.l.toDouble()).put(r.box.t.toDouble()).put(r.box.r.toDouble()).put(r.box.b.toDouble()))
                    .apply { r.tMs?.let { put("t_ms", it) } },
            )
        }
    }

    fun emptyPhoto(context: Context): JSONObject = JSONObject()
        .put("width", 0).put("height", 0).put("photo_path", "")
        .put("scans_dir", scansDir(context).absolutePath).put("decode_ms", 0)
        .put("device", device()).put("reads", JSONArray())

    fun emptyLive(context: Context): JSONObject = JSONObject()
        .put("duration_ms", 0).put("scans_dir", scansDir(context).absolutePath)
        .put("device", device()).put("reads", JSONArray())

    fun emptyImport(context: Context): JSONObject = JSONObject()
        .put("duration_ms", 0).put("scans_dir", scansDir(context).absolutePath)
        .put("device", device()).put("photos", JSONArray()).put("phones", JSONArray())
}
