//! Task 5: 스캔 결과 → 입고 초안 · 라운드마다 통신사 · 보이는 이름 · 약속 2-3의 한 대.
mod support;

use goodphone_client::draft::{unit_of, AppModel, Draft, DraftPhone};
use goodphone_client::http::Timeouts;
use goodphone_client::ids::is_uuid_v4;
use goodphone_client::scan::{photo_kind, ScanPhone, ScanResult};
use goodphone_client::session::AppCore;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use support::app::jpeg;
use support::kit::T0;
use support::stub::TestClock;
use support::{apple_raw, galaxy_raw, TempDir};

fn core(dir: &std::path::Path) -> AppCore {
    AppCore::open(dir, Some("http://127.0.0.1:9"), Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap()
}

fn galaxy(number: &str) -> Value {
    json!({"brand":"갤럭시","number":number,"source":"자동","raw":galaxy_raw(number),"format":"CODE_128"})
}

fn scan(phones: Vec<Value>) -> ScanResult {
    serde_json::from_value(json!({"phones": phones})).unwrap()
}

fn carriers() -> Vec<String> {
    ["SKT", "KT", "LG U+", "자급제"].iter().map(|s| s.to_string()).collect()
}

fn carrier_of(d: &Draft, number: &str) -> String {
    d.phones.iter().find(|p| p.phone.number == number).unwrap().carrier.clone()
}

#[test]
fn more_scan_carrier_sticks_to_that_round() {
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("SKT");
    assert!(d.scanning);
    assert_eq!(d.attach(&scan(vec![galaxy("0000001"), galaxy("0000002")]), &carriers()), 2);
    assert!(!d.scanning);
    d.begin_scan("KT");
    assert_eq!(d.attach(&scan(vec![galaxy("0000002"), galaxy("0000003")]), &carriers()), 1);
    assert_eq!(d.phones.len(), 3);
    assert_eq!(carrier_of(&d, "0000001"), "SKT");
    assert_eq!(carrier_of(&d, "0000002"), "SKT");
    assert_eq!(carrier_of(&d, "0000003"), "KT");
    d.set_carrier(&[("samsung".into(), "0000002".into())], "unknown");
    assert_eq!(carrier_of(&d, "0000001"), "SKT");
    assert_eq!(carrier_of(&d, "0000002"), "unknown");
    d.drop_phone("samsung", "0000001");
    assert_eq!(d.phones.len(), 2);
}

/// APPSCAN-1: 손으로 넣은 번호에 라벨 사진이 없으면, [더 찍기]에서 같은 번호를 한 번 더 넣을 때의 사진을 그 폰에 붙여요. 앞에는 이미 있는
/// 번호라고 건너뛰어서 [등록]이 '라벨 사진이 있어야 해요'로 계속 막혔어요. 대수·통신사·넣은 방법은 그대로고, 있는 사진은 바꾸지 않아요.
#[test]
fn typed_phone_without_photo_takes_the_photo_of_a_later_round() {
    let t = TempDir::new();
    let first = jpeg(t.path(), "label-TESTSN0002-1.jpg", 1);
    let second = jpeg(t.path(), "label-TESTSN0002-2.jpg", 2);
    let round = |d: &mut Draft, source: &str, photo: Option<&Path>| {
        d.begin_scan("KT");
        d.attach(&scan(vec![json!({"brand":"아이폰","number":"TESTSN0002","source":source,"photo":photo})]), &carriers())
    };
    let photo_of = |d: &Draft| d.phones[0].phone.photo.clone().map(PathBuf::from);

    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    assert_eq!(round(&mut d, "직접", None), 1);
    d.phones[0].carrier = "SKT".into();
    d.phones[0].retyped = Some("TESTSN0002".into());
    assert_eq!(round(&mut d, "자동", Some(&first)), 0, "더한 대수는 없어요");
    assert_eq!((d.phones.len(), photo_of(&d)), (1, Some(first.clone())));
    let kept = &d.phones[0];
    assert_eq!((kept.carrier.as_str(), kept.phone.source.as_str(), kept.retyped.as_deref()), ("SKT", "직접", Some("TESTSN0002")));

    // 사진이 있으면 바꾸지도, 사진 없이 다시 넣었다고 지우지도 않아요.
    assert_eq!(round(&mut d, "직접", Some(&second)), 0);
    assert_eq!(photo_of(&d), Some(first.clone()));
    assert_eq!(round(&mut d, "직접", None), 0);
    assert_eq!(photo_of(&d), Some(first.clone()));

    // 찍은 지 오래돼 지워진 사진은 없는 것과 같아요.
    std::fs::remove_file(&first).unwrap();
    assert_eq!(round(&mut d, "직접", Some(&second)), 0);
    assert_eq!((d.phones.len(), photo_of(&d)), (1, Some(second)));
}

#[test]
fn same_uuid_from_draft_to_body() {
    let t = TempDir::new();
    let c = core(t.path());
    let d = c.draft_new();
    assert!(is_uuid_v4(&d.batch_id));
    assert_eq!(d.receive_method, "parcel");
    assert_eq!(d.carrier, "unknown");
    let c2 = core(t.path());
    assert_eq!(c2.draft().unwrap().batch_id, d.batch_id);
    let after = c2.draft_attach(json!({"phones":[galaxy("0000001")]})).unwrap();
    assert_eq!(after.batch_id, d.batch_id);
    assert_eq!(c2.draft_new().batch_id, d.batch_id, "있던 초안을 덮지 않아요");
}

#[test]
fn draft_is_saved_before_the_scanner_opens() {
    let t = TempDir::new();
    let c = core(t.path());
    c.draft_new();
    c.draft_begin_scan("SKT").unwrap();
    let on_disk: Value = serde_json::from_slice(&std::fs::read(t.path().join("draft.json")).unwrap()).unwrap();
    assert_eq!(on_disk["scanning"], true);
    assert_eq!(on_disk["carrier"], "SKT");
    let d = core(t.path()).draft().unwrap();
    assert!(d.scanning);
    assert_eq!(d.carrier, "SKT");
}

#[test]
fn unit_mapping_matches_contract() {
    let one = |p: Value| -> Value {
        let phone: ScanPhone = serde_json::from_value(p).unwrap();
        unit_of(&DraftPhone { phone, carrier: "SKT".into(), defect: false, retyped: None, shown: None }, vec![])
    };
    let u = one(json!({"brand":"갤럭시","number":"0000001","source":"자동","raw":galaxy_raw("0000001") + "\u{1d}",
                       "format":"CODE_128","photo":"/x/label-1.jpg","gtin":"8800000000015","doubt":false,
                       "code":"SMA175AA","code_one_colour":true,
                       "code_name":{"model":"갤럭시 A17","colour":"그레이","capacity":"128GB"}}));
    assert_eq!(u["brand"], "samsung");
    assert_eq!(u["number"], "0000001");
    assert_eq!(u["read"], "auto");
    assert_eq!(u["raw"], galaxy_raw("0000001"));
    assert_eq!(u["format"], "CODE_128");
    assert_eq!(u["gtin"], "8800000000015");
    assert_eq!(u["gtin_doubt"], false);
    assert_eq!(u["code"], "SMA175AA");
    assert_eq!(u["code_one_colour"], true);
    // 0.1.0: 모델 코드만으로 앱 표에서 낸 이름(⑥)도 그대로 날라요
    assert_eq!(u["code_name"], json!({"model":"갤럭시 A17","colour":"그레이","capacity":"128GB"}));
    assert_eq!(u["carrier"], "SKT");
    assert_eq!(u["defect"], false);
    assert_eq!(u["note"], Value::Null);
    assert_eq!(u["photos"], json!([]));

    let u = one(json!({"brand":"아이폰","number":"testsn0001","source":"직접","raw":apple_raw("TESTSN0001"),"format":"CODE_128"}));
    assert_eq!(u["brand"], "apple");
    assert_eq!(u["code_name"], Value::Null);
    assert_eq!(u["number"], "TESTSN0001");
    assert_eq!(u["read"], "manual");
    assert_eq!(u["raw"], Value::Null);
    assert_eq!(u["format"], Value::Null);
    assert_eq!(u["original_number"], Value::Null);

    let u = one(json!({"brand":"갤럭시","number":"0000002","source":"고침","original":"0000003"}));
    assert_eq!(u["read"], "corrected");
    assert_eq!(u["original_number"], "0000003");
    assert_eq!(u["raw"], Value::Null);

    let u = one(json!({"brand":"갤럭시","number":"0000004","source":"사진","raw":galaxy_raw("0000004"),"format":"CODE_128","gtin":"880000000001"}));
    assert_eq!(u["read"], "photo");
    assert_eq!(u["gtin"], Value::Null);

    let u = one(json!({"brand":"갤럭시","number":"0000005","source":"자동","raw":galaxy_raw("0000005"),"format":"CODE_128",
                       "label":{"model":"갤럭시\nA17","colour":"가".repeat(70),"capacity":"128GB","key":"SM-A175NZAA"}}));
    assert_eq!(u["app_model"]["model"], "갤럭시 A17");
    assert_eq!(u["app_model"]["colour"].as_str().unwrap().chars().count(), 60);
    assert_eq!(u["app_model"]["capacity"], "128GB");
    assert_eq!(u["label_key"], "SM-A175NZAA");

    let u = one(json!({"brand":"갤럭시","number":"0000006","source":"자동","raw":galaxy_raw("0000006"),"format":"CODE_128"}));
    assert_eq!(u["app_model"], Value::Null);

    let u = one(json!({"brand":"갤럭시","number":"0000007","source":"자동","raw":"\u{1d}","format":"CODE_128"}));
    assert_eq!(u["raw"], Value::Null);
    assert_eq!(u["format"], Value::Null);
    let u = one(json!({"brand":"갤럭시","number":"0000008","source":"자동","raw":galaxy_raw("0000008"),"format":"X".repeat(41)}));
    assert_eq!(u["format"], Value::Null);
}

#[test]
fn app_model_is_the_shown_name() {
    let t = TempDir::new();
    let c = core(t.path());
    c.draft_new();
    let label = json!({"model":"갤럭시 A17","colour":"블랙","capacity":"128GB","key":"SM-A175NZAA"});
    let mut d = c
        .draft_attach(json!({"phones":[{"brand":"갤럭시","number":"0000001","source":"자동","raw":galaxy_raw("0000001"),
                                         "format":"CODE_128","label":label}]}))
        .unwrap();
    d.phones[0].shown = Some(AppModel { model: "갤럭시 A17 고친 이름".into(), colour: "블랙".into(), capacity: "128GB".into() });
    d.label_marks.rejected = vec!["0000001".into()];
    c.draft_save(&d).unwrap();
    let back = core(t.path()).draft().unwrap();
    assert_eq!(back.phones[0].shown.as_ref().unwrap().model, "갤럭시 A17 고친 이름");
    assert_eq!(back.label_marks.rejected, vec!["0000001".to_string()]);
    assert_eq!(unit_of(&back.phones[0], vec![])["app_model"]["model"], "갤럭시 A17 고친 이름");
    let mut p = back.phones[0].clone();
    p.shown = None;
    assert_eq!(unit_of(&p, vec![])["app_model"]["model"], "갤럭시 A17");
    p.phone.label = None;
    assert_eq!(unit_of(&p, vec![])["app_model"], Value::Null);
}

#[test]
fn label_keys_and_doubt_survive_rounds() {
    let name = |m: &str| json!({"model":m,"colour":"블랙","capacity":"128GB","label_key":"SM-A175NZAA","sources":1});
    let round = |keys: Value, phones: Vec<Value>| -> ScanResult {
        serde_json::from_value(json!({"phones": phones, "label_keys": keys})).unwrap()
    };
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    let mut p = galaxy("0000001");
    p["label_doubt"] = json!(true);
    d.attach(&round(json!({"8800000000017": name("X")}), vec![p]), &carriers());
    d.attach(&round(json!({"8800000000017": name("X"), "SMA175AA": name("Y")}), vec![galaxy("0000002")]), &carriers());
    assert!(d.label_keys.contains_key("8800000000017"));
    assert!(d.label_keys.contains_key("SMA175AA"));
    assert_eq!(d.phones[0].phone.label_doubt, Some(true));
    d.attach(&round(json!({"8800000000017": name("Z")}), vec![]), &carriers());
    assert!(!d.label_keys.contains_key("8800000000017"));
    assert_eq!(d.label_blocked, vec!["8800000000017".to_string()]);
    d.attach(&round(json!({"8800000000017": name("X")}), vec![]), &carriers());
    assert!(!d.label_keys.contains_key("8800000000017"));
    assert!(d.label_keys.contains_key("SMA175AA"));
}

// 완성본: 네모 코드 앞 3자의 모델(matrix_name, 이름 찾는 순서 ⑦)은 초안의 폰에 남아서 입고 2/3 화면까지 가요.
// 서버로 가는 폰 한 대에는 없어요(열쇠가 아니에요. 화면에 보인 이름은 app_model로 가요).
#[test]
fn matrix_name_stays_on_the_draft_phone() {
    let fold = json!({"model":"갤럭시 Z 폴드8 울트라","colour":"","capacity":""});
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("SKT");
    let mut square = galaxy("0000001");
    square["matrix_name"] = fold.clone();
    d.attach(&scan(vec![square, galaxy("0000002")]), &carriers());
    let saved = serde_json::to_value(&d).unwrap();
    assert_eq!(saved["phones"][0]["phone"]["matrix_name"], fold);
    assert!(saved["phones"][1]["phone"]["matrix_name"].is_null());
    let again: Draft = serde_json::from_value(saved).unwrap();
    assert_eq!(again.phones[0].phone.matrix_name, Some(fold));
    assert!(again.phones[1].phone.matrix_name.is_none());
    assert!(unit_of(&d.phones[0], vec![]).get("matrix_name").is_none());
}

#[test]
fn self_dist_preselects_jageupje() {
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("SKT");
    let mut own = galaxy("0000001");
    own["self_dist"] = json!(true);
    d.attach(&scan(vec![own.clone(), galaxy("0000002")]), &carriers());
    assert_eq!(carrier_of(&d, "0000001"), "자급제");
    assert_eq!(carrier_of(&d, "0000002"), "SKT");
    d.set_carrier(&[("samsung".into(), "0000001".into())], "KT");
    assert_eq!(carrier_of(&d, "0000001"), "KT");

    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("SKT");
    d.attach(&scan(vec![own]), &["SKT".to_string(), "KT".to_string()]);
    assert_eq!(carrier_of(&d, "0000001"), "SKT");
}

#[test]
fn late_save_does_not_revive_draft() {
    let t = TempDir::new();
    let c = core(t.path());
    let d = c.draft_new();
    c.draft_drop();
    c.store().write(&format!("outbox/{}.json", d.batch_id), &json!({"batch_id": d.batch_id, "state":"Sending"})).unwrap();
    let e = c.draft_save(&d).err().unwrap();
    assert_eq!(e.code, "already_registered");
    assert!(!t.path().join("draft.json").exists());
}

#[test]
fn photo_kind_only_label_and_marked() {
    assert_eq!(photo_kind("/a/b/label-1.jpg"), Some("label"));
    assert_eq!(photo_kind("/a/b/marked-2.jpeg"), Some("marked"));
    for bad in ["/a/frame-1.jpg", "/a/photo-1.jpg", "/a/import-1.jpg", "/a/label-1.png", "label-1"] {
        assert_eq!(photo_kind(bad), None, "{bad}");
    }
}

#[test]
fn device_model_comes_from_the_scan() {
    let t = TempDir::new();
    let c = core(t.path());
    c.draft_new();
    c.draft_attach(json!({"phones":[], "device":{"model":"SM-A000X","sdk":34}})).unwrap();
    assert_eq!(c.store().local().device_model.as_deref(), Some("SM-A000X"));
}

#[test]
fn scan_phone_fields_exist_in_plugin_models() {
    let src = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins/boxscan/src/models.rs"),
    )
    .unwrap();
    let block = |name: &str| -> String {
        let start = src.find(&format!("pub struct {name} {{")).unwrap_or_else(|| panic!("{name}"));
        let end = start + src[start..].find("\n}").unwrap();
        src[start..end].to_string()
    };
    let phone = block("Phone");
    let fields = serde_json::to_value(ScanPhone::default()).unwrap();
    for k in fields.as_object().unwrap().keys() {
        assert!(phone.contains(&format!("pub {k}:")), "Phone에 {k}가 없어요");
    }
    assert!(block("LiveScan").contains("pub label_keys:"));
}
