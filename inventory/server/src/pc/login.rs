//! PC 로그인(약속 2-8, 설계 4-4): `POST login`·`POST login/wait`, 브라우저 번호 쿠키, (브라우저, 사람) 짝,
//! 새 브라우저 알림. 비밀번호는 입구에 넘기기만 하고 어디에도 남기지 않아요. 입구는 트랜잭션 밖에서 부르고,
//! 로그인 차례(`LoginTurn`)는 틀림 남기기·지우기가 끝날 때까지 쥐어요(1A `auth/login.rs`와 같은 모양).

use super::gate::{pass, PcOpen};
use super::record::record;
use super::session::{bid_cookie, cookie, issue_pc_session, pc_cookie, ADMIN_NAME, BID_COOKIE};
use crate::auth::key::{self, role_of};
use crate::auth::lockout::{self, Surface};
use crate::door::{door_to_api, CallClass, DoorErr, DoorPerson};
use crate::error::{ApiError, Code};
use crate::events::{Actor, Role, PC_LOGIN};
use crate::http::gate::client_ip;
use crate::http::scope::{ApiJson, Out};
use crate::ids;
use crate::limits::{gateway_blank, gateway_name_len, NAME_MAX, WAIT_TICKET_MS};
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::{ConnectInfo, State};
use axum::http::header::{SET_COOKIE, USER_AGENT};
use axum::http::{HeaderMap, HeaderValue};
use axum::response::{IntoResponse, Response};
use axum::Extension;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::net::SocketAddr;

/// 비밀번호 칸의 글자 수 한도(입구로 넘기기 전에 보는 모양).
const PIN_MAX: usize = 60;
/// 대기표의 앞머리(약속 4-1).
const WAIT_PREFIX: &str = "gw1_";
const WAIT_MESSAGE: &str = "관리자 승인을 기다리고 있어요";
/// 개통실 · 직원 칸에 이름 '관리자'를 넣었을 때의 글(3차 점검 A3-auth-4).
const ADMIN_WORD_MESSAGE: &str = "관리자는 위의 [관리자]를 골라 관리자 비밀번호로 로그인해요";

/// 새로 연 PC 세션. 쿠키 글이 들어 있어서 `Debug`를 만들지 않아요.
pub struct Started {
    pub token: String,
    pub expires_at: i64,
    /// 그 브라우저 줄의 첫 `pc_login`인지(새 브라우저 알림).
    pub first: bool,
}

/// 트랜잭션 안에서 고른 답.
enum Decided {
    Started {
        started: Started,
        role: Role,
        name: String,
    },
    /// `alert`: 브라우저가 이번에 새로 승인 대기에 들어갔으면 그 사람 이름(답 뒤에 `device_wait`).
    Wait {
        ticket: String,
        alert: Option<String>,
    },
    Pending,
    Refused(ApiError),
}

/// HTTP 답이 될 것: 세션을 열었으면 쿠키도 붙여요.
enum Answer {
    Session { body: Value, token: String },
    Plain(Value),
}

/// `POST /pc/api/login`. 모든 답에 새로 만든 브라우저 번호 쿠키를 붙여요.
pub async fn login(
    g: Result<PcOpen, ApiError>,
    State(st): State<St>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let (bid, set_bid) = ensure_bid(&headers);
    let result = login_answer(g, &st, peer, &headers, body, bid).await;
    respond(result, set_bid)
}

/// `POST /pc/api/login/wait` `{wait_ticket}`.
pub async fn wait(
    g: Result<PcOpen, ApiError>,
    State(st): State<St>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let (_, set_bid) = ensure_bid(&headers);
    let result = wait_answer(g, &st, body).await;
    respond(result, set_bid)
}

fn respond(result: Result<Answer, ApiError>, set_bid: Option<HeaderValue>) -> Response {
    let mut res = match result {
        Ok(Answer::Session { body, token }) => {
            let mut res = Out(body).into_response();
            res.headers_mut().append(SET_COOKIE, pc_cookie(&token));
            res
        }
        Ok(Answer::Plain(body)) => Out(body).into_response(),
        Err(e) => e.into_response(),
    };
    if let Some(set_bid) = set_bid {
        res.headers_mut().append(SET_COOKIE, set_bid);
    }
    res
}

async fn login_answer(
    g: Result<PcOpen, ApiError>,
    st: &St,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: &HeaderMap,
    body: Body,
    bid: String,
) -> Result<Answer, ApiError> {
    let (_, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let Some(Extension(ConnectInfo(peer))) = peer else {
        return Err(ApiError::of(Code::Internal));
    };
    let ip = client_ip(headers, peer, st.cfg.trust_cf_ip);
    let label = browser_label(headers.get(USER_AGENT).and_then(|v| v.to_str().ok()));
    match v.get("as").and_then(Value::as_str) {
        Some("office") => person_login(st, &v, ip, bid, label, Role::Office).await,
        Some("staff") => person_login(st, &v, ip, bid, label, Role::Staff).await,
        Some("admin") => admin(st, &v, ip, bid, label).await,
        _ => Err(bad("as")),
    }
}

/// 관리자 로그인(약속 2-8, 설계 4-4): 입구로 보내기 전의 막힘(`admin_wait`) → 입구 `admin` → 맞으면 그 브라우저 줄을
/// 승인하고 세션. 브라우저 승인은 없고 새 브라우저면 알림만 가요.
async fn admin(
    st: &St,
    v: &Value,
    ip: String,
    bid: String,
    label: Option<String>,
) -> Result<Answer, ApiError> {
    let pin = read_pin(v)?;
    let turn = lockout::login_turn(st, &ip, lockout::ADMIN_WHO).await;
    let now = st.clock.now_ms();
    let (d, i) = (bid.clone(), ip.clone());
    let wait = st
        .db
        .read(move |c| Ok(admin_wait(c, &d, &i, now)?))
        .await?;
    if let Some((secs, scope)) = wait {
        let e = ApiError::of(Code::LoginLocked).retry_after(secs);
        return Err(match scope {
            Some(scope) => e.with("scope", json!(scope)),
            None => e,
        });
    }
    if let Err(e) = st
        .door
        .call("admin", json!({ "pin": pin }), CallClass::Person)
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
                        &bid,
                        &ip,
                        Surface::Pc,
                        now,
                    )?)
                })
                .await?;
            drop(turn);
            lockout::send_alerts(st, alerts);
        }
        return Err(door_to_api(&e));
    }
    let now = st.clock.now_ms();
    let decided = st
        .db
        .write(move |tx| {
            lockout::clear_pair(tx, lockout::ADMIN_WHO, &bid)?;
            let (device_id, _, _) = pc_device(tx, &bid, ADMIN_NAME, label.as_deref(), now)?;
            tx.execute(
                "UPDATE devices SET state = 'approved', approved_by = ?1 WHERE device_id = ?2",
                params![ADMIN_NAME, device_id],
            )?;
            let actor = Actor {
                name: Some(ADMIN_NAME.to_string()),
                gen: None,
                role: Role::Admin,
                display: Some(ADMIN_NAME.to_string()),
                device_id: Some(device_id),
            };
            let started = start_session(tx, device_id, &actor, None, false, now)?;
            Ok(Decided::Started {
                started,
                role: Role::Admin,
                name: ADMIN_NAME.to_string(),
            })
        })
        .await?;
    drop(turn);
    answer(st, decided)
}

/// 관리자 비밀번호를 입구로 보내기 전에 보는 막힘 → (남은 초, 막힌 까닭 `scope`). 차례: (관리자, 브라우저) 짝
/// 잠금과 1A의 주소 잠금 → 모든 곳을 합친 1시간 10번(`admin_all_locked`) → 관리자로 승인된 적이 있는 브라우저는 그
/// 브라우저가 스스로 틀린 것만 세는 1시간 5번, 아니면 주소 한도(1시간 5번, 계획에서 정함)와 새 브라우저 모두의
/// 한도(1시간 4번). 승인된 브라우저는 주소 한도와 새 브라우저 한도를 보지 않아서, 남이 틀려 그 한도가 차도 사장님이
/// 쓰던 브라우저로는 들어가요. 그 브라우저가 스스로 막힐 만큼 틀리지 않았는데 막혔으면 까닭을 돌려 화면이 말하게
/// 해요: 모두의 10번이면 `all`(새 눈 MFLOWADMIN-2: 어느 브라우저로도 안 돼요), 새 브라우저가 주소 한도나 새 브라우저
/// 한도에 막혔으면 `new_browser`(2차 점검 MFLOWADMIN-2: 전에 쓰던 브라우저로는 돼요). 설치 화면 로그인도 브라우저
/// 번호 `setup`으로 같이 써요.
pub(crate) fn admin_wait(
    conn: &Connection,
    bid: &str,
    ip: &str,
    now_ms: i64,
) -> rusqlite::Result<Option<(u64, Option<&'static str>)>> {
    let pair = lockout::locked(conn, lockout::ADMIN_WHO, bid, ip, now_ms)?;
    let all = admin_all_locked(conn, now_ms)?;
    let approved = admin_browser_approved(conn, bid)?;
    let caps = if approved {
        admin_own_locked(conn, bid, now_ms)?
    } else {
        admin_ip_locked(conn, ip, now_ms)?.max(admin_new_locked(conn, now_ms)?)
    };
    let scope = if pair.is_some() || (approved && caps.is_some()) {
        None
    } else if all.is_some() {
        Some("all")
    } else if caps.is_some() {
        Some("new_browser")
    } else {
        None
    };
    Ok(pair.max(all).max(caps).map(|secs| (secs, scope)))
}

/// 관리자 비밀번호를 받아 입구로 보내는 로그인 밖의 길(PC [장부 연결] · [열쇠 다시 받기] · [열쇠 맡기기], 설치 화면의
/// [이 PC를 재고 서버로] · 되살리기 목록)도 로그인과 같은 셈으로 지나게 해요(3차 점검 A3-auth-2): 관리자 로그인 차례를
/// 쥐고 → 막혔으면(`admin_wait`) 입구에 묻지 않고 429 `login_locked`(`scope`) → 입구(`call`) → 세는 틀림
/// (`bad_admin_pin`)이면 그 브라우저 번호(`device_key`) · 주소로 틀림 한 줄. 입구는 이 길들의 틀림도 로그인과 한 창에서
/// 세서, 서버가 세지 않으면 서버 셈이 9~10번일 때 이 길의 틀림이 입구의 열한 번째가 됐어요. 입구의 답은 그대로
/// 돌려줘서 부르는 곳이 전처럼 고쳐 써요. 비밀번호는 여기에 오지 않아요(`call` 안에만 있어요). 차례는 관리자 칸만 쥐어요
/// (`lockout::admin_turn`: 주소 칸까지 쥐면 입구를 부르는 동안 같은 주소의 모든 로그인이 기다렸어요, 새 눈 검토).
pub(crate) async fn admin_pin_call<T>(
    st: &St,
    device_key: &str,
    ip: &str,
    call: impl std::future::Future<Output = Result<T, DoorErr>>,
) -> Result<Result<T, DoorErr>, ApiError> {
    pin_call(st, device_key, ip, false, call).await
}

/// 설치 화면 세션의 `admin_pin_call`([이 PC를 재고 서버로] · 되살리기 · [큰 조각 시험]): 막힘은 `setup_pin_wait`로 봐요.
pub(crate) async fn setup_pin_call<T>(
    st: &St,
    device_key: &str,
    ip: &str,
    call: impl std::future::Future<Output = Result<T, DoorErr>>,
) -> Result<Result<T, DoorErr>, ApiError> {
    pin_call(st, device_key, ip, true, call).await
}

async fn pin_call<T>(
    st: &St,
    device_key: &str,
    ip: &str,
    setup: bool,
    call: impl std::future::Future<Output = Result<T, DoorErr>>,
) -> Result<Result<T, DoorErr>, ApiError> {
    let turn = lockout::admin_turn(st).await;
    let now = st.clock.now_ms();
    let (d, i) = (device_key.to_string(), ip.to_string());
    let wait = st
        .db
        .read(move |c| {
            Ok(if setup {
                setup_pin_wait(c, &d, &i, now)?
            } else {
                admin_wait(c, &d, &i, now)?
            })
        })
        .await?;
    if let Some((secs, scope)) = wait {
        return Err(pin_locked(secs, scope));
    }
    let out = call.await;
    if let Err(e) = &out {
        if lockout::is_counted(e) {
            let now = st.clock.now_ms();
            let (d, i) = (device_key.to_string(), ip.to_string());
            let alerts = st
                .db
                .write(move |tx| {
                    Ok(lockout::record_failure(
                        tx,
                        lockout::ADMIN_WHO,
                        &d,
                        &i,
                        Surface::Pc,
                        now,
                    )?)
                })
                .await?;
            drop(turn);
            lockout::send_alerts(st, alerts);
        }
    }
    Ok(out)
}

/// 설치 화면 세션(이미 믿는 자리: 설치 화면 로그인이나 설치.cmd 2로 열어요)이 관리자 비밀번호를 입구로 보내기 전에 보는
/// 막힘: (관리자, 설치 화면 세션) 짝 잠금과 1A의 주소 잠금, 모든 곳을 합친 1시간 10번만 봐요. 새 브라우저 몫(1시간 4번)은 보지
/// 않아요(새 눈 검토: 그 몫으로 막으니 설치 중 네 번 틀리거나 밖의 새 브라우저가 네 번 틀려도 claim · 되살리기가 한 시간
/// 막혔고, 설치.cmd 2로 열어도 그대로였어요). 모두의 10번이 입구의 열한 번째를 막아요. 틀림은 `SETUP_STEP_KEY`로 적어서
/// 새 브라우저 몫 · 주소 몫에도 세지 않아요(4차 점검 B2-login-1). 그 키의 짝 잠금(10분 5번)과 모두의 10번만 봐요.
fn setup_pin_wait(
    conn: &Connection,
    bid: &str,
    ip: &str,
    now_ms: i64,
) -> rusqlite::Result<Option<(u64, Option<&'static str>)>> {
    let pair = lockout::locked(conn, lockout::ADMIN_WHO, bid, ip, now_ms)?;
    let all = admin_all_locked(conn, now_ms)?;
    let scope = if pair.is_none() && all.is_some() {
        Some("all")
    } else {
        None
    };
    Ok(pair.max(all).map(|secs| (secs, scope)))
}

/// 관리자 비밀번호 길(장부 · 열쇠 · 설치 화면)이 막혔을 때의 429: 남은 분과 까닭을 글로 말해요. [설정]의 장부 · 열쇠 칸과
/// 설치 화면은 서버 글을 그대로 보여 줘서, 기본 글('조금 뒤에')로는 얼마나 기다릴지 몰랐어요(새 눈 검토, 설치 화면 로그인의
/// 새 눈 MSEAMSRV-1과 같은 까닭).
fn pin_locked(secs: u64, scope: Option<&'static str>) -> ApiError {
    let min = secs.div_ceil(60).max(1);
    let text = match scope {
        Some("all") => format!(
            "여러 곳에서 관리자 비밀번호가 여러 번 틀려서 모든 곳(관리자 로그인 · 장부 · 열쇠 · 설치 화면)에서 {min}분 동안 막혔어요"
        ),
        Some(_) => format!(
            "관리자 비밀번호가 여러 번 틀려서 처음 쓰는 브라우저는 {min}분 동안 막혔어요. 전에 관리자로 로그인한 브라우저에서 해 주세요"
        ),
        None => format!("관리자 비밀번호가 여러 번 틀려서 {min}분 동안 막혔어요"),
    };
    let e = ApiError::of(Code::LoginLocked).retry_after(secs).msg(text);
    match scope {
        Some(scope) => e.with("scope", json!(scope)),
        None => e,
    }
}

/// PC 관리자 세션이 `admin_pin_call`에 넘길 (브라우저 번호, 접속 주소): 그 세션 기기의 `install_id`(로그인한 브라우저
/// 번호)와 `client_ip`예요.
pub(crate) async fn admin_place(
    st: &St,
    device_id: i64,
    headers: &HeaderMap,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
) -> Result<(String, String), ApiError> {
    let Some(Extension(ConnectInfo(peer))) = peer else {
        return Err(ApiError::of(Code::Internal));
    };
    let ip = client_ip(headers, peer, st.cfg.trust_cf_ip);
    let bid: String = st
        .db
        .read(move |c| {
            Ok(c.query_row(
                "SELECT install_id FROM devices WHERE device_id = ?1",
                [device_id],
                |r| r.get(0),
            )?)
        })
        .await?;
    Ok((bid, ip))
}

/// 서버를 거쳐 입구로 간 관리자 틀림을 모두 합쳐(어느 브라우저 · 주소 · 설치 화면이든) 1시간에 둘 수 있는 수(2차
/// 점검 MFLOWADMIN-1 · MSEC-1 · MTEST-1 · MSEAMSRV-1): 입구는 1시간 창의 열한 번째 틀림에서 관리자 비밀번호를 1시간
/// 막아요(백업 · 열쇠 · 장부도 같이). 승인된 브라우저마다 다섯 번이라 승인된 브라우저 둘(새 브라우저 다섯 번 +
/// 다섯 번 + 한 번)이면 거기에 닿았어요. 열 번이 차면 맞는 비밀번호도 가장 이른 틀림이 창을 벗어날 때까지 기다려요
/// (보냈다가 틀리면 열한 번째라서요).
pub const ADMIN_ALL_N: i64 = 10;

/// 지난 1시간의 관리자 틀림(어디서든)이 10개 이상이면, 늦은 것부터 10번째 줄이 창을 벗어날 때까지 남은 초(올림, 1 이상).
fn admin_all_locked(conn: &Connection, now_ms: i64) -> rusqlite::Result<Option<u64>> {
    let nth: Option<i64> = conn
        .query_row(
            "SELECT at FROM login_failures
             WHERE who = ?1 AND deleted = 0 AND at > ?2
             ORDER BY at DESC LIMIT 1 OFFSET ?3",
            params![lockout::ADMIN_WHO, now_ms - ADMIN_IP_MS, ADMIN_ALL_N - 1],
            |r| r.get(0),
        )
        .optional()?;
    Ok(nth
        .and_then(|at| u64::try_from(at + ADMIN_IP_MS - now_ms).ok())
        .filter(|&ms| ms > 0)
        .map(|ms| ms.div_ceil(1000)))
}

/// 한 주소가 지난 1시간에 입구로 보낼 수 있는 `bad_admin_pin` 수 **[계획에서 정함]**(설계 4-4): 입구의 '1시간
/// 10번' 막힘은 새어 나간 공유 키로 입구를 바로 두드릴 때를 위한 것이라, 서버를 거치는 아무나가 그것을 걸지
/// 못하게 해요.
pub const ADMIN_IP_N: i64 = 5;
/// 주소 한도를 세는 창(1시간).
pub const ADMIN_IP_MS: i64 = 3_600_000;

/// 그 주소의 지난 1시간 관리자 틀림이 5개 이상이면, 늦은 것부터 5번째 줄이 창을 벗어날 때까지 남은 초(올림, 1 이상).
/// 새 브라우저 몫처럼 승인된 관리자 브라우저의 틀림은 세지 않아요(새 눈 MTEST-1: 매장의 승인된 공용 PC에서 다섯 번
/// 틀리면 같은 공인 주소의 새 PC도 한 시간 막혔어요. 승인된 브라우저는 자기 5번과 모두의 10번이 막아요). 설치 화면
/// 세션의 길(`SETUP_STEP_KEY`)도 세지 않아요(4차 점검 B2-login-1, `admin_new_locked`와 같은 까닭).
pub fn admin_ip_locked(conn: &Connection, ip: &str, now_ms: i64) -> rusqlite::Result<Option<u64>> {
    let fifth: Option<i64> = conn
        .query_row(
            "SELECT at FROM login_failures
             WHERE who = ?1 AND ip = ?2 AND deleted = 0 AND at > ?3 AND device_key <> ?6
               AND device_key NOT IN (SELECT install_id FROM devices
                   WHERE kind = 'pc' AND person = ?5 AND state = 'approved')
             ORDER BY at DESC LIMIT 1 OFFSET ?4",
            params![
                lockout::ADMIN_WHO,
                ip,
                now_ms - ADMIN_IP_MS,
                ADMIN_IP_N - 1,
                ADMIN_NAME,
                crate::setup::SETUP_STEP_KEY
            ],
            |r| r.get(0),
        )
        .optional()?;
    Ok(fifth
        .and_then(|at| u64::try_from(at + ADMIN_IP_MS - now_ms).ok())
        .filter(|&ms| ms > 0)
        .map(|ms| ms.div_ceil(1000)))
}

/// 관리자로 승인된 적 없는 브라우저 모두(설치 화면도)가 지난 1시간에 입구로 보낼 수 있는 `bad_admin_pin` 수(실무자
/// 점검 AUTH-4): 주소마다 5번이라 주소 셋(5 + 5 + 1)이면 입구의 '1시간 10번' 막힘이 걸려 사장님의 맞는 비밀번호도 한
/// 시간 거절됐어요. 승인된 브라우저가 여럿이어도 모두의 합은 `ADMIN_ALL_N`이 막아요. 이 한도가 처음 차면 사장님께
/// `admin_fail`을 알려요(`lockout::record_failure`). 승인된 브라우저 한 대의 몫(`ADMIN_OWN_N` 5번)과 더해도
/// `ADMIN_ALL_N`(10번)에 못 닿게 4번이에요(3차 점검 A3-auth-1: 5번이면 승인된 공용 PC 한 대 5번 + 같은 PC 시크릿 창
/// 5번으로 모두의 10번이 차서, 사장님의 다른 승인된 브라우저와 설치 화면까지 한 시간 막혔어요). 그래서 모두의 10번은
/// 승인된 브라우저 둘 이상이 다 틀려야만 차요.
pub const ADMIN_NEW_N: i64 = 4;
/// 승인된 관리자 브라우저 한 대가 지난 1시간에 입구로 보낼 수 있는 `bad_admin_pin` 수(새 눈 점검 AUTH-4): 짝
/// 잠금(10분)만 보면 한 대가 5번 → 10분 → 5번 → 10분 → 1번으로 22분 만에 입구의 열한 번째에 닿았어요(서버 PC처럼
/// 여럿이 쓰는 승인된 브라우저 한 대로요). 그 브라우저가 스스로 틀린 것만 세서, 남이 다른 브라우저 · 주소에서 틀려도
/// 모두의 합이 `ADMIN_ALL_N`에 닿기 전에는 사장님이 쓰던 브라우저는 그대로 들어가요.
pub const ADMIN_OWN_N: i64 = 5;

/// 그 브라우저 번호에 승인된 관리자 줄이 있는지(관리자 비밀번호로 로그인한 적이 있고 [해제]되지 않았어요).
fn admin_browser_approved(conn: &Connection, bid: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM devices
             WHERE kind = 'pc' AND install_id = ?1 AND person = ?2 AND state = 'approved')",
        params![bid, ADMIN_NAME],
        |r| r.get(0),
    )
}

/// 그 브라우저 번호의 지난 1시간 관리자 틀림(로그인에 성공해 짝 잠금에서 지운 것도 세요. 입구는 지우지 않아요)이
/// 5개 이상이면, 늦은 것부터 5번째 줄이 창을 벗어날 때까지 남은 초(올림, 1 이상).
fn admin_own_locked(conn: &Connection, bid: &str, now_ms: i64) -> rusqlite::Result<Option<u64>> {
    let fifth: Option<i64> = conn
        .query_row(
            "SELECT at FROM login_failures
             WHERE who = ?1 AND device_key = ?2 AND deleted = 0 AND at > ?3
             ORDER BY at DESC LIMIT 1 OFFSET ?4",
            params![lockout::ADMIN_WHO, bid, now_ms - ADMIN_IP_MS, ADMIN_OWN_N - 1],
            |r| r.get(0),
        )
        .optional()?;
    Ok(fifth
        .and_then(|at| u64::try_from(at + ADMIN_IP_MS - now_ms).ok())
        .filter(|&ms| ms > 0)
        .map(|ms| ms.div_ceil(1000)))
}

/// 지난 1시간의 관리자 틀림(어느 주소든)이 `ADMIN_NEW_N`(4)개 이상이면, 늦은 것부터 그 번째 줄이 창을 벗어날 때까지
/// 남은 초(올림, 1 이상). 승인된 관리자 브라우저의 틀림은 세지 않아요(2차 점검 MTEST-1: 여럿이 쓰는 승인된 개통실 PC에서 다섯 번
/// 틀리면 사장님의 새 브라우저가 한 시간 막혔어요). 설치 화면 세션의 길([이 PC를 재고 서버로] · 되살리기 목록 · [큰 조각
/// 시험], `SETUP_STEP_KEY`)의 틀림도 세지 않아요(4차 점검 B2-login-1: 첫 설치 날 ②에서 네 번 틀리면 승인된 브라우저가
/// 하나도 없는 사장님의 첫 PC 관리자 로그인이 한 시간 막혔어요). 설치 화면 로그인(`setup`)은 그대로 세요. 입구로 가는
/// 틀림의 합은 `admin_all_locked`가 지켜요.
pub(crate) fn admin_new_locked(conn: &Connection, now_ms: i64) -> rusqlite::Result<Option<u64>> {
    let nth: Option<i64> = conn
        .query_row(
            "SELECT at FROM login_failures
             WHERE who = ?1 AND deleted = 0 AND at > ?2 AND device_key <> ?5
               AND device_key NOT IN (SELECT install_id FROM devices
                   WHERE kind = 'pc' AND person = ?4 AND state = 'approved')
             ORDER BY at DESC LIMIT 1 OFFSET ?3",
            params![
                lockout::ADMIN_WHO,
                now_ms - ADMIN_IP_MS,
                ADMIN_NEW_N - 1,
                ADMIN_NAME,
                crate::setup::SETUP_STEP_KEY
            ],
            |r| r.get(0),
        )
        .optional()?;
    Ok(nth
        .and_then(|at| u64::try_from(at + ADMIN_IP_MS - now_ms).ok())
        .filter(|&ms| ms > 0)
        .map(|ms| ms.div_ceil(1000)))
}

/// 개통실·직원 로그인의 차례(약속 2-8, 판매 ① 약속 4-1): 잠금 → 6자리 → 입구 → (맞은 뒤, 개통실만) 개통실
/// 이름 → 브라우저 짝. 짝은 역할과 상관없이 (브라우저, 사람) 하나예요. 직원은 개통실 명단을 보지 않아요.
async fn person_login(
    st: &St,
    v: &Value,
    ip: String,
    bid: String,
    label: Option<String>,
    want: Role,
) -> Result<Answer, ApiError> {
    let name = read_name(v)?;
    let pin = read_pin(v)?;
    let who = lockout::who_key(&name);
    let turn = lockout::login_turn(st, &ip, &who).await;
    let now = st.clock.now_ms();
    let (w, d, i) = (who.clone(), bid.clone(), ip.clone());
    let left = st
        .db
        .read(move |c| Ok(lockout::locked(c, &w, &d, &i, now)?))
        .await?;
    if let Some(secs) = left {
        return Err(ApiError::of(Code::LoginLocked).retry_after(secs));
    }
    // 이름 '관리자'(빈칸을 빼고)는 관리자 로그인과 같은 `who`라, 틀림을 적으면 관리자 틀림으로 세져 관리자 한도(모두의
    // 10번 · 새 브라우저 4번)를 채우고 `admin_fail` 알림까지 갔어요(새 눈 MFLOWADMIN-1). 입구에 묻지 않고 세지도 않고
    // 이름이 틀렸을 때와 같은 401이에요. 6자리 검사보다 먼저 보고 [관리자]를 고르라고 말해요(3차 점검 A3-auth-4:
    // 관리자 비밀번호가 6자리 숫자가 아니면 '6자리로 바꿔 주세요'가 나왔어요). 정해진 낱말이라 새는 비밀이 없어요.
    if who == lockout::ADMIN_WHO {
        return Err(ApiError::of(Code::BadCredentials).msg(ADMIN_WORD_MESSAGE));
    }
    if !(pin.len() == 6 && pin.bytes().all(|b| b.is_ascii_digit())) {
        return Err(ApiError::of(Code::PinTooShort));
    }
    let reply = match st.door.login(&name, &pin).await {
        Ok(reply) => reply,
        Err(e) => {
            if lockout::is_counted(&e) {
                let now = st.clock.now_ms();
                let alerts = st
                    .db
                    .write(move |tx| {
                        Ok(lockout::record_failure(
                            tx,
                            &who,
                            &bid,
                            &ip,
                            Surface::Pc,
                            now,
                        )?)
                    })
                    .await?;
                drop(turn);
                lockout::send_alerts(st, alerts);
            }
            return Err(door_to_api(&e));
        }
    };
    let refused = want == Role::Office && role_of(&st.settings, &reply.person.name) != Role::Office;
    let person = reply.person;
    let now = st.clock.now_ms();
    let decided = st
        .db
        .write(move |tx| {
            lockout::clear_pair(tx, &who, &bid)?;
            if refused {
                return Ok(Decided::Refused(ApiError::of(Code::Forbidden)));
            }
            pair(tx, &bid, &person, want, label.as_deref(), now)
        })
        .await?;
    drop(turn);
    answer(st, decided)
}

/// 맞은 사람의 (브라우저, 사람) 짝: 승인됨 → 그 역할(`office`·`staff`) 세션, 대기 → 그 역할의 새 대기표(옛것은
/// 끝), 해제됨 → 대기로 바꾸고 새 대기표, 거절됨 → 403 `device_rejected`.
fn pair(
    tx: &Transaction,
    bid: &str,
    person: &DoorPerson,
    role: Role,
    label: Option<&str>,
    now: i64,
) -> Result<Decided, ApiError> {
    let (device_id, state, created) = pc_device(tx, bid, &person.name, label, now)?;
    match state.as_str() {
        "approved" => {
            let actor = person_actor(
                tx,
                &person.name,
                &person.gen,
                person.home_store.as_deref(),
                device_id,
                role,
            )?;
            let started = start_session(
                tx,
                device_id,
                &actor,
                person.home_store.as_deref(),
                person.test,
                now,
            )?;
            Ok(Decided::Started {
                started,
                role,
                name: person.name.clone(),
            })
        }
        "pending" => {
            key::end_waits(tx, device_id, "replaced", now)?;
            Ok(Decided::Wait {
                ticket: issue_wait(tx, device_id, person, role, now)?,
                alert: created.then(|| person.name.clone()),
            })
        }
        "released" => {
            tx.execute(
                "UPDATE devices SET state = 'pending', approved_by = NULL WHERE device_id = ?1",
                [device_id],
            )?;
            key::end_waits(tx, device_id, "replaced", now)?;
            Ok(Decided::Wait {
                ticket: issue_wait(tx, device_id, person, role, now)?,
                alert: Some(person.name.clone()),
            })
        }
        "rejected" => Ok(Decided::Refused(ApiError::of(Code::DeviceRejected))),
        _ => Err(ApiError::of(Code::Internal)),
    }
}

async fn wait_answer(g: Result<PcOpen, ApiError>, st: &St, body: Body) -> Result<Answer, ApiError> {
    let (_, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let ticket = v
        .get("wait_ticket")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("wait_ticket"))?;
    let hash = ids::sha256_hex(ticket.as_bytes());
    let office_names = st.settings.office_names();
    let now = st.clock.now_ms();
    let decided = st
        .db
        .write(move |tx| collect(tx, &hash, &office_names, now))
        .await?;
    answer(st, decided)
}

/// PC 대기표로 물어요(앱 대기표는 여기서 찾지 않아요). 세션은 대기표의 역할로 열고, `office` 대기표만 개통실
/// 명단을 봐요(판매 ① 약속 4-1).
fn collect(
    tx: &Transaction,
    hash: &str,
    office_names: &[String],
    now: i64,
) -> Result<Decided, ApiError> {
    type Row = (
        i64,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        bool,
        i64,
        bool,
        Option<String>,
        String,
        Option<String>,
    );
    let row: Option<Row> = tx
        .query_row(
            "SELECT s.session_id, s.device_id, s.name, s.gen, s.home_store, s.test, s.expires_at,
                    s.ended_at IS NOT NULL, s.ended_why, d.state, s.role
             FROM sessions s JOIN devices d ON d.device_id = s.device_id
             WHERE s.token_hash = ?1 AND s.kind = 'wait' AND s.scope = 'pc' AND d.kind = 'pc'",
            [hash],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                ))
            },
        )
        .optional()?;
    let Some((
        session_id,
        device_id,
        name,
        gen,
        home_store,
        test,
        expires_at,
        ended,
        why,
        state,
        role,
    )) = row
    else {
        return Err(unauthorized());
    };
    let role = match role.as_deref() {
        Some("office") => Role::Office,
        Some("staff") => Role::Staff,
        _ => return Err(unauthorized()),
    };
    if expires_at <= now {
        return Err(unauthorized());
    }
    if ended {
        return Err(
            if why.as_deref() == Some("rejected") && state == "rejected" {
                ApiError::of(Code::DeviceRejected)
            } else {
                unauthorized()
            },
        );
    }
    let (Some(name), Some(gen)) = (name, gen) else {
        return Err(unauthorized());
    };
    match state.as_str() {
        "pending" => Ok(Decided::Pending),
        "rejected" => Err(ApiError::of(Code::DeviceRejected)),
        "approved" if role == Role::Office && !office_names.contains(&name) => {
            key::end(tx, session_id, "role", now)?;
            Ok(Decided::Refused(ApiError::of(Code::Forbidden)))
        }
        "approved" => {
            key::end(tx, session_id, "used", now)?;
            let actor = person_actor(tx, &name, &gen, home_store.as_deref(), device_id, role)?;
            let started = start_session(tx, device_id, &actor, home_store.as_deref(), test, now)?;
            Ok(Decided::Started {
                started,
                role,
                name,
            })
        }
        _ => Err(unauthorized()),
    }
}

/// 고른 답을 HTTP 답 재료로. 새 브라우저면 트랜잭션이 끝난 뒤 사장님께 알려요.
fn answer(st: &St, decided: Decided) -> Result<Answer, ApiError> {
    match decided {
        Decided::Started {
            started,
            role,
            name,
        } => {
            if started.first {
                lockout::spawn_alert(st, "new_browser", Some(name.clone()), None);
            }
            Ok(Answer::Session {
                body: json!({
                    "status": "ok",
                    "role": role.as_str(),
                    "name": name,
                    "expires_at": started.expires_at,
                }),
                token: started.token,
            })
        }
        Decided::Wait { ticket, alert } => {
            if let Some(name) = alert {
                lockout::spawn_alert(st, "device_wait", Some(name), None);
            }
            Ok(Answer::Plain(json!({
                "status": "pending",
                "wait_ticket": ticket,
                "message": WAIT_MESSAGE,
            })))
        }
        Decided::Pending => Ok(Answer::Plain(json!({ "status": "pending" }))),
        Decided::Refused(e) => Err(e),
    }
}

/// 브라우저 번호: 쿠키가 UUID v4면 그대로, 아니면 새 번호와 그 `Set-Cookie`.
pub fn ensure_bid(headers: &HeaderMap) -> (String, Option<HeaderValue>) {
    match cookie(headers, BID_COOKIE).filter(|b| ids::is_uuid_v4(b)) {
        Some(bid) => (bid, None),
        None => {
            let bid = ids::new_uuid_v4();
            let set = bid_cookie(&bid);
            (bid, Some(set))
        }
    }
}

/// `User-Agent`로 지은 브라우저 이름(`Chrome · Windows`). 브라우저도 운영 체제도 모르면 `None`이에요.
pub fn browser_label(user_agent: Option<&str>) -> Option<String> {
    let ua = user_agent?;
    let browser = [
        ("Edg/", "Edge"),
        ("Chrome/", "Chrome"),
        ("Firefox/", "Firefox"),
        ("Safari/", "Safari"),
    ]
    .into_iter()
    .find(|(mark, _)| ua.contains(mark))
    .map(|(_, label)| label);
    let os = [
        ("Windows", "Windows"),
        ("Android", "Android"),
        ("Mac OS X", "Mac"),
        ("Linux", "Linux"),
    ]
    .into_iter()
    .find(|(mark, _)| ua.contains(mark))
    .map(|(_, label)| label);
    match (browser, os) {
        (Some(b), Some(o)) => Some(format!("{b} · {o}")),
        (Some(one), None) | (None, Some(one)) => Some(one.to_string()),
        (None, None) => None,
    }
}

/// (브라우저, 사람) 짝의 기기 줄: (device_id, state, 이번에 새로 넣었는지). 없으면 `pending`으로 넣고, 있으면
/// 마지막으로 본 때와 브라우저 이름만 고쳐요.
pub fn pc_device(
    tx: &Transaction,
    bid: &str,
    person: &str,
    model: Option<&str>,
    now_ms: i64,
) -> rusqlite::Result<(i64, String, bool)> {
    let found: Option<(i64, String)> = tx
        .query_row(
            "SELECT device_id, state FROM devices
             WHERE kind = 'pc' AND install_id = ?1 AND person = ?2",
            params![bid, person],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match found {
        Some((device_id, state)) => {
            tx.execute(
                "UPDATE devices SET last_seen_at = ?1, model = COALESCE(?2, model)
                 WHERE device_id = ?3",
                params![now_ms, model, device_id],
            )?;
            Ok((device_id, state, false))
        }
        None => {
            tx.execute(
                "INSERT INTO devices(kind, install_id, person, state, model, first_seen_at,
                     last_seen_at)
                 VALUES ('pc', ?1, ?2, 'pending', ?3, ?4, ?4)",
                params![bid, person, model, now_ms],
            )?;
            Ok((tx.last_insert_rowid(), "pending".to_string(), true))
        }
    }
}

/// 세션을 열고 `pc_login` 기록 `{as, first}`를 남겨요. `first`는 그 기기 줄의 첫 `pc_login`인지예요.
pub fn start_session(
    tx: &Transaction,
    device_id: i64,
    actor: &Actor,
    home_store: Option<&str>,
    test: bool,
    now_ms: i64,
) -> rusqlite::Result<Started> {
    let name = actor.name.as_deref().unwrap_or(ADMIN_NAME);
    let (token, expires_at) = issue_pc_session(
        tx,
        device_id,
        actor.role,
        name,
        actor.gen.as_deref(),
        home_store,
        test,
        now_ms,
    )?;
    let seen: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM events WHERE kind = ?1 AND actor_device_id = ?2)",
        params![PC_LOGIN, device_id],
        |r| r.get(0),
    )?;
    let first = !seen;
    let data = json!({ "as": actor.role.as_str(), "first": first });
    record(tx, PC_LOGIN, actor, None, None, None, None, &data, now_ms)?;
    Ok(Started {
        token,
        expires_at,
        first,
    })
}

/// 개통실·직원 사람의 '누가'(표시 이름은 소속 + 이름).
fn person_actor(
    tx: &Transaction,
    name: &str,
    gen: &str,
    home_store: Option<&str>,
    device_id: i64,
    role: Role,
) -> rusqlite::Result<Actor> {
    let (display, _) = work::display(tx, home_store, name, None)?;
    Ok(Actor {
        name: Some(name.to_string()),
        gen: Some(gen.to_string()),
        role,
        display: Some(display),
        device_id: Some(device_id),
    })
}

/// PC 대기표(`gw1_…`, 24시간, 역할 `office`·`staff`). 글은 돌려주고 DB에는 해시만 둬요.
fn issue_wait(
    tx: &Transaction,
    device_id: i64,
    person: &DoorPerson,
    role: Role,
    now_ms: i64,
) -> rusqlite::Result<String> {
    let ticket = ids::new_token(WAIT_PREFIX);
    tx.execute(
        "INSERT INTO sessions(token_hash, kind, scope, device_id, name, gen, role, home_store, test,
             created_at, last_used_at, expires_at)
         VALUES (?1, 'wait', 'pc', ?2, ?3, ?4, ?9, ?5, ?6, ?7, ?7, ?8)",
        params![
            ids::sha256_hex(ticket.as_bytes()),
            device_id,
            person.name,
            person.gen,
            person.home_store,
            person.test,
            now_ms,
            now_ms + WAIT_TICKET_MS,
            role.as_str(),
        ],
    )?;
    Ok(ticket)
}

/// `name`: 앞뒤 빈칸을 빼고 1~60자, 제어 글자 없음. 입구가 `bad_request`로 답할 이름(입구가 보기에 빈칸뿐이거나
/// 빈칸을 뺀 UTF-16 길이가 60을 넘는 것)도 여기서 막아요(점검 DOOR-5). 숫자뿐인 이름이나 숫자 여섯 개가 이어진 이름은
/// 이름 칸에 친 비밀번호라 입구에 묻지 않고 그 글로 돌려요(3차 점검 A3-auth-3: 틀림 줄에 비밀번호가 남았어요).
fn read_name(v: &Value) -> Result<String, ApiError> {
    let name = v
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|n| fits(n, NAME_MAX) && !n.chars().any(char::is_control))
        .filter(|n| !gateway_blank(n) && gateway_name_len(n) <= NAME_MAX)
        .map(str::to_string)
        .ok_or_else(|| bad("name"))?;
    if lockout::pin_in_name(&name) {
        return Err(bad("name").msg(lockout::DIGITS_NAME_MESSAGE));
    }
    Ok(name)
}

/// `pin`: 1~60자이고 빈칸만이 아님(빈칸은 입구가 보는 대로: U+FEFF도 빈칸).
fn read_pin(v: &Value) -> Result<String, ApiError> {
    v.get("pin")
        .and_then(Value::as_str)
        .filter(|p| fits(p, PIN_MAX) && !gateway_blank(p))
        .map(str::to_string)
        .ok_or_else(|| bad("pin"))
}

fn fits(s: &str, max: usize) -> bool {
    (1..=max).contains(&s.chars().count())
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

fn unauthorized() -> ApiError {
    ApiError::of(Code::Unauthorized)
}

#[cfg(test)]
mod tests {
    use super::browser_label;

    #[test]
    fn browser_labels() {
        let chrome_win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36";
        assert_eq!(
            browser_label(Some(chrome_win)).as_deref(),
            Some("Chrome · Windows")
        );
        let edge = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0";
        assert_eq!(browser_label(Some(edge)).as_deref(), Some("Edge · Windows"));
        let android = "Mozilla/5.0 (Linux; Android 14) Chrome/140.0 Mobile Safari/537.36";
        assert_eq!(
            browser_label(Some(android)).as_deref(),
            Some("Chrome · Android")
        );
        let mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Version/17.0 Safari/605.1.15";
        assert_eq!(browser_label(Some(mac)).as_deref(), Some("Safari · Mac"));
        assert_eq!(
            browser_label(Some("Firefox/130.0")).as_deref(),
            Some("Firefox")
        );
        assert_eq!(browser_label(Some("curl/8.0")), None);
        assert_eq!(browser_label(None), None);
    }
}
