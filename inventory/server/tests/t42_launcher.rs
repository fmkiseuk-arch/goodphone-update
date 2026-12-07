//! 계획 3a Task 10: 시작 프로그램(`launch`): `current` 판 띄우기 · 죽으면 다시 · 멈춤.

use goodphone_server::launcher::{
    child_exe, hello_version, next_action, read_current, write_current, LaunchOpts, LaunchTiming,
    Launcher, Next, StopSignal,
};
use goodphone_server::log::Log;
use goodphone_server::testkit::free_port;
use serde_json::Value;
use std::fs;
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// 시험의 짧은 기한.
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

/// 임시 `P`·`D`와 시험 exe를 `P/versions/0.1.0/`에 둔 시작 프로그램 자리.
struct Rig {
    _tmp: tempfile::TempDir,
    p: PathBuf,
    d: PathBuf,
    listen: SocketAddr,
    stop: StopSignal,
    thread: Option<JoinHandle<Result<(), String>>>,
}

impl Rig {
    fn new() -> Rig {
        let tmp = tempfile::tempdir().expect("임시");
        let p = tmp.path().join("P");
        let d = tmp.path().join("D");
        fs::create_dir_all(&d).expect("D");
        let exe = child_exe(&p, "0.1.0");
        fs::create_dir_all(exe.parent().expect("판 폴더")).expect("판 폴더");
        fs::copy(env!("CARGO_BIN_EXE_goodphone-server"), &exe).expect("시험 exe 복사");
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
        let stop = self.stop.clone();
        self.thread = Some(thread::spawn(move || Launcher::new(opts, log).run(&stop)));
    }

    /// 멈춤 신호를 보내고 `within` 안에 `run`이 돌아오는지 봐요.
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

    fn hello(&self) -> Option<String> {
        hello_version(self.listen, Duration::from_secs(2))
    }

    fn wait_hello(&self, want: &str, within: Duration) -> bool {
        let until = Instant::now() + within;
        while Instant::now() < until {
            if self.hello().as_deref() == Some(want) {
                return true;
            }
            thread::sleep(Duration::from_millis(100));
        }
        false
    }

    fn log_text(&self) -> String {
        launcher_log(&self.d)
    }

    fn child_pid(&self) -> Option<u32> {
        let text = fs::read_to_string(self.d.join("run.json")).ok()?;
        let v: Value = serde_json::from_str(&text).ok()?;
        v.get("pid")?.as_u64().map(|p| p as u32)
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

/// `<D>/logs/launcher-*.log`를 모두 이어 붙인 글.
fn launcher_log(d: &Path) -> String {
    let mut text = String::new();
    if let Ok(list) = fs::read_dir(d.join("logs")) {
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

fn kill_hard(pid: u32) {
    #[cfg(windows)]
    let status = Command::new("taskkill")
        .args(["/F", "/PID", &pid.to_string()])
        .status();
    #[cfg(not(windows))]
    let status = Command::new("kill").args(["-9", &pid.to_string()]).status();
    assert!(status.expect("kill").success(), "자식을 죽이지 못했어요");
}

fn connects(addr: SocketAddr) -> bool {
    TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok()
}

#[test]
fn next_action_table() {
    assert_eq!(next_action(None, true), Next::Done);
    assert_eq!(next_action(Some(0), true), Next::Done);
    assert_eq!(next_action(Some(3), false), Next::RestartNow);
    assert_eq!(next_action(Some(0), false), Next::Backoff);
    assert_eq!(next_action(Some(1), false), Next::Backoff);
    assert_eq!(next_action(None, false), Next::Backoff);
    let t = LaunchTiming::default();
    assert_eq!(t.poll, Duration::from_secs(2));
    assert_eq!(t.stop_grace, Duration::from_secs(30));
    assert_eq!(t.health, Duration::from_secs(60));
    assert_eq!(t.health_poll, Duration::from_secs(1));
    assert_eq!(t.confirm, Duration::from_secs(600));
    assert_eq!(t.backoff, [1, 5, 15, 30].map(Duration::from_secs));
    assert_eq!(t.calm, Duration::from_secs(600));
}

#[test]
fn starts_current_and_stops_cleanly() {
    let mut rig = Rig::new();
    write_current(&rig.p, "0.1.0").expect("current");
    rig.start();
    assert!(
        rig.wait_hello("0.1.0", Duration::from_secs(20)),
        "자식이 20초 안에 답하지 않았어요"
    );
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
    assert!(!connects(rig.listen), "멈춘 뒤에도 듣고 있어요");
    let log = rig.log_text();
    assert!(log.contains("launcher_start"), "{log}");
    assert!(log.contains("child_start version=0.1.0"), "{log}");
    assert!(log.contains("child_stop"), "{log}");
}

#[test]
fn restarts_after_crash() {
    let mut rig = Rig::new();
    write_current(&rig.p, "0.1.0").expect("current");
    rig.start();
    assert!(rig.wait_hello("0.1.0", Duration::from_secs(20)));
    let first = rig.child_pid().expect("run.json의 pid");
    kill_hard(first);
    let until = Instant::now() + Duration::from_secs(10);
    let mut back = false;
    while Instant::now() < until {
        let pid = rig.child_pid();
        if pid.is_some() && pid != Some(first) && rig.hello().as_deref() == Some("0.1.0") {
            back = true;
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    assert!(back, "죽은 뒤 10초 안에 새 자식이 답하지 않았어요");
    let log = rig.log_text();
    assert!(log.contains("child_exit"), "{log}");
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
}

#[test]
fn missing_current_waits() {
    let mut rig = Rig::new();
    rig.start();
    thread::sleep(Duration::from_secs(1));
    let log = rig.log_text();
    assert!(log.contains("no_current"), "{log}");
    assert_eq!(rig.hello(), None);
    write_current(&rig.p, "0.1.0").expect("current");
    assert!(
        rig.wait_hello("0.1.0", Duration::from_secs(20)),
        "current를 쓴 뒤 20초 안에 답하지 않았어요"
    );
    assert_eq!(rig.stop_within(Duration::from_secs(10)), Ok(()));
}

#[test]
fn current_text_rules() {
    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path();
    assert!(read_current(p).is_err(), "없으면 Err");
    fs::write(p.join("current"), "0.1.0\n").expect("current");
    assert_eq!(read_current(p), Ok("0.1.0".to_string()));
    for bad in ["../x", "", "0.1", "0.1.0.1", "a.b.c", "0.1.0 x"] {
        fs::write(p.join("current"), bad).expect("current");
        assert!(read_current(p).is_err(), "{bad:?}");
    }
    write_current(p, "1.2.3").expect("쓰기");
    assert_eq!(read_current(p), Ok("1.2.3".to_string()));
    assert_eq!(
        child_exe(p, "1.2.3"),
        p.join("versions")
            .join("1.2.3")
            .join(format!("goodphone-server{}", std::env::consts::EXE_SUFFIX))
    );
}
