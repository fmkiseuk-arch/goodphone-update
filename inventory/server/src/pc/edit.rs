//! PC 묶음 고치기·폰 고치기(약속 2-7, 2-9). 칸을 모두 읽고 검사한 뒤에 한 트랜잭션에서 바꾸고, 바뀐 칸마다
//! 기록을 남겨요. 값이 같으면 바뀐 것이 아니라서 기록도 없어요.

use super::gate::{pass, path_id, path_uuid, OfficeWrite};
use super::input::{self, Patch};
use super::naming::follow_supplier;
use super::record::record;
use super::session::PcSession;
use super::view;
use crate::error::{ApiError, Code};
use crate::events::{Actor, BATCH_EDITED, COST_SET, PAYMENT_SET, UNIT_DEFECT, UNIT_EDITED};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::intake::body::RECEIVE_METHODS;
use crate::limits::{TEXT_MAX, TRACKING_MAX};
use crate::St;
use axum::body::Body;
use axum::extract::{Path, State};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};

/// `PATCH /batches/{batch_id}`가 받는 칸.
const BATCH_FIELDS: [&str; 7] = [
    "supplier_id",
    "receive_method",
    "tracking_no",
    "payment",
    "note",
    "place_id",
    "reason",
];
/// `PATCH /units/{unit_id}`가 받는 칸. `was`는 화면이 알던 입고가와 상태예요.
const UNIT_FIELDS: [&str; 6] = ["carrier", "defect", "note", "cost", "payment", "was"];
/// 거래처 바꿈으로 입고가를 지우거나 모델 이름을 바꾼 기록의 사유.
const SUPPLIER_REASON: &str = "거래처 바꿈";

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 결제 칸: 없음 `Keep`, `null` `Clear`, 설정 목록의 글이면 `Set`. 아니면 400 `field: "payment"`.
fn patch_payment(st: &St, m: &Map<String, Value>) -> Result<Patch<String>, ApiError> {
    match m.get("payment") {
        None => Ok(Patch::Keep),
        Some(Value::Null) => Ok(Patch::Clear),
        Some(Value::String(s)) if st.settings.payment_methods().contains(s) => {
            Ok(Patch::Set(s.clone()))
        }
        Some(_) => Err(bad("payment")),
    }
}

/// 비울 수 있는 글 칸의 새 값(`Keep`이면 `None`).
fn new_text(p: Patch<String>) -> Option<Option<String>> {
    match p {
        Patch::Keep => None,
        Patch::Clear => Some(None),
        Patch::Set(s) => Some(Some(s)),
    }
}

/// 묶음 고치기 본문을 읽은 것.
struct BatchPatch {
    empty: bool,
    supplier_id: Patch<i64>,
    receive_method: Patch<String>,
    tracking_no: Patch<String>,
    payment: Patch<String>,
    note: Patch<String>,
    place_id: Patch<i64>,
    /// 위치가 바뀔 때만 봐요(맞지 않으면 `None`).
    reason: Option<String>,
}

fn read_batch_patch(st: &St, m: &Map<String, Value>) -> Result<BatchPatch, ApiError> {
    input::only_fields(m, &BATCH_FIELDS)?;
    let receive_method = match m.get("receive_method") {
        None => Patch::Keep,
        Some(Value::String(s)) if RECEIVE_METHODS.contains(&s.as_str()) => Patch::Set(s.clone()),
        Some(_) => return Err(bad("receive_method")),
    };
    Ok(BatchPatch {
        empty: m.is_empty(),
        supplier_id: input::patch_id(m, "supplier_id")?,
        receive_method,
        tracking_no: input::patch_text(m, "tracking_no", TRACKING_MAX, true)?,
        payment: patch_payment(st, m)?,
        note: input::patch_text(m, "note", TEXT_MAX, true)?,
        place_id: input::patch_id(m, "place_id")?,
        reason: input::reason(m).ok(),
    })
}

/// 고치기 전의 묶음.
struct BatchNow {
    state: String,
    supplier_id: Option<i64>,
    receive_method: String,
    tracking_no: Option<String>,
    payment: Option<String>,
    payment_own: bool,
    note: Option<String>,
    place_id: i64,
}

fn batch_now(tx: &Transaction, batch_id: &str) -> rusqlite::Result<Option<BatchNow>> {
    tx.query_row(
        "SELECT state, supplier_id, receive_method, tracking_no, payment, payment_own, note, place_id
         FROM batches WHERE batch_id = ?1 AND deleted = 0",
        [batch_id],
        |r| {
            Ok(BatchNow {
                state: r.get(0)?,
                supplier_id: r.get(1)?,
                receive_method: r.get(2)?,
                tracking_no: r.get(3)?,
                payment: r.get(4)?,
                payment_own: r.get(5)?,
                note: r.get(6)?,
                place_id: r.get(7)?,
            })
        },
    )
    .optional()
}

/// 사용 중인 줄인지(`active = 1`, `deleted = 0`). `table`은 `suppliers`·`places`예요.
fn active(tx: &Transaction, table: &str, key: &str, id: i64) -> rusqlite::Result<bool> {
    let sql = format!(
        "SELECT EXISTS(SELECT 1 FROM {table} WHERE {key} = ?1 AND active = 1 AND deleted = 0)"
    );
    tx.query_row(&sql, [id], |r| r.get(0))
}

/// `PATCH /pc/api/batches/{batch_id}`: 머리 고치기 → 묶음 보기 + `cost_cleared`.
pub async fn patch_batch(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (batch_id, body) = pass(path_uuid(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let p = read_batch_patch(&st, input::obj(&v)?)?;
    let now = st.clock.now_ms();
    let viewer = g.s;
    let st2 = st.clone();
    let v = st
        .db
        .write(move |tx| apply_batch_patch(tx, &st2, &batch_id, p, &viewer, now))
        .await?;
    Ok(Out(v))
}

fn apply_batch_patch(
    tx: &Transaction,
    st: &St,
    batch_id: &str,
    p: BatchPatch,
    viewer: &PcSession,
    now: i64,
) -> Result<Value, ApiError> {
    let cur = batch_now(tx, batch_id)?.ok_or_else(|| ApiError::of(Code::NotFound))?;
    if cur.state == "rejected" && !p.empty {
        return Err(ApiError::of(Code::BadState));
    }
    // 검사: 바뀌는 거래처·위치만 봐요(같은 값이면 안 바뀐 것이에요).
    let new_supplier = match p.supplier_id {
        Patch::Set(id) if Some(id) != cur.supplier_id => {
            if !active(tx, "suppliers", "supplier_id", id)? {
                return Err(bad("supplier_id"));
            }
            Some(id)
        }
        _ => None,
    };
    let new_place = match p.place_id {
        Patch::Set(id) if id != cur.place_id => {
            if !active(tx, "places", "place_id", id)? {
                return Err(bad("place_id"));
            }
            if cur.state != "pending" {
                return Err(ApiError::of(Code::BadState));
            }
            let reason = p.reason.clone().ok_or_else(|| bad("reason"))?;
            Some((id, reason))
        }
        _ => None,
    };
    let actor = viewer.actor();
    let place_after = new_place.as_ref().map_or(cur.place_id, |(id, _)| *id);
    let edited = |field: &str, before: Value, after: Value, reason: Option<&str>| {
        record(
            tx,
            BATCH_EDITED,
            &actor,
            Some(batch_id),
            None,
            Some(place_after),
            reason,
            &json!({ "field": field, "before": before, "after": after }),
            now,
        )
    };

    let names = match new_supplier {
        Some(id) => follow_supplier(tx, batch_id, id, SUPPLIER_REASON, &actor, now)?,
        None => Default::default(),
    };
    // ① 거래처 ② 결제 ③ 결제 기록 ④ 나머지 칸.
    let cleared = match new_supplier {
        Some(id) => change_supplier(tx, batch_id, id, &actor, now)?,
        None => 0,
    };
    match &p.payment {
        Patch::Keep => {}
        Patch::Set(v) => {
            tx.execute(
                "UPDATE batches SET payment = ?2, payment_own = 1 WHERE batch_id = ?1",
                params![batch_id, v],
            )?;
        }
        Patch::Clear => {
            tx.execute(
                "UPDATE batches SET payment_own = 0,
                     payment = (SELECT s.default_payment FROM suppliers s
                                WHERE s.supplier_id = batches.supplier_id)
                 WHERE batch_id = ?1",
                [batch_id],
            )?;
        }
    }
    let (pay_after, own_after): (Option<String>, bool) = tx.query_row(
        "SELECT payment, payment_own FROM batches WHERE batch_id = ?1",
        [batch_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if (&pay_after, own_after) != (&cur.payment, cur.payment_own) {
        record(
            tx,
            PAYMENT_SET,
            &actor,
            Some(batch_id),
            None,
            Some(place_after),
            None,
            &json!({ "before": cur.payment, "after": pay_after, "auto": !own_after }),
            now,
        )?;
    }
    if let Some(id) = new_supplier {
        edited("supplier_id", json!(cur.supplier_id), json!(id), None)?;
    }
    if let Patch::Set(v) = &p.receive_method {
        if *v != cur.receive_method {
            tx.execute(
                "UPDATE batches SET receive_method = ?2 WHERE batch_id = ?1",
                params![batch_id, v],
            )?;
            edited("receive_method", json!(cur.receive_method), json!(v), None)?;
        }
    }
    if let Some(v) = new_text(p.tracking_no) {
        if v != cur.tracking_no {
            tx.execute(
                "UPDATE batches SET tracking_no = ?2 WHERE batch_id = ?1",
                params![batch_id, v],
            )?;
            edited("tracking_no", json!(cur.tracking_no), json!(v), None)?;
        }
    }
    if let Some(v) = new_text(p.note) {
        if v != cur.note {
            tx.execute(
                "UPDATE batches SET note = ?2 WHERE batch_id = ?1",
                params![batch_id, v],
            )?;
            edited("note", json!(cur.note), json!(v), None)?;
        }
    }
    if let Some((id, reason)) = &new_place {
        tx.execute(
            "UPDATE batches SET place_id = ?2, place_reason = ?3 WHERE batch_id = ?1",
            params![batch_id, id, reason],
        )?;
        // 묶음의 옛 위치에 그대로 있는 폰만 따라가요(이관·위치 고치기로 이미 옮긴 폰은 그 자리에 둬요).
        tx.execute(
            "UPDATE units SET place_id = ?2, state_at = ?4
             WHERE batch_id = ?1 AND state = 'pending' AND deleted = 0 AND place_id = ?3",
            params![batch_id, id, cur.place_id, now],
        )?;
        // [빼기]한 폰도 따라가요: [빼기 취소]를 하면 그 한 대만 옛 매장에 남지 않게요(최종 점검 SRVSTOCK-4).
        tx.execute(
            "UPDATE units SET place_id = ?2
             WHERE batch_id = ?1 AND +state = 'rejected' AND rejected_via = 'remove'
               AND deleted = 0 AND place_id = ?3",
            params![batch_id, id, cur.place_id],
        )?;
        edited("place_id", json!(cur.place_id), json!(id), Some(reason))?;
    }
    let mut v = view::batch_view(tx, &st.cfg, batch_id, viewer, now)?;
    v["cost_cleared"] = json!(cleared);
    v["names_moved"] = json!(names.moved);
    v["names_cleared"] = json!(names.cleared);
    v["names_kept"] = json!(names.kept);
    Ok(v)
}

/// 묶음의 거래처를 바꿔요(약속 2-7 '묶음의 결제'·'거래처를 바꿀 때'). 결제를 사람이 넣지 않았으면 새 거래처의
/// 기본 결제로 바꾸고, 새 거래처가 `cost_wait`면 그 묶음의 모든 폰(반려도)에서 저절로 든 입고가를 지워요(폰마다
/// `cost_set`, 사유 `거래처 바꿈`). 같은 거래처면 아무것도 안 해요. 지운 입고가 수를 돌려줘요. 결제 기록과
/// `batch_edited`는 부르는 쪽이 남겨요.
pub fn change_supplier(
    tx: &Transaction,
    batch_id: &str,
    supplier_id: i64,
    actor: &Actor,
    now_ms: i64,
) -> Result<i64, ApiError> {
    let found: Option<(String, String)> = tx
        .query_row(
            "SELECT cost_rule, default_payment FROM suppliers WHERE supplier_id = ?1 AND deleted = 0",
            [supplier_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (rule, default_payment) = found.ok_or_else(|| bad("supplier_id"))?;
    let changed = tx.execute(
        "UPDATE batches SET supplier_id = ?2,
             payment = CASE WHEN payment_own = 0 THEN ?3 ELSE payment END
         WHERE batch_id = ?1 AND supplier_id IS NOT ?2",
        params![batch_id, supplier_id, default_payment],
    )?;
    if changed == 0 || rule != "cost_wait" {
        return Ok(0);
    }
    let autos: Vec<(i64, i64, i64)> = {
        let mut stmt = tx.prepare(
            "SELECT unit_id, cost, place_id FROM units
             WHERE batch_id = ?1 AND deleted = 0 AND cost_auto = 1 AND cost IS NOT NULL
             ORDER BY unit_id",
        )?;
        let rows = stmt.query_map([batch_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for (unit_id, cost, place_id) in &autos {
        tx.execute(
            "UPDATE units SET cost = NULL, cost_auto = 0 WHERE unit_id = ?1",
            [unit_id],
        )?;
        record(
            tx,
            COST_SET,
            actor,
            Some(batch_id),
            Some(*unit_id),
            Some(*place_id),
            Some(SUPPLIER_REASON),
            &json!({ "before": cost, "after": null, "auto": true }),
            now_ms,
        )?;
    }
    Ok(autos.len() as i64)
}

/// 폰 고치기 본문을 읽은 것.
struct UnitPatch {
    carrier: Option<String>,
    defect: Patch<bool>,
    note: Patch<String>,
    cost: Patch<i64>,
    payment: Patch<String>,
    was: Option<input::Was>,
}

fn read_unit_patch(st: &St, m: &Map<String, Value>) -> Result<UnitPatch, ApiError> {
    input::only_fields(m, &UNIT_FIELDS)?;
    let carrier = match m.get("carrier") {
        None => None,
        Some(v) => Some(input::carrier(st, v, "carrier")?),
    };
    Ok(UnitPatch {
        carrier,
        defect: input::patch_bool(m, "defect")?,
        note: input::patch_text(m, "note", TEXT_MAX, true)?,
        cost: input::patch_money(m, "cost", true)?,
        payment: patch_payment(st, m)?,
        was: input::was(m, "cost")?,
    })
}

/// `PATCH /pc/api/units/{unit_id}`: 한 대 고치기(반려가 아닐 때, 불량은 살아 있는 폰만) → 폰 한 대. `was`가 지금과 다르면
/// 아무것도 안 바꾸고 409 `changed`예요.
pub async fn patch_unit(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (unit_id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let p = read_unit_patch(&st, input::obj(&v)?)?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let st2 = st.clone();
    let v = st
        .db
        .write(move |tx| {
            apply_unit_patch(tx, unit_id, p, &actor, now)?;
            let unit = view::unit_json(tx, &st2.cfg, unit_id, now)?;
            let mut unit = unit.ok_or_else(|| ApiError::of(Code::NotFound))?;
            view::tell_usual_carrier(tx, std::slice::from_mut(&mut unit))?;
            Ok(unit)
        })
        .await?;
    Ok(Out(v))
}

/// 비어 있던 통신사 · 입고가를 채워요([입고하기]의 '확인 대기에 넣기'). 비었는지는 부르는 쪽이 봐요. 기록은 폰 고치기의 것이에요.
pub(super) fn fill_unit(
    tx: &Transaction,
    unit_id: i64,
    carrier: Option<String>,
    cost: Option<i64>,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    let p = UnitPatch {
        carrier,
        defect: Patch::Keep,
        note: Patch::Keep,
        cost: cost.map_or(Patch::Keep, Patch::Set),
        payment: Patch::Keep,
        was: None,
    };
    apply_unit_patch(tx, unit_id, p, actor, now)
}

/// 고치기 전의 폰.
struct UnitNow {
    batch_id: String,
    state: String,
    place_id: i64,
    carrier: String,
    defect: bool,
    note: Option<String>,
    cost: Option<i64>,
    cost_auto: bool,
    payment: Option<String>,
}

fn apply_unit_patch(
    tx: &Transaction,
    unit_id: i64,
    p: UnitPatch,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    let cur = tx
        .query_row(
            "SELECT batch_id, state, place_id, carrier, defect, note, cost, cost_auto, payment
             FROM units WHERE unit_id = ?1 AND deleted = 0",
            [unit_id],
            |r| {
                Ok(UnitNow {
                    batch_id: r.get(0)?,
                    state: r.get(1)?,
                    place_id: r.get(2)?,
                    carrier: r.get(3)?,
                    defect: r.get(4)?,
                    note: r.get(5)?,
                    cost: r.get(6)?,
                    cost_auto: r.get(7)?,
                    payment: r.get(8)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| ApiError::of(Code::NotFound))?;
    // 원가·통신사·비고·결제는 반려 말고 어느 상태든, 불량 표시는 살아 있는 폰만 바꿔요(2단계 설계 7장).
    if cur.state == "rejected" {
        return Err(ApiError::of(Code::BadState));
    }
    // 여러 대의 입고가를 넣거나 되돌리는 화면은 그사이 옆 사람이 고치거나 확인한 폰을 두고 가요.
    if p.was.is_some_and(|was| was != (cur.cost, cur.state.clone())) {
        return Err(ApiError::of(Code::Changed));
    }
    let live = matches!(
        cur.state.as_str(),
        "pending" | "stock" | "transit" | "customer_out"
    );
    if matches!(p.defect, Patch::Set(_)) && !live {
        return Err(ApiError::of(Code::BadState));
    }
    let rec = |kind: &str, data: Value| {
        record(
            tx,
            kind,
            actor,
            Some(&cur.batch_id),
            Some(unit_id),
            Some(cur.place_id),
            None,
            &data,
            now,
        )
    };
    let edited = |field: &str, before: Value, after: Value| {
        rec(
            UNIT_EDITED,
            json!({ "field": field, "before": before, "after": after }),
        )
    };
    if let Some(v) = &p.carrier {
        if *v != cur.carrier {
            tx.execute(
                "UPDATE units SET carrier = ?2 WHERE unit_id = ?1",
                params![unit_id, v],
            )?;
            edited("carrier", json!(cur.carrier), json!(v))?;
        }
    }
    // 불량은 앱과 같은 종류(`unit_defect`)로 남겨서 앱의 기록 보기에도 보여요(2단계 약속 1-9).
    if let Patch::Set(v) = p.defect {
        if v != cur.defect {
            tx.execute(
                "UPDATE units SET defect = ?2 WHERE unit_id = ?1",
                params![unit_id, v],
            )?;
            record(
                tx,
                UNIT_DEFECT,
                actor,
                Some(&cur.batch_id),
                Some(unit_id),
                Some(cur.place_id),
                Some(if v { "불량" } else { "정상" }),
                &json!({}),
                now,
            )?;
        }
    }
    if let Some(v) = new_text(p.note) {
        if v != cur.note {
            tx.execute(
                "UPDATE units SET note = ?2 WHERE unit_id = ?1",
                params![unit_id, v],
            )?;
            edited("note", json!(cur.note), json!(v))?;
        }
    }
    // 입고가: 넣은 값은 사람이 넣은 값(`cost_auto = 0`)이에요. 값이 같아도 저절로 든 값이었으면 사람 값으로 바뀌어요.
    let new_cost = match p.cost {
        Patch::Keep => None,
        Patch::Clear => Some(None),
        Patch::Set(n) => Some(Some(n)),
    };
    if let Some(v) = new_cost {
        if v != cur.cost || cur.cost_auto {
            tx.execute(
                "UPDATE units SET cost = ?2, cost_auto = 0 WHERE unit_id = ?1",
                params![unit_id, v],
            )?;
            rec(
                COST_SET,
                json!({ "before": cur.cost, "after": v, "auto": false }),
            )?;
        }
    }
    if let Some(v) = new_text(p.payment) {
        if v != cur.payment {
            tx.execute(
                "UPDATE units SET payment = ?2 WHERE unit_id = ?1",
                params![unit_id, v],
            )?;
            rec(
                PAYMENT_SET,
                json!({ "before": cur.payment, "after": v, "auto": false }),
            )?;
        }
    }
    Ok(())
}
