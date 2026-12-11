//! 기록 한 줄 더하기(약속 1-8, 계획 1B의 '기록 모양'). 1B의 모든 기록은 이것으로 더해요.

use crate::events::{self, Actor, NewEvent, SETTINGS_CHANGED};
use rusqlite::Transaction;
use serde_json::{json, Value};

/// 기록 한 줄: 누가·무엇(`kind`)·어느 묶음·폰·위치·사유·`data`. 같은 트랜잭션에서 바꾼 값과 같이 남겨요.
#[allow(clippy::too_many_arguments)]
pub fn record(
    tx: &Transaction,
    kind: &str,
    actor: &Actor,
    batch_id: Option<&str>,
    unit_id: Option<i64>,
    place_id: Option<i64>,
    reason: Option<&str>,
    data: &Value,
    now_ms: i64,
) -> rusqlite::Result<()> {
    events::append(
        tx,
        &NewEvent {
            at: now_ms,
            kind,
            batch_id,
            unit_id,
            actor,
            place_id,
            reason,
            data: Some(data),
            obs_key: None,
        },
    )?;
    Ok(())
}

/// 설정 바꿈 기록(`settings_changed`): `{what, id, field, before, after}`. 새로 만들면 `field`·`before`가
/// `null`이고 `after`가 만든 줄이에요.
#[allow(clippy::too_many_arguments)]
pub fn setting(
    tx: &Transaction,
    actor: &Actor,
    what: &str,
    id: Value,
    field: Option<&str>,
    before: Value,
    after: Value,
    now_ms: i64,
) -> rusqlite::Result<()> {
    let data = json!({
        "what": what,
        "id": id,
        "field": field,
        "before": before,
        "after": after,
    });
    record(
        tx,
        SETTINGS_CHANGED,
        actor,
        None,
        None,
        None,
        None,
        &data,
        now_ms,
    )
}
