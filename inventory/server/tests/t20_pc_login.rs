//! PC 개통실 로그인 시험(약속 2-8): 승인을 기다린 뒤 쿠키, 6자리 비밀번호, 틀림 세기와 (이름, 브라우저) 잠금,
//! 주소 잠금, 개통실 이름은 비밀번호 뒤에, 대기·거절·해제된 짝, PC 대기표는 앱 대기표가 아님, 로그인은 쓰기.
//! 시험 값은 모두 지어낸 것이에요.

use goodphone_server::auth::devices;
use goodphone_server::events::{Actor, Role};
use goodphone_server::ids;
use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use serde_json::{json, Value};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36";
const WAIT_MESSAGE: &str = "관리자 승인을 기다리고 있어요";

fn client(ts: &TestServer) -> Http {
    ts.pc().with_header("User-Agent", UA)
}

fn with_bid(h: &Http, bid: &str) -> Http {
    h.with_cookie(&format!("__Host-gp_bid={bid}"))
}

fn office_login(h: &Http, name: &str, pin: &str) -> Resp {
    h.post(
        "/pc/api/login",
        &json!({"as": "office", "name": name, "pin": pin}),
    )
}

fn wait(h: &Http, ticket: &str) -> Resp {
    h.post("/pc/api/login/wait", &json!({ "wait_ticket": ticket }))
}

fn admin_actor() -> Actor {
    Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    }
}

/// 브라우저 번호로 PC 기기 줄: (device_id, person, state, model).
fn pc_device(ts: &TestServer, bid: &str) -> Option<(i64, String, String, Option<String>)> {
    ts.read(|c| {
        c.query_row(
            "SELECT device_id, person, state, model FROM devices
             WHERE kind = 'pc' AND install_id = ?1",
            [bid],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .ok()
    })
}

/// `pc_login` 기록: (data, actor_display, actor_role, actor_device_id).
fn pc_logins(ts: &TestServer) -> Vec<(Value, String, String, i64)> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT data, actor_display, actor_role, actor_device_id FROM events
                 WHERE kind = 'pc_login' ORDER BY event_id",
            )
            .unwrap();
        stmt.query_map([], |r| {
            let data: String = r.get(0)?;
            Ok((
                serde_json::from_str(&data).unwrap(),
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
            ))
        })
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap()
    })
}

fn new_browser_alerts(ts: &TestServer) -> Vec<(String, Option<String>, Option<i64>)> {
    ts.settle_alerts();
    ts.door
        .alerts()
        .into_iter()
        .filter(|a| a.0 == "new_browser")
        .collect()
}

fn failures(ts: &TestServer) -> Vec<(String, String)> {
    ts.read(|c| {
        let mut stmt = c
            .prepare("SELECT surface, device_key FROM login_failures ORDER BY failure_id")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap()
    })
}

#[test]
fn office_login_waits_for_approval_then_gets_cookie() {
    let ts = TestServer::start();
    let pc = client(&ts);
    let r = office_login(&pc, "박시험", "735190");
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["status"], "pending");
    assert_eq!(v["message"], WAIT_MESSAGE);
    let ticket = v["wait_ticket"].as_str().unwrap().to_string();
    assert!(ticket.starts_with("gw1_"));
    let bid = r.cookie("__Host-gp_bid").unwrap();
    assert!(ids::is_uuid_v4(&bid));
    let bid_line =
        format!("__Host-gp_bid={bid}; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Strict");
    assert!(r.set_cookies().contains(&bid_line));
    let (device_id, person, state, model) = pc_device(&ts, &bid).unwrap();
    assert_eq!(person, "박시험");
    assert_eq!(state, "pending");
    assert_eq!(model.as_deref(), Some("Chrome · Windows"));

    let pcb = with_bid(&pc, &bid);
    let w = wait(&pcb, &ticket);
    assert_eq!(w.status, 200);
    assert_eq!(w.json(), json!({"status": "pending"}));

    let now = ts.state.clock.now_ms();
    ts.write(|tx| devices::approve(tx, device_id, &admin_actor(), now))
        .unwrap();
    let w = wait(&pcb, &ticket);
    assert_eq!(w.status, 200);
    assert_eq!(
        w.json(),
        json!({"status": "ok", "role": "office", "name": "박시험", "expires_at": now + 43_200_000})
    );
    let token = w.cookie("__Host-gp_pc").unwrap();
    assert_eq!(token.len(), 43);
    let pc_line =
        format!("__Host-gp_pc={token}; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict");
    assert!(w.set_cookies().contains(&pc_line));
    let s = ts
        .pc()
        .with_cookie(&format!("__Host-gp_pc={token}"))
        .get("/pc/api/session");
    assert_eq!(s.status, 200);
    assert_eq!(wait(&pcb, &ticket).status, 401);

    let logins = pc_logins(&ts);
    assert_eq!(logins.len(), 1);
    assert_eq!(logins[0].0, json!({"as": "office", "first": true}));
    assert_eq!(logins[0].1, "사무실(왕) 박시험");
    assert_eq!(logins[0].2, "office");
    assert_eq!(logins[0].3, device_id);
    assert_eq!(
        new_browser_alerts(&ts),
        vec![("new_browser".to_string(), Some("박시험".to_string()), None)]
    );

    let again = office_login(&pcb, "박시험", "735190");
    assert_eq!(again.status, 200);
    assert_eq!(again.json()["status"], "ok");
    assert!(again.cookie("__Host-gp_bid").is_none());
    let logins = pc_logins(&ts);
    assert_eq!(logins.len(), 2);
    assert_eq!(logins[1].0, json!({"as": "office", "first": false}));
    assert_eq!(new_browser_alerts(&ts).len(), 1);
}

#[test]
fn pin_must_be_six_digits() {
    let ts = TestServer::start();
    let pc = client(&ts);
    let asked = ts.door.count("login");
    for pin in ["0420", "12345", "1234567", "73519a"] {
        let r = office_login(&pc, "박시험", pin);
        assert_eq!(r.status, 400, "{pin}");
        assert_eq!(r.code(), "pin_too_short", "{pin}");
        assert_eq!(
            r.json()["error"]["message"],
            "출퇴근 앱에서 비밀번호를 6자리로 바꿔 주세요"
        );
        assert!(
            r.cookie("__Host-gp_bid").is_some(),
            "실패에도 브라우저 번호"
        );
    }
    assert_eq!(ts.door.count("login"), asked);
    assert!(failures(&ts).is_empty());
}

#[test]
fn name_blank_for_the_gateway_is_400() {
    // 점검 DOOR-5: 출퇴근 입구가 빈 이름·너무 긴 이름으로 보는 값(U+FEFF만, 빈칸을 뺀 UTF-16 60단위 넘음)은 입구에
    // 묻지 않고 400이에요(입구가 `bad_request`로 답해 '출퇴근 연결이 안 돼요'가 뜨지 않게).
    let ts = TestServer::start();
    let pc = client(&ts);
    let asked = ts.door.count("login");
    let state = ts.state.door.status().state;
    let face = "\u{1f600}";
    for role in ["office", "staff"] {
        for name in [
            "\u{feff}".to_string(),
            "\u{feff} \u{3000}\u{feff}".to_string(),
            face.repeat(40),
            face.repeat(31),
        ] {
            let r = pc.post(
                "/pc/api/login",
                &json!({"as": role, "name": name, "pin": "735190"}),
            );
            assert_eq!(r.status, 400, "{role} {name:?}");
            assert_eq!(r.code(), "bad_request", "{role} {name:?}");
            assert_eq!(r.json()["error"]["field"], "name", "{role} {name:?}");
        }
    }
    assert_eq!(ts.door.count("login"), asked);
    assert_eq!(ts.state.door.status().state, state);
    assert!(failures(&ts).is_empty());
}

#[test]
fn wrong_pin_is_counted_and_locks_the_pair() {
    let ts = TestServer::start();
    let bid = ids::new_uuid_v4();
    let pc = with_bid(&client(&ts), &bid);
    for _ in 0..5 {
        let r = office_login(&pc, "박시험", "000000");
        assert_eq!(r.status, 401);
        assert_eq!(r.code(), "bad_credentials");
    }
    let rows = failures(&ts);
    assert_eq!(rows.len(), 5);
    assert!(rows.iter().all(|(s, d)| s == "pc" && *d == bid));
    let r = office_login(&pc, "박시험", "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 600);
    let other = with_bid(&client(&ts), &ids::new_uuid_v4());
    let r = office_login(&other, "박시험", "735190");
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["status"], "pending");
}

#[test]
fn pc_failures_share_the_ip_limit() {
    let ts = TestServer::start();
    seed::office(&ts, &["박시험", "이시험"]);
    let from = client(&ts).with_header("CF-Connecting-IP", "203.0.113.9");
    let mut pc = with_bid(&from, &ids::new_uuid_v4());
    for i in 0..21 {
        if i % 4 == 0 {
            pc = with_bid(&from, &ids::new_uuid_v4());
        }
        assert_eq!(
            office_login(&pc, "박시험", "000000").code(),
            "bad_credentials",
            "{i}"
        );
    }
    let fresh = with_bid(&from, &ids::new_uuid_v4());
    let r = office_login(&fresh, "박시험", "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    let cookie_user = ts
        .pc_office("이시험")
        .with_header("CF-Connecting-IP", "203.0.113.9");
    assert_eq!(cookie_user.get("/pc/api/session").status, 200);
}

#[test]
fn office_name_check_comes_after_the_pin() {
    let ts = TestServer::start();
    ts.door.set_pin("김시험", "246813");
    let pc = with_bid(&client(&ts), &ids::new_uuid_v4());
    let r = office_login(&pc, "김시험", "135792");
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "bad_credentials");
    let r = office_login(&pc, "김시험", "246813");
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "forbidden");
    let pc_rows: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM devices WHERE kind = 'pc'", [], |r| {
            r.get(0)
        })
        .unwrap()
    });
    assert_eq!(pc_rows, 0);
}

#[test]
fn pending_rejected_released_pairs() {
    let ts = TestServer::start();
    let bid = ids::new_uuid_v4();
    let pc = with_bid(&client(&ts), &bid);
    let first = office_login(&pc, "박시험", "735190").json()["wait_ticket"]
        .as_str()
        .unwrap()
        .to_string();
    let second = office_login(&pc, "박시험", "735190").json()["wait_ticket"]
        .as_str()
        .unwrap()
        .to_string();
    assert_ne!(first, second);
    assert_eq!(wait(&pc, &first).status, 401);
    assert_eq!(wait(&pc, &second).json(), json!({"status": "pending"}));

    let (device_id, _, _, _) = pc_device(&ts, &bid).unwrap();
    let now = ts.state.clock.now_ms();
    ts.write(|tx| devices::reject(tx, device_id, &admin_actor(), now))
        .unwrap();
    let r = office_login(&pc, "박시험", "735190");
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "device_rejected");
    let r = wait(&pc, &second);
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "device_rejected");

    ts.write(|tx| devices::release(tx, device_id, &admin_actor(), now))
        .unwrap();
    let r = office_login(&pc, "박시험", "735190");
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["status"], "pending");
    let (again_id, _, state, _) = pc_device(&ts, &bid).unwrap();
    assert_eq!(again_id, device_id);
    assert_eq!(state, "pending");
}

/// 화면 U5: 새 PC 브라우저가 승인 대기에 들어갈 때(처음·해제 뒤)만 `device_wait`을 보내요.
#[test]
fn new_pc_browser_wait_tells_the_owner() {
    let ts = TestServer::start();
    let waits = |ts: &TestServer| -> Vec<Option<String>> {
        ts.settle_alerts();
        ts.door
            .alerts()
            .into_iter()
            .filter(|a| a.0 == "device_wait")
            .map(|a| a.1)
            .collect()
    };
    let bid = ids::new_uuid_v4();
    let pc = with_bid(&client(&ts), &bid);
    assert_eq!(
        office_login(&pc, "박시험", "735190").json()["status"],
        "pending"
    );
    assert_eq!(waits(&ts), vec![Some("박시험".to_string())]);
    assert_eq!(
        office_login(&pc, "박시험", "735190").json()["status"],
        "pending"
    );
    assert_eq!(waits(&ts).len(), 1, "같은 대기는 한 번만");

    let (device_id, _, _, _) = pc_device(&ts, &bid).unwrap();
    let now = ts.state.clock.now_ms();
    ts.write(|tx| devices::approve(tx, device_id, &admin_actor(), now))
        .unwrap();
    assert_eq!(office_login(&pc, "박시험", "735190").json()["status"], "ok");
    assert_eq!(waits(&ts).len(), 1, "승인된 브라우저는 알리지 않아요");
    assert_eq!(new_browser_alerts(&ts).len(), 1);

    ts.write(|tx| devices::release(tx, device_id, &admin_actor(), now))
        .unwrap();
    assert_eq!(
        office_login(&pc, "박시험", "735190").json()["status"],
        "pending"
    );
    assert_eq!(
        waits(&ts),
        vec![Some("박시험".to_string()), Some("박시험".to_string())]
    );

    // 관리자는 승인 대기가 없어요.
    let r = client(&ts).post("/pc/api/login", &json!({"as": "admin", "pin": "735190"}));
    assert_eq!(r.status, 200);
    assert_eq!(waits(&ts).len(), 2);
}

#[test]
fn pc_ticket_is_not_an_app_ticket() {
    let ts = TestServer::start();
    let pc = with_bid(&client(&ts), &ids::new_uuid_v4());
    let ticket = office_login(&pc, "박시험", "735190").json()["wait_ticket"]
        .as_str()
        .unwrap()
        .to_string();
    let r = ts
        .http()
        .post("/api/v1/login/wait", &json!({ "wait_ticket": ticket }));
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "unauthorized");
}

#[test]
fn login_is_a_write() {
    let ts = TestServer::start();
    let pc = with_bid(&client(&ts), &ids::new_uuid_v4());
    let asked = ts.door.count("login");
    ts.state.mode.set_moving(true);
    let r = office_login(&pc, "박시험", "735190");
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "moving");
    assert_eq!(ts.door.count("login"), asked);
    ts.state.mode.set_moving(false);
    ts.state.mode.enter_not_active(ts.state.clock.now_ms());
    let r = office_login(&pc, "박시험", "735190");
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "not_active");
    assert_eq!(ts.door.count("login"), asked);
}
