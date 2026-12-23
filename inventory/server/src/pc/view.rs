//! PC 화면이 보는 모양(약속 2-9): 묶음 목록 줄, 묶음 보기, 폰 한 대, 기록 한 줄, 모델. 읽기만 해요.
//! 뒤 Task들(고치기·확인·번호 찾기)도 답을 이 모양으로 만들어요.

use super::naming;
use super::session::PcSession;
use crate::config::ServerConfig;
use crate::db::settings;
use crate::error::{ApiError, Code};
use crate::events::{Role, OBS_SAME_NUMBER_OTHER_MODEL};
use crate::intake::names::Finder;
use crate::intake::usual::Usual;
use crate::limits::{PHOTO_LOST_MS, RECENT_MS};
use crate::photos;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row};
use serde_json::{json, Map, Value};
use std::cmp::Reverse;
use std::collections::HashMap;

/// 목록 줄의 칸들. `marks`는 묶음마다 하위 질의로 세요(원가 대기는 '원가 없음 + 반려 아님', 예전에 나감은 같은
/// 번호·같은 시험 표시의 나간 폰이 앞서 있는 폰, 나머지는 `pending`·`stock` 폰만. 새 모델·통신사 모름·손입력은
/// 확인 전에 팔린 폰도 세요: 새 모델·통신사 모름은 [확인]을 막고, 손입력은 판 뒤에도 목록에서 보이게요).
/// 손입력은 사람이 친 번호만이에요: 붙인 것 · 사진 · 찍은 것(`via`)은 원문이 없어 `manual`로 적혔어도 세지 않아요.
/// 맨 끝(`cost_left`)은 원가 대기 가운데 [확인]이 채우지 못할 것이에요(`fill_release_price`와 같은 조건).
/// 상태가 하나로 정해진 곳은 `+u.state`로 적어요: 안 그러면 SQLite가 상태 찾아보기(`units_state_place`)를 골라 줄마다
/// 지금까지 팔린 폰을 모두 읽어요(최종 점검 LONGRUN-1. 시험이 이 글의 찾는 길을 봐요).
pub const ROW_SELECT: &str = "
    SELECT b.batch_id, b.state, b.place_id, p.name, b.reg_display, b.registered_at, b.in_date,
           b.supplier_id, s.name, b.supplier_name, b.receive_method, b.tracking_no,
           b.declared_count, b.unit_count, b.count_reason,
           b.flag_place_guess, b.flag_place_changed, b.flag_no_attendance, b.flag_phone_clock, b.test,
           b.confirmed_by, b.confirmed_at, b.rejected_by, b.rejected_at, b.rejected_reason,
           (SELECT COUNT(*) FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
               AND (u.state IN ('pending','stock') OR (u.state = 'out' AND u.confirmed_at IS NULL))
               AND u.model_id IS NULL),
           (SELECT COUNT(*) FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
               AND (u.state IN ('pending','stock') OR (u.state = 'out' AND u.confirmed_at IS NULL))
               AND (u.read_how = 'corrected'
                    OR u.read_how = 'manual' AND COALESCE(u.via, 'typed') = 'typed')),
           (SELECT COUNT(*) FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
               AND (u.state IN ('pending','stock') OR (u.state = 'out' AND u.confirmed_at IS NULL))
               AND u.carrier = 'unknown'),
           (SELECT COUNT(*) FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
               AND u.state <> 'rejected' AND u.cost IS NULL),
           (SELECT COUNT(*) FROM unit_photos up JOIN units u ON u.unit_id = up.unit_id
               WHERE u.batch_id = b.batch_id AND u.deleted = 0 AND up.deleted = 0
                 AND u.state IN ('pending','stock')),
           (SELECT COUNT(*) FROM unit_photos up JOIN units u ON u.unit_id = up.unit_id
               JOIN photos ph ON ph.sha256 = up.sha256
               WHERE u.batch_id = b.batch_id AND u.deleted = 0 AND up.deleted = 0
                 AND u.state IN ('pending','stock') AND ph.received_at IS NOT NULL),
           (SELECT COUNT(*) FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
               AND +u.state = 'out' AND u.confirmed_at IS NULL),
           (SELECT COUNT(*) FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
               AND EXISTS (SELECT 1 FROM units o WHERE o.number = u.number AND o.brand = u.brand
                           AND o.test = u.test AND o.state = 'out' AND o.deleted = 0
                           AND o.unit_id < u.unit_id)),
           b.reg_name, b.pk_done_at, b.pk_done_by,
           (SELECT COUNT(*) FROM units u
               LEFT JOIN models m ON m.model_id = u.model_id
               LEFT JOIN model_names n ON n.model_name_id = m.model_name_id
               WHERE u.batch_id = b.batch_id AND u.deleted = 0
                 AND u.state <> 'rejected' AND u.cost IS NULL
                 AND NOT (s.cost_rule IS 'release_price' AND n.release_price IS NOT NULL
                          AND (u.state = 'pending' OR (u.state = 'out' AND u.confirmed_at IS NULL))))
    FROM batches b
    JOIN places p ON p.place_id = b.place_id
    LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id";

/// 기록 한 줄의 칸들.
pub const EVENT_SELECT: &str = "
    SELECT e.event_id, e.at, e.kind, e.actor_name, e.actor_display, e.actor_role, e.actor_gen,
           e.actor_device_id, e.batch_id, e.unit_id, e.reason, e.data
    FROM events e";

/// 표시(약속 1-4)의 칸과 이름, 이 차례로 내보내요.
const FLAGS: [&str; 5] = [
    "place_guess",
    "place_changed",
    "no_attendance",
    "phone_clock",
    "test",
];

/// 모델 하나(`{model_id, model_name_id, model_name, pet_name, colour, capacity, kind, release_price}`).
pub fn pc_model(conn: &Connection, model_id: i64) -> rusqlite::Result<Option<Value>> {
    conn.query_row(
        "SELECT m.model_id, m.model_name_id, n.model_name, n.pet_name, m.colour, n.capacity,
                n.kind, n.release_price
         FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
         WHERE m.model_id = ?1",
        [model_id],
        |r| {
            Ok(json!({
                "model_id": r.get::<_, i64>(0)?,
                "model_name_id": r.get::<_, i64>(1)?,
                "model_name": r.get::<_, String>(2)?,
                "pet_name": r.get::<_, Option<String>>(3)?,
                "colour": r.get::<_, String>(4)?,
                "capacity": r.get::<_, Option<String>>(5)?,
                "kind": r.get::<_, String>(6)?,
                "release_price": r.get::<_, Option<i64>>(7)?,
            }))
        },
    )
    .optional()
}

/// 사진 하나의 상태: 받아 둠 `stored`, 기다린 지 `PHOTO_LOST_MS`가 넘음 `lost`, 아니면 `waiting`.
pub fn photo_status(
    cfg: &ServerConfig,
    conn: &Connection,
    sha256: &str,
    now_ms: i64,
) -> rusqlite::Result<&'static str> {
    if photos::stored(cfg, conn, sha256)? {
        return Ok("stored");
    }
    let since: Option<i64> = conn
        .query_row(
            "SELECT wanted_since FROM photos WHERE sha256 = ?1",
            [sha256],
            |r| r.get(0),
        )
        .optional()?;
    Ok(match since {
        Some(since) if now_ms - since >= PHOTO_LOST_MS => "lost",
        _ => "waiting",
    })
}

/// 폰 한 대(약속 2-9). 없으면 `None`.
pub fn unit_json(
    conn: &Connection,
    cfg: &ServerConfig,
    unit_id: i64,
    now_ms: i64,
) -> rusqlite::Result<Option<Value>> {
    let found = conn
        .query_row(
            "SELECT u.unit_id, u.brand, u.number, u.state, u.place_id, u.read_how, u.original_number,
                    u.model_id, u.app_model, u.gtin, u.label_key, u.code, u.carrier, u.defect,
                    u.cost, u.cost_auto, u.payment, b.payment, u.note, u.rejected_reason,
                    CASE WHEN u.state = 'out' THEN u.out_kind END, u.confirmed_at IS NOT NULL,
                    CASE WHEN u.state = 'transit' THEN tp.name END, u.via, u.name_text,
                    (SELECT json_extract(e.data, '$.name_how') FROM events e
                     WHERE e.unit_id = u.unit_id AND e.kind IN ('batch_registered', 'model_bound')
                     ORDER BY e.event_id DESC LIMIT 1) = 'supplier'
             FROM units u JOIN batches b ON b.batch_id = u.batch_id
             LEFT JOIN places tp ON tp.place_id = u.to_place_id
             WHERE u.unit_id = ?1 AND u.deleted = 0",
            [unit_id],
            |r| {
                let state: String = r.get(3)?;
                let model_id: Option<i64> = r.get(7)?;
                let app_model: Option<String> = r.get(8)?;
                let own: Option<String> = r.get(16)?;
                let batch_payment: Option<String> = r.get(17)?;
                let rejected_reason: Option<String> = r.get(19)?;
                let removed_reason = if state == "rejected" {
                    rejected_reason
                } else {
                    None
                };
                let app_model = app_model
                    .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                    .unwrap_or(Value::Null);
                let v = json!({
                    "unit_id": r.get::<_, i64>(0)?,
                    "brand": r.get::<_, String>(1)?,
                    "number": r.get::<_, String>(2)?,
                    "state": state,
                    "place_id": r.get::<_, i64>(4)?,
                    "read": r.get::<_, String>(5)?,
                    "original_number": r.get::<_, Option<String>>(6)?,
                    // `supplier`: 폰클 이름이 거래처마다 다른 폰이라 거래처가 늘 넣던 이름으로 저절로 정했어요
                    "model_source": match (model_id, app_model.is_null()) {
                        (Some(_), _) if r.get::<_, Option<bool>>(25)? == Some(true) => "supplier",
                        (Some(_), _) => "table",
                        (None, false) => "app_guess",
                        (None, true) => "new",
                    },
                    "app_model": app_model,
                    "keys": {
                        "gtin": r.get::<_, Option<String>>(9)?,
                        "label_key": r.get::<_, Option<String>>(10)?,
                        "code": r.get::<_, Option<String>>(11)?,
                    },
                    "carrier": r.get::<_, String>(12)?,
                    "defect": r.get::<_, bool>(13)?,
                    "cost": r.get::<_, Option<i64>>(14)?,
                    "cost_auto": r.get::<_, bool>(15)?,
                    "payment_own": own.is_some(),
                    "payment": own.or(batch_payment),
                    "note": r.get::<_, Option<String>>(18)?,
                    "removed_reason": removed_reason,
                    "out_kind": r.get::<_, Option<String>>(20)?,
                    "confirmed": r.get::<_, bool>(21)?,
                    "to_place_name": r.get::<_, Option<String>>(22)?,
                    "via": r.get::<_, Option<String>>(23)?,
                    "name_text": r.get::<_, Option<String>>(24)?,
                });
                Ok((v, model_id))
            },
        )
        .optional()?;
    let Some((mut v, model_id)) = found else {
        return Ok(None);
    };
    v["model"] = match model_id {
        Some(id) => pc_model(conn, id)?.unwrap_or(Value::Null),
        None => Value::Null,
    };
    v["photos"] = Value::Array(unit_photos(conn, cfg, unit_id, now_ms)?);
    Ok(Some(v))
}

/// 그 폰의 사진들(`deleted = 0`)을 `kind`, `sha256` 차례로 `{sha256, kind, status}`.
fn unit_photos(
    conn: &Connection,
    cfg: &ServerConfig,
    unit_id: i64,
    now_ms: i64,
) -> rusqlite::Result<Vec<Value>> {
    let pairs: Vec<(String, String)> = {
        let mut stmt = conn.prepare(
            "SELECT sha256, kind FROM unit_photos WHERE unit_id = ?1 AND deleted = 0
             ORDER BY kind, sha256",
        )?;
        let rows = stmt.query_map([unit_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    pairs
        .into_iter()
        .map(|(sha256, kind)| {
            let status = photo_status(cfg, conn, &sha256, now_ms)?;
            Ok(json!({ "sha256": sha256, "kind": kind, "status": status }))
        })
        .collect()
}

/// `ROW_SELECT`의 한 줄 → 목록 줄. `mine`은 보는 사람이 사무실이고 그 묶음을 직접 올렸을 때예요(화면 U3).
fn row_of(r: &Row, viewer: &PcSession) -> rusqlite::Result<Value> {
    let state: String = r.get(1)?;
    let supplier_id: Option<i64> = r.get(7)?;
    let supplier_name: Option<String> = r.get(8)?;
    let supplier = match (supplier_id, supplier_name) {
        (Some(id), Some(name)) => json!({ "supplier_id": id, "name": name }),
        _ => Value::Null,
    };
    let mut flags = Vec::new();
    for (i, flag) in FLAGS.iter().enumerate() {
        if r.get::<_, bool>(15 + i)? {
            flags.push(*flag);
        }
    }
    let confirmed = if state == "confirmed" {
        json!({
            "by": r.get::<_, Option<String>>(20)?,
            "at": r.get::<_, Option<i64>>(21)?,
            "reason": null,
        })
    } else {
        Value::Null
    };
    let rejected = if state == "rejected" {
        json!({
            "by": r.get::<_, Option<String>>(22)?,
            "at": r.get::<_, Option<i64>>(23)?,
            "reason": r.get::<_, Option<String>>(24)?,
        })
    } else {
        Value::Null
    };
    let reg_name: String = r.get(33)?;
    let mine = viewer.role == Role::Office && reg_name == viewer.name;
    Ok(json!({
        "batch_id": r.get::<_, String>(0)?,
        "state": state,
        "place": { "place_id": r.get::<_, i64>(2)?, "name": r.get::<_, String>(3)? },
        "registered_by": r.get::<_, String>(4)?,
        "registered_at": r.get::<_, i64>(5)?,
        "in_date": r.get::<_, String>(6)?,
        "supplier": supplier,
        "supplier_name": r.get::<_, Option<String>>(9)?,
        "receive_method": r.get::<_, String>(10)?,
        "tracking_no": r.get::<_, Option<String>>(11)?,
        "declared_count": r.get::<_, i64>(12)?,
        "unit_count": r.get::<_, i64>(13)?,
        "count_reason": r.get::<_, Option<String>>(14)?,
        "flags": flags,
        "marks": {
            "new_model": r.get::<_, i64>(25)?,
            "manual": r.get::<_, i64>(26)?,
            "carrier_unknown": r.get::<_, i64>(27)?,
            "cost_wait": r.get::<_, i64>(28)?,
            "cost_left": r.get::<_, i64>(36)?,
            "photos_want": r.get::<_, i64>(29)?,
            "photos_have": r.get::<_, i64>(30)?,
            "sold_unconfirmed": r.get::<_, i64>(31)?,
            "out_before": r.get::<_, i64>(32)?,
        },
        "confirmed": confirmed,
        "rejected": rejected,
        "pk_done_at": r.get::<_, Option<i64>>(34)?,
        "pk_done_by": r.get::<_, Option<String>>(35)?,
        "mine": mine,
    }))
}

/// 묶음 목록의 한 줄(약속 2-9). 없으면 `None`.
pub fn batch_row(
    conn: &Connection,
    batch_id: &str,
    viewer: &PcSession,
    finder: &mut Finder,
) -> Result<Option<Value>, ApiError> {
    let sql = format!("{ROW_SELECT} WHERE b.batch_id = ?1 AND b.deleted = 0");
    let mut row = conn
        .query_row(&sql, [batch_id], |r| row_of(r, viewer))
        .optional()?;
    count_texts(conn, finder, row.as_mut_slice())?;
    count_carriers(conn, row.as_mut_slice())?;
    Ok(row)
}

/// 줄마다 붙인 글로 세는 표시를 더해요: `marks.name_kinds`(이름 붙일 글의 가짓수: 폰이 네 대여도 글이 두 가지면 두 번만 붙이면
/// 돼요) · `marks.text_differs`(글과 다른 모델이 붙은 폰 수. [확인]한 묶음은 사람이 본 것이라 0이에요) · `marks.key_differs`(바코드와
/// 다른 모델이 붙은 폰 수. 이것도 확인 대기만이에요).
fn count_texts(
    conn: &Connection,
    finder: &mut Finder,
    rows: &mut [Value],
) -> rusqlite::Result<()> {
    for row in rows {
        let Some(id) = row["batch_id"].as_str().map(str::to_string) else {
            continue;
        };
        let kinds = match &row["marks"]["new_model"] {
            n if *n != 0 => naming::to_name(conn, &id)?.len(),
            _ => 0,
        };
        let differs = match row["state"].as_str() {
            Some("pending") => naming::text_differs(conn, finder, &id)?.len(),
            _ => 0,
        };
        let by_key = match row["state"].as_str() {
            Some("pending") => naming::key_differs(conn, finder, &id)?.len(),
            _ => 0,
        };
        row["marks"]["name_kinds"] = json!(kinds);
        row["marks"]["text_differs"] = json!(differs);
        row["marks"]["key_differs"] = json!(by_key);
    }
    Ok(())
}

/// 줄마다 확인하기 전에 통신사를 살펴볼 폰의 수를 더해요: 평소와 다른 폰(`marks.carrier_odd`)과 짐작으로 넣은 그대로인 폰
/// (`marks.carrier_guess`). 확인 화면의 노란 글과 같은 폰이고, '모름'은 `carrier_unknown`이 세요. 같은 거래처 · 모델은 한 번만 물어요.
fn count_carriers(conn: &Connection, rows: &mut [Value]) -> Result<(), ApiError> {
    let mut usual = Usual::new(settings::carriers_in(conn)?);
    for row in rows {
        let look = match row["batch_id"].as_str() {
            Some(id) if row["state"] == "pending" => usual.to_look(conn, id)?,
            _ => Vec::new(),
        };
        let (odd, guess): (Vec<_>, Vec<_>) = look.iter().partition(|l| l.expected.is_some());
        row["marks"]["carrier_odd"] = json!(odd.iter().filter(|l| !l.unknown).count());
        row["marks"]["carrier_guess"] = json!(guess.len());
    }
    Ok(())
}

/// [확인]이 보는 폰: `pending` 폰과 확인 전으로 나간 폰(2단계 설계 3-1).
const TO_CONFIRM: &str = "(u.state = 'pending' OR (u.state = 'out' AND u.confirmed_at IS NULL))";

/// [확인]을 막는 것들(이 차례, 걸린 것만): `own_batch` · `not_pending` · `supplier_missing` ·
/// `model_missing` · `carrier_unknown`. 모델·통신사는 `pending` 폰과 확인 전으로 나간 폰 모두에서 봐요.
/// 없는 묶음이면 빈 목록이에요.
pub fn confirm_blockers(
    conn: &Connection,
    batch_id: &str,
    viewer: &PcSession,
) -> rusqlite::Result<Vec<&'static str>> {
    let found = conn
        .query_row(
            &format!(
                "SELECT b.reg_name, b.supplier_id IS NULL,
                    EXISTS(SELECT 1 FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
                           AND {TO_CONFIRM}),
                    EXISTS(SELECT 1 FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
                           AND {TO_CONFIRM} AND u.model_id IS NULL),
                    EXISTS(SELECT 1 FROM units u WHERE u.batch_id = b.batch_id AND u.deleted = 0
                           AND {TO_CONFIRM} AND u.carrier = 'unknown')
             FROM batches b WHERE b.batch_id = ?1 AND b.deleted = 0"
            ),
            [batch_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, bool>(3)?,
                    r.get::<_, bool>(4)?,
                ))
            },
        )
        .optional()?;
    let Some((reg_name, no_supplier, has_pending, no_model, unknown)) = found else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    if viewer.role == Role::Office && reg_name == viewer.name {
        out.push("own_batch");
    }
    if !has_pending {
        out.push("not_pending");
    }
    if no_supplier {
        out.push("supplier_missing");
    }
    if no_model {
        out.push("model_missing");
    }
    if unknown {
        out.push("carrier_unknown");
    }
    Ok(out)
}

/// 묶음 보기(약속 2-9) = 목록 줄 + 결제·메모·시각·막는 것·폰(`unit_id` 차례)·기록·지난 입고가·이름 붙일 폰들
/// (`to_name`, 한 가지끼리)·글과 다른 모델이 붙은 폰들(`text_differs`)·바코드와 다른 모델이 붙은 폰들(`key_differs`). 없으면 404.
pub fn batch_view(
    conn: &Connection,
    cfg: &ServerConfig,
    batch_id: &str,
    viewer: &PcSession,
    now_ms: i64,
) -> Result<Value, ApiError> {
    let mut finder = Finder::new(now_ms);
    let Some(mut row) = batch_row(conn, batch_id, viewer, &mut finder)? else {
        return Err(ApiError::of(Code::NotFound));
    };
    let extra = conn.query_row(
        "SELECT payment, payment_own, note, place_reason, received_at, clock_offset_ms, app_version
         FROM batches WHERE batch_id = ?1",
        [batch_id],
        |r| {
            Ok(json!({
                "payment": r.get::<_, Option<String>>(0)?,
                "payment_own": r.get::<_, bool>(1)?,
                "note": r.get::<_, Option<String>>(2)?,
                "place_reason": r.get::<_, Option<String>>(3)?,
                "received_at": r.get::<_, i64>(4)?,
                "clock_offset_ms": r.get::<_, i64>(5)?,
                "app_version": r.get::<_, Option<String>>(6)?,
            }))
        },
    )?;
    let unit_ids: Vec<i64> = {
        let mut stmt = conn.prepare(
            "SELECT unit_id FROM units WHERE batch_id = ?1 AND deleted = 0 ORDER BY unit_id",
        )?;
        let rows = stmt.query_map([batch_id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut units = Vec::with_capacity(unit_ids.len());
    for unit_id in unit_ids {
        if let Some(u) = unit_json(conn, cfg, unit_id, now_ms)? {
            units.push(u);
        }
    }
    tell_usual_carrier(conn, &mut units)?;
    let (Value::Object(map), Value::Object(more)) = (&mut row, extra) else {
        return Err(ApiError::of(Code::Internal));
    };
    map.extend(more);
    map.insert(
        "confirm_blockers".to_string(),
        json!(confirm_blockers(conn, batch_id, viewer)?),
    );
    map.insert("units".to_string(), Value::Array(units));
    map.insert(
        "last_costs".to_string(),
        Value::Array(last_costs(conn, batch_id)?),
    );
    map.insert(
        "to_name".to_string(),
        json!(naming::to_name(conn, batch_id)?),
    );
    map.insert(
        "text_differs".to_string(),
        json!(naming::text_differs(conn, &mut finder, batch_id)?),
    );
    map.insert(
        "key_differs".to_string(),
        json!(naming::key_differs(conn, &mut finder, batch_id)?),
    );
    map.insert(
        "events".to_string(),
        Value::Array(events_of_batch(conn, batch_id)?),
    );
    Ok(row)
}

/// 한 묶음의 폰들(`unit_json`) 가운데 확인하기 전에 통신사를 살펴볼 폰에만 할 말을 더해요: 다르면 견준 것(`carrier_usual`) · 무엇의
/// 것인지(`carrier_usual_by`) · 평소면 얼마나 늘 그랬는지(`carrier_usual_how`), 짐작으로 넣은 그대로면 `carrier_guess`. 알림일
/// 뿐 [확인]을 막지 않고, 확인이 끝난 묶음에는 할 일이 없어서 말하지 않아요.
pub fn tell_usual_carrier(conn: &Connection, units: &mut [Value]) -> Result<(), ApiError> {
    let Some(first) = units.first() else {
        return Ok(());
    };
    let batch_id: String = conn.query_row(
        "SELECT batch_id FROM units WHERE unit_id = ?1",
        [first["unit_id"].as_i64()],
        |r| r.get(0),
    )?;
    let look = Usual::new(settings::carriers_in(conn)?).to_look(conn, &batch_id)?;
    let mut look: HashMap<_, _> = look.into_iter().map(|l| (l.unit_id, l.expected)).collect();
    for u in units {
        match u["unit_id"].as_i64().and_then(|id| look.remove(&id)) {
            Some(Some(e)) => {
                u["carrier_usual"] = json!(e.carrier);
                u["carrier_usual_by"] = json!(e.by);
                if let Some(how) = e.how {
                    u["carrier_usual_how"] = json!(how);
                }
            }
            Some(None) => u["carrier_guess"] = json!(true),
            None => {}
        }
    }
    Ok(())
}

/// 지난 입고가(화면 U3): 그 묶음 폰들의 모델명(색상과 상관없이)마다, 같은 거래처의 다른 묶음에서 입고가가
/// 있고 확인된 폰(시험·지움·반려 빼고) 가운데 가장 늦게 확인된 것 `{model_name_id, cost, at}`. 모델명 차례이고,
/// 거래처가 없거나 찾은 것이 없는 모델명은 빠져요.
fn last_costs(conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<Value>> {
    let supplier_id: Option<i64> = conn
        .query_row(
            "SELECT supplier_id FROM batches WHERE batch_id = ?1",
            [batch_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let Some(supplier_id) = supplier_id else {
        return Ok(Vec::new());
    };
    let name_ids: Vec<i64> = {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT m.model_name_id FROM units u JOIN models m ON m.model_id = u.model_id
             WHERE u.batch_id = ?1 AND u.deleted = 0 AND u.state <> 'rejected'
             ORDER BY m.model_name_id",
        )?;
        let rows = stmt.query_map([batch_id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut stmt = conn.prepare(
        "SELECT u.cost, u.confirmed_at FROM units u
         JOIN models m ON m.model_id = u.model_id
         JOIN batches b ON b.batch_id = u.batch_id
         WHERE b.supplier_id = ?1 AND b.batch_id <> ?2 AND b.deleted = 0 AND m.model_name_id = ?3
           AND u.cost IS NOT NULL AND u.confirmed_at IS NOT NULL AND u.test = 0 AND u.deleted = 0
           AND u.state <> 'rejected'
         ORDER BY u.confirmed_at DESC, u.unit_id DESC LIMIT 1",
    )?;
    let mut out = Vec::new();
    for name_id in name_ids {
        let found = stmt
            .query_row(params![supplier_id, batch_id, name_id], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
            })
            .optional()?;
        if let Some((cost, at)) = found {
            out.push(json!({ "model_name_id": name_id, "cost": cost, "at": at }));
        }
    }
    Ok(out)
}

/// `EVENT_SELECT`의 한 줄 → 기록 한 줄(약속 2-9).
fn event_of(r: &Row) -> rusqlite::Result<Value> {
    let data: Option<String> = r.get(11)?;
    let data = data
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or(Value::Null);
    let mut actor = Map::new();
    actor.insert("name".into(), json!(r.get::<_, Option<String>>(3)?));
    actor.insert("display".into(), json!(r.get::<_, Option<String>>(4)?));
    actor.insert("role".into(), json!(r.get::<_, String>(5)?));
    actor.insert("gen".into(), json!(r.get::<_, Option<String>>(6)?));
    actor.insert("device_id".into(), json!(r.get::<_, Option<i64>>(7)?));
    Ok(json!({
        "event_id": r.get::<_, i64>(0)?,
        "at": r.get::<_, i64>(1)?,
        "kind": r.get::<_, String>(2)?,
        "actor": actor,
        "batch_id": r.get::<_, Option<String>>(8)?,
        "unit_id": r.get::<_, Option<i64>>(9)?,
        "reason": r.get::<_, Option<String>>(10)?,
        "data": data,
    }))
}

/// 기록 한 줄. 없으면 `None`.
pub fn event_json(conn: &Connection, event_id: i64) -> rusqlite::Result<Option<Value>> {
    let sql = format!("{EVENT_SELECT} WHERE e.event_id = ?1");
    conn.query_row(&sql, [event_id], event_of).optional()
}

/// 그 묶음의 모든 기록, 최근 것부터.
pub fn events_of_batch(conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<Value>> {
    let sql = format!("{EVENT_SELECT} WHERE e.batch_id = ?1 ORDER BY e.at DESC, e.event_id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([batch_id], event_of)?;
    rows.collect()
}

/// `events_of_unit`의 물음(앞에 `EVENT_SELECT`): 그 폰의 기록 + 그 묶음의 폰 없는 기록(관찰 기록 빼고).
pub const UNIT_EVENTS: &str = "
    WHERE e.unit_id = ?1 OR (e.batch_id = ?2 AND e.unit_id IS NULL AND e.kind <> ?3)
    ORDER BY e.at DESC, e.event_id DESC";

/// `observed_events`의 물음(앞에 `EVENT_SELECT`). 관찰 기록에는 늘 `obs_key`가 있어서(`intake::judge`) `> ''`로 그
/// 찾아보기(`events_obs`)만 읽어요.
pub const OBSERVED_EVENTS: &str = "
    WHERE e.obs_key > '' AND e.kind = ?1
      AND json_extract(e.data, '$.number') IN (SELECT value FROM json_each(?2))";

/// (브랜드, 번호)마다 그 번호의 관찰 기록.
pub type Observed = HashMap<(String, String), Vec<Value>>;

/// 그 번호들의 관찰 기록(같은 번호 다른 모델). 폰의 것이 아니라 번호로만 찾을 수 있어서, 찾는 번호가 몇 개든 한 번만
/// 읽어 두고 `events_of_unit`에 넘겨요(폰마다 찾으면 기록 전체를 폰마다 훑어요. 최종 점검 LONGRUN-2).
pub fn observed_events(conn: &Connection, numbers: &[String]) -> rusqlite::Result<Observed> {
    let mut stmt = conn.prepare(&format!("{EVENT_SELECT}{OBSERVED_EVENTS}"))?;
    let rows = stmt.query_map(
        params![OBS_SAME_NUMBER_OTHER_MODEL, json!(numbers).to_string()],
        event_of,
    )?;
    let mut out = Observed::new();
    for row in rows {
        let e = row?;
        let word = |key: &str| e["data"][key].as_str().unwrap_or_default().to_string();
        let key = (word("brand"), word("number"));
        out.entry(key).or_default().push(e);
    }
    Ok(out)
}

/// 그 폰의 기록: 그 폰의 기록 + 그 묶음의 폰 없는 기록(관찰 기록 빼고) + 그 번호의 관찰 기록(`observed`). 최근 것부터.
/// 없는 폰이면 빈 목록이에요.
pub fn events_of_unit(
    conn: &Connection,
    unit_id: i64,
    observed: &Observed,
) -> rusqlite::Result<Vec<Value>> {
    let unit: Option<(String, String, String)> = conn
        .query_row(
            "SELECT batch_id, brand, number FROM units WHERE unit_id = ?1",
            [unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((batch_id, brand, number)) = unit else {
        return Ok(Vec::new());
    };
    let mut stmt = conn.prepare(&format!("{EVENT_SELECT}{UNIT_EVENTS}"))?;
    let rows = stmt.query_map(
        params![unit_id, batch_id, OBS_SAME_NUMBER_OTHER_MODEL],
        event_of,
    )?;
    let mut events: Vec<Value> = rows.collect::<rusqlite::Result<_>>()?;
    if let Some(seen) = observed.get(&(brand, number)) {
        events.extend(seen.iter().cloned());
        events.sort_by_key(|e| Reverse((e["at"].as_i64(), e["event_id"].as_i64())));
    }
    Ok(events)
}

/// [최근 확인]의 거르기(화면 U3): 확인 시각 `[시작, 끝)`(없으면 `RECENT_MS`), 거래처, 폰클 안 넣음만.
#[derive(Debug, Default, Clone)]
pub struct ListFilter {
    pub from_ms: Option<(i64, i64)>,
    pub supplier_id: Option<i64>,
    pub pk_todo: bool,
}

/// 묶음 목록 `{pending_count, batches}`. `pending`은 모두 오래된 것부터, `confirmed`·`rejected`는 그때가
/// `RECENT_MS` 안인 것을 최근 것부터. `pending_count`는 시험이 아닌 `pending` 묶음 수예요.
/// `confirmed`은 `filter`로 거르고, 고른 묶음의 폰(지움·반려·시험 빼고)을 센 `totals`가 더해져요(화면 U3).
pub fn list(
    conn: &Connection,
    state: &str,
    now_ms: i64,
    viewer: &PcSession,
    filter: &ListFilter,
) -> Result<Value, ApiError> {
    let since = now_ms - RECENT_MS;
    let mut args: Vec<i64> = Vec::new();
    let (cond, order) = match state {
        "pending" => (
            "b.state = 'pending'".to_string(),
            "b.registered_at, b.received_at, b.batch_id",
        ),
        "confirmed" => {
            let mut cond = "b.state = 'confirmed'".to_string();
            match filter.from_ms {
                Some((start, end)) => {
                    cond.push_str(" AND b.confirmed_at >= ? AND b.confirmed_at < ?");
                    args.extend([start, end]);
                }
                None => {
                    cond.push_str(" AND b.confirmed_at > ?");
                    args.push(since);
                }
            }
            if let Some(id) = filter.supplier_id {
                cond.push_str(" AND b.supplier_id = ?");
                args.push(id);
            }
            if filter.pk_todo {
                // 시험 묶음은 폰클에 넣지 않으니 할 일이 아니에요(점검 MFLOWSTOCK-7).
                cond.push_str(" AND b.pk_done_at IS NULL AND b.test = 0");
            }
            (cond, "b.confirmed_at DESC, b.batch_id")
        }
        "rejected" => {
            args.push(since);
            (
                // 되돌린 폰클 들여오기 묶음은 [지난 들여오기]에서 보여요(수백 묶음이 쏟아지지 않게).
                "b.state = 'rejected' AND b.rejected_at > ? AND b.import_id IS NULL".to_string(),
                "b.rejected_at DESC, b.batch_id",
            )
        }
        other => return Err(rusqlite::Error::InvalidParameterName(other.to_string()).into()),
    };
    let sql = format!("{ROW_SELECT} WHERE b.deleted = 0 AND {cond} ORDER BY {order}");
    let mut batches: Vec<Value> = {
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params_from_iter(args.iter()), |r| row_of(r, viewer))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    count_texts(conn, &mut Finder::new(now_ms), &mut batches)?;
    count_carriers(conn, &mut batches)?;
    let pending_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM batches WHERE state = 'pending' AND test = 0 AND deleted = 0",
        [],
        |r| r.get(0),
    )?;
    let mut out = json!({ "pending_count": pending_count, "batches": batches });
    if state == "confirmed" {
        let (unit_count, cost_sum, cost_wait) = conn.query_row(
            &format!(
                "SELECT COUNT(*), COALESCE(SUM(u.cost), 0), COALESCE(SUM(u.cost IS NULL), 0)
                 FROM units u
                 WHERE u.deleted = 0 AND u.state <> 'rejected' AND u.test = 0
                   AND u.batch_id IN (SELECT b.batch_id FROM batches b WHERE b.deleted = 0 AND {cond})"
            ),
            params_from_iter(args.iter()),
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)),
        )?;
        out["totals"] = json!({
            "batch_count": batches_len(&out),
            "unit_count": unit_count,
            "cost_sum": cost_sum,
            "cost_wait": cost_wait,
        });
    }
    Ok(out)
}

/// 합계의 묶음 수. 시험 묶음은 목록에 '시험' 표시로 남지만 수에서는 빼요(대수·입고가 합과 같게).
fn batches_len(out: &Value) -> usize {
    let test = |b: &&Value| b["flags"].as_array().is_some_and(|f| f.iter().any(|x| x == "test"));
    out["batches"]
        .as_array()
        .map_or(0, |rows| rows.iter().filter(|b| !test(b)).count())
}
