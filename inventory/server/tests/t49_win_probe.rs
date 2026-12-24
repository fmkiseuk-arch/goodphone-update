//! 계획 3b Task 1: 윈도우 상태 읽기. 레지스트리 값·`cloudflared --version` 글을 읽는 순수 함수(모든 OS),
//! `WinProbe::forget_cloudflared`의 기본, 그리고 윈도우에서는 이 PC의 진짜 값(`WinReal`).

use goodphone_server::ops::win::{
    build_text, cloudflared_version, exe_from_image_path, hour_or_none, sac_text, FakeWin, WinProbe,
};
use std::path::PathBuf;

#[test]
fn build_text_rules() {
    assert_eq!(
        build_text(Some("26100"), Some(2605)).as_deref(),
        Some("26100.2605")
    );
    assert_eq!(build_text(Some("26100"), None).as_deref(), Some("26100"));
    assert_eq!(build_text(Some("abc"), Some(1)), None);
    assert_eq!(build_text(None, Some(1)), None);
    assert_eq!(build_text(Some(""), Some(1)), None);
}

#[test]
fn hours_and_sac() {
    assert_eq!(hour_or_none(Some(8)), Some(8));
    assert_eq!(hour_or_none(Some(0)), Some(0));
    assert_eq!(hour_or_none(Some(23)), Some(23));
    assert_eq!(hour_or_none(Some(24)), None);
    assert_eq!(hour_or_none(None), None);
    assert_eq!(sac_text(Some(0)), "off");
    assert_eq!(sac_text(Some(1)), "on");
    assert_eq!(sac_text(Some(2)), "eval");
    assert_eq!(sac_text(Some(7)), "unknown");
    assert_eq!(sac_text(None), "unknown");
}

#[test]
fn cloudflared_version_parse() {
    assert_eq!(
        cloudflared_version("cloudflared version 2026.1.0 (built 2026-01-08-1200 UTC)\n")
            .as_deref(),
        Some("2026.1.0")
    );
    assert_eq!(
        cloudflared_version("cloudflared version 2025.11.12\r\nmore\n").as_deref(),
        Some("2025.11.12")
    );
    assert_eq!(
        cloudflared_version("cloudflared version 2026.1.0-rc1"),
        None
    );
    assert_eq!(cloudflared_version("cloudflared version 26.1.0"), None);
    assert_eq!(cloudflared_version(""), None);
    assert_eq!(cloudflared_version("hello"), None);
    // 둘째 줄의 판은 보지 않아요.
    assert_eq!(
        cloudflared_version("hello\ncloudflared version 2026.1.0\n"),
        None
    );
}

#[test]
fn image_path_rules() {
    let got = exe_from_image_path(Some(
        "\"C:\\Program Files (x86)\\cloudflared\\cloudflared.exe\" tunnel run",
    ))
    .unwrap();
    assert_eq!(
        got.to_string_lossy(),
        "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe"
    );
    let got = exe_from_image_path(Some("C:\\cf\\cloudflared.exe tunnel run")).unwrap();
    assert_eq!(got.to_string_lossy(), "C:\\cf\\cloudflared.exe");
    // 앞뒤 빈칸과 대문자 .EXE
    let got = exe_from_image_path(Some("  C:\\cf\\CLOUDFLARED.EXE  ")).unwrap();
    assert_eq!(got, PathBuf::from("C:\\cf\\CLOUDFLARED.EXE"));
    assert_eq!(exe_from_image_path(None), Err("no_image_path"));
    assert_eq!(exe_from_image_path(Some("")), Err("bad_image_path"));
    assert_eq!(exe_from_image_path(Some("   ")), Err("bad_image_path"));
    assert_eq!(exe_from_image_path(Some("\"C:\\x")), Err("bad_image_path"));
    assert_eq!(
        exe_from_image_path(Some("\"\" tunnel")),
        Err("bad_image_path")
    );
}

#[test]
fn image_path_errors_hide_token() {
    for bad in [
        "\"C:\\x tunnel run --token FAKE-TOKEN-0001",
        "C:\\cf\\cloudflared tunnel run --token FAKE-TOKEN-0001",
        "--token FAKE-TOKEN-0001",
    ] {
        let got = exe_from_image_path(Some(bad));
        let err = got.clone().expect_err("bad image path");
        assert!(!err.contains("FAKE-TOKEN"));
        assert!(!format!("{got:?}").contains("FAKE-TOKEN"));
    }
    for good in [
        "\"C:\\Program Files (x86)\\cloudflared\\cloudflared.exe\" tunnel run --token FAKE-TOKEN-0001",
        "C:\\cf\\cloudflared.exe tunnel run --token FAKE-TOKEN-0001",
    ] {
        let got = exe_from_image_path(Some(good)).expect("good image path");
        assert!(!got.to_string_lossy().contains("FAKE-TOKEN"));
        assert!(got.to_string_lossy().ends_with("cloudflared.exe"));
    }
}

#[test]
fn default_forget_is_noop() {
    let fake = FakeWin::new();
    fake.set_cloudflared(Some("2026.1.0"), Some("running"));
    fake.forget_cloudflared();
    assert_eq!(
        fake.cloudflared(),
        (Some("2026.1.0".to_string()), Some("running"))
    );
}

#[cfg(windows)]
#[test]
fn real_probe_on_this_pc() {
    use goodphone_server::ops::win_real::{service_state, WinReal};
    let real = WinReal::new();
    let build = real.build().expect("windows build");
    let mut parts = build.split('.');
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit());
    assert!(digits(parts.next().unwrap()), "build {build}");
    if let Some(ubr) = parts.next() {
        assert!(digits(ubr), "build {build}");
    }
    assert!(parts.next().is_none(), "build {build}");
    assert!(real.reboot_pending().is_some());
    assert!(["off", "on", "eval", "unknown"].contains(&real.smart_app_control()));
    if service_state("Cloudflared") == Some("missing") {
        assert_eq!(real.cloudflared(), (None, Some("missing")));
    }
    assert_eq!(service_state("NoSuchServiceGp"), Some("missing"));
}
