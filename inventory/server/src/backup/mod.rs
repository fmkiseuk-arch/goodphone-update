//! 백업(계획 3a, 약속 4-7): 백업 이름, 목록 파일(`manifest`), 4MB 조각, gzip, PC 안 사본, 입구에 올리기, 장부
//! (`backup_runs`). 매일 전체는 `full`, 10분 바뀐 줄은 `delta`, 사진 묶음은 `photos`예요.

pub mod delta;
pub mod full;
pub mod photos;

use crate::clock;
use crate::db::schema::SCHEMA_VERSION;
use crate::door::{CallClass, DoorErr};
use crate::ids;
use crate::ops::PART_MAX;
use crate::St;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fmt;
use std::fs;
use std::io::{self, Read, Write};
use std::path::Path;

/// 목록 파일의 조각 한 줄.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PartInfo {
    pub seq: u32,
    pub size: u64,
    pub sha256: String,
}

/// 목록 파일(약속 4-7의 열세 칸). 이 차례로 JSON이 돼요.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub v: u32,
    pub kind: String,
    pub backup_id: String,
    pub epoch: String,
    pub server: String,
    pub server_version: String,
    pub schema_version: u32,
    pub created_at: i64,
    pub chg_max: Option<i64>,
    pub base_backup_id: Option<String>,
    pub parts: Vec<PartInfo>,
    pub total_size: u64,
    pub sha256: String,
}

/// 백업의 실패. `Door`는 입구의 거절 코드나 연결 상태 글, `Io`는 I/O 오류의 종류, `Bad`는 이 꾸러미의 코드예요.
pub enum BackupErr {
    Door(String),
    Io(String),
    Bad(&'static str),
}

impl BackupErr {
    /// 장부의 `error_code`·로그에 쓰는 코드.
    pub fn code(&self) -> String {
        match self {
            BackupErr::Door(code) => code.clone(),
            BackupErr::Io(_) => "io".to_string(),
            BackupErr::Bad(code) => (*code).to_string(),
        }
    }
}

impl fmt::Debug for BackupErr {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BackupErr::Io(kind) => write!(f, "Io({kind})"),
            other => write!(f, "{}", other.code()),
        }
    }
}

impl From<io::Error> for BackupErr {
    fn from(e: io::Error) -> BackupErr {
        BackupErr::Io(crate::log::io_kind(&e))
    }
}

impl From<rusqlite::Error> for BackupErr {
    fn from(_: rusqlite::Error) -> BackupErr {
        BackupErr::Bad("db")
    }
}

impl From<crate::error::ApiError> for BackupErr {
    fn from(_: crate::error::ApiError) -> BackupErr {
        BackupErr::Bad("db")
    }
}

/// 입구 부르기의 실패 → `Door(거절 코드 또는 연결 상태)`.
pub fn door_err(e: DoorErr) -> BackupErr {
    match e {
        DoorErr::Refused { code, .. } => BackupErr::Door(code),
        DoorErr::Down(state) => BackupErr::Door(state.as_str().to_string()),
    }
}

/// `db-<YYYYMMDD-HHMMSS>-<epoch>`(한국 시각).
pub fn full_id(now_ms: i64, epoch: &str) -> String {
    format!("db-{}-{epoch}", crate::ops::kst_stamp(now_ms))
}

/// `delta-<epoch>-A`·`delta-<epoch>-B`.
pub fn delta_id(epoch: &str, slot: char) -> String {
    format!("delta-{epoch}-{slot}")
}

/// `photos-<YYYYMMDD-HHMMSS>`(한국 시각).
pub fn photos_id(now_ms: i64) -> String {
    format!("photos-{}", crate::ops::kst_stamp(now_ms))
}

/// gzip(가장 작게).
pub fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut enc = GzEncoder::new(Vec::new(), Compression::best());
    // `Vec`에 쓰는 것이라 실패하지 않아요.
    let _ = enc.write_all(bytes);
    enc.finish().unwrap_or_default()
}

/// gzip 풀기. 풀린 것이 `max`바이트를 넘으면 `Bad("too_large")`, 깨졌으면 `Bad("bad_gzip")`.
pub fn gunzip(bytes: &[u8], max: usize) -> Result<Vec<u8>, BackupErr> {
    let mut out = Vec::new();
    GzDecoder::new(bytes)
        .take(max as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|_| BackupErr::Bad("bad_gzip"))?;
    if out.len() > max {
        return Err(BackupErr::Bad("too_large"));
    }
    Ok(out)
}

/// 목록 파일을 만들어요: 지금 판 번호·서버 번호·서버 판·표 버전·지금 때, `PART_MAX`로 자른 조각들, 전체 SHA-256.
pub fn make_manifest(
    st: &St,
    kind: &str,
    backup_id: &str,
    chg_max: Option<i64>,
    base: Option<&str>,
    bytes: &[u8],
) -> Manifest {
    let parts = bytes
        .chunks(PART_MAX)
        .enumerate()
        .map(|(i, chunk)| PartInfo {
            seq: i as u32 + 1,
            size: chunk.len() as u64,
            sha256: ids::sha256_hex(chunk),
        })
        .collect();
    Manifest {
        v: 1,
        kind: kind.to_string(),
        backup_id: backup_id.to_string(),
        epoch: st.settings.epoch(),
        server: st.server_id.clone(),
        server_version: crate::server_version().to_string(),
        schema_version: SCHEMA_VERSION as u32,
        created_at: st.clock.now_ms(),
        chg_max,
        base_backup_id: base.map(str::to_string),
        parts,
        total_size: bytes.len() as u64,
        sha256: ids::sha256_hex(bytes),
    }
}

/// 조각 파일 이름 `part-00001`.
fn part_name(seq: u32) -> String {
    format!("part-{seq:05}")
}

/// PC 안 사본(드라이브와 같은 모양): 폴더를 만들고 조각들과 `manifest.json`을 써요(목록 파일이 맨 뒤).
pub fn write_local(dir: &Path, m: &Manifest, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    // 다 모인 표시(`manifest.json`)를 먼저 지워서, 쓰다 끊겨도 반쯤 쓴 사본을 다 모인 것으로 보지 않아요.
    match fs::remove_file(dir.join("manifest.json")) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    let mut at = 0usize;
    for p in &m.parts {
        let end = at + p.size as usize;
        let chunk = bytes.get(at..end).ok_or_else(|| io::Error::other("조각"))?;
        fs::write(dir.join(part_name(p.seq)), chunk)?;
        at = end;
    }
    let text = serde_json::to_string(m).map_err(io::Error::other)?;
    crate::config::write_whole_file(&dir.join("manifest.json"), &text)
}

/// 올리기에 실패한 그날의 옛 사본을 지워요: 계속 실패하면 30분마다 하나씩 쌓여 디스크가 차요(점검 OPSSAFE-6). 새 사본
/// `id`(전체나 사진 묶음)를 PC에 다 쓴 뒤에만 불러요. 같은 종류 · 같은 판 번호 · 같은 날(이름의 한국 날짜)의 것 가운데
/// 장부에 실패로 적힌 것만 지워요. `id`와 성공한 것 · 끝이 적히지 않은 것 · 다른 날 것은 그대로예요(7일 규칙이 지워요).
/// 사진 묶음은 올렸을 때만 커서가 움직여서 새것이 옛것에 든 사진을 다 담아요(이번에 처음 읽지 못한 사진이 있으면 부르지
/// 않아요. 앞 묶음부터 건너뛰던 사진은 다음 묶음이 다시 넣어 봐요). 못 지워도 백업의 결과는 같아요.
async fn drop_failed_of_day(st: &St, kind: &'static str, id: &str) {
    // `db-YYYYMMDD-`·`photos-YYYYMMDD-`
    let day: String = id.split_inclusive('-').take(2).collect();
    let (me, epoch) = (id.to_string(), st.settings.epoch());
    let failed = st
        .db
        .read(move |c| {
            let mut stmt = c.prepare(
                "SELECT DISTINCT backup_id FROM backup_runs AS r
                 WHERE kind = ?1 AND epoch = ?2 AND backup_id <> ?3
                   AND substr(backup_id, 1, length(?4)) = ?4
                   AND NOT EXISTS (SELECT 1 FROM backup_runs AS o
                                   WHERE o.backup_id = r.backup_id AND o.ok IS NOT 0)",
            )?;
            let ids = stmt.query_map(params![kind, epoch, me, day], |r| r.get::<_, String>(0))?;
            Ok(ids.collect::<rusqlite::Result<Vec<_>>>()?)
        })
        .await
        .unwrap_or_default();
    let dirs: Vec<_> = failed.iter().map(|old| full::local_dir(st, old)).collect();
    let _ = tokio::task::spawn_blocking(move || {
        for dir in dirs {
            let _ = fs::remove_dir_all(dir);
        }
    })
    .await;
}

/// PC 안 사본을 읽어요: `manifest.json` → 조각마다 크기·SHA → 이은 전체의 크기·SHA. 파일이 없으면
/// `Bad("parts_missing")`, 다르면 `Bad("bad_hash")`, 목록 파일이 깨졌으면 `Bad("bad_manifest")`.
pub fn read_folder(dir: &Path) -> Result<(Manifest, Vec<u8>), BackupErr> {
    let text = match fs::read_to_string(dir.join("manifest.json")) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Err(BackupErr::Bad("parts_missing"))
        }
        Err(e) => return Err(e.into()),
    };
    let m: Manifest = serde_json::from_str(&text).map_err(|_| BackupErr::Bad("bad_manifest"))?;
    let mut all = Vec::with_capacity(m.total_size.min(1 << 30) as usize);
    for p in &m.parts {
        let chunk = match fs::read(dir.join(part_name(p.seq))) {
            Ok(chunk) => chunk,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return Err(BackupErr::Bad("parts_missing"))
            }
            Err(e) => return Err(e.into()),
        };
        if chunk.len() as u64 != p.size || ids::sha256_hex(&chunk) != p.sha256 {
            return Err(BackupErr::Bad("bad_hash"));
        }
        all.extend_from_slice(&chunk);
    }
    if all.len() as u64 != m.total_size || ids::sha256_hex(&all) != m.sha256 {
        return Err(BackupErr::Bad("bad_hash"));
    }
    Ok((m, all))
}

/// 입구에 올려요: 조각마다 `backup_part` → `backup_done`(모두 뒤에서, 백업만의 자리와 긴 기한으로. 점검 GASREAL-2 ·
/// OPSSAFE-1). 하나라도 실패하면 거기서 멈춰요(다음 번에 처음부터 해요).
pub async fn upload(st: &St, m: &Manifest, bytes: &[u8]) -> Result<(), BackupErr> {
    let mut at = 0usize;
    for p in &m.parts {
        let end = at + p.size as usize;
        let chunk = bytes.get(at..end).ok_or(BackupErr::Bad("bad_hash"))?;
        at = end;
        let fields = json!({
            "backup_id": m.backup_id, "seq": p.seq, "sha256": p.sha256, "data": BASE64.encode(chunk)
        });
        st.door
            .call("backup_part", fields, CallClass::BackupPart)
            .await
            .map_err(door_err)?;
    }
    let manifest = serde_json::to_value(m).map_err(|_| BackupErr::Bad("bad_manifest"))?;
    st.door
        .call(
            "backup_done",
            json!({"backup_id": m.backup_id, "manifest": manifest}),
            CallClass::BackupDone,
        )
        .await
        .map_err(door_err)?;
    Ok(())
}

/// 장부(`backup_runs`)의 한 줄.
#[derive(Clone, Debug)]
pub struct Run {
    pub run_id: i64,
    pub kind: String,
    pub backup_id: Option<String>,
    pub epoch: String,
    pub slot: Option<String>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub ok: Option<bool>,
    pub chg_max: Option<i64>,
    pub base_backup_id: Option<String>,
}

/// 그 종류·판 번호의 마지막 시도(`ok_only`면 마지막 성공). 장부에 가장 나중에 넣은 줄이에요. 시작한 때로 고르지 않아요:
/// 시계가 앞섰을 때의 줄이 앞날로 남으면 그날이 올 때까지 늘 '마지막'이 돼요(점검 LONGRUN-4 · SRVCORE-2).
pub fn last_run(
    conn: &Connection,
    kind: &str,
    epoch: &str,
    ok_only: bool,
) -> rusqlite::Result<Option<Run>> {
    let sql = format!(
        "SELECT run_id, kind, backup_id, epoch, slot, started_at, finished_at, ok, chg_max, base_backup_id
         FROM backup_runs WHERE kind = ?1 AND epoch = ?2 {}
         ORDER BY run_id DESC LIMIT 1",
        if ok_only { "AND ok = 1" } else { "" }
    );
    conn.query_row(&sql, params![kind, epoch], |r| {
        Ok(Run {
            run_id: r.get(0)?,
            kind: r.get(1)?,
            backup_id: r.get(2)?,
            epoch: r.get(3)?,
            slot: r.get(4)?,
            started_at: r.get(5)?,
            finished_at: r.get(6)?,
            ok: r.get::<_, Option<i64>>(7)?.map(|ok| ok == 1),
            chg_max: r.get(8)?,
            base_backup_id: r.get(9)?,
        })
    })
    .optional()
}

/// 장부에 시작을 적어요 → `run_id`.
pub fn ledger_start(
    tx: &Transaction,
    kind: &str,
    backup_id: &str,
    epoch: &str,
    slot: Option<char>,
    now_ms: i64,
) -> rusqlite::Result<i64> {
    tx.execute(
        "INSERT INTO backup_runs(kind, backup_id, epoch, slot, started_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![kind, backup_id, epoch, slot.map(String::from), now_ms],
    )?;
    Ok(tx.last_insert_rowid())
}

/// 장부에 끝을 적어요. 성공이면 `chg_max`·`base_backup_id`·`parts`·`total_size`·`sha256`·`local_path`
/// (데이터 폴더 안의 `backup/local/<backup_id>`), 실패면 `error_code`.
pub fn ledger_finish(
    tx: &Transaction,
    run_id: i64,
    result: Result<&Manifest, &str>,
    now_ms: i64,
) -> rusqlite::Result<()> {
    match result {
        Ok(m) => tx.execute(
            "UPDATE backup_runs SET finished_at = ?2, ok = 1, error_code = NULL, chg_max = ?3,
                 base_backup_id = ?4, parts = ?5, total_size = ?6, sha256 = ?7, local_path = ?8
             WHERE run_id = ?1",
            params![
                run_id,
                now_ms,
                m.chg_max,
                m.base_backup_id,
                m.parts.len() as i64,
                m.total_size as i64,
                m.sha256,
                local_path(&m.backup_id),
            ],
        )?,
        Err(code) => tx.execute(
            "UPDATE backup_runs SET finished_at = ?2, ok = 0, error_code = ?3 WHERE run_id = ?1",
            params![run_id, now_ms, code],
        )?,
    };
    Ok(())
}

/// PC 안 사본의 자리(데이터 폴더 안, `/`로 나눔): `backup/local/<backup_id>`.
pub fn local_path(backup_id: &str) -> String {
    format!("backup/local/{backup_id}")
}

/// 한국 날짜의 `YYYYMMDD`.
pub(crate) fn kst_day8(ms: i64) -> String {
    clock::kst_date(ms).replace('-', "")
}
