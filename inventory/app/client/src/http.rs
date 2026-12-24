//! 서버와 이야기하는 층(ureq, 동기)과 답 나누기(약속 0-3), 폰 시계 차이(약속 0-2).
//!
//! 열쇠·대기표·비밀번호를 든 값(`Key`, `Answer`)에는 `Debug`를 붙이지 않아요(로그에 새지 않게).

use crate::{APP_VERSION, USER_AGENT};
use serde::Serialize;
use serde_json::{Map, Value};
use std::sync::Arc;
use std::time::Duration;
use ureq::Agent;

/// 폰 시계(ms). 시험은 정해 둔 시계를 넣어요.
pub trait PhoneClock: Send + Sync {
    fn now_ms(&self) -> i64;
}

/// 진짜 폰 시계.
pub struct SystemClock;

impl PhoneClock for SystemClock {
    fn now_ms(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }
}

/// 앱 열쇠(`gp1_…`) 또는 대기표. `Debug` 없음.
pub struct Key(pub String);

/// 시간 제한: 연결 10초 · 요청 30초 · 사진 120초 · 로그인 60초.
#[derive(Clone, Copy)]
pub struct Timeouts {
    pub connect: Duration,
    pub request: Duration,
    pub photo: Duration,
    pub login: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Timeouts {
            connect: Duration::from_secs(10),
            request: Duration::from_secs(30),
            photo: Duration::from_secs(120),
            login: Duration::from_secs(60),
        }
    }
}

/// 본문 읽기 한도(넘으면 JSON 아님으로 쳐요).
const BODY_MAX: u64 = 1_048_576;
/// 상담 자료 답의 본문 한도: 자료 묶음 6MB(약속 0-2) + 겉 칸 여유.
pub const SALES_BODY_MAX: u64 = 6 * 1024 * 1024 + 65_536;

pub struct Api {
    base: String,
    agent: Agent,
    photo_agent: Agent,
    login: Duration,
    clock: Arc<dyn PhoneClock>,
}

/// 서버의 답 하나. `status == None`은 연결 실패·시간 초과·인증서 실패예요. `Debug` 없음(로그인 답에 열쇠가 있어요).
#[derive(Clone)]
pub struct Answer {
    pub status: Option<u16>,
    pub json: Option<Map<String, Value>>,
    pub epoch: Option<String>,
    pub now_ms: Option<i64>,
    pub at_phone_ms: i64,
}

impl Answer {
    /// 200이고 본문이 JSON 객체.
    pub fn ok(&self) -> bool {
        self.status == Some(200) && self.json.is_some()
    }

    fn error(&self) -> Option<&Map<String, Value>> {
        self.json.as_ref()?.get("error")?.as_object()
    }

    /// `{"error":{"code":…}}`의 코드.
    pub fn code(&self) -> Option<&str> {
        self.error()?.get("code")?.as_str()
    }

    pub fn message(&self) -> Option<&str> {
        self.error()?.get("message")?.as_str()
    }

    pub fn retry_after_s(&self) -> Option<u64> {
        self.error()?.get("retry_after_s")?.as_u64()
    }

    /// 폰 시계 차이와 판 번호를 칠 수 있는 답: 두 머리글 + 503 아님 + JSON 객체 + `hello` 아님(약속 0-2, 2-5).
    pub fn counts(&self, hello: bool) -> bool {
        !hello
            && self.status.is_some()
            && self.status != Some(503)
            && self.json.is_some()
            && self.epoch.is_some()
            && self.now_ms.is_some()
    }

    /// `counts`면 `X-Gp-Now − 받은 순간의 폰 시각`.
    pub fn offset_ms(&self, hello: bool) -> Option<i64> {
        if self.counts(hello) {
            Some(self.now_ms? - self.at_phone_ms)
        } else {
            None
        }
    }
}

fn agent(connect: Duration, global: Duration) -> Agent {
    Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_connect(Some(connect))
        .timeout_global(Some(global))
        .user_agent(USER_AGENT)
        .build()
        .new_agent()
}

impl Api {
    pub fn new(base: &str, t: Timeouts, clock: Arc<dyn PhoneClock>) -> Api {
        Api {
            base: base.trim_end_matches('/').to_string(),
            agent: agent(t.connect, t.request),
            photo_agent: agent(t.connect, t.photo),
            login: t.login,
            clock,
        }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub fn now_ms(&self) -> i64 {
        self.clock.now_ms()
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base, path)
    }

    pub fn get(&self, path: &str, key: Option<&Key>) -> Answer {
        let mut req = self.agent.get(&self.url(path)).header("X-Gp-App-Version", APP_VERSION);
        if let Some(k) = key {
            req = req.header("Authorization", format!("Bearer {}", k.0));
        }
        self.finish(req.call())
    }

    /// 큰 JSON 답(상담 자료): 사진과 같은 긴 시간(120초), 본문 한도 `SALES_BODY_MAX`. 나머지는 `get`과 같아요.
    pub fn get_big(&self, path: &str, key: Option<&Key>) -> Answer {
        let mut req = self.photo_agent.get(&self.url(path)).header("X-Gp-App-Version", APP_VERSION);
        if let Some(k) = key {
            req = req.header("Authorization", format!("Bearer {}", k.0));
        }
        self.finish_with(req.call(), SALES_BODY_MAX)
    }

    /// 바이트 답(상담 그림): 사진 쪽 시간(120초). 200이면 몸을 `limit`까지 바이트로 읽어요(넘거나 못 읽으면 `None`,
    /// `Answer.json`은 `None`). 200이 아니면 `get`처럼 몸을 JSON으로 읽고 바이트는 `None`.
    pub fn get_bytes(&self, path: &str, key: Option<&Key>, limit: u64) -> (Answer, Option<Vec<u8>>) {
        let mut req = self.photo_agent.get(&self.url(path)).header("X-Gp-App-Version", APP_VERSION);
        if let Some(k) = key {
            req = req.header("Authorization", format!("Bearer {}", k.0));
        }
        match req.call() {
            Ok(mut resp) if resp.status().as_u16() == 200 => {
                let at_phone_ms = self.clock.now_ms();
                let (epoch, now_ms) = gp_heads(&resp);
                let bytes = resp.body_mut().with_config().limit(limit).read_to_vec().ok();
                (Answer { status: Some(200), json: None, epoch, now_ms, at_phone_ms }, bytes)
            }
            other => (self.finish(other), None),
        }
    }

    /// `login: true`면 요청 시간을 로그인 시간(60초)으로 늘려요.
    pub fn post(&self, path: &str, key: Option<&Key>, body: &Value, login: bool) -> Answer {
        let mut req = self
            .agent
            .post(&self.url(path))
            .header("X-Gp-App-Version", APP_VERSION)
            .header("Content-Type", "application/json");
        if let Some(k) = key {
            req = req.header("Authorization", format!("Bearer {}", k.0));
        }
        if login {
            req = req.config().timeout_global(Some(self.login)).build();
        }
        self.finish(req.send(body.to_string().as_bytes()))
    }

    /// 요청 전체 기한을 `within`으로 정한 POST(접수: 서버가 장부 넣기를 기다려요). 나머지는 `post`와 같아요.
    pub fn post_within(&self, path: &str, key: Option<&Key>, body: &Value, within: Duration) -> Answer {
        let mut req = self
            .agent
            .post(&self.url(path))
            .header("X-Gp-App-Version", APP_VERSION)
            .header("Content-Type", "application/json");
        if let Some(k) = key {
            req = req.header("Authorization", format!("Bearer {}", k.0));
        }
        let req = req.config().timeout_global(Some(within)).build();
        self.finish(req.send(body.to_string().as_bytes()))
    }

    pub fn put_jpeg(&self, path: &str, key: &Key, bytes: &[u8]) -> Answer {
        let req = self
            .photo_agent
            .put(&self.url(path))
            .header("X-Gp-App-Version", APP_VERSION)
            .header("Content-Type", "image/jpeg")
            .header("Authorization", format!("Bearer {}", key.0));
        self.finish(req.send(bytes))
    }

    fn finish(&self, res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Answer {
        self.finish_with(res, BODY_MAX)
    }

    fn finish_with(&self, res: Result<ureq::http::Response<ureq::Body>, ureq::Error>, limit: u64) -> Answer {
        let mut resp = match res {
            Ok(r) => r,
            Err(_) => {
                return Answer { status: None, json: None, epoch: None, now_ms: None, at_phone_ms: self.clock.now_ms() }
            }
        };
        let at_phone_ms = self.clock.now_ms();
        let status = resp.status().as_u16();
        let (epoch, now_ms) = gp_heads(&resp);
        let json = resp
            .body_mut()
            .with_config()
            .limit(limit)
            .read_to_vec()
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| match v {
                Value::Object(m) => Some(m),
                _ => None,
            });
        Answer { status: Some(status), json, epoch, now_ms, at_phone_ms }
    }
}

/// 우리 서버의 두 머리글 `X-Gp-Epoch`·`X-Gp-Now`.
fn gp_heads(resp: &ureq::http::Response<ureq::Body>) -> (Option<String>, Option<i64>) {
    let head = |name: &str| resp.headers().get(name).and_then(|v| v.to_str().ok()).map(|s| s.trim().to_string());
    (head("x-gp-epoch").filter(|s| !s.is_empty()), head("x-gp-now").and_then(|s| s.parse::<i64>().ok()))
}

/// 보내기 대기의 답 나누기 결과.
#[derive(Debug, Clone, PartialEq)]
pub enum Sort {
    Sending,
    Received,
    NeedsFix { code: String, message: String },
}

/// 약속 0-3의 4: `{"error":…}`의 408·429·5xx는 보내는 중, 나머지 4xx는 고칠 것 있음.
pub(crate) fn sort_error(a: &Answer) -> Sort {
    let status = a.status.unwrap_or(0);
    match (a.code(), a.message()) {
        (Some(code), Some(message)) if (400..500).contains(&status) && status != 408 && status != 429 => {
            Sort::NeedsFix { code: code.to_string(), message: message.to_string() }
        }
        _ => Sort::Sending,
    }
}

/// `POST batches`의 답(약속 0-3의 순서 그대로).
pub fn sort_batch(a: &Answer, batch_id: &str) -> Sort {
    let Some(json) = &a.json else { return Sort::Sending };
    if a.status == Some(200) {
        let same = json.get("batch_id").and_then(Value::as_str) == Some(batch_id);
        let state = json.get("state").map(Value::is_string).unwrap_or(false);
        let sig = json.get("receipt").and_then(|r| r.get("sig")).map(Value::is_string).unwrap_or(false);
        return if same && state && sig { Sort::Received } else { Sort::Sending };
    }
    sort_error(a)
}

/// `POST actions`의 답(약속 5-1): 200이고 `action_id`가 같고 `receipt.sig`가 있을 때만 받음.
pub fn sort_action(a: &Answer, action_id: &str) -> Sort {
    let Some(json) = &a.json else { return Sort::Sending };
    if a.status == Some(200) {
        let same = json.get("action_id").and_then(Value::as_str) == Some(action_id);
        let sig = json.get("receipt").and_then(|r| r.get("sig")).map(Value::is_string).unwrap_or(false);
        return if same && sig { Sort::Received } else { Sort::Sending };
    }
    sort_error(a)
}

/// 늦게 와서 거절된 일인가(409 `action_blocked` + `late: true`, 약속 1-10).
pub fn blocked_late(a: &Answer) -> bool {
    let e = a.json.as_ref().and_then(|j| j.get("error"));
    a.code() == Some("action_blocked") && e.and_then(|e| e.get("late")).and_then(Value::as_bool) == Some(true)
}

/// `PUT photos`의 답: 200 `{"stored":true}`만 받음.
pub fn sort_photo(a: &Answer) -> Sort {
    let Some(json) = &a.json else { return Sort::Sending };
    if a.status == Some(200) {
        return if json.get("stored") == Some(&Value::Bool(true)) { Sort::Received } else { Sort::Sending };
    }
    sort_error(a)
}

/// 앱이 달리 다루는 코드(약속 1-10 끝 목록).
#[derive(Debug, PartialEq)]
pub enum Special {
    TooOld,
    Login,
    ResendAsIs,
    MustEdit,
    Other,
}

pub fn special(code: &str) -> Special {
    match code {
        "app_too_old" => Special::TooOld,
        "unauthorized" | "need_person" => Special::Login,
        "not_working" | "place_unmapped" => Special::ResendAsIs,
        "batch_blocked" | "bad_number" | "bad_carrier" | "bad_request" | "too_large" => Special::MustEdit,
        _ => Special::Other,
    }
}

/// 화면에 띄울 한 줄.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Shown {
    pub code: String,
    pub message: String,
    pub retry_after_s: Option<u64>,
}

impl Shown {
    pub fn new(code: &str, message: &str) -> Shown {
        Shown { code: code.into(), message: message.into(), retry_after_s: None }
    }
}

pub const OFFLINE_MESSAGE: &str = "서버에 닿지 않아요. 인터넷을 확인해 주세요";
pub const NOT_JSON_MESSAGE: &str = "서버의 답을 알아볼 수 없어요. 와이파이 로그인 화면이 떠 있는지 봐 주세요";
/// 서버 PC가 꺼졌거나 다시 켜지는 중이라 터널이 오류 쪽(5xx, JSON 아님)을 줄 때의 글.
pub const SERVER_DOWN_MESSAGE: &str =
    "서버가 답하지 않아요. 서버 PC가 꺼져 있거나 다시 켜지는 중일 수 있어요. 조금 뒤 다시 하고, 계속되면 관리자에게 알려 주세요";
/// 클라우드플레어의 보호 기능이 앱을 막은 쪽(403 · 429, JSON 아님)일 때의 글. 우리 서버가 막을 때는 늘 JSON이에요.
pub const BLOCKED_MESSAGE: &str = "서버 앞의 클라우드플레어가 앱을 막았어요. 와이파이 문제가 아니에요. 관리자에게 알려 주세요";

/// 서버의 `error.code`·`message`·`retry_after_s`는 그대로, 연결 실패는 `offline`, 알아볼 수 없는 답은 `not_json`.
/// 알아볼 수 없는 답이 5xx면 서버 PC가 꺼진 것(터널의 오류 쪽)이라 그 글을, 403 · 429면 클라우드플레어가 막은 것(CFREAL-5)이라 그 글을,
/// 아니면(와이파이 로그인 쪽) 와이파이 글을 줘요. 코드는 같아요.
pub fn shown(a: &Answer) -> Shown {
    let Some(status) = a.status else {
        return Shown::new("offline", OFFLINE_MESSAGE);
    };
    match (a.code(), a.message()) {
        (Some(code), Some(message)) => {
            Shown { code: code.into(), message: message.into(), retry_after_s: a.retry_after_s() }
        }
        _ if (500..=599).contains(&status) => Shown::new("not_json", SERVER_DOWN_MESSAGE),
        _ if status == 403 || status == 429 => Shown::new("not_json", BLOCKED_MESSAGE),
        _ => Shown::new("not_json", NOT_JSON_MESSAGE),
    }
}
