//! 오늘 근무 저장소 시험: 입구에 늘 묻기, 10분 기억, 같은 날 대체, 새벽 5시 규칙, 매장 → 위치, 표시 이름.
//! 시험 값은 모두 지어낸 것이에요.

use goodphone_server::door::fake::FakeMode;
use goodphone_server::events::Role;
use goodphone_server::testkit::{seed, TestServer, T0};
use goodphone_server::work::{
    current, default_place_id, display, fresh, head_office, place_name, place_of_store, stored,
    view, Seen, Source, Work,
};

const DAY: i64 = 24 * 60 * 60 * 1000;
const MIN: i64 = 60 * 1000;
/// 2026-12-04 02:00(한국).
const T_0200: i64 = 1_796_317_200_000;
/// 2026-12-04 05:00(한국).
const T_0500: i64 = 1_796_328_000_000;
const TODAY: &str = "2026-12-04";
const YESTERDAY: &str = "2026-12-03";
const NAME: &str = "김시험";

fn row_count(ts: &TestServer) -> i64 {
    ts.read(|c| c.query_row("SELECT COUNT(*) FROM today_seen", [], |r| r.get(0)))
        .unwrap()
}

fn asked_at(ts: &TestServer, date: &str) -> Option<i64> {
    ts.read(|c| {
        c.query_row(
            "SELECT asked_at FROM today_seen WHERE name = ?1 AND kst_date = ?2",
            [NAME, date],
            |r| r.get(0),
        )
        .ok()
    })
}

fn working_of(ts: &TestServer, date: &str) -> Option<bool> {
    ts.read(|c| {
        c.query_row(
            "SELECT working FROM today_seen WHERE name = ?1 AND kst_date = ?2",
            [NAME, date],
            |r| r.get(0),
        )
        .ok()
    })
}

fn current_of(ts: &TestServer, name: &str) -> Work {
    ts.run(current(&ts.state, name))
}

/// 보여 주기 시험용 줄.
fn seen(working: bool, work_store: Option<&str>, home: Option<&str>) -> Seen {
    Seen {
        name: "김시험".to_string(),
        kst_date: TODAY.to_string(),
        found: true,
        dup: false,
        gen: Some("g".to_string()),
        home_store: home.map(str::to_string),
        test: false,
        working,
        work_store: work_store.map(str::to_string),
        guess: false,
        work_date: Some(TODAY.to_string()),
        asked_at: T0,
    }
}

fn work_of(s: Seen) -> Work {
    Work {
        seen: Some(s),
        source: Source::Live,
    }
}

#[test]
fn fresh_asks_and_saves() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    let s = ts.run(fresh(&ts.state, NAME, None)).unwrap();
    assert!(s.working);
    assert_eq!(s.work_store.as_deref(), Some("창동"));
    assert!(!s.guess);
    assert_eq!(asked_at(&ts, TODAY), Some(T0));
}

#[test]
fn ten_minute_memory() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    let a = current_of(&ts, NAME);
    let b = current_of(&ts, NAME);
    assert_eq!(a.source, Source::Live);
    assert_eq!(b.source, Source::Live);
    assert_eq!(ts.door.count("today"), 1);
    ts.clock.add(600_001);
    let c = current_of(&ts, NAME);
    assert_eq!(c.source, Source::Live);
    assert_eq!(ts.door.count("today"), 2);
}

#[test]
fn same_day_fallback_when_door_is_down() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    let first = current_of(&ts, NAME);
    ts.clock.add(11 * MIN);
    ts.door.set_mode(FakeMode::NoAnswer);
    let second = current_of(&ts, NAME);
    assert_eq!(second.source, Source::Cached);
    assert_eq!(second.seen, first.seen);
    ts.clock.add(DAY);
    let third = current_of(&ts, NAME);
    assert_eq!(third.source, Source::None);
    assert_eq!(ts.read(|c| view(c, &third)).unwrap().working, None);
}

#[test]
fn no_value_at_all_is_none() {
    let ts = TestServer::start();
    ts.door.set_mode(FakeMode::NoAnswer);
    let w = current_of(&ts, NAME);
    assert_eq!(w.source, Source::None);
    assert!(w.seen.is_none());
    assert_eq!(Source::None.as_str(), "none");
    assert_eq!(Source::Live.as_str(), "live");
    assert_eq!(Source::Cached.as_str(), "cached");
}

#[test]
fn fresh_save_failure_is_logged() {
    // 오늘 근무를 저장하지 못해도(트리거로 막아요) 입구의 답은 그대로 주고, 무엇을 못 했는지와 SQLite 코드를
    // 로그에 남겨요. SQL 글과 SQLite가 붙인 글은 남기지 않아요.
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    ts.write(|tx| {
        tx.execute_batch(
            "CREATE TRIGGER no_seen BEFORE INSERT ON today_seen
             BEGIN SELECT RAISE(ABORT, 'blocked-by-test'); END;",
        )
    })
    .unwrap();

    let s = ts.run(fresh(&ts.state, NAME, None)).unwrap();
    assert!(s.working);
    assert_eq!(row_count(&ts), 0);
    let lines = ts.log.lines();
    let named = |what: &str| -> Vec<String> {
        lines
            .iter()
            .filter(|line| line.split(' ').nth(1) == Some(what))
            .cloned()
            .collect()
    };
    assert_eq!(named("work_save").len(), 1, "{lines:?}");
    let db = named("db");
    assert_eq!(db.len(), 1, "{lines:?}");
    // RAISE(ABORT)는 SQLITE_CONSTRAINT_TRIGGER(19 + 7 × 256 = 1811)예요.
    assert!(
        db[0].contains("cause=sqlite:ConstraintViolation:1811"),
        "{}",
        db[0]
    );
    for line in &lines {
        assert!(
            !line.contains("blocked-by-test") && !line.contains("INSERT"),
            "{line}"
        );
    }
}

#[test]
fn fresh_with_at_does_not_overwrite_today() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    ts.run(fresh(&ts.state, NAME, None)).unwrap();
    assert_eq!(working_of(&ts, TODAY), Some(true));
    let old = ts.run(fresh(&ts.state, NAME, Some(T0 - DAY))).unwrap();
    assert!(!old.working);
    assert_eq!(working_of(&ts, TODAY), Some(true));
    assert_eq!(working_of(&ts, YESTERDAY), None);
    assert_eq!(row_count(&ts), 1);
}

#[test]
fn five_am_rule_for_stored() {
    let ts = TestServer::start();
    ts.clock.set(T_0200);
    ts.door.clock_in(NAME, YESTERDAY, Some("창동"));
    let s = ts.run(fresh(&ts.state, NAME, None)).unwrap();
    assert!(s.working);
    assert_eq!(s.work_date.as_deref(), Some(YESTERDAY));
    assert_eq!(s.kst_date, TODAY);
    let at_three = ts.read(|c| stored(c, NAME, T_0200 + 60 * MIN)).unwrap();
    assert!(at_three.is_some());
    let at_five = ts.read(|c| stored(c, NAME, T_0500)).unwrap();
    assert!(at_five.is_none());
}

#[test]
fn survives_restart() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    let first = current_of(&ts, NAME);
    let ts = ts.restart();
    ts.clock.add(11 * MIN);
    ts.door.set_mode(FakeMode::NoAnswer);
    let after = current_of(&ts, NAME);
    assert_eq!(after.source, Source::Cached);
    assert_eq!(after.seen, first.seen);
}

#[test]
fn guess_when_clock_in_store_is_empty() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, None);
    let s = ts.run(fresh(&ts.state, NAME, None)).unwrap();
    assert!(s.guess);
    assert_eq!(s.work_store.as_deref(), Some("다산"));
}

#[test]
fn unmapped_store() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("신규점"));
    let w = current_of(&ts, NAME);
    let v = ts.read(|c| view(c, &w)).unwrap();
    assert_eq!(v.working, Some(true));
    assert!(v.unmapped);
    assert_eq!(v.place_id, None);
    assert_eq!(v.place_name, None);
    assert_eq!(v.store.as_deref(), Some("신규점"));

    // 짝이 안 쓰는 위치를 가리켜도 짝이 없는 것과 같아요.
    let off = seed::place(&ts, "접은점", 9);
    seed::alias(&ts, "신규점", off);
    ts.write(|tx| tx.execute("UPDATE places SET active = 0 WHERE place_id = ?1", [off]))
        .unwrap();
    let v = ts.read(|c| view(c, &w)).unwrap();
    assert!(v.unmapped);
    assert_eq!(v.place_id, None);
    assert!(ts.read(|c| place_of_store(c, "신규점")).unwrap().is_none());
}

#[test]
fn working_without_store_is_unmapped() {
    let ts = TestServer::start();
    let main = seed::place_id(&ts, "본점");
    // 문 약속 3-4: 찍은 매장도 소속 매장도 비면 work_store는 없고 guess가 참이에요.
    let mut s = seen(true, None, None);
    s.guess = true;
    let v = ts.read(|c| view(c, &work_of(s))).unwrap();
    assert_eq!(v.working, Some(true));
    assert!(v.unmapped);
    assert!(v.guess);
    assert_eq!(v.store, None);
    assert_eq!(v.place_id, None);
    assert_eq!(v.place_name, None);
    let office = ts.read(|c| default_place_id(c, Role::Office, &v)).unwrap();
    assert_eq!(office, Some(main));
}

#[test]
fn view_of_mapped_store() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    let w = current_of(&ts, NAME);
    let v = ts.read(|c| view(c, &w)).unwrap();
    let id = seed::place_id(&ts, "창동");
    assert_eq!(v.working, Some(true));
    assert!(!v.unmapped);
    assert_eq!(v.place_id, Some(id));
    assert_eq!(v.place_name.as_deref(), Some("창동"));
    assert_eq!(v.source, Source::Live);
    assert_eq!(v.as_of, Some(T0));
    assert_eq!(
        ts.read(|c| place_name(c, id)).unwrap().as_deref(),
        Some("창동")
    );
    // 출근 전이면 위치도 매장도 없어요.
    let before = ts
        .read(|c| view(c, &work_of(seen(false, None, Some("다산")))))
        .unwrap();
    assert_eq!(before.working, Some(false));
    assert_eq!(before.place_id, None);
    assert!(!before.unmapped);
}

#[test]
fn display_rules() {
    let ts = TestServer::start();
    let main = seed::place_id(&ts, "본점");
    seed::alias(&ts, "사무실(창)", main);
    let show = |home: Option<&str>, name: &str, s: &Seen| {
        ts.read(|c| display(c, home, name, Some(s))).unwrap()
    };
    let pair = |a: &str, b: &str| (a.to_string(), b.to_string());

    assert_eq!(
        show(
            Some("다산"),
            "김시험",
            &seen(true, Some("창동"), Some("다산"))
        ),
        pair("다산 김시험 · 창동", "다산 김시험")
    );
    assert_eq!(
        show(
            Some("다산"),
            "김시험",
            &seen(true, Some("다산"), Some("다산"))
        ),
        pair("다산 김시험", "다산 김시험")
    );
    assert_eq!(
        show(Some("다산"), "김시험", &seen(false, None, Some("다산"))),
        pair("다산 김시험", "다산 김시험")
    );
    assert_eq!(
        show(
            Some("사무실(왕)"),
            "박시험",
            &seen(true, Some("사무실(창)"), Some("사무실(왕)"))
        ),
        pair("사무실(왕) 박시험", "사무실(왕) 박시험")
    );
    assert_eq!(
        show(
            Some("다산"),
            "김시험",
            &seen(true, Some("신규점"), Some("다산"))
        ),
        pair("다산 김시험", "다산 김시험")
    );
    assert_eq!(
        show(None, "최시험", &seen(false, None, None)),
        pair("최시험", "최시험")
    );
    assert_eq!(
        show(None, "최시험", &seen(true, Some("창동"), None)),
        pair("최시험 · 창동", "최시험")
    );
    // 입구를 못 물은 사람(값 없음)은 label과 같아요.
    assert_eq!(
        ts.read(|c| display(c, Some("다산"), "김시험", None))
            .unwrap(),
        pair("다산 김시험", "다산 김시험")
    );
}

#[test]
fn default_place_for_office_and_staff() {
    let ts = TestServer::start();
    let main = seed::place_id(&ts, "본점");
    let changdong = seed::place_id(&ts, "창동");
    let before = ts
        .read(|c| view(c, &work_of(seen(false, None, Some("사무실(왕)")))))
        .unwrap();
    let at_changdong = ts
        .read(|c| view(c, &work_of(seen(true, Some("창동"), Some("사무실(왕)")))))
        .unwrap();
    let ask = |role: Role, v: &_| ts.read(|c| default_place_id(c, role, v)).unwrap();

    assert_eq!(ask(Role::Staff, &at_changdong), None);
    assert_eq!(ask(Role::Office, &before), Some(main));
    assert_eq!(ask(Role::Office, &at_changdong), Some(changdong));

    ts.write(|tx| tx.execute("UPDATE places SET active = 0 WHERE place_id = ?1", [main]))
        .unwrap();
    assert_eq!(ask(Role::Office, &before), Some(changdong));

    ts.write(|tx| tx.execute("UPDATE places SET active = 0", []))
        .unwrap();
    assert_eq!(ask(Role::Office, &before), None);
}

#[test]
fn head_office_is_lowest_sort_then_name() {
    let ts = TestServer::start();
    ts.write(|tx| tx.execute("UPDATE places SET active = 0", []))
        .unwrap();
    let b = seed::place(&ts, "나점", 5);
    let a = seed::place(&ts, "가점", 5);
    let (id, name) = ts.read(|c| head_office(c)).unwrap().unwrap();
    assert_eq!((id, name.as_str()), (a, "가점"));
    assert_ne!(a, b);
}

#[test]
fn view_json_keys() {
    let ts = TestServer::start();
    let v = ts
        .read(|c| view(c, &work_of(seen(true, Some("창동"), Some("다산")))))
        .unwrap();
    let json = v.to_json();
    let mut keys: Vec<&str> = json
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "as_of",
            "guess",
            "place_id",
            "place_name",
            "source",
            "store",
            "unmapped",
            "working"
        ]
    );
    assert_eq!(json["source"], "live");
}

#[test]
fn write_stop_skips_saving() {
    let ts = TestServer::start();
    ts.door.clock_in(NAME, TODAY, Some("창동"));
    ts.state.mode.set_moving(true);
    let s = ts.run(fresh(&ts.state, NAME, None)).unwrap();
    assert!(s.working);
    assert_eq!(row_count(&ts), 0);
}
