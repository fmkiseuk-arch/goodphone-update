//! 판매 ④ 계획 A Task 2: 시세표 기존채널용 첫 표 읽기(설계 5-2 규칙 1~13). 지어낸 엑셀만 써요.

use goodphone_server::price::data::{Addon, Region, Skip, Val};
use goodphone_server::price::fixture::{price_book, price_chung, price_seoul};
use goodphone_server::price::parse::{
    fee_of, parse_book, parse_region, read_val, ParseError, ValRead,
};
use goodphone_server::xlsx::{write_book, BookRows, Cell, Sheet};
use std::collections::BTreeMap;

fn won(v: i64) -> ValRead {
    ValRead::Val(Val::Won(v))
}

fn region(tab: &str, rows: BookRows) -> Region {
    let bytes = write_book(&[(tab, rows)]);
    let book = parse_book(&bytes).unwrap();
    book.regions.values().next().unwrap().clone()
}

fn cells(pairs: &[(&str, &[(&str, Val)])]) -> BTreeMap<String, BTreeMap<String, Val>> {
    pairs
        .iter()
        .map(|(car, kv)| {
            (
                car.to_string(),
                kv.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
            )
        })
        .collect()
}

fn names(all: &str) -> BTreeMap<String, String> {
    ["SK", "KT", "LG"]
        .iter()
        .map(|c| (c.to_string(), all.to_string()))
        .collect()
}

fn whys(r: &Region) -> Vec<(u32, String)> {
    r.skipped.iter().map(|s| (s.row, s.why.clone())).collect()
}

#[test]
fn values_read_rule7() {
    assert_eq!(read_val("-7"), won(-70_000));
    assert_eq!(read_val("0.5"), won(5_000));
    assert_eq!(read_val(" 12 "), won(120_000));
    assert_eq!(read_val("34만"), won(340_000));
    assert_eq!(read_val("7만원"), won(70_000));
    assert_eq!(read_val("7 만 원"), won(70_000));
    assert_eq!(read_val("0원 ( 공짜 )"), won(0));
    assert_eq!(read_val("재고없음"), ValRead::Val(Val::Out));
    assert_eq!(read_val("문의필수"), ValRead::Val(Val::Ask));
    assert_eq!(read_val("#N/A"), ValRead::Bad);
    assert_eq!(read_val("가상"), ValRead::Bad);
    assert_eq!(read_val("69,000"), ValRead::Bad);
    assert_eq!(read_val(""), ValRead::Empty);
    assert_eq!(read_val("   "), ValRead::Empty);
    // 만원 100000 = 10억 원: 금액 한도를 넘어요.
    assert_eq!(read_val("100000"), ValRead::Bad);
}

#[test]
fn fee_from_cond() {
    assert_eq!(fee_of("가상요금제 (109,000)"), Some(109_000));
    assert_eq!(fee_of("가상요금제L(115,000원)"), Some(115_000));
    assert_eq!(fee_of("SK/가상키즈 (14,850)"), Some(14_850));
    assert_eq!(fee_of("가상 (69000원)"), Some(69_000));
    assert_eq!(fee_of("번이(120)"), None);
    assert_eq!(fee_of("가상요금제"), None);
    assert_eq!(fee_of("KT(부가 0/DC X)"), None);
}

#[test]
fn seoul_blocks_rows_and_names() {
    let r = region("시세표 서울", price_seoul());
    assert_eq!(r.tab, "시세표 서울");
    let heads: Vec<u32> = r.blocks.iter().map(|b| b.head).collect();
    assert_eq!(heads, vec![5, 15, 20, 27]);
    let b0 = &r.blocks[0];
    let rows: Vec<u32> = b0.rows.iter().map(|x| x.row).collect();
    assert_eq!(rows, vec![6, 8, 10]);
    assert_eq!(b0.cond["SK"], "가상요금제 (109,000)");
    assert_eq!(b0.fee["SK"], Some(109_000));
    assert_eq!(b0.fee["KT"], Some(110_000));
    assert_eq!(b0.fee["LG"], Some(115_000));
    assert!(b0.note.is_empty());
    let a = &b0.rows[0];
    assert_eq!(a.names, names("가상폰 A"));
    assert_eq!(
        a.cells,
        cells(&[
            (
                "SK",
                &[("mnp", Val::Won(-70_000)), ("chg", Val::Won(30_000))]
            ),
            ("KT", &[("mnp", Val::Won(5_000)), ("chg", Val::Out)]),
            ("LG", &[("mnp", Val::Ask), ("chg", Val::Won(120_000))]),
        ])
    );
    // 워치 줄: 통신사 이름 칸이 비어 있으면 표 이름 칸을 써요.
    let w = &b0.rows[2];
    assert_eq!(w.names, names("가상워치 40MM"));
    assert_eq!(
        w.cells,
        cells(&[
            ("SK", &[("mnp", Val::Won(340_000))]),
            ("KT", &[("mnp", Val::Won(100_000))]),
            ("LG", &[("mnp", Val::Won(0))]),
        ])
    );
    let b1 = &r.blocks[1];
    let rows: Vec<u32> = b1.rows.iter().map(|x| x.row).collect();
    assert_eq!(rows, vec![16, 17]);
    assert_eq!(b1.fee["SK"], None);
    assert_eq!(b1.fee["KT"], Some(69_000));
    assert_eq!(b1.fee["LG"], Some(61_000));
    assert!(b1.cond["KT"].contains("가상요금제 (69,000)"));
    assert!(b1.cond["KT"].contains("가상중가K"));
    assert_eq!(b1.rows[0].cells["LG"].get("chg"), None);
    // 다른 블록의 같은 이름은 그대로 남아요.
    assert_eq!(b1.rows[1].names, names("가상폰 A"));
    let b3 = &r.blocks[3];
    assert_eq!(b3.rows.len(), 1);
    assert_eq!(b3.rows[0].names["SK"], "가상 이동");
    assert_eq!(b3.rows[0].names["KT"], "KT 가상 유심 번호이동");
    assert_eq!(b3.rows[0].cells["LG"]["mnp"], Val::Won(40_000));
}

#[test]
fn seoul_first_copy_only() {
    let r = region("시세표 서울", price_seoul());
    let text = serde_json::to_string(&r).unwrap();
    assert!(!text.contains("8888"), "오른쪽 사본을 읽었어요");
}

#[test]
fn seoul_kids_name_in_price_cell() {
    let r = region("시세표 서울", price_seoul());
    let k = &r.blocks[2];
    assert_eq!(k.fee["SK"], Some(14_850));
    assert_eq!(k.fee["KT"], Some(28_000));
    assert_eq!(k.fee["LG"], Some(29_000));
    let a = &k.rows[0];
    assert_eq!(a.row, 21);
    assert_eq!(a.names["SK"], "가상키즈1");
    assert_eq!(a.names["KT"], "가상키즈2");
    assert_eq!(a.names["LG"], "가상키즈3");
    assert_eq!(
        a.cells,
        cells(&[
            ("SK", &[("new", Val::Won(50_000))]),
            ("KT", &[("new", Val::Won(60_000))]),
            ("LG", &[("new", Val::Won(70_000))]),
        ])
    );
    let b = &k.rows[1];
    assert_eq!(b.names, names("가상폰 K (신규)"));
    assert_eq!(
        b.cells,
        cells(&[
            ("SK", &[("new", Val::Won(80_000))]),
            ("KT", &[("new", Val::Out)]),
            ("LG", &[("new", Val::Out)]),
        ])
    );
}

#[test]
fn seoul_skips_reported() {
    let r = region("시세표 서울", price_seoul());
    let w = whys(&r);
    assert!(
        w.contains(&(9, "같은 이름이 위에 또 있어서 위 줄을 써요".into())),
        "{w:?}"
    );
    assert!(
        w.contains(&(11, "같은 이름인데 값이 달라요".into())),
        "{w:?}"
    );
    assert!(
        w.contains(&(12, "같은 이름인데 값이 달라요".into())),
        "{w:?}"
    );
    assert!(w.contains(&(25, "머리 줄이 없어요".into())), "{w:?}");
    assert!(
        w.contains(&(41, "같은 부가서비스가 또 있어요".into())),
        "{w:?}"
    );
    assert!(r.skipped.contains(&Skip {
        row: 16,
        col: Some("J16".into()),
        why: "읽지 못한 칸이에요".into(),
    }));
    assert_eq!(r.skipped.len(), 6, "{w:?}");
    assert_eq!(r.skip_n, 6);
    // 공신폰 줄 아래 `문의 가상`(값이 아님)은 알리지 않아요.
    assert!(!w.iter().any(|(row, _)| *row == 24));
}

#[test]
fn seoul_addons() {
    let r = region("시세표 서울", price_seoul());
    let a = |car: &str, name: &str, add: Option<i64>| Addon {
        car: car.into(),
        name: name.into(),
        add,
    };
    assert_eq!(
        r.addons,
        vec![
            a("SK", "가상부가1", Some(50_000)),
            a("SK", "가상부가2", Some(20_000)),
            a("SK", "가상부가3", None),
            a("KT", "가상부가1", Some(30_000)),
            a("LG", "가상보험", Some(20_000)),
        ]
    );
}

#[test]
fn chung_single_name_col_and_note() {
    let r = region("시세표 충청", price_chung());
    let heads: Vec<u32> = r.blocks.iter().map(|b| b.head).collect();
    assert_eq!(heads, vec![5, 11]);
    let b0 = &r.blocks[0];
    assert_eq!(b0.note["KT"]["mnp"], "(120)");
    assert_eq!(b0.note.len(), 1);
    assert_eq!(b0.fee["LG"], Some(115_000));
    assert_eq!(
        b0.rows.iter().map(|x| x.row).collect::<Vec<_>>(),
        vec![6, 8]
    );
    assert_eq!(b0.rows[0].names, names("가상폰 A"));
    let b1 = &r.blocks[1];
    assert_eq!(b1.fee.keys().collect::<Vec<_>>(), vec!["SK"]);
    assert_eq!(b1.fee["SK"], Some(14_850));
    assert_eq!(b1.rows.len(), 1);
    assert_eq!(
        b1.rows[0].cells,
        cells(&[("SK", &[("mnp", Val::Won(40_000))])])
    );
    let a = |car: &str, name: &str, add: Option<i64>| Addon {
        car: car.into(),
        name: name.into(),
        add,
    };
    assert_eq!(
        r.addons,
        vec![
            a("SK", "가상부가1", Some(50_000)),
            a("SK", "가상부가2", Some(20_000)),
            a("KT", "가상부가1", Some(30_000)),
            a("LG", "가상보험", Some(20_000)),
        ]
    );
    assert!(r.skipped.is_empty(), "{:?}", r.skipped);
}

/// 서울형 작은 표: 통신사마다 이름 칸이 있고 머리는 `번호이동` 하나씩이에요. 가격 줄은 3줄부터(`B`~`G`칸).
fn small(rows: &[[&str; 6]]) -> Region {
    let row = |v: &[&str]| -> Vec<String> {
        std::iter::once("")
            .chain(v.iter().copied())
            .map(str::to_string)
            .collect()
    };
    let mut all = vec![
        (1, row(&["", "SK", "", "KT", "", "LG"])),
        (2, row(&["", "번호이동", "", "번호이동", "", "번호이동"])),
    ];
    all.extend((3..).zip(rows).map(|(r, v)| (r, row(v))));
    parse_region(&Sheet {
        tab: "시세표 서울".into(),
        rows: all,
    })
}

/// 줄마다 `줄 번호 통신사=이름:번호이동 값(만원) …`.
fn lines(r: &Region) -> Vec<String> {
    let rows = r.blocks.iter().flat_map(|b| &b.rows);
    rows.map(|x| {
        let mut s = x.row.to_string();
        for (car, name) in &x.names {
            let Val::Won(w) = x.cells[car]["mnp"] else {
                panic!("숫자가 아니에요")
            };
            s += &format!(" {car}={name}:{}", w / 10_000);
        }
        assert!(x.cells.keys().eq(x.names.keys()), "{x:?}");
        s
    })
    .collect()
}

/// 최종 점검 SRVSALES-5: `★ 기종 이름 ★` 줄에 가격이 있으면 앞뒤 꾸밈 글자만 떼고 읽어요(뒤에 남으면 상담이 그 기종을 찾지
/// 못해요). 가격이 없는 꾸밈 줄은 조용히 건너뛰어요.
#[test]
fn marked_row_with_prices_is_read() {
    let r = small(&[
        ["★ 가상폰 X", "1", "★가상폰 X", "2", "", "3"],
        ["★ 안내 문구", "", "", "", "", ""],
        ["☆▲ ▼가상폰 Y", "4", "", "", "", ""],
        ["★★", "5", "", "", "", ""],
        ["▲ 가상 ▲", "확인중", "", "", "", ""],
        ["★ 가상폰 Z ★", "6", "가상폰 Z▼ ", "7", "", "8"],
    ]);
    assert_eq!(
        lines(&r),
        [
            "3 KT=가상폰 X:2 LG=가상폰 X:3 SK=가상폰 X:1",
            "5 SK=가상폰 Y:4",
            "8 KT=가상폰 Z:7 LG=가상폰 Z:8 SK=가상폰 Z:6"
        ]
    );
    // 꾸밈 글자뿐인데 값이 있는 줄은 읽지 못했다고 알려요. 가격이 없는 꾸밈 줄(4 · 7)은 말이 없어요.
    assert_eq!(whys(&r), [(6, "이름이 없어요".to_string())]);

    // 가격 칸에 이름, 오른쪽 칸에 숫자가 있는 키즈 줄(규칙 13)도 가격이 있는 줄이에요.
    let mut rows = price_seoul();
    let kids = rows.iter_mut().find(|(r, _)| *r == 21).unwrap();
    kids.1[1] = Cell::Text("★ 가상키즈".into());
    kids.1[2] = Cell::Text("★ 가상키즈1".into());
    let r = region("시세표 서울", rows);
    let k = &r.blocks[2].rows[0];
    assert_eq!((k.row, k.names["SK"].as_str()), (21, "가상키즈1"));
    assert_eq!(k.cells["SK"]["new"], Val::Won(50_000));
}

/// 최종 점검 SRVSALES-6: 한 통신사만 이름이 같은 두 줄도 그 통신사 값은 규칙 10이에요. 값이 다르면 둘 다 읽지 않고, 같으면
/// 처음 것만 써요. 다른 통신사 값은 그대로예요.
#[test]
fn same_name_of_one_carrier_is_checked() {
    let (same, diff) = (
        "같은 이름이 위에 또 있어서 위 줄을 써요".to_string(),
        "같은 이름인데 값이 달라요".to_string(),
    );
    let r = small(&[
        ["가상폰 A", "-5", "가상폰 A", "1", "", ""],
        ["가상폰 A", "25", "가상폰 A 사전", "2", "", ""],
    ]);
    assert_eq!(lines(&r), ["3 KT=가상폰 A:1", "4 KT=가상폰 A 사전:2"]);
    assert_eq!(whys(&r), [(3, diff.clone()), (4, diff.clone())]);

    let r = small(&[
        ["가상폰 A", "-5", "가상폰 A", "1", "", ""],
        ["가상폰 A", "-5", "가상폰 A 사전", "2", "", ""],
        // 한 통신사 값만 있는 줄: 남는 통신사가 없으면 줄이 없어요.
        ["가상폰 A", "-5", "", "", "", ""],
    ]);
    assert_eq!(
        lines(&r),
        ["3 KT=가상폰 A:1 SK=가상폰 A:-5", "4 KT=가상폰 A 사전:2"]
    );
    assert_eq!(whys(&r), [(4, same.clone()), (5, same.clone())]);

    // 이름이 모두 같은 두 줄(3 · 4)은 지금처럼 줄째 빼고, 같은 이름이 또 나오면 통신사마다 그 값들과 견줘요.
    let r = small(&[
        ["가상폰 A", "1", "가상폰 A", "3", "", ""],
        ["가상폰 A", "2", "가상폰 A", "3", "", ""],
        ["가상폰 A", "1", "가상폰 B", "4", "", ""],
        ["가상폰 C", "5", "가상폰 A", "3", "", ""],
    ]);
    assert_eq!(
        lines(&r),
        ["5 KT=가상폰 B:4", "6 KT=가상폰 A:3 SK=가상폰 C:5"]
    );
    assert_eq!(
        whys(&r),
        [(3, diff.clone()), (4, diff.clone()), (5, diff.clone())]
    );
}

/// 부가 이름 칸의 줄바꿈(Alt+Enter) · 겹친 빈칸은 한 칸으로 읽어요(마지막 점검 3: 접수 값 검사가 제어 글자를 막아
/// 단가표 칸이 계산하지 못했어요).
#[test]
fn addon_name_spaces_folded() {
    let mut rows = price_chung();
    for (r, cells) in rows.iter_mut() {
        if *r == 17 {
            cells[2] = Cell::Text("가상\n부가2\t 새".into());
        }
    }
    let r = region("시세표 충청", rows);
    assert!(
        r.addons
            .iter()
            .any(|a| a.car == "SK" && a.name == "가상 부가2 새"),
        "{:?}",
        r.addons
    );
    assert!(r
        .addons
        .iter()
        .all(|a| !a.name.chars().any(char::is_control)));
}

/// 최종 점검 SRVSALES-7: 기종 이름 칸도 줄바꿈 · 겹친 빈칸을 한 칸으로 읽어요(기종 맞추기 · 추가 조건 저장이 제어 글자를
/// 막아서, 그대로 두면 그 이름을 적을 수 없었어요). 가격 칸에 적힌 이름(규칙 13)도요.
#[test]
fn device_name_spaces_folded() {
    let mut rows = price_seoul();
    let mut set = |row: u32, col: usize, text: &str| {
        let cells = rows.iter_mut().find(|(r, _)| *r == row).unwrap();
        cells.1[col] = Cell::Text(text.into());
    };
    set(8, 1, "가상폰 X\n256GB");
    set(8, 4, "가상폰 X  256GB");
    set(21, 2, "가상키즈1\r\n새\t색");
    let r = region("시세표 서울", rows);
    let b = &r.blocks[0].rows[1];
    assert_eq!((b.row, b.names["SK"].as_str()), (8, "가상폰 X 256GB"));
    assert_eq!(b.names["KT"], "가상폰 X 256GB");
    let k = &r.blocks[2].rows[0];
    assert_eq!((k.row, k.names["SK"].as_str()), (21, "가상키즈1 새 색"));
    assert_eq!(k.cells["SK"]["new"], Val::Won(50_000));
}

#[test]
fn chung_out_ask_zero_half() {
    let r = region("시세표 충청", price_chung());
    let b0 = &r.blocks[0];
    assert_eq!(
        b0.rows[0].cells,
        cells(&[
            (
                "SK",
                &[("mnp", Val::Won(100_000)), ("chg", Val::Won(110_000))]
            ),
            ("KT", &[("mnp", Val::Won(120_000)), ("chg", Val::Out)]),
            ("LG", &[("mnp", Val::Ask), ("chg", Val::Won(5_000))]),
        ])
    );
    assert_eq!(b0.rows[1].cells["LG"]["mnp"], Val::Won(0));
}

/// 모든 칸을 한 칸씩 오른쪽으로 밀어도 같은 결과(칸 주소만 달라요).
#[test]
fn shifted_one_col_same_result() {
    let shift = |rows: BookRows| -> BookRows {
        rows.into_iter()
            .map(|(r, mut c)| {
                c.insert(0, Cell::Empty);
                (r, c)
            })
            .collect()
    };
    for (tab, rows) in [
        ("시세표 서울", price_seoul()),
        ("시세표 충청", price_chung()),
    ] {
        let a = region(tab, rows.clone());
        let b = region(tab, shift(rows));
        assert_eq!(a.blocks, b.blocks, "{tab}");
        assert_eq!(a.addons, b.addons, "{tab}");
        assert_eq!(whys(&a), whys(&b), "{tab}");
    }
}

#[test]
fn no_tabs_error_and_one_tab_only() {
    let none = write_book(&[("시세표서울", price_seoul()), ("기타", price_chung())]);
    assert_eq!(parse_book(&none), Err(ParseError::NoTabs));
    let one = write_book(&[("시세표 서울", price_seoul())]);
    let book = parse_book(&one).unwrap();
    assert_eq!(book.regions.keys().collect::<Vec<_>>(), vec!["서울"]);
    assert!(matches!(parse_book(b"not a zip"), Err(ParseError::File(_))));
}

#[test]
fn mimic_sale_tab_numbers_absent() {
    let book = parse_book(&price_book(None)).unwrap();
    assert_eq!(
        book.regions.keys().collect::<Vec<_>>(),
        vec!["서울", "충청"]
    );
    let text = serde_json::to_string(&book).unwrap();
    assert!(!text.contains("7777"));
    assert!(!text.contains("8888"));
    assert!(!text.contains("흉내"));
    assert!(!text.contains("마진"));
}

/// 규칙 12: 한 머리 줄에 한 통신사의 같은 유형 칸이 둘이면 둘째는 읽지 않고 알려요.
#[test]
fn same_type_twice_for_one_carrier() {
    let row = |r: u32, v: &[&str]| (r, v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    let sheet = Sheet {
        tab: "시세표 서울".into(),
        rows: vec![
            row(1, &["", "", "SK", "", "KT"]),
            row(2, &["", "", "번이", "기변", "번이", "번이(120)"]),
            row(3, &["", "가상폰 A", "1", "2", "3", "4"]),
        ],
    };
    let r = parse_region(&sheet);
    assert_eq!(r.blocks.len(), 1);
    assert_eq!(
        r.blocks[0].rows[0].cells,
        cells(&[
            (
                "SK",
                &[("mnp", Val::Won(10_000)), ("chg", Val::Won(20_000))]
            ),
            ("KT", &[("mnp", Val::Won(30_000))]),
        ])
    );
    assert!(r.blocks[0].note.is_empty());
    assert_eq!(
        r.skipped,
        vec![Skip {
            row: 2,
            col: Some("F2".into()),
            why: "같은 통신사에 같은 칸이 또 있어요".into(),
        }]
    );
}

#[test]
fn no_header_row() {
    let sheet = Sheet {
        tab: "시세표 충청".into(),
        rows: vec![(1, vec!["가상".to_string(), "SK".to_string()])],
    };
    let r = parse_region(&sheet);
    assert!(r.blocks.is_empty());
    assert_eq!(
        r.skipped,
        vec![Skip {
            row: 0,
            col: None,
            why: "머리 줄을 찾지 못했어요".into(),
        }]
    );
}

/// 조건 줄의 칸 하나가 `LG …`로 시작해도 통신사 줄로 잘못 고르지 않아요(통신사가 가장 많은 줄이 통신사 줄).
#[test]
fn cond_cell_starting_with_carrier_is_not_carrier_row() {
    let row = |r: u32, v: &[&str]| (r, v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    let sheet = Sheet {
        tab: "시세표 충청".into(),
        rows: vec![
            row(1, &["", "가상중가", "SK", "", "KT", "", "LG"]),
            row(
                2,
                &[
                    "",
                    "",
                    "가상 요금문의",
                    "",
                    "가상요금제 (69,000원)",
                    "",
                    "LG 가상플랜",
                ],
            ),
            row(3, &["", "", "번이", "기변", "번이", "기변", "번이", "기변"]),
            row(4, &["", "가상폰 A", "1", "2", "3", "4", "5", "6"]),
        ],
    };
    let r = parse_region(&sheet);
    assert_eq!(r.skipped, vec![]);
    assert_eq!(r.blocks.len(), 1);
    let b = &r.blocks[0];
    assert_eq!(
        b.rows[0].cells,
        cells(&[
            (
                "SK",
                &[("mnp", Val::Won(10_000)), ("chg", Val::Won(20_000))]
            ),
            (
                "KT",
                &[("mnp", Val::Won(30_000)), ("chg", Val::Won(40_000))]
            ),
            (
                "LG",
                &[("mnp", Val::Won(50_000)), ("chg", Val::Won(60_000))]
            ),
        ])
    );
    assert_eq!(b.fee["KT"], Some(69_000));
    assert_eq!(b.fee["SK"], None);
    assert_eq!(b.fee["LG"], None);
    assert!(b.cond["LG"].contains("LG 가상플랜"));
    assert!(b.cond["SK"].contains("가상 요금문의"));
}

#[test]
fn sejong_tab_is_its_own_region() {
    let bytes = price_book(Some(("시세표 세종", price_chung())));
    let book = parse_book(&bytes).unwrap();
    assert_eq!(
        book.regions.keys().collect::<Vec<_>>(),
        vec!["서울", "세종", "충청"]
    );
    assert_eq!(book.regions["세종"].blocks, book.regions["충청"].blocks);
}
