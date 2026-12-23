//! PC 이름 붙이기·열쇠·'같은 번호 다른 모델?' 시험(약속 2-7, 2-11): 열쇠를 저장하고 같은 묶음의 같은 열쇠 폰에도
//! 붙임, 의심 바코드와 여러 색 코드는 열쇠가 아님, 다른 모델에 붙은 열쇠는 먼저 물음, 새 모델 찾기·만들기, 열쇠
//! 주소들, 관찰 기록 목록. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::ids;
use goodphone_server::pc::naming::ieyo;
use goodphone_server::testkit::{body, seed, Http, Resp, TestServer};
use serde_json::{json, Value};

const GTIN: &str = "8800000000022";

/// 모델 M(`SM-A175N_128G` 그레이)과 M9(같은 모델명, 블랙).
fn models(ts: &TestServer) -> (i64, i64) {
    let m = seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let m9 = seed::model(
        ts,
        "SM-A175N_128G",
        "블랙",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    (m, m9)
}

/// 바코드 `GTIN`이 있는 갤럭시 한 대.
fn g(number: &str) -> Value {
    let mut unit = body::unit_auto(number);
    unit["gtin"] = json!(GTIN);
    unit
}

fn count(ts: &TestServer, q: &str) -> i64 {
    ts.read(|c| c.query_row(q, [], |r| r.get(0)).unwrap())
}

fn unit_id(ts: &TestServer, number: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| r.get(0),
        )
        .unwrap()
    })
}

fn model_of(ts: &TestServer, unit: i64) -> Option<i64> {
    ts.read(|c| {
        c.query_row(
            "SELECT model_id FROM units WHERE unit_id = ?1",
            [unit],
            |r| r.get(0),
        )
        .unwrap()
    })
}

fn key_model(ts: &TestServer, kind: &str, key: &str) -> Option<i64> {
    ts.read(|c| {
        c.query_row(
            "SELECT model_id FROM model_keys WHERE kind = ?1 AND key = ?2 AND deleted = 0",
            [kind, key],
            |r| r.get(0),
        )
        .ok()
    })
}

fn name(h: &Http, unit: i64, b: &Value) -> Resp {
    h.post(&format!("/pc/api/units/{unit}/model"), b)
}

/// 이름 붙이기 창이 열 때 받는 것.
fn hints(h: &Http, unit: i64) -> Value {
    let r = h.get(&format!("/pc/api/units/{unit}/model"));
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

/// 상품 바코드 `GTIN`과 번호 바코드의 코드가 붙은 갤럭시 한 대.
fn boxed(number: &str, code: Value) -> Value {
    json!({ "brand": "samsung", "number": number, "read": "manual", "carrier": "SKT",
            "gtin": GTIN, "code": code })
}

/// 코드가 한 색뿐이고 라벨의 제품 코드도 읽은 `boxed`.
fn labelled(number: &str, code: &str, label_key: &str) -> Value {
    let mut unit = boxed(number, json!(code));
    unit["code_one_colour"] = json!(true);
    unit["label_key"] = json!(label_key);
    unit
}

/// 그 폰의 상품 바코드가 의심으로 남았는지(까닭은 여럿이에요).
fn doubted(ts: &TestServer, unit: i64) -> bool {
    count(ts, &format!("SELECT gtin_doubt FROM units WHERE unit_id = {unit}")) != 0
}

/// 상품 바코드를 믿지 않는 폰들.
fn unsure(ts: &TestServer) -> i64 {
    count(ts, "SELECT COUNT(*) FROM units WHERE gtin_doubt <> 0")
}

/// 그 묶음에서 '바코드와 다른 모델이에요'라고 알리는 폰들.
fn differs(h: &Http, batch: &str) -> Value {
    h.get(&format!("/pc/api/batches/{batch}")).json()["key_differs"].clone()
}

/// PC 사진으로 읽은 갤럭시 한 대. 라벨은 없고, 코드가 한 색뿐인지도 몰라요.
fn shot(number: &str, code: Value) -> Value {
    json!({ "brand": "samsung", "number": number, "via": "photo", "carrier": "SKT",
            "gtin": GTIN, "code": code })
}

/// [입고하기]로 묶음 하나를 넣어요. 직원은 오늘 일하는 매장으로 들어가요.
fn pc_batch(ts: &TestServer, h: &Http, staff: bool, units: Vec<Value>) -> String {
    let id = ids::new_uuid_v4();
    let place = (!staff).then(|| seed::place_id(ts, "창동"));
    let supplier = seed::supplier_id(ts, "시험거래처");
    let r = h.post(
        "/pc/api/intake",
        &json!({ "batch_id": id, "supplier_id": supplier, "receive_method": "parcel",
                 "place_id": place, "units": units }),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    id
}

/// [확인]해서 재고로 만들어요. 넣은 사람은 제 묶음을 확인하지 못해요.
fn confirm(ts: &TestServer, batch: &str) {
    let r = ts.pc_admin().post(&format!("/pc/api/batches/{batch}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
}

/// 그 사람으로 앱 `check`를 보내요(오늘 창동 출근).
fn app_check(ts: &TestServer, who: &str, pin: &str, unit: Value) -> Value {
    ts.work_today(who, "창동");
    let token = ts.login(who, pin);
    let r = ts.http().with_token(&token).post(
        "/api/v1/check",
        &json!({"batch_id": ids::new_uuid_v4(), "units": [unit]}),
    );
    assert_eq!(r.status, 200);
    r.json()
}

#[test]
fn naming_saves_keys_and_applies_to_same_keys_in_batch() {
    let ts = TestServer::start();
    let (m, _) = models(&ts);
    ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), g("0000002"), body::unit_manual("TESTSN0001")],
    );
    let (u1, u2, u3) = (
        unit_id(&ts, "0000001"),
        unit_id(&ts, "0000002"),
        unit_id(&ts, "TESTSN0001"),
    );
    let h = ts.pc_office("박시험");
    let r = name(&h, u1, &json!({"model_id": m, "rebind": false}));
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json(),
        json!({"model_id": m, "applied_unit_ids": [u1, u2],
               "saved_keys": [{"kind": "gtin", "key": GTIN}], "same_text_unit_ids": [], "same_text_model_id": null})
    );
    assert_eq!(model_of(&ts, u1), Some(m));
    assert_eq!(model_of(&ts, u2), Some(m));
    assert_eq!(model_of(&ts, u3), None);
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(m));
    let by: String = ts.read(|c| {
        c.query_row(
            "SELECT by_name FROM model_keys WHERE kind = 'gtin' AND key = ?1",
            [GTIN],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(by, "박시험");
    let bound: Vec<(i64, String)> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT unit_id, data FROM events WHERE kind = 'model_bound' ORDER BY unit_id")
            .unwrap();
        st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    assert_eq!(bound.len(), 2);
    assert_eq!(bound[0].0, u1);
    assert_eq!(bound[1].0, u2);
    for (_, data) in &bound {
        let data: Value = serde_json::from_str(data).unwrap();
        assert_eq!(
            data,
            json!({"before": null, "after": m, "keys": [{"kind": "gtin", "key": GTIN}]})
        );
    }

    let mut same_box = body::unit_auto("0000009");
    same_box["gtin"] = json!(GTIN);
    let v = app_check(&ts, "이시험", "1357", same_box);
    assert_eq!(v["units"][0]["model"]["model_name"], "SM-A175N_128G");
    assert_eq!(v["units"][0]["model"]["colour"], "그레이");

    // 번호는 아이폰이라 먼저 물어요. 그래도 붙이겠다고 답한 뒤예요
    let r = name(&h, u3, &json!({"model_id": m, "rebind": false, "other_code": true}));
    assert_eq!(
        r.json(),
        json!({"model_id": m, "applied_unit_ids": [u3], "saved_keys": [], "same_text_unit_ids": [], "same_text_model_id": null})
    );
    let r = name(&h, u1, &json!({"model_id": m}));
    assert_eq!(r.json()["applied_unit_ids"], json!([u1, u2]));
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'model_bound'"
        ),
        3
    );
}

#[test]
fn doubtful_gtin_and_many_colour_code_are_not_keys() {
    let ts = TestServer::start();
    let (m, _) = models(&ts);
    ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let u1 = unit_id(&ts, "0000001");
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET gtin_doubt = 1, code_one_colour = 0, label_key = 'SM-A175NZAA',
                 code = 'SMA175AA' WHERE unit_id = ?1",
            [u1],
        )
    })
    .unwrap();
    let r = name(
        &ts.pc_office("박시험"),
        u1,
        &json!({"model_id": m, "rebind": false}),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(
        v["saved_keys"],
        json!([{"kind": "label_key", "key": "SM-A175NZAA"}])
    );
    assert_eq!(v["applied_unit_ids"], json!([u1]));
    assert_eq!(key_model(&ts, "gtin", GTIN), None);
    assert_eq!(key_model(&ts, "code", "SMA175AA"), None);
}

/// 아무도 모르던 상품 바코드가 옆 상자의 폰에도 붙어 왔어요. 이름을 붙이면 같은 상품 바코드의 폰들이 따라 바뀌는데, 번호 바코드(`SMA175AA`)에 다른
/// 기종이 적힌 폰은 안 따라가요.
#[test]
fn a_shared_product_barcode_does_not_name_another_galaxy() {
    let ts = TestServer::start();
    let s26 = seed::model(&ts, "SM-S942N_256G", "화이트", None, None);
    let units = vec![
        boxed("0000001", json!("SMS942NB")),
        boxed("0000002", json!("SMS942NB")),
        boxed("0000003", json!("SMA175AA")),
        boxed("0000004", json!("CT85M")),
        boxed("0000005", Value::Null),
    ];
    ts.app_batch("김시험", "0420", units);
    let [one, two, a17, short, none] =
        ["0000001", "0000002", "0000003", "0000004", "0000005"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let r = name(&h, one, &json!({ "model_id": s26 }));
    assert_eq!(r.status, 200, "{}", r.code());
    // 짧은 코드(자가유통)는 기종을 말하지 않아서 지금처럼 따라가요
    assert_eq!(r.json()["applied_unit_ids"], json!([one, two, short, none]));
    assert_eq!(model_of(&ts, a17), None);

    // 남은 A17의 창은 그 바코드의 모델을 권하지 않고, 왜 이름이 없는지 말해요
    let v = hints(&h, a17);
    assert_eq!(v["candidates"], json!([]));
    assert_eq!(
        v["warn"],
        "번호 바코드는 SM-A175인데 같이 온 모델은 달라요(SM-S942). 모델을 확인해 주세요"
    );
    // 바코드만 다른 모델의 것이면 이 상자의 것인지 물어요. 옆 상자의 것이라고 하면 이 폰의 이름만 붙어요
    let (grey, black) = models(&ts);
    let r = name(&h, a17, &json!({ "model_id": grey }));
    assert_eq!((r.status, r.code().as_str()), (409, "key_bound"));
    let e = &r.json()["error"];
    assert_eq!(e["gtin_only"], true);
    assert_eq!(
        e["message"],
        "이 상품 바코드는 지금 SM-S942N_256G 화이트로 기억돼 있어요. 이 상자의 바코드가 맞으면 [바코드도 바꾸기], 옆 상자의 것이면 [이 폰만 이름 붙이기]를 눌러 주세요"
    );
    assert_eq!(model_of(&ts, a17), None);
    let v = name(&h, a17, &json!({ "model_id": grey, "gtin": "leave" })).json();
    assert_eq!(v["applied_unit_ids"], json!([a17]));
    assert_eq!(v["saved_keys"], json!([]));
    assert_eq!(model_of(&ts, a17), Some(grey));
    assert!(doubted(&ts, a17));
    // 한 번 답했으면 이름을 또 바꿔도 묻지 않아요
    let r = name(&h, a17, &json!({ "model_id": black }));
    assert_eq!(r.status, 200, "{}", r.code());
    // 그 바코드는 S26의 것 그대로라 다음 S26도 S26이에요
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(s26));
    let next = boxed("0000009", json!("SMS942NB"));
    let v = app_check(&ts, "이시험", "1357", next);
    assert_eq!(v["units"][0]["model"]["model_name"], "SM-S942N_256G");
    for wrong in [json!("yes"), json!(true), json!(1)] {
        let r = name(&h, a17, &json!({ "model_id": black, "gtin": wrong }));
        assert_eq!((r.status, &r.json()["error"]["field"]), (400, &json!("gtin")));
    }
}

/// 상자에 적힌 기종과 다른 모델을 고르면 먼저 물어요. '예'여도 그 상자의 바코드와 코드는 그 모델로 배우지 않아요: 배우면 뒤에 오는 같은 폰이 모두 그
/// 이름이 돼요.
#[test]
fn a_model_of_another_galaxy_is_asked_and_teaches_nothing() {
    let ts = TestServer::start();
    let (a17, _) = models(&ts);
    let s26 = seed::model(&ts, "SM-S942N_256G", "블랙", None, None);
    let units = vec![
        labelled("0000001", "SMS942EK", "SM-S942NZKE"),
        labelled("0000002", "CT85M", "SM-A175NZKA"),
        labelled("0000003", "SMA175AB", "SM-A175NZVA"),
    ];
    ts.app_batch("김시험", "0420", units);
    let [one, short, taught] = ["0000001", "0000002", "0000003"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    for (unit, model, why) in [
        (one, a17, "번호 바코드는 SM-S942인데 SM-A175 모델을 골랐어요. 그래도 붙일까요?"),
        (short, s26, "라벨은 SM-A175인데 SM-S942 모델을 골랐어요. 그래도 붙일까요?"),
    ] {
        let r = name(&h, unit, &json!({ "model_id": model }));
        assert_eq!((r.status, r.code().as_str()), (409, "code_differs"));
        assert_eq!(r.json()["error"]["message"], why);
        assert_eq!(model_of(&ts, unit), None);
        let r = name(&h, unit, &json!({ "model_id": model, "other_code": true }));
        assert_eq!(r.status, 200, "{}", r.code());
        let v = r.json();
        assert_eq!((&v["applied_unit_ids"], &v["saved_keys"]), (&json!([unit]), &json!([])));
        assert_eq!(model_of(&ts, unit), Some(model));
        assert!(doubted(&ts, unit), "이 폰을 보고 뒤의 폰을 정하지 않게요");
        // 이미 붙은 그 모델을 또 고르는 것은 묻지 않아요
        assert_eq!(name(&h, unit, &json!({ "model_id": model })).status, 200);
    }
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_keys"), 0);
    let next = labelled("0000009", "SMS942EK", "SM-S942NZKE");
    let v = app_check(&ts, "이시험", "1357", next);
    assert_eq!(v["units"][0]["model"], Value::Null);
    // 회사가 다른 것도 같아요
    let iphone = seed::model(&ts, "UIP17PR-256", "실버", None, None);
    let r = name(&h, taught, &json!({ "model_id": iphone }));
    assert_eq!((r.status, r.code().as_str()), (409, "code_differs"));
    let why = "번호는 갤럭시인데 아이폰 모델을 골랐어요. 그래도 붙일까요?";
    assert_eq!(r.json()["error"]["message"], why);
    let r = name(&h, taught, &json!({ "model_id": iphone, "other_code": true }));
    assert_eq!((r.status, &r.json()["saved_keys"]), (200, &json!([])));
    // 사람이 그 코드를 그 모델이라고 가르쳤으면 그 말을 들어요
    seed::model_key(&ts, "code", "SMA175AB", s26);
    let r = name(&h, taught, &json!({ "model_id": s26 }));
    assert_eq!(r.status, 200, "{}", r.code());
}

/// 아이폰 번호에 갤럭시 상자의 상품 바코드가 붙어 왔어요(매장 찍개로 잇달아 찍으면 그래요). 이름 창은 그 갤럭시를 권하지 않고, 찾아서 골라도 먼저 물어요.
#[test]
fn a_galaxy_barcode_does_not_offer_its_model_to_an_iphone() {
    let ts = TestServer::start();
    let (grey, _) = models(&ts);
    seed::model_key(&ts, "gtin", GTIN, grey);
    let mut unit = body::unit_manual("TESTSN0001");
    unit["gtin"] = json!(GTIN);
    ts.app_batch("김시험", "0420", vec![unit]);
    let one = unit_id(&ts, "TESTSN0001");
    let h = ts.pc_office("박시험");
    let v = hints(&h, one);
    assert_eq!(v["candidates"], json!([]));
    assert_eq!(v["warn"], "번호는 아이폰인데 같이 온 모델은 갤럭시예요. 모델을 확인해 주세요");
    let r = name(&h, one, &json!({ "model_id": grey }));
    assert_eq!((r.status, r.code().as_str()), (409, "code_differs"));
    let why = "번호는 아이폰인데 갤럭시 모델을 골랐어요. 그래도 붙일까요?";
    assert_eq!(r.json()["error"]["message"], why);
    assert_eq!(model_of(&ts, one), None);
    let r = name(&h, one, &json!({ "model_id": grey, "other_code": true }));
    assert_eq!((r.status, &r.json()["saved_keys"]), (200, &json!([])));
}

/// 앱이 '갤럭시 S26+'라고 읽은 자가유통 상자에 옆 A17의 상품 바코드가 붙어 왔어요. 이름 없이 들어와서, 이름 창은 A17을 권하지 않고 그 A17의 이름을
/// 바꿔도 안 따라가요. 같은 이름으로 읽은 폰이 더 있으면 같이 붙일지 물어요.
#[test]
fn a_phone_read_as_another_galaxy_does_not_follow_the_barcode() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let plus = seed::model(&ts, "SM-S947N_256G", "블랙", Some("256GB"), Some("갤럭시 S26+"));
    seed::model_key(&ts, "gtin", GTIN, grey);
    let read = |number: &str| {
        let mut unit = boxed(number, json!("CT85M"));
        unit["app_model"] = json!({ "model": "갤럭시 S26+", "colour": "블랙", "capacity": "256GB" });
        unit
    };
    let units = vec![boxed("0000001", json!("SMA175AA")), read("0000002"), read("0000003")];
    ts.app_batch("김시험", "0420", units);
    let all = ["0000001", "0000002", "0000003"].map(|n| unit_id(&ts, n));
    let [a17, one, two] = all;
    let now = || all.map(|u| model_of(&ts, u));
    assert_eq!(now(), [Some(grey), None, None]);
    assert_eq!([one, two].map(|u| doubted(&ts, u)), [true; 2]);

    let h = ts.pc_office("박시험");
    let v = hints(&h, one);
    let offered = v["candidates"].as_array().unwrap().iter().map(|m| m["model_id"].as_i64());
    assert_eq!(offered.collect::<Vec<_>>(), [Some(plus)]);
    let v = name(&h, a17, &json!({ "model_id": black, "rebind": true })).json();
    assert_eq!((&v["applied_unit_ids"], now()), (&json!([a17]), [Some(black), None, None]));

    assert_eq!(name(&h, one, &json!({ "model_id": plus })).code(), "key_bound");
    let v = name(&h, one, &json!({ "model_id": plus, "gtin": "leave" })).json();
    assert_eq!((&v["applied_unit_ids"], &v["same_text_unit_ids"]), (&json!([one]), &json!([two])));
    assert_eq!((now(), key_model(&ts, "gtin", GTIN)), ([Some(black), Some(plus), None], Some(black)));
    assert!(doubted(&ts, one));
}

/// 라벨을 못 읽은 상자의 이름을 앱이 상품 바코드로 얻었어요: 같은 바코드로 읽은 옆 상자의 이름이거나, 이름표에 틀리게(덜) 적은 이름이에요. 그 이름으로 그
/// 바코드를 의심하지 않아요: 모델은 바코드의 것이고, 이름 창도 그 모델을 권하고, 같은 바코드의 폰을 따라가요.
#[test]
fn a_name_the_app_got_from_the_barcode_does_not_doubt_it() {
    let ts = TestServer::start();
    let model = |name: &str, pet: &str| seed::model(&ts, name, "블랙", None, Some(pet));
    let pro = model("UIP17PR-256", "아이폰 17 프로");
    let base = model("UIP17-256", "아이폰 17");
    let (ultra, fold) = (model("SM-S948N_256G", "갤럭시 S26 울트라"), model("SM-F976N_256G", "갤럭시 Z 폴드8 울트라"));
    let gtins = ["8800000000022", "8800000000039", "8800000000046", "8800000000053"];
    for (gtin, model) in gtins.iter().zip([pro, ultra, fold]) {
        seed::model_key(&ts, "gtin", gtin, model);
    }
    seed::model_key(&ts, "label_key", "MZ002KH/A", base);
    let phone = |number: &str, gtin: &str, read: &str, from: Value| {
        let mut unit = boxed(number, Value::Null);
        unit["brand"] = json!(if number.starts_with('0') { "samsung" } else { "apple" });
        unit["gtin"] = json!(gtin);
        unit["app_model"] = json!({ "model": read, "colour": "블랙", "capacity": "256GB" });
        unit["name_from"] = from;
        unit
    };
    let by_gtin = || json!("gtin");
    // 아이폰 17의 제 라벨을 읽었는데 상품 바코드는 옆 17 프로의 것이에요. 진짜 17 프로는 라벨을 못 읽어서 그 이름이 따라 붙었어요
    let mut neighbour = phone("GPTEST0001", gtins[0], "아이폰 17", Value::Null);
    neighbour["label_key"] = json!("MZ002KH/A");
    let units = vec![
        neighbour,
        phone("GPTEST0002", gtins[0], "아이폰 17", by_gtin()),
        phone("0000001", gtins[1], "26울트라", by_gtin()),
        phone("0000002", gtins[2], "폴드8", by_gtin()),
        // 아직 아무도 모르는 바코드예요
        phone("GPTEST0003", gtins[3], "아이폰 17", by_gtin()),
        phone("GPTEST0004", gtins[3], "아이폰 17", by_gtin()),
    ];
    let batch = ts.app_batch("김시험", "0420", units);
    let all = ["GPTEST0001", "GPTEST0002", "0000001", "0000002", "GPTEST0003", "GPTEST0004"];
    let all = all.map(|n| unit_id(&ts, n));
    let now = || all.map(|u| (model_of(&ts, u), doubted(&ts, u)));
    let sure = |model: i64| (Some(model), false);
    let unknown = (None, false);
    assert_eq!(now(), [(Some(base), true), sure(pro), sure(ultra), sure(fold), unknown, unknown]);

    // 개통실에는 앱이 보여 준 이름 그대로 보여요
    let h = ts.pc_office("박시험");
    let view = h.get(&format!("/pc/api/batches/{batch}")).json();
    let names: Vec<&Value> = view["units"].as_array().unwrap().iter().map(|u| &u["app_model"]["model"]).collect();
    assert_eq!(names, ["아이폰 17", "아이폰 17", "26울트라", "폴드8", "아이폰 17", "아이폰 17"]);

    // 들어온 뒤에 알게 된 바코드의 모델도 이름 창이 빼지 않고, 고르면 같은 바코드의 폰도 따라와요
    let [.., three, four] = all;
    seed::model_key(&ts, "gtin", gtins[3], pro);
    let told = hints(&h, three)["candidates"].as_array().unwrap().iter().map(|m| m["model_id"].as_i64()).collect::<Vec<_>>();
    assert!(told.contains(&Some(pro)), "{told:?}");
    let r = name(&h, three, &json!({ "model_id": pro }));
    assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!([three, four])));
    assert_eq!(now()[4..], [sure(pro), sure(pro)]);
}

/// 다른 갤럭시로 잘못 기억된 상품 바코드예요. 맞는 이름을 한 번 붙이면서 [바코드도 바꾸기]라고 하면, 그 바코드로 같이 온 폰도 다음에 오는 폰도 저절로
/// 맞아요.
#[test]
fn a_barcode_learned_wrong_is_fixed_by_naming_once() {
    let ts = TestServer::start();
    let plus = seed::model(&ts, "SM-S936N_256G", "실버", None, None);
    let ultra = seed::model(&ts, "SM-S938N_256G", "블랙", None, None);
    seed::model_key(&ts, "gtin", GTIN, plus);
    let units = vec![
        boxed("0000001", json!("SMS938NB")),
        boxed("0000002", json!("SMS938NB")),
        boxed("0000003", json!("SMS936NB")),
    ];
    ts.app_batch("김시험", "0420", units);
    let [one, two, other] = ["0000001", "0000002", "0000003"].map(|n| unit_id(&ts, n));
    assert_eq!([one, two, other].map(|u| model_of(&ts, u)), [None, None, Some(plus)]);
    assert!(doubted(&ts, one) && doubted(&ts, two));
    let h = ts.pc_office("박시험");
    assert_eq!(
        hints(&h, one)["warn"],
        "번호 바코드는 SM-S938인데 같이 온 모델은 달라요(SM-S936). 모델을 확인해 주세요"
    );
    let r = name(&h, one, &json!({ "model_id": ultra }));
    assert_eq!((r.status, &r.json()["error"]["gtin_only"]), (409, &json!(true)));
    let v = name(&h, one, &json!({ "model_id": ultra, "gtin": "move" })).json();
    assert_eq!(v["applied_unit_ids"], json!([one, two]));
    assert_eq!(v["saved_keys"], json!([{ "kind": "gtin", "key": GTIN }]));
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(ultra));
    assert!(!doubted(&ts, one) && !doubted(&ts, two));
    // 번호 바코드의 기종이 다른 폰은 안 따라가요
    assert_eq!(model_of(&ts, other), Some(plus));
    let next = boxed("0000009", json!("SMS938NB"));
    let v = app_check(&ts, "이시험", "1357", next);
    assert_eq!(v["units"][0]["model"]["model_name"], "SM-S938N_256G");
}

/// 잘못 기억된 바코드에 [이 폰만 이름 붙이기]라고만 답하면 폰이 올 때마다 같은 물음이에요. 같은 답이 벌써 몇 대인지 물음 끝에 말해서, 바코드가 이 폰의
/// 것인 줄 알게 해요. 반려한 폰은 안 세요.
#[test]
fn the_question_tells_how_often_it_was_answered_the_same() {
    let ts = TestServer::start();
    let s25 = seed::model(&ts, "SM-S931N_256G", "네이비", None, None);
    let fe = seed::model(&ts, "SM-S731N_256G", "네이비", None, None);
    let white = seed::model(&ts, "SM-S731N_256G", "화이트", None, None);
    seed::model_key(&ts, "gtin", GTIN, s25);
    let numbers = ["0000001", "0000002", "0000003", "0000004", "0000005"];
    ts.app_batch("김시험", "0420", numbers.map(|n| boxed(n, json!("SMS731WB"))).to_vec());
    let ids = numbers.map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let ask = |unit: i64, model: i64| {
        let r = name(&h, unit, &json!({ "model_id": model }));
        assert_eq!((r.status, r.code().as_str()), (409, "key_bound"));
        r.json()["error"]["message"].as_str().unwrap().to_string()
    };
    let first = "이 상품 바코드는 지금 SM-S931N_256G 네이비로 기억돼 있어요. 이 상자의 바코드가 맞으면 [바코드도 바꾸기], 옆 상자의 것이면 [이 폰만 이름 붙이기]를 눌러 주세요";
    let again = |n: i64| format!("{first}. 이 바코드로 온 SM-S731N_256G 네이비 폰이 벌써 {n}대예요");
    for (n, unit) in ids[..3].iter().enumerate() {
        let said = ask(*unit, fe);
        assert_eq!(said, if n == 0 { first.to_string() } else { again(n as i64) });
        assert_eq!(name(&h, *unit, &json!({ "model_id": fe, "gtin": "leave" })).status, 200);
    }
    assert_eq!(ask(ids[3], white), first, "다른 답을 한 폰은 안 세요");
    let r = h.post(&format!("/pc/api/units/{}/remove", ids[0]), &json!({ "reason": "박스 없음" }));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(ask(ids[3], fe), again(2));
}

/// 앞의 폰에 이름을 잘못 붙이면 상품 바코드와 같이 그 폰의 코드나 라벨도 배워요. 그것들은 상품 바코드를 이겨요. 그래서 코드가 한 색뿐인지 모르고 라벨도
/// 없는 폰(PC 사진 · 붙여넣기)에서 상품 바코드를 바로잡을 때도 같이 바로잡아요: 남겨 두면 뒤에 오는 같은 폰이 도로 틀린 이름이 돼요.
#[test]
fn moving_a_barcode_takes_back_what_was_learned_with_it() {
    for (own, code, said) in [
        ("code", json!("SMA175AA"), json!({ "gtin": "move" })),
        ("code", json!("SMA175AA"), json!({ "rebind": true })),
        ("code", Value::Null, json!({ "gtin": "move" })),
        ("label_key", json!("SMA175AA"), json!({ "gtin": "move" })),
        ("label_key", Value::Null, json!({ "rebind": true })),
    ] {
        let what = format!("{own} {code} {said}");
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let phone = |number: &str| {
            let mut unit = boxed(number, json!("SMA175AA"));
            match own {
                "code" => unit["code_one_colour"] = json!(true),
                _ => unit["label_key"] = json!("SM-A175NZAA"),
            }
            unit
        };
        let key = if own == "code" { "SMA175AA" } else { "SM-A175NZAA" };
        ts.app_batch("김시험", "0420", vec![phone("0000001")]);
        let h = ts.pc_office("박시험");
        assert_eq!(name(&h, unit_id(&ts, "0000001"), &json!({ "model_id": black })).status, 200);
        assert_eq!(key_model(&ts, own, key), Some(black), "{what}");

        ts.app_batch("박시험", "735190", vec![boxed("0000002", code.clone())]);
        let two = unit_id(&ts, "0000002");
        assert_eq!(model_of(&ts, two), Some(black), "{what}");
        let mut body = said.clone();
        body["model_id"] = json!(grey);
        let r = name(&h, two, &body);
        assert_eq!(r.status, 200, "{what}: {}", r.code());
        assert_eq!(key_model(&ts, "gtin", GTIN), Some(grey), "{what}");
        // 이 폰에도 적힌 코드는 같이 옮겨요. 이 폰에서 못 본 것은 잊어요: 옆 상자의 바코드를 달고 온 폰의 것일 수도 있어요
        let mine = own == "code" && !code.is_null();
        assert_eq!(key_model(&ts, own, key), mine.then_some(grey), "{what}");
        let mut saved = vec![json!({ "kind": "gtin", "key": GTIN })];
        saved.extend(mine.then(|| json!({ "kind": "code", "key": "SMA175AA" })));
        assert_eq!(r.json()["saved_keys"], json!(saved), "{what}");
        let next = app_check(&ts, "이시험", "1357", phone("0000009"));
        assert_eq!(next["units"][0]["model"]["colour"], "그레이", "{what}");
    }
}

/// 상품 바코드를 옮기며 옛 라벨을 잊어도, 그 라벨로 이름이 붙어 있던 같은 묶음의 폰은 안 바꿔요: 그 폰이 옆 상자의 바코드를 달고 온 것일 수도 있어요.
#[test]
fn moving_a_barcode_leaves_a_phone_named_by_its_own_label() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let bare = boxed("0000002", Value::Null);
    ts.app_batch("김시험", "0420", vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), bare]);
    let (one, two) = (unit_id(&ts, "0000001"), unit_id(&ts, "0000002"));
    let h = ts.pc_office("박시험");
    let v = name(&h, one, &json!({ "model_id": black })).json();
    assert_eq!(v["applied_unit_ids"], json!([one, two]));
    let v = name(&h, two, &json!({ "model_id": grey, "gtin": "move" })).json();
    assert_eq!(v["applied_unit_ids"], json!([two]));
    assert_eq!([one, two].map(|u| model_of(&ts, u)), [Some(black), Some(grey)]);
    assert_eq!((key_model(&ts, "gtin", GTIN), key_model(&ts, "label_key", "SM-A175NZKA")), (Some(grey), None));
    // 라벨을 잊었어도 그 바코드로는 다시 안 따라가요
    assert!(doubted(&ts, one) && !doubted(&ts, two));
    let v = name(&h, two, &json!({ "model_id": grey })).json();
    assert_eq!((&v["applied_unit_ids"], model_of(&ts, one)), (&json!([two]), Some(black)));
}

/// 상품 바코드를 옮긴 뒤예요. 제 라벨 때문에 안 따라간 폰은 그 라벨을 잊은 뒤에 누가 무엇을 다시 눌러도 처음 색 그대로예요. 바코드를 다른 묶음에서
/// 옮겼어도, [확인]이 끝난 재고여도, 아이폰이어도 같아요. 그 폰의 색을 사람이 답할 때까지는 '바코드와 다른 모델'이라고 알려요.
#[test]
fn a_moved_barcode_never_takes_the_phone_it_left() {
    for case in 0..8 {
        let [confirmed, elsewhere, iphone] = [1, 2, 4].map(|bit| case & bit != 0);
        let what = format!("확인 {confirmed}, 다른 묶음 {elsewhere}, 아이폰 {iphone}");
        let ts = TestServer::start();
        let model = |name: &str, colour: &str| seed::model(&ts, name, colour, None, None);
        let (code, [mine, theirs]) = match iphone {
            true => ("UIP17PR-256", ["실버", "딥블루"]),
            false => ("SM-A175N_128G", ["블랙", "그레이"]),
        };
        let (first, second) = (model(code, mine), model(code, theirs));
        let renamed = model(&format!("{code}-NEW"), theirs);
        let (label, numbers) = match iphone {
            true => ("MZ001KH/A", ["GPTEST0001", "GPTEST0002", "GPTEST0003", "GPTEST0004"]),
            false => ("SM-A175NZKA", ["0000001", "0000002", "0000003", "0000004"]),
        };
        let phone = |number: &str| {
            let mut unit = boxed(number, Value::Null);
            unit["brand"] = json!(if iphone { "apple" } else { "samsung" });
            unit
        };
        let mut own = phone(numbers[0]);
        own["label_key"] = json!(label);
        if iphone {
            own["app_model"] = json!({ "model": "아이폰 17 Pro", "colour": mine, "capacity": "256GB" });
        } else {
            own["code"] = json!("SMA175AK");
            own["code_one_colour"] = json!(true);
        }
        let batch = ts.app_batch("김시험", "0420", vec![own, phone(numbers[1]), phone(numbers[2])]);
        let all = [0, 1, 2].map(|i| unit_id(&ts, numbers[i]));
        let [one, two, three] = all;
        let now = || all.map(|u| model_of(&ts, u));
        let h = ts.pc_office("박시험");
        assert_eq!(name(&h, one, &json!({ "model_id": first })).status, 200, "{what}");
        assert_eq!(now(), [Some(first); 3], "{what}");
        let state = if confirmed { "stock" } else { "pending" };
        if confirmed {
            let r = h.post(&format!("/pc/api/batches/{batch}/confirm"), &json!({}));
            assert_eq!(r.status, 200, "{what}: {}", r.code());
        }
        if elsewhere {
            ts.app_batch("이시험", "1357", vec![phone(numbers[3])]);
            let four = unit_id(&ts, numbers[3]);
            let r = name(&h, four, &json!({ "model_id": second, "gtin": "move" }));
            assert_eq!(r.status, 200, "{what}: {}", r.code());
            assert_eq!(now(), [Some(first); 3], "{what}");
        }
        assert_eq!(doubted(&ts, one), elsewhere, "{what}");
        let was = json!({ "model_id": first, "state": state });
        let presses = [
            (two, json!({ "model_id": second, "gtin": "move", "was": was }), second),
            (two, json!({ "model_id": second, "gtin": "move", "was": was }), second),
            (two, json!({ "model_id": second, "was": was }), second),
            (three, json!({ "model_id": second }), second),
            (two, json!({ "model_id": renamed }), renamed),
            (three, json!({ "model_id": second }), second),
        ];
        for (i, (unit, said, after)) in presses.into_iter().enumerate() {
            let r = name(&h, unit, &said);
            assert_eq!(r.status, 200, "{what} {i}: {}", r.code());
            assert_eq!(r.json()["applied_unit_ids"], json!([two, three]), "{what} {i}");
            assert_eq!(now(), [Some(first), Some(after), Some(after)], "{what} {i}");
        }
        assert_eq!(key_model(&ts, "label_key", label), None, "{what}");
        if confirmed {
            continue;
        }
        let differs = || h.get(&format!("/pc/api/batches/{batch}")).json()["key_differs"].clone();
        assert_eq!(differs(), json!([one]), "{what}");
        // 처음 색이 맞다고 다시 고르면 묻지 않고 제 라벨을 다시 배워요
        let r = name(&h, one, &json!({ "model_id": first }));
        assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!([one])), "{what}");
        assert_eq!((differs(), key_model(&ts, "label_key", label)), (json!([]), Some(first)), "{what}");
        assert_eq!(now(), [Some(first), Some(second), Some(second)], "{what}");
    }
}

/// 라벨이 같은 폰이 다른 묶음에 제 색과 다른 상품 바코드(옆 상자의 것)를 달고 있어요. 그 라벨을 잊어도(다른 폰의 바코드를 옮기며 저절로, 또는 [모델]에서
/// 사람이) 그 폰은 그 바코드를 따라가지 않아요. 그 바코드를 들어온 뒤에 알았어도, 들어올 때 서버가 벌써 의심했어도(`known`) 같아요.
#[test]
fn forgetting_a_label_elsewhere_does_not_hand_the_phone_to_its_barcode() {
    for (known, by_hand) in [(false, false), (true, false), (false, true), (true, true)] {
        let what = format!("벌써 의심 {known}, 사람이 잊음 {by_hand}");
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let blue = seed::model(&ts, "SM-A175N_128G", "라이트 블루", None, None);
        let theirs = "8800000000039";
        let phone = |number: &str, label: Value| {
            let mut unit = boxed(number, Value::Null);
            unit["gtin"] = json!(theirs);
            unit["label_key"] = label;
            unit
        };
        ts.app_batch("김시험", "0420", vec![labelled("0000001", "SMA175AK", "SM-A175NZKA")]);
        let h = ts.pc_office("박시험");
        assert_eq!(name(&h, unit_id(&ts, "0000001"), &json!({ "model_id": black })).status, 200);
        if known {
            seed::model_key(&ts, "gtin", theirs, grey);
        }
        let units = vec![phone("0000002", json!("SM-A175NZKA")), phone("0000003", Value::Null)];
        let batch = ts.app_batch("이시험", "1357", units);
        let [one, two] = ["0000002", "0000003"].map(|n| unit_id(&ts, n));
        if !known {
            assert_eq!(name(&h, two, &json!({ "model_id": grey })).status, 200);
        }
        let now = || [one, two].map(|u| model_of(&ts, u));
        assert_eq!((now(), doubted(&ts, one)), ([Some(black), Some(grey)], known), "{what}");

        let r = if by_hand {
            let label = json!({ "kind": "label_key", "key": "SM-A175NZKA" });
            h.post("/pc/api/model-keys/forget", &label)
        } else {
            ts.app_batch("박시험", "735190", vec![boxed("0000004", Value::Null)]);
            name(&h, unit_id(&ts, "0000004"), &json!({ "model_id": blue, "gtin": "move" }))
        };
        assert_eq!(r.status, 200, "{what}: {}", r.code());
        assert_eq!(key_model(&ts, "label_key", "SM-A175NZKA"), None, "{what}");
        let renamed = seed::model(&ts, "SM-A175N_128G-NEW", "그레이", None, None);
        for model in [grey, renamed] {
            let v = name(&h, two, &json!({ "model_id": model })).json();
            assert_eq!((&v["applied_unit_ids"], now()), (&json!([two]), [Some(black), Some(model)]), "{what}");
        }
        let v = h.get(&format!("/pc/api/batches/{batch}")).json();
        assert_eq!(v["key_differs"], json!([one]), "{what}");
    }
}

/// 코드가 같아서 같이 바뀐 폰은 제 라벨을 잊었어도 그 상품 바코드를 의심하지 않아요: 이제 그 바코드의 모델이에요.
#[test]
fn a_phone_that_followed_by_its_code_keeps_its_barcode() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let mut coded = boxed("0000001", json!("SMA175AK"));
    coded["code_one_colour"] = json!(true);
    ts.app_batch("김시험", "0420", vec![coded, labelled("0000002", "SMA175AK", "SM-A175NZKA")]);
    let all = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let [one, two] = all;
    let h = ts.pc_office("박시험");
    assert_eq!(name(&h, two, &json!({ "model_id": black })).json()["applied_unit_ids"], json!(all));
    let r = name(&h, one, &json!({ "model_id": grey, "rebind": true }));
    assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!(all)));
    assert_eq!(key_model(&ts, "label_key", "SM-A175NZKA"), None);
    assert_eq!(all.map(|u| (model_of(&ts, u), doubted(&ts, u))), [(Some(grey), false); 2]);
}

/// 옮긴 바코드 때문에 '바코드와 다른 모델'이라고 알린 폰은 사람이 답하면 표시가 없어져요. 처음 이름이 맞다고 다시 골라도, 그러면서 [이 폰만 이름 붙이기]라고
/// 해도 같아요.
#[test]
fn the_mark_of_a_moved_barcode_goes_when_a_person_answers() {
    for leave in [false, true] {
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let units = vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), boxed("0000002", Value::Null)];
        let batch = ts.app_batch("김시험", "0420", units);
        let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
        let h = ts.pc_office("박시험");
        let differs = || h.get(&format!("/pc/api/batches/{batch}")).json()["key_differs"].clone();
        assert_eq!(name(&h, one, &json!({ "model_id": black })).status, 200);
        assert_eq!(name(&h, two, &json!({ "model_id": grey, "gtin": "move" })).status, 200);
        assert_eq!(differs(), json!([one]));
        let answer = match leave {
            true => json!({ "model_id": black, "gtin": "leave" }),
            false => json!({ "model_id": black }),
        };
        for said in [answer, json!({ "model_id": black })] {
            let r = name(&h, one, &said);
            assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!([one])), "{leave}");
            assert_eq!(differs(), json!([]), "{leave} {said}");
        }
        // [이 폰만 이름 붙이기]는 아무것도 배우지 않아요
        let label = key_model(&ts, "label_key", "SM-A175NZKA");
        assert_eq!((label, key_model(&ts, "gtin", GTIN)), ((!leave).then_some(black), Some(grey)));
        assert_eq!([one, two].map(|u| model_of(&ts, u)), [Some(black), Some(grey)]);
    }
}

/// 옮긴 바코드가 이 폰에도 맞았어요(처음 이름이 틀렸어요). 표시가 뜬 폰의 이름 창이 그 바코드의 모델을 권하고, 그것을 고르면 표시도 의심도 없어져요.
#[test]
fn the_marked_phone_is_offered_the_barcodes_model() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let mut own = labelled("0000001", "SMA175AK", "SM-A175NZKA");
    own["app_model"] = json!({ "model": "갤럭시 A17", "colour": "블랙", "capacity": "128GB" });
    let units = vec![own, boxed("0000002", Value::Null)];
    let batch = ts.app_batch("김시험", "0420", units);
    let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let offered = || -> Vec<Value> {
        let told = hints(&h, one)["candidates"].as_array().unwrap().clone();
        told.into_iter().map(|m| m["model_id"].clone()).collect()
    };
    assert_eq!(name(&h, one, &json!({ "model_id": black })).status, 200);
    assert_eq!(offered(), [] as [Value; 0]);
    assert_eq!(name(&h, two, &json!({ "model_id": grey, "gtin": "move" })).status, 200);
    assert_eq!((doubted(&ts, one), offered()), (true, vec![json!(grey)]));
    let r = name(&h, one, &json!({ "model_id": grey }));
    assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!([one, two])));
    assert_eq!((model_of(&ts, one), doubted(&ts, one)), (Some(grey), false));
    let v = h.get(&format!("/pc/api/batches/{batch}")).json();
    assert_eq!((&v["key_differs"], key_model(&ts, "label_key", "SM-A175NZKA")), (&json!([]), Some(grey)));

    // 앱이 의심한 바코드(두 상자가 같이 비쳤어요)는 전처럼 권하지 않아요
    let mut unsure = boxed("0000003", Value::Null);
    unsure["app_model"] = json!({ "model": "갤럭시 A17", "colour": "블랙", "capacity": "128GB" });
    unsure["gtin_doubt"] = json!(true);
    ts.app_batch("이시험", "1357", vec![unsure]);
    let told = hints(&h, unit_id(&ts, "0000003"))["candidates"].clone();
    let told: Vec<_> = told.as_array().unwrap().iter().map(|m| &m["model_id"]).collect();
    assert_eq!(told, [&json!(black)]);
}

/// 다른 상품으로 보여서 남긴 폰의 이름 창은 그 바코드의 모델을 맨 뒤에 두고 까닭을 말해요. 후보는 누르면 바로 붙고 비슷하게 남은 폰이 모두 따라가서, 까닭도 없이 맨 앞에 있으면 한 번에
/// 다 틀려요.
#[test]
fn the_window_of_a_left_phone_tells_why_and_puts_the_barcodes_model_last() {
    let why = |name: &str| format!("상품 바코드는 {name}의 것인데 이 상자에 적힌 것과 달라요. 상자를 보고 골라 주세요");
    let window = |h: &Http, unit: i64| {
        let told = hints(h, unit);
        let models = told["candidates"].as_array().unwrap().iter().map(|m| m["model_id"].clone());
        (Value::Array(models.collect()), told["warn"].clone())
    };
    let read = |unit: &mut Value, name: &str, colour: &str, capacity: &str| {
        unit["app_model"] = json!({ "model": name, "colour": colour, "capacity": capacity });
    };
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let h = ts.pc_office("박시험");

    // PC 사진으로 온 폰은 코드만 달라요: 고를 것이 그 바코드의 모델뿐이어도 까닭을 말해요
    let shots = ["SMA175AK", "SMA175AA"].map(|code| json!(code));
    let units = shots.into_iter().zip(1..).map(|(code, n)| shot(&format!("000000{n}"), code)).collect();
    pc_batch(&ts, &h, false, units);
    let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    assert_eq!(window(&h, two).1, Value::Null);
    assert_eq!(name(&h, one, &json!({ "model_id": black })).json()["applied_unit_ids"], json!([one]));
    assert_eq!(window(&h, two), (json!([black]), json!(why("SM-A175N_128G 블랙"))));
    assert_eq!(window(&h, one).1, Value::Null);
    // 다른 묶음에서 그 바코드를 이 폰의 색으로 옮겼으면 이제 맞는 바코드예요
    ts.app_batch("이시험", "1357", vec![boxed("0000003", Value::Null)]);
    let three = unit_id(&ts, "0000003");
    assert_eq!(name(&h, three, &json!({ "model_id": grey, "gtin": "move" })).status, 200);
    assert_eq!(window(&h, two), (json!([grey]), Value::Null));

    // 앱이 제 라벨에서 색을 읽은 폰은 그 색이 맨 앞이에요
    let mut units = [("SMA175AK", "SM-A175NZKA", "블랙"), ("SMA175AA", "SM-A175NZAA", "그레이")]
        .iter().zip(4..)
        .map(|((code, label, colour), n)| {
            let mut unit = labelled(&format!("000000{n}"), code, label);
            unit["gtin"] = json!("8800000000039");
            read(&mut unit, "갤럭시 A17", colour, "128GB");
            unit
        })
        .collect::<Vec<_>>();
    let iphone = |colour: &str| seed::model(&ts, "UIP17PR-256", colour, Some("256G"), Some("아이폰 17 프로"));
    let (silver, blue) = (iphone("실버"), iphone("딥블루"));
    for (colour, n) in ["실버", "딥블루"].iter().zip(1..) {
        let mut unit = boxed(&format!("GPTEST000{n}"), Value::Null);
        unit["brand"] = json!("apple");
        unit["gtin"] = json!("8800000000046");
        read(&mut unit, "아이폰 17 Pro", colour, "256GB");
        units.push(unit);
    }
    ts.app_batch("김시험", "0420", units);
    for (first, second, theirs, own, text) in [
        ("0000004", "0000005", black, grey, "SM-A175N_128G 블랙"),
        ("GPTEST0001", "GPTEST0002", silver, blue, "UIP17PR-256 실버"),
    ] {
        let [first, second] = [first, second].map(|n| unit_id(&ts, n));
        assert_eq!(name(&h, first, &json!({ "model_id": theirs })).json()["applied_unit_ids"], json!([first]));
        assert_eq!(window(&h, second), (json!([own, theirs]), json!(why(text))));
        assert_eq!(name(&h, second, &json!({ "model_id": own, "gtin": "leave" })).status, 200);
        assert_eq!(window(&h, second).1, Value::Null, "사람이 답했어요");
    }
}

/// 옆 상자의 상품 바코드를 달고 왔지만 앱이 제 라벨에서 이름을 읽은 폰들이에요. 그 바코드를 옆 폰의 모델로 바로잡아도 이 폰에 '바코드와 다른 모델'이라고
/// 하지 않고, 붙인 글로 이름을 넣을 때 막지 않고, 제 라벨의 기억도 지우지 않아요.
#[test]
fn a_name_read_from_the_label_outweighs_the_next_boxs_barcode() {
    let ts = TestServer::start();
    let (grey, _) = models(&ts);
    let model = |name: &str, colour: &str, pet: &str| seed::model(&ts, name, colour, Some("256G"), Some(pet));
    let plus = model("SM-S947N_256G", "블랙", "갤럭시 S26+");
    let pro = model("UIP17PR-256", "실버", "아이폰 17 프로");
    let base = model("UIP17-256", "블랙", "아이폰 17");
    let other = model("UIP16-256", "블랙", "아이폰 16");
    let iphone = |number: &str, gtin: &str| {
        let mut unit = boxed(number, Value::Null);
        unit["brand"] = json!("apple");
        unit["gtin"] = json!(gtin);
        unit
    };
    let read = |mut unit: Value, name: &str| {
        unit["app_model"] = json!({ "model": name, "colour": "", "capacity": "256GB" });
        unit
    };
    let (first, second) = ("8800000000039", "8800000000046");
    let mut own = read(iphone("GPTEST0003", second), "아이폰 17 Pro");
    own["label_key"] = json!("MZ001KH/A");
    let units = vec![
        read(boxed("0000001", json!("CT85M")), "갤럭시 S26+"),
        read(iphone("GPTEST0001", first), "아이폰 17 Pro"),
        iphone("GPTEST0002", first),
        own,
        iphone("GPTEST0004", second),
    ];
    let batch = ts.app_batch("김시험", "0420", units);
    ts.app_batch("이시험", "1357", vec![boxed("0000002", json!("SMA175AA"))]);
    let h = ts.pc_office("박시험");
    let differs = || h.get(&format!("/pc/api/batches/{batch}")).json()["key_differs"].clone();
    let named = |number: &str, model: i64, gtin: Value| {
        let r = name(&h, unit_id(&ts, number), &json!({ "model_id": model, "gtin": gtin }));
        assert_eq!(r.status, 200, "{number}: {}", r.code());
    };
    let now = |number: &str| model_of(&ts, unit_id(&ts, number));

    named("0000001", plus, Value::Null);
    named("0000002", grey, json!("move"));
    assert_eq!((now("0000001"), key_model(&ts, "gtin", GTIN)), (Some(plus), Some(grey)));
    assert_eq!(differs(), json!([]), "맞는 S26+예요");

    named("GPTEST0003", pro, Value::Null);
    named("GPTEST0004", base, json!("move"));
    let label = key_model(&ts, "label_key", "MZ001KH/A");
    assert_eq!((label, key_model(&ts, "gtin", second)), (Some(pro), Some(base)));
    assert_eq!((now("GPTEST0003"), now("GPTEST0004")), (Some(pro), Some(base)));
    assert_eq!(differs(), json!([]));

    named("GPTEST0002", base, Value::Null);
    assert_eq!(now("GPTEST0001"), None);
    let nameless = unit_id(&ts, "GPTEST0001");
    let fill = |name: &str, model: i64| {
        let row = json!({ "unit_id": nameless, "brand": "apple", "number": "GPTEST0001",
                          "name": name, "model_id": model, "picked": true });
        h.post("/pc/api/intake/fill", &json!({ "rows": [row] })).json()
    };
    // 바코드도 앱이 읽은 이름도 아니라고 하는 모델은 글의 줄이 밀린 것일 수 있어요
    let v = fill("아이폰 16 256 블랙", other);
    assert_eq!((&v["filled"], &v["clash"]), (&json!([]), &json!([nameless])), "{v}");
    let v = fill("아이폰 17 프로 256 실버", pro);
    assert_eq!((&v["filled"][0]["unit_id"], &v["clash"]), (&json!(nameless), &json!([])), "{v}");
    assert_eq!(now("GPTEST0001"), Some(pro));
}

/// 앱이 제 라벨에서 읽은 이름과도 다르고 상품 바코드와도 다른 모델이 붙은 폰은, 그 바코드가 옆 상자의 것이어도 '바코드와 다른 모델'이라고 알려요.
#[test]
fn a_model_neither_the_label_nor_the_barcode_says_is_told() {
    let ts = TestServer::start();
    let model = |name: &str, pet: &str| seed::model(&ts, name, "블랙", Some("256G"), Some(pet));
    let base = model("UIP17-256", "아이폰 17");
    let (pro, other) = (model("UIP17PR-256", "아이폰 17 프로"), model("UIP16-256", "아이폰 16"));
    let read = |number: &str| {
        let mut unit = boxed(number, Value::Null);
        unit["brand"] = json!("apple");
        unit["app_model"] = json!({ "model": "아이폰 17 Pro", "colour": "블랙", "capacity": "256GB" });
        unit
    };
    let numbers = ["GPTEST0001", "GPTEST0002", "GPTEST0003"];
    let batch = ts.app_batch("김시험", "0420", numbers.map(read).to_vec());
    // 앞에서 이름이 붙은 뒤에 그 바코드가 17의 것으로 기억됐어요. 앱이 잘못 읽은 폰(셋째)은 바코드가 말하는 모델이에요
    for (number, model) in numbers.iter().zip([other, pro, base]) {
        seed::set_unit(&ts, number, &format!("model_id = {model}"));
    }
    seed::model_key(&ts, "gtin", GTIN, base);
    let v = ts.pc_office("박시험").get(&format!("/pc/api/batches/{batch}")).json();
    assert_eq!(v["key_differs"], json!([unit_id(&ts, numbers[0])]));
}

/// 앱이 보여 준 이름이 같으면 어디서 얻은 이름이어도 한 가지예요: 이름을 따로따로 두 번 붙이지 않아요.
#[test]
fn a_name_is_one_kind_wherever_the_app_got_it() {
    let ts = TestServer::start();
    let (grey, _) = models(&ts);
    seed::model_key(&ts, "gtin", GTIN, grey);
    let phone = |number: &str, from: Value| {
        let mut unit = boxed(number, json!("SMS947NK"));
        unit["app_model"] = json!({ "model": "갤럭시 S26+", "colour": "블랙", "capacity": "256GB" });
        unit["name_from"] = from;
        unit
    };
    let units = vec![phone("0000001", json!("gtin")), phone("0000002", Value::Null)];
    let batch = ts.app_batch("김시험", "0420", units);
    let both = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    assert_eq!(both.map(|u| (model_of(&ts, u), doubted(&ts, u))), [(None, true); 2]);
    let view = ts.pc_office("박시험").get(&format!("/pc/api/batches/{batch}")).json();
    assert_eq!(view["to_name"], json!([both]));
}

/// 제 라벨은 같은 폰의 다른 폰클 이름으로 기억돼 있던 폰이에요(이름은 거래처마다 달라요). 상품 바코드를 옮기며 그 라벨을 잊어도 표시는 남아요.
#[test]
fn a_phone_under_another_suppliers_name_keeps_its_mark() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let units = vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), boxed("0000002", Value::Null)];
    let batch = ts.app_batch("김시험", "0420", units);
    let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    assert_eq!(name(&h, one, &json!({ "model_id": black })).status, 200);
    let theirs = seed::model(&ts, "SM-A175N_128G-NEW", "블랙", None, None);
    seed::set_unit(&ts, "0000001", &format!("model_id = {theirs}"));
    let v = name(&h, two, &json!({ "model_id": grey, "gtin": "move" })).json();
    assert_eq!((&v["applied_unit_ids"], doubted(&ts, one)), (&json!([two]), true));
    let v = h.get(&format!("/pc/api/batches/{batch}")).json();
    assert_eq!(v["key_differs"], json!([one]));
}

/// [바코드도 바꾸기]를 잘못 눌렀다가 되돌렸어요. 처음부터 맞던 폰은 어느 묶음에 있든, [확인]한 재고든, 라벨이 같은 폰이 여럿이든 표시도 의심도 안 남고 다음에
/// 이름을 바꿀 때 같이 바뀌어요. 그 뒤에 정말 다른 색으로 옮겨도 제 라벨이 있는 폰은 그대로예요. 되돌리는 길은 여럿이에요: 그 폰에서 다시 바꾸기, [이 바코드 잊기],
/// 다음에 온 같은 폰, 표시가 뜬 폰의 이름을 먼저 다시 고르기.
#[test]
fn taking_a_moved_barcode_back_frees_the_phones_it_left() {
    for (back, confirmed) in [
        ("move", false),
        ("move", true),
        ("forget", false),
        ("next", false),
        ("again", false),
        ("again", true),
    ] {
        let what = format!("{back}, 확인 {confirmed}");
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let renamed = ["블랙", "그레이"].map(|colour| {
            seed::model(&ts, "SM-A175N_128G-NEW", colour, Some("128GB"), Some("갤럭시 A17"))
        });
        let own = |number: &str| labelled(number, "SMA175AK", "SM-A175NZKA");
        let bare = |number: &str| boxed(number, Value::Null);
        let first = ts.app_batch("김시험", "0420", vec![own("0000001"), bare("0000002"), bare("0000003")]);
        let other = ts.app_batch("이시험", "1357", vec![own("0000004"), own("0000005")]);
        let all = ["0000001", "0000002", "0000003", "0000004", "0000005"].map(|n| unit_id(&ts, n));
        let [one, two, three, four, _] = all;
        let now = || all.map(|u| model_of(&ts, u));
        let h = ts.pc_office("박시험");
        let named = |unit: i64, said: Value| {
            let r = name(&h, unit, &said);
            assert_eq!(r.status, 200, "{what} {said}: {}", r.code());
            r.json()["applied_unit_ids"].clone()
        };
        named(one, json!({ "model_id": black }));
        named(four, json!({ "model_id": black }));
        if confirmed {
            confirm(&ts, &first);
            confirm(&ts, &other);
        }
        assert_eq!((now(), unsure(&ts)), ([Some(black); 5], 0), "{what}");

        named(two, json!({ "model_id": grey, "gtin": "move" }));
        let mistaken = [black, grey, grey, black, black].map(Some);
        assert_eq!((now(), unsure(&ts)), (mistaken, 3), "{what}");
        match back {
            "forget" => {
                let gtin = json!({ "kind": "gtin", "key": GTIN });
                assert_eq!(h.post("/pc/api/model-keys/forget", &gtin).status, 200, "{what}");
                named(two, json!({ "model_id": black }));
            }
            "next" => {
                ts.app_batch("박시험", "735190", vec![bare("0000006")]);
                named(unit_id(&ts, "0000006"), json!({ "model_id": black, "gtin": "move" }));
                named(two, json!({ "model_id": black }));
            }
            _ => {
                if back == "again" {
                    named(one, json!({ "model_id": black }));
                }
                named(two, json!({ "model_id": black, "gtin": "move" }));
            }
        }
        assert_eq!((now(), unsure(&ts)), ([Some(black); 5], 0), "{what}");
        assert_eq!([&first, &other].map(|b| differs(&h, b)), [json!([]), json!([])], "{what}");
        assert_eq!(key_model(&ts, "label_key", "SM-A175NZKA"), Some(black), "{what}");

        let applied = named(two, json!({ "model_id": renamed[0], "gtin": "move", "rebind": true }));
        assert_eq!((applied, unsure(&ts)), (json!([one, two, three]), 0), "{what}");
        assert_eq!(differs(&h, &first), json!([]), "{what}");
        for said in [json!({ "model_id": renamed[1], "gtin": "move" }), json!({ "model_id": renamed[1] })] {
            assert_eq!(named(two, said), json!([two, three]), "{what}");
        }
        let after = [renamed[0], renamed[1], renamed[1], black, black].map(Some);
        assert_eq!(now(), after, "{what}");
        if !confirmed {
            assert_eq!(differs(&h, &first), json!([one]), "{what}");
        }
    }
}

/// 잘못 옮긴 자리에서 곧장 다른 폰클 이름으로 바로잡아도, 처음부터 맞던 폰이 옛 이름으로 혼자 남지 않아요.
#[test]
fn a_moved_barcode_taken_back_to_another_name_takes_the_whole_group() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let renamed = seed::model(&ts, "SM-A175N_128G-NEW", "블랙", Some("128GB"), Some("갤럭시 A17"));
    let units = vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), boxed("0000002", Value::Null)];
    let batch = ts.app_batch("김시험", "0420", units);
    let both = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    for (unit, model) in [(both[0], black), (both[1], grey), (both[1], renamed)] {
        let r = name(&h, unit, &json!({ "model_id": model, "gtin": "move" }));
        assert_eq!(r.status, 200, "{}", r.code());
    }
    assert_eq!((both.map(|u| model_of(&ts, u)), unsure(&ts)), ([Some(renamed); 2], 0));
    assert_eq!(differs(&h, &batch), json!([]));
}

/// 옆 색의 상품 바코드를 달고 왔지만 제 라벨로 이름을 안 폰이에요. 다른 묶음에서 그 바코드를 이 폰의 모델로 잘못 옮겼다가 되돌리면 이름도 표시도 제 라벨의 기억도 처음 그대로예요:
/// 그 기억을 잊으면 다음에 온 같은 폰이 말없이 옆 색이 돼요.
#[test]
fn undoing_a_move_keeps_the_label_of_a_phone_with_the_next_boxs_barcode() {
    for (apple, confirmed) in [(false, false), (false, true), (true, false)] {
        let what = format!("아이폰 {apple}, 확인 {confirmed}");
        let ts = TestServer::start();
        let iphone = |colour: &str| seed::model(&ts, "UIP17PR-256", colour, Some("256G"), Some("아이폰 17 프로"));
        let (next, mine) = if apple { (iphone("딥블루"), iphone("실버")) } else { models(&ts) };
        let own = match apple {
            true => vec![("label_key", "MG8J4KH/A")],
            false => vec![("label_key", "SM-A175NZKA"), ("code", "SMA175AK")],
        };
        seed::model_key(&ts, "gtin", GTIN, next);
        for (kind, key) in &own {
            seed::model_key(&ts, kind, key, mine);
        }
        let number = |n: i64| format!("{}{n}", if apple { "GPTEST000" } else { "000000" });
        let bare = |n: i64| {
            let mut unit = boxed(&number(n), Value::Null);
            unit["brand"] = json!(if apple { "apple" } else { "samsung" });
            unit
        };
        let told = |n: i64, gtin: &str| {
            let mut unit = bare(n);
            for (kind, key) in &own {
                unit[*kind] = json!(key);
            }
            unit["code_one_colour"] = json!(!apple);
            unit["gtin"] = json!(gtin);
            unit
        };
        let theirs = ts.app_batch("이시험", "1357", vec![told(3, GTIN)]);
        ts.app_batch("김시험", "0420", vec![bare(1), bare(2)]);
        let all = [1, 2, 3].map(|n| unit_id(&ts, &number(n)));
        if confirmed {
            confirm(&ts, &theirs);
        }
        let h = ts.pc_office("박시험");
        let now = || {
            let taught: Vec<_> = own.iter().map(|(kind, key)| key_model(&ts, kind, key)).collect();
            (all.map(|u| (model_of(&ts, u), doubted(&ts, u))), differs(&h, &theirs), taught)
        };
        let first = now();
        assert_eq!(first.0, [(Some(next), false), (Some(next), false), (Some(mine), true)], "{what}");
        for model in [mine, next] {
            ts.clock.add(60_000);
            let r = name(&h, all[0], &json!({ "model_id": model, "gtin": "move" }));
            assert_eq!(r.json()["applied_unit_ids"], json!(all[..2]), "{what}: {}", r.code());
        }
        assert_eq!(now(), first, "{what}");

        let after = ts.app_batch("박시험", "735190", vec![told(4, GTIN), told(5, "8800000000039")]);
        let came = [4, 5].map(|n| unit_id(&ts, &number(n)));
        assert_eq!(came.map(|u| model_of(&ts, u)), [Some(mine); 2], "{what}");
        assert_eq!(differs(&h, &after), json!([came[0]]), "{what}");
    }
}

/// 처음 보는 상품이 섞인 묶음이에요. 옆 색의 바코드가 붙어 남았던 폰은 제 라벨과 같은 폰에 이름을 붙일 때 같이 붙었어요. 그 바코드를 잘못 옮겼다가 되돌려도 그 색의 라벨과
/// 코드를 안 잊고, 벌써 맞는 폰에 표시가 다시 뜨지 않아요.
#[test]
fn undoing_a_move_keeps_the_label_of_a_phone_that_was_left() {
    for second in [boxed("0000002", Value::Null), labelled("0000002", "SMA175AK", "SM-A175NZKA")] {
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let theirs = |number: &str, gtin: &str| {
            let mut unit = labelled(number, "SMA175AA", "SM-A175NZAA");
            unit["gtin"] = json!(gtin);
            unit
        };
        let units = vec![
            labelled("0000001", "SMA175AK", "SM-A175NZKA"),
            second,
            theirs("0000003", "8800000000039"),
            theirs("0000004", GTIN),
        ];
        let batch = ts.app_batch("김시험", "0420", units);
        let all = ["0000001", "0000002", "0000003", "0000004"].map(|n| unit_id(&ts, n));
        let [one, two, three, _] = all;
        let h = ts.pc_office("박시험");
        let named = |unit: i64, model: i64| {
            ts.clock.add(60_000);
            let r = name(&h, unit, &json!({ "model_id": model, "gtin": "move", "rebind": true }));
            assert_eq!(r.status, 200, "{}", r.code());
            r.json().get("gtin_kept").cloned()
        };
        let now = || {
            let keys = [("code", "SMA175AK"), ("label_key", "SM-A175NZKA"), ("code", "SMA175AA"), ("label_key", "SM-A175NZAA")];
            (all.map(|u| model_of(&ts, u)), differs(&h, &batch), keys.map(|(kind, key)| key_model(&ts, kind, key)))
        };
        named(one, black);
        named(three, grey);
        let right = [black, black, grey, grey].map(Some);
        assert_eq!(now(), (right, json!([]), right));
        named(two, grey);
        assert_eq!((named(two, black), now()), (None, (right, json!([]), right)));

        let after = ts.app_batch("이시험", "1357", vec![theirs("0000005", GTIN), theirs("0000006", "8800000000046")]);
        let came = ["0000005", "0000006"].map(|n| unit_id(&ts, n));
        assert_eq!(came.map(|u| model_of(&ts, u)), [Some(grey); 2]);
        assert_eq!(differs(&h, &after), json!([came[0]]));
    }
}

/// 누른 폰에 라벨이 있으면 상품 바코드와 라벨을 같이 옮겨요. 라벨이 같은 다른 묶음의 폰은 의심할 것이 없어서 표시 없이 코드의 기억만 잊는데, 되돌리면 그 코드도 돌아와요. 옮기기 전에
/// 사람이 따로 잊은 코드는 안 돌아와요.
#[test]
fn undoing_a_move_brings_a_forgotten_code_back() {
    for forgotten in [false, true] {
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let h = ts.pc_office("박시험");
        let named = |number: &str, model: i64| {
            ts.clock.add(60_000);
            let r = name(&h, unit_id(&ts, number), &json!({ "model_id": model, "gtin": "move", "rebind": true }));
            assert_eq!(r.status, 200, "{number}: {}", r.code());
        };
        let black_code = || key_model(&ts, "code", "SMA175AK");
        ts.app_batch("이시험", "1357", vec![labelled("0000002", "SMA175AK", "SM-A175NZKA")]);
        named("0000002", black);
        let mut one = boxed("0000001", Value::Null);
        one["label_key"] = json!("SM-A175NZKA");
        let mut three = labelled("0000003", "SMA175AA", "SM-A175NZAA");
        three["gtin"] = json!("8800000000039");
        ts.app_batch("김시험", "0420", vec![one, three]);
        named("0000003", grey);
        if forgotten {
            ts.clock.add(60_000);
            let code = json!({ "kind": "code", "key": "SMA175AK" });
            assert_eq!(h.post("/pc/api/model-keys/forget", &code).status, 200);
        }
        named("0000001", grey);
        assert_eq!((black_code(), unsure(&ts)), (None, 0));
        named("0000001", black);
        assert_eq!(black_code(), (!forgotten).then_some(black));
        if forgotten {
            continue;
        }
        let coded = |number: &str, gtin: &str| {
            let mut unit = boxed(number, json!("SMA175AK"));
            unit["code_one_colour"] = json!(true);
            unit["gtin"] = json!(gtin);
            unit
        };
        let after = vec![coded("0000004", "8800000000039"), coded("0000005", "8800000000046")];
        let after = ts.app_batch("박시험", "735190", after);
        let came = ["0000004", "0000005"].map(|n| unit_id(&ts, n));
        assert_eq!(came.map(|u| model_of(&ts, u)), [Some(black); 2]);
        assert_eq!(differs(&h, &after), json!([came[0]]));
    }
}

/// 상품 바코드는 같은데 상자에 적힌 코드나 라벨이 다른 상품이라고 하는 폰은 그 바코드를 안 따라가요: 정말 같은 상품이면 그것도 같아야 해요. PC 사진으로 온 폰은 라벨이 없고
/// 코드가 한 색뿐인지도 모르지만, 코드가 서로 다르거나 그 코드를 다른 모델로 기억하고 있으면 알 수 있어요. 이름이 있던 폰은 그 이름 그대로 '바코드와 다른 모델'이라고
/// 알리고, 배워 둔 코드도 안 잊어요.
#[test]
fn a_phone_with_another_code_or_label_does_not_follow_the_barcode() {
    for (kind, confirmed) in [
        ("code", false),
        ("code", true),
        ("taught", false),
        ("taught", true),
        ("label", false),
        ("label", true),
    ] {
        let what = format!("{kind}, 확인 {confirmed}");
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let blue = seed::model(&ts, "SM-A175N_128G", "라이트 블루", Some("128GB"), Some("갤럭시 A17"));
        let h = ts.pc_office("박시험");
        if kind == "taught" {
            // 어제 앱으로 온 블랙에서 그 코드를 배웠어요
            let mut own = labelled("0000009", "SMA175AK", "SM-A175NZKA");
            own["gtin"] = json!("8800000000039");
            ts.app_batch("이시험", "1357", vec![own]);
            assert_eq!(name(&h, unit_id(&ts, "0000009"), &json!({ "model_id": black })).status, 200);
        }
        // 앞에서 이 바코드를 블랙으로 기억해서 셋 다 블랙으로 들어와요
        seed::model_key(&ts, "gtin", GTIN, black);
        let numbers = ["0000001", "0000002", "0000003"];
        let batch = match kind {
            "label" => {
                let theirs = |n: &str| labelled(n, "SMA175AA", "SM-A175NZAA");
                let mut mine = labelled(numbers[0], "SMA175AK", "SM-A175NZKA");
                mine["code"] = Value::Null;
                ts.app_batch("김시험", "0420", vec![mine, theirs(numbers[1]), theirs(numbers[2])])
            }
            // 배워 둔 코드면 고른 폰에 코드가 없어도 알아요
            _ => {
                let code = if kind == "taught" { Value::Null } else { json!("SMA175AA") };
                let units = vec![
                    shot(numbers[0], json!("SMA175AK")),
                    shot(numbers[1], code.clone()),
                    shot(numbers[2], code),
                ];
                pc_batch(&ts, &h, false, units)
            }
        };
        let all = numbers.map(|n| unit_id(&ts, n));
        let [one, two, three] = all;
        let now = || all.map(|u| model_of(&ts, u));
        assert_eq!(now(), [Some(black); 3], "{what}");
        if confirmed {
            confirm(&ts, &batch);
        }
        // 다시 눌러도, 다른 폰에서 눌러도 그대로예요
        for (unit, model) in [(two, grey), (two, grey), (three, blue), (two, grey)] {
            let r = name(&h, unit, &json!({ "model_id": model, "gtin": "move", "rebind": true }));
            assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!([two, three])), "{what}");
            assert_eq!(now(), [Some(black), Some(model), Some(model)], "{what}");
            assert_eq!(differs(&h, &batch), if confirmed { json!([]) } else { json!([one]) }, "{what}");
        }
        let taught = key_model(&ts, "code", "SMA175AK");
        assert_eq!(taught, (kind == "taught").then_some(black), "{what}");
        // 이름 창은 그 바코드의 모델을 보여 주고 어느 쪽인지 물어요. 처음 이름이 맞다고 답하면 표시가 없어지고, 그 바코드로는 안 따라가요
        assert_eq!(hints(&h, one)["candidates"][0]["model_id"], json!(grey), "{what}");
        let r = name(&h, one, &json!({ "model_id": black }));
        assert_eq!((r.status, &r.json()["error"]["gtin_only"]), (409, &json!(true)), "{what}");
        let r = name(&h, one, &json!({ "model_id": black, "gtin": "leave" }));
        assert_eq!((r.status, differs(&h, &batch)), (200, json!([])), "{what}");
        assert_eq!(name(&h, two, &json!({ "model_id": grey })).json()["applied_unit_ids"], json!([two, three]));
        assert_eq!(now(), [Some(black), Some(grey), Some(grey)], "{what}");
    }
}

/// 직원이 PC에서 모델을 고른 폰도 같아요: 개통실이 코드가 다른 옆 폰에 이름을 붙이며 그 상품 바코드를 처음 배울 때 묻지도 않고 따라 바뀌면 안 돼요.
#[test]
fn a_model_the_staff_picked_is_not_overwritten_by_the_next_box() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    ts.work_today("김시험", "창동");
    let mut picked = shot("0000001", json!("SMA175AK"));
    picked["model_id"] = json!(black);
    picked["picked"] = json!(true);
    let theirs = |n: &str| shot(n, json!("SMA175AA"));
    let staff = ts.pc_staff("김시험");
    let batch = pc_batch(&ts, &staff, true, vec![picked, theirs("0000002"), theirs("0000003")]);
    let all = ["0000001", "0000002", "0000003"].map(|n| unit_id(&ts, n));
    let now = || all.map(|u| model_of(&ts, u));
    assert_eq!(now(), [Some(black), None, None]);
    let h = ts.pc_office("박시험");
    let r = name(&h, all[1], &json!({ "model_id": grey }));
    assert_eq!((r.status, now()), (200, [Some(black), Some(grey), Some(grey)]), "{}", r.code());
    assert_eq!(differs(&h, &batch), json!([all[0]]));
}

/// 이름이 없는 폰이면 비워 둬요. 먼저 이름을 붙인 폰이 옆 상자의 바코드를 달고 온 것일 수도 있어서, 남은 폰 하나에 이름을 붙이며 바코드를 옮기면 코드가 같은 폰은 같이 붙어요.
/// 코드를 못 읽은 폰에 이름을 붙일 때는 안 따라가요.
#[test]
fn a_nameless_phone_with_another_code_stays_blank_until_its_own_kind_is_named() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let h = ts.pc_office("박시험");
    let (mine, theirs) = (json!("SMA175AK"), json!("SMA175AA"));
    let codes = [mine, theirs.clone(), theirs, Value::Null];
    let numbers = ["0000001", "0000002", "0000003", "0000004"];
    let units = numbers.iter().zip(codes).map(|(n, code)| shot(n, code)).collect();
    let batch = pc_batch(&ts, &h, false, units);
    let all = numbers.map(|n| unit_id(&ts, n));
    let [one, two, three, four] = all;
    let now = || all.map(|u| model_of(&ts, u));
    let named = |unit: i64, said: Value| {
        let r = name(&h, unit, &said);
        assert_eq!(r.status, 200, "{said}: {}", r.code());
        r.json()["applied_unit_ids"].clone()
    };
    for unit in [one, four] {
        assert_eq!(named(unit, json!({ "model_id": black })), json!([one, four]));
    }
    assert_eq!(now(), [Some(black), None, None, Some(black)]);
    let view = h.get(&format!("/pc/api/batches/{batch}")).json();
    assert_eq!(view["to_name"], json!([[two, three]]), "코드도 바코드도 같은 두 대는 한 번에 붙어요");
    assert_eq!(named(two, json!({ "model_id": grey, "gtin": "move" })), json!([two, three, four]));
    assert_eq!(now(), [Some(black), Some(grey), Some(grey), Some(grey)]);
    assert_eq!(differs(&h, &batch), json!([one]));
}

/// 앱이 제 라벨에서 다른 색을 읽은 폰도 안 따라가요(부품 번호는 못 읽었어요). 색을 못 읽은 폰은 따라가요.
#[test]
fn a_colour_read_from_the_label_keeps_the_phone_from_the_barcode() {
    let ts = TestServer::start();
    let model = |colour: &str| seed::model(&ts, "UIP17PR-256", colour, Some("256G"), Some("아이폰 17 프로"));
    let (silver, blue) = (model("실버"), model("딥블루"));
    let phone = |number: &str, colour: Option<&str>| {
        let mut unit = boxed(number, Value::Null);
        unit["brand"] = json!("apple");
        if let Some(colour) = colour {
            unit["app_model"] = json!({ "model": "아이폰 17 Pro", "colour": colour, "capacity": "256GB" });
        }
        unit
    };
    let numbers = ["GPTEST0001", "GPTEST0002", "GPTEST0003", "GPTEST0004"];
    let colours = [Some("실버"), Some("딥블루"), None, Some("")];
    let units = numbers.iter().zip(colours).map(|(n, colour)| phone(n, colour)).collect();
    let batch = ts.app_batch("김시험", "0420", units);
    let all = numbers.map(|n| unit_id(&ts, n));
    let now = || all.map(|u| model_of(&ts, u));
    let h = ts.pc_office("박시험");
    assert_eq!(name(&h, all[0], &json!({ "model_id": silver })).status, 200);
    assert_eq!(now(), [Some(silver), None, Some(silver), Some(silver)]);
    let r = name(&h, all[1], &json!({ "model_id": blue, "gtin": "move" }));
    assert_eq!((r.status, now()), (200, [Some(silver), Some(blue), Some(blue), Some(blue)]), "{}", r.code());
    assert_eq!(differs(&h, &batch), json!([all[0]]));
}

/// 먼저 붙인 이름이 틀려서 안 따라간 폰도, 앱이 제 라벨에서 읽은 이름대로 바로잡으면 같이 붙어요.
#[test]
fn a_phone_left_by_a_wrong_name_follows_the_right_one() {
    let ts = TestServer::start();
    let model = |colour: &str| seed::model(&ts, "UIP17PR-256", colour, Some("256G"), Some("아이폰 17 프로"));
    let (silver, blue) = (model("실버"), model("딥블루"));
    let mut units = ["GPTEST0001", "GPTEST0002", "GPTEST0003"].map(|n| boxed(n, Value::Null));
    for unit in &mut units {
        unit["brand"] = json!("apple");
    }
    units[0]["app_model"] = json!({ "model": "아이폰 17 Pro", "colour": "실버", "capacity": "256GB" });
    units[1]["app_model"] = json!({ "model": "iPhone 17 Pro", "colour": "Silver", "capacity": "256GB" });
    ts.app_batch("김시험", "0420", units.to_vec());
    let all = ["GPTEST0001", "GPTEST0002", "GPTEST0003"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let r = name(&h, all[0], &json!({ "model_id": blue }));
    assert_eq!(r.json()["applied_unit_ids"], json!([all[0], all[2]]));
    let r = name(&h, all[0], &json!({ "model_id": silver, "gtin": "move" }));
    assert_eq!((&r.json()["applied_unit_ids"], unsure(&ts)), (&json!(all), 0));
}

/// 두 색이 같이 쓰는 코드도 있어서, 코드가 같아도 앱이 제 라벨에서 다른 색을 읽었으면 다른 상품이에요: 몇 번을 눌러도 안 따라가요.
#[test]
fn a_code_shared_by_two_colours_does_not_make_them_one_product() {
    let ts = TestServer::start();
    let model = |colour: &str| seed::model(&ts, "SM-S931N_256G", colour, Some("256GB"), Some("갤럭시 S25"));
    let (black, navy) = (model("블랙"), model("네이비"));
    let units = [("0000001", "블랙"), ("0000002", "네이비")].map(|(number, colour)| {
        let mut unit = boxed(number, json!("SMS931NB"));
        unit["app_model"] = json!({ "model": "갤럭시 S25", "colour": colour, "capacity": "256GB" });
        unit
    });
    let batch = ts.app_batch("김시험", "0420", units.to_vec());
    let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let now = || [one, two].map(|u| model_of(&ts, u));
    let h = ts.pc_office("박시험");
    for _ in 0..2 {
        assert_eq!(name(&h, one, &json!({ "model_id": black })).status, 200);
        assert_eq!(now(), [Some(black), None]);
    }
    for _ in 0..2 {
        assert_eq!(name(&h, two, &json!({ "model_id": navy, "gtin": "move" })).status, 200);
        assert_eq!((now(), differs(&h, &batch)), ([Some(black), Some(navy)], json!([one])));
    }
}

/// [이 폰만 이름 붙이기]로 답한 폰은 그 바코드가 제 모델로 돌아와도 답한 그대로예요: 그 바코드는 옆 상자의 것이라고 했어요.
#[test]
fn an_answer_for_one_phone_outlives_the_barcode_coming_back() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let renamed = seed::model(&ts, "SM-A175N_128G-NEW", "블랙", Some("128GB"), Some("갤럭시 A17"));
    let units = vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), boxed("0000002", Value::Null)];
    ts.app_batch("김시험", "0420", units);
    let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    for (unit, model, gtin) in [
        (one, black, "move"),
        (two, grey, "move"),
        (one, black, "leave"),
        (two, black, "move"),
        (two, renamed, "move"),
    ] {
        let r = name(&h, unit, &json!({ "model_id": model, "gtin": gtin, "rebind": true }));
        assert_eq!(r.status, 200, "{}", r.code());
    }
    assert_eq!([one, two].map(|u| model_of(&ts, u)), [Some(black), Some(renamed)]);
    assert_eq!([one, two].map(|u| doubted(&ts, u)), [true, false]);
}

/// 정말 같은 상자들은 지금처럼 한 번에 다 따라와요. 라벨은 글씨를 읽은 것이라, 못 읽었거나 색 · 용량 자리가 아닌 글자가 다르게 읽힌 것은 다른 상품이라고 하지 않아요.
#[test]
fn boxes_of_one_product_still_follow_at_once() {
    let labels = ["SM-A175NZAA", "SM-A175SZAA", "SM-A175N", "SM-A175NZAAKOC", "SM-A175NZ블", ""];
    let codes = [json!("SMA175AA"), Value::Null];
    for picked in [0, 3, 6, 9] {
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        seed::model_key(&ts, "gtin", GTIN, black);
        let mut units = Vec::new();
        for label in &labels {
            for code in &codes {
                let mut unit = boxed(&format!("{:07}", units.len() + 1), code.clone());
                unit["label_key"] = json!(Some(label).filter(|label| !label.is_empty()));
                units.push(unit);
            }
        }
        let count = units.len();
        ts.app_batch("김시험", "0420", units);
        let all: Vec<i64> = (1..=count).map(|n| unit_id(&ts, &format!("{n:07}"))).collect();
        let r = name(&ts.pc_office("박시험"), all[picked], &json!({ "model_id": grey, "gtin": "move" }));
        assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!(all)), "{picked}: {}", r.code());
        assert_eq!(unsure(&ts), 0, "{picked}");
    }
}

/// 아이폰의 부품 번호는 글씨를 읽은 것이라 한 글자가 다르게 읽히기도 해요(8을 B로). 앱이 두 라벨에서 읽은 이름 · 색 · 용량이 모두 같으면 그것만으로 다른 상품이라고 하지 않고 같이
/// 따라와요. 그 가운데 하나라도 못 읽었거나 다르면 부품 번호대로 안 따라가요.
#[test]
fn a_misread_part_number_does_not_split_phones_that_read_the_same() {
    let phone = |n: usize, label: &str, read: [&str; 3]| {
        let mut unit = boxed(&format!("GPTEST000{n}"), Value::Null);
        unit["brand"] = json!("apple");
        unit["label_key"] = json!(label);
        unit["app_model"] = json!({ "model": read[0], "colour": read[1], "capacity": read[2] });
        unit
    };
    let whole = ["아이폰 17 Pro", "실버", "256GB"];
    let blank = ["아이폰 17 Pro", "", "256GB"];
    for (others, odd, picked, follow) in [
        (whole, whole, 1, true),
        (whole, whole, 3, true),
        (blank, blank, 1, false),
        (whole, blank, 1, false),
        (whole, ["아이폰 17 Pro", "실버", ""], 1, false),
        (whole, ["아이폰 17 Pro", "실버", "512GB"], 1, false),
        (whole, ["아이폰 17 Pro", "딥블루", "256GB"], 1, false),
    ] {
        let what = format!("{others:?} {odd:?} {picked}");
        let ts = TestServer::start();
        let model = |colour: &str| seed::model(&ts, "UIP17PR-256", colour, Some("256G"), Some("아이폰 17 프로"));
        let (silver, blue) = (model("실버"), model("딥블루"));
        let units = (1..=4).map(|n| match n {
            3 => phone(n, "MGBJ4KH/A", odd),
            _ => phone(n, "MG8J4KH/A", others),
        });
        ts.app_batch("김시험", "0420", units.collect());
        let all: Vec<i64> = (1..=4).map(|n| unit_id(&ts, &format!("GPTEST000{n}"))).collect();
        let apart: Vec<i64> = all.iter().copied().filter(|unit| *unit != all[2]).collect();
        let h = ts.pc_office("박시험");
        // 처음 이름이 틀렸어도 바로잡을 때 다 같이 와요
        for model in [blue, silver] {
            let said = json!({ "model_id": model, "gtin": "move", "rebind": true });
            let r = name(&h, all[picked - 1], &said);
            let applied = if follow { &all } else { &apart };
            assert_eq!(r.json()["applied_unit_ids"], json!(applied), "{what}: {}", r.code());
        }
        assert_eq!((unsure(&ts), model_of(&ts, all[2])), if follow { (0, Some(silver)) } else { (1, None) }, "{what}");
    }

    // 따로 틀리게 붙여서 배운 그 부품 번호도 바로잡을 때 같이 잊어요: 남으면 다음에 온 폰이 도로 그 색이 돼요
    let ts = TestServer::start();
    let model = |colour: &str| seed::model(&ts, "UIP17PR-256", colour, Some("256G"), Some("아이폰 17 프로"));
    let (silver, blue) = (model("실버"), model("딥블루"));
    ts.app_batch("김시험", "0420", vec![phone(1, "MG8J4KH/A", whole)]);
    ts.app_batch("이시험", "1357", vec![phone(2, "MGBJ4KH/A", whole)]);
    let [one, two] = ["GPTEST0001", "GPTEST0002"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    for (unit, model) in [(one, blue), (two, blue), (one, silver)] {
        let r = name(&h, unit, &json!({ "model_id": model, "gtin": "move", "rebind": true }));
        assert_eq!(r.status, 200, "{}", r.code());
    }
    assert_eq!(key_model(&ts, "label_key", "MGBJ4KH/A"), None);
    assert_eq!((model_of(&ts, two), doubted(&ts, two)), (Some(blue), true));
}

/// 앱이 이름을 잘못 읽은 폰에서 라벨을 배웠어요. 다음에 온 폰은 앱이 제 라벨에서 읽은 이름과 상품 바코드가 같은 말을 하면 그 모델이에요: 틀린 것은 그 라벨의 기억이에요.
#[test]
fn a_label_learned_from_a_misread_name_loses_to_the_barcode() {
    let ts = TestServer::start();
    let model = |name: &str, pet: &str| seed::model(&ts, name, "실버", Some("256G"), Some(pet));
    let (base, pro) = (model("UIP17-256", "아이폰 17"), model("UIP17PR-256", "아이폰 17 프로"));
    let phone = |number: &str, read: Option<&str>| {
        let mut unit = boxed(number, Value::Null);
        unit["brand"] = json!("apple");
        if let Some(read) = read {
            unit["label_key"] = json!("MZ001KH/A");
            unit["app_model"] = json!({ "model": read, "colour": "실버", "capacity": "256GB" });
        }
        unit
    };
    ts.app_batch("김시험", "0420", vec![phone("GPTEST0001", Some("아이폰 17")), phone("GPTEST0002", None)]);
    let h = ts.pc_office("박시험");
    let [one, two] = ["GPTEST0001", "GPTEST0002"].map(|n| unit_id(&ts, n));
    assert_eq!(name(&h, one, &json!({ "model_id": base })).status, 200);
    assert_eq!(name(&h, two, &json!({ "model_id": pro, "gtin": "move" })).status, 200);
    let known = [("label_key", "MZ001KH/A"), ("gtin", GTIN)].map(|(kind, key)| key_model(&ts, kind, key));
    assert_eq!(known, [Some(base), Some(pro)]);
    let told = |who: &str, pin: &str, read: &str| {
        let v = app_check(&ts, who, pin, phone("GPTEST0003", Some(read)));
        v["units"][0]["model"]["model_name"].clone()
    };
    assert_eq!(told("이시험", "1357", "아이폰 17 Pro"), "UIP17PR-256");
    // 바코드도 읽은 이름과 다르면 어느 쪽이 맞는지 몰라서 전처럼 제 라벨이에요
    assert_eq!(told("박시험", "735190", "아이폰 16"), "UIP17-256");
}

/// 상품 바코드는 같은데 안 바꾼 폰이 있으면 몇 대인지 말해요. [확인]한 재고에는 표시가 없어서, 말하지 않으면 틀린 이름이 남은 줄 몰라요. 다른 묶음의 폰도 세고, 사람이 답한
/// 폰과 바코드가 옆 상자의 것이 틀림없는 폰은 안 세요.
#[test]
fn naming_tells_how_many_phones_of_the_barcode_were_kept() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let renamed = seed::model(&ts, "SM-A175N_128G-NEW", "그레이", Some("128GB"), Some("갤럭시 A17"));
    let s26 = seed::model(&ts, "SM-S942N_256G", "화이트", None, None);
    let bare = |number: &str| boxed(number, Value::Null);
    let own = labelled("0000001", "SMA175AA", "SM-A175NZAA");
    let first = ts.app_batch("김시험", "0420", vec![own, bare("0000002"), bare("0000003")]);
    let units = vec![bare("0000004"), bare("0000005"), boxed("0000006", json!("SMS942NB"))];
    ts.app_batch("이시험", "1357", units);
    let [one, two, three, four, five, six] =
        ["0000001", "0000002", "0000003", "0000004", "0000005", "0000006"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let kept = |unit: i64, said: Value| {
        let r = name(&h, unit, &said);
        assert_eq!(r.status, 200, "{said}: {}", r.code());
        r.json().get("gtin_kept").cloned()
    };
    // 셋 다 그레이인데 블랙으로 잘못 붙이고 [확인]했어요
    assert_eq!(kept(one, json!({ "model_id": black })), None);
    confirm(&ts, &first);
    assert_eq!(kept(four, json!({ "model_id": black })), None);
    assert_eq!(kept(six, json!({ "model_id": s26, "gtin": "leave" })), None);
    assert_eq!(kept(five, json!({ "model_id": black, "gtin": "leave" })), None);
    assert_eq!(kept(two, json!({ "model_id": grey, "gtin": "move" })), Some(json!(2)));
    let named = |units: &[i64]| units.iter().map(|u| model_of(&ts, *u)).collect::<Vec<_>>();
    assert_eq!(named(&[one, two, three, four]), [black, grey, grey, black].map(Some));
    // 폰클 이름만 다른 같은 폰은 안 바꾼 것이 아니에요
    assert_eq!(kept(two, json!({ "model_id": renamed })), Some(json!(2)));
    assert_eq!(kept(four, json!({ "model_id": grey, "gtin": "move" })), Some(json!(1)));
    assert_eq!(kept(one, json!({ "model_id": grey, "rebind": true })), None);
}

/// 라벨이 서로 다른 상품이라고 하면 옆 상자의 바코드가 붙어 온 것이 틀림없어요: 그 바코드를 옮겨도 먼저 온 폰의 라벨과 코드는 안 잊어요.
#[test]
fn moving_a_barcode_keeps_the_label_of_another_colour() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let theirs = labelled("0000002", "SMA175AA", "SM-A175NZAA");
    let batch = ts.app_batch("김시험", "0420", vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), theirs]);
    let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    assert_eq!(name(&h, one, &json!({ "model_id": black })).json()["applied_unit_ids"], json!([one]));
    let r = name(&h, two, &json!({ "model_id": grey, "gtin": "move" }));
    assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!([two])), "{}", r.code());
    let taught = [("label_key", "SM-A175NZKA"), ("code", "SMA175AK")].map(|(kind, key)| key_model(&ts, kind, key));
    assert_eq!((taught, unsure(&ts)), ([Some(black); 2], 0));
    assert_eq!(differs(&h, &batch), json!([one]));
}

/// [입고하기]에서 고른 모델로 상품 바코드를 배울 때도 같아요: 그 모델로 돌아온 폰은 의심이 풀리고, 코드가 다른 폰은 뒤에 코드를 못 읽은 폰에 이름을 붙여도 안 따라가요.
#[test]
fn a_barcode_learned_at_intake_frees_and_leaves_phones_too() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let h = ts.pc_office("박시험");
    let picked = |number: &str, code: Value, model: i64| {
        let mut unit = shot(number, code);
        unit["model_id"] = json!(model);
        unit["picked"] = json!(true);
        unit
    };
    let forget = || {
        let gtin = json!({ "kind": "gtin", "key": GTIN });
        assert_eq!(h.post("/pc/api/model-keys/forget", &gtin).status, 200);
    };
    let units = vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), boxed("0000002", Value::Null)];
    ts.app_batch("이시험", "1357", units);
    for (number, model) in [("0000001", black), ("0000002", grey)] {
        let r = name(&h, unit_id(&ts, number), &json!({ "model_id": model, "gtin": "move" }));
        assert_eq!(r.status, 200, "{}", r.code());
    }
    assert_eq!(unsure(&ts), 1);
    forget();
    pc_batch(&ts, &h, false, vec![picked("0000003", Value::Null, black)]);
    assert_eq!((unsure(&ts), key_model(&ts, "label_key", "SM-A175NZKA")), (0, Some(black)));

    let forget_code = json!({ "kind": "code", "key": "SMA175AK" });
    assert_eq!(h.post("/pc/api/model-keys/forget", &forget_code).status, 200);
    forget();
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let units = vec![picked("0000004", json!("SMA175AK"), black), shot("0000005", Value::Null)];
    pc_batch(&ts, &staff, true, units);
    pc_batch(&ts, &h, false, vec![picked("0000006", json!("SMA175AA"), grey)]);
    let [four, five] = ["0000004", "0000005"].map(|n| unit_id(&ts, n));
    let r = name(&h, five, &json!({ "model_id": grey }));
    assert_eq!((r.status, &r.json()["applied_unit_ids"]), (200, &json!([five])), "{}", r.code());
    assert_eq!(model_of(&ts, four), Some(black));
}

/// 반려한 폰은 되돌린 바코드로도 제 라벨을 다시 가르치지 못해요.
#[test]
fn a_rejected_phone_does_not_bring_its_label_back() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let units = vec![labelled("0000001", "SMA175AK", "SM-A175NZKA"), boxed("0000002", Value::Null)];
    let batch = ts.app_batch("김시험", "0420", units);
    ts.app_batch("이시험", "1357", vec![boxed("0000003", Value::Null)]);
    let h = ts.pc_office("박시험");
    for (number, model) in [("0000001", black), ("0000002", grey), ("0000003", black)] {
        if number == "0000003" {
            let r = h.post(&format!("/pc/api/batches/{batch}/reject"), &json!({ "reason": "잘못 온 목록" }));
            assert_eq!(r.status, 200, "{}", r.code());
        }
        let r = name(&h, unit_id(&ts, number), &json!({ "model_id": model, "gtin": "move" }));
        assert_eq!(r.status, 200, "{}", r.code());
    }
    assert_eq!(key_model(&ts, "label_key", "SM-A175NZKA"), None);
}

/// 라벨은 못 읽고 코드만 있는 폰도 같아요: 바코드를 옮기며 그 코드를 잊은 뒤에 이름을 또 붙여도 안 따라가요.
#[test]
fn a_phone_with_only_a_code_is_left_by_a_moved_barcode() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let mut by_label = boxed("0000001", Value::Null);
    by_label["label_key"] = json!("SM-A175NZKA");
    let mut by_code = boxed("0000003", json!("SMA175AK"));
    by_code["code_one_colour"] = json!(true);
    let both = labelled("0000004", "SMA175AK", "SM-A175NZKA");
    let units = vec![by_label, boxed("0000002", Value::Null), by_code, both];
    let batch = ts.app_batch("김시험", "0420", units);
    let all = ["0000001", "0000002", "0000003", "0000004"].map(|n| unit_id(&ts, n));
    let [label, bare, code, both] = all;
    let h = ts.pc_office("박시험");
    assert_eq!(name(&h, both, &json!({ "model_id": black })).json()["applied_unit_ids"], json!(all));
    for said in [json!({ "model_id": grey, "gtin": "move" }), json!({ "model_id": grey })] {
        assert_eq!(name(&h, bare, &said).json()["applied_unit_ids"], json!([bare]), "{said}");
        let now = all.map(|u| model_of(&ts, u));
        assert_eq!(now, [black, grey, black, black].map(Some), "{said}");
    }
    assert_eq!(differs(&h, &batch), json!([label, code, both]));
}

/// 반려한 묶음이 가르친 코드를 잊을 때도 같아요: 그 코드 덕분에 옆 상자의 바코드를 안 따라가던 다른 묶음의 폰은 그 뒤에도 그대로예요.
#[test]
fn rejecting_a_batch_does_not_hand_a_phone_to_its_barcode() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    seed::model_key(&ts, "gtin", GTIN, grey);
    seed::model_key(&ts, "code", "SMA175AK", grey);
    let h = ts.pc_office("박시험");
    let taught = pc_batch(&ts, &h, false, vec![shot("0000001", json!("SMA175AK"))]);
    let r = name(&h, unit_id(&ts, "0000001"), &json!({ "model_id": black, "gtin": "move" }));
    assert_eq!((r.status, key_model(&ts, "code", "SMA175AK")), (200, Some(black)), "{}", r.code());

    let mut coded = boxed("0000002", json!("SMA175AK"));
    coded["code_one_colour"] = json!(true);
    let mut units = vec![coded, boxed("0000003", Value::Null)];
    for unit in &mut units {
        unit["gtin"] = json!("8800000000039");
    }
    ts.app_batch("김시험", "0420", units);
    let [one, two] = ["0000002", "0000003"].map(|n| unit_id(&ts, n));
    let now = || [one, two].map(|u| model_of(&ts, u));
    assert_eq!(now(), [Some(black), None]);
    assert_eq!(name(&h, two, &json!({ "model_id": grey })).status, 200);
    assert_eq!((now(), doubted(&ts, one)), ([Some(black), Some(grey)], false));

    let r = h.post(&format!("/pc/api/batches/{taught}/reject"), &json!({ "reason": "잘못 온 목록" }));
    assert_eq!((r.status, key_model(&ts, "code", "SMA175AK")), (200, None), "{}", r.code());
    assert_eq!(name(&h, two, &json!({ "model_id": grey })).json()["applied_unit_ids"], json!([two]));
    assert_eq!(now(), [Some(black), Some(grey)]);
}

/// 라벨의 기억만 잊었고 코드가 아직 그 폰을 지켜 주면 상품 바코드를 의심으로 남기지 않아요.
#[test]
fn a_phone_still_known_by_its_code_is_not_doubted() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    for (kind, key) in [("gtin", GTIN), ("label_key", "SM-A175NZKA"), ("code", "SMA175AK")] {
        seed::model_key(&ts, kind, key, black);
    }
    ts.app_batch("김시험", "0420", vec![labelled("0000001", "SMA175AK", "SM-A175NZKA")]);
    seed::model_key(&ts, "gtin", GTIN, grey);
    let label = json!({ "kind": "label_key", "key": "SM-A175NZKA" });
    assert_eq!(ts.pc_office("박시험").post("/pc/api/model-keys/forget", &label).status, 200);
    let one = unit_id(&ts, "0000001");
    assert_eq!((model_of(&ts, one), doubted(&ts, one)), (Some(black), false));
}

/// 라벨이 같은 두 대 가운데 한 대에만 [이 폰만 이름 붙이기]라고 답했어요. 다른 한 대의 표시는 남아요.
#[test]
fn answering_for_one_phone_keeps_the_mark_of_its_twin() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let own = |number: &str| labelled(number, "SMA175AK", "SM-A175NZKA");
    let units = vec![own("0000001"), own("0000002"), boxed("0000003", Value::Null)];
    let batch = ts.app_batch("김시험", "0420", units);
    let [one, two, bare] = ["0000001", "0000002", "0000003"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    assert_eq!(name(&h, one, &json!({ "model_id": black })).status, 200);
    assert_eq!(name(&h, bare, &json!({ "model_id": grey, "gtin": "move" })).status, 200);
    assert_eq!(differs(&h, &batch), json!([one, two]));
    assert_eq!(name(&h, one, &json!({ "model_id": black, "gtin": "leave" })).status, 200);
    assert_eq!(differs(&h, &batch), json!([two]));
}

/// 앱이 제 라벨에서 이름을 읽은 폰과 못 읽은 폰은 바코드와 모델이 같아도 따로 봐요: 읽은 이름이 맞다고 하는 폰만 표시가 없어요.
#[test]
fn the_mark_looks_at_the_name_read_from_each_label() {
    let ts = TestServer::start();
    let model = |name: &str, pet: &str| seed::model(&ts, name, "실버", Some("256G"), Some(pet));
    let (base, pro) = (model("UIP17-256", "아이폰 17"), model("UIP17PR-256", "아이폰 17 프로"));
    let mut units = ["GPTEST0001", "GPTEST0002"].map(|n| boxed(n, Value::Null));
    for unit in &mut units {
        unit["brand"] = json!("apple");
    }
    units[0]["app_model"] = json!({ "model": "아이폰 17 Pro", "colour": "실버", "capacity": "256GB" });
    let batch = ts.app_batch("김시험", "0420", units.to_vec());
    let both = ["GPTEST0001", "GPTEST0002"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let r = name(&h, both[0], &json!({ "model_id": pro }));
    assert_eq!((&r.json()["applied_unit_ids"], differs(&h, &batch)), (&json!(both), json!([])));
    let gtin = json!({ "kind": "gtin", "key": GTIN, "model_id": base, "rebind": true });
    assert_eq!(h.post("/pc/api/model-keys", &gtin).status, 200);
    assert_eq!(differs(&h, &batch), json!([both[1]]));
}

/// 옆 상자의 바코드를 달고 와서 먼저 이름이 붙은 폰이 있었어요. 그 바코드를 제 기종으로 옮겨도, 그 폰에서 배운 제 라벨과 코드는 그대로예요.
#[test]
fn moving_a_barcode_keeps_the_label_of_another_galaxy() {
    let ts = TestServer::start();
    let (grey, _) = models(&ts);
    let s26 = seed::model(&ts, "SM-S942N_256G", "화이트", None, None);
    ts.app_batch("김시험", "0420", vec![labelled("0000001", "SMS942NW", "SM-S942NZWE")]);
    let h = ts.pc_office("박시험");
    assert_eq!(name(&h, unit_id(&ts, "0000001"), &json!({ "model_id": s26 })).status, 200);
    let known = |kind: &str, key: &str| key_model(&ts, kind, key);
    assert_eq!((known("gtin", GTIN), known("label_key", "SM-S942NZWE")), (Some(s26), Some(s26)));
    ts.app_batch("이시험", "1357", vec![boxed("0000002", json!("SMA175AA"))]);
    let r = name(&h, unit_id(&ts, "0000002"), &json!({ "model_id": grey, "gtin": "move" }));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(known("gtin", GTIN), Some(grey));
    assert_eq!((known("label_key", "SM-S942NZWE"), known("code", "SMS942NW")), (Some(s26), Some(s26)));
    assert_eq!(known("code", "SMA175AA"), None, "한 색뿐인지 모르는 코드는 새로 배우지 않아요");
}

/// 폰이 들어온 뒤에 서버가 알게 된 상품 바코드도 같은 물음이에요. 이 폰만 붙이면 제 코드만 배우고, 같은 코드의 폰도 그 바코드는 의심으로 남아요.
#[test]
fn a_barcode_known_after_the_phones_came_is_asked_the_same_way() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let s26 = seed::model(&ts, "SM-S942N_256G", "화이트", None, None);
    let mut units = ["0000001", "0000002"].map(|n| boxed(n, json!("SMA175AK")));
    for unit in &mut units {
        unit["code_one_colour"] = json!(true);
    }
    ts.app_batch("김시험", "0420", units.to_vec());
    let [one, two] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    assert!(!doubted(&ts, one));
    seed::model_key(&ts, "gtin", GTIN, s26);
    seed::batch(&ts, "창동", "stock", &[("samsung", "0000009", Some(black))], "2026-12-01");
    let h = ts.pc_office("박시험");
    let v = hints(&h, one);
    let told = v["candidates"].as_array().unwrap().iter();
    let told: Vec<_> = told.map(|m| &m["model_id"]).collect();
    assert_eq!(told, [&json!(black), &json!(grey)], "상자에 적힌 기종의 모델만, 최근 것부터 권해요");
    let r = name(&h, one, &json!({ "model_id": black }));
    assert_eq!((r.status, &r.json()["error"]["gtin_only"]), (409, &json!(true)));
    let v = name(&h, one, &json!({ "model_id": black, "gtin": "leave" })).json();
    assert_eq!(v["applied_unit_ids"], json!([one, two]));
    assert_eq!(v["saved_keys"], json!([{ "kind": "code", "key": "SMA175AK" }]));
    assert!(doubted(&ts, one) && doubted(&ts, two));
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(s26));
}

/// 색만 다른 모델을 고르면 상품 바코드가 옆 상자의 것인지, 이 이름이 틀렸는지 상자만 봐서는 몰라요. 그래서 [이 폰만 이름 붙이기]는 글자 그대로 이
/// 폰만이에요: 맞게 붙어 있던 폰도(확인이 끝난 재고도), 이름 없는 폰도, 다음에 오는 폰도 그대로이고, 한 대만 다르게 둘 수 있어요.
#[test]
fn naming_only_this_phone_changes_nothing_else() {
    for (own, confirmed) in [("code", false), ("code", true), ("label_key", false), ("label_key", true)] {
        let ts = TestServer::start();
        let (grey, black) = models(&ts);
        let blue = seed::model(&ts, "SM-A175N_128G", "라이트 블루", Some("128GB"), Some("갤럭시 A17"));
        seed::model_key(&ts, "gtin", GTIN, grey);
        let phone = |number: &str| {
            let mut unit = boxed(number, json!("SMA175AA"));
            match own {
                "code" => unit["code_one_colour"] = json!(true),
                _ => unit["label_key"] = json!("SM-A175NZAA"),
            }
            unit
        };
        let key = if own == "code" { "SMA175AA" } else { "SM-A175NZAA" };
        let mut units = vec![phone("0000001"), phone("0000002"), phone("0000003")];
        if !confirmed {
            // 상품 바코드를 못 읽어서 아직 이름이 없어요
            let mut bare = phone("0000004");
            bare["gtin"] = Value::Null;
            units.push(bare);
        }
        let batch = ts.app_batch("김시험", "0420", units);
        let h = ts.pc_office("박시험");
        if confirmed {
            let r = h.post(&format!("/pc/api/batches/{batch}/confirm"), &json!({}));
            assert_eq!(r.status, 200, "{}", r.code());
        }
        let all = ["0000001", "0000002", "0000003"].map(|n| unit_id(&ts, n));
        let [one, two, _] = all;
        let now = || all.map(|u| model_of(&ts, u));
        let bare = || (!confirmed).then(|| model_of(&ts, unit_id(&ts, "0000004"))).flatten();
        let what = format!("{own}, 확인 {confirmed}");
        assert_eq!(now(), [Some(grey); 3], "{what}");

        let r = name(&h, one, &json!({ "model_id": black }));
        assert_eq!((r.status, &r.json()["error"]["gtin_only"]), (409, &json!(true)), "{what}");
        let v = name(&h, one, &json!({ "model_id": black, "gtin": "leave" })).json();
        assert_eq!((&v["applied_unit_ids"], &v["saved_keys"]), (&json!([one]), &json!([])), "{what}");
        assert_eq!((now(), bare()), ([Some(black), Some(grey), Some(grey)], None), "{what}");
        assert_eq!((key_model(&ts, "gtin", GTIN), key_model(&ts, own, key)), (Some(grey), None), "{what}");
        assert!(doubted(&ts, one), "{what}");
        let next = app_check(&ts, "이시험", "1357", phone("0000009"));
        assert_eq!(next["units"][0]["model"]["colour"], "그레이", "{what}");

        // 한 번 따로 붙였으면 그 폰의 이름을 또 바꿔도 그 폰만이에요
        let v = name(&h, one, &json!({ "model_id": blue })).json();
        assert_eq!((&v["applied_unit_ids"], &v["saved_keys"]), (&json!([one]), &json!([])), "{what}");
        assert_eq!((now(), key_model(&ts, own, key)), ([Some(blue), Some(grey), Some(grey)], None), "{what}");
        // 다른 폰의 이름을 붙이며 그 코드 · 라벨을 배워도 따로 둔 폰은 안 따라가요
        assert_eq!(name(&h, two, &json!({ "model_id": grey })).status, 200, "{what}");
        assert_eq!((now(), key_model(&ts, own, key)), ([Some(blue), Some(grey), Some(grey)], Some(grey)), "{what}");
        // 그 바코드의 모델로 되돌리면 다시 한 무리예요: 바코드까지 바꿀 때 같이 바뀌어요
        assert_eq!(name(&h, one, &json!({ "model_id": grey })).status, 200, "{what}");
        assert!(!doubted(&ts, one), "{what}");
        let r = name(&h, two, &json!({ "model_id": black, "rebind": true }));
        assert_eq!((r.status, now()), (200, [Some(black); 3]), "{what}");
    }
}

/// 고른 모델이 상품 바코드의 모델과 다른 기종이면 그 바코드는 옆 상자의 것이라, [이 폰만 이름 붙이기]여도 제 코드는 배우고 이름 없는 같은 폰도 같이
/// 붙어요. 이미 이름이 있는 폰은 그때도 안 바꿔요.
#[test]
fn naming_only_this_phone_leaves_named_phones_of_the_same_code() {
    let ts = TestServer::start();
    let (grey, black) = models(&ts);
    let s26 = seed::model(&ts, "SM-S942N_256G", "화이트", None, None);
    seed::model_key(&ts, "gtin", GTIN, s26);
    let units = ["0000001", "0000002", "0000003"].map(|n| {
        let mut unit = boxed(n, json!("SMA175AK"));
        unit["code_one_colour"] = json!(true);
        unit
    });
    ts.app_batch("김시험", "0420", units.to_vec());
    seed::set_unit(&ts, "0000002", &format!("model_id = {grey}"));
    let [one, two, three] = ["0000001", "0000002", "0000003"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let v = name(&h, one, &json!({ "model_id": black, "gtin": "leave" })).json();
    assert_eq!(v["applied_unit_ids"], json!([one, three]));
    assert_eq!(v["saved_keys"], json!([{ "kind": "code", "key": "SMA175AK" }]));
    assert_eq!([one, two, three].map(|u| model_of(&ts, u)), [Some(black), Some(grey), Some(black)]);
}

/// 상품 바코드가 같아도 상자에 적힌 기종이 다르면 이름은 따로 붙어요. '이름 붙일 것'의 가짓수도 처음부터 그래요.
#[test]
fn phones_of_different_galaxies_are_counted_apart() {
    let ts = TestServer::start();
    let units = vec![
        boxed("0000001", Value::Null),
        boxed("0000002", json!("SMS942NB")),
        boxed("0000003", json!("SMA175AA")),
        boxed("0000004", json!("SMA175AA")),
        boxed("0000005", json!("CT85M")),
    ];
    let batch = ts.app_batch("김시험", "0420", units);
    let ids = |numbers: &[&str]| -> Vec<i64> { numbers.iter().map(|n| unit_id(&ts, n)).collect() };
    let view = ts.pc_office("박시험").get(&format!("/pc/api/batches/{batch}")).json();
    // 기종을 모르는 폰은 먼저 온 기종을 따라가요
    let want = [ids(&["0000001", "0000002", "0000005"]), ids(&["0000003", "0000004"])];
    assert_eq!(view["to_name"], json!(want));
}

#[test]
fn key_bound_asks_first() {
    let ts = TestServer::start();
    let (m, m9) = models(&ts);
    seed::model_key(&ts, "gtin", GTIN, m9);
    ts.app_batch("김시험", "0420", vec![g("0000001")]);
    let u1 = unit_id(&ts, "0000001");
    assert_eq!(model_of(&ts, u1), Some(m9));
    let events = count(&ts, "SELECT COUNT(*) FROM events");
    let h = ts.pc_office("박시험");
    let r = name(&h, u1, &json!({"model_id": m, "rebind": false}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "key_bound");
    let e = &r.json()["error"];
    assert_eq!(e["gtin_only"], true);
    assert_eq!(
        e["message"],
        "이 상품 바코드는 지금 SM-A175N_128G 블랙으로 기억돼 있어요. 이 상자의 바코드가 맞으면 [바코드도 바꾸기], 옆 상자의 것이면 [이 폰만 이름 붙이기]를 눌러 주세요"
    );
    assert_eq!(
        e["keys"],
        json!([{"kind": "gtin", "key": GTIN, "model_id": m9}])
    );
    assert_eq!(model_of(&ts, u1), Some(m9));
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(m9));
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM events"), events);

    let r = name(&h, u1, &json!({"model_id": m, "rebind": true}));
    assert_eq!(r.status, 200);
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(m));
    assert_eq!(model_of(&ts, u1), Some(m));
    let data: String = ts.read(|c| {
        c.query_row(
            "SELECT data FROM events WHERE kind = 'model_bound'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    let data: Value = serde_json::from_str(&data).unwrap();
    assert_eq!(data["before"], m9);
    assert_eq!(data["after"], m);

    // 라벨의 제품 코드도 같은 모델에 붙어 있으면 옆 상자의 바코드가 아니에요. 둘 다 바꿀지 한 번에 물어요
    seed::model_key(&ts, "label_key", "SM-A175NZAA", m);
    ts.app_batch("이시험", "1357", vec![labelled("0000002", "SMA175AA", "SM-A175NZAA")]);
    let u2 = unit_id(&ts, "0000002");
    assert_eq!(model_of(&ts, u2), Some(m));
    let r = name(&h, u2, &json!({"model_id": m9}));
    assert_eq!((r.status, r.code().as_str()), (409, "key_bound"));
    let e = &r.json()["error"];
    assert_eq!(e["gtin_only"], Value::Null);
    assert_eq!(e["message"], "이 바코드는 지금 SM-A175N_128G 그레이예요. 바꿀까요?");
    assert_eq!(e["keys"].as_array().map(Vec::len), Some(2));
    let r = name(&h, u2, &json!({"model_id": m9, "rebind": true}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(m9));
    assert_eq!(key_model(&ts, "label_key", "SM-A175NZAA"), Some(m9));
}

#[test]
fn ieyo_follows_the_last_syllable() {
    assert_eq!(ieyo("그레이"), "예요");
    assert_eq!(ieyo("블랙"), "이에요");
    assert_eq!(ieyo("Black"), "예요");
    assert_eq!(ieyo("코발트 바이올렛"), "이에요");
    assert_eq!(ieyo(""), "예요");
}

#[test]
fn new_model_is_found_or_created() {
    let ts = TestServer::start();
    let (m, _) = models(&ts);
    ts.app_batch(
        "김시험",
        "0420",
        vec![
            body::unit_auto("0000001"),
            body::unit_auto("0000002"),
            body::unit_auto("0000003"),
        ],
    );
    let (a, b, c) = (
        unit_id(&ts, "0000001"),
        unit_id(&ts, "0000002"),
        unit_id(&ts, "0000003"),
    );
    let h = ts.pc_office("박시험");
    let new = json!({"model_name": "SM-S948N_256G", "pet_name": "갤럭시 S26", "capacity": "256GB",
                     "kind": "휴대폰", "colour": "코발트 바이올렛"});
    let names_before = count(&ts, "SELECT COUNT(*) FROM model_names");
    let r = name(&h, a, &json!({"new": new, "rebind": false}));
    assert_eq!(r.status, 200);
    let made = r.json()["model_id"].as_i64().unwrap();
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM model_names"),
        names_before + 1
    );
    let (pet, colour): (Option<String>, String) = ts.read(|conn| {
        conn.query_row(
            "SELECT n.pet_name, m.colour FROM models m JOIN model_names n
             ON n.model_name_id = m.model_name_id WHERE m.model_id = ?1",
            [made],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(pet.as_deref(), Some("갤럭시 S26"));
    assert_eq!(colour, "코발트 바이올렛");
    let whats: Vec<String> = ts.read(|conn| {
        let mut st = conn
            .prepare(
                "SELECT json_extract(data, '$.what') FROM events WHERE kind = 'settings_changed'
                 ORDER BY event_id",
            )
            .unwrap();
        st.query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    assert_eq!(whats, ["model_name", "model"]);

    let r = name(&h, b, &json!({"new": new, "rebind": false}));
    assert_eq!(r.json()["model_id"], made);
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM model_names"),
        names_before + 1
    );
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'settings_changed'"
        ),
        2
    );
    let r = name(
        &h,
        c,
        &json!({"new": {"model_name": "SM-A175N_128G", "pet_name": "다른 이름", "colour": "그레이"}}),
    );
    assert_eq!(r.json()["model_id"], m);
    let pet: Option<String> = ts.read(|conn| {
        conn.query_row(
            "SELECT pet_name FROM model_names WHERE model_name = 'SM-A175N_128G'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(pet.as_deref(), Some("갤럭시 A17"));

    let r = name(
        &h,
        a,
        &json!({"new": {"model_name": "  ", "colour": "블랙"}, "rebind": false}),
    );
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "model_name");
    let r = name(
        &h,
        a,
        &json!({"new": {"model_name": "SM-X", "colour": "가".repeat(61)}}),
    );
    assert_eq!(r.json()["error"]["field"], "colour");
    let r = name(&h, a, &json!({"model_id": 999_999_999, "rebind": false}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "model_id");
    let r = name(&h, a, &json!({"rebind": false}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "model_id");
    let r = name(&h, a, &json!({"model_id": m, "rebind": "no"}));
    assert_eq!(r.json()["error"]["field"], "rebind");

    let r = h.post(
        &format!("/pc/api/units/{c}/remove"),
        &json!({"reason": "박스 없음"}),
    );
    assert_eq!(r.status, 200);
    let r = name(&h, c, &json!({"model_id": m, "rebind": false}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    assert_eq!(name(&h, 999_999_999, &json!({"model_id": m})).status, 404);
}

#[test]
fn model_keys_endpoints() {
    let ts = TestServer::start();
    let (m, m9) = models(&ts);
    seed::model_key(&ts, "gtin", GTIN, m);
    let h = ts.pc_office("박시험");
    let r = h.get(&format!("/pc/api/models/{m}/keys"));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({"keys": [{"kind": "gtin", "key": GTIN}]}));
    assert_eq!(h.get("/pc/api/models/999999999/keys").status, 404);

    let r = h.post(
        "/pc/api/model-keys",
        &json!({"kind": "label_key", "key": "SM-A175NZAA", "model_id": m, "rebind": false}),
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json(),
        json!({"model_id": m, "saved_keys": [{"kind": "label_key", "key": "SM-A175NZAA"}]})
    );
    let (unit, batch): (Option<i64>, Option<String>) = ts.read(|c| {
        c.query_row(
            "SELECT unit_id, batch_id FROM events WHERE kind = 'model_bound'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((unit, batch), (None, None));
    assert_eq!(
        h.get(&format!("/pc/api/models/{m}/keys")).json()["keys"],
        json!([{"kind": "gtin", "key": GTIN}, {"kind": "label_key", "key": "SM-A175NZAA"}])
    );

    for (bad, field) in [
        (
            json!({"kind": "barcode", "key": "X", "model_id": m}),
            "kind",
        ),
        (json!({"kind": "gtin", "key": "123", "model_id": m}), "key"),
        (json!({"kind": "code", "key": "", "model_id": m}), "key"),
        (
            json!({"kind": "code", "key": "C".repeat(61), "model_id": m}),
            "key",
        ),
        (
            json!({"kind": "code", "key": "SMA175AA", "model_id": 999_999_999}),
            "model_id",
        ),
    ] {
        let r = h.post("/pc/api/model-keys", &bad);
        assert_eq!(r.status, 400, "{bad}");
        assert_eq!(r.json()["error"]["field"], field, "{bad}");
    }
    let r = h.post(
        "/pc/api/model-keys",
        &json!({"kind": "gtin", "key": GTIN, "model_id": m9, "rebind": false}),
    );
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "key_bound");
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(m));
    let r = h.post(
        "/pc/api/model-keys",
        &json!({"kind": "gtin", "key": GTIN, "model_id": m9, "rebind": true}),
    );
    assert_eq!(r.status, 200);
    assert_eq!(key_model(&ts, "gtin", GTIN), Some(m9));
}

#[test]
fn observations_list() {
    let ts = TestServer::start();
    let (m, m9) = models(&ts);
    seed::model_key(&ts, "gtin", GTIN, m);
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", Some(m9))],
        "2026-12-04",
    );
    let live = unit_id(&ts, "0000001");
    let mut incoming = body::unit_auto("0000001");
    incoming["gtin"] = json!(GTIN);
    let v = app_check(&ts, "김시험", "0420", incoming);
    assert_eq!(v["units"][0]["verdict"], "blocked_other_model");

    let r = ts.pc_office("박시험").get("/pc/api/observations");
    assert_eq!(r.status, 200);
    let items = r.json()["items"].as_array().unwrap().clone();
    assert_eq!(items.len(), 1);
    let it = &items[0];
    assert_eq!(it["via"], "check");
    assert_eq!(it["brand"], "samsung");
    assert_eq!(it["number"], "0000001");
    assert!(it["event_id"].is_i64());
    assert!(it["at"].is_i64());
    assert!(it["batch_id"].is_string());
    assert_eq!(
        it["have"],
        json!({"unit_id": live, "model_id": m9, "model_name": "SM-A175N_128G", "colour": "블랙",
               "state": "stock", "place_name": "창동"})
    );
    assert_eq!(it["incoming"]["model_id"], m);
    assert_eq!(it["incoming"]["model_name"], "SM-A175N_128G");
    assert_eq!(it["incoming"]["colour"], "그레이");
    assert_eq!(it["incoming"]["matched_kind"], "gtin");
    assert_eq!(it["incoming"]["keys"]["gtin"], GTIN);
    assert_eq!(it["actor"], "다산 김시험 · 창동");
    assert_eq!(it["place_name"], "창동");

    // 그 폰이 지금 바뀌면 지금 값을 보여 줘요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET model_id = ?2, state = 'out' WHERE unit_id = ?1",
            [live, m],
        )
    })
    .unwrap();
    let it = &ts.pc_office("박시험").get("/pc/api/observations").json()["items"][0];
    assert_eq!(it["have"]["colour"], "그레이");
    assert_eq!(it["have"]["state"], "out");
}
