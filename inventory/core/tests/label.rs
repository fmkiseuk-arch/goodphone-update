use goodphone_core::*;

fn r(raw: &str, l: f32, t: f32, w: f32, h: f32) -> Read {
    Read { raw: raw.into(), format: "CODE_128".into(), bbox: [l, t, l + w, t + h], t_ms: None }
}

fn lt(raw: &str, t_ms: u64) -> Read {
    // 훑기: 프레임 안 위치는 늘 화면 가운데라 비슷해요.
    Read { raw: raw.into(), format: "CODE_128".into(), bbox: [400., 500., 700., 540.], t_ms: Some(t_ms) }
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

#[test] fn same_model_labels_far_apart_stay_separate_units() {
    // 같은 모델 박스 두 개: 모델 코드 바코드 값이 같아도 위치가 멀면 따로예요.
    let reads = vec![r("490154203237518",100.,100.,300.,40.), r("R3CT40ABCDE",100.,160.,250.,40.), r("SM-S948NZKEKOO",100.,220.,280.,40.),
                     r("356938035643809",900.,100.,300.,40.), r("R3CT40ZZZZZ",900.,160.,250.,40.), r("SM-S948NZKEKOO",900.,220.,280.,40.)];
    let a = analyze(&reads);
    assert_eq!(a.units.len(), 2);
    for u in &a.units {
        assert_eq!(u.brand, Brand::Samsung);
        assert_eq!(u.model.as_deref(), Some("SM-S948NZKEKOO"));
    }
}
#[test] fn rep_no_comes_from_top_imei() {
    // 입력 순서와 상관없이 라벨 위쪽 IMEI(IMEI1)가 대표 번호예요.
    let reads = vec![r("356938035643809",100.,160.,300.,40.), r("490154203237518",100.,100.,300.,40.), r("SM-S948NZKEKOO",100.,220.,280.,40.)];
    let u = guess_unit(&reads);
    assert_eq!(u.rep_no.as_deref(), Some("3237518"));
    assert_eq!(u.imeis[0], "490154203237518");
}
#[test] fn live_sweep_of_five_boxes_gives_five_units() {
    let mut reads = Vec::new();
    let imeis = ["490154203237518","356938035643809","353918050372016","354707046181238","352099001761481"];
    let sns = ["R3CT40AAAAA","R3CT40BBBBB","R3CT40CCCCC","R3CT40DDDDD","R3CT40EEEEE"];
    for i in 0..5 {
        let t = i as u64 * 1500;
        reads.push(lt(imeis[i], t));
        reads.push(lt(sns[i], t + 120));
        reads.push(lt("SM-S948NZKEKOO", t + 200));
    }
    let a = analyze_live(&reads);
    assert_eq!(a.units.len(), 5);
    assert!(a.units.iter().all(|u| u.problems.is_empty() && u.brand == Brand::Samsung));
}
#[test] fn live_fast_sweep_splits_on_second_serial() {
    // 박스를 빨리 넘겨서 시간 간격이 짧아도, 일련번호가 하나 더 나오면 새 박스예요.
    let reads = vec![lt("FHPKHGTX0D", 0), lt("356938035643809", 100), lt("JQCT4QH7JG", 400), lt("490154203237518", 500)];
    let a = analyze_live(&reads);
    assert_eq!(a.units.len(), 2);
    assert_eq!(a.units[1].rep_no.as_deref(), Some("JQCT4QH7JG"));
}
#[test] fn live_rescan_of_same_box_is_not_a_new_unit() {
    let reads = vec![lt("490154203237518", 0), lt("R3CT40ABCDE", 100), lt("490154203237518", 3000), lt("R3CT40ABCDE", 3100)];
    assert_eq!(analyze_live(&reads).units.len(), 1);
}
