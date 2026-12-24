//! 사본 글 다듬기(`str_`·`num_`·`cardTxt_`·상세 글 바꾸기·채널 수)를 정규식 없이 옮긴 것이에요.
//! 사본은 바꾸기를 한 단계씩 차례로 해서, 앞 단계가 만든 글은 뒤 단계만 다시 봐요. 여기도 그대로예요.

use serde_json::{Map, Value};
use std::cmp::Ordering;
use std::collections::HashMap;

/// JS 정규식 `\s`의 글자(사본이 도는 자바스크립트와 같아요).
pub fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// JS `String.prototype.trim`.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_space)
}

/// JS `String(v)`(없는 값은 `null`로 봐요). 글은 그대로, 숫자는 JSON 글, 그 밖은 JSON 글.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// JS의 참·거짓(`null`·`false`·`0`·`""`이 거짓).
pub fn js_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// JS 글 비교(UTF-16 단위 차례).
pub fn js_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// 사본 `str_`: 없음·`null` → `""`, `\t`·`\r`·`\n` → 빈칸, 앞뒤 빈칸 빼기.
pub fn str_(v: &Value) -> String {
    if v.is_null() {
        return String::new();
    }
    let s: String = js_string(v)
        .chars()
        .map(|c| {
            if matches!(c, '\t' | '\r' | '\n') {
                ' '
            } else {
                c
            }
        })
        .collect();
    js_trim(&s).to_string()
}

/// 사본 `num_`: `null`·`""` → 0, 글은 `,`를 빼고 숫자로 읽고 안 되면 0.
pub fn num_(v: &Value) -> f64 {
    let x = match v {
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(s) => {
            let t: String = s.chars().filter(|&c| c != ',').collect();
            let t = js_trim(&t);
            if t.is_empty() {
                0.0
            } else if t
                .bytes()
                .all(|b| b.is_ascii_digit() || b"+-.eE".contains(&b))
            {
                t.parse::<f64>().unwrap_or(0.0)
            } else {
                0.0
            }
        }
        _ => 0.0,
    };
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

/// 정수면 정수, 아니면 소수로 JSON 값을 만들어요(`2934.0`이 아니라 `2934`).
pub fn jnum(x: f64) -> Value {
    if !x.is_finite() {
        return Value::from(0);
    }
    if x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        Value::from(x as i64)
    } else {
        Value::from(x)
    }
}

/// 글자 `n`개까지.
pub fn cut(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// 설정 바꿈 기록의 앞뒤 글 길이.
const CHANGED_MAX: usize = 2000;

/// 설정 바꿈 기록(`settings_changed`)의 앞뒤 글: 두 값에서 달라진 것만 담은 JSON 글(2,000자까지)이에요. 통째로 적고 앞만
/// 남기면 뒤쪽 바꿈이 안 보여요(최종 점검 SRVSALES-4 · APIFUZZ-1).
pub fn changed_text(before: &Value, after: &Value) -> (String, String) {
    let (b, a) = changed(before, after);
    let text = |v: Value| cut(&v.to_string(), CHANGED_MAX);
    (text(b), text(a))
}

/// 객체는 값이 다른 열쇠만, 목록은 한쪽에만 있는 줄만(차례만 바뀌었으면 자리가 달라진 줄만) 남겨요.
fn changed(a: &Value, b: &Value) -> (Value, Value) {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let (mut da, mut db) = (Map::new(), Map::new());
            for (k, p) in x {
                match y.get(k) {
                    Some(q) if p == q => {}
                    Some(q) => {
                        let (p, q) = changed(p, q);
                        da.insert(k.clone(), p);
                        db.insert(k.clone(), q);
                    }
                    None => {
                        da.insert(k.clone(), p.clone());
                    }
                }
            }
            for (k, q) in y.iter().filter(|(k, _)| !x.contains_key(*k)) {
                db.insert(k.clone(), q.clone());
            }
            (Value::Object(da), Value::Object(db))
        }
        (Value::Array(x), Value::Array(y)) => {
            let (da, db) = (only_in(x, y), only_in(y, x));
            if !(da.is_empty() && db.is_empty()) {
                return (Value::Array(da), Value::Array(db));
            }
            let moved = x.iter().zip(y).filter(|(p, q)| p != q);
            let (da, db) = moved.map(|(p, q)| (p.clone(), q.clone())).unzip();
            (Value::Array(da), Value::Array(db))
        }
        _ => (a.clone(), b.clone()),
    }
}

/// `x`의 줄 중 `y`에 없는 것(같은 줄이 여러 번이면 수만큼 견줘요).
fn only_in(x: &[Value], y: &[Value]) -> Vec<Value> {
    let mut left: HashMap<String, usize> = HashMap::new();
    for v in y {
        *left.entry(v.to_string()).or_default() += 1;
    }
    let mut out = Vec::new();
    for v in x {
        match left.get_mut(&v.to_string()) {
            Some(n) if *n > 0 => *n -= 1,
            _ => out.push(v.clone()),
        }
    }
    out
}

/// `<br\s*\/?>`(대소문자 무관)를 `rep`로.
fn replace_br(s: &str, rep: &str) -> String {
    let cs: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < cs.len() {
        if cs[i] == '<'
            && i + 2 < cs.len()
            && cs[i + 1].eq_ignore_ascii_case(&'b')
            && cs[i + 2].eq_ignore_ascii_case(&'r')
        {
            let mut j = i + 3;
            while j < cs.len() && js_space(cs[j]) {
                j += 1;
            }
            if j < cs.len() && cs[j] == '/' {
                j += 1;
            }
            if j < cs.len() && cs[j] == '>' {
                out.push_str(rep);
                i = j + 1;
                continue;
            }
        }
        out.push(cs[i]);
        i += 1;
    }
    out
}

/// `<[^>]*>`(`min` 0) 또는 `<[^>]+>`(`min` 1)를 `rep`로.
fn replace_tags(s: &str, rep: &str, min: usize) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        match after.find('>') {
            Some(end) if after[..end].chars().count() >= min => {
                out.push_str(rep);
                rest = &after[end + 1..];
            }
            _ => {
                out.push('<');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// `&nbsp;` → 빈칸, `&lt;` → `<`, `&gt;` → `>`, `&amp;` → `&`(한 번씩 차례로).
fn entities(s: &str) -> String {
    s.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// 사본 `cardTxt_`: HTML을 한 줄 글자로.
pub fn card_txt(s: &str) -> String {
    let s = replace_br(s, " ");
    let s = replace_tags(&s, " ", 0);
    let s = entities(&s);
    let mut out = String::with_capacity(s.len());
    let mut in_space = false;
    for c in s.chars() {
        if js_space(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    js_trim(&out).to_string()
}

/// 사본 `cardTxt_(String(v || ''))`: 거짓 값은 빈 글.
pub fn card_txt_v(v: &Value) -> String {
    if js_truthy(v) {
        card_txt(&js_string(v))
    } else {
        String::new()
    }
}

/// 사본 `getPlanInfo`(`max_blank` 2)·`getWiredInfo`(`max_blank` 1)의 상세 글: `<br>` → 줄바꿈, 태그 지우기,
/// 다섯 글자 바꾸기, `\r` 지우기, 줄 끝 빈칸·탭 지우기, 줄바꿈이 `max_blank`개 넘게 이어지면 `max_blank`개로,
/// 앞뒤 빼기.
pub fn detail_txt(s: &str, max_blank: usize) -> String {
    let s = replace_br(s, "\n");
    let s = replace_tags(&s, "", 1);
    let s = entities(&s).replace('\r', "");
    // `[ \t]+\n` → `\n`
    let mut lines = String::with_capacity(s.len());
    let mut pend = String::new();
    for c in s.chars() {
        match c {
            ' ' | '\t' => pend.push(c),
            '\n' => {
                pend.clear();
                lines.push('\n');
            }
            _ => {
                lines.push_str(&pend);
                pend.clear();
                lines.push(c);
            }
        }
    }
    lines.push_str(&pend);
    // 줄바꿈 묶음 줄이기
    let mut out = String::with_capacity(lines.len());
    let mut run = 0;
    for c in lines.chars() {
        if c == '\n' {
            run += 1;
            if run <= max_blank {
                out.push('\n');
            }
        } else {
            run = 0;
            out.push(c);
        }
    }
    js_trim(&out).to_string()
}

/// 사본 `getWiredInfo`의 채널 수: `(\d{2,4})\s*개\s*(의\s*)?(인기\s*|실시간\s*)?채널` 또는
/// `채널\s*(\d{2,4})\s*개`가 맞는 곳들의 가장 큰 수(없으면 0). 정규식이 왼쪽부터 찾는 차례 그대로예요.
pub fn channels(txt: &str) -> i64 {
    let cs: Vec<char> = txt.chars().collect();
    let mut best = 0;
    let mut i = 0;
    while i < cs.len() {
        if let Some((n, end)) = channels_a(&cs, i).or_else(|| channels_b(&cs, i)) {
            best = best.max(n);
            i = end;
        } else {
            i += 1;
        }
    }
    best
}

fn skip_space(cs: &[char], mut j: usize) -> usize {
    while j < cs.len() && js_space(cs[j]) {
        j += 1;
    }
    j
}

fn lit(cs: &[char], j: usize, w: &str) -> Option<usize> {
    let mut k = j;
    for c in w.chars() {
        if cs.get(k) != Some(&c) {
            return None;
        }
        k += 1;
    }
    Some(k)
}

fn digits(cs: &[char], i: usize) -> usize {
    cs[i..].iter().take_while(|c| c.is_ascii_digit()).count()
}

fn number(cs: &[char], i: usize, len: usize) -> i64 {
    cs[i..i + len]
        .iter()
        .fold(0, |n, c| n * 10 + i64::from(c.to_digit(10).unwrap_or(0)))
}

/// `(\d{2,4})\s*개\s*(의\s*)?(인기\s*|실시간\s*)?채널`
fn channels_a(cs: &[char], i: usize) -> Option<(i64, usize)> {
    let run = digits(cs, i);
    for len in (2..=run.min(4)).rev() {
        let Some(mut j) = lit(cs, skip_space(cs, i + len), "개") else {
            continue;
        };
        j = skip_space(cs, j);
        if let Some(k) = lit(cs, j, "의") {
            j = skip_space(cs, k);
        }
        if let Some(k) = lit(cs, j, "인기").or_else(|| lit(cs, j, "실시간")) {
            j = skip_space(cs, k);
        }
        if let Some(end) = lit(cs, j, "채널") {
            return Some((number(cs, i, len), end));
        }
    }
    None
}

/// `채널\s*(\d{2,4})\s*개`
fn channels_b(cs: &[char], i: usize) -> Option<(i64, usize)> {
    let start = skip_space(cs, lit(cs, i, "채널")?);
    let run = digits(cs, start);
    for len in (2..=run.min(4)).rev() {
        if let Some(end) = lit(cs, skip_space(cs, start + len), "개") {
            return Some((number(cs, start, len), end));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn num_and_str() {
        assert_eq!(num_(&json!("451,000")), 451000.0);
        assert_eq!(num_(&json!("")), 0.0);
        assert_eq!(num_(&Value::Null), 0.0);
        assert_eq!(num_(&json!("abc")), 0.0);
        assert_eq!(num_(&json!(" 1.5 ")), 1.5);
        assert_eq!(num_(&json!(3300)), 3300.0);
        assert_eq!(num_(&json!(true)), 0.0);
        assert_eq!(str_(&json!("a\tb\n")), "a b");
        assert_eq!(str_(&json!("  x\r\ny  ")), "x  y");
        assert_eq!(str_(&Value::Null), "");
        assert_eq!(str_(&json!(2901)), "2901");
        assert_eq!(jnum(2934.0).to_string(), "2934");
        assert_eq!(jnum(2934.5).to_string(), "2934.5");
        assert_eq!(jnum(-5.0).to_string(), "-5");
        assert_eq!(jnum(f64::NAN).to_string(), "0");
    }

    #[test]
    fn card_txt_rules() {
        assert_eq!(
            card_txt("<b>최대</b>&nbsp;10,000원<br/>실적&amp;30만"),
            "최대 10,000원 실적&30만"
        );
        // 사본처럼 한 번씩 차례로 바꿔요: 앞 단계가 만든 글은 뒤 단계만 다시 봐요.
        assert_eq!(card_txt("&amp;lt;"), "&lt;");
        assert_eq!(card_txt("&lt;b&gt;굵게"), "<b>굵게");
        // `<br>` 먼저: `<a<br>`의 `<a`는 닫히지 않은 채 남아요.
        assert_eq!(card_txt("<a<br>끝"), "<a 끝");
        assert_eq!(card_txt("<Br  />가\n\t나\u{3000}다"), "가 나 다");
        assert_eq!(card_txt("열림 < 닫힘 없음"), "열림 < 닫힘 없음");
    }

    #[test]
    fn card_txt_matches_copy_golden() {
        let golden: Value =
            serde_json::from_str(include_str!("../../pc/test/sales-golden.json")).unwrap();
        let rows = golden["helpers"]["cardTxt_"].as_array().unwrap();
        assert!(rows.len() >= 5);
        for row in rows {
            let input = row[0].as_str().unwrap_or("");
            assert_eq!(card_txt(input), row[1].as_str().unwrap(), "{row}");
        }
    }

    #[test]
    fn detail_txt_rules() {
        let s = "A<br>B<br><br><br>C \n";
        assert_eq!(detail_txt(s, 2), "A\nB\n\nC");
        assert_eq!(detail_txt(s, 1), "A\nB\nC");
        // 태그는 지우고(빈칸 아님) `<>`는 그대로, 줄 끝 빈칸·탭과 `\r`는 지워요.
        assert_eq!(
            detail_txt("<p>가</p>나 <> \t\r\n&lt;다&gt;&nbsp;&amp;", 2),
            "가나 <>\n<다> &"
        );
        assert_eq!(detail_txt("\n\n\n\n가\n\n\n\n나\n", 2), "가\n\n나");
    }

    #[test]
    fn channels_rules() {
        assert_eq!(channels("인기 채널 236개 … 실시간 120개 채널"), 236);
        assert_eq!(channels("기본 120개의 실시간 채널과 채널 99개"), 120);
        assert_eq!(channels("250 개 인기 채널"), 250);
        assert_eq!(channels("채널 12345개"), 0);
        assert_eq!(channels("12345개 채널"), 2345);
        assert_eq!(channels("1개 채널, 채널 5개"), 0);
        assert_eq!(channels("채널 없음"), 0);
        assert_eq!(channels(""), 0);
    }

    /// 최종 점검 SRVSALES-4 · APIFUZZ-1: 기록에는 바뀐 열쇠 · 줄만 남아요.
    #[test]
    fn changed_text_keeps_only_changes() {
        let check = |before: Value, after: Value, want: [Value; 2]| {
            let (b, a) = changed_text(&before, &after);
            assert_eq!([b, a], want.map(|v| v.to_string()), "{before} → {after}");
        };
        // 객체: 값이 다른 열쇠만(안쪽 객체도), 한쪽에만 있는 열쇠는 그쪽에만.
        check(
            json!({"가": {"SKT": "1", "KT": "2"}, "나": 3, "다": 4}),
            json!({"가": {"SKT": "1", "KT": "9"}, "나": 3, "라": 5}),
            [
                json!({"가": {"KT": "2"}, "다": 4}),
                json!({"가": {"KT": "9"}, "라": 5}),
            ],
        );
        // 목록: 한쪽에만 있는 줄만. 똑같은 줄 둘 중 하나를 지운 것도 보여요.
        check(
            json!([["가", 1], ["나", 2], ["나", 2], ["다", 3]]),
            json!([["새", 0], ["가", 1], ["나", 2], ["다", 4]]),
            [json!([["나", 2], ["다", 3]]), json!([["새", 0], ["다", 4]])],
        );
        // 차례만 바뀐 목록은 자리가 달라진 줄만.
        check(
            json!([1, 2, 3, 4]),
            json!([1, 3, 2, 4]),
            [json!([2, 3]), json!([3, 2])],
        );
        // 모양이 다르면 통째로.
        check(json!(null), json!([1]), [json!(null), json!([1])]);
        // 아주 긴 값은 2,000자까지.
        let (b, a) = changed_text(&json!({}), &json!({"가": "나".repeat(3000)}));
        assert_eq!((b.as_str(), a.chars().count()), ("{}", 2000));
    }

    #[test]
    fn cut_counts_chars() {
        assert_eq!(cut("가나다라", 2), "가나");
        assert_eq!(cut("ab", 5), "ab");
    }
}
