//! 계획 3a Task 9: 서명이 맞는 새 판만 조각으로 받아 `staging`에 두고 `self-test`로 확인해요.

use flate2::write::GzEncoder;
use flate2::Compression;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::ops;
use goodphone_server::testkit::{update_keys, Opts, TestServer, T0};
use goodphone_server::update::fetch::{self, FetchOutcome};
use goodphone_server::{ids, update};
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const MIN: i64 = 60_000;
const HOUR: i64 = 3_600_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;

/// 빠른 gzip(시험 exe가 커서 가장 작게 누르지 않아요).
fn gzip_fast(bytes: &[u8]) -> Vec<u8> {
    let mut enc = GzEncoder::new(Vec::new(), Compression::fast());
    enc.write_all(bytes).expect("gzip");
    enc.finish().expect("gzip")
}

/// 프로그램 폴더 `<임시>/P`를 가진 시험 서버: 설치 끝, 시계는 켠 지 10분 뒤.
fn server_at(now_ms: i64, program_dir: Option<&Path>) -> TestServer {
    let ts = TestServer::start_with(Opts {
        now_ms,
        jobs: false,
        program_dir: program_dir.map(Path::to_path_buf),
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, now_ms).expect("설치 끝");
    ts.clock.add(10 * MIN);
    ts
}

fn program_dir(tmp: &tempfile::TempDir) -> PathBuf {
    let p = tmp.path().join("P");
    fs::create_dir_all(&p).expect("P");
    p
}

fn kv_update(ts: &TestServer) -> Value {
    ts.read(|c| ops::kv_get(c, "ops_update"))
        .expect("local_kv")
        .unwrap_or(Value::Null)
}

fn fetch(ts: &TestServer) -> Result<FetchOutcome, String> {
    ts.run(fetch::check_and_fetch(&ts.state))
}

/// 폴더 안 파일 수(하위 폴더까지). 폴더가 없으면 0.
fn files_in(dir: &Path) -> usize {
    let Ok(list) = fs::read_dir(dir) else {
        return 0;
    };
    list.flatten()
        .map(|e| {
            let path = e.path();
            if path.is_dir() {
                files_in(&path)
            } else {
                1
            }
        })
        .sum()
}

fn error_count(ts: &TestServer, code: &str) -> i64 {
    ts.state
        .core
        .errors()
        .iter()
        .find(|r| r.code == code)
        .map_or(0, |r| r.n)
}

/// 시험 열쇠로 서명한 판 정보(크기·SHA는 주는 대로).
fn signed_with(seed: &[u8; 32], public: &[u8; 32], version: &str, size: u64, sha: &str) -> Value {
    let sig = update::sign_seed(seed, public, version, size, sha).expect("서명");
    update::manifest_json(version, size, sha, &sig)
}

#[test]
fn staged_when_all_good() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = program_dir(&tmp);
    let ts = server_at(T0, Some(&p));
    let exe = fs::read(env!("CARGO_BIN_EXE_goodphone-server")).expect("시험 exe");
    let gz = gzip_fast(&exe);
    ts.door
        .put_update("0.7.7", &gz, ts.signed_update("0.7.7", &gz));
    assert_eq!(fetch(&ts), Ok(FetchOutcome::Staged("0.7.7".to_string())));
    let staged = fetch::staged_exe(&p, "0.7.7");
    assert_eq!(
        staged,
        p.join("staging")
            .join("0.7.7")
            .join(format!("goodphone-server{}", std::env::consts::EXE_SUFFIX))
    );
    assert!(
        fs::read(&staged).expect("받은 exe") == exe,
        "받은 exe가 달라요"
    );
    let u = kv_update(&ts);
    assert_eq!(u["last_result"], json!("staged"));
    assert_eq!(u["staged_version"], json!("0.7.7"));
    assert_eq!(u["last_check_at"], json!(ts.state.clock.now_ms()));
    assert!(!p.join("staging").join("0.7.7.exe.gz.part").exists());
    let parts = ts.door.count("update_part");
    assert!(parts >= 1);
    assert_eq!(fetch(&ts), Ok(FetchOutcome::Staged("0.7.7".to_string())));
    assert_eq!(
        ts.door.count("update_part"),
        parts,
        "이미 받은 판을 다시 받았어요"
    );
    assert!(!p.join("versions").exists());
    assert!(!p.join("current").exists());
}

#[test]
fn bad_update_keeps_current() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = program_dir(&tmp);
    let ts = server_at(T0, Some(&p));
    let staging = p.join("staging");
    let (seed, public) = update_keys();
    let gz = backup_gz(b"some new version bytes");

    // ② 지금과 같은 판(서버 판) → 받지 않아요. 가짜 입구는 가장 높은 판을 주니 이것부터 해요.
    let current = goodphone_server::server_version();
    ts.door
        .put_update(current, &gz, ts.signed_update(current, &gz));
    assert_eq!(fetch(&ts), Ok(FetchOutcome::NoUpdate));
    assert_eq!(ts.door.count("update_part"), 0);

    // ① 다른 열쇠로 서명 → 서명 틀림.
    let mut other_seed = [0u8; 32];
    SystemRandom::new().fill(&mut other_seed).expect("무작위");
    let other_public = update::public_from_seed(&other_seed);
    let sha = ids::sha256_hex(&gz);
    ts.door.put_update(
        "0.7.7",
        &gz,
        signed_with(&other_seed, &other_public, "0.7.7", gz.len() as u64, &sha),
    );
    assert_eq!(fetch(&ts), Ok(FetchOutcome::Refused("bad_signature")));
    assert_eq!(kv_update(&ts)["last_result"], json!("bad_signature"));
    assert_eq!(files_in(&staging), 0);
    assert_eq!(ts.door.count("update_part"), 0);

    // ③ 다른 바이트의 SHA로 맞게 서명 → 다 받은 뒤 SHA가 틀려요.
    let before = error_count(&ts, "update_check");
    let wrong_sha = ids::sha256_hex(b"other bytes");
    ts.door.put_update(
        "0.7.7",
        &gz,
        signed_with(seed, public, "0.7.7", gz.len() as u64, &wrong_sha),
    );
    assert_eq!(fetch(&ts), Err("bad_hash".to_string()));
    assert_eq!(files_in(&staging), 0);
    assert_eq!(kv_update(&ts)["last_result"], json!("bad_signature"));
    assert_eq!(error_count(&ts, "update_check"), before + 1);

    // ④ 50MB를 넘는 판 정보 → 받지 않고 오류만.
    let parts = ts.door.count("update_part");
    let big = vec![0u8; 52_428_801];
    ts.door.put_update(
        "0.7.7",
        &big,
        signed_with(seed, public, "0.7.7", 52_428_801, &"ab".repeat(32)),
    );
    assert_eq!(fetch(&ts), Ok(FetchOutcome::NoUpdate));
    assert_eq!(ts.door.count("update_part"), parts);
    assert_eq!(error_count(&ts, "update_check"), before + 2);
    assert_eq!(kv_update(&ts)["last_result"], json!("bad_signature"));

    // ⑤ 조각을 받다 끊김 → 오류, 받다 만 파일 없음.
    ts.door
        .put_update("0.7.7", &gz, ts.signed_update("0.7.7", &gz));
    ts.door.set_op_mode("update_part", FakeMode::NoAnswer);
    assert!(fetch(&ts).is_err());
    assert_eq!(files_in(&staging), 0);
    assert_eq!(error_count(&ts, "update_check"), before + 3);
    assert_eq!(kv_update(&ts)["last_result"], json!("bad_signature"));

    assert!(!p.join("versions").exists());
    assert!(!p.join("current").exists());
}

/// 설치 전 점검 CIBUILD-1: 드라이브에 올린 새 판의 짝이 안 맞으면(exe.gz가 없거나 둘이거나 크기가 달라요) 입구는
/// `available:false`에 판 정보를 같이 줘요. '새 판 없음'과 똑같이 조용히 넘기지 않고 오류와 로그를 남겨요. 결과는 그대로
/// `NoUpdate`이고, 화면이 모르는 새 `last_result`를 만들지 않아요.
#[test]
fn broken_pair_is_noted() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = program_dir(&tmp);
    let ts = server_at(T0, Some(&p));
    let gz = backup_gz(b"some new version bytes");
    let short = &gz[..gz.len() - 1];
    let lines = || {
        ts.log
            .lines()
            .iter()
            .filter(|l| l.contains(" update_fetch ") && l.contains("code=pair_broken"))
            .count()
    };
    let quiet = |what: &str, errors: i64| {
        assert_eq!(fetch(&ts), Ok(FetchOutcome::NoUpdate), "{what}");
        assert_eq!(error_count(&ts, "update_check"), errors, "{what}");
        assert_eq!(lines(), errors as usize, "{what}");
        assert_eq!(kv_update(&ts)["last_result"], Value::Null, "{what}");
        assert_eq!(ts.door.count("update_part"), 0, "{what}");
    };
    quiet("빈 입구(판 정보도 없음)", 0);
    // 가짜 입구도 가장 높은 판만 봐서 낮은 판부터 넣어요.
    let current = goodphone_server::server_version();
    ts.door
        .put_update(current, short, ts.signed_update(current, &gz));
    quiet("지금과 같은 판", 0);
    let mut other_seed = [0u8; 32];
    SystemRandom::new().fill(&mut other_seed).expect("무작위");
    let other_public = update::public_from_seed(&other_seed);
    let sha = ids::sha256_hex(&gz);
    ts.door.put_update(
        "99.0.0",
        short,
        signed_with(&other_seed, &other_public, "99.0.0", gz.len() as u64, &sha),
    );
    quiet("다른 열쇠로 서명한 판 정보", 0);
    ts.door
        .put_update("99.0.1", short, ts.signed_update("99.0.1", &gz));
    quiet("짝이 안 맞는 새 판", 1);
    // 시작 프로그램이 되돌린 판은 어차피 받지 않으니 적지 않아요.
    let mut u = kv_update(&ts);
    u["bad_version"] = json!("99.0.1");
    ts.write(|tx| ops::kv_set(tx, "ops_update", &u, T0))
        .expect("local_kv");
    quiet("되돌린 판", 1);
}

fn backup_gz(bytes: &[u8]) -> Vec<u8> {
    goodphone_server::backup::gzip(bytes)
}

#[test]
fn self_test_failure() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = program_dir(&tmp);
    let ts = server_at(T0, Some(&p));
    let gz = backup_gz(b"not an exe");
    ts.door
        .put_update("0.7.7", &gz, ts.signed_update("0.7.7", &gz));
    assert_eq!(fetch(&ts), Ok(FetchOutcome::Refused("self_test_failed")));
    assert!(!p.join("staging").join("0.7.7").exists());
    assert!(!p.join("staging").join("0.7.7.exe.gz").exists());
    let u = kv_update(&ts);
    assert_eq!(u["last_result"], json!("self_test_failed"));
    assert_eq!(u["staged_version"], Value::Null);
    assert_eq!(error_count(&ts, "update_check"), 1);
    assert!(!ts.state.cfg.work_dir().join("self-test.sqlite").exists());
}

#[test]
fn self_test_command() {
    let ts = server_at(T0, None);
    let d = tempfile::tempdir().expect("임시");
    let copy = d.path().join("copy.sqlite");
    goodphone_server::backup::full::snapshot(&ts.state, &copy).expect("DB 사본");
    let run = |db: &Path| {
        Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
            .arg("self-test")
            .arg("--data-dir")
            .arg(d.path())
            .arg("--db")
            .arg(db)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .expect("self-test")
            .code()
    };
    assert_eq!(run(&copy), Some(0));
    let text = d.path().join("text.sqlite");
    fs::write(&text, "이건 DB가 아니에요\n").expect("글 파일");
    assert_eq!(run(&text), Some(1));
    // 사용법이 틀리면 2.
    let usage = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("self-test")
        .arg("--db")
        .arg(&copy)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .expect("self-test")
        .code();
    assert_eq!(usage, Some(2));
}

#[test]
fn check_due_rules() {
    // 프로그램 폴더가 없으면 확인하지 않아요.
    let ts = server_at(KST_1205, None);
    assert!(!fetch::check_due(&ts.state, ts.state.clock.now_ms()));
    drop(ts);

    let tmp = tempfile::tempdir().expect("임시");
    let p = program_dir(&tmp);
    let ts = server_at(KST_1205, Some(&p));
    let started = ts.state.core.started_at;
    assert!(!fetch::check_due(&ts.state, started + 9 * MIN));
    assert!(fetch::check_due(&ts.state, started + 10 * MIN));
    // 한 번 확인(새 판 없음) → 6시간 동안은 다시 안 해요.
    let checked = ts.state.clock.now_ms();
    assert_eq!(fetch(&ts), Ok(FetchOutcome::NoUpdate));
    assert_eq!(kv_update(&ts)["last_check_at"], json!(checked));
    assert!(!fetch::check_due(&ts.state, checked + 5 * HOUR + 59 * MIN));
    assert!(fetch::check_due(&ts.state, checked + 6 * HOUR));
    // 최종 점검 LEFT-5: 마지막 확인이 앞날이면(PC 시계가 앞서 있던 때) 그날을 기다리지 않고 확인해요. 켠 때도 같아요.
    let in_two_days = json!({ "last_check_at": checked + 48 * HOUR });
    ts.write(|tx| ops::kv_set(tx, "ops_update", &in_two_days, checked))
        .expect("앞날");
    assert!(fetch::check_due(&ts.state, checked + 11 * MIN));
    assert!(fetch::check_due(&ts.state, started - 24 * HOUR));
    assert_eq!(fetch(&ts), Ok(FetchOutcome::NoUpdate));
    assert_eq!(kv_update(&ts)["last_check_at"], json!(checked));
    assert!(!fetch::check_due(&ts.state, checked + 11 * MIN), "되풀이하지 않아요");
    // 바쁜 때(한국 10:00)는 안 해요.
    assert!(!fetch::check_due(&ts.state, KST_1205 + 10 * HOUR));
    assert!(fetch::check_due(&ts.state, KST_1205 + 11 * HOUR + 20 * MIN));
    // 설치가 안 끝났으면 안 해요.
    fs::remove_file(ts.state.cfg.setup_file()).expect("설치 표시 지우기");
    assert!(!fetch::check_due(&ts.state, checked + 6 * HOUR));
}
