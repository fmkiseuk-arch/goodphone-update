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
/// 송장번호 글자 수.
pub const TRACKING_MAX: usize = 40;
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
