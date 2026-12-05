//! 폰 한 대의 칸(약속 2-3)을 본문에서 읽고 모양을 확인해요. 틀리면 400 `bad_request`이고 `field`는
//! `units` 또는 `units[<0부터의 차례>].<칸>`이에요.

use crate::error::{ApiError, Code};
use crate::ids;
use crate::limits::{PHOTOS_PER_UNIT, UNITS_MAX};
use serde_json::{json, Value};
use std::collections::HashSet;

/// 폰 한 대에 붙는 사진.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PhotoIn {
    pub sha256: String,
    pub kind: String,
}

/// 폰 한 대(약속 2-3). 글은 받은 그대로예요(다듬지 않아요).
#[derive(Clone, Debug, PartialEq)]
pub struct UnitIn {
    pub brand: String,
    pub number: String,
    pub read: String,
    pub original_number: Option<String>,
    pub raw: Option<String>,
    pub format: Option<String>,
    pub carrier: Option<String>,
    pub defect: bool,
    pub note: Option<String>,
    pub gtin: Option<String>,
    pub gtin_doubt: bool,
    pub label_key: Option<String>,
    pub code: Option<String>,
    pub code_one_colour: bool,
    pub app_model: Option<Value>,
    pub photos: Vec<PhotoIn>,
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 글 또는 `null`(없는 것도 `null`). 길이는 글자 수이고, 제어 글자(U+0000~U+001F, U+007F)가 있으면 400.
pub fn text(v: Option<&Value>, field: &str, max: usize) -> Result<Option<String>, ApiError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            if s.chars().count() > max || s.chars().any(|c| (c as u32) < 0x20 || c == '\u{7f}') {
                return Err(bad(field));
            }
            Ok(Some(s.clone()))
        }
        Some(_) => Err(bad(field)),
    }
}

/// UUID v4 글(꼭 있어야 해요).
pub fn uuid(v: Option<&Value>, field: &str) -> Result<String, ApiError> {
    match v {
        Some(Value::String(s)) if ids::is_uuid_v4(s) => Ok(s.clone()),
        _ => Err(bad(field)),
    }
}

fn flag(v: Option<&Value>, field: &str) -> Result<bool, ApiError> {
    match v {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err(bad(field)),
    }
}

/// `units`(1~500개)를 읽어요. 같은 (`brand`, `number`)가 두 번이면 `units`가 틀린 칸이에요.
pub fn parse_units(v: Option<&Value>) -> Result<Vec<UnitIn>, ApiError> {
    let list = match v {
        Some(Value::Array(list)) if !list.is_empty() && list.len() <= UNITS_MAX => list,
        _ => return Err(bad("units")),
    };
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut out = Vec::with_capacity(list.len());
    for (i, item) in list.iter().enumerate() {
        let u = parse_unit(i, item)?;
        if !seen.insert((u.brand.clone(), u.number.clone())) {
            return Err(bad("units"));
        }
        out.push(u);
    }
    Ok(out)
}

fn parse_unit(i: usize, item: &Value) -> Result<UnitIn, ApiError> {
    let at = |name: &str| format!("units[{i}].{name}");
    let Value::Object(o) = item else {
        return Err(bad(&format!("units[{i}]")));
    };
    let brand = match o.get("brand") {
        Some(Value::String(s)) if s == "apple" || s == "samsung" => s.clone(),
        _ => return Err(bad(&at("brand"))),
    };
    let number = match text(o.get("number"), &at("number"), 40)? {
        Some(n) if !n.is_empty() => n,
        _ => return Err(bad(&at("number"))),
    };
    let raw = text(o.get("raw"), &at("raw"), 200)?;
    let format = text(o.get("format"), &at("format"), 40)?;
    let original_number = text(o.get("original_number"), &at("original_number"), 40)?;
    let mut read = match o.get("read") {
        None | Some(Value::Null) => if raw.is_some() { "auto" } else { "manual" }.to_string(),
        Some(Value::String(s))
            if ["auto", "photo", "manual", "corrected"].contains(&s.as_str()) =>
        {
            s.clone()
        }
        _ => return Err(bad(&at("read"))),
    };
    if read == "manual" || read == "corrected" {
        if raw.is_some() {
            return Err(bad(&at("raw")));
        }
        if format.is_some() {
            return Err(bad(&at("format")));
        }
    } else if raw.is_none() {
        // 원문이 없으면 손으로 넣은 것으로 적어요(약속 2-3).
        read = "manual".to_string();
    }
    let gtin = match text(o.get("gtin"), &at("gtin"), 13)? {
        Some(g) if g.len() != 13 || !g.bytes().all(|c| c.is_ascii_digit()) => {
            return Err(bad(&at("gtin")))
        }
        g => g,
    };
    let app_model = match o.get("app_model") {
        None | Some(Value::Null) => None,
        Some(Value::Object(m)) => {
            let mut norm = serde_json::Map::new();
            for k in ["model", "colour", "capacity"] {
                let t = text(m.get(k), &at("app_model"), 60)?;
                norm.insert(k.to_string(), json!(t));
            }
            Some(Value::Object(norm))
        }
        Some(_) => return Err(bad(&at("app_model"))),
    };
    Ok(UnitIn {
        brand,
        number,
        read,
        original_number,
        raw,
        format,
        carrier: text(o.get("carrier"), &at("carrier"), 60)?,
        defect: flag(o.get("defect"), &at("defect"))?,
        note: text(o.get("note"), &at("note"), crate::limits::TEXT_MAX)?,
        gtin,
        gtin_doubt: flag(o.get("gtin_doubt"), &at("gtin_doubt"))?,
        label_key: text(o.get("label_key"), &at("label_key"), 60)?,
        code: text(o.get("code"), &at("code"), 60)?,
        code_one_colour: flag(o.get("code_one_colour"), &at("code_one_colour"))?,
        app_model,
        photos: parse_photos(o.get("photos"), &at("photos"))?,
    })
}

fn parse_photos(v: Option<&Value>, field: &str) -> Result<Vec<PhotoIn>, ApiError> {
    let list = match v {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(list)) if list.len() <= PHOTOS_PER_UNIT => list,
        _ => return Err(bad(field)),
    };
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(list.len());
    for p in list {
        let sha = p.get("sha256").and_then(Value::as_str);
        let kind = p.get("kind").and_then(Value::as_str);
        match (sha, kind) {
            (Some(sha), Some(kind))
                if ids::is_sha256_hex(sha) && (kind == "label" || kind == "marked") =>
            {
                if !seen.insert(sha.to_string()) {
                    return Err(bad(field));
                }
                out.push(PhotoIn {
                    sha256: sha.to_string(),
                    kind: kind.to_string(),
                });
            }
            _ => return Err(bad(field)),
        }
    }
    Ok(out)
}
