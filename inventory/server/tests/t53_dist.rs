//! 계획 3b Task 5: zip에 들어가는 `설치.cmd`·`지우기.cmd`(영문자만, CRLF), 메뉴·물음의 글 읽기, 서명한 꾸러미
//! 만들기(`pack_cli`: 열쇠가 없거나 7MB를 넘으면 아무 파일도 남기지 않아요).

use goodphone_server::backup::gunzip;
use goodphone_server::install::run::{decode_output, install_flow, run_plan_with};
use goodphone_server::install::{
    folder_from_input, menu_choice, yes_choice, Account, Found, InstallOpts, MenuChoice, Step,
};
use goodphone_server::launcher::SERVICE_NAME;
use goodphone_server::testkit::update_keys;
use goodphone_server::update::{pack_cli, public_from_seed, verify_with, PACK_GZ_MAX};
use goodphone_server::{ids, server_version};
use std::fs;
use std::path::{Path, PathBuf};

const INSTALL_CMD: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/dist/설치.cmd");
const UNINSTALL_CMD: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/dist/지우기.cmd");
const ATTRS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/dist/.gitattributes");

/// 같은 씨앗에서 늘 같은 바이트(압축이 거의 안 되는 글).
fn lcg_bytes(n: usize, mut x: u64) -> Vec<u8> {
    (0..n)
        .map(|_| {
            x = x
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (x >> 33) as u8
        })
        .collect()
}

fn exe_file(dir: &Path, n: usize) -> PathBuf {
    let path = dir.join("goodphone-server.exe");
    fs::write(&path, lcg_bytes(n, 7)).expect("시험 exe");
    path
}

fn empty(dir: &Path) -> bool {
    fs::read_dir(dir).expect("읽기").next().is_none()
}

fn key_hex() -> String {
    ids::hex(&update_keys().0)
}

#[test]
fn cmd_files_ascii_crlf() {
    for (path, want) in [
        (INSTALL_CMD, "goodphone-server.exe\" install --from-cmd"),
        (UNINSTALL_CMD, "goodphone-server.exe\" uninstall --from-cmd"),
    ] {
        let bytes = fs::read(path).expect(".cmd");
        assert!(bytes.iter().all(|b| *b < 0x80), "{path}: 영문자만");
        for (i, b) in bytes.iter().enumerate() {
            if *b == b'\n' {
                assert!(
                    i > 0 && bytes[i - 1] == b'\r',
                    "{path}: {i}째 줄바꿈이 CRLF가 아니에요"
                );
            }
        }
        assert!(bytes.ends_with(b"\r\n"), "{path}");
        let text = String::from_utf8(bytes).expect("ASCII");
        assert!(text.contains(want), "{path}");
        assert!(text.starts_with("@echo off\r\n"), "{path}");
        assert!(text.contains("pause\r\n"), "{path}");
        let lower = text.to_ascii_lowercase();
        for bad in ["powershell", "curl", "bitsadmin", "http"] {
            assert!(!lower.contains(bad), "{path}: {bad}");
        }
    }
    let attrs = fs::read_to_string(ATTRS).expect(".gitattributes");
    assert!(attrs.lines().any(|l| l.trim() == "*.cmd -text"), "{attrs}");
}

#[test]
fn menu_choice_rules() {
    assert_eq!(menu_choice("1\r\n"), MenuChoice::Reinstall);
    assert_eq!(menu_choice(" 2 "), MenuChoice::Rekey);
    assert_eq!(menu_choice("3"), MenuChoice::Restore);
    for other in ["", "\r\n", "4", "지우기", "12", "1 2"] {
        assert_eq!(menu_choice(other), MenuChoice::Quit, "{other:?}");
    }
    for yes in ["y", "Y\r\n", "예", "네", " y "] {
        assert!(yes_choice(yes), "{yes:?}");
    }
    for no in ["", "n", "yes please", "아니요", "yy"] {
        assert!(!yes_choice(no), "{no:?}");
    }
    assert_eq!(
        folder_from_input("\"C:\\Users\\x\\Downloads\\재고 백업\"\r\n"),
        Some(PathBuf::from("C:\\Users\\x\\Downloads\\재고 백업"))
    );
    assert_eq!(folder_from_input("  D:\\b  "), Some(PathBuf::from("D:\\b")));
    assert_eq!(folder_from_input(""), None);
    assert_eq!(folder_from_input("\"\""), None);
    assert_eq!(folder_from_input("  \r\n"), None);
}

#[test]
fn pack_refuses_without_key() {
    let (_, pk) = update_keys();
    let tmp = tempfile::tempdir().expect("임시");
    let exe = exe_file(tmp.path(), 1000);
    let out = tmp.path().join("out");
    fs::create_dir_all(&out).unwrap();
    let err = pack_cli(&exe, server_version(), &out, None, pk).expect_err("열쇠 없음");
    assert!(err.contains("UPDATE_SIGNING_KEY"), "{err}");
    assert!(empty(&out));
    let err = pack_cli(&exe, server_version(), &out, Some("  "), pk).expect_err("빈 열쇠");
    assert!(err.contains("UPDATE_SIGNING_KEY"), "{err}");
    assert!(empty(&out));
    // 다른 짝의 공개 열쇠
    let other = public_from_seed(&[9u8; 32]);
    let err = pack_cli(&exe, server_version(), &out, Some(&key_hex()), &other).expect_err("짝");
    assert!(!err.contains(&key_hex()), "열쇠 글이 오류에 있어요");
    assert!(empty(&out));
    // 공개 열쇠가 0
    let err =
        pack_cli(&exe, server_version(), &out, Some(&key_hex()), &[0u8; 32]).expect_err("0 열쇠");
    assert!(err.contains("아직 0"), "{err}");
    assert!(empty(&out));
    // 없던 폴더는 만들었다가 지워요.
    let out2 = tmp.path().join("new-out");
    let err = pack_cli(&exe, server_version(), &out2, None, pk).expect_err("열쇠 없음");
    assert!(err.contains("UPDATE_SIGNING_KEY"), "{err}");
    assert!(!out2.exists(), "만든 폴더가 남았어요");
}

#[test]
fn pack_makes_out_dir() {
    let (_, pk) = update_keys();
    let tmp = tempfile::tempdir().expect("임시");
    let exe = exe_file(tmp.path(), 1000);
    let out3 = tmp.path().join("a").join("out3");
    let got = pack_cli(&exe, server_version(), &out3, Some(&key_hex()), pk).expect("꾸러미");
    let v = server_version();
    assert_eq!(
        got.exe_gz,
        out3.join(format!("goodphone-server-{v}.exe.gz"))
    );
    assert_eq!(
        got.manifest,
        out3.join(format!("goodphone-server-{v}.json"))
    );
    assert!(got.exe_gz.is_file() && got.manifest.is_file());
    assert_eq!(fs::read_dir(&out3).unwrap().count(), 2);
}

#[test]
fn pack_size_limit() {
    let (_, pk) = update_keys();
    let tmp = tempfile::tempdir().expect("임시");
    let exe = exe_file(tmp.path(), 7_500_000);
    let out = tmp.path().join("out");
    fs::create_dir_all(&out).unwrap();
    let err = pack_cli(&exe, server_version(), &out, Some(&key_hex()), pk).expect_err("7MB");
    assert!(err.contains("7MB"), "{err}");
    assert!(empty(&out));
    assert_eq!(PACK_GZ_MAX, 7_340_032);
}

#[test]
fn pack_good() {
    let (_, pk) = update_keys();
    let tmp = tempfile::tempdir().expect("임시");
    let exe = exe_file(tmp.path(), 1000);
    let out = tmp.path().join("out");
    let got = pack_cli(&exe, server_version(), &out, Some(&key_hex()), pk).expect("꾸러미");
    let m: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&got.manifest).unwrap()).expect("JSON");
    let um = verify_with(pk, &m, "0.0.0").expect("서명 확인");
    let gz = fs::read(&got.exe_gz).unwrap();
    assert_eq!(um.size, gz.len() as u64);
    assert_eq!(m["version"], serde_json::json!(server_version()));
    assert_eq!(gunzip(&gz, 1 << 20).expect("풀기"), lcg_bytes(1000, 7));
    let out9 = tmp.path().join("out9");
    let err = pack_cli(&exe, "9.9.9", &out9, Some(&key_hex()), pk).expect_err("판");
    assert_eq!(err, "판이 달라요");
    assert!(!out9.exists());
}

#[cfg(not(windows))]
#[test]
fn from_cmd_off_windows() {
    for cmd in ["install", "uninstall"] {
        let out = std::process::Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
            .args([cmd, "--from-cmd"])
            .stdin(std::process::Stdio::null())
            .output()
            .expect(cmd);
        assert_eq!(out.status.code(), Some(2), "{cmd}");
    }
}

/// `steps`를 `exec`로 실행해 (부른 단계들, 콘솔 글, 결과).
fn run_steps(
    steps: &[Step],
    mut exec: impl FnMut(&Step) -> Result<Option<String>, String>,
) -> (Vec<Step>, String, Result<(), String>) {
    let mut seen = Vec::new();
    let mut out = Vec::new();
    let r = run_plan_with(steps, &mut out, &mut |s: &Step| {
        seen.push(s.clone());
        exec(s)
    });
    (seen, String::from_utf8(out).expect("UTF-8"), r)
}

#[test]
fn run_plan_failure_restarts_service() {
    // 마지막 검토 I3: 메뉴 1(다시 설치)이 서비스를 멈춘 뒤 꼭 해야 하는 단계가 실패하면 서버를 다시 켜 봐요.
    let stop = Step::StopService {
        name: SERVICE_NAME.to_string(),
        wait_s: 60,
    };
    let start = Step::StartService {
        name: SERVICE_NAME.to_string(),
        wait_s: 60,
    };
    let icacls = Step::Run {
        program: "icacls".to_string(),
        args: vec!["P".to_string()],
        must: true,
    };
    let steps = vec![
        stop.clone(),
        Step::MkDir(PathBuf::from("P")),
        icacls.clone(),
        Step::Say("다 됐어요.".to_string()),
        start.clone(),
    ];
    let fail_icacls = |s: &Step| match s {
        Step::Run { .. } => Err("끝 코드 5".to_string()),
        _ => Ok(None),
    };
    let (seen, text, r) = run_steps(&steps, fail_icacls);
    assert!(r.is_err());
    assert_eq!(
        seen,
        [
            stop.clone(),
            Step::MkDir(PathBuf::from("P")),
            icacls.clone(),
            start.clone()
        ]
    );
    assert!(text.contains("안 됐어요"), "{text}");
    assert!(text.contains("서버는 다시 켰어요"), "{text}");
    assert!(!text.contains("다 됐어요"), "{text}");
    // 다시 켜기도 안 되면 그렇다고 말해요.
    let (seen, text, r) = run_steps(&steps, |s: &Step| match s {
        Step::Run { .. } => Err("끝 코드 5".to_string()),
        Step::StartService { .. } => Err("서비스가 시작되지 않았어요".to_string()),
        _ => Ok(None),
    });
    assert!(r.is_err());
    assert_eq!(seen.last(), Some(&start));
    assert!(text.contains("다시 켜지 못했어요"), "{text}");
    assert!(!text.contains("서버는 다시 켰어요"), "{text}");
    // 멈추기 전에 실패하면 다시 켤 일이 없어요.
    let (seen, _, r) = run_steps(&[icacls.clone(), stop.clone(), start.clone()], fail_icacls);
    assert!(r.is_err());
    assert_eq!(seen, [icacls.clone()]);
    // 지우기 계획에서 서비스를 지운 뒤의 실패는 다시 켜지 않아요.
    let (seen, text, r) = run_steps(
        &[
            stop.clone(),
            Step::DeleteService(SERVICE_NAME.to_string()),
            Step::RemoveDir(PathBuf::from("P")),
        ],
        |s: &Step| match s {
            Step::RemoveDir(_) => Err("access_denied".to_string()),
            _ => Ok(None),
        },
    );
    assert!(r.is_err());
    assert!(!seen.contains(&start), "{seen:?}");
    assert!(!text.contains("다시 켰어요"), "{text}");
}

/// `설치.cmd`의 몸을 리눅스에서: `input`을 읽고 계획은 `exec`로 실행해 (콘솔 글, 결과).
fn flow(
    data_dir: &Path,
    found: &Found,
    input: &str,
    mut exec: impl FnMut(&Step) -> Result<Option<String>, String>,
) -> (String, Result<(), String>) {
    let opts = InstallOpts {
        source_exe: PathBuf::from(r"C:\Users\shop\Downloads\zip\goodphone-server.exe"),
        version: server_version().to_string(),
        program_dir: PathBuf::from(r"C:\Program Files\GoodphoneInventory"),
        data_dir: data_dir.to_path_buf(),
        account: Account::Virtual,
        open_setup: true,
        cf_token: None,
    };
    let mut out = Vec::new();
    let r = install_flow(
        opts,
        found,
        &mut input.as_bytes(),
        &mut out,
        &mut |steps: &[Step], out: &mut dyn std::io::Write| run_plan_with(steps, out, &mut exec),
    );
    (String::from_utf8(out).expect("UTF-8"), r)
}

#[test]
fn menu3_prompt_copy_path() {
    // 마지막 검토 I4: 관리자 창에는 탐색기에서 끌어다 놓을 수 없어요. 경로로 복사 → Ctrl+V로 알려요.
    let tmp = tempfile::tempdir().expect("임시");
    let found = Found {
        service: true,
        current: Some(server_version().to_string()),
        ..Found::default()
    };
    let (text, r) = flow(tmp.path(), &found, "3\r\n\r\n", |_| Ok(None));
    assert_eq!(r, Ok(()));
    assert!(text.contains("경로로 복사"), "{text}");
    assert!(text.contains("Ctrl+V"), "{text}");
    assert!(!text.contains("끌어다 놓"), "{text}");
}

/// "액세스가 거부되었습니다." 의 CP949 바이트(한국어 윈도우의 도구가 표준 오류에 쓰는 꼴). UTF-8로는 틀린 바이트예요.
const CP949_DENIED: [u8; 24] = [
    190, 215, 188, 188, 189, 186, 176, 161, 32, 176, 197, 186, 206, 181, 199, 190, 250, 189, 192,
    180, 207, 180, 217, 46,
];

#[test]
fn stderr_decode_utf8_first() {
    assert!(
        String::from_utf8(CP949_DENIED.to_vec()).is_err(),
        "시험 바이트는 UTF-8이 아니어야 해요"
    );
    let oem = |_: &[u8]| Some("액세스가 거부되었습니다.".to_string());
    // 맞는 UTF-8이면 OEM 풀기를 부르지 않아요.
    assert_eq!(
        decode_output("거부됨".as_bytes(), &|_: &[u8]| Some("틀림".to_string())),
        "거부됨"
    );
    // UTF-8이 아니면 OEM 코드 페이지로 풀어요.
    assert!(
        decode_output(&CP949_DENIED, &oem).contains("거부"),
        "OEM으로 풀지 않았어요"
    );
    // OEM으로도 못 풀면 �로 바꿔 보여요(빈 글이 아니에요).
    let lossy = decode_output(&CP949_DENIED, &|_: &[u8]| None);
    assert!(lossy.contains('\u{FFFD}'), "{lossy}");
}

/// [Windows CI] 진짜 `run_quiet`가 CP949 표준 오류를 풀어요. OEM 코드 페이지가 949일 때만 글자를 맞춰 볼 수 있어요.
/// 437(영문 윈도우, CI)에서는 모든 바이트가 글자라서 �가 없어야 해요(OEM 풀기를 탔다는 증거). 다른 코드 페이지는 건너뛰어요.
#[cfg(windows)]
#[test]
fn run_quiet_decodes_oem() {
    use goodphone_server::install::run::{oem_code_page, run_quiet};
    use std::time::Duration;
    let tmp = tempfile::tempdir().expect("임시 폴더");
    let file = tmp.path().join("denied.txt");
    fs::write(&file, CP949_DENIED).expect("쓰기");
    let path = file.to_str().expect("경로");
    if path.contains(' ') {
        eprintln!("run_quiet_decodes_oem: 임시 경로에 빈칸이 있어 건너뛰어요({path})");
        return;
    }
    let cmd = PathBuf::from(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into()));
    let err = run_quiet(
        &cmd,
        &["/d", "/c", "type", path, "1>&2", "&", "exit", "5"],
        true,
        Duration::from_secs(60),
    )
    .expect_err("끝 코드 5여야 해요");
    assert!(err.starts_with("끝 코드 5"), "{err}");
    match oem_code_page() {
        949 => assert!(err.contains("거부"), "{err}"),
        437 => assert!(!err.contains('\u{FFFD}'), "OEM 풀기를 안 탔어요: {err}"),
        cp => eprintln!("run_quiet_decodes_oem: OEM 코드 페이지가 {cp}라서 글자 맞춤은 건너뛰어요"),
    }
}

fn last_line(text: &str) -> &str {
    text.lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("")
}

#[test]
fn install_skipped_cloudflared_last_line() {
    // 마지막 검토 M11: 연결 프로그램을 건너뛰었으면 '다 됐어요'로 끝내지 않고, 터널이 아직이라 안내서 3절 →
    // 설치.cmd 메뉴 1로 가라고 해요. 안내서의 절은 '3단계'가 아니라 '3절'이에요.
    let tmp = tempfile::tempdir().expect("임시");
    let installed = Found {
        cloudflared_installed: Some(PathBuf::from(
            r"C:\Program Files (x86)\cloudflared\cloudflared.exe",
        )),
        ..Found::default()
    };
    let paste = format!(
        "cloudflared.exe service install FAKE-TUNNEL-TOKEN-{}\r\n",
        "a".repeat(40)
    );
    let fail_cf = |s: &Step| match s {
        Step::CloudflaredInstall { .. } => Err("끝 코드 1".to_string()),
        _ => Ok(None),
    };
    let skipped: [(
        &str,
        &Found,
        &str,
        &dyn Fn(&Step) -> Result<Option<String>, String>,
    ); 3] = [
        ("명령을 안 줌", &Found::default(), "\r\n", &|_| {
            Ok(None)
        }),
        ("설치 파일이 없음", &Found::default(), &paste, &|_| Ok(None)),
        ("등록이 실패함", &installed, &paste, &fail_cf),
    ];
    for (why, found, input, exec) in skipped {
        let (text, r) = flow(tmp.path(), found, input, exec);
        assert_eq!(r, Ok(()), "{why}: {text}");
        let last = last_line(&text);
        assert!(!last.contains("다 됐어요"), "{why}: {last}");
        assert!(
            last.contains("3절") && last.contains("메뉴 1"),
            "{why}: {last}"
        );
        assert!(!text.contains("3단계"), "{why}: {text}");
    }
    // 연결 프로그램이 있거나 등록이 됐으면 그대로 '다 됐어요'예요.
    let has_cf = Found {
        cloudflared_service: true,
        ..Found::default()
    };
    for (why, found, input) in [
        ("등록함", &installed, paste.as_str()),
        ("이미 있음", &has_cf, ""),
    ] {
        let (text, r) = flow(tmp.path(), found, input, |_| Ok(None));
        assert_eq!(r, Ok(()), "{why}: {text}");
        assert!(last_line(&text).contains("다 됐어요"), "{why}: {text}");
    }
}
