//! 무작위 값·열쇠·해시·HMAC·UUID 확인·판 번호 견주기.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

/// 운영체제가 주는 무작위 `N`바이트.
pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    // 무작위 값 없이는 열쇠를 안전하게 만들 수 없어서, 못 읽으면 더 가지 않고 멈춰요.
    getrandom::fill(&mut buf).expect("운영체제의 무작위 값을 읽지 못했어요");
    buf
}

/// 소문자 16진수.
pub fn hex(b: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(b.len() * 2);
    for &x in b {
        s.push(char::from(DIGITS[usize::from(x >> 4)]));
        s.push(char::from(DIGITS[usize::from(x & 0x0f)]));
    }
    s
}

/// 소문자 16진수 글 → 바이트. 우리가 쓰는 16진수는 모두 소문자라서, 길이가 홀수이거나
/// 소문자 16진수가 아닌 글자(대문자 포함)가 있으면 `None`이에요.
pub fn unhex(s: &str) -> Option<Vec<u8>> {
    let b = s.as_bytes();
    if !b.len().is_multiple_of(2) {
        return None;
    }
    b.chunks_exact(2)
        .map(|pair| Some((lower_hex_digit(pair[0])? << 4) | lower_hex_digit(pair[1])?))
        .collect()
}

fn lower_hex_digit(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    }
}

/// 무작위 16바이트의 소문자 16진수 32자(서버 번호·DB 판 번호, 약속 4-3).
pub fn new_hex32() -> String {
    hex(&random_bytes::<16>())
}

/// 열쇠·대기표: `prefix` + 무작위 32바이트의 base64url(채움 글자 없이 43자, 약속 4-1).
pub fn new_token(prefix: &str) -> String {
    format!("{prefix}{}", URL_SAFE_NO_PAD.encode(random_bytes::<32>()))
}

/// SHA-256의 소문자 16진수 64자.
pub fn sha256_hex(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

/// HMAC-SHA256.
pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC은 어떤 길이의 열쇠든 받아요");
    mac.update(msg);
    mac.finalize().into_bytes().into()
}

/// 두 바이트 열이 같은지. 길이가 같으면 값과 상관없이 끝까지 견줘서, 걸리는 시간으로
/// 어디가 다른지 알 수 없어요(서명·열쇠 비교용). 길이가 다르면 바로 거짓이에요.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let diff = a
        .iter()
        .zip(b)
        .fold(0u8, |acc, (x, y)| std::hint::black_box(acc | (x ^ y)));
    diff == 0
}

/// UUID v4 꼴인지: 소문자 16진수와 하이픈 36자(8-4-4-4-12)이고, 셋째 묶음은 `4`로,
/// 넷째 묶음은 `8`·`9`·`a`·`b`로 시작해요.
pub fn is_uuid_v4(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            _ => lower_hex_digit(c).is_some(),
        })
        && b[14] == b'4'
        && matches!(b[19], b'8' | b'9' | b'a' | b'b')
}

/// 새 UUID v4(소문자, 하이픈).
pub fn new_uuid_v4() -> String {
    let mut b = random_bytes::<16>();
    b[6] = (b[6] & 0x0f) | 0x40; // 버전 4
    b[8] = (b[8] & 0x3f) | 0x80; // 변형 10xx(RFC 9562)
    let h = hex(&b);
    format!(
        "{}-{}-{}-{}-{}",
        &h[0..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

/// SHA-256 소문자 16진수 64자 꼴인지(사진 이름 등).
pub fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|c| lower_hex_digit(c).is_some())
}

/// 1~2,147,483,647에서 고르게 뽑은 무작위 정수(거래처·위치 번호, 약속 0-1).
pub fn random_id31() -> i64 {
    loop {
        let n = u32::from_le_bytes(random_bytes::<4>()) & 0x7fff_ffff;
        if n != 0 {
            return i64::from(n);
        }
    }
}

/// 판 번호 `숫자.숫자.숫자`(ASCII 숫자만)를 읽어요. 튜플로 견주면 숫자로 견준 것이에요
/// (`0.10.0` > `0.9.0`). 앞뒤 빈칸·`v`·`+`·넷째 숫자가 있거나 `u32`를 넘으면 `None`이에요.
pub fn version_triplet(s: &str) -> Option<(u32, u32, u32)> {
    let nums: Vec<u32> = s.split('.').map(version_number).collect::<Option<_>>()?;
    match nums[..] {
        [major, minor, patch] => Some((major, minor, patch)),
        _ => None,
    }
}

fn version_number(part: &str) -> Option<u32> {
    if part.is_empty() || !part.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    part.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn is_lower_hex(s: &str) -> bool {
        s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    }

    // 열쇠 글은 시험 출력에도 남기지 않아요: 실패 글에 값을 넣지 않아요.
    #[test]
    fn token_shape() {
        let a = new_token("gp1_");
        let b = new_token("gp1_");
        assert_eq!(a.len(), 47);
        assert!(a.starts_with("gp1_"));
        assert!(a["gp1_".len()..]
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-'));
        assert!(a != b);
    }

    #[test]
    fn hex32_shape() {
        let a = new_hex32();
        assert_eq!(a.len(), 32);
        assert!(is_lower_hex(&a), "{a}");
        assert_ne!(a, new_hex32());
    }

    #[test]
    fn sha256_known() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn hmac_known() {
        assert_eq!(
            hex(&hmac_sha256(&[b'k'; 32], b"gp-receipt-v1\n{}")),
            "382e7d26e6919f4711f733dcf07f74e0899e840a799ed469ff95c1e6b93b9bc3"
        );
    }

    #[test]
    fn uuid_v4_check() {
        assert!(is_uuid_v4("0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11"));
        for bad in [
            "0B6F6F0E-3C1A-4D5E-9A7B-2F1E8C9D0A11",
            "0b6f6f0e-3c1a-1d5e-9a7b-2f1e8c9d0a11",
            "0b6f6f0e-3c1a-4d5e-7a7b-2f1e8c9d0a11",
            "0b6f6f0e-3c1a-4d5e-ca7b-2f1e8c9d0a11",
            "0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a1",
            "0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a1g",
            "0b6f6f0e3-c1a-4d5e-9a7b-2f1e8c9d0a11",
            "0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11 ",
            "",
        ] {
            assert!(!is_uuid_v4(bad), "{bad:?}");
        }
        for _ in 0..200 {
            let u = new_uuid_v4();
            assert!(is_uuid_v4(&u), "{u}");
        }
    }

    #[test]
    fn random_id31_in_range() {
        for _ in 0..1000 {
            let n = random_id31();
            assert!((1..=2_147_483_647).contains(&n), "{n}");
        }
    }

    #[test]
    fn version_triplet_rules() {
        assert_eq!(version_triplet("0.1.0"), Some((0, 1, 0)));
        assert_eq!(version_triplet("10.20.30"), Some((10, 20, 30)));
        assert!(version_triplet("0.10.0").unwrap() > version_triplet("0.9.0").unwrap());
        for bad in [
            "0.1",
            "v0.1.0",
            "0.1.0.1",
            " 0.1.0",
            "0.1.0 ",
            "0.1.x",
            "",
            "+1.0.0",
            "0..1",
            "0.1.-1",
            "4294967296.0.0",
            "０.1.0",
        ] {
            assert_eq!(version_triplet(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn ct_eq_basic() {
        assert!(ct_eq(b"", b""));
        assert!(ct_eq(b"abc", b"abc"));
        assert!(!ct_eq(b"abc", b"abd"));
        assert!(!ct_eq(b"abc", b"ab"));
        assert!(!ct_eq(b"abc", b"abcd"));
    }

    #[test]
    fn unhex_reads_only_lowercase_pairs() {
        assert_eq!(unhex("00ff10"), Some(vec![0x00, 0xff, 0x10]));
        assert_eq!(unhex(""), Some(vec![]));
        let bytes = random_bytes::<16>();
        assert_eq!(unhex(&hex(&bytes)), Some(bytes.to_vec()));
        for bad in ["0", "0g", "FF", "+f", "f f", "가나"] {
            assert_eq!(unhex(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn sha256_hex_shape_check() {
        assert!(is_sha256_hex(&sha256_hex(b"abc")));
        assert!(!is_sha256_hex(&sha256_hex(b"abc").to_uppercase()));
        assert!(!is_sha256_hex(&"a".repeat(63)));
        assert!(!is_sha256_hex(&"a".repeat(65)));
        assert!(!is_sha256_hex(&"g".repeat(64)));
        assert!(!is_sha256_hex(""));
    }
}
