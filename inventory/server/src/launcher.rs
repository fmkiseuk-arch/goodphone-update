//! 시작 프로그램(설계 11-3·11-5, 계획 3a Task 10): `<P>/current`의 판(`<P>/versions/<판>/goodphone-server`)을
//! 자식으로 띄우고(`run … --supervised`), 죽으면 기다렸다 다시 띄우고(끝 코드 3이면 바로), 멈춤 신호가 오면
//! 자식의 표준 입력을 닫아 멈춰요(기한이 지나면 죽여요). 스레드와 `std::process`만 써요(tokio 없음).
//! 로그는 `<D>/logs/launcher-YYYYMMDD.log`이고 비밀은 쓰지 않아요.
//!
//! 판 바꾸기(Task 11): 자식이 `<P>/switch-request.json`을 쓰면 새 판을 `versions/`에 옮기고 `current`를 바꿔
//! 띄워요. `health` 안에 그 판이 `hello`에 답하지 않으면 다시(3번까지), 그래도 안 되면 업데이트 직전 DB와 옛 판으로
//! 되돌리고 판 번호를 새로 만들게 해요(`rotate-epoch`). 답한 뒤 `confirm` 동안 살아 있으면 확정이에요. 하는 중의
//! 상태는 `<P>/launcher-state.json`에 있어서 시작 프로그램이 다시 켜져도 이어 해요.

use crate::clock::{Clock, SystemClock};
use crate::config::{sync_dir, sync_file, write_whole_file};
use crate::ids;
use crate::log::{io_kind, Log};
use crate::ops::EXIT_RESTART;
use crate::update::fetch::staged_exe;
use crate::update::install::SwitchRequest;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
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
/// 판 바꾸기를 해 보는 수(그다음 되돌려요).
pub const SWITCH_TRIES: u32 = 3;
/// 되돌리기 파일 일의 단계 수.
pub const ROLLBACK_STEPS: u8 = 7;
/// 바꾸거나 되돌리는 중의 상태 파일(`<P>/`).
const STATE_FILE: &str = "launcher-state.json";
/// 자식이 쓰는 바꾸기 요청(`<P>/`).
const REQUEST_FILE: &str = "switch-request.json";
/// 바꾸기 결과 표시(`<D>/`, 자식의 `tick`이 읽어요).
const RESULT_FILE: &str = "update-result.json";
/// 되돌린 뒤 판 번호를 새로 만들라는 표시(`<D>/`, 자식이 켤 때 읽어요).
const ROTATE_FILE: &str = "rotate-epoch";
/// 건강 확인에서 `hello` 하나를 기다리는 가장 짧은 기한.
const HELLO_TIMEOUT_MIN: Duration = Duration::from_secs(1);
/// 되돌리기 파일 일이 이만큼 연달아 실패하면 DB는 그대로 두고 옛 판으로 돌아가요(점검 O4).
pub const ROLLBACK_GIVE_UP: u32 = 10;
/// SQLite 파일의 첫 16바이트.
const SQLITE_HEAD: &[u8; 16] = b"SQLite format 3\0";
/// DB 파일 이름(`<D>/db/`).
const DB_NAME: &str = "goodphone.sqlite";

/// 바꾸거나 되돌리는 중의 상태(`<P>/launcher-state.json`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LauncherState {
    /// `"switching"`·`"rolling_back"`·`"giving_up"`.
    pub phase: String,
    /// 바꾸기 전 판.
    pub previous: String,
    /// 바꾸는 판.
    pub version: String,
    /// 업데이트 직전 DB 사본.
    pub pre_update_db: PathBuf,
    /// 새 판을 띄워 실패한 수.
    pub tries: u32,
    /// 새 판이 `hello`에 답한 때(PC 시각 ms). 확정은 여기서 `confirm` 뒤예요.
    pub healthy_at: Option<i64>,
}

/// 상태 파일을 읽어요(없거나 모양이 틀리면 `None`).
pub fn read_state(program_dir: &Path) -> Option<LauncherState> {
    let text = fs::read_to_string(program_dir.join(STATE_FILE)).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_state(program_dir: &Path, s: &LauncherState) -> io::Result<()> {
    let text = serde_json::to_string(s).map_err(io::Error::other)?;
    write_whole_file(&program_dir.join(STATE_FILE), &text)
}

/// 고치지 않은 PC 시각(ms).
fn pc_now_ms() -> i64 {
    SystemClock.pc_now_ms()
}

/// `<D>/update-result.json` = `{v:1, result, version, at}`.
fn write_result(data_dir: &Path, result: &str, version: &str) -> io::Result<()> {
    let v = json!({"v": 1, "result": result, "version": version, "at": pc_now_ms()});
    write_whole_file(&data_dir.join(RESULT_FILE), &v.to_string())
}

/// 파일을 지워요(없으면 그만).
fn remove_file_if_any(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 폴더를 통째로 지워요(없으면 그만).
fn remove_dir_if_any(path: &Path) -> io::Result<()> {
    match fs::remove_dir_all(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// `path`가 SQLite 파일처럼 보이는지(첫 16바이트).
pub fn looks_like_sqlite(path: &Path) -> bool {
    let mut head = [0u8; 16];
    fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut head))
        .is_ok()
        && &head == SQLITE_HEAD
}

/// 되돌리기 전 DB(새 판이 쓴 것)를 옮겨 두는 폴더 `<D>/db/before-rollback-<직전 사본 이름>/`. 직전 사본 이름에
/// 때가 들어 있어서 업데이트마다 달라요.
pub fn rollback_aside_dir(data_dir: &Path, s: &LauncherState) -> PathBuf {
    let stem = s
        .pre_update_db
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("x");
    data_dir.join("db").join(format!("before-rollback-{stem}"))
}

/// `<D>/db/goodphone.sqlite` + `suffix`(`""`·`"-wal"`·`"-shm"`·`".gp-restore"`).
fn db_file(data_dir: &Path, suffix: &str) -> PathBuf {
    data_dir.join("db").join(format!("{DB_NAME}{suffix}"))
}

/// 되돌리기의 파일 일(자식은 이미 멈춘 뒤). 직전 사본이 SQLite가 아니면 아무것도 하지 않고 `InvalidData`예요.
/// 일곱 단계 모두 몇 번을 다시 해도 같은 결과예요: ① 지금 DB를 지우지 않고 `before-rollback-…/`로 옮김(`-wal`·`-shm`
/// 먼저, DB 파일은 맨 뒤. 옆 폴더에 DB 파일이 이미 있으면 한 것) ② 남은 `-wal`·`-shm` 지움 → `pre_update_db`를
/// `goodphone.sqlite.gp-restore`로 복사 → 디스크에 내림 → DB 자리로 이름 바꾸기 → 폴더도 내림(유닉스) ③ `<D>/rotate-epoch`가
/// 없으면 씀 ④ `current` = `previous` ⑤ `update-result.json` = `rolled_back` ⑥ `versions/<version>/`과
/// `staging/<version>/`·`staging/<version>.exe.gz` 지움 ⑦ 상태 파일 지움. `crash_after = Some(n)`이면 n단계 뒤에 꺼진 것처럼 `Ok(false)`예요(시험용). 다 하면 `Ok(true)`.
pub fn rollback_files(
    program_dir: &Path,
    data_dir: &Path,
    s: &LauncherState,
    crash_after: Option<u8>,
) -> io::Result<bool> {
    if !looks_like_sqlite(&s.pre_update_db) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "업데이트 직전 사본이 DB가 아니에요",
        ));
    }
    let db = db_file(data_dir, "");
    for step in 1..=ROLLBACK_STEPS {
        match step {
            1 => {
                let aside = rollback_aside_dir(data_dir, s);
                if !aside.join(DB_NAME).exists() {
                    fs::create_dir_all(&aside)?;
                    for suffix in ["-wal", "-shm", ""] {
                        let from = db_file(data_dir, suffix);
                        if from.exists() {
                            fs::rename(&from, aside.join(format!("{DB_NAME}{suffix}")))?;
                        }
                    }
                    sync_dir(&aside)?;
                }
            }
            2 => {
                remove_file_if_any(&db_file(data_dir, "-wal"))?;
                remove_file_if_any(&db_file(data_dir, "-shm"))?;
                let tmp = db_file(data_dir, ".gp-restore");
                fs::copy(&s.pre_update_db, &tmp)?;
                sync_file(&tmp)?;
                fs::rename(&tmp, &db)?;
                if let Some(dir) = db.parent() {
                    sync_dir(dir)?;
                }
            }
            3 => {
                let marker = data_dir.join(ROTATE_FILE);
                if !marker.exists() {
                    write_whole_file(&marker, &pc_now_ms().to_string())?;
                }
            }
            4 => write_current(program_dir, &s.previous)?,
            5 => write_result(data_dir, "rolled_back", &s.version)?,
            6 => remove_version_files(program_dir, &s.version)?,
            _ => remove_file_if_any(&program_dir.join(STATE_FILE))?,
        }
        if crash_after == Some(step) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// `versions/<version>/`과 `staging/<version>/`·`staging/<version>.exe.gz`를 지워요.
fn remove_version_files(program_dir: &Path, version: &str) -> io::Result<()> {
    remove_dir_if_any(&program_dir.join("versions").join(version))?;
    let staging = program_dir.join("staging");
    remove_dir_if_any(&staging.join(version))?;
    remove_file_if_any(&staging.join(format!("{version}.exe.gz")))
}

/// 되돌리기를 그만둬요(점검 O4): 상태를 `giving_up`으로 쓰고(중간에 꺼지면 여기부터 다시) → 제자리에 DB 파일이
/// 없으면 옆 폴더로 옮겨 둔 지금 DB를 제자리로(`-wal`·`-shm` 먼저, 제자리에 없는 것만) → `current` = `previous` →
/// `update-result.json` = `rolled_back`(그 판을 다시 받지 않게) → 새 판 파일 지움 → 상태 파일 지움. DB는 되돌리지 않아요.
pub fn give_up_rollback(program_dir: &Path, data_dir: &Path, s: &LauncherState) -> io::Result<()> {
    let mut giving_up = s.clone();
    giving_up.phase = "giving_up".to_string();
    write_state(program_dir, &giving_up)?;
    if !db_file(data_dir, "").exists() {
        let aside = rollback_aside_dir(data_dir, s);
        for suffix in ["-wal", "-shm", ""] {
            let from = aside.join(format!("{DB_NAME}{suffix}"));
            let to = db_file(data_dir, suffix);
            if from.exists() && !to.exists() {
                fs::rename(&from, &to)?;
            }
        }
        if let Some(dir) = db_file(data_dir, "").parent() {
            sync_dir(dir)?;
        }
    }
    write_current(program_dir, &s.previous)?;
    write_result(data_dir, "rolled_back", &s.version)?;
    remove_version_files(program_dir, &s.version)?;
    remove_file_if_any(&program_dir.join(STATE_FILE))
}

/// 윈도우 서비스 이름(설치가 만들고 `service`가 디스패처에 알려요).
pub const SERVICE_NAME: &str = "GoodphoneInventory";

/// `service` 명령의 인자.
#[derive(Clone, Debug, PartialEq)]
pub struct ServiceArgs {
    pub program_dir: PathBuf,
    pub data_dir: PathBuf,
    pub listen: SocketAddr,
    pub setup_listen: SocketAddr,
}

/// `127.0.0.1:<포트>`만 받아요.
fn local_only(value: &str) -> Result<SocketAddr, String> {
    let addr: SocketAddr = value
        .parse()
        .map_err(|_| format!("주소 모양이 틀려요: {value}"))?;
    if addr.ip() != std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST) {
        return Err(format!("127.0.0.1 주소만 돼요: {value}"));
    }
    Ok(addr)
}

/// `service` 뒤의 인자: `--program-dir <P> --data-dir <D> [--listen 127.0.0.1:47180] [--setup-listen 127.0.0.1:47181]`.
/// 두 폴더는 꼭 있어야 하고, 모르는 플래그·두 번 준 플래그·127.0.0.1이 아닌 주소는 `Err`예요.
pub fn parse_service_args(args: &[String]) -> Result<ServiceArgs, String> {
    let mut program_dir: Option<PathBuf> = None;
    let mut data_dir: Option<PathBuf> = None;
    let mut listen: Option<SocketAddr> = None;
    let mut setup_listen: Option<SocketAddr> = None;
    let mut it = args.iter();
    while let Some(flag) = it.next() {
        let value = it
            .next()
            .ok_or_else(|| format!("{flag} 뒤에 값이 없어요"))?;
        match flag.as_str() {
            "--program-dir" if program_dir.is_none() && !value.is_empty() => {
                program_dir = Some(PathBuf::from(value))
            }
            "--data-dir" if data_dir.is_none() && !value.is_empty() => {
                data_dir = Some(PathBuf::from(value))
            }
            "--listen" if listen.is_none() => listen = Some(local_only(value)?),
            "--setup-listen" if setup_listen.is_none() => setup_listen = Some(local_only(value)?),
            _ => return Err(format!("모르는 인자예요: {flag}")),
        }
    }
    Ok(ServiceArgs {
        program_dir: program_dir.ok_or("--program-dir가 없어요")?,
        data_dir: data_dir.ok_or("--data-dir가 없어요")?,
        listen: listen.unwrap_or(SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, 47180))),
        setup_listen: setup_listen
            .unwrap_or(SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, 47181))),
    })
}

/// 서비스 명령 줄 `"<exe>" service --program-dir "<P>" --data-dir "<D>"`(경로는 늘 따옴표). 값에 `"`가 있거나
/// `\`로 끝나면(`\"`로 읽혀요) `Err`예요.
pub fn service_command_line(
    exe: &str,
    program_dir: &str,
    data_dir: &str,
) -> Result<String, String> {
    for value in [exe, program_dir, data_dir] {
        if value.is_empty() || value.contains('"') || value.ends_with('\\') {
            return Err("서비스 명령 줄에 쓸 수 없는 경로예요".to_string());
        }
    }
    Ok(format!(
        "\"{exe}\" service --program-dir \"{program_dir}\" --data-dir \"{data_dir}\""
    ))
}

/// 첫 자식을 띄우기 전에(`launch`·`service`): 윈도우면 시작 프로그램이 끝날 때 자식도 끝나는 잡에 들어요.
/// 안 되면 `job_failed` 로그만 남기고 이어 가요. 다른 OS는 자식의 표준 입력이 닫혀서 따로 할 일이 없어요.
pub fn join_job(log: &Log) {
    #[cfg(windows)]
    if let Err(e) = crate::winsvc::join_kill_on_close_job() {
        log.line("job_failed", &[("kind", io_kind(&e))]);
    }
    #[cfg(not(windows))]
    let _ = log;
}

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
    /// 자식이 스스로 끝났어요(끝 코드(신호로 죽었으면 `None`), 산 시간).
    Exited(Option<i32>, Duration),
    /// 받아들인 바꾸기 요청.
    Switch(SwitchRequest),
}

/// 바꾸기·되돌리기 한 토막 뒤 할 일.
enum Flow {
    /// 멈춤 신호가 왔어요(상태 파일은 남아서 다음에 이어 해요).
    Stopped,
    /// 바깥 돌기로 돌아가요.
    Continue,
}

/// 새 판의 건강 확인 결과.
enum Health {
    Stopped,
    Healthy,
    Failed(&'static str),
}

/// 확정 기다림의 결과.
enum Confirm {
    Stopped,
    Exited,
    Done,
}

/// 시작 프로그램.
pub struct Launcher {
    opts: LaunchOpts,
    log: Arc<Log>,
    child: Option<Running>,
    /// 되돌리기 파일 일이 연달아 실패한 수.
    rollback_fails: u32,
}

impl Launcher {
    pub fn new(opts: LaunchOpts, log: Arc<Log>) -> Launcher {
        Launcher {
            opts,
            log,
            child: None,
            rollback_fails: 0,
        }
    }

    /// 멈춤 신호가 올 때까지 `current`의 판을 띄우고 지켜요(바꾸기 요청·하던 바꾸기·되돌리기도). 돌아올 때 자식은 없어요.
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
                self.stop_child();
                return Ok(());
            }
            if let Some(state) = self.load_state() {
                let flow = match state.phase.as_str() {
                    "rolling_back" => self.roll_back(stop, state),
                    "giving_up" => self.give_up(stop, state),
                    _ => self.drive_switch(stop, state),
                };
                match flow {
                    Flow::Stopped => return Ok(()),
                    Flow::Continue => continue,
                }
            }
            if self.child.is_none() {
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
                if !self.spawn(&version) {
                    if self.back_off(stop, &mut deaths, Duration::ZERO) {
                        return Ok(());
                    }
                    continue;
                }
            }
            match self.watch(stop) {
                Watched::Stopped => return Ok(()),
                Watched::Switch(req) => self.begin_switch(req),
                Watched::Exited(code, lived) => match next_action(code, stop.stopped()) {
                    Next::Done => return Ok(()),
                    Next::RestartNow => {}
                    Next::Backoff => {
                        if self.back_off(stop, &mut deaths, lived) {
                            return Ok(());
                        }
                    }
                },
            }
        }
    }

    /// 연달아 죽은 횟수만큼 기다려요(`calm`보다 오래 살았으면 횟수를 0부터). 멈춤 신호가 오면 참.
    fn back_off(&self, stop: &StopSignal, deaths: &mut usize, lived: Duration) -> bool {
        let timing = self.opts.timing;
        if lived >= timing.calm {
            *deaths = 0;
        }
        let wait = timing.backoff[(*deaths).min(timing.backoff.len() - 1)];
        *deaths += 1;
        stop.wait(wait)
    }

    /// 상태 파일. 있는데 못 읽거나 모르는 단계면 로그를 남기고 지워요.
    fn load_state(&self) -> Option<LauncherState> {
        let path = self.opts.program_dir.join(STATE_FILE);
        if !path.exists() {
            return None;
        }
        match read_state(&self.opts.program_dir) {
            Some(s) if matches!(s.phase.as_str(), "switching" | "rolling_back" | "giving_up") => {
                Some(s)
            }
            _ => {
                self.log.line("state_bad", &[]);
                let _ = fs::remove_file(&path);
                None
            }
        }
    }

    fn save_state(&self, s: &LauncherState) {
        if let Err(e) = write_state(&self.opts.program_dir, s) {
            self.log
                .line("state_write_failed", &[("kind", io_kind(&e))]);
        }
    }

    /// `version`의 자식을 띄워요: `run --data-dir <D> --program-dir <P> --listen <L> [--setup-listen <S>]
    /// --supervised`, 표준 입력 파이프, 표준 출력 버림, 표준 오류는 `<D>/logs/child-stderr.log`에 덧붙여요.
    /// 못 띄우면 로그(`child_spawn_failed`)를 남기고 거짓.
    fn spawn(&mut self, version: &str) -> bool {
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
        match cmd.spawn() {
            Ok(child) => {
                self.log
                    .line("child_start", &[("version", version.to_string())]);
                self.child = Some(Running {
                    child,
                    version: version.to_string(),
                    started: Instant::now(),
                });
                true
            }
            Err(e) => {
                self.log.line(
                    "child_spawn_failed",
                    &[("version", version.to_string()), ("kind", io_kind(&e))],
                );
                false
            }
        }
    }

    /// 자식이 끝나거나, 멈춤 신호나 받아들일 바꾸기 요청이 올 때까지 `poll`마다 봐요.
    fn watch(&mut self, stop: &StopSignal) -> Watched {
        loop {
            if stop.wait(self.opts.timing.poll) {
                self.stop_child();
                return Watched::Stopped;
            }
            if let Some((code, lived)) = self.child_exited() {
                return Watched::Exited(code, lived);
            }
            if let Some(req) = self.take_switch_request() {
                return Watched::Switch(req);
            }
        }
    }

    /// 자식이 끝났으면 `Some((끝 코드, 산 시간))`이고 자식을 치워요(로그 `child_exit`). 아직이면(또는 자식이
    /// 없으면) `None`.
    fn child_exited(&mut self) -> Option<(Option<i32>, Duration)> {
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
        let lived = running.started.elapsed();
        let version = running.version.clone();
        self.child = None;
        self.log.line(
            "child_exit",
            &[
                ("version", version),
                ("code", code.map_or("none".to_string(), |c| c.to_string())),
                ("lived_ms", lived.as_millis().to_string()),
            ],
        );
        Some((code, lived))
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

    /// 자식을 바로 죽여요(서지 않는 새 판, 로그 `child_kill`).
    fn kill_child(&mut self) {
        let Some(mut running) = self.child.take() else {
            return;
        };
        let _ = running.child.kill();
        let _ = running.child.wait();
        self.log.line("child_kill", &[("version", running.version)]);
    }

    /// `<P>/switch-request.json`을 봐요. 받아들일 요청이면 돌려주고, 아니면 지우고 로그를 남겨요: 모양이 틀림
    /// `switch_bad` · 판 글이 틀리거나 `staging` exe·업데이트 직전 사본이 없음 `switch_missing` · 바꾸거나
    /// 되돌리는 중 `switch_busy` · `current`보다 높지 않음 `switch_not_newer`.
    fn take_switch_request(&self) -> Option<SwitchRequest> {
        let p = &self.opts.program_dir;
        let path = p.join(REQUEST_FILE);
        let text = fs::read_to_string(&path).ok()?;
        // 결과 파일을 먼저 쓰고 요청 파일을 지워요: 요청이 사라진 것을 본 쪽은 결과도 볼 수 있어요.
        let refuse = |why: &str, version: &str| {
            self.log.line(why, &[("version", version.to_string())]);
            self.tell_refused(version);
            let _ = fs::remove_file(&path);
            None
        };
        let Ok(req) = serde_json::from_str::<SwitchRequest>(&text) else {
            return refuse("switch_bad", "");
        };
        let v = req.version.clone();
        if !is_version(&v) || !staged_exe(p, &v).is_file() || !req.pre_update_db.is_file() {
            return refuse("switch_missing", &v);
        }
        if p.join(STATE_FILE).exists() {
            return refuse("switch_busy", &v);
        }
        let newer = read_current(p)
            .ok()
            .and_then(|cur| ids::version_triplet(&cur))
            .zip(ids::version_triplet(&v))
            .is_some_and(|(cur, new)| new > cur);
        if !newer {
            return refuse("switch_not_newer", &v);
        }
        Some(req)
    }

    /// 거절을 자식에게 알려요(점검 O3): 아직 읽지 않은 결과 파일이 없을 때만 `update-result.json` = `refused`.
    /// 자식은 이것을 읽고 '요청함'을 풀어 다음에 다시 해요.
    fn tell_refused(&self, version: &str) {
        let d = &self.opts.data_dir;
        if d.join(RESULT_FILE).exists() {
            return;
        }
        if let Err(e) = write_result(d, "refused", version) {
            self.log
                .line("result_write_failed", &[("kind", io_kind(&e))]);
        }
    }

    /// 바꾸거나 되돌리는 중에 온 요청은 모두 `switch_busy`로 지워요.
    fn refuse_requests(&self) {
        if let Some(req) = self.take_switch_request() {
            // 상태 파일이 사라진 드문 때: 이번 요청은 버려요(자식이 다음 날 다시 요청해요).
            self.log.line("switch_busy", &[("version", req.version)]);
            let _ = fs::remove_file(self.opts.program_dir.join(REQUEST_FILE));
        }
    }

    /// 바꾸기 시작: 새 exe를 `versions/<v>/`에 임시 이름 → 이름 바꾸기로 복사 → 상태 파일(`switching`) → 요청
    /// 파일 지움 → `current` = v → 자식 멈춤.
    fn begin_switch(&mut self, req: SwitchRequest) {
        let p = self.opts.program_dir.clone();
        let v = req.version.clone();
        let previous = read_current(&p)
            .ok()
            .or_else(|| self.child.as_ref().map(|r| r.version.clone()))
            .unwrap_or_default();
        if let Err(e) = copy_exe(&staged_exe(&p, &v), &child_exe(&p, &v)) {
            self.log.line(
                "switch_copy_failed",
                &[("version", v.clone()), ("kind", io_kind(&e))],
            );
            self.tell_refused(&v);
            let _ = fs::remove_file(p.join(REQUEST_FILE));
            return;
        }
        let state = LauncherState {
            phase: "switching".to_string(),
            previous: previous.clone(),
            version: v.clone(),
            pre_update_db: req.pre_update_db,
            tries: 0,
            healthy_at: None,
        };
        if let Err(e) = write_state(&p, &state) {
            self.log.line(
                "switch_state_failed",
                &[("version", v.clone()), ("kind", io_kind(&e))],
            );
            self.tell_refused(&v);
            let _ = fs::remove_file(p.join(REQUEST_FILE));
            return;
        }
        let _ = fs::remove_file(p.join(REQUEST_FILE));
        if let Err(e) = write_current(&p, &v) {
            self.log
                .line("current_write_failed", &[("kind", io_kind(&e))]);
        }
        self.log
            .line("switch_start", &[("version", v), ("previous", previous)]);
        self.stop_child();
    }

    /// 바꾸는 중(`switching`): 새 판을 띄워 `health` 안에 그 판이 답하기를 기다리고(실패마다 `tries`, 다음 시도 전에
    /// `backoff`만큼 쉬어요), 답한 뒤 `confirm` 동안 살아 있으면 확정, `tries`가 3이 되면 되돌려요. 상태 파일에서
    /// 이어 할 수 있어요. 이어 할 때는 예전에 적은 '답한 때'를 믿지 않고 `hello`부터 다시 봐요(점검 O2).
    fn drive_switch(&mut self, stop: &StopSignal, mut s: LauncherState) -> Flow {
        let p = self.opts.program_dir.clone();
        if read_current(&p).ok().as_deref() != Some(s.version.as_str()) {
            if let Err(e) = write_current(&p, &s.version) {
                self.log
                    .line("current_write_failed", &[("kind", io_kind(&e))]);
            }
        }
        if s.healthy_at.take().is_some() {
            self.save_state(&s);
        }
        loop {
            if stop.stopped() {
                self.stop_child();
                return Flow::Stopped;
            }
            if s.tries >= SWITCH_TRIES {
                return self.start_rollback(stop, s);
            }
            self.refuse_requests();
            if self.child.is_none() && !self.spawn(&s.version) {
                s.tries += 1;
                s.healthy_at = None;
                self.save_state(&s);
                if self.pause_after_try(stop, s.tries) {
                    return Flow::Stopped;
                }
                continue;
            }
            // 확정 기다림은 늘 이번에 답한 때부터 재요(자식이 끝나면 다시 띄워 `hello`부터 봐요).
            let since = match self.wait_healthy(stop, &s.version) {
                Health::Stopped => {
                    self.stop_child();
                    return Flow::Stopped;
                }
                Health::Failed(why) => {
                    self.kill_child();
                    s.tries += 1;
                    self.log.line(
                        "switch_unhealthy",
                        &[
                            ("version", s.version.clone()),
                            ("why", why.to_string()),
                            ("tries", s.tries.to_string()),
                        ],
                    );
                    self.save_state(&s);
                    if self.pause_after_try(stop, s.tries) {
                        return Flow::Stopped;
                    }
                    continue;
                }
                Health::Healthy => {
                    s.healthy_at = Some(pc_now_ms());
                    self.save_state(&s);
                    self.log
                        .line("switch_healthy", &[("version", s.version.clone())]);
                    Instant::now()
                }
            };
            match self.wait_confirm(stop, since) {
                Confirm::Stopped => return Flow::Stopped,
                Confirm::Exited => {
                    s.tries += 1;
                    s.healthy_at = None;
                    self.save_state(&s);
                    if self.pause_after_try(stop, s.tries) {
                        return Flow::Stopped;
                    }
                }
                Confirm::Done => {
                    self.confirm_switch(&s);
                    return Flow::Continue;
                }
            }
        }
    }

    /// 새 판 시도가 실패한 뒤 다음 시도 전에 `backoff[tries-1]`만큼 쉬어요(마지막 시도 뒤에는 쉬지 않고 바로
    /// 되돌려요). 멈춤 신호가 오면 참.
    fn pause_after_try(&self, stop: &StopSignal, tries: u32) -> bool {
        if tries >= SWITCH_TRIES {
            return false;
        }
        let backoff = &self.opts.timing.backoff;
        let i = usize::try_from(tries.saturating_sub(1)).unwrap_or(0);
        stop.wait(backoff[i.min(backoff.len() - 1)])
    }

    /// 새 판이 `hello`에 `version`으로 답하기를 `health`까지 기다려요. 다른 판이 답하거나 자식이 끝나면 바로 실패예요.
    fn wait_healthy(&mut self, stop: &StopSignal, version: &str) -> Health {
        let timing = self.opts.timing;
        let until = Instant::now() + timing.health;
        let ask = timing.health_poll.max(HELLO_TIMEOUT_MIN);
        loop {
            self.refuse_requests();
            if self.child_exited().is_some() {
                return Health::Failed("exited");
            }
            match hello_version(self.opts.listen, ask) {
                Some(v) if v == version => return Health::Healthy,
                Some(_) => return Health::Failed("other_version"),
                None => {}
            }
            if Instant::now() >= until {
                return Health::Failed("timeout");
            }
            if stop.wait(timing.health_poll) {
                return Health::Stopped;
            }
        }
    }

    /// 이번에 답한 때(`since`, 벽시계가 아닌 `Instant`)에서 `confirm`이 지날 때까지 자식이 살아 있는지 봐요.
    fn wait_confirm(&mut self, stop: &StopSignal, since: Instant) -> Confirm {
        let confirm = self.opts.timing.confirm;
        loop {
            if since.elapsed() >= confirm {
                return Confirm::Done;
            }
            if stop.wait(self.opts.timing.poll) {
                self.stop_child();
                return Confirm::Stopped;
            }
            self.refuse_requests();
            if self.child_exited().is_some() {
                return Confirm::Exited;
            }
        }
    }

    /// 확정: `update-result.json` = `installed` → `versions/`에서 지금 판과 `previous` 말고 지움 → `staging/` 안을
    /// 비움 → 상태 파일 지움. 자식은 그대로 돌아요.
    fn confirm_switch(&mut self, s: &LauncherState) {
        let p = &self.opts.program_dir;
        if let Err(e) = write_result(&self.opts.data_dir, "installed", &s.version) {
            self.log
                .line("result_write_failed", &[("kind", io_kind(&e))]);
        }
        if let Ok(list) = fs::read_dir(p.join("versions")) {
            for entry in list.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name != s.version && name != s.previous {
                    let _ = fs::remove_dir_all(entry.path());
                }
            }
        }
        if let Ok(list) = fs::read_dir(p.join("staging")) {
            for entry in list.flatten() {
                let path = entry.path();
                let _ = if path.is_dir() {
                    fs::remove_dir_all(&path)
                } else {
                    fs::remove_file(&path)
                };
            }
        }
        if let Err(e) = remove_file_if_any(&p.join(STATE_FILE)) {
            self.log
                .line("state_remove_failed", &[("kind", io_kind(&e))]);
        }
        self.log
            .line("switch_confirmed", &[("version", s.version.clone())]);
    }

    /// 되돌리기 시작: 상태 파일의 단계를 `rolling_back`으로 쓰고 → 자식 멈춤 → 파일 일.
    fn start_rollback(&mut self, stop: &StopSignal, mut s: LauncherState) -> Flow {
        s.phase = "rolling_back".to_string();
        self.save_state(&s);
        self.stop_child();
        self.roll_back(stop, s)
    }

    /// 되돌리기의 파일 일을 처음부터 해요(자식을 띄우기 전). 실패하면 로그를 남기고 실패 수만큼 쉬었다 바깥 돌기가
    /// 다시 해요. 직전 사본이 DB가 아니거나 `ROLLBACK_GIVE_UP`번 연달아 실패하면 그만둬요(`give_up`, 점검 O4).
    fn roll_back(&mut self, stop: &StopSignal, s: LauncherState) -> Flow {
        self.stop_child();
        if !looks_like_sqlite(&s.pre_update_db) {
            self.log
                .line("rollback_no_snapshot", &[("version", s.version.clone())]);
            return self.give_up(stop, s);
        }
        match rollback_files(&self.opts.program_dir, &self.opts.data_dir, &s, None) {
            Ok(_) => {
                self.rollback_fails = 0;
                self.log.line(
                    "rolled_back",
                    &[("version", s.version), ("previous", s.previous)],
                );
                Flow::Continue
            }
            Err(e) => {
                self.rollback_fails += 1;
                self.log.line(
                    "rollback_failed",
                    &[
                        ("kind", io_kind(&e)),
                        ("tries", self.rollback_fails.to_string()),
                    ],
                );
                if self.rollback_fails >= ROLLBACK_GIVE_UP {
                    return self.give_up(stop, s);
                }
                let backoff = &self.opts.timing.backoff;
                let i = usize::try_from(self.rollback_fails - 1).unwrap_or(0);
                if stop.wait(backoff[i.min(backoff.len() - 1)]) {
                    Flow::Stopped
                } else {
                    Flow::Continue
                }
            }
        }
    }

    /// 되돌리기를 그만둬요: DB는 그대로(옮겨 뒀으면 제자리로) 두고 옛 판으로. 실패하면 잠시 뒤 다시 해요.
    fn give_up(&mut self, stop: &StopSignal, s: LauncherState) -> Flow {
        self.stop_child();
        self.rollback_fails = 0;
        match give_up_rollback(&self.opts.program_dir, &self.opts.data_dir, &s) {
            Ok(()) => {
                self.log.line(
                    "rollback_gave_up",
                    &[("version", s.version), ("previous", s.previous)],
                );
                Flow::Continue
            }
            Err(e) => {
                self.log.line("give_up_failed", &[("kind", io_kind(&e))]);
                let wait = self.opts.timing.backoff[self.opts.timing.backoff.len() - 1];
                if stop.wait(wait) {
                    Flow::Stopped
                } else {
                    Flow::Continue
                }
            }
        }
    }
}

/// exe를 임시 이름으로 복사해 디스크에 내린 뒤 이름을 바꿔요(유닉스는 0o755). 바로 뒤에 쓰는 `launcher-state.json`은
/// 디스크에 내려서, exe를 안 내리면 전기가 나갔을 때 빈 exe만 남아 멀쩡한 판을 되돌리고 다시 받지 않아요(최종 점검
/// CRASH-2). 내리기는 되는 만큼만 해요(백신이 새 파일을 잠깐 잡고 있어도 판 바꾸기를 그만두지 않게).
fn copy_exe(from: &Path, to: &Path) -> io::Result<()> {
    let dir = to
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "판 폴더가 없어요"))?;
    fs::create_dir_all(dir)?;
    let mut tmp_name = to.as_os_str().to_os_string();
    tmp_name.push(".tmp");
    let tmp = PathBuf::from(tmp_name);
    fs::copy(from, &tmp)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755))?;
    }
    let _ = sync_file(&tmp);
    fs::rename(&tmp, to)
}

impl Drop for Launcher {
    /// 시작 프로그램이 사라질 때 자식을 남기지 않아요.
    fn drop(&mut self) {
        self.stop_child();
    }
}

/// 끝에서 끝 시험(`e2e` 피처)만: `"1"`이면 시작 프로그램 밑의 `run --supervised`가 표준 입력이 끝나도 멈추지
/// 않아요. 시작 프로그램이 죽었을 때 잡 오브젝트만이 자식을 끝내는지 보려고요(마지막 검토 I2). 피처가 없는
/// exe에는 이 코드가 없어요.
#[cfg(feature = "e2e")]
pub const E2E_KEEP_ON_EOF_ENV: &str = "GP_E2E_KEEP_ON_EOF";

/// 시작 프로그램 밑의 `run`이 표준 입력이 끝날 때 멈추는지: 늘 참이고, `e2e` 피처에서 `GP_E2E_KEEP_ON_EOF=1`일 때만
/// 거짓이에요.
pub fn child_stops_on_stdin_eof() -> bool {
    #[cfg(feature = "e2e")]
    if std::env::var(E2E_KEEP_ON_EOF_ENV).as_deref() == Ok("1") {
        return false;
    }
    true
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
