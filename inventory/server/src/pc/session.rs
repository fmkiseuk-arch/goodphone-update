//! PC 쿠키 세션(약속 0-2, 2-7, 2-8): 쿠키 이름과 `Set-Cookie` 글, 세션 만들기·찾기, `GET session`·`POST logout`·
//! `POST session/active`. 쿠키 글은 돌려주기만 하고 DB에는 SHA-256만 둬요. `PcSession`에는 쿠키 글이 없어요.

use super::gate::{idle_past, pass, AnyGet, AnyRead, PcOpen};
use super::notices::{notices, slip_notices};
use crate::auth::key;
use crate::error::{ApiError, Code};
use crate::events::{Actor, Role};
use crate::http::scope::{drain, ApiResult, Out};
use crate::ids;
use crate::limits::{DRAIN_MAX, PC_SESSION_MS};
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue};
use axum::response::{IntoResponse, Response};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::json;
use std::collections::HashMap;
use std::sync::{MutexGuard, PoisonError};

/// PC 로그인 쿠키(HttpOnly, Secure, SameSite=Strict, Path=/).
pub const PC_COOKIE: &str = "__Host-gp_pc";
/// 브라우저 번호 쿠키(서버가 줘요. 화면 코드가 만지지 않아요).
pub const BID_COOKIE: &str = "__Host-gp_bid";
/// 기록의 관리자 이름.
pub const ADMIN_NAME: &str = "관리자";
/// 쿠키 글(base64url, 채움 없음)의 길이.
const TOKEN_LEN: usize = 43;
/// 쿠키를 지우는 `Set-Cookie`.
const CLEAR_PC: &str = "__Host-gp_pc=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict";

/// 요청에 든 살아 있는 PC 세션. 쿠키 글은 없어요.
#[derive(Clone, Debug)]
pub struct PcSession {
    pub session_id: i64,
    pub device_id: i64,
    pub role: Role,
    pub name: String,
    pub gen: Option<String>,
    pub home_store: Option<String>,
    /// 시험하는 사람의 로그인인지(관리자는 늘 거짓). 시험 폰은 진짜 재고와 섞이지 않아요.
    pub test: bool,
    /// 기록과 화면의 표시 이름(`사무실(왕) 박시험`, 관리자는 `관리자`).
    pub display: String,
    pub expires_at: i64,
    /// 화면이 마지막으로 '손댔어요'를 알린 때(`POST session/active`가 `sessions.last_used_at`에 적어요). 한 번도
    /// 알리지 않은 세션은 `None`이에요(`last_used_at`이 만든 때 그대로: 알릴 줄 모르는 옛 화면).
    pub active_at: Option<i64>,
}

impl PcSession {
    /// 기록의 '누가': 이름·세대 값·역할·표시 이름·그 브라우저의 기기 번호.
    pub fn actor(&self) -> Actor {
        Actor {
            name: Some(self.name.clone()),
            gen: self.gen.clone(),
            role: self.role,
            display: Some(self.display.clone()),
            device_id: Some(self.device_id),
        }
    }

    pub fn is_admin(&self) -> bool {
        self.role == Role::Admin
    }
}

/// `Cookie` 머리글들에서 그 이름의 첫 값.
pub fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(k, _)| k.trim() == name)
        .map(|(_, v)| v.trim().to_string())
}

/// 로그인 쿠키(12시간).
pub fn pc_cookie(token: &str) -> HeaderValue {
    header_or_clear(format!(
        "{PC_COOKIE}={token}; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict"
    ))
}

/// 로그인 쿠키를 지우는 `Set-Cookie`.
pub fn clear_pc_cookie() -> HeaderValue {
    HeaderValue::from_static(CLEAR_PC)
}

/// 브라우저 번호 쿠키(400일).
pub fn bid_cookie(bid: &str) -> HeaderValue {
    header_or_clear(format!(
        "{BID_COOKIE}={bid}; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Strict"
    ))
}

/// 쿠키 글은 base64url·UUID라 늘 머리글 값이 돼요. 그래도 아니면 로그인 쿠키를 지우는 값으로 답해요.
fn header_or_clear(text: String) -> HeaderValue {
    HeaderValue::from_str(&text).unwrap_or_else(|_| clear_pc_cookie())
}

/// 새 PC 세션을 넣어요: (쿠키 글, `expires_at`). 기한은 지금 + 12시간이고 써도 늘지 않아요.
#[allow(clippy::too_many_arguments)]
pub fn issue_pc_session(
    tx: &Transaction,
    device_id: i64,
    role: Role,
    name: &str,
    gen: Option<&str>,
    home_store: Option<&str>,
    test: bool,
    now_ms: i64,
) -> rusqlite::Result<(String, i64)> {
    let token = ids::new_token("");
    let expires_at = now_ms + PC_SESSION_MS;
    tx.execute(
        "INSERT INTO sessions(token_hash, kind, scope, device_id, name, gen, role, home_store, test,
             created_at, last_used_at, expires_at)
         VALUES (?1, 'key', 'pc', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9)",
        params![
            ids::sha256_hex(token.as_bytes()),
            device_id,
            name,
            gen,
            role.as_str(),
            home_store,
            test,
            now_ms,
            expires_at,
        ],
    )?;
    Ok((token, expires_at))
}

/// 쿠키 글로 살아 있는 PC 세션을 찾아요. 모양이 틀리거나, 없거나, 끝났거나, 기한이 지났거나, 그 브라우저가
/// 승인된 PC 기기가 아니면 401 `unauthorized`. 찾아도 기한·'마지막으로 손댄 때'를 고치지 않아요(손댄 때는
/// `POST session/active`만 고쳐요. 자동 로그아웃은 문지기가 봐요).
pub fn find_pc_session(conn: &Connection, token: &str, now_ms: i64) -> Result<PcSession, ApiError> {
    let shaped = token.len() == TOKEN_LEN
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !shaped {
        return Err(unauthorized());
    }
    let row = conn
        .query_row(
            "SELECT s.session_id, s.device_id, s.role, s.name, s.gen, s.home_store, s.expires_at,
                    s.created_at, s.last_used_at, s.test
             FROM sessions s JOIN devices d ON d.device_id = s.device_id
             WHERE s.token_hash = ?1 AND s.kind = 'key' AND s.scope = 'pc' AND d.kind = 'pc'
               AND d.state = 'approved' AND s.ended_at IS NULL AND s.expires_at > ?2",
            params![ids::sha256_hex(token.as_bytes()), now_ms],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, i64>(8)?,
                    r.get::<_, bool>(9)?,
                ))
            },
        )
        .optional()?;
    let Some((
        session_id,
        device_id,
        role,
        name,
        gen,
        home_store,
        expires_at,
        created_at,
        used_at,
        test,
    )) = row
    else {
        return Err(unauthorized());
    };
    let role = match role.as_deref() {
        Some("office") => Role::Office,
        Some("staff") => Role::Staff,
        Some("admin") => Role::Admin,
        _ => return Err(unauthorized()),
    };
    let name = name.ok_or_else(unauthorized)?;
    let display = if role == Role::Admin {
        ADMIN_NAME.to_string()
    } else {
        work::display(conn, home_store.as_deref(), &name, None)?.0
    };
    Ok(PcSession {
        session_id,
        device_id,
        role,
        name,
        gen,
        home_store,
        test,
        display,
        expires_at,
        active_at: (used_at > created_at).then_some(used_at),
    })
}

/// `GET /pc/api/session`(약속 2-7). 직원 답에는 공개 주소·운영 알림이 없어요(판매 ① 약속 4-2). 모든 답에
/// `idle_logout`(그 역할의 자동 로그아웃을 켰는지: 관리자는 관리자 것, 개통실·직원은 개통실·직원 것, [설정] ⑨)과
/// `idle_minutes`(손대지 않는 시간, 분)가 있어요. `now`는 서버 시계의 지금이에요: 화면은 `expires_at - now`로 로그인이
/// 끝날 때까지 남은 시간을 세요(브라우저 시계가 서버와 달라도 '곧 끝나요' 알림이 틀리지 않게, 실무자 점검 SLIP-6 · UX-2).
pub async fn get(g: AnyGet, State(st): State<St>) -> ApiResult {
    let s = g.s;
    let idle_logout = if s.role == Role::Admin {
        st.settings.admin_idle_logout()
    } else {
        st.settings.office_staff_idle_logout()
    };
    let idle_minutes = st.settings.idle_logout_minutes();
    if s.role == Role::Staff {
        return Ok(Out(json!({
            "role": s.role.as_str(),
            "name": s.name,
            "display": s.display,
            "expires_at": s.expires_at,
            "now": st.clock.now_ms(),
            "server_version": crate::server_version(),
            "idle_logout": idle_logout,
            "idle_minutes": idle_minutes,
        })));
    }
    // 맨 위 줄의 `Ops` 알림이 새 값이 되게 먼저 읽어 둬요.
    st.ops.get().refresh().await;
    let mut list = notices(&st);
    list.extend(slip_notices(&st).await);
    Ok(Out(json!({
        "role": s.role.as_str(),
        "name": s.name,
        "display": s.display,
        "expires_at": s.expires_at,
        "now": st.clock.now_ms(),
        "server_version": crate::server_version(),
        "public_url": st.settings.public_url(),
        "notices": list,
        "idle_logout": idle_logout,
        "idle_minutes": idle_minutes,
    })))
}

/// `POST /pc/api/session/active`(약속 2-7): 화면이 '방금 손댔어요'를 알려요(로그인한 바로 뒤와, 틀이 떠 있을 때
/// 손대면 1분에 한 번까지. 30초 새로 고침은 알리지 않아요). 그 세션의 '마지막으로 손댄 때'를 지금으로 고치고
/// `{}`예요(만든 때보다 늘 뒤로 적어서, 알린 적 있는 세션인지를 이 칸으로 알아요). 서버의 자동 로그아웃(문지기)이
/// 이때부터 다시 세요. 누구나 되고 쓰기 멈춤에도 되지만, 그때는 DB에 아무것도 적지 않고 서버가 기억만 해 둬요
/// (`hold_ping`): 멈춤이 풀리면 문지기가 그때부터 세요(새 눈 점검 AUTH-1). 손 놓은 지 오래돼 끝난 세션은 문지기가
/// 먼저 401로 막아서 되살아나지 않아요. 문지기가 끊지 않는 쓰기 멈춤 중에도, 이미 손 놓은 지 오래된 세션의 알림은
/// 기억하지 않아요(멈춤이 풀리면 끊겨요).
pub async fn active(g: Result<AnyRead, ApiError>, State(st): State<St>, body: Body) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    drain(body, DRAIN_MAX).await;
    let (session_id, now) = (g.s.session_id, st.clock.now_ms());
    if st.mode.write_stop().is_none() {
        st.db
            .write(move |tx| {
                tx.execute(
                    "UPDATE sessions SET last_used_at = MAX(?1, created_at + 1)
                     WHERE session_id = ?2 AND ended_at IS NULL",
                    params![now, session_id],
                )?;
                Ok(())
            })
            .await?;
        drop_ping(&st, session_id);
    } else if !idle_past(&st, &g.s, now) {
        hold_ping(&st, session_id, now);
    }
    Ok(Out(json!({})))
}

/// 쓰기 멈춤 동안 그 세션이 마지막으로 알린 때(없으면 `None`).
pub fn held_ping(st: &St, session_id: i64) -> Option<i64> {
    pings(st).get(&session_id).copied()
}

/// 쓰기 멈춤 동안의 알림을 기억해요. 세션 기한(12시간)보다 오래된 기억은 이때 같이 버려요.
fn hold_ping(st: &St, session_id: i64, now: i64) {
    let mut pings = pings(st);
    pings.retain(|_, at| now.saturating_sub(*at) < PC_SESSION_MS);
    pings.insert(session_id, now);
}

/// 알림을 DB에 적었거나 세션이 끝났으면 기억을 버려요.
pub fn drop_ping(st: &St, session_id: i64) {
    pings(st).remove(&session_id);
}

fn pings(st: &St) -> MutexGuard<'_, HashMap<i64, i64>> {
    // 지도를 바꾸는 동안 panic 할 일이 없어서, 잠금이 망가졌어도 그대로 써요.
    st.pc_pings.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `POST /pc/api/logout`: 쿠키가 없어도 돼요. 살아 있는 PC 세션이면 끝내고 `{}` + 쿠키 지우기. 쓰기 멈춤의
/// 503에도 쿠키 지우기를 붙여요(DB는 그대로, 12시간 뒤 끝나요). `Origin` 403에는 붙이지 않아요.
pub async fn logout(
    g: Result<PcOpen, ApiError>,
    State(st): State<St>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let body = match pass(g, body).await {
        Ok((_, body)) => body,
        Err(e) => {
            let write_stop = e.status == 503;
            let mut res = e.into_response();
            if write_stop {
                res.headers_mut().append(SET_COOKIE, clear_pc_cookie());
            }
            return res;
        }
    };
    drain(body, DRAIN_MAX).await;
    if let Some(token) = cookie(&headers, PC_COOKIE) {
        let now = st.clock.now_ms();
        let ended = st
            .db
            .write(move |tx| match find_pc_session(tx, &token, now) {
                Ok(s) => Ok(key::end(tx, s.session_id, "logout", now)?),
                Err(e) if e.code == "unauthorized" => Ok(()),
                Err(e) => Err(e),
            })
            .await;
        if let Err(e) = ended {
            return e.into_response();
        }
    }
    let mut res = Out(json!({})).into_response();
    res.headers_mut().append(SET_COOKIE, clear_pc_cookie());
    res
}

fn unauthorized() -> ApiError {
    ApiError::of(Code::Unauthorized)
}
