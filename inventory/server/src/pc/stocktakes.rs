//! PC 재고조사(2단계 약속 3-1 · 설계 8장): 목록(`GET /stocktakes`, 최근 30일)과 보기(`GET /stocktakes/{id}`).

use super::gate::{path_uuid, OfficeGet};
use crate::error::{ApiError, Code};
use crate::http::scope::{ApiResult, Out};
use crate::stocktake;
use crate::St;
use axum::extract::{Path, State};

/// `GET /pc/api/stocktakes` → `{stocktakes:[{stocktake_id, place, supplier, actor, done_at, counts, found, test}], ever}`.
pub async fn list(_g: OfficeGet, State(st): State<St>) -> ApiResult {
    let now = st.clock.now_ms();
    let v = st.db.read(move |c| stocktake::pc_list(c, now)).await?;
    Ok(Out(v))
}

/// `GET /pc/api/stocktakes/{stocktake_id}`: 결과 + 사람·때. 없으면 404.
pub async fn get(_g: OfficeGet, State(st): State<St>, Path(raw): Path<String>) -> ApiResult {
    let id = path_uuid(&raw)?;
    let v = st
        .db
        .read(move |c| stocktake::pc_one(c, &id)?.ok_or_else(|| ApiError::of(Code::NotFound)))
        .await?;
    Ok(Out(v))
}
