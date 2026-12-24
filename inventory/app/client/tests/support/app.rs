//! 여러 시험이 같이 쓰는 앱 도우미: 로그인한 앱, 초안 만들기, 스텁 앱, 시험 JPEG.
#![allow(dead_code)]

use super::galaxy_raw;
use super::kit::{kit_app, Kit, T0};
use super::stub::TestClock;
use goodphone_client::http::{Api, Key, Timeouts};
use goodphone_client::outbox::{item_name, Fix, Item, RowKind, State};
use goodphone_client::session::{AppCore, LoginOutcome};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub fn galaxy(number: &str) -> Value {
    json!({"brand":"갤럭시","number":number,"source":"자동","raw":galaxy_raw(number),"format":"CODE_128"})
}

/// 시험 JPEG(`FF D8 FF E0` + 아무 바이트).
pub fn jpeg(dir: &Path, name: &str, seed: u8) -> PathBuf {
    let p = dir.join(name);
    let mut b = vec![0xFF, 0xD8, 0xFF, 0xE0];
    b.extend(std::iter::repeat_n(seed, 64));
    std::fs::write(&p, b).unwrap();
    p
}

/// 시험거래처 번호.
pub fn supplier_id(core: &AppCore) -> i64 {
    let lists = core.lists().unwrap();
    lists["suppliers"].as_array().unwrap().iter().find(|s| s["name"] == "시험거래처").unwrap()["supplier_id"].as_i64().unwrap()
}

pub fn place_id(core: &AppCore, name: &str) -> i64 {
    let lists = core.lists().unwrap();
    lists["places"].as_array().unwrap().iter().find(|p| p["name"] == name).unwrap()["place_id"].as_i64().unwrap()
}

/// 이름·비밀번호로 로그인한 앱(시험 서버, 폰 시계 T0). `clock_in`이면 오늘 창동 출근을 먼저 찍어요.
pub fn logged_in(kit: &mut Kit, dir: &Path, name: &str, pin: &str, clock_in: bool) -> (AppCore, TestClock) {
    if clock_in {
        kit.cmd(&format!("door clock_in {name} 2026-12-04 창동"));
    }
    let (core, clock) = kit_app(kit, dir);
    assert!(matches!(core.login(name, pin, None), Ok(LoginOutcome::Ok(_))), "{name} 로그인");
    (core, clock)
}

/// 이미 출근을 찍은 사람으로 로그인한 앱(새 폴더 = 새 기기, 폰 시계 T0).
pub fn kit_app_login(kit: &Kit, dir: &Path, name: &str, pin: &str) -> AppCore {
    let (core, _) = kit_app(kit, dir);
    assert!(matches!(core.login(name, pin, None), Ok(LoginOutcome::Ok(_))), "{name} 로그인");
    core
}

/// 초안을 만들어 폰을 붙이고 거래처·대수를 넣어요.
pub fn draft_with(core: &AppCore, carrier: &str, phones: Vec<Value>, sid: Option<i64>) -> String {
    core.draft_new();
    core.draft_begin_scan(carrier).unwrap();
    core.draft_attach(json!({ "phones": phones })).unwrap();
    let mut d = core.draft().unwrap();
    d.supplier_id = sid;
    d.declared_count = Some(d.phones.len() as u32);
    core.draft_save(&d).unwrap();
    d.batch_id
}

pub fn me_value(name: &str, role: &str, shared: bool) -> Value {
    json!({"person":{"name":name,"gen":"g1","role":role,"home_store":"다산","display":format!("다산 {name}"),"test":false},
        "device":{"device_id":1,"shared":shared},
        "session":{"scope":"device","batch_id":null,"expires_at":T0 + 86_400_000,"register_until_at":null},
        "work":{"working":true,"place_id":3,"place_name":"창동","store":"창동","guess":false,"unmapped":false,"source":"live","as_of":T0},
        "default_place_id":null})
}

/// 스텁에 붙은 앱: 기기 열쇠 `gp1_dev`와 김시험(staff)의 `me`를 써 둬요.
pub fn stub_core(base: &str, dir: &Path, clock: TestClock) -> AppCore {
    let core = AppCore::open(dir, Some(base), Timeouts::default(), Arc::new(clock)).unwrap();
    core.store().update_keys(|k| k.device = Some("gp1_dev".into())).unwrap();
    let me = me_value("김시험", "staff", false);
    core.store()
        .update_local(|l| {
            l.me = Some(me.clone());
            l.work_day = Some(("2026-12-04".into(), me["work"].clone()));
        })
        .unwrap();
    core
}

/// 영수증이 있는 200 답.
pub fn received(batch_id: &str) -> Value {
    json!({"batch_id":batch_id,"state":"pending","unit_count":1,"place":{"place_id":3,"name":"창동"},
           "registered_by":"다산 김시험 · 창동","registered_label":"다산 김시험","registered_at":T0,"in_date":"2026-12-04",
           "flags":[],"missing_photos":[],
           "receipt":{"v":1,"batch_id":batch_id,"name":"김시험","gen":"g1","role":"staff","display":"다산 김시험 · 창동",
                      "registered_at":T0,"place_id":3,"flags":[],"content_hash":"0".repeat(64),"sig":"1".repeat(64)}})
}

/// 시험이 앱 밖에서 서버에 직접 부르는 손님.
pub fn direct(kit: &Kit) -> Api {
    Api::new(&kit.base, Timeouts::default(), Arc::new(TestClock::at(T0)))
}

pub fn device_key(core: &AppCore) -> Key {
    Key(core.store().keys().device.unwrap())
}

/// 일의 200 답(영수증 있음).
pub fn action_ok(action_id: &str, kind: &str) -> Value {
    json!({"action_id":action_id,"kind":kind,"count":1,"place":{"place_id":3,"name":"창동"},"to_place":null,
           "done_by":"다산 김시험 · 창동","done_label":"다산 김시험","done_at":T0,"flags":[],"units":[],
           "receipt":{"v":1,"action_id":action_id,"kind":kind,"name":"김시험","gen":"g1","role":"staff","display":"다산 김시험 · 창동",
                      "done_at":T0,"place_id":3,"to_place_id":null,"flags":[],"content_hash":"0".repeat(64),"sig":"1".repeat(64)}})
}

/// 409 `action_blocked`(번호마다 '방금 판매됨').
pub fn blocked(late: bool, numbers: &[&str]) -> Value {
    let units: Vec<Value> = numbers
        .iter()
        .map(|n| json!({"brand":"samsung","number":n,"state":"out","group":"out_revivable","message":"방금 다산에서 판매(개통)됐어요","can":["revive"]}))
        .collect();
    json!({"error":{"code":"action_blocked","message":"안 되는 폰이 1대 있어요. 빼고 다시 해 주세요.","late":late,"units":units}})
}

/// 약속 2-3 모양의 일 몸.
pub fn action_body(action_id: &str, kind: &str, numbers: &[&str], done_at: i64) -> Value {
    let units: Vec<Value> = numbers.iter().map(|n| json!({"brand":"samsung","number":n})).collect();
    json!({"action_id":action_id,"kind":kind,"units":units,"to_place_id":null,"reason":null,"note":null,
           "place_id":null,"place_reason":null,"done_at":done_at,"clock_offset_ms":0,"seen_place_id":3,"receipt":null})
}

/// 일 줄을 보내기 대기에 바로 써요(김시험, 보내는 중).
pub fn put_action(core: &AppCore, action_id: &str, kind: &str, numbers: &[&str], created_at: i64) -> Item {
    let it = Item {
        batch_id: action_id.into(),
        kind: RowKind::Action,
        body: action_body(action_id, kind, numbers, created_at),
        by: Some(("김시험".into(), "g1".into())),
        state: State::Sending,
        created_at,
        ..Item::default()
    };
    core.store().write(&item_name(action_id), &it).unwrap();
    it
}

/// 입고 줄을 보내기 대기에 바로 써요(김시험).
pub fn put_batch(core: &AppCore, batch_id: &str, numbers: &[&str], state: State, created_at: i64) -> Item {
    let units: Vec<Value> = numbers.iter().map(|n| json!({"brand":"samsung","number":n,"carrier":"SKT"})).collect();
    let fix = (state == State::NeedsFix).then(|| Fix { code: "batch_blocked".into(), message: "막힌 번호가 있어요".into(), ..Fix::default() });
    let it = Item {
        batch_id: batch_id.into(),
        body: json!({"batch_id":batch_id,"supplier_id":7,"receive_method":"parcel","declared_count":units.len(),"units":units,
                     "registered_at":created_at,"clock_offset_ms":0,"seen_place_id":3,"receipt":null}),
        by: Some(("김시험".into(), "g1".into())),
        state,
        fix,
        created_at,
        ..Item::default()
    };
    core.store().write(&item_name(batch_id), &it).unwrap();
    it
}
