//! 계획 3b Task 3: 설치 계획(`install::plan`)과 그 값들. 모두 순수 함수라 리눅스에서도 돌아요(경로는 글로 줘요).
//! 실행(`run_plan`)과 진짜 서비스 등록은 윈도우 끝에서 끝 시험(Task 7)이 봐요.

use goodphone_server::cfupdate::WORK_DIR;
use goodphone_server::config::synced_files;
use goodphone_server::install::run::{rename_with_wait, RENAME_TRIES};
use goodphone_server::install::{
    acl_args, cf_token_from_paste, cfupdate_acl_args, clear_update_state, defender_args, keep_db,
    keep_db_with, must, pending_delete_under, pending_entries, plan, service_spec, Account, Found,
    InstallOpts, ServiceSpec, Step, CF_TASK, DESCRIPTION, DISPLAY_NAME, DONE_LINE, NO_TUNNEL_LINE,
};
use goodphone_server::launcher::SERVICE_NAME;
use goodphone_server::ops::runlog::{read_last_version, LAST_VERSION_FILE};
use goodphone_server::server_version;
use goodphone_server::testkit::{Opts, TestServer};
use std::fs;
use std::io;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::Duration;

const VA: &str = r"NT SERVICE\GoodphoneInventory";

fn p() -> PathBuf {
    PathBuf::from(r"C:\Program Files\GoodphoneInventory")
}

fn d() -> PathBuf {
    PathBuf::from(r"C:\ProgramData\GoodphoneInventory")
}

fn src() -> PathBuf {
    PathBuf::from(r"C:\Users\shop\Downloads\goodphone-server-0.1.1\goodphone-server.exe")
}

fn exe_name() -> String {
    format!("goodphone-server{}", std::env::consts::EXE_SUFFIX)
}

fn opts(version: &str) -> InstallOpts {
    InstallOpts {
        source_exe: src(),
        version: version.to_string(),
        program_dir: p(),
        data_dir: d(),
        account: Account::Virtual,
        open_setup: true,
        cf_token: None,
    }
}

fn fake_token() -> String {
    format!("FAKE-TUNNEL-TOKEN-{}", "a".repeat(40))
}

fn running(current: &str) -> Found {
    Found {
        service: true,
        service_running: true,
        current: Some(current.to_string()),
        ..Found::default()
    }
}

/// 단계 종류(시험이 차례를 견주는 짧은 이름).
fn kind(s: &Step) -> String {
    match s {
        Step::Say(_) => "Say".into(),
        Step::StopService { .. } => "StopService".into(),
        Step::MkDir(_) => "MkDir".into(),
        Step::CopyFile { .. } => "CopyFile".into(),
        Step::WriteCurrent { .. } => "WriteCurrent".into(),
        Step::EnsureService(_) => "EnsureService".into(),
        Step::FailureActions { .. } => "FailureActions".into(),
        Step::Run { program, .. } => format!("Run({program})"),
        Step::StartService { .. } => "StartService".into(),
        Step::WaitHello { .. } => "WaitHello".into(),
        Step::OpenBrowser(_) => "OpenBrowser".into(),
        Step::ClearUpdateState { all, .. } => format!("ClearUpdateState({all})"),
        Step::CloudflaredInstall { .. } => "CloudflaredInstall".into(),
        #[allow(unreachable_patterns)]
        _ => "Other".into(),
    }
}

fn kinds(steps: &[Step]) -> Vec<String> {
    steps.iter().map(kind).collect()
}

fn run_args<'a>(steps: &'a [Step], program: &str) -> Vec<&'a Vec<String>> {
    steps
        .iter()
        .filter_map(|s| match s {
            Step::Run {
                program: p, args, ..
            } if p == program => Some(args),
            _ => None,
        })
        .collect()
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

fn position(steps: &[Step], pred: impl Fn(&Step) -> bool) -> usize {
    steps.iter().position(pred).expect("단계가 있어요")
}

fn is_icacls_of(s: &Step, dir: &Path) -> bool {
    matches!(s, Step::Run { program, args, .. }
        if program == "icacls" && args.first().map(PathBuf::from).as_deref() == Some(dir))
}

fn create_line(steps: &[Step]) -> Option<&Vec<String>> {
    run_args(steps, "schtasks")
        .into_iter()
        .find(|a| a.first().map(String::as_str) == Some("/Create"))
}

fn task_command() -> String {
    format!(
        "\"{}\" cloudflared-update --data-dir \"{}\"",
        p().join("cfupdate").join("goodphone-server.exe").display(),
        d().display()
    )
}

#[test]
fn fresh_plan_order() {
    let steps = plan(&opts("0.1.0"), &Found::default()).expect("계획");
    let mut want: Vec<String> = [
        "ClearUpdateState(true)",
        "MkDir",
        "MkDir",
        "CopyFile",
        "CopyFile",
        "WriteCurrent",
        "MkDir",
        "EnsureService",
        "Run(icacls)",
        "Run(icacls)",
        "MkDir",
        "Run(icacls)",
        "CopyFile",
        "MkDir",
        "Run(icacls)",
        "Run(powershell.exe)",
    ]
    .map(String::from)
    .to_vec();
    want.extend(std::iter::repeat_n("Run(powercfg)".to_string(), 5));
    want.extend(
        [
            "Run(sc.exe)",
            "Run(sc.exe)",
            "Run(reg)",
            "Run(reg)",
            "Run(net)",
            "Run(w32tm)",
            "Run(w32tm)",
            "Run(schtasks)",
            "Say",
            "StartService",
            "WaitHello",
            "OpenBrowser",
            "Say",
        ]
        .map(String::from),
    );
    assert_eq!(kinds(&steps), want);
    assert!(is_icacls_of(&steps[8], &d()));
    assert!(is_icacls_of(&steps[9], &p()));
    assert_eq!(steps[1], Step::MkDir(p()));
    assert_eq!(steps[2], Step::MkDir(p().join("versions").join("0.1.0")));
    assert_eq!(
        steps[3],
        Step::CopyFile {
            from: src(),
            to: p().join("versions").join("0.1.0").join(exe_name()),
        }
    );
    assert_eq!(
        steps[4],
        Step::CopyFile {
            from: src(),
            to: p().join(exe_name()),
        }
    );
    assert_eq!(
        steps[5],
        Step::WriteCurrent {
            program_dir: p(),
            version: "0.1.0".to_string(),
        }
    );
    assert_eq!(steps[6], Step::MkDir(d()));
    let n = steps.len();
    assert_eq!(
        steps[n - 3],
        Step::WaitHello {
            listen: "127.0.0.1:47180".parse::<SocketAddr>().unwrap(),
            wait_s: 60,
        }
    );
    assert_eq!(
        steps[n - 4],
        Step::StartService {
            name: SERVICE_NAME.to_string(),
            wait_s: 60,
        }
    );
    assert_eq!(
        steps[n - 2],
        Step::OpenBrowser("http://127.0.0.1:47181/".to_string())
    );
    // 명령을 안 줘서 연결 프로그램을 건너뛴 계획은 '다 됐어요'가 아니라 3절 → 메뉴 1로 끝나요(검토 M11).
    assert_eq!(says(&steps).last().copied(), Some(NO_TUNNEL_LINE));
    let with_cf = Found {
        cloudflared_service: true,
        ..Found::default()
    };
    let done = plan(&opts("0.1.0"), &with_cf).expect("계획");
    assert_eq!(says(&done).last().copied(), Some(DONE_LINE));
    assert!(DONE_LINE.contains("다시 시작"));
    assert!(!kinds(&steps).contains(&"StopService".to_string()));
    // 전원과 시계는 실패해도 이어 가요.
    for s in &steps {
        if let Step::Run {
            program, must: m, ..
        } = s
        {
            let want_must = program == "icacls";
            assert_eq!(*m, want_must, "{program}");
        }
    }
    // 같은 파일이면 시작 프로그램 복사를 빼요.
    let mut same = opts("0.1.0");
    same.source_exe = p().join(exe_name());
    let steps = plan(&same, &Found::default()).expect("계획");
    let copies: Vec<&Step> = steps
        .iter()
        .filter(|s| matches!(s, Step::CopyFile { .. }))
        .collect();
    assert_eq!(copies.len(), 2, "{copies:?}");
}

#[test]
fn clock_service_survives_a_restart() {
    // 설치 전 점검 WINREAL-3: 도메인에 들지 않은 PC의 시계 서비스는 '자동'이어도 켤 때마다 바로 멈춰요(윈도우의 기본
    // 방아쇠). 그 방아쇠를 지워야 다시 시작한 뒤에도 시계를 맞춰요. 실패해도(두 번째 설치부터는 지울 것이 없어요) 이어 가요.
    let steps = plan(&opts("0.1.0"), &Found::default()).expect("계획");
    let at = |program: &str, args: &[&str]| {
        position(&steps, |s| {
            *s == Step::Run {
                program: program.to_string(),
                args: args.iter().map(|a| a.to_string()).collect(),
                must: false,
            }
        })
    };
    let auto = at("sc.exe", &["config", "w32time", "start=", "auto"]);
    let trigger = at("sc.exe", &["triggerinfo", "w32time", "delete"]);
    let start = at("net", &["start", "w32time"]);
    assert_eq!(trigger, auto + 1);
    assert!(trigger < start, "{trigger} {start}");
}

#[test]
fn copy_waits_while_an_antivirus_holds_the_file() {
    // 설치 전 점검 OPSINSTALL-2: 백신이 막 쓴 exe를 잠깐 붙들면 이름 바꾸기가 막혀요(윈도우 오류 5 · 32 · 33). 한 번만
    // 해 보면 설치가 통째로 멈춰서, 10초쯤 다시 해 봐요. 다른 오류는 기다리지 않고 바로 돌려줘요.
    let from = Path::new("goodphone-server.exe.tmp");
    let to = Path::new("goodphone-server.exe");
    let go = |held: &dyn Fn(u32) -> Option<i32>| {
        let (mut calls, mut waited) = (0, Duration::ZERO);
        let r = rename_with_wait(
            from,
            to,
            &mut |a, b| {
                assert_eq!((a, b), (from, to));
                calls += 1;
                held(calls).map_or(Ok(()), |code| Err(io::Error::from_raw_os_error(code)))
            },
            &mut |t| waited += t,
        );
        (r.map_err(|e| e.raw_os_error()), calls, waited)
    };
    for code in [5, 32, 33] {
        let (r, calls, waited) = go(&|n| (n <= 2).then_some(code));
        assert_eq!((r, calls), (Ok(()), 3), "{code}: 풀리면 돼요");
        assert!(waited <= Duration::from_secs(2), "{waited:?}");
        let (r, calls, waited) = go(&|_| Some(code));
        assert_eq!(
            (r, calls),
            (Err(Some(code)), RENAME_TRIES),
            "{code}: 한도까지만"
        );
        assert!((8..=12).contains(&waited.as_secs()), "{waited:?}");
    }
    let (r, calls, waited) = go(&|_| Some(2));
    assert_eq!((r, calls, waited), (Err(Some(2)), 1, Duration::ZERO));
    let (r, calls, waited) = go(&|_| None);
    assert_eq!((r, calls, waited), (Ok(()), 1, Duration::ZERO));
    // 진짜 복사(윈도우에서만 빌드돼요)가 이것을 쓰는지는 코드 글로 봐요.
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/src/install/run.rs");
    let code = fs::read_to_string(path).expect("run.rs");
    let body = &code[code.find("fn copy_file").expect("copy_file")..];
    let body = &body[..body.find("\n    }").expect("copy_file의 끝")];
    assert!(body.contains("rename_with_wait("), "{body}");
    assert!(
        body.contains("remove_file(&tmp)"),
        "끝내 안 되면 임시 파일을 지워요: {body}"
    );
}

#[test]
fn cfupdate_copy_locked_down() {
    let cf = p().join("cfupdate");
    for (found, version) in [
        (Found::default(), "0.1.0"),
        (running("0.1.2"), "0.1.1"),
        (
            Found {
                cloudflared_service: true,
                ..Found::default()
            },
            "0.1.0",
        ),
    ] {
        let steps = plan(&opts(version), &found).expect("계획");
        let at = position(&steps, |s| *s == Step::MkDir(cf.clone()));
        assert_eq!(
            steps[at + 1],
            Step::Run {
                program: "icacls".to_string(),
                args: cfupdate_acl_args(&cf),
                must: true,
            }
        );
        assert_eq!(
            steps[at + 2],
            Step::CopyFile {
                from: src(),
                to: cf.join(exe_name()),
            }
        );
    }
    let args = cfupdate_acl_args(&cf);
    assert_eq!(
        args,
        vec![
            cf.display().to_string(),
            "/inheritance:r".to_string(),
            "/grant:r".to_string(),
            "*S-1-5-18:(OI)(CI)F".to_string(),
            "*S-1-5-32-544:(OI)(CI)F".to_string(),
            "*S-1-5-32-545:(OI)(CI)RX".to_string(),
        ]
    );
    assert!(!args.iter().any(|a| a.contains("NT SERVICE")));
    let found = Found {
        cloudflared_service: true,
        ..Found::default()
    };
    let steps = plan(&opts("0.1.0"), &found).expect("계획");
    let create = create_line(&steps).expect("/Create");
    let tr = create.iter().position(|a| a == "/TR").expect("/TR");
    assert_eq!(create[tr + 1], task_command());
}

#[test]
fn plan_cfupdate_work_locked() {
    // 마지막 검토 I1: SYSTEM 작업의 되돌림 사본·로그·상태 파일은 `<P>\cfupdate\work`예요. 사본 폴더와 같은
    // 권한으로 따로 걸고, 서비스 계정(`NT SERVICE\…`, `S-1-5-80-…`) 몫은 없어요.
    let cf = p().join("cfupdate");
    let work = cf.join(WORK_DIR);
    for (found, version) in [
        (Found::default(), "0.1.0"),
        (running("0.1.2"), "0.1.1"),
        (
            Found {
                cloudflared_service: true,
                ..Found::default()
            },
            "0.1.0",
        ),
    ] {
        let steps = plan(&opts(version), &found).expect("계획");
        let at = position(&steps, |s| *s == Step::MkDir(work.clone()));
        assert_eq!(
            steps[at + 1],
            Step::Run {
                program: "icacls".to_string(),
                args: cfupdate_acl_args(&work),
                must: true,
            }
        );
        let cf_acl = position(&steps, |s| is_icacls_of(s, &cf));
        assert!(cf_acl < at, "사본 폴더를 잠근 뒤에 만들어요");
        for s in &steps {
            if let Step::Run { args, .. } = s {
                if args.first() == Some(&work.display().to_string()) {
                    for a in args {
                        assert!(!a.contains("S-1-5-80") && !a.contains("NT SERVICE"), "{a}");
                    }
                }
            }
        }
    }
    let args = cfupdate_acl_args(&work);
    assert_eq!(args[1], "/inheritance:r");
    assert!(!args
        .iter()
        .any(|a| a.contains("S-1-5-80") || a.contains("NT SERVICE")));
}

#[test]
fn plan_stops_installed_service() {
    // 마지막 검토 I3: 서비스가 있으면(멈춰 있어도, 다시 시작을 되풀이하는 중이어도) 파일을 바꾸기 전에 멈춰요.
    let stopped = Found {
        service: true,
        service_running: false,
        current: Some("0.1.0".to_string()),
        ..Found::default()
    };
    let steps = plan(&opts("0.1.1"), &stopped).expect("계획");
    assert_eq!(
        steps[0],
        Step::StopService {
            name: SERVICE_NAME.to_string(),
            wait_s: 60,
        }
    );
    let steps = plan(&opts("0.1.0"), &Found::default()).expect("계획");
    assert!(!kinds(&steps).contains(&"StopService".to_string()));
}

#[test]
fn install_clears_update_state() {
    let steps = plan(&opts("0.1.1"), &running("0.1.0")).expect("계획");
    assert_eq!(
        steps[0],
        Step::StopService {
            name: SERVICE_NAME.to_string(),
            wait_s: 60,
        }
    );
    assert_eq!(
        steps[1],
        Step::ClearUpdateState {
            program_dir: p(),
            all: true,
        }
    );
    let steps = plan(&opts("0.1.1"), &running("0.1.2")).expect("계획");
    assert!(steps.contains(&Step::ClearUpdateState {
        program_dir: p(),
        all: false,
    }));

    for all in [true, false] {
        let tmp = tempfile::tempdir().expect("임시");
        let pd = tmp.path().join("P");
        let dd = tmp.path().join("D");
        fs::create_dir_all(pd.join("staging").join("0.1.1")).unwrap();
        fs::create_dir_all(&dd).unwrap();
        fs::write(pd.join("staging").join("0.1.1").join("x"), "x").unwrap();
        fs::write(pd.join("staging").join("0.1.1.exe.gz"), "gz").unwrap();
        fs::write(pd.join("switch-request.json"), "{}").unwrap();
        fs::write(pd.join("launcher-state.json"), "{}").unwrap();
        fs::write(dd.join("inventory.db"), "db").unwrap();
        clear_update_state(&pd, all).expect("비우기");
        assert!(pd.join("staging").is_dir(), "staging 폴더는 남아요");
        assert_eq!(fs::read_dir(pd.join("staging")).unwrap().count(), 0);
        assert_eq!(pd.join("switch-request.json").exists(), !all);
        assert_eq!(pd.join("launcher-state.json").exists(), !all);
        assert_eq!(fs::read_to_string(dd.join("inventory.db")).unwrap(), "db");
        // 다시 불러도(이미 비었어도) 돼요.
        clear_update_state(&pd, all).expect("다시 비우기");
    }
    let tmp = tempfile::tempdir().expect("임시");
    clear_update_state(&tmp.path().join("none"), true).expect("없어도 돼요");
}

#[test]
fn defender_and_browser_not_fatal() {
    let steps = plan(&opts("0.1.0"), &Found::default()).expect("계획");
    let ps: Vec<&Step> = steps
        .iter()
        .filter(|s| format!("{s:?}").to_lowercase().contains("powershell"))
        .collect();
    assert_eq!(ps.len(), 1, "{ps:?}");
    assert_eq!(
        *ps[0],
        Step::Run {
            program: "powershell.exe".to_string(),
            args: defender_args(&p(), &d()).expect("인자"),
            must: false,
        }
    );
    let args = defender_args(&p(), &d()).unwrap();
    assert_eq!(&args[..3], ["-NoProfile", "-NonInteractive", "-Command"]);
    assert_eq!(
        args[3],
        r"Add-MpPreference -ExclusionPath 'C:\Program Files\GoodphoneInventory','C:\ProgramData\GoodphoneInventory'"
    );
    assert_eq!(args.len(), 4);
    let mut quoted = opts("0.1.0");
    quoted.data_dir = PathBuf::from(r"C:\Program'Data\x");
    assert_eq!(defender_args(&p(), &quoted.data_dir), None);
    let steps = plan(&quoted, &Found::default()).expect("계획");
    assert!(run_args(&steps, "powershell.exe").is_empty());
    assert!(says(&steps).iter().any(|s| s.contains("백신 예외")));
    assert!(!must(&Step::OpenBrowser("http://127.0.0.1:47181/".into())));
    assert!(!must(&Step::FailureActions {
        name: "Cloudflared".into(),
        restart_ms: [5000, 10000, 30000],
        reset_s: 86400,
    }));
    assert!(!must(&Step::Say("x".into())));
    assert!(!must(&Step::Run {
        program: "powercfg".into(),
        args: vec![],
        must: false,
    }));
    assert!(must(&Step::Run {
        program: "icacls".into(),
        args: vec![],
        must: true,
    }));
    let spec = service_spec(&opts("0.1.0")).unwrap();
    assert!(must(&Step::EnsureService(spec)));
    assert!(must(&Step::MkDir(p())));
    assert!(must(&Step::StartService {
        name: SERVICE_NAME.into(),
        wait_s: 60,
    }));
}

#[test]
fn cloudflared_install_from_paste() {
    let t = fake_token();
    for good in [
        format!("cloudflared.exe service install {t}"),
        format!("\"C:\\Program Files (x86)\\cloudflared\\cloudflared.exe\" service install {t}"),
        format!("  Cloudflared.EXE service install {t}  "),
        format!("cloudflared service install {t}"),
        t.clone(),
    ] {
        let got = cf_token_from_paste(&good).expect("토큰");
        assert_eq!(format!("{got:?}"), "CfToken(<hidden>)");
    }
    for bad in [
        "service install".to_string(),
        format!("{t} extra"),
        format!("cloudflared.exe service uninstall {t}"),
        format!("notcloudflared.exe service install {t}"),
        format!("cloudflared.exe service install {}", "a".repeat(39)),
        "a".repeat(39),
        format!("{}!", "a".repeat(40)),
        String::new(),
    ] {
        assert!(cf_token_from_paste(&bad).is_none(), "{bad}");
    }
    let exe = PathBuf::from(r"C:\Program Files (x86)\cloudflared\cloudflared.exe");
    let mut o = opts("0.1.0");
    o.cf_token = cf_token_from_paste(&t);
    let found = Found {
        cloudflared_installed: Some(exe.clone()),
        ..Found::default()
    };
    let steps = plan(&o, &found).expect("계획");
    let at = position(&steps, |s| matches!(s, Step::CloudflaredInstall { .. }));
    assert_eq!(
        steps[at],
        Step::CloudflaredInstall {
            exe: exe.clone(),
            token: cf_token_from_paste(&t).unwrap(),
        }
    );
    assert_eq!(
        steps[at + 1],
        Step::FailureActions {
            name: "Cloudflared".to_string(),
            restart_ms: [5000, 10000, 30000],
            reset_s: 86400,
        }
    );
    assert!(
        matches!(&steps[at + 2], Step::Run { program, args, must: true }
        if program == "schtasks" && args[0] == "/Create")
    );
    let text = format!("{steps:?} {o:?}");
    assert!(!text.contains("FAKE-TUNNEL-TOKEN"), "토큰이 보여요");
    // 설치 파일이 없으면 등록하지 않고 알려요.
    let steps = plan(&o, &Found::default()).expect("계획");
    assert!(!kinds(&steps).contains(&"CloudflaredInstall".to_string()));
    assert!(says(&steps).iter().any(|s| s.contains("설치 파일")));
    assert!(create_line(&steps).is_none());
    assert!(!format!("{steps:?}").contains("FAKE-TUNNEL-TOKEN"));
}

#[test]
fn service_spec_values() {
    let spec = service_spec(&opts("0.1.0")).expect("값");
    let cmd = format!(
        "\"{}\" service --program-dir \"{}\" --data-dir \"{}\"",
        p().join("goodphone-server.exe").display(),
        p().display(),
        d().display()
    );
    assert_eq!(
        spec,
        ServiceSpec {
            name: SERVICE_NAME.to_string(),
            display: DISPLAY_NAME.to_string(),
            description: DESCRIPTION.to_string(),
            command_line: cmd,
            account: Some(VA.to_string()),
            delayed_auto: true,
            restart_ms: [5000, 10000, 30000],
            reset_s: 86400,
            failure_flag: true,
            sid_unrestricted: true,
            preshutdown_ms: 40000,
        }
    );
    assert_eq!(DISPLAY_NAME, "굳폰 재고 서버");
    let mut sys = opts("0.1.0");
    sys.account = Account::LocalSystem;
    assert_eq!(service_spec(&sys).unwrap().account, None);
    let steps = plan(&sys, &Found::default()).expect("계획");
    assert!(!steps.iter().any(|s| is_icacls_of(s, &p())));
    let acl = acl_args(&d(), Account::LocalSystem);
    assert_eq!(acl.len(), 5);
    assert!(!acl.iter().any(|a| a.contains("NT SERVICE")));
    let mut quote = opts("0.1.0");
    quote.program_dir = PathBuf::from(r#"C:\a"b"#);
    assert!(service_spec(&quote).is_err());
}

#[test]
fn data_dir_acl_plan() {
    assert_eq!(
        acl_args(&d(), Account::Virtual),
        vec![
            d().display().to_string(),
            "/inheritance:r".to_string(),
            "/grant:r".to_string(),
            "*S-1-5-18:(OI)(CI)F".to_string(),
            "*S-1-5-32-544:(OI)(CI)F".to_string(),
            format!("{VA}:(OI)(CI)M"),
        ]
    );
    for found in [Found::default(), running("0.1.0"), running("0.1.9")] {
        let steps = plan(&opts("0.1.0"), &found).expect("계획");
        let ensure = position(&steps, |s| matches!(s, Step::EnsureService(_)));
        let acl = position(&steps, |s| is_icacls_of(s, &d()));
        assert!(ensure < acl, "권한은 서비스를 만든 뒤");
        assert_eq!(
            steps[acl],
            Step::Run {
                program: "icacls".to_string(),
                args: acl_args(&d(), Account::Virtual),
                must: true,
            }
        );
        let pacl = position(&steps, |s| is_icacls_of(s, &p()));
        assert_eq!(
            steps[pacl],
            Step::Run {
                program: "icacls".to_string(),
                args: vec![
                    p().display().to_string(),
                    "/grant".to_string(),
                    format!("{VA}:(OI)(CI)M"),
                ],
                must: true,
            }
        );
        for s in &steps {
            match s {
                Step::CopyFile { to, .. } => assert!(!to.starts_with(d()), "{s:?}"),
                Step::ClearUpdateState { program_dir, .. }
                | Step::WriteCurrent { program_dir, .. } => {
                    assert!(!program_dir.starts_with(d()))
                }
                _ => {}
            }
        }
    }
    for account in [Account::Virtual, Account::LocalSystem] {
        for a in acl_args(&d(), account) {
            for wide in ["BUILTIN\\Users", "Everyone", "S-1-5-32-545"] {
                assert!(!a.contains(wide), "{a}");
            }
        }
    }
}

#[test]
fn rerun_plan_keeps_data() {
    let o = opts("0.1.0");
    let found = running("0.1.0");
    let steps = plan(&o, &found).expect("계획");
    assert_eq!(
        steps,
        plan(&o, &found).expect("계획"),
        "같은 입력이면 같은 계획"
    );
    assert_eq!(
        steps[0],
        Step::StopService {
            name: SERVICE_NAME.to_string(),
            wait_s: 60,
        }
    );
    assert_eq!(
        steps[1],
        Step::ClearUpdateState {
            program_dir: p(),
            all: true,
        }
    );
    assert!(matches!(steps[2], Step::MkDir(_)));
    assert!(steps.iter().any(|s| matches!(s, Step::CopyFile { .. })));
    let start = position(&steps, |s| matches!(s, Step::StartService { .. }));
    assert!(start > steps.len() - 5);
    // 데이터 폴더는 만들기·권한·백신 예외에만 나와요(서비스·예약 작업의 명령 줄 글은 가리키기만 해요).
    let dd = d().display().to_string();
    for s in &steps {
        let text = format!("{s:?}");
        if !text.contains(&dd.replace('\\', "\\\\")) {
            continue;
        }
        let ok = match s {
            Step::MkDir(x) => *x == d(),
            Step::Run { program, args, .. } if program == "icacls" => args[0] == dd,
            Step::Run { program, .. } if program == "powershell.exe" => true,
            Step::EnsureService(spec) => spec.command_line.ends_with(&format!("\"{dd}\"")),
            _ => false,
        };
        assert!(ok, "데이터 폴더를 건드리는 단계: {s:?}");
    }
}

#[test]
fn new_zip_upgrades_old_zip_keeps() {
    let steps = plan(&opts("0.1.1"), &running("0.1.0")).expect("계획");
    assert!(steps.contains(&Step::CopyFile {
        from: src(),
        to: p().join("versions").join("0.1.1").join(exe_name()),
    }));
    assert!(steps.contains(&Step::WriteCurrent {
        program_dir: p(),
        version: "0.1.1".to_string(),
    }));
    let steps = plan(&opts("0.1.1"), &running("0.1.2")).expect("계획");
    assert!(!steps.iter().any(|s| matches!(s, Step::WriteCurrent { .. })));
    let copies: Vec<&Step> = steps
        .iter()
        .filter(|s| matches!(s, Step::CopyFile { .. }))
        .collect();
    assert_eq!(
        copies,
        vec![&Step::CopyFile {
            from: src(),
            to: p().join("cfupdate").join(exe_name()),
        }],
        "예약 작업 사본만"
    );
    assert!(says(&steps).iter().any(|s| s.contains("0.1.2")));
    // 판 번호는 숫자로 견줘요(0.1.10 > 0.1.9).
    let steps = plan(&opts("0.1.10"), &running("0.1.9")).expect("계획");
    assert!(steps.contains(&Step::WriteCurrent {
        program_dir: p(),
        version: "0.1.10".to_string(),
    }));
    for bad in ["1.2", "", "a.b.c", "0.1.0.1"] {
        assert!(plan(&opts(bad), &Found::default()).is_err(), "{bad}");
    }
}

#[test]
fn upgrade_keeps_db_copy_first() {
    // 점검 OPS-2: 옛 판 위에 새 판을 깔 때만, 판을 바꾸기 전에(서비스가 멈춘 동안) 자료 사본을 남겨요.
    let is_keep = |s: &Step| format!("{s:?}").starts_with("KeepDb");
    let steps = plan(&opts("0.1.1"), &running("0.1.0")).expect("계획");
    let keep = steps.iter().position(is_keep).expect("자료 사본 단계");
    let stop = position(&steps, |s| matches!(s, Step::StopService { .. }));
    let write = position(&steps, |s| matches!(s, Step::WriteCurrent { .. }));
    assert!(stop < keep && keep < write, "{:?}", kinds(&steps));
    assert!(must(&steps[keep]), "사본을 못 남기면 판을 바꾸지 않아요");
    let text = format!("{:?}", steps[keep]);
    assert!(
        text.contains("0.1.0") && text.contains("ProgramData"),
        "{text}"
    );
    // 데이터 폴더를 건드리는 `CopyFile`은 여전히 없어요.
    assert!(!steps
        .iter()
        .any(|s| matches!(s, Step::CopyFile { to, .. } if to.starts_with(d()))));
    // 같은 판 다시 설치 · 처음 설치 · 더 새 판이 깔린 PC에는 그 단계가 없어요.
    for found in [running("0.1.1"), Found::default(), running("0.1.2")] {
        let steps = plan(&opts("0.1.1"), &found).expect("계획");
        assert!(!steps.iter().any(is_keep), "{found:?}");
    }

    // 사본의 몸: DB가 없으면 아무것도 안 해요.
    const AT: i64 = 1_796_360_703_000;
    let tmp = tempfile::tempdir().expect("임시");
    assert_eq!(keep_db(tmp.path(), "0.1.0", AT).expect("없음"), None);
    assert!(!tmp.path().join("db").exists());
    // 있으면 `db/pre-install-<옛 판>-<때>/`에 있는 파일만 복사하고, 원본은 그대로예요.
    let db = tmp.path().join("db");
    fs::create_dir_all(&db).unwrap();
    fs::write(db.join("goodphone.sqlite"), b"main-1").unwrap();
    fs::write(db.join("goodphone.sqlite-wal"), b"wal-1").unwrap();
    let first = keep_db(tmp.path(), "0.1.0", AT)
        .expect("사본")
        .expect("폴더");
    assert_eq!(first, db.join("pre-install-0.1.0-20261204-140503"));
    assert_eq!(fs::read(first.join("goodphone.sqlite")).unwrap(), b"main-1");
    assert_eq!(
        fs::read(first.join("goodphone.sqlite-wal")).unwrap(),
        b"wal-1"
    );
    assert!(!first.join("goodphone.sqlite-shm").exists());
    assert_eq!(fs::read_dir(&first).unwrap().count(), 2);
    // 복사한 파일은 쓰기로 열어 디스크에 내려요(`config::sync_file`. 윈도우는 읽기로 연 파일을 내리면 '접근 거부'로
    // 실패해서 판 올리기가 늘 멈춰요. 점검 MFLOWOPS-2).
    let synced = synced_files();
    for name in ["goodphone.sqlite", "goodphone.sqlite-wal"] {
        assert!(synced.contains(&first.join(name)), "{name} 내리기");
    }
    assert_eq!(fs::read(db.join("goodphone.sqlite")).unwrap(), b"main-1");
    assert_eq!(fs::read(db.join("goodphone.sqlite-wal")).unwrap(), b"wal-1");
    // 다시 해도 앞의 사본을 덮어쓰지 않아요(때가 같아도 새 폴더예요).
    fs::write(db.join("goodphone.sqlite"), b"main-2").unwrap();
    fs::remove_file(db.join("goodphone.sqlite-wal")).unwrap();
    let second = keep_db(tmp.path(), "0.1.0", AT)
        .expect("사본")
        .expect("폴더");
    assert_ne!(second, first);
    assert_eq!(
        fs::read(second.join("goodphone.sqlite")).unwrap(),
        b"main-2"
    );
    assert!(!second.join("goodphone.sqlite-wal").exists());
    assert_eq!(fs::read(first.join("goodphone.sqlite")).unwrap(), b"main-1");
    let third = keep_db(tmp.path(), "0.1.0", AT + 1000)
        .expect("사본")
        .expect("폴더");
    assert_eq!(third, db.join("pre-install-0.1.0-20261204-140504"));
    // 판 글이 폴더 이름으로 쓸 수 없는 꼴이면 만들지 않아요.
    for bad in ["..", "0.1", r"0.1.0\x", "0.1.0/x", ""] {
        assert!(keep_db(tmp.path(), bad, AT).is_err(), "{bad:?}");
    }
}

/// `dir` 아래 `pre-install-…` 폴더들(이름 차례).
fn pre_installs(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = fs::read_dir(dir)
        .expect("읽기")
        .map(|e| e.expect("항목").path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("pre-install-"))
        })
        .collect();
    out.sort();
    out
}

#[test]
fn keep_db_cleans_up_and_keeps_newest_two() {
    // 점검 MFLOWOPS-2: 사본을 만들다 실패하면(디스크가 꽉 참 등) 반쯤 만든 사본 폴더를 지우고 실패를 돌려줘요.
    // 원본은 그대로예요.
    const AT: i64 = 1_796_360_703_000;
    let tmp = tempfile::tempdir().expect("임시");
    let db = tmp.path().join("db");
    fs::create_dir_all(&db).unwrap();
    fs::write(db.join("goodphone.sqlite"), b"main-1").unwrap();
    fs::write(db.join("goodphone.sqlite-wal"), b"wal-1").unwrap();
    let mut copies = 0;
    let err = keep_db_with(tmp.path(), "0.1.0", AT, &mut |from: &Path, to: &Path| {
        copies += 1;
        if copies == 2 {
            return Err(std::io::Error::other("꽉 참"));
        }
        fs::copy(from, to).map(|_| ())
    })
    .expect_err("두 번째 파일에서 실패");
    assert_eq!(err.to_string(), "꽉 참");
    assert_eq!(copies, 2);
    assert_eq!(pre_installs(&db), Vec::<PathBuf>::new(), "반쯤 만든 사본");
    assert_eq!(fs::read(db.join("goodphone.sqlite")).unwrap(), b"main-1");
    assert_eq!(fs::read(db.join("goodphone.sqlite-wal")).unwrap(), b"wal-1");

    // 점검 MSEC-3: 사본은 방금 만든 것까지 가장 새 둘만 남겨요. 되살리기의 `before-restore-…`·`restore-failed-…`와
    // 이름 꼴이 다른 폴더는 그대로 둬요.
    for keep in [
        "before-restore-20261201-040000",
        "restore-failed-20261202-040000",
        "pre-install-x",
    ] {
        fs::create_dir_all(db.join(keep)).unwrap();
    }
    let made: Vec<PathBuf> = (0..4)
        .map(|i| {
            keep_db(tmp.path(), "0.1.0", AT + i * 1000)
                .expect("사본")
                .expect("폴더")
        })
        .collect();
    let mut want = vec![made[2].clone(), made[3].clone(), db.join("pre-install-x")];
    want.sort();
    assert_eq!(pre_installs(&db), want);
    for keep in [
        "before-restore-20261201-040000",
        "restore-failed-20261202-040000",
    ] {
        assert!(db.join(keep).is_dir(), "{keep}");
    }
    // 같은 때에 두 번 만들면 뒤의 것(`-2`)이 더 새 것이에요.
    let same = keep_db(tmp.path(), "0.1.0", AT + 3000)
        .expect("사본")
        .expect("폴더");
    assert_eq!(same, db.join("pre-install-0.1.0-20261204-140506-2"));
    assert!(!made[2].exists() && made[3].exists());
    // 견주는 것은 판 이름이 아니라 때예요(글자 차례로는 0.0.9가 0.1.0보다 앞이에요).
    let x = keep_db(tmp.path(), "0.0.9", AT + 10_000)
        .expect("사본")
        .expect("폴더");
    let y = keep_db(tmp.path(), "0.1.0", AT + 11_000)
        .expect("사본")
        .expect("폴더");
    let mut want = vec![x, y, db.join("pre-install-x")];
    want.sort();
    assert_eq!(pre_installs(&db), want);
    assert_eq!(fs::read(db.join("goodphone.sqlite")).unwrap(), b"main-1");
}

#[test]
fn plan_refuses_zip_older_than_data() {
    // 마지막 검토 I5: 지운 뒤(`<P>\current` 없음) 옛 zip으로 다시 설치하면, 데이터를 더 새 판이 썼을 때 옛 판은
    // 켜지지 않아요(더 새 DB). 그래서 그만두고 드라이브의 가장 새 zip을 말해요.
    let data = |v: &str| Found {
        data_version: Some(v.to_string()),
        ..Found::default()
    };
    let err = plan(&opts("0.1.1"), &data("0.1.2")).expect_err("옛 zip");
    assert!(err.contains("새 zip"), "{err}");
    assert!(err.contains("드라이브의 가장 새 zip이 필요해요"), "{err}");
    assert!(err.contains("0.1.2"), "{err}");
    // 숫자로 견줘요(0.1.10 > 0.1.9).
    assert!(plan(&opts("0.1.9"), &data("0.1.10")).is_err());
    // 같거나 옛 데이터, 모르는 글이면 설치해요.
    for v in ["0.1.1", "0.1.0", "x", ""] {
        assert!(plan(&opts("0.1.1"), &data(v)).is_ok(), "{v}");
    }
    // 더 새 판이 깔려 있으면 파일은 그대로 두고 설정만 다시 걸어요(옛 판을 깔지 않아요).
    let mut keep = running("0.1.2");
    keep.data_version = Some("0.1.2".to_string());
    let steps = plan(&opts("0.1.1"), &keep).expect("설정만");
    assert!(!steps.iter().any(|s| matches!(s, Step::WriteCurrent { .. })));
}

#[test]
fn plan_refuses_while_deletes_are_pending() {
    // 점검 OPS-13: `지우기.cmd`가 지우다 만 파일은 윈도우가 다음에 켤 때 지워요. 그 전에 다시 설치하면 새로 깐 파일이
    // 지워지니, 계획을 세우지 않고 PC를 먼저 다시 시작하게 해요.
    let o = opts("0.1.0");
    let fresh = Found {
        pending_delete: true,
        ..Found::default()
    };
    let err = plan(&o, &fresh).expect_err("지우다 만 파일이 있으면 멈춰요");
    assert_eq!(
        err,
        "지우다 만 파일이 남아 있어요. PC를 한 번 다시 시작한 뒤 설치.cmd를 다시 실행해요"
    );
    assert!(err.contains("다시 시작한 뒤"), "{err}");
    // 이미 깔려 도는 PC의 메뉴 1도 같아요.
    let installed = Found {
        pending_delete: true,
        ..running("0.1.0")
    };
    assert_eq!(plan(&o, &installed), Err(err));
    // 없으면 계획은 그대로예요.
    let clean = Found {
        pending_delete: false,
        ..Found::default()
    };
    assert_eq!(plan(&o, &clean), plan(&o, &Found::default()));
    assert!(plan(&o, &clean).is_ok());
    assert!(!Found::default().pending_delete);
}

#[test]
fn pending_delete_only_under_our_dirs() {
    // 윈도우가 '다시 시작할 때 할 일'로 적어 둔 경로들(`PendingFileRenameOperations`: 옮길 것 · 옮길 곳이 번갈아 있고,
    // 지울 것은 옮길 곳이 빈 글이에요). 프로그램 폴더나 데이터 폴더 아래의 것이 하나라도 있으면 참이에요.
    let under = |entries: &[&str]| {
        let entries: Vec<String> = entries.iter().map(|e| e.to_string()).collect();
        pending_delete_under(&entries, &[&p(), &d()])
    };
    assert!(!under(&[]));
    assert!(!under(&["", ""]));
    assert!(under(&[
        r"\??\C:\Program Files\GoodphoneInventory\goodphone-server.exe",
        "",
    ]));
    // 폴더 자신, 더 깊은 곳, 데이터 폴더.
    assert!(under(&[r"\??\C:\Program Files\GoodphoneInventory", ""]));
    assert!(under(&[
        r"\??\C:\Program Files\GoodphoneInventory\versions\0.1.0\goodphone-server.exe",
        "",
    ]));
    assert!(under(&[
        r"\??\C:\ProgramData\GoodphoneInventory\db\goodphone.sqlite",
        "",
    ]));
    // 윈도우 경로는 큰·작은 글자를 가리지 않아요. 끝의 `\`도 괜찮아요.
    assert!(under(&[
        r"\??\c:\program files\goodphoneinventory\GOODPHONE-SERVER.EXE",
        "",
    ]));
    assert!(under(&[r"\??\C:\Program Files\GoodphoneInventory\", ""]));
    // 앞머리(`\??\`)가 없는 꼴, 옮길 곳(`!`로 시작)이 우리 폴더인 것도 봐요.
    assert!(under(&[
        r"C:\Program Files\GoodphoneInventory\current.txt",
        ""
    ]));
    assert!(under(&[
        r"\??\C:\Windows\Temp\new.tmp",
        r"!\??\C:\Program Files\GoodphoneInventory\goodphone-server.exe",
    ]));
    assert!(under(&[
        r"*1\??\C:\Program Files\GoodphoneInventory\current.txt",
        "",
    ]));
    // 다른 프로그램의 것은 아니에요(이름이 같은 글로 시작하는 옆 폴더도요).
    assert!(!under(&[r"\??\C:\Windows\Temp\abc.tmp", ""]));
    assert!(!under(&[
        r"\??\C:\Program Files\GoodphoneInventory2\goodphone-server.exe",
        "",
    ]));
    assert!(!under(&[r"\??\C:\Program Files", ""]));
    assert!(!under(&[
        r"\??\D:\Program Files\GoodphoneInventory\goodphone-server.exe",
        "",
    ]));
}

#[test]
fn pending_entries_splits_the_whole_value() {
    // 레지스트리 값(`REG_MULTI_SZ`, UTF-16LE)의 바이트: 지울 것은 옮길 곳이 빈 글이라 0이 두 번 이어져요. 거기서
    // 멈추지 않고 끝까지 읽어요(빈 글은 빼요).
    let bytes = |texts: &[&str]| -> Vec<u8> {
        let mut out = Vec::new();
        for t in texts {
            for unit in t.encode_utf16().chain(std::iter::once(0)) {
                out.extend_from_slice(&unit.to_le_bytes());
            }
        }
        out.extend_from_slice(&[0, 0]);
        out
    };
    let first = r"\??\C:\Windows\Temp\abc.tmp";
    let ours = r"\??\C:\Program Files\GoodphoneInventory\goodphone-server.exe";
    let moved = r"!\??\C:\Windows\Temp\한글.tmp";
    let value = bytes(&[first, "", ours, "", first, moved]);
    let entries = pending_entries(&value);
    assert_eq!(entries, [first, ours, first, moved]);
    assert!(pending_delete_under(&entries, &[&p(), &d()]));
    assert!(!pending_delete_under(
        &pending_entries(&bytes(&[first, "", first, moved])),
        &[&p(), &d()]
    ));
    // 빈 값 · 0만 있는 값 · 홀수 바이트(끝의 반쪽은 버려요).
    assert!(pending_entries(&[]).is_empty());
    assert!(pending_entries(&[0, 0, 0, 0]).is_empty());
    assert_eq!(pending_entries(&[b'a', 0, b'b', 0, 0, 0, b'c']), ["ab"]);
}

#[test]
fn server_start_writes_last_version() {
    // 서버는 켤 때마다 데이터 폴더에 자기 판을 써요(설치가 `Found.data_version`으로 읽어요).
    let ts = TestServer::start_with(Opts::default());
    let d = ts.state.cfg.data_dir.clone();
    assert_eq!(
        fs::read_to_string(d.join(LAST_VERSION_FILE)).expect("last-version"),
        server_version()
    );
    assert_eq!(read_last_version(&d).as_deref(), Some(server_version()));
    assert!(!d.join("last-version.tmp").exists(), "한 번에 바꿔요");
    // 다른 판이 쓴 것도 다시 켜면 이 판으로 바뀌어요.
    fs::write(d.join(LAST_VERSION_FILE), "9.9.9").unwrap();
    assert_eq!(read_last_version(&d).as_deref(), Some("9.9.9"));
    let ts = ts.restart();
    assert_eq!(read_last_version(&d).as_deref(), Some(server_version()));
    // 못 써도 켜고 로그에 남겨요.
    let tmp = tempfile::tempdir().unwrap();
    fs::create_dir_all(tmp.path().join(LAST_VERSION_FILE).join("x")).unwrap();
    let ts2 = TestServer::start_with(Opts {
        data_dir: Some(tmp.path().to_path_buf()),
        ..Opts::default()
    });
    assert!(
        ts2.log.lines().iter().any(|l| l.contains("last_version")),
        "{:?}",
        ts2.log.lines()
    );
    assert_eq!(read_last_version(tmp.path()), None);
    drop(ts);
}

#[test]
fn cloudflared_task_only_when_present() {
    let found = Found {
        cloudflared_service: true,
        cloudflared_exe: Some(PathBuf::from(r"C:\cf\cloudflared.exe")),
        ..Found::default()
    };
    let steps = plan(&opts("0.1.0"), &found).expect("계획");
    let fa = position(&steps, |s| matches!(s, Step::FailureActions { .. }));
    assert_eq!(
        steps[fa],
        Step::FailureActions {
            name: "Cloudflared".to_string(),
            restart_ms: [5000, 10000, 30000],
            reset_s: 86400,
        }
    );
    let create = create_line(&steps).expect("/Create");
    assert_eq!(
        *create,
        vec![
            "/Create".to_string(),
            "/TN".to_string(),
            CF_TASK.to_string(),
            "/TR".to_string(),
            task_command(),
            "/SC".to_string(),
            "DAILY".to_string(),
            "/ST".to_string(),
            "05:20".to_string(),
            "/RU".to_string(),
            "SYSTEM".to_string(),
            "/RL".to_string(),
            "HIGHEST".to_string(),
            "/F".to_string(),
        ]
    );
    assert!(task_command().contains("cloudflared-update --data-dir"));
    assert!(!kinds(&steps).contains(&"CloudflaredInstall".to_string()));
    let steps = plan(&opts("0.1.0"), &Found::default()).expect("계획");
    assert!(create_line(&steps).is_none());
    assert!(!steps
        .iter()
        .any(|s| matches!(s, Step::FailureActions { .. })));
    let delete: Vec<&Step> = steps
        .iter()
        .filter(|s| matches!(s, Step::Run { program, .. } if program == "schtasks"))
        .collect();
    assert_eq!(
        delete,
        vec![&Step::Run {
            program: "schtasks".to_string(),
            args: vec![
                "/Delete".to_string(),
                "/TN".to_string(),
                CF_TASK.to_string(),
                "/F".to_string(),
            ],
            must: false,
        }]
    );
    assert!(says(&steps).iter().any(|s| s.contains("연결 프로그램")));
}

#[cfg(not(windows))]
#[test]
fn install_refuses_off_windows() {
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("install")
        .output()
        .expect("install");
    assert_eq!(out.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&out.stderr).contains("윈도우에서만"));
}

/// 윈도우 프로그램이 명령 줄을 나누는 규칙(따옴표 안의 빈칸은 나누지 않아요. 따옴표 앞 `\`는 짝으로 줄어요).
fn split_command_line(line: &str) -> Vec<String> {
    let (mut args, mut cur) = (Vec::new(), String::new());
    let (mut quoted, mut started, mut slashes) = (false, false, 0usize);
    for c in line.chars() {
        if c == '\\' {
            slashes += 1;
            continue;
        }
        if c == '"' {
            cur.push_str(&"\\".repeat(slashes / 2));
            if slashes % 2 == 1 {
                cur.push('"');
            } else {
                quoted = !quoted;
            }
            started = true;
            slashes = 0;
            continue;
        }
        cur.push_str(&"\\".repeat(slashes));
        slashes = 0;
        if (c == ' ' || c == '\t') && !quoted {
            if started || !cur.is_empty() {
                args.push(std::mem::take(&mut cur));
            }
            started = false;
        } else {
            cur.push(c);
        }
    }
    cur.push_str(&"\\".repeat(slashes));
    if started || !cur.is_empty() {
        args.push(cur);
    }
    args
}

#[test]
fn cf_task_quotes_path() {
    // 마지막 검토 M10: `<P>`(Program Files)에 빈칸이 있어도 SYSTEM 예약 작업의 /TR이 exe 하나와 인자 셋으로
    // 나뉘어야 해요. schtasks의 /TR은 261자까지예요.
    let exe = p().join("cfupdate").join("goodphone-server.exe");
    assert!(
        exe.display().to_string().contains(' '),
        "시험 P에 빈칸이 있어야 해요"
    );
    for found in [
        Found {
            cloudflared_service: true,
            ..Found::default()
        },
        Found {
            cloudflared_service: true,
            ..running("0.1.0")
        },
    ] {
        let steps = plan(&opts("0.1.1"), &found).expect("계획");
        let create = create_line(&steps).expect("/Create");
        let tr = &create[create.iter().position(|a| a == "/TR").expect("/TR") + 1];
        assert!(
            tr.chars().count() <= 261,
            "/TR이 {}자예요",
            tr.chars().count()
        );
        assert_eq!(
            split_command_line(tr),
            [
                exe.display().to_string(),
                "cloudflared-update".to_string(),
                "--data-dir".to_string(),
                d().display().to_string(),
            ],
            "{tr}"
        );
    }
}
