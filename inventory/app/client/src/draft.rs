//! 입고 초안(한 폰에 하나): 라운드마다 고른 통신사, 화면이 정한 보이는 이름, 약속 2-3의 한 대.

use crate::scan::{brand_code, read_code, Pasted, ScanPhone, ScanResult, PASTED};
use crate::text::{clean_raw, clean_text, FIELD_MAX, NUMBER_MAX, RAW_MAX, TEXT_MAX};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::path::Path;

/// 화면이 정한 라벨 표시(0단계 `current.dropped`·`rejected`의 번호들).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct LabelMarks {
    pub dropped: Vec<String>,
    pub rejected: Vec<String>,
}

/// 화면에 보인 이름.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct AppModel {
    pub model: String,
    pub colour: String,
    pub capacity: String,
    /// 그 이름을 무엇으로 얻었는지(화면의 `nameInfo`: own · gtin · code · matrix). 예전 초안에는 없어요.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct DraftPhone {
    pub phone: ScanPhone,
    pub carrier: String,
    pub defect: bool,
    /// 손으로 넣은 번호를 한 번 더 친 값.
    pub retyped: Option<String>,
    /// 화면이 `gp0.nameOf`로 정해 둔 보이는 이름([이름 고치기] 뒤의 이름).
    pub shown: Option<AppModel>,
    /// 통신사를 무엇이 정했나요: `hand`(사람) · `text`(붙인 글) · `label`(상자의 자가유통) · `supplier`(거래처) · `model`(그 모델이 늘 쓰던 것) ·
    /// `guess`(붙인 글의 폰이 모두 그 통신사라 뒤의 폰에도 채운 것).
    /// 뒤의 셋은 거래처를 고르면 다시 정해요. 없으면(예전 초안) 아는 통신사는 사람이 고른 것으로 봐요.
    pub carrier_by: Option<String>,
}

impl DraftPhone {
    /// 통신사를 저절로 바꿔도 되나요(아직 모르거나, 저절로 채운 것).
    fn carrier_is_loose(&self) -> bool {
        match self.carrier_by.as_deref() {
            None => self.carrier == "unknown",
            Some(by) => matches!(by, "supplier" | "model" | "guess"),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Draft {
    pub batch_id: String,
    pub supplier_id: Option<i64>,
    pub supplier_name: Option<String>,
    pub receive_method: String,
    pub tracking_no: Option<String>,
    pub declared_count: Option<u32>,
    pub count_reason: Option<String>,
    pub note: Option<String>,
    pub place_id: Option<i64>,
    pub place_reason: Option<String>,
    /// 이번 라운드([더 찍기])에 고른 통신사.
    pub carrier: String,
    /// 위의 통신사를 무엇이 정했나요(`DraftPhone::carrier_by`와 같아요).
    pub carrier_by: Option<String>,
    /// 온 대수를 [붙여넣기]가 글에 적힌 대수(안 적혔으면 읽은 대수)로 채웠나요. 글을 더 붙이면 늘고, 사람이 고쳐 적으면 꺼져요.
    pub count_auto: bool,
    pub phones: Vec<DraftPhone>,
    pub label_keys: Map<String, Value>,
    pub label_blocked: Vec<String>,
    pub label_marks: LabelMarks,
    pub scanning: bool,
    pub created_at: i64,
    /// [등록]이 만든 사진 사본(sha) → 종류(`label`·`marked`). [고치기 → 초안으로]로 되돌린 초안을 다시 [등록]할 때
    /// 그 사본을 처음 종류 그대로 실어요(2차 점검 SCAN-2). 없으면 `label`.
    pub photo_kinds: std::collections::BTreeMap<String, String>,
}

fn same_name(a: &Value, b: &Value) -> bool {
    ["model", "colour", "capacity"].iter().all(|k| a.get(*k) == b.get(*k))
}

impl Draft {
    pub fn new(batch_id: String, now: i64) -> Draft {
        Draft {
            batch_id,
            receive_method: "parcel".into(),
            carrier: "unknown".into(),
            created_at: now,
            ..Draft::default()
        }
    }

    /// 아무것도 안 적은 초안인가요([입고]만 열었다 나오거나 [공유]한 글을 [취소]한 뒤). 첫 화면은 이런 초안을 보여 주지 않아요.
    /// 통신사 · 받은 방법은 저절로 채워지는 칸이라 안 봐요. 칸을 더하면 컴파일러가 여기로 데려오게 모두 적어 뒀어요.
    pub fn is_blank(&self) -> bool {
        let Draft {
            batch_id: _,
            supplier_id,
            supplier_name,
            receive_method: _,
            tracking_no,
            declared_count,
            count_reason,
            note,
            place_id,
            place_reason,
            carrier: _,
            carrier_by: _,
            count_auto: _,
            phones,
            label_keys,
            label_blocked,
            label_marks: _,
            scanning,
            created_at: _,
            photo_kinds,
        } = self;
        let empty = |t: &Option<String>| t.as_deref().is_none_or(|t| t.trim().is_empty());
        !scanning
            && phones.is_empty()
            && supplier_id.is_none()
            && declared_count.is_none()
            && place_id.is_none()
            && [supplier_name, tracking_no, count_reason, note, place_reason].into_iter().all(empty)
            && label_keys.is_empty()
            && label_blocked.is_empty()
            && photo_kinds.is_empty()
    }

    /// 스캐너를 열기 전: 이번 라운드의 통신사를 적어요.
    pub fn begin_scan(&mut self, carrier: &str) {
        self.carrier = carrier.to_string();
        self.scanning = true;
    }

    fn find(&mut self, brand: &str, number: &str) -> Option<&mut DraftPhone> {
        self.phones.iter_mut().find(|p| brand_code(&p.phone.brand) == Some(brand) && p.phone.number == number)
    }

    /// 스캔 결과를 붙여요. 이미 있는 폰은 건너뛰어요(먼저 찍은 라운드의 통신사가 남아요). 다만 그 폰에 라벨 사진이 없으면(손으로 넣은 번호를
    /// 고쳤을 때, 오래돼 지워졌을 때) 이번 라운드의 사진만 붙여요. [붙여넣기]로 넣은 번호(창에서 친 것도)를 박스에서 찍었으면 찍은 것이 더 확실해서 읽은 것을 바꿔요.
    /// 찍은 폰을 다시 찍었으면 이번에 확실하게 읽은 상품 바코드로 바꿔요: 옆 박스의 것이 붙은 폰은 서버가 그 박스만 따로 비춰 달라고 해요.
    /// 더한 대수를 돌려줘요.
    pub fn attach(&mut self, scan: &ScanResult, carriers: &[String]) -> usize {
        let jageup = carriers.iter().any(|c| c == "자급제");
        let mut added = 0;
        for p in &scan.phones {
            let Some(brand) = brand_code(&p.brand) else { continue };
            if p.number.is_empty() {
                continue;
            }
            if let Some(old) = self.find(brand, &p.number) {
                let has_photo = old.phone.photo.as_deref().map(|f| Path::new(f).is_file()).unwrap_or(false);
                if !has_photo && p.photo.is_some() {
                    old.phone.photo = p.photo.clone();
                }
                // [붙여넣기] 창에서 손으로 친 번호는 source가 '직접'이고 `pasted`가 있어요.
                let from_paste = old.phone.source == PASTED || (old.phone.pasted.is_some() && read_code(&old.phone.source) == Some("manual"));
                let from_box = matches!(read_code(&p.source), Some("auto" | "photo"));
                if from_paste && from_box {
                    let was = std::mem::take(&mut old.phone);
                    let pasted = was.pasted.map(|t| Pasted { doubts: Vec::new(), ..t });
                    old.phone = ScanPhone { photo: was.photo, gtin: p.gtin.clone().or(was.gtin), pasted, ..p.clone() };
                    old.retyped = None;
                    if p.self_dist == Some(true) && jageup && old.carrier_is_loose() {
                        old.carrier = "자급제".into();
                        old.carrier_by = Some("label".into());
                    }
                } else if from_box && p.gtin.is_some() && p.doubt != Some(true) {
                    (old.phone.gtin, old.phone.doubt) = (p.gtin.clone(), p.doubt);
                }
                continue;
            }
            let (carrier, carrier_by) = if p.self_dist == Some(true) && jageup {
                ("자급제".to_string(), Some("label".to_string()))
            } else {
                (self.carrier.clone(), self.carrier_by.clone())
            };
            self.phones.push(DraftPhone { phone: p.clone(), carrier, carrier_by, ..DraftPhone::default() });
            added += 1;
        }
        if let Some(keys) = &scan.label_keys {
            for (k, v) in keys {
                if self.label_blocked.contains(k) {
                    continue;
                }
                match self.label_keys.get(k) {
                    Some(old) if !same_name(old, v) => {
                        self.label_keys.remove(k);
                        self.label_blocked.push(k.clone());
                    }
                    Some(_) => {}
                    None => {
                        self.label_keys.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        self.scanning = false;
        added
    }

    /// 고른 폰들((브랜드, 번호))의 통신사를 바꿔요.
    pub fn set_carrier(&mut self, which: &[(String, String)], carrier: &str) {
        for p in &mut self.phones {
            let b = brand_code(&p.phone.brand).unwrap_or("");
            if which.iter().any(|(wb, wn)| wb == b && *wn == p.phone.number) {
                p.carrier = carrier.to_string();
            }
        }
    }

    /// 폰 한 대를 빼요(라벨 표시에서도).
    pub fn drop_phone(&mut self, brand: &str, number: &str) {
        self.phones.retain(|p| !(brand_code(&p.phone.brand) == Some(brand) && p.phone.number == number));
        self.label_marks.dropped.retain(|n| n != number);
        self.label_marks.rejected.retain(|n| n != number);
    }
}

fn opt(s: Option<String>) -> Value {
    s.map(Value::String).unwrap_or(Value::Null)
}

fn app_model_of(p: &DraftPhone) -> Value {
    let (m, c, k) = match (&p.shown, &p.phone.label) {
        (Some(s), _) => (Some(s.model.clone()), Some(s.colour.clone()), Some(s.capacity.clone())),
        (None, Some(l)) => (l.model.clone(), l.colour.clone(), l.capacity.clone()),
        (None, None) => return Value::Null,
    };
    let f = |v: Option<String>| v.and_then(|s| clean_text(&s, FIELD_MAX));
    let (m, c, k) = (f(m), f(c), f(k));
    if m.is_none() && c.is_none() && k.is_none() {
        return Value::Null;
    }
    json!({"model": opt(m), "colour": opt(c), "capacity": opt(k)})
}

/// 약속 2-3의 폰 한 대.
pub fn unit_of(p: &DraftPhone, photos: Vec<Value>) -> Value {
    let s = &p.phone;
    let read = read_code(&s.source).unwrap_or("manual");
    let number = clean_text(&s.number.to_uppercase(), NUMBER_MAX).unwrap_or_default();
    let (mut raw, mut format) = (None, None);
    if read == "auto" || read == "photo" {
        let r = s.raw.as_deref().map(clean_raw).unwrap_or_default();
        if !r.is_empty() && r.chars().count() <= RAW_MAX {
            raw = Some(r);
            format = s.format.clone().filter(|f| f.chars().count() <= NUMBER_MAX && !f.chars().any(char::is_control));
        }
    }
    let original = if read == "corrected" { s.original.as_deref().and_then(|o| clean_text(o, NUMBER_MAX)) } else { None };
    let gtin = s.gtin.clone().filter(|g| g.len() == 13 && g.bytes().all(|c| c.is_ascii_digit()));
    let label_key = s.label.as_ref().and_then(|l| l.key.as_deref()).and_then(|k| clean_text(k, FIELD_MAX));
    let mut unit = json!({
        "brand": brand_code(&s.brand),
        "number": number,
        "read": read,
        "original_number": opt(original),
        "raw": opt(raw),
        "format": opt(format),
        "carrier": p.carrier,
        "defect": p.defect,
        "note": null,
        "gtin": opt(gtin),
        "gtin_doubt": s.doubt.unwrap_or(false),
        "label_key": opt(label_key),
        "code": opt(s.code.as_deref().and_then(|c| clean_text(c, FIELD_MAX))),
        "code_one_colour": s.code_one_colour.unwrap_or(false),
        "code_name": s.code_name.clone().unwrap_or(Value::Null),
        "app_model": app_model_of(p),
        "photos": photos,
    });
    // 붙인 글이 있는 폰에만 더해요: 다른 폰은 예전 모양 그대로 가요.
    if let Some(t) = &s.pasted {
        unit["name_text"] = opt(t.name_text.as_deref().and_then(|n| clean_text(n, FIELD_MAX)));
        unit["note"] = opt(t.note.as_deref().and_then(|n| clean_text(n, TEXT_MAX)));
    }
    if s.source == PASTED {
        unit["via"] = json!("paste");
    }
    // 라벨을 못 읽어서 상품 바코드로 얻은 이름(옆 상자 · 이름표)이에요: 서버가 그 이름으로 그 바코드를 의심하면 맞는 폰이 이름 없이 들어가요.
    let by_gtin = p.shown.as_ref().is_some_and(|m| m.from.as_deref() == Some("gtin"));
    if by_gtin && unit["app_model"]["model"].is_string() {
        unit["name_from"] = json!("gtin");
    }
    // 거래처로 몰라서 모델이 늘 쓰던 것으로 채운 통신사예요: 개통실의 확인 화면이 맞는지 봐 달라고 해요.
    if p.carrier_by.as_deref() == Some("model") && p.carrier != "unknown" {
        unit["carrier_guess"] = json!(true);
    }
    unit
}
