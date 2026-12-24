//! 연결 프로그램(`cloudflared`) 업데이트(설계 11-3, 계획 3b Task 6). 예약 작업이 매일 05:20 시스템 권한으로
//! `cloudflared-update`를 부르면, 마지막 성공에서 28일(실패면 12시간)이 지났고 바쁜 때가 아닐 때만: 지금 exe를 사본으로
//! 두고 → `cloudflared update` → 판이 바뀌었으면 서비스를 다시 켜고 → 도는 서버에 `probe`를 부탁해 밖에서 닿는지
//! 봐요. 서비스가 서지 않거나·밖에서 안 닿거나·답이 없으면 사본으로 되돌려요. 차례는 `CfHost` 위의 순수한
//! 흐름이라 모든 OS에서 시험하고, 진짜 윈도우 쪽은 `win`(`WinCfHost`)이에요.
//!
//! 예약 작업은 서버와 다른 프로세스라 입구 연결 정보가 없어요. 그래서 `<D>/cloudflared-probe-request.json`을 쓰면
//! 도는 서버의 `tick`이 `probe`를 불러 `<D>/cloudflared-probe-result.json`에 답해요.
//!
//! `<D>`는 서비스 계정이 고칠 수 있어서(마지막 검토 I1), SYSTEM 작업은 `<D>`에 그 두 파일만 써요. 되돌림 사본·로그·
//! 상태 파일은 SYSTEM·관리자만 고치는 작업 폴더 `<P>\cfupdate\work`(`WORK_DIR`)에 두고, 쓰거나 지우는 모든 길에서
//! 다른 곳을 가리키는 자리(정션·심볼릭 링크)를 만나면 하지 않아요.

#[cfg(windows)]
pub mod win;

use crate::clock::{Clock, SystemClock};
use crate::door::CallClass;
use crate::log::{io_kind, Log};
use crate::St;
use serde_json::{json, Value};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// 작업 폴더의 결과 파일 `{v:1, last_at, result, from, to, why?}`(`why`는 되돌림·실패의 까닭).
pub const STATE_FILE: &str = "cloudflared-update.json";
/// `<D>`의 `probe` 부탁 `{v:1, at}`.
pub const PROBE_REQUEST: &str = "cloudflared-probe-request.json";
/// `<D>`의 `probe` 답 `{v:1, at, request_at, reachable, ours, http}`.
pub const PROBE_RESULT: &str = "cloudflared-probe-result.json";
/// 마지막 성공에서 다시 하기까지(28일).
pub const EVERY_MS: i64 = 2_419_200_000;
/// 실패 뒤 다시 하기까지(12시간): 예약은 하루 한 번이라, 꼭 하루로 두면 몇 초 일찍 켜진 날을 건너뛰어요. 다음 날 05:20 차례에는
/// 꼭 다시 해요.
pub const RETRY_MS: i64 = 43_200_000;
/// `probe` 답을 기다리는 가장 긴 때.
pub const PROBE_WAIT: Duration = Duration::from_secs(180);
/// 새 판으로 다시 켠 뒤 밖에서 닿는지 물어보는 가장 많은 횟수(사이는 `CfHost::pause`).
pub const PROBE_TRIES: u32 = 8;
/// 이보다 오래된 부탁은 답하지 않고 지워요(10분).
pub const REQUEST_FRESH_MS: i64 = 600_000;
/// `<P>\cfupdate\` 안의 작업 폴더 이름.
pub const WORK_DIR: &str = "work";

/// `<exe> update`의 끝 코드가 성공인지: 0(새 판이 없어요)과 11(바꿨어요)만 성공이에요. 못 받으면 10이에요(설치 전 점검
/// CFREAL-4: 안 보면 인터넷이 끊긴 날도 '이미 새 판'으로 적어 28일 뒤에야 다시 해요). 판이 바뀌었는지는 판으로 봐요.
pub fn update_exit_ok(code: Option<i32>) -> bool {
    matches!(code, Some(0 | 11))
}

/// 업데이트가 하는 바깥 일(진짜는 윈도우 서비스·레지스트리, 시험은 가짜).
pub trait CfHost {
    fn now_ms(&self) -> i64;
    /// 연결 프로그램 exe(서비스가 없으면 `None`).
    fn exe(&self) -> Option<PathBuf>;
    fn version(&self, exe: &Path) -> Option<String>;
    /// `<exe> update`(5분). 끝 코드가 성공(`update_exit_ok`)이 아니면 `Err`.
    fn run_update(&self, exe: &Path) -> Result<(), String>;
    /// 서비스가 지금 실행 중인지(못 물으면 거짓).
    fn service_running(&self) -> bool;
    fn stop_service(&self) -> Result<(), String>;
    /// 60초 안에 실행 중이 되고 5초 뒤에도 실행 중이어야 `Ok`.
    fn start_service(&self) -> Result<(), String>;
    /// 부탁 파일 → 답 파일. `None` = 3분 안에 답 없음.
    fn probe(&self, data_dir: &Path) -> Option<bool>;
    /// 다음 `probe`까지 쉬어요(20초).
    fn pause(&self);
}

/// 한 번 돈 결과.
#[derive(Clone, Debug, PartialEq)]
pub enum CfResult {
    Skipped(&'static str),
    Current(String),
    Updated {
        from: String,
        to: String,
    },
    RolledBack {
        from: String,
        to: String,
        why: &'static str,
    },
    Failed(&'static str),
}

impl CfResult {
    /// 상태 파일의 `result`.
    fn code(&self) -> &'static str {
        match self {
            CfResult::Skipped(why) => why,
            CfResult::Current(_) => "current",
            CfResult::Updated { .. } => "updated",
            CfResult::RolledBack { .. } => "rolled_back",
            CfResult::Failed(_) => "failed",
        }
    }

    /// 콘솔 한 줄.
    pub fn text(&self) -> String {
        match self {
            CfResult::Skipped("busy") => "바쁜 때라 건너뛰어요.".to_string(),
            CfResult::Skipped("not_due") => "아직 업데이트할 때가 아니에요.".to_string(),
            CfResult::Skipped("missing") => "연결 프로그램 서비스가 없어요.".to_string(),
            CfResult::Skipped(why) => format!("건너뛰어요({why})."),
            CfResult::Current(v) => format!("이미 새 판이에요({v})."),
            CfResult::Updated { from, to } => format!("업데이트했어요({from} → {to})."),
            CfResult::RolledBack { from, to, why } => {
                format!("새 판({to})이 안 돼서 옛 판({from})으로 되돌렸어요({why}).")
            }
            CfResult::Failed(why) => format!("업데이트하지 못했어요({why})."),
        }
    }
}

/// 다른 곳을 가리키는 자리(심볼릭 링크·정션 같은 재분석 지점)인지. 없거나 못 읽으면 거짓.
fn is_reparse(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

/// SYSTEM 작업이 `path`를 쓰거나 지우기 전에: `base`부터 `path`까지(둘 다 넣어) 다른 곳을 가리키는 자리가
/// 하나라도 있으면 `Err`. `path`가 `base` 밖이어도 `Err`.
fn refuse_reparse(base: &Path, path: &Path) -> io::Result<()> {
    let refused = || io::Error::new(io::ErrorKind::PermissionDenied, "reparse point");
    if !path.starts_with(base) {
        return Err(refused());
    }
    for at in path.ancestors() {
        if !at.starts_with(base) {
            break;
        }
        if is_reparse(at) {
            return Err(refused());
        }
    }
    Ok(())
}

/// `dir` 안의 파일 하나를 가리키는 자리 확인 뒤 통째로 써요.
fn write_checked(dir: &Path, name: &str, text: &str) -> io::Result<()> {
    let path = dir.join(name);
    refuse_reparse(dir, &path)?;
    refuse_reparse(dir, &path.with_extension("tmp"))?;
    fs::create_dir_all(dir)?;
    crate::config::write_whole_file(&path, text)
}

/// 상태 파일의 (마지막 때, 결과). 없거나 깨졌으면 `None`.
fn read_state(work_dir: &Path) -> Option<(i64, String)> {
    let v: Value =
        serde_json::from_str(&fs::read_to_string(work_dir.join(STATE_FILE)).ok()?).ok()?;
    Some((
        v.get("last_at")?.as_i64()?,
        v.get("result")?.as_str()?.to_string(),
    ))
}

/// 앞 번에 되돌림이 안 됐으면(`failed`·`rollback`) 그때의 (옛 판, 새 판). 3차 점검 A4-fetch-2.
fn rollback_left(work_dir: &Path) -> Option<(String, String)> {
    let v: Value =
        serde_json::from_str(&fs::read_to_string(work_dir.join(STATE_FILE)).ok()?).ok()?;
    if v.get("result")?.as_str()? != "failed" || v.get("why")?.as_str()? != "rollback" {
        return None;
    }
    let from = v.get("from")?.as_str()?;
    let to = v.get("to")?.as_str()?;
    // 사본 이름에 넣는 판이라 판 글자만 받아요.
    let plain = !from.is_empty()
        && from
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    plain.then(|| (from.to_string(), to.to_string()))
}

/// 앞 번에 업데이트가 멈춰 둔 서비스를 다시 켜지 못했는지(`failed`·`service`). 그때는 다음 번 처음부터 멈춰 있어도 다시
/// 켜 봐요(설치 전 점검 WINREAL-2).
fn left_stopped(work_dir: &Path) -> bool {
    let why = || {
        let v: Value =
            serde_json::from_str(&fs::read_to_string(work_dir.join(STATE_FILE)).ok()?).ok()?;
        Some(v.get("result")?.as_str()? == "failed" && v.get("why")?.as_str()? == "service")
    };
    why().unwrap_or(false)
}

/// 결과를 상태 파일과 로그에 남겨요.
fn record(log: &Log, work_dir: &Path, now: i64, r: &CfResult, from: &str, to: &str) {
    let mut v = json!({"v": 1, "last_at": now, "result": r.code(), "from": from, "to": to});
    // 3차 점검 A4-fetch-2: 다음 번이 되돌림 실패를 알아보게 까닭도 적어요.
    if let CfResult::RolledBack { why, .. } | CfResult::Failed(why) = r {
        v["why"] = json!(why);
    }
    if let Err(e) = write_checked(work_dir, STATE_FILE, &v.to_string()) {
        log.line("cfupdate_state", &[("kind", io_kind(&e))]);
    }
    let mut fields = vec![("result", r.code().to_string())];
    if !from.is_empty() {
        fields.push(("from", from.to_string()));
    }
    if !to.is_empty() {
        fields.push(("to", to.to_string()));
    }
    match r {
        CfResult::RolledBack { why, .. } | CfResult::Failed(why) => {
            fields.push(("why", why.to_string()))
        }
        _ => {}
    }
    log.line("cfupdate", &fields);
}

/// 임시 이름으로 복사한 뒤 이름 바꾸기(`base` 아래의 길만, 가리키는 자리는 거절).
fn copy_via_tmp(base: &Path, from: &Path, to: &Path) -> io::Result<()> {
    let mut tmp = to.as_os_str().to_os_string();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    refuse_reparse(base, to)?;
    refuse_reparse(base, &tmp)?;
    fs::copy(from, &tmp)?;
    fs::rename(&tmp, to).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

/// 작업 폴더의 `cloudflared/cloudflared-<from>.exe`에 사본 하나만 둬요.
fn keep_copy(exe: &Path, work_dir: &Path, from: &str) -> io::Result<PathBuf> {
    let dir = work_dir.join("cloudflared");
    fs::create_dir_all(&dir)?;
    let name = format!("cloudflared-{from}.exe");
    let copy = dir.join(&name);
    copy_via_tmp(work_dir, exe, &copy)?;
    for entry in fs::read_dir(&dir)?.flatten() {
        if entry.file_name() != name.as_str()
            && entry.file_type().is_ok_and(|t| t.is_file())
            && refuse_reparse(work_dir, &entry.path()).is_ok()
        {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(copy)
}

/// 사본을 exe 자리에: 같은 폴더에 `.gp-new`로 복사 → 지금 exe를 `.gp-old`로 → `.gp-new`를 exe로.
fn put_back(copy: &Path, exe: &Path) -> io::Result<()> {
    put_back_with(copy, exe, |from, to| fs::rename(from, to))
}

/// `put_back`의 몸(`rename`을 바꿔 끼워 이름 바꾸기가 안 되는 때를 시험해요).
fn put_back_with(
    copy: &Path,
    exe: &Path,
    rename: impl Fn(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    let with = |ext: &str| {
        let mut p = exe.as_os_str().to_os_string();
        p.push(ext);
        PathBuf::from(p)
    };
    let (new, old) = (with(".gp-new"), with(".gp-old"));
    let dir = exe.parent().unwrap_or(exe);
    for path in [exe, &new, &old] {
        refuse_reparse(dir, path)?;
    }
    fs::copy(copy, &new)?;
    let _ = fs::remove_file(&old);
    if exe.exists() {
        rename(exe, &old)?;
    }
    rename(&new, exe).inspect_err(|_| {
        // 2차 점검 SRVREST-5: exe 자리가 비면 서비스가 설 수 없어요. 옮겨 둔 exe를 제자리에 돌려놔요.
        if !exe.exists() && old.exists() {
            let _ = rename(&old, exe);
        }
    })
}

/// 한 번 돌아요(`force`면 '때가 아님'만 건너뛰어요. 바쁜 때는 늘 안 해요). 사본·로그·상태 파일은 `work_dir`
/// (`<P>\cfupdate\work`)에, `data_dir`에는 `probe` 부탁만 써요. 작업 폴더나 그 안의 `logs`·`cloudflared`·오늘
/// 로그가 다른 곳을 가리키면 아무것도 쓰지 않고 `Failed("reparse")`예요(로그도 못 남겨요).
pub fn run(host: &dyn CfHost, data_dir: &Path, work_dir: &Path, force: bool) -> CfResult {
    let logs = work_dir.join("logs");
    let today = logs.join(crate::log::file_name("cfupdate", SystemClock.pc_now_ms()));
    for path in [work_dir, &logs, &today, &work_dir.join("cloudflared")] {
        if refuse_reparse(work_dir, path).is_err() {
            return CfResult::Failed("reparse");
        }
    }
    let log = Log::files(logs, "cfupdate");
    let now = host.now_ms();
    // 서버의 로그 정리가 닿지 않는 곳이라 스스로 30일 넘은 것을 지워요.
    if let Err(e) = crate::ops::runlog::prune_logs(work_dir, now) {
        log.line("cfupdate_prune", &[("kind", io_kind(&e))]);
    }
    // 1. 바쁜 때.
    if crate::ops::busy(now) {
        let r = CfResult::Skipped("busy");
        log.line("cfupdate", &[("result", "busy".to_string())]);
        return r;
    }
    // 2. 때가 됐는지.
    if !force {
        if let Some((last_at, result)) = read_state(work_dir) {
            let every = match result.as_str() {
                "current" | "updated" | "missing" => EVERY_MS,
                _ => RETRY_MS,
            };
            // 앞날이면(PC 시계가 앞서 있던 때 적은 것) 그날을 기다리지 않아요.
            if (0..every).contains(&(now - last_at)) {
                log.line("cfupdate", &[("result", "not_due".to_string())]);
                return CfResult::Skipped("not_due");
            }
        }
    }
    // 3. 서비스가 없어요.
    let Some(exe) = host.exe() else {
        let r = CfResult::Skipped("missing");
        // 4차 점검 B4-fetch-2: 앞 번 되돌림이 안 됐으면 상태 파일(실패·rollback)을 덮지 않고 로그만 남겨요(서비스를
        // 잠깐 못 찾은 날 기록이 덮이면 28일 동안 보지 않고 그 뒤 옛 판 사본을 지워요). 하루 뒤 되돌림을 다시 해 봐요.
        if rollback_left(work_dir).is_some() {
            log.line("cfupdate", &[("result", "missing".to_string())]);
            return r;
        }
        record(&log, work_dir, now, &r, "", "");
        return r;
    };
    // 3차 점검 A4-fetch-2: 앞 번에 되돌림이 안 됐고 그때의 새 판이 그대로면, 업데이트(사본 하나 규칙으로 옛 판 사본을
    // 지워요) 대신 남은 옛 판 사본으로 되돌림을 다시 해 봐요. 4차 점검 B4-fetch-2: 판을 못 읽어도(백신이 exe를 잡음)
    // 되돌려 봐요(못 읽는 exe일수록 되돌릴 까닭이 커요. 'no_version'으로 기록을 덮으면 옛 판 사본을 잃어요).
    let now_ver = host.version(&exe);
    if let Some((old, new)) = rollback_left(work_dir) {
        let copy = work_dir
            .join("cloudflared")
            .join(format!("cloudflared-{old}.exe"));
        if now_ver.as_deref().is_none_or(|v| v == new)
            && copy.is_file()
            && refuse_reparse(work_dir, &copy).is_ok()
        {
            let r = roll_back(host, &exe, &copy, &old, &new, "retry");
            record(&log, work_dir, now, &r, &old, &new);
            return r;
        }
    }
    // 4. 지금 판.
    let Some(from) = now_ver else {
        let r = CfResult::Failed("no_version");
        record(&log, work_dir, now, &r, "", "");
        return r;
    };
    // 5. 사본 하나.
    let copy = match keep_copy(&exe, work_dir, &from) {
        Ok(copy) => copy,
        Err(e) => {
            log.line("cfupdate_copy", &[("kind", io_kind(&e))]);
            let r = CfResult::Failed("copy");
            record(&log, work_dir, now, &r, &from, "");
            return r;
        }
    };
    // 6. 업데이트. 진짜 `cloudflared update`는 새 판이 있으면 서비스를 스스로 멈추고 파일을 바꾼 뒤 바로 켜요.
    let was_running = host.service_running() || left_stopped(work_dir);
    // 최종 점검 CRASH-3: 파일을 바꾸는 사이에 전기가 나가면 맨 끝의 `record`까지 못 가요. '되돌림이 남음'을 먼저 적어 두면 다음
    // 번이 망가진 exe를 방금 만든 사본으로 되돌려요(새 판이 멀쩡하면 여느 때처럼 가요). 끝까지 가면 `record`가 덮어요.
    // `left_stopped`가 같은 파일을 읽어서 꼭 그 뒤에 써요.
    let unfinished = json!({
        "v": 1, "last_at": now, "result": "failed", "why": "rollback", "from": from, "to": "",
    });
    let _ = write_checked(work_dir, STATE_FILE, &unfinished.to_string());
    let updated = host.run_update(&exe);
    let to = host.version(&exe);
    let (r, to_text) = match to {
        Some(to) if to == from => {
            // 설치 전 점검 WINREAL-2: 파일을 못 바꾸고 켜기도 너무 이르면, 판은 그대로인데 서비스가 멈춘 채 남아 밖에서
            // 서버에 닿지 못해요. 전에 돌던 서비스가 멈춰 있으면 다 멈추기를 기다려 다시 켜요(전부터 멈춰 있던 것은
            // 사람이 멈춘 것일 수 있어서 켜지 않아요).
            let mut back = Ok(());
            if was_running && !host.service_running() {
                let _ = host.stop_service();
                back = host.start_service();
            }
            let r = if back.is_err() {
                CfResult::Failed("service")
            } else if updated.is_err() {
                CfResult::Failed("update")
            } else {
                CfResult::Current(from.clone())
            };
            (r, to)
        }
        // 판을 못 읽으면 바뀐 exe가 망가진 것이에요: 되돌려요.
        None => (
            roll_back(host, &exe, &copy, &from, "", "no_version"),
            String::new(),
        ),
        Some(to) => {
            // 7. 서비스 다시 켜기 → 8. 밖에서 닿는지.
            let restarted = host.stop_service().and_then(|()| host.start_service());
            let r = match restarted {
                Err(_) => roll_back(host, &exe, &copy, &from, &to, "service"),
                Ok(()) => match probe_outside(host, data_dir) {
                    Some(true) => CfResult::Updated {
                        from: from.clone(),
                        to: to.clone(),
                    },
                    Some(false) => roll_back(host, &exe, &copy, &from, &to, "probe"),
                    None => roll_back(host, &exe, &copy, &from, &to, "no_answer"),
                },
            };
            (r, to)
        }
    };
    record(&log, work_dir, now, &r, &from, &to_text);
    r
}

/// 밖에서 닿는지(8번): 닿을 때까지 쉬어 가며 `PROBE_TRIES`번 묻고, 끝내 안 되면 마지막 답이에요. 새 판의 연결 프로그램이
/// 밖에 이어지는 데 1~2분 걸릴 수 있어서(UDP가 막힌 곳은 몇 번 해 본 뒤 HTTP/2로 바꿔요) 한 번만 묻고 되돌리면 새 판을
/// 영영 못 깔아요(설치 전 점검 CFREAL-3).
fn probe_outside(host: &dyn CfHost, data_dir: &Path) -> Option<bool> {
    let mut last = host.probe(data_dir);
    for _ in 1..PROBE_TRIES {
        if last == Some(true) {
            break;
        }
        host.pause();
        last = host.probe(data_dir);
    }
    last
}

/// 되돌림(9번): 멈춤 → 사본을 exe 자리에 → 시작. 하나라도 안 되면 `Failed("rollback")`. 사본을 제자리에 두지 못해도
/// 시작은 늘 해 봐요(2차 점검 SRVREST-5: 멈춘 채 두면 밖에서 서버에 닿지 못해요).
fn roll_back(
    host: &dyn CfHost,
    exe: &Path,
    copy: &Path,
    from: &str,
    to: &str,
    why: &'static str,
) -> CfResult {
    let _ = host.stop_service();
    let placed = put_back(copy, exe);
    let started = host.start_service();
    if placed.is_err() || started.is_err() {
        return CfResult::Failed("rollback");
    }
    CfResult::RolledBack {
        from: from.to_string(),
        to: to.to_string(),
        why,
    }
}

/// `probe` 부탁 파일을 써요(SYSTEM 작업이 `<D>`에 쓰는 하나뿐인 파일. 가리키는 자리는 거절).
pub fn write_probe_request(data_dir: &Path, now_ms: i64) -> io::Result<()> {
    write_checked(
        data_dir,
        PROBE_REQUEST,
        &json!({"v": 1, "at": now_ms}).to_string(),
    )
}

/// `probe` 부탁 파일을 지워요(없으면 넘어가요. 가리키는 자리는 거절).
pub fn remove_probe_request(data_dir: &Path) -> io::Result<()> {
    let path = data_dir.join(PROBE_REQUEST);
    refuse_reparse(data_dir, &path)?;
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 그 부탁(`request_at`)의 답: `reachable && ours`. 답이 없거나 다른 부탁의 답이면 `None`.
pub fn read_probe_result(data_dir: &Path, request_at: i64) -> Option<bool> {
    let v: Value =
        serde_json::from_str(&fs::read_to_string(data_dir.join(PROBE_RESULT)).ok()?).ok()?;
    if v.get("request_at")?.as_i64()? != request_at {
        return None;
    }
    Some(v.get("reachable")?.as_bool()? && v.get("ours")?.as_bool()?)
}

/// 도는 서버(`tick`): `probe` 부탁이 있으면 10분 안의 것만 입구 `probe`를 불러 답 파일을 쓰고 부탁을 지워요(오래되거나
/// 깨진 부탁은 부르지 않고 지워요). 답했으면 참.
pub async fn answer_probe_request(st: &St) -> bool {
    let data_dir = st.cfg.data_dir.clone();
    let request = data_dir.join(PROBE_REQUEST);
    let read = {
        let request = request.clone();
        tokio::task::spawn_blocking(move || fs::read_to_string(request).ok())
            .await
            .ok()
            .flatten()
    };
    let Some(text) = read else {
        return false;
    };
    let at = serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| v.get("at")?.as_i64());
    let now = st.clock.pc_now_ms();
    let fresh = at.filter(|at| (now - at).abs() <= REQUEST_FRESH_MS);
    let Some(at) = fresh else {
        let _ = tokio::task::spawn_blocking(move || fs::remove_file(request)).await;
        st.log.line("cf_probe_stale", &[]);
        return false;
    };
    let (reachable, ours, http) = match st.door.call("probe", json!({}), CallClass::Probe).await {
        Ok(v) => {
            let reachable = v["reachable"].as_bool().unwrap_or(false);
            let ours = reachable && v["epoch"].as_str() == Some(st.settings.epoch().as_str());
            (reachable, ours, v["http"].clone())
        }
        Err(_) => (false, false, Value::Null),
    };
    let answer = json!({
        "v": 1, "at": now, "request_at": at, "reachable": reachable, "ours": ours, "http": http,
    });
    let log = Arc::clone(&st.log);
    let _ = tokio::task::spawn_blocking(move || {
        if let Err(e) =
            crate::config::write_whole_file(&data_dir.join(PROBE_RESULT), &answer.to_string())
        {
            log.line("cf_probe_write", &[("kind", io_kind(&e))]);
        }
        let _ = fs::remove_file(request);
    })
    .await;
    st.core.win.forget_cloudflared();
    st.log.line(
        "cf_probe",
        &[
            ("reachable", reachable.to_string()),
            ("ours", ours.to_string()),
        ],
    );
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2차 점검 SRVREST-5: 되돌림의 마지막 이름 바꾸기(`.gp-new` → exe)가 안 되면 exe 자리가 비어 서비스가 설 수
    /// 없었어요. `.gp-old`로 옮겨 둔 exe를 제자리에 돌려놔요(그것으로라도 서비스가 서게요). 결과는 그대로 실패예요.
    #[test]
    fn put_back_restores_exe_when_last_rename_fails() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join("cloudflared.exe");
        let copy = tmp.path().join("cloudflared-2026.1.0.exe");
        fs::write(&exe, b"v2").unwrap();
        fs::write(&copy, b"v1").unwrap();
        let failing = |from: &Path, to: &Path| {
            if from.to_string_lossy().ends_with(".gp-new") {
                Err(io::Error::other("held"))
            } else {
                fs::rename(from, to)
            }
        };
        assert!(put_back_with(&copy, &exe, failing).is_err());
        assert_eq!(fs::read(&exe).unwrap(), b"v2", "옮겨 둔 exe를 제자리에");
        // 되면 사본이 exe 자리에 가요.
        put_back(&copy, &exe).unwrap();
        assert_eq!(fs::read(&exe).unwrap(), b"v1");
    }
}
