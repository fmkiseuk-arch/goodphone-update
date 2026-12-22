package kr.goodphone.boxscan

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.MediaStore
import android.text.InputType
import android.text.TextUtils
import android.util.Size
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.MotionEvent
import android.view.OrientationEventListener
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.TorchState
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.core.widget.TextViewCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.IdentityHashMap
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max

/**
 * 찍는 화면(0.0.11에서 다시 짰어요: 사장님이 정한 방식 + 유명 바코드 앱의 뷰파인더).
 * - 카메라는 화면 위쪽에 영상 전체로 보이고, 가운데 **가이드 네모**에 라벨을 맞춰요. 아래에는 **작은 칸**(방금 읽은 번호, 몇 대, 버튼).
 * - 읽기: ① 영상 전체를 빠르게 읽고(갤럭시·네모 바코드는 여기서 읽혀요) ② 번호가 안 나오면 가이드 네모 안을
 *   2배로 키워서(기울었으면 곧게 세우면서) 읽어요([readLabel]). 아이폰 일련번호 바코드는 3~4도만 기울어도 ①에서 안 읽혀요.
 * - 새 폰을 넣으면 1초 쉬어요(맞는지 볼 시간). 틀리면 [고치기]·[지우기], 안 읽히면 [직접 넣기]·[사진으로 읽기].
 *   '삑' + 진동은 그 폰의 이름이 나왔을 때예요(6초 안에 안 나오면 짧은 진동 두 번, 글씨 읽기를 못 쓰면 바로. 사장님 제안, [doneSignal]).
 * - 확대는 [1×][2×][3×] 버튼(처음 2배)과 두 손가락. 어두우면 [손전등]. 0단계 시험 화면에서 열었으면 안 읽힐 때 [화면 저장]으로 그 순간 영상을 사진첩에 남겨요.
 * - 번호가 처음 읽힌 순간의 라벨 사진을 남겨요(사장님: 사진과 일련번호를 같이 보내기). 읽힌 바코드에 초록 음영과
 *   "✔ 번호"를 그려서 저장하고, 결과에 폰마다 사진 경로를 붙여요. [직접 넣기]는 누른 순간의 네모 안을 남겨요.
 * - [완료]·뒤로 가기: 목록과 읽은 바코드를 모두 돌려줘요(잃지 않게).
 */
class LiveScanActivity : AppCompatActivity() {
    companion object {
        const val CONFIRM_PAUSE_MS = 1000L
        const val DEFAULT_ZOOM = 2f
        val ANALYSIS_SIZE = Size(2560, 1920)
        private val ZOOMS = floatArrayOf(1f, 2f, 3f)

        /** 이보다 밋밋하면(빈 벽·책상) 무거운 읽기를 건너뛰어요. */
        private const val MIN_CONTRAST = 12f

        /** [사진으로 읽기] 뒤에 찍힌 사진(읽힌 박스에 음영)을 보여 주는 시간. 화면을 누르면 바로 닫혀요. */
        private const val FREEZE_MS = 6000L

        /** [직접 넣기]를 누른 뒤 이 시간 안에 온 영상만 그 번호의 사진으로 써요. */
        private const val MANUAL_GRAB_MS = 1500L

        /** 라벨 사진 저장이 이만큼 잇달아 실패하면(저장 공간 부족) 이번 찍기에서는 더 남기지 않아요. */
        private const val MAX_EVIDENCE_FAILS = 3

        /** [완료] 뒤에 저장 중인 사진을 기다리는 한도. 넘으면 지금까지의 목록을 돌려줘요(화면이 멈춰 있지 않게). */
        private const val CLOSE_WAIT_MS = 10_000L
        private const val CLOSE_WAIT_PHOTO_MS = 30_000L
        private const val CLOSE_WAIT_PER_COPY_MS = 3_000L

        /** 목록이 바뀌면 이 시간 안에 임시로 적어 둬요(찍는 중에 앱이 꺼져도 목록이 남게). 연달아 바뀌어도 이 간격으로 한 번씩만 써요. */
        internal const val DRAFT_DELAY_MS = 1500L

        /** 사진을 찍고 읽는 동안의 안내는 끝날 때까지 둬요(끝나면 결과 안내로 바뀌어요). */
        private const val WORKING_MS = 10 * 60_000L
        private const val INK = 0xFF17202E.toInt()
        private const val MUTED = 0xFF5B6577.toInt()
        private const val PRIMARY = 0xFF105ED6.toInt()
        private const val FLASH = 0xFFDDEBFF.toInt()
        private const val IDLE_TEXT = "라벨을 네모 안에 크게 맞춰 주세요"
        // 임시 목록을 폰에 못 적고 있을 때(저장 공간이 꽉 참). 이때 앱이 꺼지면 찍은 목록을 되살릴 수 없어요.
        internal const val UNSAVED_TEXT = "목록을 폰에 적어 두지 못하고 있어요(저장 공간 확인). 다른 앱으로 나가지 말고 [완료]를 눌러 주세요"
        private const val SEEN_TEXT = "바코드가 보여요. 번호를 읽는 중… 가만히 들고 계세요"
        private const val CLOSER_TEXT = "번호 바코드가 안 읽혀요. 더 가까이 대거나 [3×]를 눌러 보세요"

        // 라벨 글씨(0.0.14): 이름이 아직 없는 폰의 번호 밑 줄, 글씨 읽기를 못 쓰는 동안의 안내 줄
        internal const val TEXT_READING = "라벨 글씨 읽는 중"
        internal const val TEXT_SHOW_LABEL = "모델 아직 모름 · 라벨 글씨(SM-… 줄, iPhone 줄)가 보이게 비춰 주세요"
        internal const val TEXT_PREPARING = "글씨 읽기 준비 중(처음 한 번 내려받아요)"

        // 완성본: 번호 표시(파랑 "읽는 중" · 노랑 "가까이"·"라벨 잘림" · 초록 ✔)에 맞춘 안내
        internal const val TEXT_COME_CLOSER = "라벨 글씨가 작게 보여요 · 더 가까이 비춰 주세요"
        internal const val MODEL_ONLY_HINT = "색·용량은 더 가까이 비추면 읽어요"
        internal const val MODEL_ONLY_CUT_HINT = "색·용량은 라벨이 다 보이게 비추면 읽어요"
        internal const val COLOUR_HINT = "색은 라벨 글씨를 읽으면 나와요"
        internal const val COLOUR_CUT_HINT = "색은 라벨이 다 보이게 비추면 읽어요"
        internal const val READING_TEXT = "라벨 글씨 읽는 중 · 초록 ✔가 될 때까지 가만히 비춰 주세요"

        @JvmStatic
        internal fun closerText(n: Int) = "노란 표시 박스 ${n}대는 더 가까이 비춰 주세요"

        @JvmStatic
        internal fun cutText(n: Int) = "노란 표시 박스 ${n}대는 라벨이 다 보이게 비춰 주세요"
        internal const val TEXT_NEEDS_INTERNET = "글씨 읽기를 처음 한 번 내려받아야 해요 · 인터넷에 연결해 주세요"
        internal const val TEXT_UNAVAILABLE = "글씨 읽기를 못 써요 · 이름표로 찾아요"

        /** 한 번호를 이만큼 읽어도 안 정해지면 "라벨 글씨가 보이게 비춰 주세요"로 바꿔요(읽기는 [MAX_TEXT_READS]번까지 계속해요). */
        private const val TEXT_HINT_AFTER = 6

        /**
         * 라벨이 더 잘 보이게 된 것(화면 밖 → 조금 잘림 → 다 보임, 작게 → 읽을 만하게)을 화면에 반영하기까지 기다리는 시간(ms, 마지막 검토 B).
         * 문턱에 걸친 라벨은 영상마다 모양이 달라서, 바로 반영하면 번호 표시·안내가 깜빡여요. 읽기는 미루지 않아요.
         */
        internal const val OFF_HOLD_MS = 700L

        /**
         * [완료] 뒤에 기다리는 한도(ms). 사진을 읽는 중이면 길게, 아니면 만들 사진 사본 수만큼 늘려요.
         * 넘으면 지금까지의 목록을 돌려줘요(그때까지 못 만든 사본만 빠져요).
         */
        @JvmStatic
        internal fun closeWaitMs(copies: Int, photoBusy: Boolean): Long =
            if (photoBusy) CLOSE_WAIT_PHOTO_MS else CLOSE_WAIT_MS + copies * CLOSE_WAIT_PER_COPY_MS

        /** 바코드 엔진을 만드는 일. 시험에서는 가짜 엔진을 끼워요(진짜는 폰에서만 돌아요). */
        @JvmStatic
        internal var engineFactory: () -> ScanEngine = { ZxingEngine() }

        /** 카메라를 켤지. 시험에서는 꺼요(카메라 없이 화면 흐름만 확인해요). */
        @JvmStatic
        internal var useCamera = true

        /**
         * 0단계 시험 화면([찍기 시작])에서 열었다는 표시(2차 점검 SCAN-1). 이때만 시험 줄·[화면 저장]을 보이고 안 읽힌 영상을 남겨요.
         * 일하는 찍기(입고·재고조사·번호 찾기·접수)는 이 표시가 없어서, 일하는 폰의 사진첩에 영상이 쌓이지 않아요.
         */
        const val EXTRA_TEST = "kr.goodphone.boxscan.TEST"

        /** 라벨 글씨 읽기 엔진을 만드는 일(0.0.14). 시험에서는 가짜를 끼워요(ML Kit은 폰에서만 돌아요). */
        @JvmStatic
        internal var textReaderFactory: (Context) -> TextReader = { MlKitTextReader(it) }

        /** [사진으로 읽기] 사진의 바코드를 읽는 일. 시험에서는 가짜를 끼워요(zxing-cpp는 폰에서만 돌아요). */
        @JvmStatic
        internal var photoDecoder: (File) -> PhotoResult = { PhotoDecoder.decode(it) }

        // 작업 스레드가 알려 주는 한 프레임의 상태
        private const val NOTHING = 0
        private const val SEEN = 1
        private const val STUCK = 2
        internal const val NUMBER = 3
    }

    /** [사진으로 읽기]로 찍은 사진 한 장과 거기서 읽은 바코드(바로 선 사진 좌표, 사진 폭 [width]). */
    private class Still(val file: File, val reads: List<RawRead>, val width: Int)

    /** 어느 한 순간의 목록(화면 스레드에서 베껴 두고, 글(JSON)로 바꾸는 일은 다른 스레드에서 해도 돼요). */
    /**
     * 화면 스레드에서 베낀 목록. [keys] = 폰 번호 → 모델 열쇠(표 모으기는 화면 스레드에서만 해서 같이 베껴요).
     * 0.0.14: [own] = 폰 번호 → 자기 라벨에서 정해진 것, [names] = 폰 번호 → 라벨 이름(이름 찾는 순서 ①③⑤),
     * [labelReports] = 폰 번호 → 라벨 글씨 표(보고서), [text] = 글씨 읽기 상태(보고서).
     */
    private class ListSnapshot(
        val phones: List<Phone>,
        val reads: List<RawRead>,
        val photos: List<String>,
        val durationMs: Long,
        val keys: Map<String, Keys?>,
        val set: LabelSet,
        val labelReports: Map<String, JSONObject>,
        val text: JSONObject,
    )

    /** 이번 영상에서 라벨 사진을 남길 번호 하나: 그 번호가 든 바코드들, 그것들을 감싸는 자리, 가이드 네모 안에서 읽혔는지. */
    private class Shot(val number: String, val reads: List<RawRead>, val around: Box, val inGuide: Boolean)

    private val worker = Executors.newSingleThreadExecutor()
    internal val photoWorker = Executors.newSingleThreadExecutor()
    internal val draftWorker = Executors.newSingleThreadExecutor() // 임시 저장 전용(사진을 읽느라 저장 스레드가 오래 바빠도 밀리지 않게)
    private val filter = StableFilter(need = 1)
    private val closer = CloserHint() // 작업 스레드에서만 써요
    private val savePolicy = FrameSavePolicy() // 작업 스레드에서만 써요
    private val reads = mutableListOf<RawRead>()
    private val photos = mutableListOf<String>()

    /** 모델 열쇠 표 모으기: 영상은 한 장에 한 표, [사진으로 읽기]는 두 표(화면 스레드). */
    private val modelKeys = KeyTracker()

    /** 모델 이름표(읽기만 해요: 이름은 결과 화면에서 붙여요). 화면이 뜰 때 한 번 읽어요. */
    private val modelBook by lazy { ModelBook.load(File(filesDir, ModelBook.BOOK_FILE), repair = false) }

    /** 라벨에서 배운 이름표(0.0.14, 여기서는 읽기만 해요: [완료] 때 따로 열어 적어요). 화면이 뜰 때 한 번 읽어요. */
    private val learnedBook by lazy { ModelBook.load(File(filesDir, ModelBook.LEARNED_FILE), repair = false) }

    /** 라벨 글씨(0.0.14): 번호마다 읽은 표. 화면·글씨·사진 스레드가 같이 써요(잠겨 있어요). */
    private val labels = LabelTracker()

    /** 라벨 글씨를 읽는 스레드(한 번에 하나만 읽어요). */
    private val textWorker = Executors.newSingleThreadExecutor()

    /** 글씨 읽기 엔진과 줄 세우기. 엔진을 못 만들었으면 null(0.0.13처럼 찍어요). */
    @Volatile private var textReader: TextReader? = null
    @Volatile private var textQueue: TextQueue? = null

    /**
     * 번호는 보이는데 라벨 글씨 칸이 영상 밖이거나 방향을 몰라서 못 읽은 번호(작업 스레드가 적고 화면 스레드가 읽어요).
     * 이것과 [textSmall]·[textPartial]은 화면에 보여 주는 라벨 모양이에요([showShape]): 나빠진 모양은 바로 적고, 나아진 모양은 그렇게 보인 지
     * [OFF_HOLD_MS]가 지나야 적어요(마지막 검토 B: 문턱에 걸친 라벨의 번호 표시·안내가 영상마다 깜빡이지 않게). 읽기는 영상마다 본 그대로 해요.
     */
    private val textBlocked: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /** 멀어서 라벨이 작게 보여([MIN_TEXT_L]) 글씨를 읽지 않은 번호(완성본. 작업 스레드가 적고 화면 스레드가 읽어요). */
    private val textSmall: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /**
     * 라벨 글씨 칸이 영상 밖으로 조금 잘린 채 읽고 있는 번호([TextTarget.partial], 완성본 검토 S1. 작업 스레드가 적고 화면 스레드가 읽어요):
     * 여러 번 읽어도 안 정해지면 "가까이"가 아니라 "라벨 잘림"이에요(더 가까이 대면 더 잘려요).
     */
    private val textPartial: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /**
     * 라벨 글씨가 다 보이지 않은 마지막 때([at], ms: 칸이 영상 밖·조금 잘림·작게 보임)와, 글씨 칸이 잘려 보인 마지막 때까지 다 보이는 라벨을 읽은 횟수([whole]),
     * 아예 읽지 못하게 보인 마지막 때([hardAt]: 칸 가운데까지 영상 밖이거나 작게 보임. 그런 적이 없으면 null).
     */
    private class OffSeen(val at: Long, val whole: Int, val hardAt: Long?)

    /**
     * 번호 → 그 라벨 글씨가 다 보이지 않은 마지막 때(후속 검토 C6. 작업 스레드가 적고 화면 스레드가 읽어요): 글씨 칸이 영상 밖으로 잘려 보였거나
     * (칸 가운데까지 밖·조금 잘림) 멀어서 작게 보였어요. 영상마다 본 그대로 적어요(화면에 보여 주는 모양 [textBlocked]·[textSmall]·[textPartial]은
     * 나아질 때 [OFF_HOLD_MS] 늦게 따라와요). 그러다 읽을 수 있게 된 라벨은 그 뒤로 읽어 본 만큼만 쳐요([triedEnough]).
     * 읽은 횟수는 잘려 보인 때에만 다시 세요. 작게 보인 때는 시간만 다시 재요(작게 보였다 크게 보였다 하는 박스가 끝없이 "읽는 중"이 되지 않게).
     */
    private val lastOff = ConcurrentHashMap<String, OffSeen>()

    /**
     * 이름이 다 나온 번호들(완성본, [LabelNames.complete]. 고친 폰은 읽힌 번호도). 화면 스레드가 [render]에서 통째로 바꾸고,
     * 번호 표시(초록 ✔)와 작업 스레드(글씨 읽는 차례: 이런 번호는 가장 나중에 읽어요)가 읽어요.
     */
    @Volatile private var namedNumbers: Set<String> = emptySet()

    /** 줄 바코드 다시 읽기의 차례(완성본, 작업 스레드만 써요). */
    private val rescue = LineRescue()

    /** [사진으로 읽기] 사진에서 라벨 글씨를 읽은 횟수(보고서용). */
    private val photoTextReads = AtomicInteger(0)

    /** 아래 칸에 지금 보여 주는 글씨 읽기 상태(바뀌면 다시 그려요). */
    private var shownTextState: TextState? = null

    /** 아래 칸의 번호 밑 줄을 그릴 때 본 마지막 폰의 라벨 모양([hintKey]. 바뀌면 다시 그려요, 후속 검토 X1). 화면 스레드만 써요. */
    private var shownHint = 0

    /**
     * "끝" 신호를 기다리는 폰들(사장님 제안. 0.1.0 시험4부터 잇달아 넣은 폰을 함께 기다려요, [DoneWait]): 자동으로 들어간 폰 번호와 마지막으로 넣은 시각.
     * 화면 스레드만 써요. 울리면 비우고, 지우거나 고친 폰은 빠져요. 폰마다 신호는 한 번이에요.
     */
    private val waiting = DoneWait()

    /** 기다려도 이름이 안 나와서 짧게 두 번 울린 폰 번호: 번호 밑 줄이 [TEXT_SHOW_LABEL]이에요(읽기는 뒤에서 계속돼요). 화면 스레드만 써요. */
    private val noName = HashSet<String>()
    private val phones = PhoneList()
    private val started = SystemClock.elapsedRealtime()
    internal val savedFrames = AtomicInteger(0) // 시험용 화면 저장으로 남긴 영상 수
    internal val evidence = EvidenceBook() // 번호 → 그 번호가 읽힌 순간의 라벨 사진
    private val evidenceFails = AtomicInteger(0) // 라벨 사진 저장이 잇달아 실패한 횟수(저장 공간이 없을 때 헛돌지 않게)
    private val stills = mutableListOf<Still>() // [사진으로 읽기]로 찍은 사진들(닫을 때 '목록에 있는 번호'만 표시한 사본을 만들어요)

    // 찍던 목록을 잃지 않게 임시로 적어 두는 일(화면 스레드에서만 만져요)
    private val ui = Handler(Looper.getMainLooper())
    private var session = -1L // 이 화면이 시작할 때의 임시 목록 차례. 달라지면 누가 이 화면의 목록을 가져간 거예요([over])
    private val drafts by lazy { DraftBook(applicationContext, session) }
    private var resumed = false // 화면이 앞에 떠 있는지(떠나 있는 동안에는 목록이 바뀌면 바로 적어요)
    private var listVersion = 0L // 목록(번호·사진)이 바뀔 때마다 1씩
    private var draftReads = 0 // 마지막으로 베껴 둘 때의 읽은 바코드 수
    private var saveScheduled = false
    private val saveSoon = Runnable {
        saveScheduled = false
        saveDraft(now = false)
    }
    private val evidenceSaved = Runnable { listChanged() } // 저장 스레드가 라벨 사진을 다 저장하면 알려 줘요
    private var draftFailing = false // 임시 목록을 폰에 못 적고 있는지(안내 줄에 계속 알려요)

    /** 임시 저장을 한 번 해 봤어요(어느 스레드에서든 맡겨요). 화면 스레드에서 됐는지 보고, 달라졌으면 안내 줄을 바꿔요. */
    private val draftChecked = Runnable {
        if (finished || isDestroyed) return@Runnable
        val failing = drafts.failing
        if (failing == draftFailing) return@Runnable
        draftFailing = failing
        // 안내 줄은 "✔ 번호", "이미 목록에 있어요" 같은 말이 계속 차지할 수 있어요. 아래 칸의 줄은 못 적는 동안 늘 보여요.
        unsaved.visibility = if (failing) View.VISIBLE else View.GONE
        refreshStatus()
    }

    // 화면 스레드가 바꾸고 작업 스레드가 읽는 것
    @Volatile private var pauseUntil = 0L
    @Volatile private var paused = false
    @Volatile private var finished = false
    @Volatile private var closing = false // [완료]를 눌러 마무리하는 중(저장 중인 사진을 기다려요)
    @Volatile private var guideView: Box? = null // 가이드 네모(화면 좌표)
    @Volatile private var viewWidth = 0f
    @Volatile private var saveRequested = false
    @Volatile private var testMode = false // 0단계 시험 화면에서 열었는지([EXTRA_TEST])
    @Volatile private var grabManual = false // [직접 넣기]를 누른 순간의 화면을 잡아 달라는 표시
    @Volatile private var grabManualAt = 0L // 그 표시를 한 때

    // 작업 스레드에서만 쓰는 것
    private var hardNextAt = 0L
    private var lastDiag = 0L
    private var lastHard = ""
    private var lastState = -1
    private var hadFound = false

    private var pauseCount = 0
    private var beep: ToneGenerator? = null
    private var engine: ScanEngine? = null
    private var provider: ProcessCameraProvider? = null
    private var analysisCase: ImageAnalysis? = null
    private var capture: ImageCapture? = null // [사진으로 읽기] 하는 동안만 있어요
    private var camera: Camera? = null
    private var rotation = 0 // 폰을 든 방향(사진 방향을 맞추려고)
    private var zoomWanted = DEFAULT_ZOOM // 원하는 배율: 처음 2배, 버튼·두 손가락으로 바꾸면 그 배율
    private var zoomSeq = 0
    private var zoomNote = "" // 시험용: 카메라가 확대를 거절하면 그 이유
    private var torchOn = false
    private var frameAspect = 4f / 3f // 바로 선 영상의 세로/가로
    private var uiState = NOTHING
    private var okText = ""
    private var okColour = GuideOverlay.GREEN // 완성본 검토 S3: 이름이 아직인 박스의 "번호 읽음"은 흰 글씨예요
    private var okUntil = 0L
    private var message = "" // 사진 읽기 결과 같은 잠깐 보여 줄 말
    private var messageUntil = 0L
    private var manualShot: EvidencePiece? = null // [직접 넣기] 창이 떠 있는 동안 들고 있는 화면 조각
    private var manualOpen = false

    /**
     * 직접 넣은 폰 → 넣은 순간에 찍은 그 박스의 사진(저장 스레드만 써요). 번호를 고칠 때는 이 사진을 써요: [evidence]의 사진은 번호의 것이라, 그 번호가 진짜인
     * 옆 박스를 네모에 비추면 옆 박스의 사진으로 바뀌어요. 같은 번호를 다른 박스에 또 넣을 수 있어서 번호가 아니라 폰(같은 객체)으로 찾아요.
     */
    private val manualPhotos = IdentityHashMap<Phone, String>()
    internal var snapshotBusy = false // [사진으로 읽기]: 사진을 찍고 읽는 중
    private var closedAt = 0L
    private var closingDialog: AlertDialog? = null

    private lateinit var guideLayer: GuideOverlay
    private lateinit var topBar: LinearLayout
    private lateinit var panel: LinearLayout
    private lateinit var diag: TextView
    private lateinit var latestNumber: TextView
    private lateinit var latestHow: TextView
    private lateinit var textNote: TextView
    private lateinit var latestActions: LinearLayout
    private lateinit var summary: TextView
    private lateinit var unsaved: TextView
    private lateinit var listButton: Button
    private lateinit var shoot: Button
    private lateinit var torch: Button
    private var chips: List<Button> = emptyList()

    // 화면은 세로로 고정이라, 폰을 눕혀 [사진으로 읽기]를 찍으면 사진 방향을 따로 알려 줘야 해요.
    private val orientation by lazy {
        object : OrientationEventListener(this) {
            override fun onOrientationChanged(degrees: Int) {
                rotationFor(degrees)?.let {
                    rotation = it
                    capture?.targetRotation = it
                }
            }
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun label(text: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        this.text = text
        textSize = size
        setTextColor(color)
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun button(text: String, primary: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        textSize = 15f
        isAllCaps = false
        if (primary) {
            backgroundTintList = ColorStateList.valueOf(PRIMARY)
            setTextColor(Color.WHITE)
        }
        setOnClickListener { onClick() }
    }

    /** 카메라 위에 올리는 작은 버튼(확대·손전등·화면 저장). */
    private fun chip(text: String, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        textSize = 13f
        isAllCaps = false
        minWidth = 0
        minimumWidth = 0
        setPadding(dp(12), 0, dp(12), 0)
        setOnClickListener { onClick() }
    }

    /** 창이 떠 있거나 사진을 찍는 동안은 자동으로 넣지 않아요. 창이 겹쳐도 맞게 세요. */
    private fun hold(on: Boolean) {
        pauseCount = (pauseCount + if (on) 1 else -1).coerceAtLeast(0)
        paused = pauseCount > 0
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        HideRecents.apply(this, HideRecents.wantedFor(this)) // 관리자 [설정] 최근 앱 화면 가리기(2차 점검 SCAN-4)
        testMode = intent?.getBooleanExtra(EXTRA_TEST, false) ?: false
        if (savedInstanceState != null) {
            // 시스템이 앱을 껐다가 이 화면을 다시 만든 경우예요(다른 앱을 오래 쓰다 돌아옴). 찍던 목록은 메모리에서 사라졌지만
            // 임시로 적어 둔 것이 있어요. 빈 화면으로 다시 시작하지 않고, 그 목록을 결과로 돌려주고 닫아요.
            // (앱은 살아 있고 이 화면만 다시 만들어졌으면, 파일에 못 적어 들고 있던 목록도 돌려줘요.)
            val data = ScanJson.handOut(this).resultIntent()
            if (data != null) {
                finished = true
                setResult(RESULT_OK, data)
                finish()
                return
            }
        } else {
            // 새로 찍기 시작: 아직 아무도 못 본 예전 목록이 남아 있으면 지우지도 섞지도 않고 '못 받은 결과'로 옮겨 둬요
            // (다음에 앱이 켜질 때 결과 화면이 보여 줘요).
            ScanJson.parkDraft(this)
        }
        session = ScanJson.draftSession() // 이제부터 임시 목록은 이 화면 차례예요
        // 손을 안 대고 비추니 화면이 꺼지지 않게 해요.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        engine = try {
            engineFactory()
        } catch (e: Throwable) {
            finished = true
            setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "바코드 읽는 기능을 시작하지 못했어요: ${e.message}"))
            finish()
            return
        }
        beep = try { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80) } catch (_: RuntimeException) { null }
        // 라벨 글씨 읽기(0.0.14): 부품이 없으면 지금 내려받기를 부탁해요. 엔진을 못 만들어도 찍기는 0.0.13처럼 해요.
        try {
            val reader = textReaderFactory(this)
            reader.prepare()
            textReader = reader
            textQueue = TextQueue(reader, textWorker)
        } catch (e: Throwable) {
            textReader = null
            textQueue = null
        }

        // 미리보기는 폭을 화면에 맞춰 위에 붙여요: 보이는 폭 = 읽는 폭.
        val preview = PreviewView(this).apply { scaleType = PreviewView.ScaleType.FIT_START }
        guideLayer = GuideOverlay(this)
        guideLayer.setStatus(IDLE_TEXT, GuideOverlay.WHITE)

        diag = label("", 11f, Color.argb(210, 255, 255, 255)).apply {
            setPadding(dp(12), dp(6), dp(12), 0)
            if (!testMode) visibility = View.GONE // 시험 줄은 0단계 시험 화면에서만 보여요
        }
        chips = ZOOMS.map { z -> chip("${z.toInt()}×") { setZoom(z) } }
        torch = chip("손전등") { toggleTorch() }
        val tools = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), 0, dp(8), dp(4))
            for (c in chips) addView(c, LinearLayout.LayoutParams(WRAP_CONTENT, dp(40)))
            addView(View(this@LiveScanActivity), LinearLayout.LayoutParams(0, 1, 1f))
            addView(torch, LinearLayout.LayoutParams(WRAP_CONTENT, dp(40)))
            if (testMode) addView(chip("화면 저장") { requestSave() }, LinearLayout.LayoutParams(WRAP_CONTENT, dp(40)))
        }
        topBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.argb(140, 0, 0, 0))
            addView(diag)
            addView(tools)
        }
        setUpTouch(preview)

        latestNumber = label("아직 없어요", 22f, INK, bold = true).apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        // 좁은 화면이나 큰 글씨 설정에서도 번호 끝이 잘리지 않게, 자리에 맞춰 글자를 줄여요(22 → 14).
        TextViewCompat.setAutoSizeTextTypeUniformWithConfiguration(latestNumber, 14, 22, 1, TypedValue.COMPLEX_UNIT_SP)
        latestHow = label("라벨을 네모 안에 맞추면 여기에 번호가 나와요", 12f, MUTED).apply {
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        }
        // 글씨 읽기를 못 쓰는 동안만 보이는 줄(부품 내려받는 중, 플레이 서비스가 없는 폰)
        textNote = label("", 12f, MUTED).apply { visibility = View.GONE }
        latestActions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            visibility = View.GONE
            addView(chip("고치기") { if (phones.size > 0) editAt(phones.size - 1) }, LinearLayout.LayoutParams(WRAP_CONTENT, dp(40)))
            addView(chip("지우기") { if (phones.size > 0) confirmDelete(phones.size - 1) }, LinearLayout.LayoutParams(WRAP_CONTENT, dp(40)))
        }
        val latestRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(latestNumber, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(latestActions)
        }
        summary = label("0대", 16f, INK, bold = true)
        listButton = chip("목록") { showList() }
        val summaryRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(summary, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(listButton, LinearLayout.LayoutParams(WRAP_CONTENT, dp(40)))
        }
        // 임시 목록을 폰에 못 적는 동안에만 보이는 경고 줄(저장 공간이 꽉 찬 폰)
        unsaved = label(UNSAVED_TEXT, 12f, INK, bold = true).apply {
            visibility = View.GONE
            setBackgroundColor(GuideOverlay.YELLOW)
            setPadding(dp(8), dp(4), dp(8), dp(4))
        }
        shoot = button("사진으로 읽기") { takeSnapshot() }
        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(button("직접 넣기") { addByHand() }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(shoot, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1.2f))
            addView(button("완료", primary = true) { finishWithResult() }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        }
        // 아래 칸은 작게: 방금 읽은 번호, 몇 대, 버튼 한 줄. 전체 목록은 [목록]을 누르면 떠요.
        panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(10), dp(14), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadii = floatArrayOf(dp(16).toFloat(), dp(16).toFloat(), dp(16).toFloat(), dp(16).toFloat(), 0f, 0f, 0f, 0f)
            }
            addView(unsaved, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(latestRow)
            addView(latestHow)
            addView(textNote)
            addView(summaryRow)
            addView(actions)
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(preview, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(guideLayer, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(topBar, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.TOP))
            addView(panel, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))
        }
        padForSystemBars(root)
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> placeGuide() }
        setContentView(root)
        // 뒤로 가기도 목록을 잃지 않게 [완료]와 똑같이 돌려줘요.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finishWithResult()
        })
        markZoom()
        render()
        photoWorker.execute { ScanJson.pruneScans(this) }
        if (useCamera) startCamera(preview)
    }

    /** 가이드 네모를 카메라가 보이는 자리(위 줄 아래 ~ 미리보기 끝이나 아래 칸 위)에 놓아요. */
    private fun placeGuide() {
        // 미리보기는 보통 폭을 화면에 맞추지만, 화면이 낮으면(폴드 안쪽 화면, 화면 나누기) 높이를 맞춰 화면보다 좁게 보여요.
        // 가이드 네모·음영·자르기는 모두 실제로 보이는 폭을 기준으로 해요.
        val w = shownPreviewWidth(guideLayer.width.toFloat(), guideLayer.height.toFloat(), frameAspect)
        if (w <= 0f) return
        val previewBottom = w * frameAspect
        val areaTop = (topBar.bottom - guideLayer.top).toFloat() + dp(8)
        // 네모 아래에 안내 글 두 줄이 들어갈 자리를 남겨요
        val areaBottom = minOf(previewBottom, (panel.top - guideLayer.top).toFloat()) - dp(60)
        val g = guideBox(w, areaTop, areaBottom)
        if (g != guideView || w != viewWidth) {
            guideView = g
            viewWidth = w
            guideLayer.setGuide(g, w)
        }
    }

    private fun startCamera(view: PreviewView) {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val p = future.get()
                // 화면과 분석을 모두 4:3으로 맞춰서, 보이는 것과 읽는 것이 같게 해요.
                val fourThree = AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
                val pv = Preview.Builder()
                    .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(fourThree).build())
                    .build().also { it.surfaceProvider = view.surfaceProvider }
                // 분석 영상은 크게. 사진 기능을 같이 켜 두면 폰이 분석 영상을 화면 크기로 묶어서,
                // 사진 기능은 [사진으로 읽기]를 누를 때만 켜요.
                val analysis = ImageAnalysis.Builder()
                    .setResolutionSelector(
                        ResolutionSelector.Builder()
                            .setAspectRatioStrategy(fourThree)
                            .setResolutionStrategy(
                                ResolutionStrategy(ANALYSIS_SIZE, ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER),
                            ).build(),
                    )
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                analysis.setAnalyzer(worker) { analyze(it) }
                p.unbindAll()
                camera = p.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, pv, analysis)
                provider = p
                analysisCase = analysis
                if (camera?.cameraInfo?.hasFlashUnit() != true) torch.visibility = View.GONE
                // 2배 확대는 여기서 걸지 않아요. 카메라가 아직 안 켜져서 취소하고 ×1로 되돌려요(0.0.6).
                // 영상이 오기 시작하면 ensureZoom()이 걸어요.
            } catch (e: Exception) {
                finished = true
                setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "카메라를 열지 못했어요: ${e.message}"))
                finish()
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun zoomState() = camera?.cameraInfo?.zoomState?.value

    private fun currentZoom(): Float = zoomState()?.zoomRatio ?: 1f

    /** 배율을 바꿔요(버튼·두 손가락). 폰이 못 하는 배율이면 할 수 있는 만큼만. 바꾼 배율은 기억해서 계속 지켜요. */
    private fun setZoom(ratio: Float) {
        val state = zoomState()
        zoomWanted = if (state != null) ratio.coerceIn(state.minZoomRatio, maxOf(state.minZoomRatio, state.maxZoomRatio)) else ratio.coerceAtLeast(1f)
        markZoom()
        applyZoom(zoomWanted)
    }

    /** 지금 배율의 버튼을 진하게 보여 줘요. */
    private fun markZoom() {
        chips.forEachIndexed { i, b ->
            val on = abs(ZOOMS[i] - zoomWanted) < 0.25f
            b.alpha = if (on) 1f else 0.6f
            b.setTypeface(null, if (on) Typeface.BOLD else Typeface.NORMAL)
        }
    }

    /** 카메라에 배율을 걸어요. 카메라가 거절하면 그 이유를 시험용 줄에 보여 줘요(마지막 요청만). */
    private fun applyZoom(z: Float) {
        val cam = camera ?: return
        val seq = ++zoomSeq
        val result = cam.cameraControl.setZoomRatio(z)
        result.addListener({
            if (seq != zoomSeq) return@addListener
            zoomNote = try {
                result.get()
                ""
            } catch (e: Exception) {
                "확대 안 됨: ${(e.cause ?: e).message}"
            }
        }, ContextCompat.getMainExecutor(this))
    }

    /** 영상이 오는 동안(1초에 한 번): 카메라가 배율을 되돌렸으면 원하는 배율로 다시 걸어요. */
    private fun ensureZoom() {
        val state = zoomState() ?: return
        val z = zoomToApply(state.zoomRatio, state.minZoomRatio, state.maxZoomRatio, zoomWanted) ?: return
        applyZoom(z)
    }

    private fun toggleTorch() {
        val cam = camera ?: return
        torchOn = !torchOn
        cam.cameraControl.enableTorch(torchOn)
        torch.text = if (torchOn) "손전등 끄기" else "손전등"
    }

    /** [화면 저장]: 다음 영상을 사진첩에 남겨요(안 읽힐 때 그 순간 앱이 본 그대로를 보내 주시면 여기서 같은 엔진으로 확인해요). */
    private fun requestSave() {
        saveRequested = true
        Toast.makeText(this, "지금 화면을 저장해요…", Toast.LENGTH_SHORT).show()
    }

    /** 화면을 누르면 그 자리에 초점, 두 손가락으로 벌리고 오므리면 확대·축소. */
    @SuppressLint("ClickableViewAccessibility")
    private fun setUpTouch(preview: PreviewView) {
        val pinch = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                setZoom(currentZoom() * detector.scaleFactor)
                return true
            }
        })
        // 두 번 누르고 끄는 '한 손가락 확대'는 꺼요: 초점을 맞추려고 누르다가 배율이 바뀌었어요(0.0.8~0.0.10 화면의 ×1.9, ×1.1, ×1.0).
        pinch.isQuickScaleEnabled = false
        preview.setOnTouchListener { _, e ->
            // 찍은 사진을 보여 주는 중이면, 누르면 닫아요
            if (guideLayer.isFrozen) {
                if (e.action == MotionEvent.ACTION_UP) {
                    guideLayer.removeCallbacks(endFreeze)
                    endFreeze.run()
                }
                return@setOnTouchListener true
            }
            pinch.onTouchEvent(e)
            if (e.action == MotionEvent.ACTION_UP && !pinch.isInProgress && e.pointerCount == 1) {
                val point = preview.meteringPointFactory.createPoint(e.x, e.y)
                camera?.cameraControl?.startFocusAndMetering(FocusMeteringAction.Builder(point).build())
            }
            true
        }
    }

    /** 시험용 한 줄(1초에 한 번): 영상 크기, 읽은 바코드 수, 읽는 시간, 세워 읽기, 확대. 확대도 여기서 지켜요. */
    private fun showDiag(text: String) {
        if (finished || isDestroyed) return
        ensureZoom()
        // 손전등은 다른 앱에 갔다 오면 카메라가 꺼 버려요. 켜 둔 상태면 다시 켜요.
        if (torchOn && camera?.cameraInfo?.torchState?.value == TorchState.OFF) camera?.cameraControl?.enableTorch(true)
        val state = zoomState()
        val zoom = if (state == null) "" else " · 확대 ×${"%.1f".format(state.zoomRatio)}(최대 ×${"%.0f".format(state.maxZoomRatio)})"
        val saved = savedFrames.get().let { if (it > 0) " · 저장 ${it}장" else "" }
        diag.text = text + zoom + saved + if (zoomNote.isEmpty()) "" else " · $zoomNote"
    }

    /** 카메라 프레임 하나(작업 스레드): 바코드를 읽어 화면 스레드로 넘겨요. */
    internal fun analyze(proxy: ImageProxy) {
        try {
            val engine = engine ?: return
            if (finished) return
            val now = SystemClock.elapsedRealtime() - started
            val t0 = SystemClock.elapsedRealtime()
            val w = proxy.width
            val h = proxy.height
            val rot = proxy.imageInfo.rotationDegrees
            val sideways = rot % 180 != 0
            val uprightW = if (sideways) h else w
            val uprightH = if (sideways) w else h

            // ① 영상 전체를 빠르게(읽은 자리는 바로 선 영상 좌표로 나와요)
            var found = engine.read(proxy, now)
            var sawNumber = hasPhoneNumber(found)
            val fastMs = SystemClock.elapsedRealtime() - t0

            // ② 번호가 없으면 가이드 네모 안을 2배로 키워서(기울었으면 곧게 세우면서)
            val guide = guideView
            val vw = viewWidth
            // 새 폰을 넣고 1초 쉬는 동안에도 읽기는 계속해요(음영이 꺼지지 않게). 창이 떠 있거나 사진을 찍는 동안만 쉬어요.
            if (!sawNumber && !paused && guide != null && vw > 0f && t0 >= hardNextAt) {
                try {
                    val crop = guideToSensor(guide, vw, w, h, rot)
                    val l = floor(crop.l).toInt().coerceIn(0, w)
                    val t = floor(crop.t).toInt().coerceIn(0, h)
                    val cw = ceil(crop.r).toInt().coerceIn(0, w) - l
                    val ch = ceil(crop.b).toInt().coerceIn(0, h) - t
                    if (cw >= 64 && ch >= 64) {
                        val plane = proxy.planes[0]
                        val luma = packRegion(plane.buffer, plane.rowStride, l, t, cw, ch)
                        if (luma.contrast() >= MIN_CONTRAST) {
                            val r = readLabel(luma, maxUp = 2, all = false) { engine.read(it) }
                            // 조각의 점 → 카메라 영상의 점 → 바로 선 영상의 점(자리와 읽는 방향을 같이 옮겨요)
                            val toFrame = uprightPoint(rot, w, h)
                            val extra = r.reads.filter { x -> found.none { it.raw == x.raw } }.map { x ->
                                x.moved { px, py -> toFrame(px + l, py + t) }.copy(tMs = now)
                            }
                            found = found + extra
                            sawNumber = hasPhoneNumber(found)
                            val hardMs = SystemClock.elapsedRealtime() - t0 - fastMs
                            val tilt = if (abs(r.measured) >= 0.3f) " 기울기 ${"%.1f".format(r.measured)}°" else ""
                            lastHard = " · 세워 읽기 ${hardMs}ms(${r.passes.joinToString("·")}$tilt·${engine.mode})"
                            // 무거운 읽기가 영상 읽기를 다 차지하지 않게, 걸린 시간만큼은 쉬어요.
                            // 번호를 읽었으면 쉬지 않아요: 그 라벨이 보이는 동안 계속 읽어야 음영과 "이미 목록에 있어요"가 깜빡이지 않아요.
                            hardNextAt = if (sawNumber) 0L else SystemClock.elapsedRealtime() + max(150L, hardMs)
                        }
                    }
                } catch (e: Throwable) {
                    // ②가 실패해도 ①에서 읽은 것은 그대로 써요. 1초 쉬었다가 다시 해 보고, 이유는 시험용 줄에 보여 줘요.
                    lastHard = " · 세워 읽기 실패(${e.javaClass.simpleName})"
                    hardNextAt = SystemClock.elapsedRealtime() + 1000
                }
            }

            // ③ 네모 코드로만 읽힌 갤럭시 번호(완성본): 그 옆 줄 바코드 자리를 키워서 한 번 더 읽어요. 읽히면 그 번호의 모델 코드(앞 글자)를 알아요.
            //    번호가 같고 검사 글자까지 맞는 줄 바코드만 받아서 번호를 새로 만들지 않아요([rescued]). 영상 한 장에 한 번호만 해요([LineRescue]).
            //    그 줄 바코드 자리가 영상 밖으로 나가 있으면(라벨이 잘림) 해 보지 않아요(횟수만 써 버려요, 완성본 검토 S5).
            if (sawNumber && !paused) {
                rescue.pick(found, now, uprightW, uprightH)?.let { (number, axis) ->
                    var extra = emptyList<RawRead>()
                    try {
                        val plane = proxy.planes[0]
                        val pxPerL = rescuePxPerL(axis.length)
                        val crop = labelCrop(LumaSource(plane.buffer, plane.rowStride, w, h, rot), axis, RESCUE_WINDOW, pxPerL, fixDark = false)
                        extra = rescued(engine.read(crop), axis, number, pxPerL, now)
                    } catch (e: Throwable) {
                        // 다시 읽기가 안 돼도 읽은 번호는 그대로 써요
                    }
                    rescue.tried(number, now, extra.isNotEmpty())
                    found = found + extra
                }
            }

            // 번호의 라벨 사진(사장님: 사진과 일련번호를 같이 보내기). 번호가 처음 읽힌 순간에 한 번 남기고,
            // 그 사진이 가이드 네모 밖에서 찍힌 것이면(라벨이 화면에 막 들어오는 중이라 잘렸을 수 있어요) 네모 안에서 다시 읽혔을 때 한 번 더 남겨요.
            val guideFrame = if (guide != null && vw > 0f) {
                val gk = uprightW / vw
                Box(guide.l * gk, guide.t * gk, guide.r * gk, guide.b * gk)
            } else {
                null
            }
            val shots = ArrayList<Shot>()
            if (sawNumber && !closing && evidenceFails.get() < MAX_EVIDENCE_FAILS) {
                for (number in found.mapNotNull { phoneNumberOf(it.raw, it.format)?.second }.distinct()) {
                    // 그 번호가 든 바코드들(갤럭시는 줄 바코드 둘 + 네모 바코드)을 모두 감싸는 자리
                    val mine = found.filter { phoneNumberOf(it.raw, it.format)?.second == number }
                    val around = mine.map { it.box }.reduce { p, q -> Box(minOf(p.l, q.l), minOf(p.t, q.t), maxOf(p.r, q.r), maxOf(p.b, q.b)) }
                    val inGuide = insideGuide(around, guideFrame, uprightW, uprightH)
                    if (evidence.claim(number, inGuide)) shots += Shot(number, mine, around, inGuide)
                }
            }
            var manualGrab = grabManual
            if (manualGrab) {
                grabManual = false
                // 누른 지 한참 뒤에 온 영상(사진을 찍느라 영상이 멈춰 있던 경우)은 그 라벨이 아닐 수 있어서 쓰지 않아요
                if (t0 - grabManualAt > MANUAL_GRAB_MS) manualGrab = false
            }
            if (shots.isNotEmpty() || manualGrab) {
                try {
                    grabEvidence(proxy, shots, manualGrab, guideFrame, rot, uprightW, uprightH)
                } catch (e: Throwable) {
                    // 사진을 못 남겨도 읽은 번호는 그대로 화면에 알려요. 다음에 읽힐 때 다시 해 봐요.
                    shots.forEach { evidence.release(it.number) }
                }
            }

            // 라벨 글씨(0.0.14): 한 번에 하나만 읽어요. 창이 떠 있거나 마무리하는 중에는 읽지 않아요(1초 쉬는 동안에는 읽어요).
            if (sawNumber && !paused && !closing) {
                try {
                    offerText(proxy, found, rot, uprightW, uprightH)
                } catch (e: Throwable) {
                    // 글씨 읽기가 안 돼도 번호 읽기는 그대로 해요
                }
            }

            // 라벨의 다른 바코드는 보이는데 폰 번호가 안 나오면 "더 가까이"
            val stuck = !paused && closer.feed(now, found.isNotEmpty(), sawNumber)
            val state = when {
                sawNumber -> NUMBER
                stuck -> STUCK
                found.isNotEmpty() -> SEEN
                else -> NOTHING
            }

            // 시험용 저장(0단계 시험 화면에서 연 찍기만): [화면 저장]을 눌렀거나, "더 가까이"가 떠 있을 때(3초에 한 장, 6장까지)
            val manual = saveRequested
            if (manual || (testMode && savePolicy.shouldSave(now, stuck))) {
                saveRequested = false
                val plane = proxy.planes[0]
                val bytes = packRows(plane.buffer, plane.rowStride, w, h)
                photoWorker.execute { saveFrame(bytes, w, h, rot, manual) }
            }

            // 읽은 바코드 자리를 화면 좌표로 바꾸는 배율(미리보기는 폭을 맞춰 왼쪽 위에 붙어 있어요)
            val k = if (vw > 0f) vw / uprightW else 0f
            val aspect = uprightH.toFloat() / uprightW

            if (t0 - lastDiag > 1000) {
                lastDiag = t0
                val again = if (rescue.totalTries > 0) " · 줄 다시 읽기 ${rescue.totalFound}/${rescue.totalTries}" else ""
                val text = "영상 ${w}×${h} · 바코드 ${found.size}개 · 읽기 ${fastMs}ms$lastHard$again"
                // 글씨 읽기 부품이 아직 없으면 가끔 다시 봐요(엔진이 10초 간격으로 봐요). 내려받기가 끝나면 아래 칸이 바뀌어요.
                textQueue?.let { if (it.state != TextState.READY) it.prepare() }
                runOnUiThread {
                    if (abs(aspect - frameAspect) > 0.01f) {
                        frameAspect = aspect
                        placeGuide()
                    }
                    showDiag(text)
                    checkTextState()
                }
            }
            // 읽은 게 있거나, 방금까지 있다가 없어졌거나, 상태가 바뀌었을 때만 화면에 알려요
            if (found.isNotEmpty() || state != lastState || hadFound) {
                lastState = state
                hadFound = found.isNotEmpty()
                val frame = found
                runOnUiThread { onFrame(frame, k, state) }
            }
        } catch (e: Throwable) {
            // 프레임 하나를 못 읽어도(메모리가 모자라도) 다음 프레임을 봐요.
        } finally {
            proxy.close()
        }
    }

    /**
     * 작업 스레드(0.0.14): 이번 영상에 보이는 번호 가운데 라벨 이름이 아직 안 정해졌고 가장 덜 읽은 번호를 골라, 그 라벨 글씨 칸을
     * 바로 세워 잘라 글씨 스레드에 넘겨요(영상을 닫기 전에 불러야 해요). 읽는 중이면 넘기지 않아요(한 번에 하나).
     * 글씨 칸은 [textTarget]으로 정해요(0.1.0 시험5: 갤럭시는 조금 잘린 칸도, 네모 코드로만 읽힌 번호는 네모 코드 자리로 찾은 칸도 읽어요).
     * 칸을 못 정한 번호(줄 칸 가운데가 영상 밖)는 읽지 않고 [textBlocked]에 적어요.
     * 조금 잘린 칸을 읽는 번호는 [textPartial]에 적고, 그 읽기는 따로 세요([LabelTracker.wantsRead], 완성본 검토 S1).
     * 글씨를 읽을 수 없게 보인 때(칸이 잘림·작게 보임)는 [lastOff]에 적어요(후속 검토 C6: 그러다 읽을 수 있게 된 라벨은 그때부터 다시 읽어 본 뒤에야 "가까이"예요).
     * 완성본: 멀어서 라벨이 작게 보이는 갤럭시 번호([MIN_TEXT_L])는 읽지 않고 [textSmall]에 적어요(틀리게 읽은 표가 쌓이지 않게).
     * 마지막 검토 B: 이 셋은 화면에 보여 주는 모양이라, 나아진 모양(칸 가운데까지 밖 → 조금 잘림 → 다 보임, 작게 → 읽을 만하게)은 그렇게 보인 지
     * [OFF_HOLD_MS]가 지나야 적어요([held]. 문턱에 걸친 라벨은 영상마다 모양이 달라서 바로 적으면 번호 표시·안내가 깜빡여요). 읽기는 본 그대로 바로 해요.
     * 이름이 이미 다 나온 번호([namedNumbers])는 가장 나중에 읽고, 가까이 온 번호는 다시 읽어요([LabelTracker.pick]).
     * 엔진이 준비되지 않았으면 준비만 부탁해요.
     */
    private fun offerText(proxy: ImageProxy, found: List<RawRead>, rot: Int, uprightW: Int, uprightH: Int) {
        val q = textQueue ?: return
        if (q.state != TextState.READY) {
            q.prepare()
            return
        }
        val ready = LinkedHashMap<String, Pair<String, TextTarget>>() // 번호 → (브랜드, 글씨 칸)
        val scales = HashMap<String, Float>() // 번호 → 이번 영상에서 본 라벨 크기(번호 바코드 길이, 픽셀)
        val seen = HashSet<String>()
        val now = SystemClock.elapsedRealtime()
        for (r in found) {
            val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
            if (!seen.add(number)) continue
            if (TextWindows.of(brand) == null) continue
            val target = textTarget(found, number, brand, uprightW, uprightH)
            val off = lastOff[number]
            if (target == null) {
                showShape(number, blocked = true)
                lastOff[number] = OffSeen(now, labels.whole(number), now)
                continue
            }
            if (brand == "갤럭시" && target.axis.length < MIN_TEXT_L) {
                showShape(number, small = true)
                lastOff[number] = OffSeen(now, off?.whole ?: 0, now)
                continue
            }
            // 읽을 수 있는 라벨: 읽기는 바로 하고, 나아진 모양은 [OFF_HOLD_MS] 이어져야 화면에 반영해요
            if (target.partial) {
                if (!held(off?.hardAt, now)) showShape(number, partial = true)
                lastOff[number] = OffSeen(now, labels.whole(number), off?.hardAt)
            } else if (!held(off?.at, now)) {
                showShape(number)
            }
            ready[number] = brand to target
            scales[number] = target.axis.length
        }
        if (q.busy) return
        val cut = ready.filterValues { it.second.partial }.keys
        val number = labels.pick(ready.keys.toList(), later = namedNumbers, scales = scales, partial = cut) ?: return
        val (brand, target) = ready.getValue(number)
        val scale = target.axis.length
        val partial = target.partial
        val code = codeOf(found, number) // 번호 바코드의 모델 코드: 라벨 SKU와 어긋나면 그 읽기는 의심 하나
        val plane = proxy.planes[0]
        val crop = labelCrop(LumaSource(plane.buffer, plane.rowStride, proxy.width, proxy.height, rot), target.axis, target.win)
        q.offer(number, crop, target.win) { n, lines ->
            // 글씨 스레드: 표에 넣고 화면 스레드에 알려요(닫힌 뒤에 끝난 읽기는 줄 세우기가 버려요)
            val before = labels.settled(n)
            labels.see(n, parseTarget(brand, n, target, lines, code), lines, scale = scale, partial = partial)
            val changed = labels.settled(n) != before
            runOnUiThread { onLabel(n, changed) }
        }
    }

    /**
     * 작업 스레드: 번호 [number]의 라벨을 화면에 어떤 모양으로 보여 줄지 적어요(글씨 칸이 가운데까지 영상 밖 [blocked], 작게 보임 [small], 조금 잘림 [partial].
     * 셋 다 아니면 다 보이는 라벨). 새 모양을 먼저 적고 옛 모양을 지워서, 화면 스레드가 그 사이에 봐도 "다 보이는 라벨"로 잘못 보지 않아요.
     */
    private fun showShape(number: String, blocked: Boolean = false, small: Boolean = false, partial: Boolean = false) {
        if (blocked) textBlocked += number
        if (small) textSmall += number
        if (partial) textPartial += number
        if (!blocked) textBlocked -= number
        if (!small) textSmall -= number
        if (!partial) textPartial -= number
    }

    /** [at]에 본 (더 나쁜) 모양을 아직 화면에 두는 때인지([OFF_HOLD_MS], 마지막 검토 B). */
    private fun held(at: Long?, now: Long): Boolean = at != null && now - at < OFF_HOLD_MS

    /** 화면 스레드: 번호 [number]의 라벨 글씨를 한 번 읽었어요([changed] = 그 번호의 라벨 이름이 바뀜). 목록의 폰이면 아래 칸을 다시 그려요. */
    private fun onLabel(number: String, changed: Boolean) {
        if (over()) return
        if (phones.items.none { it.number == number || it.original == number }) return
        if (changed) listChanged() // 임시 목록에도 이름을 적어 둬요
        render()
    }

    /** 폰의 라벨 글씨 표 번호: 0.0.13 열쇠와 같은 규칙(잘못 읽힌 것을 고쳤으면 읽힌 번호, 다른 박스로 바꿨으면 고친 번호). */
    private fun labelNumber(p: Phone): String {
        val read = p.original
        return if (read != null && misreadFix(read, p.number, p.brand)) read else p.number
    }

    /** 글씨 읽기 상태(엔진을 못 만들었으면 못 씀). */
    private fun textState(): TextState = textQueue?.state ?: TextState.UNAVAILABLE

    /**
     * 화면 스레드(영상이 오는 동안 1초마다): 글씨 읽기 상태가 바뀌었거나(내려받기가 끝남 등) 마지막 폰의 번호 밑 줄이 달라질 때가 됐으면 아래 칸을 다시 그려요.
     * 마지막 검토 C: 번호 밑 줄은 시간이 지나서도 달라지는데([triedEnough]: 두 번 울린 박스가 읽을 수 있게 된 뒤 6초), 화면에 바코드가 하나도 없으면
     * [onFrame]이 오지 않아서 "라벨 글씨 읽는 중"이 그대로 남아 있었어요.
     */
    private fun checkTextState() {
        if (over()) return
        if (textState() != shownTextState || hintKey(phones.items.lastOrNull()) != shownHint) render()
    }

    /**
     * 화면 스레드: 폰마다 모델 줄과 출처(이름 찾는 순서 전체, [LabelNames.lines]).
     * 완성본: 상품 바코드가 옆 박스 것으로 드러난 박스는 그 상품 바코드를 빼고 봐요([LabelSet.trusted]).
     */
    private fun modelLines(items: List<Phone>, style: LineStyle): Map<String, Pair<ModelLine, String?>> {
        val keys = items.associate { it.number to modelKeys.keysFor(it) }
        return LabelNames.lines(items, labelSet(items, keys), keys, modelBook, style)
    }

    /**
     * 화면 스레드: 이번 목록의 라벨 이름 모음. 표와 어긋난 읽기가 있고 아직 안 정해진 박스에는 같은 상품 바코드의 이름을 옮기지 않아요.
     * 사장님 이름표([modelBook])는 옆 박스의 상품 바코드를 가려낼 때 봐요.
     */
    private fun labelSet(items: List<Phone>, keys: Map<String, Keys?>): LabelSet =
        LabelNames.collect(items, labels, keys, learnedBook, ::labelNumber, modelBook)

    /**
     * 작업 스레드: 이 영상에서 라벨 사진을 잘라 저장 스레드로 넘겨요(영상을 닫기 전에 불러야 해요).
     * [shots] = 이 영상에서 사진을 남길 번호들, [manual] = [직접 넣기]를 누른 순간의 화면도 잡을지,
     * [guideFrame] = 가이드 네모(바로 선 영상 좌표). 사진을 못 만들어도 읽기는 그대로 가요.
     */
    private fun grabEvidence(proxy: ImageProxy, shots: List<Shot>, manual: Boolean, guideFrame: Box?, rot: Int, uprightW: Int, uprightH: Int) {
        val color = EvidenceMaker.colorFrame(proxy)
        try {
            for (shot in shots) {
                var handed = false
                try {
                    val piece = EvidenceMaker.cut(proxy, color, evidenceCrop(shot.around, guideFrame, uprightW, uprightH), rot)
                    if (piece != null) {
                        val file = File(ScanJson.scansDir(this), evidenceName(shot.number, System.currentTimeMillis()))
                        try {
                            photoWorker.execute {
                                if (EvidenceMaker.saveLabel(piece, shot.reads, setOf(shot.number), null, file)) {
                                    evidenceFails.set(0)
                                    if (evidence.put(shot.number, file.absolutePath, shot.inGuide)) ui.post(evidenceSaved)
                                } else {
                                    evidence.release(shot.number)
                                    noteEvidenceFailure()
                                }
                            }
                            handed = true
                        } catch (e: RejectedExecutionException) {
                            piece.bitmap.recycle() // 화면이 닫히는 중이에요
                        }
                    }
                } catch (e: Throwable) {
                    // 이 번호의 사진만 포기해요
                }
                if (!handed) evidence.release(shot.number) // 다음에 읽힐 때 다시 해 봐요
            }
            if (manual) {
                val spot = guideFrame ?: Box(0f, uprightH * 0.3f, uprightW.toFloat(), uprightH * 0.6f)
                val piece = EvidenceMaker.cut(proxy, color, evidenceCrop(spot, guideFrame, uprightW, uprightH), rot)
                runOnUiThread { keepManualShot(piece) }
            }
        } finally {
            color?.recycle()
        }
    }

    /** 저장 스레드: 라벨 사진 저장이 잇달아 실패하면(저장 공간 부족) 더 시도하지 않고 한 번만 알려요. 번호 읽기는 그대로예요. */
    private fun noteEvidenceFailure() {
        if (evidenceFails.incrementAndGet() != MAX_EVIDENCE_FAILS) return
        runOnUiThread {
            if (!finished && !isDestroyed) showMessage("라벨 사진을 저장하지 못해요(저장 공간을 확인해 주세요). 번호는 계속 읽어요", 6000)
        }
    }

    /** 화면 스레드: [직접 넣기] 창이 떠 있는 동안 그 순간의 화면 조각을 들고 있어요. */
    private fun keepManualShot(piece: EvidencePiece?) {
        if (piece == null) return
        if (!manualOpen || finished || isDestroyed) {
            piece.bitmap.recycle()
            return
        }
        manualShot?.bitmap?.recycle()
        manualShot = piece
    }

    /**
     * 직접 넣은 번호에 그 순간의 화면을 붙여요(안 읽히는 라벨도 사진과 같이 보낼 수 있게). 바코드로 읽힌 사진이 이미 있는 번호면 그 사진을 그대로 둬요.
     * 그때도 이 화면은 저장해 둬요: 잘못 넣은 번호라 고치면 이 박스의 사진이 있어야 해요([manualPhotos]).
     */
    private fun saveManualShot(p: Phone) {
        val piece = manualShot
        manualShot = null
        val file = File(ScanJson.scansDir(this), evidenceName(p.number, System.currentTimeMillis()))
        try {
            photoWorker.execute {
                val saved = piece != null && EvidenceMaker.saveLabel(piece, emptyList(), null, "직접 넣음 · ${p.brand} ${p.number}", file)
                if (saved) manualPhotos[p] = file.absolutePath
                putManual(p.number, file.takeIf { saved })
            }
        } catch (e: RejectedExecutionException) {
            piece?.bitmap?.recycle()
        }
    }

    /**
     * 직접 넣은 폰([from])의 번호를 고쳐 [p]가 됐을 때: 넣은 순간에 찍은 그 박스의 사진은 그대로 두고, 아래에 "고쳐 넣음 · 고친 번호"를 한 줄 더 적은
     * 새 사진을 고친 번호에 붙여요. 손으로 넣은 번호는 라벨 사진이 있어야 입고가 등록돼서 사진을 버리면 안 돼요(최종 점검 APPSCAN-1).
     * 앞 사진이 아직 저장 중일 수 있어서 저장 스레드에서 찾아요(맡긴 순서대로 하나씩 해요). 고친 번호에 바코드로 읽힌 사진이 있으면 그 사진을 그대로 둬요.
     * 읽힌 번호를 고친 폰([manualPhotos]에 없어요)은 처음 읽힌 번호의 사진을 그대로 써요([resultJson]). 고친 번호에 남은 앞 화면만 빼요([putManual]).
     */
    private fun restampManualShot(from: Phone, p: Phone) {
        if (from.number == p.number) return
        val file = File(ScanJson.scansDir(this), evidenceName(p.number, System.currentTimeMillis()))
        try {
            photoWorker.execute {
                val old = manualPhotos[from]
                if (old != null) {
                    manualPhotos[p] = old // 또 고쳐도 넣은 순간의 사진에서 만들어요
                    if (evidence.pathOf(p.number) == old) return@execute // 처음 넣은 번호로 되돌렸어요(그 사진이 그대로 있어요)
                }
                val picture = old?.let { PhotoDecoder.preview(File(it), 1600) }
                val saved = picture != null && EvidenceMaker.saveLabel(EvidencePiece(picture, 0f, 0f), emptyList(), null, "고쳐 넣음 · ${p.brand} ${p.number}", file)
                putManual(p.number, file.takeIf { saved })
            }
        } catch (e: RejectedExecutionException) {
            // 화면이 닫히는 중이에요
        }
    }

    /**
     * 저장 스레드: 손으로 넣거나 고친 번호에 이 박스의 사진([file])을 붙여요. 없으면(null) 앞서 그 번호를 넣었던 다른 박스의 화면이 남지 않게 빼요:
     * 화면을 못 잡았거나 저장하지 못한 박스는 사진 없음이 맞아요(등록할 때 다시 찍으라고 알려 줘요).
     */
    private fun putManual(number: String, file: File?) {
        val changed = if (file != null) evidence.put(number, file.absolutePath, manual = true) else evidence.dropManual(number)
        if (changed) ui.post(evidenceSaved)
    }

    private fun dropManualShot() {
        manualOpen = false
        grabManual = false
        manualShot?.bitmap?.recycle()
        manualShot = null
    }

    /**
     * 영상(밝기만, 흑백)을 바로 세워서 JPEG로 저장해요(사진 작업 스레드). 앱 보고서에 넣고,
     * [화면 저장]을 누른 것([manual])만 안드로이드 10 이상이면 사진첩 "Pictures/굳폰재고 시험"에도 넣어서 사장님이 바로 올릴 수 있게 해요.
     * 저절로 남긴 영상은 앱 안(scans)에만 둬요(7일 뒤 지워져요. 사진첩에 넣으면 앱이 지우지 못해요).
     */
    private fun saveFrame(luma: ByteArray, w: Int, h: Int, rotation: Int, manual: Boolean) {
        var inGallery = false
        try {
            val px = IntArray(w * h)
            for (i in px.indices) {
                val v = luma[i].toInt() and 0xFF
                px[i] = (0xFF shl 24) or (v shl 16) or (v shl 8) or v
            }
            var bmp = Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
            if (rotation % 360 != 0) {
                val turned = Bitmap.createBitmap(bmp, 0, 0, w, h, Matrix().apply { postRotate(rotation.toFloat()) }, false)
                bmp.recycle()
                bmp = turned
            }
            val name = "frame-${System.currentTimeMillis()}.jpg"
            val file = File(ScanJson.scansDir(this), name)
            file.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 92, it) }
            bmp.recycle()
            if (manual && Build.VERSION.SDK_INT >= 29) {
                // 사진첩에 넣기가 실패해도(저장 공간 부족 등) 앱 안에 저장한 것은 살려요: 보고서로는 보내져요.
                var uri: android.net.Uri? = null
                try {
                    val values = ContentValues().apply {
                        put(MediaStore.Images.Media.DISPLAY_NAME, name)
                        put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                        put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/굳폰재고 시험")
                        put(MediaStore.Images.Media.IS_PENDING, 1)
                    }
                    uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                    if (uri != null) {
                        contentResolver.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } }
                        contentResolver.update(uri, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
                        inGallery = true
                    }
                } catch (e: Exception) {
                    uri?.let { try { contentResolver.delete(it, null, null) } catch (_: Exception) {} }
                }
            }
            savedFrames.incrementAndGet()
            runOnUiThread {
                if (finished) return@runOnUiThread
                photos += file.absolutePath
                if (manual) {
                    val where = if (inGallery) "사진첩 '굳폰재고 시험'에 저장했어요. 이 사진을 보내 주세요" else "저장했어요. [완료] → [결과 보내기]로 같이 보내져요"
                    Toast.makeText(this, where, Toast.LENGTH_LONG).show()
                }
            }
        } catch (e: Throwable) {
            // 시험용 저장이라 실패해도 읽기는 계속해요.
            if (manual) runOnUiThread { if (!finished) Toast.makeText(this, "화면을 저장하지 못했어요", Toast.LENGTH_SHORT).show() }
        }
    }

    private val statusTick = Runnable { refreshStatus() }

    /** 기다리는 폰([waiting])의 시간이 다 되면 아래 칸을 다시 그려서 신호를 봐요([render]). 예약은 하나만 둬요. */
    private val doneTick = Runnable { if (!over()) render() }

    /** 네모 아래 안내를 잠깐([holdMs]) 바꿔요(사진 읽기 결과 등). */
    private fun showMessage(text: String, holdMs: Long = 4000) {
        message = text
        messageUntil = SystemClock.elapsedRealtime() + holdMs
        refreshStatus()
    }

    /** 네모 아래 안내 한 줄: 방금 읽음 > 잠깐 보여 줄 말 > 지금 상태. */
    private fun refreshStatus() {
        if (finished || isDestroyed) return
        val now = SystemClock.elapsedRealtime()
        when {
            now < okUntil -> guideLayer.setStatus(okText, okColour)
            now < messageUntil -> guideLayer.setStatus(message, GuideOverlay.WHITE)
            draftFailing -> guideLayer.setStatus(UNSAVED_TEXT, GuideOverlay.YELLOW)
            uiState == STUCK -> guideLayer.setStatus(CLOSER_TEXT, GuideOverlay.YELLOW)
            uiState == NUMBER -> numberStatus()
            uiState == SEEN -> guideLayer.setStatus(SEEN_TEXT, GuideOverlay.WHITE)
            else -> guideLayer.setStatus(IDLE_TEXT, GuideOverlay.WHITE)
        }
        // 잠깐 보여 주는 말(✔ 번호, 사진 결과)은 때가 되면 내려요. 예약은 하나만 둬요(영상이 안 와도 내려가게).
        guideLayer.removeCallbacks(statusTick)
        val next = minOf(if (okUntil > now) okUntil else Long.MAX_VALUE, if (messageUntil > now) messageUntil else Long.MAX_VALUE)
        if (next != Long.MAX_VALUE) guideLayer.postDelayed(statusTick, next - now + 30)
    }

    /**
     * 번호가 읽힌 화면의 안내(완성본): 화면의 번호 표시를 보고 무엇을 하면 되는지 알려요. 노랑 "가까이" 박스가 있으면 더 가까이,
     * 파랑 "읽는 중" 박스가 있으면 초록이 될 때까지 기다리라고, 노랑 "라벨 잘림" 박스만 남았으면 라벨이 다 보이게 비추라고 해요
     * (훑는 동안 화면 가장자리의 박스는 늘 잘려 보여서 맨 나중이에요).
     */
    private fun numberStatus() {
        val closer = guideLayer.count(MarkKind.CLOSER)
        val pending = guideLayer.count(MarkKind.PENDING)
        val cut = guideLayer.count(MarkKind.CUT)
        when {
            closer > 0 -> guideLayer.setStatus(closerText(closer), GuideOverlay.YELLOW)
            pending > 0 -> guideLayer.setStatus(READING_TEXT, GuideOverlay.WHITE)
            cut > 0 -> guideLayer.setStatus(cutText(cut), GuideOverlay.YELLOW)
            else -> guideLayer.setStatus(SEEN_TEXT, GuideOverlay.WHITE)
        }
    }

    /**
     * 화면 스레드: 읽은 바코드를 기록하고, 새 폰 번호면 목록에 넣어요. '삑' + 진동은 넣는 순간이 아니라 그 폰이 끝났을 때예요
     * (사장님 제안: 이름이 나오면 한 번, [DONE_WAIT_MS] 안에 안 나오면 짧게 두 번, 글씨 읽기를 못 쓰면 바로. [render]가 [doneSignal]로 봐요).
     */
    internal fun onFrame(found: List<RawRead>, k: Float, state: Int) {
        // [완료]를 누른 뒤 늦게 온 결과는 버려요(닫힌 화면에서 소리를 내다 앱이 꺼지지 않게). 목록을 이미 건넨 화면도 마찬가지예요.
        if (over()) return
        uiState = state
        // 모델 열쇠 표(1초 쉬는 동안에도 모아요). 목록에 있는 폰의 열쇠가 바뀌면 아래 칸과 임시 목록을 다시 써요.
        val keysChanged = modelKeys.see(found, FRAME_WEIGHT)
        // 보고서용 원문: 같은 값은 한 번만(잠깐 안 보였다가 다시 나오면 다시)
        val fresh = filter.feed(found.map { it.raw })
        reads += found.filter { it.raw in fresh }
        val now = SystemClock.elapsedRealtime()
        if (!paused && now >= pauseUntil) {
            // 폰 번호는 프레임마다 확인해요(목록이 같은 번호를 막아 줘요). 한 번에 한 대만 넣어서 하나씩 확인하게 해요.
            var known: Phone? = null
            var unfinished = false // 이번 영상의 목록에 있는 박스 가운데 이름이 아직 다 안 나온 것이 있어요(완성본)
            val textReady = textState() == TextState.READY
            for (r in found) {
                val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
                if (phones.addScanned(brand, number, "자동", r.raw, r.format)) {
                    listChanged()
                    pauseUntil = now + CONFIRM_PAUSE_MS
                    // 울리지 않고 기다려요(앞 폰들과 함께: 모두 이름이 나오거나, 이 폰을 넣은 뒤 6초). 시간이 다 되면 doneTick이 다시 그려요
                    waiting.add(number, now)
                    guideLayer.removeCallbacks(doneTick)
                    guideLayer.postDelayed(doneTick, DONE_WAIT_MS + 30)
                    render(flash = true)
                    // 완성본 검토 S3: 초록 "✔ 번호"는 번호 표시처럼 이름이 다 나온 박스만이에요([render]가 방금 본 [namedNumbers]).
                    // 아직이면 흰 글씨로 번호를 읽었다고만 알려요(곧 "라벨 글씨 읽는 중"으로 바뀌어요). 글씨 읽기를 못 쓰면 기다려도 소용없어서 초록이에요
                    val complete = !textReady || number in namedNumbers
                    okText = if (complete) "✔ $brand $number" else "번호 읽음 · $brand $number"
                    okColour = if (complete) GuideOverlay.GREEN else GuideOverlay.WHITE
                    okUntil = now + 1500
                    known = null
                    break
                }
                val listed = phones.items.firstOrNull { it.number == number }
                if (listed != null && textReady && number !in namedNumbers) unfinished = true
                known = known ?: listed
                if (known == null && phones.isRemoved(number)) {
                    // 지운 번호는 다시 비춰도 안 들어가요. "읽는 중"으로 보이면 안 읽히는 줄 알아요.
                    okText = "지운 번호예요($number) · 넣으려면 [직접 넣기]"
                    okColour = GuideOverlay.GREEN
                    okUntil = now + 1200
                }
            }
            // 이미 넣은 박스를 다시 비추면 그렇다고 알려 줘요(안 읽히는 줄 알고 계속 비추지 않게).
            // 완성본: 이름이 아직 다 안 나온 박스가 있으면 이 말 대신 무엇을 하면 되는지([numberStatus])를 보여요(진동 올 때까지 대고 있는 중이에요).
            known?.takeIf { !unfinished }?.let {
                okText = "이미 목록에 있어요 · ${it.brand} ${it.number}"
                okColour = GuideOverlay.GREEN
                okUntil = now + 1200
            }
        }
        if (touchesList(keysChanged)) {
            listChanged()
            render()
        } else if (hintKey(phones.items.lastOrNull()) != shownHint) {
            // 후속 검토 X1: 마지막 폰의 라벨이 보이는 모양이 바뀌었으면 번호 밑 줄도 다시 그려요(번호 표시·네모 아래 안내와 다른 말을 하지 않게)
            render()
        }
        // 읽힌 바코드에 음영(사장님 제안): 여러 박스를 비출 때 어느 것이 읽혔는지 바로 보이게.
        // 폰 번호는 이름이 다 나왔으면 초록 + "✔ 번호"(완성본: 아직이면 파랑 "읽는 중", 노랑 "가까이"·"라벨 잘림", [numberMark]),
        // 지운 번호는 회색, 번호가 아닌 바코드(IMEI 등)는 흰 테두리만.
        if (k > 0f && !guideLayer.isFrozen) {
            val ready = textState() == TextState.READY
            guideLayer.see(
                found.map { r ->
                    val number = phoneNumberOf(r.raw, r.format)?.second
                    val kind = if (number == null) {
                        MarkKind.OTHER
                    } else {
                        val closer = number in textSmall || triedEnough(number)
                        numberMark(
                            removed = phones.isRemoved(number),
                            textReady = ready,
                            named = number in namedNumbers,
                            // 완성본 검토 S1: 조금 잘린 채 읽는 박스가 안 정해지면 "가까이"가 아니라 "라벨 잘림"이에요(더 가까이 대면 더 잘려요)
                            cut = number in textBlocked || (closer && number in textPartial),
                            closer = closer,
                            listed = phones.items.any { it.number == number },
                        )
                    }
                    Seen(r.raw, Box(r.box.l * k, r.box.t * k, r.box.r * k, r.box.b * k), kind, number ?: "")
                },
            )
        }
        refreshStatus()
    }

    private fun render(flash: Boolean = false) {
        val items = phones.items
        val last = items.lastOrNull()
        val textState = textState()
        shownTextState = textState
        val lines = modelLines(items, LineStyle.LIVE)
        // 완성본: 이름이 다 나온 번호들(초록 표시, 글씨 읽는 차례). 고친 폰은 읽힌 번호도 같이 넣어요
        namedNumbers = HashSet<String>().apply {
            for (p in items) {
                if (!LabelNames.complete(lines.getValue(p.number))) continue
                add(p.number)
                p.original?.let { add(it) }
            }
        }
        // 끝 신호([doneCheck]). 마지막 폰이 아닌 앞 박스가 아직 이름이 없으면 아래 칸에 그렇다고 보여요(진동 올 때까지 대고 있게)
        val othersUnnamed = doneCheck(items, lines, textState).count { it != last?.number }
        shownHint = hintKey(last) // 끝 신호를 본 뒤에 적어요(두 번 울린 폰은 번호 밑 줄이 달라져요)
        // 글씨 읽기를 못 쓰는 동안(부품 내려받는 중, 플레이 서비스가 없는 폰)에는 그렇다고 한 줄 보여요
        textNote.text = when (textState) {
            TextState.PREPARING -> TEXT_PREPARING
            TextState.NEEDS_INTERNET -> TEXT_NEEDS_INTERNET
            TextState.UNAVAILABLE -> TEXT_UNAVAILABLE
            TextState.READY -> if (othersUnnamed > 0) waitingNote(othersUnnamed) else ""
        }
        textNote.visibility = if (textNote.text.isEmpty()) View.GONE else View.VISIBLE
        if (last == null) {
            latestNumber.text = "아직 없어요"
            latestHow.text = "라벨을 네모 안에 맞추면 여기에 번호가 나와요"
            latestHow.setTypeface(null, Typeface.NORMAL)
            latestHow.setTextColor(MUTED)
            latestActions.visibility = View.GONE
        } else {
            latestNumber.text = "${last.brand} ${last.number}"
            // 번호 밑 줄: 모델 이름 + 어디서 왔는지(진한 글씨), 아니면 무엇을 하면 되는지. 직접 넣거나 고친 폰은 그렇다고 하고 이름만 붙여요.
            // 이름 찾는 순서(0.0.14): 자기 라벨 → 이름표의 상품 바코드 → 같은 상품 바코드 박스 → 이름표의 모델 코드 → 같은 모델 코드 박스.
            val line = lines.getValue(last.number)
            val (model, source) = line
            val named = model.state == ModelState.NAMED
            val complete = LabelNames.complete(line)
            // 완성본: 이름이 덜 나온 박스(네모 코드로 모델만 알거나, 색이 둘일 수 있는 모델 코드라 색이 빠진 이름)는 아는 데까지 보여 주고
            // 무엇을 하면 나머지가 나오는지 알려요([moreHint]. 글씨 읽기를 못 쓰면 어디서 온 이름인지만)
            val name = if (named && !complete && textState == TextState.READY) "${model.text} · ${moreHint(last, model)}" else model.text + (source?.let { " · $it" } ?: "")
            latestHow.text = when (last.source) {
                "직접" -> "직접 넣었어요" + (if (named) " · $name" else "")
                "고침" -> "고쳤어요 (읽힌 번호 ${last.original})" + (if (named) " · $name" else "")
                else -> when {
                    named -> name
                    // 이름이 아직 없으면: 글씨를 읽는 중, 아니면 라벨 글씨가 보이게 비춰 달라고.
                    // 글씨 읽기를 못 쓰거나 30번 읽어도 안 정해졌으면(그만 읽어요) 0.0.13 안내(설계 점검 1.9)
                    textState == TextState.READY && !labels.givenUp(labelNumber(last)) -> readingText(last)
                    else -> model.text
                }
            }
            latestHow.setTypeface(null, if (complete) Typeface.BOLD else Typeface.NORMAL)
            latestHow.setTextColor(if (named) INK else MUTED)
            latestActions.visibility = View.VISIBLE
        }
        summary.text = "${items.size}대 · 아이폰 ${phones.count("아이폰")} · 갤럭시 ${phones.count("갤럭시")}"
        listButton.isEnabled = items.isNotEmpty()
        if (flash) {
            latestNumber.setBackgroundColor(FLASH)
            latestNumber.postDelayed({ latestNumber.setBackgroundColor(Color.TRANSPARENT) }, 600)
        }
    }

    /**
     * 이름이 덜 나온 박스의 번호 밑 줄 끝에 붙이는 말(완성본 검토 S2·S4): 색이 빠진 이름이면 색, 모델만 알면 색·용량을 어떻게 하면 읽는지.
     * 그 박스의 라벨 글씨 칸이 화면 밖으로 나가 있으면([textBlocked]·[textPartial]) "더 가까이"가 아니라 라벨이 다 보이게 비추라고 해요.
     * 아래 칸을 그릴 때([render]) 정해요. 그 박스의 라벨이 보이는 모양이 바뀌면 다시 그려요([hintKey], 후속 검토 X1).
     */
    private fun moreHint(p: Phone, line: ModelLine): String {
        val n = labelNumber(p)
        val cut = n in textBlocked || n in textPartial
        return when {
            line.colourMissing -> if (cut) COLOUR_CUT_HINT else COLOUR_HINT
            else -> if (cut) MODEL_ONLY_CUT_HINT else MODEL_ONLY_HINT
        }
    }

    /**
     * 화면 스레드: "끝" 신호를 기다리는 폰들([waiting])을 보고 울려요([render]가 부르고, 폰마다 이름이 다 나왔는지는 [lines]로 봐요.
     * 완성본: 네모 코드로 모델만 아는 것, 색이 둘일 수 있는 모델 코드라 색이 빠진 것은 다 나온 것이 아니에요, [LabelNames.complete]).
     * 모두 이름이 나오면 '삑' + 진동 한 번([signal]), 마지막으로 넣은 뒤 [DONE_WAIT_MS]가 지나면 짧은 진동 두 번([signalNoName])이고
     * 이름이 없는 폰들을 [noName]에 적어요. 지우거나 고친 폰은 조용히 빠져요. 아직 기다리면 이름이 없는 번호들을 돌려줘요(아래 칸 안내).
     */
    private fun doneCheck(items: List<Phone>, lines: Map<String, Pair<ModelLine, String?>>, textState: TextState): List<String> {
        val auto = items.filter { it.source == "자동" }.associateBy { it.number }
        val check = waiting.check(
            { n -> auto[n]?.let { p -> lines[p.number]?.let { LabelNames.complete(it) } ?: false } },
            textState == TextState.READY,
            SystemClock.elapsedRealtime(),
        )
        when (check.done) {
            Done.WAIT -> return check.unnamed
            Done.NAMED -> signal()
            Done.NO_NAME -> {
                noName += check.unnamed
                signalNoName()
            }
        }
        guideLayer.removeCallbacks(doneTick)
        return emptyList()
    }

    /**
     * 이름이 아직 없는 폰의 번호 밑 줄(글씨 읽기를 쓸 수 있을 때): 읽는 중이면 "라벨 글씨 읽는 중".
     * 글씨 칸이 영상 밖이거나 방향을 몰라 못 읽고 있거나, 읽을 만큼 읽어도 안 정해졌으면([triedEnough]: [TEXT_HINT_AFTER]번 읽었거나
     * [DONE_WAIT_MS]를 기다려서 짧게 두 번 울렸어요) 라벨 글씨가 보이게 비춰 달라고 해요.
     */
    private fun readingText(p: Phone): String {
        val n = labelNumber(p)
        return when {
            n in textBlocked -> TEXT_SHOW_LABEL
            n in textSmall -> TEXT_COME_CLOSER // 완성본: 멀어서 글씨를 안 읽고 있어요
            triedEnough(n, p.number) -> TEXT_SHOW_LABEL
            else -> TEXT_READING
        }
    }

    /**
     * 번호 [n]의 라벨 글씨를 읽을 만큼 읽어 봤는지(화면 스레드. 번호 표시의 노랑과 번호 밑 줄이 같이 봐요). [listed] = 목록의 번호(고친 폰은 [n]과 달라요).
     * [TEXT_HINT_AFTER]번 읽어도 안 정해졌거나, [DONE_WAIT_MS]를 기다려도 이름이 안 나와서 짧게 두 번 울렸으면([noName]) 읽을 만큼 읽은 것이에요.
     * 후속 검토 C6: 라벨 글씨를 읽을 수 없게 보이다가([lastOff]: 칸이 잘림·작게 보임) 읽을 수 있게 된 박스는 그때부터 다시 봐요. 잘린 채 읽은 횟수나
     * 못 읽는 채로 기다린 시간으로 "가까이"라고 하면, 너무 가까이 댔다가 물러난 사람이 다시 다가가서 라벨이 또 잘리고, 멀리 있다가 다가와서 이제 막 읽기 시작한
     * 박스에도 계속 "가까이"예요. 그래서 그런 박스는 다 보이는 라벨을 [TEXT_HINT_AFTER]번 읽었거나(잘려 보인 마지막 때부터), 더 읽지 않는 박스이거나
     * ([LabelTracker.wantsRead]: 읽을 만큼 읽어서 그만 읽는 박스, 그리고 마지막 검토 A: 라벨은 정해졌는데 그 이름을 못 쓰는 박스가 확인 읽기까지 다 썼을 때.
     * 더 읽지 않는데 "읽는 중"이라고 하지 않아요), 두 번 울린 박스가 읽을 수 있게 된 뒤로 [DONE_WAIT_MS]가 지났을 때만이에요.
     * 지금 조금 잘려 보이는 박스([textPartial])는 잘린 읽기까지 세요(완성본 검토 S1).
     */
    private fun triedEnough(n: String, listed: String = n): Boolean {
        val waited = listed in noName
        if (n in textPartial) return waited || labels.attempts(n) >= TEXT_HINT_AFTER
        val off = lastOff[n] ?: return waited || labels.attempts(n) >= TEXT_HINT_AFTER
        return labels.whole(n) - off.whole >= TEXT_HINT_AFTER || !labels.wantsRead(n) ||
            (waited && SystemClock.elapsedRealtime() - off.at >= DONE_WAIT_MS)
    }

    /**
     * 마지막 폰의 번호 밑 줄이 달라지는 것들(화면 스레드, 후속 검토 X1): 그 라벨 글씨 칸이 화면 밖인지·조금 잘렸는지·작게 보이는지, 읽을 만큼 읽어 봤는지.
     * 번호 표시와 네모 아래 안내는 영상마다 다시 보는데 아래 칸은 글씨를 읽었을 때만 다시 그려서, 그 사이에는 서로 다른 말을 했어요.
     */
    private fun hintKey(p: Phone?): Int {
        p ?: return 0
        val n = labelNumber(p)
        return (if (n in textBlocked) 1 else 0) or (if (n in textPartial) 2 else 0) or (if (n in textSmall) 4 else 0) or
            (if (triedEnough(n, p.number)) 8 else 0)
    }

    /** [목록]: 읽은 폰 전체(최근 것이 위). 줄을 누르면 고치기, ✕는 지우기. */
    private fun showList() {
        if (phones.size == 0) return
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(8), 0)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("읽은 폰 ${phones.size}대")
            // 이 화면의 창은 어두운 바탕이라, 짙은 글씨(INK · MUTED)가 보이게 흰 바탕을 깔아요(설치 전 최종 점검 ANDREAL-4).
            // 오른쪽 막대의 색은 테마에서 와요: 화면의 어두운 테마에서는 흰 막대라 흰 바탕에서 안 보여서, 이 칸만 밝은 테마로 만들어요
            .setView(ScrollView(ContextThemeWrapper(this, androidx.appcompat.R.style.Theme_AppCompat_Light)).apply { setBackgroundColor(Color.WHITE); addView(box) })
            .setPositiveButton("닫기", null)
            .create()
        val items = phones.items
        val lines = modelLines(items, LineStyle.SHORT)
        for (i in items.indices.reversed()) box.addView(row(i, items[i], lines.getValue(items[i].number).first.text) { dialog.dismiss() })
        hold(true)
        dialog.setOnDismissListener { hold(false) }
        dialog.show()
    }

    /**
     * 목록 한 줄: 번호(그 밑에 모델과 어느 바코드에서 읽었는지), 어떻게 들어왔는지, ✕. 누르면 고치기. [close]는 목록 창을 닫아요.
     * [model] = 그 폰의 모델 줄(0.0.14: 라벨 이름까지 본 것, [modelLines]). 짧은 줄이라 어디서 왔는지는 안 붙여요.
     */
    private fun row(index: Int, p: Phone, model: String, close: () -> Unit): View = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(6), 0, dp(6))
        addView(label("${index + 1}", 13f, MUTED).apply { minWidth = dp(28) })
        val under = if (p.raw != null) "$model · ${p.raw}에서 읽음" else model
        val middle = LinearLayout(this@LiveScanActivity).apply {
            orientation = LinearLayout.VERTICAL
            addView(label("${p.brand} ${p.number}", 17f, INK, bold = true))
            addView(label(under, 12f, MUTED))
        }
        addView(middle, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        addView(label(p.source, 13f, MUTED).apply { setPadding(dp(8), 0, dp(8), 0) })
        addView(label("✕", 18f, MUTED).apply {
            setPadding(dp(12), dp(4), dp(12), dp(4))
            setOnClickListener {
                close()
                confirmDelete(index)
            }
        })
        setOnClickListener {
            close()
            editAt(index)
        }
    }

    /** 번호를 넣는 창. 저장하면 [onSave]가 null(성공) 또는 이유를 돌려줘요. 창이 떠 있는 동안은 읽기를 멈춰요. */
    private fun askNumber(title: String, initial: String, onClose: () -> Unit = {}, onSave: (String) -> String?) {
        val input = EditText(this).apply {
            setText(initial)
            setSelection(initial.length)
            hint = "아이폰 10자리 · 갤럭시 7자리"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        }
        val box = FrameLayout(this).apply {
            setPadding(dp(20), dp(8), dp(20), 0)
            addView(input)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle(title)
            .setView(box)
            .setPositiveButton("저장", null)
            .setNegativeButton("취소", null)
            .create()
        hold(true)
        dialog.setOnDismissListener {
            hold(false)
            onClose()
        }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val error = onSave(input.text.toString())
                if (error == null) {
                    dialog.dismiss()
                    render()
                } else {
                    input.error = error
                }
            }
        }
        dialog.show()
    }

    private fun editAt(index: Int) {
        val p = phones.items.getOrNull(index) ?: return
        askNumber("폰클 번호 고치기", p.number) { text ->
            // 읽힌 번호를 고쳤으면 처음 읽힌 번호의 라벨 사진이 그대로 나가요(그 박스의 사진이고, 보내는 글에 "읽힌 번호 …"가 같이 나가요). 고친 번호로 옮겨
            // 붙이지는 않아요: 되돌리거나 지운 뒤 그 번호를 다른 박스에 넣으면 앞 박스의 사진이 남아요.
            // 직접 넣은 번호의 사진은 띠에 "직접 넣음 · 고치기 전 번호"만 적혀 있어서, 고친 번호를 더 적은 사진을 새로 만들어 붙여요(넣은 순간에 찍은 그 박스의 사진으로).
            phones.edit(index, text).also { error ->
                if (error == null) phones.items.getOrNull(index)?.let { restampManualShot(p, it) }
                if (error == null) listChanged()
            }
        }
    }

    private fun addByHand() {
        // 누른 순간의 화면(네모 안)을 잡아 둬요. 번호를 넣으면 그 번호의 사진으로 저장하고, 취소하면 버려요.
        dropManualShot()
        manualOpen = true
        grabManualAt = SystemClock.elapsedRealtime()
        grabManual = true
        askNumber("폰클 번호 직접 넣기", "", onClose = { dropManualShot() }) { text ->
            phones.addManual(text).also { error ->
                if (error == null) {
                    phones.items.lastOrNull()?.let { saveManualShot(it) }
                    listChanged()
                }
            }
        }
    }

    private fun confirmDelete(index: Int) {
        val p = phones.items.getOrNull(index) ?: return
        hold(true)
        AlertDialog.Builder(this)
            .setMessage("${p.brand} ${p.number}을(를) 목록에서 지울까요?\n지운 번호는 다시 비춰도 자동으로 안 들어가요(직접 넣기는 돼요).")
            .setPositiveButton("지우기") { _, _ ->
                phones.delete(index)
                listChanged()
                render()
            }
            .setNegativeButton("취소", null)
            .setOnDismissListener { hold(false) }
            .show()
    }

    /**
     * [사진으로 읽기]: 고화질 사진 한 장에서 번호를 모두 찾아 같은 목록에 넣어요(쌓인 박스, 잘 안 읽히는 라벨).
     * 사진 기능은 이때만 켜요: 분석을 잠깐 끄고 → 사진 기능 켜고 → 찍고 → 다시 분석(화면은 계속 보여요).
     */
    private fun takeSnapshot() {
        val p = provider ?: return
        val analysis = analysisCase ?: return
        if (capture != null) return
        // 앞에 찍은 사진을 보여 주는 중이면 닫고 시작해요(멈춤이 두 번 겹치지 않게).
        guideLayer.removeCallbacks(endFreeze)
        endFreeze.run()
        shoot.isEnabled = false
        snapshotBusy = true
        hold(true)
        showMessage("사진 찍는 중… 폰을 움직이지 마세요", WORKING_MS)
        val ic = ImageCapture.Builder()
            .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
            .setResolutionSelector(
                ResolutionSelector.Builder()
                    .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                    .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY).build(),
            )
            .setTargetRotation(rotation)
            .build()
        try {
            p.unbind(analysis)
            p.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, ic)
        } catch (e: Exception) {
            capture = ic
            restoreAnalysis()
            shoot.isEnabled = true
            snapshotBusy = false
            hold(false)
            showMessage("사진 기능을 켜지 못했어요: ${e.message}")
            return
        }
        capture = ic
        val file = File(ScanJson.scansDir(this), "photo-${System.currentTimeMillis()}.jpg")
        ic.takePicture(
            ImageCapture.OutputFileOptions.Builder(file).build(),
            photoWorker,
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                    runOnUiThread {
                        restoreAnalysis()
                        if (!finished) showMessage("사진에서 찾는 중… 잠시만요", WORKING_MS)
                    }
                    photoSaved(file)
                }

                override fun onError(e: ImageCaptureException) {
                    runOnUiThread {
                        restoreAnalysis()
                        onSnapshot(null, file, null)
                    }
                }
            },
        )
    }

    /**
     * 사진 스레드: [사진으로 읽기]로 찍은 사진을 읽어 화면 스레드에 넘겨요. 바코드를 읽고, 읽힌 번호들의 라벨 글씨를 읽고(0.0.14,
     * 번호를 목록에 넣기 전에 이름이 정해지게), 화면에 띄울 그림을 만들어요.
     */
    internal fun photoSaved(file: File) {
        val result = try { photoDecoder(file) } catch (e: Throwable) { null }
        // [완료]를 눌렀으면 라벨 글씨는 읽지 않아요: 닫기 전에 이 사진을 기다리는 시간을 글씨 읽기로 쓰지 않게(최종 검토 A2)
        if (result != null && !finished && !closing) {
            val reader = textReader
            if (reader != null) {
                try {
                    photoTextReads.addAndGet(PhotoText.read(file, result, reader, labels))
                } catch (e: Throwable) {
                    // 글씨를 못 읽어도 사진의 번호는 그대로 넣어요
                }
            }
        }
        // 찍힌 사진을 화면에 띄울 그림(읽힌 박스를 칠해 보여 주려고)
        val shot = if (result != null) PhotoDecoder.preview(file, 1280) else null
        runOnUiThread { onSnapshot(result, file, shot) }
    }

    /** 사진 기능을 끄고 분석을 다시 켜요. 닫히는 중이면 켜지 않아요. */
    private fun restoreAnalysis() {
        val p = provider ?: return
        capture?.let { p.unbind(it) }
        capture = null
        if (finished || isDestroyed) return
        val analysis = analysisCase ?: return
        try {
            p.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, analysis)
        } catch (e: Exception) {
            showMessage("카메라를 다시 켜지 못했어요: ${e.message}")
        }
    }

    /** 찍은 사진 보기를 닫고 다시 읽기 시작해요. */
    private val endFreeze = Runnable {
        if (guideLayer.isFrozen) {
            guideLayer.unfreeze()
            hold(false)
            messageUntil = 0
            refreshStatus()
        }
    }

    internal fun onSnapshot(result: PhotoResult?, file: File, shot: Bitmap?) {
        shoot.isEnabled = true
        snapshotBusy = false
        hold(false)
        if (over()) {
            shot?.recycle()
            return
        }
        if (result == null) {
            showMessage("사진을 읽지 못했어요. 다시 찍어 주세요")
            if (closing) settleAndDeliver() // [완료]를 누르고 기다리던 중이었어요
            return
        }
        photos += file.absolutePath
        val t = SystemClock.elapsedRealtime() - started
        reads += result.reads.map { it.copy(tMs = t) }
        val keysChanged = modelKeys.see(result.reads, PHOTO_WEIGHT) // 사진은 크고 또렷해서 한 장에 두 표
        val added = mutableListOf<Phone>()
        var already = 0
        val seen = HashSet<String>() // 갤럭시 라벨은 같은 번호가 두 줄이에요
        for (r in result.reads) {
            val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
            if (!seen.add(number)) continue
            if (phones.addScanned(brand, number, "사진", r.raw, r.format)) added += phones.items.last() else already++
        }
        // 이 사진에서 읽힌 번호들의 사진(읽힌 박스를 표시한 사본)은 닫을 때 만들어요: 그 뒤에 지우거나 고친 것이 사진에 그대로 남지 않게.
        if (seen.isNotEmpty()) stills += Still(file, result.reads, result.width)
        listChanged()
        // 읽은 건지 못 읽은 건지 알 수 있게: 새로 몇 대 / 이미 있는 번호 / 번호 아닌 바코드만 / 아무것도 못 읽음
        val text = "사진: ${outcomeText(PhotoOutcome(added, already, result.reads.size))}"
        if (shot != null && !closing) {
            // 찍힌 사진을 잠깐 띄우고 읽힌 박스를 칠해요(사장님 제안). 안 칠해진 박스만 다시 찍으면 돼요.
            if (!guideLayer.isFrozen) hold(true)
            guideLayer.freeze(shot, result.reads, result.width) { phones.isRemoved(it) }
            showMessage("$text · 화면을 누르면 닫혀요", FREEZE_MS)
            guideLayer.removeCallbacks(endFreeze)
            guideLayer.postDelayed(endFreeze, FREEZE_MS)
        } else {
            shot?.recycle()
            showMessage(text, 5000)
        }
        if (added.isNotEmpty()) {
            signal()
            render(flash = true)
        } else if (touchesList(keysChanged)) {
            render()
        }
        if (closing) settleAndDeliver() // [완료]를 누르고 이 사진을 기다리던 중이었어요
    }

    /**
     * '삑' + 진동 한 번(80ms) = 끝. 찍는 화면은 그 폰의 이름이 나왔을 때(또는 글씨 읽기를 못 쓰면 들어간 순간, [doneCheck]),
     * 사진 찍기·사진에서 읽기는 새 번호가 들어왔을 때 울려요.
     */
    private fun signal() {
        beep?.startTone(ToneGenerator.TONE_PROP_BEEP, 100)
        val vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
        if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createOneShot(80, VibrationEffect.DEFAULT_AMPLITUDE))
        else @Suppress("DEPRECATION") vibrator.vibrate(80)
    }

    /** 짧은 진동 두 번(소리 없음) = 이름은 못 읽었어요, 넘어가도 돼요([DONE_WAIT_MS]를 기다려도 이름이 안 나온 폰, [doneCheck]). */
    private fun signalNoName() {
        val vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
        val pattern = longArrayOf(0, 60, 120, 60)
        if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
        else @Suppress("DEPRECATION") vibrator.vibrate(pattern, -1)
    }

    /**
     * [완료]·뒤로 가기: 목록을 돌려주고 닫아요. 바로 닫지 않고, 하던 일을 마저 해요.
     * - 사진을 찍고 읽는 중이면 그 사진의 번호까지 받은 뒤에 닫아요(바로 닫으면 그 번호들이 말없이 빠져요).
     * - 저장 중인 라벨 사진이 다 저장된 뒤에 닫아요(바로 닫으면 방금 읽은 번호의 사진이 빠져요).
     * 그동안은 "마무리하는 중" 창을 띄워 두고, 너무 오래 걸리면 지금까지의 목록을 돌려줘요.
     */
    private fun finishWithResult() {
        if (over() || closing) return
        closing = true
        closedAt = SystemClock.elapsedRealtime()
        hold(true) // 마무리하는 동안에는 새 번호를 넣지 않아요
        closingDialog = try {
            AlertDialog.Builder(this)
                .setMessage(if (snapshotBusy) "사진을 다 읽으면 닫을게요…" else "마무리하는 중…")
                .setCancelable(false)
                .create().also { it.show() }
        } catch (e: RuntimeException) {
            null // 창을 못 띄워도 마무리는 해요
        }
        guideLayer.postDelayed(deliverNow, closeWaitMs(0, snapshotBusy))
        if (!snapshotBusy) settleAndDeliver()
    }

    private val deliverNow = Runnable { deliver() }

    /** 화면 스레드: 남은 사진 일을 저장 스레드에 맡기고, 그것이 다 끝나면 결과를 돌려줘요(저장 스레드는 맡긴 순서대로 하나씩 해요). */
    private fun settleAndDeliver() {
        try {
            // [사진으로 읽기]로 읽은 번호들: 사진 전체에 '지금 목록에 있는 번호'만 표시한 사본을 만들어 붙여요.
            // (고친 번호는 고치기 전에 읽힌 번호로 표시돼요. 보내는 글에 "읽힌 번호 …"가 같이 나가요.)
            val wanted = phones.items.flatMap { listOfNotNull(it.number, it.original) }.toSet()
            var copies = 0
            for (still in stills) {
                val listed = still.reads.mapNotNull { phoneNumberOf(it.raw, it.format)?.second }.filter { it in wanted }.toSet()
                val need = listed.filter { evidence.pathOf(it) == null }
                if (need.isEmpty()) continue
                val copy = File(ScanJson.scansDir(this), "marked-${still.file.nameWithoutExtension}.jpg")
                photoWorker.execute {
                    if (EvidenceMaker.savePhotoCopy(still.file, still.reads, still.width, listed, copy)) need.forEach { evidence.put(it, copy.absolutePath) }
                }
                copies++
            }
            photoWorker.execute { runOnUiThread { deliver() } }
            // 기다리는 한도는 만들 사본 수만큼 늘려요(사본 하나에 길면 몇 초)
            guideLayer.removeCallbacks(deliverNow)
            guideLayer.postDelayed(deliverNow, closeWaitMs(copies, false))
        } catch (e: RejectedExecutionException) {
            deliver()
        }
    }

    /** 화면 스레드: 결과(JSON)를 돌려주고 닫아요. 한 번만 해요. 목록을 이미 건넨 화면이면 결과를 또 만들지 않아요. */
    private fun deliver() {
        if (over()) return
        finished = true
        guideLayer.removeCallbacks(deliverNow)
        guideLayer.removeCallbacks(doneTick)
        ui.removeCallbacks(saveSoon)
        drafts.close() // 줄 서 있던 임시 저장이 뒤늦게 파일을 되살리지 않게
        // 글씨 엔진의 상태는 닫기 전에 읽어요: 닫으면 '못 씀'이 돼서 보고서가 늘 UNAVAILABLE이 돼요(최종 검토 A1)
        val textState = textQueue?.state
        val textError = textQueue?.error
        textQueue?.close() // 읽는 중인 라벨 글씨는 버려요(돌려줄 목록이 그 뒤에 바뀌지 않게)
        dismissClosing()
        val snap = snapshot(closedAt - started, textState, textError)
        learnLabels(snap)
        val data = ScanJson.resultIntent(this, resultJson(snap))
        // 결과를 파일에 적었을 때만 임시 목록을 지워요(둘 중 하나는 늘 폰에 남아 있게). 저장 공간이 없어 파일을 못 썼으면 결과는
        // 통째로 실려 가고, 앞서 적어 둔 임시 목록은 그대로 둬요: 첫 화면이 그것을 '못 받은 결과'로 맡아 뒀다가 결과를 띄운 뒤에 지워요.
        if (data.hasExtra(ScanJson.EXTRA_RESULT_FILE)) ScanJson.clearDraft(this, session)
        setResult(RESULT_OK, data)
        finish()
    }

    /**
     * [완료](0.0.14): 이번 목록에서 정해진 라벨 이름을 배운 이름표(`label-models.txt`)에 열쇠별로 적어요(라벨을 못 읽은 박스에 다음부터 써요).
     * 두 박스 넘게 같은 이름일 때만 새로 적고, 적힌 이름과 다르면 지워요([ModelBook.learn]). 사장님이 그 라벨 열쇠의 이름을 고쳤으면 고친 이름으로 적어요.
     * 못 적어도 결과는 그대로 돌려줘요.
     */
    private fun learnLabels(s: ListSnapshot) {
        try {
            // 완성본: 색까지 정하는 모델 코드는 라벨이 또렷하게 정해진 한 박스로도 배워요([LabelTracker.strong])
            ModelBook.learnInto(filesDir, LabelNames.lessons(s.phones, s.set, s.keys, modelBook) { labels.strong(labelNumber(it)) })
        } catch (e: Throwable) {
            // 배운 이름표를 못 적어도(저장 공간 부족) 이번 결과에는 이름이 다 들어가요
        }
    }

    /** 마무리 창을 치워요. */
    private fun dismissClosing() {
        try {
            closingDialog?.dismiss()
        } catch (e: RuntimeException) {
            // 창이 이미 사라졌어도 그대로 가요
        }
        closingDialog = null
    }

    /**
     * 화면 스레드: 이 화면이 끝났는지. 끝난 화면은 목록도 임시 파일도 건드리지 않아요.
     * 이 화면의 임시 목록을 누가 가져갔으면 그때 끝난 거예요. 홈으로 나갔다가 앱 아이콘으로 돌아오면 안드로이드가 이 화면을 닫기로 하고
     * 첫 화면이 그 목록을 결과로 받아 가는데, 이 화면이 아직 다 가려지지 않았을 때는 닫기로 한 것을 바로 알려 주지 않아요
     * (사라지기 전까지 카메라도 켜져 있어요). 그 사이에 번호를 더 넣거나 임시 목록·결과를 또 쓰면 받아 간 목록과 어긋나요:
     * '삑' 한 폰이 받아 간 목록에 없거나, 다음에 앱을 켤 때 이미 받은 목록이 또 떠요. 그래서 알아챈 순간 멈추고 닫아요.
     */
    private fun over(): Boolean {
        if (finished || isDestroyed) return true
        if (ScanJson.draftSession() == session) return false
        finished = true
        drafts.close()
        ui.removeCallbacks(saveSoon)
        if (::guideLayer.isInitialized) {
            guideLayer.removeCallbacks(deliverNow)
            guideLayer.removeCallbacks(doneTick)
        }
        dismissClosing()
        if (!isFinishing) finish()
        return true
    }

    /**
     * 화면 스레드: 지금의 목록을 베껴 둬요(라벨 이름·라벨 글씨 표·글씨 읽기 상태도 같이).
     * [textState]·[textError] = 글씨 엔진의 상태와 마지막 실패 까닭([deliver]는 엔진을 닫기 전에 읽은 것을 넘겨요).
     */
    private fun snapshot(durationMs: Long, textState: TextState? = textQueue?.state, textError: String? = textQueue?.error): ListSnapshot {
        draftReads = reads.size
        val items = phones.items.toList()
        val keys = items.associate { it.number to modelKeys.keysFor(it) }
        val set = labelSet(items, keys)
        val reports = items.associate { it.number to labels.report(labelNumber(it)) }
        val q = textQueue
        val text = ScanJson.text(textState ?: TextState.UNAVAILABLE, q?.reads ?: 0, q?.avgMs ?: 0L, photoTextReads.get(), textError)
            // 완성본: 줄 바코드 다시 읽기(해 본 횟수, 줄 바코드가 나온 횟수)
            .put("rescue", JSONObject().put("tries", rescue.totalTries).put("found", rescue.totalFound))
        return ListSnapshot(items, reads.toList(), photos.toList(), durationMs, keys, set, reports, text)
    }

    /** 열쇠가 바뀐 번호 가운데 목록의 폰 것이 있는지(고친 폰은 읽힌 번호도 봐요). */
    private fun touchesList(changed: Set<String>): Boolean =
        changed.isNotEmpty() && phones.items.any { it.number in changed || it.original in changed }

    /** 결과(JSON): 폰 목록(라벨 사진 경로 포함), 읽은 바코드, 찍은 사진들. [완료] 결과와 임시 저장이 같이 써요. 어느 스레드에서 불러도 돼요. */
    private fun resultJson(s: ListSnapshot): JSONObject {
        val list = JSONArray().apply {
            s.phones.forEach { p ->
                // 읽힌 번호를 고친 폰: 고친 번호가 바코드로 읽힌 적이 있으면 그 사진, 아니면 처음 읽힌 번호의 사진(그 박스의 라벨)이에요
                val photo = evidence.pathOf(p.number) ?: p.original?.let { evidence.pathOf(it) }
                put(
                    JSONObject().put("brand", p.brand).put("number", p.number).put("source", p.source)
                        .put("original", p.original ?: JSONObject.NULL).put("raw", p.raw ?: JSONObject.NULL)
                        .put("format", p.format ?: JSONObject.NULL) // 0.1.0: 번호를 꺼낸 바코드 종류
                        .put("photo", photo ?: JSONObject.NULL)
                        // 모델 열쇠: 갤럭시 모델 코드, 같은 라벨의 상품 바코드(표로 정한 것), 옆 박스와 헷갈려 못 정함.
                        // 완성본: 옆 박스 것으로 드러난 상품 바코드는 싣지 않아요([LabelSet.trusted]: 이름 붙이기와 서버의 열쇠가 모델 코드가 돼요)
                        .put("code", s.keys[p.number]?.code ?: JSONObject.NULL)
                        .put("gtin", s.set.trusted(p.number, s.keys[p.number])?.gtin ?: JSONObject.NULL)
                        .put("doubt", s.keys[p.number]?.doubt ?: false)
                        // 0.0.14: 자기 라벨·label_doubt·code_one_colour(같은 열쇠의 이름은 맨 위 label_keys에)
                        .putLabel(s.set, p.number, s.keys[p.number]),
                )
            }
        }
        return JSONObject()
            .put("duration_ms", s.durationMs)
            .put("scans_dir", ScanJson.scansDir(this).absolutePath)
            .put("device", ScanJson.device())
            .put("reads", ScanJson.reads(s.reads))
            .put("phones", list)
            .put("photos", JSONArray(s.photos))
            // 0.0.14: 열쇠(상품 바코드·모델 코드) → 옮길 이름과 그 이름을 낸 박스 번호들, 번호 → 라벨 글씨 보고서(너무 크면 slim이 빼요), 글씨 읽기 상태
            .put("label_keys", s.set.keysJson())
            .put("labels", JSONObject().apply { s.labelReports.forEach { (number, report) -> put(number, report) } })
            .put("text", s.text)
    }

    /**
     * 화면 스레드: 목록(번호·사진)이 바뀌었어요. 곧([DRAFT_DELAY_MS] 안에) 임시로 적어 둬요.
     * 화면을 떠나 있는 동안(홈 버튼을 누른 직후 등)에는 기다리지 않고 바로 적어요: 이때는 언제든 첫 화면이 임시 목록을 받아 갈 수
     * 있어서, 조금 뒤에 적으면 방금 '삑' 한 폰이 받아 간 목록에서 빠져요.
     */
    private fun listChanged() {
        listVersion++
        if (over()) return
        if (!resumed) {
            ui.removeCallbacks(saveSoon)
            saveScheduled = false
            saveDraft(now = true)
            return
        }
        if (saveScheduled) return
        saveScheduled = true
        ui.postDelayed(saveSoon, DRAFT_DELAY_MS)
    }

    /**
     * 화면 스레드: 지금 목록을 임시 파일에 적어요. 찍는 중에 화면이 닫히거나 앱이 꺼져도 목록을 잃지 않으려는 거예요.
     * [now] = 화면을 떠나는 순간: 다 적을 때까지 기다려요(이 화면이 닫히면 첫 화면이 곧바로 그 파일을 읽어요).
     * 평소에는 임시 저장 스레드에 맡겨요(화면이 버벅이지 않게).
     */
    private fun saveDraft(now: Boolean) {
        if (over()) return
        if (now && reads.size != draftReads) listVersion++ // 목록은 그대로여도 그 뒤에 읽힌 바코드가 있으면 같이 적어요
        val version = listVersion
        val snap = if (phones.size > 0) snapshot(SystemClock.elapsedRealtime() - started) else null
        val job = Runnable {
            // 적어 봤으면(됐든 안 됐든) 화면 스레드에서 확인해요: 못 적고 있으면 안내 줄에 알려요
            if (drafts.save(version) { snap?.let { resultJson(it) } }) ui.post(draftChecked)
        }
        if (now) {
            job.run()
        } else {
            try {
                draftWorker.execute(job)
            } catch (e: RejectedExecutionException) {
                // 화면이 닫히는 중이에요(닫히며 따로 적어요)
            }
        }
    }

    override fun onStart() {
        super.onStart()
        if (orientation.canDetectOrientation()) orientation.enable()
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        // 못 적고 있었으면 돌아오자마자 다시 적어 봐요(그 사이 저장 공간을 비웠을 수 있어요). 다음 폰을 찍을 때까지 기다리지 않아요.
        if (draftFailing) saveDraft(now = false)
    }

    override fun onPause() {
        resumed = false
        // 화면을 떠나는 순간(홈 버튼, 다른 앱) 찍던 목록을 적어 둬요. 이 상태에서 앱 아이콘으로 돌아오면 안드로이드가
        // 이 화면을 결과 없이 닫아 버리고, 오래 두면 앱을 꺼 버리기도 해요. 적어 둔 목록은 결과 화면이 되살려요.
        // 화면이 완전히 가려질 때(onStop)까지 미루면 늦어요: 이 화면이 보이는 채로 닫히면 첫 화면이 그 전에 결과를 받아요.
        ui.removeCallbacks(saveSoon)
        saveScheduled = false
        saveDraft(now = true)
        if (isFinishing && !finished) {
            // 시스템이 이 화면을 닫는 중이에요. 방금 적은 목록이 곧 결과로 넘어가니, 이 뒤로는 목록도 임시 파일도 건드리지 않아요.
            finished = true
            drafts.close()
        }
        super.onPause()
    }

    override fun onStop() {
        orientation.disable()
        // 떠난 뒤에도(화면을 나눠 쓸 때는 보이는 채로 멈춰 있어요) 바뀐 것이 있으면 마저 적어요. 닫히는 중이면 쓰지 않아요.
        if (!isFinishing) {
            ui.removeCallbacks(saveSoon)
            saveScheduled = false
            saveDraft(now = true)
        }
        super.onStop()
    }

    override fun onDestroy() {
        finished = true
        drafts.close() // 줄 서 있던 임시 저장이 화면이 사라진 뒤에 쓰지 않게
        ui.removeCallbacks(saveSoon)
        ui.removeCallbacks(evidenceSaved)
        ui.removeCallbacks(draftChecked)
        textQueue?.close() // 늦게 끝난 라벨 글씨 읽기는 버리고 엔진을 닫아요
        worker.shutdown()
        photoWorker.shutdown()
        draftWorker.shutdown()
        textWorker.shutdown()
        beep?.release()
        beep = null
        manualShot?.bitmap?.recycle()
        manualShot = null
        // 마무리 창이 떠 있는 채로 화면이 사라지면(시스템이 닫음) 창과 예약을 치워요
        // (엔진을 못 켜서 화면을 만들기도 전에 닫힌 경우에는 가이드 화면이 없어요)
        if (::guideLayer.isInitialized) {
            guideLayer.removeCallbacks(deliverNow)
            guideLayer.removeCallbacks(doneTick)
        }
        dismissClosing()
        super.onDestroy()
    }
}
