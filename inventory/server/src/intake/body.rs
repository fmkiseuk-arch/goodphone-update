//! 폰 한 대의 칸(약속 2-3)과 등록 묶음의 칸(약속 2-5)을 본문에서 읽고 모양을 확인해요. 틀리면
//! 400 `bad_request`이고 `field`는 묶음의 칸 이름, `units` 또는 `units[<0부터의 차례>].<칸>`이에요.

use crate::error::{ApiError, Code};
use crate::ids;
use crate::limits::{NAME_MAX, NAME_TEXT_MAX, PHOTOS_PER_UNIT, TEXT_MAX, TRACKING_MAX, UNITS_MAX};
use crate::models::Keys;
use serde_json::{json, Value};
use std::collections::HashSet;

/// 앱이 받는 수령 방법(약속 2-2).
pub const RECEIVE_METHODS: [&str; 4] = ["parcel", "quick", "direct", "other"];
/// 거래처 번호의 가장 큰 값(무작위 번호의 범위).
const SUPPLIER_ID_MAX: i64 = 2_147_483_647;
/// 알린 대수(`declared_count`)의 가장 큰 값.
const DECLARED_MAX: i64 = 9999;
/// 앱이 그 이름을 무엇으로 얻었는지. 폰의 칸 `name_from`으로 와서 `app_model` 안에 적어 둬요(내용 해시에 안 들어가는 칸이라 따로 와요).
const NAME_FROM: &str = "from";
const BY_GTIN: &str = "gtin";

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
    /// 들어온 길(붙여넣기 입고 설계 3-1): 앱은 `paste`만, PC [입고하기]는 `paste`·`scan`·`photo`·`typed`.
    pub via: Option<String>,
    /// 같이 온 모델 글(앞뒤 빈칸은 뺐어요. 빈칸뿐이면 없는 것이에요).
    pub name_text: Option<String>,
    /// 화면(PC [입고하기] · 앱)이 거래처로 몰라서 짐작으로 넣은 통신사인지(확인 화면이 그렇다고 말해요).
    pub carrier_guess: bool,
}

impl UnitIn {
    pub fn keys(&self) -> Keys<'_> {
        Keys {
            gtin: self.gtin.as_deref(),
            gtin_doubt: self.gtin_doubt,
            label_key: self.label_key.as_deref(),
            code: self.code.as_deref(),
            code_one_colour: self.code_one_colour,
        }
    }

    /// 붙여넣기 입고로 온 폰인지. 이런 폰만 모델 글과 최근에 들어온 폰까지 보고 모델을 찾아요(옛 앱은 지금 그대로).
    pub fn pasted(&self) -> bool {
        self.via.is_some() || self.name_text.is_some()
    }

    /// 앱이 상자에서 읽은 모델 이름.
    pub fn read_name(&self) -> Option<&str> {
        self.app_model.as_ref().filter(|m| on_box(m))?["model"].as_str()
    }
}

/// 앱이 보여 준 이름(`app_model`)이 그 상자에서 읽은 것인지. 라벨을 못 읽어서 상품 바코드로 얻은 이름(`name_from`이 `gtin`: 같은 바코드로 읽은 옆 상자의
/// 것이거나 이름표에 적힌 것)은 그 바코드가 하는 말이라 아니에요: 그것으로 그 바코드를 의심하면 맞는 폰이 이름 없이 들어와요.
pub fn on_box(app_model: &Value) -> bool {
    app_model[NAME_FROM] != BY_GTIN
}

/// 등록 묶음 하나(약속 2-5). 글은 받은 그대로이고 `supplier_name`만 앞뒤 빈칸을 뺐어요.
/// `registered_at`·`clock_offset_ms`는 크기 한도가 없어서 셈은 모두 `saturating_*`로 해요.
#[derive(Clone, Debug, PartialEq)]
pub struct BatchIn {
    pub batch_id: String,
    pub supplier_id: Option<i64>,
    pub supplier_name: Option<String>,
    pub receive_method: String,
    pub tracking_no: Option<String>,
    pub declared_count: i64,
    pub count_reason: Option<String>,
    pub note: Option<String>,
    pub place_id: Option<i64>,
    pub place_reason: Option<String>,
    pub registered_at: i64,
    pub clock_offset_ms: i64,
    pub seen_place_id: Option<i64>,
    pub units: Vec<UnitIn>,
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 정수(꼭 있어야 해요). 소수·글·`null`이면 400.
fn int(v: Option<&Value>, field: &str) -> Result<i64, ApiError> {
    v.and_then(Value::as_i64).ok_or_else(|| bad(field))
}

/// 정수 또는 `null`(없는 것도 `null`).
fn int_or_null(v: Option<&Value>, field: &str) -> Result<Option<i64>, ApiError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(x) => x.as_i64().map(Some).ok_or_else(|| bad(field)),
    }
}

/// 거래처 번호 또는 `null`.
pub fn supplier_id(v: Option<&Value>, field: &str) -> Result<Option<i64>, ApiError> {
    match int_or_null(v, field)? {
        Some(id) if !(1..=SUPPLIER_ID_MAX).contains(&id) => Err(bad(field)),
        id => Ok(id),
    }
}

/// 등록 본문의 모양을 확인해요(약속 2-5). 모르는 칸은 무시해요. 등록한 사람 칸은 읽지 않아요(열쇠로 정해요).
pub fn parse_batch(v: &Value) -> Result<BatchIn, ApiError> {
    let batch_id = uuid(v.get("batch_id"), "batch_id")?;
    let supplier_id = supplier_id(v.get("supplier_id"), "supplier_id")?;
    let supplier_name = match text(v.get("supplier_name"), "supplier_name", usize::MAX)? {
        Some(name) => {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > NAME_MAX {
                return Err(bad("supplier_name"));
            }
            Some(name.to_string())
        }
        None => None,
    };
    // 거래처는 목록의 번호와 적은 이름 가운데 꼭 하나만이에요.
    match (supplier_id, &supplier_name) {
        (None, None) => return Err(bad("supplier_id")),
        (Some(_), Some(_)) => return Err(bad("supplier_name")),
        _ => {}
    }
    let receive_method = match v.get("receive_method") {
        Some(Value::String(s)) if RECEIVE_METHODS.contains(&s.as_str()) => s.clone(),
        _ => return Err(bad("receive_method")),
    };
    let tracking_no = text(v.get("tracking_no"), "tracking_no", TRACKING_MAX)?;
    let declared_count = int(v.get("declared_count"), "declared_count")?;
    if !(0..=DECLARED_MAX).contains(&declared_count) {
        return Err(bad("declared_count"));
    }
    let units = parse_units(v.get("units"))?;
    let count_reason = text(v.get("count_reason"), "count_reason", TEXT_MAX)?;
    // 찍은 대수와 알린 대수가 다르면 사유가 꼭 있어야 해요.
    let counts_differ = i64::try_from(units.len()) != Ok(declared_count);
    if counts_differ && count_reason.as_deref().is_none_or(|r| r.trim().is_empty()) {
        return Err(bad("count_reason"));
    }
    let note = text(v.get("note"), "note", TEXT_MAX)?;
    let place_id = int_or_null(v.get("place_id"), "place_id")?;
    let place_reason = text(v.get("place_reason"), "place_reason", TEXT_MAX)?;
    let registered_at = int(v.get("registered_at"), "registered_at")?;
    if registered_at <= 0 {
        return Err(bad("registered_at"));
    }
    let clock_offset_ms = int(v.get("clock_offset_ms"), "clock_offset_ms")?;
    let seen_place_id = int_or_null(v.get("seen_place_id"), "seen_place_id")?;
    Ok(BatchIn {
        batch_id,
        supplier_id,
        supplier_name,
        receive_method,
        tracking_no,
        declared_count,
        count_reason,
        note,
        place_id,
        place_reason,
        registered_at,
        clock_offset_ms,
        seen_place_id,
        units,
    })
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

pub fn flag(v: Option<&Value>, field: &str) -> Result<bool, ApiError> {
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
        let u = parse_unit(&format!("units[{i}]"), item)?;
        if !seen.insert((u.brand.clone(), u.number.clone())) {
            return Err(bad("units"));
        }
        out.push(u);
    }
    Ok(out)
}

/// 폰 한 대. `place`는 오류의 `field`에 적을 자리예요(`units[0]`).
pub fn parse_unit(place: &str, item: &Value) -> Result<UnitIn, ApiError> {
    let at = |name: &str| format!("{place}.{name}");
    let Value::Object(o) = item else {
        return Err(bad(place));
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
    let via = match o.get("via") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s == "paste" => Some(s.clone()),
        Some(_) => return Err(bad(&at("via"))),
    };
    let app_model = match o.get("app_model") {
        None | Some(Value::Null) => None,
        Some(Value::Object(m)) => {
            let mut norm = serde_json::Map::new();
            for k in ["model", "colour", "capacity"] {
                let t = text(m.get(k), &at("app_model"), 60)?;
                norm.insert(k.to_string(), json!(t));
            }
            if norm["model"].is_string() && o.get("name_from").is_some_and(|from| from == BY_GTIN) {
                norm.insert(NAME_FROM.to_string(), json!(BY_GTIN));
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
        note: text(o.get("note"), &at("note"), TEXT_MAX)?,
        gtin,
        gtin_doubt: flag(o.get("gtin_doubt"), &at("gtin_doubt"))?,
        label_key: text(o.get("label_key"), &at("label_key"), 60)?,
        code: text(o.get("code"), &at("code"), 60)?,
        code_one_colour: flag(o.get("code_one_colour"), &at("code_one_colour"))?,
        app_model,
        photos: parse_photos(o.get("photos"), &at("photos"))?,
        via,
        name_text: name_text(o.get("name_text"), &at("name_text"))?,
        carrier_guess: flag(o.get("carrier_guess"), &at("carrier_guess"))?,
    })
}

/// 모델 글(`NAME_TEXT_MAX`자까지). 앞뒤 빈칸을 빼고, 빈칸뿐이면 없는 것이에요.
pub fn name_text(v: Option<&Value>, field: &str) -> Result<Option<String>, ApiError> {
    Ok(text(v, field, NAME_TEXT_MAX)?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty()))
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
