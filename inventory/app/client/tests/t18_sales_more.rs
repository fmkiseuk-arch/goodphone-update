//! 판매 ① 계획 3D Task 3: 상담 상세(`sales/detail`) · 그림(`sales/img/{img}`, 폰에 두고 `data:` 주소로) ·
//! 즐겨찾기(이 폰에만). 값은 모두 지어낸 것이에요.
mod support;

use goodphone_client::sales::base64;
use goodphone_client::session::AppCore;
use goodphone_client::APP_VERSION;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;
use support::app::{logged_in, stub_core};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::TempDir;

const PNG_SIG: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

fn core_at(base: &str, dir: &Path) -> AppCore {
    stub_core(base, dir, TestClock::at(T0))
}

fn params(kv: &[(&str, &str)]) -> BTreeMap<String, String> {
    kv.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

/// `n`마다 다른 PNG 머리 바이트.
fn png(n: u32) -> Vec<u8> {
    let mut b = PNG_SIG.to_vec();
    b.extend_from_slice(&n.to_be_bytes());
    b
}

/// `n`마다 다른 64자 소문자 16진 번호.
fn img_no(n: u32) -> String {
    format!("{:064x}", 0xabc0_0000_u64 + n as u64)
}

fn err_json(status: u16, code: &str) -> Reply {
    Reply::json(status, json!({"error": {"code": code, "message": format!("{code} 글")}}))
}

fn img_files(dir: &Path) -> usize {
    std::fs::read_dir(dir.join("sales/img"))
        .map(|rd| {
            rd.flatten()
                .map(|d| std::fs::read_dir(d.path()).map(|x| x.flatten().count()).unwrap_or(0))
                .sum()
        })
        .unwrap_or(0)
}

#[test]
fn base64_known() {
    assert_eq!(base64(b""), "");
    assert_eq!(base64(b"M"), "TQ==");
    assert_eq!(base64(b"Ma"), "TWE=");
    assert_eq!(base64(b"Man"), "TWFu");
    let all: Vec<u8> = (0..=255u8).collect();
    assert_eq!(base64(&all).len(), 344);
    assert!(base64(&all).starts_with("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4v"));
    assert!(base64(&all).ends_with("+/w=="));
}

#[test]
fn detail_plan() {
    let t = TempDir::new();
    let d = json!({"voice": "무제한", "sms": "기본제공", "data_text": "110GB", "video": "", "txt": "설명"});
    let s = Stub::start(vec![
        Reply::json(200, json!({"detail": d})),
        err_json(503, "sales_detail_down"),
        Reply::json(200, json!({"detail": null})),
    ]);
    let core = core_at(&s.base(), t.path());
    assert_eq!(core.sales_detail("plan", &params(&[("id", "2901")])).unwrap(), d);
    assert_eq!(s.seen()[0].path, "/api/v1/sales/detail?kind=plan&id=2901");

    for (kind, p) in [("zzz", params(&[("id", "1")])), ("plan", params(&[])), ("plan", params(&[("id", "")])),
        ("plan", params(&[("id", "1"), ("code", "x")])), ("device", params(&[("car", "SKT")]))]
    {
        let e = core.sales_detail(kind, &p).unwrap_err();
        assert_eq!(e.code, "bad_request", "{kind} {p:?}");
        assert_eq!(e.message, "물어볼 값이 이상해요");
    }
    assert_eq!(s.seen().len(), 1, "이상한 물음은 서버를 부르지 않아요");

    let e = core.sales_detail("plan", &params(&[("id", "2902")])).unwrap_err();
    assert_eq!(e.code, "sales_detail_down");
    assert_eq!(core.sales_detail("plan", &params(&[("id", "2903")])).unwrap(), Value::Null);
}

#[test]
fn detail_device_query() {
    let t = TempDir::new();
    let s = Stub::start(vec![Reply::json(200, json!({"detail": {"name": "시험폰"}})), Reply::json(200, json!({"detail": null}))]);
    let core = core_at(&s.base(), t.path());
    core.sales_detail("device", &params(&[("code", "SM-S931N"), ("car", "SKT")])).unwrap();
    assert_eq!(s.seen()[0].path, "/api/v1/sales/detail?kind=device&car=SKT&code=SM-S931N");
    core.sales_detail("wired", &params(&[("wcar", "KT"), ("key", "인터넷 1G")])).unwrap();
    assert_eq!(s.seen()[1].path, "/api/v1/sales/detail?kind=wired&key=%EC%9D%B8%ED%84%B0%EB%84%B7%201G&wcar=KT");
}

#[test]
fn img_fetch_store_reuse() {
    let t = TempDir::new();
    let s = Stub::start(vec![Reply::bytes(200, "image/png", png(1))]);
    let core = core_at(&s.base(), t.path());
    let no = img_no(1);
    let url = core.sales_img(&no).unwrap().expect("그림");
    assert_eq!(url, format!("data:image/png;base64,{}", base64(&png(1))));
    assert_eq!(s.seen()[0].path, format!("/api/v1/sales/img/{no}"));
    let again = core.sales_img(&no).unwrap().expect("그림");
    assert_eq!(again, url);
    assert_eq!(s.seen().len(), 1, "두 번째는 폰에서 읽어요");
    assert!(t.path().join(format!("sales/img/{}/{no}", &no[..2])).is_file());
}

#[test]
fn img_kinds() {
    let t = TempDir::new();
    let jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 1];
    let gif = b"GIF89a\x01\x00".to_vec();
    let webp = b"RIFF\x00\x00\x00\x00WEBPVP8 ".to_vec();
    let s = Stub::start(vec![
        Reply::bytes(200, "image/jpeg", jpeg.clone()),
        Reply::bytes(200, "image/gif", gif.clone()),
        Reply::bytes(200, "image/webp", webp.clone()),
    ]);
    let core = core_at(&s.base(), t.path());
    assert!(core.sales_img(&img_no(1)).unwrap().unwrap().starts_with("data:image/jpeg;base64,"));
    assert!(core.sales_img(&img_no(2)).unwrap().unwrap().starts_with("data:image/gif;base64,"));
    assert!(core.sales_img(&img_no(3)).unwrap().unwrap().starts_with("data:image/webp;base64,"));
}

#[test]
fn img_bad() {
    let t = TempDir::new();
    let s = Stub::start(vec![
        err_json(404, "not_found"),
        Reply::text(200, "text/html", "<html>와이파이 로그인</html>"),
    ]);
    let core = core_at(&s.base(), t.path());
    let short = &img_no(1)[..63];
    assert_eq!(core.sales_img(short).unwrap_err().code, "bad_request");
    assert_eq!(core.sales_img(&img_no(1).to_uppercase()).unwrap_err().code, "bad_request");
    assert_eq!(s.seen().len(), 0);
    assert_eq!(core.sales_img(&img_no(1)).unwrap(), None, "404는 그림 없음");
    assert_eq!(core.sales_img(&img_no(2)).unwrap(), None, "그림이 아닌 답");
    assert_eq!(img_files(t.path()), 0, "그림이 아니면 폰에 두지 않아요");

    let t2 = TempDir::new();
    let off = core_at(&closed_base(), t2.path());
    assert_eq!(off.sales_img(&img_no(1)).unwrap_err().code, "offline");
}

#[test]
fn img_errors_observed() {
    let t = TempDir::new();
    let s = Stub::start(vec![err_json(503, "writes_stopped"), err_json(403, "app_too_old"), err_json(401, "unauthorized")]);
    let core = core_at(&s.base(), t.path());
    assert_eq!(core.sales_img(&img_no(1)).unwrap_err().code, "writes_stopped");
    assert_eq!(img_files(t.path()), 0);
    assert!(core.sales_img(&img_no(2)).is_err());
    assert_eq!(core.store().local().update_needed.as_deref(), Some(APP_VERSION), "다른 부름과 같이 업데이트 표시");
    assert!(core.sales_img(&img_no(3)).is_err());
    assert!(core.store().keys().device.is_none(), "401이면 그 열쇠를 버려요");
    assert_eq!(core.calls("GET"), 3);
}

#[test]
fn img_cap() {
    let t = TempDir::new();
    let s = Stub::start((0..301).map(|n| Reply::bytes(200, "image/png", png(n))).collect());
    let core = core_at(&s.base(), t.path());
    for n in 0..301 {
        assert!(core.sales_img(&img_no(n)).unwrap().is_some(), "{n}");
    }
    assert_eq!(img_files(t.path()), 300);
    let first = img_no(0);
    assert!(!t.path().join(format!("sales/img/{}/{first}", &first[..2])).exists(), "가장 먼저 받은 그림을 지워요");
    let last = img_no(300);
    assert!(t.path().join(format!("sales/img/{}/{last}", &last[..2])).exists());
}

#[test]
fn favs_roundtrip() {
    let t = TempDir::new();
    let core = core_at(&closed_base(), t.path());
    assert_eq!(core.sales_favs(), json!([]));
    let list = json!([{"id": "a", "name": "갤럭시 기본", "o": {"car": "SKT"}}]);
    assert_eq!(core.sales_favs_put(&list).unwrap(), list);
    assert_eq!(core.sales_favs(), list);

    let long = "가".repeat(41);
    let many: Vec<Value> = (0..101).map(|i| json!({"id": format!("f{i}"), "name": "이름", "o": {}})).collect();
    let fat = json!([{"id": "b", "name": "큰 것", "o": {"x": "가".repeat(70_000)}}]);
    for bad in [
        json!([{"id": "a", "name": long, "o": {}}]),
        json!([{"id": "a", "name": "", "o": {}}]),
        json!([{"id": "a".repeat(41), "name": "이름", "o": {}}]),
        json!([{"id": "a", "name": "이름", "o": []}]),
        json!([{"name": "이름", "o": {}}]),
        json!({"id": "a"}),
        Value::Array(many),
        fat,
    ] {
        let e = core.sales_favs_put(&bad).unwrap_err();
        assert_eq!(e.code, "bad_request");
        assert_eq!(e.message, "즐겨찾기를 저장하지 못했어요");
    }
    assert_eq!(core.sales_favs(), list, "앞 목록 그대로");

    std::fs::write(t.path().join("sales/fav.json"), b"[{\"id\"").unwrap();
    assert_eq!(core.sales_favs(), json!([]), "깨진 파일은 빈 목록");
}

#[test]
fn real_server_img() {
    let t = TempDir::new();
    let mut kit = Kit::start(&[]);
    kit.cmd("seed sales_demo");
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let v = core.sales_sync(None, None);
    let img = v["snap"]["colors"]
        .as_object()
        .expect("colors")
        .values()
        .flat_map(|rows| rows.as_array().cloned().unwrap_or_default())
        .find_map(|row| row[1].as_str().filter(|s| !s.is_empty()).map(str::to_string))
        .expect("그림 번호가 있는 색상");
    let url = core.sales_img(&img).unwrap().expect("그림");
    assert!(url.starts_with("data:image/png;base64,"), "{}", &url[..30.min(url.len())]);
    kit.quit();
}
