//! 계획 3a Task 14: PC 옮기기(옮기는 중을 파일에 남기고, 바쁜 때여도 마지막 백업).

use goodphone_server::door::fake::FakeMode;
use goodphone_server::ops;
use goodphone_server::setup::gate::SETUP_COOKIE;
use goodphone_server::testkit::{body, seed, Http, Opts, TestServer};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

/// 2026-12-05 10:00 한국 시간(바쁜 때).
const AT_10: i64 = 1_796_396_400_000 + 10 * 3_600_000;
const ADMIN_PIN: &str = "735190";

fn server() -> TestServer {
    let ts = TestServer::start_with(Opts {
        now_ms: AT_10,
        setup: true,
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, AT_10).expect("설치 끝");
    ts
}

fn admin_session(ts: &TestServer) -> Http {
    let r = ts
        .setup()
        .post("/setup/api/login", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200, "로그인");
    let cookie = r.cookie(SETUP_COOKIE).expect("세션 쿠키");
    ts.setup().with_cookie(&format!("{SETUP_COOKIE}={cookie}"))
}

fn mode_file(ts: &TestServer) -> Value {
    let text = std::fs::read_to_string(ts.state.cfg.mode_file()).expect("mode.json");
    serde_json::from_str(&text).expect("JSON")
}

fn post_batch(ts: &TestServer, token: &str) -> u16 {
    let mut b = body::batch(
        &goodphone_server::ids::new_uuid_v4(),
        seed::supplier_id(ts, "시험거래처"),
        vec![body::unit_auto("0000001")],
    );
    b["registered_at"] = json!(ts.state.clock.now_ms());
    let r = ts.http().with_token(token).post("/api/v1/batches", &b);
    if r.status != 200 {
        assert_eq!(r.code(), "moving", "{}", r.status);
    }
    r.status
}

fn wait_until(what: &str, limit: Duration, mut ok: impl FnMut() -> bool) {
    let until = Instant::now() + limit;
    while !ok() {
        assert!(Instant::now() < until, "{what}: 기다려도 안 돼요");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn moving_persists_and_runs_last_backup() {
    let ts = server();
    assert!(ops::busy(AT_10), "바쁜 때");
    let admin = admin_session(&ts);
    ts.work_today("김시험", "창동");
    let token = ts.login("김시험", "0420");
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["moving_since"], Value::Null);
    let r = admin.post("/setup/api/move", &json!({ "on": true }));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "moving": true, "backup": "running" }));
    assert!(ts.state.mode.moving());
    assert_eq!(ts.state.mode.moving_since(), Some(AT_10));
    // 쓰기는 멈추고 읽기는 돼요.
    assert_eq!(post_batch(&ts, &token), 503);
    assert_eq!(ts.http().with_token(&token).get("/api/v1/me").status, 200);
    // 바쁜 때여도 마지막 백업(full)을 해요.
    wait_until("마지막 백업", Duration::from_secs(10), || {
        ts.door
            .drive_backups()
            .iter()
            .any(|f| f.backup_id.starts_with("db-20261205-") && f.manifest.is_some())
            && admin.get("/setup/api/state").json()["last_full"]["ok"] == json!(true)
    });
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["mode"], json!("moving"));
    assert_eq!(v["moving_since"], json!(AT_10));
    assert!(v["last_full"]["at"].as_i64() >= v["moving_since"].as_i64());
    let js = String::from_utf8(ts.setup().get("/setup.js").body).expect("UTF-8");
    assert!(js.contains("마지막 백업"));
    let file = mode_file(&ts);
    assert_eq!(file["mode"], json!("moving"));
    assert_eq!(file["since_at"], json!(AT_10));
    // 다시 켜도 옮기는 중이에요.
    let ts = ts.restart();
    assert!(ts.state.mode.moving());
    assert_eq!(ts.state.mode.moving_since(), Some(AT_10));
    assert_eq!(post_batch(&ts, &token), 503);
    let admin = admin_session(&ts);
    assert_eq!(
        admin.get("/setup/api/state").json()["moving_since"],
        json!(AT_10)
    );
    let r = admin.post("/setup/api/move", &json!({ "on": false }));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "moving": false }));
    assert!(!ts.state.mode.moving());
    assert_eq!(ts.state.mode.moving_since(), None);
    assert_eq!(post_batch(&ts, &token), 200);
    assert_eq!(mode_file(&ts), json!({ "mode": "normal" }));
    assert_eq!(
        admin.get("/setup/api/state").json()["moving_since"],
        Value::Null
    );
}

/// 옮기는 중에 쓰기가 멈추기 전에 시작한 쓰기도 마지막 백업에 들어가요(full 뒤의 바뀐 줄).
#[test]
fn last_backup_includes_late_writes() {
    let ts = server();
    let admin = admin_session(&ts);
    // full 하나와 10분 안의 delta 시도가 이미 있어요(평소 tick이면 바뀐 줄을 10분 기다려요).
    ts.run(goodphone_server::backup::full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("full: {}", e.code()));
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO backup_runs(kind, backup_id, epoch, slot, started_at, finished_at, ok)
             VALUES ('delta', 'delta-x-A', ?1, 'A', ?2, ?2, 0)",
            rusqlite::params![ts.state.settings.epoch(), AT_10],
        )
    })
    .expect("delta 시도");
    // 쓰기를 멈춘 뒤에도 끝나는 쓰기(이미 받은 쓰기)를 흉내 내요: full이 찍힌 뒤에 줄이 바뀌어요.
    ts.door
        .set_delay(Some("backup_done"), None, Duration::from_millis(500));
    let r = admin.post("/setup/api/move", &json!({ "on": true }));
    assert_eq!(r.status, 200);
    // 마지막 full의 조각이 올라가기 시작했으면(사본은 이미 찍었어요) 줄을 바꿔요.
    wait_until("마지막 full 조각", Duration::from_secs(10), || {
        ts.door
            .drive_backups()
            .iter()
            .any(|f| f.backup_id.starts_with("db-") && f.manifest.is_none() && !f.parts.is_empty())
    });
    seed::supplier(&ts, "늦은쓰기거래처", None);
    wait_until("마지막 바뀐 줄", Duration::from_secs(10), || {
        ts.door
            .drive_backups()
            .iter()
            .any(|f| f.backup_id.starts_with("delta-") && f.manifest.is_some())
    });
}

#[test]
fn not_active_wins_over_moving() {
    let ts = server();
    let admin = admin_session(&ts);
    assert_eq!(
        admin.post("/setup/api/move", &json!({ "on": true })).status,
        200
    );
    ts.door.set_mode(FakeMode::NotActive);
    ts.hello_now();
    assert!(ts.state.mode.not_active());
    assert_eq!(mode_file(&ts)["mode"], json!("not_active"));
    assert!(!ts.state.mode.enter_moving(ts.state.clock.now_ms()));
    assert_eq!(mode_file(&ts)["mode"], json!("not_active"));
    let r = admin.post("/setup/api/move", &json!({ "on": true }));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    // 끄기는 깃발만 내리고 파일(not_active)은 그대로예요.
    let r = admin.post("/setup/api/move", &json!({ "on": false }));
    assert_eq!(r.status, 200);
    assert!(!ts.state.mode.moving());
    assert_eq!(mode_file(&ts)["mode"], json!("not_active"));
    let ts = ts.restart();
    assert!(ts.state.mode.not_active());
    assert!(!ts.state.mode.moving());
}

/// '재고 서버 아님'이 덮었던 옮기는 중은 나올 때 파일에 다시 써요(메모리와 파일이 같아요).
#[test]
fn leaving_not_active_keeps_moving() {
    let ts = server();
    let admin = admin_session(&ts);
    assert_eq!(
        admin.post("/setup/api/move", &json!({ "on": true })).status,
        200
    );
    ts.door.set_mode(FakeMode::NotActive);
    ts.hello_now();
    assert_eq!(mode_file(&ts)["mode"], json!("not_active"));
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    assert!(!ts.state.mode.not_active());
    assert!(ts.state.mode.moving());
    assert_eq!(
        mode_file(&ts),
        json!({ "mode": "moving", "since_at": AT_10 })
    );
    let ts = ts.restart();
    assert!(ts.state.mode.moving());
    assert_eq!(ts.state.mode.moving_since(), Some(AT_10));
}

#[test]
fn move_body_rules() {
    let ts = server();
    let admin = admin_session(&ts);
    for b in [json!({ "on": "yes" }), json!({}), json!({ "on": 1 })] {
        let r = admin.post("/setup/api/move", &b);
        assert_eq!(r.status, 400, "{b}");
        assert_eq!(r.code(), "bad_request", "{b}");
    }
    assert!(!ts.state.mode.moving());
    // 세션 없이는 안 돼요.
    let r = ts.setup().post("/setup/api/move", &json!({ "on": true }));
    assert_eq!(r.status, 401);
}
