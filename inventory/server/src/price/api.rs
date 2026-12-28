//! PC 주소(판매 ④ 설계 5-7): 단가표 올리기 · 지난 판 · 되돌리기 · 상담용 받기 · 설정. 앱 상담용 받기(계획 C)도 여기.
//! 올린 파일은 시세표 탭만 읽고 버려요. 기록에는 파일 이름과 수만 남겨요(설계 G3).

use super::parse::{parse_book, ParseError};
use super::store::{self, NewMeta};
use crate::auth::key::Key;
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::http::gate::Gate;
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::ids;
use crate::limits::{
    NAME_MAX, PRICE_BODY_MAX, PRICE_CONF_BODY_MAX, PRICE_FILE_MAX, PRICE_LIST_MAX,
};
use crate::pc::gate::{pass, path_id, AdminGet, AdminWrite, SalesGet};
use crate::pc::record;
use crate::sales::text::changed_text;
use crate::work;
use crate::xlsx::XlsxError;
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

type Q = Result<Query<HashMap<String, String>>, QueryRejection>;

/// 올리기 결과에 보여 주는 읽지 못한 줄 · 새 기종 · 빠진 기종 수(지역마다).
const SHOW_MAX: usize = 20;

/// 400 `price_file`(`reason`: `base64` · `not_xlsx` · `too_big`).
fn price_file(reason: &str) -> ApiError {
    ApiError::of(Code::PriceFile).with("reason", Value::from(reason))
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 몸 `{file, name}`: 모르는 칸은 400(`field` = 칸 이름), 이름은 글 120자까지, 파일은 base64(풀어 16MB까지).
fn upload_body(v: &Value) -> Result<(String, Vec<u8>), ApiError> {
    let m: &Map<String, Value> = v.as_object().ok_or_else(|| bad("body"))?;
    if let Some(k) = m.keys().find(|k| !["file", "name"].contains(&k.as_str())) {
        return Err(bad(k));
    }
    let name = m
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.chars().count() <= NAME_MAX * 2 && !s.chars().any(char::is_control))
        .ok_or_else(|| bad("name"))?
        .to_string();
    let text = m
        .get("file")
        .and_then(Value::as_str)
        .ok_or_else(|| price_file("base64"))?;
    let bytes = BASE64
        .decode(text.trim())
        .map_err(|_| price_file("base64"))?;
    if bytes.len() > PRICE_FILE_MAX {
        return Err(ApiError::of(Code::TooLarge));
    }
    Ok((name, bytes))
}

fn parse_err(e: ParseError) -> ApiError {
    match e {
        ParseError::NoTabs => ApiError::of(Code::PriceNoTabs),
        ParseError::File(XlsxError::TooBig) => price_file("too_big"),
        ParseError::File(XlsxError::Zip(_) | XlsxError::Missing(_)) => price_file("not_xlsx"),
    }
}

/// `POST /pc/api/price-tables` `{file, name}` → `{table_id, summary, skipped, diff, same_as}`. 새 판이 지금 판이 돼요.
/// `diff`는 앞 지금 판과 견준 것(앞 판이 없으면 `null`). `same_as`는 지문이 같은 파일로 올린 가장 새 판
/// `{table_id, at}`(없으면 `null`)이에요. 알리기만 하고 막지 않아요(그대로 저장해요).
pub async fn upload(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, PRICE_BODY_MAX).await?;
    let (name, bytes) = upload_body(&v)?;
    drop(v);
    let size = bytes.len() as i64;
    let sha = ids::sha256_hex(&bytes);
    let book = tokio::task::spawn_blocking(move || parse_book(&bytes))
        .await
        .map_err(|_| ApiError::of(Code::Internal))?
        .map_err(parse_err)?;
    let actor = g.s.actor();
    let by = g.s.display.clone();
    let now = st.clock.now_ms();
    let out = st
        .db
        .write(move |tx| {
            let before = store::current(tx)?;
            let same_as = store::same_file(tx, &sha)?;
            let meta = NewMeta {
                by_display: by,
                file_name: name.clone(),
                file_size: size,
                file_sha256: sha,
            };
            let id = store::insert(tx, &book, &meta, now)?;
            let summary = store::summary(&book);
            record::setting(
                tx,
                &actor,
                "price_table",
                json!(id),
                None,
                Value::Null,
                json!({"file_name": name, "file_size": size, "summary": summary}),
                now,
            )?;
            let diff = before.map(|(_, _, old)| store::diff(&old, &book, SHOW_MAX));
            Ok(json!({
                "table_id": id,
                "summary": summary,
                "skipped": store::skipped_head(&book, SHOW_MAX),
                "diff": diff,
                "same_as": same_as,
            }))
        })
        .await?;
    Ok(Out(out))
}

/// `GET /pc/api/price-tables` → `{tables}` 최근 20개(새것 먼저).
pub async fn list(_g: AdminGet, State(st): State<St>) -> ApiResult {
    let tables = st.db.read(|c| Ok(store::list(c, PRICE_LIST_MAX)?)).await?;
    Ok(Out(json!({ "tables": tables })))
}

/// `POST /pc/api/price-tables/{id}/use` `{}` → `{table_id}`. 그 판을 지금 판으로(없으면 404).
pub async fn use_table(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (id, body) = pass(path_id(&raw), body).await?;
    ApiJson::read(body).await?;
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    st.db
        .write(move |tx| {
            let before = store::current_id(tx)?;
            store::use_table(tx, id)?;
            if before != Some(id) {
                record::setting(
                    tx,
                    &actor,
                    "price_table",
                    json!(id),
                    Some("current"),
                    json!(before),
                    json!(id),
                    now,
                )?;
            }
            Ok(())
        })
        .await?;
    Ok(Out(json!({ "table_id": id })))
}

/// `GET /pc/api/price?have=<tag>`(직원·개통실·관리자): 지금 판 + 설정. 표지(`t{판}c{설정 판}`)가 같으면
/// `{tag, same: true}`만. 두 답 모두 `my_region`(직원의 오늘 매장 지역, 그 밖은 null). 판이 없으면 404 `price_no_table`.
pub async fn get(g: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    let have = have_of(q)?;
    // 상담 지역 처음 값(계획 B Task 1): 직원은 오늘 일하는 매장, 그 밖(개통실·관리자·매장 없음)은 null.
    let place = if g.s.role == Role::Staff {
        // 출근을 찍기 전에 받은 답은 믿지 않고 한 번 더 물어요(앱의 단가표와 같아요)
        let w = work::sure(&st, &g.s.name).await;
        let v = st.db.read(move |c| Ok(work::view(c, &w)?)).await?;
        v.place_id.filter(|_| v.working == Some(true))
    } else {
        None
    };
    answer(&st, place, have, "data").await
}

/// `GET /api/v1/price?have=<tag>`(앱, 사람 열쇠 · 계획 C Task 1): PC 상담용 받기와 같은 답이에요. `my_region`은
/// 직원 앱이면 오늘 일하는 매장의 지역, 개통실 앱 · 일하지 않으면 null. 판 내용 칸 이름만 `table.book`이에요
/// (앱 답에는 `data`라는 칸을 두지 않아요 — 기록 값이 새지 않게 막는 앱 시험 t17).
pub async fn app_get(_: Gate, key: Key, State(st): State<St>, q: Q) -> ApiResult {
    let who = crate::slip::api::app_who(&st, &key)?;
    let have = have_of(q)?;
    let place = if who.office() {
        None
    } else {
        crate::slip::api::my_place(&st, &who).await?
    };
    answer(&st, place, have, "book").await
}

fn have_of(q: Q) -> Result<Option<String>, ApiError> {
    let q = q
        .map(|Query(m)| m)
        .map_err(|_| ApiError::of(Code::BadRequest))?;
    Ok(q.get("have").cloned())
}

/// 상담용 받기의 답(PC · 앱 같이): place = 지역을 볼 오늘 매장(없으면 `my_region` null), book = 판 내용 칸 이름.
async fn answer(
    st: &St,
    place: Option<i64>,
    have: Option<String>,
    book_key: &'static str,
) -> ApiResult {
    let out = st
        .db
        .read(move |c| {
            let conf = store::conf_get(c)?;
            let my_region = place.map(|p| {
                conf.store_region
                    .get(&p.to_string())
                    .map_or(store::REGION_DEFAULT, String::as_str)
                    .to_string()
            });
            let id = store::current_id(c)?.ok_or_else(|| ApiError::of(Code::PriceNoTable))?;
            let tag = format!("t{id}c{}", conf.v);
            if have.as_deref() == Some(tag.as_str()) {
                return Ok(json!({"tag": tag, "same": true, "my_region": my_region}));
            }
            // 견준 뒤 바뀌었을 수 있어서 표지는 실제로 읽은 판으로 다시 만들어요.
            let (id, at, book) =
                store::current(c)?.ok_or_else(|| ApiError::of(Code::PriceNoTable))?;
            Ok(json!({
                "tag": format!("t{id}c{}", conf.v),
                "table": {"table_id": id, "at": at, book_key: book},
                "conf": conf,
                "my_region": my_region,
            }))
        })
        .await?;
    Ok(Out(out))
}

/// `GET /pc/api/price/conf` → 설정(처음엔 `v: 0`, 빈 값).
pub async fn conf_get(_g: AdminGet, State(st): State<St>) -> ApiResult {
    let conf = st.db.read(|c| Ok(store::conf_get(c)?)).await?;
    Ok(Out(json!(conf)))
}

/// `PUT /pc/api/price/conf` `{v, store_region, matches, extra, conds}` → 저장한 설정. `v`가 다르면 409.
/// 바뀐 게 있으면 기록 `settings_changed` 하나(앞뒤 글에는 바뀐 것만).
pub async fn conf_put(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, PRICE_CONF_BODY_MAX).await?;
    let actor = g.s.actor();
    let by = g.s.display.clone();
    let now = st.clock.now_ms();
    let after = st
        .db
        .write(move |tx| {
            let (before, after) = store::conf_put(tx, &v, &by, now)?;
            let part = |c: &store::Conf| {
                let mut x = json!(c);
                x.as_object_mut().map(|m| m.remove("v"));
                x
            };
            let (b, a) = (part(&before), part(&after));
            if b != a {
                let (b, a) = changed_text(&b, &a);
                record::setting(
                    tx,
                    &actor,
                    "price_conf",
                    Value::Null,
                    None,
                    json!(b),
                    json!(a),
                    now,
                )?;
            }
            Ok(after)
        })
        .await?;
    Ok(Out(json!(after)))
}
