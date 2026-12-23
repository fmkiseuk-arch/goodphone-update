//! Task 2: 통신 층 · 답 나누기(약속 0-3) · 폰 시계 차이.
mod support;

use goodphone_client::http::{shown, sort_batch, sort_photo, special, Api, Key, Sort, Special, Timeouts, NOT_JSON_MESSAGE, SERVER_DOWN_MESSAGE};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use support::stub::{closed_base, Reply, Stub, TestClock};

const B: &str = "0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11";

fn api(base: &str) -> Api {
    Api::new(base, Timeouts::default(), Arc::new(TestClock::at(1_000_000)))
}

fn one(reply: Reply) -> (Stub, Api) {
    let s = Stub::start(vec![reply]);
    let a = api(&s.base());
    (s, a)
}

fn err(status: u16, code: &str) -> Reply {
    Reply::json(status, json!({"error":{"code":code,"message":"m"}}))
}

#[test]
fn every_request_carries_the_three_headers() {
    let s = Stub::start(vec![
        Reply::json(200, json!({})),
        Reply::json(200, json!({})),
        Reply::json(200, json!({})),
        Reply::json(200, json!({"stored":true})),
    ]);
    let a = api(&s.base());
    let k = Key("gp1_x".into());
    a.get("/api/v1/me", Some(&k));
    a.get("/api/v1/hello", None);
    a.post("/api/v1/check", Some(&k), &json!({"a":1}), false);
    let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];
    a.put_jpeg("/api/v1/photos/abc", &k, &jpeg);
    let seen = s.seen();
    assert_eq!(seen.len(), 4);
    assert_eq!(seen[0].path, "/api/v1/me");
    assert_eq!(seen[0].header("authorization"), Some("Bearer gp1_x"));
    for r in &seen {
        assert_eq!(r.header("x-gp-app-version"), Some("0.7.5"));
        assert_eq!(r.header("user-agent"), Some("goodphone-inventory/0.7.5 (Android)"));
    }
    assert_eq!(seen[1].header("authorization"), None);
    assert_eq!(seen[2].method, "POST");
    assert!(seen[2].header("content-type").unwrap().starts_with("application/json"));
    assert_eq!(seen[2].json(), json!({"a":1}));
    assert_eq!(seen[3].method, "PUT");
    assert_eq!(seen[3].header("content-type"), Some("image/jpeg"));
    assert_eq!(seen[3].body, jpeg);
}

#[test]
fn batch_answers_sort_in_contract_order() {
    let body = json!({"batch_id": B});
    let closed = api(&closed_base());
    assert_eq!(sort_batch(&closed.post("/api/v1/batches", None, &body, false), B), Sort::Sending);

    let cases: Vec<(Reply, Sort)> = vec![
        (Reply::text(200, "text/html", "<html>wifi login</html>"), Sort::Sending),
        (Reply::text(403, "text/html", "<html>cloudflare</html>"), Sort::Sending),
        (Reply::json(200, json!({"batch_id":"다른 값","state":"pending","receipt":{"sig":"x"}})), Sort::Sending),
        (Reply::json(200, json!({"batch_id":B,"state":"pending"})), Sort::Sending),
        (Reply::json(200, json!({"batch_id":B,"state":"pending","receipt":{"sig":"s"}})), Sort::Received),
        (err(408, "busy"), Sort::Sending),
        (err(429, "busy"), Sort::Sending),
        (err(500, "busy"), Sort::Sending),
        (err(503, "busy"), Sort::Sending),
        (err(409, "batch_blocked"), Sort::NeedsFix { code: "batch_blocked".into(), message: "m".into() }),
    ];
    for (i, (reply, want)) in cases.into_iter().enumerate() {
        let (_s, a) = one(reply);
        assert_eq!(sort_batch(&a.post("/api/v1/batches", None, &body, false), B), want, "경우 {i}");
    }

    let (s, a) = one(Reply::text(302, "text/html", "").header("Location", "https://login.example.com"));
    assert_eq!(sort_batch(&a.post("/api/v1/batches", None, &body, false), B), Sort::Sending);
    assert_eq!(s.seen().len(), 1, "넘겨주기를 따라가면 안 돼요");
}

#[test]
fn photo_answers_sort() {
    let k = Key("gp1_x".into());
    let (_s, a) = one(Reply::json(200, json!({"stored":true})));
    assert_eq!(sort_photo(&a.put_jpeg("/api/v1/photos/x", &k, b"\xFF\xD8\xFF")), Sort::Received);
    let (_s, a) = one(Reply::json(200, json!({"stored":false})));
    assert_eq!(sort_photo(&a.put_jpeg("/api/v1/photos/x", &k, b"\xFF\xD8\xFF")), Sort::Sending);
    let (_s, a) = one(err(409, "photo_not_wanted"));
    assert_eq!(
        sort_photo(&a.put_jpeg("/api/v1/photos/x", &k, b"\xFF\xD8\xFF")),
        Sort::NeedsFix { code: "photo_not_wanted".into(), message: "m".into() }
    );
}

#[test]
fn timeout_is_sending() {
    let s = Stub::start(vec![Reply::json(200, json!({"batch_id":B})).delay_ms(1_000)]);
    let t = Timeouts { request: Duration::from_millis(300), ..Timeouts::default() };
    let a = Api::new(&s.base(), t, Arc::new(TestClock::at(0)));
    let ans = a.post("/api/v1/batches", None, &json!({}), false);
    assert_eq!(ans.status, None);
    assert_eq!(sort_batch(&ans, B), Sort::Sending);
}

#[test]
fn offset_only_from_counting_answers() {
    let e = "5f3a9c0e1b2d4f6a8c7e9d0b1a2f3c4d";
    let (_s, a) = one(Reply::json(200, json!({})).epoch(e).now(1_005_000));
    let ans = a.get("/api/v1/me", None);
    assert_eq!(ans.offset_ms(false), Some(5_000));
    assert_eq!(ans.offset_ms(true), None);
    assert_eq!(ans.epoch.as_deref(), Some(e));

    let (_s, a) = one(err(503, "not_active").epoch(e).now(1_005_000));
    assert_eq!(a.get("/api/v1/me", None).offset_ms(false), None);
    let (_s, a) = one(Reply::json(200, json!({})).now(1_005_000));
    assert_eq!(a.get("/api/v1/me", None).offset_ms(false), None);
    let (_s, a) = one(Reply::text(200, "text/html", "<html></html>").epoch(e).now(1_005_000));
    assert_eq!(a.get("/api/v1/me", None).offset_ms(false), None);
}

#[test]
fn specials_and_defaults() {
    assert_eq!(special("app_too_old"), Special::TooOld);
    assert_eq!(special("unauthorized"), Special::Login);
    assert_eq!(special("need_person"), Special::Login);
    assert_eq!(special("not_working"), Special::ResendAsIs);
    assert_eq!(special("place_unmapped"), Special::ResendAsIs);
    for c in ["batch_blocked", "bad_number", "bad_carrier", "bad_request", "too_large"] {
        assert_eq!(special(c), Special::MustEdit, "{c}");
    }
    assert_eq!(special("forbidden"), Special::Other);
    let t = Timeouts::default();
    assert_eq!(t.connect, Duration::from_secs(10));
    assert_eq!(t.request, Duration::from_secs(30));
    assert_eq!(t.photo, Duration::from_secs(120));
    assert_eq!(t.login, Duration::from_secs(60));
}

#[test]
fn shown_keeps_server_text() {
    let (_s, a) = one(Reply::json(429, json!({"error":{"code":"login_locked","message":"잠겼어요","retry_after_s":540}})));
    let sh = shown(&a.post("/api/v1/login", None, &json!({}), true));
    assert_eq!(sh.code, "login_locked");
    assert_eq!(sh.message, "잠겼어요");
    assert_eq!(sh.retry_after_s, Some(540));
    let closed = api(&closed_base());
    assert_eq!(shown(&closed.get("/api/v1/hello", None)).code, "offline");
    // 와이파이 로그인 쪽(200 HTML · 다른 데로 보내기)은 와이파이 글이에요.
    for wifi in [Reply::text(200, "text/html", "<html>wifi login</html>"), Reply::text(302, "text/html", "").header("Location", "https://login.example.com")] {
        let (_s, a) = one(wifi);
        let sh = shown(&a.get("/api/v1/me", None));
        assert_eq!(sh.code, "not_json");
        assert_eq!(sh.message, NOT_JSON_MESSAGE);
    }
    // CFREAL-5: 클라우드플레어가 앱을 막은 쪽(403 · 429 HTML)은 와이파이 탓이 아니에요. 매장마다 와이파이를 보지 말고 관리자에게 알리라고 해요.
    // 코드는 그대로 `not_json`이고, 묶음은 그대로 보내는 중이에요(풀리면 저절로 가요).
    for status in [403, 429] {
        let page = Reply::text(status, "text/html; charset=UTF-8", "<html>Just a moment...</html>");
        let (_s, a) = one(page.header("cf-mitigated", "challenge").header("Server", "cloudflare"));
        let ans = a.post("/api/v1/batches", None, &json!({ "batch_id": B }), false);
        let sh = shown(&ans);
        assert_eq!(sh.code, "not_json", "{status}");
        assert_eq!(sh.message, "서버 앞의 클라우드플레어가 앱을 막았어요. 와이파이 문제가 아니에요. 관리자에게 알려 주세요", "{status}");
        assert_eq!(sort_batch(&ans, B), Sort::Sending, "{status}");
    }
    // 우리 서버가 JSON으로 준 403은 서버 글 그대로예요.
    let (_s, a) = one(Reply::json(403, json!({"error":{"code":"forbidden","message":"볼 수 없어요"}})));
    let sh = shown(&a.get("/api/v1/me", None));
    assert_eq!((sh.code.as_str(), sh.message.as_str()), ("forbidden", "볼 수 없어요"));
    // APPSALES-5: 서버 PC가 꺼졌거나 다시 켜지는 중이면 터널이 HTML 오류 쪽(502·530)을 줘요. 와이파이가 아니라 서버 PC를 보라고 해요.
    // 코드는 그대로 `not_json`이에요(화면이 '받았는지 모름'으로 다뤄요).
    for status in [500, 502, 503, 530] {
        let (_s, a) = one(Reply::text(status, "text/html", "<html>bad gateway</html>"));
        let sh = shown(&a.get("/api/v1/me", None));
        assert_eq!(sh.code, "not_json", "{status}");
        assert_eq!(sh.message, SERVER_DOWN_MESSAGE, "{status}");
        assert!(sh.message.contains("서버 PC") && !sh.message.contains("와이파이"), "{status}: {}", sh.message);
    }
    // 우리 서버가 JSON으로 준 5xx(잠깐 멈춤)는 서버 글 그대로예요.
    let (_s, a) = one(Reply::json(503, json!({"error":{"code":"moving","message":"잠시 멈췄어요"}})));
    let sh = shown(&a.get("/api/v1/me", None));
    assert_eq!((sh.code.as_str(), sh.message.as_str()), ("moving", "잠시 멈췄어요"));
}
