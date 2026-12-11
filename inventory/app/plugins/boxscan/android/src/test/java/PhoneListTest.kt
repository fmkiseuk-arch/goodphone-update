package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneListTest {
    @Test fun formatIsKept() {
        val list = PhoneList()
        assertTrue(list.addScanned("갤럭시", "1112223", "자동", "SMS942EV1112223X", "CODE_128"))
        assertEquals("CODE_128", list.items[0].format)
        assertNull(list.addManual("4445556"))
        assertNull(list.items[1].format)
        // 고친 번호는 원문과 종류가 없어요
        assertNull(list.edit(0, "1112224"))
        assertEquals("고침", list.items[0].source)
        assertNull(list.items[0].format)
    }

    @Test fun scanned_numbers_are_added_once() {
        val list = PhoneList()
        assertTrue(list.addScanned("갤럭시", "1112223"))
        assertEquals(false, list.addScanned("갤럭시", "1112223"))
        assertEquals(1, list.size)
    }

    @Test fun manual_numbers_are_recognised_by_format() {
        assertEquals(Pair("아이폰", "QW3RT5YU8P"), manualNumber("qw3rt5yu8p"))
        assertEquals(Pair("아이폰", "QW3RT5YU8P"), manualNumber(" SQW3RT5YU8P "))   // 바코드처럼 S를 붙여 써도
        assertEquals(Pair("갤럭시", "1112223"), manualNumber("111 2223"))
        assertNull(manualNumber("12345"))
        assertNull(manualNumber("ABCDEFGHIJ"))    // 숫자가 없으면 아이폰 일련번호가 아니에요
        assertNull(manualNumber("352593000000016")) // IMEI
    }

    @Test fun manual_add_reports_wrong_format_and_duplicates() {
        val list = PhoneList()
        assertNull(list.addManual("1112223"))
        assertEquals(PhoneList.WRONG_FORMAT, list.addManual("12345"))
        assertEquals(PhoneList.DUPLICATE, list.addManual("1112223"))
        assertEquals("직접", list.items[0].source)
    }

    @Test fun edit_keeps_original_and_blocks_rescan_of_wrong_number() {
        val list = PhoneList()
        list.addScanned("갤럭시", "1112223")
        assertNull(list.edit(0, "1112224"))
        assertEquals(Phone("갤럭시", "1112224", "고침", original = "1112223"), list.items[0])
        assertEquals(false, list.addScanned("갤럭시", "1112223"))   // 잘못 읽힌 번호가 다시 읽혀도 안 넣어요
        assertEquals(1, list.size)
    }

    @Test fun delete_blocks_rescan_until_added_by_hand() {
        val list = PhoneList()
        list.addScanned("아이폰", "QW3RT5YU8P")
        list.delete(0)
        assertEquals(0, list.size)
        assertEquals(false, list.addScanned("아이폰", "QW3RT5YU8P"))
        assertNull(list.addManual("QW3RT5YU8P"))                    // 직접 넣으면 다시 들어가요
        assertEquals(1, list.size)
    }

    @Test fun counts_by_brand() {
        val list = PhoneList()
        list.addScanned("아이폰", "QW3RT5YU8P")
        list.addScanned("갤럭시", "1112223")
        list.addScanned("갤럭시", "4445556", source = "사진")
        assertEquals(1, list.count("아이폰"))
        assertEquals(2, list.count("갤럭시"))
        assertEquals("4445556", list.items.last().number)
    }

    // 음영 색을 정하려고: 읽혔지만 사장님이 지운 번호인지 알 수 있어야 해요(회색 "지운 번호").
    @Test fun deleted_numbers_are_known_as_removed() {
        val list = PhoneList()
        list.addScanned("갤럭시", "1112223")
        assertEquals(false, list.isRemoved("1112223"))
        list.delete(0)
        assertEquals(true, list.isRemoved("1112223"))
        assertNull(list.addManual("1112223")) // 직접 넣으면 다시 들어가고, 더는 지운 번호가 아니에요
        assertEquals(false, list.isRemoved("1112223"))
    }
}
