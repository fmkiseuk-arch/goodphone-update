//! PC 요청 본문의 칸 읽기(약속 0-1, 0-5). 틀리면 그 칸 이름(`field`)을 단 400이에요.

use crate::error::{ApiError, Code};
use crate::limits::TEXT_MAX;
use crate::St;
use serde_json::{Map, Value};

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 본문이 JSON 객체인지. 아니면 400 `field: "body"`.
pub fn obj(v: &Value) -> Result<&Map<String, Value>, ApiError> {
    v.as_object().ok_or_else(|| bad("body"))
}

/// 사유 `reason`: 앞뒤 빈칸을 뺀 1~200자(약속 6-4). 아니면 400 `field: "reason"`.
pub fn reason(m: &Map<String, Value>) -> Result<String, ApiError> {
    text(m.get("reason").unwrap_or(&Value::Null), "reason", TEXT_MAX)
}

/// 글 칸: 앞뒤 빈칸을 빼고 1~`max`자, 제어 글자가 없어야 해요. 아니면 400 `field`.
pub fn text(v: &Value, field: &str, max: usize) -> Result<String, ApiError> {
    let s = v.as_str().ok_or_else(|| bad(field))?.trim();
    let n = s.chars().count();
    if n == 0 || n > max || s.chars().any(char::is_control) {
        return Err(bad(field));
    }
    Ok(s.to_string())
}

/// 통신사: 설정 목록(`carriers`)의 글만 받아요(`unknown`은 안 돼요). 아니면 400 `bad_carrier`(`field`).
pub fn carrier(st: &St, v: &Value, field: &str) -> Result<String, ApiError> {
    let bad_carrier = || ApiError::of(Code::BadCarrier).field(field);
    let s = v.as_str().ok_or_else(bad_carrier)?;
    if st.settings.carriers().iter().any(|c| c == s) {
        Ok(s.to_string())
    } else {
        Err(bad_carrier())
    }
}

/// 참·거짓 칸: 없으면 거짓, 참·거짓이 아니면 400 `field`.
pub fn flag(v: Option<&Value>, field: &str) -> Result<bool, ApiError> {
    match v {
        None => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err(bad(field)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn text_and_reason() {
        assert_eq!(
            text(&json!("  메모 "), "note", 10).ok(),
            Some("메모".into())
        );
        for bad in [
            json!(""),
            json!("   "),
            json!(1),
            json!(null),
            json!("a\u{7}b"),
        ] {
            assert!(text(&bad, "note", 10).is_err(), "{bad}");
        }
        assert!(text(&json!("가".repeat(10)), "note", 10).is_ok());
        assert!(text(&json!("가".repeat(11)), "note", 10).is_err());
        let m = json!({"reason": "가".repeat(200)});
        assert!(reason(m.as_object().unwrap()).is_ok());
        let m = json!({});
        let e = reason(m.as_object().unwrap()).unwrap_err();
        assert_eq!(e.body()["error"]["field"], "reason");
    }

    #[test]
    fn flags() {
        assert_eq!(flag(None, "f").ok(), Some(false));
        assert_eq!(flag(Some(&json!(true)), "f").ok(), Some(true));
        assert!(flag(Some(&json!(null)), "f").is_err());
        assert!(flag(Some(&json!(1)), "f").is_err());
        assert!(obj(&json!([])).is_err());
    }
}
