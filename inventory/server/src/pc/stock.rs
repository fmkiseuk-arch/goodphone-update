//! PC 모델별 현황(2단계 약속 3-1·3-2 · 설계 9장): 표(`GET /stock?supplier_id=&q=`)와 칸의 번호 목록
//! (`GET /stock/units?model_id=&place_id=&column=&supplier_id=`). 시험 폰은 세지 않아요.

use super::gate::OfficeGet;
use crate::error::{ApiError, Code};
use crate::http::scope::{ApiResult, Out};
use crate::stock;
use crate::St;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use std::collections::HashMap;

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 주소 값의 번호 칸: 없거나 빈 글이면 `None`, 정수가 아니면 400 `field`.
fn opt_id(q: &HashMap<String, String>, field: &str) -> Result<Option<i64>, ApiError> {
    match q.get(field).map(|s| s.trim()) {
        None | Some("") => Ok(None),
        Some(s) => s.parse::<i64>().map(Some).map_err(|_| bad(field)),
    }
}

fn query_of(
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> Result<HashMap<String, String>, ApiError> {
    query.map(|Query(q)| q).map_err(|_| bad("query"))
}

/// `GET /pc/api/stock?supplier_id=&q=`: `q`가 비어 있지 않으면 빈칸을 뺀 2~40자(아니면 400 `q`).
pub async fn table(
    _g: OfficeGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let q = query_of(query)?;
    let supplier_id = opt_id(&q, "supplier_id")?;
    let pieces = match q.get("q").map(|s| s.trim()) {
        None | Some("") => Vec::new(),
        Some(s) => stock::pieces(s)?,
    };
    let v = st
        .db
        .read(move |c| Ok(stock::table(c, supplier_id, &pieces, false)?))
        .await?;
    Ok(Out(v))
}

/// `GET /pc/api/stock/units?model_id=&place_id=&column=&supplier_id=` → `{units}`. `model_id`는 번호 또는
/// `none`(모델 없음), 꼭 있어요.
pub async fn units(
    _g: OfficeGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let q = query_of(query)?;
    let model = match q.get("model_id").map(|s| s.trim()) {
        Some("none") => None,
        Some(s) => Some(s.parse::<i64>().map_err(|_| bad("model_id"))?),
        None => return Err(bad("model_id")),
    };
    let place_id = opt_id(&q, "place_id")?;
    let supplier_id = opt_id(&q, "supplier_id")?;
    let column = q.get("column").cloned().ok_or_else(|| bad("column"))?;
    let now = st.clock.now_ms();
    let st2 = st.clone();
    let v = st
        .db
        .read(move |c| {
            stock::units(c, &st2.cfg, model, place_id, &column, supplier_id, now)
                .map(|units| serde_json::json!({ "units": units }))
        })
        .await?;
    Ok(Out(v))
}
