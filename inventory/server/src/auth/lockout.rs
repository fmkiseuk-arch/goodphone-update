//! 로그인 잠금과 알림 기준(설계 4-2·4-4, 약속 1-10·1-12). 세는 틀림은 `login_failures`에 한 줄씩 남기고, 그 줄로
//! (이름, 기기) 잠금(지난 10분에 5번 → 10분)과 주소 잠금(지난 1시간에 20번을 넘으면 → 1시간)을 보고, 알림
//! 기준(이름의 하루 11번째·전체 한 시간 51번 이상·관리자의 하루 6번째)을 정해요. 알림은 잠그지 않아요.
//! 같은 주소·같은 사람의 로그인은 하나씩 돌려요(`login_turn`). 1B의 PC 로그인도 같은 함수를 써요.
//! 비밀번호는 여기에 오지 않아요.

use super::roster::ROSTER_KEY;
use crate::clock::kst_date;
use crate::door::DoorErr;
use crate::limits::{
    ALERT_ADMIN_DAY, ALERT_ALL_HOUR, ALERT_NAME_DAY, LOCK_IP_MS, LOCK_IP_N, LOCK_PAIR_MS,
    LOCK_PAIR_N,
};
use crate::St;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, MutexGuard, PoisonError};
use tokio::sync::OwnedMutexGuard;

/// 관리자 로그인(1B의 PC)의 `who`.
pub const ADMIN_WHO: &str = "관리자";
/// 전체 틀림을 세는 동안이자, `login_fail_all`을 다시 보낼 수 있을 때까지의 간격(1시간).
const ALL_WINDOW_MS: i64 = 60 * 60 * 1000;
/// `local_kv`에서 `login_fail_all`을 마지막으로 보낸 때(서버 시계 ms)의 열쇠.
const ALL_SENT_KEY: &str = "alert_login_fail_all_at";
/// `local_kv`에서 관리자의 새 브라우저 몫이 찼다고 `admin_fail`을 마지막으로 보낸 때(서버 시계 ms)의 열쇠.
const ADMIN_NEW_SENT_KEY: &str = "alert_admin_new_full_at";

/// 로그인한 곳(`login_failures.surface`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Surface {
    App,
    Pc,
}

impl Surface {
    fn as_str(self) -> &'static str {
        match self {
            Surface::App => "app",
            Surface::Pc => "pc",
        }
    }
}

/// 이 틀림으로 보내야 할 알림(약속 1-12). `name`은 명단의 글 그대로예요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Alert {
    LoginFailName { name: String, n: i64 },
    LoginFailAll { n: i64 },
    AdminFail { n: i64 },
}

/// 틀림을 세는 이름: 모든 빈칸(`char::is_whitespace`)을 뺀 글이에요(`김 시험`과 `김시험`은 같은 사람이에요).
pub fn who_key(name: &str) -> String {
    name.chars().filter(|c| !c.is_whitespace()).collect()
}

/// 이름 칸에 비밀번호를 친 것 같은 이름의 400 글(3차 점검 A3-auth-3).
pub const DIGITS_NAME_MESSAGE: &str =
    "이름 칸에 숫자가 들어갔어요. 이름을 넣고, 비밀번호는 비밀번호 칸에 넣어 주세요";

/// 이름 칸에 비밀번호를 친 것 같은지: 빈칸을 뺀 글이 숫자(0~9)뿐이거나, 숫자가 여섯 개 이상 이어져 있어요(골라 둔 이름
/// 뒤에 친 6자리, 새 눈 검토). 명단 이름에는 이런 것이 없어서, 로그인(앱 · PC)은 이런 이름을 입구에 묻지 않고 400으로
/// 돌려요(3차 점검 A3-auth-3). 세는 틀림이면 이름이 틀림 줄(지우지 않는 표 · 백업)의 `who`에 그대로 남아서, 이름 칸에 친
/// 비밀번호가 남았어요.
pub fn pin_in_name(name: &str) -> bool {
    let who = who_key(name);
    let digits_only = !who.is_empty() && who.bytes().all(|b| b.is_ascii_digit());
    let mut run = 0;
    let six_in_a_row = who.chars().any(|c| {
        run = if c.is_ascii_digit() { run + 1 } else { 0 };
        run >= 6
    });
    digits_only || six_in_a_row
}

/// 세는 틀림인지: 입구의 `no_such_name`·`sample_name`·`bad_pin`·`bad_admin_pin`(1B)뿐이에요. 같은 이름 둘·비밀번호
/// 없음·입구의 이름 잠금·연결 안 됨은 세지 않아요.
pub fn is_counted(e: &DoorErr) -> bool {
    match e {
        DoorErr::Refused { code, .. } => matches!(
            code.as_str(),
            "no_such_name" | "sample_name" | "bad_pin" | "bad_admin_pin"
        ),
        DoorErr::Down(_) => false,
    }
}

/// 잠겼으면 남은 초(올림, 1 이상)예요.
/// - (이름, 기기): 그 짝의 지우지 않은(`cleared = 0`) 지난 10분의 틀림이 5개 이상이면, 가장 늦은 틀림에서 10분.
/// - 주소: 그 주소의 지난 1시간의 틀림(지웠든 아니든)이 20개를 넘으면, 가장 늦은 틀림에서 1시간.
///
/// 둘 다 걸리면 긴 쪽이에요.
pub fn locked(
    conn: &Connection,
    who: &str,
    device_key: &str,
    ip: &str,
    now_ms: i64,
) -> rusqlite::Result<Option<u64>> {
    let (pair_n, pair_last): (i64, Option<i64>) = conn.query_row(
        "SELECT COUNT(*), MAX(at) FROM login_failures
         WHERE who = ?1 AND device_key = ?2 AND cleared = 0 AND deleted = 0 AND at > ?3",
        params![who, device_key, now_ms - LOCK_PAIR_MS],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let (ip_n, ip_last): (i64, Option<i64>) = conn.query_row(
        "SELECT COUNT(*), MAX(at) FROM login_failures
         WHERE ip = ?1 AND deleted = 0 AND at > ?2",
        params![ip, now_ms - LOCK_IP_MS],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let pair = pair_last
        .filter(|_| pair_n >= LOCK_PAIR_N)
        .map(|last| last + LOCK_PAIR_MS - now_ms);
    let by_ip = ip_last
        .filter(|_| ip_n > LOCK_IP_N)
        .map(|last| last + LOCK_IP_MS - now_ms);
    let left_ms = pair
        .into_iter()
        .chain(by_ip)
        .max()
        .and_then(|ms| u64::try_from(ms).ok())
        .filter(|&ms| ms > 0);
    Ok(left_ms.map(|ms| ms.div_ceil(1000)))
}

/// 세는 틀림 한 줄을 넣고(한국 날짜와 함께), 이 틀림으로 보내야 할 알림을 돌려줘요.
/// - 그 `who`의 오늘 틀림이 정확히 11개가 되면 `LoginFailName`(명단 사본에 그 사람이 꼭 하나 있을 때만,
///   관리자는 빼요).
/// - 지난 1시간의 전체 틀림이 51개 이상이고, 마지막으로 보낸 지 1시간이 지났으면(보낸 적이 없어도)
///   `LoginFailAll`. 보낸 때를 `local_kv`에 적어요.
/// - 관리자의 오늘 틀림이 정확히 6개가 되면 `AdminFail`. 관리자의 새 브라우저 몫(PC 로그인의 1시간 4번)이 찼고
///   그 알림을 보낸 지 1시간이 지났으면(보낸 적이 없어도) 그때도 `AdminFail`(2차 점검 MFLOWADMIN-2: 몫이 차면 사장님의
///   새 브라우저도 막히는데, 다섯 번에서 멈추면 알림이 없었어요). 둘이 겹치면 하나만 보내요. 보낸 때를 `local_kv`에 적어요.
pub fn record_failure(
    tx: &Transaction,
    who: &str,
    device_key: &str,
    ip: &str,
    surface: Surface,
    now_ms: i64,
) -> rusqlite::Result<Vec<Alert>> {
    let today = kst_date(now_ms);
    tx.execute(
        "INSERT INTO login_failures(who, device_key, ip, surface, at, kst_date)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![who, device_key, ip, surface.as_str(), now_ms, today],
    )?;
    let mut alerts = Vec::new();
    let today_n: i64 = tx.query_row(
        "SELECT COUNT(*) FROM login_failures WHERE who = ?1 AND kst_date = ?2 AND deleted = 0",
        params![who, today],
        |r| r.get(0),
    )?;
    if who == ADMIN_WHO {
        let new_full = crate::pc::login::admin_new_locked(tx, now_ms)?.is_some()
            && sent_long_ago(tx, ADMIN_NEW_SENT_KEY, now_ms)?;
        if new_full {
            tx.execute(
                "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![ADMIN_NEW_SENT_KEY, now_ms.to_string(), now_ms],
            )?;
        }
        if today_n == ALERT_ADMIN_DAY + 1 || new_full {
            alerts.push(Alert::AdminFail { n: today_n });
        }
    } else if today_n == ALERT_NAME_DAY + 1 {
        if let Some(name) = roster_name(tx, who)? {
            alerts.push(Alert::LoginFailName { name, n: today_n });
        }
    }
    let hour_n: i64 = tx.query_row(
        "SELECT COUNT(*) FROM login_failures WHERE deleted = 0 AND at > ?1",
        [now_ms - ALL_WINDOW_MS],
        |r| r.get(0),
    )?;
    if hour_n > ALERT_ALL_HOUR && all_alert_due(tx, now_ms)? {
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![ALL_SENT_KEY, now_ms.to_string(), now_ms],
        )?;
        alerts.push(Alert::LoginFailAll { n: hour_n });
    }
    Ok(alerts)
}

/// 명단 사본(`local_kv`의 `roster`, 하루 명단이 남겨요)에서 `dup`이 아니고 `who_key(name) == who`인 줄이 꼭 하나면
/// 그 줄의 이름 글 그대로예요. 없거나 둘 이상이거나 아직 명단을 못 받았으면 `None`이에요(입구는 명단의 이름과
/// 글자 그대로 같지 않은 알림을 거절해요).
fn roster_name(tx: &Transaction, who: &str) -> rusqlite::Result<Option<String>> {
    let saved: Option<String> = tx
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [ROSTER_KEY],
            |r| r.get(0),
        )
        .optional()?;
    let Some(roster) = saved.and_then(|text| serde_json::from_str::<Value>(&text).ok()) else {
        return Ok(None);
    };
    let mut found = roster
        .get("staff")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|row| row.get("dup").and_then(Value::as_bool) == Some(false))
        .filter_map(|row| row.get("name").and_then(Value::as_str))
        .filter(|name| who_key(name) == who);
    Ok(match (found.next(), found.next()) {
        (Some(name), None) => Some(name.to_string()),
        _ => None,
    })
}

/// `login_fail_all`을 보낸 적이 없거나 보낸 지 1시간이 지났는지.
fn all_alert_due(tx: &Transaction, now_ms: i64) -> rusqlite::Result<bool> {
    sent_long_ago(tx, ALL_SENT_KEY, now_ms)
}

/// `local_kv`의 `key`에 적은 알림을 보낸 적이 없거나 보낸 지 1시간이 지났는지.
fn sent_long_ago(tx: &Transaction, key: &str, now_ms: i64) -> rusqlite::Result<bool> {
    let saved: Option<String> = tx
        .query_row("SELECT value FROM local_kv WHERE key = ?1", [key], |r| {
            r.get(0)
        })
        .optional()?;
    let last = saved
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|v| v.as_i64());
    Ok(last.is_none_or(|at| now_ms - at >= ALL_WINDOW_MS))
}

/// 로그인이 되면 그 (이름, 기기)의 틀림을 (이름, 기기) 잠금 세기에서 빼요(`cleared = 1`. 줄은 남아 주소 잠금과
/// 알림은 그대로 세요).
pub fn clear_pair(tx: &Transaction, who: &str, device_key: &str) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE login_failures SET cleared = 1
         WHERE who = ?1 AND device_key = ?2 AND cleared = 0",
        params![who, device_key],
    )?;
    Ok(())
}

/// 알림마다 `spawn_alert`.
pub fn send_alerts(st: &St, alerts: Vec<Alert>) {
    for alert in alerts {
        match alert {
            Alert::LoginFailName { name, n } => {
                spawn_alert(st, "login_fail_name", Some(name), Some(n))
            }
            Alert::LoginFailAll { n } => spawn_alert(st, "login_fail_all", None, Some(n)),
            Alert::AdminFail { n } => spawn_alert(st, "admin_fail", None, Some(n)),
        }
    }
}

/// 알림 하나를 답과 상관없이 뒤에서 보내요(`tokio::spawn`, 런타임 안에서 불러요). 보내는 동안
/// `pending_alerts`가 1 커요. 실패는 로그 한 줄(코드와 결과, 이름은 빼요)만 쓰고 다시 보내지 않아요. 응답 뒤에
/// 보내는 알림은 모두 이것으로 보내요(답을 보고 할 일이 있는 디스크 알림만 `Pending`을 쥐고 따로 보내요).
pub fn spawn_alert(st: &St, code: &'static str, name: Option<String>, n: Option<i64>) {
    let pending = Pending::new(st);
    tokio::spawn(async move {
        let st = &pending.0;
        if let Err(e) = st.door.alert(code, name.as_deref(), n).await {
            let result = match &e {
                DoorErr::Refused { code, .. } => code.as_str(),
                DoorErr::Down(state) => state.as_str(),
            };
            st.log.line(
                "alert",
                &[("code", code.to_string()), ("result", result.to_string())],
            );
        }
    });
}

/// 보내는 중인 알림 하나. 놓을 때(보내기를 마쳤거나, 런타임이 꺼지며 버려졌을 때) 수를 줄여요. 답을 보고 할 일이
/// 있는 알림(디스크 알림)도 이것을 쥐고 보내요.
pub(crate) struct Pending(pub(crate) St);

impl Pending {
    pub(crate) fn new(st: &St) -> Pending {
        st.pending_alerts.fetch_add(1, Ordering::SeqCst);
        Pending(Arc::clone(st))
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.0.pending_alerts.fetch_sub(1, Ordering::SeqCst);
    }
}

/// 차례 지도(`AppState.login_locks`)의 한 칸.
type Slot = Arc<tokio::sync::Mutex<()>>;

/// 로그인 차례: `ip:<주소>`와 `who:<who>` 두 칸의 잠금을 쥐고 있어요. 놓으면 잠금을 풀고, 아무도 쥐거나
/// 기다리지 않는 칸은 지도에서 지워요.
pub struct LoginTurn {
    st: St,
    guards: Vec<OwnedMutexGuard<()>>,
}

/// 그 주소의 칸 → 그 사람의 칸 차례로 잠가요(늘 같은 차례라 서로 기다리다 멈추지 않아요). 앞의 로그인이 놓을
/// 때까지 기다려요. 잠금 보기 → 입구 → 틀림 남기기·지우기가 끝날 때까지 쥐고 있어야, 같이 보낸 틀린
/// 비밀번호들이 모두 잠금 보기를 지나 입구에서 기다리는 일이 없어요.
pub async fn login_turn(st: &St, ip: &str, who: &str) -> LoginTurn {
    let mut turn = LoginTurn {
        st: Arc::clone(st),
        guards: Vec::with_capacity(2),
    };
    for key in [format!("ip:{ip}"), format!("who:{who}")] {
        let slot = Arc::clone(slots(st).entry(key).or_default());
        turn.guards.push(slot.lock_owned().await);
    }
    turn
}

/// 관리자 비밀번호를 받는 로그인 밖의 길(장부 · 열쇠 · 설치 화면)의 차례: `who:관리자` 칸 하나만 잠가요. 이 길은 입구를
/// 부르는 동안(뒤의 일 30초 · 되살리기 목록 120초까지) 차례를 쥐어서, `login_turn`처럼 주소 칸까지 잡으면 같은 주소(매장 와이파이)의
/// 직원 · 개통실 로그인과 폰 앱 로그인이 모두 기다렸어요(새 눈 검토). 관리자 비밀번호끼리는 이 칸에서 한 줄로 서니, 같이
/// 보낸 관리자 비밀번호가 막힘 보기를 함께 지나지 못해요. 이 칸만 쥐고 다른 칸을 기다리지 않아서 서로 기다리다 멈추지 않아요.
pub async fn admin_turn(st: &St) -> LoginTurn {
    let slot = Arc::clone(slots(st).entry(format!("who:{ADMIN_WHO}")).or_default());
    LoginTurn {
        st: Arc::clone(st),
        guards: vec![slot.lock_owned().await],
    }
}

impl Drop for LoginTurn {
    fn drop(&mut self) {
        let mut slots = slots(&self.st);
        self.guards.clear();
        // 지도만 들고 있는 칸(쥔 로그인도 기다리는 로그인도 없어요)은 지워요. 기다리다 사라진 요청이 남긴
        // 칸도 여기서 지워져요.
        slots.retain(|_, slot| Arc::strong_count(slot) > 1);
    }
}

fn slots(st: &St) -> MutexGuard<'_, HashMap<String, Slot>> {
    // 지도를 바꾸는 동안 panic 할 일이 없어서, 잠금이 망가졌어도 그대로 써요.
    st.login_locks
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}
