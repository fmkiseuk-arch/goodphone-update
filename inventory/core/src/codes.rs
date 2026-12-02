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
    /// 삼성 국내 라벨 바코드: "SM" + 모델 + 7자리(폰클 일련번호) + 1자리
    SamsungKr,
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

fn is_samsung_kr(v: &str) -> bool {
    v.len() >= 12
        && v.starts_with("SM")
        && v.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        && v.as_bytes()[v.len() - 8..].iter().all(u8::is_ascii_digit)
}

/// 삼성 국내 라벨 바코드("SM" + 모델 + 7자리 + 1자리)에서 폰클 7자리 번호를 꺼내요.
/// 2026-12-02 갤럭시 A17 박스 한 개로 찾은 규칙이에요(마지막 1자리의 계산법은 아직 몰라요).
/// 같은 7자리가 라벨 오른쪽 데이터매트릭스("AXE" + 7자리 + "A")에도 있어요.
pub fn samsung_kr_serial(raw: &str) -> Option<String> {
    let v = raw.trim().to_uppercase();
    is_samsung_kr(&v).then(|| v[v.len() - 8..v.len() - 1].to_string())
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
    if is_samsung_kr(&v) {
        return (Kind::SamsungKr, v);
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
