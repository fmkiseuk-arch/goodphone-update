//! 문지기(약속 0-4, 1-10, 3-1). `early`는 `/api/v1`의 길 찾기 앞에서, 켠 뒤 첫 `hello`의 답을 기다리는
//! 동안과 '재고 서버 아님'일 때 `hello` 말고는 모두 503으로 돌려보내요. `Gate`·`GateRead`는 처리기의
//! 첫 인자로 앱 버전을 보고(`Gate`는 이어서 쓰기 멈춤도 봐요), 열쇠와 본문보다 먼저 돌아요. `client_ip`는
//! 로그인 잠금이 세는 접속 주소예요.

use super::scope::drain;
use crate::error::{ApiError, Code};
use crate::ids;
use crate::limits::DRAIN_MAX;
use crate::St;
use axum::body::Body;
use axum::extract::{FromRequestParts, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderName, Method};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::Value;
use std::net::{Ipv6Addr, SocketAddr};

/// 앱이 자기 판 번호를 보내는 머리글.
const X_GP_APP_VERSION: HeaderName = HeaderName::from_static("x-gp-app-version");
/// 문이 닫혀 있어도, '재고 서버 아님'이어도 답하는 길(`/api/v1` 안의 주소).
const HELLO_PATH: &str = "/hello";
/// Cloudflare 터널이 손님의 주소를 알려 주는 머리글.
const CF_CONNECTING_IP: HeaderName = HeaderName::from_static("cf-connecting-ip");
/// 머리글에서 받는 주소의 글자 수 한도.
const IP_MAX: usize = 64;

/// `/api/v1`의 길 찾기 앞에 거는 층. `api_scope` 안쪽이라 여기서 거절해도 `X-Gp-*` 머리글이 붙어요.
/// `GET`·`HEAD`의 `/hello`는 그대로 보내요. 나머지는 없는 주소·틀린 메서드라도, 문이 닫혀 있으면
/// `busy`, '재고 서버 아님'이면 `not_active`예요. 버전도 열쇠도 보지 않고, 남은 본문을 읽어 버린 뒤에 답해요.
pub async fn early(State(st): State<St>, req: Request, next: Next) -> Response {
    // `GET`·`HEAD`에 붙은 본문은 먼저 다 읽어 버리고 빈 본문으로 넘겨요(처리기는 본문을 안 봐요).
    // 본문을 남긴 채 답하고 연결을 닫으면 윈도우는 그 연결을 끊어(RST) 손님이 답을 못 받아요.
    let req = if matches!(*req.method(), Method::GET | Method::HEAD) {
        let (parts, body) = req.into_parts();
        drain(body, DRAIN_MAX).await;
        Request::from_parts(parts, Body::empty())
    } else {
        req
    };
    let hello =
        req.uri().path() == HELLO_PATH && matches!(*req.method(), Method::GET | Method::HEAD);
    let refusal = if hello {
        None
    } else if !st.mode.gate_open() {
        Some(Code::Busy)
    } else if st.mode.not_active() {
        Some(Code::NotActive)
    } else {
        None
    };
    match refusal {
        None => next.run(req).await,
        Some(code) => {
            drain(req.into_body(), DRAIN_MAX).await;
            ApiError::of(code).into_response()
        }
    }
}

/// 처리기의 첫 인자: 앱 버전을 본 다음, `GET`·`HEAD`가 아니면 쓰기 멈춤(`mode.write_stop()`)도 봐요.
/// 본문을 받는 처리기는 `Result<Gate, ApiError>`로 받아 거절이면 본문을 읽어 버린 뒤 그 오류를 돌려줘요.
pub struct Gate;

/// 처리기의 첫 인자: 앱 버전만 봐요(쓰기 멈춤 중에도 되는 `check`용).
pub struct GateRead;

impl FromRequestParts<St> for Gate {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, st: &St) -> Result<Gate, ApiError> {
        let is_read = matches!(parts.method, Method::GET | Method::HEAD);
        check(parts, st, is_read, st.mode.write_stop())?;
        Ok(Gate)
    }
}

impl FromRequestParts<St> for GateRead {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, st: &St) -> Result<GateRead, ApiError> {
        check(parts, st, true, None)?;
        Ok(GateRead)
    }
}

/// 문지기의 판단. 버전 머리글이 없거나 `숫자.숫자.숫자` 꼴이 아니거나 `min`보다 낮으면 `AppTooOld`예요
/// (`min`이 0.0.0이어도). 버전이 맞으면 그다음에, 읽기가 아닐 때만 쓰기 멈춤의 까닭(`stop`)이에요.
pub fn decide(
    header: Option<&str>,
    min: (u32, u32, u32),
    is_read: bool,
    stop: Option<Code>,
) -> Result<(), Code> {
    let new_enough = header
        .and_then(ids::version_triplet)
        .is_some_and(|version| version >= min);
    if !new_enough {
        return Err(Code::AppTooOld);
    }
    match stop {
        Some(code) if !is_read => Err(code),
        _ => Ok(()),
    }
}

/// 머리글과 설정으로 `decide`를 불러요. `app_too_old`에는 설정의 최소 버전 글을 같이 줘요.
fn check(parts: &Parts, st: &St, is_read: bool, stop: Option<Code>) -> Result<(), ApiError> {
    let header = parts
        .headers
        .get(&X_GP_APP_VERSION)
        .and_then(|v| v.to_str().ok());
    decide(header, st.settings.min_app_version(), is_read, stop).map_err(|code| {
        let error = ApiError::of(code);
        if code == Code::AppTooOld {
            error.with(
                "min_app_version",
                Value::from(st.settings.min_app_version_text()),
            )
        } else {
            error
        }
    })
}

/// 로그인 잠금이 세는 접속 주소(약속 1-10). `trust_cf`가 참이고 `CF-Connecting-IP`가 있으면 그 값(앞뒤 빈칸을 빼고
/// 64자까지), 아니면 접속한 주소(포트 없이)예요. 비었거나 보이는 ASCII가 아닌 머리글은 없는 것과 같아요.
/// 머리글의 IPv6는 앞 64비트만 써요(APIFUZZ-3): 한 회선이 뒷부분을 마음대로 바꿔서, 그대로 세면 잠기지 않아요.
pub fn client_ip(headers: &HeaderMap, peer: SocketAddr, trust_cf: bool) -> String {
    let forwarded = headers
        .get(&CF_CONNECTING_IP)
        .filter(|_| trust_cf)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty());
    match forwarded {
        Some(ip) => match ip.parse::<Ipv6Addr>() {
            Ok(v6) => v6_line(v6),
            Err(_) => ip.chars().take(IP_MAX).collect(),
        },
        None => peer.ip().to_string(),
    }
}

/// IPv6 회선 하나를 세는 글(`2001:db8:1:2::/64`). IPv4를 감싼 주소(`::ffff:…`)는 그 IPv4예요.
fn v6_line(ip: Ipv6Addr) -> String {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return v4.to_string();
    }
    let [a, b, c, d, ..] = ip.segments();
    format!("{}/64", Ipv6Addr::new(a, b, c, d, 0, 0, 0, 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decide_table() {
        let v010 = (0, 1, 0);
        assert_eq!(decide(None, v010, true, None), Err(Code::AppTooOld));
        assert_eq!(
            decide(Some("0.0.9"), v010, true, None),
            Err(Code::AppTooOld)
        );
        assert_eq!(decide(Some("0.1.0"), v010, true, None), Ok(()));
        assert_eq!(decide(Some("0.1.0"), v010, false, None), Ok(()));
        assert_eq!(decide(Some("0.10.0"), (0, 9, 0), true, None), Ok(()));
        // 최소 버전이 0.0.0이어도 `숫자.숫자.숫자` 꼴이 아니면 403이에요.
        for bad in ["v0.1.0", "0.1", ""] {
            assert_eq!(
                decide(Some(bad), (0, 0, 0), true, None),
                Err(Code::AppTooOld),
                "{bad:?}"
            );
        }
        // 버전이 낮으면 쓰기 멈춤보다 먼저예요.
        assert_eq!(
            decide(Some("0.0.9"), v010, false, Some(Code::Moving)),
            Err(Code::AppTooOld)
        );
        assert_eq!(
            decide(Some("0.1.0"), v010, false, Some(Code::Moving)),
            Err(Code::Moving)
        );
        assert_eq!(
            decide(Some("0.1.0"), v010, true, Some(Code::Moving)),
            Ok(())
        );
    }
}
