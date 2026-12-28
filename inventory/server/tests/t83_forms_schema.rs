//! 판매 ③ 계획 A Task 1: DB 판 6(서식지 위치표 `forms_kit` · 장 확인 `form_checks` · 설정 `form_conf` · `slips.form`).

use goodphone_server::backup::delta;
use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V6};
use goodphone_server::testkit::TestServer;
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

/// 지어낸 접수 한 줄(t74와 같은 꼴).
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

fn put_forms_rows(c: &Connection) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO forms_kit(id, v, body, docs, pages, bgs, by_name, at)
         VALUES (1, 't-1', '{}', 4, 5, 4, '관리자', 1000)",
        [],
    )?;
    c.execute(
        "INSERT INTO form_checks(doc, page, fp, state, dx, dy, memo, by_name, at)
         VALUES ('SKT_NEW', 0, '0123456789abcdef', 'ok', 0, -2, '', '관리자', 1000)",
        [],
    )?;
    c.execute(
        "INSERT INTO form_conf(kind, k, v, at) VALUES ('store_phone', '1', '02-000-0000', 1000)",
        [],
    )?;
    c.execute(
        "INSERT INTO notice_kit(id, v, body, keys, by_name, at)
         VALUES (1, 't-1', '{}', 0, '관리자', 1000)",
        [],
    )?;
    Ok(())
}

#[test]
fn fresh_db_is_v6() {
    assert!(SCHEMA_VERSION >= 6, "판 6 표는 뒤 판에도 그대로");
    assert_eq!(
        TRACKED_V6,
        ["forms_kit", "form_checks", "form_conf", "notice_kit"]
    );
    let ts = TestServer::start();
    ts.read(|c| {
        assert_eq!(user_version(c), SCHEMA_VERSION);
        assert_eq!(
            cols(c, "forms_kit"),
            ["id", "v", "body", "docs", "pages", "bgs", "by_name", "at", "chg", "deleted"]
        );
        assert_eq!(
            cols(c, "form_checks"),
            ["doc", "page", "fp", "state", "dx", "dy", "memo", "by_name", "at", "chg", "deleted"]
        );
        assert_eq!(
            cols(c, "form_conf"),
            ["kind", "k", "v", "at", "chg", "deleted"]
        );
        assert!(
            cols(c, "slips").iter().any(|h| h == "form"),
            "slips에 form 칸"
        );
    });
}

#[test]
fn v5_upgrades_keeping_slips() {
    let dir = tempfile::tempdir().unwrap();
    let mut conn = Connection::open(dir.path().join("v5.sqlite")).unwrap();
    schema::migrate_to(&mut conn, 5).expect("판 5 만들기");
    put_slip(&conn, 1).unwrap();
    schema::migrate(&mut conn).expect("지금 판으로 올리기");
    assert_eq!(user_version(&conn), SCHEMA_VERSION);
    let (no, form): (String, Option<String>) = conn
        .query_row("SELECT no, form FROM slips", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap();
    assert_eq!(no, "261218-0001", "옛 줄 그대로");
    assert_eq!(form, None, "옛 접수는 인쇄 값이 없어요");
    let full: String = conn
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [schema::FULL_AFTER_SCHEMA],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        full,
        SCHEMA_VERSION.to_string(),
        "판을 올리면 전체 백업 표시"
    );
}

#[test]
fn forms_tables_tracked() {
    for t in TRACKED_V6 {
        assert!(schema::tracked().any(|x| x == t), "{t}는 바뀜 번호 표");
    }
    let ts = TestServer::start();
    let before = ts.read(|c| delta::collect(c, 0).unwrap().1);
    ts.write(|tx| put_forms_rows(tx)).unwrap();
    ts.read(|c| {
        for t in TRACKED_V6 {
            let chg: i64 = c
                .query_row(&format!("SELECT chg FROM {t}"), [], |r| r.get(0))
                .unwrap();
            assert!(chg > before, "{t}에 바뀜 번호가 찍혀요");
        }
        let (pack, _) = delta::collect(c, before).unwrap();
        let tables = pack["tables"].as_array().unwrap();
        for t in TRACKED_V6 {
            let one = tables
                .iter()
                .find(|x| x["name"] == t)
                .unwrap_or_else(|| panic!("10분 백업에 {t}"));
            assert_eq!(one["rows"].as_array().unwrap().len(), 1, "{t} 한 줄");
        }
    });
}

#[test]
fn forms_kit_one_row() {
    let ts = TestServer::start();
    let two = ts.write(|tx| {
        tx.execute(
            "INSERT INTO forms_kit(id, v, body, docs, pages, bgs, by_name, at)
             VALUES (2, 't-1', '{}', 0, 0, 0, '관리자', 1000)",
            [],
        )
    });
    assert!(two.is_err(), "위치표는 한 줄(id = 1)뿐");
    let bad = ts.write(|tx| {
        tx.execute(
            "INSERT INTO form_checks(doc, page, fp, state, dx, dy, memo, by_name, at)
             VALUES ('A1', 0, 'x', 'done', 0, 0, '', '관리자', 1000)",
            [],
        )
    });
    assert!(bad.is_err(), "확인 상태는 todo·ok·fix뿐");
    let kind = ts.write(|tx| {
        tx.execute(
            "INSERT INTO form_conf(kind, k, v, at) VALUES ('color', '1', 'x', 1000)",
            [],
        )
    });
    assert!(kind.is_err(), "설정 종류는 셋뿐");
}

#[test]
fn form_checks_no_delete() {
    let ts = TestServer::start();
    ts.write(|tx| put_forms_rows(tx)).unwrap();
    for t in TRACKED_V6 {
        let gone = ts.write(|tx| tx.execute(&format!("DELETE FROM {t}"), []));
        assert!(gone.is_err(), "{t} 줄은 지울 수 없어요");
    }
}
