//! 윈도우 서비스(윈도우만): 서비스 디스패처와 제어 처리기, 시작 프로그램이 끝나면 자식도 끝나는 잡 오브젝트.
//! 무엇을 할지는 `launcher`(시작 프로그램)가 정하고, 여기는 윈도우 API를 부르기만 해요.

use crate::launcher::StopSignal;
use crate::ops::win_real::wide;
use std::ffi::c_void;
use std::io;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_CALL_NOT_IMPLEMENTED, ERROR_SERVICE_SPECIFIC_ERROR, NO_ERROR,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Services::{
    RegisterServiceCtrlHandlerExW, SetServiceStatus, StartServiceCtrlDispatcherW,
    SERVICE_ACCEPT_PRESHUTDOWN, SERVICE_ACCEPT_SHUTDOWN, SERVICE_ACCEPT_STOP,
    SERVICE_CONTROL_INTERROGATE, SERVICE_CONTROL_PRESHUTDOWN, SERVICE_CONTROL_SHUTDOWN,
    SERVICE_CONTROL_STOP, SERVICE_RUNNING, SERVICE_START_PENDING, SERVICE_STATUS,
    SERVICE_STATUS_HANDLE, SERVICE_STOPPED, SERVICE_STOP_PENDING, SERVICE_TABLE_ENTRYW,
    SERVICE_WIN32_OWN_PROCESS,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
};

/// 멈추는 중이라고 알릴 때 윈도우에 주는 기다림(시작 프로그램의 `stop_grace` 30초 + 여유).
pub const STOP_WAIT_HINT_MS: u32 = 35_000;
/// 멈추는 중에 `dwCheckPoint`를 올리는 간격.
const CHECKPOINT_EVERY: Duration = Duration::from_secs(5);
/// 시작 중이라고 알릴 때의 기다림.
const START_WAIT_HINT_MS: u32 = 10_000;

/// 놓으면 닫히는 커널 핸들.
struct Handle(windows_sys::Win32::Foundation::HANDLE);

impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: 이 감싸개가 받은 핸들을 한 번만 닫아요.
        unsafe {
            CloseHandle(self.0);
        }
    }
}

/// 이 프로세스를 '핸들이 닫히면 안의 프로세스를 모두 끝내는' 잡에 넣어요. 잡 핸들은 일부러 닫지 않아요:
/// 이 프로세스가 끝나면 윈도우가 닫고, 그때 잡 안의 자식이 모두 끝나요. 그 뒤에 띄운 자식은 저절로 같은 잡이에요.
pub fn join_kill_on_close_job() -> io::Result<()> {
    // SAFETY: 이름 없는 새 잡(기본 보안)을 만들어요.
    let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if job.is_null() {
        return Err(io::Error::last_os_error());
    }
    let job = Handle(job);
    // SAFETY: 모두 0인 구조체는 올바른 값이에요.
    let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: `info`의 크기를 그대로 줘요.
    let ok = unsafe {
        SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            &info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION as *const c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: 지금 프로세스의 가짜 핸들을 잡에 넣어요.
    if unsafe { AssignProcessToJobObject(job.0, GetCurrentProcess()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // 닫지 않고 놓아 둬요(위 설명).
    std::mem::forget(job);
    Ok(())
}

/// 그 프로세스가 어떤 잡 안에 있는지.
pub fn process_in_job(pid: u32) -> io::Result<bool> {
    // SAFETY: 상태를 묻는 권한으로만 열어요.
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return Err(io::Error::last_os_error());
    }
    let h = Handle(h);
    let mut inside = 0;
    // SAFETY: 잡 핸들이 null이면 '어느 잡이든'을 물어요.
    if unsafe { IsProcessInJob(h.0, std::ptr::null_mut(), &mut inside) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(inside != 0)
}

/// 서비스 본체와 제어 처리기가 같이 보는 것(`extern "system"` 콜백이라 전역에 둬요).
struct Ctx {
    name: Vec<u16>,
    body: fn(StopSignal) -> Result<(), String>,
    stop: StopSignal,
    /// `SERVICE_STATUS_HANDLE`(포인터)를 숫자로.
    handle: AtomicUsize,
    checkpoint: AtomicU32,
    /// 상태 알리기를 한 번에 하나씩.
    report: Mutex<()>,
}

static CTX: OnceLock<Ctx> = OnceLock::new();

/// 서비스 관리자에 상태를 알려요.
fn report(ctx: &Ctx, state: u32, accepts: u32, exit: u32, specific: u32, wait_ms: u32) {
    let _one = ctx.report.lock().unwrap_or_else(PoisonError::into_inner);
    let handle = ctx.handle.load(Ordering::SeqCst) as SERVICE_STATUS_HANDLE;
    if handle.is_null() {
        return;
    }
    let pending = state == SERVICE_START_PENDING || state == SERVICE_STOP_PENDING;
    let status = SERVICE_STATUS {
        dwServiceType: SERVICE_WIN32_OWN_PROCESS,
        dwCurrentState: state,
        dwControlsAccepted: accepts,
        dwWin32ExitCode: exit,
        dwServiceSpecificExitCode: specific,
        dwCheckPoint: if pending {
            ctx.checkpoint.fetch_add(1, Ordering::SeqCst) + 1
        } else {
            0
        },
        dwWaitHint: if pending { wait_ms } else { 0 },
    };
    // SAFETY: `handle`은 `RegisterServiceCtrlHandlerExW`가 준 것이에요.
    unsafe {
        SetServiceStatus(handle, &status);
    }
}

fn report_stop_pending(ctx: &Ctx) {
    report(ctx, SERVICE_STOP_PENDING, 0, NO_ERROR, 0, STOP_WAIT_HINT_MS);
}

/// 제어 처리기: 멈춤·끄기·끄기 전이면 '멈추는 중'을 알리고 멈춤 신호를 보내요.
unsafe extern "system" fn control_handler(
    control: u32,
    _event_type: u32,
    _event_data: *mut c_void,
    _context: *mut c_void,
) -> u32 {
    let Some(ctx) = CTX.get() else {
        return ERROR_CALL_NOT_IMPLEMENTED;
    };
    match control {
        SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN | SERVICE_CONTROL_PRESHUTDOWN => {
            report_stop_pending(ctx);
            ctx.stop.stop();
            NO_ERROR
        }
        SERVICE_CONTROL_INTERROGATE => NO_ERROR,
        _ => ERROR_CALL_NOT_IMPLEMENTED,
    }
}

/// 서비스 본체: 처리기 등록 → 시작 중 → 본체 스레드 → 실행 중 → (멈추는 중이면 5초마다 체크포인트) → 멈춤.
unsafe extern "system" fn service_main(_argc: u32, _argv: *mut windows_sys::core::PWSTR) {
    let Some(ctx) = CTX.get() else {
        return;
    };
    // SAFETY: `ctx.name`은 0으로 끝나고 전역이라 늘 살아 있어요.
    let handle = unsafe {
        RegisterServiceCtrlHandlerExW(ctx.name.as_ptr(), Some(control_handler), std::ptr::null())
    };
    if handle.is_null() {
        return;
    }
    ctx.handle.store(handle as usize, Ordering::SeqCst);
    report(
        ctx,
        SERVICE_START_PENDING,
        0,
        NO_ERROR,
        0,
        START_WAIT_HINT_MS,
    );
    let stop = ctx.stop.clone();
    let body = ctx.body;
    let worker = match std::thread::Builder::new()
        .name("service-body".to_string())
        .spawn(move || body(stop))
    {
        Ok(worker) => worker,
        Err(_) => {
            report(ctx, SERVICE_STOPPED, 0, ERROR_SERVICE_SPECIFIC_ERROR, 1, 0);
            return;
        }
    };
    report(
        ctx,
        SERVICE_RUNNING,
        SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN | SERVICE_ACCEPT_PRESHUTDOWN,
        NO_ERROR,
        0,
        0,
    );
    let mut last_checkpoint = Instant::now();
    while !worker.is_finished() {
        if ctx.stop.stopped() {
            if last_checkpoint.elapsed() >= CHECKPOINT_EVERY {
                report_stop_pending(ctx);
                last_checkpoint = Instant::now();
            }
            std::thread::sleep(Duration::from_millis(100));
        } else if ctx.stop.wait(Duration::from_millis(500)) {
            last_checkpoint = Instant::now();
        }
    }
    match worker.join() {
        Ok(Ok(())) => report(ctx, SERVICE_STOPPED, 0, NO_ERROR, 0, 0),
        // 실패로 끝나야 윈도우가 '실패 동작'(다시 시작)을 해요.
        _ => report(ctx, SERVICE_STOPPED, 0, ERROR_SERVICE_SPECIFIC_ERROR, 1, 0),
    }
}

/// 서비스 관리자에 `name` 서비스로 붙어 `body`를 돌려요(멈춤·끄기 제어가 오면 `body`가 받은 `StopSignal`이
/// 멈춰요). 서비스가 멈춘 뒤 `Ok`예요. 손으로 실행해 디스패처에 붙지 못하면 `Err(1063)` 같은 윈도우 오류 번호예요.
pub fn run_as_service(
    name: &'static str,
    body: fn(StopSignal) -> Result<(), String>,
) -> Result<(), u32> {
    let ctx = Ctx {
        name: wide(name),
        body,
        stop: StopSignal::new(),
        handle: AtomicUsize::new(0),
        checkpoint: AtomicU32::new(0),
        report: Mutex::new(()),
    };
    if CTX.set(ctx).is_err() {
        // 한 프로세스에서 두 번 부르지 않아요.
        return Err(ERROR_CALL_NOT_IMPLEMENTED);
    }
    let mut table_name = wide(name);
    let table = [
        SERVICE_TABLE_ENTRYW {
            lpServiceName: table_name.as_mut_ptr(),
            lpServiceProc: Some(service_main),
        },
        SERVICE_TABLE_ENTRYW {
            lpServiceName: std::ptr::null_mut(),
            lpServiceProc: None,
        },
    ];
    // SAFETY: 표는 null 칸으로 끝나고, 디스패처가 돌아올 때까지 살아 있어요.
    if unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) } == 0 {
        // SAFETY: 바로 앞의 실패 번호를 읽어요.
        return Err(unsafe { GetLastError() });
    }
    Ok(())
}

/// 관리자 권한(높인 토큰)으로 돌고 있는지.
pub fn is_elevated() -> bool {
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::OpenProcessToken;
    let mut token = std::ptr::null_mut();
    // SAFETY: 지금 프로세스의 토큰을 묻기로만 열어요.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return false;
    }
    let token = Handle(token);
    let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
    let mut len = 0u32;
    // SAFETY: `elevation`의 크기를 그대로 줘요.
    let ok = unsafe {
        GetTokenInformation(
            token.0,
            TokenElevation,
            &mut elevation as *mut TOKEN_ELEVATION as *mut c_void,
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut len,
        )
    };
    ok != 0 && elevation.TokenIsElevated != 0
}

/// 윈도우 오류 번호를 글로(값은 넣지 않아요).
fn win_err(what: &str) -> String {
    // SAFETY: 바로 앞의 실패 번호를 읽어요.
    let code = unsafe { GetLastError() };
    format!("{what}(윈도우 오류 {code})")
}

/// 서비스 관리자를 열어요.
fn open_scm(access: u32) -> Result<crate::ops::win_real::ScHandle, String> {
    use windows_sys::Win32::System::Services::OpenSCManagerW;
    // SAFETY: 이 PC의 서비스 관리자를 열어요.
    let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), access) };
    if scm.is_null() {
        return Err(win_err("서비스 관리자를 열지 못했어요"));
    }
    Ok(crate::ops::win_real::ScHandle(scm))
}

/// 서비스를 열어요. 없으면 `Ok(None)`.
fn open_service(
    scm: &crate::ops::win_real::ScHandle,
    name: &str,
    access: u32,
) -> Result<Option<crate::ops::win_real::ScHandle>, String> {
    use windows_sys::Win32::Foundation::ERROR_SERVICE_DOES_NOT_EXIST;
    use windows_sys::Win32::System::Services::OpenServiceW;
    let wname = wide(name);
    // SAFETY: `scm`은 열린 핸들, `wname`은 0으로 끝나요.
    let h = unsafe { OpenServiceW(scm.0, wname.as_ptr(), access) };
    if h.is_null() {
        // SAFETY: 바로 앞의 실패 번호를 읽어요.
        if unsafe { GetLastError() } == ERROR_SERVICE_DOES_NOT_EXIST {
            return Ok(None);
        }
        return Err(win_err("서비스를 열지 못했어요"));
    }
    Ok(Some(crate::ops::win_real::ScHandle(h)))
}

/// 설정 하나(`ChangeServiceConfig2W`).
fn config2<T>(h: &crate::ops::win_real::ScHandle, level: u32, info: &T) -> Result<(), String> {
    use windows_sys::Win32::System::Services::ChangeServiceConfig2W;
    // SAFETY: `info`는 `level`이 기대하는 구조체예요.
    if unsafe { ChangeServiceConfig2W(h.0, level, info as *const T as *const c_void) } == 0 {
        return Err(win_err("서비스 설정을 바꾸지 못했어요"));
    }
    Ok(())
}

/// 실패 동작(다시 시작 셋, `reset_s` 뒤 처음으로)과 '오류로 끝나도 실패로 봄'.
fn failure_actions_on(
    h: &crate::ops::win_real::ScHandle,
    restart_ms: [u32; 3],
    reset_s: u32,
    flag: bool,
) -> Result<(), String> {
    use windows_sys::Win32::System::Services::{
        SC_ACTION, SC_ACTION_RESTART, SERVICE_CONFIG_FAILURE_ACTIONS,
        SERVICE_CONFIG_FAILURE_ACTIONS_FLAG, SERVICE_FAILURE_ACTIONSW,
        SERVICE_FAILURE_ACTIONS_FLAG,
    };
    let mut actions = restart_ms.map(|ms| SC_ACTION {
        Type: SC_ACTION_RESTART,
        Delay: ms,
    });
    let info = SERVICE_FAILURE_ACTIONSW {
        dwResetPeriod: reset_s,
        lpRebootMsg: std::ptr::null_mut(),
        lpCommand: std::ptr::null_mut(),
        cActions: actions.len() as u32,
        lpsaActions: actions.as_mut_ptr(),
    };
    config2(h, SERVICE_CONFIG_FAILURE_ACTIONS, &info)?;
    if flag {
        let info = SERVICE_FAILURE_ACTIONS_FLAG {
            fFailureActionsOnNonCrashFailures: 1,
        };
        config2(h, SERVICE_CONFIG_FAILURE_ACTIONS_FLAG, &info)?;
    }
    Ok(())
}

/// 서비스가 없으면 만들고, 있으면 설정을 같은 값으로 맞춰요(설명·지연 시작·실패 동작·서비스 SID·끄기 전 기다림까지).
pub fn ensure_service(s: &crate::install::ServiceSpec) -> Result<(), String> {
    use windows_sys::Win32::System::Services::{
        ChangeServiceConfigW, CreateServiceW, SC_MANAGER_CONNECT, SC_MANAGER_CREATE_SERVICE,
        SERVICE_ALL_ACCESS, SERVICE_AUTO_START, SERVICE_CONFIG_DELAYED_AUTO_START_INFO,
        SERVICE_CONFIG_DESCRIPTION, SERVICE_CONFIG_PRESHUTDOWN_INFO,
        SERVICE_CONFIG_SERVICE_SID_INFO, SERVICE_DELAYED_AUTO_START_INFO, SERVICE_DESCRIPTIONW,
        SERVICE_ERROR_NORMAL, SERVICE_PRESHUTDOWN_INFO, SERVICE_SID_INFO,
        SERVICE_SID_TYPE_UNRESTRICTED,
    };
    let scm = open_scm(SC_MANAGER_CONNECT | SC_MANAGER_CREATE_SERVICE)?;
    let name = wide(&s.name);
    let display = wide(&s.display);
    let command = wide(&s.command_line);
    let account = wide(s.account.as_deref().unwrap_or("LocalSystem"));
    let h = match open_service(&scm, &s.name, SERVICE_ALL_ACCESS)? {
        Some(h) => {
            // SAFETY: 모든 글은 0으로 끝나고, 암호는 없어요(가상 계정·LocalSystem).
            let ok = unsafe {
                ChangeServiceConfigW(
                    h.0,
                    SERVICE_WIN32_OWN_PROCESS,
                    SERVICE_AUTO_START,
                    SERVICE_ERROR_NORMAL,
                    command.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    account.as_ptr(),
                    std::ptr::null(),
                    display.as_ptr(),
                )
            };
            if ok == 0 {
                return Err(win_err("서비스 설정을 바꾸지 못했어요"));
            }
            h
        }
        None => {
            // SAFETY: 모든 글은 0으로 끝나고, 암호는 없어요.
            let h = unsafe {
                CreateServiceW(
                    scm.0,
                    name.as_ptr(),
                    display.as_ptr(),
                    SERVICE_ALL_ACCESS,
                    SERVICE_WIN32_OWN_PROCESS,
                    SERVICE_AUTO_START,
                    SERVICE_ERROR_NORMAL,
                    command.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    if s.account.is_some() {
                        account.as_ptr()
                    } else {
                        std::ptr::null()
                    },
                    std::ptr::null(),
                )
            };
            if h.is_null() {
                return Err(win_err("서비스를 만들지 못했어요"));
            }
            crate::ops::win_real::ScHandle(h)
        }
    };
    let mut description = wide(&s.description);
    config2(
        &h,
        SERVICE_CONFIG_DESCRIPTION,
        &SERVICE_DESCRIPTIONW {
            lpDescription: description.as_mut_ptr(),
        },
    )?;
    config2(
        &h,
        SERVICE_CONFIG_DELAYED_AUTO_START_INFO,
        &SERVICE_DELAYED_AUTO_START_INFO {
            fDelayedAutostart: i32::from(s.delayed_auto),
        },
    )?;
    failure_actions_on(&h, s.restart_ms, s.reset_s, s.failure_flag)?;
    if s.sid_unrestricted {
        config2(
            &h,
            SERVICE_CONFIG_SERVICE_SID_INFO,
            &SERVICE_SID_INFO {
                dwServiceSidType: SERVICE_SID_TYPE_UNRESTRICTED,
            },
        )?;
    }
    config2(
        &h,
        SERVICE_CONFIG_PRESHUTDOWN_INFO,
        &SERVICE_PRESHUTDOWN_INFO {
            dwPreshutdownTimeout: s.preshutdown_ms,
        },
    )
}

/// 다른 서비스(연결 프로그램)의 실패 동작: 다시 시작 셋, `reset_s` 뒤 처음으로.
pub fn set_failure_actions(name: &str, restart_ms: [u32; 3], reset_s: u32) -> Result<(), String> {
    use windows_sys::Win32::System::Services::{
        SC_MANAGER_CONNECT, SERVICE_CHANGE_CONFIG, SERVICE_START,
    };
    let scm = open_scm(SC_MANAGER_CONNECT)?;
    let h = open_service(&scm, name, SERVICE_CHANGE_CONFIG | SERVICE_START)?
        .ok_or_else(|| "서비스가 없어요".to_string())?;
    failure_actions_on(&h, restart_ms, reset_s, true)
}

/// 서비스 상태 번호.
fn current_state(h: &crate::ops::win_real::ScHandle) -> Result<u32, String> {
    use windows_sys::Win32::System::Services::QueryServiceStatus;
    // SAFETY: 모두 0인 SERVICE_STATUS는 올바른 값이에요.
    let mut status: SERVICE_STATUS = unsafe { std::mem::zeroed() };
    // SAFETY: `h`는 상태를 물을 수 있게 연 핸들이에요.
    if unsafe { QueryServiceStatus(h.0, &mut status) } == 0 {
        return Err(win_err("서비스 상태를 읽지 못했어요"));
    }
    Ok(status.dwCurrentState)
}

/// 서비스를 멈추고 `wait` 안에 멈춤이 되기를 기다려요. 없거나 이미 멈춤이면 `Ok`.
pub fn stop_service(name: &str, wait: Duration) -> Result<(), String> {
    use windows_sys::Win32::Foundation::ERROR_SERVICE_NOT_ACTIVE;
    use windows_sys::Win32::System::Services::{
        ControlService, SC_MANAGER_CONNECT, SERVICE_QUERY_STATUS, SERVICE_STOP,
    };
    let scm = open_scm(SC_MANAGER_CONNECT)?;
    let Some(h) = open_service(&scm, name, SERVICE_STOP | SERVICE_QUERY_STATUS)? else {
        return Ok(());
    };
    if current_state(&h)? == SERVICE_STOPPED {
        return Ok(());
    }
    // SAFETY: 모두 0인 SERVICE_STATUS는 올바른 값이에요.
    let mut status: SERVICE_STATUS = unsafe { std::mem::zeroed() };
    // SAFETY: `h`는 멈출 수 있게 연 핸들이에요.
    if unsafe { ControlService(h.0, SERVICE_CONTROL_STOP, &mut status) } == 0 {
        // SAFETY: 바로 앞의 실패 번호를 읽어요.
        let code = unsafe { GetLastError() };
        if code != ERROR_SERVICE_NOT_ACTIVE && current_state(&h)? != SERVICE_STOP_PENDING {
            return Err(format!("서비스를 멈추지 못했어요(윈도우 오류 {code})"));
        }
    }
    let until = Instant::now() + wait;
    loop {
        if current_state(&h)? == SERVICE_STOPPED {
            return Ok(());
        }
        if Instant::now() >= until {
            return Err("서비스가 멈추지 않았어요".to_string());
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// 서비스를 시작해 `wait` 안에 실행 중이 되고, 5초 뒤에도 실행 중이면 `Ok`.
pub fn start_service(name: &str, wait: Duration) -> Result<(), String> {
    use windows_sys::Win32::Foundation::ERROR_SERVICE_ALREADY_RUNNING;
    use windows_sys::Win32::System::Services::{
        StartServiceW, SC_MANAGER_CONNECT, SERVICE_QUERY_STATUS, SERVICE_START,
    };
    let scm = open_scm(SC_MANAGER_CONNECT)?;
    let h = open_service(&scm, name, SERVICE_START | SERVICE_QUERY_STATUS)?
        .ok_or_else(|| "서비스가 없어요".to_string())?;
    // SAFETY: 인자 없이 시작해요.
    if unsafe { StartServiceW(h.0, 0, std::ptr::null()) } == 0 {
        // SAFETY: 바로 앞의 실패 번호를 읽어요.
        let code = unsafe { GetLastError() };
        if code != ERROR_SERVICE_ALREADY_RUNNING {
            return Err(format!("서비스를 시작하지 못했어요(윈도우 오류 {code})"));
        }
    }
    let until = Instant::now() + wait;
    loop {
        if current_state(&h)? == SERVICE_RUNNING {
            break;
        }
        if Instant::now() >= until {
            return Err("서비스가 시작되지 않았어요".to_string());
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    std::thread::sleep(Duration::from_secs(5));
    if current_state(&h)? != SERVICE_RUNNING {
        return Err("서비스가 곧 멈췄어요".to_string());
    }
    Ok(())
}

/// 평소 브라우저로 주소를 열어요(`explorer.exe "<주소>"`). 주소는 큰따옴표로 감싼 글을 그대로 넘겨요(`browser_arg`).
/// 프로세스가 떠지면 `Ok`예요(끝 코드는 안 봐요).
pub fn open_browser(url: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("explorer.exe")
        .raw_arg(crate::install::browser_arg(url))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(drop)
        .map_err(|e| format!("브라우저를 열지 못했어요({})", crate::log::io_kind(&e)))
}

/// 서비스를 지워요(멈춘 뒤에). 없거나 이미 지우는 중이면 `Ok`.
pub fn delete_service(name: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::ERROR_SERVICE_MARKED_FOR_DELETE;
    use windows_sys::Win32::Storage::FileSystem::DELETE;
    use windows_sys::Win32::System::Services::{DeleteService, SC_MANAGER_CONNECT};
    let scm = open_scm(SC_MANAGER_CONNECT)?;
    let Some(h) = open_service(&scm, name, DELETE)? else {
        return Ok(());
    };
    // SAFETY: `h`는 지울 수 있게 연 핸들이에요.
    if unsafe { DeleteService(h.0) } == 0 {
        // SAFETY: 바로 앞의 실패 번호를 읽어요.
        let code = unsafe { GetLastError() };
        if code != ERROR_SERVICE_MARKED_FOR_DELETE {
            return Err(format!("서비스를 지우지 못했어요(윈도우 오류 {code})"));
        }
    }
    Ok(())
}

/// 다시 시작할 때 지우게 맡겨요(`MoveFileExW(path, null, MOVEFILE_DELAY_UNTIL_REBOOT)`, 관리자만). 폴더는 비어
/// 있어야 해서, 안의 것부터 맡겨요.
pub fn delete_on_reboot(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_DELAY_UNTIL_REBOOT};
    let wpath: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    // SAFETY: `wpath`는 0으로 끝나고, 새 이름은 null(지우기)이에요.
    if unsafe {
        MoveFileExW(
            wpath.as_ptr(),
            std::ptr::null(),
            MOVEFILE_DELAY_UNTIL_REBOOT,
        )
    } == 0
    {
        return Err(win_err("다시 시작할 때 지우게 맡기지 못했어요"));
    }
    Ok(())
}
