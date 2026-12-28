//! 진짜 윈도우 상태(`WinReal`, 윈도우만): 레지스트리(`HKLM`)와 서비스 상태를 읽어요. 무엇을 어떻게 읽을지의 글
//! 다루기는 `win`의 순수 함수가 해요(모든 OS에서 시험해요). 여기는 윈도우 API를 부르기만 해요.

use super::status::clean;
use super::win::{
    build_text, cloudflared_version, exe_from_image_path, hour_or_none, sac_text, WinProbe,
    CLOUDFLARED_CACHE_MS, CLOUDFLARED_SERVICE,
};
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    GetLastError, ERROR_FILE_NOT_FOUND, ERROR_SERVICE_DOES_NOT_EXIST, ERROR_SUCCESS,
};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
    KEY_WOW64_64KEY, REG_DWORD, REG_EXPAND_SZ, REG_MULTI_SZ, REG_SZ,
};
use windows_sys::Win32::System::Services::{
    CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatus, SC_HANDLE,
    SC_MANAGER_CONNECT, SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_STATUS,
};

/// 창 없이 띄우기(`CREATE_NO_WINDOW`).
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// `cloudflared --version`을 기다리는 가장 긴 때.
const VERSION_WAIT: Duration = Duration::from_secs(10);

const CURRENT_VERSION: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
const UX_SETTINGS: &str = r"SOFTWARE\Microsoft\WindowsUpdate\UX\Settings";
const REBOOT_REQUIRED: &str =
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired";
const REBOOT_PENDING: &str =
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending";
const CI_POLICY: &str = r"SYSTEM\CurrentControlSet\Control\CI\Policy";

/// 윈도우 API에 줄 UTF-16 글(끝에 0).
pub(crate) fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 놓으면 닫히는 레지스트리 열쇠.
struct Key(HKEY);

impl Drop for Key {
    fn drop(&mut self) {
        // SAFETY: `RegOpenKeyExW`가 연 열쇠를 한 번만 닫아요.
        unsafe {
            RegCloseKey(self.0);
        }
    }
}

/// 놓으면 닫히는 서비스 핸들.
pub(crate) struct ScHandle(pub(crate) SC_HANDLE);

impl Drop for ScHandle {
    fn drop(&mut self) {
        // SAFETY: `OpenSCManagerW`·`OpenServiceW`·`CreateServiceW`가 준 핸들을 한 번만 닫아요.
        unsafe {
            CloseServiceHandle(self.0);
        }
    }
}

/// `HKLM\<subkey>`를 읽기로 열어요(64비트 보기). 결과는 윈도우 오류 번호.
fn open_key(subkey: &str) -> Result<Key, u32> {
    let sub = wide(subkey);
    let mut key: HKEY = std::ptr::null_mut();
    // SAFETY: `sub`은 0으로 끝나고, `key`는 이 함수가 받을 자리예요.
    let rc = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            sub.as_ptr(),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut key,
        )
    };
    if rc == ERROR_SUCCESS {
        Ok(Key(key))
    } else {
        Err(rc)
    }
}

/// 값 하나를 (종류, 바이트)로 읽어요.
fn query_value(key: &Key, name: &str) -> Option<(u32, Vec<u8>)> {
    query_value_up_to(key, name, 64 * 1024)
}

/// 값 하나를 (종류, 바이트)로 읽어요. `max` 바이트보다 크면 `None`이에요.
fn query_value_up_to(key: &Key, name: &str, max: u32) -> Option<(u32, Vec<u8>)> {
    let name = wide(name);
    let mut kind = 0u32;
    let mut size = 0u32;
    // SAFETY: 크기만 물어요(데이터 자리는 null).
    let rc = unsafe {
        RegQueryValueExW(
            key.0,
            name.as_ptr(),
            std::ptr::null(),
            &mut kind,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if rc != ERROR_SUCCESS || size > max {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    // SAFETY: `data`는 `size` 바이트예요.
    let rc = unsafe {
        RegQueryValueExW(
            key.0,
            name.as_ptr(),
            std::ptr::null(),
            &mut kind,
            data.as_mut_ptr(),
            &mut size,
        )
    };
    if rc != ERROR_SUCCESS {
        return None;
    }
    data.truncate(size as usize);
    Some((kind, data))
}

/// `HKLM\<subkey>`의 글 값(`REG_SZ`·`REG_EXPAND_SZ`, 펼치지 않아요). 없거나 못 읽으면 `None`.
pub fn reg_string(subkey: &str, name: &str) -> Option<String> {
    let key = open_key(subkey).ok()?;
    let (kind, data) = query_value(&key, name)?;
    if kind != REG_SZ && kind != REG_EXPAND_SZ {
        return None;
    }
    let mut units: Vec<u16> = data
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    while units.last() == Some(&0) {
        units.pop();
    }
    String::from_utf16(&units).ok()
}

/// `HKLM\<subkey>`의 여러 글 값(`REG_MULTI_SZ`)을 바이트 그대로(UTF-16LE). 없거나 못 읽으면 `None`. 다시 시작할 때
/// 할 일 목록은 윈도우 업데이트가 밀려 있으면 커서 16MB까지 읽어요.
pub fn reg_multi_bytes(subkey: &str, name: &str) -> Option<Vec<u8>> {
    let key = open_key(subkey).ok()?;
    let (kind, data) = query_value_up_to(&key, name, 16 * 1024 * 1024)?;
    (kind == REG_MULTI_SZ).then_some(data)
}

/// `HKLM\<subkey>`의 DWORD 값. 없거나 못 읽으면 `None`.
pub fn reg_dword(subkey: &str, name: &str) -> Option<u32> {
    let key = open_key(subkey).ok()?;
    let (kind, data) = query_value(&key, name)?;
    if kind != REG_DWORD || data.len() != 4 {
        return None;
    }
    Some(u32::from_le_bytes([data[0], data[1], data[2], data[3]]))
}

/// `HKLM\<subkey>`가 있는지: 있음 `Some(true)`, 없음 `Some(false)`, 못 읽음 `None`.
pub fn reg_key_exists(subkey: &str) -> Option<bool> {
    match open_key(subkey) {
        Ok(_) => Some(true),
        Err(ERROR_FILE_NOT_FOUND) => Some(false),
        Err(_) => None,
    }
}

/// 서비스 상태: `"running"`·`"stopped"`(실행 중이 아닌 모든 상태)·`"missing"`. 못 물으면 `None`.
pub fn service_state(name: &str) -> Option<&'static str> {
    // SAFETY: 이 PC의 서비스 관리자에 연결만 해요.
    let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT) };
    if scm.is_null() {
        return None;
    }
    let scm = ScHandle(scm);
    let wname = wide(name);
    // SAFETY: `scm`은 열린 핸들, `wname`은 0으로 끝나요.
    let svc = unsafe { OpenServiceW(scm.0, wname.as_ptr(), SERVICE_QUERY_STATUS) };
    if svc.is_null() {
        // SAFETY: 바로 앞의 실패 번호를 읽어요.
        let err = unsafe { GetLastError() };
        return (err == ERROR_SERVICE_DOES_NOT_EXIST).then_some("missing");
    }
    let svc = ScHandle(svc);
    // SAFETY: 모두 0인 SERVICE_STATUS는 올바른 값이에요.
    let mut status: SERVICE_STATUS = unsafe { std::mem::zeroed() };
    // SAFETY: `svc`는 상태를 물을 수 있게 연 핸들이에요.
    if unsafe { QueryServiceStatus(svc.0, &mut status) } == 0 {
        return None;
    }
    Some(if status.dwCurrentState == SERVICE_RUNNING {
        "running"
    } else {
        "stopped"
    })
}

/// `<exe> --version`(창 없음, 10초 넘으면 죽임)을 읽어 판 글로. 못 읽으면 `None`.
pub fn read_cloudflared_version(exe: &Path) -> Option<String> {
    let mut child = Command::new(exe)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = (&mut stdout).take(64 * 1024).read_to_string(&mut text);
        text
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < VERSION_WAIT => {
                std::thread::sleep(Duration::from_millis(50))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let text = reader.join().ok()?;
    clean(&cloudflared_version(&text)?)
}

/// 진짜 윈도우 상태. `cloudflared` 판은 1시간 기억해요(서비스 상태는 부를 때마다 새로).
pub struct WinReal {
    cf_version: Mutex<Option<(Instant, Option<String>)>>,
}

impl WinReal {
    pub fn new() -> Arc<WinReal> {
        Arc::new(WinReal {
            cf_version: Mutex::new(None),
        })
    }

    fn cached_version(&self) -> Option<String> {
        let mut cache = self
            .cf_version
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some((at, v)) = cache.as_ref() {
            if at.elapsed() < Duration::from_millis(CLOUDFLARED_CACHE_MS) {
                return v.clone();
            }
        }
        let key = format!(r"SYSTEM\CurrentControlSet\Services\{CLOUDFLARED_SERVICE}");
        // `ImagePath`에는 토큰이 있어요: exe 경로만 꺼내고 글은 어디에도 남기지 않아요.
        let v = exe_from_image_path(reg_string(&key, "ImagePath").as_deref())
            .ok()
            .and_then(|exe| read_cloudflared_version(&exe));
        *cache = Some((Instant::now(), v.clone()));
        v
    }
}

impl WinProbe for WinReal {
    fn build(&self) -> Option<String> {
        build_text(
            reg_string(CURRENT_VERSION, "CurrentBuild").as_deref(),
            reg_dword(CURRENT_VERSION, "UBR"),
        )
    }

    fn active_hours(&self) -> (Option<u8>, Option<u8>) {
        (
            hour_or_none(reg_dword(UX_SETTINGS, "ActiveHoursStart")),
            hour_or_none(reg_dword(UX_SETTINGS, "ActiveHoursEnd")),
        )
    }

    fn reboot_pending(&self) -> Option<bool> {
        match (
            reg_key_exists(REBOOT_REQUIRED),
            reg_key_exists(REBOOT_PENDING),
        ) {
            (Some(true), _) | (_, Some(true)) => Some(true),
            (Some(false), Some(false)) => Some(false),
            _ => None,
        }
    }

    fn smart_app_control(&self) -> &'static str {
        sac_text(reg_dword(CI_POLICY, "VerifiedAndReputablePolicyState"))
    }

    fn cloudflared(&self) -> (Option<String>, Option<&'static str>) {
        let state = service_state(CLOUDFLARED_SERVICE);
        if state == Some("missing") {
            return (None, Some("missing"));
        }
        (self.cached_version(), state)
    }

    fn forget_cloudflared(&self) {
        *self
            .cf_version
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = None;
    }
}
