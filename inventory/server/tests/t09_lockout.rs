//! 로그인 잠금·알림 기준·세대 값으로 열쇠 끊기 시험: (이름, 기기) 잠금 10분, 주소 잠금 1시간, 같은 주소·같은
//! 이름의 로그인 차례, 하루·한 시간 알림, 접속 주소, `me`의 세대 값 보기, 하루 명단과 그 일. 시험 값은 모두
//! 지어낸 것이에요(주소는 문서용 주소 192.0.2.x·198.51.100.x·203.0.113.x예요).
//! 열쇠·대기표 글은 실패 글에도 찍히지 않게 `assert_eq!`로 견주지 않아요.

use axum::http::{HeaderMap, HeaderValue};
use goodphone_server::auth::devices;
use goodphone_server::auth::lockout::{self, who_key, Alert, Surface, ADMIN_WHO};
use goodphone_server::auth::roster;
use goodphone_server::clock::TestClock;
use goodphone_server::door::fake::{FakeDoor, FakeMode};
use goodphone_server::door::{DoorErr, DoorState};
use goodphone_server::events::{Actor, Role};
use goodphone_server::http::gate::client_ip;
use goodphone_server::ids;
use goodphone_server::jobs::HelloOutcome;
use goodphone_server::testkit::{seed, Http, Opts, Resp, TestServer, DOOR_KEY, T0};
use goodphone_server::work;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

const MIN: i64 = 60 * 1000;
const HOUR: i64 = 60 * MIN;
/// 2026-12-05 00:00(한국): `T0` 다음 한국 날짜가 시작하는 때.
const NEXT_DAY: i64 = 1_796_396_400_000;
const TODAY: &str = "2026-12-04";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const INSTALL_B: &str = "00000000-0000-4000-8000-00000000000b";
const INSTALL_C: &str = "00000000-0000-4000-8000-00000000000c";
const INSTALL_D: &str = "00000000-0000-4000-8000-00000000000d";
const BATCH_1: &str = "11111111-1111-4111-8111-111111111111";
const PC_1: &str = "browser-test-1";
/// 틀린 비밀번호(기본 세상의 누구 것도 아니에요).
const WRONG: &str = "0000";
/// 기본 세상과 시험이 정한 비밀번호들(명단 사본에 어떤 값으로도 들면 안 돼요).
const PINS: [&str; 7] = ["0420", "1357", "735190", "2468", "9999", "1111", WRONG];

// ---- 도우미 ----

fn assert_api_error(r: &Resp, status: u16, code: &str) {
    assert_eq!(r.status, status, "{code}: {}", r.code());
    assert_eq!(r.code(), code);
}

/// 실패 답의 `error.retry_after_s`.
fn retry_after(r: &Resp) -> Option<i64> {
    r.json()["error"]["retry_after_s"].as_i64()
}

/// 뒤의 일 없이 켜요(켤 때 도는 하루 명단이 시험이 바꾼 명단으로 먼저 끊지 않게요).
fn start_without_jobs() -> TestServer {
    TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    })
}

/// 지어낸 설치 번호(UUID v4 꼴).
fn install(i: u32) -> String {
    format!("00000000-0000-4000-8000-{i:012x}")
}

/// 그 접속 주소(`CF-Connecting-IP`)에서 보내는 손님.
fn from(ts: &TestServer, ip: &str) -> Http {
    ts.http().with_header("CF-Connecting-IP", ip)
}

fn post_login(http: &Http, install_id: &str, name: &str, pin: &str) -> Resp {
    http.post(
        "/api/v1/login",
        &json!({"name": name, "pin": pin, "install_id": install_id,
                "device_model": null, "batch_id": null}),
    )
}

/// 그 주소에서 그 설치 번호로 로그인을 보내요.
fn login_from(ts: &TestServer, ip: &str, install_id: &str, name: &str, pin: &str) -> Resp {
    post_login(&from(ts, ip), install_id, name, pin)
}

/// 그 주소에서 틀린 비밀번호로 보내고 401인지 봐요.
fn wrong_from(ts: &TestServer, ip: &str, install_id: &str, name: &str) {
    assert_api_error(
        &login_from(ts, ip, install_id, name, WRONG),
        401,
        "bad_credentials",
    );
}

/// 서로 다른 이름·주소·설치 번호로 `k`번째(1~254) 틀림을 보내요(잠금에 걸리지 않아요).
fn stranger_fails(ts: &TestServer, k: u32) {
    wrong_from(
        ts,
        &format!("203.0.113.{k}"),
        &install(1000 + k),
        &format!("없는사람{k}"),
    );
}

fn token_in(v: &Value, field: &str) -> String {
    v[field]
        .as_str()
        .unwrap_or_else(|| panic!("답에 {field} 칸이 없어요"))
        .to_string()
}

/// 그 설치 번호로(접속 주소 그대로) 로그인해서 바로 `ok`이면 열쇠를 돌려줘요.
fn login_ok(ts: &TestServer, install_id: &str, name: &str, pin: &str) -> String {
    let r = ts.login_on(install_id, name, pin, None);
    assert_eq!(r.status, 200, "{name}: {}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "ok", "{name}");
    token_in(&v, "token")
}

/// 그 설치 번호로 로그인해서 `pending`이면 대기표를 돌려줘요.
fn login_pending(ts: &TestServer, install_id: &str, name: &str, pin: &str) -> String {
    let r = ts.login_on(install_id, name, pin, None);
    assert_eq!(r.status, 200, "{name}: {}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "pending", "{name}");
    token_in(&v, "wait_ticket")
}

fn me(ts: &TestServer, token: &str) -> Resp {
    ts.http().with_token(token).get("/api/v1/me")
}

fn failure_rows(ts: &TestServer) -> i64 {
    ts.read(|c| c.query_row("SELECT COUNT(*) FROM login_failures", [], |r| r.get(0)))
        .unwrap()
}

/// 틀림 줄들의 (`who`, `device_key`, `ip`, `surface`, `at`, `kst_date`, `cleared`).
type FailureRow = (String, String, String, String, i64, String, i64);

fn failures(ts: &TestServer) -> Vec<FailureRow> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT who, device_key, ip, surface, at, kst_date, cleared FROM login_failures
                 ORDER BY failure_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })
            .unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    })
}

/// 열쇠·대기표 줄의 (`ended_at`, `ended_why`).
fn ended(ts: &TestServer, token: &str) -> (Option<i64>, Option<String>) {
    let hash = ids::sha256_hex(token.as_bytes());
    ts.read(|c| {
        c.query_row(
            "SELECT ended_at, ended_why FROM sessions WHERE token_hash = ?1",
            [hash],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    })
    .unwrap_or_else(|e| panic!("열쇠 줄이 없어요: {e}"))
}

fn device_id_of(ts: &TestServer, install_id: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE kind = 'app' AND install_id = ?1",
            [install_id],
            |r| r.get(0),
        )
    })
    .unwrap_or_else(|e| panic!("기기 줄이 없어요: {e}"))
}

fn admin() -> Actor {
    Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    }
}

fn share(ts: &TestServer, device_id: i64) {
    let at = ts.state.clock.now_ms();
    ts.write(|tx| devices::share(tx, device_id, &admin(), at))
        .unwrap();
}

fn sweep(ts: &TestServer) -> Result<usize, DoorErr> {
    ts.run(roster::sweep(&ts.state))
}

fn local_kv(ts: &TestServer, key: &str) -> Option<Value> {
    ts.read(|c| {
        c.query_row("SELECT value FROM local_kv WHERE key = ?1", [key], |r| {
            r.get::<_, String>(0)
        })
        .ok()
    })
    .map(|text| serde_json::from_str(&text).unwrap())
}

/// 가짜 입구의 `alerts()` 한 줄 꼴.
fn alert(code: &str, name: Option<&str>, n: i64) -> (String, Option<String>, Option<i64>) {
    (code.to_string(), name.map(str::to_string), Some(n))
}

/// 객체의 칸 이름(정렬).
fn keys(v: &Value) -> Vec<String> {
    let mut keys: Vec<String> = v
        .as_object()
        .unwrap_or_else(|| panic!("객체가 아니에요"))
        .keys()
        .cloned()
        .collect();
    keys.sort();
    keys
}

/// 모든 깊이의 글 값.
fn texts(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) => out.push(s.clone()),
        Value::Array(items) => items.iter().for_each(|x| texts(x, out)),
        Value::Object(m) => m.values().for_each(|x| texts(x, out)),
        _ => {}
    }
}

fn count(codes: &[u16], code: u16) -> usize {
    codes.iter().filter(|&&c| c == code).count()
}

/// 로그인들을 스레드마다 하나씩 같이 보내고 상태 코드들을 돌려줘요.
fn together(sends: &[(Http, String, String)], pin: &str) -> Vec<u16> {
    thread::scope(|s| {
        let handles: Vec<_> = sends
            .iter()
            .map(|(http, install_id, name)| {
                s.spawn(move || post_login(http, install_id, name, pin).status)
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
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

/// 가짜 입구가 받은 `roster`의 서로 다른 `req` 수(한 번 부르는 동안 다시 보낸 것은 같은 `req`예요).
fn roster_rounds(door: &FakeDoor) -> usize {
    door.seen()
        .into_iter()
        .filter(|s| s.op == "roster")
        .map(|s| s.req)
        .collect::<HashSet<_>>()
        .len()
}

// ---- (이름, 기기) 잠금 ----

#[test]
fn five_wrong_pins_lock_the_pair_for_10_minutes() {
    let ts = TestServer::start();
    for _ in 0..5 {
        assert_api_error(
            &ts.login_on(INSTALL_A, "김시험", WRONG, None),
            401,
            "bad_credentials",
        );
    }
    // 틀림 한 줄: 빈칸 뺀 이름, 설치 번호, 접속 주소(포트 없이), 앱, 그때, 한국 날짜.
    let row = (
        "김시험".to_string(),
        INSTALL_A.to_string(),
        "127.0.0.1".to_string(),
        "app".to_string(),
        T0,
        TODAY.to_string(),
        0,
    );
    assert_eq!(failures(&ts), vec![row; 5]);

    // 여섯 번째는 맞는 비밀번호여도 입구에 묻지 않고 429예요.
    let r = ts.login_on(INSTALL_A, "김시험", "0420", None);
    assert_api_error(&r, 429, "login_locked");
    assert_eq!(retry_after(&r), Some(600));
    assert_eq!(ts.door.count("login"), 5);
    // 본문 모양은 잠금보다 먼저 봐요.
    assert_api_error(
        &ts.login_on("not-a-uuid", "김시험", "0420", None),
        400,
        "bad_request",
    );

    ts.clock.set(T0 + 599_999);
    let r = ts.login_on(INSTALL_A, "김시험", "0420", None);
    assert_api_error(&r, 429, "login_locked");
    assert_eq!(retry_after(&r), Some(1));
    ts.clock.set(T0 + 600_000);
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    assert_eq!(ts.door.count("login"), 6);
}

#[test]
fn parallel_wrong_pins_stop_at_the_lock() {
    let ts = TestServer::start();
    ts.door
        .set_delay(Some("login"), None, Duration::from_millis(200));

    // 같은 주소에서 같은 (이름, 기기)로 같이 보내도 다섯 번만 입구에 가요.
    let http = from(&ts, "203.0.113.7");
    let same: Vec<_> = (0..12)
        .map(|_| (http.clone(), INSTALL_A.to_string(), "김시험".to_string()))
        .collect();
    let codes = together(&same, WRONG);
    assert_eq!(count(&codes, 401), 5, "{codes:?}");
    assert_eq!(count(&codes, 429), 7, "{codes:?}");
    assert_eq!(ts.door.count("login"), 5);

    // 한 주소에서 서로 다른 이름·기기로 같이 보내도 21번째 틀림 뒤로는 막혀요.
    let http = from(&ts, "203.0.113.9");
    let many: Vec<_> = (1..=30u32)
        .map(|i| (http.clone(), install(100 + i), format!("없는사람{i}")))
        .collect();
    let codes = together(&many, WRONG);
    assert_eq!(ts.door.count("login"), 5 + 21);
    assert_eq!(count(&codes, 401), 21, "{codes:?}");
    assert_eq!(count(&codes, 429), 9, "{codes:?}");

    // 다 끝나면 차례 지도에 남은 칸이 없어요.
    assert!(ts.state.login_locks.lock().unwrap().is_empty());
}

#[test]
fn unused_turn_slots_are_dropped() {
    let ts = TestServer::start();
    // 기다리다 사라진 요청이 남긴 칸처럼 아무도 쥐지 않은 칸을 넣어 둬요.
    ts.state.login_locks.lock().unwrap().insert(
        "ip:192.0.2.200".to_string(),
        Arc::new(tokio::sync::Mutex::new(())),
    );
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    assert!(ts.state.login_locks.lock().unwrap().is_empty());
}

#[test]
fn unknown_device_has_its_own_counter() {
    let ts = TestServer::start();
    for _ in 0..5 {
        wrong_from(&ts, "203.0.113.7", INSTALL_A, "김시험");
    }
    assert_api_error(
        &login_from(&ts, "203.0.113.7", INSTALL_A, "김시험", "0420"),
        429,
        "login_locked",
    );
    let r = login_from(&ts, "198.51.100.4", INSTALL_B, "김시험", "0420");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["status"], "ok");
    // B의 로그인은 A의 틀림을 지우지 않아요.
    assert_api_error(
        &login_from(&ts, "198.51.100.4", INSTALL_A, "김시험", "0420"),
        429,
        "login_locked",
    );
}

#[test]
fn spaces_in_name_share_one_counter() {
    let ts = TestServer::start();
    for _ in 0..3 {
        assert_api_error(
            &ts.login_on(INSTALL_A, "김 시험", WRONG, None),
            401,
            "bad_credentials",
        );
    }
    for _ in 0..2 {
        assert_api_error(
            &ts.login_on(INSTALL_A, "김시험", WRONG, None),
            401,
            "bad_credentials",
        );
    }
    assert_api_error(
        &ts.login_on(INSTALL_A, "김 시험", "0420", None),
        429,
        "login_locked",
    );
    assert_api_error(
        &ts.login_on(INSTALL_A, "김시험", "0420", None),
        429,
        "login_locked",
    );
    assert!(failures(&ts).iter().all(|row| row.0 == "김시험"));
}

/// 새 눈 MFLOWADMIN-1: 앱 로그인의 이름 칸에 '관리자'(빈칸을 섞어도)를 넣고 틀리면 그 틀림이 관리자 틀림 줄로 남아 PC
/// 관리자 로그인의 한도(모두의 열 번 · 새 브라우저 다섯 번)를 채우고 사장님께 '관리자 비밀번호를 틀렸어요' 알림까지
/// 갔어요. 이제 이름 '관리자'는 입구에 묻지 않고 세지도 않고 이름이 틀렸을 때와 같은 401이에요.
#[test]
fn admin_word_as_a_name_is_not_counted() {
    let ts = start_without_jobs();
    let asked = ts.door.count("login");
    for (k, name) in ["관리자", "관 리 자", "관리자\u{3000}"].iter().enumerate() {
        let k = k as u32 + 1;
        let r = login_from(&ts, &format!("203.0.113.{k}"), &install(k), name, WRONG);
        assert_api_error(&r, 401, "bad_credentials");
    }
    assert_eq!(ts.door.count("login"), asked);
    assert_eq!(failure_rows(&ts), 0);
    ts.settle_alerts();
    assert!(ts.door.alerts().is_empty());
}

/// 3차 점검 A3-auth-4: 앱에는 [관리자] 칸이 없어요. 이름 '관리자'는 401 `bad_credentials` 그대로이되, 관리자는 PC
/// 로그인 화면의 [관리자]로 들어간다고 말해요(입구에 묻지도 세지도 않아요).
#[test]
fn admin_word_as_a_name_says_where_the_admin_logs_in() {
    let ts = start_without_jobs();
    let asked = ts.door.count("login");
    let r = login_from(&ts, "203.0.113.1", &install(1), "관 리 자", "ab12cd");
    assert_api_error(&r, 401, "bad_credentials");
    let message = r.json()["error"]["message"].as_str().unwrap_or_default().to_string();
    assert!(message.contains("PC") && message.contains("[관리자]"), "{message}");
    assert_eq!(ts.door.count("login"), asked);
    assert_eq!(failure_rows(&ts), 0);
}

/// 3차 점검 A3-auth-3: 이름 칸에 친 비밀번호(숫자뿐인 이름, 명단에 없어요)는 입구에 묻지 않고 400 `bad_request`
/// (`field: name`)이에요. 틀림 줄(지우지 않는 표 · 백업)의 이름 자리에 비밀번호가 남지 않아요. 옛 앱(0.7.3)도 이 글을
/// 그대로 보여요. 이름 뒤에 붙은 6자리('가나다123456', 새 눈 검토)도 이름 칸에 친 비밀번호라 같아요.
#[test]
fn digits_only_name_is_refused_before_the_door() {
    let ts = start_without_jobs();
    let asked = ts.door.count("login");
    let names = [
        "123456",
        " 12 34\u{3000}56 ",
        "가나다123456",
        "가나다 12 3456",
    ];
    for (k, name) in names.iter().enumerate() {
        let k = k as u32 + 1;
        let r = login_from(&ts, &format!("203.0.113.{k}"), &install(k), name, "123456");
        assert_api_error(&r, 400, "bad_request");
        assert_eq!(r.json()["error"]["field"], "name", "{name:?}");
        let message = r.json()["error"]["message"].as_str().unwrap_or_default().to_string();
        assert!(message.contains("이름 칸에 숫자"), "{message}");
    }
    assert_eq!(ts.door.count("login"), asked);
    assert_eq!(failure_rows(&ts), 0);
    // 숫자가 다섯 개까지 이어진 이름은 그대로 입구에 물어요.
    let r = login_from(&ts, "203.0.113.9", &install(9), "가나다12345", "123456");
    assert_ne!(r.status, 400, "{}", r.code());
    assert_eq!(ts.door.count("login"), asked + 1);
}

#[test]
fn who_key_drops_every_space() {
    assert_eq!(who_key("김 시험"), "김시험");
    assert_eq!(who_key(" 김\t시\u{3000}험\n"), "김시험");
    assert_eq!(who_key("김시험"), "김시험");
}

#[test]
fn success_clears_the_pair() {
    let ts = TestServer::start();
    for _ in 0..4 {
        assert_api_error(
            &ts.login_on(INSTALL_A, "김시험", WRONG, None),
            401,
            "bad_credentials",
        );
    }
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    for _ in 0..4 {
        assert_api_error(
            &ts.login_on(INSTALL_A, "김시험", WRONG, None),
            401,
            "bad_credentials",
        );
    }
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    // 지우지 않고 표시만 해요.
    let rows = failures(&ts);
    assert_eq!(rows.len(), 8);
    assert!(rows.iter().all(|row| row.6 == 1));
}

#[test]
fn locked_attempts_are_not_counted() {
    let ts = TestServer::start();
    for _ in 0..5 {
        assert_api_error(
            &ts.login_on(INSTALL_A, "김시험", WRONG, None),
            401,
            "bad_credentials",
        );
    }
    // 잠긴 동안(5분 뒤) 더 보내도 세지 않아서 잠금이 늘어나지 않아요.
    ts.clock.set(T0 + 5 * MIN);
    for pin in [WRONG, "0420"].repeat(5) {
        let r = ts.login_on(INSTALL_A, "김시험", pin, None);
        assert_api_error(&r, 429, "login_locked");
        assert_eq!(retry_after(&r), Some(300));
    }
    assert_eq!(failure_rows(&ts), 5);
    assert_eq!(ts.door.count("login"), 5);
    ts.clock.set(T0 + 10 * MIN);
    login_ok(&ts, INSTALL_A, "김시험", "0420");
}

#[test]
fn locked_takes_the_longer_lock_and_rounds_up() {
    let ts = start_without_jobs();
    ts.write(|tx| {
        for _ in 0..5 {
            lockout::record_failure(tx, "김시험", INSTALL_A, "203.0.113.7", Surface::App, T0)?;
        }
        for i in 0..16 {
            let who = format!("없는사람{i}");
            lockout::record_failure(tx, &who, &install(i), "203.0.113.7", Surface::App, T0)?;
        }
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap();
    let locked = |who: &str, device: &str, ip: &str, now: i64| {
        ts.read(|c| lockout::locked(c, who, device, ip, now))
            .unwrap()
    };
    // 둘 다 걸리면 긴 쪽(주소 1시간)이에요.
    assert_eq!(
        locked("김시험", INSTALL_A, "203.0.113.7", T0 + 1000),
        Some(3599)
    );
    assert_eq!(
        locked("김시험", INSTALL_A, "198.51.100.4", T0 + 1000),
        Some(599)
    );
    assert_eq!(locked("이시험", INSTALL_B, "198.51.100.4", T0 + 1000), None);
    // 남은 시간은 초로 올려요.
    assert_eq!(
        locked("김시험", INSTALL_A, "198.51.100.4", T0 + 598_500),
        Some(2)
    );
    assert_eq!(
        locked("김시험", INSTALL_A, "198.51.100.4", T0 + 599_999),
        Some(1)
    );
    assert_eq!(
        locked("김시험", INSTALL_A, "198.51.100.4", T0 + 600_000),
        None
    );

    // 로그인이 돼서 (이름, 기기) 세기에서 뺀 줄도 주소 세기에는 들어가요.
    ts.write(|tx| lockout::clear_pair(tx, "김시험", INSTALL_A))
        .unwrap();
    assert_eq!(locked("김시험", INSTALL_A, "198.51.100.4", T0 + 1000), None);
    assert_eq!(
        locked("이시험", INSTALL_B, "203.0.113.7", T0 + HOUR - 1),
        Some(1)
    );
    assert_eq!(locked("이시험", INSTALL_B, "203.0.113.7", T0 + HOUR), None);
}

// ---- 주소 잠금 ----

#[test]
fn ip_limit_blocks_only_login() {
    let ts = TestServer::start();
    let park = login_ok(&ts, INSTALL_C, "박시험", "735190");
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");

    let ip = "203.0.113.9";
    for i in 1..=21u32 {
        wrong_from(&ts, ip, &install(100 + i), &format!("없는사람{i}"));
    }
    assert!(failures(&ts).iter().all(|row| row.2 == ip));
    let asked = ts.door.count("login");
    let r = login_from(&ts, ip, &install(200), "이시험", "1357");
    assert_api_error(&r, 429, "login_locked");
    assert_eq!(retry_after(&r), Some(3600));
    assert_eq!(ts.door.count("login"), asked);

    // 그 주소에서도 이미 받은 열쇠로 하는 요청과 `login/wait`는 그대로예요.
    let http = from(&ts, ip);
    assert_eq!(http.with_token(&park).get("/api/v1/me").status, 200);
    assert_eq!(http.with_token(&park).get("/api/v1/lists").status, 200);
    let r = http.post("/api/v1/login/wait", &json!({ "wait_ticket": ticket }));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["status"], "pending");

    // 다른 주소의 로그인은 돼요.
    let r = login_from(&ts, "198.51.100.4", &install(200), "이시험", "1357");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["status"], "ok");

    // 한 시간 뒤에는 그 주소도 풀려요.
    ts.clock.add(HOUR);
    let r = login_from(&ts, ip, &install(201), "테스트", "2468");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["status"], "ok");
}

// ---- 알림 ----

#[test]
fn alert_when_a_name_passes_10_a_day() {
    let ts = start_without_jobs();
    assert_eq!(sweep(&ts), Ok(0));
    let fail = |k: u32, name: &str| wrong_from(&ts, &format!("203.0.113.{k}"), &install(k), name);

    for k in 1..=10 {
        fail(k, "김시험");
    }
    ts.settle_alerts();
    assert!(ts.door.alerts().is_empty());
    assert_eq!(ts.door.count("alert"), 0);
    fail(11, "김시험");
    ts.settle_alerts();
    assert_eq!(
        ts.door.alerts(),
        vec![alert("login_fail_name", Some("김시험"), 11)]
    );
    fail(12, "김시험");
    ts.settle_alerts();
    assert_eq!(ts.door.alerts().len(), 1);
    assert_eq!(ts.door.count("alert"), 1);

    // 한국 날짜가 바뀌면 1부터 다시 세요.
    ts.clock.set(NEXT_DAY);
    for k in 21..=30 {
        fail(k, "김시험");
    }
    ts.settle_alerts();
    assert_eq!(ts.door.count("alert"), 1);
    fail(31, "김시험");
    ts.settle_alerts();
    let alerts = ts.door.alerts();
    assert_eq!(alerts.len(), 2);
    assert_eq!(alerts[1], alert("login_fail_name", Some("김시험"), 11));

    // 빈칸이 든 명단 이름은 명단의 글 그대로 보내요.
    ts.door.add_person("한 시험", Some("1111"), Some("다산"));
    assert_eq!(sweep(&ts), Ok(0));
    for k in 41..=51 {
        fail(k, "한시험");
    }
    ts.settle_alerts();
    let alerts = ts.door.alerts();
    assert_eq!(alerts.len(), 3);
    assert_eq!(alerts[2], alert("login_fail_name", Some("한 시험"), 11));

    // 명단에 없는 이름은 이름 알림을 만들지 않아요(입구가 거절할 알림을 보내지 않아요).
    let sent = ts.door.count("alert");
    for k in 61..=71 {
        fail(k, "없는사람");
    }
    ts.settle_alerts();
    assert_eq!(ts.door.count("alert"), sent);
    assert!(!ts
        .door
        .alerts()
        .iter()
        .any(|(code, name, _)| code == "login_fail_name" && name.as_deref() == Some("없는사람")));
    assert_eq!(ts.state.door.status().state, DoorState::Ok);
}

#[test]
fn no_name_alert_before_the_roster_is_saved() {
    let ts = start_without_jobs();
    for k in 1..=11 {
        wrong_from(&ts, &format!("203.0.113.{k}"), &install(k), "김시험");
    }
    ts.settle_alerts();
    assert_eq!(ts.door.count("alert"), 0);
}

#[test]
fn no_name_alert_for_a_duplicated_name() {
    let ts = start_without_jobs();
    // 명단 사본에서 `dup`인 이름(같은 이름이 둘)은 이름 알림을 만들지 않아요. 입구 로그인은 그 이름에
    // `dup_name`이라 세지 않으니, 사본이 늦게 바뀐 때처럼 `record_failure`를 바로 불러 봐요.
    ts.door.add_duplicate("김시험");
    assert_eq!(sweep(&ts), Ok(0));
    let record = |who: &str, i: i64| {
        ts.write(|tx| {
            lockout::record_failure(tx, who, INSTALL_A, "203.0.113.5", Surface::App, T0 + i)
        })
        .unwrap()
    };
    for i in 1..=12 {
        assert_eq!(record("김시험", i), vec![], "김시험 {i}");
    }
    // 같은 사본에서 한 사람뿐인 이름은 11번째에 알려요.
    for i in 1..=10 {
        assert_eq!(record("박시험", 100 + i), vec![], "박시험 {i}");
    }
    assert_eq!(
        record("박시험", 111),
        vec![Alert::LoginFailName {
            name: "박시험".to_string(),
            n: 11
        }]
    );
}

#[test]
fn alert_when_all_pass_50_an_hour() {
    let ts = start_without_jobs();
    for k in 1..=30 {
        stranger_fails(&ts, k);
    }
    ts.clock.set(T0 + 30 * MIN);
    for k in 31..=50 {
        stranger_fails(&ts, k);
    }
    ts.settle_alerts();
    assert_eq!(ts.door.count("alert"), 0, "50개까지는 알리지 않아요");
    stranger_fails(&ts, 51);
    ts.settle_alerts();
    assert_eq!(ts.door.alerts(), vec![alert("login_fail_all", None, 51)]);
    assert_eq!(
        local_kv(&ts, "alert_login_fail_all_at"),
        Some(json!(T0 + 30 * MIN))
    );
    stranger_fails(&ts, 52);
    ts.settle_alerts();
    assert_eq!(ts.door.count("alert"), 1, "바로 이은 틀림에는 안 보내요");

    // 알린 지 한 시간이 안 됐으면 지난 한 시간의 틀림이 다시 51개가 돼도 안 보내요.
    ts.clock.set(T0 + 61 * MIN);
    for k in 53..=81 {
        stranger_fails(&ts, k);
    }
    ts.settle_alerts();
    assert_eq!(ts.door.count("alert"), 1);

    // 알린 지 한 시간이 지나 다시 51개가 차면 한 번 더 보내요.
    ts.clock.set(T0 + 90 * MIN);
    for k in 82..=102 {
        stranger_fails(&ts, k);
    }
    ts.settle_alerts();
    assert_eq!(ts.door.count("alert"), 1);
    stranger_fails(&ts, 103);
    ts.settle_alerts();
    let alerts = ts.door.alerts();
    assert_eq!(alerts.len(), 2);
    assert_eq!(alerts[1], alert("login_fail_all", None, 51));
    assert_eq!(
        local_kv(&ts, "alert_login_fail_all_at"),
        Some(json!(T0 + 90 * MIN))
    );
}

#[test]
fn admin_alert_after_5_a_day() {
    let ts = start_without_jobs();
    // 명단에 '관리자'라는 사람이 있어도 관리자 틀림은 이름 알림이 아니에요.
    ts.door.add_person(ADMIN_WHO, None, None);
    assert_eq!(sweep(&ts), Ok(0));
    let record = |i: i64| {
        ts.write(|tx| {
            lockout::record_failure(tx, ADMIN_WHO, PC_1, "203.0.113.5", Surface::Pc, T0 + i)
        })
        .unwrap()
    };
    for i in 1..=3 {
        assert_eq!(record(i), vec![], "{i}");
    }
    // 2차 점검 MFLOWADMIN-2: 승인 안 된 브라우저 몫(한 시간 4번, 3차 점검 A3-auth-1)이 차면 바로 알려요(한 시간에 한 번).
    assert_eq!(record(4), vec![Alert::AdminFail { n: 4 }]);
    assert_eq!(record(5), vec![]);
    assert_eq!(record(6), vec![Alert::AdminFail { n: 6 }]);
    for i in 7..=12 {
        assert_eq!(record(i), vec![], "{i}");
    }
    assert!(failures(&ts)
        .iter()
        .all(|row| row.0 == ADMIN_WHO && row.1 == PC_1 && row.3 == "pc"));
}

#[test]
fn alert_failures_are_only_logged() {
    let ts = start_without_jobs();
    ts.door.set_op_mode("alert", FakeMode::NoAnswer);
    ts.run(async {
        lockout::spawn_alert(
            &ts.state,
            "login_fail_name",
            Some("김시험".to_string()),
            Some(11),
        )
    });
    ts.settle_alerts();
    assert_eq!(ts.state.pending_alerts.load(Ordering::SeqCst), 0);
    assert!(ts.door.count("alert") >= 1);
    let lines: Vec<String> = ts
        .log
        .lines()
        .into_iter()
        .filter(|line| line.split(' ').nth(1) == Some("alert"))
        .collect();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains("code=login_fail_name"), "{}", lines[0]);
    assert!(!lines[0].contains("김시험"), "{}", lines[0]);
}

// ---- 세지 않는 것 ----

#[test]
fn door_lock_and_door_down_are_not_counted() {
    let ts = TestServer::start();
    ts.door.lock_name("김시험", 120);
    for _ in 0..6 {
        let r = ts.login_on(INSTALL_A, "김시험", WRONG, None);
        assert_api_error(&r, 429, "login_locked");
        assert_eq!(retry_after(&r), Some(120));
    }
    assert_eq!(failure_rows(&ts), 0);
    ts.door.lock_name("김시험", 0);

    ts.door.set_mode(FakeMode::NoAnswer);
    assert_api_error(
        &ts.login_on(INSTALL_A, "김시험", WRONG, None),
        503,
        "attendance_down",
    );
    ts.door.set_mode(FakeMode::Normal);
    assert_eq!(failure_rows(&ts), 0);

    ts.door.add_duplicate("이시험");
    assert_api_error(
        &ts.login_on(INSTALL_A, "이시험", WRONG, None),
        403,
        "dup_name",
    );
    // 박시험의 비밀번호를 지워요(입구는 `no_pin`으로 답해요).
    ts.door.add_person("박시험", None, Some("다산"));
    assert_api_error(
        &ts.login_on(INSTALL_A, "박시험", WRONG, None),
        403,
        "no_pin",
    );
    assert_eq!(failure_rows(&ts), 0);
    // 세지 않았으니 바로 돼요.
    login_ok(&ts, INSTALL_A, "김시험", "0420");
}

// ---- 접속 주소 ----

#[test]
fn client_ip_rules() {
    let peer: SocketAddr = "198.51.100.4:5555".parse().unwrap();
    let mut headers = HeaderMap::new();
    assert_eq!(client_ip(&headers, peer, true), "198.51.100.4");
    headers.insert("cf-connecting-ip", HeaderValue::from_static("203.0.113.50"));
    assert_eq!(client_ip(&headers, peer, true), "203.0.113.50");
    assert_eq!(client_ip(&headers, peer, false), "198.51.100.4");
    // 64자까지만 써요.
    let long = "2001:db8:".repeat(10);
    headers.insert("cf-connecting-ip", HeaderValue::from_str(&long).unwrap());
    assert_eq!(client_ip(&headers, peer, true), &long[..64]);
    // 빈 머리글은 없는 것과 같아요.
    headers.insert("cf-connecting-ip", HeaderValue::from_static(""));
    assert_eq!(client_ip(&headers, peer, true), "198.51.100.4");
    let v6: SocketAddr = "[2001:db8::7]:443".parse().unwrap();
    assert_eq!(client_ip(&HeaderMap::new(), v6, true), "2001:db8::7");
    // 한 회선이 마음대로 바꾸는 IPv6 뒷부분은 떼고 앞 64비트로 세요(APIFUZZ-3). IPv4를 감싼 IPv6는 IPv4예요.
    let mut key = |ip: &str| {
        headers.insert("cf-connecting-ip", HeaderValue::from_str(ip).unwrap());
        client_ip(&headers, peer, true)
    };
    assert_eq!(key("2001:db8:1:2::1"), "2001:db8:1:2::/64");
    assert_eq!(key("2001:db8:1:2:aaaa::9"), "2001:db8:1:2::/64");
    assert_eq!(key("2001:0DB8:0001:0002:0:0:0:1"), "2001:db8:1:2::/64");
    assert_eq!(key("2001:db8:1:3::1"), "2001:db8:1:3::/64");
    assert_eq!(key("2001:db8::7"), "2001:db8::/64");
    assert_eq!(key("::ffff:203.0.113.50"), "203.0.113.50");
    // 머리글을 믿지 않으면 접속한 주소 그대로예요.
    assert_eq!(client_ip(&headers, peer, false), "198.51.100.4");
}

/// APIFUZZ-3: 집 인터넷이나 폰 한 회선은 IPv6 주소를 앞 64비트만 같게 얼마든지 바꿔요. 주소와 기기 번호를 매번 바꿔도
/// IPv4 한 주소처럼 21번째 틀림 뒤에는 막혀요. 다른 회선은 막지 않아요.
#[test]
fn one_ipv6_line_shares_one_count() {
    let ts = start_without_jobs();
    for i in 1..=21u32 {
        wrong_from(
            &ts,
            &format!("2001:db8:1:2:{i:x}::{i:x}"),
            &install(100 + i),
            &format!("없는사람{i}"),
        );
    }
    let asked = ts.door.count("login");
    let r = login_from(&ts, "2001:db8:1:2:ffff::1", INSTALL_A, "김시험", "0420");
    assert_api_error(&r, 429, "login_locked");
    assert_eq!(ts.door.count("login"), asked);
    let r = login_from(&ts, "2001:db8:1:3::1", INSTALL_A, "김시험", "0420");
    assert_eq!(r.status, 200, "{}", r.code());
}

// ---- `me`의 세대 값 ----

#[test]
fn me_cuts_keys_when_gen_changes() {
    let ts = start_without_jobs();
    let own = login_ok(&ts, INSTALL_A, "김시험", "0420");
    // 공용 폰 C의 김시험 묶음 열쇠.
    login_ok(&ts, INSTALL_C, "박시험", "735190");
    share(&ts, device_id_of(&ts, INSTALL_C));
    let r = ts.login_on(INSTALL_C, "김시험", "0420", Some(BATCH_1));
    assert_eq!(r.status, 200, "{}", r.code());
    let batch = token_in(&r.json(), "token");
    let lee = login_ok(&ts, INSTALL_B, "이시험", "1357");

    ts.door.set_pin("김시험", "9999");
    // 10분 안에는 기억한 답을 써서 입구에 묻지 않아요.
    assert_eq!(me(&ts, &own).status, 200);
    ts.clock.add(11 * MIN);
    assert_api_error(&me(&ts, &own), 401, "unauthorized");
    assert_api_error(&me(&ts, &batch), 401, "unauthorized");
    let cut = (Some(T0 + 11 * MIN), Some("gen".to_string()));
    assert_eq!(ended(&ts, &own), cut);
    assert_eq!(ended(&ts, &batch), cut);
    assert_eq!(me(&ts, &lee).status, 200);
    assert_eq!(ended(&ts, &lee), (None, None));
    // 새 비밀번호로 다시 로그인하면 돼요.
    let again = login_ok(&ts, INSTALL_A, "김시험", "9999");
    assert_eq!(me(&ts, &again).status, 200);

    // 명단에서 빠진 사람(입구가 못 찾음)도 끊어요.
    ts.door.remove_person("이시험");
    ts.clock.add(11 * MIN);
    assert_api_error(&me(&ts, &lee), 401, "unauthorized");
    assert_eq!(ended(&ts, &lee).1.as_deref(), Some("gen"));
}

#[test]
fn me_does_not_cut_on_cached_answer() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    // 남겨 둔 오늘 줄의 세대 값이 열쇠와 달라도, 입구에 묻지 못해 그 줄을 쓰면 끊지 않아요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE today_seen SET gen = 'ffffffffffffffffffffffffffffffff' WHERE name = '김시험'",
            [],
        )
    })
    .unwrap();
    ts.clock.add(11 * MIN);
    ts.door.set_mode(FakeMode::NoAnswer);
    let r = me(&ts, &token);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["work"]["source"], "cached");
    assert_eq!(ended(&ts, &token), (None, None));

    // 입구가 다시 답하면 그 답(세대 값 그대로)으로 봐요.
    ts.door.set_mode(FakeMode::Normal);
    let r = me(&ts, &token);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["work"]["source"], "live");
}

/// 입구가 안 되는 날: 10분 지난 '일하지 않음'을 입구에 물었다 실패하면 `/me`는 한 번 더 묻지 않아요(앱을 열 때의
/// 기다림이 두 번 되지 않게요. 점검 FLOWALL-1).
#[test]
fn me_asks_a_dead_door_only_once() {
    let ts = start_without_jobs();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    assert_eq!(me(&ts, &token).json()["work"]["working"], false);
    ts.settle_alerts();
    ts.clock.add(11 * MIN);
    ts.door.set_op_mode("today", FakeMode::NoAnswer);
    // 한 번 묻기(기한 안 되풀이 포함)가 입구를 몇 번 부르는지 먼저 재요.
    let c0 = ts.door.count("today");
    ts.run(work::current(&ts.state, "김시험"));
    let one = ts.door.count("today") - c0;
    assert!(one >= 1);
    let c1 = ts.door.count("today");
    let r = me(&ts, &token);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["work"]["source"], "cached");
    assert_eq!(ts.door.count("today") - c1, one);
}

#[test]
fn me_does_not_cut_on_a_remembered_answer() {
    let ts = start_without_jobs();
    // 출근한 사람이에요(일하는 사람의 답은 10분 기억해요. '일하지 않음'은 5초 뒤면 `/me`가 다시 물어요).
    ts.work_today("김시험", "다산");
    let old = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");
    // 다른 폰의 로그인이 새 세대 값을 오늘 줄에 남겨요(그 폰은 승인을 기다려요).
    ts.clock.set(T0 + MIN);
    login_pending(&ts, INSTALL_B, "김시험", "9999");

    // 10분 안의 기억한 답은 세대 값이 달라도 끊지 않아요(입구에 방금 물은 답이 아니에요).
    // 대기표 로그인은 뒤에서 device_wait 알림을 보내요. 그 답이 시계를 옮긴 뒤에 오면 서버 시계가 옮기기 전
    // 시각으로 잡혀 기억한 답을 방금 물은 답으로 보니, 알림이 끝나기를 기다린 뒤에 옮겨요(`advance`와 같은 까닭).
    ts.settle_alerts();
    ts.clock.set(T0 + 5 * MIN);
    let r = me(&ts, &old);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(ended(&ts, &old), (None, None));

    // 기억이 지나 입구에 다시 물으면 끊어요.
    ts.clock.set(T0 + 12 * MIN);
    assert_api_error(&me(&ts, &old), 401, "unauthorized");
    assert_eq!(
        ended(&ts, &old),
        (Some(T0 + 12 * MIN), Some("gen".to_string()))
    );
}

#[test]
fn me_in_write_stop_refuses_without_writing() {
    let ts = start_without_jobs();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");
    ts.clock.add(11 * MIN);
    ts.state.mode.set_moving(true);
    assert_api_error(&me(&ts, &token), 401, "unauthorized");
    assert_eq!(ended(&ts, &token), (None, None));
    ts.state.mode.set_moving(false);
    assert_api_error(&me(&ts, &token), 401, "unauthorized");
    assert_eq!(ended(&ts, &token).1.as_deref(), Some("gen"));
}

// ---- 하루 명단 ----

#[test]
fn roster_sweep_cuts_changed_and_missing_people() {
    let ts = start_without_jobs();
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let lee = login_ok(&ts, INSTALL_B, "이시험", "1357");
    let park = login_ok(&ts, INSTALL_C, "박시험", "735190");
    // 사람 없는 열쇠: 테스트의 폰을 공용 폰으로 바꿔요.
    let person_less = login_ok(&ts, INSTALL_D, "테스트", "2468");
    share(&ts, device_id_of(&ts, INSTALL_D));
    // 관리자 PC 열쇠(1B가 만드는 것) 흉내: 명단에 없어도 건드리지 않아요.
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO devices(device_id, kind, install_id, person, state, first_seen_at, last_seen_at)
             VALUES (61, 'pc', ?1, '관리자', 'approved', ?2, ?2)",
            rusqlite::params![PC_1, T0],
        )?;
        tx.execute(
            "INSERT INTO sessions(token_hash, kind, scope, device_id, name, role, created_at,
                 last_used_at, expires_at)
             VALUES ('hash-admin-pc', 'key', 'pc', 61, '관리자', 'admin', ?1, ?1, ?2)",
            [T0, T0 + 12 * HOUR],
        )
    })
    .unwrap();

    ts.door.set_pin("김시험", "9999");
    ts.door.remove_person("이시험");
    assert_eq!(sweep(&ts), Ok(2));
    for token in [&kim, &lee] {
        assert_api_error(&me(&ts, token), 401, "unauthorized");
        assert_eq!(ended(&ts, token), (Some(T0), Some("roster".to_string())));
    }
    assert_eq!(me(&ts, &park).status, 200);
    let r = me(&ts, &person_less);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["person"], Value::Null);
    let admin_ended: Option<i64> = ts
        .read(|c| {
            c.query_row(
                "SELECT ended_at FROM sessions WHERE token_hash = 'hash-admin-pc'",
                [],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_eq!(admin_ended, None);

    // 받은 명단을 남겨요(비밀번호는 없어요).
    let saved = local_kv(&ts, "roster").unwrap();
    assert_eq!(keys(&saved), ["at", "staff", "stores"]);
    assert_eq!(saved["at"], T0);
    let staff = saved["staff"].as_array().unwrap();
    let names: Vec<&str> = staff.iter().map(|s| s["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["김시험", "박시험", "테스트"]);
    for row in staff {
        assert_eq!(keys(row), ["dup", "gen", "home_store", "name", "test"]);
    }
    assert_eq!(staff[2]["test"], true);
    assert_eq!(staff[0]["home_store"], "다산");
    assert_eq!(saved["stores"], json!(["다산", "사무실(왕)"]));
    let mut values = Vec::new();
    texts(&saved, &mut values);
    for pin in PINS {
        assert!(
            !values.iter().any(|v| v == pin),
            "명단 사본에 비밀번호가 있어요"
        );
    }
}

#[test]
fn roster_sweep_cuts_pc_cookies_too() {
    // 실무자 점검 AUTH-2 · DOOR-4: 그만둔 사람이나 비밀번호를 바꾼 사람의 PC 로그인도 다음 명단(한 시간마다)에서
    // 끝나요. PC 문지기는 요청마다 입구에 묻지 않아서, 이 명단 훑기가 PC 쿠키를 끊는 길이에요.
    let ts = start_without_jobs();
    seed::office(&ts, &["박시험"]);
    let park_key = login_ok(&ts, INSTALL_C, "박시험", "735190");
    let park_pc = ts.pc_office("박시험");
    let kim_pc = ts.pc_staff("김시험");
    let boss_pc = ts.pc_admin();
    assert_eq!(park_pc.get("/pc/api/slips").status, 200);
    assert_eq!(kim_pc.get("/pc/api/slips/mine").status, 200);

    // 개통실 사람은 퇴사, 판매사는 비밀번호를 바꿨어요.
    ts.door.remove_person("박시험");
    ts.door.set_pin("김시험", "9999");
    assert_eq!(sweep(&ts), Ok(3));

    for path in ["/pc/api/session", "/pc/api/slips"] {
        assert_api_error(&park_pc.get(path), 401, "unauthorized");
    }
    for path in ["/pc/api/session", "/pc/api/slips/mine"] {
        assert_api_error(&kim_pc.get(path), 401, "unauthorized");
    }
    let mine = ts.http().with_token(&park_key).get("/api/v1/slips/mine");
    assert_api_error(&mine, 401, "unauthorized");
    assert_eq!(ended(&ts, &park_key), (Some(T0), Some("roster".to_string())));
    let pc_ended: Vec<(String, Option<String>)> = ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT name, ended_why FROM sessions WHERE scope = 'pc' AND kind = 'key'
                 ORDER BY name",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    });
    assert_eq!(
        pc_ended,
        [
            ("관리자".to_string(), None),
            ("김시험".to_string(), Some("roster".to_string())),
            ("박시험".to_string(), Some("roster".to_string())),
        ]
    );
    // 관리자 로그인은 명단과 상관없어요.
    assert_eq!(boss_pc.get("/pc/api/session").status, 200);
}

#[test]
fn roster_sweep_ends_wait_tickets_too() {
    let ts = start_without_jobs();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");
    assert_eq!(sweep(&ts), Ok(2));
    let r = ts
        .http()
        .post("/api/v1/login/wait", &json!({ "wait_ticket": ticket }));
    assert_api_error(&r, 401, "unauthorized");
    assert_eq!(ended(&ts, &ticket), (Some(T0), Some("roster".to_string())));
}

#[test]
fn roster_sweep_cuts_duplicated_names() {
    let ts = start_without_jobs();
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let park = login_ok(&ts, INSTALL_C, "박시험", "735190");
    // 같은 이름이 하나 더 생기면 입구는 그 이름을 `dup` 한 줄(세대 값 없음)로 줘요.
    ts.door.add_duplicate("김시험");
    assert_eq!(sweep(&ts), Ok(1));
    assert_eq!(ended(&ts, &kim), (Some(T0), Some("roster".to_string())));
    assert_eq!(me(&ts, &park).status, 200);

    // `dup` 줄에 열쇠와 같은 세대 값이 실려 와도(약속은 `null`이에요) 같은 이름 둘로 보고 끊어요.
    let gen = me(&ts, &park).json()["person"]["gen"].clone();
    assert!(gen.is_string(), "{gen}");
    ts.door.set_op_mode(
        "roster",
        FakeMode::Raw(json!({"ok": true, "now": T0, "staff": [
            {"name": "박시험", "home_store": "창동", "test": false, "gen": gen, "dup": true}
        ], "stores": ["창동"]})),
    );
    assert_eq!(sweep(&ts), Ok(1));
    assert_eq!(ended(&ts, &park), (Some(T0), Some("roster".to_string())));
}

#[test]
fn roster_failure_cuts_nothing() {
    let ts = start_without_jobs();
    let tokens = [
        login_ok(&ts, INSTALL_A, "김시험", "0420"),
        login_ok(&ts, INSTALL_B, "이시험", "1357"),
    ];
    ts.door.set_pin("김시험", "9999");
    ts.door.remove_person("이시험");
    ts.door.set_op_mode("roster", FakeMode::NoAnswer);
    assert_eq!(sweep(&ts), Err(DoorErr::Down(DoorState::Unreachable)));
    for token in &tokens {
        assert_eq!(ended(&ts, token), (None, None));
    }
    assert_eq!(local_kv(&ts, "roster"), None);
}

#[test]
fn empty_roster_cuts_nothing() {
    let ts = start_without_jobs();
    let tokens = [
        login_ok(&ts, INSTALL_A, "김시험", "0420"),
        login_ok(&ts, INSTALL_B, "이시험", "1357"),
        login_ok(&ts, INSTALL_C, "박시험", "735190"),
    ];
    ts.door.set_op_mode(
        "roster",
        FakeMode::Raw(json!({"ok": true, "now": T0, "staff": [], "stores": []})),
    );
    assert_eq!(sweep(&ts), Err(DoorErr::Down(DoorState::OldDeploy)));
    for token in &tokens {
        assert_eq!(me(&ts, token).status, 200);
    }
    assert_eq!(local_kv(&ts, "roster"), None);
}

#[test]
fn roster_sweep_waits_in_write_stop() {
    let ts = start_without_jobs();
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");
    ts.state.mode.set_moving(true);
    let asked = ts.door.count("roster");
    assert_eq!(sweep(&ts), Ok(0));
    assert_eq!(ts.door.count("roster"), asked);
    assert_eq!(ended(&ts, &kim), (None, None));
    ts.state.mode.set_moving(false);
    assert_eq!(sweep(&ts), Ok(1));
    assert_eq!(ended(&ts, &kim).1.as_deref(), Some("roster"));
}

#[test]
fn roster_sweep_writes_nothing_when_the_clock_turns_wrong() {
    let ts = start_without_jobs();
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");
    // 명단의 답이 서버 시계가 틀렸다고 알려 주면(쓰기 멈춤) 받은 명단으로 쓰지 않아요.
    ts.door.set_skew_ms(-2 * HOUR);
    assert_eq!(sweep(&ts), Ok(0));
    assert!(ts.state.mode.clock_wrong());
    assert_eq!(ts.door.count("roster"), 1);
    assert_eq!(ended(&ts, &kim), (None, None));
    assert_eq!(local_kv(&ts, "roster"), None);

    ts.door.set_skew_ms(0);
    assert_eq!(ts.hello_now(), HelloOutcome::Ok);
    assert!(!ts.state.mode.clock_wrong());
    assert_eq!(sweep(&ts), Ok(1));
    assert_eq!(ended(&ts, &kim).1.as_deref(), Some("roster"));
}

#[test]
fn daily_roster_job_runs_after_the_gate_and_retries() {
    let clock = TestClock::at(T0);
    let door = FakeDoor::new(clock.clone(), DOOR_KEY);
    door.set_op_mode("roster", FakeMode::NoAnswer);
    let ts = TestServer::start_with(Opts {
        timing: goodphone_server::config::Timing {
            hello_every: Duration::from_millis(100),
            roster_every: Duration::from_secs(3600),
            ..Opts::default().timing
        },
        clock: Some(clock),
        door: Some(door),
        ..Opts::default()
    });
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");

    // 안 되면 `hello_every` 뒤에 다시 해요(그동안 끊은 것은 없어요).
    assert!(wait_for(Duration::from_secs(30), || roster_rounds(&ts.door) >= 2));
    assert_eq!(ended(&ts, &kim), (None, None));

    // 쓰기 멈춤 동안은 입구를 부르지 않고 `hello_every`마다 다시 봐요.
    ts.state.mode.set_moving(true);
    thread::sleep(Duration::from_millis(150));
    let rounds = roster_rounds(&ts.door);
    ts.door.set_op_mode("roster", FakeMode::Normal);
    thread::sleep(Duration::from_millis(400));
    assert_eq!(roster_rounds(&ts.door), rounds);
    assert_eq!(ended(&ts, &kim), (None, None));

    // 멈춤이 풀리면 곧 다시 부르고, 되면 `roster_every`(1시간) 뒤까지 쉬어요.
    ts.state.mode.set_moving(false);
    assert!(wait_for(Duration::from_secs(30), || ended(&ts, &kim)
        .1
        .is_some()));
    assert_eq!(ended(&ts, &kim).1.as_deref(), Some("roster"));
    let rounds = roster_rounds(&ts.door);
    thread::sleep(Duration::from_millis(500));
    assert_eq!(roster_rounds(&ts.door), rounds);
}

#[test]
fn daily_roster_starts_as_soon_as_hello_opens_the_gate() {
    // 켠 뒤 첫 `hello`가 문을 열면 하루 명단도 그때 바로 받아요(문 열기 타이머 30초를 기다리지 않아요).
    // 시험 서버가 첫 명단을 기다리지 않게(`wait_gate: false`) 켜고, 켜기 전부터 잰 10초 안에 받는지 봐요.
    // 타이머(30초)를 기다렸다면 10초 안에 못 받아요. 10초는 느린 윈도우 CI에서 켜는 데 걸리는 시간까지 넉넉히 넣은 값이에요.
    let started = Instant::now();
    let ts = TestServer::start_with(Opts {
        timing: goodphone_server::config::Timing {
            startup_gate: Duration::from_secs(30),
            ..Opts::default().timing
        },
        wait_gate: false,
        ..Opts::default()
    });
    let on_time = started + Duration::from_secs(10);
    assert!(
        wait_for(on_time.saturating_duration_since(Instant::now()), || {
            roster_rounds(&ts.door) >= 1
        }),
        "켜고 10초 안에(문 열기 타이머 30초보다 먼저) 명단을 받아야 해요"
    );
    assert!(ts.state.mode.gate_open());
}

#[test]
fn start_returns_after_the_first_roster_so_later_keys_are_not_cut() {
    // 시험 서버는 첫 명단을 마친 뒤에 돌려줘요. 그 뒤에 만든 열쇠(명단과 세대 값이 다른 것도)는
    // 다음 명단(`roster_every`, 한 시간) 전까지 그대로예요.
    let ts = TestServer::start();
    assert!(ts.state.roster_tries.load(Ordering::SeqCst) >= 1);
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");
    thread::sleep(Duration::from_millis(600));
    assert_eq!(ended(&ts, &kim), (None, None));
}

#[test]
fn start_waits_for_a_slow_first_roster() {
    // 첫 명단의 답이 `startup_gate`(0.3초)보다 한참 늦게(2초) 와도, 시험 서버는 뒤에서 부르는 기한 안이면 그
    // 명단을 마칠 때까지 기다렸다 돌려줘요(그냥 돌려주면 뒤의 시험이 늦게 온 명단에 열쇠를 잃어요).
    let clock = TestClock::at(T0);
    let door = FakeDoor::new(clock.clone(), DOOR_KEY);
    door.set_delay(Some("roster"), None, Duration::from_secs(2));
    let started = Instant::now();
    let ts = TestServer::start_with(Opts {
        clock: Some(clock),
        door: Some(door),
        ..Opts::default()
    });
    assert!(
        ts.state.roster_tries.load(Ordering::SeqCst) >= 1,
        "첫 명단을 마치기 전에 돌려줬어요({:?} 뒤)",
        started.elapsed()
    );
    assert!(started.elapsed() >= Duration::from_secs(2));
}

#[test]
fn daily_roster_job_retries_soon_when_the_db_write_fails() {
    let clock = TestClock::at(T0);
    let door = FakeDoor::new(clock.clone(), DOOR_KEY);
    // 시험이 준비를 마칠 때까지는 입구가 명단에 답하지 않아요(켤 때 도는 명단이 먼저 적용되지 않게요).
    door.set_op_mode("roster", FakeMode::NoAnswer);
    let ts = TestServer::start_with(Opts {
        timing: goodphone_server::config::Timing {
            hello_every: Duration::from_millis(100),
            roster_every: Duration::from_secs(3600),
            ..Opts::default().timing
        },
        clock: Some(clock),
        door: Some(door),
        ..Opts::default()
    });
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");
    // 명단 사본을 쓰지 못하게 해요(DB 쓰기 실패 흉내).
    ts.write(|tx| {
        tx.execute_batch(
            "CREATE TRIGGER no_roster_copy BEFORE INSERT ON local_kv WHEN NEW.key = 'roster'
             BEGIN SELECT RAISE(ABORT, 'no'); END;",
        )
    })
    .unwrap();
    ts.door.set_op_mode("roster", FakeMode::Normal);

    // 받아도 쓰지 못하면 아무것도 끊지 않고, 로그 한 줄을 쓰고, `hello_every` 뒤에 다시 해요.
    let rounds = roster_rounds(&ts.door);
    assert!(wait_for(Duration::from_secs(30), || roster_rounds(&ts.door)
        >= rounds + 3));
    assert_eq!(ended(&ts, &kim), (None, None));
    assert_eq!(local_kv(&ts, "roster"), None);
    assert!(ts
        .log
        .lines()
        .iter()
        .any(|line| line.split(' ').nth(1) == Some("roster")));

    // 다시 쓸 수 있게 되면 곧 적용하고, 그 뒤로는 `roster_every`(1시간)까지 쉬어요.
    ts.write(|tx| tx.execute_batch("DROP TRIGGER no_roster_copy;"))
        .unwrap();
    assert!(wait_for(Duration::from_secs(30), || ended(&ts, &kim)
        .1
        .is_some()));
    assert_eq!(ended(&ts, &kim).1.as_deref(), Some("roster"));
    let rounds = roster_rounds(&ts.door);
    thread::sleep(Duration::from_millis(500));
    assert_eq!(roster_rounds(&ts.door), rounds);
}

#[test]
fn daily_roster_job_retries_when_writes_stop_during_the_call() {
    let clock = TestClock::at(T0);
    let door = FakeDoor::new(clock.clone(), DOOR_KEY);
    // 첫 명단은 답이 없어 `hello_every`마다 다시 물어요(그동안 로그인을 마쳐요).
    door.set_op_mode("roster", FakeMode::NoAnswer);
    let ts = TestServer::start_with(Opts {
        timing: goodphone_server::config::Timing {
            startup_gate: Duration::from_secs(1),
            hello_every: Duration::from_millis(100),
            roster_every: Duration::from_secs(3600),
            ..Opts::default().timing
        },
        clock: Some(clock),
        door: Some(door),
        ..Opts::default()
    });
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_pin("김시험", "9999");

    // 이제 입구가 명단을 0.5초 뒤에 줘요. 다음 명단을 묻는 동안 쓰기 멈춤이 되면 받은 명단을 버리고,
    // 멈춤 동안은 입구를 부르지 않아요.
    ts.door
        .set_delay(Some("roster"), None, Duration::from_millis(500));
    let before = roster_rounds(&ts.door);
    ts.door.set_op_mode("roster", FakeMode::Normal);
    assert!(wait_for(Duration::from_secs(30), || roster_rounds(&ts.door) > before));
    ts.state.mode.set_moving(true);
    let rounds = roster_rounds(&ts.door);
    thread::sleep(Duration::from_millis(800));
    assert_eq!(ended(&ts, &kim), (None, None));
    assert_eq!(roster_rounds(&ts.door), rounds);

    // 멈춤이 풀리면 `roster_every`를 기다리지 않고 곧 다시 받아 적용해요.
    ts.state.mode.set_moving(false);
    assert!(wait_for(Duration::from_secs(30), || ended(&ts, &kim)
        .1
        .is_some()));
    assert_eq!(ended(&ts, &kim).1.as_deref(), Some("roster"));
}
