//! 계획 2A Task 1: 표 판 2(2단계 설계 11-1) · 되살리기에서 전체 백업을 먼저 판 올리기 · 판 올린 뒤 전체 백업.

use goodphone_server::backup::{delta, full, BackupErr};
use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V2};
use goodphone_server::ops;
use goodphone_server::restore;
use goodphone_server::testkit::{seed, TestServer, T0};
use rusqlite::{params, Connection, Transaction};
use serde_json::json;
use std::path::Path;

const MIN: i64 = 60_000;
const HOUR: i64 = 3_600_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;
/// 판 1 DB에 넣는 위치 번호(무작위 번호 자리).
const PLACE: i64 = 1_234_567;
const NINE_UNIT_COLUMNS: [&str; 9] = [
    "out_kind",
    "out_at",
    "to_place_id",
    "move_id",
    "state_at",
    "prev_state",
    "prev_place_id",
    "confirmed_at",
    "last_action_id",
];
const ACTION_A: &str = "00000000-0000-4000-8000-0000000000a1";

fn columns(c: &Connection, table: &str) -> Vec<String> {
    let mut st = c.prepare("SELECT name FROM pragma_table_info(?1)").unwrap();
    let rows = st.query_map([table], |r| r.get::<_, String>(0)).unwrap();
    rows.collect::<Result<_, _>>().unwrap()
}

fn user_version(c: &Connection) -> i64 {
    c.pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap()
}

fn meta_chg(c: &Connection) -> i64 {
    c.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))
        .unwrap()
}

/// 판 1 DB에 묶음 하나를 바로 넣어요(`confirmed_at`이 있으면 확인된 묶음).
fn v1_batch(
    tx: &Transaction,
    batch_id: &str,
    state: &str,
    registered_at: i64,
    confirmed_at: Option<i64>,
) {
    tx.execute(
        "INSERT INTO batches(batch_id, state, place_id, receive_method, declared_count, unit_count,
           reg_name, reg_gen, reg_role, reg_display, reg_label, registered_at, phone_registered_at,
           clock_offset_ms, received_at, in_date, content_hash, first_result, confirmed_by, confirmed_at)
         VALUES (?1, ?2, ?3, 'direct', 1, 1, '김시험', 'g1', 'staff', '다산 김시험 · 창동', '다산 김시험',
           ?4, ?4, 0, ?4, '2026-12-01', 'hash', '{}', ?5, ?6)",
        params![
            batch_id,
            state,
            PLACE,
            registered_at,
            confirmed_at.map(|_| "박시험"),
            confirmed_at
        ],
    )
    .unwrap();
}

fn v1_unit(
    tx: &Transaction,
    unit_id: i64,
    batch_id: &str,
    number: &str,
    state: &str,
    rejected_at: Option<i64>,
) {
    tx.execute(
        "INSERT INTO units(unit_id, batch_id, brand, number, state, place_id, carrier, read_how,
           rejected_via, rejected_at)
         VALUES (?1, ?2, 'samsung', ?3, ?4, ?5, 'unknown', 'auto', ?6, ?7)",
        params![
            unit_id,
            batch_id,
            number,
            state,
            PLACE,
            rejected_at.map(|_| "remove"),
            rejected_at
        ],
    )
    .unwrap();
}

/// 판 1 DB 파일: 확인된 묶음(재고 둘, 등록 500·확인 1000), 확인 대기 묶음(대기 하나·빼서 반려 하나, 등록 700).
fn make_v1_db(path: &Path) -> i64 {
    let mut conn = Connection::open(path).unwrap();
    schema::migrate_to(&mut conn, 1).unwrap();
    assert_eq!(user_version(&conn), 1);
    let tx = conn.transaction().unwrap();
    tx.execute(
        "INSERT INTO places(place_id, name, sort) VALUES (?1, '창동', 1)",
        [PLACE],
    )
    .unwrap();
    v1_batch(&tx, "b-confirmed", "confirmed", 500, Some(1000));
    v1_unit(&tx, 1, "b-confirmed", "0000001", "stock", None);
    v1_unit(&tx, 2, "b-confirmed", "0000002", "stock", None);
    v1_batch(&tx, "b-pending", "pending", 700, None);
    v1_unit(&tx, 3, "b-pending", "0000003", "pending", None);
    v1_unit(&tx, 4, "b-pending", "0000004", "rejected", Some(800));
    tx.commit().unwrap();
    meta_chg(&conn)
}

/// 판 2의 다섯 표에 한 줄씩 넣어요(폰 하나와 위치 하나가 있어야 해요).
fn insert_v2_rows(tx: &Transaction, place_id: i64, unit_id: i64) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO actions(action_id, kind, source, actor_name, actor_gen, actor_role, actor_display,
           done_at, received_at, place_id, unit_count, first_result)
         VALUES (?1, 'sell', 'app', '김시험', 'g1', 'staff', '다산 김시험 · 창동', 1000, 1000, ?2, 1, '{}')",
        params![ACTION_A, place_id],
    )?;
    tx.execute(
        "INSERT INTO moves(move_id, from_place_id, to_place_id, unit_count, sent_at, sent_by)
         VALUES (?1, ?2, ?2, 1, 1000, '다산 김시험 · 창동')",
        params![ACTION_A, place_id],
    )?;
    tx.execute(
        "INSERT INTO move_units(move_id, unit_id) VALUES (?1, ?2)",
        params![ACTION_A, unit_id],
    )?;
    tx.execute(
        "INSERT INTO checks(kind, action_id, place_id, created_at) VALUES ('late_conflict', ?1, ?2, 1000)",
        params![ACTION_A, place_id],
    )?;
    tx.execute(
        "INSERT INTO stocktakes(stocktake_id, place_id, actor_role, started_at, done_at,
           expected, seen, missing, extra, result)
         VALUES (?1, ?2, 'staff', 900, 1000, 0, 0, 0, 0, '[]')",
        params![ACTION_A, place_id],
    )?;
    Ok(())
}

#[test]
fn fresh_db_is_v2_with_new_tables_and_columns() {
    // 화면 U1 마지막 점검에서 판 4(기기 번호 찾아보기), 판매 ②에서 판 5(접수 표), 판매 ③에서 판 6(서식지 표),
    // 폰클 들여오기에서 판 7(들여오기 기록), 판매 ④에서 판 8(단가표), 붙여넣기 입고에서 판 9(모델 글)가 됐어요.
    assert_eq!(SCHEMA_VERSION, 9);
    let ts = TestServer::start();
    let place_id = seed::place_id(&ts, "창동");
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    let unit_id: i64 = ts.read(|c| {
        c.query_row("SELECT unit_id FROM units", [], |r| r.get(0))
            .unwrap()
    });
    ts.read(|c| {
        assert_eq!(user_version(c), SCHEMA_VERSION);
        let units = columns(c, "units");
        for col in NINE_UNIT_COLUMNS {
            assert!(units.iter().any(|u| u == col), "units에 {col}이 없어요");
        }
        assert!(columns(c, "events").iter().any(|e| e == "action_id"));
        for table in TRACKED_V2 {
            let cols = columns(c, table);
            assert!(!cols.is_empty(), "{table} 표가 없어요");
            assert!(cols.iter().any(|x| x == "chg"), "{table}에 chg가 없어요");
            assert!(
                cols.iter().any(|x| x == "deleted"),
                "{table}에 deleted가 없어요"
            );
        }
    });
    ts.write(|tx| insert_v2_rows(tx, place_id, unit_id))
        .expect("판 2 표에 넣기");
    for table in TRACKED_V2 {
        let chg: i64 = ts.read(|c| {
            c.query_row(&format!("SELECT min(chg) FROM {table}"), [], |r| r.get(0))
                .unwrap()
        });
        assert!(chg > 0, "{table} 줄이 바뀜 번호를 받지 않았어요");
        let err = ts
            .write(|tx| tx.execute(&format!("DELETE FROM {table}"), []))
            .expect_err("지우기는 막혀야 해요");
        assert!(
            err.to_string().contains("rows are never deleted"),
            "{table}: {err}"
        );
    }
}

#[test]
fn v1_db_migrates_and_backfills() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v1.sqlite");
    make_v1_db(&path);
    let mut conn = Connection::open(&path).unwrap();
    schema::migrate(&mut conn).expect("지금 판으로 올리기");
    assert_eq!(user_version(&conn), SCHEMA_VERSION);
    let row = |id: i64| -> (String, Option<i64>, Option<i64>) {
        conn.query_row(
            "SELECT state, confirmed_at, state_at FROM units WHERE unit_id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    };
    assert_eq!(row(1), ("stock".to_string(), Some(1000), Some(1000)));
    assert_eq!(row(2), ("stock".to_string(), Some(1000), Some(1000)));
    // 확인 대기 폰은 확인 표시가 없고, 지금 상태가 된 때는 묶음을 등록한 때예요.
    assert_eq!(row(3), ("pending".to_string(), None, Some(700)));
    // 반려된 폰은 반려한 때예요.
    assert_eq!(row(4), ("rejected".to_string(), None, Some(800)));
    assert_eq!(
        ops::kv_get(&conn, "full_after_schema").unwrap(),
        Some(json!(SCHEMA_VERSION))
    );
}

#[test]
fn v2_delta_applies_on_v1_full_after_staged_migrate() {
    let dir = tempfile::tempdir().unwrap();
    let live = dir.path().join("live.sqlite");
    let base_chg = make_v1_db(&live);
    // 판 1일 때 받은 전체 백업(바이트 그대로).
    let staged = dir.path().join("restored.sqlite");
    std::fs::copy(&live, &staged).unwrap();

    // 서버가 판 2로 올라간 뒤 일이 생겼어요.
    let mut conn = Connection::open(&live).unwrap();
    schema::migrate(&mut conn).unwrap();
    {
        let tx = conn.transaction().unwrap();
        insert_v2_rows(&tx, PLACE, 1).unwrap();
        tx.execute(
            "UPDATE units SET state = 'out', out_kind = 'sale', out_at = 2000, last_action_id = ?1
             WHERE unit_id = 1",
            [ACTION_A],
        )
        .unwrap();
        tx.commit().unwrap();
    }
    let (bundle, _) = delta::collect(&conn, base_chg).unwrap();
    drop(conn);

    // 판 올리기 없이 더하면 지금처럼 모양이 다르다고 거절돼요.
    let mut old = Connection::open(&staged).unwrap();
    assert!(matches!(
        delta::apply(&mut old, &bundle),
        Err(BackupErr::Bad("delta_shape"))
    ));

    restore::prepare_staged(&mut old).expect("되살릴 DB 판 올리기");
    assert_eq!(user_version(&old), SCHEMA_VERSION);
    if let Err(e) = delta::apply(&mut old, &bundle) {
        panic!("차이분 더하기: {}", e.code());
    }
    let action: String = old
        .query_row(
            "SELECT kind FROM actions WHERE action_id = ?1",
            [ACTION_A],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(action, "sell");
    let unit: (String, Option<String>, Option<i64>) = old
        .query_row(
            "SELECT state, out_kind, confirmed_at FROM units WHERE unit_id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(
        unit,
        ("out".to_string(), Some("sale".to_string()), Some(1000))
    );
    for table in TRACKED_V2 {
        let n: i64 = old
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1, "{table} 줄이 돌아오지 않았어요");
    }
}

#[test]
fn full_backup_due_after_schema_bump() {
    let ts = TestServer::start();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    let marker = || ts.read(|c| ops::kv_get(c, "full_after_schema").unwrap());
    // 새 DB도 지금 판으로 올라오며 표시가 남아요.
    assert_eq!(marker(), Some(json!(SCHEMA_VERSION)));

    ts.clock.set(KST_1205 + 30 * MIN);
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {}", e.code()));
    assert_eq!(marker(), Some(json!("")));
    // 오늘 이미 했고 03:00 전이라 때가 아니에요.
    assert!(!full::full_due(st, KST_1205 + 2 * HOUR));

    // 판을 올리면(표시가 있으면) 03:00·오늘 규칙 없이 바로 때예요.
    ts.write(|tx| ops::kv_set(tx, "full_after_schema", &json!(3), KST_1205))
        .unwrap();
    assert!(full::full_due(st, KST_1205 + 2 * HOUR));
    // 다른 막힘(바쁜 때·30분 안 다시 하기)은 그대로예요.
    assert!(!full::full_due(st, KST_1205 + 10 * HOUR));
    assert!(!full::full_due(st, KST_1205 + 40 * MIN));

    ts.clock.set(KST_1205 + 2 * HOUR);
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {}", e.code()));
    assert_eq!(marker(), Some(json!("")));
    assert!(!full::full_due(st, KST_1205 + 2 * HOUR + 40 * MIN));
}

#[test]
fn delta_tables_include_v2() {
    let ts = TestServer::start();
    let names: Vec<String> = ts.read(|c| {
        let (bundle, _) = delta::collect(c, 0).unwrap();
        bundle["tables"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_string())
            .collect()
    });
    for table in TRACKED_V2 {
        assert!(
            names.iter().any(|n| n == table),
            "차이분에 {table}이 없어요"
        );
    }
    assert_eq!(names.last().map(String::as_str), Some("events"));
    let tracked: Vec<&str> = schema::tracked().collect();
    // 판매 ③에서 서식지 표 셋, ③-2에서 안내장 문구 표 하나(TRACKED_V6 넷), 폰클 들여오기에서 기록 표 하나(TRACKED_V7),
    // 판매 ④에서 단가표 판·설정 표 둘(TRACKED_V8), 붙여넣기 입고에서 기억한 모델 글 표 하나(TRACKED_V9)가 더해졌어요.
    assert_eq!(tracked.len(), 32);
}
