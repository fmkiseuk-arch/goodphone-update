//! Task 10: 번호 찾기 · 최근 입고 · 카톡 머리글 · 주소 바꾸기 · 첫 화면 상태 · 끝에서 끝.
mod support;

use goodphone_client::draft::AppModel;
use goodphone_client::extra::kakao_header;
use goodphone_client::ids::uuid_v4;
use goodphone_client::outbox::State;
use goodphone_client::session::{kst_date, kst_md_hm, LoginOutcome};
use goodphone_client::{build_domain, BUILD_URL};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use support::app::{device_key, direct, draft_with, galaxy, jpeg, logged_in, me_value, received, stub_core, supplier_id};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::TempDir;

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

#[test]
fn end_to_end_login_check_register_photo_lookup() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let scans = TempDir::new();
    let mut g = galaxy("0000031");
    g["photo"] = json!(jpeg(scans.path(), "label-31.jpg", 31).to_string_lossy());
    let iphone = json!({"brand":"아이폰","number":"TESTSN0031","source":"직접",
        "photo": jpeg(scans.path(), "marked-31.jpg", 32).to_string_lossy()});
    let id = draft_with(&core, "SKT", vec![g, iphone], Some(sid));
    let c = core.check().unwrap();
    assert_eq!(c["counts"]["new"], 2, "{c}");
    let typed: BTreeMap<String, String> = [("TESTSN0031".to_string(), "testsn-0031".to_string())].into();
    core.register(&typed).ok().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    core.pump();
    assert_eq!(core.calls("PUT"), 2);
    assert!(core.item(&id).unwrap().photos.iter().all(|p| p.done));
    let a = direct(&kit).get(&format!("/api/v1/batches/{id}/photos"), Some(&device_key(&core)));
    let rows = a.json.as_ref().unwrap()["photos"].as_array().unwrap().clone();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|r| r["action"] == "skip"), "{rows:?}");

    let found = core.lookup(&[" testsn-0031 ".into(), "0000031".into(), "0000031".into(), "  ".into()]);
    assert_eq!(found.len(), 2);
    let first = found[0].as_ref().unwrap();
    assert_eq!(first["query"], "TESTSN0031");
    let unit = &first["units"][0];
    assert_eq!(unit["state"], "pending");
    assert_eq!(unit["place_name"], "창동");
    assert!(unit["events"].as_array().unwrap().iter().any(|e| e["kind"] == "batch_registered"), "{unit}");
    assert_eq!(found[1].as_ref().unwrap()["units"][0]["number"], "0000031");
    let recent = core.recent().unwrap();
    assert_eq!(recent["batches"][0]["unit_count"], 2, "{recent}");
}

#[test]
fn kakao_header_exact() {
    let answer = json!({"place":{"name":"창동"},"registered_label":"다산 김시험","registered_at":1_796_360_698_800_i64});
    let mut body = json!({"supplier_id":7,"supplier_name":null,"receive_method":"parcel","tracking_no":"TEST-0001",
        "units":[{"brand":"samsung","number":"0000001","carrier":"SKT"},{"brand":"apple","number":"TESTSN0001","carrier":"unknown"}]});
    let lists = json!({"suppliers":[{"supplier_id":7,"name":"시험거래처"}],"carriers":["SKT","KT","LG U+","자급제"]});
    assert_eq!(
        kakao_header(&answer, &body, &lists),
        "[입고] 창동 · 다산 김시험 · 12/4 14:04\n시험거래처 · 택배(TEST-0001) · 2대(SKT 1 · 모름 1)"
    );
    body["tracking_no"] = Value::Null;
    assert_eq!(kakao_header(&answer, &body, &lists), "[입고] 창동 · 다산 김시험 · 12/4 14:04\n시험거래처 · 택배 · 2대(SKT 1 · 모름 1)");
    assert_eq!(kst_md_hm(0), "1/1 09:00");
    assert_eq!(kst_date(0), "1970-01-01");
}

#[test]
fn address_change_keeps_everything() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    core.set_api(&closed_base());
    let id = draft_with(&core, "SKT", vec![galaxy("0000351")], Some(sid));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Sending);
    let base_before = core.store().local().base_url;
    let keys_before = core.store().keys().device;
    let install = core.store().install_id().unwrap();

    let e = core.set_address("http://127.0.0.1:1").unwrap_err();
    assert_eq!(e.code, "bad_address");
    // TEXT-7: 어떻게 넣는지 이 앱에 든 진짜 주소로 보여 줘요('<도메인>' 같은 빈칸 표시가 아니라).
    assert_eq!(e.message, format!("우리 재고 서버 주소가 아니에요. {BUILD_URL} 처럼 넣거나 PC [설정 → ⑦ 앱 주소]의 QR을 찍어 주세요"));
    assert!(e.message.contains(build_domain()) && !e.message.contains('<'), "{}", e.message);
    assert_eq!(core.store().local().base_url, base_before);

    let s = Stub::start(vec![Reply::text(200, "text/html", "<html>wifi</html>")]);
    let e = core.set_address_to(&s.base()).unwrap_err();
    assert_eq!(e.code, "no_hello");
    assert_eq!(e.message, "그 주소에서 재고 서버가 답하지 않아요");
    assert_eq!(core.store().local().base_url, base_before);

    assert_eq!(core.set_address_to(&kit.base).unwrap(), kit.base);
    assert_eq!(core.store().local().base_url.as_deref(), Some(kit.base.as_str()));
    assert_eq!(core.base(), kit.base);
    assert_eq!(core.store().keys().device, keys_before);
    assert_eq!(core.store().install_id().unwrap(), install);
    assert_eq!(core.item(&id).unwrap().state, State::Sending);
    let me = core.me().unwrap();
    assert_eq!(me.person.unwrap().name, "김시험");
}

#[test]
fn work_line_cases() {
    let t = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&closed_base(), t.path(), clock.clone());
    let work = |working: bool, place: Option<&str>, store: Option<&str>, guess: bool, unmapped: bool| {
        json!({"working":working,"place_id":place.map(|_| 3),"place_name":place,"store":store,"guess":guess,
               "unmapped":unmapped,"source":"live","as_of":T0})
    };
    let line = |day: &str, w: Value, display: &str, home: Value| {
        core.store()
            .update_local(|l| {
                let mut me = me_value("김시험", "staff", false);
                me["person"]["display"] = json!(display);
                me["person"]["home_store"] = home;
                me["work"] = w.clone();
                l.me = Some(me);
                l.work_day = Some((day.to_string(), w));
            })
            .unwrap();
        core.status()["work_line"].as_str().unwrap().to_string()
    };
    let today = "2026-12-04";
    let dasan = json!("다산");
    assert_eq!(line(today, work(false, None, None, false, false), "다산 김시험", dasan.clone()), "출근부터 찍어 주세요");
    assert_eq!(
        line(today, work(true, None, Some("없는매장"), false, true), "다산 김시험", dasan.clone()),
        "출퇴근 매장 '없는매장'이 재고 위치와 이어지지 않았어요"
    );
    assert_eq!(
        line(today, work(true, None, None, false, true), "김시험", Value::Null),
        "출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요"
    );
    assert_eq!(
        line(today, work(true, Some("다산"), Some("다산"), true, false), "다산 김시험", dasan.clone()),
        "근무 매장: 다산(출근 위치가 없어 소속으로)"
    );
    assert_eq!(line(today, work(true, Some("창동"), Some("창동"), false, false), "다산 김시험 · 창동", dasan.clone()), "다산 김시험 · 창동");
    assert_eq!(line(today, work(true, Some("창동"), Some("창동"), false, false), "김시험 · 창동", Value::Null), "김시험 · 창동");
    assert_eq!(
        line("2026-12-03", work(false, None, None, false, false), "다산 김시험", dasan.clone()),
        "오늘 근무 위치를 아직 못 받았어요"
    );
    assert_eq!(line(today, work(true, Some("창동"), Some("창동"), false, false), "다산 김시험 · 창동", dasan), "다산 김시험 · 창동");
    // KST 자정(T0 = 14:05:03) 너머로.
    clock.add(10 * 3_600_000);
    assert_eq!(core.status()["work_line"], "오늘 근무 위치를 아직 못 받았어요");
}

#[test]
fn kakao_uses_the_shown_name() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    core.store()
        .update_local(|l| {
            l.lists = Some(json!({"suppliers":[{"supplier_id":7,"name":"시험거래처"}],"carriers":["SKT","KT","LG U+","자급제"],"places":[]}))
        })
        .unwrap();
    let mut g = galaxy("0000361");
    g["label"] = json!({"model":"갤럭시 A17","colour":"블랙","capacity":"128GB","key":"SM-A175N"});
    let id = draft_with(&core, "SKT", vec![g], Some(7));
    let mut d = core.draft().unwrap();
    d.phones[0].shown = Some(AppModel { model: "갤럭시 A17 고친 이름".into(), colour: "블랙".into(), capacity: "128GB".into(), from: None });
    core.draft_save(&d).unwrap();
    s.push(Reply::json(200, received(&id)));
    core.register(&none()).ok().unwrap();
    let text = core.kakao(&id).unwrap();
    assert!(text.starts_with("[입고] 창동 · 다산 김시험 · 12/4 14:05\n시험거래처 · 택배 · 1대(SKT 1)\n\n"), "{text}");
    assert!(text.ends_with("\n\n1. 갤럭시 A17 고친 이름 블랙 128GB\n\n0000361\n\n모델별 대수\n· 갤럭시 A17 고친 이름 블랙 128GB 1대"), "{text}");
    assert!(!text.contains("갤럭시 A17 블랙 128GB"), "{text}");
    assert!(core.kakao("없는-묶음").is_none());
}

/// 붙여 넣은 폰은 앱이 정한 이름이 없어서, 카톡 글에도 붙인 글의 모델이 그대로 나와요('모델 모름'이 아니에요). '(직접 넣음)'은 안 붙어요.
#[test]
fn kakao_shows_the_pasted_model_text() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let pasted = json!({"brand":"갤럭시","number":"1234567","source":"붙임","pasted":{"name_text":"SM-S942N_256G 블랙"}});
    let id = draft_with(&core, "SKT", vec![pasted], Some(7));
    s.push(Reply::json(200, received(&id)));
    core.register(&none()).ok().unwrap();
    let text = core.kakao(&id).unwrap();
    assert!(text.ends_with("\n\n1. 갤럭시 SM-S942N_256G 블랙\n\n1234567\n\n모델별 대수\n· SM-S942N_256G 블랙 1대"), "{text}");
}

#[test]
fn status_counts_unreadable() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let dir = core.store().dir().join("outbox");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("z.json"), r#"{"state":"Later"}"#).unwrap();
    let st = core.status();
    assert_eq!(st["outbox"]["unreadable"], 1, "{st}");
    assert_eq!(st["version"], "0.7.5");
    assert_eq!(st["signed_in"], true);
}

/// APPCLIENT-X1: [해제]된 공용 폰은 기기 열쇠가 없어요. 지난 일 열쇠가 남아 있어도 로그인한 것이 아니에요(로그인 화면이 열려야 해요).
#[test]
fn signed_in_needs_the_device_key() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    core.store()
        .update_keys(|k| {
            k.batch.insert("일".into(), "gp1_job".into());
        })
        .unwrap();
    assert_eq!(core.status()["signed_in"], true);
    core.store().update_keys(|k| k.device = None).unwrap();
    assert_eq!(core.status()["signed_in"], false);
    assert_eq!(core.store().keys().batch.len(), 1, "일 열쇠는 그대로 둬요");
}

/// APPCLIENT-3: 공용 폰의 일 열쇠는 24시간이면 끝나요. 끝난 열쇠로 [최근 입고]를 물어 '입고를 시작한 지 24시간이 지났어요'를 띄우지 않고,
/// 펌프가 치워서 폰의 파일이 일마다 커지지 않아요.
#[test]
fn ended_job_keys_are_not_used_and_are_cleared() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, clock) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device share {dev}"));
    core.me().ok().unwrap();
    for _ in 0..2 {
        assert!(matches!(core.login("김시험", "0420", Some(&uuid_v4())), Ok(LoginOutcome::Ok(_))));
    }
    // 23시간 뒤: 아직 써요.
    kit.cmd("clock add 82800000");
    clock.add(82_800_000);
    core.pump();
    assert_eq!((core.store().keys().batch.len(), core.store().local().batch_me.len()), (2, 2));
    assert!(core.recent().is_ok());
    // 25시간 뒤
    kit.cmd("clock add 7200000");
    clock.add(7_200_000);
    let e = core.recent().unwrap_err();
    assert_eq!(e.code, "need_person", "{}", e.message);
    core.pump();
    assert_eq!((core.store().keys().batch.len(), core.store().local().batch_me.len()), (0, 0));
    assert!(core.store().keys().device.is_some(), "기기 열쇠는 그대로예요");
}

/// 아직 안 끝난 열쇠와 언제 끝나는지 모르는 열쇠는 치우지 않아요.
#[test]
fn only_ended_job_keys_are_cleared() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let until = |ms: i64| {
        let mut m = me_value("이시험", "staff", true);
        m["session"] = json!({"scope":"batch","batch_id":null,"expires_at":ms,"register_until_at":null});
        m
    };
    core.store()
        .update_keys(|k| {
            k.device = None;
            k.batch = ["끝남", "남음", "모름"].map(|b| (b.to_string(), format!("gp1_{b}"))).into();
        })
        .unwrap();
    core.store().update_local(|l| l.batch_me = [("끝남".to_string(), until(T0)), ("남음".to_string(), until(T0 + 1))].into()).unwrap();
    core.pump();
    assert_eq!(core.store().keys().batch.into_keys().collect::<Vec<_>>(), vec!["남음", "모름"]);
    assert_eq!(core.store().local().batch_me.into_keys().collect::<Vec<_>>(), vec!["남음"]);

    // 펌프가 치우기 전에도 끝난 열쇠는 고르지 않아요.
    core.store()
        .update_keys(|k| {
            k.batch = [("끝남".to_string(), "gp1_끝남".to_string())].into();
        })
        .unwrap();
    core.store().update_local(|l| l.batch_me = [("끝남".to_string(), until(T0))].into()).unwrap();
    assert!(core.any_key().is_none());
}

// ---- 화면 U4 Task 2: 첫 화면 '하던 일' 수(입고 초안 폰 · 처리 초안 번호 · 조사 초안 번호) ----

#[test]
fn status_counts_drafts() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    assert_eq!(core.status()["doing"], json!({"intake": null, "act": 0, "stocktake": null}));
    draft_with(&core, "SKT", vec![galaxy("0000001"), galaxy("0000002"), galaxy("0000003")], None);
    let mut d = core.act_draft();
    d.units = vec![json!({"brand":"samsung","number":"0000011"}), json!({"brand":"samsung","number":"0000012"})];
    core.act_set(&d).unwrap();
    assert_eq!(core.status()["doing"], json!({"intake": 3, "act": 2, "stocktake": null}));
    core.stocktake_new(3, None).unwrap();
    assert_eq!(core.status()["doing"]["stocktake"], 0);
}
