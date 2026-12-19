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
/// 개통실이 그 묶음을 폰클에 넣었다고 표시하거나 지움(화면 U3). PC만 봐요.
pub const PK_DONE: &str = "pk_done";
pub const DEVICE_APPROVED: &str = "device_approved";
pub const DEVICE_REJECTED: &str = "device_rejected";
pub const DEVICE_RELEASED: &str = "device_released";
pub const DEVICE_SHARED: &str = "device_shared";
pub const PC_LOGIN: &str = "pc_login";
pub const SETTINGS_CHANGED: &str = "settings_changed";
/// 관찰 기록: 같은 번호 다른 모델?(설계 5-2)
pub const OBS_SAME_NUMBER_OTHER_MODEL: &str = "obs_same_number_other_model";
// 2단계(2단계 약속 1-9). 폰 기록은 모두 `action_id`가 붙어요.
pub const UNIT_SOLD: &str = "unit_sold";
pub const UNIT_CUSTOMER_OUT: &str = "unit_customer_out";
pub const UNIT_CUSTOMER_BACK: &str = "unit_customer_back";
pub const UNIT_SENT: &str = "unit_sent";
pub const UNIT_RECEIVED: &str = "unit_received";
pub const UNIT_RECEIVED_OTHER: &str = "unit_received_other";
pub const SEND_CANCELLED: &str = "send_cancelled";
pub const UNIT_TAKEN_OVER: &str = "unit_taken_over";
pub const UNIT_PLACE_FIXED: &str = "unit_place_fixed";
pub const UNIT_REVIVED: &str = "unit_revived";
pub const UNIT_RETURNED: &str = "unit_returned";
pub const UNIT_LOST: &str = "unit_lost";
pub const OUT_CANCELLED: &str = "out_cancelled";
/// 불량·정상(`reason`에 "불량"/"정상"). 앱과 PC 모두 이 종류로 남겨요.
pub const UNIT_DEFECT: &str = "unit_defect";
pub const CHECK_DONE: &str = "check_done";
pub const STOCKTAKE_DONE: &str = "stocktake_done";
/// 끝낸 재고조사의 없는 것 중 나중에 찾은 번호들(화면 U4, 폰 없음). `data = {stocktake_id, numbers}`. 앱 기록에는 안 보여요.
pub const STOCKTAKE_FOUND: &str = "stocktake_found";
/// [지금 받기]를 누름(판매 ① 약속 1-8, `run`). PC만 봐요.
pub const SALES_FETCH: &str = "sales_fetch";
// 판매 ② 접수(약속 1-7). 모두 PC만 봐요. 손님 값은 없어요.
pub const SLIP_ADD: &str = "slip_add";
pub const SLIP_LEDGER: &str = "slip_ledger";
pub const SLIP_RESEND: &str = "slip_resend";
pub const LEDGER_SET: &str = "ledger_set";
pub const LEDGER_NAMES: &str = "ledger_names";
// 판매 ③ 서식지(약속 1-11). 모두 PC만 봐요. 칸 글·메모 글은 넣지 않아요.
pub const FORMS_KIT: &str = "forms_kit";
pub const FORMS_CHECK: &str = "forms_check";
// 판매 ③-2 안내장 문구 파일(설계 5-3). 판·항목 수만 넣고 문구는 넣지 않아요.
pub const NOTICE_KIT: &str = "notice_kit";
// 폰클 처음 재고 들여오기(설계 2-7). PC만 봐요. `data = {import_id}`.
/// 폰마다 한 줄.
pub const STOCK_IMPORTED: &str = "stock_imported";
/// 되돌리면 묶음마다 한 줄.
pub const STOCK_IMPORT_UNDONE: &str = "stock_import_undone";

/// 앱에 가는 기록 종류(1약속 1-8 + 2단계 약속 1-9의 '가요'). 나머지는 PC만 봐요.
pub const APP_KINDS: [&str; 19] = [
    BATCH_REGISTERED,
    BATCH_CONFIRMED,
    UNIT_REMOVED,
    BATCH_REJECTED,
    UNDONE,
    UNIT_SOLD,
    UNIT_CUSTOMER_OUT,
    UNIT_CUSTOMER_BACK,
    UNIT_SENT,
    UNIT_RECEIVED,
    UNIT_RECEIVED_OTHER,
    SEND_CANCELLED,
    UNIT_TAKEN_OVER,
    UNIT_PLACE_FIXED,
    UNIT_REVIVED,
    UNIT_RETURNED,
    UNIT_LOST,
    OUT_CANCELLED,
    UNIT_DEFECT,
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
    insert(tx, e, None)
}

/// 2단계 일의 기록 한 줄: 그 일 번호(`action_id`)가 붙어요(2단계 약속 1-9).
pub fn append_action(tx: &Transaction, e: &NewEvent, action_id: &str) -> rusqlite::Result<bool> {
    insert(tx, e, Some(action_id))
}

fn insert(tx: &Transaction, e: &NewEvent, action_id: Option<&str>) -> rusqlite::Result<bool> {
    let data = e.data.map(|v| v.to_string());
    let added = tx.execute(
        "INSERT OR IGNORE INTO events(at, kind, batch_id, unit_id, actor_name, actor_gen,
             actor_role, actor_display, actor_device_id, place_id, reason, data, obs_key, action_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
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
            action_id,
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
