//! 설치 화면의 단계(설계 11-1, 계획 3a Task 13): ① 출퇴근 연결 → ② 재고 서버 되기(`claim`) 또는 백업에서
//! 되살리기 → ③ 공개 주소와 밖에서 확인 → ④ 확인 → ⑤ 끝내기(첫 백업). 설치가 끝난 뒤에는 서버 상태·지금
//! 업데이트·되살리기·큰 조각 시험이 있어요. 모두 `SetupGuard`(설치가 끝났으면 세션) 뒤예요. 공유 키와 관리자
//! 비밀번호는 로그·답에 넣지 않아요.

use super::gate::{self, SetupGuard, SetupOpen};
use super::{session_cookie, SetupApp, PIN_EMPTY, PIN_MAX, SETUP_IP, SETUP_STEP_KEY};
use crate::backup::photos::BUNDLE_MAGIC;
use crate::backup::{self, last_run, make_manifest, photos_id, upload, BackupErr};
use crate::db::settings::set_json;
use crate::door::{door_to_api, CallClass, DoorErr, DoorState};
use crate::error::{ApiError, Code};
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::ids;
use crate::jobs::{self, public_url_ok};
use crate::limits::{gateway_blank, DRAIN_MAX};
use crate::ops::status::send as send_status;
use crate::ops::{busy, mark_setup_done, setup_done_at, PART_MAX};
use crate::pc::login::setup_pin_call;
use crate::pc::ops::{status_body, status_json};
use crate::pc::setup::{aliases_json, settings_json};
use crate::restore::{self, pick_from_list};
use crate::slip;
use crate::{server_version, St};
use axum::body::Body;
use axum::extract::State;
use axum::http::header::SET_COOKIE;
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::{json, Value};
use std::sync::{Arc, PoisonError};
use std::time::Instant;

/// 연결 정보 한 줄의 나눔표(`<exec 주소>#gpinv1.<공유 키>`).
const LINE_MARK: &str = "#gpinv1.";
/// 공유 키의 글자 수.
const KEY_LEN: usize = 43;

/// 연결 정보 한 줄 → (exec 주소, 공유 키). 빈칸 · 줄바꿈을 모두 빼고(가운데가 끊겨 붙어도 같은 줄이에요: 주소와 키에는 빈칸이
/// 없어요) `#gpinv1.`로 정확히 한 번 나눠요. 주소는
/// `^https://script\.google\.com/(a/macros/[A-Za-z0-9.-]+|macros)/s/[A-Za-z0-9_-]+/exec$`, 키는
/// `^[A-Za-z0-9_-]{43}$`. 아니면 400 `bad_request` `field: "line"`과 무엇을 할지의 글(최종 점검 TEXT-5).
pub fn parse_line(line: &str) -> Result<(String, String), ApiError> {
    let bad = || {
        ApiError::of(Code::BadRequest).field("line").msg(
            "연결 정보 한 줄이 맞지 않아요. 칸을 비우고(Ctrl+A → Delete) [연결 정보 보기]의 한 줄을 통째로 다시 붙여 넣어 주세요",
        )
    };
    let line: String = line.split_whitespace().collect();
    let mut parts = line.split(LINE_MARK);
    let (Some(url), Some(key), None) = (parts.next(), parts.next(), parts.next()) else {
        return Err(bad());
    };
    if !door_url_ok(url) || !key_ok(key) {
        return Err(bad());
    }
    Ok((url.to_string(), key.to_string()))
}

fn door_url_ok(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://script.google.com/") else {
        return false;
    };
    let rest = if let Some(rest) = rest.strip_prefix("macros/s/") {
        rest
    } else if let Some(rest) = rest.strip_prefix("a/macros/") {
        let Some((domain, rest)) = rest.split_once('/') else {
            return false;
        };
        let domain_ok = !domain.is_empty()
            && domain
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'));
        match rest.strip_prefix("s/") {
            Some(rest) if domain_ok => rest,
            _ => return false,
        }
    } else {
        return false;
    };
    rest.strip_suffix("/exec").is_some_and(|id| {
        !id.is_empty()
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    })
}

fn key_ok(key: &str) -> bool {
    key.len() == KEY_LEN
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// 본문의 `admin_pin`(1~64자 글, 빈칸만이 아님: 빈칸뿐이면 입구가 `bad_request`로 답해요). 아니면 400
/// `field: "admin_pin"`.
fn admin_pin(v: &Value) -> Result<String, ApiError> {
    v.get("admin_pin")
        .and_then(Value::as_str)
        .filter(|p| !gateway_blank(p) && p.len() <= PIN_MAX)
        .map(str::to_string)
        .ok_or_else(|| {
            ApiError::of(Code::BadRequest)
                .field("admin_pin")
                .msg(PIN_EMPTY)
        })
}

/// 쓰기 멈춤 까닭 → 상태 글(`not_active` → `moving` → `clock_wrong` → `normal`). 설치 화면은 설치 전에도
/// 이것을 보여 줘요(상태 글의 `setup`은 쓰지 않아요).
fn mode_word(st: &St) -> &'static str {
    match st.mode.write_stop() {
        Some(Code::NotActive) => "not_active",
        Some(Code::Moving) => "moving",
        Some(Code::ClockWrong) => "clock_wrong",
        _ => "normal",
    }
}

/// '재고 서버 아님'일 때만 단추: `units`·`batches`가 모두 비었으면 `"new"`([새로 시작]), 아니면
/// `"this_pc"`([이 PC를 재고 서버로]). 둘 다 `POST claim`이에요. DB를 읽지 못하면 `"this_pc"`(데이터가 있다고
/// 봐요).
pub fn claim_button(st: &St) -> Option<&'static str> {
    if !st.mode.not_active() {
        return None;
    }
    let empty = st
        .db
        .read_sync(|c| {
            Ok(c.query_row(
                "SELECT NOT EXISTS (SELECT 1 FROM units) AND NOT EXISTS (SELECT 1 FROM batches)",
                [],
                |r| r.get::<_, bool>(0),
            )?)
        })
        .unwrap_or(false);
    Some(if empty { "new" } else { "this_pc" })
}

/// 지금 판 번호의 마지막 full 시도 `{at, ok}`(`at` = 끝난 때, 아직이면 시작한 때). 없으면 `null`.
async fn last_full(st: &St) -> Result<Value, ApiError> {
    let epoch = st.settings.epoch();
    let run = st
        .db
        .read(move |c| Ok(last_run(c, "full", &epoch, false)?))
        .await?;
    Ok(match run {
        Some(r) => json!({ "at": r.finished_at.unwrap_or(r.started_at), "ok": r.ok }),
        None => Value::Null,
    })
}

/// `GET /setup/api/state`(`SetupOpen`): 세션이 있어야 하는데 없으면 `{setup_done, need_login:true,
/// server_version}`만. 아니면 연결·모드·단추·공개 주소·되살리기 진행·마지막 full·되살리기 실패(`restore_failed`)·
/// 되살린 때(`restored_at`)까지.
pub async fn state(_g: SetupOpen, State(app): State<SetupApp>, headers: HeaderMap) -> ApiResult {
    let st = &app.st;
    let setup_done = setup_done_at(&st.cfg).is_some();
    if setup_done && !gate::has_session(&headers, &app) {
        return Ok(Out(json!({
            "setup_done": true,
            "need_login": true,
            "server_version": server_version(),
        })));
    }
    let door = st.door.status();
    let restore = st
        .core
        .restore
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    let button = {
        let st = Arc::clone(st);
        tokio::task::spawn_blocking(move || claim_button(&st))
            .await
            .map_err(|_| ApiError::of(Code::Internal))?
    };
    let last_full = last_full(st).await?;
    let restored_at = st.db.read(|c| Ok(restore::restored_at(c)?)).await?;
    Ok(Out(json!({
        "setup_done": setup_done,
        "need_login": false,
        "server_version": server_version(),
        "door_set": st.settings.door_url().is_some() && st.settings.door_key().is_some(),
        "door": {
            "state": door.state.as_str(),
            "last_ok_at": door.last_ok_at,
            "code_ver": door.code_ver,
            "needs_redeploy": door.needs_redeploy,
        },
        "mode": mode_word(st),
        "claim_button": button,
        "public_url": st.settings.public_url(),
        "restore": restore,
        "last_full": last_full,
        "moving_since": st.mode.moving_since(),
        // 바꿔 넣은 DB가 열리지 않아 옛 DB로 켰어요(설치 화면이 '되살렸어요' 대신 그렇게 말해요).
        "restore_failed": st.core.errors().iter().any(|r| r.code == "restore_failed"),
        // 이 자료가 백업에서 되살아난 때(없으면 null). 설치 화면은 되살리기 전·뒤의 이 값이 달라졌을 때만
        // '되살렸어요'라고 해요(받는 도중에 서버가 그냥 다시 켜진 것을 성공으로 보지 않게. 검토 OPS-3).
        "restored_at": restored_at,
    })))
}

/// `POST /setup/api/connect {line}`: 주소·키를 한 쓰기로 넣고 다시 읽은 뒤 판 번호 없는 `hello`(사람이 기다림) →
/// `{result: ok|not_active|bad_key|down}`(`down`이면 `door_state`도). 실패해도 넣은 값은 남아요.
/// 다만 설치를 마쳤고 예전 연결이 틀렸다고 확인되지 않은 서버(재고 서버 자리, 연결 상태가 `bad_key`·`not_active`가
/// 아님)에 다른 한 줄을 넣으면, 먼저 그 한 줄로만 `hello`를 해 보고 된 때만 넣어요. 안 되면 넣지 않고 답에
/// `kept_old: true`를 더해요(옛 카톡에 남은 한 줄 하나로 모든 매장이 끊기지 않게. 점검 MFLOWOPS-1 · MDOCSA-1).
/// 닿지 않거나 사용량이 넘쳐 해 보지도 못했으면 `checked: false`도 더해요(3차 점검 A5-setup-2). 예전 연결이 이미
/// 틀렸으면(출퇴근에서 키를 새로 만든 때) 처음 설치처럼 넣고 나서 해 봐요.
pub async fn connect(_g: SetupGuard, State(st): State<St>, ApiJson(v): ApiJson) -> ApiResult {
    let line = v
        .get("line")
        .and_then(Value::as_str)
        .ok_or_else(|| ApiError::of(Code::BadRequest).field("line"))?;
    let (url, key) = parse_line(line)?;
    // 3차 점검 A5-setup-2: '닿지 않음'·사용량 넘침처럼 키가 틀린 것이 아닌 때에도 예전 연결은 살아 있을 수 있어요.
    let old_state = st.door.status().state;
    let working = setup_done_at(&st.cfg).is_some()
        && !matches!(old_state, DoorState::BadKey | DoorState::NotActive)
        && !st.mode.not_active()
        && st
            .settings
            .door_url()
            .zip(st.settings.door_key())
            .is_some_and(|(old_url, old_key)| old_url != url || old_key != key);
    if working {
        if let Err(e) = st.door.try_hello(&url, &key).await {
            let mut out = connect_failed(&st, e);
            out["kept_old"] = json!(true);
            // 닿지 않음 · 사용량 넘침이면 그 한 줄이 틀렸다고 확인한 것이 아니라 해 보지 못했어요(화면이 닿지 않음은
            // '잠시 뒤 다시', 사용량은 '하루쯤 지나면 다시'라고 해요. 4차 점검 B5-setup-3). 오래된 배포 · 접근 설정은 그
            // 한 줄의 배포가 답한 것이라 확인한 거예요(검토 반영).
            if out["result"] == json!("down")
                && matches!(out["door_state"].as_str(), Some("unreachable" | "quota"))
            {
                out["checked"] = json!(false);
            }
            log_connect(&st, &out);
            return Ok(Out(out));
        }
    }
    st.db
        .write(move |tx| {
            set_json(tx, "door_url", &json!(url))?;
            set_json(tx, "door_key", &json!(key))?;
            Ok(())
        })
        .await?;
    st.settings.reload(&st.db).await?;
    let reply = if working && old_state == DoorState::Ok {
        // 넣기 전에 그 한 줄로 이미 됐어요.
        Ok(())
    } else {
        // 예전 상태가 `ok`가 아니었으면 넣은 값으로 한 번 더 불러 연결 상태도 새로 봐요(`try_hello`는 상태를 남기지
        // 않아요. 3차 점검 A5-setup-2).
        st.door
            .call_without_epoch(
                "hello",
                json!({ "server_version": server_version() }),
                CallClass::Person,
            )
            .await
            .map(|_| ())
    };
    let out = match reply {
        Ok(()) => json!({ "result": "ok" }),
        Err(e) => connect_failed(&st, e),
    };
    log_connect(&st, &out);
    Ok(Out(out))
}

/// [연결 확인]이 안 됐을 때의 답.
fn connect_failed(st: &St, e: DoorErr) -> Value {
    match e {
        DoorErr::Refused { code, .. } if code == "not_active" => json!({ "result": "not_active" }),
        DoorErr::Down(DoorState::BadKey) => json!({ "result": "bad_key" }),
        DoorErr::Down(state) => json!({ "result": "down", "door_state": state.as_str() }),
        DoorErr::Refused { .. } => {
            json!({ "result": "down", "door_state": st.door.status().state.as_str() })
        }
    }
}

fn log_connect(st: &St, out: &Value) {
    st.log.line(
        "setup_connect",
        &[
            (
                "result",
                out["result"].as_str().unwrap_or_default().to_string(),
            ),
            ("kept_old", (out["kept_old"] == json!(true)).to_string()),
        ],
    );
}

/// `POST /setup/api/claim {admin_pin}`: 입구 `claim`(판 번호 없이) → 거절은 입구 답 그대로 → 성공이면
/// `hello_once`(판 번호를 새로 만들고 '재고 서버 아님'에서 나와요) → `{claimed:true, mode}`.
pub async fn claim(_g: SetupGuard, State(st): State<St>, ApiJson(v): ApiJson) -> ApiResult {
    let pin = admin_pin(&v)?;
    let call = st
        .door
        .call_without_epoch("claim", json!({ "admin_pin": pin }), CallClass::Person);
    // 관리자 비밀번호 틀림을 설치 화면 세션 몫으로 세요(3차 점검 A3-auth-2 · 4차 점검 B2-login-1).
    let claimed = setup_pin_call(&st, SETUP_STEP_KEY, SETUP_IP, call)
        .await
        .and_then(|r| r.map_err(|e| door_to_api(&e)));
    if let Err(err) = claimed {
        st.log
            .line("setup_claim", &[("result", err.code.to_string())]);
        return Err(err);
    }
    let hello = jobs::hello_once(&st).await;
    st.log.line(
        "setup_claim",
        &[
            ("result", "ok".to_string()),
            ("hello", format!("{hello:?}").to_ascii_lowercase()),
        ],
    );
    Ok(Out(json!({ "claimed": true, "mode": mode_word(&st) })))
}

/// 입구의 `backup_list`(판 번호 없이, 사람이 기다림). 입구가 드라이브에 쌓인 백업 폴더마다 하나씩 물어서, 한 달쯤 지나면
/// 사람 한도(8초)를 넘기 쉬워요. 그래서 조각 올리기와 같은 긴 기한(120초)과 백업만의 자리로 물어요(검토 GASREAL-2).
/// 관리자 비밀번호 틀림은 설치 화면 세션 몫(`SETUP_STEP_KEY`)으로 세요(3차 점검 A3-auth-2 · 4차 점검 B2-login-1). 막힘은
/// 설치 화면 세션의 것(`setup_pin_call`: 짝 잠금과 모두의 10번)만 봐요.
async fn backup_list(st: &St, pin: &str) -> Result<Value, ApiError> {
    let call = st.door.call_without_epoch(
        "backup_list",
        json!({ "admin_pin": pin }),
        CallClass::BackupPart,
    );
    setup_pin_call(st, SETUP_STEP_KEY, SETUP_IP, call)
        .await?
        .map_err(|e| door_to_api(&e))
}

/// `POST /setup/api/restore/list {admin_pin}` → `{current_epoch, epochs, photos}`.
pub async fn restore_list(_g: SetupGuard, State(st): State<St>, ApiJson(v): ApiJson) -> ApiResult {
    let pin = admin_pin(&v)?;
    let list = backup_list(&st, &pin).await?;
    Ok(Out(json!({
        "current_epoch": list["current_epoch"],
        "epochs": list["epochs"],
        "photos": list["photos"],
    })))
}

/// `POST /setup/api/restore/start {admin_pin, epoch?}`: 목록을 다시 받아 고르고(없으면 409 `bad_state`)
/// 되살리기를 시작해요 → `{started:true, pick}`.
pub async fn restore_start(_g: SetupGuard, State(st): State<St>, ApiJson(v): ApiJson) -> ApiResult {
    let pin = admin_pin(&v)?;
    let epoch = match v.get("epoch") {
        None | Some(Value::Null) => None,
        Some(Value::String(e)) => Some(e.clone()),
        Some(_) => return Err(ApiError::of(Code::BadRequest).field("epoch")),
    };
    let list = backup_list(&st, &pin).await?;
    let pick =
        pick_from_list(&list, epoch.as_deref()).ok_or_else(|| ApiError::of(Code::BadState))?;
    restore::start(&st, pin, pick.clone())?;
    st.log
        .line("setup_restore", &[("epoch", pick.epoch.clone())]);
    Ok(Out(json!({ "started": true, "pick": pick })))
}

/// `GET /setup/api/restore/progress` → 되살리기 진행.
pub async fn restore_progress(_g: SetupGuard, State(st): State<St>) -> ApiResult {
    let p = st
        .core
        .restore
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    Ok(Out(json!(p)))
}

/// 공개 주소가 꼴이 아닐 때 설치 화면에 띄우는 글.
const PUBLIC_URL_FORM: &str = "공개 주소는 https://inv.도메인 꼴로 넣어 주세요(끝에 / 없이)";

/// 받은 공개 주소를 다듬어요: 앞뒤 빈칸을 떼고, 끝의 `/` 하나를 떼고, 모두 소문자로 바꿔요.
fn tidy_public_url(u: &str) -> String {
    let u = u.trim();
    u.strip_suffix('/').unwrap_or(u).to_ascii_lowercase()
}

/// `POST /setup/api/public-url {url}`: 다듬은 뒤(`tidy_public_url`) 꼴(약속 3-2)이 아니면 400 `field: "url"`과 꼴을
/// 알려 주는 글 → 저장·다시 읽기 → `hello`(판 번호 있음, 실패해도 저장은 그대로) → `{saved:true}`.
pub async fn public_url(_g: SetupGuard, State(st): State<St>, ApiJson(v): ApiJson) -> ApiResult {
    let url = v
        .get("url")
        .and_then(Value::as_str)
        .map(tidy_public_url)
        .filter(|u| public_url_ok(u))
        .ok_or_else(|| {
            ApiError::of(Code::BadRequest)
                .field("url")
                .msg(PUBLIC_URL_FORM)
        })?;
    let stored = url.clone();
    st.db
        .write(move |tx| Ok(set_json(tx, "public_url", &json!(stored))?))
        .await?;
    st.settings.reload(&st.db).await?;
    let told = st.door.hello(Some(&url)).await.is_ok();
    st.log
        .line("setup_public_url", &[("door_told", told.to_string())]);
    Ok(Out(json!({ "saved": true })))
}

/// `POST /setup/api/probe`(본문은 읽어 버려요): 입구가 공개 주소를 밖에서 열어 봐요 → `{reachable, http, ms,
/// ours}`. 입구가 공개 주소를 모르면 `{reachable:false, reason:"no_public_url"}`, 연결이 안 되면 그 상태 글.
pub async fn probe(_g: SetupGuard, State(st): State<St>, body: Body) -> ApiResult {
    drain(body, DRAIN_MAX).await;
    let out = match st.door.call("probe", json!({}), CallClass::Probe).await {
        Ok(v) => {
            let reachable = v["reachable"].as_bool().unwrap_or(false);
            let ours = reachable && v["epoch"].as_str() == Some(st.settings.epoch().as_str());
            json!({ "reachable": reachable, "http": v["http"], "ms": v["ms"], "ours": ours })
        }
        Err(DoorErr::Refused { code, .. }) => json!({ "reachable": false, "reason": code }),
        Err(DoorErr::Down(state)) => json!({ "reachable": false, "reason": state.as_str() }),
    };
    Ok(Out(out))
}

/// `GET /setup/api/checks` → `{office_names, unmapped, pending_browsers, pc_url}`.
pub async fn checks(_g: SetupGuard, State(st): State<St>) -> ApiResult {
    let office_names = settings_json(&st)["office_names"].clone();
    let (unmapped, pending) = st
        .db
        .read(|c| {
            let aliases = aliases_json(c)?;
            let pending: i64 = c.query_row(
                "SELECT COUNT(*) FROM devices WHERE kind = 'pc' AND state = 'pending'",
                [],
                |r| r.get(0),
            )?;
            Ok((aliases["unmapped"].clone(), pending))
        })
        .await?;
    Ok(Out(json!({
        "office_names": office_names,
        "unmapped": unmapped,
        "pending_browsers": pending,
        "pc_url": st.settings.public_url().map(|u| format!("{u}/pc")),
    })))
}

/// `POST /setup/api/finish`: 연결(`door`) → 재고 서버(`claim`) → 공개 주소(`public_url`)가 없으면 409
/// `bad_state`와 그 `field` → 설치 끝 파일 → 바쁜 때가 아니면 뒤에서 첫 full 뒤 시작 상태(`start`), 바쁜 때면
/// `tick`에 맡겨요 → `{done:true, backup: "running"|"later"}`. 끝낸 브라우저에 세션 쿠키를 줘요(첫 백업
/// 결과를 보려고요).
pub async fn finish(
    _g: SetupGuard,
    State(app): State<SetupApp>,
    body: Body,
) -> Result<Response, ApiError> {
    drain(body, DRAIN_MAX).await;
    let st = &app.st;
    let refuse = |field: &str| Err(ApiError::of(Code::BadState).field(field));
    if st.settings.door_url().is_none() || st.settings.door_key().is_none() {
        return refuse("door");
    }
    if st.mode.not_active() {
        return refuse("claim");
    }
    if st.settings.public_url().is_none() {
        return refuse("public_url");
    }
    let now = st.clock.now_ms();
    let cfg = st.cfg.clone();
    tokio::task::spawn_blocking(move || mark_setup_done(&cfg, now))
        .await
        .map_err(|_| ApiError::of(Code::Internal))?
        .map_err(|_| ApiError::of(Code::Internal))?;
    let backup = if busy(now) {
        "later"
    } else {
        let st = Arc::clone(st);
        tokio::spawn(async move {
            // 결과는 `run_full`이 장부·로그·오류 표에 남겨요. 시작 상태는 그 결과를 실어 가요.
            let _ = backup::full::run_full(&st).await;
            if let Err(code) = send_status(&st, "start").await {
                st.log.line(
                    "status",
                    &[("reason", "start".to_string()), ("result", code)],
                );
            }
        });
        "running"
    };
    st.log
        .line("setup_finished", &[("backup", backup.to_string())]);
    let token = app.ctx.new_session(now);
    let mut res = Out(json!({ "done": true, "backup": backup })).into_response();
    if let Some(c) = session_cookie(&token) {
        res.headers_mut().insert(SET_COOKIE, c);
    }
    Ok(res)
}

/// `POST /setup/api/move {on}`(PC 옮기기): `on: true` → 옮기는 중(파일에 남아요)으로 들어가고, 아직 안 맡긴 접수 열쇠를
/// 입구에 맡긴 뒤([`leave_slip_key`]. 못 맡기면 옮기는 중에서 나와 까닭을 답해요) 뒤에서 마지막 백업 →
/// `{moving:true, backup:"running"}`. '재고 서버 아님'이면 409 `bad_state`. `on: false` → 옮기는 중에서 나와요 →
/// `{moving:false}`. `on`이 참·거짓이 아니면 400 `field: "on"`.
pub async fn move_mode(_g: SetupGuard, State(st): State<St>, ApiJson(v): ApiJson) -> ApiResult {
    let Some(on) = v.get("on").and_then(Value::as_bool) else {
        return Err(ApiError::of(Code::BadRequest).field("on"));
    };
    if !on {
        st.mode.leave_moving();
        st.log.line("moving", &[("on", "false".to_string())]);
        return Ok(Out(json!({ "moving": false })));
    }
    let since = st.clock.now_ms();
    if !st.mode.enter_moving(since) {
        return Err(ApiError::of(Code::BadState));
    }
    st.log.line("moving", &[("on", "true".to_string())]);
    // 맡기는 답을 기다리다 설치 화면을 닫아도 끝까지 하게 따로 띄워요(못 맡겼으면 옮기는 중에서 꼭 나와야 해요).
    let job = Arc::clone(&st);
    let ready = tokio::spawn(async move {
        if let Err(e) = leave_slip_key(&job).await {
            // 그사이 취소하고 다시 눌러 새로 시작한 옮기기는 풀지 않아요.
            if job.mode.moving_since() == Some(since) {
                job.mode.leave_moving();
                job.log.line(
                    "moving",
                    &[
                        ("on", "false".to_string()),
                        ("reason", "slip_key".to_string()),
                    ],
                );
            }
            return Err(e);
        }
        tokio::spawn(async move {
            let _ = backup::full::move_backup(&job).await;
        });
        Ok(())
    });
    ready.await.map_err(|_| ApiError::of(Code::Internal))??;
    Ok(Out(json!({ "moving": true, "backup": "running" })))
}

/// 옮기기의 마지막 백업 바로 앞에서 접수 열쇠를 입구에 맡겨요(BRIDGE-1). 열쇠는 백업에 없어서, 맡기지 않고 옮기면 새
/// PC가 접수의 손님 칸을 못 읽어요. 열쇠가 없거나(접수를 한 번도 안 받음) 이미 맡겼으면 아무 일도 없고, 접수에 맞는
/// 열쇠가 있는데 못 맡겼을 때만 실패예요(까닭과 할 일을 말해요).
async fn leave_slip_key(st: &St) -> Result<(), ApiError> {
    slip::escrow_now(st).await;
    let dir = st.cfg.data_dir.clone();
    let key = st.db.read(move |c| Ok(slip::lock::state(c, &dir)?)).await?;
    if key != "unescrowed" {
        return Ok(());
    }
    Err(if st.mode.not_active() {
        ApiError::of(Code::NotActive)
    } else if st.slip.escrow_clash() {
        ApiError::of(Code::BadState).msg(
            "출퇴근에 다른 접수 열쇠가 있어서 옮기기를 시작하지 않았어요. PC 화면 [설정] ⑧ 판매 장부 연결에서 [이 PC 열쇠 맡기기]를 누르고 [PC 옮기기]를 다시 눌러 주세요",
        )
    } else {
        ApiError::of(Code::AttendanceDown).msg(
            "접수 열쇠를 출퇴근에 맡기지 못해서 옮기기를 시작하지 않았어요. 인터넷과 출퇴근 연결을 확인하고 [PC 옮기기]를 다시 눌러 주세요",
        )
    })
}

/// `GET /setup/api/status` → 1B의 서버 상태(약속 2-13의 칸 차례).
pub async fn status(_g: SetupGuard, State(st): State<St>) -> Result<Response, ApiError> {
    Ok(status_body(&status_json(&st).await?))
}

/// `POST /setup/api/update-now`(본문은 읽어 버려요): 1B와 같아요. 지금 할 수 없으면 409 `bad_state`.
pub async fn update_now(_g: SetupGuard, State(st): State<St>, body: Body) -> ApiResult {
    drain(body, DRAIN_MAX).await;
    let ops = st.ops.get();
    ops.refresh().await;
    if !ops.can_update_now() {
        return Err(ApiError::of(Code::BadState));
    }
    ops.update_now()?;
    Ok(Out(json!({ "started": true })))
}

/// 큰 조각 시험의 사진 묶음: `BUNDLE_MAGIC` + 무작위 바이트 한 장(`<sha256>\t<크기>\n` + 바이트), 모두 정확히
/// `PART_MAX`(4,194,304) 바이트.
fn big_bundle() -> Result<Vec<u8>, ApiError> {
    // 머리 줄의 크기 글자 수는 7자예요(4,194,225).
    let size = PART_MAX - BUNDLE_MAGIC.len() - 64 - 1 - 7 - 1;
    let mut photo = vec![0u8; size];
    SystemRandom::new()
        .fill(&mut photo)
        .map_err(|_| ApiError::of(Code::Internal))?;
    let mut out = Vec::with_capacity(PART_MAX);
    out.extend_from_slice(BUNDLE_MAGIC);
    out.extend_from_slice(format!("{}\t{size}\n", ids::sha256_hex(&photo)).as_bytes());
    out.extend_from_slice(&photo);
    if out.len() != PART_MAX {
        return Err(ApiError::of(Code::Internal));
    }
    Ok(out)
}

/// 올린 묶음을 `backup_get`(목록 파일 → `seq: 1`)으로 받아 SHA-256을 맞춰 봐요. 실패는 코드. 실제
/// 되살리기(`restore.rs`)처럼 뒤의 일 한도(`Background`, 30초)로 받아요. 4MB 조각은 사람 한도(8초)를 넘기기
/// 쉬워서, 되살리기는 되는데 시험만 실패하는 일이 없게요.
async fn fetch_back(st: &St, pin: &str, id: &str, sha: &str) -> Result<(), String> {
    let get = |fields: Value| async move {
        st.door
            .call_without_epoch("backup_get", fields, CallClass::Background)
            .await
            .map_err(|e| backup::door_err(e).code())
    };
    let reply = get(json!({ "admin_pin": pin, "backup_id": id })).await?;
    let parts = reply["manifest"]["parts"].as_array().map_or(0, Vec::len);
    if reply["manifest"]["sha256"].as_str() != Some(sha) || parts != 1 {
        return Err("bad_manifest".to_string());
    }
    let reply = get(json!({ "admin_pin": pin, "backup_id": id, "seq": 1 })).await?;
    let bytes = reply["data"]
        .as_str()
        .and_then(|d| BASE64.decode(d).ok())
        .ok_or_else(|| "bad_hash".to_string())?;
    if ids::sha256_hex(&bytes) != sha {
        return Err("bad_hash".to_string());
    }
    Ok(())
}

/// `POST /setup/api/big-part-check {admin_pin}`(설치 끝 뒤에만, 아니면 409 `bad_state`): 4MB 사진 묶음 하나를
/// 조각 하나로 올리고(`photos-<지금>`) 받아 봐요 → `{ok:true, up_ms, down_ms}` 또는 `{ok:false, code}`.
/// 장부·사진 커서에는 남기지 않아요. 올리기 전에 관리자 비밀번호를 되살리기 목록(`backup_list`)으로 먼저 확인해요: 받아 보는
/// `backup_get`도 입구가 관리자 창에서 세는데 서버 셈을 지나지 않아서, 서버 셈이 찬 뒤에도 이 길로 입구의 열한 번째에
/// 닿았어요(새 눈 검토, 3차 점검 A3-auth-2). 틀리면 올리지 않고 입구 답 그대로(401), 막혔으면 429예요.
pub async fn big_part_check(
    _g: SetupGuard,
    State(st): State<St>,
    ApiJson(v): ApiJson,
) -> ApiResult {
    if setup_done_at(&st.cfg).is_none() {
        return Err(ApiError::of(Code::BadState));
    }
    let pin = admin_pin(&v)?;
    backup_list(&st, &pin).await?;
    let bytes = tokio::task::spawn_blocking(big_bundle)
        .await
        .map_err(|_| ApiError::of(Code::Internal))??;
    let id = photos_id(st.clock.now_ms());
    let m = make_manifest(&st, "photos", &id, None, None, &bytes);
    let started = Instant::now();
    let uploaded = upload(&st, &m, &bytes)
        .await
        .map_err(|e: BackupErr| e.code());
    let up_ms = started.elapsed().as_millis() as u64;
    let started = Instant::now();
    let result = match uploaded {
        Ok(()) => fetch_back(&st, &pin, &id, &m.sha256).await,
        Err(code) => Err(code),
    };
    let down_ms = started.elapsed().as_millis() as u64;
    drop(pin);
    let out = match &result {
        Ok(()) => json!({ "ok": true, "up_ms": up_ms, "down_ms": down_ms }),
        Err(code) => json!({ "ok": false, "code": code }),
    };
    st.log.line(
        "setup_big_part",
        &[("result", result.err().unwrap_or_else(|| "ok".to_string()))],
    );
    Ok(Out(out))
}
