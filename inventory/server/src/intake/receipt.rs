//! 묶음 내용 해시(약속 4-4)와 영수증 서명(약속 4-5).

use crate::ids;
use crate::jcs::to_jcs;
use serde_json::{json, Map, Value};

/// 해시에 넣는 묶음의 칸(v1, 굳었어요). 여기에 `units`가 더해져요.
const BATCH_FIELDS: [&str; 13] = [
    "batch_id",
    "supplier_id",
    "supplier_name",
    "receive_method",
    "tracking_no",
    "declared_count",
    "count_reason",
    "note",
    "place_id",
    "place_reason",
    "registered_at",
    "clock_offset_ms",
    "seen_place_id",
];

/// 해시에 넣는 폰의 칸(v1, 굳었어요). 여기에 `photos`가 더해져요.
const UNIT_FIELDS: [&str; 15] = [
    "brand",
    "number",
    "read",
    "original_number",
    "raw",
    "format",
    "carrier",
    "defect",
    "note",
    "gtin",
    "gtin_doubt",
    "label_key",
    "code",
    "code_one_colour",
    "app_model",
];

/// 폰의 칸 가운데 참·거짓인 것. 없으면(또는 `null`이면) 거짓이에요.
const UNIT_FLAGS: [&str; 3] = ["defect", "gtin_doubt", "code_one_colour"];

/// 서명 글의 앞머리.
const SIG_PREFIX: &str = "gp-receipt-v1\n";

/// 칸 하나: 없으면 `null`, 있으면 받은 그대로.
fn pick(v: &Value, k: &str) -> Value {
    v.get(k).cloned().unwrap_or(Value::Null)
}

fn text_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// 해시를 낼 객체: 정한 칸만 골라 `units`는 (`brand`, `number`) 순, `photos`는 `sha256` 순으로 놓아요.
fn canonical(body: &Value) -> Value {
    let mut out = Map::new();
    for k in BATCH_FIELDS {
        out.insert(k.to_string(), pick(body, k));
    }
    let mut units: Vec<Value> = body
        .get("units")
        .and_then(Value::as_array)
        .map(|list| list.iter().map(canonical_unit).collect())
        .unwrap_or_default();
    units.sort_by(|a, b| {
        (text_of(a, "brand"), text_of(a, "number"))
            .cmp(&(text_of(b, "brand"), text_of(b, "number")))
    });
    out.insert("units".to_string(), Value::Array(units));
    Value::Object(out)
}

fn canonical_unit(u: &Value) -> Value {
    let mut out = Map::new();
    for k in UNIT_FIELDS {
        let v = match pick(u, k) {
            Value::Null if UNIT_FLAGS.contains(&k) => Value::Bool(false),
            v => v,
        };
        out.insert(k.to_string(), v);
    }
    let mut photos: Vec<Value> = u
        .get("photos")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .map(|p| json!({ "sha256": pick(p, "sha256"), "kind": pick(p, "kind") }))
                .collect()
        })
        .unwrap_or_default();
    photos.sort_by(|a, b| text_of(a, "sha256").cmp(text_of(b, "sha256")));
    out.insert("photos".to_string(), Value::Array(photos));
    Value::Object(out)
}

/// 묶음 내용 해시(약속 4-4): 정한 칸만 고른 객체를 정해진 JSON(JCS)으로 쓴 UTF-8 바이트의 SHA-256.
pub fn content_hash(body: &Value) -> String {
    ids::sha256_hex(to_jcs(&canonical(body)).as_bytes())
}

/// 영수증의 아홉 칸(약속 4-5). 비밀이 아니라서 `Debug`를 만들어도 돼요(서명 열쇠는 따로 받아요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReceiptFields {
    pub batch_id: String,
    pub name: String,
    pub gen: String,
    pub role: String,
    pub display: String,
    pub registered_at: i64,
    pub place_id: i64,
    /// 글자 코드 순으로 놓아요.
    pub flags: Vec<String>,
    pub content_hash: String,
}

fn fields_json(f: &ReceiptFields) -> Map<String, Value> {
    let mut flags = f.flags.clone();
    flags.sort();
    let mut m = Map::new();
    m.insert("batch_id".to_string(), json!(f.batch_id));
    m.insert("name".to_string(), json!(f.name));
    m.insert("gen".to_string(), json!(f.gen));
    m.insert("role".to_string(), json!(f.role));
    m.insert("display".to_string(), json!(f.display));
    m.insert("registered_at".to_string(), json!(f.registered_at));
    m.insert("place_id".to_string(), json!(f.place_id));
    m.insert("flags".to_string(), json!(flags));
    m.insert("content_hash".to_string(), json!(f.content_hash));
    m
}

/// `"gp-receipt-v1\n"` + 아홉 칸의 JCS를 영수증 열쇠로 HMAC-SHA256 한 바이트.
fn mac(key: &[u8; 32], f: &ReceiptFields) -> [u8; 32] {
    let mut msg = SIG_PREFIX.as_bytes().to_vec();
    msg.extend_from_slice(to_jcs(&Value::Object(fields_json(f))).as_bytes());
    ids::hmac_sha256(key, &msg)
}

/// 영수증 서명(약속 4-5): `"gp-receipt-v1\n"` + 아홉 칸의 JCS를 영수증 열쇠로 HMAC-SHA256 한 소문자 16진수.
pub fn sign(key: &[u8; 32], f: &ReceiptFields) -> String {
    ids::hex(&mac(key, f))
}

/// 다시 온 영수증 확인(약속 4-5, 2-5의 3). 본문의 `receipt`가 객체이고 `v == 1`, 영수증의 `batch_id`가 본문과
/// 같고, 본문으로 새로 낸 내용 해시가 영수증의 것과 같고, `sig`가 아홉 칸으로 다시 만든 서명과 같을 때(같은
/// 시간으로 비교해요)만 그 칸들을 돌려줘요. 하나라도 다르거나 칸의 종류가 다르면 `None`이에요(새 등록으로 다뤄요).
pub fn verify(key: &[u8; 32], body: &Value) -> Option<ReceiptFields> {
    let r = body.get("receipt")?.as_object()?;
    if r.get("v")?.as_i64()? != 1 {
        return None;
    }
    let text = |k: &str| r.get(k)?.as_str().map(str::to_string);
    let int = |k: &str| r.get(k)?.as_i64();
    let mut flags = r
        .get("flags")?
        .as_array()?
        .iter()
        .map(|f| f.as_str().map(str::to_string))
        .collect::<Option<Vec<String>>>()?;
    flags.sort();
    let f = ReceiptFields {
        batch_id: text("batch_id")?,
        name: text("name")?,
        gen: text("gen")?,
        role: text("role")?,
        display: text("display")?,
        registered_at: int("registered_at")?,
        place_id: int("place_id")?,
        flags,
        content_hash: text("content_hash")?,
    };
    if body.get("batch_id")?.as_str()? != f.batch_id || content_hash(body) != f.content_hash {
        return None;
    }
    let sig = ids::unhex(r.get("sig")?.as_str()?)?;
    ids::ct_eq(&sig, &mac(key, &f)).then_some(f)
}

/// 답에 넣는 영수증: `{"v":1, …아홉 칸, "sig"}`.
pub fn to_json(f: &ReceiptFields, sig: &str) -> Value {
    let mut m = fields_json(f);
    m.insert("v".to_string(), json!(1));
    m.insert("sig".to_string(), json!(sig));
    Value::Object(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BATCH: &str = "0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11";
    const HASH: &str = "296a1006606eab2c2f729d5efb5d2b11ee8079269044076108ae0822f68afc26";

    fn sha(c: char) -> String {
        std::iter::repeat_n(c, 64).collect()
    }

    /// 약속 2-5의 보기 본문(지어낸 값).
    fn body() -> Value {
        json!({
            "batch_id": BATCH, "supplier_id": 4, "supplier_name": null, "receive_method": "parcel",
            "tracking_no": "TEST-0001", "declared_count": 2, "count_reason": null, "note": null,
            "place_id": null, "place_reason": null, "registered_at": 1_796_360_700_000_i64,
            "clock_offset_ms": -1200, "seen_place_id": 3,
            "units": [
                {"brand": "samsung", "number": "0000001", "read": "auto", "original_number": null,
                 "raw": "SMA175AA00000018", "format": "CODE_128", "carrier": "SKT", "defect": false,
                 "note": null, "gtin": "8800000000015", "gtin_doubt": false, "label_key": "SM-A175NZAA",
                 "code": "SMA175AA", "code_one_colour": true,
                 "app_model": {"model": "갤럭시 A17", "colour": "그레이", "capacity": "128GB"},
                 "photos": [{"sha256": sha('b'), "kind": "marked"}, {"sha256": sha('a'), "kind": "label"}]},
                {"brand": "apple", "number": "TESTSN0001", "read": "manual", "carrier": "unknown",
                 "photos": []}
            ],
            "receipt": null
        })
    }

    #[test]
    fn content_hash_known_vector() {
        let b = body();
        let text = to_jcs(&canonical(&b));
        assert_eq!(text.chars().count(), 1110);
        assert_eq!(text.len(), 1122);
        assert_eq!(content_hash(&b), HASH);

        // 폰 순서를 바꿔도 같아요.
        let mut swapped = body();
        let units = swapped["units"].as_array_mut().unwrap();
        units.swap(0, 1);
        assert_eq!(content_hash(&swapped), HASH);
        // 사진 순서를 바꿔도 같아요.
        let mut photos = body();
        photos["units"][0]["photos"]
            .as_array_mut()
            .unwrap()
            .swap(0, 1);
        assert_eq!(content_hash(&photos), HASH);
        // 빈 사진 목록을 빼도 같아요.
        let mut no_photos = body();
        no_photos["units"][1]
            .as_object_mut()
            .unwrap()
            .remove("photos");
        assert_eq!(content_hash(&no_photos), HASH);
        // 모르는 칸을 더해도 같아요.
        let mut extra = body();
        extra["unknown"] = json!("무시해요");
        extra["units"][0]["unknown"] = json!(1);
        extra["units"][0]["name_from"] = json!("gtin");
        extra["units"][0]["photos"][0]["unknown"] = json!(true);
        assert_eq!(content_hash(&extra), HASH);
        // `note` 한 글자만 바꿔도 달라요.
        let mut note = body();
        note["note"] = json!("가");
        let first = content_hash(&note);
        assert_ne!(first, HASH);
        note["note"] = json!("각");
        assert_ne!(content_hash(&note), first);
    }

    #[test]
    fn sign_known_vector() {
        let key = [b'k'; 32];
        let mut f = ReceiptFields {
            batch_id: BATCH.to_string(),
            name: "김시험".to_string(),
            gen: "9c1f0a7b3e5d4c2a8f6e1d0b9a7c5e3f".to_string(),
            role: "staff".to_string(),
            display: "다산 김시험 · 창동".to_string(),
            registered_at: 1_796_360_698_800,
            place_id: 3,
            flags: Vec::new(),
            content_hash: HASH.to_string(),
        };
        let sig = sign(&key, &f);
        assert_eq!(
            sig,
            "86803d78ea9587456c5c1fe7875b2c4c16bfc3183e585fd51bab04dc35b5f5da"
        );
        let v = to_json(&f, &sig);
        assert_eq!(v["v"], 1);
        assert_eq!(v["sig"], sig.as_str());
        assert_eq!(v["display"], "다산 김시험 · 창동");
        assert_eq!(v.as_object().unwrap().len(), 11);

        f.flags = vec!["no_attendance".to_string(), "phone_clock".to_string()];
        assert_eq!(
            sign(&key, &f),
            "1953c1e843d510c7cb66939179ea53d611b6109eabe89865725dd36db17c17f1"
        );
    }
}
