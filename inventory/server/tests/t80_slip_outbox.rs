//! 판매 ② 계획 A Task 7: 바깥 보내기(다시 넣기 간격·오래된 것부터·한 번에 5개) · 멈춤 알림 · 장부 목록 매일
//! 받기(약속 0-3 · 4-6). 손님·장부 값은 모두 지어낸 것이에요.

use goodphone_server::backup::full;
use goodphone_server::db::settings;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::jobs;
use goodphone_server::restore;
use goodphone_server::slip::row::COLS;
use goodphone_server::slip::{lists, names};
use goodphone_server::testkit::{seed, Opts, Resp, TestServer, T0};
use rusqlite::params;
use serde_json::{json, Value};
use std::fs;
use std::sync::Arc;
use std::time::{Duration, Instant};

const KIM: (&str, &str) = ("김시험", "0420");
const SEC: Duration = Duration::from_secs(1);
const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;

fn heads() -> Vec<&'static str> {
    let mut h = vec!["순번", "줄"];
    h.extend(COLS);
    h
}

/// 장부 머리글 · 대리점 `SK|AB` · 매장 이름표 · 명단 사본.
fn prepare(ts: &TestServer) {
    ts.door.set_ledger(&heads(), &[]);
    let cd = seed::place_id(ts, "창동");
    let roster = json!({
        "at": T0,
        "staff": [{"name": "김시험", "home_store": "창동", "test": false, "gen": "g1", "dup": false}],
        "stores": ["창동"]
    });
    ts.write(|tx| {
        names::put_kind(tx, "agency", &[("SK|AB".into(), "AB".into())], T0)?;
        names::put_kind(tx, "store", &[(cd.to_string(), "창동점".into())], T0)?;
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('roster', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![roster.to_string(), T0],
        )
    })
    .unwrap();
}

/// 접수를 보낼 수 있는 서버와 출근한 직원의 열쇠.
fn server() -> (TestServer, String) {
    let ts = TestServer::start();
    prepare(&ts);
    ts.work_today(KIM.0, "창동");
    let tok = ts.login(KIM.0, KIM.1);
    (ts, tok)
}

fn server_at(now_ms: i64) -> TestServer {
    TestServer::start_with(Opts {
        now_ms,
        jobs: false,
        ..Opts::default()
    })
}

/// 검사 정답 파일의 바른 몸(새 `req`, 일련번호만 바꿔요).
fn body(serial: &str) -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = all["base"].clone();
    b["req"] = json!(goodphone_server::ids::new_uuid_v4());
    b["deal"]["serial"] = json!(serial);
    b
}

/// 접수 한 건(저장돼야 해요) → 접수번호.
fn post(ts: &TestServer, tok: &str, serial: &str) -> String {
    let r: Resp = ts
        .http()
        .with_token(tok)
        .post("/api/v1/slips", &body(serial));
    assert_eq!(r.status, 200, "{} {}", r.code(), r.json());
    r.json()["slip"]["no"].as_str().unwrap().to_string()
}

/// 저장된 접수(만든 차례): (번호, rid, 장부 상태, 실패 수).
fn slips(ts: &TestServer) -> Vec<(String, String, String, i64)> {
    ts.read(|c| {
        let mut s = c
            .prepare(
                "SELECT s.no, s.rid, s.ledger_state, COALESCE(o.tries, 0) FROM slips s
                 LEFT JOIN slip_out o ON o.slip_id = s.slip_id ORDER BY s.slip_id",
            )
            .unwrap();
        s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    })
}

fn adds(ts: &TestServer) -> usize {
    ts.door.count("ledger_add")
}

fn stuck_alerts(ts: &TestServer) -> Vec<Option<i64>> {
    ts.door
        .alerts()
        .into_iter()
        .filter(|(code, _, _)| code == "ledger_stuck")
        .map(|(_, name, n)| {
            assert_eq!(name, None);
            n
        })
        .collect()
}

/// 장부 줄들의 B칸(rid), 넣은 차례.
fn ledger_rids(ts: &TestServer) -> Vec<String> {
    ts.door
        .ledger_rows()
        .iter()
        .map(|r| r["줄"].as_str().unwrap().to_string())
        .collect()
}

/// 관리자가 장부를 연결했다는 설정(Task 8의 `PUT /ledger`가 적어요).
fn mark_ledger_set(ts: &TestServer) {
    ts.write(|tx| {
        settings::set_json(
            tx,
            lists::SET_KEY,
            &json!({"tab": "굳폰", "title": "가짜 판매 장부", "set_at": T0, "missing": []}),
        )
    })
    .unwrap();
}

fn lists_at(ts: &TestServer) -> Option<i64> {
    ts.read(|c| lists::raw(c).unwrap().map(|(at, _)| at))
}

/// 서버 로그에서 `word`로 끝나는 줄 수.
fn logged(ts: &TestServer, word: &str) -> usize {
    ts.state
        .log
        .lines()
        .iter()
        .filter(|l| l.ends_with(word))
        .count()
}

fn wait_until(limit: Duration, f: impl Fn() -> bool) -> bool {
    let until = Instant::now() + limit;
    while Instant::now() < until {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    f()
}

#[test]
fn retry_backoff_steps() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 1000);
    post(&ts, &tok, "4812301");
    assert_eq!(adds(&ts), 1, "접수 때 한 번");
    assert_eq!(slips(&ts)[0].3, 1);
    ts.tick();
    assert_eq!(adds(&ts), 1, "30초 전에는 다시 부르지 않아요");
    let gaps = [30, 60, 120, 240, 480, 600, 600];
    for (i, gap) in gaps.iter().enumerate() {
        ts.advance(SEC * (gap - 1));
        assert!(!ts.tick().contains(&"slips"), "{gap}초 간격의 1초 전");
        assert_eq!(adds(&ts), i + 1, "{gap}초 간격의 1초 전");
        ts.advance(SEC);
        assert!(ts.tick().contains(&"slips"), "{gap}초 간격");
        assert_eq!(adds(&ts), i + 2, "{gap}초 간격");
        assert_eq!(slips(&ts)[0].3, i64::try_from(i).unwrap() + 2);
    }
    assert_eq!(slips(&ts)[0].2, "wait");
}

#[test]
fn unset_retries_every_10_min() {
    let (ts, tok) = server();
    ts.door.ledger_unset();
    post(&ts, &tok, "4812302");
    assert_eq!(adds(&ts), 1);
    for n in 2..5 {
        ts.advance(SEC * 599);
        ts.tick();
        assert_eq!(adds(&ts), n - 1, "10분 전");
        ts.advance(SEC);
        ts.tick();
        assert_eq!(adds(&ts), n, "10분");
    }
    let s = &slips(&ts)[0];
    assert_eq!((s.2.as_str(), s.3), ("wait", 4));
}

#[test]
fn recovers_and_sends_oldest_first() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 3);
    for serial in ["4812303", "4812304", "4812305"] {
        post(&ts, &tok, serial);
        ts.advance(SEC);
    }
    assert!(ts.door.ledger_rows().is_empty());
    ts.advance(SEC * 60);
    assert!(ts.tick().contains(&"slips"));
    let all = slips(&ts);
    assert!(all.iter().all(|s| s.2 == "sent"), "{all:?}");
    let rids: Vec<String> = all.iter().map(|s| s.1.clone()).collect();
    assert_eq!(ledger_rids(&ts), rids, "만든 차례대로");
    assert_eq!(adds(&ts), 6);
}

/// 한 번 실패하면 그 tick의 나머지는 보내지 않아요(장부 차례를 지키고 입구를 두드리지 않게).
#[test]
fn one_failure_stops_the_round() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 1000);
    for serial in ["4812306", "4812307", "4812308"] {
        post(&ts, &tok, serial);
    }
    assert_eq!(adds(&ts), 3);
    ts.advance(SEC * 60);
    ts.tick();
    assert_eq!(adds(&ts), 4, "첫 실패에서 멈춰요");
    let tries: Vec<i64> = slips(&ts).iter().map(|s| s.3).collect();
    assert_eq!(tries, [2, 1, 1]);
}

/// 다시 넣기 실패·멈춤 알림 표시는 직원이 한 일로 세지 않아요: 바뀜 번호(10분 백업)와 쓰기 수(밤 업데이트의
/// 조용함)가 그대로예요. 장부가 오래 끊겨 접수가 쌓여도 업데이트·백업이 밀리지 않게요(마지막 점검 1).
#[test]
fn retry_bookkeeping_is_not_a_staff_write() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 1000);
    post(&ts, &tok, "4812325");
    post(&ts, &tok, "4812326");
    let chg = || {
        ts.read(|c| {
            c.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        })
    };
    let before = (chg(), ts.state.db.write_count());
    for _ in 0..4 {
        ts.advance(SEC * 600);
        ts.tick();
    }
    assert!(adds(&ts) >= 6, "다시 넣기를 했어요");
    assert_eq!(stuck_alerts(&ts), [Some(2)], "멈춤 알림도 했어요");
    assert_eq!(
        slips(&ts).iter().map(|s| s.3).sum::<i64>(),
        i64::try_from(adds(&ts)).unwrap()
    );
    assert_eq!((chg(), ts.state.db.write_count()), before);
}

/// PC 시계가 며칠 앞서 있을 때 못 넣은 접수도 시계가 바로잡히면 다음 차례에 넣어요. 그때 적은 '다시 할 때'는 그날이
/// 와야 되던 때라, 접수가 며칠 동안 장부에서 빠져 있었어요(셋째 점검 SEAMSRV-1).
#[test]
fn wrong_future_clock_does_not_hold_the_ledger() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 1000);
    post(&ts, &tok, "4812330");
    ts.advance(SEC * 86_400 * 5);
    ts.tick();
    assert_eq!(slips(&ts)[0].3, 2, "앞선 시계로 한 번 더 못 넣었어요");
    ts.clock.add(-(5 * 86_400_000) + 120_000);
    ts.door.ledger_fail("ledger_busy", 0);
    ts.tick();
    assert_eq!(ts.door.ledger_rows().len(), 1);
    assert_eq!(slips(&ts)[0].2, "sent");
}

#[test]
fn per_tick_cap_5() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 8);
    for i in 0..8 {
        post(&ts, &tok, &format!("48123{}", 10 + i));
    }
    ts.advance(SEC * 60);
    ts.tick();
    assert_eq!(ts.door.ledger_rows().len(), 5, "첫 tick에 5건");
    ts.tick();
    assert_eq!(ts.door.ledger_rows().len(), 8);
    let rids: Vec<String> = slips(&ts).iter().map(|s| s.1.clone()).collect();
    assert_eq!(ledger_rids(&ts), rids);
}

#[test]
fn stuck_alert_once() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 1000);
    post(&ts, &tok, "4812320");
    post(&ts, &tok, "4812321");
    ts.advance(SEC * 599);
    ts.tick();
    assert!(stuck_alerts(&ts).is_empty(), "10분 전");
    ts.advance(SEC);
    assert!(ts.tick().contains(&"ledger_stuck"));
    assert_eq!(stuck_alerts(&ts), [Some(2)]);
    ts.advance(SEC * 60);
    assert!(!ts.tick().contains(&"ledger_stuck"));
    assert_eq!(stuck_alerts(&ts), [Some(2)], "알린 것은 다시 알리지 않아요");
    post(&ts, &tok, "4812322");
    ts.advance(SEC * 600);
    ts.tick();
    assert_eq!(stuck_alerts(&ts), [Some(2), Some(3)], "n은 지금 멈춘 수");
}

#[test]
fn stuck_alert_retried_when_door_fails() {
    let (ts, tok) = server();
    ts.door.ledger_fail("ledger_busy", 1000);
    post(&ts, &tok, "4812323");
    ts.door.set_op_mode("alert", FakeMode::NoAnswer);
    ts.advance(SEC * 600);
    ts.tick();
    assert!(stuck_alerts(&ts).is_empty());
    ts.door.set_op_mode("alert", FakeMode::Normal);
    ts.advance(SEC * 30);
    ts.tick();
    assert_eq!(
        stuck_alerts(&ts),
        [Some(1)],
        "못 알린 것은 다음 tick에 다시"
    );
}

/// 2차 점검 FLOWS-2: 입구가 받았지만 보내지 못했다고(`sent: false`, 하루 상한 · 텔레그램 실패) 답하면 알린 것으로
/// 적지 않고 다시 해요. 같은 답이 30초마다 오가지 않게 10분 뒤에 다시 물어요.
#[test]
fn stuck_alert_unsent_is_retried() {
    let (ts, tok) = server();
    let alerted_at = |ts: &TestServer| -> Vec<Option<i64>> {
        ts.read(|c| {
            c.prepare(
                "SELECT o.alerted_at FROM slips s LEFT JOIN slip_out o ON o.slip_id = s.slip_id
                 ORDER BY s.created_at",
            )
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
        })
    };
    ts.door.ledger_fail("ledger_busy", 1000);
    post(&ts, &tok, "4812325");
    ts.door.set_alert_sent(false);
    ts.advance(SEC * 600);
    assert!(ts.tick().contains(&"ledger_stuck"));
    assert_eq!(stuck_alerts(&ts), [Some(1)], "입구에 물어봤어요");
    assert_eq!(
        alerted_at(&ts),
        [None],
        "보내지 못했으면 알린 때를 적지 않아요"
    );
    ts.door.set_alert_sent(true);
    ts.advance(SEC * 30);
    assert!(!ts.tick().contains(&"ledger_stuck"));
    assert_eq!(stuck_alerts(&ts), [Some(1)], "10분 안에는 다시 묻지 않아요");
    ts.advance(SEC * 570);
    assert!(ts.tick().contains(&"ledger_stuck"));
    assert_eq!(
        stuck_alerts(&ts),
        [Some(1), Some(1)],
        "보내지 못한 것은 10분 뒤에 다시"
    );
    assert!(alerted_at(&ts)[0].is_some());
    ts.advance(SEC * 600);
    ts.tick();
    assert_eq!(stuck_alerts(&ts).len(), 2, "보낸 뒤로는 다시 알리지 않아요");
}

#[test]
fn sent_never_resent() {
    let (ts, tok) = server();
    post(&ts, &tok, "4812324");
    assert_eq!(slips(&ts)[0].2, "sent");
    assert_eq!(adds(&ts), 1);
    for _ in 0..3 {
        ts.advance(SEC * 1200);
        assert!(!ts.tick().contains(&"slips"));
    }
    assert_eq!(adds(&ts), 1);
    assert_eq!(ts.door.ledger_rows().len(), 1);
    assert!(stuck_alerts(&ts).is_empty());
}

#[test]
fn lists_daily_at_0930() {
    let ts = server_at(KST_1205 + 9 * HOUR + 29 * MIN);
    ts.door.set_ledger(&heads(), &[]);
    ts.door
        .set_ledger_lists(json!({"plans": {"heads": ["요금제"], "cols": [["5G 시험"]]}, "devices": [], "agencies": [["SK", "AB"]]}));
    mark_ledger_set(&ts);
    assert!(!ts.tick().contains(&"ledger_lists"), "09:29");
    assert_eq!(ts.door.count("ledger_lists"), 0);
    ts.advance(SEC * 120);
    assert!(ts.tick().contains(&"ledger_lists"), "09:31");
    assert!(wait_until(Duration::from_secs(10), || lists_at(&ts).is_some()));
    assert_eq!(lists_at(&ts), Some(KST_1205 + 9 * HOUR + 31 * MIN));
    assert_eq!(ts.door.count("ledger_lists"), 1);
    ts.advance(SEC * 3600 * 5);
    assert!(
        !ts.tick().contains(&"ledger_lists"),
        "같은 날 다시 안 받아요"
    );
    assert_eq!(ts.door.count("ledger_lists"), 1);
    ts.advance(SEC * 3600 * 19);
    assert!(ts.tick().contains(&"ledger_lists"), "다음 날 09:31");
    assert!(wait_until(Duration::from_secs(10), || ts
        .door
        .count("ledger_lists")
        == 2));
}

#[test]
fn lists_not_fetched_when_unset() {
    let ts = server_at(KST_1205 + 9 * HOUR + 31 * MIN);
    ts.door.set_ledger(&heads(), &[]);
    assert!(!ts.tick().contains(&"ledger_lists"));
    ts.advance(SEC * 3600);
    ts.tick();
    assert_eq!(ts.door.count("ledger_lists"), 0);
    assert_eq!(lists_at(&ts), None);
}

/// 받기가 실패하면 10분 뒤에 다시(그 사이 tick은 부르지 않아요).
#[test]
fn lists_failed_retries_after_10_min() {
    let ts = server_at(KST_1205 + 9 * HOUR + 31 * MIN);
    ts.door.ledger_unset();
    mark_ledger_set(&ts);
    assert!(ts.tick().contains(&"ledger_lists"));
    // 받기의 답까지 다 처리된(실패를 적은) 뒤에 시계를 옮겨요. 입구가 요청을 받은 것만 보고 옮기면, 옮긴 뒤에
    // 처리된 답의 구글 시각이 옮긴 만큼의 '구글 차이'로 잡혀 서버 시계가 그만큼 뒤로 가요(윈도우 CI에서 가끔 깨졌어요).
    assert!(wait_until(Duration::from_secs(10), || logged(
        &ts,
        "ledger_lists_failed"
    ) == 1));
    ts.advance(SEC * 599);
    assert!(!ts.tick().contains(&"ledger_lists"));
    ts.advance(SEC);
    assert!(ts.tick().contains(&"ledger_lists"));
    assert!(wait_until(Duration::from_secs(10), || ts
        .door
        .count("ledger_lists")
        == 2));
    assert_eq!(lists_at(&ts), None);
}

/// 접수번호의 뒤쪽(그날 차례).
fn seq_of(no: &str) -> i64 {
    no.rsplit_once('-').unwrap().1.parse().unwrap()
}

/// 최종 점검 NEWEYE-1: 되돌리기 · 되살리기 뒤의 DB는 그 앞에 낸 접수를 몰라서, 이미 카톡으로 오간 접수번호를 다른 손님에게
/// 다시 줬어요. 판 번호가 바뀌면 그날 번호를 넉넉히 건너뛰어요. 그 뒤로는 하나씩이고, 다음 날은 0001부터예요.
#[test]
fn numbers_shown_before_a_rollback_or_restore_are_not_reused() {
    // 되돌리기: 시작 프로그램이 업데이트 직전 사본을 제자리에 두고 `rotate-epoch`를 남겨요.
    let dir = tempfile::tempdir().unwrap();
    let ts = TestServer::start_with(Opts {
        data_dir: Some(dir.path().to_path_buf()),
        ..Opts::default()
    });
    prepare(&ts);
    ts.work_today(KIM.0, "창동");
    let tok = ts.login(KIM.0, KIM.1);
    assert_eq!(post(&ts, &tok, "1111111"), "261204-0001");
    let copy = dir.path().join("before-update.sqlite");
    full::snapshot(&ts.state, &copy).unwrap_or_else(|e| panic!("사본: {}", e.code()));
    assert_eq!(post(&ts, &tok, "2222222"), "261204-0002");
    let shown = post(&ts, &tok, "3333333");
    let db = ts.state.cfg.db_path();
    let (clock, door) = (Arc::clone(&ts.clock), Arc::clone(&ts.door));
    drop(ts);
    for beside in ["sqlite-wal", "sqlite-shm"] {
        let _ = fs::remove_file(db.with_extension(beside));
    }
    fs::rename(&copy, &db).unwrap();
    fs::write(dir.path().join("rotate-epoch"), b"").unwrap();
    let ts = TestServer::start_with(Opts {
        data_dir: Some(dir.path().to_path_buf()),
        world: false,
        clock: Some(clock),
        door: Some(door),
        ..Opts::default()
    });
    assert_eq!(slips(&ts).len(), 1, "업데이트 직전 사본이에요");
    let next = post(&ts, &tok, "4444444");
    assert!(seq_of(&next) > seq_of(&shown), "{next}: 이미 보인 번호예요");
    assert!(next.starts_with("261204-"), "{next}");
    assert_eq!(seq_of(&post(&ts, &tok, "5555555")), seq_of(&next) + 1);

    // 되살리기: 두 번째 접수 앞의 백업으로 돌아가요. 앞에서 건너뛴 번호보다도 커요.
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("백업: {}", e.code()));
    let shown = post(&ts, &tok, "6666666");
    let cfg = ts.state.cfg.clone();
    let now = ts.state.clock.now_ms();
    restore::stage_from_folder(&cfg, &cfg.backup_dir().join("local"), now)
        .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    let ts = ts.restart();
    assert_eq!(slips(&ts).len(), 3, "되살린 자료예요");
    let next = post(&ts, &tok, "7777777");
    assert!(seq_of(&next) > seq_of(&shown), "{next}: 이미 보인 번호예요");
    assert_eq!(seq_of(&post(&ts, &tok, "8888888")), seq_of(&next) + 1);

    // 판 번호가 하루에 몇 번 바뀌어도 그날 번호(9,999까지)를 다 써 버리지 않아요.
    for _ in 0..30 {
        ts.write(|tx| settings::new_epoch(tx, now)).unwrap();
    }
    let last = post(&ts, &tok, "9999999");
    assert!(seq_of(&last) > seq_of(&next) + 1 && seq_of(&last) < 9_500, "{last}");

    // 다음 날은 0001부터예요.
    ts.advance(Duration::from_millis((10 * HOUR) as u64));
    ts.work_today(KIM.0, "창동");
    assert_eq!(post(&ts, &tok, "1212121"), "261205-0001");
}

/// PC 안의 백업(`backup/local`)으로 되살려 다시 켜요. 되살린 자료의 접수 수가 `slips_in_backup`이어야 해요.
fn restored(ts: TestServer, slips_in_backup: usize) -> TestServer {
    let cfg = ts.state.cfg.clone();
    let now = ts.state.clock.now_ms();
    restore::stage_from_folder(&cfg, &cfg.backup_dir().join("local"), now)
        .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    let ts = ts.restart();
    assert_eq!(slips(&ts).len(), slips_in_backup, "되살린 자료예요");
    ts
}

/// 새 눈 NEWEYE-1: 되살릴 백업은 그 뒤에 보인 번호를 하나도 몰라요. 백업만 보고 건너뛰면 하루에 두 번째부터는 같은 자리로
/// 돌아와서, 지금 쓰던 서버가 보여 준 번호까지 넘어가야 해요. 되돌린 뒤에 되돌리기 앞의 백업으로 되살려도 같아요.
#[test]
fn restoring_the_same_backup_again_does_not_reuse_numbers() {
    let (ts, tok) = server();
    post(&ts, &tok, "1111111");
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("백업: {}", e.code()));
    let shown = post(&ts, &tok, "2222222");

    // 같은 백업으로 하루에 두 번.
    let ts = restored(ts, 1);
    let first = post(&ts, &tok, "3333333");
    assert!(
        seq_of(&first) > seq_of(&shown),
        "{first}: 이미 보인 번호예요"
    );
    let shown = post(&ts, &tok, "4444444");
    let ts = restored(ts, 1);
    let next = post(&ts, &tok, "5555555");
    assert!(seq_of(&next) > seq_of(&shown), "{next}: 이미 보인 번호예요");
    assert_eq!(seq_of(&post(&ts, &tok, "6666666")), seq_of(&next) + 1);

    // 새 판을 되돌린 뒤(시작 프로그램이 `rotate-epoch`를 남겨요) 그 앞의 백업으로.
    fs::write(ts.state.cfg.data_dir.join("rotate-epoch"), b"").unwrap();
    let ts = ts.restart();
    post(&ts, &tok, "7777777");
    let shown = post(&ts, &tok, "8888888");
    let ts = restored(ts, 1);
    let next = post(&ts, &tok, "9999999");
    assert!(seq_of(&next) > seq_of(&shown), "{next}: 이미 보인 번호예요");

    // 건너뛰기의 위쪽 끝까지 가도 이미 보인 번호로 돌아가지 않아요.
    let now = ts.state.clock.now_ms();
    for _ in 0..30 {
        ts.write(|tx| settings::new_epoch(tx, now)).unwrap();
    }
    post(&ts, &tok, "1212121");
    let shown = post(&ts, &tok, "1313131");
    let ts = restored(ts, 1);
    let next = post(&ts, &tok, "1414141");
    assert!(seq_of(&next) > seq_of(&shown), "{next}: 이미 보인 번호예요");
    assert!(
        seq_of(&next) < 9_500,
        "{next}: 그날 번호를 다 써 버리지 않아요"
    );
}

/// 새 눈 NEWEYE-1: 접수가 하나도 없던 때(쓰기 시작한 날)의 백업으로 되살려도, 그 뒤에 보인 번호를 다시 주지 않아요. 보인
/// 번호가 없으면 0001부터예요.
#[test]
fn restoring_a_backup_without_slips_skips_the_numbers_already_shown() {
    let (ts, tok) = server();
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("백업: {}", e.code()));
    let ts = restored(ts, 0);
    assert_eq!(post(&ts, &tok, "1111111"), "261204-0001");
    let shown = post(&ts, &tok, "2222222");
    let ts = restored(ts, 0);
    let next = post(&ts, &tok, "3333333");
    assert!(seq_of(&next) > seq_of(&shown), "{next}: 이미 보인 번호예요");
    assert_eq!(seq_of(&post(&ts, &tok, "4444444")), seq_of(&next) + 1);
}

/// 폴더에서 되살릴 때(`설치.cmd` 메뉴 3)는 출퇴근에 닿기 전이라 PC 시계밖에 몰라요. 새 PC의 시계가 이틀 늦어도, 켠 뒤
/// 고친 날짜로 건너뛰어요.
#[test]
fn folder_restore_with_a_wrong_pc_clock_skips_on_the_right_day() {
    let (ts, tok) = server();
    post(&ts, &tok, "1111111");
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("백업: {}", e.code()));
    let shown = post(&ts, &tok, "2222222");
    let cfg = ts.state.cfg.clone();
    let pc_now = ts.state.clock.now_ms() - 48 * HOUR;
    restore::stage_from_folder(&cfg, &cfg.backup_dir().join("local"), pc_now)
        .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    let ts = ts.restart();
    ts.run(jobs::hello_once(&ts.state));
    assert_eq!(slips(&ts).len(), 1, "되살린 자료예요");
    let next = post(&ts, &tok, "3333333");
    assert!(seq_of(&next) > seq_of(&shown), "{next}: 이미 보인 번호예요");
}

/// 접수가 하나도 없는 서버(첫 설치)는 판 번호가 바뀌어도 0001부터예요. 접수가 있던 서버는 오늘 것이 없어도 건너뛰어요
/// (오늘 낸 접수를 되살린 자료가 모를 수 있어요).
#[test]
fn first_install_starts_at_0001_after_a_new_epoch() {
    let (ts, tok) = server();
    let now = ts.state.clock.now_ms();
    ts.write(|tx| settings::new_epoch(tx, now)).unwrap();
    assert_eq!(post(&ts, &tok, "1111111"), "261204-0001");
    ts.advance(Duration::from_millis((10 * HOUR) as u64));
    ts.work_today(KIM.0, "창동");
    let now = ts.state.clock.now_ms();
    ts.write(|tx| settings::new_epoch(tx, now)).unwrap();
    let next = post(&ts, &tok, "2222222");
    assert!(next.starts_with("261205-") && seq_of(&next) > 100, "{next}");
}
