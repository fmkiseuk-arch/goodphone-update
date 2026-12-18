//! 안내장 문구 파일 PC 주소(설계 5-3): `/pc/api/notice/kit`.

use super::{kit, put, row, tag};
use crate::error::{ApiError, Code};
use crate::events::NOTICE_KIT;
use crate::forms::api::read_bytes;
use crate::forms::kit::{KitFault, MSG_SHAPE};
use crate::http::scope::{ApiResult, Out};
use crate::limits::NOTICE_KIT_MAX;
use crate::pc::gate::{pass, AdminWrite, SalesGet};
use crate::pc::record;
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use serde_json::json;
use std::collections::HashMap;

type Q = Result<Query<HashMap<String, String>>, QueryRejection>;

/// 검사 실패 → 400 `notice_kit_bad`(`field`, 글에 무엇이 틀렸는지).
fn kit_bad(f: &KitFault) -> ApiError {
    let base = ApiError::of(Code::NoticeKitBad);
    let field = crate::error::clip_field(&f.field);
    let message = if field.is_empty() {
        format!("{}: {}", base.message, f.msg)
    } else {
        format!("{}: {} {}", base.message, field, f.msg)
    };
    base.msg(message).field(&field)
}

/// `GET /pc/api/notice/kit?have=<tag>`: 없으면 404 `notice_no_kit`. `have`가 지금 표지와 같으면 글을 빼요.
pub async fn kit_get(_: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    let q = q
        .map(|Query(m)| m)
        .map_err(|_| ApiError::of(Code::BadRequest))?;
    let r = st
        .db
        .read(|c| row(c).map_err(ApiError::from))
        .await?
        .ok_or_else(|| ApiError::of(Code::NoticeNoKit))?;
    let t = tag(r.at, r.chg);
    if q.get("have").map(String::as_str) == Some(t.as_str()) {
        return Ok(Out(json!({"v": r.v, "tag": t, "same": true})));
    }
    Ok(Out(json!({"v": r.v, "tag": t, "kit_text": r.body})))
}

/// `PUT /pc/api/notice/kit`: 몸 = 문구 파일 글(받은 그대로 저장해요). 기록에는 판·항목 수만.
pub async fn kit_put(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let bytes = read_bytes(body, NOTICE_KIT_MAX).await?;
    let text = String::from_utf8(bytes).map_err(|_| {
        kit_bad(&KitFault {
            field: String::new(),
            msg: MSG_SHAPE,
        })
    })?;
    let info = kit::check(&text).map_err(|f| kit_bad(&f))?;
    let answer = json!({"v": info.v, "keys": info.keys});
    let actor = g.s.actor();
    let by = g.s.name.clone();
    let now = st.clock.now_ms();
    let data = answer.clone();
    st.db
        .write(move |tx| {
            put(tx, &text, &info, &by, now)?;
            record::record(tx, NOTICE_KIT, &actor, None, None, None, None, &data, now)?;
            Ok(())
        })
        .await?;
    Ok(Out(answer))
}
