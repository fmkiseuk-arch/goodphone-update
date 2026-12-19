package kr.goodphone.boxscan

import android.view.View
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
