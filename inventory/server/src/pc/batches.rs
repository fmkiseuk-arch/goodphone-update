//! PC 묶음 읽기(약속 2-7, 2-9): 고르기 목록(`GET /lists`), 묶음 목록(`GET /batches?state=`), 묶음 보기
//! (`GET /batches/{batch_id}`).

use super::gate::{path_uuid, OfficeGet};
use super::view;
use crate::error::{ApiError, Code};
use crate::http::scope::{ApiResult, Out};
use crate::intake::body::RECEIVE_METHODS;
use crate::St;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::HashMap;

/// `GET /pc/api/lists`: 사용 중인 위치(`sort`, 이름 차례)·통신사·결제·받은 방법.
pub async fn lists(_g: OfficeGet, State(st): State<St>) -> ApiResult {
    let places = st.db.read(|c| Ok(active_places(c)?)).await?;
    Ok(Out(json!({
        "places": places,
        "carriers": st.settings.carriers(),
        "payment_methods": st.settings.payment_methods(),
        "receive_methods": RECEIVE_METHODS,
    })))
}

fn active_places(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(
        "SELECT place_id, name FROM places WHERE active = 1 AND deleted = 0 ORDER BY sort, name",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(json!({ "place_id": r.get::<_, i64>(0)?, "name": r.get::<_, String>(1)? }))
    })?;
    rows.collect()
}

/// `GET /pc/api/batches?state=`: `state`가 없으면 `pending`, `pending`·`confirmed`·`rejected`가 아니면 400.
pub async fn list(
    _g: OfficeGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let bad = || ApiError::of(Code::BadRequest).field("state");
    let Ok(Query(mut q)) = query else {
        return Err(bad());
    };
    let state = q.remove("state").unwrap_or_else(|| "pending".to_string());
    if !matches!(state.as_str(), "pending" | "confirmed" | "rejected") {
        return Err(bad());
    }
    let now = st.clock.now_ms();
    let v = st.db.read(move |c| Ok(view::list(c, &state, now)?)).await?;
    Ok(Out(v))
}

/// `GET /pc/api/batches/{batch_id}`: 묶음 보기. 없으면 404.
pub async fn get(g: OfficeGet, State(st): State<St>, Path(batch_id): Path<String>) -> ApiResult {
    let batch_id = path_uuid(&batch_id)?;
    let now = st.clock.now_ms();
    let st2 = st.clone();
    let viewer = g.s;
    let v = st
        .db
        .read(move |c| view::batch_view(c, &st2.cfg, &batch_id, &viewer, now))
        .await?;
    Ok(Out(v))
}
