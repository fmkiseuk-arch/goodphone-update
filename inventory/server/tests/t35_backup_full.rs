//! 계획 3a Task 3: 매일 전체 백업(DB 사본·gzip·4MB 조각·PC 안 7일·입구에 올리기)과 그 때.

use goodphone_server::backup::{self, full, last_run, photos};
use goodphone_server::clock;
use goodphone_server::db::settings;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::ops;
use goodphone_server::testkit::{seed, Opts, TestServer, T0};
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

/// 점검 LONGRUN-4 · SRVCORE-2: 서버 PC 시계가 이틀 앞섰을 때 한 백업이 장부에 앞날로 남아도, 시계가 맞은 뒤의 백업을 막지
/// 않아요. 그 앞날 줄이 늘 '마지막'으로 남아 30초마다(뒤의 일 시계마다) 끝없이 올리지도 않아요.
#[test]
fn a_run_dated_ahead_does_not_block_or_loop() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    let run = |at: i64| {
        ts.clock.set(at);
        ts.run(full::run_full(st))
            .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    };
    let ahead = KST_1205 + 2 * DAY + 4 * HOUR;
    run(ahead);
    ts.run(photos::run_photos(st)).expect("사진 백업");
    // 시계가 맞았어요(진짜 날의 03:00 뒤).
    let t = KST_1205 + 4 * HOUR;
    ts.clock.set(t);
    assert!(full::full_due(st, t), "앞날 줄이 오늘 백업을 막지 않아요");
    assert!(!photos::photos_due(st, t), "오늘 전체가 먼저예요");
    run(t);
    assert!(photos::photos_due(st, t + MIN));
    ts.clock.set(t + MIN);
    ts.run(photos::run_photos(st)).expect("사진 백업");
    for later in [MIN, 31 * MIN, 5 * HOUR, 12 * HOUR] {
        assert!(!full::full_due(st, t + later), "전체 {later}");
        assert!(!photos::photos_due(st, t + MIN + later), "사진 {later}");
    }
    // 다음 날은 평소대로예요(앞날 줄의 그날이 와도 같아요).
    for day in [1, 2] {
        let next = KST_1205 + day * DAY + 3 * HOUR;
        assert!(full::full_due(st, next), "{day}일 뒤");
        run(next);
        assert!(!full::full_due(st, next + 5 * HOUR), "{day}일 뒤 한 번만");
    }
    // 앞날로 실패한 줄도 30분 쉼을 늘리지 않아요. 진짜 실패의 30분 쉼은 그대로예요.
    ts.door.set_op_mode("backup_part", FakeMode::NoAnswer);
    let t = KST_1205 + 3 * DAY + 4 * HOUR;
    ts.clock.set(t + 2 * DAY);
    assert!(ts.run(full::run_full(st)).is_err());
    assert!(full::full_due(st, t));
    ts.clock.set(t);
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

/// 점검 OPSSAFE-6: 올리기가 며칠 계속 실패해도 PC 안 사본이 30분마다 하나씩 쌓이지 않아요. 그날 실패한 것은 가장 새것
/// 하나만 남아요. 성공한 것과 다른 날 것은 그대로고, 새 사본을 다 쓰지 못했으면 옛것을 지우지 않아요.
#[test]
fn failed_copies_of_a_day_do_not_pile_up() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let st = &ts.state;
    let e = epoch(&ts);
    let local = st.cfg.backup_dir().join("local");
    let id_at = |at: i64| backup::full_id(at, &e);
    let names = || -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(&local)
            .expect("PC 안 사본")
            .map(|d| d.expect("폴더").file_name().into_string().expect("이름"))
            .collect();
        names.sort();
        names
    };
    let run = |at: i64, ok: bool| {
        ts.door.set_op_mode(
            "backup_part",
            if ok {
                FakeMode::Normal
            } else {
                FakeMode::NoAnswer
            },
        );
        ts.clock.set(at);
        assert_eq!(ts.run(full::run_full(st)).is_ok(), ok, "{at}");
    };
    // 어제: 실패 하나와 성공 하나.
    let (bad_yesterday, ok_yesterday) = (KST_1205 - 20 * HOUR, KST_1205 - 19 * HOUR);
    run(bad_yesterday, false);
    run(ok_yesterday, true);
    // 오늘: 성공 하나 뒤에 30분마다 세 번 실패해요.
    let ok_today = KST_1205 + 3 * HOUR;
    run(ok_today, true);
    let mut last = 0;
    for n in 1..=3 {
        last = ok_today + n * 30 * MIN;
        run(last, false);
        assert_eq!(
            names(),
            [bad_yesterday, ok_yesterday, ok_today, last].map(id_at),
            "{n}번째 실패"
        );
    }
    // 남은 것은 온전한 사본이에요.
    let (m, bytes) = backup::read_folder(&local.join(id_at(last))).expect("PC 안 사본");
    assert_eq!(m.total_size, bytes.len() as u64);
    // 새 사본을 쓰지 못했으면(폴더 자리에 파일이 있어요) 옛것이 그대로예요.
    let blocked = last + 30 * MIN;
    fs::write(local.join(id_at(blocked)), b"x").expect("막기");
    run(blocked, false);
    assert!(local.join(id_at(last)).join("manifest.json").is_file());
}
