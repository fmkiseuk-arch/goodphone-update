//! 계획 3a Task 13: 설치 화면 단계(연결 확인 · `claim` · 되살리기 · 공개 주소 · 밖에서 확인 · 확인 · 끝).

use goodphone_server::backup::full;
use goodphone_server::clock::TestClock;
use goodphone_server::config::Timing;
use goodphone_server::door::fake::{FakeDoor, FakeMode};
use goodphone_server::ops;
use goodphone_server::pc::ops::STATUS_KEYS;
use goodphone_server::setup::gate::{write_one_time_key, SETUP_COOKIE};
use goodphone_server::testkit::{seed, Http, Opts, Resp, TestServer, T0};
use goodphone_server::{jobs, server_version};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// 시험용 공유 키(43자, 지어낸 값).
const KEY: &str = "fakeDoorKey-0123456789_abcdefghijklmnopqrst";
/// 시험용 입구 주소(지어낸 배포 번호).
const URL: &str = "https://script.google.com/macros/s/AKfycbTESTDEPLOY_0-1/exec";
const ADMIN_PIN: &str = "735190";
const PUBLIC: &str = "https://inv.example.com";

fn line() -> String {
    format!("{URL}#gpinv1.{KEY}")
}

/// 기본 세상 없는 새 서버(뒤의 일 없음) + 43자 키의 가짜 입구. `door`를 주면 그 입구·시계를 같이 써요.
fn new_server(shared: Option<(&Arc<FakeDoor>, &Arc<TestClock>)>) -> TestServer {
    let (door, clock) = match shared {
        Some((door, clock)) => (Arc::clone(door), Arc::clone(clock)),
        None => {
            let clock = TestClock::at(T0);
            (FakeDoor::new(clock.clone(), KEY), clock)
        }
    };
    TestServer::start_with(Opts {
        setup: true,
        world: false,
        jobs: false,
        door: Some(door),
        clock: Some(clock),
        ..Opts::default()
    })
}

fn error_field(r: &Resp) -> Value {
    r.json()["error"]["field"].clone()
}

fn connect(setup: &Http) -> Resp {
    setup.post("/setup/api/connect", &json!({ "line": line() }))
}

/// 설치 끝 뒤의 관리자 세션 손님.
fn admin_session(ts: &TestServer) -> Http {
    let r = ts
        .setup()
        .post("/setup/api/login", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200, "로그인");
    let cookie = r.cookie(SETUP_COOKIE).expect("세션 쿠키");
    ts.setup().with_cookie(&format!("{SETUP_COOKIE}={cookie}"))
}

fn wait_until(what: &str, limit: Duration, mut ok: impl FnMut() -> bool) {
    let until = Instant::now() + limit;
    while !ok() {
        assert!(Instant::now() < until, "{what}: 기다려도 안 돼요");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn connect_line_rules() {
    let ts = new_server(None);
    let setup = ts.setup();
    let bad = [
        format!("{URL}{KEY}"),
        format!("http://script.google.com/macros/s/X/exec#gpinv1.{KEY}"),
        format!("https://evil.example/macros/s/X/exec#gpinv1.{KEY}"),
        format!("{URL}#gpinv1.{}", &KEY[..42]),
        format!("{URL}#gpinv1.{}+", &KEY[..42]),
        format!("{URL}#gpinv1.{KEY}#gpinv1.{KEY}"),
        format!("{URL}/x#gpinv1.{KEY}"),
    ];
    for l in &bad {
        let r = setup.post("/setup/api/connect", &json!({ "line": l }));
        assert_eq!(r.status, 400, "{l}");
        assert_eq!(r.code(), "bad_request", "{l}");
        assert_eq!(error_field(&r), json!("line"), "{l}");
        // 무엇을 할지 말해요(최종 점검 TEXT-5: 전에는 '보낸 내용이 맞지 않아요'뿐이었어요).
        assert_eq!(
            r.json()["error"]["message"],
            "연결 정보 한 줄이 맞지 않아요. 칸을 비우고(Ctrl+A → Delete) [연결 정보 보기]의 한 줄을 통째로 다시 붙여 넣어 주세요",
            "{l}"
        );
    }
    assert!(ts.state.settings.door_url().is_none());
    // 앞뒤 빈칸은 빼요. 구글 워크스페이스 주소(`/a/macros/<도메인>/`)도 돼요.
    ts.door.set_mode(FakeMode::NotActive);
    let r = setup.post(
        "/setup/api/connect",
        &json!({ "line": format!("  {}\n", line()) }),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "result": "not_active" }));
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
    // 줄 가운데가 끊겨 붙어도(줄바꿈 · 빈칸) 같은 줄이에요. 주소와 키에는 빈칸이 없어요.
    let whole = line();
    let (head, tail) = whole.split_at(60);
    for broken in [format!("{head}\n{tail}"), format!("{head} \r\n\t{tail}")] {
        let r = setup.post("/setup/api/connect", &json!({ "line": broken }));
        assert_eq!(r.status, 200, "{}", r.code());
        assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
        assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    }
    assert!(ts.state.mode.not_active(), "서버도 재고 서버 아님");
    let last = ts.door.seen().pop().expect("부른 것");
    assert_eq!(last.op, "hello");
    assert_eq!(last.epoch, None);
    ts.door.set_mode(FakeMode::Normal);
    assert_eq!(connect(&setup).json(), json!({ "result": "ok" }));
    ts.door.set_mode(FakeMode::BadKey);
    assert_eq!(connect(&setup).json(), json!({ "result": "bad_key" }));
    ts.door.set_mode(FakeMode::NoAnswer);
    let v = connect(&setup).json();
    assert_eq!(v["result"], json!("down"));
    assert_eq!(v["door_state"], json!("unreachable"));
    ts.door.set_mode(FakeMode::Normal);
    let workspace = format!(
        "https://script.google.com/a/macros/shop.example.com/s/AKfycbTEST/exec#gpinv1.{KEY}"
    );
    let r = setup.post("/setup/api/connect", &json!({ "line": workspace }));
    assert_eq!(r.json(), json!({ "result": "ok" }));
    // 실패해도 넣은 값은 남아요(다시 붙여 넣으면 덮어써요).
    ts.door.set_mode(FakeMode::BadKey);
    connect(&setup);
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    // 본문 꼴.
    let r = setup.post("/setup/api/connect", &json!({ "line": 5 }));
    assert_eq!(r.status, 400);
    let r = setup.post_raw("/setup/api/connect", b"[1]");
    assert_eq!(r.status, 400);
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(KEY), "로그에 공유 키");
}

#[test]
fn new_server_flow() {
    let ts = new_server(None);
    let setup = ts.setup();
    ts.door.set_mode(FakeMode::NotActive);
    assert_eq!(connect(&setup).json()["result"], json!("not_active"));
    let before = ts.state.settings.epoch();
    let r = setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "claimed": true, "mode": "normal" }));
    let epoch = ts.state.settings.epoch();
    assert_ne!(epoch, before, "판 번호가 바뀌어요");
    assert!(!ts.state.mode.not_active());
    let r = setup.post("/setup/api/public-url", &json!({ "url": PUBLIC }));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "saved": true }));
    assert_eq!(ts.door.public_url().as_deref(), Some(PUBLIC));
    assert_eq!(ts.state.settings.public_url().as_deref(), Some(PUBLIC));
    ts.door.set_probe(true, 200, Some(&epoch));
    let v = setup.post("/setup/api/probe", &json!({})).json();
    assert_eq!(v["reachable"], json!(true));
    assert_eq!(v["http"], json!(200));
    assert_eq!(v["ours"], json!(true));
    assert!(v["ms"].is_u64());
    ts.door.set_probe(true, 200, Some(&"f".repeat(32)));
    let v = setup.post("/setup/api/probe", &json!({})).json();
    assert_eq!(v["reachable"], json!(true));
    assert_eq!(v["ours"], json!(false));
    ts.door.set_probe(false, 502, None);
    let v = setup.post("/setup/api/probe", &json!({})).json();
    assert_eq!(v["reachable"], json!(false));
    assert_eq!(v["ours"], json!(false));
    // 끝내기 → 첫 백업(뒤에서) → 시작 상태.
    let r = setup.post("/setup/api/finish", &json!({}));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "done": true, "backup": "running" }));
    assert!(ops::setup_done_at(&ts.state.cfg).is_some());
    assert!(ts.data_dir().join("setup.json").is_file());
    wait_until(
        "첫 백업과 시작 상태",
        Duration::from_secs(10),
        || {
            let full_done = ts
                .door
                .drive_backups()
                .iter()
                .any(|f| f.backup_id.starts_with("db-") && f.manifest.is_some());
            let started = ts
                .door
                .drive_status()
                .is_some_and(|s| s["reason"] == json!("start"));
            full_done && started
        },
    );
    // 끝낸 브라우저는 세션 쿠키를 받아 첫 백업 결과를 봐요.
    let cookie = r.cookie(SETUP_COOKIE).expect("끝내기 세션");
    let admin = ts.setup().with_cookie(&format!("{SETUP_COOKIE}={cookie}"));
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["setup_done"], json!(true));
    assert_eq!(v["need_login"], json!(false));
    assert_eq!(v["last_full"]["ok"], json!(true));
    assert!(v["last_full"]["at"].is_i64());
    assert_eq!(v["public_url"], json!(PUBLIC));
    assert_eq!(v["door_set"], json!(true));
    assert_eq!(v["mode"], json!("normal"));
    assert_eq!(v["claim_button"], Value::Null);
    assert_eq!(v["restore"]["state"], json!("idle"));
    assert_eq!(v["door"]["state"], json!("ok"));
    assert_eq!(v["server_version"], json!(server_version()));
    // 세션이 없으면 세 칸만.
    let v = ts.setup().get("/setup/api/state").json();
    let keys: Vec<&String> = v.as_object().expect("객체").keys().collect();
    assert_eq!(keys.len(), 3, "{v}");
    assert_eq!(v["need_login"], json!(true));
}

#[test]
fn claim_button_rules() {
    let ts = new_server(None);
    let setup = ts.setup();
    let v = setup.get("/setup/api/state").json();
    assert_eq!(v["door_set"], json!(false));
    assert_eq!(v["claim_button"], Value::Null, "연결 전에는 보통");
    ts.door.set_mode(FakeMode::NotActive);
    connect(&setup);
    let v = setup.get("/setup/api/state").json();
    assert_eq!(v["mode"], json!("not_active"));
    assert_eq!(v["claim_button"], json!("new"));
    assert_eq!(v["door_set"], json!(true));
    let r = setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200);
    assert_eq!(
        setup.get("/setup/api/state").json()["claim_button"],
        Value::Null
    );
    // 설치 끝 + 묶음 하나 + 입구가 재고 서버 아님이라고 해요.
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    seed::place(&ts, "본점", 0);
    seed::batch(
        &ts,
        "본점",
        "stock",
        &[("samsung", "7770001", None)],
        "2026-12-04",
    );
    ts.door.set_mode(FakeMode::NotActive);
    ts.hello_now();
    assert!(ts.state.mode.not_active());
    let admin = admin_session(&ts);
    assert_eq!(
        admin.get("/setup/api/state").json()["claim_button"],
        json!("this_pc")
    );
    // 세션 없이는 claim도 안 돼요.
    let r = setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 401);
    let r = admin.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["mode"], json!("normal"));
    assert_eq!(
        admin.get("/setup/api/state").json()["claim_button"],
        Value::Null
    );
    // 틀린 비밀번호는 입구 답 그대로.
    ts.door.set_mode(FakeMode::NotActive);
    ts.hello_now();
    // 점검 DOOR-5: 출퇴근 입구가 빈칸으로 보는 비밀번호(빈칸만 · U+FEFF만)는 입구에 묻지 않고 400이에요.
    let asked = ts.door.count("claim");
    for pin in ["   ", "\u{feff}", " \u{feff}\u{3000}"] {
        let r = admin.post("/setup/api/claim", &json!({ "admin_pin": pin }));
        assert_eq!(r.status, 400, "{pin:?}");
        assert_eq!(error_field(&r), json!("admin_pin"), "{pin:?}");
        assert_eq!(
            r.json()["error"]["message"],
            "관리자 비밀번호를 넣어 주세요"
        );
        let r = setup.post("/setup/api/login", &json!({ "admin_pin": pin }));
        assert_eq!(r.status, 400, "{pin:?}");
        assert_eq!(
            r.json()["error"]["message"],
            "관리자 비밀번호를 넣어 주세요"
        );
    }
    assert_eq!(ts.door.count("claim"), asked);
    let r = admin.post("/setup/api/claim", &json!({ "admin_pin": "123987" }));
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "bad_credentials");
    let js = String::from_utf8(setup.get("/setup.js").body).expect("UTF-8");
    assert!(js.contains("새로 시작"));
    assert!(js.contains("이 PC를 재고 서버로"));
}

/// 켠 뒤의 `hello` 돌기와 claim 뒤의 `hello`가 겹쳐도 판 번호는 한 번만 새로 만들어요.
#[test]
fn claim_rotates_once() {
    let ts = new_server(None);
    let setup = ts.setup();
    ts.door.set_mode(FakeMode::NotActive);
    connect(&setup);
    assert!(ts.state.mode.not_active());
    ts.door.set_mode(FakeMode::Normal);
    let st = Arc::clone(&ts.state);
    ts.run(async move {
        let tasks: Vec<_> = (0..8)
            .map(|_| {
                let st = Arc::clone(&st);
                tokio::spawn(async move { jobs::hello_once(&st).await })
            })
            .collect();
        for t in tasks {
            t.await.expect("hello");
        }
    });
    let rotated = ts
        .log
        .lines()
        .iter()
        .filter(|l| l.contains(" mode ") && l.contains("to=normal") && l.contains("result=ok"))
        .count();
    assert_eq!(rotated, 1, "판 번호를 새로 만든 수");
    assert!(!ts.state.mode.not_active());
}

/// 입구의 `claim`은 됐는데 바로 뒤의 `hello`가 안 되면 답은 200에 `mode: "not_active"`이고 단추는 그대로예요. 설치 화면은
/// 이 `mode`를 보고 '한 번 더 눌러요'라고 해요(검토 OPSSAFE-3). 말한 대로 다시 누르면 이어서 돼요.
#[test]
fn claim_with_late_hello_can_be_pressed_again() {
    let ts = new_server(None);
    let setup = ts.setup();
    ts.door.set_mode(FakeMode::NotActive);
    connect(&setup);
    ts.door.set_op_mode("hello", FakeMode::NoAnswer);
    let r = setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "claimed": true, "mode": "not_active" }));
    let v = setup.get("/setup/api/state").json();
    assert_eq!(v["claim_button"], json!("new"), "{v}");
    assert_eq!(v["door"]["state"], json!("unreachable"), "{v}");
    ts.door.set_op_mode("hello", FakeMode::Normal);
    let r = setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.json(), json!({ "claimed": true, "mode": "normal" }));
    let v = setup.get("/setup/api/state").json();
    assert_eq!(v["claim_button"], Value::Null, "{v}");
}

#[test]
fn finish_refused_until_ready() {
    let ts = new_server(None);
    let setup = ts.setup();
    let r = setup.post("/setup/api/finish", &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    assert_eq!(error_field(&r), json!("door"));
    ts.door.set_mode(FakeMode::NotActive);
    connect(&setup);
    let r = setup.post("/setup/api/finish", &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(error_field(&r), json!("claim"));
    setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    let r = setup.post("/setup/api/finish", &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(error_field(&r), json!("public_url"));
    assert!(ops::setup_done_at(&ts.state.cfg).is_none());
}

/// 설치 화면 ①②③과 [설치 마치기]까지 하고 첫 백업을 기다려요 → 끝낸 브라우저의 세션 손님.
fn finished(ts: &TestServer) -> Http {
    let setup = ts.setup();
    ts.door.set_mode(FakeMode::NotActive);
    assert_eq!(connect(&setup).json()["result"], json!("not_active"));
    let r = setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200);
    let r = setup.post("/setup/api/public-url", &json!({ "url": PUBLIC }));
    assert_eq!(r.status, 200);
    let r = setup.post("/setup/api/finish", &json!({}));
    assert_eq!(r.status, 200);
    wait_until("첫 백업", Duration::from_secs(10), || {
        ts.door
            .drive_status()
            .is_some_and(|s| s["reason"] == json!("start"))
    });
    let cookie = r.cookie(SETUP_COOKIE).expect("끝내기 세션");
    ts.setup().with_cookie(&format!("{SETUP_COOKIE}={cookie}"))
}

/// 점검 DOOR-1: 설치를 마친 서버에서도 ①의 [연결 확인]으로 새 한 줄을 넣을 수 있어요(세션이 있어야 해요).
#[test]
fn connect_again_after_finish() {
    let ts = new_server(None);
    let admin = finished(&ts);
    // 출퇴근에서 [새 키 만들기]를 눌렀어요: 입구가 `bad_key`로 답해요.
    ts.door.set_mode(FakeMode::BadKey);
    ts.hello_now();
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["setup_done"], json!(true));
    assert_eq!(v["door"]["state"], json!("bad_key"));
    // 세션 없이는 안 돼요.
    ts.door.set_mode(FakeMode::Normal);
    let r = connect(&ts.setup());
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "unauthorized");
    // 새 한 줄 → 다시 닿아요. 재고 서버 자리도 그대로예요.
    let r = connect(&admin);
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "result": "ok" }));
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["door"]["state"], json!("ok"));
    assert_eq!(v["mode"], json!("normal"));
    assert_eq!(v["setup_done"], json!(true));
}

/// 점검 OPS-5: 연결 키가 바뀌면 관리자 비밀번호 로그인(입구를 불러요)은 안 돼요. `설치.cmd` 메뉴 2의 한 번
/// 열쇠로 들어와 ①에 새 한 줄을 넣으면 그 뒤의 입구 부름은 새 키로 가요.
#[test]
fn connect_after_setup() {
    let ts = new_server(None);
    finished(&ts);
    let epoch = ts.state.settings.epoch();
    // 가짜 입구의 키는 못 바꿔서, 서버가 가진 키를 옛 값(지어낸 43자)으로 돌려 "출퇴근 키만 새로 바뀐" 사이를 만들어요.
    let old_key = "oldDoorKey-9876543210_abcdefghijklmnopqrstu";
    assert_eq!(old_key.len(), KEY.len());
    ts.write(|tx| {
        tx.execute(
            "UPDATE settings SET value = ?1 WHERE key = 'door_key'",
            [json!(old_key).to_string()],
        )
    })
    .expect("옛 키");
    ts.run(ts.state.settings.reload(&ts.state.db))
        .expect("다시 읽기");
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(old_key));
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    let r = ts
        .setup()
        .post("/setup/api/login", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 503, "키가 다르면 로그인도 입구에서 막혀요");
    assert_eq!(r.code(), "attendance_down");
    // 설치.cmd 메뉴 2: 한 번 열쇠로 들어와요.
    let one = write_one_time_key(&ts.state.cfg, ts.state.clock.now_ms()).expect("한 번 열쇠");
    let r = ts.setup().get(&format!("/?k={one}"));
    assert_eq!(r.status, 303);
    let cookie = r.cookie(SETUP_COOKIE).expect("세션 쿠키");
    let inside = ts.setup().with_cookie(&format!("{SETUP_COOKIE}={cookie}"));
    let v = inside.get("/setup/api/state").json();
    assert_eq!(v["setup_done"], json!(true));
    assert_eq!(v["need_login"], json!(false));
    assert_eq!(v["door"]["state"], json!("bad_key"));
    // ①에 새 한 줄 → [연결 확인].
    let r = connect(&inside);
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "result": "ok" }));
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    assert_eq!(ts.state.settings.epoch(), epoch, "판 번호는 그대로");
    // 그 뒤의 입구 부름은 새 키로 가요: `hello`도 관리자 로그인도 돼요.
    ts.hello_now();
    let v = inside.get("/setup/api/state").json();
    assert_eq!(v["door"]["state"], json!("ok"));
    assert_eq!(v["mode"], json!("normal"));
    admin_session(&ts);
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(KEY), "로그에 공유 키");
    assert!(!lines.contains(old_key), "로그에 옛 키");
}

/// 점검 MFLOWOPS-1 · MDOCSA-1: 설치를 마치고 연결이 되는 서버에서 틀린 한 줄을 붙여 넣으면, 그 한 줄로 먼저 해 보고
/// 안 되면 예전 연결을 그대로 둬요(`kept_old`). 재고 서버 자리도, 판 번호도 그대로예요.
#[test]
fn connect_bad_line_after_finish_keeps_old() {
    let ts = new_server(None);
    let admin = finished(&ts);
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    let epoch = ts.state.settings.epoch();
    assert_eq!(ts.state.door.status().state.as_str(), "ok");
    // 옛 카톡에 남은 다른 키의 한 줄(지어낸 43자).
    let stale_key = "staleDoorKey-9876543210_abcdefghijklmnopqrs";
    assert_eq!(stale_key.len(), KEY.len());
    let r = admin.post(
        "/setup/api/connect",
        &json!({ "line": format!("{URL}#gpinv1.{stale_key}") }),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "result": "bad_key", "kept_old": true }));
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["door"]["state"], json!("ok"), "예전 연결은 그대로 돼요");
    // 다른 배포 주소가 답이 없어도 예전 연결을 둬요.
    ts.door.set_mode(FakeMode::NoAnswer);
    let other = "https://script.google.com/macros/s/AKfycbOTHERDEPLOY_0-2/exec";
    let r = admin.post(
        "/setup/api/connect",
        &json!({ "line": format!("{other}#gpinv1.{KEY}") }),
    );
    let v = r.json();
    assert_eq!(v["result"], json!("down"));
    assert_eq!(v["door_state"], json!("unreachable"));
    assert_eq!(v["kept_old"], json!(true));
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
    // 이 PC가 재고 서버가 아닌 다른 출퇴근(시험용 사본)의 한 줄: 서버는 '재고 서버 아님'이 되지 않아요.
    ts.door.set_mode(FakeMode::NotActive);
    let r = admin.post(
        "/setup/api/connect",
        &json!({ "line": format!("{other}#gpinv1.{KEY}") }),
    );
    assert_eq!(
        r.json(),
        json!({ "result": "not_active", "kept_old": true })
    );
    assert!(!ts.state.mode.not_active(), "재고 서버 자리 그대로");
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
    // 다음 `hello`도 예전 연결로 되고, 판 번호를 새로 만들지 않아요(세션이 끝나지 않아요).
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["door"]["state"], json!("ok"));
    assert_eq!(v["mode"], json!("normal"));
    assert_eq!(ts.state.settings.epoch(), epoch, "판 번호 그대로");
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(KEY), "로그에 공유 키");
    assert!(!lines.contains(stale_key), "로그에 붙여 넣은 키");
}

/// 점검 MFLOWOPS-1: 설치를 마치고 연결이 아직 되는 서버(상태 `ok`)에 맞는 새 한 줄을 넣으면, 그 한 줄로 한 번만
/// 해 보고 된 그 값을 넣어요. 출퇴근에서 [새 키 만들기]를 누르고 곧바로 [연결 확인]을 눌러 아직 입구 부름이 없던
/// 때예요. 판 번호도, 재고 서버 자리도 그대로예요.
#[test]
fn connect_new_line_while_working_saves_it() {
    let ts = new_server(None);
    let admin = finished(&ts);
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    assert_eq!(ts.state.door.status().state.as_str(), "ok");
    let epoch = ts.state.settings.epoch();
    // 서버가 가진 키만 옛 값(지어낸 43자)으로 바꾸고 `hello`는 부르지 않아요: 상태는 아직 `ok`예요.
    let old_key = "oldDoorKey-9876543210_abcdefghijklmnopqrstu";
    assert_eq!(old_key.len(), KEY.len());
    ts.write(|tx| {
        tx.execute(
            "UPDATE settings SET value = ?1 WHERE key = 'door_key'",
            [json!(old_key).to_string()],
        )
    })
    .expect("옛 키");
    ts.run(ts.state.settings.reload(&ts.state.db))
        .expect("다시 읽기");
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(old_key));
    assert_eq!(ts.state.door.status().state.as_str(), "ok");
    // 맞는 새 한 줄 → 그 한 줄로 `hello` 한 번(옛 키였다면 입구가 `bad_key`로 답해요) → 넣어요.
    let hellos = ts.door.count("hello");
    let r = connect(&admin);
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "result": "ok" }), "kept_old 없음");
    assert_eq!(ts.door.count("hello"), hellos + 1, "hello는 한 번만");
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
    assert_eq!(ts.state.settings.epoch(), epoch, "판 번호 그대로");
    assert!(!ts.state.mode.not_active(), "재고 서버 자리 그대로");
    // 같은 키로 다른 배포 주소(주소만 바뀜)도 해 보고 된 주소를 넣어요.
    let other = "https://script.google.com/macros/s/AKfycbOTHERDEPLOY_0-2/exec";
    let r = admin.post(
        "/setup/api/connect",
        &json!({ "line": format!("{other}#gpinv1.{KEY}") }),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "result": "ok" }));
    assert_eq!(ts.door.count("hello"), hellos + 2, "hello는 한 번만");
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(other));
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    assert_eq!(ts.state.settings.epoch(), epoch, "판 번호 그대로");
    // 그 뒤의 입구 부름도 돼요.
    ts.hello_now();
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["door"]["state"], json!("ok"));
    assert_eq!(v["mode"], json!("normal"));
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(KEY), "로그에 공유 키");
    assert!(!lines.contains(old_key), "로그에 옛 키");
}

/// 점검 MDOCSA-1: 예전 연결이 이미 안 되면(출퇴근에서 [새 키 만들기]를 눌렀을 때) 붙여 넣은 한 줄은 처음 설치처럼
/// 넣고 나서 해 봐요. 그 한 줄이 틀려도 넣은 값이 남아요(다시 붙여 넣으면 덮어써요).
#[test]
fn connect_after_finish_when_old_is_broken_keeps_new() {
    let ts = new_server(None);
    let admin = finished(&ts);
    ts.door.set_mode(FakeMode::BadKey);
    ts.hello_now();
    assert_eq!(ts.state.door.status().state.as_str(), "bad_key");
    let new_key = "newDoorKey-0123456789_abcdefghijklmnopqrstu";
    assert_eq!(new_key.len(), KEY.len());
    let r = admin.post(
        "/setup/api/connect",
        &json!({ "line": format!("{URL}#gpinv1.{new_key}") }),
    );
    assert_eq!(r.json(), json!({ "result": "bad_key" }), "kept_old 없음");
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(new_key));
    // 맞는 한 줄 → 다시 닿아요.
    ts.door.set_mode(FakeMode::Normal);
    assert_eq!(connect(&admin).json(), json!({ "result": "ok" }));
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
}

/// 3차 점검 A5-setup-2: 연결 상태가 '닿지 않음'처럼 키가 틀린 것이 아닌 때도, 다른 한 줄은 먼저 그 한 줄로 해 보고 된
/// 때만 넣어요(예전 연결은 살아 있을 수 있어요). 해 보지도 못했으면 예전 연결을 그대로 두고 `checked: false`예요.
/// 맞는 새 한 줄이 되면 넣고 연결 상태도 바로 새로 봐요.
#[test]
fn connect_bad_line_while_unreachable_keeps_old() {
    let ts = new_server(None);
    let admin = finished(&ts);
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    let epoch = ts.state.settings.epoch();
    // 구글이 답하지 않아 '출퇴근 연결이 안 돼요' 띠가 떠요.
    ts.door.set_mode(FakeMode::NoAnswer);
    ts.hello_now();
    assert_eq!(ts.state.door.status().state.as_str(), "unreachable");
    // 예전에 시험하던 출퇴근 사본의 한 줄(지어낸 43자 키).
    let stale_key = "staleDoorKey-9876543210_abcdefghijklmnopqrs";
    assert_eq!(stale_key.len(), KEY.len());
    let r = admin.post(
        "/setup/api/connect",
        &json!({ "line": format!("{URL}#gpinv1.{stale_key}") }),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["result"], json!("down"), "{v}");
    assert_eq!(v["door_state"], json!("unreachable"), "{v}");
    assert_eq!(v["kept_old"], json!(true), "{v}");
    assert_eq!(v["checked"], json!(false), "{v}");
    assert_eq!(ts.state.settings.door_url().as_deref(), Some(URL));
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    // 구글이 돌아오면 예전 연결로 그대로 돼요. 재고 서버 자리도 판 번호도 그대로예요.
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    let v = admin.get("/setup/api/state").json();
    assert_eq!(v["door"]["state"], json!("ok"));
    assert_eq!(v["mode"], json!("normal"));
    assert_eq!(ts.state.settings.epoch(), epoch, "판 번호 그대로");
    // 같은 때에 키가 정말 바뀌었으면(서버 키만 옛 값으로 돌려 만들어요) 맞는 새 한 줄은 해 본 뒤 넣고, 연결 상태도
    // 바로 '됨'이에요.
    let old_key = "oldDoorKey-9876543210_abcdefghijklmnopqrstu";
    ts.write(|tx| {
        tx.execute(
            "UPDATE settings SET value = ?1 WHERE key = 'door_key'",
            [json!(old_key).to_string()],
        )
    })
    .expect("옛 키");
    ts.run(ts.state.settings.reload(&ts.state.db))
        .expect("다시 읽기");
    ts.door.set_mode(FakeMode::NoAnswer);
    ts.hello_now();
    assert_eq!(ts.state.door.status().state.as_str(), "unreachable");
    ts.door.set_mode(FakeMode::Normal);
    let r = connect(&admin);
    assert_eq!(r.json(), json!({ "result": "ok" }), "kept_old 없음");
    assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    assert_eq!(ts.state.door.status().state.as_str(), "ok");
    assert_eq!(ts.state.settings.epoch(), epoch, "판 번호 그대로");
    assert!(!ts.state.mode.not_active(), "재고 서버 자리 그대로");
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(KEY), "로그에 공유 키");
    assert!(!lines.contains(stale_key), "로그에 붙여 넣은 키");
}

/// 3차 점검 A5-setup-2(검토 반영): 새 한 줄의 배포가 분명히 답했는데 그 한 줄로는 안 되는 때(오래된 배포 · 접근
/// 설정)는 예전 연결을 두지만 '해 보지 못했어요'(`checked: false`)가 아니에요. 닿지 않음 · 사용량 넘침처럼 잠깐인
/// 실패만 `checked: false`예요.
#[test]
fn connect_bad_line_answered_keeps_old_as_checked() {
    use goodphone_server::door::DoorState;
    let ts = new_server(None);
    let admin = finished(&ts);
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    let stale_key = "staleDoorKey-9876543210_abcdefghijklmnopqrs";
    let line = format!("{URL}#gpinv1.{stale_key}");
    let unknown_op = json!({ "ok": false, "code": "unknown_op" });
    for (mode, state, checked) in [
        (
            FakeMode::NonJson(DoorState::OldDeploy),
            "old_deploy",
            Value::Null,
        ),
        (FakeMode::Raw(unknown_op), "old_deploy", Value::Null),
        (
            FakeMode::NonJson(DoorState::AccessSetting),
            "access_setting",
            Value::Null,
        ),
        (FakeMode::NonJson(DoorState::Quota), "quota", json!(false)),
        (FakeMode::NoAnswer, "unreachable", json!(false)),
    ] {
        ts.door.set_mode(mode);
        let v = admin
            .post("/setup/api/connect", &json!({ "line": line }))
            .json();
        assert_eq!(v["result"], json!("down"), "{v}");
        assert_eq!(v["door_state"], json!(state), "{v}");
        assert_eq!(v["kept_old"], json!(true), "{v}");
        assert_eq!(v["checked"], checked, "{v}");
        assert_eq!(ts.state.settings.door_key().as_deref(), Some(KEY));
    }
}

#[test]
fn restore_flow() {
    // 옛 서버: 설치 화면으로 연결 → claim → 공개 주소 → 묶음 → 끝내기(첫 백업).
    let ts1 = new_server(None);
    let setup1 = ts1.setup();
    ts1.door.set_mode(FakeMode::NotActive);
    connect(&setup1);
    setup1.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    setup1.post("/setup/api/public-url", &json!({ "url": PUBLIC }));
    seed::place(&ts1, "본점", 0);
    seed::batch(
        &ts1,
        "본점",
        "stock",
        &[("samsung", "8880001", None), ("samsung", "8880002", None)],
        "2026-12-04",
    );
    assert_eq!(setup1.post("/setup/api/finish", &json!({})).status, 200);
    wait_until("옛 서버의 첫 백업", Duration::from_secs(10), || {
        ts1.door
            .drive_status()
            .is_some_and(|s| s["reason"] == json!("start"))
    });
    let epoch1 = ts1.state.settings.epoch();

    // 새 서버: 같은 입구, 아직 재고 서버 아님.
    let ts2 = new_server(Some((&ts1.door, &ts1.clock)));
    let setup2 = ts2.setup();
    ts2.door.set_mode(FakeMode::NotActive);
    assert_eq!(connect(&setup2).json()["result"], json!("not_active"));
    // 검토 OPS-3: 되살린 적이 없는 서버의 '되살린 때'는 null이에요(칸은 있어요).
    let v = setup2.get("/setup/api/state").json();
    assert!(v.get("restored_at").is_some_and(Value::is_null), "{v}");
    let r = setup2.post(
        "/setup/api/restore/list",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200);
    let list = r.json();
    assert_eq!(list["current_epoch"], json!(epoch1));
    assert_eq!(list["epochs"][0]["epoch"], json!(epoch1));
    let r = setup2.post("/setup/api/restore/list", &json!({ "admin_pin": "123987" }));
    assert_eq!(r.status, 401);
    // 목록에 없는 판 번호 → 409.
    let r = setup2.post(
        "/setup/api/restore/start",
        &json!({ "admin_pin": ADMIN_PIN, "epoch": "0".repeat(32) }),
    );
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    let r = setup2.post(
        "/setup/api/restore/start",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["started"], json!(true));
    assert_eq!(v["pick"]["epoch"], json!(epoch1));
    wait_until("되살리기 맞춤", Duration::from_secs(30), || {
        setup2.get("/setup/api/restore/progress").json()["state"] == json!("staged")
    });
    wait_until("다시 켜기 요청", Duration::from_secs(10), || {
        ts2.state.core.exit_requested() == Some(3)
    });
    let ts2 = ts2.restart();
    let rows = |ts: &TestServer| {
        ts.read(|c| {
            let mut stmt = c
                .prepare("SELECT batch_id, brand, number FROM units ORDER BY number")
                .expect("문");
            let rows = stmt
                .query_map([], |r| {
                    Ok(format!(
                        "{}/{}/{}",
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?
                    ))
                })
                .expect("읽기");
            rows.collect::<Result<Vec<_>, _>>().expect("줄")
        })
    };
    let restored = rows(&ts2);
    assert_eq!(restored.len(), 2);
    assert_eq!(restored, rows(&ts1));
    assert_eq!(ts2.state.settings.public_url().as_deref(), Some(PUBLIC));
    assert_eq!(ts2.state.settings.door_key().as_deref(), Some(KEY));
    let v = ts2.setup().get("/setup/api/state").json();
    assert_eq!(v["setup_done"], json!(false), "설치 끝은 이 PC의 파일");
    // 점검 OPS-3: 다시 켜진 서버는 세션 없이도 답하고, ②의 단추는 [이 PC를 재고 서버로]로 바뀌어요.
    assert_eq!(v["claim_button"], json!("this_pc"));
    assert_eq!(v["restore"]["state"], json!("idle"));
    assert_eq!(v["restore"]["photos_skipped"], json!(0));
    assert_eq!(v["restore_failed"], json!(false));
    // 검토 OPS-3: 정말 되살아났으면 '되살린 때'가 생겨요. 설치 화면은 이 값이 달라졌을 때만 '되살렸어요'라고 해요.
    assert!(v["restored_at"].is_i64(), "{v}");
    let p = ts2.setup().get("/setup/api/restore/progress");
    assert_eq!(p.status, 200);
    assert_eq!(p.json()["state"], json!("idle"));
}

/// 설치 전 점검 OPSSAFE-3: 고장 난 PC를 바꾸면서 ②의 [새로 시작]을 먼저 눌러도 [끝내기] 전에는 되살릴 수 있어요. 빈 서버의
/// 백업이 아직 없어서, 판 번호를 안 골라도 옛 PC의 백업을 골라요.
#[test]
fn restore_after_new_start_picks_the_old_backup() {
    let ts1 = new_server(None);
    seed::place(&ts1, "본점", 0);
    seed::batch(
        &ts1,
        "본점",
        "stock",
        &[("samsung", "8880011", None)],
        "2026-12-04",
    );
    finished(&ts1);
    let epoch1 = ts1.state.settings.epoch();

    let ts2 = new_server(Some((&ts1.door, &ts1.clock)));
    let setup2 = ts2.setup();
    ts2.door.set_mode(FakeMode::NotActive);
    assert_eq!(connect(&setup2).json()["result"], json!("not_active"));
    assert_eq!(
        setup2.get("/setup/api/state").json()["claim_button"],
        json!("new")
    );
    let r = setup2.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200);
    let v = setup2.get("/setup/api/state").json();
    assert_eq!(v["claim_button"], Value::Null);
    assert_eq!(v["setup_done"], json!(false));
    // 설치 화면은 이 두 값으로 되살리기 칸을 계속 보여요.
    assert_eq!(v["door_set"], json!(true));
    assert_eq!(v["door"]["state"], json!("ok"));
    let r = setup2.post(
        "/setup/api/restore/list",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200);
    let list = r.json();
    let epochs = list["epochs"].as_array().expect("판 번호들");
    assert_eq!(epochs.len(), 1, "{list}");
    assert_eq!(epochs[0]["epoch"], json!(epoch1));
    // 화면이 빈 백업을 알아보게 쓰는 크기.
    assert!(
        epochs[0]["fulls"][0]["total_size"]
            .as_u64()
            .is_some_and(|n| n > 0),
        "{list}"
    );
    let r = setup2.post(
        "/setup/api/restore/start",
        &json!({ "admin_pin": ADMIN_PIN, "epoch": null }),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["pick"]["epoch"], json!(epoch1));
    wait_until("다시 켜기 요청", Duration::from_secs(30), || {
        ts2.state.core.exit_requested() == Some(3)
    });
    let ts2 = ts2.restart();
    let v = ts2.setup().get("/setup/api/state").json();
    assert!(v["restored_at"].is_i64(), "{v}");
    assert_eq!(v["setup_done"], json!(false));
    let numbers: Vec<String> = ts2.read(|c| {
        let mut stmt = c.prepare("SELECT number FROM units").expect("문");
        let rows = stmt.query_map([], |r| r.get(0)).expect("읽기");
        rows.collect::<Result<_, _>>().expect("줄")
    });
    assert_eq!(numbers, ["8880011"]);
}

/// 설치 전 점검 OPSSAFE-3: [새로 시작]에 이어 ⑤ [끝내기]까지 누르면 '지금' 백업이 빈 서버의 것이에요(화면이 그것을 먼저 골라
/// 둬요). 그때도 옛 PC의 백업을 고르면 되살아나고, ②의 단추와 ⑤는 더 누를 것이 없어요(안내서의 'PC가 고장 났어요' ③~⑤).
#[test]
fn restore_after_finish_by_picking_the_old_backup() {
    let ts1 = new_server(None);
    seed::place(&ts1, "본점", 0);
    seed::batch(
        &ts1,
        "본점",
        "stock",
        &[("samsung", "8880021", None)],
        "2026-12-04",
    );
    finished(&ts1);
    let epoch1 = ts1.state.settings.epoch();

    let ts2 = new_server(Some((&ts1.door, &ts1.clock)));
    let admin = finished(&ts2);
    let list = || {
        let pin = json!({ "admin_pin": ADMIN_PIN });
        admin.post("/setup/api/restore/list", &pin).json()
    };
    wait_until("빈 서버의 첫 백업", Duration::from_secs(10), || {
        list()["epochs"].as_array().is_some_and(|e| e.len() == 2)
    });
    assert_eq!(list()["current_epoch"], json!(ts2.state.settings.epoch()));
    let r = admin.post(
        "/setup/api/restore/start",
        &json!({ "admin_pin": ADMIN_PIN, "epoch": epoch1 }),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["pick"]["epoch"], json!(epoch1));
    wait_until("다시 켜기 요청", Duration::from_secs(30), || {
        ts2.state.core.exit_requested() == Some(3)
    });
    let ts2 = ts2.restart();
    let v = admin_session(&ts2).get("/setup/api/state").json();
    assert!(v["restored_at"].is_i64(), "{v}");
    assert_eq!(v["claim_button"], Value::Null);
    assert_eq!(v["setup_done"], json!(true));
    let numbers: Vec<String> = ts2.read(|c| {
        let mut stmt = c.prepare("SELECT number FROM units").expect("문");
        let rows = stmt.query_map([], |r| r.get(0)).expect("읽기");
        rows.collect::<Result<_, _>>().expect("줄")
    });
    assert_eq!(numbers, ["8880021"]);
}

#[test]
fn public_url_rules() {
    let ts = new_server(None);
    let setup = ts.setup();
    for url in [
        "http://inv.example.com",
        "https://shop.example.com",
        "https://inv.example.com/x",
        "https://inv.example.com:8443",
        "https://inv",
        "",
    ] {
        let r = setup.post("/setup/api/public-url", &json!({ "url": url }));
        assert_eq!(r.status, 400, "{url}");
        assert_eq!(error_field(&r), json!("url"), "{url}");
    }
    assert!(ts.state.settings.public_url().is_none());
    // 입구가 안 닿아도 저장은 돼요.
    ts.door.set_mode(FakeMode::NoAnswer);
    let r = setup.post("/setup/api/public-url", &json!({ "url": PUBLIC }));
    assert_eq!(r.status, 200);
    assert_eq!(ts.state.settings.public_url().as_deref(), Some(PUBLIC));
    // 공개 주소를 입구가 모르면 `no_public_url`.
    ts.door.set_mode(FakeMode::Normal);
    connect(&setup);
    let v = setup.post("/setup/api/probe", &json!({})).json();
    assert_eq!(
        v,
        json!({ "reachable": false, "reason": "no_public_url" }),
        "{v}"
    );
}

/// 전체 점검 I4: 앞뒤 빈칸·끝의 `/` 하나·대문자는 다듬어 저장하고 입구에도 다듬은 주소를 알려요. 맞는 주소는
/// 그대로예요.
#[test]
fn public_url_tidied_before_saving() {
    let ts = new_server(None);
    let setup = ts.setup();
    connect(&setup);
    let r = setup.post(
        "/setup/api/public-url",
        &json!({ "url": "  HTTPS://INV.Example.com/ " }),
    );
    assert_eq!(r.status, 200);
    assert_eq!(ts.state.settings.public_url().as_deref(), Some(PUBLIC));
    assert_eq!(ts.door.public_url().as_deref(), Some(PUBLIC));
    let r = setup.post("/setup/api/public-url", &json!({ "url": PUBLIC }));
    assert_eq!(r.status, 200);
    assert_eq!(ts.state.settings.public_url().as_deref(), Some(PUBLIC));
}

/// 전체 점검 I4: 다듬어도 꼴이 아니면 400 `field: "url"`이고, 무엇이 틀렸는지 꼴을 알려 줘요.
#[test]
fn public_url_wrong_form_says_form() {
    let ts = new_server(None);
    let setup = ts.setup();
    for url in [
        "http://inv.example.com",
        "https://shop.example.com",
        "https://inv.example.com/pc",
    ] {
        let r = setup.post("/setup/api/public-url", &json!({ "url": url }));
        assert_eq!(r.status, 400, "{url}");
        assert_eq!(error_field(&r), json!("url"), "{url}");
        assert_eq!(
            r.json()["error"]["message"],
            json!("공개 주소는 https://inv.도메인 꼴로 넣어 주세요(끝에 / 없이)"),
            "{url}"
        );
    }
    assert!(ts.state.settings.public_url().is_none());
}

#[test]
fn checks_shape() {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        ..Opts::default()
    });
    seed::office(&ts, &["박시험"]);
    let setup = ts.setup();
    let v = setup.get("/setup/api/checks").json();
    let keys: Vec<&String> = v.as_object().expect("객체").keys().collect();
    assert_eq!(keys.len(), 4, "{v}");
    assert_eq!(v["office_names"], json!(["박시험"]));
    assert!(v["unmapped"].is_array());
    assert_eq!(v["pending_browsers"], json!(0));
    assert_eq!(v["pc_url"], Value::Null);
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO settings(key, value) VALUES ('public_url', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [json!(PUBLIC).to_string()],
        )?;
        tx.execute(
            "INSERT INTO devices(kind, install_id, state, first_seen_at, last_seen_at)
             VALUES ('pc', 'browser-test-1', 'pending', 1, 1)",
            [],
        )
    })
    .expect("넣기");
    ts.run(ts.state.settings.reload(&ts.state.db))
        .expect("다시 읽기");
    let v = setup.get("/setup/api/checks").json();
    assert_eq!(v["pending_browsers"], json!(1));
    assert_eq!(v["pc_url"], json!(format!("{PUBLIC}/pc")));
}

#[test]
fn status_and_update_now() {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        ..Opts::default()
    });
    let setup = ts.setup();
    let r = setup.get("/setup/api/status");
    assert_eq!(r.status, 200);
    let text = String::from_utf8(r.body.clone()).expect("UTF-8");
    let mut at = 0;
    for key in STATUS_KEYS {
        let pos = text[at..]
            .find(&format!("\"{key}\":"))
            .unwrap_or_else(|| panic!("{key}가 차례대로 없어요: {text}"));
        at += pos;
    }
    assert_eq!(r.json().as_object().expect("객체").len(), STATUS_KEYS.len());
    let r = setup.post("/setup/api/update-now", &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
}

#[test]
fn big_part_check() {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        ..Opts::default()
    });
    let setup = ts.setup();
    let r = setup.post(
        "/setup/api/big-part-check",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let admin = admin_session(&ts);
    let r = admin.post(
        "/setup/api/big-part-check",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["ok"], json!(true), "{v}");
    assert!(v["up_ms"].is_u64() && v["down_ms"].is_u64(), "{v}");
    let photos: Vec<_> = ts
        .door
        .drive_backups()
        .into_iter()
        .filter(|f| f.backup_id.starts_with("photos-"))
        .collect();
    assert_eq!(photos.len(), 1);
    assert_eq!(photos[0].parts.len(), 1);
    assert_eq!(photos[0].parts[&1].len(), 4_194_304);
    assert!(photos[0].parts[&1].starts_with(b"GPPB1\n"));
    assert_eq!(ts.door.count("backup_get"), 2);
    let runs: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM backup_runs", [], |r| r.get(0))
            .expect("세기")
    });
    assert_eq!(runs, 0, "장부에 남기지 않아요");
    ts.door.set_op_mode("backup_get", FakeMode::NoAnswer);
    let r = admin.post(
        "/setup/api/big-part-check",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["ok"], json!(false), "{v}");
    assert!(v["code"].is_string(), "{v}");
}

/// 전체 점검 M5: [큰 조각 시험]이 받아 보는 `backup_get`은 실제 되살리기처럼 뒤의 일 한도(`Background`)예요.
/// 시간은 줄여서 봐요: 사람 한도 0.5초 < 입구의 늦은 답 1초 < 뒤의 일 한도 10초(실제 8초 < 늦은 답 < 30초와
/// 같은 사이).
#[test]
fn big_part_check_waits_like_restore() {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        timing: Timing {
            door_deadline: Duration::from_millis(500),
            door_background_deadline: Duration::from_secs(10),
            ..Opts::default().timing
        },
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let admin = admin_session(&ts);
    ts.door
        .set_delay(Some("backup_get"), None, Duration::from_secs(1));
    let r = admin.post(
        "/setup/api/big-part-check",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["ok"], json!(true), "사람 한도보다 늦어도 받아요: {v}");
    assert_eq!(ts.door.count("backup_get"), 2);
}

/// 검토 GASREAL-2: 백업 목록(`backup_list`)은 드라이브에 쌓인 폴더마다 이름 · 휴지통 · 설명을 하나씩 물어서, 한 달쯤
/// 지나면 사람 한도(8초)를 넘기 쉬워요. 그러면 되살리기 목록 · [되살리기 시작] · [큰 조각 시험]이 모두 503이라 아예
/// 되살릴 수 없었어요. 이제 조각 올리기와 같은 긴 기한(2분)과 백업만의 자리로 기다려요. 시간은 줄여서 봐요: 사람 한도
/// 0.5초 < 입구의 늦은 답 1초 < 조각 올리기의 기한.
#[test]
fn backup_list_waits_longer_than_a_person() {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        timing: Timing {
            door_deadline: Duration::from_millis(500),
            ..Opts::default().timing
        },
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    ts.run(full::run_full(&ts.state)).expect("전체 백업");
    let admin = admin_session(&ts);
    ts.door
        .set_delay(Some("backup_list"), None, Duration::from_secs(1));
    let post = |path: &str| {
        let r = admin.post(path, &json!({ "admin_pin": ADMIN_PIN }));
        assert_eq!(r.status, 200, "{path}: {}", r.code());
        r.json()
    };
    let list = post("/setup/api/restore/list");
    assert_eq!(list["epochs"][0]["fulls"].as_array().map_or(0, Vec::len), 1);
    let v = post("/setup/api/big-part-check");
    assert_eq!(v["ok"], json!(true), "{v}");
    let v = post("/setup/api/restore/start");
    assert_eq!(v["started"], json!(true), "{v}");
    assert_eq!(ts.door.count("backup_list"), 3, "한 번씩만 물어요");
    wait_until("되살리기 맞춤", Duration::from_secs(30), || {
        admin.get("/setup/api/restore/progress").json()["state"] == json!("staged")
    });
}

/// 새 눈 검토(3차 점검 A3-auth-2): [큰 조각 시험]도 사람이 넣은 관리자 비밀번호를 입구(`backup_get`)로 보내요. 입구는
/// 이 틀림도 관리자 창에서 세는데 서버는 막힘을 보지도 틀림을 적지도 않아서, 서버 셈이 찬 뒤에도 이 길로 입구의 열한
/// 번째에 닿았어요. 이제 올리기 전에 비밀번호를 먼저 확인해요(설치 화면의 다른 길과 같은 셈). 틀리면 4MB를 올리지 않고
/// 그 자리에서 401이고, 모두의 열 번이 차면 입구에 묻지 않고 429예요.
#[test]
fn big_part_check_counts_the_admin_pin() {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let admin = admin_session(&ts);
    let photos = |ts: &TestServer| {
        ts.door
            .drive_backups()
            .into_iter()
            .filter(|f| f.backup_id.starts_with("photos-"))
            .count()
    };
    for round in 0..2 {
        for i in 0..5 {
            let r = admin.post(
                "/setup/api/big-part-check",
                &json!({ "admin_pin": "123987" }),
            );
            assert_eq!(r.status, 401, "{round} {i}: {}", r.code());
            assert_eq!(r.code(), "bad_credentials", "{round} {i}");
        }
        // (관리자, 설치 화면) 짝 잠금은 10분이에요.
        ts.advance(Duration::from_secs(601));
    }
    assert_eq!(ts.door.admin_fail_count(), 10);
    let r = admin.post(
        "/setup/api/big-part-check",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 429, "{}", r.code());
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["scope"], "all");
    assert_eq!(ts.door.count("backup_get"), 0);
    assert_eq!(photos(&ts), 0, "틀린 비밀번호로 4MB를 올렸어요");
    assert_eq!(ts.door.admin_fail_count(), 10);
    assert!(ts.door.door_alerts().is_empty());
}

#[test]
fn admin_pin_not_logged() {
    let ts = new_server(None);
    let setup = ts.setup();
    ts.door.set_mode(FakeMode::NotActive);
    connect(&setup);
    setup.post(
        "/setup/api/restore/list",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    setup.post("/setup/api/claim", &json!({ "admin_pin": "123987" }));
    setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    setup.post("/setup/api/public-url", &json!({ "url": PUBLIC }));
    setup.post("/setup/api/finish", &json!({}));
    let admin = admin_session(&ts);
    admin.post(
        "/setup/api/big-part-check",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    ts.settle_alerts();
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(ADMIN_PIN), "로그에 관리자 비밀번호");
    assert!(!lines.contains("123987"), "로그에 틀린 비밀번호");
    assert!(!lines.contains(KEY), "로그에 공유 키");
    for s in ts.door.seen() {
        let text = s.fields.to_string();
        assert!(!text.contains(ADMIN_PIN), "{}: {text}", s.op);
    }
}
