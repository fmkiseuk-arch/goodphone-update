//! PC 확인할 것(2단계 약속 3-1·3-3 · 설계 10장): 목록(`GET /checks?done=`)과 [확인했어요](`POST /checks/{id}/done`).

use super::gate::{pass, path_id, OfficeGet, OfficeWrite};
use super::input;
use crate::action::checks;
use crate::error::{ApiError, Code};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::limits::TEXT_MAX;
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use serde_json::Value;
use std::collections::HashMap;

/// `GET /pc/api/checks?done=0|1`: 없으면 `0`(열린 줄과 계산하는 줄), `1`은 최근 14일에 확인한 줄. 그 밖은 400 `done`.
pub async fn list(
    _g: OfficeGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let bad = || ApiError::of(Code::BadRequest).field("done");
    let Ok(Query(mut q)) = query else {
        return Err(bad());
    };
    let done = match q.remove("done").as_deref() {
        None | Some("0") => false,
        Some("1") => true,
        Some(_) => return Err(bad()),
    };
    let now = st.clock.now_ms();
    let v = st
        .db
        .read(move |c| Ok(checks::pc_list(c, done, now)?))
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/checks/{check_id}/done` `{note}`: 메모는 없거나 `null`이거나 1~200자. 답은 그 줄이에요.
pub async fn done(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let check_id = path_id(&raw)?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let note = match m.get("note") {
        None | Some(Value::Null) => None,
        Some(v) => Some(input::text(v, "note", TEXT_MAX)?),
    };
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let v = st
        .db
        .write(move |tx| checks::mark_done(tx, check_id, &actor, note.as_deref(), now))
        .await?;
    Ok(Out(v))
}
