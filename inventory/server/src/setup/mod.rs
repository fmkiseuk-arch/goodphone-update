//! 설치 화면 47181(설계 11-1, 계획 3a Task 12·13): 가게 PC의 브라우저로만 여는 화면이에요(`127.0.0.1`). 화면
//! 파일은 exe 안에 넣어 두고(`include_str!`), 모든 답에 저장 금지·CSP·`nosniff`·`no-referrer`를 붙여요. 세션은
//! 메모리에만 있어서 다시 켜면 다시 로그인해요.

pub mod gate;
pub mod steps;

use crate::auth::lockout::{self, Surface};
use crate::door::{door_to_api, CallClass, DoorErr, DoorState};
use crate::error::{ApiError, Code};
use crate::http::scope;
use crate::ids;
use crate::pc::login::admin_wait;
use crate::St;
use axum::body::Bytes;
use axum::extract::{FromRef, RawQuery, State};
use axum::http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, LOCATION, REFERRER_POLICY, SET_COOKIE,
    X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{middleware, Json, Router};
use gate::{SetupGuard, SetupOpen, SETUP_COOKIE, SETUP_SESSION_MS};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex, PoisonError};
use tokio::net::TcpListener;

/// 47181의 모든 답에 붙는 CSP.
pub const SETUP_CSP: &str = "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";

const PAGE: &str = include_str!("page.html");
const SCRIPT: &str = include_str!("setup.js");
const STYLE: &str = include_str!("setup.css");

/// 관리자 비밀번호 글자 상한(넘으면 `bad_request`).
pub(crate) const PIN_MAX: usize = 64;
/// 관리자 비밀번호 칸이 비었을 때의 글(최종 점검 TEXT-5).
pub(crate) const PIN_EMPTY: &str = "관리자 비밀번호를 넣어 주세요";

/// 47181의 함께 쓰는 값: 들은 포트와 세션(`sha256(토큰)` → 끝나는 때).
pub struct SetupCtx {
    pub port: u16,
    sessions: Mutex<HashMap<String, i64>>,
}

impl SetupCtx {
    pub fn new(port: u16) -> SetupCtx {
        SetupCtx {
            port,
            sessions: Mutex::new(HashMap::new()),
        }
    }

    /// 새 세션(30분) → 쿠키에 넣을 토큰. 끝난 세션은 이때 치워요.
    pub fn new_session(&self, now_ms: i64) -> String {
        let token = ids::new_token("");
        let mut sessions = self.sessions.lock().unwrap_or_else(PoisonError::into_inner);
        sessions.retain(|_, expires_at| now_ms < *expires_at);
        sessions.insert(ids::sha256_hex(token.as_bytes()), now_ms + SETUP_SESSION_MS);
        token
    }

    /// 토큰의 세션이 아직 살아 있는지(써도 늘지 않아요).
    pub fn session_ok(&self, token: &str, now_ms: i64) -> bool {
        let hash = ids::sha256_hex(token.as_bytes());
        self.sessions
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&hash)
            .is_some_and(|expires_at| now_ms < *expires_at)
    }
}

/// 47181 처리기가 받는 상태.
#[derive(Clone)]
pub struct SetupApp {
    pub st: St,
    pub ctx: Arc<SetupCtx>,
}

/// 단계 처리기는 `State<St>`로 서버 상태만 받아요.
impl FromRef<SetupApp> for St {
    fn from_ref(app: &SetupApp) -> St {
        Arc::clone(&app.st)
    }
}

/// 47181의 길잡이(`port`는 들은 포트: `Host`·`Origin`을 이것과 견줘요).
pub fn router(st: St, port: u16) -> Router {
    let app = SetupApp {
        st,
        ctx: Arc::new(SetupCtx::new(port)),
    };
    Router::new()
        .route("/", get(page))
        .route("/setup.js", get(script))
        .route("/setup.css", get(style))
        .route("/setup/api/login", post(login))
        .route("/setup/api/state", get(steps::state))
        .route("/setup/api/ping", get(ping))
        .route("/setup/api/connect", post(steps::connect))
        .route("/setup/api/claim", post(steps::claim))
        .route("/setup/api/restore/list", post(steps::restore_list))
        .route("/setup/api/restore/start", post(steps::restore_start))
        .route("/setup/api/restore/progress", get(steps::restore_progress))
        .route("/setup/api/public-url", post(steps::public_url))
        .route("/setup/api/probe", post(steps::probe))
        .route("/setup/api/checks", get(steps::checks))
        .route("/setup/api/finish", post(steps::finish))
        .route("/setup/api/status", get(steps::status))
        .route("/setup/api/update-now", post(steps::update_now))
        .route("/setup/api/big-part-check", post(steps::big_part_check))
        .route("/setup/api/move", post(steps::move_mode))
        .fallback(scope::not_found)
        .method_not_allowed_fallback(scope::method_not_allowed)
        .layer(middleware::from_fn_with_state(app.clone(), gate::front))
        .layer(middleware::map_response(safety_headers))
        .with_state(app)
}

/// `listener`에서 설치 화면을 받아요. `shutdown`이 끝나면 새 연결을 그만 받고 처리 중인 요청을 마친 뒤 돌아와요.
pub async fn serve_setup(
    st: St,
    listener: TcpListener,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> io::Result<()> {
    let port = listener.local_addr()?.port();
    axum::serve(
        listener,
        router(st, port).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown)
    .await
}

/// 맨 바깥 층: 길잡이가 스스로 낸 답(404·405·403 등)까지 모든 답에 붙여요.
async fn safety_headers(mut res: Response) -> Response {
    let headers = res.headers_mut();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(SETUP_CSP));
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    res
}

fn file(content_type: &'static str, body: &'static str) -> Response {
    (
        [(CONTENT_TYPE, HeaderValue::from_static(content_type))],
        body,
    )
        .into_response()
}

/// 세션 쿠키 `gp_setup=<토큰>; HttpOnly; SameSite=Strict; Path=/`.
pub(crate) fn session_cookie(token: &str) -> Option<HeaderValue> {
    HeaderValue::from_str(&format!(
        "{SETUP_COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/"
    ))
    .ok()
}

/// 주소 뒤 `?`의 `k.` 값(첫 것). 설치.cmd 메뉴 2가 여는 꼴이에요(`install::setup_url`). 옛 꼴 `k=`도 받아요.
fn query_key(query: Option<&str>) -> Option<&str> {
    query?
        .split('&')
        .find_map(|pair| pair.strip_prefix("k.").or_else(|| pair.strip_prefix("k=")))
        .filter(|k| !k.is_empty())
}

/// `GET /`: 화면. `?k.<한 번 열쇠>`가 맞으면 세션 쿠키를 주고 303 `Location: /`(주소에서 열쇠를 지워요).
async fn page(_g: SetupOpen, State(app): State<SetupApp>, RawQuery(query): RawQuery) -> Response {
    if let Some(key) = query_key(query.as_deref()) {
        // 열쇠의 끝나는 때는 설치.cmd가 PC 시계로 적어서 PC 시계로 견줘요(구글로 고친 서버 시계로 견주면 PC 시계가 10분 넘게
        // 늦을 때 새 열쇠도 늘 지난 것이 돼요. 설치 전 점검 OPSSAFE-7). 세션은 서버 시계예요.
        if gate::take_one_time_key(&app.st.cfg, key, app.st.clock.pc_now_ms()) {
            let token = app.ctx.new_session(app.st.clock.now_ms());
            app.st
                .log
                .line("setup_login", &[("by", "one_time_key".to_string())]);
            let mut res = StatusCode::SEE_OTHER.into_response();
            res.headers_mut()
                .insert(LOCATION, HeaderValue::from_static("/"));
            if let Some(c) = session_cookie(&token) {
                res.headers_mut().insert(SET_COOKIE, c);
            }
            return res;
        }
        app.st.log.line("setup_key_refused", &[]);
    }
    file("text/html; charset=utf-8", PAGE)
}

async fn script(_g: SetupOpen) -> Response {
    file("text/javascript; charset=utf-8", SCRIPT)
}

async fn style(_g: SetupOpen) -> Response {
    file("text/css; charset=utf-8", STYLE)
}

/// 출퇴근 연결 키가 달라 설치 화면 관리자 로그인이 안 될 때의 글.
const SETUP_BAD_KEY: &str = "출퇴근 연결 키가 달라 관리자 로그인이 안 돼요. 설치.cmd를 관리자 권한으로 실행해 2(연결 다시 하기)를 고르면 설치 화면이 비밀번호 없이 열려요";

/// 설치 화면 로그인이 서버의 관리자 한도에 막혔을 때의 글: 남은 분과 비밀번호 없이 여는 길(새 눈 MSEAMSRV-1: 밖의 새
/// 브라우저가 틀려도 막히는데, '조금 뒤에'만 나와 얼마나 기다릴지도 다른 길도 몰랐어요).
fn setup_locked_text(secs: u64) -> String {
    format!(
        "관리자 비밀번호가 여러 번 틀려서 {}분 동안 막혔어요. 기다리기 어려우면 설치.cmd를 관리자 권한으로 실행해 2(연결 다시 하기)를 고르면 설치 화면이 비밀번호 없이 열려요",
        secs.div_ceil(60).max(1)
    )
}

/// 설치 화면 로그인의 틀림을 세는 브라우저 번호와 주소(이 화면은 서버 PC에서만 열려요).
const SETUP_DEVICE_KEY: &str = "setup";
const SETUP_IP: &str = "127.0.0.1";
/// 설치 화면 세션의 길([이 PC를 재고 서버로] · 되살리기 목록 · [큰 조각 시험])의 틀림을 세는 브라우저 번호. 로그인
/// (`setup`)과 따로 적어서 PC의 새 브라우저 몫 · 주소 몫에 세지 않아요(4차 점검 B2-login-1: 첫 설치 날 ②에서 네 번
/// 틀리면 사장님의 첫 PC 관리자 로그인이 한 시간 막혔어요). 모두의 10번에는 그대로 세요.
pub(crate) const SETUP_STEP_KEY: &str = "setup-step";

/// `POST /setup/api/login {admin_pin}`: 입구 `admin`(판 번호 없이, 사람이 기다림)이 맞다고 하면 세션 쿠키.
/// 거절은 입구 답 그대로(`bad_credentials`·`weak_admin_pin`·`login_locked`·`attendance_down`). 입구로 보내기 전에
/// PC 관리자 로그인과 같은 막힘을 보고 틀림을 같이 세요(2차 점검 MSEAMSRV-1: 세지 않아 서버 PC에서 열한 번 틀리면
/// 입구가 관리자 비밀번호를 한 시간 막았어요). 설치 화면은 관리자로 승인된 브라우저가 아니라 새 브라우저 몫으로 세요.
async fn login(
    _g: SetupOpen,
    State(app): State<SetupApp>,
    body: Bytes,
) -> Result<Response, ApiError> {
    let v: Value = serde_json::from_slice(&body).map_err(|_| ApiError::of(Code::BadRequest))?;
    let pin = v
        .get("admin_pin")
        .and_then(Value::as_str)
        // 빈칸뿐인 값은 입구가 `bad_request`로 답하니 보내지 않아요(점검 DOOR-5).
        .filter(|p| !crate::limits::gateway_blank(p) && p.len() <= PIN_MAX)
        .ok_or_else(|| ApiError::of(Code::BadRequest).msg(PIN_EMPTY))?
        .to_string();
    let st = &app.st;
    let turn = lockout::login_turn(st, SETUP_IP, lockout::ADMIN_WHO).await;
    let now = st.clock.now_ms();
    let wait = st
        .db
        .read(move |c| Ok(admin_wait(c, SETUP_DEVICE_KEY, SETUP_IP, now)?))
        .await?;
    if let Some((secs, _)) = wait {
        st.log
            .line("setup_login", &[("result", "login_locked".to_string())]);
        return Err(ApiError::of(Code::LoginLocked)
            .retry_after(secs)
            .msg(setup_locked_text(secs)));
    }
    if let Err(e) = st
        .door
        .call_without_epoch("admin", json!({ "pin": pin }), CallClass::Person)
        .await
    {
        if lockout::is_counted(&e) {
            let now = st.clock.now_ms();
            let alerts = st
                .db
                .write(move |tx| {
                    Ok(lockout::record_failure(
                        tx,
                        lockout::ADMIN_WHO,
                        SETUP_DEVICE_KEY,
                        SETUP_IP,
                        Surface::Pc,
                        now,
                    )?)
                })
                .await?;
            drop(turn);
            lockout::send_alerts(st, alerts);
        }
        let err = match &e {
            // 2차 점검 MSEAMSRV-3: 키가 달라지면 입구가 관리자 비밀번호를 받지 않아요. '관리자에게 알려 주세요'
            // 대신 비밀번호 없이 여는 길을 말해요(코드와 상태 503은 그대로).
            DoorErr::Down(DoorState::BadKey) => {
                ApiError::of(Code::AttendanceDown).msg(SETUP_BAD_KEY)
            }
            _ => door_to_api(&e),
        };
        st.log
            .line("setup_login", &[("result", err.code.to_string())]);
        return Err(err);
    }
    st.db
        .write(|tx| Ok(lockout::clear_pair(tx, lockout::ADMIN_WHO, SETUP_DEVICE_KEY)?))
        .await?;
    drop(turn);
    let token = app.ctx.new_session(st.clock.now_ms());
    st.log
        .line("setup_login", &[("by", "admin_pin".to_string())]);
    let mut res = Json(json!({})).into_response();
    if let Some(c) = session_cookie(&token) {
        res.headers_mut().insert(SET_COOKIE, c);
    }
    Ok(res)
}

/// `GET /setup/api/ping`: 세션 확인용(`{}`).
async fn ping(_g: SetupGuard) -> Json<Value> {
    Json(json!({}))
}
