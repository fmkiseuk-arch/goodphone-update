//! 설치(설계 11-1, 계획 3b Task 3): 무엇을 어떤 차례로 할지(`plan` → `Vec<Step>`)를 정하는 순수 함수예요. 모든
//! OS에서 시험하고, 윈도우에서는 `run::run_plan`이 그 계획을 실행만 해요. 데이터 폴더(`<D>`) 안은 어떤 단계도
//! 지우거나 덮지 않아요(폴더 만들기와 권한만).

pub mod run;

use crate::ids;
use crate::launcher::{service_command_line, SERVICE_NAME};
use crate::update::fetch::EXE_NAME;
use std::fmt;
use std::fs;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};

/// `%ProgramFiles%`·`%ProgramData%` 아래 폴더 이름.
pub const DIR_NAME: &str = "GoodphoneInventory";
/// 서비스 표시 이름.
pub const DISPLAY_NAME: &str = "굳폰 재고 서버";
/// 서비스 설명.
pub const DESCRIPTION: &str = "굳폰 재고 서버(127.0.0.1:47180). 멈추면 저절로 다시 시작해요.";
/// `cloudflared` 업데이트 예약 작업 이름.
pub const CF_TASK: &str = r"\GoodphoneInventory\cloudflared-update";
/// 설치 계획의 마지막 줄(연결 프로그램까지 됐을 때).
pub const DONE_LINE: &str = "다 됐어요. 설치 화면을 ⑤까지 한 뒤 PC를 한 번 다시 시작해 주세요.";
/// 연결 프로그램을 건너뛰었을 때의 마지막 줄(`DONE_LINE` 대신).
pub const NO_TUNNEL_LINE: &str = "아직 끝이 아니에요. 연결 프로그램(cloudflared)이 연결되지 않아 밖에서는 닿지 않아요. 안내서 3절을 한 뒤 설치.cmd를 다시 실행해 메뉴 1(다시 설치)을 골라요.";
/// 가상 서비스 계정.
const VIRTUAL_ACCOUNT: &str = r"NT SERVICE\GoodphoneInventory";
/// 클라우드플레어가 만드는 연결 프로그램 서비스.
const CF_SERVICE: &str = crate::ops::win::CLOUDFLARED_SERVICE;
/// 서비스가 멈추면 다시 시작하기까지(첫째·둘째·셋째 뒤로 되풀이).
const RESTART_MS: [u32; 3] = [5000, 10000, 30000];
/// 하루 멀쩡하면 실패 횟수를 처음부터.
const RESET_S: u32 = 86_400;
/// 서비스·서버를 기다리는 시간.
const WAIT_S: u32 = 60;
/// 앱 API 주소.
const LISTEN: SocketAddr = SocketAddr::new(std::net::IpAddr::V4(Ipv4Addr::LOCALHOST), 47180);
/// 설치 화면 주소.
pub const SETUP_BASE: &str = "http://127.0.0.1:47181/";

/// 서비스 계정.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Account {
    /// `NT SERVICE\GoodphoneInventory`.
    Virtual,
    LocalSystem,
}

/// 기본 계정. 윈도우 끝에서 끝 시험이 가상 계정으로 안 돌면 이 한 줄을 `LocalSystem`으로 바꿔요.
pub const DEFAULT_ACCOUNT: Account = Account::Virtual;

/// 클라우드플레어 터널 토큰. `Debug`에 글을 찍지 않아요.
#[derive(Clone, PartialEq)]
pub struct CfToken(String);

impl CfToken {
    /// 토큰 글(연결 프로그램 등록에만 써요).
    #[cfg_attr(not(windows), allow(dead_code))]
    pub(crate) fn secret(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for CfToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("CfToken(<hidden>)")
    }
}

/// 토큰 모양 `^[A-Za-z0-9_=+/-]{40,4096}$`.
fn token_shape(t: &str) -> bool {
    (40..=4096).contains(&t.len())
        && t.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'=' | b'+' | b'/' | b'-'))
}

/// 붙여 넣은 글에서 토큰: `cloudflared.exe service install <토큰>`(따옴표·경로가 붙어도 돼요) 또는 토큰만.
pub fn cf_token_from_paste(line: &str) -> Option<CfToken> {
    let words: Vec<&str> = line.split_whitespace().collect();
    let token = match words.as_slice() {
        [only] => *only,
        [.., exe, service, install, token] => {
            let name = exe
                .trim_matches('"')
                .rsplit(['\\', '/'])
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();
            let is_cf = name == "cloudflared" || name == "cloudflared.exe";
            if !is_cf
                || !service.eq_ignore_ascii_case("service")
                || !install.eq_ignore_ascii_case("install")
            {
                return None;
            }
            *token
        }
        _ => return None,
    };
    token_shape(token).then(|| CfToken(token.to_string()))
}

/// 설치 선택.
#[derive(Clone, Debug)]
pub struct InstallOpts {
    /// 복사할 exe(지금 도는 exe).
    pub source_exe: PathBuf,
    /// 그 exe의 판.
    pub version: String,
    pub program_dir: PathBuf,
    pub data_dir: PathBuf,
    pub account: Account,
    /// 끝나면 설치 화면을 열지.
    pub open_setup: bool,
    /// 연결 프로그램을 등록할 토큰(`설치.cmd`가 물어요).
    pub cf_token: Option<CfToken>,
}

/// 이 PC에서 찾은 것.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Found {
    pub service: bool,
    pub service_running: bool,
    /// `<P>/current`의 판.
    pub current: Option<String>,
    pub cloudflared_service: bool,
    /// `Cloudflared` 서비스의 `ImagePath`에서 꺼낸 exe.
    pub cloudflared_exe: Option<PathBuf>,
    /// 클라우드플레어 설치 파일이 둔 exe.
    pub cloudflared_installed: Option<PathBuf>,
    /// `<D>\last-version`: 데이터 폴더를 마지막으로 켠 판.
    pub data_version: Option<String>,
    /// 윈도우가 다음에 켤 때 지우려고 적어 둔 것 가운데 프로그램 폴더나 데이터 폴더 아래의 것이 있어요(`지우기.cmd`가
    /// 지우다 만 파일).
    pub pending_delete: bool,
}

/// 지우다 만 파일이 남아 있을 때 설치를 그만두며 하는 말(점검 OPS-13).
pub const PENDING_DELETE_LINE: &str =
    "지우다 만 파일이 남아 있어요. PC를 한 번 다시 시작한 뒤 설치.cmd를 다시 실행해요";

/// 레지스트리의 `PendingFileRenameOperations` 값(`REG_MULTI_SZ`, UTF-16LE 바이트)을 글들로 풀어요. 옮길 것과 옮길
/// 곳이 번갈아 있고 지울 것의 옮길 곳은 빈 글이라(0이 두 번 이어져요), 거기서 멈추지 않고 값 끝까지 0에서 끊어요.
/// 빈 글은 빼요.
pub fn pending_entries(bytes: &[u8]) -> Vec<String> {
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    units
        .split(|unit| *unit == 0)
        .filter(|part| !part.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}

/// 윈도우가 '다시 시작할 때 할 일'로 적어 둔 경로들(`PendingFileRenameOperations`의 글들) 가운데 `dirs`의 폴더
/// 자신이나 그 아래의 것이 하나라도 있으면 참이에요. 경로는 `\??\C:\…` 꼴이고(옮길 곳은 앞에 `!`가 더 붙기도 해요),
/// 지울 것의 옮길 곳은 빈 글이에요. 큰·작은 글자는 가리지 않아요.
pub fn pending_delete_under(entries: &[String], dirs: &[&Path]) -> bool {
    let clean = |text: &str| {
        // 앞의 표시(`!`, `*1` 같은 것)와 `\??\`를 떼요.
        let text = match text.find(r"\??\") {
            Some(at) if at <= 3 => &text[at + 4..],
            _ => text.strip_prefix('!').unwrap_or(text),
        };
        text.trim_end_matches('\\').to_lowercase()
    };
    let dirs: Vec<String> = dirs
        .iter()
        .map(|dir| clean(&dir.to_string_lossy()))
        .filter(|dir| !dir.is_empty())
        .collect();
    entries.iter().map(|e| clean(e)).any(|entry| {
        dirs.iter().any(|dir| {
            entry
                .strip_prefix(dir.as_str())
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
        })
    })
}

/// 서비스 설정 값.
#[derive(Clone, Debug, PartialEq)]
pub struct ServiceSpec {
    pub name: String,
    pub display: String,
    pub description: String,
    pub command_line: String,
    /// `None` = LocalSystem.
    pub account: Option<String>,
    pub delayed_auto: bool,
    pub restart_ms: [u32; 3],
    pub reset_s: u32,
    pub failure_flag: bool,
    pub sid_unrestricted: bool,
    pub preshutdown_ms: u32,
}

/// 설치·지우기 계획의 한 단계.
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    /// 콘솔에 한 줄.
    Say(String),
    StopService {
        name: String,
        wait_s: u32,
    },
    MkDir(PathBuf),
    /// 임시 이름으로 복사한 뒤 이름 바꾸기.
    CopyFile {
        from: PathBuf,
        to: PathBuf,
    },
    /// `<program_dir>/current`에 판을 써요.
    WriteCurrent {
        program_dir: PathBuf,
        version: String,
    },
    /// 없으면 만들고 있으면 설정을 맞춰요.
    EnsureService(ServiceSpec),
    FailureActions {
        name: String,
        restart_ms: [u32; 3],
        reset_s: u32,
    },
    Run {
        program: String,
        args: Vec<String>,
        must: bool,
    },
    StartService {
        name: String,
        wait_s: u32,
    },
    WaitHello {
        listen: SocketAddr,
        wait_s: u32,
    },
    OpenBrowser(String),
    /// `staging\` 안을 비워요. `all`이면 `switch-request.json`·`launcher-state.json`도.
    ClearUpdateState {
        program_dir: PathBuf,
        all: bool,
    },
    /// `<exe> service install <토큰>`.
    CloudflaredInstall {
        exe: PathBuf,
        token: CfToken,
    },
    /// 서비스를 지워요(없으면 넘어가요).
    DeleteService(String),
    /// 폴더를 지워요(못 지우는 파일은 다시 시작할 때 지워요).
    RemoveDir(PathBuf),
    /// 옛 판(`from`) 위에 새 판을 깔 때, 판을 바꾸기 직전(서비스가 멈춘 동안)에 서버 DB 파일들의 사본을
    /// `<data_dir>/db/pre-install-<from>-<때>/`에 남겨요(몸은 `keep_db`). 새 판이 켜지지 않을 때 손으로 되돌릴
    /// 원본이에요(점검 OPS-2). 데이터 폴더의 파일이라 `CopyFile`이 아니에요.
    KeepDb {
        data_dir: PathBuf,
        from: String,
    },
}

/// 설치 화면 주소. 한 번 열쇠가 있으면 `?k.<열쇠>`를 붙여요(그 화면이 주소에서 열쇠를 지워요). `=`를 쓰지 않는 까닭은
/// `browser_arg`와 같아요(화면은 옛 꼴 `?k=<열쇠>`도 받아요).
pub fn setup_url(key: Option<&str>) -> String {
    match key {
        Some(key) => format!("{SETUP_BASE}?k.{key}"),
        None => SETUP_BASE.to_string(),
    }
}

/// `explorer.exe`에 그대로(`raw_arg`) 넘기는 주소 글: 큰따옴표로 감싸요. explorer.exe는 따옴표 밖의 `=`와 `,`를 칸
/// 나눔표로 봐서, 그냥 주면 브라우저 대신 폴더 창을 열어요(설치 전 점검 WINREAL-1). 주소 안에는 큰따옴표가 없어요.
pub fn browser_arg(url: &str) -> String {
    format!("\"{url}\"")
}

/// 지우기 계획: 서비스 멈추고 지우기 → 예약 작업 지우기 → (고르면) 연결 프로그램 서비스 지우기 → 프로그램 폴더
/// 지우기 → (고르면) 데이터 폴더 지우기. 데이터 폴더는 고르지 않으면 남겨요.
pub fn uninstall_plan(
    program_dir: &Path,
    data_dir: &Path,
    delete_data: bool,
    remove_cloudflared: bool,
    f: &Found,
) -> Vec<Step> {
    let mut steps = Vec::new();
    if f.service {
        steps.push(Step::StopService {
            name: SERVICE_NAME.to_string(),
            wait_s: WAIT_S,
        });
        steps.push(Step::DeleteService(SERVICE_NAME.to_string()));
    }
    steps.push(run("schtasks", &["/Delete", "/TN", CF_TASK, "/F"], false));
    if remove_cloudflared {
        match &f.cloudflared_exe {
            // 클라우드플레어 문서의 지우는 명령: 서비스만 지우고 프로그램 파일은 남아요.
            Some(exe) => steps.push(Step::Run {
                program: text(exe),
                args: vec!["service".to_string(), "uninstall".to_string()],
                must: false,
            }),
            None => steps.push(Step::Say(
                "연결 프로그램을 찾지 못했어요. 이미 지워졌을 수 있어요".to_string(),
            )),
        }
    }
    steps.push(Step::RemoveDir(program_dir.to_path_buf()));
    if delete_data {
        steps.push(Step::RemoveDir(data_dir.to_path_buf()));
        steps.push(Step::Say("다 지웠어요.".to_string()));
    } else {
        // 여기서 지우거나 지울지 묻지 않아요. 진짜 서버도 다시 설치하기 전에 지우기.cmd를 쓰고, 열쇠가 여기에만 있을 수도
        // 있어요(설치 전 점검 SECPRIV-1).
        steps.push(Step::Say(format!(
            "데이터 폴더({})는 남겨 뒀어요. 이 안에 손님 접수(주민번호·계좌)와 그것을 여는 열쇠가 있어요. 이 PC에 다시 설치할 거면 그대로 둬요. 이 PC를 더는 재고 서버로 쓰지 않으면, 새 서버에서 예전 접수의 손님 이름이 보이는지 확인한 뒤 이 폴더를 지우고 휴지통을 비워요.",
            text(data_dir)
        )));
    }
    steps
}

/// `설치.cmd` 메뉴의 고름.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuChoice {
    /// 1: 다시 설치(고치기·업데이트).
    Reinstall,
    /// 2: 연결 다시 하기(`setup-key`).
    Rekey,
    /// 3: 받은 백업으로 되살리기.
    Restore,
    /// 엔터·그 밖: 그만.
    Quit,
}

/// 메뉴 번호 한 줄(앞뒤 빈칸 무시): `1`·`2`·`3`, 그 밖은 그만.
pub fn menu_choice(line: &str) -> MenuChoice {
    match line.trim() {
        "1" => MenuChoice::Reinstall,
        "2" => MenuChoice::Rekey,
        "3" => MenuChoice::Restore,
        _ => MenuChoice::Quit,
    }
}

/// 예/아니요 한 줄: `y`·`Y`·`예`·`네`만 예.
pub fn yes_choice(line: &str) -> bool {
    matches!(line.trim(), "y" | "Y" | "예" | "네")
}

/// 창에 붙여 넣은 폴더 한 줄('경로로 복사'는 따옴표로 감싸요): 앞뒤 빈칸과 감싼 따옴표 한 쌍을 빼요. 비면 `None`.
pub fn folder_from_input(line: &str) -> Option<PathBuf> {
    let t = line.trim();
    let t = t
        .strip_prefix('"')
        .and_then(|rest| rest.strip_suffix('"'))
        .unwrap_or(t)
        .trim();
    (!t.is_empty()).then(|| PathBuf::from(t))
}

/// 실패하면 멈추는 단계인지(아니면 `(건너뜀)`).
pub fn must(step: &Step) -> bool {
    match step {
        Step::Run { must, .. } => *must,
        Step::Say(_)
        | Step::OpenBrowser(_)
        | Step::FailureActions { .. }
        | Step::CloudflaredInstall { .. } => false,
        _ => true,
    }
}

/// 윈도우의 기본 폴더 (`%ProgramFiles%\GoodphoneInventory`, `%ProgramData%\GoodphoneInventory`).
pub fn default_dirs() -> Result<(PathBuf, PathBuf), String> {
    if !cfg!(windows) {
        return Err("윈도우에서만 돼요".to_string());
    }
    let var = |name: &str| {
        std::env::var_os(name)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .ok_or_else(|| format!("{name} 환경 변수가 없어요"))
    };
    Ok((
        var("ProgramFiles")?.join(DIR_NAME),
        var("ProgramData")?.join(DIR_NAME),
    ))
}

/// 윈도우 명령 줄에 쓰는 exe 이름(시작 프로그램·예약 작업 사본).
fn windows_exe() -> String {
    format!("{EXE_NAME}.exe")
}

/// 이 OS의 exe 파일 이름(판 폴더·시작 프로그램·사본).
fn exe_file() -> String {
    format!("{EXE_NAME}{}", std::env::consts::EXE_SUFFIX)
}

fn text(p: &Path) -> String {
    p.display().to_string()
}

/// 서비스 설정 값.
pub fn service_spec(o: &InstallOpts) -> Result<ServiceSpec, String> {
    let command_line = service_command_line(
        &text(&o.program_dir.join(windows_exe())),
        &text(&o.program_dir),
        &text(&o.data_dir),
    )?;
    Ok(ServiceSpec {
        name: SERVICE_NAME.to_string(),
        display: DISPLAY_NAME.to_string(),
        description: DESCRIPTION.to_string(),
        command_line,
        account: match o.account {
            Account::Virtual => Some(VIRTUAL_ACCOUNT.to_string()),
            Account::LocalSystem => None,
        },
        delayed_auto: true,
        restart_ms: RESTART_MS,
        reset_s: RESET_S,
        failure_flag: true,
        sid_unrestricted: true,
        preshutdown_ms: 40_000,
    })
}

/// 데이터 폴더 권한(`icacls` 인자): 물려받은 권한을 끊고 SYSTEM·관리자 모두, 서비스 계정 고치기만. SID로 써서
/// 한국어 윈도우에서도 돼요.
pub fn acl_args(data_dir: &Path, account: Account) -> Vec<String> {
    let mut args = vec![
        text(data_dir),
        "/inheritance:r".to_string(),
        "/grant:r".to_string(),
        "*S-1-5-18:(OI)(CI)F".to_string(),
        "*S-1-5-32-544:(OI)(CI)F".to_string(),
    ];
    if account == Account::Virtual {
        args.push(format!("{VIRTUAL_ACCOUNT}:(OI)(CI)M"));
    }
    args
}

/// 예약 작업이 부르는 사본 폴더 권한: 물려받은 권한을 끊고 SYSTEM·관리자 모두, 사용자 읽기·실행만(서비스
/// 계정은 못 고쳐요).
pub fn cfupdate_acl_args(cfupdate_dir: &Path) -> Vec<String> {
    vec![
        text(cfupdate_dir),
        "/inheritance:r".to_string(),
        "/grant:r".to_string(),
        "*S-1-5-18:(OI)(CI)F".to_string(),
        "*S-1-5-32-544:(OI)(CI)F".to_string(),
        "*S-1-5-32-545:(OI)(CI)RX".to_string(),
    ]
}

/// Defender 검사 예외(이 프로그램의 하나뿐인 PowerShell). 경로에 `'`가 있으면 `None`.
pub fn defender_args(program_dir: &Path, data_dir: &Path) -> Option<Vec<String>> {
    let (p, d) = (text(program_dir), text(data_dir));
    if p.contains('\'') || d.contains('\'') {
        return None;
    }
    Some(vec![
        "-NoProfile".to_string(),
        "-NonInteractive".to_string(),
        "-Command".to_string(),
        format!("Add-MpPreference -ExclusionPath '{p}','{d}'"),
    ])
}

/// 남은 업데이트 상태를 비워요: `<P>\staging\` 안 모두(폴더는 남겨요), `all`이면 `switch-request.json`·
/// `launcher-state.json`도. 없는 것은 넘어가요. 데이터 폴더와 DB는 건드리지 않아요.
pub fn clear_update_state(program_dir: &Path, all: bool) -> io::Result<()> {
    let staging = program_dir.join("staging");
    match fs::read_dir(&staging) {
        Ok(list) => {
            for entry in list {
                let entry = entry?;
                let path = entry.path();
                if entry.file_type()?.is_dir() {
                    fs::remove_dir_all(&path)?;
                } else {
                    fs::remove_file(&path)?;
                }
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    if all {
        for name in ["switch-request.json", "launcher-state.json"] {
            match fs::remove_file(program_dir.join(name)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
    }
    Ok(())
}

/// 서버 DB 파일과 그 곁 파일(`restore.rs`의 것과 같아요).
const DB_FILES: [&str; 3] = [
    "goodphone.sqlite",
    "goodphone.sqlite-wal",
    "goodphone.sqlite-shm",
];

/// `Step::KeepDb`의 몸: `<data_dir>/db`의 서버 DB 파일들(있는 것만)을 `db/pre-install-<from>-<한국 때>/`에 복사해요
/// → 그 폴더. DB가 없으면 아무것도 만들지 않고 `None`이에요. 원본은 읽기만 해요. 같은 이름의 폴더가 이미 있으면
/// 덮어쓰지 않고 `-2`·`-3`…을 붙여요. 서버가 멈춘 동안에만 불러요(도는 동안의 파일 복사는 온전하지 않아요).
/// 복사가 실패하면 만든 폴더를 지워요. 다 되면 `pre-install-…` 사본은 방금 것까지 가장 새 둘만 남겨요.
pub fn keep_db(data_dir: &Path, from: &str, now_ms: i64) -> io::Result<Option<PathBuf>> {
    keep_db_with(data_dir, from, now_ms, &mut |src: &Path, to: &Path| {
        fs::copy(src, to)?;
        // 쓰기로 열어 내려요(윈도우는 읽기로 연 파일을 내리면 '접근 거부'예요. 점검 MFLOWOPS-2).
        crate::config::sync_file(to)
    })
}

/// `keep_db`의 몸. `copy`가 파일 하나를 복사해요(시험이 실패를 넣어요).
pub fn keep_db_with(
    data_dir: &Path,
    from: &str,
    now_ms: i64,
    copy: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> io::Result<Option<PathBuf>> {
    if ids::version_triplet(from).is_none() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "판 모양"));
    }
    let db_dir = data_dir.join("db");
    if !db_dir.join(DB_FILES[0]).is_file() {
        return Ok(None);
    }
    let base = format!("pre-install-{from}-{}", crate::ops::kst_stamp(now_ms));
    let mut dest = db_dir.join(&base);
    let mut n = 1;
    loop {
        match fs::create_dir(&dest) {
            Ok(()) => break,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && n < 100 => {
                n += 1;
                dest = db_dir.join(format!("{base}-{n}"));
            }
            Err(e) => return Err(e),
        }
    }
    // 복사하다 실패하면(디스크가 꽉 참 등) 반쯤 만든 사본은 지우고 실패를 돌려줘요(남은 자리를 차지하지 않게.
    // 점검 MFLOWOPS-2).
    let copied = DB_FILES.iter().try_for_each(|name| {
        let src = db_dir.join(name);
        if src.is_file() {
            copy(&src, &dest.join(name))?;
        }
        Ok(())
    });
    if let Err(e) = copied {
        let _ = fs::remove_dir_all(&dest);
        return Err(e);
    }
    prune_pre_install(&db_dir, &dest);
    Ok(Some(dest))
}

/// 판을 올리기 전 자료 사본(`pre-install-…`)을 남겨 두는 수(방금 만든 것까지). 손으로 메뉴 1을 할 때마다 DB가
/// 통째로 하나씩 쌓이지 않게 더 옛 것은 지워요(점검 MFLOWOPS-2 · MSEC-3).
const PRE_INSTALL_KEEP: usize = 2;

/// `pre-install-<판>-<한국 때>[-<n>]` → (때, n). 꼴이 다르면 `None`(그 폴더는 건드리지 않아요).
fn pre_install_order(name: &str) -> Option<(String, u32)> {
    let (from, rest) = name.strip_prefix("pre-install-")?.split_once('-')?;
    ids::version_triplet(from)?;
    let (stamp, tail) = rest.split_at_checked(15)?;
    let b = stamp.as_bytes();
    if b[8] != b'-' || !b[..8].iter().chain(&b[9..]).all(u8::is_ascii_digit) {
        return None;
    }
    let n = match tail {
        "" => 1,
        tail => tail.strip_prefix('-')?.parse().ok()?,
    };
    Some((stamp.to_string(), n))
}

/// `db_dir`의 `pre-install-…` 폴더 가운데 방금 만든 `made`와 그다음 새 것들만 남겨 `PRE_INSTALL_KEEP`개로 맞춰요.
/// 새것·옛것은 이름의 때로 견줘요(판 글자 차례가 아니에요). 되살리기의 `before-restore-…`·`restore-failed-…`는
/// 건드리지 않아요. 못 지워도 사본은 이미 남았으니 그대로 가요.
fn prune_pre_install(db_dir: &Path, made: &Path) {
    let Ok(entries) = fs::read_dir(db_dir) else {
        return;
    };
    let mut older: Vec<((String, u32), PathBuf)> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()) && e.path() != made)
        .filter_map(|e| Some((pre_install_order(e.file_name().to_str()?)?, e.path())))
        .collect();
    older.sort();
    let extra = older.len().saturating_sub(PRE_INSTALL_KEEP - 1);
    for (_, path) in older.into_iter().take(extra) {
        let _ = fs::remove_dir_all(path);
    }
}

fn run(program: &str, args: &[&str], must: bool) -> Step {
    Step::Run {
        program: program.to_string(),
        args: args.iter().map(|a| a.to_string()).collect(),
        must,
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    a == b || text(a).eq_ignore_ascii_case(&text(b))
}

/// 설치 계획. 같은 입력이면 늘 같은 계획이에요.
pub fn plan(o: &InstallOpts, f: &Found) -> Result<Vec<Step>, String> {
    let new = ids::version_triplet(&o.version)
        .ok_or_else(|| format!("판 모양이 틀려요: {}", o.version))?;
    // 지우다 만 파일은 윈도우가 다음에 켤 때 지워요. 지금 깔면 새 파일이 그때 지워지니 먼저 다시 시작하게 해요.
    if f.pending_delete {
        return Err(PENDING_DELETE_LINE.to_string());
    }
    let p = &o.program_dir;
    let d = &o.data_dir;
    let spec = service_spec(o)?;
    let mut steps = Vec::new();
    // 1. 이미 더 새 판이 있으면 파일은 그대로(DB가 더 새 표 버전이면 옛 판이 켜지지 않아요).
    let newer_installed = f
        .current
        .as_deref()
        .and_then(|c| ids::version_triplet(c).map(|t| (c, t)))
        .filter(|(_, t)| *t > new);
    let upgrade = newer_installed.is_none();
    // 지운 뒤(`current` 없음) 옛 zip으로 다시 설치: 데이터를 더 새 판이 썼으면 옛 판은 그 DB를 열지 않아요(다시
    // 시작만 되풀이해요). 그래서 그만두고 가장 새 zip을 말해요.
    let data_newer = f
        .data_version
        .as_deref()
        .and_then(|v| ids::version_triplet(v).map(|t| (v, t)))
        .filter(|(_, t)| *t > new);
    if let (true, Some((dv, _))) = (upgrade, data_newer) {
        return Err(format!(
            "이 PC의 데이터는 더 새 판({dv})이 쓰던 것이라 이 zip({})으로는 서버가 켜지지 않아요. 드라이브의 가장 새 zip이 필요해요. 드라이브 [재고 서버 업데이트]에서 가장 새 zip을 받아 그 안의 설치.cmd를 실행해요.",
            o.version
        ));
    }
    if let Some((cur, _)) = newer_installed {
        steps.push(Step::Say(format!(
            "이미 더 새 판({cur})이 깔려 있어서 파일은 그대로 두고 설정만 다시 걸어요"
        )));
    }
    // 2. 시작 프로그램 exe가 잠겨 있지 않게 멈추고(멈춰 있어도: 다시 시작을 되풀이하는 중일 수 있어요), 남은
    // 업데이트 상태를 비워요.
    if f.service {
        steps.push(Step::StopService {
            name: SERVICE_NAME.to_string(),
            wait_s: WAIT_S,
        });
    }
    steps.push(Step::ClearUpdateState {
        program_dir: p.clone(),
        all: upgrade,
    });
    // 3. 파일.
    if upgrade {
        let vdir = p.join("versions").join(&o.version);
        steps.push(Step::MkDir(p.clone()));
        steps.push(Step::MkDir(vdir.clone()));
        steps.push(Step::CopyFile {
            from: o.source_exe.clone(),
            to: vdir.join(exe_file()),
        });
        let launcher_exe = p.join(exe_file());
        if !same_path(&o.source_exe, &launcher_exe) {
            steps.push(Step::CopyFile {
                from: o.source_exe.clone(),
                to: launcher_exe,
            });
        }
        // 지금 깔린 판이 더 옛 판이면(같은 판 다시 설치·처음 설치는 아니에요) 판을 바꾸기 전에 자료 사본을 남겨요.
        let older_installed = f
            .current
            .as_deref()
            .and_then(ids::version_triplet)
            .filter(|t| *t < new);
        if let Some((a, b, c)) = older_installed {
            steps.push(Step::KeepDb {
                data_dir: d.clone(),
                from: format!("{a}.{b}.{c}"),
            });
        }
        steps.push(Step::WriteCurrent {
            program_dir: p.clone(),
            version: o.version.clone(),
        });
    }
    // 4. 데이터 폴더, 서비스, 권한(가상 계정 이름은 서비스를 만든 뒤부터 풀려요).
    steps.push(Step::MkDir(d.clone()));
    steps.push(Step::EnsureService(spec));
    steps.push(Step::Run {
        program: "icacls".to_string(),
        args: acl_args(d, o.account),
        must: true,
    });
    if o.account == Account::Virtual {
        steps.push(Step::Run {
            program: "icacls".to_string(),
            args: vec![
                text(p),
                "/grant".to_string(),
                format!("{VIRTUAL_ACCOUNT}:(OI)(CI)M"),
            ],
            must: true,
        });
    }
    // 5. 예약 작업이 부르는 잠근 사본(권한을 먼저 걸어 새 파일이 물려받아요).
    let cf_dir = p.join("cfupdate");
    steps.push(Step::MkDir(cf_dir.clone()));
    steps.push(Step::Run {
        program: "icacls".to_string(),
        args: cfupdate_acl_args(&cf_dir),
        must: true,
    });
    steps.push(Step::CopyFile {
        from: o.source_exe.clone(),
        to: cf_dir.join(exe_file()),
    });
    // 예약 작업의 되돌림 사본·로그·상태 파일 자리(서비스 계정이 고치는 `<D>` 대신). 사본 폴더와 같은 권한을 따로 걸어요.
    let work_dir = cf_dir.join(crate::cfupdate::WORK_DIR);
    steps.push(Step::MkDir(work_dir.clone()));
    steps.push(Step::Run {
        program: "icacls".to_string(),
        args: cfupdate_acl_args(&work_dir),
        must: true,
    });
    // 6. 백신 예외.
    match defender_args(p, d) {
        Some(args) => steps.push(Step::Run {
            program: "powershell.exe".to_string(),
            args,
            must: false,
        }),
        None => steps.push(Step::Say(
            "백신 예외를 넣지 못했어요(폴더 이름에 ' 가 있어요)".to_string(),
        )),
    }
    // 7. 전원.
    steps.push(run(
        "powercfg",
        &["/change", "standby-timeout-ac", "0"],
        false,
    ));
    steps.push(run(
        "powercfg",
        &["/change", "hibernate-timeout-ac", "0"],
        false,
    ));
    steps.push(run("powercfg", &["/change", "disk-timeout-ac", "0"], false));
    steps.push(run(
        "powercfg",
        &[
            "/setacvalueindex",
            "SCHEME_CURRENT",
            "SUB_BUTTONS",
            "LIDACTION",
            "0",
        ],
        false,
    ));
    steps.push(run("powercfg", &["/setactive", "SCHEME_CURRENT"], false));
    // 8. 시계.
    steps.push(run(
        "sc.exe",
        &["config", "w32time", "start=", "auto"],
        false,
    ));
    // 도메인에 들지 않은 PC에서는 '자동'이어도 윈도우의 기본 방아쇠가 켤 때마다 시계 서비스를 멈춰요. 그 방아쇠를 지워요
    // (설치 전 점검 WINREAL-3). 두 번째 설치부터는 지울 것이 없어 건너뛰어요.
    steps.push(run("sc.exe", &["triggerinfo", "w32time", "delete"], false));
    for value in ["MaxPosPhaseCorrection", "MaxNegPhaseCorrection"] {
        steps.push(run(
            "reg",
            &[
                "add",
                r"HKLM\SYSTEM\CurrentControlSet\Services\W32Time\Config",
                "/v",
                value,
                "/t",
                "REG_DWORD",
                "/d",
                "0xFFFFFFFF",
                "/f",
            ],
            false,
        ));
    }
    steps.push(run("net", &["start", "w32time"], false));
    steps.push(run("w32tm", &["/config", "/update"], false));
    steps.push(run("w32tm", &["/resync", "/force"], false));
    // 9. 연결 프로그램.
    let task_command = format!(
        "\"{}\" cloudflared-update --data-dir \"{}\"",
        text(&cf_dir.join(windows_exe())),
        text(d)
    );
    let failure = Step::FailureActions {
        name: CF_SERVICE.to_string(),
        restart_ms: RESTART_MS,
        reset_s: RESET_S,
    };
    let create = Step::Run {
        program: "schtasks".to_string(),
        args: [
            "/Create",
            "/TN",
            CF_TASK,
            "/TR",
            &task_command,
            "/SC",
            "DAILY",
            "/ST",
            "05:20",
            "/RU",
            "SYSTEM",
            "/RL",
            "HIGHEST",
            "/F",
        ]
        .iter()
        .map(|a| a.to_string())
        .collect(),
        must: true,
    };
    let delete = run("schtasks", &["/Delete", "/TN", CF_TASK, "/F"], false);
    let mut tunnel = true;
    if f.cloudflared_service {
        steps.push(failure);
        steps.push(create);
    } else {
        match (&o.cf_token, &f.cloudflared_installed) {
            (Some(token), Some(exe)) => {
                steps.push(Step::CloudflaredInstall {
                    exe: exe.clone(),
                    token: token.clone(),
                });
                steps.push(failure);
                steps.push(create);
            }
            (Some(_), None) => {
                steps.push(Step::Say(
                    "클라우드플레어 설치 파일(cloudflared)을 먼저 깔아요. 안내서 3절".to_string(),
                ));
                steps.push(delete);
                tunnel = false;
            }
            (None, _) => {
                steps.push(delete);
                steps.push(Step::Say(
                    "연결 프로그램(cloudflared)이 아직 없어요. 안내서 3절을 한 뒤 설치.cmd를 다시 실행해요"
                        .to_string(),
                ));
                tunnel = false;
            }
        }
    }
    // 10. 시작과 확인.
    steps.push(Step::StartService {
        name: SERVICE_NAME.to_string(),
        wait_s: WAIT_S,
    });
    steps.push(Step::WaitHello {
        listen: LISTEN,
        wait_s: WAIT_S,
    });
    if o.open_setup {
        steps.push(Step::OpenBrowser(setup_url(None)));
    }
    steps.push(Step::Say(
        if tunnel { DONE_LINE } else { NO_TUNNEL_LINE }.to_string(),
    ));
    Ok(steps)
}
