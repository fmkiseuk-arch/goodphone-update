package kr.goodphone.boxscan

import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.annotation.VisibleForTesting
import org.json.JSONArray
import org.json.JSONObject
import zxingcpp.BarcodeReader
import java.io.File

/** 카메라 화면과 플러그인이 주고받는 결과(JSON 문자열). 키 이름은 러스트 모델과 같아요(snake_case). */
/**
 * 파일을 통째로 써요: 옆의 임시 파일에 끝까지 쓰고, 그 내용을 저장 장치에 내린(sync) 뒤에 이름을 바꿔요.
 * 쓰는 도중에 저장 공간이 떨어지거나 앱이 꺼져도 반쯤 쓰인 파일이 남지 않고, 앞서 있던 온전한 파일도 그대로예요.
 * 내리지 않고 이름만 바꾸면, 그 직후 폰 전원이 꺼졌을 때(낡은 배터리) 이름은 새 파일인데 내용이 비어 있을 수 있어요.
 * 실패하면 예외. (결과·임시 목록 파일과 이름표 파일이 같이 써요.)
 */
internal fun writeWhole(file: File, text: String) {
    val tmp = File(file.path + ".tmp")
    try {
        java.io.FileOutputStream(tmp).use { out ->
            out.write(text.toByteArray(Charsets.UTF_8))
            out.flush()
            out.fd.sync()
        }
        if (!tmp.renameTo(file)) throw java.io.IOException("이름을 바꾸지 못했어요")
    } finally {
        if (tmp.exists()) tmp.delete() // 실패했을 때만 남아 있어요
    }
}

object ScanJson {
    const val EXTRA_RESULT = "kr.goodphone.boxscan.RESULT"
    const val EXTRA_ERROR = "kr.goodphone.boxscan.ERROR"

    /** 결과(JSON)를 담은 파일 경로. 폰이 많으면 결과가 커서 화면 사이로 직접 건네지 못해요(안드로이드 한도 약 1MB). */
    const val EXTRA_RESULT_FILE = "kr.goodphone.boxscan.RESULT_FILE"

    /** 파일에 적지 못해 앱이 들고 있는 목록의 이름표([handOut]). 목록을 통째로 싣지 않고 이름표만 건네요. */
    const val EXTRA_RESULT_HELD = "kr.goodphone.boxscan.RESULT_HELD"
    const val CAMERA_DENIED = "카메라를 허용해 주세요. 설정 → 앱 → 굳폰 재고(시험) → 권한"

    /** 읽을 바코드 형식: 줄 바코드(Code128·39, EAN·UPC). */
    val BARS = setOf(BarcodeReader.Format.CODE_128, BarcodeReader.Format.CODE_39, BarcodeReader.Format.EAN_13, BarcodeReader.Format.UPC_A)

    /** 네모 코드: 데이터매트릭스(갤럭시 7자리), QR. */
    val SQUARES = setOf(BarcodeReader.Format.DATA_MATRIX, BarcodeReader.Format.QR_CODE)

    /** 손본 그림(또렷하게 · 뒤집어)에서는 이만큼의 줄이 같은 값이어야 받아요. 틀리게 읽힌 값은 거의 두세 줄에서만 나와요(지어낸 라벨 그림으로 잰 것). */
    const val SURE_LINES = 4

    /**
     * 바코드 엔진(zxing-cpp) 설정. 꼼꼼히(tryHarder), 돌아간 라벨(tryRotate), 큰 사진의 작은 바코드(tryDownscale)까지 찾아요.
     * [invert]는 검은 바탕 흰 코드인데, 엔진은 네모 코드만 그렇게 봐요. 흰 막대(갤럭시 S947N)는 밝기를 뒤집은 그림을 넘겨야 읽어요([SplitEngine]).
     * [minLines]는 막대를 가로지르며 읽은 줄 가운데 몇 줄이 같은 값이어야 받는지예요(엔진의 처음 값 2).
     */
    fun reader(formats: Set<BarcodeReader.Format>, invert: Boolean = false, minLines: Int = 2): BarcodeReader = BarcodeReader(
        BarcodeReader.Options(
            formats = formats,
            tryHarder = true,
            tryRotate = true,
            tryInvert = invert,
            tryDownscale = true,
            downscaleFactor = 3,
            minLineCount = minLines,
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

    /** 엔진 결과 하나를 [RawRead]로(모서리 네 점을 감싸는 사각형과, 네 점에서 꺼낸 읽는 방향). 글자가 없으면 null. */
    fun toRead(r: BarcodeReader.Result, tMs: Long? = null): RawRead? {
        val text = r.text?.takeIf { it.isNotBlank() } ?: return null
        val p = r.position
        val xs = listOf(p.topLeft.x, p.topRight.x, p.bottomRight.x, p.bottomLeft.x)
        val ys = listOf(p.topLeft.y, p.topRight.y, p.bottomRight.y, p.bottomLeft.y)
        val box = Box(xs.min().toFloat(), ys.min().toFloat(), xs.max().toFloat(), ys.max().toFloat())
        val axis = axisOf(
            p.topLeft.x.toFloat(), p.topLeft.y.toFloat(), p.topRight.x.toFloat(), p.topRight.y.toFloat(),
            p.bottomRight.x.toFloat(), p.bottomRight.y.toFloat(), p.bottomLeft.x.toFloat(), p.bottomLeft.y.toFloat(),
        )
        return RawRead(text, formatName(r.format), box, tMs, axis)
    }

    fun scansDir(context: Context): File = File(context.filesDir, "scans").apply { mkdirs() }

    /**
     * 화면이 닫히며 돌려줄 결과. JSON을 파일에 쓰고 그 경로만 실어요.
     * 결과를 통째로 실으면 폰이 수백 대일 때 안드로이드의 전달 한도를 넘어, [완료]를 누르는 순간 목록을 잃을 수 있어요.
     * 파일을 못 쓰면(저장 공간 부족) 통째로 실어요. 통째로 싣기에 너무 크면([INLINE_MAX_CHARS]) 확인용 자료(읽은 바코드 원문)를
     * 빼고 폰 목록만 실어요: 큰 것을 그대로 실으면 건네는 순간 앱이 꺼져요. (부르는 쪽은 [EXTRA_RESULT_FILE]이 있는지 보고,
     * 없으면 앞서 적어 둔 임시 목록을 지우지 말아야 해요: 폰에 남은 것이 그것뿐이에요.)
     * [kind]: "live"(찍는 화면) 또는 "import"(사진에서 읽기). 파일 이름에 들어가요(못 받은 결과를 되살릴 때 종류를 가려요).
     * 이 파일은 결과 화면이 받아서 띄웠다고 알려 줄 때([ack])까지 남아 있어요.
     */
    fun resultIntent(context: Context, json: JSONObject, kind: String = "live"): Intent {
        val text = json.toString()
        return try {
            val file = freshResultFile(context, kind)
            write(file, text)
            Intent().putExtra(EXTRA_RESULT_FILE, file.absolutePath)
        } catch (e: Exception) {
            Intent().putExtra(EXTRA_RESULT, if (text.length <= INLINE_MAX_CHARS) text else slim(json).toString())
        }
    }

    /** 화면 사이로 직접 건넬 수 있는 결과의 크기(글자 수). 안드로이드 한도(약 1MB, 글자 하나에 2바이트)의 절반에 못 미치게 잡았어요. */
    const val INLINE_MAX_CHARS = 200_000

    /**
     * 결과에서 덩치 큰 확인용 자료(읽은 바코드 원문, 0.0.14 라벨 글씨 보고서 `labels`)를 뺀 것. 폰 목록과 사진 경로는 그대로예요. [json]을 바로 고쳐요.
     * 뺐다는 표시("slim")를 붙여요: 결과 화면이 모델 코드를 붙이지 못한 까닭을 알려 줘요.
     */
    @VisibleForTesting
    internal fun slim(json: JSONObject): JSONObject {
        json.put("slim", true)
        json.put("reads", JSONArray())
        // 사진에서 읽기 결과는 사진마다 읽은 바코드가 들어 있어요(찍는 화면의 "photos"는 경로 글자라 그대로 둬요)
        val photos = json.optJSONArray("photos")
        if (photos != null) for (i in 0 until photos.length()) (photos.opt(i) as? JSONObject)?.put("reads", JSONArray())
        // 0.0.14: 번호마다의 라벨 글씨 보고서(읽은 횟수·표·가린 글씨)도 확인용이에요. 폰마다의 label과 label_keys는 이름을 붙이는 데 써서 그대로 둬요.
        if (json.has("labels")) json.put("labels", JSONObject())
        return json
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

    /** 파일을 쓰는 일. 시험에서는 '저장 공간이 없는' 상황을 흉내 내려고 바꿔 끼워요(앱에서는 바꾸지 않아요). */
    @Volatile
    internal var write: (File, String) -> Unit = { file, text -> writeWhole(file, text) }

    /** 찍는 중인 목록을 임시로 적어 두는 파일. 목록이 바뀔 때마다, 그리고 화면을 떠나는 순간에 써요. */
    const val DRAFT_FILE = "result-draft.json"

    /** 못 받은 결과·임시 목록을 되살리는 한도. 이보다 오래된 것은 꺼내지 않아요(오래된 목록이 갑자기 뜨지 않게). */
    const val PENDING_MAX_AGE_MS = 12 * 60 * 60 * 1000L

    /** 찍다가 꺼진 것을 이어 받을 때([pending]의 resume)의 한도: 앱이 찍은 파일을 지우는 날수([pruneScans] 7일)와 같아요. */
    const val RESUME_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000L

    /** 찍기를 마지막으로 연 때를 적어 두는 빈 파일(파일 시각만 써요). 결과 파일 이름([RESULT_NAME])과 겹치지 않아요. */
    private const val ROUND_FILE = "live-round"

    /** [roundStart]와 파일 시각을 견줄 때의 여유(파일 시각이 초 단위로 잘리거나 시계가 조금 움직여도 이번 찍기로 치게). */
    private const val ROUND_SLACK_MS = 60 * 1000L

    /**
     * 찍는 화면을 열기 전에 불러요([BoxScanPlugin.scanLive]): 이번 찍기가 시작된 때를 적어요. 이어 받기는 이때 뒤에 적은 목록만
     * 7일까지 꺼내요(그 전에 다른 일에서 남은 목록이 이어 받는 일에 붙지 않게, 2차 점검 SCAN-3 다시 보기).
     * 못 적으면 예전 표시를 지워요: 모르는 것으로 치면 12시간 규칙 그대로예요.
     */
    fun markRound(context: Context, now: Long = System.currentTimeMillis()) {
        val file = try {
            File(scansDir(context), ROUND_FILE)
        } catch (e: Exception) {
            return
        }
        try {
            if ((file.isFile || file.createNewFile()) && file.setLastModified(now)) return
        } catch (e: Exception) {
            // 아래에서 지워요
        }
        try {
            file.delete()
        } catch (e: Exception) {
            // 못 지우면 예전 때로 남아요(그때 뒤의 목록만 이번 찍기로 쳐요)
        }
    }

    /** 찍기를 마지막으로 연 때([markRound]). 모르면(예전 판에서 열었거나 못 적었으면) null. */
    fun roundStart(context: Context): Long? = try {
        File(scansDir(context), ROUND_FILE).takeIf { it.isFile }?.lastModified()?.takeIf { it > 0 }
    } catch (e: Exception) {
        null
    }

    /** 받았다는 표시([ack])로 지울 수 있는 파일 이름: 이 앱이 만든 결과 파일뿐이에요. */
    private val RESULT_NAME = Regex("""result-(live|import)-\d+(-\d+)?\.json""")

    /**
     * 찍는 중인 목록을 임시로 적어 둬요([json]은 결과와 같은 모양). 찍다가 화면을 떠났을 때 안드로이드가 찍는 화면을 닫거나
     * 앱이 꺼져도 목록을 잃지 않으려는 거예요. "draft": true 표시가 붙어요. 적었으면 true. 못 적어도(저장 공간) 찍기는 계속해요.
     * [session] = 그 화면이 시작할 때 받은 차례([draftSession]). 그 뒤에 누가 임시 목록을 가져갔으면 쓰지 않고 false.
     * 파일에 못 적은 목록은 버리지 않고 들고 있어요([unwritten]): 앱이 살아 있는 동안 누가 목록을 가져가면 그것을 건네요.
     */
    @Synchronized
    fun writeDraft(context: Context, json: JSONObject, session: Long = draftSession()): Boolean {
        if (session != handOuts) return false
        val text = try {
            json.put("draft", true).toString()
        } catch (e: Exception) {
            return false
        }
        return try {
            write(File(scansDir(context), DRAFT_FILE), text)
            unwritten = null // 파일이 가장 새 목록이에요
            true
        } catch (e: Exception) {
            unwritten = text // 임시 저장은 안전장치라 실패해도 그대로 가요. 다만 이 목록은 들고 있어요
            false
        }
    }

    /** 임시 목록을 지워요. 차례가 지난 화면([session])은 지우지 못해요(그 뒤에 시작한 화면의 목록일 수 있어요). 그때는 false. */
    @Synchronized
    fun clearDraft(context: Context, session: Long = draftSession()): Boolean {
        if (session != handOuts) return false
        unwritten = null
        try {
            File(scansDir(context), DRAFT_FILE).delete()
        } catch (e: Exception) {
            // 못 지워도 지장은 없어요
        }
        return true
    }

    /** 임시 목록을 가져간([parkDraft]) 횟수. 쓰는 것은 [parkDraft]뿐이고, 읽는 것은 아무 스레드나 기다리지 않고 해요. */
    @Volatile private var handOuts = 0L

    /**
     * 임시 목록의 지금 차례. 찍는 화면은 시작할 때 이 값을 기억해 둬요. 값이 달라졌으면 누가 그 화면의 임시 목록을 가져간 거예요
     * (첫 화면이 결과로 받아 갔거나, 다른 찍는 화면이 새로 시작했어요). 그러면 그 화면은 목록을 더 적지도, 결과를 또 만들지도 않아요.
     */
    fun draftSession(): Long = handOuts

    /**
     * 파일에 적지 못한 가장 새 임시 목록(JSON 글). 지금 차례의 찍는 화면 것이에요(저장 공간이 꽉 찬 폰).
     * 그 뒤에 적는 데 성공하거나 목록을 지우면 비워요. 앱(프로세스)이 살아 있는 동안만 남아요.
     */
    private var unwritten: String? = null

    /**
     * 파일 없이 건넨 목록. 결과 화면이 받았다고 할 때([ack])까지 들고 있어요(파일로 건넨 결과가 그때까지 남아 있는 것과 같아요).
     * [older] = 그 목록보다 앞서 파일에 적혔던 옛 목록의 이름: 앱이 꺼지면 그것이라도 남고, 새 목록을 받았다고 하면 같이 지워요.
     */
    private class Held(val token: String, val text: String, val older: String?)

    private val held = ArrayList<Held>()
    private var heldCount = 0
    private const val HELD_MAX = 4

    /**
     * 임시로 적어 둔 목록을 '아직 못 받은 결과'로 옮겨서 가져가요(이름만 바꿔요. 지우지 않아요).
     * 목록을 누군가에게 건넬 때와 새로 찍기 시작할 때 써요: 건넨 목록은 받았다고 할 때까지 그 이름으로 남고,
     * 새로 찍는 목록과 섞이지 않아요. 부를 때마다 차례([draftSession])가 넘어가요.
     *
     * 파일에 적지 못한 더 새 목록이 있으면([unwritten]) 지금 한 번 더 적어 봐요. 그래도 못 적으면 그 목록을 들고 있다가
     * 건네요([Parked.json]). [keepUnwritten] = false: 들고 있던 것을 버려요([완료]로 끝낸 온전한 결과가 따로 왔을 때).
     */
    @Synchronized
    fun handOut(context: Context, keepUnwritten: Boolean = true): Parked {
        // 차례를 넘겨요. 가져갈 것이 없어도(빈 목록) 넘겨요: 이 임시 목록을 쓰던 화면이 그 뒤에 새로 적어 남기면 안 돼요.
        handOuts++
        var text = unwritten
        unwritten = null
        val file = try {
            val draft = File(scansDir(context), DRAFT_FILE)
            if (text != null) {
                try {
                    write(draft, text) // 그 사이 자리가 났으면 이제 파일이 가장 새 목록이에요
                    text = null
                } catch (e: Exception) {
                    // 여전히 못 적어요. 파일에는 그보다 옛 목록이 있거나 아무것도 없어요.
                }
            }
            if (!draft.isFile) {
                null
            } else {
                val parked = freshResultFile(context, "live")
                if (draft.renameTo(parked)) parked else null
            }
        } catch (e: Exception) {
            null
        }
        if (text == null || !keepUnwritten) return Parked(file, file?.name, null)
        return Parked(file, hold(text, file?.name), text)
    }

    /**
     * 파일로 남기지 못한 목록([text])을 결과 화면이 "받았어요"라고 할 때까지 들고 있어요. 이름표("held-N")를 돌려줘요.
     * [older] = 그보다 옛 목록이 든 '못 받은 결과' 파일 이름(받았다고 하면 같이 지워요). 앱이 꺼지면 들고 있던 것은 사라져요.
     * [완료] 결과를 파일로 못 써서 통째로 받은 경우에도 써요: 그 결과를 실은 답이 사라진 화면으로 가면 그것이 하나뿐인 목록이에요.
     */
    @Synchronized
    fun hold(text: String, older: String?): String {
        val kept = Held("held-${++heldCount}", text, older)
        held.add(kept)
        while (held.size > HELD_MAX) held.removeAt(0) // 받는 쪽이 끝내 안 받아 가는 일이 되풀이돼도 끝없이 쌓이지 않게
        return kept.token
    }

    /** [handOut]과 같아요. 옮겨 둔 파일만 돌려줘요(없으면 null). */
    fun parkDraft(context: Context): File? = handOut(context).file

    /** 파일 없이 들고 있는 목록 가운데 가장 새것. (받았다는 표시에 쓸 이름, 목록) */
    @Synchronized
    private fun heldNewest(): Pair<String, JSONObject>? {
        for (h in held.asReversed()) parse(h.text)?.let { return h.token to it }
        return null
    }

    @Synchronized
    private fun heldText(token: String): String? = held.firstOrNull { it.token == token }?.text

    /** 들고 있던 목록을 받았대요: 내려놓고, 그보다 옛 목록 파일도 지워요. 그런 이름표가 없으면 false. */
    @Synchronized
    private fun dropHeld(context: Context, token: String): Boolean {
        val h = held.firstOrNull { it.token == token } ?: return false
        held.remove(h)
        try {
            h.older?.let { File(scansDir(context), it).delete() }
        } catch (e: Exception) {
            // 못 지우면 다음에 앱을 켤 때 그 옛 목록이 한 번 더 보여요
        }
        return true
    }

    /** 시험용: 들고 있는 목록을 모두 내려놓아요(시험끼리 섞이지 않게). 앱에서는 부르지 않아요. */
    @Synchronized
    internal fun forgetUnwritten() {
        unwritten = null
        held.clear()
    }

    internal fun parse(text: String): JSONObject? = try {
        JSONObject(text)
    } catch (e: Exception) {
        null
    }

    /**
     * 결과 파일을 읽어요. 못 읽으면 null이고 [onUnreadable]을 불러요(있었는데 못 읽었다고 화면이 알려 주게).
     * 깨진 파일(내용이 JSON이 아님)은 다시 내놓지 않게 이름 뒤에 ".bad"를 붙여 옆으로 치워요([pruneScans]가 7일 뒤에 지워요).
     * 읽다가 오류가 난 파일(잠깐의 오류일 수 있어요)은 그대로 둬요: 멀쩡한 목록일 수 있으니 다음에 다시 읽어 봐요.
     */
    fun load(file: File, onUnreadable: () -> Unit = {}): JSONObject? {
        val text = try {
            file.readText()
        } catch (e: Exception) {
            onUnreadable()
            return null
        }
        parse(text)?.let { return it }
        try {
            file.renameTo(File(file.path + ".bad"))
        } catch (ignored: Exception) {
            // 못 옮겨도 다음에 또 건너뛰어요
        }
        onUnreadable()
        return null
    }

    /**
     * 결과 화면에 전해지지 못한 [kind]("live" 또는 "import") 결과 가운데 가장 새것. (받았다는 표시에 쓸 이름, 결과) 또는 null.
     * 꺼내도 지우지 않아요: 화면이 실제로 띄운 뒤 [ack]로 알려 줘야 지워요(그 전에 화면이 사라져도 잃지 않게).
     * 찍는 화면의 임시 목록([DRAFT_FILE])이 남아 있으면 그것도 못 받은 결과예요. [maxAgeMs]보다 오래된 것은 건너뛰어요.
     * 파일에 적지 못해 들고 있는 목록이 있으면 그것부터 줘요. 읽지 못해 건너뛴 파일마다 [onUnreadable]을 불러요.
     * 오래돼서 건너뛴 파일 수는 [onStale]로 알려요(찍던 것을 이어 받을 화면이 "불러오지 못했어요"라고 알리게, 2차 점검 SCAN-3).
     * [since] = 이번 찍기가 시작된 때([roundStart]): 그 뒤에 적은 파일만 [maxAgeMs]까지 꺼내고, 그 전 파일은 12시간([PENDING_MAX_AGE_MS])
     * 규칙 그대로예요. 건너뛴 수([onStale])에도 이번 찍기의 파일만 세요. 0이면 모든 파일이 [maxAgeMs]를 따라요.
     */
    fun pending(
        context: Context,
        kind: String,
        maxAgeMs: Long = PENDING_MAX_AGE_MS,
        now: Long = System.currentTimeMillis(),
        since: Long = 0L,
        onStale: (Int) -> Unit = {},
        onUnreadable: () -> Unit = {},
    ): Pair<String, JSONObject>? {
        if (kind == "live") {
            handOut(context)
            heldNewest()?.let { return it }
        }
        val files = try {
            scansDir(context).listFiles { f -> f.isFile && f.name.startsWith("result-$kind-") && RESULT_NAME.matches(f.name) }
        } catch (e: Exception) {
            null
        } ?: return null
        val ours = { f: File -> f.lastModified() >= since - ROUND_SLACK_MS }
        val (fresh, stale) = files.partition { now - it.lastModified() <= if (ours(it)) maxAgeMs else minOf(maxAgeMs, PENDING_MAX_AGE_MS) }
        onStale(stale.count(ours))
        for (file in fresh.sortedByDescending { it.lastModified() }) {
            val json = load(file, onUnreadable) ?: continue
            return file.name to json
        }
        return null
    }

    /**
     * 결과 화면이 "받아서 띄웠어요"라고 알려 주면 그 결과 파일을 지워요. [token] = 결과와 함께 건넨 이름.
     * 이 앱이 만든 결과 파일 이름만 통해요(다른 파일은 못 지워요). 지웠으면 true.
     * 파일 없이 들고 있던 목록의 이름표면 그 목록을 내려놓아요.
     */
    fun ack(context: Context, token: String): Boolean {
        if (dropHeld(context, token)) return true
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
        // 파일에 적지 못해 들고 있는 목록: 이름표로 찾아요. 없으면(그 사이 앱이 꺼졌다 켜졌어요) 결과가 없는 거예요.
        data?.getStringExtra(EXTRA_RESULT_HELD)?.let { token -> return heldText(token)?.let { it to token } }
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

    /**
     * 보고서의 글씨 읽기 상태(0.0.14): 상태(READY 준비됨 · PREPARING 내려받는 중 · UNAVAILABLE 못 씀), 찍는 화면에서 읽은 횟수,
     * 한 번 평균 걸린 시간(ms), 사진에서 읽은 횟수.
     */
    fun text(state: TextState, reads: Int, avgMs: Long, photoReads: Int, error: String?): JSONObject = JSONObject()
        .put("state", state.name).put("reads", reads).put("avg_ms", avgMs).put("photo_reads", photoReads)
        .put("error", error ?: JSONObject.NULL)

    /** JSON에 담을 수 있는 수로(숫자가 아닌 값·무한대는 0으로). 그런 값 하나 때문에 결과 전체를 못 만들면 안 돼요. */
    private fun number(v: Float): Double = if (v.isNaN() || v.isInfinite()) 0.0 else v.toDouble()

    fun reads(list: List<RawRead>): JSONArray = JSONArray().apply {
        list.forEach { r ->
            put(
                JSONObject()
                    .put("raw", r.raw)
                    .put("format", r.format)
                    .put("bbox", JSONArray().put(number(r.box.l)).put(number(r.box.t)).put(number(r.box.r)).put(number(r.box.b)))
                    .apply { r.tMs?.let { put("t_ms", it) } }
                    // 읽는 방향은 알 때만(예전 결과처럼 없으면 칸이 없어요)
                    .apply { r.axis?.let { a -> put("axis", JSONArray().put(number(a.x0)).put(number(a.y0)).put(number(a.x1)).put(number(a.y1))) } },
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
 * 가져간 임시 목록([ScanJson.handOut]). [file] = '못 받은 결과'로 옮겨 둔 파일(없으면 null), [token] = 받았다고 알릴 때 쓸 이름.
 * 파일에 끝내 적지 못한 더 새 목록이 있으면(저장 공간이 꽉 찬 폰) 건넬 목록은 그것이고, [file]은 그보다 옛 목록이에요.
 */
class Parked internal constructor(val file: File?, val token: String?, private val text: String?) {
    /** 건넬 목록. 없거나 읽지 못하면 null. (파일은 부를 때마다 다시 읽어요. 한 번만 부르세요.) */
    fun json(): JSONObject? = text?.let { ScanJson.parse(it) } ?: file?.let { ScanJson.load(it) }

    /** 찍는 화면이 이 목록을 결과로 돌려줄 때 실을 것. 파일 없이 들고 있는 목록은 이름표만 실어요. 건넬 목록이 없으면 null. */
    fun resultIntent(): Intent? = when {
        text != null -> Intent().putExtra(ScanJson.EXTRA_RESULT_HELD, token)
        file != null && ScanJson.load(file) != null -> Intent().putExtra(ScanJson.EXTRA_RESULT_FILE, file.absolutePath)
        else -> null
    }
}

/**
 * 찍는 화면 하나가 임시 목록을 적어 두는 일. 목록은 화면 스레드에서 바뀌고 파일은 저장 스레드와 화면 스레드(화면을 떠날 때)에서 써요.
 * 목록이 바뀔 때마다 판 번호가 올라가요. 늦게 끝난 옛 판이 새 판을 덮지 않게 하고, 닫은 뒤에는 쓰지 않아요.
 */
class DraftBook(private val context: Context, private val session: Long = ScanJson.draftSession()) {
    private var written = 0L // 파일에 적은 가장 새 판
    private var tried = 0L // 적어 본 가장 새 판(못 적었어도)
    private var closed = false

    /** 가장 최근에 적어 본 것이 실패했는지(저장 공간이 없는 폰). 찍는 화면이 이것을 보고 알려 줘요. 아무 스레드에서나 읽어요. */
    @Volatile
    var failing = false
        private set

    /**
     * [version]판을 적어요. [json]을 만드는 일([build])은 정말 쓸 때만 해요. 목록이 비었으면([build]가 null) 적어 둔 것을 지워요.
     * 이미 같거나 더 새 판을 적었거나 닫았으면 아무것도 안 해요. 누가 이 화면의 임시 목록을 가져갔으면(차례가 지남) 그때부터 닫힌 거예요.
     * 못 적었으면(저장 공간, 메모리) 적은 것으로 치지 않아요: 같은 판을 다음에(화면을 떠나는 순간에) 다시 적어 봐요.
     * 더 새 판을 적어 본 뒤에 온 옛 판은 적지 않아요: 못 적은 목록은 [ScanJson]이 들고 있는데, 옛 판이 그것을 밀어내면 안 돼요.
     * 적어 봤으면(됐든 안 됐든) true: [failing]이 달라졌을 수 있어요.
     */
    @Synchronized
    fun save(version: Long, build: () -> JSONObject?): Boolean {
        if (closed || version <= written || version < tried) return false
        if (ScanJson.draftSession() != session) {
            closed = true
            return false
        }
        try {
            val json = build()
            tried = version
            val done = if (json != null) ScanJson.writeDraft(context, json, session) else ScanJson.clearDraft(context, session)
            when {
                done -> {
                    written = version
                    failing = false
                }
                ScanJson.draftSession() != session -> {
                    closed = true // 적는 사이에 누가 가져갔어요(못 적은 것이 아니에요)
                    return false
                }
                else -> failing = true
            }
        } catch (e: Throwable) {
            // 임시 저장은 안전장치예요. 못 해도(메모리 부족 등) 찍기는 계속하고, 앞서 적어 둔 목록은 그대로 남아요.
            failing = true
        }
        return true
    }

    /** 이 화면은 끝났어요. 줄 서 있던 쓰기가 뒤늦게 파일을 되살리지 않게 막아요. */
    @Synchronized
    fun close() {
        closed = true
    }
}
