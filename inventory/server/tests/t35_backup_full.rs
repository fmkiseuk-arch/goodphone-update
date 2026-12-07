//! 계획 3a Task 3: 매일 전체 백업(DB 사본·gzip·4MB 조각·PC 안 7일·입구에 올리기)과 그 때.

use goodphone_server::backup::{self, full, last_run};
use goodphone_server::clock;
use goodphone_server::db::settings;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::ops;
use goodphone_server::testkit::{seed, TestServer, T0};
use rusqlite::Connection;
use serde_json::json;
use std::fs;

const MIN: i64 = 60_000;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 86_400_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;

fn epoch(ts: &TestServer) -> String {
    ts.state.settings.epoch()
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .expect("세기")
}

#[test]
fn no_backup_before_setup_done() {
    let ts = TestServer::start();
    let t = KST_1205 + 3 * HOUR + 30 * MIN;
    assert!(!full::full_due(&ts.state, t));
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    assert!(full::full_due(&ts.state, t));
}

#[test]
fn full_round_trip() {
    let ts = TestServer::start();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None), ("apple", "TESTSN0001", None)],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "다산",
        "pending",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    let m = ts
        .run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    let today = clock::kst_date(ts.state.clock.now_ms()).replace('-', "");
    assert!(m.backup_id.starts_with(&format!("db-{today}-")));
    assert!(m.backup_id.ends_with(&format!("-{}", epoch(&ts))));
    assert_eq!(m.kind, "full");
    assert_eq!(m.epoch, epoch(&ts));
    assert_eq!(m.server, ts.state.server_id);
    assert_eq!(m.base_backup_id, None);

    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 폴더");
    assert_eq!(
        folder.manifest,
        Some(serde_json::to_value(&m).expect("JSON"))
    );
    let gz: Vec<u8> = folder.parts.values().flatten().copied().collect();
    let db_bytes = backup::gunzip(&gz, 1 << 30).expect("gunzip");
    let dir = tempfile::tempdir().expect("임시 폴더");
    let copy = dir.path().join("copy.sqlite");
    fs::write(&copy, &db_bytes).expect("쓰기");
    {
        let conn = Connection::open(&copy).expect("열기");
        let check: String = conn
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .expect("확인");
        assert_eq!(check, "ok");
        let chg: i64 = conn
            .query_row("SELECT chg FROM meta", [], |r| r.get(0))
            .expect("meta");
        assert_eq!(Some(chg), m.chg_max);
        for table in ["units", "batches", "events"] {
            let live = ts.read(|c| count(c, table));
            assert_eq!(count(&conn, table), live, "{table}");
        }
        assert!(count(&conn, "units") >= 3);
    }

    let local = ts.state.cfg.backup_dir().join("local").join(&m.backup_id);
    assert!(local.join("manifest.json").is_file());
    let (m2, bytes) = backup::read_folder(&local).expect("PC 안 사본");
    assert_eq!(m2, m);
    assert!(bytes == gz, "PC 안 사본의 바이트가 올린 것과 달라요");
    // 만든 사본은 지워요.
    let work_left = fs::read_dir(ts.state.cfg.work_dir())
        .map(|d| d.count())
        .unwrap_or(0);
    assert_eq!(work_left, 0);

    let e = epoch(&ts);
    let run = ts
        .read(move |c| last_run(c, "full", &e, true))
        .expect("장부")
        .expect("성공한 full");
    assert_eq!(run.backup_id.as_deref(), Some(m.backup_id.as_str()));
    assert_eq!(run.ok, Some(true));
    assert_eq!(run.chg_max, m.chg_max);
}

#[test]
fn full_due_rules() {
    let ts = TestServer::start();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    // 첫 full 전: 바쁜 때가 아니면 언제든
    assert!(full::full_due(st, KST_1205 + 30 * MIN));
    assert!(full::full_due(st, KST_1205 + 14 * HOUR));
    assert!(!full::full_due(st, KST_1205 + 10 * HOUR));

    ts.clock.set(KST_1205 + 30 * MIN);
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    assert!(!full::full_due(st, KST_1205 + 2 * HOUR + 59 * MIN));
    assert!(!full::full_due(st, KST_1205 + 14 * HOUR));
    assert!(!full::full_due(st, KST_1205 + DAY + 2 * HOUR + 59 * MIN));
    assert!(full::full_due(st, KST_1205 + DAY + 3 * HOUR));
    assert!(!ops::busy(KST_1205 + DAY + 3 * HOUR));
    assert!(ops::busy(KST_1205 + DAY + 9 * HOUR + 45 * MIN));
    assert!(!full::full_due(st, KST_1205 + DAY + 9 * HOUR + 45 * MIN));

    // 새 판 번호는 첫 full이 없어서 바로
    ts.run(settings::rotate_epoch(st)).expect("판 번호");
    let t = KST_1205 + HOUR;
    assert!(full::full_due(st, t));

    // 입구가 답하지 않아 실패 → 30분 뒤에 다시
    ts.clock.set(t);
    ts.door.set_op_mode("backup_part", FakeMode::NoAnswer);
    assert!(ts.run(full::run_full(st)).is_err());
    assert!(!full::full_due(st, t + 29 * MIN));
    assert!(full::full_due(st, t + 31 * MIN));
}

/// 지어낸 무작위 바이트(xorshift).
fn noise(n: usize) -> Vec<u8> {
    let mut x: u64 = 0x9E37_79B9_7F4A_7C15;
    (0..n)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x >> 24) as u8
        })
        .collect()
}

#[test]
fn full_parts_4mb() {
    use base64::Engine;
    let ts = TestServer::start();
    let text = base64::engine::general_purpose::STANDARD.encode(noise(5_250_000));
    assert_eq!(text.len(), 7_000_000);
    let value = json!(text).to_string();
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('test_bulk', ?1, 0)",
            [value],
        )
    })
    .expect("넣기");
    let m = ts
        .run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    assert_eq!(m.parts.len(), 2);
    assert_eq!(m.parts[0].seq, 1);
    assert_eq!(m.parts[0].size, 4_194_304);
    assert_eq!(m.parts[1].seq, 2);
    assert_eq!(m.total_size, m.parts[0].size + m.parts[1].size);
    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 폴더");
    assert_eq!(folder.parts.len(), 2);
}

#[test]
fn local_copies_7_days() {
    let ts = TestServer::start();
    let e = epoch(&ts);
    let local = ts.state.cfg.backup_dir().join("local");
    let old = local.join(format!("db-20261127-030000-{e}"));
    let kept = local.join(format!("db-20261129-030000-{e}"));
    for dir in [&old, &kept] {
        fs::create_dir_all(dir).expect("폴더");
        fs::write(dir.join("part-00001"), b"x").expect("쓰기");
    }
    let now = KST_1205 + 12 * HOUR;
    assert_eq!(full::prune_local(&ts.state, now).expect("정리"), 1);
    assert!(!old.exists());
    assert!(kept.exists());

    // delta는 manifest.json의 created_at으로 봐요.
    let delta_old = local.join(format!("delta-{e}-A"));
    let delta_new = local.join(format!("delta-{e}-B"));
    for (dir, at) in [(&delta_old, now - 8 * DAY), (&delta_new, now - DAY)] {
        fs::create_dir_all(dir).expect("폴더");
        fs::write(
            dir.join("manifest.json"),
            json!({"created_at": at}).to_string(),
        )
        .expect("쓰기");
    }
    assert_eq!(full::prune_local(&ts.state, now).expect("정리"), 1);
    assert!(!delta_old.exists());
    assert!(delta_new.exists());
    assert!(kept.exists());
}

#[test]
fn upload_failure_recorded() {
    let ts = TestServer::start();
    let e = epoch(&ts);
    ts.door.set_op_mode(
        "backup_done",
        FakeMode::Raw(json!({"ok": false, "code": "internal", "msg": "x", "now": 0})),
    );
    assert!(ts.run(full::run_full(&ts.state)).is_err());
    let run = ts
        .read(move |c| last_run(c, "full", &e, false))
        .expect("장부")
        .expect("시도한 full");
    assert_eq!(run.ok, Some(false));
    assert!(run.finished_at.is_some());
    let code: Option<String> = ts.read(|c| {
        c.query_row(
            "SELECT error_code FROM backup_runs ORDER BY run_id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .expect("장부")
    });
    assert_eq!(code.as_deref(), Some("unreachable"));
    assert!(ts
        .state
        .core
        .errors()
        .iter()
        .any(|r| r.code == "backup_full"));
}
