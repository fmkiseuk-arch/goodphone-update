//! Task 6: 미리 검사 · [등록] → 보내기 대기 · 사진 사본 · 초안 사본.
mod support;

use goodphone_client::http::{Api, Key, Sort, Timeouts};
use goodphone_client::outbox::State;
use goodphone_client::session::{AppCore, LoginOutcome};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use support::kit::{kit_app, Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::{apple_raw, galaxy_raw, TempDir};

fn galaxy(number: &str) -> Value {
    json!({"brand":"갤럭시","number":number,"source":"자동","raw":galaxy_raw(number),"format":"CODE_128"})
}

fn jpeg(dir: &Path, name: &str, seed: u8) -> PathBuf {
    let p = dir.join(name);
    let mut b = vec![0xFF, 0xD8, 0xFF, 0xE0];
    b.extend(std::iter::repeat_n(seed, 64));
    std::fs::write(&p, b).unwrap();
    p
}

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

/// 김시험이 오늘 창동에 출근해 로그인한 앱과 시험거래처 번호.
fn logged_in(kit: &mut Kit, dir: &Path, clock_in: bool) -> (AppCore, TestClock, i64) {
    if clock_in {
        kit.cmd("door clock_in 김시험 2026-12-04 창동");
    }
    let (core, clock) = kit_app(kit, dir);
    assert!(matches!(core.login("김시험", "0420", None), Ok(LoginOutcome::Ok(_))));
    let lists = core.lists().unwrap();
    let sid = lists["suppliers"].as_array().unwrap().iter().find(|s| s["name"] == "시험거래처").unwrap()["supplier_id"]
        .as_i64()
        .unwrap();
    (core, clock, sid)
}

/// 초안을 만들어 폰을 붙이고 거래처·대수를 넣어요.
fn draft_with(core: &AppCore, phones: Vec<Value>, sid: Option<i64>) {
    core.draft_new();
    core.draft_begin_scan("SKT").unwrap();
    core.draft_attach(json!({ "phones": phones })).unwrap();
    let mut d = core.draft().unwrap();
    d.supplier_id = sid;
    d.declared_count = Some(d.phones.len() as u32);
    core.draft_save(&d).unwrap();
}

fn stub_core(stub_base: &str, dir: &Path, role: &str) -> AppCore {
    let core = AppCore::open(dir, Some(stub_base), Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap();
    core.store().update_keys(|k| k.device = Some("gp1_dev".into())).unwrap();
    let me = json!({"person":{"name":"김시험","gen":"g1","role":role,"home_store":"다산","display":"다산 김시험","test":false},
        "device":{"device_id":1,"shared":false},
        "session":{"scope":"device","batch_id":null,"expires_at":T0 + 86_400_000,"register_until_at":null},
        "work":{"working":true,"place_id":3,"place_name":"창동","store":"창동","guess":false,"unmapped":false,"source":"live","as_of":T0},
        "default_place_id":null});
    core.store()
        .update_local(|l| {
            l.me = Some(me.clone());
            l.work_day = Some(("2026-12-04".into(), me["work"].clone()));
        })
        .unwrap();
    core
}

fn recent_count(kit: &Kit, core: &AppCore, batch_id: &str) -> usize {
    let api = Api::new(&kit.base, Timeouts::default(), Arc::new(TestClock::at(T0)));
    let key = Key(core.store().keys().device.unwrap());
    let a = api.get("/api/v1/batches/recent", Some(&key));
    a.json.unwrap()["batches"].as_array().unwrap().iter().filter(|b| b["batch_id"] == batch_id).count()
}

#[test]
fn register_sends_and_keeps_receipt() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c, sid) = logged_in(&mut kit, t.path(), true);
    draft_with(&core, vec![galaxy("0000001"), galaxy("0000002")], Some(sid));
    let checked = core.check().unwrap();
    assert_eq!(checked["counts"]["new"], 2);
    let item = core.register(&none()).ok().expect("등록");
    assert_eq!(item.state, State::Received);
    let answer = item.answer.unwrap();
    assert_eq!(answer["receipt"]["sig"].as_str().unwrap().len(), 64);
    assert_eq!(answer["registered_label"], "다산 김시험");
    assert!(core.draft().is_none());
    assert_eq!(item.by.as_ref().map(|b| b.0.as_str()), Some("김시험"));
}

#[test]
fn check_and_register_share_the_uuid() {
    let s = Stub::start(vec![
        Reply::json(200, json!({"units":[],"counts":{"new":1}})),
        Reply::json(500, json!({"error":{"code":"internal","message":"m"}})),
    ]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), "staff");
    draft_with(&core, vec![galaxy("0000001")], Some(7));
    let id = core.draft().unwrap().batch_id;
    core.check().unwrap();
    let item = core.register(&none()).ok().unwrap();
    assert_eq!(item.state, State::Sending);
    let seen = s.seen();
    assert_eq!(seen[0].path, "/api/v1/check");
    assert_eq!(seen[1].path, "/api/v1/batches");
    assert_eq!(seen[0].json()["batch_id"], id);
    assert_eq!(seen[1].json()["batch_id"], id);
    assert_eq!(seen[1].json()["units"][0]["number"], "0000001");
}

#[test]
fn double_tap_and_lost_answer_make_one_batch() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c, sid) = logged_in(&mut kit, t.path(), true);
    draft_with(&core, vec![galaxy("0000021"), galaxy("0000022")], Some(sid));
    let id = core.draft().unwrap().batch_id;
    let core = Arc::new(core);
    let hs: Vec<_> = (0..2)
        .map(|_| {
            let c = core.clone();
            std::thread::spawn(move || c.register(&BTreeMap::new()))
        })
        .collect();
    let results: Vec<_> = hs.into_iter().map(|h| h.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(results.iter().filter_map(|r| r.as_ref().err()).map(|e| e.code.as_str()).collect::<Vec<_>>(), vec!["empty"]);
    assert_eq!(core.items().len(), 1);
    assert_eq!(recent_count(&kit, &core, &id), 1);
    let sig = core.item(&id).unwrap().answer.unwrap()["receipt"]["sig"].clone();
    for _ in 0..2 {
        assert_eq!(core.send_one(&id), Sort::Received);
        assert_eq!(core.item(&id).unwrap().answer.unwrap()["receipt"]["sig"], sig);
    }
    assert_eq!(recent_count(&kit, &core, &id), 1);
    assert_eq!(core.items().len(), 1);
}

#[test]
fn odd_scanner_values_are_accepted_by_the_server() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c, sid) = logged_in(&mut kit, t.path(), true);
    let phones = vec![
        json!({"brand":"갤럭시","number":"0000011","source":"자동","raw":galaxy_raw("0000011") + "\u{1d}","format":"CODE_128"}),
        json!({"brand":"아이폰","number":"TESTSN0011","source":"자동","raw":format!("\t{} \r\n", apple_raw("TESTSN0011")),"format":"CODE_128"}),
        json!({"brand":"갤럭시","number":"0000012","source":"자동","raw":galaxy_raw("0000012"),"format":"CODE_128",
               "label":{"model":"갤럭시\nA17","colour":"가".repeat(70),"capacity":"128GB","key":"SM-A175NZAA"}}),
        json!({"brand":"갤럭시","number":"0000013","source":"자동","raw":galaxy_raw("0000013"),"format":"CODE_128","gtin":"880000000001"}),
    ];
    draft_with(&core, phones, Some(sid));
    let mut d = core.draft().unwrap();
    d.note = Some("첫 줄\n둘째 줄".into());
    d.tracking_no = Some("T".repeat(45));
    core.draft_save(&d).unwrap();
    let item = core.register(&none()).ok().expect("등록");
    assert_eq!(item.state, State::Received, "fix: {:?}", item.fix);
}

#[test]
fn refusals_before_sending() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), "staff");
    let refuse = |phones: Vec<Value>, edit: &dyn Fn(&mut goodphone_client::draft::Draft), retyped: BTreeMap<String, String>| {
        core.draft_drop();
        draft_with(&core, phones, Some(7));
        let mut d = core.draft().unwrap();
        edit(&mut d);
        core.draft_save(&d).unwrap();
        core.register(&retyped).err().expect("막혀야 해요")
    };
    let many: Vec<Value> = (1..=501).map(|i| json!({"brand":"갤럭시","number":format!("{i:07}"),"source":"자동"})).collect();
    let e = refuse(many, &|_| {}, none());
    assert_eq!((e.code.as_str(), e.message.as_str()), ("too_many", "한 묶음은 500대까지예요. 나눠서 등록해 주세요"));
    let e = refuse(vec![galaxy("0000001")], &|d| d.declared_count = None, none());
    assert_eq!((e.code.as_str(), e.message.as_str()), ("declared_count", "몇 대 왔는지 넣어 주세요"));
    // 9999를 넘는 수(송장 번호를 잘못 넣은 것 같은)는 넣어야 할 범위를 말해 줘요(화면 1/3의 글과 같아요).
    let e = refuse(vec![galaxy("0000001")], &|d| d.declared_count = Some(10_000), none());
    assert_eq!((e.code.as_str(), e.message.as_str()), ("declared_count", "몇 대 왔는지는 1~9999로 넣어 주세요"));
    let manual = json!({"brand":"아이폰","number":"TESTSN0002","source":"직접"});
    let e = refuse(vec![manual.clone()], &|_| {}, none());
    assert_eq!(e.code, "manual_retype");
    assert_eq!(e.numbers, vec!["TESTSN0002".to_string()]);
    let typed: BTreeMap<String, String> = [("TESTSN0002".to_string(), "testsn-0002".to_string())].into();
    let e = refuse(vec![manual], &|_| {}, typed);
    assert_eq!(e.code, "manual_photo");
    let e = refuse(vec![galaxy("0000001"), galaxy("0000002")], &|d| d.declared_count = Some(3), none());
    assert_eq!(e.code, "count_reason");
    let e = refuse(vec![galaxy("0000001")], &|d| d.supplier_id = None, none());
    assert_eq!(e.code, "supplier");
    let e = refuse(vec![galaxy("0000001")], &|d| d.place_id = Some(9), none());
    assert_eq!(e.code, "place_reason");
    assert!(s.seen().is_empty(), "막은 등록은 서버에 보내지 않아요");

    let t2 = TempDir::new();
    let office = stub_core(&s.base(), t2.path(), "office");
    draft_with(&office, vec![galaxy("0000001")], Some(7));
    assert_eq!(office.register(&none()).err().unwrap().code, "place");
    office.store().update_keys(|k| k.device = None).unwrap();
    assert_eq!(office.register(&none()).err().unwrap().code, "no_person");
    assert!(s.seen().is_empty());
}

#[test]
fn offline_register_is_kept() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c, sid) = logged_in(&mut kit, t.path(), false);
    core.me().ok().unwrap();
    assert_eq!(core.store().local().work_day.unwrap().1["working"], false);
    drop(core);
    let core = AppCore::open(t.path(), Some(&closed_base()), Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap();
    draft_with(&core, vec![galaxy("0000031")], Some(sid));
    let item = core.register(&none()).ok().expect("저장은 돼요");
    assert_eq!(item.state, State::Sending);
    assert!(t.path().join(format!("outbox/{}.json", item.batch_id)).exists());
    assert_eq!(core.take_warning().as_deref(), Some("출근을 찍었는지 확인해 주세요"));
    assert_eq!(core.take_warning(), None);
}

#[test]
fn supplier_id_wins_over_name() {
    let s = Stub::start(vec![Reply::json(500, json!({})), Reply::json(500, json!({}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), "staff");
    draft_with(&core, vec![galaxy("0000001")], Some(7));
    let mut d = core.draft().unwrap();
    d.supplier_name = Some("시험거래처".into());
    core.draft_save(&d).unwrap();
    core.register(&none()).ok().unwrap();
    let body = s.seen()[0].json();
    assert_eq!(body["supplier_id"], 7);
    assert_eq!(body["supplier_name"], Value::Null);

    draft_with(&core, vec![galaxy("0000002")], None);
    let mut d = core.draft().unwrap();
    d.supplier_name = Some(" 새거래처\n".into());
    core.draft_save(&d).unwrap();
    core.register(&none()).ok().unwrap();
    let body = s.seen()[1].json();
    assert_eq!(body["supplier_id"], Value::Null);
    assert_eq!(body["supplier_name"], "새거래처");
}

#[test]
fn item_keeps_draft_snapshot() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let scans = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), "staff");
    drop(s);
    let p1 = jpeg(scans.path(), "label-1.jpg", 1);
    let p2 = jpeg(scans.path(), "label-2.jpg", 2);
    let mut a = galaxy("0000041");
    a["photo"] = json!(p1.to_string_lossy());
    let mut b = galaxy("0000042");
    b["photo"] = json!(p2.to_string_lossy());
    draft_with(&core, vec![a, b], Some(7));
    let mut d = core.draft().unwrap();
    d.phones[0].shown = Some(goodphone_client::draft::AppModel { model: "고친 이름".into(), colour: "블랙".into(), capacity: "".into() });
    core.draft_save(&d).unwrap();
    let item = core.register(&none()).ok().unwrap();
    let snap = item.draft.clone().unwrap();
    assert_eq!(snap.batch_id, d.batch_id);
    assert_eq!(snap.phones.len(), 2);
    assert_eq!(snap.phones[0].phone.number, "0000041");
    assert_eq!(snap.phones[0].shown, d.phones[0].shown);
    std::fs::remove_file(&p1).unwrap();
    std::fs::remove_file(&p2).unwrap();
    for p in &snap.phones {
        let path = PathBuf::from(p.phone.photo.as_ref().unwrap());
        assert!(path.starts_with(t.path().join("photos")), "{path:?}");
        assert!(path.exists());
    }
    assert_eq!(item.photos.len(), 2);
    assert_eq!(item.body["units"][0]["photos"][0]["kind"], "label");
}

#[test]
fn registrant_and_offset_go_in_the_body() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, clock, sid) = logged_in(&mut kit, t.path(), true);
    clock.set(T0 - 3_000);
    core.me().ok().unwrap();
    assert_eq!(core.store().local().clock_offset_ms, Some(3_000));
    let place = core.lists().unwrap()["places"].as_array().unwrap().iter().find(|p| p["name"] == "창동").unwrap()["place_id"].clone();
    drop(core);
    let core = AppCore::open(t.path(), Some(&closed_base()), Timeouts::default(), Arc::new(clock.clone())).unwrap();
    draft_with(&core, vec![galaxy("0000051")], Some(sid));
    let item = core.register(&none()).ok().unwrap();
    assert_eq!(item.body["clock_offset_ms"], 3_000);
    assert_eq!(item.body["seen_place_id"], place);
    assert_eq!(item.body["registered_at"], T0 - 3_000);
    assert_eq!(item.body["receipt"], Value::Null);
    assert_eq!(item.by.as_ref().map(|b| b.0.as_str()), Some("김시험"));
}
