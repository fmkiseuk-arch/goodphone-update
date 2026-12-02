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
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.MediaStore
import android.text.InputType
import android.util.Size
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
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import zxingcpp.BarcodeReader
import java.io.File
import java.util.concurrent.Executors

/**
 * 찍는 화면(0.0.5부터, 사장님이 정한 방식).
 * - 카메라는 화면 전체, 아래 작은 칸에 **방금 읽은 번호**, **몇 대**, 목록.
 * - 라벨에 비추면 폰클 번호를 자동으로 읽고 '삑'. 새 폰을 넣으면 1초 동안 다른 번호는 안 넣어요(맞는지 볼 시간).
 *   맞으면 다음 박스를 비추고, 틀리면 [고치기]·[지우기], 목록에 없으면 [+ 직접 넣기].
 * - 박스가 쌓여 있으면 [사진으로 읽기]: 고화질 사진 한 장에서 모두 찾아 같은 목록에 넣어요.
 * - [완료]나 뒤로 가기: 목록과 읽은 바코드를 모두 돌려줘요(잃지 않게).
 * 0.0.7: 분석 영상을 크게(2560×1920 근처) 하려고 사진 기능은 [사진으로 읽기] 때만 켜고,
 *        2배 확대는 영상이 오기 시작한 뒤에 걸고 카메라가 ×1로 되돌리면 다시 걸어요.
 * 0.0.8: 확대 버튼을 빼고(늘 2배, 두 손가락으로만 바꿔요), 갤럭시 끝 검사 글자에 기호(- . $ / + % 빈칸)도 받아요.
 * 0.0.9: 화면에 영상 전체 폭을 보여 주고(보이는 폭 = 읽는 폭), 라벨은 보이는데 번호가 안 읽히면 "더 가까이" 안내.
 * 0.0.10: 라벨은 보이는데 번호가 없으면 절반·4분의 1로 줄인 층으로 한 번 더 읽고, 시험용으로 그 영상을 사진첩에 남겨요.
 */
class LiveScanActivity : AppCompatActivity() {
    companion object {
        const val CONFIRM_PAUSE_MS = 1000L
        const val DEFAULT_ZOOM = 2f
        // 세로로 들면 가로(바코드 방향)로 1920픽셀. 0.0.6은 사진 기능과 같이 켜서 1080픽셀로 묶였어요.
        val ANALYSIS_SIZE = Size(2560, 1920)
        private const val INK = 0xFF17202E.toInt()
        private const val MUTED = 0xFF5B6577.toInt()
        private const val PRIMARY = 0xFF105ED6.toInt()
        private const val FLASH = 0xFFDDEBFF.toInt()
        private const val CLOSER_COLOR = 0xFFFFE066.toInt()
        // 0.0.9: "한 뼘(20cm)"은 아이폰 일련번호 바코드에 너무 멀었어요(가는 줄 하나가 약 2픽셀). 라벨이 가로를 꽉 채우게(약 10~15cm).
        private const val DEFAULT_HINT = "라벨이 화면 가로를 꽉 채우게 가까이(약 10~15cm) 비추면 자동으로 읽어요. 흐리면 화면을 눌러 초점. 박스가 많으면 두 손가락으로 줄여서 [사진으로 읽기]"
        private const val CLOSER_HINT = "라벨은 보이는데 번호 바코드가 아직 안 읽혀요. 더 가까이 대 주세요. 아이폰은 (S) Serial No. 바코드가 화면 가로 절반 넘게"
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val photoWorker = Executors.newSingleThreadExecutor()
    private val filter = StableFilter(need = 1)
    private val closer = CloserHint() // 작업 스레드에서만 써요
    @Volatile private var closerOn = false
    private var closerShown = false // 화면 스레드: 지금 윗줄이 "더 가까이" 안내인지
    private val reads = mutableListOf<RawRead>()
    private val photos = mutableListOf<String>()
    private val phones = PhoneList()
    private val started = SystemClock.elapsedRealtime()
    private var pauseUntil = 0L
    private var paused = false
    private var beep: ToneGenerator? = null
    private var finished = false
    private var reader: BarcodeReader? = null
    private var reader2: BarcodeReader? = null // 같은 영상을 2배씩 줄인 층(절반·4분의 1)으로 한 번 더 읽어요
    private val savePolicy = FrameSavePolicy() // 작업 스레드에서만 써요
    @Volatile private var lastCount = 0 // 시험용: 마지막 영상에서 읽은 바코드 수
    @Volatile private var savedFrames = 0
    private var provider: ProcessCameraProvider? = null
    private var analysisCase: ImageAnalysis? = null
    private var capture: ImageCapture? = null // [사진으로 읽기] 하는 동안만 있어요
    private var camera: Camera? = null
    private var rotation = 0 // 폰을 든 방향(사진 방향을 맞추려고)
    private var zoomWanted = DEFAULT_ZOOM // 원하는 배율: 처음 2배, 버튼·두 손가락으로 바꾸면 그 배율
    private var zoomSeq = 0
    private var zoomNote = "" // 시험용: 카메라가 확대를 거절하면 그 이유
    @Volatile private var lastDiag = 0L
    private lateinit var diag: TextView

    private lateinit var hint: TextView
    private lateinit var latestNumber: TextView
    private lateinit var latestHow: TextView
    private lateinit var latestActions: LinearLayout
    private lateinit var summary: TextView
    private lateinit var listBox: LinearLayout
    private lateinit var shoot: Button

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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 손을 안 대고 비추니 화면이 꺼지지 않게 해요.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        reader = try {
            // 꼼꼼히 읽어요(tryHarder). 아이폰 라벨 바코드는 가늘고 촘촘해서, 빠르게만 보면 놓쳐요(0.0.5 사장님 시험).
            ScanJson.reader(harder = true).also { reader2 = ScanJson.reader(harder = true, downscaleFactor = 2) }
        } catch (e: Throwable) {
            finished = true
            setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "바코드 읽는 기능을 시작하지 못했어요: ${e.message}"))
            finish()
            return
        }
        beep = try { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80) } catch (_: RuntimeException) { null }

        // 화면에 영상 전체 폭을 보여 줘요(0.0.8까지는 화면을 꽉 채우느라 양옆을 잘라서, 실제로 읽는 폭의 61%만 보였어요).
        // 보이는 폭 = 읽는 폭이라, 라벨을 화면에 꽉 차게 맞추면 바코드에 픽셀이 약 1.6배 더 들어가요.
        val preview = PreviewView(this).apply { scaleType = PreviewView.ScaleType.FIT_START }
        hint = label(DEFAULT_HINT, 15f, Color.WHITE).apply {
            setPadding(dp(16), dp(12), dp(16), dp(4))
        }
        diag = label("", 12f, Color.argb(200, 255, 255, 255)).apply { setPadding(dp(16), 0, dp(16), dp(10)) }
        // 0.0.7의 [1배로]/[2배로] 버튼은 뺐어요: [1배로]로 둔 채 비추면 아이폰 라벨이 작아서 안 읽혔어요(0.0.7 화면).
        // 기본은 늘 2배, 넓게 찍을 때만 두 손가락으로 줄여요.
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.argb(150, 0, 0, 0))
            addView(hint)
            addView(diag)
        }
        setUpTouch(preview)

        latestNumber = label("아직 없어요", 26f, INK, bold = true).apply { setPadding(dp(4), dp(2), dp(4), dp(2)) }
        latestHow = label("라벨에 비추면 여기에 번호가 나와요", 13f, MUTED)
        latestActions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            visibility = View.GONE
            addView(button("고치기") { if (phones.size > 0) editAt(phones.size - 1) })
            addView(button("지우기") { if (phones.size > 0) confirmDelete(phones.size - 1) })
        }
        summary = label("0대", 18f, INK, bold = true)
        shoot = button("사진으로 읽기") { takeSnapshot() }
        val summaryRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(summary, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(button("+ 직접 넣기") { addByHand() })
            addView(shoot)
        }
        listBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val listScroll = ScrollView(this).apply { addView(listBox) }

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(8))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadii = floatArrayOf(dp(16).toFloat(), dp(16).toFloat(), dp(16).toFloat(), dp(16).toFloat(), 0f, 0f, 0f, 0f)
            }
            addView(label("방금 읽은 번호", 13f, MUTED))
            addView(latestNumber)
            addView(latestHow)
            addView(latestActions)
            addView(summaryRow)
            addView(listScroll, LinearLayout.LayoutParams(MATCH_PARENT, dp(120)))
            addView(button("완료", primary = true) { finishWithResult() }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(preview, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(top, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.TOP))
            addView(panel, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))
        }
        padForSystemBars(root)
        setContentView(root)
        // 뒤로 가기도 목록을 잃지 않게 [완료]와 똑같이 돌려줘요.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finishWithResult()
        })
        render()
        startCamera(preview)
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
                // 분석 영상은 크게. 사진 기능을 같이 켜 두면 폰이 분석 영상을 화면 크기(0.0.6: 1440×1080)로 묶어서,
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
                // 2배 확대는 여기서 걸지 않아요. 카메라가 아직 안 켜져서 취소하고 ×1로 되돌려요(0.0.6).
                // 영상이 오기 시작하면 ensureZoom()이 걸어요.
            } catch (e: Exception) {
                setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "카메라를 열지 못했어요: ${e.message}"))
                finish()
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun zoomState() = camera?.cameraInfo?.zoomState?.value

    private fun currentZoom(): Float = zoomState()?.zoomRatio ?: 1f

    /** 배율을 바꿔요(두 손가락). 폰이 못 하는 배율이면 할 수 있는 만큼만. 바꾼 배율은 기억해서 계속 지켜요. */
    private fun setZoom(ratio: Float) {
        val state = zoomState()
        zoomWanted = if (state != null) ratio.coerceIn(state.minZoomRatio, maxOf(state.minZoomRatio, state.maxZoomRatio)) else ratio.coerceAtLeast(1f)
        applyZoom(zoomWanted)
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

    /** 화면을 누르면 그 자리에 초점, 두 손가락으로 벌리고 오므리면 확대·축소. */
    @SuppressLint("ClickableViewAccessibility")
    private fun setUpTouch(preview: PreviewView) {
        val pinch = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                setZoom(currentZoom() * detector.scaleFactor)
                return true
            }
        })
        preview.setOnTouchListener { _, e ->
            pinch.onTouchEvent(e)
            if (e.action == MotionEvent.ACTION_UP && !pinch.isInProgress && e.pointerCount == 1) {
                val point = preview.meteringPointFactory.createPoint(e.x, e.y)
                camera?.cameraControl?.startFocusAndMetering(FocusMeteringAction.Builder(point).build())
            }
            true
        }
    }

    /** 시험용 한 줄(1초에 한 번): 분석 영상 크기, 한 장 읽는 시간, 확대 배율(최대). 확대도 여기서 지켜요. */
    private fun showDiag(size: String, readMs: Long) {
        if (finished || isDestroyed) return
        ensureZoom()
        val state = zoomState()
        val zoom = if (state == null) "" else " · 확대 ×${"%.1f".format(state.zoomRatio)}(최대 ×${"%.0f".format(state.maxZoomRatio)})"
        val saved = if (savedFrames > 0) " · 안 읽힌 화면 ${savedFrames}장 사진첩에 저장" else ""
        diag.text = "영상 $size · 바코드 ${lastCount}개 · 한 장 읽기 ${readMs}ms$zoom$saved" + if (zoomNote.isEmpty()) "" else " · $zoomNote"
    }

    /** 카메라 프레임 하나(작업 스레드): 바코드를 읽어 화면 스레드로 넘겨요. */
    private fun analyze(proxy: ImageProxy) {
        try {
            val reader = reader ?: return
            if (finished) return
            val now = SystemClock.elapsedRealtime() - started
            val t0 = SystemClock.elapsedRealtime()
            var found = reader.read(proxy).mapNotNull { ScanJson.toRead(it, now) }
            var sawNumber = found.any { phoneNumberOf(it.raw, it.format) != null }
            if (found.isNotEmpty() && !sawNumber) {
                // 라벨은 보이는데 번호가 없으면 같은 영상을 한 번 더: 2배씩 줄인 층(절반·4분의 1)으로 읽어요.
                // 줄이면서 평균을 내서 화면 무늬·잡티가 줄고 가는 줄이 살아나요(0.0.9 사장님 화면을 같은 엔진으로 확인).
                val more = reader2?.read(proxy)?.mapNotNull { ScanJson.toRead(it, now) }.orEmpty()
                found = found + more.filter { m -> found.none { it.raw == m.raw } }
                sawNumber = found.any { phoneNumberOf(it.raw, it.format) != null }
            }
            val readMs = SystemClock.elapsedRealtime() - t0
            lastCount = found.size
            // 라벨의 다른 바코드는 보이는데 폰 번호가 안 나오면 "더 가까이" 안내(바뀔 때만 화면에 알려요)
            val show = closer.feed(now, found.isNotEmpty(), sawNumber)
            if (show != closerOn) {
                closerOn = show
                runOnUiThread { showCloser(show) }
            }
            // 시험용: "더 가까이"가 떠 있을 때 그 영상을 사진첩에 남겨요(3초에 한 장, 최대 6장). 여기서 같은 엔진으로 다시 읽어 보려고요.
            if (savePolicy.shouldSave(now, show)) {
                val plane = proxy.planes[0]
                val luma = packRows(plane.buffer, plane.rowStride, proxy.width, proxy.height)
                val w = proxy.width
                val h = proxy.height
                val rotation = proxy.imageInfo.rotationDegrees
                photoWorker.execute { saveFrame(luma, w, h, rotation) }
            }
            // 시험용: 분석 영상 크기와 한 장 읽는 시간을 화면 위에 작게 보여 줘요(1초에 한 번).
            if (t0 - lastDiag > 1000) {
                lastDiag = t0
                val size = "${proxy.width}×${proxy.height}"
                runOnUiThread { showDiag(size, readMs) }
            }
            if (found.isNotEmpty()) runOnUiThread { onFrame(found) }
        } catch (e: Exception) {
            // 프레임 하나를 못 읽어도 다음 프레임을 봐요.
        } finally {
            proxy.close()
        }
    }

    /**
     * 안 읽힌 영상(밝기만, 흑백)을 바로 세워서 JPEG로 저장해요(사진 작업 스레드). 앱 보고서에 넣고,
     * 안드로이드 10 이상이면 사진첩 "Pictures/굳폰재고 시험"에도 넣어서 사장님이 바로 올릴 수 있게 해요.
     */
    private fun saveFrame(luma: ByteArray, w: Int, h: Int, rotation: Int) {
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
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, name)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                    put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/굳폰재고 시험")
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)?.let { uri ->
                    contentResolver.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } }
                    contentResolver.update(uri, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
                }
            }
            savedFrames++
            runOnUiThread { if (!finished) photos += file.absolutePath }
        } catch (e: Throwable) {
            // 시험용 저장이라 실패해도 읽기는 계속해요.
        }
    }

    /** 윗줄 안내를 바꿔요(사진 찍기 안내 등). "더 가까이" 안내였다면 그 표시도 지워요. */
    private fun setHint(text: String) {
        hint.text = text
        hint.setTextColor(Color.WHITE)
        closerShown = false
    }

    /** "더 가까이" 안내를 띄우거나 내려요. 사진을 찍는 중이거나 창이 떠 있으면 띄우지 않아요. */
    private fun showCloser(on: Boolean) {
        if (finished || isDestroyed) return
        if (on && capture == null && !paused) {
            hint.text = CLOSER_HINT
            hint.setTextColor(CLOSER_COLOR)
            closerShown = true
        } else if (!on && closerShown) {
            setHint(DEFAULT_HINT)
        }
    }

    /** 화면 스레드: 읽은 바코드를 기록하고, 새 폰 번호면 목록에 넣고 '삑'. */
    private fun onFrame(found: List<RawRead>) {
        // [완료]를 누른 뒤 늦게 온 결과는 버려요(닫힌 화면에서 소리를 내다 앱이 꺼지지 않게).
        if (finished || isDestroyed) return
        // 보고서용 원문: 같은 값은 한 번만(잠깐 안 보였다가 다시 나오면 다시)
        val fresh = filter.feed(found.map { it.raw })
        reads += found.filter { it.raw in fresh }
        if (paused || SystemClock.elapsedRealtime() < pauseUntil) return
        // 폰 번호는 프레임마다 확인해요(목록이 같은 번호를 막아 줘요). 한 번에 한 대만 넣어서 하나씩 확인하게 해요.
        for (r in found) {
            val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
            if (phones.addScanned(brand, number, "자동", r.raw)) {
                pauseUntil = SystemClock.elapsedRealtime() + CONFIRM_PAUSE_MS
                signal()
                render(flash = true)
                return
            }
        }
    }

    private fun render(flash: Boolean = false) {
        val items = phones.items
        val last = items.lastOrNull()
        if (last == null) {
            latestNumber.text = "아직 없어요"
            latestHow.text = "라벨에 비추면 여기에 번호가 나와요"
            latestActions.visibility = View.GONE
        } else {
            latestNumber.text = "${last.brand} ${last.number}"
            latestHow.text = when (last.source) {
                "직접" -> "직접 넣었어요"
                "고침" -> "고쳤어요 (읽힌 번호 ${last.original})"
                "사진" -> "${last.raw}에서 읽었어요 (사진)"
                else -> "${last.raw}에서 읽었어요"
            }
            latestActions.visibility = View.VISIBLE
        }
        summary.text = "${items.size}대 · 아이폰 ${phones.count("아이폰")} · 갤럭시 ${phones.count("갤럭시")}"
        listBox.removeAllViews()
        for (i in items.indices.reversed()) listBox.addView(row(i, items[i]))
        if (flash) {
            latestNumber.setBackgroundColor(FLASH)
            latestNumber.postDelayed({ latestNumber.setBackgroundColor(Color.TRANSPARENT) }, 600)
        }
    }

    /** 목록 한 줄: 번호, 어떻게 들어왔는지, ✕. 누르면 고치기. */
    private fun row(index: Int, p: Phone): View = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(4), 0, dp(4))
        addView(label("${index + 1}", 13f, MUTED).apply { minWidth = dp(28) })
        addView(label("${p.brand} ${p.number}", 17f, INK, bold = true), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        addView(label(p.source, 13f, MUTED).apply { setPadding(dp(8), 0, dp(8), 0) })
        addView(label("✕", 18f, MUTED).apply {
            setPadding(dp(12), dp(4), dp(12), dp(4))
            setOnClickListener { confirmDelete(index) }
        })
        setOnClickListener { editAt(index) }
    }

    /** 번호를 넣는 창. 저장하면 [onSave]가 null(성공) 또는 이유를 돌려줘요. 창이 떠 있는 동안은 읽기를 멈춰요. */
    private fun askNumber(title: String, initial: String, onSave: (String) -> String?) {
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
        paused = true
        dialog.setOnDismissListener { paused = false }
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
        askNumber("폰클 번호 고치기", p.number) { phones.edit(index, it) }
    }

    private fun addByHand() = askNumber("폰클 번호 직접 넣기", "") { phones.addManual(it) }

    private fun confirmDelete(index: Int) {
        val p = phones.items.getOrNull(index) ?: return
        paused = true
        AlertDialog.Builder(this)
            .setMessage("${p.brand} ${p.number}을(를) 목록에서 지울까요?\n지운 번호는 다시 비춰도 자동으로 안 들어가요(직접 넣기는 돼요).")
            .setPositiveButton("지우기") { _, _ ->
                phones.delete(index)
                render()
            }
            .setNegativeButton("취소", null)
            .setOnDismissListener { paused = false }
            .show()
    }

    /**
     * [사진으로 읽기]: 고화질 사진 한 장에서 번호를 모두 찾아 같은 목록에 넣어요.
     * 사진 기능은 이때만 켜요: 분석을 잠깐 끄고 → 사진 기능 켜고 → 찍고 → 다시 분석(화면은 계속 보여요).
     */
    private fun takeSnapshot() {
        val p = provider ?: return
        val analysis = analysisCase ?: return
        if (capture != null) return
        shoot.isEnabled = false
        paused = true
        setHint("사진 찍는 중… 폰을 움직이지 마세요")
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
            paused = false
            setHint("사진 기능을 켜지 못했어요: ${e.message}")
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
                        if (!finished) setHint("사진에서 찾는 중… 잠시만요")
                    }
                    val result = try { PhotoDecoder.decode(file) } catch (e: Throwable) { null }
                    runOnUiThread { onSnapshot(result, file) }
                }

                override fun onError(e: ImageCaptureException) {
                    runOnUiThread {
                        restoreAnalysis()
                        onSnapshot(null, file)
                    }
                }
            },
        )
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
            setHint("카메라를 다시 켜지 못했어요: ${e.message}")
        }
    }

    private fun onSnapshot(result: PhotoResult?, file: File) {
        shoot.isEnabled = true
        paused = false
        if (finished || isDestroyed) return
        if (result == null) {
            setHint("사진을 읽지 못했어요. 다시 찍어 주세요")
            return
        }
        photos += file.absolutePath
        val t = SystemClock.elapsedRealtime() - started
        reads += result.reads.map { it.copy(tMs = t) }
        var added = 0
        for (r in result.reads) {
            val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
            if (phones.addScanned(brand, number, "사진", r.raw)) added++
        }
        setHint(if (added > 0) "사진에서 새로 ${added}대 찾았어요" else "사진에서 새 번호를 못 찾았어요. 라벨이 보이게 다시 찍어 주세요")
        if (added > 0) {
            signal()
            render(flash = true)
        }
    }

    private fun signal() {
        beep?.startTone(ToneGenerator.TONE_PROP_BEEP, 100)
        val vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
        if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createOneShot(80, VibrationEffect.DEFAULT_AMPLITUDE))
        else @Suppress("DEPRECATION") vibrator.vibrate(80)
    }

    private fun finishWithResult() {
        if (finished) return
        finished = true
        val list = JSONArray().apply {
            phones.items.forEach { p ->
                put(
                    JSONObject().put("brand", p.brand).put("number", p.number).put("source", p.source)
                        .put("original", p.original ?: JSONObject.NULL).put("raw", p.raw ?: JSONObject.NULL),
                )
            }
        }
        val result = JSONObject()
            .put("duration_ms", SystemClock.elapsedRealtime() - started)
            .put("scans_dir", ScanJson.scansDir(this).absolutePath)
            .put("device", ScanJson.device())
            .put("reads", ScanJson.reads(reads.toList()))
            .put("phones", list)
            .put("photos", JSONArray(photos))
        setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_RESULT, result.toString()))
        finish()
    }

    override fun onStart() {
        super.onStart()
        if (orientation.canDetectOrientation()) orientation.enable()
    }

    override fun onStop() {
        orientation.disable()
        super.onStop()
    }

    override fun onDestroy() {
        finished = true
        worker.shutdown()
        photoWorker.shutdown()
        beep?.release()
        beep = null
        super.onDestroy()
    }
}
