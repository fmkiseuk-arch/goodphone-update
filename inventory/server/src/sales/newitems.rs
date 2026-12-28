//! 새 항목 보이기 = N(약속 1-2, 사본 `newShow_`): 앞 판에 없던 부가·보험·카드·유선 상품을 `hide`에 더해요.
//! 단말·요금제는 늘 보여요. 순수 함수예요.

use super::{CARS, CAR_SHORT, WIRED, WTYPES};
use serde_json::{Map, Value};
use std::collections::HashSet;

static NULL: Value = Value::Null;

fn g<'a>(v: &'a Value, k: &str) -> &'a Value {
    v.get(k).unwrap_or(&NULL)
}

/// 목록 줄의 `i`번째 칸 글들.
fn names(list: &Value, i: usize) -> Vec<String> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| r.get(i).and_then(Value::as_str).map(str::to_string))
        .filter(|s| !s.is_empty())
        .collect()
}

/// 새 목록에서 앞 목록에 없던 이름(새 목록 차례, 겹침 빼고).
fn fresh(prev: &Value, next: &Value, i: usize) -> Vec<String> {
    let old: HashSet<String> = names(prev, i).into_iter().collect();
    let mut seen = HashSet::new();
    names(next, i)
        .into_iter()
        .filter(|n| !old.contains(n) && seen.insert(n.clone()))
        .collect()
}

/// `set['새 항목 보이기']`가 `N`인 통신사의 새 부가·보험·카드·유선을 `hide`에 더한 새 `hide`.
/// 더할 것이 없으면 `None`. 앞 판에 없던 통신사는 첫 받기처럼 숨기지 않아요.
pub fn hide_new(prev: &Value, snap: &Value, set: &Value, hide: &Value) -> Option<Value> {
    let mut out: Map<String, Value> = hide.as_object().cloned().unwrap_or_default();
    let mut added = false;
    let mut push = |group: &str, item: String| {
        let list = out
            .entry(group.to_string())
            .or_insert_with(|| Value::Array(Vec::new()));
        if !list.is_array() {
            *list = Value::Array(Vec::new());
        }
        let arr = list.as_array_mut().expect("배열");
        if !arr.iter().any(|x| x.as_str() == Some(item.as_str())) {
            arr.push(Value::String(item));
            added = true;
        }
    };
    let show = g(set, "새 항목 보이기");
    for (ci, car) in CARS.iter().enumerate() {
        if g(show, car).as_str().map(str::trim) != Some("N") {
            continue;
        }
        let (a, b) = (g(g(prev, "car"), car), g(g(snap, "car"), car));
        if a.is_null() || b.is_null() {
            continue;
        }
        let s = CAR_SHORT(car);
        for n in fresh(g(a, "sups"), g(b, "sups"), 0) {
            push("부가", format!("{s}|{n}"));
        }
        for n in fresh(g(a, "ins"), g(b, "ins"), 0) {
            push("보험", format!("{s}|{n}"));
        }
        for (kind, label) in [("pre", "제휴카드"), ("post", "DC카드")] {
            let (ca, cb) = (g(g(a, "cards"), kind), g(g(b, "cards"), kind));
            for n in fresh(ca, cb, 1) {
                push("카드", format!("{s}|{label}|{n}"));
            }
        }
        // 유선: 사본 CAR2W(SKT → SKB, KT → KT, LGUPLUS → LGUPLUS)는 통신사 자리와 같아요.
        let (wcar, wname) = WIRED[ci];
        let (wa, wb) = (g(g(prev, "wired"), wcar), g(g(snap, "wired"), wcar));
        if wa.is_null() {
            continue;
        }
        for t in WTYPES {
            for k in fresh(g(wa, t), g(wb, t), 0) {
                push("유선", format!("{wname}|{k}"));
            }
        }
    }
    added.then_some(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn car(sup: &str, card: &str) -> Value {
        json!({"sups": [["부가A", 1, "부가"], [sup, 2, "부가"]], "ins": [["보험A", 1, "전체", ""]],
               "cards": {"pre": [[1, card]], "post": []}, "devs": [], "plans": []})
    }

    #[test]
    fn hides_only_new_items_of_n_cars() {
        let prev = json!({"car": {"SKT": car("부가A", "카드A"), "KT": car("부가A", "카드A")},
                          "wired": {"SKB": {"INTERNET": [["k1", "a", 1, 0, 0]]}}});
        let next = json!({"car": {"SKT": car("부가N", "카드N"), "KT": car("부가N", "카드N"), "LGUPLUS": car("x", "y")},
                          "wired": {"SKB": {"INTERNET": [["k1", "a", 1, 0, 0], ["k2", "b", 1, 0, 0]]}}});
        let set = json!({"새 항목 보이기": {"SKT": "N", "KT": "Y", "LGUPLUS": "N"}});
        let got = hide_new(&prev, &next, &set, &json!({"단말": ["SK|X"]})).unwrap();
        assert_eq!(
            got,
            json!({"단말": ["SK|X"], "부가": ["SK|부가N"], "카드": ["SK|제휴카드|카드N"], "유선": ["SKT|k2"]})
        );
        // 이미 숨긴 것만 새로 나오면 바뀐 게 없어요
        assert_eq!(hide_new(&prev, &next, &set, &got), None);
        // 모두 Y면 아무것도 안 해요
        let all_y = json!({"새 항목 보이기": {"SKT": "", "KT": "Y"}});
        assert_eq!(hide_new(&prev, &next, &all_y, &json!({})), None);
    }
}
