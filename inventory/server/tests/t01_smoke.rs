//! 꾸러미 뼈대 시험: 판 번호, testkit 피처, 서버 번호 파일, 기다리는 시간, 남은 디스크, 로그 한 줄, 한도 숫자.

use goodphone_server::clock::TestClock;
use goodphone_server::config::{load_or_create_server_id, ServerConfig, Timing};
use goodphone_server::disk::{Disk, FakeDisk, RealDisk};
use goodphone_server::door::fake::FakeDoor;
use goodphone_server::limits;
use goodphone_server::log::Log;
use goodphone_server::testkit::{DOOR_KEY, T0};
use goodphone_server::{build_state, Parts};
use std::io::ErrorKind;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

fn is_hex32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

#[test]
fn version_is_0_2_0() {
    assert_eq!(goodphone_server::server_version(), "0.7.6");
}

#[test]
// 빌드할 때 정해지는 값이지만, 시험을 돌릴 때 어떤 피처로 빌드됐는지 보려는 시험이에요.
#[allow(clippy::assertions_on_constants)]
fn testkit_feature_is_on_in_tests() {
    assert!(goodphone_server::TESTKIT);
}

#[test]
fn server_id_is_created_once() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = ServerConfig::new(dir.path().to_path_buf());
    let first = load_or_create_server_id(&cfg).unwrap();
    let second = load_or_create_server_id(&cfg).unwrap();
    assert!(is_hex32(&first), "{first}");
    assert_eq!(first, second);
    assert_eq!(
        std::fs::read_to_string(cfg.server_id_file()).unwrap(),
        first
    );
}

#[test]
fn server_id_file_is_trimmed_and_a_broken_one_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = ServerConfig::new(dir.path().to_path_buf());
    let id = "0123456789abcdef0123456789abcdef";
    std::fs::write(cfg.server_id_file(), format!("  {id}\r\n")).unwrap();
    assert_eq!(load_or_create_server_id(&cfg).unwrap(), id);
    for bad in [
        "",
        "xyz",
        "0123456789ABCDEF0123456789ABCDEF",
        "0123456789abcdef0123456789abcde",
    ] {
        std::fs::write(cfg.server_id_file(), bad).unwrap();
        let err = load_or_create_server_id(&cfg).unwrap_err();
        assert_eq!(err.kind(), ErrorKind::InvalidData, "{bad:?}");
        // 망가진 파일을 새 번호로 덮지 않아요(서버 번호가 바뀌면 입구가 다른 서버로 봐요).
        assert_eq!(std::fs::read_to_string(cfg.server_id_file()).unwrap(), bad);
    }
}

#[test]
fn start_stops_and_logs_when_server_id_cannot_be_read() {
    // `server_id`가 폴더라 읽지 못해요(없음이 아니에요). 새 번호를 만들면 입구가 다른 서버로 보니 켜지 않고,
    // 어느 파일인지와 오류 종류를 로그 한 줄에 남겨요.
    let dir = tempfile::tempdir().unwrap();
    let cfg = ServerConfig::new(dir.path().to_path_buf());
    std::fs::create_dir_all(cfg.server_id_file().join("inner")).unwrap();
    let log = Log::memory();
    let clock = TestClock::at(T0);
    let parts = Parts {
        cfg: cfg.clone(),
        pc_clock: clock.clone(),
        door: FakeDoor::new(clock, DOOR_KEY),
        disk: FakeDisk::with(1 << 40),
        log: Arc::clone(&log),
        win: goodphone_server::ops::win::FakeWin::new(),
        sales_web: goodphone_server::sales::fake::FakeWeb::new(),
    };
    assert!(build_state(parts).is_err(), "켜지면 안 돼요");
    assert!(
        cfg.server_id_file().is_dir(),
        "서버 번호 파일을 새로 만들면 안 돼요"
    );
    let file = cfg.server_id_file().display().to_string();
    let named: Vec<String> = log
        .lines()
        .into_iter()
        .filter(|line| line.contains(&file))
        .collect();
    assert_eq!(
        named.len(),
        1,
        "서버 번호 파일을 적은 로그 줄은 하나여야 해요: {named:?}"
    );
    let kind = named[0]
        .split(' ')
        .find_map(|field| field.strip_prefix("kind="));
    assert!(
        kind.is_some_and(|kind| !kind.is_empty()),
        "오류 종류(kind)가 없어요: {}",
        named[0]
    );
}

#[test]
fn config_paths_and_defaults() {
    let data = Path::new("data-root");
    let cfg = ServerConfig::new(data.to_path_buf());
    assert_eq!(cfg.db_path(), data.join("db").join("goodphone.sqlite"));
    assert_eq!(cfg.photos_dir(), data.join("photos"));
    assert_eq!(cfg.photos_tmp_dir(), data.join("photos").join("tmp"));
    assert_eq!(cfg.mode_file(), data.join("mode.json"));
    assert_eq!(cfg.server_id_file(), data.join("server_id"));
    assert_eq!(cfg.listen, "127.0.0.1:47180".parse::<SocketAddr>().unwrap());
    assert!(cfg.trust_cf_ip);
    assert_eq!(cfg.timing, Timing::default());
}

#[test]
fn timing_defaults() {
    let t = Timing::default();
    assert_eq!(t.startup_gate, Duration::from_secs(8));
    assert_eq!(t.door_deadline, Duration::from_secs(8));
    assert_eq!(t.door_retry_floor, Duration::from_secs(3));
    assert_eq!(t.door_background_deadline, Duration::from_secs(30));
    assert_eq!(t.door_probe_deadline, Duration::from_secs(75));
    // 백업은 조각 하나 2분, 마침 5분(점검 GASREAL-2 · OPSSAFE-1). 구글의 실행 한도 6분 안이에요.
    assert_eq!(t.door_backup_part_deadline, Duration::from_secs(120));
    assert_eq!(t.door_backup_done_deadline, Duration::from_secs(300));
    assert_eq!(t.hello_every, Duration::from_secs(600));
    assert_eq!(t.hello_retry, Duration::from_secs(30));
    // 명단은 한 시간마다 받아요(실무자 점검 DOOR-3: 새 사람·새 매장이 하루를 기다리지 않게).
    assert_eq!(t.roster_every, Duration::from_secs(60 * 60));
    assert_eq!(t.test_sweep_every, Duration::from_secs(5 * 60));
}

#[test]
fn real_disk_reports_free_space() {
    let dir = tempfile::tempdir().unwrap();
    let free = RealDisk.free_bytes(dir.path());
    assert!(matches!(free, Some(n) if n > 0), "{free:?}");
}

#[test]
fn real_disk_says_none_for_a_missing_folder() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(RealDisk.free_bytes(&dir.path().join("없는 폴더")), None);
}

#[test]
fn fake_disk_can_be_set() {
    let fake = FakeDisk::with(1 << 40);
    let disk: Arc<dyn Disk> = fake.clone();
    assert_eq!(disk.free_bytes(Path::new("아무 폴더")), Some(1 << 40));
    fake.set(limits::DISK_MIN - 1);
    assert_eq!(
        disk.free_bytes(Path::new("아무 폴더")),
        Some(limits::DISK_MIN - 1)
    );
}

#[test]
fn memory_log_keeps_each_entry_on_one_line() {
    let log = Log::memory();
    log.line(
        "start",
        &[
            ("port", "47180".to_string()),
            ("note", "가\n나\r다".to_string()),
        ],
    );
    log.line("stop", &[]);
    let lines = log.lines();
    assert_eq!(lines.len(), 2, "{lines:?}");
    // `<UTC ISO 시각> <what> k=v …`
    let (at, rest) = lines[0].split_once(' ').unwrap();
    let shape: String = at
        .chars()
        .map(|c| if c.is_ascii_digit() { 'd' } else { c })
        .collect();
    assert_eq!(shape, "dddd-dd-ddTdd:dd:dd.dddZ", "{at}");
    assert_eq!(rest, "start port=47180 note=가\\n나\\r다");
    assert!(lines[1].ends_with(" stop"), "{}", lines[1]);
    assert!(Log::stderr().lines().is_empty());
}

#[test]
fn limits_match_the_contract() {
    const MIN: i64 = 60_000;
    const HOUR: i64 = 60 * MIN;
    const DAY: i64 = 24 * HOUR;
    assert_eq!(limits::JSON_MAX, 1_048_576);
    assert_eq!(limits::PHOTO_MAX, 8_388_608);
    assert_eq!(limits::UNITS_MAX, 500);
    assert_eq!(limits::PHOTOS_PER_UNIT, 4);
    assert_eq!(limits::TEXT_MAX, 200);
    assert_eq!(limits::NAME_MAX, 60);
    assert_eq!(limits::TRACKING_MAX, 40);
    assert_eq!(limits::MONEY_MAX, 100_000_000);
    assert_eq!(limits::KEY_DEVICE_IDLE_MS, 60 * DAY);
    assert_eq!(limits::KEY_BATCH_MS, 24 * HOUR);
    assert_eq!(limits::BATCH_REGISTER_MS, 2 * HOUR);
    assert_eq!(limits::WAIT_TICKET_MS, 24 * HOUR);
    assert_eq!(limits::PC_SESSION_MS, 12 * HOUR);
    assert_eq!(limits::LOCK_PAIR_N, 5);
    assert_eq!(limits::LOCK_PAIR_MS, 10 * MIN);
    assert_eq!(limits::LOCK_IP_N, 20);
    assert_eq!(limits::LOCK_IP_MS, HOUR);
    assert_eq!(limits::ALERT_NAME_DAY, 10);
    assert_eq!(limits::ALERT_ALL_HOUR, 50);
    assert_eq!(limits::ALERT_ADMIN_DAY, 5);
    assert_eq!(limits::WORK_MEMORY_MS, 10 * MIN);
    assert_eq!(limits::LATE_MS, 30 * MIN);
    assert_eq!(limits::PHONE_AHEAD_MS, 5 * MIN);
    assert_eq!(limits::PHONE_BEHIND_MS, 15 * DAY);
    assert_eq!(limits::OFFSET_FLAG_MS, 5 * MIN);
    assert_eq!(limits::RECENT_MS, 14 * DAY);
    assert_eq!(limits::TEST_BATCH_MS, 6 * HOUR);
    assert_eq!(limits::DISK_MIN, 2_147_483_648);
    assert_eq!(limits::CLOCK_WRONG_MS, HOUR);
    assert_eq!(limits::TOUCH_EVERY_MS, HOUR);
    assert_eq!(limits::PHOTO_LOST_MS, 7 * DAY);
    assert_eq!(limits::DRAIN_MAX, 67_108_864);
    assert_eq!(limits::DOOR_REPLY_MAX, 8_388_608);
}
