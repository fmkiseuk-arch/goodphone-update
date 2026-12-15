//! 재고조사(설계 8장, 약속 2-7·5-4): 조사 초안(찍은 번호 모음) · [끝내기] · 결과 글.
//! 조사는 결과를 그 자리에서 봐야 해서 보내기 대기에 넣지 않아요. 못 보내면 초안을 그대로 두고 다시 [끝내기]해요.

use crate::act::{model_text, month_day, units_from_scan};
use crate::http::{shown, Shown};
use crate::ids::uuid_v4;
use crate::session::{kst_md_hm, AppCore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const DRAFT: &str = "stocktake.json";
const LAST: &str = "stocktake-last.json";
/// 한 조사에 찍을 수 있는 수.
const UNITS_MAX: usize = 2000;
const STORAGE: &str = "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요";
const EMPTY: &str = "찍은 폰이 없어요";

/// 폰에 남는 조사 초안. 앱이 꺼져도 이어 찍어요.
#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct StocktakeDraft {
    pub stocktake_id: String,
    pub place_id: i64,
    pub supplier_id: Option<i64>,
    /// 조사를 만든 때(서버 시각). 그 뒤에 바뀐 폰은 결과에 표시돼요.
    pub started_at: i64,
    pub units: Vec<Value>,
}

fn storage<E>(_: E) -> Shown {
    Shown::new("storage", STORAGE)
}

fn s<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str).filter(|x| !x.trim().is_empty())
}

fn n(v: &Value, k: &str) -> i64 {
    v.get("counts").and_then(|c| c.get(k)).and_then(Value::as_i64).unwrap_or(0)
}

fn list<'a>(v: &'a Value, k: &str) -> Vec<&'a Value> {
    v.get(k).and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default()
}

fn place_name(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|p| s(p, "name")).map(str::to_string)
}

fn model_of(u: &Value) -> String {
    model_text(u.get("model").unwrap_or(&Value::Null)).unwrap_or_else(|| "모델 모름".into())
}

fn seen_text(u: &Value) -> &'static str {
    if u.get("seen").and_then(Value::as_bool) == Some(true) {
        "찍힘"
    } else {
        "안 찍힘"
    }
}

fn join(parts: Vec<String>) -> String {
    parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · ")
}

fn number(u: &Value) -> String {
    u.get("number").and_then(Value::as_str).unwrap_or("").to_string()
}

/// 남는 것의 '지금 기록': `다산 재고` · `본점→다산 이동중` · `나감 12/3 판매` · `등록 안 됨`.
fn now_text(u: &Value) -> String {
    let place = place_name(u, "place").unwrap_or_default();
    let mut parts = vec![match u.get("state").and_then(Value::as_str).unwrap_or("") {
        "stock" => format!("{place} 재고"),
        "pending" => format!("{place} 확인 대기"),
        "customer_out" => format!("{place} 고객분출"),
        "transit" => format!("{place}→{} 이동중", place_name(u, "to_place").unwrap_or_default()),
        "out" => {
            let kind = match u.get("out_kind").and_then(Value::as_str) {
                Some("sale") => "판매",
                Some("return") => "반품",
                Some("lost") => "분실",
                _ => "",
            };
            let date = u.get("out_date").and_then(Value::as_str).and_then(month_day).unwrap_or_default();
            ["나감".to_string(), date, kind.to_string()].into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ")
        }
        _ => "등록 안 됨".into(),
    }
    .trim()
    .to_string()];
    if u.get("defect").and_then(Value::as_bool) == Some(true) {
        parts.push("불량".into());
    }
    join(parts)
}

fn group(kind: &str, title: &str, note: Option<&str>, units: &[&Value], line: impl Fn(&Value) -> String) -> Option<Value> {
    if units.is_empty() {
        return None;
    }
    Some(json!({
        "kind": kind,
        "title": format!("{title} {}", units.len()),
        "note": note,
        "lines": units.iter().map(|u| line(u)).collect::<Vec<_>>(),
        "numbers": units.iter().map(|u| json!({"brand": u.get("brand"), "number": u.get("number")})).collect::<Vec<_>>(),
    }))
}

/// 조사 결과 → 화면 글 `{head, counts, pending, changed, groups:[{kind, title, note, lines, numbers}]}`(빈 묶음은 빼요).
/// `kind`는 `missing`·`pending`·`customer_out`·`incoming`·`extra`예요.
pub fn stocktake_lines(r: &Value) -> Value {
    let supplier = place_name(r, "supplier").map(|n| format!("{n}만")).unwrap_or_default();
    let at = r.get("done_at").and_then(Value::as_i64).map(kst_md_hm).unwrap_or_default();
    let head = join(vec![format!("{} 재고조사", place_name(r, "place").unwrap_or_default()).trim().to_string(), supplier, at]);
    let counts = format!("기록 {}대 중 찍힘 {} · 없는 것 {} · 남는 것 {}", n(r, "expected"), n(r, "seen"), n(r, "missing"), n(r, "extra"));
    let (ps, pm) = (n(r, "pending_seen"), n(r, "pending_missing"));
    let pending = (ps + pm > 0).then(|| format!("확인 대기 찍힘 {ps} · 안 찍힘 {pm}"));
    let changed = (n(r, "changed") > 0).then(|| format!("조사 중에 바뀐 폰 {}대(찍기를 시작한 뒤 판매·이동됨)", n(r, "changed")));
    let groups: Vec<Value> = [
        group("missing", "없는 것", None, &list(r, "missing"), |u| {
            let state = if u.get("defect").and_then(Value::as_bool) == Some(true) { "불량" } else { "재고" };
            let date = u.get("in_date").and_then(Value::as_str).and_then(month_day).map(|d| format!("입고 {d}")).unwrap_or_default();
            let changed = if u.get("changed").and_then(Value::as_bool) == Some(true) { "조사 중에 바뀜" } else { "" };
            join(vec![number(u), model_of(u), state.into(), date, changed.into()])
        }),
        group("pending", "확인 대기", None, &list(r, "pending"), |u| join(vec![number(u), model_of(u), seen_text(u).into()])),
        group("customer_out", "고객분출", Some("고객분출은 매장에 없어도 돼요"), &list(r, "customer_out"), |u| {
            let days = u.get("days").and_then(Value::as_i64).map(|d| format!("{d}일째")).unwrap_or_default();
            join(vec![number(u), model_of(u), seen_text(u).into(), days])
        }),
        group("incoming", "오는 중", None, &list(r, "incoming"), |u| {
            let from = place_name(u, "from").map(|p| format!("{p}에서")).unwrap_or_default();
            join(vec![number(u), model_of(u), from, seen_text(u).into()])
        }),
        group("extra", "남는 것", None, &list(r, "extra"), |u| join(vec![number(u), now_text(u)])),
    ]
    .into_iter()
    .flatten()
    .collect();
    json!({"head": head, "counts": counts, "pending": pending, "changed": changed, "groups": groups})
}

impl AppCore {
    pub fn stocktake_get(&self) -> Option<StocktakeDraft> {
        self.store().read::<StocktakeDraft>(DRAFT).ok().flatten()
    }

    /// 새 조사(번호는 앱이 붙여요). 하던 조사가 있으면 `stocktake_exists`.
    pub fn stocktake_new(&self, place_id: i64, supplier_id: Option<i64>) -> Result<StocktakeDraft, Shown> {
        if self.stocktake_get().is_some() {
            return Err(Shown::new("stocktake_exists", "하던 재고조사가 있어요. [끝내기]하거나 버려 주세요"));
        }
        let d = StocktakeDraft { stocktake_id: uuid_v4(), place_id, supplier_id, started_at: self.server_now_ms(), units: Vec::new() };
        self.store().write(DRAFT, &d).map_err(storage)?;
        Ok(d)
    }

    /// 카메라를 열기 전에 적어요: 앱이 꺼졌다 켜지면 남은 찍기 결과를 조사 초안에 붙여요.
    pub fn stocktake_begin_scan(&self) -> Result<(), Shown> {
        self.store().update_local(|l| l.scan_for = Some("stocktake".into())).map(|_| ()).map_err(storage)
    }

    /// 찍기 결과를 조사 초안에 붙여요(같은 번호는 한 번). 합이 2,000을 넘으면 초안은 그대로예요. 어느 쪽이든 표시를 지워요.
    pub fn stocktake_attach(&self, scan: Value) -> Result<StocktakeDraft, Shown> {
        let out = match self.stocktake_get() {
            None => Err(Shown::new("no_stocktake", "하던 재고조사가 없어요. 다시 시작해 주세요")),
            Some(mut d) => {
                for u in units_from_scan(&scan) {
                    if !d.units.contains(&u) {
                        d.units.push(u);
                    }
                }
                if d.units.len() > UNITS_MAX {
                    Err(Shown::new("too_many", "한 번에 2,000대까지예요"))
                } else {
                    self.store().write(DRAFT, &d).map(|_| d).map_err(storage)
                }
            }
        };
        let _ = self.store().update_local(|l| l.scan_for = None);
        out
    }

    /// [끝내기]: 조사 열쇠(공용 폰) 또는 기기 열쇠로 보내요. 200이면 결과를 남기고 초안을 지워요.
    pub fn stocktake_finish(&self) -> Result<Value, Shown> {
        let Some(d) = self.stocktake_get().filter(|d| !d.units.is_empty()) else { return Err(Shown::new("empty", EMPTY)) };
        let Some(key) = self.key_for(Some(&d.stocktake_id)) else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let body = json!({
            "stocktake_id": d.stocktake_id,
            "place_id": d.place_id,
            "supplier_id": d.supplier_id,
            "started_at": d.started_at,
            "units": d.units,
        });
        let a = self.post("/api/v1/stocktakes", Some(&key), &body, false);
        if !a.ok() {
            return Err(shown(&a));
        }
        let v = Value::Object(a.json.unwrap_or_default());
        self.store().write(LAST, &v).map_err(storage)?;
        self.store().remove(DRAFT).map_err(storage)?;
        Ok(v)
    }

    /// [버리기]: 조사 초안을 지워요.
    pub fn stocktake_drop(&self) -> Result<(), Shown> {
        self.store().remove(DRAFT).map_err(storage)
    }

    /// 마지막으로 끝낸 조사의 답.
    pub fn stocktake_last(&self) -> Option<Value> {
        self.store().read::<Value>(LAST).ok().flatten()
    }
}
