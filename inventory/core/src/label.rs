//! 번호 먼저 찾기.
//!
//! 바코드 하나하나에서 폰클 번호(아이폰 일련번호, 갤럭시 7자리)를 바로 꺼내고, **번호 하나 = 폰 한 대**로 세요.
//! IMEI·EAN·EID 같은 나머지 바코드는 가장 가까운 번호에 붙여서 보여 주기만 해요(세는 데는 안 써요).
//!
//! 예전(0.0.1~0.0.3)에는 바코드를 위치·시간으로 '라벨'로 먼저 묶고 브랜드를 짐작했는데,
//! 라벨이 돌아가 있거나 박스 두 개가 이어지면 묶음이 틀려서 아이폰이 '갤럭시'로 나왔어요(2026-12-02 사장님 시험).
//!
//! 규칙은 2026-12-02 실제 박스 4개(아이폰 18 Pro 2, 갤럭시 A17, 갤럭시 S947N)로 확인했어요.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::codes::{classify, Kind};

/// 카메라가 읽은 바코드 하나. `bbox` = 왼쪽, 위, 오른쪽, 아래(사진 픽셀).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Read {
    pub raw: String,
    pub format: String,
    pub bbox: [f32; 4],
    /// 훑기에서 그 값을 확정한 때(시작부터 ms). 한 장 찍기에는 없어요.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub t_ms: Option<u64>,
    /// 읽는 방향 [x0, y0, x1, y1]: 바코드의 시작 쪽 가운데 → 끝 쪽 가운데(0.0.13부터, 엔진이 귀퉁이를 알려 줄 때만).
    /// 같은 라벨의 상품 바코드를 찾는 기준이에요. 예전 결과에는 없어요.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub axis: Option<[f32; 4]>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum Brand {
    Apple,
    Samsung,
    Unknown,
}

/// 폰 한 대(폰클 번호 하나). `not_phone`에서는 번호를 못 찾은 바코드 묶음이에요.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct UnitGuess {
    pub brand: Brand,
    /// 폰클 번호(아이폰 일련번호 10자리, 갤럭시 7자리)
    pub rep_no: Option<String>,
    pub imeis: Vec<String>,
    pub serial: Option<String>,
    pub model: Option<String>,
    pub ean: Option<String>,
    /// 갤럭시 줄 바코드 앞부분의 모델 코드("SMA175AA", "SMS942EV"). 모델·용량·색상마다 달라요. 없는 라벨도 있어요.
    #[serde(default)]
    pub code: Option<String>,
    pub others: Vec<String>,
    pub problems: Vec<String>,
    pub bbox: [f32; 4],
    /// 이 폰에 붙은 바코드 원문(번호 바코드 먼저)
    pub raws: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Analysis {
    pub units: Vec<UnitGuess>,
    pub not_phone: Vec<UnitGuess>,
}

/// 훑기: 번호 바코드와 이 시간(ms) 안에 읽힌 IMEI·EAN 등을 그 폰에 붙여요.
pub const LIVE_ATTACH_MS: u64 = 1500;

/// 한 장 찍기: 번호 바코드 길이의 이 배수 안에 있는 바코드만 그 폰에 붙여요.
const PHOTO_REACH: f32 = 4.0;

fn upper_alnum(v: &str) -> bool {
    !v.is_empty() && v.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

fn digits(b: &[u8]) -> bool {
    !b.is_empty() && b.iter().all(u8::is_ascii_digit)
}

/// Code 39 글자표(값 0~42 순서).
const CODE39: &[u8; 43] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";

/// 삼성 박스 바코드(줄 바코드·데이터매트릭스)의 끝 글자가 맞는 검사 글자인지:
/// 앞 글자들의 Code 39 값을 더해 43으로 나눈 나머지 자리의 글자예요(mod 43).
/// 2026-12-02 사장님 박스 6개 모델(A17·S947N·S948N·폴드 등), 바코드 10개 모두 맞았어요.
/// 잘못 읽었거나 모양만 비슷한 다른 바코드를 폰으로 세지 않으려고 꼭 확인해요.
fn samsung_check_ok(b: &[u8]) -> bool {
    let Some((&last, body)) = b.split_last() else { return false };
    let mut sum = 0usize;
    for c in body {
        match CODE39.iter().position(|x| x == c) {
            Some(i) => sum += i,
            None => return false,
        }
    }
    CODE39[sum % 43] == last
}

/// 바코드 하나에서 폰클 번호를 꺼내요. 폰 번호 바코드가 아니면 None.
pub fn number_of(read: &Read) -> Option<(Brand, String)> {
    // 갤럭시 끝 검사 글자는 빈칸일 수도 있어서, 앞뒤 공백을 지우지 않은 값으로 먼저 봐요.
    let exact = read.raw.to_uppercase();
    if !exact.is_ascii() {
        return None;
    }
    let e = exact.as_bytes();
    match read.format.as_str() {
        // 갤럭시 라벨 데이터매트릭스: 영어 3자 + 7자리 + 검사 글자 (A17 "AXE…", S947N "AXS…")
        "DATA_MATRIX" => {
            let ok = e.len() == 11 && e[..3].iter().all(u8::is_ascii_uppercase) && digits(&e[3..10]) && samsung_check_ok(e);
            return ok.then(|| (Brand::Samsung, exact[3..10].to_string()));
        }
        // QR(아이폰 안내·EID 등)과 다른 2차원 코드는 폰 번호가 아니에요
        "QR_CODE" | "AZTEC" | "PDF417" => return None,
        _ => {}
    }
    // 갤럭시 국내 라벨 줄 바코드: 영어로 시작 … + 7자리 + 검사 글자(숫자·영어 또는 - . 빈칸 $ / + %)
    // (A17 "SMA175AA…", S947N "CT85M…", S948N "CT5PM…", 폴드 "SMF971EV…", "CSB7M…", "CT0WM…", "CT0UM…")
    let n = e.len();
    if (12..=20).contains(&n) && e[0].is_ascii_uppercase() && upper_alnum(&exact[..n - 1]) && digits(&e[n - 8..n - 1]) && samsung_check_ok(e) {
        return Some((Brand::Samsung, exact[n - 8..n - 1].to_string()));
    }
    let v = read.raw.trim().to_uppercase();
    let b = v.as_bytes();
    if !upper_alnum(&v) {
        return None;
    }
    let apple = |s: &str| s.bytes().any(|c| c.is_ascii_uppercase()) && s.bytes().any(|c| c.is_ascii_digit());
    // 아이폰 일련번호 바코드: "S" + 10자리 ("(S) Serial No."), 옛 아이폰은 "S" + 12자리
    if (b.len() == 11 || b.len() == 13) && b[0] == b'S' && apple(&v[1..]) {
        return Some((Brand::Apple, v[1..].to_string()));
    }
    None
}

/// 손으로 넣은 번호의 모양만 봐요(다듬지 않아요). 아이폰은 영어·숫자 10자(둘 다 있어야 해요), 갤럭시는 숫자 7자예요.
pub fn number_ok(brand: &Brand, number: &str) -> bool {
    let b = number.as_bytes();
    match brand {
        Brand::Apple => {
            b.len() == 10
                && b.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
                && b.iter().any(u8::is_ascii_uppercase)
                && b.iter().any(u8::is_ascii_digit)
        }
        Brand::Samsung => b.len() == 7 && digits(b),
        Brand::Unknown => false,
    }
}

/// 종류를 모를 때 차례로 읽어 볼 바코드 종류예요(`number_of`가 서로 달리 읽는 둘).
pub const RAW_FORMATS_TO_TRY: [&str; 2] = ["DATA_MATRIX", "CODE_128"];

/// 바코드 원문을 다시 읽어서 브랜드·번호가 맞는지 봐요. 원문은 다듬지 않고 그대로 읽어요(갤럭시 검사 글자가 빈칸일 수 있어요).
pub fn number_matches(brand: &Brand, number: &str, raw: &str, format: Option<&str>) -> bool {
    let one = |f: &str| {
        let read = Read { raw: raw.to_string(), format: f.to_string(), bbox: [0.0; 4], t_ms: None, axis: None };
        number_of(&read).is_some_and(|(b, n)| &b == brand && n == number)
    };
    match format {
        Some(f) => one(f),
        None => RAW_FORMATS_TO_TRY.iter().any(|f| one(f)),
    }
}

/// 갤럭시 줄 바코드 앞부분의 모델 코드: "SMA175AA" + 7자리 + 검사 글자 → "SMA175AA".
/// 모델·용량·색상마다 달라요(S942 바이올렛 "SMS942EV", 블랙 "SMS942EK").
/// "CT85M…" 같은 다른 줄 바코드에는 모델 코드가 없어요. 데이터매트릭스("AXE…")는 앞부분이 3자뿐이라 아래 길이 규칙에서 걸러져요.
fn samsung_model_code(read: &Read) -> Option<String> {
    match number_of(read) {
        Some((Brand::Samsung, _)) => {}
        _ => return None,
    }
    // number_of가 통과시킨 값은 영어·숫자(ASCII)뿐이고 12자 이상이에요.
    let v = read.raw.to_uppercase();
    let prefix = &v[..v.len() - 8];
    (prefix.starts_with("SM") && prefix.len() >= 6).then(|| prefix.to_string())
}

fn width(b: &[f32; 4]) -> f32 {
    b[2] - b[0]
}
fn height(b: &[f32; 4]) -> f32 {
    b[3] - b[1]
}
fn area(b: &[f32; 4]) -> f32 {
    width(b) * height(b)
}
fn union(a: [f32; 4], b: &[f32; 4]) -> [f32; 4] {
    [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]
}

/// 두 사각형 사이 거리(겹치면 0).
fn rect_distance(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let dx = (a[0].max(b[0]) - a[2].min(b[2])).max(0.0);
    let dy = (a[1].max(b[1]) - a[3].min(b[3])).max(0.0);
    (dx * dx + dy * dy).sqrt()
}

fn center_inside(p: &[f32; 4], q: &[f32; 4]) -> bool {
    let (cx, cy) = ((p[0] + p[2]) / 2.0, (p[1] + p[3]) / 2.0);
    cx >= q[0] && cx <= q[2] && cy >= q[1] && cy <= q[3]
}

/// 겹친 조각에서 두 번 읽힌 같은 바코드인지: 겹치는 비율(IoU) 0.3 이상이거나 한쪽 가운데가 다른 쪽 안.
fn same_spot(a: &[f32; 4], b: &[f32; 4]) -> bool {
    let iw = (a[2].min(b[2]) - a[0].max(b[0])).max(0.0);
    let ih = (a[3].min(b[3]) - a[1].max(b[1])).max(0.0);
    let inter = iw * ih;
    let uni = area(a) + area(b) - inter;
    let iou = if uni > 0.0 { inter / uni } else { 0.0 };
    iou >= 0.3 || center_inside(a, b) || center_inside(b, a)
}

struct Unit {
    brand: Brand,
    number: String,
    sources: Vec<Read>,
    extras: Vec<Read>,
}

/// 번호 바코드는 번호별로 모으고(같은 번호 = 같은 폰), 나머지는 따로 돌려줘요.
fn split_numbers(reads: Vec<Read>) -> (Vec<Unit>, Vec<Read>) {
    let mut units: Vec<Unit> = Vec::new();
    let mut extras = Vec::new();
    for r in reads {
        match number_of(&r) {
            Some((brand, number)) => match units.iter_mut().find(|u| u.number == number) {
                Some(u) => u.sources.push(r),
                None => units.push(Unit { brand, number, sources: vec![r], extras: Vec::new() }),
            },
            None => extras.push(r),
        }
    }
    (units, extras)
}

fn push_unique(list: &mut Vec<String>, v: String) {
    if !list.contains(&v) {
        list.push(v);
    }
}

/// 폰 한 대(또는 번호 없는 묶음)의 화면용 정보를 만들어요.
fn build(brand: Brand, number: Option<String>, sources: &[Read], extras: &[Read]) -> UnitGuess {
    let mut imeis = Vec::new();
    let (mut model, mut ean) = (None, None);
    let mut others = Vec::new();
    let mut problems = Vec::new();
    let mut raws = Vec::new();
    let mut bbox = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];

    for r in sources.iter().chain(extras) {
        bbox = union(bbox, &r.bbox);
        push_unique(&mut raws, r.raw.trim().to_string());
    }
    for r in extras {
        let (kind, v) = classify(&r.raw);
        match kind {
            Kind::Imei => push_unique(&mut imeis, v),
            Kind::Ean13 => ean = ean.or(Some(v)),
            Kind::SamsungModel | Kind::ApplePart => model = model.or(Some(v)),
            _ => {
                if v.len() == 15 && v.bytes().all(|b| b.is_ascii_digit()) {
                    problems.push(format!("IMEI 검증 숫자가 안 맞아요: {v}"));
                }
                push_unique(&mut others, v);
            }
        }
    }

    if imeis.len() >= 3 {
        problems.push(TOO_MANY_IMEIS.into());
    }
    match (&brand, ean.as_deref()) {
        (Brand::Apple, Some(e)) if e.starts_with("880") => problems.push("갤럭시 박스 바코드가 섞였을 수 있어요".into()),
        (Brand::Samsung, Some(e)) if e.starts_with("019") => problems.push("아이폰 박스 바코드가 섞였을 수 있어요".into()),
        _ => {}
    }
    if sources.is_empty() && extras.is_empty() {
        bbox = [0.0; 4];
    }

    let code = sources.iter().find_map(samsung_model_code);
    UnitGuess { brand, serial: number.clone(), rep_no: number, imeis, model, ean, code, others, problems, bbox, raws }
}

fn finish(units: Vec<Unit>, leftover: Vec<Read>) -> Analysis {
    let not_phone = if leftover.is_empty() { Vec::new() } else { vec![build(Brand::Unknown, None, &[], &leftover)] };
    Analysis {
        units: units.into_iter().map(|u| build(u.brand, Some(u.number), &u.sources, &u.extras)).collect(),
        not_phone,
    }
}

fn by_position(a: &[f32; 4], b: &[f32; 4]) -> std::cmp::Ordering {
    a[1].partial_cmp(&b[1]).unwrap_or(std::cmp::Ordering::Equal).then(a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal))
}

/// 한 장 찍기: 번호마다 한 대. 나머지 바코드는 가장 가까운 번호 바코드에 붙여요.
pub fn analyze(reads: &[Read]) -> Analysis {
    // 겹친 조각에서 두 번 읽힌 같은 바코드는 하나만(상자가 큰 것)
    let mut unique: Vec<Read> = Vec::new();
    for read in reads {
        match unique.iter_mut().find(|u| u.raw.trim() == read.raw.trim() && same_spot(&u.bbox, &read.bbox)) {
            Some(existing) => {
                if area(&read.bbox) > area(&existing.bbox) {
                    *existing = read.clone();
                }
            }
            None => unique.push(read.clone()),
        }
    }
    unique.sort_by(|a, b| by_position(&a.bbox, &b.bbox));

    let (mut units, extras) = split_numbers(unique);
    let mut leftover = Vec::new();
    for e in extras {
        let nearest = units
            .iter()
            .enumerate()
            .flat_map(|(i, u)| u.sources.iter().map(move |s| (i, rect_distance(&e.bbox, &s.bbox), width(&s.bbox).max(height(&s.bbox)))))
            .min_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
        match nearest {
            Some((i, d, len)) if d <= PHOTO_REACH * len => units[i].extras.push(e),
            _ => leftover.push(e),
        }
    }
    units.sort_by(|a, b| {
        let anchor = |u: &Unit| u.sources.iter().fold([f32::MAX, f32::MAX, f32::MIN, f32::MIN], |acc, s| union(acc, &s.bbox));
        by_position(&anchor(a), &anchor(b))
    });
    finish(units, leftover)
}

/// 훑기: 번호마다 한 대(같은 박스를 다시 비춰도 한 대). 나머지 바코드는 시간이 가장 가까운 번호에 붙여요
/// (시간이 같으면 자리가 가장 가까운 번호에).
pub fn analyze_live(reads: &[Read]) -> Analysis {
    let mut ordered: Vec<Read> = reads.to_vec();
    ordered.sort_by_key(|r| r.t_ms.unwrap_or(0));
    let (mut units, extras) = split_numbers(ordered);
    let mut leftover = Vec::new();
    for e in extras {
        let t = e.t_ms.unwrap_or(0);
        // 시각이 가장 가까운 번호에 붙여요. 시각이 같으면(같은 영상·같은 사진에서 읽힌 것) 자리가 가까운 번호에:
        // 박스 여러 개가 한 화면에 있을 때 IMEI·상품 바코드가 제 박스에 붙어요.
        let nearest = units
            .iter()
            .enumerate()
            .flat_map(|(i, u)| u.sources.iter().map(move |s| (i, s.t_ms.unwrap_or(0).abs_diff(t), rect_distance(&e.bbox, &s.bbox))))
            .min_by(|a, b| a.1.cmp(&b.1).then(a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal)));
        match nearest {
            Some((i, dt, _)) if dt <= LIVE_ATTACH_MS => units[i].extras.push(e),
            _ => leftover.push(e),
        }
    }
    units.sort_by_key(|u| u.sources.iter().filter_map(|s| s.t_ms).min().unwrap_or(0));
    finish(units, leftover)
}

const TOO_MANY_IMEIS: &str = "IMEI가 3개 이상 붙었어요. 다른 박스 바코드가 섞였을 수 있어요";

/// 사진 여러 장(사진 파일에서 읽기): 사진마다 따로 묶고(좌표가 사진마다 달라요), 같은 폰클 번호는 한 대로 합쳐요.
/// 처음 나온 순서를 지키고, 뒤 사진에서만 읽힌 IMEI·상품 바코드를 보태요.
pub fn analyze_photos(photos: &[Vec<Read>]) -> Analysis {
    let mut units: Vec<UnitGuess> = Vec::new();
    let mut not_phone = Vec::new();
    for reads in photos {
        let one = analyze(reads);
        for u in one.units {
            match units.iter_mut().find(|have| have.brand == u.brand && have.rep_no == u.rep_no) {
                Some(have) => merge_unit(have, u),
                None => units.push(u),
            }
        }
        not_phone.extend(one.not_phone);
    }
    Analysis { units, not_phone }
}

/// 같은 폰이 다른 사진에서 또 나왔을 때: 새로 읽힌 것만 보태요.
fn merge_unit(have: &mut UnitGuess, more: UnitGuess) {
    for v in more.imeis {
        push_unique(&mut have.imeis, v);
    }
    for v in more.others {
        push_unique(&mut have.others, v);
    }
    for v in more.raws {
        push_unique(&mut have.raws, v);
    }
    for v in more.problems {
        push_unique(&mut have.problems, v);
    }
    have.model = have.model.take().or(more.model);
    have.ean = have.ean.take().or(more.ean);
    have.code = have.code.take().or(more.code);
    if have.imeis.len() >= 3 {
        push_unique(&mut have.problems, TOO_MANY_IMEIS.into());
    }
}

/// 같은 라벨 칸: 번호 줄 바코드에서 보아 그 폰의 상품 바코드가 있어야 할 자리. `u`는 번호 바코드를 읽는 쪽, `v`는 거기서 시계 방향으로
/// 90도(라벨의 아래쪽), `long`은 상품 바코드의 길이예요. 모두 번호 바코드 길이의 배수라 가까이 찍든 멀리 찍든 같아요. 비스듬히 찍으면 위아래만 눌려
/// 보여서 갤럭시의 `v`는 눌린 만큼 되돌려서 재요(`Line::flat`).
struct Cell {
    u: [f32; 2],
    v: [f32; 2],
    long: [f32; 2],
}

/// 사장님 박스 사진에서 잰 자리(갤럭시 u 0.49~0.65 · v −0.38~−0.20 · 길이 0.53, 아이폰 u 1.89 · v −0.21 · 길이 0.91)를 넉넉히 감싸되, 쌓은
/// 박스(간격 0.44부터)나 나란한 박스(3.5)의 것은 안 들어와요. `v`는 라벨의 높이만큼이에요: 맨 윗줄 글씨가 갤럭시 −0.45 · 아이폰 −0.47이라 제 것은 그
/// 위에 없는데, 박스가 앞뒤로 어긋나 있거나 아이폰을 계단처럼 겹쳐 쌓으면 옆 박스의 것이 바로 그 위에 보여요. `u`와 `long`은 잰 자리까지 좁히지
/// 않아요: 번호가 긴 라벨(S26 · 폴드)은 u 0.31 · 길이 0.43쯤으로 어림되고, 제 것이 칸 밖이면 옆 박스의 것이 들어와도 둘인 줄 몰라요.
/// 폰 앱의 `ModelLink`도 같은 규칙과 값이에요. 한쪽만 바꾸면 둘이 같이 읽는 자리 표(tests/data/same_label_cases.txt)의 시험이 떨어져요.
const GALAXY_CELL: Cell = Cell { u: [0.10, 1.20], v: [-0.45, -0.10], long: [0.30, 0.85] };
const IPHONE_CELL: Cell = Cell { u: [0.90, 3.00], v: [-0.50, 0.30], long: [0.50, 1.60] };
/// 갤럭시의 상품 바코드는 번호 바코드의 위 끝에서 번호 바코드 길이의 0.30배, 제 길이의 0.55배까지만 위에 있어요. 제 것은 0.20~0.21 · 0.37~0.40이고, 박스가
/// 앞뒤로 어긋나 바로 위에 보이는 뒤 박스의 것은 0.32 · 0.60부터예요. 번호 바코드의 길이는 글자 수를 따라가서 번호가 긴 라벨에서는 앞의 것이, 뒤 박스의 상품
/// 바코드가 더 길면(S947N 뒤의 A17) 뒤의 것이 못 막아서 둘 다 봐요. 위 끝에서 재는 까닭: 두 줄인 번호는 하나로 합쳐 읽히기도, 윗줄만 읽히기도 하는데 위 끝은
/// 같아요. 아랫줄만 읽히면 뒤 박스의 것과 못 가려서 물어요.
const GALAXY_UP_MAX: [f32; 2] = [0.30, 0.55];
/// 두 바코드의 방향이 이보다(도) 더 다르면 같은 라벨이 아니에요.
const LABEL_TURN_MAX: f32 = 20.0;

/// 네모 코드의 자리(`same_model_gtins`). 네모 코드는 작아서 거꾸로 상품 바코드에서 재요. `u` · `long`은 상품 바코드 길이의 배수(잰 자리는 u 0.37~0.68)이고,
/// `v`는 **네모 코드의 보이는 높이**의 배수예요: 둘이 같이 눌려서 비스듬해도 같아요. 제 것은 2.6~2.7이고, 쌓은 박스의 것은 위가 0 · 아래가 6.9부터, 앞뒤로
/// 어긋나 바로 위아래에 보이는 박스의 것은 3.7부터예요.
const SQUARE_CELL: Cell = Cell { u: [0.15, 0.95], v: [1.50, 3.20], long: [0.10, 0.35] };

/// 제 네모 코드가 안 읽히면 얼마나 비스듬한지 몰라요. 정면이라고 믿지 않고 30도쯤이라고 봐요. 옆 박스의 것이 안 눌려 보여도 그래요: 가까이에서 찍으면 같은
/// 사진에서도 박스마다 다르게 눌려 보여요.
const FLAT_UNKNOWN: f32 = 0.85;

/// 바코드를 읽는 방향(길이 1), 가운데, 길이, 보이는 높이, 라벨의 위아래가 눌려 보이는 만큼(정면이면 1).
struct Line {
    x: f32,
    y: f32,
    ux: f32,
    uy: f32,
    long: f32,
    high: f32,
    flat: f32,
}

fn line_of(read: &Read) -> Option<Line> {
    let [x0, y0, x1, y1] = read.axis?;
    let long = (x1 - x0).hypot(y1 - y0);
    let (ux, uy) = ((x1 - x0) / long, (y1 - y0) / long);
    // 감싼 네모의 가로 + 세로가 (길이 + 높이) × (|ux| + |uy|)예요. 네모 코드는 정사각형이라 눌린 만큼 납작하고, 옆에서 찍으면 길이가 눌려서 거꾸로 1보다 커요
    let [left, top, right, bottom] = read.bbox;
    let high = (right - left + bottom - top) / (ux.abs() + uy.abs()) - long;
    let flat = if read.format == "DATA_MATRIX" { (high / long).clamp(0.3, 1.6) } else { 1.0 };
    (long > 1.0).then_some(Line { x: (x0 + x1) / 2.0, y: (y0 + y1) / 2.0, ux, uy, long, high, flat })
}

/// 번호 바코드마다 회사, 번호, 네모 코드인지, 방향. 갤럭시의 줄 바코드가 얼마나 눌려 보이는지는 제 네모 코드로, 안 읽혔으면 가장 가까운 것으로 재요.
fn numbers_of(reads: &[Read]) -> Vec<(Brand, String, bool, Option<Line>)> {
    let square = |r: &Read| r.format == "DATA_MATRIX";
    let squares: Vec<(String, Line)> = reads.iter().filter(|r| square(r)).filter_map(|r| Some((number_of(r)?.1, line_of(r)?))).collect();
    let one = |r: &Read| {
        let (brand, number) = number_of(r)?;
        let mut line = line_of(r);
        if let (Some(line), Brand::Samsung, false) = (&mut line, &brand, square(r)) {
            let far = |(n, s): &(String, Line)| if *n == number { -1.0 } else { (s.x - line.x).hypot(s.y - line.y) };
            line.flat = squares.iter().min_by(|a, b| far(a).total_cmp(&far(b))).map_or(FLAT_UNKNOWN, |(n, s)| if *n == number { s.flat } else { s.flat.min(FLAT_UNKNOWN) });
        }
        Some((brand, number, square(r), line))
    };
    reads.iter().filter_map(one).collect()
}

/// 두 바코드가 나란한지(한 라벨의 바코드는 모두 나란해요).
fn same_way(a: &Line, b: &Line) -> bool {
    a.ux * b.ux + a.uy * b.uy >= LABEL_TURN_MAX.to_radians().cos()
}

/// 거울처럼 뒤집힌 사진(앞 카메라)인지. 쌓은 박스가 뒤집히면 아래 박스의 상품 바코드가 제자리에 있는 것처럼 보여요. 줄 바코드만으로는 모르고, 네모
/// 코드가 같은 번호의 줄 바코드와 나란하지 않아요(엔진이 ㄴ자 모서리로 방향을 알아서 90도 달라요. 그대로인 사진에서는 3도 안쪽이에요).
fn mirrored(reads: &[Read]) -> bool {
    let lines: Vec<(String, bool, Line)> = reads.iter().filter_map(|r| Some((number_of(r)?.1, r.format == "DATA_MATRIX", line_of(r)?))).collect();
    lines.iter().any(|(number, square, a)| *square && lines.iter().any(|(n, other, b)| !other && n == number && !same_way(a, b)))
}

/// 상품 바코드 13자리(UPC-A 12자리는 앞에 0). 상품 바코드가 아니면 None.
fn gtin_of(read: &Read) -> Option<String> {
    match (read.format.as_str(), classify(&read.raw)) {
        ("EAN_13" | "UPC_A", (Kind::Ean13, v)) => Some(v),
        _ => None,
    }
}

fn in_cell(brand: &Brand, number: &Line, gtin: &str, product: &Line) -> bool {
    // 880은 한국에서 만든 물건이에요: 갤럭시 박스의 상품 바코드는 880으로 시작하고 아이폰은 아니에요
    match (brand, gtin.starts_with("880")) {
        (Brand::Samsung, true) => {
            let up = (below(product, number, number) - number.high / 2.0) / number.flat;
            fits(&GALAXY_CELL, number, product, number.long * number.flat) && up <= GALAXY_UP_MAX[0] * number.long && up <= GALAXY_UP_MAX[1] * product.long
        }
        // 손으로 겹쳐 쌓은 아이폰은 서로 조금 돌아가 있어요. 상품 바코드가 멀어서(u 1.89) 번호의 방향으로만 재면 옆 박스의 것이 제자리로 보여요. 상품
        // 바코드의 방향으로 재도 그 높이여야 해요
        (Brand::Apple, false) => fits(&IPHONE_CELL, number, product, number.long) && within(below(number, product, product), number.long, IPHONE_CELL.v),
        _ => false,
    }
}

/// `from`에서 보아 `to`가 그 칸에 있는지(자리 · 길이 · 방향). `tall`은 `v`를 재는 단위예요.
fn fits(cell: &Cell, from: &Line, to: &Line, tall: f32) -> bool {
    within((to.x - from.x) * from.ux + (to.y - from.y) * from.uy, from.long, cell.u)
        && within(below(from, to, from), tall, cell.v)
        && within(to.long, from.long, cell.long)
        && same_way(from, to)
}

/// `way`의 방향으로 재서 `to`가 `from`보다 얼마나 아래에 있는지.
fn below(from: &Line, to: &Line, way: &Line) -> f32 {
    (to.y - from.y) * way.ux - (to.x - from.x) * way.uy
}

fn within(v: f32, unit: f32, [least, most]: [f32; 2]) -> bool {
    (least..=most).contains(&(v / unit))
}

/// 사진 한 장에서 번호마다 같은 라벨의 상품 바코드(번호 → 13자리). **확실한 것만** 있어요: 여기 없는 번호 옆에 있는 상품 바코드는 옆 박스
/// 것일 수 있어요(`analyze`는 가장 가까운 것을 붙여서, 쌓은 박스를 기울여 찍으면 남의 것이 붙어요).
///
/// 앱의 `ModelLink`와 같은 규칙이에요: 읽는 방향(`axis`)을 아는 번호 줄 바코드의 칸에 든 것만 그 폰의 것이에요. 한 상품 바코드가 두 번호의
/// 칸에 들거나 한 칸에 다른 상품 바코드가 둘이면 어느 것인지 몰라요. 거울처럼 뒤집힌 사진이면 아무것도 없어요.
pub fn label_gtins(reads: &[Read]) -> BTreeMap<String, String> {
    if mirrored(reads) {
        return BTreeMap::new();
    }
    let mut numbers = numbers_of(reads);
    // 데이터매트릭스는 작고 방향이 90도씩 헷갈려서 기준으로 안 써요
    numbers.iter_mut().filter(|n| n.2).for_each(|n| n.3 = None);
    // 방향을 모르는 번호가 있으면 그 라벨의 칸을 몰라요. 그 박스의 상품 바코드가 옆 번호의 칸에 들어와도 가려낼 수 없으니, 그 사진에서는
    // 같은 회사 것을 아무에게도 안 붙여요
    let placed = |number: &str| numbers.iter().any(|(_, n, _, line)| n == number && line.is_some());
    let blind: Vec<&Brand> = numbers.iter().filter(|(_, n, ..)| !placed(n)).map(|(brand, ..)| brand).collect();
    let mut found: BTreeMap<String, Option<String>> = BTreeMap::new(); // None: 어느 것인지 몰라요
    for r in reads {
        let (Some(gtin), Some(product)) = (gtin_of(r), line_of(r)) else { continue };
        let owners: BTreeSet<&String> = numbers
            .iter()
            .filter(|(brand, _, _, line)| line.as_ref().is_some_and(|line| in_cell(brand, line, &gtin, &product)) && !blind.contains(&brand))
            .map(|(_, number, ..)| number)
            .collect();
        for number in &owners {
            let sure = owners.len() == 1 && found.get(*number).is_none_or(|have| have.as_ref() == Some(&gtin));
            found.insert((*number).clone(), sure.then(|| gtin.clone()));
        }
    }
    found.into_iter().filter_map(|(number, gtin)| Some((number, gtin?))).collect()
}

/// 사진 한 장에서 그 회사의 상품 바코드 값이 한 가지뿐일 때(같은 모델 박스를 쌓아 찍은 것) 번호마다 상품 바코드(번호 → 13자리). `label_gtins`처럼
/// **확실한 것만** 있어요. 네모 코드로만 읽힌 박스가 섞여서 `label_gtins`가 답하지 못한 번호도 있어요.
///
/// 값이 한 가지면 어느 것이 어느 박스의 것이든 답이 같아요. 하지만 제 것이 안 보이는 박스는 다른 모델일 수 있어서, 제 칸에 그 번호만의 상품
/// 바코드가 있는 번호만이에요. 수만 세면 틀려요: 쌓은 박스의 맨 위는 상품 바코드 쪽이, 맨 아래는 번호 쪽이 잘리면 수는 맞는데 맨 위 박스의 것은
/// 없어요.
pub fn same_model_gtins(reads: &[Read]) -> BTreeMap<String, String> {
    let mut sure = BTreeMap::new();
    if mirrored(reads) {
        return sure;
    }
    for brand in [Brand::Samsung, Brand::Apple] {
        let products: Vec<(String, Option<Line>)> =
            reads.iter().filter_map(|r| Some((gtin_of(r)?, line_of(r)))).filter(|(gtin, _)| gtin.starts_with("880") == (brand == Brand::Samsung)).collect();
        let Some((gtin, _)) = products.first() else { continue };
        if products.iter().any(|(other, _)| other != gtin) {
            continue;
        }
        let numbers: Vec<_> = numbers_of(reads).into_iter().filter(|(b, ..)| *b == brand).collect();
        let mut own: BTreeSet<&String> = BTreeSet::new();
        for product in products.iter().filter_map(|(_, line)| line.as_ref()) {
            let at_home = |square: bool, line: &Line| if square { fits(&SQUARE_CELL, product, line, line.long * line.flat) } else { in_cell(&brand, line, gtin, product) };
            let mut owners: BTreeSet<&String> =
                numbers.iter().filter(|(_, _, square, line)| line.as_ref().is_some_and(|line| at_home(*square, line))).map(|(_, number, ..)| number).collect();
            if owners.len() == 1 {
                own.append(&mut owners);
            }
        }
        // 방향을 아는 줄 바코드가 없는 번호는 제 것이 보여야 해요. 안 보이면 그것이 옆 번호의 칸에 들었는지 몰라서 `label_gtins`처럼 아무에게도
        // 안 붙여요
        let placed = |number: &String| numbers.iter().any(|(_, n, square, line)| n == number && !square && line.is_some());
        if numbers.iter().all(|(_, number, ..)| own.contains(number) || placed(number)) {
            sure.extend(own.into_iter().map(|number| (number.clone(), gtin.clone())));
        }
    }
    sure
}
