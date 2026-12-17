//! `POST /api/v1/actions` 본문 읽기(2단계 약속 2-3). 모르는 칸은 무시하고, 한 사람 칸은 읽지 않아요(열쇠로 정해요).

use super::Kind;
use crate::error::{ApiError, Code};
use crate::intake::body::{text, uuid};
use crate::limits::{STOCKTAKE_MAX, TEXT_MAX, UNITS_MAX};
use serde_json::Value;
use std::collections::HashSet;

/// 번호의 가장 긴 길이(글자 수, 1단계 묶음과 같아요).
const NUMBER_MAX: usize = 40;

/// 읽은 일 본문.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActionIn {
    pub action_id: String,
    pub kind: Kind,
    /// (`brand`, `number`), 받은 차례 그대로.
    pub units: Vec<(String, String)>,
    pub to_place_id: Option<i64>,
    pub reason: Option<String>,
    pub note: Option<String>,
    pub place_id: Option<i64>,
    pub place_reason: Option<String>,
    pub done_at: i64,
    pub clock_offset_ms: i64,
    pub seen_place_id: Option<i64>,
    /// PC 반품의 거래처(앱 본문에는 없어요).
    pub supplier_id: Option<i64>,
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 정수(꼭 있어야 해요). 소수·글·`null`이면 400.
pub fn int(v: Option<&Value>, field: &str) -> Result<i64, ApiError> {
    v.and_then(Value::as_i64).ok_or_else(|| bad(field))
}

/// 정수 또는 `null`(없는 것도 `null`).
pub fn int_or_null(v: Option<&Value>, field: &str) -> Result<Option<i64>, ApiError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(x) => x.as_i64().map(Some).ok_or_else(|| bad(field)),
    }
}

/// 빈칸뿐인 글은 없는 것으로 봐요.
fn filled(t: Option<String>) -> Option<String> {
    t.filter(|s| !s.trim().is_empty())
}

/// `units`(1~500대, `{brand, number}`)를 읽어요. 같은 (`brand`, `number`)가 두 번이면 `units`가 틀린 칸이에요.
pub fn parse_units(v: Option<&Value>) -> Result<Vec<(String, String)>, ApiError> {
    unit_list(v, 1, UNITS_MAX, false)
}

/// 재고조사의 번호(약속 2-7): 0~2,000대, 같은 번호는 한 번으로 세요(여러 번 이어 찍기 때문이에요).
pub fn parse_scanned(v: Option<&Value>) -> Result<Vec<(String, String)>, ApiError> {
    unit_list(v, 0, STOCKTAKE_MAX, true)
}

/// 재고조사 나중에 찾음(화면 U4)의 번호들: 1~500개, 같은 번호는 한 번으로. 틀리면 400 `numbers`예요.
pub fn parse_found(v: Option<&Value>) -> Result<Vec<(String, String)>, ApiError> {
    unit_list(v, 1, UNITS_MAX, true).map_err(|_| bad("numbers"))
}

/// `{brand, number}` 목록: `min`~`max`개. 같은 번호가 또 오면 `merge`면 한 번으로, 아니면 400 `units`예요.
fn unit_list(
    v: Option<&Value>,
    min: usize,
    max: usize,
    merge: bool,
) -> Result<Vec<(String, String)>, ApiError> {
    let list = match v {
        Some(Value::Array(list)) if (min..=max).contains(&list.len()) => list,
        _ => return Err(bad("units")),
    };
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut out = Vec::with_capacity(list.len());
    for (i, item) in list.iter().enumerate() {
        let Value::Object(o) = item else {
            return Err(bad(&format!("units[{i}]")));
        };
        let brand = match o.get("brand") {
            Some(Value::String(s)) if s == "apple" || s == "samsung" => s.clone(),
            _ => return Err(bad(&format!("units[{i}].brand"))),
        };
        let field = format!("units[{i}].number");
        let number = match text(o.get("number"), &field, NUMBER_MAX)? {
            Some(n) if !n.is_empty() => n,
            _ => return Err(bad(&field)),
        };
        if !seen.insert((brand.clone(), number.clone())) {
            if merge {
                continue;
            }
            return Err(bad("units"));
        }
        out.push((brand, number));
    }
    Ok(out)
}

/// 일 본문의 모양을 확인해요(약속 2-3의 5). 앱에서 못 하는 종류(반품·분실·나감 취소·위치 고치기)와 모르는
/// 종류는 400 `kind`, 사유가 꼭 있는 일(약속 1-2)에 사유가 없거나 빈칸이면 400 `reason`이에요.
pub fn parse(raw: &Value) -> Result<ActionIn, ApiError> {
    let action_id = uuid(raw.get("action_id"), "action_id")?;
    let kind = match raw.get("kind") {
        Some(Value::String(s)) => Kind::parse(s).filter(|k| k.from_app()),
        _ => None,
    }
    .ok_or_else(|| bad("kind"))?;
    let units = parse_units(raw.get("units"))?;
    let to_place_id = int_or_null(raw.get("to_place_id"), "to_place_id")?;
    let reason = filled(text(raw.get("reason"), "reason", TEXT_MAX)?);
    if kind.needs_reason() && reason.is_none() {
        return Err(bad("reason"));
    }
    let note = filled(text(raw.get("note"), "note", TEXT_MAX)?);
    let place_id = int_or_null(raw.get("place_id"), "place_id")?;
    let place_reason = filled(text(raw.get("place_reason"), "place_reason", TEXT_MAX)?);
    let done_at = int(raw.get("done_at"), "done_at")?;
    if done_at <= 0 {
        return Err(bad("done_at"));
    }
    let clock_offset_ms = int(raw.get("clock_offset_ms"), "clock_offset_ms")?;
    let seen_place_id = int_or_null(raw.get("seen_place_id"), "seen_place_id")?;
    Ok(ActionIn {
        action_id,
        kind,
        units,
        to_place_id,
        reason,
        note,
        place_id,
        place_reason,
        done_at,
        clock_offset_ms,
        seen_place_id,
        supplier_id: None,
    })
}
