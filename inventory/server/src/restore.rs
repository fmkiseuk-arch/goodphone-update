//! 되살리기(설계 11-4, 약속 4-7, 계획 3a Task 6): 입구(드라이브)나 PC 폴더의 백업을 받아 `<D>/restore/staged/`에
//! 맞춰 두고(`pending.json`), 서버를 다시 켤 때 듣기 전에 DB·사진을 바꿔 넣어요.
//!
//! 서버가 듣는 동안의 되살리기는 `restore/download/`·`restore/staged/`·`restore/pending.json`만 써요. 올리는 중인
//! 사진(`photos/tmp`)과 DB는 다시 켤 때(`apply_pending` → `Db::open` → 사진 맞춰 보기)만 바뀌어요. 이 파일의 어떤
//! 함수도 사진 맞춰 보기(`photos::reconcile`)를 부르지 않아요. 관리자 비밀번호는 어디에도 남기지 않아요.

use crate::backup::{self, delta, photos as bundles, BackupErr, Manifest};
use crate::config::{write_whole_file, ServerConfig};
use crate::db::schema::{self, SCHEMA_VERSION};
use crate::db::settings;
use crate::db::DbOpenError;
use crate::door::CallClass;
use crate::error::{ApiError, Code};
use crate::ids;
use crate::ops::{self, EXIT_RESTART};
use crate::photos::path_of;
use crate::slip::store::{last_seq, skip_shown};
use crate::St;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use flate2::read::GzDecoder;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, PoisonError};
use std::time::Duration;

/// 풀린 DB가 이보다 크면 `too_large`(2GB).
pub const RESTORE_DB_MAX: u64 = 2_147_483_648;
/// `stage_from_folder`가 받은 폴더 아래로 내려가 찾는 깊이(받은 폴더 자신이 0).
pub const FOLDER_DEPTH: usize = 4;
/// 맞춘 뒤 서버를 멈추기까지(화면이 `staged`를 볼 틈).
const EXIT_AFTER: Duration = Duration::from_secs(2);
/// 되살린 기록(`local_kv`): `{"backup_at", "at"}`. 폴더에서 되살렸으면 `at`이 PC 시계라는 표시가 더 있어요.
const RESTORED_KEY: &str = "ops_restored";
const RESTORED_PC_CLOCK: &str = "pc_clock";
/// 서버 DB 파일과 그 곁 파일.
const DB_FILES: [&str; 3] = [
    "goodphone.sqlite",
    "goodphone.sqlite-wal",
    "goodphone.sqlite-shm",
];

/// 되살리기의 진행(`idle`·`running`·`staged`·`failed`). `done`/`total`은 받은 조각 수/모든 백업의 조각 수예요.
/// `photos_skipped`는 끝내 못 받아 건너뛴 사진 묶음 수예요(되살리기는 계속해요).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Progress {
    pub state: &'static str,
    pub done: u32,
    pub total: u32,
    pub error: Option<String>,
    pub photos_skipped: u32,
}

impl Progress {
    pub fn idle() -> Progress {
        Progress {
            state: "idle",
            done: 0,
            total: 0,
            error: None,
            photos_skipped: 0,
        }
    }
}

/// 드라이브 목록에서 고른 것: 판 번호, 전체, (그 전체 위에 더할) 바뀐 줄, 사진 묶음들.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Pick {
    pub epoch: String,
    pub full: String,
    pub delta: Option<String>,
    pub photos: Vec<String>,
}

/// 맞춘 결과: 쓴 마지막 백업의 이름·만든 때, 맞춘 사진 수, 온전하지 않아 건너뛴 사진 폴더 이름들(폴더에서
/// 되살릴 때만. 입구로 되살릴 때는 진행의 `photos_skipped`에 수를 남겨요), 온전하지 않아 건너뛴 더 새 전체 백업
/// 폴더 가운데 가장 새 것의 이름(폴더에서 되살릴 때만. 점검 MFLOWOPS-5), 받았지만 그 전체 위에 더할 수 없어 쓰지 않은
/// 바뀐 줄의 이름(`delta_fits`, 점검 OPSSAFE-1).
#[derive(Clone, Debug, PartialEq)]
pub struct Staged {
    pub backup_id: String,
    pub backup_at: i64,
    pub photos: usize,
    pub photos_skipped: Vec<String>,
    pub skipped_newer_full: Option<String>,
    pub delta_skipped: Option<String>,
}

/// 되살리기의 실패 코드: `bad_hash`·`parts_missing`·`bad_manifest`·`bad_gzip`·`integrity`·`schema_newer`·
/// `delta_shape`·`delta_conflict`·`no_full`·`too_large`·`door:<코드>`·`io`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RestoreErr {
    Code(String),
}

impl RestoreErr {
    fn code(c: &str) -> RestoreErr {
        RestoreErr::Code(c.to_string())
    }

    pub fn as_str(&self) -> &str {
        match self {
            RestoreErr::Code(c) => c,
        }
    }
}

impl From<BackupErr> for RestoreErr {
    fn from(e: BackupErr) -> RestoreErr {
        match e {
            BackupErr::Door(code) => RestoreErr::Code(format!("door:{code}")),
            other => RestoreErr::Code(other.code()),
        }
    }
}

impl From<io::Error> for RestoreErr {
    fn from(_: io::Error) -> RestoreErr {
        RestoreErr::code("io")
    }
}

/// 맞추는 DB(`restored.sqlite`)를 읽거나 쓰지 못함 → `integrity`.
impl From<rusqlite::Error> for RestoreErr {
    fn from(_: rusqlite::Error) -> RestoreErr {
        RestoreErr::code("integrity")
    }
}

/// 고를 전체의 자리(이름이 늦은 것부터 늘어놓은 `chg_max`들에서): 바뀜 번호가 가장 큰 것. 같거나 맨 앞의 번호를 모르면
/// 맨 앞(이름이 가장 뒤)이에요. 이름은 그때의 시계로 지어서, 시계가 앞섰던 날의 전체가 늘 맨 앞에 와요. 바뀜 번호는 한
/// 판 번호 안에서 늘기만 하니 그것으로 가장 새 것을 골라요(점검 OPSSAFE-1). `setup.js`의 `newestFull`과 같아요.
fn newest_full(chg: &[Option<i64>]) -> usize {
    let mut best = 0;
    for (i, at) in chg.iter().enumerate() {
        if matches!((chg[best], at), (Some(top), Some(at)) if *at > top) {
            best = i;
        }
    }
    best
}

/// 바뀐 줄을 고른 전체(이름, `chg_max`)에 더해 볼 만한지, 묶음 속을 보기 전에(점검 OPSSAFE-1): 바탕이 그 전체이거나,
/// 바뀐 줄이 그 전체보다 새것이면서(`chg_max`) 바탕은 그 전체보다 새것이 아닐 때예요. 바탕의 번호를 모르면(목록에
/// 없음) 일단 받아서 묶음을 푼 뒤 `delta_fits`로 정확히 봐요. 번호가 없는 옛 백업은 바탕이 같을 때만이에요. 같은 판
/// 번호의 것만 물어요. `setup.js`의 `deltaUsable`과 같아요.
fn delta_usable(
    (full_id, full_chg): (&str, Option<i64>),
    delta_chg: Option<i64>,
    base_id: Option<&str>,
    base_chg: Option<i64>,
) -> bool {
    if base_id == Some(full_id) {
        return true;
    }
    match (full_chg, delta_chg) {
        (Some(full), Some(delta)) => delta > full && base_chg.is_none_or(|base| base <= full),
        _ => false,
    }
}

/// 푼 바뀐 줄 묶음을 이 전체 위에 더해도 되는지(점검 OPSSAFE-1). 묶음에는 `from_chg`보다 뒤에 바뀐 줄이 모두 들어
/// 있어요. 그래서 같은 판 번호이고 `from_chg <= 전체의 chg_max < 묶음의 chg_max`면, 바탕이 다른 전체여도 더한 것이
/// 묶음을 만든 때의 자료와 같아요. `from_chg`가 더 크면 그 사이에 바뀐 줄이 어디에도 없어서 더하지 않아요.
fn delta_fits(full: &Manifest, delta: &Manifest, bundle: &Value) -> bool {
    if delta.base_backup_id.as_deref() == Some(full.backup_id.as_str()) {
        return true;
    }
    let (Some(full_chg), Some(from), Some(top)) = (
        full.chg_max,
        bundle["from_chg"].as_i64(),
        bundle["chg_max"].as_i64(),
    ) else {
        return false;
    };
    delta.epoch == full.epoch && from <= full_chg && top > full_chg
}

/// 받은 바뀐 줄 파일을 풀어 읽어요.
fn read_bundle(path: &Path) -> Result<Value, RestoreErr> {
    let bytes = backup::gunzip(&fs::read(path)?, RESTORE_DB_MAX as usize)?;
    serde_json::from_slice(&bytes).map_err(|_| RestoreErr::code("delta_shape"))
}

/// 입구의 `backup_list` 답에서 고르기: 판 번호 = 준 것(목록에 없으면 `None`), 없으면 `current_epoch`(목록에 없으면
/// 맨 앞), 그것도 없으면 `epochs[0]`. 전체는 그 판 번호의 `fulls` 가운데 가장 새 것(`newest_full`. 없으면 `None`).
/// 바뀐 줄은 그 판 번호의 `delta`가 그 전체에 더해 볼 만할 때만(`delta_usable`). 사진 묶음은 목록의 모두.
pub fn pick_from_list(list: &Value, epoch: Option<&str>) -> Option<Pick> {
    let epochs = list.get("epochs")?.as_array()?;
    let by_epoch = |e: &str| epochs.iter().find(|g| g["epoch"].as_str() == Some(e));
    let group = match epoch {
        Some(e) => by_epoch(e)?,
        None => list
            .get("current_epoch")
            .and_then(Value::as_str)
            .and_then(by_epoch)
            .or_else(|| epochs.first())?,
    };
    let epoch = group["epoch"].as_str()?.to_string();
    let fulls = group["fulls"].as_array()?;
    let chg: Vec<Option<i64>> = fulls.iter().map(|f| f["chg_max"].as_i64()).collect();
    let at = newest_full(&chg);
    let full = fulls.get(at)?["backup_id"].as_str()?.to_string();
    let delta = group
        .get("delta")
        .filter(|d| {
            let base = d["base_backup_id"].as_str();
            let base_chg = fulls
                .iter()
                .find(|f| base.is_some() && f["backup_id"].as_str() == base)
                .and_then(|f| f["chg_max"].as_i64());
            delta_usable((&full, chg[at]), d["chg_max"].as_i64(), base, base_chg)
        })
        .and_then(|d| d["backup_id"].as_str())
        .map(str::to_string);
    let photos = list
        .get("photos")
        .and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .filter_map(|r| r["backup_id"].as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    Some(Pick {
        epoch,
        full,
        delta,
        photos,
    })
}

/// `<D>/restore/download`(백업마다 조각을 이은 파일 하나 `<backup_id>.bin`).
pub fn download_dir(cfg: &ServerConfig) -> PathBuf {
    cfg.restore_dir().join("download")
}

/// `<D>/restore/staged`(맞춰 둔 `restored.sqlite`와 `photos/`).
fn staged_dir(cfg: &ServerConfig) -> PathBuf {
    cfg.restore_dir().join("staged")
}

/// `<D>/restore/pending.json`(이 파일이 있어야 맞춘 것이에요).
fn pending_file(cfg: &ServerConfig) -> PathBuf {
    cfg.restore_dir().join("pending.json")
}

/// 폴더를 지워요(없으면 그만).
fn remove_dir(dir: &Path) -> io::Result<()> {
    match fs::remove_dir_all(dir) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 파일을 지워요(없으면 그만).
fn remove_file(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 받는 폴더를 비워요(켤 때·되살리기를 시작할 때·맞춘 뒤).
pub fn clear_download_dir(cfg: &ServerConfig) -> io::Result<()> {
    remove_dir(&download_dir(cfg))
}

/// `<D>/restore/pending-held.json`(메뉴 3이 바꿀지 묻는 동안 `pending.json`을 옮겨 두는 곳. 켤 때 바꿔 넣지 않고,
/// 창을 닫아 남았으면 지워요: `clear_held`).
fn held_file(cfg: &ServerConfig) -> PathBuf {
    cfg.restore_dir().join("pending-held.json")
}

/// 메뉴 3이 맞춘 뒤 바꿀지 묻는 동안 `pending.json`을 옆으로 옮겨 둬요. 그 사이 창을 닫거나 서비스가 다시 켜져도
/// 바꿔 넣지 않게요(점검 A5-setup-3).
pub fn hold_staged(cfg: &ServerConfig) -> io::Result<()> {
    fs::rename(pending_file(cfg), held_file(cfg))
}

/// y를 받으면 옮겨 둔 것을 `pending.json`으로 되돌려요(다음 켤 때 바꿔 넣어요).
pub fn release_staged(cfg: &ServerConfig) -> io::Result<()> {
    fs::rename(held_file(cfg), pending_file(cfg))
}

/// 메뉴 3에서 y가 아니면 맞춘 것을 지워요: `pending.json`을 먼저 지우고(실패하면 `Err`. 그대로면 켤 때 바꿔 넣어요),
/// 옮겨 둔 것·`staged/`·받는 폴더는 남아도 바꿔 넣지 않으니 되는 데까지 지워요.
pub fn discard_staged(cfg: &ServerConfig) -> io::Result<()> {
    remove_file(&pending_file(cfg))?;
    let _ = remove_file(&held_file(cfg));
    let _ = remove_dir(&staged_dir(cfg));
    let _ = clear_download_dir(cfg);
    Ok(())
}

/// 켤 때: 메뉴 3이 묻다 만 것(`pending-held.json`만 있고 `pending.json`은 없음, 창을 닫은 때)이 남았으면 맞춘 것
/// (`staged/`)과 그 파일을 지워요(백업 크기만큼 디스크에 말없이 남지 않게). 그때 아직 묻던 메뉴 3은 y를 받아도
/// 제자리에 두지 못해 '바뀐 것은 없어요'로 끝나요(3차 점검 A5-setup-3 검토 반영).
pub fn clear_held(cfg: &ServerConfig) -> io::Result<()> {
    if !held_file(cfg).exists() || pending_file(cfg).exists() {
        return Ok(());
    }
    // 맞춘 것을 먼저 지워요(못 지우면 `pending-held.json`이 남아 다음 켤 때 다시 해 봐요).
    remove_dir(&staged_dir(cfg))?;
    remove_file(&held_file(cfg))
}

/// 조각을 이어 쓰며 크기·SHA-256을 함께 세요.
struct Joiner {
    file: File,
    hash: Sha256,
    size: u64,
}

impl Joiner {
    fn create(dest: &Path) -> io::Result<Joiner> {
        if let Some(dir) = dest.parent() {
            fs::create_dir_all(dir)?;
        }
        Ok(Joiner {
            file: File::create(dest)?,
            hash: Sha256::new(),
            size: 0,
        })
    }

    /// 조각 하나: 크기·SHA가 목록 파일과 다르면 `bad_hash`.
    fn part(&mut self, p: &backup::PartInfo, bytes: &[u8]) -> Result<(), RestoreErr> {
        if !part_matches(p, bytes) {
            return Err(RestoreErr::code("bad_hash"));
        }
        self.file.write_all(bytes)?;
        self.hash.update(bytes);
        self.size += bytes.len() as u64;
        Ok(())
    }

    /// 다 이은 전체의 크기·SHA를 봐요.
    fn finish(mut self, m: &Manifest) -> Result<(), RestoreErr> {
        self.file.flush()?;
        self.file.sync_all()?;
        if self.size != m.total_size || ids::hex(&self.hash.finalize()) != m.sha256 {
            return Err(RestoreErr::code("bad_hash"));
        }
        Ok(())
    }
}

/// 조각의 크기·SHA-256이 목록 파일과 같은지.
fn part_matches(p: &backup::PartInfo, bytes: &[u8]) -> bool {
    bytes.len() as u64 == p.size && ids::sha256_hex(bytes) == p.sha256
}

/// 입구에서 받기 한 번(목록 파일이나 조각 하나)을 해 보는 횟수(점검 OPS-9). 사이에는
/// `timing.restore_retry_gap`만큼 쉬어요.
const FETCH_TRIES: u32 = 3;

/// 다시 받아 볼 만한 실패인지: 답이 없거나 구글 오류 쪽이 온 것(입구 부르기가 스스로 다시 보내지 않는 것 포함),
/// 입구 안의 잠깐 실패(`internal`), 받은 조각이 깨진 것. 비밀번호·백업 이름 거절처럼 다시 해도 같은 것은 아니에요
/// (관리자 비밀번호 틀림을 되풀이해 잠그지 않게요).
fn worth_retry(e: &RestoreErr) -> bool {
    matches!(
        e.as_str(),
        "bad_hash"
            | "door:unreachable"
            | "door:old_deploy"
            | "door:access_setting"
            | "door:quota"
            | "door:internal"
    )
}

/// 한 번의 되살리기에서 건너뛰어도 되는 사진 묶음 수. 이보다 많이 못 받으면 되살리기가 실패해요.
const PHOTO_SKIP_MAX: usize = 2;

/// `once`를 `FETCH_TRIES`번까지 해 봐요. 다시 받아 볼 만한 실패일 때만 쉬었다가 다시 해요.
async fn with_retry<T, F, Fut>(st: &St, mut once: F) -> Result<T, RestoreErr>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, RestoreErr>>,
{
    let mut tries = 1;
    loop {
        match once().await {
            Err(e) if tries < FETCH_TRIES && worth_retry(&e) => {
                tries += 1;
                tokio::time::sleep(st.cfg.timing.restore_retry_gap).await;
            }
            other => return other,
        }
    }
}

/// 조각 파일 이름 `part-00001`(백업 쪽과 같은 꼴).
fn part_name(seq: u32) -> String {
    format!("part-{seq:05}")
}

/// 진행을 바꿔요.
fn progress(st: &St, f: impl FnOnce(&mut Progress)) {
    f(&mut st
        .core
        .restore
        .lock()
        .unwrap_or_else(PoisonError::into_inner));
}

/// 입구에서 백업 하나를 받아 `dest`에 이어 써요(메모리에 모으지 않아요): `backup_get`(목록 파일) → 조각마다
/// `backup_get`(`seq`) → 조각의 크기·SHA → 이은 전체의 크기·SHA. 틀리면 `bad_hash`이고 `dest`를 지워요. 진행의
/// `total`에 조각 수를 더하고 조각마다 `done`을 올려요. 받기 한 번이 잠깐 안 되면 `FETCH_TRIES`번까지 다시 받아요.
pub async fn fetch_one(
    st: &St,
    admin_pin: &str,
    backup_id: &str,
    dest: &Path,
) -> Result<Manifest, RestoreErr> {
    let result = fetch_into(st, admin_pin, backup_id, dest).await;
    if result.is_err() {
        let _ = remove_file(dest);
    }
    result
}

async fn fetch_into(
    st: &St,
    admin_pin: &str,
    backup_id: &str,
    dest: &Path,
) -> Result<Manifest, RestoreErr> {
    let get = |fields: Value| async move {
        st.door
            .call_without_epoch("backup_get", fields, CallClass::Background)
            .await
            .map_err(|e| RestoreErr::from(backup::door_err(e)))
    };
    let reply = with_retry(st, || {
        get(json!({"admin_pin": admin_pin, "backup_id": backup_id}))
    })
    .await?;
    let m: Manifest = serde_json::from_value(reply["manifest"].clone())
        .map_err(|_| RestoreErr::code("bad_manifest"))?;
    if m.backup_id != backup_id {
        return Err(RestoreErr::code("bad_manifest"));
    }
    progress(st, |p| p.total += m.parts.len() as u32);
    let mut out = Joiner::create(dest)?;
    for p in &m.parts {
        // 조각이 깨져서 온 것도 다시 받아요(파일에는 맞는 조각만 써요).
        let bytes = with_retry(st, || async move {
            let reply =
                get(json!({"admin_pin": admin_pin, "backup_id": backup_id, "seq": p.seq})).await?;
            reply["data"]
                .as_str()
                .and_then(|d| BASE64.decode(d).ok())
                .filter(|bytes| part_matches(p, bytes))
                .ok_or_else(|| RestoreErr::code("bad_hash"))
        })
        .await?;
        out.part(p, &bytes)?;
        progress(st, |pr| pr.done += 1);
    }
    out.finish(&m)?;
    Ok(m)
}

/// PC의 백업 폴더(`manifest.json`·`part-…`)를 `dest` 파일 하나로 이어요. 목록 파일이나 조각이 없으면
/// `parts_missing`, 목록 파일이 깨졌으면 `bad_manifest`, 크기·SHA가 다르면 `bad_hash`이고 `dest`를 지워요.
pub fn join_folder(folder: &Path, dest: &Path) -> Result<Manifest, RestoreErr> {
    let result = join_into(folder, dest);
    if result.is_err() {
        let _ = remove_file(dest);
    }
    result
}

fn join_into(folder: &Path, dest: &Path) -> Result<Manifest, RestoreErr> {
    let m = read_manifest(folder)?;
    let mut out = Joiner::create(dest)?;
    for p in &m.parts {
        let bytes = match fs::read(folder.join(part_name(p.seq))) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return Err(RestoreErr::code("parts_missing"))
            }
            Err(e) => return Err(e.into()),
        };
        out.part(p, &bytes)?;
    }
    out.finish(&m)?;
    Ok(m)
}

/// 폴더의 `manifest.json`.
fn read_manifest(folder: &Path) -> Result<Manifest, RestoreErr> {
    let text = match fs::read_to_string(folder.join("manifest.json")) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Err(RestoreErr::code("parts_missing"))
        }
        Err(e) => return Err(e.into()),
    };
    serde_json::from_str(&text).map_err(|_| RestoreErr::code("bad_manifest"))
}

/// 입구에서 되살리기를 시작해요. 돌고 있으면 409 `bad_state`. 뒤에서 전체 → 바뀐 줄 → 사진 묶음을 받고 맞춘 뒤
/// `staged`로 바꾸고 2초 뒤 서버 멈춤(3)을 불러요. 실패하면 `failed`와 코드를 남겨요.
pub fn start(st: &St, admin_pin: String, pick: Pick) -> Result<(), ApiError> {
    {
        let mut p = st
            .core
            .restore
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if p.state == "running" {
            return Err(ApiError::of(Code::BadState));
        }
        *p = Progress {
            state: "running",
            ..Progress::idle()
        };
    }
    let st = Arc::clone(st);
    tokio::spawn(async move {
        let result = match clear_download_dir(&st.cfg) {
            Ok(()) => from_door(&st, &admin_pin, &pick).await,
            Err(e) => Err(e.into()),
        };
        drop(admin_pin);
        let (outcome, id) = match &result {
            Ok(staged) => ("ok".to_string(), staged.backup_id.clone()),
            Err(e) => (e.as_str().to_string(), pick.full.clone()),
        };
        st.log.line(
            "restore",
            &[
                ("source", "door".to_string()),
                ("id", id),
                ("result", outcome),
            ],
        );
        match result {
            Ok(_) => {
                progress(&st, |p| p.state = "staged");
                tokio::time::sleep(EXIT_AFTER).await;
                st.core.request_exit(EXIT_RESTART);
            }
            Err(e) => {
                let _ = clear_download_dir(&st.cfg);
                progress(&st, |p| {
                    p.state = "failed";
                    p.error = Some(e.as_str().to_string());
                });
            }
        }
    });
    Ok(())
}

/// 고른 것을 모두 받아(`download_dir/<backup_id>.bin`) 맞춰요.
async fn from_door(st: &St, admin_pin: &str, pick: &Pick) -> Result<Staged, RestoreErr> {
    let dir = download_dir(&st.cfg);
    let bin = |id: &str| dir.join(format!("{id}.bin"));
    let full_path = bin(&pick.full);
    let full = fetch_one(st, admin_pin, &pick.full, &full_path).await?;
    let delta = match &pick.delta {
        Some(id) => {
            let path = bin(id);
            Some((fetch_one(st, admin_pin, id, &path).await?, path))
        }
        None => None,
    };
    // 사진 묶음은 끝내 못 받아도(`fetch_one`이 다시 받아 본 뒤) 되살리기를 그만두지 않아요: 그 묶음만 건너뛰고
    // 이름을 로그에, 수를 진행에 남겨요. 폰에 남아 있는 사진은 켠 뒤 `photos::reconcile`이 다시 받아요(점검 OPS-9).
    let mut photo_files = Vec::new();
    // `tried`: 앞에서 해 본 묶음 수(받은 것 + 건너뛴 것).
    for (tried, id) in pick.photos.iter().enumerate() {
        let path = bin(id);
        let (done, total) = {
            let p = st
                .core
                .restore
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            (p.done, p.total)
        };
        match fetch_one(st, admin_pin, id, &path).await {
            Ok(_) => photo_files.push(path),
            // 이미 `PHOTO_SKIP_MAX`개를 건너뛰었으면 연결이 아예 끊긴 것으로 보고 그만둬요(다시 누르면 다 받아요).
            Err(e) if tried - photo_files.len() >= PHOTO_SKIP_MAX => return Err(e),
            Err(e) => {
                st.log.line(
                    "restore_photo_skipped",
                    &[("id", id.clone()), ("code", e.as_str().to_string())],
                );
                // 받다 만 조각 수는 진행에서 빼요.
                progress(st, |p| {
                    p.done = done;
                    p.total = total;
                    p.photos_skipped += 1;
                });
            }
        }
    }
    let cfg = st.cfg.clone();
    let now = st.clock.now_ms();
    let staged = tokio::task::spawn_blocking(move || {
        let keep = current_door(&cfg);
        stage(
            &cfg,
            keep,
            (full, full_path),
            delta,
            photo_files,
            "door",
            now,
        )
    })
    .await
    .map_err(|_| RestoreErr::code("io"))??;
    if let Some(id) = &staged.delta_skipped {
        st.log.line("restore_delta_skipped", &[("id", id.clone())]);
    }
    take_slip_key(st, admin_pin).await;
    Ok(staged)
}

/// 판매 ② 약속 1-6: 맡긴 접수 열쇠를 입구에서 받아 `slip.key`가 없으면 써요. 이 PC에 다른 열쇠가 이미 있으면 맞춰
/// 둔 DB(`restored.sqlite`)의 가장 최근 접수로 견줘요: 있던 열쇠가 맞으면 그대로(`exists`), 맡긴 열쇠만 맞거나 접수가
/// 없으면 있던 것을 `slip.key.bak-<ms>`로 남기고 바꿔요(`replaced`). 못 받아도 되살리기는 계속해요(그동안 안 들어간
/// 접수는 `key_missing`, 관리자가 `POST /pc/api/ledger/key`로 다시 받아요). 로그에는 결과 코드만 남겨요.
async fn take_slip_key(st: &St, admin_pin: &str) {
    use crate::slip::lock;
    let dir = st.cfg.data_dir.clone();
    let decode = |k: &str| -> Option<[u8; 32]> {
        BASE64
            .decode(k.trim())
            .ok()
            .and_then(|b| <[u8; 32]>::try_from(b).ok())
    };
    let db = staged_dir(&st.cfg).join("restored.sqlite");
    let result = match st.door.vault_get(admin_pin).await {
        Ok(keys) => match decode(&keys.k) {
            Some(key) => {
                // 맡긴 열쇠, 그다음 바꿔 맡길 때 밀려난 옛 열쇠들 차례로 되살린 접수에 맞는 첫 열쇠(새 눈 I2).
                let mut cands = vec![key];
                cands.extend(keys.old.iter().filter_map(|k| decode(k)));
                let pick = |had: Option<&[u8; 32]>| {
                    cands.iter().copied().find(|c| vault_wins(&db, had, c))
                };
                match lock::read_key(&dir) {
                    None if !dir.join(lock::KEY_FILE).exists() => {
                        match lock::write_key(&dir, &pick(None).unwrap_or(key)) {
                            Ok(()) => "ok".to_string(),
                            Err(_) => "io".to_string(),
                        }
                    }
                    had => match pick(had.as_ref()) {
                        Some(p) if Some(p) != had => {
                            match lock::replace_key(&dir, &p, st.clock.now_ms()) {
                                Ok(_) => "replaced".to_string(),
                                Err(_) => "io".to_string(),
                            }
                        }
                        _ => "exists".to_string(),
                    },
                }
            }
            None => "bad_vault".to_string(),
        },
        Err(crate::door::DoorErr::Refused { code, .. }) => code,
        Err(crate::door::DoorErr::Down(state)) => state.as_str().to_string(),
    };
    st.log.line("restore_slip_key", &[("result", result)]);
}

/// 맞춰 둔 DB의 접수로 견줘 맡긴 열쇠(`vault`)로 바꿀지: 접수가 없으면 바꿔요(맡긴 것과 같아지게). 있던 열쇠가
/// 가장 최근 접수를 풀면 두고, 아니면 맡긴 열쇠가 풀 때만 바꿔요. DB를 못 읽으면 두어요.
fn vault_wins(db: &Path, had: Option<&[u8; 32]>, vault: &[u8; 32]) -> bool {
    use crate::slip::lock;
    let check = || -> rusqlite::Result<bool> {
        let c = Connection::open_with_flags(
            db,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        if !crate::slip::store::has_any(&c)? {
            return Ok(true);
        }
        if let Some(h) = had {
            if lock::fits(&c, h)? {
                return Ok(false);
            }
        }
        lock::fits(&c, vault)
    };
    check().unwrap_or(false)
}

/// 맞추기(모두 `<D>/restore/staged/` 안): 전체를 흘려 풀어 `restored.sqlite` → 표 버전·`integrity_check` → 지금 판으로
/// 올리기 → 바뀐 줄 더하기(`delta_fits`가 아니면 더하지 않고 `delta_skipped`에 이름만 남겨요) → DB의 `photos`에 있는
/// 사진만 묶음에서 풀기 → 판 번호·운영 값·입구 설정·`ops_restored`·사진 커서 → 받는 폴더 비우기 → 맨 뒤에
/// `pending.json`. 실패하면 맞추던 것과 받은 것을 지워요.
pub fn stage(
    cfg: &ServerConfig,
    keep_door: Option<(String, String)>,
    full: (Manifest, PathBuf),
    delta: Option<(Manifest, PathBuf)>,
    photo_bundles: Vec<PathBuf>,
    source: &str,
    now_ms: i64,
) -> Result<Staged, RestoreErr> {
    // 앞서 맞춘 것이 있으면 먼저 지워요(다시 맞추다 끊긴 반쪽을 켤 때 바꿔 넣지 않게).
    remove_file(&pending_file(cfg))?;
    let result = stage_inner(cfg, keep_door, full, delta, photo_bundles, source, now_ms);
    if result.is_err() {
        let _ = remove_dir(&staged_dir(cfg));
        let _ = clear_download_dir(cfg);
    }
    result
}

fn stage_inner(
    cfg: &ServerConfig,
    keep_door: Option<(String, String)>,
    (full, full_path): (Manifest, PathBuf),
    delta: Option<(Manifest, PathBuf)>,
    photo_bundles: Vec<PathBuf>,
    source: &str,
    now_ms: i64,
) -> Result<Staged, RestoreErr> {
    // ① 폴더를 비우고 만들어요.
    let staged = staged_dir(cfg);
    remove_dir(&staged)?;
    fs::create_dir_all(&staged)?;
    // ② 전체를 흘려 풀어요.
    let db_path = staged.join("restored.sqlite");
    gunzip_to(&full_path, &db_path, RESTORE_DB_MAX)?;
    // ③ 새 연결로 열어 표 버전·온전함을 봐요.
    let mut conn = Connection::open(&db_path)?;
    let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version > SCHEMA_VERSION {
        return Err(RestoreErr::code("schema_newer"));
    }
    integrity(&conn)?;
    // 판 1 전체 위에 판 2 바뀐 줄을 더할 수 있게, 바뀐 줄보다 먼저 지금 판으로 올려요(2단계 설계 11-1).
    prepare_staged(&mut conn)?;
    // ④ 바뀐 줄(그 전체 위에 더해도 되는 것만).
    let mut last = (full.backup_id.clone(), full.created_at);
    let mut delta_skipped = None;
    if let Some((dm, dpath)) = delta {
        let bundle = read_bundle(&dpath)?;
        if delta_fits(&full, &dm, &bundle) {
            delta::apply(&mut conn, &bundle)?;
            last = (dm.backup_id.clone(), dm.created_at);
        } else {
            delta_skipped = Some(dm.backup_id.clone());
        }
        remove_file(&dpath)?;
    }
    // ⑤ 사진: 되살린 DB의 `photos`에 있는 것만, 묶음을 하나씩.
    let known: HashMap<String, Option<i64>> = {
        let mut stmt = conn.prepare("SELECT sha256, received_at FROM photos")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let photo_dir = staged.join("photos");
    let mut put = 0usize;
    let mut cursor: Option<i64> = None;
    for path in &photo_bundles {
        let bytes = fs::read(path)?;
        bundles::unbundle(&bytes, &mut |sha, data| {
            let Some(received_at) = known.get(sha) else {
                return Ok(());
            };
            let dest = photo_dir.join(format!("{sha}.jpg"));
            if !dest.exists() {
                fs::create_dir_all(&photo_dir)?;
                fs::write(&dest, data)?;
                put += 1;
            }
            if let Some(at) = received_at {
                cursor = Some(cursor.map_or(*at, |c| c.max(*at)));
            }
            Ok(())
        })?;
        drop(bytes);
        remove_file(path)?;
    }
    // ⑥ 한 트랜잭션: 새 판 번호(PC 세션이 끝나요), 운영 값·장부 비우기, 입구 설정, 되살림 표시, 사진 커서.
    {
        let tx = conn.transaction()?;
        settings::new_epoch(&tx, now_ms)?;
        // 지금 쓰던 DB가 오늘 보여 준 접수번호도 건너뛰어요(없거나 못 읽으면 되살리는 DB의 것만).
        let shown = open_current(cfg)
            .and_then(|c| last_seq(&c, &crate::clock::kst_date(now_ms)).ok())
            .unwrap_or(0);
        skip_shown(&tx, now_ms, shown)?;
        tx.execute(
            "DELETE FROM local_kv WHERE key LIKE 'ops\\_%' ESCAPE '\\'",
            [],
        )?;
        tx.execute("DELETE FROM backup_runs", [])?;
        if let Some((url, key)) = &keep_door {
            settings::set_json(&tx, "door_url", &json!(url))?;
            settings::set_json(&tx, "door_key", &json!(key))?;
        }
        // 폴더에서 되살릴 때(`설치.cmd` 메뉴 3)는 출퇴근에 닿기 전이라 `now_ms`가 고치지 않은 PC 시계예요. 그렇다고
        // 표시해 두면, 켠 뒤 `fix_restored_stamp`가 고친 시계로 한 번 고쳐 적어요(점검 OPS-12).
        let mut restored = json!({"backup_at": last.1, "at": now_ms});
        if source == "folder" {
            restored[RESTORED_PC_CLOCK] = json!(true);
        }
        ops::kv_set(&tx, RESTORED_KEY, &restored, now_ms)?;
        if let Some(cursor) = cursor {
            ops::kv_set(&tx, "ops_photos_cursor", &json!(cursor), now_ms)?;
        }
        tx.commit()?;
    }
    // ⑦ 파일 하나로 닫고(`-wal` 없이), 받은 것을 지운 뒤 맨 뒤에 `pending.json`.
    conn.pragma_update(None, "journal_mode", "DELETE")?;
    conn.close().map_err(|(_, e)| RestoreErr::from(e))?;
    clear_download_dir(cfg)?;
    let pending = json!({
        "v": 1, "backup_id": last.0, "backup_at": last.1, "staged_at": now_ms, "source": source
    });
    write_whole_file(&pending_file(cfg), &pending.to_string())?;
    Ok(Staged {
        backup_id: last.0,
        backup_at: last.1,
        photos: put,
        photos_skipped: Vec::new(),
        skipped_newer_full: None,
        delta_skipped,
    })
}

/// 폴더에서 되살린 뒤 한 번(점검 OPS-12): '되살린 때'가 PC 시계로 적혀 있고(`pc_clock` 표시) 출퇴근에서 시각을 받아
/// 서버 시계를 고칠 수 있게 됐으면, 고친 지금으로 고쳐 적고 표시를 지워요. PC 시계가 며칠 틀려도 맨 위의 '백업에서
/// 되살렸어요' 줄이 이때부터 72시간 보여요. 표시가 없는 기록(입구로 되살린 것 · 예전 판이 적은 것)과 `backup_at`은
/// 그대로 둬요. 출퇴근에 아직 닿지 못했으면 다음 `hello` 때 다시 봐요.
pub async fn fix_restored_stamp(st: &St) {
    if st.clock.pc_minus_google_ms().is_none() {
        return;
    }
    let marked = st
        .db
        .read(|c| Ok(ops::kv_get(c, RESTORED_KEY)?))
        .await
        .ok()
        .flatten()
        .is_some_and(|r| r[RESTORED_PC_CLOCK] == json!(true));
    if !marked {
        return;
    }
    let now = st.clock.now_ms();
    let fixed = st
        .db
        .write(move |tx| {
            // 그 사이에 바뀌었을 수 있으니 쓰는 차례에서 다시 읽어요.
            let Some(r) = ops::kv_get(tx, RESTORED_KEY)? else {
                return Ok(false);
            };
            let (true, Some(backup_at)) =
                (r[RESTORED_PC_CLOCK] == json!(true), r["backup_at"].as_i64())
            else {
                return Ok(false);
            };
            // 되살릴 때는 PC 시계의 날짜로 접수번호를 건너뛰었어요. 그 날짜가 틀렸으면 고친 날짜로 다시 건너뛰어요.
            let day = crate::clock::kst_date;
            if r["at"].as_i64().map(day) != Some(day(now)) {
                crate::slip::store::skip_seq(tx, now)?;
            }
            ops::kv_set(
                tx,
                RESTORED_KEY,
                &json!({"backup_at": backup_at, "at": now}),
                now,
            )?;
            Ok(true)
        })
        .await;
    if matches!(fixed, Ok(true)) {
        st.log.line("restored_stamp", &[("at", now.to_string())]);
    }
}

/// 이 DB에 적힌 '되살린 때'(`ops_restored.at`). 되살린 적이 없으면 `None`. 설치 화면이 되살리기 전·뒤의 이 값을
/// 견줘서, 달라졌을 때만 '되살렸어요'라고 해요(검토 OPS-3).
pub fn restored_at(conn: &Connection) -> rusqlite::Result<Option<i64>> {
    Ok(ops::kv_get(conn, RESTORED_KEY)?.and_then(|r| r["at"].as_i64()))
}

/// 되살릴 DB를 서버와 같게 맞춰요: 연결 설정(`configure`) 뒤 표를 지금 판으로 올려요. 더 새 판이면 `schema_newer`,
/// 못 올리면 `integrity`예요. 판을 올리면 그 DB에 전체 백업 표시가 남아서 켠 뒤 바로 전체를 받아요.
pub fn prepare_staged(conn: &mut Connection) -> Result<(), RestoreErr> {
    crate::db::configure(conn)?;
    schema::migrate(conn).map_err(|e| match e {
        DbOpenError::SchemaNewer { .. } => RestoreErr::code("schema_newer"),
        _ => RestoreErr::code("integrity"),
    })
}

/// gzip 파일을 흘려 풀어 `dest`에 써요. 풀린 것이 `max`를 넘으면 `too_large`, 깨졌으면 `bad_gzip`.
fn gunzip_to(src: &Path, dest: &Path, max: u64) -> Result<(), RestoreErr> {
    let mut dec = GzDecoder::new(BufReader::new(File::open(src)?));
    let mut out = File::create(dest)?;
    let mut buf = vec![0u8; 1 << 16];
    let mut total = 0u64;
    loop {
        let n = match dec.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(RestoreErr::code("bad_gzip")),
        };
        total += n as u64;
        if total > max {
            return Err(RestoreErr::code("too_large"));
        }
        out.write_all(&buf[..n])?;
    }
    out.sync_all()?;
    Ok(())
}

/// `PRAGMA integrity_check`가 `ok`가 아니면 `integrity`.
fn integrity(conn: &Connection) -> Result<(), RestoreErr> {
    let check: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if check != "ok" {
        return Err(RestoreErr::code("integrity"));
    }
    Ok(())
}

/// 백업 이름의 종류(약속 4-7의 꼴): `db-YYYYMMDD-HHMMSS-<epoch>` → `full`, `delta-<epoch>-A|B` → `delta`,
/// `photos-YYYYMMDD-HHMMSS` → `photos`.
fn backup_kind(name: &str) -> Option<&'static str> {
    let hex32 =
        |s: &str| s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    let stamp = |s: &str| {
        let b = s.as_bytes();
        b.len() == 15 && b[8] == b'-' && b[..8].iter().chain(&b[9..]).all(u8::is_ascii_digit)
    };
    if let Some(rest) = name.strip_prefix("db-") {
        let (s, e) = rest.split_at_checked(15)?;
        return (stamp(s) && e.strip_prefix('-').is_some_and(hex32)).then_some("full");
    }
    if let Some(rest) = name.strip_prefix("delta-") {
        let (e, slot) = rest.split_at_checked(32)?;
        return (hex32(e) && (slot == "-A" || slot == "-B")).then_some("delta");
    }
    let s = name.strip_prefix("photos-")?;
    stamp(s).then_some("photos")
}

/// 전체 백업 이름(`db-YYYYMMDD-HHMMSS-<epoch>`) 속의 판 번호.
fn epoch_in(full_name: &str) -> &str {
    full_name.rsplit('-').next().unwrap_or_default()
}

/// `root` 아래(자신 포함) `FOLDER_DEPTH`까지에서 이름이 백업 이름 꼴이고 `manifest.json`이 있는 폴더들(이름 차례).
/// 백업 폴더 안으로는 더 내려가지 않고, 링크는 따라가지 않아요.
pub fn find_backup_folders(root: &Path) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
        let is_backup = dir
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(backup_kind)
            .is_some();
        if is_backup && dir.join("manifest.json").is_file() {
            out.push(dir.to_path_buf());
            return;
        }
        if depth >= FOLDER_DEPTH {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                walk(&entry.path(), depth + 1, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 0, &mut out);
    out.sort_by(|a, b| a.file_name().cmp(&b.file_name()).then(a.cmp(b)));
    out
}

/// 받은 폴더에서 되살릴 것을 맞춰요: 이름이 가장 늦은 `db-…`의 판 번호에서 가장 새 전체(`newest_full`)부터 이어지는 것
/// 하나, 그 위에 더할 수 있는 `delta-…`(`delta_usable`·`delta_fits`) 가운데 가장 새 것, 모든 `photos-…`. 모두 받는
/// 폴더에 이어 `stage(…, "folder")`. 전체가 없으면 `no_full`.
pub fn stage_from_folder(
    cfg: &ServerConfig,
    folder: &Path,
    now_ms: i64,
) -> Result<Staged, RestoreErr> {
    let result = from_folder(cfg, folder, now_ms);
    if result.is_err() {
        let _ = clear_download_dir(cfg);
    }
    result
}

fn from_folder(cfg: &ServerConfig, folder: &Path, now_ms: i64) -> Result<Staged, RestoreErr> {
    let found = find_backup_folders(folder);
    let of_kind = |kind: &str| -> Vec<&PathBuf> {
        found
            .iter()
            .filter(|p| p.file_name().and_then(|n| n.to_str()).and_then(backup_kind) == Some(kind))
            .collect()
    };
    let name = |p: &Path| {
        p.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_string()
    };
    clear_download_dir(cfg)?;
    let dl = download_dir(cfg);
    let bin = |p: &Path| dl.join(format!("{}.bin", name(p)));
    // 전체: 이름이 가장 늦은 것의 판 번호에서 바뀜 번호가 가장 큰 것부터 이어지는 첫 것(바뀜 번호는 판 번호마다 따로라
    // 다른 판 번호의 것과는 견주지 않아요). 모두 안 되면 맨 처음(가장 새 것)의 실패. 앞선 것으로 되살리면 건너뛴 가장 새
    // 것의 이름을 남겨요(메뉴 3이 말해요. 점검 MFLOWOPS-5).
    let mut fulls: Vec<(String, Option<i64>, &PathBuf)> = of_kind("full")
        .into_iter()
        .map(|p| (name(p), read_manifest(p).ok().and_then(|m| m.chg_max), p))
        .collect();
    fulls.sort_by(|a, b| b.0.cmp(&a.0));
    let known: HashMap<String, i64> = fulls
        .iter()
        .filter_map(|(n, chg, _)| Some((n.clone(), (*chg)?)))
        .collect();
    let base_chg = |m: &Manifest| known.get(m.base_backup_id.as_deref()?).copied();
    let mut full = None;
    let mut first_err = None;
    let mut skipped_full = None;
    while let Some((front, _, _)) = fulls.first() {
        let epoch = epoch_in(front).to_string();
        let same: Vec<usize> = (0..fulls.len())
            .filter(|i| epoch_in(&fulls[*i].0) == epoch)
            .collect();
        let chg: Vec<Option<i64>> = same.iter().map(|i| fulls[*i].1).collect();
        let (id, _, p) = fulls.remove(same[newest_full(&chg)]);
        let dest = bin(p);
        match join_folder(p, &dest) {
            Ok(m) => {
                full = Some((m, dest));
                break;
            }
            Err(e) => {
                first_err.get_or_insert(e);
                skipped_full.get_or_insert(id);
            }
        }
    }
    let Some(full) = full else {
        return Err(first_err.unwrap_or_else(|| RestoreErr::code("no_full")));
    };
    // 바뀐 줄: 그 전체 위에 더할 수 있는 것 가운데 가장 새 것(바뀜 번호, 그다음 만든 때). 묶음 속까지 보고 골라서, 쓸 수
    // 없는 더 새 것이 쓸 수 있는 것을 가리지 않아요(점검 OPSSAFE-1).
    let full_id = full.0.backup_id.as_str();
    let mut deltas: Vec<(Manifest, &PathBuf)> = of_kind("delta")
        .into_iter()
        .filter_map(|p| Some((read_manifest(p).ok()?, p)))
        .filter(|(m, _)| {
            let (base, of) = (m.base_backup_id.as_deref(), (full_id, full.0.chg_max));
            m.epoch == full.0.epoch && delta_usable(of, m.chg_max, base, base_chg(m))
        })
        .collect();
    deltas.sort_by_key(|(m, _)| std::cmp::Reverse((m.chg_max, m.created_at)));
    let mut delta = None;
    for (m, p) in deltas {
        let dest = bin(p);
        match join_folder(p, &dest) {
            Ok(dm) if delta_fits(&full.0, &dm, &read_bundle(&dest)?) => {
                delta = Some((dm, dest));
                break;
            }
            Ok(_) => remove_file(&dest)?,
            // 온전하지 않아 묶음 속을 못 보는데, 바탕이 이름으로 더 새 전체이고 그 번호도 모르면(폴더가 없거나 목록
            // 파일이 깨짐) 어차피 못 쓰는 것이라 넘어가요(메뉴 3이 그 전체 폴더를 말해요). 그 밖에는 쓸 것이 깨진
            // 것이라 멈춰요.
            Err(_) if m.base_backup_id.as_deref() > Some(full_id) && base_chg(&m).is_none() => {}
            Err(e) => return Err(e),
        }
    }
    // 사진 폴더는 입구로 되살릴 때처럼 `PHOTO_SKIP_MAX`개까지 온전하지 않아도(조각이 빠지거나 깨짐) 그 폴더만
    // 건너뛰고 이름을 남겨요. 자료(전체·바뀐 줄) 폴더의 실패는 그대로 멈춰요(점검 MFLOWOPS-4).
    let mut photo_files = Vec::new();
    let mut skipped = Vec::new();
    for p in of_kind("photos") {
        let dest = bin(p);
        match join_folder(p, &dest) {
            Ok(_) => photo_files.push(dest),
            Err(e) if skipped.len() >= PHOTO_SKIP_MAX => return Err(e),
            Err(_) => skipped.push(name(p)),
        }
    }
    let mut staged = stage(
        cfg,
        current_door(cfg),
        full,
        delta,
        photo_files,
        "folder",
        now_ms,
    )?;
    staged.photos_skipped = skipped;
    staged.skipped_newer_full = skipped_full;
    Ok(staged)
}

/// 폴더로 되살릴 때 쓰지 못한 바뀐 줄 폴더(`delta-…`)가 어떤 것이었는지(검토 OPS-4). 전체뿐으로 끝났을 때 `설치.cmd`
/// 메뉴 3이 하는 말이 이것에 따라 달라요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DeltaLeft {
    /// 바뀐 줄 폴더가 하나도 없었어요.
    Nothing,
    /// 있었지만 모두 고른 전체보다 앞선 것이에요(고른 전체 뒤에 백업된 바뀐 줄이 없어요).
    Older,
    /// 목록 파일(`manifest.json`)을 읽지 못한 것이 있어요.
    Unreadable,
    /// 고른 전체보다 새것인데 그 뒤에서 시작해서(더 새 전체 = 이 이름의 것) 더하지 못한 것이 있어요. 그 전체 폴더가
    /// 빠졌거나 온전하지 않아요.
    Newer(String),
}

/// `folder`의 바뀐 줄 폴더 가운데 고른 전체(`full_id`)에 더하지 못한 것을 봐요. 더 새 것 → 못 읽은 것 → 앞선 것 차례로
/// 하나만 말해요. 앞선 것인지는 바뀜 번호로 봐요(바뀐 줄의 `chg_max`가 전체의 것보다 크지 않으면. 점검 OPSSAFE-1:
/// 바탕의 이름으로 짐작하면 더 새 바뀐 줄을 두고 '다시 할 것은 없어요'라고 했어요). 판 번호가 다르거나 번호가 없는 옛
/// 백업은 전체의 이름 차례로 봐요. 더 새 것이 여럿이면 바뀜 번호가 가장 큰 것의 바탕을 말해요.
pub fn deltas_left(folder: &Path, full_id: &str) -> DeltaLeft {
    let name_of = |p: &Path| p.file_name().and_then(|n| n.to_str()).map(str::to_string);
    let found = find_backup_folders(folder);
    let full = found
        .iter()
        .find(|p| name_of(p).as_deref() == Some(full_id))
        .and_then(|p| read_manifest(p).ok());
    let (mut newer, mut unreadable, mut older) = (None::<(i64, String)>, false, false);
    for p in &found {
        if name_of(p).as_deref().and_then(backup_kind) != Some("delta") {
            continue;
        }
        let Some((m, base)) = read_manifest(p)
            .ok()
            .and_then(|m| m.base_backup_id.clone().map(|base| (m, base)))
            .filter(|(_, base)| backup_kind(base) == Some("full"))
        else {
            unreadable = true;
            continue;
        };
        // 고른 전체의 것은 쓴 것이에요.
        if base == full_id {
            continue;
        }
        let numbers = full
            .as_ref()
            .filter(|f| f.epoch == m.epoch)
            .and_then(|f| Some((m.chg_max?, f.chg_max?)));
        let (ahead, chg) = match numbers {
            Some((delta, full)) => (delta > full, delta),
            None => (base.as_str() > full_id, i64::MIN),
        };
        if ahead {
            newer = newer.max(Some((chg, base)));
        } else {
            older = true;
        }
    }
    match newer {
        Some((_, base)) => DeltaLeft::Newer(base),
        None if unreadable => DeltaLeft::Unreadable,
        None if older => DeltaLeft::Older,
        None => DeltaLeft::Nothing,
    }
}

/// 지금 DB를 읽기 전용으로 열어요(없거나 못 열면 `None`).
fn open_current(cfg: &ServerConfig) -> Option<Connection> {
    let path = cfg.db_path();
    if !path.is_file() {
        return None;
    }
    Connection::open_with_flags(
        &path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()
}

/// 지금 DB의 `door_url`·`door_key`(둘 다 글일 때만). DB를 읽기 전용으로 열어요(없으면 `None`).
pub fn current_door(cfg: &ServerConfig) -> Option<(String, String)> {
    let conn = open_current(cfg)?;
    let text = |key: &str| {
        settings::get_json(&conn, key)
            .ok()
            .flatten()
            .and_then(|v| v.as_str().map(str::to_string))
    };
    Some((text("door_url")?, text("door_key")?))
}

/// 켤 때 바꿔 넣은 결과.
#[derive(Debug, PartialEq)]
pub enum Applied {
    /// `pending.json`이 없었어요.
    Nothing,
    /// `pending.json`은 있었고 DB는 이미 옮겨져 있었어요(앞서 옮기다 꺼짐). 사진·정리만 했어요.
    Resumed,
    /// 맞춘 DB를 제자리로 옮겼어요. 옛 DB 파일들은 `before`에 있어요.
    Applied { before: PathBuf },
}

/// 켤 때(`Db::open` 앞): `pending.json`이 있으면 맞춘 DB를 제자리로(옛 것은 `db/before-restore-<때>/`로), 맞춘
/// 사진을 `path_of` 자리로(없을 때만) 옮기고 `staged/`를 지운 뒤 맨 뒤에 `pending.json`을 지워요. 있는지 보고
/// 하니까 중간에 꺼져도 다시 켜면 남은 것부터 해요(옛 DB는 앞 번에 옮기던 폴더에 이어서). 실패하면 `Err(<코드>)`이고 `pending.json`은 남아요. 끝에 DB
/// 파일이 없으면 `pending.json`을 남겨요(부르는 쪽이 `restore_db_missing`으로 켜지 않고, 다음 켤 때도 빈 DB를
/// 만들지 않게).
pub fn apply_pending(cfg: &ServerConfig, now_ms: i64) -> Result<Applied, String> {
    let pending = pending_file(cfg);
    match fs::metadata(&pending) {
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Applied::Nothing),
        Err(_) => return Err("pending_read".to_string()),
    }
    let staged = staged_dir(cfg);
    let restored = staged.join("restored.sqlite");
    let db_path = cfg.db_path();
    let db_dir = db_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| cfg.data_dir.join("db"));
    let mut before = None;
    if restored.is_file() {
        // 앞 번에 옛 DB를 옮기고 맞춘 DB를 놓기 전에 꺼졌으면(제자리에 DB가 없고 앞 폴더에 있어요) 그 폴더에 이어서 옮겨요.
        // 새 빈 폴더를 `before`로 주면 맞춘 DB가 열리지 않을 때 되돌릴 옛 DB가 없어 빈 DB로 켜져요(최종 점검 CRASH-4).
        let cut = if db_path.exists() {
            None
        } else {
            last_before(&db_dir)
        };
        let dir = cut.unwrap_or_else(|| {
            db_dir.join(format!("before-restore-{}", ops::kst_stamp(now_ms)))
        });
        fs::create_dir_all(&dir).map_err(|_| "before_dir".to_string())?;
        move_db_files(&db_dir, &dir).map_err(|_| "db_move".to_string())?;
        fs::rename(&restored, &db_path).map_err(|_| "db_move".to_string())?;
        before = Some(dir);
    }
    move_photos(cfg, &staged.join("photos")).map_err(|_| "photo_move".to_string())?;
    remove_dir(&staged).map_err(|_| "staged_clear".to_string())?;
    if db_path.is_file() {
        remove_file(&pending).map_err(|_| "pending_clear".to_string())?;
    }
    Ok(match before {
        Some(before) => Applied::Applied { before },
        None => Applied::Resumed,
    })
}

/// `db_dir`의 `before-restore-<때>/` 가운데 DB가 든 가장 새 것(이름의 때 차례).
fn last_before(db_dir: &Path) -> Option<PathBuf> {
    fs::read_dir(db_dir)
        .ok()?
        .flatten()
        .filter(|e| {
            let name = e.file_name();
            name.to_str()
                .is_some_and(|n| n.starts_with("before-restore-"))
        })
        .map(|e| e.path())
        .filter(|p| p.join(DB_FILES[0]).is_file())
        .max()
}

/// `from`의 서버 DB 파일들(있는 것만)을 `to`로 옮겨요.
fn move_db_files(from: &Path, to: &Path) -> io::Result<()> {
    for name in DB_FILES {
        let src = from.join(name);
        if src.exists() {
            fs::rename(&src, to.join(name))?;
        }
    }
    Ok(())
}

/// 맞춘 사진(`<sha>.jpg`)을 `path_of` 자리로 옮겨요(이미 있으면 그대로 둬요).
fn move_photos(cfg: &ServerConfig, dir: &Path) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let Some(sha) = name
            .to_str()
            .and_then(|n| n.strip_suffix(".jpg"))
            .filter(|s| ids::is_sha256_hex(s))
        else {
            continue;
        };
        let dest = path_of(cfg, sha);
        if dest.exists() {
            continue;
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(entry.path(), &dest)?;
    }
    Ok(())
}

/// 바꿔 넣은 DB가 열리지 않을 때: 그 DB 파일들을 `db/restore-failed-<때>/`로, `before`의 옛 파일들을 제자리로 →
/// 옮긴 폴더.
pub fn undo_apply(cfg: &ServerConfig, before: &Path, now_ms: i64) -> io::Result<PathBuf> {
    let db_path = cfg.db_path();
    let db_dir = db_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| cfg.data_dir.join("db"));
    let failed = db_dir.join(format!("restore-failed-{}", ops::kst_stamp(now_ms)));
    fs::create_dir_all(&failed)?;
    move_db_files(&db_dir, &failed)?;
    move_db_files(before, &db_dir)?;
    Ok(failed)
}

/// 데이터 폴더의 `db/restore-failed-…` 폴더 이름들(이름 차례). `undo_apply`가 만든 것이에요. `설치.cmd` 메뉴 3이
/// 서비스를 다시 켜기 전·뒤에 불러서, 새로 생겼으면 바꿔 넣은 자료가 열리지 않은 것으로 알아요.
pub fn failed_dirs(cfg: &ServerConfig) -> Vec<String> {
    let db_path = cfg.db_path();
    let db_dir = db_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| cfg.data_dir.join("db"));
    let Ok(entries) = fs::read_dir(db_dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with("restore-failed-"))
        .collect();
    names.sort();
    names
}
