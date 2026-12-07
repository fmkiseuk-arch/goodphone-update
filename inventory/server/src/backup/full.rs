//! 매일 전체 백업(설계 11-4): DB 사본(`VACUUM INTO`)과 확인 → gzip → PC 안 사본 → 입구에 올리기. 때는 한국
//! 03:00부터 그날 그 판 번호의 성공한 전체가 없을 때(판 번호의 첫 전체는 바로), 실패하면 30분 뒤, 바쁜 때는 건너뛰어요.

use super::{
    gzip, kst_day8, last_run, ledger_finish, ledger_start, make_manifest, upload, write_local,
    BackupErr, Manifest,
};
use crate::clock;
use crate::ops::{self, FULL_FROM_KST_MIN, LOCAL_KEEP_DAYS, RETRY_MS};
use crate::St;
use rusqlite::Connection;
use serde_json::Value;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

const DAY_MS: i64 = 86_400_000;

/// DB 사본을 `dest`에 만들고(`VACUUM INTO`) 새 연결로 `PRAGMA integrity_check`가 `"ok"`인지 봐요 → 사본의
/// `meta.chg`. 확인이 안 되면 `Bad("integrity")`예요.
pub fn snapshot(st: &St, dest: &Path) -> Result<i64, BackupErr> {
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir)?;
    }
    remove_db_files(dest);
    let target = dest.to_str().ok_or(BackupErr::Bad("path"))?.to_string();
    st.db
        .read_sync(move |c| {
            c.execute("VACUUM INTO ?1", [target])?;
            Ok(())
        })
        .map_err(|_| BackupErr::Bad("vacuum"))?;
    let conn = Connection::open(dest)?;
    let check: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|_| BackupErr::Bad("integrity"))?;
    if check != "ok" {
        return Err(BackupErr::Bad("integrity"));
    }
    let chg: i64 = conn
        .query_row("SELECT chg FROM meta", [], |r| r.get(0))
        .map_err(|_| BackupErr::Bad("integrity"))?;
    Ok(chg)
}

/// SQLite 파일과 그 곁 파일(`-wal`·`-shm`·`-journal`)을 지워요(없으면 그만).
fn remove_db_files(path: &Path) {
    let _ = fs::remove_file(path);
    for side in ["-wal", "-shm", "-journal"] {
        let mut name = path.as_os_str().to_os_string();
        name.push(side);
        let _ = fs::remove_file(PathBuf::from(name));
    }
}

/// 지금 전체를 할 때인지: 설치 끝 · '재고 서버 아님' 아님 · 바쁜 때 아님 · 그 판 번호의 마지막 시도(성공 여부
/// 상관없이)가 30분보다 전 · 그리고 (그 판 번호에 성공한 전체가 없음, 또는 한국 03:00 뒤이고 오늘(한국) 시작한
/// 성공한 전체가 없음).
pub fn full_due(st: &St, now_ms: i64) -> bool {
    if ops::setup_done_at(&st.cfg).is_none() || st.mode.not_active() || ops::busy(now_ms) {
        return false;
    }
    let epoch = st.settings.epoch();
    let runs = st.db.read_sync(move |c| {
        Ok((
            last_run(c, "full", &epoch, false)?,
            last_run(c, "full", &epoch, true)?,
        ))
    });
    let Ok((last, last_ok)) = runs else {
        return false;
    };
    if last.is_some_and(|r| now_ms - r.started_at < RETRY_MS) {
        return false;
    }
    match last_ok {
        None => true,
        Some(ok) => {
            ops::kst_minute(now_ms) >= FULL_FROM_KST_MIN
                && clock::kst_date(ok.started_at) != clock::kst_date(now_ms)
        }
    }
}

/// 전체 하나: 장부 시작 → 사본 → gzip → PC 안 사본(`<D>/backup/local/<id>/`) → 입구에 올리기 → 장부 끝. 실패하면
/// 오류 표에 `backup_full`을 남겨요. 때는 보지 않아요(`full_due`가 봐요).
pub async fn run_full(st: &St) -> Result<Manifest, BackupErr> {
    let started = st.clock.now_ms();
    let epoch = st.settings.epoch();
    let id = super::full_id(started, &epoch);
    let run_id = {
        let (id, epoch) = (id.clone(), epoch.clone());
        st.db
            .write(move |tx| Ok(ledger_start(tx, "full", &id, &epoch, None, started)?))
            .await?
    };
    let result = full_body(st, &id).await;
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
            ("kind", "full".to_string()),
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
        st.core.note_error("backup_full", now);
    }
    let m = result?;
    finished?;
    Ok(m)
}

async fn full_body(st: &St, id: &str) -> Result<Manifest, BackupErr> {
    let work = st.cfg.work_dir().join(format!("{id}.sqlite"));
    let copy = Arc::clone(st);
    let made = tokio::task::spawn_blocking(move || {
        let made = snapshot(&copy, &work).and_then(|chg| Ok((chg, gzip(&fs::read(&work)?))));
        remove_db_files(&work);
        made
    })
    .await
    .map_err(|_| BackupErr::Bad("internal"))?;
    let (chg, gz) = made?;
    let m = make_manifest(st, "full", id, Some(chg), None, &gz);
    let dir = local_dir(st, id);
    let (local, gz) = {
        let m = m.clone();
        tokio::task::spawn_blocking(move || (write_local(&dir, &m, &gz), gz))
            .await
            .map_err(|_| BackupErr::Bad("internal"))?
    };
    local?;
    upload(st, &m, &gz).await?;
    Ok(m)
}

/// `<D>/backup/local/<backup_id>`.
pub(crate) fn local_dir(st: &St, backup_id: &str) -> PathBuf {
    st.cfg.backup_dir().join("local").join(backup_id)
}

/// PC 안 사본 정리: `db-`·`photos-` 폴더는 이름의 한국 날짜가 오늘 − 7일보다 이르면, `delta-` 폴더는
/// `manifest.json`의 `created_at`이 7일보다 전이면 지워요 → 지운 수.
pub fn prune_local(st: &St, now_ms: i64) -> io::Result<usize> {
    let dir = st.cfg.backup_dir().join("local");
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(e),
    };
    let keep_ms = LOCAL_KEEP_DAYS * DAY_MS;
    let oldest = kst_day8(now_ms - keep_ms);
    let mut removed = 0;
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let old = if let Some(rest) = name
            .strip_prefix("db-")
            .or_else(|| name.strip_prefix("photos-"))
        {
            rest.get(..8)
                .filter(|d| d.bytes().all(|c| c.is_ascii_digit()))
                .is_some_and(|d| d < oldest.as_str())
        } else if name.starts_with("delta-") {
            created_at(&entry.path()).is_some_and(|at| at < now_ms - keep_ms)
        } else {
            false
        };
        if old && fs::remove_dir_all(entry.path()).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

/// 폴더의 `manifest.json`의 `created_at`.
fn created_at(dir: &Path) -> Option<i64> {
    let text = fs::read_to_string(dir.join("manifest.json")).ok()?;
    serde_json::from_str::<Value>(&text)
        .ok()?
        .get("created_at")?
        .as_i64()
}
