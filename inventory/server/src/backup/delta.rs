//! 10분 바뀐 줄 백업(설계 11-4, 약속 4-7): 판 번호의 마지막 성공한 전체 뒤에 바뀐 줄을 모두 모아 `delta-<epoch>-A`·
//! `-B`에 번갈아 올려요(쓰다 끊겨도 다른 자리가 온전해요). 바쁜 때도 보내요. 되살릴 때는 전체에 `apply`로 더해요.
//!
//! 묶음 = gzip한 JSON `{"v":1,"from_chg","chg_max","tables":[{"name","columns","rows"}]}`. 표는 `schema::tracked()` 차례 +
//! `events` 맨 뒤, 칸은 `PRAGMA table_info` 차례, 줄은 `chg` 차례예요. BLOB 칸(판매 ② `slips.secret`)은
//! `{"b64": "<base64>"}`로 담아요.

use super::full::{created_at, local_dir};
use super::{
    gzip, last_run, ledger_finish, ledger_start, make_manifest, upload, write_local, BackupErr,
    Manifest, Run,
};
use crate::db::schema;
use crate::ops::{self, DELTA_EVERY_MS};
use crate::St;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rusqlite::types::{Type, Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection, TransactionBehavior};
use serde_json::{json, Value};
use std::fs;
use std::io;

/// 묶음의 판.
const DELTA_V: i64 = 1;
/// 기록 표(맨 뒤, 겹치면 그대로 둬요).
const EVENTS: &str = "events";
/// BLOB 칸을 담는 JSON 열쇠.
const BLOB_KEY: &str = "b64";

/// 묶음에 드는 표들의 차례.
fn tables() -> impl Iterator<Item = &'static str> {
    schema::tracked().chain([EVENTS])
}

/// 표의 칸 (이름, 기본 키 차례 `pk`) — `PRAGMA table_info` 차례.
fn table_info(conn: &Connection, table: &str) -> rusqlite::Result<Vec<(String, i64)>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info(\"{table}\")"))?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(1)?, r.get::<_, i64>(5)?)))?;
    rows.collect()
}

/// SQLite 값 → JSON(정수·실수·글·NULL 그대로, BLOB은 `{"b64": …}`).
fn cell(v: ValueRef<'_>, at: usize, name: &str) -> rusqlite::Result<Value> {
    match v {
        ValueRef::Null => Ok(Value::Null),
        ValueRef::Integer(i) => Ok(Value::from(i)),
        ValueRef::Real(f) => Ok(Value::from(f)),
        ValueRef::Text(t) => std::str::from_utf8(t)
            .map(Value::from)
            .map_err(|_| rusqlite::Error::InvalidColumnType(at, name.to_string(), Type::Text)),
        ValueRef::Blob(b) => Ok(json!({ BLOB_KEY: BASE64.encode(b) })),
    }
}

/// `chg`가 `after_chg`보다 큰 줄을 한 읽기 트랜잭션 안에서 모아요 → (묶음, 같은 트랜잭션의 `meta.chg`).
pub fn collect(conn: &Connection, after_chg: i64) -> rusqlite::Result<(Value, i64)> {
    let tx = conn.unchecked_transaction()?;
    let chg_max: i64 = tx.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))?;
    let mut out = Vec::new();
    for table in tables() {
        let columns: Vec<String> = table_info(&tx, table)?
            .into_iter()
            .map(|(c, _)| c)
            .collect();
        let mut stmt = tx.prepare(&format!(
            "SELECT * FROM \"{table}\" WHERE chg > ?1 ORDER BY chg"
        ))?;
        let n = columns.len();
        let rows = stmt.query_map([after_chg], |r| {
            (0..n)
                .map(|i| cell(r.get_ref(i)?, i, &columns[i]))
                .collect::<rusqlite::Result<Vec<Value>>>()
                .map(Value::Array)
        })?;
        let rows = rows.collect::<rusqlite::Result<Vec<Value>>>()?;
        out.push(json!({"name": table, "columns": columns, "rows": rows}));
    }
    drop(tx);
    Ok((
        json!({"v": DELTA_V, "from_chg": after_chg, "chg_max": chg_max, "tables": out}),
        chg_max,
    ))
}

/// 더할 표 하나: 이름, 칸, 기본 키 칸, 줄(칸마다 SQLite 값).
struct TablePlan {
    name: String,
    columns: Vec<String>,
    pk: Vec<String>,
    rows: Vec<Vec<SqlValue>>,
}

/// 묶음의 모양을 봐요(`v` 1, 아는 표·칸, 기본 키 칸이 다 있음, 줄 길이, 값 종류). 틀리면 `Bad("delta_shape")`.
fn shape(conn: &Connection, delta: &Value) -> Result<Vec<TablePlan>, BackupErr> {
    let bad = || BackupErr::Bad("delta_shape");
    if delta.get("v").and_then(Value::as_i64) != Some(DELTA_V) {
        return Err(bad());
    }
    let list = delta
        .get("tables")
        .and_then(Value::as_array)
        .ok_or_else(bad)?;
    let mut plans = Vec::with_capacity(list.len());
    for t in list {
        let name = t.get("name").and_then(Value::as_str).ok_or_else(bad)?;
        if !tables().any(|known| known == name) {
            return Err(bad());
        }
        let info = table_info(conn, name)?;
        let columns: Vec<String> = t
            .get("columns")
            .and_then(Value::as_array)
            .ok_or_else(bad)?
            .iter()
            .map(|c| c.as_str().map(str::to_string))
            .collect::<Option<_>>()
            .ok_or_else(bad)?;
        let known = |c: &String| info.iter().any(|(k, _)| k == c);
        let unique = columns
            .iter()
            .enumerate()
            .all(|(i, c)| !columns[..i].contains(c));
        if columns.is_empty() || !columns.iter().all(known) || !unique {
            return Err(bad());
        }
        let mut pk: Vec<(i64, String)> = info
            .iter()
            .filter(|(_, p)| *p > 0)
            .map(|(c, p)| (*p, c.clone()))
            .collect();
        pk.sort();
        let pk: Vec<String> = pk.into_iter().map(|(_, c)| c).collect();
        if pk.is_empty() || !pk.iter().all(|c| columns.contains(c)) {
            return Err(bad());
        }
        let rows = t
            .get("rows")
            .and_then(Value::as_array)
            .ok_or_else(bad)?
            .iter()
            .map(|row| {
                let cells = row.as_array().filter(|r| r.len() == columns.len())?;
                cells.iter().map(sql_value).collect::<Option<Vec<_>>>()
            })
            .collect::<Option<Vec<_>>>()
            .ok_or_else(bad)?;
        plans.push(TablePlan {
            name: name.to_string(),
            columns,
            pk,
            rows,
        });
    }
    Ok(plans)
}

/// JSON 값 → SQLite 값. 정수·실수·글·NULL과 `{"b64": …}`(BLOB, 다른 열쇠 없음)만 받아요.
fn sql_value(v: &Value) -> Option<SqlValue> {
    match v {
        Value::Null => Some(SqlValue::Null),
        Value::String(s) => Some(SqlValue::Text(s.clone())),
        Value::Number(n) => match n.as_i64() {
            Some(i) => Some(SqlValue::Integer(i)),
            None => n.as_f64().map(SqlValue::Real),
        },
        Value::Object(m) if m.len() == 1 => {
            let b64 = m.get(BLOB_KEY)?.as_str()?;
            BASE64.decode(b64).ok().map(SqlValue::Blob)
        }
        _ => None,
    }
}

/// 묶음을 한 트랜잭션으로 더해요 → 바뀐 줄 수: ① 고유 색인(`CREATE UNIQUE INDEX …`)을 적어 두고 지워요(번호를
/// 서로 바꾼 줄이 더하는 동안 잠깐 겹쳐요) ② 표 차례로 `INSERT … ON CONFLICT (기본 키) DO UPDATE SET <나머지 칸>`
/// (`chg`도 그대로라 `*_chg_keep_*` 트리거가 `meta.chg`를 올려요), `events`는 `DO NOTHING`. 이미 똑같은 줄은 그대로
/// 둬요: 바탕보다 새 전체에 더하면(점검 OPSSAFE-1) 그 전체에 이미 든 줄이 또 오는데, 같은 `chg`로 고치면 '바뀐
/// 줄' 트리거가 새 번호를 찍어요 ③ 색인을 다시 만들어요(겹치면 `Bad("delta_conflict")`) ④ `PRAGMA
/// integrity_check`. 실패하면 모두 되돌려요.
pub fn apply(conn: &mut Connection, delta: &Value) -> Result<usize, BackupErr> {
    let plans = shape(conn, delta)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // 부모 줄이 같은 묶음의 뒤에 와도 되게, 외래 키는 커밋할 때 봐요.
    tx.pragma_update(None, "defer_foreign_keys", "ON")?;
    let uniques: Vec<(String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .filter(|(_, sql)| sql.starts_with("CREATE UNIQUE INDEX"))
            .collect()
    };
    for (name, _) in &uniques {
        tx.execute_batch(&format!("DROP INDEX \"{name}\""))?;
    }
    let mut changed = 0;
    for plan in &plans {
        let quoted = |c: &String| format!("\"{c}\"");
        let cols: Vec<String> = plan.columns.iter().map(quoted).collect();
        let marks: Vec<String> = (1..=cols.len()).map(|i| format!("?{i}")).collect();
        let keys: Vec<String> = plan.pk.iter().map(quoted).collect();
        let rest: Vec<&String> = plan
            .columns
            .iter()
            .filter(|c| !plan.pk.contains(c))
            .collect();
        let each = |f: &dyn Fn(&String) -> String| -> String {
            rest.iter().map(|c| f(c)).collect::<Vec<_>>().join(", ")
        };
        let action = if plan.name == EVENTS || rest.is_empty() {
            "DO NOTHING".to_string()
        } else {
            format!(
                "DO UPDATE SET {} WHERE ({}) IS NOT ({})",
                each(&|c| format!("\"{c}\" = excluded.\"{c}\"")),
                each(&|c| format!("\"{}\".\"{c}\"", plan.name)),
                each(&|c| format!("excluded.\"{c}\"")),
            )
        };
        let sql = format!(
            "INSERT INTO \"{}\" ({}) VALUES ({}) ON CONFLICT ({}) {action}",
            plan.name,
            cols.join(", "),
            marks.join(", "),
            keys.join(", ")
        );
        let mut stmt = tx.prepare(&sql)?;
        for row in &plan.rows {
            changed += stmt.execute(params_from_iter(row.iter()))?;
        }
    }
    for (_, sql) in &uniques {
        tx.execute_batch(sql)
            .map_err(|_| BackupErr::Bad("delta_conflict"))?;
    }
    let check: String = tx.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if check != "ok" {
        return Err(BackupErr::Bad("integrity"));
    }
    tx.commit().map_err(|_| BackupErr::Bad("delta_conflict"))?;
    Ok(changed)
}

/// 바뀐 줄 백업 하나의 계획: 기대는 전체와 쓸 자리.
#[derive(Clone, Debug)]
pub struct DeltaPlan {
    pub base: Run,
    pub slot: char,
}

/// 지금 바뀐 줄을 올릴 때인지: 설치 끝 · '재고 서버 아님' 아님 · 그 판 번호의 마지막 성공한 전체(`base`)가 있음 ·
/// 마지막 delta 시도가 10분 안이 아님(앞날로 적힌 것은 쉬지 않아요, 점검 LONGRUN-4) · `meta.chg`가 `max(base.chg_max, 그 base의 마지막 성공한 delta의 chg_max)`보다 큼.
/// 자리는 그 판 번호의 마지막 성공한 delta가 `A`면 `B`, 아니면 `A`예요.
pub fn delta_due(st: &St, now_ms: i64) -> Option<DeltaPlan> {
    if ops::setup_done_at(&st.cfg).is_none() || st.mode.not_active() {
        return None;
    }
    let epoch = st.settings.epoch();
    let (base, last, last_ok, chg) = st
        .db
        .read_sync(move |c| {
            let chg: i64 = c.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))?;
            Ok((
                last_run(c, "full", &epoch, true)?,
                last_run(c, "delta", &epoch, false)?,
                last_run(c, "delta", &epoch, true)?,
                chg,
            ))
        })
        .ok()?;
    let base = base?;
    if last.is_some_and(|r| (0..DELTA_EVERY_MS).contains(&(now_ms - r.started_at))) {
        return None;
    }
    let done = last_ok
        .as_ref()
        .filter(|d| d.base_backup_id == base.backup_id)
        .and_then(|d| d.chg_max);
    let covered = base.chg_max.unwrap_or(0).max(done.unwrap_or(0));
    if chg <= covered {
        return None;
    }
    let slot = match last_ok.and_then(|d| d.slot).as_deref() {
        Some("A") => 'B',
        _ => 'A',
    };
    Some(DeltaPlan { base, slot })
}

/// 바뀐 줄 백업 하나: 장부(`delta`, 자리) → `collect(base.chg_max)` → gzip → 목록 파일 → PC 안 사본(덮어씀) →
/// 입구에 올리기 → 장부. 실패하면 오류 표에 `backup_delta`를 남겨요.
pub async fn run_delta(st: &St, plan: DeltaPlan) -> Result<Manifest, BackupErr> {
    let started = st.clock.now_ms();
    let epoch = plan.base.epoch.clone();
    let id = super::delta_id(&epoch, plan.slot);
    let run_id = {
        let (id, slot) = (id.clone(), plan.slot);
        st.db
            .write(move |tx| Ok(ledger_start(tx, "delta", &id, &epoch, Some(slot), started)?))
            .await?
    };
    let result = delta_body(st, &plan, &id).await;
    let now = st.clock.now_ms();
    let code = result.as_ref().err().map(BackupErr::code);
    let done = result.as_ref().ok().cloned();
    let finished = st
        .db
        .write(move |tx| {
            let outcome = match (&done, &code) {
                (Some(m), _) => Ok(m),
                (None, code) => Err(code.as_deref().unwrap_or("internal")),
            };
            Ok(ledger_finish(tx, run_id, outcome, now)?)
        })
        .await;
    st.log.line(
        "backup",
        &[
            ("kind", "delta".to_string()),
            ("id", id),
            (
                "result",
                result
                    .as_ref()
                    .err()
                    .map_or("ok".to_string(), BackupErr::code),
            ),
        ],
    );
    if result.is_err() {
        st.core.note_error("backup_delta", now);
    }
    let m = result?;
    finished?;
    Ok(m)
}

/// 입구의 목록은 두 자리 가운데 `created_at`이 큰 것만 보여 줘요. 그래서 새것의 `created_at`은 늘 다른 자리에 올린 것보다
/// 크게 적어요(PC 안 사본의 목록 파일을 봐요): 시계가 앞섰던 날의 것이 앞날로 남아 있으면 시계를 맞춘 뒤의 새것이 목록에
/// 안 나왔어요(검토 SRVCORE-2). 진짜 때가 그 앞날을 지나면 다시 그때 그대로예요.
async fn delta_body(st: &St, plan: &DeltaPlan, id: &str) -> Result<Manifest, BackupErr> {
    let after = plan.base.chg_max.unwrap_or(0);
    let (bundle, chg_max) =
        st.db
            .read(move |c| Ok(collect(c, after)))
            .await?
            .map_err(|e| match e {
                rusqlite::Error::InvalidColumnType(_, _, Type::Blob) => BackupErr::Bad("blob"),
                _ => BackupErr::Bad("db"),
            })?;
    let other = if plan.slot == 'A' { 'B' } else { 'A' };
    let other = local_dir(st, &super::delta_id(&plan.base.epoch, other));
    let (gz, prev) = tokio::task::spawn_blocking(move || {
        (gzip(bundle.to_string().as_bytes()), created_at(&other))
    })
    .await
    .map_err(|_| BackupErr::Bad("internal"))?;
    let base_id = plan.base.backup_id.as_deref();
    let mut m = make_manifest(st, "delta", id, Some(chg_max), base_id, &gz);
    if let Some(prev) = prev {
        m.created_at = m.created_at.max(prev.saturating_add(1));
    }
    let dir = local_dir(st, id);
    let (local, gz) = {
        let m = m.clone();
        tokio::task::spawn_blocking(move || {
            // 같은 자리의 옛 사본(조각 수가 다를 수 있어요)을 지우고 새로 써요.
            let cleared = match fs::remove_dir_all(&dir) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            };
            (cleared.and_then(|()| write_local(&dir, &m, &gz)), gz)
        })
        .await
        .map_err(|_| BackupErr::Bad("internal"))?
    };
    local?;
    upload(st, &m, &gz).await?;
    Ok(m)
}
