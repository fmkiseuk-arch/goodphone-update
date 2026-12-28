//! 모델 찾기: 박스에서 읽힌 열쇠(`gtin`·`label_key`·`code`)로 모델 표에서 모델을 찾아요(약속 2-4).

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

/// 한 대가 가진 열쇠들.
#[derive(Clone, Copy)]
pub struct Keys<'a> {
    pub gtin: Option<&'a str>,
    pub gtin_doubt: bool,
    pub label_key: Option<&'a str>,
    pub code: Option<&'a str>,
    pub code_one_colour: bool,
}

/// 찾은 모델. 출고가는 앱에 가지 않아서 들고 있지 않아요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelHit {
    pub model_id: i64,
    /// 어느 열쇠로 찾았나(`gtin`·`label_key`·`code`, 번호로 찾았으면 `model_id`).
    pub matched_kind: &'static str,
    pub model_name: String,
    pub pet_name: Option<String>,
    pub colour: String,
    pub capacity: Option<String>,
}

impl ModelHit {
    /// 앱에 가는 모양.
    pub fn to_app_json(&self) -> Value {
        json!({
            "model_name": self.model_name,
            "pet_name": self.pet_name,
            "colour": self.colour,
            "capacity": self.capacity,
        })
    }
}

/// 열쇠 차례: `gtin`(의심이 아닐 때) → `label_key` → `code`(한 색뿐일 때). 처음 맞은 것이에요.
pub fn find_by_keys(conn: &Connection, k: &Keys) -> rusqlite::Result<Option<ModelHit>> {
    let order: [(&'static str, Option<&str>); 3] = [
        ("gtin", k.gtin.filter(|_| !k.gtin_doubt)),
        ("label_key", k.label_key),
        ("code", k.code.filter(|_| k.code_one_colour)),
    ];
    for (kind, key) in order {
        let Some(key) = key else { continue };
        let id: Option<i64> = conn
            .query_row(
                "SELECT model_id FROM model_keys WHERE kind = ?1 AND key = ?2 AND deleted = 0",
                params![kind, key],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(id) = id {
            if let Some(mut hit) = by_id(conn, id)? {
                hit.matched_kind = kind;
                return Ok(Some(hit));
            }
        }
    }
    Ok(None)
}

/// 모델 번호로 찾아요(지워진 모델은 없는 것과 같아요).
pub fn by_id(conn: &Connection, model_id: i64) -> rusqlite::Result<Option<ModelHit>> {
    conn.query_row(
        "SELECT m.model_id, n.model_name, n.pet_name, m.colour, n.capacity
         FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
         WHERE m.model_id = ?1 AND m.deleted = 0 AND n.deleted = 0",
        [model_id],
        |r| {
            Ok(ModelHit {
                model_id: r.get(0)?,
                matched_kind: "model_id",
                model_name: r.get(1)?,
                pet_name: r.get(2)?,
                colour: r.get(3)?,
                capacity: r.get(4)?,
            })
        },
    )
    .optional()
}
