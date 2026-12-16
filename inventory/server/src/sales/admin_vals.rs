//! 관리 값 아홉 키의 모양 검사(약속 3-5). 틀리면 무엇이 틀렸는지 한국어 한 줄을 돌려줘요.
//! 모르는 키는 여기서 보지 않아요(부르는 쪽이 404로 걸러요).

use crate::limits::SALES_ROWS_MAX;
use serde_json::{Map, Value};

/// `set`의 이름(약속 1-2).
pub const SET_NAMES: [&str; 9] = [
    "주요요금제 5G",
    "주요요금제 LTE",
    "주요요금제 키즈",
    "주요요금제 워치",
    "주요요금제 태블릿",
    "추가지원금 모바일",
    "추가지원금 세컨",
    "보험 기본",
    "새 항목 보이기",
];

/// `note`의 이름(약속 1-2).
pub const NOTE_NAMES: [&str; 3] = ["요금제 유지일", "부가 해지 가능일", "인터넷TV 유지일"];

/// `hide`의 묶음 이름(약속 1-2).
pub const HIDE_GROUPS: [&str; 6] = ["단말", "요금제", "카드", "유선", "보험", "부가"];

/// 앱 답 어디에도 나오면 안 되는 키(약속 2-1, t17).
pub const BANNED_KEYS: [&str; 17] = [
    "cost",
    "cost_auto",
    "cost_cleared",
    "cost_rule",
    "cost_wait",
    "cost_wait_count",
    "cost_wait_fill",
    "payment",
    "payment_own",
    "payment_methods",
    "default_payment",
    "release_price",
    "marks",
    "data",
    "auto",
    "before",
    "after",
];

const INNER_CARS: [&str; 3] = ["SKT", "KT", "LGUPLUS"];
const ROW_CARS: [&str; 3] = ["SK", "KT", "LG"];
const ADD_COLS: [&str; 3] = ["부가1", "부가2", "부가3"];
const XDEV_KINDS: [&str; 5] = ["5G", "LTE", "키즈", "워치", "태블릿"];
const TEXT_MAX: usize = 200;
const NAME_MAX: usize = 60;
const URL_MAX: usize = 500;
const FEE_MAX: i64 = 1_000_000;
const PRICE_MAX: i64 = 10_000_000;
const NOTE_DAYS_MAX: u32 = 3650;

type Check = Result<(), String>;

/// 약속 3-5의 규칙으로 `key`의 값 `v`를 봐요.
pub fn check(key: &str, v: &Value) -> Check {
    match key {
        "set" => check_named(v, &SET_NAMES, true),
        "note" => check_named(v, &NOTE_NAMES, false),
        "hide" => check_hide(v),
        "adds" => rows(v, 6, check_add),
        "insfix" => check_keyed(v, check_insfix),
        "combos" => rows(v, 12, check_combo),
        "cardx" => check_keyed(v, check_cardx),
        "xdev" => rows(v, 7, check_xdev),
        "xsup" => rows(v, 7, check_xsup),
        _ => Ok(()),
    }
}

fn obj(v: &Value) -> Result<&Map<String, Value>, String> {
    v.as_object().ok_or_else(|| "객체여야 해요".to_string())
}

fn arr(v: &Value) -> Result<&Vec<Value>, String> {
    v.as_array().ok_or_else(|| "배열이어야 해요".to_string())
}

fn count_ok(n: usize) -> Check {
    if n > SALES_ROWS_MAX {
        return Err(format!("줄이 {SALES_ROWS_MAX}개를 넘어요"));
    }
    Ok(())
}

fn text(v: &Value, max: usize, what: &str) -> Result<String, String> {
    match v.as_str() {
        Some(s) if s.chars().count() <= max => Ok(s.to_string()),
        Some(_) => Err(format!("{what}은(는) {max}자까지예요")),
        None => Err(format!("{what}은(는) 글이어야 해요")),
    }
}

fn name(v: &Value, what: &str) -> Check {
    let s = text(v, NAME_MAX, what)?;
    if s.is_empty() {
        return Err(format!("{what}이(가) 비었어요"));
    }
    Ok(())
}

fn int_in(v: &Value, max: i64, what: &str) -> Check {
    match v.as_i64() {
        Some(n) if (0..=max).contains(&n) => Ok(()),
        _ => Err(format!("{what}은(는) 0~{max} 정수여야 해요")),
    }
}

fn boolean(v: &Value, what: &str) -> Check {
    if v.is_boolean() {
        Ok(())
    } else {
        Err(format!("{what}은(는) 참·거짓이어야 해요"))
    }
}

fn row_car(v: &Value) -> Check {
    match v.as_str() {
        Some(s) if ROW_CARS.contains(&s) => Ok(()),
        _ => Err("줄의 첫 칸은 SK·KT·LG예요".to_string()),
    }
}

fn one_of(v: &Value, set: &[&str], what: &str) -> Check {
    match v.as_str() {
        Some(s) if set.contains(&s) => Ok(()),
        _ => Err(format!("{what}은(는) {} 중 하나예요", set.join("·"))),
    }
}

/// `set`·`note`: `{ 이름: { SKT|KT|LGUPLUS: 글 } }`.
fn check_named(v: &Value, names: &[&str], is_set: bool) -> Check {
    let m = obj(v)?;
    count_ok(m.len())?;
    for (n, inner) in m {
        if !names.contains(&n.as_str()) {
            return Err(format!("모르는 이름이에요: {n}"));
        }
        for (car, val) in obj(inner).map_err(|e| format!("{n}: {e}"))? {
            if !INNER_CARS.contains(&car.as_str()) {
                return Err(format!("{n}: 통신사 키는 SKT·KT·LGUPLUS예요"));
            }
            let s = text(val, TEXT_MAX, n)?;
            if is_set && n == "새 항목 보이기" && !["Y", "N", ""].contains(&s.as_str()) {
                return Err("새 항목 보이기는 Y·N·빈 글이에요".to_string());
            }
            if !is_set && !note_days_ok(&s) {
                return Err(format!(
                    "{n}: 빈 글이거나 0~{NOTE_DAYS_MAX} 숫자 글이어야 해요"
                ));
            }
        }
    }
    Ok(())
}

fn note_days_ok(s: &str) -> bool {
    s.is_empty()
        || (s.len() <= 4
            && s.bytes().all(|b| b.is_ascii_digit())
            && s.parse::<u32>().is_ok_and(|n| n <= NOTE_DAYS_MAX))
}

/// `hide`: `{ 묶음: [글] }`, 묶음은 여섯 이름만, 모두 합쳐 5,000줄까지.
fn check_hide(v: &Value) -> Check {
    let mut n = 0;
    for (g, list) in obj(v)? {
        if !HIDE_GROUPS.contains(&g.as_str()) {
            return Err(format!("모르는 숨김 묶음이에요: {g}"));
        }
        let list = arr(list).map_err(|e| format!("{g}: {e}"))?;
        n += list.len();
        count_ok(n)?;
        for x in list {
            text(x, TEXT_MAX, g)?;
        }
    }
    Ok(())
}

/// 줄 배열: 줄마다 칸 수 `len`, 5,000줄까지.
fn rows(v: &Value, len: usize, each: fn(&[Value]) -> Check) -> Check {
    let list = arr(v)?;
    count_ok(list.len())?;
    for (i, r) in list.iter().enumerate() {
        let r = match r.as_array() {
            Some(r) if r.len() == len => r,
            _ => return Err(format!("{}번째 줄은 칸 {len}개 배열이어야 해요", i + 1)),
        };
        each(r).map_err(|e| format!("{}번째 줄: {e}", i + 1))?;
    }
    Ok(())
}

/// 사람이 적는 이름 키의 객체(`insfix`·`cardx`).
fn check_keyed(v: &Value, each: fn(&Value) -> Check) -> Check {
    let m = obj(v)?;
    count_ok(m.len())?;
    for (k, val) in m {
        if BANNED_KEYS.contains(&k.as_str()) {
            return Err(format!("쓸 수 없는 이름이에요: {k}"));
        }
        if k.is_empty() || k.chars().count() > TEXT_MAX {
            return Err(format!("이름은 1~{TEXT_MAX}자예요"));
        }
        each(val).map_err(|e| format!("{k}: {e}"))?;
    }
    Ok(())
}

/// `adds` 줄: [SK|KT|LG, 부가1|2|3, 이름, 월요금, 기본, 보이기].
fn check_add(r: &[Value]) -> Check {
    row_car(&r[0])?;
    one_of(&r[1], &ADD_COLS, "칸 이름")?;
    name(&r[2], "이름")?;
    int_in(&r[3], FEE_MAX, "월요금")?;
    boolean(&r[4], "기본")?;
    boolean(&r[5], "보이기")
}

/// `insfix` 값: [계열, 보장, 기종, 출고가 아래, 출고가 위]. 칸은 글(200자까지)·숫자·null.
fn check_insfix(v: &Value) -> Check {
    match v.as_array() {
        Some(r) if r.len() == 5 => r.iter().try_for_each(|x| loose(x, "칸")),
        _ => Err("칸 5개 배열이어야 해요".to_string()),
    }
}

/// 사람이 적는 칸: null · 0 이상 숫자 · 200자까지 글.
fn loose(v: &Value, what: &str) -> Check {
    match v {
        Value::Null => Ok(()),
        Value::Number(n)
            if n.as_f64()
                .is_some_and(|f| (0.0..=PRICE_MAX as f64).contains(&f)) =>
        {
            Ok(())
        }
        Value::String(_) => text(v, TEXT_MAX, what).map(|_| ()),
        _ => Err(format!("{what}은(는) 글·숫자·빈 값이어야 해요")),
    }
}

/// `combos` 줄: [통신사, 결합명, 조건, 100M, 200M, 500M, 1G, 10G, 기타 할인, 비고, 확인일, 사용].
fn check_combo(r: &[Value]) -> Check {
    row_car(&r[0])?;
    name(&r[1], "결합명")?;
    loose(&r[2], "조건")?;
    for x in &r[3..8] {
        speed(x)?;
    }
    loose(&r[8], "기타 할인")?;
    loose(&r[9], "비고")?;
    loose(&r[10], "확인일")?;
    boolean(&r[11], "사용")
}

/// 속도 칸: null · 0~1,000,000 정수 · `^\d{1,2}(\.\d+)?%$`.
fn speed(v: &Value) -> Check {
    let ok = match v {
        Value::Null => true,
        Value::Number(_) => int_in(v, FEE_MAX, "속도 칸").is_ok(),
        Value::String(s) => percent(s),
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err("속도 칸은 빈 값·0~1,000,000 정수·'30%' 꼴이에요".to_string())
    }
}

fn percent(s: &str) -> bool {
    let Some(body) = s.strip_suffix('%') else {
        return false;
    };
    let (int, frac) = match body.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (body, None),
    };
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    (1..=2).contains(&int.len()) && digits(int) && frac.is_none_or(digits)
}

/// `cardx` 값: [https 주소(500자까지)].
fn check_cardx(v: &Value) -> Check {
    for x in arr(v)? {
        let s = text(x, URL_MAX, "주소")?;
        if !s.starts_with("https://") {
            return Err("주소는 https://로 시작해요".to_string());
        }
    }
    Ok(())
}

/// `xdev` 줄: [통신사, 구분, 제조사, 펫네임, 모델명, 출고가, 출시일].
fn check_xdev(r: &[Value]) -> Check {
    row_car(&r[0])?;
    one_of(&r[1], &XDEV_KINDS, "구분")?;
    text(&r[2], TEXT_MAX, "제조사")?;
    text(&r[3], TEXT_MAX, "펫네임")?;
    name(&r[4], "모델명")?;
    int_in(&r[5], PRICE_MAX, "출고가")?;
    let d = text(&r[6], 10, "출시일")?;
    if !(d.is_empty() || date_shape(&d)) {
        return Err("출시일은 빈 글이거나 YYYY-MM-DD예요".to_string());
    }
    Ok(())
}

fn date_shape(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
}

/// `xsup` 줄: [통신사, 단말, 요금제 칸, 번호이동, 기변|null, 신규|null, 정확한 이름].
fn check_xsup(r: &[Value]) -> Check {
    row_car(&r[0])?;
    name(&r[1], "단말")?;
    text(&r[2], TEXT_MAX, "요금제 칸")?;
    int_in(&r[3], PRICE_MAX, "번호이동")?;
    for (x, what) in [(&r[4], "기변"), (&r[5], "신규")] {
        if !x.is_null() {
            int_in(x, PRICE_MAX, what)?;
        }
    }
    boolean(&r[6], "정확한 이름")
}
