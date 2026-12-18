//! 장부 넣기(약속 0-3 · 4-2): 잠근 줄을 풀어 입구 `ledger_add`로 보내요. 서버 전체에서 한 번에 하나예요
//! (`SlipCtx.send`). 로그에는 접수번호·줄 번호·실패 코드만 적어요.

use super::lock;
use super::row::Cell;
use crate::door::DoorErr;
use crate::error::ApiError;
use crate::events::{self, Actor, NewEvent, SLIP_LEDGER};
use crate::limits::{LEDGER_RETRY_MAX_MS, LEDGER_RETRY_MIN_MS};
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
                            ledger_missing = ?3, last_err = NULL, updated_at = ?2
                         WHERE slip_id = ?4 AND ledger_state = 'wait'",
                        params![added.row, now, missing.to_string(), slip_id],
                    )?;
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
                    "SELECT tries FROM slips WHERE slip_id = ?1 AND ledger_state = 'wait'",
                    [slip_id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(tries) = tries {
                let n = tries + 1;
                tx.execute(
                    "UPDATE slips SET tries = ?1, next_try_at = ?2, last_err = ?3, updated_at = ?4
                     WHERE slip_id = ?5",
                    params![n, now + retry_gap(n, &err), err, now, slip_id],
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
