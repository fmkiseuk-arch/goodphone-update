//! 번호 규칙·모델 찾기·미리 검사(`check`)·'같은 번호 다른 모델?' 관찰 기록 시험. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::testkit::{seed, Resp, TestServer};
use serde_json::{json, Value};

const BATCH_1: &str = "11111111-1111-4111-8111-111111111111";
const BATCH_2: &str = "22222222-2222-4222-8222-222222222222";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const GTIN_A: &str = "8800000000015";
const GTIN_B: &str = "8800000000022";
const T0_MD: &str = "12/4";

fn unit(brand: &str, number: &str) -> Value {
    json!({ "brand": brand, "number": number, "read": "manual" })
}

fn with(mut u: Value, k: &str, v: Value) -> Value {
    u[k] = v;
    u
}

fn check_with(ts: &TestServer, token: &str, batch_id: &str, units: Vec<Value>) -> Resp {
    ts.http().with_token(token).post(
        "/api/v1/check",
        &json!({ "batch_id": batch_id, "units": units }),
    )
}

fn check(ts: &TestServer, token: &str, units: Vec<Value>) -> Value {
    let r = check_with(ts, token, BATCH_1, units);
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

fn verdict(ts: &TestServer, token: &str, u: Value) -> String {
    let v = check(ts, token, vec![u]);
    v["units"][0]["verdict"].as_str().unwrap().to_string()
}

fn obs_rows(ts: &TestServer) -> Vec<(String, Option<String>, Value)> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT batch_id, actor_name, data FROM events
                 WHERE kind = 'obs_same_number_other_model' ORDER BY event_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| {
                let data: String = r.get(2)?;
                Ok((r.get(0)?, r.get(1)?, serde_json::from_str(&data).unwrap()))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        rows
    })
}

fn assert_bad(r: &Resp, field: &str) {
    assert_eq!(r.status, 400, "{field}");
    assert_eq!(r.code(), "bad_request", "{field}");
    assert_eq!(r.json()["error"]["field"], field);
}

#[test]
fn number_rules() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let raw_unit = |number: &str, raw: &str, format: Value| json!({ "brand": "samsung", "number": number, "read": "auto", "raw": raw, "format": format });
    assert_eq!(
        verdict(
            &ts,
            &t,
            raw_unit("0000001", "SMA175AA00000018", json!("CODE_128"))
        ),
        "new"
    );
    assert_eq!(
        verdict(
            &ts,
            &t,
            raw_unit("0000002", "SMA175AA00000018", json!("CODE_128"))
        ),
        "invalid"
    );
    assert_eq!(
        verdict(&ts, &t, raw_unit("0000001", "AXE0000001F", Value::Null)),
        "new"
    );
    assert_eq!(verdict(&ts, &t, unit("apple", "TESTSN0001")), "new");
    assert_eq!(verdict(&ts, &t, unit("apple", "TESTSN000012")), "invalid");
    let twelve = json!({ "brand": "apple", "number": "TESTSN000012", "read": "auto",
        "raw": "STESTSN000012", "format": null });
    assert_eq!(verdict(&ts, &t, twelve), "new");
    assert_eq!(verdict(&ts, &t, unit("apple", "testsn0001")), "invalid");
    assert_eq!(verdict(&ts, &t, unit("samsung", "000001")), "invalid");
    // 번호 규칙에 안 맞으면 글이 붙고 모델은 없어요.
    let v = check(&ts, &t, vec![unit("samsung", "000001")]);
    assert_eq!(v["units"][0]["message"], "번호 규칙에 안 맞아요");
    assert_eq!(v["units"][0]["model"], Value::Null);
}

#[test]
fn blocked_and_rejected_before_messages() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "창동",
        "pending",
        &[("apple", "TESTSN0001", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "다산",
        "transit",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "다산",
        "customer_out",
        &[("samsung", "0000003", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "창동",
        "rejected",
        &[("samsung", "0000004", None)],
        "2026-12-01",
    );
    let v = check(
        &ts,
        &t,
        vec![
            unit("samsung", "0000001"),
            unit("apple", "TESTSN0001"),
            unit("samsung", "0000002"),
            unit("samsung", "0000003"),
            unit("samsung", "0000004"),
            unit("samsung", "0000005"),
        ],
    );
    let u = &v["units"];
    assert_eq!(u[0]["verdict"], "blocked");
    assert_eq!(u[0]["message"], "창동 재고에 이미 있어요(12/1 입고)");
    assert_eq!(
        u[0]["where"],
        json!({ "state": "stock", "place_name": "창동", "in_date": "2026-12-01" })
    );
    assert_eq!(u[1]["message"], "창동 확인 대기에 이미 있어요(12/1 입고)");
    assert_eq!(u[2]["message"], "다산 이동중에 이미 있어요(12/1 입고)");
    // 2단계(설계 11-4): 고객분출은 '어디 고객분출'로만 알려요.
    assert_eq!(u[3]["message"], "다산 고객분출이에요");
    assert_eq!(u[4]["verdict"], "rejected_before");
    assert_eq!(u[4]["message"], format!("{T0_MD} 반려: 다른 매장 박스"));
    assert!(u[4].get("where").is_none());
    assert_eq!(u[5]["verdict"], "new");
    assert!(u[5].get("message").is_none());
    assert!(u[5].get("where").is_none());
    assert_eq!(u[5]["model"], Value::Null);
}

#[test]
fn model_lookup_order() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let a = seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let b = seed::model(
        &ts,
        "SM-A175N_128G",
        "블랙",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let c = seed::model(&ts, "SM-S000N_256G", "블루", None, None);
    seed::model_key(&ts, "gtin", GTIN_A, a);
    seed::model_key(&ts, "label_key", "SM-A175NZAA", b);
    seed::model_key(&ts, "code", "SMA175AA", c);
    let model_of = |extra: Value| {
        let mut u = unit("samsung", "0000001");
        for (k, v) in extra.as_object().unwrap() {
            u[k] = v.clone();
        }
        check(&ts, &t, vec![u])["units"][0]["model"].clone()
    };
    let m = model_of(json!({ "gtin": GTIN_A, "label_key": "SM-A175NZAA" }));
    assert_eq!(
        m,
        json!({ "model_name": "SM-A175N_128G", "pet_name": "갤럭시 A17",
                "colour": "그레이", "capacity": "128GB" })
    );
    assert_eq!(m.as_object().unwrap().len(), 4);
    let m = model_of(json!({ "gtin": GTIN_A, "gtin_doubt": true, "label_key": "SM-A175NZAA" }));
    assert_eq!(m["colour"], "블랙");
    // 코드는 한 색뿐일 때만 열쇠예요.
    assert_eq!(model_of(json!({ "code": "SMA175AA" })), Value::Null);
    let m = model_of(json!({ "code": "SMA175AA", "code_one_colour": true }));
    assert_eq!(m["model_name"], "SM-S000N_256G");
    assert_eq!(m["pet_name"], Value::Null);
    assert_eq!(m["capacity"], Value::Null);
    assert_eq!(model_of(json!({})), Value::Null);
    assert_eq!(model_of(json!({ "gtin": "8800000000099" })), Value::Null);
}

/// 카메라로 여러 상자를 같이 비추면 옆 상자의 상품 바코드가 붙어 올 수 있어요. 갤럭시는 번호 바코드(`SMA175AA`)와 라벨(`SM-A175NZKA`)에 기종이 적혀
/// 있어서, 상품 바코드가 말하는 기종이 그것과 다르면 의심으로 보고 다음 열쇠를 봐요.
#[test]
fn a_product_barcode_of_another_galaxy_does_not_name_the_phone() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let mine = seed::model(&ts, "SM-A175N_128G", "블랙", None, None);
    let other = seed::model(&ts, "SM-S942N_256G", "화이트", None, None);
    seed::model_key(&ts, "gtin", GTIN_B, other);
    seed::model_key(&ts, "label_key", "SM-A175NZKA", mine);
    seed::model_key(&ts, "code", "SMA175AB", mine);
    let named = |extra: Value| {
        let mut u = with(unit("samsung", "0000001"), "gtin", json!(GTIN_B));
        for (k, v) in extra.as_object().unwrap() {
            u[k] = v.clone();
        }
        let model = check(&ts, &t, vec![u])["units"][0]["model"].clone();
        model["model_name"].as_str().map(str::to_string)
    };
    let (mine, other) = (Some("SM-A175N_128G".into()), Some("SM-S942N_256G".into()));
    // 같은 기종이거나, 번호 바코드에 기종이 없으면(자가유통 `CT85M`) 그대로예요
    assert_eq!(named(json!({})), other);
    assert_eq!(named(json!({ "code": "SMS942NB" })), other);
    assert_eq!(named(json!({ "code": "CT85M" })), other);
    assert_eq!(named(json!({ "label_key": "SM-S942NZWE" })), other);
    // 다른 기종이면 그 이름을 안 붙여요. 라벨이나 번호 바코드로 아는 이름이 있으면 그것이에요
    assert_eq!(named(json!({ "code": "SMA175AA" })), None);
    assert_eq!(named(json!({ "code": "SMA175AA", "label_key": "SM-A175NZKA" })), mine);
    assert_eq!(named(json!({ "code": "SMA175AB", "code_one_colour": true })), mine);
    assert_eq!(named(json!({ "code": "CT85M", "label_key": "SM-A175NZKA" })), mine);
}

#[test]
fn other_model_is_observed_once() {
    let ts = TestServer::start();
    ts.door.clock_in("김시험", "2026-12-04", Some("창동"));
    let t = ts.login("김시험", "0420");
    let a = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    let b = seed::model(&ts, "SM-A175N_128G", "블랙", None, None);
    seed::model_key(&ts, "gtin", GTIN_B, b);
    let batch = seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000001", Some(a))],
        "2026-12-01",
    );
    let send = |batch_id: &str| {
        let u = with(
            with(unit("samsung", "0000001"), "gtin", json!(GTIN_B)),
            "label_key",
            json!("SM-A175NZAA"),
        );
        let r = check_with(&ts, &t, batch_id, vec![u]);
        assert_eq!(r.status, 200, "{}", r.code());
        r.json()
    };
    let v = send(BATCH_1);
    assert_eq!(v["units"][0]["verdict"], "blocked_other_model");
    assert_eq!(
        v["units"][0]["message"],
        "다산 재고에 이미 있어요(12/1 입고)"
    );
    assert_eq!(v["counts"]["blocked_other_model"], 1);
    let rows = obs_rows(&ts);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, BATCH_1);
    assert_eq!(rows[0].1.as_deref(), Some("김시험"));
    let unit_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE batch_id = ?1",
            [&batch],
            |r| r.get(0),
        )
        .unwrap()
    });
    let dasan = seed::place_id(&ts, "다산");
    let changdong = seed::place_id(&ts, "창동");
    assert_eq!(
        rows[0].2,
        json!({
            "via": "check", "brand": "samsung", "number": "0000001",
            "have": { "unit_id": unit_id, "model_id": a, "batch_id": batch,
                      "state": "stock", "place_id": dasan },
            "incoming": { "model_id": b, "matched_kind": "gtin",
                          "keys": { "gtin": GTIN_B, "label_key": "SM-A175NZAA", "code": null } },
            "place_id": changdong,
        })
    );
    for _ in 0..3 {
        send(BATCH_1);
    }
    assert_eq!(obs_rows(&ts).len(), 1);
    send(BATCH_2);
    let rows = obs_rows(&ts);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[1].0, BATCH_2);
}

#[test]
fn other_model_needs_both_models() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let a = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    let b = seed::model(&ts, "SM-A175N_128G", "블랙", None, None);
    seed::model_key(&ts, "gtin", GTIN_B, b);
    seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000002", Some(a))],
        "2026-12-01",
    );
    let v = check(
        &ts,
        &t,
        vec![
            with(unit("samsung", "0000001"), "gtin", json!(GTIN_B)),
            with(unit("samsung", "0000002"), "gtin", json!("8800000000099")),
        ],
    );
    assert_eq!(v["units"][0]["verdict"], "blocked");
    assert_eq!(v["units"][1]["verdict"], "blocked");
    assert!(obs_rows(&ts).is_empty());
}

#[test]
fn counts_add_up() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let a = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    let b = seed::model(&ts, "SM-A175N_128G", "블랙", None, None);
    seed::model_key(&ts, "gtin", GTIN_A, a);
    seed::model_key(&ts, "gtin", GTIN_B, b);
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000003", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000004", Some(a))],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "창동",
        "rejected",
        &[("samsung", "0000005", None)],
        "2026-12-01",
    );
    let v = check(
        &ts,
        &t,
        vec![
            with(unit("samsung", "0000001"), "gtin", json!(GTIN_A)),
            unit("samsung", "0000002"),
            unit("samsung", "0000003"),
            with(unit("samsung", "0000004"), "gtin", json!(GTIN_B)),
            unit("samsung", "0000005"),
            with(unit("samsung", "12"), "gtin", json!(GTIN_A)),
        ],
    );
    assert_eq!(
        v["counts"],
        // 2단계(계획 2A Task 3): `out_before`(예전에 나감) 칸이 늘었어요.
        json!({ "new": 2, "blocked": 1, "blocked_other_model": 1,
                "rejected_before": 1, "out_before": 0, "invalid": 1, "new_model": 4 })
    );
    let models: Vec<bool> = v["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| !u["model"].is_null())
        .collect();
    assert_eq!(models, [true, false, false, true, false, false]);
}

#[test]
fn need_person_and_batch_key_scope() {
    let ts = TestServer::start();
    let own = ts.login_on(INSTALL_A, "김시험", "0420", None).json()["token"]
        .as_str()
        .unwrap()
        .to_string();
    // 공용 폰으로 바꾸면 처음 열쇠는 사람 없는 열쇠예요.
    let device_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE install_id = ?1",
            [INSTALL_A],
            |r| r.get(0),
        )
        .unwrap()
    });
    let at = ts.state.clock.now_ms();
    let admin = goodphone_server::events::Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: goodphone_server::events::Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    let batch_key = ts
        .login_on(INSTALL_A, "이시험", "1357", Some(BATCH_1))
        .json()["token"]
        .as_str()
        .unwrap()
        .to_string();
    let r = check_with(&ts, &own, BATCH_1, vec![unit("samsung", "0000001")]);
    assert_eq!((r.status, r.code().as_str()), (403, "need_person"));
    let r = check_with(&ts, &batch_key, BATCH_2, vec![unit("samsung", "0000001")]);
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    let r = check_with(&ts, &batch_key, BATCH_1, vec![unit("samsung", "0000001")]);
    assert_eq!(r.status, 200, "{}", r.code());
}

#[test]
fn shape_errors() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let send = |body: Value| ts.http().with_token(&t).post("/api/v1/check", &body);
    let ok = |units: Vec<Value>| send(json!({ "batch_id": BATCH_1, "units": units }));

    let many: Vec<Value> = (0..501)
        .map(|i| unit("samsung", &format!("{i:07}")))
        .collect();
    assert_bad(&ok(many), "units");
    let max: Vec<Value> = (0..500)
        .map(|i| unit("samsung", &format!("{i:07}")))
        .collect();
    assert_eq!(ok(max).status, 200);
    assert_bad(
        &ok(vec![unit("samsung", "0000001"), unit("samsung", "0000001")]),
        "units",
    );
    assert_bad(&ok(vec![]), "units");
    assert_bad(&send(json!({ "batch_id": BATCH_1 })), "units");
    assert_bad(&ok(vec![unit("lg", "0000001")]), "units[0].brand");
    assert_bad(
        &ok(vec![unit("samsung", "0000009"), unit("lg", "0000001")]),
        "units[1].brand",
    );
    assert_bad(&ok(vec![unit("samsung", "")]), "units[0].number");
    let photo = |i: usize| json!({ "sha256": format!("{i:064x}"), "kind": "label" });
    let five: Vec<Value> = (0..5).map(photo).collect();
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "photos",
            json!(five),
        )]),
        "units[0].photos",
    );
    let four: Vec<Value> = (0..4).map(photo).collect();
    assert_eq!(
        ok(vec![with(
            unit("samsung", "0000001"),
            "photos",
            json!(four)
        )])
        .status,
        200
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "photos",
            json!([photo(1), photo(1)]),
        )]),
        "units[0].photos",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "photos",
            json!([{ "sha256": "zz", "kind": "label" }]),
        )]),
        "units[0].photos",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "raw",
            json!("SMA175AA00000018"),
        )]),
        "units[0].raw",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "format",
            json!("CODE_128"),
        )]),
        "units[0].format",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "read",
            json!("scan"),
        )]),
        "units[0].read",
    );
    assert_bad(
        &ok(vec![with(unit("samsung", "0000001"), "gtin", json!("123"))]),
        "units[0].gtin",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "note",
            json!("가".repeat(201)),
        )]),
        "units[0].note",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "note",
            json!("줄\n바꿈"),
        )]),
        "units[0].note",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "defect",
            json!("yes"),
        )]),
        "units[0].defect",
    );
    assert_bad(
        &ok(vec![with(
            unit("samsung", "0000001"),
            "app_model",
            json!({ "model": 5 }),
        )]),
        "units[0].app_model",
    );
    assert_bad(
        &send(json!({ "units": [unit("samsung", "0000001")] })),
        "batch_id",
    );
    assert_bad(
        &send(json!({ "batch_id": "not-a-uuid", "units": [unit("samsung", "0000001")] })),
        "batch_id",
    );
    // 통신사와 사진이 없어도, 있는 대로 받아도 200이에요.
    let full = with(
        with(unit("samsung", "0000001"), "carrier", json!("SKT")),
        "app_model",
        json!({ "model": "갤럭시 A17", "colour": null, "capacity": "128GB" }),
    );
    assert_eq!(ok(vec![full]).status, 200);
    assert_eq!(ok(vec![unit("samsung", "0000001")]).status, 200);
}

#[test]
fn test_people_and_test_units() {
    let ts = TestServer::start();
    let kim = ts.login("김시험", "0420");
    let tester = ts.login("테스트", "2468");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "창동",
        "rejected",
        &[("samsung", "0000004", None)],
        "2026-12-01",
    );
    seed::test_batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    assert_eq!(verdict(&ts, &tester, unit("samsung", "0000001")), "new");
    assert_eq!(verdict(&ts, &tester, unit("samsung", "0000004")), "new");
    assert_eq!(verdict(&ts, &tester, unit("samsung", "00001")), "invalid");
    assert_eq!(verdict(&ts, &kim, unit("samsung", "0000001")), "blocked");
    assert_eq!(verdict(&ts, &kim, unit("samsung", "0000002")), "new");
}

#[test]
fn check_reads_in_write_stop_but_skips_observation() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let a = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    let b = seed::model(&ts, "SM-A175N_128G", "블랙", None, None);
    seed::model_key(&ts, "gtin", GTIN_B, b);
    seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000001", Some(a))],
        "2026-12-01",
    );
    ts.state.mode.set_moving(true);
    let v = check(
        &ts,
        &t,
        vec![with(unit("samsung", "0000001"), "gtin", json!(GTIN_B))],
    );
    assert_eq!(v["units"][0]["verdict"], "blocked_other_model");
    assert!(obs_rows(&ts).is_empty());
}

#[test]
fn check_never_calls_the_door() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let a = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    let b = seed::model(&ts, "SM-A175N_128G", "블랙", None, None);
    seed::model_key(&ts, "gtin", GTIN_B, b);
    seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000001", Some(a))],
        "2026-12-01",
    );
    let before = ts.door.count("today");
    // 근무 기억(10분)이 지난 뒤에도 입구를 부르지 않아요.
    ts.clock.add(60 * 60 * 1000);
    check(
        &ts,
        &t,
        vec![with(unit("samsung", "0000001"), "gtin", json!(GTIN_B))],
    );
    assert_eq!(ts.door.count("today"), before);
}
