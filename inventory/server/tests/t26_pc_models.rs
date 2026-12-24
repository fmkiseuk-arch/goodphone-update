//! PC 모델 표 시험(약속 2-7, 2-12): 찾기, 모델명 만들기·고치기와 기록, 출고가 채우기는 원가 대기이고 출고가
//! 거래처인 재고 폰에만, 색상 더하기, 여러 줄 붙여넣기의 미리 보기와 넣기. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::pc::models::parse_import;
use goodphone_server::testkit::{seed, Http, TestServer};
use serde_json::{json, Value};

fn count(ts: &TestServer, q: &str) -> i64 {
    ts.read(|c| c.query_row(q, [], |r| r.get(0)).unwrap())
}

fn name_id(ts: &TestServer, model_name: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT model_name_id FROM model_names WHERE model_name = ?1",
            [model_name],
            |r| r.get(0),
        )
        .unwrap()
    })
}

/// 주소에 넣을 글: 영어·숫자 밖의 바이트는 모두 `%XX`로 바꿔요.
fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn datas(ts: &TestServer, kind: &str) -> Vec<Value> {
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT data FROM events WHERE kind = ?1 ORDER BY event_id")
            .unwrap();
        st.query_map([kind], |r| r.get::<_, String>(0))
            .unwrap()
            .map(|r| serde_json::from_str(&r.unwrap()).unwrap())
            .collect()
    })
}

fn names(v: &Value) -> Vec<String> {
    v["model_names"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["model_name"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn model_table_search() {
    let ts = TestServer::start();
    let grey = seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let black = seed::model(
        &ts,
        "SM-A175N_128G",
        "블랙",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let white = seed::model(&ts, "UIP17-256-NP", "화이트", Some("256GB"), None);
    let h = ts.pc_office("박시험");
    let v = h.get("/pc/api/models").json();
    assert_eq!(names(&v), ["SM-A175N_128G", "UIP17-256-NP"]);
    let first = &v["model_names"][0];
    assert_eq!(
        *first,
        json!({"model_name_id": name_id(&ts, "SM-A175N_128G"), "model_name": "SM-A175N_128G",
               "pet_name": "갤럭시 A17", "capacity": "128GB", "kind": "휴대폰", "release_price": null,
               "colours": [{"model_id": grey, "colour": "그레이"}, {"model_id": black, "colour": "블랙"}]})
    );
    assert_eq!(
        v["model_names"][1]["colours"],
        json!([{"model_id": white, "colour": "화이트"}])
    );
    assert_eq!(
        names(&h.get("/pc/api/models?q=a175n").json()),
        ["SM-A175N_128G"]
    );
    assert_eq!(
        names(&h.get("/pc/api/models?q=%20%20").json()),
        ["SM-A175N_128G", "UIP17-256-NP"]
    );
    let v = h.get(&format!("/pc/api/models?q={}", enc("화이트"))).json();
    assert_eq!(names(&v), ["UIP17-256-NP"]);
    let v = h.get(&format!("/pc/api/models?q={}", enc("블랙"))).json();
    assert_eq!(v["model_names"][0]["colours"].as_array().unwrap().len(), 2);
    let v = h.get(&format!("/pc/api/models?q={}", enc("갤럭시"))).json();
    assert_eq!(names(&v), ["SM-A175N_128G"]);
    for q in ["%", "\\"] {
        let v = h.get(&format!("/pc/api/models?q={}", enc(q))).json();
        assert_eq!(v["model_names"], json!([]), "{q}");
    }
    // `_`도 글자 그대로예요(아무 한 글자가 아니에요): 밑줄이 든 모델명만 맞아요.
    let v = h.get(&format!("/pc/api/models?q={}", enc("_"))).json();
    assert_eq!(names(&v), ["SM-A175N_128G"]);
}

#[test]
fn model_search_words() {
    let ts = TestServer::start();
    seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::model(
        &ts,
        "SM-A175N_128G",
        "블랙",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::model(&ts, "UIP17-256-NP", "화이트", Some("256GB"), None);
    let h = ts.pc_office("박시험");
    let find = |q: &str| names(&h.get(&format!("/pc/api/models?q={}", enc(q))).json());
    // 빈칸으로 나눈 낱말이 모두 모델명·펫네임·용량·색상 어딘가에 들어 있어야 해요.
    assert_eq!(find("갤럭시 블랙"), ["SM-A175N_128G"]);
    assert_eq!(find("a17 128"), ["SM-A175N_128G"]);
    assert!(find("갤럭시 화이트").is_empty());
    assert_eq!(find("uip17  화이트"), ["UIP17-256-NP"]);
    assert_eq!(find("256gb"), ["UIP17-256-NP"]);
    // 잘못 붙인 아주 긴 글은 없는 이름이에요
    let long = h.get(&format!("/pc/api/models?q={}", "a".repeat(60_000)));
    assert_eq!((long.status, &long.json()["model_names"]), (200, &json!([])));
}

#[test]
fn model_name_create_and_patch() {
    let ts = TestServer::start();
    let h = ts.pc_office("박시험");
    let r = h.post(
        "/pc/api/model-names",
        &json!({"model_name": " SM-A366N_128G ", "kind": "휴대폰"}),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    let id = v["model_name_id"].as_i64().unwrap();
    assert_eq!(
        v,
        json!({"model_name_id": id, "model_name": "SM-A366N_128G", "pet_name": null,
               "capacity": null, "kind": "휴대폰", "release_price": null, "colours": []})
    );
    assert_eq!(datas(&ts, "settings_changed").len(), 1);
    assert_eq!(datas(&ts, "settings_changed")[0]["what"], "model_name");
    assert!(datas(&ts, "price_set").is_empty());
    let r = h.post(
        "/pc/api/model-names",
        &json!({"model_name": "SM-A366N_128G", "kind": "휴대폰"}),
    );
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "duplicate");
    assert_eq!(r.json()["error"]["field"], "model_name");
    let r = h.post(
        "/pc/api/model-names",
        &json!({"model_name": "SM-A000N", "kind": " "}),
    );
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "kind");
    let r = h.post(
        "/pc/api/model-names",
        &json!({"model_name": "SM-A001N", "kind": "휴대폰", "pet_name": "갤럭시 A0",
                "capacity": "64GB", "release_price": 199000}),
    );
    let v = r.json();
    assert_eq!(v["release_price"], 199000);
    assert_eq!(v["cost_wait_fill"], 0);
    assert_eq!(
        datas(&ts, "price_set"),
        vec![json!({"model_name_id": v["model_name_id"], "before": null, "after": 199000})]
    );
    let r = h.post(
        "/pc/api/model-names",
        &json!({"model_name": "SM-A002N", "kind": "휴대폰", "release_price": -1}),
    );
    assert_eq!(r.json()["error"]["field"], "release_price");

    let path = format!("/pc/api/model-names/{id}");
    let v = h.patch(&path, &json!({"release_price": 319000})).json();
    assert_eq!(v["release_price"], 319000);
    assert_eq!(v["cost_wait_fill"], 0);
    assert_eq!(
        datas(&ts, "price_set")[1],
        json!({"model_name_id": id, "before": null, "after": 319000})
    );
    let v = h.patch(&path, &json!({"pet_name": "갤럭시 A36"})).json();
    assert_eq!(v["pet_name"], "갤럭시 A36");
    assert!(v.get("cost_wait_fill").is_none());
    let changes = datas(&ts, "settings_changed").len();
    let v = h.patch(&path, &json!({"pet_name": null})).json();
    assert_eq!(v["pet_name"], Value::Null);
    let last = datas(&ts, "settings_changed").pop().unwrap();
    assert_eq!(datas(&ts, "settings_changed").len(), changes + 1);
    assert_eq!(
        last,
        json!({"what": "model_name", "id": id, "field": "pet_name", "before": "갤럭시 A36",
               "after": null})
    );
    h.patch(&path, &json!({"pet_name": null}));
    assert_eq!(datas(&ts, "settings_changed").len(), changes + 1);
    let r = h.patch(&path, &json!({"model_name": null}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "model_name");
    let r = h.patch(&path, &json!({"model_name": "SM-A001N"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "duplicate");
    let r = h.patch(&path, &json!({"colour": "블랙"}));
    assert_eq!(r.json()["error"]["field"], "colour");
    let v = h
        .patch(
            &path,
            &json!({"model_name": "SM-A366N_256G", "capacity": "256GB"}),
        )
        .json();
    assert_eq!(v["model_name"], "SM-A366N_256G");
    assert_eq!(v["capacity"], "256GB");
    assert_eq!(datas(&ts, "settings_changed").len(), changes + 3);
    assert_eq!(
        h.patch("/pc/api/model-names/999999999", &json!({})).status,
        404
    );
}

#[test]
fn fill_cost_only_fills_cost_wait_of_release_price_suppliers() {
    let ts = TestServer::start();
    let m = seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let id = name_id(&ts, "SM-A175N_128G");
    let wait = seed::supplier(&ts, "원가대기거래처", None);
    ts.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET cost_rule = 'cost_wait' WHERE supplier_id = ?1",
            [wait],
        )
    })
    .unwrap();
    let release = seed::supplier_id(&ts, "시험거래처");
    let mut batches = Vec::new();
    for (number, supplier) in [
        ("0000001", release),
        ("0000002", release),
        ("0000003", wait),
        ("0000004", release),
    ] {
        let b = seed::batch(
            &ts,
            "창동",
            "stock",
            &[("samsung", number, Some(m))],
            "2026-12-04",
        );
        batches.push((b, supplier));
    }
    let t = seed::test_batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000005", Some(m))],
        "2026-12-04",
    );
    batches.push((t, release));
    ts.write(|tx| {
        for (b, s) in &batches {
            tx.execute(
                "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
                rusqlite::params![b, s],
            )?;
        }
        tx.execute("UPDATE units SET cost = 5000 WHERE number = '0000004'", [])
    })
    .unwrap();
    let h = ts.pc_office("박시험");
    let fill = format!("/pc/api/model-names/{id}/fill-cost");
    let r = h.post(&fill, &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    let v = h
        .patch(
            &format!("/pc/api/model-names/{id}"),
            &json!({"release_price": 319000}),
        )
        .json();
    assert_eq!(v["cost_wait_fill"], 2);
    let r = h.post(&fill, &json!({}));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({"updated": 2}));
    let costs: Vec<(String, Option<i64>, i64)> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT number, cost, cost_auto FROM units ORDER BY number")
            .unwrap();
        st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    assert_eq!(
        costs,
        vec![
            ("0000001".to_string(), Some(319_000), 1),
            ("0000002".to_string(), Some(319_000), 1),
            ("0000003".to_string(), None, 0),
            ("0000004".to_string(), Some(5000), 0),
            ("0000005".to_string(), None, 0),
        ]
    );
    assert_eq!(
        datas(&ts, "cost_set"),
        vec![
            json!({"before": null, "after": 319000, "auto": true}),
            json!({"before": null, "after": 319000, "auto": true}),
        ]
    );
    assert_eq!(h.post(&fill, &json!({})).json(), json!({"updated": 0}));
    assert_eq!(
        h.post("/pc/api/model-names/999999999/fill-cost", &json!({}))
            .status,
        404
    );
}

#[test]
fn add_colour() {
    let ts = TestServer::start();
    seed::model(&ts, "SM-A175N_128G", "그레이", Some("128GB"), None);
    let id = name_id(&ts, "SM-A175N_128G");
    let h = ts.pc_office("박시험");
    let r = h.post(
        "/pc/api/models",
        &json!({"model_name_id": id, "colour": " 블루 "}),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(
        v,
        json!({"model_id": v["model_id"], "model_name_id": id, "colour": "블루"})
    );
    assert!(v["model_id"].is_i64());
    let last = datas(&ts, "settings_changed").pop().unwrap();
    assert_eq!(last["what"], "model");
    let r = h.post(
        "/pc/api/models",
        &json!({"model_name_id": id, "colour": "블루"}),
    );
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "duplicate");
    assert_eq!(r.json()["error"]["field"], "colour");
    let r = h.post(
        "/pc/api/models",
        &json!({"model_name_id": 999_999_999, "colour": "블루"}),
    );
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "model_name_id");
    let r = h.post(
        "/pc/api/models",
        &json!({"model_name_id": id, "colour": ""}),
    );
    assert_eq!(r.json()["error"]["field"], "colour");
}

/// 점검 CRITIC-1: 잘못 적은 색상을 고쳐요(`PATCH /pc/api/models/{model_id}` `{colour}`). 그 모델이 붙은 폰에도
/// 고친 글이 보이고, 같은 모델명에 이미 있는 색상이면 409예요.
#[test]
fn rename_colour() {
    let ts = TestServer::start();
    let grey = seed::model(&ts, "SM-A175N_128G", "그래이", Some("128GB"), None);
    let black = seed::model(&ts, "SM-A175N_128G", "블랙", Some("128GB"), None);
    let other = seed::model(&ts, "UIP17-256-NP", "그레이", Some("256GB"), None);
    let id = name_id(&ts, "SM-A175N_128G");
    let batch = seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", Some(grey))],
        "2026-12-04",
    );
    let h = ts.pc_office("박시험");
    let path = format!("/pc/api/models/{grey}");
    let changes = datas(&ts, "settings_changed").len();
    // 다른 모델명에 같은 색상이 있어도 돼요.
    let r = h.patch(&path, &json!({"colour": " 그레이 "}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        r.json(),
        json!({"model_id": grey, "model_name_id": id, "colour": "그레이"})
    );
    assert_eq!(datas(&ts, "settings_changed").len(), changes + 1);
    assert_eq!(
        datas(&ts, "settings_changed").pop().unwrap(),
        json!({"what": "model", "id": grey, "field": "colour", "before": "그래이",
               "after": "그레이"})
    );
    // 모델 표와 그 모델이 붙은 폰에 고친 색상이 보여요(모델 번호는 그대로).
    let v = h.get("/pc/api/models?q=a175n").json();
    assert_eq!(
        v["model_names"][0]["colours"],
        json!([{"model_id": grey, "colour": "그레이"}, {"model_id": black, "colour": "블랙"}])
    );
    let v = h.get(&format!("/pc/api/batches/{batch}")).json();
    assert_eq!(v["units"][0]["model"]["model_id"], grey);
    assert_eq!(v["units"][0]["model"]["colour"], "그레이");
    // 같은 글로 다시 보내면 그대로이고 기록도 늘지 않아요.
    let r = h.patch(&path, &json!({"colour": "그레이"}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(datas(&ts, "settings_changed").len(), changes + 1);
    // 같은 모델명에 이미 있는 색상으로는 못 고쳐요.
    let r = h.patch(&path, &json!({"colour": "블랙"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "duplicate");
    assert_eq!(r.json()["error"]["field"], "colour");
    for bad in [json!({"colour": ""}), json!({"colour": null}), json!({})] {
        let r = h.patch(&path, &bad);
        assert_eq!(r.status, 400, "{bad}");
        assert_eq!(r.json()["error"]["field"], "colour", "{bad}");
    }
    let r = h.patch(&path, &json!({"colour": "그레이", "model_name": "SM-X"}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "model_name");
    assert_eq!(
        h.patch("/pc/api/models/999999999", &json!({"colour": "블루"}))
            .status,
        404
    );
    // 다른 모델명의 색상은 건드리지 않았어요.
    let colour: String = ts.read(|c| {
        c.query_row(
            "SELECT colour FROM models WHERE model_id = ?1",
            [other],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(colour, "그레이");
    assert_eq!(datas(&ts, "settings_changed").len(), changes + 1);
}

const IMPORT: &str = "모델명 | 펫네임 | 색상 | 출고가\r\n\
SM-S948N_256G | 갤럭시 S26 | 코발트 바이올렛 | 1,200,000원\r\n\
\r\n\
SM-A175N_128G | | 화이트 |\r\n\
SM-A175N_128G | 갤럭시 A17 | | 299000\r\n\
SM-A175N_128G | 갤럭시 A17 | 그레이 | 299000\r\n\
UIP17-256-NP | | | 12만";

fn import(h: &Http, text: &str, apply: bool) -> goodphone_server::testkit::Resp {
    h.post(
        "/pc/api/models/import",
        &json!({"text": text, "apply": apply}),
    )
}

#[test]
fn import_preview_and_apply() {
    let ts = TestServer::start();
    seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    ts.write(|tx| {
        tx.execute(
            "UPDATE model_names SET release_price = 319000 WHERE model_name = 'SM-A175N_128G'",
            [],
        )
    })
    .unwrap();
    let h = ts.pc_office("박시험");
    let want = json!({"applied": false, "add_names": 1, "add_colours": 2, "change": 1, "same": 1,
                      "bad": [{"line": 7, "why": "출고가가 숫자가 아니에요"}]});
    let r = import(&h, IMPORT, false);
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), want);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM model_names"), 1);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM models"), 1);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM events"), 0);

    let r = import(&h, IMPORT, true);
    assert_eq!(r.status, 200);
    let mut applied = want.clone();
    applied["applied"] = json!(true);
    assert_eq!(r.json(), applied);
    let (kind, capacity, pet, price): (String, Option<String>, Option<String>, Option<i64>) = ts
        .read(|c| {
            c.query_row(
                "SELECT kind, capacity, pet_name, release_price FROM model_names
                 WHERE model_name = 'SM-S948N_256G'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
        });
    assert_eq!(kind, "휴대폰");
    assert_eq!(capacity, None);
    assert_eq!(pet.as_deref(), Some("갤럭시 S26"));
    assert_eq!(price, Some(1_200_000));
    let (capacity, price): (Option<String>, Option<i64>) = ts.read(|c| {
        c.query_row(
            "SELECT capacity, release_price FROM model_names WHERE model_name = 'SM-A175N_128G'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(capacity.as_deref(), Some("128GB"));
    assert_eq!(price, Some(299_000));
    let colours: Vec<String> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT colour FROM models ORDER BY colour")
            .unwrap();
        st.query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    assert_eq!(colours, ["그레이", "코발트 바이올렛", "화이트"]);
    let prices = datas(&ts, "price_set");
    assert_eq!(prices.len(), 2);
    assert!(
        prices.contains(&json!({"model_name_id": name_id(&ts, "SM-A175N_128G"),
                                     "before": 319000, "after": 299000}))
    );
    assert!(
        prices.contains(&json!({"model_name_id": name_id(&ts, "SM-S948N_256G"),
                                     "before": null, "after": 1200000}))
    );
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM units WHERE cost IS NOT NULL"),
        0
    );
    let again = import(&h, IMPORT, false).json();
    assert_eq!(again["add_names"], 0);
    assert_eq!(again["add_colours"], 0);
    assert_eq!(again["change"], 0);
    assert_eq!(again["same"], 4);

    let long: String = (0..501).map(|i| format!("SM-T{i:04} | | |\n")).collect();
    let r = import(&h, &long, false);
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "text");
    let ok: String = (0..500).map(|i| format!("SM-T{i:04} | | |\n\n")).collect();
    assert_eq!(import(&h, &ok, false).json()["add_names"], 500);
    let r = h.post("/pc/api/models/import", &json!({"text": 5}));
    assert_eq!(r.json()["error"]["field"], "text");

    ts.state.mode.set_moving(true);
    assert_eq!(import(&h, IMPORT, false).status, 200);
    let r = import(&h, IMPORT, true);
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "moving");
    ts.state.mode.set_moving(false);
}

#[test]
fn import_line_rules() {
    let text = [
        "a | b | c | 1 | 2",
        " | 펫 | 색 | 1",
        &format!("{} | | |", "M".repeat(61)),
        &format!("M1 | {} | |", "가".repeat(61)),
        &format!("M2 | | {} |", "가".repeat(61)),
        "M3 | | | 100000001",
        "M4 | | | 99999999999999999999999",
        "M5 | | | 1 000 원",
        "M6",
        "모델명 | 펫네임 | 색상 | 출고가",
    ]
    .join("\n");
    let (lines, bad) = parse_import(&text).unwrap();
    assert_eq!(
        bad,
        vec![
            json!({"line": 1, "why": "칸이 너무 많아요"}),
            json!({"line": 2, "why": "모델명이 없어요"}),
            json!({"line": 3, "why": "모델명이 너무 길어요"}),
            json!({"line": 4, "why": "펫네임이나 색상이 너무 길어요"}),
            json!({"line": 5, "why": "펫네임이나 색상이 너무 길어요"}),
            json!({"line": 6, "why": "출고가가 너무 커요"}),
            json!({"line": 7, "why": "출고가가 너무 커요"}),
        ]
    );
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].line, 8);
    assert_eq!(lines[0].model_name, "M5");
    assert_eq!(lines[0].price, Some(1000));
    assert_eq!(lines[1].line, 9);
    assert_eq!(lines[1].model_name, "M6");
    assert_eq!(lines[1].pet_name, None);
    assert_eq!(lines[1].colour, None);
    assert_eq!(lines[1].price, None);
}

/// 엑셀에서 복사한 줄은 칸이 탭으로 나뉘어요. 탭이 든 줄은 탭으로 나누고, 제어 글자가 든 칸은 그 줄을 `bad`로 보내요.
#[test]
fn import_tab_separated_excel_rows() {
    let ts = TestServer::start();
    let h = ts.pc_office("박시험");
    let text = [
        "모델명\t펫네임\t색상\t출고가",
        "Galaxy S25\tS25\t블랙\t1,200,000",
        "SM-T0001\t\u{7}\t\t1",
        "SM-T0002 | 펫\u{7} | |",
    ]
    .join("\r\n");
    let r = import(&h, &text, true);
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["add_names"], 1);
    assert_eq!(v["add_colours"], 1);
    assert_eq!(
        v["bad"],
        json!([{"line": 3, "why": "제어 글자가 있어요"},
               {"line": 4, "why": "제어 글자가 있어요"}])
    );
    let (pet, price): (Option<String>, Option<i64>) = ts.read(|c| {
        c.query_row(
            "SELECT pet_name, release_price FROM model_names WHERE model_name = 'Galaxy S25'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(pet.as_deref(), Some("S25"));
    assert_eq!(price, Some(1_200_000));
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM models WHERE colour = '블랙'"),
        1
    );
}

/// 엑셀 돈 칸은 앞에 `₩`(또는 전각 `￦`)가 붙어 와요. 빼고 읽어요.
#[test]
fn import_price_with_won_sign() {
    let text = ["M7\t\t\t₩1,200,000", "M8 | | | ￦ 299,000원"].join("\n");
    let (lines, bad) = parse_import(&text).unwrap();
    assert_eq!(bad, Vec::<Value>::new());
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].price, Some(1_200_000));
    assert_eq!(lines[1].price, Some(299_000));
}
