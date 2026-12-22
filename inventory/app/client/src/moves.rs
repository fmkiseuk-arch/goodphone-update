//! 받을 이동(설계 6장, 약속 1-7·2-4): 우리 매장으로 오는 이동과 폰마다의 결과 글.

use crate::act::model_text;
use crate::extra::pct;
use crate::http::{shown, Shown};
use crate::session::{kst_md_hm, AppCore};
use serde_json::{json, Value};

const MORE_NOTE: &str = "50줄까지만 보여요. 더 자세히 넣어 주세요";
const NO_PLACE: &str = "근무 매장을 몰라서 받을 이동을 못 찾았어요. 출근을 찍었는지 확인해 주세요";

/// 이동 상태 글(약속 1-7).
fn state_text(state: &str) -> &'static str {
    match state {
        "open" => "이동중",
        "partial" => "일부 받음",
        "done" => "다 받음",
        "cancelled" => "취소",
        "done_diff" => "끝남(차이 있음)",
        _ => "",
    }
}

/// 폰 결과 글(약속 1-7).
fn result_text(result: Option<&str>) -> &'static str {
    match result {
        None => "아직",
        Some("received") => "받음",
        Some("received_other") => "수령 변경",
        Some("sold") => "받고 판매",
        Some("cancelled") => "보내기 취소",
        Some("returned") => "반품",
        Some("lost") => "분실",
        Some(_) => "",
    }
}

fn place_name(v: &Value) -> &str {
    v.get("name").and_then(Value::as_str).unwrap_or("")
}

fn join(parts: Vec<String>) -> String {
    parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · ")
}

/// 이동 한 줄: 제목 `{보낸 곳} → {받을 곳} · {count}대 · {days}일째 · {phoneclick}`,
/// 둘째 줄 `{상태 글}{, 남은 left대} · {sent_by} · {M/D HH:mm}`, 폰마다 `{번호} · {모델} · {결과 글}`. 받은 칸은 그대로 둬요.
pub fn move_lines(m: &Value) -> Value {
    let int = |k: &str| m.get(k).and_then(Value::as_i64);
    let count = int("count").unwrap_or(0);
    let title = join(vec![
        format!("{} → {}", place_name(&m["from"]), place_name(&m["to"])),
        format!("{count}대"),
        int("days").map(|d| format!("{d}일째")).unwrap_or_default(),
        m.get("phoneclick").and_then(Value::as_str).unwrap_or("").to_string(),
    ]);
    let mut state = state_text(m.get("state").and_then(Value::as_str).unwrap_or("")).to_string();
    if let Some(left) = int("left").filter(|l| *l != count) {
        state = format!("{state}, 남은 {left}대");
    }
    let sub = join(vec![
        state,
        m.get("sent_by").and_then(Value::as_str).unwrap_or("").to_string(),
        int("sent_at").map(kst_md_hm).unwrap_or_default(),
    ]);
    let units: Vec<Value> = m
        .get("units")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|u| {
            let number = u.get("number").and_then(Value::as_str).unwrap_or("");
            let model = model_text(u.get("model").unwrap_or(&Value::Null)).unwrap_or_else(|| "모델 모름".into());
            let line = join(vec![number.to_string(), model, result_text(u.get("result").and_then(Value::as_str)).to_string()]);
            // open: 아직 안 받은 번호(결과 없음) — [찍어서 받기]가 맞춰 볼 번호예요(화면 U4).
            let open = u.get("result").map_or(true, Value::is_null);
            json!({"brand": u.get("brand"), "number": number, "line": line, "open": open})
        })
        .collect();
    let mut out = m.clone();
    out["title"] = json!(title);
    out["sub"] = json!(sub);
    out["units"] = json!(units);
    out
}

/// 모델 찾기 글: 앞뒤 빈칸을 빼요. 빈칸을 뺀 글자가 2~40자가 아니면 서버를 부르지 않아요.
pub fn stock_query(text: &str) -> Result<String, Shown> {
    let q = text.trim();
    let n = q.chars().filter(|c| !c.is_whitespace()).count();
    if !(2..=40).contains(&n) {
        return Err(Shown::new("bad_query", "두 글자에서 40글자까지 넣어 주세요"));
    }
    Ok(q.to_string())
}

/// 모델 찾기 답의 줄 글: 제목 = 모델, 위치마다 `{이름} {stock}(+{pending})`, `고객분출 n · 이동중 n`(0은 빼요).
pub fn stock_lines(answer: &Value) -> Value {
    let rows: Vec<Value> = answer
        .get("rows")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|r| {
            let title = model_text(r.get("model").unwrap_or(&Value::Null)).unwrap_or_else(|| "모델 모름".into());
            let places: Vec<String> = r
                .get("places")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|p| {
                    let stock = p.get("stock").and_then(Value::as_i64).unwrap_or(0);
                    let pending = p.get("pending").and_then(Value::as_i64).unwrap_or(0);
                    let more = if pending > 0 { format!("(+{pending})") } else { String::new() };
                    format!("{} {stock}{more}", place_name(p))
                })
                .collect();
            let count = |k: &str, label: &str| {
                let n = r.get(k).and_then(Value::as_i64).unwrap_or(0);
                if n > 0 {
                    format!("{label} {n}")
                } else {
                    String::new()
                }
            };
            let extra = join(vec![count("customer_out", "고객분출"), count("transit", "이동중")]);
            json!({"title": title, "places": places.join(" · "), "extra": (!extra.is_empty()).then_some(extra)})
        })
        .collect();
    let more = answer.get("more").and_then(Value::as_bool).unwrap_or(false);
    json!({"place": answer.get("place"), "rows": rows, "more_note": more.then_some(MORE_NOTE)})
}

impl AppCore {
    /// 모델 찾기(`GET stock?q=`). 짧거나 긴 글은 서버를 부르지 않아요.
    pub fn stock_search(&self, text: &str) -> Result<Value, Shown> {
        let q = stock_query(text)?;
        let Some(key) = self.any_key() else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let a = self.get(&format!("/api/v1/stock?q={}", pct(&q)), Some(&key));
        if !a.ok() {
            return Err(shown(&a));
        }
        Ok(stock_lines(&Value::Object(a.json.unwrap_or_default())))
    }

    /// 받을 이동. 공용 폰은 이름·비밀번호를 넣은 일 번호(`action_id`)의 열쇠로, 아니면 기기 열쇠로 물어요. 기기 열쇠로 물었을 때만
    /// 받은 수를 첫 화면 단추용으로 `local.incoming`에 적어요(그사이 사람이 없는 폰이 됐으면 고칠 사람이 없으니 적지 않아요).
    pub fn incoming(&self, action_id: Option<&str>) -> Result<Value, Shown> {
        let Some(key) = self.key_for(action_id) else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let a = self.get("/api/v1/moves/incoming", Some(&key));
        if !a.ok() {
            return Err(shown(&a));
        }
        let v = Value::Object(a.json.unwrap_or_default());
        let place = v.get("place").cloned().unwrap_or(Value::Null);
        let moves: Vec<Value> = v.get("moves").and_then(Value::as_array).into_iter().flatten().map(move_lines).collect();
        if action_id.is_none() {
            let n = moves.len() as u32;
            let _ = self.store().update_local(|l| {
                if l.me.as_ref().map(|m| !m["person"].is_null()).unwrap_or(false) {
                    l.incoming = Some(n);
                }
            });
        }
        let staff = self.me_for(action_id).0.and_then(|m| m.person).map(|p| p.role != "office").unwrap_or(true);
        let note = (place.is_null() && staff).then_some(NO_PLACE);
        Ok(json!({"place": place, "note": note, "moves": moves}))
    }
}
