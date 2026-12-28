//! 장부 목록 기억(판매 ② 약속 4-3): 입구 `ledger_lists`의 답을 설정 `ledger_lists`에 `{at, lists}`로 둬요.
//! 손님 줄이 아니라 요금제·단말·대리점 이름 목록뿐이에요.

use crate::clock;
use crate::db::settings;
use crate::door::door_to_api;
use crate::error::{ApiError, Code};
use crate::limits::{LEDGER_LISTS_AT_KST_MIN, LEDGER_RETRY_MAX_MS};
use crate::St;
use rusqlite::{Connection, Transaction};
use serde_json::{json, Value};

/// 설정 키.
pub const KEY: &str = "ledger_lists";
/// 장부 연결 설정 키(약속 3장 `PUT /ledger`: `{tab, title, set_at, missing}`). 있으면 '장부 연결됨'이에요.
pub const SET_KEY: &str = "ledger";

/// '요금제' 탭의 칸들: 칸마다 머리글과 값 목록.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlanCols {
    pub heads: Vec<String>,
    pub cols: Vec<Vec<String>>,
}

impl PlanCols {
    /// 요금제 칸: 머리글(빈칸 뺌)에 '요금제'가 든 첫 칸, 없으면 첫 칸.
    pub fn plan_col(&self) -> &[String] {
        let at = self
            .heads
            .iter()
            .position(|h| h.split_whitespace().collect::<String>().contains("요금제"))
            .unwrap_or(0);
        self.cols.get(at).map(Vec::as_slice).unwrap_or(&[])
    }
}

/// 받아 둔 장부 목록.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Lists {
    pub plans: PlanCols,
    /// `[열쇠(통신사+단말), 짧은 이름]`.
    pub devices: Vec<(String, String)>,
    /// `[통신사, 대리점]`.
    pub agencies: Vec<(String, String)>,
}

fn strs(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn pairs(v: &Value) -> Vec<(String, String)> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|p| Some((p.get(0)?.as_str()?.into(), p.get(1)?.as_str()?.into())))
                .collect()
        })
        .unwrap_or_default()
}

/// 입구 답의 `lists`를 읽어요. 모양이 틀린 부분은 빈 목록이에요.
pub fn parse(v: &Value) -> Lists {
    let plans = &v["plans"];
    Lists {
        plans: PlanCols {
            heads: strs(&plans["heads"]),
            cols: plans["cols"]
                .as_array()
                .map(|a| a.iter().map(strs).collect())
                .unwrap_or_default(),
        },
        devices: pairs(&v["devices"]),
        agencies: pairs(&v["agencies"]),
    }
}

/// 받아 둔 그대로(`{at, lists}`의 두 값). 없으면 `None`.
pub fn raw(c: &Connection) -> rusqlite::Result<Option<(i64, Value)>> {
    Ok(settings::get_json(c, KEY)?.and_then(|v| {
        let at = v.get("at")?.as_i64()?;
        Some((at, v.get("lists")?.clone()))
    }))
}

/// 받아 둔 목록과 받은 때.
pub fn cached(c: &Connection) -> rusqlite::Result<Option<(i64, Lists)>> {
    Ok(raw(c)?.map(|(at, v)| (at, parse(&v))))
}

/// 새로 받은 목록을 둬요(덮어써요).
pub fn save(tx: &Transaction, at: i64, v: &Value) -> rusqlite::Result<()> {
    settings::set_json(tx, KEY, &json!({ "at": at, "lists": v }))
}

/// 장부가 연결돼 있는지(설정 `ledger`가 있으면).
pub fn is_set(c: &Connection) -> rusqlite::Result<bool> {
    Ok(settings::get_json(c, SET_KEY)?.is_some_and(|v| v.is_object()))
}

/// 매일 받을 때인지(약속 0-3): 한국 09:30 뒤, 그날 아직 못 받았고, 장부가 연결돼 있고, 10분 안에 받아 보지 않았을 때.
/// DB를 읽으니 막는 일 자리에서 불러요.
pub fn due(st: &St) -> bool {
    let now = st.clock.now_ms();
    let today = clock::kst_date(now);
    let Some(start) = clock::kst_day_start_ms(&today) else {
        return false;
    };
    if now < start + LEDGER_LISTS_AT_KST_MIN * 60_000 {
        return false;
    }
    if st
        .slip
        .lists_tried_at()
        .is_some_and(|at| (0..LEDGER_RETRY_MAX_MS).contains(&(now - at)))
    {
        return false;
    }
    st.db
        .read_sync(move |c| {
            let fetched_today = raw(c)?.is_some_and(|(at, _)| clock::kst_date(at) == today);
            Ok(!fetched_today && is_set(c)?)
        })
        .unwrap_or(false)
}

/// 지금 받아요(관리자 [지금 받기]·매일 받기): 입구 `ledger_lists` → 설정 `ledger_lists`에 `{at, lists}`.
/// 장부가 연결돼 있지 않으면 409 `ledger_not_set`.
pub async fn fetch_now(st: &St) -> Result<(i64, Value), ApiError> {
    if !st.db.read(|c| Ok(is_set(c)?)).await? {
        return Err(ApiError::of(Code::LedgerNotSet));
    }
    st.slip.note_lists_try(st.clock.now_ms());
    let lists = match st.door.ledger_lists().await {
        Ok(v) => v,
        Err(e) => {
            st.log.line("ledger_lists_failed", &[]);
            return Err(door_to_api(&e));
        }
    };
    let at = st.clock.now_ms();
    let saved = lists.clone();
    st.db.write(move |tx| Ok(save(tx, at, &saved)?)).await?;
    st.log.line("ledger_lists", &[]);
    Ok((at, lists))
}
