package kr.goodphone.boxscan

import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import zxingcpp.BarcodeReader
import java.io.File

/** 카메라 화면과 플러그인이 주고받는 결과(JSON 문자열). 키 이름은 러스트 모델과 같아요(snake_case). */
object ScanJson {
    const val EXTRA_RESULT = "kr.goodphone.boxscan.RESULT"
    const val EXTRA_ERROR = "kr.goodphone.boxscan.ERROR"

    /** 결과(JSON)를 담은 파일 경로. 폰이 많으면 결과가 커서 화면 사이로 직접 건네지 못해요(안드로이드 한도 약 1MB). */
    const val EXTRA_RESULT_FILE = "kr.goodphone.boxscan.RESULT_FILE"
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

    /**
     * 화면이 닫히며 돌려줄 결과. JSON을 파일에 쓰고 그 경로만 실어요.
     * 결과를 통째로 실으면 폰이 수백 대일 때 안드로이드의 전달 한도를 넘어, [완료]를 누르는 순간 목록을 잃을 수 있어요.
     * 파일을 못 쓰면(저장 공간 부족) 예전처럼 통째로 실어요(작은 목록은 그대로 전해져요).
     * [kind]: "live"(찍는 화면) 또는 "import"(사진에서 읽기). 파일 이름에 들어가요(못 받은 결과를 되살릴 때 종류를 가려요).
     */
    fun resultIntent(context: Context, json: JSONObject, kind: String = "live"): Intent {
        val text = json.toString()
        return try {
            val dir = scansDir(context)
            val stamp = System.currentTimeMillis()
            var file = File(dir, "result-$kind-$stamp.json")
            var n = 1
            while (file.exists()) file = File(dir, "result-$kind-$stamp-${n++}.json") // 같은 순간에 둘이 생겨도 덮어쓰지 않아요
            file.writeText(text)
            Intent().putExtra(EXTRA_RESULT_FILE, file.absolutePath)
        } catch (e: Exception) {
            Intent().putExtra(EXTRA_RESULT, text)
        }
    }

    /** 찍는 중인 목록을 임시로 적어 두는 파일. 화면이 가려질 때(홈 버튼, 다른 앱) 써요. */
    const val DRAFT_FILE = "result-draft.json"

    /** 못 받은 결과·임시 목록을 되살리는 한도. 이보다 오래된 것은 꺼내지 않아요(오래된 목록이 갑자기 뜨지 않게). */
    const val PENDING_MAX_AGE_MS = 12 * 60 * 60 * 1000L

    /**
     * 찍는 중인 목록을 임시로 적어 둬요([json]은 결과와 같은 모양). 찍다가 화면을 떠났을 때 안드로이드가 찍는 화면을 닫거나
     * 앱을 꺼도 목록을 잃지 않으려는 거예요. "draft": true 표시가 붙어요. 못 적어도(저장 공간) 찍기는 계속해요.
     */
    fun writeDraft(context: Context, json: JSONObject) {
        try {
            File(scansDir(context), DRAFT_FILE).writeText(json.put("draft", true).toString())
        } catch (e: Exception) {
            // 임시 저장은 안전장치라, 실패해도 그대로 가요
        }
    }

    fun clearDraft(context: Context) {
        try {
            File(scansDir(context), DRAFT_FILE).delete()
        } catch (e: Exception) {
            // 못 지워도 지장은 없어요
        }
    }

    /** 임시로 적어 둔 목록을 꺼내요(꺼내면 지워요). 없거나 못 읽으면 null. */
    fun takeDraft(context: Context): String? {
        val file = File(scansDir(context), DRAFT_FILE)
        if (!file.isFile) return null
        return try {
            file.readText().also { file.delete() }
        } catch (e: Exception) {
            null
        }
    }

    /**
     * 첫 화면에 전해지지 못한 찍기 결과 가운데 가장 새것을 꺼내요(꺼낸 것만 지워요). 없으면 null.
     * [완료]까지 했지만 못 받은 결과(result-live-…)와 임시로 적어 둔 목록([DRAFT_FILE])을 봐요. [maxAgeMs]보다 오래된 것은 건너뛰어요.
     */
    fun takePending(context: Context, maxAgeMs: Long = PENDING_MAX_AGE_MS, now: Long = System.currentTimeMillis()): String? {
        val files = try {
            scansDir(context).listFiles { f -> f.isFile && (f.name == DRAFT_FILE || (f.name.startsWith("result-live-") && f.name.endsWith(".json"))) }
        } catch (e: Exception) {
            null
        } ?: return null
        val newest = files.filter { now - it.lastModified() <= maxAgeMs }.maxByOrNull { it.lastModified() } ?: return null
        return try {
            newest.readText().also { newest.delete() }
        } catch (e: Exception) {
            null
        }
    }

    /** [resultIntent]가 만든 결과를 읽어요(읽은 파일은 지워요). 결과가 없으면 null, 파일을 못 읽으면 예외. */
    fun readResult(data: Intent?): String? {
        val path = data?.getStringExtra(EXTRA_RESULT_FILE) ?: return data?.getStringExtra(EXTRA_RESULT)
        val file = File(path)
        val text = file.readText()
        file.delete()
        return text
    }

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
