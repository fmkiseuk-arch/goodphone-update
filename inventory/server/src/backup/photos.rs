//! 매일 사진 묶음(설계 11-4, 약속 4-7): 그날 그 판 번호의 전체가 성공한 뒤 하루 한 번, 지난 묶음 뒤에 받은 사진을
//! 200MB까지 하나로 묶어 `photos-<YYYYMMDD-HHMMSS>`로 올려요(드라이브에는 2주, 정리는 입구가 해요). 사진은 이미
//! 눌린 JPEG이라 gzip 하지 않아요.
//!
//! 묶음 = `GPPB1\n` 뒤에 사진마다 `<sha256 64자>\t<크기 10진수>\n` + 파일 바이트.

use super::full::local_dir;
use super::{
    last_run, ledger_finish, ledger_start, make_manifest, upload, write_local, BackupErr, Manifest,
};
use crate::clock;
use crate::config::ServerConfig;
use crate::ids;
use crate::ops::{self, PHOTO_BUNDLE_MAX, RETRY_MS};
use crate::photos::path_of;
use crate::St;
use rusqlite::{params, Connection};
use serde_json::json;
use std::fs;
use std::io;

/// 묶음의 머리.
pub const BUNDLE_MAGIC: &[u8] = b"GPPB1\n";
/// 다음 묶음이 어디서 시작할지(마지막으로 올린 사진의 `received_at`).
const CURSOR_KEY: &str = "ops_photos_cursor";

/// 사진 묶음 하나: 바이트, 넣은 마지막 사진의 `received_at`(`cursor`), 사진 수.
pub struct Bundle {
    pub bytes: Vec<u8>,
    pub cursor: i64,
    pub count: usize,
}

/// `after_received_at` 뒤에 받은 사진(지우지 않은 것)을 `received_at`, `sha256` 차례로 묶어요. 다음 사진을 넣으면
/// `max_bytes`를 넘을 때 멈춰요(첫 사진은 늘 넣어요). 같은 `received_at`의 사진들은 나누지 않아요(첫 무리는 늘 다
/// 넣어요). 파일이 없거나 크기가 다른 사진은 건너뛰어요. 넣은 사진이 없으면 `None`.
pub fn bundle(
    cfg: &ServerConfig,
    conn: &Connection,
    after_received_at: i64,
    max_bytes: u64,
) -> io::Result<Option<Bundle>> {
    let rows = received_after(conn, after_received_at).map_err(io::Error::other)?;
    let mut out = BUNDLE_MAGIC.to_vec();
    let mut count = 0usize;
    let mut cursor: Option<i64> = None;
    // 지금 `received_at` 무리가 시작하기 전의 (바이트 길이, 수, 커서).
    let mut group = (out.len(), 0usize, None);
    for (sha, size, at) in rows {
        let bytes = match fs::read(path_of(cfg, &sha)) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e),
        };
        if size != Some(bytes.len() as i64) {
            continue;
        }
        let head = format!("{sha}\t{}\n", bytes.len());
        if count > 0 && (out.len() + head.len() + bytes.len()) as u64 > max_bytes {
            if cursor != Some(at) {
                break;
            }
            // 같은 때의 무리를 나누면 다음 묶음(`received_at > 커서`)이 남은 것을 건너뛰어요: 무리를 통째로 다음
            // 묶음에 넘겨요. 첫 무리면 상한을 넘어도 다 넣어요.
            if group.1 > 0 {
                out.truncate(group.0);
                (count, cursor) = (group.1, group.2);
                break;
            }
        }
        if cursor != Some(at) {
            group = (out.len(), count, cursor);
        }
        out.extend_from_slice(head.as_bytes());
        out.extend_from_slice(&bytes);
        count += 1;
        cursor = Some(at);
    }
    Ok(cursor.map(|cursor| Bundle {
        bytes: out,
        cursor,
        count,
    }))
}

/// `after` 뒤에 받은 사진 (sha256, size, received_at) — `received_at`, `sha256` 차례.
fn received_after(
    conn: &Connection,
    after: i64,
) -> rusqlite::Result<Vec<(String, Option<i64>, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT sha256, size, received_at FROM photos
         WHERE received_at > ?1 AND received_at IS NOT NULL AND deleted = 0
         ORDER BY received_at, sha256",
    )?;
    let rows = stmt.query_map(params![after], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    rows.collect()
}

/// 묶음을 풀어요: 사진마다 SHA-256이 이름과 같을 때만 `put(sha, bytes)`를 부르고(틀린 것은 건너뜀) 부른 수를
/// 돌려줘요. 머리나 줄 모양이 틀리면(잘렸으면) `Bad("bundle_shape")`.
pub fn unbundle(
    bytes: &[u8],
    put: &mut dyn FnMut(&str, &[u8]) -> io::Result<()>,
) -> Result<usize, BackupErr> {
    const SHAPE: BackupErr = BackupErr::Bad("bundle_shape");
    let mut rest = bytes.strip_prefix(BUNDLE_MAGIC).ok_or(SHAPE)?;
    let mut put_count = 0;
    while !rest.is_empty() {
        // 머리 줄: 64자 + 탭 + 크기(20자 안) + 줄 바꿈.
        let nl = rest
            .iter()
            .take(64 + 1 + 20 + 1)
            .position(|&b| b == b'\n')
            .ok_or(SHAPE)?;
        let line = &rest[..nl];
        let (sha, size) = match (line.get(..64), line.get(64), line.get(65..)) {
            (Some(sha), Some(b'\t'), Some(size)) => (sha, size),
            _ => return Err(SHAPE),
        };
        if !sha.iter().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
            || size.is_empty()
            || !size.iter().all(u8::is_ascii_digit)
        {
            return Err(SHAPE);
        }
        let sha = std::str::from_utf8(sha).map_err(|_| SHAPE)?;
        let size: usize = std::str::from_utf8(size)
            .ok()
            .and_then(|s| s.parse().ok())
            .ok_or(SHAPE)?;
        rest = &rest[nl + 1..];
        if rest.len() < size {
            return Err(SHAPE);
        }
        let (data, tail) = rest.split_at(size);
        if ids::sha256_hex(data) == sha {
            put(sha, data)?;
            put_count += 1;
        }
        rest = tail;
    }
    Ok(put_count)
}

/// 지금 사진 묶음을 할 때인지: 설치 끝 · '재고 서버 아님' 아님 · 바쁜 때 아님 · 오늘(한국) 시작한 그 판 번호의
/// 성공한 전체가 있음 · 오늘 시작한 photos 시도가 없음(성공했으면 내일, 실패했거나 끝나지 않았으면 30분 뒤 다시).
pub fn photos_due(st: &St, now_ms: i64) -> bool {
    if ops::setup_done_at(&st.cfg).is_none() || st.mode.not_active() || ops::busy(now_ms) {
        return false;
    }
    let epoch = st.settings.epoch();
    let runs = st.db.read_sync(move |c| {
        Ok((
            last_run(c, "full", &epoch, true)?,
            last_run(c, "photos", &epoch, false)?,
        ))
    });
    let Ok((full, last)) = runs else {
        return false;
    };
    let today = clock::kst_date(now_ms);
    if !full.is_some_and(|f| clock::kst_date(f.started_at) == today) {
        return false;
    }
    match last {
        Some(r) if clock::kst_date(r.started_at) == today => {
            r.ok != Some(true) && now_ms - r.started_at >= RETRY_MS
        }
        _ => true,
    }
}

/// 사진 묶음 하나: 장부(`photos`) → `bundle(ops_photos_cursor 또는 0, 200MB)` → 없으면 장부를 성공(`parts = 0`)으로
/// 닫고 `Ok(None)` → 목록 파일(gzip 없이) → PC 안 사본 → 입구에 올리기 → 성공한 뒤에만 커서를 옮기고 장부를 닫아요(한
/// 트랜잭션). 실패하면 오류 표에 `backup_photos`를 남겨요. 때는 보지 않아요(`photos_due`가 봐요).
pub async fn run_photos(st: &St) -> Result<Option<Manifest>, BackupErr> {
    let started = st.clock.now_ms();
    let epoch = st.settings.epoch();
    let id = super::photos_id(started);
    let run_id = {
        let id = id.clone();
        st.db
            .write(move |tx| Ok(ledger_start(tx, "photos", &id, &epoch, None, started)?))
            .await?
    };
    let result = photos_body(st, &id).await;
    let now = st.clock.now_ms();
    let code = result.as_ref().err().map(BackupErr::code);
    let done = result.as_ref().ok().cloned();
    let finished = st
        .db
        .write(move |tx| {
            match (&done, &code) {
                (Some(Some((m, cursor))), _) => {
                    ops::kv_set(tx, CURSOR_KEY, &json!(cursor), now)?;
                    ledger_finish(tx, run_id, Ok(m), now)?;
                }
                (Some(None), _) => {
                    tx.execute(
                        "UPDATE backup_runs SET finished_at = ?2, ok = 1, error_code = NULL,
                             parts = 0, total_size = 0
                         WHERE run_id = ?1",
                        params![run_id, now],
                    )?;
                }
                (None, code) => {
                    ledger_finish(tx, run_id, Err(code.as_deref().unwrap_or("internal")), now)?
                }
            }
            Ok(())
        })
        .await;
    let outcome = match &result {
        Ok(Some(_)) => "ok".to_string(),
        Ok(None) => "none".to_string(),
        Err(e) => e.code(),
    };
    st.log.line(
        "backup",
        &[
            ("kind", "photos".to_string()),
            ("id", id),
            ("result", outcome),
        ],
    );
    if result.is_err() {
        st.core.note_error("backup_photos", now);
    }
    let made = result?;
    if let Err(e) = finished {
        // 올렸지만 커서·장부를 적지 못했어요: 다음 번에 같은 사진을 다시 묶어요.
        st.core.note_error("backup_photos", now);
        return Err(e.into());
    }
    Ok(made.map(|(m, _)| m))
}

async fn photos_body(st: &St, id: &str) -> Result<Option<(Manifest, i64)>, BackupErr> {
    let cfg = st.cfg.clone();
    let made = st
        .db
        .read(move |c| {
            let cursor = ops::kv_get(c, CURSOR_KEY)?
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            Ok(bundle(&cfg, c, cursor, PHOTO_BUNDLE_MAX))
        })
        .await??;
    let Some(b) = made else {
        return Ok(None);
    };
    let m = make_manifest(st, "photos", id, None, None, &b.bytes);
    let dir = local_dir(st, id);
    let (local, bytes) = {
        let m = m.clone();
        tokio::task::spawn_blocking(move || (write_local(&dir, &m, &b.bytes), b.bytes))
            .await
            .map_err(|_| BackupErr::Bad("internal"))?
    };
    local?;
    upload(st, &m, &bytes).await?;
    Ok(Some((m, b.cursor)))
}
