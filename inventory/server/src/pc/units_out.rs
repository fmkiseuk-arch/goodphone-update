//! PC 한 대 버튼 다섯(2단계 약속 3-1 · 설계 6·7장): 반품·분실·보내기 취소·나감 취소(관리자)·위치 고치기.
//! 사유(1~200자)는 여기서 먼저 보고, 상태 바꿈·기록·일 줄은 `action::apply::run_pc`가 한 트랜잭션에서 해요.
//! 답은 그 폰의 PC 모양(`view::unit_json`)이에요.

use super::gate::{pass, path_id, AdminWrite, OfficeWrite};
use super::input;
use super::view;
use crate::action::apply::{self, PcAsk};
use crate::action::Kind;
use crate::error::{ApiError, Code};
use crate::events::Actor;
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::St;
use axum::body::Body;
use axum::extract::{Path, State};
use serde_json::{Map, Value};

/// 정수 또는 없음(`null`도 없음). 다른 값이면 400 `field`.
fn opt_id(m: &Map<String, Value>, field: &str) -> Result<Option<i64>, ApiError> {
    match m.get(field) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_i64()
            .map(Some)
            .ok_or_else(|| ApiError::of(Code::BadRequest).field(field)),
    }
}

/// 본문을 읽고 한 대 버튼을 적용한 뒤 그 폰을 돌려줘요.
async fn press(st: St, actor: Actor, raw: String, body: Body, kind: Kind) -> ApiResult {
    let (unit_id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let reason = input::reason(m)?;
    let supplier_id = if kind == Kind::Return {
        opt_id(m, "supplier_id")?
    } else {
        None
    };
    let place_id = if kind == Kind::FixPlace {
        Some(
            opt_id(m, "place_id")?
                .ok_or_else(|| ApiError::of(Code::BadRequest).field("place_id"))?,
        )
    } else {
        None
    };
    let ask = PcAsk {
        kind,
        unit_id,
        reason,
        supplier_id,
        place_id,
    };
    let now = st.clock.now_ms();
    let st2 = st.clone();
    let v = st
        .db
        .write(move |tx| {
            apply::run_pc(tx, &actor, &ask, now)?;
            view::unit_json(tx, &st2.cfg, unit_id, now)?.ok_or_else(|| ApiError::of(Code::NotFound))
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/units/{unit_id}/return` `{supplier_id, reason}`: 재고·고객분출·이동중 → 나감(반품).
pub async fn return_unit(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    press(st, g.s.actor(), raw, body, Kind::Return).await
}

/// `POST /pc/api/units/{unit_id}/lost` `{reason}`: 재고·고객분출·이동중 → 나감(분실).
pub async fn lost(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    press(st, g.s.actor(), raw, body, Kind::Lost).await
}

/// `POST /pc/api/units/{unit_id}/cancel-send` `{reason}`: 이동중 → 보낸 곳 재고.
pub async fn cancel_send(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    press(st, g.s.actor(), raw, body, Kind::CancelSend).await
}

/// `POST /pc/api/units/{unit_id}/cancel-out` `{reason}`(관리자): 나감 → 나가기 전 상태·위치.
pub async fn cancel_out(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    press(st, g.s.actor(), raw, body, Kind::CancelOut).await
}

/// `POST /pc/api/units/{unit_id}/place` `{place_id, reason}`: 재고·확인대기 → 같은 상태, 고른 위치.
pub async fn fix_place(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    press(st, g.s.actor(), raw, body, Kind::FixPlace).await
}
