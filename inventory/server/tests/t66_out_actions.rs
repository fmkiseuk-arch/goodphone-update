//! 나감 일: 철회 재입고(앱)와 PC 한 대 버튼 — 반품·분실·보내기 취소·나감 취소·위치 고치기(계획 2A Task 9 ·
//! 2단계 약속 1-2·1-7·1-9·3-1 · 설계 3-1·7장).

use goodphone_server::action::moves::state_of;
use goodphone_server::testkit::{seed, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const ACTIONS: &str = "/api/v1/actions";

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

fn err(r: &Resp, status: u16, code: &str) -> Value {
    assert_eq!(
        (r.status, r.code().as_str()),
        (status, code),
        "{}",
        String::from_utf8_lossy(&r.body)
    );
    r.json()["error"].clone()
}

fn at(ts: &TestServer, name: &str, pin: &str, store: &str) -> String {
    ts.work_today(name, store);
    ts.login(name, pin)
}

fn pid(ts: &TestServer, name: &str) -> i64 {
    seed::place_id(ts, name)
}

/// 그 번호의 마지막 진짜 폰 번호.
fn uid(ts: &TestServer, number: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE number = ?1 AND test = 0 ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| r.get(0),
        )
        .unwrap()
    })
}

/// 폰 한 대 (state, place_id, out_kind, last_action_id).
fn unit_by_id(ts: &TestServer, unit_id: i64) -> (String, i64, Option<String>, Option<String>) {
    ts.read(|c| {
        c.query_row(
            "SELECT state, place_id, out_kind, last_action_id FROM units WHERE unit_id = ?1",
            [unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    })
}

fn unit(ts: &TestServer, number: &str) -> (String, i64, Option<String>, Option<String>) {
    unit_by_id(ts, uid(ts, number))
}

fn pc_post(ts: &TestServer, admin: bool, unit_id: i64, verb: &str, body: Value) -> Resp {
    let http = if admin {
        ts.pc_admin()
    } else {
        ts.pc_office("박시험")
    };
    http.post(&format!("/pc/api/units/{unit_id}/{verb}"), &body)
}

/// 그 일의 기록 (kind, place_id, data).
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

fn move_state(ts: &TestServer, move_id: &str) -> (Vec<Option<String>>, &'static str) {
    let rs: Vec<Option<String>> = ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT mu.result FROM move_units mu JOIN units u ON u.unit_id = mu.unit_id
                 WHERE mu.move_id = ?1 ORDER BY u.number",
            )
            .unwrap();
        let rows = stmt.query_map([move_id], |r| r.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    });
    let refs: Vec<Option<&str>> = rs.iter().map(|r| r.as_deref()).collect();
    let state = state_of(&refs);
    (rs, state)
}

fn checks_of(ts: &TestServer, kind: &str) -> Vec<(String, Option<i64>, Option<String>)> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT action_id, place_id, reason FROM checks WHERE kind = ?1 ORDER BY check_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([kind], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap();
        rows.map(Result::unwrap).collect()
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

#[test]
fn pc_return_defaults_supplier_and_records() {
    let ts = TestServer::start();
    let batch = seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    let supplier = seed::supplier_id(&ts, "시험거래처");
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
            rusqlite::params![batch, supplier],
        )
    })
    .unwrap();
    let id = uid(&ts, "0000001");
    // 사유는 꼭.
    err(
        &pc_post(&ts, false, id, "return", json!({})),
        400,
        "bad_request",
    );
    let v = ok(&pc_post(
        &ts,
        false,
        id,
        "return",
        json!({ "reason": "초기 불량 반품" }),
    ));
    assert_eq!(v["unit_id"], id);
    assert_eq!(v["state"], "out");
    assert_eq!(v["out_kind"], "return");
    let (state, place, out_kind, last) = unit_by_id(&ts, id);
    assert_eq!(
        (state.as_str(), place, out_kind.as_deref()),
        ("out", pid(&ts, "창동"), Some("return"))
    );
    let action_id = last.expect("마지막 일");
    let (kind, source, role, reason, count): (String, String, String, String, i64) = ts.read(|c| {
        c.query_row(
            "SELECT kind, source, actor_role, reason, unit_count FROM actions WHERE action_id = ?1",
            [&action_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (
            kind.as_str(),
            source.as_str(),
            role.as_str(),
            reason.as_str(),
            count
        ),
        ("return", "pc", "office", "초기 불량 반품", 1)
    );
    let evs = events_of(&ts, &action_id);
    assert_eq!(evs.len(), 1);
    assert_eq!(evs[0].0, "unit_returned");
    assert_eq!(evs[0].1, pid(&ts, "창동"));
    assert_eq!(evs[0].2["supplier_id"], supplier);
}

#[test]
fn pc_lost_from_transit_closes_move_unit() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    let kim = at(&ts, "김시험", "0420", "창동");
    let send = ts.action_body(
        "send",
        &["0000001", "0000002"],
        json!({ "to_place_id": pid(&ts, "다산") }),
    );
    let move_id = send["action_id"].as_str().unwrap().to_string();
    ok(&ts.http().with_token(&kim).post(ACTIONS, &send));
    let lee = at(&ts, "이시험", "1357", "다산");
    ok(&ts.app_action(&lee, "receive", &["0000002"], json!({})));
    let id = uid(&ts, "0000001");
    ok(&pc_post(
        &ts,
        false,
        id,
        "lost",
        json!({ "reason": "택배 분실" }),
    ));
    let (to, mid, prev_state, prev_place): (Option<i64>, Option<String>, String, i64) =
        ts.read(|c| {
            c.query_row(
                "SELECT to_place_id, move_id, prev_state, prev_place_id FROM units WHERE unit_id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
        });
    assert_eq!(
        (to, mid, prev_state.as_str(), prev_place),
        (None, None, "transit", pid(&ts, "창동"))
    );
    assert_eq!(unit_by_id(&ts, id).2.as_deref(), Some("lost"));
    let (results, state) = move_state(&ts, &move_id);
    assert_eq!(
        results,
        vec![Some("lost".to_string()), Some("received".to_string())]
    );
    assert_eq!(state, "done_diff");
}

#[test]
fn revive_sale_and_lost_with_reason_creates_check() {
    let ts = TestServer::start();
    for n in ["0000001", "0000002", "0000003"] {
        stock(&ts, "다산", n);
    }
    seed::mark_out(&ts, "0000001", "sale", true);
    seed::mark_out(&ts, "0000002", "lost", true);
    seed::mark_out(&ts, "0000003", "return", true);
    let kim = at(&ts, "김시험", "0420", "창동");
    let none = ts.action_body("revive", &["0000001"], json!({}));
    err(
        &ts.http().with_token(&kim).post(ACTIONS, &none),
        400,
        "bad_request",
    );
    let body = ts.action_body(
        "revive",
        &["0000001", "0000002"],
        json!({ "reason": "개통 철회" }),
    );
    let action_id = body["action_id"].as_str().unwrap().to_string();
    let v = ok(&ts.http().with_token(&kim).post(ACTIONS, &body));
    assert_eq!(v["units"][0]["state"], "stock");
    assert_eq!(v["units"][1]["state"], "stock");
    let (state, place, out_kind, _) = unit(&ts, "0000001");
    // 마지막 나감 기록(종류)은 그대로 둬요.
    assert_eq!(
        (state.as_str(), place, out_kind.as_deref()),
        ("stock", pid(&ts, "창동"), Some("sale"))
    );
    assert_eq!(unit(&ts, "0000002").0, "stock");
    let rows = checks_of(&ts, "revive");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, action_id);
    assert_eq!(rows[0].1, Some(pid(&ts, "창동")));
    assert_eq!(rows[0].2.as_deref(), Some("개통 철회"));
    let evs = events_of(&ts, &action_id);
    assert_eq!(evs.len(), 2);
    assert_eq!(evs[0].0, "unit_revived");
    assert_eq!(evs[0].1, pid(&ts, "창동"));
    assert_eq!(evs[0].2["from"], pid(&ts, "다산"));
    // 반품한 폰은 철회 재입고가 안 돼요.
    let e = err(
        &ts.app_action(
            &kim,
            "revive",
            &["0000003"],
            json!({ "reason": "개통 철회" }),
        ),
        409,
        "action_blocked",
    );
    assert_eq!(e["units"][0]["group"], "out_returned");
}

#[test]
fn revive_unconfirmed_goes_pending() {
    let ts = TestServer::start();
    let batch = seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    let kim = at(&ts, "김시험", "0420", "창동");
    ok(&ts.app_action(&kim, "sell", &["0000001"], json!({})));
    assert_eq!(batch_state(&ts, &batch), "pending");
    let v = ok(&ts.app_action(
        &kim,
        "revive",
        &["0000001"],
        json!({ "reason": "개통 철회" }),
    ));
    assert_eq!(v["units"][0]["state"], "pending");
    assert_eq!(unit(&ts, "0000001").0, "pending");
    assert_eq!(batch_state(&ts, &batch), "pending");
}

#[test]
fn revive_blocked_when_number_alive() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    seed::mark_out(&ts, "0000001", "sale", true);
    // 같은 번호가 다시 입고돼 다산에 살아 있어요.
    stock(&ts, "다산", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let e = err(
        &ts.app_action(
            &kim,
            "revive",
            &["0000001"],
            json!({ "reason": "개통 철회" }),
        ),
        409,
        "action_blocked",
    );
    // 어디에 살아 있는지 그대로 말해요(같은 매장이어도 '다른 곳'이라 하지 않아요, 전체 점검 2A-3).
    assert_eq!(e["units"][0]["message"], "다산 재고예요");
    stock(&ts, "창동", "0000002");
    seed::mark_out(&ts, "0000002", "sale", true);
    stock(&ts, "창동", "0000002");
    let e = err(
        &ts.app_action(
            &kim,
            "revive",
            &["0000002"],
            json!({ "reason": "개통 철회" }),
        ),
        409,
        "action_blocked",
    );
    assert_eq!(e["units"][0]["message"], "창동 재고예요");
}

#[test]
fn cancel_out_restores_previous_state() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    let batch = seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000003", None)],
        "2026-12-01",
    );
    let kim = at(&ts, "김시험", "0420", "창동");
    let reason = json!({ "reason": "잘못 처리했어요" });

    // 고객분출에서 판매 → 나감 취소 → 고객분출(같은 위치).
    ok(&ts.app_action(&kim, "customer_out", &["0000001"], json!({})));
    ok(&ts.app_action(&kim, "sell", &["0000001"], json!({})));
    let one = uid(&ts, "0000001");
    let v = ok(&pc_post(&ts, true, one, "cancel-out", reason.clone()));
    assert_eq!(v["state"], "customer_out");
    let (state, place, _, last) = unit_by_id(&ts, one);
    assert_eq!((state.as_str(), place), ("customer_out", pid(&ts, "창동")));
    let evs = events_of(&ts, &last.unwrap());
    assert_eq!(evs[0].0, "out_cancelled");
    assert_eq!(evs[0].1, pid(&ts, "창동"));

    // 이동중에서 분실 → 나감 취소 → 보낸 곳 재고, 결과 취소.
    let send = ts.action_body(
        "send",
        &["0000002"],
        json!({ "to_place_id": pid(&ts, "다산") }),
    );
    let move_id = send["action_id"].as_str().unwrap().to_string();
    ok(&ts.http().with_token(&kim).post(ACTIONS, &send));
    let two = uid(&ts, "0000002");
    ok(&pc_post(&ts, false, two, "lost", reason.clone()));
    ok(&pc_post(&ts, true, two, "cancel-out", reason.clone()));
    assert_eq!(unit_by_id(&ts, two).0, "stock");
    assert_eq!(unit_by_id(&ts, two).1, pid(&ts, "창동"));
    assert_eq!(
        move_state(&ts, &move_id),
        (vec![Some("cancelled".to_string())], "cancelled")
    );

    // 확인 전 판매 → 나감 취소 → 확인대기.
    ok(&ts.app_action(&kim, "sell", &["0000003"], json!({})));
    let three = uid(&ts, "0000003");
    ok(&pc_post(&ts, true, three, "cancel-out", reason));
    assert_eq!(unit_by_id(&ts, three).0, "pending");
    assert_eq!(batch_state(&ts, &batch), "pending");
}

#[test]
fn cancel_out_admin_only() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    seed::mark_out(&ts, "0000001", "sale", true);
    let id = uid(&ts, "0000001");
    err(
        &pc_post(
            &ts,
            false,
            id,
            "cancel-out",
            json!({ "reason": "잘못 처리했어요" }),
        ),
        403,
        "forbidden",
    );
    assert_eq!(unit_by_id(&ts, id).0, "out");
}

#[test]
fn cancel_out_number_alive_409() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    seed::mark_out(&ts, "0000001", "sale", true);
    let old = uid(&ts, "0000001");
    stock(&ts, "다산", "0000001");
    let e = err(
        &pc_post(
            &ts,
            true,
            old,
            "cancel-out",
            json!({ "reason": "잘못 처리했어요" }),
        ),
        409,
        "number_alive",
    );
    let units = e["units"].as_array().unwrap();
    assert_eq!(units.len(), 1);
    assert_eq!(units[0]["number"], "0000001");
    assert_eq!(unit_by_id(&ts, old).0, "out");
}

/// 최종 점검 NEWEYE-3: 나갔다가 다시 들어와 또 나간 번호는 기록이 둘이에요. 옛 기록의 [나감 취소]는 손님이 가진 폰을 재고로
/// 되살려서, 가장 새 기록에서만 돼요.
#[test]
fn cancel_out_only_on_the_newest_record_of_a_number() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    seed::mark_out(&ts, "0000001", "return", true);
    let old = uid(&ts, "0000001");
    stock(&ts, "다산", "0000001");
    ts.advance(Duration::from_secs(60));
    seed::mark_out(&ts, "0000001", "sale", true);
    let new = uid(&ts, "0000001");
    assert_ne!(old, new);
    let cancel = |id: i64| {
        pc_post(
            &ts,
            true,
            id,
            "cancel-out",
            json!({ "reason": "잘못 처리했어요" }),
        )
    };
    let e = err(&cancel(old), 409, "bad_state");
    assert_eq!(
        e["message"],
        "이 번호는 뒤에 다시 들어와 나간 기록이 있어요. 가장 새 기록에서 해 주세요"
    );
    assert_eq!(unit_by_id(&ts, old).0, "out");
    assert_eq!(unit_by_id(&ts, new).0, "out");
    ok(&cancel(new));
    assert_eq!(unit_by_id(&ts, old).0, "out");
    assert_eq!(unit_by_id(&ts, new).0, "stock");
}

#[test]
fn fix_place_moves_stock_and_pending() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    let one = uid(&ts, "0000001");
    let two = uid(&ts, "0000002");
    let before: i64 = ts.read(|c| {
        c.query_row(
            "SELECT state_at FROM units WHERE unit_id = ?1",
            [one],
            |r| r.get(0),
        )
        .unwrap()
    });
    ts.advance(Duration::from_secs(60));
    let dasan = pid(&ts, "다산");
    err(
        &pc_post(&ts, false, one, "place", json!({ "place_id": dasan })),
        400,
        "bad_request",
    );
    let e = err(
        &pc_post(
            &ts,
            false,
            one,
            "place",
            json!({ "place_id": 999, "reason": "잘못 넣었어요" }),
        ),
        400,
        "bad_request",
    );
    assert_eq!(e["field"], "place_id");
    let v = ok(&pc_post(
        &ts,
        false,
        one,
        "place",
        json!({ "place_id": dasan, "reason": "잘못 넣었어요" }),
    ));
    assert_eq!(v["place_id"], dasan);
    let (state, place, _, last) = unit_by_id(&ts, one);
    assert_eq!((state.as_str(), place), ("stock", dasan));
    let after: i64 = ts.read(|c| {
        c.query_row(
            "SELECT state_at FROM units WHERE unit_id = ?1",
            [one],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(after, before + 60_000);
    let evs = events_of(&ts, &last.unwrap());
    assert_eq!(evs[0].0, "unit_place_fixed");
    assert_eq!(evs[0].1, dasan);
    assert_eq!(evs[0].2["from"], pid(&ts, "창동"));
    // 같은 위치면 409.
    err(
        &pc_post(
            &ts,
            false,
            one,
            "place",
            json!({ "place_id": dasan, "reason": "잘못 넣었어요" }),
        ),
        409,
        "bad_state",
    );
    // 확인대기도 옮겨요.
    ok(&pc_post(
        &ts,
        false,
        two,
        "place",
        json!({ "place_id": dasan, "reason": "잘못 넣었어요" }),
    ));
    assert_eq!(unit_by_id(&ts, two).0, "pending");
    assert_eq!(unit_by_id(&ts, two).1, dasan);
}

#[test]
fn wrong_state_is_bad_state() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    stock(&ts, "창동", "0000002");
    seed::mark_out(&ts, "0000001", "sale", true);
    let out = uid(&ts, "0000001");
    let live = uid(&ts, "0000002");
    let reason = json!({ "reason": "시험" });
    err(
        &pc_post(&ts, false, out, "return", reason.clone()),
        409,
        "bad_state",
    );
    err(
        &pc_post(&ts, false, out, "lost", reason.clone()),
        409,
        "bad_state",
    );
    err(
        &pc_post(
            &ts,
            false,
            out,
            "place",
            json!({ "place_id": pid(&ts, "다산"), "reason": "시험" }),
        ),
        409,
        "bad_state",
    );
    err(
        &pc_post(&ts, false, live, "cancel-send", reason.clone()),
        409,
        "bad_state",
    );
    err(
        &pc_post(&ts, true, live, "cancel-out", reason.clone()),
        409,
        "bad_state",
    );
    err(
        &pc_post(&ts, false, 99999, "lost", reason),
        404,
        "not_found",
    );
    assert_eq!(unit_by_id(&ts, out).0, "out");
    assert_eq!(unit_by_id(&ts, live).0, "stock");
}

#[test]
fn pc_cancel_send_returns_to_sender() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let send = ts.action_body(
        "send",
        &["0000001"],
        json!({ "to_place_id": pid(&ts, "다산") }),
    );
    let move_id = send["action_id"].as_str().unwrap().to_string();
    ok(&ts.http().with_token(&kim).post(ACTIONS, &send));
    let id = uid(&ts, "0000001");
    let v = ok(&pc_post(
        &ts,
        false,
        id,
        "cancel-send",
        json!({ "reason": "잘못 보냈어요" }),
    ));
    assert_eq!(v["state"], "stock");
    assert_eq!(unit_by_id(&ts, id).1, pid(&ts, "창동"));
    assert_eq!(
        move_state(&ts, &move_id),
        (vec![Some("cancelled".to_string())], "cancelled")
    );
}
