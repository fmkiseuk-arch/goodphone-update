//! 서식지 표 읽기·쓰기(약속 1-10)와 지금 위치표 기억.

use super::kit::{self, KitInfo};
use crate::error::ApiError;
use crate::St;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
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
        "SELECT v, body, docs, pages, bgs, by_name, at FROM forms_kit WHERE id = 1",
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
    let lock = || st.forms.kit.lock().unwrap_or_else(PoisonError::into_inner);
    let head = st.db.read(|c| kit_head(c).map_err(ApiError::from)).await?;
    let Some(head) = head else {
        *lock() = None;
        return Ok(None);
    };
    if let Some((v, at, chg, info)) = lock().as_ref() {
        if (v, at, chg) == (&head.0, &head.1, &head.2) {
            return Ok(Some(Arc::clone(info)));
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
    Ok(info)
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
