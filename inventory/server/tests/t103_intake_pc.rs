//! 붙여넣기 입고 묶음 PS: 앱에서 오는 붙인 폰, PC [입고하기] 주소(읽기 · 입고), 고른 모델 기억하기. 값은 모두 지어낸
//! 것이에요.

use goodphone_server::door::fake::FakeMode;
use goodphone_server::ids;
use goodphone_server::testkit::{body, forbidden_keys_in, seed, Http, Opts, Resp, TestServer};
use rusqlite::types::Value as Sql;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::time::{Duration, Instant};

const PRO: &str = "UIP17PR-256 (아이폰 17 프로 256G)";
const GTIN: &str = "8806097679431";

/// 아이폰 17 프로 256의 실버 · 딥블루.
fn pro(ts: &TestServer) -> (i64, i64) {
    let of = |colour: &str| seed::model(ts, PRO, colour, Some("256G"), Some("아이폰 17 프로"));
    (of("실버"), of("딥블루"))
}

/// 앱에서 붙여 넣은 아이폰 한 대.
fn pasted(number: &str, name: &str) -> Value {
    let mut u = body::unit_manual(number);
    u["via"] = json!("paste");
    u["name_text"] = json!(name);
    u
}

/// 그 폰(마지막에 들어온 것)의 칸들.
fn cells(ts: &TestServer, number: &str, cols: &str) -> Vec<Sql> {
    ts.read(|c| {
        let sql =
            format!("SELECT {cols} FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1");
        let mut st = c.prepare(&sql).unwrap();
        let n = st.column_count();
        st.query_row([number], |r| (0..n).map(|i| r.get(i)).collect())
            .unwrap()
    })
}

fn t(s: &str) -> Sql {
    Sql::Text(s.to_string())
}

/// 폰의 `app_model` 칸(JSON 글)을 풀어서.
fn app_model(ts: &TestServer, number: &str) -> Value {
    match cells(ts, number, "app_model").remove(0) {
        Sql::Text(s) => serde_json::from_str(&s).unwrap(),
        _ => Value::Null,
    }
}

fn count(ts: &TestServer, sql: &str) -> i64 {
    ts.read(|c| c.query_row(sql, [], |r| r.get(0)).unwrap())
}

/// 김시험(오늘 창동)의 앱.
fn kim(ts: &TestServer) -> Http {
    ts.work_today("김시험", "창동");
    ts.http().with_token(&ts.login("김시험", "0420"))
}

fn app_check(app: &Http, units: Vec<Value>) -> Resp {
    app.post(
        "/api/v1/check",
        &json!({"batch_id": ids::new_uuid_v4(), "units": units}),
    )
}

/// 앱 등록(200이 아니어도 답을 그대로).
fn app_register(ts: &TestServer, app: &Http, units: Vec<Value>) -> Resp {
    let supplier = seed::supplier_id(ts, "시험거래처");
    let b = body::batch(&ids::new_uuid_v4(), supplier, units);
    app.post("/api/v1/batches", &b)
}

// ───────── 앱에서 오는 붙인 폰 ─────────

#[test]
fn app_pasted_unit_finds_its_model_by_name() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let model = json!({"model_name": PRO, "pet_name": "아이폰 17 프로", "colour": "실버", "capacity": "256G"});
    let app = kim(&ts);
    let r = app_check(
        &app,
        vec![
            pasted("GPTEST0001", "아이폰17프로 256 실버"),
            pasted("GPTEST0002", "아이폰 17 프로 256"),
        ],
    );
    assert_eq!(r.status, 200, "{}", r.json());
    assert_eq!(
        r.json()["units"],
        json!([
            {"brand": "apple", "number": "GPTEST0001", "verdict": "new", "model": model, "usual_carrier": null},
            {"brand": "apple", "number": "GPTEST0002", "verdict": "new", "model": null, "usual_carrier": null},
        ]),
        "답의 모양은 지금과 같고 평소 통신사만 더해요"
    );
    assert_eq!(r.json()["counts"]["new_model"], 1);

    let r = app_register(
        &ts,
        &app,
        vec![
            pasted("GPTEST0001", " 아이폰17프로 256 실버 "),
            pasted("GPTEST0002", "아이폰 17 프로 256"),
            body::unit_manual("GPTEST0003"),
        ],
    );
    assert_eq!(r.status, 200, "{}", r.json());
    let id = r.json()["batch_id"].as_str().unwrap().to_string();
    let want = "model_id, via, name_text, name_key, read_how";
    assert_eq!(
        cells(&ts, "GPTEST0001", want),
        [
            Sql::Integer(silver),
            t("paste"),
            t("아이폰17프로 256 실버"),
            t("아이폰17프로256실버"),
            t("manual"),
        ]
    );
    assert_eq!(
        app_model(&ts, "GPTEST0001"),
        json!({"model": "아이폰 17 프로", "colour": "실버", "capacity": "256GB"})
    );
    let second = cells(&ts, "GPTEST0002", want);
    assert_eq!(second[0], Sql::Null, "색을 모르면 묻게 비워 둬요");
    assert_eq!(second[2], t("아이폰 17 프로 256"));
    let v = ts
        .pc_office("박시험")
        .get(&format!("/pc/api/batches/{id}"))
        .json();
    let units = v["units"].as_array().unwrap();
    assert_eq!(units[0]["via"], "paste");
    assert_eq!(units[0]["name_text"], "아이폰17프로 256 실버");
    assert_eq!(units[0]["model"]["model_id"], silver);
    assert_eq!(units[1]["model_source"], "app_guess");
    assert_eq!(units[1]["app_model"]["capacity"], "256GB");
    assert_eq!(units[2]["via"], Value::Null);
    assert_eq!(units[2]["name_text"], Value::Null);
    assert_eq!(units[2]["model_source"], "new");
}

#[test]
fn app_pasted_cells_are_checked() {
    let ts = TestServer::start();
    pro(&ts);
    let app = kim(&ts);
    let bad: [(&str, Value); 7] = [
        ("via", json!("scan")),
        ("via", json!("photo")),
        ("via", json!("")),
        ("via", json!(1)),
        ("name_text", json!("가".repeat(121))),
        ("name_text", json!("아이폰\n17")),
        ("name_text", json!(["아이폰"])),
    ];
    for (cell, value) in bad {
        let mut u = pasted("GPTEST0001", "아이폰 17 프로 256 실버");
        u[cell] = value.clone();
        for r in [
            app_check(&app, vec![u.clone()]),
            app_register(&ts, &app, vec![u]),
        ] {
            assert_eq!(r.status, 400, "{cell} {value}");
            assert_eq!(r.json()["error"]["field"], format!("units[0].{cell}"));
        }
    }
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM units"), 0);
    // 글이 비었거나 글만 있어도 돼요
    let mut blank = pasted("GPTEST0001", "   ");
    blank["name_text"] = json!("   ");
    let mut only_name = pasted("GPTEST0002", "아이폰 17 프로 256 실버");
    only_name["via"] = Value::Null;
    let long = pasted("GPTEST0003", &"가".repeat(120));
    let r = app_register(&ts, &app, vec![blank, only_name, long]);
    assert_eq!(r.status, 200, "{}", r.json());
    assert_eq!(
        cells(&ts, "GPTEST0001", "via, name_text, name_key, app_model"),
        [t("paste"), Sql::Null, Sql::Null, Sql::Null]
    );
    let named = cells(&ts, "GPTEST0002", "via, model_id IS NOT NULL");
    assert_eq!(named, [Sql::Null, Sql::Integer(1)]);
}

#[test]
fn app_bodies_without_the_new_cells_work_as_before() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    // 90일 안에 같은 바코드로 들어온 실버가 있지만, 옛 앱은 붙은 열쇠만 봐요
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("apple", "GPTEST0009", Some(silver))],
        "2026-12-01",
    );
    seed::set_unit(
        &ts,
        "GPTEST0009",
        &format!("gtin = '{GTIN}', gtin_doubt = 0"),
    );
    let mut old = body::unit_manual("GPTEST0001");
    old["gtin"] = json!(GTIN);
    old["app_model"] = json!({"model": "아이폰 17 프로", "colour": "실버", "capacity": "256GB"});
    let mut new = old.clone();
    new["number"] = json!("GPTEST0002");
    new["via"] = json!("paste");
    let app = kim(&ts);
    let r = app_check(&app, vec![old.clone(), new.clone()]);
    assert_eq!(
        r.json()["units"][0],
        json!({"brand": "apple", "number": "GPTEST0001", "verdict": "new", "model": null, "usual_carrier": null})
    );
    assert_eq!(r.json()["units"][1]["model"]["colour"], "실버");
    assert_eq!(app_register(&ts, &app, vec![old, new]).status, 200);
    let want = "model_id, via, name_text, name_key";
    assert_eq!(
        cells(&ts, "GPTEST0001", want),
        [Sql::Null, Sql::Null, Sql::Null, Sql::Null]
    );
    assert_eq!(
        cells(&ts, "GPTEST0002", want),
        [Sql::Integer(silver), t("paste"), Sql::Null, Sql::Null]
    );
    for number in ["GPTEST0001", "GPTEST0002"] {
        assert_eq!(app_model(&ts, number)["model"], "아이폰 17 프로");
    }
}

#[test]
fn app_pasted_name_that_fights_the_number_is_not_used() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    // 갤럭시 번호인데 아이폰 이름이면 저절로 정하지 않아요(앱에는 물어볼 자리가 없어요)
    let mut galaxy = pasted("1234567", "아이폰 17 프로 256 실버");
    galaxy["brand"] = json!("samsung");
    // 이미 있는 번호의 모델과 다르면 지금처럼 '같은 번호 다른 모델?'이에요
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("apple", "GPTEST0009", Some(blue))],
        "2026-12-01",
    );
    let app = kim(&ts);
    let r = app_check(
        &app,
        vec![
            galaxy.clone(),
            pasted("GPTEST0009", "아이폰 17 프로 256 실버"),
        ],
    );
    let v = r.json();
    assert_eq!(v["units"][0]["model"], Value::Null, "{v}");
    assert_eq!(v["units"][1]["verdict"], "blocked_other_model");
    let seen: String = ts.read(|c| {
        c.query_row(
            "SELECT data FROM events WHERE kind = 'obs_same_number_other_model'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    let seen: Value = serde_json::from_str(&seen).unwrap();
    assert_eq!(seen["incoming"]["model_id"], silver);
    assert_eq!(seen["incoming"]["matched_kind"], "name");
    assert_eq!(app_register(&ts, &app, vec![galaxy]).status, 200);
    assert_eq!(cells(&ts, "1234567", "model_id"), [Sql::Null]);
}

// ───────── [입고하기]의 읽기 주소 ─────────

/// 직원(김시험) · 개통실(박시험) · 관리자의 PC.
fn everyone(ts: &TestServer) -> [(&'static str, Http); 3] {
    [
        ("staff", ts.pc_staff("김시험")),
        ("office", ts.pc_office("박시험")),
        ("admin", ts.pc_admin()),
    ]
}

/// 200이고 값(입고가 · 출고가 · 결제) 칸이 하나도 없는 답. 하나만 달라요: 확인 대기에 있는 폰에 벌써 적힌
/// 입고가는 개통실 · 관리자의 답(`where`에 `unit_id`가 있어요)에만 있어요.
fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
    let v = r.json();
    let mut rest = v.clone();
    let rows = rest.get_mut("rows").and_then(Value::as_array_mut);
    for row in rows.into_iter().flatten() {
        let there = row.get_mut("where").and_then(Value::as_object_mut);
        if let Some(there) = there.filter(|there| there.contains_key("unit_id")) {
            there.remove("cost");
        }
    }
    assert_eq!(forbidden_keys_in(&rest), Vec::<String>::new(), "{v}");
    v
}

/// (상태, 코드, 틀린 칸).
fn refused(r: &Resp) -> (u16, String, String) {
    let field = r.json()["error"]["field"]
        .as_str()
        .unwrap_or("")
        .to_string();
    (r.status, r.code(), field)
}

fn bad(field: &str) -> (u16, String, String) {
    (400, "bad_request".to_string(), field.to_string())
}

/// 물어볼 아이폰 한 줄.
fn row(number: &str, name: &str) -> Value {
    json!({"brand": "apple", "number": number, "name": name})
}

/// 읽기 답의 줄들.
fn read(h: &Http, rows: Vec<Value>) -> Vec<Value> {
    let n = rows.len();
    let v = ok(&h.post("/pc/api/intake/read", &json!({ "rows": rows })));
    let out = v["rows"].as_array().unwrap().clone();
    assert_eq!(out.len(), n);
    out
}

/// 읽기 · 찾기 답의 모델(평소 통신사는 t104가 봐요).
fn model_json(id: i64, colour: &str) -> Value {
    json!({"model_id": id, "model_name": PRO, "pet_name": "아이폰 17 프로", "colour": colour, "capacity": "256G", "usual_carrier": null})
}

#[test]
fn intake_lists_for_each_role() {
    let ts = TestServer::start();
    pro(&ts);
    seed::model(&ts, "SM-S942N_256G", "블랙", Some("256G"), None);
    let hidden = seed::model(&ts, "지운 모델", "블랙", None, None);
    let old = seed::supplier(&ts, "안 쓰는 거래처", None);
    let odd = seed::supplier(&ts, "가 거래처", Some("없는 통신사"));
    let shut = seed::place(&ts, "닫은 매장", 9);
    ts.write(|tx| {
        tx.execute_batch(&format!(
            "UPDATE suppliers SET active = 0 WHERE supplier_id = {old};
             UPDATE places SET active = 0 WHERE place_id = {shut};
             UPDATE model_names SET deleted = 1 WHERE model_name_id =
                 (SELECT model_name_id FROM models WHERE model_id = {hidden});"
        ))
    })
    .unwrap();
    let place = |name: &str| json!({"place_id": seed::place_id(&ts, name), "name": name});
    ts.work_today("김시험", "창동");
    for (role, h) in everyone(&ts) {
        let v = ok(&h.get("/pc/api/intake/lists"));
        assert_eq!(v["role"], role);
        let supplier = |id: i64, name: &str, carrier: Value| json!({"supplier_id": id, "name": name, "default_carrier": carrier, "usual_carrier": null});
        assert_eq!(
            v["suppliers"],
            json!([
                supplier(odd, "가 거래처", Value::Null),
                supplier(
                    seed::supplier_id(&ts, "시험거래처"),
                    "시험거래처",
                    json!("SKT")
                ),
            ]),
            "쓰는 거래처만, 목록에 없는 통신사는 비워요"
        );
        assert_eq!(v["carriers"], json!(["SKT", "KT", "LG U+", "자급제"]));
        assert_eq!(
            v["receive_methods"],
            json!(["parcel", "quick", "direct", "other"])
        );
        assert_eq!(
            v["places"],
            json!([place("본점"), place("창동"), place("다산")])
        );
        assert_eq!(v["names"], json!(["SM-S942N_256G", PRO, "아이폰 17 프로"]));
        if role == "staff" {
            assert_eq!(v["work"]["working"], true);
            assert_eq!(v["work"]["place_id"], place("창동")["place_id"]);
            assert_eq!(v["work"]["place_name"], "창동");
            assert_eq!(v["default_place_id"], Value::Null);
        } else {
            assert_eq!(v["work"], Value::Null);
            assert_eq!(v["default_place_id"], place("본점")["place_id"]);
        }
    }
    // 개통실이 매장에서 일하는 날은 그 매장이에요
    ts.advance(Duration::from_secs(11 * 60));
    ts.work_today("박시험", "다산");
    let v = ok(&ts.pc_office("박시험").get("/pc/api/intake/lists"));
    assert_eq!(v["default_place_id"], place("다산")["place_id"]);
}

#[test]
fn intake_lists_say_where_staff_works() {
    let ts = TestServer::start();
    let staff = ts.pc_staff("김시험");
    let work = || ok(&staff.get("/pc/api/intake/lists"))["work"].clone();
    // 출근 전
    let v = work();
    assert_eq!(
        (&v["working"], &v["place_id"], &v["place_name"]),
        (&json!(false), &Value::Null, &Value::Null)
    );
    // 방금 출근했으면 10분을 기다리지 않아요
    ts.advance(Duration::from_secs(60));
    ts.work_today("김시험", "다산");
    assert_eq!(work()["place_name"], "다산");
    // 재고 위치와 짝이 없는 매장
    ts.advance(Duration::from_secs(11 * 60));
    ts.work_today("김시험", "신규점");
    let v = work();
    assert_eq!(
        (&v["working"], &v["place_id"], &v["unmapped"], &v["store"]),
        (&json!(true), &Value::Null, &json!(true), &json!("신규점"))
    );
    // 출퇴근을 못 물으면 모른다고 해요(목록은 그대로 와요)
    let ts = TestServer::start();
    ts.door.set_op_mode("today", FakeMode::NoAnswer);
    let v = ok(&ts.pc_staff("김시험").get("/pc/api/intake/lists"));
    assert_eq!(v["work"]["working"], Value::Null);
    assert_eq!(v["suppliers"][0]["name"], "시험거래처");
}

#[test]
fn intake_read_finds_models_and_groups() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    seed::model_key(&ts, "gtin", GTIN, blue);
    let mut by_gtin = row("GPTEST0001", "");
    by_gtin["gtin"] = json!(GTIN);
    let mut doubted = by_gtin.clone();
    doubted["gtin_doubt"] = json!(true);
    let by_code = json!({"brand": "samsung", "number": "1234567", "raw": galaxy_raw("1234567"),
        "format": "CODE_128", "gtin": null, "gtin_doubt": null, "code": "SMA175AA",
        "code_one_colour": true, "name": null});
    let mut two_colours = by_code.clone();
    two_colours["code_one_colour"] = json!(false);
    let rows = vec![
        row("QW3RT5YU8P", "아이폰17프로 256 실버"),
        by_gtin,
        doubted,
        by_code,
        two_colours,
        row("GPTEST0002", "아이폰 17 프로 256"),
        row("GPTEST0003", "아이폰 17 프로 256 새벽빛"),
        row("GPTEST0004", "실버"),
        json!({"brand": "apple", "number": "GPTEST0005"}),
    ];
    for (role, h) in everyone(&ts) {
        let v = read(&h, rows.clone());
        assert_eq!(
            v[0],
            json!({"brand": "apple", "number": "QW3RT5YU8P", "verdict": "new", "message": null,
                "where": null, "group": "text:아이폰17프로256실버", "model": model_json(silver, "실버"),
                "how": "name", "by_supplier": false, "candidates": [], "suggest": null, "kind_warn": false,
                "split": {"model": "아이폰 17 프로", "colour": "실버", "capacity": "256GB"}})
        );
        let group = |i: usize| v[i]["group"].clone();
        assert_eq!(group(1), format!("gtin:{GTIN}"));
        assert_eq!(v[1]["model"], model_json(blue, "딥블루"));
        assert_eq!(v[1]["how"], "gtin");
        assert_eq!(v[1]["split"], Value::Null);
        assert_eq!((&v[2]["model"], group(2)), (&Value::Null, Value::Null));
        assert_eq!(group(3), "code:SMA175AA");
        assert_eq!(v[3]["verdict"], "new", "바코드 원문에서 읽은 번호예요");
        assert_eq!(group(4), Value::Null);
        // 색을 모르면 고르지 않고 후보로
        assert_eq!(v[5]["model"], Value::Null);
        assert_eq!(v[5]["how"], Value::Null);
        assert_eq!(group(5), "text:아이폰17프로256");
        let mut ids: Vec<i64> = v[5]["candidates"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["model_id"].as_i64().unwrap())
            .collect();
        ids.sort_unstable();
        let mut want = vec![silver, blue];
        want.sort_unstable();
        assert_eq!(ids, want);
        // 고르면 그 글을 기억하는지는 가르칠 수 있는 사람에게만 와요
        let mut one = model_json(silver, "실버");
        if role != "staff" {
            one["keeps"] = Value::Null;
        }
        assert!(v[5]["candidates"].as_array().unwrap().contains(&one));
        // 표에 없는 색은 새 모델을 권해요
        assert_eq!(
            v[6]["suggest"],
            json!({"model_name": PRO, "colour": "새벽빛"})
        );
        assert_eq!((&v[7]["model"], group(7)), (&Value::Null, Value::Null));
        assert_eq!(v[7]["split"]["colour"], "실버");
        assert_eq!((&v[8]["model"], group(8)), (&Value::Null, Value::Null));
    }
}

/// 화면이 보내는 줄과 서버의 답을 `pc/test/intake-read.json` 하나에 두고 화면 시험(`intake-list.test.mjs`)도 같이 읽어요: 화면은 그 줄을
/// 그대로 보내는지, 그 답의 까닭을 글로 보여 주는지 봐요. 한쪽만 바뀌면 떨어져요.
#[test]
fn the_screen_tests_read_the_real_answers() {
    let ts = TestServer::start();
    let [aip_here, ..] = three_suppliers(&ts);
    s26(&ts);
    seed::model_key(&ts, "gtin", GTIN, pro(&ts).0);
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/intake-read.json");
    let file: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    // 거래처 번호는 화면 시험의 것이라 여기의 것으로 바꿔요
    let mut rows: Vec<Value> = file.iter().map(|case| case["row"].clone()).collect();
    for row in rows.iter_mut().filter(|row| !row["supplier_id"].is_null()) {
        row["supplier_id"] = json!(aip_here);
    }
    let v = read(&ts.pc_office("박시험"), rows);
    assert_eq!(v.len(), file.len());
    for (case, got) in file.iter().zip(&v) {
        assert_eq!(got, &case["answer"], "{}: 진짜 답은 {got}", case["why"]);
    }
}

#[test]
fn intake_read_judges_like_the_app() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let put = |state: &str, number: &str| {
        seed::batch(
            &ts,
            "창동",
            state,
            &[("apple", number, Some(blue))],
            "2026-12-01",
        );
    };
    put("stock", "GPTEST0001");
    put("stock", "GPTEST0002");
    put("rejected", "GPTEST0003");
    put("stock", "GPTEST0004");
    seed::mark_out(&ts, "GPTEST0004", "sale", true);
    let name = "아이폰 17 프로 256 실버";
    let mut galaxy = row("1234567", name);
    galaxy["brand"] = json!("samsung");
    let rows = vec![
        row("GPTEST0001", name),
        row("GPTEST0002", "아이폰 17 프로 256 딥블루"),
        row("GPTEST0003", name),
        row("GPTEST0004", name),
        row("짧아요", name),
        galaxy,
        // 같은 번호를 또 물어도 줄마다 답해요
        row("GPTEST0001", name),
    ];
    let app = kim(&ts);
    for (_, h) in everyone(&ts) {
        let v = read(&h, rows.clone());
        let told = |i: usize| (v[i]["verdict"].as_str().unwrap(), v[i]["message"].clone());
        let message = json!("창동 재고에 이미 있어요(12/1 입고)");
        assert_eq!(told(0), ("blocked_other_model", message.clone()));
        assert_eq!(
            v[0]["where"],
            json!({"state": "stock", "place_name": "창동", "in_date": "2026-12-01"})
        );
        assert_eq!(v[0]["model"]["model_id"], silver);
        assert_eq!(told(1), ("blocked", message));
        assert_eq!(told(2).0, "rejected_before");
        assert!(told(2)
            .1
            .as_str()
            .unwrap()
            .ends_with("반려: 다른 매장 박스"));
        assert_eq!(told(3).0, "out_before");
        assert_eq!(v[3]["where"], Value::Null);
        assert_eq!(
            v[4],
            json!({"brand": "apple", "number": "짧아요", "verdict": "invalid",
                "message": "번호 규칙에 안 맞아요", "where": null, "group": null, "model": null,
                "how": null, "by_supplier": false, "candidates": [], "suggest": null, "kind_warn": false,
                "split": null})
        );
        assert_eq!(v[5]["kind_warn"], true, "번호는 갤럭시인데 모델은 아이폰");
        assert_eq!(v[5]["model"], Value::Null);
        assert_eq!(v[6], v[0]);
    }
    // 앱의 미리 검사와 글까지 같아요
    let told = ok(&app_check(&app, vec![pasted("GPTEST0003", name)]));
    let ours = read(&ts.pc_staff("김시험"), vec![row("GPTEST0003", name)]);
    assert_eq!(told["units"][0]["message"], ours[0]["message"]);
    // 물어보기만 했으니 아무 기록도 없어요
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'obs_same_number_other_model'"
        ),
        0
    );
    // 시험하는 사람은 지금 앱처럼 늘 새 폰이에요
    let tester = ts.pc_staff("테스트");
    ts.write(|tx| tx.execute("UPDATE sessions SET test = 1 WHERE name = '테스트'", []))
        .unwrap();
    assert_eq!(
        read(&tester, vec![row("GPTEST0001", name)])[0]["verdict"],
        "new"
    );
}

/// 번호는 갤럭시인데 글은 아이폰이에요. 저절로 넣지 않고 그 폰만 물어요: 같은 글의 진짜 아이폰들과 한 묶음이면 하나를 고를 때
/// 모두 바뀌어요.
#[test]
fn a_name_of_the_other_maker_is_asked_for_that_phone_only() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let h = ts.pc_staff("김시험");
    let (known, unknown) = ("아이폰 17 프로 256 실버", "아이폰 18 프로 256 실버");
    let with_gtin = |mut r: Value| {
        r["gtin"] = json!(GTIN);
        r
    };
    let v = read(
        &h,
        vec![
            row("GPTEST0001", known),
            row("GPTEST0002", unknown),
            galaxy("1234567", known),
            galaxy("1234568", unknown),
            with_gtin(galaxy("1234569", unknown)),
        ],
    );
    let told = |i: usize| {
        let v = &v[i];
        let cells = ["how", "group", "candidates", "kind_warn"].map(|c| v[c].clone());
        (v["model"]["model_id"].clone(), cells)
    };
    let no = Value::Null;
    assert_eq!(
        told(0),
        (
            json!(silver),
            [
                json!("name"),
                json!("text:아이폰17프로256실버"),
                json!([]),
                json!(false)
            ]
        )
    );
    assert_eq!(
        told(1),
        (
            no.clone(),
            [
                no.clone(),
                json!("text:아이폰18프로256실버"),
                json!([]),
                json!(false)
            ]
        )
    );
    for (i, candidates) in [
        (2, json!([model_json(silver, "실버")])),
        (3, json!([])),
        (4, json!([])),
    ] {
        assert_eq!(
            told(i),
            (
                no.clone(),
                [no.clone(), no.clone(), candidates, json!(true)]
            ),
            "{i}"
        );
    }
}

/// 모델이 비어 오면 화면은 할 말이 없어요. 까닭을 글로 같이 줘야 시트의 줄이 밀린 폰이 말없이 모델 없이 들어가지 않아요.
#[test]
fn a_mismatched_maker_is_told_in_the_message() {
    let ts = TestServer::start();
    let (_, blue) = pro(&ts);
    let (black, _) = s26(&ts);
    seed::model_key(&ts, "gtin", GTIN, black);
    for (state, number) in [
        ("stock", "GPTEST0001"),
        ("rejected", "GPTEST0002"),
        ("stock", "GPTEST0003"),
    ] {
        let unit = ("apple", number, Some(blue));
        seed::batch(&ts, "창동", state, &[unit], "2026-12-01");
    }
    seed::mark_out(&ts, "GPTEST0003", "sale", true);
    let apple = "번호는 아이폰인데 같이 온 모델은 갤럭시예요. 모델을 확인해 주세요";
    let samsung = "번호는 갤럭시인데 같이 온 모델은 아이폰이에요. 모델을 확인해 주세요";
    // S26 울트라는 표에 없는 모델이에요
    let ultra = "S26 울트라 256 블랙";
    let rows = vec![
        row("GPTEST0009", "S26 256 블랙"),
        row("GPTEST0008", ultra),
        coded(row("GPTEST0007", ""), GTIN),
        galaxy("1234567", "아이폰 17 프로 256 실버"),
        row("GPTEST0002", ultra),
        row("GPTEST0003", ultra),
        row("GPTEST0001", ultra),
        row("짧아요", ultra),
        row("GPTEST0006", "아이폰 17 프로 256 실버"),
    ];
    for (_, h) in everyone(&ts) {
        let v = read(&h, rows.clone());
        let told = |i: usize| v[i]["message"].as_str().unwrap_or("").to_string();
        for (i, want) in [(0, apple), (1, apple), (2, apple), (3, samsung)] {
            assert_eq!(told(i), want, "{i}");
            assert_eq!(
                (&v[i]["verdict"], &v[i]["model"]),
                (&json!("new"), &Value::Null)
            );
        }
        // 예전 일이 있는 번호는 둘 다 말해요
        assert!(
            told(4).ends_with(&format!("반려: 다른 매장 박스 · {apple}")),
            "{}",
            told(4)
        );
        assert!(told(5).starts_with("예전에 나감: "), "{}", told(5));
        assert!(told(5).ends_with(&format!("판매 · {apple}")), "{}", told(5));
        // 어차피 못 넣는 번호는 못 넣는 까닭만
        assert_eq!(told(6), "창동 재고에 이미 있어요(12/1 입고)");
        assert_eq!(told(7), "번호 규칙에 안 맞아요");
        assert_eq!(v[8]["message"], Value::Null);
    }
    // 앱의 미리 검사는 그대로예요
    let told = ok(&app_check(
        &kim(&ts),
        vec![pasted("GPTEST0009", "S26 256 블랙")],
    ));
    assert_eq!(told["units"][0]["message"], Value::Null);
}

/// 옆 상자의 상품 바코드가 붙었어도 번호 바코드에 적힌 기종과 다르면 알아봐요. 모델을 비우고 까닭을 말해요. 까닭은 모델을 고르면 달라져서
/// `message`와 다른 칸(`code_warn`)이에요.
#[test]
fn another_model_than_the_number_barcode_says_is_asked() {
    let ts = TestServer::start();
    let model = |name: &str| seed::model(&ts, name, "블루", Some("256G"), None);
    let (flip, a17) = (model("SM-F766N_256G"), model("SM-A175N_128G"));
    seed::model_key(&ts, "gtin", GTIN, flip);
    let gone = &[("samsung", "1000002", Some(flip))];
    seed::batch(&ts, "창동", "stock", gone, "2026-12-01");
    seed::mark_out(&ts, "1000002", "sale", true);
    let here = &[("samsung", "1000007", Some(flip))];
    seed::batch(&ts, "창동", "stock", here, "2026-12-01");
    // 사진이나 찍개로 읽은 줄: 번호 바코드의 기종은 A175예요
    let photo = |number: &str, gtin: &str| {
        let unit = coded(galaxy(number, ""), gtin);
        let unit = with(unit, "raw", json!(galaxy_raw(number)));
        with(unit, "code", json!("SMA175AA"))
    };
    let why = "번호 바코드는 SM-A175인데 같이 온 모델은 달라요(SM-F766). 모델을 확인해 주세요";
    ts.work_today("김시험", "창동");
    for (_, h) in everyone(&ts) {
        let same = with(photo("1000008", GTIN), "code", json!("SMF766NZ"));
        let v = read(
            &h,
            vec![
                photo("1000001", GTIN),
                photo("1000002", GTIN),
                photo("1000007", GTIN),
                same,
            ],
        );
        for (i, verdict) in [(0, "new"), (1, "out_before")] {
            assert_eq!(v[i]["verdict"], verdict);
            for cell in ["model", "how", "group", "suggest"] {
                assert_eq!(v[i][cell], Value::Null, "{cell}");
            }
            // 번호에 적힌 기종의 모델이 먼저예요: 틀린 모델 하나만 있으면 그것을 누르기 쉬워요
            assert_eq!(v[i]["candidates"][0]["model_id"], a17);
            assert_eq!(v[i]["candidates"][1]["model_id"], flip);
            assert_eq!(v[i]["kind_warn"], false, "회사는 같아요");
            assert_eq!(v[i]["code_warn"], why);
        }
        assert_eq!(v[0]["message"], Value::Null);
        let told = v[1]["message"].as_str().unwrap();
        assert!(told.starts_with("예전에 나감: "), "{told}");
        assert!(!told.contains("번호 바코드"), "{told}");
        // 못 넣는 번호는 못 넣는 까닭만, 기종이 같은 번호는 할 말이 없어요
        assert_eq!(v[2]["message"], "창동 재고에 이미 있어요(12/1 입고)");
        assert_eq!(v[3]["model"]["model_id"], flip);
        for i in [2, 3] {
            assert_eq!(v[i].get("code_warn"), None);
        }
    }
    // 고르지 않고 넣으면 모델 없이 들어가고, 고른 모델에 그 상품 바코드를 붙이지 않아요
    let office = ts.pc_office("박시험");
    ok(&put(&office, &desk(&ts, vec![photo("1000003", GTIN)])));
    assert_eq!(model_of(&ts, "1000003"), None);
    let flips = kept(&format!("gtin:{GTIN}"), flip);
    ok(&put(
        &office,
        &desk(&ts, vec![chosen(photo("1000004", GTIN), a17)]),
    ));
    assert_eq!(model_of(&ts, "1000004"), Some(a17));
    assert_eq!(memory(&ts), std::slice::from_ref(&flips));
    // 아직 기억하지 않고 최근에 들어온 폰으로만 아는 상품 바코드도 같아요
    let recent = &[("samsung", "1000005", Some(flip))];
    seed::batch(&ts, "창동", "stock", recent, "2026-12-01");
    seed::set_unit(&ts, "1000005", &format!("gtin = '{GTIN2}', gtin_doubt = 0"));
    let v = ask(&office, &photo("1000006", GTIN2));
    assert_eq!((&v["code_warn"], &v["message"]), (&json!(why), &Value::Null));
    // 상자에 적힌 기종이 먼저이고 바코드가 말하는 모델은 맨 뒤예요. 어느 것을 골라도 '다음부터도'를 묻지 않아요
    let told = v["candidates"].as_array().unwrap().iter();
    let told: Vec<_> = told.map(|m| (&m["model_id"], &m["keeps"])).collect();
    assert_eq!(told, [(&json!(a17), &Value::Null), (&json!(flip), &Value::Null)]);
    ok(&put(
        &office,
        &desk(&ts, vec![chosen(photo("1000006", GTIN2), a17)]),
    ));
    assert_eq!(model_of(&ts, "1000006"), Some(a17));
    // 글이 다른 기종이라 물은 폰도 같아요: 글과 상자 가운데 무엇이 틀렸는지 몰라서 처음 보는 상품 바코드를 붙이지 않아요
    let wrong = with(photo("1000009", GTIN3), "name", json!("SM-F766N 256 블루"));
    assert_eq!(ask(&office, &wrong)["code_warn"], why);
    ok(&put(&office, &desk(&ts, vec![chosen(wrong, a17)])));
    assert_eq!(model_of(&ts, "1000009"), Some(a17));
    assert_eq!(memory(&ts), [flips]);
}

/// 옆 상자의 상품 바코드가 붙은 줄도 제 글과 제 번호 코드로는 찾아요. 의심인 바코드는 같이 바꿀 줄의 이름(`group`)에도, 배우는 것에도 안 들어요.
#[test]
fn a_barcode_of_the_next_box_leaves_the_line_to_its_own_words() {
    let ts = TestServer::start();
    let model = |name: &str, colour: &str| seed::model(&ts, name, colour, Some("128G"), None);
    let (flip, black) = (model("SM-F766N_256G", "블루"), model("SM-A175N_128G", "블랙"));
    let grey = model("SM-A175N_128G", "그레이");
    seed::model_key(&ts, "gtin", GTIN, flip);
    let photo = |number: &str, name: &str, code: &str| {
        let unit = coded(galaxy(number, name), GTIN);
        let unit = with(unit, "raw", json!(galaxy_raw(number)));
        with(with(unit, "code", json!(code)), "code_one_colour", json!(code != "SMA175AA"))
    };
    let office = ts.pc_office("박시험");
    // 글이 번호 바코드의 기종을 말해요
    let v = ask(&office, &photo("1000001", "A17 LTE 128 블랙", "SMA175AA"));
    assert_eq!((&v["model"]["model_id"], &v["how"]), (&json!(black), &json!("name")));
    assert_eq!((&v["message"], &v["group"]), (&Value::Null, &json!("text:A17LTE128블랙")));
    assert_eq!(v.get("code_warn"), None, "찾았으면 물을 까닭이 없어요");
    // 색을 모르는 글이면 그 기종의 색들을 먼저, 바코드가 말하는 모델은 맨 뒤에 줘요
    let v = ask(&office, &photo("1000002", "A17 LTE 128", "SMA175AA"));
    let ids = |v: &Value| -> Vec<Value> {
        v["candidates"].as_array().unwrap().iter().map(|m| m["model_id"].clone()).collect()
    };
    let mut colours = ids(&v);
    assert_eq!(colours.pop(), Some(json!(flip)));
    assert!(colours.contains(&json!(black)) && colours.contains(&json!(grey)), "{colours:?}");
    // 번호 코드로 이름을 고르면 그 코드는 배워요. 바코드는 그대로예요
    let one = photo("1000003", "", "SMA175AK");
    let v = ask(&office, &one);
    let why = "번호 바코드는 SM-A175인데 같이 온 모델은 달라요(SM-F766). 모델을 확인해 주세요";
    assert_eq!((&v["model"], &v["message"], &v["code_warn"]), (&Value::Null, &Value::Null, &json!(why)));
    assert_eq!(v["group"], "code:SMA175AK");
    ok(&put(&office, &desk(&ts, vec![chosen(one, black), photo("1000004", "A17 LTE 128 그레이", "SMA175AA")])));
    let known = [kept("code:SMA175AK", black), kept(&format!("gtin:{GTIN}"), flip)];
    assert_eq!(memory(&ts), known);
    let want = "model_id, gtin_doubt";
    assert_eq!(cells(&ts, "1000003", want), [Sql::Integer(black), Sql::Integer(1)]);
    assert_eq!(cells(&ts, "1000004", want), [Sql::Integer(grey), Sql::Integer(1)]);
    // 배운 코드가 있으면 그 뒤로는 바코드가 틀려도 그 모델이에요
    assert_eq!(found(&office, &photo("1000005", "", "SMA175AK")), (Some(black), "code".into()));
    // 바코드가 말하는 모델을 골라도 제 코드는 그 모델로 배우지 않아요
    let one = photo("1000006", "", "SMA175AB");
    let v = ask(&office, &one);
    let last = v["candidates"].as_array().unwrap().last().unwrap();
    assert_eq!((&last["model_id"], &last["keeps"]), (&json!(flip), &Value::Null));
    ok(&put(&office, &desk(&ts, vec![chosen(one, flip)])));
    assert_eq!(model_of(&ts, "1000006"), Some(flip));
    assert_eq!(memory(&ts), known);
    // 골라서 넣은 폰을 나중에 다른 색으로 바꿀 때도 옆 상자의 바코드를 빼앗지 않아요. 제 코드는 따로 물어요
    let path = format!("/pc/api/units/{}/model", unit_id(&ts, "1000003"));
    let mut said = json!({ "model_id": grey });
    let r = office.post(&path, &said);
    assert_eq!((r.status, &r.json()["error"]["gtin_only"]), (409, &json!(true)));
    said["gtin"] = json!("leave");
    let r = office.post(&path, &said);
    let e = r.json()["error"].clone();
    assert_eq!((r.status, &e["gtin_only"]), (409, &Value::Null));
    assert_eq!(e["message"], "이 바코드는 지금 SM-A175N_128G 블랙이에요. 바꿀까요?");
    said["rebind"] = json!(true);
    ok(&office.post(&path, &said));
    assert_eq!(cells(&ts, "1000003", want), [Sql::Integer(grey), Sql::Integer(1)]);
    assert_eq!(memory(&ts), [kept("code:SMA175AK", grey), known[1].clone()]);
}

#[test]
fn intake_read_checks_its_body() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let ask = |body: Value| refused(&h.post("/pc/api/intake/read", &body));
    let one = |cell: &str, value: Value| {
        let mut r = row("GPTEST0001", "아이폰");
        r[cell] = value;
        ask(json!({ "rows": [row("GPTEST0002", "아이폰"), r] }))
    };
    assert_eq!(ask(json!({})), bad("rows"));
    assert_eq!(ask(json!({"rows": []})), bad("rows"));
    assert_eq!(ask(json!({"rows": {}})), bad("rows"));
    assert_eq!(
        ask(json!({"rows": vec![row("GPTEST0001", "아이폰"); 501]})),
        bad("rows")
    );
    assert_eq!(ask(json!({"rows": ["GPTEST0001"]})), bad("rows[0]"));
    for (cell, value) in [
        ("brand", json!("아이폰")),
        ("brand", Value::Null),
        ("number", json!("")),
        ("number", json!(1234567)),
        ("number", json!("가".repeat(41))),
        ("raw", json!(7)),
        ("raw", json!("가".repeat(201))),
        ("format", json!(7)),
        ("gtin", json!("880609767943")),
        ("gtin", json!("88060976794ab")),
        ("gtin_doubt", json!("예")),
        ("code", json!("가".repeat(61))),
        ("code_one_colour", json!(1)),
        ("name", json!("가".repeat(121))),
        ("name", json!("아이폰\t17")),
        ("name", json!(17)),
        ("supplier_id", json!("1")),
        ("supplier_id", json!(0)),
        ("supplier_id", json!(1.5)),
        ("carrier", json!(7)),
    ] {
        assert_eq!(
            one(cell, value.clone()),
            bad(&format!("rows[1].{cell}")),
            "{value}"
        );
    }
    // 객체가 아닌 본문 · 로그인 없음 · 다른 곳에서 온 요청
    let r = h.post_raw("/pc/api/intake/read", b"[]");
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    let body = json!({"rows": [row("GPTEST0001", "아이폰")]});
    assert_eq!(ts.pc().post("/pc/api/intake/read", &body).status, 401);
    let r = h
        .without_header("Origin")
        .post("/pc/api/intake/read", &body);
    assert_eq!((r.status, r.code().as_str()), (403, "bad_origin"));
    // 빈 글은 없는 것과 같고, 모르는 칸은 넘어가요
    let v = read(
        &h,
        vec![
            json!({"brand": "apple", "number": "GPTEST0001", "raw": "", "format": "", "gtin": "",
            "code": " ", "name": "  ", "cost": 1000, "label_key": 7, "photos": "없음", "app_model": 3,
            "read": "아무거나", "line": 3}),
        ],
    );
    assert_eq!(v[0]["verdict"], "new");
    // 쓰기 멈춤 중에도 읽기는 돼요
    ts.state.mode.set_moving(true);
    for path in ["/pc/api/intake/lists", "/pc/api/intake/models"] {
        ok(&h.get(path));
    }
    assert_eq!(h.post("/pc/api/intake/read", &body).status, 200);
    let r = h.post("/pc/api/intake/photo", &json!({"photos": []}));
    assert_eq!(r.status, 200);
}

#[test]
fn intake_reads_500_rows_quickly() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    // 모델 2,000줄(색 셋씩)에 폰 500대를 서로 다른 글로
    ts.write(|tx| {
        for n in 0..2000 {
            tx.execute(
                "INSERT INTO model_names(model_name, pet_name, capacity) VALUES (?1, ?2, '256G')",
                [
                    format!("SM-X{n:04}N_256G"),
                    format!("갤럭시 시험{n:04} 256G"),
                ],
            )?;
            let id = tx.last_insert_rowid();
            for colour in ["블랙", "실버", "라벤더"] {
                tx.execute(
                    "INSERT INTO models(model_name_id, colour) VALUES (?1, ?2)",
                    rusqlite::params![id, colour],
                )?;
            }
        }
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap();
    let rows: Vec<Value> = (0..500)
        .map(|n| {
            json!({"brand": "samsung", "number": format!("{:07}", 1_000_000 + n),
                "name": format!("SM-X{:04}N 256 라벤더", n * 3)})
        })
        .collect();
    let h = ts.pc_staff("김시험");
    let from = Instant::now();
    let v = read(&h, rows);
    let took = from.elapsed();
    assert!(v
        .iter()
        .enumerate()
        .all(|(n, r)| r["model"]["model_name"] == format!("SM-X{:04}N_256G", n * 3)));
    println!("500줄: {took:?}");
    // 다듬지 않은 빌드라 느려요(올릴 때의 빌드는 이보다 열 배쯤 빨라요). 한없이 느려지는 것만 막아요
    assert!(took < Duration::from_secs(20), "{took:?}");

    // 모두 물어야 하는 줄이면, 가르칠 수 있는 사람에게는 후보마다 고르면 기억하는지도 봐요
    let rows: Vec<Value> = (0..100)
        .map(|n| {
            json!({"brand": "samsung", "number": format!("{:07}", 1_000_000 + n),
                "name": format!("SM-X{:04}N 256 새벽빛", n * 3)})
        })
        .collect();
    let h = ts.pc_office("박시험");
    let from = Instant::now();
    let v = read(&h, rows);
    let took = from.elapsed();
    println!("모두 물어볼 100줄: {took:?}");
    let told = |m: &Value| m["keeps"] == json!(false);
    let asked = |r: &Value| r["candidates"].as_array().unwrap().iter().filter(|m| told(m)).count();
    assert!(v.iter().all(|r| asked(r) == 3), "{}", v[0]);
    assert!(took < Duration::from_secs(20), "{took:?}");
}

#[test]
fn intake_models_are_searched() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let black = seed::model(
        &ts,
        "SM-S942N_256G",
        "블랙",
        Some("256G"),
        Some("갤럭시 S26"),
    );
    let gone = seed::model(&ts, "SM-S942N_256G", "실버", None, None);
    let odd = seed::model(&ts, "100%_\\모델", "화이트", None, None);
    let flip = seed::model(&ts, "SM-F741N_512G", "라벤더", Some("512G"), None);
    ts.write(|tx| tx.execute("UPDATE models SET deleted = 1 WHERE model_id = ?1", [gone]))
        .unwrap();
    // 블랙 → 딥블루 차례로 들어왔고, 반려한 실버와 시험 묶음은 세지 않아요
    for (state, number, id) in [
        ("stock", "GPTEST0001", black),
        ("stock", "GPTEST0002", blue),
        ("rejected", "GPTEST0003", silver),
    ] {
        seed::batch(
            &ts,
            "창동",
            state,
            &[("apple", number, Some(id))],
            "2026-12-01",
        );
    }
    seed::test_batch(
        &ts,
        "창동",
        "pending",
        &[("apple", "GPTEST0004", Some(odd))],
        "2026-12-01",
    );
    for (_, h) in everyone(&ts) {
        let find = |q: &str| -> Vec<i64> {
            let v = ok(&h.request("GET", &format!("/pc/api/intake/models?q={}", url(q))));
            let models = v["models"].as_array().unwrap();
            models
                .iter()
                .map(|m| m["model_id"].as_i64().unwrap())
                .collect()
        };
        assert_eq!(find("")[..2], [blue, black], "최근에 들어온 차례");
        assert_eq!(find("").len(), 5);
        assert_eq!(
            ok(&h.get("/pc/api/intake/models"))["models"]
                .as_array()
                .unwrap()
                .len(),
            5
        );
        assert_eq!(find("17 프로 실버"), [silver]);
        assert_eq!(find("프로  256G"), [blue, silver], "빈칸이 여럿이어도");
        assert_eq!(find("17프로 딥블루"), [blue], "붙여 써도 찾아요");
        assert_eq!(
            find("sm-s942"),
            [black],
            "영어는 크고 작은 글자를 안 가려요"
        );
        assert_eq!(find("smS942n"), [black]);
        assert_eq!(find("실버 블랙"), Vec::<i64>::new(), "한 모델에 색은 하나");
        assert_eq!(find("%"), [odd]);
        assert_eq!(find("_\\"), [odd]);
        assert_eq!(find("없는말"), Vec::<i64>::new());
        // 이름이 폰클 코드뿐인 갤럭시도 부르는 이름으로 찾아요
        assert_eq!(find("플립 6 라벤더"), [flip]);
        let v = ok(&h.get(&format!("/pc/api/intake/models?q={}", url("실버 프로"))));
        assert_eq!(v["models"], json!([model_json(silver, "실버")]));
        // 잘못 붙인 아주 긴 글은 없는 이름이에요
        for long in ["a".repeat(60_000), "S99+256+".repeat(7_000)] {
            let v = ok(&h.get(&format!("/pc/api/intake/models?q={long}")));
            assert_eq!(v["models"], json!([]));
        }
    }
    // 많아도 50개까지
    for n in 0..60 {
        seed::model(&ts, &format!("많은 모델 {n:02}"), "블랙", None, None);
    }
    let h = ts.pc_staff("김시험");
    let v = ok(&h.get(&format!("/pc/api/intake/models?q={}", url("많은"))));
    assert_eq!(v["models"].as_array().unwrap().len(), 50);
    assert_eq!(v["models"][0]["model_name"], "많은 모델 00");
    assert_eq!(ts.pc().get("/pc/api/intake/models").status, 401);
}

/// 주소에 넣을 글.
fn url(s: &str) -> String {
    s.bytes().map(|b| format!("%{b:02X}")).collect()
}

/// 사진 속 바코드 하나. `y`는 라벨의 자리예요.
fn bar(raw: &str, format: &str, x: f64, y: f64) -> Value {
    json!({"raw": raw, "format": format, "bbox": [x, y, x + 300.0, y + 40.0],
        "axis": [x, y + 20.0, x + 300.0, y + 20.0]})
}

/// 갤럭시 라벨 하나: 번호 · 상품 바코드 · IMEI.
fn galaxy_label(number: &str, y: f64, gtin: Option<&str>) -> Vec<Value> {
    let [stripe, product] = box_label(number, gtin.unwrap_or(GTIN), 0.0, y, 0.0);
    let mut out = vec![stripe];
    out.extend(gtin.map(|_| product));
    out.push(bar("490154203237518", "CODE_128", -150.0, y + 60.0));
    out
}

/// 그 번호의 갤럭시 줄 바코드 원문(끝은 검사 글자).
fn galaxy_raw(number: &str) -> String {
    let u = body::unit_auto(number);
    u["raw"].as_str().unwrap().to_string()
}

/// 진짜 상자의 라벨: 번호 바코드(가운데가 `x`, `y`)와 그 오른쪽 위의 상품 바코드. 자리와 크기의 비율은 앱의 `ModelLink`가 상자
/// 사진에서 잰 것이고, 사진을 통째로 `turn`도 돌려요.
fn box_label(number: &str, gtin: &str, x: f64, y: f64, turn: f64) -> [Value; 2] {
    let stripe = |raw: &str, format: &str, x: f64, y: f64, long: f64, high: f64| {
        let (s, c) = turn.to_radians().sin_cos();
        let (x, y) = (x * c - y * s, x * s + y * c);
        let w = ((long * c).abs() + (high * s).abs()) / 2.0;
        let h = ((long * s).abs() + (high * c).abs()) / 2.0;
        let (dx, dy) = (long * c / 2.0, long * s / 2.0);
        json!({"raw": raw, "format": format, "bbox": [x - w, y - h, x + w, y + h],
            "axis": [x - dx, y - dy, x + dx, y + dy]})
    };
    if number.len() == 10 {
        [
            stripe(&format!("S{number}"), "CODE_128", x, y, 300.0, 36.0),
            stripe(gtin, "EAN_13", x + 567.0, y - 63.0, 273.0, 75.0),
        ]
    } else {
        [
            stripe(&galaxy_raw(number), "CODE_128", x, y, 300.0, 36.0),
            stripe(gtin, "EAN_13", x + 171.0, y - 84.0, 159.0, 60.0),
        ]
    }
}

/// 그 번호의 갤럭시 네모 코드 원문(끝은 검사 글자).
fn galaxy_square(number: &str) -> String {
    checked(format!("AXE{number}"))
}

/// 갤럭시 바코드의 끝 검사 글자를 붙여요.
fn checked(body: String) -> String {
    const MARKS: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";
    let sum: usize = body.chars().map(|c| MARKS.find(c).unwrap()).sum();
    format!("{body}{}", MARKS.as_bytes()[sum % 43] as char)
}

/// 그 갤럭시 라벨(`box_label`)의 네모 코드.
fn square_code(number: &str, y: f64) -> Value {
    json!({"raw": galaxy_square(number), "format": "DATA_MATRIX",
        "bbox": [237.0, y - 1.0, 270.0, y + 32.0], "axis": [237.0, y + 15.0, 270.0, y + 15.0]})
}

/// 사진 한 장의 답에서 폰마다 상품 바코드와 의심.
fn shot(h: &Http, photo: &[Value]) -> Vec<(Value, Value)> {
    let v = ok(&h.post("/pc/api/intake/photo", &json!({ "photos": [photo] })));
    let rows = v["rows"].as_array().unwrap();
    rows.iter()
        .map(|r| (r["gtin"].clone(), r["gtin_doubt"].clone()))
        .collect()
}

/// 사진 한 장의 답: 번호마다 상품 바코드와 의심.
fn by_number(h: &Http, photo: &[Value]) -> BTreeMap<String, (Value, Value)> {
    let v = ok(&h.post("/pc/api/intake/photo", &json!({ "photos": [photo] })));
    let rows = v["rows"].as_array().unwrap();
    let pair = |r: &Value| (r["gtin"].clone(), r["gtin_doubt"].clone());
    rows.iter()
        .map(|r| (r["number"].as_str().unwrap().to_string(), pair(r)))
        .collect()
}

/// 바코드가 붙은 폰이 `n`대이고 모두 의심인지.
fn all_doubted(got: &[(Value, Value)], n: usize) -> bool {
    got.len() == n
        && got
            .iter()
            .all(|(gtin, doubt)| gtin.is_string() && *doubt == true)
}

#[test]
fn intake_photo_groups_barcodes_into_phones() {
    let ts = TestServer::start();
    let (_, blue) = pro(&ts);
    seed::model_key(&ts, "gtin", "0195951419190", blue);
    let ask =
        |h: &Http, photos: Value| ok(&h.post("/pc/api/intake/photo", &json!({ "photos": photos })));
    let apple = [
        bar("SQW3RT5YU8P", "CODE_128", 0.0, 0.0),
        bar("195951419190", "UPC_A", 567.0, -63.0),
        bar("490154203237518", "CODE_128", 0.0, 120.0),
        bar("https://example.com/doc", "QR_CODE", 0.0, 180.0),
    ];
    for (_, h) in everyone(&ts) {
        let v = ask(&h, json!([apple]));
        assert_eq!(
            v,
            json!({"rows": [{"brand": "apple", "number": "QW3RT5YU8P", "raw": "SQW3RT5YU8P",
                "format": "CODE_128", "gtin": "0195951419190", "gtin_doubt": false, "code": null,
                "code_one_colour": false}],
                "skipped": {"imei": 1, "other": 1, "photos": 0, "boxes": 0}, "boxes": [0]})
        );
        // 그대로 물어볼 수 있는 모양이에요
        let found = read(&h, v["rows"].as_array().unwrap().clone());
        assert_eq!(found[0]["verdict"], "new");
        assert_eq!(found[0]["model"]["model_id"], blue);
        assert_eq!(found[0]["how"], "gtin");
    }
    let h = ts.pc_staff("김시험");
    // 같은 폰을 두 장에 찍으면 한 대이고, 뒤 사진의 상품 바코드를 보태요
    let v = ask(
        &h,
        json!([[bar("SQW3RT5YU8P", "CODE_128", 0.0, 0.0)], apple, []]),
    );
    assert_eq!(v["rows"].as_array().unwrap().len(), 1);
    assert_eq!(v["rows"][0]["gtin"], "0195951419190");
    assert_eq!(v["rows"][0]["gtin_doubt"], false);
    // 줄 바코드의 모델 코드. 한 색인지는 몰라서 거짓이에요
    let v = ask(&h, json!([galaxy_label("1234567", 0.0, Some(GTIN))]));
    let r = &v["rows"][0];
    assert_eq!(
        (&r["brand"], &r["number"]),
        (&json!("samsung"), &json!("1234567"))
    );
    assert_eq!(r["code"], "SMA175AA");
    assert_eq!(r["code_one_colour"], false);
    assert_eq!(r["raw"], galaxy_raw("1234567"));
    // 번호가 없는 사진
    let v = ask(&h, json!([[bar(GTIN, "EAN_13", 0.0, 0.0)], []]));
    assert_eq!(
        v,
        json!({"rows": [], "skipped": {"imei": 0, "other": 1, "photos": 1, "boxes": 0}, "boxes": [null, 0]})
    );
    let v = ask(&h, json!([]));
    assert_eq!(
        v,
        json!({"rows": [], "skipped": {"imei": 0, "other": 0, "photos": 0, "boxes": 0}, "boxes": []})
    );
}

#[test]
fn intake_photo_counts_what_has_no_phone_number() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    // (읽은 폰 수, 폰 번호가 없는 사진 수, 번호보다 많은 상품 바코드 수, 그것을 사진마다 나눈 것: 폰 번호가 없는 사진은 null)
    let ask = |photos: Value| -> (usize, Value, Value, Value) {
        let v = ok(&h.post("/pc/api/intake/photo", &json!({ "photos": photos })));
        let skipped = &v["skipped"];
        (
            v["rows"].as_array().unwrap().len(),
            skipped["photos"].clone(),
            skipped["boxes"].clone(),
            v["boxes"].clone(),
        )
    };
    const IPHONE: &str = "0194253000006";
    const IPHONE2: &str = "0195951419190";
    let [one, mine] = box_label("QW3RT5YU8P", IPHONE, 0.0, 0.0, 0.0);
    // 번호가 가려진 상자: 상품 바코드와 IMEI만 읽혔어요
    let covered = |gtin: &str| {
        let [_, product] = box_label("GPTEST0001", gtin, 0.0, 400.0, 0.0);
        [product, bar("490154203237518", "CODE_128", 0.0, 460.0)]
    };
    // 두 장 가운데 한 장이 그래요
    assert_eq!(
        ask(json!([[one, mine], covered(IPHONE)])),
        (1, json!(1), json!(0), json!([0, null]))
    );
    // 한 장에 둘을 찍었고 하나가 그래요. 같은 모델이어도, 다른 모델이어도 자리로 세요
    for gtin in [IPHONE, IPHONE2] {
        let [product, imei] = covered(gtin);
        let photo = json!([one, mine, product, imei]);
        assert_eq!(
            ask(json!([photo])),
            (1, json!(0), json!(1), json!([1])),
            "{gtin}"
        );
        // 기울여 찍어도 그래요
        let [one, mine] = box_label("QW3RT5YU8P", IPHONE, 0.0, 0.0, 40.0);
        let [_, product] = box_label("GPTEST0001", gtin, 0.0, 240.0, 40.0);
        assert_eq!(ask(json!([[one, mine, product]])).2, json!(1), "{gtin}");
    }
    // 어느 사진인지도 알려 줘요. 폰 번호가 없는 사진은 상자로는 안 세요
    let [product, _] = covered(IPHONE);
    let [_, third] = box_label("GPTEST0002", IPHONE2, 0.0, 800.0, 0.0);
    assert_eq!(
        ask(json!([
            [one, mine, product, third],
            [bar(GTIN, "EAN_13", 0.0, 0.0), bar(GTIN2, "EAN_13", 0.0, 200.0)],
            galaxy_label("1234567", 0.0, Some(GTIN)),
            [one, mine, product],
        ])),
        (2, json!(1), json!(3), json!([2, null, 0, 1]))
    );
    // 번호를 다 읽었으면 없어요. 상품 바코드가 가려진 상자도요
    let [two, _] = box_label("GPTEST0001", IPHONE, 0.0, 400.0, 0.0);
    for photo in [json!([one, mine, two, product]), json!([one, mine, two]), json!([one])] {
        let got = ask(json!([photo]));
        assert_eq!((got.1, got.2), (json!(0), json!(0)), "{photo}");
    }
    // 상자 하나의 상품 바코드가 같은 자리에서 두 번 읽힌 것이에요
    let again = json!({"raw": "194253000006", "format": "UPC_A", "bbox": [435.0, -98.0, 700.0, -30.0]});
    assert_eq!(ask(json!([[one, mine, again]])).2, json!(0));
    // 자리를 모르면 값이 같은 것은 하나로 봐요
    let nowhere = |gtin: &str| json!({"raw": gtin, "format": "EAN_13", "bbox": [0, 0, 0, 0]});
    assert_eq!(ask(json!([[one, nowhere(IPHONE), nowhere(IPHONE)]])).2, json!(0));
    assert_eq!(ask(json!([[one, nowhere(IPHONE), nowhere(IPHONE2)]])).2, json!(1));
    // 송장 번호의 13자리도 검사 숫자가 우연히 맞을 수 있어요
    assert_eq!(
        ask(json!([[one, mine, bar(GTIN, "CODE_128", 0.0, 400.0)]])).2,
        json!(0)
    );
    // 못 쓰는 글만 읽힌 사진도 폰 번호가 없는 사진이고, 아무것도 안 읽힌 사진은 아니에요
    let odd = bar(&"가".repeat(300), "QR_CODE", 0.0, 0.0);
    assert_eq!(
        ask(json!([[odd], [], [one]])),
        (1, json!(1), json!(0), json!([null, 0, 0]))
    );
}

#[test]
fn intake_photo_doubts_mixed_product_barcodes() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let doubts = |photo: Vec<Value>| -> Vec<(Value, Value)> {
        let v = ok(&h.post("/pc/api/intake/photo", &json!({ "photos": [photo] })));
        let rows = v["rows"].as_array().unwrap();
        rows.iter()
            .map(|r| (r["gtin"].clone(), r["gtin_doubt"].clone()))
            .collect()
    };
    let two = |a: Option<&str>, b: Option<&str>| {
        let mut out = galaxy_label("1234567", 0.0, a);
        out.extend(galaxy_label("7654321", 1000.0, b));
        out
    };
    let other = "8800000000046";
    let (yes, no) = (json!(true), json!(false));
    // 저마다 제 라벨에 있으면 믿어요
    assert_eq!(
        doubts(two(Some(GTIN), Some(other))),
        [(json!(GTIN), no.clone()), (json!(other), no.clone())]
    );
    assert_eq!(
        doubts(two(Some(GTIN), Some(GTIN))),
        [(json!(GTIN), no.clone()), (json!(GTIN), no.clone())],
        "같은 모델 둘"
    );
    // 옆 상자의 것을 못 읽었어도, 제 라벨에 있는 것은 제 것이에요
    assert_eq!(
        doubts(two(Some(GTIN), None)),
        [(json!(GTIN), no.clone()), (Value::Null, no.clone())]
    );
    // 라벨 밖에 하나가 더 있어도 그대로예요
    let mut three = two(Some(GTIN), Some(other));
    three.push(bar(GTIN, "EAN_13", 0.0, 1300.0));
    assert_eq!(
        doubts(three),
        [(json!(GTIN), no.clone()), (json!(other), no.clone())]
    );
    // 한 라벨에 서로 다른 것이 둘이면 어느 것인지 몰라요. 옆 상자는 그대로예요
    let [_, close] = box_label("1234567", other, 0.0, 20.0, 0.0);
    for (b, second) in [(None, Value::Null), (Some(GTIN), json!(GTIN))] {
        let mut heaped = two(Some(GTIN), b);
        heaped.push(close.clone());
        let got = doubts(heaped);
        assert_eq!((&got[0].1, &got[1]), (&yes, &(second, no.clone())));
    }
    let mut one = galaxy_label("1234567", 0.0, Some(GTIN));
    one.push(close);
    assert_eq!(doubts(one)[0].1, yes);
    // 갤럭시 라벨에 아이폰 상자의 바코드
    assert_eq!(
        doubts(galaxy_label("1234567", 0.0, Some("0195951419190"))),
        [(json!("0195951419190"), yes.clone())]
    );
    // 번호의 바로 아래에 있는 것은 아래 상자의 것일 수 있어요
    let below = |gtin: &str| {
        let mut out = galaxy_label("1234567", 0.0, None);
        out.push(bar(gtin, "EAN_13", 0.0, 60.0));
        out
    };
    assert_eq!(doubts(below(GTIN)), [(json!(GTIN), yes.clone())]);
    // 읽는 방향이 없으면(옛 화면) 제 라벨에 있는지 몰라요
    for cell in [0, 1] {
        let mut lost = galaxy_label("1234567", 0.0, Some(GTIN));
        lost[cell].as_object_mut().unwrap().remove("axis");
        assert_eq!(doubts(lost), [(json!(GTIN), yes.clone())], "{cell}");
    }
    // 두 장에서 서로 다르게 읽혔을 때도 몰라요
    let v = ok(&h.post(
        "/pc/api/intake/photo",
        &json!({"photos": [
            galaxy_label("1234567", 0.0, Some(GTIN)), galaxy_label("1234567", 0.0, Some(other))]}),
    ));
    assert_eq!(v["rows"][0]["gtin_doubt"], true);
    // 못 믿던 것이 다른 사진에서 또렷하면 그것을 써요
    let v = ok(&h.post(
        "/pc/api/intake/photo",
        &json!({"photos": [below(GTIN), galaxy_label("1234567", 0.0, Some(other))]}),
    ));
    assert_eq!(v["rows"][0]["gtin"], other);
    assert_eq!(v["rows"][0]["gtin_doubt"], false);
}

/// 개수가 맞아도 남의 것일 수 있어요: 제 라벨에 없는 것은 의심이에요.
#[test]
fn intake_photo_doubts_a_barcode_of_the_next_box() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let boxes = [("1234567", GTIN), ("7654321", GTIN2), ("1000006", GTIN3)];
    // 쌓은 상자 셋에서 1번의 상품 바코드와 2번의 번호를 못 읽었어요. 3번은 제 것이 보여요
    for pitch in [132.0, 160.0, 195.0] {
        for turn in [-20.0, -6.0, 0.0, 9.0, 90.0, 180.0] {
            let [a, b, c] = [0, 1, 2].map(|i| {
                let (number, gtin) = boxes[i];
                box_label(number, gtin, 0.0, i as f64 * pitch, turn)
            });
            let got = by_number(&h, &[&a[..1], &b[1..], &c].concat());
            let what = format!("사이 {pitch} · {turn}도: {got:?}");
            assert_eq!(got["1234567"], (json!(GTIN2), json!(true)), "{what}");
            assert_eq!(got["1000006"], (json!(GTIN3), json!(false)), "{what}");
        }
    }
    // 나란한 두 상자 가운데 하나가 거꾸로 놓였어도 저마다 제 라벨의 것이에요
    for gap in [450.0, 480.0, 520.0] {
        let a = box_label("1234567", GTIN, 0.0, 0.0, 0.0);
        let b = box_label("7654321", GTIN2, -gap, 0.0, 180.0);
        let got = by_number(&h, &[a, b].concat());
        let what = format!("사이 {gap}: {got:?}");
        assert_eq!(got["1234567"], (json!(GTIN), json!(false)), "{what}");
        assert_eq!(got["7654321"], (json!(GTIN2), json!(false)), "{what}");
    }
}

/// 진짜 라벨은 상품 바코드가 번호의 오른쪽 위예요. 사진 끝이 잘려서 보이는 짝이 한 칸씩 밀려도 남의 것은 의심이에요.
#[test]
fn intake_photo_doubts_pairs_shifted_by_one_box() {
    const APPLE: &str = "0195951419190";
    const APPLE2: &str = "0195951419183";
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    for turn in [-9.0, -5.0, 0.0, 5.0, 9.0, 90.0, 175.0, 180.0, 185.0, 270.0] {
        // 붙여서 나란히 놓은 아이폰: 상품 바코드는 제 번호보다 오른쪽 상자의 번호에 더 가까워요
        let row: Vec<Value> = [
            ("QW3RT5YU8P", APPLE),
            ("GPTEST0001", APPLE2),
            ("GPTEST0002", APPLE),
        ]
        .iter()
        .enumerate()
        .flat_map(|(i, (number, gtin))| box_label(number, gtin, i as f64 * 1050.0, 0.0, turn))
        .collect();
        // 가운데 상자는 제 것이 보이고, 오른쪽 상자는 제 것이 잘려서 가운데 상자의 것뿐이에요
        let got = by_number(&h, &row[1..5]);
        let what = format!("아이폰 {turn}도: {got:?}");
        assert_eq!(got["GPTEST0001"], (json!(APPLE2), json!(false)), "{what}");
        assert_eq!(got["GPTEST0002"], (json!(APPLE2), json!(true)), "{what}");
        // 쌓아 놓은 갤럭시: 위 상자의 상품 바코드와 아래 상자의 번호가 잘렸어요
        let [top, _] = box_label("1234567", GTIN, 0.0, 0.0, turn);
        let [_, bottom] = box_label("7654321", GTIN2, 0.0, 186.0, turn);
        let got = shot(&h, &[top, bottom]);
        assert!(all_doubted(&got, 1), "갤럭시 {turn}도: {got:?}");
    }
    // 폰 하나 · 바코드 하나로 보여도, 옆 상자 쪽에 있으면 의심이에요
    let [_, left] = box_label("QW3RT5YU8P", APPLE, 0.0, 0.0, 0.0);
    let [right, _] = box_label("GPTEST0001", APPLE2, 1050.0, 0.0, 0.0);
    assert!(all_doubted(&shot(&h, &[left, right]), 1));
    // 번호가 네모 코드로만 읽힌 상자가 있으면, 그 상자의 것이 옆 상자의 라벨에 있어 보일 수 있어서 모두 의심이에요
    let [_, own] = box_label("0000001", GTIN2, 0.0, 250.0, 0.0);
    let mut two = box_label("1234567", GTIN, 0.0, 0.0, 0.0).to_vec();
    two.extend([square_code("0000001", 250.0), own]);
    assert!(all_doubted(&shot(&h, &two), 2));
}

/// 한 회사의 상품 바코드 값이 한 가지뿐이면(같은 모델 상자를 쌓아 찍은 것) 네모 코드로만 읽힌 상자가 섞여도 묻지 않아요. 제 상품
/// 바코드가 안 보이는 상자는 다른 모델일 수 있어서 그대로 의심이에요.
#[test]
fn intake_photo_asks_nothing_about_boxes_of_one_model() {
    const APPLE: &str = "0195951419190";
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let numbers = ["1234567", "0000001", "7654321"];
    // 쌓은 상자 셋. 둘째 상자는 흐려서 네모 코드로만 읽혔어요
    let stack = |second: &str| -> Vec<Value> {
        let [_, own] = box_label(numbers[1], second, 0.0, 160.0, 0.0);
        let mut all = box_label(numbers[0], GTIN, 0.0, 0.0, 0.0).to_vec();
        all.extend([square_code(numbers[1], 160.0), own]);
        all.extend(box_label(numbers[2], GTIN, 0.0, 320.0, 0.0));
        all
    };
    let mut photo = stack(GTIN);
    let without = |lost: &[usize]| {
        let seen = photo.iter().enumerate().filter(|(i, _)| !lost.contains(i));
        let got = by_number(&h, &seen.map(|(_, b)| b.clone()).collect::<Vec<_>>());
        numbers.map(|n| got.get(n).cloned())
    };
    let sure = Some((json!(GTIN), json!(false)));
    let doubt = Some((json!(GTIN), json!(true)));
    assert_eq!(without(&[]), [sure.clone(), sure.clone(), sure.clone()]);
    assert_eq!(without(&[0, 1, 4, 5]), [None, sure.clone(), None]);
    // 첫 상자의 상품 바코드가 사진 끝에 잘렸어요: 그 상자만 의심이에요
    assert_eq!(without(&[1]), [doubt.clone(), sure.clone(), sure.clone()]);
    // 끝 상자의 번호도 잘려서 번호 둘 · 상품 바코드 둘로 수가 맞을 때도 그래요
    assert_eq!(without(&[1, 4]), [doubt, sure.clone(), None]);
    // 회사마다 따로 봐요: 옆에 아이폰이 있어도 갤럭시는 한 모델이고, 서로의 것이 안 붙어요
    photo.extend(box_label("QW3RT5YU8P", APPLE, 1000.0, 0.0, 0.0));
    let got = by_number(&h, &photo);
    assert!(numbers.iter().all(|n| got.get(*n) == sure.as_ref()));
    assert_eq!(got["QW3RT5YU8P"], (json!(APPLE), json!(false)));
    // 모델이 섞였으면, 네모 코드로만 읽힌 상자가 있을 때는 아무것도 확실하지 않아요
    let mut mixed = by_number(&h, &stack(GTIN2)).into_values();
    assert!(mixed.all(|(gtin, doubt)| gtin.is_null() || doubt == true));
}

/// 가지런히 찍은 사진은 기울거나 뒤집혀도 묻지 않아요.
#[test]
fn intake_photo_trusts_real_labels_in_a_row_or_a_stack() {
    const APPLE: &str = "0195951419190";
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let trusted = |photo: &[Value], want: &[&str], what: &str| {
        let mut got = shot(&h, photo);
        got.sort_by_key(|(gtin, _)| gtin.to_string());
        let want: Vec<(Value, Value)> = want.iter().map(|g| (json!(g), json!(false))).collect();
        assert_eq!(got, want, "{what}");
    };
    for turn in [-2.0, 0.0, 4.0, 88.0, 90.0, 94.0, 180.0, 270.0] {
        let stack = [
            box_label("1234567", GTIN, 0.0, 0.0, turn),
            box_label("7654321", GTIN2, 5.0, 190.0, turn),
            box_label("1000006", GTIN2, -5.0, 380.0, turn),
            box_label("1000007", GTIN3, 0.0, 570.0, turn),
        ]
        .concat();
        let want = [GTIN2, GTIN2, GTIN3, GTIN];
        trusted(&stack, &want, &format!("쌓은 갤럭시 {turn}도"));
        // 손으로 놓은 줄은 조금 삐뚤어요. 비스듬히 놓은 상자는 같은 줄이 아니에요
        for down in [-400.0, -20.0, 30.0, 400.0] {
            let row = [
                box_label("QW3RT5YU8P", APPLE, 0.0, 0.0, turn),
                box_label("GPTEST0001", APPLE, 1250.0, down, turn),
                box_label("GPTEST0002", APPLE, 2500.0, down * 2.0, turn),
            ]
            .concat();
            trusted(&row, &[APPLE; 3], &format!("아이폰 {turn}도 · {down}"));
        }
    }
    // 한 대만 찍은 사진은 많이 기울어도 돼요
    for turn in [-40.0, -20.0, 20.0, 40.0] {
        for (number, gtin) in [("QW3RT5YU8P", APPLE), ("1234567", GTIN)] {
            let one = box_label(number, gtin, 0.0, 0.0, turn);
            trusted(&one, &[gtin], &format!("{number} {turn}도"));
        }
    }
}

/// 정해진 씨앗에서 나오는 아무 수. 시험할 때마다 같은 사진이에요.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, from: f64, to: f64) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        from + (to - from) * ((self.0 >> 11) as f64 / (1u64 << 53) as f64)
    }

    fn one_in(&mut self, n: f64) -> bool {
        self.roll(0.0, n) < 1.0
    }

    fn pick<T: Copy>(&mut self, of: &[T]) -> T {
        of[self.roll(0.0, of.len() as f64) as usize]
    }
}

/// 진짜 라벨의 바코드들: 원문 · 형식 · 네모(번호 바코드의 가운데가 0, 0). 상자 사진에서 잰 것이고 core의 `same_label.rs`와
/// 같아요. 갤럭시는 A17이거나 더 작은 S947N(`small`)이에요.
fn real_label(number: &str, gtin: &str, small: bool) -> Vec<(String, &'static str, [f64; 4])> {
    let line = |raw: &str, at: [f64; 4]| (raw.to_string(), "CODE_128", at);
    let product = |at: [f64; 4]| (gtin.to_string(), "EAN_13", at);
    if number.len() == 10 {
        return vec![
            product([470.0, -83.5, 768.0, -55.5]),
            line("490154203237518", [469.0, -11.5, 846.0, 16.5]),
            line(&format!("S{number}"), [-164.0, -10.5, 164.0, 10.5]),
            line("352593000000016", [-168.0, 54.5, 210.0, 85.5]),
        ];
    }
    let square = |raw: String, at: [f64; 4]| (raw, "DATA_MATRIX", at);
    if small {
        let raw = checked(format!("CT85M{number}"));
        return vec![
            product([308.0, -363.0, 1032.0, -267.0]),
            line(&raw, [-684.0, -48.0, 684.0, 48.0]),
            line(&raw, [-684.0, 157.0, 684.0, 253.0]),
            square(
                checked(format!("AXS{number}")),
                [1097.0, -28.0, 1235.0, 110.0],
            ),
        ];
    }
    vec![
        product([640.0, -461.0, 1528.0, -355.0]),
        line(&galaxy_raw(number), [-837.0, -51.0, 837.0, 51.0]),
        line(&galaxy_raw(number), [-837.0, 119.0, 837.0, 219.0]),
        square(galaxy_square(number), [1323.0, -7.0, 1506.0, 173.0]),
    ]
}

/// 놓인 상자 하나: 번호 바코드의 자리와 돌아간 각도. 갤럭시는 앞으로 나온 만큼과 앞면의 위 · 아래 끝도 있어요.
struct Put {
    number: String,
    gtin: &'static str,
    small: bool,
    at: (f64, f64),
    turn: f64,
    out: f64,
    face: (f64, f64),
}

impl Put {
    fn spot(&self, (x, y): (f64, f64)) -> (f64, f64) {
        let (s, c) = self.turn.sin_cos();
        (self.at.0 + x * c - y * s, self.at.1 + x * s + y * c)
    }
}

/// 사진에 보이는 바코드 하나: 원문 · 형식 · 감싼 네모(가로 · 세로) · 읽는 방향의 두 끝.
type Shown = (String, &'static str, [[f64; 2]; 2], [(f64, f64); 2]);

/// 아무렇게나 찍은 사진 한 장: 갤럭시는 앞뒤로 들쭉날쭉 쌓고 아이폰은 늘어놓거나 계단처럼 겹쳐 쌓고, 아무 쪽으로나 돌리고 위나 아래에서
/// 비스듬히 보고, 아무 데나 자르고, 몇 개는 못 읽어요. 번호마다 제 상품 바코드는 `own`에 적어요.
fn any_photo(d: &mut Dice, first: usize, own: &mut BTreeMap<String, String>) -> Vec<Value> {
    let apple = d.one_in(3.0);
    // 겹쳐 쌓으면 위 상자의 끝(일련번호에서 edge만큼 아래)까지 가려져서, 아래 상자는 상품 바코드부터 안 보여요
    let (stairs, edge) = (apple && d.one_in(2.0), d.roll(105.0, 197.0));
    let gtins = if apple {
        ["0195951419190", "0195951419183", "0195951419176"]
    } else {
        [GTIN, GTIN2, GTIN3]
    };
    // 같은 모델만 있는 더미가 많고, 거기에 다른 모델이 하나 끼기도 해요
    let (one_model, same, odd) = (d.one_in(2.0), d.pick(&gtins), d.roll(0.0, 12.0) as usize);
    let (mut boxes, mut next) = (Vec::new(), 0.0);
    for i in 0..d.roll(2.0, 7.0) as usize {
        let small = d.one_in(2.0);
        // 손으로 놓아서 저마다 삐뚤어요. 겹쳐 놓는 아이폰은 더 돌아가요
        let turn = if apple { 10.0 } else { 2.0 };
        let turn = d.roll(-turn, turn).to_radians();
        let off = d.roll(-0.1, 0.1) * if apple { 328.0 } else { 1674.0 };
        let (mut at, mut out, mut face) = ((off, next), 0.0, (0.0, 0.0));
        if stairs {
            next += edge + d.roll(16.0, 197.0);
        } else if apple {
            at = (next, off);
            next += d.roll(1150.0, 1380.0);
        } else {
            // 라벨은 앞면의 한가운데에 있어요. 앞뒤로는 3cm까지 어긋나요
            let (thick, down) = if small {
                (d.roll(602.0, 752.0), 109.0)
            } else {
                (d.roll(1037.0, 1088.0), 134.0)
            };
            at.1 = next + thick / 2.0 + down;
            face = (next, next + thick);
            out = d.roll(-480.0, 480.0);
            next += thick;
        }
        let number = if apple {
            format!("GPTEST{:04}", first + i)
        } else {
            (1_000_000 + first + i).to_string()
        };
        let gtin = if one_model && i != odd {
            same
        } else {
            d.pick(&gtins)
        };
        own.insert(number.clone(), gtin.to_string());
        boxes.push(Put {
            number,
            gtin,
            small,
            at,
            turn,
            out,
            face,
        });
    }
    let tilt = if apple { 20.0 } else { 40.0 };
    let tilt = d.roll(-tilt, tilt).to_radians();
    let hidden = |i: usize, (x, y): (f64, f64)| {
        if stairs {
            let up = &boxes[i.saturating_sub(1)];
            let down = (y - up.at.1) * up.turn.cos() - (x - up.at.0) * up.turn.sin();
            return i > 0 && down < edge;
        }
        // 카메라로 가는 길에 더 나온 상자의 앞면이 있으면 가려요
        boxes.iter().enumerate().any(|(j, b): (usize, &Put)| {
            let ahead = b.out - boxes[i].out;
            let y = y - ahead * tilt.tan();
            ahead > 0.0 && ((j < i && y < b.face.1) || (j > i && y > b.face.0))
        })
    };
    let miss = d.pick(&[0.0, 0.1, 0.25]);
    let (s, c) = d.roll(-180.0, 180.0).to_radians().sin_cos();
    let (wide, high, size) = (d.roll(0.94, 1.0), tilt.cos(), d.roll(0.2, 1.5));
    let mut seen: Vec<Shown> = Vec::new();
    for (i, b) in boxes.iter().enumerate() {
        // 줄 바코드가 흐려서 네모 코드로만 읽히는 상자도 있어요
        let (blurred, from) = (!apple && d.one_in(6.0), seen.len());
        for (raw, format, [l, t, r, u]) in real_label(&b.number, b.gtin, b.small) {
            let four = [(l, t), (r, t), (r, u), (l, u)].map(|p| b.spot(p));
            let ends = [l, r].map(|x| b.spot((x, (t + u) / 2.0)));
            // 줄 바코드는 절반만 보여도 읽히고 네모 코드는 다 보여야 읽혀요
            let whole = format == "DATA_MATRIX";
            let cut = if whole { &four[..] } else { &ends[..] };
            let cut = cut.iter().any(|p| hidden(i, *p));
            if cut || d.roll(0.0, 1.0) < miss || (blurred && format == "CODE_128") {
                continue;
            }
            let shot = |(x, y): (f64, f64)| {
                let (x, y) = (x * wide, y * high + b.out * tilt.sin());
                ((x * c - y * s) * size, (x * s + y * c) * size)
            };
            let (four, ends) = (four.map(shot), ends.map(shot));
            let least = |of: fn(&(f64, f64)) -> f64| four.iter().map(of).fold(f64::MAX, f64::min);
            let most = |of: fn(&(f64, f64)) -> f64| four.iter().map(of).fold(f64::MIN, f64::max);
            let at = [
                [least(|p| p.0), most(|p| p.0)],
                [least(|p| p.1), most(|p| p.1)],
            ];
            // 진짜 엔진은 위아래로 나란한 같은 번호를 하나로 합쳐요
            match seen[from..].iter_mut().find(|had| had.0 == raw) {
                Some((_, _, had, line)) => {
                    *had = [0, 1].map(|w| [had[w][0].min(at[w][0]), had[w][1].max(at[w][1])]);
                    *line = [0, 1].map(|e| {
                        let (a, b) = (line[e], ends[e]);
                        ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0)
                    });
                }
                None => seen.push((raw, format, at, ends)),
            }
        }
    }
    // 사진 끝에 걸린 바코드는 안 읽혀요
    for way in [0, 1] {
        if d.one_in(3.0) {
            let from = seen.iter().map(|b| b.2[way][0]).fold(f64::MAX, f64::min);
            let to = seen.iter().map(|b| b.2[way][1]).fold(f64::MIN, f64::max);
            let cut = d.roll(from, to);
            let (a, b) = d.pick(&[(from, cut), (cut, to)]);
            seen.retain(|bar| a <= bar.2[way][0] && bar.2[way][1] <= b);
        }
    }
    let shown = seen.iter().map(|(raw, format, [x, y], [a, b])| {
        json!({"raw": raw, "format": format, "bbox": [x[0], y[0], x[1], y[1]],
            "axis": [a.0, a.1, b.0, b.1]})
    });
    shown.collect()
}

/// 아무렇게나 찍은 사진 삼천 장에서, 묻지도 않고 남의 상품 바코드를 붙이는 일이 한 번도 없어요.
#[test]
fn intake_photo_never_gives_the_next_box_without_asking() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let mut d = Dice(0x9E37_79B9_7F4A_7C15);
    let (mut right, mut asked, mut none, mut wrong) = (0, 0, 0, Vec::new());
    for _ in 0..150 {
        let mut own = BTreeMap::new();
        let photos: Vec<Vec<Value>> = (0..20)
            .map(|i| any_photo(&mut d, i * 8, &mut own))
            .collect();
        let v = ok(&h.post("/pc/api/intake/photo", &json!({ "photos": photos })));
        for r in v["rows"].as_array().unwrap() {
            let mine = &own[r["number"].as_str().unwrap()];
            match (r["gtin"].as_str(), r["gtin_doubt"] == true) {
                (None, _) => none += 1,
                (_, true) => asked += 1,
                (Some(gtin), _) if gtin == mine => right += 1,
                _ => wrong.push(format!("{r} (제 것은 {mine})")),
            }
        }
    }
    let missed = wrong.len();
    let counts = format!("맞음 {right} · 물음 {asked} · 없음 {none} · 틀림 {missed}");
    println!("{counts}");
    assert!(wrong.is_empty(), "{counts}: {}", wrong[0]);
    assert!(right > 3_000, "{counts}");
}

/// 번호가 하나만 읽힌 사진도 멀리 있는 상품 바코드는 다른 상자 것일 수 있어요. 진짜 라벨에서는 상품 바코드 길이의 1.2~2.1배 떨어져 있어요.
#[test]
fn intake_photo_doubts_a_far_barcode_beside_one_number() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let moved = |bar: &Value, by: [f64; 2]| {
        let mut bar = bar.clone();
        for key in ["bbox", "axis"] {
            if let Some(at) = bar[key].as_array_mut() {
                for (i, v) in at.iter_mut().enumerate() {
                    *v = json!(v.as_f64().unwrap() + by[i % 2]);
                }
            }
        }
        bar
    };
    // 상품 바코드의 자리(번호 바코드에서)와 길이는 `box_label`의 것이에요
    for (number, gtin, at, long) in [
        ("1234567", GTIN, [171.0, -84.0], 159.0),
        ("QW3RT5YU8P", "0195951419190", [567.0, -63.0], 273.0),
    ] {
        let [code, product] = box_label(number, gtin, 0.0, 0.0, 0.0);
        let label = [code.clone(), product.clone()];
        assert_eq!(shot(&h, &label), [(json!(gtin), json!(false))], "제 라벨");
        let own = f64::hypot(at[0], at[1]) / long;
        for times in [4.0, 5.4] {
            let by = [0, 1].map(|i| at[i] * (times / own - 1.0));
            let far = [code.clone(), moved(&product, by)];
            let what = format!("{number} {times}배");
            assert_eq!(shot(&h, &far), [(json!(gtin), json!(true))], "{what}");
        }
        // 맨 아래 상자는 번호만, 위의 두 상자(서로 같은 모델)는 상품 바코드만 읽혔어요
        let up = [-190.0, -380.0].map(|y| moved(&product, [0.0, y]));
        let got = shot(&h, &[&[code], &up[..]].concat());
        assert!(all_doubted(&got, 1), "{number}: {got:?}");
    }
}

#[test]
fn intake_photo_checks_its_body() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let ask =
        |photos: Value| refused(&h.post("/pc/api/intake/photo", &json!({ "photos": photos })));
    let one = bar("SQW3RT5YU8P", "CODE_128", 0.0, 0.0);
    assert_eq!(
        refused(&h.post("/pc/api/intake/photo", &json!({}))),
        bad("photos")
    );
    assert_eq!(ask(json!({})), bad("photos"));
    assert_eq!(ask(json!(vec![Vec::<Value>::new(); 21])), bad("photos"));
    assert_eq!(ask(json!([[], {}])), bad("photos[1]"));
    assert_eq!(ask(json!([vec![one.clone(); 201]])), bad("photos[0]"));
    assert_eq!(ask(json!([["SQW3RT5YU8P"]])), bad("photos[0][0]"));
    for (cell, value) in [
        ("raw", json!(7)),
        ("format", Value::Null),
        ("format", json!("가".repeat(41))),
        ("bbox", Value::Null),
        ("bbox", json!([0, 0, 1])),
        ("bbox", json!([0, 0, 1, "2"])),
        ("bbox", json!([0, 0, 1, 1e300])),
        ("axis", json!([0, 0, 1])),
        ("axis", json!([0, 0, 1, "2"])),
        ("axis", json!([0, 0, 1, 1e300])),
        ("axis", json!({"x0": 0})),
        ("axis", json!("0,0,1,1")),
    ] {
        let mut b = one.clone();
        b[cell] = value.clone();
        assert_eq!(
            ask(json!([[one, b]])),
            bad(&format!("photos[0][1].{cell}")),
            "{value}"
        );
    }
    // 아주 긴 QR이나 이상한 글자가 있어도 나머지는 읽어요(그 바코드만 못 쓴 것으로 세요)
    let long = "가".repeat(300);
    let v = ok(&h.post(
        "/pc/api/intake/photo",
        &json!({"photos": [[one, bar(&long, "QR_CODE", 0.0, 300.0), bar("a\u{1d}b", "DATA_MATRIX", 0.0, 400.0)]]}),
    ));
    assert_eq!(v["rows"].as_array().unwrap().len(), 1);
    assert_eq!(
        v["skipped"],
        json!({"imei": 0, "other": 2, "photos": 0, "boxes": 0})
    );
    // 오른쪽부터 적힌 자리도 되고, 읽는 방향은 없어도 돼요
    let flipped =
        json!({"raw": "SQW3RT5YU8P", "format": "CODE_128", "bbox": [300, 40, 0, 0], "axis": null});
    let v = ok(&h.post(
        "/pc/api/intake/photo",
        &json!({"photos": [[flipped, bar("0195951419190", "EAN_13", 0.0, 60.0)]]}),
    ));
    assert_eq!(v["rows"][0]["gtin"], "0195951419190");
}

// ───────── [입고 완료] ─────────

/// 붙여 넣은 아이폰 한 줄.
fn line(number: &str, name: &str) -> Value {
    json!({"brand": "apple", "number": number, "via": "paste", "name": name, "carrier": "SKT"})
}

/// 직원이 [입고 완료]로 보내는 묶음(거래처 · 받은 방법만 고르고, 매장은 오늘 일하는 곳).
fn parcel(ts: &TestServer, units: Vec<Value>) -> Value {
    json!({
        "batch_id": ids::new_uuid_v4(),
        "supplier_id": seed::supplier_id(ts, "시험거래처"),
        "supplier_name": null,
        "receive_method": "parcel",
        "tracking_no": null,
        "note": null,
        "place_id": null,
        "place_reason": null,
        "units": units,
    })
}

/// 개통실 · 관리자의 묶음(매장을 꼭 골라요).
fn desk(ts: &TestServer, units: Vec<Value>) -> Value {
    with(
        parcel(ts, units),
        "place_id",
        json!(seed::place_id(ts, "창동")),
    )
}

fn with(mut v: Value, key: &str, x: Value) -> Value {
    v[key] = x;
    v
}

fn put(h: &Http, b: &Value) -> Resp {
    h.post("/pc/api/intake", b)
}

/// 그 묶음의 칸들.
fn batch_cells(ts: &TestServer, b: &Value, cols: &str) -> Vec<Sql> {
    let id = b["batch_id"].as_str().unwrap().to_string();
    ts.read(|c| {
        let sql = format!("SELECT {cols} FROM batches WHERE batch_id = ?1");
        let mut st = c.prepare(&sql).unwrap();
        let n = st.column_count();
        st.query_row([id], |r| (0..n).map(|i| r.get(i)).collect())
            .unwrap()
    })
}

fn n(x: i64) -> Sql {
    Sql::Integer(x)
}

/// 들어온 묶음 · 폰 · 기록 · 모델 · 열쇠 · 글의 수(아무것도 안 바뀌었는지 볼 때).
fn everything(ts: &TestServer) -> Vec<i64> {
    [
        "SELECT COUNT(*) FROM batches",
        "SELECT COUNT(*) FROM units",
        "SELECT COUNT(*) FROM events WHERE kind <> 'obs_same_number_other_model'",
        "SELECT COUNT(*) FROM models",
        "SELECT COUNT(*) FROM model_names",
        "SELECT COUNT(*) FROM model_keys",
        "SELECT COUNT(*) FROM model_texts",
    ]
    .iter()
    .map(|sql| count(ts, sql))
    .collect()
}

#[test]
fn intake_staff_registers_where_they_work() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    seed::model_key(&ts, "gtin", GTIN, blue);
    ts.work_today("김시험", "창동");
    let h = ts.pc_staff("김시험");
    let mut scanned = json!({"brand": "samsung", "number": "1234567", "via": "scan",
        "raw": galaxy_raw("1234567"), "format": "CODE_128", "code": "SMA175AA",
        "code_one_colour": false, "carrier": "KT", "defect": true, "note": "상자 찌그러짐"});
    let mut shot = line("GPTEST0002", "");
    shot["via"] = json!("photo");
    shot["raw"] = json!("SGPTEST0002");
    shot["format"] = json!("CODE_128");
    shot["gtin"] = json!(GTIN);
    shot["gtin_doubt"] = json!(true);
    scanned["name"] = Value::Null;
    let mut typed = line("GPTEST0003", "아이폰 17 프로 256");
    typed["via"] = json!("typed");
    typed["model_id"] = json!(blue);
    let mut b = parcel(
        &ts,
        vec![
            line("GPTEST0001", " 아이폰17프로 256 실버 "),
            scanned,
            shot,
            typed,
        ],
    );
    b["tracking_no"] = json!("123-456");
    b["note"] = json!("한 상자");
    // 화면의 빈 칸은 빈 글로 와도 돼요
    b["supplier_name"] = json!("");
    b["place_reason"] = json!(" ");
    let v = ok(&put(&h, &b));
    let place = json!({"place_id": seed::place_id(&ts, "창동"), "name": "창동"});
    let now = ts.state.clock.now_ms();
    for (key, want) in [
        ("batch_id", b["batch_id"].clone()),
        ("unit_count", json!(4)),
        ("place", place),
        ("registered_by", json!("다산 김시험 · 창동")),
        ("registered_label", json!("다산 김시험")),
        ("registered_at", json!(now)),
        ("flags", json!([])),
        ("state", json!("pending")),
        ("missing_photos", json!([])),
        ("can_confirm", json!(false)),
    ] {
        assert_eq!(v[key], want, "{key}");
    }
    assert_eq!(
        batch_cells(
            &ts,
            &b,
            "reg_name, reg_role, reg_display, app_version, declared_count, unit_count, count_reason,
             phone_registered_at, clock_offset_ms, received_at, test, tracking_no, note, place_reason,
             supplier_name, payment"
        ),
        [
            t("김시험"),
            t("staff"),
            t("다산 김시험 · 창동"),
            t("pc"),
            n(4),
            n(4),
            Sql::Null,
            n(now),
            n(0),
            n(now),
            n(0),
            t("123-456"),
            t("한 상자"),
            Sql::Null,
            Sql::Null,
            t("여신"),
        ]
    );
    assert_ne!(
        batch_cells(&ts, &b, "reg_gen, reg_device_id"),
        [Sql::Null, Sql::Null]
    );
    let want =
        "state, model_id, via, name_text, read_how, raw, format, carrier, defect, note, cost";
    let unit = |number: &str| cells(&ts, number, want);
    let row =
        |model: Sql, via: &str, name: Sql, how: &str, raw: Sql, format: Sql, rest: [Sql; 4]| {
            let mut out = vec![t("pending"), model, t(via), name, t(how), raw, format];
            out.extend(rest);
            out
        };
    let plain = || [t("SKT"), n(0), Sql::Null, Sql::Null];
    assert_eq!(
        unit("GPTEST0001"),
        row(
            n(silver),
            "paste",
            t("아이폰17프로 256 실버"),
            "manual",
            Sql::Null,
            Sql::Null,
            plain()
        )
    );
    assert_eq!(
        unit("1234567"),
        row(
            Sql::Null,
            "scan",
            Sql::Null,
            "auto",
            t(&galaxy_raw("1234567")),
            t("CODE_128"),
            [t("KT"), n(1), t("상자 찌그러짐"), Sql::Null]
        )
    );
    assert_eq!(
        unit("GPTEST0002"),
        row(
            Sql::Null,
            "photo",
            Sql::Null,
            "photo",
            t("SGPTEST0002"),
            t("CODE_128"),
            plain()
        ),
        "의심스러운 상품 바코드로는 모델을 정하지 않아요"
    );
    assert_eq!(
        unit("GPTEST0003"),
        row(
            n(blue),
            "typed",
            t("아이폰 17 프로 256"),
            "manual",
            Sql::Null,
            Sql::Null,
            plain()
        )
    );
    assert_eq!(
        cells(&ts, "GPTEST0002", "gtin, gtin_doubt"),
        [t(GTIN), n(1)]
    );
    assert_eq!(cells(&ts, "1234567", "code"), [t("SMA175AA")]);
    assert_eq!(
        app_model(&ts, "GPTEST0003"),
        json!({"model": "아이폰 17 프로", "colour": null, "capacity": "256GB"})
    );
    // 직원이 고른 모델은 그 폰만이에요: 아무것도 기억하지 않아요
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_texts"), 0);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_keys"), 1);
    // 개통실의 확인 대기에 보여요
    let office = ts.pc_office("박시험");
    let id = b["batch_id"].as_str().unwrap();
    let list = office.get("/pc/api/batches").json();
    assert_eq!(list["batches"][0]["batch_id"], id);
    let view = office.get(&format!("/pc/api/batches/{id}")).json();
    assert_eq!(view["units"][0]["via"], "paste");
    assert_eq!(view["units"][0]["name_text"], "아이폰17프로 256 실버");
}

/// 그 묶음의 표시(`marks`). 목록과 묶음 보기가 같은 말을 해야 해요.
fn marks(h: &Http, batch_id: &Value) -> Value {
    let id = batch_id.as_str().unwrap();
    let list = h.get("/pc/api/batches?state=pending").json();
    let rows = list["batches"].as_array().unwrap();
    let row = rows.iter().find(|b| b["batch_id"] == id).unwrap();
    let view = h.get(&format!("/pc/api/batches/{id}")).json();
    assert_eq!(row["marks"], view["marks"]);
    row["marks"].clone()
}

/// 붙인 폰 · 찍은 폰 · 사진으로 읽은 폰은 손으로 친 것이 아니에요. 원문이 없어 서버가 `manual`로 적어 둔 것도요.
#[test]
fn only_numbers_a_hand_typed_are_marked_as_typed() {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let by = |number: &str, via: &str| with(line(number, ""), "via", json!(via));
    let b = parcel(
        &ts,
        vec![
            by("GPTEST0001", "paste"),
            by("GPTEST0002", "scan"),
            by("GPTEST0003", "photo"),
            by("GPTEST0004", "typed"),
        ],
    );
    ok(&put(&staff, &b));
    for number in ["GPTEST0001", "GPTEST0002", "GPTEST0003", "GPTEST0004"] {
        assert_eq!(cells(&ts, number, "read_how"), [t("manual")]);
    }
    assert_eq!(marks(&office, &b["batch_id"])["manual"], 1);

    // 앱: 붙인 것은 세지 않고, 손으로 친 것과 붙인 뒤에 고친 것은 지금처럼 세요
    let mut fixed = pasted("GPTEST0013", "");
    fixed["read"] = json!("corrected");
    fixed["original_number"] = json!("GPTEST0018");
    let units = vec![
        pasted("GPTEST0011", ""),
        body::unit_manual("GPTEST0012"),
        fixed,
    ];
    let r = app_register(&ts, &kim(&ts), units);
    assert_eq!(marks(&office, &ok(&r)["batch_id"])["manual"], 2);
}

#[test]
fn intake_staff_place_rules() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let place = |name: &str| json!(seed::place_id(&ts, name));
    let one = |number: &str| parcel(&ts, vec![line(number, "")]);
    let at = |b: &Value| {
        batch_cells(
            &ts,
            b,
            "place_id, place_reason, flag_place_changed, flag_place_guess",
        )
    };
    let id = |name: &str| n(seed::place_id(&ts, name));
    // 출근 전
    assert_eq!(
        refused(&put(&h, &one("GPTEST0001"))),
        (409, "not_working".into(), "".into())
    );
    assert_eq!(
        refused(&put(
            &h,
            &with(one("GPTEST0001"), "place_id", place("다산"))
        )),
        (409, "not_working".into(), "".into())
    );
    // 방금 출근했으면 기다리지 않고 돼요
    ts.advance(Duration::from_secs(60));
    ts.work_today("김시험", "창동");
    let b = one("GPTEST0001");
    ok(&put(&h, &b));
    assert_eq!(at(&b), [id("창동"), Sql::Null, n(0), n(0)]);
    // 일하는 매장을 그대로 고른 것은 바꾼 것이 아니에요
    let b = with(one("GPTEST0002"), "place_id", place("창동"));
    assert_eq!(ok(&put(&h, &b))["flags"], json!([]));
    // 다른 매장은 사유가 꼭 있어야 해요
    let other = with(one("GPTEST0003"), "place_id", place("다산"));
    assert_eq!(refused(&put(&h, &other)), bad("place_reason"));
    let blank = with(other.clone(), "place_reason", json!("  "));
    assert_eq!(refused(&put(&h, &blank)), bad("place_reason"));
    let b = with(other, "place_reason", json!("다산에서 받았어요"));
    let v = ok(&put(&h, &b));
    assert_eq!(v["flags"], json!(["place_changed"]));
    assert_eq!(v["place"]["name"], "다산");
    assert_eq!(at(&b), [id("다산"), t("다산에서 받았어요"), n(1), n(0)]);
    // 없는 매장 · 닫은 매장
    let shut = seed::place(&ts, "닫은 매장", 9);
    ts.write(|tx| tx.execute("UPDATE places SET active = 0 WHERE place_id = ?1", [shut]))
        .unwrap();
    for odd in [shut, 999_999] {
        let b = with(one("GPTEST0004"), "place_id", json!(odd));
        let b = with(b, "place_reason", json!("거기서 받았어요"));
        assert_eq!(refused(&put(&h, &b)), bad("place_id"));
    }
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM batches"), 3);
}

#[test]
fn intake_staff_whose_store_is_unknown() {
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    ts.work_today("김시험", "신규점");
    let b = parcel(&ts, vec![line("GPTEST0001", "")]);
    let r = put(&h, &b);
    assert_eq!((r.status, r.code().as_str()), (409, "place_unmapped"));
    assert_eq!(r.json()["error"]["store"], "신규점");
    // 매장을 골라 주면 돼요
    let b = with(b, "place_id", json!(seed::place_id(&ts, "다산")));
    let b = with(b, "place_reason", json!("새 매장이라 다산으로"));
    assert_eq!(ok(&put(&h, &b))["flags"], json!(["place_changed"]));

    // 출퇴근을 못 물으면: 오늘 받아 둔 값이 있으면 그 매장, '출근 전'으로 남은 값은 믿지 않아요
    let ts = TestServer::start();
    let h = ts.pc_staff("김시험");
    let one = |number: &str| parcel(&ts, vec![line(number, "")]);
    ts.door.set_op_mode("today", FakeMode::NoAnswer);
    let down = (503, "attendance_down".to_string(), "".to_string());
    assert_eq!(refused(&put(&h, &one("GPTEST0001"))), down);
    ts.door.set_op_mode("today", FakeMode::Normal);
    assert_eq!(
        refused(&put(&h, &one("GPTEST0001"))),
        (409, "not_working".into(), "".into())
    );
    ts.advance(Duration::from_secs(11 * 60));
    ts.door.set_op_mode("today", FakeMode::NoAnswer);
    assert_eq!(refused(&put(&h, &one("GPTEST0001"))), down);
    ts.door.set_op_mode("today", FakeMode::Normal);
    ts.work_today("김시험", "창동");
    ok(&put(&h, &one("GPTEST0001")));
    ts.advance(Duration::from_secs(11 * 60));
    ts.door.set_op_mode("today", FakeMode::NoAnswer);
    assert_eq!(ok(&put(&h, &one("GPTEST0002")))["place"]["name"], "창동");
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM batches"), 2);
}

#[test]
fn intake_office_and_admin_register() {
    let ts = TestServer::start();
    pro(&ts);
    ts.door.set_mode(FakeMode::NoAnswer);
    let mut n_ = 0;
    for (h, name, gen_blank, display, can) in [
        (
            ts.pc_office("박시험"),
            "박시험",
            false,
            "사무실(왕) 박시험",
            false,
        ),
        (ts.pc_admin(), "관리자", true, "관리자", true),
    ] {
        n_ += 1;
        let number = format!("GPTEST000{n_}");
        // 매장은 꼭 골라요(출퇴근은 묻지 않아요)
        let b = parcel(&ts, vec![line(&number, "아이폰 17 프로 256 실버")]);
        assert_eq!(refused(&put(&h, &b)), bad("place_id"));
        let b = with(b, "place_id", json!(seed::place_id(&ts, "다산")));
        let v = ok(&put(&h, &b));
        assert_eq!(v["registered_by"], display);
        assert_eq!(v["place"]["name"], "다산");
        assert_eq!(v["flags"], json!([]));
        assert_eq!(
            v["can_confirm"], can,
            "내가 넣은 묶음은 다른 사람이 확인해요"
        );
        // 답을 못 받아 같은 묶음을 다시 보내도 같은 말이에요
        assert_eq!(ok(&put(&h, &b))["can_confirm"], can);
        let gen = batch_cells(&ts, &b, "reg_gen").remove(0);
        assert_eq!(gen == t(""), gen_blank);
        assert_eq!(
            batch_cells(
                &ts,
                &b,
                "reg_name, reg_role, reg_label, app_version, place_reason, test"
            ),
            [t(name), t("office"), t(display), t("pc"), Sql::Null, n(0)]
        );
        // 말한 대로인지: 관리자만 제 묶음을 확인할 수 있어요
        let id = b["batch_id"].as_str().unwrap();
        let r = h.post(&format!("/pc/api/batches/{id}/confirm"), &json!({}));
        assert_eq!(r.status, if can { 200 } else { 403 }, "{}", r.json());
        // 확인한 묶음을 다시 보내면 지금 상태를 알려 줘요
        let again = ok(&put(&h, &b));
        assert_eq!(again["state"], if can { "confirmed" } else { "pending" });
        assert_eq!(again["can_confirm"], false);
        assert_eq!(again["receipt"], v["receipt"]);
    }
}

#[test]
fn intake_sent_again_stays_one_batch() {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let h = ts.pc_staff("김시험");
    let b = parcel(&ts, vec![line("GPTEST0001", ""), line("GPTEST0002", "")]);
    let first = ok(&put(&h, &b));
    // 답을 못 받아 다시 보낸 것은 처음 답이에요(그사이 퇴근해도, 본문이 달라도)
    ts.advance(Duration::from_secs(11 * 60));
    ts.door.clear_work(
        "김시험",
        &goodphone_server::clock::kst_date(ts.state.clock.now_ms()),
    );
    assert_eq!(ok(&put(&h, &b)), first);
    let other = with(b.clone(), "units", json!("이상한 것"));
    assert_eq!(ok(&put(&h, &other)), first);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM batches"), 1);

    // 두 번 눌러 같은 순간에 와도 한 묶음이고 둘 다 같은 답이에요
    ts.work_today("김시험", "창동");
    for round in 0..5 {
        let b = parcel(&ts, vec![line(&format!("GPTEST01{round:02}"), "")]);
        let answers: Vec<Value> = std::thread::scope(|s| {
            let sends: Vec<_> = (0..4).map(|_| s.spawn(|| ok(&put(&h, &b)))).collect();
            sends.into_iter().map(|t| t.join().unwrap()).collect()
        });
        assert!(answers.iter().all(|a| *a == answers[0]), "{answers:?}");
    }
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM batches"), 6);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM units"), 7);
}

#[test]
fn intake_blocked_number_puts_nothing() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("apple", "GPTEST0001", Some(silver))],
        "2026-12-01",
    );
    let h = ts.pc_office("박시험");
    let mut fresh = line("GPTEST0002", "");
    fresh["new_model"] = json!({"model_name": "새 모델", "colour": "블랙"});
    let mut have = line("GPTEST0001", "아이폰 17 프로 256 실버");
    have["model_id"] = json!(blue);
    have["picked"] = json!(true);
    have["cost"] = json!(1_000_000);
    let before = everything(&ts);
    let r = put(&h, &desk(&ts, vec![fresh.clone(), have]));
    assert_eq!((r.status, r.code().as_str()), (409, "batch_blocked"));
    assert_eq!(
        r.json()["error"]["units"],
        json!([{"brand": "apple", "number": "GPTEST0001", "verdict": "blocked_other_model",
            "message": "창동 재고에 이미 있어요(12/1 입고)",
            "where": {"state": "stock", "place_name": "창동", "in_date": "2026-12-01"}}])
    );
    assert_eq!(
        everything(&ts),
        before,
        "하나라도 막히면 아무것도 안 넣어요"
    );
    // 그 번호를 빼면 들어가요
    ok(&put(&h, &desk(&ts, vec![fresh])));
    // 같은 번호가 두 사람에게서 같은 순간에 와도 한 대예요
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let codes: Vec<u16> = std::thread::scope(|s| {
        let a = s.spawn(|| put(&staff, &parcel(&ts, vec![line("GPTEST0009", "")])).status);
        let b = s.spawn(|| put(&h, &desk(&ts, vec![line("GPTEST0009", "")])).status);
        vec![a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(codes.iter().filter(|c| **c == 200).count(), 1, "{codes:?}");
    assert_eq!(codes.iter().filter(|c| **c == 409).count(), 1, "{codes:?}");
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM units WHERE number = 'GPTEST0009'"
        ),
        1
    );
}

#[test]
fn intake_new_models_come_with_the_phones() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let h = ts.pc_office("박시험");
    let new = |number: &str, model: Value| with(line(number, ""), "new_model", model);
    let green = json!({"model_name": PRO, "colour": "코스믹 오렌지", "pet_name": "다른 이름", "capacity": "", "kind": null});
    let flip = json!({"model_name": "SM-F766N_256G", "colour": "블루", "pet_name": "Z 플립7", "capacity": "256G"});
    let before = everything(&ts);
    // 뒤 줄이 틀리면 앞 줄의 새 모델도 안 남아요
    let two = |second: Value| desk(&ts, vec![new("GPTEST0001", green.clone()), second]);
    for odd in [
        json!({"model_name": "새 모델"}),
        json!({"model_name": " ", "colour": "블랙"}),
        json!({"model_name": "새 모델", "colour": "가".repeat(61)}),
        json!({"model_name": "새 모델", "colour": "블랙", "capacity": 256}),
        json!({}),
        json!("새 모델"),
        json!([]),
    ] {
        let r = put(&h, &two(new("GPTEST0002", odd.clone())));
        assert_eq!(refused(&r), bad("units[1].new_model"), "{odd}");
    }
    let both = with(new("GPTEST0002", flip.clone()), "model_id", json!(silver));
    assert_eq!(refused(&put(&h, &two(both))), bad("units[1].new_model"));
    let r = put(
        &h,
        &two(with(
            line("GPTEST0002", ""),
            "carrier",
            json!("없는 통신사"),
        )),
    );
    assert_eq!((r.status, r.code().as_str()), (400, "bad_carrier"));
    assert_eq!(everything(&ts), before);

    let b = desk(
        &ts,
        vec![
            new("GPTEST0001", green.clone()),
            new("GPTEST0002", flip.clone()),
            new("GPTEST0003", green),
            line("GPTEST0004", "아이폰 17 프로 256 오렌지"),
        ],
    );
    ok(&put(&h, &b));
    let model = |number: &str| cells(&ts, number, "model_id").remove(0);
    let named = |number: &str| {
        let Sql::Integer(id) = model(number) else {
            return Vec::new();
        };
        ts.read(|c| {
            c.query_row(
                "SELECT n.model_name, n.pet_name, n.capacity, n.kind, m.colour FROM models m
                 JOIN model_names n ON n.model_name_id = m.model_name_id WHERE m.model_id = ?1",
                [id],
                |r| (0..5).map(|i| r.get::<_, Sql>(i)).collect(),
            )
            .unwrap()
        })
    };
    assert_eq!(
        named("GPTEST0001"),
        [
            t(PRO),
            t("아이폰 17 프로"),
            t("256G"),
            t("휴대폰"),
            t("코스믹 오렌지")
        ],
        "있는 모델명에 색만 더해요"
    );
    assert_eq!(
        named("GPTEST0002"),
        [
            t("SM-F766N_256G"),
            t("Z 플립7"),
            t("256G"),
            t("휴대폰"),
            t("블루")
        ]
    );
    assert_eq!(
        model("GPTEST0001"),
        model("GPTEST0003"),
        "같은 새 모델은 한 번만"
    );
    assert_eq!(
        model("GPTEST0004"),
        Sql::Null,
        "그때 표에 없던 색은 비워 둬요"
    );
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM models"), 4);
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'settings_changed' AND actor_name = '박시험'"
        ),
        3
    );
    // 직원은 새 모델을 못 만들어요
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let r = put(&staff, &parcel(&ts, vec![new("GPTEST0005", flip)]));
    assert_eq!(refused(&r), bad("units[0].new_model"));
}

/// 모델명이 같은데 용량이 다르면 다른 폰이에요(출고가도 달라요). 말없이 있는 줄에 붙이지 않고 할 일을 말해요.
#[test]
fn a_new_model_with_another_capacity_is_refused_with_what_to_do() {
    let ts = TestServer::start();
    let ultra = seed::model(&ts, "S26 울트라", "블랙", Some("256G"), None);
    seed::model(&ts, "SM-S942N_256G", "블랙", None, None);
    let xiaomi = seed::model(&ts, "샤오미 14T", "블랙", None, None);
    let h = ts.pc_office("박시험");
    ok(&put(&h, &desk(&ts, vec![galaxy("1000001", "")])));
    let name = |new: &Value| {
        let path = format!("/pc/api/units/{}/model", unit_id(&ts, "1000001"));
        h.post(&path, &json!({"new": new, "rebind": false}))
    };
    let intake = |new: &Value| {
        let unit = with(galaxy("1000002", ""), "new_model", new.clone());
        put(&h, &desk(&ts, vec![unit]))
    };
    let new = |name: &str, colour: &str, capacity: &str| json!({"model_name": name, "colour": colour, "capacity": capacity});
    let before = everything(&ts);
    for (model, capacity, want) in [
        ("S26 울트라", "512G", "S26 울트라(256GB). 512GB면"),
        ("S26 울트라", "1TB", "S26 울트라(256GB). 1TB면"),
        ("SM-S942N_256G", "512기가", "SM-S942N_256G(256GB). 512GB면"),
        ("샤오미 14T", "512GB", "샤오미 14T(용량 없음). 512GB면"),
    ] {
        let want = format!("이미 있는 모델명이에요: {want} 모델명에 용량을 같이 적어 주세요");
        for colour in ["블랙", "화이트"] {
            let new = new(model, colour, capacity);
            let r = name(&new);
            assert_eq!(refused(&r), bad("model_name"), "{new}");
            assert_eq!(r.json()["error"]["message"], want);
            let r = intake(&new);
            assert_eq!(refused(&r), bad("units[0].new_model"), "{new}");
            assert_eq!(r.json()["error"]["message"], want);
        }
    }
    assert_eq!(everything(&ts), before);
    assert_eq!(model_of(&ts, "1000001"), None);
    // 같은 용량을 다르게 적었거나 안 적었으면 있는 줄이에요
    for capacity in ["256G", "256gb", "256 기가", "256"] {
        let v = ok(&name(&new("S26 울트라", "블랙", capacity)));
        assert_eq!(v["model_id"], ultra, "{capacity:?}");
    }
    let v = ok(&name(
        &json!({"model_name": "샤오미 14T", "colour": "블랙"}),
    ));
    assert_eq!(v["model_id"], xiaomi);
    ok(&intake(&new("SM-S942N_256G", "블랙", "256G")));
    ok(&put(
        &h,
        &desk(
            &ts,
            vec![with(
                galaxy("1000003", ""),
                "new_model",
                new("S26 울트라", "블랙", ""),
            )],
        ),
    ));
    assert_eq!(model_of(&ts, "1000003"), Some(ultra));
    // 말한 대로 모델명에 용량을 적으면 새 줄이에요
    ok(&name(&new("S26 울트라 512G", "블랙", "512G")));
    let made = model_of(&ts, "1000001");
    assert!(made.is_some() && made != Some(ultra));
}

#[test]
fn intake_money_is_for_the_office() {
    let ts = TestServer::start();
    let priced = |number: &str, cost: Value| with(line(number, ""), "cost", cost);
    // 직원이 보낸 입고가 · 골랐다는 표시는 버려요(이상한 값이어도)
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let (silver, _) = pro(&ts);
    let mut sent = priced("GPTEST0001", json!("백만"));
    sent["picked"] = json!(true);
    sent["model_id"] = json!(silver);
    sent["gtin"] = json!(GTIN);
    let b = with(
        parcel(&ts, vec![sent, priced("GPTEST0002", json!(1000))]),
        "rebind",
        json!([format!("gtin:{GTIN}")]),
    );
    let v = ok(&put(&staff, &b));
    assert_eq!(forbidden_keys_in(&v), Vec::<String>::new());
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM units WHERE cost IS NOT NULL"),
        0
    );
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_keys"), 0);

    let h = ts.pc_office("박시험");
    let before = everything(&ts);
    for odd in [
        json!(-1),
        json!(100_000_001),
        json!("1000"),
        json!(1.5),
        json!(true),
    ] {
        let r = put(
            &h,
            &desk(
                &ts,
                vec![line("GPTEST0003", ""), priced("GPTEST0004", odd.clone())],
            ),
        );
        assert_eq!(refused(&r), bad("units[1].cost"), "{odd}");
    }
    assert_eq!(everything(&ts), before);
    let b = desk(
        &ts,
        vec![
            priced("GPTEST0003", json!(1_234_000)),
            priced("GPTEST0004", json!(0)),
            priced("GPTEST0005", Value::Null),
        ],
    );
    let v = ok(&put(&h, &b));
    assert_eq!(forbidden_keys_in(&v), Vec::<String>::new());
    let cost = |number: &str| cells(&ts, number, "cost, cost_auto");
    assert_eq!(cost("GPTEST0003"), [n(1_234_000), n(0)]);
    assert_eq!(cost("GPTEST0004"), [n(0), n(0)]);
    assert_eq!(cost("GPTEST0005")[0], Sql::Null);
    let set = ts.read(|c| {
        let sql = "SELECT u.number, e.actor_name, e.data FROM events e
                   JOIN units u ON u.unit_id = e.unit_id WHERE e.kind = 'cost_set' ORDER BY e.event_id";
        let mut st = c.prepare(sql).unwrap();
        let rows = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        });
        rows.unwrap().map(|r| r.unwrap()).collect::<Vec<_>>()
    });
    let set: Vec<(String, String, Value)> = set
        .into_iter()
        .map(|(number, who, data)| (number, who, serde_json::from_str(&data).unwrap()))
        .collect();
    let told = |number: &str, cost: i64| {
        let data = json!({"before": null, "after": cost, "auto": false});
        (number.to_string(), "박시험".to_string(), data)
    };
    assert_eq!(set, [told("GPTEST0003", 1_234_000), told("GPTEST0004", 0)]);
}

#[test]
fn intake_by_a_tester_is_a_test() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    ts.work_today("테스트", "다산");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("apple", "GPTEST0001", Some(silver))],
        "2026-12-01",
    );
    // 진짜 재고에 있는 번호도 시험 폰은 따로예요
    let staff = ts.pc_staff("테스트");
    let b = parcel(&ts, vec![line("GPTEST0001", "아이폰 17 프로 256 실버")]);
    let v = ok(&put(&staff, &b));
    assert_eq!(v["flags"], json!(["test"]));
    assert_eq!(batch_cells(&ts, &b, "test"), [n(1)]);
    assert_eq!(
        cells(&ts, "GPTEST0001", "test, model_id"),
        [n(1), n(silver)]
    );
    // 개통실의 시험하는 사람: 고른 것을 기억하지 않아요
    let office = ts.pc_office("박시험");
    ts.write(|tx| tx.execute("UPDATE sessions SET test = 1 WHERE name = '박시험'", []))
        .unwrap();
    let mut u = line("GPTEST0002", "S26 256 블랙");
    u["gtin"] = json!(GTIN);
    u["model_id"] = json!(silver);
    u["picked"] = json!(true);
    let b = desk(&ts, vec![u]);
    assert_eq!(ok(&put(&office, &b))["flags"], json!(["test"]));
    assert_eq!(batch_cells(&ts, &b, "test"), [n(1)]);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_texts"), 0);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_keys"), 0);
}

#[test]
fn intake_keeps_the_registration_rules() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let gone = seed::model(&ts, "지운 모델", "블랙", None, None);
    let idle = seed::supplier(&ts, "안 쓰는 거래처", None);
    ts.write(|tx| {
        tx.execute("UPDATE models SET deleted = 1 WHERE model_id = ?1", [gone])?;
        tx.execute(
            "UPDATE suppliers SET active = 0 WHERE supplier_id = ?1",
            [idle],
        )
    })
    .unwrap();
    let h = ts.pc_office("박시험");
    let before = everything(&ts);
    let whole = |key: &str, x: Value| {
        refused(&put(
            &h,
            &with(desk(&ts, vec![line("GPTEST0001", "")]), key, x),
        ))
    };
    let long = |n: usize| json!("가".repeat(n));
    for (key, x) in [
        ("batch_id", json!("1")),
        ("batch_id", Value::Null),
        ("supplier_id", Value::Null),
        ("supplier_id", json!(idle)),
        ("supplier_id", json!(999_999)),
        ("supplier_id", json!("1")),
        ("supplier_name", json!("새 거래처")),
        ("receive_method", json!("비행기")),
        ("receive_method", Value::Null),
        ("tracking_no", long(41)),
        ("note", long(201)),
        ("place_id", json!("창동")),
        ("place_id", json!(999_999)),
        ("rebind", json!("gtin:1")),
        ("rebind", json!([1])),
        ("units", json!([])),
        ("units", Value::Null),
        ("units", json!({})),
    ] {
        assert_eq!(whole(key, x.clone()), bad(key), "{key} {x}");
    }
    let one = |key: &str, x: Value| {
        let row = with(line("GPTEST0002", ""), key, x);
        refused(&put(&h, &desk(&ts, vec![line("GPTEST0001", ""), row])))
    };
    for (key, x) in [
        ("via", Value::Null),
        ("via", json!("app")),
        ("via", json!(1)),
        ("brand", json!("lg")),
        ("number", json!("")),
        ("name", long(121)),
        ("note", long(201)),
        ("carrier", json!(1)),
        ("defect", json!("예")),
        ("gtin", json!("123")),
        ("model_id", json!(gone)),
        ("model_id", json!(999_999)),
        ("model_id", json!(0)),
        ("model_id", json!("1")),
        ("picked", json!("예")),
    ] {
        assert_eq!(
            one(key, x.clone()),
            bad(&format!("units[1].{key}")),
            "{key} {x}"
        );
    }
    let r = put(
        &h,
        &desk(&ts, vec![line("GPTEST0001", ""), json!("GPTEST0002")]),
    );
    assert_eq!(refused(&r), bad("units[1]"));
    // 같은 번호 두 번 · 501대
    let r = put(
        &h,
        &desk(&ts, vec![line("GPTEST0001", ""), line("GPTEST0001", "")]),
    );
    assert_eq!(refused(&r), bad("units"));
    let many = (0..501).map(|n| line(&format!("GPT{n:07}"), "")).collect();
    assert_eq!(refused(&put(&h, &desk(&ts, many))), bad("units"));
    // 규칙에 안 맞는 번호와 통신사는 지금 글 그대로 줄마다 알려 줘요
    let r = put(
        &h,
        &desk(&ts, vec![line("GPTEST0001", ""), line("짧아요", "")]),
    );
    assert_eq!((r.status, r.code().as_str()), (400, "bad_number"));
    assert_eq!(r.json()["error"]["units"][0]["number"], "짧아요");
    let wrong = with(line("GPTEST0002", ""), "raw", json!("SGPTEST0003"));
    let r = put(&h, &desk(&ts, vec![wrong]));
    assert_eq!((r.status, r.code().as_str()), (400, "bad_number"));
    for carrier in [Value::Null, json!(""), json!("없는 통신사")] {
        let r = put(
            &h,
            &desk(&ts, vec![with(line("GPTEST0001", ""), "carrier", carrier)]),
        );
        assert_eq!((r.status, r.code().as_str()), (400, "bad_carrier"));
        assert_eq!(
            r.json()["error"]["units"][0]["message"],
            "통신사를 골라 주세요"
        );
    }
    assert_eq!(everything(&ts), before);
    // 목록에 없는 거래처는 이름으로, 통신사는 '모름'으로도 돼요
    let b = desk(
        &ts,
        vec![with(line("GPTEST0001", ""), "carrier", json!("unknown"))],
    );
    let b = with(
        with(b, "supplier_id", Value::Null),
        "supplier_name",
        json!(" 새 거래처 "),
    );
    ok(&put(&h, &b));
    assert_eq!(
        batch_cells(&ts, &b, "supplier_id, supplier_name"),
        [Sql::Null, t("새 거래처")]
    );
    // 갤럭시 번호에 아이폰 글: 안 골랐으면 비워 두고, 사람이 고른 것은 그대로 넣어요
    let galaxy = |number: &str| {
        with(
            line(number, "아이폰 17 프로 256 실버"),
            "brand",
            json!("samsung"),
        )
    };
    let b = desk(
        &ts,
        vec![
            galaxy("1234567"),
            with(galaxy("7654321"), "model_id", json!(silver)),
        ],
    );
    ok(&put(&h, &b));
    assert_eq!(cells(&ts, "1234567", "model_id"), [Sql::Null]);
    assert_eq!(cells(&ts, "7654321", "model_id"), [n(silver)]);
    // 로그인 · 다른 곳에서 온 요청 · 쓰기 멈춤
    let b = desk(&ts, vec![line("GPTEST0003", "")]);
    assert_eq!(put(&ts.pc(), &b).status, 401);
    assert_eq!(put(&h.without_header("Origin"), &b).code(), "bad_origin");
    ts.state.mode.set_moving(true);
    assert_eq!(put(&h, &b).status, 503);
}

#[test]
fn intake_does_not_look_like_an_app_version() {
    let ts = TestServer::start();
    let h = ts.pc_office("박시험");
    ok(&put(&h, &desk(&ts, vec![line("GPTEST0001", "")])));
    let devices = ts.pc_admin().get("/pc/api/devices").json();
    let devices = devices["devices"].as_array().unwrap();
    let mine: Vec<&Value> = devices.iter().filter(|d| d["person"] == "박시험").collect();
    assert_eq!(mine.len(), 1);
    assert_eq!(
        mine[0]["app_version"],
        Value::Null,
        "PC 줄에 '앱 pc'라고 나오지 않아요"
    );
}

#[test]
fn intake_registers_500_phones() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    pro(&ts);
    let h = ts.pc_office("박시험");
    let units: Vec<Value> = (0..500)
        .map(|i| {
            with(
                line(&format!("GPT{i:07}"), "아이폰 17 프로 256 실버"),
                "cost",
                json!(1000),
            )
        })
        .collect();
    let from = Instant::now();
    let v = ok(&put(&h, &desk(&ts, units)));
    let took = from.elapsed();
    assert_eq!(v["unit_count"], 500);
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM units WHERE model_id IS NOT NULL AND cost = 1000"
        ),
        500
    );
    println!("500대 넣기: {took:?}");
    assert!(took < Duration::from_secs(20), "{took:?}");
}

/// 입고가 · 출고가 · 결제가 있는 폰을 두고, 직원이 닿는 [입고하기] 주소를 모두 불러 봐요.
#[test]
fn staff_never_gets_money_from_the_intake_screen() {
    let ts = TestServer::start();
    pro(&ts);
    ts.write(|tx| {
        tx.execute("UPDATE model_names SET release_price = 3333333", [])?;
        tx.execute("UPDATE suppliers SET default_payment = '시험결제'", [])
    })
    .unwrap();
    let text = "아이폰 17 프로 256 실버";
    let priced = with(line("GPTEST0001", text), "cost", json!(7_777_777));
    ok(&put(
        &ts.pc_office("박시험"),
        &desk(&ts, vec![priced.clone()]),
    ));
    let there = "SELECT COUNT(*) FROM units u JOIN batches b ON b.batch_id = u.batch_id
                 JOIN models m ON m.model_id = u.model_id
                 JOIN model_names n ON n.model_name_id = m.model_name_id
                 WHERE u.cost = 7777777 AND n.release_price = 3333333";
    assert_eq!(count(&ts, there), 1);

    ts.work_today("김시험", "창동");
    let h = ts.pc_staff("김시험");
    let mine = parcel(&ts, vec![line("GPTEST0002", text)]);
    let label = json!({"photos": [galaxy_label("1234567", 0.0, Some(GTIN))]});
    let answers = [
        (200, h.get("/pc/api/intake/lists")),
        (
            200,
            h.post("/pc/api/intake/read", &json!({"rows": [priced]})),
        ),
        (200, h.get("/pc/api/intake/models?q=17")),
        (200, h.post("/pc/api/intake/photo", &label)),
        (409, put(&h, &parcel(&ts, vec![priced.clone()]))),
        (200, put(&h, &mine)),
        (200, put(&h, &mine)),
    ];
    for (i, (status, r)) in answers.iter().enumerate() {
        assert_eq!(r.status, *status, "{i}: {}", r.json());
        assert_eq!(forbidden_keys_in(&r.json()), Vec::<String>::new(), "{i}");
        let body = String::from_utf8_lossy(&r.body).to_string();
        for money in ["7777777", "3333333", "시험결제"] {
            assert!(!body.contains(money), "{i}: {money}");
        }
    }
    let read = answers[1].1.json();
    assert_eq!(read["rows"][0]["where"]["place_name"], "창동", "{read}");
}

// ───────── 이미 확인 대기에 있는 폰 ─────────

/// 매장이 폰 앱으로 상자만 찍어 올린 아이폰(번호만 읽혀서 모델도 통신사도 몰라요).
fn bare(number: &str) -> Value {
    with(body::unit_manual(number), "carrier", json!("unknown"))
}

/// 다산에서 일하는 김시험이 앱으로 올린 묶음(거래처는 시험거래처).
fn uploaded(ts: &TestServer, units: Vec<Value>) -> Value {
    ts.work_today("김시험", "다산");
    let app = ts.http().with_token(&ts.login("김시험", "0420"));
    ok(&app_register(ts, &app, units))
}

/// 막힌 줄의 `where`에서 개통실 · 관리자에게만 말하는 것: 그 폰과 그 묶음, 비어 있는 것. 모델은 막힌 줄이어도 찾아 줘요.
#[test]
fn the_office_is_told_what_a_waiting_phone_lacks() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let phones = [
        bare("GPTEST0001"),
        body::unit_manual("GPTEST0002"),
        pasted("GPTEST0003", CALLED),
        pasted("GPTEST0004", CALLED),
    ];
    let batch = uploaded(&ts, phones.to_vec());
    seed::set_unit(&ts, "GPTEST0004", "cost = 950000");
    seed::batch(&ts, "창동", "stock", &[("apple", "GPTEST0005", None)], "2026-12-01");
    let lines = || {
        let lines = (1..=6).map(|n| row(&format!("GPTEST000{n}"), CALLED));
        lines.collect::<Vec<Value>>()
    };
    let Sql::Text(day) = batch_cells(&ts, &batch, "in_date").remove(0) else {
        panic!("입고일이 없어요");
    };
    let place = json!({"state": "pending", "place_name": "다산", "in_date": day});
    let stock = json!({"state": "stock", "place_name": "창동", "in_date": "2026-12-01"});

    for (role, h) in everyone(&ts) {
        let v = read(&h, lines());
        for (i, line) in v[..5].iter().enumerate() {
            assert_eq!(line["verdict"], "blocked", "{role} {i}");
            assert_eq!(line["model"]["model_id"], silver, "{role} {i}");
        }
        assert_eq!(v[4]["where"], stock, "{role}: 재고는 채울 것이 없어요");
        assert_eq!(v[5]["where"], Value::Null, "{role}: 새 폰이에요");
        let left = [&["model", "carrier", "cost"][..], &["model", "cost"], &["cost"], &[]];
        // 글의 것과 견줄 수 있게, 벌써 적힌 통신사와 입고가도 말해요
        let carriers = [Value::Null, json!("SKT"), json!("SKT"), json!("SKT")];
        let costs = [Value::Null, Value::Null, Value::Null, json!(950000)];
        for (i, left) in left.iter().enumerate() {
            let number = format!("GPTEST000{}", i + 1);
            let mut want = place.clone();
            if role != "staff" {
                want["unit_id"] = json!(unit_id(&ts, &number));
                want["batch_id"] = batch["batch_id"].clone();
                want["supplier_id"] = json!(seed::supplier_id(&ts, "시험거래처"));
                want["left"] = json!(left);
                want["carrier"] = carriers[i].clone();
                want["cost"] = costs[i].clone();
                want["warn"] = Value::Null;
            }
            assert_eq!(v[i]["where"], want, "{role} {number}");
        }
    }

    // 모델을 모르면 고를 것을 줘요
    let office = ts.pc_office("박시험");
    let v = ask(&office, &row("GPTEST0001", "아이폰 17 프로 256"));
    assert_eq!((&v["model"], &v["verdict"]), (&Value::Null, &json!("blocked")));
    assert_eq!(v["candidates"].as_array().unwrap().len(), 2);
    assert_eq!(v["where"]["left"][0], "model");
    // 시험하는 사람에게는 진짜 폰이 없는 것과 같아요
    ts.write(|tx| tx.execute("UPDATE sessions SET test = 1 WHERE name = '박시험'", []))
        .unwrap();
    let v = ask(&office, &row("GPTEST0001", CALLED));
    assert_eq!((&v["verdict"], &v["where"]), (&json!("new"), &Value::Null));
}

/// 폰클 이름은 거래처마다 달라서, 확인 대기에 있는 폰은 화면이 고른 거래처가 아니라 제 묶음의 거래처로 찾아요.
#[test]
fn a_waiting_phone_is_named_by_the_supplier_of_its_batch() {
    let ts = TestServer::start();
    let [old, two, _] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    uploaded(&ts, vec![bare("GPTEST0001")]);
    let (staff, office) = (ts.pc_staff("김시험"), ts.pc_office("박시험"));
    let asked = |supplier: i64| from(row("GPTEST0001", CALLED), supplier);
    for supplier in [old, two] {
        let v = ask(&office, &asked(supplier));
        assert_eq!(v["model"]["model_id"], aip, "{v}");
        assert_eq!(v["where"]["supplier_id"], old);
    }
    let v = ask(&staff, &asked(two));
    assert_eq!(v["model"]["model_id"], uip, "직원의 답은 전과 같아요");
    // 거래처를 모르는 묶음이면 화면이 고른 거래처예요
    ts.write(|tx| tx.execute("UPDATE batches SET supplier_id = NULL WHERE state = 'pending'", []))
        .unwrap();
    let v = ask(&office, &asked(two));
    assert_eq!(v["model"]["model_id"], uip);
    assert_eq!(v["where"]["supplier_id"], Value::Null);
}

/// 글이 그 폰의 번호 · 바코드 · 붙은 모델과 다른 말을 하면 시트의 줄이 밀렸을 수 있어요: 넣기 전에 까닭을 말해요.
#[test]
fn a_waiting_phone_warns_when_the_text_says_another_phone() {
    let ts = TestServer::start();
    let (_, blue) = pro(&ts);
    s26(&ts);
    let old = seed::supplier_id(&ts, "시험거래처");
    let (twin, _) = aip(&ts);
    stocked(&ts, old, "GPTEST9001", twin);
    let galaxy = |number: &str| with(body::unit_auto(number), "carrier", json!("unknown"));
    let phones = [
        coded(bare("GPTEST0001"), GTIN),
        pasted("GPTEST0002", "아이폰 17 프로 256 딥블루"),
        coded(bare("GPTEST0003"), GTIN2),
        galaxy("1234567"),
        galaxy("1000002"),
        bare("GPTEST0004"),
    ];
    seed::model_key(&ts, "gtin", GTIN2, pro(&ts).0);
    uploaded(&ts, phones.to_vec());
    // 상자를 올린 뒤에 그 바코드가 딥블루라고 배웠어요
    seed::model_key(&ts, "gtin", GTIN, blue);
    let raw = json!({"brand": "samsung", "number": "1000002", "raw": galaxy_raw("1000002"),
        "format": "CODE_128", "code": "SMA175AA", "name": "S26 256 블랙"});
    let rows = vec![
        row("GPTEST0001", CALLED),
        row("GPTEST0002", CALLED),
        row("GPTEST0003", CALLED),
        with(row("1234567", CALLED), "brand", json!("samsung")),
        raw,
        row("GPTEST0004", CALLED),
        // 모델을 다 적지 않은 글도 다른 폰이라고 말하면 달라요
        row("GPTEST0002", "아이폰 17 프로 512"),
        row("GPTEST0002", "딥블루"),
    ];
    let office = read(&ts.pc_office("박시험"), rows.clone());
    let warn = |i: usize| office[i]["where"]["warn"].as_str().map(str::to_string);
    // 다음에 할 일까지 말해요: 이름이 있는 폰은 [이름 바꾸기], 없는 폰은 [이름 붙이기]예요
    let differs = "그 폰에 붙은 모델은 AIP17PR-256 (아이폰 17 프로 256G) 딥블루예요. 글과 달라서 여기서는 안 넣어요. 상자를 보고, 글이 맞으면 [묶음 보기]에서 [이름 바꾸기]를 눌러 주세요";
    assert_eq!(
        warn(0).unwrap(),
        "그 폰의 상자 바코드는 다른 모델이에요. 글과 달라서 여기서는 안 넣어요. 상자를 보고, 글이 맞으면 [묶음 보기]에서 [이름 붙이기]를 눌러 주세요"
    );
    assert_eq!(warn(1).unwrap(), differs);
    // 바코드에는 다른 거래처의 이름이 먼저 붙어 있어도 그 폰에는 제 거래처의 이름이 붙었어요: 같은 폰이라 나머지를 넣으면 돼요
    assert_eq!(model_of(&ts, "GPTEST0003"), Some(twin));
    assert_eq!(office[2]["verdict"], "blocked", "{}", office[2]);
    assert_eq!(warn(2), None);
    assert_eq!(warn(3).unwrap(), "번호는 갤럭시인데 같이 온 모델은 아이폰이에요. 모델을 확인해 주세요");
    assert!(warn(4).unwrap().starts_with("번호 바코드는 SM-A175인데"), "{:?}", warn(4));
    assert_eq!(warn(5), None);
    assert_eq!(warn(6).unwrap(), differs);
    assert_eq!(warn(7), None);
    for line in read(&ts.pc_staff("김시험"), rows) {
        assert_eq!(line["where"].as_object().unwrap().len(), 3, "{line}");
    }
}

/// 사람이 그 모델이라고 한 글이면 적힌 말이 달라 보여도 다른 폰이 아니에요(부르는 말은 거래처마다 달라요): 통신사 · 입고가는 넣을 수 있어야 해요.
#[test]
fn a_text_known_to_mean_that_phone_does_not_warn() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    let (silver, blue) = pro(&ts);
    seed::model_key(&ts, "gtin", GTIN, silver);
    // [다음부터도]로 가르친 글
    let taught = "아이폰 17 프로 256 화이트";
    let group = "text:아이폰17프로256화이트";
    let b = desk(&ts, vec![chosen(line("GPTEST9001", taught), silver)]);
    ok(&put(&office, &with(b, "rebind", json!([group]))));
    uploaded(
        &ts,
        vec![
            coded(bare("GPTEST0001"), GTIN),
            bare("GPTEST0002"),
            bare("GPTEST0003"),
            pasted("GPTEST0004", CALLED),
        ],
    );
    // [이번만] 고른 글. 같은 글을 폰마다 다르게 골라서 서버는 어느 모델인지 몰라요
    let navy = "아이폰 17 프로 256 네이비";
    let picks = [("GPTEST0002", blue), ("GPTEST0003", silver)];
    let rows = picks.map(|(n, id)| blanks(&ts, n, json!({"model_id": id, "name": navy})));
    assert_eq!(put_there(&office, &rows)["kept"], json!([]));
    ok(&name_unit(&ts, &office, "GPTEST0004", blue, false));
    let told = || {
        let texts = [taught, navy, navy, CALLED, "아이폰 17 프로 512 네이비"];
        let numbers = ["GPTEST0001", "GPTEST0002", "GPTEST0003", "GPTEST0004", "GPTEST0002"];
        read(&office, numbers.iter().zip(texts).map(|(n, text)| row(n, text)).collect())
    };
    let warned = |lines: &[Value]| {
        let warned = lines.iter().map(|line| line["where"]["warn"].is_string());
        warned.collect::<Vec<bool>>()
    };
    // 글이 표의 다른 모델을 말하거나 처음 보는 글이면 줄이 밀린 시트일 수 있어서 말해요
    let want = [false, false, false, true, true];
    let lines = told();
    assert_eq!(lines[0]["model"]["model_id"], silver);
    assert_eq!(lines[1]["model"], Value::Null);
    assert_eq!(warned(&lines), want);
    // 그 거래처가 늘 다른 이름으로 넣던 폰이라 지금 찾은 이름이 그 폰의 이름과 달라도 같아요
    let (twin, _) = aip(&ts);
    stocked(&ts, seed::supplier_id(&ts, "시험거래처"), "GPTEST9002", twin);
    let lines = told();
    assert_eq!(lines[0]["model"]["model_id"], twin);
    assert_eq!(warned(&lines), want);
}

/// 폰클 이름은 거래처마다 달라요: 상자 바코드를 같은 폰 · 같은 색의 다른 이름으로 기억하고 있어도 다른 모델이 아니에요. 새 폰처럼 그 거래처의 이름으로
/// 넣어요.
#[test]
fn a_barcode_known_by_another_name_is_the_same_phone() {
    let ts = TestServer::start();
    three_suppliers(&ts);
    let ((uip, blue), (twin, _)) = (pro(&ts), aip(&ts));
    let phones = [("GPTEST0001", GTIN), ("GPTEST0002", GTIN2)];
    uploaded(&ts, phones.map(|(number, gtin)| coded(bare(number), gtin)).to_vec());
    // 상자를 올린 뒤에 다른 거래처의 폰에서 배운 바코드예요
    seed::model_key(&ts, "gtin", GTIN, uip);
    seed::model_key(&ts, "gtin", GTIN2, blue);
    let office = ts.pc_office("박시험");
    let told = read(&office, phones.map(|(number, _)| row(number, CALLED)).to_vec());
    assert!(told.iter().all(|line| line["model"]["model_id"] == twin), "{told:?}");
    assert_eq!(told[0]["where"]["warn"], Value::Null);
    assert!(told[1]["where"]["warn"].is_string(), "색이 달라요: {}", told[1]);
    let new = json!({"model_id": twin, "carrier": "KT", "cost": 950_000, "name": CALLED});
    let v = put_there(&office, &phones.map(|(number, _)| blanks(&ts, number, new.clone())));
    assert_eq!(v["clash"], json!([unit_id(&ts, "GPTEST0002")]), "{v}");
    let want = [n(twin), t("KT"), n(950_000)];
    assert_eq!(cells(&ts, "GPTEST0001", "model_id, carrier, cost"), want);
    // 글 없이 상품 바코드만 찍은 줄도 그 묶음의 거래처가 늘 쓰는 이름이에요: 바코드는 폰과 색만 정해요
    seed::set_unit(&ts, "GPTEST0002", &format!("model_id = {blue}"));
    let boxed = |number: &str| json!({"brand": "apple", "number": number, "gtin": GTIN});
    let told = read(&office, vec![boxed("GPTEST0001"), boxed("GPTEST0002")]);
    assert_eq!(told[0]["model"]["model_id"], twin);
    assert_eq!(told[0]["where"]["warn"], Value::Null);
    assert!(told[1]["where"]["warn"].is_string(), "색이 달라요: {}", told[1]);
}

fn fill(h: &Http, rows: &[Value]) -> Resp {
    h.post("/pc/api/intake/fill", &json!({ "rows": rows }))
}

/// 200인 넣기 답. 넣은 칸의 이름(`cost`)이 있어서 `ok`는 못 써요.
fn put_there(h: &Http, rows: &[Value]) -> Value {
    let r = fill(h, rows);
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
    r.json()
}

/// 확인 대기에 있는 그 폰에 넣을 한 줄.
fn blanks(ts: &TestServer, number: &str, cells: Value) -> Value {
    let mut row = json!({"unit_id": unit_id(ts, number), "number": number});
    for (cell, value) in cells.as_object().unwrap() {
        row[cell] = value.clone();
    }
    row
}

/// 그 폰의 기록(`kind` 가운데 `kinds`만, 남은 차례대로): 종류 · 누가 · 자세한 것.
fn history(ts: &TestServer, number: &str, kinds: &str) -> Vec<(String, String, Value)> {
    let id = unit_id(ts, number);
    ts.read(|c| {
        let sql = format!(
            "SELECT kind, actor_name, data FROM events
             WHERE unit_id = ?1 AND kind IN ({kinds}) ORDER BY event_id"
        );
        let mut st = c.prepare(&sql).unwrap();
        let one = |r: &rusqlite::Row| {
            let data: String = r.get(2)?;
            Ok((r.get(0)?, r.get(1)?, serde_json::from_str(&data).unwrap()))
        };
        let rows = st.query_map([id], one).unwrap();
        rows.map(|r| r.unwrap()).collect()
    })
}

const EDITS: &str = "'model_bound', 'unit_edited', 'cost_set'";
const WAITING: &str = "model_id, carrier, cost, cost_auto, name_text, name_key, state";

/// 매장이 상자만 찍어 올린 폰에 거래처 글의 모델 · 통신사 · 입고가를 한 번에 넣어요. 글에 적힌 그 폰만이고, 아무것도 새로 기억하지 않아요.
#[test]
fn waiting_phones_are_filled_from_the_pasted_text() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let label = coded(bare("GPTEST0001"), GTIN);
    let twin = coded(bare("GPTEST0005"), GTIN);
    let mut phones = vec![label];
    phones.extend((2..=4).map(|n| bare(&format!("GPTEST000{n}"))));
    phones.push(twin);
    let batch = uploaded(&ts, phones);
    let office = ts.pc_office("박시험");
    let known = memory(&ts);
    let numbers = [1, 2, 3, 4].map(|n| format!("GPTEST000{n}"));
    let texts = [CALLED, CALLED, CALLED, "아이폰 17 프로 256 딥블루"];
    let told = read(&office, numbers.iter().zip(texts).map(|(n, text)| row(n, text)).collect());
    let rows: Vec<Value> = told
        .iter()
        .zip(texts)
        .map(|(line, text)| {
            assert_eq!(line["where"]["left"], json!(["model", "carrier", "cost"]));
            json!({"unit_id": line["where"]["unit_id"], "number": line["number"], "name": format!(" {text} "),
                "model_id": line["model"]["model_id"], "carrier": "KT", "cost": 950_000})
        })
        .collect();

    let v = put_there(&office, &rows);
    let ids: Vec<i64> = numbers.iter().map(|n| unit_id(&ts, n)).collect();
    let all = |id: &i64| json!({"unit_id": id, "model": true, "carrier": true, "cost": true});
    assert_eq!(
        v,
        json!({"filled": ids.iter().map(all).collect::<Vec<_>>(), "kept": [], "same": [], "clash": [],
            "batches": [batch["batch_id"]]})
    );
    for ((number, text), model) in numbers.iter().zip(texts).zip([silver, silver, silver, blue]) {
        let key = text.replace(' ', "");
        let want = [n(model), t("KT"), n(950_000), n(0), t(text), t(&key), t("pending")];
        assert_eq!(cells(&ts, number, WAITING), want, "{number}");
        let who = |kind: &str, data: Value| (kind.to_string(), "박시험".to_string(), data);
        assert_eq!(
            history(&ts, number, EDITS),
            [
                who("model_bound", json!({"before": null, "after": model, "keys": [], "same_as": unit_id(&ts, number), "name_how": "name"})),
                who("unit_edited", json!({"field": "carrier", "before": "unknown", "after": "KT"})),
                who("cost_set", json!({"before": null, "after": 950_000, "auto": false})),
            ],
            "{number}"
        );
    }
    let untouched = [Sql::Null, t("unknown"), Sql::Null, n(0), Sql::Null, Sql::Null, t("pending")];
    assert_eq!(cells(&ts, "GPTEST0005", WAITING), untouched, "바코드가 같아도 글에 없던 폰이에요");
    assert_eq!(memory(&ts), known, "[확인]할 때 배워요");

    // 답을 못 받아 다시 보내도 바뀌는 것이 없고, 벌써 그대로 들어 있다고 말해요
    let before = everything(&ts);
    let v = put_there(&office, &rows);
    assert_eq!(v, json!({"filled": [], "kept": ids, "same": ids, "clash": [], "batches": []}));
    assert_eq!(everything(&ts), before);
}

/// 있는 값은 덮지 않아요: 비어 있는 칸만 채우고, 채울 것이 없으면 그대로 둬요.
#[test]
fn filling_never_changes_what_is_there() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let phones = [
        pasted("GPTEST0001", CALLED),
        bare("GPTEST0002"),
        bare("GPTEST0003"),
        bare("GPTEST0004"),
        pasted("GPTEST0005", CALLED),
    ];
    uploaded(&ts, phones.to_vec());
    seed::set_unit(&ts, "GPTEST0002", "carrier = 'SKT'");
    seed::set_unit(&ts, "GPTEST0003", "cost = 0");
    seed::set_unit(&ts, "GPTEST0005", "cost = 950000");
    let office = ts.pc_office("박시험");
    let new = json!({"model_id": blue, "carrier": "KT", "cost": 1, "name": "아이폰 17 프로 256 딥블루"});
    let mut rows: Vec<Value> = (1..=5).map(|n| blanks(&ts, &format!("GPTEST000{n}"), new.clone())).collect();
    // 값이 빈 칸은 없는 것과 같아요
    rows[3] = blanks(&ts, "GPTEST0004", json!({"model_id": null, "carrier": "", "cost": null, "name": " "}));
    let v = put_there(&office, &rows);
    let did = |number: &str, [model, carrier, cost]: [bool; 3]| {
        json!({"unit_id": unit_id(&ts, number), "model": model, "carrier": carrier, "cost": cost})
    };
    assert_eq!(
        v["filled"],
        json!([
            did("GPTEST0001", [false, false, true]),
            did("GPTEST0002", [true, false, true]),
            did("GPTEST0003", [true, true, false]),
        ])
    );
    assert_eq!(v["kept"], json!([unit_id(&ts, "GPTEST0004"), unit_id(&ts, "GPTEST0005")]));
    assert_eq!((&v["same"], &v["clash"]), (&json!([]), &json!([])));
    let now = |number: &str| cells(&ts, number, "model_id, carrier, cost, name_text");
    let (called, text) = (t(CALLED), t("아이폰 17 프로 256 딥블루"));
    assert_eq!(now("GPTEST0001"), [n(silver), t("SKT"), n(1), called.clone()]);
    assert_eq!(now("GPTEST0002"), [n(blue), t("SKT"), n(1), text.clone()]);
    assert_eq!(now("GPTEST0003"), [n(blue), t("KT"), n(0), text]);
    assert_eq!(now("GPTEST0004"), [Sql::Null, t("unknown"), Sql::Null, Sql::Null]);
    assert_eq!(now("GPTEST0005"), [n(silver), t("SKT"), n(950_000), called]);

    // 모델을 아직 몰라도 나머지는 넣고, 글은 남겨요: 나중에 이름을 붙일 때 보여요. 다른 모델이 붙은 폰에는 그 글을 적지 않아요
    seed::set_unit(&ts, "GPTEST0003", "name_text = NULL, name_key = NULL, cost = NULL");
    let odd = "가상폰 512 새벽빛";
    let rows = [
        blanks(&ts, "GPTEST0004", json!({"carrier": "KT", "name": odd})),
        blanks(&ts, "GPTEST0003", json!({"model_id": silver, "cost": 2, "name": CALLED})),
    ];
    let v = put_there(&office, &rows);
    assert_eq!(v["filled"].as_array().unwrap().len(), 2, "{v}");
    assert_eq!(now("GPTEST0004"), [Sql::Null, t("KT"), Sql::Null, t(odd)]);
    assert_eq!(now("GPTEST0003"), [n(blue), t("KT"), n(2), Sql::Null]);
}

/// [확인] 전에 벌써 팔린 폰도 그 묶음의 폰이에요: 새 폰이라고 하면 같은 폰이 두 번 들어가요. [확인]이 그 폰의 모델 · 통신사를 보니 빈칸도 채워요.
#[test]
fn a_phone_sold_before_confirm_is_filled_too() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let numbers = ["GPTEST0001", "GPTEST0002", "GPTEST0003"];
    let batch = uploaded(&ts, numbers.map(bare).to_vec());
    seed::mark_out(&ts, "GPTEST0002", "sale", false);
    seed::mark_out(&ts, "GPTEST0003", "return", false);
    // [확인]하고 팔린 번호가 다시 오면 새 폰이에요
    seed::batch(&ts, "창동", "stock", &[("apple", "GPTEST0004", None)], "2026-12-01");
    seed::mark_out(&ts, "GPTEST0004", "sale", true);
    let lines = || {
        let lines = (1..=4).map(|n| row(&format!("GPTEST000{n}"), CALLED));
        lines.collect::<Vec<Value>>()
    };
    let new = |line: &Value| {
        assert_eq!(line["verdict"], "out_before", "{line}");
        assert_eq!(line["where"], Value::Null, "{line}");
    };
    let office = ts.pc_office("박시험");
    let told = read(&office, lines());
    let said = told[0]["message"].as_str().unwrap();
    for (i, what) in [(1, "판매"), (2, "반품")] {
        assert_eq!(told[i]["verdict"], "blocked", "{}", told[i]);
        assert_eq!(told[i]["message"], format!("{said}. 확인 전에 {what}한 폰이에요"));
        let own = with(told[0]["where"].clone(), "unit_id", json!(unit_id(&ts, numbers[i])));
        assert_eq!(told[i]["where"], own);
    }
    new(&told[3]);
    // 직원의 답은 전과 같아요
    read(&ts.pc_staff("김시험"), lines())[1..].iter().for_each(new);

    let cells_in = json!({"model_id": silver, "carrier": "KT", "cost": 950_000, "name": CALLED});
    let v = put_there(&office, &numbers.map(|n| blanks(&ts, n, cells_in.clone())));
    assert_eq!((v["filled"].as_array().unwrap().len(), &v["kept"]), (3, &json!([])));
    for (number, state) in numbers.iter().zip(["pending", "out", "out"]) {
        let want = [n(silver), t("KT"), n(950_000), t(CALLED), t(state)];
        assert_eq!(cells(&ts, number, "model_id, carrier, cost, name_text, state"), want);
    }
    assert_eq!(confirm(&office, &batch).status, 200);
    let told = read(&office, lines());
    told[1..].iter().for_each(new);
}

/// 그사이 확인됐거나 바뀐 폰은 두고 나머지는 넣어요.
#[test]
fn phones_that_moved_on_meanwhile_are_kept() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let numbers = (1..=7).map(|n| format!("GPTEST000{n}")).collect::<Vec<_>>();
    uploaded(&ts, numbers.iter().map(|n| bare(n)).collect());
    let set = |number: &str, sql: &str| seed::set_unit(&ts, number, sql);
    set("GPTEST0002", "state = 'stock', confirmed_at = 1");
    set("GPTEST0003", "state = 'rejected'");
    set("GPTEST0004", "deleted = 1");
    set("GPTEST0005", "state = 'out', confirmed_at = 1");
    let office = ts.pc_office("박시험");
    let new = json!({"model_id": silver, "carrier": "KT", "cost": 1, "name": CALLED});
    let mut rows: Vec<Value> = numbers.iter().map(|n| blanks(&ts, n, new.clone())).collect();
    rows[5]["number"] = json!("GPTEST0009");
    rows.push(with(rows[0].clone(), "unit_id", json!(999_999)));
    let before: Vec<_> = numbers.iter().map(|n| cells(&ts, n, WAITING)).collect();
    let v = put_there(&office, &rows);
    let filled: Vec<i64> = v["filled"].as_array().unwrap().iter().map(|u| u["unit_id"].as_i64().unwrap()).collect();
    assert_eq!(filled, [unit_id(&ts, "GPTEST0001"), unit_id(&ts, "GPTEST0007")]);
    let mut kept: Vec<i64> = (1..=5).map(|i| rows[i]["unit_id"].as_i64().unwrap()).collect();
    kept.push(999_999);
    assert_eq!(v["kept"], json!(kept));
    assert_eq!((&v["same"], &v["clash"]), (&json!([]), &json!([])));
    for i in 1..=5 {
        assert_eq!(cells(&ts, &numbers[i], WAITING), before[i], "{}", numbers[i]);
        assert_eq!(history(&ts, &numbers[i], EDITS), []);
    }
}

/// 그 폰의 바코드가 다른 말을 하면 아무것도 넣지 않아요: 글의 줄이 밀렸을 수 있어서 입고가도 믿지 못해요.
#[test]
fn a_waiting_phone_whose_barcode_disagrees_is_kept() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let (black, _) = s26(&ts);
    let galaxy = |number: &str| with(body::unit_auto(number), "carrier", json!("unknown"));
    let mut phones = vec![
        coded(bare("GPTEST0001"), GTIN),
        with(coded(bare("GPTEST0002"), GTIN), "gtin_doubt", json!(true)),
        galaxy("1234567"),
        with(galaxy("1000002"), "code", json!("SMA175AA")),
        with(galaxy("1000003"), "code", json!("SMS942NA")),
    ];
    for phone in &mut phones[3..] {
        phone["code_one_colour"] = json!(false);
    }
    uploaded(&ts, phones);
    // 상자를 올린 뒤에 그 바코드가 딥블루라고 배웠어요
    seed::model_key(&ts, "gtin", GTIN, blue);
    let office = ts.pc_office("박시험");
    let rows = [
        blanks(&ts, "GPTEST0001", json!({"model_id": silver, "carrier": "KT", "cost": 1, "name": CALLED})),
        blanks(&ts, "GPTEST0002", json!({"model_id": silver})),
        blanks(&ts, "1234567", json!({"model_id": silver, "carrier": "KT", "cost": 1})),
        blanks(&ts, "1000002", json!({"model_id": black, "cost": 1})),
        blanks(&ts, "1000003", json!({"model_id": black})),
    ];
    let v = put_there(&office, &rows);
    let odd = ["GPTEST0001", "1234567", "1000002"];
    let ids = json!(odd.map(|n| unit_id(&ts, n)));
    assert_eq!((&v["kept"], &v["clash"], &v["same"]), (&ids, &ids, &json!([])));
    assert_eq!(v["filled"].as_array().unwrap().len(), 2, "{v}");
    for number in odd {
        let untouched = [Sql::Null, t("unknown"), Sql::Null, Sql::Null];
        assert_eq!(cells(&ts, number, "model_id, carrier, cost, name_text"), untouched, "{number}");
        assert_eq!(history(&ts, number, EDITS), []);
    }
    // 바코드가 말하는 그 모델이면 넣어요
    let right = blanks(&ts, "GPTEST0001", json!({"model_id": blue, "cost": 1}));
    assert_eq!(put_there(&office, &[right])["kept"], json!([]));
    assert_eq!(model_of(&ts, "GPTEST0001"), Some(blue));
}

#[test]
fn filling_checks_its_cells() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let gone = seed::model(&ts, "지운 모델", "블랙", None, None);
    ts.write(|tx| tx.execute("UPDATE models SET deleted = 1 WHERE model_id = ?1", [gone]))
        .unwrap();
    uploaded(&ts, vec![bare("GPTEST0001"), bare("GPTEST0002")]);
    let office = ts.pc_office("박시험");
    let good = blanks(&ts, "GPTEST0001", json!({"model_id": silver, "carrier": "KT", "cost": 1, "name": CALLED}));
    let before = everything(&ts);
    let carrier = |field: &str| (400, "bad_carrier".to_string(), field.to_string());
    for (cell, value, want) in [
        ("unit_id", Value::Null, bad("rows[1].unit_id")),
        ("unit_id", json!("1"), bad("rows[1].unit_id")),
        ("unit_id", json!(0), bad("rows[1].unit_id")),
        ("number", Value::Null, bad("rows[1].number")),
        ("number", json!(1), bad("rows[1].number")),
        ("model_id", json!(gone), bad("rows[1].model_id")),
        ("model_id", json!(999_999), bad("rows[1].model_id")),
        ("model_id", json!("1"), bad("rows[1].model_id")),
        ("carrier", json!("없는 통신사"), carrier("rows[1].carrier")),
        ("carrier", json!("unknown"), carrier("rows[1].carrier")),
        ("cost", json!(-1), bad("rows[1].cost")),
        ("cost", json!(100_000_001), bad("rows[1].cost")),
        ("cost", json!(1.5), bad("rows[1].cost")),
        ("name", json!("가".repeat(61)), bad("rows[1].name")),
        ("name", json!("아이폰\n17"), bad("rows[1].name")),
        ("new_model", json!({"model_name": "가상폰", "colour": "블랙"}), bad("rows[1].new_model")),
        ("new_model", json!("가상폰"), bad("rows[1].new_model")),
        ("picked", json!("네"), bad("rows[1].picked")),
        // 고른 것을 기억하려면 어느 갈래의 번호인지 알아야 해요
        ("picked", json!(true), bad("rows[1].brand")),
    ] {
        let mut second = good.clone();
        second["unit_id"] = json!(unit_id(&ts, "GPTEST0002"));
        second["number"] = json!("GPTEST0002");
        second[cell] = value.clone();
        let r = fill(&office, &[good.clone(), second]);
        assert_eq!(refused(&r), want, "{cell} {value}");
    }
    let many: Vec<Value> = (1..=501).map(|id| with(good.clone(), "unit_id", json!(id))).collect();
    for rows in [json!([]), json!(many), json!("x"), json!([good, good]), Value::Null] {
        let r = office.post("/pc/api/intake/fill", &json!({ "rows": rows }));
        assert_eq!(refused(&r), bad("rows"));
    }
    let r = office.post("/pc/api/intake/fill", &json!({ "rows": [good], "rebind": "text:가" }));
    assert_eq!(refused(&r), bad("rebind"));
    assert_eq!(everything(&ts), before, "하나라도 틀리면 아무것도 안 넣어요");
    // 500줄까지는 받아요
    assert_eq!(put_there(&office, &many[..500])["filled"].as_array().unwrap().len(), 1);
    // 개통실 · 관리자의 일이에요
    let name = json!("가".repeat(60));
    let second = [blanks(&ts, "GPTEST0002", json!({"cost": 1, "name": name}))];
    let r = fill(&ts.pc_staff("김시험"), &second);
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    assert_eq!(cells(&ts, "GPTEST0002", "cost"), [Sql::Null]);
    assert_eq!(put_there(&ts.pc_admin(), &second)["kept"], json!([]));
}

/// 표에 없던 모델이면 사람이 적은 새 모델로 넣어요. 같은 것은 한 번만 만들어요.
#[test]
fn waiting_phones_can_take_a_new_model() {
    let ts = TestServer::start();
    pro(&ts);
    uploaded(&ts, vec![bare("GPTEST0001"), bare("GPTEST0002")]);
    let office = ts.pc_office("박시험");
    let new = json!({"model_name": "SM-X999N_512G", "colour": "새벽빛", "capacity": "512G"});
    let rows = ["GPTEST0001", "GPTEST0002"].map(|n| blanks(&ts, n, json!({"new_model": new, "name": "가상폰"})));
    // 아이폰 번호에 갤럭시 모델이면 넣지 않아요. 안 쓴 새 모델도 남기지 않아요
    let before = everything(&ts);
    assert_eq!(put_there(&office, &rows)["clash"].as_array().unwrap().len(), 2);
    assert_eq!(everything(&ts), before);
    let new = json!({"model_name": "UIP99PR-512 (아이폰 99 프로 512G)", "colour": "새벽빛"});
    let rows = ["GPTEST0001", "GPTEST0002"].map(|n| blanks(&ts, n, json!({"new_model": new})));
    let v = put_there(&office, &rows);
    assert_eq!(v["filled"].as_array().unwrap().len(), 2, "{v}");
    let made = "SELECT COUNT(*) FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
                WHERE n.model_name LIKE 'UIP99PR%' AND m.colour = '새벽빛'";
    assert_eq!(count(&ts, made), 1);
    assert_eq!(model_of(&ts, "GPTEST0001"), model_of(&ts, "GPTEST0002"));
    // 이미 있는 모델명에 다른 용량을 적었으면 까닭을 말해요
    seed::set_unit(&ts, "GPTEST0001", "model_id = NULL");
    let new = json!({"model_name": PRO, "colour": "실버", "capacity": "512G"});
    let r = fill(&office, &[blanks(&ts, "GPTEST0001", json!({ "new_model": new }))]);
    assert_eq!(refused(&r), bad("rows[0].new_model"));
    assert!(r.json()["error"]["message"].as_str().unwrap().starts_with("이미 있는 모델명이에요"));
}

/// 매장이 올린 묶음에 개통실이 이름을 채워도 그 개통실이 [확인]할 수 있어요. 앱으로 찍은 폰이어도 글로 채웠으면 [입고하기]로 새로 넣은 폰처럼 [확인]할 때
/// 배워요: 안 배우면 그 상자는 앱에서 늘 모델이 없어요.
#[test]
fn the_one_who_filled_can_still_confirm() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let batch = uploaded(&ts, vec![coded(bare("GPTEST0001"), GTIN), bare("GPTEST0002")]);
    let office = ts.pc_office("박시험");
    let known = memory(&ts);
    assert_eq!(confirm(&office, &batch).code(), "confirm_blocked");
    let new = json!({"model_id": silver, "carrier": "KT", "cost": 950_000, "name": CALLED});
    let rows = ["GPTEST0001", "GPTEST0002"].map(|n| blanks(&ts, n, new.clone()));
    assert_eq!(put_there(&office, &rows)["kept"], json!([]));
    let v = office.get(&format!("/pc/api/batches/{}", batch["batch_id"].as_str().unwrap())).json();
    assert_eq!(v["confirm_blockers"], json!([]), "{v}");
    assert_eq!(v["units"][0]["name_text"], CALLED);
    assert_eq!(memory(&ts), known, "확인 전에는 안 배워요");
    assert_eq!(confirm(&office, &batch).status, 200);
    let learned = [kept(&format!("gtin:{GTIN}"), silver), kept("text:아이폰17프로256실버", silver)];
    assert_eq!(memory(&ts), learned);
    // 확인한 뒤에는 바꾸지 않아요. 보낸 그대로 들어 있는지는 말해요
    let ids = json!(["GPTEST0001", "GPTEST0002"].map(|n| unit_id(&ts, n)));
    let mut other = rows.clone();
    other[0]["cost"] = json!(1);
    let v = put_there(&office, &other);
    assert_eq!((&v["filled"], &v["kept"], &v["same"]), (&json!([]), &ids, &json!([ids[1]])));
    assert_eq!(cells(&ts, "GPTEST0001", "cost, state"), [n(950_000), t("stock")]);
}

/// 글로 채운 폰은 붙여 넣은 폰과 똑같이 배우고, 반려하면 똑같이 잊어요: 옆 상자 것일 수 있는 바코드와 글과 다른 모델을 고른 폰에서는 배우지 않아요. 글로 채우지
/// 않은 앱의 폰은 전부터의 약속대로 배우지도 잊지도 않아요.
#[test]
fn filled_phones_teach_and_take_back_like_pasted_ones() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let (gtin, by_app) = ("0190000000008", "0190000000015");
    let batch = uploaded(
        &ts,
        vec![
            coded(bare("GPTEST0001"), GTIN),
            with(coded(bare("GPTEST0002"), GTIN2), "gtin_doubt", json!(true)),
            coded(bare("GPTEST0003"), GTIN3),
            coded(bare("GPTEST0004"), gtin),
            coded(bare("GPTEST0005"), by_app),
        ],
    );
    let (office, admin) = (ts.pc_office("박시험"), ts.pc_admin());
    let later = || ts.advance(Duration::from_secs(60));
    later();
    // 앱의 폰에 사람이 이름을 붙여서 배운 바코드
    ok(&name_unit(&ts, &office, "GPTEST0004", blue, false));
    let named = kept(&format!("gtin:{gtin}"), blue);
    assert_eq!(memory(&ts), std::slice::from_ref(&named));
    seed::set_unit(&ts, "GPTEST0005", &format!("model_id = {silver}"));
    later();
    let rows = [("GPTEST0001", silver), ("GPTEST0002", silver), ("GPTEST0003", blue)];
    let rows = rows.map(|(n, id)| blanks(&ts, n, json!({"model_id": id, "carrier": "KT", "name": CALLED})));
    assert_eq!(put_there(&office, &rows)["kept"], json!([]));
    let rows = ["GPTEST0004", "GPTEST0005"].map(|n| blanks(&ts, n, json!({"carrier": "KT", "cost": 1})));
    assert_eq!(put_there(&office, &rows)["kept"], json!([]));
    later();
    assert_eq!(confirm(&office, &batch).status, 200);
    let mut want = vec![named.clone(), kept(&format!("gtin:{GTIN}"), silver)];
    want.sort();
    assert_eq!(memory(&ts), want);

    later();
    let path = format!("/pc/api/batches/{}/undo-confirm", batch["batch_id"].as_str().unwrap());
    assert_eq!(admin.post(&path, &json!({"reason": "잘못 눌렀어요"})).status, 200);
    later();
    assert_eq!(reject(&office, &batch).status, 200);
    assert_eq!(memory(&ts), [named]);
}

/// 옆 상자의 상품 바코드는 확인 대기에 있는 폰에 넣는 것을 막지도, 넣은 모델의 것으로 기억되지도 않아요: 앱이 올린 폰에 붙어 있던 것도, 그 폰을 다시
/// 찍은 줄에 붙어 온 것도요.
#[test]
fn filling_is_not_misled_by_the_barcode_of_the_next_box() {
    for remembered in [true, false] {
        let ts = TestServer::start();
        let shot = |number: &str| {
            let unit = with(body::unit_auto(number), "carrier", json!("unknown"));
            with(unit, "code", json!("SMA175AA"))
        };
        // 앱으로 올릴 때는 누구의 바코드인지 아무도 몰랐어요
        let phones = vec![coded(shot("1000001"), GTIN), shot("1000002")];
        let batch = uploaded(&ts, phones);
        let (_, a17) = flip_and_a17(&ts, remembered);
        let boxes = || {
            let known = memory(&ts).into_iter();
            known.filter(|(key, _)| key.starts_with("gtin:")).collect::<Vec<_>>()
        };
        let before = boxes();
        let office = ts.pc_office("박시험");

        let line = ask(&office, &galaxy("1000001", "SM-A175N 128 블루"));
        assert_eq!(line["model"]["model_id"], a17, "기억 {remembered}");
        assert_eq!(line["where"]["warn"], Value::Null, "기억 {remembered}");
        let told = json!({"model_id": a17, "carrier": "KT", "cost": 1, "name": "SM-A175N 128 블루"});
        let pasted = blanks(&ts, "1000001", told);
        let mut again = labelled("1000002", "SMA175AA", GTIN);
        again["unit_id"] = json!(unit_id(&ts, "1000002"));
        again["cost"] = json!(1);
        let v = put_there(&office, &[pasted, chosen(again, a17)]);
        assert_eq!((&v["kept"], &v["clash"]), (&json!([]), &json!([])), "기억 {remembered}");
        for number in ["1000001", "1000002"] {
            assert_eq!(model_of(&ts, number), Some(a17), "기억 {remembered} {number}");
        }
        assert_eq!(cells(&ts, "1000002", "gtin, gtin_doubt"), [t(GTIN), n(1)], "의심으로 적어요");
        assert_eq!(boxes(), before, "기억 {remembered}: 고를 때");
        assert_eq!(confirm(&office, &batch).status, 200);
        assert_eq!(boxes(), before, "기억 {remembered}: [확인]할 때");
    }
}

/// 확인 대기에 있는 폰의 모델을 골라서 넣어도 새 폰에서 고른 것(3-7의 `picked` · `rebind`)과 똑같이 기억해요. 물을 때 보인 것이 그 줄의 글 · 바코드라서
/// 그것을 기억하고, 그 폰의 상자 바코드는 [확인]할 때 배워요.
#[test]
fn a_pick_for_a_waiting_phone_is_remembered_like_a_new_one() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let shot = |n: i64| with(body::unit_auto(&(1_000_000 + n).to_string()), "carrier", json!("unknown"));
    let mut phones = (1..=8).map(shot).collect::<Vec<Value>>();
    phones[0] = coded(phones[0].clone(), GTIN);
    phones[6] = coded(phones[6].clone(), GTIN3);
    let batch = uploaded(&ts, phones);
    seed::model_key(&ts, "gtin", GTIN3, white);
    let office = ts.pc_office("박시험");
    let known = memory(&ts);
    let pick = |n: i64, name: &str, model: i64| {
        let cells = json!({"brand": "samsung", "picked": true, "model_id": model, "name": name});
        blanks(&ts, &(1_000_000 + n).to_string(), cells)
    };
    // 화면이 하는 대로: 물어서 고를 묶음(`group`)을 알고, 골라서 넣어요
    let group = |row: &Value| {
        let v = ask(&office, row);
        assert_eq!(v["model"], Value::Null, "{v}");
        v["group"].clone()
    };
    let put_picked = |rows: Vec<Value>, rebind: Value| {
        ts.advance(Duration::from_secs(60));
        let r = office.post("/pc/api/intake/fill", &json!({ "rows": rows, "rebind": rebind }));
        assert_eq!(r.status, 200, "{}", r.json());
        r.json()["filled"].as_array().unwrap().len()
    };
    let mut want = known.clone();
    let mut learned = |now: Option<(String, i64)>| {
        want.extend(now);
        want.sort();
        assert_eq!(memory(&ts), want);
    };

    // 표에 없는 색을 부른 글: 고르기만 해서는 기억하지 않아요. 안 고른 줄은 [다음부터도]가 와도 아니에요
    let odd = "S26 256 새벽빛";
    let dawn = group(&pick(1, odd, black));
    assert_eq!(put_picked(vec![pick(1, odd, black)], json!([])), 1);
    learned(None);
    let plain = with(pick(2, odd, black), "picked", json!(false));
    assert_eq!(put_picked(vec![plain], json!([dawn])), 1);
    learned(None);
    assert_eq!(put_picked(vec![pick(3, odd, black)], json!([dawn])), 1);
    learned(Some(kept("text:S26256새벽빛", black)));
    assert_eq!(found(&office, &galaxy("1000009", odd)), (Some(black), "text".into()));
    // 모델을 다 말하는 글과 상품 바코드는 고르기만 해도 기억해요. 바코드는 그 폰에도 적어 둬요
    assert_eq!(put_picked(vec![pick(4, "S26 256 자급 블랙", black)], json!([])), 1);
    learned(Some(kept("text:S26256자급블랙", black)));
    let boxed = coded(pick(5, "", white), GTIN2);
    assert_eq!(put_picked(vec![boxed], json!([])), 1);
    learned(Some(kept(&format!("gtin:{GTIN2}"), white)));
    assert_eq!(cells(&ts, "1000005", "gtin, gtin_doubt"), [t(GTIN2), n(0)]);
    // 그 폰의 바코드가 다른 모델이라 안 넣은 것과, 같은 글을 서로 다르게 고른 것에서는 배우지 않아요
    assert_eq!(put_picked(vec![pick(7, "S26 256 자급 검정", black)], json!(["text:S26256자급검정"])), 0);
    learned(None);
    let pair = vec![pick(6, "S26 256 노을빛", black), with(pick(8, "S26 256 노을빛", white), "picked", json!(false))];
    assert_eq!(put_picked(pair, json!(["text:S26256노을빛"])), 2);
    learned(None);

    // 뺀 폰이 가르친 것만 잊고, 반려하면 모두 잊어요
    ts.advance(Duration::from_secs(60));
    let path = format!("/pc/api/units/{}/remove", unit_id(&ts, "1000005"));
    assert_eq!(office.post(&path, &json!({"reason": "잘못 왔어요"})).status, 200);
    want.retain(|(key, _)| !key.contains(GTIN2));
    assert_eq!(memory(&ts), want);
    assert_eq!(reject(&office, &batch).status, 200);
    assert_eq!(memory(&ts), known);
}

/// 매장이 앱에서 글을 붙여 올린 폰에는 제 글과 상품 바코드가 있어서, 다른 글 · 바코드로 고른 줄의 것은 그 폰에 안 적혀요. 그래도 그 줄에서 배운 것은
/// 반려하거나 빼면 잊어요. 묶음에 남은 폰이 같은 말을 하는 동안은 기억해요.
#[test]
fn a_pick_for_a_waiting_phone_with_its_own_text_is_taken_back() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let (own, said) = ("S26 256 새벽빛", "S26 256 노을빛");
    let shot = |n: i64| {
        let unit = pasted(&(1_000_000 + n).to_string(), own);
        with(with(unit, "brand", json!("samsung")), "carrier", json!("unknown"))
    };
    let batch = uploaded(&ts, vec![shot(1), shot(2), coded(shot(3), GTIN2), shot(4)]);
    let office = ts.pc_office("박시험");
    let pick = |n: i64, name: &str, model: i64| {
        let cells = json!({"brand": "samsung", "picked": true, "model_id": model, "name": name});
        blanks(&ts, &(1_000_000 + n).to_string(), cells)
    };
    let rows = [
        pick(1, said, black),
        pick(2, said, black),
        coded(pick(3, "", white), GTIN),
        pick(4, "S26 256 블랙 김가상", black),
    ];
    let sent = json!({"rows": rows, "rebind": ["text:S26256노을빛"]});
    ts.advance(Duration::from_secs(60));
    let r = office.post("/pc/api/intake/fill", &sent);
    assert_eq!(r.json()["filled"].as_array().map(Vec::len), Some(4), "{}", r.json());
    assert_eq!(cells(&ts, "1000003", "name_text, gtin"), [t(own), t(GTIN2)], "제 것은 그대로예요");
    let learned = [kept(&format!("gtin:{GTIN}"), white), kept("text:S26256노을빛", black)];
    assert_eq!(memory(&ts), learned);
    // 기록은 지울 수 없어서, 기억하지 않는 글(사람 이름이 든 글)은 남기지 않아요
    let asked = |number: &str| history(&ts, number, "'model_bound'").remove(0).2["asked"].clone();
    assert_eq!(asked("1000001"), json!([{"kind": "text", "key": "S26256노을빛"}]));
    assert_eq!(asked("1000004"), json!([]));

    let remove = |number: &str| {
        ts.advance(Duration::from_secs(60));
        let path = format!("/pc/api/units/{}/remove", unit_id(&ts, number));
        assert_eq!(office.post(&path, &json!({"reason": "잘못 왔어요"})).status, 200);
        memory(&ts)
    };
    assert_eq!(remove("1000001"), learned, "남은 폰도 같은 글로 골랐어요");
    assert_eq!(remove("1000003"), learned[1..]);
    assert_eq!(reject(&office, &batch).status, 200);
    assert_eq!(memory(&ts), []);
    assert_eq!(found(&office, &galaxy("1000009", said)), (None, String::new()), "다시 물어요");
}

/// 넣은 이름도 [입고하기]로 새로 넣은 폰의 이름과 같아요: 묶음의 거래처를 바로잡으면 새 거래처의 이름으로 바뀌고, 한 대의 이름을 고치면
/// 글이 같은 폰도 같이 고쳐요. 거래처로 정해지지 않은 이름(사람이 고른 것)은 그대로예요.
#[test]
fn filled_names_behave_like_registered_ones() {
    let ts = TestServer::start();
    let [old, two, _] = three_suppliers(&ts);
    let ((uip, _), (aip, _)) = (pro(&ts), aip(&ts));
    let numbers = ["GPTEST0001", "GPTEST0002", "GPTEST0003"];
    let batch = uploaded(&ts, numbers.map(bare).to_vec());
    let office = ts.pc_office("박시험");
    let picks = [aip, aip, uip];
    let rows = [0, 1, 2].map(|i| blanks(&ts, numbers[i], json!({"model_id": picks[i], "name": CALLED})));
    assert_eq!(put_there(&office, &rows)["kept"], json!([]));
    let names = || numbers.map(|number| model_of(&ts, number).unwrap());
    let turn = |supplier: i64| {
        let path = format!("/pc/api/batches/{}", batch["batch_id"].as_str().unwrap());
        let r = office.patch(&path, &json!({"supplier_id": supplier}));
        assert_eq!(r.status, 200);
        r.json()["names_moved"].as_i64()
    };
    assert_eq!(turn(two), Some(2));
    assert_eq!(names(), [uip; 3]);
    assert_eq!(turn(old), Some(3));
    assert_eq!(names(), [aip; 3]);
    ok(&name_unit(&ts, &office, "GPTEST0001", uip, false));
    assert_eq!(names(), [uip; 3], "글이 같은 폰도 같이");
    for supplier in [two, old] {
        assert_eq!(turn(supplier), Some(0), "이제는 사람이 붙인 이름이에요");
        assert_eq!(names(), [uip; 3]);
    }
}

/// 넣을 때 사람이 고른 이름(`by_hand`)과 새로 만든 모델은 거래처를 바로잡아도 그대로고, 저절로 찾은 이름만 따라가요. 어떻게 정했는지는 새로 넣은 폰처럼 기록에 남아요.
#[test]
fn a_name_picked_while_filling_stays_when_the_supplier_is_corrected() {
    let ts = TestServer::start();
    let [_, two, _] = three_suppliers(&ts);
    let ((uip, _), (aip, _)) = (pro(&ts), aip(&ts));
    let numbers = ["GPTEST0001", "GPTEST0002"];
    let batch = uploaded(&ts, numbers.map(bare).to_vec());
    let office = ts.pc_office("박시험");
    let auto = blanks(&ts, numbers[0], json!({"model_id": aip, "name": CALLED}));
    let hand = blanks(&ts, numbers[1], json!({"model_id": aip, "name": CALLED, "by_hand": true}));
    assert_eq!(put_there(&office, &[auto, hand])["kept"], json!([]));
    let how = |number: &str| history(&ts, number, "'model_bound'").last().unwrap().2["name_how"].clone();
    assert_eq!(numbers.map(how), ["supplier", "hand"].map(|how| json!(how)));
    let path = format!("/pc/api/batches/{}", batch["batch_id"].as_str().unwrap());
    let r = office.patch(&path, &json!({"supplier_id": two}));
    assert_eq!((r.status, turned(&r.json())), (200, [1, 0, 1]));
    assert_eq!(numbers.map(|number| model_of(&ts, number)), [Some(uip), Some(aip)]);
    assert_eq!(fill(&office, &[blanks(&ts, numbers[0], json!({"cost": 1, "by_hand": "예"}))]).status, 400);
}

// ───────── 기억하기 ─────────

const S26: &str = "SM-S942N_256G";

/// 펫네임이 없어서 `S26 256 블랙`만으로는 물어야 하는 갤럭시의 블랙 · 화이트.
fn s26(ts: &TestServer) -> (i64, i64) {
    let of = |colour: &str| seed::model(ts, S26, colour, Some("256G"), None);
    (of("블랙"), of("화이트"))
}

/// 붙여 넣은 갤럭시 한 줄.
fn galaxy(number: &str, name: &str) -> Value {
    with(line(number, name), "brand", json!("samsung"))
}

fn coded(unit: Value, gtin: &str) -> Value {
    with(unit, "gtin", json!(gtin))
}

/// 개통실 · 관리자가 고른 줄.
fn chosen(unit: Value, model_id: i64) -> Value {
    with(
        with(unit, "model_id", json!(model_id)),
        "picked",
        json!(true),
    )
}

/// 이 번호만 사람이 골랐어요(기억하지는 않아요). 직원도 이렇게 보내요.
fn by_hand(unit: Value, model_id: i64) -> Value {
    with(with(unit, "model_id", json!(model_id)), "by_hand", json!(true))
}

/// 한 줄을 물어본 답.
fn ask(h: &Http, unit: &Value) -> Value {
    read(h, vec![unit.clone()]).remove(0)
}

/// 물어본 답의 (모델, 어떻게 찾았나).
fn found(h: &Http, unit: &Value) -> (Option<i64>, String) {
    let v = ask(h, unit);
    let how = v["how"].as_str().unwrap_or("").to_string();
    (v["model"]["model_id"].as_i64(), how)
}

/// 저절로 정하지 않은 폰의 맨 앞 후보. 앞의 폰을 아직 아무도 [확인]하지 않았으면 그 모델을 고르기 쉽게 맨 앞에 둬요.
fn offered(h: &Http, unit: &Value) -> Option<i64> {
    let v = ask(h, unit);
    assert_eq!(v["model"], Value::Null, "{v}");
    v["candidates"][0]["model_id"].as_i64()
}

/// 기억하고 있는 것 모두(`gtin:…` · `text:…` → 모델).
fn memory(ts: &TestServer) -> Vec<(String, i64)> {
    ts.read(|c| {
        let mut st = c
            .prepare(
                "SELECT kind || ':' || key, model_id FROM model_keys WHERE deleted = 0
                 UNION ALL SELECT 'text:' || key, model_id FROM model_texts WHERE deleted = 0
                 ORDER BY 1",
            )
            .unwrap();
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        rows.map(|r| r.unwrap()).collect()
    })
}

fn kept(name: &str, model: i64) -> (String, i64) {
    (name.to_string(), model)
}

fn confirm(h: &Http, batch: &Value) -> Resp {
    let id = batch["batch_id"].as_str().unwrap();
    h.post(&format!("/pc/api/batches/{id}/confirm"), &json!({}))
}

fn unit_id(ts: &TestServer, number: &str) -> i64 {
    match cells(ts, number, "unit_id").remove(0) {
        Sql::Integer(id) => id,
        x => panic!("{x:?}"),
    }
}

fn name_unit(ts: &TestServer, h: &Http, number: &str, model: i64, rebind: bool) -> Resp {
    let path = format!("/pc/api/units/{}/model", unit_id(ts, number));
    h.post(&path, &json!({"model_id": model, "rebind": rebind}))
}

/// 거래처를 바꾼 답의 대수: 새 거래처의 이름으로 바꾼 것 · 몰라서 비운 것 · 그대로 뒀는데 다를 수 있는 것.
fn turned(v: &Value) -> [i64; 3] {
    ["names_moved", "names_cleared", "names_kept"].map(|key| v[key].as_i64().unwrap())
}

fn model_of(ts: &TestServer, number: &str) -> Option<i64> {
    match cells(ts, number, "model_id").remove(0) {
        Sql::Integer(id) => Some(id),
        _ => None,
    }
}

/// 바코드 글 `GTIN`과 다른 지어낸 것들(검사 숫자가 맞아요).
const GTIN2: &str = "8800000000022";
const GTIN3: &str = "8800000000039";

#[test]
fn confirm_remembers_what_staff_picked() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let unit = coded(galaxy("1234567", "S26 256 자급 블랙"), GTIN);
    let v = ask(&staff, &unit);
    assert_eq!(v["model"], Value::Null, "처음에는 물어요");
    assert_eq!(v["candidates"][0]["model_id"], black);
    let b = parcel(&ts, vec![with(unit, "model_id", json!(black))]);
    ok(&put(&staff, &b));
    assert_eq!(model_of(&ts, "1234567"), Some(black));
    assert_eq!(
        memory(&ts),
        [],
        "직원이 고른 것은 확인 전에는 기억하지 않아요"
    );
    assert_eq!(confirm(&office, &b).status, 200);
    assert_eq!(
        memory(&ts),
        [
            kept(&format!("gtin:{GTIN}"), black),
            kept("text:S26256자급블랙", black)
        ]
    );
    let by = ts.read(|c| {
        let sql = "SELECT text, by_name, by_role, by_display FROM model_texts
                   UNION ALL SELECT key, by_name, by_role, by_display FROM model_keys";
        let mut st = c.prepare(sql).unwrap();
        let rows = st.query_map([], |r| (0..4).map(|i| r.get::<_, String>(i)).collect());
        rows.unwrap()
            .collect::<Result<Vec<Vec<String>>, _>>()
            .unwrap()
    });
    let who = ["박시험", "office", "사무실(왕) 박시험"];
    assert_eq!(by[0], [&["S26 256 자급 블랙"][..], &who[..]].concat());
    assert_eq!(by[1], [&[GTIN][..], &who[..]].concat());
    // 다음에는 글만 와도, 바코드만 와도 저절로 맞아요
    let text_only = galaxy("1234568", "s26 / 256 자급 (블랙)");
    assert_eq!(found(&staff, &text_only), (Some(black), "text".into()));
    let gtin_only = coded(galaxy("1234569", ""), GTIN);
    assert_eq!(found(&staff, &gtin_only), (Some(black), "gtin".into()));
    ok(&put(&staff, &parcel(&ts, vec![text_only, gtin_only])));
    assert_eq!(model_of(&ts, "1234568"), Some(black));
    assert_eq!(model_of(&ts, "1234569"), Some(black));
    // 앱에서 붙인 폰도 같이 맞아요
    let app = kim(&ts);
    let mut u = pasted("7654321", "S26 256 자급 블랙");
    u["brand"] = json!("samsung");
    let v = app_check(&app, vec![u]).json();
    assert_eq!(v["units"][0]["model"]["model_name"], S26);
}

/// 처음 보는 바코드에 직원이 고른 모델은 그 폰의 것뿐이에요. 다음에 온 폰은 [확인]한 폰이 하나라도 있어야 저절로 붙어요: 한 번 잘못 고른 것이
/// 확인도 하기 전에 모든 매장으로 퍼지면 안 돼요.
#[test]
fn a_barcode_picked_by_staff_waits_for_confirm() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let silver = pro(&ts).0;
    ts.work_today("김시험", "창동");
    ts.work_today("이시험", "다산");
    let (staff, other) = (ts.pc_staff("김시험"), ts.pc_staff("이시험"));
    let office = ts.pc_office("박시험");
    let boxed = |number: &str| coded(galaxy(number, ""), GTIN);
    let put_one = |h: &Http, unit: Value| {
        let b = parcel(&ts, vec![unit]);
        ok(&put(h, &b));
        b
    };
    let asked = || {
        for h in [&other, &office] {
            let v = ask(h, &boxed("1234560"));
            assert_eq!((&v["model"], &v["how"]), (&Value::Null, &Value::Null), "{v}");
            assert_eq!(v["candidates"][0]["model_id"], black, "앞의 폰의 것이 첫 후보예요");
        }
    };
    let first = put_one(&staff, with(boxed("1234567"), "model_id", json!(black)));
    asked();
    // 고르지 않고 넣으면 모델 없이 들어가요
    put_one(&other, boxed("1234568"));
    assert_eq!(model_of(&ts, "1234568"), None);
    // 다른 직원이 또 골랐고 처음 것은 반려했어요. 그래도 [확인]한 폰은 없어요
    let second = put_one(&other, with(boxed("1234569"), "model_id", json!(black)));
    assert_eq!(reject(&office, &first).status, 200);
    asked();
    assert_eq!(memory(&ts), []);
    // [확인]하면 기억하고 다음부터 저절로예요
    assert_eq!(confirm(&office, &second).status, 200);
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN}"), black)]);
    assert_eq!(found(&other, &boxed("1234560")), (Some(black), "gtin".into()));

    // 세대 · 용량 · 색을 다 적은 글은 지금처럼 앞의 폰을 따라가요
    let text = "17P 256 실버";
    assert_eq!(found(&other, &line("GPTEST0002", text)), (None, "".into()));
    put_one(&staff, with(line("GPTEST0001", text), "model_id", json!(silver)));
    assert_eq!(found(&other, &line("GPTEST0002", text)), (Some(silver), "recent".into()));
}

#[test]
fn confirm_remembers_only_what_is_sure() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let (_, blue) = pro(&ts);
    seed::model_key(&ts, "gtin", GTIN2, white);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let pick = |unit: Value, id: i64| with(unit, "model_id", json!(id));
    let doubt = with(
        coded(galaxy("1000006", ""), GTIN3),
        "gtin_doubt",
        json!(true),
    );
    let b = parcel(
        &ts,
        vec![
            // 같은 글 · 같은 바코드에 서로 다른 모델
            pick(galaxy("1000001", "S26 256 블랙"), black),
            pick(coded(galaxy("1000002", "s26 256 블랙"), GTIN), white),
            pick(coded(galaxy("1000003", ""), GTIN), black),
            // 이미 화이트인 바코드를 이번만 블랙으로: 그 폰의 글도 기억하지 않아요
            pick(coded(galaxy("1000004", "S26 256G 자급 블랙"), GTIN2), black),
            // 색을 말하지 않는 글
            pick(galaxy("1000005", "S26 256"), black),
            pick(doubt, black),
            // 실버라고 적힌 폰을 딥블루로: 글도 바코드도 기억하지 않아요
            pick(
                coded(
                    line("GPTEST0001", "아이폰 17 프로 256 실버"),
                    "0190000000008",
                ),
                blue,
            ),
            // 확인 전에 뺀 폰
            pick(galaxy("1000007", "갤럭시S26 256기가 블랙"), black),
        ],
    );
    ok(&put(&staff, &b));
    let r = office.post(
        &format!("/pc/api/units/{}/remove", unit_id(&ts, "1000007")),
        &json!({"reason": "잘못 왔어요"}),
    );
    assert_eq!(r.status, 200, "{}", r.json());
    assert_eq!(confirm(&office, &b).status, 200);
    assert_eq!(model_of(&ts, "1000004"), Some(black));
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN2}"), white)]);

    // 폰 앱으로 찍은 폰은 지금처럼 [이름 붙이기]에서만 기억해요
    let mut shot = body::unit_auto("2000001");
    shot["gtin"] = json!(GTIN3);
    let id = ts.app_batch("이시험", "1357", vec![shot]);
    seed::set_unit(&ts, "2000001", &format!("model_id = {black}"));
    assert_eq!(confirm(&office, &json!({"batch_id": id})).status, 200);
    // 시험 묶음도 기억하지 않아요
    ts.work_today("테스트", "다산");
    let tester = ts.pc_staff("테스트");
    let b = parcel(&ts, vec![pick(galaxy("3000001", "S26 256 블랙"), black)]);
    ok(&put(&tester, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    // 시험 묶음은 확인이 재고로 만들지 않더라도 기억은 늘 그대로예요
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN2}"), white)]);
}

/// 옆 상자 것일 수 있는 바코드는 고르거나 [확인]해도 가르치지 않아요: 그 바코드의 진짜 상자가 틀린 색으로 저절로 들어가요.
#[test]
fn a_barcode_of_the_next_box_is_never_taught() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    // 쌓은 상자 넷: 1번 · 3번의 상품 바코드와 2번 · 4번의 번호를 못 읽었어요
    let shot_units = |first: &str, third: &str| -> Vec<Value> {
        let cut = |number: &str, y: f64, next: &str| {
            let [stripe, _] = box_label(number, GTIN3, 0.0, y, 0.0);
            let [_, product] = box_label(number, next, 0.0, y + 186.0, 0.0);
            [stripe, product]
        };
        let photo = [cut(first, 0.0, GTIN2), cut(third, 372.0, GTIN)].concat();
        let v = ok(&staff.post("/pc/api/intake/photo", &json!({ "photos": [photo] })));
        let rows = v["rows"].as_array().unwrap();
        assert_eq!(rows[0]["gtin"], GTIN2, "2번 상자의 것이에요");
        rows.iter()
            .map(|r| {
                with(
                    with(r.clone(), "via", json!("photo")),
                    "carrier",
                    json!("KT"),
                )
            })
            .collect()
    };
    let units = shot_units("1234567", "7654321");
    let units = units.into_iter().map(|u| chosen(u, black)).collect();
    ok(&put(&office, &desk(&ts, units)));
    assert_eq!(memory(&ts), [], "개통실이 골라서 넣었어요");
    let units = shot_units("1000006", "1000007");
    let units = units
        .into_iter()
        .map(|u| with(u, "model_id", json!(black)))
        .collect();
    let b = parcel(&ts, units);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    assert_eq!(memory(&ts), [], "직원이 골라서 [확인]했어요");
    // 2번 상자는 화이트예요
    let real = coded(galaxy("1000008", ""), GTIN2);
    let v = ask(&staff, &real);
    assert_eq!((&v["model"], &v["how"]), (&Value::Null, &Value::Null));
    ok(&put(&office, &desk(&ts, vec![chosen(real, white)])));
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN2}"), white)]);
}

/// 사진이나 찍개로 읽은 줄: 번호 바코드에 적힌 기종(`SMA175AA`)까지 와요.
fn labelled(number: &str, code: &str, gtin: &str) -> Value {
    let unit = coded(galaxy(number, ""), gtin);
    let unit = with(unit, "raw", json!(checked(format!("{code}{number}"))));
    with(unit, "code", json!(code))
}

/// `GTIN`이 F766의 것인 줄 아는 재고(F766, A175). `remembered`가 아니면 최근에 들어온 폰으로만 알아요.
fn flip_and_a17(ts: &TestServer, remembered: bool) -> (i64, i64) {
    let model = |name: &str, size: &str| seed::model(ts, name, "블루", Some(size), None);
    let flip = model("SM-F766N_256G", "256G");
    let a17 = model("SM-A175N_128G", "128G");
    if remembered {
        seed::model_key(ts, "gtin", GTIN, flip);
    } else {
        let recent = &[("samsung", "1000009", Some(flip))];
        seed::batch(ts, "창동", "stock", recent, "2026-12-01");
        seed::set_unit(ts, "1000009", &format!("gtin = '{GTIN}', gtin_doubt = 0"));
    }
    (flip, a17)
}

/// 기종이 달라서 물은 폰을 고르지 않고 넣고 [이름 붙이기]로 정해도 그 폰만 바뀌어요: 옆 상자의 상품 바코드로 그 상자까지 따라
/// 바꾸거나, 그 바코드를 고른 모델의 것으로 기억하면 안 돼요.
#[test]
fn naming_a_phone_with_the_barcode_of_another_model_changes_only_that_phone() {
    for remembered in [true, false] {
        let ts = TestServer::start();
        let (flip, a17) = flip_and_a17(&ts, remembered);
        let before = memory(&ts);
        ts.work_today("김시험", "창동");
        let staff = ts.pc_staff("김시험");
        let office = ts.pc_office("박시험");
        let b = parcel(
            &ts,
            vec![
                labelled("1000001", "SMF766NZ", GTIN),
                labelled("1000002", "SMA175AA", GTIN),
            ],
        );
        ok(&put(&staff, &b));
        assert_eq!(model_of(&ts, "1000001"), Some(flip));
        assert_eq!(model_of(&ts, "1000002"), None);

        let id = unit_id(&ts, "1000002");
        let url = format!("/pc/api/units/{id}/model");
        let v = ok(&office.get(&url));
        // 그 바코드의 모델이 아니라 상자에 적힌 기종의 모델을 권해요
        let told = v["candidates"].as_array().unwrap().iter();
        let told: Vec<_> = told.map(|m| &m["model_id"]).collect();
        assert_eq!(told, [&json!(a17)], "기억 {remembered}");
        assert_eq!(
            v["warn"],
            "번호 바코드는 SM-A175인데 같이 온 모델은 달라요(SM-F766). 모델을 확인해 주세요"
        );
        // 그 바코드가 누구의 것인지 물어요: 먼저 온 폰이 틀렸을 수도 있어요
        let r = office.post(&url, &json!({ "model_id": a17 }));
        assert_eq!((r.status, r.code().as_str()), (409, "key_bound"));
        let e = r.json()["error"].clone();
        let keys = json!([{ "kind": "gtin", "key": GTIN, "model_id": flip }]);
        assert_eq!((&e["gtin_only"], &e["keys"]), (&json!(true), &keys));
        let what = match remembered {
            true => "이 상품 바코드는 지금 SM-F766N_256G 블루로 기억돼 있어요",
            false => "이 상품 바코드로 들어온 폰은 SM-F766N_256G 블루예요",
        };
        let ask = "이 상자의 바코드가 맞으면 [바코드도 바꾸기], 옆 상자의 것이면 [이 폰만 이름 붙이기]를 눌러 주세요";
        assert_eq!(e["message"], format!("{what}. {ask}"));
        let v = ok(&office.post(&url, &json!({ "model_id": a17, "gtin": "leave" })));
        assert_eq!((&v["applied_unit_ids"], &v["saved_keys"]), (&json!([id]), &json!([])));
        assert_eq!(model_of(&ts, "1000001"), Some(flip), "기억 {remembered}");
        assert_eq!(model_of(&ts, "1000002"), Some(a17));
        assert_eq!(memory(&ts), before, "기억 {remembered}");
        // [확인]은 되고, 그 바코드는 여전히 F766의 것이에요
        assert_eq!(confirm(&office, &b).status, 200);
        assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN}"), flip)]);
        let next = coded(galaxy("1000004", ""), GTIN);
        assert_eq!(found(&staff, &next), (Some(flip), "gtin".into()));
    }
}

/// 먼저 온 폰에 붙은 것이 틀렸을 수도 있어요: 이 상자의 바코드가 맞다고 한 번 답하면 같은 묶음도 다음 상자도 따라와요.
#[test]
fn a_barcode_first_seen_on_the_wrong_galaxy_is_fixed_by_naming_once() {
    let ts = TestServer::start();
    let (flip, a17) = flip_and_a17(&ts, false);
    seed::set_unit(&ts, "1000009", &format!("model_id = {a17}"));
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let flips = ["1000001", "1000002", "1000003"].map(|n| labelled(n, "SMF766NZ", GTIN));
    ok(&put(&staff, &parcel(&ts, flips.to_vec())));
    let url = format!("/pc/api/units/{}/model", unit_id(&ts, "1000002"));
    let (status, code, _) = refused(&office.post(&url, &json!({ "model_id": flip })));
    assert_eq!((status, code.as_str()), (409, "key_bound"));
    ok(&office.post(&url, &json!({ "model_id": flip, "gtin": "move" })));
    for number in ["1000001", "1000002", "1000003"] {
        assert_eq!(model_of(&ts, number), Some(flip), "{number}");
    }
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN}"), flip)]);
    let next = labelled("1000004", "SMF766NZ", GTIN);
    assert_eq!(found(&staff, &next), (Some(flip), "gtin".into()));
}

/// 한 묶음에 틀린 기종을 골라 넣었어도 하나만 고치면 같은 바코드의 폰이 같이 고쳐져요: 틀린 폰들이 서로를 뒷받침하지 않아요.
#[test]
fn phones_of_one_wrong_pick_are_fixed_together() {
    let ts = TestServer::start();
    let flip = seed::model(&ts, "SM-F766N_256G", "블루", Some("256G"), None);
    let a17 = seed::model(&ts, "SM-A175N_128G", "블루", Some("128G"), None);
    ts.work_today("김시험", "창동");
    let numbers = ["1000001", "1000002", "1000003"];
    let wrong = |n: &str| with(labelled(n, "SMA175AA", GTIN), "model_id", json!(flip));
    let b = parcel(&ts, numbers.map(wrong).to_vec());
    ok(&put(&ts.pc_staff("김시험"), &b));
    ok(&name_unit(&ts, &ts.pc_office("박시험"), "1000001", a17, false));
    for number in numbers {
        assert_eq!(model_of(&ts, number), Some(a17), "{number}");
    }
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN}"), a17)]);
}

/// 넣을 때 바로 골랐어도 같아요: 최근 폰으로만 아는 바코드의 다음 상자가 두 모델을 말하면 안 돼요.
#[test]
fn picking_another_model_leaves_the_barcode_to_its_own() {
    let ts = TestServer::start();
    let (flip, a17) = flip_and_a17(&ts, false);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let next = labelled("1000003", "SMF766NZ", GTIN);
    assert_eq!(found(&staff, &next), (Some(flip), "recent".into()));
    let a175 = |number: &str| labelled(number, "SMA175AA", GTIN);
    ok(&put(
        &office,
        &desk(&ts, vec![chosen(a175("1000001"), a17)]),
    ));
    assert_eq!(found(&staff, &next), (Some(flip), "recent".into()));
    // 직원이 고르고 개통실이 [확인]해도, 이 번호만 고쳐서 넣어도 같아요
    let b = parcel(&ts, vec![with(a175("1000002"), "model_id", json!(a17))]);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    let alone = with(a175("1000005"), "model_id", json!(a17));
    ok(&put(&office, &desk(&ts, vec![alone])));
    for number in ["1000001", "1000002", "1000005"] {
        assert_eq!(model_of(&ts, number), Some(a17));
    }
    assert_eq!(memory(&ts), []);
    assert_eq!(found(&staff, &next), (Some(flip), "recent".into()));
}

/// 들어올 때는 아무도 모르던 바코드여도, 이름을 붙이기 전에 다른 기종의 폰에 붙어 왔으면 물어요. 앱으로 찍은 폰은 직원에게 말해요.
#[test]
fn a_barcode_seen_on_another_galaxy_later_is_asked() {
    let ts = TestServer::start();
    let flip = seed::model(&ts, "SM-F766N_256G", "블루", Some("256G"), None);
    let a17 = seed::model(&ts, "SM-A175N_128G", "블루", Some("128G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let picked = |unit: Value, model: i64| with(unit, "model_id", json!(model));
    let first = parcel(&ts, vec![labelled("1000001", "SMA175AA", GTIN)]);
    ok(&put(&staff, &first));
    let flips = vec![picked(labelled("1000002", "SMF766NZ", GTIN), flip)];
    ok(&put(&staff, &parcel(&ts, flips)));
    let url = format!("/pc/api/units/{}/model", unit_id(&ts, "1000001"));
    let (status, code, _) = refused(&office.post(&url, &json!({ "model_id": a17 })));
    assert_eq!((status, code.as_str()), (409, "key_bound"));
    ok(&office.post(&url, &json!({ "model_id": a17, "gtin": "leave" })));
    assert_eq!(confirm(&office, &first).status, 200);
    assert_eq!(memory(&ts), []);

    let mut shot = body::unit_auto("1000003");
    shot["gtin"] = json!(GTIN);
    shot["code"] = json!("SMA175AA");
    let v = ok(&app_check(&kim(&ts), vec![shot]));
    let line = &v["units"][0];
    assert_eq!(line["model"], Value::Null);
    assert_eq!(
        line["message"],
        "옆 상자의 상품 바코드가 붙은 것 같아요. 그 상자만 따로 비춰 주세요"
    );
}

/// 글이 번호와 맞아도 옆 상자의 바코드는 그 폰의 것이 아니에요: 그 바코드로 묶거나 가르치지 않아요. 회사가 다른 상자의 것도 같아요.
#[test]
fn a_text_that_fits_the_number_does_not_vouch_for_the_barcode() {
    let ts = TestServer::start();
    let (flip, a17) = flip_and_a17(&ts, false);
    let (silver, _) = pro(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let said = |unit: Value, text: &str| with(unit, "name", json!(text));
    // 최근 폰으로만 아는 바코드: 글로 모델을 찾았지만 [확인]해도 그 바코드를 A175의 것으로 기억하지 않아요
    let a175 = said(labelled("1000001", "SMA175AA", GTIN), "SM-A175N 128 블루");
    let v = ask(&staff, &a175);
    assert_eq!(v["model"]["model_id"], a17);
    assert_eq!(v["group"], "text:SMA175N128블루");
    let b = parcel(&ts, vec![a175]);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    assert_eq!(memory(&ts), [kept("text:SMA175N128블루", a17)]);
    // 기억한 바코드도 같아요. 회사가 다른 상자의 것도요
    seed::model_key(&ts, "gtin", GTIN, flip);
    let iphone = |number: &str, text: &str| said(coded(line(number, ""), GTIN), text);
    let v = read(
        &office,
        vec![
            labelled("1000002", "SMF766NZ", GTIN),
            said(labelled("1000003", "SMA175AA", GTIN), "SM-A175N 128 블루"),
            iphone("GPTEST0001", "아이폰 17 프로 256 실버"),
        ],
    );
    for (i, model, group) in [
        (0, flip, format!("gtin:{GTIN}")),
        (1, a17, "text:SMA175N128블루".into()),
        (2, silver, "text:아이폰17프로256실버".into()),
    ] {
        assert_eq!((&v[i]["model"]["model_id"], &v[i]["group"]), (&json!(model), &json!(group)));
    }
    // 고르지 않고 넣고 이름을 붙여도 아이폰 하나만이에요
    let phones = vec![
        coded(line("GPTEST0002", ""), GTIN),
        labelled("1000004", "SMF766NZ", GTIN),
    ];
    ok(&put(&staff, &parcel(&ts, phones)));
    let id = unit_id(&ts, "GPTEST0002");
    let url = format!("/pc/api/units/{id}/model");
    let v = ok(&office.post(&url, &json!({ "model_id": silver, "gtin": "leave" })));
    assert_eq!(v["applied_unit_ids"], json!([id]));
    assert_eq!(model_of(&ts, "1000004"), Some(flip));
}

#[test]
fn confirm_remembers_phones_already_sold() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let b = parcel(
        &ts,
        vec![with(
            coded(galaxy("1234567", ""), GTIN),
            "model_id",
            json!(black),
        )],
    );
    ok(&put(&staff, &b));
    seed::mark_out(&ts, "1234567", "sale", false);
    assert_eq!(confirm(&ts.pc_admin(), &b).status, 200);
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN}"), black)]);
}

#[test]
fn office_picks_are_remembered_at_once() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let mut names = 0;
    for (h, who, role) in [
        (ts.pc_office("박시험"), "박시험", "office"),
        (ts.pc_admin(), "관리자", "admin"),
    ] {
        names += 1;
        let text = format!("S26 256 블랙 {names}");
        // 고르지 않은 줄(모델만 온 줄)은 [확인] 때예요
        let plain = with(
            galaxy(&format!("100000{names}"), &text),
            "model_id",
            json!(black),
        );
        ok(&put(&h, &desk(&ts, vec![plain])));
        let was = memory(&ts);
        let unit = chosen(galaxy(&format!("200000{names}"), &text), black);
        ok(&put(&h, &desk(&ts, vec![unit])));
        let now = memory(&ts);
        assert_eq!(now.len(), was.len() + 1, "{now:?}");
        let by = ts.read(|c| {
            c.query_row(
                "SELECT text, by_name, by_role FROM model_texts ORDER BY at DESC, rowid DESC",
                [],
                |r| {
                    (0..3)
                        .map(|i| r.get::<_, String>(i))
                        .collect::<Result<Vec<_>, _>>()
                },
            )
            .unwrap()
        });
        assert_eq!(by, [text.as_str(), who, role]);
        assert_eq!(
            found(&h, &galaxy("9999999", &text)),
            (Some(black), "text".into())
        );
    }
    // 새로 만든 모델도 기억해요
    let h = ts.pc_office("박시험");
    let new = json!({"model_name": "SM-F766N_256G", "colour": "블루"});
    let unit = coded(galaxy("3000001", "Z플립7 256 블루"), GTIN3);
    let unit = with(with(unit, "new_model", new), "picked", json!(true));
    let twin = coded(galaxy("3000002", ""), GTIN3);
    ok(&put(&h, &desk(&ts, vec![unit.clone(), twin])));
    let made = model_of(&ts, "3000001").unwrap();
    assert!(memory(&ts).contains(&kept(&format!("gtin:{GTIN3}"), made)));
    assert!(memory(&ts).contains(&kept("text:Z플립7256블루", made)));
    // 한 묶음에서 같은 글을 서로 다른 모델로 고르면 그 글은 기억하지 않아요(바코드는 폰마다 기억해요)
    let was = memory(&ts);
    let b = desk(
        &ts,
        vec![
            chosen(coded(galaxy("4000001", "S26 256 자급 화이트"), GTIN), white),
            chosen(coded(galaxy("4000002", "S26 256 자급 화이트"), GTIN2), black),
        ],
    );
    ok(&put(&h, &b));
    let mut want = was;
    want.push(kept(&format!("gtin:{GTIN}"), white));
    want.push(kept(&format!("gtin:{GTIN2}"), black));
    want.sort();
    assert_eq!(memory(&ts), want);
}

#[test]
fn changing_a_known_model_asks_this_time_or_always() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let h = ts.pc_office("박시험");
    let gtin = format!("gtin:{GTIN}");
    let text = "text:S26256새벽빛";
    let unit = |n: u32| coded(galaxy(&format!("10000{n:02}"), "S26 256 새벽빛"), GTIN);
    ok(&put(&h, &desk(&ts, vec![chosen(unit(1), black)])));
    // 표에 없는 색을 부른 글은 저절로 배우지 않아요(다음 폰은 블랙이 아닐 수 있어요). 바코드는 배워요
    let first = [kept(&gtin, black)];
    assert_eq!(memory(&ts), first);
    let v = ask(&h, &unit(2));
    assert_eq!(
        (&v["model"]["model_id"], &v["group"]),
        (&json!(black), &json!(gtin))
    );
    // [이번만]: 그 폰만 바뀌어요
    for rebind in [Value::Null, json!([]), json!([text]), json!(["gtin:1"])] {
        let b = with(desk(&ts, vec![chosen(unit(2), white)]), "rebind", rebind);
        ok(&put(&h, &b));
        assert_eq!(model_of(&ts, "1000002"), Some(white));
        assert_eq!(memory(&ts), first);
        seed::set_unit(&ts, "1000002", "state = 'rejected'");
    }
    // [다음부터도]: 바코드 줄이면 바코드를 말한 것이에요
    let group = v["group"].clone();
    let b = with(
        desk(&ts, vec![chosen(unit(3), white)]),
        "rebind",
        json!([group]),
    );
    ok(&put(&h, &b));
    assert_eq!(memory(&ts), [kept(&gtin, white)]);
    assert_eq!(found(&h, &unit(4)), (Some(white), "gtin".into()));
    // 바코드 없는 줄은 글이 그 줄의 이름이에요. [다음부터도]라고 하면 그 색 이름을 배워요
    let text_only = |n: u32| galaxy(&format!("10000{n:02}"), "S26 256 새벽빛");
    let v = ask(&h, &text_only(5));
    assert_eq!((&v["model"], &v["group"]), (&Value::Null, &json!(text)));
    let b = desk(&ts, vec![chosen(text_only(5), black)]);
    ok(&put(&h, &with(b, "rebind", json!([text]))));
    assert_eq!(memory(&ts), [kept(&gtin, white), kept(text, black)]);
    assert_eq!(found(&h, &text_only(7)), (Some(black), "text".into()));
    // 바코드와 글이 어긋난 줄은 물어요. 고르면서 [다음부터도]면 둘 다 고른 것이 돼요
    let v = ask(&h, &unit(6));
    assert_eq!(v["model"], Value::Null);
    let b = desk(&ts, vec![chosen(unit(6), white)]);
    ok(&put(&h, &with(b, "rebind", json!([gtin]))));
    let known = [kept(&gtin, white), kept(text, white)];
    assert_eq!(memory(&ts), known);

    // 모델 표의 이름으로 맞은 글도 같아요: [이번만]은 그 폰만, [다음부터도]면 이름과 달라 보여도 그 말을 들어요
    let (silver, blue) = pro(&ts);
    let named = |n: u32| line(&format!("GPTEST00{n:02}"), "아이폰 17 프로 256 실버");
    assert_eq!(found(&h, &named(1)), (Some(silver), "name".into()));
    ok(&put(&h, &desk(&ts, vec![chosen(named(1), blue)])));
    assert_eq!(model_of(&ts, "GPTEST0001"), Some(blue));
    assert_eq!(memory(&ts), known);
    assert_eq!(found(&h, &named(2)), (Some(silver), "name".into()));
    let group = ask(&h, &named(2))["group"].clone();
    let b = desk(&ts, vec![chosen(named(2), blue)]);
    ok(&put(&h, &with(b, "rebind", json!([group]))));
    assert_eq!(found(&h, &named(3)), (Some(blue), "text".into()));
}

/// 바코드 줄의 [다음부터도]는 바코드를 말한 것이에요: 거래처가 이름을 대충 적은 폰 한 대 때문에, 바르게 적힌 다음 폰들까지 다른
/// 모델이 되면 안 돼요.
#[test]
fn always_on_a_barcode_line_leaves_a_text_that_names_another_model() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let h = ts.pc_office("박시험");
    let text = |n: u32| line(&format!("GPTEST00{n:02}"), "아이폰 17 프로 256 실버");
    let unit = |n: u32| coded(text(n), GTIN);
    let v = ask(&h, &unit(1));
    assert_eq!(
        (&v["model"]["model_id"], &v["how"], &v["group"]),
        (
            &json!(silver),
            &json!("name"),
            &json!(format!("gtin:{GTIN}"))
        )
    );
    let b = desk(&ts, vec![chosen(unit(1), blue)]);
    ok(&put(&h, &with(b, "rebind", json!([v["group"]]))));
    let want = [kept(&format!("gtin:{GTIN}"), blue)];
    assert_eq!(memory(&ts), want);
    // 바코드만 온 줄은 고른 모델, 글만 온 줄과 다른 바코드의 줄은 글이 말하는 모델이에요
    let bare = coded(line("GPTEST0002", ""), GTIN);
    assert_eq!(found(&h, &bare), (Some(blue), "gtin".into()));
    assert_eq!(found(&h, &text(3)), (Some(silver), "name".into()));
    let other = coded(text(4), GTIN2);
    assert_eq!(found(&h, &other), (Some(silver), "name".into()));
    // 둘이 어긋난 줄은 바코드의 모델을 앞에 두고 물어요. 골라도 글은 그대로예요
    let v = ask(&h, &unit(5));
    assert_eq!(v["model"], Value::Null);
    assert_eq!(v["candidates"][0]["model_id"], blue);
    ok(&put(&h, &desk(&ts, vec![chosen(unit(5), blue)])));
    assert_eq!(memory(&ts), want);
}

#[test]
fn naming_remembers_the_text_too() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let (silver, blue) = pro(&ts);
    seed::model_key(&ts, "gtin", GTIN2, white);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let known = memory(&ts);
    let b = parcel(
        &ts,
        vec![
            galaxy("1000001", "S26 256 자급 블랙"),
            galaxy("1000002", "s26-256 자급 블랙"),
            galaxy("1000003", "S26 256"),
            galaxy("1000004", "S26 256"),
            // 글은 블랙인데 바코드는 화이트: 같은 글이라고 저절로 바꾸지 않아요
            coded(galaxy("1000005", "S26 256 자급 블랙"), GTIN2),
            // 갤럭시 글인데 번호는 아이폰이에요
            line("GPTEST0009", "S26 256 자급 블랙"),
            line("GPTEST0001", "아이폰 17 프로 256 실버"),
            line("GPTEST0002", "아이폰 17 프로 256 실버"),
        ],
    );
    ok(&put(&staff, &b));
    let ids = |numbers: &[&str]| json!(numbers.iter().map(|n| unit_id(&ts, n)).collect::<Vec<_>>());
    let text = json!({"kind": "text", "key": "S26256자급블랙"});
    let r = name_unit(&ts, &office, "1000001", black, false);
    assert_eq!(
        ok(&r),
        json!({"model_id": black, "applied_unit_ids": ids(&["1000001", "1000002"]), "saved_keys": [text], "same_text_unit_ids": [], "same_text_model_id": null})
    );
    assert_eq!(model_of(&ts, "1000002"), Some(black));
    assert_eq!(model_of(&ts, "1000005"), None);
    assert_eq!(model_of(&ts, "GPTEST0009"), None);
    let mut want = known;
    want.push(kept("text:S26256자급블랙", black));
    assert_eq!(memory(&ts), want);
    // 색을 말하지 않는 글은 그 폰만이에요
    let r = name_unit(&ts, &office, "1000003", white, false);
    assert_eq!(
        ok(&r),
        json!({"model_id": white, "applied_unit_ids": ids(&["1000003"]), "saved_keys": [], "same_text_unit_ids": ids(&["1000004"]), "same_text_model_id": null})
    );
    // 글이 스스로 다른 모델을 말하면 그 폰만 바꾸고 글은 기억하지 않아요
    assert_eq!(model_of(&ts, "GPTEST0001"), Some(silver));
    let r = name_unit(&ts, &office, "GPTEST0001", blue, false);
    assert_eq!(ok(&r)["applied_unit_ids"], ids(&["GPTEST0001"]));
    assert_eq!(model_of(&ts, "GPTEST0002"), Some(silver));
    assert_eq!(memory(&ts), want);
    // 다음에 온 같은 글은 저절로 맞아요. 한 대만 화이트로 고쳐도 `블랙`이라는 글은 블랙 그대로예요
    let next = galaxy("2000001", "S26 256 자급 블랙");
    assert_eq!(found(&staff, &next), (Some(black), "text".into()));
    let b = parcel(
        &ts,
        vec![
            next,
            galaxy("2000002", "S26 256 자급 블랙"),
            galaxy("2000003", "S26 256 자급 블랙"),
            galaxy("2000004", "S26 256 새벽빛"),
            galaxy("2000005", "S26 256 새벽빛"),
        ],
    );
    ok(&put(&staff, &b));
    let r = name_unit(&ts, &office, "2000001", white, false);
    assert_eq!(ok(&r)["applied_unit_ids"], ids(&["2000001"]));
    assert_eq!(memory(&ts), want);
    // 표에 없는 색을 부른 글도 그 폰만이에요
    let r = name_unit(&ts, &office, "2000004", black, false);
    assert_eq!(
        ok(&r),
        json!({"model_id": black, "applied_unit_ids": ids(&["2000004"]), "saved_keys": [], "same_text_unit_ids": ids(&["2000005"]), "same_text_model_id": null})
    );
    assert_eq!(memory(&ts), want);

    // 이미 기억한 글은 물어야 바뀌어요: 개통실이 [다음부터도] 화이트라고 잘못 가르친 글이에요
    let key = "text:S26256자급블랙";
    let odd = chosen(galaxy("3000001", "S26 256 자급 블랙"), white);
    ok(&put(&office, &with(desk(&ts, vec![odd]), "rebind", json!([key]))));
    want.pop();
    want.push(kept(key, white));
    assert_eq!(memory(&ts), want);
    let wrong = ["3000002", "3000003"].map(|n| galaxy(n, "S26 256 자급 블랙"));
    ok(&put(&staff, &parcel(&ts, wrong.to_vec())));
    let r = name_unit(&ts, &office, "3000003", black, false);
    assert_eq!((r.status, r.code().as_str()), (409, "key_bound"));
    let e = r.json()["error"].clone();
    assert_eq!(
        e["message"],
        format!("이 글은 지금 {S26} 화이트예요. 바꿀까요?")
    );
    let text = json!({"kind": "text", "key": "S26256자급블랙", "model_id": white});
    assert_eq!(e["keys"], json!([text]));
    assert_eq!(memory(&ts), want);
    assert_eq!(model_of(&ts, "3000003"), Some(white));
    let r = name_unit(&ts, &office, "3000003", black, true);
    assert_eq!(
        ok(&r)["applied_unit_ids"],
        ids(&["3000002", "3000003"]),
        "같은 글로 같은 모델이 됐던 폰도 같이 바뀌어요"
    );
    assert_eq!(model_of(&ts, "3000002"), Some(black));
    want.pop();
    want.push(kept(key, black));
    assert_eq!(memory(&ts), want);
}

/// 표에 없는 폰의 창에 최근에 들어온 다른 폰의 단추가 있으면 안 돼요: 누르면 묻지 않고 붙어요. 이름을 말하지 않는 글에는 최근 모델을 보여
/// 줘요.
#[test]
fn a_phone_not_in_the_table_gets_no_button_of_another_phone() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let (silver, blue) = pro(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let came = [
        chosen(galaxy("1000001", ""), black),
        chosen(galaxy("1000002", ""), white),
        chosen(line("GPTEST0001", ""), silver),
        chosen(line("GPTEST0002", ""), blue),
    ];
    ok(&put(&office, &desk(&ts, came.to_vec())));
    let phones = [
        (galaxy("2000001", "키즈폰 블랙"), vec![]),
        (galaxy("2000002", "갤럭시 가상폰 블랙"), vec![]),
        (galaxy("2000003", "갤럭시 가상폰 블랙"), vec![]),
        (galaxy("2000004", "SM-F799N_256G 블랙"), vec![]),
        (line("GPTEST1001", "UIPAIR-256 스카이블루"), vec![]),
        (line("GPTEST1002", "UIPSE4-128 화이트"), vec![]),
        (line("GPTEST1003", "아이폰 에어 256 블루"), vec![]),
        (galaxy("2000005", "블랙"), vec![black]),
        (galaxy("2000006", "갤럭시 256 화이트"), vec![white]),
        (line("GPTEST1004", ""), vec![blue, silver]),
    ];
    let units = phones.each_ref().map(|(unit, _)| unit.clone());
    ok(&put(&staff, &parcel(&ts, units.to_vec())));
    let ids = |number: &str| {
        let url = format!("/pc/api/units/{}/model", unit_id(&ts, number));
        let v = ok(&office.get(&url));
        let list = v["candidates"].as_array().unwrap().clone();
        list.iter().map(|m| m["model_id"].as_i64().unwrap()).collect::<Vec<_>>()
    };
    for (unit, want) in &phones {
        assert_eq!(ids(unit["number"].as_str().unwrap()), *want, "{}", unit["name"]);
    }
    // 같은 글에 사람이 붙인 모델은 이름이 달라도 보여요
    ok(&name_unit(&ts, &office, "2000002", white, false));
    assert_eq!(ids("2000003"), [white]);
}

/// 국내 갤럭시 코드는 N으로 끝나요. N을 빼고 적은 글도 표의 그 모델이고, 표에 없으면 N을 붙여 만들어요: 그대로 만들면 같은 폰의 모델이
/// 둘이 돼요.
#[test]
fn a_galaxy_code_without_its_n_is_the_same_model() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let a17 = seed::model(&ts, "SM-A175N_128G", "그레이", Some("128GB"), Some("갤럭시 A17"));
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let phones = [
        ("1000001", "S942 256 레드", vec![black, white], Some((S26, "레드"))),
        ("1000002", "A175 128 화이트", vec![a17], Some(("SM-A175N_128G", "화이트"))),
        ("1000003", "F776 256 옐로우", vec![], Some(("SM-F776N_256G", "옐로우"))),
        ("1000004", "SM-F776 512 옐로우", vec![], Some(("SM-F776N_512G", "옐로우"))),
        ("1000005", "SM-S948B 256 블랙", vec![], Some(("SM-S948B_256G", "블랙"))),
    ];
    let units = phones.each_ref().map(|(number, text, ..)| galaxy(number, text));
    ok(&put(&staff, &parcel(&ts, units.to_vec())));
    for (number, text, want, new) in phones {
        let url = format!("/pc/api/units/{}/model", unit_id(&ts, number));
        let v = ok(&office.get(&url));
        let list = v["candidates"].as_array().unwrap();
        let mut ids: Vec<i64> = list.iter().map(|m| m["model_id"].as_i64().unwrap()).collect();
        ids.sort_unstable();
        assert_eq!(ids, want, "{text}");
        let new = new.map(|(name, colour)| json!({"model_name": name, "colour": colour}));
        assert_eq!(v["suggest"], json!(new), "{text}");
    }
}

/// 확인 대기 목록의 '모델 이름 붙일 것 n가지'와 묶음의 [다음 이름 붙이기]는 폰 수가 아니라 글의 가짓수예요(PS3-4 · PS3-6).
#[test]
fn phones_to_name_are_counted_by_their_text() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let (silver, _) = pro(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let b = parcel(
        &ts,
        vec![
            galaxy("1000001", "갤럭시 가상폰 블랙"),
            galaxy("1000002", "S26 256 자급 블랙"),
            line("GPTEST0001", "UIP17PR-256 실버"),
            // 띄어쓰기 · 대소문자만 다른 글은 같은 글이에요
            galaxy("1000003", "s26-256 자급 블랙"),
            galaxy("1000004", "갤럭시 가상폰  블랙"),
            // 글이 달라도 상품 바코드가 같으면 한 번에 붙어요
            coded(galaxy("1000005", "가상폰 A"), GTIN2),
            coded(galaxy("1000006", ""), GTIN2),
            // 갤럭시 글인데 번호는 아이폰이에요: 앞의 두 대를 따라가지 않아요
            line("GPTEST0002", "S26 256 자급 블랙"),
            // 아무 말도 없는 두 대는 서로 같은 폰인지 몰라요
            galaxy("1000007", ""),
            galaxy("1000008", ""),
        ],
    );
    ok(&put(&staff, &b));
    let id = b["batch_id"].as_str().unwrap();
    let view = || office.get(&format!("/pc/api/batches/{id}")).json();
    let groups = |numbers: &[&[&str]]| {
        let ids = |g: &&[&str]| g.iter().map(|n| unit_id(&ts, n)).collect::<Vec<_>>();
        json!(numbers.iter().map(ids).collect::<Vec<_>>())
    };
    let words: &[&str] = &["1000001", "1000004"];
    let s26_text: &[&str] = &["1000002", "1000003"];
    let same_code: &[&str] = &["1000005", "1000006"];
    let rest: [&[&str]; 3] = [&["GPTEST0002"], &["1000007"], &["1000008"]];
    assert_eq!(
        model_of(&ts, "GPTEST0001"),
        Some(silver),
        "저절로 찾은 폰은 붙일 것이 아니에요"
    );
    assert_eq!(
        view()["to_name"],
        groups(&[words, s26_text, same_code, rest[0], rest[1], rest[2]])
    );
    let now = marks(&office, &b["batch_id"]);
    assert_eq!((&now["new_model"], &now["name_kinds"]), (&json!(9), &json!(6)));

    // 한 번 붙이면 그 글이 빠져요
    ok(&name_unit(&ts, &office, "1000003", black, false));
    assert_eq!(
        view()["to_name"],
        groups(&[words, same_code, rest[0], rest[1], rest[2]])
    );
    // 다 적지 않은 글은 한 대씩이라 남은 한 대가 그대로 있어요
    ok(&name_unit(&ts, &office, "1000001", black, false));
    let left: &[&str] = &["1000004"];
    assert_eq!(
        view()["to_name"],
        groups(&[left, same_code, rest[0], rest[1], rest[2]])
    );
}

/// [이름 붙이기] 창의 맨 위 단추와 '새로 만들기' 칸은 [입고하기]와 같은 셈이에요(PS3-3). 번호와 회사가 다른 모델만 단추로 안 보여요.
#[test]
fn the_naming_window_gets_what_the_intake_screen_gets() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let (silver, blue) = pro(&ts);
    let a17 = seed::model(&ts, "SM-A175N_128G", "그레이", Some("128GB"), Some("갤럭시 A17"));
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let phones = [
        galaxy("1000001", "S26 256 자급 블랙"),
        line("GPTEST0001", "아이폰 17 프로 256"),
        line("GPTEST0002", "UIP18PR-256 실버"),
        line("GPTEST0003", "S26 256 블랙"),
        line("GPTEST0004", ""),
    ];
    let intake = phones.each_ref().map(|u| ask(&staff, u));
    ok(&put(&staff, &parcel(&ts, phones.to_vec())));
    let url = |number: &str| format!("/pc/api/units/{}/model", unit_id(&ts, number));
    let window = |number: &str| ok(&office.get(&url(number)));
    let ids = |v: &Value| {
        let list = v["candidates"].as_array().unwrap();
        list.iter().map(|m| m["model_id"].as_i64().unwrap()).collect::<Vec<_>>()
    };
    let numbers = ["1000001", "GPTEST0001", "GPTEST0002", "GPTEST0003", "GPTEST0004"];
    for (number, intake) in numbers.iter().zip(&intake) {
        let v = window(number);
        let mut offered = ids(intake);
        if intake["kind_warn"] == true {
            assert_eq!(offered, [black], "{number}");
            offered.clear();
        }
        assert_eq!(ids(&v), offered, "{number}");
        assert_eq!(v["suggest"], intake["suggest"], "{number}");
        assert_eq!(v["warn"].is_string(), intake["kind_warn"] == true, "{number}");
    }
    // 창은 이 다섯 칸으로 이름마다 한 줄을 그려요(`stock-views.test.mjs`의 지어낸 답도 이 모양이에요)
    let hit = json!({"model_id": black, "model_name": S26, "pet_name": null, "colour": "블랙", "capacity": "256G"});
    assert_eq!(window("1000001")["candidates"], json!([hit]));
    let mut both = ids(&window("GPTEST0001"));
    both.sort_unstable();
    assert_eq!(both, [silver, blue]);
    let new = json!({"model_name": "UIP18PR-256", "colour": "실버"});
    assert_eq!(
        window("GPTEST0002"),
        json!({"candidates": [], "suggest": new, "pet_name": null, "warn": null})
    );
    let v = window("GPTEST0003");
    assert_eq!(
        v["warn"],
        "번호는 아이폰인데 같이 온 모델은 갤럭시예요. 모델을 확인해 주세요"
    );
    assert_eq!(v["candidates"], json!([]));

    // 이름 바꾸기: 지금 붙은 모델은 단추로 다시 보이지 않아요
    ok(&name_unit(&ts, &office, "1000001", black, false));
    assert_eq!(ids(&window("1000001")), Vec::<i64>::new());
    ok(&name_unit(&ts, &office, "1000001", white, true));
    assert_eq!(ids(&window("1000001")), [black], "글은 블랙이에요");

    // 앱으로 찍은 폰은 앱이 읽은 이름으로 찾아요
    let mut shot = body::unit_auto("1000009");
    shot["app_model"] = json!({"model": "갤럭시 A17", "colour": "그레이", "capacity": "128GB"});
    ok(&app_register(&ts, &kim(&ts), vec![shot]));
    assert_eq!(model_of(&ts, "1000009"), None);
    assert_eq!(ids(&window("1000009")), [a17]);

    // 새로 만들 때의 펫네임은 진짜 폰 이름뿐이에요. 사람 이름 · 매장 · 통신 방식이 모델 표에 남으면 안 돼요
    let texts = [
        ("UIP18PR-256 (아이폰 18 프로 256G) 실버", Some("아이폰 18 프로")),
        ("UIP18PR-256 실버 (김가상 예약)", None),
        ("아이폰18프로 김가상 512", Some("아이폰 18 프로")),
        ("아이폰 에어 1테라 김가상", Some("아이폰 에어")),
        ("아이폰 김가상", None),
        ("프로 실버", None),
        ("UIP18PR-256 5G", None),
        ("S26 블랙 A17", None),
        ("키즈폰 단독", None),
    ];
    let number = |n: usize| format!("GPTEST1{n:03}");
    let units = texts.iter().enumerate().map(|(n, (text, _))| line(&number(n), text));
    ok(&put(&staff, &parcel(&ts, units.collect())));
    for (n, (text, want)) in texts.iter().enumerate() {
        assert_eq!(window(&number(n))["pet_name"], json!(want), "{text}");
    }

    // 직원은 못 보고, 없는 폰은 없다고 해요
    assert_eq!(staff.get(&url("1000009")).status, 403);
    assert_eq!(office.get("/pc/api/units/999/model").status, 404);
}

/// 이름을 붙일 수 있는 폰만 세요([확인]이 이름을 보는 폰과 같아요): 이동 중 · 확인 뒤에 팔린 폰 · 반려한 폰은 아니에요.
#[test]
fn only_phones_that_can_be_named_are_counted() {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let numbers = ["1000001", "1000002", "1000003", "1000004", "1000005"];
    let units = numbers.map(|n| galaxy(n, &format!("가상폰 {n}")));
    let b = parcel(&ts, units.to_vec());
    ok(&put(&staff, &b));
    seed::mark_out(&ts, "1000001", "sale", false);
    seed::mark_out(&ts, "1000002", "sale", true);
    seed::set_unit(&ts, "1000003", "state = 'transit'");
    seed::set_unit(&ts, "1000004", "state = 'rejected'");
    let id = b["batch_id"].as_str().unwrap();
    let view = office.get(&format!("/pc/api/batches/{id}")).json();
    let want = json!([[unit_id(&ts, "1000001")], [unit_id(&ts, "1000005")]]);
    assert_eq!(view["to_name"], want);
    assert_eq!(marks(&office, &b["batch_id"])["name_kinds"], 2);
}

/// 붙인 글과 다른 모델이 붙은 폰은 목록과 묶음에서 알려요: 그냥 [확인]하면 틀린 재고가 돼요. 줄여 적었을 뿐인 글과 사람이 기억시킨 글은
/// 다른 것이 아니에요.
#[test]
fn phones_whose_model_fights_the_text_are_told() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let (silver, _) = pro(&ts);
    let ultra = seed::model(&ts, "SM-S948N_256G", "블랙", Some("256G"), Some("갤럭시 S26 울트라"));
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let b = parcel(
        &ts,
        vec![
            chosen(galaxy("1000001", "S26 256 블랙"), black),
            chosen(galaxy("1000002", "S26"), black),
            chosen(galaxy("1000003", "김가상 예약"), black),
            chosen(galaxy("1000004", ""), black),
            chosen(line("GPTEST0001", "17프로 256 실버 김가상"), silver),
            // 표에 없는 색 · 표에 없는 용량 · 표에 있는 다른 색
            chosen(galaxy("1000005", "S26 256 레드"), black),
            chosen(galaxy("1000006", "S26 512 블랙"), ultra),
            chosen(galaxy("1000007", "S26 256 블랙 김가상"), white),
            // 모델이 없는 폰은 이름 붙일 것으로 세요
            galaxy("1000008", "가상폰 256 레드"),
        ],
    );
    ok(&put(&staff, &b));
    let id = b["batch_id"].as_str().unwrap();
    let told = |numbers: &[&str]| {
        let view = office.get(&format!("/pc/api/batches/{id}")).json();
        let ids: Vec<i64> = numbers.iter().map(|n| unit_id(&ts, n)).collect();
        assert_eq!(view["text_differs"], json!(ids));
        let now = marks(&office, &b["batch_id"]);
        assert_eq!(now["text_differs"], numbers.len());
    };
    told(&["1000005", "1000006", "1000007"]);
    // 뺀 폰은 세지 않아요
    let url = format!("/pc/api/units/{}/remove", unit_id(&ts, "1000006"));
    assert_eq!(office.post(&url, &json!({"reason": "수량 착오"})).status, 200);
    told(&["1000005", "1000007"]);
    ok(&name_unit(&ts, &office, "1000007", black, false));
    told(&["1000005"]);
    // [확인]한 묶음은 사람이 본 것이라 목록에서는 세지 않아요. 폰의 줄에는 남아요
    let other = parcel(&ts, vec![chosen(galaxy("1000009", "S26 256 레드"), black)]);
    ok(&put(&staff, &other));
    assert_eq!(marks(&office, &other["batch_id"])["text_differs"], 1);
    assert_eq!(confirm(&office, &other).status, 200);
    let list = office.get("/pc/api/batches?state=confirmed").json();
    assert_eq!(list["batches"][0]["marks"]["text_differs"], 0);
    let done = other["batch_id"].as_str().unwrap();
    let view = office.get(&format!("/pc/api/batches/{done}")).json();
    assert_eq!(view["text_differs"], json!([unit_id(&ts, "1000009")]));
    // 이 거래처가 레드라고 부르는 것이 블랙이라고 사람이 기억시켰어요
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO model_texts(key, text, model_id, at) VALUES ('S26256레드', 'S26 256 레드', ?1, 0)",
            [black],
        )
    })
    .unwrap();
    told(&[]);
}

/// 상품 바코드만 찍혀 온 폰(견줄 글이 없어요).
fn boxed(number: &str, gtin: &str) -> Value {
    with(coded(galaxy(number, ""), gtin), "via", json!("scan"))
}

/// 묶음 `b`에서 바코드와 다른 모델이라고 알리는 폰이 `numbers`뿐인지 봐요. 알리기만 하고 [확인]은 막지 않아요.
#[track_caller]
fn told_by_barcode(ts: &TestServer, office: &Http, b: &Value, numbers: &[&str]) {
    let id = b["batch_id"].as_str().unwrap();
    let view = office.get(&format!("/pc/api/batches/{id}")).json();
    let ids: Vec<i64> = numbers.iter().map(|n| unit_id(ts, n)).collect();
    assert_eq!(view["key_differs"], json!(ids));
    assert_eq!(view["confirm_blockers"], json!([]));
    let now = marks(office, &b["batch_id"]);
    assert_eq!(now["key_differs"], numbers.len());
    assert_eq!(now["text_differs"], 0);
}

/// 바코드만 찍혀 온 폰은 견줄 글이 없어요. 앞 묶음에서 잘못 가르친 바코드를 고치거나 잊어도 그사이 들어온 묶음의 모델은 그대로라, 그
/// 폰들을 알려요. 모델을 저절로 바꾸지도, [확인]을 막지도 않아요.
#[test]
fn phones_whose_model_fights_the_barcode_are_told() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let ultra = seed::model(&ts, "SM-S948N_256G", "블랙", Some("256G"), None);
    let app = kim(&ts);
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let later = || ts.advance(Duration::from_secs(60));
    let told = |b: &Value, numbers: &[&str]| told_by_barcode(&ts, &office, b, numbers);
    let taught = |number: &str, gtin: &str| {
        let b = parcel(&ts, vec![boxed(number, gtin)]);
        ok(&put(&staff, &b));
        ok(&name_unit(&ts, &office, number, ultra, false));
        later();
        b
    };

    // 울트라라고 잘못 붙인 뒤에 같은 바코드로 온 묶음에는 울트라가 저절로 들어가요
    let first = taught("1000001", GTIN);
    let numbers = ["1000002", "1000003", "1000004"];
    let mut units = numbers.map(|n| boxed(n, GTIN)).to_vec();
    units.push(chosen(boxed("1000005", GTIN2), white));
    let second = parcel(&ts, units);
    ok(&put(&staff, &second));
    let third = parcel(&ts, vec![boxed("1000006", GTIN)]);
    ok(&put(&staff, &third));
    told(&second, &[]);
    later();
    let v = ok(&name_unit(&ts, &office, "1000001", black, true));
    assert_eq!(v["applied_unit_ids"], json!([unit_id(&ts, "1000001")]));
    told(&first, &[]);
    told(&second, &numbers);
    assert_eq!(numbers.map(|n| model_of(&ts, n)), [Some(ultra); 3]);
    // 뺀 폰은 세지 않고, 확인 전에 팔린 폰은 아직 고칠 수 있어서 세요
    later();
    let url = format!("/pc/api/units/{}/remove", unit_id(&ts, "1000002"));
    let r = office.post(&url, &json!({"reason": "수량 착오"}));
    assert_eq!(r.status, 200);
    seed::mark_out(&ts, "1000003", "sale", false);
    told(&second, &numbers[1..]);
    ok(&name_unit(&ts, &office, "1000004", black, false));
    told(&second, &[]);
    // [확인]한 묶음은 사람이 본 것이라 말하지 않아요
    told(&third, &["1000006"]);
    assert_eq!(confirm(&office, &third).status, 200);
    let list = office.get("/pc/api/batches?state=confirmed").json();
    assert_eq!(list["batches"][0]["marks"]["key_differs"], 0);
    let id = third["batch_id"].as_str().unwrap();
    let view = office.get(&format!("/pc/api/batches/{id}")).json();
    assert_eq!(view["key_differs"], json!([]));

    // 앞 묶음을 반려하거나 바코드를 잊어도, 그 바코드로 울트라가 된 폰은 그대로예요
    let scan = |n: &str| with(body::unit_auto(n), "gtin", json!(GTIN3));
    let scan = |n: &str| with(scan(n), "gtin_doubt", json!(false));
    for (k, reject_it) in [(10, true), (20, false)] {
        let number = |n: u32| format!("10000{}", k + n);
        let wrong = taught(&number(1), GTIN3);
        let r = app_register(&ts, &app, vec![scan(&number(2)), scan(&number(3))]);
        assert_eq!(r.status, 200, "{}", r.json());
        // 바코드와 다른 모델을 사람이 고른 폰인지는 남아 있지 않아서 같이 말하고, 잊으면 바코드가 하는 말이 없어요
        let picked = parcel(&ts, vec![chosen(boxed(&number(4), GTIN3), white)]);
        ok(&put(&staff, &picked));
        told(&r.json(), &[]);
        told(&picked, &[&number(4)]);
        later();
        if reject_it {
            assert_eq!(reject(&office, &wrong).status, 200);
        } else {
            ok(&forget(&office, "gtin", GTIN3));
        }
        assert_eq!(model_of(&ts, &number(2)), Some(ultra));
        told(&r.json(), &[&number(2), &number(3)]);
        told(&picked, &[]);
        // 잊은 뒤에 온 폰의 모델은 사람이 고른 것이에요
        later();
        let after = parcel(&ts, vec![chosen(boxed(&number(5), GTIN3), ultra)]);
        ok(&put(&staff, &after));
        told(&after, &[]);
    }
}

/// 직원이 고른 모델은 [확인]하기 전까지 바코드에 기억하지 않지만, 같은 바코드로 뒤에 온 폰은 그 폰을 보고 정해요. 그 앞 묶음을 반려하거나
/// 폰을 빼도 잊을 것이 없어서, 따라간 폰들은 먼저 온 폰이 없어진 것을 보고 알려요.
#[test]
fn phones_that_followed_a_pick_sent_back_are_told() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let ultra = seed::model(&ts, "SM-S948N_256G", "블랙", Some("256G"), None);
    ts.work_today("김시험", "창동");
    ts.work_today("테스트", "창동");
    let staff = ts.pc_staff("김시험");
    let tester = ts.pc_staff("테스트");
    let office = ts.pc_office("박시험");
    let told = |b: &Value, numbers: &[&str]| told_by_barcode(&ts, &office, b, numbers);
    // [입고하기] 화면은 저절로 찾은 모델도 고른 것처럼 적어 보내요
    let ultra_of = |number: &str, gtin: &str| chosen(boxed(number, gtin), ultra);
    let put_by = |who: &Http, units: Vec<Value>| {
        let b = parcel(&ts, units);
        ok(&put(who, &b));
        ts.advance(Duration::from_secs(60));
        b
    };
    let remove = |number: &str| {
        let url = format!("/pc/api/units/{}/remove", unit_id(&ts, number));
        let r = office.post(&url, &json!({"reason": "모델을 잘못 골랐어요"}));
        assert_eq!(r.status, 200, "{}", r.json());
        ts.advance(Duration::from_secs(60));
    };
    let send_back = |b: &Value| {
        assert_eq!(reject(&office, b).status, 200);
        ts.advance(Duration::from_secs(60));
    };

    for (k, gtin, reject_it) in [(10, GTIN, true), (20, GTIN2, false)] {
        let numbers: Vec<String> = (0..6).map(|n| format!("10000{}", k + n)).collect();
        let [a, b, c, d, e, f] = [0, 1, 2, 3, 4, 5].map(|i| numbers[i].as_str());
        let first = put_by(&staff, vec![ultra_of(a, gtin)]);
        let second = put_by(&staff, vec![ultra_of(b, gtin), ultra_of(c, gtin)]);
        let units = vec![chosen(boxed(d, gtin), black), ultra_of(e, gtin)];
        let third = put_by(&staff, units);
        told(&second, &[]);
        told(&third, &[]);
        if reject_it {
            send_back(&first);
        } else {
            remove(a);
        }
        // 셋째도 둘째가 아니라 맨 앞의 폰을 따라간 것이에요
        told(&second, &[b, c]);
        told(&third, &[e]);
        // 그 뒤에 다시 넣은 것은 둘째를 따라간 것이라, 둘째가 따라간 폰이 없어진 것을 같이 알려요
        let again = put_by(&staff, vec![ultra_of(f, gtin)]);
        told(&again, &[f]);
        // 고치거나, 맞다고 같은 모델을 다시 고르면 바코드가 말해 줘요
        let right = if reject_it { black } else { ultra };
        ok(&name_unit(&ts, &office, b, right, false));
        told(&second, &[]);
        told(&third, &[if reject_it { e } else { d }]);
        match reject_it {
            true => told(&again, &[f]),
            false => told(&again, &[]),
        }
    }

    // 맨 앞 묶음에 같은 모델의 폰이 남아 있으면 그 모델은 그대로예요
    let units = ["1000031", "1000032"].map(|n| ultra_of(n, GTIN3));
    let first = put_by(&staff, units.to_vec());
    let middle = put_by(&staff, vec![ultra_of("1000033", GTIN3)]);
    let last = put_by(&staff, vec![ultra_of("1000034", GTIN3)]);
    remove("1000031");
    send_back(&middle);
    told(&first, &[]);
    told(&last, &[]);
    remove("1000032");
    told(&last, &["1000034"]);
    // 잘못 뺀 것을 되돌리면 말하지 않아요
    let url = format!("/pc/api/units/{}/undo-reject", unit_id(&ts, "1000032"));
    let r = ts.pc_admin().post(&url, &json!({"reason": "잘못 뺐어요"}));
    assert_eq!(r.status, 200, "{}", r.json());
    told(&last, &[]);
    send_back(&last);
    send_back(&first);

    // 시험 폰과 의심스러운 바코드는 뒤에 온 폰에 모델을 주지 않아요
    let doubted = with(ultra_of("1000041", GTIN3), "gtin_doubt", json!(true));
    for (who, unit, next) in [
        (&staff, doubted, "1000042"),
        (&tester, ultra_of("1000043", GTIN3), "1000044"),
    ] {
        let first = put_by(who, vec![unit]);
        let second = put_by(&staff, vec![ultra_of(next, GTIN3)]);
        send_back(&first);
        told(&second, &[]);
        send_back(&second);
    }
    // 뒤에 온 폰을 반려한 것은 앞의 폰과 상관없어요
    let first = put_by(&tester, vec![ultra_of("1000045", GTIN3)]);
    let second = put_by(&staff, vec![ultra_of("1000046", GTIN3)]);
    send_back(&second);
    told(&first, &[]);
}

/// 앞 묶음을 반려한 뒤에 온 묶음도 같아요: [입고하기]가 그 묶음을 따라간 폰을 보고 같은 모델을 또 맨 앞에 보여요. 그 묶음만 아무 말이 없으면
/// 먼저 [확인]해서 틀린 모델이 바코드에 기억되고, 앞에서 알리던 폰의 표시까지 없어져요.
#[test]
fn phones_that_follow_a_follower_are_told() {
    let ts = TestServer::start();
    let ultra = seed::model(&ts, "SM-S948N_256G", "블랙", Some("256G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let later = || ts.advance(Duration::from_secs(60));
    let told = |b: &Value, numbers: &[&str]| told_by_barcode(&ts, &office, b, numbers);
    // 읽은 답에 모델이 없어서 직원이 울트라를 골라 넣은 묶음
    let pick = |number: &str, gtin: &str| {
        let unit = boxed(number, gtin);
        assert_eq!(found(&staff, &unit).0, None, "{number}");
        let b = parcel(&ts, vec![chosen(unit, ultra)]);
        ok(&put(&staff, &b));
        later();
        b
    };
    // 최근에 온 폰을 보고 맨 앞에 나온 울트라를 고른 묶음
    let follow = |number: &str, gtin: &str| {
        let unit = boxed(number, gtin);
        assert_eq!(offered(&staff, &unit), Some(ultra), "{number}");
        let b = parcel(&ts, vec![chosen(unit, ultra)]);
        ok(&put(&staff, &b));
        later();
        b
    };
    let send_back = |b: &Value| {
        assert_eq!(reject(&office, b).status, 200);
        later();
    };

    let first = pick("1000001", GTIN);
    let second = follow("1000002", GTIN);
    send_back(&first);
    let third = follow("1000003", GTIN);
    let fourth = follow("1000004", GTIN);
    told(&second, &["1000002"]);
    told(&third, &["1000003"]);
    told(&fourth, &["1000004"]);
    // 둘째까지 반려해도 뒤의 묶음은 그대로 알리고, 셋째를 보고 온 다섯째도 알려요
    send_back(&second);
    let fifth = follow("1000005", GTIN);
    told(&third, &["1000003"]);
    told(&fourth, &["1000004"]);
    told(&fifth, &["1000005"]);
    // 사람이 보고 [확인]한 모델은 바코드가 기억해서 더 말하지 않아요
    assert_eq!(confirm(&office, &fourth).status, 200);
    told(&third, &[]);
    told(&fifth, &[]);

    // 기다리는 묶음이 없을 때 반려하면 다시 물어요. 사람이 다시 고른 모델과 그것을 따라간 폰은 말하지 않아요
    send_back(&pick("1000011", GTIN2));
    let picked = pick("1000012", GTIN2);
    let next = follow("1000013", GTIN2);
    told(&picked, &[]);
    told(&next, &[]);
    // 그 사람이 고른 것도 반려하면 그때는 알려요
    send_back(&picked);
    told(&next, &["1000013"]);

    // 바코드에 기억한 것을 반려하며 잊었으면 기다리는 폰이 있어도 다시 물어요: 잊기 전에 온 폰은 [입고하기]가 따라가지 않아요
    let first = pick("1000021", GTIN3);
    ok(&name_unit(&ts, &office, "1000021", ultra, false));
    let second = parcel(&ts, vec![boxed("1000022", GTIN3)]);
    ok(&put(&staff, &second));
    assert_eq!(model_of(&ts, "1000022"), Some(ultra));
    later();
    send_back(&first);
    let picked = pick("1000023", GTIN3);
    let next = follow("1000024", GTIN3);
    told(&second, &["1000022"]);
    told(&picked, &[]);
    told(&next, &[]);
}

/// 거래처 글이 모델을 그대로 말하는 폰은 상자 바코드까지 찍었어도 앞의 폰을 따라간 것이 아니에요. 앞 묶음이 다른 까닭으로 반려돼도 그 폰과 그 폰을
/// 따라간 폰은 말하지 않아요. 바코드만 있거나 글이 모자란 폰은 앞의 폰을 따라간 것이라 알려요.
#[test]
fn phones_whose_text_says_the_model_followed_nobody() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let told = |b: &Value, numbers: &[&str]| told_by_barcode(&ts, &office, b, numbers);
    let black_by = |unit: Value, how: &str| {
        match how {
            "recent" => assert_eq!(offered(&staff, &unit), Some(black)),
            _ => assert_eq!(found(&staff, &unit), (Some(black), how.to_string())),
        }
        chosen(unit, black)
    };
    let put_now = |units: Vec<Value>| {
        let b = parcel(&ts, units);
        ok(&put(&staff, &b));
        ts.advance(Duration::from_secs(60));
        b
    };
    let says = |number: &str, name: &str| coded(galaxy(number, name), GTIN);

    let first = put_now(vec![chosen(boxed("1000001", GTIN), black)]);
    let second = put_now(vec![
        black_by(says("1000002", "SM-S942N_256G 블랙"), "name"),
        black_by(boxed("1000003", GTIN), "recent"),
        black_by(says("1000004", "S26 256"), "recent"),
        black_by(boxed("1000005", GTIN), "recent"),
    ]);
    told(&second, &[]);
    assert_eq!(reject(&office, &first).status, 200);
    ts.advance(Duration::from_secs(60));
    told(&second, &["1000003", "1000004", "1000005"]);
    let third = put_now(vec![black_by(boxed("1000006", GTIN), "recent")]);
    told(&third, &[]);
    // 글이 말해 준 폰이 빠지면 셋째가 따라간 폰이 없어진 것이라 그때는 알려요
    assert_eq!(reject(&office, &second).status, 200);
    told(&third, &["1000006"]);
}

/// 잘못 가르친 바코드를 고친 뒤에 그 묶음을 반려하거나 폰을 빼거나 바코드를 잊으면, 잊은 줄에 적힌 것은 고친 모델이에요. 고치기 전의 모델로 온
/// 폰은 그대로라 계속 알려요.
#[test]
fn phones_of_a_corrected_barcode_stay_told_after_it_is_forgotten() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let ultra = seed::model(&ts, "SM-S948N_256G", "블랙", Some("256G"), None);
    let app = kim(&ts);
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let later = || ts.advance(Duration::from_secs(60));
    let told = |b: &Value, numbers: &[&str]| told_by_barcode(&ts, &office, b, numbers);
    for (k, gtin, how) in [(10, GTIN, "반려"), (20, GTIN2, "빼기"), (30, GTIN3, "잊기")] {
        let numbers: Vec<String> = (0..5).map(|n| format!("10000{}", k + n)).collect();
        let [a, b, c, d, e] = [0, 1, 2, 3, 4].map(|i| numbers[i].as_str());
        let first = parcel(&ts, vec![boxed(a, gtin)]);
        ok(&put(&staff, &first));
        ok(&name_unit(&ts, &office, a, ultra, false));
        later();
        let second = parcel(&ts, vec![boxed(b, gtin), boxed(c, gtin)]);
        ok(&put(&staff, &second));
        let photo = with(body::unit_auto(d), "gtin", json!(gtin));
        let photo = with(photo, "gtin_doubt", json!(false));
        let r = app_register(&ts, &app, vec![photo]);
        assert_eq!(r.status, 200, "{}", r.json());
        assert_eq!([b, c, d].map(|n| model_of(&ts, n)), [Some(ultra); 3]);
        later();
        ok(&name_unit(&ts, &office, a, black, true));
        later();
        told(&second, &[b, c]);
        told(&r.json(), &[d]);
        // 고친 뒤에 온 폰의 모델은 사람이 고른 것이에요
        let after = parcel(&ts, vec![chosen(boxed(e, gtin), ultra)]);
        ok(&put(&staff, &after));
        later();
        match how {
            "반려" => assert_eq!(reject(&office, &first).status, 200),
            "빼기" => {
                let url = format!("/pc/api/units/{}/remove", unit_id(&ts, a));
                let r = office.post(&url, &json!({"reason": "수량 착오"}));
                assert_eq!(r.status, 200, "{}", r.json());
            }
            _ => {
                ok(&forget(&office, "gtin", gtin));
            }
        }
        assert!(
            !memory(&ts).contains(&kept(&format!("gtin:{gtin}"), black)),
            "{how}"
        );
        told(&second, &[b, c]);
        told(&r.json(), &[d]);
        told(&after, &[]);
    }
}

/// 앞 묶음에서 폰을 같은 폰의 다른 폰클 이름으로 바꾼 것은 바코드를 고친 것이 아니에요. 먼저 와 있던 묶음에는 알릴 것이 없어요. 색까지
/// 바꿨으면 바코드도 옮겨져서 알려요. 바코드를 잊으면 그 모델로 온 폰은 둘 다 알려요.
#[test]
fn a_barcode_moved_to_the_same_phone_by_another_name_is_not_a_correction() {
    let ts = TestServer::start();
    let uip = pro(&ts).0;
    let (silver, blue) = aip(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let later = || ts.advance(Duration::from_secs(60));
    let boxed = |number: &str, gtin: &str| {
        let unit = with(coded(line(number, ""), gtin), "via", json!("scan"));
        with(unit, "name", Value::Null)
    };
    for (k, gtin, to) in [(1, GTIN, silver), (4, GTIN2, blue)] {
        let [a, b] = [k, k + 1].map(|n| format!("GPTEST000{n}"));
        ok(&put(&staff, &parcel(&ts, vec![boxed(&a, gtin)])));
        ok(&name_unit(&ts, &office, &a, uip, false));
        later();
        // 폰클 이름만 다른 짝이 있는 폰이라, 처음 온 거래처의 것은 [확인] 전까지 사람이 골라요
        let second = parcel(&ts, vec![chosen(boxed(&b, gtin), uip)]);
        ok(&put(&staff, &second));
        assert_eq!(model_of(&ts, &b), Some(uip));
        later();
        ok(&name_unit(&ts, &office, &a, to, true));
        later();
        let fixed: &[&str] = if to == blue { &[b.as_str()] } else { &[] };
        told_by_barcode(&ts, &office, &second, fixed);
        // 이름만 바꾼 바코드는 처음 가르친 모델에 그대로 붙어 있어요. 그래서 잊으면 그 모델로 온 폰을 봐 달라고 해요
        ok(&forget(&office, "gtin", gtin));
        told_by_barcode(&ts, &office, &second, &[b.as_str()]);
    }
}

/// 아무도 모르던 옆 상자의 상품 바코드가 붙어 온 갤럭시예요. 나중에 그 바코드에 다른 기종의 이름이 붙어도, 번호 바코드의 기종대로
/// 이름이 붙은 폰은 바코드와 다른 모델이 아니에요. 같은 바코드로 온 그 기종의 폰에 다른 이름이 붙어 있으면 알려요.
#[test]
fn a_barcode_of_the_next_box_named_later_does_not_fight_the_phone() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    seed::model(&ts, "SM-A175N_128G", "블랙", Some("128G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let unit = |number: &str, code: &str, name: &str| {
        with(coded(galaxy(number, name), GTIN3), "code", json!(code))
    };
    let first = parcel(
        &ts,
        vec![
            unit("1000001", "SMA175AA", "SM-A175N_128G 블랙"),
            unit("1000002", "SMS942NB", "SM-S942N_256G 화이트"),
        ],
    );
    ok(&put(&staff, &first));
    assert_eq!(model_of(&ts, "1000002"), Some(white));
    let second = parcel(&ts, vec![unit("1000003", "SMS942NB", "")]);
    ok(&put(&staff, &second));
    ok(&name_unit(&ts, &office, "1000003", black, false));
    told_by_barcode(&ts, &office, &first, &["1000002"]);
}

/// 제 번호 코드는 화이트인데 상품 바코드는 블랙인 폰이에요. 이름은 제 코드의 것이지만 어느 쪽이 틀렸는지는 몰라서, 사람이 답할 때까지 묶음
/// 화면이 알려요.
#[test]
fn a_barcode_that_fights_the_label_is_told_until_someone_answers() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    seed::model_key(&ts, "gtin", GTIN, black);
    seed::model_key(&ts, "code", "SMS942EV", white);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let unit = |number: &str, code: &str| {
        with(with(boxed(number, GTIN), "code", json!(code)), "code_one_colour", json!(true))
    };
    let b = parcel(&ts, vec![unit("1000001", "SMS942EV"), unit("1000002", "SMS942NB")]);
    ok(&put(&staff, &b));
    assert_eq!(["1000001", "1000002"].map(|n| model_of(&ts, n)), [Some(white), Some(black)]);
    told_by_barcode(&ts, &office, &b, &["1000001"]);
    let path = format!("/pc/api/units/{}/model", unit_id(&ts, "1000001"));
    // 창은 바코드의 모델도 보여 줘요
    let v = ok(&office.get(&path));
    let ids: Vec<&Value> = v["candidates"].as_array().unwrap().iter().map(|m| &m["model_id"]).collect();
    assert_eq!((ids, &v["warn"]), (vec![&json!(black)], &Value::Null));
    // 지금 이름이 맞다고 다시 고르면, 바코드가 옆 상자의 것인지 물어요
    let r = office.post(&path, &json!({ "model_id": white }));
    assert_eq!((r.status, &r.json()["error"]["gtin_only"]), (409, &json!(true)));
    ok(&office.post(&path, &json!({ "model_id": white, "gtin": "leave" })));
    told_by_barcode(&ts, &office, &b, &[]);
    assert_eq!(cells(&ts, "1000001", "model_id, gtin_doubt"), [Sql::Integer(white), Sql::Integer(1)]);
    assert_eq!(office.post(&path, &json!({ "model_id": white })).status, 200);
}

/// [이 폰만 이름 붙이기]로 붙인 폰은 [확인]해도 제 코드를 그 모델로 배우지 않아요: 그 상품 바코드가 옆 상자의 것인지, 이름을 잘못 골랐는지 몰라요.
#[test]
fn confirming_a_phone_named_alone_teaches_nothing() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    seed::model_key(&ts, "gtin", GTIN, black);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let unit = |number: &str| {
        with(with(coded(galaxy(number, ""), GTIN), "code", json!("SMS942EV")), "code_one_colour", json!(true))
    };
    let b = parcel(&ts, vec![unit("1000001")]);
    ok(&put(&staff, &b));
    assert_eq!(model_of(&ts, "1000001"), Some(black));
    let path = format!("/pc/api/units/{}/model", unit_id(&ts, "1000001"));
    ok(&office.post(&path, &json!({ "model_id": white, "gtin": "leave" })));
    assert_eq!(confirm(&office, &b).status, 200);
    assert_eq!(memory(&ts), [kept(&format!("gtin:{GTIN}"), black)]);
    assert_eq!(found(&staff, &unit("1000002")), (Some(black), "gtin".into()));
}

/// [입고하기]에서 고른 모델을 [다음부터도]라고 해서 상품 바코드를 옮길 때도, 앱으로 온 폰에서 같이 잘못 배운 코드와 라벨을 바로잡아요.
#[test]
fn a_barcode_changed_at_the_desk_takes_back_what_was_learned_with_it() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let app = kim(&ts);
    let shot = |number: &str| {
        let mut unit = with(body::unit_auto(number), "gtin", json!(GTIN));
        unit["code"] = json!("SMS942NW");
        unit["code_one_colour"] = json!(true);
        unit["label_key"] = json!("SM-S942NZWE");
        unit
    };
    ok(&app_register(&ts, &app, vec![shot("1000001")]));
    let office = ts.pc_office("박시험");
    ok(&name_unit(&ts, &office, "1000001", black, false));
    let gtin = format!("gtin:{GTIN}");
    let learned = [kept("code:SMS942NW", black), kept(&gtin, black), kept("label_key:SM-S942NZWE", black)];
    assert_eq!(memory(&ts), learned);
    let unit = with(coded(galaxy("1000002", ""), GTIN), "code", json!("SMS942NW"));
    let b = with(desk(&ts, vec![chosen(unit, white)]), "rebind", json!([gtin]));
    ok(&put(&office, &b));
    assert_eq!(memory(&ts), [kept("code:SMS942NW", white), kept(&gtin, white)]);
    let v = ok(&app_check(&app, vec![shot("1000003")]));
    assert_eq!(v["units"][0]["model"]["colour"], "화이트");
}

/// 손댈 입고가는 [확인]이 채우지 못할 것뿐이에요: 거래처가 '출고가로'이고 출고가를 알면 [확인]이 넣어요. 그 수가 [확인] 뒤의
/// 원가 대기와 같아요.
#[test]
fn only_costs_that_confirm_leaves_empty_are_counted() {
    let ts = TestServer::start();
    s26(&ts);
    pro(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let units = vec![
        galaxy("1000001", "SM-S942N_256G 블랙"),
        galaxy("1000002", "SM-S942N_256G 블랙"),
        line("GPTEST0001", "UIP17PR-256 실버"),
        line("GPTEST0002", "UIP17PR-256 실버"),
    ];
    let b = parcel(&ts, units);
    ok(&put(&staff, &b));
    assert_eq!(marks(&office, &b["batch_id"])["new_model"], 0);
    seed::set_unit(&ts, "1000002", "cost = 100000");
    seed::set_unit(&ts, "GPTEST0002", "state = 'rejected'");
    let set = |sql: &str| ts.write(|tx| tx.execute(sql, [])).unwrap();
    let empty = || {
        let m = marks(&office, &b["batch_id"]);
        [&m["cost_wait"], &m["cost_left"]].map(|n| n.as_i64())
    };
    set("UPDATE model_names SET release_price = 319000 WHERE model_name = 'SM-S942N_256G'");
    set("UPDATE suppliers SET cost_rule = 'cost_wait'");
    assert_eq!(empty(), [Some(2), Some(2)], "입고가 나중에");
    set("UPDATE suppliers SET cost_rule = 'release_price'");
    assert_eq!(empty(), [Some(2), Some(1)], "출고가를 모르는 아이폰만");
    let supplier = seed::supplier_id(&ts, "시험거래처");
    set("UPDATE batches SET supplier_id = NULL");
    assert_eq!(empty(), [Some(2), Some(2)], "거래처 없음");
    set(&format!("UPDATE batches SET supplier_id = {supplier}"));
    assert_eq!(confirm(&office, &b).json()["cost_wait_count"], 1);
}

/// 글이 같아도 다른 색의 폰일 수 있어요: 색을 말하지 않는 글은 폰마다 따로 붙어요. 사람이 이미 이름을 붙인 폰은 글만 같다고 같이
/// 바꾸지 않아요: 앞에서 바르게 붙인 폰이 다시 바뀌면 [확인]까지 갈 수 없어요.
#[test]
fn phones_with_the_same_text_are_named_one_by_one() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let (black, _) = s26(&ts);
    let twin = seed::model(&ts, "SM-S942NK_256G", "블랙", Some("256G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let texts = [
        "UIP17PR-256 1",
        "17프로 256 김가상",
        "아이폰 17 프로 256 SKT",
        "17프로 256 새벽빛",
    ];
    for (n, text) in texts.into_iter().enumerate() {
        let number = |k: usize| format!("GPTEST{n}{k:03}");
        let b = parcel(&ts, (1..=4).map(|k| line(&number(k), text)).collect());
        ok(&put(&staff, &b));
        for (k, model) in [(1, silver), (2, blue), (3, silver)] {
            let v = ok(&name_unit(&ts, &office, &number(k), model, false));
            assert_eq!(v["applied_unit_ids"], json!([unit_id(&ts, &number(k))]));
        }
        let now: Vec<Option<i64>> = (1..=4).map(|k| model_of(&ts, &number(k))).collect();
        let want = [Some(silver), Some(blue), Some(silver), None];
        assert_eq!(now, want, "{text}");
    }
    assert_eq!(memory(&ts), []);

    // 이름이 똑같은 두 줄이면 글이 다 말해도 폰마다 달라요
    let numbers = ["1000001", "1000002", "1000003", "1000004"];
    let units = numbers.map(|n| galaxy(n, "S26 256 블랙"));
    ok(&put(&staff, &parcel(&ts, units.to_vec())));
    let named = |k: usize, model: i64, rebind: bool, want: [i64; 4]| {
        let r = name_unit(&ts, &office, numbers[k], model, rebind);
        assert_eq!(r.status, 200, "{}", r.json());
        assert_eq!(numbers.map(|n| model_of(&ts, n)), want.map(Some));
    };
    named(0, black, false, [black; 4]);
    named(1, twin, true, [black, twin, twin, twin]);
    named(2, black, true, [black, twin, black, black]);
    named(0, twin, true, [twin, twin, black, twin]);
    // 이름이 여럿인 폰의 글은 기억하지 않아요(거래처마다 달라요). 이 거래처의 것도 섞여 있으니 물어요: 마지막에 온 폰의 것이 맨 앞이에요
    let v = ask(&staff, &galaxy("1000009", "S26 256 블랙"));
    let first = &v["candidates"][0]["model_id"];
    assert_eq!((&v["model"], first), (&Value::Null, &json!(twin)));
    assert_eq!(memory(&ts), []);
}

/// 다 적지 않은 글은 기억하지 않아요. 대신 같은 묶음에 그 글의 폰이 더 있다고 알려 주고, 사람이 '예'라고 하면(`same`) 한 번에 붙여요.
#[test]
fn the_rest_with_the_same_text_are_named_when_asked() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let big = seed::model(&ts, "SM-S942N_512G", "블랙", Some("512G"), None);
    seed::model_key(&ts, "gtin", GTIN, white);
    let known = memory(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let b = parcel(
        &ts,
        vec![
            galaxy("1000001", "S26 블랙"),
            galaxy("1000002", "s26  블랙"),
            coded(galaxy("1000003", "S26 블랙"), GTIN2),
            galaxy("1000004", "S26 블랙"),
            // 글이 다르거나, 번호가 아이폰이거나, 제 바코드가 다른 모델을 말해요
            galaxy("1000005", "S26 화이트"),
            line("GPTEST0001", "S26 블랙"),
            coded(galaxy("1000006", "S26 블랙"), GTIN),
        ],
    );
    ok(&put(&staff, &b));
    let id = |number: &str| unit_id(&ts, number);
    // 사람이 512G라고 한 폰은 따라 바뀌지 않아요
    ok(&name_unit(&ts, &office, "1000004", big, false));
    let v = ok(&name_unit(&ts, &office, "1000001", black, false));
    assert_eq!(v["applied_unit_ids"], json!([id("1000001")]));
    assert_eq!(v["same_text_unit_ids"], json!([id("1000002"), id("1000003")]));
    let url = format!("/pc/api/units/{}/model", id("1000001"));
    let was = json!({"model_id": black, "state": "pending"});
    let again = json!({"model_id": black, "rebind": false, "same": true, "was": was});
    let v = ok(&office.post(&url, &again));
    let all = ["1000001", "1000002", "1000003"];
    assert_eq!(v["applied_unit_ids"], json!(all.map(id)));
    assert_eq!(v["same_text_unit_ids"], json!([]));
    assert_eq!(all.map(|n| model_of(&ts, n)), [Some(black); 3]);
    assert_eq!(model_of(&ts, "1000004"), Some(big));
    for number in ["1000005", "GPTEST0001", "1000006"] {
        assert_ne!(model_of(&ts, number), Some(black), "{number}");
    }
    assert_eq!(memory(&ts), known, "글은 기억하지 않아요");
    let followed = format!(
        "SELECT COUNT(*) FROM events WHERE kind = 'model_bound'
         AND json_extract(data, '$.same_as') = {}",
        id("1000001")
    );
    assert_eq!(count(&ts, &followed), 2);
    let r = office.post(&url, &with(again, "same", json!("예")));
    assert_eq!(refused(&r), bad("same"));

    // 앱으로 찍은 폰은 앱이 읽은 이름이 글이에요
    let shot = |number: &str| {
        let read = json!({"model": "가상폰", "colour": "블랙", "capacity": null});
        with(body::unit_manual(number), "app_model", read)
    };
    ok(&app_register(&ts, &kim(&ts), vec![shot("TESTSN0001"), shot("TESTSN0002")]));
    let (silver, _) = pro(&ts);
    let v = ok(&name_unit(&ts, &office, "TESTSN0001", silver, false));
    assert_eq!(v["same_text_unit_ids"], json!([id("TESTSN0002")]));
}

/// 이름을 바꿀 때도 글과 모델이 같던 폰이 더 있으면 알려 줘요. 한 번에 붙인 이름이 틀렸을 때 한 대만 바뀌면, 나머지는 틀린 채로 [확인]돼요.
#[test]
fn renaming_tells_of_the_phones_that_had_the_same_name() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let big = seed::model(&ts, "SM-S942N_512G", "블랙", Some("512G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let id = |number: &str| unit_id(&ts, number);
    let ids = |numbers: &[&str]| json!(numbers.iter().map(|n| id(n)).collect::<Vec<_>>());
    let models = |numbers: &[&str]| -> Vec<Option<i64>> {
        numbers.iter().map(|n| model_of(&ts, n)).collect()
    };
    // 이름을 붙이고 (글이 같은 폰들, 그 폰들에 지금 붙은 모델)
    let named = |number: &str, model: i64| {
        let v = ok(&name_unit(&ts, &office, number, model, false));
        assert_eq!(v["applied_unit_ids"], ids(&[number]));
        (v["same_text_unit_ids"].clone(), v["same_text_model_id"].clone())
    };
    // '예'라고 했을 때: 들은 모델을 그대로 돌려보내요
    let rest = |number: &str, model: i64, had: Value| {
        let was = json!({"model_id": model, "state": "pending"});
        let body = json!({"model_id": model, "rebind": false, "same": true, "same_text_model_id": had, "was": was});
        office.post(&format!("/pc/api/units/{}/model", id(number)), &body)
    };
    let none = (json!([]), json!(null));

    let all = ["1000001", "1000002", "1000003", "1000004", "1000005", "1000006"];
    let b = parcel(&ts, all.map(|n| galaxy(n, "S26 블랙")).to_vec());
    ok(&put(&staff, &b));
    named("1000006", big); // 사람이 따로 512G라고 한 폰은 끝까지 두어요
    assert_eq!(named("1000001", big), (ids(&all[1..5]), json!(null)));
    ok(&rest("1000001", big, json!(null)));
    assert_eq!(models(&all), [Some(big); 6]);
    // 따라 붙은 폰에서 고쳐도 먼저 붙인 폰까지 말해요. '예' 전에는 그 폰만 바뀌어요
    assert_eq!(
        named("1000003", black),
        (ids(&["1000001", "1000002", "1000004", "1000005"]), json!(big))
    );
    assert_eq!(models(&all[..4]), [Some(big), Some(big), Some(black), Some(big)]);
    let v = ok(&rest("1000003", black, json!(big)));
    assert_eq!(v["applied_unit_ids"], ids(&all[..5]));
    assert_eq!(v["same_text_unit_ids"], json!([]));
    assert_eq!(models(&all[..5]), [Some(black); 5]);
    assert_eq!(model_of(&ts, "1000006"), Some(big));
    // 같은 모델을 또 고르면 물을 것이 없어요
    assert_eq!(named("1000003", black), none);
    // 묻는 사이 옆 사람이 다른 이름을 붙인 폰은 두어요
    assert_eq!(named("1000002", white).1, json!(black));
    named("1000005", big);
    ok(&rest("1000002", white, json!(black)));
    assert_eq!(models(&all[..5]), [Some(white), Some(white), Some(white), Some(white), Some(big)]);
    // 따로 붙인 폰끼리는 서로 묻지 않아요
    assert_eq!(named("1000005", black), none);
    assert_eq!(memory(&ts), []);
    for odd in [json!("1"), json!(1.5), json!(true)] {
        assert_eq!(refused(&rest("1000002", white, odd)), bad("same_text_model_id"));
    }

    // 글을 읽고 저절로 찾은 이름도 같아요. 글과 다른 색이라 기억하지는 않아요
    let read = |n: &str, text: &str, model: i64| with(galaxy(n, text), "model_id", json!(model));
    let full = ["2000001", "2000002", "2000003"];
    ok(&put(&staff, &parcel(&ts, full.map(|n| read(n, "S26 256 블랙", black)).to_vec())));
    assert_eq!(models(&full), [Some(black); 3]);
    assert_eq!(named("2000001", white), (ids(&full[1..]), json!(black)));
    assert_eq!(models(&full), [Some(white), Some(black), Some(black)]);
    ok(&rest("2000001", white, json!(black)));
    assert_eq!(models(&full), [Some(white); 3]);
    assert_eq!(memory(&ts), []);

    // 이름 없는 폰은 [확인]이 막혀서 말없이 틀리지 않아요. 이름이 있던 폰부터 묻고, 그때 이름 없는 폰은 그대로예요
    let mix = ["3000001", "3000002", "3000003"];
    let half = [read(mix[0], "S26 블랙", big), read(mix[1], "S26 블랙", big), galaxy(mix[2], "S26 블랙")];
    ok(&put(&staff, &parcel(&ts, half.to_vec())));
    assert_eq!(models(&mix), [Some(big), Some(big), None]);
    assert_eq!(named(mix[0], black), (ids(&mix[1..2]), json!(big)));
    ok(&rest(mix[0], black, json!(big)));
    assert_eq!(models(&mix), [Some(black), Some(black), None]);
    assert_eq!(named(mix[0], white).1, json!(black));

    // 표에 나중에 생긴 모델: 글이 다 말해서 저절로 따라 붙은 폰에서 고쳐도, 사람이 고른 폰(맨 뒤의 폰이어도)까지 말해요
    let auto = ["4000001", "4000002", "4000003"];
    ok(&put(&staff, &parcel(&ts, auto.map(|n| galaxy(n, "S26 256 핑크")).to_vec())));
    assert_eq!(models(&auto), [None; 3]);
    let pink = seed::model(&ts, "SM-S942N_256G", "핑크", Some("256G"), None);
    ok(&name_unit(&ts, &office, auto[2], pink, false));
    assert_eq!(models(&auto), [Some(pink); 3]);
    assert_eq!(named(auto[0], white), (ids(&auto[1..]), json!(pink)));
}

/// 이름을 바꾸고 답을 못 받아서(인터넷이 끊겼어요) 같은 요청을 다시 보내도, 글이 같은 폰이 더 있다고 알려 줘요: 안 그러면 나머지는 틀린 채로 [확인]돼요.
#[test]
fn a_rename_sent_again_still_tells_of_the_same_text() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let all = ["GPTEST0001", "GPTEST0002", "GPTEST0003"];
    let named = |n: &str| with(line(n, "17프로 256"), "model_id", json!(silver));
    ok(&put(&staff, &parcel(&ts, all.map(named).to_vec())));
    let ids = all.map(|n| unit_id(&ts, n));
    let send = |had: i64| {
        let was = json!({"model_id": had, "state": "pending"});
        let v = ok(&office.post(
            &format!("/pc/api/units/{}/model", ids[0]),
            &json!({"model_id": blue, "rebind": false, "was": was}),
        ));
        assert_eq!(v["applied_unit_ids"], json!([ids[0]]));
        assert_eq!(all.map(|n| model_of(&ts, n)), [Some(blue), Some(silver), Some(silver)]);
        (v["same_text_unit_ids"].clone(), v["same_text_model_id"].clone())
    };
    let rest = (json!(ids[1..]), json!(silver));
    assert_eq!(send(silver), rest);
    assert_eq!(send(silver), rest);
    // 화면이 바뀐 이름을 벌써 봤으면 또 묻지 않아요
    assert_eq!(send(blue), (json!([]), Value::Null));
}

/// 창을 연 사이 옆 사람이 이름을 붙였거나 확인했으면, 화면이 알던 것(`was`)과 달라서 바꾸기 전에 물어요.
#[test]
fn naming_asks_when_someone_else_was_first() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let big = seed::model(&ts, "SM-S942N_512G", "블랙", Some("512G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let b = parcel(&ts, vec![galaxy("1000001", "S26 블랙")]);
    ok(&put(&staff, &b));
    let url = format!("/pc/api/units/{}/model", unit_id(&ts, "1000001"));
    let pick = |model: i64, was: &Value| {
        office.post(&url, &json!({"model_id": model, "rebind": false, "was": was}))
    };
    let asked = |r: Resp| {
        let e = r.json()["error"].clone();
        assert_eq!((r.status, &e["code"]), (409, &json!("changed")));
        (e["message"].as_str().unwrap().to_string(), e["now"].clone())
    };
    let blank = json!({"model_id": null, "state": "pending"});
    ok(&pick(big, &blank));
    let now = json!({"model_id": big, "state": "pending"});
    let why = "그사이 다른 사람이 이름을 붙였어요. 지금 모델은 SM-S942N_512G 블랙이에요. 바꿀까요?";
    assert_eq!(asked(pick(black, &blank)), (why.to_string(), now.clone()));
    // 새로 만들며 붙이는 것도 물어요. 대답하기 전에는 모델도 안 생겨요
    let names = count(&ts, "SELECT COUNT(*) FROM model_names");
    let new = json!({"model_name": "가상폰 A", "pet_name": null, "capacity": null, "kind": "휴대폰", "colour": "블랙"});
    let r = office.post(&url, &json!({"new": new, "rebind": false, "was": blank}));
    assert_eq!(asked(r).1, now);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_names"), names);
    assert_eq!(model_of(&ts, "1000001"), Some(big));
    ok(&pick(big, &blank)); // 이미 그 모델이면 물을 것이 없어요

    assert_eq!(confirm(&office, &b).status, 200);
    let stock = json!({"model_id": big, "state": "stock"});
    let why = "그사이 다른 사람이 확인까지 했어요. 지금 모델은 SM-S942N_512G 블랙이에요. 바꿀까요?";
    assert_eq!(asked(pick(black, &now)), (why.to_string(), stock.clone()));
    assert_eq!(asked(pick(black, &blank)), (why.to_string(), stock.clone()));
    ok(&pick(black, &stock));
    assert_eq!(model_of(&ts, "1000001"), Some(black));
    for was in [json!(null), json!({"model_id": big}), json!({"model_id": "1", "state": "stock"})] {
        assert_eq!(refused(&pick(big, &was)), bad("was"));
    }
    ok(&name_unit(&ts, &office, "1000001", big, false));
}

/// 글이 그대로 말하는 모델이 표에 있는데 다른 것을 골랐으면(대충 적은 이름 · 잘못 누름 · 정말 다른 폰) 그 폰만이에요. 기억하면
/// 바르게 적힌 다음 폰들이 저절로 틀려요.
#[test]
fn a_pick_that_fights_the_text_is_for_that_phone_only() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let fe = seed::model(&ts, "SM-S741N_256G", "블랙", Some("256G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let text = |n: u32| galaxy(&format!("30000{n:02}"), "S26 256 블랙");
    let named = || assert_eq!(found(&office, &text(99)), (Some(black), "name".into()));
    // 개통실이 골라도
    for (n, odd) in [(1, white), (2, fe)] {
        ok(&put(&office, &desk(&ts, vec![chosen(text(n), odd)])));
        assert_eq!(model_of(&ts, &format!("300000{n}")), Some(odd));
        assert_eq!(memory(&ts), []);
        named();
        seed::set_unit(&ts, &format!("300000{n}"), "state = 'rejected'");
    }
    // 직원이 고르고 개통실이 [확인]해도 기억하지 않아요
    let b = parcel(&ts, vec![with(text(3), "model_id", json!(fe))]);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    assert_eq!(memory(&ts), []);
    named();
    // 글이 말하는 모델을 고르면 그 글을 기억해요
    ok(&put(&office, &desk(&ts, vec![chosen(text(4), black)])));
    assert_eq!(memory(&ts), [kept("text:S26256블랙", black)]);
    assert_eq!(found(&staff, &text(5)), (Some(black), "text".into()));
}

/// 색 · 세대를 말하지 않는 글은 어느 길로 배우려 해도(들어온 폰 · [확인] · [이름 붙이기]) 다음 폰을 또 물어요. 앞에서 고른 모델은 첫
/// 후보예요.
#[test]
fn a_text_that_does_not_say_everything_is_asked_on_every_road() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let ultra = |name: &str, colour: &str| seed::model(&ts, name, colour, Some("256G"), None);
    let black = ultra("SM-S948N_256G", "블랙");
    ultra("SM-S948N_256G", "화이트");
    let older = ultra("SM-S938N_256G", "티타늄 블랙");
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let mut texts: Vec<(String, i64)> = vec![
        ("UIP17PR-256 1".into(), silver),
        ("17프로 256 김가상".into(), silver),
        ("아이폰 17 프로 256 A급".into(), silver),
        ("아이폰 17 프로 256 풀박스".into(), silver),
        ("S26 울트라 12GB 256GB".into(), black),
        ("S26 울트라 12/256".into(), black),
        ("울트라 256 블랙".into(), older),
    ];
    for extra in ["SKT", "KT", "LGU+", "A급", "박스", "창동", "자급"] {
        texts.push((format!("S26 울트라 256 {extra}"), black));
    }
    for (n, (text, model)) in texts.iter().enumerate() {
        let unit = |k: usize| {
            if *model == silver {
                line(&format!("GPTEST{:04}", n * 10 + k), text)
            } else {
                galaxy(&format!("{:07}", 1_000_000 + n * 10 + k), text)
            }
        };
        let asks = |road: &str| {
            let v = ask(&staff, &unit(9));
            assert_eq!(v["model"], Value::Null, "{road}: {text} {v}");
            assert_eq!(v["candidates"][0]["model_id"], *model, "{road}: {text} {v}");
        };
        ok(&put(&office, &desk(&ts, vec![chosen(unit(1), *model)])));
        asks("개통실이 골라 넣음");
        let b = parcel(&ts, vec![with(unit(2), "model_id", json!(model))]);
        ok(&put(&staff, &b));
        assert_eq!(confirm(&office, &b).status, 200);
        asks("직원이 고르고 개통실이 확인");
        // 모델 없이 넣은 폰은 앞의 폰으로 채우지 않고, 이름은 폰마다 붙어요
        ok(&put(&staff, &parcel(&ts, vec![unit(3), unit(4)])));
        let number = |k: usize| unit(k)["number"].as_str().unwrap().to_string();
        assert_eq!(model_of(&ts, &number(3)), None, "{text}");
        ok(&name_unit(&ts, &office, &number(3), *model, false));
        assert_eq!(model_of(&ts, &number(4)), None, "{text}");
        asks("이름 붙이기");
    }
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_texts"), 0);
}

/// 글이 말하는 색이 표에 아직 없어서 다른 색을 골랐으면 그 글은 배우지 않아요: 나중에 그 색을 더하면 글이 말하는 대로예요.
#[test]
fn a_colour_added_later_is_found_by_its_own_text() {
    let ts = TestServer::start();
    let deep = seed::model(&ts, PRO, "딥블루", Some("256G"), Some("아이폰 17 프로"));
    let white = seed::model(&ts, S26, "화이트", Some("256G"), None);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let silver_text = |n: u32| line(&format!("GPTEST00{n:02}"), "UIP17PR-256 실버");
    let black_text = |n: u32| galaxy(&format!("10000{n:02}"), "S26 256 블랙");
    ok(&put(
        &office,
        &desk(
            &ts,
            vec![chosen(silver_text(1), deep), chosen(black_text(1), white)],
        ),
    ));
    let pick = |unit: Value, id: i64| with(unit, "model_id", json!(id));
    let b = parcel(
        &ts,
        vec![pick(silver_text(2), deep), pick(black_text(2), white)],
    );
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    ok(&put(
        &staff,
        &parcel(&ts, vec![silver_text(3), black_text(3)]),
    ));
    ok(&name_unit(&ts, &office, "GPTEST0003", deep, false));
    ok(&name_unit(&ts, &office, "1000003", white, false));
    assert_eq!(memory(&ts), []);
    let silver = seed::model(&ts, PRO, "실버", Some("256G"), Some("아이폰 17 프로"));
    let black = seed::model(&ts, S26, "블랙", Some("256G"), None);
    assert_eq!(
        found(&staff, &silver_text(4)),
        (Some(silver), "name".into())
    );
    assert_eq!(found(&staff, &black_text(4)), (Some(black), "name".into()));
}

/// [다음부터도]라고 해도 색 · 용량을 다 말하지 않거나 사람 이름 · 동네가 붙은 글은 기억하지 않아요: 기억한 글은 열쇠 목록에 보이고
/// 백업에도 가는데 지울 수 없어요. 바코드 줄이면 바코드만 배워요.
#[test]
fn always_never_teaches_a_text_with_a_name_or_without_a_colour() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let office = ts.pc_office("박시험");
    let texts = [
        "17프로 256",
        "17프로 실버",
        "UIP17PR-256 1",
        "17프로 256 새벽빛 김가상",
        "17프로 256 홍가상 서울시 강남구",
        "17프로 256 실버 김가상",
    ];
    for (n, text) in texts.into_iter().enumerate() {
        let unit = line(&format!("GPTEST{n:04}"), text);
        let group = ask(&office, &unit)["group"].clone();
        assert!(group.is_string(), "{text}");
        let b = desk(&ts, vec![chosen(unit, silver)]);
        ok(&put(&office, &with(b, "rebind", json!([group]))));
        assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_texts"), 0, "{text}");
    }
    let unit = coded(line("GPTEST0100", texts[4]), GTIN);
    let b = desk(&ts, vec![chosen(unit, silver)]);
    let group = format!("gtin:{GTIN}");
    ok(&put(&office, &with(b, "rebind", json!([group]))));
    assert_eq!(memory(&ts), [kept(&group, silver)]);
    let r = office.get(&format!("/pc/api/models/{silver}/keys"));
    assert_eq!(ok(&r), json!({"keys": [{"kind": "gtin", "key": GTIN}]}));
}

/// 기억한 뒤에 글과 똑같은 모델이 표에 생기면 둘 가운데 물어요. 그래도 [다음부터도] 앞의 것이라고 하면 그 말을 들어요.
#[test]
fn a_person_may_insist_after_the_exact_model_came() {
    let ts = TestServer::start();
    let deep = seed::model(&ts, PRO, "딥블루", Some("256G"), Some("아이폰 17 프로"));
    let office = ts.pc_office("박시험");
    let unit = |n: u32| line(&format!("GPTEST00{n:02}"), "UIP17PR-256 실버");
    let always = |n: u32| {
        let group = ask(&office, &unit(n))["group"].clone();
        let b = desk(&ts, vec![chosen(unit(n), deep)]);
        ok(&put(&office, &with(b, "rebind", json!([group]))));
    };
    always(1);
    assert_eq!(found(&office, &unit(2)), (Some(deep), "text".into()));
    let silver = seed::model(&ts, PRO, "실버", Some("256G"), Some("아이폰 17 프로"));
    let v = ask(&office, &unit(2));
    let ids = json!([
        v["candidates"][0]["model_id"],
        v["candidates"][1]["model_id"]
    ]);
    assert_eq!((&v["model"], ids), (&Value::Null, json!([silver, deep])));
    always(2);
    assert_eq!(found(&office, &unit(3)), (Some(deep), "text".into()));
}

/// 고르면 그 글 · 바코드를 기억하는지(`keeps`)를 미리 말해요: `true`면 고르기만 해도, `false`면 [다음부터도]라고 해야 다음에 저절로
/// 붙고, `null`이면 그래도 또 물어요. 모델마다 정말 골라 넣고 다시 물어서 확인해요.
#[test]
fn what_a_pick_will_teach_is_told_beforehand() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    let (black, white) = s26(&ts);
    for name in ["SM-A175N_128G", "SM-A176N_128G"] {
        seed::model(&ts, name, "블랙", Some("128G"), None);
    }
    let h = ts.pc_office("박시험");
    let run = |sql: &str| ts.write(|tx| tx.execute_batch(sql)).unwrap();
    // 90일 안의 같은 글이 아니라 기억한 것만 답하게 해요
    let reject = "UPDATE units SET state = 'rejected'";
    // 바코드 하나(화이트)와 글 하나(블랙)만 기억하고 있어요. 그 글과 똑같은 모델(화이트)은 그 뒤에 바뀌었어요
    let clean = || {
        run(&format!(
            "{reject};
             UPDATE model_texts SET deleted = 1, at = 1; UPDATE model_keys SET deleted = 1, at = 1;
             INSERT INTO model_keys(kind, key, model_id, at) VALUES ('gtin', '{GTIN2}', {white}, 1)
                 ON CONFLICT(kind, key) DO UPDATE SET model_id = excluded.model_id, deleted = 0;
             INSERT INTO model_texts(key, text, model_id, at)
                 VALUES ('S26256화이트', 'S26 256 화이트', {black}, 1)
                 ON CONFLICT(key) DO UPDATE SET model_id = excluded.model_id, deleted = 0;
             UPDATE models SET colour = colour WHERE model_id = {white}"
        ))
    };
    let mut n = 0;
    let mut next = |brand: &str, name: &str, cells: &Value| {
        n += 1;
        let mut unit = match brand {
            "apple" => line(&format!("GPTEST{n:04}"), name),
            _ => galaxy(&(1_000_000 + n).to_string(), name),
        };
        for (cell, value) in cells.as_object().unwrap() {
            unit[cell] = value.clone();
        }
        unit
    };
    let doubted = json!({"gtin": GTIN, "gtin_doubt": true});
    let code = json!({"code": "SMA17512", "code_one_colour": true});
    let (yes, told, never) = (json!(true), json!(false), Value::Null);
    let mut seen = Vec::new();
    for (brand, name, cells) in [
        ("samsung", "S26 256 새벽빛", json!({})),
        ("samsung", "S26 256 새벽빛", doubted),
        ("samsung", "S26 256 새벽빛", json!({"gtin": GTIN})),
        ("samsung", "S26 256 화이트", json!({})),
        ("samsung", "S26 블랙", json!({})),
        ("samsung", "S26 256 블랙", json!({"gtin": GTIN2})),
        ("samsung", "A17 128 블랙", json!({})),
        ("samsung", "A17 128 블랙", code),
        ("samsung", "아이폰 17 프로 256 실버", json!({})),
        ("samsung", "", json!({"gtin": GTIN})),
        ("samsung", "", json!({"gtin": GTIN, "gtin_doubt": true})),
        ("apple", "아이폰 17 프로 256", json!({"gtin": GTIN})),
        ("apple", "아이폰 17 프로 256", json!({})),
        ("apple", "17프로 256 새벽빛 김가상", json!({})),
        ("apple", "17프로 256 새벽빛", json!({})),
    ] {
        clean();
        let unit = next(brand, name, &cells);
        let v = ok(&h.post("/pc/api/intake/read", &json!({"rows": [unit], "find": ""})));
        let at = &v["rows"][0];
        assert_eq!(at["model"], Value::Null, "{name} {cells} {at}");
        let models = v["models"].as_array().unwrap();
        assert_eq!(models.len(), 6, "{v}");
        for m in at["candidates"].as_array().unwrap() {
            assert!(models.contains(m), "후보와 찾은 것의 말이 달라요: {name} {cells} {v}");
        }
        for m in models {
            let id = m["model_id"].as_i64().unwrap();
            let mut settles = |rebind: Vec<&str>| {
                clean();
                let b = desk(&ts, vec![chosen(next(brand, name, &cells), id)]);
                ok(&put(&h, &with(b, "rebind", json!(rebind))));
                run(reject);
                found(&h, &next(brand, name, &cells)).0 == Some(id)
            };
            let is = match settles(vec![]) {
                true => &yes,
                false if settles(at["group"].as_str().into_iter().collect()) => &told,
                false => &never,
            };
            assert_eq!(m.get("keeps"), Some(is), "{name} {cells} {m}");
            seen.push((name, cells.to_string(), id, is.to_string()));
        }
    }
    // 세 가지가 다 나오는 표인지
    for (name, cells, id, is) in [
        ("S26 256 새벽빛", json!({}), black, "false"),
        ("S26 256 블랙", json!({"gtin": GTIN2}), black, "false"),
        ("S26 256 블랙", json!({"gtin": GTIN2}), white, "null"),
        ("S26 블랙", json!({}), black, "null"),
        ("아이폰 17 프로 256", json!({"gtin": GTIN}), silver, "true"),
        ("17프로 256 새벽빛", json!({}), silver, "false"),
        ("17프로 256 새벽빛 김가상", json!({}), silver, "null"),
    ] {
        let one = (name, cells.to_string(), id, is.to_string());
        assert!(seen.contains(&one), "{one:?} {seen:?}");
    }
}

/// `keeps`는 가르칠 수 있는 개통실 · 관리자에게만, 묻는 줄에만 줘요. 거래처마다 이름이 다른 폰의 글은 기억하지 않아서 `null`이에요.
#[test]
fn what_a_pick_teaches_is_told_to_the_office_only() {
    let ts = TestServer::start();
    let [old, _, new] = three_suppliers(&ts);
    s26(&ts);
    let keeps = |list: &Value| -> Vec<Option<Value>> {
        let list = list.as_array().unwrap().iter();
        list.map(|m| m.get("keeps").cloned()).collect()
    };
    let odd = galaxy("1234567", "S26 256 새벽빛");
    let open = from(row("GPTEST0001", CALLED), new);
    let find = |h: &Http, unit: &Value, q: &str| {
        h.post("/pc/api/intake/read", &json!({"rows": [unit], "find": q}))
    };
    for (role, h) in everyone(&ts) {
        // 어느 폰인지 덜 말한 글(`17P`)이어도 고른 폰의 이름이 거래처마다 다르면 같아요
        let short = from(row("GPTEST0003", "17P 256 실버"), old);
        let lines = vec![odd.clone(), open.clone(), from(row("GPTEST0002", CALLED), old), short];
        let v = read(&h, lines);
        assert_eq!((&v[3]["model"], &v[3]["by_supplier"]), (&Value::Null, &json!(false)));
        let rows = [0, 1, 2, 3].map(|i| keeps(&v[i]["candidates"]));
        let [found, twins] = [&odd, &open].map(|u| keeps(&ok(&find(&h, u, "프로 256"))["models"]));
        if role == "staff" {
            assert_eq!(rows, [vec![None; 2], vec![None; 2], vec![None], vec![None; 2]]);
            assert_eq!([found, twins], [vec![None; 4], vec![None; 4]]);
        } else {
            let (never, told) = (Some(Value::Null), Some(json!(false)));
            let two = vec![never.clone(); 2];
            let want = [vec![told.clone(); 2], two.clone(), vec![None], two];
            assert_eq!(rows, want, "{role}");
            // 갤럭시라고 적은 글을 아이폰으로는 기억하지 않아요. 실버라고 적은 글의 이름은 거래처가 정하지만, 딥블루라고는 가르칠 수 있어요
            assert_eq!(found, vec![never.clone(); 4], "{role}");
            assert_eq!(twins, [never.clone(), never, told.clone(), told], "{role}");
        }
        // 찾는 규칙은 `models`와 같아요
        let listed = ok(&h.get(&format!("/pc/api/intake/models?q={}", url("S26 256"))));
        let mut same = ok(&find(&h, &odd, "S26 256"))["models"].take();
        for m in same.as_array_mut().unwrap() {
            m.as_object_mut().unwrap().remove("keeps");
        }
        assert_eq!(same, listed["models"]);
        assert_eq!(same.as_array().unwrap().len(), 2);
        let v = ok(&h.post("/pc/api/intake/read", &json!({"rows": [odd], "find": null})));
        assert!(v.get("models").is_none(), "{v}");
        let v = json!({"rows": [odd], "find": 7});
        assert_eq!(refused(&h.post("/pc/api/intake/read", &v)), bad("find"));
    }
}

/// 시트의 줄이 밀려 갤럭시 번호 옆에 아이폰 글이 왔어요. 그 폰을 갤럭시로 골랐다고 아이폰 글까지 갤럭시로 기억하지 않아요.
#[test]
fn a_text_of_the_other_maker_is_not_learned() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let office = ts.pc_office("박시험");
    let text = "아이폰 18 프로 256 블랙";
    ok(&put(
        &office,
        &desk(&ts, vec![chosen(galaxy("1234567", text), black)]),
    ));
    assert_eq!(model_of(&ts, "1234567"), Some(black));
    assert_eq!(memory(&ts), []);
    let v = ask(&office, &row("GPTEST0001", text));
    assert_eq!((&v["model"], &v["candidates"]), (&Value::Null, &json!([])));
    // 앞의 폰과 같은 글이라고(90일) 저절로 갤럭시가 되지도 않아요
    let v = ask(&office, &galaxy("1234568", text));
    assert_eq!(v["model"], Value::Null, "{v}");
}

#[test]
fn texts_of_removed_models_are_forgotten() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let office = ts.pc_office("박시험");
    let texts = ["S26 256 블랙", "S26 256 화이트", "S26 256G 자급 블랙"];
    let first = desk(
        &ts,
        vec![
            chosen(galaxy("1000001", texts[0]), black),
            chosen(galaxy("1000002", texts[1]), white),
            chosen(galaxy("1000003", texts[2]), black),
        ],
    );
    ok(&put(&office, &first));
    assert_eq!(memory(&ts).len(), 3);
    // 두 모델을 지우고 다른 줄로 다시 만들었어요
    ts.write(|tx| tx.execute("UPDATE models SET deleted = 1", []))
        .unwrap();
    let again = |colour: &str| seed::model(&ts, "SM-S942NK_256G", colour, Some("256G"), None);
    let (black, white) = (again("블랙"), again("화이트"));
    for text in texts {
        assert_eq!(found(&office, &galaxy("2000001", text)).0, None, "{text}");
    }
    // 고르기 · [이름 붙이기] · [확인] 모두 묻지 않고 새로 기억해요
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    ok(&put(
        &office,
        &desk(&ts, vec![chosen(galaxy("2000001", texts[0]), black)]),
    ));
    ok(&put(
        &staff,
        &parcel(&ts, vec![galaxy("2000002", texts[1])]),
    ));
    ok(&name_unit(&ts, &office, "2000002", white, false));
    let b = parcel(
        &ts,
        vec![with(galaxy("2000003", texts[2]), "model_id", json!(black))],
    );
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    let models = [black, white, black];
    let mut want = vec![
        kept("text:S26256블랙", black),
        kept("text:S26256화이트", white),
        kept("text:S26256G자급블랙", black),
    ];
    want.sort();
    assert_eq!(memory(&ts), want);
    for (text, model) in texts.into_iter().zip(models) {
        assert_eq!(
            found(&office, &galaxy("2000009", text)),
            (Some(model), "text".into())
        );
    }
}

#[test]
fn model_key_list_shows_remembered_texts() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let office = ts.pc_office("박시험");
    let unit = coded(galaxy("1000001", "S26 256 블랙(자급)"), GTIN);
    ok(&put(&office, &desk(&ts, vec![chosen(unit, black)])));
    let keys = |id: i64| ok(&office.get(&format!("/pc/api/models/{id}/keys")))["keys"].clone();
    assert_eq!(
        keys(black),
        json!([
            {"kind": "gtin", "key": GTIN},
            {"kind": "text", "key": "S26256블랙자급", "text": "S26 256 블랙(자급)"},
        ])
    );
    assert_eq!(keys(white), json!([]));
    // 글 열쇠는 붙여 넣은 폰에서만 생겨요(손으로 넣는 열쇠는 지금 셋 그대로)
    let r = office.post(
        "/pc/api/model-keys",
        &json!({"kind": "text", "key": "S26256블랙자급", "model_id": white, "rebind": true}),
    );
    assert_eq!(refused(&r), bad("kind"));
}

fn forget(h: &Http, kind: &str, key: &str) -> Resp {
    let body = json!({"kind": kind, "key": key});
    h.post("/pc/api/model-keys/forget", &body)
}

/// 잘못 기억한 것은 다른 모델로 옮겨도 다음 폰에서 또 틀려요. 잊으면 다시 물어요.
#[test]
fn what_was_remembered_can_be_forgotten() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let h = ts.pc_office("박시험");
    let app = kim(&ts);
    let gtin = format!("gtin:{GTIN}");
    let (text, key) = ("S26 256 새벽빛", "S26256새벽빛");
    let by_gtin = |n: u32| coded(galaxy(&format!("10000{n:02}"), ""), GTIN);
    let by_text = |n: u32| galaxy(&format!("20000{n:02}"), text);
    let by_code = |n: u32| {
        let u = with(
            galaxy(&format!("30000{n:02}"), ""),
            "code",
            json!("SMS942EK"),
        );
        with(u, "code_one_colour", json!(true))
    };
    let first = desk(
        &ts,
        vec![chosen(by_gtin(1), white), chosen(by_code(1), black)],
    );
    ok(&put(&h, &first));
    let b = desk(&ts, vec![chosen(by_text(1), black)]);
    ok(&put(&h, &with(b, "rebind", json!([format!("text:{key}")]))));
    let known = [
        kept("code:SMS942EK", black),
        kept(&gtin, white),
        kept(&format!("text:{key}"), black),
    ];
    assert_eq!(memory(&ts), known);
    assert_eq!(found(&h, &by_gtin(2)), (Some(white), "gtin".into()));
    assert_eq!(found(&h, &by_text(2)), (Some(black), "text".into()));
    assert_eq!(found(&h, &by_code(2)), (Some(black), "code".into()));

    ts.advance(Duration::from_secs(60));
    let nothing = (None, String::new());
    let told = |kind: &str, key: &str, model: i64| json!({"model_id": model, "forgot_keys": [{"kind": kind, "key": key}]});
    // 글은 받은 그대로 보내도 돼요
    assert_eq!(ok(&forget(&h, "text", text)), told("text", key, black));
    assert_eq!(memory(&ts), known[..2]);
    // 앞의 폰과 같은 글 · 바코드라고(90일) 저절로 들어가지도 않아요
    let v = ask(&h, &by_text(2));
    assert_eq!((&v["model"], &v["how"]), (&Value::Null, &Value::Null));
    assert_eq!(v["candidates"].as_array().unwrap().len(), 2, "{v}");
    let admin = ts.pc_admin();
    let r = ok(&forget(&admin, "gtin", GTIN));
    assert_eq!(r, told("gtin", GTIN, white));
    assert_eq!(found(&h, &by_gtin(2)), nothing);
    ok(&forget(&h, "code", "SMS942EK"));
    assert_eq!(found(&h, &by_code(2)), nothing);
    let scan = |n: u32| body::unit_auto(&format!("40000{n:02}"));
    let units = vec![
        with(
            with(scan(1), "gtin", json!(GTIN)),
            "gtin_doubt",
            json!(false),
        ),
        with(
            with(scan(2), "code", json!("SMS942EK")),
            "code_one_colour",
            json!(true),
        ),
        with(pasted("4000003", text), "brand", json!("samsung")),
    ];
    for u in ok(&app_check(&app, units))["units"].as_array().unwrap() {
        assert_eq!(u["model"], Value::Null, "{u}");
    }
    assert_eq!(memory(&ts), []);
    let keys = ok(&h.get(&format!("/pc/api/models/{black}/keys")));
    assert_eq!(keys["keys"], json!([]));

    // 누가 무엇을 잊었는지 남아요
    let events: Vec<(Option<String>, Option<i64>, String, String)> = ts.read(|c| {
        let mut st = c
            .prepare(
                "SELECT batch_id, unit_id, actor_name, data FROM events WHERE kind = 'model_bound'
                 ORDER BY event_id DESC LIMIT 3",
            )
            .unwrap();
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)));
        rows.unwrap().map(|r| r.unwrap()).collect()
    });
    let of = |i: usize| serde_json::from_str::<Value>(&events[i].3).unwrap();
    let gone = |kind: &str, key: &str, model: i64| json!({"before": model, "after": null, "keys": [{"kind": kind, "key": key}]});
    assert_eq!(of(2), gone("text", key, black));
    assert_eq!(of(1), gone("gtin", GTIN, white));
    assert_eq!(of(0), gone("code", "SMS942EK", black));
    assert_eq!((&events[1].0, events[1].1), (&None, None));
    assert_eq!(events[1].2, "관리자");

    // 이미 잊었거나 기억한 적이 없는 것
    for (kind, key) in [
        ("text", text),
        ("gtin", GTIN),
        ("gtin", GTIN2),
        ("text", "S26"),
    ] {
        let (status, code, _) = refused(&forget(&h, kind, key));
        assert_eq!((status, code.as_str()), (404, "not_found"), "{kind} {key}");
    }
    for (kind, key, field) in [
        ("name", text, "kind"),
        ("gtin", "8800", "key"),
        ("text", " ", "key"),
        ("text", "( )", "key"),
        ("text", "가".repeat(121).as_str(), "key"),
        ("label_key", "가".repeat(61).as_str(), "key"),
    ] {
        assert_eq!(refused(&forget(&h, kind, key)), bad(field), "{kind} {key}");
    }
    let staff = ts.pc_staff("김시험");
    assert_eq!(forget(&staff, "gtin", GTIN).status, 403);

    // 다시 고르면 다시 기억해요
    ok(&put(&h, &desk(&ts, vec![chosen(by_gtin(4), black)])));
    assert_eq!(memory(&ts), [kept(&gtin, black)]);
    assert_eq!(found(&h, &by_gtin(5)), (Some(black), "gtin".into()));
    let b = desk(&ts, vec![chosen(by_text(4), black)]);
    ok(&put(&h, &with(b, "rebind", json!([format!("text:{key}")]))));
    assert_eq!(memory(&ts).len(), 2);

    // 모델의 열쇠 목록이 준 대로 보내도 돼요
    let keys = ok(&h.get(&format!("/pc/api/models/{black}/keys")));
    for k in keys["keys"].as_array().unwrap() {
        let (kind, key) = (k["kind"].as_str().unwrap(), k["key"].as_str().unwrap());
        assert_eq!(ok(&forget(&h, kind, key)), told(kind, key, black));
    }
    assert_eq!(memory(&ts), []);
}

/// 잊기 전에 들어온 폰을 [확인]했다고 잊은 것이 되살아나면, 잊은 사람은 까닭을 알 수 없어요.
#[test]
fn a_phone_from_before_does_not_bring_back_what_was_forgotten() {
    let ts = TestServer::start();
    let (silver, _) = pro(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let unit = |n: u32| {
        coded(
            line(&format!("GPTEST00{n:02}"), "아이폰 17 프로 256 실버"),
            GTIN,
        )
    };
    let auto = |n: u32| with(unit(n), "model_id", json!(silver));
    ok(&put(&office, &desk(&ts, vec![chosen(unit(1), silver)])));
    assert!(memory(&ts).contains(&kept(&format!("gtin:{GTIN}"), silver)));
    let before = parcel(&ts, vec![auto(2)]);
    ok(&put(&staff, &before));
    ts.advance(Duration::from_secs(60));
    ok(&forget(&office, "gtin", GTIN));
    assert_eq!(confirm(&office, &before).status, 200);
    let left = memory(&ts);
    assert!(
        !left.iter().any(|(key, _)| key.starts_with("gtin:")),
        "{left:?}"
    );
    assert_eq!(found(&office, &coded(line("GPTEST0003", ""), GTIN)).0, None);
    // 잊은 뒤에 들어온 폰은 [확인] 때 다시 가르쳐요
    ts.advance(Duration::from_secs(60));
    let after = parcel(&ts, vec![auto(4)]);
    ok(&put(&staff, &after));
    assert_eq!(confirm(&office, &after).status, 200);
    assert!(memory(&ts).contains(&kept(&format!("gtin:{GTIN}"), silver)));
}

/// 잊은 바코드 · 글로 이미 정한 이번 폰은 그 모델 그대로 들어가요. 화면(`forgot`)은 그 바코드를 의심이라고 보내요: 그래야 들어간 뒤에도
/// [확인]한 뒤에도 그 바코드가 그 모델이라고 하지 않아서, 다음 폰에서 다시 물어요.
#[test]
fn a_phone_left_as_it_was_does_not_bring_back_what_was_forgotten() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let (office, admin) = (ts.pc_office("박시험"), ts.pc_admin());
    let odd = "S26 256 새벽빛";
    let by_gtin = |n: u32| coded(galaxy(&format!("10000{n:02}"), ""), GTIN);
    let by_text = |n: u32| galaxy(&format!("20000{n:02}"), odd);
    let b = desk(&ts, vec![chosen(by_gtin(1), black), chosen(by_text(1), black)]);
    ok(&put(&office, &with(b, "rebind", json!(["text:S26256새벽빛"]))));
    assert_eq!(found(&office, &by_gtin(2)), (Some(black), "gtin".into()));
    assert_eq!(found(&office, &by_text(2)), (Some(black), "text".into()));
    ts.advance(Duration::from_secs(60));
    for (kind, key) in [("gtin", GTIN), ("text", odd)] {
        ok(&forget(&office, kind, key));
    }
    ts.advance(Duration::from_secs(60));
    let left = |unit: Value| with(unit, "model_id", json!(black));
    let unsure = with(left(by_gtin(2)), "gtin_doubt", json!(true));
    let b = desk(&ts, vec![unsure, left(by_text(2))]);
    ok(&put(&office, &b));
    let asks = |n: u32| {
        assert_eq!(found(&office, &by_gtin(n)).0, None);
        assert_eq!(found(&office, &by_text(n)).0, None);
    };
    asks(3);
    assert_eq!(confirm(&admin, &b).status, 200);
    assert_eq!(model_of(&ts, "1000002"), Some(black));
    assert_eq!(model_of(&ts, "2000002"), Some(black));
    asks(4);
    assert_eq!(memory(&ts), []);
}

fn reject(h: &Http, batch: &Value) -> Resp {
    let id = batch["batch_id"].as_str().unwrap();
    let body = json!({"reason": "모델을 잘못 골랐어요"});
    h.post(&format!("/pc/api/batches/{id}/reject"), &body)
}

/// 모델을 잘못 골라 반려한 목록을 다시 붙이면 다시 물어야 해요.
#[test]
fn a_rejected_batch_takes_back_what_it_taught() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let (office, admin) = (ts.pc_office("박시험"), ts.pc_admin());
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let gtin = format!("gtin:{GTIN}");
    let text = "text:S26256새벽빛";
    let by_gtin = |n: u32| coded(galaxy(&format!("10000{n:02}"), ""), GTIN);
    let by_text = |n: u32| galaxy(&format!("20000{n:02}"), "S26 256 새벽빛");
    let nothing = (None, String::new());
    let later = || ts.advance(Duration::from_secs(60));

    // 처음 배운 것
    let units = |n: u32| vec![chosen(by_gtin(n), white), chosen(by_text(n), white)];
    let b = with(desk(&ts, units(1)), "rebind", json!([text]));
    ok(&put(&office, &b));
    assert_eq!(memory(&ts), [kept(&gtin, white), kept(text, white)]);
    later();
    assert_eq!(reject(&admin, &b).status, 200);
    assert_eq!(memory(&ts), []);
    assert_eq!(found(&office, &by_gtin(1)), nothing);
    assert_eq!(found(&office, &by_text(1)), nothing);

    // 바르게 다시 넣으면 다시 배우고, 다른 묶음이 가르친 것은 남의 묶음을 반려해도 그대로예요
    later();
    let good = |n: u32| vec![chosen(by_gtin(n), black), chosen(by_text(n), black)];
    let right = with(desk(&ts, good(1)), "rebind", json!([text]));
    ok(&put(&office, &right));
    let known = [kept(&gtin, black), kept(text, black)];
    assert_eq!(memory(&ts), known);
    later();
    let auto = |u: Value| with(u, "model_id", json!(black));
    let b = parcel(&ts, vec![auto(by_gtin(2)), auto(by_text(2))]);
    ok(&put(&staff, &b));
    later();
    assert_eq!(reject(&office, &b).status, 200);
    assert_eq!(memory(&ts), known);

    // 바꾼 것([다음부터도])을 반려하면 바꾸기 전도 후도 아니고 물어요
    later();
    let b = with(desk(&ts, units(3)), "rebind", json!([gtin, text]));
    ok(&put(&office, &b));
    assert_eq!(memory(&ts), [kept(&gtin, white), kept(text, white)]);
    later();
    assert_eq!(reject(&admin, &b).status, 200);
    assert_eq!(memory(&ts), []);
    assert_ne!(found(&office, &by_gtin(4)).0, Some(white));
    assert_ne!(found(&office, &by_text(4)).0, Some(white));
}

/// 한 대만 뺐으면 묶음에 남은 폰이 같은 말을 하는 동안은 기억해요.
#[test]
fn a_removed_phone_takes_back_only_what_it_alone_taught() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    let office = ts.pc_office("박시험");
    let remove = |number: &str| {
        let path = format!("/pc/api/units/{}/remove", unit_id(&ts, number));
        office.post(&path, &json!({"reason": "모델을 잘못 골랐어요"}))
    };
    let unit = |n: u32, gtin: &str, model: i64| {
        chosen(coded(galaxy(&format!("10000{n:02}"), ""), gtin), model)
    };
    let units = vec![
        unit(1, GTIN2, black),
        unit(2, GTIN2, black),
        unit(3, GTIN3, white),
    ];
    ok(&put(&office, &desk(&ts, units)));
    let known = [
        kept(&format!("gtin:{GTIN2}"), black),
        kept(&format!("gtin:{GTIN3}"), white),
    ];
    assert_eq!(memory(&ts), known);
    ts.advance(Duration::from_secs(60));
    assert_eq!(remove("1000001").status, 200);
    assert_eq!(memory(&ts), known);
    assert_eq!(remove("1000003").status, 200);
    assert_eq!(memory(&ts), known[..1]);
    assert_eq!(remove("1000002").status, 200);
    assert_eq!(memory(&ts), []);
}

/// [이름 붙이기]나 [확인]으로 가르친 것도 그 묶음이 반려되면 같아요. 앱으로 찍은 묶음은 전부터의 약속 그대로 남겨요.
#[test]
fn a_rejected_batch_takes_back_names_given_later_too() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    ts.work_today("김시험", "창동");
    let (staff, office, admin) = (ts.pc_staff("김시험"), ts.pc_office("박시험"), ts.pc_admin());
    let gtin = format!("gtin:{GTIN}");
    let by_gtin = |n: u32| coded(galaxy(&format!("10000{n:02}"), ""), GTIN);
    let later = || ts.advance(Duration::from_secs(60));

    let b = parcel(&ts, vec![by_gtin(1)]);
    ok(&put(&staff, &b));
    later();
    ok(&name_unit(&ts, &office, "1000001", white, false));
    assert_eq!(memory(&ts), [kept(&gtin, white)]);
    later();
    assert_eq!(reject(&office, &b).status, 200);
    assert_eq!(memory(&ts), []);
    assert_eq!(found(&office, &by_gtin(1)).0, None);

    // [확인] 때 배운 것
    later();
    let b = parcel(&ts, vec![with(by_gtin(2), "model_id", json!(black))]);
    let named = with(b["units"][0].clone(), "name", json!("SM-S942N_256G 블랙"));
    let b = with(b, "units", json!([named]));
    ok(&put(&staff, &b));
    later();
    assert_eq!(confirm(&office, &b).status, 200);
    assert!(memory(&ts).contains(&kept(&gtin, black)));
    later();
    let path = format!(
        "/pc/api/batches/{}/undo-confirm",
        b["batch_id"].as_str().unwrap()
    );
    let r = admin.post(&path, &json!({"reason": "잘못 눌렀어요"}));
    assert_eq!(r.status, 200);
    later();
    assert_eq!(reject(&office, &b).status, 200);
    assert_eq!(memory(&ts), []);

    // 직원이 고른 모델을 그대로 다시 골라서 배운 것. 두 번 골라도 같아요
    later();
    let unit = |n: u32| coded(galaxy(&format!("20000{n:02}"), "S26 256 블랙 1"), GTIN);
    let b = parcel(&ts, vec![with(unit(1), "model_id", json!(black))]);
    ok(&put(&staff, &b));
    assert_eq!(memory(&ts), []);
    for _ in 0..2 {
        later();
        ok(&name_unit(&ts, &office, "2000001", black, false));
        let known = [kept(&gtin, black), kept("text:S26256블랙1", black)];
        assert_eq!(memory(&ts), known);
    }
    later();
    assert_eq!(reject(&office, &b).status, 200);
    assert_eq!(memory(&ts), []);
    assert_eq!(found(&office, &unit(2)).0, None, "다시 물어요");

    // 다른 묶음이 먼저 가르친 것은 이 묶음에서 같은 이름을 또 붙여도 그 묶음의 것이에요
    later();
    let taught = desk(&ts, vec![chosen(unit(3), black)]);
    ok(&put(&office, &taught));
    let known = [kept(&gtin, black), kept("text:S26256블랙1", black)];
    assert_eq!(memory(&ts), known);
    later();
    let b = parcel(&ts, vec![with(unit(4), "model_id", json!(black)), unit(5)]);
    ok(&put(&staff, &b));
    for number in ["2000004", "2000005"] {
        later();
        ok(&name_unit(&ts, &office, number, black, false));
    }
    later();
    assert_eq!(reject(&admin, &b).status, 200);
    assert_eq!(memory(&ts), known);
    later();
    assert_eq!(reject(&admin, &taught).status, 200);
    assert_eq!(memory(&ts), []);

    // 앱으로 찍은 묶음
    later();
    let app = kim(&ts);
    let scan = with(body::unit_auto("3000001"), "gtin", json!(GTIN));
    let r = app_register(&ts, &app, vec![with(scan, "gtin_doubt", json!(false))]);
    let id = ok(&r)["batch_id"].as_str().unwrap().to_string();
    ok(&name_unit(&ts, &office, "3000001", black, false));
    later();
    assert_eq!(reject(&office, &json!({"batch_id": id})).status, 200);
    assert_eq!(memory(&ts), [kept(&gtin, black)]);
}

// ───────── 줄임말 · 새 모델 권하기 (검토 반영) ─────────

/// 권한 대로 만든 뒤 다음 세대의 글을 넣어요. 세대가 빠진 이름으로 만들면 다음 세대가 저절로 그 모델이 돼요.
#[test]
fn a_model_made_as_suggested_is_only_that_generation() {
    let ts = TestServer::start();
    let h = ts.pc_office("박시험");
    let mut number = 1_000_000;
    for (text, name, next, next_name) in [
        (
            "엑스커버7 128 블랙",
            "엑스커버 7 128G",
            "엑스커버8 128 블랙",
            "엑스커버 8 128G",
        ),
        ("폴7 256 블랙", "폴드 7 256G", "폴8 256 블랙", "폴드 8 256G"),
        (
            "S27울 256 블랙",
            "S27 울트라 256G",
            "S28울 256 블랙",
            "S28 울트라 256G",
        ),
    ] {
        let mut unit = |text: &str| {
            number += 1;
            galaxy(&number.to_string(), text)
        };
        let make = |unit: Value, name: &str| {
            let v = ask(&h, &unit);
            assert_eq!((&v["model"], &v["candidates"]), (&Value::Null, &json!([])));
            assert_eq!(v["suggest"], json!({"model_name": name, "colour": "블랙"}));
            let new = with(unit.clone(), "new_model", v["suggest"].clone());
            let new = with(new, "picked", json!(true));
            ok(&put(&h, &desk(&ts, vec![new])));
            model_of(&ts, unit["number"].as_str().unwrap()).unwrap()
        };
        let first = make(unit(text), name);
        let second = make(unit(next), next_name);
        assert_ne!(first, second);
        // 둘 다 기억해서 다음부터 저절로예요
        for (text, id) in [(text, first), (next, second)] {
            assert_eq!(found(&h, &unit(text)), (Some(id), "text".into()), "{text}");
        }
        // 풀어 적은 글도 새 모델이 아니라 그 모델이에요
        let full = unit(&format!("{name} 블랙"));
        assert_eq!(found(&h, &full), (Some(first), "name".into()), "{name}");
    }
}

/// 매장에서 늘 쓰는 줄임말도 후보가 나오고, 한 번 고르면 다음부터 저절로예요.
#[test]
fn a_short_text_is_picked_only_once() {
    let ts = TestServer::start();
    let h = ts.pc_office("박시험");
    let of = |name: &str, colour: &str| seed::model(&ts, name, colour, Some("256G"), None);
    let fold = of("SM-F966N_256G", "블루 쉐도우");
    let flip = of("SM-F766N_256G", "블루 쉐도우");
    let (black, _) = s26(&ts);
    let (silver, _) = pro(&ts);
    for (i, (brand, text, want)) in [
        ("samsung", "폴7 256 블루쉐도우", fold),
        ("samsung", "Z폴7 256 블루쉐도우", fold),
        ("samsung", "플7 256 블루쉐도우", flip),
        ("samsung", "Z플7 256 블루쉐도우", flip),
        ("samsung", "S26 일반 256 블랙", black),
        ("samsung", "S26기본 256 블랙", black),
        ("samsung", "S26 노말 256 블랙", black),
        ("apple", "17프 256 실버", silver),
    ]
    .into_iter()
    .enumerate()
    {
        let unit = |n: usize| {
            let number = match brand {
                "apple" => format!("GPTEST0{n}{i:02}"),
                _ => format!("{n}0000{i:02}"),
            };
            with(line(&number, text), "brand", json!(brand))
        };
        let v = ask(&h, &unit(1));
        let first = [&v["model"], &v["candidates"][0]];
        let first = first.into_iter().find(|m| !m.is_null());
        assert_eq!(first.unwrap()["model_id"], want, "{text}");
        assert_eq!(v["suggest"], Value::Null, "{text}");
        ok(&put(&h, &desk(&ts, vec![chosen(unit(1), want)])));
        assert_eq!(found(&h, &unit(2)), (Some(want), "text".into()), "{text}");
    }
    // [모델 찾기]에도 줄임말을 그대로 적어요
    for (q, want) in [("폴7", fold), ("Z플7", flip), ("플7 블루", flip)] {
        let v = ok(&h.get(&format!("/pc/api/intake/models?q={}", url(q))));
        assert_eq!(v["models"][0]["model_id"], want, "{q}");
        assert_eq!(v["models"].as_array().unwrap().len(), 1, "{q}");
    }
}

// ───────── 거래처마다 다른 폰클 이름 (PS4-1) ─────────

const AIP: &str = "AIP17PR-256 (아이폰 17 프로 256G)";
/// 부르는 이름으로 적어서 `PRO`와 `AIP` 가운데 어느 이름인지는 말하지 않는 글.
const CALLED: &str = "아이폰 17 프로 256 실버";

/// `PRO`와 같은 폰의 다른 이름. 실버 · 딥블루.
fn aip(ts: &TestServer) -> (i64, i64) {
    let of = |colour: &str| seed::model(ts, AIP, colour, Some("256G"), Some("아이폰 17 프로"));
    (of("실버"), of("딥블루"))
}

/// 그 거래처에서 와 재고가 된 폰 한 대.
fn stocked(ts: &TestServer, supplier: i64, number: &str, model: i64) {
    let unit = ("apple", number, Some(model));
    let id = seed::batch(ts, "창동", "stock", &[unit], "2026-12-01");
    let sql = "UPDATE batches SET supplier_id = ?1 WHERE batch_id = ?2";
    ts.write(|tx| tx.execute(sql, rusqlite::params![supplier, id]))
        .unwrap();
}

/// 거래처 셋: 늘 `AIP`로 넣던 시험거래처, 늘 `PRO`로 넣던 곳, 처음 오는 곳.
fn three_suppliers(ts: &TestServer) -> [i64; 3] {
    let old = seed::supplier_id(ts, "시험거래처");
    let two = seed::supplier(ts, "가상거래처2", None);
    stocked(ts, old, "GPTEST9001", aip(ts).0);
    stocked(ts, two, "GPTEST9002", pro(ts).0);
    [old, two, seed::supplier(ts, "가상거래처3", None)]
}

fn from(unit: Value, supplier: impl Into<Value>) -> Value {
    with(unit, "supplier_id", supplier.into())
}

/// 같은 글이어도 거래처가 늘 넣던 이름이에요. [입고하기]의 줄 · [입고 완료] · 앱 등록이 모두 같은 셈이에요.
#[test]
fn the_usual_name_of_the_supplier_on_every_road() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let ids = |v: &Value| {
        let list = v["candidates"].as_array().unwrap();
        list.iter().map(|m| m["model_id"].as_i64().unwrap()).collect::<Vec<_>>()
    };
    let called = || row("GPTEST0001", CALLED);
    for h in [&staff, &office] {
        let rows = vec![
            from(called(), old),
            from(called(), two),
            from(called(), new),
            from(called(), Value::Null),
            called(),
            from(row("GPTEST0001", "UIP17PR-256 실버"), old),
        ];
        let v = read(h, rows);
        for (v, model, other) in [(&v[0], aip, uip), (&v[1], uip, aip)] {
            assert_eq!((&v["model"]["model_id"], &v["how"]), (&json!(model), &json!("supplier")));
            assert_eq!(ids(v), [other], "한 번 눌러 바꿀 이름이에요");
            assert_eq!((&v["by_supplier"], &v["suggest"]), (&json!(true), &Value::Null));
        }
        for v in &v[2..5] {
            assert_eq!((&v["model"], &v["how"]), (&Value::Null, &Value::Null), "{v}");
            assert_eq!(ids(v).len(), 2);
            assert_eq!(v["by_supplier"], true);
        }
        assert_eq!((&v[5]["model"]["model_id"], &v[5]["how"]), (&json!(uip), &json!("name")));
        assert_eq!(v[5]["by_supplier"], false, "글에 코드가 있어요");
    }

    let of = |supplier: i64, number: &str| from(desk(&ts, vec![line(number, CALLED)]), supplier);
    ok(&put(&staff, &parcel(&ts, vec![line("GPTEST0001", CALLED)])));
    ok(&put(&office, &of(two, "GPTEST0002")));
    ok(&put(&office, &of(new, "GPTEST0003")));
    // 목록에 없는 거래처(이름만 적은 것)
    let typed = with(of(new, "GPTEST0004"), "supplier_name", json!("가상거래처4"));
    ok(&put(&office, &from(typed, Value::Null)));
    let app = kim(&ts);
    ok(&app_register(&ts, &app, vec![pasted("GPTEST0005", CALLED)]));
    let numbers = [1, 2, 3, 4, 5].map(|n| model_of(&ts, &format!("GPTEST000{n}")));
    assert_eq!(numbers, [Some(aip), Some(uip), None, None, Some(aip)]);
}

/// 이름이 여럿인 폰의 글은 기억하지 않아요: 다른 거래처의 폰까지 그 이름이 돼요. 사람이 고른 이름도 그 글은 저절로 기억하지 않아요. 바코드는
/// 어느 폰의 어느 색인지만 말해서 [확인] 때 기억해요. 그 거래처의 이름은 재고가 된 폰이 말해 줘요.
#[test]
fn a_name_that_differs_by_supplier_is_not_remembered() {
    let ts = TestServer::start();
    let [_, _, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let b = parcel(&ts, vec![coded(line("GPTEST0001", CALLED), GTIN)]);
    ok(&put(&staff, &b));
    assert_eq!(model_of(&ts, "GPTEST0001"), Some(aip));
    assert_eq!(confirm(&office, &b).status, 200);
    let mut want = vec![kept(&format!("gtin:{GTIN}"), aip)];
    assert_eq!(memory(&ts), want);

    // 처음 온 거래처는 물어요. 직원이 고른 이름은 [확인] 때 바코드만 기억해요
    let next = |n: usize| from(row(&format!("GPTEST000{n}"), CALLED), new);
    assert_eq!(found(&staff, &next(2)), (None, "".into()));
    let unit = coded(line("GPTEST0002", CALLED), GTIN2);
    let b = from(parcel(&ts, vec![by_hand(unit, uip)]), new);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    want.insert(0, kept(&format!("gtin:{GTIN2}"), uip));
    assert_eq!(memory(&ts), want);
    // 그다음부터는 그 거래처의 이름이에요
    assert_eq!(found(&staff, &next(3)), (Some(uip), "supplier".into()));

    // 개통실이 골라도 같아요. [다음부터도]라고 한 글은 기억해도 이름은 말하지 않아서, 처음 온 거래처면 또 물어요
    let picked = |n: usize| desk(&ts, vec![chosen(line(&format!("GPTEST000{n}"), CALLED), uip)]);
    ok(&put(&office, &picked(3)));
    assert_eq!(memory(&ts), want);
    let text = "text:아이폰17프로256실버";
    ok(&put(&office, &with(picked(4), "rebind", json!([text]))));
    want.push(kept(text, uip));
    assert_eq!(memory(&ts), want);
    let last = seed::supplier(&ts, "가상거래처4", None);
    let ask = |supplier: i64| found(&staff, &from(row("GPTEST0009", CALLED), supplier));
    assert_eq!(ask(last), (None, "".into()));
    assert_eq!(ask(seed::supplier_id(&ts, "시험거래처")), (Some(aip), "supplier".into()));
}

/// 이름이 여럿인 폰도 색을 별명으로 적은 글은 [다음부터도]라고 가르칠 수 있어요. 글은 어느 폰의 어느 색인지만 말하고, 이름은 거래처의 것이에요.
/// 글이 색까지 말하면 남은 것은 거래처가 정할 이름뿐이고, 거래처의 이름이 섞여 있으면 가르쳐도 또 물어서, 둘 다 묻지 않아요.
#[test]
fn a_nickname_is_taught_for_a_phone_with_many_names() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts), aip(&ts));
    let both = seed::supplier(&ts, "가상거래처4", None);
    stocked(&ts, both, "GPTEST9003", uip.0);
    stocked(&ts, both, "GPTEST9004", aip.0);
    let office = ts.pc_office("박시험");
    let nick = |number: &str| row(number, "아이폰 17 프로 256 새벽빛");
    let keeps = |unit: Value| {
        let v = ok(&office.post("/pc/api/intake/read", &json!({"rows": [unit], "find": "프로 256"})));
        assert_eq!(v["rows"][0]["model"], Value::Null, "{v}");
        let models = v["models"].as_array().unwrap().iter();
        models.map(|m| (m["model_id"].as_i64().unwrap(), m["keeps"].clone())).collect::<HashMap<_, _>>()
    };
    let all = |is: Value| HashMap::from([uip.0, uip.1, aip.0, aip.1].map(|id| (id, is.clone())));
    for (supplier, is) in [(old, json!(false)), (new, json!(false)), (both, Value::Null)] {
        assert_eq!(keeps(from(nick("GPTEST0001"), supplier)), all(is), "{supplier}");
    }
    // 고르기만 해서는 기억하지 않아요. 같은 글이 와도 또 물어요
    let b = from(desk(&ts, vec![chosen(line("GPTEST0001", "아이폰 17 프로 256 새벽빛"), aip.0)]), old);
    ok(&put(&office, &b));
    assert_eq!(memory(&ts), []);
    assert_eq!(found(&office, &from(nick("GPTEST0002"), old)).0, None);
    // 가르치면 어느 거래처의 폰이든 그 색이고, 이름은 그 거래처의 것이에요
    let b = from(desk(&ts, vec![chosen(line("GPTEST0002", "아이폰 17 프로 256 새벽빛"), aip.1)]), old);
    let key = "text:아이폰17프로256새벽빛";
    ok(&put(&office, &with(b, "rebind", json!([key]))));
    assert_eq!(memory(&ts), [kept(key, aip.1)]);
    for (supplier, model) in [(old, aip.1), (two, uip.1)] {
        let v = ask(&office, &from(nick("GPTEST0003"), supplier));
        assert_eq!((&v["model"]["model_id"], &v["how"]), (&json!(model), &json!("supplier")));
        assert_eq!(v["told_by"], "text", "잊을 수 있게 말해요");
    }
    let v = ask(&office, &from(nick("GPTEST0003"), both));
    assert_eq!((&v["model"], &v["candidates"][0]["colour"]), (&Value::Null, &json!("딥블루")));
    // 처음 온 거래처와 거래처를 모르는 줄은 그 색의 이름들 가운데 물어요. 가르친 거래처의 이름이 말없이 붙지 않아요
    for supplier in [json!(new), Value::Null] {
        let v = ask(&office, &from(nick("GPTEST0003"), supplier));
        assert_eq!((&v["model"], &v["by_supplier"]), (&Value::Null, &json!(true)), "{v}");
        let mut first = [0, 1].map(|i| v["candidates"][i]["model_id"].as_i64().unwrap());
        first.sort_unstable();
        assert_eq!(first, [aip.1, uip.1], "{v}");
    }
    ts.work_today("김시험", "창동");
    let app = kim(&ts);
    assert_eq!(app_came(&ts, &app, new, vec![pasted("GPTEST0005", "아이폰 17 프로 256 새벽빛")]).1, [None]);

    // 바코드가 다른 색에 붙어 있으면 바코드를 옮길 수 있어요. 처음 온 거래처면 옮겨도 이름을 또 물어서 말하지 않아요
    seed::model_key(&ts, "gtin", GTIN, uip.0);
    let blue = coded(row("GPTEST0004", "아이폰 17 프로 256 딥블루"), GTIN);
    for (supplier, is) in [(old, json!(false)), (new, Value::Null)] {
        let got = keeps(from(blue.clone(), supplier));
        assert_eq!([&got[&uip.1], &got[&aip.1]], [&is, &is], "{supplier}");
        assert_eq!([&got[&uip.0], &got[&aip.0]], [&Value::Null; 2], "글이 다른 색을 말해요");
    }

    // 고르면 [확인] 전에도 그 거래처의 같은 글은 그 이름이고, [확인]하면 그 거래처의 이름이에요
    let b = from(desk(&ts, vec![chosen(line("GPTEST0006", "아이폰 17 프로 256 새벽빛"), uip.1)]), new);
    ok(&put(&office, &b));
    assert_eq!(found(&office, &from(nick("GPTEST0007"), new)), (Some(uip.1), "recent".into()));
    assert_eq!(confirm(&ts.pc_admin(), &b).status, 200);
    assert_eq!(found(&office, &from(nick("GPTEST0007"), new)), (Some(uip.1), "supplier".into()));
    assert!(memory(&ts).contains(&kept(key, aip.1)), "기억은 그대로예요");
}

/// 꼬리(`-NEW`)만 다른 이름도 같아요: 늘 `-NEW`로 넣던 거래처에서 가르친 별명이 처음 온 거래처의 폰까지 `-NEW`로 만들지 않아요.
#[test]
fn a_nickname_does_not_carry_the_name_of_the_supplier_that_taught_it() {
    let ts = TestServer::start();
    let of = |name: &str| seed::model(&ts, name, "블랙", Some("256G"), Some("갤럭시 S26 울트라"));
    let (plain, new) = (of("SM-S948N_256G"), of("SM-S948N_256G-NEW"));
    let teacher = seed::supplier(&ts, "가상거래처1", None);
    stocked(&ts, teacher, "9000001", new);
    let office = ts.pc_office("박시험");
    let nick = |number: &str| galaxy(number, "S26 울트라 256 와인");
    let b = from(desk(&ts, vec![chosen(nick("1000001"), new)]), teacher);
    let key = "text:S26울트라256와인";
    ok(&put(&office, &with(b, "rebind", json!([key]))));
    assert_eq!(memory(&ts), [kept(key, new)]);
    assert_eq!(found(&office, &from(nick("1000002"), teacher)), (Some(new), "supplier".into()));
    for name in ["가상거래처2", "가상거래처3"] {
        let v = ask(&office, &from(nick("1000002"), seed::supplier(&ts, name, None)));
        assert_eq!((&v["model"], &v["by_supplier"]), (&Value::Null, &json!(true)), "{v}");
        let ids = [0, 1].map(|i| v["candidates"][i]["model_id"].as_i64().unwrap());
        assert!(ids.contains(&plain) && ids.contains(&new), "{v}");
    }
}

/// 색 뒤에 따로 적은 NEW는 '새 폰'이라는 말일 수 있어요. 늘 이름 그대로 넣던 거래처면 두 이름 가운데 묻고, 사람이 고르면 그 거래처의 같은 글은
/// 다음부터 그 이름이에요. 그 거래처의 평소 이름은 뒤집히지 않아요.
#[test]
fn a_new_beside_the_colour_does_not_flip_the_name_of_the_supplier() {
    let ts = TestServer::start();
    let plain = s26(&ts).0;
    let new = seed::model(&ts, "SM-S942N_256G-NEW", "블랙", Some("256G"), None);
    let old = seed::supplier_id(&ts, "시험거래처");
    let always = seed::supplier(&ts, "가상거래처2", None);
    stocked(&ts, old, "9000001", plain);
    stocked(&ts, always, "9000002", new);
    let office = ts.pc_office("박시험");
    let late = |number: &str| galaxy(number, "S26 256 블랙 NEW");
    let v = ask(&office, &from(late("1000001"), old));
    assert_eq!((&v["model"], &v["by_supplier"]), (&Value::Null, &json!(true)), "{v}");
    let ids = [0, 1].map(|i| v["candidates"][i]["model_id"].as_i64().unwrap());
    assert_eq!(ids, [plain, new], "평소 이름이 앞이에요");
    assert_eq!(found(&office, &from(late("1000001"), always)), (Some(new), "supplier".into()));
    ts.work_today("김시험", "창동");
    assert_eq!(app_came(&ts, &kim(&ts), old, vec![with(pasted("1000003", "S26 256 블랙 NEW"), "brand", json!("samsung"))]).1, [None]);

    let b = from(desk(&ts, vec![chosen(late("1000001"), plain)]), old);
    ok(&put(&office, &b));
    assert_eq!(confirm(&ts.pc_admin(), &b).status, 200);
    assert_eq!(memory(&ts), []);
    assert_eq!(found(&office, &from(late("1000002"), old)), (Some(plain), "recent".into()));
    let bare = galaxy("1000002", "S26 256 블랙");
    assert_eq!(found(&office, &from(bare, old)), (Some(plain), "supplier".into()));
}

/// LTE와 5G를 같은 이름으로 부르는 글은 한 거래처에서 고르고 [확인]해도, [다음부터도]라고 해도 다른 거래처의 폰까지 그 폰이 되지 않아요.
#[test]
fn a_text_for_an_lte_and_a_5g_phone_does_not_spread() {
    let ts = TestServer::start();
    let of = |name: &str| seed::model(&ts, name, "라이트 블루", Some("128G"), None);
    let (lte, five) = (of("SM-A165N_128G"), of("SM-A166L_128G"));
    let (one, two) = (seed::supplier(&ts, "가상거래처1", None), seed::supplier(&ts, "가상거래처2", None));
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let text = "A16 128 라이트블루";
    let asks = |supplier: i64, first: Option<i64>| {
        for h in [&staff, &office] {
            let v = ask(h, &from(galaxy("1234560", text), supplier));
            assert_eq!((&v["model"], &v["by_supplier"]), (&Value::Null, &json!(true)), "{v}");
            let list = v["candidates"].as_array().unwrap();
            assert_eq!(list.len(), 2, "{v}");
            assert!(list.iter().all(|m| m["keeps"].is_null()), "{v}");
            if let Some(first) = first {
                assert_eq!(list[0]["model_id"], first, "그 거래처가 늘 넣던 쪽이 앞이에요");
            }
        }
    };
    let row = |number: &str| galaxy(number, text);
    let b = from(parcel(&ts, vec![with(row("1234567"), "model_id", json!(lte))]), one);
    ok(&put(&staff, &b));
    asks(two, None);
    assert_eq!(confirm(&office, &b).status, 200);
    asks(one, Some(lte));
    asks(two, None);
    // 개통실이 [다음부터도]라고 해도요
    let told = desk(&ts, vec![chosen(row("1234568"), five)]);
    let told = with(told, "rebind", json!(["text:A16128라이트블루"]));
    ok(&put(&office, &from(told.clone(), two)));
    assert_eq!(confirm(&ts.pc_admin(), &told).status, 200);
    assert_eq!(memory(&ts), []);
    asks(one, Some(lte));
    asks(two, Some(five));
}

/// 상자의 바코드만 찍은 폰도 이름은 거래처의 것이에요. 바코드에 먼저 붙은 이름이 다른 거래처의 폰에 말없이 붙으면, 값이 틀리고 그 폰이 다시
/// 그 거래처의 '늘 넣던 이름'을 흐려요.
#[test]
fn a_box_only_phone_follows_its_supplier() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let known = [kept(&format!("gtin:{GTIN}"), uip)];
    let boxed = |number: &str| coded(line(number, ""), GTIN);
    let seen = || {
        for h in [&staff, &office] {
            let of = |supplier: Value| ask(h, &from(boxed("GPTEST0009"), supplier));
            for (supplier, model) in [(old, aip), (two, uip)] {
                let v = of(json!(supplier));
                assert_eq!((&v["model"]["model_id"], &v["how"]), (&json!(model), &json!("supplier")));
                assert_eq!(v["by_supplier"], true);
                assert_eq!(v["told_by"], "gtin", "폰은 기억한 바코드가 말했어요");
            }
            for supplier in [json!(new), Value::Null] {
                let v = of(supplier);
                assert_eq!((&v["model"], &v["by_supplier"]), (&Value::Null, &json!(true)), "{v}");
                let ids = v["candidates"].as_array().unwrap().iter().map(|m| &m["model_id"]);
                assert_eq!(ids.collect::<Vec<_>>(), [&json!(uip), &json!(aip)]);
            }
        }
        assert_eq!(memory(&ts), known);
    };
    // 글과 같이 온 바코드를 먼저 한 거래처에서 배웠어요
    let b = from(parcel(&ts, vec![coded(line("GPTEST0001", CALLED), GTIN)]), two);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    seen();
    // 다른 거래처의 것도 [확인]했어요. 바코드의 주인은 그대로이고 두 곳 다 저절로예요
    let b = from(parcel(&ts, vec![boxed("GPTEST0002")]), old);
    ok(&put(&staff, &b));
    assert_eq!(model_of(&ts, "GPTEST0002"), Some(aip));
    assert_eq!(confirm(&office, &b).status, 200);
    seen();
    // 처음 오는 곳의 폰은 사람이 골라요. 바코드의 주인과 다른 이름이어도 묻지 않고 그 폰에만 붙어요
    let b = from(parcel(&ts, vec![boxed("GPTEST0003"), line("GPTEST0004", "")]), new);
    ok(&put(&staff, &b));
    assert_eq!(model_of(&ts, "GPTEST0003"), None);
    let v = ok(&name_unit(&ts, &office, "GPTEST0003", aip, false));
    assert_eq!((&v["model_id"], &v["saved_keys"]), (&json!(aip), &json!([])));
    assert_eq!(memory(&ts), known);
    let v = ok(&name_unit(&ts, &office, "GPTEST0003", uip, false));
    assert_eq!(v["saved_keys"], json!([{"kind": "gtin", "key": GTIN}]));
    // 다른 색이면 지금처럼 물어요
    let r = name_unit(&ts, &office, "GPTEST0003", pro(&ts).1, false);
    assert_eq!((r.status, memory(&ts)), (409, known.to_vec()));
}

/// 거래처를 바로잡으면 바코드만 온 폰의 이름도 따라가요.
#[test]
fn a_box_only_phone_follows_the_corrected_supplier() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    seed::model_key(&ts, "gtin", GTIN, uip);
    let office = ts.pc_office("박시험");
    let b = from(desk(&ts, vec![coded(line("GPTEST0001", ""), GTIN)]), old);
    ok(&put(&office, &b));
    assert_eq!(model_of(&ts, "GPTEST0001"), Some(aip));
    let path = format!("/pc/api/batches/{}", b["batch_id"].as_str().unwrap());
    for (supplier, model) in [(two, Some(uip)), (new, None), (old, Some(aip))] {
        let r = office.patch(&path, &json!({"supplier_id": supplier}));
        let (v, blank) = (r.json(), model.is_none());
        let count = (&v["names_moved"], &v["names_cleared"]);
        assert_eq!(count, (&json!(i64::from(!blank)), &json!(i64::from(blank))));
        assert_eq!(model_of(&ts, "GPTEST0001"), model);
    }
}

/// 앱 카메라로 찍은 아이폰 상자(`via`가 없어요).
fn shot_box(number: &str, gtin: &str) -> Value {
    coded(body::unit_manual(number), gtin)
}

/// 그 거래처의 묶음을 앱으로 등록하고, 폰마다 붙은 모델.
fn app_came(ts: &TestServer, app: &Http, supplier: i64, units: Vec<Value>) -> (Value, Vec<Option<i64>>) {
    let numbers: Vec<String> = units.iter().map(|u| u["number"].as_str().unwrap().to_string()).collect();
    let b = body::batch(&ids::new_uuid_v4(), supplier, units);
    ok(&app.post("/api/v1/batches", &b));
    (b, numbers.iter().map(|number| model_of(ts, number)).collect())
}

/// 앱 카메라로 찍은 상자도 바코드는 어느 폰의 어느 색인지만 말하고, 이름은 거래처의 것이에요. 바코드에 먼저 붙은 다른 거래처의 이름이 말없이
/// 붙으면, 고쳐도 바코드는 그대로라 다음 폰도 계속 틀려요. 거래처로 모르면 비워서 물어요.
#[test]
fn a_phone_of_the_app_camera_follows_its_supplier() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    let app = kim(&ts);
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let b = from(parcel(&ts, vec![coded(line("GPTEST0001", CALLED), GTIN)]), two);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    let known = [kept(&format!("gtin:{GTIN}"), uip)];
    assert_eq!(memory(&ts), known);
    let mut number = 1;
    let mut came = |supplier: i64, n: usize| {
        let units = (0..n).map(|_| {
            number += 1;
            shot_box(&format!("GPTEST{number:04}"), GTIN)
        });
        app_came(&ts, &app, supplier, units.collect())
    };
    assert_eq!(came(old, 2).1, [Some(aip); 2], "늘 이 이름으로 넣던 거래처예요");
    assert_eq!(came(two, 1).1, [Some(uip)]);
    let (first, blank) = came(new, 2);
    assert_eq!(blank, [None; 2], "처음 온 거래처는 물어요");
    // 하나에 붙이면 같은 상자의 폰도 같이 붙고, [확인]한 뒤로는 저절로예요. 바코드를 옮길지는 묻지 않아요
    let v = ok(&name_unit(&ts, &office, "GPTEST0005", aip, false));
    assert_eq!(v["applied_unit_ids"].as_array().unwrap().len(), 2);
    assert_eq!(memory(&ts), known);
    assert_eq!(confirm(&office, &first).status, 200);
    assert_eq!(came(new, 3).1, [Some(aip); 3]);
    assert_eq!(came(two, 1).1, [Some(uip)], "다른 거래처의 이름은 그대로예요");
    // 목록에 없는 거래처(이름만 적은 것)
    let units = vec![shot_box("GPTEST0101", GTIN)];
    let typed = with(body::batch(&ids::new_uuid_v4(), old, units), "supplier_name", json!("가상거래처4"));
    ok(&app.post("/api/v1/batches", &from(typed, Value::Null)));
    assert_eq!(model_of(&ts, "GPTEST0101"), None);
}

/// 거래처가 하나뿐인 가게에서 첫 폰을 틀린 이름으로 붙였다가 고쳤어요. 바코드는 그 이름에 붙은 채여도, 다음에 찍은 폰은 고친 이름이에요.
/// 이름이 하나뿐인 폰은 지금처럼 바코드의 모델이에요.
#[test]
fn a_corrected_name_reaches_the_next_phones_of_the_app_camera() {
    let ts = TestServer::start();
    let supplier = seed::supplier_id(&ts, "시험거래처");
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    let app = kim(&ts);
    let office = ts.pc_office("박시험");
    let (first, blank) = app_came(&ts, &app, supplier, vec![shot_box("GPTEST0001", GTIN)]);
    assert_eq!(blank, [None], "처음 보는 바코드예요");
    ok(&name_unit(&ts, &office, "GPTEST0001", uip, false));
    ok(&name_unit(&ts, &office, "GPTEST0001", aip, true));
    // 아직 [확인]하지 않은 폰은 거래처의 이름을 말하지 않아요
    assert_eq!(app_came(&ts, &app, supplier, vec![shot_box("GPTEST0002", GTIN)]).1, [None]);
    assert_eq!(confirm(&office, &first).status, 200);
    let next = (3..6).map(|n| shot_box(&format!("GPTEST000{n}"), GTIN)).collect();
    assert_eq!(app_came(&ts, &app, supplier, next).1, [Some(aip); 3]);

    let (black, _) = s26(&ts);
    seed::model_key(&ts, "label_key", "가상 라벨", black);
    let labelled = || with(body::unit_auto("1234567"), "label_key", json!("가상 라벨"));
    let first_time = seed::supplier(&ts, "가상거래처5", None);
    assert_eq!(app_came(&ts, &app, first_time, vec![labelled()]).1, [Some(black)]);
}

/// 등록 전의 미리 검사는 거래처를 몰라서 이름을 정하지 않지만, 상자가 말하는 폰은 지금처럼 보여요. 새 모델이라고 세지 않고, 그 모델이 늘 쓰던
/// 통신사도 말해요. 이름만 다른 같은 폰이 이미 있는 번호를 '다른 모델'이라고 하지도 않아요.
#[test]
fn the_check_still_shows_the_phone_of_a_box() {
    let ts = TestServer::start();
    let [old, _, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    seed::set_unit(&ts, "GPTEST9001", "carrier = 'KT'");
    seed::set_unit(&ts, "GPTEST9002", "carrier = 'KT'");
    seed::model_key(&ts, "gtin", GTIN, uip);
    let app = kim(&ts);
    let check = |number: &str| {
        let v = ok(&app_check(&app, vec![shot_box(number, GTIN)]));
        assert_eq!(v["counts"]["new_model"], 0, "{v}");
        let u = v["units"][0].clone();
        assert_eq!((&u["model"]["pet_name"], &u["model"]["colour"]), (&json!("아이폰 17 프로"), &json!("실버")));
        u
    };
    let u = check("GPTEST0001");
    assert_eq!((&u["verdict"], &u["usual_carrier"]), (&json!("new"), &json!("KT")), "{u}");
    assert_eq!(app_came(&ts, &app, old, vec![shot_box("GPTEST0001", GTIN)]).1, [Some(aip)]);
    assert_eq!(check("GPTEST0001")["verdict"], "blocked");
    // 정말 다른 폰이면 지금처럼 말하고, 넣으려고 해도 적어 둬요
    let blue = pro(&ts).1;
    seed::set_unit(&ts, "GPTEST0001", &format!("model_id = {blue}"));
    assert_eq!(check("GPTEST0001")["verdict"], "blocked_other_model");
    let odd = || count(&ts, "SELECT COUNT(*) FROM events WHERE kind = 'obs_same_number_other_model'");
    assert_eq!(odd(), 1);
    let b = body::batch(&ids::new_uuid_v4(), new, vec![shot_box("GPTEST0001", GTIN)]);
    assert_eq!(app.post("/api/v1/batches", &b).status, 409);
    assert_eq!(odd(), 2);
}

/// 거래처를 바로잡으면 앱 카메라로 찍은 폰의 이름도 따라가고, 몇 대가 바뀌었는지 · 비웠는지 · 다를 수 있는지 말해요. 바코드가 표의 어느 폰인지
/// 모르는 폰과 이름이 하나뿐인 폰은 그대로예요.
#[test]
fn phones_of_the_app_camera_follow_the_corrected_supplier() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    let (black, _) = s26(&ts);
    seed::model_key(&ts, "gtin", GTIN, uip);
    seed::model_key(&ts, "label_key", "가상 라벨", black);
    let app = kim(&ts);
    let office = ts.pc_office("박시험");
    // 90일 안에 이 바코드로 들어온 폰이 있어도, 카메라로 찍은 폰은 기억한 바코드로만 찾아요
    let b = desk(&ts, vec![with(line("GPTEST9003", ""), "gtin", json!(GTIN2))]);
    ok(&put(&office, &from(b, two)));
    seed::set_unit(&ts, "GPTEST9003", &format!("model_id = {uip}, state = 'stock', confirmed_at = 1"));
    let labelled = with(body::unit_auto("1234567"), "label_key", json!("가상 라벨"));
    let units = vec![shot_box("GPTEST0001", GTIN), shot_box("GPTEST0002", GTIN2), labelled];
    let (b, came) = app_came(&ts, &app, old, units);
    assert_eq!(came, [Some(aip), None, Some(black)]);
    let turn = |supplier: i64| {
        let path = format!("/pc/api/batches/{}", b["batch_id"].as_str().unwrap());
        let r = office.patch(&path, &json!({"supplier_id": supplier}));
        assert_eq!(r.status, 200);
        turned(&r.json())
    };
    let names = || ["GPTEST0001", "GPTEST0002", "1234567"].map(|number| model_of(&ts, number));
    for (supplier, count, model) in [
        (two, [1, 0, 0], Some(uip)),
        (new, [0, 1, 0], None),
        (old, [1, 0, 0], Some(aip)),
    ] {
        assert_eq!(turn(supplier), count);
        assert_eq!(names(), [model, None, Some(black)]);
    }
    // 사람이 붙인 이름과 [확인]한 폰의 이름은 그대로 두고, 다를 수 있다고 말해요
    ok(&name_unit(&ts, &office, "GPTEST0001", uip, false));
    assert_eq!(turn(new), [0, 0, 1]);
    assert_eq!(names(), [Some(uip), None, Some(black)]);
    ok(&name_unit(&ts, &office, "GPTEST0002", aip, false));
    assert_eq!(confirm(&office, &b).status, 200);
    assert_eq!([turn(old), turn(new), turn(two)], [[0, 0, 1], [0, 0, 2], [0, 0, 1]]);
    assert_eq!(names(), [Some(uip), Some(aip), Some(black)]);
}

/// 개통실이 [확인] 전에 묶음의 거래처를 바로잡으면 거래처로 정한 이름도 새 거래처의 것이 돼요. 새 거래처로 모르면 비워서 물어요. 사람이
/// 고르거나 붙인 이름과 글에 코드를 적은 폰은 그대로예요.
#[test]
fn names_follow_the_supplier_corrected_before_confirm() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    let office = ts.pc_office("박시험");
    let turn = |b: &Value, supplier: i64| {
        let path = format!("/pc/api/batches/{}", b["batch_id"].as_str().unwrap());
        let r = office.patch(&path, &json!({"supplier_id": supplier}));
        assert_eq!(r.status, 200);
        turned(&r.json())
    };
    let names = |numbers: &[&str]| -> Vec<Option<i64>> {
        numbers.iter().map(|number| model_of(&ts, number)).collect()
    };
    let coded = line("GPTEST0003", "AIP17PR-256 실버");
    let b = desk(&ts, vec![line("GPTEST0001", CALLED), line("GPTEST0002", CALLED), coded]);
    ok(&put(&office, &b));
    let mine = ["GPTEST0001", "GPTEST0002", "GPTEST0003"];
    assert_eq!(names(&mine), [Some(aip); 3]);
    assert_eq!(turn(&b, two), [2, 0, 0]);
    assert_eq!(names(&mine), [Some(uip), Some(uip), Some(aip)]);
    assert_eq!(turn(&b, new), [0, 2, 0]);
    assert_eq!(names(&mine), [None, None, Some(aip)]);
    // 붙이면 같은 글의 폰도 같이 붙고, 그 뒤로는 거래처를 바꿔도 그대로예요
    ok(&name_unit(&ts, &office, "GPTEST0001", uip, false));
    assert_eq!(names(&mine), [Some(uip), Some(uip), Some(aip)]);
    for (supplier, kept) in [(old, 2), (two, 0), (new, 2)] {
        assert_eq!(turn(&b, supplier), [0, 0, kept], "이 거래처의 이름과 다를 수 있어요");
        assert_eq!(names(&mine), [Some(uip), Some(uip), Some(aip)]);
    }

    // 거래처를 모르던 묶음은 거래처를 정하면 이름도 붙어요. 넣을 때 사람이 고른 이름은 그대로예요
    let hand = by_hand(line("GPTEST0005", CALLED), aip);
    let typed = with(desk(&ts, vec![line("GPTEST0004", CALLED), hand]), "supplier_name", json!("가상거래처4"));
    let b = from(typed, Value::Null);
    ok(&put(&office, &b));
    let mine = ["GPTEST0004", "GPTEST0005"];
    assert_eq!(names(&mine), [None, Some(aip)]);
    assert_eq!(turn(&b, two), [1, 0, 1]);
    assert_eq!(names(&mine), [Some(uip), Some(aip)]);
    // [확인]한 폰의 이름은 거래처를 바꿔도 그대로예요
    assert_eq!(confirm(&ts.pc_admin(), &b).status, 200);
    assert_eq!(turn(&b, old), [0, 0, 1]);
    assert_eq!(names(&mine), [Some(uip), Some(aip)]);
}

/// 상자 바코드는 어느 폰의 어느 색인지만 말해요. 그 바코드를 가르친 거래처와 폰클 이름만 다른 폰은 '바코드와 다른 모델'이
/// 아니에요. 색이나 용량까지 다르면 그대로 알려요.
#[test]
fn the_same_phone_by_another_name_does_not_fight_its_barcode() {
    let ts = TestServer::start();
    let uip = pro(&ts).0;
    let (silver, blue) = aip(&ts);
    seed::model_key(&ts, "gtin", GTIN, uip);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let boxed = |number: &str, model: i64| {
        let unit = with(coded(line(number, ""), GTIN), "via", json!("scan"));
        chosen(with(unit, "name", Value::Null), model)
    };
    let units = vec![boxed("GPTEST0001", silver), boxed("GPTEST0002", blue), boxed("GPTEST0003", uip)];
    let b = parcel(&ts, units);
    ok(&put(&staff, &b));
    let id = b["batch_id"].as_str().unwrap();
    let view = office.get(&format!("/pc/api/batches/{id}")).json();
    assert_eq!(view["key_differs"], json!([unit_id(&ts, "GPTEST0002")]));
    assert_eq!(marks(&office, &b["batch_id"])["key_differs"], 1);
}

/// 거래처를 바로잡을 때 그대로 두는 이름은 사람이 고른 것뿐이에요. 화면이 저절로 붙인 이름이면, 앞의 같은 글로 붙었든(`recent`) 그사이 앞 거래처의
/// 이름이 섞였든 새 거래처를 따라가요. 사람이 고른 이름은 앞 거래처의 평소 이름과 같아도 그대로예요.
#[test]
fn only_a_name_a_person_picked_stays_when_the_supplier_is_corrected() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let turn = |b: &Value, supplier: i64| {
        let path = format!("/pc/api/batches/{}", b["batch_id"].as_str().unwrap());
        let r = office.patch(&path, &json!({"supplier_id": supplier}));
        assert_eq!(r.status, 200);
        turned(&r.json())
    };
    let name = |number: &str| model_of(&ts, number);
    // 화면은 저절로 찾은 모델도 번호로 보내요
    let auto = |number: &str, supplier: i64, how: &str| {
        let row = from(row(number, CALLED), supplier);
        let v = read(&staff, vec![row]).remove(0);
        assert_eq!(v["how"], how, "{v}");
        with(line(number, CALLED), "model_id", v["model"]["model_id"].clone())
    };

    // 처음 온 거래처의 첫 묶음은 직원이 고르고, 둘째 묶음은 앞의 같은 글로 저절로 붙어요
    let first = from(parcel(&ts, vec![by_hand(line("GPTEST0001", CALLED), aip)]), new);
    ok(&put(&staff, &first));
    let second = from(parcel(&ts, vec![auto("GPTEST0002", new, "recent")]), new);
    ok(&put(&staff, &second));
    assert_eq!([turn(&first, two), turn(&second, two)], [[0, 0, 1], [1, 0, 0]]);
    assert_eq!([name("GPTEST0001"), name("GPTEST0002")], [Some(aip), Some(uip)]);
    // 거래처를 따라 바뀐 이름은 여전히 저절로 정한 것이에요
    assert_eq!(turn(&second, new), [0, 1, 0]);
    assert_eq!(name("GPTEST0002"), None);

    // 거래처의 이름으로 붙은 뒤에 그 거래처의 이름이 섞였어요
    let third = from(parcel(&ts, vec![auto("GPTEST0003", old, "supplier")]), old);
    ok(&put(&staff, &third));
    stocked(&ts, old, "GPTEST9005", uip);
    assert_eq!(turn(&third, two), [1, 0, 0]);
    assert_eq!(name("GPTEST0003"), Some(uip));

    // 거래처의 평소 이름과 같은 것을 사람이 골랐어요
    for (i, unit) in [chosen(line("GPTEST0004", CALLED), uip), by_hand(line("GPTEST0005", CALLED), uip)].into_iter().enumerate() {
        let b = from(desk(&ts, vec![unit]), two);
        ok(&put(&office, &b));
        for supplier in [old, new] {
            assert_eq!(turn(&b, supplier), [0, 0, 1], "{i}");
            assert_eq!(name(&format!("GPTEST000{}", i + 4)), Some(uip), "{i}");
        }
    }
}

/// [확인]한 뒤에 거래처를 바로잡으면 폰의 이름은 그대로 두고, 새 거래처의 이름과 다를 수 있는 대수를 알려요. 그 이름을 새 거래처의 평소 이름으로 세지는
/// 않아요. 사람이 다시 붙이면 세요.
#[test]
fn a_supplier_corrected_after_confirm_keeps_the_names_and_says_so() {
    let ts = TestServer::start();
    let [old, two, new] = three_suppliers(&ts);
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    let (black, _) = s26(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let mut parts = vec![line("GPTEST0001", CALLED), galaxy("1000001", "S26 256 블랙")];
    parts.push(line("GPTEST0002", "AIP17PR-256 실버"));
    let b = from(parcel(&ts, parts), old);
    ok(&put(&staff, &b));
    assert_eq!(confirm(&office, &b).status, 200);
    let turn = |supplier: i64| {
        let path = format!("/pc/api/batches/{}", b["batch_id"].as_str().unwrap());
        let r = office.patch(&path, &json!({"supplier_id": supplier}));
        assert_eq!(r.status, 200);
        turned(&r.json())
    };
    let names = || ["GPTEST0001", "1000001", "GPTEST0002"].map(|number| model_of(&ts, number));
    let called = |supplier: i64| {
        let v = read(&staff, vec![from(row("GPTEST0009", CALLED), supplier)]).remove(0);
        v["model"]["model_id"].as_i64()
    };
    // 이름이 하나뿐인 폰과 글에 폰클 이름을 적은 폰은 세지 않아요
    assert_eq!(turn(new), [0, 0, 1]);
    assert_eq!(names(), [Some(aip), Some(black), Some(aip)]);
    assert_eq!(called(new), None, "앞 거래처의 이름이에요");
    assert_eq!(turn(two), [0, 0, 1]);
    assert_eq!(turn(old), [0, 0, 0], "이 거래처의 이름이에요");
    assert_eq!(turn(new), [0, 0, 1]);
    ok(&name_unit(&ts, &office, "GPTEST0001", uip, false));
    assert_eq!(called(new), Some(uip));
    // [확인]한 뒤에 팔린 폰은 이름을 못 바꾸니 세지 않아요. 확인 전에 팔린 폰은 바꿀 수 있어요
    let out = "UPDATE units SET state = 'out', confirmed_at = ?1 WHERE number = 'GPTEST0001'";
    for (confirmed_at, kept) in [(Some(1_000), 0), (None, 1)] {
        ts.write(|tx| tx.execute(out, [confirmed_at])).unwrap();
        assert_eq!(turn(old), [0, 0, kept]);
        turn(new);
    }
}

/// 거래처가 이름을 바꿔서 그 폰의 새 이름이 모델 표에 생기면, 앞의 폰이 있어도 한 번은 물어요. 저절로 붙어 [확인]된 폰은 답이 아니고, 사람이 한 번
/// 고르면 그 뒤로는 저절로예요. 확인 화면은 거래처의 평소 이름으로 정한 폰이라고 말해요.
#[test]
fn a_new_name_of_a_known_phone_is_asked_once() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let supplier = seed::supplier_id(&ts, "시험거래처");
    let text = "S26 256 블랙";
    let mut number = 1_000_001;
    // 화면처럼: 저절로 찾은 모델은 그대로 보내고, 못 찾으면 사람이 골라 보내요. 답은 (어떻게 찾았나, 확인 화면의 말)
    let mut came = |pick: Option<i64>, wait: bool| {
        number += 1;
        let unit = galaxy(&number.to_string(), text);
        let v = ask(&staff, &from(unit.clone(), supplier));
        let unit = match (v["model"]["model_id"].as_i64(), pick) {
            (Some(id), _) => with(unit, "model_id", json!(id)),
            (None, Some(id)) => by_hand(unit, id),
            (None, None) => unit,
        };
        let b = parcel(&ts, vec![unit]);
        ok(&put(&staff, &b));
        let seen = office.get(&format!("/pc/api/batches/{}", b["batch_id"].as_str().unwrap())).json();
        if !wait {
            assert_eq!(confirm(&office, &b).status, 200);
        }
        let how = v["how"].as_str().unwrap_or("").to_string();
        (how, seen["units"][0]["model_source"].as_str().unwrap().to_string())
    };
    let told = |how: &str, source: &str| (how.to_string(), source.to_string());
    assert_eq!(came(None, false), told("name", "table"));
    let new = seed::model(&ts, &format!("{S26}-NEW"), "블랙", Some("256G"), None);
    // 모델 없이 들어온 것 · 저절로 붙은 것은 답이 아니에요
    assert_eq!(came(None, true), told("", "app_guess"));
    assert_eq!(came(Some(new), false), told("", "table"));
    for _ in 0..2 {
        assert_eq!(came(None, false), told("supplier", "supplier"));
    }
    assert_eq!(model_of(&ts, "1000006"), Some(new));
    // 사람이 다른 이름을 붙이면 두 이름이 섞여서 다시 물어요
    ok(&name_unit(&ts, &office, "1000006", black, false));
    let v = ask(&staff, &from(galaxy("1000009", text), supplier));
    assert_eq!((&v["model"], &v["by_supplier"]), (&Value::Null, &json!(true)));
    let path = format!("/pc/api/units/{}", unit_id(&ts, "1000006"));
    let v = office.patch(&path, &json!({"note": "가상"})).json();
    assert_eq!(v["model_source"], "table", "사람이 붙인 이름이에요");
}

/// 표에 없는 말로 온 폰도, 앞에 같은 글로 온 폰의 모델이 [이름 붙이기] 창에 보여요. 그 모델이 글의 색과 같든 다르든요.
#[test]
fn the_window_shows_what_the_same_text_came_as() {
    let ts = TestServer::start();
    let (black, white) = s26(&ts);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    for (text, model, [old, new]) in [
        ("갤럭시 가상폰 블랙", black, ["2000001", "2000002"]),
        ("갤럭시 없는폰 블랙", white, ["2000003", "2000004"]),
    ] {
        ok(&put(&staff, &parcel(&ts, vec![galaxy(old, text)])));
        ok(&name_unit(&ts, &office, old, model, false));
        ok(&put(&staff, &parcel(&ts, vec![galaxy(new, text)])));
        let v = ok(&office.get(&format!("/pc/api/units/{}/model", unit_id(&ts, new))));
        assert_eq!(v["candidates"][0]["model_id"], json!(model), "{text}: {v}");
    }
}

/// 표에 없는 색으로 온 폰의 [이름 붙이기] 창도 그 거래처가 늘 넣던 이름부터 보여 줘요. 꼬리(`-NEW`)만 더 붙은 이름이어도 빠지지 않아요.
#[test]
fn the_window_leads_with_the_usual_name_for_a_new_colour() {
    let ts = TestServer::start();
    let (black, _) = s26(&ts);
    let new = seed::model(&ts, &format!("{S26}-NEW"), "블랙", Some("256G"), None);
    let supplier = seed::supplier_id(&ts, "시험거래처");
    stocked(&ts, supplier, "1000001", new);
    ts.work_today("김시험", "창동");
    ok(&put(&ts.pc_staff("김시험"), &parcel(&ts, vec![galaxy("1000002", "S26 256 퍼플")])));
    let v = ok(&ts.pc_office("박시험").get(&format!("/pc/api/units/{}/model", unit_id(&ts, "1000002"))));
    let ids = v["candidates"].as_array().unwrap().iter().map(|m| m["model_id"].as_i64().unwrap());
    let ids: Vec<i64> = ids.collect();
    assert_eq!((ids[0], ids.contains(&black)), (new, true), "{v}");
    assert_eq!(v["suggest"], json!({"model_name": format!("{S26}-NEW"), "colour": "퍼플"}));
}

/// 이름 붙이기 창도 같은 셈이에요: 후보는 그 묶음의 거래처가 늘 넣던 이름(거래처로 모르면 그 통신사의 이름)이 맨 앞이고, 붙이면 같은
/// 묶음의 같은 글에 같이 붙지만 글은 기억하지 않아요(그래서 기억한 글과 달라도 묻지 않아요).
#[test]
fn naming_a_phone_whose_name_differs_by_supplier() {
    let ts = TestServer::start();
    let (uip, aip) = (pro(&ts).0, aip(&ts).0);
    ts.work_today("김시험", "창동");
    let staff = ts.pc_staff("김시험");
    let office = ts.pc_office("박시험");
    let old = seed::supplier_id(&ts, "시험거래처");
    let new = seed::supplier(&ts, "가상거래처3", None);
    let units = |from: usize| (from..from + 2).map(|n| line(&format!("GPTEST000{n}"), CALLED));
    let mine = parcel(&ts, units(1).chain([coded(line("GPTEST0003", CALLED), GTIN)]).collect());
    ok(&put(&staff, &mine));
    ok(&put(&staff, &from(parcel(&ts, units(4).collect()), new)));
    seed::set_unit(&ts, "GPTEST0005", "carrier = 'KT'");
    let first = |number: &str| {
        let v = ok(&office.get(&format!("/pc/api/units/{}/model", unit_id(&ts, number))));
        let list = v["candidates"].as_array().unwrap().clone();
        assert_eq!(list.len(), 2, "{v}");
        list[0]["model_id"].as_i64().unwrap()
    };
    // 통신사마다 늘 들어오던 이름
    stocked(&ts, seed::supplier(&ts, "가상거래처5", None), "GPTEST9001", uip);
    seed::set_unit(&ts, "GPTEST9001", "carrier = 'SKT'");
    stocked(&ts, seed::supplier(&ts, "가상거래처6", None), "GPTEST9002", aip);
    seed::set_unit(&ts, "GPTEST9002", "carrier = 'KT'");
    assert_eq!([first("GPTEST0004"), first("GPTEST0005")], [uip, aip]);
    assert_eq!(first("GPTEST0001"), uip);
    stocked(&ts, old, "GPTEST9003", aip);
    assert_eq!(first("GPTEST0001"), aip, "거래처가 먼저예요");

    let put_text = "INSERT INTO model_texts(key, text, model_id, at) VALUES ('아이폰17프로256실버', ?1, ?2, 1)";
    ts.write(|tx| tx.execute(put_text, rusqlite::params![CALLED, uip])).unwrap();
    let known = memory(&ts);
    let v = ok(&name_unit(&ts, &office, "GPTEST0001", aip, false));
    let ids = ["GPTEST0001", "GPTEST0002", "GPTEST0003"].map(|n| unit_id(&ts, n));
    assert_eq!([&v["model_id"], &v["applied_unit_ids"]], [&json!(aip), &json!(ids)]);
    assert_eq!(v["saved_keys"], json!([]));
    assert_eq!(model_of(&ts, "GPTEST0004"), None, "다른 거래처의 묶음이에요");
    assert_eq!(memory(&ts), known);
    // 바코드는 그 폰의 것이라 지금처럼 기억해요
    let v = ok(&name_unit(&ts, &office, "GPTEST0003", uip, false));
    assert_eq!(v["saved_keys"], json!([{"kind": "gtin", "key": GTIN}]));
}
