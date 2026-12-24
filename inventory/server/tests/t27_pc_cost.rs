//! PC 원가 대기 시험(약속 2-12, 설계 7장): 묶음·모델별 무리, 골라서 넣기(값 있음·재고 아님은 건너뜀, 틀린
//! 번호 목록은 아무것도 안 바꿈), 붙여넣기의 미리 보기와 넣기, 엑셀에서 붙여 넣은 글. 시험 값은 모두 지어낸
//! 것이에요.

use goodphone_server::pc::view::pc_model;
use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use serde_json::{json, Value};

/// 원가 대기 거래처(`cost_rule = 'cost_wait'`)를 넣고 그 번호를 돌려줘요.
fn wait_supplier(ts: &TestServer) -> i64 {
    let id = seed::supplier(ts, "원가대기거래처", None);
    ts.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET cost_rule = 'cost_wait' WHERE supplier_id = ?1",
            [id],
        )
    })
    .unwrap();
    id
}

/// 묶음(폰 상태 `state`)을 넣고 거래처를 붙여요.
fn batch(
    ts: &TestServer,
    state: &str,
    supplier: i64,
    units: &[(&str, &str, Option<i64>)],
    in_date: &str,
) -> String {
    let b = seed::batch(ts, "창동", state, units, in_date);
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
            rusqlite::params![b, supplier],
        )
    })
    .unwrap();
    b
}

fn sql(ts: &TestServer, q: &str) {
    ts.write(|tx| tx.execute(q, [])).unwrap();
}

fn unit_id(ts: &TestServer, number: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE number = ?1",
            [number],
            |r| r.get(0),
        )
        .unwrap()
    })
}

fn cost_of(ts: &TestServer, number: &str) -> (Option<i64>, i64) {
    ts.read(|c| {
        c.query_row(
            "SELECT cost, cost_auto FROM units WHERE number = ?1",
            [number],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    })
}

fn datas(ts: &TestServer, kind: &str) -> Vec<Value> {
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT data FROM events WHERE kind = ?1 ORDER BY event_id")
            .unwrap();
        st.query_map([kind], |r| r.get::<_, String>(0))
            .unwrap()
            .map(|r| serde_json::from_str(&r.unwrap()).unwrap())
            .collect()
    })
}

fn model_of(ts: &TestServer, model_id: i64) -> Value {
    ts.read(|c| pc_model(c, model_id).unwrap().unwrap())
}

fn models(ts: &TestServer) -> (i64, i64) {
    let m = seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let n = seed::model(ts, "UIP17-256-NP", "화이트", Some("256GB"), None);
    (m, n)
}

fn paste(h: &Http, text: &str, apply: bool) -> Resp {
    h.post(
        "/pc/api/cost-wait/paste",
        &json!({"text": text, "apply": apply}),
    )
}

#[test]
fn cost_wait_groups_shape() {
    let ts = TestServer::start();
    let (m, n) = models(&ts);
    let wait = wait_supplier(&ts);
    let a = batch(
        &ts,
        "stock",
        wait,
        &[
            ("samsung", "0000001", Some(m)),
            ("apple", "TESTSN0001", Some(n)),
            ("samsung", "0000002", Some(m)),
        ],
        "2026-12-04",
    );
    let t = seed::test_batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000003", Some(m))],
        "2026-12-04",
    );
    sql(
        &ts,
        &format!("UPDATE batches SET supplier_id = {wait} WHERE batch_id = '{t}'"),
    );
    // 2단계 원가 대기 = 원가 없음 + 반려 아님: 반려 폰만 빠져요.
    batch(
        &ts,
        "rejected",
        wait,
        &[("samsung", "0000004", Some(m))],
        "2026-12-04",
    );
    let h = ts.pc_office("박시험");
    let r = h.get("/pc/api/cost-wait");
    assert_eq!(r.status, 200);
    let unit = |number: &str, brand: &str| {
        json!({"unit_id": unit_id(&ts, number), "brand": brand, "number": number,
               "carrier": "unknown"})
    };
    let supplier = json!({"supplier_id": wait, "name": "원가대기거래처"});
    assert_eq!(
        r.json(),
        json!({"total": 3, "groups": [
            {"supplier": supplier, "in_date": "2026-12-04", "batch_id": a,
             "model": model_of(&ts, m),
             "units": [unit("0000001", "samsung"), unit("0000002", "samsung")]},
            {"supplier": supplier, "in_date": "2026-12-04", "batch_id": a,
             "model": model_of(&ts, n),
             "units": [unit("TESTSN0001", "apple")]},
        ]})
    );
    assert_eq!(ts.pc().get("/pc/api/cost-wait").status, 401);
}

#[test]
fn cost_wait_groups_order() {
    let ts = TestServer::start();
    let (m, _) = models(&ts);
    let wait = wait_supplier(&ts);
    let other = seed::supplier(&ts, "가나거래처", None);
    let late = batch(
        &ts,
        "stock",
        wait,
        &[("samsung", "0000001", Some(m))],
        "2026-12-04",
    );
    let first = batch(
        &ts,
        "stock",
        wait,
        &[("samsung", "0000002", Some(m))],
        "2026-12-03",
    );
    let by_name = batch(
        &ts,
        "stock",
        other,
        &[("samsung", "0000003", Some(m))],
        "2026-12-04",
    );
    let no_supplier = seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000004", Some(m))],
        "2026-12-04",
    );
    let v = ts.pc_office("박시험").get("/pc/api/cost-wait").json();
    let order: Vec<&str> = v["groups"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["batch_id"].as_str().unwrap())
        .collect();
    // 날짜 → 거래처 이름(`가나거래처` < `원가대기거래처`, 없으면 맨 뒤) 차례예요.
    assert_eq!(
        order,
        [
            first.as_str(),
            by_name.as_str(),
            late.as_str(),
            no_supplier.as_str()
        ]
    );
    assert_eq!(v["groups"][3]["supplier"], Value::Null);
    assert_eq!(v["total"], 4);
}

#[test]
fn apply_skips_and_refuses() {
    let ts = TestServer::start();
    let (m, _) = models(&ts);
    let wait = wait_supplier(&ts);
    batch(
        &ts,
        "stock",
        wait,
        &[
            ("samsung", "0000001", Some(m)),
            ("samsung", "0000002", Some(m)),
            ("samsung", "0000003", Some(m)),
            ("samsung", "0000005", Some(m)),
        ],
        "2026-12-04",
    );
    // 2단계 원가 대기 = 원가 없음 + 반려 아님: 반려 폰만 빠져요.
    batch(
        &ts,
        "rejected",
        wait,
        &[("samsung", "0000004", Some(m))],
        "2026-12-04",
    );
    sql(&ts, "UPDATE units SET cost = 5000 WHERE number = '0000003'");
    let [a, b, c, d, e] =
        ["0000001", "0000002", "0000003", "0000004", "0000005"].map(|n| unit_id(&ts, n));
    let h = ts.pc_office("박시험");
    let r = h.post(
        "/pc/api/cost-wait/apply",
        &json!({"unit_ids": [a, b, c, d], "cost": 300000}),
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json(),
        json!({"updated": 2, "skipped": [{"unit_id": c, "why": "has_value"},
                                         {"unit_id": d, "why": "not_stock"}]})
    );
    assert_eq!(cost_of(&ts, "0000001"), (Some(300_000), 0));
    assert_eq!(cost_of(&ts, "0000002"), (Some(300_000), 0));
    assert_eq!(cost_of(&ts, "0000003"), (Some(5000), 0));
    assert_eq!(cost_of(&ts, "0000004"), (None, 0));
    assert_eq!(
        datas(&ts, "cost_set"),
        vec![
            json!({"before": null, "after": 300000, "auto": false}),
            json!({"before": null, "after": 300000, "auto": false}),
        ]
    );
    let many: Vec<i64> = (1..=501).collect();
    for ids in [
        json!([]),
        json!(many),
        json!([e, 999_999_999]),
        json!(["1"]),
        json!(null),
    ] {
        let r = h.post(
            "/pc/api/cost-wait/apply",
            &json!({"unit_ids": ids, "cost": 300000}),
        );
        assert_eq!(r.status, 400, "{ids}");
        assert_eq!(r.json()["error"]["field"], "unit_ids", "{ids}");
    }
    let r = h.post(
        "/pc/api/cost-wait/apply",
        &json!({"unit_ids": [e], "cost": 1.5}),
    );
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "cost");
    assert_eq!(cost_of(&ts, "0000005"), (None, 0));
    assert_eq!(datas(&ts, "cost_set").len(), 2);
}

/// 최종 점검 RACE-2: [원가 대기]나 묶음을 열어 둔 사이 동료가 모델을 고친 폰에는 앞 모델의 입고가를 넣지 않아요. 화면이 보낸
/// `model_id`와 지금 모델이 다르면 건너뛰어요(`changed`). 안 보내면(열려 있던 예전 화면) 예전처럼 넣어요.
#[test]
fn apply_skips_units_whose_model_changed() {
    let ts = TestServer::start();
    let (x, y) = models(&ts);
    let wait = wait_supplier(&ts);
    batch(
        &ts,
        "stock",
        wait,
        &[
            ("samsung", "0000001", Some(x)),
            ("samsung", "0000002", Some(x)),
            ("samsung", "0000003", Some(x)),
            ("samsung", "0000004", None),
            ("samsung", "0000005", Some(x)),
        ],
        "2026-12-04",
    );
    sql(&ts, "UPDATE units SET cost = 5000 WHERE number = '0000003'");
    let [a, b, c, d, e] =
        ["0000001", "0000002", "0000003", "0000004", "0000005"].map(|n| unit_id(&ts, n));
    // 동료가 두 대를 다른 모델로 고쳤어요.
    sql(
        &ts,
        &format!("UPDATE units SET model_id = {y} WHERE number IN ('0000002', '0000003')"),
    );
    let h = ts.pc_office("박시험");
    let apply = |ids: Value, model: Value| {
        h.post(
            "/pc/api/cost-wait/apply",
            &json!({"unit_ids": ids, "cost": 300000, "model_id": model}),
        )
    };
    let r = apply(json!([a, b, c]), json!(x));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        r.json(),
        json!({"updated": 1, "skipped": [{"unit_id": b, "why": "changed"},
                                         {"unit_id": c, "why": "has_value"}]})
    );
    assert_eq!(cost_of(&ts, "0000001"), (Some(300_000), 0));
    assert_eq!(cost_of(&ts, "0000002"), (None, 0));
    assert_eq!(cost_of(&ts, "0000003"), (Some(5000), 0));
    // 모델이 없는 무리(`null`): 그 사이 모델이 붙은 폰은 건너뛰어요. 모델을 보냈는데 모델이 없는 폰도 달라요.
    let r = apply(json!([d, e]), json!(x));
    assert_eq!(
        r.json(),
        json!({"updated": 1, "skipped": [{"unit_id": d, "why": "changed"}]})
    );
    sql(&ts, "UPDATE units SET cost = NULL WHERE number = '0000005'");
    let r = apply(json!([d, e]), json!(null));
    assert_eq!(
        r.json(),
        json!({"updated": 1, "skipped": [{"unit_id": e, "why": "changed"}]})
    );
    for bad in [json!("1"), json!(1.5), json!(true)] {
        let r = apply(json!([b]), bad.clone());
        assert_eq!(r.status, 400, "{bad}");
        assert_eq!(r.json()["error"]["field"], "model_id", "{bad}");
    }
    let r = h.post(
        "/pc/api/cost-wait/apply",
        &json!({"unit_ids": [b, e], "cost": 300000}),
    );
    assert_eq!(r.json(), json!({"updated": 2, "skipped": []}));
}

/// 화면 U3 묶음 보기의 모델별 [넣기]는 확인 전 묶음의 빈 칸도 이 주소로 채워요(원가 대기 = 원가 없음 + 반려 아님).
#[test]
fn apply_fills_pending_batch() {
    let ts = TestServer::start();
    let (m, _) = models(&ts);
    let wait = wait_supplier(&ts);
    batch(
        &ts,
        "pending",
        wait,
        &[
            ("samsung", "0000001", Some(m)),
            ("samsung", "0000002", Some(m)),
        ],
        "2026-12-04",
    );
    sql(
        &ts,
        "UPDATE units SET cost = 290000 WHERE number = '0000001'",
    );
    let [a, b] = ["0000001", "0000002"].map(|n| unit_id(&ts, n));
    let r = ts.pc_office("박시험").post(
        "/pc/api/cost-wait/apply",
        &json!({"unit_ids": [a, b], "cost": 300000}),
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json(),
        json!({"updated": 1, "skipped": [{"unit_id": a, "why": "has_value"}]})
    );
    assert_eq!(cost_of(&ts, "0000001"), (Some(290_000), 0));
    assert_eq!(cost_of(&ts, "0000002"), (Some(300_000), 0));
}

#[test]
fn paste_preview_then_apply() {
    let ts = TestServer::start();
    let (m, n) = models(&ts);
    let wait = wait_supplier(&ts);
    batch(
        &ts,
        "stock",
        wait,
        &[
            ("samsung", "0000001", Some(m)),
            ("apple", "TESTSN0001", Some(n)),
        ],
        "2026-12-04",
    );
    // 반려된 폰에만 있는 번호는 `not_found`예요(2단계: 확인 대기 폰은 원가를 받아요).
    batch(
        &ts,
        "rejected",
        wait,
        &[("samsung", "9999999", Some(m))],
        "2026-12-04",
    );
    sql(
        &ts,
        "UPDATE units SET cost = 1150000 WHERE number = 'TESTSN0001'",
    );
    // 맞은 줄에는 그 폰 모델의 출고가도 와요(화면이 [넣기] 전에 너무 다른 값을 물어요, 점검 SRVREST-4).
    sql(
        &ts,
        "UPDATE model_names SET release_price = 1000000 WHERE model_name = 'SM-A175N_128G'",
    );
    let (u1, u2) = (unit_id(&ts, "0000001"), unit_id(&ts, "TESTSN0001"));
    let text = "0000001\t300000\nTESTSN0001\t1200000\n9999999\t100";
    let h = ts.pc_office("박시험");
    let r = paste(&h, text, false);
    assert_eq!(r.status, 200);
    let want = |applied: bool| {
        json!({"applied": applied,
               "matched": [{"unit_id": u1, "number": "0000001", "cost": 300000, "release_price": 1000000}],
               "has_value": [{"unit_id": u2, "number": "TESTSN0001", "cost": 1150000}],
               "not_found": ["9999999"],
               "bad_lines": []})
    };
    assert_eq!(r.json(), want(false));
    assert_eq!(cost_of(&ts, "0000001"), (None, 0));
    assert!(datas(&ts, "cost_set").is_empty());
    let r = paste(&h, text, true);
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), want(true));
    assert_eq!(cost_of(&ts, "0000001"), (Some(300_000), 0));
    assert_eq!(cost_of(&ts, "TESTSN0001"), (Some(1_150_000), 0));
    assert_eq!(cost_of(&ts, "9999999"), (None, 0));
    assert_eq!(
        datas(&ts, "cost_set"),
        vec![json!({"before": null, "after": 300000, "auto": false})]
    );
}

#[test]
fn excel_paste_variants_never_500() {
    let ts = TestServer::start();
    let (m, n) = models(&ts);
    let wait = wait_supplier(&ts);
    batch(
        &ts,
        "stock",
        wait,
        &[
            ("samsung", "0000002", Some(m)),
            ("samsung", "0000003", Some(m)),
            ("apple", "TESTSN0002", Some(n)),
            ("samsung", "0000004", Some(m)),
            ("samsung", "0000009", Some(m)),
        ],
        "2026-12-04",
    );
    let long = format!("0000008\t{}", "1".repeat(292));
    assert_eq!(long.chars().count(), 300);
    let text = [
        "일련번호\t입고가",
        "0000002\t₩1,200,000",
        "",
        "0000003   250000",
        "testsn0002\t5000",
        "0000-004\t1000",
        "0000005\t1\t2",
        "0000006\tabc",
        "0000002\t9",
        long.as_str(),
        "0000007\t100000001",
        "0000009\t￦ 1,200,000원",
    ]
    .join("\r\n");
    let h = ts.pc_office("박시험");
    let r = paste(&h, &text, false);
    assert_eq!(r.status, 200);
    let v = r.json();
    let matched: Vec<(String, i64)> = v["matched"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| {
            (
                x["number"].as_str().unwrap().to_string(),
                x["cost"].as_i64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        matched,
        [
            ("0000002".to_string(), 1_200_000),
            ("0000003".to_string(), 250_000),
            ("TESTSN0002".to_string(), 5000),
            ("0000004".to_string(), 1000),
            ("0000009".to_string(), 1_200_000),
        ]
    );
    // 출고가를 모르는 모델이면 `release_price`는 null이에요(칸은 늘 있어요).
    assert_eq!(v["matched"][0].get("release_price"), Some(&json!(null)));
    assert_eq!(
        v["bad_lines"],
        json!([{"line": 7, "why": "번호와 입고가 두 칸이 아니에요"},
               {"line": 8, "why": "입고가가 숫자가 아니에요"},
               {"line": 9, "why": "같은 번호가 또 있어요"},
               {"line": 10, "why": "줄이 너무 길어요"},
               {"line": 11, "why": "입고가가 너무 커요"}])
    );
    assert_eq!(v["has_value"], json!([]));
    assert_eq!(v["not_found"], json!([]));
    ts.state.mode.set_moving(true);
    assert_eq!(paste(&h, &text, false).status, 200);
    let r = paste(&h, &text, true);
    assert_eq!(r.status, 503);
    assert_eq!(cost_of(&ts, "0000002"), (None, 0));
    ts.state.mode.set_moving(false);
    assert_eq!(paste(&h, &text, true).json()["applied"], true);
    assert_eq!(cost_of(&ts, "0000002"), (Some(1_200_000), 0));
}

#[test]
fn paste_line_limits() {
    let ts = TestServer::start();
    let h = ts.pc_office("박시험");
    let lines = vec!["0000001\t1"; 501].join("\n");
    let r = paste(&h, &lines, false);
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "text");
    // 몇 줄까지인지와 지금 몇 줄인지를 말해요(최종 점검 TEXT-3).
    assert_eq!(
        r.json()["error"]["message"],
        "한 번에 500줄까지예요(지금 501줄). 나눠서 넣어 주세요"
    );
    // 빈 줄은 세지 않아요.
    let ok = format!("{}\n\n\n", vec!["0000001\t1"; 500].join("\n"));
    assert_eq!(paste(&h, &ok, false).status, 200);
    let r = h.post("/pc/api/cost-wait/paste", &json!({"text": 5}));
    assert_eq!(r.json()["error"]["field"], "text");
    let r = paste(&h, "번호\t입고가\n0000001\n-\t100", false);
    assert_eq!(
        r.json()["bad_lines"],
        json!([{"line": 2, "why": "번호와 입고가 두 칸이 아니에요"},
               {"line": 3, "why": "번호가 맞지 않아요"}])
    );
}
