//! 받을 이동(설계 6장, 약속 1-7·2-4): 우리 매장으로 오는 이동과 폰마다의 결과 글.

use crate::act::model_text;
use crate::http::{shown, Shown};
use crate::session::{kst_md_hm, AppCore};
use serde_json::{json, Value};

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
            json!({"brand": u.get("brand"), "number": number, "line": line})
        })
        .collect();
    let mut out = m.clone();
    out["title"] = json!(title);
    out["sub"] = json!(sub);
    out["units"] = json!(units);
    out
}

impl AppCore {
    /// 받을 이동(기기 열쇠). 받은 수를 첫 화면 단추용으로 `local.incoming`에 적어요.
    pub fn incoming(&self) -> Result<Value, Shown> {
        let Some(key) = self.key_for(None) else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let a = self.get("/api/v1/moves/incoming", Some(&key));
        if !a.ok() {
            return Err(shown(&a));
        }
        let v = Value::Object(a.json.unwrap_or_default());
        let place = v.get("place").cloned().unwrap_or(Value::Null);
        let moves: Vec<Value> = v.get("moves").and_then(Value::as_array).into_iter().flatten().map(move_lines).collect();
        let n = moves.len() as u32;
        let _ = self.store().update_local(|l| l.incoming = Some(n));
        let staff = self
            .store()
            .local()
            .me
            .and_then(|m| m["person"]["role"].as_str().map(|r| r != "office"))
            .unwrap_or(true);
        let note = (place.is_null() && staff).then_some(NO_PLACE);
        Ok(json!({"place": place, "note": note, "moves": moves}))
    }
}
