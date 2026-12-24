package kr.goodphone.boxscan

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/**
 * 다른 앱이 [공유]로 준 글. 화면(웹)이 [BoxScanPlugin.takeSharedText]로 가져갈 때까지 메모리에만 있어요: 손님 글을 잘못 보낼 수도 있어서
 * 파일 · 기록 · 인텐트에 적지 않아요. 가져가기 전에 또 오면 줄을 바꿔 이어 붙여요(앞의 글을 잃지 않게).
 */
internal object SharedText {
    private var text = ""

    @Synchronized
    fun put(more: String) {
        text = pasteText(if (text.isEmpty()) more else "$text\n$more")
    }

    @Synchronized
    fun take(): String = text.also { text = "" }
}

/** 카톡 등의 [공유]에서 글을 받아요. 화면은 없어요: 글을 맡기고 앱을 앞으로 불러오면, 앱이 [붙여넣기] 창을 그 글로 열어요(ui/inv/share-in.js). */
class TextShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val text = sharedText()
        if (text.isBlank()) {
            toast("받은 글이 없어요. 글을 복사한 다음 [입고]의 [붙여넣기]를 눌러 주세요")
        } else {
            SharedText.put(text)
            openApp()
        }
        finish() // 화면 없는 창(NoDisplay)은 여기서 바로 끝내야 해요
    }

    /** 다른 앱이 보낸 것이라 모양이 틀릴 수도 있어요. 그래도 앱이 꺼지지 않게 해요. */
    private fun sharedText(): String = try {
        if (intent?.action == Intent.ACTION_SEND) intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty() else ""
    } catch (e: RuntimeException) {
        ""
    }

    /** 떠 있던 앱은 보던 화면 그대로 앞으로만 불러와요. 새로 열면(singleTask) 그 위의 찍는 화면이 닫혀 찍던 것이 끊겨요. */
    private fun openApp() {
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
        try {
            val tasks = (getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).appTasks
            val task = tasks.firstOrNull { it.taskInfo?.baseIntent?.component == launch.component }
            if (task != null) {
                val top = task.taskInfo?.topActivity
                task.moveToFront()
                if (top != null && top != launch.component) toast("글을 받았어요. 이 화면을 마치면 붙여넣기 창이 열려요")
                return
            }
        } catch (e: RuntimeException) {
            // 그 사이에 닫힌 앱이면 새로 열어요
        }
        startActivity(launch)
    }

    private fun toast(text: String) = Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show()
}
