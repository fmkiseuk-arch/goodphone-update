//! 굳폰 재고 공용 번호 규칙. 앱과 서버가 같은 규칙을 써요.

mod codes;
mod label;
mod report;

pub use codes::{classify, ean13_ok, luhn_ok, samsung_kr_serial, Kind};
pub use report::report_file_name;
pub use label::{analyze, analyze_live, group_reads, guess_unit, Analysis, Brand, Read, UnitGuess, LIVE_GAP_MS};
