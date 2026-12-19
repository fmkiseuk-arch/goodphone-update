//! PC 관리자 로그인 시험(약속 2-8, 설계 4-4): 아무 브라우저에서나, 쉬운 비밀번호는 403이고 세지 않음, 틀림 세기와
//! `admin_fail` 알림, 입구의 1시간 10번 막힘, 주소마다 1시간 5번, 새 브라우저 모두의 1시간 5번(승인된 관리자
//! 브라우저는 주소 한도와 이 한도를 보지 않고, 자기 틀림만 1시간 5번까지예요. 둘 다 (관리자, 브라우저) 10분 잠금보다
//! 길어요), 입구가 안 될 때.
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

/// 네 번마다 승인된 관리자 브라우저와 주소를 바꿔 가며(짝 잠금과 브라우저 한 대의 1시간 한도에 걸리지 않게) 틀린
/// 비밀번호를 `n`번 보내요. 새 브라우저는 모두 합쳐 다섯 번에서 서버가 막아서(맞는 비밀번호도요) 쓸 브라우저를 먼저
/// 다 승인해 두고 보내요.
fn wrong_times(ts: &TestServer, n: usize) -> Vec<Resp> {
    let browsers: Vec<Http> = (0..n.div_ceil(4))
        .map(|k| approved(ts, &format!("198.51.100.{}", k + 1)))
        .collect();
    (0..n)
        .map(|i| admin_login(&browsers[i / 4], "000000"))
        .collect()
}

/// 맞는 비밀번호로 한 번 로그인해 둔(승인된 관리자 줄이 있는) 브라우저의 손님.
fn approved(ts: &TestServer, ip: &str) -> Http {
    let h = from(ts, &ids::new_uuid_v4(), ip);
    assert_eq!(admin_login(&h, "735190").status, 200);
    h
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
        // 점검 DOOR-6: 관리자PIN은 출퇴근 앱이 아니라 출퇴근 시트의 [설정] 탭에서 바꿔요.
        let message = r.json()["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        assert!(message.contains("[설정] 탭"), "{message}");
        assert!(message.contains("6자리 이상"), "{message}");
        assert!(!message.contains("출퇴근 앱"), "{message}");
    }
    assert_eq!(failure_rows(&ts), 0);
    assert_eq!(ts.door.admin_fail_count(), 0);
}

#[test]
fn admin_pin_blank_for_the_gateway_is_400() {
    // 점검 DOOR-5: 출퇴근 입구(자바스크립트)는 U+FEFF도 빈칸으로 봐요. 그런 비밀번호를 보내면 입구가 `bad_request`로
    // 답해 연결 상태가 '안 닿음'으로 바뀌니, 입구에 묻지 않고 400이에요.
    let ts = TestServer::start();
    let asked = ts.door.count("admin");
    let state = ts.state.door.status().state;
    for pin in ["\u{feff}", " \u{feff}\u{3000}\u{feff} ", "   "] {
        let r = admin_login(&client(&ts), pin);
        assert_eq!(r.status, 400, "{pin:?}");
        assert_eq!(r.code(), "bad_request", "{pin:?}");
        assert_eq!(r.json()["error"]["field"], "pin", "{pin:?}");
    }
    assert_eq!(ts.door.count("admin"), asked);
    assert_eq!(ts.state.door.status().state, state);
    assert_eq!(failure_rows(&ts), 0);
    assert_eq!(ts.door.admin_fail_count(), 0);
}

#[test]
fn wrong_admin_pin_counts_and_alerts() {
    let ts = TestServer::start();
    let spare = approved(&ts, "198.51.100.77");
    for r in wrong_times(&ts, 6) {
        assert_eq!(r.status, 401);
        assert_eq!(r.code(), "bad_credentials");
    }
    assert_eq!(
        alerts_of(&ts, "admin_fail"),
        vec![("admin_fail".to_string(), None, Some(6))]
    );
    let seventh = admin_login(&spare, "000000");
    assert_eq!(seventh.code(), "bad_credentials");
    assert_eq!(alerts_of(&ts, "admin_fail").len(), 1);
}

#[test]
fn door_locks_admin_after_eleven() {
    let ts = TestServer::start();
    // 새 브라우저는 서버가 다섯 번에서 막고 승인된 관리자 브라우저 한 대도 1시간에 다섯 번까지라, 그 둘로는 입구의
    // 열한 번에 닿지 못해요(AUTH-4). 입구의 막힘은 승인된 관리자 브라우저 셋으로 가요(브라우저마다 네 번까지라 짝
    // 잠금에도 한 대의 한도에도 걸리지 않아요).
    let browsers = [
        approved(&ts, "198.51.100.1"),
        approved(&ts, "198.51.100.2"),
        approved(&ts, "198.51.100.3"),
    ];
    for i in 0..11 {
        let r = admin_login(&browsers[i % 3], "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    assert_eq!(ts.door.door_alerts(), vec!["admin_locked".to_string()]);
    assert_eq!(ts.door.admin_fail_count(), 11);
    // 세 번만 틀린 브라우저(짝 잠금 아님)가 맞는 비밀번호를 보내도 입구가 막아요.
    let h = &browsers[2];
    let r = admin_login(h, "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.admin_fail_count(), 11);
    assert_eq!(failure_rows(&ts), 11);
    // 뒤에서 보내는 알림이 끝난 뒤에 시계를 옮겨요(알림의 답이 옮긴 뒤에 오면 서버 시계의 구글 차이가 1시간으로 잡혀요).
    ts.advance(Duration::from_secs(3600));
    assert_eq!(admin_login(h, "735190").status, 200);
}

/// 한 브라우저가 주소를 바꿔 가며 다섯 번 틀리면 어느 주소에서 와도 막혀요. (관리자, 브라우저) 10분 잠금보다 1시간
/// 한도(새 브라우저 모두의 다섯 번)가 길어서, 10분이 지나도 가장 이른 틀림이 1시간 창을 벗어날 때까지예요.
#[test]
fn admin_browser_locks_after_five_from_any_address() {
    let ts = TestServer::start();
    let bid = ids::new_uuid_v4();
    for i in 0..5 {
        let r = admin_login(&from(&ts, &bid, &format!("192.0.2.{i}")), "000000");
        assert_eq!(r.code(), "bad_credentials");
    }
    let r = admin_login(&from(&ts, &bid, "192.0.2.50"), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.count("admin"), 5);
    ts.advance(Duration::from_secs(601));
    let r = admin_login(&from(&ts, &bid, "192.0.2.50"), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.json()["error"]["retry_after_s"], 2999);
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

    // 새 브라우저 한도도 같은 다섯 번이라, 다른 주소의 새 브라우저도 같이 막혀요(승인된 브라우저는 아래 시험).
    let other = admin_login(&from(&ts, &ids::new_uuid_v4(), "203.0.113.8"), "735190");
    assert_eq!(other.status, 429);
    assert_eq!(other.code(), "login_locked");
    assert_eq!(ts.door.count("admin"), 5);

    ts.advance(Duration::from_secs(3600));
    let back = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "735190");
    assert_eq!(back.status, 200);
    assert_eq!(ts.door.count("admin"), 6);
}

/// 그 브라우저 번호로 승인된 PC 기기 줄을 넣어요(주인 = `person`).
fn put_pc_device(ts: &TestServer, bid: &str, person: &str, state: &str) {
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO devices(kind, install_id, person, state, first_seen_at, last_seen_at)
             VALUES ('pc', ?1, ?2, ?3, ?4, ?4)",
            rusqlite::params![bid, person, state, now],
        )
    })
    .unwrap();
}

#[test]
fn new_browsers_share_one_admin_budget_below_the_door_lock() {
    // 실무자 점검 AUTH-4: 주소마다 다섯 번이라 주소 셋(5 + 5 + 1)이면 입구의 '1시간 10번' 막힘이 걸려 사장님의 맞는
    // 비밀번호도 한 시간 거절됐어요. 관리자로 승인된 적 없는 브라우저는 모두 합쳐 1시간에 다섯 번까지만 입구로 가요.
    let ts = TestServer::start();
    for i in 0..5 {
        let ip = format!("198.51.100.{}", i / 2 + 1);
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), &ip), "000000");
        assert_eq!(r.status, 401, "{i}");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    assert_eq!(ts.door.count("admin"), 5);
    // 여섯 번째: 네 번째 주소의 새 브라우저. 서버가 입구를 부르지 않고 막아요.
    let sixth = admin_login(&from(&ts, &ids::new_uuid_v4(), "198.51.100.9"), "000000");
    assert_eq!(sixth.status, 429);
    assert_eq!(sixth.code(), "login_locked");
    assert_eq!(sixth.json()["error"]["message"], LOCKED_MESSAGE);
    assert_eq!(sixth.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.count("admin"), 5);
    assert_eq!(ts.door.admin_fail_count(), 5);
    assert!(ts.door.door_alerts().is_empty());
    assert_eq!(failure_rows(&ts), 5);
    // 다른 사람으로 승인됐거나 관리자 줄이 해제된 브라우저도 새 브라우저와 같아요.
    let (staff_bid, released_bid) = (ids::new_uuid_v4(), ids::new_uuid_v4());
    put_pc_device(&ts, &staff_bid, "박시험", "approved");
    put_pc_device(&ts, &released_bid, "관리자", "released");
    for bid in [&staff_bid, &released_bid] {
        let r = admin_login(&from(&ts, bid, "198.51.100.10"), "735190");
        assert_eq!(r.status, 429, "{bid}");
        assert_eq!(r.code(), "login_locked");
    }
    assert_eq!(ts.door.count("admin"), 5);

    // 가장 이른 틀림이 1시간 창을 벗어나면 새 브라우저도 다시 돼요.
    ts.advance(Duration::from_secs(3600));
    let back = admin_login(&from(&ts, &ids::new_uuid_v4(), "198.51.100.9"), "735190");
    assert_eq!(back.status, 200);
    assert_eq!(ts.door.count("admin"), 6);
}

#[test]
fn approved_admin_browser_skips_the_address_cap_and_the_budget() {
    let ts = TestServer::start();
    let ip = "203.0.113.7";
    let owner = approved(&ts, ip);
    // 같은 주소(매장 와이파이)의 새 브라우저들이 다섯 번 틀려 주소 한도와 새 브라우저 한도(다섯 번)가 찼어요.
    for _ in 0..5 {
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "000000");
        assert_eq!(r.code(), "bad_credentials");
    }
    assert_eq!(ts.door.count("admin"), 6);
    for at in [ip, "203.0.113.20"] {
        let fresh = admin_login(&from(&ts, &ids::new_uuid_v4(), at), "735190");
        assert_eq!(fresh.status, 429, "{at}");
        assert_eq!(fresh.code(), "login_locked");
    }
    assert_eq!(ts.door.count("admin"), 6);
    // 사장님의 승인된 브라우저는 같은 주소에서 맞는 비밀번호로 들어가요(남의 틀림은 이 브라우저의 한도에 세지 않아요).
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(ts.door.count("admin"), 7);
    assert!(ts.door.door_alerts().is_empty());
}

#[test]
fn approved_admin_browser_still_locks_on_its_own_five() {
    let ts = TestServer::start();
    let owner = approved(&ts, "192.0.2.1");
    for i in 0..5 {
        let r = admin_login(&owner, "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    // 그 브라우저의 1시간 한도(다섯 번)가 10분 짝 잠금보다 길어요.
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.count("admin"), 6);
}

/// 새 눈 점검 AUTH-4: 승인된 관리자 브라우저 한 대가 10분 잠금이 풀릴 때마다 다시 틀려도(5번 → 10분 → 5번 → 10분
/// → 1번이면 22분 만에 입구의 열한 번째였어요) 서버가 그 브라우저의 1시간 다섯 번에서 막아 입구로 보내지 않아요.
/// 서버 PC처럼 여럿이 쓰는 승인된 브라우저 한 대로는 사장님의 맞는 비밀번호를 한 시간 막지 못해요.
#[test]
fn approved_admin_browser_alone_cannot_reach_the_door_lock() {
    let ts = TestServer::start();
    let shared = approved(&ts, "192.0.2.1");
    let other = approved(&ts, "192.0.2.2");
    assert_eq!(ts.door.count("admin"), 2);
    // 한 시간 동안 10분 1초마다, 막힐 때까지 틀린 비밀번호를 보내요.
    let mut wrong = 0;
    for round in 0..6 {
        for _ in 0..6 {
            let r = admin_login(&shared, "000000");
            if r.status == 429 {
                assert_eq!(r.code(), "login_locked", "{round}");
                break;
            }
            assert_eq!(r.code(), "bad_credentials", "{round}");
            wrong += 1;
        }
        assert!(ts.door.admin_fail_count() <= 5, "{round}: 입구 틀림 {}", ts.door.admin_fail_count());
        if round < 5 {
            ts.advance(Duration::from_secs(601));
        }
    }
    assert_eq!(wrong, 5);
    assert_eq!(ts.door.count("admin"), 7);
    assert_eq!(failure_rows(&ts), 5);
    assert!(ts.door.door_alerts().is_empty());
    // 짝 잠금(10분)이 풀린 뒤에도 그 브라우저는 다섯 번째 틀림이 1시간 창을 벗어날 때까지 막혀요(맞는 비밀번호도요).
    let r = admin_login(&shared, "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["message"], LOCKED_MESSAGE);
    assert_eq!(r.json()["error"]["retry_after_s"], 3600 - 5 * 601);
    assert_eq!(ts.door.count("admin"), 7);
    // 이 브라우저의 틀림은 사장님이 쓰는 다른 승인된 브라우저를 막지 않아요.
    let r = admin_login(&other, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    // 가장 이른 틀림이 1시간 창을 벗어나면 그 브라우저도 다시 돼요.
    ts.advance(Duration::from_secs(3600 - 5 * 601));
    assert_eq!(admin_login(&shared, "735190").status, 200);
}

/// 새 브라우저 모두(다섯 번)와 승인된 브라우저 한 대(다섯 번)를 다 써도 입구 틀림은 1시간에 열 번이라 입구의 막힘
/// (열한 번째)에 닿지 않아요. 그 뒤에도 사장님의 다른 승인된 브라우저는 맞는 비밀번호로 들어가요.
#[test]
fn new_browsers_and_one_approved_browser_stay_below_the_door_lock() {
    let ts = TestServer::start();
    let shared = approved(&ts, "192.0.2.1");
    let owner = approved(&ts, "192.0.2.2");
    // 새 브라우저가 먼저 다섯 번(주소 셋), 그 뒤 승인된 브라우저 한 대가 10분씩 쉬어 가며 틀려요.
    for i in 0..5 {
        let ip = format!("198.51.100.{}", i / 2 + 1);
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), &ip), "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    for round in 0..4 {
        for _ in 0..6 {
            if admin_login(&shared, "000000").status == 429 {
                break;
            }
        }
        // 그 사이 새 브라우저도 다시 두드려 봐요(서버가 막아요).
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), "198.51.100.50"), "000000");
        assert_eq!((r.status, r.code()), (429, "login_locked".to_string()), "{round}");
        if round < 3 {
            ts.advance(Duration::from_secs(601));
        }
    }
    assert_eq!(ts.door.admin_fail_count(), 10);
    assert_eq!(failure_rows(&ts), 10);
    assert!(ts.door.door_alerts().is_empty());
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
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
