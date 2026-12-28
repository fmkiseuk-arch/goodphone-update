//! 늦게 온 일과 영수증으로 다시 들어온 일(계획 2A Task 6 · 2단계 약속 2-3·1-8·5-3·5-5 · 설계 4-3·5-3·5-5).

use goodphone_server::events::{Actor, Role};
use goodphone_server::intake::receipt as batch_receipt;
use goodphone_server::testkit::{seed, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const ACTIONS: &str = "/api/v1/actions";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
/// 40분(늦게 온 일의 30분을 넘어요).
const FORTY_MIN: i64 = 40 * 60 * 1000;

fn stock(ts: &TestServer, place: &str, number: &str) {
    seed::batch(
        ts,
        place,
        "stock",
        &[("samsung", number, None)],
        "2026-12-01",
    );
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

fn blocked(r: &Resp) -> Value {
    assert_eq!((r.status, r.code().as_str()), (409, "action_blocked"));
    r.json()["error"].clone()
}

fn state(ts: &TestServer, number: &str) -> String {
    ts.read(|c| {
        c.query_row(
            "SELECT state FROM units WHERE number = ?1 AND test = 0 ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| r.get(0),
        )
        .unwrap()
    })
}

/// 확인할 것 줄 (kind, action_id, place_id, actor_display, body, test, done_at, done_by, done_note).
type CheckRow = (
    String,
    String,
    Option<i64>,
    Option<String>,
    Value,
    bool,
    Option<i64>,
    Option<String>,
    Option<String>,
);

fn checks(ts: &TestServer) -> Vec<CheckRow> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT kind, action_id, place_id, actor_display, body, test, done_at, done_by,
                        done_note FROM checks ORDER BY check_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| {
                let body: Option<String> = r.get(4)?;
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    body.map_or(Value::Null, |b| serde_json::from_str(&b).unwrap()),
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                ))
            })
            .unwrap();
        rows.map(Result::unwrap).collect()
    })
}

fn kim_at(ts: &TestServer, store: &str) -> String {
    ts.work_today("김시험", store);
    ts.login("김시험", "0420")
}

#[test]
fn late_blocked_action_writes_one_late_conflict() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    let park = ts.login("박시험", "735190");
    ok(&ts.app_action(&park, "sell", &["0000001"], json!({})));
    let then = ts.state.clock.now_ms() - FORTY_MIN;
    let body = ts.action_body("sell", &["0000001"], json!({ "done_at": then }));
    let id = body["action_id"].as_str().unwrap().to_string();
    let e = blocked(&post(&ts, &kim, &body));
    assert_eq!(e["late"], true);
    let rows = checks(&ts);
    assert_eq!(rows.len(), 1);
    let (kind, action_id, place, display, saved, test, done_at, _, _) = &rows[0];
    assert_eq!(kind, "late_conflict");
    assert_eq!(action_id, &id);
    assert_eq!(*place, Some(seed::place_id(&ts, "창동")));
    assert_eq!(display.as_deref(), Some("다산 김시험 · 창동"));
    assert_eq!(saved["request"]["action_id"], id);
    assert_eq!(saved["request"]["kind"], "sell");
    assert_eq!(saved["name"], "김시험");
    assert_eq!(saved["done_at"], then);
    assert!(!test);
    assert_eq!(*done_at, None);
    // 같은 본문을 다시 보내도 한 줄이에요.
    let e = blocked(&post(&ts, &kim, &body));
    assert_eq!(e["late"], true);
    assert_eq!(checks(&ts).len(), 1);
    let actions: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM actions", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(actions, 1);
}

#[test]
fn fresh_blocked_action_writes_nothing() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    let park = ts.login("박시험", "735190");
    ok(&ts.app_action(&park, "sell", &["0000001"], json!({})));
    let e = blocked(&ts.app_action(&kim, "sell", &["0000001"], json!({})));
    assert_eq!(e["late"], false);
    assert!(checks(&ts).is_empty());
}

#[test]
fn late_action_retried_after_its_cause_resolves() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    let then = ts.state.clock.now_ms() - FORTY_MIN;
    let back = ts.action_body("customer_back", &["0000001"], json!({ "done_at": then }));
    let e = blocked(&post(&ts, &kim, &back));
    assert_eq!(e["late"], true);
    assert_eq!(checks(&ts).len(), 1);

    ok(&ts.app_action(&kim, "customer_out", &["0000001"], json!({})));
    ts.advance(Duration::from_secs(300));
    let now = ts.state.clock.now_ms();
    let v = ok(&post(&ts, &kim, &back));
    assert_eq!(v["flags"], json!(["late"]));
    assert_eq!(v["done_at"], then);
    assert_eq!(state(&ts, "0000001"), "stock");
    let rows = checks(&ts);
    assert_eq!(rows.len(), 1);
    let (_, _, _, _, _, _, done_at, done_by, note) = &rows[0];
    assert_eq!(*done_at, Some(now));
    assert_eq!(done_by.as_deref(), Some("서버"));
    assert_eq!(note.as_deref(), Some("나중에 들어갔어요"));
    let flag: i64 = ts.read(|c| {
        c.query_row(
            "SELECT flag_late FROM actions WHERE kind = 'customer_back'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(flag, 1);
}

#[test]
fn receipt_replay_on_restored_db_keeps_original_actor_and_time() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    // 되살린 서버(시험 도우미는 설정·위치·거래처만 옮겨요)에도 같은 재고가 있어요.
    let ts2 = ts.restored_copy();
    stock(&ts2, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    let body = ts.action_body("sell", &["0000001"], json!({}));
    let v = ok(&post(&ts, &kim, &body));
    let receipt = v["receipt"].clone();
    ts.advance(Duration::from_secs(600));

    let park2 = ts2.login("박시험", "735190");
    let before = ts.door.count("today");
    let mut again = body.clone();
    again["receipt"] = receipt.clone();
    let v2 = ok(&post(&ts2, &park2, &again));
    assert_eq!(ts.door.count("today"), before, "입구에 묻지 않아요");
    assert_eq!(v2["flags"], json!(["replayed"]));
    assert_eq!(v2["done_at"], v["done_at"]);
    assert_eq!(v2["done_by"], "다산 김시험 · 창동");
    assert_eq!(v2["place"], v["place"]);
    // 다시 준 영수증은 처음 것과 같아요(`replayed`는 영수증에 넣지 않아요).
    assert_eq!(v2["receipt"], receipt);
    assert_eq!(state(&ts2, "0000001"), "out");
    let (actor, at): (String, i64) = ts2.read(|c| {
        c.query_row(
            "SELECT actor_name, at FROM events WHERE kind = 'unit_sold'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(actor, "김시험");
    assert_eq!(at, receipt["done_at"].as_i64().unwrap());
    let (name, replayed, device): (String, i64, Option<i64>) = ts2.read(|c| {
        c.query_row(
            "SELECT actor_name, flag_replayed, actor_device_id FROM actions",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!((name.as_str(), replayed, device), ("김시험", 1, None));
}

#[test]
fn replay_blocked_writes_replay_failed() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    // 되살린 서버(시험 도우미는 설정·위치·거래처만 옮겨요)에도 같은 재고가 있어요.
    let ts2 = ts.restored_copy();
    stock(&ts2, "창동", "0000001");
    let kim = kim_at(&ts, "창동");
    let body = ts.action_body("sell", &["0000001"], json!({}));
    let id = body["action_id"].as_str().unwrap().to_string();
    let v = ok(&post(&ts, &kim, &body));
    let park2 = ts2.login("박시험", "735190");
    ok(&ts2.app_action(&park2, "sell", &["0000001"], json!({})));
    let mut again = body.clone();
    again["receipt"] = v["receipt"].clone();
    let e = blocked(&post(&ts2, &park2, &again));
    assert_eq!(e["late"], false);
    let rows = checks(&ts2);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "replay_failed");
    assert_eq!(rows[0].1, id);
    assert_eq!(rows[0].3.as_deref(), Some("다산 김시험 · 창동"));
    assert_eq!(rows[0].4["request"]["action_id"], id);
    blocked(&post(&ts2, &park2, &again));
    assert_eq!(checks(&ts2).len(), 1);
}

#[test]
fn batch_receipt_as_action_receipt_is_new_action() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    let kim = kim_at(&ts, "창동");
    // 공용 폰의 사람 없는 열쇠.
    let r = ts.login_on(INSTALL_A, "이시험", "1357", None);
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

    // 같은 열쇠로 서명한 묶음 영수증을 붙여도 영수증 길을 타지 않아요.
    let mut body = ts.action_body("sell", &["0000001"], json!({}));
    let f = batch_receipt::ReceiptFields {
        batch_id: body["action_id"].as_str().unwrap().to_string(),
        name: "김시험".to_string(),
        gen: "g".to_string(),
        role: "staff".to_string(),
        display: "다산 김시험".to_string(),
        registered_at: at,
        place_id: seed::place_id(&ts, "창동"),
        flags: vec![],
        content_hash: goodphone_server::action::receipt::content_hash(&body),
    };
    let key = ts.state.settings.receipt_key();
    body["receipt"] = batch_receipt::to_json(&f, &batch_receipt::sign(&key, &f));
    let r = post(&ts, &nobody, &body);
    assert_eq!((r.status, r.code().as_str()), (403, "need_person"));
    assert_eq!(state(&ts, "0000001"), "stock");

    // 맞는 일 영수증이면 사람 없는 열쇠로도 다시 들어가요(영수증의 사람으로).
    let first = ts.action_body("sell", &["0000002"], json!({}));
    let v = ok(&post(&ts, &kim, &first));
    let other = ts.restored_copy();
    stock(&other, "창동", "0000002");
    let r = other.login_on(INSTALL_A, "이시험", "1357", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let nobody2 = r.json()["token"].as_str().unwrap().to_string();
    let device_id: i64 = other.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE install_id = ?1",
            [INSTALL_A],
            |r| r.get(0),
        )
        .unwrap()
    });
    other
        .write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    let mut again = first.clone();
    again["receipt"] = v["receipt"].clone();
    let v2 = ok(&post(&other, &nobody2, &again));
    assert_eq!(v2["flags"], json!(["replayed"]));
}
