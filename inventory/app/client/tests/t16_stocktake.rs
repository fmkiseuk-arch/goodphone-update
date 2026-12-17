//! 2C Task 7: 재고조사 — 조사 초안 · [끝내기] 몸 · 공용 폰 조사 열쇠 · 결과 글(설계 8장, 약속 2-7·5-4).
mod support;

use goodphone_client::outbox::State;
use goodphone_client::session::{AppCore, LoginOutcome};
use goodphone_client::stocktake::stocktake_lines;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use support::app::{draft_with, galaxy, logged_in, place_id, stub_core, supplier_id};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::TempDir;

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

/// 스캐너 결과 모양(갤럭시만).
fn scan(numbers: &[&str]) -> Value {
    json!({"phones": numbers.iter().map(|n| json!({"brand":"갤럭시","number":n})).collect::<Vec<_>>()})
}

fn model() -> Value {
    json!({"model_name":"SM-A175N","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB"})
}

/// 약속 2-7 본보기 답(목록은 줄마다 하나).
fn sample() -> Value {
    let m = model();
    json!({"stocktake_id":"00000000-0000-4000-8000-000000000001","place":{"place_id":3,"name":"창동"},"supplier":null,"done_at":T0,
      "counts":{"expected":190,"seen":183,"missing":7,"extra":2,"pending_seen":4,"pending_missing":1,"customer_out":2,"incoming":1,"changed":1},
      "missing":[{"brand":"samsung","number":"0000009","model":m,"defect":false,"in_date":"2026-12-01","changed":false}],
      "extra":[{"brand":"apple","number":"TESTSN0002","state":"stock","group":"elsewhere","place":{"place_id":5,"name":"다산"},"to_place":null,
                "out_kind":null,"out_date":null,"message":null,"can":["take_over"]}],
      "pending":[{"brand":"samsung","number":"0000010","seen":true,"model":m}],
      "customer_out":[{"brand":"samsung","number":"0000011","seen":false,"days":2,"model":m}],
      "incoming":[{"brand":"samsung","number":"0000012","seen":true,"from":{"place_id":1,"name":"본점"},"model":m,"can":["receive","sell"]}]})
}

#[test]
fn new_attach_dedupes_and_caps() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    assert!(core.stocktake_get().is_none());
    let d = core.stocktake_new(3, None).unwrap();
    assert_eq!((d.place_id, d.supplier_id, d.started_at, d.units.len()), (3, None, T0, 0));
    assert_eq!(d.stocktake_id.len(), 36);
    core.stocktake_begin_scan().unwrap();
    assert_eq!(core.status()["scan_for"], "stocktake");
    let d = core.stocktake_attach(scan(&["0000001", " 0000001 ", "0000002"])).unwrap();
    assert_eq!(d.units, vec![json!({"brand":"samsung","number":"0000001"}), json!({"brand":"samsung","number":"0000002"})]);
    assert!(core.status()["scan_for"].is_null());
    // 이어 찍기: 같은 번호는 한 번
    assert_eq!(core.stocktake_attach(scan(&["0000002", "0000003"])).unwrap().units.len(), 3);
    // 2,000대를 넘으면 초안은 그대로
    let many: Vec<String> = (0..1998).map(|i| format!("{:07}", i + 100)).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    core.stocktake_begin_scan().unwrap();
    let e = core.stocktake_attach(scan(&many)).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("too_many", "한 번에 2,000대까지예요"));
    assert_eq!(core.stocktake_get().unwrap().units.len(), 3);
    assert!(core.status()["scan_for"].is_null());
    assert_eq!(core.stocktake_attach(scan(&many[..1997])).unwrap().units.len(), 2000);
    // 하던 조사가 있으면 새로 못 만들어요
    let e = core.stocktake_new(5, None).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("stocktake_exists", "하던 재고조사가 있어요. [끝내기]하거나 버려 주세요"));
    assert_eq!(core.stocktake_get().unwrap().place_id, 3);
    core.stocktake_drop().unwrap();
    assert!(core.stocktake_get().is_none());
    // 초안 없이 붙이면 다시 시작하라고 해요
    core.stocktake_begin_scan().unwrap();
    assert_eq!(core.stocktake_attach(scan(&["0000001"])).unwrap_err().code, "no_stocktake");
    assert!(core.status()["scan_for"].is_null());
    assert!(s.seen().is_empty());
}

/// 화면 U4: 찍은 목록의 [빼기] — 그 번호만 빼요(없는 번호는 그대로, 초안이 없으면 no_stocktake).
#[test]
fn remove_drops_one_number() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    assert_eq!(core.stocktake_remove("samsung", "0000001").unwrap_err().code, "no_stocktake");
    core.stocktake_new(3, None).unwrap();
    core.stocktake_attach(scan(&["0000001", "0000002", "0000003"])).unwrap();
    let d = core.stocktake_remove("samsung", " 0000002 ").unwrap();
    assert_eq!(d.units, vec![json!({"brand":"samsung","number":"0000001"}), json!({"brand":"samsung","number":"0000003"})]);
    assert_eq!(core.stocktake_get().unwrap().units.len(), 2);
    assert_eq!(core.stocktake_remove("apple", "0000001").unwrap().units.len(), 2);
    assert_eq!(core.stocktake_remove("samsung", "0000009").unwrap().units.len(), 2);
    assert!(s.seen().is_empty());
}

/// 화면 U4: 모델별 목록에 쓰는 이름 — 화면이 찍기 결과에 붙인 `shown_text`를 번호 옆 `name`으로 남겨요. 서버에는 번호만 보내요.
#[test]
fn attach_keeps_scan_name() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.stocktake_new(3, None).unwrap();
    let named = json!({"phones":[{"brand":"갤럭시","number":"0000001","shown_text":"  갤럭시 A17 블랙 128GB "},{"brand":"갤럭시","number":"0000002","shown_text":null}]});
    let d = core.stocktake_attach(named).unwrap();
    assert_eq!(d.units, vec![json!({"brand":"samsung","number":"0000001","name":"갤럭시 A17 블랙 128GB"}), json!({"brand":"samsung","number":"0000002"})]);
    // 이름 없이 찍혔던 번호가 다시 이름과 함께 찍히면 이름을 채워요(번호는 한 번).
    let d = core.stocktake_attach(json!({"phones":[{"brand":"갤럭시","number":"0000002","shown_text":"갤럭시 A17 그레이 128GB"}]})).unwrap();
    assert_eq!(d.units.len(), 2);
    assert_eq!(d.units[1]["name"], "갤럭시 A17 그레이 128GB");
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    assert_eq!(s.seen()[0].json()["units"], json!([{"brand":"samsung","number":"0000001"},{"brand":"samsung","number":"0000002"}]));
}

#[test]
fn finish_body_exact() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    core.store().update_local(|l| l.clock_offset_ms = Some(-1200)).unwrap();
    let d = core.stocktake_new(3, Some(7)).unwrap();
    assert_eq!(d.started_at, T0 - 1200);
    clock.add(60_000);
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    s.push(Reply::json(200, sample()));
    let v = core.stocktake_finish().unwrap();
    let seen = s.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!((seen[0].method.as_str(), seen[0].path.as_str()), ("POST", "/api/v1/stocktakes"));
    assert_eq!(seen[0].header("authorization"), Some("Bearer gp1_dev"));
    let body = seen[0].json();
    let mut keys: Vec<&str> = body.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort();
    assert_eq!(keys, vec!["place_id", "started_at", "stocktake_id", "supplier_id", "units"]);
    assert_eq!(body["stocktake_id"], d.stocktake_id.as_str());
    assert_eq!((body["place_id"].as_i64(), body["supplier_id"].as_i64(), body["started_at"].as_i64()), (Some(3), Some(7), Some(T0 - 1200)));
    assert_eq!(body["units"], json!([{"brand":"samsung","number":"0000001"}]));
    assert_eq!(v["counts"]["expected"], 190);
    assert!(core.stocktake_get().is_none());
    assert_eq!(core.stocktake_last(), Some(v));
}

#[test]
fn finish_offline_keeps_draft() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    assert_eq!(core.stocktake_finish().unwrap_err().code, "empty");
    core.stocktake_new(3, None).unwrap();
    let e = core.stocktake_finish().unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("empty", "찍은 폰이 없어요"));
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    assert_eq!(core.stocktake_finish().unwrap_err().code, "offline");
    assert_eq!(core.stocktake_get().unwrap().units.len(), 1);
    assert!(core.stocktake_last().is_none());
}

#[test]
fn shared_uses_stocktake_key() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let d = core.stocktake_new(3, None).unwrap();
    core.store()
        .update_keys(|k| {
            k.batch.insert(d.stocktake_id.clone(), "gp1_st".into());
        })
        .unwrap();
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    assert_eq!(s.seen()[0].header("authorization"), Some("Bearer gp1_st"));
}

#[test]
fn stocktake_line_texts() {
    let v = stocktake_lines(&sample());
    assert_eq!(v["head"], "창동 재고조사 · 12/4 14:05");
    assert_eq!(v["counts"], "기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2");
    assert_eq!(v["pending"], "확인 대기 찍힘 4 · 안 찍힘 1");
    assert_eq!(v["changed"], "조사 중에 바뀐 폰 1대(찍기를 시작한 뒤 판매·이동됨)");
    let groups = v["groups"].as_array().unwrap();
    let titles: Vec<&str> = groups.iter().map(|g| g["title"].as_str().unwrap()).collect();
    assert_eq!(titles, vec!["없는 것 1", "확인 대기 1", "고객분출 1", "오는 중 1", "남는 것 1"]);
    let kinds: Vec<&str> = groups.iter().map(|g| g["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, vec!["missing", "pending", "customer_out", "incoming", "extra"]);
    assert_eq!(groups[0]["lines"], json!(["0000009 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1"]));
    assert!(groups[0]["note"].is_null());
    assert_eq!(groups[1]["lines"], json!(["0000010 · 갤럭시 A17 그레이 128GB · 찍힘"]));
    assert_eq!(groups[2]["note"], "고객분출은 매장에 없어도 돼요");
    assert_eq!(groups[2]["lines"], json!(["0000011 · 갤럭시 A17 그레이 128GB · 안 찍힘 · 2일째"]));
    assert_eq!(groups[3]["lines"], json!(["0000012 · 갤럭시 A17 그레이 128GB · 본점에서 · 찍힘"]));
    assert_eq!(groups[4]["lines"], json!(["TESTSN0002 · 다산 재고"]));
    assert_eq!(groups[4]["numbers"], json!([{"brand":"apple","number":"TESTSN0002"}]));

    // 확인 대기·바뀐 폰이 없으면 null, 빈 묶음은 빼요. 남는 것의 '지금 기록'과 없는 것의 불량·바뀜.
    let mut quiet = sample();
    quiet["counts"]["pending_seen"] = json!(0);
    quiet["counts"]["pending_missing"] = json!(0);
    quiet["counts"]["changed"] = json!(0);
    for k in ["pending", "customer_out", "incoming"] {
        quiet[k] = json!([]);
    }
    quiet["missing"] = json!([{"brand":"samsung","number":"0000009","model":null,"defect":true,"in_date":"2026-12-01","changed":true}]);
    quiet["extra"] = json!([
        {"brand":"samsung","number":"0000013","state":"transit","group":"transit_elsewhere","place":{"place_id":1,"name":"본점"},"to_place":{"place_id":5,"name":"다산"}},
        {"brand":"samsung","number":"0000014","state":"out","group":"out_revivable","place":null,"out_kind":"sale","out_date":"2026-12-03"},
        {"brand":"samsung","number":"0000015","state":"unknown","group":"unknown","place":null},
        {"brand":"samsung","number":"0000016","state":"customer_out","group":"customer_out_elsewhere","place":{"place_id":5,"name":"다산"}},
        {"brand":"samsung","number":"0000017","state":"pending","group":"elsewhere","place":{"place_id":5,"name":"다산"},"defect":true}
    ]);
    quiet["supplier"] = json!({"supplier_id":7,"name":"시험거래처"});
    let v = stocktake_lines(&quiet);
    assert_eq!(v["head"], "창동 재고조사 · 시험거래처만 · 12/4 14:05");
    assert!(v["pending"].is_null());
    assert!(v["changed"].is_null());
    let groups = v["groups"].as_array().unwrap();
    let titles: Vec<&str> = groups.iter().map(|g| g["title"].as_str().unwrap()).collect();
    assert_eq!(titles, vec!["없는 것 1", "남는 것 5"]);
    assert_eq!(groups[0]["lines"], json!(["0000009 · 모델 모름 · 불량 · 입고 12/1 · 조사 중에 바뀜"]));
    assert_eq!(
        groups[1]["lines"],
        json!([
            "0000013 · 본점→다산 이동중",
            "0000014 · 나감 12/3 판매",
            "0000015 · 등록 안 됨",
            "0000016 · 다산 고객분출",
            "0000017 · 다산 확인 대기 · 불량"
        ])
    );
}

#[test]
fn stocktake_against_server() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let bid = draft_with(&core, "SKT", vec![galaxy("0000001"), galaxy("0000002")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
    kit.cmd(&format!("batch confirm {bid}"));
    core.stocktake_new(place_id(&core, "창동"), None).unwrap();
    core.stocktake_attach(scan(&["0000001", "0000009"])).unwrap();
    let v = core.stocktake_finish().unwrap();
    assert_eq!(v["counts"]["expected"], 2, "{v}");
    assert_eq!(v["counts"]["seen"], 1);
    assert_eq!(v["counts"]["missing"], 1);
    assert_eq!(v["counts"]["extra"], 1);
    assert_eq!(v["missing"][0]["number"], "0000002");
    assert_eq!(v["extra"][0]["number"], "0000009");
    assert!(core.stocktake_get().is_none());
}

/// 줄 목록의 번호만.
fn nums(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|u| u["number"].as_str().unwrap().to_string()).collect()
}

fn missing_unit(number: &str) -> Value {
    json!({"brand":"samsung","number":number,"model":model(),"defect":false,"in_date":"2026-12-01","changed":false})
}

#[test]
fn refind_marks_found_against_last_result() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    // 끝낸 조사가 없으면 다시 찾을 것도 없어요
    let e = core.stocktake_refind_attach(scan(&["0000009"])).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("no_result", "끝낸 재고조사가 없어요"));
    assert_eq!(core.stocktake_refind_view().unwrap_err().code, "no_result");
    core.stocktake_new(3, None).unwrap();
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    let mut r = sample();
    r["missing"] = json!([missing_unit("0000009"), missing_unit("0000008")]);
    s.push(Reply::json(200, r.clone()));
    core.stocktake_finish().unwrap();
    let v = core.stocktake_refind_view().unwrap();
    // 화면 U4: 공용 폰의 [찾은 것 알리기]가 이 조사 번호로 이름을 받아요.
    assert_eq!(v["stocktake_id"], core.stocktake_last().unwrap()["stocktake_id"]);
    assert_eq!(v["stocktake_id"].as_str().map(str::len), Some(36));
    assert!(nums(&v["found"]).is_empty());
    assert_eq!(nums(&v["still"]), vec!["0000009", "0000008"]);
    assert_eq!(v["sent"], false);
    // 찾은 것이 없으면 보낼 것도 없어요(서버에 가지 않아요)
    let e = core.stocktake_found_send().unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("empty", "찾은 폰이 없어요"));

    core.stocktake_refind_begin().unwrap();
    assert_eq!(core.status()["scan_for"], "refind");
    let v = core.stocktake_refind_attach(scan(&["0000009"])).unwrap();
    assert!(core.status()["scan_for"].is_null());
    assert_eq!(
        v["found"],
        json!([{"brand":"samsung","number":"0000009","line":"0000009 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1","sent":false}])
    );
    assert_eq!(v["still"], json!([{"brand":"samsung","number":"0000008","line":"0000008 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1"}]));
    assert_eq!(v["sent"], false);
    // 없는 것이 아닌 번호(남는 것 C)·이미 찾은 번호를 찍어도 바뀌지 않아요
    core.stocktake_refind_begin().unwrap();
    assert_eq!(core.stocktake_refind_attach(scan(&["0000077", " 0000009 "])).unwrap(), v);
    assert!(core.status()["scan_for"].is_null());
    assert_eq!(core.stocktake_refind_view().unwrap(), v);

    // 새 조사를 끝내면 찾음 표시는 새로 시작해요
    core.stocktake_new(3, None).unwrap();
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    r["stocktake_id"] = json!("00000000-0000-4000-8000-0000000000b2");
    s.push(Reply::json(200, r));
    core.stocktake_finish().unwrap();
    let v = core.stocktake_refind_view().unwrap();
    assert!(nums(&v["found"]).is_empty());
    assert_eq!(nums(&v["still"]), vec!["0000009", "0000008"]);
    assert_eq!(s.seen().len(), 2, "조사 [끝내기] 두 번만 서버에 가요");
}

/// 김시험이 창동에 3대를 입고·확인하고, 1대만 찍어 조사를 끝내요(없는 것 0000002·0000003).
fn finished_with_two_missing(kit: &mut Kit, dir: &std::path::Path, batch_person: bool) -> (AppCore, String) {
    let (core, _c) = logged_in(kit, dir, "김시험", "0420", true);
    let sid = supplier_id(&core);
    let bid = draft_with(&core, "SKT", vec![galaxy("0000001"), galaxy("0000002"), galaxy("0000003")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
    kit.cmd(&format!("batch confirm {bid}"));
    let d = core.stocktake_new(place_id(&core, "창동"), None).unwrap();
    if batch_person {
        // 개통실이 이 폰을 공용으로 바꾸고, 조사는 조사 번호로 이름을 넣어 해요.
        let dev = kit.device_id(&core.store().install_id().unwrap());
        kit.cmd(&format!("device share {dev}"));
        assert!(core.me().ok().unwrap().person.is_none());
        assert!(matches!(core.login("김시험", "0420", Some(&d.stocktake_id)), Ok(LoginOutcome::Ok(_))));
    }
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    let v = core.stocktake_finish().unwrap();
    assert_eq!(nums(&v["missing"]), vec!["0000002", "0000003"], "{v}");
    (core, d.stocktake_id)
}

#[test]
fn found_send_posts_and_marks_sent() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, sid) = finished_with_two_missing(&mut kit, t.path(), false);
    let v = core.stocktake_refind_attach(scan(&["0000002"])).unwrap();
    assert_eq!((nums(&v["found"]), nums(&v["still"]), v["sent"].clone()), (vec!["0000002".to_string()], vec!["0000003".to_string()], json!(false)));
    let a = core.stocktake_found_send().unwrap();
    assert_eq!(a["stocktake_id"], sid.as_str());
    assert_eq!(nums(&a["found"]), vec!["0000002"], "{a}");
    assert_eq!(a["already"], 0);
    let v = core.stocktake_refind_view().unwrap();
    assert_eq!(v["sent"], true);
    assert_eq!(v["found"][0]["sent"], true);
    // 다시 보내도 서버는 이미 찾은 것으로 세요(기록을 겹쳐 남기지 않아요)
    let a = core.stocktake_found_send().unwrap();
    assert!(nums(&a["found"]).is_empty());
    assert_eq!(a["already"], 1);
    // 하나 더 찾으면 다시 '안 보냄'이고, 보내면 새 것만 새로 찾음이에요
    let v = core.stocktake_refind_attach(scan(&["0000003"])).unwrap();
    assert_eq!(v["sent"], false);
    assert_eq!(v["found"][0]["sent"], true);
    assert_eq!(v["found"][1]["sent"], false);
    let a = core.stocktake_found_send().unwrap();
    assert_eq!((nums(&a["found"]), a["already"].clone()), (vec!["0000003".to_string()], json!(1)));
    assert_eq!(core.stocktake_refind_view().unwrap()["sent"], true);
}

#[test]
fn found_send_offline_keeps_marks() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _sid) = finished_with_two_missing(&mut kit, t.path(), false);
    let before = core.stocktake_refind_attach(scan(&["0000002"])).unwrap();
    kit.quit();
    let e = core.stocktake_found_send().unwrap_err();
    assert_eq!(e.code, "offline");
    let v = core.stocktake_refind_view().unwrap();
    assert_eq!(v, before);
    assert_eq!(nums(&v["found"]), vec!["0000002"]);
    assert_eq!(v["sent"], false);
}

#[test]
fn found_send_needs_person_on_shared_phone() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, sid) = finished_with_two_missing(&mut kit, t.path(), true);
    core.stocktake_refind_attach(scan(&["0000002"])).unwrap();
    // 조사 열쇠가 지워진 공용 폰: 기기 열쇠에는 사람이 없어요
    core.store()
        .update_keys(|k| {
            k.batch.remove(&sid);
        })
        .unwrap();
    let e = core.stocktake_found_send().unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("no_person", "이름·비밀번호를 넣어 주세요"));
    assert_eq!(core.stocktake_refind_view().unwrap()["sent"], false);
    // 폰이 아는 '나'가 낡아 사람이 있다고 믿어도 서버가 need_person이면 같은 no_person이에요
    let stale = core.store().local().batch_me.get(&sid).cloned().unwrap();
    core.store().update_local(|l| l.me = Some(stale.clone())).unwrap();
    let e = core.stocktake_found_send().unwrap_err();
    assert_eq!(e.code, "no_person");
    // 조사 번호로 이름을 넣으면 보내져요
    assert!(matches!(core.login("김시험", "0420", Some(&sid)), Ok(LoginOutcome::Ok(_))));
    let a = core.stocktake_found_send().unwrap();
    assert_eq!(nums(&a["found"]), vec!["0000002"]);
    assert_eq!(core.stocktake_refind_view().unwrap()["sent"], true);
}
