//! 진짜 출퇴근 입구: 구글 Apps Script 웹 앱에 HTTPS로 봉투를 보내요(약속 3-1).
//! `https://script.google.com/`에만 POST 하고, `https://script.googleusercontent.com/`으로 넘기는
//! 302·303만 GET으로 한 번 따라가요.

use super::{Door, DoorState, RawReply};
use crate::limits;
use serde_json::Value;
use std::time::{Duration, Instant};
use ureq::http::Response;
use ureq::{Agent, Body};

const POST_PREFIX: &str = "https://script.google.com/";
const REDIRECT_PREFIX: &str = "https://script.googleusercontent.com/";
const USER_AGENT: &str = concat!("goodphone-server/", env!("CARGO_PKG_VERSION"));

/// 끝에서 끝 시험(`e2e` 피처)만: `http://127.0.0.1:<포트>/` 꼴이면 `https://script.google.com/` 앞머리를 이
/// 값으로 바꿔 보내요(넘김 앞머리도 같은 값). 피처가 없는 exe에는 이 코드가 없어요.
#[cfg(feature = "e2e")]
pub const E2E_DOOR_ENV: &str = "GP_E2E_DOOR";

/// 진짜 입구. 보낼 곳과 따라갈 곳의 앞머리를 정해 둬요(시험만 바꿔요).
pub struct HttpDoor {
    post_prefix: String,
    redirect_prefix: String,
    /// `e2e`: `POST_PREFIX` 대신 보낼 이 PC 안의 가짜 입구 주소.
    #[cfg(feature = "e2e")]
    e2e_base: Option<String>,
}

/// `GP_E2E_DOOR`가 `http://127.0.0.1:<포트>/` 꼴이면 그 값.
#[cfg(feature = "e2e")]
fn e2e_base() -> Option<String> {
    let v = std::env::var(E2E_DOOR_ENV).ok()?;
    let port = v.strip_prefix("http://127.0.0.1:")?.strip_suffix('/')?;
    let ok = !port.is_empty()
        && port.bytes().all(|b| b.is_ascii_digit())
        && port.parse::<u16>().is_ok_and(|p| p > 0);
    ok.then_some(v)
}

impl HttpDoor {
    pub fn new() -> HttpDoor {
        #[cfg(feature = "e2e")]
        if let Some(base) = e2e_base() {
            return HttpDoor {
                post_prefix: POST_PREFIX.to_string(),
                redirect_prefix: base.clone(),
                e2e_base: Some(base),
            };
        }
        HttpDoor {
            post_prefix: POST_PREFIX.to_string(),
            redirect_prefix: REDIRECT_PREFIX.to_string(),
            #[cfg(feature = "e2e")]
            e2e_base: None,
        }
    }

    /// 시험이 로컬 주소(예: `http://127.0.0.1:`)를 허락하게 해요.
    #[cfg(any(test, feature = "testkit"))]
    pub fn with_hosts(post_prefix: &str, redirect_prefix: &str) -> HttpDoor {
        HttpDoor {
            post_prefix: post_prefix.to_string(),
            redirect_prefix: redirect_prefix.to_string(),
            #[cfg(feature = "e2e")]
            e2e_base: None,
        }
    }
}

impl Default for HttpDoor {
    fn default() -> Self {
        HttpDoor::new()
    }
}

impl Door for HttpDoor {
    fn send(&self, url: &str, envelope: &Value, timeout: Duration) -> RawReply {
        if !url.starts_with(&self.post_prefix) {
            return RawReply::NoAnswer;
        }
        #[cfg(feature = "e2e")]
        let rewritten = self
            .e2e_base
            .as_ref()
            .and_then(|base| Some(format!("{base}{}", url.strip_prefix(POST_PREFIX)?)));
        #[cfg(feature = "e2e")]
        let url = rewritten.as_deref().unwrap_or(url);
        let started = Instant::now();
        let agent: Agent = Agent::config_builder()
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_global(Some(timeout))
            .user_agent(USER_AGENT)
            .build()
            .into();
        let Ok(first) = agent
            .post(url)
            .header("Content-Type", "application/json")
            .send(envelope.to_string())
        else {
            return RawReply::NoAnswer;
        };
        let status = first.status().as_u16();
        let next = location(&first)
            .filter(|to| matches!(status, 302 | 303) && to.starts_with(&self.redirect_prefix));
        let Some(next) = next else {
            return finish(first);
        };
        drop(first);
        let left = timeout.saturating_sub(started.elapsed());
        if left.is_zero() {
            return RawReply::NoAnswer;
        }
        // GET이 실패하면(연결·기한·TLS) GET을 다시 하지 않아요. 부르는 쪽이 같은 `req`로 POST부터 다시 해요.
        match agent
            .get(next.as_str())
            .config()
            .timeout_global(Some(left))
            .build()
            .call()
        {
            Ok(reply) => finish(reply),
            Err(_) => RawReply::NoAnswer,
        }
    }
}

fn location(reply: &Response<Body>) -> Option<String> {
    reply
        .headers()
        .get("location")?
        .to_str()
        .ok()
        .map(str::to_string)
}

/// 답을 `DOOR_REPLY_MAX`(8MB)까지 읽어요. 넘기는 답이 아니고 본문이 JSON 객체면 `Json`, 아니면 나눠 봐요. 너무 크거나
/// 객체가 아닌 JSON은 입구의 답 꼴이 아니라 `OldDeploy`예요. 구글이 잠깐 못 받은 것(429 · 5xx의 화면)은 답이 없는 것과
/// 같아요: 부르는 쪽이 기한 안에서 같은 `req`로 다시 보내요(점검 GASREAL-3).
fn finish(mut reply: Response<Body>) -> RawReply {
    let status = reply.status().as_u16();
    let location = location(&reply);
    let body = match reply
        .body_mut()
        .with_config()
        .limit(limits::DOOR_REPLY_MAX)
        .read_to_vec()
    {
        Ok(body) => body,
        Err(ureq::Error::BodyExceedsLimit(_)) => return RawReply::NonJson(DoorState::OldDeploy),
        Err(_) => return RawReply::NoAnswer,
    };
    let json = serde_json::from_slice::<Value>(&body).ok();
    if !(300..400).contains(&status) {
        if let Some(json @ Value::Object(_)) = json {
            return RawReply::Json(json);
        }
    }
    match classify_non_json(
        status,
        location.as_deref(),
        &String::from_utf8_lossy(&body),
    ) {
        DoorState::Unreachable if json.is_some() => RawReply::NonJson(DoorState::OldDeploy),
        DoorState::Unreachable if status == 429 || status >= 500 => RawReply::NoAnswer,
        state => RawReply::NonJson(state),
    }
}

/// JSON이 아닌 답을 나눠 봐요(약속 1-9). 먼저 맞는 것:
/// ① 구글 로그인 화면으로 넘기거나(`Location`이 `accounts.google.com`) 본문에 `accounts.google.com`·
/// `ServiceLogin`이 있음 → `AccessSetting`(웹 앱 액세스 설정)
/// ② 본문에 사용량 초과의 글(대소문자 무시) → `Quota`
/// ③ 다른 곳으로 넘기거나, 본문에 `doPost`('함수를 찾을 수 없음' 화면. 함수 이름은 어느 말의 화면에나 있어요)나 승인이
/// 필요하다는 글이 있음 → `OldDeploy`(새 버전으로 배포)
/// ④ 그 밖(구글이 잠깐 탈 난 화면: 5xx, '스크립트가 너무 많이 돌아요' 등) → `Unreachable`. 기다리면 풀리는 것이라 다시
/// 배포하라고 하지 않아요(점검 GASREAL-3).
pub fn classify_non_json(status: u16, location: Option<&str>, body: &str) -> DoorState {
    let moved = (300..400).contains(&status);
    let to_login = moved
        && location
            .and_then(url_host)
            .is_some_and(|host| host.eq_ignore_ascii_case("accounts.google.com"));
    if to_login || body.contains("accounts.google.com") || body.contains("ServiceLogin") {
        return DoorState::AccessSetting;
    }
    let lower = body.to_lowercase();
    if ["too many times", "quota", "너무 많이", "할당량"]
        .iter()
        .any(|words| lower.contains(words))
    {
        return DoorState::Quota;
    }
    let old = ["dopost", "authorization is required", "승인이 필요"]
        .iter()
        .any(|words| lower.contains(words));
    if moved || old {
        return DoorState::OldDeploy;
    }
    DoorState::Unreachable
}

/// 주소의 호스트(`https://사용자@호스트:포트/길` → `호스트`).
fn url_host(url: &str) -> Option<&str> {
    let (_, rest) = url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    host_port.split(':').next()
}
