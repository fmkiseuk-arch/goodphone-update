//! 사진(약속 2-6, 설계 5-5): 묶음의 사진 목록(`GET /api/v1/batches/{batch_id}/photos`), 사진 받기
//! (`PUT /api/v1/photos/{sha256}`), 켤 때 맞춰 보기(`reconcile`). 받은 사진은 `path_of`의 자리에 두고, 올라오는
//! 중에는 임시 폴더(`photos/tmp`)의 파일에 받아요. 사진 바이트와 열쇠는 로그에 쓰지 않아요.

use crate::auth::key::Key;
use crate::auth::lockout::Pending;
use crate::clock::kst_date;
use crate::config::ServerConfig;
use crate::db::Db;
use crate::door::DoorErr;
use crate::error::{ApiError, Code};
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiResult, Out};
use crate::ids;
use crate::limits::{DISK_MIN, DRAIN_MAX, PHOTO_MAX};
use crate::log::{io_kind, Log};
use crate::St;
use axum::body::Body;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path as UrlPath, State};
use http_body_util::BodyExt;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// 디스크가 모자랄 때 앱이 다시 해 보기까지의 초(10분).
pub const DISK_RETRY_S: u64 = 600;
/// JPEG 파일의 머리.
const JPEG_HEAD: [u8; 3] = [0xFF, 0xD8, 0xFF];
/// `local_kv`에서 `disk_low` 알림을 마지막으로 보낸 날(한국 날짜, JSON 글)의 열쇠.
const DISK_ALERT_KEY: &str = "alert_disk_low_date";
/// 디스크 알림을 마지막으로 보내 본 때(서버 시계 ms)의 열쇠. 보내는 동안 다른 거절이 또 보내지 않게 먼저 적어요.
const DISK_ALERT_TRY_KEY: &str = "alert_disk_low_try_at";
/// 디스크 알림을 못 보냈을 때 다시 보내 보기까지의 틈(10분).
const DISK_ALERT_GAP_MS: i64 = 600_000;
/// 알림 `disk_low`의 `n`은 MB예요.
const MB: u64 = 1_048_576;
/// 알림 `n`의 한도(약속 1-12).
const ALERT_N_MAX: u64 = 99_999;

/// 목록의 한 줄에서 앱이 할 일.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    /// 아직 없어요. 보내요.
    Send,
    /// 디스크가 모자라요. `retry_after_s` 뒤에 보내요.
    Later,
    /// 이미 있거나 묶음이 반려돼서 필요 없어요.
    Skip,
}

impl Action {
    pub fn as_str(self) -> &'static str {
        match self {
            Action::Send => "send",
            Action::Later => "later",
            Action::Skip => "skip",
        }
    }
}

/// 받은 사진의 자리: `<data>/photos/<sha256 앞 2자>/<sha256>.jpg`. 앞 2자는 16진수라 임시 폴더 `photos/tmp`와
/// 겹치지 않아요.
pub fn path_of(cfg: &ServerConfig, sha256: &str) -> PathBuf {
    let dir = sha256.get(..2).unwrap_or(sha256);
    cfg.photos_dir().join(dir).join(format!("{sha256}.jpg"))
}

/// 그 사진의 파일이 있고 크기가 `size`인지.
fn on_disk(cfg: &ServerConfig, sha256: &str, size: i64) -> bool {
    fs::metadata(path_of(cfg, sha256))
        .is_ok_and(|m| m.is_file() && i64::try_from(m.len()) == Ok(size))
}

/// 받아 둔 사진인지: `received_at`이 있고, `path_of`의 파일이 있고, 그 크기가 `size`와 같아요.
pub fn stored(cfg: &ServerConfig, conn: &Connection, sha256: &str) -> rusqlite::Result<bool> {
    let size: Option<Option<i64>> = conn
        .query_row(
            "SELECT size FROM photos WHERE sha256 = ?1 AND received_at IS NOT NULL",
            [sha256],
            |r| r.get(0),
        )
        .optional()?;
    Ok(size
        .flatten()
        .is_some_and(|size| on_disk(cfg, sha256, size)))
}

/// 누가 그 사진을 기다리는지: 그 사진을 가진(`unit_photos.deleted = 0`) 폰 가운데 반려되지 않은 폰이 하나라도
/// 있어요(`register::missing_photos`와 같은 기준이에요).
pub fn wanted(conn: &Connection, sha256: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(
             SELECT 1 FROM unit_photos up JOIN units u ON u.unit_id = up.unit_id
             WHERE up.sha256 = ?1 AND up.deleted = 0 AND u.state <> 'rejected')",
        [sha256],
        |r| r.get(0),
    )
}

/// 디스크가 모자라면 남은 바이트. 못 읽으면 모자라지 않은 것으로 봐요.
fn low_free(st: &St) -> Option<u64> {
    st.disk
        .free_bytes(&st.cfg.photos_dir())
        .filter(|&free| free < DISK_MIN)
}

/// 사진 폴더의 디스크가 2GB(`DISK_MIN`) 아래인지. 못 읽으면 거짓이에요.
pub fn disk_low(st: &St) -> bool {
    low_free(st).is_some()
}

/// 켤 때 한 번(DB를 연 뒤, 듣기 전에. 계획 3의 되살리기 뒤에도 불러요): ① 임시 폴더의 것을 모두 지워요(폴더가
/// 없으면 만들어요. 지우지 못한 것은 로그 한 줄을 남기고 건너뛰어요) ② 받았다는데(`received_at`) 파일이 없거나
/// 크기가 다른 사진을 한 쓰기 트랜잭션에서 다시 기다려요(`size`·`received_at`을 비우고 `wanted_since = now_ms`).
/// 돌린 줄 수를 돌려줘요. 폰이 아직 그 사진을 갖고 있으면 목록에서 `send`를 보고 다시 보내요(설계 5-5).
pub fn reconcile(cfg: &ServerConfig, db: &Db, now_ms: i64, log: &Log) -> Result<usize, ApiError> {
    let tmp = cfg.photos_tmp_dir();
    clear_dir(&tmp, log).map_err(|e| {
        ApiError::of(Code::Internal).msg(format!(
            "사진 임시 폴더를 비우지 못했어요({}): {e}",
            tmp.display()
        ))
    })?;
    let cfg = cfg.clone();
    db.write_sync(move |tx| {
        let received = {
            let mut stmt = tx.prepare(
                "SELECT sha256, size FROM photos WHERE received_at IS NOT NULL ORDER BY sha256",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let mut reset = 0;
        for (sha256, size) in received {
            if size.is_some_and(|size| on_disk(&cfg, &sha256, size)) {
                continue;
            }
            reset += tx.execute(
                "UPDATE photos SET size = NULL, received_at = NULL, wanted_since = ?2
                 WHERE sha256 = ?1",
                params![sha256, now_ms],
            )?;
        }
        Ok(reset)
    })
}

/// 폴더를 만들고(있으면 그대로) 그 안의 것을 모두 지워요. 지우지 못한 것(남이 연 파일, 폴더 등)은 경로와 오류
/// 종류를 로그 한 줄에 남기고 건너뛰어요. 하나 때문에 서버가 켜지지 않으면 안 돼요.
fn clear_dir(dir: &Path, log: &Log) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    for entry in fs::read_dir(dir)? {
        // 항목을 못 읽었으면 폴더 경로를, 못 지웠으면 그 항목의 경로를 적어요.
        let (path, removed) = match entry {
            Ok(entry) => {
                let path = entry.path();
                let removed = fs::remove_file(&path);
                (path, removed)
            }
            Err(e) => (dir.to_path_buf(), Err(e)),
        };
        if let Err(e) = removed {
            log.line(
                "photo_tmp",
                &[("path", path.display().to_string()), ("kind", io_kind(&e))],
            );
        }
    }
    Ok(())
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// `{"stored":true}`
fn stored_reply() -> Out {
    Out(json!({ "stored": true }))
}

/// `GET /api/v1/batches/{batch_id}/photos`(약속 2-6): 그 묶음 폰들이 가진 사진을 겹치지 않게 (`unit_id`, `sha256`)
/// 순으로, 줄마다 할 일과 함께. 열쇠의 범위는 가리지 않아요. 없는 묶음은 404(앱은 되살린 DB로 읽어요).
pub async fn list(
    _: Gate,
    _: Key,
    State(st): State<St>,
    path: Result<UrlPath<String>, PathRejection>,
) -> ApiResult {
    let batch_id = match path {
        Ok(UrlPath(id)) if ids::is_uuid_v4(&id) => id,
        _ => return Err(bad("batch_id")),
    };
    let low = disk_low(&st);
    let cfg = st.cfg.clone();
    let found = st
        .db
        .read(move |c| Ok(batch_photos(&cfg, c, &batch_id, low)?))
        .await?;
    let (state, photos) = found.ok_or_else(|| ApiError::of(Code::NotFound))?;
    Ok(Out(json!({ "state": state, "photos": photos })))
}

/// 묶음의 (상태, 사진 줄들). 없는 묶음이면 `None`이에요. 할 일: 받아 둔 사진 → `skip`, 이 묶음에서 그 사진을
/// 가진 폰이 모두 반려 → `skip`, 디스크가 모자라면 → `later`(그 줄에만 `retry_after_s`), 그 밖 → `send`.
fn batch_photos(
    cfg: &ServerConfig,
    conn: &Connection,
    batch_id: &str,
    disk_low: bool,
) -> rusqlite::Result<Option<(String, Vec<Value>)>> {
    let state: Option<String> = conn
        .query_row(
            "SELECT state FROM batches WHERE batch_id = ?1",
            [batch_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(state) = state else {
        return Ok(None);
    };
    let rows = {
        let mut stmt = conn.prepare(
            "SELECT up.sha256, MAX(u.state <> 'rejected') FROM unit_photos up
             JOIN units u ON u.unit_id = up.unit_id
             WHERE u.batch_id = ?1 AND up.deleted = 0
             GROUP BY up.sha256
             ORDER BY MIN(up.unit_id), up.sha256",
        )?;
        let rows = stmt.query_map([batch_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut photos = Vec::with_capacity(rows.len());
    for (sha256, alive) in rows {
        let action = if !alive || stored(cfg, conn, &sha256)? {
            Action::Skip
        } else if disk_low {
            Action::Later
        } else {
            Action::Send
        };
        let mut line = json!({ "sha256": sha256, "action": action.as_str() });
        if action == Action::Later {
            line["retry_after_s"] = json!(DISK_RETRY_S);
        }
        photos.push(line);
    }
    Ok(Some((state, photos)))
}

/// 본문을 받기 전에 본 그 사진의 처지.
enum Seen {
    Stored,
    Wanted,
    NotWanted,
}

/// 남은 본문을 읽어 버린 뒤 `e`로 답해요(본문을 다 읽기 전에 답이 정해졌을 때, 약속 0-5).
async fn refuse(body: Body, e: ApiError) -> ApiResult {
    drain(body, DRAIN_MAX).await;
    Err(e)
}

/// `PUT /api/v1/photos/{sha256}`(약속 2-6의 순서): 문지기 → 열쇠 → 사진 이름 → 받아 둔 사진이면 200 → 아무도
/// 기다리지 않으면 409 → 디스크가 모자라면 503 → 받기. 받기 전에 답이 정해지면 남은 본문을 읽어 버린 뒤에
/// 답해요. `Content-Type`은 보지 않아요(JPEG인지는 파일 머리로 봐요). 열쇠의 범위는 가리지 않아요.
pub async fn put(
    gate: Result<Gate, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    path: Result<UrlPath<String>, PathRejection>,
    body: Body,
) -> ApiResult {
    let sha256 = match (gate, key, path) {
        (Err(e), _, _) | (_, Err(e), _) => return refuse(body, e).await,
        (_, _, Ok(UrlPath(name))) if ids::is_sha256_hex(&name) => name,
        _ => return refuse(body, bad("sha256")).await,
    };
    let cfg = st.cfg.clone();
    let name = sha256.clone();
    let seen = st
        .db
        .read(move |c| {
            Ok(if stored(&cfg, c, &name)? {
                Seen::Stored
            } else if wanted(c, &name)? {
                Seen::Wanted
            } else {
                Seen::NotWanted
            })
        })
        .await;
    match seen {
        Ok(Seen::Stored) => {
            // 응답을 못 받고 다시 보낸 사진이에요.
            drain(body, DRAIN_MAX).await;
            return Ok(stored_reply());
        }
        Ok(Seen::NotWanted) => return refuse(body, ApiError::of(Code::PhotoNotWanted)).await,
        Ok(Seen::Wanted) => {}
        Err(e) => return refuse(body, e).await,
    }
    if let Some(free) = low_free(&st) {
        alert_disk_low(&st, free).await;
        let e = ApiError::of(Code::DiskLow).retry_after(DISK_RETRY_S);
        return refuse(body, e).await;
    }
    receive(&st, &sha256, body).await
}

/// 디스크가 모자라다는 알림(`disk_low`, `n` = 남은 MB)을 하루(한국 날짜)에 한 번 보내요. 알림은 답과 상관없이
/// 뒤에서 보내고, 입구가 보냈다고(`sent`) 하면 그날을 `local_kv`에 적어요. 못 보냈으면(닿지 않음 · `sent: false`)
/// 10분 뒤의 거절 때 다시 보내요(2차 점검 FLOWS-7: 보내기 전에 날짜를 적어서 그때 입구가 안 되면 그날은 알림이
/// 없었어요). 보내 본 때를 먼저 적어서 보내는 동안의 다른 거절은 또 보내지 않아요.
async fn alert_disk_low(st: &St, free: u64) {
    let now = st.clock.now_ms();
    let today = kst_date(now);
    let day = today.clone();
    let due = st
        .db
        .write(move |tx| {
            let last = crate::ops::kv_get(tx, DISK_ALERT_KEY)?;
            if last.as_ref().and_then(Value::as_str) == Some(day.as_str()) {
                return Ok(false);
            }
            let tried = crate::ops::kv_get(tx, DISK_ALERT_TRY_KEY)?.and_then(|v| v.as_i64());
            if tried.is_some_and(|at| at <= now && now - at < DISK_ALERT_GAP_MS) {
                return Ok(false);
            }
            crate::ops::kv_set(tx, DISK_ALERT_TRY_KEY, &Value::from(now), now)?;
            Ok(true)
        })
        .await;
    match due {
        Ok(true) => {
            let n = i64::try_from((free / MB).min(ALERT_N_MAX)).unwrap_or(0);
            let pending = Pending::new(st);
            tokio::spawn(async move {
                let st = &pending.0;
                let result = match st.door.alert("disk_low", None, Some(n)).await {
                    Ok(true) => {
                        let at = st.clock.now_ms();
                        let saved = st
                            .db
                            .write(move |tx| {
                                crate::ops::kv_set(tx, DISK_ALERT_KEY, &Value::from(today), at)?;
                                Ok(())
                            })
                            .await;
                        match saved {
                            Ok(()) => return,
                            Err(e) => e.code.to_string(),
                        }
                    }
                    Ok(false) => "unsent".to_string(),
                    Err(DoorErr::Refused { code, .. }) => code,
                    Err(DoorErr::Down(state)) => state.as_str().to_string(),
                };
                st.log.line(
                    "alert",
                    &[("code", "disk_low".to_string()), ("result", result)],
                );
            });
        }
        Ok(false) => {}
        Err(e) => st.log.line(
            "alert",
            &[
                ("code", "disk_low".to_string()),
                ("result", e.code.to_string()),
            ],
        ),
    }
}

/// 본문을 임시 파일에 한 조각씩 받아 쓰면서 바이트를 세요(`Content-Length`는 보지 않아요). 8MB를 넘는 순간 임시
/// 파일을 지우고 남은 본문을 읽어 버린 뒤 413, 조각을 못 읽으면(연결 끊김) 400. 다 받으면 머리(`FF D8 FF`)와
/// SHA-256을 보고(아니면 400 `photo_bad`) → 디스크에 내리고 닫고 → `path_of`로 이름을 바꾸고 → 짧은 쓰기
/// 트랜잭션으로 받은 것을 적어요.
async fn receive(st: &St, sha256: &str, body: Body) -> ApiResult {
    let mut temp = match TempPhoto::create(&st.cfg.photos_tmp_dir()) {
        Ok(temp) => temp,
        Err(e) => return refuse(body, save_failed(st, "create", &e)).await,
    };
    let mut body = body;
    let mut hasher = Sha256::new();
    let mut head: Vec<u8> = Vec::with_capacity(JPEG_HEAD.len());
    let mut total: usize = 0;
    while let Some(frame) = body.frame().await {
        let Ok(frame) = frame else {
            return Err(ApiError::of(Code::BadRequest));
        };
        let Some(data) = frame.data_ref() else {
            continue;
        };
        total = total.saturating_add(data.len());
        if total > PHOTO_MAX {
            drop(temp);
            return refuse(body, ApiError::of(Code::TooLarge)).await;
        }
        let want = JPEG_HEAD.len().saturating_sub(head.len());
        head.extend(data.iter().take(want));
        hasher.update(data);
        if let Err(e) = temp.write(data) {
            drop(temp);
            return refuse(body, save_failed(st, "write", &e)).await;
        }
    }
    if head != JPEG_HEAD || ids::hex(&hasher.finalize()) != sha256 {
        return Err(ApiError::of(Code::PhotoBad));
    }
    temp.persist(&path_of(&st.cfg, sha256))
        .map_err(|e| save_failed(st, "rename", &e))?;
    let size = i64::try_from(total).unwrap_or(i64::MAX);
    let now = st.clock.now_ms();
    let name = sha256.to_string();
    st.db
        .write(move |tx| {
            tx.execute(
                "UPDATE photos SET size = ?1, received_at = ?2 WHERE sha256 = ?3",
                params![size, now, name],
            )?;
            Ok(())
        })
        .await?;
    Ok(stored_reply())
}

/// 사진을 디스크에 두지 못했어요: 어느 단계(`create`·`write`·`rename`)인지와 오류 종류를 로그 한 줄에 남기고
/// 500 `internal`이에요. 경로에는 사진 이름이 들어서 경로는 적지 않아요.
fn save_failed(st: &St, step: &str, e: &io::Error) -> ApiError {
    st.log.line(
        "photo_save",
        &[("step", step.to_string()), ("kind", io_kind(e))],
    );
    ApiError::of(Code::Internal)
}

/// 올라오는 중인 사진의 임시 파일(`<photos_tmp_dir>/<무작위 32자>.part`). 놓으면(`Drop`) 파일을 **먼저 닫고**
/// 지워요(윈도우는 열린 파일을 못 지워요). 이름을 바꾼 뒤에만 풀려요(`persist`). 그래서 400·413·panic·연결
/// 끊김(처리 중인 future가 버려져도) 어느 쪽이든 임시 파일이 남지 않고 DB는 '기다리는 중' 그대로예요.
struct TempPhoto {
    /// 지울 임시 파일. 이름을 바꾼 뒤에는 비어 있어요(지울 것이 없어요).
    path: PathBuf,
    file: Option<File>,
}

impl TempPhoto {
    fn create(dir: &Path) -> io::Result<TempPhoto> {
        fs::create_dir_all(dir)?;
        let path = dir.join(format!("{}.part", ids::new_hex32()));
        let file = File::create_new(&path)?;
        Ok(TempPhoto {
            path,
            file: Some(file),
        })
    }

    fn write(&mut self, data: &[u8]) -> io::Result<()> {
        match self.file.as_mut() {
            Some(file) => file.write_all(data),
            None => Err(io::Error::other("임시 파일이 닫혔어요")),
        }
    }

    /// 디스크에 내리고(`sync_all`) 닫은 뒤 `to`로 이름을 바꿔요. 폴더가 없으면 만들고, 남아 있던 같은 이름 파일은
    /// 덮어요(윈도우에서도). 실패하면 임시 파일은 `Drop`이 지워요.
    fn persist(mut self, to: &Path) -> io::Result<()> {
        if let Some(file) = self.file.take() {
            file.sync_all()?;
        }
        if let Some(dir) = to.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::rename(&self.path, to)?;
        self.path = PathBuf::new();
        Ok(())
    }
}

impl Drop for TempPhoto {
    fn drop(&mut self) {
        drop(self.file.take());
        if !self.path.as_os_str().is_empty() {
            let _ = fs::remove_file(&self.path);
        }
    }
}
