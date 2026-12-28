//! PC 거래처·설정·위치·매장 짝·명단(약속 2-7, 설계 4-1·6-3·11-2). 바꾸는 일은 모두 같은 트랜잭션에서
//! `settings_changed` 기록을 남겨요(새로 만들면 `field: null`, 고치면 바뀐 칸마다 하나). 거래처를 고쳐도 이미
//! 들어온 묶음·폰은 안 건드려요.

use super::gate::{pass, path_id, write_ok, AdminGet, AdminWrite, OfficeGet, OfficeWrite};
use super::input::{self, Patch};
use super::record::setting;
use crate::auth::roster::{self, ROSTER_KEY};
use crate::db::{self, settings};
use crate::door::DoorErr;
use crate::error::{ApiError, Code};
use crate::events::Actor;
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::ids;
use crate::limits::NAME_MAX;
use crate::St;
use axum::body::Body;
use axum::extract::{Path, State};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};

/// 거래처의 입고가 정하는 법.
const COST_RULES: [&str; 2] = ["release_price", "cost_wait"];
/// 새 거래처의 기본 결제.
const DEFAULT_PAYMENT: &str = "여신";
/// `POST /suppliers`가 받는 칸.
const SUPPLIER_NEW: [&str; 4] = ["name", "cost_rule", "default_payment", "default_carrier"];
/// `PATCH /suppliers/{id}`가 받는 칸(이 차례로 기록해요).
const SUPPLIER_FIELDS: [&str; 5] = [
    "name",
    "cost_rule",
    "default_payment",
    "default_carrier",
    "active",
];
/// `PATCH /settings`가 받는 칸(이 차례로 기록해요).
const SETTINGS_FIELDS: [&str; 8] = [
    "office_names",
    "payment_methods",
    "carriers",
    "min_app_version",
    "admin_idle_logout",
    "office_staff_idle_logout",
    "idle_logout_minutes",
    "app_hide_recents",
];
/// `POST /places`가 받는 칸.
const PLACE_NEW: [&str; 2] = ["name", "sort"];
/// `PATCH /places/{id}`가 받는 칸(이 차례로 기록해요).
const PLACE_FIELDS: [&str; 3] = ["name", "sort", "active"];
/// 통신사 목록에 넣을 수 없는 글(폰의 '모름' 표시예요).
const UNKNOWN_CARRIER: &str = "unknown";

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

fn duplicate(field: &str) -> ApiError {
    ApiError::of(Code::Duplicate).field(field)
}

/// 거래처 줄 `{supplier_id, name, cost_rule, default_payment, default_carrier, active}`. 없으면 `None`.
pub fn supplier_row(conn: &Connection, supplier_id: i64) -> rusqlite::Result<Option<Value>> {
    conn.query_row(
        "SELECT supplier_id, name, cost_rule, default_payment, default_carrier, active
         FROM suppliers WHERE supplier_id = ?1 AND deleted = 0",
        [supplier_id],
        |r| {
            Ok(json!({
                "supplier_id": r.get::<_, i64>(0)?,
                "name": r.get::<_, String>(1)?,
                "cost_rule": r.get::<_, String>(2)?,
                "default_payment": r.get::<_, String>(3)?,
                "default_carrier": r.get::<_, Option<String>>(4)?,
                "active": r.get::<_, bool>(5)?,
            }))
        },
    )
    .optional()
}

/// 위치 줄 `{place_id, name, sort, active}`. 없으면 `None`.
pub fn place_row(conn: &Connection, place_id: i64) -> rusqlite::Result<Option<Value>> {
    conn.query_row(
        "SELECT place_id, name, sort, active FROM places WHERE place_id = ?1 AND deleted = 0",
        [place_id],
        |r| {
            Ok(json!({
                "place_id": r.get::<_, i64>(0)?,
                "name": r.get::<_, String>(1)?,
                "sort": r.get::<_, i64>(2)?,
                "active": r.get::<_, bool>(3)?,
            }))
        },
    )
    .optional()
}

/// 설정 `{office_names, payment_methods, carriers, min_app_version, admin_idle_logout, office_staff_idle_logout,
/// idle_logout_minutes, app_hide_recents}`(메모리 사본).
pub fn settings_json(st: &St) -> Value {
    json!({
        "office_names": st.settings.office_names(),
        "payment_methods": st.settings.payment_methods(),
        "carriers": st.settings.carriers(),
        "min_app_version": st.settings.min_app_version_text(),
        "admin_idle_logout": st.settings.admin_idle_logout(),
        "office_staff_idle_logout": st.settings.office_staff_idle_logout(),
        "idle_logout_minutes": st.settings.idle_logout_minutes(),
        "app_hide_recents": st.settings.app_hide_recents(),
    })
}

/// 처음에 줄이 없는 설정의 처음 값(켜진 채 다시 켜면 기록 없음). 그 밖은 `null`이에요.
fn unset_value(field: &str) -> Value {
    match field {
        "admin_idle_logout" => json!(true),
        "office_staff_idle_logout" | "app_hide_recents" => json!(false),
        "idle_logout_minutes" => json!(settings::IDLE_MINUTES_DEFAULT),
        _ => Value::Null,
    }
}

/// 명단 사본(`local_kv`의 `roster`) 그대로. 없거나 못 읽으면 `None`.
fn roster_copy(conn: &Connection) -> rusqlite::Result<Option<Value>> {
    let text: Option<String> = conn
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [ROSTER_KEY],
            |r| r.get(0),
        )
        .optional()?;
    Ok(text.and_then(|t| serde_json::from_str::<Value>(&t).ok()))
}

/// 사본의 글 목록 하나(`stores`, 또는 `staff`의 `name`).
fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// 명단 `{staff:[{name, home_store, test}], stores, fetched_at}`(사본의 `gen`·`dup`은 빼고, `fetched_at` = 사본의
/// `at`). 사본이 없으면 `None`.
pub fn roster_json(conn: &Connection) -> rusqlite::Result<Option<Value>> {
    let Some(copy) = roster_copy(conn)? else {
        return Ok(None);
    };
    let staff: Vec<Value> = copy["staff"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|s| json!({ "name": s["name"], "home_store": s["home_store"], "test": s["test"] }))
                .collect()
        })
        .unwrap_or_default();
    Ok(Some(json!({
        "staff": staff,
        "stores": strings(&copy["stores"]),
        "fetched_at": copy["at"],
    })))
}

/// 매장 짝 `{aliases:[{store, place_id}](store 차례), unmapped:[명단 사본의 매장 가운데 짝이 없는 것]}`.
pub fn aliases_json(conn: &Connection) -> rusqlite::Result<Value> {
    let aliases: Vec<(String, i64)> = {
        let mut stmt = conn
            .prepare("SELECT store, place_id FROM place_alias WHERE deleted = 0 ORDER BY store")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let stores = match roster_copy(conn)? {
        Some(copy) => strings(&copy["stores"]),
        None => Vec::new(),
    };
    let unmapped: Vec<String> = stores
        .into_iter()
        .filter(|s| !aliases.iter().any(|(store, _)| store == s))
        .collect();
    let aliases: Vec<Value> = aliases
        .into_iter()
        .map(|(store, place_id)| json!({ "store": store, "place_id": place_id }))
        .collect();
    Ok(json!({ "aliases": aliases, "unmapped": unmapped }))
}

/// 명단 사본. 없으면 트랜잭션 밖에서 `roster::sweep`을 한 번 하고 다시 봐요. 그래도 없으면 503
/// `attendance_down`.
async fn roster_or_sweep(st: &St) -> Result<Value, ApiError> {
    if let Some(v) = st.db.read(|c| Ok(roster_json(c)?)).await? {
        return Ok(v);
    }
    if let Err(e) = roster::sweep(st).await {
        let result = match e {
            DoorErr::Refused { code, .. } => code,
            DoorErr::Down(state) => state.as_str().to_string(),
        };
        st.log.line("pc_roster", &[("result", result)]);
    }
    st.db
        .read(|c| Ok(roster_json(c)?))
        .await?
        .ok_or_else(|| ApiError::of(Code::AttendanceDown))
}

/// 바뀐 칸마다 줄을 고치고 `settings_changed`를 남겨요. `cur`는 고치기 전의 줄이고 `changes`는 (칸, 새 값)이에요.
/// 칸 이름은 이 파일의 상수에서만 와요.
#[allow(clippy::too_many_arguments)]
fn apply_changes(
    tx: &Transaction,
    actor: &Actor,
    what: &str,
    table: &str,
    key: &str,
    id: i64,
    cur: &Value,
    changes: Vec<(&'static str, Value)>,
    now: i64,
) -> rusqlite::Result<()> {
    for (field, after) in changes {
        if cur[field] == after {
            continue;
        }
        let sql = format!("UPDATE {table} SET {field} = ?2 WHERE {key} = ?1");
        let stored: rusqlite::types::Value = match &after {
            Value::Null => rusqlite::types::Value::Null,
            Value::Bool(b) => rusqlite::types::Value::Integer(i64::from(*b)),
            Value::Number(n) => rusqlite::types::Value::Integer(n.as_i64().unwrap_or_default()),
            Value::String(s) => rusqlite::types::Value::Text(s.clone()),
            other => rusqlite::types::Value::Text(other.to_string()),
        };
        tx.execute(&sql, params![id, stored])?;
        setting(
            tx,
            actor,
            what,
            json!(id),
            Some(field),
            cur[field].clone(),
            after,
            now,
        )?;
    }
    Ok(())
}

/// 칸 하나의 `Patch`를 (칸, 새 값)으로(`Keep`이면 없어요).
fn change<T: Into<Value>>(field: &'static str, p: Patch<T>) -> Option<(&'static str, Value)> {
    match p {
        Patch::Keep => None,
        Patch::Clear => Some((field, Value::Null)),
        Patch::Set(v) => Some((field, v.into())),
    }
}

/// `cost_rule` 칸: 두 글 가운데 하나.
fn cost_rule(v: &Value) -> Result<String, ApiError> {
    match v.as_str() {
        Some(s) if COST_RULES.contains(&s) => Ok(s.to_string()),
        _ => Err(bad("cost_rule")),
    }
}

/// `default_payment` 칸: 설정 `payment_methods`의 글.
fn payment(st: &St, v: &Value) -> Result<String, ApiError> {
    match v.as_str() {
        Some(s) if st.settings.payment_methods().iter().any(|p| p == s) => Ok(s.to_string()),
        _ => Err(bad("default_payment")),
    }
}

/// 그 이름의 줄이 있는지(지운 줄도 이름은 차지해요).
fn name_taken(
    conn: &Connection,
    table: &str,
    key: &str,
    name: &str,
    except: Option<i64>,
) -> rusqlite::Result<bool> {
    let sql = format!(
        "SELECT EXISTS(SELECT 1 FROM {table} WHERE name = ?1 AND (?2 IS NULL OR {key} <> ?2))"
    );
    conn.query_row(&sql, params![name, except], |r| r.get(0))
}

fn suppliers(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    let ids: Vec<i64> = {
        let mut stmt =
            conn.prepare("SELECT supplier_id FROM suppliers WHERE deleted = 0 ORDER BY name")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(row) = supplier_row(conn, id)? {
            out.push(row);
        }
    }
    Ok(out)
}

/// `GET /pc/api/suppliers` → `{suppliers}`(안 쓰는 것도, 이름 차례).
pub async fn list_suppliers(_g: OfficeGet, State(st): State<St>) -> ApiResult {
    let rows = st.db.read(|c| Ok(suppliers(c)?)).await?;
    Ok(Out(json!({ "suppliers": rows })))
}

/// `POST /pc/api/suppliers` `{name, cost_rule?, default_payment?, default_carrier?}` → 거래처 줄.
pub async fn create_supplier(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &SUPPLIER_NEW)?;
    let name = input::text(m.get("name").unwrap_or(&Value::Null), "name", NAME_MAX)?;
    let rule = match m.get("cost_rule") {
        None => COST_RULES[0].to_string(),
        Some(v) => cost_rule(v)?,
    };
    let pay = match m.get("default_payment") {
        None => DEFAULT_PAYMENT.to_string(),
        Some(v) => payment(&st, v)?,
    };
    let carrier = match m.get("default_carrier") {
        None | Some(Value::Null) => None,
        Some(v) => Some(input::carrier(&st, v, "default_carrier")?),
    };
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let row = st
        .db
        .write(move |tx| {
            if name_taken(tx, "suppliers", "supplier_id", &name, None)? {
                return Err(duplicate("name"));
            }
            let id = db::insert_with_random_id(
                tx,
                "INSERT INTO suppliers(supplier_id, name, cost_rule, default_payment, default_carrier)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                &[&name, &rule, &pay, &carrier],
            )?;
            let row = supplier_row(tx, id)?.ok_or_else(|| ApiError::of(Code::Internal))?;
            setting(
                tx,
                &actor,
                "supplier",
                json!(id),
                None,
                Value::Null,
                row.clone(),
                now,
            )?;
            Ok(row)
        })
        .await?;
    Ok(Out(row))
}

/// 그 거래처의 확인 대기 묶음 가운데 입고가 없는 폰([확인]이 입고가를 정할 폰)이 있는 묶음 수.
fn pending_batches(conn: &Connection, supplier_id: i64) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM batches b
         WHERE b.supplier_id = ?1 AND b.state = 'pending' AND b.deleted = 0
           AND EXISTS (SELECT 1 FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
                         AND u.cost IS NULL
                         AND (u.state = 'pending' OR (u.state = 'out' AND u.confirmed_at IS NULL)))",
        [supplier_id],
        |r| r.get(0),
    )
}

/// `PATCH /pc/api/suppliers/{supplier_id}` → 거래처 줄 + `pending_batches`(확인 대기 묶음 가운데 입고가 없는 폰이
/// 있는 수: 입고가 정하는 법을 바꾸면 그 묶음은 [확인] 때 새 방법을 따라요, 점검 FLOWS-3). `default_carrier`만
/// 비울 수 있어요.
pub async fn patch_supplier(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &SUPPLIER_FIELDS)?;
    let name = input::patch_text(m, "name", NAME_MAX, false)?;
    let rule = match m.get("cost_rule") {
        None => Patch::Keep,
        Some(v) => Patch::Set(cost_rule(v)?),
    };
    let pay = match m.get("default_payment") {
        None => Patch::Keep,
        Some(v) => Patch::Set(payment(&st, v)?),
    };
    let carrier = match m.get("default_carrier") {
        None => Patch::Keep,
        Some(Value::Null) => Patch::Clear,
        Some(v) => Patch::Set(input::carrier(&st, v, "default_carrier")?),
    };
    let active = input::patch_bool(m, "active")?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let row = st
        .db
        .write(move |tx| {
            let cur = supplier_row(tx, id)?.ok_or_else(|| ApiError::of(Code::NotFound))?;
            if let Patch::Set(n) = &name {
                if cur["name"] != json!(n)
                    && name_taken(tx, "suppliers", "supplier_id", n, Some(id))?
                {
                    return Err(duplicate("name"));
                }
            }
            let changes = [
                change("name", name),
                change("cost_rule", rule),
                change("default_payment", pay),
                change("default_carrier", carrier),
                change("active", active),
            ]
            .into_iter()
            .flatten()
            .collect();
            apply_changes(
                tx,
                &actor,
                "supplier",
                "suppliers",
                "supplier_id",
                id,
                &cur,
                changes,
                now,
            )?;
            let mut row = supplier_row(tx, id)?.ok_or_else(|| ApiError::of(Code::Internal))?;
            row["pending_batches"] = json!(pending_batches(tx, id)?);
            Ok(row)
        })
        .await?;
    Ok(Out(row))
}

/// `GET /pc/api/settings`(관리자).
pub async fn get_settings(_g: AdminGet, State(st): State<St>) -> ApiResult {
    Ok(Out(settings_json(&st)))
}

/// 글 목록 칸(`payment_methods`·`carriers`): 1~60자 글 1개 이상, 겹침 없음.
fn text_list(v: &Value, field: &str) -> Result<Vec<String>, ApiError> {
    let list = v.as_array().ok_or_else(|| bad(field))?;
    let mut out: Vec<String> = Vec::with_capacity(list.len());
    for x in list {
        let s = input::text(x, field, NAME_MAX)?;
        if out.contains(&s) {
            return Err(bad(field));
        }
        out.push(s);
    }
    if out.is_empty() {
        return Err(bad(field));
    }
    Ok(out)
}

/// `office_names` 칸: 명단 사본(`staff`)에 있는 이름만, 겹침 없음. 빈 목록도 돼요.
fn office_names(v: &Value, staff: &[String]) -> Result<Vec<String>, ApiError> {
    let list = v.as_array().ok_or_else(|| bad("office_names"))?;
    let mut out: Vec<String> = Vec::with_capacity(list.len());
    for x in list {
        let s = x.as_str().ok_or_else(|| bad("office_names"))?;
        if !staff.iter().any(|n| n == s) || out.iter().any(|n| n == s) {
            return Err(bad("office_names"));
        }
        out.push(s.to_string());
    }
    Ok(out)
}

/// `PATCH /pc/api/settings`(관리자): 칸을 모두 본 뒤 바뀐 칸마다 `settings_changed`, 트랜잭션 뒤 설정 사본을
/// 다시 읽고 `settings_json`. 개통실에서 빠진 사람의 쿠키는 다음 요청에서 끊겨요(문지기).
pub async fn patch_settings(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?.clone();
    input::only_fields(&m, &SETTINGS_FIELDS)?;
    let mut changes: Vec<(&'static str, Value)> = Vec::new();
    if let Some(v) = m.get("office_names") {
        if !v.is_array() {
            return Err(bad("office_names"));
        }
        let copy = roster_or_sweep(&st).await?;
        let staff: Vec<String> = copy["staff"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| s["name"].as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        changes.push(("office_names", json!(office_names(v, &staff)?)));
    }
    for field in ["payment_methods", "carriers"] {
        if let Some(v) = m.get(field) {
            let list = text_list(v, field)?;
            if field == "carriers" && list.iter().any(|c| c == UNKNOWN_CARRIER) {
                return Err(bad(field));
            }
            changes.push((field, json!(list)));
        }
    }
    if let Some(v) = m.get("min_app_version") {
        match v.as_str() {
            Some(s) if ids::version_triplet(s).is_some() => {
                changes.push(("min_app_version", json!(s)));
            }
            _ => return Err(bad("min_app_version")),
        }
    }
    for field in ["admin_idle_logout", "office_staff_idle_logout"] {
        if let Some(v) = m.get(field) {
            let on = v.as_bool().ok_or_else(|| bad(field))?;
            changes.push((field, json!(on)));
        }
    }
    if let Some(v) = m.get("idle_logout_minutes") {
        let minutes = v
            .as_u64()
            .filter(|n| settings::IDLE_MINUTES.contains(n))
            .ok_or_else(|| bad("idle_logout_minutes"))?;
        changes.push(("idle_logout_minutes", json!(minutes)));
    }
    if let Some(v) = m.get("app_hide_recents") {
        let on = v.as_bool().ok_or_else(|| bad("app_hide_recents"))?;
        changes.push(("app_hide_recents", json!(on)));
    }
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    st.db
        .write(move |tx| {
            for (field, after) in changes {
                // 자동 로그아웃·앱 화면 가리기는 처음에 줄이 없어요: 없으면 처음 값으로 봐요.
                let before = settings::get_json(tx, field)?.unwrap_or_else(|| unset_value(field));
                if before == after {
                    continue;
                }
                settings::set_json(tx, field, &after)?;
                setting(
                    tx,
                    &actor,
                    "settings",
                    Value::Null,
                    Some(field),
                    before,
                    after,
                    now,
                )?;
            }
            Ok(())
        })
        .await?;
    st.settings.reload(&st.db).await?;
    Ok(Out(settings_json(&st)))
}

fn places(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    let ids: Vec<i64> = {
        let mut stmt =
            conn.prepare("SELECT place_id FROM places WHERE deleted = 0 ORDER BY sort, name")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(row) = place_row(conn, id)? {
            out.push(row);
        }
    }
    Ok(out)
}

/// `GET /pc/api/places`(관리자) → `{places}`(안 쓰는 것도, `sort`·이름 차례).
pub async fn list_places(_g: AdminGet, State(st): State<St>) -> ApiResult {
    let rows = st.db.read(|c| Ok(places(c)?)).await?;
    Ok(Out(json!({ "places": rows })))
}

/// `sort` 칸: JSON 정수(±10억까지). 더 크면 `create_place`의 '가장 큰 `sort` + 1'이 넘쳐 500이 돼요(APIFUZZ-4).
fn sort_of(v: &Value) -> Result<i64, ApiError> {
    v.as_i64()
        .filter(|n| (-1_000_000_000..=1_000_000_000).contains(n))
        .ok_or_else(|| bad("sort"))
}

/// `POST /pc/api/places`(관리자) `{name, sort?}` → 위치 줄. `sort`가 없으면 지금 가장 큰 `sort` + 1이에요.
pub async fn create_place(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &PLACE_NEW)?;
    let name = input::text(m.get("name").unwrap_or(&Value::Null), "name", NAME_MAX)?;
    let sort = m.get("sort").map(sort_of).transpose()?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let row = st
        .db
        .write(move |tx| {
            if name_taken(tx, "places", "place_id", &name, None)? {
                return Err(duplicate("name"));
            }
            let sort = match sort {
                Some(s) => s,
                None => tx.query_row(
                    "SELECT COALESCE(MAX(sort), -1) + 1 FROM places WHERE deleted = 0",
                    [],
                    |r| r.get(0),
                )?,
            };
            let id = db::insert_with_random_id(
                tx,
                "INSERT INTO places(place_id, name, sort) VALUES (?1, ?2, ?3)",
                &[&name, &sort],
            )?;
            let row = place_row(tx, id)?.ok_or_else(|| ApiError::of(Code::Internal))?;
            setting(
                tx,
                &actor,
                "place",
                json!(id),
                None,
                Value::Null,
                row.clone(),
                now,
            )?;
            Ok(row)
        })
        .await?;
    Ok(Out(row))
}

/// `PATCH /pc/api/places/{place_id}`(관리자) `name`·`sort`·`active` → 위치 줄.
pub async fn patch_place(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &PLACE_FIELDS)?;
    let name = input::patch_text(m, "name", NAME_MAX, false)?;
    let sort = match m.get("sort") {
        None => Patch::Keep,
        Some(v) => Patch::Set(sort_of(v)?),
    };
    let active = input::patch_bool(m, "active")?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let row = st
        .db
        .write(move |tx| {
            let cur = place_row(tx, id)?.ok_or_else(|| ApiError::of(Code::NotFound))?;
            if let Patch::Set(n) = &name {
                if cur["name"] != json!(n) && name_taken(tx, "places", "place_id", n, Some(id))? {
                    return Err(duplicate("name"));
                }
            }
            let changes = [
                change("name", name),
                change("sort", sort),
                change("active", active),
            ]
            .into_iter()
            .flatten()
            .collect();
            apply_changes(
                tx, &actor, "place", "places", "place_id", id, &cur, changes, now,
            )?;
            place_row(tx, id)?.ok_or_else(|| ApiError::of(Code::Internal))
        })
        .await?;
    Ok(Out(row))
}

/// `GET /pc/api/place-aliases`(관리자).
pub async fn list_aliases(_g: AdminGet, State(st): State<St>) -> ApiResult {
    let v = st.db.read(|c| Ok(aliases_json(c)?)).await?;
    Ok(Out(v))
}

/// `PUT /pc/api/place-aliases`(관리자) `{store, place_id}`: `place_id`가 `null`이면 짝을 지우고(`deleted = 1`),
/// 값이면 사용 중인 위치여야 해요. 바뀌면 `settings_changed` → `aliases_json`.
pub async fn put_alias(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m: Map<String, Value> = input::obj(&v)?.clone();
    input::only_fields(&m, &["store", "place_id"])?;
    let store = input::text(m.get("store").unwrap_or(&Value::Null), "store", NAME_MAX)?;
    let place_id = match m.get("place_id") {
        Some(Value::Null) => None,
        Some(v) => match v.as_i64() {
            Some(id) if id >= 1 => Some(id),
            _ => return Err(bad("place_id")),
        },
        None => return Err(bad("place_id")),
    };
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            if let Some(id) = place_id {
                let usable: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM places WHERE place_id = ?1 AND active = 1
                                   AND deleted = 0)",
                    [id],
                    |r| r.get(0),
                )?;
                if !usable {
                    return Err(bad("place_id"));
                }
            }
            let before: Option<i64> = tx
                .query_row(
                    "SELECT place_id FROM place_alias WHERE store = ?1 AND deleted = 0",
                    [&store],
                    |r| r.get(0),
                )
                .optional()?;
            if before != place_id {
                match place_id {
                    Some(id) => tx.execute(
                        "INSERT INTO place_alias(store, place_id) VALUES (?1, ?2)
                         ON CONFLICT(store) DO UPDATE SET place_id = excluded.place_id, deleted = 0",
                        params![store, id],
                    )?,
                    None => tx.execute(
                        "UPDATE place_alias SET deleted = 1 WHERE store = ?1",
                        [&store],
                    )?,
                };
                setting(
                    tx,
                    &actor,
                    "place_alias",
                    json!(store),
                    Some("place_id"),
                    json!(before),
                    json!(place_id),
                    now,
                )?;
            }
            Ok(aliases_json(tx)?)
        })
        .await?;
    Ok(Out(v))
}

/// `GET /pc/api/roster`(관리자). 사본이 없으면 먼저 명단을 받아요.
pub async fn get_roster(_g: AdminGet, State(st): State<St>) -> ApiResult {
    Ok(Out(roster_or_sweep(&st).await?))
}

/// `POST /pc/api/roster/refresh`(관리자) `{}`: 출퇴근 명단을 지금 다시 받아요([명단 새로 받기]: 출퇴근에 새로 넣은
/// 사람·매장이 다음 명단 받기를 기다리지 않고 개통실 고르기·매장 짝·판매자 고르기에 보이게요). 때마다 받는 명단과
/// 같은 일이라 명단과 맞지 않는 열쇠도 끊어요 → 새 명단(`GET roster`와 같은 모양)에 이번에 끊은 로그인 수
/// `ended`를 더한 것(3차 점검 A5-setup-1: 퇴사 예정은 명단에 남아 안 끊겨서, PC가 끊은 수를 알려요). `ended`는 기한이
/// 남아 아직 쓸 수 있던 열쇠만 세요(기한이 지난 것·승인 대기표도 끝내지만 세지 않아요). 입구가 안 되면 503
/// `attendance_down`이고 예전 사본은 그대로예요.
pub async fn refresh_roster(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (_, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    input::only_fields(input::obj(&v)?, &[])?;
    let ended = match roster::sweep_once(&st).await {
        Ok(Some((_, ended))) => ended,
        // 받는 사이 쓰기 멈춤이 됐으면 그 503, DB에 적지 못했으면(로그는 `sweep_once`가 남겨요) 500이에요.
        Ok(None) => {
            write_ok(&st)?;
            return Err(ApiError::of(Code::Internal));
        }
        Err(e) => {
            let result = match e {
                DoorErr::Refused { code, .. } => code,
                DoorErr::Down(state) => state.as_str().to_string(),
            };
            st.log.line("pc_roster", &[("result", result)]);
            return Err(ApiError::of(Code::AttendanceDown));
        }
    };
    let mut v = st
        .db
        .read(|c| Ok(roster_json(c)?))
        .await?
        .ok_or_else(|| ApiError::of(Code::AttendanceDown))?;
    v["ended"] = json!(ended);
    Ok(Out(v))
}
