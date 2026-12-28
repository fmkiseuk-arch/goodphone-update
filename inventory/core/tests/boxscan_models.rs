//! 찍는 화면(코틀린)이 건네는 결과의 모양을 받는 쪽(러스트 플러그인 모델)이 읽을 수 있는지 봐요.
//! 플러그인 모듈은 타우리에 묶여 있어 이 컴퓨터에서 시험을 돌릴 수 없어서, 모델 파일만 여기로 가져와 시험해요.
//! 번호는 모두 가짜예요(공개 저장소).
#[allow(dead_code, unused_imports)]
#[path = "../../app/plugins/boxscan/src/models.rs"]
mod models;

use models::*;
use serde_json::json;

fn device() -> serde_json::Value {
    json!({ "model": "SM-T", "sdk": 34 })
}

/// 찍는 화면이 [완료]·임시 저장 때 쓰는 모양(LiveScanActivity.resultJson)
fn live(numbers: &[&str]) -> serde_json::Value {
    let phones: Vec<_> = numbers
        .iter()
        .map(|n| json!({ "brand": "갤럭시", "number": n, "source": "자동", "original": null, "raw": format!("SMA175AA{n}X"), "photo": null }))
        .collect();
    json!({
        "duration_ms": 42000, "scans_dir": "/data/scans", "device": device(),
        "reads": [{ "raw": "SMA175AA1234567X", "format": "CODE_128", "bbox": [1.0, 2.0, 3.0, 4.0], "t_ms": 1200 }],
        "phones": phones, "photos": ["/data/scans/photo-1.jpg"],
    })
}

/// 사진에서 읽기 화면이 쓰는 모양(PhotoImportActivity.finishWithResult)
fn imported() -> serde_json::Value {
    json!({
        "duration_ms": 900, "scans_dir": "/data/scans", "device": device(),
        "photos": [
            { "path": "/data/scans/import-1.jpg", "found": 1, "width": 3000, "height": 4000, "decode_ms": 800, "steps": ["그대로"], "skew": 0.5,
              "reads": [{ "raw": "SMA175AA1234567X", "format": "CODE_128", "bbox": [1.0, 2.0, 3.0, 4.0] }] },
            { "path": "", "failed": true, "found": 0, "width": 0, "height": 0, "decode_ms": 0, "steps": [], "skew": 0.0, "reads": [] },
        ],
        "phones": [{ "brand": "갤럭시", "number": "1234567", "source": "사진", "original": null, "raw": "SMA175AA1234567X", "photo": "/data/scans/marked-import-1.jpg" }],
    })
}

#[test]
fn the_shapes_the_scan_screens_write_are_readable() {
    let mut draft = live(&["1234567", "7654321"]);
    draft["draft"] = json!(true);
    draft["ack"] = json!("result-live-1.json");
    let scan: LiveScan = serde_json::from_value(draft).unwrap();
    assert_eq!(scan.phones.len(), 2);
    assert_eq!(scan.reads[0].t_ms, Some(1200));
    assert!(scan.draft);
    assert_eq!(scan.ack.as_deref(), Some("result-live-1.json"));
    let done: LiveScan = serde_json::from_value(live(&["1234567"])).unwrap();
    assert!(!done.draft && done.ack.is_none());

    let import: PhotoImport = serde_json::from_value(imported()).unwrap();
    assert_eq!(import.photos.len(), 2);
    assert!(import.photos[1].failed);
    assert_eq!(import.phones[0].photo.as_deref(), Some("/data/scans/marked-import-1.jpg"));

    // 취소했을 때의 빈 결과(ScanJson.emptyLive / emptyImport)
    let empty: LiveScan = serde_json::from_value(json!({ "duration_ms": 0, "scans_dir": "/data/scans", "device": device(), "reads": [] })).unwrap();
    assert!(empty.phones.is_empty());
    let none: PhotoImport = serde_json::from_value(json!({ "duration_ms": 0, "scans_dir": "/data/scans", "device": device(), "photos": [], "phones": [] })).unwrap();
    assert!(none.photos.is_empty());
}

// 결과를 받는 쪽은 너그러워야 해요: 칸 하나가 빠졌다고(저장 공간이 없어 확인용 자료를 뺀 결과, 예전 판이 적어 둔 결과)
// 목록 전체를 못 받으면 찍은 폰을 잃어요.
#[test]
fn a_result_with_parts_missing_still_gives_its_phones() {
    let bare: LiveScan = serde_json::from_value(json!({ "phones": [{ "brand": "갤럭시", "number": "1234567", "source": "자동" }] })).unwrap();
    assert_eq!(bare.phones[0].number, "1234567");
    assert_eq!(bare.duration_ms, 0);
    assert!(bare.reads.is_empty() && bare.device.model.is_empty());
    let slim: PhotoImport = serde_json::from_value(json!({
        "photos": [{ "path": "/data/scans/import-1.jpg", "found": 2 }],
        "phones": [{ "number": "1234567" }],
    }))
    .unwrap();
    assert_eq!(slim.photos[0].found, 2);
    assert!(slim.photos[0].reads.is_empty());
    assert_eq!(slim.phones[0].number, "1234567");
}

// 앱이 켜질 때 받는 "못 받은 결과"는 찍기와 사진 읽기 두 가지예요. 한쪽이 읽을 수 없는 모양이어도 다른 쪽은 보여 줘야 해요
// (통째로 실패하면 멀쩡한 목록이 켤 때마다 숨겨져요). 못 읽은 것이 있었다는 것은 알려 줘요.
#[test]
fn one_unreadable_part_never_hides_the_other() {
    let both = Pending::from_reply(&json!({ "live": live(&["1234567"]), "import": imported() }));
    assert!(both.live.is_some() && both.import.is_some());
    assert_eq!(both.unreadable, 0);

    let nothing = Pending::from_reply(&json!({ "live": null, "import": null }));
    assert!(nothing.live.is_none() && nothing.import.is_none());
    assert_eq!(nothing.unreadable, 0);
    assert_eq!(Pending::from_reply(&json!({})).unreadable, 0);
    assert_eq!(Pending::from_reply(&json!("엉뚱한 답")).unreadable, 0);

    // 사진 읽기 쪽이 엉뚱한 모양(다음 판에서 모양이 바뀐 경우 등)
    let odd = Pending::from_reply(&json!({ "live": live(&["1234567", "7654321"]), "import": { "photos": "사진이 아님" } }));
    assert_eq!(odd.live.unwrap().phones.len(), 2);
    assert!(odd.import.is_none());
    assert_eq!(odd.unreadable, 1);
    let other = Pending::from_reply(&json!({ "live": { "phones": 7 }, "import": imported() }));
    assert!(other.live.is_none());
    assert_eq!(other.import.unwrap().phones.len(), 1);
    assert_eq!(other.unreadable, 1);
}

// 코틀린이 "있었는데 읽지 못한 결과"의 수를 같이 알려 주면(깨진 파일을 옆으로 치웠을 때) 러스트가 못 읽은 수와 더해요.
// 찍는 화면이 닫혔는데 적어 둔 목록을 읽지 못한 빈 결과의 표시(unreadable), 확인용 자료를 뺀 결과의 표시(slim)도 받아요.
#[test]
fn what_kotlin_could_not_read_is_counted_too() {
    let reply = Pending::from_reply(&json!({ "live": live(&["1234567"]), "import": { "photos": "사진이 아님" }, "unreadable": 2 }));
    assert_eq!(reply.unreadable, 3);
    assert_eq!(reply.live.unwrap().phones.len(), 1);
    assert_eq!(Pending::from_reply(&json!({ "live": null, "import": null, "unreadable": 1 })).unreadable, 1);
    assert_eq!(Pending::from_reply(&json!({ "unreadable": "엉뚱한 값" })).unreadable, 0);

    let lost: LiveScan = serde_json::from_value(json!({ "duration_ms": 0, "scans_dir": "/data/scans", "device": device(), "reads": [], "unreadable": 1 })).unwrap();
    assert_eq!(lost.unreadable, 1);
    assert!(lost.phones.is_empty());

    let mut slim = live(&["1234567"]);
    slim["slim"] = json!(true);
    slim["reads"] = json!([]);
    let scan: LiveScan = serde_json::from_value(slim).unwrap();
    assert!(scan.slim && scan.reads.is_empty());
    assert_eq!(scan.phones.len(), 1);
    let import: PhotoImport = serde_json::from_value(json!({ "photos": [], "phones": [], "slim": true })).unwrap();
    assert!(import.slim);
    let normal: LiveScan = serde_json::from_value(live(&["1234567"])).unwrap();
    assert!(!normal.slim && normal.unreadable == 0);
    // 파일 없이 들고 있는 목록의 이름표도 그대로 오가요
    let mut held = live(&["1234567"]);
    held["ack"] = json!("held-3");
    assert_eq!(serde_json::from_value::<LiveScan>(held).unwrap().ack.as_deref(), Some("held-3"));
}

/// 모델 이름표 명령의 답(BoxScanPlugin.bookReply). 칸이 빠져도 읽혀요(앞 판 코틀린, 앞으로 더할 칸).
#[test]
fn models_reply_reads_with_defaults() {
    let full: Models = serde_json::from_value(json!({
        "entries": [
            { "key": "8806097679431", "model": "갤럭시 A17", "colour": "그레이", "capacity": "128GB" },
            { "key": "SMS942EV", "model": "갤럭시 S25", "colour": "", "capacity": "" }
        ],
        "bad": true, "locked": false, "text": "# 머리줄\n",
        "added": 1, "changed": 2, "same": 3, "skipped": 4, "conflicts": 5
    }))
    .unwrap();
    assert_eq!(full.entries.len(), 2);
    assert_eq!(full.entries[0], ModelEntry { key: "8806097679431".into(), model: "갤럭시 A17".into(), colour: "그레이".into(), capacity: "128GB".into() });
    assert!(full.bad && !full.locked);
    assert_eq!((full.added, full.changed, full.same, full.skipped, full.conflicts), (1, 2, 3, 4, 5));
    let thin: Models = serde_json::from_value(json!({ "entries": [{ "key": "SMS942EV", "model": "갤럭시 S25" }] })).unwrap();
    assert_eq!(thin.entries[0].colour, "");
    assert!(!thin.locked && thin.text.is_empty());
    assert_eq!(thin.conflicts, 0);
    // 요청은 코틀린 ModelArgs·ImportArgs와 같은 칸 이름으로 나가요
    let req = serde_json::to_value(ModelRequest { key: "SMA175AA".into(), model: "X".into(), colour: String::new(), capacity: "128GB".into() }).unwrap();
    assert_eq!(req, json!({ "key": "SMA175AA", "model": "X", "colour": "", "capacity": "128GB" }));
    let imp = serde_json::to_value(ImportModelsRequest { text: "SMA175AA | X".into(), replace: true }).unwrap();
    assert_eq!(imp, json!({ "text": "SMA175AA | X", "replace": true }));
}

// 0.0.13부터 폰마다 모델 열쇠(code·gtin·doubt)가 와요. 예전 결과에는 없어요: doubt가 비어 있으면(null) 화면이 예전 결과로 알아요.
#[test]
fn old_phone_json_without_keys_still_reads() {
    let scan: LiveScan = serde_json::from_value(live(&["1234567"])).unwrap();
    let p = &scan.phones[0];
    assert!(p.code.is_none() && p.gtin.is_none() && p.doubt.is_none());
    let back = serde_json::to_value(p).unwrap();
    assert!(back["doubt"].is_null() && back["code"].is_null() && back["gtin"].is_null());
}

#[test]
fn phone_keys_round_trip() {
    let mut scan = live(&["1234567"]);
    scan["phones"][0]["code"] = json!("SMA175AA");
    scan["phones"][0]["gtin"] = json!("8806097679431");
    scan["phones"][0]["doubt"] = json!(false);
    let scan: LiveScan = serde_json::from_value(scan).unwrap();
    let p = &scan.phones[0];
    assert_eq!(p.code.as_deref(), Some("SMA175AA"));
    assert_eq!(p.gtin.as_deref(), Some("8806097679431"));
    assert_eq!(p.doubt, Some(false));
    let back = serde_json::to_value(p).unwrap();
    assert_eq!(back["code"], json!("SMA175AA"));
    assert_eq!(back["gtin"], json!("8806097679431"));
    assert_eq!(back["doubt"], json!(false));
    // 사진에서 읽기 결과도 같은 칸이에요
    let mut import = imported();
    import["phones"][0]["gtin"] = json!(null);
    import["phones"][0]["doubt"] = json!(true);
    let import: PhotoImport = serde_json::from_value(import).unwrap();
    assert_eq!(import.phones[0].doubt, Some(true));
    assert!(import.phones[0].gtin.is_none());
}

// 0.0.14부터 폰마다 자기 라벨 이름(label)·같은 열쇠의 이름을 옮기지 않을 박스(label_doubt)·모델 코드가 색 하나를 정하는지(code_one_colour)가 오고,
// 맨 위에 열쇠별로 옮길 이름(label_keys)·라벨 글씨 보고서(labels)·글씨 읽기 상태(text)가 와요. 러스트가 모르는 칸은 화면(JS)까지 못 가요.
#[test]
fn label_fields_round_trip() {
    let mut scan = live(&["1234567", "7654321"]);
    scan["phones"][0]["label"] = json!({ "model": "갤럭시 A17", "colour": "그레이", "capacity": "128GB", "key": "SM-A175NZAA" });
    scan["phones"][0]["code_one_colour"] = json!(true);
    // 0.1.0: 모델 코드만으로 앱 표에서 낸 이름(⑥ 모델 코드). 코드가 없거나 표로 못 내면 null
    scan["phones"][0]["code_name"] = json!({ "model": "갤럭시 A17", "colour": "그레이", "capacity": "128GB" });
    scan["phones"][1]["code_name"] = json!(null);
    // 완성본: 네모 코드 앞 3자의 모델(⑦ 네모 코드). 모델만 알아요(색·용량은 빈칸). 없으면 null
    scan["phones"][0]["matrix_name"] = json!(null);
    scan["phones"][1]["matrix_name"] = json!({ "model": "갤럭시 Z 폴드8 울트라", "colour": "", "capacity": "" });
    scan["phones"][1]["label"] = json!(null);
    scan["phones"][1]["label_doubt"] = json!(true);
    scan["label_keys"] = json!({ "8806097679431": { "model": "갤럭시 A17", "colour": "그레이", "capacity": "128GB", "label_key": "SM-A175NZAA", "sources": ["1234567"] } });
    scan["labels"] = json!({ "1234567": { "reads": 3, "votes": { "SM-A175NZAA": 6 }, "doubts": 0, "settled": "SM-A175NZAA", "text": ["SM-A175NZAAKOC"] } });
    scan["text"] = json!({ "state": "READY", "reads": 12, "avg_ms": 140, "photo_reads": 1, "error": null });
    let parsed: LiveScan = serde_json::from_value(scan.clone()).unwrap();
    let label = parsed.phones[0].label.as_ref().unwrap();
    assert_eq!(label, &Label { model: "갤럭시 A17".into(), colour: "그레이".into(), capacity: "128GB".into(), key: Some("SM-A175NZAA".into()) });
    assert_eq!((parsed.phones[0].code_one_colour, parsed.phones[0].label_doubt), (Some(true), None));
    assert!(parsed.phones[1].label.is_none() && parsed.phones[1].label_doubt == Some(true));
    let back = serde_json::to_value(&parsed).unwrap();
    assert_eq!(back["phones"][0]["label"], scan["phones"][0]["label"]);
    assert!(back["phones"][1]["label"].is_null());
    assert_eq!(back["phones"][1]["label_doubt"], json!(true));
    assert_eq!(back["phones"][0]["code_name"], scan["phones"][0]["code_name"]);
    assert!(back["phones"][1]["code_name"].is_null());
    assert!(back["phones"][0]["matrix_name"].is_null());
    assert_eq!(back["phones"][1]["matrix_name"], scan["phones"][1]["matrix_name"]);
    assert_eq!(back["label_keys"], scan["label_keys"]);
    assert_eq!(back["labels"], scan["labels"]);
    assert_eq!(back["text"], scan["text"]);
    // 부품 번호를 못 읽은 아이폰 라벨은 열쇠가 없어요
    let mut no_key = live(&["1234567"]);
    no_key["phones"][0]["label"] = json!({ "model": "아이폰 17 Pro", "colour": "실버", "capacity": "256GB", "key": null });
    let parsed: LiveScan = serde_json::from_value(no_key).unwrap();
    assert!(parsed.phones[0].label.as_ref().unwrap().key.is_none());
    // 사진에서 읽기 결과도 같은 칸이에요
    let mut import = imported();
    import["phones"][0]["label"] = json!({ "model": "갤럭시 A17", "colour": "그레이", "capacity": "128GB", "key": "SM-A175NZAA" });
    import["label_keys"] = json!({});
    import["labels"] = json!({ "1234567": { "reads": 1 } });
    import["text"] = json!({ "state": "PREPARING", "reads": 0, "avg_ms": 0, "photo_reads": 0, "error": "인터넷 없음" });
    let parsed: PhotoImport = serde_json::from_value(import).unwrap();
    assert_eq!(parsed.phones[0].label.as_ref().unwrap().model, "갤럭시 A17");
    assert!(parsed.label_keys.as_ref().unwrap().is_empty());
    assert_eq!(parsed.text.as_ref().unwrap()["error"], json!("인터넷 없음"));
}

// 0.0.13까지의 결과(라벨 칸이 없어요)도 그대로 읽혀요: 라벨 이름 없음, 옮기기 막음 없음, 상태 없음.
#[test]
fn results_without_label_fields_still_read() {
    let old: LiveScan = serde_json::from_value(live(&["1234567"])).unwrap();
    let p = &old.phones[0];
    assert!(p.label.is_none() && p.label_doubt.is_none() && p.code_one_colour.is_none());
    assert!(old.label_keys.is_none() && old.labels.is_none() && old.text.is_none());
    let back = serde_json::to_value(&old).unwrap();
    assert!(back["phones"][0]["label"].is_null());
    // 예전 결과는 label_doubt·code_one_colour도 비어 있는 채로(null) 화면에 가요: 화면은 이 칸이 true/false인지로 0.0.14 결과를 알아요(최종 검토 U1)
    assert!(back["phones"][0]["label_doubt"].is_null() && back["phones"][0]["code_one_colour"].is_null());
    assert!(back["phones"][0]["code_name"].is_null());
    assert!(old.phones[0].matrix_name.is_none() && back["phones"][0]["matrix_name"].is_null());
    assert!(back["label_keys"].is_null() && back["text"].is_null());
    let old_import: PhotoImport = serde_json::from_value(imported()).unwrap();
    assert!(old_import.phones[0].label.is_none() && old_import.label_keys.is_none());
    // 저장 공간이 없어 덩치를 줄인 결과(slim)는 보고서가 비어 있어요
    let mut slim = live(&["1234567"]);
    slim["slim"] = json!(true);
    slim["labels"] = json!({});
    let slim: LiveScan = serde_json::from_value(slim).unwrap();
    assert_eq!(slim.labels, Some(json!({})));
    // 앞으로 라벨 칸에 무엇이 더해져도 읽혀요
    let mut more = live(&["1234567"]);
    more["phones"][0]["label"] = json!({ "model": "갤럭시 A17", "colour": "", "capacity": "128GB", "key": null, "새 칸": 1 });
    assert_eq!(serde_json::from_value::<LiveScan>(more).unwrap().phones[0].label.as_ref().unwrap().capacity, "128GB");
}

// 이름표 명령의 답에 라벨에서 배운 이름 수(learned)가 와요(첫 화면 "라벨에서 배운 이름 n개 [지우기]"). 앞 판 답에는 없어요(0).
#[test]
fn models_reply_carries_learned_count() {
    let reply: Models = serde_json::from_value(json!({ "entries": [], "learned": 3 })).unwrap();
    assert_eq!(reply.learned, 3);
    let old: Models = serde_json::from_value(json!({ "entries": [] })).unwrap();
    assert_eq!(old.learned, 0);
    assert_eq!(serde_json::to_value(&reply).unwrap()["learned"], json!(3));
}

// 1단계 앱(0.1.0)부터 폰마다 바코드 종류(format)와 자가유통 표시(self_dist)가 와요. 칸이 없는 옛 결과도 읽혀요.
#[test]
fn phone_format_and_self_dist_round_trip() {
    let p: Phone =
        serde_json::from_value(json!({"brand":"갤럭시","number":"1112223","format":"CODE_128","self_dist":true})).unwrap();
    assert_eq!(p.format.as_deref(), Some("CODE_128"));
    assert_eq!(p.self_dist, Some(true));
    let back = serde_json::to_value(&p).unwrap();
    assert_eq!(back["format"], json!("CODE_128"));
    assert_eq!(back["self_dist"], json!(true));
    let old: LiveScan = serde_json::from_value(live(&["1234567"])).unwrap();
    assert!(old.phones[0].format.is_none());
    assert!(old.phones[0].self_dist.is_none());
}
