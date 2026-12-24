//! 계획 2A Task 3: 1단계에서 바뀌는 것(2단계 설계 11-4) — 예전에 나감 · 원가 대기 넓히기 · 시험 정리 ·
//! PC 불량 기록 · 번호 찾기 칸 · 이동중·고객분출 막힘 글.

use goodphone_server::jobs;
use goodphone_server::testkit::{body, seed, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const BATCH_X: &str = "33333333-3333-4333-8333-333333333333";
const MOVE_X: &str = "00000000-0000-4000-8000-0000000000c1";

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

fn check(ts: &TestServer, name: &str, pin: &str, units: Vec<Value>) -> Value {
    let token = ts.login(name, pin);
    let r = ts.http().with_token(&token).post(
        "/api/v1/check",
        &json!({ "batch_id": BATCH_X, "units": units }),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!(r.status, status, "{}", r.code());
    assert_eq!(r.code(), code);
}

fn kinds_of(ts: &TestServer, unit: i64) -> Vec<(String, Option<String>)> {
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT kind, reason FROM events WHERE unit_id = ?1 ORDER BY event_id")
            .unwrap();
        let rows = st
            .query_map([unit], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    })
}

#[test]
fn check_says_out_before_and_register_accepts() {
    let ts = TestServer::start();
    // 설치 번호마다 새 폰이라 한 사람은 시험마다 한 번만 로그인해요.
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "0000001", "sale", true);
    let v = check(&ts, "김시험", "0420", vec![body::unit_auto("0000001")]);
    let line = &v["units"][0];
    assert_eq!(line["verdict"], "out_before", "{v}");
    assert!(line["message"].as_str().unwrap().contains("판매"), "{line}");
    assert_eq!(v["counts"]["out_before"], 1);
    assert_eq!(v["counts"]["new"], 0);
    // 막지 않아요: 사유 없이 등록돼요(실패하면 app_batch가 멈춰요).
    ts.app_batch("이시험", "1357", vec![body::unit_auto("0000001")]);
    assert_eq!(state_of(&ts, "0000001"), "pending");
}

#[test]
fn pc_batch_marks_out_before() {
    let ts = TestServer::start();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "0000001", "sale", true);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![body::unit_auto("0000001"), body::unit_auto("0000002")],
    );
    let r = ts.pc_office("박시험").get(&format!("/pc/api/batches/{id}"));
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["marks"]["out_before"], 1);
}

#[test]
fn cost_wait_lists_moved_and_sold_units() {
    let ts = TestServer::start();
    let dasan = seed::place_id(&ts, "다산");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[
            ("samsung", "0000001", None),
            ("samsung", "0000002", None),
            ("samsung", "0000003", None),
        ],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "창동",
        "rejected",
        &[("samsung", "0000004", None)],
        "2026-12-01",
    );
    seed::set_unit(
        &ts,
        "0000001",
        &format!("state = 'transit', to_place_id = {dasan}"),
    );
    seed::set_unit(&ts, "0000002", "state = 'customer_out'");
    seed::set_unit(&ts, "0000003", "state = 'out', out_kind = 'sale'");
    let r = ts.pc_office("박시험").get("/pc/api/cost-wait");
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["total"], 3, "{v}");
    let numbers: Vec<String> = v["groups"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|g| g["units"].as_array().unwrap().clone())
        .map(|u| u["number"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(numbers, ["0000001", "0000002", "0000003"]);
}

#[test]
fn patch_cost_and_carrier_on_out_unit() {
    let ts = TestServer::start();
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
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "0000001", "sale", true);
    let h = ts.pc_office("박시험");
    let out = unit_id(&ts, "0000001");
    let r = h.patch(
        &format!("/pc/api/units/{out}"),
        &json!({"cost": 100000, "carrier": "KT"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let (cost, carrier): (Option<i64>, String) = ts.read(|c| {
        c.query_row(
            "SELECT cost, carrier FROM units WHERE unit_id = ?1",
            [out],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((cost, carrier.as_str()), (Some(100_000), "KT"));
    let rejected = unit_id(&ts, "0000002");
    let r = h.patch(
        &format!("/pc/api/units/{rejected}"),
        &json!({"cost": 100000}),
    );
    assert_err(&r, 409, "bad_state");
}

/// 점검 STOCK-4: 이동중·고객분출 폰도 입고가·통신사·비고를 고칠 수 있어요(2단계 설계 7장: 반려 말고 어느 상태든).
/// PC 묶음 보기가 이 폰들에도 칸을 보여 줘요.
#[test]
fn patch_cost_carrier_note_on_transit_and_customer_out_units() {
    let ts = TestServer::start();
    let dasan = seed::place_id(&ts, "다산");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None), ("samsung", "0000002", None)],
        "2026-12-01",
    );
    seed::set_unit(
        &ts,
        "0000001",
        &format!("state = 'transit', to_place_id = {dasan}"),
    );
    seed::set_unit(&ts, "0000002", "state = 'customer_out'");
    let h = ts.pc_office("박시험");
    for (number, state) in [("0000001", "transit"), ("0000002", "customer_out")] {
        let id = unit_id(&ts, number);
        let r = h.patch(
            &format!("/pc/api/units/{id}"),
            &json!({"cost": 123000, "carrier": "KT", "note": "명세서 값"}),
        );
        assert_eq!(r.status, 200, "{state}: {}", r.code());
        let v = r.json();
        assert_eq!(v["state"], state);
        assert_eq!(v["cost"], 123_000, "{state}");
        assert_eq!(v["carrier"], "KT", "{state}");
        assert_eq!(v["note"], "명세서 값", "{state}");
        let kinds: Vec<String> = kinds_of(&ts, id).into_iter().map(|(k, _)| k).collect();
        assert_eq!(kinds, ["unit_edited", "unit_edited", "cost_set"], "{state}");
    }
}

#[test]
fn patch_defect_writes_unit_defect_and_app_sees_it() {
    let ts = TestServer::start();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    let id = unit_id(&ts, "0000001");
    let r = ts
        .pc_office("박시험")
        .patch(&format!("/pc/api/units/{id}"), &json!({"defect": true}));
    assert_eq!(r.status, 200, "{}", r.code());
    let kinds = kinds_of(&ts, id);
    assert_eq!(
        kinds,
        vec![("unit_defect".to_string(), Some("불량".to_string()))]
    );
    let token = ts.login("김시험", "0420");
    let r = ts.http().with_token(&token).get("/api/v1/lookup?n=0000001");
    assert_eq!(r.status, 200);
    let events = r.json()["units"][0]["events"].clone();
    assert_eq!(events[0]["kind"], "unit_defect", "{events}");
    assert_eq!(events[0]["reason"], "불량");
    // 되돌리면 '정상'이에요.
    let r = ts
        .pc_office("박시험")
        .patch(&format!("/pc/api/units/{id}"), &json!({"defect": false}));
    assert_eq!(r.status, 200);
    assert_eq!(kinds_of(&ts, id)[1].1.as_deref(), Some("정상"));
}

#[test]
fn patch_defect_on_out_unit_is_bad_state() {
    let ts = TestServer::start();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "0000001", "sale", true);
    let id = unit_id(&ts, "0000001");
    let r = ts.pc_office("박시험").patch(
        &format!("/pc/api/units/{id}"),
        &json!({"defect": true, "note": "같이 바꿈"}),
    );
    assert_err(&r, 409, "bad_state");
    // 아무것도 안 바뀌었어요.
    assert!(kinds_of(&ts, id).is_empty());
}

#[test]
fn test_cleanup_rejects_every_live_test_unit_and_closes_moves() {
    let ts = TestServer::start();
    let dasan = seed::place_id(&ts, "다산");
    let changdong = seed::place_id(&ts, "창동");
    seed::test_batch(
        &ts,
        "창동",
        "pending",
        &[
            ("samsung", "0000001", None),
            ("samsung", "0000002", None),
            ("samsung", "0000003", None),
            ("samsung", "0000004", None),
        ],
        "2026-12-01",
    );
    seed::set_unit(&ts, "0000002", "state = 'stock'");
    seed::set_unit(
        &ts,
        "0000003",
        &format!("state = 'transit', to_place_id = {dasan}, move_id = '{MOVE_X}'"),
    );
    seed::set_unit(&ts, "0000004", "state = 'customer_out'");
    let moving = unit_id(&ts, "0000003");
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO moves(move_id, from_place_id, to_place_id, unit_count, sent_at, sent_by, test)
             VALUES (?1, ?2, ?3, 1, 0, '테스트', 1)",
            rusqlite::params![MOVE_X, changdong, dasan],
        )?;
        tx.execute(
            "INSERT INTO move_units(move_id, unit_id) VALUES (?1, ?2)",
            rusqlite::params![MOVE_X, moving],
        )
    })
    .unwrap();
    ts.advance(Duration::from_secs(6 * 3600 + 60));
    let changed = ts
        .run(jobs::sweep_test_batches(&ts.state))
        .unwrap_or_else(|e| panic!("{}", e.code));
    assert_eq!(changed, 4);
    for number in ["0000001", "0000002", "0000003", "0000004"] {
        assert_eq!(state_of(&ts, number), "rejected", "{number}");
    }
    let (result, at): (Option<String>, Option<i64>) = ts.read(|c| {
        c.query_row(
            "SELECT result, result_at FROM move_units WHERE unit_id = ?1",
            [moving],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(result.as_deref(), Some("cancelled"));
    assert_eq!(at, Some(ts.state.clock.now_ms()));
}

/// 최종 검토 Important 1: 설치 날 시험(테스트가 시험 폰을 확인 전에 판매)에서 6시간 정리가 묶음을 닫아요.
/// 팔린 시험 폰에는 확인 표시를 붙여요(판매는 그대로). 살아 있는 폰이 없는 묶음(다 팔림)도 정리 대상이에요.
#[test]
fn test_cleanup_closes_batch_with_sold_unconfirmed_test_unit() {
    let ts = TestServer::start();
    let mixed = seed::test_batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000001", None), ("samsung", "0000002", None)],
        "2026-12-01",
    );
    let sold_only = seed::test_batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000003", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "0000001", "sale", false);
    seed::mark_out(&ts, "0000003", "sale", false);
    ts.advance(Duration::from_secs(6 * 3600 + 60));
    let changed = ts
        .run(jobs::sweep_test_batches(&ts.state))
        .unwrap_or_else(|e| panic!("{}", e.code));
    assert_eq!(changed, 3);
    assert_eq!(state_of(&ts, "0000002"), "rejected");
    let now = ts.state.clock.now_ms();
    for number in ["0000001", "0000003"] {
        let (state, confirmed_at): (String, Option<i64>) = ts.read(|c| {
            c.query_row(
                "SELECT state, confirmed_at FROM units WHERE number = ?1",
                [number],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        });
        assert_eq!(state, "out", "{number}");
        assert_eq!(confirmed_at, Some(now), "{number}");
    }
    for id in [&mixed, &sold_only] {
        let state: String = ts.read(|c| {
            c.query_row("SELECT state FROM batches WHERE batch_id = ?1", [id], |r| {
                r.get(0)
            })
            .unwrap()
        });
        assert_eq!(state, "confirmed", "{id}");
    }
    // 두 번 돌려도 더 바뀌지 않아요.
    let again = ts
        .run(jobs::sweep_test_batches(&ts.state))
        .unwrap_or_else(|e| panic!("{}", e.code));
    assert_eq!(again, 0);
}

#[test]
fn lookup_shows_to_place_out_kind_confirmed() {
    let ts = TestServer::start();
    let dasan = seed::place_id(&ts, "다산");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    seed::set_unit(
        &ts,
        "0000001",
        &format!("state = 'transit', to_place_id = {dasan}"),
    );
    seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "0000002", "sale", false);
    let out_at = ts.state.clock.now_ms();

    let token = ts.login("김시험", "0420");
    let app = |n: &str| -> Value {
        let r = ts
            .http()
            .with_token(&token)
            .get(&format!("/api/v1/lookup?n={n}"));
        assert_eq!(r.status, 200);
        r.json()["units"][0].clone()
    };
    let moving = app("0000001");
    assert_eq!(moving["to_place_name"], "다산", "{moving}");
    assert_eq!(moving["out_kind"], Value::Null);
    assert!(moving.get("confirmed").is_none(), "{moving}");
    let sold = app("0000002");
    assert_eq!(sold["out_kind"], "sale", "{sold}");
    assert_eq!(
        sold["out_date"],
        goodphone_server::clock::kst_date(out_at).as_str()
    );
    assert_eq!(sold["confirmed"], false);
    assert_eq!(sold["to_place_name"], Value::Null);

    let pc = ts.pc_office("박시험");
    let pc_unit = |n: &str| -> Value {
        let r = pc.post("/pc/api/lookup", &json!({ "numbers": [n] }));
        assert_eq!(r.status, 200, "{}", r.code());
        r.json()["results"][0]["units"][0].clone()
    };
    let moving = pc_unit("0000001");
    assert_eq!(moving["to_place_name"], "다산", "{moving}");
    assert_eq!(moving["confirmed"], true);
    let sold = pc_unit("0000002");
    assert_eq!(sold["out_kind"], "sale", "{sold}");
    assert_eq!(sold["confirmed"], false);
}

#[test]
fn check_blocked_messages_for_transit_and_customer_out() {
    let ts = TestServer::start();
    let dasan = seed::place_id(&ts, "다산");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None), ("samsung", "0000002", None)],
        "2026-12-01",
    );
    seed::set_unit(
        &ts,
        "0000001",
        &format!("state = 'transit', to_place_id = {dasan}"),
    );
    seed::set_unit(&ts, "0000002", "state = 'customer_out'");
    let v = check(
        &ts,
        "김시험",
        "0420",
        vec![body::unit_auto("0000001"), body::unit_auto("0000002")],
    );
    assert_eq!(v["units"][0]["verdict"], "blocked");
    assert_eq!(v["units"][0]["message"], "다산으로 이동 중이에요(창동에서)");
    assert_eq!(v["units"][1]["verdict"], "blocked");
    assert_eq!(v["units"][1]["message"], "창동 고객분출이에요");

    // 등록은 지금처럼 막혀요.
    ts.work_today("이시험", "창동");
    let token = ts.login("이시험", "1357");
    let batch_id = goodphone_server::ids::new_uuid_v4();
    let b = body::batch(
        &batch_id,
        seed::supplier_id(&ts, "시험거래처"),
        vec![body::unit_auto("0000001")],
    );
    let mut b = b;
    b["registered_at"] = json!(ts.state.clock.now_ms());
    let r = ts.http().with_token(&token).post("/api/v1/batches", &b);
    assert_err(&r, 409, "batch_blocked");
}
