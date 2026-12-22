package kr.goodphone.boxscan

import android.view.View
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** 안드로이드 15부터 화면이 상태 표시줄·내비게이션 바 밑까지 그려져요. 버튼과 글이 가려지지 않게 그만큼 띄워요. */
fun padForSystemBars(root: View) {
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
        insets
    }
}

/** 웹 화면의 바탕색(ui/style.css의 --bg). [padForWebPage]가 띄운 자리도 이 색이라 페이지와 이어져 보여요. */
const val PAGE_COLOR = 0xFFF5F7FA.toInt()

/**
 * 웹 화면(MainActivity)을 시스템 막대 · 카메라 구멍 · 키보드만큼 띄워요. 웹뷰가 스스로 피하는 것은 새 웹뷰부터라서(막대 136, 키보드 139)
 * 그 전 웹뷰에서는 [찍기]가 아래 막대 밑에, 치는 칸이 키보드 밑에 있었어요(가상 폰 시험).
 *
 * 띄운 만큼은 0으로 바꿔 안쪽에 알려요: 새 웹뷰가 같은 자리를 또 띄우지 않게요. '다 썼음'(CONSUMED)으로 돌려주면 안쪽에는 아예 알리지 않아서,
 * 웹뷰가 앞에 받은 키보드 높이를 그대로 들고 있을 수 있어요(안드로이드 문서 'Understand window insets in WebView').
 */
fun padForWebPage(root: View) {
    root.setBackgroundColor(PAGE_COLOR)
    val bars = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
    val keyboard = WindowInsetsCompat.Type.ime()
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
        val edge = insets.getInsets(bars)
        v.setPadding(edge.left, edge.top, edge.right, maxOf(edge.bottom, insets.getInsets(keyboard).bottom))
        // 카메라 구멍은 따로도 전해져서(DisplayCutout) 그것까지 지워요
        @Suppress("DEPRECATION")
        WindowInsetsCompat.Builder(insets).setInsets(bars or keyboard, Insets.NONE).build().consumeDisplayCutout()
    }
}
