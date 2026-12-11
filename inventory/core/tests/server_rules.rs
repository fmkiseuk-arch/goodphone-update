//! 서버와 앱이 같이 쓰는 번호 규칙: 손입력 모양(number_ok)과 원문 다시 읽기(number_matches). 값은 모두 가짜예요.
use goodphone_core::*;

#[test]
fn manual_iphone_is_ten_mixed() {
    assert!(number_ok(&Brand::Apple, "TESTSN0001"));
    assert!(!number_ok(&Brand::Apple, "TESTSN000012"));
    assert!(!number_ok(&Brand::Apple, "0000000001"));
    assert!(!number_ok(&Brand::Apple, "TESTSNABCD"));
    assert!(!number_ok(&Brand::Apple, "testsn0001"));
    assert!(!number_ok(&Brand::Apple, "TESTSN 001"));
}

#[test]
fn manual_galaxy_is_seven_digits() {
    assert!(number_ok(&Brand::Samsung, "0000001"));
    assert!(!number_ok(&Brand::Samsung, "000001"));
    assert!(!number_ok(&Brand::Samsung, "00000012"));
    assert!(!number_ok(&Brand::Samsung, "000000A"));
    assert!(!number_ok(&Brand::Unknown, "0000001"));
    assert!(!number_ok(&Brand::Unknown, "TESTSN0001"));
}

#[test]
fn raw_with_format() {
    assert!(number_matches(&Brand::Samsung, "0000001", "SMA175AA00000018", Some("CODE_128")));
    assert!(!number_matches(&Brand::Samsung, "0000002", "SMA175AA00000018", Some("CODE_128")));
    assert!(number_matches(&Brand::Samsung, "0000001", "AXE0000001F", Some("DATA_MATRIX")));
    assert!(number_matches(&Brand::Apple, "TESTSN0001", "STESTSN0001", Some("CODE_128")));
    assert!(number_matches(&Brand::Apple, "TESTSN000012", "STESTSN000012", Some("CODE_39")));
    assert!(number_matches(&Brand::Samsung, "0000003", "CT85M0000003-", Some("CODE_39")));
    assert!(!number_matches(&Brand::Samsung, "0000001", "SMA175AA00000019", Some("CODE_128")));
    assert!(!number_matches(&Brand::Apple, "0000001", "SMA175AA00000018", Some("CODE_128")));
}

#[test]
fn raw_without_format_tries_each() {
    assert!(number_matches(&Brand::Samsung, "0000001", "AXE0000001F", None));
    assert!(number_matches(&Brand::Samsung, "0000001", "SMA175AA00000018", None));
    assert!(number_matches(&Brand::Apple, "TESTSN0001", "STESTSN0001", None));
    assert!(!number_matches(&Brand::Samsung, "0000001", "QR-아무글", None));
}

#[test]
fn raw_is_not_trimmed() {
    assert!(number_matches(&Brand::Samsung, "1003999", "CT0UM1003999 ", Some("CODE_128")));
    assert!(!number_matches(&Brand::Samsung, "1003999", "CT0UM1003999", Some("CODE_128")));
}
