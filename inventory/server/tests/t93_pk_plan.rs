//! 폰클 처음 재고 들여오기 Task 3: 파일 판단(`pkimport::plan`). 미리 보기와 들여오기가 같은 판단을 써요.
//! 값은 모두 지어낸 것이에요(진짜 번호·매장·거래처 없음).

use goodphone_server::error::ApiError;
use goodphone_server::pkimport::plan::{
    self, brand_of_number, capacity_of, pet_name_of, Choices, Plan,
};
use goodphone_server::testkit::{seed, TestServer};
use goodphone_server::xlsx::{self, Cell, Sheet};
use serde_json::json;

const HEAD: [&str; 23] = [
    "입고일",
    "현황",
    "일련번호",
    "종류",
    "모델명",
    "색상",
    "상태",
    "결제",
    "입고가",
    "입고처",
    "통신사",
    "통신망",
    "담당사원",
    "출고처",
    "출고일",
    "회수일",
    "반품일",
    "분실일",
    "개통일",
    "판매일",
    "처리직원",
    "비고",
    "등록일",
];

/// 갤럭시 한 대의 기본 줄(재고, 출고처 다산). `over`로 칸을 바꿔요.
fn row(number: &str, over: &[(&str, &str)]) -> Vec<String> {
    HEAD.iter()
        .map(|h| {
            if let Some((_, v)) = over.iter().find(|(k, _)| k == h) {
                return v.to_string();
            }
            match *h {
                "입고일" => "2026-12-01",
                "현황" => "출고",
                "일련번호" => number,
                "종류" => "휴대폰",
                "모델명" => "SM-X100N_256G",
                "색상" => "블랙",
                "상태" => "정상",
                "결제" => "여신",
                "입고가" => "1000000",
                "입고처" => "시험거래처",
                "통신사" => "SKT",
                "통신망" => "SKT",
                "출고처" => "다산",
                "출고일" => "2026-12-02",
                _ => "",
            }
            .to_string()
        })
        .collect()
}

/// 1번 줄 제목, 2번 줄 머리글, 3번 줄부터 폰(받은 파일 꼴).
fn sheet(rows: Vec<Vec<String>>) -> Sheet {
    let mut all = vec![
        (1, vec!["재고(입출고) 목록".to_string()]),
        (2, HEAD.iter().map(|h| h.to_string()).collect()),
    ];
    for (i, r) in rows.into_iter().enumerate() {
        all.push((3 + i as u32, r));
    }
    Sheet {
        tab: "재고(입출고)".to_string(),
        rows: all,
    }
}

fn carriers() -> Vec<String> {
    ["SKT", "KT", "LG U+", "자급제"]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

fn choices(v: serde_json::Value) -> Choices {
    Choices::from_json(&v).unwrap_or_else(|e| panic!("고르기: {}", e.code))
}

fn run(ts: &TestServer, s: &Sheet, c: &Choices) -> Result<Plan, ApiError> {
    ts.read(|conn| plan::plan(conn, &carriers(), s, c))
}

fn ok(ts: &TestServer, s: &Sheet, c: &Choices) -> Plan {
    run(ts, s, c).unwrap_or_else(|e| panic!("판단: {} {:?}", e.code, e.extra))
}

fn no_choice() -> Choices {
    choices(json!({}))
}

#[test]
fn shapes_of_numbers_models() {
    assert_eq!(brand_of_number("0000101"), Some("samsung"));
    assert_eq!(brand_of_number("K7QX2MPL4D"), Some("apple"));
    assert_eq!(brand_of_number("ABCDEFGHIJ"), None, "숫자 없는 10자");
    assert_eq!(
        brand_of_number("S0123456789AB"),
        None,
        "옛 아이폰 12자는 받지 않아요"
    );
    assert_eq!(brand_of_number("000010"), None);
    assert_eq!(capacity_of("SM-X100N_256G").as_deref(), Some("256GB"));
    assert_eq!(capacity_of("SM-X100N_1T").as_deref(), Some("1TB"));
    assert_eq!(
        capacity_of("XX18-256 (예시폰 18 256G)").as_deref(),
        Some("256GB")
    );
    assert_eq!(capacity_of("XX18-128-KR").as_deref(), Some("128GB"));
    assert_eq!(capacity_of("XX18-512").as_deref(), Some("512GB"));
    assert_eq!(capacity_of("AA-A999A"), None);
    assert_eq!(
        capacity_of("XX18-7"),
        None,
        "한 자리 숫자는 용량이 아니에요"
    );
    assert_eq!(
        pet_name_of("XX18-256 (예시폰 18 256G)").as_deref(),
        Some("예시폰 18 256G")
    );
    assert_eq!(pet_name_of("SM-X100N_256G"), None);
    assert_eq!(pet_name_of("XX18 ()"), None);
}

#[test]
fn header_missing_is_pk_file() {
    let ts = TestServer::start();
    let mut s = sheet(vec![row("0000101", &[])]);
    s.rows[1].1.retain(|h| h != "입고가");
    let e = run(&ts, &s, &no_choice()).expect_err("머리글 없음");
    assert_eq!((e.status, e.code), (400, "pk_file"));
    assert_eq!(e.extra["reason"], "missing");
    assert_eq!(e.extra["missing"], json!(["입고가"]));

    let none = Sheet {
        tab: "x".into(),
        rows: vec![(1, vec!["아무거나".into()])],
    };
    let e = run(&ts, &none, &no_choice()).expect_err("머리글 줄 없음");
    assert_eq!(e.code, "pk_file");
    assert_eq!(e.extra["reason"], "missing");
    assert!(e.extra["missing"].as_array().unwrap().len() >= 2);
}

#[test]
fn header_found_by_name_in_first_five_rows() {
    let ts = TestServer::start();
    // 칸 차례가 달라도, 머리글 앞뒤 빈칸이 있어도 이름으로 찾아요.
    let mut s = sheet(vec![row("0000101", &[])]);
    s.rows[1].1.reverse();
    s.rows[2].1.reverse();
    s.rows[1].1[0] = format!(" {} ", s.rows[1].1[0]);
    let p = ok(&ts, &s, &no_choice());
    assert_eq!(p.add.len(), 1);
    assert_eq!(p.rows, 1);
    // 머리글이 6번 줄이면 못 찾아요.
    let mut late = sheet(vec![row("0000101", &[])]);
    for i in 0..4 {
        late.rows.insert(1, (2 + i, vec!["빈 제목".into()]));
    }
    for (i, r) in late.rows.iter_mut().enumerate() {
        r.0 = i as u32 + 1;
    }
    assert_eq!(late.rows[5].1[0], "입고일");
    let e = run(&ts, &late, &no_choice()).expect_err("6번 줄 머리글");
    assert_eq!(e.extra["reason"], "missing");
}

#[test]
fn too_many_rows() {
    let ts = TestServer::start();
    let rows: Vec<Vec<String>> = (0..5001)
        .map(|i| row(&format!("{:07}", 1_000_000 + i), &[]))
        .collect();
    let e = run(&ts, &sheet(rows), &no_choice()).expect_err("5,001줄");
    assert_eq!((e.status, e.code), (400, "pk_file"));
    assert_eq!(e.extra["reason"], "too_many");
    // 일련번호가 빈 줄은 줄로 치지 않아요.
    let mut rows: Vec<Vec<String>> = (0..5000)
        .map(|i| row(&format!("{:07}", 1_000_000 + i), &[]))
        .collect();
    rows.push(row("", &[]));
    assert!(run(&ts, &sheet(rows), &no_choice()).is_ok());
}

#[test]
fn each_skip_reason() {
    let ts = TestServer::start();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000201", None)],
        "2026-11-01",
    );
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000301", None)],
        "2026-11-01",
    );
    seed::mark_out(&ts, "0000301", "sale", true);
    seed::batch(
        &ts,
        "창동",
        "rejected",
        &[("samsung", "0000401", None)],
        "2026-11-01",
    );
    let rows = vec![
        row("0000101", &[]),                                           // 3 들어감
        row("0000102", &[("판매일", "2026-12-05")]),                   // 4 gone
        row("0000103", &[("현황", "반품")]),                           // 5 status
        row("ABCDEFGHIJ", &[]),                                        // 6 bad_number
        row("0000105", &[("입고가", "-5")]),                           // 7 bad_row 입고가
        row("0000106", &[("입고일", "어제")]),                         // 8 bad_row 입고일
        row("0000107", &[("색상", " ")]),                              // 9 bad_row 색상
        row("0000101", &[]),                                           // 10 dup_in_file
        row("0000201", &[]),                                           // 11 live
        row("0000301", &[]),                                           // 12 known_out
        row("0000109", &[("출고처", "모르는매장")]),                   // 13 no_place
        row("0000401", &[]), // 14 반려된 옛 줄은 막지 않아요
        row("0000110", &[("반품일", "2026-12-03"), ("현황", "반품")]), // 15 gone이 먼저
    ];
    let p = ok(
        &ts,
        &sheet(rows),
        &choices(json!({"stores": {"모르는매장": null}})),
    );
    assert_eq!(p.rows, 13);
    let numbers: Vec<&str> = p.add.iter().map(|u| u.number.as_str()).collect();
    assert_eq!(numbers, ["0000101", "0000401"]);
    let want = [
        ("gone", 2),
        ("status", 1),
        ("bad_number", 1),
        ("bad_row", 3),
        ("dup_in_file", 1),
        ("live", 1),
        ("known_out", 1),
        ("no_place", 1),
    ];
    for (k, n) in want {
        assert_eq!(p.skipped[k], n, "{k}");
    }
    let bad = p.preview_json()["bad_rows"].clone();
    assert_eq!(
        bad,
        json!([
            {"row": 6, "reason": "bad_number"},
            {"row": 7, "reason": "bad_row", "field": "입고가"},
            {"row": 8, "reason": "bad_row", "field": "입고일"},
            {"row": 9, "reason": "bad_row", "field": "색상"},
        ])
    );
    assert!(p.ready);
}

#[test]
fn bad_rows_list_stops_at_fifty() {
    let ts = TestServer::start();
    let rows: Vec<Vec<String>> = (0..60).map(|_| row("BAD", &[])).collect();
    let p = ok(&ts, &sheet(rows), &no_choice());
    assert_eq!(p.skipped["bad_number"], 60);
    assert_eq!(p.preview_json()["bad_rows"].as_array().unwrap().len(), 50);
}

#[test]
fn places_from_alias_name_or_choice() {
    let ts = TestServer::start();
    let dasan = seed::place_id(&ts, "다산");
    let main = seed::place_id(&ts, "본점");
    let chang = seed::place_id(&ts, "창동");
    let rows = vec![
        row("0000101", &[("출고처", " 다산 ")]),   // 매장 짝
        row("0000102", &[("출고처", "본점")]),     // 위치 이름
        row("0000103", &[("출고처", "새매장")]),   // 모름
        row("0000104", &[("출고처", "새매장")]),   // 모름
        row("0000105", &[("출고처", "고객분출")]), // 손님에게 나감
        row("0000106", &[("출고처", ""), ("현황", "입고")]), // 출고처 없음
    ];
    let s = sheet(rows);
    let p = ok(&ts, &s, &no_choice());
    assert!(!p.ready);
    assert!(p.need_home);
    let v = p.preview_json();
    assert_eq!(
        v["stores_unknown"],
        json!([{"store": "고객분출", "count": 1}, {"store": "새매장", "count": 2}])
    );
    assert_eq!(v["ready"], false);

    let c = choices(json!({"stores": {"새매장": chang, "고객분출": dasan}, "home": main}));
    let p = ok(&ts, &s, &c);
    assert!(p.ready);
    let at: Vec<(&str, Option<i64>, bool)> = p
        .add
        .iter()
        .map(|u| (u.number.as_str(), u.place, u.customer_out))
        .collect();
    assert_eq!(
        at,
        [
            ("0000101", Some(dasan), false),
            ("0000102", Some(main), false),
            ("0000103", Some(chang), false),
            ("0000104", Some(chang), false),
            ("0000105", Some(dasan), true),
            ("0000106", Some(main), false),
        ]
    );
    let by_place = p.preview_json()["by_place"].clone();
    assert!(by_place
        .as_array()
        .unwrap()
        .contains(&json!({"place_id": chang, "name": "창동", "count": 2})));

    // 없는 위치 · 쓰지 않는 위치 · 모르는 이름은 400 choices예요.
    for bad in [
        json!({"stores": {"새매장": 999}}),
        json!({"stores": {"없는이름": chang}}),
        json!({"home": 999}),
        json!({"stores": {"새매장": "창동"}}),
    ] {
        let c = Choices::from_json(&bad).and_then(|c| run(&ts, &s, &c));
        assert_eq!(c.err().map(|e| e.code), Some("choices"), "{bad}");
    }
    ts.write(|tx| tx.execute("UPDATE places SET active = 0 WHERE place_id = ?1", [chang]))
        .unwrap();
    let e = run(&ts, &s, &c).expect_err("쓰지 않는 위치");
    assert_eq!(e.code, "choices");
}

#[test]
fn values_mapped() {
    let ts = TestServer::start();
    let long = "가".repeat(250);
    let rows = vec![
        row(
            "0000101",
            &[
                ("통신사", "LGT"),
                ("모델명", " XX18-256 (예시폰 18 256G) "),
                ("색상", "실버"),
                ("입고처", "새거래처"),
                ("결제", "현금"),
                ("상태", "불량"),
                ("비고", &long),
                ("입고일", "45992"),
                ("종류", ""),
            ],
        ),
        row("0000102", &[("통신사", "XYZ"), ("입고처", "")]),
        row(
            "0000103",
            &[("모델명", "SM-X100N_256G"), ("색상", "화이트")],
        ),
    ];
    let p = ok(&ts, &sheet(rows), &no_choice());
    let u = &p.add[0];
    assert_eq!(u.brand, "samsung");
    assert_eq!(u.carrier, "LG U+");
    assert_eq!(u.model_name, "XX18-256 (예시폰 18 256G)");
    assert_eq!(u.kind, "휴대폰");
    assert_eq!(u.colour, "실버");
    assert_eq!(u.supplier.as_deref(), Some("새거래처"));
    assert_eq!(u.payment.as_deref(), Some("현금"));
    assert!(u.defect);
    assert_eq!(u.note.as_ref().map(|n| n.chars().count()), Some(200));
    assert_eq!(u.in_date, "2025-12-01");
    assert_eq!(u.cost, 1_000_000);
    assert_eq!(u.out_date.as_deref(), Some("2026-12-02"));
    assert_eq!(p.add[1].carrier, "unknown");
    assert_eq!(p.add[1].supplier, None);
    assert!(!p.add[1].defect);
    let v = p.preview_json();
    assert_eq!(v["carriers_unknown"], json!(["XYZ"]));
    assert_eq!(v["new_suppliers"], json!(["새거래처"]));
    assert_eq!(
        v["new_model_names"],
        json!([
            {"model_name": "SM-X100N_256G", "kind": "휴대폰", "capacity": "256GB", "pet_name": null},
            {"model_name": "XX18-256 (예시폰 18 256G)", "kind": "휴대폰", "capacity": "256GB",
             "pet_name": "예시폰 18 256G"},
        ])
    );
    // (SM-X100N_256G, 블랙) · (SM-X100N_256G, 화이트) · (XX18…, 실버)
    assert_eq!(v["new_colours"], 3);
}

#[test]
fn existing_models_and_suppliers_are_not_new() {
    let ts = TestServer::start();
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO model_names(model_name, capacity) VALUES ('SM-X100N_256G', '256GB')",
            [],
        )?;
        tx.execute(
            "INSERT INTO models(model_name_id, colour)
             SELECT model_name_id, '블랙' FROM model_names WHERE model_name = 'SM-X100N_256G'",
            [],
        )
    })
    .unwrap();
    let p = ok(&ts, &sheet(vec![row("0000101", &[])]), &no_choice());
    let v = p.preview_json();
    assert_eq!(v["new_model_names"], json!([]));
    assert_eq!(v["new_colours"], 0);
    assert_eq!(v["new_suppliers"], json!([]));
}

#[test]
fn groups_split_by_key_and_size() {
    let ts = TestServer::start();
    let mut rows: Vec<Vec<String>> = (0..501)
        .map(|i| row(&format!("{:07}", 1_000_000 + i), &[]))
        .collect();
    rows.push(row("0000002", &[("입고일", "2026-12-02")]));
    rows.push(row("0000003", &[("결제", "현금")]));
    rows.push(row("0000004", &[("입고처", "다른거래처")]));
    rows.push(row("0000005", &[("출고처", "창동")]));
    let p = ok(&ts, &sheet(rows), &no_choice());
    let sizes: Vec<usize> = p.groups.iter().map(|g| g.units.len()).collect();
    assert_eq!(sizes, [500, 1, 1, 1, 1, 1]);
    assert_eq!(p.preview_json()["batches"], 6);
    assert_eq!(p.preview_json()["add"], 505);
}

#[test]
fn plan_hash_follows_content_and_choices() {
    let ts = TestServer::start();
    let chang = seed::place_id(&ts, "창동");
    let dasan = seed::place_id(&ts, "다산");
    let s = sheet(vec![
        row("0000101", &[]),
        row("0000102", &[("출고처", "새매장")]),
    ]);
    let a = ok(&ts, &s, &choices(json!({"stores": {"새매장": chang}})));
    let b = ok(&ts, &s, &choices(json!({"stores": {"새매장": chang}})));
    assert_eq!(a.hash, b.hash);
    assert_eq!(a.hash.len(), 64);
    let c = ok(&ts, &s, &choices(json!({"stores": {"새매장": dasan}})));
    assert_ne!(a.hash, c.hash, "고르기가 바뀌면 달라요");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000101", None)],
        "2026-11-01",
    );
    let d = ok(&ts, &s, &choices(json!({"stores": {"새매장": chang}})));
    assert_ne!(a.hash, d.hash, "서버 쪽이 바뀌면 달라요");
    assert_eq!(d.add.len(), 1);
}

#[test]
fn read_file_from_bytes() {
    // 엑셀이 만든 파일 꼴(xlsx 쓰기로 만든 것)과 탭 고르기.
    let head: Vec<&str> = HEAD.to_vec();
    let body: Vec<Vec<Cell>> = vec![row("0000101", &[("입고가", "1000000")])
        .into_iter()
        .map(Cell::Text)
        .collect()];
    let bytes = xlsx::write_sheet("재고(입출고)", &head, &body);
    let s = plan::read_file(&bytes).expect("읽기");
    assert_eq!(s.tab, "재고(입출고)");
    let ts = TestServer::start();
    assert_eq!(ok(&ts, &s, &no_choice()).add.len(), 1);

    let e = plan::read_file(b"not a zip").expect_err("xlsx 아님");
    assert_eq!((e.status, e.code), (400, "pk_file"));
    assert_eq!(e.extra["reason"], "not_xlsx");
}
