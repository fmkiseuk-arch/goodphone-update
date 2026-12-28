package kr.goodphone.boxscan

import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback

/**
 * 앱의 첫 화면(MainActivity)에서 폰 뒤로 가기: 페이지에 돌아갈 곳이 있으면 페이지가 돌아가고, 없으면 앱을 끝내지 않고 뒤로 물러나요.
 *
 * 끝내지 않는 까닭(가상 폰 시험 가3 · 나7): 안드로이드는 앱이 받지 않은 뒤로 가기에 화면을 끝내요(11까지는 늘, 12부터도 홈 화면에서 켠
 * 것이 아니면). 화면이 끝나면 타우리가 프로세스를 닫는데 1초쯤 걸려서, 그사이에 다시 켠 앱이 닫히는 프로세스에서 떠서 같이 꺼졌어요.
 *
 * 페이지에 묻는 까닭(나6): 타우리의 뒤로 가기는 웹뷰가 '뒤로 갈 수 있음'이라고 할 때만 켜져요. 앱이 죽었다 켜진 뒤 아직 아무것도 누르지
 * 않았으면, 화면에 기록이 한 칸 있어도 웹뷰는 '없음'이라고 해요(누르지 않고 생긴 기록은 건너뛰어요).
 *
 * 안드로이드 없이 시험할 수 있게 하는 일을 받아서 써요: [ask]는 페이지에 묻고 답을 돌려줘요, [later]는 그만큼 뒤에 불러요, [leave]는 물러나요.
 */
class BackPress(
    private val ask: (answer: (String?) -> Unit) -> Unit,
    private val later: (ms: Long, run: () -> Unit) -> Unit,
    private val leave: () -> Unit,
) {
    /** 답을 기다리는 뒤로 가기. 답과 시간 초과 가운데 먼저 온 것이 비워서, 나중에 온 것은 아무 일도 하지 않아요. */
    private var waiting: Any? = null

    fun press() {
        if (waiting != null) return // 답을 기다리는 동안 또 누른 것은 같은 뒤로 가기예요
        val mine = Any()
        waiting = mine
        fun end(stay: Boolean) {
            if (waiting !== mine) return
            waiting = null
            if (!stay) leave()
        }
        later(WAIT_MS) { end(false) }
        ask { end(it == "1") }
    }

    companion object {
        /** 이만큼 답이 없으면 페이지가 멈춘 것이라 그냥 물러나요. */
        const val WAIT_MS = 1000L

        /** 첫 화면 위에 기록 한 칸이 있으면(ui/inv/dom.js의 show · sheetStep) 페이지가 걷으며 1, 없으면 0. 첫 화면으로 가는 일은 페이지(popstate)가 해요. */
        const val ASK = "(function(){try{if(history.state){history.back();return 1}}catch(e){}return 0})()"

        /**
         * [activity]의 뒤로 가기를 맡아요. **super.onCreate보다 먼저** 불러요: 나중에 넣은 것부터 불리니까, 먼저 넣어야 타우리의 것이
         * 꺼져 있을 때만 불려요. [page]는 지금의 웹 화면이에요(아직 없으면 null: 물을 곳이 없으니 바로 물러나요).
         */
        fun on(activity: ComponentActivity, page: () -> WebView?) {
            val main = Handler(Looper.getMainLooper())
            val back = BackPress(
                ask = { answer -> page()?.evaluateJavascript(ASK) { answer(it) } ?: answer(null) },
                later = { ms, run -> main.postDelayed(run, ms) },
                leave = { activity.moveTaskToBack(true) },
            )
            activity.onBackPressedDispatcher.addCallback(activity, object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() = back.press()
            })
        }
    }
}
