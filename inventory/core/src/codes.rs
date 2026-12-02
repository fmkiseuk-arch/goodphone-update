//! 바코드 값 하나를 보고 무엇인지 나누고 검증해요.

use serde::{Deserialize, Serialize};

/// 바코드 값의 종류. 영어·숫자 섞인 번호는 길이로만 나누고, 브랜드는 라벨 묶음을 보고 정해요.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum Kind {
    Imei,
    Alnum10,
    Alnum11,
    Alnum12,
    SamsungModel,
    ApplePart,
    Ean13,
    Other,
}

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// Luhn 검증 숫자가 맞는지(IMEI 마지막 자리).
pub fn luhn_ok(digits: &str) -> bool {
    if !all_digits(digits) {
        return false;
    }
    let sum: u32 = digits
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| {
            let d = u32::from(b - b'0');
            if i % 2 == 1 {
                let x = d * 2;
                if x > 9 { x - 9 } else { x }
            } else {
                d
            }
        })
        .sum();
    sum.is_multiple_of(10)
}

/// EAN-13 검증 숫자가 맞는지.
pub fn ean13_ok(digits: &str) -> bool {
    if digits.len() != 13 || !all_digits(digits) {
        return false;
    }
    let sum: u32 = digits
        .bytes()
        .enumerate()
        .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 1 { 3 } else { 1 })
        .sum();
    sum.is_multiple_of(10)
}

/// 올바른 IMEI면 뒤 7자리(갤럭시 국내 일련번호로 보이는 값).
pub fn galaxy_rep_no(imei: &str) -> Option<String> {
    let s = imei.trim();
    (s.len() == 15 && luhn_ok(s)).then(|| s[8..].to_string())
}

/// 값을 정리(앞뒤 공백 제거, 대문자)하고 종류를 나눠요.
pub fn classify(raw: &str) -> (Kind, String) {
    let v = raw.trim().to_uppercase();
    if all_digits(&v) {
        return match v.len() {
            15 if luhn_ok(&v) => (Kind::Imei, v),
            13 if ean13_ok(&v) => (Kind::Ean13, v),
            12 if ean13_ok(&format!("0{v}")) => (Kind::Ean13, format!("0{v}")),
            _ => (Kind::Other, v),
        };
    }
    if v.starts_with("SM-") {
        return (Kind::SamsungModel, v);
    }
    if v.ends_with("/A") && (8..=10).contains(&v.len()) {
        return (Kind::ApplePart, v);
    }
    let alnum = v.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    let has_letter = v.bytes().any(|b| b.is_ascii_uppercase());
    let has_digit = v.bytes().any(|b| b.is_ascii_digit());
    if alnum && has_letter && has_digit {
        return match v.len() {
            10 => (Kind::Alnum10, v),
            11 => (Kind::Alnum11, v),
            12 => (Kind::Alnum12, v),
            _ => (Kind::Other, v),
        };
    }
    (Kind::Other, v)
}
