package kr.goodphone.boxscan

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.PermissionState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.Executors

/**
 * 붙여 넣는 글은 이만큼까지예요. 잘린 글은 꼭 이 길이라야 화면이 '뒤가 잘렸을 수 있어요'라고 알려요: 줄바꿈 두 글자(\r\n)는 화면의 칸처럼
 * 한 글자로 바꾸고 자르고, 반쪽 글자(그림 글자 한가운데서 잘린 것. 러스트로 못 건너가요)는 빼지 않고 '?'로 바꿔요.
 */
internal const val PASTE_MAX = 40_000
internal fun pasteText(s: String): String = String(s.replace("\r\n", "\n").take(PASTE_MAX).toByteArray())

@InvokeArg
class ShareArgs {
    var text: String = ""
    var paths: Array<String> = arrayOf()

    /** 보낼 곳 고르는 창의 제목. 비우면 "결과 보내기". */
    var title: String = ""

    /** true면 글([text])을 복사도 해 둬요(카톡은 사진을 보낼 때 글을 빼기도 해서, 붙여 넣을 수 있게). */
    var copy: Boolean = false
}

@InvokeArg
class ThumbArgs {
    var path: String = ""

    /** 긴 변이 이 픽셀쯤(1~2배) 되게 줄여요. 이름은 러스트·화면과 똑같이 한 낱말이에요(이름을 바꾸는 규칙에 기대지 않게). */
    var side: Int = 360
}

@InvokeArg
class AckArgs {
    /** 결과와 함께 받은 이름(`ack`). */
    var token: String = ""
}

/** 이름 붙이기·고치기. 모델이 빈칸이면 그 열쇠를 지워요. 칸 이름은 러스트 `ModelRequest`와 같아요. */
@InvokeArg
class ModelArgs {
    var key: String = ""
    var model: String = ""
    var colour: String = ""
    var capacity: String = ""
}

/** 이름표 글 넣기. [replace] = 이미 다른 이름이 있는 열쇠도 넣은 이름으로 바꿔요([넣은 이름으로 바꾸기]). */
@InvokeArg
class ImportArgs {
    var text: String = ""
    var replace: Boolean = false
}

/** 찍기 열기. [test] = 0단계 시험 화면([찍기 시작])에서 열었어요(시험 줄·[화면 저장]을 보여요). 칸 이름은 러스트 `LiveRequest`와 같아요. */
@InvokeArg
class LiveArgs {
    var test: Boolean = false
}

/**
 * 못 받은 결과 묻기. [resume] = 찍다가 앱이 꺼진 일(재고조사·처리·입고 찍기)을 이어 받아요: 찍던 목록은 12시간이 넘었어도
 * 앱이 찍은 파일을 지우는 7일까지 꺼내요(2차 점검 SCAN-3). 칸 이름은 러스트 `PendingRequest`와 같아요.
 */
@InvokeArg
class PendingArgs {
    var resume: Boolean = false
}

/** 최근 앱 목록 화면 가리기 켜기/끄기. 칸 이름은 러스트 `HideRecentsRequest`와 같아요. */
@InvokeArg
class HideRecentsArgs {
    var on: Boolean = false
}

/**
 * 입고 사진 사본 폴더: 앱 클라이언트(러스트)가 [등록] 때 라벨 사진을 `<앱 데이터 폴더>/inv/photos/<sha>.jpg`로 옮겨 둬요
 * (src-tauri lib.rs의 `app_data_dir().join("inv")`, 안드로이드에서 앱 데이터 폴더 = dataDir).
 */
internal fun storePhotosDir(context: Context): File = File(context.dataDir, "inv/photos")

/** 이름표가 고치기를 거절한 까닭(화면에 그대로 보여요). */
private class BookRefused(reason: String) : Exception(reason)

@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.CAMERA], alias = "camera")])
class BoxScanPlugin(private val activity: Activity) : Plugin(activity) {

    private fun cameraGranted() = getPermissionState("camera") == PermissionState.GRANTED

    /** 최근 앱 목록에서 화면을 가릴지 켜거나 꺼요(관리자 [설정] ⑩, 앱을 열 때와 돌아올 때 러스트가 불러요). 답은 `{on}`. */
    @Command
    fun setHideRecents(invoke: Invoke) {
        val on = try {
            invoke.parseArgs(HideRecentsArgs::class.java).on
        } catch (e: Exception) {
            invoke.reject("화면 가리기 값을 읽지 못했어요")
            return
        }
        HideRecents.remember(activity, on) // 찍기·사진 화면도 만들 때 이 값으로 가려요(폰에도 적어 둬요)
        activity.runOnUiThread {
            try {
                HideRecents.apply(activity, on)
                invoke.resolve(JSObject().put("on", on))
            } catch (e: Exception) {
                invoke.reject("화면 가리기를 바꾸지 못했어요")
            }
        }
    }

    @Command
    fun scanPhoto(invoke: Invoke) {
        if (cameraGranted()) openPhoto(invoke) else requestPermissionForAlias("camera", invoke, "photoPermission")
    }

    @Command
    fun scanLive(invoke: Invoke) {
        ScanJson.markRound(activity) // 이번 찍기가 시작된 때(이어 받기가 이 뒤에 적은 목록만 7일까지 꺼내요)
        if (cameraGranted()) openLive(invoke) else requestPermissionForAlias("camera", invoke, "livePermission")
    }

    @PermissionCallback
    fun photoPermission(invoke: Invoke) {
        if (cameraGranted()) openPhoto(invoke) else invoke.reject(ScanJson.CAMERA_DENIED)
    }

    @PermissionCallback
    fun livePermission(invoke: Invoke) {
        if (cameraGranted()) openLive(invoke) else invoke.reject(ScanJson.CAMERA_DENIED)
    }

    private fun openPhoto(invoke: Invoke) =
        startActivityForResult(invoke, Intent(activity, PhotoScanActivity::class.java), "photoDone")

    /** 찍는 화면을 여는 요청. 시험 표시는 `{test: true}`일 때만 달아요(인자가 없거나 못 읽으면 일하는 찍기예요, 2차 점검 SCAN-1). */
    internal fun liveIntent(invoke: Invoke): Intent {
        val test = try {
            invoke.parseArgs(LiveArgs::class.java).test
        } catch (e: Exception) {
            false
        }
        return Intent(activity, LiveScanActivity::class.java).putExtra(LiveScanActivity.EXTRA_TEST, test)
    }

    private fun openLive(invoke: Invoke) =
        startActivityForResult(invoke, liveIntent(invoke), "liveDone")

    @ActivityCallback
    fun photoDone(invoke: Invoke, result: ActivityResult) =
        finish(invoke, result) { ScanJson.emptyPhoto(activity) }

    @ActivityCallback
    fun liveDone(invoke: Invoke, result: ActivityResult) =
        finish(invoke, result, draft = true) { ScanJson.emptyLive(activity) }

    /**
     * 결과가 있으면 그대로, 오류면 거절, 취소(결과 없음)면 빈 결과를 돌려줘요.
     * [draft] = 찍는 화면: 결과 없이 닫혔으면(찍다가 홈으로 나갔다가 앱 아이콘으로 돌아오면 안드로이드가 찍는 화면을 닫아요)
     * 그 화면이 임시로 적어 둔 목록을 돌려줘요. 찍던 목록을 잃지 않게요.
     *
     * 파일로 온 결과는 여기서 지우지 않아요. 결과에 `ack`(파일 이름)를 붙여 주고, 결과 화면이 실제로 띄운 뒤
     * [ackResult]로 알려 줘야 지워요. 이 답이 사라진 화면으로 가는 일이 있어요(받는 화면이 그 사이 새로 만들어지면
     * 예전 화면이 맡긴 답이 불려요). 그때도 파일이 남아 있으니 새 화면이 켜지며 [pendingResult]로 다시 받아요.
     */
    private fun finish(invoke: Invoke, result: ActivityResult, draft: Boolean = false, empty: () -> org.json.JSONObject) {
        val error = result.data?.getStringExtra(ScanJson.EXTRA_ERROR)
        if (error != null) {
            invoke.reject(error)
            return
        }
        val reply = try {
            val got = ScanJson.readResult(result.data)
            if (got != null) {
                // 찍는 화면의 결과가 파일 없이 통째로 왔으면(저장 공간이 없어 파일을 못 썼어요) 이 답이 그 결과의 하나뿐인 사본이에요.
                // 답이 사라진 화면으로 가면 통째로 잃으니, 결과 화면이 띄웠다고 알려 줄 때까지 앱이 들고 있어요([ScanJson.hold]).
                // 그 화면이 지우지 않고 남겨 둔 임시 목록 파일은 '못 받은 결과'로 옮겨 두고(앱이 꺼지면 이것이라도 남게) 받았다고 하면 같이 지워요.
                // 찍는 동안 파일에 못 적어 들고 있던 임시 목록은 버려요: 이 결과가 온전한 목록이에요.
                val name = got.second
                    ?: if (draft) ScanJson.hold(got.first, ScanJson.handOut(activity, keepUnwritten = false).file?.name) else null
                JSObject(got.first).apply { name?.let { put("ack", it) } }
            } else {
                // 임시 목록은 '못 받은 결과'로 이름을 바꿔서 건네요(받았다고 할 때까지 남고, 다음에 찍는 목록과 섞이지 않아요).
                // 저장 공간이 없어 파일에 못 적은 목록은 앱이 들고 있다가 건네요(그것도 받았다고 할 때까지 들고 있어요).
                val out = if (draft) ScanJson.handOut(activity) else null
                val json = out?.json()
                when {
                    out != null && json != null -> JSObject(json.apply { out.token?.let { put("ack", it) } }.toString())
                    // 적어 둔 목록이 있었는데 읽지 못했어요. 그냥 빈 결과로 보이면 안 되니 알려요.
                    out?.file != null -> JSObject(empty().put("unreadable", 1).toString())
                    else -> JSObject(empty().toString())
                }
            }
        } catch (e: Exception) {
            invoke.reject("결과를 읽지 못했어요. 한 번 더 해 주세요: ${e.message}")
            return
        }
        invoke.resolve(reply)
    }

    @Command
    fun share(invoke: Invoke) {
        val args = invoke.parseArgs(ShareArgs::class.java)
        try {
            val authority = "${activity.packageName}.boxscan.fileprovider"
            // 없는 파일(저장에 실패한 사진 등)은 빼고 보내요. 하나가 빠졌다고 전체가 안 보내지면 안 돼요.
            val files = args.paths.filter { it.isNotBlank() }.map { File(it) }.filter { it.isFile }.distinctBy { it.absolutePath }
            val uris = ArrayList(files.map { FileProvider.getUriForFile(activity, authority, it) })
            // 사진만 보내면 사진으로 알려 줘요(카톡이 사진 묶음으로 받아요). 보고서(json)가 섞이면 아무 파일로.
            val images = files.isNotEmpty() && files.all { it.extension.lowercase() in setOf("jpg", "jpeg", "png", "webp") }
            val send = when (uris.size) {
                0 -> Intent(Intent.ACTION_SEND).apply { type = "text/plain" }
                1 -> Intent(Intent.ACTION_SEND).apply {
                    type = if (images) "image/*" else "*/*"
                    putExtra(Intent.EXTRA_STREAM, uris[0])
                }
                else -> Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                    type = if (images) "image/*" else "*/*"
                    putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                }
            }
            send.putExtra(Intent.EXTRA_TEXT, args.text)
            if (uris.isNotEmpty()) {
                // 받는 앱이 파일을 읽을 수 있게 주소를 같이 실어요(읽기 권한이 주소마다 붙어요)
                send.clipData = ClipData.newRawUri("", uris[0]).apply { for (i in 1 until uris.size) addItem(ClipData.Item(uris[i])) }
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(send, args.title.ifBlank { "결과 보내기" })
            // 보낼 곳 목록에 이 앱의 '사진에서 번호 읽기' · '붙여넣기로 입고'가 뜨지 않게 해요(자기 자신에게 보내지 않게).
            chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(activity, PhotoImportActivity::class.java), ComponentName(activity, TextShareActivity::class.java)))
            activity.runOnUiThread {
                try {
                    if (args.copy && args.text.isNotBlank()) {
                        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        clipboard?.setPrimaryClip(ClipData.newPlainText("폰클 번호", args.text))
                    }
                } catch (e: Exception) {
                    // 복사를 못 해도 보내기는 해요
                }
                try {
                    activity.startActivity(chooser)
                    invoke.resolve(JSObject().put("files", uris.size))
                } catch (e: Exception) {
                    invoke.reject("보내지 못했어요: ${e.message}")
                }
            }
        } catch (e: Exception) {
            invoke.reject("보내지 못했어요: ${e.message}")
        }
    }

    /**
     * [붙여넣기]를 누른 그때 한 번, 복사해 둔 글을 건네요(안드로이드가 읽을 때마다 사람에게 알려요). 글이 없거나 못 읽으면 빈 글이에요.
     * 복사한 것이 파일 · 사진 주소면 그 속은 열지 않아요.
     */
    @Command
    fun readClipboard(invoke: Invoke) {
        activity.runOnUiThread {
            val text = try {
                val clip = (activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)?.primaryClip
                if (clip == null) "" else (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).text }.joinToString("\n")
            } catch (e: Exception) {
                ""
            }
            invoke.resolve(JSObject().put("text", pasteText(text)))
        }
    }

    /** 다른 앱이 [공유]로 준 글([TextShareActivity]). 한 번 건네면 지워요. 없으면 빈 글이에요. */
    @Command
    fun takeSharedText(invoke: Invoke) = invoke.resolve(JSObject().put("text", SharedText.take()))

    private val thumbWorker = Executors.newSingleThreadExecutor()

    /**
     * 결과 화면에 보여 줄 작은 그림(JPEG, data URL). 앱이 만든 사진 폴더(scans) 안의 파일과, [등록]이 만든 입고 사진 사본 폴더
     * ([storePhotosDir], [고치기 → 초안으로] 되돌린 초안의 사진. 2차 점검 SCAN-2) 안의 파일만 열어요.
     * 큰 사진을 웹 화면에 그대로 올리면 무거워서, 줄여서 건네요.
     */
    @Command
    fun thumb(invoke: Invoke) {
        val args = invoke.parseArgs(ThumbArgs::class.java)
        try {
            thumbWorker.execute {
                try {
                    val dirs = listOf(ScanJson.scansDir(activity).canonicalFile, storePhotosDir(activity).canonicalFile)
                    val file = File(args.path).canonicalFile
                    if (dirs.none { it == file.parentFile } || !file.isFile) {
                        invoke.reject("사진을 찾지 못했어요")
                        return@execute
                    }
                    val bmp = PhotoDecoder.preview(file, args.side.coerceIn(64, 1600))
                    if (bmp == null) {
                        invoke.reject("사진을 열지 못했어요")
                        return@execute
                    }
                    val out = ByteArrayOutputStream()
                    bmp.compress(Bitmap.CompressFormat.JPEG, 78, out)
                    val w = bmp.width
                    val h = bmp.height
                    bmp.recycle()
                    invoke.resolve(
                        JSObject().put("data", "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
                            .put("width", w).put("height", h),
                    )
                } catch (e: Throwable) {
                    invoke.reject("사진을 열지 못했어요")
                }
            }
        } catch (e: Exception) {
            invoke.reject("사진을 열지 못했어요")
        }
    }

    /**
     * 앱이 켜질 때 물어요: 결과 화면에 전해지지 못한 결과가 있으면 돌려줘요(`live` = 찍기, `import` = 사진에서 읽기. 없으면 null).
     * 결과를 받을 첫 화면이 그 사이에 새로 만들어졌거나(폰을 펼침), 시스템이 앱을 껐다 켠 경우에 찍은 목록을 되살려요.
     * 여기서도 지우지 않아요: 화면이 띄운 뒤 [ackResult]로 알려 줘야 지워요.
     * [PendingArgs.resume]이면 이번에 꺼진 찍기(마지막으로 찍기를 연 뒤, [ScanJson.markRound])의 목록을 7일까지 꺼내요(그 전 목록과
     * 그냥 켤 때는 12시간. 언제 열었는지 모르면 12시간). `stale` = 오래돼서 건너뛴 찍기 결과 수(이어 받기는 이번 찍기의 것만),
     * `live_unreadable` = 읽지 못한 찍기 결과 수(`unreadable`은 사진에서 읽기 결과까지 센 전체 수).
     */
    @Command
    fun pendingResult(invoke: Invoke) {
        val reply = JSObject()
        var unreadable = 0 // 있었는데 읽지 못한 결과의 수(화면이 알려 줘요)
        var liveUnreadable = 0 // 그 가운데 찍기 결과의 수(이어 받을 화면이 알려 줘요)
        var stale = 0 // 오래돼서 건너뛴 찍기 결과의 수(이어 받을 화면이 알려 줘요)
        val resume = try { invoke.parseArgs(PendingArgs::class.java).resume } catch (e: Exception) { false }
        for (kind in listOf("live", "import")) {
            val live = kind == "live"
            val round = if (live && resume) ScanJson.roundStart(activity) else null
            val maxAgeMs = if (round != null) ScanJson.RESUME_MAX_AGE_MS else ScanJson.PENDING_MAX_AGE_MS
            val found = try {
                ScanJson.pending(activity, kind, maxAgeMs, since = round ?: 0L, onStale = { if (live) stale = it }) {
                    unreadable++
                    if (live) liveUnreadable++
                }
            } catch (e: Exception) {
                null
            }
            try {
                reply.put(kind, if (found != null) JSObject(found.second.put("ack", found.first).toString()) else org.json.JSONObject.NULL)
            } catch (e: Exception) {
                reply.put(kind, org.json.JSONObject.NULL)
            }
        }
        reply.put("unreadable", unreadable)
        reply.put("live_unreadable", liveUnreadable)
        reply.put("stale", stale)
        invoke.resolve(reply)
    }

    /** 결과 화면이 결과를 받아서 띄웠다고 알려 줘요. 그제야 그 결과 파일을 지워요. */
    @Command
    fun ackResult(invoke: Invoke) {
        val removed = try {
            ScanJson.ack(activity, invoke.parseArgs(AckArgs::class.java).token)
        } catch (e: Exception) {
            false
        }
        invoke.resolve(JSObject().put("removed", removed))
    }

    /** 모델 이름표 일은 한 줄로 차례대로 해요(파일을 두 곳에서 한꺼번에 쓰지 않게). 명령마다 파일을 새로 읽어요. */
    private val bookWorker = Executors.newSingleThreadExecutor()

    private fun bookReply(book: ModelBook, outcome: ImportOutcome? = null): JSObject {
        val entries = org.json.JSONArray()
        for ((key, n) in book.entries) {
            entries.put(JSObject().put("key", key).put("model", n.model).put("colour", n.colour).put("capacity", n.capacity))
        }
        return JSObject().put("entries", entries).put("bad", book.bad).put("locked", book.locked).put("text", book.exportText())
            .put("added", outcome?.added ?: 0).put("changed", outcome?.changed ?: 0).put("same", outcome?.same ?: 0)
            .put("skipped", outcome?.skipped ?: 0).put("conflicts", outcome?.conflicts ?: 0)
            .put("learned", learnedCount())
    }

    /** 라벨에서 배운 이름표 파일(0.0.14). 사장님이 붙인 이름표(models.txt)와 따로예요. */
    private fun learnedFile() = File(activity.filesDir, ModelBook.LEARNED_FILE)

    /** 라벨에서 배운 이름 수(첫 화면 "라벨에서 배운 이름 n개 [지우기]"). 못 읽으면 0. */
    private fun learnedCount(): Int = try {
        ModelBook.load(learnedFile(), repair = false).entries.size
    } catch (e: Throwable) {
        0
    }

    /** 이름표를 읽어(못 읽는 줄은 옆에 두고 고쳐요) [work]를 하고 답해요. 거절이면 그 까닭 글로 답해요. */
    private fun onBook(invoke: Invoke, work: (ModelBook) -> JSObject) {
        try {
            bookWorker.execute {
                try {
                    invoke.resolve(work(ModelBook.load(File(activity.filesDir, "models.txt"), repair = true)))
                } catch (e: BookRefused) {
                    invoke.reject(e.message)
                } catch (e: Throwable) {
                    invoke.reject("이름표를 읽지 못했어요: ${e.message}")
                }
            }
        } catch (e: Exception) {
            invoke.reject("이름표를 읽지 못했어요: ${e.message}")
        }
    }

    /** 모델 이름표 전체(결과 화면·첫 화면). */
    @Command
    fun models(invoke: Invoke) = onBook(invoke) { bookReply(it) }

    /** 열쇠 하나에 이름을 붙이거나 고쳐요. 모델이 빈칸이면 그 열쇠를 지워요. 답은 바뀐 이름표 전체. */
    @Command
    fun setModel(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(ModelArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("이름을 읽지 못했어요: ${e.message}")
            return
        }
        onBook(invoke) { book ->
            val refused = if (args.model.isBlank()) book.remove(args.key) else book.put(args.key, ModelName(args.model, args.colour, args.capacity))
            if (refused != null) throw BookRefused(refused)
            bookReply(book)
        }
    }

    /** 이름표 글(다른 매장 폰에서 보낸 것)을 넣어요. 답은 이름표 전체와 센 수. */
    @Command
    fun importModels(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(ImportArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("이름표 글을 읽지 못했어요: ${e.message}")
            return
        }
        onBook(invoke) { book ->
            val outcome = book.importText(args.text, args.replace)
            outcome.error?.let { throw BookRefused(it) }
            bookReply(book, outcome)
        }
    }

    /** [지우기](0.0.14): 라벨에서 배운 이름을 모두 지워요. 사장님이 붙인 이름표는 그대로예요. 답은 이름표 전체(배운 이름 0개). */
    @Command
    fun forgetLearned(invoke: Invoke) = onBook(invoke) { book ->
        val file = learnedFile()
        if (file.exists() && !file.delete()) throw BookRefused("배운 이름을 지우지 못했어요. 앱을 완전히 껐다가 다시 켜 주세요")
        File(file.path + ".bad").delete() // 못 읽는 줄이 있어 옆에 둔 원본도 같이
        bookReply(book)
    }

    /** 사진 파일에서 읽기: 사진첩에서 고른 사진을 카메라 없이 바로 읽어요(카메라 권한이 필요 없어요). */
    @Command
    fun importPhotos(invoke: Invoke) =
        startActivityForResult(invoke, Intent(activity, PhotoImportActivity::class.java), "importDone")

    @ActivityCallback
    fun importDone(invoke: Invoke, result: ActivityResult) =
        finish(invoke, result) { ScanJson.emptyImport(activity) }
}
