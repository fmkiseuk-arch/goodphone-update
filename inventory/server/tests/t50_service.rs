//! 계획 3b Task 2: 윈도우 서비스(`service`)의 인자·명령 줄, 서비스 관리자 밖에서 부른 `service`, 그리고 시작
//! 프로그램이 죽으면 자식 서버도 같이 끝나는지(윈도우 잡 오브젝트, 리눅스 표준 입력).

use goodphone_server::launcher::{
    child_exe, hello_version, parse_service_args, service_command_line, write_current, ServiceArgs,
};
use goodphone_server::testkit::free_port;
use serde_json::Value;
use std::fs;
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const EXE: &str = env!("CARGO_BIN_EXE_goodphone-server");

fn strings(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/// 임시 `P`·`D`와 시험 exe를 `P/versions/<지금 판>/`에 두고 `current = <지금 판>`.
fn rig() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let tmp = tempfile::tempdir().expect("임시");
    let p = tmp.path().join("P");
    let d = tmp.path().join("D");
    fs::create_dir_all(&d).expect("D");
    let exe = child_exe(&p, goodphone_server::server_version());
    fs::create_dir_all(exe.parent().expect("판 폴더")).expect("판 폴더");
    fs::copy(EXE, &exe).expect("시험 exe 복사");
    write_current(&p, goodphone_server::server_version()).expect("current");
    (tmp, p, d)
}

fn connects(addr: SocketAddr) -> bool {
    TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok()
}

fn child_pid(d: &Path) -> Option<u32> {
    let text = fs::read_to_string(d.join("run.json")).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    v.get("pid")?.as_u64().map(|p| p as u32)
}

fn kill_pid(pid: u32) {
    #[cfg(windows)]
    let _ = Command::new("taskkill")
        .args(["/F", "/PID", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    #[cfg(not(windows))]
    let _ = Command::new("kill")
        .args(["-9", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// 시험이 실패해도 시작 프로그램과 자식을 남기지 않아요.
struct Cleanup {
    launcher: Option<Child>,
    child: Option<u32>,
}

impl Drop for Cleanup {
    fn drop(&mut self) {
        if let Some(mut l) = self.launcher.take() {
            let _ = l.kill();
            let _ = l.wait();
        }
        if let Some(pid) = self.child.take() {
            kill_pid(pid);
        }
    }
}

#[test]
fn service_args_rules() {
    let got = parse_service_args(&strings(&["--program-dir", "P", "--data-dir", "D"]))
        .expect("두 폴더만");
    assert_eq!(
        got,
        ServiceArgs {
            program_dir: PathBuf::from("P"),
            data_dir: PathBuf::from("D"),
            listen: "127.0.0.1:47180".parse().unwrap(),
            setup_listen: "127.0.0.1:47181".parse().unwrap(),
        }
    );
    let got = parse_service_args(&strings(&[
        "--data-dir",
        "D",
        "--program-dir",
        "P",
        "--listen",
        "127.0.0.1:5000",
        "--setup-listen",
        "127.0.0.1:5001",
    ]))
    .expect("주소 둘");
    assert_eq!(got.listen, "127.0.0.1:5000".parse::<SocketAddr>().unwrap());
    assert_eq!(
        got.setup_listen,
        "127.0.0.1:5001".parse::<SocketAddr>().unwrap()
    );
    for bad in [
        &["--program-dir", "P"][..],
        &["--data-dir", "D"][..],
        &["--program-dir", "", "--data-dir", "D"][..],
        &["--program-dir", "P", "--data-dir", ""][..],
        &[
            "--program-dir",
            "P",
            "--data-dir",
            "D",
            "--listen",
            "0.0.0.0:47180",
        ][..],
        &[
            "--program-dir",
            "P",
            "--data-dir",
            "D",
            "--setup-listen",
            "192.168.0.2:47181",
        ][..],
        &["--program-dir", "P", "--data-dir", "D", "--x", "1"][..],
        &["--program-dir", "P", "--data-dir", "D", "--listen"][..],
        &[
            "--program-dir",
            "P",
            "--program-dir",
            "Q",
            "--data-dir",
            "D",
        ][..],
    ] {
        assert!(parse_service_args(&strings(bad)).is_err(), "{bad:?}");
    }
}

#[test]
fn command_line_quoting() {
    assert_eq!(
        service_command_line(
            r"C:\Program Files\GoodphoneInventory\goodphone-server.exe",
            r"C:\Program Files\GoodphoneInventory",
            r"C:\ProgramData\GoodphoneInventory",
        )
        .as_deref(),
        Ok(
            r#""C:\Program Files\GoodphoneInventory\goodphone-server.exe" service --program-dir "C:\Program Files\GoodphoneInventory" --data-dir "C:\ProgramData\GoodphoneInventory""#
        )
    );
    assert!(service_command_line(r#"C:\a"b.exe"#, r"C:\P", r"C:\D").is_err());
    assert!(service_command_line(r"C:\a.exe", r#"C:\P""#, r"C:\D").is_err());
    assert!(service_command_line(r"C:\a.exe", r"C:\P", r#"C:\"D"#).is_err());
    assert!(service_command_line(r"C:\a.exe", r"C:\P\", r"C:\D").is_err());
    assert!(service_command_line(r"C:\a.exe", r"C:\P", r"C:\D\").is_err());
    assert!(service_command_line(r"C:\a.exe\", r"C:\P", r"C:\D").is_err());
}

#[test]
fn service_outside_scm() {
    let (_tmp, p, d) = rig();
    let mut child = Command::new(EXE)
        .arg("service")
        .arg("--program-dir")
        .arg(&p)
        .arg("--data-dir")
        .arg(&d)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .expect("service");
    let until = Instant::now() + Duration::from_secs(10);
    let status = loop {
        if let Some(status) = child.try_wait().expect("try_wait") {
            break status;
        }
        if Instant::now() >= until {
            let _ = child.kill();
            panic!("service가 10초 안에 끝나지 않았어요");
        }
        thread::sleep(Duration::from_millis(50));
    };
    let mut err = String::new();
    std::io::Read::read_to_string(&mut child.stderr.take().expect("stderr"), &mut err)
        .expect("stderr 읽기");
    assert_eq!(status.code(), Some(2));
    assert!(!err.trim().is_empty());
}

/// 마지막 검토 I2: 끝에서 끝 시험의 `GP_E2E_KEEP_ON_EOF`는 `e2e` 피처에만 있어요. 피처 없는 exe(서명하는 꾸러미)는
/// 그 값이 있어도 표준 입력이 끝나면 멈춰요.
#[cfg(not(feature = "e2e"))]
#[test]
fn keep_on_eof_flag_needs_e2e_feature() {
    let tmp = tempfile::tempdir().expect("임시");
    let api = free_port();
    let mut child = Command::new(EXE)
        .arg("run")
        .arg("--data-dir")
        .arg(tmp.path())
        .arg("--listen")
        .arg(format!("127.0.0.1:{api}"))
        .arg("--supervised")
        .env("GP_E2E_KEEP_ON_EOF", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("run");
    let listen = SocketAddr::from((Ipv4Addr::LOCALHOST, api));
    let until = Instant::now() + Duration::from_secs(20);
    while hello_version(listen, Duration::from_secs(2)).is_none() {
        if Instant::now() >= until {
            let _ = child.kill();
            panic!("20초 안에 hello에 답하지 않았어요");
        }
        thread::sleep(Duration::from_millis(100));
    }
    drop(child.stdin.take());
    let until = Instant::now() + Duration::from_secs(15);
    let status = loop {
        if let Some(status) = child.try_wait().expect("try_wait") {
            break status;
        }
        if Instant::now() >= until {
            let _ = child.kill();
            panic!("피처 없는 exe가 표준 입력이 끝나도 멈추지 않아요");
        }
        thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(status.code(), Some(0));
}

#[test]
fn launcher_death_kills_child() {
    let (_tmp, p, d) = rig();
    let listen = SocketAddr::from((Ipv4Addr::LOCALHOST, free_port()));
    let launcher = Command::new(EXE)
        .arg("launch")
        .arg("--program-dir")
        .arg(&p)
        .arg("--data-dir")
        .arg(&d)
        .arg("--listen")
        .arg(listen.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("launch");
    let mut guard = Cleanup {
        launcher: Some(launcher),
        child: None,
    };
    let until = Instant::now() + Duration::from_secs(20);
    while hello_version(listen, Duration::from_secs(2)).as_deref() != Some(goodphone_server::server_version()) {
        assert!(Instant::now() < until, "자식이 20초 안에 답하지 않았어요");
        thread::sleep(Duration::from_millis(100));
    }
    let pid = child_pid(&d).expect("run.json의 pid");
    guard.child = Some(pid);
    #[cfg(windows)]
    {
        use goodphone_server::winsvc::process_in_job;
        // 시험 프로세스가 이미 잡 안이면(윈도우의 cargo는 늘 그래요) 자식도 그 잡이라 이 확인은 뜻이 없어요. 그래서
        // 잡이 자식을 끝내는지는 cargo 밖의 서비스 나무로 t55 10단계가 봐요(마지막 검토 I2).
        if process_in_job(std::process::id()).ok() != Some(true) {
            assert_eq!(
                process_in_job(pid).ok(),
                Some(true),
                "자식이 잡 안에 없어요"
            );
        }
    }
    let mut launcher = guard.launcher.take().expect("시작 프로그램");
    launcher.kill().expect("시작 프로그램 죽이기");
    let _ = launcher.wait();
    let until = Instant::now() + Duration::from_secs(10);
    while connects(listen) {
        assert!(
            Instant::now() < until,
            "시작 프로그램이 죽은 뒤 10초가 지나도 자식이 듣고 있어요"
        );
        thread::sleep(Duration::from_millis(100));
    }
}
