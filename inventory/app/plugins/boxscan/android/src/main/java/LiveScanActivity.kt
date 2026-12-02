package kr.goodphone.boxscan

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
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
 * 찍는 화면(0.0.5, 사장님이 정한 방식).
 * - 카메라는 화면 전체, 아래 작은 칸에 **방금 읽은 번호**, **몇 대**, 목록.
 * - 라벨에 비추면 폰클 번호를 자동으로 읽고 '삑'. 새 폰을 넣으면 1초 동안 다른 번호는 안 넣어요(맞는지 볼 시간).
 *   맞으면 다음 박스를 비추고, 틀리면 [고치기]·[지우기], 목록에 없으면 [+ 직접 넣기].
 * - 박스가 쌓여 있으면 [사진으로 읽기]: 고화질 사진 한 장에서 모두 찾아 같은 목록에 넣어요.
 * - [완료]나 뒤로 가기: 목록과 읽은 바코드를 모두 돌려줘요(잃지 않게).
 */
class LiveScanActivity : AppCompatActivity() {
    companion object {
        const val CONFIRM_PAUSE_MS = 1000L
        const val DEFAULT_ZOOM = 2f
        private const val INK = 0xFF17202E.toInt()
        private const val MUTED = 0xFF5B6577.toInt()
        private const val PRIMARY = 0xFF105ED6.toInt()
        private const val FLASH = 0xFFDDEBFF.toInt()
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val photoWorker = Executors.newSingleThreadExecutor()
    private val filter = StableFilter(need = 1)
    private val reads = mutableListOf<RawRead>()
    private val photos = mutableListOf<String>()
    private val phones = PhoneList()
    private val started = SystemClock.elapsedRealtime()
    private var pauseUntil = 0L
    private var paused = false
    private var beep: ToneGenerator? = null
    private var finished = false
    private var reader: BarcodeReader? = null
    private var capture: ImageCapture? = null
    private var camera: Camera? = null
    @Volatile private var lastDiag = 0L
    private lateinit var diag: TextView
    private lateinit var zoomButton: Button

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
                rotationFor(degrees)?.let { capture?.targetRotation = it }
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
            ScanJson.reader(harder = true)
        } catch (e: Throwable) {
            finished = true
            setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "바코드 읽는 기능을 시작하지 못했어요: ${e.message}"))
            finish()
            return
        }
        beep = try { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80) } catch (_: RuntimeException) { null }

        val preview = PreviewView(this)
        hint = label("라벨에 비추면 자동으로 읽어요. 화면을 누르면 초점, 두 손가락으로 확대. 안 읽히면 [사진으로 읽기]", 15f, Color.WHITE).apply {
            setPadding(dp(16), dp(12), dp(16), dp(4))
        }
        diag = label("", 12f, Color.argb(200, 255, 255, 255)).apply { setPadding(dp(16), 0, dp(16), dp(10)) }
        zoomButton = button("×2") { toggleZoom() }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.argb(150, 0, 0, 0))
            addView(hint)
            addView(LinearLayout(this@LiveScanActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                addView(diag, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
                addView(zoomButton)
            })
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

    private fun startCamera(preview: PreviewView) {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val provider = future.get()
                // 화면·분석·사진을 모두 4:3으로 맞춰서, 보이는 것과 읽는 것이 같게 해요.
                val fourThree = AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
                val pv = Preview.Builder()
                    .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(fourThree).build())
                    .build().also { it.surfaceProvider = preview.surfaceProvider }
                // 분석 영상은 4:3 1600×1200 근처. 세로로 들면 가로(바코드 방향)로 1200픽셀이에요(16:9 1080보다 많아요).
                val analysis = ImageAnalysis.Builder()
                    .setResolutionSelector(
                        ResolutionSelector.Builder()
                            .setAspectRatioStrategy(fourThree)
                            .setResolutionStrategy(
                                ResolutionStrategy(Size(1600, 1200), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
                            ).build(),
                    )
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                analysis.setAnalyzer(worker) { analyze(it) }
                val ic = ImageCapture.Builder()
                    .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                    .setResolutionSelector(
                        ResolutionSelector.Builder()
                            .setAspectRatioStrategy(fourThree)
                            .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY).build(),
                    )
                    .build()
                provider.unbindAll()
                camera = try {
                    provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, pv, analysis, ic).also { capture = ic }
                } catch (e: Exception) {
                    // 오래된 폰은 세 가지를 같이 못 켤 수 있어요. 그러면 [사진으로 읽기] 없이 비추기만 해요.
                    provider.unbindAll()
                    shoot.visibility = View.GONE
                    provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, pv, analysis)
                }
                camera?.cameraInfo?.zoomState?.observe(this) { zoomButton.text = "×${"%.1f".format(it.zoomRatio)}" }
                // 처음부터 2배로: 아이폰 라벨의 가는 바코드에 픽셀이 두 배로 들어가요(실험: 약 300픽셀 폭이 있어야 읽혀요).
                setZoom(DEFAULT_ZOOM)
            } catch (e: Exception) {
                setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "카메라를 열지 못했어요: ${e.message}"))
                finish()
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun currentZoom(): Float = camera?.cameraInfo?.zoomState?.value?.zoomRatio ?: 1f

    /** 확대 배율을 바꿔요. 폰이 못 하는 배율이면 할 수 있는 만큼만. */
    private fun setZoom(ratio: Float) {
        val cam = camera ?: return
        val state = cam.cameraInfo.zoomState.value
        val z = if (state != null) ratio.coerceIn(state.minZoomRatio, state.maxZoomRatio) else ratio.coerceAtLeast(1f)
        cam.cameraControl.setZoomRatio(z)
    }

    /** [×2]·[×1] 버튼: 1배 ↔ 2배. 박스가 쌓여 있어 넓게 찍을 때는 1배로. */
    private fun toggleZoom() = setZoom(if (currentZoom() >= 1.5f) 1f else DEFAULT_ZOOM)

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

    /** 시험용 한 줄: 분석 영상 크기, 한 장 읽는 시간, 확대 배율. */
    private fun showDiag(size: String, readMs: Long) {
        if (finished || isDestroyed) return
        diag.text = "영상 $size · 한 장 읽기 ${readMs}ms · 확대 ×${"%.1f".format(currentZoom())}"
    }

    /** 카메라 프레임 하나(작업 스레드): 바코드를 읽어 화면 스레드로 넘겨요. */
    private fun analyze(proxy: ImageProxy) {
        try {
            val reader = reader ?: return
            if (finished) return
            val now = SystemClock.elapsedRealtime() - started
            val t0 = SystemClock.elapsedRealtime()
            val found = reader.read(proxy).mapNotNull { ScanJson.toRead(it, now) }
            val readMs = SystemClock.elapsedRealtime() - t0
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

    /** [사진으로 읽기]: 고화질 사진 한 장에서 번호를 모두 찾아 같은 목록에 넣어요. */
    private fun takeSnapshot() {
        val ic = capture ?: return
        shoot.isEnabled = false
        paused = true
        hint.text = "사진에서 찾는 중… 잠시만요"
        val file = File(ScanJson.scansDir(this), "photo-${System.currentTimeMillis()}.jpg")
        ic.takePicture(
            ImageCapture.OutputFileOptions.Builder(file).build(),
            photoWorker,
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                    val result = try { PhotoDecoder.decode(file) } catch (e: Throwable) { null }
                    runOnUiThread { onSnapshot(result, file) }
                }

                override fun onError(e: ImageCaptureException) {
                    runOnUiThread { onSnapshot(null, file) }
                }
            },
        )
    }

    private fun onSnapshot(result: PhotoResult?, file: File) {
        shoot.isEnabled = true
        paused = false
        if (finished || isDestroyed) return
        if (result == null) {
            hint.text = "사진을 읽지 못했어요. 다시 찍어 주세요"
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
        hint.text = if (added > 0) "사진에서 새로 ${added}대 찾았어요" else "사진에서 새 번호를 못 찾았어요. 라벨이 보이게 다시 찍어 주세요"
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
