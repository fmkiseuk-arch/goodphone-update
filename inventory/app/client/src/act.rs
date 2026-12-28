//! [찍어서 처리]: 찍은 번호를 `look`해서 줄로 묶고(약속 1-3), 단추를 누르면 일을 보내기 대기에 넣고 한 번 보내요(약속 2-3).
//! 찍기 초안 `act.json`은 찍다가 앱이 꺼져도 이어요(`local.scan_for = "act"`).

use crate::http::{shown, sort_error, Shown, Sort};
use crate::ids::is_uuid_v4;
use crate::outbox::{item_name, Item, RowKind, State};
use crate::register::UNITS_MAX;
use crate::scan::brand_code;
use crate::session::{kst_date, AppCore, Me};
use crate::text::{clean_text, TEXT_MAX};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// 앱이 보낼 수 있는 일 종류(약속 1-2의 '앱'), 단추 차례대로.
const APP_KINDS: [&str; 11] = [
    "sell",
    "receive",
    "customer_out",
    "customer_back",
    "send",
    "cancel_send",
    "defect_on",
    "defect_off",
    "take_over",
    "receive_other",
    "revive",
];

/// 줄 묶음(약속 1-3), 화면 차례대로. 줄마다 기본 단추 차례.
const GROUPS: [(&str, &[&str]); 11] = [
    ("stock_here", &["sell", "customer_out", "send", "defect_on", "defect_off"]),
    ("incoming_here", &["receive", "sell"]),
    ("outgoing_here", &["cancel_send"]),
    ("customer_out_here", &["sell", "customer_back"]),
    ("pending_here", &["sell"]),
    ("elsewhere", &["take_over"]),
    ("transit_elsewhere", &["receive_other"]),
    ("customer_out_elsewhere", &[]),
    ("out_revivable", &["revive"]),
    ("out_returned", &[]),
    ("unknown", &[]),
];

const PENDING_NOTE: &str = "보내기·고객분출은 개통실 확인 뒤에 할 수 있어요";
const OFFLINE_TITLE: &str = "서버에 못 닿았어요. 판매(개통)만 할 수 있어요";
const NOTE_CLOCK_IN: &str = "출근을 찍었는지 확인해 주세요";
const NOTE_SHARED: &str = "공용 폰이에요. 줄마다 [이름 넣고 처리]를 눌러 주세요";
const STORAGE: &str = "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요";
const ACT_DRAFT: &str = "act.json";

/// 단추 글.
fn button_label(kind: &str) -> &'static str {
    match kind {
        "sell" => "판매(개통)",
        "receive" => "받기",
        "customer_out" => "고객분출",
        "customer_back" => "되돌림",
        "send" => "다른 매장으로 보내기",
        "cancel_send" => "보내기 취소",
        "defect_on" => "불량",
        "defect_off" => "정상",
        "take_over" => "우리 매장으로 옮기기",
        "receive_other" => "우리 매장으로 받기",
        "revive" => "철회 재입고",
        _ => "",
    }
}

/// 사유가 꼭 있는 종류.
fn needs_reason(kind: &str) -> bool {
    matches!(kind, "cancel_send" | "take_over" | "receive_other" | "revive")
}

/// 누르기 전에 한 번 더 조심할 종류(⚠).
fn warns(kind: &str) -> bool {
    matches!(kind, "take_over" | "receive_other" | "revive")
}

fn s<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str).filter(|x| !x.trim().is_empty())
}

/// 모델 글: `pet_name`(없으면 `model_name`) + 색상 + 용량, 빈 것 빼고. 모델이 없으면 `None`.
pub(crate) fn model_text(m: &Value) -> Option<String> {
    if !m.is_object() {
        return None;
    }
    let parts: Vec<&str> =
        [s(m, "pet_name").or(s(m, "model_name")), s(m, "colour"), s(m, "capacity")].into_iter().flatten().map(str::trim).collect();
    (!parts.is_empty()).then(|| parts.join(" "))
}

/// 카톡용 이름 `{model_name} {colour}`(모델이 없으면 `None`).
fn unit_name(u: &Value) -> Option<String> {
    let m = u.get("model").filter(|m| m.is_object())?;
    let name = [s(m, "model_name"), s(m, "colour")].into_iter().flatten().map(str::trim).collect::<Vec<_>>().join(" ");
    (!name.is_empty()).then_some(name)
}

/// `YYYY-MM-DD` → `M/D`.
pub(crate) fn month_day(date: &str) -> Option<String> {
    let mut it = date.split('-');
    let (_, m, d) = (it.next()?, it.next()?.parse::<u32>().ok()?, it.next()?.parse::<u32>().ok()?);
    Some(format!("{m}/{d}"))
}

/// 번호 한 줄 글: `{번호} · {모델} · {통신사} · {덧붙임}`(빈 조각은 빼요).
fn unit_line(u: &Value) -> String {
    let mut parts: Vec<String> = vec![u.get("number").and_then(Value::as_str).unwrap_or("").to_string()];
    parts.push(model_text(u.get("model").unwrap_or(&Value::Null)).unwrap_or_else(|| "모델 모름".into()));
    if let Some(c) = s(u, "carrier").filter(|c| *c != "unknown") {
        parts.push(c.to_string());
    }
    if u.get("defect").and_then(Value::as_bool) == Some(true) {
        parts.push("불량".into());
    }
    let state = u.get("state").and_then(Value::as_str).unwrap_or("");
    if matches!(state, "transit" | "customer_out") {
        if let Some(d) = u.get("days").and_then(Value::as_i64) {
            parts.push(format!("{d}일째"));
        }
    }
    if state == "out" {
        let kind = match u.get("out_kind").and_then(Value::as_str) {
            Some("sale") => Some("판매"),
            Some("return") => Some("반품"),
            Some("lost") => Some("분실"),
            _ => None,
        };
        let date = u.get("out_date").and_then(Value::as_str).and_then(month_day);
        let out = [date, kind.map(str::to_string)].into_iter().flatten().collect::<Vec<_>>().join(" ");
        if !out.is_empty() {
            parts.push(out);
        }
        if u.get("confirmed").and_then(Value::as_bool) == Some(false) {
            parts.push("확인 전".into());
        }
    }
    parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · ")
}

/// 겹치지 않게 모은 이름들(나온 차례).
fn distinct(names: impl Iterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in names {
        if !n.is_empty() && !out.contains(&n) {
            out.push(n);
        }
    }
    out
}

fn place_names(units: &[&Value], field: &str) -> String {
    distinct(units.iter().filter_map(|u| u.get(field).and_then(|p| s(p, "name")).map(str::to_string))).join("·")
}

fn title(group: &str, n: usize, units: &[&Value]) -> String {
    let paren = |field: &str, before: &str, after: &str| {
        let names = place_names(units, field);
        if names.is_empty() {
            String::new()
        } else {
            format!("({before}{names}{after})")
        }
    };
    match group {
        "stock_here" => format!("우리 매장 재고 {n}대"),
        "incoming_here" => format!("우리 매장으로 오는 중 {n}대{}", paren("place", "", "에서")),
        "outgoing_here" => format!("우리 매장에서 보낸 박스 {n}대{}", paren("to_place", "→", "")),
        "customer_out_here" => format!("고객분출 {n}대"),
        "pending_here" => format!("확인 대기 {n}대"),
        "elsewhere" => format!("다른 매장 재고·확인 대기 {n}대{}", paren("place", "", "")),
        "transit_elsewhere" => format!("다른 곳으로 가는 박스 {n}대{}", paren("to_place", "→", "")),
        "customer_out_elsewhere" => format!("다른 매장 고객분출 {n}대{}", paren("place", "", "")),
        "out_revivable" => format!("이미 나간 폰 {n}대"),
        "out_returned" => format!("반품으로 나간 폰 {n}대"),
        _ => format!("등록 안 됨 {n}대"),
    }
}

/// 단추가 보내는 번호. `model`은 확인 글의 모델 요약에만 써요(화면 U4).
fn button_unit(u: &Value) -> Value {
    json!({"brand": u.get("brand"), "number": u.get("number"), "name": unit_name(u), "model": model_text(u.get("model").unwrap_or(&Value::Null))})
}

fn can_do(u: &Value, kind: &str) -> bool {
    u.get("can").and_then(Value::as_array).map(|a| a.iter().any(|k| k.as_str() == Some(kind))).unwrap_or(false)
}

fn place_id_of(u: &Value) -> Option<i64> {
    u.get("place").and_then(|p| p.get("place_id")).and_then(Value::as_i64)
}

/// 폰들을 위치마다 나눠요(나온 차례).
fn by_place<'a>(units: &[&'a Value]) -> Vec<Vec<&'a Value>> {
    let mut out: Vec<Vec<&'a Value>> = Vec::new();
    for u in units.iter().copied() {
        match out.iter_mut().find(|same| place_id_of(same[0]) == place_id_of(u)) {
            Some(same) => same.push(u),
            None => out.push(vec![u]),
        }
    }
    out
}

/// `look`의 답을 줄로 묶어요(빈 묶음은 줄이 없어요). 모르는 `group`은 `unknown`으로 봐요.
/// 개통실이 위치를 고르지 않았으면(`place` 없음) 여러 매장의 재고가 `stock_here` 하나로 와요. 보내기는 한 위치의 폰만 되니까
/// (섞이면 서버가 모두 거절해요) 위치마다 한 줄로 나눠요.
pub fn group_rows(look: &Value) -> Vec<Value> {
    let all: Vec<&Value> = look.get("units").and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    let group_of = |u: &Value| -> &'static str {
        let g = u.get("group").and_then(Value::as_str).unwrap_or("");
        GROUPS.iter().find(|(name, _)| *name == g).map(|(name, _)| *name).unwrap_or("unknown")
    };
    let no_place = look.get("place").map(Value::is_null).unwrap_or(true);
    let mut parts = Vec::new();
    for (group, base) in GROUPS {
        let units: Vec<&Value> = all.iter().copied().filter(|u| group_of(u) == group).collect();
        let places = by_place(&units);
        if group == "stock_here" && no_place && places.len() > 1 {
            parts.extend(places.into_iter().map(|p| (group, base, p, true)));
        } else if !units.is_empty() {
            parts.push((group, base, units, false));
        }
    }
    let mut rows = Vec::new();
    for (group, base, units, split) in parts {
        let n = units.len();
        let extras = APP_KINDS.iter().copied().filter(|k| !base.contains(k));
        let buttons: Vec<Value> = base
            .iter()
            .copied()
            .chain(extras)
            .filter_map(|kind| {
                let with: Vec<Value> = units.iter().filter(|u| can_do(u, kind)).map(|u| button_unit(u)).collect();
                if with.is_empty() {
                    return None;
                }
                let label =
                    if with.len() < n { format!("{} {}대", button_label(kind), with.len()) } else { button_label(kind).to_string() };
                Some(json!({"kind": kind, "label": label, "reason": needs_reason(kind), "warn": warns(kind), "units": with}))
            })
            .collect();
        let note = match group {
            "pending_here" => Some(PENDING_NOTE.to_string()),
            "customer_out_elsewhere" | "out_returned" | "unknown" => {
                let msgs = distinct(units.iter().filter_map(|u| s(u, "message").map(str::to_string)));
                (!msgs.is_empty()).then(|| msgs.join(" · "))
            }
            _ => None,
        };
        let shown_units: Vec<Value> = units
            .iter()
            .map(|u| {
                let model = model_text(u.get("model").unwrap_or(&Value::Null));
                json!({"brand": u.get("brand"), "number": u.get("number"), "line": unit_line(u), "name": unit_name(u), "model": model})
            })
            .collect();
        let mut row = json!({
            "group": group,
            "title": if split { format!("{} 재고 {n}대", place_names(&units, "place")) } else { title(group, n, &units) },
            "count": n,
            "units": shown_units,
            "buttons": buttons,
            "note": note,
        });
        if group == "stock_here" {
            // 폰들의 지금 위치(하나일 때만): 화면이 [다른 매장으로 보내기]의 받을 곳에서 빼요.
            row["place"] = json!(if by_place(&units).len() == 1 { place_id_of(units[0]) } else { None });
        }
        rows.push(row);
    }
    rows
}

/// 서버에 못 닿을 때: 줄 하나, 찍은 번호 모두의 [판매(개통)]만.
pub fn offline_rows(units: &[Value]) -> Vec<Value> {
    let bare: Vec<Value> = units.iter().map(|u| json!({"brand": u.get("brand"), "number": u.get("number"), "name": Value::Null})).collect();
    let shown_units: Vec<Value> = units
        .iter()
        .map(|u| json!({"brand": u.get("brand"), "number": u.get("number"), "line": u.get("number").and_then(Value::as_str).unwrap_or(""), "name": Value::Null}))
        .collect();
    vec![json!({
        "group": "offline",
        "title": OFFLINE_TITLE,
        "count": units.len(),
        "units": shown_units,
        "buttons": [{"kind": "sell", "label": button_label("sell"), "reason": false, "warn": false, "units": bare}],
        "note": Value::Null,
    })]
}

/// 찍기 결과의 `phones[]` → `[{brand, number}]`(브랜드 바꾸기, 번호는 앞뒤 빈칸 빼고 대문자, 같은 것 한 번).
pub fn units_from_scan(scan: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for p in scan.get("phones").and_then(Value::as_array).into_iter().flatten() {
        let Some(brand) = p.get("brand").and_then(Value::as_str).and_then(brand_code) else { continue };
        let number = p.get("number").and_then(Value::as_str).unwrap_or("").trim().to_uppercase();
        if number.is_empty() {
            continue;
        }
        let u = json!({"brand": brand, "number": number});
        if !out.contains(&u) {
            out.push(u);
        }
    }
    out
}

/// 일 하나에 들어가는 폰. `name`은 카톡에만 써요.
#[derive(Deserialize, Clone, Debug)]
pub struct ActUnit {
    pub brand: String,
    pub number: String,
    #[serde(default)]
    pub name: Option<String>,
}

/// 화면이 보내는 일.
#[derive(Deserialize, Clone, Debug)]
pub struct ActRequest {
    pub action_id: String,
    pub kind: String,
    pub units: Vec<ActUnit>,
    #[serde(default)]
    pub to_place_id: Option<i64>,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub place_id: Option<i64>,
    #[serde(default)]
    pub place_reason: Option<String>,
}

/// [찍어서 처리]의 찍기 초안(`act.json`).
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct ActDraft {
    pub units: Vec<Value>,
    pub place_id: Option<i64>,
    pub place_reason: Option<String>,
    /// [찍어서 받기]로 연 받을 이동(화면 U4): `{move_id, title, units: [{brand, number, line}], acts: [action_id]}`.
    /// 받기(`receive`·`receive_other`)를 처리하면 그 일 번호를 `acts`에 더해요. 화면에 줄 때
    /// `act_draft_view`가 `done`·`wait`(`[{brand, number}]`)을 채워요. 옛 파일은 없음.
    pub expect: Option<Value>,
}

/// 같은 폰(브랜드 같고 번호는 앞뒤 빈칸 빼고 대문자로 같음).
fn same_unit(a: &Value, b: &Value) -> bool {
    let num = |v: &Value| v.get("number").and_then(Value::as_str).map(|n| n.trim().to_uppercase());
    a.get("brand") == b.get("brand") && num(a).is_some() && num(a) == num(b)
}

fn strip(units: &[Value]) -> Vec<Value> {
    units.iter().map(|u| json!({"brand": u.get("brand"), "number": u.get("number")})).collect()
}

impl AppCore {
    /// 이 일 번호(없으면 기기)의 열쇠로 들어온 사람의 `me`.
    pub(crate) fn me_for(&self, action_id: Option<&str>) -> (Option<Me>, bool) {
        let keys = self.store().keys();
        let local = self.store().local();
        let (v, batch) = match action_id {
            Some(id) if keys.batch.contains_key(id) => (local.batch_me.get(id).cloned(), true),
            _ if keys.device.is_some() => (local.me.clone(), false),
            _ => (None, false),
        };
        (v.and_then(|v| serde_json::from_value(v).ok()), batch)
    }

    /// 찍은 번호를 `look`해서 줄로 묶어요. 서버에 못 닿으면 [판매(개통)]만 있는 줄 하나.
    /// '못 닿음'은 보내기 대기가 '보내는 중'으로 두는 답과 같아요: 연결 실패, 우리 서버가 아닌 답(서버 PC가 꺼져 터널이 주는
    /// HTML 오류 쪽·와이파이 로그인 쪽), 5xx·408·429. 우리 서버의 다른 4xx 오류는 그 글 그대로 보여요.
    pub fn look_view(&self, units: &[Value], place_id: Option<i64>, action_id: Option<&str>) -> Result<Value, Shown> {
        let Some(key) = self.key_for(action_id) else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let (me, _) = self.me_for(action_id);
        let person = me.and_then(|m| m.person);
        let shared = person.is_none();
        let a = self.post("/api/v1/look", Some(&key), &json!({"units": strip(units), "place_id": place_id}), false);
        if !a.ok() && sort_error(&a) == Sort::Sending {
            return Ok(json!({"place": Value::Null, "offline": true, "shared": shared, "note": Value::Null, "rows": offline_rows(units)}));
        }
        if !a.ok() {
            return Err(shown(&a));
        }
        let look = Value::Object(a.json.unwrap_or_default());
        let place = look.get("place").cloned().unwrap_or(Value::Null);
        let note = if shared {
            Some(NOTE_SHARED)
        } else if person.as_ref().map(|p| p.role != "office").unwrap_or(false) && place.is_null() {
            Some(NOTE_CLOCK_IN)
        } else {
            None
        };
        Ok(json!({"place": place, "offline": false, "shared": shared, "note": note, "rows": group_rows(&look)}))
    }

    /// 일을 보내기 대기에 넣고(먼저 폰에 남겨요) 펌프가 쉬고 있으면 한 번 보내 봐요. 같은 일 번호로 같은 일을 다시 부르면 그 줄을 그대로
    /// 돌려주고, 다른 일이면 `action_used`예요(`act_again`).
    pub fn act(&self, req: ActRequest) -> Result<Value, Shown> {
        if !is_uuid_v4(&req.action_id) {
            return Err(Shown::new("bad_request", "일 번호가 잘못됐어요"));
        }
        if !APP_KINDS.contains(&req.kind.as_str()) {
            return Err(Shown::new("bad_kind", "이 폰에는 그 일을 할 수 없어요"));
        }
        let to_place_id = if req.kind == "send" { req.to_place_id } else { None };
        let mut units: Vec<Value> = Vec::new();
        let mut names: BTreeMap<String, String> = BTreeMap::new();
        for u in &req.units {
            let Some(brand) = brand_code(u.brand.trim()) else { continue };
            let number = u.number.trim().to_uppercase();
            if number.is_empty() {
                continue;
            }
            let v = json!({"brand": brand, "number": number});
            if units.contains(&v) {
                continue;
            }
            if let Some(name) = u.name.as_deref().and_then(|n| clean_text(n, TEXT_MAX)) {
                names.insert(number.clone(), name);
            }
            units.push(v);
        }
        if let Some(it) = self.item(&req.action_id) {
            return self.act_again(&it, &req.kind, &units, to_place_id);
        }
        if units.is_empty() {
            return Err(Shown::new("empty", "처리할 폰이 없어요"));
        }
        if units.len() > UNITS_MAX {
            return Err(Shown::new("too_many", "한 번에 500대까지예요"));
        }
        let reason = clean_text(req.reason.as_deref().unwrap_or(""), TEXT_MAX);
        if needs_reason(&req.kind) && reason.is_none() {
            return Err(Shown::new("reason", "사유를 넣어 주세요"));
        }
        if req.kind == "send" && to_place_id.is_none() {
            return Err(Shown::new("to_place", "받을 곳을 골라 주세요"));
        }
        let (me, batch) = self.me_for(Some(&req.action_id));
        let Some(person) = me.as_ref().and_then(|m| m.person.clone()) else {
            return Err(Shown::new("no_person", "이름·비밀번호를 넣어 주세요"));
        };
        let shared = batch || me.as_ref().and_then(|m| m.device["shared"].as_bool()).unwrap_or(false);
        let place_reason = clean_text(req.place_reason.as_deref().unwrap_or(""), TEXT_MAX);
        if person.role != "office" && req.place_id.is_some() && place_reason.is_none() {
            return Err(Shown::new("place_reason", "매장이 다른 사유를 넣어 주세요"));
        }
        let local = self.store().local();
        let today = kst_date(self.server_now_ms());
        let seen_place_id = match &local.work_day {
            Some((day, w)) if *day == today => w.get("place_id").and_then(Value::as_i64),
            _ => None,
        };
        let now = self.now_ms();
        let body = json!({
            "action_id": req.action_id,
            "kind": req.kind,
            "units": units,
            "to_place_id": to_place_id,
            "reason": reason,
            "note": clean_text(req.note.as_deref().unwrap_or(""), TEXT_MAX),
            "place_id": req.place_id,
            "place_reason": if req.place_id.is_some() { place_reason } else { None },
            "done_at": now,
            "clock_offset_ms": local.clock_offset_ms.unwrap_or(0),
            "seen_place_id": seen_place_id,
            "receipt": null,
        });
        let item = Item {
            batch_id: req.action_id.clone(),
            kind: RowKind::Action,
            body,
            by: Some((person.name.clone(), person.gen.clone())),
            shared,
            state: State::Sending,
            created_at: now,
            names,
            ..Item::default()
        };
        let mut first = None;
        self.store()
            .update_if::<Item>(&item_name(&req.action_id), |cur| {
                first = cur;
                first.is_none().then(|| item.clone())
            })
            .map_err(|_| Shown::new("storage", STORAGE))?;
        if let Some(it) = first {
            // 위에서 본 뒤에 같은 번호의 줄이 먼저 남았어요(두 줄을 거의 같이 눌렀어요).
            return self.act_again(&it, &req.kind, &units, to_place_id);
        }
        // 처리한 번호는 찍기 초안에서 빼요(화면 U4): 판 폰이 '⚠ 철회 재입고'로, 보낸 폰이 '우리 매장 재고'로 다시 뜨지 않게.
        // 받을 이동을 맞춰 보는 중이면 이 받기의 일 번호를 그 이동의 `acts`에 남겨요. 받음·보내기 대기는
        // `act_draft_view`가 그 일 줄의 상태로 세요(서버가 막은 받기를 받음으로 세지 않게).
        // 일은 이미 폰에 남았으니 초안을 못 고쳐도 일은 그대로예요(화면도 같은 번호를 빼요).
        let mut d = self.act_draft();
        let before = d.units.len();
        d.units.retain(|x| !units.iter().any(|u| same_unit(u, x)));
        let mut changed = d.units.len() != before;
        if matches!(req.kind.as_str(), "receive" | "receive_other") {
            if let Some(exp) = d.expect.as_mut().filter(|e| e.is_object()) {
                let wanted: Vec<Value> = exp.get("units").and_then(Value::as_array).cloned().unwrap_or_default();
                let mut acts = acts_of(exp);
                if units.iter().any(|u| wanted.iter().any(|w| same_unit(w, u))) && !acts.contains(&req.action_id) {
                    acts.push(req.action_id.clone());
                    exp["acts"] = json!(acts);
                    changed = true;
                }
            }
        }
        if changed {
            let _ = self.act_set(&d);
        }
        // 저장한 뒤에만 잠금을 봐요: 펌프가 사진을 올리느라 잠금을 오래 잡고 있어도 [처리]는 바로 폰에 남아요(설계 5-1).
        // 잠금을 못 잡으면 그 줄은 펌프가 보내요(같은 줄을 둘이 함께 보내지 않게).
        if let Some(_g) = self.try_pump_lock() {
            if !self.is_behind(&item) {
                self.send_one(&req.action_id);
            }
        } else {
            self.set_pump_left(true);
        }
        Ok(self.act_out(&self.item(&req.action_id).unwrap_or(item)))
    }

    fn act_out(&self, it: &Item) -> Value {
        json!({"row": self.row_view(it), "answer": it.answer.clone()})
    }

    /// 그 일 번호로 이미 남은 줄: 같은 일(종류 · 번호 · 받을 곳)을 다시 부른 것이면 그 줄을 그대로 돌려주고, 다른 일이면 막아요. 공용 폰은
    /// 이름을 한 번 넣은 줄들이 번호 하나를 같이 써서, 앞 일의 줄을 돌려주면 하지 않은 일이 '했어요'로 보여요.
    fn act_again(&self, it: &Item, kind: &str, units: &[Value], to_place_id: Option<i64>) -> Result<Value, Shown> {
        let same = it.body["kind"] == kind && it.body["units"] == json!(units) && it.body["to_place_id"] == json!(to_place_id);
        if !same {
            return Err(Shown::new("action_used", "이름을 다시 넣고 처리해 주세요"));
        }
        Ok(self.act_out(it))
    }

    /// 찍기 초안(없거나 깨졌으면 빈 초안). 화면에는 `act_draft_view`를 줘요.
    pub fn act_draft(&self) -> ActDraft {
        self.store().read::<ActDraft>(ACT_DRAFT).ok().flatten().unwrap_or_default()
    }

    pub fn act_set(&self, d: &ActDraft) -> Result<(), Shown> {
        // 화면이 가진 초안에는 방금 처리한 받기의 일 번호가 없을 수 있어요: 같은 이동이면 폰에 남은 `acts`를 이어 받아요.
        let mut d = d.clone();
        let cur = self.act_draft();
        if let (Some(new), Some(old)) = (d.expect.as_mut().filter(|e| e.is_object()), cur.expect.as_ref()) {
            if new.get("move_id").is_some() && new.get("move_id") == old.get("move_id") {
                let mut acts = acts_of(new);
                for a in acts_of(old) {
                    if !acts.contains(&a) {
                        acts.push(a);
                    }
                }
                new["acts"] = json!(acts);
            }
        }
        self.store().write(ACT_DRAFT, &d).map_err(|_| Shown::new("storage", STORAGE))
    }

    /// 화면에 주는 찍기 초안: 받을 이동을 맞춰 보는 중이면 `expect.done`(서버가 받은 그 이동 번호)과
    /// `expect.wait`(보내는 중·고칠 것인 받기의 그 이동 번호)를 그 일 줄들의 지금 상태로 채워요(이동 번호 차례).
    /// 버린 일, 넘김, 빼고 다시 보내며 뺀 번호는 어디에도 없어 다시 남음이에요.
    pub fn act_draft_view(&self) -> ActDraft {
        let mut d = self.act_draft();
        if let Some(exp) = d.expect.as_mut().filter(|e| e.is_object()) {
            let wanted: Vec<Value> = exp.get("units").and_then(Value::as_array).cloned().unwrap_or_default();
            let (mut got, mut wait): (Vec<Value>, Vec<Value>) = (Vec::new(), Vec::new());
            for id in acts_of(exp) {
                let Some(it) = self.item(&id) else { continue };
                let target = match it.state {
                    State::Received => &mut got,
                    State::Sending | State::NeedsFix => &mut wait,
                    State::Passed => continue,
                };
                target.extend(it.body.get("units").and_then(Value::as_array).cloned().unwrap_or_default());
            }
            let pick = |list: &[Value]| -> Value {
                wanted
                    .iter()
                    .filter(|w| list.iter().any(|u| same_unit(w, u)))
                    .map(|w| json!({"brand": w.get("brand").cloned().unwrap_or(Value::Null), "number": w.get("number").cloned().unwrap_or(Value::Null)}))
                    .collect()
            };
            let done = pick(&got);
            let waiting: Vec<Value> = wait.into_iter().filter(|u| !got.iter().any(|g| same_unit(g, u))).collect();
            exp["done"] = done;
            exp["wait"] = pick(&waiting);
        }
        d
    }

    /// 카메라를 열기 전에 적어요: 앱이 꺼졌다 켜지면 남은 찍기 결과를 이 초안에 붙여요.
    pub fn act_begin_scan(&self) -> Result<(), Shown> {
        self.store().update_local(|l| l.scan_for = Some("act".into())).map(|_| ()).map_err(|_| Shown::new("storage", STORAGE))
    }

    /// 찍기 결과를 초안에 붙여요(같은 번호는 한 번). 합이 500을 넘으면 초안은 그대로예요. 어느 쪽이든 표시를 지워요.
    /// 돌려주는 초안은 화면용(`act_draft_view`)이에요.
    pub fn act_attach(&self, scan: Value) -> Result<ActDraft, Shown> {
        let mut d = self.act_draft();
        for u in units_from_scan(&scan) {
            if !d.units.contains(&u) {
                d.units.push(u);
            }
        }
        let out = if d.units.len() > UNITS_MAX {
            Err(Shown::new("too_many", "한 번에 500대까지예요"))
        } else {
            self.act_set(&d).map(|_| self.act_draft_view())
        };
        let _ = self.store().update_local(|l| l.scan_for = None);
        out
    }
}

/// 받을 이동(`expect`)에 남긴 받기의 일 번호들.
fn acts_of(exp: &Value) -> Vec<String> {
    exp.get("acts").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}
