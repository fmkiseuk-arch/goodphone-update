//! 같은 라벨의 상품 바코드(label_gtins): 상자를 쌓거나 나란히 놓고 어떻게 기울여 찍어도, 사진 끝이 어디서 잘려도 옆 상자의 것을 안 붙여요.
//! 자리는 2026-12-02 사장님이 보낸 실제 라벨에서 잰 것이고(numbers.rs의 배치), 번호는 같은 형식의 가짜 값이에요(공개 저장소).
//! 규칙은 앱의 `ModelLink`와 같아야 해요. 앱의 시험은 boxscan의 ModelLinkTest예요.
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
fn taken(bars: &[Bar], deg: f32) -> Vec<Read> {
    let (s, c) = deg.to_radians().sin_cos();
    let at = |x: f32, y: f32| ((x - 1500.) * c - (y - 3000.) * s, (x - 1500.) * s + (y - 3000.) * c);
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
    // 아이폰 라벨 둘이 번호 바코드 반 길이만 떨어져 있으면 상품 바코드 하나가 두 칸에 다 들어요.
    let near: Vec<Bar> = label.iter().cloned().chain(moved(iphone("SV7M2K9QXD4", "0195951419190"), 0., 164.).into_iter().filter(|b| b.format != "EAN_13")).collect();
    assert!(label_gtins(&taken(&near, 0.)).is_empty());
}

/// 번호 바코드의 가운데에서 u · v(번호 바코드 길이의 배수)만큼 떨어지고 deg도 더 기운 상품 바코드 하나.
fn linked(brand: Brand, u: f32, v: f32, long: f32, deg: f32) -> bool {
    let (raw, gtin) = if brand == Brand::Apple { ("SQW3RT5YU8P", "0195951419190") } else { ("SMA175AA1234567Z", "8806097679431") };
    // 거꾸로 놓인 라벨이에요(178도). 상품 바코드가 조금만 더 기울면 방향 각도가 180도를 넘어가요.
    let turn = |x: f32, y: f32, d: f32| { let (s, c) = d.to_radians().sin_cos(); (x * c - y * s, x * s + y * c) };
    let one = |raw: &str, format: &str, u: f32, v: f32, long: f32, deg: f32| {
        let ((x, y), (dx, dy)) = (turn(300. * u, 300. * v, 178.), turn(150. * long, 0., 178. + deg));
        Read { raw: raw.into(), format: format.into(), bbox: [x - 9., y - 9., x + 9., y + 9.], t_ms: None, axis: Some([x - dx, y - dy, x + dx, y + dy]) }
    };
    !label_gtins(&[one(raw, "CODE_128", 0., 0., 1., 0.), one(gtin, "EAN_13", u, v, long, deg)]).is_empty()
}

#[test] fn the_place_on_the_label_is_the_same_as_in_the_app() {
    // 앱의 ModelLinkTest.window_edges와 같은 값이에요. 한쪽을 고치면 다른 쪽도 고쳐요.
    let galaxy = |u, v, long, deg| linked(Brand::Samsung, u, v, long, deg);
    for (u, v, long, deg, want) in [
        (0.65, -0.27, 0.53, 0., true), (0.49, -0.30, 0.53, 0., true),
        (0.65, -0.03, 0.53, 0., true), (0.65, -0.01, 0.53, 0., false), (0.65, -0.61, 0.53, 0., true), (0.65, -0.63, 0.53, 0., false),
        (1.19, -0.27, 0.53, 0., true), (1.21, -0.27, 0.53, 0., false), (0.11, -0.27, 0.53, 0., true), (0.09, -0.27, 0.53, 0., false),
        (0.65, -0.27, 0.29, 0., false), (0.65, -0.27, 0.31, 0., true), (0.65, -0.27, 0.84, 0., true), (0.65, -0.27, 0.86, 0., false),
        (0.65, -0.27, 0.53, 19., true), (0.65, -0.27, 0.53, 21., false), (0.65, -0.27, 0.53, -19., true), (0.65, -0.27, 0.53, -21., false), (0.65, -0.27, 0.53, 180., false),
    ] { assert_eq!(galaxy(u, v, long, deg), want, "갤럭시 {u} {v} {long} {deg}"); }
    for (u, v, long, want) in [
        (1.89, -0.21, 0.91, true), (0.89, -0.21, 0.91, false), (0.91, -0.21, 0.91, true), (2.99, -0.21, 0.91, true), (3.01, -0.21, 0.91, false),
        (1.89, 0.79, 0.91, true), (1.89, 0.81, 0.91, false), (1.89, -1.19, 0.91, true), (1.89, -1.21, 0.91, false),
        (1.89, -0.21, 0.49, false), (1.89, -0.21, 0.51, true), (1.89, -0.21, 1.59, true), (1.89, -0.21, 1.61, false),
    ] { assert_eq!(linked(Brand::Apple, u, v, long, 0.), want, "아이폰 {u} {v} {long}"); }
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
