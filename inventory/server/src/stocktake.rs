//! 재고조사(2단계 약속 0-2·0-4·1-6·2-7·3-1 · 설계 8장): 찍은 번호를 그 위치의 기록과 비교해 결과를 남겨요.
//! 재고는 바꾸지 않고 기록 `stocktake_done`(폰 없음)만 남겨요. 같은 조사 번호가 다시 오면 처음 결과를 그대로 줘요.
//!
//! - 기록(`expected`) = 그 위치의 재고(정상·불량). 거래처로 좁히면 그 거래처로 들어온 것만.
//! - 확인대기는 따로 세요(찍혔으면 있음). 고객분출·그 위치로 오는 이동중도 따로 보여요.
//! - 남는 것(`extra`) = 찍혔는데 위 넷(거래처와 상관없이) 어디에도 없는 것. 줄은 `look`의 줄과 같아요.
//! - `changed` = 찍기를 시작한 뒤(`started_at`) 상태·위치가 바뀐 폰.

use crate::action::apply::visible_unit;
use crate::action::body;
use crate::action::look::{kst_day, line_of};
use crate::action::rules::{self, UnitNow, Viewer, Who};
use crate::action::Doer;
use crate::auth::key::{self, Key, Person, Scope};
use crate::clock;
use crate::error::{ApiError, Code};
use crate::events::{self, NewEvent, Role, STOCKTAKE_DONE, STOCKTAKE_FOUND};
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::intake::body::uuid;
use crate::intake::register::usable_place;
use crate::limits::{DRAIN_MAX, STOCKTAKE_LIST_MS};
use crate::models;
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// `POST stocktakes`의 본문(약속 2-7).
pub struct StocktakeIn {
    pub stocktake_id: String,
    pub place_id: i64,
    pub supplier_id: Option<i64>,
    pub started_at: i64,
    pub units: Vec<(String, String)>,
    /// 박스를 찍지 않고 손으로 넣은 번호(`units[i].read`가 `manual`·`corrected`). 예전 앱은 `read`를 안 보내요(빈 모음).
    pub manual: HashSet<(String, String)>,
    /// 모든 줄에 `read`가 있어서 손으로 넣었는지 알 수 있는지(점검 MFLOWSTOCK-4). 새 앱은 찍은 번호에도 `scan`을
    /// 보내요. 한 줄이라도 없으면 예전 앱이라 손으로 넣은 수(`manual`)를 믿을 수 없어요.
    pub manual_known: bool,
}

/// 본문의 번호 줄이 모두 `read` 글을 들고 왔는지(빈 목록이면 참). 모양 검사는 `body::parse_scanned`가 해요.
fn read_on_every_unit(v: Option<&Value>) -> bool {
    v.and_then(Value::as_array)
        .is_some_and(|list| list.iter().all(|u| u["read"].is_string()))
}

/// 손으로 넣은 번호의 짝들: `read`가 `manual`·`corrected`인 줄이에요. 같은 번호가 찍힌 줄(`read`가 없거나 다른 값)로도
/// 왔으면 찍힌 것으로 봐요. 모양 검사는 `body::parse_scanned`·`parse_found`가 하고, 여기서는 모르는 값을 그냥 지나가요.
fn manual_pairs(v: Option<&Value>) -> HashSet<(String, String)> {
    let typed = |u: &Value| matches!(u["read"].as_str(), Some("manual" | "corrected"));
    let list: Vec<&Value> = v.and_then(Value::as_array).into_iter().flatten().collect();
    let scanned: HashSet<(String, String)> = list
        .iter()
        .filter(|u| !typed(u))
        .filter_map(|u| pair_of(u))
        .collect();
    list.iter()
        .filter(|u| typed(u))
        .filter_map(|u| pair_of(u))
        .filter(|k| !scanned.contains(k))
        .collect()
}

/// 본문 모양: 조사 번호(UUID v4), 위치(꼭), 거래처(정수 또는 `null`), 시작한 때(꼭), 번호 0~2,000대.
pub fn parse(raw: &Value) -> Result<StocktakeIn, ApiError> {
    Ok(StocktakeIn {
        stocktake_id: uuid(raw.get("stocktake_id"), "stocktake_id")?,
        place_id: body::int(raw.get("place_id"), "place_id")?,
        supplier_id: body::int_or_null(raw.get("supplier_id"), "supplier_id")?,
        started_at: body::int(raw.get("started_at"), "started_at")?,
        units: body::parse_scanned(raw.get("units"))?,
        manual: manual_pairs(raw.get("units")),
        manual_known: read_on_every_unit(raw.get("units")),
    })
}

/// 그 위치의 칸에 든 폰 하나.
struct Held {
    unit_id: i64,
    brand: String,
    number: String,
    state: String,
    model_id: Option<i64>,
    defect: bool,
    in_date: String,
    state_at: Option<i64>,
    supplier_id: Option<i64>,
    place_id: i64,
    to_place_id: Option<i64>,
    out_kind: Option<String>,
    confirmed: bool,
}

/// 그 위치의 한 칸(재고·확인대기·고객분출은 그 위치에 있는 것, 이동중은 그 위치로 오는 것).
fn held(conn: &Connection, cond: &str, here: i64, test: bool) -> rusqlite::Result<Vec<Held>> {
    let sql = format!(
        "SELECT u.unit_id, u.brand, u.number, u.state, u.model_id, u.defect, b.in_date, u.state_at,
                b.supplier_id, u.place_id, u.to_place_id, u.out_kind, u.confirmed_at IS NOT NULL
         FROM units u JOIN batches b ON b.batch_id = u.batch_id
         WHERE u.deleted = 0 AND u.test = ?1 AND {cond}
         ORDER BY u.number, u.unit_id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![test, here], |r| {
        Ok(Held {
            unit_id: r.get(0)?,
            brand: r.get(1)?,
            number: r.get(2)?,
            state: r.get(3)?,
            model_id: r.get(4)?,
            defect: r.get(5)?,
            in_date: r.get(6)?,
            state_at: r.get(7)?,
            supplier_id: r.get(8)?,
            place_id: r.get(9)?,
            to_place_id: r.get(10)?,
            out_kind: r.get(11)?,
            confirmed: r.get(12)?,
        })
    })?;
    rows.collect()
}

fn model_json(conn: &Connection, model_id: Option<i64>) -> rusqlite::Result<Value> {
    Ok(match model_id {
        Some(id) => models::by_id(conn, id)?.map_or(Value::Null, |hit| hit.to_app_json()),
        None => Value::Null,
    })
}

fn place_json(conn: &Connection, id: i64) -> rusqlite::Result<Value> {
    Ok(json!({ "place_id": id, "name": work::place_name(conn, id)?.unwrap_or_default() }))
}

/// 저장된 결과(같은 조사 번호면 이것을 그대로 줘요).
fn stored_result(conn: &Connection, stocktake_id: &str) -> Result<Option<Value>, ApiError> {
    let text: Option<String> = conn
        .query_row(
            "SELECT result FROM stocktakes WHERE stocktake_id = ?1",
            [stocktake_id],
            |r| r.get(0),
        )
        .optional()?;
    text.map(|t| serde_json::from_str(&t).map_err(|_| ApiError::of(Code::Internal)))
        .transpose()
}

/// 한 트랜잭션에서 비교하고 결과·기록을 남겨요. 쓰는 위치가 아니면 400 `place_id`, 없는 거래처면 400
/// `supplier_id`예요. 시험인 사람은 시험 폰만, 다른 사람은 진짜 폰만 봐요(약속 1-6).
pub fn run(tx: &Transaction, a: &StocktakeIn, doer: &Doer, now: i64) -> Result<Value, ApiError> {
    if let Some(first) = stored_result(tx, &a.stocktake_id)? {
        return Ok(first);
    }
    let here = a.place_id;
    let place_name = usable_place(tx, here)?.ok_or_else(|| bad("place_id"))?;
    let supplier = match a.supplier_id {
        Some(id) => {
            let name: Option<String> = tx
                .query_row(
                    "SELECT name FROM suppliers WHERE supplier_id = ?1 AND deleted = 0",
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            json!({ "supplier_id": id, "name": name.ok_or_else(|| bad("supplier_id"))? })
        }
        None => Value::Null,
    };
    let test = doer.test;
    let who = if doer.role == Role::Staff {
        Who::Staff
    } else {
        Who::Office
    };
    let viewer = Viewer {
        who,
        here: Some(here),
    };
    let changed = |at: Option<i64>| at.is_some_and(|t| t > a.started_at);
    let ours = |u: &Held| a.supplier_id.is_none() || u.supplier_id == a.supplier_id;

    let scanned: Vec<(&String, &String, Option<i64>)> = a
        .units
        .iter()
        .map(|(brand, number)| {
            Ok((
                brand,
                number,
                visible_unit(tx, brand, number, test)?.map(|(id, _)| id),
            ))
        })
        .collect::<rusqlite::Result<_>>()?;
    let seen: HashSet<i64> = scanned.iter().filter_map(|(_, _, id)| *id).collect();
    // 손으로 넣은 번호도 찍힘으로 세요(라벨이 상한 박스). 다만 따로 세고 번호를 남겨서 PC에서 알 수 있게 해요.
    let manual: Vec<Value> = a
        .units
        .iter()
        .filter(|u| a.manual.contains(*u))
        .map(|(brand, number)| json!({ "brand": brand, "number": number }))
        .collect();

    let stock = held(tx, "u.state = 'stock' AND u.place_id = ?2", here, test)?;
    let pending = held(tx, "u.state = 'pending' AND u.place_id = ?2", here, test)?;
    let out = held(
        tx,
        "u.state = 'customer_out' AND u.place_id = ?2",
        here,
        test,
    )?;
    let incoming = held(tx, "u.state = 'transit' AND u.to_place_id = ?2", here, test)?;
    let at_here: HashSet<i64> = [&stock, &pending, &out, &incoming]
        .iter()
        .flat_map(|list| list.iter().map(|u| u.unit_id))
        .collect();
    let mut changed_count = 0;
    let mut mark = |at: Option<i64>| {
        let c = changed(at);
        changed_count += usize::from(c);
        c
    };

    let expected: Vec<&Held> = stock.iter().filter(|u| ours(u)).collect();
    let mut missing = Vec::new();
    for u in expected.iter().filter(|u| !seen.contains(&u.unit_id)) {
        missing.push(json!({
            "brand": u.brand, "number": u.number, "model": model_json(tx, u.model_id)?,
            "defect": u.defect, "in_date": u.in_date, "changed": mark(u.state_at),
        }));
    }
    let mut pending_lines = Vec::new();
    let mut pending_seen = 0;
    for u in pending.iter().filter(|u| ours(u)) {
        let hit = seen.contains(&u.unit_id);
        pending_seen += usize::from(hit);
        pending_lines.push(json!({
            "brand": u.brand, "number": u.number, "seen": hit, "model": model_json(tx, u.model_id)?,
            "changed": mark(u.state_at),
        }));
    }
    let today = kst_day(now);
    let mut out_lines = Vec::new();
    for u in &out {
        out_lines.push(json!({
            "brand": u.brand, "number": u.number, "seen": seen.contains(&u.unit_id),
            "days": today - kst_day(u.state_at.unwrap_or(now)), "model": model_json(tx, u.model_id)?,
            "changed": mark(u.state_at),
        }));
    }
    let mut incoming_lines = Vec::new();
    for u in &incoming {
        let now_unit = UnitNow {
            state: u.state.clone(),
            place_id: u.place_id,
            to_place_id: u.to_place_id,
            out_kind: u.out_kind.clone(),
            confirmed: u.confirmed,
            defect: u.defect,
        };
        let can: Vec<&str> = rules::can(&viewer, Some(&now_unit))
            .iter()
            .map(|k| k.as_str())
            .collect();
        incoming_lines.push(json!({
            "brand": u.brand, "number": u.number, "seen": seen.contains(&u.unit_id),
            "from": place_json(tx, u.place_id)?, "model": model_json(tx, u.model_id)?, "can": can,
            "changed": mark(u.state_at),
        }));
    }
    let names: HashMap<i64, String> = {
        let mut stmt = tx.prepare("SELECT place_id, name FROM places")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut extra = Vec::new();
    for (brand, number, id) in &scanned {
        if id.is_some_and(|id| at_here.contains(&id)) {
            continue;
        }
        let mut line = line_of(tx, &viewer, true, test, brand, number, &names, now)?;
        let state_at: Option<i64> = match id {
            Some(id) => {
                tx.query_row("SELECT state_at FROM units WHERE unit_id = ?1", [id], |r| {
                    r.get(0)
                })?
            }
            None => None,
        };
        line["changed"] = json!(mark(state_at));
        extra.push(line);
    }

    let counts = json!({
        "expected": expected.len(),
        "seen": expected.len() - missing.len(),
        "missing": missing.len(),
        "extra": extra.len(),
        "pending_seen": pending_seen,
        "pending_missing": pending_lines.len() - pending_seen,
        "customer_out": out_lines.len(),
        "incoming": incoming_lines.len(),
        "changed": changed_count,
        "manual": manual.len(),
        "manual_known": a.manual_known,
    });
    let result = json!({
        "stocktake_id": a.stocktake_id,
        "place": { "place_id": here, "name": place_name },
        "supplier": supplier,
        "done_at": now,
        "counts": counts,
        "missing": missing,
        "extra": extra,
        "pending": pending_lines,
        "customer_out": out_lines,
        "incoming": incoming_lines,
        "manual": manual,
    });
    tx.execute(
        "INSERT INTO stocktakes(stocktake_id, place_id, supplier_id, actor_name, actor_display, actor_role,
             started_at, done_at, expected, seen, missing, extra, test, result)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            a.stocktake_id,
            here,
            a.supplier_id,
            doer.name,
            doer.display,
            doer.role.as_str(),
            a.started_at,
            now,
            counts["expected"].as_i64(),
            counts["seen"].as_i64(),
            counts["missing"].as_i64(),
            counts["extra"].as_i64(),
            test,
            result.to_string(),
        ],
    )?;
    let data = json!({ "stocktake_id": a.stocktake_id });
    events::append(
        tx,
        &NewEvent {
            at: now,
            kind: STOCKTAKE_DONE,
            batch_id: None,
            unit_id: None,
            actor: &doer.actor(),
            place_id: Some(here),
            reason: None,
            data: Some(&data),
            obs_key: None,
        },
    )?;
    Ok(result)
}

/// `POST /api/v1/stocktakes`: 사람이 있는 열쇠만(사람 없는 열쇠 403 `need_person`). 공용 폰의 묶음 열쇠는 그 조사
/// 번호로 받은 것만 되고, 다른 번호면 403 `forbidden`이에요.
/// 쓰기라 쓰기 멈춤 중엔 503이에요. 입구에 묻지 않고 저장된 출근 값으로 표시 이름만 정해요.
pub async fn post(
    gate: Result<Gate, ApiError>,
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
    let person = match key.person() {
        Ok(p) => p.clone(),
        Err(e) => {
            drain(body, DRAIN_MAX).await;
            return Err(e);
        }
    };
    let raw = ApiJson::read(body).await?;
    let a = parse(&raw)?;
    // 공용 폰의 일 하나짜리 열쇠(설계 5-4)는 그 조사 번호로 받은 것만 돼요(최종 검토로 Task 12 R4를 다시 정함).
    if key.scope == Scope::Batch && key.batch_id.as_deref() != Some(a.stocktake_id.as_str()) {
        return Err(ApiError::of(Code::Forbidden));
    }
    let role = key::role_of(&st.settings, &person.name);
    let device_id = key.device_id;
    let now = st.clock.now_ms();
    let v = st
        .db
        .write(move |tx| {
            let doer = doer_now(tx, &person, role, device_id, now)?;
            run(tx, &a, &doer, now)
        })
        .await?;
    Ok(Out(v))
}

/// 열쇠의 사람으로 일한 사람을 만들어요. 입구에 묻지 않고 저장된 출근 값으로 표시 이름만 정해요.
fn doer_now(
    tx: &Transaction,
    person: &Person,
    role: Role,
    device_id: i64,
    now: i64,
) -> Result<Doer, ApiError> {
    let seen = work::stored(tx, &person.name, now)?;
    let (display, label) = work::display(
        tx,
        person.home_store.as_deref(),
        &person.name,
        seen.as_ref(),
    )?;
    Ok(Doer {
        name: person.name.clone(),
        gen: person.gen.clone(),
        role,
        display,
        label,
        device_id: Some(device_id),
        test: person.test,
    })
}

/// 나중에 찾음 표시 하나: 처음 찾은 때, 사람, 손으로 넣은 번호인지.
struct FoundMark {
    at: i64,
    by: Option<String>,
    manual: bool,
}

/// 그 조사에서 나중에 찾은 번호마다 처음 찾은 때와 사람, 손으로 넣은 번호인지(`stocktake_found` 기록들, 먼저 남은 것이 이겨요).
fn found_marks(
    conn: &Connection,
    stocktake_id: &str,
) -> Result<HashMap<(String, String), FoundMark>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT at, actor_display, data FROM events
         WHERE kind = ?1 AND json_extract(data, '$.stocktake_id') = ?2 ORDER BY event_id",
    )?;
    let rows = stmt.query_map(params![STOCKTAKE_FOUND, stocktake_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, Option<String>>(2)?,
        ))
    })?;
    let mut out = HashMap::new();
    for row in rows {
        let (at, by, data) = row?;
        let data: Value = data
            .as_deref()
            .and_then(|d| serde_json::from_str(d).ok())
            .unwrap_or(Value::Null);
        for item in data["numbers"].as_array().into_iter().flatten() {
            if let Some(k) = pair_of(item) {
                out.entry(k).or_insert_with(|| FoundMark {
                    at,
                    by: by.clone(),
                    manual: item["read"] == "manual",
                });
            }
        }
    }
    Ok(out)
}

/// 조사마다 나중에 찾은 서로 다른 번호 수(PC 목록, 점검 FLOWALL-5). 기록 표에는 종류로 찾는 길(색인)이 없어서, 목록의 줄마다
/// 찾지 않고 `stocktake_found` 기록을 한 번만 읽어 조사 번호로 묶어요.
fn found_counts(conn: &Connection) -> Result<HashMap<String, usize>, ApiError> {
    let mut stmt = conn.prepare("SELECT data FROM events WHERE kind = ?1")?;
    let rows = stmt.query_map([STOCKTAKE_FOUND], |r| r.get::<_, Option<String>>(0))?;
    let mut found: HashMap<String, HashSet<(String, String)>> = HashMap::new();
    for row in rows {
        let data: Value = row?
            .as_deref()
            .and_then(|d| serde_json::from_str(d).ok())
            .unwrap_or(Value::Null);
        if let Some(id) = data["stocktake_id"].as_str() {
            let numbers = data["numbers"].as_array().into_iter().flatten();
            found
                .entry(id.to_string())
                .or_default()
                .extend(numbers.filter_map(pair_of));
        }
    }
    Ok(found.into_iter().map(|(id, n)| (id, n.len())).collect())
}

/// `{brand, number}` → 짝.
fn pair_of(v: &Value) -> Option<(String, String)> {
    Some((
        v["brand"].as_str()?.to_string(),
        v["number"].as_str()?.to_string(),
    ))
}

/// 나중에 찾음(화면 U4 · 설계 5-6): 그 조사의 없는 것 중 맞는 번호에 '찾음'을 더해요. 조사 줄은 고치지 않고 기록
/// `stocktake_found`(새로 찾은 것이 있을 때만 하나)만 남겨요. 같은 본문이 다시 와도 결과가 같아요(이미 찾은 것은 `already`).
/// 손으로 넣은 번호(`manual`)는 기록의 그 번호에 `read: "manual"`을 남겨요(앱에 주는 답은 그대로예요).
pub fn found_run(
    tx: &Transaction,
    stocktake_id: &str,
    numbers: &[(String, String)],
    manual: &HashSet<(String, String)>,
    doer: &Doer,
    now: i64,
) -> Result<Value, ApiError> {
    let row: Option<(i64, String)> = tx
        .query_row(
            "SELECT place_id, result FROM stocktakes WHERE stocktake_id = ?1 AND deleted = 0",
            [stocktake_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((place_id, result)) = row else {
        return Err(ApiError::of(Code::NotFound));
    };
    let result: Value = serde_json::from_str(&result).map_err(|_| ApiError::of(Code::Internal))?;
    let missing: HashSet<(String, String)> = result["missing"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(pair_of)
        .collect();
    let before = found_marks(tx, stocktake_id)?;
    let mut found = Vec::new();
    let mut kept = Vec::new();
    let mut already = 0;
    let mut not_missing = Vec::new();
    for (brand, number) in numbers {
        let k = (brand.clone(), number.clone());
        let item = json!({ "brand": brand, "number": number });
        if !missing.contains(&k) {
            not_missing.push(item);
        } else if before.contains_key(&k) {
            already += 1;
        } else {
            let mut line = item.clone();
            if manual.contains(&k) {
                line["read"] = json!("manual");
            }
            kept.push(line);
            found.push(item);
        }
    }
    if !found.is_empty() {
        let data = json!({ "stocktake_id": stocktake_id, "numbers": kept });
        events::append(
            tx,
            &NewEvent {
                at: now,
                kind: STOCKTAKE_FOUND,
                batch_id: None,
                unit_id: None,
                actor: &doer.actor(),
                place_id: Some(place_id),
                reason: None,
                data: Some(&data),
                obs_key: None,
            },
        )?;
    }
    Ok(json!({
        "stocktake_id": stocktake_id,
        "found": found,
        "already": already,
        "not_missing": not_missing,
    }))
}

/// `POST /api/v1/stocktakes/found`: `post`와 같은 열쇠 규칙(사람 있는 열쇠, 공용 폰은 그 조사 번호의 열쇠만).
pub async fn found_post(
    gate: Result<Gate, ApiError>,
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
    let person = match key.person() {
        Ok(p) => p.clone(),
        Err(e) => {
            drain(body, DRAIN_MAX).await;
            return Err(e);
        }
    };
    let raw = ApiJson::read(body).await?;
    let stocktake_id = uuid(raw.get("stocktake_id"), "stocktake_id")?;
    let numbers = body::parse_found(raw.get("numbers"))?;
    let manual = manual_pairs(raw.get("numbers"));
    if key.scope == Scope::Batch && key.batch_id.as_deref() != Some(stocktake_id.as_str()) {
        return Err(ApiError::of(Code::Forbidden));
    }
    let role = key::role_of(&st.settings, &person.name);
    let device_id = key.device_id;
    let now = st.clock.now_ms();
    let v = st
        .db
        .write(move |tx| {
            let doer = doer_now(tx, &person, role, device_id, now)?;
            found_run(tx, &stocktake_id, &numbers, &manual, &doer, now)
        })
        .await?;
    Ok(Out(v))
}

/// PC 재고조사 목록(약속 3-1): 최근 30일, 최근 것부터. 시험 조사도 `test: true`로 나와요.
/// 31일까지 있는 달의 말일에도 1일 조사가 빠지지 않게 이번 달(한국 날짜) 1일부터는 늘 넣어요.
/// 화면의 '이번 달 조사 안 한 매장'이 이 목록으로 세기 때문이에요(점검 STOCK-3).
/// `ever`는 언제든 조사를 한 번이라도 했는지예요(시험 조사는 빼요). 목록이 비었을 때 [오늘] 화면이 '오래 안 함'과
/// '아직 안 씀'을 이것으로 갈라요(LONGRUN-3).
/// `found`는 그 조사의 없는 것 가운데 매장이 나중에 찾았다고 알린 수예요. 저장된 `counts`는 그대로예요(점검 FLOWALL-5).
pub fn pc_list(conn: &Connection, now: i64) -> Result<Value, ApiError> {
    let month_start = clock::kst_day_start_ms(&format!("{}01", &clock::kst_date(now)[..8]));
    let since = (now - STOCKTAKE_LIST_MS).min(month_start.unwrap_or(i64::MAX));
    let rows = {
        let mut stmt = conn.prepare(
            "SELECT stocktake_id, actor_display, done_at, result, test FROM stocktakes
             WHERE deleted = 0 AND done_at >= ?1 ORDER BY done_at DESC, stocktake_id",
        )?;
        let rows = stmt.query_map([since], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, bool>(4)?,
            ))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let found = if rows.is_empty() {
        HashMap::new()
    } else {
        found_counts(conn)?
    };
    let mut out = Vec::with_capacity(rows.len());
    for (id, actor, done_at, result, test) in rows {
        let r: Value = serde_json::from_str(&result).map_err(|_| ApiError::of(Code::Internal))?;
        out.push(json!({
            "stocktake_id": id,
            "place": r["place"],
            "supplier": r["supplier"],
            "actor": actor,
            "done_at": done_at,
            "counts": r["counts"],
            "found": found.get(&id).copied().unwrap_or(0),
            "test": test,
        }));
    }
    let ever: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM stocktakes WHERE deleted = 0 AND test = 0)",
        [],
        |r| r.get(0),
    )?;
    Ok(json!({ "stocktakes": out, "ever": ever }))
}

/// PC 재고조사 보기: 앱에 준 결과 + 사람(`actor`)·찍기 시작한 때(`started_at`)·시험 표시. 없으면 `None`.
pub fn pc_one(conn: &Connection, stocktake_id: &str) -> Result<Option<Value>, ApiError> {
    let row: Option<(Option<String>, i64, String, bool)> = conn
        .query_row(
            "SELECT actor_display, started_at, result, test FROM stocktakes
             WHERE stocktake_id = ?1 AND deleted = 0",
            [stocktake_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((actor, started_at, result, test)) = row else {
        return Ok(None);
    };
    let mut v: Value = serde_json::from_str(&result).map_err(|_| ApiError::of(Code::Internal))?;
    let marks = found_marks(conn, stocktake_id)?;
    if let Some(lines) = v["missing"].as_array_mut() {
        for line in lines {
            if let Some(m) = pair_of(line).and_then(|k| marks.get(&k)) {
                line["found"] = json!({ "at": m.at, "by": m.by, "manual": m.manual });
            }
        }
    }
    v["actor"] = json!(actor);
    v["started_at"] = json!(started_at);
    v["test"] = json!(test);
    Ok(Some(v))
}
