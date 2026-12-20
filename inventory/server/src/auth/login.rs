//! `POST /api/v1/login`·`login/wait`(약속 2-2, 설계 4-2·4-3·4-4). 로그인은 문지기(버전 → 쓰기 멈춤) → 본문 모양 →
//! 로그인 차례(같은 주소·같은 사람은 하나씩) → 잠금(429) → 입구 `login`(트랜잭션 밖) → 세는 틀림이면 짧은 쓰기로
//! 틀림 한 줄(트랜잭션이 끝난 뒤 알림) → 맞으면 쓰기 트랜잭션 하나(그 (이름, 기기)의 틀림 지우기, 오늘 근무 저장,
//! 그 폰의 지금 상태 하나로 열쇠·대기표·거절을 고름) → 답이에요. 비밀번호는 입구에 넘기기만 하고 저장·기록하지
//! 않아요. 열쇠·대기표 글은 답에만 넣어요.

use super::key::{self, Key, Person, Scope};
use super::lockout::{self, Surface};
use crate::api_v1::me_json;
use crate::door::{door_to_api, LoginReply};
use crate::error::{ApiError, Code};
use crate::http::gate::{client_ip, Gate};
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::ids;
use crate::limits::{gateway_blank, gateway_name_len, DRAIN_MAX, NAME_MAX};
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::{ConnectInfo, State};
use axum::http::HeaderMap;
use axum::Extension;
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::net::SocketAddr;

/// 비밀번호 글자 수의 한도.
const PIN_MAX: usize = 60;
/// 폰 모델 글자 수의 한도.
const MODEL_MAX: usize = 60;
/// 대기표를 줄 때의 글(약속 2-2).
const WAIT_MESSAGE: &str = "관리자 승인을 기다리고 있어요";
/// 앱 로그인에 이름 '관리자'를 넣었을 때의 글(3차 점검 A3-auth-4).
const ADMIN_WORD_MESSAGE: &str = "관리자는 PC 로그인 화면에서 [관리자]를 골라 로그인해요";

/// 로그인 본문에서 비밀번호를 뺀 것. 이름은 앞뒤 빈칸을 뺀 글이에요.
struct Asked {
    name: String,
    install_id: String,
    device_model: Option<String>,
    batch_id: Option<String>,
}

/// 쓰기 트랜잭션이 고른 답. 열쇠·대기표 글을 들고 있어서 `Debug`를 만들지 않아요.
enum Decided {
    Key {
        token: String,
        key: Key,
    },
    /// `alert`: 폰이 이번에 새로 승인 대기에 들어갔으면 그 사람 이름(답 뒤에 `device_wait`으로 알려요).
    Wait {
        ticket: String,
        alert: Option<String>,
    },
    /// `login/wait`: 아직 승인 전이에요.
    Pending,
    /// 트랜잭션은 마치고(오늘 근무·기기를 본 때는 남겨요) 이 실패로 답해요.
    Refused(ApiError),
}

/// `POST /api/v1/login`: `{"name","pin","install_id","device_model","batch_id"}`. 틀림은 (빈칸 뺀 이름, 설치 번호)와
/// 접속 주소(`client_ip`)로 세요. 잠긴 동안은 입구에 묻지 않고 세지도 않아요(429 `login_locked`).
pub async fn login(
    gate: Result<Gate, ApiError>,
    State(st): State<St>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult {
    if let Err(e) = gate {
        drain(body, DRAIN_MAX).await;
        return Err(e);
    }
    let v = ApiJson::read(body).await?;
    let (asked, pin) = read_login(&v)?;
    // 접속 주소는 `serve`가 늘 넣어 줘요. 없으면 서버를 잘못 띄운 것이에요.
    let Some(Extension(ConnectInfo(peer))) = peer else {
        return Err(ApiError::of(Code::Internal));
    };
    let ip = client_ip(&headers, peer, st.cfg.trust_cf_ip);
    let who = lockout::who_key(&asked.name);
    let turn = lockout::login_turn(&st, &ip, &who).await;
    let now = st.clock.now_ms();
    let (w, d, i) = (who.clone(), asked.install_id.clone(), ip.clone());
    let left = st
        .db
        .read(move |c| Ok(lockout::locked(c, &w, &d, &i, now)?))
        .await?;
    if let Some(secs) = left {
        return Err(ApiError::of(Code::LoginLocked).retry_after(secs));
    }
    // 이름 '관리자'(빈칸을 빼고)는 PC 관리자 로그인과 같은 `who`라, 틀림을 적으면 관리자 틀림으로 세져 PC 관리자 한도를
    // 채우고 `admin_fail` 알림까지 갔어요(새 눈 MFLOWADMIN-1). 입구에 묻지 않고 세지도 않고 이름이 틀렸을 때와 같은 401이에요.
    // 앱에는 [관리자] 칸이 없으니 PC로 가라고 말해요(3차 점검 A3-auth-4).
    if who == lockout::ADMIN_WHO {
        return Err(ApiError::of(Code::BadCredentials).msg(ADMIN_WORD_MESSAGE));
    }
    let reply = match st.door.login(&asked.name, &pin).await {
        Ok(reply) => reply,
        Err(e) => {
            if lockout::is_counted(&e) {
                let now = st.clock.now_ms();
                let device_key = asked.install_id.clone();
                let alerts = st
                    .db
                    .write(move |tx| {
                        Ok(lockout::record_failure(
                            tx,
                            &who,
                            &device_key,
                            &ip,
                            Surface::App,
                            now,
                        )?)
                    })
                    .await?;
                drop(turn);
                lockout::send_alerts(&st, alerts);
            }
            return Err(door_to_api(&e));
        }
    };
    let now = st.clock.now_ms();
    let decided = st
        .db
        .write(move |tx| {
            // 비밀번호가 맞았으니 그 (이름, 기기)의 틀림은 잠금 세기에서 빼요(폰이 거절된 답이어도요).
            lockout::clear_pair(tx, &who, &asked.install_id)?;
            decide(tx, &asked, reply, now)
        })
        .await?;
    drop(turn);
    answer(&st, decided).await
}

/// `POST /api/v1/login/wait`: `{"wait_ticket"}`. 승인 전에는 몇 번이든 `pending`이고, 승인됐으면 대기표를
/// 끝내고(`used`) 기기 열쇠를 줘요(`ok` 모양).
pub async fn wait(gate: Result<Gate, ApiError>, State(st): State<St>, body: Body) -> ApiResult {
    if let Err(e) = gate {
        drain(body, DRAIN_MAX).await;
        return Err(e);
    }
    let v = ApiJson::read(body).await?;
    let ticket = v
        .get("wait_ticket")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("wait_ticket"))?;
    let hash = ids::sha256_hex(ticket.as_bytes());
    let now = st.clock.now_ms();
    let decided = st.db.write(move |tx| collect(tx, &hash, now)).await?;
    answer(&st, decided).await
}

/// 본문의 모양(약속 2-2). 틀리면 400 `bad_request`와 그 칸(`field`). 입구는 부르지 않아요.
fn read_login(v: &Value) -> Result<(Asked, String), ApiError> {
    let name = v
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|n| fits(n, NAME_MAX) && !n.chars().any(char::is_control))
        // 입구가 `bad_request`로 답할 이름도 여기서 막아요: 입구가 보기에 빈칸뿐이거나(U+FEFF), 빈칸을 뺀 UTF-16
        // 길이가 한도를 넘는 것(점검 DOOR-5).
        .filter(|n| !gateway_blank(n) && gateway_name_len(n) <= NAME_MAX)
        .ok_or_else(|| bad("name"))?;
    // 숫자뿐인 이름이나 숫자 여섯 개가 이어진 이름은 이름 칸에 친 비밀번호예요(명단에 없어요). 입구에 묻지 않아 틀림 줄에
    // 남지 않아요(3차 점검 A3-auth-3).
    if lockout::pin_in_name(name) {
        return Err(bad("name").msg(lockout::DIGITS_NAME_MESSAGE));
    }
    // 빈칸만 든 비밀번호는 입구가 `bad_request`로 답해 연결 상태까지 틀려지니 여기서 막아요(약속 3-2). 빈칸은 입구가
    // 보는 대로 봐요(U+FEFF도 빈칸).
    let pin = v
        .get("pin")
        .and_then(Value::as_str)
        .filter(|p| fits(p, PIN_MAX) && !gateway_blank(p))
        .ok_or_else(|| bad("pin"))?;
    let install_id = v
        .get("install_id")
        .and_then(Value::as_str)
        .filter(|s| ids::is_uuid_v4(s))
        .ok_or_else(|| bad("install_id"))?;
    let device_model = match v.get("device_model") {
        None | Some(Value::Null) => None,
        Some(Value::String(m)) if m.chars().count() <= MODEL_MAX => Some(m.clone()),
        Some(_) => return Err(bad("device_model")),
    };
    let batch_id = match v.get("batch_id") {
        None | Some(Value::Null) => None,
        Some(Value::String(b)) if ids::is_uuid_v4(b) => Some(b.clone()),
        Some(_) => return Err(bad("batch_id")),
    };
    let asked = Asked {
        name: name.to_string(),
        install_id: install_id.to_string(),
        device_model,
        batch_id,
    };
    Ok((asked, pin.to_string()))
}

/// 1자 이상 `max`자 이하(글자 수는 `chars().count()`).
fn fits(s: &str, max: usize) -> bool {
    (1..=max).contains(&s.chars().count())
}

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

fn unauthorized() -> ApiError {
    ApiError::of(Code::Unauthorized)
}

/// 그 폰(`devices`의 `kind = 'app'` 줄)의 지금 상태.
struct Phone {
    device_id: i64,
    state: String,
    person: Option<String>,
    shared: bool,
}

fn phone_of(tx: &Transaction, install_id: &str) -> rusqlite::Result<Option<Phone>> {
    tx.query_row(
        "SELECT device_id, state, person, shared FROM devices
         WHERE kind = 'app' AND install_id = ?1",
        [install_id],
        |r| {
            Ok(Phone {
                device_id: r.get(0)?,
                state: r.get(1)?,
                person: r.get(2)?,
                shared: r.get(3)?,
            })
        },
    )
    .optional()
}

/// 입구가 맞다고 한 뒤의 쓰기 트랜잭션: 오늘 근무를 남기고, 그 폰의 지금 상태 하나로 표(약속 2-2)를 골라요.
fn decide(
    tx: &Transaction,
    asked: &Asked,
    reply: LoginReply,
    now: i64,
) -> Result<Decided, ApiError> {
    work::save(tx, &work::from_login(&reply.person, &reply.today, now))?;
    let person = Person {
        name: reply.person.name,
        gen: reply.person.gen,
        home_store: reply.person.home_store,
        test: reply.person.test,
    };
    let Some(phone) = phone_of(tx, &asked.install_id)? else {
        return fresh(tx, None, asked, &person, now);
    };
    tx.execute(
        "UPDATE devices SET last_seen_at = ?1, model = COALESCE(?2, model) WHERE device_id = ?3",
        params![now, asked.device_model, phone.device_id],
    )?;
    let id = phone.device_id;
    let same_person = phone.person.as_deref() == Some(person.name.as_str());
    match (phone.state.as_str(), phone.shared) {
        ("released", _) => fresh(tx, Some(id), asked, &person, now),
        ("pending", _) if same_person => {
            key::end_waits(tx, id, "replaced", now)?;
            let ticket = key::issue_wait(tx, id, &person, now)?;
            Ok(Decided::Wait {
                ticket,
                alert: None,
            })
        }
        // 대기 중인 폰은 아직 누구 것도 아니에요: 앞사람의 대기를 끝내고 처음 보는 폰처럼 다뤄요.
        ("pending", _) => {
            key::end_waits(tx, id, "replaced", now)?;
            fresh(tx, Some(id), asked, &person, now)
        }
        ("rejected", _) => Ok(Decided::Refused(ApiError::of(Code::DeviceRejected))),
        // 내 폰에 다시 로그인: 예전 열쇠(받아 가지 않은 대기표도)는 끝나고 새 열쇠 하나예요.
        ("approved", false) if same_person => {
            key::end_device_keys(tx, id, false, "replaced", now)?;
            key::end_waits(tx, id, "replaced", now)?;
            give_key(tx, id, Scope::Device, Some(&person), None, now)
        }
        ("approved", false) => Ok(Decided::Refused(device_owned(phone.person.as_deref()))),
        // 공용 폰: 승인도 '내 폰' 자리도 건드리지 않아요.
        ("approved", true) => match asked.batch_id.as_deref() {
            Some(batch_id) => {
                key::end_batch_keys(tx, id, batch_id, "replaced", now)?;
                give_key(tx, id, Scope::Batch, Some(&person), Some(batch_id), now)
            }
            None => {
                key::end_device_keys(tx, id, true, "replaced", now)?;
                give_key(tx, id, Scope::Device, None, None, now)
            }
        },
        _ => Err(ApiError::of(Code::Internal)),
    }
}

/// 처음 보는 폰·해제된 폰·앞사람의 대기를 끝낸 폰. 그 사람의 승인된 내 폰(다른 설치 번호, 공용 아님. PC
/// 브라우저 줄은 세지 않아요)이 없으면 바로 그 사람 폰(`approved`)과 기기 열쇠, 있으면 `pending`과 대기표예요.
fn fresh(
    tx: &Transaction,
    existing: Option<i64>,
    asked: &Asked,
    person: &Person,
    now: i64,
) -> Result<Decided, ApiError> {
    let has_phone: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM devices
             WHERE kind = 'app' AND state = 'approved' AND shared = 0 AND person = ?1
               AND install_id <> ?2)",
        params![person.name, asked.install_id],
        |r| r.get(0),
    )?;
    let state = if has_phone { "pending" } else { "approved" };
    let device_id = match existing {
        Some(id) => {
            tx.execute(
                "UPDATE devices SET state = ?1, person = ?2, shared = 0, approved_by = NULL
                 WHERE device_id = ?3",
                params![state, person.name, id],
            )?;
            id
        }
        None => {
            tx.execute(
                "INSERT INTO devices(kind, install_id, person, state, shared, model,
                     first_seen_at, last_seen_at)
                 VALUES ('app', ?1, ?2, ?3, 0, ?4, ?5, ?5)",
                params![
                    asked.install_id,
                    person.name,
                    state,
                    asked.device_model,
                    now
                ],
            )?;
            tx.last_insert_rowid()
        }
    };
    if has_phone {
        let ticket = key::issue_wait(tx, device_id, person, now)?;
        Ok(Decided::Wait {
            ticket,
            alert: Some(person.name.clone()),
        })
    } else {
        give_key(tx, device_id, Scope::Device, Some(person), None, now)
    }
}

/// 열쇠를 넣고, 답의 `me`를 만들 `Key`를 같은 트랜잭션에서 읽어 둬요.
fn give_key(
    tx: &Transaction,
    device_id: i64,
    scope: Scope,
    person: Option<&Person>,
    batch_id: Option<&str>,
    now: i64,
) -> Result<Decided, ApiError> {
    let token = key::issue(tx, device_id, scope, person, batch_id, now)?;
    let key = key::lookup(tx, &ids::sha256_hex(token.as_bytes()), now)?.key;
    Ok(Decided::Key { token, key })
}

/// 403 `device_owned`(글에 주인 이름).
fn device_owned(owner: Option<&str>) -> ApiError {
    let error = ApiError::of(Code::DeviceOwned);
    let message = error
        .message
        .replace("{이름}", owner.unwrap_or("다른 사람"));
    error.msg(message)
}

/// 대기표 하나(`kind = 'wait'`)를 봐요. 없거나 기한이 지났거나 끝났으면 401이에요. 다만 거절이 끝낸 대기표는
/// 기기가 거절된 동안 403 `device_rejected`예요(거절됐으면 `login/wait`도 그 답이에요, 약속 2-2·1-10).
/// 살아 있는 대기표는 기기가 `pending`이면 `pending`, `rejected`면 403, 대기표의 사람 것으로 승인된 내 폰이면
/// 대기표를 끝내고(`used`) 기기 열쇠예요. 그 밖(해제·공용·다른 사람)은 401이에요.
fn collect(tx: &Transaction, hash: &str, now: i64) -> Result<Decided, ApiError> {
    struct Ticket {
        session_id: i64,
        device_id: i64,
        name: Option<String>,
        gen: Option<String>,
        home_store: Option<String>,
        test: bool,
        expires_at: i64,
        ended: bool,
        ended_why: Option<String>,
        kind: String,
        state: String,
        shared: bool,
        owner: Option<String>,
    }
    let ticket = tx
        .query_row(
            "SELECT s.session_id, s.device_id, s.name, s.gen, s.home_store, s.test, s.expires_at,
                    s.ended_at IS NOT NULL, s.ended_why, d.kind, d.state, d.shared, d.person
             FROM sessions s JOIN devices d ON d.device_id = s.device_id
             WHERE s.token_hash = ?1 AND s.kind = 'wait' AND d.kind = 'app'",
            [hash],
            |r| {
                Ok(Ticket {
                    session_id: r.get(0)?,
                    device_id: r.get(1)?,
                    name: r.get(2)?,
                    gen: r.get(3)?,
                    home_store: r.get(4)?,
                    test: r.get(5)?,
                    expires_at: r.get(6)?,
                    ended: r.get(7)?,
                    ended_why: r.get(8)?,
                    kind: r.get(9)?,
                    state: r.get(10)?,
                    shared: r.get(11)?,
                    owner: r.get(12)?,
                })
            },
        )
        .optional()?;
    let Some(t) = ticket else {
        return Err(unauthorized());
    };
    if t.expires_at <= now {
        return Err(unauthorized());
    }
    if t.ended {
        let rejected = t.ended_why.as_deref() == Some("rejected") && t.state == "rejected";
        return Err(if rejected {
            ApiError::of(Code::DeviceRejected)
        } else {
            unauthorized()
        });
    }
    let (Some(name), Some(gen)) = (t.name, t.gen) else {
        return Err(unauthorized());
    };
    match t.state.as_str() {
        "pending" => Ok(Decided::Pending),
        "rejected" => Err(ApiError::of(Code::DeviceRejected)),
        "approved" if t.kind == "app" && !t.shared && t.owner.as_deref() == Some(name.as_str()) => {
            let person = Person {
                name,
                gen,
                home_store: t.home_store,
                test: t.test,
            };
            key::end(tx, t.session_id, "used", now)?;
            key::end_device_keys(tx, t.device_id, false, "replaced", now)?;
            give_key(tx, t.device_id, Scope::Device, Some(&person), None, now)
        }
        _ => Err(unauthorized()),
    }
}

/// 고른 답을 HTTP 답으로: 열쇠면 `me`를 붙여요(오늘 근무를 입구에 물을 수 있어서 트랜잭션이 끝난 뒤에 만들어요).
async fn answer(st: &St, decided: Decided) -> ApiResult {
    match decided {
        Decided::Key { token, key } => {
            let me = me_json(st, &key).await?;
            Ok(Out(json!({ "status": "ok", "token": token, "me": me })))
        }
        Decided::Wait { ticket, alert } => {
            if let Some(name) = alert {
                lockout::spawn_alert(st, "device_wait", Some(name), None);
            }
            Ok(Out(json!({
                "status": "pending",
                "wait_ticket": ticket,
                "message": WAIT_MESSAGE,
            })))
        }
        Decided::Pending => Ok(Out(json!({ "status": "pending" }))),
        Decided::Refused(error) => Err(error),
    }
}
