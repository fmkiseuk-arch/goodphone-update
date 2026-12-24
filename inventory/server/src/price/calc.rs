//! 판매 ④ 단가표 계산(설계 5-5·5-6). 화면이 고른 줄·안 든 부가·공통 조건 이름·요금제 월정액만 받아서 서버가 판
//! 하나로 다시 계산해요(화면의 금액 숫자는 받지 않아요). 정답 표 `pc/test/price-calc.json`을 PC 계산 파일과 같이 써요.
//!
//! 합계 = 시세표 칸 + 안 든 부가 추가금 + 추가 조건(대리점·기종·요금제 월정액) + 공통 조건. 시세표 칸이 비었거나
//! `없음`·`문의`면 합계는 비워 둬요(부가·조건은 그대로 보여 줘요). 음수는 손님에게 돌려줄 금액이에요.

use crate::limits::{MONEY_MAX, PRICE_NAME_MAX};
use crate::price::data::{Book, Val, TABS};
use crate::price::store::{Cond, Conf};
use serde_json::{json, Map, Value};
use std::collections::HashSet;

/// 안 든 부가·공통 조건 이름 수 한도.
pub const PICK_MAX: usize = 30;

const CARS: [&str; 3] = ["SK", "KT", "LG"];
const TYPS: [&str; 3] = ["mnp", "chg", "new"];
const KEYS: [&str; 8] = [
    "table_id", "region", "car", "typ", "row", "unjoined", "conds", "plan_fee",
];

/// 화면이 보내는 고른 값(여덟 칸 모두 있어야 해요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriceReq {
    pub table_id: i64,
    pub region: String,
    pub car: String,
    pub typ: String,
    pub row: u32,
    pub unjoined: Vec<String>,
    pub conds: Vec<String>,
    pub plan_fee: i64,
}

fn names(v: &Value) -> Option<Vec<String>> {
    let a = v.as_array()?;
    if a.len() > PICK_MAX {
        return None;
    }
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(a.len());
    for x in a {
        let s = x.as_str()?;
        if s.is_empty() || s.chars().count() > PRICE_NAME_MAX || s.chars().any(char::is_control) {
            return None;
        }
        if !seen.insert(s) {
            return None;
        }
        out.push(s.to_string());
    }
    Some(out)
}

impl PriceReq {
    /// 모양이 틀리면 `None`(모르는 칸 · 빠진 칸 포함).
    pub fn read(v: &Value) -> Option<PriceReq> {
        let o = v.as_object()?;
        if o.len() != KEYS.len() || !KEYS.iter().all(|k| o.contains_key(*k)) {
            return None;
        }
        let pick = |k: &str, from: &[&str]| -> Option<String> {
            let s = o[k].as_str()?;
            from.contains(&s).then(|| s.to_string())
        };
        let regions: Vec<&str> = TABS.iter().map(|(r, _)| *r).collect();
        let table_id = o["table_id"].as_i64().filter(|n| *n >= 1)?;
        let row = o["row"]
            .as_i64()
            .filter(|n| *n >= 1)
            .and_then(|n| u32::try_from(n).ok())?;
        let plan_fee = o["plan_fee"]
            .as_i64()
            .filter(|n| (0..MONEY_MAX).contains(n))?;
        Some(PriceReq {
            table_id,
            region: pick("region", &regions)?,
            car: pick("car", &CARS)?,
            typ: pick("typ", &TYPS)?,
            row,
            unjoined: names(&o["unjoined"])?,
            conds: names(&o["conds"])?,
            plan_fee,
        })
    }
}

/// `30000` → `+3만`, `-5000` → `-0.5만`.
fn man(add: i64) -> String {
    let sign = if add < 0 { "-" } else { "+" };
    let a = add.unsigned_abs();
    let whole = a / 10_000;
    let rest = a % 10_000;
    if rest == 0 {
        return format!("{sign}{whole}만");
    }
    let frac = format!("{rest:04}");
    format!("{sign}{whole}.{}만", frac.trim_end_matches('0'))
}

/// `77000` → `77,000`.
fn comma(n: i64) -> String {
    let s = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(ch);
    }
    if n < 0 {
        format!("-{out}")
    } else {
        out
    }
}

/// 이름이 같은 공통 조건 중 이 통신사·대리점·유형에 맞는 것, 더 좁게 정한 줄(대리점 > 통신사)이 먼저예요.
fn cond_for<'a>(
    conf: &'a Conf,
    name: &str,
    car: &str,
    agency: &str,
    typ: &str,
) -> Option<&'a Cond> {
    conf.conds
        .iter()
        .filter(|c| {
            c.name == name
                && (c.car.is_empty() || c.car == car)
                && (c.agency.is_empty() || c.agency == agency)
                && (c.typ == "all" || c.typ == typ)
        })
        .max_by_key(|c| (!c.agency.is_empty(), !c.car.is_empty()))
}

/// 판 하나로 계산해요. 판에 없는 지역·줄, 그 통신사 이름이 없는 줄, 그 통신사에 없는 부가는 `Err`예요.
pub fn quote(
    book: &Book,
    table_at: i64,
    conf: &Conf,
    req: &PriceReq,
    agency: &str,
) -> Result<Value, &'static str> {
    let region = book.regions.get(&req.region).ok_or("region")?;
    let (block, prow) = region.find_row(req.row).ok_or("row")?;
    let name = prow.names.get(&req.car).ok_or("car")?;
    let (base, why) = match prow.cells.get(&req.car).and_then(|c| c.get(&req.typ)) {
        Some(Val::Won(w)) => (Some(*w), Value::Null),
        Some(Val::Out) => (None, json!("없음")),
        Some(Val::Ask) => (None, json!("문의")),
        None => (None, json!("가격 없음")),
    };
    let mut sum: i64 = 0;
    let mut unjoined = Vec::with_capacity(req.unjoined.len());
    for u in &req.unjoined {
        let a = region
            .addons
            .iter()
            .find(|a| a.car == req.car && &a.name == u)
            .ok_or("unjoined")?;
        sum += a.add.unwrap_or(0);
        unjoined.push(json!({"name": a.name, "add": a.add}));
    }
    let mut extra = Vec::new();
    for x in &conf.extra {
        if x.car == req.car
            && x.agency == agency
            && &x.name == name
            && x.fee == req.plan_fee
            && (x.typ == "all" || x.typ == req.typ)
        {
            sum += x.add;
            extra.push(json!({
                "text": format!("{} 요금제 {}", comma(x.fee), man(x.add)),
                "add": x.add,
                "memo": x.memo,
            }));
        }
    }
    let mut conds = Vec::with_capacity(req.conds.len());
    for c in &req.conds {
        match cond_for(conf, c, &req.car, agency, &req.typ) {
            Some(hit) => {
                sum += hit.add;
                conds.push(json!({"name": c, "add": hit.add, "memo": hit.memo}));
            }
            None => conds.push(json!({"name": c, "add": null, "memo": "설정에 없는 조건"})),
        }
    }
    let mut out = Map::new();
    out.insert("table_id".into(), json!(req.table_id));
    out.insert("table_at".into(), json!(table_at));
    out.insert("region".into(), json!(req.region));
    out.insert("car".into(), json!(req.car));
    out.insert("typ".into(), json!(req.typ));
    out.insert("row".into(), json!(req.row));
    out.insert("name".into(), json!(name));
    out.insert("cond".into(), json!(block.cond.get(&req.car)));
    out.insert("base".into(), json!(base));
    out.insert("why".into(), why);
    out.insert("unjoined".into(), Value::Array(unjoined));
    out.insert("extra".into(), Value::Array(extra));
    out.insert("conds".into(), Value::Array(conds));
    out.insert("plan_fee".into(), json!(req.plan_fee));
    out.insert("total".into(), json!(base.map(|b| b + sum)));
    Ok(Value::Object(out))
}
