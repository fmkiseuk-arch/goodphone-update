//! `POST /api/v1/actions`: 판매·고객분출·되돌림·불량, 같은 일 번호, 동시, 시험 폰, 공용 폰(계획 2A Task 5 ·
//! 2단계 약속 2-3 · 설계 3-2·3-3).

use goodphone_server::events::{Actor, Role};
use goodphone_server::ids;
use goodphone_server::testkit::{seed, Resp, TestServer};
use serde_json::{json, Value};
use std::sync::Barrier;
use std::thread;
use std::time::Duration;

const ACTIONS: &str = "/api/v1/actions";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";

/// 그 위치에 확인된 재고 한 대(갤럭시)를 넣고 묶음 번호를 돌려줘요.
fn stock(ts: &TestServer, place: &str, number: &str) -> String {
    seed::batch(
        ts,
        place,
        "stock",
        &[("samsung", number, None)],
        "2026-12-01",
    )
}

/// 그 번호의 마지막 진짜 폰 (상태, 나간 종류, 마지막 일, 나가기 전 상태, 상태가 된 때, 불량, 확인한 때).
type Row = (
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<i64>,
    bool,
    Option<i64>,
);

fn row_where(ts: &TestServer, number: &str, test: bool) -> Row {
    ts.read(|c| {
        c.query_row(
            "SELECT state, out_kind, last_action_id, prev_state, state_at, defect, confirmed_at
             FROM units WHERE number = ?1 AND test = ?2 ORDER BY unit_id DESC LIMIT 1",
            rusqlite::params![number, test],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .unwrap()
    })
}

fn row(ts: &TestServer, number: &str) -> Row {
    row_where(ts, number, false)
}

fn count(ts: &TestServer, sql: &str) -> i64 {
    ts.read(|c| c.query_row(sql, [], |r| r.get(0)).unwrap())
}

/// 그 종류의 기록 (action_id, place_id, actor_name, reason), 넣은 차례.
fn events_of(
    ts: &TestServer,
    kind: &str,
) -> Vec<(Option<String>, Option<i64>, Option<String>, Option<String>)> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT action_id, place_id, actor_name, reason FROM events
                 WHERE kind = ?1 ORDER BY event_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([kind], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap();
        rows.map(Result::unwrap).collect()
    })
}

fn post(ts: &TestServer, token: &str, body: &Value) -> Resp {
    ts.http().with_token(token).post(ACTIONS, body)
}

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

fn assert_bad(r: &Resp, field: &str) {
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    assert_eq!(r.json()["error"]["field"], field);
}

/// 창동에 출근한 김시험과 그 열쇠.
fn kim_at(ts: &TestServer, store: &str) -> String {
    ts.work_today("김시험", store);
    ts.login("김시험", "0420")
}

#[test]
fn sell_stock_unit_goes_out_with_event_and_receipt() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let t = kim_at(&ts, "창동");
    let body = ts.action_body("sell", &["0000001"], json!({}));
    let id = body["action_id"].as_str().unwrap().to_string();
    let v = ok(&post(&ts, &t, &body));
    let now = ts.state.clock.now_ms();
    let changdong = seed::place_id(&ts, "창동");
    assert_eq!(v["action_id"], id);
    assert_eq!(v["kind"], "sell");
    assert_eq!(v["count"], 1);
    assert_eq!(v["place"], json!({"place_id": changdong, "name": "창동"}));
    assert_eq!(v["to_place"], Value::Null);
    assert!(v.get("move_id").is_none());
    assert!(v.get("phoneclick").is_none());
    assert_eq!(v["done_by"], "다산 김시험 · 창동");
    assert_eq!(v["done_label"], "다산 김시험");
    assert_eq!(v["done_at"], now);
    assert_eq!(v["flags"], json!([]));
    assert_eq!(
        v["units"],
        json!([{"brand": "samsung", "number": "0000001", "state": "out"}])
    );
    let receipt = &v["receipt"];
    assert_eq!(receipt["v"], 1);
    assert_eq!(receipt["action_id"], id);
    assert_eq!(receipt["kind"], "sell");
    assert_eq!(receipt["name"], "김시험");
    assert_eq!(receipt["role"], "staff");
    assert_eq!(receipt["place_id"], changdong);
    assert_eq!(receipt["sig"].as_str().unwrap().len(), 64);
    assert_eq!(receipt["content_hash"].as_str().unwrap().len(), 64);

    let (state, out_kind, last, prev, state_at, _, confirmed) = row(&ts, "0000001");
    assert_eq!(state, "out");
    assert_eq!(out_kind.as_deref(), Some("sale"));
    assert_eq!(last.as_deref(), Some(id.as_str()));
    assert_eq!(prev.as_deref(), Some("stock"));
    assert_eq!(state_at, Some(now));
    assert!(confirmed.is_some());
    let out_at: i64 = ts.read(|c| {
        c.query_row(
            "SELECT out_at FROM units WHERE number = '0000001'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(out_at, now);
    assert_eq!(
        events_of(&ts, "unit_sold"),
        vec![(
            Some(id.clone()),
            Some(changdong),
            Some("김시험".to_string()),
            None
        )]
    );
    let (source, role, unit_count, first): (String, String, i64, String) = ts.read(|c| {
        c.query_row(
            "SELECT source, actor_role, unit_count, first_result FROM actions WHERE action_id = ?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (source.as_str(), role.as_str(), unit_count),
        ("app", "staff", 1)
    );
    assert_eq!(serde_json::from_str::<Value>(&first).unwrap(), v);

    // 앱 번호 찾기에도 판매 기록과 나감 칸이 보여요.
    let l = ts
        .http()
        .with_token(&t)
        .get("/api/v1/lookup?n=0000001")
        .json();
    let u = &l["units"][0];
    assert_eq!(u["state"], "out");
    assert_eq!(u["out_kind"], "sale");
    assert_eq!(u["confirmed"], true);
    let kinds: Vec<&str> = u["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap())
        .collect();
    assert!(kinds.contains(&"unit_sold"), "{kinds:?}");
}

#[test]
fn sell_pending_unit_is_unconfirmed_and_batch_stays_pending() {
    let ts = TestServer::start();
    let id = seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000001", None), ("samsung", "0000002", None)],
        "2026-12-01",
    );
    let t = kim_at(&ts, "창동");
    ok(&ts.app_action(&t, "sell", &["0000001"], json!({})));
    let (state, out_kind, _, prev, _, _, confirmed) = row(&ts, "0000001");
    assert_eq!(state, "out");
    assert_eq!(out_kind.as_deref(), Some("sale"));
    assert_eq!(prev.as_deref(), Some("pending"));
    assert_eq!(confirmed, None);
    let r = ts.pc_office("박시험").get(&format!("/pc/api/batches/{id}"));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["state"], "pending");
    assert_eq!(v["marks"]["sold_unconfirmed"], 1);
}

#[test]
fn customer_out_then_back() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let t = kim_at(&ts, "창동");
    ts.advance(Duration::from_secs(60));
    let t1 = ts.state.clock.now_ms();
    let v = ok(&ts.app_action(&t, "customer_out", &["0000001"], json!({})));
    assert_eq!(v["units"][0]["state"], "customer_out");
    let a1 = v["action_id"].as_str().unwrap().to_string();
    let (state, _, last, _, state_at, _, _) = row(&ts, "0000001");
    assert_eq!(state, "customer_out");
    assert_eq!(last.as_deref(), Some(a1.as_str()));
    assert_eq!(state_at, Some(t1));

    ts.advance(Duration::from_secs(60));
    let t2 = ts.state.clock.now_ms();
    let v = ok(&ts.app_action(&t, "customer_back", &["0000001"], json!({})));
    assert_eq!(v["units"][0]["state"], "stock");
    let (state, _, _, _, state_at, _, _) = row(&ts, "0000001");
    assert_eq!(state, "stock");
    assert_eq!(state_at, Some(t2));
    assert_eq!(events_of(&ts, "unit_customer_out").len(), 1);
    assert_eq!(events_of(&ts, "unit_customer_back").len(), 1);
}

#[test]
fn defect_on_then_off() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let t = kim_at(&ts, "창동");
    let before = row(&ts, "0000001").4;
    ts.advance(Duration::from_secs(60));
    ok(&ts.app_action(&t, "defect_on", &["0000001"], json!({})));
    let (state, _, _, _, state_at, defect, _) = row(&ts, "0000001");
    assert_eq!((state.as_str(), defect, state_at), ("stock", true, before));
    // 이미 불량인 폰에 불량은 안 돼요.
    let r = ts.app_action(&t, "defect_on", &["0000001"], json!({}));
    assert_eq!((r.status, r.code().as_str()), (409, "action_blocked"));
    ok(&ts.app_action(&t, "defect_off", &["0000001"], json!({})));
    let (_, _, _, _, state_at, defect, _) = row(&ts, "0000001");
    assert_eq!((defect, state_at), (false, before));
    let reasons: Vec<Option<String>> = events_of(&ts, "unit_defect")
        .into_iter()
        .map(|e| e.3)
        .collect();
    assert_eq!(
        reasons,
        vec![Some("불량".to_string()), Some("정상".to_string())]
    );
}

#[test]
fn same_action_id_twice_returns_first_result() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let t = kim_at(&ts, "창동");
    let body = ts.action_body("sell", &["0000001"], json!({}));
    let first = ok(&post(&ts, &t, &body));
    ts.advance(Duration::from_secs(120));
    let again = ok(&post(&ts, &t, &body));
    assert_eq!(again, first);
    // 다른 사람의 열쇠로 보내도(출근 전이어도) 처음 결과예요.
    let lee = ts.login("이시험", "1357");
    let other = ok(&post(&ts, &lee, &body));
    assert_eq!(other, first);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM actions"), 1);
    assert_eq!(events_of(&ts, "unit_sold").len(), 1);
}

#[test]
fn same_action_id_at_once_one_row() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let t = kim_at(&ts, "창동");
    let body = ts.action_body("sell", &["0000001"], json!({}));
    let barrier = Barrier::new(2);
    let (a, b) = thread::scope(|s| {
        let ha = s.spawn(|| {
            barrier.wait();
            post(&ts, &t, &body)
        });
        let hb = s.spawn(|| {
            barrier.wait();
            post(&ts, &t, &body)
        });
        (ha.join().unwrap(), hb.join().unwrap())
    });
    assert_eq!(ok(&a), ok(&b));
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM actions"), 1);
    assert_eq!(events_of(&ts, "unit_sold").len(), 1);
}

#[test]
fn one_bad_unit_blocks_whole_action() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "다산", "0000002");
    let t = kim_at(&ts, "창동");
    let r = ts.app_action(&t, "sell", &["0000001", "0000002"], json!({}));
    assert_eq!((r.status, r.code().as_str()), (409, "action_blocked"));
    let e = &r.json()["error"];
    assert_eq!(
        e["message"],
        "안 되는 폰이 1대 있어요. 빼고 다시 해 주세요."
    );
    assert_eq!(e["late"], false);
    assert_eq!(
        e["units"],
        json!([{"brand": "samsung", "number": "0000002", "state": "stock", "group": "elsewhere",
                "message": "다산 재고예요", "can": ["take_over"]}])
    );
    assert_eq!(row(&ts, "0000001").0, "stock");
    assert_eq!(row(&ts, "0000002").0, "stock");
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM actions"), 0);
    assert!(events_of(&ts, "unit_sold").is_empty());
}

#[test]
fn two_stores_sell_same_unit_at_once_only_one_wins() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    let park = ts.login("박시험", "735190");
    let a = ts.action_body("sell", &["0000001"], json!({}));
    let b = ts.action_body("sell", &["0000001"], json!({}));
    let barrier = Barrier::new(2);
    let (ra, rb) = thread::scope(|s| {
        let ha = s.spawn(|| {
            barrier.wait();
            post(&ts, &kim, &a)
        });
        let hb = s.spawn(|| {
            barrier.wait();
            post(&ts, &park, &b)
        });
        (ha.join().unwrap(), hb.join().unwrap())
    });
    let mut statuses = [ra.status, rb.status];
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 409]);
    let lost = if ra.status == 409 { &ra } else { &rb };
    assert_eq!(lost.code(), "action_blocked");
    let unit = &lost.json()["error"]["units"][0];
    assert_eq!(unit["state"], "out");
    assert_eq!(unit["group"], "out_revivable");
    let message = unit["message"].as_str().unwrap();
    assert!(message.contains("판매(개통)"), "{message}");
    assert_eq!(events_of(&ts, "unit_sold").len(), 1);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM actions"), 1);
}

#[test]
fn staff_without_attendance_is_not_working() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let lee = ts.login("이시험", "1357");
    let r = ts.app_action(&lee, "sell", &["0000001"], json!({}));
    assert_eq!((r.status, r.code().as_str()), (409, "not_working"));
    assert_eq!(row(&ts, "0000001").0, "stock");
}

#[test]
fn place_changed_needs_reason_and_flags() {
    let ts = TestServer::start();
    stock(&ts, "다산", "0000002");
    let t = kim_at(&ts, "창동");
    let dasan = seed::place_id(&ts, "다산");
    let r = ts.app_action(&t, "sell", &["0000002"], json!({ "place_id": dasan }));
    assert_bad(&r, "place_reason");
    let v = ok(&ts.app_action(
        &t,
        "sell",
        &["0000002"],
        json!({ "place_id": dasan, "place_reason": "도와주러 왔어요" }),
    ));
    assert_eq!(v["place"]["name"], "다산");
    assert_eq!(v["flags"], json!(["place_changed"]));
    assert_eq!(v["receipt"]["flags"], json!(["place_changed"]));
    let id = v["action_id"].as_str().unwrap().to_string();
    let (flag, reason): (i64, Option<String>) = ts.read(|c| {
        c.query_row(
            "SELECT flag_place_changed, place_reason FROM actions WHERE action_id = ?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(flag, 1);
    assert_eq!(reason.as_deref(), Some("도와주러 왔어요"));
    assert_eq!(row(&ts, "0000002").0, "out");
}

#[test]
fn office_sells_any_place_without_place_id() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "다산", "0000002");
    let park = ts.login("박시험", "735190");
    let v = ok(&ts.app_action(&park, "sell", &["0000001", "0000002"], json!({})));
    assert_eq!(v["place"], Value::Null);
    assert_eq!(v["count"], 2);
    assert_eq!(v["receipt"]["place_id"], Value::Null);
    let places: Vec<Option<i64>> = events_of(&ts, "unit_sold")
        .into_iter()
        .map(|e| e.1)
        .collect();
    let (changdong, dasan) = (seed::place_id(&ts, "창동"), seed::place_id(&ts, "다산"));
    assert_eq!(places.len(), 2);
    assert!(places.contains(&Some(changdong)) && places.contains(&Some(dasan)));
    let (place, role): (Option<i64>, String) = ts.read(|c| {
        c.query_row("SELECT place_id, actor_role FROM actions", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap()
    });
    assert_eq!((place, role.as_str()), (None, "office"));
    // 개통실이 위치를 고르면 그 위치의 폰만 돼요.
    stock(&ts, "다산", "0000003");
    let r = ts.app_action(
        &park,
        "sell",
        &["0000003"],
        json!({ "place_id": changdong }),
    );
    assert_eq!((r.status, r.code().as_str()), (409, "action_blocked"));
}

#[test]
fn test_person_touches_only_test_unit() {
    let ts = TestServer::start();
    seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000050", None)],
        "2026-12-01",
    );
    seed::test_batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000050", None)],
        "2026-12-01",
    );
    ts.work_today("테스트", "다산");
    let tester = ts.login("테스트", "2468");
    let v = ok(&ts.app_action(&tester, "sell", &["0000050"], json!({})));
    assert_eq!(v["flags"], json!(["test"]));
    let first = v["action_id"].as_str().unwrap().to_string();
    assert_eq!(row_where(&ts, "0000050", true).0, "out");
    assert_eq!(row(&ts, "0000050").0, "stock");
    assert_eq!(
        count(&ts, "SELECT test FROM actions"),
        1,
        "시험 사람이 한 일에는 시험 표시"
    );

    let kim = kim_at(&ts, "다산");
    let v = ok(&ts.app_action(&kim, "sell", &["0000050"], json!({})));
    assert_eq!(v["flags"], json!([]));
    assert_eq!(row(&ts, "0000050").0, "out");
    let test_row = row_where(&ts, "0000050", true);
    assert_eq!(test_row.0, "out");
    assert_eq!(test_row.2.as_deref(), Some(first.as_str()));
    // 시험 사람에게 진짜 폰은 안 보여요(시험 폰은 이미 나감).
    let r = ts.app_action(&tester, "customer_out", &["0000050"], json!({}));
    assert_eq!((r.status, r.code().as_str()), (409, "action_blocked"));
}

#[test]
fn shared_phone_action_key_only_for_that_action() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let r = ts.login_on(INSTALL_A, "김시험", "0420", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let nobody = r.json()["token"].as_str().unwrap().to_string();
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
    ts.work_today("이시험", "창동");
    let action_id = ids::new_uuid_v4();
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(&action_id));
    assert_eq!(r.status, 200, "{}", r.code());
    let key = r.json()["token"].as_str().unwrap().to_string();

    let r = ts.app_action(&nobody, "sell", &["0000001"], json!({}));
    assert_eq!((r.status, r.code().as_str()), (403, "need_person"));
    let r = ts.app_action(&key, "sell", &["0000001"], json!({}));
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    let v = ok(&ts.app_action(
        &key,
        "sell",
        &["0000001"],
        json!({ "action_id": action_id }),
    ));
    assert_eq!(v["receipt"]["name"], "이시험");
    assert_eq!(row(&ts, "0000001").0, "out");
}

#[test]
fn pc_kinds_refused_from_app() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let t = kim_at(&ts, "창동");
    for kind in ["return", "lost", "cancel_out", "fix_place", "move", ""] {
        let r = ts.app_action(&t, kind, &["0000001"], json!({ "reason": "사유" }));
        assert_bad(&r, "kind");
    }
    assert_eq!(row(&ts, "0000001").0, "stock");
}

#[test]
fn shape_errors() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let t = kim_at(&ts, "창동");
    // 사유가 꼭 있는 일에 사유가 없거나 빈칸이면 400 `reason`.
    for reason in [Value::Null, json!("  ")] {
        let r = ts.app_action(&t, "take_over", &["0000001"], json!({ "reason": reason }));
        assert_bad(&r, "reason");
    }
    let r = ts.app_action(&t, "sell", &["0000001", "0000001"], json!({}));
    assert_bad(&r, "units");
    let many: Vec<String> = (0..501).map(|i| format!("{i:07}")).collect();
    let refs: Vec<&str> = many.iter().map(String::as_str).collect();
    assert_bad(&ts.app_action(&t, "sell", &refs, json!({})), "units");
    assert_bad(&ts.app_action(&t, "sell", &[], json!({})), "units");
    assert_bad(
        &ts.app_action(&t, "sell", &["0000001"], json!({ "action_id": "x" })),
        "action_id",
    );
    assert_bad(
        &ts.app_action(&t, "sell", &["0000001"], json!({ "done_at": "x" })),
        "done_at",
    );
    assert_bad(
        &ts.app_action(
            &t,
            "sell",
            &["0000001"],
            json!({ "note": "가".repeat(201) }),
        ),
        "note",
    );
    // 개통실의 이관은 위치가 꼭 있어요.
    let park = ts.login("박시험", "735190");
    assert_bad(
        &ts.app_action(
            &park,
            "take_over",
            &["0000001"],
            json!({ "reason": "사유" }),
        ),
        "place_id",
    );
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM actions"), 0);
}
