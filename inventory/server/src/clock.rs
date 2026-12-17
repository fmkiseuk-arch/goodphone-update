//! 시계: PC 시각, 구글 시각으로 고친 서버 시계, 한국 날짜 도우미.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(any(test, feature = "testkit"))]
use std::sync::atomic::{AtomicI64, Ordering};

const SECOND_MS: i64 = 1_000;
const MINUTE_MS: i64 = 60 * SECOND_MS;
const HOUR_MS: i64 = 60 * MINUTE_MS;
const DAY_MS: i64 = 24 * HOUR_MS;
/// 한국 시간은 윈도우 시간대와 상관없이 늘 UTC+9예요(약속 0-1).
const KST_OFFSET_MS: i64 = 9 * HOUR_MS;

/// PC 시각(1970-01-01 UTC부터의 ms)을 주는 곳. 시험은 `TestClock`을 끼워요.
pub trait Clock: Send + Sync + 'static {
    fn pc_now_ms(&self) -> i64;
}

/// 진짜 PC 시계. `SystemTime::now()`는 이 한 곳에서만 불러요.
pub struct SystemClock;

impl Clock for SystemClock {
    fn pc_now_ms(&self) -> i64 {
        match SystemTime::now().duration_since(UNIX_EPOCH) {
            Ok(after) => i64::try_from(after.as_millis()).unwrap_or(i64::MAX),
            Err(before) => i64::try_from(before.duration().as_millis()).map_or(i64::MIN, |ms| -ms),
        }
    }
}

/// 서버 시계(약속 0-2): PC 시각을 마지막으로 잰 구글 시각과의 차이만큼 고친 값이에요.
pub struct ServerClock {
    pc: Arc<dyn Clock>,
    /// 마지막으로 잰 `PC − 구글`(ms). 아직 못 쟀으면 `None`이에요.
    pc_minus_google: Mutex<Option<i64>>,
}

impl ServerClock {
    pub fn new(pc: Arc<dyn Clock>) -> Self {
        ServerClock {
            pc,
            pc_minus_google: Mutex::new(None),
        }
    }

    /// 서버 시계 = PC 시각 − 마지막으로 잰 `PC − 구글`. 아직 못 쟀으면 PC 시각 그대로예요.
    pub fn now_ms(&self) -> i64 {
        let pc = self.pc.pc_now_ms();
        match self.pc_minus_google_ms() {
            Some(diff) => pc.saturating_sub(diff),
            None => pc,
        }
    }

    /// 고치지 않은 PC 시각. PC 시계가 얼마나 틀렸는지 잴 때만 써요.
    pub fn pc_now_ms(&self) -> i64 {
        self.pc.pc_now_ms()
    }

    /// 입구의 답에 든 구글 시각(`now`)으로 지금의 `PC − 구글`을 적고 그 값을 돌려줘요.
    pub fn observe_google(&self, google_now_ms: i64) -> i64 {
        let diff = self.pc.pc_now_ms().saturating_sub(google_now_ms);
        *self.diff_slot() = Some(diff);
        diff
    }

    /// 마지막으로 잰 `PC − 구글`(ms). 아직 못 쟀으면 `None`이에요.
    pub fn pc_minus_google_ms(&self) -> Option<i64> {
        *self.diff_slot()
    }

    fn diff_slot(&self) -> MutexGuard<'_, Option<i64>> {
        // 값 하나를 넣고 빼기만 해서 잠금이 망가질 일은 없지만, 망가졌어도 값은 그대로 써요.
        self.pc_minus_google
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// 한국 날짜 `YYYY-MM-DD`.
pub fn kst_date(ms: i64) -> String {
    let (y, m, d) = civil_from_days(kst_ms(ms).div_euclid(DAY_MS));
    format!("{y:04}-{m:02}-{d:02}")
}

/// 한국 날짜의 `월/일`(앞 0 없이, 예: `12/4`).
pub fn kst_md(ms: i64) -> String {
    let (_, m, d) = civil_from_days(kst_ms(ms).div_euclid(DAY_MS));
    format!("{m}/{d}")
}

/// 한국 시간의 시(0~23).
pub fn kst_hour(ms: i64) -> u32 {
    // 하루 안의 ms를 한 시간으로 나눈 몫이라 늘 0~23이에요.
    (kst_ms(ms).rem_euclid(DAY_MS) / HOUR_MS) as u32
}

/// 한국 날짜 `YYYY-MM-DD`의 전날. 모양이 틀렸거나 없는 날짜면 `None`이에요.
pub fn kst_prev_date(date: &str) -> Option<String> {
    let (y, m, d) = parse_date(date)?;
    let (y, m, d) = if d > 1 {
        (y, m, d - 1)
    } else if m > 1 {
        (y, m - 1, days_in_month(y, m - 1))
    } else {
        (y.checked_sub(1)?, 12, 31)
    };
    Some(format!("{y:04}-{m:02}-{d:02}"))
}

/// 한국 날짜 `YYYY-MM-DD`가 시작하는 시각(그날 0시 KST, ms). 모양이 틀렸거나 없는 날짜면 `None`이에요.
pub fn kst_day_start_ms(date: &str) -> Option<i64> {
    let (y, m, d) = parse_date(date)?;
    Some(days_from_civil(i64::from(y), m, d) * DAY_MS - KST_OFFSET_MS)
}

/// UTC ISO 시각(예: `2026-12-04T05:05:03.000Z`). 로그 줄의 시각이에요.
pub fn utc_iso(ms: i64) -> String {
    let (y, mo, d) = civil_from_days(ms.div_euclid(DAY_MS));
    let t = ms.rem_euclid(DAY_MS);
    format!(
        "{y:04}-{mo:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        t / HOUR_MS,
        t % HOUR_MS / MINUTE_MS,
        t % MINUTE_MS / SECOND_MS,
        t % SECOND_MS
    )
}

fn kst_ms(ms: i64) -> i64 {
    ms.saturating_add(KST_OFFSET_MS)
}

/// 1970-01-01부터 센 날 수 → (년, 월, 일). 그레고리력을 앞뒤로 늘려 세요(H. Hinnant의 `civil_from_days`).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097); // 0..=146_096
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365; // 0..=399
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // 0..=365, 3월 1일부터
    let mp = (5 * doy + 2) / 153; // 0..=11, 3월부터
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32; // 1..=31
    let month = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32; // 1..=12
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

/// (년, 월, 일) → 1970-01-01부터 센 날 수. `civil_from_days`의 거꾸로예요(H. Hinnant의 `days_from_civil`).
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400); // 0..=399
    let mp = i64::from((m + 9) % 12); // 3월이 0
    let doy = (153 * mp + 2) / 5 + i64::from(d) - 1; // 0..=365
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy; // 0..=146_096
    era * 146_097 + doe - 719_468
}

/// `YYYY-MM-DD`(ASCII 숫자만, 있는 날짜만)를 읽어요.
fn parse_date(s: &str) -> Option<(u32, u32, u32)> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let num = |part: &[u8]| {
        part.iter().try_fold(0u32, |n, &c| {
            c.is_ascii_digit().then(|| n * 10 + u32::from(c - b'0'))
        })
    };
    let (y, m, d) = (num(&b[0..4])?, num(&b[5..7])?, num(&b[8..10])?);
    ((1..=12).contains(&m) && (1..=days_in_month(y, m)).contains(&d)).then_some((y, m, d))
}

fn days_in_month(y: u32, m: u32) -> u32 {
    let leap = y.is_multiple_of(4) && (!y.is_multiple_of(100) || y.is_multiple_of(400));
    match m {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// 시험용 PC 시계: 정한 시각에 멈춰 있고 `set`·`add`로만 움직여요.
#[cfg(any(test, feature = "testkit"))]
pub struct TestClock {
    ms: AtomicI64,
}

#[cfg(any(test, feature = "testkit"))]
impl TestClock {
    pub fn at(ms: i64) -> Arc<TestClock> {
        Arc::new(TestClock {
            ms: AtomicI64::new(ms),
        })
    }

    pub fn set(&self, ms: i64) {
        self.ms.store(ms, Ordering::SeqCst);
    }

    /// 시계를 `ms`만큼 옮겨요. 알림을 보내는 요청(로그인 틀림, 새 브라우저 등) 바로 뒤에 시계를 옮기는 시험은
    /// 이것 대신 `TestServer::advance`를 써요. 뒤에서 가는 알림의 답이 옮긴 뒤에 오면 서버 시계의 구글 차이가
    /// 옮긴 만큼으로 잡혀서 가끔 저장이 멈춰요.
    pub fn add(&self, ms: i64) {
        self.ms.fetch_add(ms, Ordering::SeqCst);
    }
}

#[cfg(any(test, feature = "testkit"))]
impl Clock for TestClock {
    fn pc_now_ms(&self) -> i64 {
        self.ms.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kst_date_rolls_at_15_utc() {
        assert_eq!(kst_date(1_796_396_399_999), "2026-12-04");
        assert_eq!(kst_date(1_796_396_400_000), "2026-12-05");
    }

    #[test]
    fn kst_day_start_is_15_utc_the_day_before() {
        assert_eq!(kst_day_start_ms("2026-12-04"), Some(1_796_310_000_000));
        assert_eq!(kst_day_start_ms("2026-02-30"), None);
        assert_eq!(kst_day_start_ms("x"), None);
        for d in ["2026-12-04", "2028-02-29", "2027-01-01", "2000-03-01"] {
            assert_eq!(kst_date(kst_day_start_ms(d).unwrap()), d);
            assert_eq!(
                kst_date(kst_day_start_ms(d).unwrap() - 1),
                kst_prev_date(d).unwrap()
            );
        }
    }

    #[test]
    fn kst_md_has_no_zero_pad() {
        assert_eq!(kst_md(1_796_086_800_000), "12/1");
    }

    #[test]
    fn kst_hour_is_utc_plus_9() {
        assert_eq!(kst_hour(1_796_327_940_000), 4);
        assert_eq!(kst_hour(1_796_328_000_000), 5);
    }

    #[test]
    fn prev_date() {
        assert_eq!(kst_prev_date("2026-12-01").as_deref(), Some("2026-11-30"));
        assert_eq!(kst_prev_date("2027-01-01").as_deref(), Some("2026-12-31"));
    }

    #[test]
    fn prev_date_knows_leap_years_and_refuses_bad_dates() {
        assert_eq!(kst_prev_date("2026-12-05").as_deref(), Some("2026-12-04"));
        assert_eq!(kst_prev_date("2028-03-01").as_deref(), Some("2028-02-29"));
        assert_eq!(kst_prev_date("2027-03-01").as_deref(), Some("2027-02-28"));
        assert_eq!(kst_prev_date("2100-03-01").as_deref(), Some("2100-02-28"));
        assert_eq!(kst_prev_date("2000-03-01").as_deref(), Some("2000-02-29"));
        for bad in [
            "",
            "2026-12-1",
            "2026/12/01",
            "2026-13-01",
            "2026-00-10",
            "2026-02-29",
            "2026-12-00",
            "2026-11-31",
            " 2026-12-01",
            "2026-12-01 ",
            "+026-12-01",
            "２026-12-01",
            "0000-01-01",
        ] {
            assert_eq!(kst_prev_date(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn utc_iso_shape() {
        assert_eq!(utc_iso(1_796_360_703_000), "2026-12-04T05:05:03.000Z");
        assert_eq!(utc_iso(1_796_360_698_800), "2026-12-04T05:04:58.800Z");
        assert_eq!(utc_iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(utc_iso(-1), "1969-12-31T23:59:59.999Z");
        assert_eq!(utc_iso(1_835_481_599_999), "2028-02-29T23:59:59.999Z");
        assert_eq!(utc_iso(951_825_600_000), "2000-02-29T12:00:00.000Z");
        assert_eq!(utc_iso(4_107_542_400_000), "2100-03-01T00:00:00.000Z");
    }

    #[test]
    fn server_clock_follows_google() {
        let pc = TestClock::at(1_000_000);
        let clock = ServerClock::new(pc.clone());
        assert_eq!(clock.now_ms(), 1_000_000);
        assert_eq!(clock.pc_minus_google_ms(), None);
        assert_eq!(clock.observe_google(940_000), 60_000);
        assert_eq!(clock.pc_minus_google_ms(), Some(60_000));
        assert_eq!(clock.now_ms(), 940_000);
        pc.add(5_000);
        assert_eq!(clock.now_ms(), 945_000);
        assert_eq!(clock.pc_now_ms(), 1_005_000);
    }

    #[test]
    fn test_clock_can_be_set_and_moved() {
        let pc = TestClock::at(5);
        pc.set(1_796_360_703_000);
        assert_eq!(pc.pc_now_ms(), 1_796_360_703_000);
        pc.add(-3_000);
        assert_eq!(pc.pc_now_ms(), 1_796_360_700_000);
    }

    #[test]
    fn system_clock_counts_unix_milliseconds() {
        // 2025-01-01과 2100-01-01 사이면 초나 마이크로초로 잘못 세지 않은 거예요.
        let now = SystemClock.pc_now_ms();
        assert!(
            (1_735_689_600_000..4_102_444_800_000).contains(&now),
            "{now}"
        );
    }
}
