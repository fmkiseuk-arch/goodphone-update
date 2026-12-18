//! 판매 ② 계획 A Task 5: 입구 기능 부르기(`ledger_set`·`ledger_add`·`ledger_lists`·`vault_put`·`vault_get`)와
//! 가짜 장부(약속 4장). 장부 머리글·값은 모두 지어낸 것이에요.

use goodphone_server::door::{DoorErr, LedgerAdded};
use goodphone_server::slip::row::{Cell, COLS, MUST};
use goodphone_server::testkit::TestServer;
use serde_json::{json, Value};

/// 지어낸 머리글(2번째 칸이 줄 번호 칸이에요). '현금가'는 시험에서 식 칸으로 써요.
const HEADS: [&str; 10] = [
    "순번",
    "줄",
    "통신사",
    "대리인/대표",
    "고객명",
    "일련번호",
    "매장",
    "판매일자",
    "출고가(원)",
    "현금가",
];
const BOOK: &str = "TESTBOOK_0123456789abcdefghij";
const PIN: &str = "482913";
const RID: &str = "0a1b2c3d";

fn row(extra: &[(&str, Cell)]) -> Vec<(String, Cell)> {
    let mut r = vec![
        ("통신사".to_string(), Cell::Text("SK".into())),
        ("고객명".to_string(), Cell::Text("=홍시험".into())),
        ("일련번호".to_string(), Cell::Text("1234567".into())),
        ("매장".to_string(), Cell::Text("창동점".into())),
        ("판매일자".to_string(), Cell::Date("2026-12-18".into())),
        ("출고가".to_string(), Cell::Int(1_155_000)),
    ];
    r.extend(extra.iter().map(|(k, v)| (k.to_string(), v.clone())));
    r
}

fn server() -> TestServer {
    let ts = TestServer::start();
    ts.door.set_admin_pin(PIN);
    ts
}

fn code(e: DoorErr) -> String {
    match e {
        DoorErr::Refused { code, .. } => code,
        other => panic!("거절이 아니에요: {other:?}"),
    }
}

#[test]
fn ledger_add_writes_one_row() {
    let ts = server();
    ts.door.set_ledger(&HEADS, &[]);
    let got = ts
        .run(ts.state.door.ledger_add(RID, &row(&[])))
        .expect("넣기");
    assert_eq!(
        got,
        LedgerAdded {
            row: 2,
            missing: vec![],
            already: false
        }
    );
    let rows = ts.door.ledger_rows();
    assert_eq!(rows.len(), 1);
    let r = &rows[0];
    assert_eq!(r["줄"], json!(RID));
    // 입구는 `=`로 시작하는 글 앞에 `'`를 붙여요(가짜도 같게).
    assert_eq!(r["고객명"], json!("'=홍시험"));
    assert_eq!(r["판매일자"], json!({"date": "2026-12-18"}));
    // 괄호 안 글은 견주지 않아요.
    assert_eq!(r["출고가(원)"], json!(1_155_000));
    // 봉투의 row는 이름 → 값(약속 0-1의 세 모양).
    let seen = ts.door.seen();
    let add = seen.iter().rev().find(|s| s.op == "ledger_add").unwrap();
    assert_eq!(add.fields["rid"], json!(RID));
    assert_eq!(add.fields["row"]["판매일자"], json!({"date": "2026-12-18"}));
    assert_eq!(add.fields["row"]["출고가"], json!(1_155_000));
    assert!(add.epoch.is_some());
    // 두 번째 줄은 3번 줄이에요.
    let got2 = ts
        .run(ts.state.door.ledger_add("0a1b2c3e", &row(&[])))
        .unwrap();
    assert_eq!(got2.row, 3);
    assert_eq!(ts.door.ledger_rows().len(), 2);
}

#[test]
fn same_rid_is_already() {
    let ts = server();
    ts.door.set_ledger(&HEADS, &[]);
    ts.run(ts.state.door.ledger_add(RID, &row(&[]))).unwrap();
    let again = ts.run(ts.state.door.ledger_add(RID, &row(&[]))).unwrap();
    assert_eq!(
        again,
        LedgerAdded {
            row: 2,
            missing: vec![],
            already: true
        }
    );
    assert_eq!(ts.door.ledger_rows().len(), 1);
}

#[test]
fn unknown_names_are_missing() {
    let ts = server();
    ts.door.set_ledger(&HEADS, &["현금가"]);
    let got = ts
        .run(ts.state.door.ledger_add(
            RID,
            &row(&[
                ("없는칸", Cell::Text("가".into())),
                ("현금가", Cell::Int(0)),
                ("대리인", Cell::Text("홍부모".into())),
            ]),
        ))
        .unwrap();
    assert_eq!(got.missing, vec!["없는칸".to_string()]);
    let r = &ts.door.ledger_rows()[0];
    // 식 칸은 건드리지 않고, '대리인'은 '대리인/대표'와 같은 칸이에요.
    assert!(!r.contains_key("현금가"));
    assert_eq!(r["대리인/대표"], json!("홍부모"));
    // 꼭 칸이 머리글에 없으면 ledger_shape
    let ts2 = server();
    ts2.door
        .set_ledger(&["순번", "줄", "통신사", "고객명"], &[]);
    let e = ts2
        .run(ts2.state.door.ledger_add(RID, &row(&[])))
        .unwrap_err();
    assert_eq!(code(e), "ledger_shape");
    assert!(ts2.door.ledger_rows().is_empty());
}

#[test]
fn unset_is_refused() {
    let ts = server();
    let e = ts
        .run(ts.state.door.ledger_add(RID, &row(&[])))
        .unwrap_err();
    assert_eq!(code(e), "ledger_unset");
    ts.door.set_ledger(&HEADS, &[]);
    ts.door.ledger_unset();
    let e = ts
        .run(ts.state.door.ledger_add(RID, &row(&[])))
        .unwrap_err();
    assert_eq!(code(e), "ledger_unset");
    let e = ts.run(ts.state.door.ledger_lists()).unwrap_err();
    assert_eq!(code(e), "ledger_unset");
    // 정해 둔 거절
    ts.door.set_ledger(&HEADS, &[]);
    ts.door.ledger_fail("ledger_busy", 1);
    let e = ts
        .run(ts.state.door.ledger_add(RID, &row(&[])))
        .unwrap_err();
    assert_eq!(code(e), "ledger_busy");
    assert!(ts.run(ts.state.door.ledger_add(RID, &row(&[]))).is_ok());
}

#[test]
fn ledger_set_needs_admin_pin() {
    let ts = server();
    ts.door.set_ledger(&HEADS, &[]);
    ts.door.ledger_unset();
    let e = ts
        .run(ts.state.door.ledger_set("000000", BOOK, "굳폰"))
        .unwrap_err();
    assert_eq!(code(e), "bad_admin_pin");
    let set = ts
        .run(ts.state.door.ledger_set(PIN, BOOK, "굳폰"))
        .expect("연결");
    assert_eq!(set.cols, HEADS.len() as i64);
    assert!(!set.title.is_empty());
    // 꼭 칸이 아닌 이름 가운데 머리글에 없는 것
    assert!(set.missing.contains(&"전화번호".to_string()));
    assert!(!set.missing.contains(&"대리인".to_string()));
    for m in MUST {
        assert!(!set.missing.contains(&m.to_string()));
    }
    assert!(set.missing.iter().all(|m| COLS.contains(&m.as_str())));
    // 연결 뒤 넣기 됨
    assert!(ts.run(ts.state.door.ledger_add(RID, &row(&[]))).is_ok());
    // 비밀번호는 기록에 가려요
    let seen = ts.door.seen();
    let s = seen.iter().rev().find(|s| s.op == "ledger_set").unwrap();
    assert_eq!(s.fields["admin_pin"], json!("<hidden>"));
    assert_eq!(s.fields["book"], json!(BOOK));
    // 장부가 없으면 ledger_access, 꼭 칸이 없으면 ledger_shape
    let ts2 = server();
    let e = ts2
        .run(ts2.state.door.ledger_set(PIN, BOOK, "굳폰"))
        .unwrap_err();
    assert_eq!(code(e), "ledger_access");
    ts2.door.set_ledger(&["순번", "줄", "고객명"], &[]);
    let e = ts2
        .run(ts2.state.door.ledger_set(PIN, BOOK, "굳폰"))
        .unwrap_err();
    assert_eq!(code(e), "ledger_shape");
}

#[test]
fn ledger_lists_answers_saved_lists() {
    let ts = server();
    ts.door.set_ledger(&HEADS, &[]);
    let v = json!({"plans": {"heads": ["요금제"], "cols": [["5GX 프라임"]]}, "devices": [], "agencies": [["SK", "AB"]]});
    ts.door.set_ledger_lists(v.clone());
    assert_eq!(ts.run(ts.state.door.ledger_lists()).unwrap(), v);
}

#[test]
fn vault_put_then_get() {
    let ts = server();
    let k = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU=";
    assert_eq!(k.len(), 44);
    ts.run(ts.state.door.vault_put(k)).expect("맡기기");
    assert_eq!(ts.door.vault().as_deref(), Some(k));
    // 같은 것을 또 맡겨도 돼요
    ts.run(ts.state.door.vault_put(k)).expect("같은 열쇠");
    let other = "WllZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVk=";
    let e = ts.run(ts.state.door.vault_put(other)).unwrap_err();
    assert_eq!(code(e), "vault_exists");
    let got = ts.run(ts.state.door.vault_get(PIN)).unwrap();
    assert_eq!((got.k.as_str(), got.old.is_empty()), (k, true));
    let e = ts.run(ts.state.door.vault_get("000000")).unwrap_err();
    assert_eq!(code(e), "bad_admin_pin");
    // 맡긴 열쇠가 없으면 no_vault
    let ts2 = server();
    let e = ts2.run(ts2.state.door.vault_get(PIN)).unwrap_err();
    assert_eq!(code(e), "no_vault");
}

/// 바꿔 맡기면 밀려난 열쇠를 입구가 옛 목록(새것 먼저)으로 줘요(새 눈 I2).
#[test]
fn vault_get_gives_old_keys() {
    let ts = server();
    let k1 = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU=";
    let k2 = "WllZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVk=";
    ts.run(ts.state.door.vault_put(k1)).unwrap();
    assert!(ts.run(ts.state.door.vault_replace(k2, PIN)).unwrap());
    let got = ts.run(ts.state.door.vault_get(PIN)).unwrap();
    assert_eq!(
        (got.k.as_str(), got.old.clone()),
        (k2, vec![k1.to_string()])
    );
    assert_eq!(ts.door.vault_old(), vec![k1.to_string()]);
}

#[test]
fn vault_get_skips_epoch() {
    let ts = server();
    let k = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU=";
    ts.run(ts.state.door.vault_put(k)).unwrap();
    ts.run(ts.state.door.vault_get(PIN)).unwrap();
    let seen = ts.door.seen();
    let put = seen.iter().rev().find(|s| s.op == "vault_put").unwrap();
    let get = seen.iter().rev().find(|s| s.op == "vault_get").unwrap();
    assert!(put.epoch.is_some());
    assert!(get.epoch.is_none());
    // 열쇠와 비밀번호는 기록에 가려요
    assert_eq!(put.fields["k"], json!("<hidden>"));
    assert_eq!(get.fields["admin_pin"], json!("<hidden>"));
    let all: Value =
        serde_json::to_value(seen.iter().map(|s| s.fields.clone()).collect::<Vec<_>>()).unwrap();
    assert!(!all.to_string().contains(k));
}

#[test]
fn row_names_are_contract_names() {
    assert_eq!(COLS.len(), 42);
    for m in MUST {
        assert!(COLS.contains(&m));
    }
    assert_eq!(MUST, ["통신사", "고객명", "일련번호", "매장", "판매일자"]);
}
