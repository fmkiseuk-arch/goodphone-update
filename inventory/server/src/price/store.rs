//! 단가표 판 · 설정 저장(판매 ④ 설계 5-3 · 5-4). 판 줄은 지우지 않고 [되돌리기]는 `current`만 옮겨요.

use super::data::{Book, Val};
use crate::error::{clip_field, ApiError, Code};
use crate::limits::{
    NAME_MAX, PRICE_COND_MAX, PRICE_EXTRA_MAX, PRICE_MATCH_MAX, PRICE_NAME_MAX, TEXT_MAX,
};
use crate::slip::body::MONEY_MAX;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

/// 새 판 줄의 올린 파일 정보.
#[derive(Clone, Debug)]
pub struct NewMeta {
    pub by_display: String,
    pub file_name: String,
    pub file_size: i64,
    pub file_sha256: String,
}

fn to_sql<E: std::error::Error + Send + Sync + 'static>(e: E) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(e))
}

fn from_sql<E: std::error::Error + Send + Sync + 'static>(col: usize, e: E) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(col, rusqlite::types::Type::Text, Box::new(e))
}

/// 지역마다 수만: 기종 줄 · 금액 칸 · '재고없음' 칸 · '문의' 칸 · 부가 · 읽지 못한 것.
pub fn summary(book: &Book) -> Value {
    let mut out = Map::new();
    for (key, r) in &book.regions {
        let (mut models, mut cells, mut out_n, mut ask) = (0usize, 0usize, 0usize, 0usize);
        for b in &r.blocks {
            models += b.rows.len();
            for v in b
                .rows
                .iter()
                .flat_map(|p| p.cells.values().flat_map(|m| m.values()))
            {
                match v {
                    Val::Won(_) => cells += 1,
                    Val::Out => out_n += 1,
                    Val::Ask => ask += 1,
                }
            }
        }
        out.insert(
            key.clone(),
            json!({"models": models, "cells": cells, "out": out_n, "ask": ask,
                   "addons": r.addons.len(), "skipped": r.skip_n}),
        );
    }
    Value::Object(out)
}

/// 새 판을 넣고 지금 판으로 삼아요(옛 지금 판 → 0) → 새 번호.
pub fn insert(tx: &Transaction, book: &Book, meta: &NewMeta, now: i64) -> rusqlite::Result<i64> {
    let data = serde_json::to_string(book).map_err(to_sql)?;
    tx.execute("UPDATE price_tables SET current = 0 WHERE current = 1", [])?;
    tx.execute(
        "INSERT INTO price_tables(at, by_display, file_name, file_size, file_sha256, data, summary, current)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)",
        params![
            now,
            meta.by_display,
            meta.file_name,
            meta.file_size,
            meta.file_sha256,
            data,
            summary(book).to_string()
        ],
    )?;
    Ok(tx.last_insert_rowid())
}

/// 지문이 같은 파일로 올린 가장 새 판 `{table_id, at}`(없으면 `None`). 올릴 때 "이미 올린 파일이에요"를 알리는 데 써요.
pub fn same_file(c: &Connection, sha256: &str) -> rusqlite::Result<Option<Value>> {
    c.query_row(
        "SELECT table_id, at FROM price_tables WHERE file_sha256 = ?1 AND deleted = 0
         ORDER BY table_id DESC LIMIT 1",
        [sha256],
        |r| Ok(json!({"table_id": r.get::<_, i64>(0)?, "at": r.get::<_, i64>(1)?})),
    )
    .optional()
}

/// 최근 순 `n`줄: `{table_id, at, by, file_name, file_size, summary, current}`.
pub fn list(c: &Connection, n: usize) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = c.prepare(
        "SELECT table_id, at, by_display, file_name, file_size, summary, current FROM price_tables
         WHERE deleted = 0 ORDER BY table_id DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([n as i64], |r| {
        let summary: String = r.get(5)?;
        Ok(json!({
            "table_id": r.get::<_, i64>(0)?,
            "at": r.get::<_, i64>(1)?,
            "by": r.get::<_, String>(2)?,
            "file_name": r.get::<_, String>(3)?,
            "file_size": r.get::<_, i64>(4)?,
            "summary": serde_json::from_str::<Value>(&summary).unwrap_or(Value::Null),
            "current": r.get::<_, i64>(6)? == 1,
        }))
    })?;
    rows.collect()
}

/// 그 판을 지금 판으로(없으면 404 `not_found`).
pub fn use_table(tx: &Transaction, id: i64) -> Result<(), ApiError> {
    let found = tx
        .query_row(
            "SELECT 1 FROM price_tables WHERE table_id = ?1 AND deleted = 0",
            [id],
            |_| Ok(()),
        )
        .optional()?;
    if found.is_none() {
        return Err(ApiError::of(Code::NotFound));
    }
    tx.execute(
        "UPDATE price_tables SET current = 0 WHERE current = 1 AND table_id <> ?1",
        [id],
    )?;
    tx.execute(
        "UPDATE price_tables SET current = 1 WHERE table_id = ?1 AND current = 0",
        [id],
    )?;
    Ok(())
}

fn book_of(col: usize, data: &str) -> rusqlite::Result<Book> {
    serde_json::from_str(data).map_err(|e| from_sql(col, e))
}

/// 지금 판: (번호, 올린 때, 판).
pub fn current(c: &Connection) -> rusqlite::Result<Option<(i64, i64, Book)>> {
    let row = c
        .query_row(
            "SELECT table_id, at, data FROM price_tables WHERE current = 1 AND deleted = 0",
            [],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
        .optional()?;
    row.map(|(id, at, data)| Ok((id, at, book_of(2, &data)?)))
        .transpose()
}

/// 지금 판 번호만(상담용 받기의 표지 견주기, 판 글은 읽지 않아요).
pub fn current_id(c: &Connection) -> rusqlite::Result<Option<i64>> {
    c.query_row(
        "SELECT table_id FROM price_tables WHERE current = 1 AND deleted = 0",
        [],
        |r| r.get(0),
    )
    .optional()
}

/// 지역마다 읽지 못한 줄 앞 `n`개(올리기 결과 화면).
pub fn skipped_head(book: &Book, n: usize) -> Value {
    let m: Map<String, Value> = book
        .regions
        .iter()
        .map(|(k, r)| {
            (
                k.clone(),
                json!(r.skipped.iter().take(n).collect::<Vec<_>>()),
            )
        })
        .collect();
    Value::Object(m)
}

/// 견주는 열쇠: (지역, 기종 이름, 같은 이름이 나온 차례).
type DiffKey = (String, String, usize);
/// 그 기종의 (통신사, 유형) → 값.
type DiffCells = BTreeMap<(String, String), Val>;

fn keyed(book: &Book) -> BTreeMap<DiffKey, DiffCells> {
    let mut out = BTreeMap::new();
    for (region, r) in &book.regions {
        let mut seen: BTreeMap<&str, usize> = BTreeMap::new();
        for row in r.blocks.iter().flat_map(|b| &b.rows) {
            let mut by_name: BTreeMap<&str, DiffCells> = BTreeMap::new();
            for (car, name) in &row.names {
                let cells = by_name.entry(name.as_str()).or_default();
                for (typ, v) in row.cells.get(car).into_iter().flatten() {
                    cells.insert((car.clone(), typ.clone()), *v);
                }
            }
            for (name, cells) in by_name {
                let k = seen.entry(name).or_insert(0);
                out.insert((region.clone(), name.to_string(), *k), cells);
                *k += 1;
            }
        }
    }
    out
}

fn diff_label((region, name, k): &DiffKey) -> String {
    if *k == 0 {
        format!("{region} · {name}")
    } else {
        format!("{region} · {name} ({}번째)", k + 1)
    }
}

/// 두 판 견주기(올리기 결과 화면): 지역·기종 이름(같은 이름이 여러 블록에 있으면 나온 차례)으로 줄을 맞춰
/// 새 기종 · 빠진 기종(앞 `n`개와 전체 수) · 값이 바뀐 칸 수(한쪽에만 있는 칸도 셈).
pub fn diff(old: &Book, new: &Book, n: usize) -> Value {
    let (o, w) = (keyed(old), keyed(new));
    let only = |a: &BTreeMap<DiffKey, DiffCells>, b: &BTreeMap<DiffKey, DiffCells>| {
        a.keys()
            .filter(|k| !b.contains_key(*k))
            .map(diff_label)
            .collect::<Vec<_>>()
    };
    let (added, removed) = (only(&w, &o), only(&o, &w));
    let changed: usize = w
        .iter()
        .filter_map(|(k, nc)| o.get(k).map(|oc| (oc, nc)))
        .map(|(oc, nc)| {
            let keys: BTreeSet<_> = oc.keys().chain(nc.keys()).collect();
            keys.into_iter()
                .filter(|c| oc.get(*c) != nc.get(*c))
                .count()
        })
        .sum();
    json!({
        "added": added.iter().take(n).collect::<Vec<_>>(),
        "added_n": added.len(),
        "removed": removed.iter().take(n).collect::<Vec<_>>(),
        "removed_n": removed.len(),
        "changed_cells": changed,
    })
}

/// 그 판: (올린 때, 판).
pub fn get(c: &Connection, id: i64) -> rusqlite::Result<Option<(i64, Book)>> {
    let row = c
        .query_row(
            "SELECT at, data FROM price_tables WHERE table_id = ?1 AND deleted = 0",
            [id],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    row.map(|(at, data)| Ok((at, book_of(1, &data)?)))
        .transpose()
}

// ---------- 단가표 설정(설계 5-4) ----------

/// 매장 지역 값(세종은 따로 쓰는 시세표, 사장님 2026-12-19).
pub const REGIONS: [&str; 4] = ["서울", "충청", "세종", "off"];
/// 매장 지역을 정하지 않은 매장의 지역.
pub const REGION_DEFAULT: &str = "서울";
const CARS: [&str; 3] = ["SK", "KT", "LG"];
/// 공통 조건의 통신사: 빈 글은 모든 통신사.
const CARS_ANY: [&str; 4] = ["", "SK", "KT", "LG"];
const TYPS: [&str; 3] = ["mnp", "chg", "all"];

/// 기종 맞추기 짝: 상담 단말 이름 → 단가표 기종 이름.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Match {
    pub dev: String,
    pub name: String,
}

/// 추가 조건 줄: (통신사, 대리점, 단가표 기종 이름, 유형, 요금제 월정액) → 추가금(원).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Extra {
    pub car: String,
    pub agency: String,
    pub name: String,
    pub typ: String,
    pub fee: i64,
    pub add: i64,
    #[serde(default)]
    pub memo: String,
}

/// 공통 조건 줄(사장님 2026-12-19): 할부 개통 · 결합 미가입 · 역외 차감 · 기변 1년 미만 차감처럼 판매사가
/// 상담에서 체크하면 받을 금액에 더해요(빼 줄 금액은 -). 통신사·대리점이 빈 글이면 모두에 맞아요.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cond {
    pub name: String,
    #[serde(default)]
    pub car: String,
    #[serde(default)]
    pub agency: String,
    pub typ: String,
    pub add: i64,
    #[serde(default)]
    pub memo: String,
}

/// 단가표 설정 한 덩어리. `v`는 판 번호(처음 0).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Conf {
    #[serde(default)]
    pub v: i64,
    pub store_region: BTreeMap<String, String>,
    pub matches: Vec<Match>,
    pub extra: Vec<Extra>,
    #[serde(default)]
    pub conds: Vec<Cond>,
}

impl Conf {
    /// 매장의 지역(정하지 않았으면 서울).
    pub fn region_of(&self, place_id: i64) -> &str {
        self.store_region
            .get(&place_id.to_string())
            .map(String::as_str)
            .unwrap_or(REGION_DEFAULT)
    }
}

/// 저장한 설정(줄이 없으면 `v: 0`, 빈 값).
pub fn conf_get(c: &Connection) -> rusqlite::Result<Conf> {
    let row = c
        .query_row(
            "SELECT v, body FROM price_conf WHERE id = 1 AND deleted = 0",
            [],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    let Some((v, body)) = row else {
        return Ok(Conf::default());
    };
    let mut conf: Conf = serde_json::from_str(&body).map_err(|e| from_sql(1, e))?;
    conf.v = v;
    Ok(conf)
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(&clip_field(field))
}

/// 객체이고 받는 칸만 있는지. 모르는 칸은 `<field>.<칸>`(맨 위 `body`는 칸 이름만).
fn entry<'a>(
    v: &'a Value,
    field: &str,
    allowed: &[&str],
) -> Result<&'a Map<String, Value>, ApiError> {
    let m = v.as_object().ok_or_else(|| bad(field))?;
    match m.keys().find(|k| !allowed.contains(&k.as_str())) {
        Some(k) if field == "body" => Err(bad(k)),
        Some(k) => Err(bad(&format!("{field}.{k}"))),
        None => Ok(m),
    }
}

/// 글: 앞뒤 빈칸을 빼고 `max`자까지, 제어 글자 없음. `need`면 빈 글 안 돼요.
fn text(
    m: &Map<String, Value>,
    key: &str,
    at: &str,
    max: usize,
    need: bool,
) -> Result<String, ApiError> {
    let field = format!("{at}.{key}");
    let s = match m.get(key) {
        None if !need => return Ok(String::new()),
        None => return Err(bad(&field)),
        Some(v) => v.as_str().ok_or_else(|| bad(&field))?.trim(),
    };
    if (need && s.is_empty()) || s.chars().count() > max || s.chars().any(char::is_control) {
        return Err(bad(&field));
    }
    Ok(s.to_string())
}

fn one_of(m: &Map<String, Value>, key: &str, at: &str, set: &[&str]) -> Result<String, ApiError> {
    m.get(key)
        .and_then(Value::as_str)
        .filter(|s| set.contains(s))
        .map(str::to_string)
        .ok_or_else(|| bad(&format!("{at}.{key}")))
}

fn money(m: &Map<String, Value>, key: &str, at: &str, min: i64) -> Result<i64, ApiError> {
    m.get(key)
        .and_then(Value::as_i64)
        .filter(|x| (min..=MONEY_MAX).contains(x))
        .ok_or_else(|| bad(&format!("{at}.{key}")))
}

/// 몸 `{v, store_region, matches, extra, conds}`(통째로 바꿔요)을 검사하고 저장 → (앞, 뒤). `v`가 지금 판 번호와
/// 다르면 409 `price_conf_changed`. 틀리면 아무것도 쓰지 않아요.
pub fn conf_put(
    tx: &Transaction,
    body: &Value,
    by: &str,
    now: i64,
) -> Result<(Conf, Conf), ApiError> {
    let m = entry(
        body,
        "body",
        &["v", "store_region", "matches", "extra", "conds"],
    )?;
    let v = m.get("v").and_then(Value::as_i64).ok_or_else(|| bad("v"))?;
    let need = |k: &str| m.get(k).ok_or_else(|| bad(k));
    let places: BTreeSet<String> = {
        let mut stmt =
            tx.prepare("SELECT place_id FROM places WHERE active = 1 AND deleted = 0")?;
        let ids = stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .map(|x| x.map(|id| id.to_string()))
            .collect::<rusqlite::Result<_>>()?;
        ids
    };
    let mut store_region = BTreeMap::new();
    let sr = need("store_region")?
        .as_object()
        .ok_or_else(|| bad("store_region"))?;
    for (k, val) in sr {
        let region = val
            .as_str()
            .filter(|s| REGIONS.contains(s))
            .filter(|_| places.contains(k))
            .ok_or_else(|| bad(&format!("store_region.{k}")))?;
        store_region.insert(k.clone(), region.to_string());
    }
    let list = need("matches")?.as_array().ok_or_else(|| bad("matches"))?;
    if list.len() > PRICE_MATCH_MAX {
        return Err(bad("matches"));
    }
    let mut matches = Vec::with_capacity(list.len());
    for (i, e) in list.iter().enumerate() {
        let at = format!("matches.{i}");
        let e = entry(e, &at, &["dev", "name"])?;
        let dev = text(e, "dev", &at, PRICE_NAME_MAX, true)?;
        let name = text(e, "name", &at, PRICE_NAME_MAX, true)?;
        if matches.iter().any(|x: &Match| x.dev == dev) {
            return Err(bad(&format!("{at}.dev")));
        }
        matches.push(Match { dev, name });
    }
    let list = need("extra")?.as_array().ok_or_else(|| bad("extra"))?;
    if list.len() > PRICE_EXTRA_MAX {
        return Err(bad("extra"));
    }
    let mut extra = Vec::with_capacity(list.len());
    for (i, e) in list.iter().enumerate() {
        let at = format!("extra.{i}");
        let e = entry(
            e,
            &at,
            &["car", "agency", "name", "typ", "fee", "add", "memo"],
        )?;
        extra.push(Extra {
            car: one_of(e, "car", &at, &CARS)?,
            agency: text(e, "agency", &at, NAME_MAX, true)?,
            name: text(e, "name", &at, PRICE_NAME_MAX, true)?,
            typ: one_of(e, "typ", &at, &TYPS)?,
            // 월정액은 원 단위예요: 77처럼 만원으로 적은 값은 요금제와 영영 맞지 않아서 받지 않아요(1,000원부터).
            fee: money(e, "fee", &at, 1000)?,
            add: money(e, "add", &at, -MONEY_MAX)?,
            memo: text(e, "memo", &at, TEXT_MAX, false)?,
        });
    }
    let list = need("conds")?.as_array().ok_or_else(|| bad("conds"))?;
    if list.len() > PRICE_COND_MAX {
        return Err(bad("conds"));
    }
    let mut conds: Vec<Cond> = Vec::with_capacity(list.len());
    for (i, e) in list.iter().enumerate() {
        let at = format!("conds.{i}");
        let e = entry(e, &at, &["name", "car", "agency", "typ", "add", "memo"])?;
        let c = Cond {
            name: text(e, "name", &at, PRICE_NAME_MAX, true)?,
            car: match e.get("car") {
                None => String::new(),
                Some(_) => one_of(e, "car", &at, &CARS_ANY)?,
            },
            agency: text(e, "agency", &at, NAME_MAX, false)?,
            typ: one_of(e, "typ", &at, &TYPS)?,
            add: money(e, "add", &at, -MONEY_MAX)?,
            memo: text(e, "memo", &at, TEXT_MAX, false)?,
        };
        if conds
            .iter()
            .any(|x| (&x.name, &x.car, &x.agency) == (&c.name, &c.car, &c.agency))
        {
            return Err(bad(&format!("{at}.name")));
        }
        conds.push(c);
    }
    let before = conf_get(tx)?;
    if v != before.v {
        return Err(ApiError::of(Code::PriceConfChanged));
    }
    let after = Conf {
        v: before.v + 1,
        store_region,
        matches,
        extra,
        conds,
    };
    let saved = json!({"store_region": after.store_region, "matches": after.matches,
                       "extra": after.extra, "conds": after.conds});
    tx.execute(
        "INSERT INTO price_conf(id, v, body, by_display, at) VALUES (1, ?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET v = excluded.v, body = excluded.body,
           by_display = excluded.by_display, at = excluded.at",
        params![after.v, saved.to_string(), by, now],
    )?;
    Ok((before, after))
}
