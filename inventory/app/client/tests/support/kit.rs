//! 진짜 재고 서버(`inventory/server`의 `testkit_server` 예제)를 프로세스로 띄워요.
//! 두 작업 공간을 경로 의존성으로 잇지 못해서, 한 번 빌드해 실행 파일을 써요.
#![allow(dead_code)]

use super::stub::TestClock;
use goodphone_client::http::Timeouts;
use goodphone_client::session::AppCore;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// 시험의 기본 시각(2026-12-04 14:05:03 한국 시간, 서버 testkit과 같아요).
pub const T0: i64 = 1_796_360_703_000;

fn server_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../server")
}

/// `testkit_server` 실행 파일(한 번만 빌드해요).
fn exe() -> &'static PathBuf {
    static EXE: OnceLock<PathBuf> = OnceLock::new();
    EXE.get_or_init(|| {
        let dir = server_dir();
        let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
        let out = Command::new(cargo)
            .current_dir(&dir)
            .args(["build", "--locked", "--features", "testkit", "--example", "testkit_server", "--message-format=json"])
            .arg("--manifest-path")
            .arg(dir.join("Cargo.toml"))
            .stderr(Stdio::null())
            .output()
            .unwrap_or_else(|e| panic!("시험 서버를 빌드하지 못했어요(inventory/server에서 cargo build --features testkit --example testkit_server를 돌려 보세요): {e}"));
        let found = String::from_utf8_lossy(&out.stdout).lines().find_map(|l| {
            let v: serde_json::Value = serde_json::from_str(l).ok()?;
            if v["reason"] == "compiler-artifact" && v["target"]["name"] == "testkit_server" {
                v["executable"].as_str().map(PathBuf::from)
            } else {
                None
            }
        });
        match (out.status.success(), found) {
            (true, Some(p)) => p,
            _ => panic!(
                "시험 서버를 빌드하지 못했어요(inventory/server에서 cargo build --features testkit --example testkit_server를 돌려 보세요): {}",
                out.status
            ),
        }
    })
}

pub struct Kit {
    pub base: String,
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    lines: mpsc::Receiver<String>,
}

impl Kit {
    pub fn start(args: &[&str]) -> Kit {
        let mut child = Command::new(exe())
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("시험 서버를 띄우지 못했어요");
        let stdin = child.stdin.take();
        let stdout: ChildStdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let first = rx.recv_timeout(Duration::from_secs(300)).expect("시험 서버가 READY를 300초 안에 주지 않았어요");
        let base = first.strip_prefix("READY ").unwrap_or_else(|| panic!("첫 줄이 READY가 아니에요: {first}")).to_string();
        Kit { base, child: Some(child), stdin, lines: rx }
    }

    pub fn try_cmd(&mut self, line: &str) -> Result<String, String> {
        let stdin = self.stdin.as_mut().expect("시험 서버가 이미 끝났어요");
        writeln!(stdin, "{line}").and_then(|_| stdin.flush()).expect("시험 서버에 명령을 보내지 못했어요");
        let answer = self.lines.recv_timeout(Duration::from_secs(120)).unwrap_or_else(|_| panic!("{line}: 답이 없어요"));
        if answer == "OK" {
            Ok(String::new())
        } else if let Some(v) = answer.strip_prefix("OK ") {
            Ok(v.to_string())
        } else {
            Err(answer.strip_prefix("ERR ").unwrap_or(&answer).to_string())
        }
    }

    /// `OK …`가 아니면 패닉.
    pub fn cmd(&mut self, line: &str) -> String {
        self.try_cmd(line).unwrap_or_else(|e| panic!("{line}: {e}"))
    }

    pub fn quit(mut self) {
        self.stop();
    }

    fn stop(&mut self) {
        if let Some(mut stdin) = self.stdin.take() {
            let _ = writeln!(stdin, "quit");
            let _ = stdin.flush();
        }
        if let Some(mut child) = self.child.take() {
            let _ = child.wait();
        }
    }

    /// 이 설치 번호의 기기 번호(`devices`에서).
    pub fn device_id(&mut self, install_id: &str) -> i64 {
        let rows: serde_json::Value = serde_json::from_str(&self.cmd("devices")).unwrap();
        rows.as_array()
            .unwrap()
            .iter()
            .find(|r| r["install_id"] == install_id)
            .and_then(|r| r["device_id"].as_i64())
            .unwrap_or_else(|| panic!("기기 {install_id}가 없어요"))
    }
}

impl Drop for Kit {
    fn drop(&mut self) {
        self.stop();
    }
}

/// 시험 서버에 붙은 앱(폰 시계 = T0).
pub fn kit_app(kit: &Kit, dir: &Path) -> (AppCore, TestClock) {
    let clock = TestClock::at(T0);
    let core = AppCore::open(dir, Some(&kit.base), Timeouts::default(), Arc::new(clock.clone())).expect("앱 열기");
    (core, clock)
}
