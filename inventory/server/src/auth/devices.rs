//! 기기 승인·거절·해제·공용(약속 2-13, 설계 4-3). 1B의 [설정 → 폰]이 그대로 불러요. 모두 받은 트랜잭션
//! 하나 안에서 상태·열쇠·기록을 같이 바꿔요. 없는 기기는 404 `not_found`, 상태가 안 맞으면 409 `bad_state`예요.

use super::key;
use crate::error::{ApiError, Code};
use crate::events::{self, Actor, NewEvent};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::json;

/// 기기 줄에서 보는 칸.
struct Device {
    kind: String,
    state: String,
    person: Option<String>,
    shared: bool,
}

fn load(tx: &Transaction, device_id: i64) -> Result<Device, ApiError> {
    tx.query_row(
        "SELECT kind, state, person, shared FROM devices WHERE device_id = ?1",
        [device_id],
        |r| {
            Ok(Device {
                kind: r.get(0)?,
                state: r.get(1)?,
                person: r.get(2)?,
                shared: r.get(3)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| ApiError::of(Code::NotFound))
}

fn bad_state() -> ApiError {
    ApiError::of(Code::BadState)
}

/// 기록 한 줄: `data`는 `{"device_id":…,"person":…}`(사람은 그 기기의 주인)이에요.
fn record(
    tx: &Transaction,
    kind: &str,
    by: &Actor,
    device_id: i64,
    person: Option<&str>,
    now_ms: i64,
) -> rusqlite::Result<()> {
    let data = json!({ "device_id": device_id, "person": person });
    events::append(
        tx,
        &NewEvent {
            at: now_ms,
            kind,
            batch_id: None,
            unit_id: None,
            actor: by,
            place_id: None,
            reason: None,
            data: Some(&data),
            obs_key: None,
        },
    )?;
    Ok(())
}

/// 해제된 줄로 바꾸고(공용도 풀어요) 그 기기의 열쇠·대기표를 모두 끝내요.
fn mark_released(tx: &Transaction, device_id: i64, now_ms: i64) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE devices SET state = 'released', shared = 0 WHERE device_id = ?1",
        [device_id],
    )?;
    key::end_for_device(tx, device_id, "released", now_ms)?;
    Ok(())
}

/// 승인: `pending`만 → `approved`. 앱 기기면 그 사람의 예전 승인된 내 폰(공용 아님)을 해제하고 그 열쇠를
/// 끝내요(한 사람 한 폰). 해제한 폰의 번호를 돌려줘요. PC 브라우저는 (브라우저, 사람) 짝이라 한 사람이 여럿
/// 가져도 돼서 아무것도 해제하지 않고 `None`이에요. 기록은 `device_approved`, 해제한 폰에는 `device_released`.
pub fn approve(
    tx: &Transaction,
    device_id: i64,
    by: &Actor,
    now_ms: i64,
) -> Result<Option<i64>, ApiError> {
    let device = load(tx, device_id)?;
    if device.state != "pending" {
        return Err(bad_state());
    }
    let mut released = None;
    if device.kind == "app" {
        if let Some(person) = device.person.as_deref() {
            let olds: Vec<i64> = {
                let mut stmt = tx.prepare(
                    "SELECT device_id FROM devices
                     WHERE kind = 'app' AND state = 'approved' AND shared = 0 AND person = ?1
                       AND device_id <> ?2
                     ORDER BY device_id",
                )?;
                let rows = stmt.query_map(params![person, device_id], |r| r.get(0))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            for old in olds {
                mark_released(tx, old, now_ms)?;
                record(tx, events::DEVICE_RELEASED, by, old, Some(person), now_ms)?;
                released.get_or_insert(old);
            }
        }
    }
    tx.execute(
        "UPDATE devices SET state = 'approved', approved_by = ?1 WHERE device_id = ?2",
        params![by.name, device_id],
    )?;
    record(
        tx,
        events::DEVICE_APPROVED,
        by,
        device_id,
        device.person.as_deref(),
        now_ms,
    )?;
    Ok(released)
}

/// 거절: `pending`만 → `rejected`. 그 기기의 대기표를 끝내요(끝난 까닭 `rejected`. `login/wait`는 그 대기표에
/// 403 `device_rejected`로 답해요). 기록은 `device_rejected`.
pub fn reject(tx: &Transaction, device_id: i64, by: &Actor, now_ms: i64) -> Result<(), ApiError> {
    let device = load(tx, device_id)?;
    if device.state != "pending" {
        return Err(bad_state());
    }
    tx.execute(
        "UPDATE devices SET state = 'rejected' WHERE device_id = ?1",
        [device_id],
    )?;
    key::end_for_device(tx, device_id, "rejected", now_ms)?;
    record(
        tx,
        events::DEVICE_REJECTED,
        by,
        device_id,
        device.person.as_deref(),
        now_ms,
    )?;
    Ok(())
}

/// 해제: `released`가 아닌 것 → `released`(공용도 풀어요). 그 기기의 열쇠·대기표를 바로 모두 끝내요.
/// 해제된 기기만 '처음 보는 기기'로 돌아가요. 기록은 `device_released`.
pub fn release(tx: &Transaction, device_id: i64, by: &Actor, now_ms: i64) -> Result<(), ApiError> {
    let device = load(tx, device_id)?;
    if device.state == "released" {
        return Err(bad_state());
    }
    mark_released(tx, device_id, now_ms)?;
    record(
        tx,
        events::DEVICE_RELEASED,
        by,
        device_id,
        device.person.as_deref(),
        now_ms,
    )?;
    Ok(())
}

/// 공용으로: 승인된 앱 기기(아직 공용이 아닌 것)만 → `shared = 1`. 살아 있는 기기 열쇠는 사람 없는 열쇠로
/// 바뀌어(폰에서 다시 로그인하지 않아도 공용 폰으로 열려 있게) 그대로 살아 있고, 남은 대기표는 끝나요
/// (`shared`). 주인 칸(`person`)은 그대로 둬요. 기록은 `device_shared`.
pub fn share(tx: &Transaction, device_id: i64, by: &Actor, now_ms: i64) -> Result<(), ApiError> {
    let device = load(tx, device_id)?;
    if device.kind != "app" || device.state != "approved" || device.shared {
        return Err(bad_state());
    }
    tx.execute(
        "UPDATE devices SET shared = 1 WHERE device_id = ?1",
        [device_id],
    )?;
    key::forget_person(tx, device_id)?;
    key::end_waits(tx, device_id, "shared", now_ms)?;
    record(
        tx,
        events::DEVICE_SHARED,
        by,
        device_id,
        device.person.as_deref(),
        now_ms,
    )?;
    Ok(())
}
