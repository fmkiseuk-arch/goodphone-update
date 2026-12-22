//! 계획 3a Task 5: 매일 사진 묶음(커서·200MB·SHA 확인해 풀기). 드라이브는 2주(정리는 입구가 해요).

use goodphone_server::backup::{full, photos};
use goodphone_server::clock;
use goodphone_server::config::Timing;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::ids;
use goodphone_server::ops;
use goodphone_server::photos::path_of;
use goodphone_server::testkit::{seed, Opts, TestServer, T0};
use rusqlite::params;
use std::fs;
use std::time::Duration;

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

/// 사진 묶음을 해요 → 드라이브에 올라간 사진들의 SHA-256(묶을 것이 없었으면 `None`).
fn sent(ts: &TestServer) -> Option<Vec<String>> {
    let m = ts
        .run(photos::run_photos(&ts.state))
        .unwrap_or_else(|e| panic!("사진 백업: {e:?}"))?;
    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 묶음");
    let bytes: Vec<u8> = folder.parts.values().flatten().copied().collect();
    let mut seen = Vec::new();
    photos::unbundle(&bytes, &mut |sha, _| {
        seen.push(sha.to_string());
        Ok(())
    })
    .expect("풀기");
    Some(seen)
}

/// 사진 파일 자리에 폴더를 두어 읽지 못하게 해요('없음'이 아닌 오류). 돌려준 함수를 부르면 다시 읽혀요.
fn lock(ts: &TestServer, sha: &str) -> impl FnOnce() {
    let path = path_of(&ts.state.cfg, sha);
    let bytes = fs::read(&path).expect("사진");
    fs::remove_file(&path).expect("지우기");
    fs::create_dir(&path).expect("폴더");
    move || {
        fs::remove_dir(&path).expect("폴더 지우기");
        fs::write(&path, bytes).expect("쓰기");
    }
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

/// 점검 GASREAL-2: 조각 올리기와 마침이 뒤의 일의 기한(진짜로는 30초)을 넘겨도 백업의 긴 기한 안이면 된 것이에요. 예전에는
/// 드라이브에 다 모였는데도 실패로 적고, 커서가 그대로라 30분 뒤 새 이름으로 처음부터 다시 올렸어요.
#[test]
fn slow_drive_still_counts_as_done() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        timing: Timing {
            door_background_deadline: Duration::from_millis(300),
            door_backup_part_deadline: Duration::from_secs(5),
            door_backup_done_deadline: Duration::from_secs(5),
            ..Timing::default()
        },
        ..Opts::default()
    });
    photo(&ts, "slow", 3000, T0 - MIN);
    let slow = Duration::from_millis(600);
    ts.door.set_delay(Some("backup_part"), None, slow);
    ts.door.set_delay(Some("backup_done"), None, slow);
    let m = ts
        .run(photos::run_photos(&ts.state))
        .unwrap_or_else(|e| panic!("사진 백업: {e:?}"))
        .expect("묶을 것이 있어요");
    let cursor = ts
        .read(|c| ops::kv_get(c, "ops_photos_cursor"))
        .expect("커서");
    assert_eq!(cursor, Some(serde_json::json!(T0 - MIN)));
    let on_drive: Vec<String> = ts
        .door
        .drive_backups()
        .into_iter()
        .map(|f| f.backup_id)
        .filter(|id| id.starts_with("photos-"))
        .collect();
    assert_eq!(on_drive, vec![m.backup_id]);
    assert_eq!(ts.door.count("backup_done"), 1);
    assert!(ts.state.core.errors().is_empty());
}

/// 점검 OPSSAFE-2: 읽지 못하는 사진 한 장(백신이 잡고 있음, 디스크의 나쁜 자리)이 다른 사진의 백업을 막지 않아요. 그 장만
/// 건너뛰고 수를 오류 표와 로그에 남겨요. 예전에는 묶음 전체가 실패해 그 뒤의 사진이 하나도 드라이브에 가지 않았어요.
#[test]
fn one_unreadable_photo_does_not_block_the_rest() {
    let ts = server();
    let st = &ts.state;
    let photo_errors = || -> Vec<i64> {
        let rows = st.core.errors();
        rows.iter()
            .filter(|r| r.code == "backup_photos")
            .map(|r| r.n)
            .collect()
    };
    let cursor = || {
        ts.read(|c| ops::kv_get(c, "ops_photos_cursor"))
            .expect("커서")
    };
    // 파일 자리에 폴더가 있으면 읽기가 '없음'이 아닌 오류로 실패해요.
    let spoil = |sha: &str| {
        let path = path_of(&st.cfg, sha);
        fs::remove_file(&path).expect("지우기");
        fs::create_dir(&path).expect("폴더");
    };
    let (a, _) = photo(&ts, "before", 1000, T0 - 3 * MIN);
    let (b, _) = photo(&ts, "broken", 1000, T0 - 2 * MIN);
    let (c, _) = photo(&ts, "after", 1000, T0 - MIN);
    spoil(&b);
    let m = ts
        .run(photos::run_photos(st))
        .unwrap_or_else(|e| panic!("사진 백업: {e:?}"))
        .expect("묶을 것이 있어요");
    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 묶음");
    let bytes: Vec<u8> = folder.parts.values().flatten().copied().collect();
    let mut seen = Vec::new();
    photos::unbundle(&bytes, &mut |sha, _| {
        seen.push(sha.to_string());
        Ok(())
    })
    .expect("풀기");
    assert_eq!(seen, vec![a, c]);
    assert_eq!(cursor(), Some(serde_json::json!(T0 - MIN)));
    assert_eq!(photo_errors(), vec![1]);
    let lines = ts.log.lines();
    let told: Vec<&String> = lines
        .iter()
        .filter(|l| l.contains("backup_photos_unreadable"))
        .collect();
    assert_eq!(told.len(), 1, "{lines:?}");
    assert!(told[0].contains("count=1"), "{told:?}");
    assert!(!told[0].contains(&b), "사진 이름은 적지 않아요: {told:?}");

    // 하나도 못 읽으면(디스크가 고장 났을 수 있어요) 된 것으로 적지 않아요. 커서도 그대로라 다음에 다시 해요.
    let (d, _) = photo(&ts, "only", 1000, T0);
    spoil(&d);
    assert!(ts.run(photos::run_photos(st)).is_err());
    assert_eq!(cursor(), Some(serde_json::json!(T0 - MIN)));
    assert_eq!(photo_errors(), vec![2]);
    let ok: Option<i64> = ts.read(|c| {
        c.query_row(
            "SELECT ok FROM backup_runs WHERE kind = 'photos' ORDER BY run_id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .expect("장부")
    });
    assert_eq!(ok, Some(0));
    // 다음 사진이 오면 그 사진은 가요.
    let (e, _) = photo(&ts, "next", 1000, T0 + MIN);
    ts.clock.add(31 * MIN);
    let m = ts
        .run(photos::run_photos(st))
        .unwrap_or_else(|e| panic!("사진 백업: {e:?}"))
        .expect("묶을 것이 있어요");
    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 묶음");
    let bytes: Vec<u8> = folder.parts.values().flatten().copied().collect();
    assert!(bytes.windows(64).any(|w| w == e.as_bytes()));
    assert_eq!(cursor(), Some(serde_json::json!(T0 + MIN)));
}

/// 검토 OPSSAFE-2: 그때만 읽지 못한 사진(백신이 잠깐 잡고 있음)을 건너뛰면 커서가 지나가고, 그 뒤의 묶음은 커서 뒤만 봐서
/// 그 사진은 끝내 드라이브에 가지 않았어요. 이제 적어 두고 다음 묶음에 먼저 넣어요. 한 번 간 것은 다시 넣지 않아요.
#[test]
fn a_photo_skipped_once_goes_with_the_next_bundle() {
    let ts = server();
    let (a, _) = photo(&ts, "before", 1000, T0 - 3 * MIN);
    let (b, _) = photo(&ts, "locked", 1000, T0 - 2 * MIN);
    let (c, _) = photo(&ts, "after", 1000, T0 - MIN);
    let unlock = lock(&ts, &b);
    assert_eq!(sent(&ts), Some(vec![a, c]));
    // 다음 날은 읽혀요. 올리기가 한 번 실패해도 잊지 않아요.
    unlock();
    ts.clock.add(DAY);
    let (d, _) = photo(&ts, "tomorrow", 1000, T0 + HOUR);
    ts.door.set_op_mode("backup_part", FakeMode::NoAnswer);
    assert!(ts.run(photos::run_photos(&ts.state)).is_err());
    ts.door.set_op_mode("backup_part", FakeMode::Normal);
    ts.clock.add(31 * MIN);
    assert_eq!(sent(&ts), Some(vec![b, d]));
    ts.clock.add(DAY);
    let (e, _) = photo(&ts, "later", 1000, T0 + DAY + HOUR);
    assert_eq!(sent(&ts), Some(vec![e]));
}

/// 검토 OPSSAFE-2: 계속 읽지 못하는 사진(디스크의 나쁜 자리)은 처음 한 번만 오류로 세요. 그 뒤로는 새 사진이 없는 날에도
/// 실패로 적지 않고(30분마다 다시 하지 않게), 남은 수만 로그에 적어요. 드라이브의 사진 묶음처럼 2주가 지나면 그만둬요.
#[test]
fn a_photo_never_readable_is_told_once_and_given_up() {
    let ts = server();
    let st = &ts.state;
    let told = || {
        let errors = st.core.errors();
        let lines = ts.log.lines();
        (
            errors.iter().map(|r| r.n).sum::<i64>(),
            lines
                .iter()
                .filter(|l| l.contains("backup_photos_unreadable count=1"))
                .count(),
        )
    };
    let (a, _) = photo(&ts, "good", 1000, T0 - 2 * MIN);
    let (b, _) = photo(&ts, "bad", 1000, T0 - MIN);
    let _locked = lock(&ts, &b);
    assert_eq!(sent(&ts), Some(vec![a]));
    assert_eq!(told(), (1, 1));
    // 다음 날: 새 사진이 없어요.
    ts.clock.add(DAY);
    assert_eq!(sent(&ts), None);
    assert_eq!(told(), (1, 1));
    // 새 사진이 오면 그것만 가고, 못 읽은 것은 계속 적어 둬요(커서가 지나갔어요).
    let skipped = || {
        ts.read(|c| ops::kv_get(c, "ops_photos_skipped"))
            .expect("건너뛴 사진")
    };
    for day in [2, 15] {
        ts.clock.set(T0 + day * DAY);
        let (c, _) = photo(&ts, &format!("day{day}"), 1000, T0 + day * DAY);
        assert_eq!(sent(&ts), Some(vec![c]));
        assert_eq!(skipped(), Some(serde_json::json!([b])));
    }
    assert_eq!(told(), (1, 3));
    ts.clock.set(T0 + 16 * DAY);
    let (c, _) = photo(&ts, "day16", 1000, T0 + 16 * DAY);
    assert_eq!(sent(&ts), Some(vec![c]));
    assert_eq!(skipped(), Some(serde_json::json!([])), "2주가 지났어요");
    assert_eq!(told(), (1, 3));
}

/// 검토 OPSSAFE-2: 건너뛴 사진이 많아 묶음의 상한에 걸리면 넣지 못한 것은 계속 적어 둬요. 커서는 뒤로 가지 않아요.
#[test]
fn skipped_photos_over_the_cap_wait_for_the_next_bundle() {
    let ts = server();
    let old: Vec<String> = (1..=3)
        .map(|n| photo(&ts, &format!("old{n}"), 1000, T0 + n).0)
        .collect();
    let (new, _) = photo(&ts, "new", 1000, T0 + 9);
    let after = T0 + 5;
    let remember = |list: &[String]| {
        let list = serde_json::json!(list);
        ts.write(|tx| ops::kv_set(tx, "ops_photos_skipped", &list, T0))
            .expect("적기");
    };
    remember(&old);
    let first = bundle(&ts, after, 2500).expect("묶음");
    assert_eq!((first.count, first.unreadable), (2, 0));
    assert_eq!(first.cursor, after, "커서는 그대로");
    assert_eq!(first.skipped, old[2..]);
    remember(&first.skipped);
    let second = bundle(&ts, after, 2500).expect("묶음");
    assert_eq!(second.count, 2);
    assert_eq!(second.cursor, T0 + 9);
    assert!(second.skipped.is_empty());
    assert!(second.bytes.windows(64).any(|w| w == old[2].as_bytes()));
    assert!(second.bytes.windows(64).any(|w| w == new.as_bytes()));
}

/// 점검 OPSSAFE-6: 사진 묶음 올리기가 하루 종일 실패해도 PC 안에는 그날 실패한 것 가운데 가장 새것 하나만 남아요(하나가
/// 200MB까지 커요). 성공한 것과 다른 날 것은 그대로예요.
#[test]
fn failed_photo_copies_of_a_day_do_not_pile_up() {
    let ts = server();
    let st = &ts.state;
    let local = st.cfg.backup_dir().join("local");
    let names = || -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(&local)
            .expect("PC 안 사본")
            .map(|d| d.expect("폴더").file_name().into_string().expect("이름"))
            .filter(|n| n.starts_with("photos-"))
            .collect();
        names.sort();
        names
    };
    let run = |at: i64, ok: bool| {
        let mode = if ok {
            FakeMode::Normal
        } else {
            FakeMode::NoAnswer
        };
        ts.door.set_op_mode("backup_part", mode);
        ts.clock.set(at);
        let (sha, _) = photo(&ts, &format!("p{at}"), 1000, at);
        assert_eq!(ts.run(photos::run_photos(st)).is_ok(), ok, "{at}");
        sha
    };
    let bad_yesterday = T0 - 24 * 60 * MIN;
    run(bad_yesterday, false);
    run(T0, true);
    let (mut last, mut sha) = (0, String::new());
    for n in 1..=3 {
        last = T0 + n * 30 * MIN;
        sha = run(last, false);
        assert_eq!(
            names(),
            [bad_yesterday, T0, last].map(goodphone_server::backup::photos_id),
            "{n}번째 실패"
        );
    }
    // 남은 것에는 그날 올리지 못한 사진이 다 있어요.
    let id = goodphone_server::backup::photos_id(last);
    let (_, bytes) = goodphone_server::backup::read_folder(&local.join(id)).expect("PC 안 사본");
    let count = photos::unbundle(&bytes, &mut |_, _| Ok(())).expect("풀기");
    assert_eq!(count, 3);
    // 그 뒤에 읽지 못하게 된 사진은 옛 묶음에만 남아 있을 수 있어요. 새 묶음이 건너뛴 사진이 있으면 지우지 않아요.
    let path = path_of(&st.cfg, &sha);
    fs::remove_file(&path).expect("지우기");
    fs::create_dir(&path).expect("폴더");
    let next = last + 30 * MIN;
    run(next, false);
    assert_eq!(
        names(),
        [bad_yesterday, T0, last, next].map(goodphone_server::backup::photos_id)
    );
    // 그 사진을 건너뛴 묶음이 한 번 올라간 뒤에는, 그 사진이 계속 안 읽혀도 실패한 것이 다시 쌓이지 않아요(검토 OPSSAFE-2).
    let done = next + 30 * MIN;
    run(done, true);
    for n in 1..=2 {
        let last = done + n * 30 * MIN;
        run(last, false);
        assert_eq!(
            names(),
            [bad_yesterday, T0, done, last].map(goodphone_server::backup::photos_id),
            "{n}번째 실패"
        );
    }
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

/// 최종 점검 LEFT-4: PC 시계가 앞서 있을 때 받은 사진이 백업되면 커서가 앞날이 돼서, 시계를 맞춘 뒤 받은 사진이 그날이 지날
/// 때까지(그 사이에 받은 것은 끝까지) 드라이브에 안 갔어요. 앞선 채로 백업까지 했어도, 하루만 앞서 있었어도(그때는 다음 날
/// 백업이 '오늘 했음'이라 하루 늦어요) 이틀 안에 넣어요. 같은 날 다시 하지 않고, 다 넣은 뒤에는 되풀이하지 않아요.
#[test]
fn photos_taken_after_the_clock_was_set_back_are_backed_up() {
    for ahead in [3 * DAY, DAY] {
        let ts = server();
        let st = &ts.state;
        ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
        let night = KST_1205 + 4 * HOUR;
        // 그 새벽의 백업: 전체 → 사진. 올린 사진들을 돌려줘요(사진 백업을 할 때가 아니면 `None`).
        let backup = |now: i64| {
            ts.clock.set(now - MIN);
            ts.run(full::run_full(st))
                .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
            ts.clock.set(now);
            if !photos::photos_due(st, now) {
                return None;
            }
            let got = sent(&ts).unwrap_or_default();
            assert!(!photos::photos_due(st, now + HOUR), "그날 안에는 다시 안 해요");
            Some(got)
        };
        // 시계가 앞선 채 낮에 한 장 받고 새벽에 백업했어요(둘 다 앞날로 적혀요).
        let (early, _) = photo(&ts, "ahead", 500, night - 14 * HOUR + ahead);
        assert_eq!(backup(night + ahead), Some(vec![early]));
        // 시계를 맞추고 그날 낮에 한 장, 다음 날 낮에 또 한 장 받았어요.
        let (first, _) = photo(&ts, "first", 600, night + 7 * HOUR);
        let mut got = backup(night + DAY).unwrap_or_default();
        let (second, _) = photo(&ts, "second", 700, night + DAY + 7 * HOUR);
        got.extend(backup(night + 2 * DAY).expect("그다음 날의 사진 백업"));
        for (what, sha) in [("첫", &first), ("둘째", &second)] {
            let n = got.iter().filter(|s| *s == sha).count();
            assert_eq!(n, 1, "{ahead}: 시계를 맞춘 뒤의 {what} 사진");
        }
        // 앞날이 지나면 새 사진이 없는 날은 올릴 것이 없어요.
        backup(night + 5 * DAY).expect("앞날이 지난 뒤의 사진 백업");
        assert_eq!(backup(night + 6 * DAY), Some(Vec::new()), "{ahead}");
    }
}

/// 되살린 서버: 커서는 되살린 사진 가운데 가장 나중 것이에요. 그 사진이 앞날에 받은 것으로 적혀 있어도(그때 PC 시계가
/// 앞섰어요) 되살린 뒤 받은 사진을 묶음에 넣어요.
#[test]
fn a_cursor_from_the_future_does_not_hide_new_photos() {
    let ts = server();
    let t = KST_1205 + 4 * HOUR;
    ts.clock.set(t);
    let future = serde_json::json!(t + 30 * DAY);
    ts.write(|tx| ops::kv_set(tx, "ops_photos_cursor", &future, t))
        .expect("앞날의 커서");
    let (sha, _) = photo(&ts, "after", 500, t - HOUR);
    assert_eq!(sent(&ts), Some(vec![sha]));
    let cursor = ts
        .read(|c| ops::kv_get(c, "ops_photos_cursor"))
        .expect("커서");
    assert!(cursor.and_then(|v| v.as_i64()).expect("커서") <= t, "커서는 지금까지만");
    ts.clock.set(t + DAY);
    assert_eq!(sent(&ts), None, "한 번만 넣어요");
}
