//! 기록(`events`): 더하기와 기록 종류(약속 1-8). 기록은 고치거나 지울 수 없어요(트리거가 막아요).

use rusqlite::{params, Connection, Transaction};
use serde_json::{json, Value};

pub const BATCH_REGISTERED: &str = "batch_registered";
pub const BATCH_CONFIRMED: &str = "batch_confirmed";
pub const UNIT_REMOVED: &str = "unit_removed";
pub const BATCH_REJECTED: &str = "batch_rejected";
pub const UNDONE: &str = "undone";
pub const BATCH_EDITED: &str = "batch_edited";
pub const UNIT_EDITED: &str = "unit_edited";
pub const MODEL_BOUND: &str = "model_bound";
pub const PRICE_SET: &str = "price_set";
pub const COST_SET: &str = "cost_set";
pub const PAYMENT_SET: &str = "payment_set";
pub const DEVICE_APPROVED: &str = "device_approved";
pub const DEVICE_REJECTED: &str = "device_rejected";
pub const DEVICE_RELEASED: &str = "device_released";
pub const DEVICE_SHARED: &str = "device_shared";
pub const PC_LOGIN: &str = "pc_login";
pub const SETTINGS_CHANGED: &str = "settings_changed";
/// 관찰 기록: 같은 번호 다른 모델?(설계 5-2)
pub const OBS_SAME_NUMBER_OTHER_MODEL: &str = "obs_same_number_other_model";

/// 앱에 가는 기록 종류(약속 1-8). 나머지는 PC만 봐요.
pub const APP_KINDS: [&str; 5] = [
    BATCH_REGISTERED,
    BATCH_CONFIRMED,
    UNIT_REMOVED,
    BATCH_REJECTED,
    UNDONE,
];

/// 그 일을 한 사람의 역할. 서버 스스로 한 일은 `System`이에요.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Staff,
    Office,
    Admin,
    System,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Staff => "staff",
            Role::Office => "office",
            Role::Admin => "admin",
            Role::System => "system",
        }
    }
}

/// 기록의 '누가'(설계 9-5): 이름·세대 값·역할·표시 이름·폰.
#[derive(Clone, Debug)]
pub struct Actor {
    pub name: Option<String>,
    pub gen: Option<String>,
    pub role: Role,
    pub display: Option<String>,
    pub device_id: Option<i64>,
}

impl Actor {
    /// 서버 스스로 한 일(사람 칸이 모두 비어요).
    pub fn system() -> Actor {
        Actor {
            name: None,
            gen: None,
            role: Role::System,
            display: None,
            device_id: None,
        }
    }
}

/// 더할 기록 한 줄.
pub struct NewEvent<'a> {
    pub at: i64,
    pub kind: &'a str,
    pub batch_id: Option<&'a str>,
    pub unit_id: Option<i64>,
    pub actor: &'a Actor,
    /// 그 일이 있은 위치(앱에 가는 `place_name`용).
    pub place_id: Option<i64>,
    pub reason: Option<&'a str>,
    pub data: Option<&'a serde_json::Value>,
    /// 관찰 기록만: `<batch_id>|<brand>|<number>`. 같은 값은 한 번만 들어가요.
    pub obs_key: Option<&'a str>,
}

/// 기록 한 줄을 더해요. 같은 `obs_key`가 이미 있으면 더하지 않고 `false`예요.
pub fn append(tx: &Transaction, e: &NewEvent) -> rusqlite::Result<bool> {
    let data = e.data.map(|v| v.to_string());
    let added = tx.execute(
        "INSERT OR IGNORE INTO events(at, kind, batch_id, unit_id, actor_name, actor_gen,
             actor_role, actor_display, actor_device_id, place_id, reason, data, obs_key)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            e.at,
            e.kind,
            e.batch_id,
            e.unit_id,
            e.actor.name,
            e.actor.gen,
            e.actor.role.as_str(),
            e.actor.display,
            e.actor.device_id,
            e.place_id,
            e.reason,
            data,
            e.obs_key,
        ],
    )?;
    Ok(added == 1)
}

/// 그 폰의 기록 가운데 앱에 가는 종류(`APP_KINDS`)만, 최근 것부터. 한 줄은 정확히
/// `{at, kind, actor, place_name, reason}`이에요. `data` 칸은 읽지 않아요(약속 1-8).
pub fn app_events(conn: &Connection, unit_id: i64) -> rusqlite::Result<Vec<Value>> {
    let kinds = APP_KINDS
        .iter()
        .map(|k| format!("'{k}'"))
        .collect::<Vec<_>>()
        .join(",");
    let mut stmt = conn.prepare(&format!(
        "SELECT e.at, e.kind, COALESCE(e.actor_display, e.actor_name, '서버'), p.name, e.reason
         FROM events e LEFT JOIN places p ON p.place_id = e.place_id
         WHERE e.unit_id = ?1 AND e.kind IN ({kinds})
         ORDER BY e.at DESC, e.event_id DESC"
    ))?;
    let rows = stmt.query_map([unit_id], |r| {
        Ok(json!({
            "at": r.get::<_, i64>(0)?,
            "kind": r.get::<_, String>(1)?,
            "actor": r.get::<_, String>(2)?,
            "place_name": r.get::<_, Option<String>>(3)?,
            "reason": r.get::<_, Option<String>>(4)?,
        }))
    })?;
    rows.collect()
}
