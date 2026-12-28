//! DB 층 시험: 표 버전, PRAGMA, 바뀜 번호, 지우기 금지, 기록은 더하기만, 고유 색인, 무작위 번호,
//! 쓰기 스레드·읽기 연결, 판 번호, 설정 사본, 실패 모양. 모두 임시 폴더의 진짜 파일 DB예요.

use goodphone_server::db::schema::{self, TRACKED_V1};
use goodphone_server::db::settings::{self, SettingsCache};
use goodphone_server::db::{insert_with_random_id, Db, DbOpenError};
use goodphone_server::error::{ApiError, Code};
use goodphone_server::events::{self, Actor, NewEvent, Role};
use goodphone_server::ids;
use goodphone_server::log::Log;
use rusqlite::ffi::{
    SQLITE_CONSTRAINT_CHECK, SQLITE_CONSTRAINT_PRIMARYKEY, SQLITE_CONSTRAINT_UNIQUE,
};
use rusqlite::{params, Connection, Transaction};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::{Duration, Instant};

const BATCH_A: &str = "00000000-0000-4000-8000-000000000001";
const PHOTO_SHA: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NINE_KEYS: [&str; 9] = [
    "epoch",
    "receipt_key",
    "carriers",
    "payment_methods",
    "office_names",
    "min_app_version",
    "door_url",
    "door_key",
    "public_url",
];

/// 임시 폴더 안의 아직 없는 `db` 폴더에 새 DB를 열어요(`open`이 폴더를 만들어요).
fn fresh_db() -> (tempfile::TempDir, Db) {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(
        &dir.path().join("db").join("goodphone.sqlite"),
        Log::memory(),
    )
    .unwrap();
    (dir, db)
}

fn is_lower_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// 한 문장을 쓰기 연결에서 돌려요.
fn exec(db: &Db, sql: &str) {
    let sql = sql.to_string();
    db.write_sync(move |tx| Ok(tx.execute(&sql, [])?)).unwrap();
}

fn count(db: &Db, table: &str) -> i64 {
    let sql = format!("SELECT count(*) FROM {table}");
    db.read_sync(move |c| Ok(c.query_row(&sql, [], |r| r.get(0))?))
        .unwrap()
}

fn meta_chg(db: &Db) -> i64 {
    db.read_sync(|c| Ok(c.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))?))
        .unwrap()
}

/// `places`의 (번호, 바뀜 번호), 번호 순.
fn place_chgs(db: &Db) -> Vec<(i64, i64)> {
    db.read_sync(|c| {
        let mut st = c.prepare("SELECT place_id, chg FROM places ORDER BY place_id")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    })
    .unwrap()
}

fn place_chg(db: &Db, place_id: i64) -> i64 {
    db.read_sync(move |c| {
        Ok(c.query_row(
            "SELECT chg FROM places WHERE place_id = ?1",
            [place_id],
            |r| r.get(0),
        )?)
    })
    .unwrap()
}

/// 실패한 SQL의 확장 코드. 성공이면 `None`이에요.
fn ext_code<T>(r: rusqlite::Result<T>) -> Option<i32> {
    match r {
        Ok(_) => None,
        Err(rusqlite::Error::SqliteFailure(e, _)) => Some(e.extended_code),
        Err(other) => panic!("SQLite 실패가 아니에요: {other}"),
    }
}

/// 실패한 SQL의 글. 성공이면 `None`이에요.
fn err_text<T>(r: rusqlite::Result<T>) -> Option<String> {
    r.err().map(|e| e.to_string())
}

/// 위치 한 줄과 묶음 한 줄을 넣어요(폰 줄의 외래 키). 위치가 이미 있으면 그 줄을 써요.
fn put_batch(tx: &Transaction, batch_id: &str, place_id: i64) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO places(place_id, name) VALUES (?1, ?2) ON CONFLICT(place_id) DO NOTHING",
        params![place_id, format!("시험위치{place_id}")],
    )?;
    tx.execute(
        "INSERT INTO batches(batch_id, place_id, receive_method, declared_count, unit_count,
             reg_name, reg_gen, reg_role, reg_display, reg_label, registered_at,
             phone_registered_at, clock_offset_ms, received_at, in_date, content_hash, first_result)
         VALUES (?1, ?2, 'parcel', 1, 1, '김시험', 'g', 'staff', '다산 김시험 · 창동', '다산 김시험',
             1, 1, 0, 1, '2026-12-05', 'h', '{}')",
        params![batch_id, place_id],
    )?;
    Ok(())
}

/// 갤럭시 한 대를 넣고 그 `unit_id`를 돌려줘요.
fn put_unit(
    tx: &Transaction,
    batch_id: &str,
    place_id: i64,
    number: &str,
    state: &str,
    test: i64,
) -> rusqlite::Result<i64> {
    tx.execute(
        "INSERT INTO units(batch_id, brand, number, state, place_id, test, carrier, read_how)
         VALUES (?1, 'samsung', ?2, ?3, ?4, ?5, 'SKT', 'auto')",
        params![batch_id, number, state, place_id, test],
    )?;
    Ok(tx.last_insert_rowid())
}

/// (user_version, journal_mode, synchronous, foreign_keys, recursive_triggers, busy_timeout)
type Pragmas = (i64, String, i64, i64, i64, i64);

fn pragmas(c: &Connection) -> rusqlite::Result<Pragmas> {
    let int = |name: &str| c.pragma_query_value(None, name, |r| r.get::<_, i64>(0));
    Ok((
        int("user_version")?,
        c.pragma_query_value(None, "journal_mode", |r| r.get(0))?,
        int("synchronous")?,
        int("foreign_keys")?,
        int("recursive_triggers")?,
        int("busy_timeout")?,
    ))
}

/// 2단계에서 표 판이 2가 돼서(계획 2A Task 1) 기대하는 판을 2로 고쳤어요.
#[tokio::test]
async fn fresh_db_is_wal_version_2() {
    let (dir, db) = fresh_db();
    assert!(dir.path().join("db").join("goodphone.sqlite").is_file());

    // 쓰기 연결, 읽기 연결, 그리고 런타임 안에서 부른 동기 판의 연결이 모두 같아요.
    // 화면 U1 마지막 점검에서 판 4(기기 번호 찾아보기), 판매 ②에서 판 5(접수 표), 판매 ③에서 판 6(서식지 표),
    // 폰클 들여오기에서 판 7(들여오기 기록), 판매 ④에서 판 8(단가표), 붙여넣기 입고에서 판 9(모델 글)가 됐어요.
    let want: Pragmas = (9, "wal".to_string(), 2, 1, 1, 5000);
    assert_eq!(db.write(|tx| Ok(pragmas(tx)?)).await.unwrap(), want);
    assert_eq!(db.read(|c| Ok(pragmas(c)?)).await.unwrap(), want);
    assert_eq!(db.write_sync(|tx| Ok(pragmas(tx)?)).unwrap(), want);
    assert_eq!(db.read_sync(|c| Ok(pragmas(c)?)).unwrap(), want);

    // 처음 설정 아홉 줄은 트리거가 있는 상태에서 들어가 바뀜 번호 1~9를 받았어요.
    // 판 3에서 판매 주소 한 줄과 처음 관리 값 아홉 줄이 10~19를 받았어요.
    assert_eq!(meta_chg(&db), 19);
    let rows: Vec<(String, i64)> = db
        .read(|c| {
            let mut st = c.prepare("SELECT key, chg FROM settings")?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            Ok(rows.collect::<Result<_, _>>()?)
        })
        .await
        .unwrap();
    let mut keys: Vec<&str> = rows.iter().map(|(k, _)| k.as_str()).collect();
    keys.sort_unstable();
    let mut want_keys = NINE_KEYS;
    want_keys.sort_unstable();
    assert_eq!(keys, want_keys);
    let mut chgs: Vec<i64> = rows.iter().map(|(_, chg)| *chg).collect();
    chgs.sort_unstable();
    assert_eq!(chgs, (1..=9).collect::<Vec<i64>>());

    let mut values = db
        .read(|c| {
            let mut out = Vec::new();
            for key in NINE_KEYS {
                out.push(settings::get_json(c, key)?);
            }
            out.push(settings::get_json(c, "no_such_key")?);
            Ok(out)
        })
        .await
        .unwrap()
        .into_iter();
    let mut next = || values.next().unwrap();
    assert!(
        matches!(next(), Some(Value::String(s)) if is_lower_hex(&s, 32)),
        "epoch"
    );
    // 영수증 열쇠는 비밀이라 실패 글에도 값을 넣지 않아요.
    assert!(
        matches!(next(), Some(Value::String(s)) if is_lower_hex(&s, 64)),
        "receipt_key의 모양이 틀려요"
    );
    assert_eq!(next(), Some(json!(["SKT", "KT", "LG U+", "자급제"])));
    assert_eq!(next(), Some(json!(["여신"])));
    assert_eq!(next(), Some(json!([])));
    assert_eq!(next(), Some(json!("0.1.0")));
    assert_eq!(next(), Some(Value::Null));
    assert!(next() == Some(Value::Null), "door_key는 처음에 비어 있어요");
    assert_eq!(next(), Some(Value::Null));
    assert_eq!(next(), None);
}

#[test]
fn settings_cache_reads_the_first_values() {
    let (_dir, db) = fresh_db();
    let cache = SettingsCache::load(&db).unwrap();
    let (epoch, key_hex) = db
        .read_sync(|c| {
            let text = |key: &str| -> rusqlite::Result<String> {
                Ok(settings::get_json(c, key)?
                    .and_then(|v| v.as_str().map(str::to_string))
                    .unwrap_or_default())
            };
            Ok((text("epoch")?, text("receipt_key")?))
        })
        .unwrap();
    assert!(is_lower_hex(&epoch, 32), "{epoch}");
    assert_eq!(cache.epoch(), epoch);
    assert!(
        ids::unhex(&key_hex).is_some_and(|bytes| bytes == cache.receipt_key()),
        "영수증 열쇠가 DB의 값과 달라요"
    );
    assert_eq!(cache.min_app_version(), (0, 1, 0));
    assert_eq!(cache.min_app_version_text(), "0.1.0");
    assert_eq!(cache.carriers(), ["SKT", "KT", "LG U+", "자급제"]);
    assert_eq!(cache.payment_methods(), ["여신"]);
    assert!(cache.office_names().is_empty());
    assert_eq!(cache.door_url(), None);
    assert!(cache.door_key().is_none(), "door_key는 처음에 비어 있어요");
    assert_eq!(cache.public_url(), None);
}

#[tokio::test]
async fn settings_cache_follows_set_json() {
    let (_dir, db) = fresh_db();
    let cache = SettingsCache::load(&db).unwrap();
    db.write(|tx| {
        settings::set_json(tx, "door_url", &json!("https://door.example.com/exec"))?;
        settings::set_json(tx, "door_key", &json!("TEST-DOOR-KEY"))?;
        settings::set_json(tx, "public_url", &json!("https://inv.example.com"))?;
        settings::set_json(tx, "min_app_version", &json!("0.10.2"))?;
        settings::set_json(tx, "carriers", &json!(["SKT", "KT"]))?;
        settings::set_json(tx, "payment_methods", &json!(["여신", "현금"]))?;
        settings::set_json(tx, "office_names", &json!(["김시험"]))?;
        Ok(())
    })
    .await
    .unwrap();

    // 덮어쓰기라서 줄은 그대로 아홉이고, 바꾼 일곱 줄은 새 바뀜 번호를 받았어요.
    assert_eq!(count(&db, "settings"), 9);
    assert_eq!(meta_chg(&db), 26);
    let door_url_chg: i64 = db
        .read(|c| {
            Ok(
                c.query_row("SELECT chg FROM settings WHERE key = 'door_url'", [], |r| {
                    r.get(0)
                })?,
            )
        })
        .await
        .unwrap();
    assert!(door_url_chg > 9, "{door_url_chg}");

    // 다시 읽기 전의 메모리 사본은 그대로예요.
    assert_eq!(cache.door_url(), None);
    assert_eq!(cache.min_app_version(), (0, 1, 0));

    cache.reload(&db).await.unwrap();
    assert_eq!(
        cache.door_url().as_deref(),
        Some("https://door.example.com/exec")
    );
    assert!(
        cache.door_key().as_deref() == Some("TEST-DOOR-KEY"),
        "door_key를 다시 읽지 않았어요"
    );
    assert_eq!(
        cache.public_url().as_deref(),
        Some("https://inv.example.com")
    );
    assert_eq!(cache.min_app_version(), (0, 10, 2));
    assert_eq!(cache.min_app_version_text(), "0.10.2");
    assert_eq!(cache.carriers(), ["SKT", "KT"]);
    assert_eq!(cache.payment_methods(), ["여신", "현금"]);
    assert_eq!(cache.office_names(), ["김시험"]);
}

#[test]
fn settings_cache_refuses_broken_values() {
    let (_dir, db) = fresh_db();
    let cache = SettingsCache::load(&db).unwrap();
    let set_raw = |key: &'static str, text: String| {
        db.write_sync(move |tx| {
            Ok(tx.execute(
                "UPDATE settings SET value = ?2 WHERE key = ?1",
                params![key, text],
            )?)
        })
        .unwrap();
    };
    for (key, bad) in [
        ("min_app_version", r#""0.1""#),
        ("carriers", r#""SKT""#),
        ("door_url", "5"),
        ("receipt_key", r#""abcd""#),
        ("office_names", "JSON이 아닌 글"),
    ] {
        let good: String = db
            .read_sync(move |c| {
                Ok(
                    c.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                        r.get(0)
                    })?,
                )
            })
            .unwrap();
        set_raw(key, bad.to_string());
        assert_eq!(
            SettingsCache::load(&db).err().map(|e| e.code),
            Some("internal"),
            "{key}"
        );
        assert_eq!(
            cache.reload_sync(&db).err().map(|e| e.code),
            Some("internal"),
            "{key}"
        );
        // 다시 읽기에 실패하면 메모리 사본은 그대로예요(반만 바뀌지 않아요).
        assert_eq!(cache.min_app_version(), (0, 1, 0), "{key}");
        assert_eq!(cache.carriers(), ["SKT", "KT", "LG U+", "자급제"], "{key}");
        set_raw(key, good);
    }
    cache.reload_sync(&db).unwrap();
}

#[test]
fn reopen_keeps_epoch_and_data() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("goodphone.sqlite");
    let db = Db::open(&path, Log::memory()).unwrap();
    let first = SettingsCache::load(&db).unwrap();
    let place_id = db
        .write_sync(|tx| {
            Ok(insert_with_random_id(
                tx,
                "INSERT INTO places(place_id, name) VALUES (?1, ?2)",
                params!["본점"],
            )?)
        })
        .unwrap();
    db.close();

    let db = Db::open(&path, Log::memory()).unwrap();
    let second = SettingsCache::load(&db).unwrap();
    assert_eq!(second.epoch(), first.epoch());
    assert!(
        second.receipt_key() == first.receipt_key(),
        "다시 열었더니 영수증 열쇠가 바뀌었어요"
    );
    let name: String = db
        .read_sync(move |c| {
            Ok(c.query_row(
                "SELECT name FROM places WHERE place_id = ?1",
                [place_id],
                |r| r.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(name, "본점");
    // 다시 열 때 처음 설정을 또 넣지 않았어요(9 + 위치 한 줄).
    assert_eq!(meta_chg(&db), 20);
    db.close();
}

/// 표 판이 4가 돼서(화면 U1 마지막 점검) '더 새 판'을 5로, 판매 ③에서 판 6이 돼서 7로, 폰클 들여오기에서 판 7이 돼서 8로, 붙여넣기 입고에서 판 9가 돼서 10으로 고쳤어요.
#[test]
fn refuses_newer_schema() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("goodphone.sqlite");
    Db::open(&path, Log::memory()).unwrap().close();
    Connection::open(&path)
        .unwrap()
        .pragma_update(None, "user_version", 10)
        .unwrap();

    assert_eq!(
        Db::open(&path, Log::memory()).err(),
        Some(DbOpenError::SchemaNewer {
            found: 10,
            known: 9
        })
    );

    let raw = Connection::open(&path).unwrap();
    let version: i64 = raw
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(version, 10);
    let meta: i64 = raw
        .query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(meta, 19);
}

#[test]
fn every_table_except_local_ones_has_chg() {
    let (_dir, db) = fresh_db();
    let tables: Vec<(String, Vec<String>)> = db
        .read_sync(|c| {
            let mut st = c.prepare(
                "SELECT name FROM sqlite_master
                 WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )?;
            let names = st
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            let mut out = Vec::new();
            for name in names {
                let mut st = c.prepare("SELECT name FROM pragma_table_info(?1)")?;
                let cols = st
                    .query_map([&name], |r| r.get::<_, String>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                out.push((name, cols));
            }
            Ok(out)
        })
        .unwrap();

    let mut tracked = Vec::new();
    for (table, cols) in &tables {
        if [
            "meta",
            "local_kv",
            "backup_runs",
            "sales_runs",
            "sales_changes",
            "sales_images",
            "sales_devinfo",
            "sales_devidx",
            // 판매 ② 장부 다시 넣기 차례(마지막 점검 1: 실패를 적어도 직원이 한 일이 아니에요)
            "slip_out",
        ]
        .contains(&table.as_str())
        {
            continue;
        }
        assert!(cols.iter().any(|c| c == "chg"), "{table}에 chg가 없어요");
        if table != "events" {
            assert!(
                cols.iter().any(|c| c == "deleted"),
                "{table}에 deleted가 없어요"
            );
            tracked.push(table.as_str());
        }
    }
    tracked.sort_unstable();
    // 판 2에서 더한 표도 같은 규칙이에요(계획 2A Task 1).
    let mut listed: Vec<&str> = schema::tracked().collect();
    listed.sort_unstable();
    assert_eq!(tracked, listed);
}

#[test]
fn chg_goes_up_on_insert_and_update() {
    let (_dir, db) = fresh_db();
    let b = meta_chg(&db);
    assert_eq!(b, 19);

    exec(
        &db,
        "INSERT INTO places(place_id, name) VALUES (101, '본점')",
    );
    exec(
        &db,
        "INSERT INTO places(place_id, name) VALUES (102, '창동')",
    );
    assert_eq!(place_chgs(&db), [(101, b + 1), (102, b + 2)]);
    assert_eq!(meta_chg(&db), b + 2);

    exec(&db, "UPDATE places SET name = '다산' WHERE place_id = 101");
    assert_eq!(place_chgs(&db), [(101, b + 3), (102, b + 2)]);

    // 한 UPDATE로 두 줄을 고쳐도 줄마다 새 번호를 받아요(어느 줄이 먼저인지는 SQLite가 정해요).
    exec(&db, "UPDATE places SET sort = 1");
    let mut both: Vec<i64> = place_chgs(&db).into_iter().map(|(_, chg)| chg).collect();
    both.sort_unstable();
    assert_eq!(both, [b + 4, b + 5]);
    assert_eq!(meta_chg(&db), b + 5);

    // 되살리기: chg를 들고 넣은 줄은 그 값 그대로이고, meta.chg는 더 큰 값만 따라가요.
    exec(
        &db,
        "INSERT INTO places(place_id, name, chg) VALUES (103, '시험위치103', 7)",
    );
    assert_eq!(place_chg(&db, 103), 7);
    assert_eq!(meta_chg(&db), b + 5);

    let m = meta_chg(&db);
    db.write_sync(move |tx| {
        Ok(tx.execute(
            "INSERT INTO places(place_id, name, chg) VALUES (104, '시험위치104', ?1)",
            [m + 100],
        )?)
    })
    .unwrap();
    assert_eq!(place_chg(&db, 104), m + 100);
    assert_eq!(meta_chg(&db), m + 100);
    exec(
        &db,
        "INSERT INTO places(place_id, name) VALUES (105, '시험위치105')",
    );
    assert_eq!(place_chg(&db, 105), m + 101);
}

#[test]
fn rows_are_never_deleted() {
    let (_dir, db) = fresh_db();
    // TRACKED_V1의 모든 표에 외래 키 순서대로 한 줄씩 넣어요(settings는 이미 있어요).
    db.write_sync(|tx| {
        put_batch(tx, BATCH_A, 11)?;
        tx.execute(
            "INSERT INTO place_alias(store, place_id) VALUES ('다산', 11)",
            [],
        )?;
        tx.execute(
            "INSERT INTO suppliers(supplier_id, name) VALUES (21, '시험거래처')",
            [],
        )?;
        tx.execute(
            "INSERT INTO model_names(model_name_id, model_name) VALUES (31, '시험모델')",
            [],
        )?;
        tx.execute(
            "INSERT INTO models(model_id, model_name_id, colour) VALUES (41, 31, '블랙')",
            [],
        )?;
        tx.execute(
            "INSERT INTO model_keys(kind, key, model_id, at) VALUES ('gtin', '0000000000000', 41, 1)",
            [],
        )?;
        tx.execute(
            "INSERT INTO devices(device_id, kind, install_id, state, first_seen_at, last_seen_at)
             VALUES (51, 'app', 'install-test-1', 'approved', 1, 1)",
            [],
        )?;
        tx.execute(
            "INSERT INTO sessions(token_hash, kind, scope, device_id, created_at, last_used_at, expires_at)
             VALUES ('h1', 'key', 'device', 51, 1, 1, 2)",
            [],
        )?;
        tx.execute(
            "INSERT INTO login_failures(who, device_key, ip, surface, at, kst_date)
             VALUES ('김시험', 'install-test-1', '127.0.0.1', 'app', 1, '2026-12-05')",
            [],
        )?;
        tx.execute(
            "INSERT INTO today_seen(name, kst_date, found, asked_at) VALUES ('김시험', '2026-12-05', 1, 1)",
            [],
        )?;
        let unit = put_unit(tx, BATCH_A, 11, "0000001", "pending", 0)?;
        tx.execute(
            "INSERT INTO photos(sha256, wanted_since) VALUES (?1, 1)",
            [PHOTO_SHA],
        )?;
        tx.execute(
            "INSERT INTO unit_photos(unit_id, sha256, kind) VALUES (?1, ?2, 'label')",
            params![unit, PHOTO_SHA],
        )?;
        Ok(())
    })
    .unwrap();

    let results = db
        .write_sync(|tx| {
            let mut out = Vec::new();
            for table in TRACKED_V1 {
                let count_sql = format!("SELECT count(*) FROM {table}");
                let rows = |tx: &Transaction| tx.query_row(&count_sql, [], |r| r.get::<_, i64>(0));
                let before = rows(tx)?;
                let lowest_chg: i64 =
                    tx.query_row(&format!("SELECT min(chg) FROM {table}"), [], |r| r.get(0))?;
                let err = err_text(tx.execute(&format!("DELETE FROM {table}"), []));
                out.push((table, before, lowest_chg, err, rows(tx)?));
            }
            Ok(out)
        })
        .unwrap();
    for (table, before, lowest_chg, err, after) in results {
        assert!(before >= 1, "{table}");
        assert!(lowest_chg > 0, "{table}의 줄에 바뀜 번호가 없어요");
        assert!(
            err.as_deref()
                .is_some_and(|e| e.contains("rows are never deleted")),
            "{table}: {err:?}"
        );
        assert_eq!(after, before, "{table}");
    }

    let triggers: Vec<String> = db
        .read_sync(|c| {
            let mut st = c.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")?;
            let names = st.query_map([], |r| r.get(0))?;
            Ok(names.collect::<Result<_, _>>()?)
        })
        .unwrap();
    for table in TRACKED_V1 {
        assert!(
            triggers.contains(&format!("{table}_no_delete")),
            "{table}_no_delete가 없어요"
        );
    }

    // INSERT OR REPLACE는 옛 줄을 지우려다 같은 트리거에 걸려요(recursive_triggers).
    let epoch_before = db
        .read_sync(|c| Ok(settings::get_json(c, "epoch")?))
        .unwrap();
    let err = db
        .write_sync(|tx| {
            Ok(err_text(tx.execute(
                r#"INSERT OR REPLACE INTO settings(key, value) VALUES('epoch', '"x"')"#,
                [],
            )))
        })
        .unwrap();
    assert!(
        err.as_deref()
            .is_some_and(|e| e.contains("rows are never deleted")),
        "{err:?}"
    );
    assert_eq!(
        db.read_sync(|c| Ok(settings::get_json(c, "epoch")?))
            .unwrap(),
        epoch_before
    );
}

#[test]
fn events_cannot_be_updated_or_deleted() {
    let (_dir, db) = fresh_db();
    let (added, id) = db
        .write_sync(|tx| {
            let actor = Actor::system();
            let added = events::append(
                tx,
                &NewEvent {
                    at: 1_796_360_703_000,
                    kind: events::BATCH_REGISTERED,
                    batch_id: Some(BATCH_A),
                    unit_id: None,
                    actor: &actor,
                    place_id: None,
                    reason: Some("시험"),
                    data: None,
                    obs_key: None,
                },
            )?;
            Ok((added, tx.last_insert_rowid()))
        })
        .unwrap();
    assert!(added);

    let errs = db
        .write_sync(move |tx| {
            Ok([
                err_text(tx.execute("UPDATE events SET reason = 'x'", [])),
                err_text(tx.execute("UPDATE events SET chg = 99", [])),
                err_text(tx.execute("DELETE FROM events", [])),
                err_text(tx.execute(
                    "INSERT OR REPLACE INTO events(event_id, at, kind, actor_role)
                     VALUES (?1, 1, 'x', 'system')",
                    [id],
                )),
            ])
        })
        .unwrap();
    for err in &errs {
        assert!(
            err.as_deref()
                .is_some_and(|e| e.contains("events are append-only")),
            "{err:?}"
        );
    }

    let (at, kind, reason, chg): (i64, String, Option<String>, i64) = db
        .read_sync(move |c| {
            Ok(c.query_row(
                "SELECT at, kind, reason, chg FROM events WHERE event_id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )?)
        })
        .unwrap();
    assert_eq!(
        (at, kind.as_str(), reason.as_deref()),
        (1_796_360_703_000, "batch_registered", Some("시험"))
    );
    assert!(chg > 0, "{chg}");
    assert_eq!(count(&db, "events"), 1);
}

/// 기록 한 줄을 읽은 모양(`chg` 빼고. `data`는 JSON으로 읽어요).
#[derive(Debug, PartialEq)]
struct StoredEvent {
    at: i64,
    kind: String,
    batch_id: Option<String>,
    unit_id: Option<i64>,
    actor_name: Option<String>,
    actor_gen: Option<String>,
    actor_role: String,
    actor_display: Option<String>,
    actor_device_id: Option<i64>,
    place_id: Option<i64>,
    reason: Option<String>,
    data: Option<Value>,
    obs_key: Option<String>,
}

/// 모든 기록과 그 바뀜 번호, 넣은 순.
fn stored_events(db: &Db) -> Vec<(StoredEvent, i64)> {
    db.read_sync(|c| {
        let mut st = c.prepare(
            "SELECT at, kind, batch_id, unit_id, actor_name, actor_gen, actor_role, actor_display,
                    actor_device_id, place_id, reason, data, obs_key, chg
             FROM events ORDER BY event_id",
        )?;
        let rows = st.query_map([], |r| {
            let data: Option<String> = r.get(11)?;
            Ok((
                StoredEvent {
                    at: r.get(0)?,
                    kind: r.get(1)?,
                    batch_id: r.get(2)?,
                    unit_id: r.get(3)?,
                    actor_name: r.get(4)?,
                    actor_gen: r.get(5)?,
                    actor_role: r.get(6)?,
                    actor_display: r.get(7)?,
                    actor_device_id: r.get(8)?,
                    place_id: r.get(9)?,
                    reason: r.get(10)?,
                    data: data.map(|text| serde_json::from_str(&text).unwrap_or(Value::Null)),
                    obs_key: r.get(12)?,
                },
                r.get(13)?,
            ))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    })
    .unwrap()
}

#[test]
fn append_stores_every_field() {
    let (_dir, db) = fresh_db();
    let unit = db
        .write_sync(|tx| {
            put_batch(tx, BATCH_A, 11)?;
            Ok(put_unit(tx, BATCH_A, 11, "0000001", "pending", 0)?)
        })
        .unwrap();
    let added = db
        .write_sync(move |tx| {
            let data = json!({"count": 1});
            let mut added = Vec::new();
            for role in [Role::Staff, Role::Office, Role::Admin] {
                let actor = Actor {
                    name: Some("김시험".to_string()),
                    gen: Some("0123456789abcdef0123456789abcdef".to_string()),
                    role,
                    display: Some("다산 김시험 · 창동".to_string()),
                    device_id: Some(51),
                };
                added.push(events::append(
                    tx,
                    &NewEvent {
                        at: 1_796_360_703_000,
                        kind: events::UNIT_REMOVED,
                        batch_id: Some(BATCH_A),
                        unit_id: Some(unit),
                        actor: &actor,
                        place_id: Some(11),
                        reason: Some("불량"),
                        data: Some(&data),
                        obs_key: None,
                    },
                )?);
            }
            added.push(events::append(
                tx,
                &NewEvent {
                    at: 1_796_360_704_000,
                    kind: events::BATCH_REJECTED,
                    batch_id: None,
                    unit_id: None,
                    actor: &Actor::system(),
                    place_id: None,
                    reason: None,
                    data: None,
                    obs_key: None,
                },
            )?);
            Ok(added)
        })
        .unwrap();
    assert_eq!(added, [true; 4]);

    let person = |role: &str| StoredEvent {
        at: 1_796_360_703_000,
        kind: "unit_removed".to_string(),
        batch_id: Some(BATCH_A.to_string()),
        unit_id: Some(unit),
        actor_name: Some("김시험".to_string()),
        actor_gen: Some("0123456789abcdef0123456789abcdef".to_string()),
        actor_role: role.to_string(),
        actor_display: Some("다산 김시험 · 창동".to_string()),
        actor_device_id: Some(51),
        place_id: Some(11),
        reason: Some("불량".to_string()),
        data: Some(json!({"count": 1})),
        obs_key: None,
    };
    // 서버 스스로 한 일은 사람 칸이 모두 비어요.
    let server = StoredEvent {
        at: 1_796_360_704_000,
        kind: "batch_rejected".to_string(),
        batch_id: None,
        unit_id: None,
        actor_name: None,
        actor_gen: None,
        actor_role: "system".to_string(),
        actor_display: None,
        actor_device_id: None,
        place_id: None,
        reason: None,
        data: None,
        obs_key: None,
    };
    let rows = stored_events(&db);
    assert!(
        rows.iter().all(|(_, chg)| *chg > 0),
        "바뀜 번호가 없는 기록이 있어요"
    );
    let rows: Vec<StoredEvent> = rows.into_iter().map(|(e, _)| e).collect();
    assert_eq!(
        rows,
        [person("staff"), person("office"), person("admin"), server]
    );
}

#[test]
fn observation_key_is_once() {
    let (_dir, db) = fresh_db();
    let obs_key = format!("{BATCH_A}|samsung|0000001");
    let (first, second, plain_first, plain_second) = db
        .write_sync(move |tx| {
            let actor = Actor::system();
            let data = json!({"models": [1, 2]});
            let obs = NewEvent {
                at: 1,
                kind: events::OBS_SAME_NUMBER_OTHER_MODEL,
                batch_id: Some(BATCH_A),
                unit_id: None,
                actor: &actor,
                place_id: None,
                reason: None,
                data: Some(&data),
                obs_key: Some(&obs_key),
            };
            let first = events::append(tx, &obs)?;
            let second = events::append(tx, &obs)?;
            // 관찰 열쇠가 없는 보통 기록은 몇 번이든 더해져요.
            let plain = NewEvent {
                kind: events::BATCH_REGISTERED,
                obs_key: None,
                ..obs
            };
            Ok((
                first,
                second,
                events::append(tx, &plain)?,
                events::append(tx, &plain)?,
            ))
        })
        .unwrap();
    assert!(first);
    assert!(!second);
    assert!(plain_first && plain_second);
    let with_key: i64 = db
        .read_sync(|c| {
            Ok(c.query_row(
                "SELECT count(*) FROM events WHERE obs_key IS NOT NULL",
                [],
                |r| r.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(with_key, 1);
    assert_eq!(count(&db, "events"), 3);
}

#[test]
fn event_kinds_match_the_contract() {
    assert_eq!(
        [
            events::BATCH_REGISTERED,
            events::BATCH_CONFIRMED,
            events::UNIT_REMOVED,
            events::BATCH_REJECTED,
            events::UNDONE,
            events::BATCH_EDITED,
            events::UNIT_EDITED,
            events::MODEL_BOUND,
            events::PRICE_SET,
            events::COST_SET,
            events::PAYMENT_SET,
            events::DEVICE_APPROVED,
            events::DEVICE_REJECTED,
            events::DEVICE_RELEASED,
            events::DEVICE_SHARED,
            events::PC_LOGIN,
            events::SETTINGS_CHANGED,
            events::OBS_SAME_NUMBER_OTHER_MODEL,
        ],
        [
            "batch_registered",
            "batch_confirmed",
            "unit_removed",
            "batch_rejected",
            "undone",
            "batch_edited",
            "unit_edited",
            "model_bound",
            "price_set",
            "cost_set",
            "payment_set",
            "device_approved",
            "device_rejected",
            "device_released",
            "device_shared",
            "pc_login",
            "settings_changed",
            "obs_same_number_other_model",
        ]
    );
    // 2단계(약속 1-9): 앱에 가는 기록이 19가지로 늘었어요.
    assert_eq!(
        events::APP_KINDS,
        [
            "batch_registered",
            "batch_confirmed",
            "unit_removed",
            "batch_rejected",
            "undone",
            "unit_sold",
            "unit_customer_out",
            "unit_customer_back",
            "unit_sent",
            "unit_received",
            "unit_received_other",
            "send_cancelled",
            "unit_taken_over",
            "unit_place_fixed",
            "unit_revived",
            "unit_returned",
            "unit_lost",
            "out_cancelled",
            "unit_defect"
        ]
    );
}

#[test]
fn live_number_is_unique_but_test_and_dead_are_not() {
    let (_dir, db) = fresh_db();
    // 줄마다 다른 묶음에 넣어요(units_batch_number 고유 색인에 먼저 걸리지 않게).
    let batches = [
        "00000000-0000-4000-8000-000000000011",
        "00000000-0000-4000-8000-000000000012",
        "00000000-0000-4000-8000-000000000013",
        "00000000-0000-4000-8000-000000000014",
        "00000000-0000-4000-8000-000000000015",
        "00000000-0000-4000-8000-000000000016",
    ];
    let codes = db
        .write_sync(move |tx| {
            for batch_id in batches {
                put_batch(tx, batch_id, 11)?;
            }
            Ok([
                ext_code(put_unit(tx, batches[0], 11, "0000001", "pending", 0)),
                ext_code(put_unit(tx, batches[1], 11, "0000001", "stock", 0)),
                ext_code(put_unit(tx, batches[2], 11, "0000001", "rejected", 0)),
                ext_code(put_unit(tx, batches[3], 11, "0000001", "rejected", 0)),
                ext_code(put_unit(tx, batches[4], 11, "0000001", "pending", 1)),
                ext_code(put_unit(tx, batches[5], 11, "0000001", "sold", 0)),
            ])
        })
        .unwrap();
    assert_eq!(
        codes,
        [
            None,
            Some(SQLITE_CONSTRAINT_UNIQUE),
            None,
            None,
            None,
            Some(SQLITE_CONSTRAINT_CHECK),
        ]
    );
    assert_eq!(count(&db, "units"), 4);
}

#[test]
fn random_ids_only() {
    let (_dir, db) = fresh_db();
    for (table, id_col, message) in [
        ("places", "place_id", "place_id must be random"),
        ("suppliers", "supplier_id", "supplier_id must be random"),
    ] {
        let (zero, too_big, no_id, null_id) = db
            .write_sync(move |tx| {
                let run = |sql: String| tx.execute(&sql, []);
                Ok((
                    ext_code(run(format!(
                        "INSERT INTO {table}({id_col}, name) VALUES (0, '가')"
                    ))),
                    ext_code(run(format!(
                        "INSERT INTO {table}({id_col}, name) VALUES (2147483648, '가')"
                    ))),
                    err_text(run(format!("INSERT INTO {table}(name) VALUES ('가')"))),
                    err_text(run(format!(
                        "INSERT INTO {table}({id_col}, name) VALUES (NULL, '가')"
                    ))),
                ))
            })
            .unwrap();
        assert_eq!(zero, Some(SQLITE_CONSTRAINT_CHECK), "{table} 0");
        assert_eq!(too_big, Some(SQLITE_CONSTRAINT_CHECK), "{table} 2^31");
        // 번호를 안 주면 SQLite가 차례 번호를 매기니 트리거가 막아요.
        for text in [no_id, null_id] {
            assert!(
                text.as_deref().is_some_and(|t| t.contains(message)),
                "{table}: {text:?}"
            );
        }
        assert_eq!(count(&db, table), 0);
    }

    let (place_id, supplier_id, dup, taken) = db
        .write_sync(|tx| {
            let place_id = insert_with_random_id(
                tx,
                "INSERT INTO places(place_id, name) VALUES (?1, ?2)",
                params!["본점"],
            )?;
            let supplier_id = insert_with_random_id(
                tx,
                "INSERT INTO suppliers(supplier_id, name) VALUES (?1, ?2)",
                params!["시험거래처"],
            )?;
            // 이름이 겹치면 다시 뽑지 않고 그 오류를 바로 돌려줘요.
            let dup = ext_code(insert_with_random_id(
                tx,
                "INSERT INTO places(place_id, name) VALUES (?1, ?2)",
                params!["본점"],
            ));
            // 기본 키만 겹치면 다시 뽑지만, 끝내 겹치면 그 오류를 돌려줘요(끝없이 돌지 않아요).
            let taken = ext_code(insert_with_random_id(
                tx,
                "INSERT INTO places(place_id, name) SELECT ?3, ?2 WHERE ?1 > 0",
                params!["창동", place_id],
            ));
            Ok((place_id, supplier_id, dup, taken))
        })
        .unwrap();
    assert!((1..=2_147_483_647).contains(&place_id), "{place_id}");
    assert!((1..=2_147_483_647).contains(&supplier_id), "{supplier_id}");
    assert_eq!(dup, Some(SQLITE_CONSTRAINT_UNIQUE));
    assert_eq!(taken, Some(SQLITE_CONSTRAINT_PRIMARYKEY));
    let stored: (String, String) = db
        .read_sync(move |c| {
            Ok((
                c.query_row(
                    "SELECT name FROM places WHERE place_id = ?1",
                    [place_id],
                    |r| r.get(0),
                )?,
                c.query_row(
                    "SELECT name FROM suppliers WHERE supplier_id = ?1",
                    [supplier_id],
                    |r| r.get(0),
                )?,
            ))
        })
        .unwrap();
    assert_eq!(stored, ("본점".to_string(), "시험거래처".to_string()));
    assert_eq!(count(&db, "places"), 1);
}

/// 몇 번 뽑았는지 세요. `INSERT OR FAIL`은 실패한 줄 앞의 줄을 남겨서(ABORT와 달라요)
/// 한 번 넣어 볼 때마다 첫 줄이 하나씩 남아요.
#[test]
fn random_id_is_drawn_again_only_for_a_key_clash() {
    let (_dir, db) = fresh_db();
    exec(
        &db,
        "INSERT INTO places(place_id, name) VALUES (11, '본점')",
    );
    exec(
        &db,
        "INSERT INTO login_failures(failure_id, who, device_key, ip, surface, at, kst_date)
         VALUES (1, '김시험', 'install-test-1', '127.0.0.1', 'app', 1, '2026-12-05')",
    );
    let (dup, clash) = db
        .write_sync(|tx| {
            // 둘째 줄은 이름(본점)이 겹쳐요. 그 번호는 11도 아니고 첫 줄의 번호도 아니에요.
            let dup = ext_code(insert_with_random_id(
                tx,
                "INSERT OR FAIL INTO places(place_id, name)
                 VALUES (?1, '시험위치' || ?1), (CASE WHEN ?1 = 12 THEN 13 ELSE 12 END, ?2)",
                params!["본점"],
            ));
            // 둘째 줄은 기본 키(1)가 늘 겹쳐요. 첫 줄의 번호는 SQLite가 매겨서 겹치지 않아요.
            let clash = ext_code(insert_with_random_id(
                tx,
                "INSERT OR FAIL INTO login_failures(failure_id, who, device_key, ip, surface, at, kst_date)
                 VALUES (NULL, '김시험', 'install-test-1', '127.0.0.1', 'app', ?1, '2026-12-05'),
                        (1, '김시험', 'install-test-1', '127.0.0.1', 'app', 1, '2026-12-05')",
                params![],
            ));
            Ok((dup, clash))
        })
        .unwrap();
    // 이름이 겹치면 한 번만 넣어 보고 바로 그 오류예요.
    assert_eq!(dup, Some(SQLITE_CONSTRAINT_UNIQUE));
    assert_eq!(count(&db, "places"), 1 + 1);
    // 기본 키가 겹치면 20번 더 뽑아(모두 21번) 보고 그 오류예요.
    assert_eq!(clash, Some(SQLITE_CONSTRAINT_PRIMARYKEY));
    assert_eq!(count(&db, "login_failures"), 1 + 21);
}

#[tokio::test]
async fn write_rolls_back_on_err_and_on_panic() {
    let (_dir, db) = fresh_db();
    let err = db
        .write(|tx| {
            tx.execute("INSERT INTO places(place_id, name) VALUES (11, '본점')", [])?;
            Err::<(), _>(ApiError::of(Code::BadState))
        })
        .await
        .unwrap_err();
    assert_eq!((err.status, err.code), (409, "bad_state"));
    assert_eq!(count(&db, "places"), 0);

    let err = db
        .write(|tx| -> Result<(), ApiError> {
            tx.execute("INSERT INTO places(place_id, name) VALUES (12, '창동')", [])?;
            panic!("시험으로 일부러 멈춰요");
        })
        .await
        .unwrap_err();
    assert_eq!((err.status, err.code), (500, "internal"));
    assert_eq!(count(&db, "places"), 0);

    // 쓰기 스레드는 살아 있어요.
    db.write(|tx| {
        tx.execute("INSERT INTO places(place_id, name) VALUES (13, '다산')", [])?;
        Ok(())
    })
    .await
    .unwrap();
    assert_eq!(count(&db, "places"), 1);
}

#[tokio::test]
async fn db_failures_log_the_sqlite_code_only() {
    // DB 오류는 `internal`이고, 쓰기·읽기마다 로그 한 줄에 무엇(`op`)과 SQLite 코드만 남아요. SQL 글·값·SQLite가
    // 붙인 글은 남지 않아요. 없는 표는 SQLITE_ERROR(1)예요.
    let dir = tempfile::tempdir().unwrap();
    let log = Log::memory();
    let db = Db::open(&dir.path().join("db").join("goodphone.sqlite"), log.clone()).unwrap();
    let write = db
        .write(|tx| {
            tx.execute("INSERT INTO no_such_table(v) VALUES ('value-x7')", [])?;
            Ok(())
        })
        .await
        .unwrap_err();
    let read = db
        .read(|c| {
            Ok(c.query_row(
                "SELECT v FROM no_such_table WHERE v = 'value-x7'",
                [],
                |r| r.get::<_, String>(0),
            )?)
        })
        .await
        .unwrap_err();
    let read_sync = db
        .read_sync(|c| {
            Ok(c.query_row(
                "SELECT v FROM no_such_table WHERE v = 'value-x7'",
                [],
                |r| r.get::<_, String>(0),
            )?)
        })
        .unwrap_err();
    for e in [&write, &read, &read_sync] {
        assert_eq!((e.status, e.code), (500, "internal"));
    }
    let lines = log.lines();
    assert_eq!(lines.len(), 3, "{lines:?}");
    for (line, op) in lines.iter().zip(["write", "read", "read"]) {
        assert!(
            line.ends_with(&format!(" db op={op} cause=sqlite:Unknown:1")),
            "{line}"
        );
    }
    db.close();
}

#[tokio::test]
async fn read_panic_keeps_the_pool() {
    let (_dir, db) = fresh_db();
    for _ in 0..5 {
        let err = db
            .read(|_| -> Result<(), ApiError> { panic!("시험으로 일부러 멈춰요") })
            .await
            .unwrap_err();
        assert_eq!((err.status, err.code), (500, "internal"));
    }
    // 연결 넷보다 많은 여덟을 같이 돌려요. 모자라면 기다렸다가 돼야 해요.
    let mut reads = Vec::new();
    for _ in 0..8 {
        let db = db.clone();
        reads.push(tokio::spawn(async move {
            db.read(|c| {
                std::thread::sleep(Duration::from_millis(50));
                Ok(c.query_row("SELECT count(*) FROM settings", [], |r| r.get::<_, i64>(0))?)
            })
            .await
        }));
    }
    for read in reads {
        assert_eq!(read.await.unwrap().unwrap(), 9);
    }
}

#[tokio::test]
async fn reads_do_not_wait_for_a_slow_write() {
    let (_dir, db) = fresh_db();
    let (started_tx, started_rx) = tokio::sync::oneshot::channel();
    let writer = {
        let db = db.clone();
        tokio::spawn(async move {
            db.write(move |tx| {
                tx.execute("INSERT INTO places(place_id, name) VALUES (11, '본점')", [])?;
                let _ = started_tx.send(());
                std::thread::sleep(Duration::from_millis(300));
                Ok(())
            })
            .await
        })
    };
    started_rx.await.unwrap();

    let t0 = Instant::now();
    let seen = db
        .read(|c| Ok(c.query_row("SELECT count(*) FROM places", [], |r| r.get::<_, i64>(0))?))
        .await
        .unwrap();
    let took = t0.elapsed();
    assert_eq!(seen, 0, "끝나지 않은 쓰기가 보였어요");
    assert!(took < Duration::from_millis(100), "{took:?}");

    writer.await.unwrap().unwrap();
    assert_eq!(count(&db, "places"), 1);
}

#[tokio::test]
async fn read_connections_cannot_write() {
    let (_dir, db) = fresh_db();
    let insert = "INSERT INTO places(place_id, name) VALUES (11, '본점')";
    let err = db
        .read(move |c| Ok(c.execute(insert, [])?))
        .await
        .unwrap_err();
    assert_eq!(err.code, "internal");
    let err = db
        .read_sync(move |c| Ok(c.execute(insert, [])?))
        .unwrap_err();
    assert_eq!(err.code, "internal");
    assert_eq!(count(&db, "places"), 0);
}

#[test]
fn new_epoch_ends_pc_sessions_only() {
    let (_dir, db) = fresh_db();
    let cache = SettingsCache::load(&db).unwrap();
    let old = cache.epoch();
    exec(
        &db,
        "INSERT INTO devices(device_id, kind, install_id, person, state, first_seen_at, last_seen_at)
         VALUES (51, 'pc', 'browser-test-1', '김시험', 'approved', 1, 1)",
    );
    exec(
        &db,
        "INSERT INTO sessions(session_id, token_hash, kind, scope, device_id, name, batch_id,
             created_at, last_used_at, expires_at, ended_at, ended_why)
         VALUES (1, 'h1', 'key', 'pc', 51, '김시험', NULL, 1, 1, 9, NULL, NULL),
                (2, 'h2', 'key', 'device', 51, '김시험', NULL, 1, 1, 9, NULL, NULL),
                (3, 'h3', 'key', 'batch', 51, NULL, '00000000-0000-4000-8000-000000000001', 1, 1, 9, NULL, NULL),
                (4, 'h4', 'key', 'pc', 51, '김시험', NULL, 1, 1, 9, 5, 'logout')",
    );

    let now = 1_796_360_703_000;
    let new = db
        .write_sync(move |tx| Ok(settings::new_epoch(tx, now)?))
        .unwrap();
    assert!(is_lower_hex(&new, 32), "{new}");
    assert_ne!(new, old);
    assert_eq!(
        db.read_sync(|c| Ok(settings::get_json(c, "epoch")?))
            .unwrap(),
        Some(Value::from(new.as_str()))
    );

    let ended: Vec<(i64, Option<i64>, Option<String>)> = db
        .read_sync(|c| {
            let mut st = c.prepare(
                "SELECT session_id, ended_at, ended_why FROM sessions ORDER BY session_id",
            )?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            Ok(rows.collect::<Result<_, _>>()?)
        })
        .unwrap();
    let ended: Vec<(i64, Option<i64>, Option<&str>)> = ended
        .iter()
        .map(|(id, at, why)| (*id, *at, why.as_deref()))
        .collect();
    assert_eq!(
        ended,
        [
            (1, Some(now), Some("epoch")),
            (2, None, None),
            (3, None, None),
            (4, Some(5), Some("logout")),
        ]
    );

    // 메모리 사본은 다시 읽어야 새 값이에요(이 시험은 런타임 밖이에요).
    assert_eq!(cache.epoch(), old);
    cache.reload_sync(&db).unwrap();
    assert_eq!(cache.epoch(), new);
}

/// 약속 1-10의 표를 한 번 더 적었어요: (코드, `code` 글, HTTP 상태, 기본 글).
const TABLE: [(Code, &str, u16, &str); 64] = [
    (Code::BadRequest, "bad_request", 400, "보낸 내용이 맞지 않아요"),
    (Code::BadNumber, "bad_number", 400, "번호 규칙에 안 맞는 번호가 있어요"),
    (Code::BadCarrier, "bad_carrier", 400, "통신사를 골라 주세요"),
    (Code::PhotoBad, "photo_bad", 400, "사진 파일이 맞지 않아요"),
    (
        Code::PinTooShort,
        "pin_too_short",
        400,
        "출퇴근 앱에서 비밀번호를 6자리로 바꿔 주세요",
    ),
    (Code::Unauthorized, "unauthorized", 401, "다시 로그인해 주세요"),
    (
        Code::BadCredentials,
        "bad_credentials",
        401,
        "이름이나 비밀번호가 맞지 않아요",
    ),
    (Code::Forbidden, "forbidden", 403, "이 로그인으로는 할 수 없는 일이에요"),
    (Code::NeedPerson, "need_person", 403, "이름과 비밀번호를 넣어 주세요"),
    (Code::AppTooOld, "app_too_old", 403, "앱을 업데이트해 주세요"),
    (Code::BadOrigin, "bad_origin", 403, "이 주소에서는 할 수 없어요"),
    (
        Code::DupName,
        "dup_name",
        403,
        "같은 이름이 둘 있어요. 사장님께 말해 주세요",
    ),
    (
        Code::NoPin,
        "no_pin",
        403,
        "아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서).",
    ),
    (
        Code::WeakAdminPin,
        "weak_admin_pin",
        403,
        "관리자 비밀번호가 너무 쉬워요. 출퇴근 시트 [설정] 탭의 관리자PIN을 6자리 이상으로 바꿔 주세요",
    ),
    (
        Code::DeviceOwned,
        "device_owned",
        403,
        "이 폰은 {이름} 님 폰으로 등록돼 있어요. 이름이나 폰 주인이 바뀌었으면 관리자에게 PC [설정]에서 이 폰을 [해제]해 달라고 하고, 같이 쓰는 폰이면 '공용 폰'으로 바꿔 달라고 해 주세요",
    ),
    (
        Code::DeviceRejected,
        "device_rejected",
        403,
        "관리자가 이 기기를 거절했어요. 관리자에게 말해 주세요",
    ),
    (
        Code::OwnBatch,
        "own_batch",
        403,
        "내가 등록한 묶음은 내가 확인할 수 없어요",
    ),
    (Code::NotFound, "not_found", 404, "찾을 수 없어요"),
    (
        Code::MethodNotAllowed,
        "method_not_allowed",
        405,
        "쓸 수 없는 방법이에요",
    ),
    (Code::NotWorking, "not_working", 409, "출근부터 찍어 주세요"),
    (
        Code::PlaceUnmapped,
        "place_unmapped",
        409,
        "출퇴근 매장 '{매장}'이 재고 위치와 이어지지 않았어요",
    ),
    (
        Code::BatchBlocked,
        "batch_blocked",
        409,
        "이미 재고에 있는 번호가 {n}개 있어요. 빼고 다시 등록해 주세요.",
    ),
    (
        Code::ActionBlocked,
        "action_blocked",
        409,
        "안 되는 폰이 {n}대 있어요. 빼고 다시 해 주세요.",
    ),
    (Code::BadState, "bad_state", 409, "지금 상태에서는 할 수 없어요"),
    (Code::ConfirmBlocked, "confirm_blocked", 409, "아직 확인할 수 없어요"),
    (Code::Duplicate, "duplicate", 409, "이미 있는 이름이에요"),
    (
        Code::KeyBound,
        "key_bound",
        409,
        "이 바코드는 이미 다른 모델에 붙어 있어요",
    ),
    (
        Code::CodeDiffers,
        "code_differs",
        409,
        "고른 모델이 상자에 적힌 기종과 달라요",
    ),
    (
        Code::Changed,
        "changed",
        409,
        "그사이 다른 사람이 바꿨어요. 다시 열어서 봐 주세요",
    ),
    (
        Code::NumberAlive,
        "number_alive",
        409,
        "그 번호가 다른 곳에 살아 있어요",
    ),
    (
        Code::PhotoNotWanted,
        "photo_not_wanted",
        409,
        "기다리는 사진이 아니에요",
    ),
    (Code::TooLarge, "too_large", 413, "너무 커요"),
    (
        Code::LoginLocked,
        "login_locked",
        429,
        "여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요",
    ),
    (
        Code::Internal,
        "internal",
        500,
        "서버에 문제가 생겼어요. 잠시 뒤 다시 해 주세요",
    ),
    (
        Code::AttendanceDown,
        "attendance_down",
        503,
        "출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요",
    ),
    (
        Code::NotActive,
        "not_active",
        503,
        "이 PC는 더 이상 재고 서버가 아니에요",
    ),
    (
        Code::Moving,
        "moving",
        503,
        "서버를 옮기는 중이에요. 잠시 뒤 다시 해 주세요",
    ),
    (Code::ClockWrong, "clock_wrong", 503, "서버 시계가 틀려요"),
    (
        Code::DiskLow,
        "disk_low",
        503,
        "서버 디스크가 모자라요. 사진은 나중에 다시 보내요",
    ),
    (Code::Busy, "busy", 503, "잠깐 뒤 다시 해 주세요"),
    (
        Code::SalesOff,
        "sales_off",
        409,
        "제로노트 주소가 비어 있어요. [자료]에서 주소를 넣어 주세요",
    ),
    (
        Code::SalesNoData,
        "sales_no_data",
        404,
        "아직 받은 판매 자료가 없어요. 잠시 뒤 다시 해 주세요",
    ),
    (
        Code::SalesDetailDown,
        "sales_detail_down",
        503,
        "상세를 지금 받을 수 없어요. 잠시 뒤 다시 해 주세요",
    ),
    (
        Code::BadAdminValue,
        "bad_admin_value",
        400,
        "관리 값 모양이 맞지 않아요",
    ),
    (Code::SlipBad, "slip_bad", 400, "접수 내용을 확인해 주세요"),
    (
        Code::SlipDup,
        "slip_dup",
        409,
        "이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요",
    ),
    (
        Code::SlipKeyMissing,
        "slip_key_missing",
        503,
        "접수 열쇠가 없어요. 관리자에게 알려 주세요",
    ),
    (
        Code::SeqUsedUp,
        "seq_used_up",
        409,
        "오늘 접수번호를 다 썼어요. 관리자에게 알려 주세요",
    ),
    (
        Code::LedgerNotSet,
        "ledger_not_set",
        409,
        "판매 장부가 아직 연결되지 않았어요",
    ),
    (
        Code::FormsNoKit,
        "forms_no_kit",
        404,
        "서식지 위치표가 아직 없어요. 관리자가 [자료] → [서식지]에서 넣어 주세요",
    ),
    (
        Code::FormsKitBad,
        "forms_kit_bad",
        400,
        "위치표 파일을 확인해 주세요",
    ),
    (
        Code::FormsStale,
        "forms_stale",
        409,
        "위치표가 새 판으로 바뀌었어요. 화면을 다시 열어 주세요",
    ),
    (
        Code::FormsNoForm,
        "forms_no_form",
        404,
        "이 접수는 다시 인쇄할 값이 없어요. 상담 화면에서 인쇄해 주세요",
    ),
    (
        Code::NoticeNoKit,
        "notice_no_kit",
        404,
        "안내장 문구 파일이 아직 없어요. 관리자가 [자료] → [서식지]에서 넣어 주세요",
    ),
    (
        Code::NoticeKitBad,
        "notice_kit_bad",
        400,
        "안내장 문구 파일을 확인해 주세요",
    ),
    (
        Code::PkFile,
        "pk_file",
        400,
        "폰클 [엑셀다운로드] 파일을 확인해 주세요",
    ),
    (Code::PkChoices, "choices", 400, "위치 고르기를 확인해 주세요"),
    (
        Code::PkPlanChanged,
        "pk_plan_changed",
        409,
        "그사이 바뀐 것이 있어요. 미리 보기를 다시 받아 주세요",
    ),
    (Code::PkNothing, "pk_nothing", 400, "들여올 폰이 없어요"),
    (
        Code::PkImportUsed,
        "pk_import_used",
        409,
        "이미 쓴 폰이 있어서 되돌릴 수 없어요",
    ),
    (
        Code::PriceConfChanged,
        "price_conf_changed",
        409,
        "그사이 다른 관리자가 단가표 설정을 바꿨어요. 다시 열어 주세요",
    ),
    (
        Code::PriceFile,
        "price_file",
        400,
        "단가표 엑셀 파일을 확인해 주세요",
    ),
    (
        Code::PriceNoTabs,
        "price_no_tabs",
        400,
        "시세표 서울·충청·세종 탭을 찾지 못했어요",
    ),
    (
        Code::PriceNoTable,
        "price_no_table",
        404,
        "단가표가 아직 없어요. 관리자가 [자료] → [단가표]에서 올려 주세요",
    ),
];

/// `Code`에 값을 더하고 위 표에 적지 않으면 여기서 컴파일이 안 돼요(`_`가 없어요).
fn in_table(code: Code) -> bool {
    match code {
        Code::BadRequest
        | Code::BadNumber
        | Code::BadCarrier
        | Code::PhotoBad
        | Code::PinTooShort
        | Code::Unauthorized
        | Code::BadCredentials
        | Code::Forbidden
        | Code::NeedPerson
        | Code::AppTooOld
        | Code::BadOrigin
        | Code::DupName
        | Code::NoPin
        | Code::WeakAdminPin
        | Code::DeviceOwned
        | Code::DeviceRejected
        | Code::OwnBatch
        | Code::NotFound
        | Code::MethodNotAllowed
        | Code::NotWorking
        | Code::PlaceUnmapped
        | Code::BatchBlocked
        | Code::ActionBlocked
        | Code::BadState
        | Code::ConfirmBlocked
        | Code::Duplicate
        | Code::KeyBound
        | Code::CodeDiffers
        | Code::Changed
        | Code::NumberAlive
        | Code::PhotoNotWanted
        | Code::TooLarge
        | Code::LoginLocked
        | Code::Internal
        | Code::AttendanceDown
        | Code::NotActive
        | Code::Moving
        | Code::ClockWrong
        | Code::DiskLow
        | Code::Busy
        | Code::SalesOff
        | Code::SalesNoData
        | Code::SalesDetailDown
        | Code::BadAdminValue
        | Code::SlipBad
        | Code::SlipDup
        | Code::SlipKeyMissing
        | Code::SeqUsedUp
        | Code::LedgerNotSet
        | Code::FormsNoKit
        | Code::FormsKitBad
        | Code::FormsStale
        | Code::FormsNoForm
        | Code::NoticeNoKit
        | Code::NoticeKitBad
        | Code::PkFile
        | Code::PkChoices
        | Code::PkPlanChanged
        | Code::PkNothing
        | Code::PkImportUsed
        | Code::PriceConfChanged
        | Code::PriceFile
        | Code::PriceNoTabs
        | Code::PriceNoTable => true,
    }
}

#[test]
fn api_error_body_shape() {
    let e = ApiError::of(Code::BatchBlocked)
        .msg("이미 재고에 있는 번호가 2개 있어요. 빼고 다시 등록해 주세요.")
        .with("units", json!([]));
    assert_eq!(e.status, 409);
    assert_eq!(
        e.body(),
        json!({"error": {
            "code": "batch_blocked",
            "message": "이미 재고에 있는 번호가 2개 있어요. 빼고 다시 등록해 주세요.",
            "units": [],
        }})
    );
    assert_eq!(
        ApiError::of(Code::BadRequest).field("note").body(),
        json!({"error": {"code": "bad_request", "message": "보낸 내용이 맞지 않아요", "field": "note"}})
    );
    assert_eq!(
        ApiError::of(Code::LoginLocked).retry_after(600).body(),
        json!({"error": {
            "code": "login_locked",
            "message": "여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요",
            "retry_after_s": 600,
        }})
    );

    // SQL 오류는 internal이고, SQL 글·값은 답에 넣지 않아요.
    let sql_err = Connection::open_in_memory()
        .unwrap()
        .execute("INSERT INTO no_such_table VALUES ('0000001')", [])
        .unwrap_err();
    let e = ApiError::from(sql_err);
    assert_eq!((e.status, e.code), (500, "internal"));
    let text = e.body().to_string();
    assert!(
        !text.contains("no_such_table") && !text.contains("0000001"),
        "{text}"
    );

    // Code의 모든 값이 표와 같아요.
    let mut names = HashSet::new();
    for (code, name, status, message) in TABLE {
        assert!(in_table(code));
        let e = ApiError::of(code);
        assert_eq!(
            (e.code, e.status, e.message.as_str()),
            (name, status, message)
        );
        assert!(e.extra.is_empty(), "{name}");
        assert!(names.insert(name), "{name}이 두 번 있어요");
    }
    // 2단계에서 `action_blocked`가, 판매 ①(3B Task 1)에서 판매 코드 넷이, 판매 ②(계획 A Task 6)에서 접수
    // 코드 넷이, 판매 ③(계획 A Task 3)에서 서식지 코드 넷이, 판매 ③-2(Task 1)에서 안내장 코드 둘이, 폰클
    // 들여오기에서 코드 다섯이, 판매 ④에서 단가표 코드가, 전체 점검 2차(MDOCSB-2)에서 `seq_used_up`이, 붙여넣기 입고
    // PS3에서 `changed`가, 옆 상자의 바코드(KOT3)에서 `code_differs`가 더해졌어요.
    assert_eq!(names.len(), 64);
}
