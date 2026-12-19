//! 앱이 서버 주소를 받는 규칙(약속 4-2): `^https://inv[a-z0-9-]*\.<도메인>$`.

/// 받으면 앞뒤 빈칸을 빼고 소문자로 바꾼 주소를 돌려줘요.
pub fn address_ok(input: &str, domain: &str) -> Option<String> {
    let s = input.trim().to_lowercase();
    let rest = s.strip_prefix("https://inv")?;
    let suffix = format!(".{}", domain.to_lowercase());
    let label = rest.strip_suffix(&suffix)?;
    if !label.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') {
        return None;
    }
    Some(s)
}
