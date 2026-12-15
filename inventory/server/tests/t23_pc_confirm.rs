//! PC [확인]·[반려]·[빼기]·통신사 한꺼번에 시험(약속 2-7, 2-10): 확인이 `pending`을 `stock`으로 옮기고 출고가를
//! 입고가로 채움, 원가 대기와 이미 있는 입고가, 검사 차례, 두 사람이 같이 눌러도 한 번만, 사유가 꼭 있어야
//! 하는 반려·빼기, 통신사 채우기. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::ids;
use goodphone_server::testkit::{body, seed, Resp, TestServer};
use rusqlite::params;
use serde_json::{json, Value};
use std::sync::Barrier;

/// 모델 표의 갤럭시 A17 그레이(출고가 319000)와 그 바코드.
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

fn sql(ts: &TestServer, q: &str) {
    ts.write(|tx| tx.execute(q, [])).unwrap();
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

/// 그 폰의 (상태, 입고가, cost_auto).
fn unit_cost(ts: &TestServer, number: &str) -> (String, Option<i64>, i64) {
    ts.read(|c| {
        c.query_row(
            "SELECT state, cost, cost_auto FROM units WHERE number = ?1
             ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    })
}

fn confirm(ts: &TestServer, who: &str, batch_id: &str) -> Resp {
    ts.pc_office(who)
        .post(&format!("/pc/api/batches/{batch_id}/confirm"), &json!({}))
}

#[test]
fn confirm_moves_pending_to_stock_and_fills_release_price() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let r = confirm(&ts, "박시험", &id);
    assert_eq!(r.status, 200);
    // 판 2에서 답에 `sold_count`를 더했어요(계획 2A Task 2).
    assert_eq!(
        r.json(),
        json!({"state": "confirmed", "stock_count": 2, "sold_count": 0, "cost_wait_count": 0})
    );
    for number in ["0000001", "0000002"] {
        assert_eq!(
            unit_cost(&ts, number),
            ("stock".to_string(), Some(319_000), 1)
        );
        let unit = unit_id(&ts, number);
        let confirmed = count(
            &ts,
            &format!(
                "SELECT COUNT(*) FROM events WHERE kind = 'batch_confirmed' AND unit_id = {unit}"
            ),
        );
        assert_eq!(confirmed, 1);
        let (data, display): (String, String) = ts.read(|c| {
            c.query_row(
                "SELECT data, actor_display FROM events WHERE kind = 'cost_set' AND unit_id = ?1",
                [unit],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        });
        let data: Value = serde_json::from_str(&data).unwrap();
        assert_eq!(data, json!({"before": null, "after": 319000, "auto": true}));
        assert_eq!(display, "사무실(왕) 박시험");
    }
    let by: String = ts.read(|c| {
        c.query_row(
            "SELECT confirmed_by FROM batches WHERE batch_id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(by, "사무실(왕) 박시험");
}

#[test]
fn confirm_leaves_cost_wait_and_kept_costs() {
    let ts = TestServer::start();
    seed_a17(&ts);
    sql(
        &ts,
        "UPDATE suppliers SET cost_rule = 'cost_wait' WHERE name = '시험거래처'",
    );
    let a = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let r = confirm(&ts, "박시험", &a);
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["cost_wait_count"], 2);
    assert_eq!(unit_cost(&ts, "0000001"), ("stock".to_string(), None, 0));
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM events WHERE kind = 'cost_set'"),
        0
    );

    sql(
        &ts,
        "UPDATE suppliers SET cost_rule = 'release_price' WHERE name = '시험거래처'",
    );
    let b = ts.app_batch("이시험", "1357", vec![g("0000003"), g("0000004")]);
    sql(
        &ts,
        "UPDATE units SET cost = 5000, cost_auto = 0 WHERE number = '0000003'",
    );
    let r = confirm(&ts, "박시험", &b);
    assert_eq!(
        r.json(),
        json!({"state": "confirmed", "stock_count": 2, "sold_count": 0, "cost_wait_count": 0})
    );
    assert_eq!(
        unit_cost(&ts, "0000003"),
        ("stock".to_string(), Some(5000), 0)
    );
    assert_eq!(
        unit_cost(&ts, "0000004"),
        ("stock".to_string(), Some(319_000), 1)
    );
    let kept = unit_id(&ts, "0000003");
    assert_eq!(
        count(
            &ts,
            &format!("SELECT COUNT(*) FROM events WHERE kind = 'cost_set' AND unit_id = {kept}")
        ),
        0
    );
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM events WHERE kind = 'cost_set'"),
        1
    );
}

#[test]
fn confirm_check_order() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let r = confirm(&ts, "박시험", &ids::new_uuid_v4());
    assert_eq!(r.status, 404);
    assert_eq!(r.code(), "not_found");

    let own = ts.app_batch("박시험", "735190", vec![body::unit_manual("TESTSN0009")]);
    let r = confirm(&ts, "박시험", &own);
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "own_batch");

    let done = ts.app_batch("김시험", "0420", vec![g("0000001")]);
    assert_eq!(confirm(&ts, "박시험", &done).status, 200);
    let r = confirm(&ts, "박시험", &done);
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");

    let blocked = ts.app_batch(
        "이시험",
        "1357",
        vec![g("0000002"), body::unit_manual("TESTSN0001")],
    );
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = NULL WHERE batch_id = ?1",
            [&blocked],
        )?;
        tx.execute(
            "UPDATE units SET carrier = 'unknown' WHERE number = '0000002'",
            [],
        )
    })
    .unwrap();
    let events_before = count(&ts, "SELECT COUNT(*) FROM events");
    let r = confirm(&ts, "박시험", &blocked);
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "confirm_blocked");
    assert_eq!(
        r.json()["error"]["blockers"],
        json!(["supplier_missing", "model_missing", "carrier_unknown"])
    );
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM events"), events_before);
    let pending: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM units WHERE batch_id = ?1 AND state = 'pending'",
            [&blocked],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(pending, 2);
}

#[test]
fn double_confirm_one_wins() {
    let ts = TestServer::start();
    seed_a17(&ts);
    seed::office(&ts, &["박시험", "이시험"]);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), g("0000002"), g("0000003")],
    );
    let path = format!("/pc/api/batches/{id}/confirm");
    let clients = [ts.pc_office("박시험"), ts.pc_office("이시험")];
    let barrier = Barrier::new(2);
    let mut statuses: Vec<(u16, String)> = std::thread::scope(|s| {
        let handles: Vec<_> = clients
            .iter()
            .map(|h| {
                let (barrier, path) = (&barrier, &path);
                s.spawn(move || {
                    barrier.wait();
                    let r = h.post(path, &json!({}));
                    let code = if r.status == 200 {
                        String::new()
                    } else {
                        r.code()
                    };
                    (r.status, code)
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    statuses.sort();
    assert_eq!(
        statuses,
        vec![(200, String::new()), (409, "bad_state".to_string())]
    );
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'batch_confirmed'"
        ),
        3
    );
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM events WHERE kind = 'cost_set'"),
        3
    );
    let r = clients[0].post(&path, &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
}

#[test]
fn reject_and_remove_need_a_reason() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let office = ts.pc_office("박시험");
    let path = format!("/pc/api/batches/{id}/reject");
    let long = "가".repeat(201);
    for bad in [json!({}), json!({"reason": "  "}), json!({"reason": long})] {
        let r = office.post(&path, &bad);
        assert_eq!(r.status, 400, "{bad}");
        assert_eq!(r.code(), "bad_request");
        assert_eq!(r.json()["error"]["field"], "reason");
    }
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM units WHERE state = 'pending'"),
        2
    );
    let r = office.post(&path, &json!({"reason": "다른 매장 박스"}));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["batch_id"], id.as_str());
    assert_eq!(v["state"], "rejected");
    assert_eq!(v["rejected"]["reason"], "다른 매장 박스");
    for u in v["units"].as_array().unwrap() {
        assert_eq!(u["state"], "rejected");
        assert_eq!(u["removed_reason"], "다른 매장 박스");
    }

    let other = ts.app_batch("이시험", "1357", vec![g("0000003"), g("0000004")]);
    let unit = unit_id(&ts, "0000003");
    let remove = format!("/pc/api/units/{unit}/remove");
    let r = office.post(&remove, &json!({}));
    assert_eq!(r.json()["error"]["field"], "reason");
    let r = office.post(&remove, &json!({"reason": "박스 없음"}));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["unit_id"], unit);
    assert_eq!(v["state"], "rejected");
    assert_eq!(v["removed_reason"], "박스 없음");
    let state: String = ts.read(|c| {
        c.query_row(
            "SELECT state FROM batches WHERE batch_id = ?1",
            [&other],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(state, "pending");
    let r = office.post(&remove, &json!({"reason": "박스 없음"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    assert_eq!(
        office
            .post(
                "/pc/api/units/999999999/remove",
                &json!({"reason": "박스 없음"})
            )
            .status,
        404
    );

    let own = ts.app_batch("박시험", "735190", vec![g("0000005")]);
    let r = office.post(
        &format!("/pc/api/batches/{own}/reject"),
        &json!({"reason": "다른 매장 박스"}),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["state"], "rejected");
}

#[test]
fn carrier_fill() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let unknown = unit_id(&ts, "0000001");
    let known = unit_id(&ts, "0000002");
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET carrier = 'unknown' WHERE unit_id = ?1",
            params![unknown],
        )
    })
    .unwrap();
    let office = ts.pc_office("박시험");
    let path = format!("/pc/api/batches/{id}/carrier");
    for bad in [
        json!({"carrier": "unknown"}),
        json!({"carrier": "없는통신사"}),
        json!({}),
    ] {
        let r = office.post(&path, &bad);
        assert_eq!(r.status, 400, "{bad}");
        assert_eq!(r.code(), "bad_carrier");
        assert_eq!(r.json()["error"]["field"], "carrier");
    }
    let r = office.post(&path, &json!({"carrier": "KT", "only_unknown": "yes"}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "only_unknown");

    let r = office.post(&path, &json!({"carrier": "KT", "only_unknown": true}));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({"updated": 1}));
    let carriers: Vec<String> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT carrier FROM units WHERE batch_id = ?1 ORDER BY unit_id")
            .unwrap();
        st.query_map([&id], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    assert_eq!(carriers, ["KT", "SKT"]);
    let data: String = ts.read(|c| {
        c.query_row(
            "SELECT data FROM events WHERE kind = 'unit_edited' AND unit_id = ?1",
            [unknown],
            |r| r.get(0),
        )
        .unwrap()
    });
    let data: Value = serde_json::from_str(&data).unwrap();
    assert_eq!(
        data,
        json!({"field": "carrier", "before": "unknown", "after": "KT"})
    );
    assert_eq!(
        count(
            &ts,
            &format!(
                "SELECT COUNT(*) FROM events WHERE kind = 'unit_edited' AND unit_id = {known}"
            )
        ),
        0
    );

    assert_eq!(confirm(&ts, "박시험", &id).status, 200);
    let r = office.post(&path, &json!({"carrier": "LG U+"}));
    assert_eq!(r.json(), json!({"updated": 2}));
    let stock_lg = count(
        &ts,
        "SELECT COUNT(*) FROM units WHERE state = 'stock' AND carrier = 'LG U+'",
    );
    assert_eq!(stock_lg, 2);
    let r = office.post(&path, &json!({"carrier": "LG U+"}));
    assert_eq!(r.json(), json!({"updated": 0}));
}
