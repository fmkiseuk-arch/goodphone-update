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
     * 이 파일은 결과 화면이 받아서 띄웠다고 알려 줄 때([ack])까지 남아 있어요.
     */
    fun resultIntent(context: Context, json: JSONObject, kind: String = "live"): Intent {
        val text = json.toString()
        return try {
            val file = freshResultFile(context, kind)
            writeWhole(file, text)
            Intent().putExtra(EXTRA_RESULT_FILE, file.absolutePath)
        } catch (e: Exception) {
            Intent().putExtra(EXTRA_RESULT, text)
        }
    }

    /** 아직 없는 결과 파일 이름(같은 순간에 둘이 생겨도 덮어쓰지 않아요). */
    private fun freshResultFile(context: Context, kind: String): File {
        val dir = scansDir(context)
        val stamp = System.currentTimeMillis()
        var file = File(dir, "result-$kind-$stamp.json")
        var n = 1
        while (file.exists()) file = File(dir, "result-$kind-$stamp-${n++}.json")
        return file
    }

    /**
     * 파일을 통째로 써요: 옆의 임시 파일에 끝까지 쓴 뒤 이름을 바꿔요. 쓰는 도중에 저장 공간이 떨어지거나 앱이 꺼져도
     * 반쯤 쓰인 파일이 남지 않고, 앞서 있던 온전한 파일도 그대로예요. 실패하면 예외.
     */
    private fun writeWhole(file: File, text: String) {
        val tmp = File(file.path + ".tmp")
        try {
            tmp.writeText(text)
            if (!tmp.renameTo(file)) throw java.io.IOException("이름을 바꾸지 못했어요")
        } finally {
            if (tmp.exists()) tmp.delete() // 실패했을 때만 남아 있어요
        }
    }

    /** 찍는 중인 목록을 임시로 적어 두는 파일. 목록이 바뀔 때마다, 그리고 화면을 떠나는 순간에 써요. */
    const val DRAFT_FILE = "result-draft.json"

    /** 못 받은 결과·임시 목록을 되살리는 한도. 이보다 오래된 것은 꺼내지 않아요(오래된 목록이 갑자기 뜨지 않게). */
    const val PENDING_MAX_AGE_MS = 12 * 60 * 60 * 1000L

    /** 받았다는 표시([ack])로 지울 수 있는 파일 이름: 이 앱이 만든 결과 파일뿐이에요. */
    private val RESULT_NAME = Regex("""result-(live|import)-\d+(-\d+)?\.json""")

    /**
     * 찍는 중인 목록을 임시로 적어 둬요([json]은 결과와 같은 모양). 찍다가 화면을 떠났을 때 안드로이드가 찍는 화면을 닫거나
     * 앱이 꺼져도 목록을 잃지 않으려는 거예요. "draft": true 표시가 붙어요. 적었으면 true. 못 적어도(저장 공간) 찍기는 계속해요.
     */
    @Synchronized
    fun writeDraft(context: Context, json: JSONObject): Boolean = try {
        writeWhole(File(scansDir(context), DRAFT_FILE), json.put("draft", true).toString())
        true
    } catch (e: Exception) {
        false // 임시 저장은 안전장치라, 실패해도 그대로 가요
    }

    @Synchronized
    fun clearDraft(context: Context) {
        try {
            File(scansDir(context), DRAFT_FILE).delete()
        } catch (e: Exception) {
            // 못 지워도 지장은 없어요
        }
    }

    /**
     * 임시로 적어 둔 목록을 '아직 못 받은 결과'로 옮겨요(이름만 바꿔요. 지우지 않아요). 옮긴 파일, 없으면 null.
     * 목록을 누군가에게 건넬 때와 새로 찍기 시작할 때 써요: 건넨 목록은 받았다고 할 때까지 그 이름으로 남고,
     * 새로 찍는 목록과 섞이지 않아요.
     */
    @Synchronized
    fun parkDraft(context: Context): File? = try {
        val draft = File(scansDir(context), DRAFT_FILE)
        if (!draft.isFile) {
            null
        } else {
            val parked = freshResultFile(context, "live")
            if (draft.renameTo(parked)) parked else null
        }
    } catch (e: Exception) {
        null
    }

    /** 결과 파일을 읽어요. 깨진 파일(쓰다 만 것, 빈 것)은 치우고 null. */
    fun load(file: File): JSONObject? = try {
        JSONObject(file.readText())
    } catch (e: Exception) {
        try {
            file.delete()
        } catch (ignored: Exception) {
            // 못 지워도 다음에 또 건너뛰어요
        }
        null
    }

    /**
     * 결과 화면에 전해지지 못한 [kind]("live" 또는 "import") 결과 가운데 가장 새것. (받았다는 표시에 쓸 이름, 결과) 또는 null.
     * 꺼내도 지우지 않아요: 화면이 실제로 띄운 뒤 [ack]로 알려 줘야 지워요(그 전에 화면이 사라져도 잃지 않게).
     * 찍는 화면의 임시 목록([DRAFT_FILE])이 남아 있으면 그것도 못 받은 결과예요. [maxAgeMs]보다 오래된 것은 건너뛰어요.
     */
    fun pending(context: Context, kind: String, maxAgeMs: Long = PENDING_MAX_AGE_MS, now: Long = System.currentTimeMillis()): Pair<String, JSONObject>? {
        if (kind == "live") parkDraft(context)
        val files = try {
            scansDir(context).listFiles { f -> f.isFile && f.name.startsWith("result-$kind-") && RESULT_NAME.matches(f.name) }
        } catch (e: Exception) {
            null
        } ?: return null
        for (file in files.filter { now - it.lastModified() <= maxAgeMs }.sortedByDescending { it.lastModified() }) {
            val json = load(file) ?: continue
            return file.name to json
        }
        return null
    }

    /**
     * 결과 화면이 "받아서 띄웠어요"라고 알려 주면 그 결과 파일을 지워요. [token] = 결과와 함께 건넨 이름.
     * 이 앱이 만든 결과 파일 이름만 통해요(다른 파일은 못 지워요). 지웠으면 true.
     */
    fun ack(context: Context, token: String): Boolean {
        if (!RESULT_NAME.matches(token)) return false
        return try {
            File(scansDir(context), token).delete()
        } catch (e: Exception) {
            false
        }
    }

    /**
     * [resultIntent]가 만든 결과를 읽어요. (결과 글, 받았다는 표시에 쓸 이름 또는 null). 결과가 없으면 null, 파일을 못 읽으면 예외.
     * 읽어도 지우지 않아요([ack]를 받아야 지워요).
     */
    fun readResult(data: Intent?): Pair<String, String?>? {
        val path = data?.getStringExtra(EXTRA_RESULT_FILE) ?: return data?.getStringExtra(EXTRA_RESULT)?.let { it to null }
        val file = File(path)
        return file.readText() to file.name.takeIf { RESULT_NAME.matches(it) }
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

    /** JSON에 담을 수 있는 수로(숫자가 아닌 값·무한대는 0으로). 그런 값 하나 때문에 결과 전체를 못 만들면 안 돼요. */
    private fun number(v: Float): Double = if (v.isNaN() || v.isInfinite()) 0.0 else v.toDouble()

    fun reads(list: List<RawRead>): JSONArray = JSONArray().apply {
        list.forEach { r ->
            put(
                JSONObject()
                    .put("raw", r.raw)
                    .put("format", r.format)
                    .put("bbox", JSONArray().put(number(r.box.l)).put(number(r.box.t)).put(number(r.box.r)).put(number(r.box.b)))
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

/**
 * 찍는 화면 하나가 임시 목록을 적어 두는 일. 목록은 화면 스레드에서 바뀌고 파일은 저장 스레드와 화면 스레드(화면을 떠날 때)에서 써요.
 * 목록이 바뀔 때마다 판 번호가 올라가요. 늦게 끝난 옛 판이 새 판을 덮지 않게 하고, 닫은 뒤에는 쓰지 않아요.
 */
class DraftBook(private val context: Context) {
    private var written = 0L
    private var closed = false

    /**
     * [version]판을 적어요. [json]을 만드는 일([build])은 정말 쓸 때만 해요. 목록이 비었으면([build]가 null) 적어 둔 것을 지워요.
     * 이미 같거나 더 새 판을 적었거나 닫았으면 아무것도 안 해요.
     */
    @Synchronized
    fun save(version: Long, build: () -> JSONObject?) {
        if (closed || version <= written) return
        written = version
        try {
            val json = build()
            if (json != null) ScanJson.writeDraft(context, json) else ScanJson.clearDraft(context)
        } catch (e: Throwable) {
            // 임시 저장은 안전장치예요. 못 해도(메모리 부족 등) 찍기는 계속하고, 앞서 적어 둔 목록은 그대로 남아요.
        }
    }

    /** 이 화면은 끝났어요. 줄 서 있던 쓰기가 뒤늦게 파일을 되살리지 않게 막아요. */
    @Synchronized
    fun close() {
        closed = true
    }
}
