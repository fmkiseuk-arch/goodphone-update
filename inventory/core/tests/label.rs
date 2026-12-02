use goodphone_core::*;

fn r(raw: &str, l: f32, t: f32, w: f32, h: f32) -> Read {
    Read { raw: raw.into(), format: "CODE_128".into(), bbox: [l, t, l + w, t + h] }
}

#[test] fn one_label_four_barcodes_is_one_group() {
    // 같은 라벨: 왼쪽 정렬, 높이 40, 간격 20
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("356938035643809",100.,160.,300.,40.),
                     r("R3CT40ABCDE",100.,220.,250.,40.), r("SM-S948NZKEKOO",100.,280.,280.,40.)];
    assert_eq!(group_reads(&reads).len(), 1);
}
#[test] fn splits_two_stacked_labels() {
    // 아래 박스 라벨은 300px(높이의 7.5배) 떨어짐
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("R3CT40ABCDE",100.,160.,250.,40.),
                     r("356938035643809",100.,500.,300.,40.), r("R3CT40ZZZZZ",100.,560.,250.,40.)];
    assert_eq!(group_reads(&reads).len(), 2);
}
#[test] fn side_by_side_labels_are_separate() {
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("356938035643809",700.,100.,300.,40.)];
    assert_eq!(group_reads(&reads).len(), 2);
}
#[test] fn samsung_unit_guess() {
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("R3CT40ABCDE",100.,160.,250.,40.),
                     r("SM-S948NZKEKOO",100.,220.,280.,40.)];
    let u = guess_unit(&reads);
    assert_eq!(u.brand, Brand::Samsung);
    assert_eq!(u.rep_no.as_deref(), Some("3237518"));
    assert_eq!(u.serial.as_deref(), Some("R3CT40ABCDE"));
    assert!(u.problems.is_empty());
}
#[test] fn apple_unit_guess_strips_s_prefix() {
    let reads = vec![r("SFHPKHGTX0D",100.,100.,300.,40.), r("356938035643809",100.,160.,300.,40.), r("MYMJ3KH/A",100.,220.,200.,40.)];
    let u = guess_unit(&reads);
    assert_eq!(u.brand, Brand::Apple);
    assert_eq!(u.rep_no.as_deref(), Some("FHPKHGTX0D"));
}
#[test] fn flags_group_with_two_serials() {
    let reads = vec![r("FHPKHGTX0D",100.,100.,300.,40.), r("JQCT4QH7JG",100.,160.,300.,40.)];
    assert!(guess_unit(&reads).problems.iter().any(|p| p.contains("라벨 두 개")));
}
#[test] fn dedupes_same_raw_value() {
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("490154203237518",102.,101.,300.,40.)];
    assert_eq!(analyze(&reads).units.len(), 1);
    assert_eq!(analyze(&reads).units[0].imeis.len(), 1);
}
#[test] fn ignores_group_without_phone_numbers() {
    // 택배 송장 바코드 하나만 따로 있음
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("6012345678909",900.,900.,300.,60.)];
    let a = analyze(&reads);
    assert_eq!(a.units.len(), 1);
    assert_eq!(a.not_phone.len(), 1);
}
