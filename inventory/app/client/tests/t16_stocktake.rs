//! 2C Task 7: 재고조사 — 조사 초안 · [끝내기] 몸 · 공용 폰 조사 열쇠 · 결과 글(설계 8장, 약속 2-7·5-4).
mod support;

use goodphone_client::outbox::State;
use goodphone_client::session::{AppCore, LoginOutcome};
use goodphone_client::stocktake::stocktake_lines;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};
use support::app::{draft_with, galaxy, logged_in, place_id, stub_core, supplier_id};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Forward, Reply, Stub, TestClock};
use support::TempDir;

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

/// 스캐너 결과 모양(갤럭시만, 비춰서 읽은 것).
fn scan(numbers: &[&str]) -> Value {
    json!({"phones": numbers.iter().map(|n| phone(n, "자동")).collect::<Vec<_>>()})
}

/// 스캐너 목록의 폰 하나(`source`: 자동 · 사진 · 직접 · 고침).
fn phone(number: &str, source: &str) -> Value {
    json!({"brand":"갤럭시","number":number,"source":source})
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
    let named = json!({"phones":[{"brand":"갤럭시","number":"0000001","source":"자동","shown_text":"  갤럭시 A17 블랙 128GB "},{"brand":"갤럭시","number":"0000002","source":"자동","shown_text":null}]});
    let d = core.stocktake_attach(named).unwrap();
    assert_eq!(d.units, vec![json!({"brand":"samsung","number":"0000001","name":"갤럭시 A17 블랙 128GB"}), json!({"brand":"samsung","number":"0000002"})]);
    // 이름 없이 찍혔던 번호가 다시 이름과 함께 찍히면 이름을 채워요(번호는 한 번).
    let d = core.stocktake_attach(json!({"phones":[{"brand":"갤럭시","number":"0000002","source":"자동","shown_text":"갤럭시 A17 그레이 128GB"}]})).unwrap();
    assert_eq!(d.units.len(), 2);
    assert_eq!(d.units[1]["name"], "갤럭시 A17 그레이 128GB");
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    assert_eq!(
        s.seen()[0].json()["units"],
        json!([{"brand":"samsung","number":"0000001","read":"scan"},{"brand":"samsung","number":"0000002","read":"scan"}])
    );
}

/// APPSTOCK-2: [직접 넣기]로 친 번호도 찍은 박스처럼 세지만 '손으로 넣음' 표시가 따라가요(초안 `manual`, 서버로는 `read: "manual"`).
/// 막지는 않아요(라벨이 상한 박스는 손으로 넣어야 해요).
#[test]
fn typed_numbers_carry_manual_mark() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.stocktake_new(3, None).unwrap();
    let d = core
        .stocktake_attach(json!({"phones":[
            phone("0000001", "자동"), phone("0000002", "직접"), phone("0000003", "고침"), phone("0000004", "사진"),
            {"brand":"갤럭시","number":"0000005"}
        ]}))
        .unwrap();
    // 출처를 모르는 번호는 손으로 넣은 것으로 봐요(입고의 `read`와 같은 규칙).
    assert_eq!(
        d.units,
        vec![
            json!({"brand":"samsung","number":"0000001"}),
            json!({"brand":"samsung","number":"0000002","manual":true}),
            json!({"brand":"samsung","number":"0000003","manual":true}),
            json!({"brand":"samsung","number":"0000004"}),
            json!({"brand":"samsung","number":"0000005","manual":true}),
        ]
    );
    // 찍힌 번호를 손으로 또 넣어도 찍힌 그대로예요. 손으로 넣었던 번호가 나중에 진짜로 찍히면 표시를 지워요.
    let d = core.stocktake_attach(json!({"phones":[phone("0000001", "직접"), phone("0000003", "자동")]})).unwrap();
    assert_eq!(d.units.len(), 5);
    assert_eq!(d.units[0], json!({"brand":"samsung","number":"0000001"}));
    assert_eq!(d.units[2], json!({"brand":"samsung","number":"0000003"}));
    assert_eq!(core.stocktake_get().unwrap().units, d.units);
    // 한 번 찍기 안에서 같은 번호가 찍히기도 하고 손으로도 들어왔으면 찍힌 것이에요.
    let d = core.stocktake_attach(json!({"phones":[phone("0000006", "직접"), phone(" 0000006 ", "자동")]})).unwrap();
    assert_eq!(d.units[5], json!({"brand":"samsung","number":"0000006"}));
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    assert_eq!(
        s.seen()[0].json()["units"],
        json!([
            {"brand":"samsung","number":"0000001","read":"scan"},
            {"brand":"samsung","number":"0000002","read":"manual"},
            {"brand":"samsung","number":"0000003","read":"scan"},
            {"brand":"samsung","number":"0000004","read":"scan"},
            {"brand":"samsung","number":"0000005","read":"manual"},
            {"brand":"samsung","number":"0000006","read":"scan"}
        ])
    );
}

/// PA-3: [번호 붙여넣기]로 넣은 번호도 박스를 찍은 것이 아니라서 손으로 넣은 번호로 세요. 나중에 찍으면 찍힌 것이 돼요.
#[test]
fn pasted_numbers_count_as_typed() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.stocktake_new(3, None).unwrap();
    let d = core.stocktake_attach(json!({"phones":[phone("0000001", "붙임"), phone("0000002", "붙임")]})).unwrap();
    assert!(d.units.iter().all(|u| u["manual"] == json!(true)), "{:?}", d.units);
    let d = core.stocktake_attach(json!({"phones":[phone("0000001", "자동")]})).unwrap();
    assert_eq!(d.units, vec![json!({"brand":"samsung","number":"0000001"}), json!({"brand":"samsung","number":"0000002","manual":true})]);
}

/// 점검 MFLOWSTOCK-4: 서버가 예전 앱(손입력 여부 모름)과 모두 찍은 조사를 가를 수 있게, 이 앱은 번호마다 `read`를 늘 보내요
/// (찍음 `scan`, 손으로 넣음 `manual`). 예전 앱이 폰에 남긴 초안(손으로 넣은 표시가 없어요)은 찍었는지 몰라서 `read` 없이 보내요.
#[test]
fn old_app_draft_is_sent_without_read() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let sid = "6f1c2c1e-7a55-4c3e-9d7e-0a5b2c3d4e5f";
    let old = json!({"stocktake_id": sid, "place_id": 3, "supplier_id": null, "started_at": T0,
                     "units": [{"brand":"samsung","number":"0000001"},{"brand":"samsung","number":"0000002"}]});
    core.store().write("stocktake.json", &old).unwrap();
    // 예전 초안에 이어 찍은 번호도 그 조사 안이라 같은 규칙이에요(찍은 것인지 섞여서 몰라요).
    core.stocktake_attach(json!({"phones":[phone("0000003", "자동"), phone("0000004", "직접")]})).unwrap();
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    assert_eq!(
        s.seen()[0].json()["units"],
        json!([
            {"brand":"samsung","number":"0000001"},
            {"brand":"samsung","number":"0000002"},
            {"brand":"samsung","number":"0000003"},
            {"brand":"samsung","number":"0000004","read":"manual"}
        ])
    );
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
    assert_eq!(body["units"], json!([{"brand":"samsung","number":"0000001","read":"scan"}]));
    assert_eq!(v["counts"]["expected"], 190);
    assert!(core.stocktake_get().is_none());
    assert_eq!(core.stocktake_last(), Some(v));
}

/// APPSTOCK-9: 찍은 뒤에 위치·거래처를 잘못 골랐다는 것을 알면 그 두 칸만 바꿔요.
/// 조사 번호(공용 폰 열쇠가 묶여 있어요) · 시작한 때('조사 중에 바뀜'의 기준) · 찍은 번호는 그대로예요.
#[test]
fn set_place_rewrites_only_place_and_supplier() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    // 하던 조사가 없으면 바꿀 것도 없어요.
    let e = core.stocktake_set_place(5, None).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("no_stocktake", "하던 재고조사가 없어요. 다시 시작해 주세요"));
    assert!(core.stocktake_get().is_none());
    let d = core.stocktake_new(3, Some(7)).unwrap();
    clock.add(60_000);
    let had = core.stocktake_attach(json!({"phones":[phone("0000001", "자동"), phone("0000002", "직접")]})).unwrap();
    let now = core.stocktake_set_place(5, None).unwrap();
    assert_eq!((now.place_id, now.supplier_id), (5, None));
    assert_eq!((now.stocktake_id.as_str(), now.started_at), (d.stocktake_id.as_str(), T0));
    assert_eq!(now.units, had.units);
    assert_eq!(core.stocktake_get().unwrap(), now, "폰에 남은 초안도 같아요");
    // 거래처만 다시 고를 수도 있어요.
    assert_eq!(core.stocktake_set_place(5, Some(9)).unwrap().supplier_id, Some(9));
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    let seen = s.seen();
    assert_eq!(seen.len(), 1, "바꾸는 일은 서버에 가지 않아요");
    let body = seen[0].json();
    assert_eq!((body["place_id"].as_i64(), body["supplier_id"].as_i64(), body["started_at"].as_i64()), (Some(5), Some(9), Some(T0)));
    assert_eq!(body["stocktake_id"], d.stocktake_id.as_str());
    assert_eq!(body["units"], json!([{"brand":"samsung","number":"0000001","read":"scan"},{"brand":"samsung","number":"0000002","read":"manual"}]));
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

/// 서버 PC가 꺼졌을 때 터널이 주는 답(그 전에 서버가 저장했을 수도 있어요).
fn tunnel_page() -> Reply {
    Reply::text(502, "text/html", "<html>bad gateway</html>")
}

/// SRVSTOCK-1 · APPCLIENT-4: [끝내기]의 답을 못 받아도 서버에는 남았을 수 있고, 서버는 같은 조사 번호에 처음 결과를 그대로 줘요.
/// 그래서 그 뒤에 바꾼 초안에는 새 조사 번호를 붙여요(바꾼 것이 말없이 빠지지 않게). 시작한 때와 찍은 번호는 그대로예요.
#[test]
fn changed_draft_after_lost_answer_gets_new_id() {
    for what in ["더 찍기", "손으로 넣은 번호를 찍기", "빼기", "위치", "거래처"] {
        let s = Stub::start(vec![tunnel_page()]);
        let t = TempDir::new();
        let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
        core.stocktake_new(3, None).unwrap();
        let first = core.stocktake_attach(json!({"phones":[phone("0000001", "자동"), phone("0000002", "직접")]})).unwrap();
        assert!(core.stocktake_finish().is_err());
        assert_eq!(core.stocktake_get().unwrap().stocktake_id, first.stocktake_id, "{what}: 바꾸기 전에는 그대로예요");
        let now = match what {
            "더 찍기" => core.stocktake_attach(scan(&["0000003"])),
            "손으로 넣은 번호를 찍기" => core.stocktake_attach(scan(&["0000002"])),
            "빼기" => core.stocktake_remove("samsung", "0000002"),
            "위치" => core.stocktake_set_place(5, None),
            _ => core.stocktake_set_place(3, Some(9)),
        }
        .unwrap();
        assert_ne!(now.stocktake_id, first.stocktake_id, "{what}: 앞 결과를 또 받아요");
        assert_eq!((now.stocktake_id.len(), now.started_at), (36, T0), "{what}");
        assert_eq!(core.stocktake_get().unwrap(), now, "{what}: 화면이 받은 초안과 폰에 남은 초안이 같아요");
        // 아직 안 보낸 번호면 또 바꿔도 그대로예요.
        let more = core.stocktake_attach(scan(&["0000004"])).unwrap();
        assert_eq!(more.stocktake_id, now.stocktake_id, "{what}");
        s.push(Reply::json(200, sample()));
        core.stocktake_finish().unwrap();
        let sent: Vec<Value> = s.seen().iter().map(|x| x.json()).collect();
        assert_eq!(sent.len(), 2);
        assert_eq!(sent[0]["stocktake_id"], first.stocktake_id.as_str(), "{what}");
        assert_eq!(sent[1]["stocktake_id"], now.stocktake_id.as_str(), "{what}");
        assert_eq!(sent[1]["units"].as_array().unwrap().len(), more.units.len(), "{what}");
        assert!(core.stocktake_get().is_none());
    }
}

/// 보낼 것이 바뀌지 않았으면 같은 조사 번호로 다시 보내요(한 조사가 둘이 되지 않게).
#[test]
fn unchanged_retry_keeps_the_stocktake_id() {
    let s = Stub::start(vec![tunnel_page(), tunnel_page()]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.stocktake_new(3, None).unwrap();
    let first = core.stocktake_attach(json!({"phones":[phone("0000001", "자동"), phone("0000002", "직접")]})).unwrap();
    assert!(core.stocktake_finish().is_err());
    assert!(core.stocktake_finish().is_err());
    let id = |d: goodphone_client::stocktake::StocktakeDraft| d.stocktake_id;
    // 이미 있는 번호를 같은 방식으로 또 넣기 · 모델 이름만 채우기 · 없는 번호 빼기 · 같은 위치 고르기 · 너무 많아서 못 붙임
    let named = json!({"phones":[{"brand":"갤럭시","number":"0000001","source":"자동","shown_text":"갤럭시 A17 그레이 128GB"}, phone("0000002", "직접")]});
    let had = core.stocktake_attach(named).unwrap();
    assert!(had.units[0].get("name").is_some());
    assert_eq!(id(had), first.stocktake_id);
    assert_eq!(id(core.stocktake_remove("samsung", "0000009").unwrap()), first.stocktake_id);
    assert_eq!(id(core.stocktake_set_place(3, None).unwrap()), first.stocktake_id);
    let many: Vec<String> = (0..2000).map(|i| format!("{:07}", i + 100)).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    assert_eq!(core.stocktake_attach(scan(&many)).unwrap_err().code, "too_many");
    assert_eq!(id(core.stocktake_get().unwrap()), first.stocktake_id);
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    assert!(s.seen().iter().all(|x| x.json()["stocktake_id"] == first.stocktake_id.as_str()));
    assert_eq!(s.seen().len(), 3);
}

/// 답을 기다리는 동안 초안이 바뀌면 새 번호가 붙은 그 초안은 지우지 않아요: 바꾼 것까지 다시 [끝내기]할 수 있어요.
#[test]
fn draft_changed_while_sending_is_kept() {
    let s = Stub::start(vec![Reply::json(200, sample()).delay_ms(700)]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.stocktake_new(3, None).unwrap();
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    std::thread::scope(|sc| {
        let h = sc.spawn(|| core.stocktake_finish());
        let t0 = Instant::now();
        while s.seen().is_empty() && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        core.stocktake_attach(scan(&["0000002"])).unwrap();
        h.join().unwrap().unwrap();
    });
    assert!(core.stocktake_last().is_some());
    assert_eq!(core.stocktake_get().expect("보내는 동안 찍은 것이 사라졌어요").units.len(), 2);
    s.push(Reply::json(200, sample()));
    core.stocktake_finish().unwrap();
    assert!(core.stocktake_get().is_none());
    assert_ne!(s.seen()[0].json()["stocktake_id"], s.seen()[1].json()["stocktake_id"]);
}

/// [끝내기]를 누른 바로 그때 찍은 것이 붙어도 그 번호는 사라지지 않아요: 보낸 것에 들어 있거나, 새 조사 번호의 초안에 남아요.
#[test]
fn number_attached_as_finish_starts_is_never_lost() {
    for _ in 0..40 {
        let s = Stub::with_fallback(vec![], tunnel_page());
        let t = TempDir::new();
        let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
        core.stocktake_new(3, None).unwrap();
        core.stocktake_attach(scan(&["0000001"])).unwrap();
        let go = std::sync::Barrier::new(2);
        std::thread::scope(|sc| {
            sc.spawn(|| {
                go.wait();
                assert!(core.stocktake_finish().is_err());
            });
            sc.spawn(|| {
                go.wait();
                core.stocktake_attach(scan(&["0000002"])).unwrap();
            });
        });
        let d = core.stocktake_get().unwrap();
        assert_eq!(d.units.len(), 2, "붙인 번호가 초안에서 사라졌어요");
        let sent = s.seen()[0].json();
        assert!(
            sent["units"].as_array().unwrap().len() == 2 || sent["stocktake_id"] != d.stocktake_id.as_str(),
            "보낸 조사 번호로 또 보내면 서버가 붙인 번호를 말없이 빼요"
        );
    }
}

/// 보냈다는 표시를 폰에 못 남기면 보내지 않아요(보낸 줄 모르고 바꾸면 앞 결과를 또 받아요).
#[test]
fn finish_is_not_sent_when_the_mark_cannot_be_saved() {
    let s = Stub::start(vec![Reply::json(200, sample())]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.stocktake_new(3, None).unwrap();
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    // 임시 파일 이름마다 폴더를 만들어 둬서 초안을 쓰지 못하게 해요(root로 돌려도 막혀요).
    let blocks: Vec<_> = (0..300).map(|k| t.path().join(format!("stocktake.json.{}-{k}.tmp", std::process::id()))).collect();
    blocks.iter().for_each(|b| std::fs::create_dir_all(b).unwrap());
    let e = core.stocktake_finish().unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요"));
    assert!(s.seen().is_empty(), "표시를 못 남겼는데 보냈어요");
    assert_eq!(core.stocktake_get().unwrap().units.len(), 1);
    blocks.iter().for_each(|b| {
        let _ = std::fs::remove_dir_all(b);
    });
    core.stocktake_finish().unwrap();
    assert!(core.stocktake_get().is_none());
}

/// 진짜 서버로: 서버는 저장했는데 답을 잃은 뒤 한 대를 더 찍고 [끝내기]하면 결과에 그 폰도 들어 있어요.
#[test]
fn numbers_added_after_a_lost_answer_are_counted() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let bid = draft_with(&core, "SKT", vec![galaxy("0000001"), galaxy("0000002")], Some(sid));
    assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
    kit.cmd(&format!("batch confirm {bid}"));
    core.stocktake_new(place_id(&core, "창동"), None).unwrap();
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    let fwd = Forward::start(&kit.base, 1);
    core.set_api(&fwd.base());
    assert_eq!(core.stocktake_finish().unwrap_err().code, "offline");
    assert_eq!(fwd.forwarded(), 1, "서버는 받았어요");
    core.stocktake_attach(scan(&["0000002"])).unwrap();
    let v = core.stocktake_finish().unwrap();
    assert_eq!((&v["counts"]["seen"], &v["counts"]["missing"]), (&json!(2), &json!(0)), "{v}");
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
    assert!(groups[4]["note"].is_null());

    // APPSTOCK-2: 손으로 넣은 번호가 있으면 셈 줄 끝에 붙어요. 0이거나 칸이 없으면(예전 서버 답) 그대로예요.
    let mut typed = sample();
    typed["counts"]["manual"] = json!(2);
    assert_eq!(stocktake_lines(&typed)["counts"], "기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2 · 손으로 넣음 2");
    typed["counts"]["manual"] = json!(0);
    assert_eq!(stocktake_lines(&typed)["counts"], "기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2");

    // APPSTOCK-3: '조사 중에 바뀜'은 없는 것만이 아니라 확인 대기·고객분출·오는 중·남는 것 줄에도 붙어요(맨 위 ⚠ 수와 줄이 맞게).
    let mut moved = sample();
    for k in ["pending", "customer_out", "incoming", "extra"] {
        moved[k][0]["changed"] = json!(true);
    }
    moved["extra"][0]["model"] = model();
    let v = stocktake_lines(&moved);
    let groups = v["groups"].as_array().unwrap();
    assert_eq!(groups[0]["lines"], json!(["0000009 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1"]));
    assert_eq!(groups[1]["lines"], json!(["0000010 · 갤럭시 A17 그레이 128GB · 찍힘 · 조사 중에 바뀜"]));
    assert_eq!(groups[2]["lines"], json!(["0000011 · 갤럭시 A17 그레이 128GB · 안 찍힘 · 2일째 · 조사 중에 바뀜"]));
    assert_eq!(groups[2]["note"], "고객분출은 매장에 없어도 돼요");
    assert_eq!(groups[3]["lines"], json!(["0000012 · 갤럭시 A17 그레이 128GB · 본점에서 · 찍힘 · 조사 중에 바뀜"]));
    // 남는 것 줄은 서버가 모델을 줬으면 모델도 보여요(어느 박스인지 알게).
    assert_eq!(groups[4]["lines"], json!(["TESTSN0002 · 갤럭시 A17 그레이 128GB · 다산 재고 · 조사 중에 바뀜"]));
    assert_eq!(groups[4]["note"], "조사 중에 바뀜이 붙은 폰은 찍은 뒤에 팔리거나 옮겨진 폰이에요. 처리하지 않아도 돼요");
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
        {"brand":"samsung","number":"0000017","state":"pending","group":"elsewhere","place":{"place_id":5,"name":"다산"},"defect":true},
        {"brand":"samsung","number":"0000018","state":"out","group":"out_revivable","place":null,"out_kind":"sale","out_date":"2026-12-04","changed":true}
    ]);
    quiet["supplier"] = json!({"supplier_id":7,"name":"시험거래처"});
    let v = stocktake_lines(&quiet);
    assert_eq!(v["head"], "창동 재고조사 · 시험거래처만 · 12/4 14:05");
    assert!(v["pending"].is_null());
    assert!(v["changed"].is_null());
    let groups = v["groups"].as_array().unwrap();
    let titles: Vec<&str> = groups.iter().map(|g| g["title"].as_str().unwrap()).collect();
    assert_eq!(titles, vec!["없는 것 1", "남는 것 6"]);
    assert_eq!(groups[0]["lines"], json!(["0000009 · 모델 모름 · 불량 · 입고 12/1 · 조사 중에 바뀜"]));
    assert_eq!(
        groups[1]["lines"],
        json!([
            "0000013 · 본점→다산 이동중",
            "0000014 · 나감 12/3 판매",
            "0000015 · 등록 안 됨",
            "0000016 · 다산 고객분출",
            "0000017 · 다산 확인 대기 · 불량",
            "0000018 · 나감 12/4 판매 · 조사 중에 바뀜"
        ])
    );
    // 찍은 뒤에 팔린 폰(남는 것에 나와요)은 처리하지 않아도 된다고 알려요. 번호 묶음은 그대로예요([남는 것 처리]가 써요).
    assert_eq!(groups[1]["note"], "조사 중에 바뀜이 붙은 폰은 찍은 뒤에 팔리거나 옮겨진 폰이에요. 처리하지 않아도 돼요");
    assert_eq!(groups[1]["numbers"].as_array().unwrap().len(), 6);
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
    assert_eq!(v["counts"]["manual"], 0, "{v}");
    assert!(core.stocktake_get().is_none());
    // APPSTOCK-2: 손으로 넣은 번호는 서버 결과에 따로 세고 번호도 남아요(찍힘으로는 그대로 세요).
    core.stocktake_new(place_id(&core, "창동"), None).unwrap();
    core.stocktake_attach(json!({"phones":[phone("0000001", "자동"), phone("0000002", "직접")]})).unwrap();
    let v = core.stocktake_finish().unwrap();
    assert_eq!((&v["counts"]["seen"], &v["counts"]["missing"], &v["counts"]["manual"]), (&json!(2), &json!(0), &json!(1)), "{v}");
    assert_eq!(v["manual"], json!([{"brand":"samsung","number":"0000002"}]));
    assert_eq!(stocktake_lines(&v)["counts"], "기록 2대 중 찍힘 2 · 없는 것 0 · 남는 것 0 · 손으로 넣음 1");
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

/// APPSTOCK-2: [없는 것 다시 찾기]에서 손으로 넣은 번호도 '찾음'이 되지만, 알릴 때 `read: "manual"`이 붙어요.
#[test]
fn refind_typed_number_is_sent_as_manual() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.stocktake_new(3, None).unwrap();
    core.stocktake_attach(scan(&["0000001"])).unwrap();
    let mut r = sample();
    r["missing"] = json!([missing_unit("0000009"), missing_unit("0000008"), missing_unit("0000007")]);
    let sid = r["stocktake_id"].clone();
    s.push(Reply::json(200, r));
    core.stocktake_finish().unwrap();
    let v = core
        .stocktake_refind_attach(json!({"phones":[phone("0000009", "직접"), phone("0000008", "자동"), phone("0000007", "고침")]}))
        .unwrap();
    assert_eq!(nums(&v["found"]), vec!["0000009", "0000008", "0000007"]);
    // 화면에 주는 모양은 그대로예요.
    assert_eq!(
        v["found"][0],
        json!({"brand":"samsung","number":"0000009","line":"0000009 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1","sent":false})
    );
    // 알리기 전에 그 박스를 진짜로 찍으면 표시를 지워요. 찍힌 번호를 손으로 또 넣어도 찍힌 그대로예요.
    core.stocktake_refind_attach(json!({"phones":[phone("0000007", "자동"), phone("0000008", "직접")]})).unwrap();
    let answer = json!({"stocktake_id": sid, "found": [], "already": 0, "not_missing": []});
    s.push(Reply::json(200, answer.clone()));
    core.stocktake_found_send().unwrap();
    let seen = s.seen();
    assert_eq!((seen[1].method.as_str(), seen[1].path.as_str()), ("POST", "/api/v1/stocktakes/found"));
    assert_eq!(
        seen[1].json()["numbers"],
        json!([
            {"brand":"samsung","number":"0000009","read":"manual"},
            {"brand":"samsung","number":"0000008"},
            {"brand":"samsung","number":"0000007"}
        ])
    );
    // 이미 알린 번호는 나중에 찍어도 그대로예요(서버에는 처음 알린 것이 남아요).
    core.stocktake_refind_attach(json!({"phones":[phone("0000009", "자동")]})).unwrap();
    s.push(Reply::json(200, answer));
    core.stocktake_found_send().unwrap();
    assert_eq!(s.seen()[2].json()["numbers"][0], json!({"brand":"samsung","number":"0000009","read":"manual"}));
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
