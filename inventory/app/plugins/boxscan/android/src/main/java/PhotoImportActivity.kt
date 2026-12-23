package kr.goodphone.boxscan

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Parcelable
import android.os.SystemClock
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * 사진 파일에서 읽기: 카톡으로 받은 라벨 사진을 [공유]로 보내거나 사진첩에서 골라서, 카메라 없이 사진 파일을 바로 읽어요.
 * (모니터에 띄운 사진을 폰으로 다시 찍으면 화면 무늬와 흐림 때문에 못 읽어요. 파일을 바로 읽으면 그런 손실이 없어요.)
 * - 들어오는 길: ① 다른 앱의 공유(ACTION_SEND / ACTION_SEND_MULTIPLE, image) ② 앱 첫 화면의 [사진에서 읽기](사진 고르기를 바로 열어요)
 * - 사진마다 몇 대를 찾았는지, 못 찾았으면 왜인지 한 줄씩 보여 줘요. 번호 목록은 복사할 수 있어요.
 * - 번호를 읽은 사진은 읽힌 박스를 칠한 사본을 남겨요(결과 화면에서 번호와 사진을 같이 보내려고).
 * - 라벨 글씨(0.0.14): 번호를 읽은 사진마다 그 번호들의 라벨 글씨를 읽어([PhotoText]) 모델·색상·용량을 찾아요. 찍는 화면과 같은 표 모으기·이름 찾는 순서예요.
 *   사진 한 장에 한 번이라 갤럭시 아는 색일 때만 바로 정해져요. 같은 사진(내용이 같은 파일)은 글씨를 한 번만 읽어요.
 * - [완료]·뒤로 가기: 읽는 중인 라벨 글씨를 마저 읽고, 배운 이름표에 적고, 앱에서 열었으면 결과(JSON)를 돌려줘요. 공유로 열렸으면 그냥 닫혀요.
 *   아직 읽는 사진이 있으면 기다릴지 지금 끝낼지 먼저 물어봐요.
 */
class PhotoImportActivity : AppCompatActivity() {
    companion object {
        const val MAX_PHOTOS = 60
        const val MAX_BYTES = 40L * 1024 * 1024
        private const val THUMB_PX = 160
        private const val INK = 0xFF17202E.toInt()
        private const val MUTED = 0xFF5B6577.toInt()
        private const val PRIMARY = 0xFF105ED6.toInt()
        private const val WARN = 0xFFB3261E.toInt()
        private const val PAGE = 0xFFF4F6FA.toInt()

        /** 사진 한 장을 읽는 일. 시험에서는 바코드 엔진(폰에서만 돌아요) 대신 가짜를 끼워요. */
        @JvmStatic
        internal var decoder: (File) -> PhotoResult = { PhotoDecoder.decode(it) }

        /** 라벨 글씨 읽기 엔진(0.0.14). 시험에서는 ML Kit(폰에서만 돌아요) 대신 가짜를 끼워요. */
        @JvmStatic
        internal var textReaderFactory: (Context) -> TextReader = { MlKitTextReader(it) }

        /** [완료]를 누른 뒤 라벨 글씨를 마저 읽는 시간의 한도. 넘으면 읽은 데까지로 끝내요. */
        const val FINISH_WAIT_MS = 30_000L

        /** [완료]를 눌렀는데 라벨 글씨를 읽는 중일 때 맨 위 줄. */
        internal const val TEXT_FINISHING = "라벨 글씨를 마저 읽고 있어요 · 바로 끝내려면 [완료]를 한 번 더 눌러 주세요"
    }

    /**
     * 사진 한 장을 읽은 것(작업 스레드에서 만들어 화면 스레드로 넘겨요). [marked] = 읽힌 박스를 칠한 사본(번호를 읽었을 때만),
     * [hash] = 파일 내용의 해시(같은 사진을 또 넣으면 라벨 글씨는 다시 안 읽어요).
     */
    private class Loaded(val file: File, val result: PhotoResult, val thumb: Bitmap?, val marked: String?, val hash: String?)

    private val worker = Executors.newSingleThreadExecutor()
    private val viewer = Executors.newSingleThreadExecutor() // 사진 크게 보기용(읽는 중에도 바로 뜨게)
    private val texter = Executors.newSingleThreadExecutor() // 라벨 글씨 읽기(0.0.14): 사진 한 장씩, 바코드 읽기와 따로(목록 줄이 먼저 떠요)
    private val phones = PhoneList()
    private val evidence = EvidenceBook() // 번호 → 그 번호가 읽힌 사진(읽힌 박스를 칠한 사본)
    private val outcomes = mutableListOf<PhotoOutcome>()
    private val photoJson = JSONArray()
    private val started = SystemClock.elapsedRealtime()
    private var waiting = 0
    private var seq = 0
    @Volatile private var finished = false
    private var delivered = false
    private var unreadDialog: AlertDialog? = null // 아직 읽는 사진이 있는데 끝내려고 할 때의 물음 창([askUnread])

    /** 모델 열쇠 표 모으기: 사진은 크고 또렷해서 한 장에 두 표(화면 스레드). */
    private val modelKeys = KeyTracker()

    /** 모델 이름표(읽기만 해요: 이름은 결과 화면에서 붙여요). 처음 쓸 때 한 번 읽어요. */
    private val modelBook by lazy { ModelBook.load(File(filesDir, "models.txt"), repair = false) }

    /** 라벨 글씨 읽기 엔진(0.0.14). 못 만들었으면 null: 0.0.13처럼 열쇠·이름표로만 이름을 찾아요. */
    private var textReader: TextReader? = null

    /** 라벨 글씨 표(번호마다 읽은 값과 표). 글씨 스레드가 적고 화면 스레드가 읽어요(안에서 잠가요). */
    private val labels = LabelTracker()

    /** 글씨를 읽은 사진의 내용 해시(글씨 스레드만 써요). */
    private val textSeen = HashSet<String>()

    /** 줄 서 있거나 읽는 중인 글씨 읽기 수([완료]가 기다릴지). */
    private val textPending = AtomicInteger()

    /** 글씨 엔진에 넘긴 번호 수(보고서 `text.photo_reads`). */
    private val photoTextReads = AtomicInteger()

    /** 라벨에서 배운 이름표(읽기만 해요: 라벨을 못 읽은 박스에 같은 열쇠의 이름). 처음 쓸 때 한 번 읽어요. */
    private val learnedBook by lazy { ModelBook.load(File(filesDir, ModelBook.LEARNED_FILE), repair = false) }

    /** 목록에 보인 폰마다 모델 줄. 뒤 사진으로 열쇠가 바뀌면(같은 박스를 다시 찍음) 다시 써요. */
    private val modelLines = mutableListOf<Pair<Phone, TextView>>()

    /** 앱 첫 화면이 열었는지(그때만 결과를 돌려줘요). 다른 앱의 [공유]로 열렸으면 결과를 받을 곳이 없어요. */
    @Volatile private var returnsResult = false

    private lateinit var summary: TextView
    private lateinit var listBox: LinearLayout
    private lateinit var copy: Button

    private val picker = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> addUris(uris) }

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
        ScanCrew.look(this)
        HideRecents.apply(this, HideRecents.wantedFor(this)) // 관리자 [설정] 최근 앱 화면 가리기(2차 점검 SCAN-4)
        returnsResult = callingActivity?.packageName == packageName
        summary = label("", 18f, INK, bold = true)
        val how = label("카톡에서 사진을 열고 [공유] → [굳폰 재고]를 누르거나, 아래 [사진 더 고르기]로 사진첩에서 골라요. 라벨이 사진에 크게 나올수록 잘 읽혀요. 읽은 사진을 누르면 어느 박스가 읽혔는지 초록으로 칠해서 크게 보여 줘요.", 13f, MUTED).apply {
            setPadding(0, dp(4), 0, dp(8))
        }
        listBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        copy = button("번호 복사") { copyNumbers() }
        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(button("사진 더 고르기") { picker.launch("image/*") }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(copy, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(PAGE)
            addView(
                LinearLayout(this@PhotoImportActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(16), dp(16), dp(16), dp(8))
                    addView(label("사진에서 번호 읽기", 13f, MUTED))
                    addView(summary)
                    addView(how)
                    addView(ScrollView(this@PhotoImportActivity).apply { addView(listBox) }, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
                    addView(buttons)
                    addView(button("완료", primary = true) { finishWithResult() }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
                },
                LinearLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT),
            )
        }
        padForSystemBars(root)
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finishWithResult()
        })
        // 라벨 글씨 읽기(0.0.14): 부품이 없으면 지금 내려받기를 부탁해요. 엔진을 못 만들어도 번호는 0.0.13처럼 읽어요.
        try {
            val reader = textReaderFactory(this)
            textReader = reader
            reader.prepare()
        } catch (e: Throwable) {
            // 글씨 읽기를 못 써도 번호와 열쇠·이름표는 그대로예요
        }
        render()
        worker.execute { ScanJson.pruneScans(this) }
        if (savedInstanceState == null) {
            val shared = sharedUris(intent)
            // 공유로 받은 사진이 있으면 바로 읽고, 없으면(앱에서 열었으면) 사진 고르기를 열어요.
            // 고르기 화면은 이 화면이 다 뜬 뒤에 열어요(만드는 도중에 열면 일부 폰에서 결과를 못 받아요).
            if (shared.isNotEmpty()) addUris(shared) else window.decorView.post { if (!finished) picker.launch("image/*") }
        }
    }

    /** 공유 인텐트에 담긴 사진 주소들(한 장 또는 여러 장). */
    @Suppress("DEPRECATION")
    private fun sharedUris(intent: Intent?): List<Uri> = try {
        // 다른 앱이 보낸 것이라 사진 주소(Uri)가 아닐 수도 있어요. 주소인 것만 받아요(잘못된 것이 와도 앱이 꺼지지 않게).
        when (intent?.action) {
            Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Parcelable>(Intent.EXTRA_STREAM) as? Uri)
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Parcelable>(Intent.EXTRA_STREAM).orEmpty().filterIsInstance<Uri>()
            else -> emptyList()
        }
    } catch (e: RuntimeException) {
        emptyList()
    }

    private fun addUris(uris: List<Uri>) {
        // 다른 앱이 건넨 사진 주소(content://)만 받아요(파일 경로를 직접 건네는 것은 받지 않아요).
        val uris = uris.filter { it.scheme == "content" }
        val room = (MAX_PHOTOS - outcomes.size - waiting).coerceAtLeast(0)
        if (uris.size > room) Toast.makeText(this, "한 번에 ${MAX_PHOTOS}장까지만 읽어요", Toast.LENGTH_LONG).show()
        for (uri in uris.take(room)) {
            waiting++
            val index = ++seq
            worker.execute {
                val loaded = try { load(uri, index) } catch (e: Throwable) { null }
                loaded?.let { readText(it) }
                runOnUiThread { onLoaded(index, loaded) }
            }
        }
        render()
    }

    /** 작업 스레드: 사진을 앱 폴더로 옮겨 담고(공유 권한은 이 화면이 떠 있는 동안만 있어요) 바코드를 읽어요. */
    private fun load(uri: Uri, index: Int): Loaded? {
        val file = File(ScanJson.scansDir(this), "import-${System.currentTimeMillis()}-$index.img")
        val input = contentResolver.openInputStream(uri) ?: return null
        val digest = MessageDigest.getInstance("SHA-256")
        input.use { src ->
            file.outputStream().use { dst ->
                val buf = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val n = src.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > MAX_BYTES) {
                        dst.close()
                        file.delete()
                        return null
                    }
                    dst.write(buf, 0, n)
                    digest.update(buf, 0, n)
                }
            }
        }
        // 내용으로 종류를 알아내 확장자를 붙여요(결과를 보낼 때 사진으로 열리게).
        val head = ByteArray(12)
        val got = file.inputStream().use { it.read(head) }
        val named = File(file.parentFile, "${file.nameWithoutExtension}.${imageExtension(head.copyOf(got.coerceAtLeast(0)))}")
        val saved = if (file.renameTo(named)) named else file
        val result = decoder(saved)
        // 번호를 읽었으면, 읽힌 박스를 표시한 사본을 남겨요(사장님: 사진과 일련번호를 같이 보내기).
        // 결과 화면에서 보내는 데 쓰는 것이라, 다른 앱의 [공유]로 열렸을 때(결과 화면이 없어요)는 만들지 않아요.
        val marked = if (returnsResult && hasPhoneNumber(result.reads)) {
            File(saved.parentFile, "marked-${saved.nameWithoutExtension}.jpg").takeIf { EvidenceMaker.savePhotoCopy(saved, result.reads, result.width, null, it) }
        } else {
            null
        }
        val hash = digest.digest().joinToString("") { "%02x".format(it) }
        return Loaded(saved, result, PhotoDecoder.preview(saved, THUMB_PX), marked?.absolutePath, hash)
    }

    /**
     * 작업 스레드: 사진 한 장의 라벨 글씨 읽기를 글씨 스레드에 맡겨요(0.0.14). 번호를 읽은 사진만, 엔진이 준비됐을 때만 읽어요
     * (받는 중이면 내려받기만 다시 부탁하고, 그 사진은 0.0.13처럼 열쇠·이름표로만). 같은 사진(내용 해시)은 한 번만 읽어요:
     * 같은 그림을 두 번 읽은 것을 '두 번 같게'로 세면 아이폰이 사진 한 장으로 정해져요.
     */
    private fun readText(loaded: Loaded) {
        val reader = textReader ?: return
        if (finished || !hasPhoneNumber(loaded.result.reads)) return
        if (reader.state != TextState.READY) {
            reader.prepare()
            return
        }
        textPending.incrementAndGet()
        try {
            texter.execute {
                try {
                    if (loaded.hash == null || textSeen.add(loaded.hash)) {
                        photoTextReads.addAndGet(PhotoText.read(loaded.file, loaded.result, reader, labels))
                    }
                } catch (e: Throwable) {
                    // 글씨를 못 읽어도 사진의 번호는 그대로예요
                } finally {
                    textPending.decrementAndGet()
                    runOnUiThread { if (!finished) render() }
                }
            }
        } catch (e: RejectedExecutionException) {
            textPending.decrementAndGet() // [완료]를 눌러 더는 안 받아요
        }
    }

    /**
     * 사진을 크게 띄우고 읽힌 바코드에 음영을 칠해요(사장님 제안: 여러 박스가 찍힌 사진에서 어느 것이 읽혔는지 바로 보이게).
     * 초록 = 번호를 읽은 박스, 흰 테두리 = 다른 바코드만 읽힌 곳, 아무 표시 없음 = 못 읽은 박스.
     */
    private fun showPhoto(loaded: Loaded) {
        viewer.execute {
            val bmp = PhotoDecoder.preview(loaded.file, 1600)
            runOnUiThread {
                if (bmp == null) return@runOnUiThread
                if (finished || isDestroyed) {
                    bmp.recycle()
                    return@runOnUiThread
                }
                AlertDialog.Builder(this)
                    .setView(ScrollView(this).apply { addView(MarkedPhotoView(this@PhotoImportActivity, bmp, loaded.result.reads, loaded.result.width)) })
                    .setPositiveButton("닫기", null)
                    .setOnDismissListener { bmp.recycle() }
                    .show()
            }
        }
    }

    /** 화면 스레드: 사진 한 장의 결과를 목록에 넣어요. */
    private fun onLoaded(index: Int, loaded: Loaded?) {
        waiting--
        if (finished || isDestroyed) return
        val outcome = if (loaded == null) {
            // 못 연 사진도 결과에 남겨요(보고서에서 "몇 장을 못 열었는지" 보이게)
            photoJson.put(
                JSONObject().put("path", "").put("failed", true).put("found", 0).put("width", 0).put("height", 0)
                    .put("decode_ms", 0).put("steps", JSONArray()).put("skew", 0.0).put("reads", JSONArray()),
            )
            PhotoOutcome(emptyList(), 0, 0, failed = true)
        } else {
            modelKeys.see(loaded.result.reads, PHOTO_WEIGHT)
            val added = mutableListOf<Phone>()
            var already = 0
            val seen = HashSet<String>() // 갤럭시 라벨은 같은 번호가 두 줄이라, 사진 한 장 안에서는 한 번만 세요
            for (r in loaded.result.reads) {
                val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
                if (!seen.add(number)) continue
                if (phones.addScanned(brand, number, "사진", r.raw, r.format)) added += phones.items.last() else already++
                loaded.marked?.let { evidence.put(number, it) } // 번호마다 처음 읽힌 사진을 붙여요
            }
            photoJson.put(
                JSONObject()
                    .put("path", loaded.file.absolutePath)
                    .put("found", seen.size)
                    .put("width", loaded.result.width)
                    .put("height", loaded.result.height)
                    .put("decode_ms", loaded.result.decodeMs)
                    .put("steps", JSONArray(loaded.result.steps))
                    .put("skew", loaded.result.skew.toDouble())
                    .put("reads", ScanJson.reads(loaded.result.reads)),
            )
            PhotoOutcome(added, already, loaded.result.reads.size)
        }
        outcomes += outcome
        listBox.addView(row(index, outcome, loaded))
        render()
    }

    /** 사진 한 장: 작은 그림, 한 줄 설명, 찾은 번호들. */
    private fun row(index: Int, outcome: PhotoOutcome, loaded: Loaded?) = LinearLayout(this).apply {
        val thumb = loaded?.thumb
        if (loaded != null) setOnClickListener { showPhoto(loaded) }
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setBackgroundColor(Color.WHITE)
        setPadding(dp(10), dp(10), dp(10), dp(10))
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { bottomMargin = dp(8) }
        addView(
            ImageView(this@PhotoImportActivity).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                setBackgroundColor(PAGE)
                if (thumb != null) setImageBitmap(thumb)
            },
            LinearLayout.LayoutParams(dp(56), dp(72)).apply { rightMargin = dp(12) },
        )
        addView(
            LinearLayout(this@PhotoImportActivity).apply {
                orientation = LinearLayout.VERTICAL
                addView(label(photoLine(index, outcome), 14f, if (outcome.unread) WARN else MUTED))
                for (p in outcome.added) {
                    addView(label("${p.brand} ${p.number}", 19f, INK, bold = true))
                    addView(label("", 14f, MUTED).also { modelLines += p to it })
                    p.raw?.let { addView(label("${it}에서 읽었어요", 12f, MUTED)) }
                }
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f),
        )
    }

    private fun render() {
        summary.text = importSummary(outcomes, waiting)
        copy.isEnabled = phones.size > 0
        if (modelLines.isEmpty()) return
        // 이름 찾는 순서(0.0.14, 찍는 화면과 같아요): 자기 라벨 → 이름표의 상품 바코드 → 같은 상품 바코드 박스 → 이름표의 모델 코드 → 같은 모델 코드 박스
        val items = phones.items.toList()
        val keys = items.associate { it.number to modelKeys.keysFor(it) }
        val set = LabelNames.collect(items, labels, keys, learnedBook, book = modelBook)
        val lines = LabelNames.lines(items, set, keys, modelBook, LineStyle.PHOTO)
        // 완성본: 상품 바코드가 옆 박스 것으로 드러난 박스는 그 상품 바코드를 빼고 봐요([LabelSet.trusted])
        for ((p, view) in modelLines) showModel(view, lines[p.number]?.first, set.trusted(p.number, keys[p.number]))
    }

    /**
     * 폰 한 대의 모델 줄: 이름이 있으면 진한 글씨, 없으면 상태 안내. 어디서 온 이름인지는 안 붙여요(찍는 화면 [목록]의 줄처럼. 결과 화면에서 보여요).
     * 카톡 [공유]로 열렸으면 결과 화면이 없어서, 처음 보는 모델은 "결과 화면에서 이름을 붙여 주세요" 없이 짧게 알려요.
     */
    private fun showModel(view: TextView, shown: ModelLine?, keys: Keys?) {
        val photo = shown ?: modelBook.line(keys, LineStyle.PHOTO)
        val line = if (photo.state == ModelState.NEW && !returnsResult) modelBook.line(keys, LineStyle.SHORT) else photo
        val named = line.state == ModelState.NAMED
        view.text = line.text
        view.setTypeface(null, if (named) Typeface.BOLD else Typeface.NORMAL)
        view.setTextColor(if (named) INK else MUTED)
    }

    private fun copyNumbers() {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        clipboard.setPrimaryClip(ClipData.newPlainText("폰클 번호", clipboardText(phones.items)))
        Toast.makeText(this, "${phones.size}대 번호를 복사했어요", Toast.LENGTH_SHORT).show()
    }

    /**
     * [완료]·뒤로 가기. 읽는 중이거나 줄 서 있는 라벨 글씨가 있으면 마저 읽고 끝내요(설계 점검 1.7: 끊지 않고 [FINISH_WAIT_MS]까지 기다려요.
     * 끊으면 그 박스는 모델 모름이 돼요). 기다리는 동안 한 번 더 누르면 읽은 데까지로 바로 끝내요.
     * 아직 읽는 사진이 있으면 끝내지 않고 먼저 물어봐요([askUnread]). [dropUnread] = 그 사진은 빼고 지금 끝내기를 골랐어요.
     */
    private fun finishWithResult(dropUnread: Boolean = false) {
        if (delivered) return
        if (finished) {
            deliver() // 글씨를 기다리는 중에 한 번 더 눌렀어요
            return
        }
        if (waiting > 0 && !dropUnread) {
            askUnread()
            return
        }
        finished = true
        texter.shutdown() // 줄 선 글씨 읽기는 마저 해요(shutdownNow로 끊지 않아요). 새로 읽힌 사진의 글씨는 더 안 받아요
        if (textPending.get() == 0) {
            deliver()
            return
        }
        summary.text = TEXT_FINISHING
        Thread {
            try {
                texter.awaitTermination(FINISH_WAIT_MS, TimeUnit.MILLISECONDS)
            } catch (e: InterruptedException) {
                // 기다리다 말아도 읽은 데까지로 끝내요
            }
            runOnUiThread { deliver() }
        }.start()
    }

    /** 아직 읽는 사진이 있는데 끝내려고 할 때: 말없이 빼고 닫지 않고, 기다릴지 지금 끝낼지 물어봐요(최종 점검 APPSCAN-4). */
    private fun askUnread() {
        if (unreadDialog?.isShowing == true) return // 급하게 두 번 눌러도 창은 하나예요
        unreadDialog = AlertDialog.Builder(this)
            .setMessage("아직 ${waiting}장을 읽는 중이에요. 지금 끝내면 그 사진은 결과에 없어요")
            .setPositiveButton("지금 끝내기") { _, _ -> finishWithResult(dropUnread = true) }
            .setNegativeButton("더 기다리기", null)
            .show()
    }

    /** 화면 스레드: 배운 이름표에 적고, 앱에서 열었으면 결과(JSON)를 돌려주고 닫아요. 한 번만 해요. */
    private fun deliver() {
        if (delivered || isDestroyed) return
        delivered = true
        val items = phones.items.toList()
        val keys = items.associate { it.number to modelKeys.keysFor(it) }
        val set = LabelNames.collect(items, labels, keys, learnedBook, book = modelBook)
        // 0.0.14: 정해진 라벨 이름을 배운 이름표에(찍는 화면과 같은 규칙). 공유로 열렸어도 이 폰의 다음 목록에 써요.
        try {
            ModelBook.learnInto(filesDir, LabelNames.lessons(items, set, keys, modelBook) { labels.strong(it.number) })
        } catch (e: Throwable) {
            // 못 적어도 결과는 그대로예요
        }
        // 결과는 이 앱(첫 화면)이 열었을 때만 돌려줘요. 다른 앱이 공유로 열었으면 돌려주지 않아요.
        if (returnsResult) {
            val list = JSONArray().apply {
                items.forEach { p ->
                    val k = keys[p.number]
                    put(
                        JSONObject().put("brand", p.brand).put("number", p.number).put("source", p.source)
                            .put("original", p.original ?: JSONObject.NULL).put("raw", p.raw ?: JSONObject.NULL)
                            .put("format", p.format ?: JSONObject.NULL) // 0.1.0: 번호를 꺼낸 바코드 종류
                            .put("photo", evidence.pathOf(p.number) ?: JSONObject.NULL)
                            // 완성본: 옆 박스 것으로 드러난 상품 바코드는 싣지 않아요([LabelSet.trusted], 찍는 화면과 같아요)
                            .put("code", k?.code ?: JSONObject.NULL).put("gtin", set.trusted(p.number, k)?.gtin ?: JSONObject.NULL)
                            .put("doubt", k?.doubt ?: false)
                            .putLabel(set, p.number, k), // 0.0.14: 자기 라벨·label_doubt·code_one_colour
                    )
                }
            }
            val reader = textReader
            val result = JSONObject()
                .put("duration_ms", SystemClock.elapsedRealtime() - started)
                .put("scans_dir", ScanJson.scansDir(this).absolutePath)
                .put("device", ScanJson.device())
                .put("photos", photoJson)
                .put("phones", list)
                // 0.0.14: 열쇠 → 옮길 이름, 번호 → 라벨 글씨 보고서(너무 크면 slim이 빼요), 글씨 읽기 상태(사진에서 읽은 번호 수)
                .put("label_keys", set.keysJson())
                .put("labels", JSONObject().apply { items.forEach { put(it.number, labels.report(it.number)) } })
                .put("text", ScanJson.text(reader?.state ?: TextState.UNAVAILABLE, 0, 0L, photoTextReads.get(), reader?.lastError))
            setResult(RESULT_OK, ScanJson.resultIntent(this, result, "import"))
        }
        finish()
    }

    override fun onDestroy() {
        finished = true
        unreadDialog?.dismiss() // 물음 창이 떠 있는 채로 시스템이 화면을 닫을 때 창이 남지 않게
        worker.shutdownNow()
        viewer.shutdownNow()
        texter.shutdownNow() // 결과를 돌려준 뒤(또는 화면이 사라질 때) 남은 글씨 읽기는 그만해요
        textReader?.close()
        super.onDestroy()
    }
}
