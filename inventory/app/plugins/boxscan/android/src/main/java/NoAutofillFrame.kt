package kr.goodphone.boxscan

import android.view.View
import android.view.ViewStructure
import android.widget.FrameLayout
import androidx.annotation.RequiresApi

/**
 * 웹 화면([inside])을 폰의 비밀번호 저장(구글 · 삼성 패스)에서 빼는 틀(설치 전 최종 점검 ANDREAL-3 검토). 앱의 첫 화면(MainActivity)이
 * 웹 화면을 이 틀로 한 겹 감싸요. 여럿이 쓰는 폰에 앞사람의 이름과 비밀번호가 저장되면 다음 사람이 그 이름으로 들어갈 수 있어요.
 *
 * 웹 화면에 '중요하지 않음' 표시만 하면 모자라요: 안드로이드 17은 늘, 14도 사람이 [자동 완성]을 직접 누르면 안쪽 글 칸을 물어요.
 * 그래서 이 틀은 물음에 자기만 알리고 안쪽은 알리지 않아요. 크기 · 자리 · 여백은 감싸지 않은 것과 같아요.
 * 자동 채우기는 안드로이드 8부터 있어서 그 위에서만 써요. 앱 쪽에는 안드로이드 코드로 돌리는 시험이 없어서 [HideRecents]처럼 여기 둬요.
 */
@RequiresApi(26)
class NoAutofillFrame(inside: View) : FrameLayout(inside.context) {
    init {
        // '중요하지 않음'으로 두면 안드로이드가 이 틀을 건너뛰고 안쪽을 바로 물어요
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
        addView(inside, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    // super는 안쪽까지 물어서 부르지 않아요
    override fun dispatchProvideAutofillStructure(structure: ViewStructure, flags: Int) {
        structure.setAutofillId(autofillId)
        onProvideAutofillStructure(structure, flags)
    }
}
