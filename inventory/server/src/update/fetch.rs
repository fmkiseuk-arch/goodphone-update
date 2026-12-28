//! 업데이트 받기(설계 11-3, 계획 3a Task 9): 6시간마다 입구에 새 판을 묻고(`update_info`), 서명이 맞고 지금보다
//! 높은 판만 2MB 조각(`update_part`)으로 `<P>/staging/<판>.exe.gz`에 받아 크기·SHA-256을 확인해요. 풀어서
//! `<P>/staging/<판>/goodphone-server<EXE_SUFFIX>`에 두고 `self-test`가 통과해야 '받아 둠'이에요. 하나라도
//! 틀리면 지금 판 그대로예요(`versions/`·`current`는 시작 프로그램만 바꿔요).

use crate::backup::{full, gunzip};
use crate::door::{CallClass, DoorErr};
use crate::ops::{
    busy, kv_get, kv_set, setup_done_at, UPDATE_CHECK_MS, UPDATE_FIRST_MS, UPDATE_PART_MAX,
};
use crate::update::install::rolled_back_blocks;
use crate::update::{verify_with, Refusal, UpdateManifest};
use crate::{server_version, St};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// 판 폴더 안 exe 이름(+ `EXE_SUFFIX`).
pub const EXE_NAME: &str = "goodphone-server";
/// 풀린 exe의 상한(100MB).
pub const UNZIP_MAX: usize = 104_857_600;
/// `self-test`를 기다리는 가장 긴 시간.
pub const SELF_TEST_TIMEOUT: Duration = Duration::from_secs(60);

/// `local_kv`의 업데이트 키(`{last_check_at, last_result, staged_version}`).
const UPDATE_KEY: &str = "ops_update";
/// 업데이트 오류 코드(상태 파일의 `errors`).
const UPDATE_ERROR: &str = "update_check";
/// `self-test`가 끝났는지 보는 간격.
const SELF_TEST_POLL: Duration = Duration::from_millis(50);

/// 한 번 확인한 결과.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FetchOutcome {
    /// 새 판이 없어요(또는 받지 않는 판이에요).
    NoUpdate,
    /// 이 판을 받아 `self-test`까지 마쳤어요.
    Staged(String),
    /// 받지 않았어요: `"bad_signature"`·`"self_test_failed"`.
    Refused(&'static str),
}

/// `<P>/staging/<판>/goodphone-server<EXE_SUFFIX>`.
pub fn staged_exe(program_dir: &Path, version: &str) -> PathBuf {
    program_dir
        .join("staging")
        .join(version)
        .join(format!("{EXE_NAME}{}", std::env::consts::EXE_SUFFIX))
}

/// `ops_update`(없으면 `null`).
fn read_update(st: &St) -> Value {
    st.db
        .read_sync(|c| Ok(kv_get(c, UPDATE_KEY)?))
        .ok()
        .flatten()
        .unwrap_or(Value::Null)
}

/// 지금 확인할 때인지: 프로그램 폴더 있음 · 설치 끝 · '재고 서버 아님' 아님 · 바쁜 때 아님 · 켠 지 10분 지남 ·
/// 마지막 확인이 없거나 6시간보다 전. 켠 때 · 마지막 확인이 앞날이면(PC 시계가 앞서 있던 때 적은 것) 그날을 기다리지 않아요
/// (최종 점검 LEFT-5).
pub fn check_due(st: &St, now_ms: i64) -> bool {
    if st.cfg.program_dir.is_none()
        || setup_done_at(&st.cfg).is_none()
        || st.mode.not_active()
        || busy(now_ms)
        || (0..UPDATE_FIRST_MS).contains(&(now_ms - st.core.started_at))
    {
        return false;
    }
    match read_update(st)["last_check_at"].as_i64() {
        Some(at) => !(0..UPDATE_CHECK_MS).contains(&(now_ms - at)),
        None => true,
    }
}

/// `ops_update`의 칸을 바꿔요(읽고 고쳐 쓰기를 한 쓰기 트랜잭션에서). 없던 칸은 `null`로 채워요.
async fn change_update(st: &St, now_ms: i64, fields: Value) {
    let result = st
        .db
        .write(move |tx| {
            let mut u = match kv_get(tx, UPDATE_KEY)? {
                Some(Value::Object(m)) => m,
                _ => Map::new(),
            };
            for key in ["last_check_at", "last_result", "staged_version"] {
                u.entry(key).or_insert(Value::Null);
            }
            if let Value::Object(fields) = fields {
                u.extend(fields);
            }
            kv_set(tx, UPDATE_KEY, &Value::Object(u), now_ms)?;
            Ok(())
        })
        .await;
    if result.is_err() {
        st.log.line("update_kv", &[]);
    }
}

/// 입구 부르기 실패의 코드(거절 코드나 연결 상태).
fn door_code(e: DoorErr) -> String {
    match e {
        DoorErr::Refused { code, .. } => code,
        DoorErr::Down(state) => state.as_str().to_string(),
    }
}

/// 오류 `update_check`를 적고 그 코드로 실패해요(지금 판 그대로).
fn fail(st: &St, now_ms: i64, code: &str) -> Result<FetchOutcome, String> {
    st.core.note_error(UPDATE_ERROR, now_ms);
    st.log.line("update_fetch", &[("code", code.to_string())]);
    Err(code.to_string())
}

/// 파일이 있으면 지워요(없으면 그만).
fn remove_quietly(path: &Path) {
    let _ = fs::remove_file(path);
}

/// 새 판을 확인하고, 있으면 받아 `staging`에 두고 `self-test`까지 해요. `Err`는 오류 코드 글이고(오류
/// `update_check`도 남겨요) 그때도 지금 판 그대로예요. `last_check_at`은 시도할 때마다 지금으로 써요. 시작 프로그램이
/// 되돌린 판과 같거나 낮은 판은 받지 않아요(`NoUpdate`).
pub async fn check_and_fetch(st: &St) -> Result<FetchOutcome, String> {
    let Some(program_dir) = st.cfg.program_dir.clone() else {
        return Err("no_program_dir".to_string());
    };
    let now = st.clock.now_ms();
    change_update(st, now, json!({"last_check_at": now})).await;
    let info = match st
        .door
        .call("update_info", json!({}), CallClass::Background)
        .await
    {
        Ok(info) => info,
        Err(e) => return fail(st, now, &door_code(e)),
    };
    if info.get("manifest").is_none_or(Value::is_null) {
        return Ok(FetchOutcome::NoUpdate);
    }
    if info.get("available") != Some(&Value::Bool(true)) {
        // 판 정보는 있는데 짝이 안 맞아요(exe.gz가 없거나 둘이거나 크기가 달라요. 드라이브에 올리다 어긋난 것). 저절로
        // 낫지 않으니 우리가 서명한 새 판이면 오류로 남겨 개발자가 알게 해요(설치 전 점검 CIBUILD-1). 지금 판은 그대로예요.
        let ours = verify_with(&st.core.update_key(), &info["manifest"], server_version());
        if ours.is_ok_and(|m| !rolled_back_blocks(&read_update(st), &m.version)) {
            st.core.note_error(UPDATE_ERROR, now);
            st.log
                .line("update_fetch", &[("code", "pair_broken".to_string())]);
        }
        return Ok(FetchOutcome::NoUpdate);
    }
    let m = match verify_with(&st.core.update_key(), &info["manifest"], server_version()) {
        Ok(m) => m,
        Err(Refusal::NotNewer) => return Ok(FetchOutcome::NoUpdate),
        Err(Refusal::TooBig) => {
            st.core.note_error(UPDATE_ERROR, now);
            st.log
                .line("update_fetch", &[("code", "too_big".to_string())]);
            return Ok(FetchOutcome::NoUpdate);
        }
        Err(Refusal::BadShape | Refusal::BadSignature) => {
            change_update(st, now, json!({"last_result": "bad_signature"})).await;
            st.log
                .line("update_fetch", &[("code", "bad_signature".to_string())]);
            return Ok(FetchOutcome::Refused("bad_signature"));
        }
    };
    let stored = read_update(st);
    if rolled_back_blocks(&stored, &m.version) {
        st.log
            .line("update_blocked", &[("version", m.version.clone())]);
        return Ok(FetchOutcome::NoUpdate);
    }
    let exe = staged_exe(&program_dir, &m.version);
    if stored["staged_version"].as_str() == Some(m.version.as_str()) && exe.is_file() {
        return Ok(FetchOutcome::Staged(m.version));
    }
    let staging = program_dir.join("staging");
    let gz_path = staging.join(format!("{}.exe.gz", m.version));
    if let Err(code) = download(st, &m, &staging, &gz_path).await {
        return fail(st, now, &code);
    }
    if let Err(code) = unpack(&gz_path, &exe).await {
        let _ = fs::remove_dir_all(staging.join(&m.version));
        remove_quietly(&gz_path);
        return fail(st, now, &code);
    }
    if !run_self_test(st, &exe, SELF_TEST_TIMEOUT).await {
        let _ = fs::remove_dir_all(staging.join(&m.version));
        remove_quietly(&gz_path);
        change_update(st, now, json!({"last_result": "self_test_failed"})).await;
        st.core.note_error(UPDATE_ERROR, now);
        st.log
            .line("update_fetch", &[("code", "self_test_failed".to_string())]);
        return Ok(FetchOutcome::Refused("self_test_failed"));
    }
    change_update(
        st,
        now,
        json!({"last_check_at": now, "last_result": "staged", "staged_version": m.version}),
    )
    .await;
    st.log
        .line("update_staged", &[("version", m.version.clone())]);
    Ok(FetchOutcome::Staged(m.version))
}

/// 조각을 `1..=total`로 받아 `<판>.exe.gz.part`에 이어 쓰고, 크기·SHA-256이 판 정보와 같으면 `.exe.gz`로 이름을
/// 바꿔요. 실패하면 `.part`를 지우고 코드(`bad_hash`·`bad_part`·입구 코드·`io`)예요.
async fn download(
    st: &St,
    m: &UpdateManifest,
    staging: &Path,
    gz_path: &Path,
) -> Result<(), String> {
    let mut part_name = gz_path.as_os_str().to_os_string();
    part_name.push(".part");
    let part_path = PathBuf::from(part_name);
    let result = download_parts(st, m, staging, &part_path)
        .await
        .and_then(|()| fs::rename(&part_path, gz_path).map_err(|_| "io".to_string()));
    if result.is_err() {
        remove_quietly(&part_path);
    }
    result
}

async fn download_parts(
    st: &St,
    m: &UpdateManifest,
    staging: &Path,
    part_path: &Path,
) -> Result<(), String> {
    let io_err = |_: io::Error| "io".to_string();
    fs::create_dir_all(staging).map_err(io_err)?;
    let mut file = fs::File::create(part_path).map_err(io_err)?;
    let most = m.size.div_ceil(UPDATE_PART_MAX as u64);
    let mut hasher = Sha256::new();
    let mut got: u64 = 0;
    let mut total: Option<u64> = None;
    let mut seq: u64 = 1;
    loop {
        let reply = st
            .door
            .call(
                "update_part",
                json!({"version": m.version, "seq": seq}),
                CallClass::Background,
            )
            .await
            .map_err(door_code)?;
        let this_total = reply.get("total").and_then(Value::as_u64);
        let size = reply.get("size").and_then(Value::as_u64);
        let data = reply.get("data").and_then(Value::as_str);
        let (Some(this_total), Some(size), Some(data)) = (this_total, size, data) else {
            return Err("bad_part".to_string());
        };
        if reply.get("seq").and_then(Value::as_u64) != Some(seq)
            || this_total == 0
            || total.is_some_and(|t| t != this_total)
            || size > UPDATE_PART_MAX as u64
        {
            return Err("bad_part".to_string());
        }
        // 조각 수나 받은 양이 판 정보의 크기보다 많으면 끝까지 받을 까닭이 없어요.
        if this_total > most {
            return Err("bad_hash".to_string());
        }
        total = Some(this_total);
        let bytes = BASE64.decode(data).map_err(|_| "bad_part".to_string())?;
        if bytes.len() as u64 != size {
            return Err("bad_part".to_string());
        }
        got += size;
        if got > m.size {
            return Err("bad_hash".to_string());
        }
        hasher.update(&bytes);
        file.write_all(&bytes).map_err(io_err)?;
        if seq == this_total {
            break;
        }
        seq += 1;
    }
    file.sync_all().map_err(io_err)?;
    drop(file);
    if got != m.size || crate::ids::hex(&hasher.finalize()) != m.sha256 {
        return Err("bad_hash".to_string());
    }
    Ok(())
}

/// `.exe.gz`를 풀어(`UNZIP_MAX`까지) `exe` 자리에 임시 이름으로 쓴 뒤 이름을 바꿔요(유닉스는 0o755).
async fn unpack(gz_path: &Path, exe: &Path) -> Result<(), String> {
    let gz_path = gz_path.to_path_buf();
    let exe = exe.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let io_err = |_: io::Error| "io".to_string();
        let gz = fs::read(&gz_path).map_err(io_err)?;
        let bytes = gunzip(&gz, UNZIP_MAX).map_err(|e| e.code())?;
        let dir = exe.parent().ok_or("io")?;
        match fs::remove_dir_all(dir) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err("io".to_string()),
            _ => {}
        }
        fs::create_dir_all(dir).map_err(io_err)?;
        let mut tmp_name = exe.as_os_str().to_os_string();
        tmp_name.push(".tmp");
        let tmp = PathBuf::from(tmp_name);
        let mut file = fs::File::create(&tmp).map_err(io_err)?;
        file.write_all(&bytes).map_err(io_err)?;
        file.sync_all().map_err(io_err)?;
        drop(file);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755)).map_err(io_err)?;
        }
        fs::rename(&tmp, &exe).map_err(io_err)
    })
    .await
    .unwrap_or_else(|_| Err("io".to_string()))
}

/// SQLite 파일과 그 곁 파일을 지워요.
fn remove_db_files(path: &Path) {
    remove_quietly(path);
    for side in ["-wal", "-shm", "-journal"] {
        let mut name = path.as_os_str().to_os_string();
        name.push(side);
        remove_quietly(&PathBuf::from(name));
    }
}

/// `exe`로 `self-test`를 해요: DB 사본 `<D>/backup/work/self-test.sqlite`를 만들고 `<exe> self-test --data-dir <D>
/// --db <사본>`을 띄워(표준 입출력 닫음) `timeout` 안에 끝 코드 0이면 참. 넘으면 죽이고 거짓. 사본은 지워요.
pub async fn run_self_test(st: &St, exe: &Path, timeout: Duration) -> bool {
    let st = Arc::clone(st);
    let exe = exe.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let copy = st.cfg.work_dir().join("self-test.sqlite");
        let passed = match full::snapshot(&st, &copy) {
            Ok(_) => child_passes(&exe, &st.cfg.data_dir, &copy, timeout),
            Err(e) => {
                st.log.line("self_test_copy", &[("code", e.code())]);
                false
            }
        };
        remove_db_files(&copy);
        st.log.line("self_test", &[("ok", passed.to_string())]);
        passed
    })
    .await
    .unwrap_or(false)
}

/// 자식을 띄워 `timeout` 안에 끝 코드 0이면 참이에요.
fn child_passes(exe: &Path, data_dir: &Path, db: &Path, timeout: Duration) -> bool {
    let child = Command::new(exe)
        .arg("self-test")
        .arg("--data-dir")
        .arg(data_dir)
        .arg("--db")
        .arg(db)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        return false;
    };
    let until = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < until => std::thread::sleep(SELF_TEST_POLL),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}
