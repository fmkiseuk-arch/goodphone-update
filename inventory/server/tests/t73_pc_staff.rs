//! 판매 ① 계획 3B Task 10: 매장 PC 직원 로그인(약속 4장·3-7). 개통실 로그인과 같은 차례(잠금 → 6자리 → 입구
//! → 짝)이지만 개통실 명단은 보지 않고, 직원 세션은 판매 읽기 주소와 `session`·`logout`만 돼요. 시험 값은 모두
//! 지어낸 것이에요.

use goodphone_server::auth::devices;
use goodphone_server::events::{Actor, Role};
use goodphone_server::ids;
use goodphone_server::sales::detail::req_plan_info;
use goodphone_server::sales::fetch::{self, Why};
use goodphone_server::sales::store;
use goodphone_server::sales::web::img_id;
use goodphone_server::testkit::{seed, zn, Http, Resp, TestServer};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36";
const BASE: &str = "https://zn.example.com";
/// 김시험(개통실 아님)의 6자리 비밀번호(지어낸 값).
const STAFF_PIN: &str = "246813";
const OFFICE_PIN: &str = "735190";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR-synthetic";

fn server() -> TestServer {
    let ts = TestServer::start();
    ts.door.set_pin("김시험", STAFF_PIN);
    ts
}

fn client(ts: &TestServer) -> Http {
    ts.pc().with_header("User-Agent", UA)
}

fn with_bid(h: &Http, bid: &str) -> Http {
    h.with_cookie(&format!("__Host-gp_bid={bid}"))
}

fn login(h: &Http, as_: &str, name: &str, pin: &str) -> Resp {
    h.post(
        "/pc/api/login",
        &json!({"as": as_, "name": name, "pin": pin}),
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

fn device_of(ts: &TestServer, bid: &str, person: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE kind = 'pc' AND install_id = ?1 AND person = ?2",
            [bid, person],
            |r| r.get(0),
        )
        .unwrap()
    })
}

fn approve(ts: &TestServer, device_id: i64) {
    let now = ts.state.clock.now_ms();
    ts.write(|tx| devices::approve(tx, device_id, &admin_actor(), now))
        .unwrap();
}

fn with_pc_cookie(ts: &TestServer, r: &Resp) -> Http {
    let token = r.cookie("__Host-gp_pc").expect("세션 쿠키");
    ts.pc().with_cookie(&format!("__Host-gp_pc={token}"))
}

/// 새 브라우저로 로그인해 대기표를 받고 관리자가 승인해요: (브라우저 번호, 대기표, 기기 번호).
fn pending_then_approved(ts: &TestServer, as_: &str, name: &str, pin: &str) -> (String, String) {
    let r = login(&client(ts), as_, name, pin);
    assert_eq!(r.status, 200, "{as_} {name}");
    assert_eq!(r.json()["status"], "pending");
    let ticket = r.json()["wait_ticket"].as_str().unwrap().to_string();
    let bid = r.cookie("__Host-gp_bid").unwrap();
    approve(ts, device_of(ts, &bid, name));
    (bid, ticket)
}

fn code_of(r: &Resp) -> (u16, String) {
    (r.status, r.code())
}

#[test]
fn staff_login_waits_then_session() {
    let ts = server();
    let pc = client(&ts);
    let r = login(&pc, "staff", "김시험", STAFF_PIN);
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["status"], "pending");
    let ticket = v["wait_ticket"].as_str().unwrap().to_string();
    assert!(ticket.starts_with("gw1_"));
    let bid = r.cookie("__Host-gp_bid").unwrap();
    assert!(ids::is_uuid_v4(&bid));
    let role: String = ts.read(|c| {
        c.query_row(
            "SELECT role FROM sessions WHERE kind = 'wait' AND scope = 'pc'
             ORDER BY session_id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(role, "staff", "대기표의 역할");

    let pcb = with_bid(&pc, &bid);
    assert_eq!(wait(&pcb, &ticket).json(), json!({"status": "pending"}));
    let device_id = device_of(&ts, &bid, "김시험");
    approve(&ts, device_id);
    let now = ts.state.clock.now_ms();
    let w = wait(&pcb, &ticket);
    assert_eq!(w.status, 200);
    assert_eq!(
        w.json(),
        json!({"status": "ok", "role": "staff", "name": "김시험", "expires_at": now + 43_200_000})
    );
    let s = with_pc_cookie(&ts, &w).get("/pc/api/session");
    assert_eq!(s.status, 200);
    assert_eq!(s.json()["role"], "staff");
    assert_eq!(s.json()["name"], "김시험");
    assert_eq!(s.json()["display"], "다산 김시험");

    let (data, actor_role, actor_device): (String, String, i64) = ts.read(|c| {
        c.query_row(
            "SELECT data, actor_role, actor_device_id FROM events WHERE kind = 'pc_login'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!(
        serde_json::from_str::<Value>(&data).unwrap(),
        json!({"as": "staff", "first": true})
    );
    assert_eq!(actor_role, "staff");
    assert_eq!(actor_device, device_id);
    ts.settle_alerts();
    let alerts: Vec<_> = ts
        .door
        .alerts()
        .into_iter()
        .filter(|a| a.0 == "new_browser")
        .collect();
    assert_eq!(
        alerts,
        vec![("new_browser".to_string(), Some("김시험".to_string()), None)]
    );

    // 승인된 짝으로 다시 오면 바로 세션이에요.
    let again = login(&pcb, "staff", "김시험", STAFF_PIN);
    assert_eq!(again.json()["status"], "ok");
    assert_eq!(again.json()["role"], "staff");
}

#[test]
fn staff_four_digit_pin() {
    let ts = TestServer::start();
    let asked = ts.door.count("login");
    let r = login(&client(&ts), "staff", "김시험", "0420");
    assert_eq!(code_of(&r), (400, "pin_too_short".to_string()));
    assert_eq!(ts.door.count("login"), asked, "입구에 묻지 않아요");
    for bad in [
        json!({"as": "staff", "name": "김시험"}),
        json!({"as": "staff", "pin": STAFF_PIN}),
    ] {
        let r = client(&ts).post("/pc/api/login", &bad);
        assert_eq!(r.status, 400, "{bad}");
    }
}

#[test]
fn office_pair_serves_staff() {
    let ts = server();
    // 개통실로 승인받은 짝 → 직원으로도 대기 없이.
    let (bid, ticket) = pending_then_approved(&ts, "office", "박시험", OFFICE_PIN);
    let pcb = with_bid(&client(&ts), &bid);
    assert_eq!(wait(&pcb, &ticket).json()["role"], "office");
    let r = login(&pcb, "staff", "박시험", OFFICE_PIN);
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["status"], "ok");
    assert_eq!(r.json()["role"], "staff");
    let s = with_pc_cookie(&ts, &r).get("/pc/api/session");
    assert_eq!(s.json()["role"], "staff");
    // 반대로: 직원으로 승인받은 짝 → 개통실 명단에 있으면 개통실로도 대기 없이.
    let (bid, ticket) = pending_then_approved(&ts, "staff", "박시험", OFFICE_PIN);
    let pcb = with_bid(&client(&ts), &bid);
    assert_eq!(wait(&pcb, &ticket).json()["role"], "staff");
    let r = login(&pcb, "office", "박시험", OFFICE_PIN);
    assert_eq!(r.json()["status"], "ok");
    assert_eq!(r.json()["role"], "office");
    // 개통실 명단에 없는 사람은 짝이 있어도 개통실로는 안 돼요.
    let (bid, _) = pending_then_approved(&ts, "staff", "김시험", STAFF_PIN);
    let r = login(&with_bid(&client(&ts), &bid), "office", "김시험", STAFF_PIN);
    assert_eq!(code_of(&r), (403, "forbidden".to_string()));
}

#[test]
fn office_wait_still_needs_office_names() {
    let ts = server();
    let r = login(&client(&ts), "office", "박시험", OFFICE_PIN);
    let office_ticket = r.json()["wait_ticket"].as_str().unwrap().to_string();
    let office_bid = r.cookie("__Host-gp_bid").unwrap();
    let r = login(&client(&ts), "staff", "박시험", OFFICE_PIN);
    let staff_ticket = r.json()["wait_ticket"].as_str().unwrap().to_string();
    let staff_bid = r.cookie("__Host-gp_bid").unwrap();
    seed::office(&ts, &[]);
    approve(&ts, device_of(&ts, &office_bid, "박시험"));
    approve(&ts, device_of(&ts, &staff_bid, "박시험"));
    let w = wait(&with_bid(&client(&ts), &office_bid), &office_ticket);
    assert_eq!(code_of(&w), (403, "forbidden".to_string()));
    // 직원 대기표는 개통실 명단을 보지 않아요.
    let w = wait(&with_bid(&client(&ts), &staff_bid), &staff_ticket);
    assert_eq!(w.status, 200);
    assert_eq!(w.json()["role"], "staff");
}

#[test]
fn device_list_shows_as() {
    let ts = server();
    let r = login(&client(&ts), "staff", "김시험", STAFF_PIN);
    let staff_bid = r.cookie("__Host-gp_bid").unwrap();
    let staff_dev = device_of(&ts, &staff_bid, "김시험");
    let r = login(&client(&ts), "office", "박시험", OFFICE_PIN);
    let office_bid = r.cookie("__Host-gp_bid").unwrap();
    let office_dev = device_of(&ts, &office_bid, "박시험");
    ts.login("이시험", "1357");
    let admin = ts.pc_admin();
    let list = admin.get("/pc/api/devices").json();
    let rows = list["devices"].as_array().unwrap();
    let row = |id: i64| rows.iter().find(|d| d["device_id"] == id).unwrap().clone();
    assert_eq!(row(staff_dev)["as"], "staff");
    assert_eq!(row(office_dev)["as"], "office");
    let app = rows.iter().find(|d| d["kind"] == "app").unwrap();
    assert_eq!(app["as"], Value::Null);
    let admin_row = rows.iter().find(|d| d["person"] == "관리자").unwrap();
    assert_eq!(admin_row["as"], "admin");
    // 같은 짝이 나중에 다른 역할로 오면 가장 최근 것을 보여요.
    approve(&ts, office_dev);
    let r = login(
        &with_bid(&client(&ts), &office_bid),
        "staff",
        "박시험",
        OFFICE_PIN,
    );
    assert_eq!(r.json()["role"], "staff");
    let list = admin.get("/pc/api/devices").json();
    let again = list["devices"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["device_id"] == office_dev)
        .unwrap()
        .clone();
    assert_eq!(again["as"], "staff");
}

#[test]
fn staff_reads_sales() {
    let ts = server();
    zn::world(&ts.sales_web, BASE, 3);
    ts.write(|tx| store::source_put(tx, BASE, 0)).unwrap();
    let (_, fresh) = ts
        .run(async { fetch::start(&ts.state, "auto", Why::Daily) })
        .unwrap();
    assert!(fresh);
    let until = Instant::now() + Duration::from_secs(30);
    while ts.state.sales.running.lock().unwrap().is_some() {
        assert!(Instant::now() < until, "받기가 끝나지 않아요");
        std::thread::sleep(Duration::from_millis(5));
    }
    ts.sales_web.answer(
        &req_plan_info(BASE, 101).url,
        &json!({"data": {"plan_name": "시험요금제", "data": "무제한"}}).to_string(),
    );
    let url = format!("{BASE}/img/card/11.png");
    ts.sales_web.answer_bytes(&url, PNG.to_vec());

    let staff = ts.pc_staff("김시험");
    for path in [
        "/pc/api/sales/data".to_string(),
        "/pc/api/sales/admin".to_string(),
        "/pc/api/sales/detail?kind=plan&id=101".to_string(),
        format!("/pc/sales/img/{}", img_id(&url)),
    ] {
        assert_eq!(staff.get(&path).status, 200, "{path}");
    }
    // 화면 U2: 직원도 '오늘 바뀐 것'을 봐요.
    let r = staff.get("/pc/api/sales/changes");
    assert_eq!(r.status, 200);
    assert!(r.json()["lines"].is_array(), "{}", r.json());
    for path in ["/pc/api/sales/runs", "/pc/api/sales/source"] {
        assert_eq!(
            code_of(&staff.get(path)),
            (403, "forbidden".to_string()),
            "{path}"
        );
    }
    let r = staff.post("/pc/api/sales/fetch", &json!({}));
    assert_eq!(code_of(&r), (403, "forbidden".to_string()));
    let r = staff.put("/pc/api/sales/admin/adds", &json!({"value": []}));
    assert_eq!(code_of(&r), (403, "forbidden".to_string()));
}

#[test]
fn staff_session_is_trimmed() {
    let ts = server();
    let keys = |v: Value| -> BTreeSet<String> { v.as_object().unwrap().keys().cloned().collect() };
    let staff = ts.pc_staff("김시험").get("/pc/api/session");
    assert_eq!(staff.status, 200);
    assert_eq!(
        keys(staff.json()),
        [
            "display",
            "expires_at",
            "idle_logout",
            "idle_minutes",
            "name",
            "now",
            "role",
            "server_version"
        ]
        .into_iter()
        .map(String::from)
        .collect()
    );
    let office = ts.pc_office("박시험").get("/pc/api/session").json();
    assert!(office.get("public_url").is_some());
    assert!(office.get("notices").is_some());
    assert_eq!(office["role"], "office");
    // 직원도 나가기가 돼요.
    let h = ts.pc_staff("김시험");
    assert_eq!(h.post("/pc/api/logout", &json!({})).status, 200);
    assert_eq!(h.get("/pc/api/session").status, 401);
}

#[test]
fn staff_photos_forbidden() {
    let ts = server();
    let staff = ts.pc_staff("김시험");
    let sha = "a".repeat(64);
    for path in [
        format!("/pc/photos/{sha}"),
        format!("/pc/photos/{sha}/thumb"),
    ] {
        assert_eq!(
            code_of(&staff.get(&path)),
            (403, "forbidden".to_string()),
            "{path}"
        );
    }
}
