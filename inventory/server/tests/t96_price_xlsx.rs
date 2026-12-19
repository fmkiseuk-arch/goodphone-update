//! 판매 ④ 계획 A Task 1: 단가표는 이름이 정확히 같은 탭만 풀어요(설계 3장). 다른 탭(판가표 흉내)은
//! 압축도 풀지 않고, 이름이 조금 다른 탭은 첫 탭으로 바꿔 읽지 않아요. 값은 모두 지어낸 값이에요.

use goodphone_server::xlsx::{read_sheet, read_tabs, write_book, Cell};

fn t(s: &str) -> Cell {
    Cell::Text(s.to_string())
}

fn mimic() -> Vec<(u32, Vec<Cell>)> {
    vec![(1, vec![t("흉내 칸"), Cell::Num(9191)])]
}

fn seoul() -> Vec<(u32, Vec<Cell>)> {
    vec![
        (2, vec![Cell::Empty, t("SK")]),
        (
            3,
            vec![
                t("가상폰 A"),
                Cell::Real("-0.5".into()),
                Cell::Err("#N/A".into()),
            ],
        ),
    ]
}

fn chung() -> Vec<(u32, Vec<Cell>)> {
    vec![(5, vec![t("가상폰 B"), Cell::Num(12)])]
}

#[test]
fn read_tabs_reads_only_named_tabs() {
    let bytes = write_book(&[
        ("흉내 판가표", mimic()),
        ("시세표 서울", seoul()),
        ("시세표 충청", chung()),
    ]);
    let got = read_tabs(&bytes, &["시세표 서울", "시세표 충청"]).unwrap();
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].tab, "시세표 서울");
    assert_eq!(got[1].tab, "시세표 충청");
    assert_eq!(
        got[1].rows,
        vec![(5, vec!["가상폰 B".to_string(), "12".to_string()])]
    );
    let all = format!("{got:?}");
    assert!(!all.contains("9191"), "다른 탭 값이 들어왔어요");
    assert!(!all.contains("흉내"), "다른 탭 글이 들어왔어요");
}

#[test]
fn read_tabs_keeps_asked_order() {
    let bytes = write_book(&[("시세표 충청", chung()), ("시세표 서울", seoul())]);
    let got = read_tabs(&bytes, &["시세표 서울", "시세표 충청"]).unwrap();
    let names: Vec<&str> = got.iter().map(|s| s.tab.as_str()).collect();
    assert_eq!(names, vec!["시세표 서울", "시세표 충청"]);
}

#[test]
fn read_tabs_missing_name_skips() {
    let bytes = write_book(&[("시세표서울", seoul()), ("기타", mimic())]);
    let got = read_tabs(&bytes, &["시세표 서울", "시세표 충청"]).unwrap();
    assert!(got.is_empty(), "이름이 다른 탭을 읽었어요: {got:?}");
    let one = read_tabs(&bytes, &["시세표 서울 (2)"]).unwrap();
    assert!(one.is_empty());
}

#[test]
fn read_tabs_real_and_error_cells() {
    let bytes = write_book(&[("시세표 서울", seoul())]);
    let got = read_tabs(&bytes, &["시세표 서울"]).unwrap();
    assert_eq!(
        got[0].rows,
        vec![
            (2, vec![String::new(), "SK".to_string()]),
            (
                3,
                vec![
                    "가상폰 A".to_string(),
                    "-0.5".to_string(),
                    "#N/A".to_string()
                ]
            ),
        ]
    );
}

/// 흉내 탭(sheet1) 부분의 압축 자료를 망가뜨려도, 그 탭을 풀지 않으니 두 탭은 읽혀요.
#[test]
fn read_tabs_other_tab_not_inflated() {
    let mut bytes = write_book(&[("흉내 판가표", mimic()), ("시세표 서울", seoul())]);
    let name = b"xl/worksheets/sheet1.xml";
    let at = bytes
        .windows(name.len())
        .position(|w| w == name)
        .expect("첫 부분 머리");
    // 첫 나옴은 부분 머리(로컬 헤더)예요. 이름 바로 뒤가 압축 자료예요(덧붙임 없음).
    for b in &mut bytes[at + name.len()..at + name.len() + 6] {
        *b ^= 0xA5;
    }
    assert!(
        read_sheet(&bytes, "흉내 판가표").is_err(),
        "망가뜨린 탭이 읽혔어요"
    );
    let got = read_tabs(&bytes, &["시세표 서울"]).unwrap();
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].tab, "시세표 서울");
}

#[test]
fn write_book_first_tab_is_read_sheet_default() {
    let bytes = write_book(&[("시세표 서울", seoul()), ("시세표 충청", chung())]);
    let s = read_sheet(&bytes, "없는 이름").unwrap();
    assert_eq!(s.tab, "시세표 서울");
}
