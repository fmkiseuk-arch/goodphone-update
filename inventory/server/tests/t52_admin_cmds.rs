//! 계획 3b Task 4: `version`, 설치 화면 주소(`setup_url`), 지우기 계획(`uninstall_plan`), `setup-key`(연결 다시
//! 하기, 열쇠 글은 어디에도 찍지 않아요), `restore` 뒤 서비스 다시 켜기, 다른 OS의 `uninstall`.

use goodphone_server::install::{browser_arg, setup_url, uninstall_plan, Found, Step, CF_TASK};
use goodphone_server::launcher::SERVICE_NAME;
use goodphone_server::server_version;
use std::path::PathBuf;
use std::process::{Command, Stdio};

const EXE: &str = env!("CARGO_BIN_EXE_goodphone-server");

fn p() -> PathBuf {
    PathBuf::from(r"C:\Program Files\GoodphoneInventory")
}

fn d() -> PathBuf {
    PathBuf::from(r"C:\ProgramData\GoodphoneInventory")
}

fn kind(s: &Step) -> String {
    match s {
        Step::Say(_) => "Say".into(),
        Step::StopService { .. } => "StopService".into(),
        Step::DeleteService(_) => "DeleteService".into(),
        Step::RemoveDir(_) => "RemoveDir".into(),
        Step::Run { program, args, .. } => format!("Run({program} {})", args.join(" ")),
        other => format!("{other:?}"),
    }
}

fn says(steps: &[Step]) -> Vec<&str> {
    steps
        .iter()
        .filter_map(|s| match s {
            Step::Say(t) => Some(t.as_str()),
            _ => None,
        })
        .collect()
}

#[test]
fn version_command() {
    let out = Command::new(EXE)
        .arg("version")
        .stdin(Stdio::null())
        .output()
        .expect("version");
    assert_eq!(out.status.code(), Some(0));
    let text = String::from_utf8(out.stdout).expect("UTF-8");
    let want = format!("{}\n", server_version());
    let want_crlf = format!("{}\r\n", server_version());
    assert!(
        text == want || (cfg!(windows) && text == want_crlf),
        "{text:?}"
    );
}

#[test]
fn setup_url_rules() {
    assert_eq!(setup_url(None), "http://127.0.0.1:47181/");
    assert_eq!(setup_url(Some("k1")), "http://127.0.0.1:47181/?k.k1");
}

#[test]
fn browser_address_is_safe_for_explorer() {
    // 설치 전 점검 WINREAL-1 · OPSINSTALL-1: explorer.exe는 따옴표 밖의 `=`와 `,`를 칸 나눔표로 봐서, 메뉴 2의 주소를
    // 그냥 주면 설치 화면 대신 폴더 창을 열어요. 주소를 큰따옴표로 감싸고, 주소 안에서도 그 두 글자를 없애요.
    let key = "aZ09-_".repeat(7) + "b";
    assert_eq!(key.len(), 43, "진짜 열쇠와 같은 길이 · 같은 글자");
    for url in [setup_url(None), setup_url(Some(&key))] {
        assert_eq!(browser_arg(&url), format!("\"{url}\""));
        for bad in ['=', ',', '"', ' '] {
            assert!(!url.contains(bad), "{bad:?}: {url}");
        }
    }
    // 윈도우 쪽(여기서는 빌드되지 않아요)이 정말 그 글을 그대로(`raw_arg`) 주는지는 코드 글로 봐요. `arg`는 빈칸이
    // 있을 때만 따옴표를 붙여서 못 써요.
    let body = code_of("winsvc.rs", "pub fn open_browser");
    assert!(body.contains("\"explorer.exe\""), "{body}");
    assert!(
        body.contains(".raw_arg(crate::install::browser_arg(url))"),
        "{body}"
    );
    assert!(!body.contains(".arg("), "{body}");
    // 그래도 폴더 창이 뜨면 무엇을 할지 검은 창이 말해요(열쇠는 찍지 않아서 주소를 손으로 넣을 수 없어요).
    let body = code_of("install/run.rs", "pub fn rekey");
    assert!(body.contains("폴더 창이 떴으면"), "{body}");
}

/// `src/<file>`에서 `head`로 시작하는 함수의 글(줄 맨 앞의 `}`까지).
fn code_of(file: &str, head: &str) -> String {
    let path = format!("{}/src/{file}", env!("CARGO_MANIFEST_DIR"));
    let code = std::fs::read_to_string(&path).expect(&path);
    let from = code.find(head).expect(head);
    let len = code[from..].find("\n}").expect("함수의 끝");
    code[from..from + len].to_string()
}

#[test]
fn uninstall_plan_keeps_data() {
    let found = Found {
        service: true,
        service_running: true,
        ..Found::default()
    };
    let steps = uninstall_plan(&p(), &d(), false, false, &found);
    let delete = format!("Run(schtasks /Delete /TN {CF_TASK} /F)");
    assert_eq!(
        steps.iter().map(kind).collect::<Vec<_>>(),
        vec![
            "StopService".to_string(),
            "DeleteService".to_string(),
            delete.clone(),
            "RemoveDir".to_string(),
            "Say".to_string(),
        ]
    );
    assert_eq!(
        steps[0],
        Step::StopService {
            name: SERVICE_NAME.to_string(),
            wait_s: 60,
        }
    );
    assert_eq!(steps[1], Step::DeleteService(SERVICE_NAME.to_string()));
    assert!(matches!(&steps[2], Step::Run { must: false, .. }));
    assert_eq!(steps[3], Step::RemoveDir(p()));
    // 데이터 폴더는 남겨 둔다고 알리는 글에만 나와요.
    let dd = d().display().to_string();
    for s in &steps[..steps.len() - 1] {
        let text = format!("{s:?}");
        assert!(!text.contains(&dd.replace('\\', "\\\\")), "{text}");
    }
    let last = says(&steps).pop().expect("끝 글");
    assert!(last.contains(&dd) && last.contains("남겨"), "{last}");
    // 설치 전 점검 SECPRIV-1: 남은 폴더만 있으면 손님 주민번호·계좌를 열 수 있어요. 무엇이 들었는지와, 이 PC를 재고
    // 서버로 더 쓰지 않을 때 언제 지울지를 말해요(저절로 지우거나 지울지 묻지는 않아요).
    for want in [
        "주민번호·계좌",
        "여는 열쇠",
        "다시 설치할 거면 그대로",
        "손님 이름이 보이는지 확인한 뒤",
        "휴지통",
    ] {
        assert!(last.contains(want), "{want}: {last}");
    }

    let steps = uninstall_plan(&p(), &d(), true, false, &found);
    assert_eq!(steps[steps.len() - 2], Step::RemoveDir(d()));
    assert!(matches!(steps.last(), Some(Step::Say(_))));

    let steps = uninstall_plan(&p(), &d(), false, false, &Found::default());
    let kinds: Vec<String> = steps.iter().map(kind).collect();
    assert_eq!(
        kinds,
        vec![delete, "RemoveDir".to_string(), "Say".to_string()]
    );
}

#[test]
fn uninstall_can_remove_cloudflared() {
    let exe = PathBuf::from(r"C:\Program Files (x86)\cloudflared\cloudflared.exe");
    let found = Found {
        cloudflared_service: true,
        cloudflared_exe: Some(exe.clone()),
        ..Found::default()
    };
    let steps = uninstall_plan(&p(), &d(), false, true, &found);
    let del = steps
        .iter()
        .position(|s| kind(s).starts_with("Run(schtasks /Delete"))
        .expect("/Delete");
    assert_eq!(
        steps[del + 1],
        Step::Run {
            program: exe.display().to_string(),
            args: vec!["service".to_string(), "uninstall".to_string()],
            must: false,
        }
    );
    let steps = uninstall_plan(&p(), &d(), false, false, &found);
    assert!(!steps
        .iter()
        .any(|s| matches!(s, Step::Run { args, .. } if args.iter().any(|a| a == "uninstall"))));
    let steps = uninstall_plan(&p(), &d(), false, true, &Found::default());
    assert!(says(&steps).iter().any(|s| s.contains("찾지 못했어요")));
    assert!(!steps
        .iter()
        .any(|s| matches!(s, Step::Run { args, .. } if args.iter().any(|a| a == "uninstall"))));
}

/// `[A-Za-z0-9_-]`가 43자 넘게 이어진 곳이 있는지(열쇠 글의 꼴).
#[cfg(not(windows))]
fn has_key_shape(text: &str) -> bool {
    let mut run = 0;
    for c in text.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            run += 1;
            if run >= 43 {
                return true;
            }
        } else {
            run = 0;
        }
    }
    false
}

#[cfg(not(windows))]
#[test]
fn setup_key_never_printed() {
    use goodphone_server::clock::{Clock, SystemClock};
    let d = tempfile::tempdir().expect("임시");
    let before = SystemClock.pc_now_ms();
    let out = Command::new(EXE)
        .arg("setup-key")
        .arg("--data-dir")
        .arg(d.path())
        .stdin(Stdio::null())
        .output()
        .expect("setup-key");
    let after = SystemClock.pc_now_ms();
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert_eq!(out.status.code(), Some(0), "{stderr}");
    assert!(!stdout.trim().is_empty());
    assert!(!has_key_shape(&stdout), "표준 출력에 열쇠 꼴");
    assert!(!has_key_shape(&stderr), "표준 오류에 열쇠 꼴");
    let v: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(d.path().join("setup-key.json")).expect("setup-key.json"),
    )
    .expect("JSON");
    let hash = v["hash"].as_str().expect("hash");
    assert_eq!(hash.len(), 64);
    assert!(hash
        .bytes()
        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)));
    let at = v["expires_at"].as_i64().expect("expires_at");
    assert!(at >= before + 600_000 && at <= after + 600_000, "{at}");
    // 로그에도 없어요.
    if let Ok(list) = std::fs::read_dir(d.path().join("logs")) {
        for entry in list.flatten() {
            let text = std::fs::read_to_string(entry.path()).unwrap_or_default();
            assert!(!has_key_shape(&text));
        }
    }
    assert!(has_key_shape(&"a".repeat(43)), "검사 자체");
}

#[cfg(windows)]
#[test]
fn restore_without_service() {
    use goodphone_server::backup::full;
    use goodphone_server::ops;
    use goodphone_server::ops::win_real::service_state;
    use goodphone_server::testkit::{Opts, TestServer, T0};
    if service_state(SERVICE_NAME) != Some("missing") {
        eprintln!("건너뜀: 이 PC에 {SERVICE_NAME} 서비스가 있어요");
        return;
    }
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    let copy = tempfile::tempdir().expect("임시");
    copy_dir(&ts.state.cfg.backup_dir().join("local"), copy.path());
    let newd = tempfile::tempdir().expect("임시");
    let out = Command::new(EXE)
        .arg("restore")
        .arg(copy.path())
        .arg("--data-dir")
        .arg(newd.path())
        .stdin(Stdio::null())
        .output()
        .expect("restore");
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert_eq!(
        out.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(stdout.contains("맞춰 뒀어요"), "{stdout}");
}

#[cfg(windows)]
fn copy_dir(from: &std::path::Path, to: &std::path::Path) {
    std::fs::create_dir_all(to).expect("폴더");
    for entry in std::fs::read_dir(from).expect("읽기") {
        let entry = entry.expect("항목");
        let dest = to.join(entry.file_name());
        if entry.file_type().expect("종류").is_dir() {
            copy_dir(&entry.path(), &dest);
        } else {
            std::fs::copy(entry.path(), &dest).expect("복사");
        }
    }
}

#[cfg(not(windows))]
#[test]
fn uninstall_refuses_off_windows() {
    let out = Command::new(EXE)
        .arg("uninstall")
        .stdin(Stdio::null())
        .output()
        .expect("uninstall");
    assert_eq!(out.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&out.stderr).contains("윈도우에서만"));
}
