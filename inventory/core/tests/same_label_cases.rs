//! 같은 라벨 자리 표(data/same_label_cases.txt)로 label_gtins를 시험해요. 폰 앱의 ModelLinkCasesTest도 같은 파일을 읽어요: 두 규칙이 갈라지면 앱에서는 붙고
//! PC에서는 안 붙는(또는 거꾸로) 상자가 생겨요. 줄의 뜻은 그 파일 머리에 있어요.
use goodphone_core::*;
use std::collections::{BTreeMap, HashMap};

const CASES: &str = include_str!("data/same_label_cases.txt");
/// 번호 바코드 길이(픽셀).
const L: f32 = 400.;

/// 갤럭시인지, 번호 바코드의 높이, 상품 바코드의 옆 · 아래 · 길이, 네모 코드의 옆 · 아래 · 크기.
struct Label { galaxy: bool, high: f32, product: Vec<f32>, square: Option<Vec<f32>> }

fn floats<'a>(texts: impl IntoIterator<Item = &'a str>) -> Vec<f32> { texts.into_iter().map(|t| t.parse().unwrap_or_else(|_| panic!("숫자가 아니에요: {t}"))).collect() }
fn turned(x: f32, y: f32, deg: f32) -> (f32, f32) { let (s, c) = deg.to_radians().sin_cos(); (x * c - y * s, x * s + y * c) }
/// 글자(A · b …)가 몇 번째인지.
fn nth(letter: &str) -> usize { "abc".find(&letter.to_lowercase()).unwrap() }
/// 삼성 박스 바코드의 끝 검사 글자를 붙여요.
fn sam(body: String) -> String {
    const A: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";
    let sum: usize = body.chars().map(|c| A.find(c).unwrap()).sum();
    format!("{body}{}", A.as_bytes()[sum % 43] as char)
}
/// 상품 바코드 12자리에 검사 숫자를 붙여요.
fn ean(body: &str) -> String {
    let sum: u32 = body.bytes().enumerate().map(|(i, b)| u32::from(b - b'0') * if i % 2 == 1 { 3 } else { 1 }).sum();
    format!("{body}{}", (10 - sum % 10) % 10)
}

/// deg도 돌려 찍은 사진의 바코드들과, 글자마다의 값(A → 번호, a → 상품 바코드).
fn photo(labels: &HashMap<&str, Label>, shot: &str, boxes: &str, deg: f32) -> (Vec<Read>, HashMap<String, String>) {
    let mirrored = shot.split_whitespace().any(|t| t == "거울");
    let pressed: f32 = shot.split_whitespace().filter(|t| *t != "거울").map(|t| t.strip_prefix("눌림=").unwrap().parse().unwrap()).next().unwrap_or(1.);
    let (mut reads, mut names) = (Vec::new(), HashMap::new());
    for one in boxes.split(';') {
        let words: Vec<&str> = one.split_whitespace().collect();
        let label = &labels[words[0]];
        let more: HashMap<&str, &str> = words[3..].iter().map(|t| t.split_once('=').unwrap()).collect();
        for key in more.keys() { assert!(["옆", "아래", "돌림", "크기", "눌림", "없음", "방향없음", "상품", "높이"].contains(key), "모르는 말: {key}"); }
        let of = |key: &str, or: f32| more.get(key).map_or(or, |v| v.parse().unwrap());
        let has = |key: &str, what: &str| more.get(key).is_some_and(|v| v.split(',').any(|w| w == what));
        let (number, gtin) = if label.galaxy {
            (format!("100000{}", nth(words[1]) + 1), ean(["880609767943", "880609512345", "880609700001"][nth(words[2])]))
        } else {
            (["QW3RT5YU8P", "V7M2K9QXD4", "K7QX2MPL4D"][nth(words[1])].to_string(), ean(["019595141919", "019595140001", "019595140002"][nth(words[2])]))
        };
        let mut product = more.get("상품").map_or_else(|| label.product.clone(), |v| floats(v.split(',')));
        product.resize(4, 0.);
        let mut bars = vec![
            ("번호", if label.galaxy { sam(format!("SMA175AA{number}")) } else { format!("S{number}") }, "CODE_128", [0., 0., 1., of("높이", label.high), 0.]),
            ("상품", gtin.clone(), "EAN_13", [product[0], product[1], product[2], 0.06, product[3]]),
        ];
        if let Some(square) = &label.square { bars.push(("네모", sam(format!("AXE{number}")), "DATA_MATRIX", [square[0], square[1], square[2], square[2], 0.])); }
        for (name, raw, format, [u, v, wide, high, own]) in bars.into_iter().filter(|b| !has("없음", b.0)) {
            // 라벨 위의 자리 → 상자가 놓인 자리(돌리고, 눌러 보이게 하고, 옮겨요) → 사진
            let at = |x: f32, y: f32| {
                let (x, y) = turned(x, y, own);
                let (x, y) = turned((u + x) * of("크기", 1.), (v + y) * of("크기", 1.), of("돌림", 0.));
                let (x, y) = (x + of("옆", 0.), y * of("눌림", pressed) + of("아래", 0.));
                let (x, y) = turned(if mirrored { -x } else { x }, y, deg);
                (x * L, y * L)
            };
            let [a, b, c, d] = [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)].map(|(x, y): (f32, f32)| at(x * wide / 2., y * high / 2.));
            // 엔진은 네모 코드의 방향을 ㄴ자 모서리로 알아서, 뒤집힌 사진이면 아래에서 위로 읽힌 것처럼 봐요
            let [a, b, c, d] = if mirrored && name == "네모" { [d, a, b, c] } else { [a, b, c, d] };
            let (xs, ys) = ([a.0, b.0, c.0, d.0], [a.1, b.1, c.1, d.1]);
            let bbox = [xs.into_iter().fold(f32::MAX, f32::min), ys.into_iter().fold(f32::MAX, f32::min), xs.into_iter().fold(f32::MIN, f32::max), ys.into_iter().fold(f32::MIN, f32::max)];
            let axis = [(a.0 + d.0) / 2., (a.1 + d.1) / 2., (b.0 + c.0) / 2., (b.1 + c.1) / 2.];
            reads.push(Read { raw, format: format.into(), bbox, t_ms: None, axis: (!has("방향없음", name)).then_some(axis) });
        }
        names.insert(words[1].to_string(), number);
        names.insert(words[2].to_string(), gtin);
    }
    (reads, names)
}

#[test] fn every_shared_case_gives_its_answer() {
    let (mut labels, mut seen, mut wrong) = (HashMap::new(), [0; 3], Vec::new());
    for (row, line) in CASES.lines().enumerate().filter(|(_, l)| !l.trim().is_empty() && !l.starts_with('#')) {
        if let Some(label) = line.strip_prefix("라벨 ") {
            let w: Vec<&str> = label.split_whitespace().collect();
            assert!(w[3] == "상품" && w.get(7).is_none_or(|w| *w == "네모"), "{row}: {line}");
            let of = |at: std::ops::Range<usize>| w.get(at).map(|s| floats(s.iter().copied()));
            labels.insert(w[0], Label { galaxy: w[1] == "갤럭시", high: floats([w[2]])[0], product: of(4..7).unwrap(), square: of(8..11) });
            continue;
        }
        let [what, shot, boxes, answer] = line.split('|').map(str::trim).collect::<Vec<_>>()[..] else { panic!("{}째 줄: {line}", row + 1) };
        for deg in [0., 33., 90., 147., 180., 270., -61.] {
            let (reads, names) = photo(&labels, shot, boxes, deg);
            let mut want = BTreeMap::new();
            for (number, own) in answer.split_whitespace().map(|a| a.split_once('=').unwrap()) {
                seen[["-", "?"].iter().position(|k| *k == own).unwrap_or(2)] += 1;
                if own != "-" && own != "?" { want.insert(names[number].clone(), names[own].clone()); }
                else { assert!(names.contains_key(number), "{}째 줄: {number}", row + 1); }
            }
            let got = label_gtins(&reads);
            if got != want { wrong.push(format!("{}째 줄 {what} ({deg}도): {got:?}, 답은 {want:?}", row + 1)); break; }
        }
    }
    assert!(wrong.is_empty(), "{}개:\n{}", wrong.len(), wrong.join("\n"));
    assert!(seen.iter().all(|n| *n > 20), "없음 · 의심 · 붙음이 모두 있어야 해요: {seen:?}");
}
