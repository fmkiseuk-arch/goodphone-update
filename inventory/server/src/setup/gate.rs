//! 설치 화면 47181의 문지기(설계 11-1·11-6, 계획 3a Task 12). 47181은 그 PC 안(127.0.0.1)에서만 받고 터널로는
//! 나가지 않아요. 그래도 브라우저를 통한 공격(DNS 다시 묶기·다른 사이트의 폼)을 막으려고 차례대로 봐요: `Host`가
//! 정확히 `127.0.0.1:<포트>`·`localhost:<포트>` → 전달 머리글이 하나도 없음(터널·프록시를 거친 요청이 아님) →
//! 바꾸는 요청이면 `Origin`이 하나이고 `http://<Host>`와 같음 → 설치가 끝났으면 세션(관리자 비밀번호나 한 번 열쇠).

use super::SetupApp;
use crate::config::{write_whole_file, ServerConfig};
use crate::error::{ApiError, Code};
use crate::ids;
use crate::ops::setup_done_at;
use crate::pc::session::cookie;
use axum::extract::{FromRequestParts, Request, State};
use axum::http::header::{HOST, ORIGIN};
use axum::http::request::Parts;
use axum::http::{HeaderMap, Method};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use std::io;
use std::path::PathBuf;

/// 설치 화면 세션 쿠키 이름(http라서 `__Host-`·`Secure`를 못 써요).
pub const SETUP_COOKIE: &str = "gp_setup";
/// 설치 화면 세션의 길이(30분, 써도 늘지 않아요).
pub const SETUP_SESSION_MS: i64 = 1_800_000;
/// 한 번 열쇠의 길이(10분).
pub const SETUP_KEY_MS: i64 = 600_000;
/// 하나라도 있으면 거절하는 전달 머리글(터널·프록시를 거친 요청).
pub const FORWARD_HEADERS: [&str; 9] = [
    "cf-connecting-ip",
    "cf-ray",
    "cf-ipcountry",
    "cf-visitor",
    "cdn-loop",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "forwarded",
];

/// 하나뿐인 머리글의 글. 없거나 둘 이상이거나 글이 아니면 `None`.
fn single(headers: &HeaderMap, name: axum::http::HeaderName) -> Option<&str> {
    let mut all = headers.get_all(name).iter();
    match (all.next(), all.next()) {
        (Some(v), None) => v.to_str().ok(),
        _ => None,
    }
}

/// `Host`가 하나이고 정확히 `127.0.0.1:<port>` 또는 `localhost:<port>`인지.
pub fn host_ok(headers: &HeaderMap, port: u16) -> bool {
    single(headers, HOST)
        .is_some_and(|h| h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"))
}

/// `Origin`이 하나이고 `"http://" + Host`와 같은지(`Host`도 맞아야 해요).
pub fn origin_ok(headers: &HeaderMap, port: u16) -> bool {
    if !host_ok(headers, port) {
        return false;
    }
    match (single(headers, HOST), single(headers, ORIGIN)) {
        (Some(host), Some(origin)) => origin == format!("http://{host}"),
        _ => false,
    }
}

/// 전달 머리글이 하나라도 있는지.
pub fn forwarded(headers: &HeaderMap) -> bool {
    FORWARD_HEADERS.iter().any(|h| headers.contains_key(*h))
}

/// 한 번 열쇠 파일 `<D>/setup-key.json`(`{"hash":<sha256 16진수>,"expires_at":<ms>}`).
pub fn one_time_key_file(cfg: &ServerConfig) -> PathBuf {
    cfg.data_dir.join("setup-key.json")
}

/// 새 한 번 열쇠를 만들어 그 해시와 끝나는 때(지금 + 10분)를 파일에 써요 → 열쇠 글(43자). 열쇠 글은 파일·로그에
/// 남기지 않아요.
pub fn write_one_time_key(cfg: &ServerConfig, now_ms: i64) -> io::Result<String> {
    let key = ids::new_token("");
    std::fs::create_dir_all(&cfg.data_dir)?;
    let v = json!({"hash": ids::sha256_hex(key.as_bytes()), "expires_at": now_ms + SETUP_KEY_MS});
    write_whole_file(&one_time_key_file(cfg), &v.to_string())?;
    Ok(key)
}

/// 한 번 열쇠를 써요: 파일의 해시와 같은 시간 비교로 맞고 아직이면 파일을 지우고 참(지우지 못하면 거짓). 기한이
/// 지났으면(또는 파일이 깨졌으면) 파일을 지우고 거짓. 틀린 열쇠면 파일을 그대로 두고 거짓.
pub fn take_one_time_key(cfg: &ServerConfig, key: &str, now_ms: i64) -> bool {
    let path = one_time_key_file(cfg);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return false;
    };
    let stored: Option<(String, i64)> = serde_json::from_str::<Value>(&text).ok().and_then(|v| {
        Some((
            v.get("hash")?.as_str()?.to_string(),
            v.get("expires_at")?.as_i64()?,
        ))
    });
    let Some((hash, expires_at)) = stored else {
        let _ = std::fs::remove_file(&path);
        return false;
    };
    if now_ms >= expires_at {
        let _ = std::fs::remove_file(&path);
        return false;
    }
    let given = ids::sha256_hex(key.as_bytes());
    if !ids::ct_eq(given.as_bytes(), hash.as_bytes()) {
        return false;
    }
    std::fs::remove_file(&path).is_ok()
}

/// 맨 앞 층(모든 요청, 없는 주소 포함): `Host`가 틀리거나 전달 머리글이 있으면 403 `forbidden`.
pub async fn front(State(app): State<SetupApp>, req: Request, next: Next) -> Response {
    if !host_ok(req.headers(), app.ctx.port) || forwarded(req.headers()) {
        return ApiError::of(Code::Forbidden).into_response();
    }
    next.run(req).await
}

/// GET·HEAD 말고는 바꾸는 요청이에요.
fn changes(method: &Method) -> bool {
    !matches!(*method, Method::GET | Method::HEAD)
}

/// 세션을 보지 않는 문지기(화면 파일, `login`, `state`): (맨 앞 층의 `Host`·전달 머리글 다음) 바꾸는 요청이면
/// `Origin`.
pub struct SetupOpen;

impl FromRequestParts<SetupApp> for SetupOpen {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, app: &SetupApp) -> Result<SetupOpen, ApiError> {
        if !host_ok(&parts.headers, app.ctx.port) || forwarded(&parts.headers) {
            return Err(ApiError::of(Code::Forbidden));
        }
        if changes(&parts.method) && !origin_ok(&parts.headers, app.ctx.port) {
            return Err(ApiError::of(Code::BadOrigin));
        }
        Ok(SetupOpen)
    }
}

/// 설치 화면 단계의 문지기: `SetupOpen`의 차례 → 설치가 끝났으면 세션(없거나 지났으면 401 `unauthorized`).
pub struct SetupGuard;

impl FromRequestParts<SetupApp> for SetupGuard {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, app: &SetupApp) -> Result<SetupGuard, ApiError> {
        SetupOpen::from_request_parts(parts, app).await?;
        if setup_done_at(&app.st.cfg).is_some() && !has_session(&parts.headers, app) {
            return Err(ApiError::of(Code::Unauthorized));
        }
        Ok(SetupGuard)
    }
}

/// 쿠키의 세션이 아직 살아 있는지.
pub fn has_session(headers: &HeaderMap, app: &SetupApp) -> bool {
    cookie(headers, SETUP_COOKIE)
        .is_some_and(|token| app.ctx.session_ok(&token, app.st.clock.now_ms()))
}
