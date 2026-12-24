//! 확인할 것과 PC 이동 목록(계획 2A Task 10 · 2단계 약속 1-7·1-8·3-1·3-3 · 설계 6·10장).
//! 저장하는 줄([확인했어요] 한 번), 볼 때마다 계산하는 줄(고객분출 4일·이동 24시간·매장 바꿈), 시험 줄은
//! `open_count`에서 빼기, 늦게 온 일이 나중에 들어가면 서버가 확인, 이동 목록·보기를 봐요.

use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

const ACTIONS: &str = "/api/v1/actions";
const CHECKS: &str = "/pc/api/checks";
const MOVES: &str = "/pc/api/moves";
const MINUTE: u64 = 60;
const HOUR: u64 = 60 * MINUTE;
const DAY: u64 = 24 * HOUR;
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

/// 개통실 PC(세션은 12시간이라 시계를 옮긴 뒤에는 새로 들어가요).
fn office(ts: &TestServer) -> Http {
    ts.pc_office("박시험")
}

fn checks(ts: &TestServer, done: u8) -> Value {
    ok(&office(ts).get(&format!("{CHECKS}?done={done}")))
}

fn moves(ts: &TestServer, query: &str) -> Value {
    ok(&office(ts).get(&format!("{MOVES}{query}")))
}

/// 그 종류의 줄들.
fn lines(v: &Value, kind: &str) -> Vec<Value> {
    v["checks"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["kind"] == kind)
        .cloned()
        .collect()
}

fn count_events(ts: &TestServer, kind: &str) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM events WHERE kind = ?1", [kind], |r| {
            r.get(0)
        })
        .unwrap()
    })
}

fn uid(ts: &TestServer, number: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| r.get(0),
        )
        .unwrap()
    })
}

#[test]
fn stored_checks_listed_and_done_once() {
    let ts = TestServer::start();
    stock(&ts, "다산", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let take = ts.action_body(
        "take_over",
        &["0000001"],
        json!({ "reason": "다산 박스가 우리 매장에 옴" }),
    );
    let action_id = take["action_id"].as_str().unwrap().to_string();
    ok(&post(&ts, &kim, &take));

    let pc = ts.pc_office("박시험");
    let v = checks(&ts, 0);
    assert_eq!(v["open_count"], 1);
    let rows = lines(&v, "take_over");
    assert_eq!(rows.len(), 1, "{v}");
    let row = &rows[0];
    assert!(row["check_id"].is_i64());
    assert_eq!(row["action_id"], action_id.as_str());
    assert_eq!(row["place_name"], "창동");
    assert_eq!(row["reason"], "다산 박스가 우리 매장에 옴");
    assert!(row["actor"].as_str().unwrap().contains("김시험"));
    assert_eq!(
        row["units"],
        json!([{ "unit_id": uid(&ts, "0000001"), "brand": "samsung", "number": "0000001",
                 "from_place_name": "다산" }])
    );
    assert_eq!(row["body"], Value::Null);
    assert_eq!(row["done_at"], Value::Null);
    assert_eq!(row["test"], false);

    let id = row["check_id"].as_i64().unwrap();
    let path = format!("{CHECKS}/{id}/done");
    let first = ok(&pc.post(&path, &json!({ "note": "봤어요" })));
    assert!(first["done_at"].is_i64());
    assert!(first["done_by"].as_str().unwrap().contains("박시험"));
    assert_eq!(first["note"], "봤어요");
    ts.advance(Duration::from_secs(MINUTE));
    let again = ok(&pc.post(&path, &json!({ "note": "다시 봤어요" })));
    assert_eq!(again, first);
    assert_eq!(count_events(&ts, "check_done"), 1);

    let v = checks(&ts, 0);
    assert_eq!(v["open_count"], 0);
    assert!(lines(&v, "take_over").is_empty());
    let done = lines(&checks(&ts, 1), "take_over");
    assert_eq!(done.len(), 1);
    assert_eq!(done[0], first);

    // 없는 번호는 404, 틀린 값은 400.
    let r = pc.post(&format!("{CHECKS}/999999/done"), &json!({ "note": null }));
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    let r = pc.get(&format!("{CHECKS}?done=2"));
    assert_eq!(
        (r.status, r.json()["error"]["field"].clone()),
        (400, json!("done"))
    );
    let r = pc.post(&path, &json!({ "note": 3 }));
    assert_eq!(
        (r.status, r.json()["error"]["field"].clone()),
        (400, json!("note"))
    );
}

#[test]
fn customer_out_long_after_4_days() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    ok(&ts.app_action(&kim, "customer_out", &["0000001"], json!({})));
    ts.advance(Duration::from_secs(4 * DAY - MINUTE));
    assert!(lines(&checks(&ts, 0), "customer_out_long").is_empty());

    ts.advance(Duration::from_secs(2 * MINUTE));
    let v = checks(&ts, 0);
    let rows = lines(&v, "customer_out_long");
    assert_eq!(rows.len(), 1, "{v}");
    assert_eq!(v["open_count"], 1);
    assert_eq!(rows[0]["check_id"], Value::Null);
    assert_eq!(rows[0]["place_name"], "창동");
    assert_eq!(rows[0]["units"][0]["number"], "0000001");
    assert!(rows[0]["actor"].as_str().unwrap().contains("김시험"));
    assert_eq!(rows[0]["test"], false);
    // 계산하는 줄은 번호가 없어 [확인했어요]가 없어요. done=1에도 안 나와요.
    assert!(lines(&checks(&ts, 1), "customer_out_long").is_empty());

    ts.work_today("김시험", "창동");
    ok(&ts.app_action(&kim, "customer_back", &["0000001"], json!({})));
    let v = checks(&ts, 0);
    assert!(lines(&v, "customer_out_long").is_empty());
    assert_eq!(v["open_count"], 0);
}

/// 최종 점검 SRVSTOCK-5: 고객분출한 폰을 나중에 개통실이 앱에서 [불량]으로 바꾸면, 확인할 것의 누가·사유가 내보낸 사람이
/// 아니라 불량을 누른 사람으로 바뀌었어요. 마지막 고객분출 일의 것이어야 해요.
#[test]
fn customer_out_long_keeps_who_gave_it_out() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let give = |token: &str, reason: &str| -> String {
        let body = ts.action_body("customer_out", &["0000001"], json!({ "reason": reason }));
        ok(&post(&ts, token, &body));
        body["action_id"].as_str().unwrap().to_string()
    };
    let row = || {
        let v = checks(&ts, 0);
        let rows = lines(&v, "customer_out_long");
        assert_eq!(rows.len(), 1, "{v}");
        rows[0].clone()
    };
    let kim = at(&ts, "김시험", "0420", "창동");
    let park = ts.login("박시험", "735190");
    let first = give(&kim, "손님이 먼저 가져감");
    ts.advance(Duration::from_secs(DAY));
    ok(&ts.app_action(&park, "defect_on", &["0000001"], json!({})));
    ts.advance(Duration::from_secs(3 * DAY + MINUTE));
    let c = row();
    assert_eq!(c["actor"], "다산 김시험 · 창동", "{c}");
    assert_eq!(c["reason"], "손님이 먼저 가져감");
    assert_eq!(c["action_id"], first.as_str());

    // 돌아왔다가 다른 사람이 다시 내보내면 그 사람이에요.
    ts.work_today("김시험", "창동");
    ok(&ts.app_action(&kim, "customer_back", &["0000001"], json!({})));
    let lee = at(&ts, "이시험", "1357", "창동");
    let second = give(&lee, "개통 먼저 함");
    ok(&ts.app_action(&park, "defect_off", &["0000001"], json!({})));
    ts.advance(Duration::from_secs(4 * DAY + MINUTE));
    let c = row();
    assert!(c["actor"].as_str().unwrap().contains("이시험"), "{c}");
    assert_eq!(c["reason"], "개통 먼저 함");
    assert_eq!(c["action_id"], second.as_str());
}

#[test]
fn move_late_after_24h() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let kim = at(&ts, "김시험", "0420", "창동");
    let send = ts.action_body(
        "send",
        &["0000001"],
        json!({ "to_place_id": pid(&ts, "다산") }),
    );
    let move_id = ok(&post(&ts, &kim, &send))["move_id"]
        .as_str()
        .unwrap()
        .to_string();
    ts.advance(Duration::from_secs(DAY - MINUTE));
    assert!(lines(&checks(&ts, 0), "move_late").is_empty());
    assert_eq!(moves(&ts, "")["moves"][0]["late"], false);

    ts.advance(Duration::from_secs(2 * MINUTE));
    let v = checks(&ts, 0);
    let rows = lines(&v, "move_late");
    assert_eq!(rows.len(), 1, "{v}");
    assert_eq!(rows[0]["check_id"], Value::Null);
    assert_eq!(rows[0]["action_id"], move_id.as_str());
    assert_eq!(rows[0]["place_name"], "다산");
    assert_eq!(
        rows[0]["units"],
        json!([{ "unit_id": uid(&ts, "0000001"), "brand": "samsung", "number": "0000001",
                 "from_place_name": "창동" }])
    );
    assert_eq!(v["open_count"], 1);
    let m = &moves(&ts, "")["moves"][0];
    assert_eq!(m["move_id"], move_id.as_str());
    assert_eq!(m["late"], true);
    assert_eq!(m["left"], 1);
}

#[test]
fn place_changed_one_row_per_person_day() {
    let ts = TestServer::start();
    stock(&ts, "다산", "0000001");
    stock(&ts, "다산", "0000002");
    stock(&ts, "창동", "0000003");
    let kim = at(&ts, "김시험", "0420", "창동");
    let dasan = json!({ "place_id": pid(&ts, "다산"), "place_reason": "도와주러 왔어요" });
    ok(&ts.app_action(&kim, "sell", &["0000001"], dasan.clone()));
    ok(&ts.app_action(&kim, "sell", &["0000002"], dasan));
    // 매장을 바꾸지 않은 일은 세지 않아요.
    ok(&ts.app_action(&kim, "sell", &["0000003"], json!({})));

    let v = checks(&ts, 0);
    let rows = lines(&v, "place_changed");
    assert_eq!(rows.len(), 1, "{v}");
    let row = &rows[0];
    assert_eq!(row["check_id"], Value::Null);
    assert!(row["actor"].as_str().unwrap().contains("김시험"));
    assert_eq!(row["place_name"], "다산");
    assert_eq!(row["reason"], "도와주러 왔어요");
    assert_eq!(row["count"], 2);
    let mut numbers: Vec<&str> = row["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["number"].as_str().unwrap())
        .collect();
    numbers.sort();
    assert_eq!(numbers, ["0000001", "0000002"]);
    assert_eq!(v["open_count"], 1);

    // 14일이 지나면 사라져요.
    ts.advance(Duration::from_secs(15 * DAY));
    assert!(lines(&checks(&ts, 0), "place_changed").is_empty());
}

#[test]
fn open_count_excludes_test() {
    let ts = TestServer::start();
    seed::test_batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000009", None)],
        "2026-12-01",
    );
    let t = at(&ts, "테스트", "2468", "다산");
    ok(&ts.app_action(
        &t,
        "take_over",
        &["0000009"],
        json!({ "reason": "시험으로 옮겨요" }),
    ));
    let v = checks(&ts, 0);
    let rows = lines(&v, "take_over");
    assert_eq!(rows.len(), 1, "{v}");
    assert_eq!(rows[0]["test"], true);
    assert_eq!(v["open_count"], 0);
}

#[test]
fn late_conflict_auto_resolved_shows_server() {
    let ts = TestServer::start();
    stock(&ts, "창동", "0000001");
    let lee = at(&ts, "이시험", "1357", "다산");
    let then = ts.state.clock.now_ms() - FORTY_MIN;
    let recv = ts.action_body("receive", &["0000001"], json!({ "done_at": then }));
    let r = post(&ts, &lee, &recv);
    assert_eq!(r.code(), "action_blocked");

    let v = checks(&ts, 0);
    let rows = lines(&v, "late_conflict");
    assert_eq!(rows.len(), 1, "{v}");
    assert_eq!(v["open_count"], 1);
    assert_eq!(rows[0]["action_id"], recv["action_id"]);
    assert_eq!(rows[0]["body"]["request"]["units"][0]["number"], "0000001");
    assert_eq!(
        rows[0]["units"],
        json!([{ "unit_id": null, "brand": "samsung", "number": "0000001", "from_place_name": null }])
    );

    let kim = at(&ts, "김시험", "0420", "창동");
    let send = ts.action_body(
        "send",
        &["0000001"],
        json!({ "to_place_id": pid(&ts, "다산") }),
    );
    ok(&post(&ts, &kim, &send));
    ts.advance(Duration::from_secs(300));
    ok(&post(&ts, &lee, &recv));

    let v = checks(&ts, 0);
    assert!(lines(&v, "late_conflict").is_empty());
    assert_eq!(v["open_count"], 0);
    let done = lines(&checks(&ts, 1), "late_conflict");
    assert_eq!(done.len(), 1);
    assert_eq!(done[0]["done_by"], "서버");
    assert_eq!(done[0]["note"], "나중에 들어갔어요");
}

#[test]
fn pc_moves_lists_and_detail() {
    let ts = TestServer::start();
    for n in ["0000001", "0000002", "0000003"] {
        stock(&ts, "창동", n);
    }
    let kim = at(&ts, "김시험", "0420", "창동");
    let to = json!({ "to_place_id": pid(&ts, "다산"), "note": "두 대 보내요" });
    let a = ok(&post(
        &ts,
        &kim,
        &ts.action_body("send", &["0000001", "0000002"], to.clone()),
    ))["move_id"]
        .as_str()
        .unwrap()
        .to_string();
    ts.advance(Duration::from_secs(MINUTE));
    let b = ok(&post(&ts, &kim, &ts.action_body("send", &["0000003"], to)))["move_id"]
        .as_str()
        .unwrap()
        .to_string();
    let lee = at(&ts, "이시험", "1357", "다산");
    ok(&ts.app_action(&lee, "receive", &["0000003"], json!({})));
    ok(&ts.app_action(&lee, "receive", &["0000001"], json!({})));

    let pc = ts.pc_office("박시험");
    let open = moves(&ts, "");
    assert_eq!(moves(&ts, "?state=open"), open);
    let list = open["moves"].as_array().unwrap();
    assert_eq!(list.len(), 1, "{open}");
    let m = &list[0];
    assert_eq!(m["move_id"], a.as_str());
    assert_eq!(m["phoneclick"], "이동");
    assert_eq!(
        m["from"],
        json!({ "place_id": pid(&ts, "창동"), "name": "창동" })
    );
    assert_eq!(
        m["to"],
        json!({ "place_id": pid(&ts, "다산"), "name": "다산" })
    );
    assert!(m["sent_by"].as_str().unwrap().contains("김시험"));
    assert_eq!(m["note"], "두 대 보내요");
    assert_eq!(
        (
            &m["count"],
            &m["received"],
            &m["cancelled"],
            &m["lost"],
            &m["left"]
        ),
        (&json!(2), &json!(1), &json!(0), &json!(0), &json!(1))
    );
    assert_eq!(m["state"], "partial");
    assert_eq!(m["late"], false);
    assert_eq!(m["test"], false);

    let done = moves(&ts, "?state=done");
    let list = done["moves"].as_array().unwrap();
    assert_eq!(list.len(), 1, "{done}");
    assert_eq!(list[0]["move_id"], b.as_str());
    assert_eq!(list[0]["state"], "done");
    assert_eq!(list[0]["received"], 1);
    assert_eq!(list[0]["left"], 0);

    let one = ok(&pc.get(&format!("{MOVES}/{a}")));
    assert_eq!(one["move_id"], a.as_str());
    assert_eq!(one["count"], 2);
    let units = one["units"].as_array().unwrap();
    assert_eq!(units.len(), 2);
    assert_eq!(units[0]["number"], "0000001");
    assert_eq!(units[0]["result"], "received");
    assert!(units[0]["result_at"].is_i64());
    assert_eq!(units[0]["unit_id"], uid(&ts, "0000001"));
    assert_eq!(units[0]["brand"], "samsung");
    assert_eq!(units[0]["model"], Value::Null);
    assert_eq!(units[1]["number"], "0000002");
    assert_eq!(units[1]["result"], Value::Null);
    assert_eq!(units[1]["result_at"], Value::Null);

    let r = pc.get(&format!("{MOVES}?state=late"));
    assert_eq!(
        (r.status, r.json()["error"]["field"].clone()),
        (400, json!("state"))
    );
    let r = pc.get(&format!("{MOVES}/00000000-0000-4000-8000-0000000000ff"));
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));

    // 끝난 이동은 14일 동안만 보여요.
    ts.advance(Duration::from_secs(15 * DAY));
    assert!(moves(&ts, "?state=done")["moves"]
        .as_array()
        .unwrap()
        .is_empty());
}
