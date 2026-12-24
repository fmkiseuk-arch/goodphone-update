//! 진짜 윈도우 쪽 연결 프로그램 업데이트(`WinCfHost`, 윈도우만): 서비스의 `ImagePath`에서 exe를 꺼내고, `<exe>
//! --version`·`<exe> update`를 창 없이 부르고, 서비스를 `winsvc`로 멈추고 켜요. `probe`는 도는 서버에 부탁 파일로
//! 물어요. `ImagePath`에는 토큰이 있어서 그 글은 어디에도 남기지 않아요.

use super::{
    read_probe_result, remove_probe_request, update_exit_ok, write_probe_request, CfHost,
    PROBE_WAIT,
};
use crate::clock::{Clock, SystemClock};
use crate::log::{io_kind, Log};
use crate::ops::win::{exe_from_image_path, CLOUDFLARED_SERVICE};
use crate::ops::win_real::{read_cloudflared_version, reg_string, service_state, CREATE_NO_WINDOW};
use crate::winsvc;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// `<exe> update`를 기다리는 가장 긴 때(5분).
const UPDATE_WAIT: Duration = Duration::from_secs(300);
/// 서비스 멈춤·시작을 기다리는 때.
const SERVICE_WAIT: Duration = Duration::from_secs(60);
/// 답 파일을 다시 보는 사이.
const PROBE_POLL: Duration = Duration::from_secs(2);
/// 밖에서 안 닿을 때 다시 묻기 전에 쉬는 때.
const PROBE_PAUSE: Duration = Duration::from_secs(20);

/// 진짜 윈도우의 연결 프로그램 서비스.
pub struct WinCfHost {
    pub service: String,
    /// `cfupdate` 로그(`ImagePath`를 못 읽었을 때 코드만 남겨요).
    pub log: Option<Arc<Log>>,
}

impl WinCfHost {
    /// 기본 서비스 이름(`Cloudflared`).
    pub fn new(service: Option<String>, log: Option<Arc<Log>>) -> WinCfHost {
        WinCfHost {
            service: service.unwrap_or_else(|| CLOUDFLARED_SERVICE.to_string()),
            log,
        }
    }
}

impl CfHost for WinCfHost {
    fn now_ms(&self) -> i64 {
        SystemClock.pc_now_ms()
    }

    fn exe(&self) -> Option<PathBuf> {
        if service_state(&self.service) == Some("missing") {
            return None;
        }
        let key = format!(r"SYSTEM\CurrentControlSet\Services\{}", self.service);
        match exe_from_image_path(reg_string(&key, "ImagePath").as_deref()) {
            Ok(exe) => Some(exe),
            Err(code) => {
                if let Some(log) = &self.log {
                    log.line("cfupdate_exe", &[("why", code.to_string())]);
                }
                None
            }
        }
    }

    fn version(&self, exe: &Path) -> Option<String> {
        read_cloudflared_version(exe)
    }

    fn run_update(&self, exe: &Path) -> Result<(), String> {
        let mut child = Command::new(exe)
            .arg("update")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| io_kind(&e))?;
        let started = Instant::now();
        loop {
            match child.try_wait() {
                // 판이 바뀌었는지는 부른 쪽이 판으로 봐요. 여기서는 받기에 실패한 것만 가려요.
                Ok(Some(status)) => {
                    return if update_exit_ok(status.code()) {
                        Ok(())
                    } else {
                        Err("exit".to_string())
                    }
                }
                Ok(None) if started.elapsed() < UPDATE_WAIT => {
                    std::thread::sleep(Duration::from_millis(200))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("timeout".to_string());
                }
            }
        }
    }

    fn service_running(&self) -> bool {
        service_state(&self.service) == Some("running")
    }

    fn stop_service(&self) -> Result<(), String> {
        winsvc::stop_service(&self.service, SERVICE_WAIT)
    }

    fn start_service(&self) -> Result<(), String> {
        winsvc::start_service(&self.service, SERVICE_WAIT)
    }

    fn probe(&self, data_dir: &Path) -> Option<bool> {
        let at = self.now_ms();
        write_probe_request(data_dir, at).ok()?;
        let started = Instant::now();
        while started.elapsed() < PROBE_WAIT {
            std::thread::sleep(PROBE_POLL);
            if let Some(ok) = read_probe_result(data_dir, at) {
                return Some(ok);
            }
        }
        // 답이 없으면 부탁을 거둬요(늦게 답하지 않게).
        let _ = remove_probe_request(data_dir);
        None
    }

    fn pause(&self) {
        std::thread::sleep(PROBE_PAUSE);
    }
}
