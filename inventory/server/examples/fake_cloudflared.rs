//! 윈도우 끝에서 끝 시험(계획 3b Task 6·7)의 가짜 연결 프로그램. 진짜 `cloudflared` 대신 서비스로 깔고
//! `cloudflared-update`가 다루게 해요. 판과 상태는 자기 exe 파일 맨 끝 64바이트 `GPFAKECF:<판>:<ok|broken>`(빈칸으로
//! 채움)에서 읽어요(`testkit::fake_cloudflared_bytes`가 붙여요. 윈도우 exe 뒤에 붙인 바이트는 실행에 상관없어요).
//!
//! - `--version` → `cloudflared version <판> (built fake)`
//! - `update` → 같은 폴더에 `fake-next.bin`이 있으면 자기 exe를 `<exe>.old`로 이름 바꾸고 그 파일을 exe 자리에
//!   복사해요. 끝 코드는 진짜와 같아요: 새 것이 없으면 0, 바꿨으면 11, 못 받았으면(`fake-fail`이 있으면) 10.
//!   `fake-stop`이 있으면 진짜의 배치가 파일을 못 바꾼 것처럼 서비스만 멈춰 두고 11로 끝나요.
//! - `service` → 윈도우 서비스로 돌아요: `broken`이면 바로 실패로 끝나고, 아니면 멈춤까지 기다려요. 다른 OS는 2.

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

const TAIL: u64 = 64;
const MARK: &str = "GPFAKECF:";
const NEXT: &str = "fake-next.bin";
const FAIL: &str = "fake-fail";
const STOP: &str = "fake-stop";

/// 자기 exe 꼬리의 (판, ok).
fn read_tail(exe: &Path) -> Option<(String, bool)> {
    let mut file = fs::File::open(exe).ok()?;
    let len = file.metadata().ok()?.len();
    if len < TAIL {
        return None;
    }
    file.seek(SeekFrom::Start(len - TAIL)).ok()?;
    let mut buf = Vec::new();
    file.take(TAIL).read_to_end(&mut buf).ok()?;
    let text = String::from_utf8(buf).ok()?;
    let rest = text.trim_end().strip_prefix(MARK)?;
    let (version, state) = rest.rsplit_once(':')?;
    match state {
        "ok" => Some((version.to_string(), true)),
        "broken" => Some((version.to_string(), false)),
        _ => None,
    }
}

fn me() -> Option<PathBuf> {
    std::env::current_exe().ok()
}

fn update(exe: &Path) -> ExitCode {
    let Some(dir) = exe.parent() else {
        return ExitCode::SUCCESS;
    };
    if dir.join(FAIL).is_file() {
        return ExitCode::from(10);
    }
    if dir.join(STOP).is_file() {
        let _ = std::process::Command::new("sc.exe")
            .args(["stop", "Cloudflared"])
            .output();
        return ExitCode::from(11);
    }
    let next = dir.join(NEXT);
    if !next.is_file() {
        return ExitCode::SUCCESS;
    }
    let mut old = exe.as_os_str().to_os_string();
    old.push(".old");
    let old = PathBuf::from(old);
    let _ = fs::remove_file(&old);
    // 도는 exe도 이름은 바꿀 수 있어요(지우기는 안 돼요).
    if fs::rename(exe, &old).is_ok() && fs::copy(&next, exe).is_err() {
        let _ = fs::rename(&old, exe);
    }
    ExitCode::from(11)
}

#[cfg(windows)]
fn service_body(stop: goodphone_server::launcher::StopSignal) -> Result<(), String> {
    match me().as_deref().and_then(read_tail) {
        Some((_, true)) => {
            while !stop.wait(std::time::Duration::from_secs(60)) {}
            Ok(())
        }
        _ => Err("broken".to_string()),
    }
}

fn service() -> ExitCode {
    #[cfg(windows)]
    {
        match goodphone_server::winsvc::run_as_service("Cloudflared", service_body) {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::from(2),
        }
    }
    #[cfg(not(windows))]
    {
        ExitCode::from(2)
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(exe) = me() else {
        return ExitCode::from(2);
    };
    match args.first().map(String::as_str) {
        Some("--version") | Some("version") => match read_tail(&exe) {
            Some((version, _)) => {
                println!("cloudflared version {version} (built fake)");
                ExitCode::SUCCESS
            }
            None => ExitCode::from(2),
        },
        Some("update") => update(&exe),
        Some("service") => service(),
        _ => ExitCode::from(2),
    }
}
