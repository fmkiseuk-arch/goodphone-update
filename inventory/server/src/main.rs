//! 굳폰 재고 서버 실행 파일. 지금은 인자를 읽어 설정을 만들기만 해요(서버 띄우기는 뒤에 이어요).

use goodphone_server::config::ServerConfig;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "사용법: goodphone-server run --data-dir <폴더> [--listen 127.0.0.1:47180]";

/// `run --data-dir <폴더> [--listen <주소>]`를 읽어요. 모양이 다르면 `None`이에요.
fn parse_args(mut args: impl Iterator<Item = OsString>) -> Option<ServerConfig> {
    if args.next()? != "run" {
        return None;
    }
    let mut data_dir: Option<PathBuf> = None;
    let mut listen = None;
    while let Some(flag) = args.next() {
        let value = args.next()?;
        match flag.to_str()? {
            "--data-dir" if data_dir.is_none() && !value.is_empty() => {
                data_dir = Some(PathBuf::from(value))
            }
            "--listen" if listen.is_none() => listen = Some(value.to_str()?.parse().ok()?),
            _ => return None,
        }
    }
    let mut cfg = ServerConfig::new(data_dir?);
    if let Some(listen) = listen {
        cfg.listen = listen;
    }
    Some(cfg)
}

fn main() -> ExitCode {
    let Some(cfg) = parse_args(std::env::args_os().skip(1)) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    println!(
        "아직 서버가 없어요(데이터 폴더 {}, 주소 {})",
        cfg.data_dir.display(),
        cfg.listen
    );
    ExitCode::SUCCESS
}
