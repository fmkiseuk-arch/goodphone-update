//! 판매 ① 계획 3B Task 8: 상세(6시간 기억, 빈 답은 1시간, 실패는 기억 안 함)와 그림(등록된 번호만, 처음
//! 달라고 할 때 받아 보관, 실패 10분 기억, 같은 번호는 한 번만 받기).

use goodphone_server::sales::detail::{self, req_plan_info, req_wired_info, DetailKey};
use goodphone_server::sales::fetch::{self, req_cards, req_device_info, Why};
use goodphone_server::sales::img;
use goodphone_server::sales::store;
use goodphone_server::sales::web::{img_id, WebErr};
use goodphone_server::testkit::{zn, TestServer};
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
    let url = req_wired_info(BASE, "SKB", "없는-키").url;
    ts.sales_web.answer(&url, r#"{"data":{}}"#);
    let key = || DetailKey::Wired("SKB".into(), "없는-키".into());
    assert_eq!(ask(&ts, key()).unwrap(), Value::Null);
    ts.clock.add(59 * MIN);
    assert_eq!(ask(&ts, key()).unwrap(), Value::Null);
    assert_eq!(ts.sales_web.calls(&url), 1, "빈 답은 1시간 기억");
    ts.clock.add(2 * MIN);
    assert_eq!(ask(&ts, key()).unwrap(), Value::Null);
    assert_eq!(ts.sales_web.calls(&url), 2);

    // 유선 상세는 채널 수를 세요.
    let url = req_wired_info(BASE, "KT", "tv-1").url;
    ts.sales_web.answer(
        &url,
        &json!({"data": {"contents": "<p>실시간 채널 236개</p><br>안내"}}).to_string(),
    );
    let d = ask(&ts, DetailKey::Wired("KT".into(), "tv-1".into())).unwrap();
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
