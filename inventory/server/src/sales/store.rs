//! 판매 저장: 받기 기록 · 달라진 것 · 관리 값 · 주소 · 그림 등록 · 색상 · 단말 번호 표와 자료 묶음 파일
//! (계획 3B '정한 것'). DB 함수는 모두 동기이고 `&Connection`/`&Transaction`을 받아요.

use super::admin_vals;
use super::ADMIN_KEYS;
use crate::error::{ApiError, Code};
use crate::limits::SALES_SNAP_MAX;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

/// 받기 기록 문제 글은 20줄까지(약속 1-6).
const PROBLEMS_MAX: usize = 20;
/// 서버가 다시 켜졌을 때 남은 `running`의 문제 글(약속 1-6).
pub const RESTARTED: &str = "서버가 다시 켜져서 멈췄어요";

/// 새 번호 = `max(앞 최대 + 1, 지금 분)`(약속 0-1). 다른 PC로 되살려 DB가 앞으로 돌아가도,
/// 몇 분 지나면 새 번호가 화면이 가진 옛 번호보다 커요.
pub fn next_id(prev_max: i64, now_ms: i64) -> i64 {
    (prev_max + 1).max(now_ms.div_euclid(60_000))
}

// ---------- 제로노트 주소 ----------

pub fn source_get(c: &Connection) -> rusqlite::Result<String> {
    c.query_row("SELECT base FROM sales_source WHERE id = 1", [], |r| {
        r.get(0)
    })
    .optional()
    .map(Option::unwrap_or_default)
}

/// 주소를 바꿔요. 같으면 아무것도 쓰지 않고 거짓.
pub fn source_put(tx: &Transaction, base: &str, now: i64) -> rusqlite::Result<bool> {
    if source_get(tx)? == base {
        return Ok(false);
    }
    tx.execute(
        "INSERT INTO sales_source(id, base, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET base = excluded.base, updated_at = excluded.updated_at",
        params![base, now],
    )?;
    Ok(true)
}

// ---------- 관리 값 ----------

/// 키가 없거나 값을 읽지 못하면 주는 빈 값(약속 1-2).
fn admin_empty(key: &str) -> Value {
    match key {
        "set" | "note" | "hide" | "insfix" | "cardx" => json!({}),
        _ => json!([]),
    }
}

/// 관리 값 판(`MAX(rev)`)과 아홉 키의 값.
pub fn admin_all(c: &Connection) -> rusqlite::Result<(i64, Map<String, Value>)> {
    let mut st = c.prepare("SELECT key, value, rev FROM sales_admin WHERE deleted = 0")?;
    let mut rev = 0;
    let mut got = Map::new();
    let rows = st.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })?;
    for row in rows {
        let (k, text, r) = row?;
        rev = rev.max(r);
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            got.insert(k, v);
        }
    }
    let mut out = Map::new();
    for k in ADMIN_KEYS {
        let v = match got.remove(k) {
            Some(v) if !v.is_null() => v,
            _ => admin_empty(k),
        };
        out.insert(k.to_string(), v);
    }
    Ok((rev, out))
}

/// 관리 값 한 키를 통째로 바꿔요. 같은 JSON 글이면 `None`, 바뀌면 새 `rev`(약속 0-1·0-4).
/// 모르는 키는 404 `not_found`, 모양이 틀리면 400 `bad_admin_value`(`field` = 키).
pub fn admin_put(
    tx: &Transaction,
    key: &str,
    value: &Value,
    now: i64,
) -> Result<Option<i64>, ApiError> {
    if !ADMIN_KEYS.contains(&key) {
        return Err(ApiError::of(Code::NotFound));
    }
    admin_vals::check(key, value).map_err(|why| {
        ApiError::of(Code::BadAdminValue)
            .field(key)
            .msg(format!("관리 값 모양이 맞지 않아요: {why}"))
    })?;
    let text = serde_json::to_string(value).map_err(|_| ApiError::of(Code::BadAdminValue))?;
    let old: Option<String> = tx
        .query_row("SELECT value FROM sales_admin WHERE key = ?1", [key], |r| {
            r.get(0)
        })
        .optional()?;
    if old.as_deref() == Some(text.as_str()) {
        return Ok(None);
    }
    let max: i64 = tx.query_row("SELECT COALESCE(MAX(rev), 0) FROM sales_admin", [], |r| {
        r.get(0)
    })?;
    let rev = next_id(max, now);
    tx.execute(
        "INSERT INTO sales_admin(key, value, rev, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, rev = excluded.rev,
           updated_at = excluded.updated_at",
        params![key, text, rev, now],
    )?;
    Ok(Some(rev))
}

// ---------- 받기 기록 ----------

/// 받기 한 번의 끝(약속 1-6).
pub struct RunEnd {
    /// `ok` · `partial` · `failed`.
    pub result: &'static str,
    pub calls: i64,
    pub failed_calls: i64,
    /// 사람이 읽는 글. 20줄까지만 저장해요.
    pub problems: Vec<String>,
    /// 달라진 것(약속 1-7) 줄.
    pub changes: Vec<Value>,
    /// 비교한 앞 판.
    pub against: Option<i64>,
    pub ended_at: i64,
}

/// 받기를 시작해 `running` 줄을 넣고 번호를 줘요. `by`가 `auto`면 자동 받기(이름 칸 비움).
pub fn run_start(tx: &Transaction, by: &str, why: &str, now: i64) -> rusqlite::Result<i64> {
    let max: i64 = tx.query_row("SELECT COALESCE(MAX(run), 0) FROM sales_runs", [], |r| {
        r.get(0)
    })?;
    let run = next_id(max, now);
    let by_name = (by != "auto").then_some(by);
    tx.execute(
        "INSERT INTO sales_runs(run, by_name, started_at, result, why) VALUES (?1, ?2, ?3, 'running', ?4)",
        params![run, by_name, now, why],
    )?;
    Ok(run)
}

/// 받기를 끝내요. 달라진 것 줄은 `sales_changes`에 `seq` 0부터 넣어요.
pub fn run_finish(tx: &Transaction, run: i64, end: &RunEnd) -> rusqlite::Result<()> {
    let problems: Vec<&String> = end.problems.iter().take(PROBLEMS_MAX).collect();
    tx.execute(
        "UPDATE sales_runs SET ended_at = ?2, result = ?3, calls = ?4, failed_calls = ?5,
           problems = ?6, changes = ?7, against = ?8 WHERE run = ?1",
        params![
            run,
            end.ended_at,
            end.result,
            end.calls,
            end.failed_calls,
            json!(problems).to_string(),
            end.changes.len() as i64,
            end.against
        ],
    )?;
    let mut ins = tx.prepare(
        "INSERT INTO sales_changes(run, seq, car, what, name, text) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    for (seq, ch) in end.changes.iter().enumerate() {
        ins.execute(params![
            run,
            seq as i64,
            s(ch, "car"),
            s(ch, "what"),
            s(ch, "name"),
            s(ch, "text")
        ])?;
    }
    Ok(())
}

const RUN_COLS: &str =
    "run, by_name, started_at, ended_at, result, calls, failed_calls, problems, changes";

/// 받기 기록 한 줄 → 약속 1-6 모양.
fn run_row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let run: i64 = r.get(0)?;
    let by: Option<String> = r.get(1)?;
    let result: String = r.get(4)?;
    let problems: String = r.get(7)?;
    let id = matches!(result.as_str(), "ok" | "partial").then_some(run);
    Ok(json!({
        "run": run,
        "by": by.unwrap_or_else(|| "auto".to_string()),
        "started_at": r.get::<_, i64>(2)?,
        "ended_at": r.get::<_, Option<i64>>(3)?,
        "result": result,
        "id": id,
        "calls": r.get::<_, i64>(5)?,
        "failed_calls": r.get::<_, i64>(6)?,
        "problems": serde_json::from_str::<Value>(&problems).unwrap_or_else(|_| json!([])),
        "changes": r.get::<_, i64>(8)?,
    }))
}

/// 최근 받기 `n`개(새것부터).
pub fn runs_recent(c: &Connection, n: usize) -> rusqlite::Result<Vec<Value>> {
    let mut st = c.prepare(&format!(
        "SELECT {RUN_COLS} FROM sales_runs ORDER BY run DESC LIMIT ?1"
    ))?;
    let rows = st.query_map([n as i64], run_row)?;
    rows.collect()
}

pub fn run_get(c: &Connection, run: i64) -> rusqlite::Result<Option<Value>> {
    c.query_row(
        &format!("SELECT {RUN_COLS} FROM sales_runs WHERE run = ?1"),
        [run],
        run_row,
    )
    .optional()
}

/// 그 받기의 달라진 것(약속 1-7), `seq` 차례.
pub fn changes_of(c: &Connection, run: i64) -> rusqlite::Result<Vec<Value>> {
    let mut st =
        c.prepare("SELECT car, what, name, text FROM sales_changes WHERE run = ?1 ORDER BY seq")?;
    let rows = st.query_map([run], |r| {
        Ok(json!({
            "car": r.get::<_, String>(0)?,
            "what": r.get::<_, String>(1)?,
            "name": r.get::<_, String>(2)?,
            "text": r.get::<_, String>(3)?,
        }))
    })?;
    rows.collect()
}

/// 마지막 성공(`ok`·`partial`) 받기 = 지금 자료 판 `id`.
pub fn latest_ok(c: &Connection) -> rusqlite::Result<Option<i64>> {
    c.query_row(
        "SELECT MAX(run) FROM sales_runs WHERE result IN ('ok','partial')",
        [],
        |r| r.get(0),
    )
}

/// 서버가 켜질 때: 남은 `running`을 `failed`로(문제 글 `RESTARTED`, `restarted` = 1).
pub fn running_to_failed(tx: &Transaction, now: i64) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE sales_runs SET result = 'failed', ended_at = ?1, problems = ?2, restarted = 1
         WHERE result = 'running'",
        params![now, json!([RESTARTED]).to_string()],
    )
}

/// 받을 때인지 볼 사실(약속 0-3): 그날(KST) 자동 받기를 시작했나(서버가 꺼져 멈춘 것은 빼요),
/// 마지막 '파일 없음' 받기를 시작한 시각.
pub fn due_facts(c: &Connection, today_kst: &str) -> rusqlite::Result<(bool, Option<i64>)> {
    let mut st = c.prepare(
        "SELECT started_at FROM sales_runs WHERE why = 'daily' AND restarted = 0
         ORDER BY run DESC LIMIT 20",
    )?;
    let starts = st.query_map([], |r| r.get::<_, i64>(0))?;
    let mut daily = false;
    for s in starts {
        if crate::clock::kst_date(s?) == today_kst {
            daily = true;
            break;
        }
    }
    let missing: Option<i64> = c.query_row(
        "SELECT MAX(started_at) FROM sales_runs WHERE why = 'missing'",
        [],
        |r| r.get(0),
    )?;
    Ok((daily, missing))
}

// ---------- 그림 등록 ----------

/// 제로노트 답에서 나온 그림 주소를 번호(SHA-256)로 등록해요. 이미 있으면 그대로(처음 받기 번호).
pub fn img_register(tx: &Transaction, url: &str, run: i64) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT OR IGNORE INTO sales_images(img, url, first_run) VALUES (?1, ?2, ?3)",
        params![super::web::img_id(url), url, run],
    )?;
    Ok(())
}

pub fn img_url_of(c: &Connection, img: &str) -> rusqlite::Result<Option<String>> {
    c.query_row("SELECT url FROM sales_images WHERE img = ?1", [img], |r| {
        r.get(0)
    })
    .optional()
}

// ---------- 색상 · 단말 번호 ----------

/// 색상을 받은 단말 코드.
pub fn devinfo_codes(c: &Connection) -> rusqlite::Result<HashSet<String>> {
    let mut st = c.prepare("SELECT code FROM sales_devinfo")?;
    let rows = st.query_map([], |r| r.get::<_, String>(0))?;
    rows.collect()
}

pub fn devinfo_put(tx: &Transaction, code: &str, colors: &Value, now: i64) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO sales_devinfo(code, colors, fetched_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(code) DO UPDATE SET colors = excluded.colors, fetched_at = excluded.fetched_at",
        params![code, colors.to_string(), now],
    )?;
    Ok(())
}

/// 그 코드들의 색상(받은 것만): `{ 코드: [[색 이름, 그림 번호 또는 null]] }`.
pub fn devinfo_for(c: &Connection, codes: &[String]) -> rusqlite::Result<Map<String, Value>> {
    let mut st = c.prepare("SELECT colors FROM sales_devinfo WHERE code = ?1")?;
    let mut out = Map::new();
    for code in codes {
        let text: Option<String> = st.query_row([code], |r| r.get(0)).optional()?;
        if let Some(v) = text.and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            out.insert(code.clone(), v);
        }
    }
    Ok(out)
}

pub fn devidx_put(tx: &Transaction, car: &str, code: &str, idx: &str) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO sales_devidx(car, code, device_idx) VALUES (?1, ?2, ?3)
         ON CONFLICT(car, code) DO UPDATE SET device_idx = excluded.device_idx",
        params![car, code, idx],
    )?;
    Ok(())
}

pub fn devidx_get(c: &Connection, car: &str, code: &str) -> rusqlite::Result<Option<String>> {
    c.query_row(
        "SELECT device_idx FROM sales_devidx WHERE car = ?1 AND code = ?2",
        [car, code],
        |r| r.get(0),
    )
    .optional()
}

// ---------- 자료 묶음 파일 ----------

/// `<data>/sales/snap/<id>.json.gz`.
pub fn snap_path(data_dir: &Path, id: i64) -> PathBuf {
    data_dir
        .join("sales")
        .join("snap")
        .join(format!("{id}.json.gz"))
}

/// 자료 묶음을 파일로 써요: JSON(6MB 넘으면 `InvalidData`) → gzip → 임시 파일 → 이름 바꾸기.
pub fn snap_write(data_dir: &Path, id: i64, snap: &Value) -> io::Result<()> {
    let text =
        serde_json::to_vec(snap).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    if text.len() > SALES_SNAP_MAX {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "snap_too_big"));
    }
    let path = snap_path(data_dir, id);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut enc = GzEncoder::new(Vec::new(), Compression::default());
    enc.write_all(&text)?;
    let gz = enc.finish()?;
    let tmp = path.with_extension("gz.tmp");
    let written = std::fs::File::create(&tmp).and_then(|mut f| {
        f.write_all(&gz)?;
        f.sync_all()
    });
    if let Err(e) = written.and_then(|()| std::fs::rename(&tmp, &path)) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

/// 자료 묶음 파일을 읽어요(없으면 `NotFound`).
pub fn snap_read(data_dir: &Path, id: i64) -> io::Result<Value> {
    let f = std::fs::File::open(snap_path(data_dir, id))?;
    let mut text = Vec::new();
    GzDecoder::new(f)
        .take(SALES_SNAP_MAX as u64 + 1)
        .read_to_end(&mut text)?;
    if text.len() > SALES_SNAP_MAX {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "snap_too_big"));
    }
    serde_json::from_slice(&text).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}
