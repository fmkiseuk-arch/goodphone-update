//! `slips` 읽기·쓰기(약속 1-6): 접수번호·줄 번호 만들기, 잠가 저장하기, 접수 보기(`SlipView`, 1-2).

use super::body::phone_shape;
use super::{lock, row};
use crate::auth::roster::ROSTER_KEY;
use crate::clock;
use crate::db::settings;
use crate::error::{ApiError, Code};
use crate::ids;
use crate::limits::LEDGER_STUCK_MS;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};

/// 하루 접수번호의 끝(약속 0-1: 하루 9,999건까지).
const SEQ_MAX: i64 = 9_999;
/// 그날 접수번호의 바닥(`settings`, `{date: 한국 날짜, seq}`): 그날의 다음 번호는 이보다 커요. `skip_seq`·`skip_shown`이 적어요.
const SEQ_FLOOR_KEY: &str = "slip_seq_floor";
/// 판 번호가 바뀔 때 건너뛰는 수(지금 DB가 모르는 그날 접수보다 넉넉히 커요).
const SEQ_SKIP: i64 = 500;
/// 바닥의 끝. 하루에 판 번호가 몇 번 바뀌어도 그날 번호를 다 써 버리지 않아요.
const SEQ_FLOOR_MAX: i64 = 9_000;
/// 하루 접수번호를 다 썼을 때의 글.
const SEQ_USED_UP: &str = "오늘 접수번호를 다 썼어요. 관리자에게 알려 주세요";

/// 새 접수 한 건(잠그기 전 값). 손님 값은 `plain`(잠글 JSON)에만 있고, `shown`은 가린 값만이에요.
pub struct NewSlip {
    pub req: String,
    pub kst_date: String,
    pub created_at: i64,
    pub by_name: String,
    pub by_gen: Option<String>,
    pub by_role: &'static str,
    pub device_id: Option<i64>,
    pub seller: String,
    pub place_id: i64,
    pub sk: String,
    pub car: String,
    pub typ: String,
    pub goods: String,
    pub serial: String,
    pub serial_later: bool,
    pub usim_only: bool,
    pub shown: String,
    pub plain: Vec<u8>,
    pub warn: String,
    pub dup_of: Option<String>,
    /// 인쇄 값(약속 1-7, 다시 쓴 JSON 글). 손님 값은 들어 있지 않아요.
    pub form: Option<String>,
    /// 서버가 다시 계산한 단가표 값(JSON 글, 판매 ④). 없으면 단가표 없는 접수예요.
    pub price: Option<String>,
}

/// 저장한 접수의 번호들.
pub struct Saved {
    pub slip_id: i64,
    pub no: String,
    pub rid: String,
}

/// 접수가 하나라도 있는지(열쇠를 새로 만들어도 되는지, 약속 1-6).
pub fn has_any(c: &Connection) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS(SELECT 1 FROM slips)", [], |r| r.get(0))
}

/// 그 `req`의 접수(번호, 누른 사람).
pub fn by_req(c: &Connection, req: &str) -> rusqlite::Result<Option<(i64, String)>> {
    c.query_row(
        "SELECT slip_id, by_name FROM slips WHERE req = ?1",
        [req],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// 그 접수번호의 접수(번호, 누른 사람).
pub fn by_no(c: &Connection, no: &str) -> rusqlite::Result<Option<(i64, String)>> {
    c.query_row(
        "SELECT slip_id, by_name FROM slips WHERE no = ?1 AND deleted = 0",
        [no],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// 그 접수의 한국 날짜(`YYYY-MM-DD`).
pub fn kst_date_of(c: &Connection, slip_id: i64) -> rusqlite::Result<String> {
    c.query_row(
        "SELECT kst_date FROM slips WHERE slip_id = ?1",
        [slip_id],
        |r| r.get(0),
    )
}

/// 그 접수번호의 (누른 사람, 인쇄 값 글). 접수가 없으면 `None`.
pub fn form_of(c: &Connection, no: &str) -> rusqlite::Result<Option<(String, Option<String>)>> {
    c.query_row(
        "SELECT by_name, form FROM slips WHERE no = ?1 AND deleted = 0",
        [no],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// 내가 누른 접수(`since_kst_date`부터, 새것 먼저).
pub fn mine(c: &Connection, by_name: &str, since_kst_date: &str) -> rusqlite::Result<Vec<i64>> {
    let mut stmt = c.prepare(
        "SELECT slip_id FROM slips
         WHERE by_name = ?1 AND kst_date >= ?2 AND deleted = 0
         ORDER BY created_at DESC, slip_id DESC",
    )?;
    let rows = stmt.query_map(params![by_name, since_kst_date], |r| r.get(0))?;
    rows.collect()
}

/// 그 사람이 그 한국 날짜에 낸 접수 수(지운 것도 세요: 접수번호를 쓴 만큼이에요).
pub fn count_by_day(c: &Connection, by_name: &str, kst_date: &str) -> rusqlite::Result<i64> {
    c.query_row(
        "SELECT COUNT(*) FROM slips WHERE by_name = ?1 AND kst_date = ?2",
        params![by_name, kst_date],
        |r| r.get(0),
    )
}

/// 그 일련번호의 `since_ms`부터의 가장 최근 접수 `{no, at, store}`(약속 2-4의 `dup`, 409 `slip_dup`의 덧붙임).
pub fn last_by_serial(
    c: &Connection,
    serial: &str,
    since_ms: i64,
) -> rusqlite::Result<Option<Value>> {
    if serial.is_empty() {
        return Ok(None);
    }
    c.query_row(
        "SELECT s.no, s.created_at, p.name FROM slips s
         LEFT JOIN places p ON p.place_id = s.place_id
         WHERE s.serial = ?1 AND s.created_at >= ?2 AND s.deleted = 0
         ORDER BY s.created_at DESC, s.slip_id DESC LIMIT 1",
        params![serial, since_ms],
        |r| {
            let (no, at, store): (String, i64, Option<String>) = (r.get(0)?, r.get(1)?, r.get(2)?);
            Ok(json!({"no": no, "at": at, "store": store}))
        },
    )
    .optional()
}

/// 그날 마지막으로 쓴 차례: 그날 접수의 가장 큰 `seq`와 그날 바닥 가운데 큰 것(둘 다 없으면 0).
pub fn last_seq(c: &Connection, kst_date: &str) -> rusqlite::Result<i64> {
    let used: i64 = c.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM slips WHERE kst_date = ?1",
        [kst_date],
        |r| r.get(0),
    )?;
    let floor = settings::get_json(c, SEQ_FLOOR_KEY)?
        .filter(|v| v["date"].as_str() == Some(kst_date))
        .and_then(|v| v["seq"].as_i64());
    Ok(used.max(floor.unwrap_or(0)))
}

/// 판 번호가 바뀔 때(`settings::new_epoch`: 되살리기 · 새 판 되돌리기 · '재고 서버 아님'에서 나오기) 그날 접수번호를 넉넉히
/// 건너뛰어요. 지금 DB가 모르는 접수의 번호가 이미 카톡으로 오갔을 수 있어서, 같은 번호를 다른 손님에게 다시 주지 않게요
/// (최종 점검 NEWEYE-1). 접수가 하나도 없으면(첫 설치) 0001부터예요.
pub fn skip_seq(tx: &Transaction, now_ms: i64) -> rusqlite::Result<()> {
    if !has_any(tx)? {
        return Ok(());
    }
    let day = clock::kst_date(now_ms);
    let floor = (last_seq(tx, &day)? + SEQ_SKIP).min(SEQ_FLOOR_MAX);
    settings::set_json(tx, SEQ_FLOOR_KEY, &json!({"date": day, "seq": floor}))
}

/// 되살릴 때 `new_epoch` 바로 뒤에: 지금 쓰던 DB가 그날 `shown`번까지 보여 줬으면 그 번호도 넉넉히 건너뛰어요. 되살리는 DB는
/// 백업 뒤에 낸 번호를 하나도 몰라서, 그 DB만 보면 같은 백업으로 하루에 두 번 되살릴 때 같은 자리로 돌아와요(새 눈 NEWEYE-1).
/// 되살리는 DB에 접수가 하나도 없어도 건너뛰어요. `shown`이 0이면 그대로 둬요.
pub fn skip_shown(tx: &Transaction, now_ms: i64, shown: i64) -> rusqlite::Result<()> {
    let day = clock::kst_date(now_ms);
    // 위쪽 끝(`SEQ_FLOOR_MAX`)보다 뒤까지 보여 줬으면 그 번호 바로 뒤부터예요.
    let floor = (shown + SEQ_SKIP).min(SEQ_FLOOR_MAX).max(shown);
    if shown > 0 && floor > last_seq(tx, &day)? {
        settings::set_json(tx, SEQ_FLOOR_KEY, &json!({"date": day, "seq": floor}))?;
    }
    Ok(())
}

/// 저장(쓰기 안에서): 그날 차례로 접수번호, 겹치지 않는 줄 번호, 그 줄 번호를 덧붙임 자료로 잠근 `secret`.
pub fn insert(tx: &Transaction, s: &NewSlip, key: &[u8; 32]) -> Result<Saved, ApiError> {
    let seq = last_seq(tx, &s.kst_date)? + 1;
    if seq > SEQ_MAX {
        // '잠깐 뒤 다시'가 아니라 까닭을 알려요: 오늘은 다시 해도 안 돼요(전체 점검 AUTH-6). 503 `busy`면 화면이 '들어갔을
        // 수 있어요 · [다시 보내기]'로 읽어서, 받지 않았다고 분명한 409 `seq_used_up`으로 답해요(전체 점검 2차 MDOCSB-2).
        return Err(ApiError::of(Code::SeqUsedUp).msg(SEQ_USED_UP));
    }
    let no = format!("{}-{seq:04}", yymmdd(&s.kst_date));
    let rid = loop {
        let rid = ids::hex(&ids::random_bytes::<4>());
        let taken: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM slips WHERE rid = ?1)",
            [&rid],
            |r| r.get(0),
        )?;
        if !taken {
            break rid;
        }
    };
    let secret = lock::seal(key, &rid, &s.plain);
    tx.execute(
        "INSERT INTO slips(req, no, rid, kst_date, seq, created_at, updated_at, by_name, by_gen, by_role,
            device_id, seller, place_id, sk, car, typ, goods, serial, serial_later, usim_only, shown,
            secret, warn, dup_of, form, price, ledger_state)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
            ?19, ?20, ?21, ?22, ?23, ?24, ?25, 'wait')",
        params![
            s.req,
            no,
            rid,
            s.kst_date,
            seq,
            s.created_at,
            s.by_name,
            s.by_gen,
            s.by_role,
            s.device_id,
            s.seller,
            s.place_id,
            s.sk,
            s.car,
            s.typ,
            s.goods,
            s.serial,
            s.serial_later,
            s.usim_only,
            s.shown,
            secret,
            s.warn,
            s.dup_of,
            s.form,
            s.price,
        ],
    )?;
    Ok(Saved {
        slip_id: tx.last_insert_rowid(),
        no,
        rid,
    })
}

/// `YYYY-MM-DD` → `YYMMDD`.
fn yymmdd(kst_date: &str) -> String {
    kst_date.get(2..).unwrap_or_default().replace('-', "")
}

fn parse(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or(Value::Null)
}

/// 접수 보기(약속 1-2). `with_first`면 상세의 `first`(처음 입력 기록)도 더해요. 장부 상태 `stuck`은 볼 때 셈해요.
///
/// `key`가 있고 잠근 것(`secret`)이 열리면 손님 값을 가리지 않고 보여요(사장님 결정 2026-12-19, 2번):
/// `cust.name` · `cust.phone`, 그리고 `first`의 [`row::OPEN_FIELDS`] 칸. 열쇠가 없거나 못 열면 저장한
/// 가린 값(`shown`) 그대로예요.
pub fn view(
    c: &Connection,
    slip_id: i64,
    now: i64,
    with_first: bool,
    key: Option<&[u8; 32]>,
) -> rusqlite::Result<Value> {
    c.query_row(
        "SELECT s.no, s.created_at, p.name, s.seller, s.by_name, s.shown, s.goods, s.serial,
                s.serial_later, s.usim_only, s.ledger_state, s.ledger_row, s.ledger_at, s.ledger_missing,
                o.last_err, s.warn, s.dup_of, s.form IS NOT NULL, s.price, s.rid, s.secret
         FROM slips s LEFT JOIN places p ON p.place_id = s.place_id
              LEFT JOIN slip_out o ON o.slip_id = s.slip_id
         WHERE s.slip_id = ?1",
        [slip_id],
        |r| {
            let created_at: i64 = r.get(1)?;
            let shown = parse(&r.get::<_, String>(5)?);
            let ledger_state: String = r.get(10)?;
            let state = if ledger_state == "sent" {
                "sent"
            } else if now - created_at >= LEDGER_STUCK_MS {
                "stuck"
            } else {
                "wait"
            };
            let mut v = json!({
                "no": r.get::<_, String>(0)?,
                "at": created_at,
                "store": r.get::<_, Option<String>>(2)?,
                "seller": r.get::<_, String>(3)?,
                "by": r.get::<_, String>(4)?,
                "cust": shown.get("cust").cloned().unwrap_or(Value::Null),
                "goods": r.get::<_, String>(6)?,
                "serial": r.get::<_, String>(7)?,
                "serial_later": r.get::<_, bool>(8)?,
                "usim_only": r.get::<_, bool>(9)?,
                "ledger": {
                    "state": state,
                    "row": r.get::<_, Option<i64>>(11)?,
                    "at": r.get::<_, Option<i64>>(12)?,
                    "missing": parse(&r.get::<_, String>(13)?),
                    "err": r.get::<_, Option<String>>(14)?,
                },
                "warn": parse(&r.get::<_, String>(15)?),
                "dup_of": r.get::<_, Option<String>>(16)?,
                "form": r.get::<_, bool>(17)?,
                "price": r.get::<_, Option<String>>(18)?.map(|t| parse(&t)).unwrap_or(Value::Null),
            });
            if with_first {
                v["first"] = shown.get("first").cloned().unwrap_or_else(|| json!([]));
            }
            if let Some(key) = key {
                let rid: String = r.get(19)?;
                let secret: Vec<u8> = r.get(20)?;
                let plain = lock::open(key, &rid, &secret)
                    .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
                if let Some(plain) = plain {
                    unmask(&mut v, &plain);
                }
            }
            Ok(v)
        },
    )
}

/// 잠근 것(`plain`)으로 가린 값을 풀어요: `cust.name` · `cust.phone`(전화 모양으로), `first`의
/// [`row::OPEN_FIELDS`] 칸은 `plain.row`의 같은 이름 글로. 모양이 틀린 것은 건드리지 않아요.
fn unmask(v: &mut Value, plain: &Value) {
    let cust = &plain["cust"];
    if let (Some(name), Some(out)) = (cust["name"].as_str(), v["cust"].as_object_mut()) {
        out.insert("name".into(), json!(name.trim()));
    }
    if let (Some(phone), Some(out)) = (cust["phone"].as_str(), v["cust"].as_object_mut()) {
        let phone = phone_shape(phone).unwrap_or_else(|| phone.trim().to_string());
        out.insert("phone".into(), json!(phone));
    }
    let Some(first) = v.get_mut("first").and_then(Value::as_array_mut) else {
        return;
    };
    let row = plain["row"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    for pair in first.iter_mut() {
        let Some(name) = pair.get(0).and_then(Value::as_str) else {
            continue;
        };
        if !row::OPEN_FIELDS.contains(&name) {
            continue;
        }
        let text = row
            .iter()
            .find(|p| p.get(0).and_then(Value::as_str) == Some(name))
            .and_then(|p| p.get(1)?.as_str());
        if let (Some(text), Some(slot)) = (text, pair.get_mut(1)) {
            *slot = json!(text);
        }
    }
}

/// 판매자로 고를 수 있는 사람(약속 2-1): 명단 사본의 `staff` 가운데 겹친 이름·시험 사람이 아닌 것
/// `(이름, 소속 매장)`. 사본이 없으면 빈 목록이에요.
pub fn sellers(c: &Connection) -> rusqlite::Result<Vec<(String, Option<String>)>> {
    let text: Option<String> = c
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [ROSTER_KEY],
            |r| r.get(0),
        )
        .optional()?;
    let v = text.map(|t| parse(&t)).unwrap_or(Value::Null);
    let staff = v.get("staff").and_then(Value::as_array);
    Ok(staff
        .into_iter()
        .flatten()
        .filter(|s| s["dup"] != Value::Bool(true) && s["test"] != Value::Bool(true))
        .filter_map(|s| {
            let name = s["name"].as_str()?.to_string();
            let home = s["home_store"].as_str().map(str::to_string);
            Some((name, home))
        })
        .collect())
}

/// 쓰는 위치의 이름(`active = 1`, `deleted = 0`).
pub fn active_place(c: &Connection, place_id: i64) -> rusqlite::Result<Option<String>> {
    c.query_row(
        "SELECT name FROM places WHERE place_id = ?1 AND active = 1 AND deleted = 0",
        [place_id],
        |r| r.get(0),
    )
    .optional()
}

/// 쓰는 위치 목록 `[{place_id, name}]`(차례: `sort`, 이름).
pub fn active_places(c: &Connection) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = c.prepare(
        "SELECT place_id, name FROM places WHERE active = 1 AND deleted = 0 ORDER BY sort, name",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(json!({"place_id": r.get::<_, i64>(0)?, "name": r.get::<_, String>(1)?}))
    })?;
    rows.collect()
}
