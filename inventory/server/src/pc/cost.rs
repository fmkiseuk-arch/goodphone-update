//! PC 원가 대기(약속 2-12, 설계 7장): 묶음·모델별 목록, 골라서 넣기, 엑셀 붙여넣기. 넣기는 원가 대기인 폰
//! (반려가 아니고 입고가가 없음, 2단계 설계 7장)에만 하고, 넣은 값은 사람이 넣은 값(`cost_auto = 0`)이에요. 폰마다 같은
//! 트랜잭션에서 `cost_set` 기록을 남겨요.

use super::gate::{pass, write_ok, OfficeGet, OfficeRead, OfficeWrite};
use super::input;
use super::record::record;
use super::view::pc_model;
use crate::error::{ApiError, Code};
use crate::events::{Actor, COST_SET};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::limits::{MONEY_MAX, UNITS_MAX};
use crate::numbers::normalize_query;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use rusqlite::{params, Connection, Transaction};
use serde_json::{json, Value};

/// 붙여넣기 한 줄의 최대 글자 수.
const LINE_MAX: usize = 200;
/// 번호의 최대 글자 수.
const NUMBER_MAX: usize = 40;

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 원가 대기 목록 `{total, groups}`. 묶음 하나·모델 하나가 한 무리이고 `in_date` → 거래처 이름(없으면 맨 뒤)
/// → `batch_id` → 모델명 차례, 무리 안 폰은 `unit_id` 차례예요. 시험 폰은 빠져요.
pub fn cost_wait_groups(conn: &Connection) -> rusqlite::Result<Value> {
    type Row = (
        String,
        String,
        Option<i64>,
        Option<String>,
        Option<i64>,
        Value,
    );
    let rows: Vec<Row> = {
        let mut stmt = conn.prepare(
            "SELECT b.batch_id, b.in_date, s.supplier_id, s.name, u.model_id,
                    u.unit_id, u.brand, u.number, u.carrier
             FROM units u
             JOIN batches b ON b.batch_id = u.batch_id
             LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
             LEFT JOIN models m ON m.model_id = u.model_id
             LEFT JOIN model_names n ON n.model_name_id = m.model_name_id
             WHERE u.state <> 'rejected' AND u.cost IS NULL AND u.test = 0 AND u.deleted = 0
             ORDER BY b.in_date, s.name IS NULL, s.name, b.batch_id,
                      n.model_name IS NULL, n.model_name, m.colour, u.model_id, u.unit_id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                json!({
                    "unit_id": r.get::<_, i64>(5)?,
                    "brand": r.get::<_, String>(6)?,
                    "number": r.get::<_, String>(7)?,
                    "carrier": r.get::<_, String>(8)?,
                }),
            ))
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let total = rows.len();
    let mut groups: Vec<Value> = Vec::new();
    let mut last: Option<(String, Option<i64>)> = None;
    for (batch_id, in_date, supplier_id, supplier_name, model_id, unit) in rows {
        let key = (batch_id.clone(), model_id);
        if last.as_ref() != Some(&key) {
            let supplier = match (supplier_id, supplier_name) {
                (Some(id), Some(name)) => json!({ "supplier_id": id, "name": name }),
                _ => Value::Null,
            };
            let model = match model_id {
                Some(id) => pc_model(conn, id)?.unwrap_or(Value::Null),
                None => Value::Null,
            };
            groups.push(json!({
                "supplier": supplier,
                "in_date": in_date,
                "batch_id": batch_id,
                "model": model,
                "units": [],
            }));
            last = Some(key);
        }
        if let Some(Value::Array(units)) = groups.last_mut().and_then(|g| g.get_mut("units")) {
            units.push(unit);
        }
    }
    Ok(json!({ "total": total, "groups": groups }))
}

/// `GET /pc/api/cost-wait`.
pub async fn list(_g: OfficeGet, State(st): State<St>) -> ApiResult {
    let v = st.db.read(|c| Ok(cost_wait_groups(c)?)).await?;
    Ok(Out(v))
}

/// 입고가가 없는 폰 한 대에 사람이 넣은 입고가를 넣고 `cost_set` 기록을 남겨요.
pub(crate) fn put_cost(
    tx: &Transaction,
    actor: &Actor,
    unit_id: i64,
    cost: i64,
    now: i64,
) -> rusqlite::Result<()> {
    let (batch_id, place_id): (String, i64) = tx.query_row(
        "SELECT batch_id, place_id FROM units WHERE unit_id = ?1",
        [unit_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    tx.execute(
        "UPDATE units SET cost = ?2, cost_auto = 0 WHERE unit_id = ?1",
        params![unit_id, cost],
    )?;
    record(
        tx,
        COST_SET,
        actor,
        Some(&batch_id),
        Some(unit_id),
        Some(place_id),
        None,
        &json!({ "before": null, "after": cost, "auto": false }),
        now,
    )
}

/// `unit_ids` 칸: 1~500개의 JSON 정수 목록. 아니면 400 `field: "unit_ids"`.
fn unit_ids(v: Option<&Value>) -> Result<Vec<i64>, ApiError> {
    let list = v.and_then(Value::as_array).ok_or_else(|| bad("unit_ids"))?;
    if list.is_empty() || list.len() > UNITS_MAX {
        return Err(bad("unit_ids"));
    }
    list.iter()
        .map(|x| x.as_i64().ok_or_else(|| bad("unit_ids")))
        .collect()
}

/// `POST /pc/api/cost-wait/apply` `{unit_ids, cost, model_id?}` → `{updated, skipped[{unit_id, why}]}`(`skipped`는 받은
/// 차례). 없는 번호가 하나라도 있으면 400이고 아무것도 안 바꿔요. `model_id`는 화면이 본 그 무리의 모델(없으면 `null`)이에요:
/// 그 사이 동료가 모델을 고친 폰은 다른 모델의 입고가라 넣지 않아요(`changed`, 최종 점검 RACE-2). 칸이 없으면 견주지 않아요.
pub async fn apply(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let ids = unit_ids(m.get("unit_ids"))?;
    let cost = input::money(m.get("cost").unwrap_or(&Value::Null), "cost")?;
    let seen_model: Option<Option<i64>> = match m.get("model_id") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(v) => Some(Some(v.as_i64().ok_or_else(|| bad("model_id"))?)),
    };
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            for id in &ids {
                let alive: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM units WHERE unit_id = ?1 AND deleted = 0)",
                    [id],
                    |r| r.get(0),
                )?;
                if !alive {
                    return Err(bad("unit_ids"));
                }
            }
            let mut updated = 0;
            let mut skipped = Vec::new();
            for id in &ids {
                // 같은 번호가 두 번 오면 앞에서 넣은 값을 봐요.
                let (state, now_cost, model): (String, Option<i64>, Option<i64>) = tx.query_row(
                    "SELECT state, cost, model_id FROM units WHERE unit_id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )?;
                // 원가 대기는 '원가 없음 + 반려 아님'이에요(2단계 설계 7장). 코드 글은 1단계 그대로예요.
                if state == "rejected" {
                    skipped.push(json!({ "unit_id": id, "why": "not_stock" }));
                } else if now_cost.is_some() {
                    skipped.push(json!({ "unit_id": id, "why": "has_value" }));
                } else if seen_model.is_some_and(|seen| seen != model) {
                    skipped.push(json!({ "unit_id": id, "why": "changed" }));
                } else {
                    put_cost(tx, &actor, *id, cost, now)?;
                    updated += 1;
                }
            }
            Ok(json!({ "updated": updated, "skipped": skipped }))
        })
        .await?;
    Ok(Out(v))
}

/// 붙여넣기의 읽은 줄 하나(`line`은 원래 줄 차례, 1부터. `number`는 맞춘 번호).
pub struct PasteLine {
    pub line: usize,
    pub number: String,
    pub cost: i64,
}

/// 입고가 칸: 쉼표·빈칸·앞의 `₩`(`￦`)·끝의 `원`을 빼고 숫자여야 해요.
fn paste_cost(cell: &str) -> Result<i64, &'static str> {
    let s: String = cell
        .chars()
        .filter(|c| *c != ',' && !c.is_whitespace())
        .collect();
    let s = s.strip_prefix(['₩', '￦']).unwrap_or(&s);
    let s = s.strip_suffix('원').unwrap_or(s);
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err("입고가가 숫자가 아니에요");
    }
    match s.parse::<i64>() {
        Ok(n) if n <= MONEY_MAX => Ok(n),
        _ => Err("입고가가 너무 커요"),
    }
}

/// 한 줄 읽기(200자 → 두 칸 → 머리줄 → 번호 → 입고가 → 겹침 차례, 처음 걸린 까닭 하나). 머리줄이면
/// `Ok(None)`. `seen`은 앞에서 읽은 줄의 번호예요.
fn paste_line(line: usize, text: &str, seen: &[String]) -> Result<Option<PasteLine>, &'static str> {
    if text.chars().count() > LINE_MAX {
        return Err("줄이 너무 길어요");
    }
    let cells: Vec<&str> = if text.contains('\t') {
        text.split('\t')
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .collect()
    } else {
        text.split_whitespace().collect()
    };
    let [first, second] = cells[..] else {
        return Err("번호와 입고가 두 칸이 아니에요");
    };
    if first == "일련번호" || first == "번호" {
        return Ok(None);
    }
    let number = normalize_query(first);
    if number.is_empty() || number.chars().count() > NUMBER_MAX {
        return Err("번호가 맞지 않아요");
    }
    let cost = paste_cost(second)?;
    if seen.contains(&number) {
        return Err("같은 번호가 또 있어요");
    }
    Ok(Some(PasteLine { line, number, cost }))
}

/// 붙여넣은 글 → (읽은 줄, `bad_lines[{line, why}]`). `\n`으로 나누고 끝의 `\r`을 빼요. 빈 줄은 건너뛰고(줄
/// 번호는 원래 차례), 빈 줄이 아닌 줄이 500을 넘으면 400 `field: "text"`.
pub fn parse_paste(text: &str) -> Result<(Vec<PasteLine>, Vec<Value>), ApiError> {
    let rows: Vec<(usize, &str)> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(i, l)| (i + 1, l))
        .collect();
    if rows.len() > UNITS_MAX {
        return Err(bad("text").msg(format!(
            "한 번에 {UNITS_MAX}줄까지예요(지금 {}줄). 나눠서 넣어 주세요",
            rows.len()
        )));
    }
    let mut lines: Vec<PasteLine> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut bad_lines = Vec::new();
    for (n, l) in rows {
        match paste_line(n, l, &seen) {
            Ok(Some(line)) => {
                seen.push(line.number.clone());
                lines.push(line);
            }
            Ok(None) => {}
            Err(why) => bad_lines.push(json!({ "line": n, "why": why })),
        }
    }
    Ok((lines, bad_lines))
}

/// 맞추기 결과: (`matched`의 (폰, 번호, 붙인 값, 그 모델의 출고가), `has_value`, `not_found`).
struct Matches {
    matched: Vec<(i64, String, i64, Option<i64>)>,
    has_value: Vec<Value>,
    not_found: Vec<String>,
}

/// 읽은 줄마다 그 번호의 시험 아니고 반려 아닌 폰(브랜드 상관없이 모두, `unit_id` 차례)을 찾아요.
fn match_lines(conn: &Connection, lines: &[PasteLine]) -> rusqlite::Result<Matches> {
    let mut out = Matches {
        matched: Vec::new(),
        has_value: Vec::new(),
        not_found: Vec::new(),
    };
    // 출고가는 화면이 [넣기] 전에 너무 다른 입고가를 물을 때 써요(점검 SRVREST-4).
    let mut stmt = conn.prepare(
        "SELECT u.unit_id, u.number, u.cost, n.release_price FROM units u
         LEFT JOIN models m ON m.model_id = u.model_id
         LEFT JOIN model_names n ON n.model_name_id = m.model_name_id
         WHERE u.number = ?1 AND u.state <> 'rejected' AND u.test = 0 AND u.deleted = 0
         ORDER BY u.unit_id",
    )?;
    for line in lines {
        let units: Vec<(i64, String, Option<i64>, Option<i64>)> = stmt
            .query_map([&line.number], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        if units.is_empty() {
            out.not_found.push(line.number.clone());
        }
        for (unit_id, number, cost, price) in units {
            match cost {
                None => out.matched.push((unit_id, number, line.cost, price)),
                Some(cost) => out.has_value.push(json!({
                    "unit_id": unit_id,
                    "number": number,
                    "cost": cost,
                })),
            }
        }
    }
    Ok(out)
}

/// `POST /pc/api/cost-wait/paste` `{text, apply}`: 미리 보기(쓰기 멈춤에도 돼요) 또는 `matched`만 넣기 →
/// `{applied, matched, has_value, not_found, bad_lines}`.
pub async fn paste(g: Result<OfficeRead, ApiError>, State(st): State<St>, body: Body) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let text = m
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("text"))?;
    let apply = input::flag(m.get("apply"), "apply")?;
    let (lines, bad_lines) = parse_paste(text)?;
    if apply {
        write_ok(&st)?;
    }
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let found = if apply {
        st.db
            .write(move |tx| {
                let found = match_lines(tx, &lines)?;
                for (unit_id, _, cost, _) in &found.matched {
                    put_cost(tx, &actor, *unit_id, *cost, now)?;
                }
                Ok(found)
            })
            .await?
    } else {
        st.db.read(move |c| Ok(match_lines(c, &lines)?)).await?
    };
    let matched: Vec<Value> = found
        .matched
        .into_iter()
        .map(|(unit_id, number, cost, price)| {
            json!({ "unit_id": unit_id, "number": number, "cost": cost, "release_price": price })
        })
        .collect();
    Ok(Out(json!({
        "applied": apply,
        "matched": matched,
        "has_value": found.has_value,
        "not_found": found.not_found,
        "bad_lines": bad_lines,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paste_lines() {
        let (lines, bad) = parse_paste("a-1 \t 1,000 원\r\n\r\n일련번호\t입고가\nA1\t5").unwrap();
        assert_eq!(lines.len(), 1);
        assert_eq!(
            (lines[0].line, lines[0].number.as_str(), lines[0].cost),
            (1, "A1", 1000)
        );
        assert_eq!(
            bad,
            vec![json!({"line": 4, "why": "같은 번호가 또 있어요"})]
        );
        assert_eq!(paste_cost("원"), Err("입고가가 숫자가 아니에요"));
        assert_eq!(
            paste_cost("99999999999999999999"),
            Err("입고가가 너무 커요")
        );
        assert_eq!(paste_cost("100000000"), Ok(MONEY_MAX));
        let long = "A".repeat(41);
        assert_eq!(
            paste_line(1, &format!("{long}\t1"), &[]).err(),
            Some("번호가 맞지 않아요")
        );
    }
}
