//! 업데이트 서명 열쇠 도구(개발자용·예비용. 서버 exe에도 안내서에도 들어가지 않아요). 사장님은
//! `inventory/tools/keygen.html`로 열쇠를 만들어요.
//!
//! - `cargo run --example update_key -- keygen [--force]`: 새 씨앗 → 공개 열쇠를 `src/update/update_key.hex`에 써요
//!   (0이 아닌 열쇠가 이미 있으면 `--force` 없이는 멈춰요). 씨앗은 표준 출력에 한 번만 찍고 파일로 쓰지 않아요.
//! - `cargo run --example update_key -- sign <exe.gz> <판> <out.json>`: 환경 변수 `UPDATE_SIGNING_KEY`로 서명해
//!   판 정보를 써요. 실패하면 표준 오류에 까닭, 끝 코드 1.
//! - `cargo run --example update_key -- pack <exe> <판> <out_dir>`: exe를 gzip(7MB까지)하고 `UPDATE_SIGNING_KEY`로
//!   서명해 `out_dir`에 `goodphone-server-<판>.exe.gz`·`.json`을 써요. 실패하면 아무 파일도 남기지 않아요.

use goodphone_server::{ids, update};
use ring::rand::{SecureRandom, SystemRandom};
use std::path::Path;
use std::process::ExitCode;

const KEY_FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/src/update/update_key.hex");
const SEED_WARNING: &str = "이 글이 서명 열쇠예요. GitHub 비밀값 UPDATE_SIGNING_KEY에만 붙여 넣고, 저장소·드라이브·채팅방·파일에 두지 마세요.";
const USAGE: &str =
    "사용법: update_key keygen [--force] | update_key sign <exe.gz> <판> <out.json> | \
update_key pack <exe> <판> <out_dir>";

fn keygen(force: bool) -> Result<(), String> {
    let current = std::fs::read_to_string(KEY_FILE).unwrap_or_default();
    let has_key = current.trim().bytes().any(|c| c != b'0');
    if has_key && !force {
        return Err("update_key.hex에 이미 열쇠가 있어요. 바꾸려면 --force를 붙여요".to_string());
    }
    let mut seed = [0u8; 32];
    SystemRandom::new()
        .fill(&mut seed)
        .map_err(|_| "무작위 바이트를 만들지 못했어요".to_string())?;
    let public = update::public_from_seed(&seed);
    std::fs::write(KEY_FILE, format!("{}\n", ids::hex(&public)))
        .map_err(|e| format!("update_key.hex를 쓰지 못했어요: {e}"))?;
    println!("{SEED_WARNING}");
    println!("{}", ids::hex(&seed));
    println!("{SEED_WARNING}");
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match args.as_slice() {
        ["keygen"] => keygen(false),
        ["keygen", "--force"] => keygen(true),
        ["sign", exe, version, out] => update::sign_cli(
            Path::new(exe),
            version,
            Path::new(out),
            std::env::var("UPDATE_SIGNING_KEY").ok().as_deref(),
            &update::embedded_key(),
        ),
        ["pack", exe, version, out_dir] => update::pack_cli(
            Path::new(exe),
            version,
            Path::new(out_dir),
            std::env::var("UPDATE_SIGNING_KEY").ok().as_deref(),
            &update::embedded_key(),
        )
        .map(|out| {
            println!("{}", out.exe_gz.display());
            println!("{}", out.manifest.display());
        }),
        _ => {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}
