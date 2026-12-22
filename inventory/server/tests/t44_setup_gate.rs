//! 계획 3a Task 12: 설치 화면 47181의 문지기(Host·전달 머리글·Origin·관리자 비밀번호·한 번 열쇠)와 화면 파일.

use goodphone_server::door::fake::FakeMode;
use goodphone_server::install::{setup_url, SETUP_BASE};
use goodphone_server::ops;
use goodphone_server::setup::gate::{
    one_time_key_file, write_one_time_key, FORWARD_HEADERS, SETUP_COOKIE, SETUP_KEY_MS,
    SETUP_SESSION_MS,
};
use goodphone_server::testkit::{Http, Opts, Resp, TestServer};
use serde_json::json;

const CSP: &str = "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";

fn server() -> TestServer {
    TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        ..Opts::default()
    })
}

fn port(ts: &TestServer) -> u16 {
    let base = ts.setup_base.clone().expect("47181 주소");
    base.rsplit(':')
        .next()
        .expect("포트")
        .parse()
        .expect("포트")
}

fn has_safety_headers(r: &Resp, what: &str) {
    assert_eq!(
        r.header("cache-control").as_deref(),
        Some("no-store"),
        "{what}"
    );
    assert_eq!(
        r.header("content-security-policy").as_deref(),
        Some(CSP),
        "{what}"
    );
    assert_eq!(
        r.header("x-content-type-options").as_deref(),
        Some("nosniff"),
        "{what}"
    );
    assert_eq!(
        r.header("referrer-policy").as_deref(),
        Some("no-referrer"),
        "{what}"
    );
}

#[test]
fn setup_refuses_foreign_requests() {
    let ts = server();
    let p = port(&ts);
    let setup = ts.setup();
    // 다른 Host.
    for host in [
        format!("evil.example:{p}"),
        "127.0.0.1:47180".to_string(),
        format!("127.0.0.1:{}", p.wrapping_add(1)),
        "127.0.0.1".to_string(),
    ] {
        let r = setup.with_header("Host", &host).get("/setup/api/state");
        assert_eq!(r.status, 403, "{host}");
        assert_eq!(r.code(), "forbidden", "{host}");
        has_safety_headers(&r, &host);
        let r = setup.with_header("Host", &host).get("/");
        assert_eq!(r.status, 403, "{host} /");
    }
    // localhost:<p>는 돼요.
    let r = setup
        .with_header("Host", &format!("localhost:{p}"))
        .get("/setup/api/state");
    assert_eq!(r.status, 200);
    // 전달 머리글이 하나라도 있으면 거절.
    for name in FORWARD_HEADERS {
        let r = setup.with_header(name, "1").get("/setup/api/state");
        assert_eq!(r.status, 403, "{name}");
        assert_eq!(r.code(), "forbidden", "{name}");
    }
    let login = json!({"admin_pin": "000000"});
    // 바꾸는 요청에 Origin이 없거나 다르면 거절.
    let r = setup
        .without_header("Origin")
        .post("/setup/api/login", &login);
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "bad_origin");
    has_safety_headers(&r, "bad_origin");
    let r = setup
        .with_header("Origin", &format!("http://localhost:{p}"))
        .with_header("Host", &format!("127.0.0.1:{p}"))
        .post("/setup/api/login", &login);
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "bad_origin");
    let r = setup
        .with_header("Origin", "http://evil.example")
        .post("/setup/api/login", &login);
    assert_eq!(r.code(), "bad_origin");
    // 맞는 Origin이면 문지기를 지나요(입구 답에 따라 401·200).
    let r = setup
        .with_header("Origin", &format!("http://127.0.0.1:{p}"))
        .post("/setup/api/login", &login);
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "bad_credentials");
    let r = setup.post("/setup/api/login", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 200);
    // 모든 답(404·405 포함)에 네 머리글.
    let r = setup.get("/nothing-here");
    assert_eq!(r.status, 404);
    has_safety_headers(&r, "404");
    let r = setup.request("DELETE", "/setup/api/state");
    assert_eq!(r.status, 405);
    has_safety_headers(&r, "405");
    for path in ["/", "/setup.js", "/setup.css", "/setup/api/state"] {
        let r = setup.get(path);
        assert_eq!(r.status, 200, "{path}");
        has_safety_headers(&r, path);
    }
}

fn session_cookie(r: &Resp) -> String {
    let set = r
        .set_cookies()
        .into_iter()
        .find(|c| c.starts_with(&format!("{SETUP_COOKIE}=")))
        .expect("세션 쿠키");
    assert!(set.contains("HttpOnly"), "{set}");
    assert!(set.contains("SameSite=Strict"), "{set}");
    assert!(set.contains("Path=/"), "{set}");
    assert!(!set.contains("Secure"), "{set}");
    let value = r.cookie(SETUP_COOKIE).expect("쿠키 값");
    assert_eq!(value.len(), 43);
    format!("{SETUP_COOKIE}={value}")
}

#[test]
fn open_before_setup_then_pin() {
    let ts = server();
    let setup = ts.setup();
    let r = setup.get("/setup/api/state");
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["setup_done"], json!(false));
    assert_eq!(v["need_login"], json!(false));
    assert_eq!(
        v["server_version"],
        json!(goodphone_server::server_version())
    );
    assert_eq!(setup.get("/setup/api/ping").status, 200);

    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let v = setup.get("/setup/api/state").json();
    assert_eq!(v["setup_done"], json!(true));
    assert_eq!(v["need_login"], json!(true));
    let r = setup.get("/setup/api/ping");
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "unauthorized");
    let r = setup.post("/setup/api/login", &json!({"admin_pin": "123987"}));
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "bad_credentials");
    assert!(r.set_cookies().is_empty());
    let r = setup.post("/setup/api/login", &json!({"pin": "735190"}));
    assert_eq!(r.status, 400);
    // 점검 DOOR-5: 출퇴근 입구가 빈칸으로 보는 비밀번호(빈칸만 · U+FEFF만)는 입구에 묻지 않고 400이에요.
    let asked = ts.door.count("admin");
    for pin in ["   ", "\u{feff}", " \u{feff}\u{3000}"] {
        let r = setup.post("/setup/api/login", &json!({ "admin_pin": pin }));
        assert_eq!(r.status, 400, "{pin:?}");
        assert_eq!(r.code(), "bad_request", "{pin:?}");
    }
    assert_eq!(ts.door.count("admin"), asked);
    let r = setup.post("/setup/api/login", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 200);
    let cookie = session_cookie(&r);
    let with = setup.with_cookie(&cookie);
    assert_eq!(with.get("/setup/api/ping").status, 200);
    assert_eq!(
        with.get("/setup/api/state").json()["need_login"],
        json!(false)
    );
    // 모르는 쿠키는 안 돼요.
    let r = setup
        .with_cookie(&format!("{SETUP_COOKIE}={}", "b".repeat(43)))
        .get("/setup/api/ping");
    assert_eq!(r.status, 401);
    // 30분이 지나면 끝나요(쓴다고 늘지 않아요).
    ts.clock.add(SETUP_SESSION_MS - 1_000);
    assert_eq!(with.get("/setup/api/ping").status, 200);
    ts.clock.add(1_001);
    let r = with.get("/setup/api/ping");
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "unauthorized");
    // 다시 켜면 세션은 없어요(메모리에만).
    let r = setup.post("/setup/api/login", &json!({"admin_pin": "735190"}));
    let cookie = session_cookie(&r);
    let ts = ts.restart();
    let r = ts.setup().with_cookie(&cookie).get("/setup/api/ping");
    assert_eq!(r.status, 401);
}

/// 2차 점검 MSEAMSRV-1: 설치 화면 로그인은 관리자 비밀번호를 세지 않고 입구로 보내서, 서버 PC에서 열한 번 틀리면 입구가
/// 관리자 비밀번호를 한 시간 막았어요(PC 관리자 · 백업 · 열쇠도 같이). 이제 PC 관리자 로그인과 같은 몫으로 세요.
#[test]
fn setup_login_tries_are_capped() {
    let ts = server();
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let setup = ts.setup();
    let asked = ts.door.count("admin");
    // 설치 화면은 새 브라우저 몫(1시간 네 번, 3차 점검 A3-auth-1)을 같이 써요.
    for i in 0..4 {
        let r = setup.post("/setup/api/login", &json!({"admin_pin": "123987"}));
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let r = setup.post("/setup/api/login", &json!({"admin_pin": "123987"}));
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert!(r.json()["error"].get("scope").is_none());
    assert_eq!(ts.door.count("admin"), asked + 4);
    assert_eq!(ts.door.admin_fail_count(), 4);
    // 맞는 비밀번호도 기다려요. 가장 이른 틀림이 1시간 창을 벗어나면 다시 돼요.
    let r = setup.post("/setup/api/login", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 429);
    assert_eq!(ts.door.count("admin"), asked + 4);
    ts.advance(std::time::Duration::from_secs(3600));
    let r = setup.post("/setup/api/login", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 200);
    let rows: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM login_failures WHERE who = '관리자' AND device_key = 'setup'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(rows, 4);
}

/// 3차 점검 A3-auth-2: 설치 화면의 [이 PC를 재고 서버로](`claim`)와 되살리기(목록 `backup_list`)도 관리자 비밀번호를
/// 입구로 보내요. 입구는 이 틀림도 로그인과 한 창에서 세는데 서버는 세지 않아서, 서버 셈이 찬 뒤에도 이 길로 입구의
/// 열한 번째에 닿았어요. 이제 이 틀림도 설치 화면의 틀림으로 세고, 모두의 열 번이 차면 입구에 묻지 않아요. 설치 화면
/// 세션은 이미 믿는 자리(설치 화면 로그인이나 설치.cmd 2)라 새 브라우저 몫(1시간 네 번)은 보지 않고 (관리자, 설치 화면)
/// 짝 잠금(10분에 다섯 번)과 모두의 열 번만 봐요(새 눈 검토: 새 브라우저 몫으로 막으니 설치 중 네 번 틀리거나 밖의 새
/// 브라우저가 네 번 틀려도 한 시간 막혔고, 설치.cmd 2로 열어도 그대로였어요). 막히면 남은 분을 말해요.
#[test]
fn setup_claim_and_restore_share_the_admin_budget() {
    let ts = server();
    let setup = ts.setup();
    let wrong = |i: usize, path: &str| {
        let r = setup.post(path, &json!({"admin_pin": "123987"}));
        assert_eq!(r.code(), "bad_credentials", "{i} {path}");
    };
    let paths = [
        "/setup/api/claim",
        "/setup/api/restore/list",
        "/setup/api/claim",
        "/setup/api/restore/start",
        "/setup/api/restore/list",
    ];
    for (i, path) in paths.iter().enumerate() {
        wrong(i, path);
    }
    // 다섯 번 모두 입구에 갔어요(새 브라우저 몫 네 번에서 멈추지 않아요). 이 틀림은 새 브라우저 몫에 세지 않아서 밖의
    // 새 브라우저도 들어가요(4차 점검 B2-login-1).
    assert_eq!(ts.door.admin_fail_count(), 5);
    let r = ts
        .pc()
        .with_header("CF-Connecting-IP", "198.51.100.7")
        .post("/pc/api/login", &json!({"as": "admin", "pin": "735190"}));
    assert_eq!(r.status, 200, "{}", r.code());
    // 여섯 번째부터는 짝 잠금(10분)이에요. 입구에 묻지 않고 남은 분을 말해요.
    let locked = |what: &str, secs: u64| {
        let asked = (ts.door.count("claim"), ts.door.count("backup_list"));
        for path in [
            "/setup/api/claim",
            "/setup/api/restore/list",
            "/setup/api/restore/start",
        ] {
            let r = setup.post(path, &json!({"admin_pin": "735190"}));
            assert_eq!(r.status, 429, "{what} {path}: {}", r.code());
            assert_eq!(r.code(), "login_locked", "{what} {path}");
            assert_eq!(r.json()["error"]["retry_after_s"], secs, "{what} {path}");
            let message = r.json()["error"]["message"]
                .as_str()
                .unwrap_or_default()
                .to_string();
            let minutes = format!("{}분 동안", secs.div_ceil(60));
            assert!(message.contains(&minutes), "{what} {path}: {message}");
        }
        assert_eq!(
            (ts.door.count("claim"), ts.door.count("backup_list")),
            asked,
            "{what}"
        );
    };
    locked("짝 잠금", 600);
    // 10분이 지나면 맞는 비밀번호는 입구로 가요.
    ts.advance(std::time::Duration::from_secs(601));
    let r = setup.post("/setup/api/restore/list", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 200, "{}", r.code());
    // 다섯 번을 더 틀리면 모두의 열 번이에요. 짝 잠금이 풀려도 가장 이른 틀림이 1시간 창을 벗어날 때까지 기다려요.
    for (i, path) in paths.iter().enumerate() {
        wrong(i + 5, path);
    }
    assert_eq!(ts.door.admin_fail_count(), 10);
    ts.advance(std::time::Duration::from_secs(601));
    locked("모두의 열 번", 3600 - 1202);
    let r = setup.post("/setup/api/claim", &json!({"admin_pin": "735190"}));
    assert_eq!(r.json()["error"]["scope"], "all");
    let message = r.json()["error"]["message"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    assert!(message.contains("모든 곳"), "{message}");
    assert_eq!(ts.door.admin_fail_count(), 10);
    assert!(ts.door.door_alerts().is_empty());
    let rows: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM login_failures WHERE who = '관리자' AND device_key = 'setup-step'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(rows, 10);
}

/// 4차 점검 B2-login-1: 설치 화면 세션의 관리자 비밀번호 틀림([이 PC를 재고 서버로] · 되살리기 목록 · [큰 조각 시험])이
/// 새 브라우저 몫(1시간 네 번)에 세져서, 첫 설치 날 ②에서 네 번 틀린 사장님의 첫 PC 관리자 로그인이 한 시간 막혔어요
/// (전에 관리자로 로그인한 브라우저가 아직 하나도 없어요). 이제 이 틀림은 설치 화면 세션 몫(`setup-step`)으로 적어서
/// 새 브라우저 몫과 주소 몫에 세지 않아요. 모두의 열 번은 그대로 모든 틀림을 세서 입구의 열한 번째에는 닿지 않아요.
#[test]
fn first_install_claim_typos_do_not_block_first_admin_login() {
    let ts = server();
    let setup = ts.setup();
    for i in 0..4 {
        let r = setup.post("/setup/api/claim", &json!({"admin_pin": "123987"}));
        assert_eq!(r.status, 401, "{i}");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let r = setup.post("/setup/api/claim", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(ts.door.admin_fail_count(), 4);
    let browser = |bid: &str, ip: &str| {
        ts.pc()
            .with_cookie(&format!("__Host-gp_bid={bid}"))
            .with_header("CF-Connecting-IP", ip)
    };
    let login = |h: &Http, pin: &str| h.post("/pc/api/login", &json!({"as": "admin", "pin": pin}));
    // 설치를 마친 뒤 처음 쓰는 브라우저로 [관리자] 로그인이 돼요.
    let owner_bid = goodphone_server::ids::new_uuid_v4();
    let owner = browser(&owner_bid, "198.51.100.7");
    let r = login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    // 새 브라우저 몫이 차지 않았으니 그 알림도 없어요(하루 여섯 번째 알림은 그대로예요).
    ts.settle_alerts();
    let admin_fail = |ts: &TestServer| {
        ts.door
            .alerts()
            .into_iter()
            .filter(|a| a.0 == "admin_fail")
            .count()
    };
    assert_eq!(admin_fail(&ts), 0);
    assert!(ts.door.door_alerts().is_empty());
    // 서버 PC 주소(127.0.0.1)의 주소 몫(1시간 다섯 번)에도 세지 않아요: 설치 화면에서 한 번 더 틀려 다섯이 돼도
    // 그 주소의 새 브라우저가 들어가요.
    let r = setup.post("/setup/api/restore/list", &json!({"admin_pin": "123987"}));
    assert_eq!(r.code(), "bad_credentials");
    let local = browser(&goodphone_server::ids::new_uuid_v4(), "127.0.0.1");
    let r = login(&local, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    // 모두의 열 번은 그대로예요: 설치 화면 다섯 + 새 브라우저 넷 + 사장님 브라우저 하나.
    for i in 0..4 {
        let other = browser(
            &goodphone_server::ids::new_uuid_v4(),
            &format!("203.0.113.{}", i + 1),
        );
        assert_eq!(login(&other, "123987").code(), "bad_credentials", "{i}");
    }
    assert_eq!(login(&owner, "123987").code(), "bad_credentials");
    assert_eq!(ts.door.admin_fail_count(), 10);
    // (관리자, 설치 화면 세션) 짝 잠금(10분)이 풀려도 가장 이른 틀림이 1시간 창을 벗어날 때까지 어디서든 막혀요.
    ts.advance(std::time::Duration::from_secs(601));
    let asked = ts.door.count("backup_list");
    let r = setup.post("/setup/api/restore/list", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 429, "{}", r.code());
    assert_eq!(r.json()["error"]["scope"], "all");
    assert_eq!(ts.door.count("backup_list"), asked);
    for h in [
        owner,
        browser(&goodphone_server::ids::new_uuid_v4(), "198.51.100.9"),
    ] {
        let r = login(&h, "735190");
        assert_eq!(r.status, 429, "{}", r.code());
        assert_eq!(r.json()["error"]["scope"], "all");
    }
    assert_eq!(ts.door.admin_fail_count(), 10);
    assert!(ts.door.door_alerts().is_empty());
}

/// 새 눈 MSEAMSRV-1: 설치 화면 로그인은 PC 관리자 로그인의 새 브라우저 몫을 같이 써서, 밖에서 새 브라우저가 관리자
/// 비밀번호를 네 번(3차 점검 A3-auth-1) 틀리면 서버 PC의 설치 화면도 막혀요. 그때 글이 '조금 뒤에'뿐이라 얼마나
/// 기다릴지도, 다른 길이 있는지도 몰랐어요. 이제 남은 분과 비밀번호 없이 여는 길(설치.cmd 2)을 같이 알려요.
#[test]
fn setup_login_locked_says_minutes_and_menu_2() {
    let ts = server();
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    for i in 0..4 {
        let r = ts
            .pc()
            .with_header("CF-Connecting-IP", &format!("198.51.100.{}", i + 1))
            .post("/pc/api/login", &json!({"as": "admin", "pin": "123987"}));
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let asked = ts.door.count("admin");
    let r = ts
        .setup()
        .post("/setup/api/login", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    let msg = r.json()["error"]["message"].as_str().unwrap().to_string();
    assert!(msg.contains("60분"), "{msg}");
    assert!(
        msg.contains("설치.cmd") && msg.contains("2(연결 다시 하기)"),
        "{msg}"
    );
    assert_eq!(ts.door.count("admin"), asked);
}

/// 2차 점검 MSEAMSRV-3: 출퇴근 연결 키가 바뀌면 설치 화면의 관리자 로그인은 입구가 받지 않아요. '관리자에게 알려
/// 주세요'(사장님이 관리자예요) 대신 비밀번호 없이 여는 길(설치.cmd 2)을 알려요.
#[test]
fn setup_login_with_bad_key_points_to_menu_2() {
    let ts = server();
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    ts.door.set_mode(FakeMode::BadKey);
    let r = ts
        .setup()
        .post("/setup/api/login", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "attendance_down");
    let msg = r.json()["error"]["message"].as_str().unwrap().to_string();
    assert!(
        msg.contains("설치.cmd") && msg.contains("2(연결 다시 하기)"),
        "{msg}"
    );
    assert!(!msg.contains("관리자에게 알려"), "{msg}");
}

#[test]
fn one_time_key_once_10min() {
    let ts = server();
    let cfg = &ts.state.cfg;
    ops::mark_setup_done(cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let setup = ts.setup();
    let key = write_one_time_key(cfg, ts.state.clock.now_ms()).expect("한 번 열쇠");
    assert_eq!(key.len(), 43);
    let stored = std::fs::read_to_string(one_time_key_file(cfg)).expect("열쇠 파일");
    assert!(!stored.contains(&key), "열쇠 글이 파일에 있어요");
    let r = setup.get(&format!("/?k={key}"));
    assert_eq!(r.status, 303);
    assert_eq!(r.header("location").as_deref(), Some("/"));
    let cookie = session_cookie(&r);
    assert!(!one_time_key_file(cfg).exists());
    assert_eq!(
        setup.with_cookie(&cookie).get("/setup/api/ping").status,
        200
    );
    // 같은 열쇠는 한 번만.
    let r = setup.get(&format!("/?k={key}"));
    assert_eq!(r.status, 200);
    assert!(r.set_cookies().is_empty());
    // 틀린 열쇠는 파일을 남겨요.
    let key2 = write_one_time_key(cfg, ts.state.clock.now_ms()).expect("한 번 열쇠");
    let r = setup.get(&format!("/?k={}", "c".repeat(43)));
    assert_eq!(r.status, 200);
    assert!(r.set_cookies().is_empty());
    assert!(one_time_key_file(cfg).exists());
    // 10분이 지나면 안 되고 파일을 지워요.
    ts.clock.add(SETUP_KEY_MS + 1);
    let r = setup.get(&format!("/?k={key2}"));
    assert_eq!(r.status, 200);
    assert!(r.set_cookies().is_empty());
    assert!(!one_time_key_file(cfg).exists());
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(&key), "로그에 열쇠 글이 있어요");
    assert!(!lines.contains(&key2), "로그에 열쇠 글이 있어요");
}

#[test]
fn one_time_key_uses_the_pc_clock_on_both_sides() {
    // 설치 전 점검 OPSSAFE-7: 설치.cmd 메뉴 2는 PC 시계로 '10분 뒤까지'를 적어요. 서버가 구글로 고친 시계로 견주면, PC
    // 시계가 15분 늦은 PC에서는 새 열쇠가 늘 지난 것이 되어 화면이 비밀번호 없이 열리지 않아요. 빠른 PC에서는 10분이
    // 지나도 열려요. 둘 다 PC 시계로 견줘요.
    const QUARTER: i64 = 15 * 60_000;
    for google_ahead in [QUARTER, -QUARTER] {
        let ts = server();
        let cfg = &ts.state.cfg;
        ops::mark_setup_done(cfg, ts.state.clock.now_ms()).expect("설치 끝");
        ts.door.set_skew_ms(google_ahead);
        ts.hello_now();
        assert_eq!(
            ts.state.clock.now_ms() - ts.state.clock.pc_now_ms(),
            google_ahead
        );
        let setup = ts.setup();
        let key = write_one_time_key(cfg, ts.state.clock.pc_now_ms()).expect("한 번 열쇠");
        let r = setup.get(&format!("/?k.{key}"));
        assert_eq!(r.status, 303, "구글이 {google_ahead}ms 앞");
        let cookie = session_cookie(&r);
        // 받은 세션은 서버 시계로 살아 있어요.
        assert_eq!(
            setup.with_cookie(&cookie).get("/setup/api/ping").status,
            200,
            "구글이 {google_ahead}ms 앞"
        );
        // PC 시계로 10분이 지나면 안 되고 파일을 지워요.
        let key = write_one_time_key(cfg, ts.state.clock.pc_now_ms()).expect("한 번 열쇠");
        ts.clock.add(SETUP_KEY_MS);
        let r = setup.get(&format!("/?k.{key}"));
        assert_eq!(r.status, 200, "구글이 {google_ahead}ms 앞");
        assert!(r.set_cookies().is_empty());
        assert!(!one_time_key_file(cfg).exists());
    }
}

#[test]
fn one_time_key_works_in_the_menu_2_address() {
    // 설치 전 점검 WINREAL-1 · OPSINSTALL-1: 설치.cmd 메뉴 2가 여는 주소(`setup_url`)는 `=` 없이 `/?k.<열쇠>`예요
    // (explorer.exe가 `=`에서 주소를 자르지 못하게요). 그 주소 그대로 한 번만 열려요.
    let ts = server();
    let cfg = &ts.state.cfg;
    ops::mark_setup_done(cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let setup = ts.setup();
    let key = write_one_time_key(cfg, ts.state.clock.now_ms()).expect("한 번 열쇠");
    let url = setup_url(Some(&key));
    let path = format!("/{}", url.strip_prefix(SETUP_BASE).expect("설치 화면 주소"));
    assert_eq!(path, format!("/?k.{key}"));
    let r = setup.get(&path);
    assert_eq!(r.status, 303);
    assert_eq!(r.header("location").as_deref(), Some("/"));
    let cookie = session_cookie(&r);
    assert!(!one_time_key_file(cfg).exists());
    assert_eq!(
        setup.with_cookie(&cookie).get("/setup/api/ping").status,
        200
    );
    // 두 번째는 안 돼요.
    let r = setup.get(&path);
    assert_eq!(r.status, 200);
    assert!(r.set_cookies().is_empty());
    // 틀린 열쇠는 안 되고 파일을 남겨요. 옛 꼴(`?k=`)도 계속 받아요.
    let key2 = write_one_time_key(cfg, ts.state.clock.now_ms()).expect("한 번 열쇠");
    let r = setup.get(&format!("/?k.{}", "c".repeat(43)));
    assert_eq!(r.status, 200);
    assert!(r.set_cookies().is_empty());
    assert!(one_time_key_file(cfg).exists());
    assert_eq!(setup.get(&format!("/?k={key2}")).status, 303);
    assert!(!one_time_key_file(cfg).exists());
    let lines = ts.log.lines().join("\n");
    assert!(!lines.contains(&key), "로그에 열쇠 글이 있어요");
    assert!(!lines.contains(&key2), "로그에 열쇠 글이 있어요");
}

fn text(r: &Resp) -> String {
    String::from_utf8(r.body.clone()).expect("UTF-8")
}

/// ` on` + 영문자들 + `=` 꼴(인라인 처리기)이 있는지.
fn has_inline_handler(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut i = 0;
    while let Some(pos) = lower[i..].find(" on") {
        let mut j = i + pos + 3;
        let start = j;
        while j < bytes.len() && bytes[j].is_ascii_alphabetic() {
            j += 1;
        }
        if j > start && j < bytes.len() && bytes[j] == b'=' {
            return true;
        }
        i = i + pos + 3;
    }
    false
}

#[test]
fn page_is_strict() {
    let ts = server();
    let setup: Http = ts.setup();
    let r = setup.get("/");
    assert_eq!(r.status, 200);
    assert!(r
        .header("content-type")
        .expect("content-type")
        .starts_with("text/html"));
    let html = text(&r);
    assert_eq!(
        html.matches(r#"<script type="module" src="/setup.js">"#)
            .count(),
        1
    );
    assert_eq!(html.matches("<script").count(), 1, "다른 script가 있어요");
    assert!(!has_inline_handler(&html), "인라인 처리기가 있어요");
    assert!(
        has_inline_handler("<a onclick=\"x\">"),
        "검사 자체가 틀렸어요"
    );
    let r = setup.get("/setup.js");
    assert_eq!(r.status, 200);
    assert!(r
        .header("content-type")
        .expect("content-type")
        .starts_with("text/javascript"));
    let js = text(&r);
    for bad in [
        "innerHTML",
        "outerHTML",
        "insertAdjacentHTML",
        "eval(",
        "new Function",
        "http://",
        "https://",
    ] {
        assert!(!js.contains(bad), "setup.js에 {bad}");
    }
    assert!(js.contains("textContent"));
    // 점검 DOOR-1 · OPS-5: ① 출퇴근 연결은 설치를 마친 뒤에도 들어와 있으면 보여요(연결 키를 바꾼 뒤 새 한 줄을
    // 넣을 곳). 로그인 칸에는 출퇴근이 끊겨 로그인이 안 될 때의 길(설치.cmd 메뉴 2)을 적어 둬요.
    assert!(
        js.contains(r#"show("connect-box", inside);"#),
        "①은 들어와 있으면 보여요"
    );
    assert!(
        !js.contains(r#"show("connect-box", inside && !setupDone)"#),
        "①을 설치 끝에 묶으면 안 돼요"
    );
    assert!(js.contains(r#"show("connect-after", inside && setupDone);"#));
    assert!(html.contains("2(연결 다시 하기)"), "로그인 칸의 안내 줄");
    assert!(html.contains("연결 키를 바꿨을 때만 새 한 줄을 붙여 넣어요"));
    let r = setup.get("/setup.css");
    assert_eq!(r.status, 200);
    assert!(r
        .header("content-type")
        .expect("content-type")
        .starts_with("text/css"));
}
