//! 2C Task 2: [찍어서 처리] 논리 — look 줄 묶음(약속 1-3) · 일 만들기(약속 2-3) · 찍기 초안 · 공용 폰 일 열쇠(약속 5-4).
mod support;

use goodphone_client::act::{group_rows, offline_rows, units_from_scan, ActDraft, ActRequest, ActUnit};
use goodphone_client::http::Shown;
use goodphone_client::ids::uuid_v4;
use goodphone_client::outbox::{item_name, FixAction, RowKind, State};
use goodphone_client::session::{AppCore, LoginOutcome};
use goodphone_core::{analyze_live, share_text, Listed};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use support::app::{action_ok, draft_with, galaxy, kit_app_login, logged_in, me_value, place_id, put_batch, stub_core, supplier_id};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::TempDir;

const A1: &str = "00000000-0000-4000-8000-0000000000a1";

fn model() -> Value {
    json!({"model_name":"SM-A175N","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB"})
}

fn line(number: &str, state: &str, group: &str, can: &[&str]) -> Value {
    json!({"brand":"samsung","number":number,"state":state,"group":group,"place":{"place_id":3,"name":"창동"},"to_place":null,
           "days":null,"out_kind":null,"out_date":null,"confirmed":true,"defect":false,"carrier":"SKT","model":model(),
           "phoneclick":null,"message":null,"can":can})
}

/// 묶음마다 한 대씩 11대(뒤섞인 차례).
fn eleven() -> Value {
    let mut incoming = line("0000002", "transit", "incoming_here", &["receive", "sell"]);
    incoming["place"] = json!({"place_id":7,"name":"왕십리"});
    incoming["to_place"] = json!({"place_id":3,"name":"창동"});
    let mut outgoing = line("0000003", "transit", "outgoing_here", &["cancel_send"]);
    outgoing["to_place"] = json!({"place_id":5,"name":"다산"});
    let mut elsewhere = line("0000006", "stock", "elsewhere", &["take_over"]);
    elsewhere["place"] = json!({"place_id":5,"name":"다산"});
    let mut transit_else = line("0000007", "transit", "transit_elsewhere", &["receive_other"]);
    transit_else["to_place"] = json!({"place_id":5,"name":"다산"});
    let mut co_else = line("0000008", "customer_out", "customer_out_elsewhere", &[]);
    co_else["place"] = json!({"place_id":5,"name":"다산"});
    co_else["message"] = json!("다산이나 개통실에 알려 주세요");
    let mut returned = line("0000010", "out", "out_returned", &[]);
    returned["message"] = json!("다시 들어왔으면 입고 화면에서 찍어 주세요");
    let mut unknown = line("0000011", "unknown", "unknown", &[]);
    unknown["model"] = Value::Null;
    unknown["place"] = Value::Null;
    unknown["message"] = json!("입고 화면에서 찍어 주세요");
    json!({"place":{"place_id":3,"name":"창동"},"units":[
        unknown,
        line("0000009", "out", "out_revivable", &["revive"]),
        returned, co_else, transit_else, elsewhere,
        line("0000005", "pending", "pending_here", &["sell"]),
        line("0000004", "customer_out", "customer_out_here", &["sell", "customer_back"]),
        outgoing, incoming,
        line("0000001", "stock", "stock_here", &["sell", "customer_out", "send", "defect_on"]),
    ]})
}

fn kinds(row: &Value) -> Vec<String> {
    row["buttons"].as_array().unwrap().iter().map(|b| b["kind"].as_str().unwrap().to_string()).collect()
}

fn row<'a>(rows: &'a [Value], group: &str) -> &'a Value {
    rows.iter().find(|r| r["group"] == group).unwrap_or_else(|| panic!("{group} 줄이 없어요"))
}

#[test]
fn group_rows_order_titles_buttons() {
    let rows = group_rows(&eleven());
    let titles: Vec<&str> = rows.iter().map(|r| r["title"].as_str().unwrap()).collect();
    assert_eq!(
        titles,
        vec![
            "우리 매장 재고 1대",
            "우리 매장으로 오는 중 1대(왕십리에서)",
            "우리 매장에서 보낸 박스 1대(→다산)",
            "고객분출 1대",
            "확인 대기 1대",
            "다른 매장 재고·확인 대기 1대(다산)",
            "다른 곳으로 가는 박스 1대(→다산)",
            "다른 매장 고객분출 1대(다산)",
            "이미 나간 폰 1대",
            "반품으로 나간 폰 1대",
            "등록 안 됨 1대",
        ]
    );
    assert_eq!(kinds(row(&rows, "stock_here")), vec!["sell", "customer_out", "send", "defect_on"]);
    let labels: Vec<&str> = row(&rows, "stock_here")["buttons"].as_array().unwrap().iter().map(|b| b["label"].as_str().unwrap()).collect();
    assert_eq!(labels, vec!["판매(개통)", "고객분출", "다른 매장으로 보내기", "불량"]);
    assert_eq!(kinds(row(&rows, "incoming_here")), vec!["receive", "sell"]);
    assert_eq!(kinds(row(&rows, "outgoing_here")), vec!["cancel_send"]);
    assert_eq!(row(&rows, "outgoing_here")["buttons"][0]["reason"], true);
    assert_eq!(kinds(row(&rows, "customer_out_here")), vec!["sell", "customer_back"]);
    assert_eq!(kinds(row(&rows, "pending_here")), vec!["sell"]);
    assert_eq!(row(&rows, "pending_here")["note"], "보내기·고객분출은 개통실 확인 뒤에 할 수 있어요");
    let take = &row(&rows, "elsewhere")["buttons"][0];
    assert_eq!((take["kind"].as_str(), take["label"].as_str()), (Some("take_over"), Some("우리 매장으로 옮기기")));
    assert_eq!((take["warn"].as_bool(), take["reason"].as_bool()), (Some(true), Some(true)));
    assert_eq!(row(&rows, "transit_elsewhere")["buttons"][0]["label"], "우리 매장으로 받기");
    assert_eq!(row(&rows, "out_revivable")["buttons"][0]["label"], "철회 재입고");
    for (g, msg) in [
        ("customer_out_elsewhere", "다산이나 개통실에 알려 주세요"),
        ("out_returned", "다시 들어왔으면 입고 화면에서 찍어 주세요"),
        ("unknown", "입고 화면에서 찍어 주세요"),
    ] {
        assert!(row(&rows, g)["buttons"].as_array().unwrap().is_empty());
        assert_eq!(row(&rows, g)["note"], msg);
    }
    assert!(row(&rows, "stock_here")["note"].is_null());
    assert_eq!(row(&rows, "stock_here")["units"][0]["name"], "SM-A175N 그레이");
    assert_eq!(row(&rows, "stock_here")["buttons"][0]["units"][0]["name"], "SM-A175N 그레이");
    // 확인 글의 모델 요약(화면 U4)에 쓰는 모델 글: 줄 번호와 단추 번호 둘 다.
    assert_eq!(row(&rows, "stock_here")["units"][0]["model"], "갤럭시 A17 그레이 128GB");
    assert_eq!(row(&rows, "stock_here")["buttons"][0]["units"][0]["model"], "갤럭시 A17 그레이 128GB");
    assert!(row(&rows, "unknown")["units"][0]["model"].is_null());
}

#[test]
fn defect_buttons_follow_can() {
    let a = line("0000001", "stock", "stock_here", &["sell", "customer_out", "send", "defect_on"]);
    let mut b = line("0000002", "stock", "stock_here", &["sell", "customer_out", "send", "defect_off"]);
    b["defect"] = json!(true);
    let rows = group_rows(&json!({"place":null,"units":[a, b]}));
    let stock = row(&rows, "stock_here");
    assert_eq!(stock["title"], "우리 매장 재고 2대");
    assert_eq!(kinds(stock), vec!["sell", "customer_out", "send", "defect_on", "defect_off"]);
    let on = &stock["buttons"][3];
    assert_eq!(on["label"], "불량 1대");
    assert_eq!(on["units"].as_array().unwrap().len(), 1);
    assert_eq!(on["units"][0]["number"], "0000001");
    let off = &stock["buttons"][4];
    assert_eq!(off["label"], "정상 1대");
    assert_eq!(off["units"][0]["number"], "0000002");
    assert_eq!(stock["buttons"][0]["label"], "판매(개통)");
}

/// SRVSTOCK-2: 개통실이 위치를 고르지 않고 보면 여러 매장의 재고가 같이 와요. 보내기는 한 위치의 폰만 되니까(서버가 모두 거절해요) 위치마다
/// 한 줄로 나누고, 줄마다 그 위치(`place`)를 알려 줘요. 한 위치뿐이거나 위치를 골랐으면 앞과 같아요.
#[test]
fn stock_of_two_places_becomes_two_rows() {
    let at = |number: &str, id: i64, name: &str| {
        let mut u = line(number, "stock", "stock_here", &["sell", "customer_out", "send", "defect_on"]);
        u["place"] = json!({"place_id":id,"name":name});
        u
    };
    let pending = line("0000004", "pending", "pending_here", &["sell"]);
    let units = json!([pending, at("0000001", 1, "본점"), at("0000002", 3, "창동"), at("0000003", 1, "본점")]);
    let stock = |look: Value| -> Vec<Value> { group_rows(&look).into_iter().filter(|r| r["group"] == "stock_here").collect() };

    let rows = stock(json!({"place":null,"units":units}));
    let heads: Vec<Value> = rows.iter().map(|r| json!([r["title"], r["count"], r["place"]])).collect();
    assert_eq!(heads, vec![json!(["본점 재고 2대", 2, 1]), json!(["창동 재고 1대", 1, 3])]);
    for (r, numbers) in rows.iter().zip([vec!["0000001", "0000003"], vec!["0000002"]]) {
        let of = |v: &Value| v.as_array().unwrap().iter().map(|u| u["number"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(of(&r["units"]), numbers);
        assert_eq!(kinds(r), vec!["sell", "customer_out", "send", "defect_on"]);
        assert_eq!((r["buttons"][2]["label"].as_str(), of(&r["buttons"][2]["units"])), (Some("다른 매장으로 보내기"), numbers.iter().map(|n| n.to_string()).collect()));
    }
    // 다른 줄의 차례와 수는 그대로예요.
    let groups: Vec<Value> = group_rows(&json!({"place":null,"units":units})).iter().map(|r| r["group"].clone()).collect();
    assert_eq!(groups, vec!["stock_here", "stock_here", "pending_here"]);

    let chosen = stock(json!({"place":{"place_id":3,"name":"창동"},"units":units}));
    assert_eq!((chosen.len(), chosen[0]["title"].as_str()), (1, Some("우리 매장 재고 3대")));
    let one = stock(json!({"place":null,"units":[at("0000001", 1, "본점"), at("0000003", 1, "본점")]}));
    assert_eq!((one.len(), one[0]["title"].as_str(), one[0]["place"].as_i64()), (1, Some("우리 매장 재고 2대"), Some(1)));
}

#[test]
fn office_extra_kinds_appended() {
    let rows = group_rows(&json!({"place":null,"units":[line("0000002", "transit", "incoming_here", &["receive", "sell", "cancel_send"])]}));
    let labels: Vec<&str> = row(&rows, "incoming_here")["buttons"].as_array().unwrap().iter().map(|b| b["label"].as_str().unwrap()).collect();
    assert_eq!(labels, vec!["받기", "판매(개통)", "보내기 취소"]);
}

#[test]
fn unit_line_texts() {
    let mut co = line("0000001", "customer_out", "customer_out_here", &["sell", "customer_back"]);
    co["days"] = json!(3);
    let mut out = line("0000002", "out", "out_revivable", &["revive"]);
    out["out_kind"] = json!("sale");
    out["out_date"] = json!("2026-12-03");
    out["confirmed"] = json!(false);
    out["carrier"] = json!("unknown");
    let mut bare = line("0000009", "unknown", "unknown", &[]);
    bare["model"] = Value::Null;
    bare["carrier"] = Value::Null;
    let mut bad = line("0000003", "stock", "stock_here", &["sell"]);
    bad["defect"] = json!(true);
    bad["model"] = json!({"model_name":"SM-A175N","pet_name":null,"colour":"","capacity":"128GB"});
    let rows = group_rows(&json!({"place":null,"units":[co, out, bare, bad]}));
    assert_eq!(row(&rows, "customer_out_here")["units"][0]["line"], "0000001 · 갤럭시 A17 그레이 128GB · SKT · 3일째");
    assert_eq!(row(&rows, "out_revivable")["units"][0]["line"], "0000002 · 갤럭시 A17 그레이 128GB · 12/3 판매 · 확인 전");
    assert_eq!(row(&rows, "unknown")["units"][0]["line"], "0000009 · 모델 모름");
    assert_eq!(row(&rows, "unknown")["units"][0]["name"], Value::Null);
    assert_eq!(row(&rows, "stock_here")["units"][0]["line"], "0000003 · SM-A175N 128GB · SKT · 불량");
}

#[test]
fn offline_rows_sell_everything() {
    let units = vec![json!({"brand":"samsung","number":"0000001"}), json!({"brand":"apple","number":"TESTSN0001"})];
    let rows = offline_rows(&units);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["title"], "서버에 못 닿았어요. 판매(개통)만 할 수 있어요");
    assert_eq!(kinds(&rows[0]), vec!["sell"]);
    assert_eq!(rows[0]["buttons"][0]["units"].as_array().unwrap().len(), 2);
    assert!(rows[0]["buttons"][0]["units"][0]["model"].is_null());
}

fn units2() -> Vec<Value> {
    vec![json!({"brand":"samsung","number":"0000001"}), json!({"brand":"samsung","number":"0000002"})]
}

#[test]
fn look_view_notes() {
    let s = Stub::start(vec![
        Reply::json(200, json!({"place":null,"units":[line("0000001", "stock", "elsewhere", &["take_over"])]})),
        Reply::json(200, json!({"place":null,"units":[line("0000001", "stock", "elsewhere", &["take_over"])]})),
    ]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let v = core.look_view(&units2()[..1], None, None).unwrap();
    assert_eq!(v["offline"], false);
    assert_eq!(v["shared"], false);
    assert_eq!(v["note"], "출근을 찍었는지 확인해 주세요");
    let body = s.seen()[0].json();
    assert_eq!(s.seen()[0].path, "/api/v1/look");
    assert_eq!(body, json!({"units":[{"brand":"samsung","number":"0000001"}],"place_id":null}));
    core.store().update_local(|l| l.me = Some(me_value("박시험", "office", false))).unwrap();
    assert!(core.look_view(&units2()[..1], None, None).unwrap()["note"].is_null());
}

#[test]
fn offline_look_gives_sell_only() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let v = core.look_view(&units2(), None, None).unwrap();
    assert_eq!(v["offline"], true);
    assert_eq!(v["rows"], json!(offline_rows(&units2())));
}

/// 서버 PC가 꺼져 터널이 HTML 오류 쪽을 주거나(502), 우리 서버가 잠깐 멈췄거나(503), 와이파이 로그인 쪽(200 HTML)이면
/// 연결 실패와 같이 [판매(개통)]만. 우리 서버의 4xx 오류는 그 글 그대로예요.
#[test]
fn look_offline_when_server_not_reached() {
    let s = Stub::start(vec![
        Reply::text(502, "text/html", "<html>bad gateway</html>"),
        Reply::json(503, json!({"error":{"code":"maintenance","message":"잠시 멈췄어요"}})),
        Reply::text(200, "text/html", "<html>wifi login</html>"),
        Reply::json(429, json!({"error":{"code":"rate_limited","message":"잠시 뒤에"}})),
        Reply::json(403, json!({"error":{"code":"forbidden","message":"그 일은 할 수 없어요"}})),
    ]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    for _ in 0..4 {
        let v = core.look_view(&units2(), None, None).unwrap();
        assert_eq!(v["offline"], true);
        assert_eq!(v["rows"], json!(offline_rows(&units2())));
    }
    let e = core.look_view(&units2(), None, None).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("forbidden", "그 일은 할 수 없어요"));
}

/// 펌프가 사진을 올리느라 잠금을 오래 잡고 있어도 [처리]는 바로 폰에 남고 바로 돌아와요. 그 줄은 펌프가 보내요.
#[test]
fn act_saves_while_pump_busy() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let wait = |f: &dyn Fn() -> bool| {
        let t0 = std::time::Instant::now();
        while !f() && t0.elapsed() < std::time::Duration::from_secs(5) {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        f()
    };
    std::thread::scope(|sc| {
        let g = core.pump_lock();
        let h = sc.spawn(|| core.act(req(A1, "sell", &["0000001"])));
        let saved = wait(&|| core.item(A1).is_some());
        let returned = wait(&|| h.is_finished());
        drop(g);
        let out = h.join().unwrap().unwrap();
        assert!(saved, "펌프가 잠금을 잡은 동안 일이 폰에 남지 않았어요");
        assert!(returned, "펌프가 잠금을 잡은 동안 [처리]가 돌아오지 않았어요");
        assert_eq!(out["row"]["state"], "sending");
    });
    assert!(s.seen().is_empty());
    s.push(Reply::json(200, action_ok(A1, "sell")));
    core.pump();
    assert_eq!(core.item(A1).unwrap().state, State::Received);
}

/// 안 보낸 줄이 여럿일 때 [처리]를 눌러도 펌프는 남은 줄을 이어서 다 보내요: [처리]는 기다리지 않아서 비켜 줘도 빨라지지 않고, 멈추면 남은 줄만
/// 다음 펌프까지 늦어져요.
#[test]
fn act_during_a_pump_does_not_stop_the_remaining_rows() {
    let s = Stub::with_fallback(vec![], Reply::json(503, json!({"error":{"code":"maintenance","message":"잠시 멈췄어요"}})).delay_ms(700));
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let ids = ["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2", "00000000-0000-4000-8000-0000000000b3"];
    for ((id, number), at) in ids.iter().zip(["0000001", "0000002", "0000003"]).zip(T0..) {
        put_batch(&core, id, &[number], State::Sending, at);
    }
    std::thread::scope(|sc| {
        let h = sc.spawn(|| core.pump());
        let t0 = std::time::Instant::now();
        while s.seen().is_empty() && t0.elapsed() < std::time::Duration::from_secs(5) {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(core.act(req(A1, "sell", &["0000009"])).unwrap()["row"]["state"], "sending");
        let p = h.join().unwrap();
        assert_eq!((p.sent, p.left), (3, 4));
    });
}

fn req(id: &str, kind: &str, numbers: &[&str]) -> ActRequest {
    ActRequest {
        action_id: id.into(),
        kind: kind.into(),
        units: numbers
            .iter()
            .map(|n| ActUnit { brand: "samsung".into(), number: n.to_string(), name: Some("SM-A175N 그레이".into()) })
            .collect(),
        to_place_id: None,
        reason: None,
        note: None,
        place_id: None,
        place_reason: None,
    }
}

#[test]
fn act_body_exact_and_sent_once() {
    let s = Stub::start(vec![Reply::json(200, action_ok(A1, "sell"))]);
    let t = TempDir::new();
    let clock = TestClock::at(T0 + 5_000);
    let core = stub_core(&s.base(), t.path(), clock);
    let mut r = req(A1, "sell", &["0000001", "0000001"]);
    r.note = Some("  손님 요청  ".into());
    let out = core.act(r.clone()).unwrap();
    assert_eq!(out["row"]["state"], "received");
    assert_eq!(out["answer"]["receipt"]["sig"], "1".repeat(64));
    let seen = s.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].path, "/api/v1/actions");
    let body = seen[0].json();
    let mut keys: Vec<&str> = body.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort();
    assert_eq!(
        keys,
        vec!["action_id", "clock_offset_ms", "done_at", "kind", "note", "place_id", "place_reason", "reason", "receipt", "seen_place_id", "to_place_id", "units"]
    );
    assert_eq!(body["units"], json!([{"brand":"samsung","number":"0000001"}]));
    assert_eq!(body["done_at"], T0 + 5_000);
    assert_eq!(body["seen_place_id"], 3);
    assert_eq!(body["note"], "손님 요청");
    assert!(body["receipt"].is_null());
    // 같은 일 번호는 다시 보내지 않아요.
    let again = core.act(r).unwrap();
    assert_eq!(again["row"]["state"], "received");
    assert_eq!(s.seen().len(), 1);
    let it = core.item(A1).unwrap();
    assert_eq!(it.names.get("0000001").map(String::as_str), Some("SM-A175N 그레이"));
}

fn action_used(r: Result<Value, Shown>) {
    let e = r.expect_err("하지 않은 일을 앞 일의 답으로 돌려줬어요");
    assert_eq!((e.code.as_str(), e.message.as_str()), ("action_used", "이름을 다시 넣고 처리해 주세요"));
}

/// SRVSTOCK-2 · RACE-1: 공용 폰은 이름을 한 번 넣으면 그 화면의 줄들이 일 번호 하나를 같이 써요. 앞 줄의 답이 오기 전에 다른 줄을 눌러도
/// 앞 일의 줄을 돌려주지 않아요(하지 않은 일이 '했어요'로 보이고 번호가 목록에서 빠져요). 같은 일을 다시 부르면 그 줄이에요.
#[test]
fn one_action_id_is_one_job() {
    let s = Stub::start(vec![Reply::json(200, action_ok(A1, "sell")), Reply::json(200, action_ok(A2, "send"))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let n = |x: &str| json!({"brand":"samsung","number":x});
    core.act_set(&ActDraft { units: ["0000001", "0000002", "0000006"].map(n).to_vec(), ..ActDraft::default() }).unwrap();
    assert_eq!(core.act(req(A1, "sell", &["0000001"])).unwrap()["row"]["state"], "received");
    action_used(core.act(ActRequest { reason: Some("지원 나옴".into()), ..req(A1, "take_over", &["0000006"]) }));
    action_used(core.act(req(A1, "sell", &["0000006"])));
    action_used(core.act(req(A1, "sell", &["0000001", "0000006"])));
    let send = |to: i64| core.act(ActRequest { to_place_id: Some(to), ..req(A2, "send", &["0000002"]) });
    assert_eq!(send(5).unwrap()["row"]["state"], "received");
    action_used(send(7));
    assert_eq!(send(5).unwrap()["row"]["state"], "received");
    assert_eq!(s.seen().len(), 2, "막힌 일도, 다시 부른 같은 일도 보내지 않아요");
    assert_eq!(core.items().len(), 2);
    assert_eq!(core.act_draft().units, vec![n("0000006")], "안 한 일의 번호는 찍기 초안에 남아요");
}

/// 위와 같은데 두 줄을 거의 같이 눌러 둘 다 '아직 없는 번호'로 봤어도, 하나만 남고 진 쪽의 번호는 찍기 초안에 남아요.
#[test]
fn two_jobs_at_once_on_one_action_id_keep_the_other_numbers() {
    let base = closed_base();
    let n = |x: &str| json!({"brand":"samsung","number":x});
    for round in 0..40 {
        let t = TempDir::new();
        let core = stub_core(&base, t.path(), TestClock::at(T0));
        core.act_set(&ActDraft { units: ["0000001", "0000002"].map(n).to_vec(), ..ActDraft::default() }).unwrap();
        let go = std::sync::Barrier::new(2);
        let press = |x: &'static str| {
            go.wait();
            core.act(req(A1, "sell", &[x]))
        };
        let (a, b) = std::thread::scope(|sc| {
            let (a, b) = (sc.spawn(|| press("0000001")), sc.spawn(|| press("0000002")));
            (a.join().unwrap(), b.join().unwrap())
        });
        let (won, lost, refused) = if a.is_ok() { ("0000001", "0000002", b) } else { ("0000002", "0000001", a) };
        action_used(refused);
        assert_eq!(core.item(A1).unwrap().body["units"], json!([n(won)]), "{round}번째");
        assert_eq!(core.act_draft().units, vec![n(lost)], "{round}번째");
    }
}

#[test]
fn act_refuses() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let code = |r: ActRequest| core.act(r).unwrap_err().code;
    assert_eq!(code(req(A1, "take_over", &["0000001"])), "reason");
    assert_eq!(code(req(A1, "send", &["0000001"])), "to_place");
    let many: Vec<String> = (0..501).map(|i| format!("{:07}", i + 1)).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    assert_eq!(code(req(A1, "sell", &many)), "too_many");
    let mut p = req(A1, "sell", &["0000001"]);
    p.place_id = Some(5);
    assert_eq!(code(p), "place_reason");
    assert_eq!(code(req(A1, "return", &["0000001"])), "bad_kind");
    assert_eq!(code(req(&A1.to_uppercase(), "sell", &["0000001"])), "bad_request");
    assert_eq!(code(req(A1, "sell", &[])), "empty");
    assert!(core.item(A1).is_none());
    assert!(s.seen().is_empty());
    let e = core.act(req(A1, "take_over", &["0000001"])).unwrap_err();
    assert_eq!(e.message, "사유를 넣어 주세요");
}

#[test]
fn act_offline_stays_in_outbox() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let out = core.act(req(A1, "sell", &["0000001"])).unwrap();
    assert_eq!(out["row"]["state"], "sending");
    assert!(out["answer"].is_null());
    assert!(core.store().dir().join(item_name(A1)).exists());
}

fn three_draft(core: &AppCore) {
    let units = vec![
        json!({"brand":"samsung","number":"0000001"}),
        json!({"brand":"samsung","number":"0000002"}),
        json!({"brand":"apple","number":"TESTSN0001"}),
    ];
    core.act_set(&ActDraft { units, place_id: Some(5), place_reason: Some("지원 나옴".into()), ..ActDraft::default() }).unwrap();
}

/// 화면 U4: 처리한 번호는 초안에서 빼요(판 폰이 '⚠ 철회 재입고'로 다시 뜨지 않게). 끊긴 채 큐에만 넣어도 같아요.
#[test]
fn act_removes_done_units_from_draft() {
    let left = vec![json!({"brand":"apple","number":"TESTSN0001"})];
    let s = Stub::start(vec![Reply::json(200, action_ok(A1, "sell"))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    three_draft(&core);
    let out = core.act(req(A1, "sell", &["0000001", "0000002"])).unwrap();
    assert_eq!(out["row"]["state"], "received");
    let d = core.act_draft();
    assert_eq!(d.units, left);
    assert_eq!((d.place_id, d.place_reason.as_deref()), (Some(5), Some("지원 나옴")));

    let t2 = TempDir::new();
    let off = stub_core(&closed_base(), t2.path(), TestClock::at(T0));
    three_draft(&off);
    // 못 넣은 일(사유 없음)은 초안을 그대로 둬요.
    assert_eq!(off.act(req(A1, "take_over", &["0000001"])).unwrap_err().code, "reason");
    assert_eq!(off.act_draft().units.len(), 3);
    let out = off.act(req(A1, "sell", &["0000001", "0000002"])).unwrap();
    assert_eq!(out["row"]["state"], "sending");
    assert_eq!(off.act_draft().units, left);
}

/// 화면 U4: 받을 이동을 그 이동 번호로 맞춰 봐요. 받기(receive·receive_other)를 처리하면 그 일 번호를 `expect.acts`에
/// 남기고, `act_draft_view`가 보내기 대기 줄의 상태로 `done`(서버가 받음)·`wait`(보내는 중·고칠 것)을 채워요.
/// 막힌 받기는 받음이 아니에요(마지막 점검): 빼고 다시 보낸 번호만 받음, 뺀 번호와 버린 일의 번호는 다시 남음이에요.
#[test]
fn receive_counts_only_what_the_server_took() {
    let blocked = |x: &str| {
        Reply::json(409, json!({"error":{"code":"action_blocked","message":"안 되는 폰이 1대 있어요. 빼고 다시 해 주세요.",
                                         "units":[{"brand":"samsung","number":x,"message":"다른 폰이 먼저 받았어요"}]}}))
    };
    let (a3, a4) = (uuid_v4(), uuid_v4());
    let s = Stub::start(vec![
        blocked("0000002"),
        Reply::json(200, action_ok(A2, "receive")),
        Reply::json(200, action_ok(A1, "receive")),
        blocked("0000002"),
        Reply::json(200, action_ok(&a4, "sell")),
    ]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let n = |x: &str| json!({"brand":"samsung","number":x});
    let line = |x: &str| json!({"brand":"samsung","number":x,"line":format!("{x} · 모델 모름 · 아직")});
    let expect = json!({"move_id":"00000000-0000-4000-8000-0000000000b1","title":"다산 → 창동 · 3대",
                        "units":[line("0000001"), line("0000002"), line("0000003")]});
    let units = vec![n("0000001"), n("0000002"), n("0000003")];
    core.act_set(&ActDraft { units, expect: Some(expect.clone()), ..ActDraft::default() }).unwrap();
    let got = |core: &AppCore| {
        let e = core.act_draft_view().expect.unwrap();
        (e["done"].clone(), e["wait"].clone())
    };
    // 서버가 막은 받기: 받음 0, 보내기 대기 2
    assert_eq!(core.act(req(A1, "receive", &["0000001", "0000002"])).unwrap()["row"]["state"], "needs_fix");
    assert_eq!(got(&core), (json!([]), json!([n("0000001"), n("0000002")])));
    assert_eq!(core.act_draft().units, vec![n("0000003")]);
    // 받아진 받기는 받음
    assert_eq!(core.act(req(A2, "receive", &["0000003"])).unwrap()["row"]["state"], "received");
    assert_eq!(got(&core), (json!([n("0000003")]), json!([n("0000001"), n("0000002")])));
    // 화면이 초안을 다시 저장해도(expect에 acts가 없어도) 같은 이동이면 처리한 일을 잊지 않아요.
    core.act_set(&ActDraft { units: vec![], expect: Some(expect), ..ActDraft::default() }).unwrap();
    assert_eq!(got(&core).0, json!([n("0000003")]));
    // [안 되는 번호 빼고 다시 보내기]: 남긴 번호만 받음, 뺀 번호는 다시 남음
    core.fix(A1, FixAction::DropBlocked { count_reason: None }).unwrap();
    assert_eq!(core.item(A1).unwrap().state, State::Received);
    assert_eq!(got(&core), (json!([n("0000001"), n("0000003")]), json!([])));
    // 다시 막힌 받기를 [버리기]하면 그 번호는 다시 남음
    assert_eq!(core.act(req(&a3, "receive", &["0000002"])).unwrap()["row"]["state"], "needs_fix");
    assert_eq!(got(&core).1, json!([n("0000002")]));
    core.fix(&a3, FixAction::Discard { confirms: 2 }).unwrap();
    assert_eq!(got(&core), (json!([n("0000001"), n("0000003")]), json!([])));
    // 판매는 받기가 아니라 세지 않아요.
    core.act_set(&ActDraft { units: vec![n("0000002")], ..core.act_draft() }).unwrap();
    assert_eq!(core.act(req(&a4, "sell", &["0000002"])).unwrap()["row"]["state"], "received");
    assert_eq!(got(&core), (json!([n("0000001"), n("0000003")]), json!([])));
    // 찍기 결과를 붙인 뒤 화면에 주는 초안도 같은 받음·보내기 대기를 가져요.
    let after = core.act_attach(json!({"phones": []})).unwrap().expect.unwrap();
    assert_eq!((after["done"].clone(), after["wait"].clone()), (json!([n("0000001"), n("0000003")]), json!([])));
    // 옛 파일(expect 없음)도 그대로 읽혀요.
    std::fs::write(core.store().dir().join("act.json"), r#"{"units":[{"brand":"samsung","number":"0000009"}],"place_id":null,"place_reason":null}"#)
        .unwrap();
    let old = core.act_draft_view();
    assert!(old.expect.is_none());
    assert_eq!(old.units, vec![n("0000009")]);
}

#[test]
fn units_from_scan_maps_and_dedupes() {
    let scan = json!({"phones":[
        {"brand":"갤럭시","number":" 0000001 "},
        {"brand":"갤럭시","number":"0000001"},
        {"brand":"아이폰","number":"testsn0001"},
        {"brand":"모름","number":"0000002"},
    ]});
    assert_eq!(
        units_from_scan(&scan),
        vec![json!({"brand":"samsung","number":"0000001"}), json!({"brand":"apple","number":"TESTSN0001"})]
    );
}

#[test]
fn scan_for_marker_routes_resume() {
    let t = TempDir::new();
    let base = closed_base();
    {
        let core = stub_core(&base, t.path(), TestClock::at(T0));
        core.act_begin_scan().unwrap();
        assert_eq!(core.status()["scan_for"], "act");
        let d = core.act_attach(json!({"phones":[{"brand":"갤럭시","number":"0000001"}]})).unwrap();
        assert_eq!(d.units.len(), 1);
        assert!(core.status()["scan_for"].is_null());
    }
    let core = stub_core(&base, t.path(), TestClock::at(T0));
    assert_eq!(core.act_draft().units, vec![json!({"brand":"samsung","number":"0000001"})]);
    let phones: Vec<Value> = (0..500).map(|i| json!({"brand":"갤럭시","number":format!("{:07}", i + 2)})).collect();
    core.act_begin_scan().unwrap();
    let e = core.act_attach(json!({ "phones": phones })).unwrap_err();
    assert_eq!(e.code, "too_many");
    assert_eq!(e.message, "한 번에 500대까지예요");
    assert_eq!(core.act_draft().units.len(), 1);
    assert!(core.status()["scan_for"].is_null());
}

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

/// 김시험(창동 출근)이 두 대를 입고하고 개통실이 확인해요.
fn stock_two(kit: &mut Kit, dir: &std::path::Path) -> AppCore {
    let (core, _c) = logged_in(kit, dir, "김시험", "0420", true);
    let sid = supplier_id(&core);
    let bid = draft_with(&core, "SKT", vec![galaxy("0000001"), galaxy("0000002")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
    kit.cmd(&format!("batch confirm {bid}"));
    core
}

#[test]
fn sell_then_blocked() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = stock_two(&mut kit, t.path());
    let v = core.look_view(&units2(), None, None).unwrap();
    assert_eq!(v["place"]["name"], "창동");
    let rows = v["rows"].as_array().unwrap();
    assert!(kinds(row(rows, "stock_here")).contains(&"sell".to_string()));
    let id = uuid_v4();
    let out = core.act(req(&id, "sell", &["0000001"])).unwrap();
    assert_eq!(out["row"]["state"], "received");
    assert!(out["answer"]["receipt"]["sig"].is_string());
    let v = core.look_view(&units2(), None, None).unwrap();
    let rows = v["rows"].as_array().unwrap();
    assert_eq!(row(rows, "out_revivable")["units"][0]["number"], "0000001");
    let id2 = uuid_v4();
    let out = core.act(req(&id2, "sell", &["0000001"])).unwrap();
    assert_eq!(out["row"]["state"], "needs_fix");
    let fix = core.item(&id2).unwrap().fix.unwrap();
    assert_eq!(fix.code, "action_blocked");
    assert!(!fix.late);
    assert_eq!(fix.units[0]["number"], "0000001");
}

/// 개통실 박시험의 앱: 창동 재고 0000001·0000002, 본점 재고 0000003.
fn office_two_places(kit: &mut Kit, staff_dir: &std::path::Path, dir: &std::path::Path) -> AppCore {
    stock_two(kit, staff_dir);
    let office = kit_app_login(kit, dir, "박시험", "735190");
    let bid = draft_with(&office, "SKT", vec![galaxy("0000003")], Some(supplier_id(&office)));
    let mut d = office.draft().unwrap();
    d.place_id = Some(place_id(&office, "본점"));
    office.draft_save(&d).unwrap();
    assert_eq!(office.register(&none()).ok().unwrap().state, State::Received);
    kit.cmd(&format!("batch confirm {bid}"));
    office
}

/// 그 줄의 [다른 매장으로 보내기]를 눌러요.
fn send_row(core: &AppCore, id: &str, r: &Value, to: i64) -> Result<Value, Shown> {
    let send = r["buttons"].as_array().unwrap().iter().find(|b| b["kind"] == "send").unwrap();
    let numbers: Vec<&str> = send["units"].as_array().unwrap().iter().map(|u| u["number"].as_str().unwrap()).collect();
    core.act(ActRequest { to_place_id: Some(to), ..req(id, "send", &numbers) })
}

/// SRVSTOCK-2: 개통실이 두 매장의 재고를 같이 찍어도, 줄마다 [다른 매장으로 보내기]를 진짜 서버가 받아요.
#[test]
fn office_sends_each_place_from_its_own_row() {
    let mut kit = Kit::start(&[]);
    let (t, t2) = (TempDir::new(), TempDir::new());
    let office = office_two_places(&mut kit, t.path(), t2.path());
    let [main, changdong, dasan] = ["본점", "창동", "다산"].map(|n| place_id(&office, n));

    let scanned = ["0000001", "0000003", "0000002"].map(|n| json!({"brand":"samsung","number":n}));
    let v = office.look_view(&scanned, None, None).unwrap();
    assert!(v["place"].is_null());
    let rows = v["rows"].as_array().unwrap();
    let mut heads: Vec<Value> = Vec::new();
    for r in rows {
        heads.push(json!([r["title"], r["place"]]));
        let id = uuid_v4();
        let out = send_row(&office, &id, r, dasan).unwrap();
        assert_eq!(out["row"]["state"], "received", "{} {:?}", r["title"], office.item(&id).unwrap().fix);
    }
    assert_eq!(heads, vec![json!(["창동 재고 2대", changdong]), json!(["본점 재고 1대", main])]);
}

/// 공용 폰에서는 이름을 한 번 넣으면 두 매장의 줄이 일 번호 하나를 같이 써요. 첫 줄을 보낸 뒤 둘째 줄을 그대로 보내면 `action_used`로 막히고
/// 그 번호는 찍기 초안에 남아요. 이름을 다시 넣으면 새 번호로 보내져요(앞에는 '1대 했어요'라고 하고 아무 데도 남지 않았어요).
#[test]
fn shared_phone_second_place_asks_for_the_name_again() {
    let mut kit = Kit::start(&[]);
    let (t, t2) = (TempDir::new(), TempDir::new());
    let office = office_two_places(&mut kit, t.path(), t2.path());
    let dasan = place_id(&office, "다산");
    let dev = kit.device_id(&office.store().install_id().unwrap());
    kit.cmd(&format!("device share {dev}"));
    assert!(office.me().ok().unwrap().person.is_none());

    let units = ["0000001", "0000003", "0000002"].map(|n| json!({"brand":"samsung","number":n})).to_vec();
    office.act_set(&ActDraft { units, ..ActDraft::default() }).unwrap();
    // [이름 넣고 처리]: 새 일 번호로 로그인하고, 그 번호로 다시 본 줄들.
    let named = || {
        let id = uuid_v4();
        assert!(matches!(office.login("박시험", "735190", Some(&id)), Ok(LoginOutcome::Ok(_))));
        let v = office.look_view(&office.act_draft().units, None, Some(&id)).unwrap();
        let rows = v["rows"].as_array().unwrap().clone();
        let titles: Vec<String> = rows.iter().map(|r| r["title"].as_str().unwrap().to_string()).collect();
        (id, rows, titles)
    };
    let (id, rows, titles) = named();
    assert_eq!(titles, vec!["창동 재고 2대", "본점 재고 1대"]);
    assert_eq!(send_row(&office, &id, &rows[0], dasan).unwrap()["row"]["state"], "received");
    action_used(send_row(&office, &id, &rows[1], dasan));
    let sent = || office.items().iter().filter(|x| x.kind == RowKind::Action).count();
    assert_eq!(sent(), 1);
    assert_eq!(office.act_draft().units, vec![json!({"brand":"samsung","number":"0000003"})]);

    let (id, rows, titles) = named();
    assert_eq!(titles, vec!["우리 매장 재고 1대"]);
    let out = send_row(&office, &id, &rows[0], dasan).unwrap();
    assert_eq!(out["row"]["state"], "received", "{:?}", office.item(&id).unwrap().fix);
    assert_eq!(sent(), 2);
    assert!(office.act_draft().units.is_empty());
}

#[test]
fn shared_phone_action_key() {
    let mut kit = Kit::start(&[]);
    kit.cmd("door clock_in 이시험 2026-12-04 창동");
    let t = TempDir::new();
    let core = stock_two(&mut kit, t.path());
    // 개통실이 이 폰을 공용으로 바꿔요(기기 열쇠에서 사람이 빠져요).
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device share {dev}"));
    assert!(core.me().ok().unwrap().person.is_none());
    let v = core.look_view(&units2(), None, None).unwrap();
    assert_eq!(v["shared"], true);
    assert_eq!(v["note"], "공용 폰이에요. 줄마다 [이름 넣고 처리]를 눌러 주세요");
    for r in v["rows"].as_array().unwrap() {
        assert!(r["buttons"].as_array().unwrap().is_empty(), "사람 없는 열쇠는 단추가 없어요");
    }
    let id = uuid_v4();
    assert!(matches!(core.login("이시험", "1357", Some(&id)), Ok(LoginOutcome::Ok(_))));
    let v = core.look_view(&units2(), None, Some(&id)).unwrap();
    assert_eq!(v["shared"], false);
    assert!(kinds(row(v["rows"].as_array().unwrap(), "stock_here")).contains(&"customer_out".to_string()));
    let out = core.act(req(&id, "customer_out", &["0000002"])).unwrap();
    assert_eq!(out["row"]["state"], "received", "{:?}", core.item(&id).unwrap().fix);
    assert!(core.item(&id).unwrap().shared);
    // 그 열쇠를 다른 일 번호에 쓰면 서버가 막아요(forbidden).
    let other = uuid_v4();
    let token = core.store().keys().batch.get(&id).cloned().unwrap();
    let me_v = core.store().local().batch_me.get(&id).cloned().unwrap();
    core.store()
        .update_keys(|k| {
            k.batch.insert(other.clone(), token.clone());
        })
        .unwrap();
    core.store()
        .update_local(|l| {
            l.batch_me.insert(other.clone(), me_v.clone());
        })
        .unwrap();
    let out = core.act(req(&other, "customer_back", &["0000002"])).unwrap();
    assert_eq!(out["row"]["state"], "needs_fix");
    assert_eq!(core.item(&other).unwrap().fix.unwrap().code, "forbidden");
}

const A2: &str = "00000000-0000-4000-8000-0000000000a2";

/// 받은 `send` 줄(창동 → 다산, 2대: 이름 있는 아이폰 · 이름 없는 갤럭시).
fn send_req(id: &str) -> ActRequest {
    let mut r = req(id, "send", &[]);
    r.units = vec![
        ActUnit { brand: "apple".into(), number: "testsn0001".into(), name: Some("아이폰 17 블랙 256GB".into()) },
        ActUnit { brand: "samsung".into(), number: "0000002".into(), name: None },
    ];
    r.to_place_id = Some(5);
    r
}

#[test]
fn kakao_move_text() {
    let mut ok = action_ok(A1, "send");
    ok["count"] = json!(2);
    ok["to_place"] = json!({"place_id":5,"name":"다산"});
    ok["move_id"] = json!(A1);
    ok["phoneclick"] = json!("이동");
    let s = Stub::start(vec![Reply::json(200, ok), Reply::json(200, action_ok(A2, "sell"))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    assert_eq!(core.act(send_req(A1)).unwrap()["row"]["state"], "received");
    let listed = |brand: &str, number: &str, name: Option<&str>| Listed {
        brand: brand.into(),
        number: number.into(),
        source: "자동".into(),
        original: None,
        name: name.map(str::to_string),
        code: None,
        doubt: None,
    };
    let want_list = vec![listed("아이폰", "TESTSN0001", Some("아이폰 17 블랙 256GB")), listed("갤럭시", "0000002", None)];
    let want = format!("[이동] 창동 → 다산 · 다산 김시험 · 12/4 14:05 · 2대\n\n{}", share_text(&want_list, &analyze_live(&[])));
    assert_eq!(core.kakao_move(A1).as_deref(), Some(want.as_str()));
    // 받은 판매 줄 · 없는 줄은 글이 없어요.
    assert_eq!(core.act(req(A2, "sell", &["0000003"])).unwrap()["row"]["state"], "received");
    assert!(core.kakao_move(A2).is_none());
    assert!(core.kakao_move("없는-일").is_none());
}

#[test]
fn kakao_move_none_while_sending() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    assert_eq!(core.act(send_req(A1)).unwrap()["row"]["state"], "sending");
    assert!(core.kakao_move(A1).is_none());
}
