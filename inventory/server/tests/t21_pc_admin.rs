//! PC 관리자 로그인 시험(약속 2-8, 설계 4-4): 아무 브라우저에서나, 쉬운 비밀번호는 403이고 세지 않음, 틀림 세기와
//! `admin_fail` 알림, 입구의 1시간 10번 막힘, 주소마다 1시간 5번, 새 브라우저 모두의 1시간 4번(승인된 관리자
//! 브라우저는 주소 한도와 이 한도를 보지 않고, 자기 틀림만 1시간 5번까지예요. 둘 다 (관리자, 브라우저) 10분 잠금보다
//! 길어요), 모든 브라우저를 합쳐 1시간 10번(입구의 막힘에 닿지 않게), 입구가 안 될 때.
//! 시험 값은 모두 지어낸 것이에요.

use goodphone_server::door::fake::FakeMode;
use goodphone_server::door::CallClass;
use goodphone_server::ids;
use goodphone_server::ops;
use goodphone_server::testkit::{Http, Opts, Resp, TestServer};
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

/// APIFUZZ-2: [설정] ⑧의 [연결] · [열쇠 다시 받기] · [이 PC 열쇠 맡기기]도 비밀번호 칸에 빈칸뿐이면 입구에 묻지 않고
/// 400이에요. 전에는 입구가 `bad_request`로 답해 연결 상태가 '안 닿음'이 되고, 모든 PC 맨 위에 '출퇴근 연결이 안 돼요'가
/// 떴어요.
#[test]
fn ledger_admin_pin_blank_for_the_gateway_is_400() {
    let ts = TestServer::start();
    let owner = admin_session(&ts, "192.0.2.2");
    // [열쇠 맡기기]는 이 PC에 열쇠 파일이 있고 입구에 다른 열쇠가 있어야 입구가 비밀번호를 봐요.
    let now = ts.state.clock.now_ms();
    goodphone_server::slip::lock::replace_key(&ts.state.cfg.data_dir, &[7u8; 32], now)
        .expect("열쇠 파일");
    ts.door.set_vault(Some(
        "CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg=".to_string(),
    ));
    let ops = ["vault_get", "vault_put", "ledger_set"];
    let asked = ops.map(|op| ts.door.count(op));
    let state = ts.state.door.status().state;
    let book = "https://docs.google.com/spreadsheets/d/FAKEBOOK_abcdefghijklmnopqrstu/edit#gid=0";
    for pin in [" ", "\u{feff}"] {
        let tries = [
            owner.post("/pc/api/ledger/key", &json!({ "admin_pin": pin })),
            owner.post("/pc/api/ledger/key/put", &json!({ "admin_pin": pin })),
            owner.put(
                "/pc/api/ledger",
                &json!({"link": book, "tab": "굳폰", "admin_pin": pin}),
            ),
        ];
        for (i, r) in tries.iter().enumerate() {
            assert_eq!(
                (r.status, r.code()),
                (400, "bad_request".to_string()),
                "{i} {pin:?}"
            );
            assert_eq!(r.json()["error"]["field"], "admin_pin", "{i} {pin:?}");
        }
    }
    assert_eq!(ops.map(|op| ts.door.count(op)), asked);
    assert_eq!(ts.state.door.status().state, state);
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
fn server_stops_admin_tries_before_the_door_lock() {
    // 2차 점검 MFLOWADMIN-1 · MTEST-1: 승인된 관리자 브라우저 셋(브라우저마다 네 번까지라 짝 잠금에도 한 대의 한도에도
    // 걸리지 않아요)이면 입구의 열한 번째 틀림에 닿아 입구가 관리자 비밀번호를 한 시간 막았어요(백업 · 열쇠 · 장부도
    // 같이). 이제 서버를 거친 관리자 틀림이 1시간에 열 번이면 어느 브라우저든 서버가 입구를 부르지 않고 막아요.
    let ts = TestServer::start();
    let browsers = [
        approved(&ts, "198.51.100.1"),
        approved(&ts, "198.51.100.2"),
        approved(&ts, "198.51.100.3"),
    ];
    for i in 0..10 {
        let r = admin_login(&browsers[i % 3], "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let r = admin_login(&browsers[1], "000000");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["message"], LOCKED_MESSAGE);
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    // 이 브라우저가 스스로 막힐 만큼 틀린 것이 아니라 모두의 열 번이 찬 것이라, 그 까닭(`scope: "all"`)을 알려 화면이
    // '다른 브라우저로도 안 돼요'를 말하게 해요(새 눈 MFLOWADMIN-2).
    assert_eq!(r.json()["error"]["scope"], "all");
    assert_eq!(ts.door.admin_fail_count(), 10);
    assert!(ts.door.door_alerts().is_empty());
    assert_eq!(failure_rows(&ts), 10);
    // 맞는 비밀번호도 가장 이른 틀림이 창을 벗어날 때까지 기다려요(입구로 보냈다가 틀리면 열한 번째라서요).
    let h = &browsers[2];
    let r = admin_login(h, "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["scope"], "all");
    // 승인된 적 없는 브라우저도 같은 까닭이에요('전에 쓰던 브라우저에서 하라'는 말은 맞지 않아요).
    let r = admin_login(&from(&ts, &ids::new_uuid_v4(), "192.0.2.77"), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.json()["error"]["scope"], "all");
    assert_eq!(ts.door.count("admin"), 13);
    // 뒤에서 보내는 알림이 끝난 뒤에 시계를 옮겨요(알림의 답이 옮긴 뒤에 오면 서버 시계의 구글 차이가 1시간으로 잡혀요).
    ts.advance(Duration::from_secs(3600));
    assert_eq!(admin_login(h, "735190").status, 200);
    assert!(ts.door.door_alerts().is_empty());
}

/// 입구 자신의 막힘(서버를 거치지 않고 입구를 바로 두드린 열한 번)은 서버가 입구의 답대로 `login_locked`로 알려요.
#[test]
fn door_lock_itself_is_login_locked() {
    let ts = TestServer::start();
    for i in 0..11 {
        let r = ts.run(async {
            ts.state
                .door
                .call("admin", json!({"pin": "000000"}), CallClass::Person)
                .await
        });
        assert!(r.is_err(), "{i}");
    }
    assert_eq!(ts.door.door_alerts(), vec!["admin_locked".to_string()]);
    assert_eq!(ts.door.admin_fail_count(), 11);
    let r = admin_login(&client(&ts), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(failure_rows(&ts), 0);
    ts.advance(Duration::from_secs(3600));
    assert_eq!(admin_login(&client(&ts), "735190").status, 200);
}

/// 2차 점검 MSEC-1 · MSEAMSRV-1 · MFLOWADMIN-1: 새 브라우저 다섯 번 + 승인된 브라우저 A 다섯 번 + 승인된 브라우저 B
/// 한 번이 입구의 열한 번째였어요(승인된 브라우저마다 다섯 번이라서요). 이제 새 브라우저 네 번(3차 점검 A3-auth-1) +
/// A 다섯 번 + B 한 번이 열 번이고, B의 두 번째부터는 서버가 막아요.
#[test]
fn two_approved_browsers_cannot_reach_the_door_lock() {
    let ts = TestServer::start();
    let a = approved(&ts, "192.0.2.1");
    let b = approved(&ts, "192.0.2.2");
    for i in 0..4 {
        let ip = format!("198.51.100.{}", i + 1);
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), &ip), "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let mut refused = 0;
    for h in [&a, &b] {
        for _ in 0..6 {
            let r = admin_login(h, "000000");
            if r.status == 429 {
                assert_eq!(r.code(), "login_locked");
                refused += 1;
            } else {
                assert_eq!(r.code(), "bad_credentials");
            }
        }
    }
    assert_eq!(refused, 6, "A의 여섯 번째와 B의 두 번째부터 다섯 번");
    assert_eq!(ts.door.admin_fail_count(), 10);
    assert!(ts.door.door_alerts().is_empty());
    assert_eq!(failure_rows(&ts), 10);
}

/// 새 눈 MFLOWADMIN-1: 개통실 · 직원 로그인의 이름 칸에 '관리자'(빈칸을 섞어도)를 넣고 틀리면 그 틀림이 관리자 틀림
/// 줄로 남았어요. 공개 주소에서 브라우저 번호를 매번 새로 해 열 번 보내면 모두의 열 번이 차서 사장님이 쓰던 승인된
/// 브라우저와 설치 화면까지 한 시간 막혔고, 사장님께 '관리자 비밀번호를 틀렸어요' 알림도 갔어요. 이제 이름 '관리자'는
/// 입구에 묻지 않고 세지도 않고 이름이 틀렸을 때와 같은 답이에요.
#[test]
fn name_login_with_the_admin_word_is_not_an_admin_failure() {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        ..Opts::default()
    });
    let owner = approved(&ts, "192.0.2.1");
    let asked = ts.door.count("login");
    for i in 0..10 {
        let (role, name) = if i % 2 == 0 {
            ("staff", "관리자")
        } else {
            ("office", "관 리 자")
        };
        let ip = format!("198.51.100.{}", i + 1);
        let r = from(&ts, &ids::new_uuid_v4(), &ip).post(
            "/pc/api/login",
            &json!({"as": role, "name": name, "pin": "000000"}),
        );
        assert_eq!(r.status, 401, "{i}");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    assert_eq!(ts.door.count("login"), asked);
    assert_eq!(failure_rows(&ts), 0);
    assert_eq!(ts.door.admin_fail_count(), 0);
    assert!(alerts_of(&ts, "admin_fail").is_empty());
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    let r = admin_login(&from(&ts, &ids::new_uuid_v4(), "192.0.2.9"), "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    let r = ts
        .setup()
        .post("/setup/api/login", &json!({"admin_pin": "735190"}));
    assert_eq!(r.status, 200, "{}", r.code());
}

/// 3차 점검 A3-auth-4: 개통실 · 직원 칸의 이름 '관리자'는 6자리 검사보다 먼저 보고, [관리자]를 고르라고 말해요(전에는
/// 비밀번호가 6자리 숫자가 아니면 '출퇴근 앱에서 비밀번호를 6자리로 바꿔 주세요'가 나왔어요). 답은 401
/// `bad_credentials` 그대로이고 입구에 묻지도 세지도 않아요.
#[test]
fn admin_word_name_says_to_pick_the_admin_tab() {
    let ts = TestServer::start();
    let asked = ts.door.count("login");
    for (role, name, pin) in [("office", "관 리 자", "ab12cd"), ("staff", "관리자", "000000")] {
        let r = from(&ts, &ids::new_uuid_v4(), "198.51.100.1").post(
            "/pc/api/login",
            &json!({"as": role, "name": name, "pin": pin}),
        );
        assert_eq!(r.status, 401, "{name:?}: {}", r.code());
        assert_eq!(r.code(), "bad_credentials", "{name:?}");
        let message = r.json()["error"]["message"].as_str().unwrap_or_default().to_string();
        assert!(message.contains("[관리자]"), "{message}");
    }
    assert_eq!(ts.door.count("login"), asked);
    assert_eq!(failure_rows(&ts), 0);
}

/// 3차 점검 A3-auth-3: 로그인 화면이 이름 칸에서 시작해서, 습관대로 친 6자리 비밀번호가 이름 칸으로 갈 수 있어요. 숫자뿐인
/// 이름(명단에 없어요)은 입구에 묻지 않고 400 `bad_request`(`field: name`)이에요. 틀림 줄(지우지 않는 표 · 백업)의 이름
/// 자리에 비밀번호가 남지 않아요. 골라 둔 이름 뒤에 친 6자리('가나다123456', 새 눈 검토)도 같아요.
#[test]
fn digits_only_name_is_refused_before_the_door() {
    let ts = TestServer::start();
    let asked = ts.door.count("login");
    for (role, name) in [
        ("staff", "123456"),
        ("office", " 12 34\u{3000}56 "),
        ("staff", "가나다123456"),
        ("office", "가나다 123 456"),
    ] {
        let r = from(&ts, &ids::new_uuid_v4(), "198.51.100.1").post(
            "/pc/api/login",
            &json!({"as": role, "name": name, "pin": "123456"}),
        );
        assert_eq!(r.status, 400, "{name:?}: {}", r.code());
        assert_eq!(r.code(), "bad_request", "{name:?}");
        assert_eq!(r.json()["error"]["field"], "name", "{name:?}");
        let message = r.json()["error"]["message"].as_str().unwrap_or_default().to_string();
        assert!(message.contains("이름 칸에 숫자"), "{message}");
    }
    assert_eq!(ts.door.count("login"), asked);
    assert_eq!(failure_rows(&ts), 0);
    // 숫자가 섞인 이름은 그대로 입구에 물어요(이름이 틀리면 지금처럼 401이에요).
    let r = from(&ts, &ids::new_uuid_v4(), "198.51.100.2").post(
        "/pc/api/login",
        &json!({"as": "staff", "name": "가나다2", "pin": "123456"}),
    );
    assert_eq!(r.status, 401, "{}", r.code());
    assert_eq!(ts.door.count("login"), asked + 1);
}

/// 2차 점검 MTEST-1: 여럿이 쓰는 승인된 관리자 브라우저(개통실 PC)에서 다섯 번 틀려도 새 브라우저 몫(다섯 번)은 차지
/// 않아요. 전에는 그 다섯 번으로 사장님의 새 브라우저(새 노트북 · 지운 브라우저)가 한 시간 막혔어요.
#[test]
fn approved_browser_failures_do_not_fill_new_budget() {
    let ts = TestServer::start();
    let shared = approved(&ts, "192.0.2.1");
    for i in 0..5 {
        let r = admin_login(&shared, "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let r = admin_login(&from(&ts, &ids::new_uuid_v4(), "192.0.2.9"), "735190");
    assert_eq!(r.status, 200, "{}", r.code());
}

/// 새 눈 MTEST-1: 승인된 공용 PC가 다섯 번 틀려도 같은 주소(같은 매장 와이파이 · 터널의 같은 공인 주소)의 새 브라우저는
/// 주소 한도(1시간 다섯 번)에 막히지 않아요. 주소 한도도 새 브라우저 몫처럼 승인된 관리자 브라우저의 틀림을 세지
/// 않아요(승인된 브라우저는 자기 다섯 번과 모두의 열 번이 막아요).
#[test]
fn approved_browser_failures_do_not_fill_the_address_cap() {
    let ts = TestServer::start();
    let ip = "192.0.2.1";
    let shared = approved(&ts, ip);
    for i in 0..5 {
        let r = admin_login(&shared, "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "735190");
    assert_eq!(r.status, 200, "{}", r.code());
}

/// 2차 점검 MFLOWADMIN-2: 새 브라우저 몫(1시간 네 번, 3차 점검 A3-auth-1)이 차면 사장님의 맞는 비밀번호도 새 브라우저에서는 막혀요. 그
/// 까닭(`scope`)을 알려 화면이 '전에 쓰던 브라우저에서 로그인'을 말하게 하고, 몫이 처음 찬 때 사장님께 한 번 알려요
/// (하루 여섯 번째 알림만으로는 몫에서 멈춘 사람을 몰랐어요).
#[test]
fn full_new_browser_budget_says_why_and_alerts_once() {
    let ts = TestServer::start();
    let owner = approved(&ts, "192.0.2.1");
    let wrong_new = |n: usize| {
        let ip = format!("198.51.100.{n}");
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), &ip), "000000");
        assert_eq!(r.code(), "bad_credentials", "{n}");
    };
    // 새 브라우저 틀림: 0분에 하나, 10분에 하나, 20분에 둘(네 번째에서 몫이 차요).
    wrong_new(1);
    ts.advance(Duration::from_secs(600));
    wrong_new(2);
    ts.advance(Duration::from_secs(600));
    for n in 3..5 {
        wrong_new(n);
    }
    let r = admin_login(&from(&ts, &ids::new_uuid_v4(), "198.51.100.9"), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["scope"], "new_browser");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600 - 1200);
    assert_eq!(
        alerts_of(&ts, "admin_fail"),
        vec![("admin_fail".to_string(), None, Some(4))]
    );
    // 사장님이 쓰던 승인된 브라우저는 들어가요.
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    // 가장 이른 틀림이 창을 벗어난 뒤 몫이 다시 차도, 알린 지 1시간 안이면 또 알리지 않아요(하루 여섯 번째 알림은
    // 그대로예요).
    ts.advance(Duration::from_secs(2401));
    wrong_new(6);
    assert_eq!(alerts_of(&ts, "admin_fail").len(), 1);
    ts.advance(Duration::from_secs(600));
    wrong_new(7);
    assert_eq!(
        alerts_of(&ts, "admin_fail"),
        vec![
            ("admin_fail".to_string(), None, Some(4)),
            ("admin_fail".to_string(), None, Some(6)),
        ]
    );
}

/// 한 브라우저가 주소를 바꿔 가며 네 번 틀리면 어느 주소에서 와도 막혀요. 새 브라우저 모두의 1시간 네 번(3차 점검
/// A3-auth-1)이 (관리자, 브라우저) 10분 잠금(다섯 번)보다 먼저 차고, 10분이 지나도 가장 이른 틀림이 1시간 창을 벗어날
/// 때까지예요. 승인된 적 없는 브라우저라 '전에 관리자로 로그인한 브라우저' 안내(`scope: new_browser`)가 붙어요.
#[test]
fn admin_browser_locks_after_four_from_any_address() {
    let ts = TestServer::start();
    let bid = ids::new_uuid_v4();
    for i in 0..4 {
        let r = admin_login(&from(&ts, &bid, &format!("192.0.2.{i}")), "000000");
        assert_eq!(r.code(), "bad_credentials");
    }
    let r = admin_login(&from(&ts, &bid, "192.0.2.50"), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(r.json()["error"]["scope"], "new_browser");
    assert_eq!(ts.door.count("admin"), 4);
    ts.advance(Duration::from_secs(601));
    let r = admin_login(&from(&ts, &bid, "192.0.2.50"), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.json()["error"]["retry_after_s"], 2999);
    assert_eq!(r.json()["error"]["scope"], "new_browser");
    assert_eq!(ts.door.count("admin"), 4);
}

#[test]
fn admin_pin_tries_per_address_are_capped() {
    let ts = TestServer::start();
    let ip = "203.0.113.7";
    // 3차 점검 A3-auth-1: 새 브라우저 모두의 몫(네 번)이 주소 한도(다섯 번)보다 먼저 차요.
    for _ in 0..4 {
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "000000");
        assert_eq!(r.status, 401);
        assert_eq!(r.code(), "bad_credentials");
    }
    assert_eq!(ts.door.count("admin"), 4);
    let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "735190");
    assert_eq!(r.status, 429);
    assert_eq!(r.code(), "login_locked");
    assert_eq!(r.json()["error"]["message"], LOCKED_MESSAGE);
    assert_eq!(r.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.count("admin"), 4);
    assert_eq!(failure_rows(&ts), 4);
    assert_eq!(ts.door.admin_fail_count(), 4);
    assert!(ts.door.door_alerts().is_empty());

    // 새 브라우저 한도라서, 다른 주소의 새 브라우저도 같이 막혀요(승인된 브라우저는 아래 시험).
    let other = admin_login(&from(&ts, &ids::new_uuid_v4(), "203.0.113.8"), "735190");
    assert_eq!(other.status, 429);
    assert_eq!(other.code(), "login_locked");
    assert_eq!(ts.door.count("admin"), 4);

    ts.advance(Duration::from_secs(3600));
    let back = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "735190");
    assert_eq!(back.status, 200);
    assert_eq!(ts.door.count("admin"), 5);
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
    // 비밀번호도 한 시간 거절됐어요. 관리자로 승인된 적 없는 브라우저는 모두 합쳐 1시간에 네 번까지만 입구로 가요(3차
    // 점검 A3-auth-1: 승인된 브라우저 한 대의 다섯 번과 더해도 모두의 열 번에 못 닿게요).
    let ts = TestServer::start();
    for i in 0..4 {
        let ip = format!("198.51.100.{}", i / 2 + 1);
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), &ip), "000000");
        assert_eq!(r.status, 401, "{i}");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    assert_eq!(ts.door.count("admin"), 4);
    // 다섯 번째: 세 번째 주소의 새 브라우저. 서버가 입구를 부르지 않고 막아요.
    let fifth = admin_login(&from(&ts, &ids::new_uuid_v4(), "198.51.100.9"), "000000");
    assert_eq!(fifth.status, 429);
    assert_eq!(fifth.code(), "login_locked");
    assert_eq!(fifth.json()["error"]["message"], LOCKED_MESSAGE);
    assert_eq!(fifth.json()["error"]["retry_after_s"], 3600);
    assert_eq!(ts.door.count("admin"), 4);
    assert_eq!(ts.door.admin_fail_count(), 4);
    assert!(ts.door.door_alerts().is_empty());
    assert_eq!(failure_rows(&ts), 4);
    // 다른 사람으로 승인됐거나 관리자 줄이 해제된 브라우저도 새 브라우저와 같아요.
    let (staff_bid, released_bid) = (ids::new_uuid_v4(), ids::new_uuid_v4());
    put_pc_device(&ts, &staff_bid, "박시험", "approved");
    put_pc_device(&ts, &released_bid, "관리자", "released");
    for bid in [&staff_bid, &released_bid] {
        let r = admin_login(&from(&ts, bid, "198.51.100.10"), "735190");
        assert_eq!(r.status, 429, "{bid}");
        assert_eq!(r.code(), "login_locked");
    }
    assert_eq!(ts.door.count("admin"), 4);

    // 가장 이른 틀림이 1시간 창을 벗어나면 새 브라우저도 다시 돼요.
    ts.advance(Duration::from_secs(3600));
    let back = admin_login(&from(&ts, &ids::new_uuid_v4(), "198.51.100.9"), "735190");
    assert_eq!(back.status, 200);
    assert_eq!(ts.door.count("admin"), 5);
}

#[test]
fn approved_admin_browser_skips_the_address_cap_and_the_budget() {
    let ts = TestServer::start();
    let ip = "203.0.113.7";
    let owner = approved(&ts, ip);
    // 같은 주소(매장 와이파이)의 새 브라우저들이 네 번 틀려 새 브라우저 한도(네 번)가 찼어요.
    for _ in 0..4 {
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "000000");
        assert_eq!(r.code(), "bad_credentials");
    }
    assert_eq!(ts.door.count("admin"), 5);
    for at in [ip, "203.0.113.20"] {
        let fresh = admin_login(&from(&ts, &ids::new_uuid_v4(), at), "735190");
        assert_eq!(fresh.status, 429, "{at}");
        assert_eq!(fresh.code(), "login_locked");
    }
    assert_eq!(ts.door.count("admin"), 5);
    // 사장님의 승인된 브라우저는 같은 주소에서 맞는 비밀번호로 들어가요(남의 틀림은 이 브라우저의 한도에 세지 않아요).
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(ts.door.count("admin"), 6);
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

/// 새 브라우저 모두(네 번)와 승인된 브라우저 한 대(다섯 번)를 다 써도 입구 틀림은 1시간에 아홉 번이라 모두의 열 번에도
/// 입구의 막힘(열한 번째)에도 닿지 않아요. 사장님의 다른 승인된 브라우저는 그대로 들어가요(3차 점검 A3-auth-1: 새
/// 브라우저 몫이 다섯 번일 때는 열 번이 차서 사장님도 가장 이른 틀림이 창을 벗어날 때까지 기다렸어요).
#[test]
fn new_browsers_and_one_approved_browser_stay_below_the_door_lock() {
    let ts = TestServer::start();
    let shared = approved(&ts, "192.0.2.1");
    let owner = approved(&ts, "192.0.2.2");
    // 새 브라우저가 먼저 네 번(주소 둘), 그 뒤 승인된 브라우저 한 대가 10분씩 쉬어 가며 틀려요.
    for i in 0..4 {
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
    assert_eq!(ts.door.admin_fail_count(), 9);
    assert_eq!(failure_rows(&ts), 9);
    assert!(ts.door.door_alerts().is_empty());
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
}

/// 3차 점검 A3-auth-1: 승인된 공용 PC 한 대에서 다섯 번(그 브라우저의 몫) 틀리고, 같은 PC의 시크릿 창이나 다른 주소의
/// 새 브라우저로 더 틀려도 모두의 열 번에 닿지 않아요(한 대의 몫 다섯 번 + 새 브라우저 몫 네 번 = 아홉 번). 전에는 새
/// 브라우저 몫이 다섯 번이라 열 번이 차서 사장님의 다른 승인된 브라우저와 설치 화면까지 한 시간 막혔어요.
#[test]
fn one_approved_browser_cannot_fill_the_all_budget() {
    let ts = TestServer::start();
    let owner = approved(&ts, "192.0.2.2");
    let shared = approved(&ts, "192.0.2.1");
    for i in 0..5 {
        let r = admin_login(&shared, "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    let mut wrong = 0;
    for i in 0..12 {
        let ip = if i % 2 == 0 { "192.0.2.1" } else { "198.51.100.9" };
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), ip), "000000");
        if r.status == 429 {
            assert_eq!(r.code(), "login_locked", "{i}");
            break;
        }
        assert_eq!(r.code(), "bad_credentials", "{i}");
        wrong += 1;
    }
    assert_eq!(wrong, 4, "새 브라우저 몫");
    assert_eq!(ts.door.admin_fail_count(), 9);
    assert_eq!(failure_rows(&ts), 9);
    assert!(ts.door.door_alerts().is_empty());
    let r = admin_login(&owner, "735190");
    assert_eq!(r.status, 200, "{}", r.code());
}

/// 맞는 비밀번호로 로그인해 둔 관리자 세션(승인된 브라우저 번호 쿠키와 세션 쿠키를 같이 보내요).
fn admin_session(ts: &TestServer, ip: &str) -> Http {
    let bid = ids::new_uuid_v4();
    let r = admin_login(&from(ts, &bid, ip), "735190");
    assert_eq!(r.status, 200, "{}", r.code());
    let token = r.cookie("__Host-gp_pc").unwrap();
    client(ts)
        .with_cookie(&format!("__Host-gp_pc={token}; __Host-gp_bid={bid}"))
        .with_header("CF-Connecting-IP", ip)
}

/// 3차 점검 A3-auth-2: 입구는 [장부 연결](`ledger_set`) · [열쇠 다시 받기](`vault_get`) · [열쇠 맡기기](`vault_put`)의
/// 관리자 비밀번호 틀림도 로그인과 한 창에서 세는데, 서버는 막힘을 보지도 틀림을 적지도 않았어요. 서버 셈이 9~10번일 때
/// 사장님이 장부 칸에 비밀번호를 잘못 넣으면 입구의 열한 번째가 돼 관리자 비밀번호가 한 시간 막혔어요. 이제 이 길도
/// 그 세션 브라우저의 틀림으로 세고, 모두의 열 번이 차면 입구에 묻지 않고 429예요.
#[test]
fn ledger_and_key_admin_pins_share_the_all_budget() {
    let ts = TestServer::start();
    let owner = admin_session(&ts, "192.0.2.2");
    let other = approved(&ts, "192.0.2.1");
    for i in 0..4 {
        let ip = format!("198.51.100.{}", i + 1);
        let r = admin_login(&from(&ts, &ids::new_uuid_v4(), &ip), "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    for i in 0..5 {
        let r = admin_login(&other, "000000");
        assert_eq!(r.code(), "bad_credentials", "{i}");
    }
    assert_eq!(failure_rows(&ts), 9);
    let r = owner.post("/pc/api/ledger/key", &json!({"admin_pin": "000000"}));
    assert_eq!((r.status, r.code()), (401, "bad_credentials".to_string()));
    assert_eq!(failure_rows(&ts), 10);
    assert_eq!(ts.door.admin_fail_count(), 10);
    // [열쇠 맡기기]는 이 PC의 열쇠 파일이 있어야 입구까지 가요(접수가 없으면 어느 열쇠든 맞아요).
    let now = ts.state.clock.now_ms();
    goodphone_server::slip::lock::replace_key(&ts.state.cfg.data_dir, &[7u8; 32], now)
        .expect("열쇠 파일");
    let asked = ["vault_get", "vault_put", "ledger_set"].map(|op| ts.door.count(op));
    let book = "https://docs.google.com/spreadsheets/d/FAKEBOOK_abcdefghijklmnopqrstu/edit#gid=0";
    let tries = [
        owner.post("/pc/api/ledger/key", &json!({"admin_pin": "735190"})),
        owner.post("/pc/api/ledger/key/put", &json!({"admin_pin": "735190"})),
        owner.put(
            "/pc/api/ledger",
            &json!({"link": book, "tab": "가상탭", "admin_pin": "735190"}),
        ),
    ];
    for (i, r) in tries.iter().enumerate() {
        assert_eq!((r.status, r.code()), (429, "login_locked".to_string()), "{i}");
        assert_eq!(r.json()["error"]["scope"], "all", "{i}");
        // [설정] 장부 · 열쇠 칸은 서버 글을 그대로 보여 줘요. 얼마나 기다릴지와 모든 곳이 막혔다는 것을 말해요(새 눈
        // 검토: '조금 뒤에'만 나왔어요).
        assert_eq!(r.json()["error"]["retry_after_s"], 3600, "{i}");
        let message = r.json()["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        assert!(
            message.contains("60분 동안") && message.contains("모든 곳"),
            "{message}"
        );
    }
    assert_eq!(["vault_get", "vault_put", "ledger_set"].map(|op| ts.door.count(op)), asked);
    assert_eq!(ts.door.admin_fail_count(), 10);
    assert!(ts.door.door_alerts().is_empty());
    assert_eq!(failure_rows(&ts), 10);
}

/// 새 눈 검토(3차 점검 A3-auth-2): 장부 · 열쇠 길은 입구를 부르는 동안(뒤의 일이면 30초까지) 관리자 차례를 쥐어요. 그때
/// 주소 칸까지 잡으면 같은 주소(매장 와이파이)의 직원 · 개통실 로그인과 폰 앱 로그인이 모두 기다렸어요. 관리자 칸만 잡아서
/// 같은 주소의 다른 로그인은 바로 답을 받아요.
#[test]
fn admin_pin_call_does_not_hold_the_address_turn() {
    let ts = TestServer::start();
    let owner = admin_session(&ts, "192.0.2.2");
    ts.door
        .set_delay(Some("vault_get"), None, Duration::from_secs(2));
    std::thread::scope(|s| {
        let slow = s.spawn(|| owner.post("/pc/api/ledger/key", &json!({"admin_pin": "735190"})));
        std::thread::sleep(Duration::from_millis(400));
        let started = std::time::Instant::now();
        let r = from(&ts, &ids::new_uuid_v4(), "192.0.2.2").post(
            "/pc/api/login",
            &json!({"as": "staff", "name": "없는사람", "pin": "000000"}),
        );
        let took = started.elapsed();
        assert_eq!(r.code(), "bad_credentials");
        assert!(
            took < Duration::from_millis(1000),
            "같은 주소의 직원 로그인이 {took:?} 기다렸어요"
        );
        let slow = slow.join().unwrap();
        assert_ne!(slow.status, 429, "{}", slow.code());
    });
    assert_eq!(ts.door.count("vault_get"), 1);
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
