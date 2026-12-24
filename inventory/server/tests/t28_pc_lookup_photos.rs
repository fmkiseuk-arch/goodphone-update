//! PC 번호 찾기·사진·미리 보기 시험(약속 2-7, 2-12, 설계 5-5·8장): 번호마다 그 번호의 폰 모두(최근 묶음부터)와
//! 모든 기록, 붙여 넣은 번호 맞추기와 한도, 큰 사진과 미리 보기(크기·메모리 한도, 깨진 파일). 사진은 모두
//! 시험 안에서 만든 무늬예요. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::db::settings;
use goodphone_server::events::{self, Actor, NewEvent};
use goodphone_server::ids::{self, sha256_hex};
use goodphone_server::pc::photos::thumb;
use goodphone_server::pc::view::{EVENT_SELECT, OBSERVED_EVENTS, UNIT_EVENTS};
use goodphone_server::photos::path_of;
use goodphone_server::testkit::{body, seed, Http, Resp, TestServer};
use rusqlite::params;
use serde_json::{json, Value};

const GTIN_A: &str = "8800000000015";
const GTIN_B: &str = "8800000000022";

/// 갤럭시 A17(출고가 319000) 그레이(바코드 A)와 블랙(바코드 B), 결제 목록 `여신`·`시험결제`.
fn world(ts: &TestServer) {
    let grey = seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let black = seed::model(
        ts,
        "SM-A175N_128G",
        "블랙",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::model_key(ts, "gtin", GTIN_A, grey);
    seed::model_key(ts, "gtin", GTIN_B, black);
    ts.write(|tx| {
        tx.execute(
            "UPDATE model_names SET release_price = 319000 WHERE model_name = 'SM-A175N_128G'",
            [],
        )?;
        settings::set_json(tx, "payment_methods", &json!(["여신", "시험결제"]))
    })
    .unwrap();
    ts.state.settings.reload_sync(&ts.state.db).unwrap();
}

fn g(number: &str, gtin: &str) -> Value {
    let mut unit = body::unit_auto(number);
    unit["gtin"] = json!(gtin);
    unit
}

fn unit_ids(ts: &TestServer, number: &str) -> Vec<i64> {
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT unit_id FROM units WHERE number = ?1 ORDER BY unit_id")
            .unwrap();
        st.query_map([number], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    })
}

fn lookup(h: &Http, numbers: Value) -> Resp {
    h.post("/pc/api/lookup", &json!({ "numbers": numbers }))
}

fn kinds(events: &Value) -> Vec<String> {
    events
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn lookup_gives_everything_newest_first() {
    let ts = TestServer::start();
    world(&ts);
    let a = ts.app_batch("김시험", "0420", vec![g("0000001", GTIN_A)]);
    let h = ts.pc_office("박시험");
    let r = h.post(
        &format!("/pc/api/batches/{a}/reject"),
        &json!({"reason": "다른 매장 박스"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    ts.settle_alerts();
    ts.clock.add(3_600_000);
    let b = ts.app_batch("이시험", "1357", vec![g("0000001", GTIN_A)]);
    let r = h.post(&format!("/pc/api/batches/{b}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let [old, new] = unit_ids(&ts, "0000001")[..] else {
        panic!("폰이 둘이어야 해요");
    };
    let r = h.patch(&format!("/pc/api/units/{new}"), &json!({"cost": 300000}));
    assert_eq!(r.status, 200, "{}", r.code());
    let r = h.patch(
        &format!("/pc/api/batches/{b}"),
        &json!({"payment": "시험결제"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    // 같은 번호 다른 모델(블랙)을 앱이 미리 검사해 관찰 기록이 남아요.
    let token = ts.login("박시험", "735190");
    let r = ts.http().with_token(&token).post(
        "/api/v1/check",
        &json!({"batch_id": ids::new_uuid_v4(), "units": [g("0000001", GTIN_B)]}),
    );
    assert_eq!(r.json()["units"][0]["verdict"], "blocked_other_model");

    let r = lookup(&h, json!(["0000001"]));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["results"].as_array().unwrap().len(), 1);
    assert_eq!(v["results"][0]["query"], "0000001");
    let units = v["results"][0]["units"].as_array().unwrap();
    assert_eq!(units.len(), 2);
    let (bu, au) = (&units[0], &units[1]);
    assert_eq!(bu["unit_id"], new);
    assert_eq!(au["unit_id"], old);
    assert_eq!(bu["state"], "stock");
    assert_eq!(bu["cost"], 300000);
    assert_eq!(bu["payment"], "시험결제");
    assert_eq!(bu["batch_id"], b.as_str());
    assert!(bu["in_date"].is_string());
    assert_eq!(bu["place_name"], "창동");
    assert_eq!(bu["supplier"]["name"], "시험거래처");
    assert_eq!(
        bu["supplier"]["supplier_id"],
        seed::supplier_id(&ts, "시험거래처")
    );
    assert_eq!(bu["supplier_name"], Value::Null);
    assert!(bu["photos"].is_array());
    assert!(bu["model"]["model_id"].is_i64());
    let events = &bu["events"];
    let k = kinds(events);
    assert_eq!(
        k[..3],
        ["obs_same_number_other_model", "payment_set", "cost_set"]
    );
    assert!(k.contains(&"batch_confirmed".to_string()), "{k:?}");
    assert!(k.contains(&"batch_registered".to_string()), "{k:?}");
    assert_eq!(events[1]["unit_id"], Value::Null);
    assert_eq!(events[1]["batch_id"], b.as_str());
    assert_eq!(events[2]["unit_id"], new);
    assert_eq!(
        events[2]["data"],
        json!({"before": 319000, "after": 300000, "auto": false})
    );
    assert_eq!(events[0]["data"]["have"]["unit_id"], new);
    let at: Vec<(i64, i64)> = events
        .as_array()
        .unwrap()
        .iter()
        .map(|e| (e["at"].as_i64().unwrap(), e["event_id"].as_i64().unwrap()))
        .collect();
    let mut sorted = at.clone();
    sorted.sort_by(|x, y| y.cmp(x));
    assert_eq!(at, sorted);
    // 반려된 A의 폰: 사유, 그 묶음의 기록, 같은 번호의 관찰 기록.
    assert_eq!(au["state"], "rejected");
    assert_eq!(au["removed_reason"], "다른 매장 박스");
    assert_eq!(au["batch_id"], a.as_str());
    let k = kinds(&au["events"]);
    assert_eq!(k[0], "obs_same_number_other_model");
    assert!(k.contains(&"batch_rejected".to_string()), "{k:?}");
    assert!(!k.contains(&"cost_set".to_string()), "{k:?}");
    assert!(!k.contains(&"payment_set".to_string()), "{k:?}");
}

/// 최종 점검 LONGRUN-2: 번호 찾기가 폰마다 기록 전체를 훑어서, 기록이 쌓일수록 여러 번호를 붙여 넣으면 몇 초씩
/// 걸렸어요(기록은 지우지 않아요). 폰과 묶음의 기록도, 관찰 기록도 찾아보기로 찾아야 해요.
#[test]
fn lookup_queries_never_scan_all_events() {
    let ts = TestServer::start();
    let units = ts.plan(&format!("{EVENT_SELECT}{UNIT_EVENTS}"));
    assert!(!units.iter().any(|l| l.starts_with("SCAN e")), "{units:?}");
    for index in ["events_unit (unit_id=?)", "events_batch (batch_id=?)"] {
        assert!(units.iter().any(|l| l.contains(index)), "{units:?}");
    }
    let observed = ts.plan(&format!("{EVENT_SELECT}{OBSERVED_EVENTS}"));
    assert!(
        observed[0].contains("events_obs (obs_key>?)"),
        "{observed:?}"
    );
}

/// 번호 여럿을 한 번에 찾아도 폰마다 나오는 기록과 차례가 예전 물음(폰마다 기록 전체를 보던 것)과 똑같아요.
#[test]
fn lookup_gives_each_phone_its_own_events() {
    let ts = TestServer::start();
    let a = seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000001", None), ("samsung", "0000002", None)],
        "2026-12-01",
    );
    let b = seed::batch(
        &ts,
        "창동",
        "stock",
        &[("apple", "0000001", None), ("apple", "TESTSN0003", None)],
        "2026-12-02",
    );
    let ids: Vec<i64> = ["0000001", "0000002", "TESTSN0003"]
        .into_iter()
        .flat_map(|n| unit_ids(&ts, n))
        .collect();
    assert_eq!(ids.len(), 4);
    let now = ts.state.clock.now_ms();
    let other = ids::new_uuid_v4();
    ts.write(|tx| {
        let add = |at: i64, kind: &str, batch: &str, unit: Option<i64>, data: Option<Value>| {
            let obs_key = (kind == events::OBS_SAME_NUMBER_OTHER_MODEL)
                .then(|| format!("{batch}|{}", data.as_ref().unwrap()));
            events::append(
                tx,
                &NewEvent {
                    at,
                    kind,
                    batch_id: Some(batch),
                    unit_id: unit,
                    actor: &Actor::system(),
                    place_id: None,
                    reason: None,
                    data: data.as_ref(),
                    obs_key: obs_key.as_deref(),
                },
            )
            .map(|_| ())
        };
        let seen = |brand: &str, number: &str| Some(json!({ "brand": brand, "number": number }));
        let obs = events::OBS_SAME_NUMBER_OTHER_MODEL;
        add(now, events::BATCH_REGISTERED, &a, None, None)?;
        add(now + 1, events::BATCH_REGISTERED, &b, None, None)?;
        // 관찰 기록: 있지도 않은 묶음에서, 그 폰의 묶음에서, 같은 번호 다른 브랜드로, 찾지 않는 번호로.
        add(now + 5, obs, &other, None, seen("samsung", "0000001"))?;
        add(now + 3, obs, &a, None, seen("samsung", "0000001"))?;
        add(now + 4, obs, &other, None, seen("apple", "0000001"))?;
        add(now + 4, obs, &a, None, seen("samsung", "0000002"))?;
        add(now + 4, obs, &a, None, seen("samsung", "0000009"))?;
        for &id in &ids {
            add(now + 4, events::UNIT_DEFECT, &other, Some(id), None)?;
            add(now + 2, events::COST_SET, &other, Some(id), None)?;
        }
        add(now + 4, events::PAYMENT_SET, &a, None, None)?;
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap();
    let before = |unit_id: i64| -> Vec<i64> {
        ts.read(|c| {
            let mut st = c
                .prepare(
                    "SELECT e.event_id FROM events e JOIN units u ON u.unit_id = ?1
                     WHERE e.unit_id = u.unit_id
                        OR (e.batch_id = u.batch_id AND e.unit_id IS NULL AND e.kind <> ?2)
                        OR (e.kind = ?2 AND json_extract(e.data, '$.brand') = u.brand
                            AND json_extract(e.data, '$.number') = u.number)
                     ORDER BY e.at DESC, e.event_id DESC",
                )
                .unwrap();
            st.query_map(params![unit_id, events::OBS_SAME_NUMBER_OTHER_MODEL], |r| {
                r.get(0)
            })
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
        })
    };
    let h = ts.pc_office("박시험");
    let v = lookup(&h, json!(["TESTSN0003", "0000001", "7777777", "0000002"])).json();
    let mut seen = 0;
    for unit in v["results"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|r| r["units"].as_array().unwrap())
    {
        let got: Vec<i64> = unit["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["event_id"].as_i64().unwrap())
            .collect();
        assert_eq!(got, before(unit["unit_id"].as_i64().unwrap()), "{unit}");
        let observed = kinds(&unit["events"])
            .iter()
            .filter(|k| *k == events::OBS_SAME_NUMBER_OTHER_MODEL)
            .count();
        let want = match (unit["brand"].as_str(), unit["number"].as_str()) {
            (Some("samsung"), Some("0000001")) => 2,
            (_, Some("TESTSN0003")) => 0,
            _ => 1,
        };
        assert_eq!(observed, want, "{unit}");
        seen += 1;
    }
    assert_eq!(seen, 4);
}

#[test]
fn lookup_paste_variants() {
    let ts = TestServer::start();
    world(&ts);
    ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001", GTIN_A), body::unit_manual("TESTSN0001")],
    );
    let h = ts.pc_office("박시험");
    let r = lookup(
        &h,
        json!([" 0000001 ", "testsn0001", "0000-001", "", "0000001"]),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    let queries: Vec<&str> = v["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["query"].as_str().unwrap())
        .collect();
    assert_eq!(queries, ["0000001", "TESTSN0001"]);
    assert_eq!(v["results"][0]["units"].as_array().unwrap().len(), 1);
    assert_eq!(v["results"][1]["units"][0]["brand"], "apple");
    let v = lookup(&h, json!(["9999999"])).json();
    assert_eq!(v, json!({"results": [{"query": "9999999", "units": []}]}));
    let many: Vec<String> = (0..501).map(|i| format!("{i:07}")).collect();
    let five_hundred: Vec<String> = (0..500).map(|i| format!("{i:07}")).collect();
    assert_eq!(lookup(&h, json!(five_hundred)).status, 200);
    for bad in [
        json!(many),
        json!([]),
        json!(["", " "]),
        json!([1]),
        json!("0000001"),
        json!(null),
        json!(["A".repeat(41)]),
    ] {
        let r = lookup(&h, bad.clone());
        assert_eq!(r.status, 400, "{bad}");
        assert_eq!(r.code(), "bad_request", "{bad}");
        assert_eq!(r.json()["error"]["field"], "numbers", "{bad}");
    }
    assert_eq!(lookup(&h, json!(["A".repeat(40)])).status, 200);
    // 무엇이 잘못됐는지 말해요: 너무 많음은 몇 개까지인지, 너무 긴 번호는 몇 번째인지(최종 점검 TEXT-3).
    let why = |numbers: Value| lookup(&h, numbers).json()["error"]["message"].clone();
    let many: Vec<String> = (0..501).map(|i| format!("{i:07}")).collect();
    assert_eq!(
        why(json!(many)),
        "번호는 한 번에 500개까지예요(지금 501개). 나눠서 찾아 주세요"
    );
    assert_eq!(
        why(json!(["0000001", "0000001", "A".repeat(41), "0000002"])),
        "3번째 번호가 너무 길어요. 40자까지예요"
    );
    ts.state.mode.set_moving(true);
    assert_eq!(lookup(&h, json!(["0000001"])).status, 200);
    ts.state.mode.set_moving(false);
    let r = h
        .without_header("Origin")
        .post("/pc/api/lookup", &json!({"numbers": ["0000001"]}));
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "bad_origin");
    assert_eq!(
        ts.pc()
            .post("/pc/api/lookup", &json!({"numbers": ["0000001"]}))
            .status,
        401
    );
}

/// `w`×`h` 무늬(RGB)를 JPEG로.
fn pattern_jpeg(w: u16, h: u16) -> Vec<u8> {
    let mut px = Vec::with_capacity(w as usize * h as usize * 3);
    for y in 0..h {
        for x in 0..w {
            px.extend_from_slice(&[
                (x % 256) as u8,
                (y % 256) as u8,
                ((x / 7 + y / 5) % 256) as u8,
            ]);
        }
    }
    let mut out = Vec::new();
    jpeg_encoder::Encoder::new(&mut out, 80)
        .encode(&px, w, h, jpeg_encoder::ColorType::Rgb)
        .unwrap();
    out
}

fn size_of(jpeg: &[u8]) -> (u16, u16) {
    let mut d = jpeg_decoder::Decoder::new(jpeg);
    d.read_info().unwrap();
    let info = d.info().unwrap();
    (info.width, info.height)
}

/// 받은 사진으로 바로 넣어요(파일 + `photos` 줄).
fn put_stored(ts: &TestServer, bytes: &[u8]) -> String {
    let sha = sha256_hex(bytes);
    let path = path_of(&ts.state.cfg, &sha);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, bytes).unwrap();
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO photos(sha256, size, received_at, wanted_since) VALUES (?1, ?2, ?3, ?3)",
            rusqlite::params![sha, bytes.len() as i64, now],
        )
    })
    .unwrap();
    sha
}

fn assert_nosniff(r: &Resp) {
    assert_eq!(
        r.header("x-content-type-options").as_deref(),
        Some("nosniff")
    );
}

#[test]
fn photo_and_thumb() {
    let ts = TestServer::start();
    let big = pattern_jpeg(1600, 1200);
    let small = pattern_jpeg(200, 100);
    let waiting = pattern_jpeg(16, 16);
    let (big_sha, small_sha, wait_sha) =
        (sha256_hex(&big), sha256_hex(&small), sha256_hex(&waiting));
    ts.work_today("김시험", "창동");
    let token = ts.login("김시험", "0420");
    let mut unit = body::unit_auto("0000001");
    unit["photos"] = json!([
        {"sha256": big_sha, "kind": "label"},
        {"sha256": small_sha, "kind": "label"},
        {"sha256": wait_sha, "kind": "marked"},
    ]);
    let mut b = body::batch(
        &ids::new_uuid_v4(),
        seed::supplier_id(&ts, "시험거래처"),
        vec![unit],
    );
    b["registered_at"] = json!(ts.state.clock.now_ms());
    let app = ts.http().with_token(&token);
    let r = app.post("/api/v1/batches", &b);
    assert_eq!(r.status, 200, "{}", r.code());
    for (sha, bytes) in [(&big_sha, &big), (&small_sha, &small)] {
        let r = app.put_bytes(&format!("/api/v1/photos/{sha}"), bytes);
        assert_eq!(r.status, 200, "{}", r.code());
    }
    let h = ts.pc_office("박시험");
    let r = h.get(&format!("/pc/photos/{big_sha}"));
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-type").as_deref(), Some("image/jpeg"));
    assert_nosniff(&r);
    assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
    assert!(r.header("x-robots-tag").is_some());
    assert!(r.header("x-gp-epoch").is_none());
    assert!(r.header("x-gp-now").is_none());
    assert_eq!(r.body, big);
    let r = h.get(&format!("/pc/photos/{big_sha}/thumb"));
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-type").as_deref(), Some("image/jpeg"));
    assert_nosniff(&r);
    assert_eq!(size_of(&r.body), (400, 300));
    let r = h.get(&format!("/pc/photos/{small_sha}/thumb"));
    assert_eq!(r.status, 200);
    assert_eq!(size_of(&r.body), (200, 100));

    let r = ts.pc().get(&format!("/pc/photos/{big_sha}"));
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "unauthorized");
    assert_nosniff(&r);
    let r = ts.pc().get(&format!("/pc/photos/{big_sha}/thumb"));
    assert_eq!(r.status, 401);
    let unknown = "0".repeat(64);
    for path in [
        format!("/pc/photos/{unknown}"),
        format!("/pc/photos/{unknown}/thumb"),
        "/pc/photos/zz".to_string(),
        "/pc/photos/zz/thumb".to_string(),
        format!("/pc/photos/{}", big_sha.to_uppercase()),
        format!("/pc/photos/{wait_sha}"),
        format!("/pc/photos/{wait_sha}/thumb"),
    ] {
        let r = h.get(&path);
        assert_eq!(r.status, 404, "{path}");
        assert_eq!(r.code(), "not_found", "{path}");
        assert_nosniff(&r);
    }
    // 머리만 JPEG이고 나머지가 쓰레기인 파일: 큰 사진은 그대로 주고, 미리 보기는 없어요.
    let mut junk = vec![0xFF, 0xD8];
    junk.extend((0..5000u32).map(|i| (i * 31 % 251) as u8));
    let junk_sha = put_stored(&ts, &junk);
    let r = h.get(&format!("/pc/photos/{junk_sha}"));
    assert_eq!(r.status, 200);
    assert_eq!(r.body, junk);
    assert_eq!(h.get(&format!("/pc/photos/{junk_sha}/thumb")).status, 404);
}

#[test]
fn thumb_refuses_huge_header() {
    let ts = TestServer::start();
    let mut bytes = pattern_jpeg(16, 16);
    let sof = bytes
        .windows(2)
        .position(|w| w == [0xFF, 0xC0])
        .expect("SOF0이 있어야 해요");
    // FF C0 | 길이 2 | 정밀도 1 | 높이 2 | 너비 2
    bytes[sof + 5..sof + 9].fill(0xFF);
    assert_eq!(size_of(&bytes), (65535, 65535));
    assert!(thumb(&bytes).is_none());
    let sha = put_stored(&ts, &bytes);
    let h = ts.pc_office("박시험");
    assert_eq!(h.get(&format!("/pc/photos/{sha}/thumb")).status, 404);
    let r = h.get(&format!("/pc/photos/{sha}"));
    assert_eq!(r.status, 200);
    assert_eq!(r.body, bytes);
    assert_eq!(h.get("/pc/api/session").status, 200);
    assert!(thumb(&pattern_jpeg(16, 16)).is_some());
}

/// `w`×`h` 무늬(흑백)를 점진(progressive) JPEG로. 점진 JPEG은 줄여 풀어도 계수를 그림 전체만큼 쥐어요.
fn progressive_jpeg(w: u16, h: u16) -> Vec<u8> {
    let px: Vec<u8> = (0..u32::from(h))
        .flat_map(|y| (0..u32::from(w)).map(move |x| ((x / 8 + y / 8) % 256) as u8))
        .collect();
    let mut out = Vec::new();
    let mut e = jpeg_encoder::Encoder::new(&mut out, 50);
    e.set_progressive(true);
    e.encode(&px, w, h, jpeg_encoder::ColorType::Luma).unwrap();
    out
}

#[test]
fn thumb_rejects_huge_progressive() {
    let ts = TestServer::start();
    let small = progressive_jpeg(64, 48);
    assert!(thumb(&small).is_some());
    let huge = progressive_jpeg(6000, 6000);
    assert_eq!(size_of(&huge), (6000, 6000));
    let sha = put_stored(&ts, &huge);
    let h = ts.pc_office("박시험");
    let r = h.get(&format!("/pc/photos/{sha}/thumb"));
    assert_eq!(r.status, 404);
    assert_eq!(r.code(), "not_found");
    assert!(thumb(&huge).is_none());
    let r = h.get(&format!("/pc/photos/{sha}"));
    assert_eq!(r.status, 200);
    assert_eq!(r.body, huge);
}
