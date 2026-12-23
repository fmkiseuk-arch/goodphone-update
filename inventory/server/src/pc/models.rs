//! PC 모델 표(약속 2-7, 2-12, 설계 6-3·7): 찾기, 모델명 만들기·고치기, 색상 더하기·고치기, 여러 줄 붙여넣기, 출고가
//! 채우기. 바꾸는 일은 모두 같은 트랜잭션에서 기록(`settings_changed`·`price_set`·`cost_set`)을 남겨요.

use super::gate::{pass, path_id, write_ok, OfficeGet, OfficeRead, OfficeWrite};
use super::input::{self, Patch};
use super::record::{record, setting};
use crate::error::{ApiError, Code};
use crate::events::{Actor, COST_SET, PRICE_SET};
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::limits::{DRAIN_MAX, MONEY_MAX, NAME_MAX, NAME_TEXT_MAX, UNITS_MAX};
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

/// 새 모델명의 기본 종류.
const DEFAULT_KIND: &str = "휴대폰";
/// `PATCH /model-names/{id}`가 받는 칸.
const NAME_FIELDS: [&str; 5] = [
    "model_name",
    "pet_name",
    "capacity",
    "kind",
    "release_price",
];

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

fn duplicate(field: &str) -> ApiError {
    ApiError::of(Code::Duplicate).field(field)
}

/// 모델명 줄 `{model_name_id, model_name, pet_name, capacity, kind, release_price, colours:[{model_id, colour}]}`
/// (색상은 `colour` 차례). 없으면 `None`.
pub fn name_row(conn: &Connection, model_name_id: i64) -> rusqlite::Result<Option<Value>> {
    let row = conn
        .query_row(
            "SELECT model_name_id, model_name, pet_name, capacity, kind, release_price
             FROM model_names WHERE model_name_id = ?1 AND deleted = 0",
            [model_name_id],
            |r| {
                Ok(json!({
                    "model_name_id": r.get::<_, i64>(0)?,
                    "model_name": r.get::<_, String>(1)?,
                    "pet_name": r.get::<_, Option<String>>(2)?,
                    "capacity": r.get::<_, Option<String>>(3)?,
                    "kind": r.get::<_, String>(4)?,
                    "release_price": r.get::<_, Option<i64>>(5)?,
                }))
            },
        )
        .optional()?;
    let Some(mut row) = row else {
        return Ok(None);
    };
    let colours: Vec<Value> = {
        let mut stmt = conn.prepare(
            "SELECT model_id, colour FROM models WHERE model_name_id = ?1 AND deleted = 0
             ORDER BY colour",
        )?;
        let rows = stmt.query_map([model_name_id], |r| {
            Ok(json!({ "model_id": r.get::<_, i64>(0)?, "colour": r.get::<_, String>(1)? }))
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    row["colours"] = Value::Array(colours);
    Ok(Some(row))
}

/// 출고가를 채울 수 있는 폰 수: 그 모델명의 모델이고, 반려가 아니고, 입고가가 없고, 시험이 아니고, 묶음 거래처가
/// `release_price`인 폰.
pub fn cost_wait_fill(conn: &Connection, model_name_id: i64) -> rusqlite::Result<i64> {
    conn.query_row(
        &format!("SELECT COUNT(*) {FILL_FROM}"),
        [model_name_id],
        |r| r.get(0),
    )
}

/// `cost_wait_fill`과 `fill-cost`가 같이 쓰는 폰 고르기.
const FILL_FROM: &str = "
    FROM units u
    JOIN models m ON m.model_id = u.model_id
    JOIN batches b ON b.batch_id = u.batch_id
    JOIN suppliers s ON s.supplier_id = b.supplier_id
    WHERE m.model_name_id = ?1 AND u.state <> 'rejected' AND u.cost IS NULL AND u.test = 0
      AND u.deleted = 0 AND s.cost_rule = 'release_price'";

/// `GET /pc/api/models?q=`: `q`가 없거나 비었으면 전부, 아니면 `q`의 낱말이 모두 모델명·펫네임·용량·색상
/// 어딘가에 든 모델명 줄(`model_name` 차례, `search`).
pub async fn list(
    _g: OfficeGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let Ok(Query(mut q)) = query else {
        return Err(bad("q"));
    };
    let q = q.remove("q").unwrap_or_default().trim().to_string();
    let rows = st.db.read(move |c| Ok(search(c, &q)?)).await?;
    Ok(Out(json!({ "model_names": rows })))
}

/// `LIKE`의 `%`·`_`·`\` 앞에 `\`를 붙여요.
fn like_escape(q: &str) -> String {
    let mut out = String::with_capacity(q.len());
    for c in q.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// 모델 찾기에서 보는 낱말 수(앞에서부터, 화면 U3).
const SEARCH_WORDS: usize = 8;

/// 찾는 글의 낱말들을 `LIKE`에 넣을 모양으로. 이름보다 긴 낱말은 어차피 없는 이름이라 잘라요(아주 긴 글은 SQLite가 안 받아요).
pub fn search_words(q: &str) -> Vec<String> {
    q.split_whitespace()
        .take(SEARCH_WORDS)
        .map(|w| like_escape(&w.chars().take(NAME_TEXT_MAX).collect::<String>()))
        .collect()
}

/// `q`를 빈칸으로 나눈 낱말(앞 `SEARCH_WORDS`개)이 모두 모델명·펫네임·용량·(어느) 색상 가운데 하나에 든
/// 모델명 줄. 낱말이 없으면 전부예요.
fn search(conn: &Connection, q: &str) -> rusqlite::Result<Vec<Value>> {
    let words = search_words(q);
    let mut sql = String::from("SELECT n.model_name_id FROM model_names n WHERE n.deleted = 0");
    for _ in &words {
        sql.push_str(
            " AND (n.model_name LIKE '%' || ? || '%' ESCAPE '\\'
               OR n.pet_name LIKE '%' || ? || '%' ESCAPE '\\'
               OR n.capacity LIKE '%' || ? || '%' ESCAPE '\\'
               OR EXISTS(SELECT 1 FROM models m WHERE m.model_name_id = n.model_name_id
                         AND m.deleted = 0 AND m.colour LIKE '%' || ? || '%' ESCAPE '\\'))",
        );
    }
    sql.push_str(" ORDER BY n.model_name");
    let args: Vec<&String> = words.iter().flat_map(|w| [w, w, w, w]).collect();
    let ids: Vec<i64> = {
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params_from_iter(args), |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(row) = name_row(conn, id)? {
            out.push(row);
        }
    }
    Ok(out)
}

/// 고르지 않아도 되는 글 칸(없음·`null` = `None`, 값이면 1~60자).
fn optional_text(m: &Map<String, Value>, field: &str) -> Result<Option<String>, ApiError> {
    match input::patch_text(m, field, NAME_MAX, true)? {
        Patch::Set(s) => Ok(Some(s)),
        Patch::Keep | Patch::Clear => Ok(None),
    }
}

/// 꼭 있어야 하는 글 칸(1~60자).
fn required_text(m: &Map<String, Value>, field: &str) -> Result<String, ApiError> {
    input::text(m.get(field).unwrap_or(&Value::Null), field, NAME_MAX)
}

/// 그 이름의 모델명 줄이 있는지(지운 줄도 이름은 차지해요).
fn name_taken(conn: &Connection, model_name: &str, except: Option<i64>) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM model_names WHERE model_name = ?1
                       AND (?2 IS NULL OR model_name_id <> ?2))",
        params![model_name, except],
        |r| r.get(0),
    )
}

fn price_set(
    tx: &Transaction,
    actor: &Actor,
    model_name_id: i64,
    before: Option<i64>,
    after: Option<i64>,
    now: i64,
) -> rusqlite::Result<()> {
    record(
        tx,
        PRICE_SET,
        actor,
        None,
        None,
        None,
        None,
        &json!({ "model_name_id": model_name_id, "before": before, "after": after }),
        now,
    )
}

/// 새 모델명 줄을 넣고(`settings_changed`, 출고가가 있으면 `price_set`) 번호를 돌려줘요.
#[allow(clippy::too_many_arguments)]
fn insert_name(
    tx: &Transaction,
    actor: &Actor,
    model_name: &str,
    pet_name: Option<&str>,
    capacity: Option<&str>,
    kind: &str,
    release_price: Option<i64>,
    now: i64,
) -> Result<i64, ApiError> {
    tx.execute(
        "INSERT INTO model_names(model_name, pet_name, capacity, kind, release_price)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![model_name, pet_name, capacity, kind, release_price],
    )?;
    let id = tx.last_insert_rowid();
    let row = json!({
        "model_name_id": id,
        "model_name": model_name,
        "pet_name": pet_name,
        "capacity": capacity,
        "kind": kind,
        "release_price": release_price,
    });
    setting(
        tx,
        actor,
        "model_name",
        json!(id),
        None,
        Value::Null,
        row,
        now,
    )?;
    if release_price.is_some() {
        price_set(tx, actor, id, None, release_price, now)?;
    }
    Ok(id)
}

/// 색상 하나를 넣고(`settings_changed`) 그 모델 번호를 돌려줘요.
fn insert_colour(
    tx: &Transaction,
    actor: &Actor,
    model_name_id: i64,
    colour: &str,
    now: i64,
) -> Result<i64, ApiError> {
    tx.execute(
        "INSERT INTO models(model_name_id, colour) VALUES (?1, ?2)",
        params![model_name_id, colour],
    )?;
    let id = tx.last_insert_rowid();
    let row = json!({ "model_id": id, "model_name_id": model_name_id, "colour": colour });
    setting(tx, actor, "model", json!(id), None, Value::Null, row, now)?;
    Ok(id)
}

/// `POST /pc/api/model-names` → 모델명 줄(출고가를 넣었으면 `cost_wait_fill`을 더해요).
pub async fn create_name(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let model_name = required_text(m, "model_name")?;
    let kind = required_text(m, "kind")?;
    let pet_name = optional_text(m, "pet_name")?;
    let capacity = optional_text(m, "capacity")?;
    let release_price = match input::patch_money(m, "release_price", true)? {
        Patch::Set(n) => Some(n),
        Patch::Keep | Patch::Clear => None,
    };
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            if name_taken(tx, &model_name, None)? {
                return Err(duplicate("model_name"));
            }
            let id = insert_name(
                tx,
                &actor,
                &model_name,
                pet_name.as_deref(),
                capacity.as_deref(),
                &kind,
                release_price,
                now,
            )?;
            let mut row = name_row(tx, id)?.ok_or_else(|| ApiError::of(Code::Internal))?;
            if release_price.is_some() {
                row["cost_wait_fill"] = json!(cost_wait_fill(tx, id)?);
            }
            Ok(row)
        })
        .await?;
    Ok(Out(v))
}

/// `PATCH /pc/api/model-names/{model_name_id}` → 모델명 줄(본문에 `release_price`가 있었으면 `cost_wait_fill`).
pub async fn patch_name(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &NAME_FIELDS)?;
    let model_name = input::patch_text(m, "model_name", NAME_MAX, false)?;
    let kind = input::patch_text(m, "kind", NAME_MAX, false)?;
    let pet_name = input::patch_text(m, "pet_name", NAME_MAX, true)?;
    let capacity = input::patch_text(m, "capacity", NAME_MAX, true)?;
    let release_price = input::patch_money(m, "release_price", true)?;
    let price_asked = m.contains_key("release_price");
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            let cur = name_row(tx, id)?.ok_or_else(|| ApiError::of(Code::NotFound))?;
            if let Patch::Set(name) = &model_name {
                if cur["model_name"] != json!(name) && name_taken(tx, name, Some(id))? {
                    return Err(duplicate("model_name"));
                }
            }
            let texts = [
                ("model_name", model_name),
                ("kind", kind),
                ("pet_name", pet_name),
                ("capacity", capacity),
            ];
            for (field, p) in texts {
                let after = match p {
                    Patch::Keep => continue,
                    Patch::Clear => Value::Null,
                    Patch::Set(s) => json!(s),
                };
                if cur[field] == after {
                    continue;
                }
                let sql = format!("UPDATE model_names SET {field} = ?2 WHERE model_name_id = ?1");
                tx.execute(&sql, params![id, after.as_str()])?;
                setting(
                    tx,
                    &actor,
                    "model_name",
                    json!(id),
                    Some(field),
                    cur[field].clone(),
                    after,
                    now,
                )?;
            }
            let price_after = match release_price {
                Patch::Keep => None,
                Patch::Clear => Some(None),
                Patch::Set(n) => Some(Some(n)),
            };
            if let Some(after) = price_after {
                let before = cur["release_price"].as_i64();
                if before != after {
                    tx.execute(
                        "UPDATE model_names SET release_price = ?2 WHERE model_name_id = ?1",
                        params![id, after],
                    )?;
                    price_set(tx, &actor, id, before, after, now)?;
                }
            }
            let mut row = name_row(tx, id)?.ok_or_else(|| ApiError::of(Code::Internal))?;
            if price_asked {
                row["cost_wait_fill"] = json!(cost_wait_fill(tx, id)?);
            }
            Ok(row)
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/model-names/{id}/fill-cost`(본문은 읽어 버려요): 출고가가 없으면 409 `bad_state`. 채울 수 있는
/// 폰마다 입고가 = 출고가(`cost_auto = 1`, `cost_set`) → `{updated}`.
pub async fn fill_cost(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    drain(body, DRAIN_MAX).await;
    let id = path_id(&raw)?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let updated = st
        .db
        .write(move |tx| {
            let price: Option<Option<i64>> = tx
                .query_row(
                    "SELECT release_price FROM model_names WHERE model_name_id = ?1 AND deleted = 0",
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            let price = price
                .ok_or_else(|| ApiError::of(Code::NotFound))?
                .ok_or_else(|| ApiError::of(Code::BadState))?;
            let picked: Vec<(i64, String, i64)> = {
                let mut stmt = tx.prepare(&format!(
                    "SELECT u.unit_id, u.batch_id, u.place_id {FILL_FROM} ORDER BY u.unit_id"
                ))?;
                let rows = stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            for (unit_id, batch_id, place_id) in &picked {
                tx.execute(
                    "UPDATE units SET cost = ?2, cost_auto = 1 WHERE unit_id = ?1",
                    params![unit_id, price],
                )?;
                record(
                    tx,
                    COST_SET,
                    &actor,
                    Some(batch_id),
                    Some(*unit_id),
                    Some(*place_id),
                    None,
                    &json!({ "before": null, "after": price, "auto": true }),
                    now,
                )?;
            }
            Ok(picked.len())
        })
        .await?;
    Ok(Out(json!({ "updated": updated })))
}

/// `POST /pc/api/models` `{model_name_id, colour}` → `{model_id, model_name_id, colour}`.
pub async fn add_colour(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let name_id = match m.get("model_name_id").and_then(Value::as_i64) {
        Some(id) if id >= 1 => id,
        _ => return Err(bad("model_name_id")),
    };
    let colour = required_text(m, "colour")?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            if name_row(tx, name_id)?.is_none() {
                return Err(bad("model_name_id"));
            }
            let taken: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM models WHERE model_name_id = ?1 AND colour = ?2)",
                params![name_id, colour],
                |r| r.get(0),
            )?;
            if taken {
                return Err(duplicate("colour"));
            }
            let id = insert_colour(tx, &actor, name_id, &colour, now)?;
            Ok(json!({ "model_id": id, "model_name_id": name_id, "colour": colour }))
        })
        .await?;
    Ok(Out(v))
}

/// `PATCH /pc/api/models/{model_id}` `{colour}` → `{model_id, model_name_id, colour}`. 잘못 적은 색상 글을 고쳐요
/// (점검 CRITIC-1). 모델 번호는 그대로라 그 모델이 붙은 폰·열쇠는 건드리지 않아요. 같은 모델명에 이미 있는
/// 색상이면 `duplicate`, 같은 글이면 그대로 두고 기록도 남기지 않아요.
pub async fn rename_colour(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &["colour"])?;
    let colour = required_text(m, "colour")?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            let cur: Option<(i64, String)> = tx
                .query_row(
                    "SELECT m.model_name_id, m.colour FROM models m
                     JOIN model_names n ON n.model_name_id = m.model_name_id
                     WHERE m.model_id = ?1 AND m.deleted = 0 AND n.deleted = 0",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let (name_id, before) = cur.ok_or_else(|| ApiError::of(Code::NotFound))?;
            if before != colour {
                let taken: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM models WHERE model_name_id = ?1 AND colour = ?2)",
                    params![name_id, colour],
                    |r| r.get(0),
                )?;
                if taken {
                    return Err(duplicate("colour"));
                }
                tx.execute(
                    "UPDATE models SET colour = ?2 WHERE model_id = ?1",
                    params![id, colour],
                )?;
                setting(
                    tx,
                    &actor,
                    "model",
                    json!(id),
                    Some("colour"),
                    json!(before),
                    json!(colour),
                    now,
                )?;
            }
            Ok(json!({ "model_id": id, "model_name_id": name_id, "colour": colour }))
        })
        .await?;
    Ok(Out(v))
}

/// 붙여넣기의 읽은 줄 하나(`line`은 원래 줄 차례, 1부터).
pub struct ImportLine {
    pub line: usize,
    pub model_name: String,
    pub pet_name: Option<String>,
    pub colour: Option<String>,
    pub price: Option<i64>,
}

/// 출고가 칸: 쉼표·빈칸·앞의 `₩`(`￦`)·끝의 `원`을 빼고 숫자여야 해요. 빈 칸은 `None`.
fn import_price(cell: &str) -> Result<Option<i64>, &'static str> {
    let s: String = cell
        .chars()
        .filter(|c| *c != ',' && !c.is_whitespace())
        .collect();
    let s = s.strip_prefix(['₩', '￦']).unwrap_or(&s);
    let s = s.strip_suffix('원').unwrap_or(s);
    if s.is_empty() {
        return Ok(None);
    }
    if !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err("출고가가 숫자가 아니에요");
    }
    match s.parse::<i64>() {
        Ok(n) if n <= MONEY_MAX => Ok(Some(n)),
        _ => Err("출고가가 너무 커요"),
    }
}

/// 한 줄 읽기. 탭이 있으면(엑셀에서 복사한 줄) 탭으로, 없으면 `|`로 나눠요. 머리줄이면 `Ok(None)`.
fn import_line(line: usize, text: &str) -> Result<Option<ImportLine>, &'static str> {
    let sep = if text.contains('\t') { '\t' } else { '|' };
    let cells: Vec<&str> = text.split(sep).map(str::trim).collect();
    if cells.len() > 4 {
        return Err("칸이 너무 많아요");
    }
    if cells.iter().any(|c| c.chars().any(char::is_control)) {
        return Err("제어 글자가 있어요");
    }
    let cell = |i: usize| cells.get(i).copied().unwrap_or("");
    if cell(0) == "모델명" && cell(3) == "출고가" {
        return Ok(None);
    }
    let model_name = cell(0);
    if model_name.is_empty() {
        return Err("모델명이 없어요");
    }
    if model_name.chars().count() > NAME_MAX {
        return Err("모델명이 너무 길어요");
    }
    if cell(1).chars().count() > NAME_MAX || cell(2).chars().count() > NAME_MAX {
        return Err("펫네임이나 색상이 너무 길어요");
    }
    let some = |s: &str| (!s.is_empty()).then(|| s.to_string());
    Ok(Some(ImportLine {
        line,
        model_name: model_name.to_string(),
        pet_name: some(cell(1)),
        colour: some(cell(2)),
        price: import_price(cell(3))?,
    }))
}

/// 붙여넣은 글 → (읽은 줄, `bad[{line, why}]`). `\n`으로 나누고 끝의 `\r`을 빼요. 빈 줄은 건너뛰고(줄 번호는
/// 원래 차례), 빈 줄이 아닌 줄이 500을 넘으면 400 `field: "text"`.
pub fn parse_import(text: &str) -> Result<(Vec<ImportLine>, Vec<Value>), ApiError> {
    let rows: Vec<(usize, &str)> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(i, l)| (i + 1, l))
        .collect();
    if rows.len() > UNITS_MAX {
        return Err(bad("text"));
    }
    let mut lines = Vec::new();
    let mut bad_lines = Vec::new();
    for (n, l) in rows {
        match import_line(n, l) {
            Ok(Some(line)) => lines.push(line),
            Ok(None) => {}
            Err(why) => bad_lines.push(json!({ "line": n, "why": why })),
        }
    }
    Ok((lines, bad_lines))
}

/// 붙여넣기로 생길 모델명 하나의 모습(앞 줄의 결과를 뒤 줄이 봐요).
struct NameState {
    /// `None` = 이번에 새로 생겨요.
    id: Option<i64>,
    model_name: String,
    pet0: Option<String>,
    price0: Option<i64>,
    pet: Option<String>,
    price: Option<i64>,
    colours: Vec<String>,
    new_colours: Vec<String>,
}

/// 붙여넣기 계산: 모델명들(처음 나온 차례)과 수.
struct Plan {
    names: Vec<NameState>,
    add_names: i64,
    add_colours: i64,
    same: i64,
}

impl Plan {
    /// 펫네임이나 출고가가 바뀔 기존 모델명 줄 수.
    fn change(&self) -> i64 {
        self.names
            .iter()
            .filter(|n| n.id.is_some() && (n.pet != n.pet0 || n.price != n.price0))
            .count() as i64
    }
}

fn load_name(conn: &Connection, model_name: &str) -> rusqlite::Result<NameState> {
    let found: Option<(i64, Option<String>, Option<i64>)> = conn
        .query_row(
            "SELECT model_name_id, pet_name, release_price FROM model_names WHERE model_name = ?1",
            [model_name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((id, pet, price)) = found else {
        return Ok(NameState {
            id: None,
            model_name: model_name.to_string(),
            pet0: None,
            price0: None,
            pet: None,
            price: None,
            colours: Vec::new(),
            new_colours: Vec::new(),
        });
    };
    let colours: Vec<String> = {
        let mut stmt = conn.prepare("SELECT colour FROM models WHERE model_name_id = ?1")?;
        let rows = stmt.query_map([id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    Ok(NameState {
        id: Some(id),
        model_name: model_name.to_string(),
        pet0: pet.clone(),
        price0: price,
        pet,
        price,
        colours,
        new_colours: Vec::new(),
    })
}

/// 미리 보기와 넣기가 같이 쓰는 계산(지금 DB를 읽기만 해요).
fn plan(conn: &Connection, lines: &[ImportLine]) -> rusqlite::Result<Plan> {
    let mut plan = Plan {
        names: Vec::new(),
        add_names: 0,
        add_colours: 0,
        same: 0,
    };
    for line in lines {
        let mut did = false;
        let at = match plan
            .names
            .iter()
            .position(|n| n.model_name == line.model_name)
        {
            Some(i) => i,
            None => {
                let n = load_name(conn, &line.model_name)?;
                if n.id.is_none() {
                    plan.add_names += 1;
                    did = true;
                }
                plan.names.push(n);
                plan.names.len() - 1
            }
        };
        let n = &mut plan.names[at];
        if let Some(pet) = &line.pet_name {
            if n.pet.as_ref() != Some(pet) {
                n.pet = Some(pet.clone());
                did = true;
            }
        }
        if let Some(price) = line.price {
            if n.price != Some(price) {
                n.price = Some(price);
                did = true;
            }
        }
        if let Some(colour) = &line.colour {
            if !n.colours.contains(colour) {
                n.colours.push(colour.clone());
                n.new_colours.push(colour.clone());
                plan.add_colours += 1;
                did = true;
            }
        }
        if !did {
            plan.same += 1;
        }
    }
    Ok(plan)
}

/// 계산을 넣어요(같은 트랜잭션에서 계산한 것이어야 해요).
fn apply_plan(tx: &Transaction, plan: &Plan, actor: &Actor, now: i64) -> Result<(), ApiError> {
    for n in &plan.names {
        let id = match n.id {
            None => insert_name(
                tx,
                actor,
                &n.model_name,
                n.pet.as_deref(),
                None,
                DEFAULT_KIND,
                n.price,
                now,
            )?,
            Some(id) => {
                if n.pet != n.pet0 {
                    tx.execute(
                        "UPDATE model_names SET pet_name = ?2 WHERE model_name_id = ?1",
                        params![id, n.pet],
                    )?;
                    setting(
                        tx,
                        actor,
                        "model_name",
                        json!(id),
                        Some("pet_name"),
                        json!(n.pet0),
                        json!(n.pet),
                        now,
                    )?;
                }
                if n.price != n.price0 {
                    tx.execute(
                        "UPDATE model_names SET release_price = ?2 WHERE model_name_id = ?1",
                        params![id, n.price],
                    )?;
                    price_set(tx, actor, id, n.price0, n.price, now)?;
                }
                id
            }
        };
        for colour in &n.new_colours {
            insert_colour(tx, actor, id, colour, now)?;
        }
    }
    Ok(())
}

/// `POST /pc/api/models/import` `{text, apply}`: 미리 보기(쓰기 멈춤에도 돼요) 또는 넣기 →
/// `{applied, add_names, add_colours, change, same, bad}`.
pub async fn import(
    g: Result<OfficeRead, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let text = m
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("text"))?;
    let apply = input::flag(m.get("apply"), "apply")?;
    let (lines, bad_lines) = parse_import(text)?;
    if apply {
        write_ok(&st)?;
    }
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let counts = if apply {
        st.db
            .write(move |tx| {
                let p = plan(tx, &lines)?;
                apply_plan(tx, &p, &actor, now)?;
                Ok((p.add_names, p.add_colours, p.change(), p.same))
            })
            .await?
    } else {
        st.db
            .read(move |c| {
                let p = plan(c, &lines)?;
                Ok((p.add_names, p.add_colours, p.change(), p.same))
            })
            .await?
    };
    let (add_names, add_colours, change, same) = counts;
    Ok(Out(json!({
        "applied": apply,
        "add_names": add_names,
        "add_colours": add_colours,
        "change": change,
        "same": same,
        "bad": bad_lines,
    })))
}
