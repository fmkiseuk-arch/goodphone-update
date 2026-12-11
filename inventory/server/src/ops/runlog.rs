//! 날마다 로그 파일의 자리와 30일 정리, 켜짐 기록(`run.json`)과 재시작 표(`restarts.json`).

use super::{Restart, LOG_KEEP_DAYS, ROWS_MAX};
use crate::clock;
use crate::config::write_whole_file;
use serde_json::{json, Value};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const DAY_MS: i64 = 86_400_000;

/// `<D>`의 마지막으로 켠 판(`0.1.2` 한 줄). 지운 뒤 옛 zip으로 다시 설치하는 것을 막는 데 써요(마지막 검토 I5).
pub const LAST_VERSION_FILE: &str = "last-version";

/// 데이터 폴더를 마지막으로 켠 판. 없거나 판 모양이 아니면 `None`.
pub fn read_last_version(data_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(data_dir.join(LAST_VERSION_FILE)).ok()?;
    let v = text.trim();
    crate::ids::version_triplet(v).map(|_| v.to_string())
}

/// 켤 때 이 판을 `<D>\last-version`에 써요(임시 이름에 쓴 뒤 바꿔치기).
pub fn write_last_version(data_dir: &Path, version: &str) -> io::Result<()> {
    write_whole_file(&data_dir.join(LAST_VERSION_FILE), version)
}
/// 정리하는 로그 파일의 앞머리.
const LOG_PREFIXES: [&str; 3] = ["server-", "launcher-", "cfupdate-"];

/// `<D>/logs/<prefix>-YYYYMMDD.log`(PC 시각의 한국 날짜).
pub fn log_file(data_dir: &Path, prefix: &str, pc_now_ms: i64) -> PathBuf {
    data_dir
        .join("logs")
        .join(crate::log::file_name(prefix, pc_now_ms))
}

/// `logs/` 안의 `server-`·`launcher-`·`cfupdate-`로 시작하고 `-YYYYMMDD.log`로 끝나는 파일 가운데 날짜가 오늘 − 30일보다
/// 이른 것을 지워요 → 지운 수. 폴더가 없으면 0이에요.
pub fn prune_logs(data_dir: &Path, pc_now_ms: i64) -> io::Result<usize> {
    let dir = data_dir.join("logs");
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(e),
    };
    let oldest = clock::kst_date(pc_now_ms - LOG_KEEP_DAYS * DAY_MS).replace('-', "");
    let mut removed = 0;
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let Some(date) = log_date(name) else {
            continue;
        };
        if date < oldest.as_str() && fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

/// `server-YYYYMMDD.log`·`launcher-YYYYMMDD.log`·`cfupdate-YYYYMMDD.log` → `YYYYMMDD`.
fn log_date(name: &str) -> Option<&str> {
    let rest = LOG_PREFIXES.iter().find_map(|p| name.strip_prefix(p))?;
    let date = rest.strip_suffix(".log")?;
    (date.len() == 8 && date.bytes().all(|c| c.is_ascii_digit())).then_some(date)
}

/// 켤 때: `run.json`이 있고 `beat_at`이 정수면 `{stopped_at: beat_at, started_at: now}`를 `restarts.json` 끝에
/// 더하고 20줄만 남겨요. 그다음 `run.json`을 새로 써요. 돌려주는 값은 재시작 표(오래된 것부터)예요.
pub fn boot(data_dir: &Path, now_ms: i64) -> io::Result<Vec<Restart>> {
    let mut restarts: Vec<Restart> = fs::read_to_string(data_dir.join("restarts.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let beat_at = read_run(data_dir).and_then(|run| run.get("beat_at")?.as_i64());
    if let Some(stopped_at) = beat_at {
        restarts.push(Restart {
            stopped_at,
            started_at: now_ms,
        });
        let extra = restarts.len().saturating_sub(ROWS_MAX);
        restarts.drain(..extra);
        let text = serde_json::to_string(&restarts).map_err(io::Error::other)?;
        write_whole_file(&data_dir.join("restarts.json"), &text)?;
    }
    write_run(data_dir, now_ms, now_ms)?;
    Ok(restarts)
}

/// 살아 있다는 표시: `run.json`의 `beat_at`만 고쳐 써요(없거나 깨졌으면 지금 켠 것으로 새로 써요).
pub fn beat(data_dir: &Path, now_ms: i64) -> io::Result<()> {
    let started_at = read_run(data_dir)
        .and_then(|run| run.get("started_at")?.as_i64())
        .unwrap_or(now_ms);
    write_run(data_dir, started_at, now_ms)
}

fn read_run(data_dir: &Path) -> Option<Value> {
    let text = fs::read_to_string(data_dir.join("run.json")).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_run(data_dir: &Path, started_at: i64, beat_at: i64) -> io::Result<()> {
    let run = json!({
        "pid": std::process::id(),
        "version": crate::server_version(),
        "started_at": started_at,
        "beat_at": beat_at,
    });
    write_whole_file(&data_dir.join("run.json"), &run.to_string())
}
