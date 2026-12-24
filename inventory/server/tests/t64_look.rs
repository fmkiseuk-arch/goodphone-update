//! 찍으면 할 일을 알려 주는 `look`(계획 2A Task 7 · 2단계 약속 2-2·1-3·1-5·1-6 · 설계 4-1·4-2).

use goodphone_server::action::look::REJECTED_ONLY_SQL;
use goodphone_server::events::{Actor, Role};
use goodphone_server::testkit::{seed, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const LOOK: &str = "/api/v1/look";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

fn stock(ts: &TestServer, place: &str, number: &str) {
    seed::batch(
        ts,
        place,
        "stock",
        &[("samsung", number, None)],
        "2026-12-01",
    );
}

fn units(numbers: &[&str]) -> Value {
    Value::Array(
        numbers
            .iter()
            .map(|n| json!({"brand": "samsung", "number": n}))
            .collect(),
    )
}

fn look_raw(ts: &TestServer, token: &str, body: &Value) -> Resp {
    ts.http().with_token(token).post(LOOK, body)
}

fn look(ts: &TestServer, token: &str, numbers: &[&str], place_id: Option<i64>) -> Value {
    let r = look_raw(
        ts,
        token,
        &json!({ "units": units(numbers), "place_id": place_id }),
    );
    assert_eq!(
        r.status,
        200,
        "{} {}",
        r.code(),
        String::from_utf8_lossy(&r.body)
    );
    r.json()
}

/// 답의 줄 가운데 그 번호.
fn row<'a>(v: &'a Value, number: &str) -> &'a Value {
    v["units"]
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["number"] == number)
        .unwrap_or_else(|| panic!("{number} 줄이 없어요"))
}

fn place(ts: &TestServer, name: &str) -> Value {
    json!({ "place_id": seed::place_id(ts, name), "name": name })
}

fn kim_at(ts: &TestServer, store: &str) -> String {
    ts.work_today("김시험", store);
    ts.login("김시험", "0420")
}

/// 공용 폰의 사람 없는 열쇠.
fn nobody(ts: &TestServer) -> String {
    let r = ts.login_on(INSTALL_A, "이시험", "1357", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let token = r.json()["token"].as_str().unwrap().to_string();
    let device_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE install_id = ?1",
            [INSTALL_A],
            |r| r.get(0),
        )
        .unwrap()
    });
    let admin = Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    let at = ts.state.clock.now_ms();
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    token
}

/// 약속 1-3의 열한 경우와 반려만 된 번호(창동이 '여기').
fn plant_cases(ts: &TestServer) {
    let model = seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::batch(
        ts,
        "창동",
        "stock",
        &[("samsung", "0000001", Some(model))],
        "2026-12-01",
    );
    seed::batch(
        ts,
        "창동",
        "pending",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    let changdong = seed::place_id(ts, "창동");
    let dasan = seed::place_id(ts, "다산");
    let main = seed::place_id(ts, "본점");
    stock(ts, "다산", "0000003");
    seed::set_unit(
        ts,
        "0000003",
        &format!("state = 'transit', to_place_id = {changdong}"),
    );
    stock(ts, "창동", "0000004");
    seed::set_unit(
        ts,
        "0000004",
        &format!("state = 'transit', to_place_id = {dasan}"),
    );
    stock(ts, "창동", "0000005");
    seed::set_unit(
        ts,
        "0000005",
        &format!(
            "state = 'customer_out', state_at = state_at - {}",
            2 * DAY_MS
        ),
    );
    stock(ts, "다산", "0000006");
    stock(ts, "다산", "0000007");
    seed::set_unit(
        ts,
        "0000007",
        &format!("state = 'transit', to_place_id = {main}"),
    );
    stock(ts, "다산", "0000008");
    seed::set_unit(ts, "0000008", "state = 'customer_out'");
    stock(ts, "창동", "0000009");
    seed::mark_out(ts, "0000009", "sale", true);
    stock(ts, "창동", "0000010");
    seed::mark_out(ts, "0000010", "return", true);
    seed::batch(
        ts,
        "창동",
        "rejected",
        &[("samsung", "0000012", None)],
        "2026-12-01",
    );
}

const ALL: [&str; 12] = [
    "0000001", "0000002", "0000003", "0000004", "0000005", "0000006", "0000007", "0000008",
    "0000009", "0000010", "0000011", "0000012",
];

#[test]
fn look_groups_and_can_for_staff() {
    let ts = TestServer::start();
    plant_cases(&ts);
    let kim = kim_at(&ts, "창동");
    let v = look(&ts, &kim, &ALL, None);
    assert_eq!(v["place"], place(&ts, "창동"));
    assert_eq!(v["units"].as_array().unwrap().len(), 12);
    let want: [(&str, &str, &str, Value, Value); 12] = [
        (
            "0000001",
            "stock",
            "stock_here",
            json!(["sell", "customer_out", "send", "defect_on"]),
            Value::Null,
        ),
        (
            "0000002",
            "pending",
            "pending_here",
            json!(["sell"]),
            Value::Null,
        ),
        (
            "0000003",
            "transit",
            "incoming_here",
            json!(["receive", "sell"]),
            Value::Null,
        ),
        (
            "0000004",
            "transit",
            "outgoing_here",
            json!(["cancel_send"]),
            Value::Null,
        ),
        (
            "0000005",
            "customer_out",
            "customer_out_here",
            json!(["sell", "customer_back"]),
            Value::Null,
        ),
        (
            "0000006",
            "stock",
            "elsewhere",
            json!(["take_over"]),
            Value::Null,
        ),
        (
            "0000007",
            "transit",
            "transit_elsewhere",
            json!(["receive_other"]),
            Value::Null,
        ),
        (
            "0000008",
            "customer_out",
            "customer_out_elsewhere",
            json!([]),
            json!("다산이나 개통실에 알려 주세요"),
        ),
        (
            "0000009",
            "out",
            "out_revivable",
            json!(["revive"]),
            Value::Null,
        ),
        (
            "0000010",
            "out",
            "out_returned",
            json!([]),
            json!("다시 들어왔으면 입고 화면에서 찍어 주세요"),
        ),
        (
            "0000011",
            "unknown",
            "unknown",
            json!([]),
            json!("입고 화면에서 찍어 주세요"),
        ),
        (
            "0000012",
            "unknown",
            "unknown",
            json!([]),
            json!("반려된 번호예요. 입고 화면에서 찍어 주세요"),
        ),
    ];
    for (number, state, group, can, message) in want {
        let r = row(&v, number);
        assert_eq!(r["state"], state, "{number}");
        assert_eq!(r["group"], group, "{number}");
        assert_eq!(r["can"], can, "{number}");
        assert_eq!(r["message"], message, "{number}");
    }

    // 여기 재고: 위치·모델·통신사·확인 표시.
    let r = row(&v, "0000001");
    assert_eq!(r["place"], place(&ts, "창동"));
    assert_eq!(r["to_place"], Value::Null);
    assert_eq!(r["days"], Value::Null);
    assert_eq!(r["confirmed"], true);
    assert_eq!(r["defect"], false);
    assert_eq!(r["carrier"], "unknown");
    assert_eq!(
        r["model"],
        json!({"model_name": "SM-A175N_128G", "pet_name": "갤럭시 A17", "colour": "그레이", "capacity": "128GB"})
    );
    assert_eq!(r["phoneclick"], Value::Null);
    assert_eq!(r["out_kind"], Value::Null);
    // 이동중: 받을 곳·폰클 이름·날 수.
    let r = row(&v, "0000003");
    assert_eq!(r["place"], place(&ts, "다산"));
    assert_eq!(r["to_place"], place(&ts, "창동"));
    assert_eq!(r["phoneclick"], "이동");
    assert_eq!(r["days"], 0);
    assert_eq!(row(&v, "0000004")["to_place"], place(&ts, "다산"));
    assert_eq!(row(&v, "0000007")["phoneclick"], "회수대기");
    // 고객분출 여기는 이틀 전부터.
    assert_eq!(row(&v, "0000005")["days"], 2);
    assert_eq!(row(&v, "0000005")["phoneclick"], Value::Null);
    // 나감: 종류·날짜.
    let r = row(&v, "0000009");
    assert_eq!(r["out_kind"], "sale");
    assert!(r["out_date"].as_str().is_some_and(|d| d.len() == 10));
    assert_eq!(row(&v, "0000010")["out_kind"], "return");
    // 모름: 비어 있어요.
    let r = row(&v, "0000011");
    for k in [
        "place",
        "to_place",
        "days",
        "out_kind",
        "out_date",
        "confirmed",
        "carrier",
        "model",
        "phoneclick",
    ] {
        assert_eq!(r[k], Value::Null, "{k}");
    }
    assert_eq!(r["defect"], false);
    assert_eq!(r["brand"], "samsung");
}

#[test]
fn look_never_calls_door() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    let before = ts.door.count("today");
    let v = look(&ts, &kim, &["0000001"], None);
    assert_eq!(ts.door.count("today"), before, "입구에 묻지 않아요");
    assert_eq!(row(&v, "0000001")["group"], "stock_here");
}

/// 출근 전에 앱을 켠 사람(점검 FLOWALL-1): 그때 받은 '일하지 않음'은 10분 기억돼요. 출근을 찍고 앱으로 돌아오면
/// (`/me`) 입구에 한 번 더 물어서, [찍어서 처리]의 단추와 [받을 이동]이 10분을 기다리지 않고 나와요. 두 주소는
/// 그대로 저장된 값만 봐요(입구에 묻지 않아요, 설계 4-2).
#[test]
fn clock_in_after_opening_the_app_shows_on_the_next_me() {
    let ts = TestServer::start();
    stock(&ts, "다산", "0000001");
    stock(&ts, "창동", "0000002");
    // 창동에서 다산으로 오는 이동 하나.
    ts.work_today("이시험", "창동");
    let lee = ts.login("이시험", "1357");
    let to = seed::place_id(&ts, "다산");
    let send = ts.action_body("send", &["0000002"], json!({ "to_place_id": to }));
    let r = ts.http().with_token(&lee).post("/api/v1/actions", &send);
    assert_eq!(r.status, 200, "{}", r.code());

    // 출근 전에 앱을 켰어요.
    let kim = ts.login("김시험", "0420");
    let get = |path: &str| -> Value {
        let r = ts.http().with_token(&kim).get(path);
        assert_eq!(r.status, 200, "{path} {}", r.code());
        r.json()
    };
    assert_eq!(get("/api/v1/me")["work"]["working"], false);
    let v = look(&ts, &kim, &["0000001"], None);
    assert_eq!(v["place"], Value::Null);
    assert_eq!(row(&v, "0000001")["can"], json!([]));

    // 1분 뒤에 다산으로 출근을 찍고, 30초 뒤에 앱으로 돌아왔어요.
    ts.advance(Duration::from_secs(60));
    ts.work_today("김시험", "다산");
    ts.advance(Duration::from_secs(30));
    let v = get("/api/v1/me");
    assert_eq!(v["work"]["working"], true, "출근을 찍은 사람이에요");
    assert_eq!(v["work"]["place_name"], "다산");

    let before = ts.door.count("today");
    let v = look(&ts, &kim, &["0000001"], None);
    assert_eq!(v["place"], place(&ts, "다산"));
    assert_eq!(
        row(&v, "0000001")["can"],
        json!(["sell", "customer_out", "send", "defect_on"])
    );
    let v = get("/api/v1/moves/incoming");
    assert_eq!(v["place"], place(&ts, "다산"));
    assert_eq!(v["moves"].as_array().unwrap().len(), 1);
    // 일하는 사람의 답은 그대로 10분 기억해요.
    assert_eq!(get("/api/v1/me")["work"]["working"], true);
    assert_eq!(ts.door.count("today"), before, "입구에 묻지 않아요");
}

#[test]
fn look_with_place_id_uses_that_place() {
    let ts = TestServer::start();
    stock(&ts, "다산", "0000001");
    stock(&ts, "창동", "0000002");
    let kim = kim_at(&ts, "창동");
    let dasan = seed::place_id(&ts, "다산");
    let v = look(&ts, &kim, &["0000001", "0000002"], Some(dasan));
    assert_eq!(v["place"], place(&ts, "다산"));
    assert_eq!(row(&v, "0000001")["group"], "stock_here");
    assert_eq!(row(&v, "0000002")["group"], "elsewhere");
    // 안 쓰는 위치는 400 `place_id`.
    let r = look_raw(
        &ts,
        &kim,
        &json!({ "units": units(&["0000001"]), "place_id": 999 }),
    );
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    assert_eq!(r.json()["error"]["field"], "place_id");
}

#[test]
fn look_without_stored_work_has_null_place_and_no_can() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "다산", "0000002");
    let lee = ts.login("이시험", "1357");
    let v = look(&ts, &lee, &["0000001", "0000002"], None);
    assert_eq!(v["place"], Value::Null);
    for n in ["0000001", "0000002"] {
        assert_eq!(row(&v, n)["group"], "elsewhere", "{n}");
        assert_eq!(row(&v, n)["can"], json!([]), "{n}");
    }
}

#[test]
fn look_no_person_key_has_empty_can() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    seed::mark_out(&ts, "0000002", "sale", true);
    let token = nobody(&ts);
    let v = look(&ts, &token, &["0000001", "0000002"], None);
    assert_eq!(v["place"], Value::Null);
    assert_eq!(row(&v, "0000001")["state"], "stock");
    assert_eq!(row(&v, "0000001")["can"], json!([]));
    assert_eq!(row(&v, "0000002")["can"], json!([]));
}

#[test]
fn look_office_relative_to_unit() {
    let ts = TestServer::start();
    stock(&ts, "다산", "0000001");
    stock(&ts, "창동", "0000002");
    let dasan = seed::place_id(&ts, "다산");
    seed::set_unit(
        &ts,
        "0000002",
        &format!("state = 'transit', to_place_id = {dasan}"),
    );
    let park = ts.login("박시험", "735190");
    let v = look(&ts, &park, &["0000001", "0000002"], None);
    assert_eq!(v["place"], Value::Null);
    let r = row(&v, "0000001");
    assert_eq!(r["group"], "stock_here");
    assert_eq!(
        r["can"],
        json!(["sell", "customer_out", "send", "defect_on"])
    );
    let r = row(&v, "0000002");
    assert_eq!(r["group"], "incoming_here");
    assert_eq!(
        r["can"],
        json!(["receive", "sell", "cancel_send", "defect_on"])
    );
}

#[test]
fn look_test_person_sees_test_unit_others_unknown() {
    let ts = TestServer::start();
    seed::test_batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    ts.work_today("테스트", "다산");
    let tester = ts.login("테스트", "2468");
    let v = look(&ts, &tester, &["0000001"], None);
    assert_eq!(row(&v, "0000001")["state"], "stock");
    assert_eq!(row(&v, "0000001")["group"], "stock_here");
    let kim = kim_at(&ts, "다산");
    let v = look(&ts, &kim, &["0000001"], None);
    assert_eq!(row(&v, "0000001")["state"], "unknown");
    assert_eq!(row(&v, "0000001")["group"], "unknown");
}

#[test]
fn look_limits() {
    let ts = TestServer::start();
    let kim = kim_at(&ts, "창동");
    let many: Vec<String> = (1..=501).map(|i| format!("{i:07}")).collect();
    let refs: Vec<&str> = many.iter().map(String::as_str).collect();
    let r = look_raw(&ts, &kim, &json!({ "units": units(&refs) }));
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    assert_eq!(r.json()["error"]["field"], "units");
    let r = look_raw(
        &ts,
        &kim,
        &json!({ "units": units(&["0000001", "0000001"]) }),
    );
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    // 500대는 돼요.
    let r = look_raw(&ts, &kim, &json!({ "units": units(&refs[..500]) }));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["units"].as_array().unwrap().len(), 500);
}

/// 최종 점검 LONGRUN-1: 모르는 번호가 반려된 폰인지도 상태가 아니라 번호로 찾아요(상태로 찾으면 번호마다 지금까지
/// 반려된 폰을 모두 읽어요. 폰클 들여오기를 되돌리면 한 번에 수천 대예요).
#[test]
fn rejected_only_query_finds_units_by_number() {
    let ts = TestServer::start();
    let plan = ts.plan(REJECTED_ONLY_SQL);
    assert!(
        plan[0].contains("INDEX units_number (number=?)"),
        "{plan:?}"
    );
}

#[test]
fn look_works_while_moving() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    ts.state.mode.set_moving(true);
    let v = look(&ts, &kim, &["0000001"], None);
    ts.state.mode.set_moving(false);
    assert_eq!(row(&v, "0000001")["group"], "stock_here");
}
