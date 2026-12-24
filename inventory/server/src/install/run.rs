//! 설치 계획 실행(윈도우)과 콘솔 글. 단계마다 한 줄을 쓰고, 꼭 해야 하는 단계가 실패하면 거기서 멈춰요. 다른
//! OS에서는 아무것도 하지 않아요(`Err`·`Found::default()`).

use super::{
    cf_token_from_paste, folder_from_input, menu_choice, plan, yes_choice, CfToken, Found,
    InstallOpts, MenuChoice, Step, PENDING_DELETE_LINE,
};
use crate::clock::{Clock, SystemClock};
use crate::config::ServerConfig;
use crate::restore;
use std::io::{BufRead, Write};
use std::path::Path;
use std::time::Duration;

/// 이 PC에서 찾은 것(윈도우만 뜻이 있어요. 다른 OS는 `Found::default()`).
pub fn found_now(program_dir: &Path, data_dir: &Path) -> Found {
    #[cfg(windows)]
    {
        win::found_now(program_dir, data_dir)
    }
    #[cfg(not(windows))]
    {
        let _ = (program_dir, data_dir);
        Found::default()
    }
}

/// `restore` 명령과 `설치.cmd` 메뉴 3(여벌 PC)의 몸: 폴더의 백업을 맞춰 두고, 윈도우에 서비스가 있으면 다시 켜서
/// 바꿔 넣어요.
pub fn restore_and_restart(
    folder: &Path,
    data_dir: &Path,
    out: &mut dyn Write,
) -> Result<(), String> {
    let cfg = ServerConfig::new(data_dir.to_path_buf());
    // 바꿔 넣을 때 지금 DB는 `db/before-restore-<때>/`로 옮겨져요(`restore::apply_pending`). 설치를 마친 PC일 때만
    // 그렇다고 말해요(여벌 PC의 서비스가 만든 빈 DB는 말할 자료가 아니에요. 설치 화면과 같은 기준. 점검 MFLOWOPS-7).
    let had_db = crate::ops::setup_done_at(&cfg).is_some();
    let staged = stage(&cfg, folder, out)?;
    tell(&staged, folder, out);
    swap_in(&cfg, had_db, out)
}

/// 설치를 마친 PC의 메뉴 3(점검 OPS-1 · A5-setup-3): 먼저 맞추고 어느 때의 백업까지 되살리는지(건너뛴 것까지) 말한
/// 뒤 그 때를 넣어 바꿀지 물어요. 맞추자마자 아무것도 찍기 전에 `pending.json`을 옮겨 둬서 말하고 묻는 동안 창을
/// 닫거나 서비스가 다시 켜져도 바꿔 넣지 않아요(4차 점검 B5-setup-2: 요약을 찍는 동안은 그대로 있어서, 창을 눌러 찍기가
/// 멈춘 사이 창을 닫으면 다음에 켤 때 묻지 않고 바꿔 넣었어요. 창을 닫아 남은 것은 서버가 다음에 켤 때 지워요). y면
/// 되돌려 놓고 다시 켜서 바꿔 넣어요. n이면 맞춘 것을 지워요(`ask_change`).
fn ask_then_restore(
    cfg: &ServerConfig,
    folder: &Path,
    input: &mut dyn BufRead,
    out: &mut dyn Write,
) -> Result<(), String> {
    let staged = stage(cfg, folder, out)?;
    if let Err(e) = restore::hold_staged(cfg) {
        discard_or_say(cfg)?;
        return Err(format!(
            "맞춘 백업을 잠시 옮겨 두지 못해 그만뒀어요({}). 바뀐 것은 없어요. 메뉴 3을 다시 해요.",
            crate::log::io_kind(&e)
        ));
    }
    tell(&staged, folder, out);
    let _ = write!(
        out,
        "이 PC의 지금 자료를 {} 백업으로 바꿔요. 백업 뒤에 PC에서 한 확인·값 넣기는 사라지고 모두 다시 로그인해요. 바꿀까요? 바꾸려면 y, 그만두려면 n을 치고 엔터를 눌러요: ",
        kst_point(staged.backup_at)
    );
    let _ = out.flush();
    if !ask_change(input, out) {
        discard_or_say(cfg)?;
        let _ = writeln!(out, "그만뒀어요. 바뀐 것은 없어요.");
        return Ok(());
    }
    if let Err(e) = restore::release_staged(cfg) {
        let _ = restore::discard_staged(cfg);
        return Err(format!(
            "맞춘 백업을 제자리에 두지 못했어요({}). 바뀐 것은 없어요. 메뉴 3을 다시 해요.",
            crate::log::io_kind(&e)
        ));
    }
    swap_in(cfg, true, out)
}

/// 맞춘 것을 지워요. `pending.json`을 지우지 못하면 다음에 켤 때 바뀌니 그렇다고 말해요.
fn discard_or_say(cfg: &ServerConfig) -> Result<(), String> {
    restore::discard_staged(cfg).map_err(|e| {
        format!(
            "맞춘 백업을 지우지 못했어요({}). 이대로 PC를 다시 시작하면 그 백업으로 바뀌어요. 이 줄을 글로 적어 개발자에게 보내요",
            crate::log::io_kind(&e)
        )
    })
}

/// 바꿀지 묻는 물음의 답(4차 점검 B5-setup-1): y면 참, n이거나 입력이 끝나면 거짓이에요. 엔터만 친 줄(맞추는 동안 미리
/// 누른 엔터는 콘솔이 쌓아 뒀다가 이 물음에 넘겨요)이나 y · n이 아닌 줄은 답으로 보지 않고 다시 물어요(엔터를 '아니요'로
/// 보니 그 엔터 하나로 몇 분 맞춘 것이 지워졌어요).
fn ask_change(input: &mut dyn BufRead, out: &mut dyn Write) -> bool {
    loop {
        let mut line = String::new();
        match input.read_line(&mut line) {
            Ok(0) | Err(_) => return false,
            Ok(_) => {}
        }
        if yes_choice(&line) {
            return true;
        }
        if matches!(line.trim(), "n" | "N" | "아니요" | "아니오") {
            return false;
        }
        let _ = write!(out, "{ASK_AGAIN}");
        let _ = out.flush();
    }
}

/// `ask_change`가 다시 물을 때의 글.
const ASK_AGAIN: &str =
    "y나 n을 치고 엔터를 눌러요(한글로 쳐지면 한/영 키를 눌러요). 바꾸려면 y, 그만두려면 n: ";

/// 맞추기 전에 하는 말(4차 점검 B5-setup-1: 맞추기는 사진이 많으면 몇 분 걸리는데 그동안 아무 글이 없어서 '멈췄나?' 하고
/// 키를 눌렀어요).
const STAGING_WAIT: &str = "백업을 맞추는 중이에요. 크기에 따라 몇 분 걸릴 수 있어요. 다음 글이 나올 때까지 키를 누르거나 창을 닫지 말고 기다려요.";

/// 폴더의 백업을 맞춰 둬요(`pending.json`). 오래 걸릴 수 있어서 맞추기 전에 기다리라고 먼저 말해요.
fn stage(
    cfg: &ServerConfig,
    folder: &Path,
    out: &mut dyn Write,
) -> Result<restore::Staged, String> {
    let _ = writeln!(out, "{STAGING_WAIT}");
    let _ = out.flush();
    restore::stage_from_folder(cfg, folder, SystemClock.pc_now_ms())
        .map_err(|e| restore_error_text(e.as_str()))
}

/// 맞춘 것이 무엇을 되살리는지 말해요: 백업 이름, 어느 때까지, 건너뛴 사진 폴더, 온전하지 않아 건너뛴 가장 새 전체
/// 백업이나 빠진 바뀐 줄.
fn tell(staged: &restore::Staged, folder: &Path, out: &mut dyn Write) {
    let _ = writeln!(out, "되살릴 준비가 됐어요({}).", staged.backup_id);
    let _ = writeln!(out, "{} 백업까지 되살려요.", kst_point(staged.backup_at));
    // 온전하지 않아 건너뛴 사진 폴더(점검 MFLOWOPS-4). 설치 화면의 '사진 묶음 ○개는 못 받았어요'와 같은 뜻이에요.
    if !staged.photos_skipped.is_empty() {
        let _ = writeln!(
            out,
            "사진 폴더 {}개는 온전하지 않아 건너뛰었어요({}). 자료는 그대로 되살려요. 폰에 남아 있는 사진은 다시 올라와요.",
            staged.photos_skipped.len(),
            staged.photos_skipped.join(", ")
        );
    }
    // 가장 새 전체 백업 폴더가 온전하지 않아 앞선 것으로 되살리면 그 뒤 것이 모두 빠져요(점검 MFLOWOPS-5). 그때는
    // 그 폴더를 다시 받으라고만 해요('이 전체 백업이 가장 새 백업이에요' 같은 말과 섞이지 않게).
    // 바뀐 줄을 얹었으면 이름이 `delta-…`예요. 전체(`db-…`)뿐이면 그 뒤에 바뀐 것은 빠져요(점검 OPS-4).
    if let Some(newest) = &staged.skipped_newer_full {
        let _ = writeln!(
            out,
            "가장 새 전체 백업({newest})이 온전하지 않아 {} 백업까지만 되살려요. 그 폴더를 다시 내려받아 풀고 메뉴 3을 다시 해요.",
            kst_point(staged.backup_at)
        );
    } else if staged.backup_id.starts_with("db-") {
        let left = restore::deltas_left(folder, &staged.backup_id);
        let _ = writeln!(out, "{}", full_only_text(&left));
    }
}

/// 맞춰 둔 뒤: 윈도우에 서비스가 있으면 다시 켜서 바꿔 넣고, 없으면 맞춰 뒀다고만 해요.
fn swap_in(cfg: &ServerConfig, had_db: bool, out: &mut dyn Write) -> Result<(), String> {
    #[cfg(not(windows))]
    let _ = cfg;
    #[cfg(windows)]
    {
        use crate::launcher::{hello_version, SERVICE_NAME};
        use crate::ops::win_real::service_state;
        use std::time::{Duration, Instant};
        if matches!(
            service_state(SERVICE_NAME),
            Some("running") | Some("stopped")
        ) {
            let wait = Duration::from_secs(60);
            // 다시 켜기 전에 있던 `db\restore-failed-…` 폴더들(뒤에 새로 생겼는지 봐요).
            let failed_before = restore::failed_dirs(cfg);
            let _ = writeln!(out, "서비스를 다시 켜서 바꿔 넣어요 …");
            crate::winsvc::stop_service(SERVICE_NAME, wait)?;
            crate::winsvc::start_service(SERVICE_NAME, wait)?;
            let listen = std::net::SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, 47180));
            let until = Instant::now() + wait;
            while hello_version(listen, Duration::from_secs(2)).is_none() {
                if Instant::now() >= until {
                    return Err("서버가 답하지 않아요. 잠시 뒤 설치 화면을 열어 봐요.".to_string());
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            return say_restarted(cfg, &failed_before, had_db, out);
        }
    }
    let _ = writeln!(
        out,
        "맞춰 뒀어요. 설치.cmd로 설치하면(또는 서비스를 다시 시작하면) 바뀌어요."
    );
    if had_db {
        let _ = writeln!(out, "바뀐 뒤에도 {OLD_DATA_KEPT}.");
    }
    Ok(())
}

/// 메뉴 3이 서비스를 다시 켜고 서버가 답한 뒤 하는 말(윈도우 가지의 끝. 시험이 리눅스에서도 불러요).
/// `failed_before`는 다시 켜기 전의 `restore::failed_dirs`예요. 그 뒤에 `db\restore-failed-…` 폴더가 새로 생겼으면
/// 바꿔 넣은 자료가 열리지 않아 서버가 예전 자료를 제자리로 돌리고 켠 것이라(`restore::undo_apply`), '되살렸어요'도
/// 'before-restore 폴더에 그대로 있어요'도 쓰지 않고 `Err`로 그렇다고 말해요.
pub fn say_restarted(
    cfg: &ServerConfig,
    failed_before: &[String],
    had_db: bool,
    out: &mut dyn Write,
) -> Result<(), String> {
    if restore::failed_dirs(cfg)
        .iter()
        .any(|name| !failed_before.contains(name))
    {
        return Err(SWAP_FAILED.to_string());
    }
    let _ = writeln!(
        out,
        "되살렸어요. 설치 화면에서 확인해요. 다른 PC의 백업이면 ②에서 [이 PC를 재고 서버로]를 눌러요."
    );
    if had_db {
        let _ = writeln!(out, "{OLD_DATA_KEPT}.");
    }
    // 내려받은 백업은 데이터 폴더 밖의 보통 폴더에 남아 이 윈도우를 쓰는 사람이 열 수 있어요(설치 전 점검 SECPRIV-3).
    let _ = writeln!(
        out,
        "되살아난 것을 확인했으면 내려받은 백업 폴더(db-…, delta-…, photos-…)를 지우고 휴지통을 비워요."
    );
    Ok(())
}

/// 바꿔 넣은 자료가 열리지 않아 서버가 예전 자료로 켰을 때 메뉴 3이 하는 말. 설치 화면(`setup.js`의
/// `RESTORE_SWAP_FAILED`)과 같은 뜻이에요. 검은 창은 사진으로 보내지 않으니 글로 적으라고 해요.
const SWAP_FAILED: &str = r"되살린 자료가 열리지 않아 예전 자료로 켰어요. 되살아나지 않았고 지금 자료는 그대로예요. 이 줄을 글로 적어 개발자에게 보내요(열리지 않은 자료는 데이터 폴더의 db\restore-failed-… 폴더에 있어요)";

/// 폴더에서 되살릴 때 전체 백업만 있었으면 하는 말(점검 OPS-4).
const NO_DELTA: &str = "바뀐 줄 폴더(delta-…)를 못 찾아서 전체 백업까지만 되살려요. 그 뒤 것도 되살리려면 드라이브 [재고 백업]의 delta-… 폴더를 같은 폴더에 넣고 메뉴 3을 다시 해요.";

/// 전체 백업뿐으로 되살릴 때 하는 말(검토 OPS-4). 바뀐 줄 폴더가 아예 없을 때만 '넣고 다시 하라'고 해요. 넣었는데 고른
/// 전체 백업의 것이 아니어서 쓰지 못했으면 그 까닭을 말해요(다 넣었는데 '못 찾았다'고 하면 같은 일을 되풀이해요).
fn full_only_text(left: &restore::DeltaLeft) -> String {
    use restore::DeltaLeft;
    match left {
        DeltaLeft::Nothing => NO_DELTA.to_string(),
        DeltaLeft::Older => "넣은 바뀐 줄 폴더(delta-…)는 모두 이 전체 백업보다 앞선 것이라 쓰지 않았어요. 드라이브 [재고 백업]의 delta-… 폴더를 모두 넣었다면 이 전체 백업이 가장 새 백업이에요. 다시 할 것은 없어요.".to_string(),
        DeltaLeft::Unreadable => "바뀐 줄 폴더(delta-…)가 온전하지 않아서 전체 백업까지만 되살려요. 그 뒤 것도 되살리려면 delta-… 폴더를 다시 내려받아 같은 폴더에 풀고 메뉴 3을 다시 해요.".to_string(),
        DeltaLeft::Newer(base) => format!("넣은 바뀐 줄 폴더(delta-…)는 더 새 전체 백업의 것이라 쓰지 못했어요. 지금은 그보다 앞선 전체 백업까지만 되살려요. 드라이브 [재고 백업]의 {base} 폴더를 내려받아 같은 폴더에 풀고 메뉴 3을 다시 해요."),
    }
}

/// 메뉴 3이 백업 폴더를 묻는 글. 안내서 '문제 해결'의 '출퇴근에 닿지 않는데 되살려야 해요' 줄과 같은 말이에요.
const FOLDER_ASK: &str = "드라이브 [재고 백업]에서 가장 새 db-… 폴더, delta-…로 시작하는 폴더 모두, photos-… 폴더를 내려받아 한 폴더에 풀어요. 그 한 폴더를 오른쪽 클릭 → 경로로 복사 → 이 검은 창에 Ctrl+V → 엔터를 눌러요: ";

/// 한국 시각 `M월 D일 H시 M분`(앞 0 없음). 되살리는 백업의 때를 사람이 읽게요.
fn kst_point(ms: i64) -> String {
    let md = crate::clock::kst_md(ms);
    let (month, day) = md.split_once('/').unwrap_or((md.as_str(), ""));
    let minute = crate::ops::kst_minute(ms);
    format!("{month}월 {day}일 {}시 {}분", minute / 60, minute % 60)
}

/// 되살리기 실패 코드(`RestoreErr`) → 할 일을 말하는 글. 코드는 괄호 안에 남겨요(개발자가 봐요). 설치 화면
/// (`setup.js`의 `restoreErrorText`)과 같은 뜻이에요(점검 OPS-6).
fn restore_error_text(code: &str) -> String {
    let words = match code {
        "no_full" => "이 폴더에서 백업(db-… 폴더)을 찾지 못했어요",
        "parts_missing" => "백업 폴더 안의 조각이 모자라요. 다시 내려받아 풀어요",
        "schema_newer" => "이 백업은 더 새 판이 만든 것이에요. 드라이브 [재고 서버 업데이트]의 가장 새 zip으로 설치.cmd 메뉴 1을 한 뒤 다시 되살려요",
        "bad_hash" | "bad_gzip" | "bad_manifest" => "받은 백업이 온전하지 않아요. 다시 내려받아 풀어요. 또 그러면 이 줄을 글로 적어 개발자에게 보내요",
        _ => "되살리지 못했어요",
    };
    format!("{words}({code})")
}

/// 되살리기가 바꿔 넣은 뒤 예전 자료가 있는 곳(점검 OPS-1). 안내서 '문제 해결'의 되살리기 줄과 같은 글이에요.
const OLD_DATA_KEPT: &str = r"예전 자료는 데이터 폴더의 db\before-restore-… 폴더에 그대로 있어요";

/// 연결 다시 하기(`setup-key`와 `설치.cmd` 메뉴 2): 한 번 열쇠(10분)를 만들어 윈도우면 그 주소로 브라우저를 열어요.
/// 열쇠 글은 콘솔·로그·파일에 쓰지 않아요(파일에는 해시만).
pub fn rekey(data_dir: &Path, out: &mut dyn Write) -> Result<(), String> {
    let cfg = ServerConfig::new(data_dir.to_path_buf());
    let key = crate::setup::gate::write_one_time_key(&cfg, SystemClock.pc_now_ms())
        .map_err(|e| format!("열쇠를 만들지 못했어요({})", crate::log::io_kind(&e)))?;
    #[cfg(windows)]
    {
        crate::winsvc::open_browser(&super::setup_url(Some(&key))).map_err(|_| {
            "브라우저를 못 열었어요. 설치.cmd를 다시 실행해 2를 골라요.".to_string()
        })?;
        let _ = writeln!(out, "설치 화면을 열었어요. 10분 안에, 한 번만 열려요.");
        let _ = writeln!(
            out,
            "브라우저가 아니라 폴더 창이 떴으면 개발자에게 알려 주세요."
        );
    }
    #[cfg(not(windows))]
    {
        drop(key);
        let _ = writeln!(
            out,
            "열쇠를 만들었어요(10분). 이 OS에서는 브라우저를 열지 않아요."
        );
    }
    Ok(())
}

/// 한 줄 읽기(끝·실패면 빈 줄).
fn read_line(input: &mut dyn BufRead) -> String {
    let mut line = String::new();
    let _ = input.read_line(&mut line);
    line
}

/// 연결 프로그램 설치 명령 물음: 빈 줄이면 `None`, 모양이 틀리면 한 번 더 물어요. 붙여 넣은 글은 다시 찍지 않아요.
pub fn ask_cf_token(input: &mut dyn BufRead, out: &mut dyn Write) -> Option<CfToken> {
    for attempt in 0..2 {
        let _ = write!(
            out,
            "클라우드플레어 터널 화면에서 복사한 설치 명령(cloudflared.exe service install …)을 붙여 넣고 엔터를 눌러요. 아직이면 그냥 엔터: "
        );
        let _ = out.flush();
        let line = read_line(input);
        if line.trim().is_empty() {
            return None;
        }
        if let Some(token) = cf_token_from_paste(&line) {
            return Some(token);
        }
        let _ = writeln!(
            out,
            "모양이 달라요. 클라우드플레어 화면의 명령을 통째로 복사해요"
        );
        if attempt == 1 {
            let _ = writeln!(
                out,
                "연결 프로그램 등록은 건너뛰어요. 나중에 설치.cmd를 다시 실행해요."
            );
        }
    }
    None
}

/// `설치.cmd`(`install --from-cmd`)의 몸: 이미 설치돼 있으면 메뉴(1 다시 설치 · 2 연결 다시 하기 · 3 되살리기 ·
/// 엔터 그만), 설치로 갈 때 연결 프로그램이 없으면 설치 명령을 물은 뒤 계획을 실행해요.
pub fn install_from_cmd(
    opts: InstallOpts,
    input: &mut dyn BufRead,
    out: &mut dyn Write,
) -> Result<(), String> {
    let found = found_now(&opts.program_dir, &opts.data_dir);
    install_flow(opts, &found, input, out, &mut run_plan)
}

/// `install_from_cmd`의 몸: 찾은 것(`found`)과 계획 실행(`run`)을 받아요(시험이 리눅스에서 부르게).
pub fn install_flow(
    mut opts: InstallOpts,
    found: &Found,
    input: &mut dyn BufRead,
    out: &mut dyn Write,
    run: &mut dyn FnMut(&[Step], &mut dyn Write) -> Result<(), String>,
) -> Result<(), String> {
    if found.service {
        let _ = writeln!(
            out,
            "이미 설치돼 있어요(지금 판 {}, 이 zip {}).",
            found.current.as_deref().unwrap_or("모름"),
            opts.version
        );
        let _ = writeln!(out, "  1  다시 설치(고치기·업데이트. 데이터는 그대로예요)");
        let _ = writeln!(
            out,
            "  2  연결 다시 하기(설치 화면을 10분 동안 비밀번호 없이 열어요)"
        );
        let _ = writeln!(out, "  3  받은 백업으로 되살리기(출퇴근에 닿지 않을 때)");
        let _ = writeln!(out, "  엔터  그만");
        let _ = write!(out, "고를 번호: ");
        let _ = out.flush();
        match menu_choice(&read_line(input)) {
            MenuChoice::Reinstall => {}
            MenuChoice::Rekey => return rekey(&opts.data_dir, out),
            MenuChoice::Restore => {
                let _ = write!(out, "{FOLDER_ASK}");
                let _ = out.flush();
                return match folder_from_input(&read_line(input)) {
                    Some(folder) => {
                        // 설치를 마친 PC는 맞춘 것을 말한 뒤 바꾸기 전에 물어요. 설치 화면의 [되살리기 시작]과 같은
                        // 기준이에요(여벌 PC의 빈 DB 파일로는 묻지 않아요. 점검 MFLOWOPS-7).
                        let cfg = ServerConfig::new(opts.data_dir.clone());
                        if crate::ops::setup_done_at(&cfg).is_some() {
                            ask_then_restore(&cfg, &folder, input, out)
                        } else {
                            restore_and_restart(&folder, &opts.data_dir, out)
                        }
                    }
                    None => Ok(()),
                };
            }
            MenuChoice::Quit => return Ok(()),
        }
    }
    // 지우다 만 파일이 있으면 연결 명령을 묻기 전에 그만둬요(`plan`도 같은 말로 막아요. 점검 OPS-13).
    if found.pending_delete {
        return Err(PENDING_DELETE_LINE.to_string());
    }
    if !found.cloudflared_service {
        opts.cf_token = ask_cf_token(input, out);
    }
    let steps = plan(&opts, found)?;
    run(&steps, out)
}

/// `지우기.cmd`(`uninstall --from-cmd`)의 물음: 연결 프로그램도 지울지.
pub fn ask_remove_cloudflared(input: &mut dyn BufRead, out: &mut dyn Write) -> bool {
    let _ = write!(
        out,
        "연결 프로그램(cloudflared)도 지울까요? 이 PC를 더는 재고 서버로 쓰지 않을 때(다른 PC로 옮겼을 때)만 지워요. 지우려면 y, 아니면 엔터: "
    );
    let _ = out.flush();
    yes_choice(&read_line(input))
}

/// 단계의 콘솔 글(토큰·경로 밖의 비밀은 넣지 않아요).
pub fn label(step: &Step) -> String {
    match step {
        Step::Say(text) => text.clone(),
        Step::StopService { name, .. } => format!("서비스 멈추기({name})"),
        Step::MkDir(dir) => format!("폴더 만들기 {}", dir.display()),
        Step::CopyFile { to, .. } => format!("파일 복사 {}", to.display()),
        Step::WriteCurrent { version, .. } => format!("쓸 판 정하기 {version}"),
        Step::EnsureService(_) => "서비스 등록".to_string(),
        Step::FailureActions { name, .. } => format!("멈추면 다시 시작하게({name})"),
        Step::Run { program, .. } => match program.as_str() {
            "icacls" => "폴더 권한".to_string(),
            "powershell.exe" => "백신 검사 예외".to_string(),
            "powercfg" => "전원 설정".to_string(),
            "sc.exe" | "reg" | "net" | "w32tm" => "시계 맞추기 설정".to_string(),
            "schtasks" => "연결 프로그램 업데이트 예약".to_string(),
            other => other.to_string(),
        },
        Step::StartService { name, .. } => format!("서비스 시작({name})"),
        Step::WaitHello { listen, .. } => format!("서버 답 기다리기({listen})"),
        Step::OpenBrowser(_) => "설치 화면 열기".to_string(),
        Step::ClearUpdateState { .. } => "남은 업데이트 정리".to_string(),
        Step::CloudflaredInstall { .. } => "연결 프로그램 서비스 등록".to_string(),
        Step::DeleteService(name) => format!("서비스 지우기({name})"),
        Step::RemoveDir(dir) => format!("폴더 지우기 {}", dir.display()),
        Step::KeepDb { .. } => "판을 올리기 전 자료 사본 남기기".to_string(),
    }
}

/// 계획을 실행해요(윈도우만. 몸은 `run_plan_with`).
pub fn run_plan(steps: &[Step], out: &mut dyn Write) -> Result<(), String> {
    #[cfg(windows)]
    {
        run_plan_with(steps, out, &mut win::run_step)
    }
    #[cfg(not(windows))]
    {
        let _ = (steps, out);
        Err("윈도우에서만 돼요".to_string())
    }
}

/// 계획 실행의 몸(단계 하나는 `exec`가 해요. 윈도우는 `run_step`, 시험은 가짜). `[3/30] 서비스 등록 …`처럼 단계마다
/// 한 줄, 꼭 해야 하는 단계가 실패하면 멈추고 `Err(<단계 글>: <까닭>)`, 아니면 `(건너뜀)`을 쓰고 이어 가요. 이 계획이
/// 멈춘 서비스가 있으면(지우지 않았으면) 멈추기 전에 다시 켜 봐요(다시 설치가 실패해도 서버가 꺼진 채 남지 않게).
/// 이 계획이 그 서비스를 이미 다시 켰으면 또 켜지 않아요(켜진 서비스를 켜면 그냥 성공이라, 답하지 않는 서버를
/// '다시 켰어요'라고 말하게 돼요). 그때는 서버가 답하지 않는다고 그대로 말해요(점검 OPS-2).
pub fn run_plan_with(
    steps: &[Step],
    out: &mut dyn Write,
    exec: &mut dyn FnMut(&Step) -> Result<Option<String>, String>,
) -> Result<(), String> {
    let total = steps.iter().filter(|s| !matches!(s, Step::Say(_))).count();
    let mut n = 0;
    // 이 계획이 멈춘 서비스(이름, 기다림).
    let mut stopped: Option<(String, u32)> = None;
    // 연결 프로그램 등록이 실패하면 마지막 줄을 '다 됐어요' 대신 터널이 아직이라는 줄로 바꿔요.
    let mut tunnel_failed = false;
    // 이 계획이 판을 올리기 전 자료 사본을 남겼는지(`KeepDb`가 덧붙인 말 없이 끝남).
    let mut kept_db = false;
    for step in steps {
        if let Step::Say(text) = step {
            let text = if tunnel_failed && text == super::DONE_LINE {
                super::NO_TUNNEL_LINE
            } else {
                text
            };
            let _ = writeln!(out, "{text}");
            continue;
        }
        n += 1;
        let what = label(step);
        let _ = write!(out, "[{n}/{total}] {what} … ");
        let _ = out.flush();
        let done = exec(step);
        match (step, &done) {
            (Step::StopService { name, wait_s }, Ok(_)) => stopped = Some((name.clone(), *wait_s)),
            (Step::DeleteService(name), _) if stopped.as_ref().is_some_and(|(n, _)| n == name) => {
                stopped = None
            }
            (Step::StartService { name, .. }, Ok(_))
                if stopped.as_ref().is_some_and(|(n, _)| n == name) =>
            {
                stopped = None
            }
            (Step::KeepDb { .. }, Ok(None)) => kept_db = true,
            (Step::CloudflaredInstall { .. }, Err(_)) => tunnel_failed = true,
            _ => {}
        }
        match done {
            Ok(None) => {
                let _ = writeln!(out, "됐어요");
            }
            Ok(Some(note)) => {
                let _ = writeln!(out, "{note}");
            }
            Err(why) if super::must(step) => {
                let _ = writeln!(out, "안 됐어요");
                if let Some((name, wait_s)) = stopped {
                    // 계획에 서버 답 기다리기가 있으면 다시 켠 서버가 답하는지도 봐요. 새 판을 가리킨 뒤(`WriteCurrent`)면
                    // 켜진 것은 아직 확인하지 않은 새 판이에요(점검 MFLOWOPS-3).
                    let hello = steps.iter().find(|s| matches!(s, Step::WaitHello { .. }));
                    match exec(&Step::StartService { name, wait_s }) {
                        Ok(_) => {
                            let answered = hello.is_none_or(|h| exec(h).is_ok());
                            let said = if answered {
                                "서버는 다시 켰어요."
                            } else {
                                NO_HELLO
                            };
                            let _ = writeln!(out, "{said}");
                        }
                        Err(e) => {
                            let _ = writeln!(
                                out,
                                "서버를 다시 켜지 못했어요({e}). PC를 한 번 다시 시작해 주세요."
                            );
                        }
                    }
                } else if matches!(step, Step::WaitHello { .. }) {
                    let _ = writeln!(out, "{NO_HELLO}");
                }
                if kept_db {
                    let _ = writeln!(out, "{DB_KEPT}.");
                }
                return Err(format!("{what}: {why}"));
            }
            Err(_) => {
                let _ = writeln!(out, "(건너뜀)");
            }
        }
    }
    Ok(())
}

/// 이 계획이 켠 서비스의 서버가 답하지 않을 때 하는 말(점검 OPS-2 · MFLOWOPS-3).
const NO_HELLO: &str = "서비스는 켰지만 서버가 답하지 않아요. 이 줄을 글로 적어 개발자에게 보내요.";

/// 판을 올리던 다시 설치가 실패했을 때, 올리기 전 자료 사본(`Step::KeepDb`)이 있는 곳.
const DB_KEPT: &str =
    r"판을 올리기 전 자료 사본은 데이터 폴더의 db\pre-install-… 폴더에 그대로 있어요";

/// 도구의 표준 오류 바이트를 글로 바꿔요. UTF-8이 먼저예요. 맞지 않으면 `oem`(윈도우: OEM 코드 페이지, 한국어
/// 윈도우는 CP949)으로 풀고, 그것도 안 되면 틀린 바이트를 �로 바꿔요.
pub fn decode_output(bytes: &[u8], oem: &dyn Fn(&[u8]) -> Option<String>) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => oem(bytes).unwrap_or_else(|| String::from_utf8_lossy(bytes).to_string()),
    }
}

/// 막힌 이름 바꾸기를 해 보는 횟수와 그 사이(모두 10초쯤).
pub const RENAME_TRIES: u32 = 20;
const RENAME_PAUSE: Duration = Duration::from_millis(500);

/// 파일 이름을 바꿔요. 백신이 막 쓴 파일을 잠깐 붙들었거나 옛 파일이 아직 덜 놓였으면(윈도우 오류 5 · 32 · 33) 조금
/// 쉬었다 다시 해 봐요(설치 전 점검 OPSINSTALL-2: 한 번만 해 봐서 그 잠깐에 설치가 멈췄어요). 다른 오류는 바로 돌려줘요.
pub fn rename_with_wait(
    from: &Path,
    to: &Path,
    rename: &mut dyn FnMut(&Path, &Path) -> std::io::Result<()>,
    pause: &mut dyn FnMut(Duration),
) -> std::io::Result<()> {
    let mut left = RENAME_TRIES;
    loop {
        left -= 1;
        match rename(from, to) {
            Err(e) if left > 0 && matches!(e.raw_os_error(), Some(5 | 32 | 33)) => {
                pause(RENAME_PAUSE);
            }
            done => return done,
        }
    }
}

#[cfg(windows)]
pub use win::{oem_code_page, run_quiet};

#[cfg(windows)]
mod win {
    use super::super::{pending_delete_under, pending_entries, Found, Step};
    use crate::launcher::{hello_version, read_current, write_current, SERVICE_NAME};
    use crate::ops::win::{exe_from_image_path, CLOUDFLARED_SERVICE};
    use crate::ops::win_real::{reg_multi_bytes, reg_string, service_state, CREATE_NO_WINDOW};
    use crate::winsvc;
    use std::fs;
    use std::io::Read;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Globalization::{
        GetOEMCP, MultiByteToWideChar, CP_OEMCP, MB_ERR_INVALID_CHARS,
    };

    /// 셸 도구 하나를 기다리는 가장 긴 때.
    const RUN_WAIT: Duration = Duration::from_secs(300);
    /// 다시 시작할 때 할 일을 적어 두는 레지스트리 자리.
    const SESSION_MANAGER: &str = r"SYSTEM\CurrentControlSet\Control\Session Manager";

    pub fn found_now(program_dir: &Path, data_dir: &Path) -> Found {
        let state = service_state(SERVICE_NAME);
        let cf_key = format!(r"SYSTEM\CurrentControlSet\Services\{CLOUDFLARED_SERVICE}");
        let installed = ["ProgramFiles(x86)", "ProgramFiles"]
            .iter()
            .filter_map(|var| std::env::var_os(var).filter(|v| !v.is_empty()))
            .map(|base| {
                PathBuf::from(base)
                    .join("cloudflared")
                    .join("cloudflared.exe")
            })
            .find(|exe| exe.is_file());
        // 윈도우가 다음에 켤 때 옮기거나 지우려고 적어 둔 경로들(`MoveFileExW`의 `MOVEFILE_DELAY_UNTIL_REBOOT`가
        // 여기에 적어요). 값이 없거나 못 읽으면 없는 것으로 봐요.
        let pending: Vec<String> = [
            "PendingFileRenameOperations",
            "PendingFileRenameOperations2",
        ]
        .iter()
        .filter_map(|name| reg_multi_bytes(SESSION_MANAGER, name))
        .flat_map(|bytes| pending_entries(&bytes))
        .collect();
        Found {
            service: matches!(state, Some("running") | Some("stopped")),
            service_running: state == Some("running"),
            current: read_current(program_dir).ok(),
            cloudflared_service: service_state(CLOUDFLARED_SERVICE) != Some("missing"),
            cloudflared_exe: exe_from_image_path(reg_string(&cf_key, "ImagePath").as_deref()).ok(),
            cloudflared_installed: installed,
            data_version: crate::ops::runlog::read_last_version(data_dir),
            pending_delete: pending_delete_under(&pending, &[program_dir, data_dir]),
        }
    }

    /// 이 PC의 OEM 코드 페이지(한국어 윈도우는 949).
    pub fn oem_code_page() -> u32 {
        // SAFETY: 인자 없는 읽기 전용 호출이에요.
        unsafe { GetOEMCP() }
    }

    /// OEM 코드 페이지로 풀어요. 그 코드 페이지에 없는 바이트가 있으면 None이에요.
    fn oem_text(bytes: &[u8]) -> Option<String> {
        let len = i32::try_from(bytes.len()).ok().filter(|n| *n > 0)?;
        // SAFETY: 입력은 `len` 바이트의 살아 있는 슬라이스예요. 첫 호출은 쓰지 않고 길이만 물어요.
        let need = unsafe {
            MultiByteToWideChar(
                CP_OEMCP,
                MB_ERR_INVALID_CHARS,
                bytes.as_ptr(),
                len,
                std::ptr::null_mut(),
                0,
            )
        };
        let mut wide = vec![0u16; usize::try_from(need).ok().filter(|n| *n > 0)?];
        // SAFETY: `wide`는 `need`개의 u16 자리를 가져요.
        let got = unsafe {
            MultiByteToWideChar(
                CP_OEMCP,
                MB_ERR_INVALID_CHARS,
                bytes.as_ptr(),
                len,
                wide.as_mut_ptr(),
                need,
            )
        };
        wide.truncate(usize::try_from(got).ok().filter(|n| *n > 0)?);
        String::from_utf16(&wide).ok()
    }

    /// 창 없이 띄워 기다려요. 표준 출력은 버리고, `keep_stderr`면 실패 때 표준 오류의 첫 줄을 붙여요.
    pub fn run_quiet(
        program: &Path,
        args: &[&str],
        keep_stderr: bool,
        wait: Duration,
    ) -> Result<(), String> {
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(if keep_stderr {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("띄우지 못했어요({})", crate::log::io_kind(&e)))?;
        let reader = child.stderr.take().map(|mut err| {
            std::thread::spawn(move || {
                let mut bytes = Vec::new();
                let _ = (&mut err).take(64 * 1024).read_to_end(&mut bytes);
                bytes
            })
        });
        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if started.elapsed() < wait => {
                    std::thread::sleep(Duration::from_millis(100))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("시간이 넘었어요".to_string());
                }
            }
        };
        let err = reader
            .and_then(|r| r.join().ok())
            .map(|b| super::decode_output(&b, &oem_text))
            .unwrap_or_default();
        if status.success() {
            return Ok(());
        }
        let code = status
            .code()
            .map_or_else(|| "?".to_string(), |c| c.to_string());
        match err.lines().map(str::trim).find(|l| !l.is_empty()) {
            Some(first) => Err(format!("끝 코드 {code}: {first}")),
            None => Err(format!("끝 코드 {code}")),
        }
    }

    /// 임시 이름으로 복사한 뒤 이름을 바꿔요(잠깐 막히면 기다려요. `rename_with_wait`).
    fn copy_file(from: &Path, to: &Path) -> Result<(), String> {
        let kind = |e: std::io::Error| crate::log::io_kind(&e);
        if let Some(dir) = to.parent() {
            fs::create_dir_all(dir).map_err(kind)?;
        }
        let mut tmp = to.as_os_str().to_os_string();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        fs::copy(from, &tmp).map_err(kind)?;
        super::rename_with_wait(
            &tmp,
            to,
            &mut |a, b| fs::rename(a, b),
            &mut std::thread::sleep,
        )
        .map_err(|e| {
            let _ = fs::remove_file(&tmp);
            kind(e)
        })
    }

    fn wait_hello(listen: std::net::SocketAddr, wait: Duration) -> Result<(), String> {
        let until = Instant::now() + wait;
        loop {
            if hello_version(listen, Duration::from_secs(2)).is_some() {
                return Ok(());
            }
            if Instant::now() >= until {
                return Err("서버가 답하지 않아요".to_string());
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    /// 폴더를 지워요. 못 지우는 파일·폴더(지금 도는 exe 등)는 다시 시작할 때 지우게 맡기고 참을 돌려줘요.
    fn remove_dir(dir: &Path) -> Result<bool, String> {
        let list = match fs::read_dir(dir) {
            Ok(list) => list,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(crate::log::io_kind(&e)),
        };
        let mut later = false;
        for entry in list.flatten() {
            let path = entry.path();
            let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
            if is_dir {
                later |= remove_dir(&path)?;
            } else if fs::remove_file(&path).is_err() {
                winsvc::delete_on_reboot(&path)?;
                later = true;
            }
        }
        if fs::remove_dir(dir).is_err() {
            winsvc::delete_on_reboot(dir)?;
            later = true;
        }
        Ok(later)
    }

    /// 단계 하나. `Ok(Some(글))`이면 '됐어요' 대신 그 글을 써요.
    pub fn run_step(step: &Step) -> Result<Option<String>, String> {
        if let Step::RemoveDir(dir) = step {
            return remove_dir(dir)
                .map(|later| later.then(|| "다시 시작하면 마저 지워져요".to_string()));
        }
        // 사본을 남겼으면 덧붙이는 말이 없고(`run_plan_with`가 그걸로 알아요), 자료가 없었으면 그렇다고 써요.
        if let Step::KeepDb { data_dir, from } = step {
            use crate::clock::{Clock, SystemClock};
            return super::super::keep_db(data_dir, from, SystemClock.pc_now_ms())
                .map(|kept| kept.is_none().then(|| "자료가 아직 없어요".to_string()))
                .map_err(|e| crate::log::io_kind(&e));
        }
        run_simple(step).map(|()| None)
    }

    fn run_simple(step: &Step) -> Result<(), String> {
        let io = |e: std::io::Error| crate::log::io_kind(&e);
        match step {
            Step::Say(_) => Ok(()),
            Step::StopService { name, wait_s } => {
                winsvc::stop_service(name, Duration::from_secs(u64::from(*wait_s)))
            }
            Step::MkDir(dir) => fs::create_dir_all(dir).map_err(io),
            Step::CopyFile { from, to } => copy_file(from, to),
            Step::WriteCurrent {
                program_dir,
                version,
            } => write_current(program_dir, version).map_err(io),
            Step::EnsureService(spec) => winsvc::ensure_service(spec),
            Step::FailureActions {
                name,
                restart_ms,
                reset_s,
            } => winsvc::set_failure_actions(name, *restart_ms, *reset_s),
            Step::Run { program, args, .. } => {
                let args: Vec<&str> = args.iter().map(String::as_str).collect();
                run_quiet(Path::new(program), &args, true, RUN_WAIT)
            }
            Step::StartService { name, wait_s } => {
                winsvc::start_service(name, Duration::from_secs(u64::from(*wait_s)))
            }
            Step::WaitHello { listen, wait_s } => {
                wait_hello(*listen, Duration::from_secs(u64::from(*wait_s)))
            }
            Step::OpenBrowser(url) => winsvc::open_browser(url),
            Step::ClearUpdateState { program_dir, all } => {
                super::super::clear_update_state(program_dir, *all).map_err(io)
            }
            // 토큰이 섞일 수 있어서 표준 출력·오류를 모두 버리고 끝 코드만 써요.
            Step::CloudflaredInstall { exe, token } => run_quiet(
                exe,
                &["service", "install", token.secret()],
                false,
                RUN_WAIT,
            ),
            Step::DeleteService(name) => winsvc::delete_service(name),
            // 둘 다 `run_step`이 먼저 해요.
            Step::RemoveDir(_) | Step::KeepDb { .. } => Ok(()),
        }
    }
}
