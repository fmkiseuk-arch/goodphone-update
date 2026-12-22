//! 재고조사(설계 8장, 약속 2-7·5-4): 조사 초안(찍은 번호 모음) · [끝내기] · 결과 글.
//! 조사는 결과를 그 자리에서 봐야 해서 보내기 대기에 넣지 않아요. 못 보내면 초안을 그대로 두고 다시 [끝내기]해요.
//! 끝낸 뒤 없는 것을 나중에 찾으면(화면 U4) 찍어서 '찾음'을 남기고 [찾은 것 알리기]로 서버에 알려요(약속 2-8).

use crate::act::{model_text, month_day, units_from_scan};
use crate::http::{shown, Shown};
use crate::ids::uuid_v4;
use crate::scan::{brand_code, read_code};
use crate::session::{kst_md_hm, AppCore};
use crate::text::{clean_text, TEXT_MAX};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const DRAFT: &str = "stocktake.json";
const LAST: &str = "stocktake-last.json";
/// 마지막 조사에서 나중에 찾은 번호.
const REFOUND: &str = "stocktake-refound.json";
/// 한 조사에 찍을 수 있는 수.
const UNITS_MAX: usize = 2000;
const STORAGE: &str = "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요";
const EMPTY: &str = "찍은 폰이 없어요";
const NO_PERSON: &str = "이름·비밀번호를 넣어 주세요";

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
    /// 이 앱이 만든 초안이면 참: 손으로 넣은 번호에 `manual` 표시가 붙어서, 표시가 없는 번호는 찍은 번호예요.
    /// 예전 앱이 폰에 남긴 초안은 거짓이에요(보낼 때 찍은 번호에 `read`를 붙이지 않아요, 점검 MFLOWSTOCK-4).
    pub marks: bool,
    /// 이 조사 번호로 [끝내기]를 보낸 적이 있으면 참: 답을 못 받았어도 서버에는 남았을 수 있어요.
    pub sent: bool,
}

impl StocktakeDraft {
    /// 보낼 것(번호 · 위치 · 거래처)을 바꿀 때 불러요: 보낸 적이 있으면 새 조사 번호를 붙여요. 서버는 같은 번호에 처음 결과를 그대로
    /// 줘서, 그대로 두면 바꾼 것이 말없이 빠져요. 앞 조사가 서버에 남았으면 PC에 따로 보여요.
    fn renew_if_sent(&mut self) {
        if self.sent {
            self.stocktake_id = uuid_v4();
            self.sent = false;
        }
    }
}

/// 마지막 조사(`stocktake_id`)의 없는 것 중 나중에 찾은 번호. `sent`는 서버에 알린 번호예요.
#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Refound {
    pub stocktake_id: String,
    pub numbers: Vec<RefoundUnit>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct RefoundUnit {
    pub brand: String,
    pub number: String,
    pub sent: bool,
    /// 박스를 찍지 않고 손으로 치거나 고친 번호. 알릴 때 `read: "manual"`로 따라가요.
    pub manual: bool,
}

fn no_stocktake() -> Shown {
    Shown::new("no_stocktake", "하던 재고조사가 없어요. 다시 시작해 주세요")
}

fn no_result() -> Shown {
    Shown::new("no_result", "끝낸 재고조사가 없어요")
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

/// 남는 것 묶음의 알림: 찍은 뒤에 팔리거나 옮겨진 폰은 [남는 것 처리]로 되살리지 않게 알려요.
const EXTRA_CHANGED_NOTE: &str = "조사 중에 바뀜이 붙은 폰은 찍은 뒤에 팔리거나 옮겨진 폰이에요. 처리하지 않아도 돼요";

/// 찍기를 시작한 뒤 상태·위치가 바뀐 폰인가요(서버의 `changed`).
fn is_changed(u: &Value) -> bool {
    u.get("changed").and_then(Value::as_bool) == Some(true)
}

/// 줄 끝에 붙이는 바뀜 표시(안 바뀌었으면 빈 글). 맨 위 '조사 중에 바뀐 폰 n대'와 줄이 맞게 모든 묶음에 붙여요.
fn changed_text(u: &Value) -> String {
    let text = if is_changed(u) { "조사 중에 바뀜" } else { "" };
    text.to_string()
}

/// 없는 것 한 줄: `0000009 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1`(불량·조사 중에 바뀜도 붙여요).
fn missing_line(u: &Value) -> String {
    let state = if u.get("defect").and_then(Value::as_bool) == Some(true) { "불량" } else { "재고" };
    let date = u.get("in_date").and_then(Value::as_str).and_then(month_day).map(|d| format!("입고 {d}")).unwrap_or_default();
    join(vec![number(u), model_of(u), state.into(), date, changed_text(u)])
}

/// 찍은 번호(`units_from_scan` 모양)가 서버 줄과 같은 폰인가요(번호는 대문자로 맞춰요).
fn same_unit(u: &Value, brand: &str, number: &str) -> bool {
    u.get("brand").and_then(Value::as_str) == Some(brand)
        && u.get("number").and_then(Value::as_str).map(|n| n.trim().to_uppercase()) == Some(number.trim().to_uppercase())
}

/// 손으로 넣은 번호 표시(`manual: true`)가 붙었나요.
fn is_manual(u: &Value) -> bool {
    u.get("manual").and_then(Value::as_bool) == Some(true)
}

/// 찍기 결과의 번호(`units_from_scan`)에 화면이 붙인 모델 글(`shown_text`, 화면 U4)을 `name`으로 더해요. 이름이 없으면 `name`을 빼요.
/// 이름은 찍은 목록을 모델별로 묶는 데만 써요(서버에는 보내지 않아요).
/// 박스를 찍지 않고 손으로 넣은 번호(`source`가 직접·고침이거나 모르는 값, 입고의 `read`와 같은 규칙)에는 `manual: true`를 더해요.
/// 같은 번호가 한 번이라도 찍혔으면(자동·사진) 찍힌 것이에요.
fn named_units(scan: &Value) -> Vec<Value> {
    let phones: Vec<&Value> = scan.get("phones").and_then(Value::as_array).into_iter().flatten().collect();
    units_from_scan(scan)
        .into_iter()
        .map(|mut u| {
            let (b, n) = (u["brand"].as_str().unwrap_or("").to_string(), u["number"].as_str().unwrap_or("").to_string());
            let same: Vec<&&Value> = phones
                .iter()
                .filter(|p| p.get("brand").and_then(Value::as_str).and_then(brand_code) == Some(b.as_str()))
                .filter(|p| p.get("number").and_then(Value::as_str).map(|x| x.trim().to_uppercase()).as_deref() == Some(n.as_str()))
                .collect();
            let name = same.iter().find_map(|p| p.get("shown_text").and_then(Value::as_str).and_then(|x| clean_text(x, TEXT_MAX)));
            if let Some(name) = name {
                u["name"] = json!(name);
            }
            let scanned = same.iter().any(|p| matches!(p.get("source").and_then(Value::as_str).and_then(read_code), Some("auto" | "photo")));
            if !scanned {
                u["manual"] = json!(true);
            }
            u
        })
        .collect()
}

/// 서버로 보내는 번호 한 줄 `{brand, number}`. 손으로 넣은 번호에만 `read: "manual"`을 더해요(찍힌 번호는 예전 모양 그대로).
fn sent_unit(brand: &Value, number: &Value, manual: bool) -> Value {
    let mut u = json!({"brand": brand, "number": number});
    if manual {
        u["read"] = json!("manual");
    }
    u
}

/// 재고조사 본문의 번호 한 줄: 찍은 번호는 `read: "scan"`, 손으로 넣은 번호는 `read: "manual"`이에요. 서버는 모든 줄에
/// `read`가 있어야 손으로 넣은 수를 믿어요(점검 MFLOWSTOCK-4). 예전 앱의 초안(`marks` 거짓)은 찍은 번호에 붙이지 않아요.
fn stocktake_unit(u: &Value, marks: bool) -> Value {
    let manual = is_manual(u);
    let mut out = sent_unit(&u["brand"], &u["number"], manual);
    if marks && !manual {
        out["read"] = json!("scan");
    }
    out
}

/// 다시 찾기 화면 `{stocktake_id, found:[{brand, number, line, sent}], still:[{brand, number, line}], sent}`(없는 것 순서).
/// `stocktake_id`는 공용 폰이 [찾은 것 알리기] 전에 이름을 받을 때 써요.
/// `sent`는 찾은 것이 있고 모두 알렸을 때만 참이에요.
fn refind_answer(last: &Value, r: &Refound) -> Value {
    let (mut found, mut still) = (Vec::new(), Vec::new());
    for u in list(last, "missing") {
        let (b, n) = (s(u, "brand").unwrap_or(""), s(u, "number").unwrap_or(""));
        match r.numbers.iter().find(|x| x.brand == b && x.number == n) {
            Some(x) => found.push(json!({"brand": b, "number": n, "line": missing_line(u), "sent": x.sent})),
            None => still.push(json!({"brand": b, "number": n, "line": missing_line(u)})),
        }
    }
    let sent = !found.is_empty() && found.iter().all(|f| f["sent"] == true);
    json!({"stocktake_id": last.get("stocktake_id"), "found": found, "still": still, "sent": sent})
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
    let mut counts = format!("기록 {}대 중 찍힘 {} · 없는 것 {} · 남는 것 {}", n(r, "expected"), n(r, "seen"), n(r, "missing"), n(r, "extra"));
    if n(r, "manual") > 0 {
        counts.push_str(&format!(" · 손으로 넣음 {}", n(r, "manual")));
    }
    let (ps, pm) = (n(r, "pending_seen"), n(r, "pending_missing"));
    let pending = (ps + pm > 0).then(|| format!("확인 대기 찍힘 {ps} · 안 찍힘 {pm}"));
    let changed = (n(r, "changed") > 0).then(|| format!("조사 중에 바뀐 폰 {}대(찍기를 시작한 뒤 판매·이동됨)", n(r, "changed")));
    let extra = list(r, "extra");
    let groups: Vec<Value> = [
        group("missing", "없는 것", None, &list(r, "missing"), missing_line),
        group("pending", "확인 대기", None, &list(r, "pending"), |u| join(vec![number(u), model_of(u), seen_text(u).into(), changed_text(u)])),
        group("customer_out", "고객분출", Some("고객분출은 매장에 없어도 돼요"), &list(r, "customer_out"), |u| {
            let days = u.get("days").and_then(Value::as_i64).map(|d| format!("{d}일째")).unwrap_or_default();
            join(vec![number(u), model_of(u), seen_text(u).into(), days, changed_text(u)])
        }),
        group("incoming", "오는 중", None, &list(r, "incoming"), |u| {
            let from = place_name(u, "from").map(|p| format!("{p}에서")).unwrap_or_default();
            join(vec![number(u), model_of(u), from, seen_text(u).into(), changed_text(u)])
        }),
        // 남는 것: 서버가 모델을 줬으면 모델도 보여요. 찍은 뒤에 팔리거나 옮겨진 폰이 있으면 묶음에 알림을 붙여요.
        group("extra", "남는 것", extra.iter().any(|u| is_changed(u)).then_some(EXTRA_CHANGED_NOTE), &extra, |u| {
            let model = model_text(u.get("model").unwrap_or(&Value::Null)).unwrap_or_default();
            join(vec![number(u), model, now_text(u), changed_text(u)])
        }),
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
        let d = StocktakeDraft { stocktake_id: uuid_v4(), place_id, supplier_id, started_at: self.server_now_ms(), units: Vec::new(), marks: true, sent: false };
        self.store().write(DRAFT, &d).map_err(storage)?;
        Ok(d)
    }

    /// 카메라를 열기 전에 적어요: 앱이 꺼졌다 켜지면 남은 찍기 결과를 조사 초안에 붙여요.
    pub fn stocktake_begin_scan(&self) -> Result<(), Shown> {
        self.store().update_local(|l| l.scan_for = Some("stocktake".into())).map(|_| ()).map_err(storage)
    }

    /// 찍기 결과를 조사 초안에 붙여요(같은 번호는 한 번, 모델 이름이 없던 번호는 이름을 채워요).
    /// 손으로 넣었던 번호가 나중에 진짜로 찍히면 손으로 넣음 표시(`manual`)를 지워요.
    /// 합이 2,000을 넘으면 초안은 그대로예요. 어느 쪽이든 표시를 지워요.
    pub fn stocktake_attach(&self, scan: Value) -> Result<StocktakeDraft, Shown> {
        let _g = self.stocktake_lock();
        let out = match self.stocktake_get() {
            None => Err(no_stocktake()),
            Some(mut d) => {
                let mut changed = false;
                for u in named_units(&scan) {
                    match d.units.iter_mut().find(|x| x.get("brand") == u.get("brand") && x.get("number") == u.get("number")) {
                        Some(had) => {
                            if had.get("name").is_none() {
                                if let Some(name) = u.get("name") {
                                    had["name"] = name.clone();
                                }
                            }
                            if !is_manual(&u) {
                                if let Some(o) = had.as_object_mut() {
                                    changed |= o.remove("manual").is_some();
                                }
                            }
                        }
                        None => {
                            changed = true;
                            d.units.push(u);
                        }
                    }
                }
                if changed {
                    d.renew_if_sent();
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

    /// [끝내기]: 조사 열쇠(공용 폰) 또는 기기 열쇠로 보내요. 200이면 결과를 남기고 초안을 지워요(보내는 동안 바뀌어 새 번호가
    /// 붙은 초안은 남겨요). 보냈다는 표시를 폰에 못 남기면 보내지 않아요.
    pub fn stocktake_finish(&self) -> Result<Value, Shown> {
        // 표시를 남긴 바로 그 초안을 보내요: 그 뒤에 붙는 것은 새 조사 번호를 받아요.
        let g = self.stocktake_lock();
        let Some(mut d) = self.stocktake_get().filter(|d| !d.units.is_empty()) else { return Err(Shown::new("empty", EMPTY)) };
        let Some(key) = self.key_for(Some(&d.stocktake_id)) else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let body = json!({
            "stocktake_id": d.stocktake_id,
            "place_id": d.place_id,
            "supplier_id": d.supplier_id,
            "started_at": d.started_at,
            "units": d.units.iter().map(|u| stocktake_unit(u, d.marks)).collect::<Vec<_>>(),
        });
        if !d.sent {
            d.sent = true;
            self.store().write(DRAFT, &d).map_err(storage)?;
        }
        drop(g);
        let a = self.post("/api/v1/stocktakes", Some(&key), &body, false);
        if !a.ok() {
            return Err(shown(&a));
        }
        let v = Value::Object(a.json.unwrap_or_default());
        self.store().write(LAST, &v).map_err(storage)?;
        let _ = self.store().remove(REFOUND);
        self.store().remove_if::<StocktakeDraft>(DRAFT, |x| x.stocktake_id == d.stocktake_id).map_err(storage)?;
        Ok(v)
    }

    /// [빼기]: 찍은 목록에서 번호 하나를 빼요(번호는 대문자로 맞춰요). 없는 번호면 그대로예요.
    pub fn stocktake_remove(&self, brand: &str, number: &str) -> Result<StocktakeDraft, Shown> {
        let _g = self.stocktake_lock();
        let Some(mut d) = self.stocktake_get() else { return Err(no_stocktake()) };
        let before = d.units.len();
        d.units.retain(|u| !same_unit(u, brand, number));
        if d.units.len() != before {
            d.renew_if_sent();
            self.store().write(DRAFT, &d).map_err(storage)?;
        }
        Ok(d)
    }

    /// 위치·거래처를 다시 골라요: 초안의 그 두 칸만 바꿔요. 시작한 때·찍은 번호는 그대로예요. 조사 번호도 그대로인데, [끝내기]를 보낸
    /// 적이 있으면 새로 붙여요(답을 못 받았어도 서버에 남았을 수 있어요). 하던 조사가 없으면 `no_stocktake`.
    pub fn stocktake_set_place(&self, place_id: i64, supplier_id: Option<i64>) -> Result<StocktakeDraft, Shown> {
        let _g = self.stocktake_lock();
        let Some(mut d) = self.stocktake_get() else { return Err(no_stocktake()) };
        if (d.place_id, d.supplier_id) != (place_id, supplier_id) {
            d.place_id = place_id;
            d.supplier_id = supplier_id;
            d.renew_if_sent();
            self.store().write(DRAFT, &d).map_err(storage)?;
        }
        Ok(d)
    }

    /// [버리기]: 조사 초안을 지워요.
    pub fn stocktake_drop(&self) -> Result<(), Shown> {
        self.store().remove(DRAFT).map_err(storage)
    }

    /// 마지막으로 끝낸 조사의 답.
    pub fn stocktake_last(&self) -> Option<Value> {
        self.store().read::<Value>(LAST).ok().flatten()
    }

    /// 마지막 조사의 찾음 표시(다른 조사 것이면 빈 것).
    fn refound(&self, last: &Value) -> Refound {
        let id = last.get("stocktake_id").and_then(Value::as_str).unwrap_or("");
        self.store()
            .read::<Refound>(REFOUND)
            .ok()
            .flatten()
            .filter(|r| r.stocktake_id == id)
            .unwrap_or_else(|| Refound { stocktake_id: id.to_string(), numbers: Vec::new() })
    }

    /// [없는 것 다시 찾기] 카메라를 열기 전에 적어요: 앱이 꺼졌다 켜지면 남은 찍기 결과를 찾음 표시에 붙여요.
    pub fn stocktake_refind_begin(&self) -> Result<(), Shown> {
        self.store().update_local(|l| l.scan_for = Some("refind".into())).map(|_| ()).map_err(storage)
    }

    /// 찍은 번호 중 마지막 조사의 없는 것만 '찾음'으로 남겨요(남는 것·이미 찾은 것은 그대로). 어느 쪽이든 표시를 지워요.
    pub fn stocktake_refind_attach(&self, scan: Value) -> Result<Value, Shown> {
        let out = self.refind_attach(&scan);
        let _ = self.store().update_local(|l| l.scan_for = None);
        out
    }

    fn refind_attach(&self, scan: &Value) -> Result<Value, Shown> {
        let Some(last) = self.stocktake_last() else { return Err(no_result()) };
        let mut r = self.refound(&last);
        let before = r.clone();
        let missing = list(&last, "missing");
        for u in named_units(scan) {
            let (b, n) = (u["brand"].as_str().unwrap_or(""), u["number"].as_str().unwrap_or(""));
            let Some(m) = missing.iter().find(|m| same_unit(m, b, n)) else { continue };
            let (mb, mn) = (s(m, "brand").unwrap_or(""), s(m, "number").unwrap_or(""));
            match r.numbers.iter_mut().find(|x| x.brand == mb && x.number == mn) {
                // 손으로 넣었던 번호를 알리기 전에 진짜로 찍으면 표시를 지워요(알린 뒤에는 서버에 처음 알린 것이 남아요).
                Some(had) => {
                    if had.manual && !had.sent && !is_manual(&u) {
                        had.manual = false;
                    }
                }
                None => r.numbers.push(RefoundUnit { brand: mb.into(), number: mn.into(), sent: false, manual: is_manual(&u) }),
            }
        }
        if r != before {
            self.store().write(REFOUND, &r).map_err(storage)?;
        }
        Ok(refind_answer(&last, &r))
    }

    /// 다시 찾기 화면(앱을 다시 열었을 때).
    pub fn stocktake_refind_view(&self) -> Result<Value, Shown> {
        let Some(last) = self.stocktake_last() else { return Err(no_result()) };
        Ok(refind_answer(&last, &self.refound(&last)))
    }

    /// [찾은 것 알리기]: 찾은 번호를 모두 보내요(서버는 이미 알린 번호를 `already`로 세요). 200이면 보낸 번호에 `sent`.
    /// 사람이 필요하면(공용 폰의 조사 열쇠가 없거나 끝남) `no_person`: 화면이 조사 번호로 이름을 받은 뒤 다시 불러요.
    /// 못 보내면 표시는 그대로예요.
    pub fn stocktake_found_send(&self) -> Result<Value, Shown> {
        let Some(last) = self.stocktake_last() else { return Err(no_result()) };
        let r = self.refound(&last);
        if r.numbers.is_empty() {
            return Err(Shown::new("empty", "찾은 폰이 없어요"));
        }
        let sid = r.stocktake_id.clone();
        let Some(key) = self.key_for(Some(&sid)) else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let (me, batch) = self.me_for(Some(&sid));
        if me.and_then(|m| m.person).is_none() {
            return Err(Shown::new("no_person", NO_PERSON));
        }
        let numbers: Vec<Value> = r.numbers.iter().map(|x| sent_unit(&json!(x.brand), &json!(x.number), x.manual)).collect();
        let a = self.post("/api/v1/stocktakes/found", Some(&key), &json!({"stocktake_id": sid, "numbers": numbers}), false);
        if !a.ok() {
            return Err(match a.code() {
                Some("need_person") => Shown::new("no_person", NO_PERSON),
                Some("unauthorized") if batch => Shown::new("no_person", NO_PERSON),
                _ => shown(&a),
            });
        }
        let mut now = self.refound(&last);
        for x in now.numbers.iter_mut() {
            if r.numbers.iter().any(|p| p.brand == x.brand && p.number == x.number) {
                x.sent = true;
            }
        }
        self.store().write(REFOUND, &now).map_err(storage)?;
        Ok(Value::Object(a.json.unwrap_or_default()))
    }
}
