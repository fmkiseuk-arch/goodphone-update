//! 문지기 시험: 켠 뒤 첫 `hello`의 답을 기다리는 동안 `busy`, 답이 없으면 타이머로 열고 빨리 다시 묻기,
//! 재고 서버 아님(파일에 남김·다시 켜도 그대로·풀릴 때 새 판 번호), 판 번호 새로 만들기, 서버 시계,
//! `hello`가 보내는 칸, 공개 주소의 꼴, 앱 버전·쓰기 멈춤(`Gate`·`GateRead`).
//! 켜자마자 첫 `hello`가 나가서, 가짜 입구를 먼저 만들어 `Opts.door`로 넘겨요. 시험 값은 모두 지어낸 것이에요.

use axum::body::Body;
use axum::routing::{get, post};
use axum::Router;
use goodphone_server::clock::TestClock;
use goodphone_server::config::{ServerConfig, Timing};
use goodphone_server::db::settings::{self, rotate_epoch};
use goodphone_server::door::fake::{FakeDoor, FakeMode, Seen};
use goodphone_server::door::DoorState;
use goodphone_server::error::ApiError;
use goodphone_server::http::gate::{Gate, GateRead};
use goodphone_server::http::scope::{drain, Out};
use goodphone_server::limits::DRAIN_MAX;
use goodphone_server::jobs::{self, public_url_ok, HelloOutcome};
use goodphone_server::testkit::{Http, Opts, Resp, TestServer, DOOR_KEY, T0};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

const HOUR: Duration = Duration::from_secs(60 * 60);
const TWO_HOURS_MS: i64 = 2 * 60 * 60 * 1000;

fn is_hex32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// 시험 시계와 그 시계를 쓰는 가짜 입구. 서버를 켜기 전에 답하는 법을 정해요.
fn door_first() -> (Arc<TestClock>, Arc<FakeDoor>) {
    let clock = TestClock::at(T0);
    let door = FakeDoor::new(clock.clone(), DOOR_KEY);
    (clock, door)
}

/// 미리 만든 시계·가짜 입구로 켜요(뒤의 일은 켜요).
fn start(
    clock: &Arc<TestClock>,
    door: &Arc<FakeDoor>,
    timing: Timing,
    wait_gate: bool,
) -> TestServer {
    TestServer::start_with(Opts {
        timing,
        wait_gate,
        clock: Some(clock.clone()),
        door: Some(door.clone()),
        ..Opts::default()
    })
}

/// 뒤의 일 없이 켜요(문은 바로 열려요). `hello_once`를 시험이 스스로 불러요.
fn start_without_jobs() -> TestServer {
    TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    })
}

/// `limit` 안에 `done`이 참이 되면 참이에요.
fn wait_for(limit: Duration, mut done: impl FnMut() -> bool) -> bool {
    let until = Instant::now() + limit;
    loop {
        if done() {
            return true;
        }
        if Instant::now() >= until {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
}

/// 앱 API의 문이 열렸는지.
fn gate_open(ts: &TestServer) -> bool {
    ts.state.mode.gate_open()
}

/// 켠 뒤 입구가 `ok`로 답한 적이 있는지.
fn door_answered(ts: &TestServer) -> bool {
    ts.state.door.status().last_ok_at.is_some()
}

/// 켠 뒤 입구를 불러 본 적이 있는지(답이 끝난 부르기만 남아요).
fn door_tried(ts: &TestServer) -> bool {
    ts.state.door.status().last_try_at.is_some()
}

fn sleep_until(at: Instant) {
    let now = Instant::now();
    if at > now {
        thread::sleep(at - now);
    }
}

/// 가짜 입구가 받은 `hello`의 서로 다른 `req` 수(한 번 부르는 동안 다시 보낸 것은 같은 `req`예요).
fn hello_rounds(door: &FakeDoor) -> usize {
    door.seen()
        .into_iter()
        .filter(|s| s.op == "hello")
        .map(|s| s.req)
        .collect::<HashSet<_>>()
        .len()
}

/// 가짜 입구가 받은 `hello`들(받은 순서대로).
fn hellos(door: &FakeDoor) -> Vec<Seen> {
    door.seen()
        .into_iter()
        .filter(|s| s.op == "hello")
        .collect()
}

/// 상태 파일의 `mode`.
fn mode_in_file(ts: &TestServer) -> String {
    let text = std::fs::read_to_string(ts.state.cfg.mode_file()).unwrap();
    let v: Value = serde_json::from_str(&text).unwrap();
    v["mode"].as_str().unwrap().to_string()
}

/// 설정 표에 적힌 DB 판 번호.
fn db_epoch(ts: &TestServer) -> String {
    let epoch = ts.read(|c| settings::get_json(c, "epoch").unwrap());
    epoch.unwrap().as_str().unwrap().to_string()
}

fn hello_epoch(ts: &TestServer) -> String {
    let r = ts.http().get("/api/v1/hello");
    assert_eq!(r.status, 200);
    r.json()["epoch"].as_str().unwrap().to_string()
}

fn set_setting(ts: &TestServer, key: &str, value: Value) {
    ts.write(|tx| settings::set_json(tx, key, &value)).unwrap();
    ts.state.settings.reload_sync(&ts.state.db).unwrap();
}

fn assert_api_error(r: &Resp, status: u16, code: &str) {
    assert_eq!(r.status, status, "{code}");
    assert_eq!(r.code(), code);
}

#[test]
fn busy_until_first_hello() {
    let (clock, door) = door_first();
    door.set_delay(Some("hello"), None, Duration::from_millis(400));
    let timing = Timing {
        startup_gate: Duration::from_secs(60),
        ..Opts::default().timing
    };
    let ts = start(&clock, &door, timing, false);
    let http = ts.http();

    let hello = http.get("/api/v1/hello");
    assert_eq!(hello.status, 200);
    let epoch = hello.json()["epoch"].as_str().unwrap().to_string();
    assert_eq!(http.request("HEAD", "/api/v1/hello").status, 200);
    // 없는 주소·버전 없는 로그인·엉뚱한 열쇠도 404·403·401이 아니라 `busy`예요.
    let refused = [
        ("GET nope", http.get("/api/v1/nope")),
        (
            "POST login",
            http.with_version(None)
                .post("/api/v1/login", &json!({"name": "김시험", "pin": "0420"})),
        ),
        ("GET me", http.with_token("gp1_wrong").get("/api/v1/me")),
        ("POST hello", http.post("/api/v1/hello", &json!({}))),
    ];
    for (what, r) in &refused {
        assert_eq!(r.status, 503, "{what}");
        assert_eq!(r.code(), "busy", "{what}");
        assert_eq!(r.header("x-gp-epoch"), Some(epoch.clone()), "{what}");
        assert!(r.header("x-gp-now").is_some(), "{what}");
    }

    // 400ms 뒤의 답이 문을 열어요(1분 타이머보다 훨씬 먼저).
    assert!(wait_for(Duration::from_secs(30), || gate_open(&ts)));
    assert_api_error(&http.get("/api/v1/nope"), 404, "not_found");
}

#[test]
fn start_waits_for_the_gate_by_default() {
    let (clock, door) = door_first();
    door.set_delay(Some("hello"), None, Duration::from_millis(300));
    let timing = Timing {
        startup_gate: Duration::from_secs(60),
        ..Opts::default().timing
    };
    let ts = start(&clock, &door, timing, true);
    // 돌려받았을 때는 이미 300ms 뒤의 첫 답이 문을 열었어요.
    assert!(gate_open(&ts));
    assert!(door_answered(&ts));
    assert_api_error(&ts.http().get("/api/v1/nope"), 404, "not_found");
}

#[test]
fn early_refusals_answer_after_reading_the_body() {
    // 본문을 읽지 않고 답하면 큰 본문을 보내던 쪽은 답 대신 연결 오류를 받아요.
    let big = vec![b'x'; 4_000_000];
    let (clock, door) = door_first();
    door.set_mode(FakeMode::NoAnswer);
    let timing = Timing {
        startup_gate: Duration::from_secs(60),
        hello_retry: HOUR,
        ..Opts::default().timing
    };
    let ts = start(&clock, &door, timing, false);
    for _ in 0..3 {
        assert_api_error(&ts.http().post_raw("/api/v1/login", &big), 503, "busy");
    }
    drop(ts);

    let ts = start_without_jobs();
    ts.state.mode.enter_not_active(T0);
    for _ in 0..3 {
        assert_api_error(
            &ts.http().post_raw("/api/v1/login", &big),
            503,
            "not_active",
        );
    }
}

#[test]
fn not_active_at_start_starts_in_that_mode() {
    let (clock, door) = door_first();
    door.set_mode(FakeMode::NotActive);
    let timing = Timing {
        startup_gate: Duration::from_secs(60),
        ..Opts::default().timing
    };
    let ts = start(&clock, &door, timing, false);
    // 1분 타이머가 아니라 입구의 답이 문을 열어요.
    assert!(wait_for(Duration::from_secs(30), || gate_open(&ts)));
    assert!(ts.state.mode.not_active());
    assert_api_error(&ts.http().get("/api/v1/nope"), 503, "not_active");
    assert_eq!(ts.http().get("/api/v1/hello").status, 200);
    assert_eq!(mode_in_file(&ts), "not_active");
}

#[test]
fn no_answer_opens_after_gate_time_and_retries_fast() {
    let (clock, door) = door_first();
    door.set_mode(FakeMode::NoAnswer);
    let timing = Timing {
        startup_gate: Duration::from_millis(300),
        hello_retry: Duration::from_millis(100),
        hello_every: HOUR,
        ..Opts::default().timing
    };
    let ts = start(&clock, &door, timing, false);
    let started = Instant::now();

    sleep_until(started + Duration::from_millis(100));
    assert_api_error(&ts.http().get("/api/v1/nope"), 503, "busy");
    sleep_until(started + Duration::from_millis(600));
    assert_api_error(&ts.http().get("/api/v1/nope"), 404, "not_found");
    sleep_until(started + Duration::from_secs(1));
    let rounds = hello_rounds(&door);
    assert!(rounds >= 3, "{rounds}");

    // 답을 한 번 받으면 그 뒤로는 `hello_every`(1시간)를 기다려요.
    door.set_mode(FakeMode::Normal);
    assert!(wait_for(Duration::from_secs(30), || door_answered(&ts)));
    let answered = hello_rounds(&door);
    thread::sleep(Duration::from_millis(500));
    assert_eq!(hello_rounds(&door), answered);
}

#[test]
fn retry_waits_hello_retry_between_rounds() {
    let (clock, door) = door_first();
    door.set_mode(FakeMode::NoAnswer);
    let timing = Timing {
        hello_retry: Duration::from_secs(30),
        hello_every: HOUR,
        ..Opts::default().timing
    };
    let started = Instant::now();
    let _ts = start(&clock, &door, timing, true);
    sleep_until(started + Duration::from_secs(1));
    assert_eq!(hello_rounds(&door), 1);
}

#[test]
fn slow_answer_does_not_hold_the_gate() {
    let (clock, door) = door_first();
    door.set_delay(Some("hello"), None, Duration::from_millis(1500));
    let timing = Timing {
        startup_gate: Duration::from_millis(300),
        ..Opts::default().timing
    };
    let ts = start(&clock, &door, timing, false);
    let started = Instant::now();

    sleep_until(started + Duration::from_millis(600));
    assert_api_error(&ts.http().get("/api/v1/nope"), 404, "not_found");
    sleep_until(started + Duration::from_secs(2));
    assert!(door.count("hello") >= 1);
    // 늦게 온 답이 정말 왔고, 문을 닫지 않았어요.
    assert!(wait_for(Duration::from_secs(30), || door_answered(&ts)));
    assert_api_error(&ts.http().get("/api/v1/nope"), 404, "not_found");
}

#[test]
fn rotate_epoch_then_hello() {
    let ts = TestServer::start();
    let old = hello_epoch(&ts);
    let new = ts.run(rotate_epoch(&ts.state)).unwrap();
    assert!(is_hex32(&new), "{new}");
    assert_ne!(new, old);
    assert_eq!(db_epoch(&ts), new);
    let r = ts.http().get("/api/v1/hello");
    assert_eq!(r.json()["epoch"], new.as_str());
    assert_eq!(r.header("x-gp-epoch"), Some(new.clone()));
}

#[test]
fn persisted_not_active_needs_no_waiting() {
    let dir = tempfile::tempdir().unwrap();
    let mode_file = ServerConfig::new(dir.path().to_path_buf()).mode_file();
    std::fs::write(
        &mode_file,
        json!({"mode": "not_active", "since_at": T0}).to_string(),
    )
    .unwrap();
    let (clock, door) = door_first();
    door.set_mode(FakeMode::NoAnswer);
    let ts = TestServer::start_with(Opts {
        data_dir: Some(dir.path().to_path_buf()),
        timing: Timing {
            startup_gate: Duration::from_secs(60),
            ..Opts::default().timing
        },
        wait_gate: false,
        clock: Some(clock),
        door: Some(door),
        ..Opts::default()
    });
    // 기다리지 않고 처음부터 '재고 서버 아님'이에요(`busy`가 아니에요).
    assert_api_error(&ts.http().get("/api/v1/nope"), 503, "not_active");
    assert_eq!(ts.http().get("/api/v1/hello").status, 200);
}

#[test]
fn not_active_survives_restart() {
    let (clock, door) = door_first();
    door.set_mode(FakeMode::NotActive);
    let timing = Timing {
        startup_gate: Duration::from_secs(60),
        ..Opts::default().timing
    };
    let ts = start(&clock, &door, timing, false);
    assert!(wait_for(Duration::from_secs(30), || gate_open(&ts)));
    assert!(ts.state.mode.not_active());

    door.set_mode(FakeMode::NoAnswer);
    let before = door.count("hello");
    let ts = ts.restart();
    assert_api_error(&ts.http().get("/api/v1/nope"), 503, "not_active");
    // 다시 켠 서버의 `hello`가 답을 못 받아도 그대로예요.
    assert!(wait_for(Duration::from_secs(30), || door.count("hello") > before));
    assert_api_error(&ts.http().get("/api/v1/nope"), 503, "not_active");
    assert_eq!(mode_in_file(&ts), "not_active");
}

#[test]
fn leaving_not_active_makes_new_epoch_ends_pc_sessions_and_hellos_again() {
    let ts = start_without_jobs();
    ts.door.set_mode(FakeMode::NotActive);
    assert_eq!(ts.hello_now(), HelloOutcome::NotActive);
    assert!(ts.state.mode.not_active());
    let old = hello_epoch(&ts);
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO devices(device_id, kind, install_id, person, state, first_seen_at, last_seen_at)
             VALUES (51, 'pc', 'browser-test-1', '김시험', 'approved', ?1, ?1),
                    (52, 'app', '00000000-0000-4000-8000-000000000052', '김시험', 'approved', ?1, ?1)",
            [T0],
        )?;
        tx.execute(
            "INSERT INTO sessions(session_id, token_hash, kind, scope, device_id, name,
                 created_at, last_used_at, expires_at)
             VALUES (1, 'hash-pc', 'key', 'pc', 51, '김시험', ?1, ?1, ?2),
                    (2, 'hash-device', 'key', 'device', 52, '김시험', ?1, ?1, ?2)",
            [T0, T0 + TWO_HOURS_MS],
        )
    })
    .unwrap();

    ts.door.set_mode(FakeMode::Normal);
    assert_eq!(ts.run(jobs::hello_once(&ts.state)), HelloOutcome::Ok);

    let new = hello_epoch(&ts);
    assert!(is_hex32(&new), "{new}");
    assert_ne!(new, old);
    assert_eq!(db_epoch(&ts), new);
    let sessions: Vec<(i64, Option<i64>, Option<String>)> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT session_id, ended_at, ended_why FROM sessions ORDER BY session_id")
            .unwrap();
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)));
        rows.unwrap().collect::<Result<_, _>>().unwrap()
    });
    assert_eq!(
        sessions,
        [(1, Some(T0), Some("epoch".to_string())), (2, None, None)]
    );
    assert!(!ts.state.mode.not_active());
    assert_eq!(mode_in_file(&ts), "normal");
    // 마지막 두 `hello`: 풀어 준 답(예전 판 번호)과 새 판 번호를 알리는 한 번 더.
    let seen = hellos(&ts.door);
    let [.., answered, again] = seen.as_slice() else {
        panic!("hello가 둘보다 적어요: {}", seen.len());
    };
    assert_eq!(answered.epoch.as_deref(), Some(old.as_str()));
    assert_eq!(again.epoch.as_deref(), Some(new.as_str()));
    assert_api_error(&ts.http().get("/api/v1/nope"), 404, "not_found");
}

#[test]
fn failed_epoch_rotation_stays_not_active() {
    let ts = start_without_jobs();
    ts.door.set_mode(FakeMode::NotActive);
    assert_eq!(ts.hello_now(), HelloOutcome::NotActive);
    let old = ts.state.settings.epoch();
    // DB를 닫아 판 번호를 새로 만들 수 없게 해요.
    ts.state.db.clone().close();

    ts.door.set_mode(FakeMode::Normal);
    assert_eq!(ts.hello_now(), HelloOutcome::NotActive);
    // 새 판 번호 없이는 '재고 서버 아님'에서 나오지 않고, 한 번 더 하는 `hello`도 없어요.
    assert!(ts.state.mode.not_active());
    assert_eq!(mode_in_file(&ts), "not_active");
    assert_eq!(ts.state.settings.epoch(), old);
    assert_eq!(ts.door.count("hello"), 2);
    assert_api_error(&ts.http().get("/api/v1/nope"), 503, "not_active");
}

#[test]
fn without_jobs_the_gate_is_open_and_nothing_says_hello() {
    let ts = start_without_jobs();
    assert_api_error(&ts.http().get("/api/v1/nope"), 404, "not_found");
    // 뒤의 일이 켜졌다면 켜자마자 `hello`가 나가고 200ms마다 다시 물었을 거예요.
    thread::sleep(Duration::from_millis(300));
    assert_eq!(ts.door.count("hello"), 0);
}

#[test]
fn hello_ok_when_already_normal_keeps_epoch() {
    let ts = start_without_jobs();
    let epoch = db_epoch(&ts);
    for round in 1..=2 {
        assert_eq!(ts.hello_now(), HelloOutcome::Ok);
        assert_eq!(ts.state.settings.epoch(), epoch);
        assert_eq!(db_epoch(&ts), epoch);
        // 보통 상태에서는 한 번에 `hello` 하나예요.
        assert_eq!(ts.door.count("hello"), round);
    }
    assert!(hellos(&ts.door)
        .iter()
        .all(|s| s.epoch.as_deref() == Some(epoch.as_str())));
}

#[test]
fn down_answers_open_the_gate_but_internal_waits_like_no_answer() {
    let slow_gate = Timing {
        startup_gate: Duration::from_secs(60),
        hello_retry: HOUR,
        hello_every: HOUR,
        ..Opts::default().timing
    };

    // 키가 틀렸다는 답도 입구가 답한 것이라 문을 바로 열어요.
    let (clock, door) = door_first();
    door.set_mode(FakeMode::BadKey);
    let ts = start(&clock, &door, slow_gate, false);
    assert!(wait_for(Duration::from_secs(30), || gate_open(&ts)));
    assert_eq!(ts.state.door.status().state, DoorState::BadKey);
    assert_eq!(ts.hello_now(), HelloOutcome::Down);
    assert_api_error(&ts.http().get("/api/v1/nope"), 404, "not_found");
    drop(ts);

    // 입구의 `internal` 답은 답이 없는 것과 같아요: 타이머가 열 때까지 닫혀 있어요.
    let (clock, door) = door_first();
    door.set_op_mode(
        "hello",
        FakeMode::Raw(json!({"ok": false, "code": "internal", "msg": "시험", "now": T0})),
    );
    let ts = start(&clock, &door, slow_gate, false);
    assert!(wait_for(Duration::from_secs(30), || door_tried(&ts)));
    assert_eq!(ts.hello_now(), HelloOutcome::Down);
    assert!(!ts.state.mode.gate_open());
    assert_api_error(&ts.http().get("/api/v1/nope"), 503, "busy");
}

#[test]
fn clock_wrong_follows_door() {
    let ts = start_without_jobs();
    ts.door.set_skew_ms(-TWO_HOURS_MS);
    assert_eq!(ts.hello_now(), HelloOutcome::Ok);
    assert!(ts.state.mode.clock_wrong());
    // `X-Gp-Now`는 PC 시각이 아니라 구글 시각이에요.
    let r = ts.http().get("/api/v1/hello");
    assert_eq!(r.header("x-gp-now"), Some((T0 - 7_200_000).to_string()));

    ts.door.set_skew_ms(0);
    assert_eq!(ts.hello_now(), HelloOutcome::Ok);
    assert!(!ts.state.mode.clock_wrong());
    let r = ts.http().get("/api/v1/hello");
    assert_eq!(r.header("x-gp-now"), Some(T0.to_string()));
}

#[test]
fn hello_sends_public_url_and_version() {
    let ts = start_without_jobs();
    set_setting(&ts, "public_url", json!("https://inv.example.com"));
    assert_eq!(ts.hello_now(), HelloOutcome::Ok);
    let seen = hellos(&ts.door);
    let last = seen.last().unwrap();
    assert_eq!(last.fields["public_url"], "https://inv.example.com");
    assert_eq!(last.fields["server_version"], goodphone_server::server_version());
}

#[test]
fn hello_leaves_out_a_bad_public_url() {
    let ts = start_without_jobs();
    set_setting(&ts, "public_url", json!("https://inv.example.com/"));
    assert_eq!(ts.hello_now(), HelloOutcome::Ok);
    let seen = hellos(&ts.door);
    let last = seen.last().unwrap();
    assert!(last.fields.get("public_url").is_none());
    assert_eq!(last.fields["server_version"], goodphone_server::server_version());
}

#[test]
fn public_url_rules() {
    for good in [
        "https://inv.example.com",
        "https://inv-2.shop.example.kr",
        "https://inventory.a1.example.com",
    ] {
        assert!(public_url_ok(good), "{good}");
    }
    for bad in [
        "http://inv.example.com",
        "https://inv.example.com/",
        "https://inv.example.com:8443",
        "https://shop.example.com",
        "https://inv",
        "https://INV.example.com",
        "https://inv.example-.com",
        "https://inv..example.com",
        "https://inv.example.com.",
        "",
    ] {
        assert!(!public_url_ok(bad), "{bad:?}");
    }
}

async fn gated_ok() -> Out {
    Out(json!({"ok": true}))
}

/// 본문을 받는 서버 처리기처럼 `Result<Gate, _>`로 받아, 본문을 읽어 버린 뒤 거절이면 그 오류예요.
async fn gated_body(gate: Result<Gate, ApiError>, body: Body) -> Result<Out, ApiError> {
    drain(body, DRAIN_MAX).await;
    gate.map(|_| Out(json!({"ok": true})))
}

/// `GateRead` 쪽도 같아요.
async fn gated_read_body(gate: Result<GateRead, ApiError>, body: Body) -> Result<Out, ApiError> {
    drain(body, DRAIN_MAX).await;
    gate.map(|_| Out(json!({"ok": true})))
}

/// `Gate`·`GateRead`를 첫 인자로 받는 시험용 처리기를 서버의 런타임에서 빈 포트로 띄워요.
fn serve_gated(ts: &TestServer) -> Http {
    Http::new(&serve_gated_base(ts))
}

/// `serve_gated`의 주소(`http://127.0.0.1:<포트>`).
fn serve_gated_base(ts: &TestServer) -> String {
    let app: Router = Router::new()
        .route(
            "/write",
            get(|_: Gate| gated_ok()).post(gated_body),
        )
        .route("/read", post(gated_read_body))
        .with_state(ts.state.clone());
    let base = ts.run(async move {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await });
        format!("http://{addr}")
    });
    base
}

#[test]
fn gated_answers_come_after_reading_the_body() {
    // 본문을 받는 서버 처리기처럼 거절이어도 본문을 읽어 버린 뒤에 답해요. 본문을 남긴 채 답하고 닫으면
    // 연결이 끊겨(RST) 손님은 답 대신 연결 오류를 받아요(윈도우는 작은 본문이어도 그래요).
    let big = vec![b'x'; 4_000_000];
    let ts = TestServer::start();
    let http = serve_gated(&ts);
    let old = http.with_version(Some("0.0.9"));
    for path in ["/write", "/read"] {
        assert_api_error(&old.post_raw(path, &big), 403, "app_too_old");
    }
    assert_eq!(http.post_raw("/write", &big).status, 200);
    ts.state.mode.set_moving(true);
    assert_api_error(&http.post_raw("/write", &big), 503, "moving");
}

#[test]
fn gate_checks_the_version_then_write_stop() {
    let ts = TestServer::start();
    let http = serve_gated(&ts);
    let body = json!({});

    // 버전 머리글이 없거나 꼴이 틀리거나 낮으면 403이고, 설정의 최소 버전을 같이 줘요.
    for version in [None, Some("v0.1.0"), Some("0.0.9")] {
        let old = http.with_version(version);
        for r in [
            old.get("/write"),
            old.post("/write", &body),
            old.post("/read", &body),
        ] {
            assert_api_error(&r, 403, "app_too_old");
            assert_eq!(r.json()["error"]["min_app_version"], "0.1.0");
        }
    }
    for r in [
        http.get("/write"),
        http.post("/write", &body),
        http.post("/read", &body),
    ] {
        assert_eq!(r.status, 200);
    }

    // 쓰기 멈춤: `Gate`는 GET·HEAD가 아닌 요청만 막고 `GateRead`는 막지 않아요. 버전이 먼저예요.
    ts.state.mode.set_moving(true);
    assert_eq!(http.get("/write").status, 200);
    assert_eq!(http.request("HEAD", "/write").status, 200);
    assert_api_error(&http.post("/write", &body), 503, "moving");
    assert_eq!(http.post("/read", &body).status, 200);
    assert_api_error(
        &http.with_version(Some("0.0.9")).post("/write", &body),
        403,
        "app_too_old",
    );

    // 최소 버전은 설정에서 읽어요.
    set_setting(&ts, "min_app_version", json!("0.2.0"));
    let r = http.get("/write");
    assert_api_error(&r, 403, "app_too_old");
    assert_eq!(r.json()["error"]["min_app_version"], "0.2.0");
    assert_eq!(http.with_version(Some("0.2.0")).get("/write").status, 200);
}
