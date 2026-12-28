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
use std::collections::HashSet;
use std::fs;
use std::io;
use std::time::Duration;

/// 묶음의 머리.
pub const BUNDLE_MAGIC: &[u8] = b"GPPB1\n";
/// 다음 묶음이 어디서 시작할지(마지막으로 올린 사진의 `received_at`).
const CURSOR_KEY: &str = "ops_photos_cursor";
/// 마지막 묶음을 만들 때의 바뀜 번호(`meta.chg`). 그 뒤에 온 사진은 이보다 커요. 받은 때와 달리 PC 시계를 타지 않아요.
const SEEN_KEY: &str = "ops_photos_chg";
/// 읽지 못해 건너뛴 사진들(SHA-256의 JSON 배열). 커서가 지나간 사진은 다시 안 보여서 따로 적어 둬요(검토 OPSSAFE-2).
const SKIPPED_KEY: &str = "ops_photos_skipped";
/// 적어 둔 사진은 커서보다 이만큼 전에 받은 것까지만 다시 봐요(드라이브의 사진 묶음도 2주만 남아요).
const SKIPPED_MS: i64 = 14 * 86_400_000;
/// 읽지 못한 파일은 이만큼 쉬고 다시 읽어요.
const REREAD_WAIT: Duration = Duration::from_millis(300);
/// 묶음 하나에서 쉬는 수의 상한. 읽는 동안 DB 읽기 자리 하나를 쥐고 있어서, 사진이 다 잠겨 있어도 오래 쉬지 않아요.
const REREAD_WAITS: u32 = 20;

/// 사진 묶음 하나: 바이트, 다음 묶음이 시작할 곳(`cursor`: 넣은 마지막 새 사진의 `received_at`), 이 묶음을 만들 때의 바뀜
/// 번호(`seen`), 사진 수, 이번에 처음 읽지 못한 사진 수, 다음 묶음에 먼저 넣어 볼 사진들(`skipped`: 읽지 못한 것, 적어 뒀는데
/// 상한에 걸린 것).
pub struct Bundle {
    pub bytes: Vec<u8>,
    pub cursor: i64,
    pub seen: i64,
    pub count: usize,
    pub unreadable: usize,
    pub skipped: Vec<String>,
}

/// `after_received_at` 뒤에 받은 사진(지우지 않은 것)을 `received_at`, `sha256` 차례로 묶어요. 다음 사진을 넣으면
/// `max_bytes`를 넘을 때 멈춰요(첫 사진은 늘 넣어요). 같은 `received_at`의 사진들은 나누지 않아요(첫 무리는 늘 다
/// 넣어요). 파일이 없거나 크기가 다른 사진은 건너뛰어요. 읽지 못하는 사진(백신이 잡고 있음, 디스크의 나쁜 자리)도
/// 건너뛰고 세요: 한 장이 다른 사진의 백업을 막지 않게요(점검 OPSSAFE-2). 넣은 사진이 없으면 `None`이고, 그때 처음 읽지
/// 못한 것이 있으면 그 오류예요(디스크 고장일 수 있어서 '묶을 것 없음'이라고 하지 않아요).
///
/// 앞 묶음이 건너뛴 사진(`ops_photos_skipped`)은 커서가 지나갔어도 맨 앞에 다시 넣어요. 그때도 읽지 못하면 `skipped`에
/// 그대로 두지만, 이미 알린 것이라 `unreadable`로 세지 않고 오류로도 보지 않아요(검토 OPSSAFE-2).
///
/// 앞 묶음 뒤에 온 사진(`ops_photos_chg`보다 바뀜 번호가 큼)은 받은 때가 커서보다 앞이어도 넣어요: PC 시계가 앞서 있다가
/// 맞으면 새 사진의 받은 때가 커서보다 앞이라 드라이브에 가지 않았어요(최종 점검 LEFT-4).
pub fn bundle(
    cfg: &ServerConfig,
    conn: &Connection,
    after_received_at: i64,
    max_bytes: u64,
) -> io::Result<Option<Bundle>> {
    let told: HashSet<String> = ops::kv_get(conn, SKIPPED_KEY)
        .map_err(io::Error::other)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    let last_seen = seen_chg(conn).map_err(io::Error::other)?.unwrap_or(i64::MAX);
    let seen: i64 = conn
        .query_row("SELECT chg FROM meta", [], |r| r.get(0))
        .map_err(io::Error::other)?;
    let mut rows = received_after(conn, after_received_at - SKIPPED_MS, last_seen)
        .map_err(io::Error::other)?;
    rows.retain(|(sha, _, at, chg)| {
        *at > after_received_at || *chg > last_seen || told.contains(sha)
    });
    let mut out = BUNDLE_MAGIC.to_vec();
    let mut count = 0usize;
    let mut cursor: Option<i64> = None;
    // 지금 `received_at` 무리가 시작하기 전의 (바이트 길이, 수, 커서).
    let mut group = (out.len(), 0usize, None);
    let mut unreadable = 0usize;
    let mut first_err = None;
    let mut skipped = Vec::new();
    let mut waits = REREAD_WAITS;
    for (sha, size, at, _) in rows {
        let path = path_of(cfg, &sha);
        let known = told.contains(&sha);
        let read = if known {
            fs::read(path)
        } else {
            read_again(&mut waits, || fs::read(&path))
        };
        let bytes = match read {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => {
                if !known {
                    unreadable += 1;
                    first_err.get_or_insert(e);
                }
                skipped.push(sha);
                continue;
            }
        };
        if size != Some(bytes.len() as i64) {
            continue;
        }
        let head = format!("{sha}\t{}\n", bytes.len());
        // 커서가 지나간 사진은 커서의 때로 봐요: 커서는 뒤로 가지 않아요.
        let at = at.max(after_received_at);
        if count > 0 && (out.len() + head.len() + bytes.len()) as u64 > max_bytes {
            if at == after_received_at {
                skipped.push(sha);
                continue;
            }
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
    match (cursor, first_err) {
        (Some(cursor), _) => Ok(Some(Bundle {
            bytes: out,
            cursor,
            seen,
            count,
            unreadable,
            skipped,
        })),
        (None, Some(e)) => Err(e),
        (None, None) => Ok(None),
    }
}

/// 파일을 읽어요. 백신 같은 것이 잠깐 잡고 있을 수 있어서, 읽지 못하면 `REREAD_WAIT` 쉬고 두 번까지 다시 읽어 봐요.
/// 없는 파일이거나 쉬는 수(`waits`)를 다 썼으면 바로 그 결과예요.
fn read_again(
    waits: &mut u32,
    mut read: impl FnMut() -> io::Result<Vec<u8>>,
) -> io::Result<Vec<u8>> {
    for _ in 0..2 {
        match read() {
            Err(e) if e.kind() != io::ErrorKind::NotFound && *waits > 0 => {
                *waits -= 1;
                std::thread::sleep(REREAD_WAIT);
            }
            done => return done,
        }
    }
    read()
}

/// 마지막 묶음을 만들 때의 바뀜 번호. 아직 묶은 적이 없으면(되살린 뒤 처음도) `None`.
fn seen_chg(conn: &Connection) -> rusqlite::Result<Option<i64>> {
    Ok(ops::kv_get(conn, SEEN_KEY)?.and_then(|v| v.as_i64()))
}

/// 사진 한 줄 (sha256, size, received_at, chg).
type Row = (String, Option<i64>, i64, i64);

/// `after` 뒤에 받았거나 바뀜 번호가 `seen`보다 큰 사진 — `received_at`, `sha256` 차례.
fn received_after(conn: &Connection, after: i64, seen: i64) -> rusqlite::Result<Vec<Row>> {
    let mut stmt = conn.prepare(
        "SELECT sha256, size, received_at, chg FROM photos
         WHERE (received_at > ?1 OR chg > ?2) AND received_at IS NOT NULL AND deleted = 0
         ORDER BY received_at, sha256",
    )?;
    let rows = stmt.query_map(params![after, seen], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
    })?;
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
            r.ok != Some(true) && !(0..RETRY_MS).contains(&(now_ms - r.started_at))
        }
        _ => true,
    }
}

/// 사진 묶음 하나: 장부(`photos`) → `bundle(ops_photos_cursor 또는 0, 200MB)` → 없으면 장부를 성공(`parts = 0`)으로
/// 닫고 `Ok(None)` → 목록 파일(gzip 없이) → PC 안 사본 → 입구에 올리기 → 성공한 뒤에만 커서와 바뀜 번호를 옮기고 건너뛴
/// 사진들을 적고 장부를 닫아요(한 트랜잭션). 커서는 이 일을 시작한 때보다 뒤로 적지 않아요: 앞날에 받은 것으로 적힌 사진(PC
/// 시계가 앞서 있었어요) 몇 장은 그날이 지날 때까지 하루 한 번 다시 올라가요. 실패하거나 이번에 처음 읽지 못한 사진이 있으면
/// 오류 표에 `backup_photos`를 남겨요. 때는 보지 않아요(`photos_due`가 봐요).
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
    let result = photos_body(st, &id, started).await;
    let now = st.clock.now_ms();
    let code = result.as_ref().err().map(BackupErr::code);
    let done = result.as_ref().ok().cloned();
    let finished = st
        .db
        .write(move |tx| {
            match (&done, &code) {
                (Some(Some((m, cursor, seen, skipped))), _) => {
                    ops::kv_set(tx, CURSOR_KEY, &json!(cursor), now)?;
                    ops::kv_set(tx, SEEN_KEY, &json!(seen), now)?;
                    ops::kv_set(tx, SKIPPED_KEY, &json!(skipped), now)?;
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
    Ok(made.map(|(m, ..)| m))
}

/// 올린 묶음의 (목록 파일, 커서, 바뀜 번호, 건너뛴 사진들). 묶을 것이 없으면 `None`.
type Done = (Manifest, i64, i64, Vec<String>);

async fn photos_body(st: &St, id: &str, started: i64) -> Result<Option<Done>, BackupErr> {
    let cfg = st.cfg.clone();
    let made = st
        .db
        .read(move |c| {
            let cursor = ops::kv_get(c, CURSOR_KEY)?
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            // 앞날의 커서는 지금까지로 봐요. 바뀜 번호를 아직 모르면(되살린 사진의 받은 때가 앞날이었어요) 그 커서 뒤로 온
            // 사진을 가릴 수 없어서 2주 전부터 다시 봐요.
            let after = if cursor > started && seen_chg(c)?.is_none() {
                started - SKIPPED_MS
            } else {
                cursor.min(started)
            };
            Ok(bundle(&cfg, c, after, PHOTO_BUNDLE_MAX))
        })
        .await??;
    let Some(b) = made else {
        return Ok(None);
    };
    if !b.skipped.is_empty() {
        st.log.line(
            "backup_photos_unreadable",
            &[("count", b.skipped.len().to_string())],
        );
    }
    if b.unreadable > 0 {
        st.core.note_error("backup_photos", st.clock.now_ms());
    }
    let m = make_manifest(st, "photos", id, None, None, &b.bytes);
    let dir = local_dir(st, id);
    let (local, bytes) = {
        let m = m.clone();
        tokio::task::spawn_blocking(move || (write_local(&dir, &m, &b.bytes), b.bytes))
            .await
            .map_err(|_| BackupErr::Bad("internal"))?
    };
    local?;
    if let Err(e) = upload(st, &m, &bytes).await {
        // 이번에 처음 읽지 못한 사진은 옛 묶음에만 남아 있을 수 있어요.
        if b.unreadable == 0 {
            super::drop_failed_of_day(st, "photos", id).await;
        }
        return Err(e);
    }
    Ok(Some((m, b.cursor.min(started), b.seen, b.skipped)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 검토 OPSSAFE-2: 백신이 잠깐 잡고 있던 사진은 그 자리에서 다시 읽어 그날의 묶음에 넣어요. 계속 안 읽히면 세 번에서
    /// 그만두고, 쉬는 수를 다 썼거나 없는 파일이면 한 번만 읽어요.
    #[test]
    fn a_file_held_for_a_moment_is_read_again() {
        let mut waits = 5;
        // `held`번째까지는 읽지 못해요 → (읽었는지, 읽어 본 수).
        let mut run = |held: u32, kind: io::ErrorKind| {
            let mut n = 0;
            let got = read_again(&mut waits, || {
                n += 1;
                if n > held {
                    Ok(vec![7])
                } else {
                    Err(kind.into())
                }
            });
            (got.is_ok(), n)
        };
        let locked = io::ErrorKind::PermissionDenied;
        assert_eq!(run(0, locked), (true, 1));
        assert_eq!(run(9, io::ErrorKind::NotFound), (false, 1));
        assert_eq!(run(2, locked), (true, 3));
        assert_eq!(run(9, locked), (false, 3));
        assert_eq!(run(9, locked), (false, 2), "쉬는 수가 하나 남았어요");
        assert_eq!(run(9, locked), (false, 1), "쉬는 수를 다 썼어요");
        assert_eq!(waits, 0);
    }
}
