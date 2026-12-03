//! 번호와 사진 같이 보내기(사장님 요청): 보내는 글(번호 목록)과, 번호 옆에 적는 모델 코드.
//! 번호는 모두 같은 형식의 가짜 값이에요(공개 저장소).
use goodphone_core::*;

fn lin(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "CODE_128".into(), bbox: b, t_ms: None, axis: None } }
fn ean(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "EAN_13".into(), bbox: b, t_ms: None, axis: None } }
fn dm(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "DATA_MATRIX".into(), bbox: b, t_ms: None, axis: None } }
fn check43(s: &str) -> char {
    const A: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";
    let sum: usize = s.chars().map(|c| A.find(c).unwrap()).sum();
    A.as_bytes()[sum % 43] as char
}
fn sam(body: &str) -> String { format!("{body}{}", check43(body)) }
fn listed(brand: &str, number: &str, source: &str, original: Option<&str>) -> Listed {
    Listed { brand: brand.into(), number: number.into(), source: source.into(), original: original.map(Into::into) }
}

/// 갤럭시 A17 라벨: 상품 바코드, "SMA175AA"+7자리 줄 바코드, 데이터매트릭스
fn galaxy_a17(seven: &str, y: f32) -> Vec<Read> {
    vec![
        ean("8806097679431", [1783., y, 2671., y + 100.]),
        lin(&sam(&format!("SMA175AA{seven}")), [306., y + 400., 1980., y + 500.]),
        dm(&sam(&format!("AXE{seven}")), [2466., y + 450., 2649., y + 630.]),
    ]
}

/// 갤럭시 S947N 라벨: "CT85M"+7자리 줄 바코드와 데이터매트릭스만 있어요(모델 코드가 든 바코드가 없어요).
fn galaxy_s947(seven: &str, y: f32) -> Vec<Read> {
    vec![lin(&sam(&format!("CT85M{seven}")), [333., y, 1055., y + 30.]), dm(&sam(&format!("AXS{seven}")), [1200., y, 1280., y + 80.])]
}

fn iphone(serial: &str, y: f32) -> Vec<Read> {
    vec![ean("0195951419190", [871., y, 1169., y + 28.]), lin(serial, [237., y + 70., 565., y + 91.]), lin("352593000000016", [233., y + 140., 611., y + 170.])]
}

#[test] fn galaxy_model_code_is_the_front_of_the_sm_barcode() {
    // "SMA175AA" + 7자리 + 검사 글자 → "SMA175AA". 모델·용량·색상마다 달라요(S942 바이올렛 "SMS942EV", 블랙 "SMS942EK").
    let a = analyze(&galaxy_a17("1234567", 100.));
    assert_eq!(a.units[0].code.as_deref(), Some("SMA175AA"));
    let violet = analyze(&[lin(&sam("SMS942EV7654321"), [0., 0., 900., 30.])]);
    assert_eq!(violet.units[0].code.as_deref(), Some("SMS942EV"));
}

#[test] fn other_barcodes_carry_no_model_code() {
    // "CT85M…" 줄 바코드와 데이터매트릭스("AXS…")에는 모델 코드가 없어요. 아이폰 일련번호 바코드에도 없어요.
    assert_eq!(analyze(&galaxy_s947("7654321", 100.)).units[0].code, None);
    assert_eq!(analyze(&iphone("SQW3RT5YU8P", 100.)).units[0].code, None);
}

#[test] fn model_code_is_found_whichever_barcode_was_read_first() {
    // 훑기: 데이터매트릭스가 먼저 읽히고 줄 바코드가 나중에 읽혀도 모델 코드를 찾아요.
    let mut reads = vec![dm(&sam("AXE1234567"), [0.; 4]), lin(&sam("SMA175AA1234567"), [0.; 4])];
    reads[0].t_ms = Some(100);
    reads[1].t_ms = Some(900);
    assert_eq!(analyze_live(&reads).units[0].code.as_deref(), Some("SMA175AA"));
}

#[test] fn model_code_survives_merging_photos() {
    // 사진 두 장: 첫 장에서는 데이터매트릭스만, 둘째 장에서 줄 바코드가 읽혔어요.
    let first = vec![dm(&sam("AXE1234567"), [10., 10., 90., 90.])];
    let second = galaxy_a17("1234567", 100.);
    let a = analyze_photos(&[first, second]);
    assert_eq!(a.units.len(), 1);
    assert_eq!(a.units[0].code.as_deref(), Some("SMA175AA"));
}

// 보내는 글에는 **그 번호의 바코드 자체에서 나온 것만** 적어요(번호, 갤럭시 모델 코드).
// 상품 바코드·IMEI는 "가장 가까운 번호"에 붙인 짐작이라(옆 박스 것이 붙을 수 있어요) 남에게 보내는 글에는 적지 않아요.
// 그 정보는 같이 보내는 라벨 사진에 찍혀 있어요.
#[test] fn share_text_lists_every_phone_with_what_its_own_barcode_says() {
    let mut reads = galaxy_a17("1234567", 100.);
    reads.extend(galaxy_s947("7654321", 1500.));
    reads.extend(iphone("SQW3RT5YU8P", 2500.));
    let analysis = analyze(&reads);
    let phones = vec![
        listed("갤럭시", "1234567", "자동", None),
        listed("갤럭시", "7654321", "자동", None),
        listed("아이폰", "QW3RT5YU8P", "사진", None),
    ];
    assert_eq!(
        share_text(&phones, &analysis),
        "굳폰 재고 3대 (아이폰 1 · 갤럭시 2)\n\
         1. 갤럭시 1234567 · SMA175AA\n\
         2. 갤럭시 7654321\n\
         3. 아이폰 QW3RT5YU8P"
    );
}

#[test] fn share_text_marks_hand_typed_and_corrected_numbers() {
    let analysis = analyze(&galaxy_a17("1234567", 100.));
    let phones = vec![
        // 읽힌 번호 1234567을 손으로 1234568로 고쳤어요: 그 박스의 바코드 정보는 그대로 붙여요.
        listed("갤럭시", "1234568", "고침", Some("1234567")),
        listed("아이폰", "QW3RT5YU8P", "직접", None),
    ];
    assert_eq!(
        share_text(&phones, &analysis),
        "굳폰 재고 2대 (아이폰 1 · 갤럭시 1)\n\
         1. 갤럭시 1234568 · SMA175AA (고침, 읽힌 번호 1234567)\n\
         2. 아이폰 QW3RT5YU8P (직접 넣음)"
    );
}

#[test] fn share_text_counts_only_the_brands_in_the_list() {
    let none = Analysis { units: vec![], not_phone: vec![] };
    assert_eq!(share_text(&[listed("갤럭시", "1234567", "직접", None)], &none), "굳폰 재고 1대 (갤럭시 1)\n1. 갤럭시 1234567 (직접 넣음)");
    assert_eq!(share_text(&[], &none), "굳폰 재고 0대");
}

#[test] fn listed_phone_reads_the_scan_screen_json() {
    // 찍는 화면이 돌려주는 목록(JSON)에서 필요한 것만 읽어요. 모르는 칸(raw, photo)은 넘어가요.
    let p: Listed = serde_json::from_str(r#"{"brand":"갤럭시","number":"1234567","source":"자동","original":null,"raw":"SMA175AA1234567Z","photo":"/scans/label.jpg"}"#).unwrap();
    assert_eq!(p, listed("갤럭시", "1234567", "자동", None));
}

// --- 아래는 독립 검토가 "틀리게 고쳐도 통과하는 테스트"라고 짚은 빈틈을 메운 것들이에요 ---

#[test] fn model_code_needs_the_sm_prefix_and_a_line_barcode() {
    // "SM"으로 시작하지 않는 앞부분은 모델 코드가 아니에요("SX…"처럼 S로만 시작해도 아니에요).
    assert_eq!(analyze(&[lin(&sam("SXA175AA1234567"), [0., 0., 900., 30.])]).units[0].code, None);
    // "SM" + 4자 이상이어야 해요("SM-A175"의 A175처럼). 너무 짧은 앞부분은 모델 코드로 보지 않아요.
    assert_eq!(analyze(&[lin(&sam("SMAB1234567"), [0., 0., 900., 30.])]).units.first().and_then(|u| u.code.clone()), None);
    assert_eq!(analyze(&[lin(&sam("SMABCD1234567"), [0., 0., 900., 30.])]).units[0].code.as_deref(), Some("SMABCD"));
    // 데이터매트릭스는 앞 3자가 "SM…"이어도 모델 코드가 아니에요(공장·라인 표시예요).
    assert_eq!(analyze(&[dm(&sam("SMX1234567"), [0., 0., 90., 90.])]).units[0].code, None);
}

#[test] fn share_text_never_prints_barcodes_that_were_only_attached_by_guessing() {
    // 훑기(검토에서 찾음): 박스 A의 번호(1초), 그 뒤 옮기다가 박스 B의 상품 바코드가 먼저 읽히고(2.2초), B의 번호는 4초에 읽혔어요.
    // 시간이 가까워서 B의 상품 바코드가 A에 붙어요. 모델 바코드("SM-…")도 마찬가지예요. 글에는 둘 다 적지 않아요.
    let t = |mut r: Read, ms: u64| { r.t_ms = Some(ms); r };
    let reads = vec![
        t(lin(&sam("CT85M1111111"), [300., 500., 1000., 530.]), 1000),
        t(ean("8806097679431", [300., 400., 700., 460.]), 2200),
        t(lin("SM-S948NZKEKOO", [300., 300., 1000., 330.]), 2300),
        t(lin(&sam("SMS942EV2222222"), [300., 500., 1000., 530.]), 4000),
    ];
    let analysis = analyze_live(&reads);
    assert!(analysis.units[0].ean.is_some(), "시험 전제: 옆 박스의 상품 바코드가 첫 번째 폰에 붙어요");
    let phones = vec![listed("갤럭시", "1111111", "자동", None), listed("갤럭시", "2222222", "자동", None)];
    assert_eq!(share_text(&phones, &analysis), "굳폰 재고 2대 (갤럭시 2)\n1. 갤럭시 1111111\n2. 갤럭시 2222222 · SMS942EV");
}

#[test] fn share_text_prefers_the_barcodes_of_the_number_itself() {
    // 고친 번호(1234568)와 고치기 전에 읽힌 번호(1234567)가 둘 다 읽힌 박스라면, 고친 번호의 바코드 정보를 써요.
    let mut reads = galaxy_a17("1234567", 100.);
    reads.extend(vec![lin(&sam("SMS942EV1234568"), [306., 3000., 1980., 3100.])]);
    let analysis = analyze(&reads);
    let text = share_text(&[listed("갤럭시", "1234568", "고침", Some("1234567"))], &analysis);
    assert_eq!(text, "굳폰 재고 1대 (갤럭시 1)\n1. 갤럭시 1234568 · SMS942EV (고침, 읽힌 번호 1234567)");
}

#[test] fn share_text_marks_a_correction_even_without_the_original() {
    let none = Analysis { units: vec![], not_phone: vec![] };
    assert_eq!(share_text(&[listed("갤럭시", "1234567", "고침", None)], &none), "굳폰 재고 1대 (갤럭시 1)\n1. 갤럭시 1234567 (고침)");
}
