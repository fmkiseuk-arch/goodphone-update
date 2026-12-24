//! 앱이 서버 주소를 받는 규칙(약속 4-2): 저장하는 주소는 늘 `^https://inv[a-z0-9-]*\.<도메인>$`.

/// 받으면 앞뒤 빈칸을 빼고 소문자로 바꾼 주소를 돌려줘요. 카톡이나 브라우저에서 복사한 것처럼 `https://`가 없거나 서버 이름 뒤에
/// `/` · `/pc` · `?` · `#`가 붙은 것도 받아서 서버 이름만 남겨요(TEXT-7). 규칙은 그 서버 이름으로만 봐요.
pub fn address_ok(input: &str, domain: &str) -> Option<String> {
    let s = input.trim().to_lowercase();
    let host = s.strip_prefix("https://").unwrap_or(&s).split(['/', '?', '#']).next()?;
    let suffix = format!(".{}", domain.to_lowercase());
    let label = host.strip_prefix("inv")?.strip_suffix(&suffix)?;
    if !label.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') {
        return None;
    }
    Some(format!("https://{host}"))
}
