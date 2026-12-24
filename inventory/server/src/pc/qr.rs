//! 앱 주소 QR(약속 4-2 [정함], 설계 11-2): 서버의 공개 주소(`public_url`) 글 그대로를 QR로 그린 SVG. 요소는
//! `svg`·`rect`·`path`뿐이고 바깥 글(주소 자체도)은 SVG에 들어가지 않아요. [설정 → 앱 주소]가 같은 출처
//! `<img>`로 띄워요.

use super::gate::OfficeGet;
use crate::error::{ApiError, Code};
use crate::St;
use axum::extract::State;
use axum::http::header::{CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use axum::http::HeaderValue;
use axum::response::{IntoResponse, Response};
use qrcodegen::{QrCode, QrCodeEcc};
use std::fmt::Write;

/// QR 둘레의 빈 칸 수.
pub const QR_BORDER: i32 = 4;

/// `text`의 QR SVG. 너무 길어 못 만들면 `None`.
pub fn qr_svg(text: &str) -> Option<String> {
    let qr = QrCode::encode_text(text, QrCodeEcc::Medium).ok()?;
    let size = qr.size();
    let side = size + 2 * QR_BORDER;
    let mut d = String::new();
    for y in 0..size {
        for x in 0..size {
            if qr.get_module(x, y) {
                let _ = write!(d, "M{},{}h1v1h-1z", x + QR_BORDER, y + QR_BORDER);
            }
        }
    }
    Some(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {side} {side}\" \
         shape-rendering=\"crispEdges\"><rect width=\"100%\" height=\"100%\" fill=\"#fff\"/>\
         <path d=\"{d}\" fill=\"#000\"/></svg>"
    ))
}

fn nosniff(mut res: Response) -> Response {
    res.headers_mut()
        .insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

/// `GET /pc/api/address-qr.svg`: 공개 주소가 없거나 QR을 못 만들면 404 `not_found`.
pub async fn address_qr(g: Result<OfficeGet, ApiError>, State(st): State<St>) -> Response {
    let svg = g.and_then(|_| {
        st.settings
            .public_url()
            .and_then(|url| qr_svg(&url))
            .ok_or_else(|| ApiError::of(Code::NotFound))
    });
    match svg {
        Ok(svg) => nosniff(
            (
                [(CONTENT_TYPE, HeaderValue::from_static("image/svg+xml"))],
                svg,
            )
                .into_response(),
        ),
        Err(e) => nosniff(e.into_response()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn svg_shape() {
        let svg = qr_svg("https://example.com").unwrap();
        assert!(svg.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 "));
        assert!(svg.contains("M4,4h1v1h-1z"));
        assert!(!svg.contains("example"));
        assert!(qr_svg(&"x".repeat(5000)).is_none());
    }
}
