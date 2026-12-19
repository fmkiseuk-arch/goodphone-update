package kr.goodphone.boxscan

/**
 * 찍는 화면에서 읽힌 폰의 "끝" 신호(0.1.0 시험4부터 잇달아 넣은 폰들을 함께 기다려요, [DoneWait]). 사장님 제안(2026-12-08): "찍히면 진동오잖아요 그걸로 완료되면 진동주는걸로해요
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

/** 기다리는 폰들을 본 결과: 지금 울릴 신호와 이름이 아직 없는 번호(들어간 순서. NAMED면 비어 있어요). */
data class DoneCheck(val done: Done, val unnamed: List<String>)

/**
 * 훑어 넣은 폰들의 "끝" 신호(0.1.0 시험4, 매장 27대 중 19대): 박스를 잇달아 비추면 1초에 한 대씩 들어가는데 마지막 폰만 기다려서
 * 앞 박스는 라벨을 한두 번만 읽고(못 읽고) 지나갔어요. 이제 신호를 아직 안 울린 자동 폰을 모두 기다려요:
 * 모두 이름이 나오면(또는 글씨 읽기를 못 쓰면) [Done.NAMED], 마지막으로 넣은 뒤 [DONE_WAIT_MS]가 지나면 [Done.NO_NAME](이름 없는 번호들).
 * 울리면 기다림을 비워요(폰마다 신호는 한 번). 화면 스레드만 써요.
 */
class DoneWait {
    private val numbers = LinkedHashSet<String>()
    private var since = 0L

    /** 자동으로 들어간 폰 [number]를 [at]에 넣었어요(기다리는 시간은 이때부터 다시 세요). */
    fun add(number: String, at: Long) {
        numbers += number
        since = at
    }

    fun clear() = numbers.clear()

    /**
     * 지금 울릴 신호. [named]: 번호 → 이름이 나왔는지. 목록에 없거나 지우거나 고친 폰이면 null이고 조용히 빠져요.
     * WAIT이면 [DoneCheck.unnamed]는 아래 칸 안내([waitingNote])에, NO_NAME이면 이름을 못 읽은 폰 표시에 써요.
     */
    fun check(named: (String) -> Boolean?, textReady: Boolean, now: Long): DoneCheck {
        val state = numbers.associateWith(named)
        numbers.retainAll { state[it] != null }
        if (numbers.isEmpty()) return DoneCheck(Done.WAIT, emptyList())
        val unnamed = numbers.filter { state[it] == false }
        val done = doneSignal(unnamed.isEmpty(), textReady, now - since)
        if (done != Done.WAIT) numbers.clear()
        return DoneCheck(done, if (done == Done.NAMED) emptyList() else unnamed)
    }
}

/** 기다리는 폰 가운데 마지막 폰이 아닌 앞 박스 [n]대가 아직 이름이 없을 때 아래 칸 안내(진동 올 때까지 대고 있게). */
fun waitingNote(n: Int) = "앞 박스 ${n}대 라벨 읽는 중 · 진동이 올 때까지 비춰 주세요"
