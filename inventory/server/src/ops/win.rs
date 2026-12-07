//! 윈도우에서만 읽는 값의 자리(`WinProbe`). 진짜 읽기(`WinReal`, 레지스트리)는 계획 3b예요. 이 계획은 리눅스
//! 진짜 exe의 `NoWin`과 시험의 `FakeWin`만 둬요.

#[cfg(any(test, feature = "testkit"))]
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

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
