//! PC 관리자: 폰·브라우저 목록과 승인·거절·해제·공용, 되돌리기 셋(약속 2-13, 설계 4-3·6-4). 기기 일은 1A의
//! `auth::devices`가, 상태 화살표는 `intake::arrows::apply`가 해요. 권한(관리자)과 사유(1~200자)는 여기서 먼저 봐요.

use super::gate::{pass, path_id, path_uuid, AdminGet, AdminWrite};
use super::input;
use super::view;
use crate::auth::{devices, key};
use crate::error::{ApiError, Code};
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::intake::arrows::{self, Arrow};
use crate::limits::DRAIN_MAX;
use crate::St;
use axum::body::Body;
use axum::extract::{Path, State};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

/// 기기 하나(`?1`)의 마지막 일의 앱 판과 받은 때: 그 기기가 등록한 묶음과 한 일 가운데 가장 늦게 받은 것(화면 U1).
/// 표마다 기기 번호 찾아보기(판 4)로 가장 늦은 한 줄만 읽고 둘 가운데 늦은 것을 골라요(표 전체를 훑지 않아요).
pub const APP_VERSION_SQL: &str = "SELECT app_version, at FROM (
     SELECT * FROM (SELECT app_version, received_at AS at FROM batches
                     WHERE reg_device_id = ?1 AND app_version IS NOT NULL
                     ORDER BY received_at DESC LIMIT 1)
     UNION ALL
     SELECT * FROM (SELECT app_version, received_at AS at FROM actions
                     WHERE actor_device_id = ?1 AND app_version IS NOT NULL
                     ORDER BY received_at DESC LIMIT 1))
 ORDER BY at DESC LIMIT 1";

/// 기기 줄(약속 2-13) `{device_id, kind, person, state, shared, model, first_seen_at, last_seen_at, approved_by,
/// replaces, as}`. `replaces`는 대기 중인 앱 기기면 승인할 때 해제될 그 사람의 지금 폰(`approved`·공용 아님 가운데
/// `device_id`가 가장 작은 것)의 `{device_id, model}`, 없거나 PC면 `null`. `as`는 PC 줄이면 그 기기의 가장 최근
/// PC 세션·대기표의 역할(`office`·`staff`·`admin`), 없거나 앱 줄이면 `null`(판매 ① 약속 3-7). 없으면 `None`.
pub fn device_row(conn: &Connection, device_id: i64) -> rusqlite::Result<Option<Value>> {
    let row = conn
        .query_row(
            "SELECT device_id, kind, person, state, shared, model, first_seen_at, last_seen_at,
                    approved_by
             FROM devices WHERE device_id = ?1 AND deleted = 0",
            [device_id],
            |r| {
                Ok(json!({
                    "device_id": r.get::<_, i64>(0)?,
                    "kind": r.get::<_, String>(1)?,
                    "person": r.get::<_, Option<String>>(2)?,
                    "state": r.get::<_, String>(3)?,
                    "shared": r.get::<_, bool>(4)?,
                    "model": r.get::<_, Option<String>>(5)?,
                    "first_seen_at": r.get::<_, i64>(6)?,
                    "last_seen_at": r.get::<_, i64>(7)?,
                    "approved_by": r.get::<_, Option<String>>(8)?,
                }))
            },
        )
        .optional()?;
    let Some(mut row) = row else {
        return Ok(None);
    };
    let replaces = if row["kind"] == "app" && row["state"] == "pending" {
        conn.query_row(
            "SELECT device_id, model FROM devices
             WHERE kind = 'app' AND state = 'approved' AND shared = 0 AND deleted = 0
               AND person = ?1 AND device_id <> ?2
             ORDER BY device_id LIMIT 1",
            params![row["person"].as_str(), device_id],
            |r| {
                Ok(json!({
                    "device_id": r.get::<_, i64>(0)?,
                    "model": r.get::<_, Option<String>>(1)?,
                }))
            },
        )
        .optional()?
        .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    row["replaces"] = replaces;
    row["as"] = if row["kind"] == "pc" {
        conn.query_row(
            "SELECT role FROM sessions
             WHERE device_id = ?1 AND scope = 'pc' AND kind IN ('key', 'wait')
             ORDER BY created_at DESC, session_id DESC LIMIT 1",
            [device_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten()
        .map_or(Value::Null, Value::from)
    } else {
        Value::Null
    };
    // 요청 시각(화면 U1): 대기 줄은 그 기기의 마지막 대기표 때(해제 뒤 다시 기다리면 새 때), 그 밖은 처음 본 때.
    let first_seen = row["first_seen_at"].as_i64().unwrap_or(0);
    let requested_at = if row["state"] == "pending" {
        conn.query_row(
            "SELECT MAX(created_at) FROM sessions WHERE device_id = ?1 AND kind = 'wait'",
            [device_id],
            |r| r.get::<_, Option<i64>>(0),
        )?
        .unwrap_or(first_seen)
    } else {
        first_seen
    };
    row["requested_at"] = json!(requested_at);
    // 마지막 앱 판(화면 U1, 점검 MFLOWADMIN-6): 앱이 요청에 보낸 판(판이 바뀐 때)과 그 기기가 등록한 묶음·한 일의 판
    // 가운데 늦게 받은 것(같은 때면 요청의 판). 요청의 판이 그 기기를 처음 본 때보다 먼저 적혔으면(예전에 같은 번호를
    // 쓴 기기의 것) 보지 않아요. 없으면 null.
    // PC [입고하기]의 묶음에는 앱 판 대신 `pc`가 적혀 있어서 앱 줄만 봐요.
    let work = conn
        .query_row(APP_VERSION_SQL, [device_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })
        .optional()?
        .filter(|_| row["kind"] == "app");
    let first_seen_at = row["first_seen_at"].as_i64().unwrap_or(i64::MAX);
    let seen = key::seen_app_version(conn, device_id)?.filter(|(_, at)| *at >= first_seen_at);
    let app_version = match (seen, work) {
        (Some((seen, seen_at)), Some((work, work_at))) => {
            Some(if work_at > seen_at { work } else { seen })
        }
        (Some((seen, _)), None) => Some(seen),
        (None, work) => work.map(|(work, _)| work),
    };
    row["app_version"] = json!(app_version);
    Ok(Some(row))
}

/// `GET /pc/api/devices`(관리자) → `{devices}`: `pending` → `approved` → `released` → `rejected`, 그 안은
/// `last_seen_at` 늦은 것부터(같으면 `device_id` 큰 것부터).
pub async fn list_devices(_g: AdminGet, State(st): State<St>) -> ApiResult {
    let rows = st
        .db
        .read(|c| {
            let ids: Vec<i64> = {
                let mut stmt = c.prepare(
                    "SELECT device_id FROM devices WHERE deleted = 0
                     ORDER BY CASE state WHEN 'pending' THEN 0 WHEN 'approved' THEN 1
                                         WHEN 'released' THEN 2 ELSE 3 END,
                              last_seen_at DESC, device_id DESC",
                )?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some(row) = device_row(c, id)? {
                    out.push(row);
                }
            }
            Ok(out)
        })
        .await?;
    Ok(Out(json!({ "devices": rows })))
}

/// 기기 일 넷.
#[derive(Clone, Copy)]
enum DeviceAction {
    Approve,
    Reject,
    Release,
    Share,
}

/// 문지기 → 본문 읽기 → 주소 자리 → `auth::devices`의 그 일 → 기기 줄(`approve`는 `released_device_id`를 더해요).
/// 본문은 `approve`의 `person`(화면에 보인 사람)만 봐요. 묻는 동안 다른 사람이 그 폰으로 로그인했으면 승인하지 않아요
/// (최종 점검 ROLE-2). 없거나 읽지 못하면 견주지 않아요(열려 있던 예전 화면). 나머지 셋은 읽어 버려요.
async fn device_action(
    g: Result<AdminWrite, ApiError>,
    st: St,
    raw: String,
    body: Body,
    action: DeviceAction,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let shown: Option<String> = match action {
        DeviceAction::Approve => ApiJson::read(body)
            .await
            .ok()
            .and_then(|v| v["person"].as_str().map(str::to_string)),
        _ => {
            drain(body, DRAIN_MAX).await;
            None
        }
    };
    let id = path_id(&raw)?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            if let Some(shown) = &shown {
                let waiting: Option<String> = tx
                    .query_row(
                        "SELECT person FROM devices
                         WHERE device_id = ?1 AND state = 'pending' AND deleted = 0",
                        [id],
                        |r| r.get(0),
                    )
                    .optional()?
                    .flatten();
                if waiting.is_some_and(|w| w != *shown) {
                    return Err(ApiError::of(Code::BadState).msg(
                        "그 사이 다른 사람이 이 폰으로 승인을 요청했어요. 목록을 다시 보고 눌러 주세요",
                    ));
                }
            }
            let released = match action {
                DeviceAction::Approve => Some(devices::approve(tx, id, &actor, now)?),
                DeviceAction::Reject => {
                    devices::reject(tx, id, &actor, now)?;
                    None
                }
                DeviceAction::Release => {
                    devices::release(tx, id, &actor, now)?;
                    None
                }
                DeviceAction::Share => {
                    devices::share(tx, id, &actor, now)?;
                    None
                }
            };
            let mut row = device_row(tx, id)?.ok_or_else(|| ApiError::of(Code::NotFound))?;
            if let Some(released) = released {
                row["released_device_id"] = json!(released);
            }
            Ok(row)
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/devices/{device_id}/approve`.
pub async fn approve(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    device_action(g, st, raw, body, DeviceAction::Approve).await
}

/// `POST /pc/api/devices/{device_id}/reject`.
pub async fn reject(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    device_action(g, st, raw, body, DeviceAction::Reject).await
}

/// `POST /pc/api/devices/{device_id}/release`.
pub async fn release(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    device_action(g, st, raw, body, DeviceAction::Release).await
}

/// `POST /pc/api/devices/{device_id}/share`.
pub async fn share(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    device_action(g, st, raw, body, DeviceAction::Share).await
}

/// 묶음 되돌리기 둘의 몸통: 문지기 → 주소 자리 → 사유 → 화살표 → 묶음 보기.
async fn undo_batch(
    g: Result<AdminWrite, ApiError>,
    st: St,
    raw: String,
    body: Body,
    arrow: Arrow,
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
            // 폰클에서 들여온 묶음은 [지난 들여오기]에서만 되돌려요(폰클 들여오기 설계 2-7).
            let imported: bool = tx
                .query_row(
                    "SELECT import_id IS NOT NULL FROM batches WHERE batch_id = ?1",
                    [&batch_id],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or(false);
            if imported {
                return Err(ApiError::of(Code::BadState).msg(
                    "폰클에서 들여온 묶음이에요. [폰클 가져오기]의 지난 들여오기에서 되돌려요",
                ));
            }
            let actor = viewer.actor();
            let applied = arrows::apply(tx, &batch_id, None, arrow, &actor, Some(&reason), now)?;
            let mut v = view::batch_view(tx, &st2.cfg, &batch_id, &viewer, now)?;
            // 확인 취소는 그대로 둔 폰 수를 같이 줘요(2단계 약속 3-4).
            if arrow == Arrow::UndoConfirm {
                v["kept"] = Value::from(applied.kept);
            }
            Ok(v)
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/batches/{batch_id}/undo-confirm` `{reason}`(관리자): 2단계 일이 없었던 `stock` 폰만 → `pending`
/// (확인 표시를 지워요). 입고가·`cost_auto`·폰의 결제는 그대로예요. 답은 묶음 보기 + `kept`(그대로 둔 수).
/// 돌릴 폰이 없으면 409 `bad_state`.
pub async fn undo_confirm(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    undo_batch(g, st, raw, body, Arrow::UndoConfirm).await
}

/// `POST /pc/api/batches/{batch_id}/undo-reject` `{reason}`(관리자): [반려]로 반려된 폰만 → `pending`. 번호가 다른
/// 곳에 살아 있으면 409 `number_alive`(아무것도 안 바꿔요).
pub async fn undo_reject_batch(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    undo_batch(g, st, raw, body, Arrow::UndoRejectBatch).await
}

/// `POST /pc/api/units/{unit_id}/undo-reject` `{reason}`(관리자): [빼기]한 그 한 대 → `pending` → 폰 한 대.
pub async fn undo_reject_unit(
    g: Result<AdminWrite, ApiError>,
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
            let batch_id: String = tx
                .query_row(
                    "SELECT batch_id FROM units WHERE unit_id = ?1 AND deleted = 0",
                    [unit_id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(|| ApiError::of(Code::NotFound))?;
            arrows::apply(
                tx,
                &batch_id,
                Some(unit_id),
                Arrow::UndoRejectUnit,
                &actor,
                Some(&reason),
                now,
            )?;
            view::unit_json(tx, &st2.cfg, unit_id, now)?.ok_or_else(|| ApiError::of(Code::NotFound))
        })
        .await?;
    Ok(Out(v))
}
