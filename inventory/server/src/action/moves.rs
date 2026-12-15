//! 이동(설계 6장 · 2단계 약속 1-5·1-7·2-4): 폰클 이름, 이동 상태 계산, 앱의 받을 이동 목록.

use super::look::{kst_day, stored_place};
use crate::auth::key::{self, Key, Person};
use crate::error::ApiError;
use crate::events::Role;
use crate::http::gate::Gate;
use crate::http::scope::{ApiResult, Out};
use crate::models;
use crate::work;
use crate::St;
use axum::extract::State;
use rusqlite::{params, Connection};
use serde_json::{json, Value};

/// 이동의 폰클 이름(약속 1-5): 보낸 곳이 본점이면 `출고`, 받을 곳이 본점이면 `회수`(아직 남은 폰이 있으면
/// `회수대기`), 그 밖에는 `이동`이에요. 본점은 쓰는 위치 가운데 순서가 가장 앞인 곳이에요(`work::head_office`).
pub fn phoneclick(
    conn: &Connection,
    from: i64,
    to: i64,
    open: bool,
) -> rusqlite::Result<&'static str> {
    let head = work::head_office(conn)?.map(|(id, _)| id);
    Ok(if head == Some(from) {
        "출고"
    } else if head == Some(to) {
        if open {
            "회수대기"
        } else {
            "회수"
        }
    } else {
        "이동"
    })
}

/// 이동 상태(약속 1-7, 저장하지 않고 계산): 모두 아직이면 `open`, 일부만 아직이면 `partial`, 모두 받음·판매면
/// `done`, 모두 취소면 `cancelled`, 그 밖(섞임)은 `done_diff`.
pub fn state_of(results: &[Option<&str>]) -> &'static str {
    let waiting = results.iter().filter(|r| r.is_none()).count();
    if waiting == results.len() {
        "open"
    } else if waiting > 0 {
        "partial"
    } else if results
        .iter()
        .all(|r| matches!(r, Some("received") | Some("sold")))
    {
        "done"
    } else if results.iter().all(|r| *r == Some("cancelled")) {
        "cancelled"
    } else {
        "done_diff"
    }
}

fn place_json(conn: &Connection, id: i64) -> rusqlite::Result<Value> {
    Ok(json!({ "place_id": id, "name": work::place_name(conn, id)?.unwrap_or_default() }))
}

/// 이동 하나(약속 2-4의 한 줄): 모든 폰과 결과.
fn move_line(conn: &Connection, row: MoveRow, now: i64) -> Result<Value, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT u.brand, u.number, mu.result, u.model_id FROM move_units mu
         JOIN units u ON u.unit_id = mu.unit_id
         WHERE mu.move_id = ?1 AND mu.deleted = 0 ORDER BY u.unit_id",
    )?;
    let rows = stmt.query_map([&row.move_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, Option<i64>>(3)?,
        ))
    })?;
    let rows = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    let results: Vec<Option<&str>> = rows.iter().map(|(_, _, r, _)| r.as_deref()).collect();
    let state = state_of(&results);
    let left = results.iter().filter(|r| r.is_none()).count();
    let mut units = Vec::with_capacity(rows.len());
    for (brand, number, result, model_id) in &rows {
        let model = match model_id {
            Some(id) => models::by_id(conn, *id)?.map(|hit| hit.to_app_json()),
            None => None,
        };
        units.push(json!({ "brand": brand, "number": number, "result": result, "model": model }));
    }
    Ok(json!({
        "move_id": row.move_id,
        "phoneclick": phoneclick(conn, row.from, row.to, left > 0)?,
        "from": place_json(conn, row.from)?,
        "to": place_json(conn, row.to)?,
        "sent_at": row.sent_at,
        "sent_by": row.sent_by,
        "count": rows.len(),
        "left": left,
        "days": kst_day(now) - kst_day(row.sent_at),
        "state": state,
        "units": units,
    }))
}

struct MoveRow {
    move_id: String,
    from: i64,
    to: i64,
    sent_at: i64,
    sent_by: String,
}

/// 받을 이동(약속 2-4): 직원은 저장된 근무 위치로 오는 것, 개통실은 전부. 남은 폰이 있는 것만, 오래된 것부터.
fn incoming_of(
    conn: &Connection,
    person: &Person,
    role: Role,
    now: i64,
) -> Result<Value, ApiError> {
    let here = if role == Role::Staff {
        match stored_place(conn, &person.name, now)? {
            Some(id) => Some(id),
            None => return Ok(json!({ "place": null, "moves": [] })),
        }
    } else {
        None
    };
    let rows = {
        let mut stmt = conn.prepare(
            "SELECT m.move_id, m.from_place_id, m.to_place_id, m.sent_at, m.sent_by FROM moves m
             WHERE m.deleted = 0 AND m.test = ?1 AND (?2 IS NULL OR m.to_place_id = ?2)
               AND EXISTS (SELECT 1 FROM move_units mu
                           WHERE mu.move_id = m.move_id AND mu.result IS NULL AND mu.deleted = 0)
             ORDER BY m.sent_at, m.move_id",
        )?;
        let rows = stmt.query_map(params![person.test, here], |r| {
            Ok(MoveRow {
                move_id: r.get(0)?,
                from: r.get(1)?,
                to: r.get(2)?,
                sent_at: r.get(3)?,
                sent_by: r.get(4)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut moves = Vec::with_capacity(rows.len());
    for row in rows {
        moves.push(move_line(conn, row, now)?);
    }
    let place = match here {
        Some(id) => place_json(conn, id)?,
        None => Value::Null,
    };
    Ok(json!({ "place": place, "moves": moves }))
}

/// `GET /api/v1/moves/incoming`: 사람이 있는 열쇠만(사람 없는 열쇠는 403 `need_person`). 입구에 묻지 않아요.
pub async fn incoming(_: Gate, key: Key, State(st): State<St>) -> ApiResult {
    let person = key.person()?.clone();
    let role = key::role_of(&st.settings, &person.name);
    let now = st.clock.now_ms();
    let v = st
        .db
        .read(move |c| incoming_of(c, &person, role, now))
        .await?;
    Ok(Out(v))
}
