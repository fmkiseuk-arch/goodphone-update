//! 계획 3a Task 16: 뒤의 일 시계(`ops::tick`)와 진짜 exe의 `run`·`launch` 묶기.

use goodphone_server::backup::full;
use goodphone_server::clock::{self, Clock, SystemClock};
use goodphone_server::config::ServerConfig;
use goodphone_server::db::insert_with_random_id;
use goodphone_server::jobs;
use goodphone_server::launcher::{child_exe, write_current};
use goodphone_server::ops::{self, kv_get, kv_set, status};
use goodphone_server::testkit::{free_port, seed, Opts, TestServer, T0};
use goodphone_server::update::fetch::{self, staged_exe, FetchOutcome};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const DAY: i64 = 24 * HOUR;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;

fn server_at(now_ms: i64) -> TestServer {
    TestServer::start_with(Opts {
        now_ms,
        jobs: false,
        ..Opts::default()
    })
}

fn error_codes(ts: &TestServer) -> Vec<String> {
    ts.state.core.errors().into_iter().map(|r| r.code).collect()
}

fn ops_update(ts: &TestServer) -> Value {
    ts.read(|c| kv_get(c, "ops_update").expect("읽기"))
        .unwrap_or(Value::Null)
}

fn run_full(ts: &TestServer) {
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("full: {}", e.code()));
}

fn send_status(ts: &TestServer, reason: &str) {
    ts.run(status::send(&ts.state, reason))
        .unwrap_or_else(|e| panic!("상태 {reason}: {e}"));
}

#[test]
fn tick_order() {
    let ts = server_at(KST_1205 + 3 * HOUR + 30 * MIN);
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    assert_eq!(ts.tick(), ["full", "status"]);
    assert_eq!(
        ts.door.drive_status().expect("상태")["reason"],
        json!("start")
    );
    seed::supplier(&ts, "틱거래처", None);
    ts.clock.add(11 * MIN);
    assert_eq!(ts.tick(), ["photos", "delta"]);
    ts.clock.add(11 * MIN);
    assert!(ts.tick().is_empty());
    // 다음 날 04:00: 매일 전체 · 매일 상태 · 날이 바뀌어 정리(30일보다 오래된 로그가 지워져요).
    let logs = ts.state.cfg.data_dir.join("logs");
    fs::create_dir_all(&logs).expect("logs");
    let old_log = logs.join("server-20261101.log");
    fs::write(&old_log, b"old\n").expect("옛 로그");
    ts.clock.set(KST_1205 + DAY + 4 * HOUR);
    assert_eq!(ts.tick(), ["full", "status", "prune"]);
    assert_eq!(
        ts.door.drive_status().expect("상태")["reason"],
        json!("daily")
    );
    assert!(!old_log.exists(), "옛 로그가 남았어요");
    // run.json의 beat_at은 tick마다 지금이에요.
    let run: Value = serde_json::from_str(
        &fs::read_to_string(ts.state.cfg.data_dir.join("run.json")).expect("run.json"),
    )
    .expect("JSON");
    assert_eq!(run["beat_at"], json!(KST_1205 + DAY + 4 * HOUR));
}

#[test]
fn busy_skips_full_not_delta() {
    // 어제(12-04) 14:05에 설치를 끝내고 full 하나.
    let ts = server_at(T0);
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    run_full(&ts);
    // 한국 12-05 09:45(바쁜 때): 켠 뒤 상태와 매일 상태는 이미 보냈어요.
    ts.clock.set(KST_1205 + 9 * HOUR + 45 * MIN);
    assert!(ops::busy(ts.state.clock.now_ms()));
    send_status(&ts, "start");
    send_status(&ts, "daily");
    seed::supplier(&ts, "바쁜때거래처", None);
    assert_eq!(ts.tick(), ["delta"]);
}

#[test]
fn checks_feed_errors() {
    let ts = server_at(T0);
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    run_full(&ts);
    send_status(&ts, "start");
    ts.tick();
    assert!(!error_codes(&ts).contains(&"clock_off".to_string()));
    ts.door.set_skew_ms(-360_000);
    ts.hello_now();
    assert_eq!(ts.state.clock.pc_minus_google_ms(), Some(360_000));
    let did = ts.tick();
    assert!(error_codes(&ts).contains(&"clock_off".to_string()));
    assert!(did.contains(&"status"), "{did:?}");
    assert_eq!(
        ts.door.drive_status().expect("상태")["reason"],
        json!("error")
    );
    // 스마트 앱 컨트롤이 켜져 있으면 `sac_on`.
    ts.win.set_sac("eval");
    ts.tick();
    assert!(error_codes(&ts).contains(&"sac_on".to_string()));
    // 입구가 안 되면 `door_down`.
    assert!(!error_codes(&ts).contains(&"door_down".to_string()));
    ts.door
        .set_mode(goodphone_server::door::fake::FakeMode::NoAnswer);
    ts.hello_now();
    ts.tick();
    assert!(error_codes(&ts).contains(&"door_down".to_string()));
}

/// 입구가 상태를 거절하면 그 종류는 30분 뒤에야 다시 보내요(30초마다 되풀이하지 않아요). 쉬는 동안에도 새 오류
/// 종류는 바로 보내요.
#[test]
fn refused_status_backs_off() {
    let ts = server_at(T0);
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    run_full(&ts);
    let refuse = json!({"ok": false, "code": "bad_status_field", "msg": "칸이 틀려요"});
    ts.door.set_op_mode(
        "status",
        goodphone_server::door::fake::FakeMode::Raw(refuse),
    );
    ts.tick();
    assert_eq!(ts.door.count("status"), 1);
    ts.advance(Duration::from_secs(30));
    ts.tick();
    assert_eq!(ts.door.count("status"), 1, "30초 뒤에 다시 보냈어요");
    ts.advance(Duration::from_secs(30 * 60));
    ts.tick();
    assert_eq!(ts.door.count("status"), 2, "30분 뒤에 다시 보내지 않았어요");
    // 새 오류 종류(스마트 앱 컨트롤 켜짐)는 쉬는 중에도 바로 보내요. 그 뒤로는 다시 쉬어요.
    ts.advance(Duration::from_secs(30));
    ts.win.set_sac("on");
    ts.tick();
    assert_eq!(ts.door.count("status"), 3, "새 오류를 바로 보내지 않았어요");
    ts.advance(Duration::from_secs(30));
    ts.tick();
    assert_eq!(ts.door.count("status"), 3, "30초 뒤에 다시 보냈어요");
    // 오류 상태가 쉬는 중에 또 새 오류 종류가 생겨도 바로 보내요.
    ts.advance(Duration::from_secs(30));
    ts.state
        .core
        .note_error("update_check", ts.state.clock.now_ms());
    ts.tick();
    assert_eq!(ts.door.count("status"), 4, "새 오류를 바로 보내지 않았어요");
    ts.advance(Duration::from_secs(30));
    ts.tick();
    assert_eq!(ts.door.count("status"), 4, "30초 뒤에 다시 보냈어요");
}

/// 시계 틀림처럼 이어지는 상태는 시작할 때 한 번, 이어지는 동안은 한 시간에 한 번까지만 오류 표에 적어요.
#[test]
fn condition_noted_once_per_hour() {
    let ts = server_at(T0);
    ts.door.set_skew_ms(-360_000);
    for i in 0..240 {
        // 진짜 서버처럼 10분마다 `hello`(시계 차이를 새로 재요).
        if i % 20 == 0 {
            ts.hello_now();
        }
        assert_eq!(ts.state.clock.pc_minus_google_ms(), Some(360_000));
        ts.tick();
        ts.advance(Duration::from_secs(30));
    }
    let row = ts
        .state
        .core
        .errors()
        .into_iter()
        .find(|r| r.code == "clock_off")
        .expect("clock_off");
    assert!((2..=3).contains(&row.n), "2시간 동안 n = {}", row.n);
}

/// 받아 둔 새 판을 놓고(`versions` 아니고 `staging`) `ops_update`에 적어요.
fn stage(ts: &TestServer, program: &Path, version: &str) {
    let exe = staged_exe(program, version);
    fs::create_dir_all(exe.parent().expect("폴더")).expect("폴더");
    fs::write(&exe, b"exe").expect("exe");
    let now = ts.state.clock.now_ms();
    let v = json!({ "last_check_at": now, "last_result": "staged", "staged_version": version });
    ts.write(|tx| kv_set(tx, "ops_update", &v, now))
        .expect("ops_update");
}

fn server_with_program(program: &Path) -> TestServer {
    TestServer::start_with(Opts {
        jobs: false,
        program_dir: Some(program.to_path_buf()),
        ..Opts::default()
    })
}

/// 서버의 `Db`로 바뀜 번호가 있는 표에 쓰기 하나(직원 쓰기처럼 쓰기 수가 올라 조용함이 0초가 돼요).
fn server_write(ts: &TestServer, n: i64) {
    let name = format!("조용함거래처{n}");
    ts.state
        .db
        .write_sync(move |tx| {
            Ok(insert_with_random_id(
                tx,
                "INSERT INTO suppliers(supplier_id, name) VALUES (?1, ?2)",
                &[&name],
            )?)
        })
        .expect("쓰기");
}

#[test]
fn update_now_then_switch() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let ts = server_with_program(program.path());
    stage(&ts, program.path(), "99.0.0");
    let r = ts.pc_admin().post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let request = program.path().join("switch-request.json");
    assert!(!ts.tick().contains(&"switch"));
    ts.clock.add(61_000);
    server_write(&ts, 1);
    assert!(!ts.tick().contains(&"switch"));
    assert!(!request.exists());
    ts.clock.add(61_000);
    assert!(ts.tick().contains(&"switch"));
    assert!(request.exists(), "switch-request.json이 없어요");
    let req: Value =
        serde_json::from_str(&fs::read_to_string(&request).expect("읽기")).expect("JSON");
    assert_eq!(req["version"], json!("99.0.0"));
    assert!(ts.state.core.switch_requested());
    assert_eq!(ts.state.core.update_now_since(), None);
    // 한 번 요청한 뒤에는 다시 요청하지 않아요.
    ts.clock.add(61_000);
    assert!(!ts.tick().contains(&"switch"));
}

/// 새벽 설치 창(02:00~05:00)에 5분 동안 쓰기가 없으면 `tick`이 스스로 판 바꾸기를 요청해요.
#[test]
fn install_window_switches() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let ts = TestServer::start_with(Opts {
        now_ms: KST_1205 + 2 * HOUR + 10 * MIN,
        jobs: false,
        program_dir: Some(program.path().to_path_buf()),
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    run_full(&ts);
    send_status(&ts, "start");
    stage(&ts, program.path(), "99.0.0");
    assert!(!ts.tick().contains(&"switch"));
    ts.clock.add(MIN);
    server_write(&ts, 1);
    assert!(!ts.tick().contains(&"switch"));
    ts.clock.add(5 * MIN);
    assert_eq!(ts.tick(), ["switch"]);
    let request = program.path().join("switch-request.json");
    let req: Value =
        serde_json::from_str(&fs::read_to_string(&request).expect("요청 파일")).expect("JSON");
    assert_eq!(req["version"], json!("99.0.0"));
    assert!(ts.state.core.switch_requested());
}

/// `install_window_switches`와 같은 자리: `now_ms`에 켜고 설치 끝 · 첫 full · 켠 뒤 상태 · 99.0.0을 받아 둠.
fn window_server(now_ms: i64, program: &Path) -> TestServer {
    let ts = TestServer::start_with(Opts {
        now_ms,
        jobs: false,
        program_dir: Some(program.to_path_buf()),
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    run_full(&ts);
    send_status(&ts, "start");
    stage(&ts, program, "99.0.0");
    ts
}

fn sweep(ts: &TestServer) -> usize {
    ts.run(jobs::sweep_test_batches(&ts.state))
        .unwrap_or_else(|e| panic!("시험 묶음 반려: {}", e.code))
}

/// 5분마다 도는 시험 묶음 반려가 반려할 것이 없으면 조용함을 깨지 않아요(새벽 설치가 그래도 돼요).
#[test]
fn install_window_survives_sweep() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let ts = window_server(KST_1205 + 2 * HOUR + 10 * MIN, program.path());
    assert!(!ts.tick().contains(&"switch"));
    for _ in 0..6 {
        ts.clock.add(MIN);
        assert_eq!(sweep(&ts), 0);
    }
    assert!(
        ts.tick().contains(&"switch"),
        "반려할 것 없는 반려가 조용함을 깼어요"
    );
    assert!(program.path().join("switch-request.json").exists());
}

/// 반려할 것이 없는 반려는 쓰기 수(조용함의 잣대)를 올리지 않아요.
#[test]
fn noop_sweep_keeps_quiet_count() {
    let ts = server_at(KST_1205 + 2 * HOUR);
    let before = ts.state.db.write_count();
    assert_eq!(sweep(&ts), 0);
    assert_eq!(ts.state.db.write_count(), before);
}

/// 밤새 열어 둔 PC 화면이 30초마다 목록·상태를 새로 읽어도 새벽 설치를 막지 않아요.
#[test]
fn idle_pc_screen_does_not_block_switch() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let ts = window_server(KST_1205 + 2 * HOUR + 10 * MIN, program.path());
    let pc = ts.pc_admin();
    assert!(!ts.tick().contains(&"switch"));
    let mut switched_at = None;
    for i in 1..=12 {
        ts.advance(Duration::from_secs(30));
        for path in ["/pc/api/session", "/pc/api/batches", "/pc/api/status"] {
            let r = pc.get(path);
            assert_eq!(r.status, 200, "{path}: {}", r.code());
        }
        if ts.tick().contains(&"switch") {
            switched_at.get_or_insert(i);
        }
    }
    // 켠 때(02:10)부터 5분: 열 번째 30초(02:15)에 바꾸기를 요청해요.
    assert_eq!(
        switched_at,
        Some(10),
        "PC 화면의 새로 읽기가 조용함을 깼어요"
    );
}

/// 02:10 2분 전(02:08)의 직원 쓰기는 설치를 그만큼 늦춰요: 02:13에야 5분 조용해요.
#[test]
fn staff_write_delays_switch() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let ts = window_server(KST_1205 + 2 * HOUR + 5 * MIN, program.path());
    let pc = ts.pc_admin();
    assert!(!ts.tick().contains(&"switch"));
    for _ in 0..6 {
        ts.clock.add(30_000);
        assert!(!ts.tick().contains(&"switch"));
    }
    assert_eq!(
        ts.state.clock.now_ms(),
        KST_1205 + 2 * HOUR + 8 * MIN,
        "02:08이어야 해요"
    );
    let r = pc.post("/pc/api/suppliers", &json!({"name": "새벽거래처"}));
    assert_eq!(r.status, 200, "{}", r.code());
    let mut switched_at = None;
    for i in 0..=10 {
        if ts.tick().contains(&"switch") {
            switched_at.get_or_insert(i);
        }
        ts.advance(Duration::from_secs(30));
    }
    // 02:08 + 30초 × 10 = 02:13.
    assert_eq!(switched_at, Some(10), "직원 쓰기가 설치를 늦추지 않았어요");
}

/// 로그인(직원이 일하는 것)도 쓰기 수를 올려요(조용함이 0초부터).
#[test]
fn login_counts_as_work() {
    let ts = server_at(KST_1205 + 2 * HOUR);
    let before = ts.state.db.write_count();
    ts.login("김시험", "0420");
    assert!(
        ts.state.db.write_count() > before,
        "로그인이 쓰기 수를 올리지 않았어요"
    );
}

/// 빠른 gzip(시험 exe가 커서 가장 작게 누르지 않아요).
fn gzip_fast(bytes: &[u8]) -> Vec<u8> {
    let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    enc.write_all(bytes).expect("gzip");
    enc.finish().expect("gzip")
}

fn fetch_now(ts: &TestServer) -> Result<FetchOutcome, String> {
    ts.run(fetch::check_and_fetch(&ts.state))
}

/// 시작 프로그램이 되돌린 판(99.0.0)은 다시 받지도, 새벽 창이나 [지금 업데이트]로 바꾸지도 않아요. 상태 파일의
/// `update`는 약속 4-8의 세 칸 그대로예요. 더 높은 판(99.0.1)은 평소처럼 받아요.
#[test]
fn rolled_back_version_not_restaged() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let p = program.path();
    let ts = TestServer::start_with(Opts {
        now_ms: KST_1205 + 13 * HOUR,
        jobs: false,
        program_dir: Some(p.to_path_buf()),
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    ts.clock.add(10 * MIN);
    let gz = gzip_fast(&fs::read(env!("CARGO_BIN_EXE_goodphone-server")).expect("시험 exe"));
    ts.door
        .put_update("99.0.0", &gz, ts.signed_update("99.0.0", &gz));
    assert_eq!(
        fetch_now(&ts),
        Ok(FetchOutcome::Staged("99.0.0".to_string()))
    );
    let parts = ts.door.count("update_part");

    // 시작 프로그램이 99.0.0을 되돌렸어요.
    let result = json!({"v": 1, "result": "rolled_back", "version": "99.0.0"});
    fs::write(
        ts.state.cfg.data_dir.join("update-result.json"),
        result.to_string(),
    )
    .expect("결과 파일");
    assert!(ts.tick().contains(&"update_result"));
    assert_eq!(ops_update(&ts)["staged_version"], Value::Null);

    // 6시간 뒤 확인: 99.0.0은 받지 않아요.
    ts.clock.add(6 * HOUR);
    let did = ts.tick();
    assert!(did.contains(&"update_check"), "{did:?}");
    assert_eq!(
        ops_update(&ts)["staged_version"],
        Value::Null,
        "되돌린 판을 다시 받아 뒀어요"
    );
    assert_eq!(
        ts.door.count("update_part"),
        parts,
        "되돌린 판을 다시 받았어요"
    );
    let sent = ts.door.drive_status().expect("상태");
    let mut keys: Vec<&str> = sent["update"]
        .as_object()
        .expect("update")
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(keys, ["last_check_at", "last_result", "staged_version"]);

    // 다음 날 02:10부터 6분 조용해도 바꾸지 않아요.
    ts.clock.set(KST_1205 + DAY + 2 * HOUR + 10 * MIN);
    assert!(!ts.tick().contains(&"switch"));
    ts.clock.add(6 * MIN);
    assert!(!ts.tick().contains(&"switch"));
    // [지금 업데이트]도 바꾸지 않아요.
    let r = ts.pc_admin().post("/pc/api/update-now", &json!({}));
    assert_ne!(r.status, 200);
    ts.clock.add(61_000);
    assert!(!ts.tick().contains(&"switch"));
    assert!(!p.join("switch-request.json").exists());
    assert!(!ts.state.core.switch_requested());

    // 더 높은 판은 평소처럼 받아요.
    ts.door
        .put_update("99.0.1", &gz, ts.signed_update("99.0.1", &gz));
    assert_eq!(
        fetch_now(&ts),
        Ok(FetchOutcome::Staged("99.0.1".to_string()))
    );
    assert!(ts.door.count("update_part") > parts);
    assert_eq!(ops_update(&ts)["staged_version"], json!("99.0.1"));
}

/// 받아 둔 판이 되돌린 판(`ops_update.bad_version`)과 같거나 낮으면 [지금 업데이트]도, 새벽 창도 바꾸기를 요청하지
/// 않아요.
#[test]
fn staged_bad_version_never_switches() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let request = program.path().join("switch-request.json");
    let ts = window_server(KST_1205 + 2 * HOUR + 10 * MIN, program.path());
    assert!(!ts.tick().contains(&"switch"));
    let pc = ts.pc_admin();
    let r = pc.post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    // 누른 뒤에 99.0.0이 되돌린 판이 됐어요.
    let mut u = ops_update(&ts);
    u["bad_version"] = json!("99.0.0");
    let now = ts.state.clock.now_ms();
    ts.write(|tx| kv_set(tx, "ops_update", &u, now))
        .expect("ops_update");
    ts.clock.add(61_000);
    ts.tick();
    assert!(!request.exists(), "되돌린 판으로 바꾸기를 요청했어요");
    assert!(!ts.state.core.switch_requested());
    let r = pc.post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 409, "{}", r.code());
    ts.clock.add(6 * MIN);
    assert!(!ts.tick().contains(&"switch"));
    assert!(!request.exists(), "되돌린 판으로 바꾸기를 요청했어요");
}

/// 10분 안에 조용해지지 않으면 [지금 업데이트]를 거두고 `update_install`을 남겨요.
#[test]
fn update_now_gives_up_after_ten_minutes() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let ts = server_with_program(program.path());
    stage(&ts, program.path(), "99.0.0");
    let r = ts.pc_admin().post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let pressed = ts.state.core.update_now_since().expect("눌렀어요");
    for i in 1..=19 {
        ts.clock.add(30_000);
        server_write(&ts, i);
        assert!(!ts.tick().contains(&"switch"));
        assert_eq!(ts.state.core.update_now_since(), Some(pressed));
    }
    ts.clock.add(30_000);
    server_write(&ts, 20);
    assert!(!ts.tick().contains(&"switch"));
    assert_eq!(ts.state.core.update_now_since(), None);
    assert!(error_codes(&ts).contains(&"update_install".to_string()));
    assert!(!program.path().join("switch-request.json").exists());
}

#[test]
fn tick_reads_update_result() {
    let ts = server_at(T0);
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    run_full(&ts);
    send_status(&ts, "start");
    let file = ts.state.cfg.data_dir.join("update-result.json");
    let now = ts.state.clock.now_ms();
    let before =
        json!({ "last_check_at": 123, "last_result": "staged", "staged_version": "0.1.1" });
    ts.write(|tx| kv_set(tx, "ops_update", &before, now))
        .expect("ops_update");
    let result =
        |r: &str| json!({ "v": 1, "result": r, "version": "0.1.1", "at": now }).to_string();
    fs::write(&file, result("installed")).expect("결과 파일");
    let did = ts.tick();
    assert!(did.contains(&"update_result"), "{did:?}");
    assert!(!file.exists(), "결과 파일이 남았어요");
    assert_eq!(
        ops_update(&ts),
        json!({ "last_check_at": 123, "last_result": "installed", "staged_version": null })
    );
    assert!(!error_codes(&ts).contains(&"rolled_back".to_string()));
    fs::write(&file, result("rolled_back")).expect("결과 파일");
    let did = ts.tick();
    assert!(did.contains(&"update_result"), "{did:?}");
    assert!(did.contains(&"status"), "{did:?}");
    assert!(!file.exists());
    assert_eq!(ops_update(&ts)["last_result"], json!("rolled_back"));
    assert!(error_codes(&ts).contains(&"rolled_back".to_string()));
    assert_eq!(
        ts.door.drive_status().expect("상태")["reason"],
        json!("error")
    );
    assert!(!ts.tick().contains(&"update_result"));
    // 모양이 틀린 결과 파일은 적지 않고 지워요.
    fs::write(&file, r#"{"v":1,"result":"exploded"}"#).expect("결과 파일");
    ts.tick();
    assert!(!file.exists());
    assert_eq!(ops_update(&ts)["last_result"], json!("rolled_back"));
}

/// 최종 점검 CRASH-1 · NEWEYE-2: 시작 프로그램이 새 판을 되돌리면 DB도 업데이트 직전 사본으로 돌아가요. 그 사이에 한
/// 접수 · 확인 · PC 입고는 서버에서 사라지고 되돌리기 전 DB는 `db/before-rollback-…`에 남아요. 되살린 뒤처럼 3일 동안 맨
/// 위 줄이 언제 자료로 돌아갔는지, 언제 되돌렸는지와 그 사이 것 가운데 다시 할 일을 말해요.
#[test]
fn rollback_tells_when_the_data_is_from() {
    let ts = server_at(KST_1205 + 14 * HOUR + 35 * MIN);
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    run_full(&ts);
    send_status(&ts, "start");
    let aside = |name: &str, at: i64, db: bool| {
        let dir = ts
            .state
            .cfg
            .data_dir
            .join("db")
            .join(format!("before-rollback-{name}-{}", ops::kst_stamp(at)));
        fs::create_dir_all(&dir).expect("되돌리기 전 폴더");
        if db {
            fs::write(dir.join("goodphone.sqlite"), b"x").expect("되돌리기 전 DB");
        }
    };
    let result = |r: &str| {
        let v = json!({ "v": 1, "result": r, "version": "99.0.0" });
        fs::write(
            ts.state.cfg.data_dir.join("update-result.json"),
            v.to_string(),
        )
        .expect("결과 파일");
        assert!(ts.tick().contains(&"update_result"));
    };
    let told = || -> Option<String> {
        let v = ts.pc_admin().get("/pc/api/session").json();
        v["notices"]
            .as_array()
            .expect("notices")
            .iter()
            .find(|n| n["code"] == json!("rolled_back"))
            .map(|n| n["message"].as_str().expect("message").to_string())
    };
    // DB를 되돌리지 않았으면(그만둔 되돌리기는 옮겨 둔 DB를 제자리로 돌려놔요) 말하지 않아요. 다른 판의 폴더도 아니에요.
    let day = KST_1205;
    aside("0.7.6-to-99.0.0", day + 14 * HOUR + 20 * MIN, false);
    aside("0.7.5-to-0.7.6", day + 14 * HOUR + 10 * MIN, true);
    result("rolled_back");
    assert_eq!(told(), None);
    // 그 판의 폴더 가운데 DB가 든 가장 새 것의 때예요.
    aside("0.7.6-to-99.0.0", day + 9 * HOUR, true);
    aside("0.7.6-to-99.0.0", day + 14 * HOUR + 3 * MIN, true);
    result("installed");
    assert_eq!(told(), None, "잘 된 업데이트에는 말하지 않아요");
    result("rolled_back");
    let text = told().expect("되돌림 줄이 없어요");
    for words in [
        "12월 5일 14시 3분 자료로 돌아갔어요(14시 35분에 되돌렸어요)",
        "그 사이 폰 앱 입고는 폰에서 다시 오는 중",
        "그 사이 PC에서 한 입고·확인·값 넣기는 다시",
        "판매 장부에서 먼저 찾아봐요",
        "다시 접수하지",
    ] {
        assert!(text.contains(words), "{words}: {text}");
    }
    // 되살림 줄처럼 72시간 뒤에는 사라져요.
    ts.clock.add(71 * HOUR);
    assert_eq!(told(), Some(text), "71시간");
    ts.clock.add(2 * HOUR);
    assert_eq!(told(), None, "73시간");
}

/// 시작 프로그램이 바꾸기 요청을 거절하면(`refused`) '요청함'을 풀어서 다음에 다시 할 수 있어요. 받아 둔 판과
/// 마지막 결과는 그대로이고 오류 표에 `update_install`을 남겨요(점검 O3).
#[test]
fn refused_result_clears_switch_request() {
    let ts = server_at(T0);
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    run_full(&ts);
    send_status(&ts, "start");
    let now = ts.state.clock.now_ms();
    let before =
        json!({ "last_check_at": 123, "last_result": "staged", "staged_version": "0.1.1" });
    ts.write(|tx| kv_set(tx, "ops_update", &before, now))
        .expect("ops_update");
    ts.state.core.set_switch_requested();
    let file = ts.state.cfg.data_dir.join("update-result.json");
    fs::write(
        &file,
        json!({ "v": 1, "result": "refused", "version": "0.1.1", "at": now }).to_string(),
    )
    .expect("결과 파일");
    let did = ts.tick();
    assert!(did.contains(&"update_result"), "{did:?}");
    assert!(!file.exists(), "결과 파일이 남았어요");
    assert!(
        !ts.state.core.switch_requested(),
        "요청함이 풀리지 않았어요"
    );
    assert_eq!(ops_update(&ts), before);
    assert!(error_codes(&ts).contains(&"update_install".to_string()));
}

/// `Opts.ops_jobs`면 시험 서버도 tick 돌기를 켜요(첫 tick은 바로: 설치가 끝났으니 첫 full과 켠 뒤 상태).
#[test]
fn ops_jobs_runs_first_tick() {
    let dir = tempfile::tempdir().expect("데이터 폴더");
    ops::mark_setup_done(&ServerConfig::new(dir.path().to_path_buf()), T0).expect("설치 끝");
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ops_jobs: true,
        data_dir: Some(dir.path().to_path_buf()),
        ..Opts::default()
    });
    let until = Instant::now() + Duration::from_secs(20);
    while ts.door.drive_status().is_none()
        || !ts
            .door
            .drive_backups()
            .iter()
            .any(|f| f.backup_id.starts_with("db-") && f.manifest.is_some())
    {
        assert!(Instant::now() < until, "20초 안에 첫 tick이 돌지 않았어요");
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(
        ts.door.drive_status().expect("상태")["reason"],
        json!("start")
    );
    drop(ts);
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .timeout_global(Some(Duration::from_secs(2)))
        .build()
        .into()
}

/// 127.0.0.1의 `path`를 GET 해서 (상태 숫자, CSP 머리글). 연결이 안 되면 `None`.
fn get(port: u16, path: &str) -> Option<(u16, Option<String>)> {
    let r = agent()
        .get(format!("http://127.0.0.1:{port}{path}"))
        .call()
        .ok()?;
    let csp = r
        .headers()
        .get("content-security-policy")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    Some((r.status().as_u16(), csp))
}

fn wait_status(child: &mut Child, port: u16, path: &str, within: Duration) -> Option<String> {
    let until = Instant::now() + within;
    loop {
        if let Some((200, csp)) = get(port, path) {
            return csp;
        }
        if Instant::now() > until {
            let _ = child.kill();
            panic!("{within:?} 안에 {path}가 200이 아니에요");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn wait_exit(child: &mut Child, within: Duration) -> ExitStatus {
    let until = Instant::now() + within;
    loop {
        if let Some(status) = child.try_wait().expect("기다리기") {
            return status;
        }
        if Instant::now() > until {
            let _ = child.kill();
            panic!("표준 입력을 닫은 뒤 {within:?} 안에 끝나지 않았어요");
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn run_serves_setup_and_api() {
    let dir = tempfile::tempdir().expect("임시 폴더");
    let (api, setup) = (free_port(), free_port());
    let mut child = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("run")
        .arg("--data-dir")
        .arg(dir.path())
        .arg("--listen")
        .arg(format!("127.0.0.1:{api}"))
        .arg("--setup-listen")
        .arg(format!("127.0.0.1:{setup}"))
        .arg("--supervised")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("서버를 띄워요");
    wait_status(&mut child, api, "/api/v1/hello", Duration::from_secs(20));
    let csp = wait_status(&mut child, setup, "/", Duration::from_secs(5));
    assert!(
        csp.is_some_and(|c| c.contains("default-src")),
        "설치 화면에 CSP가 없어요"
    );
    drop(child.stdin.take());
    let status = wait_exit(&mut child, Duration::from_secs(10));
    assert_eq!(status.code(), Some(0));
}

/// 진짜 exe의 `run`이 뒤의 일 시계를 켜요: 설치가 끝난 데이터 폴더면 켠 뒤 첫 `tick`이 바로 켠 뒤 상태(`start`)를
/// 보내요(때와 상관없어요). 입구 설정이 없어 보내기는 실패하고 로그에 한 줄이 남아요.
#[test]
fn run_starts_tick() {
    let dir = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(dir.path().to_path_buf());
    ops::mark_setup_done(&cfg, SystemClock.pc_now_ms()).expect("설치 끝");
    let api = free_port();
    let mut child = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("run")
        .arg("--data-dir")
        .arg(dir.path())
        .arg("--listen")
        .arg(format!("127.0.0.1:{api}"))
        .arg("--supervised")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("서버를 띄워요");
    wait_status(&mut child, api, "/api/v1/hello", Duration::from_secs(20));
    let today = clock::kst_date(SystemClock.pc_now_ms()).replace('-', "");
    let log = dir.path().join("logs").join(format!("server-{today}.log"));
    let tried = || {
        fs::read_to_string(&log)
            .unwrap_or_default()
            .lines()
            .any(|l| l.contains(" status_send_failed ") && l.contains("reason=start"))
    };
    let until = Instant::now() + Duration::from_secs(10);
    while !tried() {
        if Instant::now() > until {
            let _ = child.kill();
            panic!("10초 안에 첫 tick이 켠 뒤 상태를 보내지 않았어요");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    drop(child.stdin.take());
    let status = wait_exit(&mut child, Duration::from_secs(10));
    assert_eq!(status.code(), Some(0));
}

#[test]
fn launch_end_to_end() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path().join("P");
    let d = tmp.path().join("D");
    fs::create_dir_all(&d).expect("D");
    let exe = child_exe(&p, "0.1.0");
    fs::create_dir_all(exe.parent().expect("판 폴더")).expect("판 폴더");
    fs::copy(env!("CARGO_BIN_EXE_goodphone-server"), &exe).expect("시험 exe 복사");
    write_current(&p, "0.1.0").expect("current");
    let api = free_port();
    let mut launcher = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("launch")
        .arg("--program-dir")
        .arg(&p)
        .arg("--data-dir")
        .arg(&d)
        .arg("--listen")
        .arg(format!("127.0.0.1:{api}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("시작 프로그램을 띄워요");
    wait_status(&mut launcher, api, "/api/v1/hello", Duration::from_secs(20));
    drop(launcher.stdin.take());
    let status = wait_exit(&mut launcher, Duration::from_secs(15));
    assert_eq!(status.code(), Some(0));
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, api));
    assert!(
        TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_err(),
        "시작 프로그램이 끝났는데 자식이 아직 들어요"
    );
}
