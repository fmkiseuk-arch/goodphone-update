//! 번호와 사진 같이 보내기(사장님 요청): 보내는 글(번호 목록)과, 번호 옆에 적는 모델 코드.
//! 번호는 모두 같은 형식의 가짜 값이에요(공개 저장소).
use goodphone_core::*;

fn lin(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "CODE_128".into(), bbox: b, t_ms: None } }
fn ean(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "EAN_13".into(), bbox: b, t_ms: None } }
fn dm(raw: &str, b: [f32; 4]) -> Read { Read { raw: raw.into(), format: "DATA_MATRIX".into(), bbox: b, t_ms: None } }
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

#[test] fn share_text_lists_every_phone_with_what_identifies_the_model() {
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
         1. 갤럭시 1234567 · SMA175AA · 상품 8806097679431\n\
         2. 갤럭시 7654321\n\
         3. 아이폰 QW3RT5YU8P · 상품 0195951419190"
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
         1. 갤럭시 1234568 · SMA175AA · 상품 8806097679431 (고침, 읽힌 번호 1234567)\n\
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
