//! `POST /api/v1/actions`(2단계 약속 2-3): 앱의 일 하나. 같은 `action_id`를 다시 보내면 처음 결과를 줘요. 입구는
//! 트랜잭션 앞에서만 부르고(직원: `place::resolve`), 쓰기는 한 트랜잭션(`apply::run`)이에요.

use super::apply::{self, Outcome, Source, Timing};
use super::body::{self, ActionIn};
use super::{Doer, Kind};
use crate::auth::key::{self, Key, Person, Scope};
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::intake::body::uuid;
use crate::intake::place::{self, PlaceAsk};
use crate::limits::DRAIN_MAX;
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
    let settings = Arc::clone(&st.settings);
    let at = Timing {
        t: s.t,
        received_at,
    };
    let (place, flags) = (s.place, s.flags);
    let outcome = st
        .db
        .write(move |tx| {
            apply::run(
                tx,
                &settings,
                &a,
                &doer,
                at,
                place,
                flags,
                Source::App,
                &raw,
                app_version,
            )
        })
        .await?;
    match outcome {
        Outcome::Done(v) | Outcome::Existing(v) => Ok(Out(v)),
        Outcome::Blocked(b) => Err(blocked_error(b.units, false)),
    }
}
