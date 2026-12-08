package kr.goodphone.boxscan

import java.io.File
import java.nio.ByteBuffer

/**
 * 사진 한 장의 라벨 글씨(0.0.14, 찍는 화면의 [사진으로 읽기]·사진에서 읽기): 사진에서 읽힌 번호마다 그 라벨 글씨 칸을 바로 세워 잘라
 * 글씨 엔진에 한 번 넘기고 [LabelTracker]에 적어요. 사진 한 장에 번호마다 한 번이라, 아는 색일 때만 바로 정해져요(스펙 4).
 * 더 읽을 필요 없는 번호([LabelTracker.wantsRead]: 정해진 뒤 10번, 안 정해진 채 30번), 방향을 모르는 번호(데이터매트릭스로만 읽힘),
 * 글씨 칸이 사진 밖인 번호는 읽지 않아요.
 * 엔진이 준비되지 않았으면 준비만 부탁해요. 작업 스레드에서만 불러요(읽기를 기다려요).
 */
object PhotoText {
    /** 사진 한 장에 글씨 읽기로 쓰는 시간. 넘으면 남은 번호는 읽지 않아요. */
    const val BUDGET_MS = 15_000L

    /** 사진 [file](바코드를 읽은 결과 [photo], 바로 세운 사진 좌표)의 라벨 글씨를 읽어 [labels]에 적어요. 엔진에 넘긴 번호 수를 돌려줘요. */
    fun read(file: File, photo: PhotoResult, reader: TextReader, labels: LabelTracker, budgetMs: Long = BUDGET_MS): Int {
        if (reader.state != TextState.READY) {
            reader.prepare()
            return 0
        }
        val todo = ArrayList<Triple<String, String, Axis>>() // 번호, 브랜드, 글씨 칸 기준 바코드 방향
        val seen = HashSet<String>()
        for (r in photo.reads) {
            val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
            if (!seen.add(number) || !labels.wantsRead(number)) continue
            val win = TextWindows.of(brand) ?: continue
            val axis = textAxis(photo.reads, number) ?: continue
            if (!textInFrame(brand, axis, win, photo.width, photo.height)) continue
            todo += Triple(number, brand, axis)
        }
        if (todo.isEmpty()) return 0
        // 사진을 다시 열어요(바코드를 읽을 때와 같은 크기). 못 열면(메모리 부족 포함) 글씨는 읽지 않아요.
        val raw = try {
            PhotoDecoder.openRaw(file)
        } catch (e: Throwable) {
            return 0
        }
        val src = LumaSource(ByteBuffer.wrap(raw.luma.px), raw.luma.w, raw.luma.w, raw.luma.h, raw.rotation)
        val s = raw.scale
        val until = System.nanoTime() + budgetMs * 1_000_000
        var count = 0
        for ((number, brand, a) in todo) {
            val left = (until - System.nanoTime()) / 1_000_000
            if (left <= 0) break
            val win = TextWindows.of(brand) ?: continue
            val crop = labelCrop(src, Axis(a.x0 * s, a.y0 * s, a.x1 * s, a.y1 * s), win)
            val lines = try {
                reader.read(crop, minOf(TEXT_READ_CAP_MS, left)) // 한 번 읽기의 한도는 남은 시간까지
            } catch (e: Throwable) {
                null
            }
            val inWindow = lines?.let { linesIn(win, it) }
            labels.see(number, inWindow?.let { LabelParse.parse(brand, it, codeOf(photo.reads, number)) }, inWindow)
            count++
        }
        return count
    }
}
