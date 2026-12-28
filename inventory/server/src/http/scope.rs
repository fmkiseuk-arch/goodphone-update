//! API 층(`/api/v1`, 1B의 `/pc/api`): 처리 중 panic → 500 `internal`, 길잡이·추출기가 낸 글자 실패 →
//! JSON 실패, 모든 답에 `X-Gp-Epoch`·`X-Gp-Now`, 요청마다 로그 한 줄(약속 0-2, 0-3).
//! JSON 답(`Out`·`ApiError`)과 본문 읽기(`ApiJson`·`drain`, 약속 0-5)도 여기 있어요.

use crate::error::{ApiError, Code};
use crate::limits::{DRAIN_MAX, JSON_MAX};
use crate::St;
use axum::body::Body;
use axum::extract::{FromRequest, NestedPath, Request, State};
use axum::http::header::CONTENT_TYPE;
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http_body_util::BodyExt;
use serde_json::Value;
use std::time::Instant;

/// DB 판 번호 머리글.
const X_GP_EPOCH: HeaderName = HeaderName::from_static("x-gp-epoch");
/// 서버 시계(ms) 머리글.
const X_GP_NOW: HeaderName = HeaderName::from_static("x-gp-now");
/// API의 모든 JSON 답(성공·실패)의 `Content-Type`.
const JSON_UTF8: HeaderValue = HeaderValue::from_static("application/json; charset=utf-8");

/// API 층. `nest` 안에서 길잡이 바깥에 걸어서 없는 주소·틀린 메서드의 답도 여기를 지나요.
/// ① 안쪽을 따로 돌려서 처리 중 panic이 나도 500 `internal`로 답하고 서버는 계속 돌아요.
/// ② 400 이상인데 JSON이 아닌 답(axum 추출기가 스스로 낸 글자 답)은 본문을 버리고 `ApiError`로 바꿔요.
/// ③ 모든 답에 `X-Gp-Epoch`·`X-Gp-Now`를 붙여요. ④ 로그 한 줄(경로의 물음표 뒤는 빼요).
pub async fn api_scope(State(st): State<St>, req: Request, next: Next) -> Response {
    let started = Instant::now();
    let method = req.method().as_str().to_string();
    // `nest` 안에서는 앞머리(`/api/v1`)가 떼어진 경로가 와서 다시 붙여 적어요.
    let path = match req.extensions().get::<NestedPath>() {
        Some(prefix) => format!("{}{}", prefix.as_str(), req.uri().path()),
        None => req.uri().path().to_string(),
    };
    let res = match tokio::spawn(next.run(req)).await {
        Ok(res) => res,
        Err(_) => ApiError::of(Code::Internal).into_response(),
    };
    let mut res = json_failure(res);
    let headers = res.headers_mut();
    if let Ok(epoch) = HeaderValue::from_str(&st.settings.epoch()) {
        headers.insert(X_GP_EPOCH, epoch);
    }
    headers.insert(X_GP_NOW, HeaderValue::from(st.clock.now_ms()));
    st.log.line(
        "http",
        &[
            ("method", method),
            ("path", path),
            ("status", res.status().as_u16().to_string()),
            ("ms", started.elapsed().as_millis().to_string()),
        ],
    );
    res
}

/// 400 이상인데 `Content-Type`이 `application/json`으로 시작하지 않는 답을 같은 뜻의 `ApiError`로 바꿔요.
fn json_failure(res: Response) -> Response {
    let is_json = res
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("application/json"));
    if res.status().as_u16() < 400 || is_json {
        return res;
    }
    let code = match res.status().as_u16() {
        400 => Code::BadRequest,
        404 => Code::NotFound,
        405 => Code::MethodNotAllowed,
        413 => Code::TooLarge,
        _ => Code::Internal,
    };
    ApiError::of(code).into_response()
}

/// 본문을 조각마다 읽어 버려요. 본문이 끝나거나, 읽은 합이 `cap`을 넘거나, 읽기 오류가 나면 멈춰요
/// (오류는 무시해요). `cap`을 넘어 멈추면 남은 본문은 그대로 두고 답하고, 그 연결은 hyper가 닫아요.
/// 본문을 다 읽기 전에 답이 정해졌을 때 쓰는 하나뿐인 함수예요(`cap`은 늘 `DRAIN_MAX`, 약속 0-5).
pub async fn drain(body: Body, cap: usize) {
    let mut body = body;
    let mut read: usize = 0;
    while let Some(Ok(frame)) = body.frame().await {
        if let Some(data) = frame.data_ref() {
            read = read.saturating_add(data.len());
            if read > cap {
                break;
            }
        }
    }
}

/// `/api/v1` 안의 없는 주소(`nest` 안의 `fallback`). 본문을 버린 뒤 404 `not_found`.
pub async fn not_found(body: Body) -> ApiError {
    drain(body, DRAIN_MAX).await;
    ApiError::of(Code::NotFound)
}

/// 있는 주소의 틀린 메서드(`method_not_allowed_fallback`). 본문을 버린 뒤 405 `method_not_allowed`.
pub async fn method_not_allowed(body: Body) -> ApiError {
    drain(body, DRAIN_MAX).await;
    ApiError::of(Code::MethodNotAllowed)
}

/// 실패 답: HTTP 상태 + `{"error":{…}}`(약속 0-3).
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        json_response(status, &self.body())
    }
}

/// 성공 답: 200과 JSON 객체.
pub struct Out(pub Value);

impl IntoResponse for Out {
    fn into_response(self) -> Response {
        json_response(StatusCode::OK, &self.0)
    }
}

/// API 처리기의 답.
pub type ApiResult = Result<Out, ApiError>;

fn json_response(status: StatusCode, v: &Value) -> Response {
    let mut res = Response::new(Body::from(v.to_string()));
    *res.status_mut() = status;
    res.headers_mut().insert(CONTENT_TYPE, JSON_UTF8);
    res
}

/// JSON 객체 본문(1MB까지, 약속 0-5).
pub struct ApiJson(pub Value);

impl ApiJson {
    /// 본문을 조각마다 받으며 바이트를 세요(`Content-Length`는 보지 않아요). 합이 `JSON_MAX`를 넘으면
    /// 모으기를 멈추고 남은 본문을 버린 뒤 413 `too_large`. 다 받았는데 JSON 객체가 아니거나 읽다가
    /// 끊기면 400 `bad_request`.
    pub async fn read(body: Body) -> Result<Value, ApiError> {
        ApiJson::read_max(body, JSON_MAX).await
    }

    /// `read`와 같고 한도만 `max` 바이트예요(판매 접수 몸 32KB 등).
    pub async fn read_max(body: Body, max: usize) -> Result<Value, ApiError> {
        let mut body = body;
        let mut bytes: Vec<u8> = Vec::new();
        while let Some(frame) = body.frame().await {
            let frame = frame.map_err(|_| ApiError::of(Code::BadRequest))?;
            let Some(data) = frame.data_ref() else {
                continue;
            };
            if bytes.len() + data.len() > max {
                drain(body, DRAIN_MAX).await;
                return Err(ApiError::of(Code::TooLarge));
            }
            bytes.extend_from_slice(data);
        }
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(v @ Value::Object(_)) => Ok(v),
            _ => Err(ApiError::of(Code::BadRequest)),
        }
    }
}

impl<S: Send + Sync> FromRequest<S> for ApiJson {
    type Rejection = ApiError;

    async fn from_request(req: Request, _state: &S) -> Result<Self, Self::Rejection> {
        ApiJson::read(req.into_body()).await.map(ApiJson)
    }
}
