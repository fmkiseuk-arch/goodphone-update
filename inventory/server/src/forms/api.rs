//! 서식지 PC 주소(약속 2장): `/pc/api/forms/…`.

use super::{bg, kit, store};
use crate::error::{ApiError, Code};
use crate::events::FORMS_KIT;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::limits::{DRAIN_MAX, JSON_MAX};
use crate::pc::gate::{pass, AdminWrite, OfficeWrite, SalesGet};
use crate::pc::{input, record};
use crate::sales::api::nosniff;
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use axum::http::header::CONTENT_TYPE;
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use http_body_util::BodyExt;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::Ordering::SeqCst;

type Q = Result<Query<HashMap<String, String>>, QueryRejection>;

/// 몸을 바이트로 `max`까지 읽어요(넘으면 413 `too_large`).
async fn read_bytes(body: Body, max: usize) -> Result<Vec<u8>, ApiError> {
    let mut body = body;
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|_| ApiError::of(Code::BadRequest))?;
        let Some(data) = frame.data_ref() else {
            continue;
        };
        if bytes.len() + data.len() > max {
            drain(body, DRAIN_MAX).await;
            return Err(ApiError::of(Code::TooLarge));
        }
        bytes.extend_from_slice(data);
    }
    Ok(bytes)
}

/// 위치표 검사 실패 → 400 `forms_kit_bad`(`field`, 글에 무엇이 틀렸는지).
fn kit_bad(f: &kit::KitFault) -> ApiError {
    let base = ApiError::of(Code::FormsKitBad);
    let message = if f.field.is_empty() {
        format!("{}: {}", base.message, f.msg)
    } else {
        format!("{}: {} {}", base.message, f.field, f.msg)
    };
    base.msg(message).field(&f.field)
}

/// 지금 위치표, 없으면 404 `forms_no_kit`.
pub(crate) async fn need_kit(st: &St) -> Result<std::sync::Arc<kit::KitInfo>, ApiError> {
    store::loaded(st)
        .await?
        .ok_or_else(|| ApiError::of(Code::FormsNoKit))
}

/// `GET /pc/api/forms/kit?have=<v>`.
pub async fn kit_get(_: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    let q = q
        .map(|Query(m)| m)
        .map_err(|_| ApiError::of(Code::BadRequest))?;
    for _ in 0..3 {
        let info = need_kit(&st).await?;
        if q.get("have").map(String::as_str) == Some(info.v.as_str()) {
            return Ok(Out(json!({"v": info.v, "same": true})));
        }
        let row = st
            .db
            .read(|c| store::kit_row(c).map_err(ApiError::from))
            .await?
            .ok_or_else(|| ApiError::of(Code::FormsNoKit))?;
        if row.v != info.v {
            continue; // 읽는 사이에 새 판이 들어왔어요.
        }
        let fps: Map<String, Value> = info
            .fps
            .iter()
            .map(|(k, v)| (k.clone(), json!(v)))
            .collect();
        let bgs: Map<String, Value> = info
            .bgs
            .iter()
            .map(|(k, v)| (k.clone(), json!(v)))
            .collect();
        return Ok(Out(json!({
            "v": info.v,
            "kit_text": row.body,
            "fps": fps,
            "bgs": bgs,
        })));
    }
    Err(ApiError::of(Code::Busy))
}

/// `PUT /pc/api/forms/kit`: 몸 = 위치표 글(받은 그대로 저장해요).
pub async fn kit_put(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let bytes = read_bytes(body, JSON_MAX).await?;
    let text = String::from_utf8(bytes).map_err(|_| {
        kit_bad(&kit::KitFault {
            field: String::new(),
            msg: kit::MSG_SHAPE,
        })
    })?;
    let (text, checked) = tokio::task::spawn_blocking(move || {
        let r = kit::check(&text);
        (text, r)
    })
    .await
    .map_err(|_| ApiError::of(Code::Internal))?;
    let info = checked.map_err(|f| kit_bad(&f))?;
    let answer = json!({
        "v": info.v,
        "docs": info.docs,
        "pages": info.pages,
        "bgs": info.bgs.len(),
    });
    let actor = g.s.actor();
    let by = g.s.name.clone();
    let now = st.clock.now_ms();
    let data = answer.clone();
    st.db
        .write(move |tx| {
            store::kit_put(tx, &text, &info, &by, now)?;
            record::record(tx, FORMS_KIT, &actor, None, None, None, None, &data, now)?;
            Ok(())
        })
        .await?;
    store::forget(&st);
    bg::start_prefetch(&st);
    Ok(Out(answer))
}

/// `GET /pc/api/forms/status`.
pub async fn status(_: SalesGet, State(st): State<St>) -> ApiResult {
    let Some(info) = store::loaded(&st).await? else {
        return Ok(Out(json!({
            "kit": null,
            "bg": {"all": 0, "have": 0, "failed": 0, "fetching": false},
            "checks": {"ok": 0, "fix": 0, "todo": 0},
        })));
    };
    let row = st
        .db
        .read(|c| store::kit_row(c).map_err(ApiError::from))
        .await?;
    let kit = row
        .map(|r| json!({"v": r.v, "at": r.at, "by": r.by_name, "docs": r.docs, "pages": r.pages}));
    let now = st.clock.now_ms();
    let (all, have, failed) = bg::counts(&st, &info, now);
    Ok(Out(json!({
        "kit": kit,
        "bg": {"all": all, "have": have, "failed": failed, "fetching": st.forms.fetching.load(SeqCst)},
        "checks": {"ok": 0, "fix": 0, "todo": info.pages},
    })))
}

/// `POST /pc/api/forms/bg/fetch`: 몸 `{}`. 미리 받기를 시작해요(돌고 있으면 `started: false`).
pub async fn bg_fetch(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (_, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    input::only_fields(input::obj(&v)?, &[])?;
    need_kit(&st).await?;
    Ok(Out(json!({"started": bg::start_prefetch(&st)})))
}

/// `GET /pc/forms/bg/{번호}`(API 층 밖): 성공·실패 모두 `nosniff`.
pub async fn bg_get(
    g: Result<SalesGet, ApiError>,
    State(st): State<St>,
    Path(id): Path<String>,
) -> Response {
    if let Err(e) = g {
        return nosniff(e.into_response());
    }
    match bg::image(&st, &id).await {
        Ok((bytes, ct)) => nosniff(
            (
                StatusCode::OK,
                [(CONTENT_TYPE, HeaderValue::from_static(ct))],
                bytes,
            )
                .into_response(),
        ),
        Err(e) => nosniff(e.into_response()),
    }
}
