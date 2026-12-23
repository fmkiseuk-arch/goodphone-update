//! 한도와 기한(약속 0-5, 4-1 · 설계 4-2, 4-5). 때는 ms(`i64`), 크기는 바이트예요.

const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;
const DAY_MS: i64 = 24 * HOUR_MS;

/// JSON 요청 본문 1MB.
pub const JSON_MAX: usize = 1_048_576;
/// 사진 한 장 8MB.
pub const PHOTO_MAX: usize = 8_388_608;
/// 한 묶음·한 번의 미리 검사에 넣는 폰 수.
pub const UNITS_MAX: usize = 500;
/// 한 대에 붙는 사진 수.
pub const PHOTOS_PER_UNIT: usize = 4;
/// 사유·비고 글자 수(`chars().count()`).
pub const TEXT_MAX: usize = 200;
/// 이름 글자 수.
pub const NAME_MAX: usize = 60;

/// 출퇴근 입구(자바스크립트)가 빈칸으로 보는 글자예요(`trim()`과 `\s`가 같아요). 러스트의 `is_whitespace`와는 두
/// 글자가 달라요: U+FEFF는 입구만, U+0085는 러스트만 빈칸으로 봐요.
pub fn gateway_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

/// 입구가 보기에 빈칸뿐인 글(빈 글도). 이런 비밀번호·이름을 보내면 입구가 `bad_request`로 답하니 서버가 먼저 막아요.
pub fn gateway_blank(s: &str) -> bool {
    s.chars().all(gateway_space)
}

/// 입구가 세는 이름 길이: 빈칸을 모두 뺀 뒤의 UTF-16 단위 수(이모지 한 글자가 2예요). `NAME_MAX`를 넘으면 입구가
/// `bad_request`로 답해요.
pub fn gateway_name_len(name: &str) -> usize {
    name.chars()
        .filter(|c| !gateway_space(*c))
        .map(char::len_utf16)
        .sum()
}
/// 송장번호 글자 수.
pub const TRACKING_MAX: usize = 40;
/// 붙여 넣은 모델 글(`name_text`)의 글자 수(붙여넣기 입고 설계 3-4).
pub const NAME_TEXT_MAX: usize = 120;
/// PC [입고하기] 본문 4MB: 500줄의 글이 모두 한글이거나 사진 20장의 바코드가 가득이어도 들어가요.
pub const INTAKE_BODY_MAX: usize = 4_194_304;
/// [입고하기]에서 한 번에 묻는 사진 수와 사진 한 장의 바코드 수(붙여넣기 입고 설계 3-6).
pub const INTAKE_PHOTOS_MAX: usize = 20;
pub const INTAKE_BARCODES_MAX: usize = 200;
/// [입고하기] 모델 찾기 답의 줄 수(붙여넣기 입고 설계 3-5).
pub const INTAKE_MODELS_MAX: usize = 50;
/// 돈(입고가·출고가)은 0부터 이 값까지의 정수(원)예요.
pub const MONEY_MAX: i64 = 100_000_000;

/// 기기 열쇠: 마지막으로 쓴 때부터 60일.
pub const KEY_DEVICE_IDLE_MS: i64 = 60 * DAY_MS;
/// 묶음 열쇠: 준 때부터 24시간.
pub const KEY_BATCH_MS: i64 = 24 * HOUR_MS;
/// 묶음 열쇠로 새로 등록하는 것은 준 때부터 2시간 안에 누른 것만 돼요.
pub const BATCH_REGISTER_MS: i64 = 2 * HOUR_MS;
/// 승인 대기표 24시간.
pub const WAIT_TICKET_MS: i64 = 24 * HOUR_MS;
/// PC 로그인 12시간(계획 1B가 써요).
pub const PC_SESSION_MS: i64 = 12 * HOUR_MS;

/// (이름, 기기)로 이만큼 틀리면 잠가요.
pub const LOCK_PAIR_N: i64 = 5;
/// (이름, 기기) 잠금 10분.
pub const LOCK_PAIR_MS: i64 = 10 * MINUTE_MS;
/// 같은 접속 주소에서 1시간에 이만큼 넘게 틀리면 그 주소의 로그인을 잠가요.
pub const LOCK_IP_N: i64 = 20;
/// 주소의 틀림을 세는 시간이자 잠그는 시간(1시간).
pub const LOCK_IP_MS: i64 = HOUR_MS;
/// 이름마다 하루에 이만큼 넘게 틀리면 알려요.
pub const ALERT_NAME_DAY: i64 = 10;
/// 서버 전체에서 1시간에 이만큼 넘게 틀리면 알려요.
pub const ALERT_ALL_HOUR: i64 = 50;
/// 관리자 비밀번호가 하루에 이만큼 넘게 틀리면 알려요.
pub const ALERT_ADMIN_DAY: i64 = 5;

/// 오늘 근무를 기억해 두는 시간 10분.
pub const WORK_MEMORY_MS: i64 = 10 * MINUTE_MS;
/// 접수처럼 '일하지 않음'으로 바로 막는 곳과 앱을 열 때(`/me`)는 기억한 답이 이보다 오래됐으면 입구에 한 번 더 물어요(5초).
pub const WORK_RECHECK_MS: i64 = 5_000;
/// 받은 때가 [등록]보다 이만큼 넘게 늦으면 늦게 도착한 묶음이에요(30분).
pub const LATE_MS: i64 = 30 * MINUTE_MS;
/// [등록] 시각이 받은 때보다 이만큼 넘게 늦으면 폰 시계를 믿지 않아요(5분).
pub const PHONE_AHEAD_MS: i64 = 5 * MINUTE_MS;
/// [등록] 시각이 받은 때보다 이만큼 넘게 이르면 폰 시계를 믿지 않아요(15일).
pub const PHONE_BEHIND_MS: i64 = 15 * DAY_MS;
/// 폰 시계 차이(`clock_offset_ms`)의 크기가 이만큼 넘으면 표시해요(5분).
pub const OFFSET_FLAG_MS: i64 = 5 * MINUTE_MS;
/// 최근 입고 14일.
pub const RECENT_MS: i64 = 14 * DAY_MS;
/// [최근 확인]의 날짜 거르기는 서버 오늘부터 이만큼 앞의 날까지만 받아요(92일, 화면 U3).
pub const RECENT_MAX_DAYS: i64 = 92;
/// 시험 묶음은 6시간 뒤에 반려해요.
pub const TEST_BATCH_MS: i64 = 6 * HOUR_MS;
/// 고객분출이 이만큼 넘게 이어지면 확인할 것에 나와요(4일, 2단계 약속 0-3).
pub const CUSTOMER_OUT_CHECK_MS: i64 = 4 * DAY_MS;
/// 보낸 지 이만큼 넘었는데 남은 폰이 있으면 늦은 이동이에요(24시간, 2단계 약속 0-3).
pub const MOVE_LATE_MS: i64 = 24 * HOUR_MS;
/// 모델 찾기 `q`: 빈칸을 뺀 글자 수 2~40(2단계 약속 0-2).
pub const STOCK_Q_MIN: usize = 2;
pub const STOCK_Q_MAX: usize = 40;
/// 모델 찾기 답의 줄 수(넘으면 `more: true`, 2단계 약속 0-2).
pub const STOCK_ROWS_MAX: usize = 50;
/// 재고조사 한 번의 번호 수(2단계 약속 0-2).
pub const STOCKTAKE_MAX: usize = 2_000;
/// PC 재고조사 목록은 최근 30일(2단계 약속 3-1).
pub const STOCKTAKE_LIST_MS: i64 = 30 * DAY_MS;

/// 남은 디스크가 이보다 적으면 사진을 받지 않아요(2GB).
pub const DISK_MIN: u64 = 2_147_483_648;
/// 서버 시계가 구글 시각과 이만큼 넘게 다르면 쓰기를 멈춰요(1시간).
pub const CLOCK_WRONG_MS: i64 = HOUR_MS;
/// 열쇠의 '마지막으로 쓴 때'는 이 간격이 지났을 때만 고쳐 적어요(1시간).
pub const TOUCH_EVERY_MS: i64 = HOUR_MS;
/// 폰은 사진을 길어야 7일 들고 있어요. 그보다 오래 기다린 사진은 잃어버린 것으로 봐요.
pub const PHOTO_LOST_MS: i64 = 7 * DAY_MS;

/// 본문을 다 읽기 전에 답이 정해졌을 때 버리며 읽는 본문의 한도(64MB).
pub const DRAIN_MAX: usize = 67_108_864;
/// 출퇴근 입구의 답을 읽는 한도(8MB). 약속 3-6의 가장 큰 답인 `backup_get` 조각 4MB의
/// base64(약 5.6MB)와 봉투가 들어가요.
pub const DOOR_REPLY_MAX: u64 = 8_388_608;

// ── 판매 ①(계획 3B, 약속 0장) ──
/// 제로노트 답 하나의 한도(8MB).
pub const SALES_REPLY_MAX: u64 = 8_388_608;
/// 자료 묶음 하나의 한도(6MB, 압축 전 JSON).
pub const SALES_SNAP_MAX: usize = 6_291_456;
/// 그림 하나의 한도(2MB).
pub const SALES_IMG_MAX: u64 = 2_097_152;
/// 받기 한 번에 적는 달라진 것의 줄 수.
pub const SALES_CHANGES_MAX: usize = 500;
/// 받기 한 번에 새로 부르는 단말 색상 수.
pub const SALES_COLORS_PER_RUN: usize = 200;
/// 상세를 기억하는 시간(6시간).
pub const SALES_DETAIL_TTL_MS: i64 = 21_600_000;
/// 제로노트에 없는 상세(빈 답)를 기억하는 시간(1시간).
pub const SALES_DETAIL_NONE_MS: i64 = 3_600_000;
/// 기억하는 상세 수.
pub const SALES_DETAIL_MAX: usize = 2000;
/// 매일 받기를 시작하는 KST 시각(09:15 = 555분).
pub const SALES_AT_KST_MIN: i64 = 555;
/// 자료 묶음 파일이 없어서 받은 뒤 다시 받기까지(60분).
pub const SALES_MISSING_GAP_MS: i64 = 3_600_000;
/// 그림 받기 실패를 기억하는 시간(10분).
pub const SALES_IMG_FAIL_MS: i64 = 600_000;
/// 제로노트 부름 하나의 시간 한도(20초).
pub const SALES_CALL_TIMEOUT_MS: u64 = 20_000;
/// 제로노트를 같이 부르는 일꾼 수.
pub const SALES_AT_ONCE: usize = 4;
/// 부름 하나를 다시 하는 횟수.
pub const SALES_RETRIES: u32 = 3;
/// 다시 해도 안 된 부름이 연달아 이만큼이면 받기를 멈춰요.
pub const SALES_STOP_AFTER: u32 = 5;
/// 공시 목록을 부를 때 넣는 시작 날(사본 그대로).
pub const SALES_SINCE: &str = "2024-06-01";
/// 관리 값 목록 하나의 줄 수 한도.
pub const SALES_ROWS_MAX: usize = 5000;

// ---- 판매 ② 접수(약속 0-2·0-3) ----

/// 접수 몸 크기 한도(32KB).
pub const SLIP_BODY_MAX: usize = 32_768;
/// 접수 답이 첫 장부 넣기를 기다리는 시간(6초).
pub const SLIP_WAIT_MS: u64 = 6_000;
/// 같은 일련번호 접수를 막는 날 수.
pub const SLIP_DUP_DAYS: i64 = 30;
/// [내 접수]가 보여 주는 날 수(오늘 포함).
pub const SLIP_MINE_DAYS: i64 = 7;
/// 판매사 한 사람이 하루(한국 날짜)에 낼 수 있는 접수 수. 접수번호는 모든 매장이 하루 9,999건을 같이 써서,
/// 한 사람이 다 써 버리지 못하게 해요(전체 점검 AUTH-6). 개통실 · 관리자는 한도가 없어요.
pub const SLIP_DAY_MAX_PER_PERSON: i64 = 100;
/// 장부 넣기를 다시 하는 첫 간격(30초). n번째 실패 뒤 `min(30초 × 2^(n−1), 10분)`.
pub const LEDGER_RETRY_MIN_MS: i64 = 30_000;
/// 장부 넣기를 다시 하는 가장 긴 간격(10분). 장부 연결·모양 거절도 이 간격이에요.
pub const LEDGER_RETRY_MAX_MS: i64 = 600_000;
/// 뒤의 일 시계 한 번에 보내는 접수 수.
pub const LEDGER_PER_TICK: usize = 5;
/// 이만큼 지나도 안 들어간 접수는 '못 넣음'(10분).
pub const LEDGER_STUCK_MS: i64 = 600_000;
/// 장부 목록을 매일 받는 KST 시각(09:30 = 570분).
pub const LEDGER_LISTS_AT_KST_MIN: i64 = 570;
/// 장부 이름표 한 종류의 줄 수 한도.
pub const LEDGER_NAMES_MAX: usize = 5000;
/// 장부 이름표 한 칸 글의 길이 한도.
pub const LEDGER_NAME_LEN: usize = 100;
/// PC [접수] 목록의 기본 날 수(오늘 포함, 한국 날짜, 판매 ② 약속 0-2).
pub const SLIP_LIST_DAYS: i64 = 7;
/// PC [접수] 목록의 가장 긴 날 수.
pub const SLIP_LIST_DAYS_MAX: i64 = 31;
/// PC [접수] 목록의 가장 많은 줄.
pub const SLIP_LIST_MAX: i64 = 500;
/// 이름표가 필요한 값(`needed`)을 찾는 접수의 기간(30일, 판매 ② 약속 3장).
pub const LEDGER_NEEDED_DAYS: i64 = 30;

// ── 판매 ③ 서식지(약속 0-2 · 0-3) ──
/// 위치표의 서식 수.
pub const FORMS_DOCS_MAX: usize = 300;
/// 한 서식의 장 수.
pub const FORMS_DOC_PAGES_MAX: usize = 20;
/// 모든 장 수.
pub const FORMS_PAGES_MAX: usize = 1000;
/// 한 장의 칸 수.
pub const FORMS_PAGE_ITEMS_MAX: usize = 300;
/// 모든 칸 수.
pub const FORMS_ITEMS_MAX: usize = 20_000;
/// 규칙 줄 수.
pub const FORMS_RULES_MAX: usize = 500;
/// 서식의 `only` 유형 수.
pub const FORMS_ONLY_MAX: usize = 10;
/// 위치표 판 `v`의 글자 수(안내장 문구 파일 판도 같아요).
pub const FORMS_V_MAX: usize = 40;
/// 안내장 문구 파일 몸(256KB, 판매 ③-2 설계 5-2).
pub const NOTICE_KIT_MAX: usize = 262_144;
/// 안내장 문구 숫자 항목의 가장 큰 값.
pub const NOTICE_NUM_MAX: i64 = 10_000_000;
/// 안내장 문구 글 항목의 글자 수.
pub const NOTICE_TEXT_MAX: usize = 1_500;
/// 안내장 문구 목록 항목의 줄 수 · 한 줄 글자 수.
pub const NOTICE_LIST_MAX: usize = 12;
pub const NOTICE_LINE_MAX: usize = 600;
/// 서식 이름 글자 수.
pub const FORMS_NAME_MAX: usize = 80;
/// 칸 값·조건 글자 수.
pub const FORMS_K_MAX: usize = 200;
/// 칸 색 글자 수(그림 칠 `#ng`의 '바탕색>바꿀 색>글씨색>바꿀 글씨색'은 45자쯤이라 넉넉히).
pub const FORMS_COL_MAX: usize = 80;
/// 그림 경로 글자 수.
pub const FORMS_PATH_MAX: usize = 200;
/// `store_fmt` 글자 수.
pub const FORMS_FMT_MAX: usize = 40;
/// 바탕 그림 한 장의 한도(8MB).
pub const FORMS_BG_MAX: u64 = 8_388_608;
/// 바탕 그림 받기 실패를 기억하는 시간(10분).
pub const FORMS_BG_FAIL_MS: i64 = 600_000;
/// 미리 받기에서 한 장 받은 뒤 쉬는 시간(1초).
pub const FORMS_BG_GAP_MS: u64 = 1_000;
/// 장 확인 메모(글자 수) · 장 옮기기 한도(px, ±).
pub const FORMS_MEMO_MAX: usize = 200;
pub const FORMS_MOVE_MAX: i64 = 200;
/// 서식지 설정 글: 매장·대리점 서식지 이름 40자, 매장 전화 20자(판매 ③ 약속 0-2).
pub const FORMS_CONF_NAME_MAX: usize = 40;
pub const FORMS_CONF_PHONE_MAX: usize = 20;
/// 접수 몸의 인쇄 값 `form`(약속 1-7): 다시 쓴 JSON 글 8KB.
pub const FORMS_FORM_MAX: usize = 8_192;
/// `form.docs`의 서식 수.
pub const FORMS_FORM_DOCS_MAX: usize = 40;
/// `form.vals`의 값 열쇠 수.
pub const FORMS_FORM_VALS_MAX: usize = 200;
/// `form.c`의 체크 열쇠 수.
pub const FORMS_FORM_C_MAX: usize = 100;
/// `form.n`의 이름 열쇠 수.
pub const FORMS_FORM_N_MAX: usize = 20;
/// `form`의 값 글(`vals`·`n`·`card_info`) 길이.
pub const FORMS_FORM_TEXT_MAX: usize = 200;
/// 폰클 들여오기 몸(파일의 base64 글이 들어요) 6MB · 풀어 낸 파일 4MB(폰클 들여오기 설계 2-9).
pub const PK_BODY_MAX: usize = 6 * 1_048_576;
pub const PK_FILE_MAX: usize = 4 * 1_048_576;
/// [지난 들여오기] 목록 줄 수.
pub const PK_LIST_MAX: i64 = 20;
/// 단가표 올리기 몸(파일의 base64 글이 들어요) 22MB · 풀어 낸 파일 16MB(판매 ④ 설계 5-1).
pub const PRICE_BODY_MAX: usize = 22 * 1_048_576;
pub const PRICE_FILE_MAX: usize = 16 * 1_048_576;
/// [지난 단가표] 목록 줄 수.
pub const PRICE_LIST_MAX: usize = 20;
/// 단가표 기종 이름 · 상담 단말 이름 글자 수(시세표 이름 칸이 길어요).
pub const PRICE_NAME_MAX: usize = 80;
/// 단가표 설정: 기종 맞추기 줄 수 · 추가 조건 줄 수 · 공통 조건 줄 수.
pub const PRICE_MATCH_MAX: usize = 2000;
pub const PRICE_EXTRA_MAX: usize = 500;
pub const PRICE_COND_MAX: usize = 100;
/// 단가표 설정 몸(기종 맞추기 2000줄이 들어가요).
pub const PRICE_CONF_BODY_MAX: usize = 4 * 1_048_576;
