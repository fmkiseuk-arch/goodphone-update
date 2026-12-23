//! 굳폰 재고 앱 0.7.5가 재고 서버와 이야기하는 논리예요.
//! 타우리 없는 동기 코드라서 리눅스에서 `cargo test`로 시험해요.

pub mod act;
pub mod address;
pub mod draft;
pub mod epoch;
pub mod extra;
pub mod http;
pub mod ids;
pub mod moves;
pub mod outbox;
pub mod photos;
pub mod register;
pub mod sales;
pub mod scan;
pub mod session;
pub mod slip;
pub mod stocktake;
pub mod store;
pub mod text;

/// 앱 판 번호(`tauri.conf.json`·`ui/app.js`와 같아요).
pub const APP_VERSION: &str = "0.7.5";
/// 모든 요청의 `User-Agent`(약속 0-2).
pub const USER_AGENT: &str = "goodphone-inventory/0.7.5 (Android)";
/// 빌드 때 넣은 서버 주소. 저장소에는 적지 않고, 없으면 시험용 주소예요.
pub const BUILD_URL: &str = match option_env!("GOODPHONE_INV_URL") {
    Some(u) => u,
    None => "https://inv.example.com",
};

/// `BUILD_URL`에서 `https://`와 첫 마디(`inv….`)를 뺀 도메인.
pub fn build_domain() -> &'static str {
    let rest = BUILD_URL.strip_prefix("https://").unwrap_or(BUILD_URL);
    match rest.split_once('.') {
        Some((_, d)) => d,
        None => rest,
    }
}
