package kr.goodphone.inventory

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import kr.goodphone.boxscan.BackPress
import kr.goodphone.boxscan.NoAutofillFrame
import kr.goodphone.boxscan.padForWebPage

class MainActivity : TauriActivity() {
  private var page: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    // 뒤로 가기: 페이지가 돌아갈 곳이 없으면 앱을 끝내지 않고 뒤로 물러나요. super.onCreate보다 먼저 넣어야 타우리의 것 다음 차례예요.
    BackPress.on(this) { page }
    // 페이지는 늘 밝은 색이에요. 그냥 두면 폰이 어두운 모드일 때 시계와 배터리를 흰색으로 그려서 안 보여요.
    // 뒤의 색은 아래 막대의 단추를 늘 흰색으로 그리는 안드로이드 7에서만 그 막대에 깔려요.
    val light = SystemBarStyle.light(Color.TRANSPARENT, Color.argb(0x80, 0x1b, 0x1b, 0x1b))
    enableEdgeToEdge(light, light)
    super.onCreate(savedInstanceState)
    padForWebPage(findViewById(android.R.id.content))
  }

  // 여럿이 쓰는 폰에서 구글 · 삼성 패스가 앞사람의 이름과 비밀번호를 저장하지 않게, 웹 화면을 통째로 자동 채우기에서 빼요(설치 전 최종 점검 ANDREAL-3).
  // 안드로이드 8부터 있는 설정이라 더 낮은 폰에서는 부르지 않아요. 입력 칸의 autocomplete=off와 안내서의 '저장하지 않아요'도 그대로 둬요.
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    page = webView
    if (Build.VERSION.SDK_INT >= 26) webView.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
  }

  // 새 안드로이드(17)는 위 설정이 있어도 웹 화면을 물어요. 그래서 웹 화면을 화면에 올릴 때(wry가 이 함수를 불러요) 안쪽을 알리지 않는 틀로 한 겹 감싸요.
  override fun setContentView(view: View?) {
    super.setContentView(if (Build.VERSION.SDK_INT >= 26 && view is WebView) NoAutofillFrame(view) else view)
  }
}
