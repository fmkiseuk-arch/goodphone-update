//! 이동: 보내기·받기·오는 중 판매·수령 변경·이관·보내기 취소와 받을 이동 목록(계획 2A Task 8 · 2단계 약속
//! 1-2·1-5·1-7·1-8·1-9·2-3·2-4 · 설계 6장).

use goodphone_server::action::moves::state_of;
use goodphone_server::events::{Actor, Role};
use goodphone_server::testkit::{seed, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const ACTIONS: &str = "/api/v1/actions";
const INCOMING: &str = "/api/v1/moves/incoming";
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
    assert_eq!(
        (r.status, r.code().as_str()),
        (409, "action_blocked"),
        "{}",
        String::from_utf8_lossy(&r.body)
    );
    r.json()["error"].clone()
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

fn post(ts: &TestServer, token: &str, body: &Value) -> Resp {
    ts.http().with_token(token).post(ACTIONS, body)
}

fn at(ts: &TestServer, name: &str, pin: &str, store: &str) -> String {
    ts.work_today(name, store);
    ts.login(name, pin)
}

fn pid(ts: &TestServer, name: &str) -> i64 {
    seed::place_id(ts, name)
}

/// 그 번호의 마지막 진짜 폰 (state, place_id, to_place_id, move_id).
fn unit(ts: &TestServer, number: &str) -> (String, i64, Option<i64>, Option<String>) {
    ts.read(|c| {
        c.query_row(
            "SELECT state, place_id, to_place_id, move_id FROM units
             WHERE number = ?1 AND test = 0 ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    })
}

/// 그 이동의 폰 결과(번호 차례).
fn results(ts: &TestServer, move_id: &str) -> Vec<Option<String>> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT mu.result FROM move_units mu JOIN units u ON u.unit_id = mu.unit_id
                 WHERE mu.move_id = ?1 ORDER BY u.number",
            )
            .unwrap();
        let rows = stmt.query_map([move_id], |r| r.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    })
}

fn move_state(ts: &TestServer, move_id: &str) -> &'static str {
    let rs = results(ts, move_id);
    let refs: Vec<Option<&str>> = rs.iter().map(|r| r.as_deref()).collect();
    state_of(&refs)
}

/// 그 일의 기록 (kind, place_id, data) — 기록 차례.
fn events_of(ts: &TestServer, action_id: &str) -> Vec<(String, i64, Value)> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT kind, place_id, data FROM events WHERE action_id = ?1 ORDER BY event_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([action_id], |r| {
                let data: Option<String> = r.get(2)?;
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    data.map_or(Value::Null, |d| serde_json::from_str(&d).unwrap()),
                ))
            })
            .unwrap();
        rows.map(Result::unwrap).collect()
    })
}

/// 확인할 것 (kind, action_id, place_id, reason, done_by).
fn checks(ts: &TestServer) -> Vec<(String, String, Option<i64>, Option<String>, Option<String>)> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT kind, action_id, place_id, reason, done_by FROM checks ORDER BY check_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .unwrap();
        rows.map(Result::unwrap).collect()
    })
}

fn send_body(ts: &TestServer, numbers: &[&str], to: &str) -> Value {
    ts.action_body("send", numbers, json!({ "to_place_id": pid(ts, to) }))
}

#[test]
fn send_makes_transit_move_and_move_units() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    stock(&ts, "창동", "0000004");
    stock(&ts, "본점", "0000003");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = send_body(&ts, &["0000001", "0000002"], "다산");
    let id = body["action_id"].as_str().unwrap().to_string();
    let v = ok(&post(&ts, &kim, &body));
    assert_eq!(v["move_id"], id);
    assert_eq!(v["phoneclick"], "이동");
    assert_eq!(v["count"], 2);
    assert_eq!(
        v["place"],
        json!({"place_id": pid(&ts, "창동"), "name": "창동"})
    );
    assert_eq!(
        v["to_place"],
        json!({"place_id": pid(&ts, "다산"), "name": "다산"})
    );
    assert_eq!(v["units"][0]["state"], "transit");
    assert_eq!(v["receipt"]["to_place_id"], pid(&ts, "다산"));
    for n in ["0000001", "0000002"] {
        assert_eq!(
            unit(&ts, n),
            (
                "transit".to_string(),
                pid(&ts, "창동"),
                Some(pid(&ts, "다산")),
                Some(id.clone())
            ),
            "{n}"
        );
    }
    let (from, to, count, sent_by): (i64, i64, i64, String) = ts.read(|c| {
        c.query_row(
            "SELECT from_place_id, to_place_id, unit_count, sent_by FROM moves WHERE move_id = ?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (from, to, count, sent_by.as_str()),
        (pid(&ts, "창동"), pid(&ts, "다산"), 2, "다산 김시험 · 창동")
    );
    assert_eq!(results(&ts, &id), vec![None, None]);
    assert_eq!(move_state(&ts, &id), "open");
    let evs = events_of(&ts, &id);
    assert_eq!(evs.len(), 2);
    for (kind, place, data) in &evs {
        assert_eq!(kind, "unit_sent");
        assert_eq!(*place, pid(&ts, "창동"));
        assert_eq!(data["to"], pid(&ts, "다산"));
        assert_eq!(data["move_id"], id);
    }

    // 본점에서 보내면 출고, 본점으로 보내면 회수.
    let park = ts.login("박시험", "735190");
    let v = ok(&post(&ts, &park, &send_body(&ts, &["0000003"], "창동")));
    assert_eq!(v["phoneclick"], "출고");
    let v = ok(&post(&ts, &kim, &send_body(&ts, &["0000004"], "본점")));
    assert_eq!(v["phoneclick"], "회수");
}

#[test]
fn send_rules_400() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "다산", "0000002");
    let kim = at(&ts, "김시험", "0420", "창동");
    let none = ts.action_body("send", &["0000001"], json!({}));
    bad(&post(&ts, &kim, &none), "to_place_id");
    bad(
        &post(&ts, &kim, &send_body(&ts, &["0000001"], "창동")),
        "to_place_id",
    );
    let unused = ts.action_body("send", &["0000001"], json!({ "to_place_id": 999 }));
    bad(&post(&ts, &kim, &unused), "to_place_id");
    // 개통실이 두 위치의 폰을 한 번에 보내면 400 `units`.
    let park = ts.login("박시험", "735190");
    bad(
        &post(&ts, &park, &send_body(&ts, &["0000001", "0000002"], "본점")),
        "units",
    );
    assert_eq!(unit(&ts, "0000001").0, "stock");
    assert_eq!(unit(&ts, "0000002").0, "stock");
}

/// 최종 점검 SRVSTOCK-2: 개통실에는 어느 매장 폰이든 '우리 매장 재고' 한 줄로 보여서, 위치가 섞인 채 보내면 '보낸 내용이
/// 맞지 않아요'만 나오고 무엇이 틀렸는지 알 길이 없었어요. 까닭과 할 일을 글로 말해요(코드와 칸은 그대로).
#[test]
fn send_refusals_say_where_the_phones_are() {
    let ts = TestServer::start();
    for number in ["0000001", "0000002", "0000003"] {
        stock(&ts, "본점", number);
    }
    stock(&ts, "창동", "0000004");
    stock(&ts, "다산", "0000005");
    let park = ts.login("박시험", "735190");
    let message = |r: &Resp, field: &str| {
        bad(r, field);
        r.json()["error"]["message"].as_str().unwrap().to_string()
    };
    // 많은 곳부터, 같으면 이름 차례로 말해요.
    let all = ["0000004", "0000001", "0000005", "0000002", "0000003"];
    let r = post(&ts, &park, &send_body(&ts, &all[..2], "다산"));
    assert_eq!(
        message(&r, "units"),
        "보내는 폰의 위치가 서로 달라요: 본점 1대 · 창동 1대. 위치가 같은 폰끼리 나눠 보내 주세요"
    );
    let r = post(&ts, &park, &send_body(&ts, &all, "창동"));
    assert_eq!(
        message(&r, "units"),
        "보내는 폰의 위치가 서로 달라요: 본점 3대 · 다산 1대 · 창동 1대. 위치가 같은 폰끼리 나눠 보내 주세요"
    );
    let r = post(&ts, &park, &send_body(&ts, &["0000004"], "창동"));
    assert_eq!(message(&r, "to_place_id"), "받을 곳이 지금 위치와 같아요");
    // 매장 직원이 지금 매장으로 보내도 같은 글이에요.
    let kim = at(&ts, "김시험", "0420", "창동");
    let r = post(&ts, &kim, &send_body(&ts, &["0000004"], "창동"));
    assert_eq!(message(&r, "to_place_id"), "받을 곳이 지금 위치와 같아요");
    // 받을 곳이 빠졌거나 쓰지 않는 위치면 앱이 잘못 보낸 것이라 예전 글 그대로예요.
    let none = ts.action_body("send", &["0000001"], json!({}));
    let r = post(&ts, &park, &none);
    assert_eq!(message(&r, "to_place_id"), "보낸 내용이 맞지 않아요");
    for number in all {
        assert_eq!(unit(&ts, number).0, "stock", "{number}");
    }
}

#[test]
fn receive_at_destination_then_move_done() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = send_body(&ts, &["0000001"], "다산");
    let move_id = body["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &kim, &body));
    let lee = at(&ts, "이시험", "1357", "다산");
    let recv = ts.action_body("receive", &["0000001"], json!({}));
    let rid = recv["action_id"].as_str().unwrap().to_string();
    let v = ok(&post(&ts, &lee, &recv));
    assert_eq!(v["units"][0]["state"], "stock");
    assert!(v.get("move_id").is_none(), "받기 답에는 move_id가 없어요");
    assert_eq!(
        unit(&ts, "0000001"),
        ("stock".to_string(), pid(&ts, "다산"), None, None)
    );
    assert_eq!(results(&ts, &move_id), vec![Some("received".to_string())]);
    assert_eq!(move_state(&ts, &move_id), "done");
    let evs = events_of(&ts, &rid);
    assert_eq!(evs.len(), 1);
    assert_eq!(evs[0].0, "unit_received");
    assert_eq!(evs[0].1, pid(&ts, "다산"));
    assert_eq!(evs[0].2["from"], pid(&ts, "창동"));
    // 다 받은 이동은 받을 목록에 없어요.
    let v = ok(&ts.http().with_token(&lee).get(INCOMING));
    assert_eq!(v["moves"], json!([]));
}

#[test]
fn partial_receive_lists_left() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    let model = seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::set_unit(&ts, "0000002", &format!("model_id = {model}"));
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = send_body(&ts, &["0000001", "0000002"], "다산");
    let move_id = body["action_id"].as_str().unwrap().to_string();
    let sent = ok(&post(&ts, &kim, &body));
    let lee = at(&ts, "이시험", "1357", "다산");
    ok(&ts.app_action(&lee, "receive", &["0000001"], json!({})));
    assert_eq!(move_state(&ts, &move_id), "partial");

    let v = ok(&ts.http().with_token(&lee).get(INCOMING));
    assert_eq!(
        v["place"],
        json!({"place_id": pid(&ts, "다산"), "name": "다산"})
    );
    let moves = v["moves"].as_array().unwrap();
    assert_eq!(moves.len(), 1);
    let m = &moves[0];
    assert_eq!(m["move_id"], move_id);
    assert_eq!(m["phoneclick"], "이동");
    assert_eq!(
        m["from"],
        json!({"place_id": pid(&ts, "창동"), "name": "창동"})
    );
    assert_eq!(
        m["to"],
        json!({"place_id": pid(&ts, "다산"), "name": "다산"})
    );
    assert_eq!(m["sent_at"], sent["done_at"]);
    assert_eq!(m["sent_by"], "다산 김시험 · 창동");
    assert_eq!(
        (m["count"].as_i64(), m["left"].as_i64()),
        (Some(2), Some(1))
    );
    assert_eq!(m["days"], 0);
    assert_eq!(m["state"], "partial");
    let units = m["units"].as_array().unwrap();
    assert_eq!(units.len(), 2);
    let one = units.iter().find(|u| u["number"] == "0000001").unwrap();
    let two = units.iter().find(|u| u["number"] == "0000002").unwrap();
    assert_eq!(one["result"], "received");
    assert_eq!(one["brand"], "samsung");
    assert_eq!(one["model"], Value::Null);
    assert_eq!(two["result"], Value::Null);
    assert_eq!(two["model"]["model_name"], "SM-A175N_128G");
}

#[test]
fn sell_from_incoming_records_receive_and_sale() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = send_body(&ts, &["0000001"], "다산");
    let move_id = body["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &kim, &body));
    let lee = at(&ts, "이시험", "1357", "다산");
    let sell = ts.action_body("sell", &["0000001"], json!({}));
    let sid = sell["action_id"].as_str().unwrap().to_string();
    let v = ok(&post(&ts, &lee, &sell));
    assert_eq!(v["units"][0]["state"], "out");
    let (state, place, to, mid) = unit(&ts, "0000001");
    assert_eq!(
        (state.as_str(), place, to, mid),
        ("out", pid(&ts, "다산"), None, None)
    );
    let kinds: Vec<(String, i64)> = events_of(&ts, &sid)
        .into_iter()
        .map(|(k, p, _)| (k, p))
        .collect();
    assert_eq!(
        kinds,
        vec![
            ("unit_received".to_string(), pid(&ts, "다산")),
            ("unit_sold".to_string(), pid(&ts, "다산"))
        ]
    );
    assert_eq!(results(&ts, &move_id), vec![Some("sold".to_string())]);
    assert_eq!(move_state(&ts, &move_id), "done");
    let (out_kind, prev_state, prev_place): (String, String, i64) = ts.read(|c| {
        c.query_row(
            "SELECT out_kind, prev_state, prev_place_id FROM units WHERE number = '0000001'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (out_kind.as_str(), prev_state.as_str(), prev_place),
        ("sale", "stock", pid(&ts, "다산"))
    );
}

#[test]
fn receive_other_needs_reason_and_creates_check() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = send_body(&ts, &["0000001"], "다산");
    let move_id = body["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &kim, &body));
    let lee = at(&ts, "이시험", "1357", "사무실(왕)");
    let no_reason = ts.action_body("receive_other", &["0000001"], json!({}));
    bad(&post(&ts, &lee, &no_reason), "reason");
    let other = ts.action_body(
        "receive_other",
        &["0000001"],
        json!({ "reason": "본점으로 잘못 왔어요" }),
    );
    let oid = other["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &lee, &other));
    assert_eq!(
        unit(&ts, "0000001"),
        ("stock".to_string(), pid(&ts, "본점"), None, None)
    );
    assert_eq!(
        results(&ts, &move_id),
        vec![Some("received_other".to_string())]
    );
    assert_eq!(move_state(&ts, &move_id), "done_diff");
    let rows = checks(&ts);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "receive_other");
    assert_eq!(rows[0].1, oid);
    assert_eq!(rows[0].2, Some(pid(&ts, "본점")));
    assert_eq!(rows[0].3.as_deref(), Some("본점으로 잘못 왔어요"));
    let evs = events_of(&ts, &oid);
    assert_eq!(evs[0].0, "unit_received_other");
    assert_eq!(evs[0].1, pid(&ts, "본점"));
    assert_eq!(evs[0].2["from"], pid(&ts, "창동"));
    assert_eq!(evs[0].2["to"], pid(&ts, "다산"));
}

#[test]
fn office_receive_elsewhere_must_be_receive_other() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    ok(&post(&ts, &kim, &send_body(&ts, &["0000001"], "다산")));
    let park = ts.login("박시험", "735190");
    let recv = ts.action_body(
        "receive",
        &["0000001"],
        json!({ "place_id": pid(&ts, "본점") }),
    );
    let e = blocked(&post(&ts, &park, &recv));
    assert_eq!(e["units"][0]["can"], json!(["receive_other"]));
    // 위치를 안 보내면 받을 곳(다산)에서 받아요.
    ok(&ts.app_action(&park, "receive", &["0000001"], json!({})));
    assert_eq!(
        unit(&ts, "0000001"),
        ("stock".to_string(), pid(&ts, "다산"), None, None)
    );
}

#[test]
fn take_over_stock_and_pending_then_confirm_at_new_place() {
    let ts = TestServer::start();
    let batch = seed::batch(
        &ts,
        "다산",
        "pending",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    stock(&ts, "다산", "0000002");
    // 확인할 수 있는 묶음(거래처·모델·통신사가 있어요).
    let model = seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let supplier = seed::supplier_id(&ts, "시험거래처");
    seed::set_unit(
        &ts,
        "0000001",
        &format!("model_id = {model}, carrier = 'SKT'"),
    );
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
            rusqlite::params![batch, supplier],
        )
    })
    .unwrap();
    let kim = at(&ts, "김시험", "0420", "창동");
    let no_reason = ts.action_body("take_over", &["0000001"], json!({}));
    bad(&post(&ts, &kim, &no_reason), "reason");
    let take = ts.action_body(
        "take_over",
        &["0000001", "0000002"],
        json!({ "reason": "창동으로 옮겨 왔어요" }),
    );
    let tid = take["action_id"].as_str().unwrap().to_string();
    let v = ok(&post(&ts, &kim, &take));
    assert_eq!(v["units"][0]["state"], "pending");
    assert_eq!(v["units"][1]["state"], "stock");
    assert_eq!(unit(&ts, "0000001").0, "pending");
    assert_eq!(unit(&ts, "0000001").1, pid(&ts, "창동"));
    assert_eq!(
        unit(&ts, "0000002"),
        ("stock".to_string(), pid(&ts, "창동"), None, None)
    );
    let rows = checks(&ts);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "take_over");
    assert_eq!(rows[0].2, Some(pid(&ts, "창동")));
    let evs = events_of(&ts, &tid);
    assert_eq!(evs.len(), 2);
    for (kind, place, data) in &evs {
        assert_eq!(kind, "unit_taken_over");
        assert_eq!(*place, pid(&ts, "창동"));
        assert_eq!(data["from"], pid(&ts, "다산"));
    }
    // 그 묶음을 확인하면 그 폰은 새 위치(창동)의 재고예요.
    let r = ts
        .pc_office("박시험")
        .post(&format!("/pc/api/batches/{batch}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        unit(&ts, "0000001"),
        ("stock".to_string(), pid(&ts, "창동"), None, None)
    );
}

#[test]
fn cancel_send_by_sender_and_office_only() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    let kim = at(&ts, "김시험", "0420", "창동");
    let body = send_body(&ts, &["0000001", "0000002"], "다산");
    let move_id = body["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &kim, &body));
    let reason = json!({ "reason": "잘못 보냈어요" });
    // 받는 매장 직원은 못 해요(그 줄은 받기·판매).
    let lee = at(&ts, "이시험", "1357", "다산");
    let e = blocked(&ts.app_action(&lee, "cancel_send", &["0000001"], reason.clone()));
    assert_eq!(e["units"][0]["can"], json!(["receive", "sell"]));
    // 사유 없으면 400.
    let none = ts.action_body("cancel_send", &["0000001"], json!({}));
    bad(&post(&ts, &kim, &none), "reason");
    // 보낸 매장 직원.
    let cancel = ts.action_body("cancel_send", &["0000001"], reason.clone());
    let cid = cancel["action_id"].as_str().unwrap().to_string();
    let v = ok(&post(&ts, &kim, &cancel));
    assert_eq!(v["units"][0]["state"], "stock");
    assert_eq!(
        unit(&ts, "0000001"),
        ("stock".to_string(), pid(&ts, "창동"), None, None)
    );
    let evs = events_of(&ts, &cid);
    assert_eq!(evs[0].0, "send_cancelled");
    assert_eq!(evs[0].1, pid(&ts, "창동"));
    assert_eq!(evs[0].2["to"], pid(&ts, "다산"));
    // 개통실.
    let park = ts.login("박시험", "735190");
    ok(&ts.app_action(&park, "cancel_send", &["0000002"], reason));
    assert_eq!(
        unit(&ts, "0000002"),
        ("stock".to_string(), pid(&ts, "창동"), None, None)
    );
    assert_eq!(
        results(&ts, &move_id),
        vec![Some("cancelled".to_string()), Some("cancelled".to_string())]
    );
    assert_eq!(move_state(&ts, &move_id), "cancelled");
}

#[test]
fn move_state_table() {
    assert_eq!(state_of(&[None, None]), "open");
    assert_eq!(state_of(&[Some("received"), None]), "partial");
    assert_eq!(state_of(&[Some("received"), Some("sold")]), "done");
    assert_eq!(
        state_of(&[Some("cancelled"), Some("cancelled")]),
        "cancelled"
    );
    assert_eq!(
        state_of(&[Some("received"), Some("cancelled")]),
        "done_diff"
    );
    assert_eq!(state_of(&[Some("received_other")]), "done_diff");
}

#[test]
fn receive_before_send_then_retry_resolves() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let lee = at(&ts, "이시험", "1357", "다산");
    let then = ts.state.clock.now_ms() - FORTY_MIN;
    let recv = ts.action_body("receive", &["0000001"], json!({ "done_at": then }));
    let e = blocked(&post(&ts, &lee, &recv));
    assert_eq!(e["late"], true);
    let rows = checks(&ts);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "late_conflict");

    let kim = at(&ts, "김시험", "0420", "창동");
    ok(&post(&ts, &kim, &send_body(&ts, &["0000001"], "다산")));
    ts.advance(Duration::from_secs(300));
    let v = ok(&post(&ts, &lee, &recv));
    assert_eq!(v["flags"], json!(["late"]));
    assert_eq!(
        unit(&ts, "0000001"),
        ("stock".to_string(), pid(&ts, "다산"), None, None)
    );
    let rows = checks(&ts);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].4.as_deref(), Some("서버"));
}

/// 시험 이동 하나를 바로 넣어요(시험 폰을 `from`에서 `to`로).
fn plant_test_move(ts: &TestServer, from: &str, to: &str, number: &str) -> String {
    seed::test_batch(
        ts,
        from,
        "stock",
        &[("samsung", number, None)],
        "2026-12-01",
    );
    let move_id = "00000000-0000-4000-8000-0000000000aa".to_string();
    let (from, to) = (pid(ts, from), pid(ts, to));
    let now = ts.state.clock.now_ms();
    let id = move_id.clone();
    ts.write(|tx| {
        let uid: i64 = tx.query_row(
            "SELECT unit_id FROM units WHERE number = ?1 AND test = 1",
            [number],
            |r| r.get(0),
        )?;
        tx.execute(
            "UPDATE units SET state = 'transit', to_place_id = ?2, move_id = ?3 WHERE unit_id = ?1",
            rusqlite::params![uid, to, id],
        )?;
        tx.execute(
            "INSERT INTO moves(move_id, from_place_id, to_place_id, unit_count, sent_at, sent_by, test)
             VALUES (?1, ?2, ?3, 1, ?4, '다산 테스트', 1)",
            rusqlite::params![id, from, to, now],
        )?;
        tx.execute(
            "INSERT INTO move_units(move_id, unit_id) VALUES (?1, ?2)",
            rusqlite::params![id, uid],
        )?;
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap();
    move_id
}

#[test]
fn incoming_rules() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "다산", "0000002");
    let kim = at(&ts, "김시험", "0420", "창동");
    let a = send_body(&ts, &["0000001"], "다산");
    let a_id = a["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &kim, &a));
    ts.advance(Duration::from_secs(60));
    let lee = at(&ts, "이시험", "1357", "다산");
    let b = send_body(&ts, &["0000002"], "창동");
    let b_id = b["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &lee, &b));
    let c_id = plant_test_move(&ts, "다산", "창동", "0000003");

    let ids = |v: &Value| -> Vec<String> {
        v["moves"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["move_id"].as_str().unwrap().to_string())
            .collect()
    };
    // 직원: 근무 위치로 오는 진짜 이동만.
    let v = ok(&ts.http().with_token(&kim).get(INCOMING));
    assert_eq!(v["place"]["name"], "창동");
    assert_eq!(ids(&v), vec![b_id.clone()]);
    let v = ok(&ts.http().with_token(&lee).get(INCOMING));
    assert_eq!(ids(&v), vec![a_id.clone()]);
    // 개통실: 진짜 이동 전부, 오래된 것부터.
    let park = ts.login("박시험", "735190");
    let v = ok(&ts.http().with_token(&park).get(INCOMING));
    assert_eq!(v["place"], Value::Null);
    assert_eq!(ids(&v), vec![a_id, b_id]);
    // 시험 사람: 시험 이동만.
    let tester = at(&ts, "테스트", "2468", "창동");
    let v = ok(&ts.http().with_token(&tester).get(INCOMING));
    assert_eq!(ids(&v), vec![c_id]);
}

#[test]
fn incoming_needs_person_and_known_place() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    ok(&post(&ts, &kim, &send_body(&ts, &["0000001"], "다산")));
    // 출근 안 한 사람은 근무 위치를 몰라서 비어요.
    let free = ts.login("테스트", "2468");
    let v = ok(&ts.http().with_token(&free).get(INCOMING));
    assert_eq!(v, json!({"place": null, "moves": []}));
    // 사람 없는 열쇠는 403.
    let r = ts.login_on(INSTALL_A, "이시험", "1357", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let token = r.json()["token"].as_str().unwrap().to_string();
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
    let now = ts.state.clock.now_ms();
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, now))
        .unwrap();
    let r = ts.http().with_token(&token).get(INCOMING);
    assert_eq!((r.status, r.code().as_str()), (403, "need_person"));
}
