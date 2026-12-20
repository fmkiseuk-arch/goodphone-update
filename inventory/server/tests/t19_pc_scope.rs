//! PC API 층 시험: `/pc/api`의 없는 주소·틀린 메서드도 JSON 실패와 공통 머리글, 바꾸는 요청의 `Origin`,
//! 쓰기 멈춤이 세션보다 먼저, `GET session`의 모양, 오래된 쿠키는 어떤 길이든 401(Review Focus 3),
//! 서버 PC 시계 알림, 개통실 역할을 요청마다 봄. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::auth::devices;
use goodphone_server::db::settings;
use goodphone_server::events::{Actor, Role};
use goodphone_server::server_version;
use goodphone_server::testkit::{seed, Resp, TestServer, T0};
use serde_json::{json, Value};

const PC_COOKIE: &str = "__Host-gp_pc";
const CLEAR_PC_COOKIE: &str = "__Host-gp_pc=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict";

/// 본문이 정확히 `{"error":{"code","message"}}`이고 머리글이 API 답의 것이에요.
fn assert_pc_error(ts: &TestServer, r: &Resp, status: u16, code: &str) {
    assert_eq!(r.status, status, "{code}");
    let v = r.json();
    let top: Vec<&String> = v.as_object().unwrap().keys().collect();
    assert_eq!(top, ["error"]);
    let mut keys: Vec<&str> = v["error"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(keys, ["code", "message"]);
    assert_eq!(v["error"]["code"], code);
    assert_eq!(
        r.header("content-type").as_deref(),
        Some("application/json; charset=utf-8")
    );
    let epoch = ts.http().get("/api/v1/hello").json()["epoch"].clone();
    assert_eq!(r.header("x-gp-epoch").map(Value::from), Some(epoch));
    assert!(r
        .header("x-gp-now")
        .is_some_and(|v| v.parse::<i64>().is_ok()));
    assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
    assert_eq!(
        r.header("x-robots-tag").as_deref(),
        Some("noindex, nofollow")
    );
}

/// 그 이름의 가장 최근 PC 세션: (session_id, device_id, ended_at, ended_why).
fn last_pc_session(ts: &TestServer, name: &str) -> (i64, i64, Option<i64>, Option<String>) {
    ts.read(|c| {
        c.query_row(
            "SELECT session_id, device_id, ended_at, ended_why FROM sessions
             WHERE scope = 'pc' AND name = ?1 ORDER BY session_id DESC LIMIT 1",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    })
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

#[test]
fn pc_unknown_path_and_method_are_json() {
    let ts = TestServer::start();
    let pc = ts.pc();
    assert_pc_error(&ts, &pc.get("/pc/api/nope"), 404, "not_found");
    assert_pc_error(
        &ts,
        &pc.put("/pc/api/session", &json!({})),
        405,
        "method_not_allowed",
    );
    assert_pc_error(
        &ts,
        &pc.request("DELETE", "/pc/api/logout"),
        405,
        "method_not_allowed",
    );
    let big = vec![b'a'; 2_000_000];
    let r = pc.post_raw("/pc/api/nope", &big);
    assert_pc_error(&ts, &r, 404, "not_found");
}

#[test]
fn changing_requests_need_the_exact_origin() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    let no_origin = office.without_header("Origin");
    assert_eq!(
        no_origin.post("/pc/api/logout", &json!({})).code(),
        "bad_origin"
    );
    for bad in [
        "https://evil.example".to_string(),
        format!("{}/", ts.base),
        "null".to_string(),
    ] {
        let r = office
            .with_header("Origin", &bad)
            .post("/pc/api/logout", &json!({}));
        assert_eq!(r.status, 403, "{bad}");
        assert_eq!(r.code(), "bad_origin", "{bad}");
        assert!(
            r.set_cookies().is_empty(),
            "{bad}: 403에는 쿠키를 지우지 않아요"
        );
    }
    assert_eq!(last_pc_session(&ts, "박시험").2, None);
    let r = office.post("/pc/api/logout", &json!({}));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({}));
    assert_eq!(last_pc_session(&ts, "박시험").3.as_deref(), Some("logout"));
    assert_eq!(r.cookie(PC_COOKIE).as_deref(), Some(""));
    assert!(r.set_cookies().iter().any(|c| c == CLEAR_PC_COOKIE));

    // 공개 주소가 없으면 어떤 Origin도 맞지 않아요.
    let again = ts.pc_office("박시험");
    ts.write(|tx| settings::set_json(tx, "public_url", &Value::Null))
        .unwrap();
    ts.state.settings.reload_sync(&ts.state.db).unwrap();
    let r = again.post("/pc/api/logout", &json!({}));
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "bad_origin");
}

#[test]
fn write_stop_answers_503_before_the_session() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    ts.state.mode.set_moving(true);
    let r = ts.pc().post("/pc/api/logout", &json!({}));
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "moving");
    assert!(r.set_cookies().iter().any(|c| c == CLEAR_PC_COOKIE));
    assert_eq!(office.get("/pc/api/session").status, 200);
    ts.state.mode.set_moving(false);
    ts.state.mode.enter_not_active(ts.state.clock.now_ms());
    assert_eq!(office.get("/pc/api/session").status, 200);
    let r = office.post("/pc/api/logout", &json!({}));
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "not_active");
    assert_eq!(last_pc_session(&ts, "박시험").2, None);
}

#[test]
fn session_shape() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    let r = office.get("/pc/api/session");
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json(),
        json!({
            "role": "office",
            "name": "박시험",
            "display": "사무실(왕) 박시험",
            "expires_at": T0 + 43_200_000,
            "now": T0,
            "server_version": server_version(),
            "public_url": ts.base,
            "notices": [],
            "idle_logout": false,
            "idle_minutes": 30,
        })
    );
    // 실무자 점검 SLIP-6 · UX-2: `now`는 서버 시계의 지금이에요. 화면은 `expires_at - now`로 남은 시간을 세요(브라우저
    // 시계가 서버와 달라도 '곧 끝나요'가 틀리지 않게). 시간이 흘러도 끝나는 때는 그대로예요.
    ts.clock.add(3_600_000);
    let v = office.get("/pc/api/session").json();
    assert_eq!(v["now"], T0 + 3_600_000);
    assert_eq!(v["expires_at"], T0 + 43_200_000);
    let v = ts.pc_admin().get("/pc/api/session").json();
    assert_eq!(v["role"], "admin");
    assert_eq!(v["name"], "관리자");
    assert_eq!(v["display"], "관리자");
}

#[test]
fn stale_cookie_is_401_every_way() {
    let ts = TestServer::start();
    let unauthorized = |r: Resp, why: &str| {
        assert_eq!(r.status, 401, "{why}");
        assert_eq!(r.code(), "unauthorized", "{why}");
    };

    // ① 12시간: 쓴다고 늘어나지 않아요.
    let office = ts.pc_office("박시험");
    for _ in 0..3 {
        ts.clock.add(3_600_000);
        assert_eq!(office.get("/pc/api/session").status, 200);
    }
    ts.clock.add(43_199_999 - 3 * 3_600_000);
    assert_eq!(office.get("/pc/api/session").status, 200);
    ts.clock.add(1);
    unauthorized(office.get("/pc/api/session"), "12시간");

    // ② 판 번호가 새로 생김.
    let office = ts.pc_office("박시험");
    let now = ts.state.clock.now_ms();
    ts.write(|tx| settings::new_epoch(tx, now)).unwrap();
    unauthorized(office.get("/pc/api/session"), "판 번호");

    // ③ 다른 곳에서 로그아웃.
    let office = ts.pc_office("박시험");
    let other = office.clone();
    assert_eq!(other.post("/pc/api/logout", &json!({})).status, 200);
    unauthorized(office.get("/pc/api/session"), "로그아웃");

    // ④ 브라우저 해제.
    let office = ts.pc_office("박시험");
    let (_, device_id, _, _) = last_pc_session(&ts, "박시험");
    let now = ts.state.clock.now_ms();
    ts.write(|tx| devices::release(tx, device_id, &admin_actor(), now))
        .unwrap();
    unauthorized(office.get("/pc/api/session"), "해제");

    // ⑤ 아무 글이나 든 쿠키, 앱 열쇠를 쿠키로.
    let app_key = ts.login("김시험", "0420");
    for junk in [
        "x".to_string(),
        "A".repeat(42),
        "A".repeat(44),
        "A".repeat(43),
        app_key.clone(),
    ] {
        let r = ts
            .pc()
            .with_cookie(&format!("{PC_COOKIE}={junk}"))
            .get("/pc/api/session");
        unauthorized(r, "쿠키 글");
    }

    // ⑥ 앱 열쇠를 Authorization으로만.
    unauthorized(
        ts.pc().with_token(&app_key).get("/pc/api/session"),
        "앱 열쇠",
    );
    unauthorized(ts.pc().get("/pc/api/session"), "쿠키 없음");
}

#[test]
fn clock_off_notice() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    let clock_notices = |office: &goodphone_server::testkit::Http| -> Vec<Value> {
        let v = office.get("/pc/api/session").json();
        v["notices"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|n| n["code"] == "clock_off")
            .cloned()
            .collect()
    };
    ts.door.set_skew_ms(-360_000);
    ts.hello_now();
    assert_eq!(ts.state.clock.pc_minus_google_ms(), Some(360_000));
    let found = clock_notices(&office);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["message"], "서버 PC 시계가 6분 틀려요");

    ts.state.mode.set_clock_wrong(true);
    let found = clock_notices(&office);
    assert_eq!(found.len(), 1);
    assert_eq!(
        found[0]["message"],
        "서버 PC 시계가 6분 틀려요. 고칠 때까지 저장이 멈춰요"
    );

    ts.state.mode.set_clock_wrong(false);
    ts.door.set_skew_ms(240_000);
    ts.hello_now();
    assert!(clock_notices(&office).is_empty());
}

#[test]
fn door_down_notice_says_why() {
    // 점검 DOOR-2: 출퇴근 연결이 안 될 때 맨 위 줄이 까닭(연결 상태)과 누가 할 일인지를 말해요. 코드는 그대로
    // `door_down` 하나예요.
    use goodphone_server::door::fake::FakeMode;
    use goodphone_server::door::DoorState;
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    let door_notice = |office: &goodphone_server::testkit::Http| -> Vec<String> {
        let v = office.get("/pc/api/session").json();
        v["notices"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|n| n["code"] == "door_down")
            .map(|n| n["message"].as_str().unwrap().to_string())
            .collect()
    };
    assert!(door_notice(&office).is_empty());
    let mut seen = Vec::new();
    for (mode, words) in [
        (FakeMode::BadKey, vec!["키", "설치.cmd 2", "①"]),
        (
            FakeMode::NonJson(DoorState::OldDeploy),
            vec!["예전 버전", "다시 배포"],
        ),
        (
            FakeMode::NonJson(DoorState::AccessSetting),
            vec!["접근 설정"],
        ),
        (FakeMode::NonJson(DoorState::Quota), vec!["사용량"]),
    ] {
        ts.door.set_mode(mode.clone());
        ts.hello_now();
        let found = door_notice(&office);
        assert_eq!(found.len(), 1, "{mode:?}");
        for word in words {
            assert!(found[0].contains(word), "{mode:?}: {}", found[0]);
        }
        assert!(found[0].contains("사장님"), "{mode:?}: {}", found[0]);
        seen.push(found[0].clone());
    }
    ts.door.set_mode(FakeMode::NoAnswer);
    ts.hello_now();
    assert_eq!(
        door_notice(&office),
        ["출퇴근 연결이 안 돼요. 10분 넘게 그대로면 사장님께 알려 주세요"]
    );
    seen.extend(door_notice(&office));
    seen.sort();
    seen.dedup();
    assert_eq!(seen.len(), 5, "까닭마다 글이 달라요: {seen:?}");
    ts.door.set_mode(FakeMode::Normal);
    ts.hello_now();
    assert!(door_notice(&office).is_empty());
}

#[test]
fn office_role_is_checked_every_request() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    seed::office(&ts, &[]);
    let r = office.get("/pc/api/session");
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "unauthorized");
    assert_eq!(last_pc_session(&ts, "박시험").3.as_deref(), Some("role"));

    seed::office(&ts, &["박시험"]);
    let office = ts.pc_office("박시험");
    seed::office(&ts, &[]);
    ts.state.mode.set_moving(true);
    let r = office.get("/pc/api/session");
    assert_eq!(r.status, 401);
    assert_eq!(last_pc_session(&ts, "박시험").2, None);
}
