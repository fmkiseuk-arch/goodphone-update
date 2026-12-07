//! 계획 3b Task 6: `cloudflared-update`의 차례(`cfupdate::run`, 가짜 `CfHost`), 서버가 `probe` 요청에 답하기
//! (`tick`의 `cf_probe`), `cfupdate-` 로그 정리, 다른 OS의 명령. Review Focus 4: 업데이트가 안 되면 옛 파일로 되돌려요.

use goodphone_server::cfupdate::{
    read_probe_result, run, write_probe_request, CfHost, CfResult, EVERY_MS, PROBE_REQUEST,
    PROBE_RESULT, RETRY_MS, STATE_FILE,
};
use goodphone_server::ops::{self, runlog};
use goodphone_server::testkit::{fake_cloudflared_bytes, Opts, TestServer};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const DAY: i64 = 24 * HOUR;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;
/// 한가한 때(한국 03:30).
const QUIET: i64 = KST_1205 + 3 * HOUR + 30 * MIN;

/// 시험의 연결 프로그램: 파일 글이 판을 정해요(`v1` = 2026.1.0, `v2` = 2026.2.0).
struct FakeHost {
    now: i64,
    exe: Option<PathBuf>,
    /// `run_update`가 exe에 쓰는 바이트(없으면 그대로).
    next: Option<Vec<u8>>,
    update_ok: bool,
    stop_ok: bool,
    /// `start_service`의 결과 차례(비면 `Ok`).
    starts: RefCell<VecDeque<Result<(), String>>>,
    probe: Option<bool>,
    calls: RefCell<Vec<&'static str>>,
}

impl FakeHost {
    fn new(dir: &Path) -> FakeHost {
        let exe = dir.join("cf").join("cloudflared.exe");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, b"v1").unwrap();
        FakeHost {
            now: QUIET,
            exe: Some(exe),
            next: Some(b"v2".to_vec()),
            update_ok: true,
            stop_ok: true,
            starts: RefCell::new(VecDeque::new()),
            probe: Some(true),
            calls: RefCell::new(Vec::new()),
        }
    }

    fn calls(&self) -> Vec<&'static str> {
        self.calls.borrow().clone()
    }

    fn exe_bytes(&self) -> Vec<u8> {
        fs::read(self.exe.as_ref().unwrap()).unwrap()
    }
}

impl CfHost for FakeHost {
    fn now_ms(&self) -> i64 {
        self.now
    }

    fn exe(&self) -> Option<PathBuf> {
        self.exe.clone()
    }

    fn version(&self, exe: &Path) -> Option<String> {
        match fs::read(exe).ok()?.as_slice() {
            b"v1" => Some("2026.1.0".to_string()),
            b"v2" => Some("2026.2.0".to_string()),
            _ => None,
        }
    }

    fn run_update(&self, exe: &Path) -> Result<(), String> {
        self.calls.borrow_mut().push("update");
        if let Some(next) = &self.next {
            fs::write(exe, next).unwrap();
        }
        if self.update_ok {
            Ok(())
        } else {
            Err("update".to_string())
        }
    }

    fn stop_service(&self) -> Result<(), String> {
        self.calls.borrow_mut().push("stop");
        if self.stop_ok {
            Ok(())
        } else {
            Err("stop".to_string())
        }
    }

    fn start_service(&self) -> Result<(), String> {
        self.calls.borrow_mut().push("start");
        self.starts.borrow_mut().pop_front().unwrap_or(Ok(()))
    }

    fn probe(&self, _data_dir: &Path) -> Option<bool> {
        self.calls.borrow_mut().push("probe");
        self.probe
    }
}

fn state(d: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(d.join(STATE_FILE)).expect("상태 파일")).expect("JSON")
}

fn write_state(d: &Path, last_at: i64, result: &str) {
    fs::write(
        d.join(STATE_FILE),
        json!({"v": 1, "last_at": last_at, "result": result, "from": "2026.1.0", "to": "2026.1.0"})
            .to_string(),
    )
    .unwrap();
}

fn copies(d: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(d.join("cloudflared"))
        .map(|l| {
            l.flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

#[test]
fn due_rules() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    fs::create_dir_all(&d).unwrap();
    // 한국 10:00은 바쁜 때: force여도 안 해요.
    let mut host = FakeHost::new(tmp.path());
    host.next = None;
    host.now = KST_1205 + 10 * HOUR;
    assert_eq!(run(&host, &d, false), CfResult::Skipped("busy"));
    assert_eq!(run(&host, &d, true), CfResult::Skipped("busy"));
    assert!(
        !d.join(STATE_FILE).exists(),
        "바쁜 때는 상태 파일을 안 바꿔요"
    );
    assert!(host.calls().is_empty());
    host.now = QUIET;
    // 마지막 성공에서 28일.
    write_state(&d, QUIET - 27 * DAY, "updated");
    assert_eq!(run(&host, &d, false), CfResult::Skipped("not_due"));
    assert_eq!(state(&d)["last_at"], json!(QUIET - 27 * DAY), "안 바꿔요");
    write_state(&d, QUIET - 28 * DAY, "updated");
    assert_eq!(
        run(&host, &d, false),
        CfResult::Current("2026.1.0".to_string())
    );
    assert_eq!(state(&d)["last_at"], json!(QUIET));
    assert_eq!(EVERY_MS, 28 * DAY);
    // 실패 뒤 하루.
    write_state(&d, QUIET - 23 * HOUR, "rolled_back");
    assert_eq!(run(&host, &d, false), CfResult::Skipped("not_due"));
    write_state(&d, QUIET - 24 * HOUR, "rolled_back");
    assert_eq!(
        run(&host, &d, false),
        CfResult::Current("2026.1.0".to_string())
    );
    assert_eq!(RETRY_MS, DAY);
    // force는 '때가 아님'을 건너뛰어요.
    write_state(&d, QUIET - HOUR, "current");
    assert_eq!(
        run(&host, &d, true),
        CfResult::Current("2026.1.0".to_string())
    );
    // 깨진 상태 파일이면 때가 된 것으로 봐요.
    fs::write(d.join(STATE_FILE), "{").unwrap();
    assert_eq!(
        run(&host, &d, false),
        CfResult::Current("2026.1.0".to_string())
    );
}

#[test]
fn no_service_skips() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let mut host = FakeHost::new(tmp.path());
    host.exe = None;
    assert_eq!(run(&host, &d, false), CfResult::Skipped("missing"));
    assert_eq!(state(&d)["result"], json!("missing"));
    assert!(host.calls().is_empty());
    // missing은 성공으로 쳐서 28일 뒤에 다시 봐요.
    assert_eq!(run(&host, &d, false), CfResult::Skipped("not_due"));
}

#[test]
fn same_version_is_current() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let mut host = FakeHost::new(tmp.path());
    host.next = None;
    assert_eq!(
        run(&host, &d, false),
        CfResult::Current("2026.1.0".to_string())
    );
    assert_eq!(host.calls(), ["update"]);
    assert_eq!(copies(&d), ["cloudflared-2026.1.0.exe"]);
    assert_eq!(
        fs::read(d.join("cloudflared").join("cloudflared-2026.1.0.exe")).unwrap(),
        b"v1"
    );
    assert_eq!(state(&d)["result"], json!("current"));
    // 업데이트가 실패했고 판이 그대로면 실패예요.
    let d2 = tmp.path().join("D2");
    host.update_ok = false;
    assert_eq!(run(&host, &d2, false), CfResult::Failed("update"));
    assert_eq!(state(&d2)["result"], json!("failed"));
}

#[test]
fn good_update_probes() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    fs::create_dir_all(d.join("cloudflared")).unwrap();
    fs::write(
        d.join("cloudflared").join("cloudflared-2025.9.0.exe"),
        b"old",
    )
    .unwrap();
    let host = FakeHost::new(tmp.path());
    assert_eq!(
        run(&host, &d, false),
        CfResult::Updated {
            from: "2026.1.0".to_string(),
            to: "2026.2.0".to_string(),
        }
    );
    assert_eq!(host.calls(), ["update", "stop", "start", "probe"]);
    let s = state(&d);
    assert_eq!(s["result"], json!("updated"));
    assert_eq!(s["from"], json!("2026.1.0"));
    assert_eq!(s["to"], json!("2026.2.0"));
    assert_eq!(s["v"], json!(1));
    assert_eq!(s["last_at"], json!(QUIET));
    assert_eq!(copies(&d), ["cloudflared-2026.1.0.exe"], "사본은 하나");
    assert_eq!(host.exe_bytes(), b"v2");
    // cfupdate 로그 한 줄.
    let logs: Vec<String> = fs::read_dir(d.join("logs"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    assert!(logs.iter().any(|n| n.starts_with("cfupdate-")), "{logs:?}");
}

#[test]
fn failed_update_rolls_back() {
    let rolled = |why: &'static str| CfResult::RolledBack {
        from: "2026.1.0".to_string(),
        to: "2026.2.0".to_string(),
        why,
    };
    // ① 새 판의 서비스가 서지 않아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let host = FakeHost::new(tmp.path());
    host.starts.borrow_mut().push_back(Err("start".to_string()));
    assert_eq!(run(&host, &d, false), rolled("service"));
    assert_eq!(host.calls(), ["update", "stop", "start", "stop", "start"]);
    assert_eq!(host.exe_bytes(), b"v1");
    assert_eq!(state(&d)["result"], json!("rolled_back"));
    // ② 밖에서 안 닿아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    assert_eq!(run(&host, &d, false), rolled("probe"));
    assert_eq!(
        host.calls(),
        ["update", "stop", "start", "probe", "stop", "start"]
    );
    assert_eq!(host.exe_bytes(), b"v1");
    // ③ 서버가 답하지 않아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let mut host = FakeHost::new(tmp.path());
    host.probe = None;
    assert_eq!(run(&host, &d, false), rolled("no_answer"));
    assert_eq!(host.exe_bytes(), b"v1");
    // 되돌린 뒤에는 하루 뒤에 다시 해 봐요.
    assert_eq!(run(&host, &d, false), CfResult::Skipped("not_due"));
    // ④ 되돌림의 시작도 실패해요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let host = FakeHost::new(tmp.path());
    host.starts
        .borrow_mut()
        .extend([Err("a".to_string()), Err("b".to_string())]);
    assert_eq!(run(&host, &d, false), CfResult::Failed("rollback"));
    assert_eq!(state(&d)["result"], json!("failed"));
    assert_eq!(host.exe_bytes(), b"v1", "파일은 되돌려 놨어요");
    // ⑤ 새 판을 읽지 못해요(바뀐 exe가 망가짐) → 되돌려요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let mut host = FakeHost::new(tmp.path());
    host.next = Some(b"broken".to_vec());
    assert_eq!(
        run(&host, &d, false),
        CfResult::RolledBack {
            from: "2026.1.0".to_string(),
            to: String::new(),
            why: "no_version",
        }
    );
    assert_eq!(host.exe_bytes(), b"v1");
}

fn quiet_server() -> TestServer {
    TestServer::start_with(Opts {
        now_ms: QUIET,
        jobs: false,
        ..Opts::default()
    })
}

#[test]
fn probe_request_answered_by_tick() {
    let ts = quiet_server();
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    ts.run(ts.state.door.hello(Some("https://inv.example.com")))
        .expect("hello");
    let d = ts.state.cfg.data_dir.clone();
    let epoch = ts.state.settings.epoch();
    ts.door.set_probe(true, 200, Some(&epoch));
    let now = ts.state.clock.pc_now_ms();
    write_probe_request(&d, now).expect("요청");
    assert!(ts.tick().contains(&"cf_probe"));
    assert_eq!(read_probe_result(&d, now), Some(true));
    assert!(!d.join(PROBE_REQUEST).exists(), "요청은 지워요");
    let r: Value =
        serde_json::from_str(&fs::read_to_string(d.join(PROBE_RESULT)).unwrap()).expect("JSON");
    assert_eq!(r["v"], json!(1));
    assert_eq!(r["request_at"], json!(now));
    assert_eq!(r["reachable"], json!(true));
    assert_eq!(r["ours"], json!(true));
    assert_eq!(r["http"], json!(200));
    // 다른 요청의 답은 쓰지 않아요.
    assert_eq!(read_probe_result(&d, now + 1), None);
    // 다른 서버가 답해요.
    ts.door.set_probe(true, 200, Some("other"));
    let now = now + 1000;
    write_probe_request(&d, now).expect("요청");
    assert!(ts.tick().contains(&"cf_probe"));
    assert_eq!(read_probe_result(&d, now), Some(false));
    // 밖에서 안 닿아요.
    ts.door.set_probe(false, 502, None);
    let now = now + 1000;
    write_probe_request(&d, now).expect("요청");
    ts.tick();
    assert_eq!(read_probe_result(&d, now), Some(false));
    // 11분 된 요청은 부르지 않고 지워요.
    let probes = ts.door.count("probe");
    let old = ts.state.clock.pc_now_ms() - 11 * MIN;
    write_probe_request(&d, old).expect("요청");
    assert!(!ts.tick().contains(&"cf_probe"));
    assert_eq!(ts.door.count("probe"), probes);
    assert!(!d.join(PROBE_REQUEST).exists());
    assert_eq!(read_probe_result(&d, old), None);
    // 깨진 요청도 지워요.
    fs::write(d.join(PROBE_REQUEST), "{").unwrap();
    assert!(!ts.tick().contains(&"cf_probe"));
    assert!(!d.join(PROBE_REQUEST).exists());
}

#[test]
fn cfupdate_logs_pruned() {
    let tmp = tempfile::tempdir().unwrap();
    let logs = tmp.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    let old = logs.join("cfupdate-20261001.log");
    let new = logs.join("cfupdate-20261204.log");
    fs::write(&old, b"x\n").unwrap();
    fs::write(&new, b"x\n").unwrap();
    runlog::prune_logs(tmp.path(), KST_1205 + 12 * HOUR).expect("정리");
    assert!(!old.exists());
    assert!(new.exists());
}

#[test]
fn fake_cloudflared_tail() {
    let base = b"MZ-fake-exe-bytes".to_vec();
    let a = fake_cloudflared_bytes(&base, "2026.1.0", true);
    assert_eq!(a.len(), base.len() + 64);
    assert!(a.starts_with(&base));
    let tail = String::from_utf8(a[a.len() - 64..].to_vec()).unwrap();
    assert_eq!(tail.trim_end(), "GPFAKECF:2026.1.0:ok");
    let b = fake_cloudflared_bytes(&a, "2026.2.0", false);
    assert_eq!(b.len(), a.len(), "꼬리를 바꿔요");
    let tail = String::from_utf8(b[b.len() - 64..].to_vec()).unwrap();
    assert_eq!(tail.trim_end(), "GPFAKECF:2026.2.0:broken");
}

#[cfg(not(windows))]
#[test]
fn command_off_windows() {
    let tmp = tempfile::tempdir().unwrap();
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("cloudflared-update")
        .arg("--data-dir")
        .arg(tmp.path())
        .stdin(std::process::Stdio::null())
        .output()
        .expect("cloudflared-update");
    assert_eq!(out.status.code(), Some(2));
}
