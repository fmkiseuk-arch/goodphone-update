//! 판매 ② 계획 A Task 3: 가리기(약속 1-5)와 잠그기·열쇠 파일(약속 1-6).

use goodphone_server::slip::lock::{
    fingerprint, load_or_make, open, seal, write_key, KeyErr, KEY_FILE,
};
use goodphone_server::slip::mask::{mask, MaskKind};

#[test]
fn mask_table() {
    let cases: [(MaskKind, &str, &str); 14] = [
        (MaskKind::Name, "홍", "홍"),
        (MaskKind::Name, "홍길", "홍*"),
        (MaskKind::Name, "홍시험", "홍*험"),
        (MaskKind::Name, "남궁시험이", "남***이"),
        (MaskKind::Name, "  홍시험 ", "홍*험"),
        (MaskKind::Phone, "010-0000-1234", "010-****-1234"),
        (MaskKind::Phone, "01000001234", "010-****-1234"),
        (MaskKind::Phone, "0212345678", "02-****-5678"),
        (MaskKind::Rrn, "900101-1000000", "900101-1******"),
        (MaskKind::Rrn, "9001011000000", "900101-1******"),
        (MaskKind::Corp, "110111-0000000", "110111-*******"),
        (MaskKind::Account, "123-456-789012", "123-***-****12"),
        (
            MaskKind::Addr,
            "서울시 가나구 다라로 12 3층",
            "서울시 가나구 다라로…",
        ),
        (MaskKind::Addr, "서울시 가나구", "서울시 가나구"),
    ];
    for (kind, input, want) in cases {
        assert_eq!(mask(kind, input), want, "{kind:?} {input}");
    }
}

#[test]
fn mask_never_shows_middle_digits() {
    // 모양이 이상한 전화번호도 끝 네 자리 말고는 숫자를 보이지 않아요.
    assert_eq!(mask(MaskKind::Phone, "0101234"), "***1234");
    assert_eq!(mask(MaskKind::Rrn, "12345"), "*****");
    assert_eq!(mask(MaskKind::Name, ""), "");
}

#[test]
fn seal_open_round_trip() {
    let key = [7u8; 32];
    let plain = "{\"row\":[[\"고객명\",\"홍시험\"]]}".as_bytes();
    let sealed = seal(&key, "0a1b2c3d", plain);
    assert_eq!(sealed[0], 0x01, "머리 바이트");
    assert_eq!(sealed.len(), 1 + 12 + plain.len() + 16);
    assert!(
        !sealed.windows(9).any(|w| w == "홍시험".as_bytes()),
        "평문이 보이지 않아요"
    );
    assert_eq!(open(&key, "0a1b2c3d", &sealed).as_deref(), Some(plain));
}

#[test]
fn open_fails_on_other_rid() {
    let key = [7u8; 32];
    let sealed = seal(&key, "0a1b2c3d", b"x");
    assert_eq!(open(&key, "0a1b2c3e", &sealed), None);
}

#[test]
fn open_fails_on_other_key_or_flipped_byte() {
    let key = [7u8; 32];
    let sealed = seal(&key, "0a1b2c3d", b"hello");
    assert_eq!(open(&[8u8; 32], "0a1b2c3d", &sealed), None);
    for i in 0..sealed.len() {
        let mut bad = sealed.clone();
        bad[i] ^= 0x40;
        assert_eq!(open(&key, "0a1b2c3d", &bad), None, "{i}번째 바이트");
    }
    assert_eq!(open(&key, "0a1b2c3d", &sealed[..20]), None);
}

#[test]
fn two_seals_differ() {
    let key = [7u8; 32];
    assert_ne!(seal(&key, "0a1b2c3d", b"x"), seal(&key, "0a1b2c3d", b"x"));
}

#[test]
fn fingerprint_is_16_hex() {
    let f = fingerprint(&[7u8; 32]);
    assert_eq!(f.len(), 16);
    assert!(f
        .bytes()
        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    assert_ne!(f, fingerprint(&[8u8; 32]));
}

#[test]
fn key_made_once_and_kept() {
    let dir = tempfile::tempdir().unwrap();
    let a = load_or_make(dir.path(), false).unwrap();
    let b = load_or_make(dir.path(), true).unwrap();
    assert_eq!(a, b);
    assert_ne!(a, [0u8; 32]);
    assert_eq!(std::fs::read(dir.path().join(KEY_FILE)).unwrap().len(), 32);
}

#[test]
fn key_missing_when_slips_exist() {
    let dir = tempfile::tempdir().unwrap();
    assert!(matches!(
        load_or_make(dir.path(), true),
        Err(KeyErr::Missing)
    ));
    assert!(!dir.path().join(KEY_FILE).exists(), "새로 만들지 않아요");
}

#[test]
fn broken_key_file_is_not_replaced() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join(KEY_FILE), b"short").unwrap();
    assert!(matches!(load_or_make(dir.path(), false), Err(KeyErr::Bad)));
    assert_eq!(std::fs::read(dir.path().join(KEY_FILE)).unwrap(), b"short");
}

#[test]
fn write_key_never_overwrites() {
    let dir = tempfile::tempdir().unwrap();
    write_key(dir.path(), &[1u8; 32]).unwrap();
    write_key(dir.path(), &[2u8; 32]).unwrap();
    assert_eq!(load_or_make(dir.path(), true).unwrap(), [1u8; 32]);
}
