//! 2026-12-02 사장님이 보내 준 실제 박스 라벨의 배치(바코드 위치·종류)를 그대로 옮긴 테스트예요.
//! 저장소가 공개라서 번호는 같은 형식의 가짜 값이에요(IMEI는 Luhn이 맞게).
use goodphone_core::*;

fn b(raw: &str, l: f32, t: f32, r: f32, bot: f32) -> Read {
    Read { raw: raw.into(), format: "CODE_128".into(), bbox: [l, t, r, bot], t_ms: None }
}

const IMEI1: &str = "352593000000016";
const IMEI2: &str = "352593000000024";

/// 아이폰 18 Pro 뒷면 라벨: 왼쪽 줄(EID, (S)일련번호, IMEI1), 오른쪽 줄(UPC, IMEI2). 모델 번호는 글씨로만 있어요.
fn iphone_label() -> Vec<Read> {
    vec![
        b("89049032000000000000000000000017", 243., 1127., 808., 1162.),
        b("0195951419190", 871., 1137., 1169., 1167.),
        b(IMEI2, 870., 1209., 1247., 1239.),
        b("SQW3RT5YU8P", 239., 1205., 565., 1235.),
        b(IMEI1, 235., 1275., 610., 1305.),
    ]
}

/// 갤럭시 A17 국내 라벨: 위 오른쪽 EAN, 같은 바코드 두 줄("SM…" + 7자리 + 1자리), 오른쪽 데이터매트릭스. IMEI는 글씨로만 있어요.
fn galaxy_kr_label() -> Vec<Read> {
    vec![
        b("8806097679431", 1783., 1888., 2671., 1994.),
        b("SMA175AA12345673", 306., 2298., 1980., 2400.),
        b("SMA175AA12345673", 306., 2468., 1980., 2568.),
        Read { raw: "AXE1234567A".into(), format: "DATA_MATRIX".into(), bbox: [2466., 2346., 2651., 2519.], t_ms: None },
    ]
}

#[test] fn iphone_two_column_label_is_one_iphone() {
    let a = analyze(&iphone_label());
    assert_eq!(a.units.len(), 1, "{:?}", a);
    let u = &a.units[0];
    assert_eq!(u.brand, Brand::Apple);
    assert_eq!(u.rep_no.as_deref(), Some("QW3RT5YU8P"));
    assert_eq!(u.serial.as_deref(), Some("QW3RT5YU8P"));
    assert_eq!(u.imeis.len(), 2);
    assert_eq!(u.ean.as_deref(), Some("0195951419190"));
    assert!(u.problems.is_empty(), "{:?}", u.problems);
}

#[test] fn iphone_with_only_serial_and_imei_is_still_iphone() {
    // 0.0.2 시험: 일련번호와 IMEI1만 읽혀도 "모름"이 아니라 아이폰이에요.
    let reads = vec![b("SQW3RT5YU8P", 239., 1205., 565., 1235.), b(IMEI1, 235., 1275., 610., 1305.)];
    let u = guess_unit(&reads);
    assert_eq!(u.brand, Brand::Apple);
    assert_eq!(u.rep_no.as_deref(), Some("QW3RT5YU8P"));
}

#[test] fn classify_samsung_kr_barcode() {
    assert_eq!(classify("SMA175AA12345673").0, Kind::SamsungKr);
    assert_eq!(samsung_kr_serial("SMA175AA12345673").as_deref(), Some("1234567"));
    assert_eq!(samsung_kr_serial("SM-A175NZAAKOC"), None);
}

#[test] fn galaxy_kr_label_gives_seven_digit_number() {
    let a = analyze(&galaxy_kr_label());
    assert_eq!(a.units.len(), 1, "{:?}", a);
    let u = &a.units[0];
    assert_eq!(u.brand, Brand::Samsung);
    assert_eq!(u.rep_no.as_deref(), Some("1234567"));
    assert_eq!(u.serial.as_deref(), Some("1234567"));
    assert!(u.problems.is_empty(), "{:?}", u.problems);
}

#[test] fn unit_lists_every_raw_value() {
    let a = analyze(&iphone_label());
    let raws = &a.units[0].raws;
    assert_eq!(raws.len(), 5);
    assert!(raws.contains(&"SQW3RT5YU8P".to_string()));
    assert!(raws.contains(&"89049032000000000000000000000017".to_string()));
}

#[test] fn live_galaxy_kr_boxes_split_on_new_number() {
    let lt = |raw: &str, t: u64| Read { raw: raw.into(), format: "CODE_128".into(), bbox: [400., 500., 700., 540.], t_ms: Some(t) };
    let reads = vec![lt("SMA175AA12345673", 0), lt("SMA175AA76543213", 400), lt("SMA175AA76543213", 450)];
    let a = analyze_live(&reads);
    assert_eq!(a.units.len(), 2);
    assert_eq!(a.units[1].rep_no.as_deref(), Some("7654321"));
}
