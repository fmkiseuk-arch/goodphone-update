//! 누가 어느 폰에 무엇을 할 수 있는지(설계 3-2 · 2단계 약속 1-3). 순수 함수예요: 표를 읽지 않아요.
//!
//! '여기'는 직원이면 일하는 곳(`Viewer::here`)이고, 개통실은 위치를 고르지 않았으면 폰마다 그 폰의 위치(이동중이면
//! 받을 곳)예요. 이동중 폰의 `place_id`는 보낸 곳 그대로예요(계획 2A '정해 둔 것').

use super::Kind;

/// 규칙이 보는 폰의 지금 모습.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UnitNow {
    pub state: String,
    pub place_id: i64,
    pub to_place_id: Option<i64>,
    pub out_kind: Option<String>,
    pub confirmed: bool,
    pub defect: bool,
}

/// 보는 사람의 역할(PC 관리자도 앱 규칙에서는 개통실처럼 봐요).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Who {
    Staff,
    Office,
}

/// 보는 사람. 직원의 `here`가 `None`이면(출근 값 없음) 아무 일도 못 해요.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Viewer {
    pub who: Who,
    pub here: Option<i64>,
}

/// 이 사람에게 이 폰의 '여기'. 직원은 일하는 곳, 개통실은 고른 위치가 없으면 그 폰의 위치(이동중이면 받을 곳).
fn here_for(v: &Viewer, u: &UnitNow) -> Option<i64> {
    match v.who {
        Who::Staff => v.here,
        Who::Office => v.here.or(Some(if u.state == "transit" {
            u.to_place_id.unwrap_or(u.place_id)
        } else {
            u.place_id
        })),
    }
}

/// 약속 1-3의 줄 묶음. `None`(서버가 모르는 번호)과 반려는 `unknown`이에요.
pub fn group(v: &Viewer, u: Option<&UnitNow>) -> &'static str {
    let Some(u) = u else { return "unknown" };
    let here = here_for(v, u);
    let at_here = |id: i64| here == Some(id);
    match u.state.as_str() {
        "stock" if at_here(u.place_id) => "stock_here",
        "pending" if at_here(u.place_id) => "pending_here",
        "stock" | "pending" => "elsewhere",
        "transit" if u.to_place_id.is_some_and(at_here) => "incoming_here",
        "transit" if at_here(u.place_id) => "outgoing_here",
        "transit" => "transit_elsewhere",
        "customer_out" if at_here(u.place_id) => "customer_out_here",
        "customer_out" => "customer_out_elsewhere",
        "out" if u.out_kind.as_deref() == Some("return") => "out_returned",
        "out" => "out_revivable",
        _ => "unknown",
    }
}

fn defect_toggle(u: &UnitNow) -> Kind {
    if u.defect {
        Kind::DefectOff
    } else {
        Kind::DefectOn
    }
}

/// 이 사람이 이 폰에 할 수 있는 앱 일(약속 1-3 표 · 설계 3-2). 차례는 약속 1-3의 차례예요.
/// 직원은 일하는 곳이 없으면 아무것도 못 해요. 개통실은 직원의 일에 더해, 오는 중인 폰의 보내기 취소와
/// '여기'에 있는 살아 있는 폰의 불량·정상을 할 수 있어요.
pub fn can(v: &Viewer, u: Option<&UnitNow>) -> Vec<Kind> {
    let Some(unit) = u else { return Vec::new() };
    if v.who == Who::Staff && v.here.is_none() {
        return Vec::new();
    }
    let office = v.who == Who::Office;
    let toggle = defect_toggle(unit);
    let mut out = match group(v, u) {
        "stock_here" => vec![Kind::Sell, Kind::CustomerOut, Kind::Send, toggle],
        "pending_here" => vec![Kind::Sell],
        "incoming_here" => vec![Kind::Receive, Kind::Sell],
        "outgoing_here" => vec![Kind::CancelSend],
        "customer_out_here" => vec![Kind::Sell, Kind::CustomerBack],
        "elsewhere" => vec![Kind::TakeOver],
        "transit_elsewhere" => vec![Kind::ReceiveOther],
        "out_revivable" => vec![Kind::Revive],
        _ => Vec::new(),
    };
    if office {
        match group(v, u) {
            "incoming_here" => out.extend([Kind::CancelSend, toggle]),
            "pending_here" | "customer_out_here" => out.push(toggle),
            _ => {}
        }
    }
    out
}

/// 받침이 있으면 `이나`, 없으면 `나`.
fn ina(name: &str) -> &'static str {
    match name.chars().last() {
        Some(c @ '가'..='힣') if (c as u32 - '가' as u32) % 28 != 0 => "이나",
        Some('가'..='힣') => "나",
        _ => "이나",
    }
}

/// 할 일이 없는 줄에 보여 줄 안내(약속 1-3). 할 일이 있는 줄은 `None`이에요.
pub fn message(
    v: &Viewer,
    u: Option<&UnitNow>,
    place_name: &dyn Fn(i64) -> String,
) -> Option<String> {
    match (group(v, u), u) {
        ("customer_out_elsewhere", Some(unit)) => {
            let name = place_name(unit.place_id);
            Some(format!("{name}{} 개통실에 알려 주세요", ina(&name)))
        }
        ("out_returned", _) => Some("다시 들어왔으면 입고 화면에서 찍어 주세요".to_string()),
        ("unknown", Some(unit)) if unit.state == "rejected" => {
            Some("반려된 번호예요. 입고 화면에서 찍어 주세요".to_string())
        }
        ("unknown", _) => Some("입고 화면에서 찍어 주세요".to_string()),
        _ => None,
    }
}
