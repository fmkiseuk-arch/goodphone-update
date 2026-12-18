//! 서식지 표 읽기·쓰기(약속 1-10)와 지금 위치표 기억.

use super::kit::{self, KitInfo};
use crate::error::ApiError;
use crate::St;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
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
