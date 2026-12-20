//! Task 7: 보내기 펌프 · 고칠 것 있음 · 등록한 사람의 열쇠 · 영수증 14일.
mod support;

use goodphone_client::http::Timeouts;
use goodphone_client::outbox::{item_name, FixAction, Hold, State, RECEIPT_KEEP_MS};
use goodphone_client::session::{AppCore, LoginOutcome};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;
use support::app::{draft_with, galaxy, jpeg, logged_in, me_value, place_id, received, stub_core, supplier_id};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Forward, Reply, Stub, TestClock};
use support::TempDir;

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

fn err(status: u16, code: &str, extra: Value) -> Reply {
    let mut e = json!({"code":code,"message":"m"});
    if let Value::Object(m) = extra {
        for (k, v) in m {
            e[k] = v;
        }
    }
    Reply::json(status, json!({ "error": e }))
}

fn reopen(dir: &std::path::Path, base: &str, clock: &TestClock) -> AppCore {
    AppCore::open(dir, Some(base), Timeouts::default(), Arc::new(clock.clone())).unwrap()
}

fn row(core: &AppCore, id: &str) -> Value {
    core.outbox_view().into_iter().find(|r| r["batch_id"] == id).unwrap()
}

fn actions(core: &AppCore, id: &str) -> Vec<String> {
    row(core, id)["actions"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect()
}

const NO_BUTTON: &str = "지금은 그 단추를 쓸 수 없어요";

#[test]
fn portal_and_foreign_answers_keep_batch_sending() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000101")], Some(7));
    s.push(Reply::text(500, "text/plain", "register"));
    core.register(&none()).ok().unwrap();
    for r in [
        Reply::text(200, "text/html", "<html>wifi login</html>"),
        Reply::text(403, "text/html", "<html>cloudflare</html>"),
        Reply::json(200, json!({"batch_id":"다른 값","state":"pending","receipt":{"sig":"x"}})),
        Reply::text(302, "text/html", "").header("Location", "https://login.example.com"),
    ] {
        s.push(r);
        core.pump();
        let it = core.item(&id).unwrap();
        assert_eq!(it.state, State::Sending);
        assert!(it.fix.is_none());
    }
    let mut kit = Kit::start(&[]);
    let t2 = TempDir::new();
    let (real, _c) = logged_in(&mut kit, t2.path(), "김시험", "0420", true);
    let sid = supplier_id(&real);
    // 같은 폴더의 앱을 진짜 서버로 옮기고, 진짜 열쇠·me·거래처로 고쳐 둬요.
    let keys = real.store().keys();
    let me = real.store().local().me.clone();
    drop(core);
    let core = reopen(t.path(), &kit.base, &TestClock::at(T0));
    core.store().update_keys(|k| k.device = keys.device.clone()).unwrap();
    core.store().update_local(|l| l.me = me.clone()).unwrap();
    let person = me.as_ref().unwrap()["person"].clone();
    let by = (person["name"].as_str().unwrap().to_string(), person["gen"].as_str().unwrap().to_string());
    core.update_item(&id, |it| {
        it.body["supplier_id"] = json!(sid);
        it.by = Some(by.clone());
    })
    .unwrap();
    core.pump();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
}

#[test]
fn blocked_batch_is_fixed_and_resent_with_same_uuid() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    draft_with(&core, "SKT", vec![galaxy("0000021")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
    let id = draft_with(&core, "SKT", vec![galaxy("0000021"), galaxy("0000022")], Some(sid));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::NeedsFix);
    let fix = it.fix.unwrap();
    assert_eq!(fix.code, "batch_blocked");
    assert!(fix.units.to_string().contains("0000021"));
    assert!(actions(&core, &id).contains(&"drop_blocked".to_string()));
    core.fix(&id, FixAction::DropBlocked { count_reason: Some("다른 매장 박스".into()) }).unwrap();
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::Received);
    assert_eq!(it.batch_id, id);
    assert_eq!(it.answer.unwrap()["unit_count"], 1);
}

#[test]
fn not_working_then_resend() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", false);
    let sid = supplier_id(&core);
    let id = draft_with(&core, "SKT", vec![galaxy("0000031")], Some(sid));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::NeedsFix);
    let fix = it.fix.unwrap();
    assert_eq!(fix.code, "not_working");
    assert_eq!(fix.message, "출근부터 찍어 주세요");
    assert!(actions(&core, &id).contains(&"resend".to_string()));
    kit.cmd("door clock_in 김시험 2026-12-04 창동");
    core.fix(&id, FixAction::Resend).unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
}

#[test]
fn unmapped_store_choose_place() {
    let mut kit = Kit::start(&[]);
    kit.cmd("door person 짝없음 9753 없는매장");
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "짝없음", "9753", false);
    let sid = supplier_id(&core);
    let changdong = place_id(&core, "창동");
    kit.cmd("door clock_in 짝없음 2026-12-04 없는매장");
    let id = draft_with(&core, "SKT", vec![galaxy("0000041")], Some(sid));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::NeedsFix);
    let fix = it.fix.unwrap();
    assert_eq!(fix.code, "place_unmapped");
    assert_eq!(fix.store.as_deref(), Some("없는매장"));
    assert!(actions(&core, &id).contains(&"choose_place".to_string()));
    core.fix(&id, FixAction::ChoosePlace { place_id: changdong, reason: "옮겨 감".into() }).unwrap();
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::Received);
    assert!(it.answer.unwrap()["flags"].as_array().unwrap().contains(&json!("place_changed")));
}

#[test]
fn only_the_registrant_key_sends() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, clock) = logged_in(&mut kit, t.path(), "김시험", "0420", false);
    let sid = supplier_id(&core);
    drop(core);
    let core = reopen(t.path(), &closed_base(), &clock);
    let id = draft_with(&core, "SKT", vec![galaxy("0000051")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Sending);
    drop(core);
    let core = reopen(t.path(), &kit.base, &clock);
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device release {dev}"));
    kit.cmd("door clock_in 이시험 2026-12-04 창동");
    assert!(matches!(core.login("이시험", "1357", None), Ok(LoginOutcome::Ok(_))));
    let posts = core.calls("POST");
    core.pump();
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::NeedsFix);
    assert_eq!(it.fix.as_ref().unwrap().code, "owner_changed");
    assert!(it.fix.unwrap().message.starts_with("김시험 님이 [등록]한 입고예요"));
    assert_eq!(core.calls("POST"), posts, "다른 사람 열쇠로 보내지 않아요");
    assert!(actions(&core, &id).contains(&"as_me".to_string()));
    core.fix(&id, FixAction::AsMe).unwrap();
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::Received);
    assert_eq!(it.answer.unwrap()["registered_label"], "창동 이시험");
}

#[test]
fn too_old_keeps_everything() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000061")], Some(7));
    s.push(err(403, "app_too_old", json!({"min_app_version":"0.2.0"})));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.store().local().update_needed.as_deref(), Some("0.7.4"));
    assert_eq!(core.item(&id).unwrap().state, State::Sending);
    let before = s.seen().len();
    core.pump();
    assert_eq!(s.seen().len(), before, "업데이트 전에는 보내지 않아요");
    assert_eq!(core.item(&id).unwrap().state, State::Sending);
}

#[test]
fn too_old_clears_when_server_lowers_min() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000071")], Some(7));
    s.push(err(403, "app_too_old", json!({})));
    core.register(&none()).ok().unwrap();
    assert!(core.store().local().update_needed.is_some());
    // TESTS-6: 화면은 status()의 `update_needed`를 읽어 '앱을 업데이트해 주세요'를 보여요(이름이 한쪽만 바뀌면 여기서 걸려요).
    assert_eq!(core.status()["update_needed"], true);
    s.push(Reply::json(200, json!({"server_version":"0.1.0","min_app_version":"0.1.0","now":T0,"epoch":"5f3a9c0e1b2d4f6a8c7e9d0b1a2f3c4d"})));
    s.push(Reply::json(200, me_value("김시험", "staff", false)));
    core.app_opened();
    assert_eq!(core.store().local().update_needed, None);
    assert_eq!(core.status()["update_needed"], false);
    s.push(Reply::json(200, received(&id)));
    core.pump();
    assert_eq!(core.item(&id).unwrap().state, State::Received);

    s.push(err(403, "app_too_old", json!({})));
    let _ = core.me();
    assert!(core.store().local().update_needed.is_some());
    s.push(Reply::json(200, me_value("김시험", "staff", false)).epoch("5f3a9c0e1b2d4f6a8c7e9d0b1a2f3c4d").now(T0));
    core.me().ok().unwrap();
    assert_eq!(core.store().local().update_needed, None);
}

#[test]
fn all_blocked_cannot_be_dropped() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    draft_with(&core, "SKT", vec![galaxy("0000081")], Some(sid));
    core.register(&none()).ok().unwrap();
    let id = draft_with(&core, "SKT", vec![galaxy("0000081")], Some(sid));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.fix.as_ref().unwrap().code, "batch_blocked");
    let e = core.fix(&id, FixAction::DropBlocked { count_reason: None }).err().unwrap();
    assert_eq!(e.code, "all_blocked");
    let after = core.item(&id).unwrap();
    assert_eq!(after.body, it.body);
    assert_eq!(after.fix.unwrap().code, "batch_blocked");
}

#[test]
fn back_to_draft_restores_snapshot() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let scans = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    draft_with(&core, "SKT", vec![galaxy("0000091")], Some(sid));
    core.register(&none()).ok().unwrap();
    let mut a = galaxy("0000091");
    a["photo"] = json!(jpeg(scans.path(), "label-1.jpg", 1).to_string_lossy());
    let mut b = galaxy("0000092");
    b["photo"] = json!(jpeg(scans.path(), "label-2.jpg", 2).to_string_lossy());
    let id = draft_with(&core, "KT", vec![a, b], Some(sid));
    let mut d = core.draft().unwrap();
    d.phones[1].shown = Some(goodphone_client::draft::AppModel { model: "고친 이름".into(), colour: "블랙".into(), capacity: "".into() });
    core.draft_save(&d).unwrap();
    let first = core.register(&none()).ok().unwrap();
    assert_eq!(first.fix.as_ref().unwrap().code, "batch_blocked");
    let first_photos: Vec<Value> = first.body["units"].as_array().unwrap().iter().map(|u| u["photos"].clone()).collect();
    assert!(first_photos.iter().all(|p| p.as_array().unwrap().len() == 1 && p[0]["kind"] == "label"));
    core.fix(&id, FixAction::BackToDraft).unwrap();
    assert!(core.item(&id).is_none());
    let back = core.draft().unwrap();
    assert_eq!(back.batch_id, id);
    assert_eq!(back.phones.len(), 2);
    assert_eq!(back.phones[1].shown, d.phones[1].shown);
    assert!(back.phones.iter().all(|p| p.carrier == "KT"));
    for p in &back.phones {
        let path = std::path::PathBuf::from(p.phone.photo.as_ref().unwrap());
        assert!(path.starts_with(t.path().join("photos")) && path.exists());
    }
    let mut d = back;
    d.drop_phone("samsung", "0000091");
    d.declared_count = Some(1);
    core.draft_save(&d).unwrap();
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::Received);
    assert_eq!(it.batch_id, id);
    // 2차 점검 SCAN-2: 되돌린 초안의 사진(처음 [등록]이 만든 사본)도 처음 sha·종류 그대로 실려요(빠지면 라벨 사진이 서버에 안 가요).
    assert_eq!(it.body["units"].as_array().unwrap().len(), 1);
    assert_eq!(it.body["units"][0]["photos"], first_photos[1]);
    assert_eq!(it.photos.iter().map(|p| (p.sha256.as_str(), p.kind.as_str())).collect::<Vec<_>>(), vec![(first_photos[1][0]["sha256"].as_str().unwrap(), "label")]);
}

// 2차 점검 SCAN-2: 손으로 넣은 폰([직접 넣기], 라벨 사진 있음)이 든 입고가 거절돼 [고치기 → 초안으로] 되돌린 뒤 다시 [등록]해도
// "라벨 사진이 있어야 해요"로 막히지 않아요. [사진으로 읽기] 사진(marked)도 처음 종류 그대로 실려요.
#[test]
fn back_to_draft_keeps_manual_and_marked_photos() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let scans = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    draft_with(&core, "SKT", vec![galaxy("0000093")], Some(sid));
    core.register(&none()).ok().unwrap();
    let mut by_hand = json!({"brand":"아이폰","number":"TESTSN0093","source":"직접"});
    by_hand["photo"] = json!(jpeg(scans.path(), "label-x.jpg", 3).to_string_lossy());
    let mut marked = galaxy("0000094");
    marked["source"] = json!("사진");
    marked["photo"] = json!(jpeg(scans.path(), "marked-photo-1.jpg", 4).to_string_lossy());
    let id = draft_with(&core, "SKT", vec![galaxy("0000093"), by_hand, marked], Some(sid));
    let typed: BTreeMap<String, String> = [("TESTSN0093".to_string(), "TESTSN0093".to_string())].into();
    let first = core.register(&typed).ok().unwrap();
    assert_eq!(first.fix.as_ref().unwrap().code, "batch_blocked");
    assert_eq!(first.body["units"][1]["photos"][0]["kind"], "label");
    assert_eq!(first.body["units"][2]["photos"][0]["kind"], "marked");
    core.fix(&id, FixAction::BackToDraft).unwrap();
    let mut d = core.draft().unwrap();
    d.drop_phone("samsung", "0000093");
    d.declared_count = Some(2);
    core.draft_save(&d).unwrap();
    let it = match core.register(&typed) {
        Ok(it) => it,
        Err(e) => panic!("되돌린 초안을 다시 등록하지 못했어요: {} {:?}", e.code, e.numbers),
    };
    assert_eq!(it.state, State::Received);
    assert_eq!(it.body["units"][0]["read"], "manual");
    assert_eq!(it.body["units"][0]["photos"], first.body["units"][1]["photos"]);
    assert_eq!(it.body["units"][1]["photos"], first.body["units"][2]["photos"]);
    let mut kinds: Vec<&str> = it.photos.iter().map(|p| p.kind.as_str()).collect();
    kinds.sort();
    assert_eq!(kinds, vec!["label", "marked"]);
}

// SCAN-2 다시 보기: 이번 판 전에 [등록]한 묶음(옛 앱이 남긴 초안 사본에는 사진 종류가 없어요)과 초안 사본이 없는 예전 묶음(본문으로
// 다시 만들어요)도, 되돌린 뒤 다시 [등록]하면 [사진으로 읽기] 사진이 'marked' 그대로 가요(묶음이 들고 있는 사진 종류를 써요).
#[test]
fn back_to_draft_keeps_marked_kind_for_older_batches() {
    for old in ["옛 초안 사본", "초안 사본 없음"] {
        let mut kit = Kit::start(&[]);
        let t = TempDir::new();
        let scans = TempDir::new();
        let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
        let sid = supplier_id(&core);
        draft_with(&core, "SKT", vec![galaxy("0000095")], Some(sid));
        core.register(&none()).ok().unwrap();
        let mut marked = galaxy("0000096");
        marked["source"] = json!("사진");
        marked["photo"] = json!(jpeg(scans.path(), "marked-photo-2.jpg", 5).to_string_lossy());
        let id = draft_with(&core, "SKT", vec![galaxy("0000095"), marked], Some(sid));
        let first = core.register(&none()).ok().unwrap();
        assert_eq!(first.fix.as_ref().unwrap().code, "batch_blocked");
        assert_eq!(first.body["units"][1]["photos"][0]["kind"], "marked");
        core.update_item(&id, |x| match old {
            "옛 초안 사본" => x.draft.as_mut().unwrap().photo_kinds.clear(),
            _ => x.draft = None,
        })
        .unwrap();
        core.fix(&id, FixAction::BackToDraft).unwrap();
        let mut d = core.draft().unwrap();
        d.drop_phone("samsung", "0000095");
        d.declared_count = Some(1);
        core.draft_save(&d).unwrap();
        let it = core.register(&none()).ok().unwrap();
        assert_eq!(it.state, State::Received, "{old}");
        assert_eq!(it.body["units"][0]["photos"], first.body["units"][1]["photos"], "{old}");
        assert_eq!(it.photos.iter().map(|p| p.kind.as_str()).collect::<Vec<_>>(), vec!["marked"], "{old}");
    }
}

#[test]
fn place_400_offers_choose_place() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000111")], Some(7));
    s.push(err(400, "bad_request", json!({"field":"place_id"})));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::NeedsFix);
    assert_eq!(it.fix.unwrap().field.as_deref(), Some("place_id"));
    assert!(actions(&core, &id).contains(&"choose_place".to_string()));
    s.push(Reply::json(200, received(&id)));
    core.fix(&id, FixAction::ChoosePlace { place_id: 3, reason: "되살린 서버".into() }).unwrap();
    let body = s.seen()[1].json();
    assert_eq!(body["place_id"], 3);
    assert_eq!(body["place_reason"], "되살린 서버");
    assert_eq!(core.item(&id).unwrap().state, State::Received);

    let id2 = draft_with(&core, "SKT", vec![galaxy("0000112")], Some(7));
    s.push(err(409, "batch_blocked", json!({"units":[{"brand":"samsung","number":"0000112","verdict":"blocked","message":"m"}]})));
    core.register(&none()).ok().unwrap();
    let e = core.fix(&id2, FixAction::ChoosePlace { place_id: 3, reason: "x".into() }).err().unwrap();
    assert_eq!(e.code, "bad_request");
}

#[test]
fn shared_phone_uses_the_batch_key() {
    let mut kit = Kit::start(&[]);
    kit.cmd("door clock_in 이시험 2026-12-04 창동");
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", false);
    let sid = supplier_id(&core);
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device share {dev}"));
    assert!(core.me().ok().unwrap().person.is_none());
    let device_key = core.store().keys().device.clone().unwrap();

    let b1 = core.draft_new().batch_id;
    assert!(matches!(core.login("이시험", "1357", Some(&b1)), Ok(LoginOutcome::Ok(_))));
    assert!(core.store().keys().batch.contains_key(&b1));
    assert_eq!(core.store().keys().device.as_deref(), Some(device_key.as_str()));
    draft_with(&core, "SKT", vec![galaxy("0000121")], Some(sid));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::Received, "{:?}", it.fix);
    assert_eq!(it.answer.unwrap()["registered_label"], "창동 이시험");

    let b2 = core.draft_new().batch_id;
    assert!(matches!(core.login("이시험", "1357", Some(&b2)), Ok(LoginOutcome::Ok(_))));
    kit.cmd("clock add 90000000");
    draft_with(&core, "SKT", vec![galaxy("0000122")], Some(sid));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::Sending);
    assert_eq!(it.hold, Some(Hold::BatchLogin));
    assert!(!core.store().keys().batch.contains_key(&b2));
    assert_eq!(core.store().keys().device.as_deref(), Some(device_key.as_str()));
    assert!(matches!(core.login("이시험", "1357", Some(&b2)), Ok(LoginOutcome::Ok(_))));
    assert_eq!(core.item(&b2).unwrap().hold, None);
    core.pump();
    assert_eq!(core.item(&b2).unwrap().state, State::Received);
}

#[test]
fn concurrent_writers_lose_nothing() {
    let s = Stub::with_fallback(vec![], err(503, "busy", json!({})).delay_ms(20));
    let t = TempDir::new();
    let core = Arc::new(stub_core(&s.base(), t.path(), TestClock::at(T0)));
    core.store()
        .update_local(|l| {
            l.device_model = Some("SM-A000X".into());
            l.lists = Some(json!({"carriers":["SKT","KT","LG U+","자급제"]}));
        })
        .unwrap();
    let workers: Vec<_> = (0..3)
        .map(|w| {
            let c = core.clone();
            std::thread::spawn(move || {
                for _ in 0..50 {
                    match w {
                        0 => {
                            c.pump();
                        }
                        1 => {
                            let _ = c.me();
                        }
                        _ => c.app_opened(),
                    }
                }
            })
        })
        .collect();
    let mut kept = Vec::new();
    for i in 0..20 {
        let id = draft_with(&core, "SKT", vec![galaxy(&format!("{:07}", 200 + i))], Some(7));
        core.register(&none()).ok().unwrap();
        if i % 2 == 1 {
            core.fix(&id, FixAction::Discard { confirms: 2 }).unwrap();
        } else {
            kept.push(id);
        }
    }
    for w in workers {
        w.join().unwrap();
    }
    let items = core.items();
    assert_eq!(items.len(), 10);
    for it in &items {
        assert!(kept.contains(&it.batch_id));
        assert_eq!(it.state, State::Sending);
    }
    let l = core.store().local();
    assert_eq!(l.device_model.as_deref(), Some("SM-A000X"));
    assert!(l.lists.is_some());
    fn walk(d: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        for e in std::fs::read_dir(d).unwrap().flatten() {
            if e.path().is_dir() {
                walk(&e.path(), out)
            } else {
                out.push(e.path())
            }
        }
    }
    let mut files = Vec::new();
    walk(t.path(), &mut files);
    for f in files {
        let name = f.to_string_lossy().into_owned();
        assert!(!name.ends_with(".tmp"), "{name}");
        if name.ends_with(".json") {
            serde_json::from_slice::<Value>(&std::fs::read(&f).unwrap()).unwrap_or_else(|_| panic!("{name}"));
        }
    }
}

#[test]
fn unauthorized_holds_until_login() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device release {dev}"));
    let id = draft_with(&core, "SKT", vec![galaxy("0000131")], Some(sid));
    let it = core.register(&none()).ok().unwrap();
    assert_eq!(it.state, State::Sending);
    assert_eq!(it.hold, Some(Hold::Login));
    let posts = core.calls("POST");
    core.pump();
    assert_eq!(core.calls("POST"), posts);
    assert!(matches!(core.login("김시험", "0420", None), Ok(LoginOutcome::Ok(_))));
    assert_eq!(core.item(&id).unwrap().hold, None);
    core.pump();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
}

#[test]
fn receipt_kept_14_days_with_signature() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    let id = draft_with(&core, "SKT", vec![galaxy("0000141")], Some(7));
    s.push(Reply::json(200, received(&id)));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
    clock.add(RECEIPT_KEEP_MS - 1);
    core.pump();
    assert_eq!(core.item(&id).unwrap().answer.unwrap()["receipt"]["sig"], "1".repeat(64));
    clock.add(1);
    core.pump();
    assert!(core.item(&id).is_none());
}

#[test]
fn discard_needs_two_confirms() {
    // 서버가 거절한 묶음(서버에 없는 것이 확실해요)이라 [고치기]도 있어요. 보내는 중인 묶음은 [고치기]가 없어요(C1).
    let s = Stub::start(vec![err(409, "batch_blocked", json!({}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000151")], Some(7));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::NeedsFix);
    assert!(core.fix(&id, FixAction::Discard { confirms: 1 }).is_err());
    assert!(core.item(&id).is_some());
    draft_with(&core, "SKT", vec![galaxy("0000152")], Some(7));
    assert_eq!(core.fix(&id, FixAction::BackToDraft).err().unwrap().message, "만들던 입고를 먼저 [등록]하거나 버려 주세요");
    core.fix(&id, FixAction::Discard { confirms: 2 }).unwrap();
    assert!(core.item(&id).is_none());
}

#[test]
fn pump_drops_answer_if_item_changed() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = Arc::new(stub_core(&s.base(), t.path(), TestClock::at(T0)));
    let id = draft_with(&core, "SKT", vec![galaxy("0000161")], Some(7));
    s.push(Reply::text(500, "text/plain", "x"));
    core.register(&none()).ok().unwrap();

    s.push(Reply::json(200, received(&id)).delay_ms(300));
    let c = core.clone();
    let h = std::thread::spawn(move || c.pump());
    std::thread::sleep(Duration::from_millis(100));
    // fix는 펌프 잠금을 기다려요: 보내는 동안에는 [버리기]가 끼어들지 못하고, 펌프가 끝난 뒤에 돌아요.
    let started = std::time::Instant::now();
    let _ = core.fix(&id, FixAction::Discard { confirms: 2 });
    assert!(started.elapsed() >= Duration::from_millis(150), "fix가 펌프 잠금을 기다리지 않았어요");
    h.join().unwrap();
    // 받은 영수증은 단추가 없어요(14일 동안 되살리기 다시 보내기에 써요).
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    assert!(core.fix(&id, FixAction::Discard { confirms: 2 }).is_err());

    // 보내는 동안 파일이 없어지면(펌프 밖에서 지움) 늦은 답이 되살리지 않아요.
    let id = draft_with(&core, "SKT", vec![galaxy("0000163")], Some(7));
    s.push(Reply::text(500, "text/plain", "x"));
    core.register(&none()).ok().unwrap();
    s.push(Reply::json(200, received(&id)).delay_ms(300));
    let c = core.clone();
    let h = std::thread::spawn(move || c.pump());
    std::thread::sleep(Duration::from_millis(100));
    core.store().remove(&item_name(&id)).unwrap();
    h.join().unwrap();
    assert!(core.item(&id).is_none(), "늦은 답이 지운 묶음을 되살리면 안 돼요");

    let id = draft_with(&core, "SKT", vec![galaxy("0000162")], Some(7));
    s.push(Reply::text(500, "text/plain", "x"));
    core.register(&none()).ok().unwrap();
    s.push(Reply::json(200, received(&id)).delay_ms(300));
    let c = core.clone();
    let h = std::thread::spawn(move || c.pump());
    std::thread::sleep(Duration::from_millis(100));
    core.update_item(&id, |_| {}).unwrap();
    h.join().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Sending, "rev가 바뀌면 답을 적지 않아요");
    s.push(Reply::json(200, received(&id)));
    core.pump();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
}

// ---- 최종 검토 C1: 서버가 이미 받았을 수도 있는 묶음은 [고치기]가 없어요(설계 5-3) ----

#[test]
fn back_to_draft_refused_while_sending() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000171")], Some(7));
    s.push(Reply::text(500, "text/plain", "x"));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Sending);
    assert_eq!(actions(&core, &id), vec!["discard"]);
    assert_eq!(row(&core, &id)["maybe_on_pc"], true);
    assert_eq!(core.fix(&id, FixAction::BackToDraft).err().unwrap().message, NO_BUTTON);
    assert!(core.item(&id).is_some());
    assert!(core.draft().is_none());
}

#[test]
fn back_to_draft_refused_after_unsure_then_owner_changed() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    let id = draft_with(&core, "SKT", vec![galaxy("0000181")], Some(7));
    s.push(Reply::text(500, "text/plain", "x"));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Sending);
    // 앱을 껐다 켜도(파일에 남아) 그대로예요. 둘째 사람이 로그인해요.
    drop(core);
    let core = reopen(t.path(), &s.base(), &clock);
    s.push(Reply::json(200, json!({"status":"ok","token":"gp1_dev2","me":me_value("이시험", "staff", false)})));
    assert!(matches!(core.login("이시험", "1357", None), Ok(LoginOutcome::Ok(_))));
    let seen = s.seen().len();
    core.pump();
    assert_eq!(s.seen().len(), seen, "다른 사람 열쇠로 보내지 않아요");
    assert_eq!(core.item(&id).unwrap().fix.unwrap().code, "owner_changed");
    assert_eq!(actions(&core, &id), vec!["as_me", "discard"]);
    assert_eq!(row(&core, &id)["maybe_on_pc"], true);
    assert_eq!(core.fix(&id, FixAction::BackToDraft).err().unwrap().message, NO_BUTTON);
    assert!(core.item(&id).is_some());
}

/// 없는 일의 단추: 입고만이 아니라 판매·이동 줄에도 나오는 글이라 '입고'라고 하지 않아요(APPSTOCK-8).
#[test]
fn fix_on_unknown_id_says_already_done() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let e = core.fix("00000000-0000-4000-8000-000000000000", FixAction::Resend).err().unwrap();
    assert_eq!(e.code, "not_found");
    assert_eq!(e.message, "그 일이 없어요(이미 처리됐어요)");
}

#[test]
fn back_to_draft_allowed_after_server_refusal() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000191"), galaxy("0000192")], Some(7));
    s.push(Reply::text(500, "text/plain", "x"));
    core.register(&none()).ok().unwrap();
    // 서버가 이 묶음을 거절하면(처음 결과가 있었다면 그것을 줬을 거예요) 서버에 없는 것이 확실해요.
    s.push(err(409, "batch_blocked", json!({"units":[{"brand":"samsung","number":"0000191"}]})));
    core.pump();
    assert_eq!(core.item(&id).unwrap().fix.unwrap().code, "batch_blocked");
    assert_eq!(actions(&core, &id), vec!["drop_blocked", "back_to_draft", "discard"]);
    assert_eq!(row(&core, &id)["maybe_on_pc"], false);
    core.fix(&id, FixAction::BackToDraft).unwrap();
    assert!(core.item(&id).is_none());
    assert_eq!(core.draft().unwrap().batch_id, id);
}

#[test]
fn answer_lost_batch_ends_received_as_first_sent() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, clock) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let fwd = Forward::start(&kit.base, 1);
    drop(core);
    let core = reopen(t.path(), &fwd.base(), &clock);
    let id = draft_with(&core, "SKT", vec![galaxy("0000211"), galaxy("0000212")], Some(sid));
    // 서버는 받아 저장했는데 답을 잃었어요.
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Sending);
    assert_eq!(fwd.forwarded(), 1);
    assert!(!actions(&core, &id).contains(&"back_to_draft".to_string()));
    assert_eq!(core.fix(&id, FixAction::BackToDraft).err().unwrap().message, NO_BUTTON);
    core.pump();
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::Received);
    let answer = it.answer.unwrap();
    assert_eq!(answer["batch_id"], id.as_str());
    assert_eq!(answer["unit_count"], 2);
    let numbers: Vec<&str> = it.body["units"].as_array().unwrap().iter().map(|u| u["number"].as_str().unwrap()).collect();
    assert_eq!(numbers, vec!["0000211", "0000212"]);
    for n in ["0000211", "0000212"] {
        let found = core.lookup(&[n.to_string()]).remove(0).ok().unwrap();
        let units = found["units"].as_array().unwrap();
        assert_eq!(units.len(), 1, "{n}: {found}");
        assert_eq!(units[0]["state"], "pending", "{n}: {found}");
    }
}
