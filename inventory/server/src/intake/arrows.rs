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

/// 화살표 하나를 적용한 결과.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Applied {
    /// 상태가 바뀐 폰(확인이면 `pending` → `stock`).
    pub moved: Vec<i64>,
    /// 확인 때 '확인 전으로 나간' 폰 가운데 확인 표시만 붙인 것(상태는 `out` 그대로).
    pub stamped_sold: Vec<i64>,
    /// 확인 취소 때 그대로 둔 폰 수(2단계 일이 있었던 재고, 이동중·고객분출·나감).
    pub kept: i64,
}

/// 시험 묶음을 반려할 때 적는 사유.
const TEST_REASON: &str = "시험";

/// 살아 있는 상태들.
pub const LIVE: [&str; 4] = ["pending", "stock", "transit", "customer_out"];

/// 고르는 폰의 덧붙인 조건(이 파일 안의 고정 글만 써요).
const ANY: &str = "";
/// 확인 표시가 없는 나간 폰(확인 전 판매).
const SOLD_UNCONFIRMED: &str = " AND confirmed_at IS NULL";
/// 2단계 일이 한 번도 없었던 폰.
const UNTOUCHED: &str = " AND last_action_id IS NULL";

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

/// `pick`의 물음(`extra`는 위의 고정 조건 하나). `+state`: SQLite가 상태 찾아보기를 고르면 지금까지 팔린 폰을 모두 읽어서,
/// 묶음 번호로 찾게 해요(최종 점검 LONGRUN-1).
pub fn pick_sql(extra: &str) -> String {
    format!(
        "SELECT unit_id, brand, number, place_id, test FROM units
         WHERE batch_id = ?1 AND +state = ?2
           AND (?3 IS NULL OR rejected_via = ?3)
           AND (?4 IS NULL OR unit_id = ?4){extra}
         ORDER BY unit_id"
    )
}

/// 그 묶음의 폰 가운데 조건에 맞는 것을 모두 골라요(`extra`는 위의 고정 조건 하나).
fn pick(
    tx: &Transaction,
    batch_id: &str,
    state: &str,
    via: Option<&str>,
    only: Option<i64>,
    extra: &str,
) -> rusqlite::Result<Vec<Pick>> {
    let mut st = tx.prepare(&pick_sql(extra))?;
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

/// `sold_unconfirmed`의 물음(`+state`는 `pick_sql`과 같은 까닭이에요).
pub const SOLD_UNCONFIRMED_SQL: &str =
    "SELECT COUNT(*) FROM units WHERE batch_id = ?1 AND +state = 'out' AND confirmed_at IS NULL";

/// 그 묶음에서 확인 전으로 나간 폰 수.
pub fn sold_unconfirmed(tx: &Transaction, batch_id: &str) -> rusqlite::Result<i64> {
    tx.query_row(SOLD_UNCONFIRMED_SQL, [batch_id], |r| r.get(0))
}

/// [반려]·[빼기]가 확인 전 판매 때문에 안 될 때의 글(2단계 약속 1-10).
fn sold_blocks_reject(n: i64) -> ApiError {
    bad_state().msg(format!(
        "판매(개통)된 폰이 {n}대 있어요. [확인]하거나, 잘못 판 거면 관리자가 [나감 취소]한 뒤 반려해 주세요"
    ))
}

/// 반려를 되돌리려는 번호가 뒤에 다시 들어와 나갔을 때의 글([나감 취소]와 같은 글). 묶음이면 어느 번호인지 앞에 붙여요.
fn sold_later(p: &Pick, single: bool) -> ApiError {
    let which = if single {
        String::new()
    } else {
        format!("{}: ", p.number)
    };
    bad_state().msg(format!(
        "{which}이 번호는 뒤에 다시 들어와 나간 기록이 있어요. 가장 새 기록에서 해 주세요"
    ))
}

/// 화살표를 적용해요. 안 되면 아무것도 바꾸지 않아요(바꿀 폰을 먼저 모두 고르고 검사한 뒤에 바꿔요).
/// - 확인: `pending` 폰은 `stock`으로, 확인 전으로 나간 폰은 나감 그대로 확인 표시만. 둘 다 없으면 `bad_state`.
/// - 반려·빼기: 그 묶음에 확인 전으로 나간 폰이 있으면 `bad_state`(글에 그 수).
/// - 확인 취소: 2단계 일이 없었던 `stock` 폰만 `pending`으로. 돌릴 폰이 없으면 `bad_state`.
/// - 반려·빼기 취소: 그 번호가 다른 곳에 살아 있으면 `number_alive`, 뒤에 다시 들어와 나갔으면 `bad_state`.
/// - 상태가 바뀐 폰은 모두 `state_at`이 지금이에요.
pub fn apply(
    tx: &Transaction,
    batch_id: &str,
    unit_id: Option<i64>,
    arrow: Arrow,
    actor: &Actor,
    reason: Option<&str>,
    now_ms: i64,
) -> Result<Applied, ApiError> {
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
    // 설계 3-1: 확인 전에 판 폰이 있으면 묶음 [반려]만 막아요. [빼기]는 확인 대기 폰에만 되니 판 폰은 뺄 수 없고,
    // 같은 묶음의 다른 확인 대기 폰은 잘못 들어왔으면 뺄 수 있어요(최종 검토 Important 2).
    if arrow == Arrow::RejectBatch {
        let sold = sold_unconfirmed(tx, batch_id)?;
        if sold > 0 {
            return Err(sold_blocks_reject(sold));
        }
    }
    let extra = if arrow == Arrow::UndoConfirm {
        UNTOUCHED
    } else {
        ANY
    };
    let picked = pick(tx, batch_id, from, via, only, extra)?;
    let sold = if arrow == Arrow::Confirm {
        pick(tx, batch_id, "out", None, None, SOLD_UNCONFIRMED)?
    } else {
        Vec::new()
    };
    let kept = if arrow == Arrow::UndoConfirm {
        let live: i64 = tx.query_row(
            "SELECT COUNT(*) FROM units WHERE batch_id = ?1
               AND state IN ('stock','transit','customer_out','out')",
            [batch_id],
            |r| r.get(0),
        )?;
        live - picked.len() as i64
    } else {
        0
    };
    if picked.is_empty() && sold.is_empty() {
        if arrow == Arrow::UndoConfirm && kept > 0 {
            return Err(bad_state().msg("모두 이미 판매·이동돼서 돌릴 폰이 없어요"));
        }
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
        // 뒤에 다시 들어와 나간 번호도 안 돼요: 되돌려 [확인]하면 손님이 가진 폰이 재고가 돼요([나감 취소]와 같은 구멍, 최종 점검
        // NEWEYE-3). 이 기록보다 앞서 나간 것은 나갔다가 다시 들어온 폰이라 막지 않아요.
        for p in picked.iter().filter(|p| !p.test) {
            let last_out = numbers::last_out_unit(tx, &p.brand, &p.number)?;
            if last_out.is_some_and(|id| id > p.unit_id) {
                return Err(sold_later(p, single));
            }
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
                     rejected_at = ?5, state_at = ?5 WHERE unit_id = ?1",
                params![p.unit_id, to, via_now, reason, now_ms],
            )?;
        } else if to == "pending" && from == "rejected" {
            tx.execute(
                "UPDATE units SET state = ?2, rejected_via = NULL, rejected_reason = NULL,
                     rejected_at = NULL, state_at = ?3 WHERE unit_id = ?1",
                params![p.unit_id, to, now_ms],
            )?;
        } else if arrow == Arrow::Confirm {
            tx.execute(
                "UPDATE units SET state = ?2, confirmed_at = ?3, state_at = ?3 WHERE unit_id = ?1",
                params![p.unit_id, to, now_ms],
            )?;
        } else {
            // 확인 취소: 확인 표시도 지워요.
            tx.execute(
                "UPDATE units SET state = ?2, confirmed_at = NULL, state_at = ?3 WHERE unit_id = ?1",
                params![p.unit_id, to, now_ms],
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
    // 확인 전으로 나간 폰은 상태를 두고 확인 표시만 붙여요(기록은 같은 '확인').
    let mut stamped = Vec::with_capacity(sold.len());
    for p in &sold {
        tx.execute(
            "UPDATE units SET confirmed_at = ?2 WHERE unit_id = ?1",
            params![p.unit_id, now_ms],
        )?;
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
        stamped.push(p.unit_id);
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
    Ok(Applied {
        moved: changed,
        stamped_sold: stamped,
        kept,
    })
}

/// 시험 묶음의 살아 있는 폰(`pending`·`stock`·`transit`·`customer_out`)을 모두 반려해요(설계 9-2: 6시간 뒤 서버가
/// 해요. 2단계 설계 3-3: 이동중·고객분출 시험 폰도). 폰은 `rejected_via = 'test'`, 사유 `시험`이고, 폰마다
/// `batch_rejected` 기록(`Actor::system()`)이 하나 생겨요. 그 폰들의 열린 이동 줄은 `cancelled`로 닫아요. 묶음이
/// 모두 반려되면 '최근 반려' 칸은 `서버`예요. 확인 전에 팔린 시험 폰은 판매를 두고 확인 표시만 붙여요(기록
/// `batch_confirmed`, 사유 `시험`). 안 그러면 묶음이 영영 확인 대기로 남아요(최종 검토 Important 1). 그때 묶음이
/// 확인됨이 되면 '최근 확인' 칸도 `서버`예요. 시험 묶음이 아니면 409 `bad_state`, 없으면 404. 바꾼 `unit_id`들을
/// 돌려줘요.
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
    let mut picked = Vec::new();
    for state in LIVE {
        picked.extend(pick(tx, batch_id, state, None, None, ANY)?);
    }
    picked.sort_by_key(|p| p.unit_id);
    let actor = Actor::system();
    let mut changed = Vec::with_capacity(picked.len());
    for p in &picked {
        tx.execute(
            "UPDATE units SET state = 'rejected', rejected_via = 'test', rejected_reason = ?2,
                 rejected_at = ?3, state_at = ?3, to_place_id = NULL WHERE unit_id = ?1",
            params![p.unit_id, TEST_REASON, now_ms],
        )?;
        tx.execute(
            "UPDATE move_units SET result = 'cancelled', result_at = ?2
             WHERE unit_id = ?1 AND result IS NULL",
            params![p.unit_id, now_ms],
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
    let sold = pick(tx, batch_id, "out", None, None, SOLD_UNCONFIRMED)?;
    for p in &sold {
        tx.execute(
            "UPDATE units SET confirmed_at = ?2 WHERE unit_id = ?1",
            params![p.unit_id, now_ms],
        )?;
        events::append(
            tx,
            &NewEvent {
                at: now_ms,
                kind: events::BATCH_CONFIRMED,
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
    let state = recompute_batch_state(tx, batch_id)?;
    if state == "rejected" && !changed.is_empty() {
        tx.execute(
            "UPDATE batches SET rejected_by = ?2, rejected_at = ?3, rejected_reason = ?4
             WHERE batch_id = ?1",
            params![batch_id, by_of(&actor), now_ms, TEST_REASON],
        )?;
    } else if state == "confirmed" && !sold.is_empty() {
        tx.execute(
            "UPDATE batches SET confirmed_by = ?2, confirmed_at = ?3 WHERE batch_id = ?1",
            params![batch_id, by_of(&actor), now_ms],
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

/// 묶음의 상태를 안의 폰으로 다시 맞춰요: `pending`이 하나라도 있거나 확인 전으로 나간 폰이 있으면 → `pending` ·
/// 모두 `rejected` → `rejected` · 그 밖에는 → `confirmed`(2단계 설계 3-1).
pub fn recompute_batch_state(tx: &Transaction, batch_id: &str) -> rusqlite::Result<&'static str> {
    let (pending, rejected, all): (i64, i64, i64) = tx.query_row(
        "SELECT COALESCE(SUM(state = 'pending' OR (state = 'out' AND confirmed_at IS NULL)), 0),
                COALESCE(SUM(state = 'rejected'), 0), COUNT(*)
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
