//! Task 9: 판 번호 · 영수증 다시 보내기 · 되살리기 연습(폰 쪽).
mod support;

use goodphone_client::outbox::State;
use goodphone_client::http::Timeouts;
use goodphone_client::session::AppCore;
use serde_json::json;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use support::app::{device_key, direct, draft_with, galaxy, logged_in, me_value, received, stub_core, supplier_id};
use support::kit::{kit_app, Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::TempDir;

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const C: &str = "cccccccccccccccccccccccccccccccc";

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

fn me_reply(epoch: &str) -> Reply {
    Reply::json(200, me_value("김시험", "staff", false)).epoch(epoch).now(T0)
}

/// 스텁이 판 번호 A로 받는 묶음 하나.
fn received_under_a(core: &AppCore, s: &Stub, number: &str) -> String {
    let id = draft_with(core, "SKT", vec![galaxy(number)], Some(7));
    s.push(Reply::json(200, received(&id)).epoch(A).now(T0));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    id
}

fn batch_posts(s: &Stub) -> Vec<support::stub::Seen> {
    s.seen().into_iter().filter(|x| x.method == "POST" && x.path == "/api/v1/batches").collect()
}

fn reopen(dir: &Path, base: &str) -> AppCore {
    AppCore::open(dir, Some(base), Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap()
}

#[test]
fn first_seen_epoch_resends_once_even_when_alternating() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id1 = received_under_a(&core, &s, "0000301");
    let id2 = received_under_a(&core, &s, "0000302");
    assert_eq!(core.store().local().seen_epochs, vec![A.to_string()]);
    assert!(core.jobs().open.is_empty());

    s.push(me_reply(B));
    core.me().unwrap();
    let open = core.jobs().open;
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].0, B);
    let mut ids = open[0].1.clone();
    ids.sort();
    let mut want = vec![id1.clone(), id2.clone()];
    want.sort();
    assert_eq!(ids, want);

    // 다시 보내는 차례(묶음 created_at 순, 같으면 이름 순)대로 답을 줘요.
    for id in &open[0].1 {
        s.push(Reply::json(200, received(id)).epoch(B).now(T0));
    }
    core.pump();
    let posts = batch_posts(&s);
    assert_eq!(posts.len(), 4);
    for again in &posts[2..] {
        let id = again.json()["batch_id"].as_str().unwrap().to_string();
        let first = posts[..2].iter().find(|p| p.json()["batch_id"] == id.as_str()).unwrap();
        let first_text = String::from_utf8(first.body.clone()).unwrap();
        let again_text = String::from_utf8(again.body.clone()).unwrap();
        let receipt = core.item(&id).unwrap().answer.unwrap()["receipt"].clone();
        assert!(receipt["sig"].is_string());
        assert_eq!(again.json()["receipt"], receipt);
        // 영수증 말고는 처음 본문과 바이트까지 같아요.
        assert_eq!(again_text, first_text.replace("\"receipt\":null", &format!("\"receipt\":{receipt}")));
    }
    assert!(core.jobs().open.is_empty());
    assert_eq!(core.resent().0, 2);
    assert!(core.resent().1.is_some());

    for e in [A, B, A, B] {
        s.push(me_reply(e));
        core.me().unwrap();
        core.pump();
    }
    assert_eq!(batch_posts(&s).len(), 4, "더 보내지 않아요");
    assert!(core.jobs().open.is_empty());
    assert_eq!(core.store().local().seen_epochs, vec![A.to_string(), B.to_string()]);
}

#[test]
fn hello_and_503_do_not_count() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    received_under_a(&core, &s, "0000311");
    let offset = core.store().local().clock_offset_ms;
    s.push(
        Reply::json(200, json!({"server_version":"0.3.0","min_app_version":"0.1.0","now":T0 + 50_000,"epoch":B}))
            .epoch(B)
            .now(T0 + 50_000),
    );
    s.push(Reply::json(503, json!({"error":{"code":"not_active","message":"m"}})).epoch(C).now(T0 + 70_000));
    core.app_opened();
    assert!(core.jobs().open.is_empty());
    assert_eq!(core.store().local().seen_epochs, vec![A.to_string()]);
    assert_eq!(core.store().local().clock_offset_ms, offset);
}

#[test]
fn epoch_seen_only_after_jobs_finish() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = received_under_a(&core, &s, "0000321");
    s.push(me_reply(B));
    core.me().unwrap();
    drop(core);

    let core = reopen(t.path(), &closed_base());
    core.pump();
    assert!(!core.store().local().seen_epochs.contains(&B.to_string()));
    drop(core);

    let core = reopen(t.path(), &s.base());
    assert_eq!(core.jobs().open, vec![(B.to_string(), vec![id.clone()])]);
    s.push(Reply::json(200, received(&id)).epoch(B).now(T0));
    core.pump();
    assert!(core.jobs().open.is_empty());
    assert_eq!(core.store().local().seen_epochs, vec![A.to_string(), B.to_string()]);
    assert_eq!(core.resent().0, 1);
}

#[test]
fn resend_needs_fix_returns_to_outbox() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let id = received_under_a(&core, &s, "0000331");
    s.push(me_reply(B));
    core.me().unwrap();
    s.push(
        Reply::json(
            409,
            json!({"error":{"code":"batch_blocked","message":"다른 입고에 있는 번호예요","units":[{"brand":"samsung","number":"0000331"}]}}),
        )
        .epoch(B)
        .now(T0),
    );
    core.pump();
    assert!(core.jobs().open.is_empty());
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::NeedsFix);
    assert_eq!(it.fix.as_ref().unwrap().code, "batch_blocked");
    assert!(it.received_at.is_none());
    assert_eq!(core.resent().0, 0);
    // 되살린 서버가 이 묶음을 거절했으니 그 서버에는 없어요: [고치기]가 있고, [버리기]도 '서버에 갔을 수도'가 아니에요.
    let row = core.outbox_view().into_iter().find(|r| r["batch_id"] == id.as_str()).unwrap();
    assert_eq!(row["actions"], json!(["drop_blocked", "back_to_draft", "discard"]));
    assert_eq!(row["maybe_on_pc"], false);

    s.push(me_reply(C));
    core.me().unwrap();
    assert!(core.jobs().open.is_empty(), "영수증이 아니라서 일에 안 들어가요");
    assert_eq!(core.store().local().seen_epochs, vec![A.to_string(), B.to_string(), C.to_string()]);
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap() {
        let e = e.unwrap();
        let dest = to.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            copy_dir(&e.path(), &dest);
        } else {
            std::fs::copy(e.path(), dest).unwrap();
        }
    }
}

#[test]
fn restore_drill_from_the_phone() {
    let data = TempDir::new();
    let d = data.path().join("D");
    let d0 = data.path().join("D0");
    let d_s = d.to_string_lossy().into_owned();
    let app = TempDir::new();

    // ① 묶음 X
    let mut kit = Kit::start(&["--data-dir", &d_s]);
    let (core, _c) = logged_in(&mut kit, app.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let x = draft_with(&core, "SKT", vec![galaxy("0000341")], Some(sid));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&x).unwrap().state, State::Received);
    drop(core);
    kit.quit();

    // ② 백업
    copy_dir(&d, &d0);

    // ③ 묶음 Y(백업 뒤)
    let mut kit = Kit::start(&["--data-dir", &d_s, "--no-world"]);
    kit.cmd("door person 김시험 0420 다산");
    kit.cmd("door clock_in 김시험 2026-12-04 창동");
    let (core, _c) = kit_app(&kit, app.path());
    let y = draft_with(&core, "SKT", vec![galaxy("0000342")], Some(sid));
    core.register(&none()).ok().unwrap();
    let y_item = core.item(&y).unwrap();
    assert_eq!(y_item.state, State::Received);
    let y_at = y_item.answer.as_ref().unwrap()["registered_at"].as_i64().unwrap();
    drop(core);
    kit.quit();

    // ④ 되살린 PC
    let d0_s = d0.to_string_lossy().into_owned();
    let mut kit = Kit::start(&["--data-dir", &d0_s, "--no-world"]);
    kit.cmd("door person 김시험 0420 다산");
    kit.cmd("door mode not_active");
    assert_eq!(kit.cmd("hello"), "not_active");
    kit.cmd("door mode normal");
    assert_eq!(kit.cmd("hello"), "ok");
    let (core, _c) = kit_app(&kit, app.path());
    core.app_opened();
    core.pump();
    assert!(core.jobs().open.is_empty(), "{:?}", core.jobs().open);
    assert_eq!(core.resent().0, 2);
    let a = direct(&kit).get("/api/v1/lookup?n=0000342", Some(&device_key(&core)));
    let units = a.json.as_ref().unwrap()["units"].as_array().unwrap().clone();
    assert_eq!(units.len(), 1, "{units:?}");
    let events = units[0]["events"].as_array().unwrap();
    let first = events.last().unwrap();
    assert_eq!(first["kind"], "batch_registered", "{events:?}");
    assert_eq!(first["actor"], "다산 김시험 · 창동");
    assert_eq!(first["at"].as_i64().unwrap(), y_at);
}
