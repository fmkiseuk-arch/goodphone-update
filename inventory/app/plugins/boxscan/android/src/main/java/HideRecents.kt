package kr.goodphone.boxscan

import android.app.Activity
import android.content.Context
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

    /**
     * 첫 화면이 마지막으로 받은 설정 값([BoxScanPlugin.setHideRecents]). 플러그인이 여는 화면(찍기·한 장 찍기·사진에서 읽기)도
     * 만들 때 이 값으로 가려요(2차 점검 SCAN-4: 가리기는 화면마다 따로라서 첫 화면에만 걸면 찍기 화면이 최근 앱 목록에 보여요).
     */
    @Volatile var wanted = false

    /** 폰에 적어 두는 자리(작은 설정 파일). 앱이 꺼진 채 사진에서 읽기만 바로 열려도(카톡 [공유]) 지난 값으로 가리게요. */
    private const val PREFS = "boxscan"
    private const val KEY = "hide_recents"

    /** 첫 화면이 받은 값을 메모리와 폰에 같이 적어요([BoxScanPlugin.setHideRecents]). 끈 값도 적어요. */
    fun remember(context: Context, on: Boolean) {
        wanted = on
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY, on).apply()
        } catch (e: Exception) {
            // 못 적으면 이번에 앱이 켜져 있는 동안만 메모리 값으로 가려요
        }
    }

    /**
     * 플러그인이 여는 화면(찍기·한 장 찍기·사진에서 읽기)이 만들 때 쓸 값: 이번에 받은 값, 아직 못 받았으면 폰에 적어 둔 지난 값
     * (2차 점검 SCAN-4 다시 보기: 앱이 꺼진 채 카톡 [공유]로 사진에서 읽기만 열리면 첫 화면이 아직 값을 못 받았어요).
     */
    fun wantedFor(context: Context): Boolean = wanted || try {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY, false)
    } catch (e: Exception) {
        false
    }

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
