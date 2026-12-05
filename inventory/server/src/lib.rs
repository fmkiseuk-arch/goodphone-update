//! 굳폰 재고 서버(가게 PC). 앱 API(`/api/v1`)를 받고 출퇴근 입구에 직원을 물어요.

pub mod clock;
pub mod config;
pub mod db;
pub mod disk;
pub mod door;
pub mod error;
pub mod events;
pub mod ids;
pub mod jcs;
pub mod limits;
pub mod log;
pub mod mode;

/// 시험용 도구(`testkit` 피처)를 넣어 빌드했는지. `cargo test`는 켜고 진짜 exe는 꺼요.
pub const TESTKIT: bool = cfg!(feature = "testkit");

/// 서버 판 번호(`Cargo.toml`의 `version`).
pub fn server_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
