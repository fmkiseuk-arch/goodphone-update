//! 장부 넣기(약속 0-3 · 4-2): 잠근 줄을 풀어 입구 `ledger_add`로 보내요. 서버 전체에서 한 번에 하나예요
//! (`SlipCtx.send`). 로그에는 접수번호·줄 번호·실패 코드만 적어요.

use super::lock;
use super::row::Cell;
use crate::door::DoorErr;
use crate::error::ApiError;
use crate::events::{self, Actor, NewEvent, SLIP_LEDGER};
use crate::limits::{LEDGER_PER_TICK, LEDGER_RETRY_MAX_MS, LEDGER_RETRY_MIN_MS, LEDGER_STUCK_MS};
use crate::St;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

/// 한 번 보낸 결과.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SendOut {
    /// 장부에 들어갔어요(이미 들어가 있던 것 포함).
    Sent,
    /// 못 넣었어요(입구 실패 코드 또는 연결 상태).
    Failed(String),
    /// 열쇠가 없거나 맞지 않아 풀지 못했어요(`err: "key_missing"`).
    KeyMissing,
}

/// 입구가 이 코드로 거절하면 장부 설정을 고칠 때까지 같으니 바로 10분 뒤예요(약속 0-3).
const SLOW_CODES: [&str; 4] = [
    "ledger_unset",
    "ledger_access",
    "ledger_no_tab",
    "ledger_shape",
];

/// `n`번째 실패 뒤 다음 보내기까지(약속 0-3): `min(30초 × 2^(n−1), 10분)`.
pub fn retry_gap(n: i64, code: &str) -> i64 {
    if SLOW_CODES.contains(&code) {
        return LEDGER_RETRY_MAX_MS;
    }
    let shift = u32::try_from(n.clamp(1, 21) - 1).unwrap_or(0);
    LEDGER_RETRY_MIN_MS
        .saturating_mul(1_i64 << shift)
        .min(LEDGER_RETRY_MAX_MS)
}

/// 보낼 접수 한 건의 잠근 것.
struct Sealed {
    no: String,
    rid: String,
    secret: Vec<u8>,
    sent: bool,
}

/// 접수 한 건을 장부에 넣어요. 자물쇠를 잡은 뒤 상태를 다시 봐서 이미 들어간 것은 다시 보내지 않아요.
pub async fn send_one(st: &St, slip_id: i64) -> SendOut {
    let _one = st.slip.send.lock().await;
    match try_send(st, slip_id).await {
        Ok(out) => out,
        Err(e) => SendOut::Failed(e.code.to_string()),
    }
}

async fn try_send(st: &St, slip_id: i64) -> Result<SendOut, ApiError> {
    let sealed = st
        .db
        .read(move |c| {
            Ok(c.query_row(
                "SELECT no, rid, secret, ledger_state FROM slips WHERE slip_id = ?1",
                [slip_id],
                |r| {
                    Ok(Sealed {
                        no: r.get(0)?,
                        rid: r.get(1)?,
                        secret: r.get(2)?,
                        sent: r.get::<_, String>(3)? == "sent",
                    })
                },
            )
            .optional()?)
        })
        .await?;
    let Some(s) = sealed else {
        return Ok(SendOut::Failed("not_found".to_string()));
    };
    if s.sent {
        return Ok(SendOut::Sent);
    }
    let key = st.slip.key(st).await?;
    let cells = key
        .and_then(|k| lock::open(&k, &s.rid, &s.secret))
        .and_then(|plain| row_of(&plain));
    let Some(cells) = cells else {
        failed(st, slip_id, &s.no, "key_missing").await?;
        return Ok(SendOut::KeyMissing);
    };
    match st.door.ledger_add(&s.rid, &cells).await {
        Ok(added) => {
            let now = st.clock.now_ms();
            let no = s.no.clone();
            st.db
                .write(move |tx| {
                    let missing = json!(added.missing);
                    let n = tx.execute(
                        "UPDATE slips SET ledger_state = 'sent', ledger_row = ?1, ledger_at = ?2,
                            ledger_missing = ?3, updated_at = ?2
                         WHERE slip_id = ?4 AND ledger_state = 'wait'",
                        params![added.row, now, missing.to_string(), slip_id],
                    )?;
                    tx.execute("DELETE FROM slip_out WHERE slip_id = ?1", [slip_id])?;
                    if n == 1 {
                        let data = json!({"no": no, "row": added.row, "missing": missing});
                        events::append(
                            tx,
                            &NewEvent {
                                at: now,
                                kind: SLIP_LEDGER,
                                batch_id: None,
                                unit_id: None,
                                actor: &Actor::system(),
                                place_id: None,
                                reason: None,
                                data: Some(&data),
                                obs_key: None,
                            },
                        )?;
                    }
                    Ok(())
                })
                .await?;
            st.log.line(
                "slip_ledger",
                &[("no", s.no), ("row", added.row.to_string())],
            );
            Ok(SendOut::Sent)
        }
        Err(e) => {
            let code = match e {
                DoorErr::Refused { code, .. } => code,
                DoorErr::Down(state) => state.as_str().to_string(),
            };
            failed(st, slip_id, &s.no, &code).await?;
            Ok(SendOut::Failed(code))
        }
    }
}

/// 바깥 보내기 한 차례의 결과.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Round {
    /// 보내 본 수.
    pub tried: usize,
    /// 장부에 넣은 수.
    pub sent: usize,
}

/// 바깥 보내기(약속 0-3, 뒤의 일 시계마다): 보낼 때가 된 접수를 오래된 것부터 `LEDGER_PER_TICK`개까지 보내요.
/// 한 건이라도 못 넣으면 이 차례는 거기서 멈춰요(장부 차례가 접수 차례와 같게, 막힌 입구를 두드리지 않게).
/// 다시 할 때가 가장 긴 쉼보다 멀면 PC 시계가 앞서 있을 때 적은 것이라, 그날을 기다리지 않아요.
pub async fn tick(st: &St) -> Round {
    let now = st.clock.now_ms();
    let cap = i64::try_from(LEDGER_PER_TICK).unwrap_or(i64::MAX);
    let due = st
        .db
        .read(move |c| {
            let mut s = c.prepare(
                "SELECT s.slip_id FROM slips s LEFT JOIN slip_out o ON o.slip_id = s.slip_id
                 WHERE s.ledger_state = 'wait' AND s.deleted = 0
                   AND (COALESCE(o.next_try_at, 0) <= ?1 OR o.next_try_at > ?1 + ?3)
                 ORDER BY s.created_at, s.slip_id LIMIT ?2",
            )?;
            let ids = s
                .query_map(params![now, cap, LEDGER_RETRY_MAX_MS], |r| r.get::<_, i64>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(ids)
        })
        .await;
    let mut round = Round::default();
    let Ok(due) = due else {
        return round;
    };
    for slip_id in due {
        round.tried += 1;
        match send_one(st, slip_id).await {
            SendOut::Sent => round.sent += 1,
            SendOut::Failed(_) | SendOut::KeyMissing => break,
        }
    }
    round
}

/// `local_kv`에서 입구가 멈춤 알림을 보내지 못했다고(`sent: false`) 마지막으로 답한 때(서버 시계 ms)의 열쇠.
const STUCK_UNSENT_KEY: &str = "slip_stuck_unsent_at";

/// 멈춤 알림(약속 0-3 · 4-6): 10분(`LEDGER_STUCK_MS`) 넘게 못 넣은 접수 가운데 아직 알리지 않은 것이 있으면 입구
/// 알림 `ledger_stuck {n}`(n = 지금 멈춘 수 모두)을 보내요. 입구가 보냈다고(`sent`) 하면 그 접수들에 알린 때를
/// 적고, 못 보내면 다음 차례에 다시 해요. 입구가 보내지 못했다고 답했으면 10분 뒤에 다시 물어요. 알림을 보내
/// 봤으면 참이에요.
pub async fn stuck_alert(st: &St) -> bool {
    let now = st.clock.now_ms();
    let since = now - LEDGER_STUCK_MS;
    let found = st
        .db
        .read(move |c| {
            let unsent = crate::ops::kv_get(c, STUCK_UNSENT_KEY)?.and_then(|v| v.as_i64());
            if unsent.is_some_and(|at| at <= now && now - at < LEDGER_STUCK_MS) {
                return Ok((0, Vec::new()));
            }
            let n: i64 = c.query_row(
                "SELECT COUNT(*) FROM slips
                 WHERE ledger_state = 'wait' AND deleted = 0 AND created_at <= ?1",
                [since],
                |r| r.get(0),
            )?;
            let mut s = c.prepare(
                "SELECT s.slip_id FROM slips s LEFT JOIN slip_out o ON o.slip_id = s.slip_id
                 WHERE s.ledger_state = 'wait' AND s.deleted = 0 AND s.created_at <= ?1
                   AND o.alerted_at IS NULL",
            )?;
            let fresh = s
                .query_map([since], |r| r.get::<_, i64>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok((n, fresh))
        })
        .await;
    let Ok((n, fresh)) = found else {
        return false;
    };
    if fresh.is_empty() {
        return false;
    }
    match st.door.alert("ledger_stuck", None, Some(n)).await {
        // 2차 점검 FLOWS-2: 입구가 받았어도 보내지 못했으면(`sent: false`, 하루 상한 · 텔레그램 실패) 알린 때를 적지
        // 않고 다음 차례에 다시 해요(입구의 하루 상한이 여러 번 보내기를 막아요).
        Ok(false) => {
            let at = st.clock.now_ms();
            let saved = st
                .db
                .write(move |tx| {
                    crate::ops::kv_set(tx, STUCK_UNSENT_KEY, &Value::from(at), at)?;
                    Ok(())
                })
                .await;
            if saved.is_err() {
                st.log.line("slip_stuck_mark_failed", &[]);
            }
            st.log
                .line("slip_stuck_alert_unsent", &[("n", n.to_string())]);
        }
        Ok(true) => {
            let at = st.clock.now_ms();
            let marked = st
                .db
                .write(move |tx| {
                    let mut s = tx.prepare(
                        "INSERT INTO slip_out(slip_id, alerted_at) VALUES (?2, ?1)
                         ON CONFLICT(slip_id) DO UPDATE SET alerted_at = excluded.alerted_at
                         WHERE alerted_at IS NULL",
                    )?;
                    for slip_id in &fresh {
                        s.execute(params![at, slip_id])?;
                    }
                    Ok(())
                })
                .await;
            if marked.is_err() {
                st.log.line("slip_stuck_mark_failed", &[]);
            }
            st.log.line("slip_stuck_alert", &[("n", n.to_string())]);
        }
        Err(e) => {
            let code = match e {
                DoorErr::Refused { code, .. } => code,
                DoorErr::Down(state) => state.as_str().to_string(),
            };
            st.log.line("slip_stuck_alert_failed", &[("code", code)]);
        }
    }
    true
}

/// 잠근 것 안의 `row`(`[[이름, 값]…]`)를 장부 칸으로. 모양이 틀리면 `None`.
fn row_of(plain: &[u8]) -> Option<Vec<(String, Cell)>> {
    let v: Value = serde_json::from_slice(plain).ok()?;
    v.get("row")?
        .as_array()?
        .iter()
        .map(|pair| {
            let name = pair.get(0)?.as_str()?.to_string();
            Some((name, Cell::from_json(pair.get(1)?)?))
        })
        .collect()
}

/// 실패를 적어요: 횟수 +1, 다음 보낼 때(약속 0-3), 마지막 실패 코드.
async fn failed(st: &St, slip_id: i64, no: &str, code: &str) -> Result<(), ApiError> {
    let now = st.clock.now_ms();
    let err = code.to_string();
    st.db
        .write(move |tx| {
            let tries: Option<i64> = tx
                .query_row(
                    "SELECT COALESCE(o.tries, 0) FROM slips s LEFT JOIN slip_out o ON o.slip_id = s.slip_id
                     WHERE s.slip_id = ?1 AND s.ledger_state = 'wait'",
                    [slip_id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(tries) = tries {
                let n = tries + 1;
                tx.execute(
                    "INSERT INTO slip_out(slip_id, tries, next_try_at, last_err) VALUES (?4, ?1, ?2, ?3)
                     ON CONFLICT(slip_id) DO UPDATE SET tries = excluded.tries,
                        next_try_at = excluded.next_try_at, last_err = excluded.last_err",
                    params![n, now + retry_gap(n, &err), err, slip_id],
                )?;
            }
            Ok(())
        })
        .await?;
    st.log.line(
        "slip_ledger_failed",
        &[("no", no.to_string()), ("code", code.to_string())],
    );
    Ok(())
}
