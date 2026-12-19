//! 번호 찾기(`GET /api/v1/lookup?n=`)와 최근 입고(`GET /api/v1/batches/recent`)(약속 2-6, 설계 5-6·8).
//! 앱에 가는 줄은 이 파일의 앱 전용 구조체로만 만들어요(입고가·결제·사진·묶음 번호를 넣을 자리가 없어요).

use crate::auth::key::{self, Key};
use crate::error::{ApiError, Code};
use crate::events::{self, Role};
use crate::http::gate::Gate;
use crate::http::scope::{ApiResult, Out};
use crate::limits::RECENT_MS;
use crate::models;
use crate::numbers::normalize_query;
use crate::work;
use crate::St;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;

/// 찾는 글의 가장 긴 길이(빈칸·하이픈을 뺀 뒤, 글자 수).
const QUERY_MAX: usize = 40;

/// 번호 찾기 답의 한 줄. 시험 폰에만 `test`가 붙어요.
#[derive(Serialize)]
struct UnitLine {
    brand: String,
    number: String,
    state: String,
    place_name: String,
    defect: bool,
    carrier: String,
    model: Option<Value>,
    in_date: String,
    supplier_name: Option<String>,
    events: Vec<Value>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    test: bool,
    /// 이동중일 때 받을 곳(2단계 약속 2-1).
    to_place_name: Option<String>,
    /// 나감일 때 종류(`sale`·`return`·`lost`)와 날(한국 날짜).
    out_kind: Option<String>,
    out_date: Option<String>,
    /// 나감일 때만: 개통실이 확인했는지(확인 전이면 `false`).
    #[serde(skip_serializing_if = "Option::is_none")]
    confirmed: Option<bool>,
}

/// 최근 입고 답의 한 줄. 시험 묶음에만 `test`가 붙어요.
#[derive(Serialize)]
struct BatchLine {
    batch_id: String,
    registered_at: i64,
    registered_by: String,
    supplier_name: Option<String>,
    unit_count: i64,
    state: String,
    reason: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    test: bool,
}

fn bad_n() -> ApiError {
    ApiError::of(Code::BadRequest).field("n")
}

fn to_value<T: Serialize>(line: &T) -> Result<Value, ApiError> {
    serde_json::to_value(line).map_err(|_| ApiError::of(Code::Internal))
}

/// `GET /api/v1/lookup?n=`: 열쇠는 무엇이든 돼요(입구를 부르지 않아요).
pub async fn lookup(
    _: Gate,
    _: Key,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let raw = query.ok().and_then(|Query(mut q)| q.remove("n"));
    let n = normalize_query(&raw.ok_or_else(bad_n)?);
    if n.is_empty() || n.chars().count() > QUERY_MAX {
        return Err(bad_n());
    }
    let asked = n.clone();
    let units = st.db.read(move |c| lines_of(c, &asked)).await?;
    Ok(Out(json!({ "query": n, "units": units })))
}

/// 그 번호의 폰 줄들: 묶음의 `registered_at`이 늦은 것부터(같으면 `unit_id`가 큰 것부터).
fn lines_of(conn: &Connection, number: &str) -> Result<Vec<Value>, ApiError> {
    struct Row {
        unit_id: i64,
        line: UnitLine,
        model_id: Option<i64>,
    }
    let rows = {
        let mut stmt = conn.prepare(
            "SELECT u.unit_id, u.brand, u.number, u.state, p.name, u.defect, u.carrier,
                    u.model_id, b.in_date, COALESCE(s.name, b.supplier_name), u.test,
                    CASE WHEN u.state = 'transit' THEN tp.name END,
                    CASE WHEN u.state = 'out' THEN u.out_kind END,
                    CASE WHEN u.state = 'out' THEN COALESCE(u.out_at, u.state_at) END,
                    u.confirmed_at IS NOT NULL
             FROM units u
             JOIN batches b ON b.batch_id = u.batch_id
             JOIN places p ON p.place_id = u.place_id
             LEFT JOIN places tp ON tp.place_id = u.to_place_id
             LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
             WHERE u.number = ?1 AND u.deleted = 0
             ORDER BY b.registered_at DESC, u.unit_id DESC",
        )?;
        let rows = stmt.query_map([number], |r| {
            let state: String = r.get(3)?;
            let out_at: Option<i64> = r.get(13)?;
            let confirmed = if state == "out" {
                Some(r.get::<_, bool>(14)?)
            } else {
                None
            };
            Ok(Row {
                unit_id: r.get(0)?,
                model_id: r.get(7)?,
                line: UnitLine {
                    brand: r.get(1)?,
                    number: r.get(2)?,
                    state,
                    place_name: r.get(4)?,
                    defect: r.get(5)?,
                    carrier: r.get(6)?,
                    model: None,
                    in_date: r.get(8)?,
                    supplier_name: r.get(9)?,
                    events: Vec::new(),
                    test: r.get(10)?,
                    to_place_name: r.get(11)?,
                    out_kind: r.get(12)?,
                    out_date: out_at.map(crate::clock::kst_date),
                    confirmed,
                },
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<Row>>>()?
    };
    let mut out = Vec::with_capacity(rows.len());
    for mut row in rows {
        if let Some(id) = row.model_id {
            row.line.model = models::by_id(conn, id)?.map(|hit| hit.to_app_json());
        }
        row.line.events = events::app_events(conn, row.unit_id)?;
        out.push(to_value(&row.line)?);
    }
    Ok(out)
}

/// `GET /api/v1/batches/recent`: 사람이 있는 열쇠만(묶음 열쇠는 그 사람으로). 여기서는 세대 값으로 열쇠를
/// 끊지 않아요.
pub async fn recent(_: Gate, key: Key, State(st): State<St>) -> ApiResult {
    let person = key.person()?.clone();
    let role = key::role_of(&st.settings, &person.name);
    // 입구 부르기는 읽기 연결을 잡기 전에 해요.
    let work_now = if role == Role::Office {
        None
    } else {
        Some(work::current(&st, &person.name).await)
    };
    let since = st.clock.now_ms() - RECENT_MS;
    let name = person.name.clone();
    let home = person.home_store.clone();
    let (place, batches) = st
        .db
        .read(move |c| {
            let place = match &work_now {
                None => None,
                Some(w) => {
                    let view = work::view(c, w)?;
                    if view.working == Some(true) {
                        view.place_id.zip(view.place_name)
                    } else {
                        match home.as_deref() {
                            Some(store) => work::place_of_store(c, store)?,
                            None => None,
                        }
                    }
                }
            };
            let batches = batch_lines(c, place.as_ref().map(|(id, _)| *id), &name, since)?;
            Ok((place, batches))
        })
        .await?;
    let place = place.map(|(id, name)| json!({ "place_id": id, "name": name }));
    Ok(Out(json!({ "place": place, "batches": batches })))
}

/// 최근 묶음 줄들: 위치가 있으면 그 위치의 묶음(누가 등록했든), 없으면 `reg_name`이 내 이름인 묶음.
/// `since` 이후(경계 포함)에 등록한 것만, 늦은 것부터.
fn batch_lines(
    conn: &Connection,
    place_id: Option<i64>,
    name: &str,
    since: i64,
) -> Result<Vec<Value>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT b.batch_id, b.registered_at, b.reg_display, COALESCE(s.name, b.supplier_name),
                b.unit_count, b.state,
                CASE WHEN b.state = 'rejected' THEN b.rejected_reason END, b.test
         FROM batches b LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
         WHERE b.deleted = 0 AND b.registered_at >= ?1
           AND (CASE WHEN ?2 IS NOT NULL THEN b.place_id = ?2 ELSE b.reg_name = ?3 END)
         ORDER BY b.registered_at DESC, b.batch_id DESC",
    )?;
    let rows = stmt.query_map(params![since, place_id, name], |r| {
        Ok(BatchLine {
            batch_id: r.get(0)?,
            registered_at: r.get(1)?,
            registered_by: r.get(2)?,
            supplier_name: r.get(3)?,
            unit_count: r.get(4)?,
            state: r.get(5)?,
            reason: r.get(6)?,
            test: r.get(7)?,
        })
    })?;
    let lines = rows.collect::<rusqlite::Result<Vec<BatchLine>>>()?;
    lines.iter().map(to_value).collect()
}
