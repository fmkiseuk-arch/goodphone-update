//! 계획 3b Task 5: zip에 들어가는 `설치.cmd`·`지우기.cmd`(영문자만, CRLF), 메뉴·물음의 글 읽기, 서명한 꾸러미
//! 만들기(`pack_cli`: 열쇠가 없거나 7MB를 넘으면 아무 파일도 남기지 않아요).

use goodphone_server::backup::{full, gunzip};
use goodphone_server::config::ServerConfig;
use goodphone_server::install::run::{decode_output, install_flow, run_plan_with, say_restarted};
use goodphone_server::install::{
    folder_from_input, menu_choice, plan, yes_choice, Account, Found, InstallOpts, MenuChoice,
    Step, DONE_LINE,
};
use goodphone_server::launcher::SERVICE_NAME;
use goodphone_server::restore;
use goodphone_server::testkit::{update_keys, Opts, TestServer};
use goodphone_server::update::{pack_cli, public_from_seed, verify_with, PACK_GZ_MAX};
use goodphone_server::{ids, ops, server_version};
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

#[test]
fn run_plan_hello_failure_says_the_truth() {
    // 점검 OPS-2: 이 계획이 서비스를 이미 다시 켰는데 서버가 답하지 않으면 '서버는 다시 켰어요'라고 하지 않아요
    // (켜진 서비스를 또 켜면 그냥 성공이라, 답하지 않는 서버를 켰다고 말하게 돼요).
    let stop = Step::StopService {
        name: SERVICE_NAME.to_string(),
        wait_s: 60,
    };
    let start = Step::StartService {
        name: SERVICE_NAME.to_string(),
        wait_s: 60,
    };
    let hello = Step::WaitHello {
        listen: "127.0.0.1:47180".parse().expect("주소"),
        wait_s: 60,
    };
    let copy = Step::CopyFile {
        from: PathBuf::from("A"),
        to: PathBuf::from("B"),
    };
    let write = Step::WriteCurrent {
        program_dir: PathBuf::from("P"),
        version: "0.1.1".to_string(),
    };
    let no_hello = |s: &Step| match s {
        Step::WaitHello { .. } => Err("서버가 답하지 않아요".to_string()),
        _ => Ok(None),
    };
    let steps = vec![
        stop.clone(),
        copy.clone(),
        write.clone(),
        start.clone(),
        hello.clone(),
        Step::Say(DONE_LINE.to_string()),
    ];
    let (seen, text, r) = run_steps(&steps, no_hello);
    let err = r.expect_err("서버 답이 없어요");
    assert!(err.contains("서버가 답하지 않아요"), "{err}");
    assert!(text.contains("안 됐어요"), "{text}");
    assert!(!text.contains("서버는 다시 켰어요"), "{text}");
    assert!(!text.contains(DONE_LINE), "{text}");
    assert!(
        text.contains("서비스는 켰지만 서버가 답하지 않아요"),
        "{text}"
    );
    assert!(text.contains("개발자"), "{text}");
    assert_eq!(seen.iter().filter(|s| **s == start).count(), 1, "{seen:?}");
    assert!(
        !text.contains("pre-install"),
        "사본이 없으면 사본 이야기를 하지 않아요: {text}"
    );

    // 판을 올리는 계획이 자료 사본을 남겼으면, 그 사본이 어디 있는지도 말해요.
    let tmp = tempfile::tempdir().expect("임시");
    let old = Found {
        service: true,
        current: Some("0.0.1".to_string()),
        ..Found::default()
    };
    let opts = InstallOpts {
        source_exe: PathBuf::from(r"C:\Users\shop\Downloads\zip\goodphone-server.exe"),
        version: server_version().to_string(),
        program_dir: PathBuf::from(r"C:\Program Files\GoodphoneInventory"),
        data_dir: tmp.path().to_path_buf(),
        account: Account::Virtual,
        open_setup: true,
        cf_token: None,
    };
    let planned = plan(&opts, &old).expect("계획");
    let keep = planned
        .iter()
        .find(|s| format!("{s:?}").starts_with("KeepDb"))
        .expect("자료 사본 단계")
        .clone();
    let steps = vec![stop, keep.clone(), write, start.clone(), hello];
    let (seen, text, r) = run_steps(&steps, no_hello);
    assert!(r.is_err());
    assert!(seen.contains(&keep), "{seen:?}");
    assert!(!text.contains("서버는 다시 켰어요"), "{text}");
    assert!(text.contains(r"db\pre-install-"), "{text}");
    assert_eq!(seen.iter().filter(|s| **s == start).count(), 1, "{seen:?}");
    // 사본 단계가 '자료가 아직 없어요'(Some)로 끝났으면 사본 이야기를 하지 않아요.
    let (_, text, r) = run_steps(&steps, |s: &Step| match s {
        Step::WaitHello { .. } => Err("서버가 답하지 않아요".to_string()),
        s if *s == keep => Ok(Some("자료가 아직 없어요".to_string())),
        _ => Ok(None),
    });
    assert!(r.is_err());
    assert!(!text.contains("pre-install"), "{text}");
}

#[test]
fn run_plan_failure_after_new_version_checks_hello() {
    // 점검 MFLOWOPS-3: 새 판을 가리킨 뒤(`WriteCurrent`) 꼭 해야 하는 다른 단계가 실패해 서비스를 다시 켰으면, 켜진
    // 새 판이 답하는지도 봐요. 답하지 않으면 '서버는 다시 켰어요'라고 하지 않아요.
    let stop = Step::StopService {
        name: SERVICE_NAME.to_string(),
        wait_s: 60,
    };
    let start = Step::StartService {
        name: SERVICE_NAME.to_string(),
        wait_s: 60,
    };
    let hello = Step::WaitHello {
        listen: "127.0.0.1:47180".parse().expect("주소"),
        wait_s: 60,
    };
    let write = Step::WriteCurrent {
        program_dir: PathBuf::from("P"),
        version: "0.1.1".to_string(),
    };
    let icacls = Step::Run {
        program: "icacls".to_string(),
        args: vec!["P".to_string()],
        must: true,
    };
    let tmp = tempfile::tempdir().expect("임시");
    let old = Found {
        service: true,
        current: Some("0.0.1".to_string()),
        ..Found::default()
    };
    let opts = InstallOpts {
        source_exe: PathBuf::from(r"C:\Users\shop\Downloads\zip\goodphone-server.exe"),
        version: server_version().to_string(),
        program_dir: PathBuf::from(r"C:\Program Files\GoodphoneInventory"),
        data_dir: tmp.path().to_path_buf(),
        account: Account::Virtual,
        open_setup: true,
        cf_token: None,
    };
    let keep = plan(&opts, &old)
        .expect("계획")
        .into_iter()
        .find(|s| format!("{s:?}").starts_with("KeepDb"))
        .expect("자료 사본 단계");
    let steps = vec![
        stop,
        keep,
        write,
        icacls,
        start.clone(),
        hello.clone(),
        Step::Say(DONE_LINE.to_string()),
    ];
    let (seen, text, r) = run_steps(&steps, |s: &Step| match s {
        Step::Run { .. } => Err("끝 코드 5".to_string()),
        Step::WaitHello { .. } => Err("서버가 답하지 않아요".to_string()),
        _ => Ok(None),
    });
    let err = r.expect_err("icacls 실패");
    assert!(err.contains("끝 코드 5"), "돌려주는 실패는 그대로: {err}");
    assert!(!text.contains("서버는 다시 켰어요"), "{text}");
    assert!(
        text.contains("서비스는 켰지만 서버가 답하지 않아요"),
        "{text}"
    );
    assert!(text.contains(r"db\pre-install-"), "{text}");
    assert!(!text.contains(DONE_LINE), "{text}");
    assert_eq!(seen.iter().filter(|s| **s == start).count(), 1, "{seen:?}");
    assert_eq!(seen.last(), Some(&hello), "{seen:?}");
    // 답하면 그대로 '서버는 다시 켰어요'예요.
    let (seen, text, r) = run_steps(&steps, |s: &Step| match s {
        Step::Run { .. } => Err("끝 코드 5".to_string()),
        _ => Ok(None),
    });
    assert!(r.is_err());
    assert!(text.contains("서버는 다시 켰어요"), "{text}");
    assert!(!text.contains("답하지 않아요"), "{text}");
    assert_eq!(seen.last(), Some(&hello), "{seen:?}");
}

/// `설치.cmd`의 몸을 리눅스에서: `input`을 읽고 계획은 `exec`로 실행해 (콘솔 글, 결과).
fn flow(
    data_dir: &Path,
    found: &Found,
    input: &str,
    exec: impl FnMut(&Step) -> Result<Option<String>, String>,
) -> (String, Result<(), String>) {
    flow_from(data_dir, found, &mut input.as_bytes(), exec)
}

/// `flow`와 같아요. 입력을 아무 `BufRead`로나 받아요.
fn flow_from(
    data_dir: &Path,
    found: &Found,
    input: &mut dyn std::io::BufRead,
    exec: impl FnMut(&Step) -> Result<Option<String>, String>,
) -> (String, Result<(), String>) {
    let mut out = Vec::new();
    let r = flow_with(data_dir, found, input, &mut out, exec);
    (String::from_utf8(out).expect("UTF-8"), r)
}

/// `flow_from`의 몸: 콘솔 글을 아무 `Write`로나 받아요.
fn flow_with(
    data_dir: &Path,
    found: &Found,
    input: &mut dyn std::io::BufRead,
    out: &mut dyn std::io::Write,
    mut exec: impl FnMut(&Step) -> Result<Option<String>, String>,
) -> Result<(), String> {
    let opts = InstallOpts {
        source_exe: PathBuf::from(r"C:\Users\shop\Downloads\zip\goodphone-server.exe"),
        version: server_version().to_string(),
        program_dir: PathBuf::from(r"C:\Program Files\GoodphoneInventory"),
        data_dir: data_dir.to_path_buf(),
        account: Account::Virtual,
        open_setup: true,
        cf_token: None,
    };
    install_flow(
        opts,
        found,
        input,
        out,
        &mut |steps: &[Step], out: &mut dyn std::io::Write| run_plan_with(steps, out, &mut exec),
    )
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
    // 점검 OPS-4: 전체(db-…)만이 아니라 바뀐 줄(delta-…)·사진(photos-…) 폴더도 같이 받으라고 해요.
    for need in ["db-…", "delta-…", "photos-…", "한 폴더"] {
        assert!(text.contains(need), "{need}: {text}");
    }
}

#[test]
fn menu3_asks_before_replacing() {
    // 점검 OPS-1: 자료가 이미 있는 PC에서 메뉴 3은 바꾸기 전에 물어요. y가 아니면 맞춘 것을 지워 아무것도 남기지
    // 않아요(점검 A5-setup-3: 어느 백업인지 먼저 말하려고 묻기 전에 맞춰요).
    let old = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let full = old
        .run(full::run_full(&old.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    let folder = old.state.cfg.backup_dir().join("local");
    let live = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let data = live.state.cfg.data_dir.clone();
    assert!(
        live.state.cfg.db_path().is_file(),
        "지금 자료가 있어야 해요"
    );
    // 설치를 마친 PC예요(설치 화면 [되살리기 시작]이 묻는 것과 같은 기준. 점검 MFLOWOPS-7).
    ops::mark_setup_done(&live.state.cfg, 1).expect("설치 끝");
    let pending = data.join("restore").join("pending.json");
    let found = Found {
        service: true,
        current: Some(server_version().to_string()),
        ..Found::default()
    };
    let kept = r"예전 자료는 데이터 폴더의 db\before-restore-… 폴더에 그대로 있어요";
    let input = format!("3\r\n{}\r\n", folder.display());
    // 4차 점검 B5-setup-1: 엔터만 친 줄(맞추는 동안 미리 누른 엔터)과 y · n이 아닌 줄(한글로 쳐진 'ㅛ')은 답으로 보지
    // 않고 다시 물어요. n이거나 입력이 끝나면 그만둬요.
    let again = "y나 n을 치고 엔터를 눌러요";
    for (no, asked_again) in [
        ("n\r\n", 0),
        ("\r\nn\r\n", 1),
        ("\r\n\r\n\r\n", 3),
        ("ㅛ\r\n아니요\r\n", 1),
        ("", 0),
    ] {
        let (text, r) = flow(&data, &found, &format!("{input}{no}"), |_| Ok(None));
        assert_eq!(r, Ok(()), "{no:?}: {text}");
        assert_eq!(text.matches(again).count(), asked_again, "{no:?}: {text}");
        assert!(text.contains("그만두려면 n"), "{no:?}: {text}");
        assert!(text.contains("다시 로그인"), "{no:?}: {text}");
        let (told, ask) = (text.find("되살릴 준비가 됐어요"), text.find("바꿀까요"));
        assert!(
            told.is_some() && ask.is_some() && told < ask,
            "{no:?}: {text}"
        );
        assert!(
            text.contains("그만뒀어요. 바뀐 것은 없어요."),
            "{no:?}: {text}"
        );
        assert!(!text.contains("맞춰 뒀어요"), "{no:?}: {text}");
        assert!(!pending.exists(), "{no:?}: 맞춰 두면 안 돼요");
        assert!(empty(&data.join("restore")), "{no:?}: 맞춘 것을 지워요");
    }
    // 엔터만 두 번 친 뒤 y면 바꿔요.
    let (text, r) = flow(&data, &found, &format!("{input}\r\n\r\ny\r\n"), |_| {
        Ok(None)
    });
    assert_eq!(r, Ok(()), "{text}");
    assert_eq!(text.matches(again).count(), 2, "{text}");
    assert!(!text.contains("그만뒀어요"), "{text}");
    assert!(text.contains("바꿀까요"), "{text}");
    assert!(text.contains("되살릴 준비가 됐어요"), "{text}");
    assert!(text.contains(&full.backup_id), "{text}");
    assert!(text.contains(kept), "{text}");
    assert!(pending.is_file(), "y면 맞춰 둬요");
    // 자료가 없는 PC(여벌 PC)에서는 묻지 않고, 예전 자료 이야기도 하지 않아요.
    let fresh = tempfile::tempdir().expect("임시");
    let (text, r) = flow(fresh.path(), &found, &input, |_| Ok(None));
    assert_eq!(r, Ok(()), "{text}");
    assert!(!text.contains("바꿀까요"), "{text}");
    assert!(!text.contains("before-restore"), "{text}");
    assert!(text.contains("되살릴 준비가 됐어요"), "{text}");
    assert!(fresh.path().join("restore").join("pending.json").is_file());
    // 점검 MFLOWOPS-7: 설치.cmd를 한 번 끝까지 돌린 여벌 PC는 서비스가 만든 빈 DB 파일만 있고 설치를 마치지 않았어요.
    // 설치 화면처럼 묻지 않고, 예전 자료 이야기도 하지 않아요.
    let spare = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    assert!(spare.state.cfg.db_path().is_file(), "DB 파일은 있어요");
    assert_eq!(ops::setup_done_at(&spare.state.cfg), None);
    let (text, r) = flow(&spare.state.cfg.data_dir, &found, &input, |_| Ok(None));
    assert_eq!(r, Ok(()), "{text}");
    assert!(!text.contains("바꿀까요"), "{text}");
    assert!(!text.contains("before-restore"), "{text}");
    assert!(text.contains("되살릴 준비가 됐어요"), "{text}");
    assert!(spare
        .state
        .cfg
        .data_dir
        .join("restore")
        .join("pending.json")
        .is_file());
}

/// 읽힐 때마다 (`pending.json`이 있는지, `staged/`가 있는지)를 적는 입력(메뉴 3이 묻는 동안의 모습을 보려고).
struct Spy<'a> {
    rest: &'a [u8],
    restore_dir: PathBuf,
    seen: Vec<(bool, bool)>,
}

impl std::io::Read for Spy<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        use std::io::BufRead;
        let n = self.fill_buf()?.len().min(buf.len());
        buf[..n].copy_from_slice(&self.rest[..n]);
        self.consume(n);
        Ok(n)
    }
}

impl std::io::BufRead for Spy<'_> {
    fn fill_buf(&mut self) -> std::io::Result<&[u8]> {
        self.seen.push((
            self.restore_dir.join("pending.json").exists(),
            self.restore_dir.join("staged").is_dir(),
        ));
        Ok(self.rest)
    }
    fn consume(&mut self, n: usize) {
        self.rest = &self.rest[n..];
    }
}

#[test]
fn menu3_tells_older_full_before_asking() {
    // 점검 A5-setup-3: 설치를 마친 PC에서 메뉴 3은 먼저 맞추고, 어느 때의 백업까지 되살리는지와 가장 새 전체
    // 백업이 온전하지 않다는 말을 한 뒤에 그 때를 넣어 물어요. 묻는 동안에는 `pending.json`을 두지 않아요(창을 닫거나
    // 서비스가 다시 켜져도 바꿔 넣지 않게). n이면 맞춘 것을 모두 지우고, y면 맞춰 둬요.
    let old = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let first = old
        .run(full::run_full(&old.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    old.clock.add(24 * 3_600_000);
    let newest = old
        .run(full::run_full(&old.state))
        .unwrap_or_else(|e| panic!("둘째 전체 백업: {e:?}"));
    assert!(newest.backup_id > first.backup_id, "이름 차례 = 때 차례");
    let folder = old.state.cfg.backup_dir().join("local");
    fs::remove_file(folder.join(&newest.backup_id).join("part-00001")).expect("조각 지우기");
    let live = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&live.state.cfg, 1).expect("설치 끝");
    let data = live.state.cfg.data_dir.clone();
    let restore_dir = data.join("restore");
    let found = Found {
        service: true,
        current: Some(server_version().to_string()),
        ..Found::default()
    };
    let broken = format!("가장 새 전체 백업({})이 온전하지 않아", newest.backup_id);
    for answer in ["n\r\n", "y\r\n"] {
        let input = format!("3\r\n{}\r\n{answer}", folder.display());
        let mut spy = Spy {
            rest: input.as_bytes(),
            restore_dir: restore_dir.clone(),
            seen: Vec::new(),
        };
        let (text, r) = flow_from(&data, &found, &mut spy, |_| Ok(None));
        assert_eq!(r, Ok(()), "{answer:?}: {text}");
        // 아직 바뀌지 않았어요. 그 폴더를 다시 쓸 수 있어서 지우라고 하지 않아요(설치 전 점검 SECPRIV-3).
        assert!(!text.contains("내려받은 백업 폴더"), "{answer:?}: {text}");
        let (told, ask) = (text.find(&broken), text.find("바꿀까요"));
        assert!(
            told.is_some() && ask.is_some() && told < ask,
            "{answer:?}: {text}"
        );
        assert!(text.contains(&first.backup_id), "{answer:?}: {text}");
        // 묻는 글에 되살릴 백업의 때(앞선 전체 백업)가 들어 있어요.
        let point = text
            .lines()
            .find_map(|l| l.strip_suffix(" 백업까지 되살려요."))
            .unwrap_or_else(|| panic!("때 줄: {text}"));
        assert!(
            text.contains(&format!("이 PC의 지금 자료를 {point} 백업으로 바꿔요")),
            "{answer:?}: {text}"
        );
        // 답을 읽을 때: 맞춘 것은 있고 `pending.json`은 없어요. 그 앞에도 없었어요.
        assert_eq!(
            spy.seen.last(),
            Some(&(false, true)),
            "{answer:?}: {:?}",
            spy.seen
        );
        assert!(
            spy.seen.iter().all(|(p, _)| !p),
            "{answer:?}: {:?}",
            spy.seen
        );
        if answer == "y\r\n" {
            assert!(text.contains("맞춰 뒀어요"), "{text}");
            assert!(!text.contains("그만뒀어요"), "{text}");
            assert!(restore_dir.join("pending.json").is_file(), "y면 맞춰 둬요");
        } else {
            assert!(text.contains("그만뒀어요. 바뀐 것은 없어요."), "{text}");
            assert!(!text.contains("맞춰 뒀어요"), "{text}");
            assert!(!restore_dir.join("pending.json").exists());
            assert!(empty(&restore_dir), "맞춘 것을 모두 지워요");
        }
    }
}

/// `OutSpy`가 적은 기록: 쓸 때마다 (쓴 글, `pending.json`이 있는지, `staged/`가 있는지).
type Writes = Vec<(String, bool, bool)>;

/// 쓸 때마다 (쓴 글, `pending.json`이 있는지, `staged/`가 있는지)를 적는 출력(메뉴 3이 언제 무엇을 말하는지 보려고).
struct OutSpy {
    restore_dir: PathBuf,
    writes: Writes,
}

impl std::io::Write for OutSpy {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.writes.push((
            String::from_utf8_lossy(buf).into_owned(),
            self.restore_dir.join("pending.json").exists(),
            self.restore_dir.join("staged").is_dir(),
        ));
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// `설치.cmd`의 몸을 `OutSpy`로 돌려 (쓴 기록, 결과).
fn flow_spied(data_dir: &Path, found: &Found, input: &str) -> (Writes, Result<(), String>) {
    let mut out = OutSpy {
        restore_dir: data_dir.join("restore"),
        writes: Vec::new(),
    };
    let r = flow_with(data_dir, found, &mut input.as_bytes(), &mut out, |_| {
        Ok(None)
    });
    (out.writes, r)
}

/// 전체 백업 하나가 든 폴더를 만든 서버(폴더는 그 서버가 살아 있는 동안 있어요).
fn backup_folder() -> (TestServer, PathBuf) {
    let old = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    old.run(full::run_full(&old.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    let folder = old.state.cfg.backup_dir().join("local");
    (old, folder)
}

#[test]
fn menu3_says_wait_before_staging() {
    // 4차 점검 B5-setup-1: 맞추기는 사진이 많으면 몇 분 걸리는데 그동안 검은 창이 조용해서, '멈췄나?' 하고 누른 엔터가
    // '바꿀까요?'의 답이 돼 몇 분 맞춘 것이 지워졌어요. 이제 맞추기 전에 기다리라고 먼저 말해요(여벌 PC도 같아요).
    let (_old, folder) = backup_folder();
    let live = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&live.state.cfg, 1).expect("설치 끝");
    let spare = tempfile::tempdir().expect("임시");
    let found = Found {
        service: true,
        current: Some(server_version().to_string()),
        ..Found::default()
    };
    let input = format!("3\r\n{}\r\nn\r\n", folder.display());
    for data in [live.state.cfg.data_dir.clone(), spare.path().to_path_buf()] {
        let (writes, r) = flow_spied(&data, &found, &input);
        assert_eq!(r, Ok(()), "{writes:?}");
        let at = |words: &str| {
            writes
                .iter()
                .position(|(text, _, _)| text.contains(words))
                .unwrap_or_else(|| panic!("{words}: {writes:?}"))
        };
        let wait = at("백업을 맞추는 중이에요");
        assert!(!writes[wait].2, "맞추기 전에 말해요: {writes:?}");
        assert!(wait < at("되살릴 준비가 됐어요"), "{writes:?}");
        for words in ["몇 분", "키를 누르거나 창을 닫지 말고"] {
            assert!(writes[wait].0.contains(words), "{words}: {writes:?}");
        }
    }
}

#[test]
fn menu3_never_shows_with_pending_json() {
    // 4차 점검 B5-setup-2: 맞춘 뒤 요약을 찍는 동안에는 `pending.json`이 그대로 있어서, 그때 창을 닫으면(창을 눌러
    // '선택' 상태면 찍다가 멈춰요) 다음에 서버를 켤 때 사장님이 y를 누른 적 없는 백업으로 바꿔 넣었어요. 이제 맞추자마자
    // 아무것도 찍기 전에 옮겨 둬요. y면 '맞춰 뒀어요'를 쓸 때에만 `pending.json`이 있어요.
    let (_old, folder) = backup_folder();
    let live = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&live.state.cfg, 1).expect("설치 끝");
    let data = live.state.cfg.data_dir.clone();
    let found = Found {
        service: true,
        current: Some(server_version().to_string()),
        ..Found::default()
    };
    for answer in ["n\r\n", "y\r\n"] {
        let input = format!("3\r\n{}\r\n{answer}", folder.display());
        let (writes, r) = flow_spied(&data, &found, &input);
        assert_eq!(r, Ok(()), "{answer:?}: {writes:?}");
        assert!(
            writes
                .iter()
                .any(|(t, _, _)| t.contains("되살릴 준비가 됐어요")),
            "{answer:?}: {writes:?}"
        );
        let swapped = writes
            .iter()
            .position(|(text, _, _)| text.contains("맞춰 뒀어요"));
        let before = swapped.unwrap_or(writes.len());
        assert!(
            writes[..before].iter().all(|(_, pending, _)| !pending),
            "{answer:?}: {writes:?}"
        );
        if answer == "y\r\n" {
            let at = swapped.unwrap_or_else(|| panic!("y면 맞춰 둬요: {writes:?}"));
            assert!(writes[at].1, "{writes:?}");
        } else {
            assert_eq!(swapped, None, "{writes:?}");
            assert!(!data.join("restore").join("pending.json").exists());
        }
    }
}

#[test]
fn menu3_closed_while_asking_is_cleared_on_start() {
    // 3차 점검 A5-setup-3(검토 반영): 메뉴 3이 맞춘 뒤 묻는 중에 창을 닫으면 옮겨 둔 `pending-held.json`과 맞춘 것
    // (`staged/`: DB 사본과 사진)이 남아요. 서버를 켤 때 그 둘을 지워요(디스크에 말없이 쌓이지 않게). 바꿔 넣지는
    // 않아요. 그때 아직 묻는 중이던 메뉴 3은 y를 받아도 제자리에 두지 못해 '바뀐 것은 없어요'로 끝나요.
    let old = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    old.run(full::run_full(&old.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    let folder = old.state.cfg.backup_dir().join("local");
    let live = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let cfg = live.state.cfg.clone();
    let restore_dir = cfg.restore_dir();
    let db_dir = cfg.db_path().parent().expect("db 폴더").to_path_buf();
    // 메뉴 3이 묻는 동안의 모습: 맞춘 뒤 `pending.json`을 옆으로 옮겨 뒀어요.
    restore::stage_from_folder(&cfg, &folder, live.state.clock.now_ms())
        .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    restore::hold_staged(&cfg).expect("옮겨 두기");
    assert!(restore_dir.join("pending-held.json").is_file());
    assert!(restore_dir.join("staged").join("restored.sqlite").is_file());
    let live = live.restart();
    let held = restore_dir.join("pending-held.json");
    assert!(!held.exists(), "켤 때 지워요");
    assert!(!restore_dir.join("staged").exists(), "맞춘 것도 지워요");
    assert!(!restore_dir.join("pending.json").exists());
    let names: Vec<String> = fs::read_dir(&db_dir)
        .expect("db 폴더")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    let swapped = names.iter().any(|n| n.starts_with("before-restore-"));
    assert!(!swapped, "바꿔 넣지 않아요");
    assert!(restore::release_staged(&cfg).is_err(), "묻던 메뉴 3의 y");
    drop(live);
}

#[test]
fn menu3_after_restart_tells_if_swap_failed() {
    // 검토(메뉴 3): 서비스를 다시 켠 뒤 서버가 답해도, 바꿔 넣은 자료가 열리지 않아 예전 자료로 켰으면
    // (`db\restore-failed-…` 폴더가 새로 생겨요) '되살렸어요'도 'before-restore 폴더에 그대로 있어요'도 틀린 말이에요.
    let tmp = tempfile::tempdir().expect("임시");
    let cfg = ServerConfig::new(tmp.path().to_path_buf());
    let db_dir = tmp.path().join("db");
    // 예전에 생긴 폴더는 이번 일이 아니에요.
    fs::create_dir_all(db_dir.join("restore-failed-20261201-090000")).expect("폴더");
    fs::create_dir_all(db_dir.join("before-restore-20261201-090000")).expect("폴더");
    let before = restore::failed_dirs(&cfg);
    assert_eq!(before, ["restore-failed-20261201-090000"]);
    let say = |had_db: bool| {
        let mut out = Vec::new();
        let r = say_restarted(&cfg, &before, had_db, &mut out);
        (String::from_utf8(out).expect("UTF-8"), r)
    };
    let kept = r"예전 자료는 데이터 폴더의 db\before-restore-… 폴더에 그대로 있어요";
    // 설치 전 점검 SECPRIV-3: 내려받은 백업은 누구나 여는 폴더에 남아요(매입가·연결 키가 들어 있어요). 되살아난 것을 본 뒤
    // 지우라고 맨 끝에 말해요. 되살아나지 않았으면 그 폴더를 다시 써야 해서 말하지 않아요.
    let clean = "되살아난 것을 확인했으면 내려받은 백업 폴더(db-…, delta-…, photos-…)를 지우고 휴지통을 비워요.";
    let (text, r) = say(true);
    assert_eq!(text.lines().last(), Some(clean), "{text}");
    assert_eq!(r, Ok(()), "{text}");
    assert!(
        text.contains("되살렸어요. 설치 화면에서 확인해요"),
        "{text}"
    );
    assert!(text.contains(kept), "{text}");
    let (text, r) = say(false);
    assert_eq!(r, Ok(()), "{text}");
    assert!(text.contains("되살렸어요."), "{text}");
    assert!(!text.contains("before-restore"), "{text}");
    assert_eq!(text.lines().last(), Some(clean), "{text}");
    // 이번에 다시 켜면서 새로 생겼으면 되살아나지 않은 것이에요.
    fs::create_dir_all(db_dir.join("restore-failed-20261219-101500")).expect("폴더");
    for had_db in [true, false] {
        let (text, r) = say(had_db);
        let err = r.expect_err("되살아나지 않았어요");
        assert!(
            err.contains("되살린 자료가 열리지 않아 예전 자료로 켰어요"),
            "{err}"
        );
        assert!(err.contains("개발자"), "{err}");
        assert!(err.contains(r"db\restore-failed-…"), "{err}");
        assert!(!text.contains("되살렸어요"), "{text}");
        assert!(!text.contains("before-restore"), "{text}");
        assert!(!err.contains("before-restore"), "{err}");
        let all = format!("{text}{err}");
        assert!(
            !all.contains("내려받은 백업 폴더") && !all.contains("휴지통"),
            "{all}"
        );
    }
    // 데이터 폴더에 db 폴더가 아직 없어도 돼요(빈 목록).
    let empty = tempfile::tempdir().expect("임시");
    assert!(restore::failed_dirs(&ServerConfig::new(empty.path().to_path_buf())).is_empty());
}

#[test]
fn install_stops_before_asking_when_deletes_are_pending() {
    // 점검 OPS-13: 지우다 만 파일이 있으면 연결 명령을 묻기 전에 그만두고, 아무 단계도 하지 않아요.
    let tmp = tempfile::tempdir().expect("임시");
    let stop = "지우다 만 파일이 남아 있어요. PC를 한 번 다시 시작한 뒤 설치.cmd를 다시 실행해요";
    let fresh = Found {
        pending_delete: true,
        ..Found::default()
    };
    let mut ran = 0;
    let (text, r) = flow(tmp.path(), &fresh, "\r\n", |_| {
        ran += 1;
        Ok(None)
    });
    assert_eq!(r, Err(stop.to_string()), "{text}");
    assert!(!text.contains("클라우드플레어"), "{text}");
    // 이미 깔린 PC는 메뉴 1을 골랐을 때 그만둬요(메뉴 2·3은 파일을 새로 깔지 않으니 그대로예요).
    let installed = Found {
        service: true,
        current: Some(server_version().to_string()),
        pending_delete: true,
        ..Found::default()
    };
    let (text, r) = flow(tmp.path(), &installed, "1\r\n\r\n", |_| {
        ran += 1;
        Ok(None)
    });
    assert_eq!(r, Err(stop.to_string()), "{text}");
    assert!(!text.contains("클라우드플레어"), "{text}");
    let (text, r) = flow(tmp.path(), &installed, "\r\n", |_| {
        ran += 1;
        Ok(None)
    });
    assert_eq!(r, Ok(()), "{text}");
    assert_eq!(ran, 0, "아무 단계도 하지 않아요");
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
