//! 등록의 시각과 위치(약속 2-5의 5). 지금은 가장 흔한 길만 있어요: 받은 때의 근무로 정해요.
//! 늦은 묶음·폰 시계·[매장이 달라요]·같은 날 대체는 약속 2-5의 표 전체로 바꿀 때 더해요.
//! 입구는 여기서만, 트랜잭션 밖에서 불러요.

use super::body::BatchIn;
use crate::auth::key::{Key, Person};
use crate::auth::roster;
use crate::door::DoorErr;
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::work::{self, Seen};
use crate::St;
use serde_json::json;

/// 정한 시각·위치와 표시.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Placed {
    /// 고친 [등록] 시각.
    pub t: i64,
    pub place_id: i64,
    /// 글자 코드 순이에요.
    pub flags: Vec<&'static str>,
    /// 입구가 방금 알려 준 근무(표시 이름을 만들 때 써요).
    pub seen: Option<Seen>,
    /// 입구가 시험하는 사람이라고 했는지.
    pub test: bool,
}

/// 입구의 실패: '재고 서버 아님'이면 503 `not_active`, 그 밖에는 503 `attendance_down`.
fn door_down(e: &DoorErr) -> ApiError {
    match e {
        DoorErr::Refused { code, .. } if code == "not_active" => ApiError::of(Code::NotActive),
        _ => ApiError::of(Code::AttendanceDown),
    }
}

/// 짝 없는 출퇴근 매장: 409 `place_unmapped`(`store` = 그 매장 이름).
fn unmapped(store: &str) -> ApiError {
    let e = ApiError::of(Code::PlaceUnmapped);
    let message = if store.is_empty() {
        "출퇴근 매장이 재고 위치와 이어지지 않았어요".to_string()
    } else {
        e.message.replace("{매장}", store)
    };
    e.msg(message).with("store", json!(store))
}

/// 시각과 위치를 정해요. `t = registered_at + clock_offset_ms` → 입구 `today`(받은 때) → 세대 값 →
/// `Staff`는 근무 중인 매장의 위치, `Office`는 본문의 `place_id`(근무는 보지 않아요).
pub async fn resolve(
    st: &St,
    _key: &Key,
    person: &Person,
    role: Role,
    b: &BatchIn,
    _received_at: i64,
) -> Result<Placed, ApiError> {
    let t = b.registered_at.saturating_add(b.clock_offset_ms);
    let seen = work::fresh(st, &person.name, None)
        .await
        .map_err(|e| door_down(&e))?;
    roster::check_gen(st, person, &seen).await?;
    let place_id = match role {
        Role::Office => b
            .place_id
            .ok_or_else(|| ApiError::of(Code::BadRequest).field("place_id"))?,
        _ => {
            if !seen.working {
                return Err(ApiError::of(Code::NotWorking));
            }
            let store = seen.work_store.clone().unwrap_or_default();
            let lookup = store.clone();
            let found = st
                .db
                .read(move |c| Ok(work::place_of_store(c, &lookup)?))
                .await?;
            match found {
                Some((id, _)) => id,
                None => return Err(unmapped(&store)),
            }
        }
    };
    let flags = if seen.test { vec!["test"] } else { Vec::new() };
    Ok(Placed {
        t,
        place_id,
        flags,
        test: seen.test,
        seen: Some(seen),
    })
}
