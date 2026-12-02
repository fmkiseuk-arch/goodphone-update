package kr.goodphone.boxscan

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.OrientationEventListener
import android.view.WindowManager
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.exifinterface.media.ExifInterface
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.max

/**
 * 한 장 찍기: 가장 높은 화질로 한 장 찍고, 사진 안의 바코드를 바코드 엔진(zxing-cpp)으로 모두 찾아요.
 */
class PhotoScanActivity : AppCompatActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var preview: PreviewView
    private lateinit var status: TextView
    private lateinit var shoot: Button
    private var capture: ImageCapture? = null
    private var camera: Camera? = null

    // 화면은 세로로 고정이라, 폰을 눕혀 찍으면 사진 방향을 따로 알려 줘야 해요(라벨 묶기가 위아래 기준이라서).
    private val orientation by lazy {
        object : OrientationEventListener(this) {
            override fun onOrientationChanged(degrees: Int) {
                rotationFor(degrees)?.let { capture?.targetRotation = it }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        preview = PreviewView(this)
        status = TextView(this).apply {
            text = "라벨이 보이게 박스를 모아 놓고 찍어 주세요. 화면을 누르면 초점을 맞춰요."
            setTextColor(Color.WHITE); textSize = 16f; setPadding(32, 24, 32, 24)
            setBackgroundColor(Color.argb(160, 0, 0, 0))
        }
        shoot = Button(this).apply { text = "찍기"; textSize = 20f; setOnClickListener { takePhoto() } }
        val cancel = Button(this).apply { text = "취소"; textSize = 18f; setOnClickListener { finish() } }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER
            setBackgroundColor(Color.argb(160, 0, 0, 0)); setPadding(16, 16, 16, 32)
            addView(cancel, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(shoot, LinearLayout.LayoutParams(0, WRAP_CONTENT, 2f))
        }
        val root = FrameLayout(this).apply {
            addView(preview, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(status, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.TOP))
            addView(bar, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))
        }
        padForSystemBars(root)
        setContentView(root)
        startCamera()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val provider = future.get()
                val pv = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
                val ic = ImageCapture.Builder()
                    .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                    .setResolutionSelector(
                        ResolutionSelector.Builder()
                            .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY).build(),
                    )
                    .build()
                provider.unbindAll()
                camera = provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, pv, ic)
                capture = ic
                preview.setOnTouchListener { _, e ->
                    if (e.action == MotionEvent.ACTION_UP) {
                        val point = preview.meteringPointFactory.createPoint(e.x, e.y)
                        camera?.cameraControl?.startFocusAndMetering(FocusMeteringAction.Builder(point).build())
                    }
                    true
                }
            } catch (e: Exception) {
                fail("카메라를 열지 못했어요: ${e.message}")
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun takePhoto() {
        val ic = capture ?: return
        shoot.isEnabled = false
        status.text = "찍는 중…"
        val file = File(ScanJson.scansDir(this), "photo-${System.currentTimeMillis()}.jpg")
        ic.takePicture(
            ImageCapture.OutputFileOptions.Builder(file).build(),
            worker,
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                    runOnUiThread { status.text = "바코드를 읽는 중… 잠시만요" }
                    try {
                        done(decode(file))
                    } catch (e: OutOfMemoryError) {
                        fail("메모리가 모자라요. 박스를 조금 덜 모아서 다시 찍어 주세요.")
                    } catch (e: Exception) {
                        fail("사진을 읽지 못했어요: ${e.message}")
                    }
                }

                override fun onError(e: ImageCaptureException) = fail("사진을 찍지 못했어요: ${e.message}")
            },
        )
    }

    /** 줄인 크기로 읽은 좌표를 원래 사진 좌표로 되돌려요. */
    private fun unscale(box: Box, scale: Float): Box = Box(box.l / scale, box.t / scale, box.r / scale, box.b / scale)

    /** 사진을 [sample]만큼 줄여서 열어요. 메모리가 모자라면 더 줄여서 다시 열어요(오래된 폰). */
    private fun openBitmap(file: File, sample: Int): Bitmap {
        var s = sample
        while (true) {
            try {
                return BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = s })
                    ?: throw IllegalStateException("사진 파일을 열지 못했어요")
            } catch (e: OutOfMemoryError) {
                if (s >= 8) throw e
                s *= 2
            }
        }
    }

    /**
     * 사진 전체를 원래 화질에 가깝게(긴 변 4096px 안쪽) 열어서 바코드 엔진(zxing-cpp)으로 한 번에 모두 찾아요.
     * 엔진이 돌아간 라벨·검은 바탕 라벨·작은 바코드까지 스스로 찾아서, 예전처럼 조각으로 나누지 않아요.
     */
    private fun decode(file: File): JSONObject {
        val started = SystemClock.elapsedRealtime()
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val w = bounds.outWidth
        val h = bounds.outHeight
        val rotation = ExifInterface(file.absolutePath).rotationDegrees

        var sample = 1
        while (max(w, h) / sample > 4096) sample *= 2
        val bmp = openBitmap(file, sample)
        val scale = bmp.width.toFloat() / w
        val found = try {
            ScanJson.reader(harder = true).read(bmp).mapNotNull { r -> ScanJson.toRead(r)?.let { it.copy(box = unscale(it.box, scale)) } }
        } finally {
            bmp.recycle()
        }

        val upW = if (rotation % 180 == 0) w else h
        val upH = if (rotation % 180 == 0) h else w
        val reads = dedup(found).map { it.copy(box = upright(it.box, rotation, w, h)) }
        return JSONObject()
            .put("width", upW).put("height", upH)
            .put("photo_path", file.absolutePath)
            .put("scans_dir", ScanJson.scansDir(this).absolutePath)
            .put("decode_ms", SystemClock.elapsedRealtime() - started)
            .put("device", ScanJson.device())
            .put("reads", ScanJson.reads(reads))
            .put("passes", org.json.JSONArray(listOf(found.size)))
    }

    private fun done(result: JSONObject) = runOnUiThread {
        setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_RESULT, result.toString()))
        finish()
    }

    private fun fail(message: String) = runOnUiThread {
        setResult(RESULT_OK, Intent().putExtra(ScanJson.EXTRA_ERROR, message))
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
        worker.shutdown()
        super.onDestroy()
    }
}
