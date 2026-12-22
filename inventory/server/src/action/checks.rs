//! 확인할 것(2단계 약속 1-8·3-3 · 설계 10장). 저장하는 줄은 한 일 번호에 종류마다 한 줄이에요(`checks_once`
//! 색인). 계산하는 줄(고객분출 4일·이동 24시간·매장 바꿈)은 볼 때마다 만들고 번호(`check_id`)가 없어요.

use super::look::kst_day;
use crate::error::{ApiError, Code};
use crate::events::{
    self, Actor, NewEvent, CHECK_DONE, UNIT_RECEIVED_OTHER, UNIT_REVIVED, UNIT_TAKEN_OVER,
};
use crate::limits::{CUSTOMER_OUT_CHECK_MS, MOVE_LATE_MS, RECENT_MS};
use crate::pkimport::write::FROM_PK;
use crate::work;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::collections::HashMap;

/// 저절로 확인한 사람과 메모(약속 1-8).
const AUTO_BY: &str = "서버";
const AUTO_NOTE: &str = "나중에 들어갔어요";

/// 늦게 온 일·되살린 일의 몸을 남겨요. 그 일 번호의 그 종류 줄이 이미 있으면 몸만 새로 바꿔요.
#[allow(clippy::too_many_arguments)]
pub fn upsert_once(
    tx: &Transaction,
    kind: &str,
    action_id: &str,
    place_id: Option<i64>,
    actor_display: Option<&str>,
    reason: Option<&str>,
    body: &Value,
    test: bool,
    now: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO checks(kind, action_id, place_id, actor_display, reason, body, test, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(kind, action_id) DO UPDATE SET body = excluded.body",
        params![
            kind,
            action_id,
            place_id,
            actor_display,
            reason,
            body.to_string(),
            test,
            now
        ],
    )?;
    Ok(())
}

/// 이관·수령 변경·철회 재입고처럼 들어간 일의 확인할 것 한 줄(몸 없음). 이미 있으면 그대로 둬요.
#[allow(clippy::too_many_arguments)]
pub fn add(
    tx: &Transaction,
    kind: &str,
    action_id: &str,
    place_id: Option<i64>,
    actor_display: Option<&str>,
    reason: Option<&str>,
    test: bool,
    now: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO checks(kind, action_id, place_id, actor_display, reason, test, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(kind, action_id) DO NOTHING",
        params![kind, action_id, place_id, actor_display, reason, test, now],
    )?;
    Ok(())
}

/// 그 일이 나중에 들어갔어요: 아직 확인 안 한 `late_conflict`·`replay_failed` 줄을 서버가 확인해요.
pub fn resolve_by_action(tx: &Transaction, action_id: &str, now: i64) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE checks SET done_at = ?2, done_by = ?3, done_note = ?4
         WHERE action_id = ?1 AND kind IN ('late_conflict', 'replay_failed') AND done_at IS NULL",
        params![action_id, now, AUTO_BY, AUTO_NOTE],
    )
}

fn place_name(conn: &Connection, id: Option<i64>) -> rusqlite::Result<Option<String>> {
    match id {
        Some(id) => work::place_name(conn, id),
        None => Ok(None),
    }
}

/// 확인할 것의 폰 한 대(약속 3-3).
fn unit_json(unit_id: Option<i64>, brand: &str, number: &str, from: Option<String>) -> Value {
    json!({ "unit_id": unit_id, "brand": brand, "number": number, "from_place_name": from })
}

/// 저장하는 줄의 폰을 찾을 기록 종류(이관·수령 변경·철회 재입고). 늦게 온 일·되살린 일은 몸에서 찾아요.
fn event_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "take_over" => Some(UNIT_TAKEN_OVER),
        "receive_other" => Some(UNIT_RECEIVED_OTHER),
        "revive" => Some(UNIT_REVIVED),
        _ => None,
    }
}

/// 저장하는 줄의 폰: 그 일의 기록(`events.action_id`)과 기록의 `data.from`, 몸이 있는 줄은 보낸 번호 그대로.
fn stored_units(
    conn: &Connection,
    kind: &str,
    action_id: &str,
    body: &Value,
) -> rusqlite::Result<Vec<Value>> {
    let Some(ev) = event_kind(kind) else {
        let units = body["request"]["units"].as_array();
        return Ok(units
            .map(|us| {
                us.iter()
                    .map(|u| {
                        json!({ "unit_id": null, "brand": u["brand"], "number": u["number"],
                                     "from_place_name": null })
                    })
                    .collect()
            })
            .unwrap_or_default());
    };
    let mut stmt = conn.prepare(
        "SELECT e.unit_id, u.brand, u.number, e.data FROM events e
         JOIN units u ON u.unit_id = e.unit_id
         WHERE e.action_id = ?1 AND e.kind = ?2 ORDER BY e.event_id",
    )?;
    let rows = stmt
        .query_map(params![action_id, ev], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = Vec::with_capacity(rows.len());
    for (unit_id, brand, number, data) in rows {
        let from = data
            .and_then(|d| serde_json::from_str::<Value>(&d).ok())
            .and_then(|d| d["from"].as_i64());
        out.push(unit_json(
            Some(unit_id),
            &brand,
            &number,
            place_name(conn, from)?,
        ));
    }
    Ok(out)
}

/// 어떤 저장하는 줄을 읽을지.
enum Which {
    Open,
    DoneSince(i64),
    Id(i64),
}

/// 저장하는 줄들(약속 3-3의 모양). 열린 줄은 오래된 것부터, 확인한 줄은 최근에 확인한 것부터.
fn stored(conn: &Connection, which: Which) -> rusqlite::Result<Vec<Value>> {
    let (cond, arg) = match which {
        Which::Open => ("done_at IS NULL ORDER BY created_at, check_id", None),
        Which::DoneSince(t) => (
            "done_at IS NOT NULL AND done_at >= ?1 ORDER BY done_at DESC, check_id DESC",
            Some(t),
        ),
        Which::Id(id) => ("check_id = ?1", Some(id)),
    };
    let sql = format!(
        "SELECT check_id, kind, action_id, place_id, actor_display, reason, body, test, created_at,
                done_at, done_by, done_note
         FROM checks WHERE deleted = 0 AND {cond}"
    );
    let mut stmt = conn.prepare(&sql)?;
    let map = |r: &rusqlite::Row| {
        Ok((
            (
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
            ),
            (
                r.get::<_, Option<String>>(6)?,
                r.get::<_, bool>(7)?,
                r.get::<_, i64>(8)?,
                r.get::<_, Option<i64>>(9)?,
                r.get::<_, Option<String>>(10)?,
                r.get::<_, Option<String>>(11)?,
            ),
        ))
    };
    let rows = match arg {
        Some(a) => stmt
            .query_map([a], map)?
            .collect::<rusqlite::Result<Vec<_>>>()?,
        None => stmt
            .query_map([], map)?
            .collect::<rusqlite::Result<Vec<_>>>()?,
    };
    let mut out = Vec::with_capacity(rows.len());
    for ((check_id, kind, action_id, place_id, actor, reason), rest) in rows {
        let (body, test, created_at, done_at, done_by, note) = rest;
        let body = body
            .and_then(|b| serde_json::from_str::<Value>(&b).ok())
            .unwrap_or(Value::Null);
        out.push(json!({
            "check_id": check_id,
            "kind": kind,
            "at": created_at,
            "actor": actor,
            "place_name": place_name(conn, place_id)?,
            "reason": reason,
            "action_id": action_id,
            "units": stored_units(conn, &kind, &action_id, &body)?,
            "body": body,
            "done_at": done_at,
            "done_by": done_by,
            "note": note,
            "test": test,
        }));
    }
    Ok(out)
}

/// 계산하는 줄 하나(번호·몸·확인 칸은 늘 비어 있어요).
#[allow(clippy::too_many_arguments)]
fn computed(
    kind: &str,
    at: i64,
    actor: Option<String>,
    place: Option<String>,
    reason: Option<String>,
    action_id: Option<String>,
    units: Vec<Value>,
    test: bool,
) -> Value {
    json!({
        "check_id": null, "kind": kind, "at": at, "actor": actor, "place_name": place, "reason": reason,
        "action_id": action_id, "units": units, "body": null, "done_at": null, "done_by": null,
        "note": null, "test": test,
    })
}

/// 고객분출이 4일 넘은 폰마다 한 줄. 누가·사유는 그 폰의 마지막 고객분출 일에서 와요(나중에 불량으로 표시한 사람이
/// 아니에요. 최종 점검 SRVSTOCK-5). 그런 일이 없는 폰클 들여온 폰은 누가 칸이 `폰클에서 가져옴`이에요(폰클 들여오기
/// 설계 2-6).
fn customer_out_long(conn: &Connection, now: i64) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(
        "SELECT u.unit_id, u.brand, u.number, u.place_id, u.state_at, a.action_id,
                COALESCE(a.actor_display,
                         CASE WHEN a.action_id IS NULL AND b.import_id IS NOT NULL
                              THEN ?2 END),
                a.reason, u.test
         FROM units u LEFT JOIN actions a ON a.action_id =
                  (SELECT e.action_id FROM events e
                   WHERE e.unit_id = u.unit_id AND e.kind = 'unit_customer_out'
                   ORDER BY e.event_id DESC LIMIT 1)
              JOIN batches b ON b.batch_id = u.batch_id
         WHERE u.state = 'customer_out' AND u.deleted = 0 AND u.state_at < ?1
         ORDER BY u.state_at, u.unit_id",
    )?;
    let rows = stmt
        .query_map(params![now - CUSTOMER_OUT_CHECK_MS, FROM_PK], |r| {
            Ok((
                (
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                ),
                (
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, bool>(8)?,
                ),
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = Vec::with_capacity(rows.len());
    for ((unit_id, brand, number, place_id, at), (action_id, actor, reason, test)) in rows {
        let units = vec![unit_json(Some(unit_id), &brand, &number, None)];
        let place = work::place_name(conn, place_id)?;
        out.push(computed(
            "customer_out_long",
            at,
            actor,
            place,
            reason,
            action_id,
            units,
            test,
        ));
    }
    Ok(out)
}

/// 보낸 지 24시간 넘었는데 남은 폰이 있는 이동마다 한 줄. 위치는 받을 곳, 폰은 아직 오는 중인 것만이에요.
fn move_late(conn: &Connection, now: i64) -> rusqlite::Result<Vec<Value>> {
    let moves = {
        let mut stmt = conn.prepare(
            "SELECT m.move_id, m.from_place_id, m.to_place_id, m.sent_at, m.sent_by, m.test FROM moves m
             WHERE m.deleted = 0 AND m.sent_at < ?1
               AND EXISTS (SELECT 1 FROM move_units mu
                           WHERE mu.move_id = m.move_id AND mu.result IS NULL AND mu.deleted = 0)
             ORDER BY m.sent_at, m.move_id",
        )?;
        let rows = stmt.query_map([now - MOVE_LATE_MS], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, bool>(5)?,
            ))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut stmt = conn.prepare(
        "SELECT mu.unit_id, u.brand, u.number FROM move_units mu JOIN units u ON u.unit_id = mu.unit_id
         WHERE mu.move_id = ?1 AND mu.result IS NULL AND mu.deleted = 0 ORDER BY u.unit_id",
    )?;
    let mut out = Vec::with_capacity(moves.len());
    for (move_id, from, to, sent_at, sent_by, test) in moves {
        let from_name = work::place_name(conn, from)?;
        let units = stmt
            .query_map([&move_id], |r| {
                Ok(unit_json(
                    Some(r.get(0)?),
                    &r.get::<_, String>(1)?,
                    &r.get::<_, String>(2)?,
                    from_name.clone(),
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        out.push(computed(
            "move_late",
            sent_at,
            Some(sent_by),
            work::place_name(conn, to)?,
            None,
            Some(move_id),
            units,
            test,
        ));
    }
    Ok(out)
}

/// 매장 바꿈 묶음 하나: 한 사람의 한국 날짜 하루(시험 표시도 같아야 해요).
struct DayGroup {
    at: i64,
    actor: Option<String>,
    place_id: Option<i64>,
    reason: Option<String>,
    action_ids: Vec<String>,
    flags: Vec<&'static str>,
    test: bool,
}

/// 최근 14일, 매장을 바꾸거나(`place_changed`) 짐작하거나(`place_guess`) 출근 기록 없이(`no_attendance`) 한 일을
/// (사람, 한국 날짜)마다 한 줄로 묶어요(설계 10장). 위치·사유는 그날 마지막 일의 것, 폰은 그 일들이 바꾼 폰이에요.
fn place_changed(conn: &Connection, now: i64) -> rusqlite::Result<Vec<Value>> {
    let rows = {
        let mut stmt = conn.prepare(
            "SELECT action_id, COALESCE(actor_name, actor_display, ''), actor_display, done_at, place_id,
                    place_reason, test, flag_place_changed, flag_place_guess, flag_no_attendance
             FROM actions
             WHERE deleted = 0 AND done_at >= ?1
               AND (flag_place_changed = 1 OR flag_place_guess = 1 OR flag_no_attendance = 1)
             ORDER BY done_at, action_id",
        )?;
        let rows = stmt.query_map([now - RECENT_MS], |r| {
            Ok((
                (
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, Option<i64>>(4)?,
                ),
                (
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, bool>(6)?,
                    [
                        (r.get::<_, bool>(7)?, "place_changed"),
                        (r.get::<_, bool>(8)?, "place_guess"),
                        (r.get::<_, bool>(9)?, "no_attendance"),
                    ],
                ),
            ))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut index: HashMap<(String, i64, bool), usize> = HashMap::new();
    let mut groups: Vec<DayGroup> = Vec::new();
    for ((action_id, who, display, done_at, place_id), (place_reason, test, flags)) in rows {
        let key = (who, kst_day(done_at), test);
        let i = *index.entry(key).or_insert_with(|| {
            groups.push(DayGroup {
                at: done_at,
                actor: None,
                place_id: None,
                reason: None,
                action_ids: Vec::new(),
                flags: Vec::new(),
                test,
            });
            groups.len() - 1
        });
        let g = &mut groups[i];
        g.at = done_at;
        g.actor = display;
        g.place_id = place_id;
        if place_reason.is_some() {
            g.reason = place_reason;
        }
        g.action_ids.push(action_id);
        for (on, flag) in flags {
            if on && !g.flags.contains(&flag) {
                g.flags.push(flag);
            }
        }
    }
    let mut stmt = conn.prepare(
        "SELECT e.unit_id, u.brand, u.number FROM events e JOIN units u ON u.unit_id = e.unit_id
         WHERE e.action_id = ?1 ORDER BY e.event_id",
    )?;
    let mut out = Vec::with_capacity(groups.len());
    for g in groups {
        let mut seen: Vec<i64> = Vec::new();
        let mut units = Vec::new();
        for id in &g.action_ids {
            let rows = stmt
                .query_map([id], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (unit_id, brand, number) in rows {
                if !seen.contains(&unit_id) {
                    seen.push(unit_id);
                    units.push(unit_json(Some(unit_id), &brand, &number, None));
                }
            }
        }
        let mut v = computed(
            "place_changed",
            g.at,
            g.actor,
            place_name(conn, g.place_id)?,
            g.reason,
            None,
            units,
            g.test,
        );
        v["count"] = json!(g.action_ids.len());
        v["flags"] = json!(g.flags);
        out.push(v);
    }
    Ok(out)
}

/// 볼 때마다 계산하는 줄: 고객분출 4일 · 이동 24시간 · 매장 바꿈(약속 1-8). 시험 줄은 `test: true`예요.
pub fn live(conn: &Connection, now: i64) -> rusqlite::Result<Vec<Value>> {
    let mut out = customer_out_long(conn, now)?;
    out.extend(move_late(conn, now)?);
    out.extend(place_changed(conn, now)?);
    Ok(out)
}

/// `GET /pc/api/checks`의 답 `{open_count, checks}`(약속 3-3). `done`이 거짓이면 열린 저장하는 줄과 계산하는 줄을
/// 때(`at`) 차례로, 참이면 최근 14일에 확인한 줄을 최근 것부터 줘요. `open_count`는 늘 열린 줄 가운데 시험이 아닌 수예요.
pub fn pc_list(conn: &Connection, done: bool, now: i64) -> rusqlite::Result<Value> {
    let mut open = stored(conn, Which::Open)?;
    open.extend(live(conn, now)?);
    open.sort_by_key(|v| v["at"].as_i64().unwrap_or(0));
    let open_count = open.iter().filter(|v| v["test"] != true).count();
    let checks = if done {
        stored(conn, Which::DoneSince(now - RECENT_MS))?
    } else {
        open
    };
    Ok(json!({ "open_count": open_count, "checks": checks }))
}

/// [확인했어요]: 확인한 사람·때·메모를 남기고 기록 `check_done` 한 줄. 이미 확인한 줄은 바꾸지 않고 그대로 돌려줘요.
/// 없는 번호는 404예요(계산하는 줄은 번호가 없어요).
pub fn mark_done(
    tx: &Transaction,
    check_id: i64,
    actor: &Actor,
    note: Option<&str>,
    now: i64,
) -> Result<Value, ApiError> {
    let row: Option<(String, Option<i64>, Option<i64>)> = tx
        .query_row(
            "SELECT kind, place_id, done_at FROM checks WHERE check_id = ?1 AND deleted = 0",
            [check_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((kind, place_id, done_at)) = row else {
        return Err(ApiError::of(Code::NotFound));
    };
    if done_at.is_none() {
        tx.execute(
            "UPDATE checks SET done_at = ?2, done_by = ?3, done_note = ?4 WHERE check_id = ?1",
            params![check_id, now, actor.display, note],
        )?;
        let data = json!({ "check_id": check_id, "kind": kind });
        events::append(
            tx,
            &NewEvent {
                at: now,
                kind: CHECK_DONE,
                batch_id: None,
                unit_id: None,
                actor,
                place_id,
                reason: note,
                data: Some(&data),
                obs_key: None,
            },
        )?;
    }
    stored(tx, Which::Id(check_id))?
        .pop()
        .ok_or_else(|| ApiError::of(Code::NotFound))
}
