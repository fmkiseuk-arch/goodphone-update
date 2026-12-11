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
    Listed { brand: brand.into(), number: number.into(), source: source.into(), original: original.map(Into::into), ..Default::default() }
}

/// 0.0.13 결과의 폰: 찍는 화면이 열쇠를 정했어요(`doubt`가 있어요). 이름은 결과 화면이 이름표에서 찾아 넣어요.
fn keyed(brand: &str, number: &str, name: Option<&str>, code: Option<&str>) -> Listed {
    Listed {
        brand: brand.into(),
        number: number.into(),
        source: "자동".into(),
        name: name.map(Into::into),
        code: code.map(Into::into),
        doubt: Some(false),
        ..Default::default()
    }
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
         \n\
         1. 갤럭시 SMA175AA\n\
         \n\
         1234567\n\
         \n\
         2. 갤럭시\n\
         \n\
         7654321\n\
         \n\
         3. 아이폰\n\
         \n\
         QW3RT5YU8P"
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
         \n\
         1. 갤럭시 SMA175AA (고침, 읽힌 번호 1234567)\n\
         \n\
         1234568\n\
         \n\
         2. 아이폰 (직접 넣음)\n\
         \n\
         QW3RT5YU8P"
    );
}

#[test] fn share_text_counts_only_the_brands_in_the_list() {
    let none = Analysis { units: vec![], not_phone: vec![] };
    assert_eq!(share_text(&[listed("갤럭시", "1234567", "직접", None)], &none), "굳폰 재고 1대 (갤럭시 1)\n\n1. 갤럭시 (직접 넣음)\n\n1234567");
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
    assert_eq!(share_text(&phones, &analysis), "굳폰 재고 2대 (갤럭시 2)\n\n1. 갤럭시\n\n1111111\n\n2. 갤럭시 SMS942EV\n\n2222222");
}

#[test] fn share_text_prefers_the_barcodes_of_the_number_itself() {
    // 고친 번호(1234568)와 고치기 전에 읽힌 번호(1234567)가 둘 다 읽힌 박스라면, 고친 번호의 바코드 정보를 써요.
    let mut reads = galaxy_a17("1234567", 100.);
    reads.extend(vec![lin(&sam("SMS942EV1234568"), [306., 3000., 1980., 3100.])]);
    let analysis = analyze(&reads);
    let text = share_text(&[listed("갤럭시", "1234568", "고침", Some("1234567"))], &analysis);
    assert_eq!(text, "굳폰 재고 1대 (갤럭시 1)\n\n1. 갤럭시 SMS942EV (고침, 읽힌 번호 1234567)\n\n1234568");
}

#[test] fn share_text_marks_a_correction_even_without_the_original() {
    let none = Analysis { units: vec![], not_phone: vec![] };
    assert_eq!(share_text(&[listed("갤럭시", "1234567", "고침", None)], &none), "굳폰 재고 1대 (갤럭시 1)\n\n1. 갤럭시 (고침)\n\n1234567");
}

// --- 0.0.13 모델 이름: 이름표의 이름("모델 색상 용량")이 있으면 모델 코드 대신 적고, 번호 목록 끝에 모델별 대수를 적어요(0.1.0 시험3부터) ---

#[test] fn names_replace_codes_and_summary_counts_models() {
    // 모델별 대수는 많은 순, 같으면 먼저 나온 순. 이름이 없는 폰은 "모델 모름"으로 묶어요.
    let none = Analysis { units: vec![], not_phone: vec![] };
    let phones = vec![
        keyed("아이폰", "QW3RT5YU8P", Some("아이폰 18 Pro 실버 256GB"), None),
        keyed("갤럭시", "7654321", None, Some("SMS942EV")),
        keyed("갤럭시", "1234567", Some("갤럭시 A17 128GB"), Some("SMA175AA")),
        keyed("아이폰", "ZX9CV2BN4M", None, None),
        keyed("갤럭시", "1112223", Some("갤럭시 A17 128GB"), Some("SMA175AA")),
    ];
    assert_eq!(
        share_text(&phones, &none),
        "굳폰 재고 5대 (아이폰 2 · 갤럭시 3)\n\
         \n\
         1. 아이폰 18 Pro 실버 256GB\n\
         \n\
         QW3RT5YU8P\n\
         \n\
         2. 갤럭시 SMS942EV\n\
         \n\
         7654321\n\
         \n\
         3. 갤럭시 A17 128GB\n\
         \n\
         1234567\n\
         \n\
         4. 아이폰\n\
         \n\
         ZX9CV2BN4M\n\
         \n\
         5. 갤럭시 A17 128GB\n\
         \n\
         1112223\n\
         \n\
         모델별 대수\n\
         · 모델 모름 2대\n\
         · 갤럭시 A17 128GB 2대\n\
         · 아이폰 18 Pro 실버 256GB 1대"
    );
}

#[test] fn the_numbered_list_comes_first_and_the_summary_has_one_model_per_line() {
    // 0.1.0 시험3 사장님: "메인은 넘버링되어 있는 거 먼저 하고 요약본", 요약은 한 줄에 한 모델(한 줄로 이어 붙이면 보기 어려워요).
    // 첫 줄(몇 대)은 그대로, 그 아래 번호 목록, 빈 줄 하나, "모델별 대수", 모델마다 `· 이름 n대`.
    let none = Analysis { units: vec![], not_phone: vec![] };
    let phones = vec![
        keyed("갤럭시", "0110781", Some("갤럭시 Z 플립8 크림 256GB"), None),
        keyed("갤럭시", "1077601", Some("갤럭시 Z 폴드8 울트라 바이올렛 쉐도우 256GB"), Some("SMF976AV")),
        keyed("갤럭시", "0187647", Some("갤럭시 Z 플립8 크림 256GB"), Some("SMF776AW")),
    ];
    let text = share_text(&phones, &none);
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines[0], "굳폰 재고 3대 (갤럭시 3)");
    assert_eq!(&lines[1..5], ["", "1. 갤럭시 Z 플립8 크림 256GB", "", "0110781"]);
    assert_eq!(&lines[9..13], ["", "3. 갤럭시 Z 플립8 크림 256GB", "", "0187647"]);
    assert_eq!(&lines[13..], ["", "모델별 대수", "· 갤럭시 Z 플립8 크림 256GB 2대", "· 갤럭시 Z 폴드8 울트라 바이올렛 쉐도우 256GB 1대"]);
    assert!(!text.contains("모델별 ·"), "{text}");
}

#[test] fn code_from_the_phone_is_used_without_analysis() {
    // 확인용 자료(reads)를 뺀 큰 결과(slim)라 분석이 비어 있어도, 찍는 화면이 정한 모델 코드는 폰에 같이 와요.
    // 빈칸뿐인 이름은 이름이 없는 것이에요(모델별 줄도 없어요).
    let none = Analysis { units: vec![], not_phone: vec![] };
    let phones = vec![keyed("갤럭시", "1234567", None, Some("SMA175AA")), keyed("갤럭시", "7654321", Some(" "), Some("SMS942EV"))];
    assert_eq!(share_text(&phones, &none), "굳폰 재고 2대 (갤럭시 2)\n\n1. 갤럭시 SMA175AA\n\n1234567\n\n2. 갤럭시 SMS942EV\n\n7654321");
}

#[test] fn a_number_changed_to_another_box_does_not_borrow_the_read_boxs_code() {
    // 0.0.13 결과에서 읽힌 번호 1234567(A17 박스)을 다른 박스 번호로 바꿨으면, 모델 코드는 찍는 화면이 정한 것(여기서는 없음)만 써요.
    // 읽힌 박스의 SMA175AA를 빌려 쓰지 않아요(두 글자까지 고친 것은 찍는 화면이 이미 읽힌 박스의 코드를 붙여 줘요).
    let analysis = analyze(&galaxy_a17("1234567", 100.));
    let mut p = keyed("갤럭시", "7650000", None, None);
    p.source = "고침".into();
    p.original = Some("1234567".into());
    assert_eq!(share_text(&[p], &analysis), "굳폰 재고 1대 (갤럭시 1)\n\n1. 갤럭시 (고침, 읽힌 번호 1234567)\n\n7650000");
}

#[test] fn results_saved_by_0012_still_borrow_the_read_boxs_code() {
    // 0.0.12가 폰에 적어 둔 결과(열쇠 칸이 없어요)는 0.0.12처럼 고친 번호에 읽힌 번호의 모델 코드를 붙여요.
    let analysis = analyze(&galaxy_a17("1234567", 100.));
    let phones: Vec<Listed> = serde_json::from_str(
        r#"[{"brand":"갤럭시","number":"1234568","source":"고침","original":"1234567","raw":null,"photo":null},
            {"brand":"아이폰","number":"QW3RT5YU8P","source":"직접","original":null,"raw":null,"photo":null}]"#,
    )
    .unwrap();
    assert!(phones.iter().all(|p| p.doubt.is_none() && p.code.is_none() && p.name.is_none()));
    assert_eq!(
        share_text(&phones, &analysis),
        "굳폰 재고 2대 (아이폰 1 · 갤럭시 1)\n\n1. 갤럭시 SMA175AA (고침, 읽힌 번호 1234567)\n\n1234568\n\n2. 아이폰 (직접 넣음)\n\nQW3RT5YU8P"
    );
}

#[test] fn listed_phone_reads_the_keys_and_the_name() {
    let p: Listed = serde_json::from_str(
        r#"{"brand":"갤럭시","number":"1234567","source":"자동","original":null,"raw":"x","photo":null,
            "code":"SMA175AA","gtin":"8806097679431","doubt":false,"name":"갤럭시 A17 128GB"}"#,
    )
    .unwrap();
    assert_eq!(p.code.as_deref(), Some("SMA175AA"));
    assert_eq!(p.doubt, Some(false));
    assert_eq!(p.name.as_deref(), Some("갤럭시 A17 128GB"));
}

// --- 2026-12-11 사장님: "모델 정보 다 나오고 일련번호는 줄바꿈하고 다음 칸에" — 카톡에서 길게 이어진 줄이 잘려 보이고,
// 번호만 복사하기 어려웠어요. 이제 폰마다 `번호. 모델` 줄, 빈 줄, 일련번호만 있는 줄이에요(두 번 눌러 번호만 복사해요). ---

#[test] fn each_phone_is_a_model_line_then_its_number_alone() {
    let none = Analysis { units: vec![], not_phone: vec![] };
    let phones = vec![
        keyed("갤럭시", "1098238", Some("갤럭시 Z 폴드8 울트라 바이올렛 쉐도우 256GB"), Some("SMF976AV")),
        keyed("아이폰", "QW3RT5YU8P", Some("아이폰 18 Pro 실버 256GB"), None),
    ];
    let text = share_text(&phones, &none);
    // 사장님이 보내 준 모양 그대로예요.
    assert!(text.contains("\n\n1. 갤럭시 Z 폴드8 울트라 바이올렛 쉐도우 256GB\n\n1098238\n\n"), "{text}");
    assert!(text.contains("\n\n2. 아이폰 18 Pro 실버 256GB\n\nQW3RT5YU8P\n\n"), "{text}");
    // 번호는 그 줄에 혼자 있어요(앞뒤에 아무 글자도 없어요). 옛 모양(`갤럭시 1098238 · 이름`)은 없어요.
    for p in &phones {
        assert_eq!(text.lines().filter(|l| l.contains(p.number.as_str())).collect::<Vec<_>>(), [p.number.as_str()], "{text}");
    }
    assert!(!text.contains("갤럭시 1098238") && !text.contains("아이폰 QW3RT5YU8P"), "{text}");
}

#[test] fn a_name_without_the_brand_gets_the_brand_in_front() {
    // 이름표에 브랜드 없이 적은 이름("Z 폴드8 256GB")도 무슨 폰인지 보이게 브랜드를 앞에 붙여요. 브랜드로 시작하면 두 번 쓰지 않아요.
    let none = Analysis { units: vec![], not_phone: vec![] };
    let text = share_text(&[keyed("갤럭시", "1234567", Some("Z 폴드8 256GB"), None)], &none);
    assert_eq!(text, "굳폰 재고 1대 (갤럭시 1)\n\n1. 갤럭시 Z 폴드8 256GB\n\n1234567\n\n모델별 대수\n· Z 폴드8 256GB 1대");
}
