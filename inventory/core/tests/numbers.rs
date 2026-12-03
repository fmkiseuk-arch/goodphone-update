//! 번호 먼저 찾기: 바코드 하나하나에서 폰클 번호를 바로 꺼내고, 번호 하나 = 폰 한 대로 세요.
//! 배치(바코드 위치·종류)는 2026-12-02 사장님이 보낸 실제 라벨 4장과 같고, 번호는 같은 형식의 가짜 값이에요(공개 저장소).
use goodphone_core::*;

const IMEI_0: &str = "352593000000016";
const IMEI_1: &str = "352593000000024";
const IMEI_2: &str = "352593000000032";
const IMEI_3: &str = "352593000000040";
const EID: &str = "89049032000000000000000000000017";

fn lin(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "CODE_128".into(), bbox: b, t_ms: None, axis: None } }
fn ean(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "EAN_13".into(), bbox: b, t_ms: None, axis: None } }
fn dm(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "DATA_MATRIX".into(), bbox: b, t_ms: None, axis: None } }
/// 삼성 박스 바코드 끝 글자 = 앞 글자들의 Code 39 mod 43 검사 글자(사장님 박스 6개 모델, 바코드 10개로 확인).
/// 가짜 번호로 라벨을 만들 때 쓰는 시험용 계산이에요. 규칙 자체는 아래 시험들이 미리 계산한 값으로 따로 확인해요.
fn check43(s: &str) -> char {
    const A: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";
    let sum: usize = s.chars().map(|c| A.find(c).unwrap()).sum();
    A.as_bytes()[sum % 43] as char
}
fn sam(body: &str) -> String { format!("{body}{}", check43(body)) }
fn shift(mut reads: Vec<Read>, dx: f32) -> Vec<Read> {
    for r in &mut reads { r.bbox[0] += dx; r.bbox[2] += dx; }
    reads
}

/// 아이폰 18 Pro 뒷면 라벨(은색 박스 사진의 배치): 왼쪽 줄 EID·(S)일련번호·IMEI1, 오른쪽 줄 UPC·IMEI2
fn iphone(serial: &str, i1: &str, i2: &str) -> Vec<Read> {
    vec![
        lin(EID, [243., 1127., 808., 1162.]),
        ean("0195951419190", [871., 1137., 1169., 1165.]),
        lin(i2, [870., 1209., 1247., 1237.]),
        lin(serial, [237., 1210., 565., 1231.]),
        lin(i1, [233., 1275., 611., 1306.]),
    ]
}

/// 갤럭시 A17 국내 라벨: EAN, 같은 줄 바코드 두 줄("SM…"+7자리+검사 글자), 데이터매트릭스("AXE"+7자리+검사 글자)
fn galaxy_a17(seven: &str) -> Vec<Read> {
    vec![
        ean("8806097679431", [1783., 1888., 2671., 1994.]),
        lin(&sam(&format!("SMA175AA{seven}")), [306., 2298., 1980., 2400.]),
        lin(&sam(&format!("SMA175AA{seven}")), [306., 2468., 1980., 2568.]),
        dm(&sam(&format!("AXE{seven}")), [2466., 2342., 2649., 2522.]),
    ]
}

/// 갤럭시 S947N 국내 라벨(검은 바탕에 흰 바코드, 박스를 세로로 들고 찍어서 바코드가 세로): "CT85M"+7자리+검사 글자, "AXS"+7자리+검사 글자
fn galaxy_s947(seven: &str) -> Vec<Read> {
    vec![
        lin(&sam(&format!("CT85M{seven}")), [333., 553., 362., 1275.]),
        dm(&sam(&format!("AXS{seven}")), [340., 1489., 420., 1569.]),
    ]
}

#[test] fn number_from_each_barcode_type() {
    assert_eq!(number_of(&lin("SQW3RT5YU8P", [0.; 4])), Some((Brand::Apple, "QW3RT5YU8P".into())));
    assert_eq!(number_of(&lin("SMA175AA1234567Z", [0.; 4])), Some((Brand::Samsung, "1234567".into())));
    assert_eq!(number_of(&lin("CT85M7654321I", [0.; 4])), Some((Brand::Samsung, "7654321".into())));
    assert_eq!(number_of(&dm("AXE1234567%", [0.; 4])), Some((Brand::Samsung, "1234567".into())));
    assert_eq!(number_of(&dm("AXS7654321D", [0.; 4])), Some((Brand::Samsung, "7654321".into())));
}

#[test] fn other_barcodes_are_not_phone_numbers() {
    assert_eq!(number_of(&lin(IMEI_0, [0.; 4])), None);
    assert_eq!(number_of(&lin(EID, [0.; 4])), None);
    assert_eq!(number_of(&ean("8806097679431", [0.; 4])), None);
    assert_eq!(number_of(&lin("SM-A175NZAAKOC", [0.; 4])), None);
    // QR(EID·안내 주소)는 숫자가 있어도 폰 번호가 아니에요
    let qr = Read { raw: "89033023525100100100066081154266".into(), format: "QR_CODE".into(), bbox: [0.; 4], t_ms: None, axis: None };
    assert_eq!(number_of(&qr), None);
    // 데이터매트릭스는 아이폰 일련번호로 보지 않아요
    assert_eq!(number_of(&dm("SQW3RT5YU8P", [0.; 4])), None);
}

#[test] fn iphone_label_is_one_iphone_with_its_imeis() {
    let a = analyze(&iphone("SQW3RT5YU8P", IMEI_0, IMEI_1));
    assert_eq!(a.units.len(), 1, "{a:?}");
    let u = &a.units[0];
    assert_eq!((u.brand.clone(), u.rep_no.as_deref()), (Brand::Apple, Some("QW3RT5YU8P")));
    assert_eq!(u.imeis.len(), 2);
    assert_eq!(u.ean.as_deref(), Some("0195951419190"));
    assert!(u.problems.is_empty(), "{:?}", u.problems);
    assert!(a.not_phone.is_empty());
}

#[test] fn iphone_with_right_column_cut_off_is_still_iphone() {
    let mut reads = iphone("SV7M2K9QXD4", IMEI_0, IMEI_1);
    reads.retain(|r| r.bbox[0] < 800.);
    let a = analyze(&reads);
    assert_eq!(a.units.len(), 1);
    assert_eq!((a.units[0].brand.clone(), a.units[0].rep_no.as_deref()), (Brand::Apple, Some("V7M2K9QXD4")));
}

#[test] fn galaxy_a17_label_is_one_galaxy() {
    let a = analyze(&galaxy_a17("1234567"));
    assert_eq!(a.units.len(), 1, "{a:?}");
    assert_eq!((a.units[0].brand.clone(), a.units[0].rep_no.as_deref()), (Brand::Samsung, Some("1234567")));
    assert_eq!(a.units[0].ean.as_deref(), Some("8806097679431"));
    assert!(a.not_phone.is_empty());
}

#[test] fn rotated_inverted_galaxy_s947_label_is_one_galaxy() {
    let a = analyze(&galaxy_s947("7654321"));
    assert_eq!(a.units.len(), 1, "{a:?}");
    assert_eq!((a.units[0].brand.clone(), a.units[0].rep_no.as_deref()), (Brand::Samsung, Some("7654321")));
}

#[test] fn iphone_and_galaxy_in_one_photo_stay_apart() {
    let mut reads = iphone("SQW3RT5YU8P", IMEI_0, IMEI_1);
    reads.extend(shift(galaxy_a17("1234567"), 3000.));
    let a = analyze(&reads);
    assert_eq!(a.units.len(), 2, "{a:?}");
    let apple = a.units.iter().find(|u| u.brand == Brand::Apple).expect("아이폰");
    let galaxy = a.units.iter().find(|u| u.brand == Brand::Samsung).expect("갤럭시");
    assert_eq!(apple.rep_no.as_deref(), Some("QW3RT5YU8P"));
    assert_eq!(galaxy.rep_no.as_deref(), Some("1234567"));
    assert_eq!(apple.ean.as_deref(), Some("0195951419190"));
    assert_eq!(galaxy.ean.as_deref(), Some("8806097679431"));
    assert!(apple.problems.is_empty() && galaxy.problems.is_empty());
}

#[test] fn two_iphones_side_by_side_keep_their_own_imeis() {
    let mut reads = iphone("SQW3RT5YU8P", IMEI_0, IMEI_1);
    reads.extend(shift(iphone("SK7QX2MPL4D", IMEI_2, IMEI_3), 1500.));
    let a = analyze(&reads);
    assert_eq!(a.units.len(), 2, "{a:?}");
    let first = a.units.iter().find(|u| u.rep_no.as_deref() == Some("QW3RT5YU8P")).unwrap();
    assert!(first.imeis.contains(&IMEI_0.to_string()) && first.imeis.contains(&IMEI_1.to_string()), "{:?}", first.imeis);
}

#[test] fn same_box_twice_in_photo_counts_once() {
    // 같은 번호가 두 번 읽혀도(겹친 조각, 두 줄 바코드) 한 대예요.
    let mut reads = galaxy_a17("1234567");
    reads.push(lin("SMA175AA12345673", [306., 2298., 1980., 2400.]));
    assert_eq!(analyze(&reads).units.len(), 1);
}

#[test] fn only_imeis_means_no_phone_found() {
    let reads = vec![lin(IMEI_0, [100., 100., 400., 140.]), lin(IMEI_1, [100., 160., 400., 200.])];
    let a = analyze(&reads);
    assert!(a.units.is_empty());
    assert_eq!(a.not_phone.len(), 1);
    assert_eq!(a.not_phone[0].raws.len(), 2);
}

#[test] fn misread_imei_is_flagged_on_its_phone() {
    let mut reads = iphone("SQW3RT5YU8P", IMEI_0, IMEI_1);
    let bad = format!("{}{}", &IMEI_0[..14], (IMEI_0.as_bytes()[14] - b'0' + 1) % 10);
    reads.push(lin(&bad, [233., 1320., 611., 1350.]));
    let a = analyze(&reads);
    assert!(a.units[0].problems.iter().any(|p| p.contains("IMEI 검증 숫자")), "{:?}", a.units[0].problems);
}

fn timed(mut reads: Vec<Read>, t0: u64) -> Vec<Read> {
    for (i, r) in reads.iter_mut().enumerate() {
        r.t_ms = Some(t0 + 40 * i as u64);
        r.bbox = [400., 500., 700., 540.]; // 훑기: 늘 화면 가운데
    }
    reads
}

#[test] fn live_iphone_then_galaxy_quickly_are_two_phones() {
    // 사장님 시험(0.0.3): 아이폰을 찍고 바로 갤럭시로 넘어가면 아이폰이 '갤럭시'로 나왔어요.
    let mut reads = timed(iphone("SV7M2K9QXD4", IMEI_0, IMEI_1), 0);
    reads.extend(timed(galaxy_a17("1234567"), 350));
    let a = analyze_live(&reads);
    assert_eq!(a.units.len(), 2, "{a:?}");
    assert_eq!((a.units[0].brand.clone(), a.units[0].rep_no.as_deref()), (Brand::Apple, Some("V7M2K9QXD4")));
    assert_eq!((a.units[1].brand.clone(), a.units[1].rep_no.as_deref()), (Brand::Samsung, Some("1234567")));
    assert_eq!(a.units[0].imeis.len(), 2);
    assert_eq!(a.units[1].ean.as_deref(), Some("8806097679431"));
}

#[test] fn live_rescan_of_same_box_counts_once() {
    let mut reads = timed(galaxy_s947("7654321"), 0);
    reads.extend(timed(galaxy_s947("7654321"), 5000));
    assert_eq!(analyze_live(&reads).units.len(), 1);
}

#[test] fn live_sweep_of_five_galaxies_is_five_phones() {
    let sevens = ["1000001", "1000002", "1000003", "1000004", "1000005"];
    let reads: Vec<Read> = sevens.iter().enumerate().flat_map(|(i, s)| timed(galaxy_a17(s), i as u64 * 900)).collect();
    let a = analyze_live(&reads);
    assert_eq!(a.units.iter().map(|u| u.rep_no.clone().unwrap()).collect::<Vec<_>>(), sevens);
}

#[test] fn samsung_linear_check_character_can_be_a_letter() {
    // 2026-12-02 사장님 훑기(0.0.4): 줄 바코드 끝 1자가 숫자가 아니라 영어였어요("CSB7M"+7자리+"P", "CT0WM"+7자리+"W").
    assert_eq!(number_of(&lin("CSB7M1112899P", [0.; 4])), Some((Brand::Samsung, "1112899".into())));
    assert_eq!(number_of(&lin("CT0WM1112279W", [0.; 4])), Some((Brand::Samsung, "1112279".into())));
    assert_eq!(number_of(&dm("AVS1112899E", [0.; 4])), Some((Brand::Samsung, "1112899".into())));
}

#[test] fn live_two_galaxies_with_letter_check_are_two_phones() {
    // 0.0.4 훑기: 첫 박스는 데이터매트릭스로 찾았는데, 둘째 박스는 줄 바코드만 읽혀서 '번호 못 찾음'으로 빠졌어요.
    let qr = |raw: &str| Read { raw: raw.into(), format: "QR_CODE".into(), bbox: [0.; 4], t_ms: None, axis: None };
    let first = vec![lin("CSB7M1112899P", [0.; 4]), qr("89043051200000000000000000000011"), dm("AVS1112899E", [0.; 4])];
    let second = vec![lin("CT0WM1112279W", [0.; 4]), qr("89033023520000000000000000000022")];
    let mut reads = timed(first, 0);
    reads.extend(timed(second, 4000));
    let a = analyze_live(&reads);
    assert_eq!(a.units.iter().map(|u| u.rep_no.clone().unwrap()).collect::<Vec<_>>(), ["1112899", "1112279"]);
    assert!(a.units.iter().all(|u| u.brand == Brand::Samsung));
}

#[test] fn fold_label_number_is_the_seven_digits() {
    // 폴드(SM-F971N) 검은 라벨 줄 바코드: "SMF971EV" + 7자리 + 끝 1자 (가짜 번호)
    assert_eq!(number_of(&lin("SMF971EV1234567Q", [0.; 4])), Some((Brand::Samsung, "1234567".into())));
}

#[test] fn samsung_check_character_can_be_a_symbol() {
    // 0.0.7 사장님 화면: S948N "CT5PM…%", 폴드 "SMF971EV…-"는 바코드는 읽혔는데 끝 글자가 기호라서 버려졌어요.
    // 끝 글자는 Code 39 mod 43 검사 글자라 - . 빈칸 $ / + % 도 나와요(가짜 번호, 값은 따로 계산).
    for (raw, seven) in [("CT5PM1007999%", "1007999"), ("SMF971EV2999900-", "2999900"), ("CT0UM1003999 ", "1003999"),
                         ("CT85M1000003.", "1000003"), ("CSB7M1000001$", "1000001")] {
        assert_eq!(number_of(&lin(raw, [0.; 4])), Some((Brand::Samsung, seven.into())), "{raw:?}");
    }
    for (raw, seven) in [("AYH1000499+", "1000499"), ("AXS1000029/", "1000029"), ("AVS1112230-", "1112230")] {
        assert_eq!(number_of(&dm(raw, [0.; 4])), Some((Brand::Samsung, seven.into())), "{raw:?}");
    }
}

#[test] fn samsung_wrong_check_character_is_not_a_phone() {
    // 검사 글자가 안 맞으면 잘못 읽었거나 다른 바코드예요. 폰으로 세지 않아요.
    assert_eq!(number_of(&lin("CT5PM1007999A", [0.; 4])), None);
    assert_eq!(number_of(&lin("SMA175AA1234567%", [0.; 4])), None);
    assert_eq!(number_of(&dm("AXS7654321E", [0.; 4])), None);
    assert_eq!(number_of(&lin("CT0UM1003999", [0.; 4])), None); // 끝 빈칸(검사 글자)이 빠지면 안 맞아요
}

// --- 사진 파일에서 읽기(카톡으로 받은 사진 여러 장): 사진마다 따로 묶고, 같은 폰은 한 대로 합쳐요 ---

#[test] fn photos_are_analysed_one_by_one_in_order() {
    let a = analyze_photos(&[iphone("SQW3RT5YU8P", IMEI_0, IMEI_1), galaxy_a17("1234567")]);
    assert_eq!(a.units.iter().map(|u| u.rep_no.clone().unwrap()).collect::<Vec<_>>(), ["QW3RT5YU8P", "1234567"]);
    // 사진 좌표는 사진마다 따로라서, 아이폰 IMEI가 다음 사진의 갤럭시에 붙으면 안 돼요.
    assert_eq!(a.units[0].imeis.len(), 2, "{a:?}");
    assert!(a.units[1].imeis.is_empty(), "{a:?}");
    assert!(a.not_phone.is_empty());
}

#[test] fn same_phone_in_two_photos_is_one_phone_with_everything_merged() {
    // 첫 사진은 오른쪽 줄(IMEI2·상품 바코드)이 잘렸고, 둘째 사진은 다 나왔어요.
    let mut cut = iphone("SQW3RT5YU8P", IMEI_0, IMEI_1);
    cut.retain(|r| r.raw != IMEI_1 && r.format != "EAN_13");
    let a = analyze_photos(&[cut, iphone("SQW3RT5YU8P", IMEI_0, IMEI_1)]);
    assert_eq!(a.units.len(), 1, "{a:?}");
    let mut imeis = a.units[0].imeis.clone();
    imeis.sort();
    assert_eq!(imeis, [IMEI_0, IMEI_1]);
    assert_eq!(a.units[0].ean.as_deref(), Some("0195951419190"));
    assert_eq!(a.units[0].imeis.len(), 2, "같은 IMEI가 두 번 들어가면 안 돼요");
}

#[test] fn photo_without_a_number_is_reported_as_not_phone() {
    let a = analyze_photos(&[vec![lin(IMEI_0, [0., 0., 100., 10.])], galaxy_a17("1234567"), vec![]]);
    assert_eq!(a.units.len(), 1);
    assert_eq!(a.not_phone.len(), 1);
    assert_eq!(a.not_phone[0].imeis, [IMEI_0]);
}

// 찍는 화면에서 [사진으로 읽기]로 박스 여러 개를 한 장에 찍으면 모든 바코드의 시각이 같아요.
// 시각이 같을 때는 자리가 가까운 번호에 붙여요(그 전에는 모두 첫 번째 폰에 붙었어요. 검토에서 찾음).
#[test] fn live_reads_from_the_same_moment_attach_by_position() {
    // 한 장에 찍힌 아이폰 박스 두 개(아래 박스는 900픽셀 아래). 모든 바코드의 시각이 같아요.
    let at = |mut reads: Vec<Read>, dy: f32| {
        for r in &mut reads { r.bbox[1] += dy; r.bbox[3] += dy; r.t_ms = Some(5000); }
        reads
    };
    let mut reads = at(iphone("SQW3RT5YU8P", IMEI_0, IMEI_1), 0.);
    reads.extend(at(iphone("SAB1CD2EF3G", IMEI_2, IMEI_3), 900.));
    let a = analyze_live(&reads);
    assert_eq!(a.units.len(), 2);
    let imeis = |n: &str| {
        let mut v = a.units.iter().find(|u| u.rep_no.as_deref() == Some(n)).unwrap().imeis.clone();
        v.sort();
        v
    };
    assert_eq!(imeis("QW3RT5YU8P"), vec![IMEI_0.to_string(), IMEI_1.to_string()]);
    assert_eq!(imeis("AB1CD2EF3G"), vec![IMEI_2.to_string(), IMEI_3.to_string()]);
    // 같은 모델 박스 두 개: 상품 바코드 값은 같지만 폰마다 하나씩 붙어요
    assert!(a.units.iter().all(|u| u.ean.is_some()), "{:?}", a.units.iter().map(|u| &u.ean).collect::<Vec<_>>());
}

/// 읽는 방향(axis, 0.0.13): 같은 라벨의 상품 바코드를 찾는 기준이에요. 예전 결과에는 없어서 없어도 읽혀야 하고,
/// 있으면 그대로 오가야 해요. 없는 것은 적지 않아요(예전 앱·보고서가 보던 모양 그대로).
#[test]
fn read_axis_is_optional() {
    let old: Read = serde_json::from_str(r#"{"raw":"SQW3RT5YU8P","format":"CODE_128","bbox":[10,10,110,20]}"#).unwrap();
    assert_eq!(old.axis, None);
    assert!(!serde_json::to_string(&old).unwrap().contains("axis"));
    let new: Read = serde_json::from_str(r#"{"raw":"SQW3RT5YU8P","format":"CODE_128","bbox":[10,10,110,20],"t_ms":5,"axis":[10,15,110,15]}"#).unwrap();
    assert_eq!(new.axis, Some([10.0, 15.0, 110.0, 15.0]));
    let again: Read = serde_json::from_str(&serde_json::to_string(&new).unwrap()).unwrap();
    assert_eq!(again, new);
}
