//! 윈도우에서만 읽는 값의 자리(`WinProbe`). 진짜 읽기는 `win_real`(윈도우만)의 `WinReal`이고, 여기에는 리눅스
//! 진짜 exe의 `NoWin`, 시험의 `FakeWin`, 그리고 레지스트리 값·`cloudflared --version` 글을 읽는 순수 함수(모든 OS에서
//! 시험해요)가 있어요.

use std::path::PathBuf;
#[cfg(any(test, feature = "testkit"))]
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// 클라우드플레어가 만드는 연결 프로그램 서비스 이름.
pub const CLOUDFLARED_SERVICE: &str = "Cloudflared";
/// `cloudflared` 판을 다시 읽기까지(1시간). 서비스 상태는 부를 때마다 새로 읽어요.
pub const CLOUDFLARED_CACHE_MS: u64 = 3_600_000;

/// 윈도우 빌드 글: `CurrentBuild`(숫자 글) + `UBR` → `"26100.2605"`, `UBR`이 없으면 `"26100"`. 빌드가 숫자 글이
/// 아니면 `None`.
pub fn build_text(current_build: Option<&str>, ubr: Option<u32>) -> Option<String> {
    let build = current_build?.trim();
    if build.is_empty() || build.len() > 10 || !build.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(match ubr {
        Some(ubr) => format!("{build}.{ubr}"),
        None => build.to_string(),
    })
}

/// 시(0..=23)만 받아요.
pub fn hour_or_none(v: Option<u32>) -> Option<u8> {
    v.filter(|h| *h <= 23).map(|h| h as u8)
}

/// 스마트 앱 컨트롤 상태 값(`VerifiedAndReputablePolicyState`) → 글.
pub fn sac_text(state: Option<u32>) -> &'static str {
    match state {
        Some(0) => "off",
        Some(1) => "on",
        Some(2) => "eval",
        _ => "unknown",
    }
}

/// `cloudflared --version`의 첫 줄 `cloudflared version 2026.1.0 (built …)` → `"2026.1.0"`. 판 모양이
/// `^\d{4}\.\d{1,2}\.\d{1,3}$`가 아니면 `None`.
pub fn cloudflared_version(stdout: &str) -> Option<String> {
    let first = stdout.lines().next()?;
    let word = first
        .strip_prefix("cloudflared version ")?
        .split_whitespace()
        .next()?;
    let parts: Vec<&str> = word.split('.').collect();
    let digits = |s: &str, min: usize, max: usize| {
        (min..=max).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_digit())
    };
    (parts.len() == 3 && digits(parts[0], 4, 4) && digits(parts[1], 1, 2) && digits(parts[2], 1, 3))
        .then(|| word.to_string())
}

/// 서비스의 `ImagePath`에서 exe 경로만 꺼내요. 앞뒤 빈칸을 빼고 `"`로 시작하면 다음 `"`까지, 아니면 `.exe`(대소문자
/// 무시)로 끝나는 첫 자리까지예요. `ImagePath`의 나머지에는 터널 토큰이 있어서 어디에도 남기지 않고, 실패는 입력을
/// 담지 않는 고정 코드(`no_image_path`·`bad_image_path`)예요.
pub fn exe_from_image_path(image_path: Option<&str>) -> Result<PathBuf, &'static str> {
    let text = image_path.ok_or("no_image_path")?.trim();
    let exe = if let Some(rest) = text.strip_prefix('"') {
        let end = rest.find('"').ok_or("bad_image_path")?;
        &rest[..end]
    } else {
        let lower = text.to_ascii_lowercase();
        let end = lower.find(".exe").ok_or("bad_image_path")?;
        &text[..end + 4]
    };
    let exe = exe.trim();
    if exe.is_empty() || !exe.to_ascii_lowercase().ends_with(".exe") {
        return Err("bad_image_path");
    }
    Ok(PathBuf::from(exe))
}

/// 윈도우 상태 읽기(약속 4-8의 `windows`·`cloudflared`).
pub trait WinProbe: Send + Sync + 'static {
    /// 윈도우 빌드(예: `26200.1234`). 모르면 `None`.
    fn build(&self) -> Option<String>;
    /// 사용 시간(시작 시, 끝 시). 모르면 `None`.
    fn active_hours(&self) -> (Option<u8>, Option<u8>);
    /// 재시작을 기다리는지. 모르면 `None`.
    fn reboot_pending(&self) -> Option<bool>;
    /// 스마트 앱 컨트롤: `"off"`·`"on"`·`"eval"`·`"unknown"`.
    fn smart_app_control(&self) -> &'static str;
    /// `cloudflared`의 (판, `"running"`·`"stopped"`·`"missing"`).
    fn cloudflared(&self) -> (Option<String>, Option<&'static str>);
    /// 기억해 둔 `cloudflared` 판을 잊어요(업데이트 뒤 다음 읽기가 새로 읽게). 기본은 아무것도 안 해요.
    fn forget_cloudflared(&self) {}
}

/// 윈도우가 아닌 곳의 값: 모두 모름.
pub struct NoWin;

impl WinProbe for NoWin {
    fn build(&self) -> Option<String> {
        None
    }

    fn active_hours(&self) -> (Option<u8>, Option<u8>) {
        (None, None)
    }

    fn reboot_pending(&self) -> Option<bool> {
        None
    }

    fn smart_app_control(&self) -> &'static str {
        "unknown"
    }

    fn cloudflared(&self) -> (Option<String>, Option<&'static str>) {
        (None, None)
    }
}

/// 시험이 값을 정하는 가짜. 처음은 `NoWin`과 같아요(1B `NoOps::report()`의 `windows`와 같은 값).
#[cfg(any(test, feature = "testkit"))]
pub struct FakeWin {
    state: Mutex<FakeState>,
}

#[cfg(any(test, feature = "testkit"))]
struct FakeState {
    build: Option<String>,
    active_hours: (Option<u8>, Option<u8>),
    reboot_pending: Option<bool>,
    sac: &'static str,
    cloudflared: (Option<String>, Option<&'static str>),
}

#[cfg(any(test, feature = "testkit"))]
impl FakeWin {
    pub fn new() -> Arc<FakeWin> {
        Arc::new(FakeWin {
            state: Mutex::new(FakeState {
                build: None,
                active_hours: (None, None),
                reboot_pending: None,
                sac: "unknown",
                cloudflared: (None, None),
            }),
        })
    }

    pub fn set_build(&self, b: Option<&str>) {
        self.state().build = b.map(str::to_string);
    }

    pub fn set_active_hours(&self, s: Option<u8>, e: Option<u8>) {
        self.state().active_hours = (s, e);
    }

    pub fn set_reboot_pending(&self, b: Option<bool>) {
        self.state().reboot_pending = b;
    }

    pub fn set_sac(&self, s: &'static str) {
        self.state().sac = s;
    }

    pub fn set_cloudflared(&self, v: Option<&str>, s: Option<&'static str>) {
        self.state().cloudflared = (v.map(str::to_string), s);
    }

    fn state(&self) -> MutexGuard<'_, FakeState> {
        // 값을 바꾸는 동안 panic 할 일이 없어서, 잠금이 망가졌어도 값은 그대로 써요.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(any(test, feature = "testkit"))]
impl WinProbe for FakeWin {
    fn build(&self) -> Option<String> {
        self.state().build.clone()
    }

    fn active_hours(&self) -> (Option<u8>, Option<u8>) {
        self.state().active_hours
    }

    fn reboot_pending(&self) -> Option<bool> {
        self.state().reboot_pending
    }

    fn smart_app_control(&self) -> &'static str {
        self.state().sac
    }

    fn cloudflared(&self) -> (Option<String>, Option<&'static str>) {
        self.state().cloudflared.clone()
    }
}
