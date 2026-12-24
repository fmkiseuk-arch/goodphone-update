//! 계획 2A Task 2: 확인 표시와 묶음 상태(2단계 설계 3-1, 11-4). 확인 전에 판 폰도 개통실의 [확인]을 거쳐요.

use goodphone_server::testkit::{body, seed, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

/// 출고가가 있는 갤럭시 A17(바코드 `8800000000015`).
fn seed_a17(ts: &TestServer) -> i64 {
    let model_id = seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::model_key(ts, "gtin", "8800000000015", model_id);
    ts.write(|tx| {
        tx.execute(
            "UPDATE model_names SET release_price = 319000 WHERE model_name = 'SM-A175N_128G'",
            [],
        )
    })
    .unwrap();
    model_id
}

/// 바코드가 있는 갤럭시 한 대.
fn g(number: &str) -> Value {
    let mut unit = body::unit_auto(number);
    unit["gtin"] = json!("8800000000015");
    unit
}

/// 그 번호의 마지막 폰 (unit_id, 상태, confirmed_at, state_at, 입고가).
fn unit(ts: &TestServer, number: &str) -> (i64, String, Option<i64>, Option<i64>, Option<i64>) {
    ts.read(|c| {
        c.query_row(
            "SELECT unit_id, state, confirmed_at, state_at, cost FROM units WHERE number = ?1
             ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap()
    })
}

fn batch_state(ts: &TestServer, batch_id: &str) -> String {
    ts.read(|c| {
        c.query_row(
            "SELECT state FROM batches WHERE batch_id = ?1",
            [batch_id],
            |r| r.get(0),
        )
        .unwrap()
    })
}

fn confirm(ts: &TestServer, batch_id: &str) -> Resp {
    ts.pc_office("박시험")
        .post(&format!("/pc/api/batches/{batch_id}/confirm"), &json!({}))
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!(r.status, status, "{}", r.code());
    assert_eq!(r.code(), code);
}

#[test]
fn sold_before_confirm_keeps_batch_pending() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    seed::mark_out(&ts, "0000001", "sale", false);
    seed::mark_out(&ts, "0000002", "sale", false);
    // 화살표가 묶음 상태를 다시 셀 때도 확인 대기예요.
    ts.write(|tx| goodphone_server::intake::arrows::recompute_batch_state(tx, &id))
        .unwrap();
    let r = ts.pc_office("박시험").get(&format!("/pc/api/batches/{id}"));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["state"], "pending");
    assert_eq!(v["marks"]["sold_unconfirmed"], 2);
}

#[test]
fn confirm_with_only_sold_units_stamps_them_and_fills_cost() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    seed::mark_out(&ts, "0000001", "sale", false);
    seed::mark_out(&ts, "0000002", "sale", false);
    let r = confirm(&ts, &id);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        r.json(),
        json!({"state": "confirmed", "stock_count": 0, "sold_count": 2, "cost_wait_count": 0})
    );
    let now = ts.state.clock.now_ms();
    for number in ["0000001", "0000002"] {
        let (_, state, confirmed_at, _, cost) = unit(&ts, number);
        assert_eq!(state, "out");
        assert_eq!(confirmed_at, Some(now));
        assert_eq!(cost, Some(319_000));
    }
    assert_eq!(batch_state(&ts, &id), "confirmed");
}

#[test]
fn confirm_blocks_on_sold_unit_without_model() {
    let ts = TestServer::start();
    let id = ts.app_batch("김시험", "0420", vec![body::unit_auto("0000001")]);
    seed::mark_out(&ts, "0000001", "sale", false);
    let r = confirm(&ts, &id);
    assert_err(&r, 409, "confirm_blocked");
    let blockers = r.json()["error"]["blockers"].clone();
    assert!(
        blockers
            .as_array()
            .unwrap()
            .iter()
            .any(|b| b == "model_missing"),
        "{blockers}"
    );
    assert_eq!(unit(&ts, "0000001").2, None);
}

/// 점검 STOCK-1: [확인]을 막는 확인 전에 팔린 폰도 목록 표시('새 모델'·'통신사 모름')에 세요(막힘과 표시가 같게).
/// 확인이 끝난 나간 폰은 세지 않아요.
#[test]
fn marks_count_sold_unconfirmed_units_that_block_confirm() {
    let ts = TestServer::start();
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![body::unit_auto("0000001"), body::unit_auto("0000002")],
    );
    ts.write(|tx| tx.execute("UPDATE units SET carrier = 'unknown'", []))
        .unwrap();
    seed::mark_out(&ts, "0000001", "sale", false);
    seed::mark_out(&ts, "0000002", "sale", true);
    let r = ts.pc_office("박시험").get(&format!("/pc/api/batches/{id}"));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(
        v["confirm_blockers"],
        json!(["model_missing", "carrier_unknown"])
    );
    assert_eq!(v["marks"]["new_model"], 1, "{}", v["marks"]);
    assert_eq!(v["marks"]["carrier_unknown"], 1, "{}", v["marks"]);
}

/// 점검 MSEAMSRV-2: 손으로 친 번호의 폰을 [확인] 전에 팔아도 확인 대기 목록의 '손입력' 표시에 그대로 세요
/// (새 모델·통신사 모름과 같게). 확인이 끝난 나간 폰은 세지 않아요.
#[test]
fn manual_mark_counts_sold_unconfirmed_unit() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![
            g("0000001"),
            body::unit_manual("TESTSN0001"),
            body::unit_manual("TESTSN0002"),
        ],
    );
    seed::mark_out(&ts, "TESTSN0001", "sale", false);
    seed::mark_out(&ts, "TESTSN0002", "sale", true);
    let list = ts.pc_office("박시험").get("/pc/api/batches?state=pending");
    assert_eq!(list.status, 200);
    let list = list.json();
    let row = list["batches"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["batch_id"] == id.as_str())
        .cloned()
        .unwrap();
    assert_eq!(row["marks"]["manual"], 1, "{}", row["marks"]);
}

/// 점검 STOCK-1: 확인 전에 팔린 이름 없는 폰도 그 자리에서 이름을 붙일 수 있어야 [확인]이 풀려요(판매는 그대로).
/// 확인이 끝난 나간 폰은 여전히 이름을 못 바꿔요.
#[test]
fn sold_unconfirmed_unit_can_be_named_then_confirmed() {
    let ts = TestServer::start();
    let model_id = seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![body::unit_auto("0000001")]);
    seed::mark_out(&ts, "0000001", "sale", false);
    let sold = unit(&ts, "0000001").0;
    let office = ts.pc_office("박시험");
    let path = format!("/pc/api/units/{sold}/model");
    let r = office.post(&path, &json!({"model_id": model_id, "rebind": false}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["applied_unit_ids"], json!([sold]));
    let r = confirm(&ts, &id);
    assert_eq!(r.status, 200, "{}", r.code());
    let (_, state, confirmed_at, _, _) = unit(&ts, "0000001");
    assert_eq!(state, "out");
    assert!(confirmed_at.is_some());
    assert_eq!(batch_state(&ts, &id), "confirmed");
    let r = office.post(&path, &json!({"model_id": model_id, "rebind": false}));
    assert_err(&r, 409, "bad_state");
}

/// 점검 STOCK-1: 같은 바코드의 다른 폰에 이름을 붙이면 확인 전에 팔린 폰에도 같이 붙어요. 확인이 끝난 나간 폰은 빼요.
#[test]
fn naming_reaches_sold_unconfirmed_sibling() {
    let ts = TestServer::start();
    let model_id = seed::model(&ts, "SM-A175N_128G", "그레이", Some("128GB"), None);
    ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), g("0000002"), g("0000003")],
    );
    seed::mark_out(&ts, "0000001", "sale", false);
    seed::mark_out(&ts, "0000003", "sale", true);
    let (sold, pending, done) = (
        unit(&ts, "0000001").0,
        unit(&ts, "0000002").0,
        unit(&ts, "0000003").0,
    );
    let r = ts.pc_office("박시험").post(
        &format!("/pc/api/units/{pending}/model"),
        &json!({"model_id": model_id, "rebind": false}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["applied_unit_ids"], json!([sold, pending]));
    let model_of = |unit_id: i64| -> Option<i64> {
        ts.read(|c| {
            c.query_row(
                "SELECT model_id FROM units WHERE unit_id = ?1",
                [unit_id],
                |r| r.get(0),
            )
            .unwrap()
        })
    };
    assert_eq!(model_of(sold), Some(model_id));
    assert_eq!(model_of(done), None);
}

/// 점검 STOCK-1: [통신사 넣기]는 확인 전에 팔린 폰의 '모름'도 채워요(확인이 끝난 나간 폰은 그대로).
#[test]
fn bulk_carrier_reaches_sold_unconfirmed_unit() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), g("0000002"), g("0000003")],
    );
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET carrier = 'unknown' WHERE number IN ('0000001', '0000003')",
            [],
        )
    })
    .unwrap();
    seed::mark_out(&ts, "0000001", "sale", false);
    seed::mark_out(&ts, "0000003", "sale", true);
    let r = confirm(&ts, &id);
    assert_err(&r, 409, "confirm_blocked");
    assert_eq!(r.json()["error"]["blockers"], json!(["carrier_unknown"]));
    let office = ts.pc_office("박시험");
    let r = office.post(
        &format!("/pc/api/batches/{id}/carrier"),
        &json!({"carrier": "KT", "only_unknown": true}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json(), json!({"updated": 1}));
    let carrier_of = |number: &str| -> String {
        ts.read(|c| {
            c.query_row(
                "SELECT carrier FROM units WHERE number = ?1",
                [number],
                |r| r.get(0),
            )
            .unwrap()
        })
    };
    assert_eq!(carrier_of("0000001"), "KT");
    assert_eq!(carrier_of("0000003"), "unknown");
    let r = confirm(&ts, &id);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(unit(&ts, "0000001").1, "out");
    assert_eq!(batch_state(&ts, &id), "confirmed");
}

#[test]
fn reject_refuses_when_sold_unconfirmed() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    seed::mark_out(&ts, "0000001", "sale", false);
    let office = ts.pc_office("박시험");
    let r = office.post(
        &format!("/pc/api/batches/{id}/reject"),
        &json!({"reason": "다른 매장 박스"}),
    );
    assert_err(&r, 409, "bad_state");
    let msg = r.json()["error"]["message"].as_str().unwrap().to_string();
    assert!(msg.contains("판매(개통)된 폰이 1대"), "{msg}");
    assert_eq!(unit(&ts, "0000001").1, "out");
    assert_eq!(unit(&ts, "0000002").1, "pending");
    assert_eq!(batch_state(&ts, &id), "pending");
}

/// 최종 검토 Important 2: 설계 3-1은 묶음 [반려]와 '그 폰'의 [빼기]만 막아요. 같은 묶음의 다른 확인 대기 폰은
/// 잘못 들어왔으면 뺄 수 있어야 해요(안 그러면 틀린 폰을 재고로 확인하거나 판매를 취소해야 해요).
#[test]
fn remove_other_pending_allowed_when_sold_unconfirmed() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    seed::mark_out(&ts, "0000001", "sale", false);
    let office = ts.pc_office("박시험");
    let other = unit(&ts, "0000002").0;
    let r = office.post(
        &format!("/pc/api/units/{other}/remove"),
        &json!({"reason": "번호를 잘못 찍음"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(unit(&ts, "0000002").1, "rejected");
    assert_eq!(unit(&ts, "0000001").1, "out");
    // 판매된 폰이 확인 전이라 묶음은 그대로 확인 대기예요.
    assert_eq!(batch_state(&ts, &id), "pending");
}

#[test]
fn undo_confirm_reverts_only_untouched_stock() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), g("0000002"), g("0000003")],
    );
    assert_eq!(confirm(&ts, &id).status, 200);
    seed::touch_action(&ts, "0000002", "00000000-0000-4000-8000-0000000000b2");
    seed::mark_out(&ts, "0000003", "sale", true);
    ts.advance(Duration::from_secs(60));
    let r = ts.pc_admin().post(
        &format!("/pc/api/batches/{id}/undo-confirm"),
        &json!({"reason": "잘못 확인"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["kept"], 2);
    assert_eq!(v["state"], "pending");
    let now = ts.state.clock.now_ms();
    let (_, state, confirmed_at, state_at, _) = unit(&ts, "0000001");
    assert_eq!(
        (state.as_str(), confirmed_at, state_at),
        ("pending", None, Some(now))
    );
    let (_, state, confirmed_at, _, _) = unit(&ts, "0000002");
    assert_eq!(state, "stock");
    assert!(confirmed_at.is_some());
    assert_eq!(unit(&ts, "0000003").1, "out");
    assert_eq!(batch_state(&ts, &id), "pending");
}

#[test]
fn undo_confirm_with_nothing_to_revert_is_bad_state() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    assert_eq!(confirm(&ts, &id).status, 200);
    seed::touch_action(&ts, "0000001", "00000000-0000-4000-8000-0000000000b1");
    seed::touch_action(&ts, "0000002", "00000000-0000-4000-8000-0000000000b2");
    let r = ts.pc_admin().post(
        &format!("/pc/api/batches/{id}/undo-confirm"),
        &json!({"reason": "잘못 확인"}),
    );
    assert_err(&r, 409, "bad_state");
    let msg = r.json()["error"]["message"].as_str().unwrap().to_string();
    assert!(msg.contains("돌릴 폰이 없어요"), "{msg}");
    assert_eq!(unit(&ts, "0000001").1, "stock");
    assert_eq!(batch_state(&ts, &id), "confirmed");
}

#[test]
fn arrows_set_state_at() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    ts.advance(Duration::from_secs(600));
    let other = unit(&ts, "0000002").0;
    let r = ts.pc_office("박시험").post(
        &format!("/pc/api/units/{other}/remove"),
        &json!({"reason": "다른 매장 박스"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let removed_at = ts.state.clock.now_ms();
    ts.advance(Duration::from_secs(600));
    assert_eq!(confirm(&ts, &id).status, 200);
    let confirmed_at = ts.state.clock.now_ms();
    assert_eq!(unit(&ts, "0000001").3, Some(confirmed_at));
    assert_eq!(unit(&ts, "0000002").3, Some(removed_at));
}
