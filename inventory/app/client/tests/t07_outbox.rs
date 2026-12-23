//! Task 7: 보내기 펌프 · 고칠 것 있음 · 등록한 사람의 열쇠 · 영수증 14일.
mod support;

use goodphone_client::draft::Draft;
use goodphone_client::http::Timeouts;
use goodphone_client::outbox::{item_name, FixAction, Hold, State, RECEIPT_KEEP_MS};
use goodphone_client::session::{AppCore, LoginOutcome};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use support::app::{draft_with, galaxy, jpeg, logged_in, me_value, place_id, put_batch, received, stub_core, supplier_id};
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
    d.phones[1].shown = Some(goodphone_client::draft::AppModel { model: "고친 이름".into(), colour: "블랙".into(), capacity: "".into(), from: None });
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

/// 상품 바코드로 얻은 이름(라벨을 못 읽었어요)은 되돌렸다가 다시 [등록]해도 그렇다고 같이 가요. 초안 사본이 없는 예전 묶음도 같아요.
#[test]
fn back_to_draft_keeps_where_the_name_came_from() {
    for copy in [true, false] {
        let mut kit = Kit::start(&[]);
        let t = TempDir::new();
        let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
        let sid = supplier_id(&core);
        draft_with(&core, "SKT", vec![galaxy("0000095")], Some(sid));
        core.register(&none()).ok().unwrap();
        let id = draft_with(&core, "SKT", vec![galaxy("0000095"), galaxy("0000096")], Some(sid));
        let mut d = core.draft().unwrap();
        let shown = json!({"model":"갤럭시 A17","colour":"블랙","capacity":"128GB","from":"gtin"});
        d.phones[1].shown = serde_json::from_value(shown).unwrap();
        core.draft_save(&d).unwrap();
        let first = core.register(&none()).ok().unwrap();
        assert_eq!(first.fix.as_ref().unwrap().code, "batch_blocked");
        assert_eq!(first.body["units"][1]["name_from"], "gtin");
        if !copy {
            core.update_item(&id, |x| x.draft = None).unwrap();
        }
        core.fix(&id, FixAction::BackToDraft).unwrap();
        let mut d = core.draft().unwrap();
        d.drop_phone("samsung", "0000095");
        d.declared_count = Some(1);
        core.draft_save(&d).unwrap();
        let it = core.register(&none()).ok().unwrap();
        assert_eq!(it.state, State::Received, "{copy}");
        for part in ["app_model", "name_from"] {
            assert_eq!(it.body["units"][0][part], first.body["units"][1][part], "{copy}");
        }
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

/// APPCLIENT-5: 개인 폰에 안 보낸 줄이 있을 때 관리자가 [공용 폰으로]를 누르면, 그 줄도 이름·비밀번호를 넣어 보내요. 앞에는 줄이 기기
/// 열쇠만 봐서 [로그인]을 해도(공용 폰은 사람 없는 열쇠를 줘요) '로그인하면 보내요'로 되돌아오고 [버리기]만 남았어요.
#[test]
fn unsent_rows_follow_the_phone_when_it_is_shared() {
    for by_login in [false, true] {
        let mut kit = Kit::start(&[]);
        let t = TempDir::new();
        let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", false);
        let sid = supplier_id(&core);
        // 출근 전에 [등록]해서 '고칠 것 있음'인 줄과, 서버에 못 닿아 보내는 중인 줄.
        let fixing = draft_with(&core, "SKT", vec![galaxy("0000221")], Some(sid));
        assert_eq!(core.register(&none()).ok().unwrap().fix.unwrap().code, "not_working");
        kit.cmd("door clock_in 김시험 2026-12-04 창동");
        core.set_api(&closed_base());
        let sending = draft_with(&core, "SKT", vec![galaxy("0000222")], Some(sid));
        assert_eq!(core.register(&none()).ok().unwrap().state, State::Sending);
        core.set_api(&kit.base);
        let dev = kit.device_id(&core.store().install_id().unwrap());
        kit.cmd(&format!("device share {dev}"));
        if by_login {
            // 공용 폰이 된 줄 모르고 보냈다가 로그인을 기다리게 된 줄: [로그인]을 하면 그 줄의 이름·비밀번호를 기다려요.
            core.pump();
            assert_eq!(core.item(&sending).unwrap().hold, Some(Hold::Login));
            assert!(matches!(core.login("김시험", "0420", None), Ok(LoginOutcome::Ok(_))));
        } else {
            core.me().ok().unwrap();
        }
        assert_eq!(row(&core, &sending)["hold"], "batch_login", "[로그인] {by_login}");
        core.fix(&fixing, FixAction::Resend).unwrap();
        assert_eq!(row(&core, &fixing)["hold"], "batch_login", "[로그인] {by_login}");
        for id in [&fixing, &sending] {
            assert!(matches!(core.login("김시험", "0420", Some(id)), Ok(LoginOutcome::Ok(_))));
        }
        core.pump();
        for id in [&fixing, &sending] {
            let it = core.item(id).unwrap();
            assert_eq!(it.state, State::Received, "{:?} {:?}", it.hold, it.fix);
            assert_eq!(it.answer.unwrap()["registered_label"], "다산 김시험");
        }
    }
}

/// APPCLIENT-5의 반대: 공용 폰에 안 보낸 줄이 있을 때 [해제]돼 한 사람의 폰이 되면, 그 줄도 그 사람의 기기 열쇠로 보내요.
/// 다른 사람의 폰이 됐으면 그 사람 이름으로 말없이 보내지 않고 물어요.
#[test]
fn unsent_rows_follow_the_phone_when_it_becomes_personal() {
    for (name, pin, by_row) in [("이시험", "1357", false), ("이시험", "1357", true), ("김시험", "0420", false)] {
        let mut kit = Kit::start(&[]);
        kit.cmd("door clock_in 이시험 2026-12-04 창동");
        let t = TempDir::new();
        let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
        let sid = supplier_id(&core);
        let dev = kit.device_id(&core.store().install_id().unwrap());
        kit.cmd(&format!("device share {dev}"));
        core.me().ok().unwrap();
        let id = core.draft_new().batch_id;
        assert!(matches!(core.login("이시험", "1357", Some(&id)), Ok(LoginOutcome::Ok(_))));
        core.set_api(&closed_base());
        draft_with(&core, "SKT", vec![galaxy("0000223")], Some(sid));
        assert_eq!(core.register(&none()).ok().unwrap().state, State::Sending);
        core.set_api(&kit.base);
        kit.cmd(&format!("device release {dev}"));
        core.pump();
        assert_eq!(row(&core, &id)["hold"], "batch_login");
        // [로그인] 또는 그 줄의 [이름·비밀번호 넣기]: 개인 폰이라 둘 다 기기 열쇠를 줘요.
        assert!(matches!(core.login(name, pin, by_row.then_some(id.as_str())), Ok(LoginOutcome::Ok(_))));
        assert!(row(&core, &id)["hold"].is_null(), "{name} {by_row}");
        core.pump();
        let it = core.item(&id).unwrap();
        if name == "이시험" {
            assert_eq!(it.state, State::Received, "{:?} {:?}", it.hold, it.fix);
        } else {
            assert_eq!((it.state, it.fix.unwrap().code.as_str()), (State::NeedsFix, "owner_changed"));
        }
    }
}

/// 개인 폰의 주인이 바뀌어 '김시험 님이 [등록]한 입고예요'로 멈춘 줄이 있을 때 [공용 폰으로] 바뀌면, 그 줄도 이름·비밀번호를 넣어 보내요.
/// 공용 폰의 기기에는 사람이 없어서 [내 이름으로 등록]은 늘 막혀요: 그대로 두면 [버리기]만 남아요.
#[test]
fn row_of_another_person_asks_for_a_name_when_the_phone_is_shared() {
    let mut kit = Kit::start(&[]);
    kit.cmd("door clock_in 이시험 2026-12-04 창동");
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    core.set_api(&closed_base());
    let id = draft_with(&core, "SKT", vec![galaxy("0000225")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Sending);
    core.set_api(&kit.base);
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device release {dev}"));
    assert!(matches!(core.login("이시험", "1357", None), Ok(LoginOutcome::Ok(_))));
    core.pump();
    assert_eq!(core.item(&id).unwrap().fix.unwrap().code, "owner_changed");
    assert_eq!(actions(&core, &id), vec!["as_me", "discard"]);

    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device share {dev}"));
    assert!(core.me().ok().unwrap().person.is_none());
    let r = row(&core, &id);
    assert_eq!((r["state"].as_str(), r["hold"].as_str()), (Some("sending"), Some("batch_login")), "{:?}", core.item(&id).unwrap().fix);
    assert!(matches!(core.login("이시험", "1357", Some(&id)), Ok(LoginOutcome::Ok(_))));
    core.pump();
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::Received, "{:?} {:?}", it.hold, it.fix);
    assert_eq!(it.answer.unwrap()["registered_label"], "창동 이시험");
}

/// 보내는 중에 공용 폰이 되면, 사람 없는 열쇠로 보낸 그 줄의 늦은 거절이 '로그인하면 보내요'로 되돌리지 않아요.
#[test]
fn late_answer_does_not_undo_the_switch_to_shared() {
    let s = Stub::start(vec![err(403, "need_person", json!({})).delay_ms(700)]);
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000224")], Some(7));
    core.register(&none()).ok().unwrap();
    let mut me = me_value("김시험", "staff", true);
    me["person"] = Value::Null;
    let s2 = Stub::start(vec![Reply::json(200, me)]);
    core.set_api(&s.base());
    std::thread::scope(|sc| {
        let h = sc.spawn(|| core.pump());
        let t0 = Instant::now();
        while s.seen().is_empty() && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        core.set_api(&s2.base());
        core.me().ok().unwrap();
        h.join().unwrap();
    });
    let it = core.item(&id).unwrap();
    assert_eq!((it.state, it.shared, it.hold), (State::Sending, true, Some(Hold::BatchLogin)));
}

/// 안 보낸 줄이 여럿이고 인터넷이 답을 늦게 줘도 [버리기]·[다시 보내기]·[로그아웃]은 보내던 줄 하나만 기다려요(APPCLIENT-2). 앞에는 남은
/// 줄마다 기한을 다 기다렸어요. 못 보낸 줄은 그대로 남아 다음 펌프가 차례대로 보내요.
#[test]
fn a_waiting_button_goes_in_between_two_rows() {
    let slow = Stub::with_fallback(vec![], err(503, "busy", json!({})).delay_ms(1_500));
    let t = TempDir::new();
    let core = stub_core(&slow.base(), t.path(), TestClock::at(T0));
    let ids = ["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2", "00000000-0000-4000-8000-0000000000b3"];
    for ((id, number), at) in ids.iter().zip(["0000226", "0000227", "0000228"]).zip(T0..) {
        put_batch(&core, id, &[number], State::Sending, at);
    }
    std::thread::scope(|sc| {
        let h = sc.spawn(|| core.pump());
        let t0 = Instant::now();
        while slow.seen().is_empty() && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        core.fix(ids[2], FixAction::Discard { confirms: 2 }).unwrap();
        assert_eq!(slow.seen().len(), 1, "[버리기]가 안 보낸 줄을 모두 기다렸어요");
        let p = h.join().unwrap();
        assert_eq!((p.sent, p.left), (1, 3));
    });
    let s = Stub::with_fallback(vec![], err(503, "busy", json!({})));
    core.set_api(&s.base());
    assert_eq!(core.pump().sent, 2);
    let sent: Vec<Value> = s.seen().iter().map(|x| x.json()["batch_id"].clone()).collect();
    assert_eq!(sent, vec![json!(ids[0]), json!(ids[1])]);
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
fn back_to_draft_passes_an_empty_draft() {
    // [입고]만 열었다 나오거나 [공유]한 글을 [취소]하면 폰 0대짜리 빈 초안이 남아요. 첫 화면은 그것을 안 보여 줘서, 막으면 무엇을 버려야 하는지 알 수 없어요.
    let s = Stub::start(vec![err(409, "batch_blocked", json!({})), err(409, "batch_blocked", json!({}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = draft_with(&core, "SKT", vec![galaxy("0000171")], Some(7));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::NeedsFix);
    // 통신사 · 받은 방법은 저절로 채워지는 칸이라 빈 초안이에요
    let mut empty = core.draft_new();
    empty.carrier = "SKT".into();
    empty.carrier_by = Some("supplier".into());
    empty.receive_method = "quick".into();
    core.draft_save(&empty).unwrap();
    core.fix(&id, FixAction::BackToDraft).unwrap();
    let back = core.draft().unwrap();
    assert_eq!((back.batch_id.as_str(), back.phones.len()), (id.as_str(), 1));
    assert!(core.item(&id).is_none());

    // 하나라도 적힌 초안은 전처럼 지켜요
    assert_eq!(core.register(&none()).ok().unwrap().state, State::NeedsFix);
    let words: [(&str, fn(&mut Draft)); 10] = [
        ("찍는 중", |d| d.scanning = true),
        ("거래처", |d| d.supplier_id = Some(7)),
        ("거래처 이름", |d| d.supplier_name = Some("가상거래처".into())),
        ("송장", |d| d.tracking_no = Some("1234".into())),
        ("온 대수", |d| d.declared_count = Some(3)),
        ("대수 까닭", |d| d.count_reason = Some("하나 빠짐".into())),
        ("비고", |d| d.note = Some("급함".into())),
        ("매장", |d| d.place_id = Some(2)),
        ("매장 까닭", |d| d.place_reason = Some("대신 받음".into())),
        ("막힌 라벨", |d| d.label_blocked.push("a".into())),
    ];
    for (what, set) in words {
        let mut d = Draft::new(core.draft_new().batch_id, T0);
        set(&mut d);
        core.draft_save(&d).unwrap();
        assert_eq!(core.fix(&id, FixAction::BackToDraft).err().map(|e| e.message), Some("만들던 입고를 먼저 [등록]하거나 버려 주세요".into()), "{what}");
        assert!(core.item(&id).is_some());
    }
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

/// [고치기]가 초안을 쓰고 보내기 대기의 줄을 지우는 사이에 그 초안을 [등록]하면 둘 다 사라질 수 있어요. 그래서 [등록]의 저장과
/// 같은 잠금을 기다려요([등록]은 이제 펌프 잠금 없이 저장해요).
#[test]
fn back_to_draft_waits_for_a_register_being_saved() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let id = "00000000-0000-4000-8000-0000000000b1";
    put_batch(&core, id, &["0000172"], State::NeedsFix, T0);
    std::thread::scope(|sc| {
        let g = core.intake_lock();
        let h = sc.spawn(|| core.fix(id, FixAction::BackToDraft));
        std::thread::sleep(Duration::from_millis(500));
        let untouched = core.draft().is_none() && core.item(id).is_some();
        drop(g);
        h.join().unwrap().unwrap();
        assert!(untouched, "[등록]이 저장하는 동안 초안으로 되돌렸어요");
    });
    assert_eq!(core.draft().unwrap().batch_id, id);
    assert!(core.item(id).is_none());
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
