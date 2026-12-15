//! 일 내용 해시와 일 영수증 서명(2단계 약속 4장). 묶음 영수증(`intake::receipt`)과 같은 틀이고, 서명 글의
//! 앞머리가 달라서 서로 통하지 않아요.

use crate::ids;
use crate::jcs::to_jcs;
use serde_json::{json, Map, Value};

/// 해시에 넣는 일의 칸(v1, 굳었어요). 여기에 `units`가 더해져요.
const ACTION_FIELDS: [&str; 10] = [
    "action_id",
    "kind",
    "to_place_id",
    "reason",
    "note",
    "place_id",
    "place_reason",
    "done_at",
    "clock_offset_ms",
    "seen_place_id",
];

/// 서명 글의 앞머리.
const SIG_PREFIX: &str = "gp-action-v1\n";

/// 칸 하나: 없으면 `null`, 있으면 받은 그대로.
fn pick(v: &Value, k: &str) -> Value {
    v.get(k).cloned().unwrap_or(Value::Null)
}

fn text_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// 해시를 낼 객체: 정한 칸만, `units`는 `{brand, number}`만 (`brand`, `number`) 순으로.
fn canonical(body: &Value) -> Value {
    let mut out = Map::new();
    for k in ACTION_FIELDS {
        out.insert(k.to_string(), pick(body, k));
    }
    let mut units: Vec<Value> = body
        .get("units")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .map(|u| json!({ "brand": pick(u, "brand"), "number": pick(u, "number") }))
                .collect()
        })
        .unwrap_or_default();
    units.sort_by(|a, b| {
        (text_of(a, "brand"), text_of(a, "number"))
            .cmp(&(text_of(b, "brand"), text_of(b, "number")))
    });
    out.insert("units".to_string(), Value::Array(units));
    Value::Object(out)
}

/// 일 내용 해시(약속 4장): 정한 칸만 고른 객체의 JCS UTF-8 바이트의 SHA-256(소문자 16진수 64자).
pub fn content_hash(body: &Value) -> String {
    ids::sha256_hex(to_jcs(&canonical(body)).as_bytes())
}

/// 일 영수증의 열한 칸(약속 4장). 비밀이 아니에요(서명 열쇠는 따로 받아요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActionReceipt {
    pub action_id: String,
    pub kind: String,
    pub name: String,
    pub gen: String,
    pub role: String,
    pub display: String,
    pub done_at: i64,
    pub place_id: Option<i64>,
    pub to_place_id: Option<i64>,
    /// 글자 코드 순으로 놓아요. `replayed`는 넣지 않아요.
    pub flags: Vec<String>,
    pub content_hash: String,
}

fn fields_json(r: &ActionReceipt) -> Map<String, Value> {
    let mut flags = r.flags.clone();
    flags.sort();
    let mut m = Map::new();
    m.insert("action_id".to_string(), json!(r.action_id));
    m.insert("kind".to_string(), json!(r.kind));
    m.insert("name".to_string(), json!(r.name));
    m.insert("gen".to_string(), json!(r.gen));
    m.insert("role".to_string(), json!(r.role));
    m.insert("display".to_string(), json!(r.display));
    m.insert("done_at".to_string(), json!(r.done_at));
    m.insert("place_id".to_string(), json!(r.place_id));
    m.insert("to_place_id".to_string(), json!(r.to_place_id));
    m.insert("flags".to_string(), json!(flags));
    m.insert("content_hash".to_string(), json!(r.content_hash));
    m
}

/// `"gp-action-v1\n"` + 열한 칸의 JCS를 영수증 열쇠로 HMAC-SHA256 한 바이트.
fn mac(key: &[u8; 32], r: &ActionReceipt) -> [u8; 32] {
    let mut msg = SIG_PREFIX.as_bytes().to_vec();
    msg.extend_from_slice(to_jcs(&Value::Object(fields_json(r))).as_bytes());
    ids::hmac_sha256(key, &msg)
}

/// 일 영수증 서명(약속 4장, 소문자 16진수).
pub fn sign(key: &[u8; 32], r: &ActionReceipt) -> String {
    ids::hex(&mac(key, r))
}

/// 다시 온 일 영수증 확인(약속 2-3의 3). 본문의 `receipt`가 객체이고 `v == 1`, 영수증의 `action_id`·`kind`가
/// 본문과 같고, 본문으로 새로 낸 내용 해시가 영수증의 것과 같고, `sig`가 열한 칸으로 다시 만든 서명과 같을 때
/// (같은 시간으로 비교해요)만 그 칸들을 돌려줘요. 하나라도 다르면 `None`이에요(새 일로 다뤄요).
pub fn verify(key: &[u8; 32], body: &Value) -> Option<ActionReceipt> {
    let r = body.get("receipt")?.as_object()?;
    if r.get("v")?.as_i64()? != 1 {
        return None;
    }
    let text = |k: &str| r.get(k)?.as_str().map(str::to_string);
    let int = |k: &str| r.get(k)?.as_i64();
    let opt_int = |k: &str| -> Option<Option<i64>> {
        match r.get(k)? {
            Value::Null => Some(None),
            v => v.as_i64().map(Some),
        }
    };
    let mut flags = r
        .get("flags")?
        .as_array()?
        .iter()
        .map(|f| f.as_str().map(str::to_string))
        .collect::<Option<Vec<String>>>()?;
    flags.sort();
    let f = ActionReceipt {
        action_id: text("action_id")?,
        kind: text("kind")?,
        name: text("name")?,
        gen: text("gen")?,
        role: text("role")?,
        display: text("display")?,
        done_at: int("done_at")?,
        place_id: opt_int("place_id")?,
        to_place_id: opt_int("to_place_id")?,
        flags,
        content_hash: text("content_hash")?,
    };
    if body.get("action_id")?.as_str()? != f.action_id
        || body.get("kind")?.as_str()? != f.kind
        || content_hash(body) != f.content_hash
    {
        return None;
    }
    let sig = ids::unhex(r.get("sig")?.as_str()?)?;
    ids::ct_eq(&sig, &mac(key, &f)).then_some(f)
}

/// 답에 넣는 영수증: `{"v":1, …열한 칸, "sig"}`.
pub fn to_json(r: &ActionReceipt, sig: &str) -> Value {
    let mut m = fields_json(r);
    m.insert("v".to_string(), json!(1));
    m.insert("sig".to_string(), json!(sig));
    Value::Object(m)
}
