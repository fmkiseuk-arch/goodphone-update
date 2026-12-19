//! 판매 ② 계획 A Task 4: 장부 이름표 · 장부 목록 기억 · 장부 줄 만들기(약속 1-3 · 1-4 · 1-5).

use goodphone_server::db::schema;
use goodphone_server::slip::body::{parse, SlipBody};
use goodphone_server::slip::lists::{self, Lists};
use goodphone_server::slip::names;
use goodphone_server::slip::row::{build, car_short, Built, Cell};
use rusqlite::Connection;
use serde_json::{json, Value};

const DAY: &str = "2026-12-18";

fn fixture() -> Value {
    let text = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("pc/test/slip-check.json"),
    )
    .expect("정답 파일");
    serde_json::from_str(&text).expect("JSON")
}

fn db() -> Connection {
    let mut c = Connection::open_in_memory().unwrap();
    schema::migrate(&mut c).expect("지금 판");
    c
}

fn put(c: &mut Connection, kind: &str, rows: &[(&str, &str)]) {
    let tx = c.transaction().unwrap();
    let rows: Vec<(String, String)> = rows
        .iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect();
    names::put_kind(&tx, kind, &rows, 1).unwrap();
    tx.commit().unwrap();
}

/// 바탕 몸에 고칠 것(`/`로 이은 길 → 값)을 넣어 읽어요.
fn body(patch: &[(&str, Value)]) -> SlipBody {
    let mut v = fixture()["base"].clone();
    for (path, val) in patch {
        if *path == "sale" {
            v["sale"] = val.clone();
            continue;
        }
        let mut at = &mut v;
        let parts: Vec<&str> = path.split('.').collect();
        for p in &parts[..parts.len() - 1] {
            at = &mut at[*p];
        }
        at[parts[parts.len() - 1]] = val.clone();
    }
    parse(&v).expect("몸")
}

fn wired(patch: &[(&str, Value)]) -> SlipBody {
    let mut all = vec![("sale", fixture()["wired"].clone())];
    all.extend(patch.iter().cloned());
    body(&all)
}

fn make(c: &Connection, b: &SlipBody, lists: Option<&Lists>) -> Built {
    build(c, b, 3, "창동", "김시험", DAY, lists).expect("줄")
}

fn names_of(built: &Built) -> Vec<&str> {
    built.row.iter().map(|(k, _)| k.as_str()).collect()
}

fn cell<'a>(built: &'a Built, name: &str) -> Option<&'a Cell> {
    built.row.iter().find(|(k, _)| k == name).map(|(_, v)| v)
}

fn text(built: &Built, name: &str) -> Option<String> {
    match cell(built, name) {
        Some(Cell::Text(s)) => Some(s.clone()),
        Some(other) => panic!("{name}: 글이 아니에요: {other:?}"),
        None => None,
    }
}

fn int(built: &Built, name: &str) -> Option<i64> {
    match cell(built, name) {
        Some(Cell::Int(n)) => Some(*n),
        Some(other) => panic!("{name}: 정수가 아니에요: {other:?}"),
        None => None,
    }
}

fn first<'a>(built: &'a Built, name: &str) -> Option<&'a str> {
    built
        .first
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

fn lists_value() -> Value {
    json!({
        "plans": {
            "heads": ["요금제", "기타", "보험", "부가1", "부가2", "부가3", "구간"],
            "cols": [["5GX 프라임", "5GX 레귤러"], [], [], [], [], [], []]
        },
        "devices": [["SKS931_256", "S931_256"], ["KTS931_256", "S931_256"], ["SKS942_512", "S942_512"]],
        "agencies": [["SK", "AB"], ["KT", "CD"]]
    })
}

fn lists_of(v: &Value) -> Lists {
    let mut c = db();
    let tx = c.transaction().unwrap();
    lists::save(&tx, 77, v).unwrap();
    tx.commit().unwrap();
    let (at, l) = lists::cached(&c).unwrap().expect("기억");
    assert_eq!(at, 77);
    l
}

/// 약속 1-3의 모바일 줄: 차례와 값.
#[test]
fn mobile_row_matches_contract() {
    let mut c = db();
    put(&mut c, "store", &[("3", "창동점")]);
    put(&mut c, "agency", &[("SK|AB", "AB")]);
    put(&mut c, "device", &[("SK|SM-S931N 256GB", "S25_256")]);
    let b = body(&[("deal.route", json!("기존고객"))]);
    let built = make(&c, &b, None);
    assert_eq!(
        names_of(&built),
        vec![
            "통신사",
            "대리점",
            "유형",
            "전통신사",
            "고객명",
            "전화번호",
            "주민번호",
            "단말",
            "색상",
            "일련번호",
            "매장",
            "판매자",
            "판매루트",
            "판매일자",
            "요금제/인터넷",
            "요금혜택/결합",
            "현금/할부",
            "공시/선약",
            "출고가",
            "공통지원금",
            "추가지원금",
            "기타지원금",
            "현금가",
        ]
    );
    assert_eq!(text(&built, "통신사").as_deref(), Some("SK"));
    assert_eq!(text(&built, "대리점").as_deref(), Some("AB"));
    assert_eq!(text(&built, "유형").as_deref(), Some("이동"));
    assert_eq!(text(&built, "전통신사").as_deref(), Some("KT"));
    assert_eq!(text(&built, "고객명").as_deref(), Some("홍시험"));
    assert_eq!(text(&built, "전화번호").as_deref(), Some("010-0000-0000"));
    assert_eq!(text(&built, "주민번호").as_deref(), Some("900101-1000000"));
    assert_eq!(text(&built, "단말").as_deref(), Some("S25_256"));
    assert_eq!(text(&built, "색상").as_deref(), Some("아이시 블루"));
    assert_eq!(text(&built, "일련번호").as_deref(), Some("1234567"));
    assert_eq!(text(&built, "매장").as_deref(), Some("창동점"));
    assert_eq!(text(&built, "판매자").as_deref(), Some("김시험"));
    assert_eq!(text(&built, "판매루트").as_deref(), Some("기존고객"));
    assert_eq!(cell(&built, "판매일자"), Some(&Cell::Date(DAY.into())));
    assert_eq!(
        text(&built, "요금제/인터넷").as_deref(),
        Some("5GX 프라임(T 우주)")
    );
    assert_eq!(text(&built, "요금혜택/결합").as_deref(), Some("T 우주"));
    assert_eq!(text(&built, "현금/할부").as_deref(), Some("할부24"));
    assert_eq!(text(&built, "공시/선약").as_deref(), Some("선24"));
    assert_eq!(int(&built, "출고가"), Some(1_155_000));
    assert_eq!(int(&built, "공통지원금"), Some(0));
    assert_eq!(int(&built, "추가지원금"), Some(200_000));
    assert_eq!(int(&built, "기타지원금"), Some(0));
    assert_eq!(int(&built, "현금가"), Some(0));
    // 요금제·요금혜택은 이름표가 없어서 우리 이름 그대로 + 경고. 매장·단말은 이름표가 있어서 경고 없음.
    assert_eq!(built.warn.len(), 2, "{:?}", built.warn);
    assert!(built.warn.iter().any(|w| w.contains("5GX 프라임(T 우주)")));
    assert!(!built.warn.iter().any(|w| w.contains("단말")));
    assert_eq!(car_short(&b), "SK");
    // 공시 → 공시
    let b2 = body(&[("sale.dc", json!("공시"))]);
    assert_eq!(
        text(&make(&c, &b2, None), "공시/선약").as_deref(),
        Some("공시")
    );
    // 이동이 아니면 전통신사 없음
    let b3 = body(&[("sale.typ", json!("기변"))]);
    assert_eq!(text(&make(&c, &b3, None), "전통신사"), None);
}

/// 약속 1-3의 유선 줄.
#[test]
fn wired_row_matches_contract() {
    let mut c = db();
    put(&mut c, "wtype", &[("동판", "동판(신규)")]);
    put(
        &mut c,
        "wired",
        &[
            ("SKB|광랜 500M", "500M"),
            ("SKB|B tv 이코노미", "이코노미"),
            ("SKB|스마트3", "스마트3"),
        ],
    );
    let b = wired(&[]);
    let built = make(&c, &b, None);
    assert_eq!(car_short(&b), "SK");
    assert_eq!(text(&built, "통신사").as_deref(), Some("SK"));
    assert_eq!(text(&built, "유형").as_deref(), Some("유선"));
    assert_eq!(text(&built, "전통신사").as_deref(), Some("동판(신규)"));
    assert_eq!(text(&built, "단말").as_deref(), Some("인터넷+TV"));
    assert_eq!(text(&built, "요금제/인터넷").as_deref(), Some("500M"));
    assert_eq!(text(&built, "보험/원스톱").as_deref(), Some("원스톱"));
    assert_eq!(text(&built, "부가1/tv요금").as_deref(), Some("이코노미"));
    assert_eq!(text(&built, "부가2/1세탑").as_deref(), Some("스마트3"));
    assert_eq!(text(&built, "현금/할부").as_deref(), Some("유선"));
    assert_eq!(text(&built, "공시/선약").as_deref(), Some("유선"));
    for k in [
        "색상",
        "일련번호",
        "출고가",
        "공통지원금",
        "추가지원금",
        "기타지원금",
        "현금가",
    ] {
        assert!(cell(&built, k).is_none(), "{k}");
    }
    // 이름표 없는 유형은 우리 글 그대로, 경고 없음
    let b2 = wired(&[("sale.typ", json!("재약정"))]);
    let built2 = make(&c, &b2, None);
    assert_eq!(text(&built2, "전통신사").as_deref(), Some("재약정"));
    assert!(!built2.warn.iter().any(|w| w.contains("재약정")));
    // 통신사 짧은 글: KT → KT, LGUPLUS → LG, ETC → 통신사 글
    for (wcar, car, want) in [
        ("KT", "KT", "KT"),
        ("LGUPLUS", "LG U+", "LG"),
        ("ETC", "딜라이브", "딜라이브"),
    ] {
        let mut s = fixture()["wired"].clone();
        s["wcar"] = json!(wcar);
        s["car"] = json!(car);
        let b = body(&[("sale", s)]);
        assert_eq!(car_short(&b), want);
        assert_eq!(text(&make(&c, &b, None), "통신사").as_deref(), Some(want));
    }
}

#[test]
fn usim_only_row() {
    let c = db();
    let b = body(&[
        ("deal.usim_only", json!(true)),
        ("deal.serial", json!("")),
        ("deal.usim", json!("eSIM")),
    ]);
    let built = make(&c, &b, None);
    assert_eq!(text(&built, "단말").as_deref(), Some("유심"));
    assert_eq!(text(&built, "일련번호"), None);
    // 상담에서 고른 단말은 자리만 채운 것이라, 그 색상도 장부에 안 넣어요(전체 점검 SLIP-1).
    assert_eq!(b.sale.color, "아이시 블루");
    assert_eq!(text(&built, "색상"), None);
    assert_eq!(
        text(&make(&c, &body(&[]), None), "색상").as_deref(),
        Some("아이시 블루")
    );
    assert_eq!(text(&built, "현금/할부").as_deref(), Some("현금"));
    assert_eq!(text(&built, "유심").as_deref(), Some("eSIM"));
    for k in ["출고가", "공통지원금", "추가지원금", "기타지원금", "현금가"] {
        assert_eq!(int(&built, k), Some(0), "{k}");
    }
    assert!(!built.warn.iter().any(|w| w.contains("단말")));
}

/// 사장님 답(2026-12-19): 제휴카드 카드가는 장부의 할부원금 칸(현금가 다음 칸, 식 칸)에 잡혀요.
/// 기타지원금에는 넣지 않아서 식(출고가 − 공통 − 추가 − 기타 − 현금가)이 카드가를 할부원금에 담아요.
/// 현금가 칸은 현금 판매면 현금가, 할부면 선납금 그대로예요. 할부원금 칸은 식 칸이라 보내지 않아요.
#[test]
fn card_amt_lands_in_installment_not_other_support() {
    let c = db();
    let inst = make(
        &c,
        &body(&[
            ("sale.cardAmt", json!(300_000)),
            ("sale.cash", json!(50_000)),
            ("sale.P", json!(605_000)),
        ]),
        None,
    );
    assert_eq!(int(&inst, "기타지원금"), Some(0));
    assert_eq!(int(&inst, "현금가"), Some(50_000), "할부면 선납금");
    assert!(
        !names_of(&inst).contains(&"할부원금"),
        "식 칸은 보내지 않아요"
    );
    let cash = make(
        &c,
        &body(&[
            ("sale.pay", json!("현금")),
            ("sale.cardAmt", json!(300_000)),
            ("sale.cash", json!(655_000)),
            ("sale.P", json!(0)),
        ]),
        None,
    );
    assert_eq!(int(&cash, "기타지원금"), Some(0));
    assert_eq!(int(&cash, "현금가"), Some(655_000), "현금이면 현금가");
    assert_eq!(text(&cash, "현금/할부").as_deref(), Some("현금"));
}

#[test]
fn serial_later_note_prefix() {
    let c = db();
    let b = body(&[
        ("deal.serial_later", json!(true)),
        ("deal.serial", json!("")),
        ("deal.note", json!("메모")),
    ]);
    let built = make(&c, &b, None);
    assert_eq!(
        text(&built, "특이사항").as_deref(),
        Some("[일련번호 없음] 메모")
    );
    assert_eq!(text(&built, "일련번호"), None);
    let b2 = body(&[
        ("deal.serial_later", json!(true)),
        ("deal.serial", json!("")),
    ]);
    assert_eq!(
        text(&make(&c, &b2, None), "특이사항").as_deref(),
        Some("[일련번호 없음]")
    );
    let b3 = body(&[("deal.note", json!("메모"))]);
    assert_eq!(
        text(&make(&c, &b3, None), "특이사항").as_deref(),
        Some("메모")
    );
}

#[test]
fn empty_text_not_sent() {
    let c = db();
    let built = make(&c, &body(&[("sale.color", json!("  "))]), None);
    for k in [
        "색상",
        "유심",
        "택배주소",
        "판매루트",
        "특이사항",
        "보험/원스톱",
        "부가1/tv요금",
        "판매 메모",
        "은행",
        "계좌",
        "예금주",
        "고객구분",
        "대리인",
    ] {
        assert!(cell(&built, k).is_none(), "{k}");
    }
}

#[test]
fn zero_int_sent() {
    let c = db();
    let b = body(&[("deal.cash_in", json!(0)), ("deal.transfer", json!(50000))]);
    let built = make(&c, &b, None);
    assert_eq!(int(&built, "현금"), None);
    assert_eq!(int(&built, "이체"), Some(50_000));
    assert_eq!(int(&built, "추입"), None);
    assert_eq!(int(&built, "공통지원금"), Some(0));
}

#[test]
fn device_auto_unique() {
    let c = db();
    let l = lists_of(&lists_value());
    let built = make(&c, &body(&[]), Some(&l));
    assert_eq!(text(&built, "단말").as_deref(), Some("S931_256"));
    assert!(
        built
            .warn
            .iter()
            .any(|w| w.contains("자동") && w.contains("단말")),
        "{:?}",
        built.warn
    );
    assert!(built
        .need
        .contains(&("device".to_string(), "SK|SM-S931N 256GB".to_string())));
    // 용량이 다르면 M_C가 없고, M만인 것도 없으면 우리 code
    let b = body(&[
        ("sale.code", json!("SM-S931N 512GB")),
        ("sale.dev", json!("갤럭시 S25 512GB")),
    ]);
    let built2 = make(&c, &b, Some(&l));
    assert_eq!(text(&built2, "단말").as_deref(), Some("SM-S931N 512GB"));
    // M_C가 없고 M인 것이 하나면 그것
    let mut v = lists_value();
    v["devices"] = json!([["SKS931", "S931"], ["KTS931_256", "S931_256"]]);
    let l2 = lists_of(&v);
    assert_eq!(
        text(&make(&c, &body(&[]), Some(&l2)), "단말").as_deref(),
        Some("S931")
    );
}

#[test]
fn device_auto_ambiguous() {
    let c = db();
    let mut v = lists_value();
    v["devices"] = json!([["SKS931_256", "S931_256"], ["SKS931_256_2", "S931_256"]]);
    let l = lists_of(&v);
    let built = make(&c, &body(&[]), Some(&l));
    assert_eq!(text(&built, "단말").as_deref(), Some("SM-S931N 256GB"));
    assert!(built
        .warn
        .iter()
        .any(|w| w.contains("우리 이름 그대로") && w.contains("SM-S931N 256GB")));
    // 이름표가 있으면 목록은 안 봐요
    let mut c2 = db();
    put(&mut c2, "device", &[("SK|SM-S931N 256GB", "S25_256")]);
    assert_eq!(
        text(&make(&c2, &body(&[]), Some(&l)), "단말").as_deref(),
        Some("S25_256")
    );
}

#[test]
fn plan_auto_exact() {
    let c = db();
    let l = lists_of(&lists_value());
    // planFull은 목록에 없고 plan '5GX 프라임'이 하나뿐 → 그것
    let built = make(&c, &body(&[]), Some(&l));
    assert_eq!(text(&built, "요금제/인터넷").as_deref(), Some("5GX 프라임"));
    assert!(built
        .warn
        .iter()
        .any(|w| w.contains("자동") && w.contains("요금제")));
    // 둘 다 없으면 planFull 그대로
    let b = body(&[
        ("sale.plan", json!("0 청년")),
        ("sale.planFull", json!("0 청년 37")),
    ]);
    assert_eq!(
        text(&make(&c, &b, Some(&l)), "요금제/인터넷").as_deref(),
        Some("0 청년 37")
    );
    // planFull과 plan이 서로 다른 값에 맞으면(둘) 우리 이름
    let b2 = body(&[
        ("sale.plan", json!("5GX 레귤러")),
        ("sale.planFull", json!("5GX 프라임")),
    ]);
    let built2 = make(&c, &b2, Some(&l));
    assert_eq!(
        text(&built2, "요금제/인터넷").as_deref(),
        Some("5GX 프라임")
    );
    assert!(
        !built2
            .warn
            .iter()
            .any(|w| w.contains("자동") && w.contains("요금제")),
        "{:?}",
        built2.warn
    );
    // 이름표가 있으면 그것
    let mut c2 = db();
    put(&mut c2, "plan", &[("SK|5GX 프라임(T 우주)", "프라임")]);
    assert_eq!(
        text(&make(&c2, &body(&[]), Some(&l)), "요금제/인터넷").as_deref(),
        Some("프라임")
    );
}

#[test]
fn missing_store_name_warns() {
    let c = db();
    let built = make(&c, &body(&[]), None);
    assert_eq!(text(&built, "매장").as_deref(), Some("창동"));
    assert!(built
        .warn
        .iter()
        .any(|w| w.contains("매장") && w.contains("창동")));
    assert!(built.need.contains(&("store".to_string(), "3".to_string())));
}

/// 계획 Review Focus 3: `=`·`+`·`-`·`@`로 시작하는 글은 서버가 그대로 보내요(입구가 `'`를 붙여요).
#[test]
fn formula_like_text_kept() {
    let c = db();
    let b = body(&[
        ("cust.name", json!("=1+1")),
        ("deal.memo", json!("-할인")),
        ("deal.note", json!("@확인")),
        ("deal.route", json!("+지인")),
    ]);
    let built = make(&c, &b, None);
    assert_eq!(text(&built, "고객명").as_deref(), Some("=1+1"));
    assert_eq!(text(&built, "판매 메모").as_deref(), Some("-할인"));
    assert_eq!(text(&built, "특이사항").as_deref(), Some("@확인"));
    assert_eq!(text(&built, "판매루트").as_deref(), Some("+지인"));
    assert_eq!(first(&built, "고객명"), Some("=**1"));
}

#[test]
fn first_is_masked() {
    let c = db();
    let b = body(&[
        ("cust.addr", json!("서울시 가나구 다라로 12 3층")),
        ("deal.account", json!("123-456-789012")),
        ("deal.holder", json!("홍시험")),
        ("deal.memo", json!("010-1111-2222 연락")),
        ("deal.note", json!("특이")),
        ("cust.kind", json!("미성년자")),
        ("cust.agent", json!("홍부모")),
        ("cust.agent_rel", json!("부")),
        ("cust.agent_phone", json!("01012345678")),
        ("cust.agent_rrn", json!("7001011000000")),
    ]);
    let built = make(&c, &b, None);
    assert_eq!(first(&built, "고객명"), Some("홍*험"));
    assert_eq!(first(&built, "전화번호"), Some("010-****-0000"));
    assert_eq!(first(&built, "주민번호"), Some("900101-1******"));
    assert_eq!(first(&built, "택배주소"), Some("서울시 가나구 다라로…"));
    assert_eq!(first(&built, "계좌"), Some("123-***-****12"));
    assert_eq!(first(&built, "예금주"), Some("홍*험"));
    assert_eq!(first(&built, "대리인"), Some("홍*모"));
    assert_eq!(first(&built, "대리인관계"), Some("부"));
    assert_eq!(first(&built, "대리인 연락처"), Some("010-****-5678"));
    assert_eq!(first(&built, "대리인 주민번호"), Some("700101-1******"));
    assert_eq!(first(&built, "고객구분"), Some("미성년자"));
    // 메모·특이사항은 손님 값이라 보이지 않아요
    assert_eq!(first(&built, "판매 메모"), Some("(적음)"));
    assert_eq!(first(&built, "특이사항"), Some("(적음)"));
    // 장부에 가는 줄은 가리지 않은 값(전화·주민번호 꼴)
    assert_eq!(
        text(&built, "대리인 연락처").as_deref(),
        Some("010-1234-5678")
    );
    assert_eq!(
        text(&built, "대리인 주민번호").as_deref(),
        Some("700101-1000000")
    );
    // 돈은 쉼표, 날짜는 그대로, 일련번호는 그대로
    assert_eq!(first(&built, "출고가"), Some("1,155,000"));
    assert_eq!(first(&built, "판매일자"), Some(DAY));
    assert_eq!(first(&built, "일련번호"), Some("1234567"));
    // first는 row와 같은 칸, 같은 차례
    let fk: Vec<&str> = built.first.iter().map(|(k, _)| k.as_str()).collect();
    assert_eq!(fk, names_of(&built));
    // 일련번호 없음 표시는 남아요
    let b2 = body(&[
        ("deal.serial_later", json!(true)),
        ("deal.serial", json!("")),
        ("deal.note", json!("메모")),
    ]);
    assert_eq!(
        first(&make(&c, &b2, None), "특이사항"),
        Some("[일련번호 없음] (적음)")
    );
    // 법인번호는 뒤를 모두 가려요
    let b3 = body(&[
        ("cust.kind", json!("법인")),
        ("cust.rrn", json!("1101111234567")),
        ("cust.agent", json!("홍대표")),
        ("cust.agent_rel", json!("대표")),
        ("cust.agent_phone", json!("010-1234-5678")),
        ("cust.agent_rrn", json!("700101-1000000")),
    ]);
    assert_eq!(
        first(&make(&c, &b3, None), "주민번호"),
        Some("110111-*******")
    );
}

#[test]
fn goods_text() {
    let c = db();
    assert_eq!(
        make(&c, &body(&[]), None).goods,
        "SK 이동 · 갤럭시 S25 256GB"
    );
    let mut s = fixture()["wired"].clone();
    s["car"] = json!("SKT");
    let w = body(&[("sale", s)]);
    assert_eq!(make(&c, &w, None).goods, "SKT 유선 · 인터넷+TV");
    let u = body(&[("deal.usim_only", json!(true)), ("deal.serial", json!(""))]);
    assert_eq!(make(&c, &u, None).goods, "SK 이동 · 유심");
}

#[test]
fn names_put_kind_replaces() {
    let mut c = db();
    put(
        &mut c,
        "route",
        &[("지인소개", "지인소개"), ("기존고객", "기존고객")],
    );
    assert_eq!(names::routes(&c).unwrap(), vec!["기존고객", "지인소개"]);
    let chg1: i64 = c
        .query_row("SELECT MAX(chg) FROM ledger_names", [], |r| r.get(0))
        .unwrap();
    // 같은 것을 다시 보내면 바뀐 게 없어요
    put(
        &mut c,
        "route",
        &[("지인소개", "지인소개"), ("기존고객", "기존고객")],
    );
    let chg2: i64 = c
        .query_row("SELECT MAX(chg) FROM ledger_names", [], |r| r.get(0))
        .unwrap();
    assert_eq!(chg1, chg2);
    // 빠진 줄은 deleted = 1, 다시 넣으면 살아나요
    // 판매루트 목록은 장부 글(장부에 그대로 들어가요), 차례는 우리 글 차례
    put(&mut c, "route", &[("지인소개", "지인")]);
    assert_eq!(names::routes(&c).unwrap(), vec!["지인"]);
    assert_eq!(names::get(&c, "route", "기존고객").unwrap(), None);
    assert_eq!(
        names::get(&c, "route", "지인소개").unwrap().as_deref(),
        Some("지인")
    );
    let dead: i64 = c
        .query_row(
            "SELECT COUNT(*) FROM ledger_names WHERE kind = 'route' AND deleted = 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(dead, 1);
    put(
        &mut c,
        "route",
        &[("지인소개", "지인"), ("기존고객", "기존")],
    );
    assert_eq!(
        names::get(&c, "route", "기존고객").unwrap().as_deref(),
        Some("기존")
    );
    // 다른 종류는 건드리지 않아요
    put(&mut c, "store", &[("3", "창동점")]);
    put(&mut c, "route", &[]);
    assert_eq!(
        names::get(&c, "store", "3").unwrap().as_deref(),
        Some("창동점")
    );
    let all = names::all(&c).unwrap();
    assert_eq!(all.len(), names::KINDS.len());
    assert_eq!(all["store"], vec![("3".to_string(), "창동점".to_string())]);
    assert!(all["route"].is_empty());
}

#[test]
fn agencies_always_three_carriers() {
    let mut c = db();
    let a = names::agencies(&c).unwrap();
    assert_eq!(
        a.keys().map(String::as_str).collect::<Vec<_>>(),
        vec!["KT", "LG", "SK"]
    );
    assert!(a.values().all(Vec::is_empty));
    put(
        &mut c,
        "agency",
        &[("SK|CD", "CD"), ("SK|AB", "AB"), ("LG|EF", "EF")],
    );
    let a = names::agencies(&c).unwrap();
    assert_eq!(a["SK"], vec!["AB", "CD"]);
    assert_eq!(a["LG"], vec!["EF"]);
    assert!(a["KT"].is_empty());
}

#[test]
fn lists_cached_round_trip() {
    let c = db();
    assert!(lists::cached(&c).unwrap().is_none());
    let l = lists_of(&lists_value());
    assert_eq!(l.plans.heads.len(), 7);
    assert_eq!(l.plans.cols[0], vec!["5GX 프라임", "5GX 레귤러"]);
    assert_eq!(l.devices.len(), 3);
    assert_eq!(l.agencies[1], ("KT".to_string(), "CD".to_string()));
    // 모양이 틀린 것은 빈 목록
    let l2 = lists_of(&json!({"plans": 3, "devices": [["SK"]], "agencies": "x"}));
    assert!(l2.plans.cols.is_empty() && l2.devices.is_empty() && l2.agencies.is_empty());
}
