//! 서식지 표 읽기·쓰기(약속 1-10)와 지금 위치표 기억.

use super::kit::{self, KitInfo};
use crate::error::{ApiError, Code};
use crate::limits::{FORMS_CONF_NAME_MAX, FORMS_CONF_PHONE_MAX};
use crate::slip::names;
use crate::St;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, PoisonError};

/// `forms_kit` 한 줄.
#[derive(Debug, Clone)]
pub struct KitRow {
    pub v: String,
    pub body: String,
    pub docs: i64,
    pub pages: i64,
    pub bgs: i64,
    pub by_name: String,
    pub at: i64,
    pub chg: i64,
}

/// 위치표 글 표지(넣은 때 `at`와 바뀜 번호 `chg`): 같은 판(`v`)으로 다시 넣어도 달라져요. PC는 `have`로 보내요.
pub fn kit_tag(at: i64, chg: i64) -> String {
    format!("{chg}-{at}")
}

/// 위치표를 통째로 바꿔요(줄은 늘 `id = 1` 하나).
pub fn kit_put(
    tx: &Transaction,
    text: &str,
    info: &KitInfo,
    by: &str,
    now: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO forms_kit(id, v, body, docs, pages, bgs, by_name, at)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET v = excluded.v, body = excluded.body, docs = excluded.docs,
           pages = excluded.pages, bgs = excluded.bgs, by_name = excluded.by_name, at = excluded.at",
        params![
            info.v,
            text,
            info.docs as i64,
            info.pages as i64,
            info.bgs.len() as i64,
            by,
            now
        ],
    )?;
    Ok(())
}

/// 지금 위치표 줄(없으면 `None`).
pub fn kit_row(c: &Connection) -> rusqlite::Result<Option<KitRow>> {
    c.query_row(
        "SELECT v, body, docs, pages, bgs, by_name, at, chg FROM forms_kit WHERE id = 1",
        [],
        |r| {
            Ok(KitRow {
                v: r.get(0)?,
                body: r.get(1)?,
                docs: r.get(2)?,
                pages: r.get(3)?,
                bgs: r.get(4)?,
                by_name: r.get(5)?,
                at: r.get(6)?,
                chg: r.get(7)?,
            })
        },
    )
    .optional()
}

/// 기억의 열쇠(`v`, `at`, `chg`).
fn kit_head(c: &Connection) -> rusqlite::Result<Option<(String, i64, i64)>> {
    c.query_row("SELECT v, at, chg FROM forms_kit WHERE id = 1", [], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?))
    })
    .optional()
}

/// 지금 위치표(검사한 것). 기억의 열쇠가 DB와 같으면 기억을, 다르면 글을 다시 검사해 바꿔요. DB의 글이
/// 검사에 걸리면(손으로 고친 DB) 위치표가 없는 것으로 봐요.
pub async fn loaded(st: &St) -> Result<Option<Arc<KitInfo>>, ApiError> {
    Ok(loaded_tag(st).await?.map(|(_, info)| info))
}

/// `loaded`와 같고, 그 글의 표지(`kit_tag`)도 함께 줘요.
pub async fn loaded_tag(st: &St) -> Result<Option<(String, Arc<KitInfo>)>, ApiError> {
    let lock = || st.forms.kit.lock().unwrap_or_else(PoisonError::into_inner);
    let head = st.db.read(|c| kit_head(c).map_err(ApiError::from)).await?;
    let Some(head) = head else {
        *lock() = None;
        return Ok(None);
    };
    if let Some((v, at, chg, info)) = lock().as_ref() {
        if (v, at, chg) == (&head.0, &head.1, &head.2) {
            return Ok(Some((kit_tag(*at, *chg), Arc::clone(info))));
        }
    }
    let row = st
        .db
        .read(|c| {
            c.query_row(
                "SELECT v, at, chg, body FROM forms_kit WHERE id = 1",
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(ApiError::from)
        })
        .await?;
    let Some((v, at, chg, body)) = row else {
        *lock() = None;
        return Ok(None);
    };
    let info = tokio::task::spawn_blocking(move || kit::check(&body))
        .await
        .ok()
        .and_then(Result::ok)
        .map(Arc::new);
    *lock() = info.as_ref().map(|i| (v, at, chg, Arc::clone(i)));
    Ok(info.map(|i| (kit_tag(at, chg), i)))
}

/// 위치표를 넣은 뒤 기억을 비워요(다음 읽기가 새로 검사해요).
pub fn forget(st: &St) {
    *st.forms.kit.lock().unwrap_or_else(PoisonError::into_inner) = None;
}

// ---------- 장 확인(약속 1-8) ----------

/// 확인 줄 하나(1-8 모양).
fn check_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "doc": r.get::<_, String>(0)?,
        "page": r.get::<_, i64>(1)?,
        "fp": r.get::<_, String>(2)?,
        "state": r.get::<_, String>(3)?,
        "dx": r.get::<_, i64>(4)?,
        "dy": r.get::<_, i64>(5)?,
        "memo": r.get::<_, String>(6)?,
        "by": r.get::<_, String>(7)?,
        "at": r.get::<_, i64>(8)?,
    }))
}

const CHECK_COLS: &str = "doc, page, fp, state, dx, dy, memo, by_name, at";

/// 지금 위치표에서 살아 있는 확인 줄(그 장의 지문과 같은 줄만), 서식·장 차례.
pub fn checks_live(c: &Connection, info: &KitInfo) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {CHECK_COLS} FROM form_checks WHERE deleted = 0 ORDER BY doc, page"
    ))?;
    let rows = stmt.query_map([], check_row)?;
    let mut out = Vec::new();
    for row in rows {
        let row = row?;
        let live = row["doc"]
            .as_str()
            .and_then(|d| info.fps.get(d))
            .is_some_and(|fps| {
                row["page"]
                    .as_u64()
                    .and_then(|p| fps.get(p as usize))
                    .is_some_and(|f| row["fp"] == f.as_str())
            });
        if live {
            out.push(row);
        }
    }
    Ok(out)
}

/// 그 장의 상태를 통째로 바꿔요. 상태·옮김·메모가 같으면 쓰지 않고 그 줄을 그대로(거짓).
#[allow(clippy::too_many_arguments)]
pub fn check_put(
    tx: &Transaction,
    doc: &str,
    page: i64,
    fp: &str,
    state: &str,
    dx: i64,
    dy: i64,
    memo: &str,
    by: &str,
    now: i64,
) -> rusqlite::Result<(Value, bool)> {
    let get = |tx: &Transaction| {
        tx.query_row(
            &format!(
                "SELECT {CHECK_COLS} FROM form_checks WHERE doc = ?1 AND page = ?2 AND fp = ?3"
            ),
            params![doc, page, fp],
            check_row,
        )
        .optional()
    };
    if let Some(old) = get(tx)? {
        if old["state"] == state && old["dx"] == dx && old["dy"] == dy && old["memo"] == memo {
            return Ok((old, false));
        }
    }
    tx.execute(
        "INSERT INTO form_checks(doc, page, fp, state, dx, dy, memo, by_name, at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(doc, page, fp) DO UPDATE SET state = excluded.state, dx = excluded.dx,
           dy = excluded.dy, memo = excluded.memo, by_name = excluded.by_name, at = excluded.at",
        params![doc, page, fp, state, dx, dy, memo, by, now],
    )?;
    let row = get(tx)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    Ok((row, true))
}

/// (맞음, 고칠 것, 확인 전): 확인 전 = 모든 장 − 맞음 − 고칠 것.
pub fn check_counts(c: &Connection, info: &KitInfo) -> rusqlite::Result<(usize, usize, usize)> {
    let rows = checks_live(c, info)?;
    let ok = rows.iter().filter(|r| r["state"] == "ok").count();
    let fix = rows.iter().filter(|r| r["state"] == "fix").count();
    Ok((ok, fix, info.pages.saturating_sub(ok + fix)))
}

// ---------- 서식지 설정(약속 1-9) ----------

/// 살아 있는 설정 값: (종류, 열쇠) → 글.
fn conf_values(c: &Connection) -> rusqlite::Result<HashMap<(String, String), String>> {
    let mut stmt = c.prepare("SELECT kind, k, v FROM form_conf WHERE deleted = 0")?;
    let rows = stmt.query_map([], |r| {
        Ok(((r.get::<_, String>(0)?, r.get::<_, String>(1)?), r.get(2)?))
    })?;
    rows.collect()
}

/// 1-9(`here` 없이): 쓰는 위치 전부(`sort, name` 차례)와 켜진 대리점마다 서식지 이름.
pub fn conf_get(c: &Connection) -> rusqlite::Result<Value> {
    let vals = conf_values(c)?;
    let get = |kind: &str, k: String| {
        vals.get(&(kind.to_string(), k))
            .cloned()
            .unwrap_or_default()
    };
    let stores: Vec<Value> = crate::slip::store::active_places(c)?
        .into_iter()
        .map(|p| {
            let id = p["place_id"].as_i64().unwrap_or_default();
            json!({
                "place_id": id,
                "name": p["name"],
                "form_name": get("store_name", id.to_string()),
                "phone": get("store_phone", id.to_string()),
            })
        })
        .collect();
    let agencies: Map<String, Value> = names::agencies(c)?
        .into_iter()
        .map(|(car, list)| {
            let rows: Vec<Value> = list
                .into_iter()
                .map(|n| {
                    let form = get("agency", format!("{car}|{n}"));
                    json!({"name": n, "form": form})
                })
                .collect();
            (car, Value::Array(rows))
        })
        .collect();
    Ok(json!({"stores": stores, "agencies": agencies}))
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 설정 글: 앞뒤 빈칸을 빼고 `max`자까지(빈 글 돼요), 제어 글자 없음.
fn conf_text(v: &Value, field: &str, max: usize) -> Result<String, ApiError> {
    let s = v.as_str().ok_or_else(|| bad(field))?.trim();
    if s.chars().count() > max || s.chars().any(char::is_control) {
        return Err(bad(field));
    }
    Ok(s.to_string())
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

/// 바꾼 칸 하나: (종류, 열쇠, 앞 값, 새 값). 종류는 `store_name`·`store_phone`(열쇠는 위치 번호)·`agency`
/// (열쇠는 `통신사|대리점`)예요.
pub type ConfChange = (&'static str, String, String, String);

/// 몸(1-9의 쓰는 칸만)을 검사하고 바뀐 칸만 써요 → (바꾼 칸들, 뒤). 틀리면 아무것도 쓰지 않아요.
pub fn conf_put(
    tx: &Transaction,
    body: &Value,
    now: i64,
) -> Result<(Vec<ConfChange>, Value), ApiError> {
    let m = entry(body, "body", &["stores", "agencies"])?;
    let places: BTreeSet<i64> = {
        let mut stmt =
            tx.prepare("SELECT place_id FROM places WHERE active = 1 AND deleted = 0")?;
        let ids = stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        ids
    };
    let live = names::agencies(tx)?;
    let mut writes: Vec<(&'static str, String, String)> = Vec::new();
    if let Some(stores) = m.get("stores") {
        let list = stores.as_array().ok_or_else(|| bad("stores"))?;
        for (i, e) in list.iter().enumerate() {
            let at = format!("stores.{i}");
            let e = entry(e, &at, &["place_id", "name", "form_name", "phone"])?;
            let id = e
                .get("place_id")
                .and_then(Value::as_i64)
                .filter(|id| places.contains(id))
                .ok_or_else(|| bad(&format!("{at}.place_id")))?;
            if let Some(v) = e.get("form_name") {
                let t = conf_text(v, &format!("{at}.form_name"), FORMS_CONF_NAME_MAX)?;
                writes.push(("store_name", id.to_string(), t));
            }
            if let Some(v) = e.get("phone") {
                let t = conf_text(v, &format!("{at}.phone"), FORMS_CONF_PHONE_MAX)?;
                writes.push(("store_phone", id.to_string(), t));
            }
        }
    }
    if let Some(ag) = m.get("agencies") {
        let ag = ag.as_object().ok_or_else(|| bad("agencies"))?;
        for (car, list) in ag {
            let at = format!("agencies.{car}");
            let list = list.as_array().ok_or_else(|| bad(&at))?;
            for (i, e) in list.iter().enumerate() {
                let at = format!("{at}.{i}");
                let e = entry(e, &at, &["name", "form"])?;
                let name = e
                    .get("name")
                    .and_then(Value::as_str)
                    .filter(|n| live.get(car).is_some_and(|l| l.iter().any(|x| x == n)))
                    .ok_or_else(|| bad(&format!("{at}.name")))?;
                if let Some(v) = e.get("form") {
                    let t = conf_text(v, &format!("{at}.form"), FORMS_CONF_NAME_MAX)?;
                    writes.push(("agency", format!("{car}|{name}"), t));
                }
            }
        }
    }
    let mut changed: Vec<ConfChange> = Vec::new();
    for (kind, k, v) in writes {
        let now_v: String = tx
            .query_row(
                "SELECT v FROM form_conf WHERE kind = ?1 AND k = ?2 AND deleted = 0",
                params![kind, k],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_default();
        if now_v == v {
            continue;
        }
        tx.execute(
            "INSERT INTO form_conf(kind, k, v, at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(kind, k) DO UPDATE SET v = excluded.v, at = excluded.at, deleted = 0",
            params![kind, k, v, now],
        )?;
        // 같은 칸이 몸에 두 번 오면 처음 앞 값과 마지막 새 값을 적어요.
        match changed.iter_mut().find(|c| c.0 == kind && c.1 == k) {
            Some(c) => c.3 = v,
            None => changed.push((kind, k, now_v, v)),
        }
    }
    changed.retain(|c| c.2 != c.3);
    let after = conf_get(tx)?;
    Ok((changed, after))
}
