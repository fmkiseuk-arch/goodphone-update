//! 같은 라벨의 상품 바코드(label_gtins): 상자를 쌓거나 나란히 놓고 어떻게 기울여 찍어도, 사진 끝이 어디서 잘려도 옆 상자의 것을 안 붙여요.
//! 자리는 2026-12-02 사장님이 보낸 실제 라벨에서 잰 것이고(numbers.rs의 배치), 번호는 같은 형식의 가짜 값이에요(공개 저장소).
//! 규칙은 앱의 `ModelLink`와 같아요(두 쪽이 같이 읽는 자리 표는 same_label_cases.rs). 아이폰은 상품 바코드 쪽에서도 재고, 갤럭시는 비스듬히 봐서
//! 눌린 만큼 되돌려서 재요.
use goodphone_core::*;

/// 사진 속 바코드 하나: 값, 형식, 반듯하게 놓였을 때의 네모.
#[derive(Clone)]
struct Bar { raw: String, format: &'static str, at: [f32; 4] }

fn bar(raw: &str, format: &'static str, at: [f32; 4]) -> Bar { Bar { raw: raw.into(), format, at } }
fn moved(bars: Vec<Bar>, dx: f32, dy: f32) -> Vec<Bar> {
    bars.into_iter().map(|b| Bar { at: [b.at[0] + dx, b.at[1] + dy, b.at[2] + dx, b.at[3] + dy], ..b }).collect()
}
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

/// 갤럭시 라벨의 번호 줄 바코드 길이. 쌓은 상자의 간격을 이것으로 재요.
const L: f32 = 1674.;
fn galaxy(seven: &str, ean: &str) -> Vec<Bar> {
    vec![
        bar(ean, "EAN_13", [1783., 1888., 2671., 1994.]),
        bar(&sam(format!("SMA175AA{seven}")), "CODE_128", [306., 2298., 1980., 2400.]),
        bar(&sam(format!("SMA175AA{seven}")), "CODE_128", [306., 2468., 1980., 2568.]),
        bar(&sam(format!("AXE{seven}")), "DATA_MATRIX", [2466., 2342., 2649., 2522.]),
    ]
}
fn iphone(serial: &str, upc: &str) -> Vec<Bar> {
    vec![
        bar("89049032000000000000000000000017", "CODE_128", [243., 1127., 808., 1162.]),
        bar(upc, "EAN_13", [871., 1137., 1169., 1165.]),
        bar("352593000000024", "CODE_128", [870., 1209., 1247., 1237.]),
        bar(serial, "CODE_128", [237., 1210., 565., 1231.]),
        bar("352593000000016", "CODE_128", [233., 1275., 611., 1306.]),
    ]
}

/// 통째로 시계 방향으로 deg도 돌려서 찍은 사진.
fn taken(bars: &[Bar], deg: f32) -> Vec<Read> { placed(bars, deg, [1500., 3000.], [0., 0.]) }
/// pin을 축으로 시계 방향으로 deg도 돌리고 그 축을 to에 놓아요(상자마다 따로 놓을 때).
fn placed(bars: &[Bar], deg: f32, pin: [f32; 2], to: [f32; 2]) -> Vec<Read> {
    let (s, c) = deg.to_radians().sin_cos();
    let at = |x: f32, y: f32| ((x - pin[0]) * c - (y - pin[1]) * s + to[0], (x - pin[0]) * s + (y - pin[1]) * c + to[1]);
    bars.iter().map(|Bar { raw, format, at: [x0, y0, x1, y1] }| {
        let (from, to) = (at(*x0, (y0 + y1) / 2.), at(*x1, (y0 + y1) / 2.));
        let corners = [at(*x0, *y0), at(*x1, *y0), at(*x1, *y1), at(*x0, *y1)];
        let mut bbox = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for (x, y) in corners { bbox = [bbox[0].min(x), bbox[1].min(y), bbox[2].max(x), bbox[3].max(y)]; }
        Read { raw: raw.clone(), format: (*format).into(), bbox, t_ms: None, axis: Some([from.0, from.1, to.0, to.1]) }
    }).collect()
}
/// 위아래나 옆이 잘린 사진들: along(1은 위아래, 0은 옆)의 어디서 어디까지 찍혔는지를 모두 해 봐요. 통째로 들어온 바코드만 읽혀요.
fn cropped(reads: &[Read], along: usize) -> Vec<Vec<Read>> {
    reads.iter().map(|r| r.bbox[along]).flat_map(|from| reads.iter().map(move |r| (from, r.bbox[along + 2]))).filter(|(from, to)| from < to)
        .map(|(from, to)| reads.iter().filter(|r| r.bbox[along] >= from && r.bbox[along + 2] <= to).cloned().collect())
        .collect()
}

const SEVENS: [&str; 4] = ["1000001", "1000002", "1000003", "1000004"];
/// 모델이 다른 갤럭시 상자 넷을 pitch(번호 바코드 길이의 배수)만큼씩 아래로 쌓은 것과, 번호마다 제 상품 바코드.
fn stack(pitch: f32) -> (Vec<Bar>, Vec<(&'static str, String)>) {
    let mine: Vec<_> = SEVENS.iter().zip(["880609767943", "880609512345", "880609700001", "880609633333"]).map(|(n, e)| (*n, ean(e))).collect();
    (mine.iter().enumerate().flat_map(|(i, (n, e))| moved(galaxy(n, e), 0., i as f32 * pitch * L)).collect(), mine)
}
fn gtin_of(mine: &[(&str, String)], number: &str) -> String { mine.iter().find(|(n, _)| *n == number).unwrap().1.clone() }

#[test] fn stacked_boxes_each_get_their_own_product_barcode() {
    // 간격은 저장소에 적힌 진짜 사진에서 잰 것이에요(0.44~0.65배). 라벨이 어느 쪽으로 돌아가 있어도 같아요.
    for pitch in [0.44, 0.5, 0.55, 0.62, 0.65] {
        let (bars, mine) = stack(pitch);
        for deg in (-180..180).step_by(7) {
            let got = label_gtins(&taken(&bars, deg as f32));
            assert_eq!(got.into_iter().collect::<Vec<_>>(), mine.iter().map(|(n, e)| (n.to_string(), e.clone())).collect::<Vec<_>>(), "간격 {pitch} {deg}도");
        }
    }
}

#[test] fn a_photo_cut_anywhere_never_gives_the_next_box() {
    // 맨 위 상자는 상품 바코드 쪽이, 맨 아래 상자는 번호 쪽이 잘리면 보이는 것의 수는 맞는데 한 칸씩 어긋나요.
    let (mut photos, mut own) = (0, 0);
    for pitch in [0.44, 0.5, 0.55, 0.6, 0.65] {
        let (bars, mine) = stack(pitch);
        for deg in (-20..=20).step_by(2) {
            for turn in [0, 90, 180, 270] {
                for seen in cropped(&taken(&bars, (deg + turn) as f32), if turn % 180 == 0 { 1 } else { 0 }) {
                    photos += 1;
                    for (number, gtin) in label_gtins(&seen) {
                        own += 1;
                        assert_eq!(gtin, gtin_of(&mine, &number), "간격 {pitch}, {deg}+{turn}도, {number}: {seen:?}");
                    }
                }
            }
        }
    }
    assert!(photos > 40_000 && own > photos / 2, "사진 {photos}장에서 {own}대");
}

#[test] fn a_barcode_that_was_not_read_never_gives_the_next_box() {
    // 못 읽은 바코드가 셋까지 있어도(한 상자의 번호 셋이 모두 안 읽혀도) 옆 상자의 것이 붙지 않아요.
    for pitch in [0.44, 0.55, 0.65] {
        let (bars, mine) = stack(pitch);
        for deg in [-12, 0, 9] {
            let reads = taken(&bars, deg as f32);
            for (a, b, c) in (0..reads.len()).flat_map(|a| (a..reads.len()).flat_map(move |b| (b..16).map(move |c| (a, b, c)))) {
                let seen: Vec<Read> = reads.iter().enumerate().filter(|(i, _)| ![a, b, c].contains(i)).map(|(_, r)| r.clone()).collect();
                for (number, gtin) in label_gtins(&seen) { assert_eq!(gtin, gtin_of(&mine, &number), "간격 {pitch}, {deg}도, {a} {b} {c}"); }
            }
        }
    }
}

#[test] fn one_phone_next_to_another_boxs_product_barcode_gets_nothing() {
    // 폰이 하나뿐인 사진도 같아요: 제 상품 바코드는 잘렸고, 보이는 것은 바로 아래(위) 상자의 것이에요.
    let (bars, _) = stack(0.5);
    for (numbers, product) in [(1..4, 4), (5..8, 0)] {
        let seen: Vec<Bar> = bars[numbers].iter().chain([&bars[product]]).cloned().collect();
        for deg in (-180..180).step_by(4) { assert!(label_gtins(&taken(&seen, deg as f32)).is_empty(), "{deg}도 {product}"); }
    }
}

#[test] fn iphones_side_by_side_each_get_their_own() {
    // 나란히 놓은 아이폰 상자의 간격은 일련번호 바코드 길이(328)의 3.5배쯤이에요.
    let mine = [("QW3RT5YU8P", "0195951419190".to_string()), ("V7M2K9QXD4", ean("019595140001")), ("K7QX2MPL4D", ean("019595140002"))];
    let bars: Vec<Bar> = mine.iter().enumerate().flat_map(|(i, (n, e))| moved(iphone(&format!("S{n}"), e), i as f32 * 3.5 * 328., 0.)).collect();
    for deg in (-20..=20).step_by(4) {
        for turn in [0, 90, 180, 270] {
            let reads = taken(&bars, (deg + turn) as f32);
            assert_eq!(label_gtins(&reads).len(), 3, "{deg}+{turn}도");
            for seen in cropped(&reads, if turn % 180 == 0 { 0 } else { 1 }) {
                for (number, gtin) in label_gtins(&seen) { assert_eq!(gtin, gtin_of(&mine, &number), "{deg}+{turn}도 {seen:?}"); }
            }
        }
    }
}

#[test] fn iphone_and_galaxy_in_one_photo_never_swap() {
    // 갤럭시 상자의 상품 바코드는 880으로 시작하고 아이폰은 아니에요. 서로의 칸에 들어와도 안 붙어요.
    let both: Vec<Bar> = iphone("SQW3RT5YU8P", "0195951419190").into_iter().chain(moved(galaxy("1234567", "8806097679431"), 1600., 0.)).collect();
    let got = label_gtins(&taken(&both, 5.));
    assert_eq!(got.get("QW3RT5YU8P").map(String::as_str), Some("0195951419190"));
    assert_eq!(got.get("1234567").map(String::as_str), Some("8806097679431"));
    let odd = |raw: &str, label: Vec<Bar>| taken(&label.into_iter().map(|b| if b.format == "EAN_13" { bar(raw, "EAN_13", b.at) } else { b }).collect::<Vec<_>>(), 0.);
    assert!(label_gtins(&odd("0195951419190", galaxy("1234567", "8806097679431"))).is_empty());
    assert!(label_gtins(&odd("8806097679431", iphone("SQW3RT5YU8P", "0195951419190"))).is_empty());
}

#[test] fn a_number_without_a_direction_stops_its_brand() {
    let (bars, mine) = stack(0.6);
    let all = taken(&bars, 6.); // 셋째 상자는 8(상품 바코드) · 9 · 10(번호 줄 바코드) · 11(네모 코드)이에요.
    // 셋째 상자의 번호가 네모 코드로만 읽혔어요. 그 상자의 라벨이 어디인지 몰라서 갤럭시는 아무에게도 안 붙여요.
    let mut square = all.clone();
    square.drain(9..11);
    assert!(label_gtins(&square).is_empty());
    // 방향이 안 온 줄 바코드(옛 결과)와 길이가 없는 방향도 같아요.
    for axis in [None, Some([500., 500., 500.6, 500.])] {
        let mut lost = all.clone();
        for r in &mut lost[9..12] { r.axis = axis; }
        assert!(label_gtins(&lost).is_empty(), "{axis:?}");
    }
    // 줄 바코드 둘 가운데 하나만 방향을 알아도 돼요.
    let mut one = all.clone();
    one[10].axis = None;
    assert_eq!(label_gtins(&one).get(SEVENS[2]), Some(&mine[2].1));
    // 다른 회사 것은 막지 않아요.
    square.extend(taken(&moved(iphone("SQW3RT5YU8P", "0195951419190"), 4000., 0.), 6.));
    assert_eq!(label_gtins(&square).into_iter().collect::<Vec<_>>(), [("QW3RT5YU8P".to_string(), "0195951419190".to_string())]);
    // 상품 바코드의 방향을 모르면 안 붙여요.
    let mut flat = all;
    for r in flat.iter_mut().filter(|r| r.format == "EAN_13") { r.axis = None; }
    assert!(label_gtins(&flat).is_empty());
}

#[test] fn two_products_for_one_phone_or_two_phones_for_one_product_are_unknown() {
    let label = iphone("SQW3RT5YU8P", "0195951419190");
    let more = |raw: &str, dy: f32| label.iter().cloned().chain([bar(raw, "EAN_13", [871., 1137. + dy, 1169., 1165. + dy])]).collect::<Vec<_>>();
    assert!(label_gtins(&taken(&more(&ean("019595140001"), 60.), 0.)).is_empty());
    // 같은 값이 두 번 읽힌 것은 하나예요.
    assert_eq!(label_gtins(&taken(&more("0195951419190", 60.), 0.)).len(), 1);
    // 아이폰 라벨 둘이 번호 바코드 길이의 4분의 1만 떨어져 있으면 상품 바코드 하나가 두 칸에 다 들어요.
    let near: Vec<Bar> = label.iter().cloned().chain(moved(iphone("SV7M2K9QXD4", "0195951419190"), 0., 82.).into_iter().filter(|b| b.format != "EAN_13")).collect();
    assert!(label_gtins(&taken(&near, 0.)).is_empty());
}

/// 재 본 갤럭시 라벨(mm). 원문 앞부분(줄 바코드 · 네모 코드), 번호 바코드의 길이, 상품 바코드의 u · v · 길이, 네모 코드의 u · v · 크기, 상자 앞면의 위 · 아래
/// 끝. 자리는 번호 바코드의 가운데에서 재요: 번호는 위아래로 두 줄이고(`rows`는 가운데에서 줄까지 · 줄의 높이) 둘 다 읽히면 엔진은 하나로 합쳐요. 라벨은 앞면의
/// 한가운데에 있어요.
struct Label { heads: [&'static str; 2], long: f32, rows: [f32; 2], product: [f32; 3], square: [f32; 3], face: [f32; 2] }
const A17: Label = Label { heads: ["SMA175AA", "AXE"], long: 52., rows: [2.6, 3.2], product: [33.7, -15.3, 27.6], square: [43.9, 0., 5.7], face: [-23.3, 9.7] };
const S947: Label = Label { heads: ["CT85M", "AXS"], long: 42.5, rows: [3.2, 3.], product: [20.8, -13., 22.5], square: [36.2, -1.9, 4.3], face: [-18.3, 5.1] };
/// 아직 안 재 본 라벨(어림): S947N과 같은 라벨에 번호만 긴 것(S26 · 폴드). 재고 설계에 번호 바코드가 1 : 0.81로 길고 왼쪽 끝이 같다고 적혀 있어요.
const LONG: Label = Label { heads: ["SMS942EV", "AXU"], long: 51.8, rows: [3.2, 3.], product: [16.15, -13., 22.5], square: [31.55, -1.9, 4.3], face: [-18.3, 5.1] };
impl Label {
    /// 번호 바코드의 가운데가 x, y(mm)이고 위아래가 flat만큼 눌려 보이는 라벨: 상품 바코드 · 번호 · 네모 코드. 번호는 두 줄 다(0), 윗줄만(-1), 아랫줄만(1) 읽혀요.
    fn seen(&self, number: &str, gtin: &str, [x, y]: [f32; 2], flat: f32, row: i32) -> Vec<Bar> {
        let one = |raw: &str, format, [u, v, long]: [f32; 3], high: f32| {
            bar(raw, format, [x + u - long / 2., y + (v - high / 2.) * flat, x + u + long / 2., y + (v + high / 2.) * flat].map(|mm| mm * 20.))
        };
        let [stripe, square] = self.heads.map(|head| sam(format!("{head}{number}")));
        let ([gap, thin], up) = (self.rows, row as f32);
        let high = if row == 0 { gap * 2. + thin } else { thin };
        vec![one(gtin, "EAN_13", self.product, 3.), one(&stripe, "CODE_128", [0., gap * up, self.long], high), one(&square, "DATA_MATRIX", self.square, self.square[2])]
    }
}

#[test] fn a_box_set_back_behind_another_never_lends_its_product_barcode() {
    // 쌓은 상자가 앞뒤로 1~3cm 어긋난 채 비스듬히 찍으면, 앞으로 나온 상자가 뒤 상자의 번호를 가리고 상품 바코드만 보이게 해요. 앞 상자의 제 상품 바코드를
    // 못 읽으면 그것이 앞 상자의 자리에 혼자 남아요. 무엇이 안 읽혀도(번호가 한 줄만 읽혀도) 안 붙어요. 네모 코드가 하나도 안 읽힌 사진은 얼마나 비스듬한지
    // 몰라서 40도까지예요.
    // LONG 뒤의 A17은 빼요: 상품 바코드가 커서 3cm 어긋나면 38도부터 자리로 못 가려요(서버가 번호 바코드에 적힌 기종으로 한 번 더 봐요).
    let (number, other, mine, theirs) = ("1000001", "1000002", ean("880609767943"), ean("880609512345"));
    let (mut photos, mut own) = (0, 0);
    for (front, behind) in [(&A17, &A17), (&A17, &S947), (&A17, &LONG), (&S947, &A17), (&S947, &S947), (&S947, &LONG), (&LONG, &S947), (&LONG, &LONG)] {
        for (tilt, back) in (0..=60).step_by(3).flat_map(|t| [10., 20., 30.].map(|b| (t as f32, b))) {
            for (above, (side, roll), row) in [true, false].into_iter().flat_map(|a| [(-8., 3.), (0., 94.), (8., 3.)].into_iter().flat_map(move |x| [-1, 0, 1].map(|r| (a, x, r)))) {
                // 뒤 상자가 위에 있으면 아래에서 올려다본 것이고, 아래에 있으면 위에서 내려다본 것이에요
                let (s, c) = tilt.to_radians().sin_cos();
                let (edge, next, lift) = if above { (front.face[0], front.face[0] - behind.face[1], back * s) } else { (front.face[1], front.face[1] - behind.face[0], -back * s) };
                // 줄 바코드는 가운데까지만 보여도 읽히고, 네모 코드는 다 보여야 읽혀요
                let shown = |b: &Bar| {
                    let [top, bottom] = if b.format == "DATA_MATRIX" { [b.at[1], b.at[3]] } else { [(b.at[1] + b.at[3]) / 2.; 2] };
                    if above { bottom < edge * c * 20. } else { top > edge * c * 20. }
                };
                let bars: Vec<Bar> = front.seen(number, &mine, [0., 0.], c, row).into_iter()
                    .chain(behind.seen(other, &theirs, [side, next * c + lift], c, 0).into_iter().filter(shown)).collect();
                let all = taken(&bars, roll);
                for seen in 0..1usize << all.len() {
                    let seen: Vec<Read> = all.iter().enumerate().filter(|(i, _)| seen >> i & 1 == 1).map(|(_, r)| r.clone()).collect();
                    if tilt >= 40. && !seen.iter().any(|r| r.format == "DATA_MATRIX") { continue; }
                    photos += 1;
                    for (n, gtin) in label_gtins(&seen).into_iter().chain(same_model_gtins(&seen)) {
                        own += 1;
                        assert_eq!(gtin, *if n == number { &mine } else { &theirs }, "{}·{} {tilt}도 {back}mm 뒤 상자가 위 {above} 옆 {side} 줄 {row}: {n} {seen:?}", front.heads[0], behind.heads[0]);
                    }
                }
            }
        }
    }
    assert!(own > photos / 4, "사진 {photos}장에서 {own}대");
}

/// 위아래가 flat만큼 눌려 보이는 상자에서, 번호 바코드(보이는 높이 high)의 가운데에서 u · v만큼 떨어져 보이는 상품 바코드가 그 폰의 것인지. 네모 코드는
/// 하나도 안 읽혔거나(None), 아래 상자의 것만 읽혔거나(1), 제 것도 읽혔어요(0. 이때 아래 상자는 똑바로 놓여서 안 눌려 보여요).
fn at_home([u, v, long, high]: [f32; 4], flat: f32, square: Option<usize>) -> bool {
    let one = |raw: &str, format, [u, v, long, high]: [f32; 4]| bar(raw, format, [u - long / 2., v - high / 2., u + long / 2., v + high / 2.].map(|at| at * 1000.));
    let mut photo = vec![one(SAME, "EAN_13", [u, v, long, 0.06])];
    for (i, seven) in SEVENS[..2].iter().enumerate().rev() {
        let (y, tall) = (i as f32 * 0.6 * flat, if square == Some(0) && i == 1 { 1. } else { flat });
        photo.push(one(&sam(format!("SMA175AA{seven}")), "CODE_128", [0., y, 1., high]));
        if square.is_some_and(|from| i >= from) { photo.push(one(&sam(format!("AXE{seven}")), "DATA_MATRIX", [0.848, y + 0.04 * tall, 0.1, 0.1 * tall])); }
    }
    label_gtins(&taken(&photo, 33.)).contains_key(SEVENS[0])
}

#[test] fn a_product_barcode_seen_over_the_front_box_is_not_its_own() {
    // 앞뒤로 어긋난 상자를 그려서 진짜 엔진으로 읽었더니, 앞 상자의 번호에 뒤 상자의 상품 바코드가 붙었던 자리들이에요.
    for (at, flat) in [
        ([0.482, -0.429, 0.46, 0.136], 0.84), ([0.483, -0.467, 0.453, 0.165], 0.94), ([0.501, -0.346, 0.465, 0.16], 0.84), ([0.486, -0.396, 0.455, 0.145], 0.94),
        ([0.742, -0.37, 0.543, 0.16], 0.84), ([0.592, -0.417, 0.439, 0.111], 0.85), ([0.397, -0.397, 0.376, 0.111], 0.85), ([0.397, -0.432, 0.369, 0.134], 0.94),
        ([0.332, -0.416, 0.56, 0.184], 0.87),
    ] {
        for square in [None, Some(0), Some(1)] { assert!(!at_home(at, flat, square), "{at:?} {square:?}"); }
    }
    // 더 비스듬하면(50도) 제 네모 코드가 안 읽혔어도 옆 상자의 것으로 알아요
    for square in [0, 1] { assert!(!at_home([0.49, -0.43 * 0.643, 0.53, 0.16 * 0.643], 0.643, Some(square)), "{square}"); }
    // 번호의 윗줄만 읽히면(높이가 한 줄뿐이에요) 바로 위에 보이는 뒤 상자의 것이 그만큼 가까워 보여요
    for (at, flat) in [([0.85, -0.316, 0.48, 0.053], 0.94), ([0.94, -0.325, 0.56, 0.054], 0.88), ([0.12, -0.309, 0.48, 0.024], 0.96)] { assert!(!at_home(at, flat, Some(0)), "{at:?}"); }
    // 가까이에서 찍으면 같은 사진에서도 상자마다 다르게 눌려 보여요. 옆 상자의 네모 코드가 안 눌려 보인다고 이 상자도 그렇다고 믿지 않아요
    for at in [[0.34, -0.272, 0.4, 0.141], [0.85, -0.312, 0.44, 0.141], [0.37, -0.238, 0.39, 0.037]] { assert!(!at_home(at, 1., Some(1)), "{at:?}"); }
    // 제 것은 비스듬히 보아도 알아봐요: A17 · S947N, 번호가 길어서 왼쪽 끝에서 재면 같은 자리인 라벨(S26 · 폴드: 재고 설계의 1 : 0.81). 번호가 두 줄 다
    // 읽혔을 때와 윗줄만 읽혔을 때예요. 아랫줄만 읽혔으면 뒤 상자의 것과 못 가려서 물어요
    for (u, long, [upper, middle, lower], [thin, both]) in [
        (0.648, 0.531, [-0.244, -0.295, -0.345], [0.062, 0.162]), (0.49, 0.53, [-0.23, -0.305, -0.38], [0.071, 0.221]), (0.31, 0.434, [-0.19, -0.25, -0.31], [0.058, 0.181]),
    ] {
        for flat in [0f32, 20., 40., 55.].map(|tilt| tilt.to_radians().cos()) {
            for (v, high) in [(middle, both), (upper, thin)] {
                for square in [None, Some(0), Some(1)] { assert!(at_home([u, v * flat, long, high * flat], flat, square), "{u} {v} {flat} {square:?}"); }
            }
            for square in [0, 1] { assert!(!at_home([u, lower * flat, long, thin * flat], flat, Some(square)), "아랫줄 {u} {flat} {square}"); }
        }
    }
}

/// 정면에서 찍은 사진에서, 번호 바코드(높이 high)의 가운데에서 u · v(번호 바코드 길이의 배수)만큼 떨어지고 deg도 더 기운 상품 바코드 하나.
fn linked(brand: Brand, [u, v, long, high]: [f32; 4], deg: f32) -> bool {
    let (raw, gtin) = if brand == Brand::Apple { ("SQW3RT5YU8P", "0195951419190") } else { ("SMA175AA1234567Z", "8806097679431") };
    // 거꾸로 놓인 라벨이에요(178도). 상품 바코드가 조금만 더 기울면 방향 각도가 180도를 넘어가요.
    let turn = |x: f32, y: f32, d: f32| { let (s, c) = d.to_radians().sin_cos(); (x * c - y * s, x * s + y * c) };
    let one = |raw: &str, format: &str, [u, v, long, high]: [f32; 4], deg: f32| {
        let ((x, y), (dx, dy), (hx, hy)) = (turn(300. * u, 300. * v, 178.), turn(150. * long, 0., 178. + deg), turn(0., 150. * high, 178. + deg));
        let (w, h) = (f32::abs(dx) + f32::abs(hx), f32::abs(dy) + f32::abs(hy));
        Read { raw: raw.into(), format: format.into(), bbox: [x - w, y - h, x + w, y + h], t_ms: None, axis: Some([x - dx, y - dy, x + dx, y + dy]) }
    };
    let mut reads = vec![one(raw, "CODE_128", [0., 0., 1., high], 0.), one(gtin, "EAN_13", [u, v, long, 0.06], deg)];
    if brand == Brand::Samsung { reads.push(one(&sam("AXE1234567".into()), "DATA_MATRIX", [0.848, 0.04, 0.1, 0.1], 0.)); }
    !label_gtins(&reads).is_empty()
}

#[test] fn the_place_on_the_label_has_these_edges() {
    // 갤럭시의 위쪽 끝은 번호 바코드의 위 끝에서 재서 번호 바코드 길이의 0.30배와 상품 바코드 길이의 0.55배 가운데 가까운 쪽이에요. 번호는 두 줄 다 읽힌
    // 것(높이 0.16)과 한 줄만 읽힌 것(0.06)이에요.
    let galaxy = |u, v, long, deg| linked(Brand::Samsung, [u, v, long, 0.16], deg);
    for (v, long, want) in [(-0.31, 0.53, true), (-0.33, 0.53, false), (-0.32, 0.65, true), (-0.34, 0.65, false)] {
        assert_eq!(linked(Brand::Samsung, [0.65, v, long, 0.06], 0.), want, "한 줄 {v} {long}");
    }
    for (u, v, long, deg, want) in [
        (0.65, -0.27, 0.53, 0., true), (0.49, -0.30, 0.53, 0., true),
        (0.65, -0.11, 0.53, 0., true), (0.65, -0.09, 0.53, 0., false), (0.65, -0.36, 0.53, 0., true), (0.65, -0.38, 0.53, 0., false),
        (0.65, -0.37, 0.65, 0., true), (0.65, -0.39, 0.65, 0., false),
        (1.19, -0.27, 0.53, 0., true), (1.21, -0.27, 0.53, 0., false), (0.11, -0.27, 0.53, 0., true), (0.09, -0.27, 0.53, 0., false),
        (0.65, -0.20, 0.29, 0., false), (0.65, -0.20, 0.31, 0., true), (0.65, -0.27, 0.84, 0., true), (0.65, -0.27, 0.86, 0., false),
        (0.65, -0.27, 0.53, 19., true), (0.65, -0.27, 0.53, 21., false), (0.65, -0.27, 0.53, -19., true), (0.65, -0.27, 0.53, -21., false), (0.65, -0.27, 0.53, 180., false),
    ] { assert_eq!(galaxy(u, v, long, deg), want, "갤럭시 {u} {v} {long} {deg}"); }
    for (u, v, long, want) in [
        (1.89, -0.21, 0.91, true), (0.89, -0.21, 0.91, false), (0.91, -0.21, 0.91, true), (2.99, -0.21, 0.91, true), (3.01, -0.21, 0.91, false),
        (1.89, 0.29, 0.91, true), (1.89, 0.31, 0.91, false), (1.89, -0.49, 0.91, true), (1.89, -0.51, 0.91, false),
        (1.89, -0.21, 0.49, false), (1.89, -0.21, 0.51, true), (1.89, -0.21, 1.59, true), (1.89, -0.21, 1.61, false),
    ] { assert_eq!(linked(Brand::Apple, [u, v, long, 0.06], 0.), want, "아이폰 {u} {v} {long}"); }
}

#[test] fn only_product_barcodes_count_as_products() {
    let with = |raw: &str, format: &'static str| taken(&galaxy("1234567", "x").into_iter().map(|b| if b.format == "EAN_13" { bar(raw, format, b.at) } else { b }).collect::<Vec<_>>(), 0.);
    assert_eq!(label_gtins(&with("8806097679431", "EAN_13")).len(), 1);
    assert!(label_gtins(&with("8806097679431", "CODE_128")).is_empty());
    assert!(label_gtins(&with("8806097679432", "EAN_13")).is_empty()); // 검사 숫자가 틀려요
    // 열두 자리(UPC-A)는 앞에 0을 붙여요.
    let upc: Vec<Read> = taken(&iphone("SQW3RT5YU8P", "195951419190"), 0.).into_iter().map(|r| if r.format == "EAN_13" { Read { format: "UPC_A".into(), ..r } } else { r }).collect();
    assert_eq!(label_gtins(&upc).get("QW3RT5YU8P").map(String::as_str), Some("0195951419190"));
    assert!(label_gtins(&[]).is_empty());
}

// 같은 모델만 찍은 사진(same_model_gtins): 상품 바코드의 값이 한 가지뿐이면 어느 것이 어느 상자의 것이든 답이 같아요.

const SAME: &str = "8806097679431";
/// 갤럭시 상자 셋을 쌓은 것(상자마다 바코드 넷). odd번째 상자만 모델이 달라요(없는 자리면 모두 같은 모델).
fn one_model(pitch: f32, odd: usize) -> Vec<Bar> {
    let other = ean("880609512345");
    (0..3).flat_map(|i| moved(galaxy(SEVENS[i], if i == odd { &other } else { SAME }), 0., i as f32 * pitch * L)).collect()
}
/// 상자마다 상품 바코드 · 번호 줄 바코드 · 네모 코드가 읽혔는지를 모두 해 봐요(상자 셋이면 512가지).
fn every_way(reads: &[Read]) -> impl Iterator<Item = Vec<Read>> + '_ {
    (0..1usize << (reads.len() / 4 * 3)).map(|seen| {
        reads.iter().enumerate().filter(|(i, _)| seen >> (i / 4 * 3 + [0, 1, 1, 2][i % 4]) & 1 == 1).map(|(_, r)| r.clone()).collect()
    })
}
/// 거울처럼 뒤집힌 사진(앞 카메라). 엔진은 네모 코드의 방향을 ㄴ자 모서리로 알아서, 뒤집히면 줄 바코드와 90도 다르게 봐요(barcode-read.test.mjs).
fn mirrored(reads: Vec<Read>) -> Vec<Read> {
    reads.into_iter().map(|r| {
        let [x0, y0, x1, y1] = r.axis.unwrap();
        let (x, y, dx, dy) = ((x0 + x1) / 2., (y0 + y1) / 2., (x1 - x0) / 2., (y1 - y0) / 2.);
        let (dx, dy) = if r.format == "DATA_MATRIX" { (dy, -dx) } else { (dx, dy) };
        Read { bbox: [-r.bbox[2], r.bbox[1], -r.bbox[0], r.bbox[3]], axis: Some([dx - x, y - dy, -dx - x, y + dy]), ..r }
    }).collect()
}
/// 비스듬히 봐서 가로나 세로가 눌려 보이는 사진(0.77배면 40도쯤이에요).
fn pressed(reads: Vec<Read>, wide: f32, high: f32) -> Vec<Read> {
    let press = |b: [f32; 4]| [b[0] * wide, b[1] * high, b[2] * wide, b[3] * high];
    reads.into_iter().map(|r| Read { bbox: press(r.bbox), axis: r.axis.map(press), ..r }).collect()
}

#[test] fn one_model_needs_no_asking_when_boxes_are_read_only_by_their_square_code() {
    for pitch in [0.44, 0.5, 0.55, 0.62, 0.65] {
        for deg in (-180..180).step_by(7) {
            let all = taken(&one_model(pitch, 9), deg as f32);
            for lost in 1..8 { // 네모 코드로만 읽힌 상자들. 나머지는 번호 줄 바코드로만 읽혔어요.
                let seen: Vec<Read> = all.iter().enumerate().filter(|(i, r)| i % 4 == 0 || (r.format == "DATA_MATRIX") == (lost >> (i / 4) & 1 == 1)).map(|(_, r)| r.clone()).collect();
                assert!(label_gtins(&seen).is_empty());
                let want: Vec<_> = SEVENS[..3].iter().map(|n| (n.to_string(), SAME.to_string())).collect();
                assert_eq!(same_model_gtins(&seen).into_iter().collect::<Vec<_>>(), want, "간격 {pitch} {deg}도 {lost}");
            }
        }
    }
}

#[test] fn an_odd_box_among_one_model_never_gets_the_others_barcode() {
    // 제 상품 바코드가 안 읽힌 상자는 다른 모델일 수 있어요. 무엇이 안 읽히고(사진 끝이 어디서 잘리고), 어느 쪽으로 비스듬히 봐도 그 상자에는 안 줘요.
    let (mut photos, mut own) = (0, 0);
    for (pitch, odd) in [0.44, 0.5, 0.55, 0.65].into_iter().flat_map(|p| (0..3).map(move |odd| (p, odd))) {
        let ways = [0, 9, -33, 90, 178].into_iter().flat_map(|d| [(1., 1.), (0.77, 1.), (1., 0.77)].map(|w| (d, w)));
        for (deg, (wide, high)) in ways.chain([(0, (1., 0.64)), (0, (1., 0.5))]) {
            for seen in every_way(&pressed(taken(&one_model(pitch, odd), deg as f32), wide, high)) {
                photos += 1;
                for (number, gtin) in label_gtins(&seen).into_iter().chain(same_model_gtins(&seen)) {
                    own += 1;
                    assert_eq!(gtin == SAME, number != SEVENS[odd], "간격 {pitch}, {odd}번 상자, {deg}도 {wide} {high}: {seen:?}");
                }
            }
        }
    }
    assert!(own > photos / 4, "사진 {photos}장에서 {own}대");
}

#[test] fn a_square_code_whose_product_barcode_is_not_seen_stops_its_brand() {
    let all = taken(&one_model(0.5, 9), 6.); // 상자마다 0 상품 바코드 · 1 · 2 번호 줄 바코드 · 3 네모 코드예요.
    let without = |lost: &[usize]| all.iter().enumerate().filter(|(i, _)| !lost.contains(i)).map(|(_, r)| r.clone()).collect::<Vec<_>>();
    // 둘째 상자가 네모 코드뿐이고 제 상품 바코드도 안 보여요. 그 상자의 것이 옆 번호의 자리에 든 것인지 모르니 아무에게도 안 줘요.
    assert!(same_model_gtins(&without(&[4, 5, 6])).is_empty());
    // 첫 상자의 상품 바코드만 잘렸어요: 그 상자만 모르고 나머지는 알아요.
    assert_eq!(same_model_gtins(&without(&[0, 5, 6])).into_keys().collect::<Vec<_>>(), SEVENS[1..3]);
    // 네모 코드의 자리는 상품 바코드에서 보아요. 상품 바코드의 방향을 모르거나 번호 줄 바코드의 방향만 모르면(옛 결과) 안 줘요.
    let mut flat = without(&[5, 6]);
    flat[4].axis = None;
    assert!(same_model_gtins(&flat).is_empty());
    let mut old = without(&[7]);
    for r in &mut old[5..7] { r.axis = None; }
    assert!(same_model_gtins(&old).is_empty());
}

#[test] fn a_mirrored_photo_never_gives_the_next_box() {
    // 쌓은 상자가 뒤집히면 아래 상자의 상품 바코드가 제자리에 있는 것처럼 보여요. 네모 코드와 번호 줄 바코드가 같이 읽힌 상자가 하나라도 있으면 알아봐요.
    for pitch in [0.44, 0.55, 0.65] {
        for deg in (-180..180).step_by(9) {
            let all = mirrored(taken(&stack(pitch).0, deg as f32));
            for square in [3, 7, 15] {
                let seen: Vec<Read> = all.iter().enumerate().filter(|(i, r)| r.format != "DATA_MATRIX" || *i == square).map(|(_, r)| r.clone()).collect();
                assert_eq!(label_gtins(&seen), Default::default(), "간격 {pitch} {deg}도 {square}");
            }
        }
    }
    // 첫 상자만 다른 모델인데 그 상품 바코드를 못 읽었어요.
    let mut seen = mirrored(taken(&one_model(0.55, 0), 0.));
    seen.remove(0);
    assert_eq!(same_model_gtins(&seen), Default::default());
}

#[test] fn two_values_are_not_one_model() {
    let mut seen = taken(&one_model(0.5, 1), 0.);
    seen.drain(5..7);
    assert!(same_model_gtins(&seen).is_empty());
    // 자리를 모르는 다른 값이 하나 더 있어도 한 모델이 아니에요.
    let mut more = taken(&one_model(0.5, 9), 0.);
    more.drain(5..7);
    assert_eq!(same_model_gtins(&more).len(), 3);
    more.push(Read { raw: ean("880609512345"), format: "EAN_13".into(), bbox: [9000., 9000., 9400., 9050.], t_ms: None, axis: None });
    assert!(same_model_gtins(&more).is_empty());
    // 회사마다 따로 세요: 옆에 있는 아이폰의 모델이 서로 달라도 갤럭시는 한 모델이에요.
    more.pop();
    let phones: Vec<Bar> = [("QW3RT5YU8P", "019595140001"), ("V7M2K9QXD4", "019595140002")].iter().enumerate()
        .flat_map(|(i, (n, e))| moved(iphone(&format!("S{n}"), &ean(e)), 4000. + i as f32 * 1150., 0.)).collect();
    more.extend(taken(&phones, 0.));
    assert_eq!(same_model_gtins(&more).into_keys().collect::<Vec<_>>(), SEVENS[..3]);
    assert!(same_model_gtins(&[]).is_empty());
}

#[test] fn overlapped_iphones_never_get_the_next_box() {
    // 계단처럼 겹쳐 쌓은 아이폰 셋이고 한 상자만 다른 모델이에요. 위 상자가 아래 상자의 상품 바코드 줄을 가리면, 위 상자의 일련번호 하나만 못 읽어도
    // 위 상자의 상품 바코드가 혼자 남아요. 무엇이 안 읽혀도 옆 상자의 것을 안 주고, 다 읽히면 안 물어요.
    let numbers = ["QW3RT5YU8P", "V7M2K9QXD4", "K7QX2MPL4D"];
    let (upc, other) = ("0195951419190", ean("019595140001"));
    for (pitch, odd) in [0.45, 0.6, 0.65, 0.8, 1.0].into_iter().flat_map(|p| (0..3).map(move |odd| (p, odd))) {
        let bars: Vec<Bar> = (0..3).flat_map(|i| moved(iphone(&format!("S{}", numbers[i]), if i == odd { &other } else { upc }), 0., i as f32 * pitch * 328.)).collect();
        for (deg, (wide, high)) in (-180..180).step_by(24).flat_map(|d| [(1., 1.), (0.77, 1.), (1., 0.77)].map(|w| (d, w))) {
            let all = pressed(taken(&bars, deg as f32), wide, high);
            if pitch > 0.6 { assert_eq!(label_gtins(&all).len(), 3, "간격 {pitch} {deg}도 {wide} {high}"); }
            // 상품 바코드와 일련번호가 읽혔는지를 모두 해 봐요. 0.6까지는 아래 두 상자의 상품 바코드가 늘 가려져요.
            for lost in (0..64).filter(|lost| pitch > 0.6 || lost & 6 == 6) {
                let seen: Vec<Read> = all.iter().enumerate().filter(|(i, _)| !(i % 5 == 1 && lost >> (i / 5) & 1 == 1 || i % 5 == 3 && lost >> (3 + i / 5) & 1 == 1)).map(|(_, r)| r.clone()).collect();
                for (number, gtin) in label_gtins(&seen).into_iter().chain(same_model_gtins(&seen)) {
                    assert_eq!(gtin == upc, number != numbers[odd], "간격 {pitch} {deg}도 {wide} {high}, {odd}번 상자, {lost}");
                }
            }
        }
    }
}

#[test] fn overlapped_iphones_turned_by_hand_never_get_the_next_box() {
    // 손으로 겹쳐 쌓은 상자는 서로 조금 돌아가 있어요. 번호 바코드는 짧고 상품 바코드는 멀리 있어서, 몇 도만 돌아가도 옆 상자의 상품 바코드가 번호
    // 바코드에서는 제자리에 있는 것처럼 보여요. 두 상자의 상품 바코드와 일련번호가 읽혔는지를 모두 해 봐요.
    let (upper, lower) = (("QW3RT5YU8P", "0195951419190".to_string()), ("V7M2K9QXD4", ean("019595140001")));
    let both = |(number, gtin): &(&str, String)| iphone(&format!("S{number}"), gtin).into_iter().skip(1).step_by(2).collect::<Vec<_>>();
    let (mut photos, mut own) = (0, 0);
    for (twist, edge) in (-20..=20).step_by(2).flat_map(|t| [0.36, 0.45, 0.6].map(|e| (t, e * 328.))) {
        for (side, step) in [-0.6, -0.3, 0., 0.3, 0.6].into_iter().flat_map(|x| (6..26).map(move |y| (x * 328., y as f32 * 0.05 * 328.))) {
            // 위 상자의 앞면은 일련번호의 edge만큼 아래까지예요. 아래 상자는 그 밑에 깔려서 거기 걸친 바코드가 안 보여요.
            let all: Vec<Read> = placed(&both(&upper), 0., [401., 1220.5], [0., 0.]).into_iter()
                .chain(placed(&both(&lower), twist as f32, [401., 1220.5], [side, step]).into_iter().filter(|r| r.bbox[1] > edge || r.bbox[0] > 2.81 * 328.)).collect();
            for seen in 0..1usize << all.len() {
                photos += 1;
                let seen: Vec<Read> = all.iter().enumerate().filter(|(i, _)| seen >> i & 1 == 1).map(|(_, r)| r.clone()).collect();
                for (number, gtin) in label_gtins(&seen).into_iter().chain(same_model_gtins(&seen)) {
                    own += 1;
                    assert_eq!(gtin, if number == upper.0 { &*upper.1 } else { &*lower.1 }, "{twist}도, 끝 {edge}, 간격 {step}, 옆 {side}: {number} {seen:?}");
                }
            }
        }
    }
    assert!(own > photos / 3, "사진 {photos}장에서 {own}대");
}

/// 정면에서 찍은 사진에서, 상품 바코드의 가운데에서 옆으로 u(상품 바코드 길이의 배수) · 아래로 v(네모 코드 높이의 배수)만큼 떨어지고 deg도 더 기운 네모
/// 코드 하나. long은 네모 코드의 크기(상품 바코드 길이의 배수)예요.
fn square_at([u, v, long, deg]: [f32; 4]) -> Vec<Read> {
    let one = |raw: &str, format: &str, x: f32, y: f32, long: f32, deg: f32| {
        let (s, c) = deg.to_radians().sin_cos();
        let (dx, dy) = (150. * long * c, 150. * long * s);
        let half = dx.abs() + dy.abs();
        Read { raw: raw.into(), format: format.into(), bbox: [x - half, y - half, x + half, y + half], t_ms: None, axis: Some([x - dx, y - dy, x + dx, y + dy]) }
    };
    vec![one(SAME, "EAN_13", 0., 0., 1., 0.), one("AXE0000001F", "DATA_MATRIX", 300. * u, 300. * v * long, long, deg)]
}

#[test] fn the_place_of_the_square_code_leaves_the_next_box_out() {
    // 제 것은 2.6~2.7이에요. 쌓은 상자의 것은 위가 0까지 · 아래가 6.9부터, 앞뒤로 어긋나 바로 위아래에 보이는 상자의 것은 3.7부터예요.
    for (at, want) in [
        ([0.37, 2.68, 0.21, 0.], true), ([0.68, 2.58, 0.19, 0.], true), ([0.37, -0.1, 0.21, 0.], false), ([0.37, 6.9, 0.21, 0.], false), ([0.37, 3.7, 0.21, 0.], false),
        ([0.37, 1.55, 0.21, 0.], true), ([0.37, 1.45, 0.21, 0.], false), ([0.37, 3.15, 0.21, 0.], true), ([0.37, 3.25, 0.21, 0.], false),
        ([0.14, 2.6, 0.21, 0.], false), ([0.16, 2.6, 0.21, 0.], true), ([0.94, 2.6, 0.21, 0.], true), ([0.96, 2.6, 0.21, 0.], false),
        ([0.37, 2.6, 0.09, 0.], false), ([0.37, 2.6, 0.11, 0.], true), ([0.37, 2.6, 0.34, 0.], true), ([0.37, 2.6, 0.36, 0.], false),
        // 옆 줄에 거꾸로 놓인 상자의 네모 코드가 바로 옆에 올 수도 있어요. 방향이 달라요.
        ([0.90, 2.6, 0.21, 180.], false), ([0.37, 2.6, 0.21, 90.], false), ([0.37, 2.6, 0.21, 19.], true), ([0.37, 2.6, 0.21, 21.], false),
    ] {
        // 비스듬히 봐서 눌려 보여도(40도 · 60도) 답이 같아요. 기울어 놓인 것은 눌리면 방향도 달라져서 빼요
        for high in [1., 0.77, 0.5] {
            if high < 1. && at[3] % 90. != 0. { continue; }
            assert_eq!(!same_model_gtins(&pressed(square_at(at), 1., high)).is_empty(), want, "{at:?} {high}");
        }
    }
}

#[test] fn two_hundred_barcodes_in_one_place_are_answered_at_once() {
    // 서버가 한 번에 받는 가장 많은 것(바코드 200개씩 사진 20장)이에요. 모두 한자리에 있어도 서버를 붙잡아 두지 않아요.
    let crowd = taken(&(0..50).flat_map(|i| galaxy(&(1_000_000 + i).to_string(), SAME)).collect::<Vec<_>>(), 0.);
    let from = std::time::Instant::now();
    for _ in 0..20 { assert!(label_gtins(&crowd).is_empty() && same_model_gtins(&crowd).is_empty()); }
    assert!(from.elapsed().as_secs() < 3, "{:?}", from.elapsed());
}
