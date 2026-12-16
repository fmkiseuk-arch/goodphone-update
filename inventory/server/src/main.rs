//! 굳폰 재고 서버 실행 파일: `run --data-dir <폴더> [--listen 127.0.0.1:47180] [--program-dir <폴더>]
//! [--setup-listen 127.0.0.1:<포트>] [--supervised]`으로 앱 API를 띄워요. 끝 코드는 0 = 멈춤, 1 = 켜지 못함,
//! 2 = 사용법 틀림, 3 = 바로 다시 켜 줘요(`ops::EXIT_RESTART`). 시그널은 쓰지 않아요: 시작 프로그램 밑에서는
//! (`--supervised`) 표준 입력이 끝나면 멈추고, 서버 안의 일(되살리기)이 멈춤을 부르면 멈춰요.
//!
//! `restore <폴더> [--data-dir <폴더>]`는 PC의 백업 폴더에서 되살릴 것을 맞춰 두고, 윈도우에 서비스가 있으면 다시
//! 켜서 바꿔 넣어요. 끝 코드 0 = 됨, 1 = 실패(표준 오류에 코드), 2 = 사용법 틀림·권한 없음.
//!
//! `self-test --data-dir <폴더> --db <DB 사본>`은 받은 새 판이 서는지 봐요(DB 사본·설정·HTTPS 준비). 진짜 DB와
//! 포트는 건드리지 않아요. 끝 코드 0 = 통과, 1 = 실패(표준 오류에 한 줄), 2 = 사용법 틀림.
//!
//! `launch --program-dir <폴더> --data-dir <폴더> [--listen 127.0.0.1:47180] [--setup-listen 127.0.0.1:47181]`은
//! 시작 프로그램이에요: `<P>/current`의 판을 자식으로 띄우고 지켜요. 표준 입력이 끝나면 자식을 멈추고 끝 코드 0이에요.
//!
//! `service --program-dir <폴더> --data-dir <폴더> [--listen …] [--setup-listen …]`은 윈도우 서비스가 부르는 시작
//! 프로그램이에요(서비스 관리자가 멈추라고 하면 멈춰요). 손으로 부르거나 다른 OS면 끝 코드 2예요.
//!
//! `install [--program-dir <폴더>] [--data-dir <폴더>] [--account virtual|system] [--no-open] [--from-cmd]`은 이 exe를
//! 가게 PC에 서비스로 깔아요(관리자 권한, 윈도우만. `--from-cmd`는 `설치.cmd`의 메뉴와 물음). 끝 코드 0 = 됨, 1 = 실패, 2 = 사용법 틀림·권한 없음·다른 OS.
//! `uninstall [--program-dir] [--data-dir] [--delete-data] [--remove-cloudflared] [--from-cmd]`는 지워요(데이터 폴더는
//! 고르지 않으면 남겨요. `--from-cmd`는 `지우기.cmd`가 연결 프로그램도 지울지 물어요). `setup-key [--data-dir]`은 설치 화면 한 번 열쇠를 만들어 브라우저로 열어요(열쇠 글은 찍지 않아요).
//! `version`은 판 번호 한 줄이에요. `restore`·`setup-key`의 `--data-dir`은 윈도우에서 빼면 기본 데이터 폴더(관리자만)예요.

use goodphone_server::clock::SystemClock;
use goodphone_server::config::ServerConfig;
use goodphone_server::disk::RealDisk;
use goodphone_server::door::http::HttpDoor;
use goodphone_server::install::{self, Account, InstallOpts};
use goodphone_server::launcher::{self, LaunchOpts, LaunchTiming, Launcher, StopSignal};
#[cfg(windows)]
use goodphone_server::launcher::{ServiceArgs, SERVICE_NAME};
use goodphone_server::log::{io_kind, Log};
#[cfg(not(windows))]
use goodphone_server::ops::win::NoWin;
#[cfg(windows)]
use goodphone_server::ops::win_real::WinReal;
use goodphone_server::sales::web::HttpWeb;
use goodphone_server::{build_state, jobs, ops, selftest, serve, server_version, setup, Parts};
use std::ffi::OsString;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use tokio::sync::{oneshot, watch};

const USAGE: &str = "사용법: goodphone-server run --data-dir <폴더> [--listen 127.0.0.1:47180] \
[--program-dir <폴더>] [--setup-listen 127.0.0.1:<포트>] [--supervised]
       goodphone-server restore <백업 폴더> [--data-dir <폴더>]
       goodphone-server self-test --data-dir <폴더> --db <DB 사본>
       goodphone-server launch --program-dir <폴더> --data-dir <폴더> [--listen 127.0.0.1:47180] \
[--setup-listen 127.0.0.1:47181]
       goodphone-server service --program-dir <폴더> --data-dir <폴더> [--listen 127.0.0.1:47180] \
[--setup-listen 127.0.0.1:47181]
       goodphone-server install [--program-dir <폴더>] [--data-dir <폴더>] [--account virtual|system] [--no-open] \
[--from-cmd]
       goodphone-server uninstall [--program-dir <폴더>] [--data-dir <폴더>] [--delete-data] [--remove-cloudflared] \
[--from-cmd]
       goodphone-server setup-key [--data-dir <폴더>]
       goodphone-server cloudflared-update --data-dir <폴더> [--force] [--service <이름>]
       goodphone-server version";

/// 읽은 명령.
struct Args {
    cfg: ServerConfig,
    /// 시작 프로그램 밑에서 돌아요: 표준 입력이 끝나면 멈추고, 로그는 파일에만 써요.
    supervised: bool,
}

/// 127.0.0.1의 주소만 읽어요(밖에서 바로 들어오지 못하게, 설계 3장).
fn local_addr(value: &OsString) -> Option<SocketAddr> {
    let addr: SocketAddr = value.to_str()?.parse().ok()?;
    (addr.ip() == IpAddr::V4(Ipv4Addr::LOCALHOST)).then_some(addr)
}

/// `run --data-dir <폴더> [--listen <주소>] [--program-dir <폴더>] [--setup-listen <주소>] [--supervised]`를
/// 읽어요. 모양이 다르거나 듣는 주소가 127.0.0.1이 아니면 `None`이에요.
fn parse_args(mut args: impl Iterator<Item = OsString>) -> Option<Args> {
    if args.next()? != "run" {
        return None;
    }
    let mut data_dir: Option<PathBuf> = None;
    let mut listen: Option<SocketAddr> = None;
    let mut program_dir: Option<PathBuf> = None;
    let mut setup_listen: Option<SocketAddr> = None;
    let mut supervised = false;
    while let Some(flag) = args.next() {
        if flag == "--supervised" && !supervised {
            supervised = true;
            continue;
        }
        let value = args.next()?;
        match flag.to_str()? {
            "--data-dir" if data_dir.is_none() && !value.is_empty() => {
                data_dir = Some(PathBuf::from(value))
            }
            "--listen" if listen.is_none() => listen = Some(local_addr(&value)?),
            "--program-dir" if program_dir.is_none() && !value.is_empty() => {
                program_dir = Some(PathBuf::from(value))
            }
            "--setup-listen" if setup_listen.is_none() => setup_listen = Some(local_addr(&value)?),
            _ => return None,
        }
    }
    let mut cfg = ServerConfig::new(data_dir?);
    if let Some(listen) = listen {
        cfg.listen = listen;
    }
    cfg.program_dir = program_dir;
    cfg.setup_listen = setup_listen;
    Some(Args { cfg, supervised })
}

/// `restore <백업 폴더> [--data-dir <폴더>]` → (백업 폴더, 데이터 폴더). 모양이 다르면 `None`.
fn parse_restore(mut args: impl Iterator<Item = OsString>) -> Option<(PathBuf, Option<PathBuf>)> {
    if args.next()? != "restore" {
        return None;
    }
    let folder = PathBuf::from(args.next().filter(|f| !f.is_empty() && f != "--data-dir")?);
    let data_dir = match args.next() {
        None => None,
        Some(flag) if flag == "--data-dir" => {
            Some(PathBuf::from(args.next().filter(|d| !d.is_empty())?))
        }
        Some(_) => return None,
    };
    if args.next().is_some() {
        return None;
    }
    Some((folder, data_dir))
}

/// `setup-key [--data-dir <폴더>]` → 데이터 폴더. 모양이 다르면 `None`.
fn parse_setup_key(rest: Vec<OsString>) -> Option<Option<PathBuf>> {
    let mut args = rest.into_iter();
    let data_dir = match args.next() {
        None => None,
        Some(flag) if flag == "--data-dir" => {
            Some(PathBuf::from(args.next().filter(|d| !d.is_empty())?))
        }
        Some(_) => return None,
    };
    if args.next().is_some() {
        return None;
    }
    Some(data_dir)
}

/// 준 데이터 폴더(시험), 아니면 윈도우의 기본 데이터 폴더(관리자만: 데이터 폴더는 관리자·서비스만 열려요).
fn data_dir_or_default(given: Option<PathBuf>) -> Result<PathBuf, ExitCode> {
    if let Some(dir) = given {
        return Ok(dir);
    }
    #[cfg(windows)]
    if !goodphone_server::winsvc::is_elevated() {
        eprintln!("관리자 권한으로 실행해 주세요");
        return Err(ExitCode::from(2));
    }
    install::default_dirs().map(|(_, d)| d).map_err(|why| {
        eprintln!("{why}\n{USAGE}");
        ExitCode::from(2)
    })
}

/// `self-test --data-dir <폴더> --db <DB 사본>` → (데이터 폴더, DB 사본). 모양이 다르면 `None`.
fn parse_self_test(mut args: impl Iterator<Item = OsString>) -> Option<(PathBuf, PathBuf)> {
    if args.next()? != "self-test" {
        return None;
    }
    let mut data_dir: Option<PathBuf> = None;
    let mut db: Option<PathBuf> = None;
    while let Some(flag) = args.next() {
        let value = args.next().filter(|v| !v.is_empty())?;
        match flag.to_str()? {
            "--data-dir" if data_dir.is_none() => data_dir = Some(PathBuf::from(value)),
            "--db" if db.is_none() => db = Some(PathBuf::from(value)),
            _ => return None,
        }
    }
    Some((data_dir?, db?))
}

/// `launch --program-dir <폴더> --data-dir <폴더> [--listen <주소>] [--setup-listen <주소>]`. 모양이 다르거나 주소가
/// 127.0.0.1이 아니면 `None`.
fn parse_launch(mut args: impl Iterator<Item = OsString>) -> Option<LaunchOpts> {
    if args.next()? != "launch" {
        return None;
    }
    let mut program_dir: Option<PathBuf> = None;
    let mut data_dir: Option<PathBuf> = None;
    let mut listen: Option<SocketAddr> = None;
    let mut setup_listen: Option<SocketAddr> = None;
    while let Some(flag) = args.next() {
        let value = args.next().filter(|v| !v.is_empty())?;
        match flag.to_str()? {
            "--program-dir" if program_dir.is_none() => program_dir = Some(PathBuf::from(value)),
            "--data-dir" if data_dir.is_none() => data_dir = Some(PathBuf::from(value)),
            "--listen" if listen.is_none() => listen = Some(local_addr(&value)?),
            "--setup-listen" if setup_listen.is_none() => setup_listen = Some(local_addr(&value)?),
            _ => return None,
        }
    }
    let data_dir = data_dir?;
    Some(LaunchOpts {
        program_dir: program_dir?,
        listen: listen.unwrap_or_else(|| ServerConfig::new(data_dir.clone()).listen),
        data_dir,
        setup_listen,
        timing: launch_timing(),
    })
}

/// 끝에서 끝 시험(`e2e` 피처)만: 1~600 정수면 `service`·`launch`의 확정 기다림(`timing.confirm`)을 그 초로 해요.
#[cfg(feature = "e2e")]
const E2E_CONFIRM_ENV: &str = "GP_E2E_CONFIRM_SECS";

/// 시작 프로그램의 때(`e2e` 피처면 `GP_E2E_CONFIRM_SECS`로 확정 기다림만 바꿔요).
fn launch_timing() -> LaunchTiming {
    #[cfg(feature = "e2e")]
    if let Some(secs) = std::env::var(E2E_CONFIRM_ENV)
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|s| (1..=600).contains(s))
    {
        return LaunchTiming {
            confirm: std::time::Duration::from_secs(secs),
            ..LaunchTiming::default()
        };
    }
    LaunchTiming::default()
}

/// 시작 프로그램을 돌려요(표준 입력이 끝나면 멈춰요).
fn launch_command(opts: LaunchOpts) -> ExitCode {
    let log = Log::files_and_stderr(opts.data_dir.join("logs"), "launcher");
    launcher::join_job(&log);
    let stop = StopSignal::new();
    launcher::stop_on_stdin_eof(&stop);
    match Launcher::new(opts, log).run(&stop) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

/// 서비스 본체가 읽는 인자(`run_as_service`의 본체는 `fn`이라 전역에 둬요).
#[cfg(windows)]
static SERVICE_ARGS: std::sync::OnceLock<ServiceArgs> = std::sync::OnceLock::new();

/// 서비스 본체: 시작 프로그램을 서비스 관리자의 멈춤 신호로 돌려요.
#[cfg(windows)]
fn service_body(stop: StopSignal) -> Result<(), String> {
    let args = SERVICE_ARGS
        .get()
        .ok_or_else(|| "서비스 인자가 없어요".to_string())?;
    let log = Log::files(args.data_dir.join("logs"), "launcher");
    log.line(
        "service_start",
        &[("version", server_version().to_string())],
    );
    launcher::join_job(&log);
    let opts = LaunchOpts {
        program_dir: args.program_dir.clone(),
        data_dir: args.data_dir.clone(),
        listen: args.listen,
        setup_listen: Some(args.setup_listen),
        timing: launch_timing(),
    };
    let result = Launcher::new(opts, Arc::clone(&log)).run(&stop);
    log.line("service_stop", &[("ok", result.is_ok().to_string())]);
    result
}

/// `service` 명령: 윈도우 서비스 관리자에 붙어요. 손으로 부르면(1063) 안내하고 끝 코드 2예요.
fn service_command(rest: Vec<OsString>) -> ExitCode {
    let Some(rest) = rest
        .into_iter()
        .map(OsString::into_string)
        .collect::<Result<Vec<String>, _>>()
        .ok()
    else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    let args = match launcher::parse_service_args(&rest) {
        Ok(args) => args,
        Err(why) => {
            eprintln!("{why}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    #[cfg(windows)]
    {
        let _ = SERVICE_ARGS.set(args);
        match goodphone_server::winsvc::run_as_service(SERVICE_NAME, service_body) {
            Ok(()) => ExitCode::SUCCESS,
            Err(1063) => {
                eprintln!("이 명령은 윈도우 서비스가 써요. 손으로 띄울 때는 launch를 써요.");
                ExitCode::from(2)
            }
            Err(code) => {
                eprintln!("서비스를 시작하지 못했어요(윈도우 오류 {code})");
                ExitCode::FAILURE
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = args;
        eprintln!("윈도우에서만 돼요");
        ExitCode::from(2)
    }
}

/// `install`의 인자.
#[cfg_attr(not(windows), allow(dead_code))]
struct InstallArgs {
    program_dir: Option<PathBuf>,
    data_dir: Option<PathBuf>,
    account: Account,
    open_setup: bool,
    /// `설치.cmd`에서 불렀어요(메뉴와 연결 프로그램 물음).
    from_cmd: bool,
}

/// `install [--program-dir <P>] [--data-dir <D>] [--account virtual|system] [--no-open]`.
fn parse_install(rest: Vec<OsString>) -> Option<InstallArgs> {
    let mut a = InstallArgs {
        program_dir: None,
        data_dir: None,
        account: install::DEFAULT_ACCOUNT,
        open_setup: true,
        from_cmd: false,
    };
    let mut account_given = false;
    let mut args = rest.into_iter();
    while let Some(flag) = args.next() {
        match flag.to_str()? {
            "--no-open" if a.open_setup => a.open_setup = false,
            "--from-cmd" if !a.from_cmd => a.from_cmd = true,
            "--program-dir" if a.program_dir.is_none() => {
                a.program_dir = Some(PathBuf::from(args.next().filter(|v| !v.is_empty())?))
            }
            "--data-dir" if a.data_dir.is_none() => {
                a.data_dir = Some(PathBuf::from(args.next().filter(|v| !v.is_empty())?))
            }
            "--account" if !account_given => {
                account_given = true;
                a.account = match args.next()?.to_str()? {
                    "virtual" => Account::Virtual,
                    "system" => Account::LocalSystem,
                    _ => return None,
                }
            }
            _ => return None,
        }
    }
    Some(a)
}

/// `install` 명령: 계획을 세워 실행해요(윈도우·관리자 권한만).
fn install_command(rest: Vec<OsString>) -> ExitCode {
    if !cfg!(windows) {
        eprintln!("윈도우에서만 돼요");
        return ExitCode::from(2);
    }
    let Some(a) = parse_install(rest) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    #[cfg(windows)]
    if !goodphone_server::winsvc::is_elevated() {
        eprintln!("관리자 권한으로 실행해 주세요(설치.cmd를 오른쪽 클릭 → 관리자 권한으로 실행)");
        return ExitCode::from(2);
    }
    let dirs = match (a.program_dir, a.data_dir) {
        (Some(p), Some(d)) => Ok((p, d)),
        (p, d) => install::default_dirs().map(|(dp, dd)| (p.unwrap_or(dp), d.unwrap_or(dd))),
    };
    let (program_dir, data_dir) = match dirs {
        Ok(dirs) => dirs,
        Err(why) => {
            eprintln!("{why}");
            return ExitCode::FAILURE;
        }
    };
    let source_exe = match std::env::current_exe() {
        Ok(exe) => exe,
        Err(e) => {
            eprintln!("이 exe의 자리를 모르겠어요({})", io_kind(&e));
            return ExitCode::FAILURE;
        }
    };
    let opts = InstallOpts {
        source_exe,
        version: server_version().to_string(),
        program_dir: program_dir.clone(),
        data_dir,
        account: a.account,
        open_setup: a.open_setup,
        cf_token: None,
    };
    if a.from_cmd {
        let stdin = std::io::stdin();
        return match install::run::install_from_cmd(opts, &mut stdin.lock(), &mut std::io::stdout())
        {
            Ok(()) => ExitCode::SUCCESS,
            Err(why) => {
                eprintln!("설치를 마치지 못했어요: {why}");
                ExitCode::FAILURE
            }
        };
    }
    let found = install::run::found_now(&program_dir, &opts.data_dir);
    let steps = match install::plan(&opts, &found) {
        Ok(steps) => steps,
        Err(why) => {
            eprintln!("{why}");
            return ExitCode::FAILURE;
        }
    };
    match install::run::run_plan(&steps, &mut std::io::stdout()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("설치를 마치지 못했어요: {why}");
            ExitCode::FAILURE
        }
    }
}

/// 폴더에서 되살릴 것을 맞추고(서버가 떠 있어도 돼요: `restore/`만 써요), 윈도우에 서비스가 있으면 다시 켜요.
fn restore_command(folder: PathBuf, data_dir: Option<PathBuf>) -> ExitCode {
    let data_dir = match data_dir_or_default(data_dir) {
        Ok(dir) => dir,
        Err(code) => return code,
    };
    match install::run::restore_and_restart(&folder, &data_dir, &mut std::io::stdout()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

/// `setup-key`: 한 번 열쇠(10분)를 만들어 윈도우면 그 주소로 브라우저를 열어요. 열쇠 글은 어디에도 쓰지 않아요.
fn setup_key_command(rest: Vec<OsString>) -> ExitCode {
    let Some(given) = parse_setup_key(rest) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    let data_dir = match data_dir_or_default(given) {
        Ok(dir) => dir,
        Err(code) => return code,
    };
    match install::run::rekey(&data_dir, &mut std::io::stdout()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

/// `uninstall`의 인자: (프로그램 폴더, 데이터 폴더, 데이터도 지우기, 연결 프로그램도 지우기, `지우기.cmd`).
type UninstallArgs = (Option<PathBuf>, Option<PathBuf>, bool, bool, bool);

fn parse_uninstall(rest: Vec<OsString>) -> Option<UninstallArgs> {
    let (mut p, mut d, mut delete_data, mut remove_cf, mut from_cmd) =
        (None, None, false, false, false);
    let mut args = rest.into_iter();
    while let Some(flag) = args.next() {
        match flag.to_str()? {
            "--program-dir" if p.is_none() => {
                p = Some(PathBuf::from(args.next().filter(|v| !v.is_empty())?))
            }
            "--data-dir" if d.is_none() => {
                d = Some(PathBuf::from(args.next().filter(|v| !v.is_empty())?))
            }
            "--delete-data" if !delete_data => delete_data = true,
            "--remove-cloudflared" if !remove_cf => remove_cf = true,
            "--from-cmd" if !from_cmd => from_cmd = true,
            _ => return None,
        }
    }
    Some((p, d, delete_data, remove_cf, from_cmd))
}

/// `uninstall` 명령(윈도우·관리자 권한만).
fn uninstall_command(rest: Vec<OsString>) -> ExitCode {
    if !cfg!(windows) {
        eprintln!("윈도우에서만 돼요");
        return ExitCode::from(2);
    }
    let Some((p, d, delete_data, mut remove_cf, from_cmd)) = parse_uninstall(rest) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    #[cfg(windows)]
    if !goodphone_server::winsvc::is_elevated() {
        eprintln!("관리자 권한으로 실행해 주세요(지우기.cmd를 오른쪽 클릭 → 관리자 권한으로 실행)");
        return ExitCode::from(2);
    }
    let dirs = match (p, d) {
        (Some(p), Some(d)) => Ok((p, d)),
        (p, d) => install::default_dirs().map(|(dp, dd)| (p.unwrap_or(dp), d.unwrap_or(dd))),
    };
    let (program_dir, data_dir) = match dirs {
        Ok(dirs) => dirs,
        Err(why) => {
            eprintln!("{why}");
            return ExitCode::FAILURE;
        }
    };
    if from_cmd {
        let stdin = std::io::stdin();
        remove_cf |=
            install::run::ask_remove_cloudflared(&mut stdin.lock(), &mut std::io::stdout());
    }
    let found = install::run::found_now(&program_dir, &data_dir);
    let steps = install::uninstall_plan(&program_dir, &data_dir, delete_data, remove_cf, &found);
    match install::run::run_plan(&steps, &mut std::io::stdout()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("지우기를 마치지 못했어요: {why}");
            ExitCode::FAILURE
        }
    }
}

/// `cloudflared-update --data-dir <D> [--force] [--service <이름>]` → (D, force, 서비스 이름).
fn parse_cloudflared_update(rest: Vec<OsString>) -> Option<(PathBuf, bool, Option<String>)> {
    let (mut d, mut force, mut service) = (None, false, None);
    let mut args = rest.into_iter();
    while let Some(arg) = args.next() {
        match arg.to_str()? {
            "--data-dir" if d.is_none() => {
                d = Some(PathBuf::from(args.next().filter(|v| !v.is_empty())?))
            }
            "--force" if !force => force = true,
            "--service" if service.is_none() => {
                service = Some(args.next()?.into_string().ok().filter(|v| !v.is_empty())?)
            }
            _ => return None,
        }
    }
    Some((d?, force, service))
}

/// `cloudflared-update` 명령(윈도우만, 예약 작업이 시스템 권한으로 불러요): 콘솔 한 줄 → `Failed`면 1, 그 밖 0.
fn cloudflared_update_command(rest: Vec<OsString>) -> ExitCode {
    if !cfg!(windows) {
        eprintln!("윈도우에서만 돼요");
        return ExitCode::from(2);
    }
    let Some((data_dir, force, service)) = parse_cloudflared_update(rest) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    #[cfg(windows)]
    {
        use goodphone_server::cfupdate::{self, win::WinCfHost, CfResult, WORK_DIR};
        // 사본·로그·상태 파일은 이 exe 옆(`<P>\cfupdate\work`, SYSTEM·관리자만 고쳐요)에 둬요. 서비스 계정이 고칠 수
        // 있는 `<D>`에는 probe 부탁만 써요(마지막 검토 I1).
        let Some(work_dir) = std::env::current_exe()
            .ok()
            .and_then(|exe| Some(exe.parent()?.join(WORK_DIR)))
        else {
            eprintln!("이 exe의 자리를 모르겠어요");
            return ExitCode::FAILURE;
        };
        let log = Log::files(work_dir.join("logs"), "cfupdate");
        let host = WinCfHost::new(service, Some(log));
        let r = cfupdate::run(&host, &data_dir, &work_dir, force);
        println!("{}", r.text());
        if matches!(r, CfResult::Failed(_)) {
            ExitCode::FAILURE
        } else {
            ExitCode::SUCCESS
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (data_dir, force, service);
        ExitCode::from(2)
    }
}

/// 멈춤 신호(`true`)가 올 때까지 기다려요(보내는 쪽이 사라져도 끝나요).
async fn stopped(mut rx: watch::Receiver<bool>) {
    let _ = rx.wait_for(|stop| *stop).await;
}

/// 표준 입력이 끝나면(EOF·읽기 실패) 알려 줘요. 읽는 것은 버려요.
fn stdin_closed() -> oneshot::Receiver<()> {
    let (tx, rx) = oneshot::channel();
    let spawned = std::thread::Builder::new()
        .name("stdin-watch".to_string())
        .spawn(move || {
            let mut sink = [0u8; 256];
            let mut stdin = std::io::stdin();
            while matches!(stdin.read(&mut sink), Ok(n) if n > 0) {}
            let _ = tx.send(());
        });
    // 스레드를 못 만들면 `tx`가 사라져 받는 쪽이 바로 끝나요(멈춤으로 봐요).
    drop(spawned);
    rx
}

fn main() -> ExitCode {
    if std::env::args_os().nth(1).is_some_and(|a| a == "version") {
        if std::env::args_os().nth(2).is_some() {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
        println!("{}", server_version());
        return ExitCode::SUCCESS;
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "uninstall") {
        return uninstall_command(std::env::args_os().skip(2).collect());
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "setup-key") {
        return setup_key_command(std::env::args_os().skip(2).collect());
    }
    if std::env::args_os()
        .nth(1)
        .is_some_and(|a| a == "cloudflared-update")
    {
        return cloudflared_update_command(std::env::args_os().skip(2).collect());
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "install") {
        return install_command(std::env::args_os().skip(2).collect());
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "service") {
        return service_command(std::env::args_os().skip(2).collect());
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "launch") {
        return match parse_launch(std::env::args_os().skip(1)) {
            Some(opts) => launch_command(opts),
            None => {
                eprintln!("{USAGE}");
                ExitCode::from(2)
            }
        };
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "self-test") {
        return match parse_self_test(std::env::args_os().skip(1)) {
            Some((data_dir, db)) => match selftest::self_test(&data_dir, &db) {
                Ok(()) => ExitCode::SUCCESS,
                Err(why) => {
                    eprintln!("{why}");
                    ExitCode::FAILURE
                }
            },
            None => {
                eprintln!("{USAGE}");
                ExitCode::from(2)
            }
        };
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "restore") {
        return match parse_restore(std::env::args_os().skip(1)) {
            Some((folder, data_dir)) => restore_command(folder, data_dir),
            None => {
                eprintln!("{USAGE}");
                ExitCode::from(2)
            }
        };
    }
    let Some(Args { cfg, supervised }) = parse_args(std::env::args_os().skip(1)) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    let listen = cfg.listen;
    let setup_listen = cfg.setup_listen;
    let logs = cfg.logs_dir();
    let log = if supervised {
        Log::files(logs, "server")
    } else {
        Log::files_and_stderr(logs, "server")
    };
    let parts = Parts {
        cfg,
        pc_clock: Arc::new(SystemClock),
        door: Arc::new(HttpDoor::new()),
        disk: Arc::new(RealDisk),
        log: Arc::clone(&log),
        #[cfg(windows)]
        win: WinReal::new(),
        #[cfg(not(windows))]
        win: Arc::new(NoWin),
        sales_web: Arc::new(HttpWeb::new(env!("CARGO_PKG_VERSION"))),
    };
    // DB 열기와 설정 읽기는 런타임에 들어가기 전에 해요.
    let state = match build_state(parts) {
        Ok(state) => state,
        Err(e) => {
            log.line("start_failed", &[]);
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let core = Arc::clone(&state.core);
    let stop_log = Arc::clone(&log);
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(e) => {
            eprintln!("서버를 켜지 못했어요: {e}");
            return ExitCode::FAILURE;
        }
    };
    let served = runtime.block_on(async move {
        let listener = match tokio::net::TcpListener::bind(listen).await {
            Ok(listener) => listener,
            Err(e) => return Err(format!("{listen}에서 듣지 못했어요: {e}")),
        };
        let addr = listener.local_addr().unwrap_or(listen);
        log.line(
            "start",
            &[
                ("listen", addr.to_string()),
                ("version", server_version().to_string()),
            ],
        );
        // 설치 화면(47181): 듣지 못하면 로그만 남기고 앱 API는 그대로 켜요.
        let setup_listener = match setup_listen {
            Some(at) => match tokio::net::TcpListener::bind(at).await {
                Ok(l) => {
                    log.line("setup_start", &[("listen", at.to_string())]);
                    Some(l)
                }
                Err(e) => {
                    log.line(
                        "setup_listen_failed",
                        &[("listen", at.to_string()), ("kind", io_kind(&e))],
                    );
                    None
                }
            },
            None => None,
        };
        // 켠 뒤 첫 `hello`와 그 문 열기 타이머가 여기서 시작해요(그때까지 앱 API는 `hello`만 답해요).
        let jobs = jobs::start(&state);
        // 뒤의 일 시계(백업·상태·업데이트·정리): 첫 `tick`은 바로, 그 뒤 끝날 때마다 30초 쉬고.
        let ticker = ops::tick::start(&state);
        // 멈춤: 시작 프로그램 밑이면 표준 입력이 끝날 때, 그리고 서버 안의 일이 멈춤을 부를 때. 두 서버가 같이 멈춰요.
        let stdin_eof = (supervised && launcher::child_stops_on_stdin_eof()).then(stdin_closed);
        let stop_core = Arc::clone(&state.core);
        let (stop_tx, stop_rx) = watch::channel(false);
        let stopper = tokio::spawn(async move {
            match stdin_eof {
                Some(eof) => {
                    tokio::select! {
                        _ = eof => {}
                        _ = stop_core.exit_wait() => {}
                    }
                }
                None => {
                    stop_core.exit_wait().await;
                }
            }
            let _ = stop_tx.send(true);
        });
        let setup_task = setup_listener.map(|l| {
            tokio::spawn(setup::serve_setup(
                Arc::clone(&state),
                l,
                stopped(stop_rx.clone()),
            ))
        });
        let served = serve(state, listener, stopped(stop_rx))
            .await
            .map_err(|e| format!("서버가 멈췄어요: {e}"));
        stopper.abort();
        if let Some(task) = setup_task {
            if served.is_ok() {
                let _ = task.await;
            } else {
                task.abort();
            }
        }
        ticker.abort();
        jobs.stop();
        served
    });
    match served {
        Ok(()) => {
            let code = core.exit_requested().unwrap_or(0);
            stop_log.line("stop", &[("code", code.to_string())]);
            ExitCode::from(code)
        }
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(list: &[&str]) -> Option<ServerConfig> {
        parse_args(list.iter().map(OsString::from)).map(|a| a.cfg)
    }

    #[test]
    fn listen_is_only_127_0_0_1() {
        let cfg = parse(&["run", "--data-dir", "data", "--listen", "127.0.0.1:5000"]).unwrap();
        assert_eq!(cfg.listen, "127.0.0.1:5000".parse::<SocketAddr>().unwrap());
        let cfg = parse(&["run", "--data-dir", "data"]).unwrap();
        assert_eq!(cfg.listen, "127.0.0.1:47180".parse::<SocketAddr>().unwrap());
        for bad in [
            "0.0.0.0:47180",
            "192.168.0.10:47180",
            "127.0.0.2:47180",
            "[::1]:47180",
            "[::]:47180",
        ] {
            assert!(
                parse(&["run", "--data-dir", "data", "--listen", bad]).is_none(),
                "{bad}"
            );
        }
    }
}
