//! 폰클 처음 재고 들여오기 Task 2: DB 판 7(들여오기 기록 `stock_imports` · `batches.import_id`).

use goodphone_server::backup::delta;
use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V7};
use goodphone_server::testkit::{seed, TestServer};
use rusqlite::Connection;

fn user_version(c: &Connection) -> i64 {
    c.pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap()
}

fn cols(c: &Connection, table: &str) -> Vec<String> {
    c.prepare(&format!("PRAGMA table_info({table})"))
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn put_import(c: &Connection) -> rusqlite::Result<usize> {
    c.execute(
        "INSERT INTO stock_imports(import_id, at, by_display, file_sha256, units, batches, summary)
         VALUES ('00000000-0000-4000-8000-000000000001', 1000, '관리자 · 폰클 가져오기',
                 'ab', 3, 1, '{}')",
        [],
    )
}

#[test]
fn fresh_db_is_v7() {
    // 판매 ④에서 판 8(단가표)이 됐어요. 들여오기 표는 판 7 그대로예요.
    assert!(SCHEMA_VERSION >= 7);
    assert_eq!(TRACKED_V7, ["stock_imports"]);
    let ts = TestServer::start();
    ts.read(|c| {
        assert_eq!(user_version(c), SCHEMA_VERSION);
        assert_eq!(
            cols(c, "stock_imports"),
            [
                "import_id",
                "at",
                "by_display",
                "file_sha256",
                "units",
                "batches",
                "summary",
                "undone_at",
                "undone_by",
                "chg",
                "deleted"
            ]
        );
        assert_eq!(
            cols(c, "batches").last().map(String::as_str),
            Some("import_id")
        );
        let idx: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'batches_import'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx, 1, "묶음의 들여오기 번호 찾아보기");
    });
}

#[test]
fn v6_upgrades_keeping_batches() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v6.sqlite");
    let mut conn = Connection::open(&path).unwrap();
    schema::migrate_to(&mut conn, 6).expect("판 6 만들기");
    conn.execute(
        "INSERT INTO places(place_id, name) VALUES (7, '시험점')",
        [],
    )
    .unwrap();
    assert!(!cols(&conn, "batches").iter().any(|c| c == "import_id"));
    schema::migrate_to(&mut conn, 7).expect("판 7로 올리기");
    assert_eq!(user_version(&conn), 7);
    assert!(cols(&conn, "batches").iter().any(|c| c == "import_id"));
    let n: i64 = conn
        .query_row("SELECT COUNT(*) FROM places WHERE place_id = 7", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(n, 1, "옛 줄 그대로");
    let full: String = conn
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [schema::FULL_AFTER_SCHEMA],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(full, "7", "판을 올리면 전체 백업 표시");
}

#[test]
fn old_batches_have_no_import_id() {
    let ts = TestServer::start();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    let id: Option<String> = ts.read(|c| {
        c.query_row("SELECT import_id FROM batches", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(id, None);
}

#[test]
fn stock_imports_tracked_and_kept() {
    assert!(schema::tracked().any(|t| t == "stock_imports"));
    let ts = TestServer::start();
    let before = ts.read(|c| delta::collect(c, 0).unwrap().1);
    ts.write(|tx| put_import(tx)).unwrap();
    ts.read(|c| {
        let chg: i64 = c
            .query_row("SELECT chg FROM stock_imports", [], |r| r.get(0))
            .unwrap();
        assert!(chg > before, "바뀜 번호가 찍혀요");
        let (pack, _) = delta::collect(c, before).unwrap();
        let one = pack["tables"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["name"] == "stock_imports")
            .expect("10분 백업에 stock_imports");
        assert_eq!(one["rows"].as_array().unwrap().len(), 1);
    });
    let err = ts
        .write(|tx| tx.execute("DELETE FROM stock_imports", []))
        .expect_err("지우기는 막혀요");
    assert!(err.to_string().contains("rows are never deleted"), "{err}");
}
