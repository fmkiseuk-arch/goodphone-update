//! 2C Task 4·5: 받을 이동(약속 1-7·2-4) · 모델 찾기(약속 2-5).
mod support;

use goodphone_client::act::{ActRequest, ActUnit};
use goodphone_client::ids::uuid_v4;
use goodphone_client::moves::move_lines;
use goodphone_client::outbox::State;
use goodphone_client::session::LoginOutcome;
use serde_json::{json, Value};
use std::collections::BTreeMap;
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
    let v = core.incoming().unwrap();
    assert_eq!(s.seen()[0].path, "/api/v1/moves/incoming");
    assert_eq!(v["moves"].as_array().unwrap().len(), 2);
    assert!(v["note"].is_null());
    assert_eq!(v["moves"][0]["move_id"], "00000000-0000-4000-8000-0000000000b1");
    assert_eq!(v["moves"][0]["title"], "창동 → 다산 · 2대 · 0일째 · 이동");
    assert_eq!(core.status()["incoming"], 2);
}

#[test]
fn incoming_no_place() {
    let s = Stub::start(vec![Reply::json(200, json!({"place":null,"moves":[]}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let v = core.incoming().unwrap();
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
    let v = other.incoming().unwrap();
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
