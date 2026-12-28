//! 폰클 들여오기 넣기 · 되돌리기 · 지난 들여오기(폰클 들여오기 설계 2-6, 2-7). 넣기와 되돌리기는 부르는 쪽의
//! 트랜잭션 하나 안에서 해요(하나라도 실패하면 아무것도 안 바뀌어요).

use super::plan::Plan;
use crate::clock::kst_day_start_ms;
use crate::db::insert_with_random_id;
use crate::error::{ApiError, Code};
use crate::events::{self, Actor, NewEvent, STOCK_IMPORTED, STOCK_IMPORT_UNDONE};
use crate::ids;
use crate::limits::PK_LIST_MAX;
use rusqlite::{params, Connection, OptionalExtension, ToSql, Transaction};
use serde_json::{json, Value};
use std::collections::HashMap;

/// 들여온 묶음의 메모 · 폰클 넣은 사람 · 할 일의 누가 칸.
pub const FROM_PK: &str = "폰클에서 가져옴";
/// 되돌리기 사유(폰·묶음).
pub const UNDO_REASON: &str = "폰클 가져오기 되돌림";
/// 등록한 사람(표의 규칙이 `staff`·`office`만 받아서 `office`예요. 설계 2-6).
const REG_NAME: &str = "관리자";
const REG_DISPLAY: &str = "관리자 · 폰클 가져오기";

/// 들여오기 결과.
#[derive(Debug)]
pub struct Done {
    pub import_id: String,
    pub units: usize,
    pub batches: usize,
}

fn by_of(actor: &Actor) -> String {
    actor
        .display
        .clone()
        .or_else(|| actor.name.clone())
        .unwrap_or_else(|| REG_NAME.to_string())
}

/// 날짜 글의 한국 0시. `plan`이 날짜만 넘겨서 틀릴 일이 없지만, 틀리면 아무것도 안 넣어요(500).
fn day(d: &str) -> Result<i64, ApiError> {
    kst_day_start_ms(d).ok_or_else(|| ApiError::of(Code::Internal))
}

/// 판단(`plan`) 그대로 넣어요: 새 거래처 · 모델명 · 색 → 묶음마다 묶음 한 줄과 폰들 · 폰마다 `stock_imported`
/// → 들여오기 기록 한 줄. 부르는 쪽이 `ready`·지문·`add`를 먼저 봐요.
pub fn commit(
    tx: &Transaction,
    plan: &Plan,
    actor: &Actor,
    file_sha256: &str,
    now: i64,
) -> Result<Done, ApiError> {
    let import_id = ids::new_uuid_v4();
    let by = by_of(actor);

    for (name, payment) in &plan.new_suppliers {
        insert_with_random_id(
            tx,
            "INSERT INTO suppliers(supplier_id, name, default_payment)
             VALUES (?1, ?2, COALESCE(?3, '여신'))",
            &[name as &dyn ToSql, payment],
        )?;
    }
    for m in &plan.new_model_names {
        tx.execute(
            "INSERT INTO model_names(model_name, pet_name, capacity, kind) VALUES (?1, ?2, ?3, ?4)",
            params![m.model_name, m.pet_name, m.capacity, m.kind],
        )?;
    }
    for (model_name, colour) in &plan.new_colours {
        let name_id: i64 = tx.query_row(
            "SELECT model_name_id FROM model_names WHERE model_name = ?1",
            [model_name],
            |r| r.get(0),
        )?;
        tx.execute(
            "INSERT INTO models(model_name_id, colour) VALUES (?1, ?2)",
            params![name_id, colour],
        )?;
    }

    // 이름 → 번호(판단과 같은 찾기).
    let mut model_ids: HashMap<(&str, &str), i64> = HashMap::new();
    let mut suppliers: HashMap<&str, (i64, String)> = HashMap::new();
    let mut units = 0usize;
    for g in &plan.groups {
        let supplier = match &g.supplier {
            None => None,
            Some(name) => {
                if !suppliers.contains_key(name.as_str()) {
                    let s: (i64, String) = tx.query_row(
                        "SELECT supplier_id, default_payment FROM suppliers WHERE name = ?1",
                        [name],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )?;
                    suppliers.insert(name.as_str(), s);
                }
                suppliers.get(name.as_str()).cloned()
            }
        };
        let payment = g
            .payment
            .clone()
            .or_else(|| supplier.as_ref().map(|s| s.1.clone()));
        let in_day = day(&g.in_date)?;
        let numbers: Vec<&str> = g
            .units
            .iter()
            .map(|i| plan.add[*i].number.as_str())
            .collect();
        let batch_id = ids::new_uuid_v4();
        let n = g.units.len() as i64;
        tx.execute(
            "INSERT INTO batches(batch_id, state, place_id, supplier_id, receive_method,
                 declared_count, unit_count, payment, payment_own, note, reg_name, reg_gen, reg_role,
                 reg_display, reg_label, registered_at, phone_registered_at, clock_offset_ms,
                 received_at, in_date, test, content_hash, first_result, confirmed_by, confirmed_at,
                 pk_done_at, pk_done_by, import_id)
             VALUES (?1, 'confirmed', ?2, ?3, 'other', ?4, ?4, ?5, ?6, ?7, ?8, '', 'office', ?9, ?8,
                 ?10, ?10, 0, ?11, ?12, 0, ?13, ?14, ?8, ?10, ?11, ?7, ?15)",
            params![
                batch_id,
                g.place_id,
                supplier.as_ref().map(|s| s.0),
                n,
                payment,
                g.payment.is_some(),
                FROM_PK,
                REG_NAME,
                REG_DISPLAY,
                in_day,
                now,
                g.in_date,
                ids::sha256_hex(numbers.join("\n").as_bytes()),
                json!({ "import": true }).to_string(),
                import_id,
            ],
        )?;
        let data = json!({ "import_id": import_id });
        for i in &g.units {
            let u = &plan.add[*i];
            let key = (u.model_name.as_str(), u.colour.as_str());
            let model_id = match model_ids.get(&key) {
                Some(id) => *id,
                None => {
                    let id: i64 = tx.query_row(
                        "SELECT m.model_id FROM models m
                         JOIN model_names n ON n.model_name_id = m.model_name_id
                         WHERE n.model_name = ?1 AND m.colour = ?2",
                        params![u.model_name, u.colour],
                        |r| r.get(0),
                    )?;
                    model_ids.insert(key, id);
                    id
                }
            };
            let state_at = match &u.out_date {
                Some(d) => day(d)?,
                None => in_day,
            };
            tx.execute(
                "INSERT INTO units(batch_id, brand, number, state, place_id, test, defect, carrier,
                     model_id, read_how, cost, note, state_at, confirmed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, 'manual', ?9, ?10, ?11, ?12)",
                params![
                    batch_id,
                    u.brand,
                    u.number,
                    u.state(),
                    g.place_id,
                    u.defect,
                    u.carrier,
                    model_id,
                    u.cost,
                    u.note,
                    state_at,
                    in_day,
                ],
            )?;
            let unit_id = tx.last_insert_rowid();
            events::append(
                tx,
                &NewEvent {
                    at: now,
                    kind: STOCK_IMPORTED,
                    batch_id: Some(&batch_id),
                    unit_id: Some(unit_id),
                    actor,
                    place_id: Some(g.place_id),
                    reason: None,
                    data: Some(&data),
                    obs_key: None,
                },
            )?;
            units += 1;
        }
    }

    // 요약에는 수만(이름·번호 없음).
    let summary = json!({
        "skipped": plan.skipped,
        "by_place": plan.by_place.iter().map(|(id, _, n)| json!({ "place_id": id, "count": n }))
            .collect::<Vec<_>>(),
    });
    tx.execute(
        "INSERT INTO stock_imports(import_id, at, by_display, file_sha256, units, batches, summary)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            import_id,
            now,
            by,
            file_sha256,
            units as i64,
            plan.groups.len() as i64,
            summary.to_string(),
        ],
    )?;
    Ok(Done {
        import_id,
        units,
        batches: plan.groups.len(),
    })
}

/// 들여온 그대로가 아닌 폰 수: 상태가 재고·고객분출이 아니거나, 위치가 묶음과 다르거나, 일이 붙었거나,
/// `stock_imported` 말고 다른 기록이 있으면 '쓴 폰'이에요(설계 2-7).
fn used_count(conn: &Connection, import_id: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM units u JOIN batches b ON b.batch_id = u.batch_id
         WHERE b.import_id = ?1 AND u.deleted = 0 AND (
             u.state NOT IN ('stock', 'customer_out') OR u.place_id <> b.place_id
             OR u.last_action_id IS NOT NULL
             OR EXISTS (SELECT 1 FROM events e WHERE e.unit_id = u.unit_id AND e.kind <> ?2))",
        params![import_id, STOCK_IMPORTED],
        |r| r.get(0),
    )
}

/// [지난 들여오기] 한 줄 `{import_id, at, by_display, units, batches, undone_at, can_undo}`. 없으면 `None`.
fn row(conn: &Connection, import_id: &str) -> rusqlite::Result<Option<Value>> {
    let found: Option<(i64, String, i64, i64, Option<i64>)> = conn
        .query_row(
            "SELECT at, by_display, units, batches, undone_at FROM stock_imports
             WHERE import_id = ?1 AND deleted = 0",
            [import_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((at, by_display, units, batches, undone_at)) = found else {
        return Ok(None);
    };
    let can_undo = undone_at.is_none() && used_count(conn, import_id)? == 0;
    Ok(Some(json!({
        "import_id": import_id,
        "at": at,
        "by_display": by_display,
        "units": units,
        "batches": batches,
        "undone_at": undone_at,
        "can_undo": can_undo,
    })))
}

/// 최근 들여오기 20개(최근 것 먼저).
pub fn list(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    let ids: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT import_id FROM stock_imports WHERE deleted = 0
             ORDER BY at DESC, import_id DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map([PK_LIST_MAX], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(v) = row(conn, &id)? {
            out.push(v);
        }
    }
    Ok(out)
}

/// 되돌리기: 모든 폰이 들여온 그대로일 때만 폰·묶음을 반려(사유 `폰클 가져오기 되돌림`)로 바꾸고 묶음마다
/// `stock_import_undone`을 남겨요. 쓴 폰이 있으면 409 `pk_import_used`(`count`), 없는 들여오기는 404, 이미
/// 되돌렸으면 바꾸지 않고 그 줄 그대로예요. 만든 거래처·모델명·색은 그대로 둬요.
pub fn undo(tx: &Transaction, import_id: &str, actor: &Actor, now: i64) -> Result<Value, ApiError> {
    let undone: Option<Option<i64>> = tx
        .query_row(
            "SELECT undone_at FROM stock_imports WHERE import_id = ?1 AND deleted = 0",
            [import_id],
            |r| r.get(0),
        )
        .optional()?;
    match undone {
        None => return Err(ApiError::of(Code::NotFound)),
        Some(Some(_)) => {}
        Some(None) => {
            let used = used_count(tx, import_id)?;
            if used > 0 {
                return Err(ApiError::of(Code::PkImportUsed).with("count", Value::from(used)));
            }
            let by = by_of(actor);
            let batches: Vec<(String, i64)> = {
                let mut stmt = tx.prepare(
                    "SELECT batch_id, place_id FROM batches WHERE import_id = ?1 AND deleted = 0
                     ORDER BY rowid",
                )?;
                let rows = stmt.query_map([import_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            let data = json!({ "import_id": import_id });
            for (batch_id, place_id) in &batches {
                tx.execute(
                    "UPDATE units SET state = 'rejected', rejected_via = 'batch',
                         rejected_reason = ?2, rejected_at = ?3, state_at = ?3
                     WHERE batch_id = ?1 AND deleted = 0",
                    params![batch_id, UNDO_REASON, now],
                )?;
                tx.execute(
                    "UPDATE batches SET state = 'rejected', rejected_by = ?2, rejected_at = ?3,
                         rejected_reason = ?4
                     WHERE batch_id = ?1",
                    params![batch_id, by, now, UNDO_REASON],
                )?;
                events::append(
                    tx,
                    &NewEvent {
                        at: now,
                        kind: STOCK_IMPORT_UNDONE,
                        batch_id: Some(batch_id),
                        unit_id: None,
                        actor,
                        place_id: Some(*place_id),
                        reason: Some(UNDO_REASON),
                        data: Some(&data),
                        obs_key: None,
                    },
                )?;
            }
            tx.execute(
                "UPDATE stock_imports SET undone_at = ?2, undone_by = ?3 WHERE import_id = ?1",
                params![import_id, now, by],
            )?;
        }
    }
    row(tx, import_id)?.ok_or_else(|| ApiError::of(Code::NotFound))
}
