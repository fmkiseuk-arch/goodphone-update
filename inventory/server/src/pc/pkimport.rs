//! PC 주소(폰클 들여오기 설계 2-9, 관리자만): 미리 보기 · 들여오기 · 지난 들여오기 · 되돌리기.
//! 미리 보기와 들여오기는 같은 판단(`pkimport::plan`)을 써요. 들여오기는 쓰는 트랜잭션 안에서 처음부터 다시
//! 판단하고, 그 지문이 미리 보기와 다르면 아무것도 안 넣어요(409 `pk_plan_changed`).

use super::gate::{pass, path_uuid, AdminGet, AdminRead, AdminWrite};
use crate::error::{ApiError, Code};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::ids;
use crate::limits::{PK_BODY_MAX, PK_FILE_MAX};
use crate::pkimport::plan::{self, pk_file, Choices};
use crate::pkimport::write;
use crate::xlsx::Sheet;
use crate::St;
use axum::body::Body;
use axum::extract::{Path, State};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::{json, Value};

/// 몸의 `file`(base64)을 풀어요. 글이 아니거나 base64가 아니면 400 `pk_file`(`base64`), 4MB를 넘으면 413.
fn file_of(v: &Value) -> Result<Vec<u8>, ApiError> {
    let s = v
        .get("file")
        .and_then(Value::as_str)
        .ok_or_else(|| pk_file("base64"))?;
    let bytes = BASE64.decode(s.trim()).map_err(|_| pk_file("base64"))?;
    if bytes.len() > PK_FILE_MAX {
        return Err(ApiError::of(Code::TooLarge));
    }
    Ok(bytes)
}

/// 몸의 `choices`(없거나 `null`이면 아무것도 안 고른 것).
fn choices_of(v: &Value) -> Result<Choices, ApiError> {
    match v.get("choices") {
        None | Some(Value::Null) => Ok(Choices::default()),
        Some(c) => Choices::from_json(c),
    }
}

/// xlsx 풀기는 오래 걸릴 수 있어서 DB 밖 따로 된 일꾼에서 해요.
async fn sheet_of(bytes: Vec<u8>) -> Result<Sheet, ApiError> {
    tokio::task::spawn_blocking(move || plan::read_file(&bytes))
        .await
        .map_err(|_| ApiError::of(Code::Internal))?
}

/// `POST /pc/api/pk-import/preview` `{file, choices}` → 미리 보기(설계 2-9). DB는 읽기만 해요.
pub async fn preview(
    g: Result<AdminRead, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (_g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, PK_BODY_MAX).await?;
    let bytes = file_of(&v)?;
    let choices = choices_of(&v)?;
    let sheet = sheet_of(bytes).await?;
    let carriers = st.settings.carriers();
    let p = st
        .db
        .read(move |c| plan::plan(c, &carriers, &sheet, &choices))
        .await?;
    Ok(Out(p.preview_json()))
}

/// `POST /pc/api/pk-import/commit` `{file, choices, plan}` → `{import_id, units, batches}`. 고를 것이 남았으면
/// 400 `choices`, 지문이 다르면 409 `pk_plan_changed`, 들어갈 폰이 없으면 400 `pk_nothing`. 같은 PC에서 두 번
/// 눌러도 쓰기는 한 줄로 서서 두 번째는 판단이 달라져 409나 400이 돼요.
pub async fn commit(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, PK_BODY_MAX).await?;
    let bytes = file_of(&v)?;
    let choices = choices_of(&v)?;
    let want = v
        .get("plan")
        .and_then(Value::as_str)
        .ok_or_else(|| ApiError::of(Code::BadRequest).field("plan"))?
        .to_string();
    let file_sha256 = ids::sha256_hex(&bytes);
    let sheet = sheet_of(bytes).await?;
    let carriers = st.settings.carriers();
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let done = st
        .db
        .write(move |tx| {
            let p = plan::plan(tx, &carriers, &sheet, &choices)?;
            if !p.ready {
                return Err(ApiError::of(Code::PkChoices));
            }
            if p.hash != want {
                return Err(ApiError::of(Code::PkPlanChanged));
            }
            if p.add.is_empty() {
                return Err(ApiError::of(Code::PkNothing));
            }
            write::commit(tx, &p, &actor, &file_sha256, now)
        })
        .await?;
    Ok(Out(json!({
        "import_id": done.import_id,
        "units": done.units,
        "batches": done.batches,
    })))
}

/// `GET /pc/api/pk-import` → `{imports}` 최근 20개.
pub async fn list(_g: AdminGet, State(st): State<St>) -> ApiResult {
    let rows = st.db.read(|c| Ok(write::list(c)?)).await?;
    Ok(Out(json!({ "imports": rows })))
}

/// `POST /pc/api/pk-import/{import_id}/undo` `{}` → 그 줄. 쓴 폰이 있으면 409 `pk_import_used`(`count`).
pub async fn undo(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (import_id, body) = pass(path_uuid(&raw), body).await?;
    ApiJson::read(body).await?;
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let v = st
        .db
        .write(move |tx| write::undo(tx, &import_id, &actor, now))
        .await?;
    Ok(Out(v))
}
