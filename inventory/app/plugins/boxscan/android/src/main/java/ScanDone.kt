package kr.goodphone.boxscan

/**
 * 찍는 화면에서 읽힌 폰 하나의 "끝" 신호. 사장님 제안(2026-12-08): "찍히면 진동오잖아요 그걸로 완료되면 진동주는걸로해요
 * 그럼 이 규칙을 모르는 사람도 진동 올 때까지 대고 있을 거니까요." 바코드가 읽힌 순간이 아니라 이름이 나왔을 때 울려요.
 * - [WAIT]: 아직 울리지 않아요(라벨 글씨를 읽는 중).
 * - [NAMED]: '삑' + 진동 한 번 = 끝(이름이 나왔거나, 글씨 읽기를 못 써서 기다려도 소용없어요).
 * - [NO_NAME]: 짧은 진동 두 번(소리 없음) = 이름은 못 읽었어요, 넘어가도 돼요.
 */
enum class Done { WAIT, NAMED, NO_NAME }

/** 읽힌 뒤 이만큼 기다려도 이름이 안 나오면 [Done.NO_NAME]이에요. */
const val DONE_WAIT_MS = 6000L

/** 읽힌 폰 하나를 [waitedMs] 기다린 지금 울릴 신호: 이름이 나왔거나 글씨 읽기를 못 쓰면 NAMED, 기다린 시간이 다 되면 NO_NAME, 아니면 WAIT. */
fun doneSignal(named: Boolean, textReady: Boolean, waitedMs: Long): Done = when {
    named || !textReady -> Done.NAMED
    waitedMs >= DONE_WAIT_MS -> Done.NO_NAME
    else -> Done.WAIT
}
