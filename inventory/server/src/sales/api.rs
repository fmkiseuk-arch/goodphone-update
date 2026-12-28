//! 판매 주소(약속 2·3장): 앱 `/api/v1/sales/*`, PC `/pc/api/sales/*`, 그림 `/pc/sales/img/{img}`. 답 모양은
//! 앱과 PC가 같아요. 앱 답에는 금지 키가 없어요(자료 묶음은 `snap`, 관리 값은 `values`).

use super::detail::{self, DetailKey};
use super::fetch::{self, Why};
use super::{img, store, ADMIN_KEYS};
use crate::auth::key::Key;
use crate::error::{ApiError, Code};
use crate::events::{Actor, SALES_FETCH};
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::limits::DRAIN_MAX;
use crate::pc::gate::{pass, AdminGet, AdminWrite, OfficeGet, OfficeWrite, SalesGet};
use crate::pc::input;
use crate::pc::record;
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use axum::http::header::{CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, PoisonError};

type Q = Result<Query<HashMap<String, String>>, QueryRejection>;

/// 받기 기록 목록의 줄 수(약속 3-2).
const RUNS_SHOWN: usize = 30;
/// 제로노트 주소의 가장 긴 글(약속 3-6).
const SOURCE_MAX: usize = 200;

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

fn query(q: Q) -> Result<HashMap<String, String>, ApiError> {
    q.map(|Query(m)| m)
        .map_err(|_| ApiError::of(Code::BadRequest))
}

/// 묻는 값의 번호(0 이상 10진 정수 글). 없으면 `None`, 틀리면 400 `field`.
fn num(q: &HashMap<String, String>, field: &str) -> Result<Option<i64>, ApiError> {
    match q.get(field) {
        None => Ok(None),
        Some(s) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => {
            s.parse().map(Some).map_err(|_| bad(field))
        }
        Some(_) => Err(bad(field)),
    }
}

// ---------- 공통 답 ----------

/// 마지막 성공 판(번호, 자료 묶음). 기억에 있으면 그것, 없으면 파일을 읽어 기억해요. 성공 판이 없거나 파일을
/// 못 읽으면 404 `sales_no_data`.
pub(crate) async fn latest_snap(st: &St) -> Result<(i64, Arc<Value>), ApiError> {
    let id = st
        .db
        .read(|c| store::latest_ok(c).map_err(ApiError::from))
        .await?
        .ok_or_else(|| ApiError::of(Code::SalesNoData))?;
    let lock = || {
        st.sales
            .latest
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    };
    if let Some((have, snap)) = lock().as_ref() {
        if *have == id {
            return Ok((id, Arc::clone(snap)));
        }
    }
    let dir = st.cfg.data_dir.clone();
    let snap = tokio::task::spawn_blocking(move || store::snap_read(&dir, id))
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or_else(|| ApiError::of(Code::SalesNoData))?;
    let snap = Arc::new(snap);
    *lock() = Some((id, Arc::clone(&snap)));
    Ok((id, snap))
}

/// `sales/data?have=`(약속 2-2). 단말마다의 공시 알림은 많으면 답에서만 한 줄로 묶어요.
async fn data_json(st: &St, q: Q) -> Result<Value, ApiError> {
    let have = num(&query(q)?, "have")?;
    let (id, snap) = latest_snap(st).await?;
    if have == Some(id) {
        return Ok(json!({ "id": id, "same": true }));
    }
    let mut out = json!({ "id": id, "same": false, "snap": *snap });
    if let Some(Value::Array(notes)) = out.pointer_mut("/snap/notes") {
        fetch::fold_sup_notes(notes);
    }
    Ok(out)
}

/// `sales/admin?have=`(약속 2-3).
async fn admin_json(st: &St, q: Q) -> Result<Value, ApiError> {
    let have = num(&query(q)?, "have")?;
    let (rev, values) = st
        .db
        .read(|c| store::admin_all(c).map_err(ApiError::from))
        .await?;
    if have == Some(rev) {
        return Ok(json!({ "rev": rev, "same": true }));
    }
    Ok(json!({ "rev": rev, "same": false, "values": values }))
}

/// `sales/detail?kind=…`(약속 2-4).
async fn detail_json(st: &St, q: Q) -> Result<Value, ApiError> {
    let q = query(q)?;
    let text = |k: &str| q.get(k).cloned().unwrap_or_default();
    let key = match q.get("kind").map(String::as_str) {
        Some("plan") => DetailKey::Plan(num(&q, "id")?.ok_or_else(|| bad("id"))?),
        Some("device") => DetailKey::Device(text("car"), text("code")),
        Some("wired") => DetailKey::Wired(text("wcar"), text("key")),
        _ => return Err(bad("kind")),
    };
    if !key.valid() {
        return Err(ApiError::of(Code::BadRequest));
    }
    Ok(json!({ "detail": detail::detail(st, key).await? }))
}

pub(crate) fn nosniff(mut res: Response) -> Response {
    res.headers_mut()
        .insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

/// 그림 답(약속 1-5): 성공·실패 모두 `nosniff`.
async fn img_answer(st: &St, id: &str) -> Response {
    match img::image(st, id).await {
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

// ---------- 앱 ----------

/// `GET /api/v1/sales/data`.
pub async fn app_data(_: Gate, _: Key, State(st): State<St>, q: Q) -> ApiResult {
    Ok(Out(data_json(&st, q).await?))
}

/// `GET /api/v1/sales/admin`.
pub async fn app_admin(_: Gate, _: Key, State(st): State<St>, q: Q) -> ApiResult {
    Ok(Out(admin_json(&st, q).await?))
}

/// `GET /api/v1/sales/detail`.
pub async fn app_detail(_: Gate, _: Key, State(st): State<St>, q: Q) -> ApiResult {
    Ok(Out(detail_json(&st, q).await?))
}

/// `GET /api/v1/sales/img/{img}`.
pub async fn app_img(
    g: Result<Gate, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    Path(id): Path<String>,
) -> Response {
    if let Err(e) = g.and(key.map(|_| ())) {
        return nosniff(e.into_response());
    }
    img_answer(&st, &id).await
}

// ---------- PC ----------
// 판매 읽기 다섯(data·admin·detail·img, 화면 U2부터 changes)은 직원도 돼요(`SalesGet`, 약속 3-1). 나머지는 지금 PC 문지기예요.

/// `GET /pc/api/sales/data`.
pub async fn pc_data(_: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    Ok(Out(data_json(&st, q).await?))
}

/// `GET /pc/api/sales/admin`.
pub async fn pc_admin(_: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    Ok(Out(admin_json(&st, q).await?))
}

/// `GET /pc/api/sales/detail`.
pub async fn pc_detail(_: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    Ok(Out(detail_json(&st, q).await?))
}

/// `GET /pc/sales/img/{img}`(API 층 밖).
pub async fn pc_img(
    g: Result<SalesGet, ApiError>,
    State(st): State<St>,
    Path(id): Path<String>,
) -> Response {
    if let Err(e) = g {
        return nosniff(e.into_response());
    }
    img_answer(&st, &id).await
}

/// `GET /pc/api/sales/runs`(약속 3-2).
pub async fn runs(_: OfficeGet, State(st): State<St>) -> ApiResult {
    let running = *st
        .sales
        .running
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let (base, latest, list) = st
        .db
        .read(|c| {
            Ok((
                store::source_get(c)?,
                store::latest_ok(c)?,
                store::runs_recent(c, RUNS_SHOWN)?,
            ))
        })
        .await?;
    Ok(Out(json!({
        "running": running,
        "source_set": !base.is_empty(),
        "latest_id": latest,
        "runs": list,
    })))
}

/// `GET /pc/api/sales/changes?run=`(약속 3-3): `run`이 없으면 가장 최근 성공한 받기. 직원도 읽어요(화면 U2).
pub async fn changes(_: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    let run = num(&query(q)?, "run")?;
    let v = st
        .db
        .read(move |c| {
            let run = match run {
                Some(r) => r,
                None => store::latest_ok(c)?.ok_or_else(|| ApiError::of(Code::NotFound))?,
            };
            let against: Option<Option<i64>> = rusqlite::OptionalExtension::optional(c.query_row(
                "SELECT against FROM sales_runs WHERE run = ?1",
                [run],
                |r| r.get(0),
            ))?;
            let Some(against) = against else {
                return Err(ApiError::of(Code::NotFound));
            };
            Ok(json!({
                "run": run,
                "against": against,
                "lines": store::changes_of(c, run)?,
            }))
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/sales/fetch`(약속 3-4): 몸 `{}`. 새로 시작했으면 기록 `sales_fetch {run}`.
pub async fn fetch_now(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    input::only_fields(input::obj(&v)?, &[])?;
    let name = g.s.name.clone();
    let st2 = Arc::clone(&st);
    let (run, started) =
        tokio::task::spawn_blocking(move || fetch::start(&st2, &name, Why::Manual))
            .await
            .map_err(|_| ApiError::of(Code::Internal))??;
    if started {
        let actor = g.s.actor();
        let now = st.clock.now_ms();
        st.db
            .write(move |tx| {
                record::record(
                    tx,
                    SALES_FETCH,
                    &actor,
                    None,
                    None,
                    None,
                    None,
                    &json!({ "run": run }),
                    now,
                )?;
                Ok(())
            })
            .await?;
    }
    Ok(Out(json!({ "run": run, "started": started })))
}

/// `PUT /pc/api/sales/admin/{key}`(약속 3-5): 몸 `{ "value": … }`, 답 `{ "rev" }`. 바뀌면 기록(바뀐 것만).
pub async fn put_admin(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(key): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    if !ADMIN_KEYS.contains(&key.as_str()) {
        drain(body, DRAIN_MAX).await;
        return Err(ApiError::of(Code::NotFound));
    }
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &["value"])?;
    let value = m.get("value").cloned().ok_or_else(|| bad("value"))?;
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let rev = st
        .db
        .write(move |tx| {
            let (_, before) = store::admin_all(tx)?;
            let old = before.get(&key).cloned().unwrap_or(Value::Null);
            match store::admin_put(tx, &key, &value, now)? {
                Some(rev) => {
                    let (before, after) = super::text::changed_text(&old, &value);
                    record::setting(
                        tx,
                        &actor,
                        "sales_admin",
                        Value::Null,
                        Some(&key),
                        json!(before),
                        json!(after),
                        now,
                    )?;
                    Ok(rev)
                }
                None => Ok(store::admin_all(tx)?.0),
            }
        })
        .await?;
    Ok(Out(json!({ "rev": rev })))
}

/// `GET /pc/api/sales/source`(약속 3-6, 관리자만).
pub async fn get_source(_: AdminGet, State(st): State<St>) -> ApiResult {
    let base = st
        .db
        .read(|c| store::source_get(c).map_err(ApiError::from))
        .await?;
    Ok(Out(json!({ "base": base })))
}

/// 적은 제로노트 주소를 보고 끝 `/`를 지운 글(약속 3-6). 빈 글은 끄기예요.
pub fn clean_source(v: &Value) -> Result<String, ApiError> {
    let s = v.as_str().ok_or_else(|| bad("base"))?;
    if s.is_empty() {
        return Ok(String::new());
    }
    let ok = s.chars().count() <= SOURCE_MAX
        && s.starts_with("https://")
        && !s.contains(['?', '#', '@', '\\'])
        && !s.chars().any(|c| c.is_whitespace() || c.is_control());
    if !ok {
        return Err(bad("base"));
    }
    let out = s.trim_end_matches('/');
    let host = out["https://".len().min(out.len())..]
        .split('/')
        .next()
        .unwrap_or("");
    if host.is_empty() {
        return Err(bad("base"));
    }
    Ok(out.to_string())
}

/// `PUT /pc/api/sales/source`(약속 3-6, 관리자만): 몸 `{ "base" }`, 답 `{}`. 바뀌면 기록(주소 글은 남기지 않아요).
pub async fn put_source(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &["base"])?;
    let base = clean_source(m.get("base").unwrap_or(&Value::Null))?;
    let actor: Actor = g.s.actor();
    let now = st.clock.now_ms();
    st.db
        .write(move |tx| {
            if store::source_put(tx, &base, now)? {
                record::setting(
                    tx,
                    &actor,
                    "sales_source",
                    Value::Null,
                    None,
                    json!("(바뀜)"),
                    json!("(바뀜)"),
                    now,
                )?;
            }
            Ok(())
        })
        .await?;
    Ok(Out(json!({})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_rules() {
        assert_eq!(clean_source(&json!("")).unwrap(), "");
        assert_eq!(
            clean_source(&json!("https://zn.example.com//")).unwrap(),
            "https://zn.example.com"
        );
        assert_eq!(
            clean_source(&json!("https://zn.example.com/sub")).unwrap(),
            "https://zn.example.com/sub"
        );
        for bad in [
            "http://zn.example.com",
            "https://",
            "https:///x",
            "https://zn.example.com/?a",
            "https://zn.example.com/#a",
            "https://u@zn.example.com",
            "https://zn.example.com/ a",
        ] {
            assert!(clean_source(&json!(bad)).is_err(), "{bad}");
        }
        assert!(clean_source(&json!(1)).is_err());
    }
}
