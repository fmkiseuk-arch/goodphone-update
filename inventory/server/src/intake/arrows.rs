//! 상태 화살표(설계 9-2): 확인·묶음 반려·빼기와 그 되돌리기. 여기는 폰과 묶음의 상태와 기록만 맡아요.
//! 권한·[확인] 조건·입고가는 부르는 쪽(1B)이 먼저 봐요.

use crate::error::{ApiError, Code};
use crate::events::{self, Actor, NewEvent};
use crate::intake::judge::blocked_message;
use crate::numbers::{self, LiveUnit};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Arrow {
    Confirm,
    RejectBatch,
    RemoveUnit,
    UndoConfirm,
    UndoRejectBatch,
    UndoRejectUnit,
}

/// 바꿀 폰 하나.
struct Pick {
    unit_id: i64,
    brand: String,
    number: String,
    place_id: i64,
    test: bool,
}

/// 시험 묶음을 반려할 때 적는 사유.
const TEST_REASON: &str = "시험";

fn bad_state() -> ApiError {
    ApiError::of(Code::BadState)
}

fn not_found() -> ApiError {
    ApiError::of(Code::NotFound)
}

/// 기록에 적는 '누가'의 이름: 표시 이름 → 이름 → `서버`.
fn by_of(actor: &Actor) -> String {
    actor
        .display
        .clone()
        .or_else(|| actor.name.clone())
        .unwrap_or_else(|| "서버".to_string())
}

/// 그 묶음의 폰 가운데 조건에 맞는 것을 모두 골라요.
fn pick(
    tx: &Transaction,
    batch_id: &str,
    state: &str,
    via: Option<&str>,
    only: Option<i64>,
) -> rusqlite::Result<Vec<Pick>> {
    let mut st = tx.prepare(
        "SELECT unit_id, brand, number, place_id, test FROM units
         WHERE batch_id = ?1 AND state = ?2
           AND (?3 IS NULL OR rejected_via = ?3)
           AND (?4 IS NULL OR unit_id = ?4)
         ORDER BY unit_id",
    )?;
    let rows = st.query_map(params![batch_id, state, via, only], |r| {
        Ok(Pick {
            unit_id: r.get(0)?,
            brand: r.get(1)?,
            number: r.get(2)?,
            place_id: r.get(3)?,
            test: r.get::<_, i64>(4)? != 0,
        })
    })?;
    rows.collect()
}

/// 화살표를 적용해요. 바뀐 `unit_id`들을 돌려줘요. 안 되면 아무것도 바꾸지 않아요(바꿀 폰을 먼저
/// 모두 고르고 검사한 뒤에 바꿔요).
pub fn apply(
    tx: &Transaction,
    batch_id: &str,
    unit_id: Option<i64>,
    arrow: Arrow,
    actor: &Actor,
    reason: Option<&str>,
    now_ms: i64,
) -> Result<Vec<i64>, ApiError> {
    let exists: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM batches WHERE batch_id = ?1 AND deleted = 0",
            [batch_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(not_found());
    }
    // 한 대짜리 화살표는 그 폰이 이 묶음에 있어야 해요.
    let single = matches!(arrow, Arrow::RemoveUnit | Arrow::UndoRejectUnit);
    if single {
        let id = unit_id.ok_or_else(not_found)?;
        let there: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM units WHERE unit_id = ?1 AND batch_id = ?2 AND deleted = 0",
                params![id, batch_id],
                |r| r.get(0),
            )
            .optional()?;
        if there.is_none() {
            return Err(not_found());
        }
    }
    let only = if single { unit_id } else { None };

    let (from, via, to, kind) = match arrow {
        Arrow::Confirm => ("pending", None, "stock", events::BATCH_CONFIRMED),
        Arrow::RejectBatch => ("pending", None, "rejected", events::BATCH_REJECTED),
        Arrow::RemoveUnit => ("pending", None, "rejected", events::UNIT_REMOVED),
        Arrow::UndoConfirm => ("stock", None, "pending", events::UNDONE),
        Arrow::UndoRejectBatch => ("rejected", Some("batch"), "pending", events::UNDONE),
        Arrow::UndoRejectUnit => ("rejected", Some("remove"), "pending", events::UNDONE),
    };
    let picked = pick(tx, batch_id, from, via, only)?;
    if picked.is_empty() {
        return Err(bad_state());
    }
    // 반려를 되돌리면 그 번호가 다른 곳에 살아 있는지 먼저 모두 봐요(시험 폰은 보지 않아요).
    if matches!(arrow, Arrow::UndoRejectBatch | Arrow::UndoRejectUnit) {
        let mut alive: Vec<Value> = Vec::new();
        for p in picked.iter().filter(|p| !p.test) {
            if let Some(live) = numbers::find_live(tx, &p.brand, &p.number)? {
                alive.push(alive_line(p, &live));
            }
        }
        if !alive.is_empty() {
            return Err(ApiError::of(Code::NumberAlive).with("units", Value::Array(alive)));
        }
    }

    let via_now = match arrow {
        Arrow::RejectBatch => Some("batch"),
        Arrow::RemoveUnit => Some("remove"),
        _ => None,
    };
    let rejecting = to == "rejected";
    let mut changed = Vec::with_capacity(picked.len());
    for p in &picked {
        if rejecting {
            tx.execute(
                "UPDATE units SET state = ?2, rejected_via = ?3, rejected_reason = ?4,
                     rejected_at = ?5 WHERE unit_id = ?1",
                params![p.unit_id, to, via_now, reason, now_ms],
            )?;
        } else if to == "pending" && from == "rejected" {
            tx.execute(
                "UPDATE units SET state = ?2, rejected_via = NULL, rejected_reason = NULL,
                     rejected_at = NULL WHERE unit_id = ?1",
                params![p.unit_id, to],
            )?;
        } else {
            tx.execute(
                "UPDATE units SET state = ?2 WHERE unit_id = ?1",
                params![p.unit_id, to],
            )?;
        }
        events::append(
            tx,
            &NewEvent {
                at: now_ms,
                kind,
                batch_id: Some(batch_id),
                unit_id: Some(p.unit_id),
                actor,
                place_id: Some(p.place_id),
                reason,
                data: None,
                obs_key: None,
            },
        )?;
        changed.push(p.unit_id);
    }

    let state = recompute_batch_state(tx, batch_id)?;
    let by = by_of(actor);
    if arrow == Arrow::Confirm {
        tx.execute(
            "UPDATE batches SET confirmed_by = ?2, confirmed_at = ?3 WHERE batch_id = ?1",
            params![batch_id, by, now_ms],
        )?;
    } else if rejecting && state == "rejected" {
        tx.execute(
            "UPDATE batches SET rejected_by = ?2, rejected_at = ?3, rejected_reason = ?4
             WHERE batch_id = ?1",
            params![batch_id, by, now_ms, reason],
        )?;
    }
    Ok(changed)
}

/// 시험 묶음의 `pending`·`stock` 폰을 모두 반려해요(설계 9-2: 6시간 뒤 서버가 해요). 폰은 `rejected_via = 'test'`,
/// 사유 `시험`이고, 폰마다 `batch_rejected` 기록(`Actor::system()`)이 하나 생겨요. 묶음이 모두 반려되면
/// '최근 반려' 칸은 `서버`예요. 시험 묶음이 아니면 409 `bad_state`, 없으면 404. 바꾼 `unit_id`들을 돌려줘요.
pub fn reject_test_batch(
    tx: &Transaction,
    batch_id: &str,
    now_ms: i64,
) -> Result<Vec<i64>, ApiError> {
    let test: Option<i64> = tx
        .query_row(
            "SELECT test FROM batches WHERE batch_id = ?1 AND deleted = 0",
            [batch_id],
            |r| r.get(0),
        )
        .optional()?;
    match test {
        None => return Err(not_found()),
        Some(0) => return Err(bad_state()),
        Some(_) => {}
    }
    let mut picked = pick(tx, batch_id, "pending", None, None)?;
    picked.extend(pick(tx, batch_id, "stock", None, None)?);
    picked.sort_by_key(|p| p.unit_id);
    let actor = Actor::system();
    let mut changed = Vec::with_capacity(picked.len());
    for p in &picked {
        tx.execute(
            "UPDATE units SET state = 'rejected', rejected_via = 'test', rejected_reason = ?2,
                 rejected_at = ?3 WHERE unit_id = ?1",
            params![p.unit_id, TEST_REASON, now_ms],
        )?;
        events::append(
            tx,
            &NewEvent {
                at: now_ms,
                kind: events::BATCH_REJECTED,
                batch_id: Some(batch_id),
                unit_id: Some(p.unit_id),
                actor: &actor,
                place_id: Some(p.place_id),
                reason: Some(TEST_REASON),
                data: None,
                obs_key: None,
            },
        )?;
        changed.push(p.unit_id);
    }
    if recompute_batch_state(tx, batch_id)? == "rejected" && !changed.is_empty() {
        tx.execute(
            "UPDATE batches SET rejected_by = ?2, rejected_at = ?3, rejected_reason = ?4
             WHERE batch_id = ?1",
            params![batch_id, by_of(&actor), now_ms, TEST_REASON],
        )?;
    }
    Ok(changed)
}

/// `number_alive`의 `units[]` 한 줄(`check`의 막힌 번호 줄과 같은 모양).
fn alive_line(p: &Pick, live: &LiveUnit) -> Value {
    json!({
        "brand": p.brand,
        "number": p.number,
        "verdict": "blocked",
        "message": blocked_message(live),
        "where": {
            "state": live.state,
            "place_name": live.place_name,
            "in_date": live.in_date,
        },
    })
}

/// 묶음의 상태를 안의 폰으로 다시 맞춰요: `pending`이 하나라도 → `pending` · 없고 `stock` 등이
/// 있으면 → `confirmed` · 모두 `rejected` → `rejected`.
pub fn recompute_batch_state(tx: &Transaction, batch_id: &str) -> rusqlite::Result<&'static str> {
    let (pending, rejected, all): (i64, i64, i64) = tx.query_row(
        "SELECT COALESCE(SUM(state = 'pending'), 0), COALESCE(SUM(state = 'rejected'), 0), COUNT(*)
         FROM units WHERE batch_id = ?1",
        [batch_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let state = if pending > 0 {
        "pending"
    } else if all > 0 && rejected == all {
        "rejected"
    } else {
        "confirmed"
    };
    tx.execute(
        "UPDATE batches SET state = ?2 WHERE batch_id = ?1 AND state <> ?2",
        params![batch_id, state],
    )?;
    Ok(state)
}
