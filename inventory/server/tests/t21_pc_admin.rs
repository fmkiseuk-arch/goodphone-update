//! PC 관리자 로그인 시험(약속 2-8, 설계 4-4): 아무 브라우저에서나, 쉬운 비밀번호는 403이고 세지 않음, 틀림 세기와
//! `admin_fail` 알림, 입구의 1시간 10번 막힘, (관리자, 브라우저) 10분 잠금, 주소마다 1시간 5번, 입구가 안 될 때.
//! 시험 값은 모두 지어낸 것이에요.

use goodphone_server::door::fake::FakeMode;
use goodphone_server::ids;
use goodphone_server::testkit::{Http, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36";
/// 1A 주소 잠금의 글(`Code::LoginLocked`).
const LOCKED_MESSAGE: &str = "여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요";

fn client(ts: &TestServer) -> Http {
    ts.pc().with_header("User-Agent", UA)
}

/// 그 브라우저 번호와 주소로 보내는 손님.
fn from(ts: &TestServer, bid: &str, ip: &str) -> Http {
    client(ts)
        .with_cookie(&format!("__Host-gp_bid={bid}"))
        .with_header("CF-Connecting-IP", ip)
}

fn admin_login(h: &Http, pin: &str) -> Resp {
    h.post("/pc/api/login", &json!({"as": "admin", "pin": pin}))
}

fn failure_rows(ts: &TestServer) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM login_failures", [], |r| r.get(0))
            .unwrap()
    })
}

fn alerts_of(ts: &TestServer, code: &str) -> Vec<(String, Option<String>, Option<i64>)> {
    ts.settle_alerts();
    ts.door
        .alerts()
        .into_iter()
        .filter(|a| a.0 == code)
        .collect()
}

/// 네 번마다 브라우저 번호와 주소를 바꿔 가며(주소 한도와 짝 잠금에 걸리지 않게) 틀린 비밀번호를 `n`번 보내요.
fn wrong_times(ts: &TestServer, n: usize) -> Vec<Resp> {
    let mut out = Vec::new();
    let mut h = from(ts, &ids::new_uuid_v4(), "198.51.100.0");
    for i in 0..n {
        if i % 4 == 0 {
            h = from(
                ts,
                &ids::new_uuid_v4(),
                &format!("198.51.100.{}", i / 4 + 1),
            );
        }
        out.push(admin_login(&h, "000000"));
    }
    out
}

#[test]
fn admin_login_from_any_browser() {
    let ts = TestServer::start();
    let pc = client(&ts);
    let now = ts.state.clock.now_ms();
    let r = admin_login(&pc, "735190");
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json(),
        json!({"status": "ok", "role": "admin", "name": "관리자", "expires_at": now + 43_200_000})
    );
    let token = r.cookie("__Host-gp_pc").unwrap();
    let bid = r.cookie("__Host-gp_bid").unwrap();
    let session = ts
        .pc()
        .with_cookie(&format!("__Host-gp_pc={token}"))
        .get("/pc/api/session")
        .json();
    assert_eq!(session["display"], "관리자");
    assert_eq!(session["role"], "admin");
    let (person, state): (String, String) = ts.read(|c| {
        c.query_row(
            "SELECT person, state FROM devices WHERE kind = 'pc' AND install_id = ?1",
            [&bid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((person.as_str(), state.as_str()), ("관리자", "approved"));
    let (name, gen, role, data): (String, Option<String>, String, String) = ts.read(|c| {
        c.query_row(
            "SELECT actor_name, actor_gen, actor_role, data FROM events WHERE kind = 'pc_login'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    });
    assert_eq!(name, "관리자");
    assert_eq!(gen, None);
    assert_eq!(role, "admin");
    let data: Value = serde_json::from_str(&data).unwrap();
    assert_eq!(data, json!({"as": "admin", "first": true}));
    assert_eq!(
        alerts_of(&ts, "new_browser"),
        vec![("new_browser".to_string(), Some("관리자".to_string()), None)]
    );
    let again = admin_login(&pc.with_cookie(&format!("__Host-gp_bid={bid}")), "735190");
    assert_eq!(again.status, 200);
    assert_eq!(alerts_of(&ts, "new_browser").len(), 1);
}

#[test]
fn weak_admin_pin_is_403_and_not_counted() {
    let ts = TestServer::start();
    for pin in ["111111", "123456"] {
        ts.door.set_admin_pin(pin);
        let r = admin_login(&client(&ts), pin);
        assert_eq!(r.status, 403, "{pin}");
        assert_eq!(r.code(), "weak_admin_pin", "{pin}");
    }
    assert_eq!(failure_rows(&ts), 0);
    assert_eq!(ts.door.admin_fail_count(), 0);
}

#[test]
fn wrong_admin_pin_counts_and_alerts() {
    let ts = TestServer::start();
    for r in wrong_times(&ts, 6) {
        assert_eq!(r.status, 401);
        assert_eq!(r.code(), "bad_credentials");
    }
    assert_eq!(
        alerts_of(&ts, "admin_fail"),
        vec![("admin_fail".to_string(), None, Some(6))]
    );
    let seventh = admin_login(&from(&ts, &ids::new_uuid_v4(), "198.51.100.77"), "000000");
    assert_eq!(seventh.code(), "bad_credentials");
    assert_eq!(alerts_of(&ts, "admin_fail").len(), 1);
}

#[test]
fn door_locks_admin_after_eleven() {
    let ts = TestServer::start();
    let answers = wrong_times(&ts, 11);
    assert!(answers.iter().all(|r| r.code() == "bad_credentials"));
    assert_eq!(ts.door.door_alerts(), vec!["admin_locked".to_string()]);
    assert_eq!(ts.door.admin_fail_count(), 11);
    let h = from(&ts, &ids::new_uuid_v4(), "198.51.100.99");
    let r = admin_login(&h, "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.admin_fail_count(), 11);
    assert_eq!(failure_rows(&ts), 11);
    // 뒤에서 보내는 알림이 끝난 뒤에 시계를 옮겨요(알림의 답이 옮긴 뒤에 오면 서버 시계의 구글 차이가 1시간으로 잡혀요).
    ts.advance(Duration::from_secs(3600));
    assert_eq!(admin_login(&h, "735190").status, 200);
}

#[test]
fn admin_pair_lock_is_ten_minutes() {
    let ts = TestServer::start();
    let bid = ids::new_uuid_v4();
    for i in 0..5 {
        let r = admin_login(&from(&ts, &bid, &format!("192.0.2.{i}")), "000000");
        assert_eq!(r.code(), "bad_credentials");
    }
    let r = admin_login(&from(&ts, &bid, "192.0.2.50"), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 600);
    assert_eq!(ts.door.count("admin"), 5);
}

#[test]
fn admin_pin_tries_per_address_are_capped() {
    let ts = TestServer::start();
    let ip = "203.0.113.7";
    for _ in 0..5 {
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "000000");
        assert_eq!(r.status, 401);
        assert_eq!(r.code(), "bad_credentials");
    }
    assert_eq!(ts.door.count("admin"), 5);
    let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["message"], LOCKED_MESSAGE);
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.count("admin"), 5);
    assert_eq!(failure_rows(&ts), 5);
    assert_eq!(ts.door.admin_fail_count(), 5);
    assert!(ts.door.door_alerts().is_empty());

    let other = admin_login(&from(&ts, &ids::new_uuid_v4(), "203.0.113.8"), "735190");
    assert_eq!(other.status, 200);
    assert_eq!(ts.door.count("admin"), 6);

    // 새 브라우저 알림이 다 간 뒤에 시계를 옮겨요(위와 같은 까닭).
    ts.advance(Duration::from_secs(3600));
    let back = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "735190");
    assert_eq!(back.status, 200);
    assert_eq!(ts.door.count("admin"), 7);
}

#[test]
fn door_down_is_503_and_not_counted() {
    let ts = TestServer::start();
    ts.door.set_op_mode("admin", FakeMode::NoAnswer);
    let r = admin_login(&client(&ts), "735190");
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "attendance_down");
    let r = admin_login(&client(&ts), "000000");
    assert_eq!(r.code(), "attendance_down");
    assert_eq!(failure_rows(&ts), 0);
}
