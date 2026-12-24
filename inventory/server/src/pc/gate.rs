//! PC 문지기(약속 0-2, 1-10, 2-7). 처리기의 첫 인자로 이 차례를 봐요: `Origin`(바꾸는 요청) → 쓰기 멈춤
//! (바꾸는 요청) → 쿠키 세션 → 자동 로그아웃(손 놓은 시간) → 역할. 본문을 받는 처리기는 `Result<Guard, ApiError>`로 받아 `pass`에 넘기고,
//! 거절이면 `pass`가 본문을 읽어 버린 뒤 그 오류를 돌려줘요(약속 0-5). 주소 자리 값(`path_id`·`path_uuid`)도
//! 여기서 봐요.

use super::session::{cookie, drop_ping, find_pc_session, held_ping, PcSession, PC_COOKIE};
use crate::auth::key::{self, role_of};
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::http::scope::drain;
use crate::ids;
use crate::limits::DRAIN_MAX;
use crate::St;
use axum::body::Body;
use axum::extract::FromRequestParts;
use axum::http::header::ORIGIN;
use axum::http::request::Parts;
use axum::http::HeaderMap;

/// PC 문지기. `ORIGIN`이면 `Origin`을, `WRITE`면 쓰기 멈춤을 보고, 늘 쿠키 세션을 찾고, `STAFF`가 아니면 직원
/// 세션을 막고(판매 ① 약속 4-2), `ADMIN`이면 관리자만 들여보내요.
pub struct Guard<const ORIGIN: bool, const WRITE: bool, const ADMIN: bool, const STAFF: bool> {
    pub s: PcSession,
}

/// 읽기(개통실·관리자): 세션만.
pub type OfficeGet = Guard<false, false, false, false>;
/// 읽기(관리자만).
pub type AdminGet = Guard<false, false, true, false>;
/// 바꾸는 요청(개통실·관리자): `Origin` → 쓰기 멈춤 → 세션.
pub type OfficeWrite = Guard<true, true, false, false>;
/// 바꾸는 요청(관리자만).
pub type AdminWrite = Guard<true, true, true, false>;
/// 읽기로 치는 `POST`(`lookup`, 미리 보기): `Origin` → 세션. 쓰기 멈춤 중에도 돼요.
pub type OfficeRead = Guard<true, false, false, false>;
/// 읽기로 치는 관리자 `POST`(폰클 들여오기 미리 보기): `Origin` → 세션 → 관리자. 쓰기 멈춤 중에도 돼요.
pub type AdminRead = Guard<true, false, true, false>;
/// 판매 읽기(직원·개통실·관리자, 판매 ① 약속 3-1).
pub type SalesGet = Guard<false, false, false, true>;
/// 판매 쓰기(직원·개통실·관리자, 판매 ② 약속 3장): `Origin` → 쓰기 멈춤 → 세션.
pub type SalesWrite = Guard<true, true, false, true>;
/// 누구나 되는 읽기(`GET session`): 판매 읽기와 같은 문지기예요.
pub type AnyGet = SalesGet;
/// 누구나 되는, 읽기로 치는 `POST`(`session/active`): `Origin` → 세션. 쓰기 멈춤 중에도 돼요.
pub type AnyRead = Guard<true, false, false, true>;

/// 자동 로그아웃의 여유: 화면은 손댄 것을 1분에 한 번까지만 알려서(`POST session/active`) 고른 시간에 2분을 더 봐요.
const IDLE_GRACE_MS: i64 = 2 * 60_000;

impl<const ORIGIN: bool, const WRITE: bool, const ADMIN: bool, const STAFF: bool>
    FromRequestParts<St> for Guard<ORIGIN, WRITE, ADMIN, STAFF>
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, st: &St) -> Result<Self, ApiError> {
        if ORIGIN && !origin_ok(st, &parts.headers) {
            return Err(ApiError::of(Code::BadOrigin));
        }
        if WRITE {
            write_ok(st)?;
        }
        let token = cookie(&parts.headers, PC_COOKIE).ok_or_else(unauthorized)?;
        let now = st.clock.now_ms();
        let s = st.db.read(move |c| find_pc_session(c, &token, now)).await?;
        if idle_over(st, &s, now) {
            end_session(st, s.session_id, "idle", now).await;
            return Err(unauthorized());
        }
        if s.role == Role::Office && role_of(&st.settings, &s.name) != Role::Office {
            end_session(st, s.session_id, "role", now).await;
            return Err(unauthorized());
        }
        if !STAFF && s.role == Role::Staff {
            return Err(ApiError::of(Code::Forbidden));
        }
        if ADMIN && !s.is_admin() {
            return Err(ApiError::of(Code::Forbidden));
        }
        Ok(Guard { s })
    }
}

/// 그 역할의 자동 로그아웃을 켰고([설정] ⑨: 관리자는 `admin_idle_logout`, 개통실·직원은
/// `office_staff_idle_logout`) 화면이 마지막으로 손댔다고 알린 때에서 고른 시간(`idle_logout_minutes`) + 여유 2분이
/// 넘었는지. 껐으면 늘 거짓이에요(로그인 그대로, 12시간 기한만). 쓰기 멈춤 중에도 거짓이에요(그동안은 손댄 때를 DB에
/// 적지 못해요). 한 번도 알리지 않은 세션도 거짓이에요: 서버를 업데이트하기 전부터 열려 있던 옛 화면은 알릴 줄 몰라서,
/// 세면 일하는 중에 끊겨요(그 화면은 예전처럼 스스로 로그아웃하고, 새로 고치면 알리기 시작해요).
fn idle_over(st: &St, s: &PcSession, now: i64) -> bool {
    st.mode.write_stop().is_none() && idle_past(st, s, now)
}

/// 쓰기 멈춤인지는 보지 않는 `idle_over`. 마지막으로 손댄 때는 DB의 때와, 쓰기 멈춤 동안 서버가 기억해 둔 알림
/// (`held_ping`) 가운데 늦은 쪽이에요(새 눈 점검 AUTH-1: 멈춤이 길면 그동안 일하던 사람도 풀리자마자 끊겼어요).
pub fn idle_past(st: &St, s: &PcSession, now: i64) -> bool {
    let Some(active_at) = s.active_at else {
        return false;
    };
    let active_at = held_ping(st, s.session_id).map_or(active_at, |at| active_at.max(at));
    let on = if s.is_admin() {
        st.settings.admin_idle_logout()
    } else {
        st.settings.office_staff_idle_logout()
    };
    let limit = i64::try_from(st.settings.idle_logout_minutes())
        .unwrap_or(i64::MAX)
        .saturating_mul(60_000)
        .saturating_add(IDLE_GRACE_MS);
    on && now.saturating_sub(active_at) > limit
}

/// 손 놓은 지 오래됐거나(`idle`) 개통실에서 빠진(`role`) 사람의 세션을 끝내요(쓰기 멈춤이면 건너뛰어요. 그래도
/// 답은 401이에요). 쓰기가 실패하면 로그 한 줄만 남겨요.
async fn end_session(st: &St, session_id: i64, why: &'static str, now: i64) {
    if st.mode.write_stop().is_some() {
        return;
    }
    drop_ping(st, session_id);
    let ended = st
        .db
        .write(move |tx| Ok(key::end(tx, session_id, why, now)?))
        .await;
    if let Err(e) = ended {
        st.log.line(
            "pc_session_end",
            &[
                ("session_id", session_id.to_string()),
                ("why", why.to_string()),
                ("result", e.code.to_string()),
            ],
        );
    }
}

/// 세션 없는 바꾸는 요청(`login`·`login/wait`·`logout`)의 문지기: `Origin` → 쓰기 멈춤.
pub struct PcOpen;

impl FromRequestParts<St> for PcOpen {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, st: &St) -> Result<PcOpen, ApiError> {
        if !origin_ok(st, &parts.headers) {
            return Err(ApiError::of(Code::BadOrigin));
        }
        write_ok(st)?;
        Ok(PcOpen)
    }
}

/// 문지기의 답을 본문과 같이 넘겨요. 거절이면 본문을 읽어 버린 뒤 그 오류예요.
pub async fn pass<G>(g: Result<G, ApiError>, body: Body) -> Result<(G, Body), ApiError> {
    match g {
        Ok(g) => Ok((g, body)),
        Err(e) => {
            drain(body, DRAIN_MAX).await;
            Err(e)
        }
    }
}

/// `Origin` 머리글이 꼭 하나이고 서버의 공개 주소(`public_url`)와 바이트까지 같은지. 공개 주소가 없으면 늘
/// 거짓이에요(약속 0-2).
pub fn origin_ok(st: &St, headers: &HeaderMap) -> bool {
    let Some(public_url) = st.settings.public_url() else {
        return false;
    };
    let mut origins = headers.get_all(ORIGIN).iter();
    match (origins.next(), origins.next()) {
        (Some(origin), None) => origin.as_bytes() == public_url.as_bytes(),
        _ => false,
    }
}

/// 쓰기 멈춤(`not_active`·`moving`·`clock_wrong`)이면 그 503이에요.
pub fn write_ok(st: &St) -> Result<(), ApiError> {
    match st.mode.write_stop() {
        Some(code) => Err(ApiError::of(code)),
        None => Ok(()),
    }
}

/// 주소 자리의 번호: 1 이상의 10진 정수 글. 아니면 404 `not_found`.
pub fn path_id(s: &str) -> Result<i64, ApiError> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err(not_found());
    }
    match s.parse::<i64>() {
        Ok(id) if id >= 1 => Ok(id),
        _ => Err(not_found()),
    }
}

/// 주소 자리의 묶음 번호: UUID v4. 아니면 404 `not_found`.
pub fn path_uuid(s: &str) -> Result<String, ApiError> {
    if ids::is_uuid_v4(s) {
        Ok(s.to_string())
    } else {
        Err(not_found())
    }
}

fn unauthorized() -> ApiError {
    ApiError::of(Code::Unauthorized)
}

fn not_found() -> ApiError {
    ApiError::of(Code::NotFound)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_values() {
        assert_eq!(path_id("1").ok(), Some(1));
        assert_eq!(path_id("2147483647").ok(), Some(2_147_483_647));
        for bad in [
            "",
            "0",
            "-1",
            "+1",
            "1.0",
            "abc",
            " 1",
            "99999999999999999999",
        ] {
            assert!(path_id(bad).is_err(), "{bad:?}");
        }
        let id = ids::new_uuid_v4();
        assert_eq!(path_uuid(&id).ok(), Some(id.clone()));
        assert!(path_uuid("not-a-uuid").is_err());
    }
}
