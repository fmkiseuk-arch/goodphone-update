//! 손님 값 가리기(판매 ② 약속 1-5). 화면의 `slip-fields.js` `mask`와 같은 규칙이에요.

use super::body::phone_shape;

/// 가릴 값의 종류.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MaskKind {
    /// 고객명·대리인·예금주.
    Name,
    /// 전화번호·대리인 연락처.
    Phone,
    /// 주민번호(외국인 등록번호 포함).
    Rrn,
    /// 법인번호.
    Corp,
    /// 계좌.
    Account,
    /// 택배주소.
    Addr,
}

/// 숫자를 모두 `*`로(모양을 알 수 없는 값).
fn stars_digits(s: &str, keep_last: usize) -> String {
    let total = s.chars().filter(char::is_ascii_digit).count();
    let mut seen = 0;
    s.chars()
        .map(|c| {
            if c.is_ascii_digit() {
                seen += 1;
                if seen > total.saturating_sub(keep_last) {
                    return c;
                }
                '*'
            } else {
                c
            }
        })
        .collect()
}

/// 값을 종류대로 가려요. 빈 글은 빈 글이에요.
pub fn mask(kind: MaskKind, s: &str) -> String {
    let t = s.trim();
    match kind {
        MaskKind::Name => {
            let c: Vec<char> = t.chars().collect();
            match c.len() {
                0 | 1 => t.to_string(),
                2 => format!("{}*", c[0]),
                n => format!("{}{}{}", c[0], "*".repeat(n - 2), c[n - 1]),
            }
        }
        MaskKind::Phone => match phone_shape(t) {
            Some(p) => {
                let parts: Vec<&str> = p.split('-').collect();
                format!("{}-{}-{}", parts[0], "*".repeat(parts[1].len()), parts[2])
            }
            None => stars_digits(t, 4),
        },
        MaskKind::Rrn | MaskKind::Corp => {
            let d: String = t.chars().filter(char::is_ascii_digit).collect();
            if d.len() != 13 || d.len() != t.chars().filter(|c| *c != '-').count() {
                return "*".repeat(t.chars().count());
            }
            if kind == MaskKind::Rrn {
                format!("{}-{}******", &d[..6], &d[6..7])
            } else {
                format!("{}-*******", &d[..6])
            }
        }
        MaskKind::Account => {
            let total = t.chars().filter(char::is_ascii_digit).count();
            let mut i = 0;
            t.chars()
                .map(|c| {
                    if !c.is_ascii_digit() {
                        return c;
                    }
                    i += 1;
                    if i <= 3 || i > total.saturating_sub(2) {
                        c
                    } else {
                        '*'
                    }
                })
                .collect()
        }
        MaskKind::Addr => {
            if t.chars().count() <= 12 {
                t.to_string()
            } else {
                let head: String = t.chars().take(12).collect();
                format!("{}…", head.trim_end())
            }
        }
    }
}
