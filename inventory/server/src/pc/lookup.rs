//! PC 번호 찾기(약속 2-12, 설계 8장): 붙여 넣은 번호마다 그 번호의 폰 모두(브랜드·상태·시험 상관없이)와 사진·
//! 입고가·묶음·모든 기록. 읽기로 쳐서 쓰기 멈춤에도 돼요.

use super::gate::{pass, OfficeRead};
use super::input;
use super::view::{events_of_unit, observed_events, unit_json, Observed};
use crate::config::ServerConfig;
use crate::error::{ApiError, Code};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::limits::UNITS_MAX;
use crate::numbers::normalize_query;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use rusqlite::Connection;
use serde_json::{json, Value};

/// 맞춘 번호의 최대 글자 수.
const NUMBER_MAX: usize = 40;

fn bad() -> ApiError {
    ApiError::of(Code::BadRequest).field("numbers")
}

/// `numbers` 칸 → 맞추고(`normalize_query`) 빈 것과 앞에서 나온 것을 뺀 번호들(처음 차례). 글의 목록이 아니거나,
/// 500개를 넘거나, 맞춘 번호가 40자를 넘거나, 남은 것이 없으면 400 `field: "numbers"`(너무 많음 · 너무 긺은 무엇이 잘못됐는지
/// 글로 말해요, 최종 점검 TEXT-3).
pub fn lookup_numbers(v: &Value) -> Result<Vec<String>, ApiError> {
    let list = v.as_array().ok_or_else(bad)?;
    if list.len() > UNITS_MAX {
        return Err(bad().msg(format!(
            "번호는 한 번에 {UNITS_MAX}개까지예요(지금 {}개). 나눠서 찾아 주세요",
            list.len()
        )));
    }
    let mut out: Vec<String> = Vec::new();
    for (i, x) in list.iter().enumerate() {
        let n = normalize_query(x.as_str().ok_or_else(bad)?);
        if n.chars().count() > NUMBER_MAX {
            return Err(bad().msg(format!(
                "{}번째 번호가 너무 길어요. {NUMBER_MAX}자까지예요",
                i + 1
            )));
        }
        if !n.is_empty() && !out.contains(&n) {
            out.push(n);
        }
    }
    if out.is_empty() {
        return Err(bad());
    }
    Ok(out)
}

/// 그 번호의 폰 모두: 묶음의 `registered_at` 늦은 것부터(같으면 `unit_id` 큰 것부터). 한 줄 = 폰(2-9) +
/// `{batch_id, in_date, place_name, supplier, supplier_name, events}`.
fn units_of(
    conn: &Connection,
    cfg: &ServerConfig,
    number: &str,
    now_ms: i64,
    observed: &Observed,
) -> rusqlite::Result<Vec<Value>> {
    type Row = (
        i64,
        String,
        String,
        String,
        Option<i64>,
        Option<String>,
        Option<String>,
    );
    let rows: Vec<Row> = {
        let mut stmt = conn.prepare(
            "SELECT u.unit_id, b.batch_id, b.in_date, p.name, s.supplier_id, s.name, b.supplier_name
             FROM units u
             JOIN batches b ON b.batch_id = u.batch_id
             JOIN places p ON p.place_id = u.place_id
             LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
             WHERE u.number = ?1 AND u.deleted = 0
             ORDER BY b.registered_at DESC, u.unit_id DESC",
        )?;
        let rows = stmt.query_map([number], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = Vec::with_capacity(rows.len());
    for (unit_id, batch_id, in_date, place_name, supplier_id, supplier, supplier_name) in rows {
        let Some(mut u) = unit_json(conn, cfg, unit_id, now_ms)? else {
            continue;
        };
        u["batch_id"] = json!(batch_id);
        u["in_date"] = json!(in_date);
        u["place_name"] = json!(place_name);
        u["supplier"] = match (supplier_id, supplier) {
            (Some(id), Some(name)) => json!({ "supplier_id": id, "name": name }),
            _ => Value::Null,
        };
        u["supplier_name"] = json!(supplier_name);
        u["events"] = Value::Array(events_of_unit(conn, unit_id, observed)?);
        out.push(u);
    }
    Ok(out)
}

/// `POST /pc/api/lookup` `{numbers}` → `{results:[{query, units}]}`(번호는 받은 차례).
pub async fn lookup(
    g: Result<OfficeRead, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (_g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let numbers = lookup_numbers(m.get("numbers").unwrap_or(&Value::Null))?;
    let cfg = st.cfg.clone();
    let now = st.clock.now_ms();
    let results = st
        .db
        .read(move |c| {
            let observed = observed_events(c, &numbers)?;
            let mut results = Vec::with_capacity(numbers.len());
            for n in numbers {
                let units = units_of(c, &cfg, &n, now, &observed)?;
                results.push(json!({ "query": n, "units": units }));
            }
            Ok(results)
        })
        .await?;
    Ok(Out(json!({ "results": results })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers() {
        assert_eq!(
            lookup_numbers(&json!([" a-1 ", "A1", "", "b"])).ok(),
            Some(vec!["A1".to_string(), "B".to_string()])
        );
        for bad in [json!([]), json!([" "]), json!([1]), json!({}), json!(null)] {
            assert!(lookup_numbers(&bad).is_err(), "{bad}");
        }
    }
}
