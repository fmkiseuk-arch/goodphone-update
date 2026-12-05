//! 굳폰 재고 서버 실행 파일: `run --data-dir <폴더> [--listen 127.0.0.1:47180]`으로 앱 API를 띄워요.
//! 끄는 신호는 아직 없어요(계획 3이 윈도우 서비스의 멈춤과 이어요. 시그널은 쓰지 않아요).

use goodphone_server::clock::SystemClock;
use goodphone_server::config::ServerConfig;
use goodphone_server::disk::RealDisk;
use goodphone_server::door::http::HttpDoor;
use goodphone_server::log::Log;
use goodphone_server::{build_state, jobs, serve, server_version, Parts};
use std::ffi::OsString;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

const USAGE: &str = "사용법: goodphone-server run --data-dir <폴더> [--listen 127.0.0.1:47180]";

/// `run --data-dir <폴더> [--listen <주소>]`를 읽어요. 모양이 다르거나 듣는 주소가 127.0.0.1이 아니면
/// `None`이에요(밖에서 바로 들어오지 못하게 127.0.0.1에만 들어요, 설계 3장).
fn parse_args(mut args: impl Iterator<Item = OsString>) -> Option<ServerConfig> {
    if args.next()? != "run" {
        return None;
    }
    let mut data_dir: Option<PathBuf> = None;
    let mut listen: Option<SocketAddr> = None;
    while let Some(flag) = args.next() {
        let value = args.next()?;
        match flag.to_str()? {
            "--data-dir" if data_dir.is_none() && !value.is_empty() => {
                data_dir = Some(PathBuf::from(value))
            }
            "--listen" if listen.is_none() => {
                let addr: SocketAddr = value.to_str()?.parse().ok()?;
                if addr.ip() != IpAddr::V4(Ipv4Addr::LOCALHOST) {
                    return None;
                }
                listen = Some(addr);
            }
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
    let listen = cfg.listen;
    let log = Log::stderr();
    let parts = Parts {
        cfg,
        pc_clock: Arc::new(SystemClock),
        door: Arc::new(HttpDoor::new()),
        disk: Arc::new(RealDisk),
        log: Arc::clone(&log),
    };
    // DB 열기와 설정 읽기는 런타임에 들어가기 전에 해요.
    let state = match build_state(parts) {
        Ok(state) => state,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(e) => {
            eprintln!("서버를 켜지 못했어요: {e}");
            return ExitCode::FAILURE;
        }
    };
    let served = runtime.block_on(async move {
        let listener = match tokio::net::TcpListener::bind(listen).await {
            Ok(listener) => listener,
            Err(e) => return Err(format!("{listen}에서 듣지 못했어요: {e}")),
        };
        let addr = listener.local_addr().unwrap_or(listen);
        log.line(
            "start",
            &[
                ("listen", addr.to_string()),
                ("version", server_version().to_string()),
            ],
        );
        // 켠 뒤 첫 `hello`와 그 문 열기 타이머가 여기서 시작해요(그때까지 앱 API는 `hello`만 답해요).
        let jobs = jobs::start(&state);
        let served = serve(state, listener, std::future::pending())
            .await
            .map_err(|e| format!("서버가 멈췄어요: {e}"));
        jobs.stop();
        served
    });
    match served {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(list: &[&str]) -> Option<ServerConfig> {
        parse_args(list.iter().map(OsString::from))
    }

    #[test]
    fn listen_is_only_127_0_0_1() {
        let cfg = parse(&["run", "--data-dir", "data", "--listen", "127.0.0.1:5000"]).unwrap();
        assert_eq!(cfg.listen, "127.0.0.1:5000".parse::<SocketAddr>().unwrap());
        let cfg = parse(&["run", "--data-dir", "data"]).unwrap();
        assert_eq!(cfg.listen, "127.0.0.1:47180".parse::<SocketAddr>().unwrap());
        for bad in [
            "0.0.0.0:47180",
            "192.168.0.10:47180",
            "127.0.0.2:47180",
            "[::1]:47180",
            "[::]:47180",
        ] {
            assert!(
                parse(&["run", "--data-dir", "data", "--listen", bad]).is_none(),
                "{bad}"
            );
        }
    }
}
