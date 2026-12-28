use goodphone_core::report_file_name;

#[test] fn report_name_from_epoch() {
    // 2026-12-02 01:02:03 UTC
    assert_eq!(report_file_name(1_796_173_323_000), "report-20261202-010203.json");
}

#[test] fn report_name_pads_single_digits() {
    // 1970-01-01 00:00:00 UTC
    assert_eq!(report_file_name(0), "report-19700101-000000.json");
}

#[test] fn report_name_handles_leap_day() {
    // 2028-02-29 23:59:59 UTC
    assert_eq!(report_file_name(1_835_481_599_000), "report-20280229-235959.json");
}
