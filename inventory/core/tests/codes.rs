use goodphone_core::*;

#[test] fn luhn_accepts_valid_imei() { assert!(luhn_ok("490154203237518")); }
#[test] fn luhn_rejects_changed_digit() { assert!(!luhn_ok("490154203237519")); }
#[test] fn galaxy_rep_no_is_last_seven() { assert_eq!(galaxy_rep_no("490154203237518").as_deref(), Some("3237518")); }
#[test] fn galaxy_rep_no_none_for_bad_imei() { assert_eq!(galaxy_rep_no("490154203237519"), None); }
#[test] fn classify_imei() { assert_eq!(classify(" 490154203237518 ").0, Kind::Imei); }
#[test] fn rejects_imei_with_bad_check_digit() { assert_eq!(classify("490154203237519").0, Kind::Other); }
#[test] fn classify_apple_serial() { assert_eq!(classify("fhpkhgtx0d"), (Kind::Alnum10, "FHPKHGTX0D".into())); }
#[test] fn classify_samsung_model() { assert_eq!(classify("SM-S948NZKEKOO").0, Kind::SamsungModel); }
#[test] fn classify_apple_part() { assert_eq!(classify("MYMJ3KH/A").0, Kind::ApplePart); }
#[test] fn classify_ean13() { assert_eq!(classify("8806095426280").0, Kind::Ean13); }
#[test] fn classify_upca_pads_zero() { assert_eq!(classify("194253397199"), (Kind::Ean13, "0194253397199".into())); }
#[test] fn all_digits_ten_is_other() { assert_eq!(classify("0364032123").0, Kind::Other); }
