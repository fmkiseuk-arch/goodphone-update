//! 시작 프로그램(설계 11-3·11-5, 계획 3a Task 10): `<P>/current`의 판(`<P>/versions/<판>/goodphone-server`)을
//! 자식으로 띄우고(`run … --supervised`), 죽으면 기다렸다 다시 띄우고(끝 코드 3이면 바로), 멈춤 신호가 오면
//! 자식의 표준 입력을 닫아 멈춰요(기한이 지나면 죽여요). 스레드와 `std::process`만 써요(tokio 없음).
//! 로그는 `<D>/logs/launcher-YYYYMMDD.log`이고 비밀은 쓰지 않아요.

use crate::config::write_whole_file;
use crate::ids;
use crate::log::{io_kind, Log};
use crate::ops::EXIT_RESTART;
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::{self, Read};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// 판 폴더 안 exe 이름(+ `EXE_SUFFIX`).
const EXE_NAME: &str = "goodphone-server";
/// 자식이 멈추기를 볼 때의 간격.
const EXIT_POLL: Duration = Duration::from_millis(50);
/// `hello` 답 본문의 한도.
const HELLO_MAX: u64 = 64 * 1024;

/// 시작 프로그램의 기한들.
#[derive(Clone, Copy, Debug)]
pub struct LaunchTiming {
    /// `current`·자식·요청 파일을 보는 간격.
    pub poll: Duration,
    /// 표준 입력을 닫은 뒤 자식이 멈추기를 기다리는 시간(넘으면 죽여요).
    pub stop_grace: Duration,
    /// 새 판이 `hello`에 답하기를 기다리는 시간(Task 11).
    pub health: Duration,
    /// 건강 확인에서 `hello`를 묻는 간격(Task 11).
    pub health_poll: Duration,
    /// 건강해진 뒤 확정까지 자식이 살아 있어야 하는 시간(Task 11).
    pub confirm: Duration,
    /// 연달아 죽은 횟수(0, 1, 2, 3 이상)마다 다시 띄우기 전 기다림.
    pub backoff: [Duration; 4],
    /// 자식이 이보다 오래 살았으면 연달아 죽은 횟수를 0으로 돌려요.
    pub calm: Duration,
}

impl Default for LaunchTiming {
    fn default() -> Self {
        LaunchTiming {
            poll: Duration::from_secs(2),
            stop_grace: Duration::from_secs(30),
            health: Duration::from_secs(60),
            health_poll: Duration::from_secs(1),
            confirm: Duration::from_secs(600),
            backoff: [1, 5, 15, 30].map(Duration::from_secs),
            calm: Duration::from_secs(600),
        }
    }
}

/// 시작 프로그램의 선택.
#[derive(Clone, Debug)]
pub struct LaunchOpts {
    pub program_dir: PathBuf,
    pub data_dir: PathBuf,
    pub listen: SocketAddr,
    pub setup_listen: Option<SocketAddr>,
    pub timing: LaunchTiming,
}

/// 멈춤 신호(여러 스레드가 같이 봐요).
#[derive(Clone, Default)]
pub struct StopSignal {
    inner: Arc<(Mutex<bool>, Condvar)>,
}

impl StopSignal {
    pub fn new() -> StopSignal {
        StopSignal::default()
    }

    /// 멈춰 달라고 해요(기다리는 쪽을 모두 깨워요).
    pub fn stop(&self) {
        let (flag, wake) = &*self.inner;
        *flag.lock().unwrap_or_else(PoisonError::into_inner) = true;
        wake.notify_all();
    }

    pub fn stopped(&self) -> bool {
        *self.inner.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// 길어야 `d` 기다려요. 멈춤 신호가 왔으면(이미 왔어도) 참이에요.
    pub fn wait(&self, d: Duration) -> bool {
        let (flag, wake) = &*self.inner;
        let guard = flag.lock().unwrap_or_else(PoisonError::into_inner);
        let (guard, _) = wake
            .wait_timeout_while(guard, d, |stopped| !*stopped)
            .unwrap_or_else(PoisonError::into_inner);
        *guard
    }
}

/// 자식이 끝난 뒤 할 일.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Next {
    /// 멈추는 중이에요(시작 프로그램도 끝나요).
    Done,
    /// 바로 다시 띄워요(끝 코드 3).
    RestartNow,
    /// 기다렸다 다시 띄워요.
    Backoff,
}

/// 멈추는 중이면 `Done` · 끝 코드 3이면 `RestartNow` · 그 밖(0·신호로 죽음 포함)은 `Backoff`.
pub fn next_action(exit_code: Option<i32>, stopping: bool) -> Next {
    if stopping {
        Next::Done
    } else if exit_code == Some(i32::from(EXIT_RESTART)) {
        Next::RestartNow
    } else {
        Next::Backoff
    }
}

/// `<P>/current`의 판 글(끝의 빈칸·줄바꿈은 빼요). `숫자.숫자.숫자`가 아니면 `Err`.
pub fn read_current(program_dir: &Path) -> Result<String, String> {
    let text = fs::read_to_string(program_dir.join("current"))
        .map_err(|e| format!("current를 읽지 못했어요({})", io_kind(&e)))?;
    let v = text.trim_end();
    if is_version(v) {
        Ok(v.to_string())
    } else {
        Err("current의 판 모양이 틀려요".to_string())
    }
}

/// `^\d+\.\d+\.\d+$`(숫자 셋, 그 밖의 글자 없음).
fn is_version(v: &str) -> bool {
    let parts: Vec<&str> = v.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_digit()))
        && ids::version_triplet(v).is_some()
}

/// `<P>/current`를 통째로 바꿔 써요(새 파일 → 이름 바꾸기).
pub fn write_current(program_dir: &Path, version: &str) -> io::Result<()> {
    if !is_version(version) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "판 모양이 틀려요",
        ));
    }
    fs::create_dir_all(program_dir)?;
    write_whole_file(&program_dir.join("current"), version)
}

/// `<P>/versions/<판>/goodphone-server<EXE_SUFFIX>`.
pub fn child_exe(program_dir: &Path, version: &str) -> PathBuf {
    program_dir
        .join("versions")
        .join(version)
        .join(format!("{EXE_NAME}{}", std::env::consts::EXE_SUFFIX))
}

/// `GET http://<listen>/api/v1/hello`의 `server_version`(기한 `timeout`, 프록시 없음). 답이 없거나 200이 아니면 `None`.
pub fn hello_version(listen: SocketAddr, timeout: Duration) -> Option<String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(timeout))
        .build()
        .into();
    let mut resp = agent
        .get(&format!("http://{listen}/api/v1/hello"))
        .call()
        .ok()?;
    if resp.status().as_u16() != 200 {
        return None;
    }
    let text = resp
        .body_mut()
        .with_config()
        .limit(HELLO_MAX)
        .read_to_string()
        .ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    v.get("server_version")?.as_str().map(str::to_string)
}

/// 떠 있는 자식.
struct Running {
    child: Child,
    version: String,
    started: Instant,
}

/// 자식을 지켜본 결과.
enum Watched {
    /// 멈춤 신호가 와서 자식을 멈췄어요.
    Stopped,
    /// 자식이 스스로 끝났어요(끝 코드, 신호로 죽었으면 `None`).
    Exited(Option<i32>),
}

/// 시작 프로그램.
pub struct Launcher {
    opts: LaunchOpts,
    log: Arc<Log>,
    child: Option<Running>,
}

impl Launcher {
    pub fn new(opts: LaunchOpts, log: Arc<Log>) -> Launcher {
        Launcher {
            opts,
            log,
            child: None,
        }
    }

    /// 멈춤 신호가 올 때까지 `current`의 판을 띄우고 지켜요. 돌아올 때 자식은 없어요.
    pub fn run(&mut self, stop: &StopSignal) -> Result<(), String> {
        fs::create_dir_all(self.opts.data_dir.join("logs"))
            .map_err(|e| format!("데이터 폴더를 쓰지 못했어요({})", io_kind(&e)))?;
        self.log.line(
            "launcher_start",
            &[("version", crate::server_version().to_string())],
        );
        let timing = self.opts.timing;
        let mut deaths: usize = 0;
        let mut missing = false;
        loop {
            if stop.stopped() {
                return Ok(());
            }
            let version = match read_current(&self.opts.program_dir) {
                Ok(version) => {
                    missing = false;
                    version
                }
                Err(_) => {
                    if !missing {
                        self.log.line("no_current", &[]);
                        missing = true;
                    }
                    if stop.wait(timing.poll) {
                        return Ok(());
                    }
                    continue;
                }
            };
            let started = Instant::now();
            let exit = match self.spawn(&version) {
                Ok(()) => match self.watch(stop) {
                    Watched::Stopped => return Ok(()),
                    Watched::Exited(code) => code,
                },
                Err(kind) => {
                    self.log.line(
                        "child_spawn_failed",
                        &[("version", version.clone()), ("kind", kind)],
                    );
                    None
                }
            };
            match next_action(exit, stop.stopped()) {
                Next::Done => return Ok(()),
                Next::RestartNow => {}
                Next::Backoff => {
                    if started.elapsed() >= timing.calm {
                        deaths = 0;
                    }
                    let wait = timing.backoff[deaths.min(timing.backoff.len() - 1)];
                    deaths += 1;
                    if stop.wait(wait) {
                        return Ok(());
                    }
                }
            }
        }
    }

    /// `version`의 자식을 띄워요: `run --data-dir <D> --program-dir <P> --listen <L> [--setup-listen <S>]
    /// --supervised`, 표준 입력 파이프, 표준 출력 버림, 표준 오류는 `<D>/logs/child-stderr.log`에 덧붙여요.
    fn spawn(&mut self, version: &str) -> Result<(), String> {
        let o = &self.opts;
        let stderr = OpenOptions::new()
            .create(true)
            .append(true)
            .open(o.data_dir.join("logs").join("child-stderr.log"))
            .map(Stdio::from)
            .unwrap_or_else(|_| Stdio::null());
        let mut cmd = Command::new(child_exe(&o.program_dir, version));
        cmd.arg("run")
            .arg("--data-dir")
            .arg(&o.data_dir)
            .arg("--program-dir")
            .arg(&o.program_dir)
            .arg("--listen")
            .arg(o.listen.to_string());
        if let Some(setup) = o.setup_listen {
            cmd.arg("--setup-listen").arg(setup.to_string());
        }
        cmd.arg("--supervised")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(stderr);
        let child = cmd.spawn().map_err(|e| io_kind(&e))?;
        self.log
            .line("child_start", &[("version", version.to_string())]);
        self.child = Some(Running {
            child,
            version: version.to_string(),
            started: Instant::now(),
        });
        Ok(())
    }

    /// 자식이 끝나거나 멈춤 신호가 올 때까지 `poll`마다 봐요.
    fn watch(&mut self, stop: &StopSignal) -> Watched {
        loop {
            if stop.wait(self.opts.timing.poll) {
                self.stop_child();
                return Watched::Stopped;
            }
            if let Some(code) = self.child_exited() {
                return Watched::Exited(code);
            }
        }
    }

    /// 자식이 끝났으면 `Some(끝 코드)`이고 자식을 치워요(로그 `child_exit`). 아직이면 `None`.
    fn child_exited(&mut self) -> Option<Option<i32>> {
        let running = self.child.as_mut()?;
        let code = match running.child.try_wait() {
            Ok(Some(status)) => status.code(),
            Ok(None) => return None,
            Err(_) => {
                let _ = running.child.kill();
                let _ = running.child.wait();
                None
            }
        };
        let lived = running.started.elapsed().as_millis();
        let version = running.version.clone();
        self.child = None;
        self.log.line(
            "child_exit",
            &[
                ("version", version),
                ("code", code.map_or("none".to_string(), |c| c.to_string())),
                ("lived_ms", lived.to_string()),
            ],
        );
        Some(code)
    }

    /// 자식을 멈춰요: 표준 입력을 닫고 `stop_grace` 기다린 뒤 아직이면 죽여요(로그 `child_stop`).
    fn stop_child(&mut self) {
        let Some(mut running) = self.child.take() else {
            return;
        };
        drop(running.child.stdin.take());
        let until = Instant::now() + self.opts.timing.stop_grace;
        let mut killed = false;
        loop {
            match running.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < until => std::thread::sleep(EXIT_POLL),
                _ => {
                    let _ = running.child.kill();
                    let _ = running.child.wait();
                    killed = true;
                    break;
                }
            }
        }
        self.log.line(
            "child_stop",
            &[("version", running.version), ("killed", killed.to_string())],
        );
    }
}

impl Drop for Launcher {
    /// 시작 프로그램이 사라질 때 자식을 남기지 않아요.
    fn drop(&mut self) {
        self.stop_child();
    }
}

/// `launch` 명령의 몸: 표준 입력이 끝나면 멈춰요(리눅스 시험용이자 3b `service`의 몸).
pub fn stop_on_stdin_eof(stop: &StopSignal) {
    let watcher = stop.clone();
    let spawned = std::thread::Builder::new()
        .name("launcher-stdin".to_string())
        .spawn(move || {
            let mut sink = [0u8; 256];
            let mut stdin = io::stdin();
            while matches!(stdin.read(&mut sink), Ok(n) if n > 0) {}
            watcher.stop();
        });
    if spawned.is_err() {
        stop.stop();
    }
}
