//! 폰 한 대의 판정(약속 1-7, 2-4): 번호 규칙 → 시험하는 사람 → 살아 있는 같은 번호 → 예전에 나감(2단계 약속 2-6)
//! → 예전 반려 → 새 폰.
//! 판정은 읽기 연결로 해요. 관찰 기록(`observe`)만 쓰기 트랜잭션 안에서 불러요.

use super::body::UnitIn;
use super::names::{Ask, Finder};
use crate::clock::kst_md;
use crate::events::{self, Actor, NewEvent};
use crate::models::ModelHit;
use crate::numbers::{self, LiveUnit};
use rusqlite::{Connection, Transaction};
use serde_json::{json, Value};

/// 상품 바코드를 의심하고 나니 이름을 모르는 폰에서 직원이 할 일.
const NEXT_BOX: &str = "옆 상자의 상품 바코드가 붙은 것 같아요. 그 상자만 따로 비춰 주세요";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    New,
    Blocked,
    BlockedOtherModel,
    RejectedBefore,
    Invalid,
    /// 같은 번호가 예전에 나갔어요(막지 않아요). 종류·날은 `Judged.message`에 있어요.
    OutBefore,
}

impl Verdict {
    /// 판정 종류 수(`check`의 `counts` 칸).
    pub const COUNT: usize = 6;

    /// 약속 1-7(+ 2단계 약속 2-6)의 `verdict` 글.
    pub fn as_str(self) -> &'static str {
        match self {
            Verdict::New => "new",
            Verdict::Blocked => "blocked",
            Verdict::BlockedOtherModel => "blocked_other_model",
            Verdict::RejectedBefore => "rejected_before",
            Verdict::Invalid => "invalid",
            Verdict::OutBefore => "out_before",
        }
    }
}

/// 한 대의 판정과 곁들인 것.
#[derive(Clone, Debug)]
pub struct Judged {
    pub verdict: Verdict,
    pub message: Option<String>,
    /// 막혔을 때 이미 있는 폰.
    pub have: Option<LiveUnit>,
    /// 지금 열쇠로 찾은 모델(`Invalid`만 늘 `None`).
    pub model: Option<ModelHit>,
    /// 상품 바코드가 의심스러운지: 앱이 그렇다고 했거나 옆 상자의 것으로 드러났어요(`Finder::by_keys`). 의심이면 열쇠로 안 써요.
    pub gtin_doubt: bool,
}

impl Judged {
    /// 넣을 수 있는 번호인지.
    pub fn open(&self) -> bool {
        let open = [Verdict::New, Verdict::OutBefore, Verdict::RejectedBefore];
        open.contains(&self.verdict)
    }

    /// 판정 글 뒤에 까닭을 더해요. 어차피 못 넣는 번호는 못 넣는 까닭만 말해요.
    pub fn also(&mut self, why: &str) {
        if self.open() {
            let before = self.message.take().map(|m| format!("{m} · "));
            self.message = Some(before.unwrap_or_default() + why);
        }
    }
}

/// 입고일(`YYYY-MM-DD`)의 `월/일`(앞 0 없이). 모양이 틀리면 그대로 돌려줘요.
fn md_of(date: &str) -> String {
    let mut parts = date.split('-').skip(1);
    match (
        parts.next().and_then(|m| m.parse::<u32>().ok()),
        parts.next().and_then(|d| d.parse::<u32>().ok()),
    ) {
        (Some(m), Some(d)) => format!("{m}/{d}"),
        _ => date.to_string(),
    }
}

fn state_text(state: &str) -> &str {
    match state {
        "stock" => "재고",
        "pending" => "확인 대기",
        "transit" => "이동중",
        "customer_out" => "고객분출",
        other => other,
    }
}

/// 이름 뒤의 '으로/로'(받침이 없거나 ㄹ 받침이면 '로').
pub fn ro(name: &str) -> &'static str {
    match name.chars().last() {
        Some(c @ '가'..='힣') => {
            let jong = (c as u32 - '가' as u32) % 28;
            if jong == 0 || jong == 8 {
                "로"
            } else {
                "으로"
            }
        }
        _ => "로",
    }
}

/// 나감 종류의 화면 글.
pub fn out_kind_text(kind: &str) -> &str {
    match kind {
        "sale" => "판매",
        "return" => "반품",
        "lost" => "분실",
        other => other,
    }
}

/// 막힌 번호의 안내 글: `창동 재고에 이미 있어요(12/4 입고)`. 이동중이면 `다산으로 이동 중이에요(창동에서)`,
/// 고객분출이면 `창동 고객분출이에요`(2단계 설계 11-4).
pub fn blocked_message(live: &LiveUnit) -> String {
    match (live.state.as_str(), &live.to_place_name) {
        ("transit", Some(to)) => format!("{to}{} 이동 중이에요({}에서)", ro(to), live.place_name),
        ("customer_out", _) => format!("{} 고객분출이에요", live.place_name),
        _ => format!(
            "{} {}에 이미 있어요({} 입고)",
            live.place_name,
            state_text(&live.state),
            md_of(&live.in_date)
        ),
    }
}

/// 앱에서 온 폰의 판정. `check_rules`가 거짓이면 번호 규칙은 건너뛰어요(서명이 맞는 영수증만, Task 14). 모델은 붙은
/// 열쇠로만 찾고(앱이 읽은 이름은 옆 상자의 상품 바코드를 가려낼 때만 봐요), 붙여 넣은 폰이면 모델 글과 최근에 들어온 폰,
/// 묶음의 거래처(`supplier`)가 늘 넣던 이름도 봐요(붙여넣기 입고 설계 3-9). 카메라로 읽은 폰의 폰클 이름은 넣을 때 거래처로 정해요(`Finder::name_for_supplier`).
pub fn judge(
    conn: &Connection,
    finder: &mut Finder,
    u: &UnitIn,
    supplier: Option<i64>,
    sender_test: bool,
    check_rules: bool,
) -> rusqlite::Result<Judged> {
    let mut next = None;
    let mut judged = judge_with(conn, u, sender_test, check_rules, || {
        if !u.pasted() {
            let (model, other) = finder.by_box(conn, &u.brand, &u.keys(), u.read_name())?;
            next = other;
            return Ok(model);
        }
        let ask = Ask {
            brand: &u.brand,
            keys: u.keys(),
            name: u.name_text.as_deref(),
            supplier,
            carrier: None,
        };
        let found = finder.resolve(conn, &ask)?;
        next = found.next;
        Ok(found.model)
    })?;
    // 거래처마다 폰클 이름만 다른 같은 폰이 이미 있는 번호는 '다른 모델'이 아니에요
    let have = judged.have.as_ref().and_then(|live| live.model_id);
    if let (Verdict::BlockedOtherModel, Some(have), Some(now)) = (judged.verdict, have, &judged.model) {
        if finder.same_but_name(conn, have, now.model_id)? {
            judged.verdict = Verdict::Blocked;
        }
    }
    if next.is_some() {
        judged.gtin_doubt = true;
        if judged.model.is_none() {
            judged.also(NEXT_BOX);
        }
    }
    Ok(judged)
}

/// 판정. 모델은 `find`가 찾아요(번호 규칙에 안 맞는 폰은 찾지 않아요).
pub fn judge_with(
    conn: &Connection,
    u: &UnitIn,
    sender_test: bool,
    check_rules: bool,
    find: impl FnOnce() -> rusqlite::Result<Option<ModelHit>>,
) -> rusqlite::Result<Judged> {
    let brand = numbers::brand_of(&u.brand);
    let valid = match &brand {
        Some(b) => numbers::number_valid(b, &u.number, u.raw.as_deref(), u.format.as_deref()),
        None => false,
    };
    if check_rules && !valid {
        return Ok(Judged {
            verdict: Verdict::Invalid,
            message: Some("번호 규칙에 안 맞아요".to_string()),
            have: None,
            model: None,
            gtin_doubt: u.gtin_doubt,
        });
    }
    let model = find()?;
    let judged = |verdict, message, have| Judged {
        verdict,
        message,
        have,
        model: model.clone(),
        gtin_doubt: u.gtin_doubt,
    };
    if sender_test {
        return Ok(judged(Verdict::New, None, None));
    }
    if let Some(live) = numbers::find_live(conn, &u.brand, &u.number)? {
        let message = blocked_message(&live);
        let other = match (live.model_id, &model) {
            (Some(have), Some(now)) => have != now.model_id,
            _ => false,
        };
        let verdict = if other {
            Verdict::BlockedOtherModel
        } else {
            Verdict::Blocked
        };
        return Ok(judged(verdict, Some(message), Some(live)));
    }
    if let Some((kind, at)) = numbers::last_out(conn, &u.brand, &u.number, false)? {
        let message = format!("예전에 나감: {} {}", kst_md(at), out_kind_text(&kind));
        return Ok(judged(Verdict::OutBefore, Some(message), None));
    }
    if let Some(r) = numbers::last_rejected(conn, &u.brand, &u.number)? {
        let message = format!(
            "{} 반려: {}",
            kst_md(r.rejected_at),
            r.reason.as_deref().unwrap_or("사유 없음")
        );
        return Ok(judged(Verdict::RejectedBefore, Some(message), None));
    }
    Ok(judged(Verdict::New, None, None))
}

/// 답의 한 줄: `{brand, number, verdict, message?, where?}`. `where`는 막힌 번호에만 붙어요.
pub fn line(u: &UnitIn, j: &Judged) -> Value {
    let mut v = json!({
        "brand": u.brand,
        "number": u.number,
        "verdict": j.verdict.as_str(),
    });
    if let Some(m) = &j.message {
        v["message"] = json!(m);
    }
    if matches!(j.verdict, Verdict::Blocked | Verdict::BlockedOtherModel) {
        if let Some(have) = &j.have {
            v["where"] = json!({
                "state": have.state,
                "place_name": have.place_name,
                "in_date": have.in_date,
            });
        }
    }
    v
}

/// '같은 번호 다른 모델?' 관찰 기록(약속 2-4). `BlockedOtherModel`일 때만 남기고, 같은 (묶음, 번호)는
/// 한 번뿐이에요. 새로 남겼으면 `true`.
#[allow(clippy::too_many_arguments)]
pub fn observe(
    tx: &Transaction,
    via: &str,
    batch_id: &str,
    u: &UnitIn,
    j: &Judged,
    actor: &Actor,
    actor_place_id: Option<i64>,
    now_ms: i64,
) -> rusqlite::Result<bool> {
    let (Verdict::BlockedOtherModel, Some(have), Some(model)) = (j.verdict, &j.have, &j.model)
    else {
        return Ok(false);
    };
    let data = json!({
        "via": via,
        "brand": u.brand,
        "number": u.number,
        "have": {
            "unit_id": have.unit_id,
            "model_id": have.model_id,
            "batch_id": have.batch_id,
            "state": have.state,
            "place_id": have.place_id,
        },
        "incoming": {
            "model_id": model.model_id,
            "matched_kind": model.matched_kind,
            "keys": { "gtin": u.gtin, "label_key": u.label_key, "code": u.code },
        },
        "place_id": actor_place_id,
    });
    let obs_key = format!("{batch_id}|{}|{}", u.brand, u.number);
    events::append(
        tx,
        &NewEvent {
            at: now_ms,
            kind: events::OBS_SAME_NUMBER_OTHER_MODEL,
            batch_id: Some(batch_id),
            unit_id: None,
            actor,
            place_id: actor_place_id,
            reason: None,
            data: Some(&data),
            obs_key: Some(&obs_key),
        },
    )
}
