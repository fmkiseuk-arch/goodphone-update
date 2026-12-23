//! PC 묶음(약속 2-7, 2-9, 2-10): 고르기 목록(`GET /lists`), 묶음 목록(`GET /batches?state=`), 묶음 보기
//! (`GET /batches/{batch_id}`), [확인]·[반려]·[빼기]·통신사 한꺼번에.

use super::gate::{pass, path_id, path_uuid, OfficeGet, OfficeWrite};
use super::input;
use super::naming::{forget_taught, remember_confirmed};
use super::record::record;
use super::view;
use crate::clock::{kst_date, kst_day_start_ms};
use crate::error::{ApiError, Code};
use crate::events::{COST_SET, PK_DONE, UNIT_EDITED};
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::intake::arrows::{self, Arrow};
use crate::intake::body::RECEIVE_METHODS;
use crate::limits::{DRAIN_MAX, RECENT_MAX_DAYS};
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::collections::HashMap;

/// `GET /pc/api/lists`: 사용 중인 위치(`sort`, 이름 차례)·통신사·결제·받은 방법.
pub async fn lists(_g: OfficeGet, State(st): State<St>) -> ApiResult {
    let places = st.db.read(|c| Ok(active_places(c)?)).await?;
    Ok(Out(json!({
        "places": places,
        "carriers": st.settings.carriers(),
        "payment_methods": st.settings.payment_methods(),
        "receive_methods": RECEIVE_METHODS,
    })))
}

pub fn active_places(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(
        "SELECT place_id, name FROM places WHERE active = 1 AND deleted = 0 ORDER BY sort, name",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(json!({ "place_id": r.get::<_, i64>(0)?, "name": r.get::<_, String>(1)? }))
    })?;
    rows.collect()
}

const DAY_MS: i64 = 86_400_000;

/// [최근 확인]의 거르기(화면 U3). `from`·`to`(한국 날짜)는 둘 다 있거나 둘 다 없어요: 하나만 오면 없는 쪽 400,
/// 모양이 틀리면 그 칸 400, `to`가 `from`보다 앞이면 `to` 400, `from`이 서버 오늘보다 `RECENT_MAX_DAYS`일 넘게
/// 앞이면 `from` 400. `supplier_id`는 정수, `pk`는 `todo`만 받아요.
fn list_filter(q: &mut HashMap<String, String>, now_ms: i64) -> Result<view::ListFilter, ApiError> {
    let bad = |field: &str| ApiError::of(Code::BadRequest).field(field);
    let from_ms = match (q.remove("from"), q.remove("to")) {
        (None, None) => None,
        (Some(_), None) => return Err(bad("to")),
        (None, Some(_)) => return Err(bad("from")),
        (Some(from), Some(to)) => {
            let start = kst_day_start_ms(&from).ok_or_else(|| bad("from"))?;
            let last = kst_day_start_ms(&to).ok_or_else(|| bad("to"))?;
            if last < start {
                return Err(bad("to"));
            }
            let today = kst_day_start_ms(&kst_date(now_ms)).ok_or_else(|| bad("from"))?;
            if start < today - RECENT_MAX_DAYS * DAY_MS {
                return Err(bad("from"));
            }
            Some((start, last + DAY_MS))
        }
    };
    let supplier_id = match q.remove("supplier_id") {
        None => None,
        Some(raw) => Some(raw.parse::<i64>().map_err(|_| bad("supplier_id"))?),
    };
    let pk_todo = match q.remove("pk").as_deref() {
        None => false,
        Some("todo") => true,
        Some(_) => return Err(bad("pk")),
    };
    Ok(view::ListFilter {
        from_ms,
        supplier_id,
        pk_todo,
    })
}

/// `GET /pc/api/batches?state=`: `state`가 없으면 `pending`, `pending`·`confirmed`·`rejected`가 아니면 400.
/// `confirmed`이면 `list_filter`의 거르기를 받아요.
pub async fn list(
    g: OfficeGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let bad = || ApiError::of(Code::BadRequest).field("state");
    let Ok(Query(mut q)) = query else {
        return Err(bad());
    };
    let state = q.remove("state").unwrap_or_else(|| "pending".to_string());
    if !matches!(state.as_str(), "pending" | "confirmed" | "rejected") {
        return Err(bad());
    }
    let now = st.clock.now_ms();
    let filter = if state == "confirmed" {
        list_filter(&mut q, now)?
    } else {
        view::ListFilter::default()
    };
    let viewer = g.s;
    let v = st
        .db
        .read(move |c| Ok(view::list(c, &state, now, &viewer, &filter)?))
        .await?;
    Ok(Out(v))
}

/// `GET /pc/api/batches/{batch_id}`: 묶음 보기. 없으면 404.
pub async fn get(g: OfficeGet, State(st): State<St>, Path(batch_id): Path<String>) -> ApiResult {
    let batch_id = path_uuid(&batch_id)?;
    let now = st.clock.now_ms();
    let st2 = st.clone();
    let viewer = g.s;
    let v = st
        .db
        .read(move |c| view::batch_view(c, &st2.cfg, &batch_id, &viewer, now))
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/batches/{batch_id}/confirm`(본문은 읽어 버려요). 한 쓰기 안에서: 없음 404 → 내 묶음 403
/// `own_batch` → `pending` 폰 없음 409 `bad_state` → 거래처·모델·통신사가 걸리면 409 `confirm_blocked`
/// (`blockers`) → `pending` 폰 모두 `stock` → 입고가 채우기 → `{state, stock_count, cost_wait_count}`.
pub async fn confirm(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    drain(body, DRAIN_MAX).await;
    let batch_id = path_uuid(&raw)?;
    let now = st.clock.now_ms();
    let viewer = g.s;
    let v = st
        .db
        .write(move |tx| {
            let exists: Option<i64> = tx
                .query_row(
                    "SELECT 1 FROM batches WHERE batch_id = ?1 AND deleted = 0",
                    [&batch_id],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_none() {
                return Err(ApiError::of(Code::NotFound));
            }
            let blockers = view::confirm_blockers(tx, &batch_id, &viewer)?;
            if blockers.contains(&"own_batch") {
                return Err(ApiError::of(Code::OwnBatch));
            }
            if blockers.contains(&"not_pending") {
                return Err(ApiError::of(Code::BadState));
            }
            if !blockers.is_empty() {
                return Err(ApiError::of(Code::ConfirmBlocked).with("blockers", json!(blockers)));
            }
            let actor = viewer.actor();
            let applied = arrows::apply(tx, &batch_id, None, Arrow::Confirm, &actor, None, now)?;
            // 재고가 된 폰과 확인 표시만 붙은 나간 폰 모두 원가를 채워요(2단계 설계 3-1).
            let mut cost_wait = 0;
            for unit_id in applied.moved.iter().chain(&applied.stamped_sold) {
                if !fill_release_price(tx, &batch_id, *unit_id, &actor, now)? {
                    cost_wait += 1;
                }
            }
            // 붙여 넣은 폰의 바코드와 글을 기억해 다음에는 저절로 맞게 해요(붙여넣기 입고 설계 3-8).
            let confirmed = applied.moved.iter().chain(&applied.stamped_sold);
            let confirmed = confirmed.copied().collect();
            remember_confirmed(tx, &batch_id, &confirmed, &actor, now)?;
            let state: String = tx.query_row(
                "SELECT state FROM batches WHERE batch_id = ?1",
                [&batch_id],
                |r| r.get(0),
            )?;
            Ok(json!({
                "state": state,
                "stock_count": applied.moved.len(),
                "sold_count": applied.stamped_sold.len(),
                "cost_wait_count": cost_wait,
            }))
        })
        .await?;
    Ok(Out(v))
}

/// [확인]으로 옮긴 폰 하나의 입고가: 이미 있으면 그대로, 없는데 거래처가 `release_price`이고 모델의 출고가를
/// 알면 그 값(`cost_auto = 1`, `cost_set` 기록). 입고가가 있으면 `true`(원가 대기가 아니에요).
fn fill_release_price(
    tx: &Transaction,
    batch_id: &str,
    unit_id: i64,
    actor: &crate::events::Actor,
    now: i64,
) -> Result<bool, ApiError> {
    let (cost, place_id, rule, price): (Option<i64>, i64, Option<String>, Option<i64>) = tx
        .query_row(
            "SELECT u.cost, u.place_id, s.cost_rule, n.release_price
             FROM units u
             JOIN batches b ON b.batch_id = u.batch_id
             LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
             LEFT JOIN models m ON m.model_id = u.model_id
             LEFT JOIN model_names n ON n.model_name_id = m.model_name_id
             WHERE u.unit_id = ?1",
            [unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
    if cost.is_some() {
        return Ok(true);
    }
    let (Some("release_price"), Some(price)) = (rule.as_deref(), price) else {
        return Ok(false);
    };
    tx.execute(
        "UPDATE units SET cost = ?2, cost_auto = 1 WHERE unit_id = ?1",
        params![unit_id, price],
    )?;
    record(
        tx,
        COST_SET,
        actor,
        Some(batch_id),
        Some(unit_id),
        Some(place_id),
        None,
        &json!({ "before": null, "after": price, "auto": true }),
        now,
    )?;
    Ok(true)
}

/// `POST /pc/api/batches/{batch_id}/reject` `{reason}`: 그 묶음의 `pending` 폰 모두 반려 → 묶음 보기.
/// 등록한 본인도 돼요.
pub async fn reject(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (batch_id, body) = pass(path_uuid(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let reason = input::reason(input::obj(&v)?)?;
    let now = st.clock.now_ms();
    let viewer = g.s;
    let st2 = st.clone();
    let v = st
        .db
        .write(move |tx| {
            let actor = viewer.actor();
            arrows::apply(
                tx,
                &batch_id,
                None,
                Arrow::RejectBatch,
                &actor,
                Some(&reason),
                now,
            )?;
            forget_taught(tx, &batch_id, &actor, now)?;
            view::batch_view(tx, &st2.cfg, &batch_id, &viewer, now)
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/batches/{batch_id}/pk-done` `{done}`(화면 U3): 확인된 묶음에 '폰클 넣음' 표시를 하거나 지워요.
/// 없음 404 → 확인 전 409 `bad_state` → `done`이 참/거짓이 아님 400 `done` → 시험 묶음에 넣음 409 `bad_state`(지우기는
/// 돼요) → 같은 값이면 그대로(기록 없음) → 표시 `pk_done_at`·`pk_done_by` 또는 둘 다 지움 + `pk_done` 기록 → 묶음 보기.
pub async fn pk_done(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (batch_id, body) = pass(path_uuid(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let done = input::obj(&v)?.get("done").cloned();
    let now = st.clock.now_ms();
    let viewer = g.s;
    let st2 = st.clone();
    let v = st
        .db
        .write(move |tx| {
            let found: Option<(String, Option<i64>, bool)> = tx
                .query_row(
                    "SELECT state, pk_done_at, test FROM batches WHERE batch_id = ?1 AND deleted = 0",
                    [&batch_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let (state, at, test) = found.ok_or_else(|| ApiError::of(Code::NotFound))?;
            if state != "confirmed" {
                return Err(ApiError::of(Code::BadState));
            }
            let Some(Value::Bool(done)) = done else {
                return Err(ApiError::of(Code::BadRequest).field("done"));
            };
            // 시험 묶음은 폰클에 올리지 않아요(대량입고 파일·목록의 넣음 표시와 같게, 점검 MFLOWSTOCK-7). 예전에
            // 찍힌 표시는 지울 수 있어요.
            if test && done {
                return Err(ApiError::of(Code::BadState));
            }
            if done != at.is_some() {
                let actor = viewer.actor();
                if done {
                    tx.execute(
                        "UPDATE batches SET pk_done_at = ?2, pk_done_by = ?3 WHERE batch_id = ?1",
                        params![batch_id, now, viewer.display],
                    )?;
                } else {
                    tx.execute(
                        "UPDATE batches SET pk_done_at = NULL, pk_done_by = NULL WHERE batch_id = ?1",
                        [&batch_id],
                    )?;
                }
                record(
                    tx,
                    PK_DONE,
                    &actor,
                    Some(batch_id.as_str()),
                    None,
                    None,
                    None,
                    &json!({ "done": done }),
                    now,
                )?;
            }
            view::batch_view(tx, &st2.cfg, &batch_id, &viewer, now)
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/units/{unit_id}/remove` `{reason}`: 그 폰만 반려(`pending`일 때만) → 폰 한 대.
pub async fn remove(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (unit_id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let reason = input::reason(input::obj(&v)?)?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let st2 = st.clone();
    let v = st
        .db
        .write(move |tx| {
            let batch_id: Option<String> = tx
                .query_row(
                    "SELECT batch_id FROM units WHERE unit_id = ?1 AND deleted = 0",
                    [unit_id],
                    |r| r.get(0),
                )
                .optional()?;
            let batch_id = batch_id.ok_or_else(|| ApiError::of(Code::NotFound))?;
            arrows::apply(
                tx,
                &batch_id,
                Some(unit_id),
                Arrow::RemoveUnit,
                &actor,
                Some(&reason),
                now,
            )?;
            forget_taught(tx, &batch_id, &actor, now)?;
            view::unit_json(tx, &st2.cfg, unit_id, now)?.ok_or_else(|| ApiError::of(Code::NotFound))
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/batches/{batch_id}/carrier` `{carrier, only_unknown}`: 그 묶음의 `pending`·`stock` 폰과 확인 전에
/// 팔린 폰 가운데 통신사가 다른 것(`only_unknown`이면 `unknown`인 것만)을 바꾸고 폰마다 `unit_edited` → `{updated}`.
pub async fn carrier(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (batch_id, body) = pass(path_uuid(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let carrier = input::carrier(&st, m.get("carrier").unwrap_or(&Value::Null), "carrier")?;
    let only_unknown = input::flag(m.get("only_unknown"), "only_unknown")?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let updated = st
        .db
        .write(move |tx| {
            let exists: Option<i64> = tx
                .query_row(
                    "SELECT 1 FROM batches WHERE batch_id = ?1 AND deleted = 0",
                    [&batch_id],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_none() {
                return Err(ApiError::of(Code::NotFound));
            }
            let picked: Vec<(i64, String, i64)> = {
                let mut stmt = tx.prepare(
                    "SELECT unit_id, carrier, place_id FROM units
                     WHERE batch_id = ?1 AND deleted = 0
                       AND (state IN ('pending','stock') OR (state = 'out' AND confirmed_at IS NULL))
                       AND carrier <> ?2 AND (?3 = 0 OR carrier = 'unknown')
                     ORDER BY unit_id",
                )?;
                let rows = stmt.query_map(params![batch_id, carrier, only_unknown], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            for (unit_id, before, place_id) in &picked {
                tx.execute(
                    "UPDATE units SET carrier = ?2 WHERE unit_id = ?1",
                    params![unit_id, carrier],
                )?;
                record(
                    tx,
                    UNIT_EDITED,
                    &actor,
                    Some(&batch_id),
                    Some(*unit_id),
                    Some(*place_id),
                    None,
                    &json!({ "field": "carrier", "before": before, "after": carrier }),
                    now,
                )?;
            }
            Ok(picked.len())
        })
        .await?;
    Ok(Out(json!({ "updated": updated })))
}
