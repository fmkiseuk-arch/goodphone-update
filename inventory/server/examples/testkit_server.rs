//! 스크립트용 시험 서버: 시험용 서버를 띄우고 stdin의 글 명령을 한 줄씩 해요.
//! 첫 줄 `READY http://127.0.0.1:<포트>`, 명령마다 `OK`·`OK <값>`·`ERR <까닭>` 한 줄. 로그는 stderr로만 가요.

use goodphone_server::log::Log;
use goodphone_server::testkit::{Opts, TestServer};
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "사용법: testkit_server [--now <ms>] [--data-dir <폴더>] [--no-world]";

fn parse_args(mut args: impl Iterator<Item = String>) -> Option<Opts> {
    let mut opts = Opts::default();
    while let Some(flag) = args.next() {
        match flag.as_str() {
            "--now" => opts.now_ms = args.next()?.parse().ok()?,
            "--data-dir" => opts.data_dir = Some(PathBuf::from(args.next()?)),
            "--no-world" => opts.world = false,
            _ => return None,
        }
    }
    Some(opts)
}

fn main() -> ExitCode {
    let Some(mut opts) = parse_args(std::env::args().skip(1)) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    // 로그는 stderr로만 보내요(stdout은 글 명령 답만 써요).
    opts.log = Some(Log::stderr());
    let ts = TestServer::start_with(opts);
    let stdout = io::stdout();
    let say = |text: &str| {
        let mut out = stdout.lock();
        // 읽는 쪽이 닫혔으면 더 할 일이 없어요.
        let ok = writeln!(out, "{text}").and_then(|_| out.flush()).is_ok();
        ok
    };
    if !say(&format!("READY {}", ts.base)) {
        return ExitCode::SUCCESS;
    }
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let line = line.trim();
        if line == "quit" {
            break;
        }
        if line.is_empty() {
            continue;
        }
        let answer = match ts.command(line) {
            Ok(v) if v.is_empty() => "OK".to_string(),
            Ok(v) => format!("OK {v}"),
            Err(why) => format!("ERR {why}"),
        };
        if !say(&answer) {
            break;
        }
    }
    drop(ts);
    ExitCode::SUCCESS
}
