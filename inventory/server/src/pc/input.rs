//! PC 요청 본문의 칸 읽기(약속 0-1, 0-5). 틀리면 그 칸 이름(`field`)을 단 400이에요.

use crate::error::{ApiError, Code};
use crate::limits::{MONEY_MAX, TEXT_MAX};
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

/// 화면이 알던 폰(그 칸의 값, 상태).
pub type Was = (Option<i64>, String);

/// 화면이 알던 폰 `was: {<key>: 숫자나 null, "state": 글}`. 없으면 `None`(견주지 않아요), 모양이 다르면 400 `field: "was"`.
pub fn was(m: &Map<String, Value>, key: &str) -> Result<Option<Was>, ApiError> {
    let Some(v) = m.get("was") else {
        return Ok(None);
    };
    let v = v.as_object().filter(|v| v.len() == 2);
    let value = match v.and_then(|v| v.get(key)) {
        Some(Value::Null) => Some(None),
        value => value.and_then(Value::as_i64).map(Some),
    };
    let state = v.and_then(|v| v.get("state")).and_then(Value::as_str);
    match (value, state) {
        (Some(value), Some(state)) => Ok(Some((value, state.to_string()))),
        _ => Err(bad("was")),
    }
}

/// 고치기 칸 하나: 없음(그대로) · `null`(지우기) · 값.
#[derive(Debug, PartialEq, Eq)]
pub enum Patch<T> {
    Keep,
    Clear,
    Set(T),
}

/// 받는 칸만 있는지. 모르는 칸이 있으면 400 `field: <그 칸>`.
pub fn only_fields(m: &Map<String, Value>, allowed: &[&str]) -> Result<(), ApiError> {
    match m.keys().find(|k| !allowed.contains(&k.as_str())) {
        Some(k) => Err(bad(k)),
        None => Ok(()),
    }
}

/// 칸 하나를 `Patch`로: 없으면 `Keep`, `null`이면 `clearable`일 때 `Clear`(아니면 400), 값이면 `read`로 읽어요.
fn patch_of<T>(
    m: &Map<String, Value>,
    field: &str,
    clearable: bool,
    read: impl FnOnce(&Value) -> Result<T, ApiError>,
) -> Result<Patch<T>, ApiError> {
    match m.get(field) {
        None => Ok(Patch::Keep),
        Some(Value::Null) if clearable => Ok(Patch::Clear),
        Some(Value::Null) => Err(bad(field)),
        Some(v) => read(v).map(Patch::Set),
    }
}

/// 글 칸(`text`의 규칙).
pub fn patch_text(
    m: &Map<String, Value>,
    field: &str,
    max: usize,
    clearable: bool,
) -> Result<Patch<String>, ApiError> {
    patch_of(m, field, clearable, |v| text(v, field, max))
}

/// 돈 칸(`money`의 규칙).
pub fn patch_money(
    m: &Map<String, Value>,
    field: &str,
    clearable: bool,
) -> Result<Patch<i64>, ApiError> {
    patch_of(m, field, clearable, |v| money(v, field))
}

/// 참·거짓 칸(`null`은 400).
pub fn patch_bool(m: &Map<String, Value>, field: &str) -> Result<Patch<bool>, ApiError> {
    patch_of(m, field, false, |v| v.as_bool().ok_or_else(|| bad(field)))
}

/// 번호 칸: 1 이상의 JSON 정수(`null`은 400).
pub fn patch_id(m: &Map<String, Value>, field: &str) -> Result<Patch<i64>, ApiError> {
    patch_of(m, field, false, |v| match v.as_i64() {
        Some(id) if id >= 1 => Ok(id),
        _ => Err(bad(field)),
    })
}

/// 돈: 0부터 `MONEY_MAX`까지의 JSON 정수(약속 0-5). 아니면 400 `field`이고, 글로 얼마까지 되는지 말해요(점검 HANDOFFICE-9).
pub fn money(v: &Value, field: &str) -> Result<i64, ApiError> {
    match v.as_i64() {
        Some(n) if (0..=MONEY_MAX).contains(&n) => Ok(n),
        _ => Err(bad(field).msg("금액은 0원부터 1억원까지 넣을 수 있어요")),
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

    #[test]
    fn patches() {
        let m = json!({"a": null, "b": "x", "c": 5, "d": 1.5, "e": -1, "f": true});
        let m = m.as_object().unwrap();
        assert_eq!(patch_text(m, "a", 10, true).ok(), Some(Patch::Clear));
        assert!(patch_text(m, "a", 10, false).is_err());
        assert_eq!(patch_text(m, "z", 10, true).ok(), Some(Patch::Keep));
        assert_eq!(
            patch_text(m, "b", 10, true).ok(),
            Some(Patch::Set("x".into()))
        );
        assert_eq!(patch_money(m, "c", true).ok(), Some(Patch::Set(5)));
        assert!(patch_money(m, "d", true).is_err());
        assert!(patch_money(m, "e", true).is_err());
        assert!(patch_money(m, "b", true).is_err());
        assert_eq!(patch_bool(m, "f").ok(), Some(Patch::Set(true)));
        assert!(patch_bool(m, "a").is_err());
        assert_eq!(patch_id(m, "c").ok(), Some(Patch::Set(5)));
        assert!(patch_id(m, "a").is_err());
        assert!(patch_id(m, "e").is_err());
        assert!(money(&json!(MONEY_MAX + 1), "cost").is_err());
        assert_eq!(money(&json!(MONEY_MAX), "cost").ok(), Some(MONEY_MAX));
        // 점검 HANDOFFICE-9: 금액이 넘으면 얼마까지 되는지 말해요(코드와 400, 칸 이름은 그대로).
        let e = money(&json!(MONEY_MAX + 1), "cost").unwrap_err();
        assert_eq!(e.status, 400);
        assert_eq!(
            e.body()["error"],
            json!({"code": "bad_request", "field": "cost", "message": "금액은 0원부터 1억원까지 넣을 수 있어요"})
        );
        let e = only_fields(m, &["a", "b", "c", "d", "e"]).unwrap_err();
        assert_eq!(e.body()["error"]["field"], "f");
    }
}
