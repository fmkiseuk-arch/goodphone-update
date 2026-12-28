//! 일 하나를 한 트랜잭션 안에서 적용해요(2단계 약속 2-3의 7). 같은 일 번호를 다시 보고 → 위치 번호 → 번호마다
//! 그 사람에게 보이는 폰(약속 1-6)을 찾아 규칙(`rules::can`)으로 되는지 보고 → 하나라도 안 되면 아무것도 안 바꾸고
//! 막힌 줄들을 돌려줘요. 다 되면 상태·기록(`action_id`)·`last_action_id`·`state_at`·일 줄과 영수증을 남겨요.

use super::body::ActionIn;
use super::checks;
use super::moves;
use super::receipt::{self, ActionReceipt};
use super::rules::{self, UnitNow, Viewer, Who};
use super::{Doer, Kind};
use crate::clock::kst_md;
use crate::db::settings::SettingsCache;
use crate::error::{ApiError, Code};
use crate::events::{self, Actor, NewEvent, Role};
use crate::intake::arrows::recompute_batch_state;
use crate::intake::judge;
use crate::intake::judge::ro;
use crate::intake::register::usable_place;
use crate::numbers;
use rusqlite::types::Type;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// '방금' 나갔다고 말하는 길이(1시간).
const JUST_NOW_MS: i64 = 60 * 60 * 1000;

/// 고친 [처리] 시각과 받은 때.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Timing {
    pub t: i64,
    pub received_at: i64,
}

/// 일이 온 곳.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    App,
    Pc,
}

impl Source {
    fn as_str(self) -> &'static str {
        match self {
            Source::App => "app",
            Source::Pc => "pc",
        }
    }
}

/// 안 되는 폰들의 줄(`{brand, number, state, group, message, can}`).
#[derive(Clone, Debug, PartialEq)]
pub struct Blocked {
    pub units: Vec<Value>,
}

/// `run`의 결과.
#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    /// 새로 적용했어요(200의 본문).
    Done(Value),
    /// 그사이 같은 일 번호가 들어와 있었어요(처음 결과).
    Existing(Value),
    /// 안 되는 폰이 있어요(409). 아무것도 안 바꿨어요.
    Blocked(Blocked),
}

/// 찾은 폰.
struct Found {
    unit_id: i64,
    batch_id: String,
    now: UnitNow,
    /// 나간 때(나감일 때만).
    out_at: Option<i64>,
    /// 이동중이면 그 이동 번호.
    move_id: Option<String>,
    /// 나가기 전 상태·위치(나감 취소에 써요).
    prev_state: Option<String>,
    prev_place_id: Option<i64>,
    /// 이 폰을 마지막으로 바꾼 일.
    last_action_id: Option<String>,
}

const FOUND_COLUMNS: &str = "SELECT unit_id, batch_id, state, place_id, to_place_id, out_kind,
        confirmed_at IS NOT NULL, defect, CASE WHEN state = 'out' THEN COALESCE(out_at, state_at) END,
        move_id, prev_state, prev_place_id, last_action_id
    FROM units";

fn found_row(r: &rusqlite::Row) -> rusqlite::Result<Found> {
    Ok(Found {
        unit_id: r.get(0)?,
        batch_id: r.get(1)?,
        now: UnitNow {
            state: r.get(2)?,
            place_id: r.get(3)?,
            to_place_id: r.get(4)?,
            out_kind: r.get(5)?,
            confirmed: r.get(6)?,
            defect: r.get(7)?,
        },
        out_at: r.get(8)?,
        move_id: r.get(9)?,
        prev_state: r.get(10)?,
        prev_place_id: r.get(11)?,
        last_action_id: r.get(12)?,
    })
}

fn find(
    conn: &Connection,
    brand: &str,
    number: &str,
    test: bool,
) -> rusqlite::Result<Option<Found>> {
    for which in [
        " AND state IN ('pending','stock','transit','customer_out')",
        " AND state = 'out'",
    ] {
        let sql = format!(
            "{FOUND_COLUMNS} WHERE brand = ?1 AND number = ?2 AND test = ?3 AND deleted = 0{which}
             ORDER BY unit_id DESC LIMIT 1"
        );
        let found = conn
            .query_row(&sql, params![brand, number, test], found_row)
            .optional()?;
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

/// 그 사람에게 보이는 폰(약속 1-6): 같은 시험 표시의 살아 있는 폰 가운데 `unit_id`가 가장 큰 것, 없으면 마지막
/// 나간 폰. 반려만 있거나 없으면 `None`이에요.
pub fn visible_unit(
    conn: &Connection,
    brand: &str,
    number: &str,
    test: bool,
) -> rusqlite::Result<Option<(i64, UnitNow)>> {
    Ok(find(conn, brand, number, test)?.map(|f| (f.unit_id, f.now)))
}

/// 처음 준 200 답. 없는 일이면 `None`이에요.
pub fn existing(conn: &Connection, action_id: &str) -> rusqlite::Result<Option<Value>> {
    let first: Option<String> = conn
        .query_row(
            "SELECT first_result FROM actions WHERE action_id = ?1",
            [action_id],
            |r| r.get(0),
        )
        .optional()?;
    first
        .map(|text| {
            serde_json::from_str(&text).map_err(|_| {
                rusqlite::Error::InvalidColumnType(0, "first_result".to_string(), Type::Text)
            })
        })
        .transpose()
}

/// 모든 위치의 이름(안 쓰는 위치도).
fn place_names(conn: &Connection) -> rusqlite::Result<HashMap<i64, String>> {
    let mut stmt = conn.prepare("SELECT place_id, name FROM places")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

fn viewer_of(doer: &Doer, place: Option<i64>) -> Viewer {
    Viewer {
        who: match doer.role {
            Role::Staff => Who::Staff,
            _ => Who::Office,
        },
        here: place,
    }
}

/// 막힌 폰에 보여 줄 까닭.
fn blocked_message(
    v: &Viewer,
    kind: Kind,
    f: Option<&Found>,
    names: &dyn Fn(i64) -> String,
    now_ms: i64,
) -> String {
    if let Some(m) = rules::message(v, f.map(|f| &f.now), names) {
        return m;
    }
    let Some(f) = f else {
        return "입고 화면에서 찍어 주세요".to_string();
    };
    // 철회 재입고는 같은 번호가 살아 있으면 안 돼요(설계 3-1). 막는 글은 아래에서 지금 있는 곳을 그대로 말해요
    // (같은 매장에 살아 있어도 '다른 곳'이라 하지 않게, 전체 점검 2A-3).
    let u = &f.now;
    let place = names(u.place_id);
    let when = |at: Option<i64>| match at {
        Some(at) if now_ms.saturating_sub(at) <= JUST_NOW_MS => "방금 ".to_string(),
        Some(at) => format!("{} ", kst_md(at)),
        None => String::new(),
    };
    match u.state.as_str() {
        "out" if u.out_kind.as_deref() == Some("lost") => {
            format!("{}{place}에서 분실 처리됐어요", when(f.out_at))
        }
        "out" => format!("{}{place}에서 판매(개통)됐어요", when(f.out_at)),
        "stock" if kind == Kind::DefectOn && u.defect => "이미 불량이에요".to_string(),
        "stock" if kind == Kind::DefectOff && !u.defect => "이미 정상이에요".to_string(),
        "stock" => format!("{place} 재고예요"),
        "pending" => format!("{place} 확인대기예요"),
        "transit" => {
            let to = names(u.to_place_id.unwrap_or(u.place_id));
            format!("{to}{} 이동 중이에요({place}에서)", ro(&to))
        }
        "customer_out" => format!("{place} 고객분출이에요"),
        _ => "지금 상태에서는 할 수 없어요".to_string(),
    }
}

/// 막힌 폰의 줄.
fn blocked_row(
    v: &Viewer,
    kind: Kind,
    brand: &str,
    number: &str,
    f: Option<&Found>,
    names: &dyn Fn(i64) -> String,
    now_ms: i64,
) -> Value {
    let u = f.map(|f| &f.now);
    let can: Vec<&str> = rules::can(v, u).into_iter().map(Kind::as_str).collect();
    json!({
        "brand": brand,
        "number": number,
        "state": u.map_or("unknown", |u| u.state.as_str()),
        "group": rules::group(v, u),
        "message": blocked_message(v, kind, f, names, now_ms),
        "can": can,
    })
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 이동 폰 한 대의 결과를 적어요(아직 오는 중인 줄만).
fn close_move_unit(
    tx: &Transaction,
    unit_id: i64,
    result: &str,
    t: i64,
    action_id: &str,
) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE move_units SET result = ?2, result_at = ?3, result_action_id = ?4
         WHERE unit_id = ?1 AND result IS NULL AND deleted = 0",
        params![unit_id, result, t, action_id],
    )?;
    Ok(())
}

/// 이동 기록의 `data`: 보낸 곳·받을 곳·이동 번호 가운데 있는 것.
fn move_data(from: Option<i64>, to: Option<i64>, move_id: Option<&str>) -> Map<String, Value> {
    let mut m = Map::new();
    if let Some(from) = from {
        m.insert("from".to_string(), json!(from));
    }
    if let Some(to) = to {
        m.insert("to".to_string(), json!(to));
    }
    if let Some(id) = move_id {
        m.insert("move_id".to_string(), json!(id));
    }
    m
}

/// 남길 기록 한 줄.
struct Ev {
    kind: &'static str,
    place_id: i64,
    reason: Option<String>,
    data: Map<String, Value>,
}

/// 한 폰의 상태를 바꾸고 기록을 남겨요(오는 중인 폰의 판매는 받기·판매 두 줄). 돌려주는 값은 바뀐 뒤 상태예요.
/// 기록의 위치(약속 1-9): 보내기·보내기 취소는 보낸 곳, 받기·수령 변경·이관은 새 위치, 그 밖은 그 폰의 위치.
fn change_unit(
    tx: &Transaction,
    a: &ActionIn,
    actor: &Actor,
    t: i64,
    place: Option<i64>,
    f: &Found,
) -> rusqlite::Result<String> {
    let id = a.action_id.as_str();
    let u = &f.now;
    let here = place.unwrap_or(u.place_id);
    let mid = f.move_id.as_deref();
    let ev = |kind, place_id, reason: Option<String>, data| Ev {
        kind,
        place_id,
        reason,
        data,
    };
    let (evs, after): (Vec<Ev>, &str) = match a.kind {
        Kind::Sell if u.state == "transit" => {
            // 오는 중인 폰의 판매: 같은 트랜잭션에서 받기 + 판매(약속 1-9).
            let to = u.to_place_id.unwrap_or(u.place_id);
            tx.execute(
                "UPDATE units SET prev_state = 'stock', prev_place_id = ?2, place_id = ?2,
                     to_place_id = NULL, move_id = NULL, state = 'out', out_kind = 'sale', out_at = ?3,
                     state_at = ?3, last_action_id = ?4
                 WHERE unit_id = ?1",
                params![f.unit_id, to, t, id],
            )?;
            close_move_unit(tx, f.unit_id, "sold", t, id)?;
            (
                vec![
                    ev(
                        events::UNIT_RECEIVED,
                        to,
                        None,
                        move_data(Some(u.place_id), None, mid),
                    ),
                    ev(events::UNIT_SOLD, to, a.reason.clone(), Map::new()),
                ],
                "out",
            )
        }
        Kind::Sell => {
            tx.execute(
                "UPDATE units SET prev_state = state, prev_place_id = place_id, state = 'out',
                     out_kind = 'sale', out_at = ?2, state_at = ?2, last_action_id = ?3
                 WHERE unit_id = ?1",
                params![f.unit_id, t, id],
            )?;
            let at = place.unwrap_or(u.place_id);
            (
                vec![ev(events::UNIT_SOLD, at, a.reason.clone(), Map::new())],
                "out",
            )
        }
        Kind::CustomerOut => {
            tx.execute(
                "UPDATE units SET state = 'customer_out', state_at = ?2, last_action_id = ?3
                 WHERE unit_id = ?1",
                params![f.unit_id, t, id],
            )?;
            let at = place.unwrap_or(u.place_id);
            (
                vec![ev(
                    events::UNIT_CUSTOMER_OUT,
                    at,
                    a.reason.clone(),
                    Map::new(),
                )],
                "customer_out",
            )
        }
        Kind::CustomerBack => {
            tx.execute(
                "UPDATE units SET state = 'stock', state_at = ?2, last_action_id = ?3
                 WHERE unit_id = ?1",
                params![f.unit_id, t, id],
            )?;
            let at = place.unwrap_or(u.place_id);
            (
                vec![ev(
                    events::UNIT_CUSTOMER_BACK,
                    at,
                    a.reason.clone(),
                    Map::new(),
                )],
                "stock",
            )
        }
        Kind::DefectOn | Kind::DefectOff => {
            let on = a.kind == Kind::DefectOn;
            tx.execute(
                "UPDATE units SET defect = ?2, last_action_id = ?3 WHERE unit_id = ?1",
                params![f.unit_id, on, id],
            )?;
            let text = if on { "불량" } else { "정상" };
            let at = place.unwrap_or(u.place_id);
            (
                vec![ev(
                    events::UNIT_DEFECT,
                    at,
                    Some(text.to_string()),
                    Map::new(),
                )],
                u.state.as_str(),
            )
        }
        Kind::Send => {
            let to = a.to_place_id.unwrap_or(u.place_id);
            tx.execute(
                "UPDATE units SET state = 'transit', to_place_id = ?2, move_id = ?3, state_at = ?4,
                     last_action_id = ?3
                 WHERE unit_id = ?1",
                params![f.unit_id, to, id, t],
            )?;
            tx.execute(
                "INSERT INTO move_units(move_id, unit_id) VALUES (?1, ?2)",
                params![id, f.unit_id],
            )?;
            (
                vec![ev(
                    events::UNIT_SENT,
                    u.place_id,
                    a.reason.clone(),
                    move_data(None, Some(to), Some(id)),
                )],
                "transit",
            )
        }
        Kind::Receive => {
            let to = u.to_place_id.unwrap_or(u.place_id);
            tx.execute(
                "UPDATE units SET state = 'stock', place_id = ?2, to_place_id = NULL, move_id = NULL,
                     state_at = ?3, last_action_id = ?4
                 WHERE unit_id = ?1",
                params![f.unit_id, to, t, id],
            )?;
            close_move_unit(tx, f.unit_id, "received", t, id)?;
            (
                vec![ev(
                    events::UNIT_RECEIVED,
                    to,
                    a.reason.clone(),
                    move_data(Some(u.place_id), None, mid),
                )],
                "stock",
            )
        }
        Kind::ReceiveOther => {
            tx.execute(
                "UPDATE units SET state = 'stock', place_id = ?2, to_place_id = NULL, move_id = NULL,
                     state_at = ?3, last_action_id = ?4
                 WHERE unit_id = ?1",
                params![f.unit_id, here, t, id],
            )?;
            close_move_unit(tx, f.unit_id, "received_other", t, id)?;
            (
                vec![ev(
                    events::UNIT_RECEIVED_OTHER,
                    here,
                    a.reason.clone(),
                    move_data(Some(u.place_id), u.to_place_id, mid),
                )],
                "stock",
            )
        }
        Kind::TakeOver => {
            tx.execute(
                "UPDATE units SET place_id = ?2, state_at = ?3, last_action_id = ?4 WHERE unit_id = ?1",
                params![f.unit_id, here, t, id],
            )?;
            (
                vec![ev(
                    events::UNIT_TAKEN_OVER,
                    here,
                    a.reason.clone(),
                    move_data(Some(u.place_id), None, None),
                )],
                u.state.as_str(),
            )
        }
        Kind::CancelSend => {
            tx.execute(
                "UPDATE units SET state = 'stock', to_place_id = NULL, move_id = NULL, state_at = ?2,
                     last_action_id = ?3
                 WHERE unit_id = ?1",
                params![f.unit_id, t, id],
            )?;
            close_move_unit(tx, f.unit_id, "cancelled", t, id)?;
            (
                vec![ev(
                    events::SEND_CANCELLED,
                    u.place_id,
                    a.reason.clone(),
                    move_data(None, u.to_place_id, mid),
                )],
                "stock",
            )
        }
        Kind::Revive => {
            // 확인 전에 나간 폰은 확인대기로 돌아가요(설계 3-1). 마지막 나감 기록(종류·때)은 그대로 둬요.
            let back = if u.confirmed { "stock" } else { "pending" };
            tx.execute(
                "UPDATE units SET state = ?2, place_id = ?3, state_at = ?4, last_action_id = ?5
                 WHERE unit_id = ?1",
                params![f.unit_id, back, here, t, id],
            )?;
            (
                vec![ev(
                    events::UNIT_REVIVED,
                    here,
                    a.reason.clone(),
                    move_data(Some(u.place_id), None, None),
                )],
                back,
            )
        }
        Kind::Return | Kind::Lost => {
            let (out_kind, kind, result) = if a.kind == Kind::Return {
                ("return", events::UNIT_RETURNED, "returned")
            } else {
                ("lost", events::UNIT_LOST, "lost")
            };
            let transit = u.state == "transit";
            tx.execute(
                "UPDATE units SET prev_state = state, prev_place_id = place_id, state = 'out', out_kind = ?2,
                     out_at = ?3, state_at = ?3, to_place_id = NULL, move_id = NULL, last_action_id = ?4
                 WHERE unit_id = ?1",
                params![f.unit_id, out_kind, t, id],
            )?;
            if transit {
                close_move_unit(tx, f.unit_id, result, t, id)?;
            }
            let mut data = move_data(None, u.to_place_id.filter(|_| transit), mid);
            if let Some(s) = a.supplier_id {
                data.insert("supplier_id".to_string(), json!(s));
            }
            (vec![ev(kind, u.place_id, a.reason.clone(), data)], "out")
        }
        Kind::CancelOut => {
            // 설계 7장: 확인 전 → 확인대기, 고객분출에서 나갔으면 고객분출, 그 밖 → 재고. 위치는 나가기 전 위치.
            let back = if !u.confirmed {
                "pending"
            } else if f.prev_state.as_deref() == Some("customer_out") {
                "customer_out"
            } else {
                "stock"
            };
            let to = f.prev_place_id.unwrap_or(u.place_id);
            if let Some(out_action) = &f.last_action_id {
                tx.execute(
                    "UPDATE move_units SET result = 'cancelled', result_at = ?3, result_action_id = ?4
                     WHERE unit_id = ?1 AND result IN ('returned','lost') AND result_action_id = ?2",
                    params![f.unit_id, out_action, t, id],
                )?;
            }
            tx.execute(
                "UPDATE units SET state = ?2, place_id = ?3, prev_state = NULL, prev_place_id = NULL,
                     out_kind = NULL, out_at = NULL, state_at = ?4, last_action_id = ?5
                 WHERE unit_id = ?1",
                params![f.unit_id, back, to, t, id],
            )?;
            let mut data = Map::new();
            data.insert("prev_state".to_string(), json!(f.prev_state));
            if let Some(k) = &u.out_kind {
                data.insert("out_kind".to_string(), json!(k));
            }
            (
                vec![ev(events::OUT_CANCELLED, to, a.reason.clone(), data)],
                back,
            )
        }
        Kind::FixPlace => {
            tx.execute(
                "UPDATE units SET place_id = ?2, state_at = ?3, last_action_id = ?4 WHERE unit_id = ?1",
                params![f.unit_id, here, t, id],
            )?;
            (
                vec![ev(
                    events::UNIT_PLACE_FIXED,
                    here,
                    a.reason.clone(),
                    move_data(Some(u.place_id), None, None),
                )],
                u.state.as_str(),
            )
        }
    };
    for e in evs {
        // 사유 칸을 다른 글이 쓰면 보낸 사유는 비고와 함께 data에 남겨요(PC만 봐요).
        let mut data = e.data;
        if let Some(note) = &a.note {
            data.insert("note".to_string(), json!(note));
        }
        if e.reason != a.reason && e.kind != events::UNIT_RECEIVED {
            if let Some(r) = &a.reason {
                data.insert("reason".to_string(), json!(r));
            }
        }
        let data = (!data.is_empty()).then_some(Value::Object(data));
        events::append_action(
            tx,
            &NewEvent {
                at: t,
                kind: e.kind,
                batch_id: Some(&f.batch_id),
                unit_id: Some(f.unit_id),
                actor,
                place_id: Some(e.place_id),
                reason: e.reason.as_deref(),
                data: data.as_ref(),
                obs_key: None,
            },
            id,
        )?;
    }
    Ok(after.to_string())
}

fn place_json(place: Option<i64>, names: &HashMap<i64, String>) -> Value {
    match place {
        Some(id) => json!({ "place_id": id, "name": names.get(&id).cloned().unwrap_or_default() }),
        None => Value::Null,
    }
}

/// 일 하나를 적용해요(Interfaces: 계획 2A Task 5). 같은 트랜잭션에서 `action_id`를 다시 보고, 쓰지 않는 위치면
/// 400 `place_id`예요(영수증으로 다시 온 일, 곧 `flags`에 `replayed`가 있으면 위치를 덜 봐요). `place`는 일하는
/// 곳(개통실이 위치 없이 보내면 `None`: 폰마다 그 폰의 위치). 들어가면 그 일의 늦은·되살린 확인할 것을 저절로
/// 확인해요.
#[allow(clippy::too_many_arguments)]
pub fn run(
    tx: &Transaction,
    settings: &SettingsCache,
    a: &ActionIn,
    doer: &Doer,
    at: Timing,
    place: Option<i64>,
    flags: Vec<String>,
    source: Source,
    raw_body: &Value,
    app_version: Option<String>,
) -> Result<Outcome, ApiError> {
    if let Some(v) = existing(tx, &a.action_id)? {
        return Ok(Outcome::Existing(v));
    }
    let replayed = flags.iter().any(|f| f == "replayed");
    if let (Some(p), false) = (place, replayed) {
        if usable_place(tx, p)?.is_none() {
            return Err(ApiError::of(Code::BadRequest).field("place_id"));
        }
    }
    // 보내기는 받을 곳이 꼭 있고 쓰는 위치예요(400 `to_place_id`).
    if a.kind == Kind::Send {
        let to = a.to_place_id.ok_or_else(|| bad("to_place_id"))?;
        if !replayed && usable_place(tx, to)?.is_none() {
            return Err(bad("to_place_id"));
        }
    }
    let names = place_names(tx)?;
    let name_of = |id: i64| names.get(&id).cloned().unwrap_or_default();
    let viewer = viewer_of(doer, place);
    let mut found = Vec::with_capacity(a.units.len());
    let mut blocked = Vec::new();
    for (brand, number) in &a.units {
        let f = find(tx, brand, number, doer.test)?;
        let u = f.as_ref().map(|f| &f.now);
        if !rules::can(&viewer, u).contains(&a.kind) {
            blocked.push(blocked_row(
                &viewer,
                a.kind,
                brand,
                number,
                f.as_ref(),
                &name_of,
                at.received_at,
            ));
            continue;
        }
        if let Some(f) = f {
            found.push((brand, number, f));
        }
    }
    if !blocked.is_empty() {
        return Ok(Outcome::Blocked(Blocked { units: blocked }));
    }
    // 보내기: 모든 폰이 한 위치에 있고(400 `units`) 받을 곳은 보낸 곳과 달라요(400 `to_place_id`). 이동 줄을
    // 폰보다 먼저 넣어요.
    let mut sent = None;
    if a.kind == Kind::Send {
        let mut froms: BTreeMap<i64, usize> = BTreeMap::new();
        for (_, _, f) in &found {
            *froms.entry(f.now.place_id).or_default() += 1;
        }
        let (Some((&from, _)), 1) = (froms.iter().next(), froms.len()) else {
            // 개통실에는 위치가 섞인 채 한 줄로 보여서, 어디에 몇 대인지 많은 곳부터 말해요(최종 점검 SRVSTOCK-2).
            let mut list: Vec<_> = froms.iter().map(|(&id, &n)| (n, name_of(id))).collect();
            list.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
            let list: Vec<String> = list.iter().map(|(n, p)| format!("{p} {n}대")).collect();
            return Err(bad("units").msg(format!(
                "보내는 폰의 위치가 서로 달라요: {}. 위치가 같은 폰끼리 나눠 보내 주세요",
                list.join(" · ")
            )));
        };
        let to = a.to_place_id.unwrap_or(from);
        if to == from {
            return Err(bad("to_place_id").msg("받을 곳이 지금 위치와 같아요"));
        }
        tx.execute(
            "INSERT INTO moves(move_id, from_place_id, to_place_id, unit_count, sent_at, sent_by, note, test)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                a.action_id,
                from,
                to,
                found.len() as i64,
                at.t,
                doer.display,
                a.note,
                doer.test
            ],
        )?;
        sent = Some((from, to));
    }

    let mut units = Vec::with_capacity(found.len());
    let mut batches = BTreeSet::new();
    for (brand, number, f) in &found {
        let after = change_unit(tx, a, &doer.actor(), at.t, place, f)?;
        batches.insert(f.batch_id.clone());
        units.push(json!({ "brand": brand, "number": number, "state": after }));
    }
    for batch_id in &batches {
        recompute_batch_state(tx, batch_id)?;
    }
    // 이관·수령 변경은 개통실 확인할 것 한 줄(약속 1-8).
    let check_kind = match a.kind {
        Kind::TakeOver => Some("take_over"),
        Kind::ReceiveOther => Some("receive_other"),
        Kind::Revive => Some("revive"),
        _ => None,
    };
    if let Some(kind) = check_kind {
        checks::add(
            tx,
            kind,
            &a.action_id,
            place,
            Some(&doer.display),
            a.reason.as_deref(),
            doer.test,
            at.received_at,
        )?;
    }

    let mut flags = flags;
    flags.sort();
    flags.dedup();
    let has = |f: &str| flags.iter().any(|x| x == f);
    let mut reply = json!({
        "action_id": a.action_id,
        "kind": a.kind.as_str(),
        "count": units.len(),
        "place": place_json(place, &names),
        "to_place": place_json(a.to_place_id, &names),
        "done_by": doer.display,
        "done_label": doer.label,
        "done_at": at.t,
        "flags": flags,
        "units": units,
    });
    // 보내기만 이동 번호와 폰클 이름(폰클에 할 일의 이름이라 본점으로 보내면 `회수`)이 와요.
    if let Some((from, to)) = sent {
        reply["move_id"] = json!(a.action_id);
        reply["phoneclick"] = json!(moves::phoneclick(tx, from, to, false)?);
    }
    let content_hash = (source == Source::App).then(|| receipt::content_hash(raw_body));
    if let Some(hash) = &content_hash {
        let r = ActionReceipt {
            action_id: a.action_id.clone(),
            kind: a.kind.as_str().to_string(),
            name: doer.name.clone(),
            gen: doer.gen.clone(),
            role: doer.role.as_str().to_string(),
            display: doer.display.clone(),
            done_at: at.t,
            place_id: place,
            to_place_id: a.to_place_id,
            flags: flags.iter().filter(|f| *f != "replayed").cloned().collect(),
            content_hash: hash.clone(),
        };
        let sig = receipt::sign(&settings.receipt_key(), &r);
        reply["receipt"] = receipt::to_json(&r, &sig);
    }
    tx.execute(
        "INSERT INTO actions(action_id, kind, source, actor_name, actor_gen, actor_role, actor_display,
             actor_device_id, done_at, phone_done_at, clock_offset_ms, received_at, place_id, to_place_id,
             reason, note, place_reason, unit_count, flag_place_guess, flag_place_changed,
             flag_no_attendance, flag_phone_clock, flag_late, flag_replayed, test, app_version,
             content_hash, first_result)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
             ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28)",
        params![
            a.action_id,
            a.kind.as_str(),
            source.as_str(),
            doer.name,
            doer.gen,
            doer.role.as_str(),
            doer.display,
            doer.device_id,
            at.t,
            (source == Source::App).then_some(a.done_at),
            (source == Source::App).then_some(a.clock_offset_ms),
            at.received_at,
            place,
            a.to_place_id,
            a.reason,
            a.note,
            a.place_reason,
            units.len() as i64,
            has("place_guess"),
            has("place_changed"),
            has("no_attendance"),
            has("phone_clock"),
            has("late"),
            has("replayed"),
            doer.test,
            app_version,
            content_hash,
            reply.to_string(),
        ],
    )?;
    checks::resolve_by_action(tx, &a.action_id, at.received_at)?;
    Ok(Outcome::Done(reply))
}

/// PC 한 대 버튼의 요청(약속 3-1).
pub struct PcAsk {
    pub kind: Kind,
    pub unit_id: i64,
    pub reason: String,
    /// 반품의 거래처(없으면 그 폰의 입고 거래처).
    pub supplier_id: Option<i64>,
    /// 위치 고치기의 고른 위치.
    pub place_id: Option<i64>,
}

/// PC 한 대 버튼 하나를 한 트랜잭션 안에서 적용하고 일 번호를 돌려줘요(약속 3-1). 없는 폰은 404, 지금 상태로
/// 안 되면 409 `bad_state`, 나감 취소인데 그 번호가 살아 있으면 409 `number_alive`예요. 일 줄은 출처 `pc`,
/// 영수증 없이 남겨요.
pub fn run_pc(tx: &Transaction, actor: &Actor, ask: &PcAsk, now: i64) -> Result<String, ApiError> {
    let sql = format!("{FOUND_COLUMNS} WHERE unit_id = ?1 AND deleted = 0");
    let f = tx
        .query_row(&sql, [ask.unit_id], found_row)
        .optional()?
        .ok_or_else(|| ApiError::of(Code::NotFound))?;
    let (brand, number, test, batch_supplier): (String, String, bool, Option<i64>) = tx.query_row(
        "SELECT u.brand, u.number, u.test, b.supplier_id FROM units u
         JOIN batches b ON b.batch_id = u.batch_id WHERE u.unit_id = ?1",
        [ask.unit_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let state = f.now.state.as_str();
    let allowed = match ask.kind {
        Kind::Return | Kind::Lost => matches!(state, "stock" | "customer_out" | "transit"),
        Kind::CancelSend => state == "transit",
        Kind::CancelOut => state == "out",
        Kind::FixPlace => matches!(state, "stock" | "pending"),
        _ => false,
    };
    if !allowed {
        return Err(ApiError::of(Code::BadState));
    }
    let mut place = None;
    if ask.kind == Kind::FixPlace {
        let target = ask.place_id.ok_or_else(|| bad("place_id"))?;
        if usable_place(tx, target)?.is_none() {
            return Err(bad("place_id"));
        }
        if target == f.now.place_id {
            return Err(ApiError::of(Code::BadState).msg("이미 그 위치예요"));
        }
        place = Some(target);
    }
    let mut supplier_id = None;
    if ask.kind == Kind::Return {
        supplier_id = match ask.supplier_id {
            Some(id) => {
                let known: Option<i64> = tx
                    .query_row(
                        "SELECT supplier_id FROM suppliers WHERE supplier_id = ?1 AND deleted = 0",
                        [id],
                        |r| r.get(0),
                    )
                    .optional()?;
                Some(known.ok_or_else(|| bad("supplier_id"))?)
            }
            None => batch_supplier,
        };
    }
    if ask.kind == Kind::CancelOut && !test {
        if let Some(live) = numbers::find_live(tx, &brand, &number)? {
            let line = json!({
                "brand": brand,
                "number": number,
                "verdict": "blocked",
                "message": judge::blocked_message(&live),
                "where": {
                    "state": live.state,
                    "place_name": live.place_name,
                    "in_date": live.in_date,
                },
            });
            return Err(ApiError::of(Code::NumberAlive).with("units", json!([line])));
        }
        // 나갔다가 다시 들어와 또 나간 번호는 가장 새 기록만 취소해요(옛 기록을 살리면 손님이 가진 폰이 재고가 돼요).
        if numbers::last_out_unit(tx, &brand, &number)? != Some(ask.unit_id) {
            return Err(ApiError::of(Code::BadState).msg(
                "이 번호는 뒤에 다시 들어와 나간 기록이 있어요. 가장 새 기록에서 해 주세요",
            ));
        }
    }
    let a = ActionIn {
        action_id: crate::ids::new_uuid_v4(),
        kind: ask.kind,
        units: vec![(brand, number)],
        to_place_id: None,
        reason: Some(ask.reason.clone()),
        note: None,
        place_id: place,
        place_reason: None,
        done_at: now,
        clock_offset_ms: 0,
        seen_place_id: None,
        supplier_id,
    };
    change_unit(tx, &a, actor, now, place, &f)?;
    recompute_batch_state(tx, &f.batch_id)?;
    let first = json!({
        "action_id": a.action_id,
        "kind": a.kind.as_str(),
        "unit_id": ask.unit_id,
        "done_at": now,
    });
    tx.execute(
        "INSERT INTO actions(action_id, kind, source, actor_name, actor_gen, actor_role, actor_display,
             actor_device_id, done_at, received_at, place_id, reason, unit_count, test, first_result)
         VALUES (?1, ?2, 'pc', ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, 1, ?11, ?12)",
        params![
            a.action_id,
            a.kind.as_str(),
            actor.name,
            actor.gen,
            actor.role.as_str(),
            actor.display,
            actor.device_id,
            now,
            place.unwrap_or(f.now.place_id),
            a.reason,
            test,
            first.to_string(),
        ],
    )?;
    Ok(a.action_id)
}
