//! 칸 위치표 검사와 장 지문(판매 ③ 약속 0-1 · 0-2 · 1-1). 화면 `forms-kit.js`의 `checkKit`과 **같은 차례**로 보고,
//! 처음 걸린 것 하나만 돌려줘요. 차례와 정답은 둘이 함께 쓰는 `pc/test/forms-kit-check.json`에 있어요.
//! 서버는 모양·한도만 봐요(조건 안의 정규식은 화면이 열어 봐요). 오류 글에 칸 값을 넣지 않아요(약속 1-11).

use crate::ids;
use crate::limits::{
    FORMS_COL_MAX, FORMS_DOCS_MAX, FORMS_DOC_PAGES_MAX, FORMS_FMT_MAX, FORMS_ITEMS_MAX,
    FORMS_K_MAX, FORMS_NAME_MAX, FORMS_ONLY_MAX, FORMS_PAGES_MAX, FORMS_PAGE_ITEMS_MAX,
    FORMS_PATH_MAX, FORMS_RULES_MAX, FORMS_V_MAX,
};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

/// 위치표 파일의 `kind`.
pub const KIND: &str = "gp-forms";
/// 통신사(모바일 셋 + 유선 셋, 약속 0-1).
pub const CARS: [&str; 6] = ["SKT", "KT", "LGUPLUS", "WSKB", "WKT", "WLGUPLUS"];

pub const MSG_KIND: &str = "위치표 파일이 아니에요";
pub const MSG_UNKNOWN: &str = "모르는 열쇠예요";
pub const MSG_NEED: &str = "꼭 있어야 해요";
pub const MSG_SHAPE: &str = "모양이 틀렸어요";
pub const MSG_LONG: &str = "너무 길어요";
pub const MSG_MANY: &str = "너무 많아요";
pub const MSG_RANGE: &str = "범위를 벗어났어요";
pub const MSG_PATH: &str = "그림 경로가 틀렸어요";
pub const MSG_NO_DOC: &str = "없는 서식이에요";
pub const MSG_CAR: &str = "통신사가 서식과 달라요";

const TOP_KEYS: [&str; 5] = ["kind", "v", "store_fmt", "docs", "rules"];
const DOC_KEYS: [&str; 5] = ["n", "car", "youth", "only", "p"];
const PAGE_SET_KEYS: [&str; 2] = ["top", "if"];

/// 검사를 지난 위치표에서 서버가 쓰는 것.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KitInfo {
    pub v: String,
    pub store_fmt: String,
    pub docs: usize,
    pub pages: usize,
    /// 그림 경로 → 그림 번호.
    pub bgs: BTreeMap<String, String>,
    /// 그림 번호 전부.
    pub ids: BTreeSet<String>,
    /// 서식 → 장 지문(장 차례).
    pub fps: BTreeMap<String, Vec<String>>,
}

/// 처음 걸린 곳(`field`, 점 경로)과 무엇이 틀렸는지.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KitFault {
    pub field: String,
    pub msg: &'static str,
}

type R<T> = Result<T, KitFault>;

fn bad<T>(field: &str, msg: &'static str) -> R<T> {
    Err(KitFault {
        field: field.to_string(),
        msg,
    })
}

fn at(base: &str, key: &str) -> String {
    if base.is_empty() {
        key.to_string()
    } else {
        format!("{base}.{key}")
    }
}

fn chars(s: &str) -> usize {
    s.chars().count()
}

/// 그림 번호: 그림 경로 글 그대로의 SHA-256 16진 64자.
pub fn bg_id(path: &str) -> String {
    ids::sha256_hex(path.as_bytes())
}

/// 장 지문: 장 배열을 `serde_json`으로 다시 쓴 글(열쇠는 차례대로)의 SHA-256 앞 16자.
pub fn page_fp(page: &Value) -> String {
    let text = serde_json::to_string(page).unwrap_or_default();
    ids::sha256_hex(text.as_bytes())[..16].to_string()
}

/// 서식 열쇠 `^[A-Z][A-Z0-9_]{1,39}$`.
pub fn is_doc_key(s: &str) -> bool {
    let b = s.as_bytes();
    (2..=40).contains(&b.len())
        && b[0].is_ascii_uppercase()
        && b[1..]
            .iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b'_')
}

/// 판 `v`: `[0-9A-Za-z._-]` 1자 이상(길이는 따로 봐요).
pub fn is_v(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'_' || c == b'-')
}

/// 그림 경로: `^[A-Za-z0-9_./-]+(\?[A-Za-z0-9_.=&-]{1,40})?$`, `/`로 시작하지 않고 `..`·`//`이 없어요.
pub fn path_ok(s: &str) -> bool {
    if s.starts_with('/') || s.contains("..") || s.contains("//") {
        return false;
    }
    let (head, query) = match s.split_once('?') {
        Some((h, q)) => (h, Some(q)),
        None => (s, None),
    };
    let head_ok = !head.is_empty()
        && head
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'/' | b'-'));
    let query_ok = query.is_none_or(|q| {
        (1..=40).contains(&q.len())
            && q.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'=' | b'&' | b'-'))
    });
    head_ok && query_ok
}

/// 열쇠 차례로 처음 나온 모르는 열쇠.
fn unknown(o: &Map<String, Value>, allowed: &[&str], base: &str) -> R<()> {
    match o.keys().find(|k| !allowed.contains(&k.as_str())) {
        Some(k) => bad(&at(base, k), MSG_UNKNOWN),
        None => Ok(()),
    }
}

/// 꼭 있는 글(없음 → 꼭, 글 아님 → 모양, 빈 글 → `empty`, 길면 → 길어요).
fn need_text<'a>(
    o: &'a Map<String, Value>,
    key: &str,
    field: &str,
    max: usize,
    empty: &'static str,
) -> R<&'a str> {
    let Some(v) = o.get(key) else {
        return bad(field, MSG_NEED);
    };
    let Some(s) = v.as_str() else {
        return bad(field, MSG_SHAPE);
    };
    if s.is_empty() {
        return bad(field, empty);
    }
    if chars(s) > max {
        return bad(field, MSG_LONG);
    }
    Ok(s)
}

/// 있을 수도 있는 글(`null`·없음은 괜찮아요).
fn opt_text(v: Option<&Value>, field: &str, max: usize) -> R<()> {
    match v {
        None | Some(Value::Null) => Ok(()),
        Some(Value::String(s)) if chars(s) > max => bad(field, MSG_LONG),
        Some(Value::String(_)) => Ok(()),
        Some(_) => bad(field, MSG_SHAPE),
    }
}

/// 유한한 수 `lo..=hi`.
fn num(v: &Value, field: &str, lo: f64, hi: f64) -> R<()> {
    match v.as_f64() {
        None => bad(field, MSG_SHAPE),
        Some(x) if !x.is_finite() || x < lo || x > hi => bad(field, MSG_RANGE),
        Some(_) => Ok(()),
    }
}

/// 칸 하나 `[x, y, w, fs, a, k, b?, col?]`.
fn check_item(item: &Value, base: &str) -> R<()> {
    let Some(a) = item.as_array().filter(|a| (6..=8).contains(&a.len())) else {
        return bad(base, MSG_SHAPE);
    };
    for (i, v) in a.iter().take(4).enumerate() {
        num(v, &at(base, &i.to_string()), -50.0, 2000.0)?;
    }
    match &a[4] {
        Value::Null => {}
        Value::String(s) if matches!(s.as_str(), "" | "l" | "c" | "r") => {}
        _ => return bad(&at(base, "4"), MSG_SHAPE),
    }
    let k_field = at(base, "5");
    match &a[5] {
        Value::String(s) if s.is_empty() => return bad(&k_field, MSG_NEED),
        Value::String(s) if chars(s) > FORMS_K_MAX => return bad(&k_field, MSG_LONG),
        Value::String(_) => {}
        _ => return bad(&k_field, MSG_SHAPE),
    }
    opt_text(a.get(6), &at(base, "6"), FORMS_K_MAX)?;
    opt_text(a.get(7), &at(base, "7"), FORMS_COL_MAX)
}

/// 장 하나 `[그림 경로, 칸 목록, 장 설정?]` → 칸 수.
fn check_page(page: &Value, base: &str) -> R<usize> {
    let Some(a) = page.as_array().filter(|a| a.len() == 2 || a.len() == 3) else {
        return bad(base, MSG_SHAPE);
    };
    let path_field = at(base, "0");
    match &a[0] {
        Value::String(s) if chars(s) > FORMS_PATH_MAX => return bad(&path_field, MSG_LONG),
        Value::String(s) if !path_ok(s) => return bad(&path_field, MSG_PATH),
        Value::String(_) => {}
        _ => return bad(&path_field, MSG_SHAPE),
    }
    let items_field = at(base, "1");
    let Some(items) = a[1].as_array() else {
        return bad(&items_field, MSG_SHAPE);
    };
    if items.len() > FORMS_PAGE_ITEMS_MAX {
        return bad(&items_field, MSG_MANY);
    }
    for (j, item) in items.iter().enumerate() {
        check_item(item, &at(&items_field, &j.to_string()))?;
    }
    if let Some(set) = a.get(2) {
        let set_field = at(base, "2");
        let Some(o) = set.as_object() else {
            return bad(&set_field, MSG_SHAPE);
        };
        unknown(o, &PAGE_SET_KEYS, &set_field)?;
        if let Some(top) = o.get("top") {
            num(top, &at(&set_field, "top"), -200.0, 400.0)?;
        }
        if let Some(cond) = o.get("if") {
            match cond {
                Value::String(s) if chars(s) > FORMS_K_MAX => {
                    return bad(&at(&set_field, "if"), MSG_LONG)
                }
                Value::String(_) => {}
                _ => return bad(&at(&set_field, "if"), MSG_SHAPE),
            }
        }
    }
    Ok(items.len())
}

/// 서식 하나 → (통신사, 장 수, 칸 수). 장마다 그림 경로와 지문을 `bgs`·`fps`에 넣어요.
fn check_doc(
    d: &Value,
    base: &str,
    bgs: &mut BTreeMap<String, String>,
    fps: &mut Vec<String>,
) -> R<(String, usize, usize)> {
    let Some(o) = d.as_object() else {
        return bad(base, MSG_SHAPE);
    };
    unknown(o, &DOC_KEYS, base)?;
    need_text(o, "n", &at(base, "n"), FORMS_NAME_MAX, MSG_NEED)?;
    let car_field = at(base, "car");
    let car = match o.get("car") {
        None => return bad(&car_field, MSG_NEED),
        Some(Value::String(s)) if CARS.contains(&s.as_str()) => s.clone(),
        Some(_) => return bad(&car_field, MSG_SHAPE),
    };
    if let Some(y) = o.get("youth") {
        if !y.is_boolean() {
            return bad(&at(base, "youth"), MSG_SHAPE);
        }
    }
    if let Some(only) = o.get("only") {
        let only_field = at(base, "only");
        let Some(list) = only.as_array().filter(|l| !l.is_empty()) else {
            return bad(&only_field, MSG_SHAPE);
        };
        if list.len() > FORMS_ONLY_MAX {
            return bad(&only_field, MSG_MANY);
        }
        for (i, t) in list.iter().enumerate() {
            let ok = t.as_str().is_some_and(|s| {
                (1..=12).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_lowercase())
            });
            if !ok {
                return bad(&at(&only_field, &i.to_string()), MSG_SHAPE);
            }
        }
    }
    let p_field = at(base, "p");
    let pages = match o.get("p") {
        None => return bad(&p_field, MSG_NEED),
        Some(Value::Array(p)) if p.is_empty() => return bad(&p_field, MSG_NEED),
        Some(Value::Array(p)) if p.len() > FORMS_DOC_PAGES_MAX => return bad(&p_field, MSG_MANY),
        Some(Value::Array(p)) => p,
        Some(_) => return bad(&p_field, MSG_SHAPE),
    };
    let mut items = 0;
    for (i, page) in pages.iter().enumerate() {
        items += check_page(page, &at(&p_field, &i.to_string()))?;
        let path = page[0].as_str().unwrap_or_default();
        bgs.insert(path.to_string(), bg_id(path));
        fps.push(page_fp(page));
    }
    Ok((car, pages.len(), items))
}

/// 규칙 하나 `[통신사, 유형|"*", 할인|"*", 서식 열쇠, 조건 글]`.
fn check_rule(r: &Value, base: &str, cars: &BTreeMap<String, String>) -> R<()> {
    let Some(a) = r.as_array().filter(|a| a.len() == 5) else {
        return bad(base, MSG_SHAPE);
    };
    let one_of = |i: usize, list: &[&str]| -> R<String> {
        match a[i].as_str() {
            Some(s) if list.contains(&s) => Ok(s.to_string()),
            _ => bad(&at(base, &i.to_string()), MSG_SHAPE),
        }
    };
    let car = one_of(0, &CARS)?;
    one_of(1, &["*", "new", "mnp", "chg"])?;
    one_of(2, &["*", "gs", "sy"])?;
    let doc_field = at(base, "3");
    let Some(doc) = a[3].as_str() else {
        return bad(&doc_field, MSG_SHAPE);
    };
    match cars.get(doc) {
        None => return bad(&doc_field, MSG_NO_DOC),
        Some(c) if *c != car => return bad(&doc_field, MSG_CAR),
        Some(_) => {}
    }
    match &a[4] {
        Value::String(s) if chars(s) > FORMS_K_MAX => bad(&at(base, "4"), MSG_LONG),
        Value::String(_) => Ok(()),
        _ => bad(&at(base, "4"), MSG_SHAPE),
    }
}

/// 위치표 글을 검사해요. 맞으면 서버가 쓰는 것(`KitInfo`), 틀리면 처음 걸린 곳 하나.
pub fn check(text: &str) -> Result<KitInfo, KitFault> {
    let Ok(top) = serde_json::from_str::<Value>(text) else {
        return bad("", MSG_SHAPE);
    };
    let Some(o) = top.as_object() else {
        return bad("", MSG_SHAPE);
    };
    if o.get("kind").and_then(Value::as_str) != Some(KIND) {
        return bad("kind", MSG_KIND);
    }
    unknown(o, &TOP_KEYS, "")?;
    let v = need_text(o, "v", "v", FORMS_V_MAX, MSG_SHAPE)?;
    if !is_v(v) {
        return bad("v", MSG_SHAPE);
    }
    let store_fmt = match o.get("store_fmt") {
        None => return bad("store_fmt", MSG_NEED),
        Some(Value::String(s)) if chars(s) > FORMS_FMT_MAX => return bad("store_fmt", MSG_LONG),
        Some(Value::String(s)) if s.matches("{매장}").count() > 1 => {
            return bad("store_fmt", MSG_SHAPE)
        }
        Some(Value::String(s)) => s.clone(),
        Some(_) => return bad("store_fmt", MSG_SHAPE),
    };
    let docs = match o.get("docs") {
        None => return bad("docs", MSG_NEED),
        Some(Value::Object(d)) if d.is_empty() => return bad("docs", MSG_NEED),
        Some(Value::Object(d)) if d.len() > FORMS_DOCS_MAX => return bad("docs", MSG_MANY),
        Some(Value::Object(d)) => d,
        Some(_) => return bad("docs", MSG_SHAPE),
    };
    let mut bgs = BTreeMap::new();
    let mut fps = BTreeMap::new();
    let mut cars = BTreeMap::new();
    let (mut pages, mut items) = (0, 0);
    for (key, d) in docs {
        let base = at("docs", key);
        if !is_doc_key(key) {
            return bad(&base, MSG_SHAPE);
        }
        let mut list = Vec::new();
        let (car, p, i) = check_doc(d, &base, &mut bgs, &mut list)?;
        cars.insert(key.clone(), car);
        fps.insert(key.clone(), list);
        pages += p;
        items += i;
    }
    if pages > FORMS_PAGES_MAX || items > FORMS_ITEMS_MAX {
        return bad("docs", MSG_MANY);
    }
    let rules = match o.get("rules") {
        None => return bad("rules", MSG_NEED),
        Some(Value::Array(r)) if r.len() > FORMS_RULES_MAX => return bad("rules", MSG_MANY),
        Some(Value::Array(r)) => r,
        Some(_) => return bad("rules", MSG_SHAPE),
    };
    for (i, r) in rules.iter().enumerate() {
        check_rule(r, &at("rules", &i.to_string()), &cars)?;
    }
    let ids = bgs.values().cloned().collect();
    Ok(KitInfo {
        v: v.to_string(),
        store_fmt,
        docs: docs.len(),
        pages,
        bgs,
        ids,
        fps,
    })
}
