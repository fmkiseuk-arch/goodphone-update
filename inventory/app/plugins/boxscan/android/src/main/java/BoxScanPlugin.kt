package kr.goodphone.boxscan

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Intent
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
import java.io.File

@InvokeArg
class ShareArgs {
    var text: String = ""
    var paths: Array<String> = arrayOf()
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
        finish(invoke, result) { ScanJson.emptyLive(activity).toString() }

    /** 결과가 있으면 그대로, 오류면 거절, 취소(결과 없음)면 빈 결과를 돌려줘요. */
    private fun finish(invoke: Invoke, result: ActivityResult, empty: () -> String) {
        val error = result.data?.getStringExtra(ScanJson.EXTRA_ERROR)
        if (error != null) {
            invoke.reject(error)
            return
        }
        val json = result.data?.getStringExtra(ScanJson.EXTRA_RESULT) ?: empty()
        invoke.resolve(JSObject(json))
    }

    @Command
    fun share(invoke: Invoke) {
        val args = invoke.parseArgs(ShareArgs::class.java)
        try {
            val authority = "${activity.packageName}.boxscan.fileprovider"
            val uris = ArrayList(args.paths.map { FileProvider.getUriForFile(activity, authority, File(it)) })
            val send = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                type = "*/*"
                putExtra(Intent.EXTRA_TEXT, args.text)
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(send, "결과 보내기")
            // 보낼 곳 목록에 이 앱의 '사진에서 번호 읽기'가 뜨지 않게 해요(보고서를 자기 자신에게 보내지 않게).
            chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(activity, PhotoImportActivity::class.java)))
            activity.startActivity(chooser)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("결과를 보내지 못했어요: ${e.message}")
        }
    }

    /** 사진 파일에서 읽기: 사진첩에서 고른 사진을 카메라 없이 바로 읽어요(카메라 권한이 필요 없어요). */
    @Command
    fun importPhotos(invoke: Invoke) =
        startActivityForResult(invoke, Intent(activity, PhotoImportActivity::class.java), "importDone")

    @ActivityCallback
    fun importDone(invoke: Invoke, result: ActivityResult) =
        finish(invoke, result) { ScanJson.emptyImport(activity).toString() }
}
