//! `POST /api/v1/actions`(2단계 약속 2-3): 앱의 일 하나. 같은 `action_id`를 다시 보내면 처음 결과를 줘요. 입구는
//! 트랜잭션 앞에서만 부르고(직원: `place::resolve`), 쓰기는 한 트랜잭션(`apply::run`)이에요. 서명이 맞는 일
//! 영수증이 붙어 오면(되살린 뒤) 영수증의 사람·시각·위치로 다시 넣고 입구에 묻지 않아요. 늦게 온 일이나 영수증
//! 일이 거절되면 그 몸을 개통실 확인할 것에 남겨요(약속 1-8).

use super::apply::{self, Outcome, Source, Timing};
use super::body::{self, ActionIn};
use super::checks;
use super::receipt::{self, ActionReceipt};
use super::{Doer, Kind};
use crate::auth::key::{self, Key, Person, Scope};
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::intake::body::uuid;
use crate::intake::place::{self, PlaceAsk};
use crate::limits::{DRAIN_MAX, LATE_MS};
use crate::work::{self, Seen};
use crate::St;
use axum::body::Body;
use axum::extract::State;
use axum::http::HeaderMap;
use serde_json::{json, Value};
use std::sync::Arc;

/// 앱이 자기 판 번호를 보내는 머리글.
const APP_VERSION_HEADER: &str = "x-gp-app-version";
/// 묶음 열쇠(공용 폰)로 새 일을 하는 2시간이 지났을 때 401의 글.
const KEY_EXPIRED: &str = "로그인한 지 2시간이 지났어요. 다시 로그인해 주세요";

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 409 `action_blocked`(약속 2-3): 안 되는 폰들의 줄과 늦게 온 일인지.
pub fn blocked_error(units: Vec<Value>, late: bool) -> ApiError {
    let e = ApiError::of(Code::ActionBlocked);
    let message = e.message.replace("{n}", &units.len().to_string());
    e.msg(message)
        .with("late", json!(late))
        .with("units", Value::Array(units))
}

/// 서명이 맞는 일 영수증에 적힌 사람(약속 2-3의 3). 폰은 모르고, `label`은 `display`에서 처음 나오는
/// `" · "` 앞까지예요. 앱이 할 수 없는 역할이면 `None`이에요(새 일로 다뤄요).
fn doer_of_receipt(r: &ActionReceipt) -> Option<Doer> {
    let role = match r.role.as_str() {
        "staff" => Role::Staff,
        "office" => Role::Office,
        _ => return None,
    };
    let label = r
        .display
        .split_once(" · ")
        .map_or(r.display.as_str(), |(head, _)| head);
    Some(Doer {
        name: r.name.clone(),
        gen: r.gen.clone(),
        role,
        display: r.display.clone(),
        label: label.to_string(),
        device_id: None,
        test: r.flags.iter().any(|f| f == "test"),
    })
}

/// 확인할 것에 남기는 거절된 일의 몸(약속 1-8): 받은 본문 그대로와 정한 사람·시각·위치·표시.
fn check_body(raw: &Value, doer: &Doer, place: Option<i64>, t: i64, flags: &[String]) -> Value {
    json!({
        "request": raw,
        "name": doer.name,
        "role": doer.role.as_str(),
        "place_id": place,
        "done_at": t,
        "flags": flags,
    })
}

/// 거절된 일을 확인할 것으로 남길 때의 종류(`late_conflict`·`replay_failed`).
struct OnBlocked {
    kind: &'static str,
    late: bool,
}

/// 한 트랜잭션에서 일을 넣고, 거절되면(`on_blocked`가 있을 때) 확인할 것 한 줄을 남겨요.
#[allow(clippy::too_many_arguments)]
async fn write(
    st: &St,
    raw: Value,
    a: ActionIn,
    doer: Doer,
    at: Timing,
    place: Option<i64>,
    flags: Vec<String>,
    app_version: Option<String>,
    on_blocked: Option<OnBlocked>,
) -> ApiResult {
    let settings = Arc::clone(&st.settings);
    let late = on_blocked.as_ref().is_some_and(|o| o.late);
    let outcome = st
        .db
        .write(move |tx| {
            let out = apply::run(
                tx,
                &settings,
                &a,
                &doer,
                at,
                place,
                flags.clone(),
                Source::App,
                &raw,
                app_version,
            )?;
            if let (Outcome::Blocked(_), Some(o)) = (&out, &on_blocked) {
                checks::upsert_once(
                    tx,
                    o.kind,
                    &a.action_id,
                    place,
                    Some(&doer.display),
                    a.reason.as_deref(),
                    &check_body(&raw, &doer, place, at.t, &flags),
                    doer.test,
                    at.received_at,
                )?;
            }
            Ok(out)
        })
        .await?;
    match outcome {
        Outcome::Done(v) | Outcome::Existing(v) => Ok(Out(v)),
        Outcome::Blocked(b) => Err(blocked_error(b.units, late)),
    }
}

/// 영수증 일(약속 2-3의 3): 영수증의 사람·시각·위치·표시에 `replayed`를 더해 넣어요. 입구에 묻지 않고,
/// 거절되면 `replay_failed`예요(답의 `late`는 `false`).
async fn replay(
    st: &St,
    raw: Value,
    r: ActionReceipt,
    doer: Doer,
    app_version: Option<String>,
) -> ApiResult {
    let a = body::parse(&raw)?;
    let at = Timing {
        t: r.done_at,
        received_at: st.clock.now_ms(),
    };
    let mut flags = r.flags;
    flags.push("replayed".to_string());
    let on_blocked = OnBlocked {
        kind: "replay_failed",
        late: false,
    };
    write(
        st,
        raw,
        a,
        doer,
        at,
        r.place_id,
        flags,
        app_version,
        Some(on_blocked),
    )
    .await
}

/// 정한 시각·위치·표시.
struct Settled {
    t: i64,
    place: Option<i64>,
    flags: Vec<String>,
    seen: Option<Seen>,
    test: bool,
}

/// 시각과 일하는 곳을 정해요(약속 2-3의 6). 직원은 근무(입구를 트랜잭션 밖에서 새로 물어요), 개통실은 보낸
/// `place_id`(없으면 `None`: 폰마다 그 폰의 위치)이고 입구에 묻지 않아요.
async fn settle(
    st: &St,
    key: &Key,
    person: &Person,
    role: Role,
    a: &ActionIn,
    received_at: i64,
) -> Result<Settled, ApiError> {
    if role == Role::Staff {
        if a.place_id.is_some() && a.place_reason.is_none() {
            return Err(bad("place_reason"));
        }
        let ask = PlaceAsk {
            phone_at: a.done_at,
            clock_offset_ms: a.clock_offset_ms,
            seen_place_id: a.seen_place_id,
            place_id: a.place_id,
            place_reason: a.place_reason.clone(),
        };
        let placed = place::resolve(st, key, person, role, &ask, received_at).await?;
        return Ok(Settled {
            t: placed.t,
            place: Some(placed.place_id),
            flags: placed.flags.iter().map(|f| f.to_string()).collect(),
            seen: placed.seen,
            test: placed.test,
        });
    }
    let needs_place = matches!(a.kind, Kind::TakeOver | Kind::Revive | Kind::ReceiveOther);
    if needs_place && a.place_id.is_none() {
        return Err(bad("place_id"));
    }
    let time = place::decide_time(a.done_at, a.clock_offset_ms, received_at);
    if key.register_until_at().is_some_and(|until| time.t > until) {
        return Err(ApiError::of(Code::Unauthorized).msg(KEY_EXPIRED));
    }
    let mut flags = Vec::new();
    if time.phone_clock {
        flags.push("phone_clock".to_string());
    }
    if person.test {
        flags.push("test".to_string());
    }
    Ok(Settled {
        t: time.t,
        place: a.place_id,
        flags,
        seen: None,
        test: person.test,
    })
}

pub async fn actions(
    gate: Result<Gate, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult {
    let key = match (gate, key) {
        (Ok(_), Ok(key)) => key,
        (Err(e), _) | (_, Err(e)) => {
            drain(body, DRAIN_MAX).await;
            return Err(e);
        }
    };
    let raw = ApiJson::read(body).await?;
    let action_id = uuid(raw.get("action_id"), "action_id")?;
    let id = action_id.clone();
    if let Some(reply) = st.db.read(move |c| Ok(apply::existing(c, &id)?)).await? {
        return Ok(Out(reply));
    }
    let app_version = headers
        .get(APP_VERSION_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    // 서명이 맞는 일 영수증은 어떤 열쇠든(사람 없는 열쇠, 다른 묶음의 묶음 열쇠도) 받아요.
    let again = receipt::verify(&st.settings.receipt_key(), &raw)
        .and_then(|r| doer_of_receipt(&r).map(|d| (r, d)));
    if let Some((r, doer)) = again {
        return replay(&st, raw, r, doer, app_version).await;
    }
    let person = key.person()?.clone();
    if key.scope == Scope::Batch && key.batch_id.as_deref() != Some(action_id.as_str()) {
        return Err(ApiError::of(Code::Forbidden));
    }
    let a = body::parse(&raw)?;
    let role = key::role_of(&st.settings, &person.name);
    let received_at = st.clock.now_ms();
    let s = settle(&st, &key, &person, role, &a, received_at).await?;
    let home = person.home_store.clone();
    let name = person.name.clone();
    let seen = s.seen.clone();
    let (display, label) = st
        .db
        .read(move |c| Ok(work::display(c, home.as_deref(), &name, seen.as_ref())?))
        .await?;
    let doer = Doer {
        name: person.name,
        gen: person.gen,
        role,
        display,
        label,
        device_id: Some(key.device_id),
        test: s.test,
    };
    let at = Timing {
        t: s.t,
        received_at,
    };
    // 늦게 온 일(약속 2-3의 7): 거절되면 `late_conflict`에 남기고 답에 `late: true`예요.
    let late = received_at - s.t > LATE_MS;
    let mut flags = s.flags;
    if late {
        flags.push("late".to_string());
    }
    let on_blocked = late.then_some(OnBlocked {
        kind: "late_conflict",
        late: true,
    });
    write(
        &st,
        raw,
        a,
        doer,
        at,
        s.place,
        flags,
        app_version,
        on_blocked,
    )
    .await
}
