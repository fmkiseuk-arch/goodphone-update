//! 글 다듬기와 글 한도(약속 0-5, 서버 `limits.rs`). 글자 수는 `char` 수예요.

pub const NAME_MAX: usize = 60;
pub const TEXT_MAX: usize = 200;
pub const TRACKING_MAX: usize = 40;
pub const RAW_MAX: usize = 200;
pub const NUMBER_MAX: usize = 40;
pub const FIELD_MAX: usize = 60;

fn is_control(c: char) -> bool {
    (c as u32) < 0x20 || c == '\u{7f}'
}

/// 바코드 원문에서 C0 제어 글자(0x00–0x1F, GS1의 0x1D 포함)와 DEL만 빼요. 빈칸은 그대로예요.
pub fn clean_raw(raw: &str) -> String {
    raw.chars().filter(|c| !is_control(*c)).collect()
}

/// 사람이 쓴 글: 제어 글자는 빈칸으로, 앞뒤 빈칸을 빼고, `max` 글자로 자르고, 비면 `None`.
pub fn clean_text(s: &str, max: usize) -> Option<String> {
    let spaced: String = s.chars().map(|c| if is_control(c) { ' ' } else { c }).collect();
    let cut: String = spaced.trim().chars().take(max).collect();
    let cut = cut.trim_end().to_string();
    if cut.is_empty() {
        None
    } else {
        Some(cut)
    }
}

/// 번호 찾기: 빈칸·하이픈을 빼고 대문자로.
pub fn normalize_number(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace() && *c != '-').collect::<String>().to_uppercase()
}
