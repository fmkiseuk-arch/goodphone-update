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

@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.CAMERA], alias = "camera")])
class BoxScanPlugin(private val activity: Activity) : Plugin(activity) {

    private fun cameraGranted() = getPermissionState("camera") == PermissionState.GRANTED

    @Command
    fun scanPhoto(invoke: Invoke) {
        if (cameraGranted()) openPhoto(invoke) else requestPermissionForAlias("camera", invoke, "photoPermission")
    }

    @Command
    fun scanLive(invoke: Invoke) {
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

    private fun openLive(invoke: Invoke) =
        startActivityForResult(invoke, Intent(activity, LiveScanActivity::class.java), "liveDone")

    @ActivityCallback
    fun photoDone(invoke: Invoke, result: ActivityResult) =
        finish(invoke, result) { ScanJson.emptyPhoto(activity).toString() }

    @ActivityCallback
    fun liveDone(invoke: Invoke, result: ActivityResult) =
        finish(invoke, result, draft = true) { ScanJson.emptyLive(activity).toString() }

    /**
     * 결과가 있으면 그대로, 오류면 거절, 취소(결과 없음)면 빈 결과를 돌려줘요.
     * [draft] = 찍는 화면: 결과 없이 닫혔으면(찍다가 홈으로 나갔다가 앱 아이콘으로 돌아오면 안드로이드가 찍는 화면을 닫아요)
     * 화면이 가려질 때 적어 둔 목록을 돌려줘요. 찍던 목록을 잃지 않게요.
     */
    private fun finish(invoke: Invoke, result: ActivityResult, draft: Boolean = false, empty: () -> String) {
        val error = result.data?.getStringExtra(ScanJson.EXTRA_ERROR)
        if (error != null) {
            invoke.reject(error)
            return
        }
        val json = try {
            ScanJson.readResult(result.data) ?: (if (draft) ScanJson.takeDraft(activity) else null) ?: empty()
        } catch (e: Exception) {
            invoke.reject("결과를 읽지 못했어요. 한 번 더 해 주세요: ${e.message}")
            return
        }
        invoke.resolve(JSObject(json))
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
            // 보낼 곳 목록에 이 앱의 '사진에서 번호 읽기'가 뜨지 않게 해요(자기 자신에게 보내지 않게).
            chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(activity, PhotoImportActivity::class.java)))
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

    private val thumbWorker = Executors.newSingleThreadExecutor()

    /**
     * 결과 화면에 보여 줄 작은 그림(JPEG, data URL). 앱이 만든 사진 폴더(scans) 안의 파일만 열어요.
     * 큰 사진을 웹 화면에 그대로 올리면 무거워서, 줄여서 건네요.
     */
    @Command
    fun thumb(invoke: Invoke) {
        val args = invoke.parseArgs(ThumbArgs::class.java)
        try {
            thumbWorker.execute {
                try {
                    val dir = ScanJson.scansDir(activity).canonicalFile
                    val file = File(args.path).canonicalFile
                    if (file.parentFile != dir || !file.isFile) {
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
     * 앱이 켜질 때 물어요: 첫 화면에 전해지지 못한 찍기 결과가 있으면 돌려줘요(없으면 result = null).
     * 결과를 받을 첫 화면이 그 사이에 새로 만들어졌거나(폰을 펼침), 시스템이 앱을 껐다 켠 경우에 찍은 목록을 되살려요.
     */
    @Command
    fun pendingResult(invoke: Invoke) {
        val text = try {
            ScanJson.takePending(activity)
        } catch (e: Exception) {
            null
        }
        val reply = JSObject()
        try {
            reply.put("result", if (text != null) JSObject(text) else org.json.JSONObject.NULL)
        } catch (e: Exception) {
            reply.put("result", org.json.JSONObject.NULL) // 파일이 깨졌으면 없는 것으로 봐요
        }
        invoke.resolve(reply)
    }

    /** 사진 파일에서 읽기: 사진첩에서 고른 사진을 카메라 없이 바로 읽어요(카메라 권한이 필요 없어요). */
    @Command
    fun importPhotos(invoke: Invoke) =
        startActivityForResult(invoke, Intent(activity, PhotoImportActivity::class.java), "importDone")

    @ActivityCallback
    fun importDone(invoke: Invoke, result: ActivityResult) =
        finish(invoke, result) { ScanJson.emptyImport(activity).toString() }
}
