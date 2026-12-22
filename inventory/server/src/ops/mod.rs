//! 운영 바탕(계획 3a): 운영 숫자, `Core`(켠 때·재시작·오류 표·끝 요청·조용함), 바쁜 때, `local_kv` 읽기·쓰기,
//! 설치 끝 표시. 시각은 늘 서버 시계(`st.clock.now_ms()`)이고 한국 날짜·시각은 UTC+9예요.

pub mod real;
pub mod runlog;
pub mod status;
pub mod tick;
pub mod win;
#[cfg(windows)]
pub mod win_real;

use crate::clock;
use crate::config::{write_whole_file, ServerConfig};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tokio::sync::Notify;
use win::WinProbe;

/// 자식 `run`의 끝 코드: 바로 다시 켜 줘요(되살리기를 맞춤).
pub const EXIT_RESTART: u8 = 3;
/// 백업 조각 하나(4MB).
pub const PART_MAX: usize = 4_194_304;
/// 업데이트 조각 하나(2MB).
pub const UPDATE_PART_MAX: usize = 2_097_152;
/// 업데이트 `exe.gz`의 상한(50MB).
pub const UPDATE_MAX: u64 = 52_428_800;
/// 바뀐 줄 백업 간격(10분).
pub const DELTA_EVERY_MS: i64 = 600_000;
/// 매일 전체를 시작하는 한국 시각(03:00, 분).
pub const FULL_FROM_KST_MIN: u32 = 180;
/// 실패하면 다시 하는 간격(30분).
pub const RETRY_MS: i64 = 1_800_000;
/// PC 안 사본을 남기는 날 수.
pub const LOCAL_KEEP_DAYS: i64 = 7;
/// 사진 묶음 하나의 상한(200MB).
pub const PHOTO_BUNDLE_MAX: u64 = 209_715_200;
/// 업데이트 확인 간격(6시간).
pub const UPDATE_CHECK_MS: i64 = 21_600_000;
/// 켠 뒤 첫 업데이트 확인까지(10분).
pub const UPDATE_FIRST_MS: i64 = 600_000;
/// 업데이트 설치 전 쓰기가 없어야 하는 시간(5분).
pub const QUIET_MS: i64 = 300_000;
/// [지금 업데이트]가 보는 조용함(60초).
pub const QUIET_NOW_MS: i64 = 60_000;
/// 업데이트 설치 창의 시작(한국 02:00, 분).
pub const INSTALL_FROM_KST_MIN: u32 = 120;
/// 업데이트 설치 창의 끝(한국 05:00, 분).
pub const INSTALL_TO_KST_MIN: u32 = 300;
/// 매일 상태를 보내는 한국 시각(04:00, 분).
pub const STATUS_DAILY_KST_MIN: u32 = 240;
/// 오류로 상태를 보내는 하루 상한.
pub const STATUS_ERRORS_PER_DAY: u32 = 6;
/// 오류 표·재시작 표의 줄 상한.
pub const ROWS_MAX: usize = 20;
/// 오류 표 한 줄의 횟수 상한(입구 `INV_ST_`의 `n`: 0~99999).
pub const ERROR_N_MAX: i64 = 99_999;
/// 이어지는 상태(시계 틀림·스마트 앱 컨트롤·디스크·입구)를 다시 적는 가장 짧은 간격(1시간).
pub const CONDITION_EVERY_MS: i64 = 3_600_000;
/// 로그 파일을 남기는 날 수.
pub const LOG_KEEP_DAYS: i64 = 30;
/// 백업이 오래됐다고 보는 때(36시간).
pub const STALE_MS: i64 = 129_600_000;
/// 되살린 뒤 · 새 판을 되돌린 뒤 맨 위 알림을 두는 때(72시간).
pub const RESTORED_NOTICE_MS: i64 = 259_200_000;
/// 새 판을 되돌리면서 DB도 업데이트 직전 사본으로 돌아간 기록(`{data_at: 그 사본의 때, at: 알게 된 때}`, `tick`이 적어요).
pub const ROLLED_BACK_KEY: &str = "ops_rolled_back";

const MINUTE_MS: i64 = 60_000;
const DAY_MS: i64 = 86_400_000;
const KST_OFFSET_MS: i64 = 9 * 3_600_000;
/// 바쁜 때(한국 시각의 분, 시작 포함·끝 빼기): 09:40~11:20, 19:40~21:20.
const BUSY: [(u32, u32); 2] = [(580, 680), (1180, 1280)];
/// 오류 코드 글자 상한.
const CODE_MAX: usize = 40;

/// 한국 시각의 하루 안 분(0..1440).
pub fn kst_minute(now_ms: i64) -> u32 {
    // 하루 안의 ms를 1분으로 나눈 몫이라 늘 0..1440이에요.
    (now_ms.saturating_add(KST_OFFSET_MS).rem_euclid(DAY_MS) / MINUTE_MS) as u32
}

/// 끝에서 끝 시험(`e2e` 피처)만: `"1"`이면 `busy()`가 늘 거짓이에요(시험이 도는 시각이 바쁜 때여도 첫 전체
/// 백업과 `cloudflared-update`가 돌게요). 피처가 없는 exe에는 이 코드가 없어요.
#[cfg(feature = "e2e")]
pub const E2E_NOT_BUSY_ENV: &str = "GP_E2E_NOT_BUSY";

/// 바쁜 때인지(한국 09:40~11:20, 19:40~21:20, 시작 포함·끝 빼기). 전체 백업·사진·업데이트가 피해요.
pub fn busy(now_ms: i64) -> bool {
    #[cfg(feature = "e2e")]
    {
        static NOT_BUSY: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        if *NOT_BUSY.get_or_init(|| std::env::var(E2E_NOT_BUSY_ENV).as_deref() == Ok("1")) {
            return false;
        }
    }
    let m = kst_minute(now_ms);
    BUSY.iter().any(|&(from, to)| (from..to).contains(&m))
}

/// 한국 시각 `YYYYMMDD-HHMMSS`(백업 이름·사본 파일 이름).
pub fn kst_stamp(now_ms: i64) -> String {
    let secs = now_ms.saturating_add(KST_OFFSET_MS).rem_euclid(DAY_MS) / 1000;
    format!(
        "{}-{:02}{:02}{:02}",
        clock::kst_date(now_ms).replace('-', ""),
        secs / 3600,
        secs % 3600 / 60,
        secs % 60
    )
}

/// `kst_stamp`의 거꾸로: `YYYYMMDD-HHMMSS` → 그 시각(ms). 모양이 다르거나 없는 때면 `None`이에요.
pub fn kst_stamp_ms(stamp: &str) -> Option<i64> {
    let b = stamp.as_bytes();
    if b.len() != 15 || b[8] != b'-' || !b[..8].iter().chain(&b[9..]).all(u8::is_ascii_digit) {
        return None;
    }
    let date = format!("{}-{}-{}", &stamp[..4], &stamp[4..6], &stamp[6..8]);
    let two = |at: usize| i64::from(b[at] - b'0') * 10 + i64::from(b[at + 1] - b'0');
    let (h, m, s) = (two(9), two(11), two(13));
    if h > 23 || m > 59 || s > 59 {
        return None;
    }
    Some(clock::kst_day_start_ms(&date)? + (h * 3600 + m * 60 + s) * 1000)
}

/// `local_kv`의 값(JSON). 없거나 JSON이 아니면 `None`이에요.
pub fn kv_get(conn: &Connection, key: &str) -> rusqlite::Result<Option<Value>> {
    let text: Option<String> = conn
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(text.and_then(|t| serde_json::from_str(&t).ok()))
}

/// `local_kv`에 값을 덮어써요(`ON CONFLICT … DO UPDATE`). 이 계획의 키는 모두 `ops_`로 시작해요.
pub fn kv_set(tx: &Transaction, key: &str, v: &Value, now_ms: i64) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, v.to_string(), now_ms],
    )?;
    Ok(())
}

/// 설치 화면을 끝낸 때(`<D>/setup.json`의 `done_at`). 없거나 모양이 틀리면 `None`이에요.
pub fn setup_done_at(cfg: &ServerConfig) -> Option<i64> {
    let text = std::fs::read_to_string(cfg.setup_file()).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    if v.get("v").and_then(Value::as_i64) != Some(1) {
        return None;
    }
    v.get("done_at").and_then(Value::as_i64)
}

/// 이 PC가 재고 서버가 된 때(`local_kv`, 서버 시계 ms). 설치를 끝내기 전에만 적어요. 되살리면 지워지고 새로 세요.
pub const CLAIMED_KEY: &str = "ops_claimed_at";

/// 입구가 이 PC를 재고 서버라고 답했어요. 아직 [끝내기] 전이면 그때를 한 번 적어 둬요: 36시간이 넘도록 [끝내기]를 안
/// 누르면 맨 위 줄이 알려요(점검 OPSSAFE-4). `anew`('재고 서버 아님'에서 막 나왔음)면 새로 적어요. 못 적으면 다음
/// `hello`가 다시 해요.
pub async fn note_claimed(st: &crate::St, anew: bool) {
    if setup_done_at(&st.cfg).is_some() {
        return;
    }
    if !anew
        && !matches!(
            st.db.read(|c| Ok(kv_get(c, CLAIMED_KEY)?)).await,
            Ok(None)
        )
    {
        return;
    }
    let now = st.clock.now_ms();
    let _ = st
        .db
        .write(move |tx| Ok(kv_set(tx, CLAIMED_KEY, &json!(now), now)?))
        .await;
}

/// 설치 화면을 끝냈다고 적어요(`{"v":1,"done_at":<ms>}`).
pub fn mark_setup_done(cfg: &ServerConfig, now_ms: i64) -> io::Result<()> {
    std::fs::create_dir_all(&cfg.data_dir)?;
    write_whole_file(
        &cfg.setup_file(),
        &json!({"v": 1, "done_at": now_ms}).to_string(),
    )
}

/// 재시작 한 번: 멈춘 때(마지막 켜짐 기록)와 다시 켠 때.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Restart {
    pub stopped_at: i64,
    pub started_at: i64,
}

/// 오류 표의 한 줄: 마지막 때, 코드, 횟수.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ErrRow {
    pub at: i64,
    pub code: String,
    pub n: i64,
}

/// 운영의 함께 쓰는 값. 잠금은 짧게만 쥐어요.
pub struct Core {
    pub win: Arc<dyn WinProbe>,
    pub program_dir: Option<PathBuf>,
    pub started_at: i64,
    restarts: Vec<Restart>,
    errors: Mutex<Errors>,
    exit: Mutex<Option<u8>>,
    exit_notify: Notify,
    /// (마지막으로 본 쓰기 수, 그 수가 된 때).
    quiet: Mutex<(u64, i64)>,
    /// 되살리기의 진행(처음 `idle`).
    pub restore: Mutex<crate::restore::Progress>,
    /// 업데이트 판 정보를 확인하는 공개 열쇠(처음은 박힌 열쇠, 시험만 바꿔요).
    update_key: Mutex<[u8; 32]>,
    /// 이번에 켠 뒤 시작 프로그램에 판 바꾸기를 요청했는지.
    switch_requested: AtomicBool,
    /// '재고 서버 아님'에서 나오는 차례(판 번호 새로 만들기). `hello_once`가 여러 곳에서 겹쳐 불려도(켠 뒤 `hello`
    /// 돌기, 설치 화면 claim) 판 번호를 한 번만 새로 만들어요.
    pub leaving: tokio::sync::Mutex<()>,
    /// [지금 업데이트]를 누른 때(`tick`이 조용할 때 판 바꾸기를 요청하고 지워요).
    update_now: Mutex<Option<i64>>,
    /// 앞 `tick`의 한국 날짜(켠 뒤 아직 `tick`이 없으면 `None`). 날이 바뀌면 `tick`이 정리해요.
    tick_day: Mutex<Option<String>>,
    /// 지금 이어지는 상태(코드 → 마지막으로 오류 표에 적은 때). 상태가 끝나면 지워요.
    conditions: Mutex<HashMap<&'static str, i64>>,
    /// 보내지 못한 상태(종류 → (실패한 때, 그때의 '그날 처음' 오류 수)). 보내기가 되면 모두 지워요.
    status_failed: Mutex<HashMap<&'static str, (i64, usize)>>,
}

struct Errors {
    rows: Vec<ErrRow>,
    /// 아직 상태로 안 보낸 '그날 처음' 수.
    fresh: usize,
}

impl Core {
    pub fn new(
        win: Arc<dyn WinProbe>,
        program_dir: Option<PathBuf>,
        started_at: i64,
        restarts: Vec<Restart>,
    ) -> Core {
        Core {
            win,
            program_dir,
            started_at,
            restarts,
            errors: Mutex::new(Errors {
                rows: Vec::new(),
                fresh: 0,
            }),
            exit: Mutex::new(None),
            exit_notify: Notify::new(),
            quiet: Mutex::new((0, started_at)),
            restore: Mutex::new(crate::restore::Progress::idle()),
            update_key: Mutex::new(crate::update::embedded_key()),
            switch_requested: AtomicBool::new(false),
            leaving: tokio::sync::Mutex::new(()),
            update_now: Mutex::new(None),
            tick_day: Mutex::new(None),
            conditions: Mutex::new(HashMap::new()),
            status_failed: Mutex::new(HashMap::new()),
        }
    }

    /// 이번 `tick`의 한국 날짜를 적고 앞 `tick`의 날짜를 돌려줘요.
    pub fn swap_tick_day(&self, day: String) -> Option<String> {
        lock(&self.tick_day).replace(day)
    }

    /// [지금 업데이트]를 표시해요(누른 때).
    pub fn set_update_now(&self, now_ms: i64) {
        *self
            .update_now
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(now_ms);
    }

    /// [지금 업데이트]를 누른 때(아직 처리하지 않았으면).
    pub fn update_now_since(&self) -> Option<i64> {
        *self
            .update_now
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// [지금 업데이트] 표시를 지워요.
    pub fn clear_update_now(&self) {
        *self
            .update_now
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = None;
    }

    /// 이번에 켠 뒤 판 바꾸기를 요청했는지(요청 뒤에는 다시 요청하지 않아요).
    pub fn switch_requested(&self) -> bool {
        self.switch_requested.load(Ordering::SeqCst)
    }

    pub fn set_switch_requested(&self) {
        self.switch_requested.store(true, Ordering::SeqCst);
    }

    /// 시작 프로그램이 요청을 거절했을 때(`refused`) '요청함'을 풀어요.
    pub fn clear_switch_requested(&self) {
        self.switch_requested.store(false, Ordering::SeqCst);
    }

    /// 업데이트 판 정보를 확인하는 공개 열쇠.
    pub fn update_key(&self) -> [u8; 32] {
        *lock(&self.update_key)
    }

    /// 시험 열쇠로 바꿔요(시험용).
    #[cfg(any(test, feature = "testkit"))]
    pub fn set_update_key(&self, k: [u8; 32]) {
        *lock(&self.update_key) = k;
    }

    /// 켤 때 읽은 재시작 표(오래된 것부터, 20줄까지).
    pub fn restarts(&self) -> Vec<Restart> {
        self.restarts.clone()
    }

    /// 오류 하나를 적어요. 같은 코드는 한 줄로 합쳐 `n`을 올리고(99,999에서 멈춰요) `at`을 지금으로 해요. 그 코드가
    /// 그날(한국) 처음이면 참이고 '처음' 수를 올려요. 줄이 20개를 넘으면 `at`이 가장 이른 것을 버려요. 코드는
    /// `^[a-z_]{1,40}$`만 받고 아니면 적지 않고 거짓이에요(상태 JSON에 들어가요).
    pub fn note_error(&self, code: &str, now_ms: i64) -> bool {
        let ok = !code.is_empty()
            && code.len() <= CODE_MAX
            && code.bytes().all(|c| c.is_ascii_lowercase() || c == b'_');
        if !ok {
            return false;
        }
        let mut errors = lock(&self.errors);
        let first = match errors.rows.iter_mut().find(|r| r.code == code) {
            Some(row) => {
                let first = clock::kst_date(row.at) != clock::kst_date(now_ms);
                row.n = (row.n + 1).min(ERROR_N_MAX);
                row.at = now_ms;
                first
            }
            None => {
                errors.rows.push(ErrRow {
                    at: now_ms,
                    code: code.to_string(),
                    n: 1,
                });
                true
            }
        };
        while errors.rows.len() > ROWS_MAX {
            let oldest = errors
                .rows
                .iter()
                .enumerate()
                .min_by_key(|(_, r)| r.at)
                .map(|(i, _)| i);
            if let Some(i) = oldest {
                errors.rows.remove(i);
            }
        }
        if first {
            errors.fresh += 1;
        }
        first
    }

    /// 이어지는 상태 하나를 봐요(`holds` = 지금 그런지). 시작할 때 오류 표에 적고, 이어지는 동안은 한 시간에 한 번까지만
    /// 다시 적어요. 끝나면 잊어요(다시 시작하면 바로 적어요).
    pub fn note_condition(&self, code: &'static str, holds: bool, now_ms: i64) {
        {
            let mut seen = lock(&self.conditions);
            if !holds {
                seen.remove(code);
                return;
            }
            if seen
                .get(code)
                .is_some_and(|&at| (0..CONDITION_EVERY_MS).contains(&(now_ms - at)))
            {
                return;
            }
            seen.insert(code, now_ms);
        }
        self.note_error(code, now_ms);
    }

    /// 상태 보내기(`reason`)가 실패했어요: 그 종류는 30분(`RETRY_MS`) 쉬어요.
    pub fn status_send_failed(&self, reason: &'static str, now_ms: i64) {
        let fresh = self.new_errors();
        lock(&self.status_failed).insert(reason, (now_ms, fresh));
    }

    /// 상태를 보냈어요: 쉬던 종류를 모두 풀어요(입구가 다시 받아요).
    pub fn status_send_ok(&self) {
        lock(&self.status_failed).clear();
    }

    /// 그 종류의 상태가 보내지 못해 쉬는 중인지(실패한 뒤 30분 안). `error`는 실패한 뒤 새 오류 종류가 생겼으면 쉬지
    /// 않아요.
    pub fn status_resting(&self, reason: &str, now_ms: i64) -> bool {
        let fresh = self.new_errors();
        lock(&self.status_failed)
            .get(reason)
            .is_some_and(|&(at, fresh_then)| {
                (0..RETRY_MS).contains(&(now_ms - at))
                    && !(reason == "error" && fresh > fresh_then)
            })
    }

    /// 오류 표(마지막 때가 늦은 것부터, 20줄까지).
    pub fn errors(&self) -> Vec<ErrRow> {
        let mut rows = lock(&self.errors).rows.clone();
        rows.sort_by(|a, b| b.at.cmp(&a.at));
        rows.truncate(ROWS_MAX);
        rows
    }

    /// 아직 상태로 안 보낸 '그날 처음' 오류 수.
    pub fn new_errors(&self) -> usize {
        lock(&self.errors).fresh
    }

    pub fn clear_new_errors(&self) {
        lock(&self.errors).fresh = 0;
    }

    /// 서버를 멈춰 달라고 해요(끝 코드 `code`). 먼저 온 요청이 이겨요.
    pub fn request_exit(&self, code: u8) {
        lock(&self.exit).get_or_insert(code);
        self.exit_notify.notify_waiters();
    }

    pub fn exit_requested(&self) -> Option<u8> {
        *lock(&self.exit)
    }

    /// 멈춤 요청이 올 때까지 기다려 그 끝 코드를 돌려줘요(이미 왔으면 바로).
    pub async fn exit_wait(&self) -> u8 {
        loop {
            let notified = self.exit_notify.notified();
            tokio::pin!(notified);
            // 값을 보기 전에 깨움을 받을 준비를 해서, 그 사이의 요청을 놓치지 않아요.
            notified.as_mut().enable();
            if let Some(code) = self.exit_requested() {
                return code;
            }
            notified.await;
        }
    }

    /// DB 쓰기 수(`Db::write_count`)를 봐요. 수가 바뀌면 조용함이 그때부터예요.
    pub fn observe_writes(&self, count: u64, now_ms: i64) {
        let mut quiet = lock(&self.quiet);
        if quiet.0 != count {
            *quiet = (count, now_ms);
        }
    }

    /// 마지막으로 쓰기 수가 바뀐 뒤 지난 시간(켠 뒤 바뀐 적이 없으면 켠 때부터).
    pub fn quiet_ms(&self, now_ms: i64) -> i64 {
        (now_ms - lock(&self.quiet).1).max(0)
    }
}

/// 값을 바꾸는 동안 panic 할 일이 없어서, 잠금이 망가졌어도 값은 그대로 써요.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
