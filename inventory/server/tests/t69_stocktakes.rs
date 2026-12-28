//! 재고조사: 앱 `POST /api/v1/stocktakes`와 PC 목록·보기(계획 2A Task 12 · 2단계 약속 0-2·0-4·1-6·2-7·3-1 ·
//! 설계 8장). 칸마다의 수, 같은 조사 번호, 조사 중에 바뀐 폰, 거래처로 좁히기, 같은 번호·한도, 시험 폰을 봐요.

use goodphone_server::events::{Actor, Role};
use goodphone_server::testkit::{seed, Opts, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const TAKES: &str = "/api/v1/stocktakes";
const PC_TAKES: &str = "/pc/api/stocktakes";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const MINUTE: u64 = 60;
const DAY: u64 = 24 * 60 * MINUTE;

fn ok(r: &Resp) -> Value {
    assert_eq!(
        r.status,
        200,
        "{} {}",
        r.code(),
        String::from_utf8_lossy(&r.body)
    );
    r.json()
}

fn bad(r: &Resp, field: &str) {
    assert_eq!(
        (r.status, r.code().as_str()),
        (400, "bad_request"),
        "{}",
        String::from_utf8_lossy(&r.body)
    );
    assert_eq!(r.json()["error"]["field"], field);
}

fn put(ts: &TestServer, place: &str, state: &str, number: &str) -> String {
    seed::batch(ts, place, state, &[("samsung", number, None)], "2026-12-01")
}

fn pid(ts: &TestServer, name: &str) -> i64 {
    seed::place_id(ts, name)
}

fn at(ts: &TestServer, name: &str, pin: &str, store: &str) -> String {
    ts.work_today(name, store);
    ts.login(name, pin)
}

/// 조사 본문: 찍기를 10분 전에 시작했어요.
fn take(ts: &TestServer, place: &str, numbers: &[&str]) -> Value {
    let units: Vec<Value> = numbers
        .iter()
        .map(|n| json!({ "brand": "samsung", "number": n }))
        .collect();
    json!({
        "stocktake_id": goodphone_server::ids::new_uuid_v4(),
        "place_id": pid(ts, place),
        "supplier_id": null,
        "started_at": ts.state.clock.now_ms() - 10 * 60 * 1000,
        "units": units,
    })
}

fn post(ts: &TestServer, token: &str, body: &Value) -> Resp {
    ts.http().with_token(token).post(TAKES, body)
}

/// 목록 줄의 번호들(차례대로).
fn numbers(list: &Value) -> Vec<String> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|u| u["number"].as_str().unwrap().to_string())
        .collect()
}

fn count_events(ts: &TestServer, kind: &str) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM events WHERE kind = ?1", [kind], |r| {
            r.get(0)
        })
        .unwrap()
    })
}

fn state_of(ts: &TestServer, number: &str) -> String {
    ts.read(|c| {
        c.query_row(
            "SELECT state FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| r.get(0),
        )
        .unwrap()
    })
}

#[test]
fn stocktake_counts_every_bucket() {
    let ts = TestServer::start();
    for n in ["0000001", "0000002", "0000003", "0000004", "0000005"] {
        put(&ts, "창동", "stock", n);
    }
    seed::set_unit(&ts, "0000005", "defect = 1");
    put(&ts, "창동", "pending", "0000006");
    put(&ts, "창동", "pending", "0000007");
    put(&ts, "창동", "stock", "0000008");
    seed::set_unit(&ts, "0000008", "state = 'customer_out'");
    put(&ts, "다산", "stock", "0000009");
    seed::set_unit(
        &ts,
        "0000009",
        &format!("state = 'transit', to_place_id = {}", pid(&ts, "창동")),
    );
    put(&ts, "다산", "stock", "0000010");
    // 넣어 둔 폰은 모두 찍기를 시작하기(10분 전) 전에 있던 폰이에요.
    ts.advance(Duration::from_secs(20 * MINUTE));
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = take(
        &ts,
        "창동",
        &[
            "0000001", "0000002", "0000003", "0000004", "0000006", "0000010", "9999999", "0000009",
        ],
    );
    let v = ok(&post(&ts, &kim, &body));

    assert_eq!(v["stocktake_id"], body["stocktake_id"]);
    assert_eq!(
        v["place"],
        json!({ "place_id": pid(&ts, "창동"), "name": "창동" })
    );
    assert_eq!(v["supplier"], Value::Null);
    assert!(v["done_at"].is_i64());
    assert_eq!(
        v["counts"],
        json!({ "expected": 5, "seen": 4, "missing": 1, "extra": 2, "pending_seen": 1,
                "pending_missing": 1, "customer_out": 1, "incoming": 1, "changed": 0, "manual": 0,
                "manual_known": false })
    );
    assert_eq!(v["manual"], json!([]));
    let missing = &v["missing"][0];
    assert_eq!(missing["number"], "0000005");
    assert_eq!(missing["defect"], true);
    assert_eq!(missing["in_date"], "2026-12-01");
    assert_eq!(missing["changed"], false);
    assert_eq!(missing["model"], Value::Null);

    assert_eq!(numbers(&v["extra"]), ["0000010", "9999999"]);
    let elsewhere = &v["extra"][0];
    assert_eq!(elsewhere["group"], "elsewhere");
    assert_eq!(elsewhere["state"], "stock");
    assert_eq!(elsewhere["place"]["name"], "다산");
    assert_eq!(elsewhere["can"], json!(["take_over"]));
    assert_eq!(v["extra"][1]["state"], "unknown");

    let pending: Vec<(String, bool)> = v["pending"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            (
                p["number"].as_str().unwrap().to_string(),
                p["seen"].as_bool().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        pending,
        [
            ("0000006".to_string(), true),
            ("0000007".to_string(), false)
        ]
    );
    assert_eq!(numbers(&v["customer_out"]), ["0000008"]);
    assert_eq!(v["customer_out"][0]["seen"], false);
    assert_eq!(v["customer_out"][0]["days"], 0);
    assert_eq!(numbers(&v["incoming"]), ["0000009"]);
    assert_eq!(v["incoming"][0]["seen"], true);
    assert_eq!(v["incoming"][0]["from"]["name"], "다산");
    assert!(v["incoming"][0]["can"]
        .as_array()
        .unwrap()
        .contains(&json!("receive")));

    // 기록 한 줄(폰 없음), 재고는 그대로예요.
    assert_eq!(count_events(&ts, "stocktake_done"), 1);
    let (unit_id, data): (Option<i64>, String) = ts.read(|c| {
        c.query_row(
            "SELECT unit_id, data FROM events WHERE kind = 'stocktake_done'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(unit_id, None);
    let data: Value = serde_json::from_str(&data).unwrap();
    assert_eq!(data["stocktake_id"], body["stocktake_id"]);
    assert_eq!(state_of(&ts, "0000005"), "stock");
    assert_eq!(state_of(&ts, "0000010"), "stock");
}

#[test]
fn same_stocktake_id_returns_first_result() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    put(&ts, "창동", "stock", "0000002");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = take(&ts, "창동", &["0000001"]);
    let first = ok(&post(&ts, &kim, &body));
    ts.advance(Duration::from_secs(MINUTE));
    let mut other = take(&ts, "다산", &["0000002", "0000001"]);
    other["stocktake_id"] = body["stocktake_id"].clone();
    let again = ok(&post(&ts, &kim, &other));
    assert_eq!(again, first);
    assert_eq!(count_events(&ts, "stocktake_done"), 1);
    let rows: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM stocktakes", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(rows, 1);
}

#[test]
fn changed_after_start_flagged() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    put(&ts, "창동", "stock", "0000002");
    put(&ts, "다산", "stock", "0000003");
    let kim = at(&ts, "김시험", "0420", "창동");
    let mut body = take(&ts, "창동", &["0000002", "0000001"]);
    body["started_at"] = json!(ts.state.clock.now_ms());
    ts.advance(Duration::from_secs(MINUTE));
    // 찍기를 시작한 뒤에 판 폰과 이관해 온 폰.
    ok(&ts.app_action(&kim, "sell", &["0000001"], json!({})));
    ok(&ts.app_action(
        &kim,
        "take_over",
        &["0000003"],
        json!({ "reason": "다산 박스가 우리 매장에 옴" }),
    ));
    ts.advance(Duration::from_secs(MINUTE));
    let v = ok(&post(&ts, &kim, &body));
    assert_eq!(v["counts"]["expected"], 2);
    assert_eq!(v["counts"]["seen"], 1);
    assert_eq!(numbers(&v["missing"]), ["0000003"]);
    assert_eq!(v["missing"][0]["changed"], true);
    // 찍은 뒤에 팔린 폰은 남는 것으로 나오고 바뀜 표시가 붙어요.
    assert_eq!(numbers(&v["extra"]), ["0000001"]);
    assert_eq!(v["extra"][0]["state"], "out");
    assert_eq!(v["extra"][0]["changed"], true);
    assert_eq!(v["counts"]["changed"], 2);
}

#[test]
fn supplier_filter_limits_expected_only() {
    let ts = TestServer::start();
    let batch = put(&ts, "창동", "stock", "0000001");
    put(&ts, "창동", "stock", "0000002");
    put(&ts, "창동", "pending", "0000003");
    put(&ts, "다산", "stock", "0000004");
    let supplier = seed::supplier_id(&ts, "시험거래처");
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
            rusqlite::params![batch, supplier],
        )
    })
    .unwrap();
    let kim = at(&ts, "김시험", "0420", "창동");
    let mut body = take(&ts, "창동", &["0000001", "0000002", "0000004"]);
    body["supplier_id"] = json!(supplier);
    let v = ok(&post(&ts, &kim, &body));
    assert_eq!(
        v["supplier"],
        json!({ "supplier_id": supplier, "name": "시험거래처" })
    );
    assert_eq!(v["counts"]["expected"], 1);
    assert_eq!(v["counts"]["seen"], 1);
    assert_eq!(v["counts"]["missing"], 0);
    assert_eq!(v["counts"]["pending_missing"], 0);
    assert!(v["pending"].as_array().unwrap().is_empty());
    // 다른 거래처의 창동 재고는 남는 것이 아니에요. 남는 것은 거래처와 상관없어요.
    assert_eq!(numbers(&v["extra"]), ["0000004"]);

    let mut wrong = take(&ts, "창동", &["0000001"]);
    wrong["supplier_id"] = json!(7);
    bad(&post(&ts, &kim, &wrong), "supplier_id");
}

#[test]
fn duplicates_counted_once_and_limit() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let v = ok(&post(
        &ts,
        &kim,
        &take(&ts, "창동", &["0000001", "0000001", "0000001"]),
    ));
    assert_eq!(
        (
            &v["counts"]["expected"],
            &v["counts"]["seen"],
            &v["counts"]["extra"]
        ),
        (&json!(1), &json!(1), &json!(0))
    );

    let many: Vec<String> = (0..2001).map(|i| format!("9{i:06}")).collect();
    let refs: Vec<&str> = many.iter().map(String::as_str).collect();
    bad(&post(&ts, &kim, &take(&ts, "창동", &refs)), "units");
    let v = ok(&post(&ts, &kim, &take(&ts, "창동", &refs[..2000])));
    assert_eq!(v["counts"]["extra"], 2000);

    let mut b = take(&ts, "창동", &[]);
    b["place_id"] = json!(null);
    bad(&post(&ts, &kim, &b), "place_id");
    let mut b = take(&ts, "창동", &[]);
    b["place_id"] = json!(999_999);
    bad(&post(&ts, &kim, &b), "place_id");
    let mut b = take(&ts, "창동", &[]);
    b["stocktake_id"] = json!("not-a-uuid");
    bad(&post(&ts, &kim, &b), "stocktake_id");
    let mut b = take(&ts, "창동", &[]);
    b["started_at"] = json!("어제");
    bad(&post(&ts, &kim, &b), "started_at");
    let mut b = take(&ts, "창동", &[]);
    b["units"] = json!([{ "brand": "nokia", "number": "0000001" }]);
    bad(&post(&ts, &kim, &b), "units[0].brand");
}

#[test]
fn test_units_excluded() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    seed::test_batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    let kim = at(&ts, "김시험", "0420", "창동");
    let v = ok(&post(&ts, &kim, &take(&ts, "창동", &["0000002"])));
    assert_eq!(numbers(&v["missing"]), ["0000001"]);
    assert_eq!(numbers(&v["extra"]), ["0000002"]);
    assert_eq!(v["extra"][0]["state"], "unknown");

    let t = at(&ts, "테스트", "2468", "창동");
    let v = ok(&post(&ts, &t, &take(&ts, "창동", &[])));
    assert_eq!(numbers(&v["missing"]), ["0000002"]);
    assert_eq!(v["counts"]["expected"], 1);
    let flags: Vec<bool> = ts.read(|c| {
        let mut stmt = c
            .prepare("SELECT test FROM stocktakes ORDER BY done_at, stocktake_id")
            .unwrap();
        let rows = stmt.query_map([], |r| r.get(0)).unwrap();
        rows.collect::<rusqlite::Result<Vec<bool>>>().unwrap()
    });
    assert_eq!(flags.iter().filter(|t| **t).count(), 1);
}

#[test]
fn pc_list_and_detail() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    put(&ts, "창동", "stock", "0000002");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = take(&ts, "창동", &["0000001"]);
    let result = ok(&post(&ts, &kim, &body));
    let id = body["stocktake_id"].as_str().unwrap();

    let pc = ts.pc_office("박시험");
    let list = ok(&pc.get(PC_TAKES));
    let rows = list["stocktakes"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{list}");
    let row = &rows[0];
    assert_eq!(row["stocktake_id"], id);
    assert_eq!(row["place"], result["place"]);
    assert!(row["actor"].as_str().unwrap().contains("김시험"));
    assert_eq!(row["done_at"], result["done_at"]);
    assert_eq!(row["counts"], result["counts"]);
    assert_eq!(row["test"], false);

    let one = ok(&pc.get(&format!("{PC_TAKES}/{id}")));
    for k in [
        "stocktake_id",
        "place",
        "counts",
        "missing",
        "extra",
        "done_at",
    ] {
        assert_eq!(one[k], result[k], "{k}");
    }
    assert!(one["actor"].as_str().unwrap().contains("김시험"));
    assert_eq!(one["started_at"], body["started_at"]);
    let r = pc.get(&format!("{PC_TAKES}/00000000-0000-4000-8000-0000000000ff"));
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));

    // 30일이 지나면 목록에서 빠져요(보기는 그대로 돼요).
    ts.advance(Duration::from_secs(31 * DAY));
    let pc = ts.pc_office("박시험");
    assert!(ok(&pc.get(PC_TAKES))["stocktakes"]
        .as_array()
        .unwrap()
        .is_empty());
    ok(&pc.get(&format!("{PC_TAKES}/{id}")));
}

/// 점검 STOCK-3: 달의 1일에 한 조사는 그 달 31일에도 목록에 있어요(30일이 지났어도 이번 달 것은 보여 줘야
/// '이번 달 조사 안 한 매장'이 틀리지 않아요). 다음 달이 되면 30일 규칙대로 빠져요.
#[test]
fn pc_list_keeps_this_month_from_the_first_day() {
    // 한국 시각 2026-12-01 00:30에 켜요(12월은 31일까지 있어요).
    let dec1 = goodphone_server::clock::kst_day_start_ms("2026-12-01").unwrap();
    let ts = TestServer::start_with(Opts {
        now_ms: dec1 + 30 * 60 * 1000,
        ..Opts::default()
    });
    put(&ts, "창동", "stock", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = take(&ts, "창동", &["0000001"]);
    ok(&post(&ts, &kim, &body));
    let id = body["stocktake_id"].as_str().unwrap();

    // 30일 + 1시간 뒤: 아직 12월 31일이에요.
    ts.advance(Duration::from_secs(30 * DAY + 60 * MINUTE));
    assert_eq!(
        goodphone_server::clock::kst_date(ts.state.clock.now_ms()),
        "2026-12-31"
    );
    let pc = ts.pc_office("박시험");
    let list = ok(&pc.get(PC_TAKES));
    let rows = list["stocktakes"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{list}");
    assert_eq!(rows[0]["stocktake_id"], id);

    // 하루 더 지나 1월 1일이 되면 지난달 조사이고 30일도 넘어서 빠져요.
    ts.advance(Duration::from_secs(DAY));
    let pc = ts.pc_office("박시험");
    assert!(ok(&pc.get(PC_TAKES))["stocktakes"]
        .as_array()
        .unwrap()
        .is_empty());
}

/// LONGRUN-3: 목록은 최근 것만 주지만, 조사를 한 번이라도 했는지(`ever`)는 오래돼도 알려 줘요. [오늘] 화면이 이것으로
/// '아직 안 쓰는 기능'과 '오래 안 한 조사'를 갈라요. 시험 조사는 세지 않아요.
#[test]
fn pc_list_says_if_anyone_ever_counted() {
    let ts = TestServer::start();
    let pc = ts.pc_office("박시험");
    let v = ok(&pc.get(PC_TAKES));
    assert_eq!((&v["stocktakes"], &v["ever"]), (&json!([]), &json!(false)));

    put(&ts, "창동", "stock", "0000001");
    let t = at(&ts, "테스트", "2468", "창동");
    ok(&post(&ts, &t, &take(&ts, "창동", &[])));
    let v = ok(&pc.get(PC_TAKES));
    assert_eq!(v["stocktakes"][0]["test"], true);
    assert_eq!(v["ever"], false);

    let kim = at(&ts, "김시험", "0420", "창동");
    ok(&post(&ts, &kim, &take(&ts, "창동", &["0000001"])));
    assert_eq!(ok(&pc.get(PC_TAKES))["ever"], true);

    ts.advance(Duration::from_secs(47 * DAY));
    let v = ok(&ts.pc_office("박시험").get(PC_TAKES));
    assert_eq!((&v["stocktakes"], &v["ever"]), (&json!([]), &json!(true)));
}

#[test]
fn needs_person_and_stops_while_moving() {
    let ts = TestServer::start();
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
    let now = ts.state.clock.now_ms();
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, now))
        .unwrap();
    let r = post(&ts, &token, &take(&ts, "창동", &[]));
    assert_eq!((r.status, r.code().as_str()), (403, "need_person"));

    let kim = at(&ts, "김시험", "0420", "창동");
    ts.state.mode.set_moving(true);
    let r = post(&ts, &kim, &take(&ts, "창동", &[]));
    assert_eq!((r.status, r.code().as_str()), (503, "moving"));
}

/// 최종 검토(Task 12 R4 다시 정함): 공용 폰 매장도 재고조사를 해요. 설계 5-4처럼 일 하나짜리 열쇠(로그인의
/// `batch_id`에 조사 번호)로 그 조사만 보낼 수 있어요. 다른 조사 번호면 403 `forbidden`.
#[test]
fn shared_phone_stocktake_key_only_for_that_stocktake() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    let r = ts.login_on(INSTALL_A, "김시험", "0420", None);
    assert_eq!(r.status, 200, "{}", r.code());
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
    let now = ts.state.clock.now_ms();
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, now))
        .unwrap();
    ts.work_today("이시험", "창동");
    let body = take(&ts, "창동", &["0000001"]);
    let stocktake_id = body["stocktake_id"].as_str().unwrap().to_string();
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(&stocktake_id));
    assert_eq!(r.status, 200, "{}", r.code());
    let key = r.json()["token"].as_str().unwrap().to_string();

    let other = take(&ts, "창동", &["0000001"]);
    let r = post(&ts, &key, &other);
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    let v = ok(&post(&ts, &key, &body));
    assert_eq!(v["counts"]["seen"], 1);
    assert_eq!(count_events(&ts, "stocktake_done"), 1);
}

// ---- 나중에 찾음(화면 U4 Task 1 · 설계 5-6·5-7): 끝낸 조사의 없는 것 중 찾은 번호를 알려요 ----

const FOUND: &str = "/api/v1/stocktakes/found";

fn found_body(stocktake_id: &str, numbers: &[&str]) -> Value {
    let list: Vec<Value> = numbers
        .iter()
        .map(|n| json!({ "brand": "samsung", "number": n }))
        .collect();
    json!({ "stocktake_id": stocktake_id, "numbers": list })
}

fn stored_result(ts: &TestServer, id: &str) -> String {
    let id = id.to_string();
    ts.read(move |c| {
        c.query_row(
            "SELECT result FROM stocktakes WHERE stocktake_id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap()
    })
}

#[test]
fn found_marks_missing_numbers_once() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    put(&ts, "창동", "stock", "0000002");
    put(&ts, "창동", "stock", "0000003");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = take(&ts, "창동", &["0000003"]);
    let first = ok(&post(&ts, &kim, &body));
    assert_eq!(numbers(&first["missing"]), ["0000001", "0000002"]);
    let id = body["stocktake_id"].as_str().unwrap();
    let before = stored_result(&ts, id);

    let lee = at(&ts, "이시험", "1357", "창동");
    let v = ok(&ts
        .http()
        .with_token(&lee)
        .post(FOUND, &found_body(id, &["0000001", "0000009"])));
    assert_eq!(v["stocktake_id"], id);
    assert_eq!(numbers(&v["found"]), ["0000001"]);
    assert_eq!(v["already"], 0);
    assert_eq!(numbers(&v["not_missing"]), ["0000009"]);
    assert_eq!(count_events(&ts, "stocktake_found"), 1);

    // 같은 본문을 다시 보내도(끊겨서 다시 누름) 새로 찾은 것은 없고 기록도 그대로예요.
    let v = ok(&ts
        .http()
        .with_token(&lee)
        .post(FOUND, &found_body(id, &["0000001"])));
    assert!(v["found"].as_array().unwrap().is_empty(), "{v}");
    assert_eq!(v["already"], 1);
    assert_eq!(count_events(&ts, "stocktake_found"), 1);

    // 조사 기록 자체는 고치지 않아요.
    assert_eq!(stored_result(&ts, id), before);

    let pc = ts.pc_office("박시험");
    let one = ok(&pc.get(&format!("{PC_TAKES}/{id}")));
    let missing = one["missing"].as_array().unwrap();
    assert_eq!(missing[0]["number"], "0000001");
    assert!(
        missing[0]["found"]["by"]
            .as_str()
            .unwrap()
            .contains("이시험"),
        "{one}"
    );
    assert!(missing[0]["found"]["at"].as_i64().unwrap() > 0);
    assert!(missing[1].get("found").is_none(), "{one}");
}

/// 셋째 점검 FLOWALL-5: 매장이 없는 것을 나중에 찾았다고 알려도 PC 목록은 계속 '없는 것 2'라서, 조사를 하나씩 열어 봐야
/// 알았어요. 목록 줄마다 나중에 찾은 수(`found`)를 줘요. 저장된 결과의 수(`counts`)는 그대로예요.
#[test]
fn pc_list_counts_what_was_found_later() {
    let ts = TestServer::start();
    for n in ["0000001", "0000002", "0000003"] {
        put(&ts, "창동", "stock", n);
    }
    put(&ts, "다산", "stock", "0000004");
    let kim = at(&ts, "김시험", "0420", "창동");
    let chang = take(&ts, "창동", &["0000003"]);
    ok(&post(&ts, &kim, &chang));
    let lee = at(&ts, "이시험", "1357", "다산");
    let dasan = take(&ts, "다산", &[]);
    ok(&post(&ts, &lee, &dasan));

    // 목록에서 그 조사 줄의 (나중에 찾은 수, 없는 것 수).
    let pc = ts.pc_office("박시험");
    let row = |take: &Value| {
        let list = ok(&pc.get(PC_TAKES));
        let rows = list["stocktakes"].as_array().unwrap();
        let row = rows
            .iter()
            .find(|r| r["stocktake_id"] == take["stocktake_id"])
            .unwrap_or_else(|| panic!("{list}"));
        (row["found"].clone(), row["counts"]["missing"].clone())
    };
    assert_eq!(row(&chang), (json!(0), json!(2)));

    // 끊겨서 두 번 보내도 한 대예요.
    let id = chang["stocktake_id"].as_str().unwrap();
    let found = |n: &str| {
        let body = found_body(id, &[n]);
        ok(&ts.http().with_token(&kim).post(FOUND, &body))
    };
    found("0000001");
    found("0000001");
    assert_eq!(row(&chang), (json!(1), json!(2)));
    // 다음에 또 찾으면 더해요. 알리지 않은 다른 조사는 그대로예요.
    found("0000002");
    assert_eq!(row(&chang), (json!(2), json!(2)));
    assert_eq!(row(&dasan), (json!(0), json!(1)));
}

#[test]
fn found_needs_person_and_shared_key_for_that_stocktake() {
    let ts = TestServer::start();
    put(&ts, "창동", "stock", "0000001");
    let r = ts.login_on(INSTALL_A, "김시험", "0420", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let device_token = r.json()["token"].as_str().unwrap().to_string();
    let kim = at(&ts, "박시험", "735190", "창동");
    let body = take(&ts, "창동", &[]);
    ok(&post(&ts, &kim, &body));
    let id = body["stocktake_id"].as_str().unwrap().to_string();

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
    let now = ts.state.clock.now_ms();
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, now))
        .unwrap();
    let r = ts
        .http()
        .with_token(&device_token)
        .post(FOUND, &found_body(&id, &["0000001"]));
    assert_eq!((r.status, r.code().as_str()), (403, "need_person"));

    ts.work_today("이시험", "창동");
    let other = goodphone_server::ids::new_uuid_v4();
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(&other));
    let other_key = r.json()["token"].as_str().unwrap().to_string();
    let r = ts
        .http()
        .with_token(&other_key)
        .post(FOUND, &found_body(&id, &["0000001"]));
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));

    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(&id));
    let key = r.json()["token"].as_str().unwrap().to_string();
    let v = ok(&ts
        .http()
        .with_token(&key)
        .post(FOUND, &found_body(&id, &["0000001"])));
    assert_eq!(numbers(&v["found"]), ["0000001"]);
}

#[test]
fn found_unknown_stocktake_404() {
    let ts = TestServer::start();
    let kim = at(&ts, "김시험", "0420", "창동");
    let r = ts.http().with_token(&kim).post(
        FOUND,
        &found_body("00000000-0000-4000-8000-0000000000ff", &["0000001"]),
    );
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
}

#[test]
fn found_bad_body_400() {
    let ts = TestServer::start();
    let kim = at(&ts, "김시험", "0420", "창동");
    let id = goodphone_server::ids::new_uuid_v4();
    let send = |b: &Value| ts.http().with_token(&kim).post(FOUND, b);
    bad(
        &send(&json!({ "stocktake_id": id, "numbers": [] })),
        "numbers",
    );
    let many: Vec<String> = (0..501).map(|i| format!("{i:07}")).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    bad(&send(&found_body(&id, &many)), "numbers");
    bad(&send(&found_body(&id, &[""])), "numbers");
    bad(
        &send(&found_body("not-a-uuid", &["0000001"])),
        "stocktake_id",
    );
}

/// APPSTOCK-2: 박스를 찍지 않고 손으로 넣은 번호(`read`가 `manual`·`corrected`)는 찍힘으로 그대로 세되, 결과에 따로 세고
/// 번호를 남겨요. `read`가 없는 예전 앱 본문은 0이에요. 나중에 찾음도 손으로 넣은 번호면 PC 보기에 표시돼요.
#[test]
fn typed_numbers_are_marked_manual() {
    let ts = TestServer::start();
    for n in ["0000001", "0000002", "0000003", "0000004"] {
        put(&ts, "창동", "stock", n);
    }
    let kim = at(&ts, "김시험", "0420", "창동");
    let mut body = take(&ts, "창동", &["0000001", "0000002", "9999999"]);
    body["units"][0]["read"] = json!("auto");
    body["units"][1]["read"] = json!("manual");
    body["units"][2]["read"] = json!("corrected");
    let v = ok(&post(&ts, &kim, &body));
    assert_eq!(v["counts"]["expected"], 4);
    assert_eq!(v["counts"]["seen"], 2);
    assert_eq!(v["counts"]["missing"], 2);
    assert_eq!(v["counts"]["extra"], 1);
    assert_eq!(v["counts"]["manual"], 2);
    assert_eq!(
        v["manual"],
        json!([{ "brand": "samsung", "number": "0000002" }, { "brand": "samsung", "number": "9999999" }])
    );
    let id = body["stocktake_id"].as_str().unwrap().to_string();

    // 같은 번호가 찍히기도 했으면(read 없음·auto) 찍힌 것이에요. 모르는 read 값은 못 본 칸으로 지나가요.
    let mut both = take(&ts, "창동", &["0000001", "0000001", "0000002"]);
    both["units"][0]["read"] = json!("manual");
    both["units"][2]["read"] = json!(7);
    let v = ok(&post(&ts, &kim, &both));
    assert_eq!(v["counts"]["seen"], 2);
    assert_eq!(v["counts"]["manual"], 0);

    // read가 없는 본문(예전 앱)은 0이고 빈 목록이에요.
    let v = ok(&post(&ts, &kim, &take(&ts, "창동", &["0000001", "0000002"])));
    assert_eq!(v["counts"]["manual"], 0);
    assert_eq!(v["manual"], json!([]));

    // PC 목록·보기에도 그대로 나와요.
    let pc = ts.pc_office("박시험");
    let list = ok(&pc.get(PC_TAKES));
    let row = list["stocktakes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["stocktake_id"] == id.as_str())
        .unwrap()
        .clone();
    assert_eq!(row["counts"]["manual"], 2);
    let one = ok(&pc.get(&format!("{PC_TAKES}/{id}")));
    assert_eq!(one["manual"].as_array().unwrap().len(), 2);

    // 나중에 찾음: 손으로 넣은 번호(0000003)와 찍은 번호(0000004). 앱에 주는 답 모양은 그대로예요.
    let mut found = found_body(&id, &["0000003", "0000004"]);
    found["numbers"][0]["read"] = json!("manual");
    let v = ok(&ts.http().with_token(&kim).post(FOUND, &found));
    assert_eq!(
        v["found"],
        json!([{ "brand": "samsung", "number": "0000003" }, { "brand": "samsung", "number": "0000004" }])
    );
    let one = ok(&pc.get(&format!("{PC_TAKES}/{id}")));
    let missing = one["missing"].as_array().unwrap();
    assert_eq!(numbers(&one["missing"]), ["0000003", "0000004"]);
    assert_eq!(missing[0]["found"]["manual"], true, "{one}");
    assert_eq!(missing[1]["found"]["manual"], false, "{one}");
    assert!(missing[1]["found"]["at"].as_i64().unwrap() > 0);
}

/// 점검 MFLOWSTOCK-4: 새 앱은 번호마다 `read`(`scan`·`manual`)를 늘 보내요. 한 줄이라도 `read`가 없으면 예전 앱이라
/// 손입력 여부를 몰라요(`counts.manual_known` 거짓). 찍힘으로 세는 것은 그대로예요. PC 목록에도 그대로 나와요.
#[test]
fn old_app_body_marks_manual_unknown() {
    let ts = TestServer::start();
    for n in ["0000001", "0000002"] {
        put(&ts, "창동", "stock", n);
    }
    let kim = at(&ts, "김시험", "0420", "창동");
    // read가 없는 본문(예전 앱): 손입력 여부 모름.
    let old = take(&ts, "창동", &["0000001", "0000002"]);
    let v = ok(&post(&ts, &kim, &old));
    assert_eq!(v["counts"]["manual_known"], false, "{v}");
    assert_eq!(v["counts"]["seen"], 2);
    assert_eq!(v["counts"]["manual"], 0);
    // 모든 줄에 read가 있으면(찍음) 앎.
    let mut scanned = take(&ts, "창동", &["0000001", "0000002"]);
    scanned["units"][0]["read"] = json!("scan");
    scanned["units"][1]["read"] = json!("scan");
    let v = ok(&post(&ts, &kim, &scanned));
    assert_eq!(v["counts"]["manual_known"], true, "{v}");
    assert_eq!(v["counts"]["manual"], 0);
    assert_eq!(v["counts"]["seen"], 2);
    // 한 줄만 read가 있어도 모름이에요(손으로 넣은 줄은 세요).
    let mut mixed = take(&ts, "창동", &["0000001", "0000002"]);
    mixed["units"][1]["read"] = json!("manual");
    let v = ok(&post(&ts, &kim, &mixed));
    assert_eq!(v["counts"]["manual_known"], false, "{v}");
    assert_eq!(v["counts"]["manual"], 1);
    // PC 목록의 수에도 그대로예요.
    let list = ok(&ts.pc_office("박시험").get(PC_TAKES));
    let row = |id: &Value| {
        list["stocktakes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["stocktake_id"] == *id)
            .unwrap()["counts"]["manual_known"]
            .clone()
    };
    assert_eq!(row(&old["stocktake_id"]), json!(false));
    assert_eq!(row(&scanned["stocktake_id"]), json!(true));
}

/// 찍기를 시작한 뒤 앱으로 새로 등록된 폰(확인대기)도 바뀜 표시가 붙어요: 등록 때 `state_at`을 받은 때로 적어요
/// (첫 변화 전까지 비어 있지 않게, 전체 점검 2A-1).
#[test]
fn registered_after_start_flagged() {
    let ts = TestServer::start();
    let mut body = take(&ts, "창동", &["9999999"]);
    body["started_at"] = json!(ts.state.clock.now_ms());
    ts.advance(Duration::from_secs(MINUTE));
    // 다른 직원이 창동에서 새 묶음을 등록해요(같은 사람의 두 번째 새 설치 로그인은 승인 대기라서).
    ts.app_batch(
        "이시험",
        "1357",
        vec![goodphone_server::testkit::body::unit_auto("0000001")],
    );
    let state_at: Option<i64> = ts.read(|c| {
        c.query_row(
            "SELECT state_at FROM units WHERE number = '0000001'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(state_at, Some(ts.state.clock.now_ms()));
    ts.advance(Duration::from_secs(MINUTE));
    let kim = at(&ts, "김시험", "0420", "창동");
    let v = ok(&post(&ts, &kim, &body));
    assert_eq!(numbers(&v["pending"]), ["0000001"]);
    assert_eq!(v["pending"][0]["changed"], true);
    assert_eq!(v["counts"]["changed"], 1);
}
