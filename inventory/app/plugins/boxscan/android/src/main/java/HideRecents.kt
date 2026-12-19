package kr.goodphone.boxscan

import android.app.Activity
import android.os.Build
import android.view.Window
import android.view.WindowManager.LayoutParams.FLAG_SECURE

/**
 * 최근 앱 목록에서 재고 앱 화면 가리기(관리자 [설정] ⑩, 사장님 요청 2026-12-19, 처음엔 꺼짐).
 * 안드로이드 13(API 33)부터는 최근 앱 목록의 그림만 끄고 화면 캡처는 그대로 둬요. 그 아래 폰은 그 방법이 없어서
 * FLAG_SECURE로 가려요(그 폰은 화면 캡처도 같이 막혀요).
 */
object HideRecents {
    enum class Way { RECENTS, SECURE }

    /** 이 안드로이드 판(API)에서 쓰는 방법. */
    fun way(sdk: Int): Way = if (sdk >= Build.VERSION_CODES.TIRAMISU) Way.RECENTS else Way.SECURE

    /** 화면(창)의 FLAG_SECURE를 켜거나 꺼요. */
    fun secure(window: Window, on: Boolean) {
        if (on) window.addFlags(FLAG_SECURE) else window.clearFlags(FLAG_SECURE)
    }

    /** 이 화면(activity)에 켜거나 꺼요. 화면 줄(UI 스레드)에서 불러요. */
    fun apply(activity: Activity, on: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            activity.setRecentsScreenshotEnabled(!on)
        } else {
            secure(activity.window, on)
        }
    }
}
