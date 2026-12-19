//! PC 쿠키 세션(약속 0-2, 2-7, 2-8): 쿠키 이름과 `Set-Cookie` 글, 세션 만들기·찾기, `GET session`·`POST logout`.
//! 쿠키 글은 돌려주기만 하고 DB에는 SHA-256만 둬요. `PcSession`에는 쿠키 글이 없어요.

use super::gate::{pass, AnyGet, PcOpen};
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
    /// 기록과 화면의 표시 이름(`사무실(왕) 박시험`, 관리자는 `관리자`).
    pub display: String,
    pub expires_at: i64,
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
/// 승인된 PC 기기가 아니면 401 `unauthorized`. 찾아도 기한·'마지막으로 쓴 때'를 고치지 않아요.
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
            "SELECT s.session_id, s.device_id, s.role, s.name, s.gen, s.home_store, s.expires_at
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
                ))
            },
        )
        .optional()?;
    let Some((session_id, device_id, role, name, gen, home_store, expires_at)) = row else {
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
        display,
        expires_at,
    })
}

/// `GET /pc/api/session`(약속 2-7). 직원 답에는 공개 주소·운영 알림이 없어요(판매 ① 약속 4-2). 모든 답에
/// `idle_logout`(그 역할의 자동 로그아웃을 켰는지: 관리자는 관리자 것, 개통실·직원은 개통실·직원 것, [설정] ⑨)과
/// `idle_minutes`(손대지 않는 시간, 분)가 있어요.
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
        "server_version": crate::server_version(),
        "public_url": st.settings.public_url(),
        "notices": list,
        "idle_logout": idle_logout,
        "idle_minutes": idle_minutes,
    })))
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
