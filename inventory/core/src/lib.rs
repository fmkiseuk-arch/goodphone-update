//! 굳폰 재고 공용 번호 규칙. 앱과 서버가 같은 규칙을 써요.

mod codes;
mod label;

pub use codes::{classify, ean13_ok, galaxy_rep_no, luhn_ok, Kind};
pub use label::{analyze, group_reads, guess_unit, Analysis, Brand, Read, UnitGuess};
