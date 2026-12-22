//! 판매 ① 계획 3B Task 8·9: 상세(6시간 기억, 빈 답은 1시간, 실패는 기억 안 함)와 그림(등록된 번호만, 처음
//! 달라고 할 때 받아 보관, 실패 10분 기억, 같은 번호는 한 번만 받기), 앱·PC 판매 주소(약속 2·3장).

use goodphone_server::sales::detail::{self, req_plan_info, req_wired_info, DetailKey};
use goodphone_server::sales::fetch::{self, req_cards, req_device_info, req_plans, Why};
use goodphone_server::sales::img;
use goodphone_server::sales::store;
use goodphone_server::sales::web::{img_id, WebErr};
use goodphone_server::testkit::{zn, Http, Resp, TestServer};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const BASE: &str = "https://zn.example.com";
const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR-synthetic";

fn server(devs: usize) -> TestServer {
    let ts = TestServer::start();
    zn::world(&ts.sales_web, BASE, devs);
    ts.write(|tx| store::source_put(tx, BASE, 0)).unwrap();
    ts
}

/// 받기 한 번을 끝까지.
fn fetch_once(ts: &TestServer) -> i64 {
    let (run, fresh) = ts
        .run(async { fetch::start(&ts.state, "auto", Why::Daily) })
        .unwrap();
    assert!(fresh);
    let until = Instant::now() + Duration::from_secs(30);
    while ts.state.sales.running.lock().unwrap().is_some() {
        assert!(Instant::now() < until, "받기가 끝나지 않아요");
        std::thread::sleep(Duration::from_millis(5));
    }
    run
}

fn ready(devs: usize) -> (TestServer, i64) {
    let ts = server(devs);
    let run = fetch_once(&ts);
    (ts, run)
}

fn ask(ts: &TestServer, key: DetailKey) -> Result<Value, String> {
    ts.run(detail::detail(&ts.state, key))
        .map_err(|e| e.body()["error"]["code"].as_str().unwrap().to_string())
}

fn get_img(ts: &TestServer, id: &str) -> Result<(Vec<u8>, &'static str), String> {
    ts.run(img::image(&ts.state, id))
        .map_err(|e| e.body()["error"]["code"].as_str().unwrap().to_string())
}

fn plan_answer() -> String {
    json!({"data": {
        "plan_name": "시험요금제", "voice": "기본제공", "sms": "기본제공", "data": "무제한",
        "video": "", "plan_contents": "첫 줄<br>둘째 줄 &amp; 셋째"
    }})
    .to_string()
}

fn card_img_url(idx: i64) -> String {
    format!("{BASE}/img/card/{idx}.png")
}

#[test]
fn plan_detail_cached() {
    let (ts, _) = ready(3);
    let url = req_plan_info(BASE, 101).url;
    ts.sales_web.answer(&url, &plan_answer());
    let d = ask(&ts, DetailKey::Plan(101)).unwrap();
    assert_eq!(d["data_text"], "무제한");
    assert_eq!(d["txt"], "첫 줄\n둘째 줄 & 셋째");
    assert!(d.get("data").is_none(), "앱 답 금지 키");
    assert_eq!(ask(&ts, DetailKey::Plan(101)).unwrap(), d);
    assert_eq!(ts.sales_web.calls(&url), 1, "6시간 기억");
    ts.clock.add(6 * HOUR - 1000);
    ask(&ts, DetailKey::Plan(101)).unwrap();
    assert_eq!(ts.sales_web.calls(&url), 1);
    ts.clock.add(2000);
    ask(&ts, DetailKey::Plan(101)).unwrap();
    assert_eq!(ts.sales_web.calls(&url), 2, "6시간이 지나면 다시 받아요");
}

#[test]
fn detail_none_cached_one_hour() {
    let (ts, _) = ready(3);
    // 자료 묶음에 있는 키인데 제로노트 답이 비었어요.
    let url = req_wired_info(BASE, "SKB", "SKB-TV-1").url;
    ts.sales_web.answer(&url, r#"{"data":{}}"#);
    let key = || DetailKey::Wired("SKB".into(), "SKB-TV-1".into());
    assert_eq!(ask(&ts, key()).unwrap(), Value::Null);
    ts.clock.add(59 * MIN);
    assert_eq!(ask(&ts, key()).unwrap(), Value::Null);
    assert_eq!(ts.sales_web.calls(&url), 1, "빈 답은 1시간 기억");
    ts.clock.add(2 * MIN);
    assert_eq!(ask(&ts, key()).unwrap(), Value::Null);
    assert_eq!(ts.sales_web.calls(&url), 2);

    // 유선 상세는 채널 수를 세요.
    let url = req_wired_info(BASE, "KT", "KT-TV-1").url;
    ts.sales_web.answer(
        &url,
        &json!({"data": {"contents": "<p>실시간 채널 236개</p><br>안내"}}).to_string(),
    );
    let d = ask(&ts, DetailKey::Wired("KT".into(), "KT-TV-1".into())).unwrap();
    assert_eq!(d["ch"], 236);
}

#[test]
fn detail_down_not_cached() {
    let (ts, _) = ready(3);
    let url = req_plan_info(BASE, 102).url;
    ts.sales_web.fail(&url, WebErr::Status(503));
    assert_eq!(
        ask(&ts, DetailKey::Plan(102)).unwrap_err(),
        "sales_detail_down"
    );
    assert_eq!(
        ts.sales_web.calls(&url),
        1,
        "상세는 다시 하지 않고 한 번만 불러요"
    );
    ts.sales_web.pass(&url);
    ts.sales_web.answer(&url, &plan_answer());
    assert_eq!(
        ask(&ts, DetailKey::Plan(102)).unwrap()["voice"],
        "기본제공",
        "실패는 기억하지 않아요"
    );
    // 주소가 비면 바로 내려가 있어요.
    ts.write(|tx| store::source_put(tx, "", 0)).unwrap();
    assert_eq!(
        ask(&ts, DetailKey::Plan(103)).unwrap_err(),
        "sales_detail_down"
    );
}

#[test]
fn device_detail_uses_saved_idx() {
    let (ts, _) = ready(3);
    let url = req_device_info(BASE, &zn::idx("KT", 1)).url;
    let before = ts.sales_web.calls(&url);
    let d = ask(&ts, DetailKey::Device("KT".into(), zn::code(1))).unwrap();
    assert_eq!(
        ts.sales_web.calls(&url),
        before + 1,
        "KT의 단말 번호로 불러요"
    );
    let colors = d["colors"].as_array().unwrap();
    assert_eq!(colors.len(), 1, "그림 없는 색은 빼요: {d}");
    assert_eq!(colors[0][0], "블랙");
    let id = colors[0][1].as_str().unwrap();
    assert_eq!(id.len(), 64);
    assert!(id.bytes().all(|b| b.is_ascii_hexdigit()));
    let registered = ts.read({
        let id = id.to_string();
        move |c| store::img_url_of(c, &id).unwrap()
    });
    assert!(registered.is_some(), "상세 그림도 등록해요");
    // 모르는 단말 코드는 `null`(1시간 기억).
    assert_eq!(
        ask(&ts, DetailKey::Device("KT".into(), "NO-SUCH".into())).unwrap(),
        Value::Null
    );
}

#[test]
fn img_fetch_once_then_file() {
    let (ts, _) = ready(3);
    let url = card_img_url(11);
    ts.sales_web.answer_bytes(&url, PNG.to_vec());
    let id = img_id(&url);
    let (bytes, ct) = get_img(&ts, &id).unwrap();
    assert_eq!(bytes, PNG);
    assert_eq!(ct, "image/png");
    let (again, ct2) = get_img(&ts, &id).unwrap();
    assert_eq!((again.as_slice(), ct2), (PNG, "image/png"));
    assert_eq!(ts.sales_web.calls(&url), 1, "두 번째는 파일에서");
    let file = ts
        .data_dir()
        .join("sales")
        .join("img")
        .join(&id[..2])
        .join(&id);
    assert!(file.exists());
}

#[test]
fn img_unknown_id_404() {
    let (ts, _) = ready(3);
    let unknown = "a".repeat(64);
    assert_eq!(get_img(&ts, &unknown).unwrap_err(), "not_found");
    assert_eq!(get_img(&ts, "abc").unwrap_err(), "bad_request");
    assert_eq!(get_img(&ts, &"A".repeat(64)).unwrap_err(), "bad_request");
    assert_eq!(get_img(&ts, &"g".repeat(64)).unwrap_err(), "bad_request");
}

#[test]
fn img_wrong_type_404_not_saved() {
    let (ts, _) = ready(3);
    let url = card_img_url(12);
    let id = img_id(&url);
    ts.sales_web
        .answer_bytes(&url, b"<html>not an image</html>".to_vec());
    assert_eq!(get_img(&ts, &id).unwrap_err(), "not_found");
    let file = ts
        .data_dir()
        .join("sales")
        .join("img")
        .join(&id[..2])
        .join(&id);
    assert!(!file.exists(), "다른 종류는 저장하지 않아요");
    ts.sales_web.answer_bytes(&url, PNG.to_vec());
    ts.clock.add(9 * MIN);
    assert_eq!(get_img(&ts, &id).unwrap_err(), "not_found");
    assert_eq!(ts.sales_web.calls(&url), 1, "실패는 10분 기억");
    ts.clock.add(2 * MIN);
    assert_eq!(get_img(&ts, &id).unwrap().1, "image/png");
    assert_eq!(ts.sales_web.calls(&url), 2);

    // JPEG·GIF·WEBP도 앞 바이트로 알아봐요.
    for (idx, bytes, ct) in [
        (13, b"\xff\xd8\xff\xe0-synthetic".to_vec(), "image/jpeg"),
        (14, b"GIF89a-synthetic".to_vec(), "image/gif"),
        (21, b"RIFF\x10\0\0\0WEBPVP8 ".to_vec(), "image/webp"),
    ] {
        let url = card_img_url(idx);
        ts.sales_web.answer_bytes(&url, bytes);
        assert_eq!(get_img(&ts, &img_id(&url)).unwrap().1, ct);
    }
}

#[test]
fn img_same_id_fetched_once() {
    let (ts, _) = ready(3);
    let url = card_img_url(22);
    ts.sales_web.answer_bytes(&url, PNG.to_vec());
    ts.sales_web.delay(&url, 300);
    let id = img_id(&url);
    let st = &ts.state;
    let (a, b, c) = ts.run(async {
        tokio::join!(
            img::image(st, &id),
            img::image(st, &id),
            img::image(st, &id)
        )
    });
    for r in [a, b, c] {
        assert_eq!(r.unwrap().1, "image/png");
    }
    assert_eq!(ts.sales_web.calls(&url), 1, "같은 번호는 한 번만 받아요");
}

#[test]
fn register_rejects_http_and_ports() {
    let ts = server(3);
    // SKT 첫 단말 색 사진을 http로, 제휴카드 첫 장 그림을 다른 포트로 바꿔요.
    let dev_url = req_device_info(BASE, &zn::idx("SKT", 0)).url;
    let mut dev: Value =
        serde_json::from_slice(&ts.sales_web.answer_of(&dev_url).unwrap()).unwrap();
    dev["data"]["color"][0]["device_image"] = json!("http://img.example.com/plain.png");
    ts.sales_web.answer(&dev_url, &dev.to_string());
    let card_url = req_cards(BASE, "SKT", "PRE").url;
    let mut cards: Value =
        serde_json::from_slice(&ts.sales_web.answer_of(&card_url).unwrap()).unwrap();
    cards["data"][0]["card_image"] = json!("https://img.example.com:8443/card.png");
    ts.sales_web.answer(&card_url, &cards.to_string());

    let run = fetch_once(&ts);
    let snap = store::snap_read(ts.data_dir(), run).unwrap();
    let card = &snap["car"]["SKT"]["cards"]["pre"][0];
    assert_eq!(card[10], "", "다른 포트 그림은 빈 칸: {card}");
    let black = &snap["colors"][zn::code(0)][0];
    assert_eq!(black[0], "블랙");
    assert_eq!(black[1], Value::Null, "http 그림은 없음: {black}");
    for bad in [
        "http://img.example.com/plain.png",
        "https://img.example.com:8443/card.png",
    ] {
        let id = img_id(bad);
        assert_eq!(
            ts.read(move |c| store::img_url_of(c, &id).unwrap()),
            None,
            "{bad}는 등록하지 않아요"
        );
    }
}

// ---------- 앱 · PC 주소(Task 9) ----------

fn app(ts: &TestServer) -> Http {
    let token = ts.login("김시험", "0420");
    ts.http().with_token(&token)
}

fn code_of(r: &Resp) -> (u16, String) {
    (r.status, r.code())
}

fn field_of(r: &Resp) -> Value {
    r.json()["error"]["field"].clone()
}

#[test]
fn no_data_404() {
    let ts = server(3);
    let r = app(&ts).get("/api/v1/sales/data");
    assert_eq!(code_of(&r), (404, "sales_no_data".to_string()));
    let r = ts.pc_office("박시험").get("/pc/api/sales/data");
    assert_eq!(code_of(&r), (404, "sales_no_data".to_string()));
}

#[test]
fn app_data_same_and_new() {
    let (ts, run) = ready(3);
    let a = app(&ts);
    let v = a.get("/api/v1/sales/data").json();
    assert_eq!(v["id"], run);
    assert_eq!(v["same"], false);
    assert_eq!(v["snap"]["id"], run);
    assert!(v["snap"]["car"]["SKT"]["devs"].is_array());
    let v = a.get(&format!("/api/v1/sales/data?have={run}")).json();
    assert_eq!(v, json!({"id": run, "same": true}));
    let v = a.get("/api/v1/sales/data?have=1").json();
    assert_eq!(v["same"], false);
    for bad in ["x", "", "-1", "1.5"] {
        let r = a.get(&format!("/api/v1/sales/data?have={bad}"));
        assert_eq!(code_of(&r), (400, "bad_request".to_string()), "{bad}");
        assert_eq!(field_of(&r), "have");
    }
    // PC도 같은 답이에요.
    let v = ts.pc_office("박시험").get("/pc/api/sales/data").json();
    assert_eq!(v["id"], run);
    assert_eq!(v["snap"]["id"], run);
}

/// 최종 점검 SRVSALES-1(검토 반영): 앞 판 공시를 쓰는 단말마다 한 줄인 알림이 한 통신사에 넷을 넘으면, 상담 화면의 입력 칸을 밀어내지
/// 않게 앱·PC 답에서만 한 줄로 묶어요(줄바꿈 뒤는 단말 코드). 판 파일은 단말마다 그대로라 날짜가 처음 받은 날로 이어져요.
#[test]
fn data_folds_many_support_notes() {
    let (ts, r1) = ready(10);
    let a = app(&ts);
    let snap = |run: i64| store::snap_read(ts.data_dir(), run).unwrap();
    let md = |s: &Value| {
        let v = s["v"].as_str().unwrap();
        let n = |at: usize| v[at..at + 2].parse::<u32>().unwrap();
        format!("{}월 {}일 {}", n(5), n(8), &v[11..])
    };
    let line = |s: &str, i: usize, at: &str| format!("{s} {} 공시는 {at} 자료예요", zn::code(i));
    let empty = |car: &str, i: usize| {
        let url = req_plans(BASE, car, &zn::idx(car, i)).url;
        ts.sales_web.answer(&url, r#"{"data":[]}"#);
    };
    // 하루 뒤 다시 받아서, 판 파일의 알림과 앱·PC 답의 알림을 견줘요.
    let day = |file: Vec<String>, shown: Vec<String>| {
        ts.clock.add(24 * HOUR);
        let run = fetch_once(&ts);
        assert_eq!(snap(run)["notes"], json!(file), "판 파일");
        let pc = ts.pc_office("박시험");
        for (who, path) in [(&a, "/api/v1/sales/data"), (&pc, "/pc/api/sales/data")] {
            let v = who.get(path).json();
            assert_eq!(v["snap"]["notes"], json!(shown), "{path}");
        }
        run
    };
    // 이튿날: SK 다섯은 묶이고 KT 넷은 그대로예요.
    (5..10).for_each(|i| empty("SKT", i));
    (6..10).for_each(|i| empty("KT", i));
    let d1 = md(&snap(r1));
    let sk: Vec<String> = (5..10).map(|i| line("SK", i, &d1)).collect();
    let kt: Vec<String> = (6..10).map(|i| line("KT", i, &d1)).collect();
    let codes = "SM-T05 · SM-T06 · SM-T07 · SM-T08 · SM-T09";
    let one = format!("SK 단말 5개 공시는 {d1} 자료예요\n{codes}");
    let r2 = day([&sk[..], &kt[..]].concat(), [&[one][..], &kt[..]].concat());
    // 사흘째: SK 하나가 더 비면 때가 둘이에요. 먼저 못 받은 단말의 날짜는 첫날 그대로예요.
    empty("SKT", 4);
    let d2 = md(&snap(r2));
    let one = format!("SK 단말 6개 공시는 앞 자료예요\n{d2} 자료: SM-T04\n{d1} 자료: {codes}");
    day(
        [&[line("SK", 4, &d2)][..], &sk[..], &kt[..]].concat(),
        [&[one][..], &kt[..]].concat(),
    );
}

#[test]
fn data_file_missing_404() {
    let (ts, run) = ready(3);
    let token = ts.login("김시험", "0420");
    assert_eq!(
        ts.http()
            .with_token(&token)
            .get("/api/v1/sales/data")
            .status,
        200
    );
    // 새로 켜면 기억이 비어요. 같은 폰의 열쇠로 다시 물어요.
    let ts = ts.restart();
    std::fs::remove_file(store::snap_path(ts.data_dir(), run)).unwrap();
    let a = ts.http().with_token(&token);
    for path in [
        "/api/v1/sales/data".to_string(),
        format!("/api/v1/sales/data?have={run}"),
    ] {
        let r = a.get(&path);
        assert_eq!(code_of(&r), (404, "sales_no_data".to_string()), "{path}");
    }
}

#[test]
fn admin_put_and_get() {
    let ts = server(3);
    let admin = ts.pc_admin();
    let a = app(&ts);
    let v0 = a.get("/api/v1/sales/admin").json();
    assert_eq!(v0["same"], false);
    let seed_adds = v0["values"]["adds"].clone();
    assert!(seed_adds.is_array(), "처음 값(seed)이 있어요");
    let adds = json!([["SK", "부가1", "새시험부가", 5500, false, true]]);
    assert_ne!(seed_adds, adds);
    let r = admin.put("/pc/api/sales/admin/adds", &json!({ "value": adds }));
    assert_eq!(r.status, 200, "{:?}", r.code());
    let rev = r.json()["rev"].as_i64().unwrap();
    assert_eq!(rev, store::next_id(1, ts.state.clock.now_ms()));
    assert!(rev > 1);
    let v = a.get("/api/v1/sales/admin?have=1").json();
    assert_eq!(v["rev"], rev);
    assert_eq!(v["values"]["adds"], adds);
    assert_eq!(
        a.get(&format!("/api/v1/sales/admin?have={rev}")).json(),
        json!({"rev": rev, "same": true})
    );
    // 같은 값을 다시 보내면 rev도 기록도 그대로예요.
    let r = admin.put("/pc/api/sales/admin/adds", &json!({ "value": adds }));
    assert_eq!(r.json(), json!({ "rev": rev }));
    let records: Vec<String> = ts.read(|c| {
        c.prepare(
            "SELECT data FROM events WHERE kind = 'settings_changed'
             AND json_extract(data, '$.what') = 'sales_admin'",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
    });
    assert_eq!(records.len(), 1, "{records:?}");
    let rec: Value = serde_json::from_str(&records[0]).unwrap();
    assert_eq!(rec["field"], "adds");
    assert_eq!(rec["before"], seed_adds.to_string());
    assert_eq!(rec["after"], adds.to_string());
    // 틀린 모양 · 모르는 키 · 몸 모양.
    let r = admin.put(
        "/pc/api/sales/admin/adds",
        &json!({ "value": [["SK", "부가9", "x", 1, false, true]] }),
    );
    assert_eq!(code_of(&r), (400, "bad_admin_value".to_string()));
    assert_eq!(field_of(&r), "adds");
    let r = admin.put("/pc/api/sales/admin/nope", &json!({ "value": {} }));
    assert_eq!(code_of(&r), (404, "not_found".to_string()));
    let r = admin.put("/pc/api/sales/admin/adds", &json!({}));
    assert_eq!(code_of(&r), (400, "bad_request".to_string()));
    let r = admin.put("/pc/api/sales/admin/adds", &json!({ "value": [], "x": 1 }));
    assert_eq!(code_of(&r), (400, "bad_request".to_string()));
    // 개통실은 고칠 수 없어요.
    let r = ts
        .pc_office("박시험")
        .put("/pc/api/sales/admin/adds", &json!({ "value": [] }));
    assert_eq!(code_of(&r), (403, "forbidden".to_string()));
    // PC 읽기도 같은 답이에요.
    let v = ts.pc_office("박시험").get("/pc/api/sales/admin").json();
    assert_eq!(v["values"]["adds"], adds);
}

/// 최종 점검 APIFUZZ-1: 관리 값이 길어도(예전에는 앞뒤 모두 앞 200자라 같은 글이었어요) 기록의 앞뒤 글에 바뀐 줄 · 열쇠만
/// 적혀요.
#[test]
fn admin_record_holds_only_changed_rows() {
    let ts = server(3);
    let admin = ts.pc_admin();
    let last = || -> [String; 3] {
        let data: String = ts.read(|c| {
            c.query_row(
                "SELECT data FROM events WHERE kind = 'settings_changed'
                 AND json_extract(data, '$.what') = 'sales_admin' ORDER BY event_id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap()
        });
        let rec: Value = serde_json::from_str(&data).unwrap();
        ["field", "before", "after"].map(|k| rec[k].as_str().unwrap().to_string())
    };
    let put = |key: &str, value: &Value| {
        let r = admin.put(
            &format!("/pc/api/sales/admin/{key}"),
            &json!({ "value": value }),
        );
        assert_eq!(r.status, 200, "{:?}", r.code());
    };
    // 부가 열두 줄 중 열째 줄 월요금만 바꿔요.
    let mut adds: Vec<Value> = (1..=12)
        .map(|n| json!(["SK", "부가1", format!("가상부가{n:02}"), 5500, false, true]))
        .collect();
    put("adds", &json!(adds));
    adds[9][3] = json!(6600);
    put("adds", &json!(adds));
    let row = |fee: i64| json!([["SK", "부가1", "가상부가10", fee, false, true]]).to_string();
    assert_eq!(last(), ["adds".to_string(), row(5500), row(6600)]);
    // 이름마다 통신사마다 적는 값은 바뀐 칸만이에요.
    let note = |kt: &str| {
        json!({"요금제 유지일": {"SKT": "185", "KT": kt, "LGUPLUS": "185"},
               "부가 해지 가능일": {"SKT": "95", "KT": "95", "LGUPLUS": "95"}})
    };
    put("note", &note("185"));
    put("note", &note("186"));
    let kt = |v: &str| json!({"요금제 유지일": {"KT": v}}).to_string();
    assert_eq!(last(), ["note".to_string(), kt("185"), kt("186")]);
}

#[test]
fn detail_routes() {
    let (ts, _) = ready(3);
    ts.sales_web
        .answer(&req_plan_info(BASE, 101).url, &plan_answer());
    let a = app(&ts);
    let v = a.get("/api/v1/sales/detail?kind=plan&id=101").json();
    assert_eq!(v["detail"]["data_text"], "무제한");
    let v = a
        .get(&format!(
            "/api/v1/sales/detail?kind=device&car=KT&code={}",
            zn::code(1)
        ))
        .json();
    assert_eq!(v["detail"]["colors"][0][0], "블랙");
    let v = a
        .get("/api/v1/sales/detail?kind=device&car=KT&code=NO-SUCH")
        .json();
    assert_eq!(v, json!({ "detail": null }));
    for bad in [
        "kind=nope&id=1",
        "kind=plan",
        "kind=plan&id=x",
        "kind=plan&id=0",
        "kind=device&car=SKB&code=A",
        "kind=device&car=KT&code=",
        "kind=wired&wcar=SKT&key=k",
        "kind=wired&wcar=SKB",
        "",
    ] {
        let r = a.get(&format!("/api/v1/sales/detail?{bad}"));
        assert_eq!(code_of(&r), (400, "bad_request".to_string()), "{bad}");
    }
    let v = ts
        .pc_office("박시험")
        .get("/pc/api/sales/detail?kind=plan&id=101")
        .json();
    assert_eq!(v["detail"]["voice"], "기본제공");
}

#[test]
fn img_headers() {
    let (ts, _) = ready(3);
    let url = card_img_url(11);
    ts.sales_web.answer_bytes(&url, PNG.to_vec());
    let id = img_id(&url);
    for (who, path) in [
        (app(&ts), format!("/api/v1/sales/img/{id}")),
        (ts.pc_office("박시험"), format!("/pc/sales/img/{id}")),
    ] {
        let r = who.get(&path);
        assert_eq!(r.status, 200, "{path}");
        assert_eq!(r.body, PNG);
        assert_eq!(r.header("content-type").as_deref(), Some("image/png"));
        assert_eq!(
            r.header("x-content-type-options").as_deref(),
            Some("nosniff")
        );
        assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
        let r = who.get(&path.replace(&id, &"a".repeat(64)));
        assert_eq!(code_of(&r), (404, "not_found".to_string()));
        assert_eq!(
            r.header("x-content-type-options").as_deref(),
            Some("nosniff")
        );
        let r = who.get(&path.replace(&id, "abc"));
        assert_eq!(code_of(&r), (400, "bad_request".to_string()));
    }
    // 세션 없는 PC 손님은 401이에요.
    let r = ts.pc().get(&format!("/pc/sales/img/{id}"));
    assert_eq!(r.status, 401);
}

#[test]
fn source_put_rules() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    assert_eq!(
        admin.get("/pc/api/sales/source").json(),
        json!({ "base": "" })
    );
    let long = format!("https://{}.example.com", "a".repeat(181));
    assert_eq!(long.chars().count(), 201);
    for bad in [
        json!("http://zn.example.com"),
        json!("https://zn.example.com/?a=1"),
        json!("https://zn.example.com/#x"),
        json!("https://u:p@zn.example.com"),
        json!("https://"),
        json!("ftp://zn.example.com"),
        json!(long),
        json!(5),
    ] {
        let r = admin.put("/pc/api/sales/source", &json!({ "base": bad }));
        assert_eq!(code_of(&r), (400, "bad_request".to_string()), "{bad}");
        assert_eq!(field_of(&r), "base", "{bad}");
    }
    let r = admin.put(
        "/pc/api/sales/source",
        &json!({ "base": "https://zn.example.com/" }),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({}));
    assert_eq!(
        admin.get("/pc/api/sales/source").json(),
        json!({ "base": "https://zn.example.com" })
    );
    // 개통실은 주소를 볼 수도 고칠 수도 없어요.
    let office = ts.pc_office("박시험");
    assert_eq!(
        code_of(&office.get("/pc/api/sales/source")),
        (403, "forbidden".to_string())
    );
    assert_eq!(
        code_of(&office.put("/pc/api/sales/source", &json!({ "base": "" }))),
        (403, "forbidden".to_string())
    );
    // 기록은 `(바뀜)`만, 주소 글은 기록 어디에도 없어요.
    let datas: Vec<String> = ts.read(|c| {
        c.prepare("SELECT COALESCE(data, '') || COALESCE(reason, '') FROM events")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert!(datas.iter().all(|d| !d.contains("zn.example.com")));
    let rec: Vec<Value> = datas
        .iter()
        .filter_map(|d| serde_json::from_str::<Value>(d).ok())
        .filter(|d| d["what"] == "sales_source")
        .collect();
    assert_eq!(rec.len(), 1);
    assert_eq!(rec[0]["before"], "(바뀜)");
    assert_eq!(rec[0]["after"], "(바뀜)");
    // 끄기(빈 글)도 돼요.
    let r = admin.put("/pc/api/sales/source", &json!({ "base": "" }));
    assert_eq!(r.status, 200);
    assert_eq!(
        admin.get("/pc/api/sales/source").json(),
        json!({ "base": "" })
    );
}

#[test]
fn fetch_button() {
    let ts = server(3);
    ts.sales_web.delay(&req_cards(BASE, "SKT", "PRE").url, 400);
    let office = ts.pc_office("박시험");
    let v = office.post("/pc/api/sales/fetch", &json!({})).json();
    assert_eq!(v["started"], true);
    let run = v["run"].as_i64().unwrap();
    let v = office.post("/pc/api/sales/fetch", &json!({})).json();
    assert_eq!(v, json!({ "run": run, "started": false }));
    let until = Instant::now() + Duration::from_secs(30);
    while ts.state.sales.running.lock().unwrap().is_some() {
        assert!(Instant::now() < until);
        std::thread::sleep(Duration::from_millis(5));
    }
    let by: String = ts.read(move |c| {
        c.query_row(
            "SELECT by_name FROM sales_runs WHERE run = ?1",
            [run],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(by, "박시험");
    let recs: Vec<String> = ts.read(|c| {
        c.prepare("SELECT data FROM events WHERE kind = 'sales_fetch'")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert_eq!(recs.len(), 1);
    assert_eq!(serde_json::from_str::<Value>(&recs[0]).unwrap()["run"], run);
    // 주소가 비면 409.
    ts.write(|tx| store::source_put(tx, "", 0)).unwrap();
    let r = office.post("/pc/api/sales/fetch", &json!({}));
    assert_eq!(code_of(&r), (409, "sales_off".to_string()));
}

#[test]
fn runs_and_changes_shape() {
    let ts = server(3);
    let office = ts.pc_office("박시험");
    let v = office.get("/pc/api/sales/runs").json();
    assert_eq!(
        v,
        json!({ "running": null, "source_set": true, "latest_id": null, "runs": [] })
    );
    assert_eq!(
        code_of(&office.get("/pc/api/sales/changes")),
        (404, "not_found".to_string())
    );
    let r1 = fetch_once(&ts);
    zn::bump_support(&ts.sales_web, BASE, "KT", 10_000);
    ts.clock.add(HOUR);
    let r2 = fetch_once(&ts);
    let v = office.get("/pc/api/sales/runs").json();
    assert_eq!(v["running"], Value::Null);
    assert_eq!(v["latest_id"], r2);
    let runs = v["runs"].as_array().unwrap();
    assert_eq!(runs.len(), 2);
    assert_eq!(runs[0]["run"], r2);
    assert_eq!(runs[0]["result"], "ok");
    assert_eq!(runs[0]["id"], r2);
    for k in [
        "by",
        "started_at",
        "ended_at",
        "calls",
        "failed_calls",
        "problems",
        "changes",
    ] {
        assert!(runs[0].get(k).is_some(), "{k}");
    }
    let v = office.get("/pc/api/sales/changes").json();
    assert_eq!(v["run"], r2);
    assert_eq!(v["against"], r1);
    let lines = v["lines"].as_array().unwrap();
    assert!(!lines.is_empty());
    assert!(lines.iter().all(|l| l["car"] == "KT" && l["what"] == "sup"));
    let v = office
        .get(&format!("/pc/api/sales/changes?run={r1}"))
        .json();
    assert_eq!(v, json!({ "run": r1, "against": null, "lines": [] }));
    assert_eq!(
        code_of(&office.get("/pc/api/sales/changes?run=999999999")),
        (404, "not_found".to_string())
    );
    let r = office.get("/pc/api/sales/changes?run=x");
    assert_eq!(code_of(&r), (400, "bad_request".to_string()));
    assert_eq!(field_of(&r), "run");
}

/// 마지막 점검 A4: 마지막 자료 묶음에 없는 요금제 번호·유선 상품 키는 제로노트를 부르지 않고 `null`이에요
/// (아무 번호로나 서버가 제로노트를 부르게 하지 않아요).
#[test]
fn detail_only_for_snapshot_keys() {
    let (ts, _) = ready(3);
    let before = ts.sales_web.total();
    assert_eq!(ask(&ts, DetailKey::Plan(999_999)).unwrap(), Value::Null);
    assert_eq!(
        ask(&ts, DetailKey::Wired("SKB".into(), "없는-키".into())).unwrap(),
        Value::Null
    );
    assert_eq!(
        ask(&ts, DetailKey::Wired("KT".into(), "SKB-TV-1".into())).unwrap(),
        Value::Null,
        "다른 유선 통신사의 키"
    );
    assert_eq!(ts.sales_web.total(), before, "제로노트를 부르지 않아요");
    ts.sales_web
        .answer(&req_plan_info(BASE, 101).url, &plan_answer());
    assert_eq!(ask(&ts, DetailKey::Plan(101)).unwrap()["voice"], "기본제공");
    let a = app(&ts);
    let v = a.get("/api/v1/sales/detail?kind=plan&id=999999").json();
    assert_eq!(v, json!({ "detail": null }));
    assert_eq!(ts.sales_web.total(), before + 1);
}

/// 같은 상세를 동시에 둘이 물어도 제로노트는 한 번만 불러요.
#[test]
fn detail_same_key_at_once_calls_once() {
    let (ts, _) = ready(3);
    let url = req_plan_info(BASE, 101).url;
    ts.sales_web.answer(&url, &plan_answer());
    ts.sales_web.delay(&url, 300);
    let (a, b) = ts.run(async {
        tokio::join!(
            detail::detail(&ts.state, DetailKey::Plan(101)),
            detail::detail(&ts.state, DetailKey::Plan(101))
        )
    });
    assert_eq!(a.unwrap()["voice"], "기본제공");
    assert_eq!(b.unwrap()["voice"], "기본제공");
    assert_eq!(
        ts.sales_web.calls(&url),
        1,
        "같은 것을 동시에 물으면 한 번만"
    );
}
