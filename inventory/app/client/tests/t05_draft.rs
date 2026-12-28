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
        unit_of(&DraftPhone { phone, carrier: "SKT".into(), defect: false, retyped: None, shown: None, ..DraftPhone::default() }, vec![])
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

/// [붙여넣기]로 넣은 폰(PA-2): 손으로 넣은 번호의 모양(`read` · 원문 없음)에 `via` · 모델 글 · 비고를 더해 가요. 찍은 폰에는 새 칸이 없어요
/// (예전 모양 그대로라 옛 서버에도 똑같이 가요).
#[test]
fn pasted_unit_says_so_and_carries_the_model_text() {
    let one = |p: Value| -> Value {
        let phone: ScanPhone = serde_json::from_value(p).unwrap();
        unit_of(&DraftPhone { phone, carrier: "SKT".into(), ..DraftPhone::default() }, vec![])
    };
    let u = one(json!({"brand":"아이폰","number":"qw3rt5yu8p","source":"붙임","raw":apple_raw("QW3RT5YU8P"),"format":"CODE_128",
                       "gtin":"8806097679431","doubt":false,"label_doubt":false,
                       "pasted":{"name_text":" UIP17PR-256\n(아이폰 17 프로 256G) 실버 ","note":"박스 찌그러짐","doubts":["zero"]}}));
    assert_eq!((&u["brand"], &u["number"], &u["read"], &u["via"]), (&json!("apple"), &json!("QW3RT5YU8P"), &json!("manual"), &json!("paste")));
    assert_eq!(u["name_text"], "UIP17PR-256 (아이폰 17 프로 256G) 실버");
    assert_eq!(u["note"], "박스 찌그러짐");
    // 서버는 손으로 넣은 번호에 원문이 있으면 받지 않아요(400). 상품 바코드는 글에 있던 것이라 그대로 가요.
    assert_eq!((&u["raw"], &u["format"], &u["gtin"]), (&Value::Null, &Value::Null, &json!("8806097679431")));
    // 이름을 고르는 일은 서버가 해요: 보이는 글을 앱이 정한 이름으로 보내지 않아요. 화면만 쓰는 표시는 안 가요.
    assert_eq!(u["app_model"], Value::Null);
    assert!(u.get("pasted").is_none() && u.get("doubts").is_none(), "{u}");

    let long = one(json!({"brand":"갤럭시","number":"1234567","source":"붙임","pasted":{"name_text":"가".repeat(70)}}));
    assert_eq!(long["name_text"].as_str().unwrap().chars().count(), 60);
    let bare = one(json!({"brand":"갤럭시","number":"1234567","source":"붙임","pasted":{"name_text":"","note":" "}}));
    assert_eq!((&bare["via"], &bare["name_text"], &bare["note"]), (&json!("paste"), &Value::Null, &Value::Null));

    let scanned = one(galaxy("0000001"));
    assert!(scanned.get("via").is_none() && scanned.get("name_text").is_none(), "{scanned}");
    assert_eq!(scanned["note"], Value::Null);
}

/// 거래처로 몰라서 모델로 짐작한 통신사만 그렇다고 알려요: 개통실의 확인 화면이 한 번 더 봐 달라고 해요. 다른 폰은 예전 모양 그대로 가요.
#[test]
fn a_carrier_guessed_from_the_model_says_so() {
    let guess = |carrier: &str, by: Option<&str>| {
        let phone: ScanPhone = serde_json::from_value(galaxy("0000001")).unwrap();
        let p = DraftPhone { phone, carrier: carrier.into(), carrier_by: by.map(str::to_string), ..DraftPhone::default() };
        unit_of(&p, vec![]).get("carrier_guess").cloned()
    };
    assert_eq!(guess("LG U+", Some("model")), Some(json!(true)));
    for by in [None, Some("hand"), Some("text"), Some("supplier"), Some("guess"), Some("label")] {
        assert_eq!(guess("LG U+", by), None, "{by:?}");
    }
    assert_eq!(guess("unknown", Some("model")), None);
}

/// 상품 바코드로 얻은 이름(같은 바코드의 옆 상자 · 이름표)은 그렇다고 같이 보내요: 그 이름으로 그 바코드를 의심할 수는 없어요. 다른 폰은 예전 모양 그대로 가요.
#[test]
fn a_name_taken_from_the_barcode_says_so() {
    let unit = |from: Option<&str>, model: &str| {
        let phone: ScanPhone = serde_json::from_value(galaxy("0000001")).unwrap();
        let mut shown = json!({"model":model,"colour":"블랙","capacity":"128GB"});
        if let Some(from) = from {
            shown["from"] = json!(from);
        }
        let shown: Option<AppModel> = serde_json::from_value(shown).unwrap();
        unit_of(&DraftPhone { phone, carrier: "SKT".into(), shown, ..DraftPhone::default() }, vec![])
    };
    let copied = unit(Some("gtin"), "갤럭시 A17");
    assert_eq!(copied["name_from"], "gtin");
    // 이름은 세 칸 그대로예요(영수증의 해시에 들어가는 칸이에요)
    assert_eq!(copied["app_model"], json!({"model":"갤럭시 A17","colour":"블랙","capacity":"128GB"}));
    for from in [None, Some("own"), Some("code"), Some("matrix")] {
        let u = unit(from, "갤럭시 A17");
        assert!(u.get("name_from").is_none(), "{from:?}");
        assert_eq!(u["app_model"], copied["app_model"], "{from:?}");
    }
    assert!(unit(Some("gtin"), "").get("name_from").is_none(), "모델 이름이 없으면 말할 것도 없어요");
    // 예전 초안(어디서 온 이름인지 안 적혀 있어요)도 그대로 읽고, 새 초안은 적어 둬요
    let old: AppModel = serde_json::from_value(json!({"model":"갤럭시 A17","colour":"","capacity":""})).unwrap();
    assert_eq!(serde_json::to_value(&old).unwrap(), json!({"model":"갤럭시 A17","colour":"","capacity":""}));
}

/// 붙여 넣은 번호를 박스에서 찍으면: 찍은 것이 더 확실해서 읽은 것을 바꿔요(더 찍은 대수는 0). 붙인 글의 모델 · 비고와 통신사 · 불량은 그대로고,
/// '앞의 0을 채웠어요' 같은 노란 표시는 없어져요. 손으로 다시 넣은 것은 더 확실한 것이 아니라 그대로예요.
#[test]
fn scanning_a_pasted_phone_upgrades_what_was_read() {
    let pasted = |number: &str| {
        json!({"brand":"갤럭시","number":number,"source":"붙임","pasted":{"name_text":"SM-S942N_256G 블랙","note":"급함","doubts":["zero"]}})
    };
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("KT");
    assert_eq!(d.attach(&scan(vec![pasted("0234567"), pasted("1234567")]), &carriers()), 2);
    d.phones[0].defect = true;
    d.begin_scan("SKT");
    let mut typed = pasted("1234567");
    typed["source"] = json!("직접");
    assert_eq!(d.attach(&scan(vec![galaxy("0234567"), typed]), &carriers()), 0);
    let p = &d.phones[0];
    assert_eq!((p.phone.source.as_str(), p.phone.raw.clone()), ("자동", Some(galaxy_raw("0234567"))));
    assert_eq!((p.carrier.as_str(), p.defect), ("KT", true));
    let left = p.phone.pasted.clone().unwrap();
    assert_eq!((left.name_text.as_deref(), left.note.as_deref(), left.doubts.len()), (Some("SM-S942N_256G 블랙"), Some("급함"), 0));
    let u = unit_of(p, vec![]);
    assert_eq!((&u["read"], &u["name_text"], &u["note"]), (&json!("auto"), &json!("SM-S942N_256G 블랙"), &json!("급함")));
    assert!(u.get("via").is_none(), "찍은 번호예요: {u}");
    assert_eq!(d.phones[1].phone.source, "붙임");
}

/// 여러 박스를 같이 비추다 옆 박스의 상품 바코드가 붙었으면 서버가 '그 상자만 따로 비춰 주세요'라고 해요. 다시 비춘 폰은 그때 확실하게 읽은 상품
/// 바코드로 바꿔요. 못 읽었거나 헷갈렸으면 앞의 것 그대로이고, 통신사는 먼저 찍은 라운드의 것이에요.
#[test]
fn scanning_again_fixes_the_product_barcode() {
    let (next, own) = ("8800000000022", "8800000000015");
    let with = |number: &str, gtin: Option<&str>, doubt: bool| {
        let mut p = galaxy(number);
        p["gtin"] = json!(gtin);
        p["doubt"] = json!(doubt);
        p
    };
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("KT");
    let first = vec![with("0000001", Some(next), false), with("0000002", None, true), with("0000003", Some(own), false), with("0000004", Some(own), false)];
    assert_eq!(d.attach(&scan(first), &carriers()), 4);
    d.begin_scan("SKT");
    let mut typed = with("0000004", Some(next), false);
    typed["source"] = json!("직접");
    let again = vec![with("0000001", Some(own), false), with("0000002", Some(own), false), with("0000003", Some(next), true), typed];
    assert_eq!(d.attach(&scan(again), &carriers()), 0);
    for p in &d.phones {
        let u = unit_of(p, vec![]);
        assert_eq!((&u["gtin"], &u["gtin_doubt"], &u["carrier"]), (&json!(own), &json!(false), &json!("KT")), "{}", p.phone.number);
    }
}

/// 창에서 손으로 친 번호도 뒤에 박스를 찍으면 찍은 것이 돼요: 한 번 더 치기와 라벨 사진 없이 등록돼요. 카메라의 [직접 넣기]로 다시 넣은 것은 그대로예요.
#[test]
fn scanning_a_number_typed_in_the_paste_window_makes_it_scanned() {
    let typed = |number: &str| {
        json!({"brand":"갤럭시","number":number,"source":"직접","pasted":{"name_text":"갤럭시 S26 256 블랙","note":"급함","doubts":["typed"]}})
    };
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("KT");
    d.attach(&scan(vec![typed("1234567"), typed("7654321")]), &carriers());
    for p in &mut d.phones {
        p.retyped = Some(p.phone.number.clone());
    }
    d.begin_scan("SKT");
    let mut again = galaxy("7654321");
    again["source"] = json!("직접");
    assert_eq!(d.attach(&scan(vec![galaxy("1234567"), again]), &carriers()), 0);
    let p = &d.phones[0];
    assert_eq!((p.phone.source.as_str(), p.retyped.as_deref(), p.carrier.as_str()), ("자동", None, "KT"));
    let left = p.phone.pasted.clone().unwrap();
    assert_eq!((left.name_text.as_deref(), left.note.as_deref(), left.doubts.len()), (Some("갤럭시 S26 256 블랙"), Some("급함"), 0));
    let u = unit_of(p, vec![]);
    assert_eq!((&u["read"], &u["raw"]), (&json!("auto"), &json!(galaxy_raw("1234567"))));
    let q = &d.phones[1];
    assert_eq!((q.phone.source.as_str(), q.retyped.as_deref()), ("직접", Some("7654321")));
}

/// 붙인 폰의 박스가 자가유통이면: 통신사를 저절로 채운 폰만 자급제가 돼요(글로 채운 위 칸의 통신사 `guess`도 저절로 채운 것이에요, PA-통신사).
#[test]
fn self_distributed_box_wins_only_over_auto_filled_carriers() {
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    let by = [None, Some("supplier"), Some("model"), Some("guess"), Some("text"), Some("hand")];
    let number = |i: usize| format!("000000{}", i + 1);
    for (i, who) in by.iter().enumerate() {
        d.phones.push(DraftPhone {
            phone: serde_json::from_value(json!({"brand":"갤럭시","number":number(i),"source":"붙임"})).unwrap(),
            carrier: if who.is_some() { "KT" } else { "unknown" }.into(),
            carrier_by: who.map(str::to_string),
            ..DraftPhone::default()
        });
    }
    let boxes = (0..by.len()).map(|i| {
        let mut p = galaxy(&number(i));
        p["self_dist"] = json!(true);
        p
    });
    d.attach(&scan(boxes.collect()), &carriers());
    let now: Vec<_> = d.phones.iter().map(|p| p.carrier.as_str()).collect();
    assert_eq!(now, ["자급제", "자급제", "자급제", "자급제", "KT", "KT"]);
}

/// 통신사를 누가 정했는지(PA-통신사)도 폰에 남아요: 1/3에서 사람이 골랐으면 그 라운드의 폰도 사람이 고른 것이고, 상자가 자급제면 상자가 정한 것이에요.
#[test]
fn attached_phones_remember_who_picked_the_carrier() {
    let mut own = galaxy("0000002");
    own["self_dist"] = json!(true);
    let mut d = Draft::new("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11".into(), T0);
    d.begin_scan("unknown");
    d.attach(&scan(vec![galaxy("0000001")]), &carriers());
    d.carrier_by = Some("hand".into());
    d.begin_scan("KT");
    d.attach(&scan(vec![own, galaxy("0000003")]), &carriers());
    let by: Vec<_> = d.phones.iter().map(|p| (p.carrier.as_str(), p.carrier_by.as_deref())).collect();
    assert_eq!(by, [("unknown", None), ("자급제", Some("label")), ("KT", Some("hand"))]);
}

/// 새 칸이 있는 초안은 저장했다 읽어도 그대로고(앱이 꺼졌다 켜져도), 새 칸이 없는 예전 초안도 읽혀요.
#[test]
fn pasted_draft_survives_a_restart() {
    let t = TempDir::new();
    let c = core(t.path());
    let mut d = c.draft_new();
    let phone = json!({"brand":"갤럭시","number":"1234567","source":"붙임","pasted":{"name_text":"SM-S942N_256G","note":null,"doubts":["money"]}});
    d.phones.push(DraftPhone {
        phone: serde_json::from_value(phone).unwrap(),
        carrier: "KT".into(),
        carrier_by: Some("text".into()),
        ..DraftPhone::default()
    });
    (d.declared_count, d.count_auto, d.carrier_by) = (Some(1), true, Some("hand".into()));
    c.draft_save(&d).unwrap();
    drop(c);
    let back = core(t.path()).draft().unwrap();
    assert_eq!(serde_json::to_value(&back).unwrap(), serde_json::to_value(&d).unwrap());
    assert_eq!((back.count_auto, back.phones[0].phone.pasted.as_ref().unwrap().doubts.clone()), (true, vec!["money".to_string()]));
    // 찍은 폰의 저장 모양은 예전 그대로예요(새 칸을 적지 않아요).
    assert!(serde_json::to_value(ScanPhone::default()).unwrap().get("pasted").is_none());
    let old: Draft = serde_json::from_value(json!({"batch_id":"x","phones":[{"phone":galaxy("0000001"),"carrier":"SKT"}]})).unwrap();
    assert_eq!((old.count_auto, old.carrier_by, old.phones[0].carrier_by.clone()), (false, None, None));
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
    d.phones[0].shown = Some(AppModel { model: "갤럭시 A17 고친 이름".into(), colour: "블랙".into(), capacity: "128GB".into(), from: None });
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
