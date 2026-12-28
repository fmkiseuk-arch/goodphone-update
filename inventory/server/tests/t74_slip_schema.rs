//! 판매 ② 계획 A Task 1: DB 판 5(접수 `slips` · 장부 이름표 `ledger_names`).

use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V5};
use goodphone_server::testkit::TestServer;
use rusqlite::Connection;

/// 계획 A '정한 것'의 `slips` 칸 전부.
const SLIP_COLS: [&str; 31] = [
    "slip_id",
    "req",
    "no",
    "rid",
    "kst_date",
    "seq",
    "created_at",
    "by_name",
    "by_gen",
    "by_role",
    "device_id",
    "seller",
    "place_id",
    "sk",
    "car",
    "typ",
    "goods",
    "serial",
    "serial_later",
    "usim_only",
    "shown",
    "secret",
    "warn",
    "dup_of",
    "ledger_state",
    "ledger_row",
    "ledger_at",
    "ledger_missing",
    "chg",
    "deleted",
    // 위 서른 + 처음 손댄 때(되살리기·목록 차례에 써요)
    "updated_at",
];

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

/// 지어낸 접수 한 줄(손님 값은 잠근 바이트 자리에 지어낸 바이트).
fn put_slip(c: &Connection, n: i64) -> rusqlite::Result<usize> {
    c.execute(
        "INSERT INTO slips(req, no, rid, kst_date, seq, created_at, updated_at, by_name, by_role,
                           seller, place_id, sk, car, typ, goods, serial, serial_later, usim_only,
                           shown, secret, warn, ledger_state, ledger_missing)
         VALUES (?1, ?2, ?3, '2026-12-18', ?4, 1000, 1000, '김시험', 'staff', '김시험', 1, '모바일',
                 'SK', '이동', 'SK 이동 · 시험폰', '1234567', 0, 0, '{}', x'01020304', '[]',
                 'wait', '[]')",
        rusqlite::params![
            format!("00000000-0000-4000-8000-00000000000{n}"),
            format!("261218-000{n}"),
            format!("0000000{n}"),
            n
        ],
    )
}

#[test]
fn fresh_db_is_v5() {
    // 판매 ③에서 판 6(서식지 표), 폰클 들여오기에서 판 7이 됐어요. 판 5의 표는 그대로예요.
    assert!(SCHEMA_VERSION >= 5);
    assert_eq!(TRACKED_V5, ["slips", "ledger_names"]);
    let ts = TestServer::start();
    ts.read(|c| {
        assert_eq!(user_version(c), SCHEMA_VERSION);
        let have = cols(c, "slips");
        for want in SLIP_COLS {
            assert!(have.iter().any(|h| h == want), "slips에 {want} 칸이 없어요");
        }
        assert_eq!(
            cols(c, "ledger_names"),
            ["kind", "ours", "ledger", "updated_at", "chg", "deleted"]
        );
        // 다시 넣기 차례는 바뀜 번호가 없는 따로 표예요(마지막 점검 1)
        assert_eq!(
            cols(c, "slip_out"),
            ["slip_id", "tries", "next_try_at", "last_err", "alerted_at"]
        );
        assert!(!schema::tracked().any(|t| t == "slip_out"));
    });
}

#[test]
fn v4_upgrades_keeping_rows() {
    let dir = tempfile::tempdir().unwrap();
    let mut conn = Connection::open(dir.path().join("v4.sqlite")).unwrap();
    schema::migrate_to(&mut conn, 4).expect("판 4 만들기");
    conn.execute(
        "UPDATE sales_admin SET value = '\"x\"' WHERE key = (SELECT MIN(key) FROM sales_admin)",
        [],
    )
    .unwrap();
    schema::migrate_to(&mut conn, 5).expect("판 5로 올리기");
    assert_eq!(user_version(&conn), 5);
    let v: String = conn
        .query_row(
            "SELECT value FROM sales_admin WHERE key = (SELECT MIN(key) FROM sales_admin)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(v, "\"x\"", "옛 줄 그대로");
    let full: String = conn
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [schema::FULL_AFTER_SCHEMA],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(full, "5", "판을 올리면 전체 백업 표시");
}

#[test]
fn slips_are_tracked() {
    assert!(schema::tracked().any(|t| t == "slips"));
    assert!(schema::tracked().any(|t| t == "ledger_names"));
    let ts = TestServer::start();
    ts.write(|tx| {
        put_slip(tx, 1)?;
        tx.execute(
            "INSERT INTO ledger_names(kind, ours, ledger, updated_at) VALUES ('store', '1', '가게하나', 1000)",
            [],
        )
    })
    .unwrap();
    ts.read(|c| {
        let chg: i64 = c
            .query_row("SELECT chg FROM slips WHERE no = '261218-0001'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert!(chg > 0, "바뀜 번호가 찍혀요");
        let chg2: i64 = c
            .query_row(
                "SELECT chg FROM ledger_names WHERE kind = 'store'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(chg2 > chg);
    });
    let gone = ts.write(|tx| tx.execute("DELETE FROM slips", []));
    assert!(gone.is_err(), "접수 줄은 지울 수 없어요");
}

#[test]
fn slip_unique_and_checks() {
    let ts = TestServer::start();
    ts.write(|tx| put_slip(tx, 1)).unwrap();
    let again = ts.write(|tx| put_slip(tx, 1));
    assert!(again.is_err(), "같은 req·no·rid는 두 번 못 넣어요");
    let bad = ts.write(|tx| {
        tx.execute(
            "UPDATE slips SET ledger_state = 'gone' WHERE no = '261218-0001'",
            [],
        )
    });
    assert!(bad.is_err(), "장부 상태는 wait·sent뿐");
}

#[test]
fn slip_secret_is_blob() {
    let ts = TestServer::start();
    ts.write(|tx| put_slip(tx, 2)).unwrap();
    ts.read(|c| {
        let t: String = c
            .query_row("SELECT typeof(secret) FROM slips", [], |r| r.get(0))
            .unwrap();
        assert_eq!(t, "blob");
    });
}
