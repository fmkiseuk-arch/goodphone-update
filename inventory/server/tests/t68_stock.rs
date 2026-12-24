//! 모델별 현황: PC 표(`GET /pc/api/stock`)·칸의 번호 목록(`GET /pc/api/stock/units`)·앱 모델 찾기
//! (`GET /api/v1/stock?q=`)(계획 2A Task 11 · 2단계 약속 0-2·1-6·2-5·3-2 · 설계 9장).

use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use serde_json::{json, Value};

const STOCK: &str = "/pc/api/stock";
const UNITS: &str = "/pc/api/stock/units";
const APP_STOCK: &str = "/api/v1/stock";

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

/// 주소에 넣을 글(영문·숫자·`-`·`_`·`.` 밖은 `%XX`).
fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn pid(ts: &TestServer, name: &str) -> i64 {
    seed::place_id(ts, name)
}

fn put(ts: &TestServer, place: &str, state: &str, number: &str, model: Option<i64>) -> String {
    seed::batch(
        ts,
        place,
        state,
        &[("samsung", number, model)],
        "2026-12-01",
    )
}

fn office(ts: &TestServer) -> Http {
    ts.pc_office("박시험")
}

fn a17(ts: &TestServer) -> i64 {
    seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    )
}

fn ip17(ts: &TestServer) -> i64 {
    seed::model(ts, "UIP17-256", "블랙", Some("256GB"), Some("아이폰 17"))
}

/// 표의 그 모델 줄(`None`이면 모델 없음 줄).
fn row(v: &Value, model_id: Option<i64>) -> Value {
    v["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["model_id"] == json!(model_id))
        .cloned()
        .unwrap_or_else(|| panic!("{model_id:?} 줄이 없어요: {v}"))
}

fn cell(r: &Value, place_id: i64) -> (i64, i64) {
    let c = &r["by_place"][place_id.to_string()];
    (
        c["stock"].as_i64().unwrap_or(0),
        c["pending"].as_i64().unwrap_or(0),
    )
}

/// 줄의 `total`이 위치 칸·고객분출·이동중의 합과 같은지.
fn sums_up(r: &Value) {
    let places: i64 = r["by_place"]
        .as_object()
        .unwrap()
        .values()
        .map(|c| c["stock"].as_i64().unwrap() + c["pending"].as_i64().unwrap())
        .sum();
    let total = places + r["customer_out"].as_i64().unwrap() + r["transit"].as_i64().unwrap();
    assert_eq!(r["total"].as_i64().unwrap(), total, "{r}");
}

fn live_count(ts: &TestServer, model: i64) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM units WHERE model_id = ?1 AND test = 0 AND deleted = 0
               AND state IN ('pending','stock','customer_out','transit')",
            [model],
            |r| r.get(0),
        )
        .unwrap()
    })
}

#[test]
fn pc_stock_counts_match_unit_states() {
    let ts = TestServer::start();
    let a = a17(&ts);
    let b = ip17(&ts);
    let (head, chang, dasan) = (pid(&ts, "본점"), pid(&ts, "창동"), pid(&ts, "다산"));
    put(&ts, "본점", "stock", "0000001", Some(a));
    put(&ts, "본점", "stock", "0000002", Some(a));
    seed::set_unit(&ts, "0000002", "defect = 1");
    put(&ts, "창동", "stock", "0000003", Some(a));
    put(&ts, "창동", "pending", "0000004", Some(a));
    put(&ts, "다산", "stock", "0000005", Some(b));
    put(&ts, "다산", "stock", "0000006", Some(b));
    seed::set_unit(&ts, "0000006", "defect = 1");
    put(&ts, "다산", "pending", "0000007", Some(b));
    put(&ts, "창동", "stock", "0000008", Some(a));
    seed::set_unit(&ts, "0000008", "state = 'customer_out'");
    put(&ts, "창동", "stock", "0000009", Some(b));
    seed::set_unit(
        &ts,
        "0000009",
        &format!("state = 'transit', to_place_id = {dasan}"),
    );
    put(&ts, "다산", "stock", "0000010", Some(b));
    seed::mark_out(&ts, "0000010", "sale", true);
    put(&ts, "창동", "stock", "0000011", Some(a));
    seed::mark_out(&ts, "0000011", "sale", false);
    put(&ts, "창동", "rejected", "0000012", Some(a));
    seed::test_batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000013", Some(a))],
        "2026-12-01",
    );
    put(&ts, "본점", "stock", "0000014", Some(b));
    put(&ts, "창동", "stock", "0000015", Some(b));

    let v = ok(&office(&ts).get(STOCK));
    let names: Vec<&str> = v["places"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert_eq!(names[0], "본점");
    assert_eq!(names.len(), 3, "{v}");
    assert_eq!(v["rows"].as_array().unwrap().len(), 2, "{v}");
    assert_eq!(v["rows"][0]["model_id"], a, "모델명 차례");

    let ra = row(&v, Some(a));
    assert_eq!(ra["model_name"], "SM-A175N_128G");
    assert_eq!(ra["pet_name"], "갤럭시 A17");
    assert_eq!(ra["colour"], "그레이");
    assert_eq!(ra["capacity"], "128GB");
    assert_eq!(ra["total"], live_count(&ts, a));
    assert_eq!(ra["total"], 5);
    assert_eq!(ra["defect"], 1);
    assert_eq!(cell(&ra, head), (2, 0));
    assert_eq!(cell(&ra, chang), (1, 1));
    assert_eq!(cell(&ra, dasan), (0, 0));
    assert_eq!(
        (&ra["customer_out"], &ra["transit"]),
        (&json!(1), &json!(0))
    );
    sums_up(&ra);

    let rb = row(&v, Some(b));
    assert_eq!(rb["total"], live_count(&ts, b));
    assert_eq!(rb["total"], 6);
    assert_eq!(rb["defect"], 1);
    assert_eq!(cell(&rb, head), (1, 0));
    assert_eq!(cell(&rb, chang), (1, 0));
    assert_eq!(cell(&rb, dasan), (2, 1));
    assert_eq!(
        (&rb["customer_out"], &rb["transit"]),
        (&json!(0), &json!(1))
    );
    sums_up(&rb);

    let t = &v["totals"];
    assert_eq!(
        (&t["total"], &t["defect"], &t["customer_out"], &t["transit"]),
        (&json!(11), &json!(2), &json!(1), &json!(1))
    );
    assert_eq!(cell(t, dasan), (2, 1));
    sums_up(t);
}

#[test]
fn customer_out_not_in_place_column() {
    let ts = TestServer::start();
    let a = a17(&ts);
    put(&ts, "창동", "stock", "0000001", Some(a));
    put(&ts, "창동", "stock", "0000002", Some(a));
    seed::set_unit(&ts, "0000002", "state = 'customer_out'");
    let v = ok(&office(&ts).get(STOCK));
    let r = row(&v, Some(a));
    assert_eq!(cell(&r, pid(&ts, "창동")), (1, 0));
    assert_eq!(r["customer_out"], 1);
    assert_eq!(r["total"], 2);
}

#[test]
fn model_none_row_last_and_filters() {
    let ts = TestServer::start();
    let a = a17(&ts);
    let b = ip17(&ts);
    let batch = put(&ts, "창동", "stock", "0000001", Some(a));
    put(&ts, "창동", "stock", "0000002", Some(b));
    put(&ts, "창동", "stock", "0000003", None);
    let supplier = seed::supplier_id(&ts, "시험거래처");
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
            rusqlite::params![batch, supplier],
        )
    })
    .unwrap();
    let pc = office(&ts);

    let v = ok(&pc.get(STOCK));
    let rows = v["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 3, "{v}");
    let last = &rows[2];
    assert_eq!(last["model_id"], Value::Null);
    assert_eq!(last["model_name"], Value::Null);
    assert_eq!(last["total"], 1);

    let v = ok(&pc.get(&format!("{STOCK}?supplier_id={supplier}")));
    let rows = v["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{v}");
    assert_eq!(rows[0]["model_id"], a);
    assert_eq!(v["totals"]["total"], 1);

    let v = ok(&pc.get(&format!("{STOCK}?q={}", enc("아이폰 블랙"))));
    let rows = v["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{v}");
    assert_eq!(rows[0]["model_id"], b);

    let v = ok(&pc.get(&format!("{STOCK}?q={}", enc("없는모델"))));
    assert!(v["rows"].as_array().unwrap().is_empty());
    assert_eq!(v["totals"]["total"], 0);

    bad(&pc.get(&format!("{STOCK}?supplier_id=abc")), "supplier_id");
    bad(&pc.get(&format!("{STOCK}?q={}", "A".repeat(41))), "q");
}

/// 칸 목록의 번호들(차례대로).
fn numbers(v: &Value) -> Vec<String> {
    v["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["number"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn stock_units_lists_numbers_per_column() {
    let ts = TestServer::start();
    let a = a17(&ts);
    let chang = pid(&ts, "창동");
    put(&ts, "창동", "stock", "0000001", Some(a));
    put(&ts, "창동", "stock", "0000002", Some(a));
    put(&ts, "다산", "stock", "0000003", Some(a));
    put(&ts, "창동", "stock", "0000004", None);
    put(&ts, "창동", "stock", "0000005", Some(a));
    seed::set_unit(&ts, "0000005", "state = 'customer_out', defect = 1");
    put(&ts, "창동", "pending", "0000006", Some(a));
    let pc = office(&ts);
    let get = |q: &str| pc.get(&format!("{UNITS}?{q}"));

    let v = ok(&get(&format!("model_id={a}&place_id={chang}&column=stock")));
    assert_eq!(numbers(&v), ["0000001", "0000002"]);
    assert!(v["units"][0]["unit_id"].is_i64());
    let v = ok(&get(&format!(
        "model_id={a}&place_id={chang}&column=pending"
    )));
    assert_eq!(numbers(&v), ["0000006"]);
    let v = ok(&get(&format!("model_id={a}&column=customer_out")));
    assert_eq!(numbers(&v), ["0000005"]);
    let v = ok(&get(&format!("model_id={a}&column=defect")));
    assert_eq!(numbers(&v), ["0000005"]);
    let v = ok(&get(&format!("model_id={a}&column=total")));
    assert_eq!(
        numbers(&v),
        ["0000001", "0000002", "0000003", "0000005", "0000006"]
    );
    let v = ok(&get(&format!(
        "model_id=none&place_id={chang}&column=stock"
    )));
    assert_eq!(numbers(&v), ["0000004"]);

    bad(&get(&format!("model_id={a}&column=stock")), "place_id");
    bad(&get(&format!("model_id={a}&column=sold")), "column");
    bad(&get("column=total"), "model_id");
    bad(&get("model_id=x&column=total"), "model_id");
}

#[test]
fn app_stock_search() {
    let ts = TestServer::start();
    let a = a17(&ts);
    let black = seed::model(
        &ts,
        "SM-A175N_128G",
        "블랙",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    put(&ts, "다산", "stock", "0000001", Some(a));
    put(&ts, "다산", "stock", "0000002", Some(a));
    put(&ts, "창동", "stock", "0000003", Some(a));
    put(&ts, "창동", "pending", "0000004", Some(a));
    put(&ts, "창동", "stock", "0000005", Some(a));
    seed::set_unit(&ts, "0000005", "state = 'customer_out'");
    put(&ts, "다산", "stock", "0000006", Some(black));
    ts.work_today("김시험", "창동");
    let kim = ts.login("김시험", "0420");
    let app = ts.http().with_token(&kim);

    let r = app.get(&format!("{APP_STOCK}?q={}", enc("A17 그레이")));
    let v = ok(&r);
    let body = String::from_utf8_lossy(&r.body).to_string();
    for banned in ["cost", "payment", "release_price", "marks"] {
        assert!(!body.contains(banned), "{banned}: {body}");
    }
    assert_eq!(
        v["place"],
        json!({ "place_id": pid(&ts, "창동"), "name": "창동" })
    );
    assert_eq!(v["more"], false);
    let rows = v["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{v}");
    assert_eq!(
        rows[0]["model"],
        json!({ "model_name": "SM-A175N_128G", "pet_name": "갤럭시 A17", "colour": "그레이",
                "capacity": "128GB" })
    );
    assert_eq!(
        rows[0]["places"],
        json!([
            { "place_id": pid(&ts, "창동"), "name": "창동", "stock": 1, "pending": 1 },
            { "place_id": pid(&ts, "다산"), "name": "다산", "stock": 2, "pending": 0 }
        ])
    );
    assert_eq!(rows[0]["customer_out"], 1);
    assert_eq!(rows[0]["transit"], 0);

    // 조각마다 어딘가에 들어 있으면 돼요(대소문자 무시).
    let v = ok(&app.get(&format!("{APP_STOCK}?q={}", enc("sm-a175n 갤럭시"))));
    assert_eq!(v["rows"].as_array().unwrap().len(), 2, "{v}");

    bad(&app.get(&format!("{APP_STOCK}?q=A")), "q");
    bad(&app.get(&format!("{APP_STOCK}?q={}", enc(" A  "))), "q");
    bad(&app.get(APP_STOCK), "q");
    bad(&app.get(&format!("{APP_STOCK}?q={}", "A".repeat(41))), "q");

    for i in 0..51 {
        let m = seed::model(&ts, &format!("SM-Z{i:03}"), "블랙", None, None);
        put(&ts, "본점", "stock", &format!("10{i:05}"), Some(m));
    }
    let v = ok(&app.get(&format!("{APP_STOCK}?q=SM-Z")));
    assert_eq!(v["rows"].as_array().unwrap().len(), 50);
    assert_eq!(v["more"], true);
}
