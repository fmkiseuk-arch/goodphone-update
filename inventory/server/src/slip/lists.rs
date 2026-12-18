//! 장부 목록 기억(판매 ② 약속 4-3): 입구 `ledger_lists`의 답을 설정 `ledger_lists`에 `{at, lists}`로 둬요.
//! 손님 줄이 아니라 요금제·단말·대리점 이름 목록뿐이에요.

use crate::db::settings;
use rusqlite::{Connection, Transaction};
use serde_json::{json, Value};

/// 설정 키.
pub const KEY: &str = "ledger_lists";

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
