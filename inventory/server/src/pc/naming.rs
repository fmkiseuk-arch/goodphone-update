//! PC 이름 붙이기·열쇠·'같은 번호 다른 모델?'(약속 2-7, 2-11, 설계 5-2·6-3). 폰이 가진 열쇠를 모델 표에 저장하고
//! 같은 묶음에서 같은 열쇠를 가진 폰에도 한꺼번에 붙여요. 열쇠가 다른 모델에 붙어 있으면 먼저 물어요(409).

use super::gate::{pass, path_id, OfficeGet, OfficeWrite};
use super::input;
use super::record::{record, setting};
use crate::error::{ApiError, Code};
use crate::events::{Actor, MODEL_BOUND, OBS_SAME_NUMBER_OTHER_MODEL};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::limits::NAME_MAX;
use crate::St;
use axum::body::Body;
use axum::extract::{Path, State};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};

/// 관찰 기록 목록에 주는 수.
const OBSERVATIONS_MAX: i64 = 200;
/// 새 모델명의 기본 종류.
const DEFAULT_KIND: &str = "휴대폰";
/// 열쇠 종류(이 차례로 저장하고 보여 줘요).
const KEY_KINDS: [&str; 3] = ["gtin", "label_key", "code"];

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 받침 있는 한글로 끝나면 `이에요`, 아니면 `예요`(영어·숫자·빈 글도 `예요`).
pub fn ieyo(word: &str) -> &'static str {
    match word.trim_end().chars().last() {
        Some(c)
            if ('\u{AC00}'..='\u{D7A3}').contains(&c)
                && !(c as u32 - 0xAC00).is_multiple_of(28) =>
        {
            "이에요"
        }
        _ => "예요",
    }
}

/// 폰의 열쇠 `(kind, key)`: `gtin`(의심이 아닐 때) → `label_key` → `code`(한 색뿐일 때). 1A
/// `models::find_by_keys`와 같은 기준이에요. 없는 폰이면 빈 목록이에요.
pub fn unit_keys(conn: &Connection, unit_id: i64) -> rusqlite::Result<Vec<(String, String)>> {
    type Raw = (Option<String>, bool, Option<String>, Option<String>, bool);
    let raw: Option<Raw> = conn
        .query_row(
            "SELECT gtin, gtin_doubt, label_key, code, code_one_colour FROM units WHERE unit_id = ?1",
            [unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((gtin, gtin_doubt, label_key, code, one_colour)) = raw else {
        return Ok(Vec::new());
    };
    let mut keys = Vec::new();
    if let Some(gtin) = gtin.filter(|_| !gtin_doubt) {
        keys.push(("gtin".to_string(), gtin));
    }
    if let Some(label_key) = label_key {
        keys.push(("label_key".to_string(), label_key));
    }
    if let Some(code) = code.filter(|_| one_colour) {
        keys.push(("code".to_string(), code));
    }
    Ok(keys)
}

/// `[{kind, key}]`.
fn keys_json(keys: &[(String, String)]) -> Value {
    Value::Array(
        keys.iter()
            .map(|(kind, key)| json!({ "kind": kind, "key": key }))
            .collect(),
    )
}

/// 열쇠들을 그 모델에 붙여요. 다른 모델에 붙은 열쇠가 있고 `rebind`가 거짓이면 아무것도 안 바꾸고 409
/// `key_bound`(걸린 첫 열쇠의 모델로 물음 글, `keys` = 걸린 열쇠 모두)예요.
pub fn bind_keys(
    tx: &Transaction,
    keys: &[(String, String)],
    model_id: i64,
    rebind: bool,
    actor: &Actor,
    now_ms: i64,
) -> Result<(), ApiError> {
    let mut bound: Vec<Value> = Vec::new();
    let mut first: Option<(Option<String>, Option<String>)> = None;
    for (kind, key) in keys {
        let other: Option<(i64, Option<String>, Option<String>)> = tx
            .query_row(
                "SELECT k.model_id, n.model_name, m.colour FROM model_keys k
                 LEFT JOIN models m ON m.model_id = k.model_id
                 LEFT JOIN model_names n ON n.model_name_id = m.model_name_id
                 WHERE k.kind = ?1 AND k.key = ?2 AND k.deleted = 0 AND k.model_id <> ?3",
                params![kind, key, model_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        if let Some((other_id, name, colour)) = other {
            bound.push(json!({ "kind": kind, "key": key, "model_id": other_id }));
            first.get_or_insert((name, colour));
        }
    }
    if let (false, Some((name, colour))) = (rebind, first) {
        let name = name.unwrap_or_default();
        let colour = colour.unwrap_or_default();
        let message = format!(
            "이 바코드는 지금 {name} {colour}{}. 바꿀까요?",
            ieyo(&colour)
        );
        return Err(ApiError::of(Code::KeyBound)
            .msg(message)
            .with("keys", Value::Array(bound)));
    }
    for (kind, key) in keys {
        tx.execute(
            "INSERT INTO model_keys(kind, key, model_id, by_name, by_gen, by_role, by_display, at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(kind, key) DO UPDATE SET model_id = excluded.model_id,
                 by_name = excluded.by_name, by_gen = excluded.by_gen, by_role = excluded.by_role,
                 by_display = excluded.by_display, at = excluded.at, deleted = 0",
            params![
                kind,
                key,
                model_id,
                actor.name,
                actor.gen,
                actor.role.as_str(),
                actor.display,
                now_ms
            ],
        )?;
    }
    Ok(())
}

/// 고르지 않아도 되는 글 칸(없음·`null` = `None`).
fn optional_text(m: &Map<String, Value>, field: &str) -> Result<Option<String>, ApiError> {
    match m.get(field) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => input::text(v, field, NAME_MAX).map(Some),
    }
}

/// `new{model_name, pet_name, capacity, kind, colour}`의 모델: 같은 모델명 줄이 있으면 그 줄(펫네임·용량·종류는
/// 안 바꿔요), 그 안에 같은 색상이 있으면 그 모델이에요. 새로 만든 줄마다 `settings_changed`를 남겨요.
pub fn find_or_create_model(
    tx: &Transaction,
    new: &Map<String, Value>,
    actor: &Actor,
    now_ms: i64,
) -> Result<i64, ApiError> {
    let model_name = input::text(
        new.get("model_name").unwrap_or(&Value::Null),
        "model_name",
        NAME_MAX,
    )?;
    let colour = input::text(
        new.get("colour").unwrap_or(&Value::Null),
        "colour",
        NAME_MAX,
    )?;
    let pet_name = optional_text(new, "pet_name")?;
    let capacity = optional_text(new, "capacity")?;
    let kind = optional_text(new, "kind")?.unwrap_or_else(|| DEFAULT_KIND.to_string());

    let found: Option<i64> = tx
        .query_row(
            "SELECT model_name_id FROM model_names WHERE model_name = ?1",
            [&model_name],
            |r| r.get(0),
        )
        .optional()?;
    let name_id = match found {
        Some(id) => id,
        None => {
            tx.execute(
                "INSERT INTO model_names(model_name, pet_name, capacity, kind) VALUES (?1, ?2, ?3, ?4)",
                params![model_name, pet_name, capacity, kind],
            )?;
            let id = tx.last_insert_rowid();
            let row = json!({
                "model_name_id": id,
                "model_name": model_name,
                "pet_name": pet_name,
                "capacity": capacity,
                "kind": kind,
                "release_price": null,
            });
            setting(
                tx,
                actor,
                "model_name",
                json!(id),
                None,
                Value::Null,
                row,
                now_ms,
            )?;
            id
        }
    };
    let model: Option<i64> = tx
        .query_row(
            "SELECT model_id FROM models WHERE model_name_id = ?1 AND colour = ?2",
            params![name_id, colour],
            |r| r.get(0),
        )
        .optional()?;
    match model {
        Some(id) => Ok(id),
        None => {
            tx.execute(
                "INSERT INTO models(model_name_id, colour) VALUES (?1, ?2)",
                params![name_id, colour],
            )?;
            let id = tx.last_insert_rowid();
            let row = json!({ "model_id": id, "model_name_id": name_id, "colour": colour });
            setting(
                tx,
                actor,
                "model",
                json!(id),
                None,
                Value::Null,
                row,
                now_ms,
            )?;
            Ok(id)
        }
    }
}

/// 살아 있는 모델인지(모델과 모델명이 지워지지 않았어요).
fn model_exists(conn: &Connection, model_id: i64) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
                       WHERE m.model_id = ?1 AND m.deleted = 0 AND n.deleted = 0)",
        [model_id],
        |r| r.get(0),
    )
}

/// 본문의 `model_id`: 1 이상의 JSON 정수. 아니면 400 `field: "model_id"`.
fn model_id_of(v: Option<&Value>) -> Result<i64, ApiError> {
    match v.and_then(Value::as_i64) {
        Some(id) if id >= 1 => Ok(id),
        _ => Err(bad("model_id")),
    }
}

/// 어느 모델을 붙일지.
enum Pick {
    Id(i64),
    New(Map<String, Value>),
}

/// `POST /pc/api/units/{unit_id}/model` `{model_id, rebind}` 또는 `{new:{…}, rebind}` →
/// `{model_id, applied_unit_ids, saved_keys}`.
pub async fn name_unit(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (unit_id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let rebind = input::flag(m.get("rebind"), "rebind")?;
    let pick = match m.get("new") {
        Some(Value::Object(new)) => Pick::New(new.clone()),
        Some(_) => return Err(bad("new")),
        None => Pick::Id(model_id_of(m.get("model_id"))?),
    };
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| name_in(tx, unit_id, pick, rebind, &actor, now))
        .await?;
    Ok(Out(v))
}

fn name_in(
    tx: &Transaction,
    unit_id: i64,
    pick: Pick,
    rebind: bool,
    actor: &Actor,
    now: i64,
) -> Result<Value, ApiError> {
    let unit: Option<(String, String, bool)> = tx
        .query_row(
            "SELECT batch_id, state, confirmed_at IS NOT NULL FROM units
             WHERE unit_id = ?1 AND deleted = 0",
            [unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (batch_id, state, confirmed) = unit.ok_or_else(|| ApiError::of(Code::NotFound))?;
    // 확인 전에 팔린 폰도 [확인]이 이름을 봐서, 그 자리에서 붙일 수 있어야 해요(점검 STOCK-1).
    let sold_unconfirmed = state == "out" && !confirmed;
    if !matches!(state.as_str(), "pending" | "stock") && !sold_unconfirmed {
        return Err(ApiError::of(Code::BadState));
    }
    let model_id = match pick {
        Pick::Id(id) => {
            if !model_exists(tx, id)? {
                return Err(bad("model_id"));
            }
            id
        }
        Pick::New(new) => find_or_create_model(tx, &new, actor, now)?,
    };
    let keys = unit_keys(tx, unit_id)?;
    bind_keys(tx, &keys, model_id, rebind, actor, now)?;

    // 같은 묶음에서 그 열쇠 하나라도 같은 `pending`·`stock` 폰과 확인 전에 팔린 폰(열쇠가 없으면 이 폰만).
    let mut targets = vec![unit_id];
    if !keys.is_empty() {
        let others: Vec<i64> = {
            let mut stmt = tx.prepare(
                "SELECT unit_id FROM units WHERE batch_id = ?1 AND unit_id <> ?2 AND deleted = 0
                   AND (state IN ('pending','stock') OR (state = 'out' AND confirmed_at IS NULL))
                 ORDER BY unit_id",
            )?;
            let rows = stmt.query_map(params![batch_id, unit_id], |r| r.get(0))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        for other in others {
            if unit_keys(tx, other)?.iter().any(|k| keys.contains(k)) {
                targets.push(other);
            }
        }
    }
    targets.sort_unstable();
    let saved = keys_json(&keys);
    for id in &targets {
        let (before, place_id): (Option<i64>, i64) = tx.query_row(
            "SELECT model_id, place_id FROM units WHERE unit_id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if before == Some(model_id) {
            continue;
        }
        tx.execute(
            "UPDATE units SET model_id = ?2 WHERE unit_id = ?1",
            params![id, model_id],
        )?;
        record(
            tx,
            MODEL_BOUND,
            actor,
            Some(&batch_id),
            Some(*id),
            Some(place_id),
            None,
            &json!({ "before": before, "after": model_id, "keys": saved }),
            now,
        )?;
    }
    Ok(json!({
        "model_id": model_id,
        "applied_unit_ids": targets,
        "saved_keys": saved,
    }))
}

/// `GET /pc/api/models/{model_id}/keys` → `{keys:[{kind, key}]}`(`kind`·`key` 차례). 없는 모델은 404.
pub async fn model_keys(_g: OfficeGet, State(st): State<St>, Path(raw): Path<String>) -> ApiResult {
    let model_id = path_id(&raw)?;
    let keys = st
        .db
        .read(move |c| {
            if !model_exists(c, model_id)? {
                return Err(ApiError::of(Code::NotFound));
            }
            let mut stmt = c.prepare(
                "SELECT kind, key FROM model_keys WHERE model_id = ?1 AND deleted = 0
                 ORDER BY kind, key",
            )?;
            let rows = stmt.query_map([model_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            Ok(rows.collect::<rusqlite::Result<Vec<(String, String)>>>()?)
        })
        .await?;
    Ok(Out(json!({ "keys": keys_json(&keys) })))
}

/// `POST /pc/api/model-keys` `{kind, key, model_id, rebind}` → `{model_id, saved_keys}` + `model_bound`(폰·묶음
/// 없이).
pub async fn add_model_key(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let kind = match m.get("kind").and_then(Value::as_str) {
        Some(k) if KEY_KINDS.contains(&k) => k.to_string(),
        _ => return Err(bad("kind")),
    };
    let key_value = m.get("key").unwrap_or(&Value::Null);
    let key = if kind == "gtin" {
        match key_value.as_str() {
            Some(k) if k.len() == 13 && k.bytes().all(|b| b.is_ascii_digit()) => k.to_string(),
            _ => return Err(bad("key")),
        }
    } else {
        input::text(key_value, "key", NAME_MAX)?
    };
    let model_id = model_id_of(m.get("model_id"))?;
    let rebind = input::flag(m.get("rebind"), "rebind")?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            if !model_exists(tx, model_id)? {
                return Err(bad("model_id"));
            }
            let before: Option<i64> = tx
                .query_row(
                    "SELECT model_id FROM model_keys WHERE kind = ?1 AND key = ?2 AND deleted = 0",
                    params![kind, key],
                    |r| r.get(0),
                )
                .optional()?;
            let keys = vec![(kind, key)];
            bind_keys(tx, &keys, model_id, rebind, &actor, now)?;
            let saved = keys_json(&keys);
            record(
                tx,
                MODEL_BOUND,
                &actor,
                None,
                None,
                None,
                None,
                &json!({ "before": before, "after": model_id, "keys": saved }),
                now,
            )?;
            Ok(json!({ "model_id": model_id, "saved_keys": saved }))
        })
        .await?;
    Ok(Out(v))
}

/// 모델 하나의 (모델명, 색상).
fn model_names_of(conn: &Connection, model_id: Option<i64>) -> rusqlite::Result<(Value, Value)> {
    let Some(id) = model_id else {
        return Ok((Value::Null, Value::Null));
    };
    let found: Option<(String, String)> = conn
        .query_row(
            "SELECT n.model_name, m.colour FROM models m
             JOIN model_names n ON n.model_name_id = m.model_name_id WHERE m.model_id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(match found {
        Some((name, colour)) => (json!(name), json!(colour)),
        None => (Value::Null, Value::Null),
    })
}

fn place_name(conn: &Connection, place_id: Option<i64>) -> rusqlite::Result<Value> {
    let Some(id) = place_id else {
        return Ok(Value::Null);
    };
    let name: Option<String> = conn
        .query_row("SELECT name FROM places WHERE place_id = ?1", [id], |r| {
            r.get(0)
        })
        .optional()?;
    Ok(json!(name))
}

/// `GET /pc/api/observations`: 관찰 기록 최근 200개, 최근 것부터. `have`는 그 폰의 **지금** 이름·상태·위치예요
/// (폰이 없으면 기록의 값).
pub async fn observations(_g: OfficeGet, State(st): State<St>) -> ApiResult {
    let items = st.db.read(|c| Ok(observation_items(c)?)).await?;
    Ok(Out(json!({ "items": items })))
}

fn observation_items(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    type Row = (
        i64,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<i64>,
        Option<String>,
    );
    let rows: Vec<Row> = {
        let mut stmt = conn.prepare(
            "SELECT event_id, at, batch_id, actor_display, actor_name, place_id, data FROM events
             WHERE kind = ?1 ORDER BY at DESC, event_id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(
            params![OBS_SAME_NUMBER_OTHER_MODEL, OBSERVATIONS_MAX],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut items = Vec::with_capacity(rows.len());
    for (event_id, at, batch_id, display, actor_name, place_id, data) in rows {
        let data: Value = data
            .and_then(|d| serde_json::from_str(&d).ok())
            .unwrap_or(Value::Null);
        let have = &data["have"];
        let unit_id = have["unit_id"].as_i64();
        let now: Option<(Option<i64>, String, i64)> = match unit_id {
            Some(id) => conn
                .query_row(
                    "SELECT model_id, state, place_id FROM units WHERE unit_id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?,
            None => None,
        };
        let (have_model, have_state, have_place) = match now {
            Some((model, state, place)) => (model, json!(state), Some(place)),
            None => (
                have["model_id"].as_i64(),
                have["state"].clone(),
                have["place_id"].as_i64(),
            ),
        };
        let (have_name, have_colour) = model_names_of(conn, have_model)?;
        let incoming = &data["incoming"];
        let incoming_model = incoming["model_id"].as_i64();
        let (in_name, in_colour) = model_names_of(conn, incoming_model)?;
        items.push(json!({
            "event_id": event_id,
            "at": at,
            "via": data["via"],
            "batch_id": batch_id,
            "brand": data["brand"],
            "number": data["number"],
            "have": {
                "unit_id": unit_id,
                "model_id": have_model,
                "model_name": have_name,
                "colour": have_colour,
                "state": have_state,
                "place_name": place_name(conn, have_place)?,
            },
            "incoming": {
                "model_id": incoming_model,
                "model_name": in_name,
                "colour": in_colour,
                "matched_kind": incoming["matched_kind"],
                "keys": incoming["keys"],
            },
            "actor": display.or(actor_name),
            "place_name": place_name(conn, place_id)?,
        }));
    }
    Ok(items)
}
