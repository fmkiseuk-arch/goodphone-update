//! `POST /api/v1/batches`(약속 2-5): 묶음 등록. 전부 아니면 전무예요(막힌 번호가 하나라도 있으면 묶음 전체를
//! 안 받고 관찰 기록만 남겨요). 같은 `batch_id`를 다시 보내면 처음 결과(같은 영수증)를 줘요. 입구는
//! 트랜잭션 앞에서만 부르고(`place::resolve`), 쓰기는 한 트랜잭션(`insert`)이에요.

use super::body::{self, BatchIn, UnitIn};
use super::judge::{self, Judged, Verdict};
use super::names::{self, Ask, Finder};
use super::place;
use super::receipt::{self, ReceiptFields};
use crate::auth::key::{self, Key, Scope};
use crate::clock::kst_date;
use crate::db::settings::SettingsCache;
use crate::error::{ApiError, Code};
use crate::events::{self, Actor, NewEvent, Role};
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::limits::DRAIN_MAX;
use crate::models::{Keys, ModelHit};
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use axum::http::HeaderMap;
use rusqlite::types::Type;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::sync::Arc;

/// 앱이 자기 판 번호를 보내는 머리글(묶음에 적어 둬요).
const APP_VERSION_HEADER: &str = "x-gp-app-version";
/// 통신사가 없거나 목록에 없는 폰의 글.
const CARRIER_MESSAGE: &str = "통신사를 골라 주세요";
/// 사진 줄 넣기. 아무도 기다리지 않던 옛 줄이면 기다리기 시작한 때를 지금으로 돌려요(그래야 새 묶음의 사진이
/// 바로 '사진 없어짐'으로 보이지 않아요).
const PHOTO_UPSERT: &str = "INSERT INTO photos(sha256, wanted_since) VALUES (?1, ?2)
    ON CONFLICT(sha256) DO UPDATE SET wanted_since = excluded.wanted_since
    WHERE photos.received_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM unit_photos up JOIN units u ON u.unit_id = up.unit_id
        WHERE up.sha256 = photos.sha256 AND up.deleted = 0 AND u.state <> 'rejected')";

/// 등록한 사람(열쇠로 정해요. 본문의 칸은 보지 않아요. 서명이 맞는 영수증이면 영수증에 적힌 사람이에요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Registrant {
    pub name: String,
    pub gen: String,
    pub role: Role,
    pub display: String,
    pub label: String,
    pub device_id: Option<i64>,
}

impl Registrant {
    /// 서명이 맞는 영수증에 적힌 사람(약속 2-5의 3). 폰은 모르고, `label`은 `display`에서 처음 나오는 `" · "`
    /// 앞까지예요. 묶음에 넣을 수 없는 역할이면 `None`이에요(새 등록으로 다뤄요).
    fn from_receipt(f: &ReceiptFields) -> Option<Registrant> {
        let role = match f.role.as_str() {
            "staff" => Role::Staff,
            "office" => Role::Office,
            _ => return None,
        };
        let label = f
            .display
            .split_once(" · ")
            .map_or(f.display.as_str(), |(head, _)| head);
        Some(Registrant {
            name: f.name.clone(),
            gen: f.gen.clone(),
            role,
            display: f.display.clone(),
            label: label.to_string(),
            device_id: None,
        })
    }

    fn actor(&self) -> Actor {
        Actor {
            name: Some(self.name.clone()),
            gen: Some(self.gen.clone()),
            role: self.role,
            display: Some(self.display.clone()),
            device_id: self.device_id,
        }
    }
}

/// 넣을 묶음과 정해 둔 것들.
pub struct NewBatch<'a> {
    pub b: &'a BatchIn,
    /// 받은 본문 그대로(내용 해시용).
    pub raw_body: &'a Value,
    pub reg: Registrant,
    pub t: i64,
    pub received_at: i64,
    pub place_id: i64,
    pub flags: Vec<String>,
    pub test: bool,
    pub app_version: Option<String>,
    /// 서명이 맞는 영수증으로 다시 넣을 때만 참이에요(번호 규칙과 통신사 목록을 다시 보지 않아요).
    pub trusted: bool,
    /// 폰마다 이미 정한 모델과 상품 바코드가 의심스러운지(PC [입고하기]는 사람이 고른 것이 있어서 먼저 정해요). `None`이면 여기서 찾아요.
    pub models: Option<Vec<(Option<ModelHit>, bool)>>,
}

/// `insert`의 결과.
#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    /// 새로 넣었어요(200의 본문).
    Stored(Value),
    /// 그사이 같은 묶음이 들어와 있었어요(처음 결과).
    Existing(Value),
    /// 막힌 번호들의 줄(409). 관찰 기록만 남겼어요.
    Blocked(Vec<Value>),
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 처음 결과(`first_result`)에 지금의 `state`와 `missing_photos`를 넣은 것. 없는 묶음이면 `None`이에요.
pub fn existing_reply(conn: &Connection, batch_id: &str) -> rusqlite::Result<Option<Value>> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT first_result, state FROM batches WHERE batch_id = ?1",
            [batch_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((first, state)) = row else {
        return Ok(None);
    };
    let broken = || rusqlite::Error::InvalidColumnType(0, "first_result".to_string(), Type::Text);
    let mut reply: Value = serde_json::from_str(&first).map_err(|_| broken())?;
    let missing = missing_photos(conn, batch_id)?;
    let obj = reply.as_object_mut().ok_or_else(broken)?;
    obj.insert("state".to_string(), json!(state));
    obj.insert("missing_photos".to_string(), json!(missing));
    Ok(Some(reply))
}

/// 그 묶음의 반려되지 않은 폰이 가진 사진 가운데 아직 안 온 것. 겹치지 않게 (`unit_id`, `sha256`) 순이에요.
pub fn missing_photos(conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT up.sha256 FROM unit_photos up
         JOIN units u ON u.unit_id = up.unit_id
         JOIN photos p ON p.sha256 = up.sha256
         WHERE u.batch_id = ?1 AND u.state <> 'rejected' AND up.deleted = 0
           AND p.received_at IS NULL
         GROUP BY up.sha256
         ORDER BY MIN(up.unit_id), up.sha256",
    )?;
    let rows = stmt.query_map([batch_id], |r| r.get(0))?;
    rows.collect()
}

/// 거래처의 기본 결제. 없는 거래처면 `None`이고, `unused_ok`가 거짓이면 안 쓰는 거래처도 `None`이에요.
fn supplier_payment(
    conn: &Connection,
    supplier_id: i64,
    unused_ok: bool,
) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT default_payment FROM suppliers
         WHERE supplier_id = ?1 AND deleted = 0 AND (active = 1 OR ?2)",
        params![supplier_id, unused_ok],
        |r| r.get(0),
    )
    .optional()
}

/// 위치의 이름. 없는 위치면 `None`이고, `unused_ok`가 거짓이면 안 쓰는 위치도 `None`이에요.
fn place_name(
    conn: &Connection,
    place_id: i64,
    unused_ok: bool,
) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT name FROM places WHERE place_id = ?1 AND deleted = 0 AND (active = 1 OR ?2)",
        params![place_id, unused_ok],
        |r| r.get(0),
    )
    .optional()
}

/// 사용 중인 위치의 이름. 없거나 안 쓰는 위치면 `None`이에요(`place::resolve`도 `seen_place_id`를 이것으로 봐요).
pub fn usable_place(conn: &Connection, place_id: i64) -> rusqlite::Result<Option<String>> {
    place_name(conn, place_id, false)
}

/// 묶음에 넣는 거래처: (번호, 기본 결제).
type Supplier = (i64, String);

/// 묶음의 거래처(약속 2-5의 6). 새 등록은 사용 중인 거래처여야 해요(아니면 400 `supplier_id`). 서명이 맞는
/// 영수증(`trusted`)은 안 쓰는 거래처도 받고, 모르는 거래처면 거래처 없이(결제도 없이) 넣어요.
fn supplier_of(
    conn: &Connection,
    supplier_id: Option<i64>,
    trusted: bool,
) -> Result<Option<Supplier>, ApiError> {
    let Some(id) = supplier_id else {
        return Ok(None);
    };
    match supplier_payment(conn, id, trusted)? {
        Some(payment) => Ok(Some((id, payment))),
        None if trusted => Ok(None),
        None => Err(bad("supplier_id")),
    }
}

fn judge_all(conn: &Connection, n: &NewBatch) -> rusqlite::Result<Vec<Judged>> {
    if let Some(models) = &n.models {
        let units = n.b.units.iter().zip(models);
        return units
            .map(|(u, (m, gtin_doubt))| {
                let judged = judge::judge_with(conn, u, n.test, !n.trusted, || Ok(m.clone()))?;
                Ok(Judged {
                    gtin_doubt: *gtin_doubt,
                    ..judged
                })
            })
            .collect();
    }
    let mut finder = Finder::new(n.received_at);
    let supplier = n.b.supplier_id;
    n.b.units
        .iter()
        .map(|u| {
            let mut judged = judge::judge(conn, &mut finder, u, supplier, n.test, !n.trusted)?;
            // 앱 카메라로 찍은 폰의 이름은 거래처를 아는 여기서 정해요. 막힌 번호는 넣지 않아서 그대로 둬요
            let shot = !u.pasted() && judged.have.is_none();
            if let Some(hit) = judged.model.take_if(|_| shot) {
                let ask = Ask {
                    brand: &u.brand,
                    keys: Keys {
                        gtin_doubt: judged.gtin_doubt,
                        ..u.keys()
                    },
                    name: None,
                    supplier,
                    carrier: None,
                };
                judged.model = finder.name_for_supplier(conn, &ask, hit)?;
            }
            Ok(judged)
        })
        .collect()
}

/// 폰의 `app_model` 칸. 라벨에서 읽은 것이 없고 붙여 넣은 글이 있으면 그 글을 모델 · 색 · 용량으로 나눠 넣어요(묶음
/// 화면과 [이름 붙이기]가 지금 모양 그대로 써요).
fn app_model_of(u: &UnitIn) -> Option<String> {
    let told = |m: &Value| {
        m.as_object()
            .is_some_and(|o| o.values().any(|v| !v.is_null()))
    };
    let read = u.app_model.as_ref().filter(|m| told(m));
    let said = u.name_text.as_deref().map(names::split_name);
    let said =
        said.map(|s| json!({ "model": s.model, "colour": s.colour, "capacity": s.capacity }));
    read.or(said.as_ref().filter(|m| told(m)))
        .or(u.app_model.as_ref())
        .map(Value::to_string)
}

/// 번호 규칙(400 `bad_number`) → 통신사(400 `bad_carrier`). 통신사는 설정의 목록에 있거나 `unknown`이어야 해요.
fn check_rules(settings: &SettingsCache, b: &BatchIn, judged: &[Judged]) -> Result<(), ApiError> {
    let invalid: Vec<Value> = b
        .units
        .iter()
        .zip(judged)
        .filter(|(_, j)| j.verdict == Verdict::Invalid)
        .map(|(u, j)| judge::line(u, j))
        .collect();
    if !invalid.is_empty() {
        return Err(ApiError::of(Code::BadNumber).with("units", Value::Array(invalid)));
    }
    let carriers = settings.carriers();
    let known = |c: &str| c == "unknown" || carriers.iter().any(|x| x == c);
    let no_carrier: Vec<Value> = b
        .units
        .iter()
        .zip(judged)
        .filter(|(u, _)| !u.carrier.as_deref().is_some_and(known))
        .map(|(u, j)| {
            json!({
                "brand": u.brand,
                "number": u.number,
                "verdict": j.verdict.as_str(),
                "message": CARRIER_MESSAGE,
            })
        })
        .collect();
    if !no_carrier.is_empty() {
        return Err(ApiError::of(Code::BadCarrier).with("units", Value::Array(no_carrier)));
    }
    Ok(())
}

/// 막힌 번호가 있으면 '같은 번호 다른 모델?' 관찰 기록을 남기고 그 줄들을 돌려줘요.
fn blocked_lines(
    tx: &Transaction,
    n: &NewBatch,
    judged: &[Judged],
) -> rusqlite::Result<Option<Vec<Value>>> {
    let hits: Vec<(&UnitIn, &Judged)> =
        n.b.units
            .iter()
            .zip(judged)
            .filter(|(_, j)| matches!(j.verdict, Verdict::Blocked | Verdict::BlockedOtherModel))
            .collect();
    if hits.is_empty() {
        return Ok(None);
    }
    let actor = n.reg.actor();
    for (u, j) in &hits {
        judge::observe(
            tx,
            "batches",
            &n.b.batch_id,
            u,
            j,
            &actor,
            Some(n.place_id),
            n.received_at,
        )?;
    }
    Ok(Some(hits.iter().map(|(u, j)| judge::line(u, j)).collect()))
}

fn is_unique_clash(e: &rusqlite::Error) -> bool {
    matches!(
        e,
        rusqlite::Error::SqliteFailure(f, _)
            if f.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
                || f.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_PRIMARYKEY
    )
}

/// 쓰기 트랜잭션 하나에서(약속 2-5의 6): 같은 묶음이 있나 → 거래처·위치 → 번호 규칙 → 통신사 → 막힌 번호
/// → 묶음·폰·사진·기록 넣기. 400은 `Err`라서 아무것도 남지 않아요. `Blocked`는 `Ok`라서 관찰 기록만 커밋돼요.
/// 서명이 맞는 영수증(`trusted`)은 안 쓰는 거래처·위치도 받고, 모르는 거래처는 거래처 없이 넣고, 없는 위치만
/// 400이에요. 번호 규칙과 통신사 목록은 다시 보지 않고 막힌 번호는 다시 봐요.
pub fn insert(
    tx: &Transaction,
    settings: &SettingsCache,
    n: &NewBatch,
) -> Result<Outcome, ApiError> {
    let b = n.b;
    if let Some(reply) = existing_reply(tx, &b.batch_id)? {
        return Ok(Outcome::Existing(reply));
    }
    let supplier = supplier_of(tx, b.supplier_id, n.trusted)?;
    let place_name = place_name(tx, n.place_id, n.trusted)?.ok_or_else(|| bad("place_id"))?;
    let judged = judge_all(tx, n)?;
    if !n.trusted {
        check_rules(settings, b, &judged)?;
    }
    if let Some(lines) = blocked_lines(tx, n, &judged)? {
        return Ok(Outcome::Blocked(lines));
    }
    tx.execute_batch("SAVEPOINT register")?;
    match write_rows(tx, settings, n, supplier.as_ref(), &place_name, &judged) {
        Ok(()) => tx.execute_batch("RELEASE register")?,
        Err(e) if is_unique_clash(&e) => {
            // 같은 순간의 같은 묶음·같은 번호: 넣던 줄을 되돌리고 처음 결과나 막힌 번호의 답을 줘요.
            tx.execute_batch("ROLLBACK TO register; RELEASE register")?;
            if let Some(reply) = existing_reply(tx, &b.batch_id)? {
                return Ok(Outcome::Existing(reply));
            }
            let judged = judge_all(tx, n)?;
            return match blocked_lines(tx, n, &judged)? {
                Some(lines) => Ok(Outcome::Blocked(lines)),
                None => Err(e.into()),
            };
        }
        Err(e) => return Err(e.into()),
    }
    let reply = existing_reply(tx, &b.batch_id)?.ok_or_else(|| ApiError::of(Code::Internal))?;
    Ok(Outcome::Stored(reply))
}

/// 묶음 한 줄 → 폰마다 한 줄·사진·기록. 처음 결과(`first_result`)와 영수증도 여기서 만들어 적어요. 서명이 맞는
/// 영수증으로 다시 넣을 때는 사람·시각·위치·표시와 내용 해시가 처음과 같아서 영수증도 처음 것과 같아요.
fn write_rows(
    tx: &Transaction,
    settings: &SettingsCache,
    n: &NewBatch,
    supplier: Option<&Supplier>,
    place_name: &str,
    judged: &[Judged],
) -> rusqlite::Result<()> {
    let b = n.b;
    let reg = &n.reg;
    let unit_count = i64::try_from(b.units.len()).unwrap_or(i64::MAX);
    let mut flags = n.flags.clone();
    flags.sort();
    let has = |code: &str| flags.iter().any(|f| f == code);
    let fields = ReceiptFields {
        batch_id: b.batch_id.clone(),
        name: reg.name.clone(),
        gen: reg.gen.clone(),
        role: reg.role.as_str().to_string(),
        display: reg.display.clone(),
        registered_at: n.t,
        place_id: n.place_id,
        flags: flags.clone(),
        content_hash: receipt::content_hash(n.raw_body),
    };
    let sig = receipt::sign(&settings.receipt_key(), &fields);
    let in_date = kst_date(n.t);
    let first = json!({
        "batch_id": b.batch_id,
        "unit_count": unit_count,
        "place": { "place_id": n.place_id, "name": place_name },
        "registered_by": reg.display,
        "registered_label": reg.label,
        "registered_at": n.t,
        "in_date": in_date,
        "flags": flags,
        "receipt": receipt::to_json(&fields, &sig),
    });
    // 모르거나 안 쓰는 `seen_place_id`는 없는 값으로 넣어요(이 칸 때문에 400이 되지 않아요).
    let seen_place_id = match b.seen_place_id {
        Some(id) if usable_place(tx, id)?.is_some() => Some(id),
        _ => None,
    };
    tx.execute(
        "INSERT INTO batches(batch_id, state, place_id, supplier_id, supplier_name, receive_method,
             tracking_no, declared_count, unit_count, count_reason, payment, payment_own, note,
             place_reason, reg_name, reg_gen, reg_role, reg_display, reg_label, reg_device_id,
             registered_at, phone_registered_at, clock_offset_ms, received_at, in_date,
             seen_place_id, flag_place_guess, flag_place_changed, flag_no_attendance,
             flag_phone_clock, test, app_version, content_hash, first_result)
         VALUES (?1, 'pending', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, ?14, ?15,
             ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32)",
        params![
            b.batch_id,
            n.place_id,
            supplier.map(|s| s.0),
            b.supplier_name,
            b.receive_method,
            b.tracking_no,
            b.declared_count,
            unit_count,
            b.count_reason,
            supplier.map(|s| s.1.as_str()),
            b.note,
            b.place_reason,
            reg.name,
            reg.gen,
            reg.role.as_str(),
            reg.display,
            reg.label,
            reg.device_id,
            n.t,
            b.registered_at,
            b.clock_offset_ms,
            n.received_at,
            in_date,
            seen_place_id,
            has("place_guess"),
            has("place_changed"),
            has("no_attendance"),
            has("phone_clock"),
            n.test,
            n.app_version,
            fields.content_hash,
            first.to_string(),
        ],
    )?;
    let actor = reg.actor();
    for (u, j) in b.units.iter().zip(judged) {
        tx.execute(
            "INSERT INTO units(batch_id, brand, number, state, place_id, test, defect, carrier,
                 model_id, app_model, gtin, gtin_doubt, label_key, code, code_one_colour, read_how,
                 original_number, raw, format, note, state_at, via, name_text, name_key)
             VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
                 ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)",
            params![
                b.batch_id,
                u.brand,
                u.number,
                n.place_id,
                n.test,
                u.defect,
                u.carrier.as_deref().unwrap_or("unknown"),
                j.model.as_ref().map(|m| m.model_id),
                app_model_of(u),
                u.gtin,
                j.gtin_doubt,
                u.label_key,
                u.code,
                u.code_one_colour,
                u.read,
                u.original_number,
                u.raw,
                u.format,
                u.note,
                // 첫 변화 전에도 '바뀐 때'가 있게 받은 때로(재고조사 '조사 중 바뀜', 전체 점검 2A-1).
                n.received_at,
                u.via,
                u.name_text,
                u.name_text.as_deref().and_then(names::key_of),
            ],
        )?;
        let unit_id = tx.last_insert_rowid();
        for p in &u.photos {
            tx.execute(PHOTO_UPSERT, params![p.sha256, n.received_at])?;
            tx.execute(
                "INSERT INTO unit_photos(unit_id, sha256, kind) VALUES (?1, ?2, ?3)",
                params![unit_id, p.sha256, p.kind],
            )?;
        }
        // 짐작한 통신사를 적어 둬요: 확인 화면은 지금 통신사가 이것 그대로일 때만 짐작이라고 말해요(`usual::LOOK_SQL`).
        let guess = u.carrier.as_ref().filter(|c| u.carrier_guess && *c != "unknown");
        // 화면은 확실하다고 했는데 여기서 의심한 상품 바코드도요: 이름을 붙일 때 그 바코드가 이 상자의 것인지 물어요(`pc::naming`).
        let doubted = j.gtin_doubt && !u.gtin_doubt;
        // 모델을 어떻게 정했는지도 적어 둬요(`names::named_by`): 거래처를 바로잡으면 저절로 정한 폰클 이름만 새 거래처를 따라가요
        let how = j.model.as_ref().map(|m| m.matched_kind);
        let mut told = serde_json::Map::new();
        told.extend(guess.map(|carrier| ("carrier_guess".to_string(), json!(carrier))));
        told.extend(doubted.then(|| ("gtin_doubt".to_string(), json!(true))));
        told.extend(how.map(|how| ("name_how".to_string(), json!(how))));
        let told = (!told.is_empty()).then_some(serde_json::Value::Object(told));
        events::append(
            tx,
            &NewEvent {
                at: n.t,
                kind: events::BATCH_REGISTERED,
                batch_id: Some(&b.batch_id),
                unit_id: Some(unit_id),
                actor: &actor,
                place_id: Some(n.place_id),
                reason: None,
                data: told.as_ref(),
                obs_key: None,
            },
        )?;
    }
    Ok(())
}

/// 409 `batch_blocked`(글에 막힌 대수, `units[]`에 그 폰들).
fn blocked_error(units: Vec<Value>) -> ApiError {
    let e = ApiError::of(Code::BatchBlocked);
    let message = e.message.replace("{n}", &units.len().to_string());
    e.msg(message).with("units", Value::Array(units))
}

/// 역할마다의 모양: `Staff`가 위치를 보냈으면 사유가 꼭, `Office`는 위치가 꼭 있어야 해요.
fn shape_for_role(role: Role, b: &BatchIn) -> Result<(), ApiError> {
    match role {
        Role::Office if b.place_id.is_none() => Err(bad("place_id")),
        Role::Staff if b.place_id.is_some() && b.place_reason.is_none() => Err(bad("place_reason")),
        _ => Ok(()),
    }
}

/// 쓰기 트랜잭션 하나에서 `write`(`insert`)를 돌려 답을 만들어요: 넣었거나 이미 있던 묶음은 200, 막힌 번호는 409.
pub(crate) async fn finish<F>(st: &St, write: F) -> ApiResult
where
    F: FnOnce(&Transaction, &SettingsCache) -> Result<Outcome, ApiError> + Send + 'static,
{
    let settings = Arc::clone(&st.settings);
    match st.db.write(move |tx| write(tx, &settings)).await? {
        Outcome::Stored(v) | Outcome::Existing(v) => Ok(Out(v)),
        Outcome::Blocked(units) => Err(blocked_error(units)),
    }
}

/// 서명이 맞는 영수증으로 다시 넣어요(약속 2-5의 3): 모양만 보고, 입구에 묻지 않고 시각·위치 규칙도 보지 않아요.
/// 등록한 사람·시각·위치·표시는 영수증의 것이고(`test`가 있으면 시험 묶음), 받은 때만 지금이에요.
async fn register_again(
    st: &St,
    raw: Value,
    f: ReceiptFields,
    reg: Registrant,
    app_version: Option<String>,
) -> ApiResult {
    let b = body::parse_batch(&raw)?;
    let received_at = st.clock.now_ms();
    let test = f.flags.iter().any(|flag| flag == "test");
    finish(st, move |tx, settings| {
        insert(
            tx,
            settings,
            &NewBatch {
                b: &b,
                raw_body: &raw,
                reg,
                t: f.registered_at,
                received_at,
                place_id: f.place_id,
                flags: f.flags,
                test,
                app_version,
                trusted: true,
                models: None,
            },
        )
    })
    .await
}

/// `POST /api/v1/batches`(약속 2-5의 순서): 문지기·열쇠(거절이면 본문을 버린 뒤) → 본문 → 같은 `batch_id`면
/// 처음 결과 → 서명이 맞는 영수증이면 그대로 다시 넣기 → 사람·묶음 열쇠의 범위 → 모양 → 시각·위치(입구,
/// 트랜잭션 밖) → 쓰기 트랜잭션 하나.
pub async fn batches(
    gate: Result<Gate, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult {
    let key = match (gate, key) {
        (Ok(_), Ok(key)) => key,
        (Err(e), _) | (_, Err(e)) => {
            drain(body, DRAIN_MAX).await;
            return Err(e);
        }
    };
    let raw = ApiJson::read(body).await?;
    let batch_id = body::uuid(raw.get("batch_id"), "batch_id")?;
    // 이미 들어온 묶음이면 본문의 나머지도, 열쇠가 누구 것인지도 보지 않아요.
    let id = batch_id.clone();
    if let Some(reply) = st.db.read(move |c| Ok(existing_reply(c, &id)?)).await? {
        return Ok(Out(reply));
    }
    let app_version = headers
        .get(APP_VERSION_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    // 서명이 맞는 영수증은 어떤 열쇠든(사람 없는 열쇠, 다른 묶음의 묶음 열쇠도) 받아요.
    let again = receipt::verify(&st.settings.receipt_key(), &raw)
        .and_then(|f| Registrant::from_receipt(&f).map(|reg| (f, reg)));
    if let Some((f, reg)) = again {
        return register_again(&st, raw, f, reg, app_version).await;
    }
    let person = key.person()?.clone();
    if key.scope == Scope::Batch && key.batch_id.as_deref() != Some(batch_id.as_str()) {
        return Err(ApiError::of(Code::Forbidden));
    }
    let b = body::parse_batch(&raw)?;
    let role = key::role_of(&st.settings, &person.name);
    shape_for_role(role, &b)?;
    let received_at = st.clock.now_ms();
    let ask = place::PlaceAsk::of_batch(&b);
    let placed = place::resolve(&st, &key, &person, role, &ask, received_at).await?;
    let home = person.home_store.clone();
    let name = person.name.clone();
    let seen = placed.seen.clone();
    let (display, label) = st
        .db
        .read(move |c| Ok(work::display(c, home.as_deref(), &name, seen.as_ref())?))
        .await?;
    let reg = Registrant {
        name: person.name,
        gen: person.gen,
        role,
        display,
        label,
        device_id: Some(key.device_id),
    };
    let flags: Vec<String> = placed.flags.iter().map(|f| f.to_string()).collect();
    let (t, place_id, test) = (placed.t, placed.place_id, placed.test);
    finish(&st, move |tx, settings| {
        insert(
            tx,
            settings,
            &NewBatch {
                b: &b,
                raw_body: &raw,
                reg,
                t,
                received_at,
                place_id,
                flags,
                test,
                app_version,
                trusted: false,
                models: None,
            },
        )
    })
    .await
}
