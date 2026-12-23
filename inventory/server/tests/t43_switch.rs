//! 계획 3a Task 11: 판 바꾸기(조용함·직전 사본·건강 확인·3번 뒤 되돌리기·새 판 번호·확정).
//! 시험 exe는 늘 `0.7.6`이라고 답해서, 옛 판 폴더를 `0.7.5`로 두면 `0.7.6`으로 바꾸기가 '건강'이고 `0.7.7`로
//! 바꾸기가 '안 섬'이에요.

use goodphone_server::config::synced_files;
use goodphone_server::events::Role;
use goodphone_server::ids::version_triplet;
use goodphone_server::launcher::{
    child_exe, give_up_rollback, read_current, read_state, rollback_files, write_current,
    LaunchOpts, LaunchTiming, Launcher, LauncherState, StopSignal, ROLLBACK_STEPS, SWITCH_TRIES,
};
use goodphone_server::log::Log;
use goodphone_server::ops;
use goodphone_server::server_version;
use goodphone_server::testkit::{e2e_versions, free_port, Opts, TestServer};
use goodphone_server::update::fetch::staged_exe;
use goodphone_server::update::install::{self, SwitchRequest};
use rusqlite::{params, Connection, OpenFlags};
use serde_json::{json, Value};
use std::fs;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const MIN: i64 = 60_000;
const HOUR: i64 = 3_600_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;

fn timing() -> LaunchTiming {
    LaunchTiming {
        poll: Duration::from_millis(100),
        stop_grace: Duration::from_secs(5),
        health: Duration::from_secs(20),
        health_poll: Duration::from_millis(200),
        confirm: Duration::from_secs(2),
        backoff: [
            Duration::from_millis(200),
            Duration::from_millis(400),
            Duration::from_millis(800),
            Duration::from_secs(1),
        ],
        calm: Duration::from_secs(3),
    }
}

fn test_exe() -> &'static str {
    env!("CARGO_BIN_EXE_goodphone-server")
}

/// 임시 `P`·`D`와 시험 exe를 `P/versions/<처음 판>/`에 둔 시작 프로그램 자리.
struct Rig {
    _tmp: tempfile::TempDir,
    p: PathBuf,
    d: PathBuf,
    listen: SocketAddr,
    stop: StopSignal,
    thread: Option<JoinHandle<Result<(), String>>>,
}

impl Rig {
    fn new(first: &str) -> Rig {
        let tmp = tempfile::tempdir().expect("임시");
        let p = tmp.path().join("P");
        let d = tmp.path().join("D");
        fs::create_dir_all(&d).expect("D");
        let exe = child_exe(&p, first);
        fs::create_dir_all(exe.parent().expect("판 폴더")).expect("판 폴더");
        fs::copy(test_exe(), &exe).expect("시험 exe 복사");
        Rig {
            _tmp: tmp,
            p,
            d,
            listen: SocketAddr::from((Ipv4Addr::LOCALHOST, free_port())),
            stop: StopSignal::new(),
            thread: None,
        }
    }

    fn start(&mut self) {
        let opts = LaunchOpts {
            program_dir: self.p.clone(),
            data_dir: self.d.clone(),
            listen: self.listen,
            setup_listen: None,
            timing: timing(),
        };
        let log = Log::files(self.d.join("logs"), "launcher");
        self.stop = StopSignal::new();
        let stop = self.stop.clone();
        self.thread = Some(thread::spawn(move || Launcher::new(opts, log).run(&stop)));
    }

    fn stop_within(&mut self, within: Duration) -> Result<(), String> {
        self.stop.stop();
        let thread = self.thread.take().expect("돌고 있어요");
        let until = Instant::now() + within;
        while !thread.is_finished() {
            assert!(
                Instant::now() < until,
                "시작 프로그램이 {within:?} 안에 멈추지 않았어요"
            );
            thread::sleep(Duration::from_millis(20));
        }
        thread.join().expect("시작 프로그램 스레드")
    }

    fn hello(&self) -> Option<Value> {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .proxy(None)
            .timeout_global(Some(Duration::from_secs(2)))
            .build()
            .into();
        let mut resp = agent
            .get(&format!("http://{}/api/v1/hello", self.listen))
            .call()
            .ok()?;
        if resp.status().as_u16() != 200 {
            return None;
        }
        serde_json::from_str(&resp.body_mut().read_to_string().ok()?).ok()
    }

    fn wait_hello(&self, within: Duration) -> Option<Value> {
        let until = Instant::now() + within;
        while Instant::now() < until {
            if let Some(v) = self.hello() {
                return Some(v);
            }
            thread::sleep(Duration::from_millis(100));
        }
        None
    }

    /// 시험 exe를 `P/staging/<v>/`에 둬요.
    fn stage(&self, v: &str) {
        let exe = staged_exe(&self.p, v);
        fs::create_dir_all(exe.parent().expect("staging 폴더")).expect("staging 폴더");
        fs::copy(test_exe(), &exe).expect("staging exe");
    }

    /// 지금 DB의 사본(업데이트 직전 사본처럼)을 `<D>/backup/pre-update/x.sqlite`에 만들어요.
    fn pre_update_copy(&self) -> PathBuf {
        let dir = self.d.join("backup").join("pre-update");
        fs::create_dir_all(&dir).expect("pre-update");
        let dest = dir.join("x.sqlite");
        let conn = self.db_conn();
        conn.execute("VACUUM INTO ?1", [dest.to_str().expect("경로")])
            .expect("VACUUM INTO");
        dest
    }

    fn db_conn(&self) -> Connection {
        let conn = Connection::open(self.d.join("db").join("goodphone.sqlite")).expect("DB");
        conn.busy_timeout(Duration::from_secs(10)).expect("busy");
        conn
    }

    fn request(&self, v: &str, pre_update_db: &Path) {
        let req = json!({"v": 1, "version": v, "pre_update_db": pre_update_db, "requested_at": 0});
        fs::write(self.p.join("switch-request.json"), req.to_string()).expect("요청");
    }

    fn current(&self) -> Option<String> {
        read_current(&self.p).ok()
    }

    fn log_text(&self) -> String {
        let mut text = String::new();
        if let Ok(list) = fs::read_dir(self.d.join("logs")) {
            let mut names: Vec<PathBuf> = list.flatten().map(|e| e.path()).collect();
            names.sort();
            for path in names {
                let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if name.starts_with("launcher-") {
                    text.push_str(&fs::read_to_string(&path).unwrap_or_default());
                }
            }
        }
        text
    }

    /// 자식(서버) 로그 전체.
    fn server_log_text(&self) -> String {
        let mut text = String::new();
        if let Ok(list) = fs::read_dir(self.d.join("logs")) {
            let mut names: Vec<PathBuf> = list.flatten().map(|e| e.path()).collect();
            names.sort();
            for path in names {
                let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if name.starts_with("server-") {
                    text.push_str(&fs::read_to_string(&path).unwrap_or_default());
                }
            }
        }
        text
    }

    fn wait_until(&self, within: Duration, what: &str, cond: impl Fn(&Rig) -> bool) {
        let until = Instant::now() + within;
        while !cond(self) {
            assert!(
                Instant::now() < until,
                "{within:?} 안에 {what}이(가) 되지 않았어요\n{}",
                self.log_text()
            );
            thread::sleep(Duration::from_millis(100));
        }
    }

    /// `update-result.json`의 `result`, 없으면 DB(읽기 전용)의 `ops_update.last_result`.
    fn update_result(&self) -> Option<String> {
        if let Ok(text) = fs::read_to_string(self.d.join("update-result.json")) {
            let v: Value = serde_json::from_str(&text).ok()?;
            return v["result"].as_str().map(str::to_string);
        }
        let conn = Connection::open_with_flags(
            self.d.join("db").join("goodphone.sqlite"),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .ok()?;
        let v = ops::kv_get(&conn, "ops_update").ok()??;
        v["last_result"].as_str().map(str::to_string)
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.stop.stop();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn dir_names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .map(|l| {
            l.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

#[test]
fn switch_to_good_version_confirms() {
    let mut rig = Rig::new("0.7.5");
    write_current(&rig.p, "0.7.5").expect("current");
    rig.start();
    assert!(
        rig.wait_hello(Duration::from_secs(20)).is_some(),
        "옛 판이 서지 않았어요"
    );
    rig.stage("0.7.6");
    let pre = rig.pre_update_copy();
    rig.request("0.7.6", &pre);
    rig.wait_until(Duration::from_secs(20), "current 0.7.6", |r| {
        r.current().as_deref() == Some("0.7.6")
    });
    assert!(rig.wait_hello(Duration::from_secs(20)).is_some());
    rig.wait_until(Duration::from_secs(20), "확정", |r| {
        !r.p.join("launcher-state.json").exists()
    });
    assert_eq!(rig.update_result().as_deref(), Some("installed"));
    assert_eq!(dir_names(&rig.p.join("versions")), ["0.7.5", "0.7.6"]);
    assert_eq!(dir_names(&rig.p.join("staging")), Vec::<String>::new());
    assert!(!rig.p.join("switch-request.json").exists());
    assert_eq!(
        rig.hello().expect("hello")["server_version"],
        json!("0.7.6")
    );
    // 새 판 exe는 이름을 바꾸기 전에 디스크에 내려요(바꾼 직후 전기가 나가도 빈 exe가 남아 멀쩡한 판을 되돌리지 않게, 최종
    // 점검 CRASH-2).
    let mut tmp = child_exe(&rig.p, "0.7.6").into_os_string();
    tmp.push(".tmp");
    assert!(
        synced_files().contains(&PathBuf::from(tmp)),
        "새 판 exe를 디스크에 내리지 않았어요"
    );
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
    let log = rig.log_text();
    assert!(log.contains("child_start version=0.7.6"), "{log}");
}

#[test]
fn broken_version_rolls_back() {
    let mut rig = Rig::new("0.7.6");
    write_current(&rig.p, "0.7.6").expect("current");
    rig.start();
    let before = rig.wait_hello(Duration::from_secs(20)).expect("처음 판");
    let epoch = before["epoch"].as_str().expect("epoch").to_string();
    let server_id = fs::read_to_string(rig.d.join("server_id")).expect("server_id");
    let pre = rig.pre_update_copy();
    rig.db_conn()
        .execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('test_after_copy', '1', 0)",
            [],
        )
        .expect("사본 뒤 쓰기");
    rig.stage("0.7.7");
    let gz = rig.p.join("staging").join("0.7.7.exe.gz");
    fs::write(&gz, b"gz").expect("받은 것");
    rig.request("0.7.7", &pre);
    rig.wait_until(Duration::from_secs(60), "되돌리기", |r| {
        r.current().as_deref() == Some("0.7.6")
            && !r.p.join("launcher-state.json").exists()
            && r.log_text().contains("child_start version=0.7.7")
    });
    assert!(!rig.p.join("versions").join("0.7.7").exists());
    assert!(
        !rig.p.join("staging").join("0.7.7").exists(),
        "되돌린 판의 staging 폴더가 남았어요"
    );
    assert!(!gz.exists(), "되돌린 판의 exe.gz가 남았어요");
    let log = rig.log_text();
    assert_eq!(
        log.matches("child_start version=0.7.7").count(),
        SWITCH_TRIES as usize,
        "{log}"
    );
    let after = rig.wait_hello(Duration::from_secs(20)).expect("되돌린 판");
    assert_eq!(after["server_version"], json!("0.7.6"));
    assert_ne!(
        after["epoch"].as_str(),
        Some(epoch.as_str()),
        "판 번호가 그대로예요"
    );
    assert!(!rig.d.join("rotate-epoch").exists());
    let n: i64 = rig
        .db_conn()
        .query_row(
            "SELECT COUNT(*) FROM local_kv WHERE key = 'test_after_copy'",
            [],
            |r| r.get(0),
        )
        .expect("local_kv");
    assert_eq!(n, 0, "업데이트 직전 사본으로 돌아가지 않았어요");
    assert_eq!(
        fs::read_to_string(rig.d.join("server_id")).expect("server_id"),
        server_id
    );
    assert_eq!(rig.update_result().as_deref(), Some("rolled_back"));
    assert!(pre.exists(), "업데이트 직전 사본은 지우지 않아요");
    // 되살릴 DB 사본은 이름을 바꾸기 전에 디스크에 내려요(전기가 나가도 빈 DB가 되지 않게).
    let restore = rig.d.join("db").join("goodphone.sqlite.gp-restore");
    assert!(
        synced_files().contains(&restore),
        "되살릴 DB 사본을 디스크에 내리지 않았어요"
    );
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
}

/// SQLite 머리를 가진 가짜 직전 사본.
const OLD_DB: &[u8] = b"SQLite format 3\0old";

fn state(phase: &str, previous: &str, version: &str, pre: &Path) -> LauncherState {
    LauncherState {
        phase: phase.to_string(),
        previous: previous.to_string(),
        version: version.to_string(),
        pre_update_db: pre.to_path_buf(),
        tries: 0,
        healthy_at: None,
    }
}

fn write_state(p: &Path, s: &LauncherState) {
    fs::write(
        p.join("launcher-state.json"),
        serde_json::to_string(s).expect("상태 JSON"),
    )
    .expect("상태 파일");
}

#[test]
fn rollback_resumes_after_each_step() {
    let exe = fs::read(test_exe()).expect("시험 exe");
    assert_eq!(ROLLBACK_STEPS, 7);
    for n in 1..=ROLLBACK_STEPS {
        let tmp = tempfile::tempdir().expect("임시");
        let p = tmp.path().join("P");
        let d = tmp.path().join("D");
        let old_exe = child_exe(&p, "0.7.6");
        fs::create_dir_all(old_exe.parent().expect("판")).expect("판");
        fs::write(&old_exe, &exe).expect("옛 판");
        let new_exe = child_exe(&p, "0.7.7");
        fs::create_dir_all(new_exe.parent().expect("판")).expect("판");
        fs::write(&new_exe, b"new exe").expect("새 판");
        let staged = staged_exe(&p, "0.7.7");
        fs::create_dir_all(staged.parent().expect("staging")).expect("staging");
        fs::write(&staged, b"new exe").expect("받아 둔 판");
        let gz = p.join("staging").join("0.7.7.exe.gz");
        fs::write(&gz, b"gz").expect("받은 것");
        write_current(&p, "0.7.7").expect("current");
        let db_dir = d.join("db");
        fs::create_dir_all(&db_dir).expect("db");
        fs::write(db_dir.join("goodphone.sqlite"), b"new").expect("DB");
        fs::write(db_dir.join("goodphone.sqlite-wal"), b"wal").expect("WAL");
        let pre = d.join("backup").join("pre-update").join("x.sqlite");
        fs::create_dir_all(pre.parent().expect("폴더")).expect("폴더");
        fs::write(&pre, OLD_DB).expect("직전 사본");
        let s = state("rolling_back", "0.7.6", "0.7.7", &pre);
        write_state(&p, &s);

        assert!(
            !rollback_files(&p, &d, &s, Some(n)).expect("되돌리기"),
            "n={n}"
        );
        if n < ROLLBACK_STEPS {
            let again = read_state(&p).expect("상태 파일이 남아요");
            assert_eq!(again.phase, "rolling_back");
            assert!(rollback_files(&p, &d, &again, None).expect("다시"), "n={n}");
        }
        assert_eq!(
            fs::read(db_dir.join("goodphone.sqlite")).expect("DB"),
            OLD_DB,
            "n={n}"
        );
        assert!(!db_dir.join("goodphone.sqlite-wal").exists(), "n={n}");
        // 되돌리기 전 DB(새 판이 쓴 것)는 지우지 않고 옆 폴더에 둬요(-wal도 같이).
        let aside = db_dir.join("before-rollback-x");
        assert_eq!(
            fs::read(aside.join("goodphone.sqlite")).expect("옮겨 둔 DB"),
            b"new",
            "n={n}"
        );
        assert_eq!(
            fs::read(aside.join("goodphone.sqlite-wal")).expect("옮겨 둔 WAL"),
            b"wal",
            "n={n}"
        );
        assert!(d.join("rotate-epoch").exists(), "n={n}");
        assert_eq!(read_current(&p).as_deref(), Ok("0.7.6"), "n={n}");
        assert!(fs::read(&old_exe).expect("옛 판") == exe, "n={n}");
        assert!(!p.join("versions").join("0.7.7").exists(), "n={n}");
        assert!(!p.join("staging").join("0.7.7").exists(), "n={n}");
        assert!(!gz.exists(), "n={n}");
        assert!(!p.join("launcher-state.json").exists(), "n={n}");
        let result: Value =
            serde_json::from_str(&fs::read_to_string(d.join("update-result.json")).expect("결과"))
                .expect("결과 JSON");
        assert_eq!(result["result"], json!("rolled_back"), "n={n}");
        assert_eq!(result["version"], json!("0.7.7"), "n={n}");
        assert!(pre.exists(), "n={n}");
    }
}

#[test]
fn launcher_refuses_old_or_busy() {
    let mut rig = Rig::new("0.7.6");
    write_current(&rig.p, "0.7.6").expect("current");
    rig.start();
    assert!(rig.wait_hello(Duration::from_secs(20)).is_some());
    let pre = rig.pre_update_copy();
    rig.stage("0.7.5");
    rig.request("0.7.5", &pre);
    rig.wait_until(Duration::from_secs(30), "옛 판 요청 거절", |r| {
        !r.p.join("switch-request.json").exists()
    });
    assert_eq!(rig.current().as_deref(), Some("0.7.6"));
    assert!(rig.log_text().contains("switch_not_newer"));
    // 거절도 자식에게 알려요(자식이 '요청함'을 풀고 다음에 다시 해요). 자식이 먼저 읽어 지웠을 수도 있어요:
    // 그때는 자식 로그에 `update_result result=refused`가 남아요(둘 중 하나는 꼭 있어야 해요).
    match fs::read_to_string(rig.d.join("update-result.json")) {
        Ok(text) => {
            let refused: Value = serde_json::from_str(&text).expect("결과 JSON");
            assert_eq!(refused["result"], json!("refused"));
            assert_eq!(refused["version"], json!("0.7.5"));
        }
        Err(_) => assert!(
            rig.server_log_text()
                .contains("update_result result=refused"),
            "거절 결과가 파일에도 자식 로그에도 없어요"
        ),
    }
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));

    write_state(&rig.p, &state("switching", "0.7.5", "0.7.6", &pre));
    rig.stage("0.7.7");
    rig.request("0.7.7", &pre);
    rig.start();
    rig.wait_until(Duration::from_secs(10), "switch_busy", |r| {
        r.log_text().contains("switch_busy")
    });
    assert!(!rig.p.join("switch-request.json").exists());
    rig.wait_until(
        Duration::from_secs(20),
        "이어 한 바꾸기의 확정",
        |r| !r.p.join("launcher-state.json").exists(),
    );
    assert_eq!(rig.current().as_deref(), Some("0.7.6"));
    assert!(!rig.p.join("versions").join("0.7.7").exists());
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
}

/// 첫 판으로 한 번 띄워 DB를 만들고 표시 줄을 넣은 뒤 멈춘 자리와 그 직전 사본.
fn rig_with_db(first: &str) -> (Rig, PathBuf) {
    let mut rig = Rig::new(first);
    write_current(&rig.p, first).expect("current");
    rig.start();
    assert!(rig.wait_hello(Duration::from_secs(20)).is_some());
    let pre = rig.pre_update_copy();
    rig.db_conn()
        .execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('test_live', '1', 0)",
            [],
        )
        .expect("사본 뒤 쓰기");
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
    (rig, pre)
}

fn has_live_row(rig: &Rig) -> bool {
    rig.db_conn()
        .query_row(
            "SELECT COUNT(*) FROM local_kv WHERE key = 'test_live'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .expect("local_kv")
        == 1
}

/// 시작 프로그램이 다시 켜져 하던 바꾸기를 이어 할 때는 예전에 적은 '답한 때'를 믿지 않고 `hello`부터 다시 봐요
/// (점검 O2: 컴퓨터가 꺼졌다 켜지면 확인 없이 확정되던 것).
#[test]
fn resumed_switch_rechecks_health() {
    let (mut rig, pre) = rig_with_db("0.7.6");
    let exe = child_exe(&rig.p, "0.7.7");
    fs::create_dir_all(exe.parent().expect("판")).expect("판");
    fs::copy(test_exe(), &exe).expect("0.7.6라고 답하는 exe");
    write_current(&rig.p, "0.7.7").expect("current");
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("시각")
        .as_millis() as i64;
    let mut s = state("switching", "0.7.6", "0.7.7", &pre);
    s.healthy_at = Some(now_ms - HOUR);
    write_state(&rig.p, &s);
    rig.start();
    rig.wait_until(Duration::from_secs(60), "되돌리기", |r| {
        r.current().as_deref() == Some("0.7.6") && !r.p.join("launcher-state.json").exists()
    });
    assert_eq!(rig.update_result().as_deref(), Some("rolled_back"));
    assert!(
        rig.log_text().contains("switch_unhealthy"),
        "{}",
        rig.log_text()
    );
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
}

/// 새 판을 못 띄우면(백신이 잠깐 잡는 때 등) 잠깐씩 쉬었다 다시 해요(점검 O1: 쉬지 않고 3번 세고 되돌리던 것).
#[test]
fn spawn_failures_wait_between_tries() {
    let (mut rig, pre) = rig_with_db("0.7.6");
    write_current(&rig.p, "0.7.7").expect("current");
    write_state(&rig.p, &state("switching", "0.7.6", "0.7.7", &pre));
    let began = Instant::now();
    rig.start();
    rig.wait_until(Duration::from_secs(30), "되돌리기", |r| {
        !r.p.join("launcher-state.json").exists()
    });
    let took = began.elapsed();
    let t = timing();
    assert!(
        took >= t.backoff[0] + t.backoff[1],
        "쉬지 않고 다시 했어요: {took:?}"
    );
    assert_eq!(
        rig.log_text()
            .matches("child_spawn_failed version=0.7.7")
            .count(),
        SWITCH_TRIES as usize
    );
    assert_eq!(rig.current().as_deref(), Some("0.7.6"));
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
}

/// 직전 사본이 SQLite가 아니면 DB를 건드리지 않고, 몇 번 해 봐도 안 되면 DB는 그대로 둔 채 옛 판으로 돌아가요
/// (점검 O4: 서버 없이 끝없이 다시 하던 것).
#[test]
fn bad_snapshot_gives_up_and_keeps_db() {
    let (mut rig, _pre) = rig_with_db("0.7.6");
    let exe = child_exe(&rig.p, "0.7.7");
    fs::create_dir_all(exe.parent().expect("판")).expect("판");
    fs::write(&exe, b"broken").expect("새 판");
    write_current(&rig.p, "0.7.7").expect("current");
    let bad = rig.d.join("backup").join("pre-update").join("bad.sqlite");
    fs::write(&bad, b"not a database").expect("망가진 사본");
    write_state(&rig.p, &state("rolling_back", "0.7.6", "0.7.7", &bad));
    rig.start();
    rig.wait_until(Duration::from_secs(60), "포기", |r| {
        !r.p.join("launcher-state.json").exists()
    });
    assert!(
        rig.log_text().contains("rollback_gave_up"),
        "{}",
        rig.log_text()
    );
    assert_eq!(rig.current().as_deref(), Some("0.7.6"));
    let after = rig.wait_hello(Duration::from_secs(20)).expect("옛 판");
    assert_eq!(after["server_version"], json!("0.7.6"));
    assert!(has_live_row(&rig), "지금 DB를 잃었어요");
    assert_eq!(rig.update_result().as_deref(), Some("rolled_back"));
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
}

/// 포기할 때 옆 폴더로 옮겨 둔 지금 DB가 있고 제자리가 비었으면 제자리로 돌려놔요.
#[test]
fn give_up_moves_live_db_back() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path().join("P");
    let d = tmp.path().join("D");
    fs::create_dir_all(&p).expect("P");
    write_current(&p, "0.7.7").expect("current");
    let db_dir = d.join("db");
    let aside = db_dir.join("before-rollback-x");
    fs::create_dir_all(&aside).expect("옆 폴더");
    fs::write(aside.join("goodphone.sqlite"), b"new").expect("DB");
    fs::write(aside.join("goodphone.sqlite-wal"), b"wal").expect("WAL");
    let pre = d.join("backup").join("pre-update").join("x.sqlite");
    let s = state("rolling_back", "0.7.6", "0.7.7", &pre);
    write_state(&p, &s);
    give_up_rollback(&p, &d, &s).expect("포기");
    assert_eq!(
        fs::read(db_dir.join("goodphone.sqlite")).expect("DB"),
        b"new"
    );
    assert_eq!(
        fs::read(db_dir.join("goodphone.sqlite-wal")).expect("WAL"),
        b"wal"
    );
    assert_eq!(read_current(&p).as_deref(), Ok("0.7.6"));
    assert!(!p.join("launcher-state.json").exists());
    let result: Value =
        serde_json::from_str(&fs::read_to_string(d.join("update-result.json")).expect("결과"))
            .expect("결과 JSON");
    assert_eq!(result["result"], json!("rolled_back"));
    // 제자리에 DB가 있으면(되살린 뒤) 옆 폴더는 그대로 둬요.
    fs::create_dir_all(&aside).expect("옆 폴더");
    fs::write(aside.join("goodphone.sqlite"), b"aside").expect("DB");
    write_state(&p, &s);
    give_up_rollback(&p, &d, &s).expect("포기");
    assert_eq!(
        fs::read(db_dir.join("goodphone.sqlite")).expect("DB"),
        b"new"
    );
    assert_eq!(
        fs::read(aside.join("goodphone.sqlite")).expect("옆 DB"),
        b"aside"
    );
}

/// 프로그램 폴더를 가진 시험 서버(설치 끝, 뒤의 일 없음).
fn server_at(now_ms: i64, p: &Path) -> TestServer {
    let ts = TestServer::start_with(Opts {
        now_ms,
        jobs: false,
        program_dir: Some(p.to_path_buf()),
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, now_ms).expect("설치 끝");
    ts
}

fn set_update(ts: &TestServer, v: Value) {
    let now = ts.state.clock.now_ms();
    ts.write(|tx| ops::kv_set(tx, "ops_update", &v, now))
        .expect("ops_update");
}

fn kv_update(ts: &TestServer) -> Value {
    ts.read(|c| ops::kv_get(c, "ops_update"))
        .expect("local_kv")
        .unwrap_or(Value::Null)
}

/// 판 파일을 `staging/<v>/`에 둬요(내용은 아무것).
fn put_staged(p: &Path, v: &str) {
    let exe = staged_exe(p, v);
    fs::create_dir_all(exe.parent().expect("폴더")).expect("폴더");
    fs::write(&exe, b"staged").expect("staged exe");
}

/// 조용함: 마지막 쓰기가 `ago_ms` 전이었던 것으로 해요.
fn quiet_for(ts: &TestServer, ago_ms: i64, count: u64) {
    let now = ts.state.clock.now_ms();
    ts.state.core.observe_writes(count, now - ago_ms);
}

#[test]
fn staged_must_be_newer() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path().join("P");
    let ts = server_at(KST_1205 + 3 * HOUR, &p);
    let now = ts.state.clock.now_ms();
    quiet_for(&ts, 5 * MIN, 1);
    for v in [goodphone_server::server_version(), "0.0.1"] {
        put_staged(&p, v);
        set_update(
            &ts,
            json!({"last_check_at": now, "last_result": "staged", "staged_version": v}),
        );
        assert!(!install::install_due(&ts.state, now), "{v}");
        assert_eq!(
            ts.run(install::request_switch(&ts.state, v)),
            Err("not_newer".to_string()),
            "{v}"
        );
        assert!(!p.join("switch-request.json").exists());
        assert!(!install::newer_than_running(v));
    }
    assert!(install::newer_than_running("0.7.7"));
    assert!(install::newer_than_running("0.10.0"));
}

#[test]
fn boot_clears_old_staged() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path().join("P");
    let ts = server_at(KST_1205, &p);
    let current = goodphone_server::server_version();
    set_update(
        &ts,
        json!({"last_check_at": 5, "last_result": "staged", "staged_version": current}),
    );
    let ts = ts.restart();
    let u = kv_update(&ts);
    assert_eq!(u["staged_version"], Value::Null);
    assert_eq!(u["last_result"], json!("staged"));
    assert_eq!(u["last_check_at"], json!(5));
    set_update(
        &ts,
        json!({"last_check_at": 5, "last_result": "staged", "staged_version": "99.0.0"}),
    );
    let ts = ts.restart();
    assert_eq!(kv_update(&ts)["staged_version"], json!("99.0.0"));
}

#[test]
fn install_rules() {
    let at = |h: i64, m: i64| KST_1205 + h * HOUR + m * MIN;
    assert!(!install::in_window(at(1, 59)));
    assert!(install::in_window(at(2, 0)));
    assert!(install::in_window(at(4, 59)));
    assert!(!install::in_window(at(5, 0)));
    assert!(!install::in_window(at(14, 0)));

    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path().join("P");
    let ts = server_at(at(3, 0), &p);
    let st = &ts.state;
    put_staged(&p, "0.7.7");
    set_update(
        &ts,
        json!({"last_check_at": at(2, 0), "last_result": "staged", "staged_version": "0.7.7"}),
    );
    let now = st.clock.now_ms();
    quiet_for(&ts, 4 * MIN, 1);
    assert!(!install::install_due(st, now));
    quiet_for(&ts, 5 * MIN, 2);
    assert!(install::install_due(st, now));
    // 창 밖이면 안 해요.
    assert!(!install::install_due(st, at(5, 0)));
    // 재시작 대기면 안 하고 그날 '건너뜀'으로 적어요.
    ts.win.set_reboot_pending(Some(true));
    assert!(!install::install_due(st, now));
    let u = kv_update(&ts);
    assert_eq!(u["last_result"], json!("skipped"));
    assert_eq!(u["staged_version"], json!("0.7.7"));
    ts.win.set_reboot_pending(Some(false));
    assert!(install::install_due(st, now));

    let req: SwitchRequest = ts
        .run(install::request_switch(st, "0.7.7"))
        .expect("바꾸기 요청");
    let written: SwitchRequest = serde_json::from_str(
        &fs::read_to_string(p.join("switch-request.json")).expect("요청 파일"),
    )
    .expect("요청 JSON");
    assert_eq!(written, req);
    assert_eq!(req.v, 1);
    assert_eq!(req.version, "0.7.7");
    assert!(req.pre_update_db.is_file());
    assert!(req
        .pre_update_db
        .starts_with(st.cfg.backup_dir().join("pre-update")));
    // 되돌리기의 하나뿐인 원본이라 요청 파일을 쓰기 전에 디스크에 내려요.
    assert!(
        synced_files().contains(&req.pre_update_db),
        "업데이트 직전 사본을 디스크에 내리지 않았어요"
    );
    let check: String = Connection::open(&req.pre_update_db)
        .expect("사본")
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .expect("확인");
    assert_eq!(check, "ok");
    let ledger: (String, i64, String) = ts.read(|c| {
        c.query_row(
            "SELECT kind, ok, local_path FROM backup_runs WHERE kind = 'pre_update'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("장부")
    });
    assert_eq!(ledger.1, 1);
    assert!(ledger.2.starts_with("backup/pre-update/"), "{}", ledger.2);
    assert!(st.core.switch_requested());
    assert!(!install::install_due(st, now));
    // 사본을 세 번 만들면 새 것 2개만 남아요.
    for _ in 0..2 {
        ts.clock.add(1_000);
        ts.run(install::request_switch(st, "0.7.7"))
            .expect("바꾸기 요청");
    }
    assert_eq!(dir_names(&st.cfg.backup_dir().join("pre-update")).len(), 2);
}

#[test]
fn rotate_marker_at_boot() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path().join("P");
    let ts = server_at(KST_1205, &p);
    let now = ts.state.clock.now_ms();
    let bid = "00000000-0000-4000-8000-0000000000e1";
    let token = ts
        .write(|tx| {
            tx.execute(
                "INSERT INTO devices(kind, install_id, person, state, first_seen_at, last_seen_at,
                     approved_by)
                 VALUES ('pc', ?1, '관리자', 'approved', ?2, ?2, '관리자')",
                params![bid, now],
            )?;
            let device_id = tx.last_insert_rowid();
            goodphone_server::pc::session::issue_pc_session(
                tx,
                device_id,
                Role::Admin,
                "관리자",
                None,
                None,
                false,
                now,
            )
            .map(|(token, _)| token)
        })
        .expect("PC 세션");
    let cookie = format!("__Host-gp_pc={token}; __Host-gp_bid={bid}");
    assert_eq!(
        ts.pc().with_cookie(&cookie).get("/pc/api/session").status,
        200
    );
    let epoch = ts.state.settings.epoch();
    fs::write(ts.state.cfg.data_dir.join("rotate-epoch"), now.to_string()).expect("표시");
    let ts = ts.restart();
    assert_ne!(ts.state.settings.epoch(), epoch);
    assert!(!ts.state.cfg.data_dir.join("rotate-epoch").exists());
    assert_eq!(
        ts.pc().with_cookie(&cookie).get("/pc/api/session").status,
        401
    );
    assert!(ts
        .log
        .lines()
        .iter()
        .any(|l| l.contains("epoch_rotated") && l.contains("why=rolled_back")));
}

/// 윈도우 끝에서 끝(t55 7·8번)이 쓰는 판 셋: 이 판보다 하나 아래, 이 판, 하나 위. 판을 올려도 그대로 맞아요.
#[test]
fn e2e_versions_around_current() {
    let s = |a: [&str; 3]| Some(a.map(String::from));
    assert_eq!(e2e_versions("0.1.0"), s(["0.0.9", "0.1.0", "0.1.1"]));
    assert_eq!(e2e_versions("1.4.7"), s(["1.4.6", "1.4.7", "1.4.8"]));
    assert_eq!(e2e_versions("2.0.0"), s(["1.9.9", "2.0.0", "2.0.1"]));
    assert_eq!(e2e_versions("0.0.0"), None);
    assert_eq!(e2e_versions("v1.2.3"), None);
    let [below, same, above] = e2e_versions(server_version()).expect("이 판");
    assert_eq!(same, server_version());
    let t = |v: &str| version_triplet(v).expect("판 번호");
    assert!(
        t(&below) < t(&same) && t(&same) < t(&above),
        "{below} {same} {above}"
    );
}
