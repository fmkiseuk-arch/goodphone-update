//! 판매 ① 계획 3B: 판매 표와 저장. Task 1은 표 판 3(판매 표 일곱) · 처음 관리 값(지어낸 최소 값)이에요.

use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V3};
use goodphone_server::ops;
use goodphone_server::sales::ADMIN_KEYS;
use goodphone_server::testkit::TestServer;
use rusqlite::Connection;
use serde_json::{json, Value};

/// 판 3에서 더한 표 일곱(계획 3B '정한 것').
const SALES_TABLES: [&str; 7] = [
    "sales_source",
    "sales_admin",
    "sales_runs",
    "sales_changes",
    "sales_images",
    "sales_devinfo",
    "sales_devidx",
];
/// 약속 1-2의 `set` 이름 아홉.
const SET_NAMES: [&str; 9] = [
    "주요요금제 5G",
    "주요요금제 LTE",
    "주요요금제 키즈",
    "주요요금제 워치",
    "주요요금제 태블릿",
    "추가지원금 모바일",
    "추가지원금 세컨",
    "보험 기본",
    "새 항목 보이기",
];
const SEED: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/sales/seed.json"));

fn user_version(c: &Connection) -> i64 {
    c.pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap()
}

fn has_table(c: &Connection, name: &str) -> bool {
    c.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
        [name],
        |r| r.get::<_, i64>(0),
    )
    .unwrap()
        == 1
}

fn admin_chg(c: &Connection, key: &str) -> i64 {
    c.query_row("SELECT chg FROM sales_admin WHERE key = ?1", [key], |r| {
        r.get(0)
    })
    .unwrap()
}

#[test]
fn schema_is_v3() {
    assert_eq!(SCHEMA_VERSION, 3);
    assert_eq!(TRACKED_V3, ["sales_source", "sales_admin"]);
    let ts = TestServer::start();
    ts.read(|c| {
        assert_eq!(user_version(c), 3);
        for t in SALES_TABLES {
            assert!(has_table(c, t), "{t} 표가 없어요");
        }
        let src: Vec<(i64, String)> = c
            .prepare("SELECT id, base FROM sales_source")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(src, vec![(1, String::new())]);
        let rows: Vec<(String, String, i64)> = c
            .prepare("SELECT key, value, rev FROM sales_admin ORDER BY key")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        let mut keys: Vec<&str> = rows.iter().map(|r| r.0.as_str()).collect();
        let mut want = ADMIN_KEYS.to_vec();
        keys.sort_unstable();
        want.sort_unstable();
        assert_eq!(keys, want);
        for (k, v, rev) in &rows {
            assert_eq!(*rev, 1, "{k}의 rev");
            serde_json::from_str::<Value>(v)
                .unwrap_or_else(|e| panic!("{k} 값이 JSON이 아니에요: {e}"));
        }
    });
}

#[test]
fn v2_db_moves_to_v3() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v2.sqlite");
    let mut conn = Connection::open(&path).unwrap();
    schema::migrate_to(&mut conn, 2).expect("판 2 만들기");
    conn.execute(
        "INSERT INTO checks(kind, action_id, created_at) VALUES ('take_over', 'a1', 1000)",
        [],
    )
    .unwrap();
    assert!(!has_table(&conn, "sales_admin"));
    schema::migrate(&mut conn).expect("판 3으로 올리기");
    assert_eq!(user_version(&conn), 3);
    let n: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM checks WHERE action_id = 'a1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 1, "옛 줄 그대로");
    for t in SALES_TABLES {
        assert!(has_table(&conn, t), "{t} 표가 없어요");
    }
    assert_eq!(
        ops::kv_get(&conn, schema::FULL_AFTER_SCHEMA).unwrap(),
        Some(json!(3))
    );
}

#[test]
fn tracked_v3_rows_get_chg_and_never_delete() {
    let ts = TestServer::start();
    let before = ts.read(|c| admin_chg(c, "note"));
    assert!(before > 0, "처음 값도 바뀜 번호를 받아요");
    ts.write(|tx| {
        tx.execute(
            "UPDATE sales_admin SET value = '{\"요금제 유지일\":{\"SKT\":\"185\"}}' WHERE key = 'note'",
            [],
        )
    })
    .unwrap();
    let after = ts.read(|c| admin_chg(c, "note"));
    assert!(after > before, "고치면 바뀜 번호가 올라요");
    for t in TRACKED_V3 {
        let r = ts.write(|tx| tx.execute(&format!("DELETE FROM {t}"), []));
        let e = r.expect_err("지우기는 실패해요");
        assert!(e.to_string().contains("rows are never deleted"), "{t}: {e}");
    }
}

#[test]
fn seed_is_small_and_made_up() {
    let v: Value = serde_json::from_str(SEED).expect("seed.json은 JSON");
    let obj = v.as_object().expect("seed.json은 키 묶음");
    let mut keys: Vec<&str> = obj.keys().map(String::as_str).collect();
    let mut want = ADMIN_KEYS.to_vec();
    keys.sort_unstable();
    want.sort_unstable();
    assert_eq!(keys, want);
    for name in obj["set"].as_object().unwrap().keys() {
        assert!(SET_NAMES.contains(&name.as_str()), "set 이름 {name}");
    }
    for k in ["combos", "adds"] {
        let rows = obj[k].as_array().unwrap();
        assert!(rows.len() <= 2, "{k} 줄이 너무 많아요");
        for r in rows {
            let name = r[if k == "combos" { 1 } else { 2 }].as_str().unwrap();
            assert!(name.starts_with("시험"), "{k}의 이름 {name}");
        }
    }
    assert!(!SEED.contains('@'));
    assert!(!SEED.contains("http"));
    let mut run = 0;
    for ch in SEED.chars() {
        run = if ch.is_ascii_digit() { run + 1 } else { 0 };
        assert!(run <= 15, "긴 숫자가 있어요");
    }
}
