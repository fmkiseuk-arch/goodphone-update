//! 계획 3a Task 2: 운영 바탕(바쁜 때, 오류 표, 재시작 기록, 날마다 로그, 조용함, 설치 끝 표시, 시험 도구의
//! 가짜 윈도우, 끝 요청, `run`의 표준 입력 멈춤).

use goodphone_server::clock::{self, Clock, SystemClock};
use goodphone_server::db::insert_with_random_id;
use goodphone_server::ops::{self, kv_set, runlog, Restart};
use goodphone_server::testkit::{free_port, TestServer, T0};
use serde_json::json;
use std::fs;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MIN: i64 = 60_000;
const DAY: i64 = 86_400_000;
/// 2026-12-05 00:00 한국 시간(= 2026-12-04 15:00 UTC).
const KST_1205: i64 = 1_796_396_400_000;

/// 한국 2026-12-05의 시·분·초 → UTC ms.
fn kst(h: i64, m: i64, s: i64) -> i64 {
    KST_1205 + ((h * 60 + m) * 60 + s) * 1000
}

#[test]
fn busy_windows() {
    assert_eq!(clock::kst_date(KST_1205), "2026-12-05");
    assert_eq!(clock::kst_date(KST_1205 - 1), "2026-12-04");
    assert!(!ops::busy(kst(9, 39, 59)));
    assert!(ops::busy(kst(9, 40, 0)));
    assert!(ops::busy(kst(11, 19, 59)));
    assert!(!ops::busy(kst(11, 20, 0)));
    assert!(ops::busy(kst(19, 40, 0)));
    assert!(!ops::busy(kst(21, 20, 0)));
    assert!(!ops::busy(kst(3, 0, 0)));
    assert_eq!(ops::kst_minute(kst(9, 40, 0)), 580);
    assert_eq!(ops::kst_minute(kst(23, 59, 59)), 1439);
    assert_eq!(ops::kst_stamp(kst(3, 4, 5)), "20261205-030405");
    assert_eq!(ops::kst_stamp_ms("20261205-030405"), Some(kst(3, 4, 5)));
    for bad in ["", "20261205-0304", "20261305-030405", "20261205-240000", "2026120가-0304"] {
        assert_eq!(ops::kst_stamp_ms(bad), None, "{bad}");
    }
}

#[test]
fn errors_merge_and_daily_first() {
    let ts = TestServer::start();
    let core = &ts.state.core;
    let t = kst(12, 0, 0);
    assert!(core.note_error("backup_full", t));
    let t2 = t + 5 * MIN;
    assert!(!core.note_error("backup_full", t2));
    let rows = core.errors();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].code, "backup_full");
    assert_eq!(rows[0].n, 2);
    assert_eq!(rows[0].at, t2);
    // 다음 한국 날
    assert!(core.note_error("backup_full", t + DAY));
    assert_eq!(core.new_errors(), 2);
    core.clear_new_errors();
    assert_eq!(core.new_errors(), 0);
    // 글자가 맞지 않는 코드는 받지 않아요(상태 JSON에 들어가요).
    assert!(!core.note_error("backup full", t + DAY));
    assert!(!core.note_error("", t + DAY));
    assert!(!core.note_error(&"a".repeat(41), t + DAY));
    assert_eq!(core.errors().len(), 1);
    assert_eq!(core.new_errors(), 0);

    // 코드 21개 → 20줄, 가장 이른 것이 빠져요.
    let base = t + 2 * DAY;
    let codes: Vec<String> = (0..21u8)
        .map(|i| format!("code_{}", char::from(b'a' + i)))
        .collect();
    for (i, code) in codes.iter().enumerate() {
        assert!(core.note_error(code, base + i as i64 * 1000));
    }
    let rows = core.errors();
    assert_eq!(rows.len(), 20);
    // 마지막 때가 늦은 것부터
    assert_eq!(rows[0].code, "code_u");
    assert!(rows.windows(2).all(|w| w[0].at >= w[1].at));
    // 줄은 앞의 backup_full까지 22개였어요: 가장 이른 둘(backup_full, code_a)이 빠져요.
    assert!(!rows.iter().any(|r| r.code == "backup_full"));
    assert!(!rows.iter().any(|r| r.code == "code_a"));
    assert!(rows.iter().any(|r| r.code == "code_b"));
}

#[test]
fn restarts_from_heartbeat() {
    let dir = tempfile::tempdir().expect("임시 폴더");
    let d = dir.path();
    assert_eq!(runlog::boot(d, 1000).expect("boot"), Vec::<Restart>::new());
    runlog::beat(d, 5000).expect("beat");
    assert_eq!(
        runlog::boot(d, 9000).expect("boot"),
        vec![Restart {
            stopped_at: 5000,
            started_at: 9000
        }]
    );
    let run: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(d.join("run.json")).expect("run.json"))
            .expect("JSON");
    assert_eq!(run["started_at"], json!(9000));
    assert_eq!(run["beat_at"], json!(9000));
    assert_eq!(run["pid"], json!(std::process::id()));
    for i in 0..25 {
        runlog::boot(d, 10_000 + i).expect("boot");
    }
    let rows = runlog::boot(d, 20_000).expect("boot");
    assert_eq!(rows.len(), 20);
    assert_eq!(
        rows.last(),
        Some(&Restart {
            stopped_at: 10_024,
            started_at: 20_000
        })
    );
}

#[test]
fn logs_pruned_by_name_date() {
    let dir = tempfile::tempdir().expect("임시 폴더");
    let logs = dir.path().join("logs");
    fs::create_dir_all(&logs).expect("logs");
    for name in [
        "server-20261001.log",
        "server-20261120.log",
        "launcher-20261001.log",
        "other-20261001.log",
    ] {
        fs::write(logs.join(name), b"x").expect("쓰기");
    }
    let now = kst(12, 0, 0);
    assert_eq!(runlog::prune_logs(dir.path(), now).expect("prune"), 2);
    let mut left: Vec<String> = fs::read_dir(&logs)
        .expect("읽기")
        .map(|e| e.expect("줄").file_name().to_string_lossy().into_owned())
        .collect();
    left.sort();
    assert_eq!(left, ["other-20261001.log", "server-20261120.log"]);
    assert_eq!(
        runlog::log_file(dir.path(), "server", now),
        logs.join("server-20261205.log")
    );
    // logs 폴더가 없어도 0이에요.
    let empty = tempfile::tempdir().expect("임시 폴더");
    assert_eq!(runlog::prune_logs(empty.path(), now).expect("prune"), 0);
}

#[test]
fn quiet_follows_write_count() {
    let ts = TestServer::start();
    let core = &ts.state.core;
    let t = T0 + 10 * MIN;
    core.observe_writes(5, t);
    assert_eq!(core.quiet_ms(t + 1000), 1000);
    core.observe_writes(5, t + 2000);
    assert_eq!(core.quiet_ms(t + 2500), 2500);
    core.observe_writes(6, t + 3000);
    assert_eq!(core.quiet_ms(t + 3000), 0);

    let supplier = |name: &'static str| {
        move |tx: &rusqlite::Transaction| {
            insert_with_random_id(
                tx,
                "INSERT INTO suppliers(supplier_id, name) VALUES (?1, ?2)",
                &[&name],
            )
        }
    };
    let before = ts.state.db.write_count();
    // 바뀜 번호가 없는 서버 자신의 기록(`local_kv`)은 세지 않아요.
    ts.state
        .db
        .write_sync(move |tx| Ok(kv_set(tx, "ops_test", &json!(1), t)?))
        .expect("쓰기");
    assert_eq!(ts.state.db.write_count(), before);
    let got = ts
        .state
        .db
        .read_sync(|conn| Ok(ops::kv_get(conn, "ops_test")?))
        .expect("읽기");
    assert_eq!(got, Some(json!(1)));
    // 바뀜 번호를 올린 쓰기는 세요.
    let add = supplier("조용함거래처1");
    ts.state
        .db
        .write_sync(move |tx| Ok(add(tx)?))
        .expect("쓰기");
    assert_eq!(ts.state.db.write_count(), before + 1);
    // 실패한(되돌린) 쓰기는 세지 않아요.
    let add = supplier("조용함거래처2");
    let failed: Result<(), _> = ts.state.db.write_sync(move |tx| {
        add(tx)?;
        Err(goodphone_server::error::ApiError::of(
            goodphone_server::error::Code::Internal,
        ))
    });
    assert!(failed.is_err());
    assert_eq!(ts.state.db.write_count(), before + 1);
    // 시험 도구의 자기 연결로 쓴 것은 세지 않아요.
    ts.write(supplier("조용함거래처3")).expect("쓰기");
    assert_eq!(ts.state.db.write_count(), before + 1);
}

#[test]
fn setup_marker() {
    let ts = TestServer::start();
    assert_eq!(ops::setup_done_at(&ts.state.cfg), None);
    ops::mark_setup_done(&ts.state.cfg, T0).expect("쓰기");
    assert_eq!(ops::setup_done_at(&ts.state.cfg), Some(T0));
    let ts = ts.restart();
    assert_eq!(ops::setup_done_at(&ts.state.cfg), Some(T0));
    assert_eq!(
        ts.state.cfg.setup_file(),
        ts.state.cfg.data_dir.join("setup.json")
    );
}

#[test]
fn testkit_has_fake_win() {
    let ts = TestServer::start();
    assert_eq!(ts.state.core.win.smart_app_control(), "unknown");
    assert_eq!(ts.state.core.win.build(), None);
    ts.win.set_sac("on");
    assert_eq!(ts.state.core.win.smart_app_control(), "on");
    let ts = ts.restart();
    assert_eq!(ts.state.core.win.smart_app_control(), "on");
}

#[test]
fn exit_wait_wakes() {
    let ts = TestServer::start();
    let core = std::sync::Arc::clone(&ts.state.core);
    assert_eq!(core.exit_requested(), None);
    let waiting = {
        let core = std::sync::Arc::clone(&core);
        ts.run(async move { tokio::spawn(async move { core.exit_wait().await }) })
    };
    std::thread::sleep(Duration::from_millis(50));
    core.request_exit(ops::EXIT_RESTART);
    let got = ts.run(async move { tokio::time::timeout(Duration::from_secs(30), waiting).await });
    assert_eq!(got.expect("30초 안").expect("끝남"), 3);
    assert_eq!(core.exit_requested(), Some(3));
}

/// 127.0.0.1의 `path`를 GET 해서 상태 숫자(연결이 안 되면 `None`).
fn get_status(port: u16, path: &str) -> Option<u16> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .timeout_global(Some(Duration::from_secs(2)))
        .build()
        .into();
    agent
        .get(format!("http://127.0.0.1:{port}{path}"))
        .call()
        .ok()
        .map(|r| r.status().as_u16())
}

#[test]
fn run_stops_on_stdin_eof() {
    let dir = tempfile::tempdir().expect("임시 폴더");
    let port = free_port();
    let mut child = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("run")
        .arg("--data-dir")
        .arg(dir.path())
        .arg("--listen")
        .arg(format!("127.0.0.1:{port}"))
        .arg("--supervised")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("서버를 띄워요");
    let until = Instant::now() + Duration::from_secs(20);
    while get_status(port, "/api/v1/hello") != Some(200) {
        if Instant::now() > until {
            let _ = child.kill();
            panic!("20초 안에 hello가 200이 아니에요");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    drop(child.stdin.take());
    let until = Instant::now() + Duration::from_secs(10);
    let status = loop {
        if let Some(status) = child.try_wait().expect("기다리기") {
            break status;
        }
        if Instant::now() > until {
            let _ = child.kill();
            panic!("표준 입력을 닫은 뒤 10초 안에 끝나지 않았어요");
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(status.code(), Some(0));
    let today = clock::kst_date(SystemClock.pc_now_ms()).replace('-', "");
    let mut text = String::new();
    fs::File::open(dir.path().join("logs").join(format!("server-{today}.log")))
        .expect("오늘 로그 파일")
        .read_to_string(&mut text)
        .expect("읽기");
    assert!(
        text.lines().any(|l| l.contains(" start ")),
        "start 줄이 없어요"
    );

    let bad = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("run")
        .arg("--data-dir")
        .arg(dir.path())
        .arg("--setup-listen")
        .arg("0.0.0.0:47181")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .expect("띄워요");
    assert_eq!(bad.code(), Some(2));
}
