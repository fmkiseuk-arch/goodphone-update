//! 앞 판과 새 판의 달라진 것(약속 1-7). 사본 `diffData_`의 차례와 규칙 그대로예요. 사본은 자바스크립트
//! 객체로 모으고 그 키 차례(정수 키는 작은 수부터, 나머지는 넣은 차례)로 돌아서, 여기도 같은 차례를 써요.

use super::text::{js_string, js_trim, js_truthy};
use super::{CARS, WIRED, WTYPES};
use crate::limits::SALES_CHANGES_MAX;
use serde_json::{json, Value};
use std::collections::HashMap;

static NULL: Value = Value::Null;
static EMPTY: Vec<Value> = Vec::new();

fn g<'a>(v: &'a Value, k: &str) -> &'a Value {
    v.get(k).unwrap_or(&NULL)
}

fn at(v: &Value, i: usize) -> &Value {
    v.get(i).unwrap_or(&NULL)
}

fn v1(x: &Value) -> &Value {
    at(x, 1)
}

fn v2(x: &Value) -> &Value {
    at(x, 2)
}

fn v3(x: &Value) -> &Value {
    at(x, 3)
}

fn list(v: &Value) -> &[Value] {
    v.as_array().unwrap_or(&EMPTY)
}

/// 자바스크립트 객체처럼 키 차례를 지키는 모음.
struct JsObj<V> {
    order: Vec<String>,
    vals: HashMap<String, V>,
}

impl<V> JsObj<V> {
    fn new() -> Self {
        JsObj {
            order: Vec::new(),
            vals: HashMap::new(),
        }
    }

    fn set(&mut self, k: String, v: V) {
        if !self.vals.contains_key(&k) {
            self.order.push(k.clone());
        }
        self.vals.insert(k, v);
    }

    fn get(&self, k: &str) -> Option<&V> {
        self.vals.get(k)
    }

    fn get_mut(&mut self, k: &str) -> Option<&mut V> {
        self.vals.get_mut(k)
    }

    /// `Object.keys` 차례: 배열 번호 꼴 키를 작은 수부터, 그다음 나머지를 넣은 차례로.
    fn keys(&self) -> Vec<&String> {
        let mut idx: Vec<(u64, &String)> = Vec::new();
        let mut rest = Vec::new();
        for k in &self.order {
            match index_key(k) {
                Some(n) => idx.push((n, k)),
                None => rest.push(k),
            }
        }
        idx.sort_by_key(|(n, _)| *n);
        idx.into_iter().map(|(_, k)| k).chain(rest).collect()
    }
}

/// 배열 번호 꼴 키(`0` 또는 0으로 시작하지 않는 숫자, 2^32 - 2까지).
fn index_key(k: &str) -> Option<u64> {
    if k.is_empty() || !k.bytes().all(|b| b.is_ascii_digit()) || (k.len() > 1 && k.starts_with('0'))
    {
        return None;
    }
    k.parse::<u64>().ok().filter(|n| *n < 4_294_967_295)
}

/// JS `Math.round`(반은 위로).
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// 사본 `won`: 반올림한 정수에 천 단위 쉼표.
pub fn won(x: f64) -> String {
    let n = if x.is_finite() { js_round(x) } else { 0.0 };
    let n = n as i64;
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 {
        format!("-{out}")
    } else {
        out
    }
}

/// 사본 `Number(n) || 0` 다음의 금액 글.
fn won_v(v: &Value) -> String {
    let n = num(v);
    won(if n.is_nan() { 0.0 } else { n })
}

/// JS `Number(v)`: 없음·빈 글은 0, 참·거짓은 1·0, 숫자 글은 그 수, 나머지는 NaN.
fn num(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(t) => {
            let t = js_trim(t);
            if t.is_empty() {
                0.0
            } else if t
                .bytes()
                .all(|b| b.is_ascii_digit() || b"+-.eE".contains(&b))
            {
                t.parse().unwrap_or(f64::NAN)
            } else {
                f64::NAN
            }
        }
        _ => f64::NAN,
    }
}

/// 한 목록 비교의 규칙(사본 `cmp`의 인자).
struct Cmp<'f> {
    car: &'f str,
    add: &'f str,
    del: &'f str,
    fee: &'f str,
    key: &'f dyn Fn(&Value) -> String,
    name: &'f dyn Fn(&Value) -> String,
    val: &'f dyn Fn(&Value) -> &Value,
}

fn line(car: &str, what: &str, name: String, text: String) -> Value {
    json!({ "car": car, "what": what, "name": name, "text": text })
}

/// 사본 `cmp`: 새 목록이 비면 비교하지 않아요. 새 목록 차례로 추가·값 바뀜, 그다음 앞 목록 차례로 빠짐.
fn cmp(out: &mut Vec<Value>, c: &Cmp<'_>, la: &Value, lb: &Value) {
    let lb = list(lb);
    if lb.is_empty() {
        return;
    }
    let mut ma = JsObj::new();
    let mut mb = JsObj::new();
    for x in list(la) {
        ma.set((c.key)(x), x);
    }
    for x in lb {
        mb.set((c.key)(x), x);
    }
    for k in mb.keys() {
        let x = mb.vals[k.as_str()];
        match ma.get(k) {
            None => out.push(line(c.car, c.add, (c.name)(x), won_v((c.val)(x)))),
            Some(o) if num((c.val)(o)) != num((c.val)(x)) => out.push(line(
                c.car,
                c.fee,
                (c.name)(x),
                format!("{}→{}", won_v((c.val)(o)), won_v((c.val)(x))),
            )),
            Some(_) => {}
        }
    }
    for k in ma.keys() {
        if mb.get(k).is_none() {
            let o = ma.vals[k.as_str()];
            out.push(line(c.car, c.del, (c.name)(o), won_v((c.val)(o))));
        }
    }
}

/// 사본 `supMap`: 단말 코드 → 요금제 번호 → [번호이동, 기변, 신규](원).
fn sup_map(c: &Value) -> JsObj<JsObj<[f64; 3]>> {
    let mut m = JsObj::new();
    let vecs = list(g(c, "vecs"));
    let plans = list(g(c, "plans"));
    for d in list(g(c, "devs")) {
        let Some(vec) = at(d, 5)
            .as_u64()
            .and_then(|i| vecs.get(usize::try_from(i).ok()?))
            .and_then(Value::as_array)
        else {
            continue;
        };
        let mut x = JsObj::new();
        for (i, p) in plans.iter().enumerate() {
            let v = vec.get(i).unwrap_or(&NULL);
            let s = match v {
                Value::Number(n) => {
                    let n = n.as_f64().unwrap_or(f64::NAN) * 100.0;
                    [n, n, n]
                }
                Value::Null => continue,
                other => [0, 1, 2].map(|t| num(at(other, t)) * 100.0),
            };
            x.set(js_string(at(p, 0)), s);
        }
        m.set(js_string(at(d, 0)), x);
    }
    m
}

const TN: [&str; 3] = ["번호이동", "기기변경", "신규"];

/// 공시: 단말마다 한 줄(유형마다 바뀐 금액과 요금제 수).
fn sup_lines(
    out: &mut Vec<Value>,
    car: &str,
    a: &Value,
    b: &Value,
    dname: &dyn Fn(&Value) -> String,
) {
    let sa = sup_map(a);
    let sb = sup_map(b);
    let mut db: HashMap<String, &Value> = HashMap::new();
    for d in list(g(b, "devs")) {
        db.insert(js_string(at(d, 0)), d);
    }
    for code in sb.keys() {
        let (Some(ma), Some(mb)) = (sa.get(code), sb.get(code)) else {
            continue;
        };
        let mut strs: Vec<String> = Vec::new();
        let mut first = false;
        for t in 0..3 {
            let mut tr: JsObj<usize> = JsObj::new();
            for pid in mb.keys() {
                let Some(o) = ma.get(pid) else { continue };
                let n = mb.vals[pid.as_str()];
                let (o, n) = (js_round(o[t]), js_round(n[t]));
                if o != n {
                    let k = format!("{}>{}", o as i64, n as i64);
                    match tr.get_mut(&k) {
                        Some(c) => *c += 1,
                        None => tr.set(k, 1),
                    }
                }
            }
            let mut ks = tr.keys();
            ks.sort_by(|x, y| tr.vals[y.as_str()].cmp(&tr.vals[x.as_str()]));
            if !ks.is_empty() {
                first = true;
            }
            let mut s = ks
                .iter()
                .take(3)
                .map(|k| {
                    let (o, n) = k.split_once('>').unwrap_or(("0", "0"));
                    format!(
                        "{}→{} (요금제 {}개)",
                        won(o.parse().unwrap_or(0.0)),
                        won(n.parse().unwrap_or(0.0)),
                        tr.vals[k.as_str()]
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            if ks.len() > 3 {
                s.push_str(&format!(" 외 {}가지", ks.len() - 3));
            }
            strs.push(s);
        }
        if !first {
            continue;
        }
        let memo = if !strs[0].is_empty() && strs[0] == strs[1] && strs[1] == strs[2] {
            format!("전체 유형: {}", strs[0])
        } else {
            strs.iter()
                .enumerate()
                .filter(|(_, s)| !s.is_empty())
                .map(|(i, s)| format!("{} {s}", TN[i]))
                .collect::<Vec<_>>()
                .join(" · ")
        };
        let name = db.get(code.as_str()).map(|d| dname(d)).unwrap_or_default();
        out.push(line(car, "sup", name, memo));
    }
}

/// 유선 종류의 보이는 이름(사본 `WNAME`).
fn wname(t: &str) -> &'static str {
    match t {
        "INTERNET" => "인터넷",
        "WIFI" => "와이파이",
        "TV" => "TV",
        "SETTOP" => "셋톱",
        "PHONE" => "전화",
        _ => "",
    }
}

/// 앞 판과 새 판의 달라진 것(약속 1-7). 500줄이 넘으면 앞 500줄과 '외 n건' 한 줄.
pub fn changes(prev: &Value, next: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    let s = |v: &Value| js_string(v);
    let k0 = |x: &Value| js_string(at(x, 0));
    let n1 = |x: &Value| s(at(x, 1));
    let dname = |d: &Value| {
        let name = s(at(d, 1));
        if js_truthy(at(d, 0)) && at(d, 0) != at(d, 1) {
            format!("{name} ({})", s(at(d, 0)))
        } else {
            name
        }
    };
    for car in CARS {
        let a = g(g(prev, "car"), car);
        let b = g(g(next, "car"), car);
        if a.is_null() || b.is_null() || list(g(b, "devs")).is_empty() {
            continue;
        }
        let rule = |add, del, fee, key, name, val| Cmp {
            car,
            add,
            del,
            fee,
            key,
            name,
            val,
        };
        cmp(
            &mut out,
            &rule("dev_add", "dev_del", "dev_price", &k0, &dname, &v3),
            g(a, "devs"),
            g(b, "devs"),
        );
        cmp(
            &mut out,
            &rule("plan_add", "plan_del", "plan_fee", &k0, &n1, &v2),
            g(a, "plans"),
            g(b, "plans"),
        );
        let n0 = |x: &Value| s(at(x, 0));
        cmp(
            &mut out,
            &rule("sup_fee", "sup_fee", "sup_fee", &k0, &n0, &v1),
            g(a, "sups"),
            g(b, "sups"),
        );
        let ins_key = |x: &Value| format!("{}|{}", s(at(x, 0)), s(at(x, 2)));
        let ins_name = |x: &Value| {
            if js_truthy(at(x, 2)) {
                format!("{} ({})", s(at(x, 0)), s(at(x, 2)))
            } else {
                s(at(x, 0))
            }
        };
        cmp(
            &mut out,
            &rule("ins_fee", "ins_fee", "ins_fee", &ins_key, &ins_name, &v1),
            g(a, "ins"),
            g(b, "ins"),
        );
        let pre_name = |x: &Value| format!("제휴카드 {}", s(at(x, 1)));
        let post_name = |x: &Value| format!("DC카드 {}", s(at(x, 1)));
        let (ca, cb) = (g(a, "cards"), g(b, "cards"));
        cmp(
            &mut out,
            &rule("card", "card", "card", &k0, &pre_name, &v2),
            g(ca, "pre"),
            g(cb, "pre"),
        );
        cmp(
            &mut out,
            &rule("card", "card", "card", &k0, &post_name, &v2),
            g(ca, "post"),
            g(cb, "post"),
        );
        sup_lines(&mut out, car, a, b, &dname);
    }
    for (wcar, _) in WIRED {
        for t in WTYPES {
            let la = g(g(g(prev, "wired"), wcar), t);
            let lb = g(g(g(next, "wired"), wcar), t);
            let wn = |x: &Value| format!("{} {}", wname(t), s(at(x, 1)));
            let c = Cmp {
                car: wcar,
                add: "wired",
                del: "wired",
                fee: "wired",
                key: &k0,
                name: &wn,
                val: &v2,
            };
            cmp(&mut out, &c, la, lb);
        }
    }
    if out.len() > SALES_CHANGES_MAX {
        let more = out.len() - SALES_CHANGES_MAX;
        out.truncate(SALES_CHANGES_MAX);
        out.push(line("", "more", String::new(), format!("외 {more}건")));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn car(devs: Value, plans: Value, vecs: Value) -> Value {
        json!({"plans": plans, "devs": devs, "vecs": vecs, "sups": [], "ins": [], "usim": [],
               "cards": {"pre": [], "post": []}})
    }

    fn snap(skt: Value) -> Value {
        json!({"car": {"SKT": skt}, "wired": {}})
    }

    fn dev(code: &str, name: &str, price: i64, v: usize) -> Value {
        json!([code, name, "2025-01-01", price, "삼성", v, "PHONE"])
    }

    fn line(car: &str, what: &str, name: &str, text: &str) -> Value {
        json!({"car": car, "what": what, "name": name, "text": text})
    }

    #[test]
    fn js_number_and_truthy_edges() {
        // 사본은 `Number(null)`을 0으로, `s[2] ? …`를 참·거짓으로 봐요.
        let mut a = car(
            json!([dev("SM-A", "폰A", 1000, 0)]),
            json!([[1, "갑", null], [2, "을", null]]),
            json!([[]]),
        );
        let mut b = car(
            json!([dev("SM-A", "폰A", 1000, 0)]),
            json!([[1, "갑", null], [2, "을", 5000]]),
            json!([[]]),
        );
        a["ins"] = json!([["보험갑", 3000, null]]);
        b["ins"] = json!([["보험갑", 3300, null]]);
        assert_eq!(
            changes(&snap(a), &snap(b)),
            vec![
                line("SKT", "plan_fee", "을", "0→5,000"),
                line("SKT", "ins_fee", "보험갑", "3,000→3,300"),
            ]
        );
    }

    #[test]
    fn device_add_del_price() {
        let a = snap(car(
            json!([
                dev("SM-A", "폰A", 1155000, 0),
                dev("SM-B", "폰B", 900000, 0)
            ]),
            json!([]),
            json!([[]]),
        ));
        let b = snap(car(
            json!([
                dev("SM-A", "폰A", 1199000, 0),
                dev("SM-C", "폰C", 800000, 0)
            ]),
            json!([]),
            json!([[]]),
        ));
        assert_eq!(
            changes(&a, &b),
            vec![
                line("SKT", "dev_price", "폰A (SM-A)", "1,155,000→1,199,000"),
                line("SKT", "dev_add", "폰C (SM-C)", "800,000"),
                line("SKT", "dev_del", "폰B (SM-B)", "900,000"),
            ]
        );
        assert!(changes(&a, &a).is_empty());
    }

    fn twelve_plans() -> Value {
        Value::from(
            (1..=12)
                .map(|i| json!([i, format!("요금제{i}"), 30000 + i * 1000, "", "", "S"]))
                .collect::<Vec<_>>(),
        )
    }

    #[test]
    fn support_change_one_line_per_device() {
        let all = |v: Value| Value::from(vec![v; 12]);
        let a = snap(car(
            json!([dev("SM-A", "폰A", 1000000, 0)]),
            twelve_plans(),
            json!([all(json!(2700))]),
        ));
        let b = snap(car(
            json!([dev("SM-A", "폰A", 1000000, 0)]),
            twelve_plans(),
            json!([all(json!(3000))]),
        ));
        assert_eq!(
            changes(&a, &b),
            vec![line(
                "SKT",
                "sup",
                "폰A (SM-A)",
                "전체 유형: 270,000→300,000 (요금제 12개)"
            )]
        );
        let c = snap(car(
            json!([dev("SM-A", "폰A", 1000000, 0)]),
            twelve_plans(),
            json!([all(json!([3000, 2700, 2700]))]),
        ));
        let out = changes(&a, &c);
        assert_eq!(out.len(), 1);
        assert_eq!(
            out[0]["text"],
            json!("번호이동 270,000→300,000 (요금제 12개)")
        );
        // 유형마다 다르면 ' · '로 이어요. 네 가지 넘게 바뀌면 앞 셋과 '외 n가지'.
        let mixed: Vec<Value> = (0..12)
            .map(|i| json!([2700 + 100 * (i % 5), 2700, 2000]))
            .collect();
        let d = snap(car(
            json!([dev("SM-A", "폰A", 1000000, 0)]),
            twelve_plans(),
            json!([mixed]),
        ));
        assert_eq!(
            changes(&a, &d)[0]["text"],
            json!("번호이동 270,000→280,000 (요금제 3개), 270,000→290,000 (요금제 2개), 270,000→300,000 (요금제 2개) 외 1가지 · 신규 270,000→200,000 (요금제 12개)")
        );
    }

    #[test]
    fn empty_new_list_skipped() {
        let mut a = car(json!([dev("SM-A", "폰A", 1, 0)]), json!([]), json!([[]]));
        a["cards"]["pre"] = json!([[7, "카드", 15000]]);
        let mut b = a.clone();
        b["cards"]["pre"] = json!([]);
        assert!(changes(&snap(a.clone()), &snap(b)).is_empty());
        // 새 판 단말이 0개면 그 통신사는 건너뛰어요.
        let mut c = a.clone();
        c["devs"] = json!([]);
        c["cards"]["pre"] = json!([[8, "새 카드", 1000]]);
        assert!(changes(&snap(a.clone()), &snap(c)).is_empty());
        // 앞 판에 통신사가 없어도 건너뛰어요.
        assert!(changes(&json!({"car": {}}), &snap(a)).is_empty());
    }

    #[test]
    fn rows_follow_copy_order_and_names() {
        let mut a = car(
            json!([dev("SM-A", "폰A", 1, 0)]),
            json!([
                [40, "사십", 40000, "", "", "S"],
                [7, "칠", 7000, "", "", "S"]
            ]),
            json!([[null, null]]),
        );
        a["sups"] = json!([["부가갑", 3300, "부가"]]);
        a["ins"] = json!([["보험갑", 5000, "아이폰", ""], ["보험을", 6000, "", ""]]);
        a["cards"]["post"] = json!([[3, "디씨", 10000]]);
        let mut b = a.clone();
        // 요금제: 새 판 차례가 [30, 5, 40]이어도 번호 차례(5, 30, 40)로 봐요(사본의 객체 키 차례).
        b["plans"] = json!([
            [30, "삼십", 30000, "", "", "S"],
            [5, "오", 5000, "", "", "S"],
            [40, "사십", 41000, "", "", "S"]
        ]);
        b["vecs"] = json!([[null, null, null]]);
        b["sups"] = json!([["부가갑", 4400, "부가"]]);
        b["ins"] = json!([["보험갑", 5500, "아이폰", ""], ["보험을", 6000, "", ""]]);
        b["cards"]["pre"] = json!([[9, "제휴", 15000]]);
        b["cards"]["post"] = json!([[3, "디씨", 12000]]);
        let mut sa = snap(a);
        let mut sb = snap(b);
        sa["wired"] = json!({"SKB": {"INTERNET": [["k1", "기가 1G", 38500, 0, 1000]]}});
        sb["wired"] = json!({"SKB": {"INTERNET": [["k1", "기가 1G", 39600, 0, 1000], ["k2", "500M", 30000, 0, 500]]},
                             "KT": {"TV": [["t1", "TV 기본", 15000, 0, 0]]}});
        assert_eq!(
            changes(&sa, &sb),
            vec![
                line("SKT", "plan_add", "오", "5,000"),
                line("SKT", "plan_add", "삼십", "30,000"),
                line("SKT", "plan_fee", "사십", "40,000→41,000"),
                line("SKT", "plan_del", "칠", "7,000"),
                line("SKT", "sup_fee", "부가갑", "3,300→4,400"),
                line("SKT", "ins_fee", "보험갑 (아이폰)", "5,000→5,500"),
                line("SKT", "card", "제휴카드 제휴", "15,000"),
                line("SKT", "card", "DC카드 디씨", "10,000→12,000"),
                line("SKB", "wired", "인터넷 기가 1G", "38,500→39,600"),
                line("SKB", "wired", "인터넷 500M", "30,000"),
                line("KT", "wired", "TV TV 기본", "15,000"),
            ]
        );
    }

    #[test]
    fn cap_500() {
        let mut devs = vec![dev("SM-X", "그대로", 1, 0)];
        let a = snap(car(Value::from(devs.clone()), json!([]), json!([[]])));
        for i in 0..600 {
            devs.push(dev(&format!("N-{i}"), "새폰", 1000, 0));
        }
        let b = snap(car(Value::from(devs), json!([]), json!([[]])));
        let out = changes(&a, &b);
        assert_eq!(out.len(), 501);
        assert_eq!(out[499]["what"], json!("dev_add"));
        assert_eq!(out[500], line("", "more", "", "외 100건"));
    }

    #[test]
    fn won_rounds_like_js() {
        assert_eq!(won(1155000.0), "1,155,000");
        assert_eq!(won(999.0), "999");
        assert_eq!(won(2934.5), "2,935");
        assert_eq!(won(-1500.0), "-1,500");
        assert_eq!(won(-2.5), "-2");
        assert_eq!(won(0.0), "0");
    }
}
