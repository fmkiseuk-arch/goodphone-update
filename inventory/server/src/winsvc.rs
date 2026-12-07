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
