//! PC 화면 파일(약속 0-2·11-6, 설계 11-6): `inventory/server/pc/`의 파일을 실행 파일 안에 넣어 두고 `/pc`·
//! `/pc/{file}`로 줘요. 재고 내용이 하나도 없어서 로그인이 없어도 돼요. 모든 답에 CSP와 `nosniff`가 붙고, 바깥
//! 층이 `no-store`·`X-Robots-Tag`를 붙여요. `pc/package.json`·`pc/test/`·`pc/e2e/`는 내보내지 않아요.

use crate::error::{ApiError, Code};
use axum::extract::rejection::PathRejection;
use axum::extract::Path;
use axum::http::header::{CONTENT_SECURITY_POLICY, CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use axum::http::HeaderValue;
use axum::response::{IntoResponse, Response};

/// 화면의 CSP: 같은 출처의 파일만, 인라인 스크립트·`<object>`·남의 틀 안에 넣기는 막아요.
pub const CSP: &str =
    "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'";

const HTML: &str = "text/html; charset=utf-8";
const JS: &str = "text/javascript; charset=utf-8";
const CSS: &str = "text/css; charset=utf-8";
const SVG: &str = "image/svg+xml";

/// 내장 화면 파일 하나.
pub struct PcFile {
    /// `/pc/` 뒤의 이름.
    pub path: &'static str,
    pub bytes: &'static [u8],
    pub content_type: &'static str,
}

macro_rules! pc_file {
    ($name:literal, $ty:expr) => {
        PcFile {
            path: $name,
            bytes: include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/pc/", $name)),
            content_type: $ty,
        }
    };
}

/// 내장 화면 파일들. Task 14·15는 줄만 더해요.
pub static FILES: &[PcFile] = &[
    pc_file!("index.html", HTML),
    pc_file!("style.css", CSS),
    pc_file!("icon.svg", SVG),
    pc_file!("app.js", JS),
    pc_file!("tabs.js", JS),
    pc_file!("api.js", JS),
    pc_file!("dom.js", JS),
    pc_file!("logic.js", JS),
    pc_file!("view-login.js", JS),
    pc_file!("view-list.js", JS),
    pc_file!("view-batch.js", JS),
    pc_file!("view-naming.js", JS),
    pc_file!("view-cost.js", JS),
    pc_file!("view-lookup.js", JS),
    pc_file!("view-models.js", JS),
    pc_file!("view-suppliers.js", JS),
    pc_file!("view-settings.js", JS),
    pc_file!("view-status.js", JS),
    pc_file!("view-pkimport.js", JS),
    pc_file!("pk-logic.js", JS),
    pc_file!("price-calc.js", JS),
    pc_file!("price-data.js", JS),
    pc_file!("price-admin.js", JS),
    pc_file!("view-price.js", JS),
    pc_file!("view-stock.js", JS),
    pc_file!("view-moves.js", JS),
    pc_file!("unit-actions.js", JS),
    pc_file!("view-stocktakes.js", JS),
    pc_file!("sales-calc.js", JS),
    pc_file!("sales-data.js", JS),
    pc_file!("sales-text.js", JS),
    pc_file!("view-consult.js", JS),
    pc_file!("view-salesdata.js", JS),
    pc_file!("sales-grid.js", JS),
    pc_file!("consult-fields.js", JS),
    pc_file!("consult-extra.js", JS),
    pc_file!("view-today.js", JS),
    pc_file!("intake-extra.js", JS),
    pc_file!("slip-fields.js", JS),
    pc_file!("view-slip.js", JS),
    pc_file!("view-slips.js", JS),
    pc_file!("forms-kit.js", JS),
    pc_file!("forms-vals.js", JS),
    pc_file!("forms-draw.js", JS),
    pc_file!("forms-print.js", JS),
    pc_file!("view-forms.js", JS),
    pc_file!("notice-kit.js", JS),
    pc_file!("notice-vals.js", JS),
    pc_file!("notice-draw.js", JS),
    pc_file!("notice-print.js", JS),
];

fn nosniff(mut res: Response) -> Response {
    res.headers_mut()
        .insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

/// 그 이름의 파일 답(CSP·`nosniff`), 없으면 404 JSON `not_found` + `nosniff`.
fn serve(name: &str) -> Response {
    let Some(f) = FILES.iter().find(|f| f.path == name) else {
        return nosniff(ApiError::of(Code::NotFound).into_response());
    };
    let res = (
        [
            (CONTENT_TYPE, HeaderValue::from_static(f.content_type)),
            (CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP)),
        ],
        f.bytes,
    )
        .into_response();
    nosniff(res)
}

/// `GET /pc`·`GET /pc/` → `index.html`.
pub async fn index() -> Response {
    serve("index.html")
}

/// `GET /pc/{file}`. 자리 값을 못 읽으면(깨진 `%` 글) 없는 파일과 같아요.
pub async fn file(name: Result<Path<String>, PathRejection>) -> Response {
    match name {
        Ok(Path(name)) => serve(&name),
        Err(_) => serve(""),
    }
}
