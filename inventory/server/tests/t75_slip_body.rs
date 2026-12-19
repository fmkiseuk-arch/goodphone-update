//! 판매 ② 계획 A Task 2: 접수 몸 읽기(약속 1-1의 1번)와 검사(3·4번). 정답 파일 `pc/test/slip-check.json`은
//! 화면(`slip-fields.test.mjs`)과 같이 써요.

use goodphone_server::slip::body::{
    check, minor_as_adult, norm_serial, parse, phone_shape, rrn_ok, Cust,
};
use serde_json::{json, Value};

const CASES: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/slip-check.json"
));

fn fixture() -> Value {
    serde_json::from_str(CASES).expect("정답 파일 JSON")
}

/// 정답 파일의 `patch`를 바탕 몸에 입혀요. `"@wired"`처럼 통째로 바꾸는 것을 먼저, 점 경로를 다음에 해요.
fn apply(fx: &Value, patch: &Value) -> Value {
    let mut body = fx["base"].clone();
    let p = patch.as_object().unwrap();
    for (k, v) in p.iter().filter(|(k, _)| !k.contains('.')) {
        let v = match v.as_str() {
            Some(name) if name.starts_with('@') => fx[&name[1..]].clone(),
            _ => v.clone(),
        };
        body[k.as_str()] = v;
    }
    for (k, v) in p.iter().filter(|(k, _)| k.contains('.')) {
        let (a, b) = k.split_once('.').unwrap();
        body[a][b] = v.clone();
    }
    body
}

fn bad_field(v: Value) -> String {
    let err = parse(&v).err().expect("거절해야 해요");
    let j = err.body();
    assert_eq!(j["error"]["code"], "bad_request");
    j["error"]["field"].as_str().unwrap_or("").to_string()
}

#[test]
fn check_matches_shared_cases() {
    let fx = fixture();
    let cases = fx["cases"].as_array().unwrap();
    assert!(cases.len() >= 30, "정답이 서른 줄은 넘어요");
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let body = apply(&fx, &c["patch"]);
        let b = parse(&body).unwrap_or_else(|e| panic!("{name}: 읽기 실패 {:?}", e.body()));
        let got = check(&b).map(|(f, m)| json!({"field": f, "msg": m}));
        let want = if c["fault"].is_null() {
            None
        } else {
            Some(c["fault"].clone())
        };
        assert_eq!(got, want, "{name}");
    }
}

#[test]
fn parse_keeps_values() {
    let fx = fixture();
    let b = parse(&fx["base"]).unwrap();
    assert_eq!(b.req, "7d0c2a8e-5b1f-4c3d-9e6a-1f2b3c4d5e6f");
    assert_eq!(b.sale.plan_full, "5GX 프라임(T 우주)");
    assert_eq!(b.sale.p, 955_000);
    assert_eq!(b.sale.card_amt, 0);
    assert_eq!(b.cust.name, "홍시험");
    assert_eq!(b.deal.serial, "1234567");
    assert!(b.as_who.is_none());
    assert!(!b.dup_ok);
    let mut v = fx["base"].clone();
    v["as"] = json!({"place_id": 3, "seller": "김시험"});
    v["dup_ok"] = json!(true);
    let b = parse(&v).unwrap();
    let a = b.as_who.unwrap();
    assert_eq!((a.place_id, a.seller.as_str()), (3, "김시험"));
    assert!(b.dup_ok);
}

#[test]
fn parse_missing_keys_are_defaults() {
    let mut v = fixture()["base"].clone();
    v["deal"].as_object_mut().unwrap().remove("memo");
    v["deal"].as_object_mut().unwrap().remove("cash_in");
    let b = parse(&v).unwrap();
    assert_eq!(b.deal.memo, "");
    assert_eq!(b.deal.cash_in, 0);
}

#[test]
fn parse_rejects_unknown_field() {
    let fx = fixture();
    let mut v = fx["base"].clone();
    v["cust"]["nick"] = json!("x");
    assert_eq!(bad_field(v), "cust.nick");
    let mut v = fx["base"].clone();
    v["sale"]["total"] = json!(1);
    assert_eq!(bad_field(v), "sale.total");
    let mut v = fx["base"].clone();
    v["extra"] = json!(1);
    assert_eq!(bad_field(v), "extra");
}

#[test]
fn parse_rejects_wrong_kinds() {
    let fx = fixture();
    let mut v = fx["base"].clone();
    v["sale"]["price"] = json!("1155000");
    assert_eq!(bad_field(v), "sale.price");
    let mut v = fx["base"].clone();
    v["deal"]["serial_later"] = json!("yes");
    assert_eq!(bad_field(v), "deal.serial_later");
    let mut v = fx["base"].clone();
    v["req"] = json!("not-a-uuid");
    assert_eq!(bad_field(v), "req");
    let mut v = fx["base"].clone();
    v["cust"]["kind"] = json!("단체");
    assert_eq!(bad_field(v), "cust.kind");
    let mut v = fx["base"].clone();
    v["sale"]["sk"] = json!("태블릿");
    assert_eq!(bad_field(v), "sale.sk");
    let mut v = fx["base"].clone();
    v["sale"]["pay"] = json!("카드");
    assert_eq!(bad_field(v), "sale.pay");
    let mut v = fx["base"].clone();
    v["sale"]["dc"] = json!("선약36");
    assert_eq!(bad_field(v), "sale.dc");
    let mut v = fx["base"].clone();
    v["cust"] = json!("홍시험");
    assert_eq!(bad_field(v), "cust");
}

#[test]
fn parse_rejects_control_char() {
    let mut v = fixture()["base"].clone();
    v["cust"]["name"] = json!("홍\u{7}시험");
    assert_eq!(bad_field(v), "cust.name");
    // 줄바꿈은 받아요(메모 여러 줄).
    let mut v = fixture()["base"].clone();
    v["deal"]["memo"] = json!("첫 줄\n둘째 줄");
    assert!(parse(&v).is_ok());
}

#[test]
fn parse_rejects_too_long() {
    let mut v = fixture()["base"].clone();
    v["cust"]["name"] = json!("가".repeat(41));
    assert_eq!(bad_field(v), "cust.name");
    let mut v = fixture()["base"].clone();
    v["deal"]["memo"] = json!("가".repeat(501));
    assert_eq!(bad_field(v), "deal.memo");
    let mut v = fixture()["base"].clone();
    v["deal"]["memo"] = json!("가".repeat(500));
    assert!(parse(&v).is_ok());
}

#[test]
fn parse_rejects_money_out_of_range() {
    for (k, x) in [
        ("price", json!(-1)),
        ("price", json!(100_000_000)),
        ("P", json!(1.5)),
    ] {
        let mut v = fixture()["base"].clone();
        v["sale"][k] = x;
        assert_eq!(bad_field(v), format!("sale.{k}"));
    }
    let mut v = fixture()["base"].clone();
    v["deal"]["cash_in"] = json!(100_000_000);
    assert_eq!(bad_field(v), "deal.cash_in");
    let mut v = fixture()["base"].clone();
    v["sale"]["price"] = json!(99_999_999);
    assert!(parse(&v).is_ok());
}

#[test]
fn parse_as_shape() {
    let fx = fixture();
    let mut v = fx["base"].clone();
    v["as"] = json!({"place_id": "3", "seller": "김시험"});
    assert_eq!(bad_field(v), "as.place_id");
    let mut v = fx["base"].clone();
    v["as"] = json!(null);
    assert!(parse(&v).unwrap().as_who.is_none());
}

#[test]
fn norm_serial_cases() {
    assert_eq!(norm_serial(" r58-n12 ").as_deref(), Some("R58N12"));
    assert_eq!(norm_serial("1234567").as_deref(), Some("1234567"));
    assert_eq!(norm_serial("123"), None);
    assert_eq!(norm_serial(&"A".repeat(21)), None);
    assert_eq!(norm_serial("가나다라"), None);
    assert_eq!(norm_serial(""), None);
}

#[test]
fn phone_shape_cases() {
    assert_eq!(phone_shape("01000000000").as_deref(), Some("010-0000-0000"));
    assert_eq!(
        phone_shape("010 0000 0000").as_deref(),
        Some("010-0000-0000")
    );
    assert_eq!(phone_shape("0212345678").as_deref(), Some("02-1234-5678"));
    assert_eq!(phone_shape("021234567").as_deref(), Some("02-123-4567"));
    assert_eq!(phone_shape("0311234567").as_deref(), Some("031-123-4567"));
    assert_eq!(phone_shape("031123456"), None);
    assert_eq!(phone_shape("1012345678"), None);
    assert_eq!(phone_shape("010-0000-000a"), None);
}

#[test]
fn rrn_cases() {
    assert!(rrn_ok("900101-1000000", false));
    assert!(rrn_ok("9001011000000", false));
    assert!(!rrn_ok("900100-1000000", false));
    assert!(!rrn_ok("901301-1000000", false));
    assert!(rrn_ok("000229-3000000", false), "2000년은 윤년");
    assert!(!rrn_ok("000229-1000000", false), "1900년은 윤년이 아니에요");
    assert!(!rrn_ok("900101-0000000", false));
    assert!(rrn_ok("110111-0000000", true));
    assert!(!rrn_ok("11011-0000000", true));
}

/// 전체 점검 SLIP-5: 구분은 개인인데 주민번호로는 만 19세가 안 된 손님(화면 `minorAsAdult`와 같은 규칙).
#[test]
fn minor_as_adult_cases() {
    let c = |kind: &str, rrn: &str| Cust {
        kind: kind.into(),
        rrn: rrn.into(),
        ..Cust::default()
    };
    // 2010-05-05생: 2026-12-19에 만 16세.
    assert!(minor_as_adult(&c("개인", "100505-3000000"), "2026-12-19"));
    assert!(minor_as_adult(&c("개인", "1005054000000"), "2026-12-19"));
    // 어른 · 구분을 이미 미성년자로 고름 · 법인.
    assert!(!minor_as_adult(&c("개인", "900101-1000000"), "2026-12-19"));
    assert!(!minor_as_adult(
        &c("미성년자", "100505-3000000"),
        "2026-12-19"
    ));
    assert!(!minor_as_adult(&c("법인", "100505-3000000"), "2026-12-19"));
    // 만 19세 생일 전날까지는 미성년자, 생일부터는 아니에요(2007-12-20생).
    assert!(minor_as_adult(&c("개인", "071220-3000000"), "2026-12-19"));
    assert!(!minor_as_adult(&c("개인", "071220-3000000"), "2026-12-20"));
    // 7번째 자리로 세기를 정해요: 1·2·5·6은 1900년대라 어른, 7·8(외국인)은 2000년대.
    assert!(!minor_as_adult(&c("개인", "100505-1000000"), "2026-12-19"));
    assert!(minor_as_adult(&c("개인", "100505-7000000"), "2026-12-19"));
    // 주민번호나 날짜를 못 읽으면 아니에요.
    assert!(!minor_as_adult(&c("개인", "100505-300000"), "2026-12-19"));
    assert!(!minor_as_adult(&c("개인", "101305-3000000"), "2026-12-19"));
    assert!(!minor_as_adult(&c("개인", "100505-3000000"), ""));
    assert!(!minor_as_adult(&c("개인", "100505-3000000"), "2026/12/19"));
}
