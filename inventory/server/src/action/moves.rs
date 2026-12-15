//! 이동(설계 6장 · 2단계 약속 1-5·1-7·2-4·3-3): 폰클 이름, 이동 상태 계산, 앱의 받을 이동 목록, PC 이동 목록·보기.

use super::look::{kst_day, stored_place};
use crate::auth::key::{self, Key, Person};
use crate::error::ApiError;
use crate::events::Role;
use crate::http::gate::Gate;
use crate::http::scope::{ApiResult, Out};
use crate::limits::{MOVE_LATE_MS, RECENT_MS};
use crate::models;
use crate::pc::view::pc_model;
use crate::work;
use crate::St;
use axum::extract::State;
use rusqlite::{params, Connection, OptionalExtension};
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

/// PC 이동 줄의 이동 칸.
struct PcMove {
    move_id: String,
    from: i64,
    to: i64,
    sent_at: i64,
    sent_by: String,
    note: Option<String>,
    test: bool,
}

/// 이동에 든 폰 한 대와 결과.
struct PcUnit {
    unit_id: i64,
    brand: String,
    number: String,
    model_id: Option<i64>,
    result: Option<String>,
    result_at: Option<i64>,
}

const PC_MOVE_COLUMNS: &str =
    "m.move_id, m.from_place_id, m.to_place_id, m.sent_at, m.sent_by, m.note, m.test";

fn pc_move(r: &rusqlite::Row) -> rusqlite::Result<PcMove> {
    Ok(PcMove {
        move_id: r.get(0)?,
        from: r.get(1)?,
        to: r.get(2)?,
        sent_at: r.get(3)?,
        sent_by: r.get(4)?,
        note: r.get(5)?,
        test: r.get(6)?,
    })
}

fn pc_units(conn: &Connection, move_id: &str) -> rusqlite::Result<Vec<PcUnit>> {
    let mut stmt = conn.prepare(
        "SELECT mu.unit_id, u.brand, u.number, u.model_id, mu.result, mu.result_at FROM move_units mu
         JOIN units u ON u.unit_id = mu.unit_id
         WHERE mu.move_id = ?1 AND mu.deleted = 0 ORDER BY u.unit_id",
    )?;
    let rows = stmt.query_map([move_id], |r| {
        Ok(PcUnit {
            unit_id: r.get(0)?,
            brand: r.get(1)?,
            number: r.get(2)?,
            model_id: r.get(3)?,
            result: r.get(4)?,
            result_at: r.get(5)?,
        })
    })?;
    rows.collect()
}

/// PC 이동 한 줄(약속 3-3): 받음(받기·수령 변경·판매)·취소·분실(반품 포함)·남음 수와 상태, 24시간 넘게 남았으면 `late`.
fn pc_line(conn: &Connection, m: &PcMove, units: &[PcUnit], now: i64) -> rusqlite::Result<Value> {
    let results: Vec<Option<&str>> = units.iter().map(|u| u.result.as_deref()).collect();
    let count_of = |want: &[&str]| {
        results
            .iter()
            .filter(|r| r.is_some_and(|r| want.contains(&r)))
            .count()
    };
    let left = results.iter().filter(|r| r.is_none()).count();
    Ok(json!({
        "move_id": m.move_id,
        "phoneclick": phoneclick(conn, m.from, m.to, left > 0)?,
        "from": place_json(conn, m.from)?,
        "to": place_json(conn, m.to)?,
        "sent_at": m.sent_at,
        "sent_by": m.sent_by,
        "note": m.note,
        "count": units.len(),
        "received": count_of(&["received", "received_other", "sold"]),
        "cancelled": count_of(&["cancelled"]),
        "lost": count_of(&["lost", "returned"]),
        "left": left,
        "state": state_of(&results),
        "late": left > 0 && m.sent_at < now - MOVE_LATE_MS,
        "test": m.test,
    }))
}

/// `GET /pc/api/moves?state=`의 답 `{moves}`: 열린 것(남은 폰 있음)은 오래된 것부터, 끝난 것은 마지막 결과가 최근
/// 14일 안인 것을 최근 것부터. 시험 이동도 `test: true`로 나와요.
pub fn pc_list(conn: &Connection, done: bool, now: i64) -> rusqlite::Result<Value> {
    let open = "EXISTS (SELECT 1 FROM move_units mu
                        WHERE mu.move_id = m.move_id AND mu.result IS NULL AND mu.deleted = 0)";
    let last = "(SELECT MAX(mu.result_at) FROM move_units mu
                 WHERE mu.move_id = m.move_id AND mu.deleted = 0)";
    let sql = if done {
        format!(
            "SELECT {PC_MOVE_COLUMNS} FROM moves m WHERE m.deleted = 0 AND NOT {open}
               AND {last} >= ?1 ORDER BY {last} DESC, m.move_id"
        )
    } else {
        format!(
            "SELECT {PC_MOVE_COLUMNS} FROM moves m WHERE m.deleted = 0 AND {open}
             ORDER BY m.sent_at, m.move_id"
        )
    };
    let rows = {
        let mut stmt = conn.prepare(&sql)?;
        if done {
            let rows = stmt.query_map([now - RECENT_MS], pc_move)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            let rows = stmt.query_map([], pc_move)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        }
    };
    let mut moves = Vec::with_capacity(rows.len());
    for m in &rows {
        let units = pc_units(conn, &m.move_id)?;
        moves.push(pc_line(conn, m, &units, now)?);
    }
    Ok(json!({ "moves": moves }))
}

/// `GET /pc/api/moves/{move_id}`: 이동 줄 + `units[{unit_id, brand, number, model, result, result_at}]`. 없으면 `None`.
pub fn pc_one(conn: &Connection, move_id: &str, now: i64) -> rusqlite::Result<Option<Value>> {
    let m = conn
        .query_row(
            &format!(
                "SELECT {PC_MOVE_COLUMNS} FROM moves m WHERE m.move_id = ?1 AND m.deleted = 0"
            ),
            [move_id],
            pc_move,
        )
        .optional()?;
    let Some(m) = m else {
        return Ok(None);
    };
    let units = pc_units(conn, &m.move_id)?;
    let mut v = pc_line(conn, &m, &units, now)?;
    let mut list = Vec::with_capacity(units.len());
    for u in &units {
        let model = match u.model_id {
            Some(id) => pc_model(conn, id)?,
            None => None,
        };
        list.push(json!({
            "unit_id": u.unit_id,
            "brand": u.brand,
            "number": u.number,
            "model": model,
            "result": u.result,
            "result_at": u.result_at,
        }));
    }
    v["units"] = json!(list);
    Ok(Some(v))
}
