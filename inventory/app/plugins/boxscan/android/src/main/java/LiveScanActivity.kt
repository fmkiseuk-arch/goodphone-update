package kr.goodphone.boxscan

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Size
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.common.InputImage
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * 훑기: 버튼 없이 라벨에 비추면 화면 가운데 바코드를 읽어요.
 * 연속 두 프레임에 같은 값이 나오면 확정하고 '삑' 소리와 진동이 나요. [완료]나 뒤로 가기를 누르면 그때까지 읽은 것을 돌려줘요.
 */
class LiveScanActivity : AppCompatActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val filter = StableFilter(2)
    private val reads = mutableListOf<RawRead>()
    private val started = SystemClock.elapsedRealtime()
    private lateinit var count: TextView
    private var beep: ToneGenerator? = null
    private var finished = false

    // 화면을 만들 때가 아니라 onCreate에서 만들어요. 만들다 실패해도 앱이 꺼지지 않고 오류 글을 돌려주게요.
    private var scanner: BarcodeScanner? = null

    /** 가운데 60% 네모를 그려 줘요. */
    private class Guide(context: Context) : View(context) {
        private val paint = Paint().apply { color = Color.GREEN; style = Paint.Style.STROKE; strokeWidth = 6f }
        override fun onDraw(canvas: Canvas) {
            val mx = width * 0.2f
            val my = height * 0.2f
            canvas.drawRect(mx, my, width - mx, height - my, paint)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 손을 안 대고 훑으니 화면이 꺼지지 않게 해요.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        scanner = try {
            BarcodeScanning.getClient(
                BarcodeScannerOptions.Builder()
                    .setBarcodeFormats(ScanJson.FORMATS[0], *ScanJson.FORMATS.drop(1).toIntArray())
                    .build(),
            )
        } catch (e: Exception) {
            finished = true
            setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "바코드 읽는 기능을 시작하지 못했어요: ${e.message}"))
            finish()
            return
        }
        beep = try { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80) } catch (_: RuntimeException) { null }
        val preview = PreviewView(this)
        count = TextView(this).apply {
            text = "라벨을 초록 네모 안에 비춰 주세요"
            setTextColor(Color.WHITE); textSize = 18f; setPadding(32, 24, 32, 24)
            setBackgroundColor(Color.argb(160, 0, 0, 0))
        }
        val done = Button(this).apply { text = "완료"; textSize = 20f; setOnClickListener { finishWithReads() } }
        val root = FrameLayout(this).apply {
            addView(preview, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(Guide(this@LiveScanActivity), FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(count, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.TOP))
            addView(done, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))
        }
        padForSystemBars(root)
        setContentView(root)
        // 뒤로 가기도 읽은 것을 잃지 않게 [완료]와 똑같이 돌려줘요.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finishWithReads()
        })
        startCamera(preview)
    }

    private fun startCamera(preview: PreviewView) {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val provider = future.get()
                val pv = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
                val analysis = ImageAnalysis.Builder()
                    .setResolutionSelector(
                        ResolutionSelector.Builder().setResolutionStrategy(
                            ResolutionStrategy(Size(1920, 1080), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
                        ).build(),
                    )
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                analysis.setAnalyzer(worker) { analyze(it) }
                provider.unbindAll()
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, pv, analysis)
            } catch (e: Exception) {
                setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, "카메라를 열지 못했어요: ${e.message}"))
                finish()
            }
        }, ContextCompat.getMainExecutor(this))
    }

    @SuppressLint("UnsafeOptInUsageError")
    private fun analyze(proxy: ImageProxy) {
        val media = proxy.image ?: run { proxy.close(); return }
        val scanner = scanner ?: run { proxy.close(); return }
        val rotation = proxy.imageInfo.rotationDegrees
        val w = if (rotation % 180 == 0) proxy.width else proxy.height
        val h = if (rotation % 180 == 0) proxy.height else proxy.width
        scanner.process(InputImage.fromMediaImage(media, rotation))
            .addOnSuccessListener { barcodes ->
                // [완료]를 누른 뒤 늦게 온 결과는 버려요(닫힌 화면에서 소리를 내다 앱이 꺼지지 않게).
                if (finished || isDestroyed) return@addOnSuccessListener
                val centered = barcodes.mapNotNull { b ->
                    val raw = b.rawValue ?: return@mapNotNull null
                    val r = b.boundingBox ?: return@mapNotNull null
                    val box = Box(r.left.toFloat(), r.top.toFloat(), r.right.toFloat(), r.bottom.toFloat())
                    if (inCenter(box, w, h)) RawRead(raw, ScanJson.formatName(b.format), box) else null
                }
                val fresh = filter.feed(centered.map { it.raw })
                if (fresh.isNotEmpty()) {
                    val now = SystemClock.elapsedRealtime() - started
                    // 같은 값이 다음 박스에서 다시 나올 수 있어서 여기서는 중복을 지우지 않아요(러스트 analyze_live가 나눠요).
                    reads += centered.filter { it.raw in fresh }.map { it.copy(tMs = now) }
                    runOnUiThread {
                        count.text = "읽은 바코드 ${reads.size}개"
                        signal()
                    }
                }
            }
            .addOnCompleteListener { proxy.close() }
    }

    private fun signal() {
        beep?.startTone(ToneGenerator.TONE_PROP_BEEP, 100)
        val vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
        if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createOneShot(80, VibrationEffect.DEFAULT_AMPLITUDE))
        else @Suppress("DEPRECATION") vibrator.vibrate(80)
    }

    private fun finishWithReads() {
        if (finished) return
        finished = true
        val result = JSONObject()
            .put("duration_ms", SystemClock.elapsedRealtime() - started)
            .put("scans_dir", ScanJson.scansDir(this).absolutePath)
            .put("device", ScanJson.device())
            .put("reads", ScanJson.reads(reads.toList()))
        setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_RESULT, result.toString()))
        finish()
    }

    override fun onDestroy() {
        finished = true
        worker.shutdown()
        scanner?.close()
        beep?.release()
        beep = null
        super.onDestroy()
    }
}
