//! 출퇴근 입구를 부르는 쪽 시험: 봉투, 같은 요청 번호로 다시 보내기, 동시 2개·뒤의 일 하나, 기한,
//! 답 나눠 보기, 서버 시계·상태 깃발, API 실패로 바꾸기, 가짜 입구의 규칙, 진짜 HTTP 입구(시험 안의
//! 작은 받는 쪽으로). 시험 값은 모두 지어낸 것이에요.

use goodphone_server::clock::{ServerClock, TestClock};
use goodphone_server::config::Timing;
use goodphone_server::db::settings::{self, SettingsCache};
use goodphone_server::db::Db;
use goodphone_server::door::fake::{FakeDoor, FakeMode};
use goodphone_server::door::http::{classify_non_json, HttpDoor};
use goodphone_server::door::{
    door_to_api, CallClass, Door, DoorClient, DoorErr, DoorState, HelloReply, RawReply,
};
use goodphone_server::error::{ApiError, Code};
use goodphone_server::ids;
use goodphone_server::limits;
use goodphone_server::log::Log;
use goodphone_server::mode::ModeCtl;
use goodphone_server::slip::row::Cell;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// 2026-12-04 14:05:03 한국 시간.
const T0: i64 = 1_796_360_703_000;
const DOOR_URL: &str = "https://script.google.com/macros/s/TEST/exec";
const DOOR_KEY: &str = "TEST-DOOR-KEY";
const SERVER_ID: &str = "0123456789abcdef0123456789abcdef";
const OTHER_HEX32: &str = "fedcba9876543210fedcba9876543210";
const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;
const DAY_MS: i64 = 24 * HOUR_MS;
const HIDDEN: &str = "<hidden>";

/// 시험 하나의 세상: 임시 DB에서 읽은 설정, 멈춘 PC 시계, 가짜 입구, 상태 깃발, 메모리 로그.
struct World {
    _dir: tempfile::TempDir,
    pc: Arc<TestClock>,
    clock: Arc<ServerClock>,
    fake: Arc<FakeDoor>,
    mode: Arc<ModeCtl>,
    mode_file: PathBuf,
    settings: Arc<SettingsCache>,
    log: Arc<Log>,
    door: Arc<DoorClient>,
}

fn world() -> World {
    world_with(Timing::default(), json!(DOOR_URL), json!(DOOR_KEY))
}

fn world_with(timing: Timing, door_url: Value, door_key: Value) -> World {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(
        &dir.path().join("db").join("goodphone.sqlite"),
        Log::memory(),
    )
    .unwrap();
    db.write_sync(move |tx| {
        settings::set_json(tx, "door_url", &door_url)?;
        settings::set_json(tx, "door_key", &door_key)?;
        Ok(())
    })
    .unwrap();
    let settings = SettingsCache::load(&db).unwrap();
    db.close();
    let pc = TestClock::at(T0);
    let clock = Arc::new(ServerClock::new(pc.clone()));
    let fake = FakeDoor::new(pc.clone(), DOOR_KEY);
    let mode_file = dir.path().join("mode.json");
    let log = Log::memory();
    let mode = ModeCtl::load(mode_file.clone(), log.clone());
    let door = DoorClient::new(
        fake.clone(),
        settings.clone(),
        SERVER_ID.to_string(),
        clock.clone(),
        mode.clone(),
        timing,
        log.clone(),
    );
    World {
        _dir: dir,
        pc,
        clock,
        fake,
        mode,
        mode_file,
        settings,
        log,
        door,
    }
}

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|n| n.to_string()).collect()
}

/// 입구의 거절을 (코드, 글, 다시 해 볼 초)로 풀어요. 거절이 아니면 시험이 실패해요(값은 찍지 않아요).
fn refused<T>(result: Result<T, DoorErr>) -> (String, String, Option<u64>) {
    match result {
        Err(DoorErr::Refused {
            code,
            msg,
            retry_after_s,
            ..
        }) => (code, msg, retry_after_s),
        Err(DoorErr::Down(state)) => panic!("거절이 아니라 Down({state:?})이에요"),
        Ok(_) => panic!("거절이 아니라 성공이에요"),
    }
}

fn refusal(code: &str, msg: &str, retry_after_s: Option<u64>) -> DoorErr {
    DoorErr::Refused {
        code: code.to_string(),
        msg: msg.to_string(),
        retry_after_s,
        missing: Vec::new(),
    }
}

/// 칸이 모두 맞는 `today` 답의 한 줄.
fn today_row(name: &str) -> Value {
    json!({
        "name": name, "found": true, "dup": false, "gen": OTHER_HEX32, "home_store": "다산",
        "test": false, "working": true, "work_store": "다산", "guess": false, "work_date": "2026-12-04"
    })
}

/// 칸이 모두 맞는 `roster` 답의 한 줄.
fn roster_row(name: &str) -> Value {
    json!({"name": name, "home_store": "다산", "test": false, "gen": OTHER_HEX32, "dup": false})
}

/// 칸이 모두 맞는 `login` 답.
fn login_reply() -> Value {
    json!({
        "ok": true, "now": T0,
        "person": {"name": "김시험", "home_store": null, "manager_of": [], "test": false, "gen": OTHER_HEX32},
        "today": {"working": false, "work_store": null, "guess": false, "work_date": null}
    })
}

/// 가짜 입구에 바로 보낼 봉투(키·모양이 맞아요). `extra`의 칸을 더하거나 덮어써요.
fn envelope(op: &str, extra: Value) -> Value {
    let mut env = json!({
        "key": DOOR_KEY, "op": op, "req": ids::new_uuid_v4(), "server": SERVER_ID, "epoch": OTHER_HEX32
    });
    for (k, v) in extra.as_object().unwrap() {
        env[k.as_str()] = v.clone();
    }
    env
}

fn fake_reply(fake: &FakeDoor, env: &Value) -> Value {
    match fake.send(DOOR_URL, env, Duration::from_secs(5)) {
        RawReply::Json(v) => v,
        other => panic!("JSON 답이 아니에요: {other:?}"),
    }
}

fn gen_of(name: &str, pin: &str) -> String {
    ids::sha256_hex(format!("fake-gen\n{name}\n{pin}").as_bytes())[..32].to_string()
}

#[tokio::test]
async fn envelope_has_key_op_req_server_epoch() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let people = w.door.today(&names(&["김시험"]), None).await.unwrap();
    assert_eq!(people.len(), 1);
    assert!(people[0].found);
    let seen = w.fake.seen();
    assert_eq!(seen.len(), 1);
    let one = &seen[0];
    assert_eq!(one.op, "today");
    assert!(ids::is_uuid_v4(&one.req), "{}", one.req);
    assert_eq!(one.server, SERVER_ID);
    assert_eq!(one.epoch, Some(w.settings.epoch()));
    assert_eq!(one.fields["names"], json!(["김시험"]));
    // 실패해도 비밀이 시험 출력에 찍히지 않게 값을 견주기만 해요.
    assert!(one.fields["key"] == HIDDEN, "공유 키가 가려지지 않았어요");
    assert!(one.fields.get("at").is_none());

    // 호출마다 새 요청 번호이고 `at`은 줄 때만 가요. 같은 이름을 두 번 물어도 한 번만 물어요.
    let again = w
        .door
        .today(&names(&["김시험", "김시험"]), Some(T0 - MINUTE_MS))
        .await
        .unwrap();
    assert_eq!(again.len(), 1);
    let seen = w.fake.seen();
    assert_eq!(seen.len(), 2);
    assert_ne!(seen[1].req, seen[0].req);
    assert_eq!(seen[1].fields["at"], json!(T0 - MINUTE_MS));
    assert_eq!(seen[1].fields["names"], json!(["김시험"]));
}

#[tokio::test]
async fn login_ok_and_every_refusal() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.add_person("박시험", Some("0420"), Some("창동"));
    w.fake.add_duplicate("박시험");
    w.fake.add_person("이시험", None, Some("다산"));
    w.fake
        .add_person("테스트", Some("0420"), Some("사무실(왕)"));
    w.fake.clock_in("김시험", "2026-12-04", Some("창동"));

    let ok = w.door.login("김시험", "0420").await.unwrap();
    assert_eq!(ok.person.name, "김시험");
    assert_eq!(ok.person.home_store.as_deref(), Some("다산"));
    assert!(!ok.person.test);
    assert_eq!(ok.person.gen, gen_of("김시험", "0420"));
    assert_eq!(ok.person.gen.len(), 32);
    assert!(ok.today.working);
    assert_eq!(ok.today.work_store.as_deref(), Some("창동"));
    assert!(!ok.today.guess);
    assert_eq!(ok.today.work_date.as_deref(), Some("2026-12-04"));

    // 로그인 이름은 빈칸을 모두 빼고 맞춰요. 답의 이름은 명단의 이름이에요.
    let spaced = w.door.login("김 시험", "0420").await.unwrap();
    assert_eq!(spaced.person.name, "김시험");
    assert_eq!(spaced.person.gen, ok.person.gen);

    assert!(w.door.login("테스트", "0420").await.unwrap().person.test);

    assert_eq!(refused(w.door.login("김시험", "735190").await).0, "bad_pin");
    assert_eq!(
        refused(w.door.login("없는사람", "0420").await).0,
        "no_such_name"
    );
    assert_eq!(
        refused(w.door.login("예시직원", "0420").await).0,
        "sample_name"
    );
    assert_eq!(refused(w.door.login("박시험", "0420").await).0, "dup_name");
    let (code, msg, _) = refused(w.door.login("이시험", "0420").await);
    assert_eq!(code, "no_pin");
    assert!(!msg.is_empty());

    // [직원] 매장이 빈 사람은 `home_store`가 `null`이고 그대로 받아요(`Down(OldDeploy)`가 아니에요).
    w.fake.add_person("최시험", Some("2468"), None);
    let no_home = w.door.login("최시험", "2468").await.unwrap();
    assert_eq!(no_home.person.home_store, None);
    assert!(!no_home.today.working);
    assert_eq!(no_home.today.work_store, None);
    assert_eq!(no_home.today.work_date, None);
    assert!(!no_home.today.guess);

    // 비밀번호를 바꾸면 세대 값이 달라져요.
    w.fake.set_pin("김시험", "735190");
    let changed = w.door.login("김시험", "735190").await.unwrap();
    assert_ne!(changed.person.gen, ok.person.gen);
    assert_eq!(changed.person.gen, gen_of("김시험", "735190"));

    w.fake.lock_name("김시험", 1800);
    let (code, _, retry) = refused(w.door.login("김시험", "735190").await);
    assert_eq!(code, "name_locked");
    assert_eq!(retry, Some(1800));
    // 막힌 동안에는 이름만 봐요(빈칸이 있어도 같은 이름이에요).
    assert_eq!(
        refused(w.door.login("김 시험", "0420").await).0,
        "name_locked"
    );
    assert_eq!(w.door.status().state, DoorState::Ok);
}

#[test]
fn door_to_api_table() {
    for code in ["bad_pin", "no_such_name", "sample_name", "bad_admin_pin"] {
        let e = door_to_api(&refusal(code, "입구가 준 글", None));
        assert_eq!((e.status, e.code), (401, "bad_credentials"), "{code}");
        // 세 답의 본문이 같아야 무엇이 틀렸는지 알 수 없어요.
        assert_eq!(
            e.body(),
            ApiError::of(Code::BadCredentials).body(),
            "{code}"
        );
    }
    let e = door_to_api(&refusal("dup_name", "입구가 준 글", None));
    assert_eq!((e.status, e.code), (403, "dup_name"));
    let door_msg = "아직 출퇴근 비밀번호가 없어요. 입구가 준 글이에요.";
    let e = door_to_api(&refusal("no_pin", door_msg, None));
    assert_eq!((e.status, e.code), (403, "no_pin"));
    assert_eq!(e.message, door_msg);
    let e = door_to_api(&refusal("no_pin", "", None));
    assert_eq!(e.message, ApiError::of(Code::NoPin).message);
    let e = door_to_api(&refusal("weak_admin_pin", "", None));
    assert_eq!((e.status, e.code), (403, "weak_admin_pin"));
    for code in ["name_locked", "admin_locked"] {
        let e = door_to_api(&refusal(code, "", Some(1800)));
        assert_eq!((e.status, e.code), (429, "login_locked"), "{code}");
        assert_eq!(e.extra["retry_after_s"], json!(1800), "{code}");
        let e = door_to_api(&refusal(code, "", None));
        assert!(e.extra.get("retry_after_s").is_none(), "{code}");
    }
    let e = door_to_api(&refusal("not_active", "", None));
    assert_eq!((e.status, e.code), (503, "not_active"));
    for state in [
        DoorState::Ok,
        DoorState::BadKey,
        DoorState::NotActive,
        DoorState::OldDeploy,
        DoorState::AccessSetting,
        DoorState::Quota,
        DoorState::Unreachable,
    ] {
        let e = door_to_api(&DoorErr::Down(state));
        assert_eq!((e.status, e.code), (503, "attendance_down"), "{state:?}");
        // 점검 DOOR-2: 기다려도 안 풀리는 까닭(키·배포·접근 설정·사용량)에는 '잠시 뒤'라고 하지 않아요.
        let waits = matches!(
            state,
            DoorState::Ok | DoorState::NotActive | DoorState::Unreachable
        );
        assert_eq!(
            e.message.contains("잠시 뒤"),
            waits,
            "{state:?}: {}",
            e.message
        );
        assert!(e.message.starts_with("출퇴근 연결이 안 돼요"), "{state:?}");
        if !waits {
            assert!(e.message.contains("관리자에게 알려 주세요"), "{state:?}");
        }
    }
    for code in ["bad_alert_code", "quota_day", "no_backup", "not_owner"] {
        let e = door_to_api(&refusal(code, "입구가 준 글", None));
        assert_eq!((e.status, e.code), (503, "attendance_down"), "{code}");
    }
}

#[tokio::test]
async fn not_active_reply_enters_mode_and_writes_file() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    assert!(!w.mode.not_active());
    assert!(!w.mode.gate_open());
    assert!(!w.mode_file.exists());

    w.fake.set_mode(FakeMode::NotActive);
    let (code, _, _) = refused(w.door.today(&names(&["김시험"]), None).await);
    assert_eq!(code, "not_active");
    assert!(w.mode.not_active());
    assert_eq!(w.mode.write_stop(), Some(Code::NotActive));
    assert_eq!(w.door.status().state, DoorState::NotActive);
    let file: Value = serde_json::from_str(&fs::read_to_string(&w.mode_file).unwrap()).unwrap();
    assert_eq!(file["mode"], "not_active");
    assert_eq!(file["since_at"], json!(T0));
    // 이미 그 상태면 다시 들어가지 않아요(파일의 때도 그대로예요).
    assert!(!w.mode.enter_not_active(T0 + MINUTE_MS));
    let file: Value = serde_json::from_str(&fs::read_to_string(&w.mode_file).unwrap()).unwrap();
    assert_eq!(file["since_at"], json!(T0));

    // 다시 켜면 파일을 보고 처음부터 그 상태이고 문도 열려 있어요.
    let again = ModeCtl::load(w.mode_file.clone(), Log::memory());
    assert!(again.not_active());
    assert!(again.gate_open());

    w.mode.leave_not_active();
    assert!(!w.mode.not_active());
    let file: Value = serde_json::from_str(&fs::read_to_string(&w.mode_file).unwrap()).unwrap();
    assert_eq!(file, json!({"mode": "normal"}));
    let third = ModeCtl::load(w.mode_file.clone(), Log::memory());
    assert!(!third.not_active());
    assert!(!third.gate_open());
}

#[test]
fn mode_file_missing_or_broken_is_normal() {
    let dir = tempfile::tempdir().unwrap();
    let missing = ModeCtl::load(dir.path().join("mode.json"), Log::memory());
    assert!(!missing.not_active());
    assert!(!missing.gate_open());
    for text in ["{", "", "[]", "{\"mode\":\"normal\"}", "{\"mode\":1}"] {
        let file = dir.path().join("mode.json");
        fs::write(&file, text).unwrap();
        let mode = ModeCtl::load(file, Log::memory());
        assert!(!mode.not_active(), "{text}");
        assert!(!mode.gate_open(), "{text}");
    }
    let file = dir.path().join("mode.json");
    fs::write(&file, "{\"mode\":\"not_active\"}").unwrap();
    assert!(ModeCtl::load(file, Log::memory()).not_active());
}

#[test]
fn mode_flag_rises_even_when_the_file_cannot_be_written() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("no-such-folder").join("mode.json");
    let mode = ModeCtl::load(file.clone(), Log::memory());
    assert!(mode.enter_not_active(T0));
    assert!(mode.not_active());
    assert!(!file.exists());
    mode.leave_not_active();
    assert!(!mode.not_active());
}

#[test]
fn mode_file_write_failure_is_logged() {
    // `mode.json` 자리가 폴더라 이름 바꾸기가 실패해요(리눅스·윈도우 모두). 깃발은 그대로 바뀌고, 못 쓸 때마다
    // 파일과 오류 종류를 적은 로그 한 줄이 남아요.
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("mode.json");
    fs::create_dir_all(file.join("inner")).unwrap();
    let log = Log::memory();
    let mode = ModeCtl::load(file.clone(), log.clone());
    let failed = |log: &Log| -> Vec<String> {
        log.lines()
            .into_iter()
            .filter(|line| line.contains("mode.json"))
            .collect()
    };
    let kind_of = |line: &str| -> Option<String> {
        line.split(' ')
            .find_map(|field| field.strip_prefix("kind="))
            .map(str::to_string)
    };

    assert!(mode.enter_not_active(T0));
    assert!(mode.not_active());
    let lines = failed(&log);
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        kind_of(&lines[0]).is_some_and(|kind| !kind.is_empty()),
        "{}",
        lines[0]
    );

    mode.leave_not_active();
    assert!(!mode.not_active());
    let lines = failed(&log);
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert!(
        kind_of(&lines[1]).is_some_and(|kind| !kind.is_empty()),
        "{}",
        lines[1]
    );
    assert!(file.is_dir());
}

#[test]
fn mode_flags_and_write_stop_order() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("mode.json");
    let mode = ModeCtl::load(file.clone(), Log::memory());
    assert_eq!(
        (
            mode.not_active(),
            mode.moving(),
            mode.clock_wrong(),
            mode.gate_open()
        ),
        (false, false, false, false)
    );
    assert_eq!(mode.write_stop(), None);
    mode.set_clock_wrong(true);
    assert_eq!(mode.write_stop(), Some(Code::ClockWrong));
    mode.set_moving(true);
    assert_eq!(mode.write_stop(), Some(Code::Moving));
    // 옮기는 중·시계 틀림은 파일에 적지 않아요.
    assert!(!file.exists());
    assert!(mode.enter_not_active(T0));
    assert_eq!(mode.write_stop(), Some(Code::NotActive));
    mode.leave_not_active();
    assert_eq!(mode.write_stop(), Some(Code::Moving));
    mode.set_moving(false);
    assert_eq!(mode.write_stop(), Some(Code::ClockWrong));
    mode.set_clock_wrong(false);
    assert_eq!(mode.write_stop(), None);
    assert!(!mode.gate_open());
    mode.open_gate();
    assert!(mode.gate_open());
}

#[test]
fn door_state_names_follow_the_contract() {
    for (state, text) in [
        (DoorState::Ok, "ok"),
        (DoorState::BadKey, "bad_key"),
        (DoorState::NotActive, "not_active"),
        (DoorState::OldDeploy, "old_deploy"),
        (DoorState::AccessSetting, "access_setting"),
        (DoorState::Quota, "quota"),
        (DoorState::Unreachable, "unreachable"),
    ] {
        assert_eq!(state.as_str(), text);
    }
}

#[tokio::test]
async fn each_down_kind() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let who = names(&["김시험"]);
    let cases = [
        (FakeMode::BadKey, DoorState::BadKey),
        (FakeMode::NoAnswer, DoorState::Unreachable),
        (
            FakeMode::NonJson(DoorState::OldDeploy),
            DoorState::OldDeploy,
        ),
        (
            FakeMode::NonJson(DoorState::AccessSetting),
            DoorState::AccessSetting,
        ),
        (FakeMode::NonJson(DoorState::Quota), DoorState::Quota),
        (FakeMode::Raw(json!({"hello": 1})), DoorState::OldDeploy),
        (
            FakeMode::Raw(json!({"ok": "yes", "now": T0})),
            DoorState::OldDeploy,
        ),
        (
            FakeMode::Raw(json!({"ok": false, "now": T0})),
            DoorState::OldDeploy,
        ),
        (
            FakeMode::Raw(json!({"ok": false, "code": "internal", "now": T0})),
            DoorState::Unreachable,
        ),
        (
            FakeMode::Raw(json!({"ok": false, "code": "bad_request", "now": T0})),
            DoorState::Unreachable,
        ),
        (
            FakeMode::Raw(json!({"ok": false, "code": "unknown_op", "now": T0})),
            DoorState::OldDeploy,
        ),
    ];
    for (mode, want) in cases {
        w.fake.set_mode(FakeMode::Normal);
        w.door.today(&who, None).await.unwrap();
        assert_eq!(w.door.status().state, DoorState::Ok);
        w.fake.set_mode(mode.clone());
        let got = w.door.today(&who, None).await;
        assert_eq!(got.unwrap_err(), DoorErr::Down(want), "{mode:?}");
        assert_eq!(w.door.status().state, want, "{mode:?}");
    }

    // 입구가 모르는 기능(옛 배포).
    w.fake.set_mode(FakeMode::Normal);
    w.door.today(&who, None).await.unwrap();
    let got = w
        .door
        .call("future_op", json!({}), CallClass::Background)
        .await;
    assert_eq!(got.unwrap_err(), DoorErr::Down(DoorState::OldDeploy));
    assert_eq!(w.door.status().state, DoorState::OldDeploy);
}

/// 점검 DOOR-5: 사람이 친 값을 싣는 기능(`login`·`admin`·`claim`)에 입구가 `bad_request`로 답한 것은 친 값이 틀린
/// 것이지 연결이 끊긴 것이 아니에요. 연결 상태는 그대로 두고, 부른 쪽에는 전처럼 '안 닿음'으로 돌려줘요(세지 않아요).
#[tokio::test]
async fn typed_value_bad_request_keeps_the_state() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let who = names(&["김시험"]);
    w.door.today(&who, None).await.unwrap();
    w.pc.add(MINUTE_MS);
    let before = w.door.status();
    assert_eq!(before.state, DoorState::Ok);
    let bad = FakeMode::Raw(json!({"ok": false, "code": "bad_request", "now": T0}));
    for op in ["login", "admin", "claim"] {
        w.fake.set_op_mode(op, bad.clone());
    }
    let down = DoorErr::Down(DoorState::Unreachable);
    assert_eq!(w.door.login("김시험", "0420").await.unwrap_err(), down);
    assert_eq!(w.door.status(), before, "login");
    let got = w
        .door
        .call("admin", json!({"pin": "735190"}), CallClass::Person)
        .await;
    assert_eq!(got.unwrap_err(), down);
    assert_eq!(w.door.status(), before, "admin");
    let got = w
        .door
        .call_without_epoch("claim", json!({"admin_pin": "735190"}), CallClass::Person)
        .await;
    assert_eq!(got.unwrap_err(), down);
    assert_eq!(w.door.status(), before, "claim");

    // 그 기능들도 입구 안의 오류(`internal`)는 전처럼 연결 문제예요.
    w.fake.set_op_mode(
        "login",
        FakeMode::Raw(json!({"ok": false, "code": "internal", "now": T0})),
    );
    assert_eq!(w.door.login("김시험", "0420").await.unwrap_err(), down);
    assert_eq!(w.door.status().state, DoorState::Unreachable);
    // 다른 기능의 `bad_request`도 전처럼 연결 문제예요(서버가 보낸 봉투가 틀린 것이라 입구와 말이 안 통해요).
    w.door.today(&who, None).await.unwrap();
    assert_eq!(w.door.status().state, DoorState::Ok);
    w.fake.set_op_mode("today", bad);
    assert_eq!(w.door.today(&who, None).await.unwrap_err(), down);
    assert_eq!(w.door.status().state, DoorState::Unreachable);
}

/// 점검 DOOR-5: 가짜 입구도 진짜 입구(자바스크립트)처럼 U+FEFF를 빈칸으로 보고, 이름 길이를 빈칸을 뺀 UTF-16 단위로
/// 세요. 그런 값에는 세지 않고 `bad_request`예요.
#[test]
fn fake_login_blank_rules_follow_the_real_door() {
    let pc = TestClock::at(T0);
    let fake = FakeDoor::new(pc.clone(), DOOR_KEY);
    fake.add_person("김시험", Some("0420"), Some("다산"));
    let code = |extra: Value, op: &str| fake_reply(&fake, &envelope(op, extra))["code"].clone();
    let face = "\u{1f600}";
    for (name, pin) in [
        ("김시험", "\u{feff}"),
        ("김시험", " \u{feff}\u{3000}"),
        ("\u{feff}", "0420"),
        (" \u{feff}\u{3000}", "0420"),
    ] {
        assert_eq!(
            code(json!({"name": name, "pin": pin}), "login"),
            json!("bad_request"),
            "{name:?} {pin:?}"
        );
    }
    for n in [31, 40] {
        assert_eq!(
            code(json!({"name": face.repeat(n), "pin": "0420"}), "login"),
            json!("bad_request"),
            "{n}"
        );
    }
    // 빈칸을 뺀 UTF-16 60단위까지는 이름을 찾아봐요. U+FEFF가 낀 이름은 뺀 이름과 같은 사람이에요.
    assert_eq!(
        code(json!({"name": face.repeat(30), "pin": "0420"}), "login"),
        json!("no_such_name")
    );
    let ok = fake_reply(
        &fake,
        &envelope(
            "login",
            json!({"name": "\u{feff}김 시\u{feff}험", "pin": "0420"}),
        ),
    );
    assert_eq!(ok["ok"], json!(true), "{ok}");
    assert_eq!(ok["person"]["name"], json!("김시험"));
    // 관리자 비밀번호도 같아요. 앞뒤의 U+FEFF는 빈칸처럼 떼고 맞춰 봐요.
    fake.set_admin_pin("735190");
    for pin in ["\u{feff}", " \u{feff}\u{3000}"] {
        assert_eq!(
            code(json!({"pin": pin}), "admin"),
            json!("bad_request"),
            "{pin:?}"
        );
    }
    assert_eq!(fake.admin_fail_count(), 0);
    let ok = fake_reply(&fake, &envelope("admin", json!({"pin": "\u{feff}735190 "})));
    assert_eq!(ok["ok"], json!(true), "{ok}");
    // U+0085는 러스트에서만 빈칸이에요. 입구는 글자로 봐서 틀린 비밀번호로 세요.
    assert_eq!(
        code(json!({"name": "김시험", "pin": "\u{85}"}), "login"),
        json!("bad_pin")
    );
}

#[tokio::test]
async fn status_remembers_last_try_and_last_ok() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let who = names(&["김시험"]);
    let first = w.door.status();
    assert_eq!(first.state, DoorState::Ok);
    assert_eq!((first.last_ok_at, first.last_try_at), (None, None));
    assert_eq!((first.code_ver, first.needs_redeploy), (None, None));

    w.door.today(&who, None).await.unwrap();
    let ok = w.door.status();
    assert_eq!((ok.last_ok_at, ok.last_try_at), (Some(T0), Some(T0)));

    w.pc.add(MINUTE_MS);
    w.fake.set_mode(FakeMode::NoAnswer);
    w.door.today(&who, None).await.unwrap_err();
    let down = w.door.status();
    assert_eq!(down.state, DoorState::Unreachable);
    assert_eq!(
        (down.last_ok_at, down.last_try_at),
        (Some(T0), Some(T0 + MINUTE_MS))
    );

    // 거절도 답이 온 것이라 연결은 `Ok`예요.
    w.pc.add(MINUTE_MS);
    w.fake.set_mode(FakeMode::Normal);
    refused(w.door.login("김시험", "735190").await);
    let after = w.door.status();
    assert_eq!(after.state, DoorState::Ok);
    assert_eq!(after.last_ok_at, Some(T0 + 2 * MINUTE_MS));
}

#[tokio::test]
async fn garbage_ok_replies_are_down() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.add_person("박시험", Some("0420"), Some("창동"));
    let who = names(&["김시험"]);
    let down = DoorErr::Down(DoorState::OldDeploy);
    let bare = json!({"ok": true, "now": T0});

    w.fake.set_op_mode("login", FakeMode::Raw(bare.clone()));
    assert_eq!(w.door.login("김시험", "0420").await.unwrap_err(), down);
    assert_eq!(w.door.status().state, DoorState::OldDeploy);
    w.fake.set_op_mode("today", FakeMode::Raw(bare.clone()));
    assert_eq!(w.door.today(&who, None).await.unwrap_err(), down);
    assert_eq!(w.door.status().state, DoorState::OldDeploy);
    w.fake.set_op_mode("roster", FakeMode::Raw(bare.clone()));
    assert_eq!(w.door.roster().await.unwrap_err(), down);
    assert_eq!(w.door.status().state, DoorState::OldDeploy);

    // `login`: `manager_of`까지 칸이 다 있어야 해요. 받는 `null`은 정한 칸뿐이에요.
    let mut no_manager = login_reply();
    no_manager["person"]
        .as_object_mut()
        .unwrap()
        .remove("manager_of");
    let mut null_gen = login_reply();
    null_gen["person"]["gen"] = Value::Null;
    let mut null_working = login_reply();
    null_working["today"]["working"] = Value::Null;
    let mut no_today = login_reply();
    no_today.as_object_mut().unwrap().remove("today");
    for reply in [no_manager, null_gen, null_working, no_today] {
        w.fake.set_op_mode("login", FakeMode::Raw(reply.clone()));
        assert_eq!(
            w.door.login("김시험", "0420").await.unwrap_err(),
            down,
            "{reply}"
        );
    }
    w.fake.set_op_mode("login", FakeMode::Raw(login_reply()));
    let person = w.door.login("김시험", "0420").await.unwrap().person;
    assert_eq!((person.name.as_str(), person.home_store), ("김시험", None));
    assert_eq!(w.door.status().state, DoorState::Ok);

    // `today`: 물은 이름마다 이름이 같은 줄이 꼭 하나, 칸의 종류도 맞아야 해요.
    let mut wrong_type = today_row("김시험");
    wrong_type["working"] = json!("yes");
    let mut null_found = today_row("김시험");
    null_found["found"] = Value::Null;
    let mut no_guess = today_row("김시험");
    no_guess.as_object_mut().unwrap().remove("guess");
    for people in [
        json!([]),
        json!([today_row("박시험")]),
        json!([wrong_type]),
        json!([null_found]),
        json!([no_guess]),
        json!([today_row("김시험"), today_row("김시험")]),
        json!({"김시험": today_row("김시험")}),
    ] {
        w.fake.set_op_mode("today", FakeMode::Normal);
        w.door.today(&who, None).await.unwrap();
        assert_eq!(w.door.status().state, DoorState::Ok);
        w.fake.set_op_mode(
            "today",
            FakeMode::Raw(json!({"ok": true, "now": T0, "people": people})),
        );
        assert_eq!(
            w.door.today(&who, None).await.unwrap_err(),
            down,
            "{people}"
        );
        assert_eq!(w.door.status().state, DoorState::OldDeploy);
    }
    // 칸이 다 맞으면 받아요. 묻지 않은 줄은 버리고, `null`을 받는 네 칸은 `None`이에요.
    let mut nulls = today_row("김시험");
    for k in ["gen", "home_store", "work_store", "work_date"] {
        nulls[k] = Value::Null;
    }
    w.fake.set_op_mode(
        "today",
        FakeMode::Raw(json!({"ok": true, "now": T0, "people": [today_row("박시험"), nulls]})),
    );
    let got = w.door.today(&who, None).await.unwrap();
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].name, "김시험");
    assert_eq!(
        (
            got[0].gen.clone(),
            got[0].home_store.clone(),
            got[0].work_store.clone(),
            got[0].work_date.clone()
        ),
        (None, None, None, None)
    );
    assert!(got[0].working);
    assert_eq!(w.door.status().state, DoorState::Ok);

    // `roster`: 직원이 없으면 엉터리예요(모든 열쇠를 끊지 않게).
    let mut null_test = roster_row("김시험");
    null_test["test"] = Value::Null;
    for reply in [
        json!({"ok": true, "now": T0, "staff": [], "stores": []}),
        json!({"ok": true, "now": T0, "staff": [roster_row("김시험")], "stores": [1]}),
        json!({"ok": true, "now": T0, "staff": [roster_row("김시험")]}),
        json!({"ok": true, "now": T0, "staff": [null_test], "stores": []}),
    ] {
        w.fake.set_op_mode("roster", FakeMode::Raw(reply.clone()));
        assert_eq!(w.door.roster().await.unwrap_err(), down, "{reply}");
        assert_eq!(w.door.status().state, DoorState::OldDeploy);
    }
    let mut no_gen = roster_row("박시험");
    no_gen["gen"] = Value::Null;
    no_gen["home_store"] = Value::Null;
    no_gen["dup"] = json!(true);
    w.fake.set_op_mode(
        "roster",
        FakeMode::Raw(json!({"ok": true, "now": T0, "staff": [roster_row("김시험"), no_gen], "stores": ["다산"]})),
    );
    let roster = w.door.roster().await.unwrap();
    assert_eq!(roster.staff.len(), 2);
    assert_eq!(roster.staff[1].gen, None);
    assert_eq!(roster.staff[1].home_store, None);
    assert!(roster.staff[1].dup);
    assert_eq!(roster.stores, vec!["다산".to_string()]);
    assert_eq!(w.door.status().state, DoorState::Ok);
}

#[tokio::test]
async fn retry_uses_the_same_req() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let who = names(&["김시험"]);
    w.fake.fail_next(1);
    w.door.today(&who, None).await.unwrap();
    let seen = w.fake.seen();
    assert_eq!(seen.len(), 2);
    assert_eq!(
        (seen[0].op.as_str(), seen[1].op.as_str()),
        ("today", "today")
    );
    assert_eq!(seen[0].req, seen[1].req);
    assert_eq!(w.door.status().state, DoorState::Ok);

    w.fake.fail_next(5);
    assert_eq!(
        w.door.today(&who, None).await.unwrap_err(),
        DoorErr::Down(DoorState::Unreachable)
    );
    let seen = w.fake.seen();
    assert_eq!(seen.len(), 5);
    assert_eq!(w.fake.count("today"), 5);
    assert!(seen[2..].iter().all(|s| s.req == seen[2].req));
    assert_ne!(seen[2].req, seen[0].req);
    assert_eq!(w.door.status().state, DoorState::Unreachable);
}

#[tokio::test]
async fn no_retry_when_under_3_seconds_left() {
    let timing = Timing {
        door_deadline: Duration::from_secs(2),
        door_retry_floor: Duration::from_secs(3),
        ..Timing::default()
    };
    let w = world_with(timing, json!(DOOR_URL), json!(DOOR_KEY));
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.fail_next(1);
    assert_eq!(
        w.door.today(&names(&["김시험"]), None).await.unwrap_err(),
        DoorErr::Down(DoorState::Unreachable)
    );
    assert_eq!(w.fake.count("today"), 1);
}

#[tokio::test]
async fn at_most_two_at_once_and_one_background() {
    let who = names(&["김시험"]);
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.set_delay(None, None, Duration::from_millis(300));
    let (a, b, c, d) = tokio::join!(
        w.door.today(&who, None),
        w.door.today(&who, None),
        w.door.today(&who, None),
        w.door.today(&who, None)
    );
    for result in [a, b, c, d] {
        result.unwrap();
    }
    assert_eq!(w.fake.peak(None), 2);
    assert_eq!(w.fake.peak(Some("today")), 2);

    // 새 가짜 입구: 뒤에서 하는 일은 한 번에 하나지만 사람이 기다리는 물음은 그 옆으로 바로 가요.
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.set_delay(None, None, Duration::from_millis(300));
    let (r1, r2, t) = tokio::join!(w.door.roster(), w.door.roster(), w.door.today(&who, None));
    r1.unwrap();
    r2.unwrap();
    t.unwrap();
    assert_eq!(w.fake.peak(Some("roster")), 1);
    assert!(!w.fake.overlapped("roster", "roster"));
    assert!(w.fake.overlapped("today", "roster"));
    assert_eq!(w.fake.peak(None), 2);
}

#[tokio::test]
async fn probe_shares_the_background_slot() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let probe = json!({"ok": true, "now": T0, "reachable": true, "http": 200, "epoch": w.settings.epoch(), "ms": 5});
    w.fake.set_op_mode("probe", FakeMode::Raw(probe));
    w.fake.set_delay(None, None, Duration::from_millis(200));
    let who = names(&["김시험"]);
    let (p, r, t) = tokio::join!(
        w.door.call("probe", json!({}), CallClass::Probe),
        w.door.roster(),
        w.door.today(&who, None)
    );
    p.unwrap();
    r.unwrap();
    t.unwrap();
    assert!(!w.fake.overlapped("probe", "roster"));
    assert!(w.fake.overlapped("today", "probe"));
}

#[test]
fn door_futures_are_send() {
    fn assert_send<T: Send>(_: &T) {}
    let w = world();
    let who = names(&["김시험"]);
    let today = w.door.today(&who, None);
    assert_send(&today);
    let call = w.door.call("admin", json!({}), CallClass::Person);
    assert_send(&call);
    let login = w.door.login("김시험", "0420");
    assert_send(&login);
    let hello = w.door.hello(None);
    assert_send(&hello);
    let roster = w.door.roster();
    assert_send(&roster);
    let alert = w.door.alert("disk_low", None, Some(1));
    assert_send(&alert);
}

#[tokio::test]
async fn clock_follows_door_now() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let who = names(&["김시험"]);
    assert_eq!(w.clock.pc_minus_google_ms(), None);

    w.fake.set_skew_ms(-90_000);
    w.door.today(&who, None).await.unwrap();
    assert_eq!(w.clock.pc_minus_google_ms(), Some(90_000));
    assert_eq!(w.clock.now_ms(), T0 - 90_000);
    assert!(!w.mode.clock_wrong());

    w.fake.set_skew_ms(-2 * HOUR_MS);
    w.door.today(&who, None).await.unwrap();
    assert!(w.mode.clock_wrong());
    assert_eq!(w.mode.write_stop(), Some(Code::ClockWrong));

    w.fake.set_skew_ms(0);
    w.door.today(&who, None).await.unwrap();
    assert!(!w.mode.clock_wrong());
    assert_eq!(w.clock.pc_minus_google_ms(), Some(0));

    // 실패한 답(`bad_pin`)의 `now`로도 고쳐요.
    w.fake.set_skew_ms(-2 * HOUR_MS);
    assert_eq!(refused(w.door.login("김시험", "735190").await).0, "bad_pin");
    assert!(w.mode.clock_wrong());
    assert_eq!(w.clock.pc_minus_google_ms(), Some(2 * HOUR_MS));

    // 꼭 1시간은 아직 맞고, 넘으면 틀려요(구글이 앞서도 같아요).
    for (skew, wrong) in [
        (-HOUR_MS, false),
        (-HOUR_MS - 1, true),
        (HOUR_MS, false),
        (HOUR_MS + 1, true),
    ] {
        w.fake.set_skew_ms(skew);
        w.door.today(&who, None).await.unwrap();
        assert_eq!(w.mode.clock_wrong(), wrong, "{skew}");
    }
}

#[tokio::test]
async fn today_five_am_rule_in_fake() {
    // 2026-12-04 02:00 한국 시간.
    const TWO_AM: i64 = 1_796_317_200_000;
    // 2026-12-04 05:00 한국 시간.
    const FIVE_AM: i64 = 1_796_328_000_000;
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.clock_in("김시험", "2026-12-03", None);
    let who = names(&["김시험"]);

    // 어제 출근하고 퇴근을 안 찍었으면 새벽 5시 전까지는 어제 근무예요. 찍은매장이 비었으면 소속이고 `guess`예요.
    let night = w.door.today(&who, Some(TWO_AM)).await.unwrap();
    assert!(night[0].found);
    assert!(night[0].working);
    assert_eq!(night[0].work_date.as_deref(), Some("2026-12-03"));
    assert_eq!(night[0].work_store.as_deref(), Some("다산"));
    assert!(night[0].guess);

    let morning = w.door.today(&who, Some(FIVE_AM)).await.unwrap();
    assert!(morning[0].found);
    assert!(!morning[0].working);
    assert_eq!(morning[0].work_store, None);
    assert_eq!(morning[0].work_date, None);
    assert!(!morning[0].guess);

    // 퇴근을 찍었으면 새벽이어도 어제 근무가 아니에요.
    w.fake.clock_out("김시험", "2026-12-03");
    assert!(!w.door.today(&who, Some(TWO_AM)).await.unwrap()[0].working);

    // 그날 출근을 찍었으면 퇴근을 찍어도 그날은 근무예요.
    w.fake.clock_in("김시험", "2026-12-04", Some("창동"));
    w.fake.clock_out("김시험", "2026-12-04");
    let day = w.door.today(&who, None).await.unwrap();
    assert!(day[0].working);
    assert_eq!(day[0].work_store.as_deref(), Some("창동"));
    assert!(!day[0].guess);
    assert_eq!(day[0].work_date.as_deref(), Some("2026-12-04"));
    w.fake.clear_work("김시험", "2026-12-04");
    assert!(!w.door.today(&who, None).await.unwrap()[0].working);

    // 찍은매장도 소속도 없으면 `work_store`는 `null`이고 `guess`예요.
    w.fake.add_person("이시험", Some("0420"), None);
    w.fake.clock_in("이시험", "2026-12-04", None);
    let nowhere = w.door.today(&names(&["이시험"]), None).await.unwrap();
    assert!(nowhere[0].working);
    assert_eq!(nowhere[0].work_store, None);
    assert!(nowhere[0].guess);

    // `at`의 범위: 지금 + 5분까지, 지금 − 16일까지. 넘으면 입구가 `bad_request`예요.
    for at in [T0 + 5 * MINUTE_MS, T0 - 16 * DAY_MS] {
        assert!(w.door.today(&who, Some(at)).await.is_ok(), "{at}");
    }
    for at in [T0 + 5 * MINUTE_MS + 1, T0 - 16 * DAY_MS - 1] {
        assert_eq!(
            w.door.today(&who, Some(at)).await.unwrap_err(),
            DoorErr::Down(DoorState::Unreachable),
            "{at}"
        );
    }
}

#[tokio::test]
async fn fake_today_matches_exact_names_only() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.add_person("박시험", Some("0420"), Some("창동"));
    w.fake.add_duplicate("박시험");
    w.fake.add_person("예시직원", Some("0420"), Some("다산"));
    w.fake
        .add_person("테스트", Some("0420"), Some("사무실(왕)"));
    let asked = names(&[
        "김 시험",
        "박시험",
        "예시직원",
        "없는사람",
        "테스트",
        "김시험",
    ]);
    let rows = w.door.today(&asked, None).await.unwrap();
    let got: Vec<(&str, bool, bool)> = rows
        .iter()
        .map(|r| (r.name.as_str(), r.found, r.dup))
        .collect();
    assert_eq!(
        got,
        vec![
            ("김 시험", false, false),
            ("박시험", false, true),
            ("예시직원", false, false),
            ("없는사람", false, false),
            ("테스트", true, false),
            ("김시험", true, false),
        ]
    );
    for row in &rows[..4] {
        assert_eq!(
            (
                row.gen.clone(),
                row.home_store.clone(),
                row.work_store.clone(),
                row.work_date.clone()
            ),
            (None, None, None, None),
            "{}",
            row.name
        );
        assert!(!row.test && !row.working && !row.guess, "{}", row.name);
    }
    assert!(rows[4].test);
    assert_eq!(rows[4].home_store.as_deref(), Some("사무실(왕)"));
    assert_eq!(rows[5].gen, Some(gen_of("김시험", "0420")));

    // 빈칸을 뺀 이름이 같은 두 사람은 둘 다 `dup`이에요.
    w.fake.add_person("김 시험", Some("0420"), Some("창동"));
    let both = w
        .door
        .today(&names(&["김시험", "김 시험"]), None)
        .await
        .unwrap();
    assert!(both.iter().all(|r| !r.found && r.dup));
}

#[tokio::test]
async fn fake_roster_follows_the_contract() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.add_person("박시험", Some("0420"), Some("창동"));
    w.fake.add_duplicate("박시험");
    w.fake.add_person("이시험", None, None);
    w.fake.add_person("예시직원", Some("0420"), Some("다산"));
    w.fake
        .add_person("테스트", Some("0420"), Some("사무실(왕)"));
    let roster = w.door.roster().await.unwrap();
    let staff: Vec<&str> = roster.staff.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(staff, vec!["김시험", "박시험", "이시험", "테스트"]);
    assert_eq!(roster.staff[0].gen, Some(gen_of("김시험", "0420")));
    assert_eq!(roster.staff[0].home_store.as_deref(), Some("다산"));
    assert!(!roster.staff[0].dup);
    assert!(roster.staff[1].dup);
    assert_eq!(roster.staff[1].gen, None);
    assert_eq!(roster.staff[2].home_store, None);
    assert_eq!(roster.staff[2].gen, Some(gen_of("이시험", "")));
    assert!(roster.staff[3].test);
    assert_eq!(roster.stores, vec!["다산", "사무실(왕)", "창동"]);

    w.fake.remove_person("이시험");
    let roster = w.door.roster().await.unwrap();
    assert!(roster.staff.iter().all(|s| s.name != "이시험"));
    assert_eq!(
        refused(w.door.login("이시험", "0420").await).0,
        "no_such_name"
    );
}

#[tokio::test]
async fn no_door_configured_is_down_without_calling() {
    for (url, key) in [
        (Value::Null, Value::Null),
        (json!(DOOR_URL), Value::Null),
        (Value::Null, json!(DOOR_KEY)),
    ] {
        let w = world_with(Timing::default(), url, key);
        w.fake.add_person("김시험", Some("0420"), Some("다산"));
        assert_eq!(
            w.door.today(&names(&["김시험"]), None).await.unwrap_err(),
            DoorErr::Down(DoorState::Unreachable)
        );
        assert_eq!(
            w.door.hello(None).await.unwrap_err(),
            DoorErr::Down(DoorState::Unreachable)
        );
        assert_eq!(w.fake.count("today"), 0);
        assert!(w.fake.seen().is_empty());
        assert_eq!(w.door.status().state, DoorState::Unreachable);
    }
}

#[tokio::test]
async fn probe_waits_longer_than_background() {
    let timing = Timing {
        door_background_deadline: Duration::from_millis(300),
        door_probe_deadline: Duration::from_secs(2),
        ..Timing::default()
    };
    let w = world_with(timing, json!(DOOR_URL), json!(DOOR_KEY));
    let probe = json!({"ok": true, "now": T0, "reachable": true, "http": 200, "epoch": w.settings.epoch(), "ms": 5});
    w.fake.set_op_mode("probe", FakeMode::Raw(probe.clone()));
    w.fake
        .set_delay(Some("probe"), None, Duration::from_millis(800));
    let got = w
        .door
        .call("probe", json!({}), CallClass::Probe)
        .await
        .unwrap();
    assert_eq!(got, probe);
    assert_eq!(
        w.door
            .call("probe", json!({}), CallClass::Background)
            .await
            .unwrap_err(),
        DoorErr::Down(DoorState::Unreachable)
    );
    assert_eq!(w.fake.count("probe"), 2);
}

/// 뒤의 일의 기한(300ms)보다 늦지만 백업의 기한 안에 답하는 입구.
fn slow_backup_world() -> World {
    let timing = Timing {
        door_deadline: Duration::from_millis(600),
        door_background_deadline: Duration::from_millis(300),
        door_backup_part_deadline: Duration::from_secs(4),
        door_backup_done_deadline: Duration::from_secs(5),
        ..Timing::default()
    };
    let w = world_with(timing, json!(DOOR_URL), json!(DOOR_KEY));
    for op in ["backup_part", "backup_done"] {
        w.fake
            .set_op_mode(op, FakeMode::Raw(json!({"ok": true, "now": T0})));
    }
    w
}

/// 점검 GASREAL-2 · OPSSAFE-1: 드라이브에 폴더가 쌓이면 백업 마침은 30초를 넘겨요. 백업만의 긴 기한으로 기다려요.
#[tokio::test]
async fn backup_calls_wait_longer_than_background() {
    let w = slow_backup_world();
    w.fake
        .set_delay(Some("backup_part"), None, Duration::from_millis(700));
    w.fake
        .set_delay(Some("backup_done"), None, Duration::from_millis(900));
    for (op, class) in [
        ("backup_part", CallClass::BackupPart),
        ("backup_done", CallClass::BackupDone),
    ] {
        w.door
            .call(op, json!({}), class)
            .await
            .unwrap_or_else(|e| panic!("{op}: {e:?}"));
        assert_eq!(w.fake.count(op), 1, "{op}: 한 번만 보내요");
    }
    assert_eq!(w.door.status().state, DoorState::Ok);
    // 기한은 등급마다 따로예요: 조각의 기한(4초)보다 늦으면 조각은 실패하고 마침(5초)은 돼요.
    let timing = Timing {
        door_backup_part_deadline: Duration::from_millis(300),
        door_backup_done_deadline: Duration::from_secs(4),
        ..Timing::default()
    };
    let w = world_with(timing, json!(DOOR_URL), json!(DOOR_KEY));
    w.fake.set_op_mode(
        "backup_done",
        FakeMode::Raw(json!({"ok": true, "now": T0})),
    );
    w.fake.set_delay(None, None, Duration::from_millis(800));
    assert_eq!(
        w.door
            .call("backup_part", json!({}), CallClass::BackupPart)
            .await
            .unwrap_err(),
        DoorErr::Down(DoorState::Unreachable)
    );
    w.door
        .call("backup_done", json!({}), CallClass::BackupDone)
        .await
        .unwrap();
}

/// 점검 GASREAL-2 · OPSSAFE-1: 긴 백업 마침이 도는 동안에도 장부 넣기 · `hello` · 명단(뒤쪽 자리)과 직원 로그인(사람의
/// 자리)은 기다리지 않아요. 백업은 자기만의 자리 하나를 따로 써요.
#[tokio::test]
async fn a_long_backup_holds_up_nobody() {
    let w = slow_backup_world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    let long = Duration::from_millis(1500);
    w.fake.set_delay(Some("backup_done"), None, long);
    let started = Instant::now();
    let quick = |what: &'static str| {
        let took = started.elapsed();
        assert!(took < Duration::from_millis(1000), "{what}: {took:?}");
    };
    let backup = w.door.call("backup_done", json!({}), CallClass::BackupDone);
    let others = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        // 뒤의 일은 차례로(자리 하나), 사람은 그 옆에서.
        let ledger = async {
            let row = [("고객명".to_string(), Cell::Text("홍길동".to_string()))];
            // 장부를 이어 두지 않아 거절이지만, 입구가 바로 답했어요.
            let sent = w.door.ledger_add("0a1b2c3d", &row).await;
            assert!(matches!(&sent, Err(DoorErr::Refused { .. })), "{sent:?}");
            w.door.hello(None).await.unwrap();
            w.door.roster().await.unwrap();
            quick("장부 · hello · 명단");
        };
        let people = async {
            let (a, b) = tokio::join!(
                w.door.login("김시험", "0420"),
                w.door.login("김시험", "0420")
            );
            a.unwrap();
            b.unwrap();
            quick("로그인");
        };
        tokio::join!(ledger, people);
    };
    let (done, ()) = tokio::join!(backup, others);
    done.unwrap();
    assert!(started.elapsed() >= long);
    for op in ["ledger_add", "hello", "roster", "login"] {
        assert!(w.fake.overlapped("backup_done", op), "{op}");
    }
    // 백업끼리는 한 번에 하나예요(백업의 자리는 하나).
    let w = slow_backup_world();
    w.fake.set_delay(None, None, Duration::from_millis(300));
    let (a, b) = tokio::join!(
        w.door.call("backup_part", json!({}), CallClass::BackupPart),
        w.door.call("backup_done", json!({}), CallClass::BackupDone)
    );
    a.unwrap();
    b.unwrap();
    assert!(!w.fake.overlapped("backup_part", "backup_done"));
}

/// 점검 OPSSAFE-1: 백업 마침은 답이 없어도 다시 보내지 않아요(입구가 아직 그 일을 하는 중일 수 있어요). 조각은 예전처럼
/// 같은 요청 번호로 다시 보내요.
#[tokio::test]
async fn backup_done_is_sent_once() {
    let w = slow_backup_world();
    w.fake.fail_next(1);
    assert_eq!(
        w.door
            .call("backup_done", json!({}), CallClass::BackupDone)
            .await
            .unwrap_err(),
        DoorErr::Down(DoorState::Unreachable)
    );
    assert_eq!(w.fake.count("backup_done"), 1);
    w.fake.fail_next(1);
    w.door
        .call("backup_part", json!({}), CallClass::BackupPart)
        .await
        .unwrap();
    let reqs: Vec<String> = w
        .fake
        .seen()
        .into_iter()
        .filter(|s| s.op == "backup_part")
        .map(|s| s.req)
        .collect();
    assert_eq!(reqs.len(), 2);
    assert_eq!(reqs[0], reqs[1]);
}

/// 점검 OPSSAFE-1: 몇 분 걸리는 백업 부르기가 서버 끄기를 붙잡지 않아요(되살리기 · 업데이트의 다시 켜기도 같아요).
/// 실행기를 놓으면(서버가 끝날 때) 도는 `send`를 기다리지 않고 바로 끝나요.
#[test]
fn a_long_backup_does_not_hold_the_exit() {
    let w = slow_backup_world();
    w.fake.set_delay(None, None, Duration::from_secs(3));
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let door = w.door.clone();
    rt.spawn(async move {
        let _ = door.call("backup_done", json!({}), CallClass::BackupDone).await;
    });
    let until = Instant::now() + Duration::from_secs(30);
    while w.fake.count("backup_done") == 0 && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(w.fake.count("backup_done"), 1, "보내는 중");
    let started = Instant::now();
    drop(rt);
    let took = started.elapsed();
    assert!(took < Duration::from_millis(1500), "{took:?}");
}

#[tokio::test]
async fn fake_delay_can_target_one_name() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.add_person("이시험", Some("0420"), Some("창동"));
    let slow = Duration::from_millis(400);
    w.fake.set_delay(Some("today"), Some("이시험"), slow);

    let started = Instant::now();
    w.door.today(&names(&["김시험"]), None).await.unwrap();
    assert!(started.elapsed() < slow);
    let started = Instant::now();
    w.door.today(&names(&["이시험"]), None).await.unwrap();
    assert!(started.elapsed() >= slow);
    let started = Instant::now();
    w.door.login("이시험", "0420").await.unwrap();
    assert!(started.elapsed() < slow);
}

#[tokio::test]
async fn not_active_mode_still_answers_free_ops() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.set_mode(FakeMode::NotActive);

    let admin = w
        .door
        .call("admin", json!({"pin": "735190"}), CallClass::Person)
        .await
        .unwrap();
    assert_eq!(admin["ok"], true);
    assert!(!w.mode.not_active());
    let (code, _, _) = refused(
        w.door
            .call("admin", json!({"pin": "0420"}), CallClass::Person)
            .await,
    );
    assert_eq!(code, "bad_admin_pin");
    // 빈 비밀번호는 입구가 `bad_request`예요.
    assert_eq!(
        w.door
            .call("admin", json!({"pin": "   "}), CallClass::Person)
            .await
            .unwrap_err(),
        DoorErr::Down(DoorState::Unreachable)
    );
    assert!(!w.mode.not_active());

    let claim = w
        .door
        .call("claim", json!({"admin_pin": "735190"}), CallClass::Person)
        .await
        .unwrap();
    assert_eq!(claim["claimed"], true);
    // `claim` 뒤로 가짜 입구가 풀렸어요.
    w.door.today(&names(&["김시험"]), None).await.unwrap();
    assert!(!w.mode.not_active());
    assert_eq!(w.door.status().state, DoorState::Ok);
}

#[test]
fn fake_checks_envelope_like_the_real_door() {
    let pc = TestClock::at(T0);
    let fake = FakeDoor::new(pc.clone(), DOOR_KEY);
    fake.add_person("김시험", Some("0420"), Some("다산"));
    let code = |env: &Value| fake_reply(&fake, env)["code"].clone();

    let ok = fake_reply(&fake, &envelope("today", json!({"names": ["김시험"]})));
    assert_eq!(ok["ok"], true);
    assert_eq!(ok["now"], T0);

    // 키가 먼저예요(모양이 틀려도 `bad_key`). 키가 없어도 `bad_key`예요.
    let mut env = envelope("today", json!({"names": []}));
    env["key"] = json!("WRONG-DOOR-KEY");
    env["req"] = json!("not-a-uuid");
    assert_eq!(code(&env), "bad_key");
    let mut env = envelope("today", json!({"names": []}));
    env.as_object_mut().unwrap().remove("key");
    assert_eq!(code(&env), "bad_key");

    // 봉투 칸의 모양.
    for (field, value) in [
        ("req", json!("not-a-uuid")),
        ("req", json!(ids::new_uuid_v4().to_uppercase())),
        ("server", json!("ABCDEF")),
        ("server", Value::Null),
        ("epoch", json!("12345")),
        ("epoch", Value::Null),
        ("op", json!(7)),
    ] {
        let mut env = envelope("today", json!({"names": []}));
        env[field] = value;
        assert_eq!(code(&env), "bad_request", "{field}");
    }
    let mut env = envelope("today", json!({"names": []}));
    env.as_object_mut().unwrap().remove("epoch");
    assert_eq!(code(&env), "bad_request");
    assert_eq!(fake_reply(&fake, &json!([1, 2]))["code"], "bad_request");

    // `epoch`이 없어도 되는 것은 `hello`·`admin`·`claim`(그리고 `backup_list`·`backup_get`)뿐이에요.
    let mut env = envelope("hello", json!({}));
    env["epoch"] = Value::Null;
    assert_eq!(fake_reply(&fake, &env)["ok"], true);
    let mut env = envelope("admin", json!({"pin": "735190"}));
    env.as_object_mut().unwrap().remove("epoch");
    assert_eq!(fake_reply(&fake, &env)["ok"], true);

    // 모르는 기능이 `not_active`보다 먼저예요.
    fake.set_mode(FakeMode::NotActive);
    assert_eq!(code(&envelope("future_op", json!({}))), "unknown_op");
    assert_eq!(code(&envelope("today", json!({"names": []}))), "not_active");
    fake.set_mode(FakeMode::Normal);

    // `today`의 칸: 이름은 글이고 50명까지예요.
    let fifty: Vec<String> = (0..50).map(|i| format!("시험{i}")).collect();
    assert_eq!(
        fake_reply(&fake, &envelope("today", json!({"names": fifty})))["ok"],
        true
    );
    let fifty_one: Vec<String> = (0..51).map(|i| format!("시험{i}")).collect();
    assert_eq!(
        code(&envelope("today", json!({"names": fifty_one}))),
        "bad_request"
    );
    assert_eq!(
        code(&envelope("today", json!({"names": ["김시험", 1]}))),
        "bad_request"
    );
    assert_eq!(code(&envelope("today", json!({}))), "bad_request");
    // `login`의 빈 비밀번호·글이 아닌 비밀번호는 `bad_request`예요.
    for pin in [json!(""), json!("  "), json!(420)] {
        assert_eq!(
            code(&envelope("login", json!({"name": "김시험", "pin": pin}))),
            "bad_request"
        );
    }

    // 모든 답에 `now`(= PC 시각 + 차이)가 있어요. 실패한 답에도요.
    fake.set_skew_ms(-5_000);
    assert_eq!(fake_reply(&fake, &json!("x"))["now"], T0 - 5_000);
    pc.add(1_000);
    assert_eq!(
        fake_reply(&fake, &envelope("hello", json!({})))["now"],
        T0 - 4_000
    );
}

#[tokio::test]
async fn hello_keeps_code_ver_and_needs_redeploy() {
    let w = world();
    assert_eq!(w.door.status().code_ver, None);
    assert_eq!(w.door.status().needs_redeploy, None);
    w.fake.set_needs_redeploy(true);
    let hello = w.door.hello(None).await.unwrap();
    assert_eq!(
        hello,
        HelloReply {
            code_ver: "fake".to_string(),
            needs_redeploy: true
        }
    );
    let status = w.door.status();
    assert_eq!(status.code_ver.as_deref(), Some("fake"));
    assert_eq!(status.needs_redeploy, Some(true));
    let seen = w.fake.seen();
    assert_eq!(seen[0].op, "hello");
    assert_eq!(
        seen[0].fields["server_version"],
        goodphone_server::server_version()
    );
    assert!(seen[0].fields.get("public_url").is_none());

    w.fake.set_needs_redeploy(false);
    w.door
        .hello(Some("https://inv-test.example.invalid"))
        .await
        .unwrap();
    assert_eq!(
        w.fake.seen()[1].fields["public_url"],
        "https://inv-test.example.invalid"
    );
    assert_eq!(w.door.status().needs_redeploy, Some(false));

    // 엉터리 답은 `Down(OldDeploy)`이고, 남긴 값은 마지막으로 성공한 `hello`의 것 그대로예요.
    w.fake.set_op_mode(
        "hello",
        FakeMode::Raw(json!({"ok": true, "now": T0, "code_ver": null, "needs_redeploy": false})),
    );
    assert_eq!(
        w.door.hello(None).await.unwrap_err(),
        DoorErr::Down(DoorState::OldDeploy)
    );
    let status = w.door.status();
    assert_eq!(status.state, DoorState::OldDeploy);
    assert_eq!(status.code_ver.as_deref(), Some("fake"));
    assert_eq!(status.needs_redeploy, Some(false));
    w.fake.set_op_mode(
        "hello",
        FakeMode::Raw(json!({"ok": true, "now": T0, "code_ver": "v9", "needs_redeploy": "no"})),
    );
    assert_eq!(
        w.door.hello(None).await.unwrap_err(),
        DoorErr::Down(DoorState::OldDeploy)
    );
}

#[tokio::test]
async fn fake_alert_checks_fields_like_the_real_door() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    assert_eq!(
        w.door
            .alert("login_fail_name", Some("김시험"), Some(11))
            .await,
        Ok(true)
    );

    // 서버가 칸을 틀리게 보낸 것은 입구가 안 된 것이 아니에요: 상태는 그대로예요.
    w.pc.add(MINUTE_MS);
    let before = w.door.status();
    for (name, n) in [
        (Some("김 시험"), Some(11)),
        (Some("없는사람"), Some(11)),
        (Some("관리자"), Some(11)),
        (Some("김시험"), None),
        (Some("김시험"), Some(100_000)),
        (Some("김시험"), Some(-1)),
        (None, Some(11)),
    ] {
        assert_eq!(
            w.door.alert("login_fail_name", name, n).await,
            Err(DoorErr::Down(DoorState::Unreachable)),
            "{name:?} {n:?}"
        );
        assert_eq!(w.door.status(), before, "{name:?} {n:?}");
    }
    assert_eq!(
        w.door.alert("new_browser", None, None).await,
        Err(DoorErr::Down(DoorState::Unreachable))
    );
    assert_eq!(
        w.door.alert("disk_low", None, None).await,
        Err(DoorErr::Down(DoorState::Unreachable))
    );
    assert_eq!(w.door.status(), before);
    assert_eq!(
        w.fake.alerts(),
        vec![(
            "login_fail_name".to_string(),
            Some("김시험".to_string()),
            Some(11)
        )]
    );

    assert_eq!(
        w.door.alert("new_browser", Some("관리자"), None).await,
        Ok(true)
    );
    assert_eq!(
        w.door.alert("login_fail_all", None, Some(99_999)).await,
        Ok(true)
    );
    let (code, _, _) = refused(w.door.alert("no_such_alert", None, Some(1)).await);
    assert_eq!(code, "bad_alert_code");
    // 하루 상한에 걸리면 `sent`가 거짓이에요(그래도 받은 알림이라 적혀요).
    w.fake.set_alert_sent(false);
    assert_eq!(w.door.alert("disk_low", None, Some(1500)).await, Ok(false));
    assert_eq!(w.fake.alerts().len(), 4);
    assert_eq!(
        w.fake.alerts()[3],
        ("disk_low".to_string(), None, Some(1500))
    );
    assert_eq!(w.fake.count("alert"), 14);
}

/// 화면 U5: 새 기기 승인 기다림(`device_wait`)은 명단 이름이 꼭 있어요(`관리자`는 안 돼요).
#[tokio::test]
async fn fake_alert_device_wait_needs_a_roster_name() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    assert_eq!(
        w.door.alert("device_wait", Some("김시험"), None).await,
        Ok(true)
    );
    for name in [None, Some("없는사람"), Some("관리자")] {
        assert_eq!(
            w.door.alert("device_wait", name, None).await,
            Err(DoorErr::Down(DoorState::Unreachable)),
            "{name:?}"
        );
    }
    assert_eq!(
        w.fake.alerts(),
        vec![("device_wait".to_string(), Some("김시험".to_string()), None)]
    );
}

#[tokio::test]
async fn fake_door_hides_secrets_in_records() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.fake.set_pin("김시험", "73519046");
    w.door.login("김시험", "73519046").await.unwrap();
    assert_eq!(
        refused(w.door.login("김시험", "86420975").await).0,
        "bad_pin"
    );
    let (code, _, _) = refused(
        w.door
            .call("admin", json!({"pin": "86420975"}), CallClass::Person)
            .await,
    );
    assert_eq!(code, "bad_admin_pin");
    let (code, _, _) = refused(
        w.door
            .call("claim", json!({"admin_pin": "73519046"}), CallClass::Person)
            .await,
    );
    assert_eq!(code, "bad_admin_pin");

    let seen = w.fake.seen();
    assert_eq!(seen.len(), 4);
    assert_eq!(seen[0].fields["name"], "김시험");
    // 실패해도 비밀이 시험 출력에 찍히지 않게 값을 견주기만 해요(`assert_eq!`는 값을 찍어요).
    for (i, field) in [(0, "pin"), (1, "pin"), (2, "pin"), (3, "admin_pin")] {
        assert!(
            seen[i].fields[field] == HIDDEN,
            "{i}번째 기록의 {field}가 가려지지 않았어요"
        );
    }
    assert!(
        seen.iter().all(|s| s.fields["key"] == HIDDEN),
        "공유 키가 가려지지 않았어요"
    );
    let records = format!("{seen:?}");
    let lines = w.log.lines();
    assert_eq!(lines.len(), 4);
    for secret in ["73519046", "86420975", DOOR_KEY] {
        assert!(!records.contains(secret), "입구 기록에 비밀이 남았어요");
        assert!(
            lines.iter().all(|l| !l.contains(secret)),
            "로그에 비밀이 남았어요"
        );
    }
}

#[tokio::test]
async fn door_log_has_op_req_ms_and_result_only() {
    let w = world();
    w.fake.add_person("김시험", Some("0420"), Some("다산"));
    w.door.today(&names(&["김시험"]), None).await.unwrap();
    assert_eq!(refused(w.door.login("김시험", "735190").await).0, "bad_pin");
    w.fake.set_mode(FakeMode::NoAnswer);
    w.door.roster().await.unwrap_err();
    let seen = w.fake.seen();
    let lines = w.log.lines();
    assert_eq!(lines.len(), 3);
    for (line, (op, result)) in lines.iter().zip([
        ("today", "ok"),
        ("login", "bad_pin"),
        ("roster", "unreachable"),
    ]) {
        let req = &seen.iter().find(|s| s.op == op).unwrap().req;
        // 줄을 그대로 찍지 않아요(잘못 만든 줄에 비밀이 들어 있을 수 있어요).
        assert!(
            line.contains(&format!(" door op={op} req={req} ms=")),
            "{op}: 로그 줄의 앞부분이 달라요"
        );
        assert!(
            line.ends_with(&format!(" result={result}")),
            "{op}: 로그 줄의 결과가 달라요"
        );
        assert!(!line.contains("김시험"), "{op}: 로그에 본문이 들어갔어요");
    }
}

#[test]
fn classify_non_json_kinds() {
    use DoorState::{AccessSetting, OldDeploy, Quota, Unreachable};
    let cases: [(u16, Option<&str>, &str, DoorState); 25] = [
        (
            302,
            Some("https://accounts.google.com/ServiceLogin?continue=x"),
            "",
            AccessSetting,
        ),
        (
            200,
            None,
            "<html><a href=\"https://accounts.google.com/x\">로그인</a></html>",
            AccessSetting,
        ),
        (
            200,
            None,
            "Service invoked too many times for one day: urlfetch.",
            Quota,
        ),
        (
            200,
            None,
            "<html>스크립트 함수를 찾을 수 없습니다: doPost</html>",
            OldDeploy,
        ),
        (302, Some("https://example.invalid/x"), "", OldDeploy),
        (200, None, "<p>ServiceLogin</p>", AccessSetting),
        (
            302,
            Some("https://ACCOUNTS.GOOGLE.COM/signin"),
            "",
            AccessSetting,
        ),
        (
            302,
            Some("https://accounts.google.com.evil.invalid/x"),
            "",
            OldDeploy,
        ),
        (200, None, "Exceeded QUOTA for today", Quota),
        (200, None, "요청이 너무 많이 왔어요", Quota),
        (200, None, "오늘 할당량을 넘었어요", Quota),
        // 로그인 화면이 사용량 글보다 먼저예요.
        (200, None, "accounts.google.com quota", AccessSetting),
        // 구글이 잠깐 탈 난 화면은 '예전 버전'이 아니라 '닿지 않아요'예요(점검 GASREAL-3: 기다리면 풀리는데 사장님께 다시
        // 배포하라고 했어요). 상태 번호는 200일 때도 있어요.
        (500, None, "", Unreachable),
        (502, None, "<html>502. That’s an error.</html>", Unreachable),
        (429, None, "<html>Too Many Requests</html>", Unreachable),
        (
            200,
            None,
            "There are too many scripts running simultaneously for this Google user account.",
            Unreachable,
        ),
        (
            200,
            None,
            "<html>Server error occurred, please try again.</html>",
            Unreachable,
        ),
        (
            404,
            None,
            "<p>Sorry, unable to open the file at this time.</p>",
            Unreachable,
        ),
        (200, None, "<html></html>", Unreachable),
        // 진짜 예전 배포: 함수 이름은 어느 말의 화면에나 있어요. 승인이 필요한 화면도 다시 배포·`setup`이 풀어요.
        (
            200,
            None,
            "<html>Script function not found: doPost</html>",
            OldDeploy,
        ),
        (500, None, "Script function not found: DOPOST", OldDeploy),
        (
            200,
            None,
            "<p>Authorization is required to perform that action.</p>",
            OldDeploy,
        ),
        (
            200,
            None,
            "<p>이 작업을 하려면 승인이 필요합니다.</p>",
            OldDeploy,
        ),
        (307, Some("https://example.invalid/x"), "", OldDeploy),
        (302, None, "", OldDeploy),
    ];
    for (status, location, body, want) in cases {
        assert_eq!(
            classify_non_json(status, location, body),
            want,
            "{status} {location:?} {body}"
        );
    }
}

// ---- 진짜 HTTP 입구: 시험 안에서 띄우는 아주 작은 받는 쪽 ----

/// 받는 쪽이 본 요청 하나.
#[derive(Clone)]
struct Got {
    method: String,
    path: String,
    /// (소문자 이름, 값)
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Got {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }

    fn header_all(&self, name: &str) -> Vec<&str> {
        self.headers
            .iter()
            .filter(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
            .collect()
    }
}

/// 받는 쪽이 할 답.
enum Answer {
    Send {
        status: &'static str,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
    },
    /// 아무것도 보내지 않고 연결을 끊어요.
    HangUp,
    /// 답하지 않고 받는 쪽이 끝날 때까지 붙잡고 있어요.
    Stall,
}

impl Answer {
    fn json(v: &Value) -> Answer {
        Answer::Send {
            status: "200 OK",
            headers: vec![("Content-Type".to_string(), "application/json".to_string())],
            body: v.to_string().into_bytes(),
        }
    }

    fn html(text: &str) -> Answer {
        Answer::page("200 OK", text)
    }

    fn page(status: &'static str, text: &str) -> Answer {
        Answer::Send {
            status,
            headers: vec![(
                "Content-Type".to_string(),
                "text/html; charset=utf-8".to_string(),
            )],
            body: text.as_bytes().to_vec(),
        }
    }

    fn redirect(to: String) -> Answer {
        Answer::Send {
            status: "302 Moved Temporarily",
            headers: vec![("Location".to_string(), to)],
            body: b"<html>moved</html>".to_vec(),
        }
    }
}

type Answerer = dyn Fn(&Got, u16) -> Answer + Send;

/// 127.0.0.1의 빈 포트에서 연결 하나에 요청 하나를 받고 `Connection: close`로 답해요.
struct MiniServer {
    port: u16,
    got: Arc<Mutex<Vec<Got>>>,
    stop: Arc<AtomicBool>,
    thread: Option<thread::JoinHandle<()>>,
}

impl MiniServer {
    fn start(answer: impl Fn(&Got, u16) -> Answer + Send + 'static) -> MiniServer {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();
        let got = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let thread = {
            let got = Arc::clone(&got);
            let stop = Arc::clone(&stop);
            let answer: Box<Answerer> = Box::new(answer);
            thread::spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((stream, _)) => serve_one(stream, &*answer, port, &got, &stop),
                        Err(_) => thread::sleep(Duration::from_millis(5)),
                    }
                }
            })
        };
        MiniServer {
            port,
            got,
            stop,
            thread: Some(thread),
        }
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }

    fn got(&self) -> Vec<Got> {
        self.got.lock().unwrap().clone()
    }
}

impl Drop for MiniServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn serve_one(
    mut stream: TcpStream,
    answer: &Answerer,
    port: u16,
    got: &Mutex<Vec<Got>>,
    stop: &AtomicBool,
) {
    // 윈도우에서는 받은 연결이 듣는 소켓의 '막지 않음'을 물려받아서 다시 막는 쪽으로 돌려요.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let Some(request) = read_request(&mut stream) else {
        return;
    };
    got.lock().unwrap().push(request.clone());
    match answer(&request, port) {
        Answer::HangUp => {}
        Answer::Stall => {
            while !stop.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(10));
            }
        }
        Answer::Send {
            status,
            headers,
            body,
        } => {
            let mut head = format!("HTTP/1.1 {status}\r\n");
            for (name, value) in &headers {
                head.push_str(&format!("{name}: {value}\r\n"));
            }
            head.push_str(&format!(
                "Content-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            ));
            let _ = stream
                .write_all(head.as_bytes())
                .and_then(|()| stream.write_all(&body))
                .and_then(|()| stream.flush());
        }
    }
}

fn read_line(stream: &mut TcpStream) -> Option<String> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    while !line.ends_with(b"\r\n") {
        if stream.read(&mut byte).ok()? == 0 || line.len() > 65_536 {
            return None;
        }
        line.push(byte[0]);
    }
    line.truncate(line.len() - 2);
    String::from_utf8(line).ok()
}

fn read_request(stream: &mut TcpStream) -> Option<Got> {
    let first = read_line(stream)?;
    let mut parts = first.split(' ');
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();
    let mut headers = Vec::new();
    loop {
        let line = read_line(stream)?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
    }
    let mut got = Got {
        method,
        path,
        headers,
        body: Vec::new(),
    };
    let length: Option<usize> = got.header("content-length").and_then(|v| v.parse().ok());
    let chunked = got
        .header("transfer-encoding")
        .is_some_and(|v| v.eq_ignore_ascii_case("chunked"));
    if let Some(length) = length {
        got.body = vec![0u8; length];
        stream.read_exact(&mut got.body).ok()?;
    } else if chunked {
        loop {
            let size_line = read_line(stream)?;
            let size = usize::from_str_radix(size_line.split(';').next()?.trim(), 16).ok()?;
            if size == 0 {
                while !read_line(stream)?.is_empty() {}
                break;
            }
            let mut chunk = vec![0u8; size];
            stream.read_exact(&mut chunk).ok()?;
            got.body.extend_from_slice(&chunk);
            read_line(stream)?;
        }
    }
    Some(got)
}

fn local_door() -> HttpDoor {
    HttpDoor::with_hosts("http://127.0.0.1:", "http://127.0.0.1:")
}

#[test]
fn http_door_follows_one_redirect_then_get() {
    let env = envelope("hello", json!({"server_version": "0.1.0"}));
    for data_len in [0usize, 5_600_000] {
        let server = MiniServer::start(move |got, port| {
            if got.method == "POST" {
                Answer::redirect(format!("http://127.0.0.1:{port}/out"))
            } else {
                let mut reply = json!({"ok": true, "now": 1});
                if data_len > 0 {
                    reply["data"] = json!("A".repeat(data_len));
                }
                Answer::json(&reply)
            }
        });
        let reply = local_door().send(&server.url("/exec"), &env, Duration::from_secs(10));
        let v = match reply {
            RawReply::Json(v) => v,
            other => panic!("JSON이 아니에요: {other:?}"),
        };
        assert_eq!(v["ok"], true);
        assert_eq!(v["now"], 1);
        if data_len > 0 {
            assert_eq!(v["data"].as_str().map(str::len), Some(data_len));
        } else {
            assert!(v.get("data").is_none());
        }
        let got = server.got();
        assert_eq!(got.len(), 2);
        assert_eq!(
            (got[0].method.as_str(), got[0].path.as_str()),
            ("POST", "/exec")
        );
        // 봉투에 공유 키가 있어서 `assert_eq!`로 찍지 않아요.
        let posted: Value = serde_json::from_slice(&got[0].body).unwrap();
        assert!(posted == env, "POST 본문이 봉투와 달라요");
        assert_eq!(got[0].header_all("content-type"), vec!["application/json"]);
        assert_eq!(got[0].header("user-agent"), Some(format!("goodphone-server/{}", goodphone_server::server_version()).as_str()));
        assert_eq!(
            (got[1].method.as_str(), got[1].path.as_str()),
            ("GET", "/out")
        );
    }
}

#[test]
fn http_door_get_failure_is_no_answer_and_post_is_not_repeated_inside() {
    let server = MiniServer::start(|got, port| {
        if got.method == "POST" {
            Answer::redirect(format!("http://127.0.0.1:{port}/out"))
        } else {
            Answer::HangUp
        }
    });
    let reply = local_door().send(
        &server.url("/exec"),
        &envelope("hello", json!({})),
        Duration::from_secs(5),
    );
    assert!(matches!(reply, RawReply::NoAnswer), "{reply:?}");
    let got = server.got();
    assert_eq!(got.iter().filter(|g| g.method == "POST").count(), 1);
    assert_eq!(got.iter().filter(|g| g.method == "GET").count(), 1);
}

#[test]
fn http_door_refuses_other_hosts() {
    let server = MiniServer::start(|got, _| {
        if got.method == "POST" {
            Answer::redirect("https://example.invalid/x".to_string())
        } else {
            Answer::json(&json!({"ok": true, "now": 1}))
        }
    });
    let env = envelope("hello", json!({}));
    let real = HttpDoor::new();
    for url in [
        server.url("/exec"),
        "https://script.google.com.evil.invalid/x".to_string(),
        "http://script.google.com/macros/s/TEST/exec".to_string(),
    ] {
        let reply = real.send(&url, &env, Duration::from_secs(2));
        assert!(matches!(reply, RawReply::NoAnswer), "{url}: {reply:?}");
    }
    assert!(server.got().is_empty());

    // 허락되지 않은 곳으로 넘기면 따라가지 않아요.
    let reply = local_door().send(&server.url("/exec"), &env, Duration::from_secs(5));
    assert!(
        matches!(reply, RawReply::NonJson(DoorState::OldDeploy)),
        "{reply:?}"
    );
    let got = server.got();
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].method, "POST");
}

#[test]
fn http_door_sorts_direct_answers() {
    let server = MiniServer::start(|got, _| match got.path.as_str() {
        "/json" => Answer::json(&json!({"ok": false, "code": "bad_key", "now": 1})),
        "/array" => Answer::json(&json!([1, 2])),
        "/html" => Answer::html("<html>스크립트 함수를 찾을 수 없습니다: doPost</html>"),
        "/quota" => Answer::html("Service invoked too many times for one day"),
        "/login" => {
            Answer::redirect("https://accounts.google.com/ServiceLogin?continue=x".to_string())
        }
        "/big" => {
            let limit = usize::try_from(limits::DOOR_REPLY_MAX).unwrap();
            Answer::json(&json!({"ok": true, "now": 1, "data": "A".repeat(limit)}))
        }
        "/busy" => Answer::html("There are too many scripts running simultaneously."),
        "/502" => Answer::page("502 Bad Gateway", "<html>502. That’s an error.</html>"),
        "/503" => Answer::page("503 Service Unavailable", ""),
        "/429" => Answer::page("429 Too Many Requests", "<html>Too Many Requests</html>"),
        "/500-old" => Answer::page("500 Internal Server Error", "not found: doPost"),
        "/500-json" => Answer::page(
            "500 Internal Server Error",
            r#"{"ok": false, "code": "bad_key", "now": 1}"#,
        ),
        _ => Answer::HangUp,
    });
    let env = envelope("hello", json!({}));
    let send = |path: &str| local_door().send(&server.url(path), &env, Duration::from_secs(10));
    match send("/json") {
        RawReply::Json(v) => assert_eq!(v["code"], "bad_key"),
        other => panic!("JSON이 아니에요: {other:?}"),
    }
    for (path, want) in [
        ("/array", DoorState::OldDeploy),
        ("/html", DoorState::OldDeploy),
        ("/quota", DoorState::Quota),
        ("/login", DoorState::AccessSetting),
        ("/big", DoorState::OldDeploy),
        ("/busy", DoorState::Unreachable),
        ("/500-old", DoorState::OldDeploy),
    ] {
        let reply = send(path);
        assert!(
            matches!(reply, RawReply::NonJson(s) if s == want),
            "{path}: {reply:?}"
        );
    }
    // 구글이 잠깐 못 받은 것(429 · 5xx)은 답이 없는 것과 같아요: 부르는 쪽이 같은 요청 번호로 다시 보내요(점검 GASREAL-3).
    for path in ["/502", "/503", "/429"] {
        let reply = send(path);
        assert!(matches!(reply, RawReply::NoAnswer), "{path}: {reply:?}");
    }
    let reply = send("/500-json");
    assert!(
        matches!(&reply, RawReply::Json(v) if v["code"] == "bad_key"),
        "{reply:?}"
    );
    let reply = send("/hangup");
    assert!(matches!(reply, RawReply::NoAnswer), "{reply:?}");
}

/// 진짜 HTTP 입구로 `server`를 부르는 쪽(설정의 입구 주소가 그 받는 쪽이에요).
fn http_client(server: &MiniServer) -> (World, Arc<DoorClient>) {
    let w = world_with(
        Timing::default(),
        json!(server.url("/exec")),
        json!(DOOR_KEY),
    );
    let door = DoorClient::new(
        Arc::new(local_door()),
        w.settings.clone(),
        SERVER_ID.to_string(),
        w.clock.clone(),
        w.mode.clone(),
        Timing::default(),
        w.log.clone(),
    );
    (w, door)
}

/// 점검 GASREAL-3: 구글이 한 번 502 화면을 주고 바로 나으면, 같은 요청 번호로 다시 보낸 것이 되고 연결 상태도 그대로예요
/// (예전에는 한 번만 보내고 모든 PC에 '출퇴근 코드가 예전 버전이에요'를 띄웠어요).
#[tokio::test]
async fn a_google_hiccup_is_sent_again() {
    let tries = AtomicUsize::new(0);
    let server = MiniServer::start(move |_, _| match tries.fetch_add(1, Ordering::SeqCst) {
        0 => Answer::page("502 Bad Gateway", "<html>502. That’s an error.</html>"),
        _ => Answer::json(
            &json!({"ok": true, "now": T0, "code_ver": "1", "needs_redeploy": false}),
        ),
    });
    let (_w, door) = http_client(&server);
    let hello = door
        .hello(None)
        .await
        .unwrap_or_else(|e| panic!("hello: {e:?}"));
    assert_eq!(hello.code_ver, "1");
    assert_eq!(door.status().state, DoorState::Ok);
    let reqs: Vec<Value> = server
        .got()
        .iter()
        .map(|got| serde_json::from_slice::<Value>(&got.body).unwrap()["req"].clone())
        .collect();
    assert_eq!(reqs.len(), 2);
    assert_eq!(reqs[0], reqs[1], "같은 요청 번호");

    // 계속 그러면 '닿지 않아요'예요. '예전 버전이에요'라고 하지 않아요.
    let busy = MiniServer::start(|_, _| {
        Answer::html("There are too many scripts running simultaneously.")
    });
    let (_w, door) = http_client(&busy);
    assert_eq!(
        door.hello(None).await.unwrap_err(),
        DoorErr::Down(DoorState::Unreachable)
    );
    assert_eq!(door.status().state, DoorState::Unreachable);
}

#[test]
fn http_door_slow_or_closed_is_no_answer() {
    let server = MiniServer::start(|_, _| Answer::Stall);
    let env = envelope("hello", json!({}));
    let started = Instant::now();
    let reply = local_door().send(&server.url("/exec"), &env, Duration::from_millis(300));
    assert!(matches!(reply, RawReply::NoAnswer), "{reply:?}");
    assert!(started.elapsed() < Duration::from_secs(5));
    drop(server);

    // 아무도 듣지 않는 포트.
    let port = {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    let reply = local_door().send(
        &format!("http://127.0.0.1:{port}/exec"),
        &env,
        Duration::from_secs(2),
    );
    assert!(matches!(reply, RawReply::NoAnswer), "{reply:?}");
}
