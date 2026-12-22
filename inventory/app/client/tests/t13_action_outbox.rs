//! 2C Task 1: 보내기 대기의 일 줄(약속 5장) — 늦은 거절 다시 보내기 · 같은 번호 차례 · 넘김 · 로그아웃 글 · 되살린 뒤 순서.
mod support;

use goodphone_client::http::Sort;
use goodphone_client::outbox::{actions_of, item_name, FixAction, RowKind, State, RECEIPT_KEEP_MS};
use goodphone_client::session::AppCore;
use serde_json::{json, Value};
use std::time::Duration;
use support::app::{action_ok, blocked, me_value, put_action, put_batch, received, stub_core};
use support::kit::T0;
use support::stub::{closed_base, Reply, Seen, Stub, TestClock};
use support::TempDir;

const A1: &str = "00000000-0000-4000-8000-0000000000a1";
const A2: &str = "00000000-0000-4000-8000-0000000000a2";
const A3: &str = "00000000-0000-4000-8000-0000000000a3";
const B1: &str = "00000000-0000-4000-8000-0000000000b1";
const B2: &str = "00000000-0000-4000-8000-0000000000b2";
const MIN: i64 = 60_000;

fn posts(s: &Stub) -> Vec<Seen> {
    s.seen().into_iter().filter(|x| x.method == "POST" && (x.path == "/api/v1/actions" || x.path == "/api/v1/batches")).collect()
}

fn ids(s: &Stub) -> Vec<String> {
    posts(s)
        .iter()
        .map(|x| {
            let j = x.json();
            j.get("action_id").or_else(|| j.get("batch_id")).and_then(Value::as_str).unwrap_or("").to_string()
        })
        .collect()
}

fn view(core: &AppCore, id: &str) -> Value {
    core.outbox_view().into_iter().find(|r| r["batch_id"] == id).expect("보내기 대기 줄")
}

fn fail500() -> Reply {
    Reply::json(500, json!({"error":{"code":"internal","message":"잠깐 안 돼요"}}))
}

#[test]
fn old_rows_are_batches() {
    let s = Stub::start(vec![Reply::json(200, received(B1))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    // 0.1.0이 남긴 모양: kind 칸이 없어요.
    let raw = json!({"batch_id":B1,"body":{"batch_id":B1,"units":[{"brand":"samsung","number":"0000001"}],"registered_at":T0},
                     "by":["김시험","g1"],"shared":false,"state":"Sending","created_at":T0});
    core.store().write(&item_name(B1), &raw).unwrap();
    assert_eq!(core.items()[0].kind, RowKind::Batch);
    core.pump();
    let p = posts(&s);
    assert_eq!(p.len(), 1);
    assert_eq!(p[0].path, "/api/v1/batches");
    assert_eq!(core.item(B1).unwrap().state, State::Received);
    assert_eq!(view(&core, B1)["kind"], "batch");
}

#[test]
fn action_received_needs_same_id_and_sig() {
    let s = Stub::start(vec![Reply::json(200, action_ok(A1, "sell")), Reply::json(200, action_ok(A3, "sell"))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    put_action(&core, A1, "sell", &["0000001"], T0);
    assert_eq!(core.send_one(A1), Sort::Received);
    let it = core.item(A1).unwrap();
    assert_eq!(it.state, State::Received);
    assert_eq!(it.answer.unwrap()["receipt"]["sig"], "1".repeat(64));
    assert_eq!(posts(&s)[0].path, "/api/v1/actions");
    let v = view(&core, A1);
    assert_eq!(v["kind"], "action");
    assert_eq!(v["action"], "sell");
    assert_eq!(v["title"], "판매(개통) 1대");
    // 다른 action_id의 200은 받음이 아니에요.
    put_action(&core, A2, "sell", &["0000002"], T0 + 1);
    assert_eq!(core.send_one(A2), Sort::Sending);
    assert_eq!(core.item(A2).unwrap().state, State::Sending);
}

#[test]
fn blocked_not_late_needs_fix() {
    let s = Stub::start(vec![Reply::json(409, blocked(false, &["0000002"]))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    put_action(&core, A1, "sell", &["0000001", "0000002"], T0);
    assert!(matches!(core.send_one(A1), Sort::NeedsFix { .. }));
    let it = core.item(A1).unwrap();
    assert_eq!(it.state, State::NeedsFix);
    let fix = it.fix.clone().unwrap();
    assert_eq!(fix.code, "action_blocked");
    assert!(!fix.late);
    assert_eq!(fix.units[0]["number"], "0000002");
    assert_eq!(actions_of(&it), vec!["drop_blocked", "resend", "discard"]);
}

#[test]
fn blocked_late_retries_then_needs_fix() {
    let s = Stub::with_fallback(vec![], Reply::json(409, blocked(true, &["0000001"])));
    let t = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    put_action(&core, A1, "sell", &["0000001"], T0);
    let mut at = Vec::new();
    for m in 0..=150 {
        clock.set(T0 + m * MIN);
        let before = posts(&s).len();
        core.pump();
        if posts(&s).len() > before {
            at.push(m);
        }
        if m == 1 {
            let v = view(&core, A1);
            assert_eq!(v["state"], "sending");
            assert_eq!(v["retrying"], true);
        }
    }
    assert_eq!(at, vec![0, 5, 15, 35, 55, 75, 95, 115, 135]);
    let it = core.item(A1).unwrap();
    assert_eq!(it.state, State::NeedsFix);
    assert!(it.fix.unwrap().late);
    assert_eq!(view(&core, A1)["late"], true);
}

#[test]
fn later_same_number_waits() {
    let s = Stub::start(vec![fail500(), Reply::json(200, action_ok(A3, "sell"))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    put_action(&core, A1, "sell", &["0000001"], T0);
    put_action(&core, A2, "send", &["0000001", "0000002"], T0 + 1);
    put_action(&core, A3, "sell", &["0000003"], T0 + 2);
    core.pump();
    assert_eq!(ids(&s), vec![A1, A3]);
    assert_eq!(view(&core, A2)["behind"], true);
    assert_eq!(view(&core, A1)["behind"], false);
    s.push(Reply::json(200, action_ok(A1, "sell")));
    s.push(Reply::json(200, action_ok(A2, "send")));
    core.pump();
    assert_eq!(ids(&s), vec![A1, A3, A1, A2]);
    assert_eq!(core.item(A2).unwrap().state, State::Received);
}

#[test]
fn waits_behind_earlier_intake_row() {
    let s = Stub::with_fallback(vec![], Reply::json(200, action_ok(A1, "sell")));
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    put_batch(&core, B1, &["0000001"], State::NeedsFix, T0);
    put_action(&core, A1, "sell", &["0000001"], T0 + 1);
    core.pump();
    assert!(posts(&s).is_empty());
    assert_eq!(view(&core, A1)["behind"], true);
    core.fix(B1, FixAction::Discard { confirms: 2 }).unwrap();
    core.pump();
    assert_eq!(ids(&s), vec![A1]);
    assert_eq!(core.item(A1).unwrap().state, State::Received);
}

#[test]
fn drop_blocked_keeps_action_id() {
    let s = Stub::start(vec![Reply::json(409, blocked(false, &["0000002"])), Reply::json(200, action_ok(A1, "sell"))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    put_action(&core, A1, "sell", &["0000001", "0000002"], T0);
    core.send_one(A1);
    core.fix(A1, FixAction::DropBlocked { count_reason: None }).unwrap();
    let p = posts(&s);
    assert_eq!(p.len(), 2);
    assert_eq!(p[1].json()["action_id"], A1);
    assert_eq!(p[1].json()["units"], json!([{"brand":"samsung","number":"0000001"}]));
    assert_eq!(core.item(A1).unwrap().state, State::Received);

    s.push(Reply::json(409, blocked(false, &["0000003"])));
    put_action(&core, A2, "sell", &["0000003"], T0 + 1);
    core.send_one(A2);
    let e = core.fix(A2, FixAction::DropBlocked { count_reason: None }).unwrap_err();
    assert_eq!(e.code, "all_blocked");
    assert_eq!(e.message, "안 되는 번호를 빼면 남는 폰이 없어요. 이 일은 [버리기] 해 주세요");
    assert_eq!(core.item(A2).unwrap().state, State::NeedsFix);
}

#[test]
fn action_owner_changed() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.store().update_local(|l| l.me = Some(me_value("이시험", "staff", false))).unwrap();
    put_action(&core, A1, "sell", &["0000001"], T0);
    assert!(matches!(core.send_one(A1), Sort::NeedsFix { .. }));
    assert!(posts(&s).is_empty());
    let it = core.item(A1).unwrap();
    let fix = it.fix.clone().unwrap();
    assert_eq!(fix.code, "owner_changed");
    assert_eq!(fix.message, "김시험 님이 한 일이에요. 내 이름으로 보내거나 버려 주세요");
    assert_eq!(actions_of(&it), vec!["as_me", "resend", "discard"]);
}

#[test]
fn logout_counts_actions() {
    let base = closed_base();
    let t = TempDir::new();
    let core = stub_core(&base, t.path(), TestClock::at(T0));
    put_batch(&core, B1, &["0000001"], State::Sending, T0);
    put_action(&core, A1, "sell", &["0000002"], T0 + 1);
    put_action(&core, A2, "sell", &["0000003"], T0 + 2);
    core.update_item(A2, |x| x.state = State::NeedsFix).unwrap();
    put_action(&core, A3, "sell", &["0000004"], T0 + 3);
    core.update_item(A3, |x| x.state = State::Passed).unwrap();
    let b = core.logout(0).unwrap_err();
    assert_eq!(b.message, "아직 안 보낸 입고 1건 · 판매·이동 2건이 있어요");
    assert_eq!((b.unsent, b.actions), (1, 2));

    let t = TempDir::new();
    let core = stub_core(&base, t.path(), TestClock::at(T0));
    put_action(&core, A1, "sell", &["0000002"], T0);
    put_action(&core, A2, "sell", &["0000003"], T0 + 1);
    assert_eq!(core.logout(0).unwrap_err().message, "아직 안 보낸 판매·이동 2건이 있어요");

    let t = TempDir::new();
    let core = stub_core(&base, t.path(), TestClock::at(T0));
    put_batch(&core, B1, &["0000001"], State::Sending, T0);
    assert_eq!(core.logout(0).unwrap_err().message, "아직 안 보낸 입고 1건이 있어요");

    let t = TempDir::new();
    let core = stub_core(&base, t.path(), TestClock::at(T0));
    put_action(&core, A3, "sell", &["0000004"], T0);
    core.update_item(A3, |x| x.state = State::Passed).unwrap();
    assert!(core.logout(0).is_ok());
}

/// [등록]이 저장하는 중에 로그아웃을 누르면 저장이 끝난 뒤에 세요: 막 저장한 입고를 못 보고 열쇠를 지우지 않아요([등록]은 이제
/// 펌프 잠금 없이 저장해요).
#[test]
fn logout_counts_an_intake_being_saved() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    std::thread::scope(|sc| {
        let g = core.intake_lock();
        let h = sc.spawn(|| core.logout(0));
        std::thread::sleep(Duration::from_millis(500));
        put_batch(&core, B1, &["0000001"], State::Sending, T0);
        drop(g);
        let e = h.join().unwrap().expect_err("막 저장한 입고를 못 보고 로그아웃했어요");
        assert_eq!(e.message, "아직 안 보낸 입고 1건이 있어요");
    });
    assert!(core.store().keys().device.is_some());
}

/// 받은 줄로 바꿔 영수증을 적어 둬요.
fn mark_received(core: &AppCore, id: &str, answer: Value) {
    core.update_item(id, |x| {
        x.state = State::Received;
        x.received_at = Some(T0);
        x.answer = Some(answer);
    })
    .unwrap();
}

#[test]
fn replay_order_batches_then_actions() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    // 만든 차례: 일(done_at t3) → 입고(t2) → 일(t1) → 입고(t4)
    put_action(&core, A3, "sell", &["0000003"], T0 + 30);
    core.update_item(A3, |x| x.created_at = T0 + 1).unwrap();
    put_batch(&core, B1, &["0000002"], State::Sending, T0 + 20);
    core.update_item(B1, |x| x.created_at = T0 + 2).unwrap();
    put_action(&core, A1, "sell", &["0000001"], T0 + 10);
    core.update_item(A1, |x| x.created_at = T0 + 3).unwrap();
    put_batch(&core, B2, &["0000004"], State::Sending, T0 + 40);
    core.update_item(B2, |x| x.created_at = T0 + 4).unwrap();
    mark_received(&core, A3, action_ok(A3, "sell"));
    mark_received(&core, B1, received(B1));
    mark_received(&core, A1, action_ok(A1, "sell"));
    mark_received(&core, B2, received(B2));

    s.push(Reply::json(200, me_value("김시험", "staff", false)).epoch("EPOCH-B").now(T0));
    core.me().unwrap();
    s.push(Reply::json(200, received(B1)));
    s.push(Reply::json(200, received(B2)));
    s.push(Reply::json(200, action_ok(A1, "sell")));
    s.push(Reply::json(200, action_ok(A3, "sell")));
    core.pump();
    let order: Vec<(String, String)> = posts(&s)
        .iter()
        .map(|x| {
            let j = x.json();
            let id = j.get("action_id").or_else(|| j.get("batch_id")).and_then(Value::as_str).unwrap().to_string();
            assert!(j["receipt"].is_object(), "영수증을 붙여 보내요");
            (x.path.clone(), id)
        })
        .collect();
    let want: Vec<(String, String)> = vec![
        ("/api/v1/batches".into(), B1.into()),
        ("/api/v1/batches".into(), B2.into()),
        ("/api/v1/actions".into(), A1.into()),
        ("/api/v1/actions".into(), A3.into()),
    ];
    assert_eq!(order, want);
    assert!(core.jobs().open.is_empty());
}

#[test]
fn replay_blocked_then_passed() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    put_action(&core, A1, "sell", &["0000001"], T0);
    mark_received(&core, A1, action_ok(A1, "sell"));
    s.push(Reply::json(200, me_value("김시험", "staff", false)).epoch("EPOCH-B").now(T0));
    core.me().unwrap();
    for _ in 0..40 {
        s.push(Reply::json(409, blocked(false, &["0000001"])));
    }
    core.pump();
    assert_eq!(posts(&s).len(), 1);
    let it = core.item(A1).unwrap();
    assert_eq!(it.state, State::Received);
    assert_eq!(core.jobs().open.len(), 1);
    clock.set(T0 + MIN);
    core.pump();
    assert_eq!(posts(&s).len(), 1, "다음 때 전에는 다시 보내지 않아요");
    let mut passed_at = None;
    for m in 2..=150 {
        clock.set(T0 + m * MIN);
        core.pump();
        let it = core.item(A1).unwrap();
        if it.state == State::Passed {
            assert!(m >= 120, "2시간 전에 넘기지 않아요");
            passed_at = it.passed_at;
            break;
        }
    }
    let passed_at = passed_at.expect("2시간 뒤에는 넘겨요");
    assert!(core.jobs().open.is_empty());
    assert_eq!(view(&core, A1)["state"], "passed");
    let st = core.status();
    assert_eq!(st["outbox"]["sending"], 0);
    assert_eq!(st["outbox"]["needs_fix"], 0);
    assert!(actions_of(&core.item(A1).unwrap()).is_empty());
    clock.set(passed_at + RECEIPT_KEEP_MS);
    core.pump();
    assert!(core.item(A1).is_none());
}

// ---- 화면 U4 Task 2: 보내기 대기 줄의 시각·모델(일은 done_at, 묶음은 registered_at) ----

#[test]
fn action_row_shows_done_at_and_models() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let mut it = put_action(&core, A1, "sell", &["0000001", "0000002", "0000003"], T0 - 5 * MIN);
    it.names.insert("0000001".into(), "갤럭시 A17 블랙".into());
    it.names.insert("0000002".into(), "아이폰 16 화이트".into());
    it.names.insert("0000003".into(), "갤럭시 A17 블랙".into());
    core.store().write(&item_name(A1), &it).unwrap();
    let v = view(&core, A1);
    assert_eq!(v["at"], T0 - 5 * MIN);
    assert_eq!(v["models"], "갤럭시 A17 블랙 2 · 아이폰 16 화이트 1");
    put_action(&core, A2, "send", &["0000004"], T0 - MIN);
    let v = view(&core, A2);
    assert_eq!(v["at"], T0 - MIN);
    assert_eq!(v["models"], "");
}

#[test]
fn batch_row_at_is_registered_at() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    put_batch(&core, B1, &["0000001"], State::Sending, T0 - MIN);
    let v = view(&core, B1);
    assert_eq!(v["at"], T0 - MIN);
    assert_eq!(v["registered_at"], T0 - MIN);
    assert_eq!(v["models"], "");
}
