//! `POST /api/v1/look`(2단계 약속 2-2 · 설계 4-1·4-2): 찍은 번호마다 지금 상태와 이 사람이 할 수 있는 일.
//! 읽기만 해요. 출퇴근 입구에 묻지 않고 저장된 출근 값(`work::stored`)만 봐요. 쓰기 멈춤 중에도 돼요.

use super::apply::visible_unit;
use super::body;
use super::moves;
use super::rules::{self, UnitNow, Viewer, Who};
use crate::auth::key::{self, Key, Person};
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::http::gate::GateRead;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::intake::register::usable_place;
use crate::limits::DRAIN_MAX;
use crate::models;
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;

/// 한국 시간 하루.
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const KST_MS: i64 = 9 * 60 * 60 * 1000;

/// 앱에 가는 한 줄(약속 2-2). 앱 전용 구조체라 입고가·결제·기록 칸을 넣을 자리가 없어요.
#[derive(Serialize)]
struct LookLine {
    brand: String,
    number: String,
    state: String,
    group: &'static str,
    place: Option<Value>,
    to_place: Option<Value>,
    days: Option<i64>,
    out_kind: Option<String>,
    out_date: Option<String>,
    confirmed: Option<bool>,
    defect: bool,
    carrier: Option<String>,
    model: Option<Value>,
    phoneclick: Option<&'static str>,
    message: Option<String>,
    can: Vec<&'static str>,
}

/// 찾은 폰의 나머지 칸.
struct More {
    carrier: String,
    model_id: Option<i64>,
    state_at: Option<i64>,
    out_at: Option<i64>,
}

/// 한국 날짜의 날 번호(날 수 빼기에 써요).
pub(crate) fn kst_day(ms: i64) -> i64 {
    (ms + KST_MS).div_euclid(DAY_MS)
}

fn place_json(id: i64, names: &HashMap<i64, String>) -> Value {
    json!({ "place_id": id, "name": names.get(&id).cloned().unwrap_or_default() })
}

fn more_of(conn: &Connection, unit_id: i64) -> rusqlite::Result<More> {
    conn.query_row(
        "SELECT carrier, model_id, state_at, CASE WHEN state = 'out' THEN COALESCE(out_at, state_at) END
         FROM units WHERE unit_id = ?1",
        [unit_id],
        |r| {
            Ok(More {
                carrier: r.get(0)?,
                model_id: r.get(1)?,
                state_at: r.get(2)?,
                out_at: r.get(3)?,
            })
        },
    )
}

/// `rejected_only`의 물음. `+state`: SQLite가 상태 찾아보기를 고르면 번호마다 반려된 폰을 모두 읽어서, 번호로 찾게
/// 해요(최종 점검 LONGRUN-1).
pub const REJECTED_ONLY_SQL: &str =
    "SELECT 1 FROM units WHERE brand = ?1 AND number = ?2 AND test = ?3 AND deleted = 0
         AND +state = 'rejected' LIMIT 1";

/// 살아 있는 폰도 나간 폰도 없을 때, 반려된 폰만 있는지(약속 1-3의 `unknown`, 안내 글만 달라요).
fn rejected_only(
    conn: &Connection,
    brand: &str,
    number: &str,
    test: bool,
) -> rusqlite::Result<bool> {
    Ok(conn
        .query_row(REJECTED_ONLY_SQL, params![brand, number, test], |_| Ok(()))
        .optional()?
        .is_some())
}

/// 직원의 '여기': 보낸 `place_id`(쓰는 위치여야 해요) 또는 저장된 출근 값의 근무 위치. 개통실도 `place_id`를
/// 보내면 그 위치에서 봐요(안 보내면 폰마다 그 폰의 위치).
fn here_of(
    conn: &Connection,
    person: &Person,
    role: Role,
    place_id: Option<i64>,
    now: i64,
) -> Result<Option<i64>, ApiError> {
    if let Some(p) = place_id {
        if usable_place(conn, p)?.is_none() {
            return Err(ApiError::of(Code::BadRequest).field("place_id"));
        }
        return Ok(Some(p));
    }
    if role != Role::Staff {
        return Ok(None);
    }
    Ok(stored_place(conn, &person.name, now)?)
}

/// 저장된 출근 값(`work::stored`)의 근무 위치. 출근 안 했거나 짝 없는 매장이면 `None`이에요(입구에 묻지 않아요).
pub(crate) fn stored_place(
    conn: &Connection,
    name: &str,
    now: i64,
) -> rusqlite::Result<Option<i64>> {
    let Some(seen) = work::stored(conn, name, now)? else {
        return Ok(None);
    };
    if !seen.working {
        return Ok(None);
    }
    let Some(store) = seen.work_store.as_deref() else {
        return Ok(None);
    };
    Ok(work::place_of_store(conn, store)?.map(|(id, _)| id))
}

/// 번호 하나의 줄(약속 2-2). `with_can`이 거짓이면(사람 없는 열쇠) `can`이 비어요. 재고조사의 남는 것 줄
/// (약속 2-7)도 이것을 써요.
#[allow(clippy::too_many_arguments)]
pub(crate) fn line_of(
    conn: &Connection,
    v: &Viewer,
    with_can: bool,
    test: bool,
    brand: &str,
    number: &str,
    names: &HashMap<i64, String>,
    now: i64,
) -> Result<Value, ApiError> {
    let name_of = |id: i64| names.get(&id).cloned().unwrap_or_default();
    let today = kst_day(now);
    let found = visible_unit(conn, brand, number, test)?;
    let line = match found {
        Some((unit_id, u)) => {
            let m = more_of(conn, unit_id)?;
            let transit = u.state == "transit";
            let days = (transit || u.state == "customer_out")
                .then(|| today - kst_day(m.state_at.unwrap_or(now)));
            let phoneclick = match (transit, u.to_place_id) {
                (true, Some(to)) => Some(moves::phoneclick(conn, u.place_id, to, true)?),
                _ => None,
            };
            let model = match m.model_id {
                Some(id) => models::by_id(conn, id)?.map(|hit| hit.to_app_json()),
                None => None,
            };
            let can = if with_can {
                rules::can(v, Some(&u)).iter().map(|k| k.as_str()).collect()
            } else {
                Vec::new()
            };
            LookLine {
                brand: brand.to_string(),
                number: number.to_string(),
                group: rules::group(v, Some(&u)),
                place: Some(place_json(u.place_id, names)),
                to_place: u
                    .to_place_id
                    .filter(|_| transit)
                    .map(|id| place_json(id, names)),
                days,
                out_kind: u.out_kind.clone().filter(|_| u.state == "out"),
                out_date: m.out_at.map(crate::clock::kst_date),
                confirmed: Some(u.confirmed),
                defect: u.defect,
                carrier: Some(m.carrier),
                model,
                phoneclick,
                message: rules::message(v, Some(&u), &name_of),
                can,
                state: u.state,
            }
        }
        None => {
            // 반려만 된 번호는 안내 글만 달라요(규칙은 모르는 번호와 같아요).
            let rejected = rejected_only(conn, brand, number, test)?.then(|| UnitNow {
                state: "rejected".to_string(),
                place_id: 0,
                to_place_id: None,
                out_kind: None,
                confirmed: false,
                defect: false,
            });
            LookLine {
                brand: brand.to_string(),
                number: number.to_string(),
                state: "unknown".to_string(),
                group: "unknown",
                place: None,
                to_place: None,
                days: None,
                out_kind: None,
                out_date: None,
                confirmed: None,
                defect: false,
                carrier: None,
                model: None,
                phoneclick: None,
                message: rules::message(v, rejected.as_ref(), &name_of),
                can: Vec::new(),
            }
        }
    };
    serde_json::to_value(&line).map_err(|_| ApiError::of(Code::Internal))
}

fn lines(
    conn: &Connection,
    person: Option<&Person>,
    role: Role,
    place_id: Option<i64>,
    units: &[(String, String)],
    now: i64,
) -> Result<Value, ApiError> {
    let here = match person {
        Some(p) => here_of(conn, p, role, place_id, now)?,
        None => None,
    };
    let who = if role == Role::Staff || person.is_none() {
        Who::Staff
    } else {
        Who::Office
    };
    let v = Viewer { who, here };
    let test = person.is_some_and(|p| p.test);
    let names: HashMap<i64, String> = {
        let mut stmt = conn.prepare("SELECT place_id, name FROM places")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = Vec::with_capacity(units.len());
    for (brand, number) in units {
        out.push(line_of(
            conn,
            &v,
            person.is_some(),
            test,
            brand,
            number,
            &names,
            now,
        )?);
    }
    let place = match (person, role, here) {
        (Some(_), _, Some(id)) if role == Role::Staff || place_id.is_some() => {
            Some(place_json(id, &names))
        }
        _ => None,
    };
    Ok(json!({ "place": place, "units": out }))
}

/// `POST /api/v1/look`: 어떤 열쇠든 돼요. 사람 없는 열쇠는 진짜 폰을 보고 `can`이 모두 비어요.
pub async fn look(
    gate: Result<GateRead, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let key = match (gate, key) {
        (Ok(_), Ok(key)) => key,
        (Err(e), _) | (_, Err(e)) => {
            drain(body, DRAIN_MAX).await;
            return Err(e);
        }
    };
    let raw = ApiJson::read(body).await?;
    let units = body::parse_units(raw.get("units"))?;
    let place_id = body::int_or_null(raw.get("place_id"), "place_id")?;
    let person = key.person().ok().cloned();
    let role = person
        .as_ref()
        .map_or(Role::Staff, |p| key::role_of(&st.settings, &p.name));
    let now = st.clock.now_ms();
    let v = st
        .db
        .read(move |c| lines(c, person.as_ref(), role, place_id, &units, now))
        .await?;
    Ok(Out(v))
}
