//! 판매 ④ 계획 A Task 5: 단가표 계산(서버). 정답 표 `pc/test/price-calc.json`은 PC 계산 파일과 같이 써요.
//! 값은 모두 지어낸 것이에요.

use goodphone_server::price::calc::{quote, PriceReq};
use goodphone_server::price::data::Book;
use goodphone_server::price::store::Conf;
use serde_json::{json, Value};

fn golden() -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/price-calc.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn parts() -> (Book, i64, Conf) {
    let g = golden();
    (
        serde_json::from_value(g["book"].clone()).unwrap(),
        g["table_at"].as_i64().unwrap(),
        serde_json::from_value(g["conf"].clone()).unwrap(),
    )
}

fn req(v: Value) -> PriceReq {
    PriceReq::read(&v).expect("정답 표의 req는 맞는 모양")
}

#[test]
fn golden_cases_match() {
    let g = golden();
    let (book, at, conf) = parts();
    let cases = g["cases"].as_array().unwrap();
    assert!(cases.len() >= 15);
    for c in cases {
        let got = quote(
            &book,
            at,
            &conf,
            &req(c["req"].clone()),
            c["agency"].as_str().unwrap(),
        )
        .unwrap_or_else(|e| panic!("{}: {e}", c["name"]));
        assert_eq!(got, c["want"], "{}", c["name"]);
    }
}

fn base() -> Value {
    json!({"table_id": 12, "region": "서울", "car": "SK", "typ": "mnp", "row": 6,
           "unjoined": [], "conds": [], "plan_fee": 0})
}

#[test]
fn unknown_row_addon_region_or_car_is_err() {
    let (book, at, conf) = parts();
    let bad = |k: &str, v: Value| {
        let mut b = base();
        b[k] = v;
        quote(&book, at, &conf, &req(b), "가상대리점")
    };
    assert!(bad("row", json!(99)).is_err(), "없는 줄");
    assert!(
        bad("unjoined", json!(["가상부가K"])).is_err(),
        "다른 통신사 부가"
    );
    assert!(bad("region", json!("충청")).is_err(), "판에 없는 지역");
    let mut b = base();
    b["car"] = json!("KT");
    b["row"] = json!(8);
    assert!(
        quote(&book, at, &conf, &req(b), "가상대리점").is_err(),
        "그 통신사 이름이 없는 줄"
    );
    assert!(quote(&book, at, &conf, &req(base()), "가상대리점").is_ok());
}

#[test]
fn req_shape_checks() {
    assert!(PriceReq::read(&base()).is_some());
    let bad = |k: &str, v: Value| {
        let mut b = base();
        b[k] = v;
        PriceReq::read(&b)
    };
    // 서로 다른 이름 n개(같은 이름을 되풀이하면 '겹치는 이름' 검사에 먼저 걸려 개수 한도를 보지 못해요).
    let many = |n: usize| json!((0..n).map(|i| format!("가{i}")).collect::<Vec<_>>());
    for (k, v) in [
        ("table_id", json!(0)),
        ("table_id", json!("1")),
        ("region", json!("부산")),
        ("car", json!("SKT")),
        ("typ", json!("all")),
        ("row", json!(0)),
        ("row", json!(-1)),
        ("unjoined", json!("가상부가1")),
        ("unjoined", json!([1])),
        ("unjoined", json!(["가", "가"])),
        ("unjoined", many(31)),
        ("conds", many(31)),
        ("conds", json!(["가".repeat(81)])),
        ("conds", json!(["가", "가"])),
        ("conds", json!([""])),
        ("row", json!(1.5)),
        ("plan_fee", json!(-1)),
        ("plan_fee", json!(100_000_000)),
        ("zzz", json!(1)),
    ] {
        assert!(bad(k, v.clone()).is_none(), "{k} {v}");
    }
    // 한도 딱 30개(서로 다른 이름)는 받아요.
    for k in ["unjoined", "conds"] {
        let r = bad(k, many(30)).unwrap_or_else(|| panic!("{k} 30개"));
        let got = if k == "unjoined" { r.unjoined } else { r.conds };
        assert_eq!(got.len(), 30, "{k}");
    }
    let mut b = base();
    b.as_object_mut().unwrap().remove("conds");
    assert!(PriceReq::read(&b).is_none(), "여덟 칸 모두 있어야 해요");
    assert!(PriceReq::read(&json!([])).is_none());
}
