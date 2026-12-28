//! 서식지 PC 주소(약속 2장): `/pc/api/forms/…`.

use super::{bg, kit, store};
use crate::error::{ApiError, Code};
use crate::events::{FORMS_CHECK, FORMS_KIT, SETTINGS_CHANGED};
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::limits::{DRAIN_MAX, FORMS_MEMO_MAX, FORMS_MOVE_MAX, JSON_MAX};
use crate::pc::gate::{pass, AdminWrite, OfficeWrite, SalesGet};
use crate::pc::{input, record};
use crate::sales::api::nosniff;
use crate::sales::text::cut;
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
pub(crate) async fn read_bytes(body: Body, max: usize) -> Result<Vec<u8>, ApiError> {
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
    let field = crate::error::clip_field(&f.field);
    let message = if field.is_empty() {
        format!("{}: {}", base.message, f.msg)
    } else {
        format!("{}: {} {}", base.message, field, f.msg)
    };
    base.msg(message).field(&field)
}

/// 지금 위치표, 없으면 404 `forms_no_kit`.
pub(crate) async fn need_kit(st: &St) -> Result<std::sync::Arc<kit::KitInfo>, ApiError> {
    store::loaded(st)
        .await?
        .ok_or_else(|| ApiError::of(Code::FormsNoKit))
}

/// `GET /pc/api/forms/kit?have=<tag>`: `have`는 앞에 받은 글의 표지(`tag`)예요. 판(`v`)만 같아서는 같다고
/// 하지 않아요(같은 판으로 고쳐 다시 넣을 수 있어요).
pub async fn kit_get(_: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    let q = q
        .map(|Query(m)| m)
        .map_err(|_| ApiError::of(Code::BadRequest))?;
    for _ in 0..3 {
        let (tag, info) = store::loaded_tag(&st)
            .await?
            .ok_or_else(|| ApiError::of(Code::FormsNoKit))?;
        if q.get("have").map(String::as_str) == Some(tag.as_str()) {
            return Ok(Out(json!({"v": info.v, "tag": tag, "same": true})));
        }
        let row = st
            .db
            .read(|c| store::kit_row(c).map_err(ApiError::from))
            .await?
            .ok_or_else(|| ApiError::of(Code::FormsNoKit))?;
        if store::kit_tag(row.at, row.chg) != tag {
            continue; // 읽는 사이에 새 글이 들어왔어요.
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
            "tag": tag,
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

/// `GET /pc/api/forms/status`(+ 안내장 문구 파일 `notice`).
pub async fn status(_: SalesGet, State(st): State<St>) -> ApiResult {
    // 안내장 문구 파일(판매 ③-2 설계 5-3)은 위치표와 따로 있어요.
    let notice = st
        .db
        .read(|c| crate::notice::head(c).map_err(ApiError::from))
        .await?
        .map(|(v, at, by, keys)| json!({"v": v, "at": at, "by": by, "keys": keys}));
    let Some(info) = store::loaded(&st).await? else {
        return Ok(Out(json!({
            "kit": null,
            "bg": {"all": 0, "have": 0, "failed": 0, "fetching": false},
            "checks": {"ok": 0, "fix": 0, "todo": 0},
            "notice": notice,
        })));
    };
    let row = st
        .db
        .read(|c| store::kit_row(c).map_err(ApiError::from))
        .await?;
    let kit = row
        .map(|r| json!({"v": r.v, "at": r.at, "by": r.by_name, "docs": r.docs, "pages": r.pages}));
    // 깃발을 먼저 읽어요: '받는 중 아님'을 본 뒤에 센 수는 미리 받기가 끝난 뒤의 수예요(거꾸로면 마지막 그림을
    // 받는 사이에 센 수와 '끝남'이 섞여 화면이 못 받은 그림을 잘못 보여요).
    let fetching = st.forms.fetching.load(SeqCst);
    let now = st.clock.now_ms();
    let (all, have, failed) = bg::counts(&st, &info, now);
    let i2 = std::sync::Arc::clone(&info);
    let (ok, fix, todo) = st
        .db
        .read(move |c| store::check_counts(c, &i2).map_err(ApiError::from))
        .await?;
    Ok(Out(json!({
        "kit": kit,
        "bg": {"all": all, "have": have, "failed": failed, "fetching": fetching},
        "checks": {"ok": ok, "fix": fix, "todo": todo},
        "notice": notice,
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

// ---------- 장 확인(약속 1-8) ----------

fn not_found() -> ApiError {
    ApiError::of(Code::NotFound)
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 주소의 장 번호: `0` 또는 0으로 시작하지 않는 숫자 셋까지.
fn page_no(s: &str) -> Option<usize> {
    let digits = !s.is_empty() && s.len() <= 3 && s.bytes().all(|b| b.is_ascii_digit());
    (digits && (s == "0" || !s.starts_with('0')))
        .then(|| s.parse().ok())
        .flatten()
}

/// 옮김 칸: 정수 −200~200.
fn shift(m: &Map<String, Value>, field: &str) -> Result<i64, ApiError> {
    m.get(field)
        .and_then(Value::as_i64)
        .filter(|n| (-FORMS_MOVE_MAX..=FORMS_MOVE_MAX).contains(n))
        .ok_or_else(|| bad(field))
}

/// 메모: 글 200자까지(빈 글 돼요), 줄바꿈 말고는 제어 글자 없음.
fn memo_of(m: &Map<String, Value>) -> Result<String, ApiError> {
    m.get("memo")
        .and_then(Value::as_str)
        .filter(|s| {
            s.chars().count() <= FORMS_MEMO_MAX && !s.chars().any(|c| c.is_control() && c != '\n')
        })
        .map(str::to_string)
        .ok_or_else(|| bad("memo"))
}

/// `GET /pc/api/forms/checks`: 지금 위치표의 살아 있는 줄만.
pub async fn checks_get(_: SalesGet, State(st): State<St>) -> ApiResult {
    let info = need_kit(&st).await?;
    let rows = st
        .db
        .read(move |c| store::checks_live(c, &info).map_err(ApiError::from))
        .await?;
    Ok(Out(json!({ "rows": rows })))
}

/// `PUT /pc/api/forms/checks/{doc}/{page}`: 몸 `{"fp","state","dx","dy","memo"}` → 1-8 한 줄. 기록은 바뀌었을 때만
/// (메모 글은 넣지 않아요).
pub async fn check_put(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path((doc, page)): Path<(String, String)>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let page = page_no(&page)
        .filter(|_| kit::is_doc_key(&doc))
        .ok_or_else(not_found)?;
    let info = need_kit(&st).await?;
    let want = info
        .fps
        .get(&doc)
        .and_then(|fps| fps.get(page))
        .cloned()
        .ok_or_else(not_found)?;
    let m = input::obj(&v)?;
    input::only_fields(m, &["fp", "state", "dx", "dy", "memo"])?;
    let fp = m
        .get("fp")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("fp"))?
        .to_string();
    let state = m
        .get("state")
        .and_then(Value::as_str)
        .filter(|s| matches!(*s, "todo" | "ok" | "fix"))
        .ok_or_else(|| bad("state"))?
        .to_string();
    let dx = shift(m, "dx")?;
    let dy = shift(m, "dy")?;
    let memo = memo_of(m)?;
    if fp != want {
        return Err(ApiError::of(Code::FormsStale));
    }
    let actor = g.s.actor();
    let by = g.s.name.clone();
    let now = st.clock.now_ms();
    let page = page as i64;
    let row = st
        .db
        .write(move |tx| {
            let (row, changed) =
                store::check_put(tx, &doc, page, &fp, &state, dx, dy, &memo, &by, now)?;
            if changed {
                let data = json!({"doc": doc, "page": page, "state": state, "dx": dx, "dy": dy});
                record::record(tx, FORMS_CHECK, &actor, None, None, None, None, &data, now)?;
            }
            Ok(row)
        })
        .await?;
    Ok(Out(row))
}

// ---------- 서식지 설정(약속 1-9) ----------

/// 기록에 남기는 바꾼 칸 값 하나의 길이.
const CONF_LOG_MAX: usize = 200;

/// `GET /pc/api/forms/conf`: 1-9 + `here`(직원이면 ② 접수와 같은 규칙의 오늘 매장, 아니면 `null`).
pub async fn conf_get(g: SalesGet, State(st): State<St>) -> ApiResult {
    let mut conf = st
        .db
        .read(|c| store::conf_get(c).map_err(ApiError::from))
        .await?;
    let who = crate::pc::slips::who(&g.s);
    let here = if who.office() {
        None
    } else {
        crate::slip::api::my_place(&st, &who).await?
    };
    conf["here"] = json!(here);
    Ok(Out(conf))
}

/// `PUT /pc/api/forms/conf`: 몸 = 1-9의 쓰는 칸만(보낸 칸만 바꿔요). 바뀐 게 있으면 기록 `settings_changed` 하나
/// (2차 점검 SRVREST-6: 설정 전체 글의 앞 200자가 아니라 바꾼 칸만 `changed: [{kind, k, before, after}]`로).
pub async fn conf_put(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let mut after = st
        .db
        .write(move |tx| {
            let (changed, after) = store::conf_put(tx, &v, now)?;
            if !changed.is_empty() {
                let changed: Vec<Value> = changed
                    .iter()
                    .map(|(kind, k, old, new)| {
                        json!({"kind": kind, "k": k, "before": cut(old, CONF_LOG_MAX),
                               "after": cut(new, CONF_LOG_MAX)})
                    })
                    .collect();
                let data =
                    json!({"what": "forms_conf", "id": null, "field": null, "changed": changed});
                record::record(
                    tx,
                    SETTINGS_CHANGED,
                    &actor,
                    None,
                    None,
                    None,
                    None,
                    &data,
                    now,
                )?;
            }
            Ok(after)
        })
        .await?;
    after["here"] = Value::Null;
    Ok(Out(after))
}
