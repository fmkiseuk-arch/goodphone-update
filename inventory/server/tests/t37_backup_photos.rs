//! 계획 3a Task 5: 매일 사진 묶음(커서·200MB·SHA 확인해 풀기). 드라이브는 2주(정리는 입구가 해요).

use goodphone_server::backup::{full, photos};
use goodphone_server::clock;
use goodphone_server::ids;
use goodphone_server::ops;
use goodphone_server::photos::path_of;
use goodphone_server::testkit::{seed, Opts, TestServer, T0};
use rusqlite::params;
use std::fs;

const MIN: i64 = 60_000;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 86_400_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;

fn server() -> TestServer {
    TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    })
}

/// 받은 사진 하나를 파일과 `photos` 줄로 바로 넣어요 → SHA-256.
fn photo(ts: &TestServer, tag: &str, len: usize, received_at: i64) -> (String, Vec<u8>) {
    let bytes = seed::jpeg(tag, len);
    let sha = ids::sha256_hex(&bytes);
    let path = path_of(&ts.state.cfg, &sha);
    fs::create_dir_all(path.parent().expect("폴더")).expect("폴더");
    fs::write(&path, &bytes).expect("쓰기");
    let (s, n) = (sha.clone(), bytes.len() as i64);
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO photos(sha256, size, received_at, wanted_since) VALUES (?1, ?2, ?3, ?3)",
            params![s, n, received_at],
        )
    })
    .expect("사진 줄");
    (sha, bytes)
}

fn bundle(ts: &TestServer, after: i64, max: u64) -> Option<photos::Bundle> {
    let cfg = ts.state.cfg.clone();
    ts.read(move |c| photos::bundle(&cfg, c, after, max))
        .expect("묶기")
}

#[test]
fn bundle_round_trip() {
    let ts = server();
    let (a, a_bytes) = photo(&ts, "first", 3000, T0);
    let (b, b_bytes) = photo(&ts, "second", 2000, T0 + 1000);
    let got = bundle(&ts, 0, 209_715_200).expect("묶음");
    assert_eq!(got.count, 2);
    assert_eq!(got.cursor, T0 + 1000);
    assert!(got.bytes.starts_with(photos::BUNDLE_MAGIC));

    let mut seen: Vec<(String, Vec<u8>)> = Vec::new();
    let n = photos::unbundle(&got.bytes, &mut |sha, bytes| {
        seen.push((sha.to_string(), bytes.to_vec()));
        Ok(())
    })
    .expect("풀기");
    assert_eq!(n, 2);
    assert_eq!(seen.len(), 2);
    assert!(seen[0] == (a.clone(), a_bytes), "첫 사진이 달라요");
    assert!(seen[1] == (b, b_bytes), "둘째 사진이 달라요");

    // 둘째 사진의 바이트 하나를 바꾸면 첫 사진만 넣어요.
    let mut broken = got.bytes.clone();
    let last = broken.len() - 1;
    broken[last] ^= 0xFF;
    let mut puts = Vec::new();
    let n = photos::unbundle(&broken, &mut |sha, _| {
        puts.push(sha.to_string());
        Ok(())
    })
    .expect("풀기");
    assert_eq!(n, 1);
    assert_eq!(puts, vec![a]);

    // 머리가 틀리면 bundle_shape
    let code = photos::unbundle(b"GPPB2\n", &mut |_, _| Ok(()))
        .err()
        .map(|e| e.code());
    assert_eq!(code.as_deref(), Some("bundle_shape"));
    // 줄이 잘리면 bundle_shape
    let cut = &got.bytes[..got.bytes.len() - 10];
    let code = photos::unbundle(cut, &mut |_, _| Ok(()))
        .err()
        .map(|e| e.code());
    assert_eq!(code.as_deref(), Some("bundle_shape"));
}

#[test]
fn cursor_and_cap() {
    let ts = server();
    photo(&ts, "one", 1000, T0 + 1);
    let (two, _) = photo(&ts, "two", 1000, T0 + 2);
    let (three, _) = photo(&ts, "three", 1000, T0 + 3);
    let first = bundle(&ts, 0, 2500).expect("묶음");
    assert_eq!(first.count, 2);
    assert_eq!(first.cursor, T0 + 2);
    assert!(!first.bytes.windows(64).any(|w| w == three.as_bytes()));
    assert!(first.bytes.windows(64).any(|w| w == two.as_bytes()));
    let second = bundle(&ts, first.cursor, 2500).expect("묶음");
    assert_eq!(second.count, 1);
    assert_eq!(second.cursor, T0 + 3);
    assert!(second.bytes.windows(64).any(|w| w == three.as_bytes()));
    assert!(bundle(&ts, T0 + 3, 2500).is_none());
    // 첫 사진은 상한보다 커도 넣어요.
    let big = bundle(&ts, 0, 10).expect("묶음");
    assert_eq!(big.count, 1);
    // 파일이 없는 사진은 건너뛰어요.
    let (gone, _) = photo(&ts, "gone", 1000, T0 + 4);
    fs::remove_file(path_of(&ts.state.cfg, &gone)).expect("지우기");
    assert!(bundle(&ts, T0 + 3, 2500).is_none());
}

/// 같은 때에 받은 사진은 상한에서 나누지 않아요(나누면 다음 묶음의 `received_at > 커서`가 남은 것을 건너뛰어요).
#[test]
fn same_time_photos_stay_together() {
    let ts = server();
    photo(&ts, "early", 1000, T0 + 1);
    photo(&ts, "tie-a", 1000, T0 + 2);
    photo(&ts, "tie-b", 1000, T0 + 2);
    let first = bundle(&ts, 0, 2500).expect("묶음");
    assert_eq!(first.count, 1, "같은 때의 무리를 나누지 않아요");
    assert_eq!(first.cursor, T0 + 1);
    let second = bundle(&ts, first.cursor, 2500).expect("묶음");
    assert_eq!(second.count, 2);
    assert_eq!(second.cursor, T0 + 2);
    // 첫 무리는 상한보다 커도 다 넣어요.
    let whole = bundle(&ts, T0 + 1, 10).expect("묶음");
    assert_eq!(whole.count, 2);
}

#[test]
fn run_photos_uploads_and_advances() {
    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    let t = KST_1205 + 4 * HOUR;
    ts.clock.set(t);
    photo(&ts, "p1", 1500, t - 2 * HOUR);
    photo(&ts, "p2", 1500, t - HOUR);
    assert!(!photos::photos_due(st, t + MIN), "오늘 full 전");
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    assert!(photos::photos_due(st, t + MIN));
    ts.clock.set(t + MIN);
    let m = ts
        .run(photos::run_photos(st))
        .unwrap_or_else(|e| panic!("사진 묶음: {e:?}"))
        .expect("새 사진이 있어요");
    let today = clock::kst_date(t).replace('-', "");
    assert!(m.backup_id.starts_with(&format!("photos-{today}-")));
    assert_eq!(m.kind, "photos");
    assert_eq!(m.chg_max, None);
    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 사진 묶음");
    assert!(folder.manifest.is_some());
    let cursor = ts
        .read(|c| ops::kv_get(c, "ops_photos_cursor"))
        .expect("커서");
    assert_eq!(cursor, Some(serde_json::json!(t - HOUR)));
    assert!(st
        .cfg
        .backup_dir()
        .join("local")
        .join(&m.backup_id)
        .join("manifest.json")
        .is_file());
    assert!(!photos::photos_due(st, t + 2 * HOUR), "오늘 했어요");

    // 다음 날 새 사진이 없으면 Ok(None)
    ts.clock.set(t + DAY);
    let none = ts
        .run(photos::run_photos(st))
        .unwrap_or_else(|e| panic!("사진 묶음: {e:?}"));
    assert!(none.is_none());
}

#[test]
fn photos_wait_for_full() {
    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    let t = KST_1205 + 4 * HOUR;
    ts.clock.set(t);
    assert!(!photos::photos_due(st, t), "오늘 full이 없어요");
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    assert!(photos::photos_due(st, t + MIN));
    assert!(ops::busy(KST_1205 + 10 * HOUR));
    assert!(!photos::photos_due(st, KST_1205 + 10 * HOUR), "바쁜 때");
    // 어제의 full로는 안 해요.
    assert!(!photos::photos_due(st, t + DAY));

    // 실패한 시도는 30분 뒤에 다시
    ts.door.set_op_mode(
        "backup_part",
        goodphone_server::door::fake::FakeMode::NoAnswer,
    );
    photo(&ts, "p1", 1500, t - HOUR);
    ts.clock.set(t + MIN);
    assert!(ts.run(photos::run_photos(st)).is_err());
    assert!(!photos::photos_due(st, t + 20 * MIN));
    assert!(photos::photos_due(st, t + 32 * MIN));
    let cursor = ts
        .read(|c| ops::kv_get(c, "ops_photos_cursor"))
        .expect("커서");
    assert_eq!(cursor, None, "실패하면 커서를 옮기지 않아요");
    assert!(st.core.errors().iter().any(|r| r.code == "backup_photos"));
}
