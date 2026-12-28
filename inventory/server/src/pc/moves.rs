//! PC 이동(2단계 약속 3-1·3-3 · 설계 6장): 목록(`GET /moves?state=`)과 보기(`GET /moves/{move_id}`).

use super::gate::{path_uuid, OfficeGet};
use crate::action::moves;
use crate::error::{ApiError, Code};
use crate::http::scope::{ApiResult, Out};
use crate::St;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use std::collections::HashMap;

/// `GET /pc/api/moves?state=open|done`: 없으면 `open`(남은 폰 있음), `done`은 최근 14일에 끝난 것. 그 밖은 400 `state`.
pub async fn list(
    _g: OfficeGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let bad = || ApiError::of(Code::BadRequest).field("state");
    let Ok(Query(mut q)) = query else {
        return Err(bad());
    };
    let done = match q.remove("state").as_deref() {
        None | Some("open") => false,
        Some("done") => true,
        Some(_) => return Err(bad()),
    };
    let now = st.clock.now_ms();
    let v = st
        .db
        .read(move |c| Ok(moves::pc_list(c, done, now)?))
        .await?;
    Ok(Out(v))
}

/// `GET /pc/api/moves/{move_id}`: 이동 줄과 폰마다의 결과. 없으면 404.
pub async fn get(_g: OfficeGet, State(st): State<St>, Path(raw): Path<String>) -> ApiResult {
    let move_id = path_uuid(&raw)?;
    let now = st.clock.now_ms();
    let v = st
        .db
        .read(move |c| moves::pc_one(c, &move_id, now)?.ok_or_else(|| ApiError::of(Code::NotFound)))
        .await?;
    Ok(Out(v))
}
