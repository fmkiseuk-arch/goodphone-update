//! 판매 ③ 계획 A Task 2: 위치표 검사와 장 지문(약속 0-1 · 0-2 · 1-1). 검사 정답은 화면과 함께 쓰는
//! `pc/test/forms-kit-check.json`이에요.

use goodphone_server::forms::kit::{self, KitFault};
use serde_json::{json, Value};

const KIT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/forms-kit.json"
));
const CASES: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/forms-kit-check.json"
));

/// 점 경로의 부모와 마지막 조각(숫자 조각은 배열 자리).
fn parent<'a>(root: &'a mut Value, path: &str) -> (&'a mut Value, String) {
    let parts: Vec<&str> = path.split('.').collect();
    let (last, head) = parts.split_last().unwrap();
    let mut cur = root;
    for p in head {
        cur = match cur {
            Value::Array(a) => &mut a[p.parse::<usize>().unwrap()],
            Value::Object(o) => o.get_mut(*p).unwrap_or_else(|| panic!("경로 {path}")),
            _ => panic!("경로 {path}"),
        };
    }
    (cur, (*last).to_string())
}

fn set(root: &mut Value, path: &str, v: Value) {
    let (p, last) = parent(root, path);
    match p {
        Value::Array(a) => a[last.parse::<usize>().unwrap()] = v,
        Value::Object(o) => {
            o.insert(last, v);
        }
        _ => panic!("경로 {path}"),
    }
}

fn del(root: &mut Value, path: &str) {
    let (p, last) = parent(root, path);
    match p {
        Value::Array(a) => {
            a.remove(last.parse::<usize>().unwrap());
        }
        Value::Object(o) => {
            o.remove(&last);
        }
        _ => panic!("경로 {path}"),
    }
}

fn fault_json(r: &Result<kit::KitInfo, KitFault>) -> Value {
    match r {
        Ok(_) => Value::Null,
        Err(f) => json!({"field": f.field, "msg": f.msg}),
    }
}

#[test]
fn check_matches_shared_cases() {
    let cases: Value = serde_json::from_str(CASES).unwrap();
    let base: Value = serde_json::from_str(KIT).unwrap();
    let list = cases["cases"].as_array().unwrap();
    assert!(list.len() > 30, "정답 줄이 30개 넘게");
    let mut seen = 0;
    for c in list {
        let name = c["name"].as_str().unwrap();
        if c.get("js_only").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let text = match c.get("raw").and_then(Value::as_str) {
            Some(raw) => raw.to_string(),
            None => {
                let mut v = base.clone();
                if let Some(s) = c.get("set").and_then(Value::as_object) {
                    for (p, x) in s {
                        set(&mut v, p, x.clone());
                    }
                }
                if let Some(d) = c.get("del").and_then(Value::as_array) {
                    for p in d {
                        del(&mut v, p.as_str().unwrap());
                    }
                }
                v.to_string()
            }
        };
        assert_eq!(fault_json(&kit::check(&text)), c["fault"], "{name}");
        seen += 1;
    }
    assert!(seen > 30);
}

#[test]
fn info_counts() {
    let info = kit::check(KIT).expect("바탕 위치표는 맞아요");
    assert_eq!(info.v, "t-1");
    assert_eq!(info.store_fmt, "굳폰 {매장}");
    assert_eq!(info.docs, 4);
    assert_eq!(info.pages, 5);
    assert_eq!(info.bgs.len(), 4, "같은 그림 둘은 하나");
    assert_eq!(info.ids.len(), 4);
    assert_eq!(info.fps["SKT_NEW"].len(), 2);
    assert_eq!(info.fps["SKBW_SUB"].len(), 1);
    for (path, id) in &info.bgs {
        assert_eq!(*id, kit::bg_id(path));
        assert!(info.ids.contains(id));
    }
    for fps in info.fps.values() {
        for fp in fps {
            assert_eq!(fp.len(), 16);
            assert!(fp
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        }
    }
}

#[test]
fn fp_stable_and_sensitive() {
    let page = json!(["t/a.jpg", [[1, 2, 3, 13, "", "model"]], {"top": 4, "if": "minor"}]);
    let same = json!(["t/a.jpg", [[1, 2, 3, 13, "", "model"]], {"if": "minor", "top": 4}]);
    let moved = json!(["t/a.jpg", [[1.5, 2, 3, 13, "", "model"]], {"top": 4, "if": "minor"}]);
    assert_eq!(kit::page_fp(&page), kit::page_fp(&page));
    assert_eq!(
        kit::page_fp(&page),
        kit::page_fp(&same),
        "장 설정 열쇠 차례는 상관없어요"
    );
    assert_ne!(
        kit::page_fp(&page),
        kit::page_fp(&moved),
        "칸 x를 0.5 옮기면 달라요"
    );
    // 글로 받은 위치표에서도 같아요(열쇠 차례가 달라도).
    let a = kit::check(KIT).unwrap();
    let mut v: Value = serde_json::from_str(KIT).unwrap();
    set(&mut v, "docs.SKBW_SUB.p.0.2", json!({"top": 40}));
    let b = kit::check(&v.to_string()).unwrap();
    assert_eq!(a.fps, b.fps);
}

#[test]
fn bg_id_is_sha256_hex() {
    let id = kit::bg_id("t/skt/a_01.jpg?260101");
    assert_eq!(id.len(), 64);
    assert!(id
        .bytes()
        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    assert_eq!(
        kit::bg_id("abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

/// 서식 `n`개 × 장 `p`장 × 칸 `k`개(서식 열쇠 `DA`·`DB`…).
fn big(n: usize, p: usize, k: usize, extra: usize) -> String {
    let item = json!([0, 0, 10, 13, "", "=a"]);
    let mut docs = serde_json::Map::new();
    for d in 0..n {
        let mut pages = Vec::new();
        for i in 0..p {
            let mut items = vec![item.clone(); k];
            if d == 0 && i == 0 {
                items.truncate(k - extra.min(k));
                items.extend(std::iter::repeat_n(item.clone(), extra * 2));
            }
            pages.push(json!([format!("t/{d}/{i}.jpg"), items]));
        }
        let key = format!("D{}", (b'A' + d as u8) as char);
        docs.insert(key, json!({"n": "시험", "car": "SKT", "p": pages}));
    }
    json!({"kind": "gp-forms", "v": "big", "store_fmt": "", "docs": docs, "rules": []}).to_string()
}

#[test]
fn counts_limits() {
    // 4 × 20 × 250 = 20,000칸은 돼요.
    let ok = kit::check(&big(4, 20, 250, 0)).expect("20,000칸");
    assert_eq!(ok.pages, 80);
    // 한 칸 더(첫 장만 251칸) → 모든 칸이 너무 많아요.
    let over = kit::check(&big(4, 20, 250, 1)).unwrap_err();
    assert_eq!((over.field.as_str(), over.msg), ("docs", "너무 많아요"));
}
