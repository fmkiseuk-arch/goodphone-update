//! 2C Task 4·5: 받을 이동(약속 1-7·2-4) · 모델 찾기(약속 2-5).
mod support;

use goodphone_client::act::{ActRequest, ActUnit};
use goodphone_client::ids::uuid_v4;
use goodphone_client::moves::{move_lines, stock_lines, stock_query};
use goodphone_client::outbox::State;
use goodphone_client::session::LoginOutcome;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};
use support::app::{draft_with, galaxy, logged_in, place_id, stub_core, supplier_id};
use support::kit::{kit_app, Kit, T0};
use support::stub::{Reply, Stub, TestClock};
use support::TempDir;

fn model() -> Value {
    json!({"model_name":"SM-A175N","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB"})
}

/// 창동 → 다산 2대, 한 대는 받았어요(T0 = 12/4 14:05 한국 시각).
fn sample_move() -> Value {
    json!({"move_id":"00000000-0000-4000-8000-0000000000b1","phoneclick":"이동",
           "from":{"place_id":3,"name":"창동"},"to":{"place_id":5,"name":"다산"},
           "sent_at":T0,"sent_by":"다산 김시험 · 창동","count":2,"left":1,"days":0,"state":"partial",
           "units":[{"brand":"samsung","number":"0000001","result":"received","model":model()},
                    {"brand":"samsung","number":"0000002","result":null,"model":null}]})
}

#[test]
fn move_line_texts() {
    let v = move_lines(&sample_move());
    assert_eq!(v["title"], "창동 → 다산 · 2대 · 0일째 · 이동");
    assert_eq!(v["sub"], "일부 받음, 남은 1대 · 다산 김시험 · 창동 · 12/4 14:05");
    assert_eq!(v["units"][0]["line"], "0000001 · 갤럭시 A17 그레이 128GB · 받음");
    assert_eq!(v["units"][1]["line"], "0000002 · 모델 모름 · 아직");
    // 화면 U4: 아직 안 받은 번호만 [찍어서 받기]의 맞춰 볼 번호예요.
    assert_eq!((v["units"][0]["open"].as_bool(), v["units"][1]["open"].as_bool()), (Some(false), Some(true)));
    let mut all_left = sample_move();
    all_left["left"] = json!(2);
    all_left["state"] = json!("open");
    assert_eq!(move_lines(&all_left)["sub"], "이동중 · 다산 김시험 · 창동 · 12/4 14:05");
    for (result, text) in [("received_other", "수령 변경"), ("sold", "받고 판매"), ("cancelled", "보내기 취소"), ("returned", "반품"), ("lost", "분실")] {
        let mut m = sample_move();
        m["units"][0]["result"] = json!(result);
        assert!(move_lines(&m)["units"][0]["line"].as_str().unwrap().ends_with(&format!(" · {text}")), "{result}");
    }
}

#[test]
fn incoming_count_in_status() {
    let mut second = sample_move();
    second["move_id"] = json!("00000000-0000-4000-8000-0000000000b2");
    let s = Stub::start(vec![Reply::json(200, json!({"place":{"place_id":5,"name":"다산"},"moves":[sample_move(), second]}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    assert!(core.status()["incoming"].is_null(), "아직 모르면 null");
    let v = core.incoming(None).unwrap();
    assert_eq!(s.seen()[0].path, "/api/v1/moves/incoming");
    assert_eq!(v["moves"].as_array().unwrap().len(), 2);
    assert!(v["note"].is_null());
    assert_eq!(v["moves"][0]["move_id"], "00000000-0000-4000-8000-0000000000b1");
    assert_eq!(v["moves"][0]["title"], "창동 → 다산 · 2대 · 0일째 · 이동");
    assert_eq!(core.status()["incoming"], 2);
    core.logout(0).unwrap();
    assert!(core.status()["incoming"].is_null(), "로그아웃한 폰에 앞 사람의 수가 남았어요");
}

/// 묻는 사이에 공용 폰이 되면(사람이 없어지면) 늦게 온 수를 적지 않아요: 그 뒤로는 고칠 사람이 없어서 계속 남아요.
#[test]
fn late_incoming_count_is_not_kept_without_a_person() {
    let s = Stub::start(vec![Reply::json(200, json!({"place":null,"moves":[sample_move()]})).delay_ms(700)]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    std::thread::scope(|sc| {
        let h = sc.spawn(|| core.incoming(None));
        let t0 = Instant::now();
        while s.seen().is_empty() && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        core.store().update_local(|l| l.me.as_mut().unwrap()["person"] = Value::Null).unwrap();
        assert_eq!(h.join().unwrap().unwrap()["moves"].as_array().unwrap().len(), 1);
    });
    assert!(core.status()["incoming"].is_null());
}

/// 공용 폰([공용 폰으로] 뒤의 기기 열쇠에는 사람이 없어요): 사람이 있던 때의 '받을 이동 n건'은 지워요. 받을 이동은 이름·비밀번호를
/// 넣은 그 일 번호의 열쇠로 묻고, 그 사람의 수는 첫 화면에 남기지 않아요.
#[test]
fn shared_phone_asks_incoming_with_the_name_given() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    core.incoming(None).unwrap();
    assert_eq!(core.status()["incoming"], 0);
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device share {dev}"));
    assert!(core.me().ok().unwrap().person.is_none());
    assert!(core.status()["incoming"].is_null(), "공용 폰에 앞 사람의 수가 남았어요");
    assert_eq!(core.incoming(None).unwrap_err().code, "need_person");

    let id = uuid_v4();
    assert!(matches!(core.login("김시험", "0420", Some(&id)), Ok(LoginOutcome::Ok(_))));
    let v = core.incoming(Some(&id)).unwrap();
    assert_eq!(v["place"]["name"], "창동");
    assert!(v["moves"].as_array().unwrap().is_empty());
    assert!(core.status()["incoming"].is_null(), "이름을 넣은 사람의 수가 첫 화면에 남았어요");
}

#[test]
fn incoming_no_place() {
    let s = Stub::start(vec![Reply::json(200, json!({"place":null,"moves":[]}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let v = core.incoming(None).unwrap();
    assert_eq!(v["note"], "근무 매장을 몰라서 받을 이동을 못 찾았어요. 출근을 찍었는지 확인해 주세요");
    assert!(v["moves"].as_array().unwrap().is_empty());
    assert_eq!(core.status()["incoming"], 0);
}

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

#[test]
fn send_then_incoming() {
    let mut kit = Kit::start(&[]);
    kit.cmd("door clock_in 이시험 2026-12-04 다산");
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let bid = draft_with(&core, "SKT", vec![galaxy("0000001")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
    kit.cmd(&format!("batch confirm {bid}"));
    let dasan = place_id(&core, "다산");
    let id = uuid_v4();
    let req = ActRequest {
        action_id: id.clone(),
        kind: "send".into(),
        units: vec![ActUnit { brand: "samsung".into(), number: "0000001".into(), name: None }],
        to_place_id: Some(dasan),
        reason: None,
        note: None,
        place_id: None,
        place_reason: None,
    };
    let out = core.act(req).unwrap();
    assert_eq!(out["row"]["state"], "received", "{:?}", core.item(&id).unwrap().fix);
    assert_eq!(out["answer"]["move_id"], id.as_str());
    assert_eq!(out["answer"]["phoneclick"], "이동");

    // 다산에 출근한 이시험의 앱(다른 폴더)
    let t2 = TempDir::new();
    let (other, _c2) = kit_app(&kit, t2.path());
    assert!(matches!(other.login("이시험", "1357", None), Ok(LoginOutcome::Ok(_))));
    let v = other.incoming(None).unwrap();
    assert_eq!(v["place"]["name"], "다산");
    let moves = v["moves"].as_array().unwrap();
    assert_eq!(moves.len(), 1);
    assert_eq!(moves[0]["move_id"], id.as_str());
    assert_eq!(other.status()["incoming"], 1);
    let look = other.look_view(&[json!({"brand":"samsung","number":"0000001"})], None, None).unwrap();
    let row = look["rows"].as_array().unwrap().iter().find(|r| r["group"] == "incoming_here").expect("incoming_here 줄");
    let kinds: Vec<&str> = row["buttons"].as_array().unwrap().iter().map(|b| b["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, vec!["receive", "sell"]);
}

#[test]
fn stock_query_length() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let e = stock_query("7").unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("bad_query", "두 글자에서 40글자까지 넣어 주세요"));
    assert_eq!(stock_query(&"가".repeat(41)).unwrap_err().code, "bad_query");
    assert_eq!(stock_query("  7  ").unwrap_err().code, "bad_query");
    assert_eq!(stock_query(&format!("{} {}", "가".repeat(20), "나".repeat(20))).unwrap(), format!("{} {}", "가".repeat(20), "나".repeat(20)));
    assert_eq!(stock_query(" 1 7 ").unwrap(), "1 7");
    assert_eq!(core.stock_search("7").unwrap_err().code, "bad_query");
    assert!(s.seen().is_empty(), "짧은 글은 서버를 부르지 않아요");
}

#[test]
fn stock_query_encoded() {
    let s = Stub::start(vec![Reply::json(200, json!({"place":null,"more":false,"rows":[]}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let v = core.stock_search(" 17 256 ").unwrap();
    assert_eq!(s.seen()[0].path, "/api/v1/stock?q=17%20256");
    assert!(v["rows"].as_array().unwrap().is_empty());
    assert!(v["more_note"].is_null());
}

#[test]
fn stock_line_texts() {
    let answer = json!({"place":{"place_id":3,"name":"창동"},"more":false,"rows":[
        {"model":{"model_name":"UIP17-256","pet_name":"아이폰 17","colour":"블랙","capacity":"256GB"},
         "places":[{"place_id":3,"name":"창동","stock":3,"pending":1},{"place_id":5,"name":"다산","stock":1,"pending":0}],
         "customer_out":1,"transit":0},
        {"model":{"model_name":"SM-A175N","pet_name":null,"colour":"","capacity":"128GB"},
         "places":[{"place_id":5,"name":"다산","stock":0,"pending":2}],"customer_out":0,"transit":0},
        {"model":{"model_name":"SM-S942N","pet_name":"갤럭시 S26","colour":"블랙","capacity":"256GB"},
         "places":[],"customer_out":2,"transit":3}]});
    let v = stock_lines(&answer);
    let rows = v["rows"].as_array().unwrap();
    assert_eq!(rows[0]["title"], "아이폰 17 블랙 256GB");
    assert_eq!(rows[0]["places"], "창동 3(+1) · 다산 1");
    assert_eq!(rows[0]["extra"], "고객분출 1");
    assert_eq!(rows[1]["title"], "SM-A175N 128GB");
    assert_eq!(rows[1]["places"], "다산 0(+2)");
    assert!(rows[1]["extra"].is_null());
    assert_eq!(rows[2]["places"], "");
    assert_eq!(rows[2]["extra"], "고객분출 2 · 이동중 3");
    assert!(v["more_note"].is_null());
    let mut more = answer.clone();
    more["more"] = json!(true);
    assert_eq!(stock_lines(&more)["more_note"], "50줄까지만 보여요. 더 자세히 넣어 주세요");
}
