//! Task 6: 미리 검사 · [등록] → 보내기 대기 · 사진 사본 · 초안 사본.
mod support;

use goodphone_client::http::{Api, Key, Sort, Timeouts};
use goodphone_client::outbox::{FixAction, State};
use goodphone_client::session::{AppCore, LoginOutcome};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use support::app::received;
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

/// `f`가 참이 될 때까지 `limit`까지만 기다려요.
fn wait_for(limit: Duration, f: &dyn Fn() -> bool) -> bool {
    let t0 = Instant::now();
    while !f() && t0.elapsed() < limit {
        std::thread::sleep(Duration::from_millis(10));
    }
    f()
}

/// 펌프가 앞 입고의 사진을 올리느라 잠금을 오래 잡고 있어도 [등록]은 바로 보내기 대기에 남아요(t14 act_saves_while_pump_busy의 짝).
/// 10초쯤 기다려도 차례가 안 오면 보내는 중인 줄로 돌아오고, 그 묶음은 펌프가 보내요(그사이 앱이 꺼졌다 켜져도).
#[test]
fn register_saves_while_pump_busy() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), "staff");
    draft_with(&core, vec![galaxy("0000061")], Some(7));
    let id = core.draft().unwrap().batch_id;
    std::thread::scope(|sc| {
        let g = core.pump_lock();
        let h = sc.spawn(|| core.register(&none()));
        let saved = wait_for(Duration::from_secs(5), &|| core.item(&id).is_some() && core.draft().is_none());
        let returned = wait_for(Duration::from_secs(20), &|| h.is_finished());
        drop(g);
        let out = h.join().unwrap();
        assert!(saved, "펌프가 잠금을 잡은 동안 입고가 보내기 대기에 남지 않았어요");
        assert!(returned, "펌프가 잠금을 잡은 동안 [등록]이 돌아오지 않았어요");
        assert_eq!(out.ok().unwrap().state, State::Sending);
    });
    assert!(s.seen().is_empty(), "잠금 없이는 보내지 않아요");
    drop(core);
    let core = AppCore::open(t.path(), Some(&s.base()), Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap();
    s.push(Reply::json(200, received(&id)));
    assert_eq!(core.pump().received, 1);
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    assert_eq!(s.seen().len(), 1);
}

/// 펌프가 곧 끝나면 [등록]은 포기하지 않고 기다렸다 보내서 받은 답으로 돌아와요([카톡으로 보내기]는 받은 답의 화면에만 있어요).
#[test]
fn register_waits_for_a_short_pump_then_sends() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), "staff");
    draft_with(&core, vec![galaxy("0000062")], Some(7));
    let id = core.draft().unwrap().batch_id;
    s.push(Reply::json(200, received(&id)));
    std::thread::scope(|sc| {
        let g = core.pump_lock();
        let h = sc.spawn(|| core.register(&none()));
        wait_for(Duration::from_secs(5), &|| core.item(&id).is_some());
        std::thread::sleep(Duration::from_secs(1));
        assert!(!h.is_finished(), "차례를 기다리지 않고 바로 포기했어요");
        drop(g);
        assert_eq!(h.join().unwrap().ok().unwrap().state, State::Received);
    });
    assert_eq!(s.seen().len(), 1);
}

/// 차례를 기다리는 동안 펌프가 그 묶음을 먼저 보냈으면 또 보내지 않아요. 받았든 고칠 것이 있든 그 결과로 돌아와요.
#[test]
fn register_does_not_resend_what_the_pump_sent() {
    let blocked = json!({"error":{"code":"batch_blocked","message":"막힌 번호가 있어요","units":[{"brand":"samsung","number":"0000063","message":"이미 있는 번호예요"}]}});
    for state in [State::Received, State::NeedsFix] {
        let s = Stub::start(vec![]);
        let t = TempDir::new();
        let core = stub_core(&s.base(), t.path(), "staff");
        draft_with(&core, vec![galaxy("0000063")], Some(7));
        let id = core.draft().unwrap().batch_id;
        s.push(if state == State::Received { Reply::json(200, received(&id)) } else { Reply::json(409, blocked.clone()) });
        std::thread::scope(|sc| {
            let g = core.pump_lock();
            let h = sc.spawn(|| core.register(&none()));
            wait_for(Duration::from_secs(5), &|| core.item(&id).is_some());
            // 펌프가 하는 일(잠금은 위에서 잡고 있어요).
            core.send_one(&id);
            drop(g);
            assert_eq!(h.join().unwrap().ok().unwrap().state, state);
        });
        assert_eq!(s.seen().len(), 1, "{state:?}: 한 번만 보내요");
        assert_eq!(core.items().len(), 1);
        assert!(core.draft().is_none());
    }
}

/// [등록]이 사진 사본을 만드는 바로 그때 찍은 것이 붙어도 그 폰은 사라지지 않아요: 등록한 입고에 들어 있거나, 새 초안에 남아요.
#[test]
fn phone_attached_while_registering_is_never_lost() {
    for round in 0..30 {
        let t = TempDir::new();
        let core = stub_core(&closed_base(), t.path(), "staff");
        let mut phones = Vec::new();
        for i in 0..5u8 {
            let mut p = galaxy(&format!("000008{i}"));
            p["photo"] = json!(jpeg(t.path(), &format!("label-000008{i}-1.jpg"), i));
            phones.push(p);
        }
        draft_with(&core, phones, Some(7));
        // 붙은 것이 먼저여도 대수가 다르다고 막히지 않게 사유를 넣어 둬요.
        let mut d = core.draft().unwrap();
        d.count_reason = Some("한 대 더 왔어요".into());
        core.draft_save(&d).unwrap();
        let go = std::sync::Barrier::new(2);
        let item = std::thread::scope(|sc| {
            let h = sc.spawn(|| {
                go.wait();
                core.register(&none())
            });
            go.wait();
            std::thread::sleep(Duration::from_millis(round % 10));
            core.draft_attach(json!({"phones":[galaxy("0000090")]})).unwrap();
            h.join().unwrap().expect("등록")
        });
        let in_row = item.body["units"].to_string().contains("0000090");
        let left = core.draft();
        let in_draft = left.as_ref().map(|d| d.phones.iter().any(|p| p.phone.number == "0000090")).unwrap_or(false);
        assert!(in_row != in_draft, "{round}: 찍은 폰이 사라졌거나 두 곳에 있어요(입고 {in_row}, 초안 {in_draft})");
        assert!(left.map(|d| d.batch_id != item.batch_id && d.phones.len() == 1).unwrap_or(in_row), "{round}");
        assert_eq!(core.items().len(), 1);
    }
}

/// 보내기 대기에 저장하자마자 앱이 꺼져 같은 번호의 초안이 남아도 묶음은 하나예요: 먼저 저장한 것을 그대로 보내고 초안을 치워요.
#[test]
fn register_after_a_crash_keeps_the_saved_item() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), "staff");
    draft_with(&core, vec![galaxy("0000064")], Some(7));
    let left = core.draft().unwrap();
    let first = core.register(&none()).ok().unwrap();
    core.store().write("draft.json", &left).unwrap();
    drop(core);
    let s = Stub::start(vec![Reply::json(200, received(&left.batch_id))]);
    let core = AppCore::open(t.path(), Some(&s.base()), Timeouts::default(), Arc::new(TestClock::at(T0 + 60_000))).unwrap();
    assert_eq!(core.draft_save(&left).unwrap_err().code, "already_registered");
    let again = core.register(&none()).ok().unwrap();
    assert_eq!(again.state, State::Received);
    assert_eq!(again.body, first.body);
    assert_eq!((core.items().len(), core.draft().is_none()), (1, true));
    assert_eq!(s.seen().len(), 1);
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

/// APPSCAN-1: 라벨 사진 없이 손으로 넣은 번호로 [등록]이 막히면, 글이 알려 주는 대로 [더 찍기]에서 같은 번호를 한 번 더 넣으면 등록돼요.
#[test]
fn typed_phone_registers_after_a_round_with_its_photo() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c, sid) = logged_in(&mut kit, t.path(), true);
    let typed = |photo: Option<PathBuf>| json!({"brand":"아이폰","number":"TESTSN0012","source":"직접","photo":photo});
    draft_with(&core, vec![typed(None)], Some(sid));
    let retyped: BTreeMap<String, String> = [("TESTSN0012".to_string(), "TESTSN0012".to_string())].into();
    let e = core.register(&retyped).expect_err("막혀야 해요");
    assert_eq!((e.code.as_str(), e.numbers), ("manual_photo", vec!["TESTSN0012".to_string()]));
    assert_eq!(
        e.message,
        "손으로 넣은 번호는 라벨 사진이 있어야 해요. [← 2/3으로] → [더 찍기] → 라벨을 네모에 맞추고 [직접 넣기]로 같은 번호를 한 번 더 넣어 주세요"
    );
    core.draft_begin_scan("SKT").unwrap();
    core.draft_attach(json!({ "phones": [typed(Some(jpeg(t.path(), "label-TESTSN0012-1.jpg", 7)))] })).unwrap();
    let item = core.register(&retyped).expect("등록");
    assert_eq!(item.state, State::Received, "fix: {:?}", item.fix);
    let units = item.body["units"].as_array().unwrap();
    assert_eq!((units.len(), units[0]["photos"].as_array().unwrap().len()), (1, 1));
}

/// [붙여넣기]로 넣은 폰(PA-2)은 한 번 더 치기도 라벨 사진도 없이 등록돼요(진짜 서버). 같이 있는 손으로 넣은 번호는 전처럼 막혀요.
/// 서버가 막아서 [고치기 → 초안으로] 되돌려도 붙인 폰이에요: 다시 등록할 때도 사진을 달라고 하지 않아요.
#[test]
fn pasted_phones_register_without_retype_or_photo() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c, sid) = logged_in(&mut kit, t.path(), true);
    let pasted = |brand: &str, number: &str, name: &str| {
        json!({"brand":brand,"number":number,"source":"붙임","doubt":false,"label_doubt":false,"pasted":{"name_text":name,"note":null,"doubts":[]}})
    };
    let typed = json!({"brand":"아이폰","number":"TESTSN0071","source":"직접"});
    let phones = vec![
        pasted("갤럭시", "1234567", "SM-S942N_256G 블랙"),
        pasted("아이폰", "QW3RT5YU8P", "UIP17PR-256 (아이폰 17 프로 256G) 실버"),
        pasted("갤럭시", "7654321", ""),
        galaxy("0000071"),
        typed,
    ];
    draft_with(&core, phones, Some(sid));
    let retyped: BTreeMap<String, String> = [("TESTSN0071".to_string(), "TESTSN0071".to_string())].into();
    assert_eq!(core.register(&none()).expect_err("막혀야 해요").numbers, vec!["TESTSN0071".to_string()]);
    let e = core.register(&retyped).expect_err("막혀야 해요");
    assert_eq!((e.code.as_str(), e.numbers), ("manual_photo", vec!["TESTSN0071".to_string()]));

    let mut d = core.draft().unwrap();
    d.drop_phone("apple", "TESTSN0071");
    d.declared_count = Some(4);
    core.draft_save(&d).unwrap();
    assert_eq!(core.check().unwrap()["counts"]["new"], 4);
    let item = core.register(&none()).expect("등록");
    assert_eq!((item.state, item.photos_lost), (State::Received, 0), "fix: {:?}", item.fix);
    let units = item.body["units"].as_array().unwrap();
    let sent: Vec<_> = units.iter().map(|u| (u["read"].as_str().unwrap(), u["via"].as_str(), u["name_text"].as_str())).collect();
    assert_eq!(
        sent,
        [
            ("manual", Some("paste"), Some("SM-S942N_256G 블랙")),
            ("manual", Some("paste"), Some("UIP17PR-256 (아이폰 17 프로 256G) 실버")),
            ("manual", Some("paste"), None),
            ("auto", None, None),
        ]
    );

    // 이미 들어온 번호를 또 붙이면 서버가 막아요 → 초안으로 되돌려 빼고 다시 등록해요.
    let phones = vec![pasted("갤럭시", "1234567", "SM-S942N_256G 블랙"), pasted("갤럭시", "2345678", "SM-S942N_256G 블랙")];
    draft_with(&core, phones, Some(sid));
    let item = core.register(&none()).expect("보내기 대기");
    assert_eq!(item.state, State::NeedsFix);
    core.fix(&item.batch_id, FixAction::BackToDraft).unwrap();
    let mut d = core.draft().unwrap();
    assert!(d.phones.iter().all(|p| p.phone.source == "붙임" && p.phone.pasted.is_some()));
    d.drop_phone("samsung", "1234567");
    d.declared_count = Some(1);
    core.draft_save(&d).unwrap();
    assert_eq!(core.register(&none()).expect("등록").state, State::Received);
}

/// NEWEYE-4: 저장 공간이 모자라 라벨 사진을 못 베꼈을 때. 손으로 넣은 번호는 맞춰 볼 것이 그 사진뿐이라 등록을 멈추고 초안을 그대로 둬요.
/// 찍은 번호는 사진 없이 등록하고 사진이 빠진 폰 수를 화면에 줘요. 전에는 둘 다 말없이 사진 없이 등록됐어요.
#[test]
fn register_tells_when_a_label_photo_cannot_be_copied() {
    let s = Stub::with_fallback(vec![], Reply::json(500, json!({"error":{"code":"internal","message":"m"}})));
    let t = TempDir::new();
    let scans = TempDir::new();
    let core = stub_core(&s.base(), t.path(), "staff");
    let with_photo = |mut p: Value, name: &str, seed: u8| {
        p["photo"] = json!(jpeg(scans.path(), name, seed).to_string_lossy());
        p
    };
    let typed = json!({"brand":"아이폰","number":"TESTSN0051","source":"직접"});
    let retyped: BTreeMap<String, String> = [("TESTSN0051".to_string(), "TESTSN0051".to_string())].into();
    let draft_file = || std::fs::read(t.path().join("draft.json")).unwrap();
    // 사진 폴더 자리에 파일이 있어서 사본을 못 만들어요(꽉 찬 폰처럼 쓰기가 실패해요. 초안 · 보내기 대기는 써져요).
    let photos = t.path().join("photos");
    std::fs::write(&photos, b"x").unwrap();
    draft_with(&core, vec![with_photo(galaxy("0000051"), "label-51.jpg", 1), with_photo(typed, "label-TESTSN0051.jpg", 2)], Some(7));
    let before = draft_file();
    let e = core.register(&retyped).expect_err("손으로 넣은 번호의 사진을 못 베끼면 막혀야 해요");
    assert_eq!((e.code.as_str(), e.message.as_str()), ("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요"));
    // 라벨 사진 파일이 사진이 아니면 그 번호를 알려 줘요.
    std::fs::write(scans.path().join("label-TESTSN0051.jpg"), b"not a photo").unwrap();
    let e = core.register(&retyped).expect_err("손으로 넣은 번호의 사진을 못 읽으면 막혀야 해요");
    assert_eq!((e.code.as_str(), e.numbers), ("manual_photo", vec!["TESTSN0051".to_string()]));
    assert_eq!(draft_file(), before, "막힌 등록이 초안을 바꿨어요");
    assert!(core.items().is_empty() && s.seen().is_empty(), "막힌 등록을 보내기 대기에 넣거나 보냈어요");
    // 저장 공간을 비우고 다시 누르면 사진과 같이 등록돼요.
    std::fs::remove_file(&photos).unwrap();
    jpeg(scans.path(), "label-TESTSN0051.jpg", 2);
    let item = core.register(&retyped).expect("등록");
    assert_eq!((item.photos.len(), &core.row_view(&item)["photos_lost"]), (2, &json!(0)));

    // 찍은 번호만 있으면 등록돼요. 사본을 못 만들었거나(52) 사진 파일이 그사이 없어진(53) 폰은 세고, 처음부터 사진이 없던 폰(54)은 세지 않아요.
    std::fs::remove_dir_all(&photos).unwrap();
    std::fs::write(&photos, b"x").unwrap();
    let scanned = vec![with_photo(galaxy("0000052"), "label-52.jpg", 3), with_photo(galaxy("0000053"), "label-53.jpg", 4), galaxy("0000054")];
    draft_with(&core, scanned, Some(7));
    std::fs::remove_file(scans.path().join("label-53.jpg")).unwrap();
    let item = core.register(&none()).expect("찍은 번호는 사진을 못 베껴도 등록돼요");
    assert!(item.photos.is_empty() && core.draft().is_none());
    assert!(item.body["units"].as_array().unwrap().iter().all(|u| u["photos"] == json!([])), "{}", item.body["units"]);
    let sent = s.seen().pop().expect("서버에 보내요").json();
    assert_eq!((&sent["batch_id"], sent["units"].as_array().unwrap().len()), (&json!(item.batch_id), 3));
    assert_eq!(core.row_view(&core.item(&item.batch_id).unwrap())["photos_lost"], 2);
}

// NEWEYE-4 검토: 막힌 [등록]은 그때까지 만든 사진 사본도 치워요(어느 묶음 · 초안도 모르는 사본은 지워 줄 곳이 없어서, 앱을 지울 때까지 폰의 자리를
// 차지해요). 되돌린 초안과 보내기 대기의 다른 묶음이 쓰는 사본은 그대로 둬요.
#[test]
fn refused_register_leaves_no_orphan_copies() {
    let s = Stub::with_fallback(vec![], Reply::json(500, json!({"error":{"code":"internal","message":"m"}})));
    let t = TempDir::new();
    let scans = TempDir::new();
    let core = stub_core(&s.base(), t.path(), "staff");
    let with_photo = |mut p: Value, name: &str, seed: u8| {
        p["photo"] = json!(jpeg(scans.path(), name, seed).to_string_lossy());
        p
    };
    let by_hand = |n: &str, seed: u8| with_photo(json!({"brand":"아이폰","number":n,"source":"직접"}), &format!("label-{n}.jpg"), seed);
    let not_a_photo = |n: &str| std::fs::write(scans.path().join(format!("label-{n}.jpg")), b"not a photo").unwrap();
    let retyped: BTreeMap<String, String> = ["TESTSN0061", "TESTSN0063", "TESTSN0065"].iter().map(|n| (n.to_string(), n.to_string())).collect();
    let copies = || {
        let dir = std::fs::read_dir(t.path().join("photos")).unwrap();
        let mut names: Vec<String> = dir.map(|f| f.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    };
    let draft_file = || std::fs::read(t.path().join("draft.json")).unwrap();

    // 찍은 폰 두 대의 사본을 만든 뒤에, 손으로 넣은 번호의 라벨 사진이 사진이 아니라서 막혀요.
    draft_with(&core, vec![with_photo(galaxy("0000061"), "label-61.jpg", 1), with_photo(galaxy("0000062"), "label-62.jpg", 2), by_hand("TESTSN0061", 3)], Some(7));
    not_a_photo("TESTSN0061");
    let before = draft_file();
    let e = core.register(&retyped).expect_err("손으로 넣은 번호의 사진을 못 읽으면 막혀야 해요");
    assert_eq!((e.code.as_str(), e.numbers), ("manual_photo", vec!["TESTSN0061".to_string()]));
    assert_eq!(copies(), Vec::<String>::new(), "손 번호 때문에 막힌 등록이 사진 사본을 남겼어요");
    // 사본은 다 만들었는데 보내기 대기에 저장하지 못해도(그 폴더 자리에 파일이 있어요) 같아요.
    jpeg(scans.path(), "label-TESTSN0061.jpg", 3);
    let outbox = t.path().join("outbox");
    let _ = std::fs::remove_dir(&outbox);
    std::fs::write(&outbox, b"x").unwrap();
    assert_eq!(core.register(&retyped).expect_err("보내기 대기에 저장하지 못하면 막혀야 해요").code, "storage");
    assert_eq!(copies(), Vec::<String>::new(), "저장하지 못한 등록이 사진 사본을 남겼어요");
    assert_eq!(draft_file(), before, "막힌 등록이 초안을 바꿨어요");
    std::fs::remove_file(&outbox).unwrap();
    let waiting = core.register(&retyped).expect("등록");
    assert_eq!((waiting.photos.len(), copies().len()), (3, 3));

    // 거절돼 초안으로 되돌린 입고(사진은 사본뿐이에요)에 세 대를 더 찍어요: 새 사진(64), 보내기 대기의 묶음과 같은 사진(65), 라벨이 사진이 아닌
    // 손 번호. 막히면 새로 만든 64의 사본만 치워요.
    s.push(Reply::json(400, json!({"error":{"code":"bad_request","message":"m","field":"place_id"}})));
    draft_with(&core, vec![with_photo(galaxy("0000063"), "label-63.jpg", 4), by_hand("TESTSN0063", 5)], Some(7));
    let refused = core.register(&retyped).expect("등록");
    assert_eq!(refused.state, State::NeedsFix);
    core.fix(&refused.batch_id, FixAction::BackToDraft).expect("초안으로 되돌리기");
    core.draft_begin_scan("SKT").unwrap();
    let more = vec![with_photo(galaxy("0000064"), "label-64.jpg", 6), with_photo(galaxy("0000065"), "label-65.jpg", 1), by_hand("TESTSN0065", 7)];
    core.draft_attach(json!({ "phones": more })).unwrap();
    not_a_photo("TESTSN0065");
    let mut d = core.draft().unwrap();
    d.declared_count = Some(5);
    core.draft_save(&d).unwrap();
    let (before, kept) = (draft_file(), copies());
    assert_eq!(kept.len(), 5);
    let e = core.register(&retyped).expect_err("손으로 넣은 번호의 사진을 못 읽으면 막혀야 해요");
    assert_eq!((e.code.as_str(), e.numbers), ("manual_photo", vec!["TESTSN0065".to_string()]));
    assert_eq!(copies(), kept, "새 사본만 치워야 해요");
    assert_eq!(draft_file(), before, "막힌 등록이 초안을 바꿨어요");
    // 라벨을 다시 찍고 누르면 다섯 대가 모두 사진과 같이 등록돼요.
    jpeg(scans.path(), "label-TESTSN0065.jpg", 7);
    let item = core.register(&retyped).expect("등록");
    assert_eq!((item.photos.len(), item.photos_lost), (5, 0));
    assert!(item.photos.iter().chain(&waiting.photos).all(|p| core.store().photo_path(&p.sha256).is_file()), "보낼 사진의 사본이 없어요");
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
    d.phones[0].shown = Some(goodphone_client::draft::AppModel { model: "고친 이름".into(), colour: "블랙".into(), capacity: "".into(), from: None });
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
