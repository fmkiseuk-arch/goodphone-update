//! PC 화면 파일(약속 0-2·11-6, 설계 11-6): `inventory/server/pc/`의 파일을 실행 파일 안에 넣어 두고 `/pc`·
//! `/pc/{file}`로 줘요. 재고 내용이 하나도 없어서 로그인이 없어도 돼요. 모든 답에 CSP와 `nosniff`가(주소 찾기 창 말고는 COOP도) 붙고, 바깥
//! 층이 `no-store`·`X-Robots-Tag`를 붙여요. `pc/package.json`·`pc/test/`·`pc/e2e/`는 내보내지 않아요.

use crate::error::{ApiError, Code};
use crate::St;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use axum::http::header::{
    CONTENT_SECURITY_POLICY, CONTENT_TYPE, LOCATION, STRICT_TRANSPORT_SECURITY,
    X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};

/// 화면의 CSP: 같은 출처의 파일만, 인라인 스크립트·`<object>`·남의 틀 안에 넣기는 막아요.
pub const CSP: &str =
    "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'";

/// 택배주소 찾기 창이 받는 다음(카카오) 우편번호 스크립트(사장님 기본 검사 ⑥). 화면 파일 중 바깥 주소는 이것 하나예요.
/// 예전 t1.daumcdn.net 주소는 2026년 말에 끝나서(카카오 공지) t1.kakaocdn.net을 써요.
pub const POSTCODE_JS: &str =
    "https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";

/// 택배주소 찾기 창(`addr.html`)의 CSP: 다음 스크립트·검색 틀만 받고, 서버 주소 부르기·폼 보내기·남의 틀 안에
/// 넣기는 막아요. 다음 스크립트가 붙이는 인라인 모양만 허락해요. 고른 주소는 같은 출처 방송(BroadcastChannel)으로만
/// 연 화면에 보내요.
pub const ADDR_CSP: &str = "default-src 'none'; script-src 'self' https://t1.kakaocdn.net; \
frame-src postcode.map.kakao.com; style-src 'self' 'unsafe-inline'; \
img-src 'self' https://t1.kakaocdn.net data:; connect-src 'none'; form-action 'none'; base-uri 'none'; \
frame-ancestors 'none'; object-src 'none'";

/// 사진 속 바코드를 읽는 Worker(`barcode-worker.js`)의 CSP(설계 3-10): 엔진(wasm)을 풀어 돌리는 것과 같은 출처에서 받는
/// 것만 허락해요. Worker는 제 파일의 답에 붙은 CSP를 따라서, 화면(`index.html`)의 CSP는 그대로 둬요.
pub const WORKER_CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; \
connect-src 'self'; frame-ancestors 'none'";

/// 화면 창 머리글(COOP): 다른 창(주소 찾기 창 같은)이 화면 파일을 새 창으로 열어도 그 창에 손대지 못해요(떨어져 나가요).
/// 화면이 여는 주소 창은 같은 묶음에 두어 방송이 끊기지 않게 하고, 연 뒤 opener를 끊어요(same-origin이면 방송이 사라졌어요).
const COOP: &str = "same-origin-allow-popups";

/// https로 연 화면에 붙이는 HSTS: 그 브라우저는 30일 동안 이 주소를 https로만 열어요. 홈페이지와 같이 쓰는 도메인이라
/// `includeSubDomains`는 넣지 않아요.
const HSTS: &str = "max-age=2592000";

const HTML: &str = "text/html; charset=utf-8";
const JS: &str = "text/javascript; charset=utf-8";
const CSS: &str = "text/css; charset=utf-8";
const SVG: &str = "image/svg+xml";
/// 바코드 엔진(설계 3-10). 이 종류여야 브라우저가 받으면서 바로 풀어요.
const WASM: &str = "application/wasm";
const TEXT: &str = "text/plain; charset=utf-8";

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
    pc_file!("addr.html", HTML),
    pc_file!("addr.js", JS),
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
    pc_file!("cost-paste.js", JS),
    pc_file!("view-cost.js", JS),
    pc_file!("lookup-many.js", JS),
    pc_file!("view-lookup.js", JS),
    pc_file!("view-models.js", JS),
    pc_file!("view-suppliers.js", JS),
    pc_file!("view-settings.js", JS),
    pc_file!("view-status.js", JS),
    pc_file!("view-pkimport.js", JS),
    pc_file!("pk-logic.js", JS),
    pc_file!("price-calc.js", JS),
    pc_file!("price-data.js", JS),
    pc_file!("price-box.js", JS),
    pc_file!("paste-read.js", JS),
    pc_file!("paste-everywhere.js", JS),
    pc_file!("customer-split.js", JS),
    pc_file!("intake-list.js", JS),
    pc_file!("intake-pick.js", JS),
    pc_file!("view-intake.js", JS),
    pc_file!("barcode.js", JS),
    pc_file!("barcode-worker.js", JS),
    pc_file!("barcode-math.js", JS),
    pc_file!("zxing-reader.js", JS),
    pc_file!("zxing-share.js", JS),
    pc_file!("zxing_reader.wasm", WASM),
    pc_file!("zxing-LICENSE.txt", TEXT),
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
    pc_file!("slip-paste.js", JS),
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
    if f.path == "addr.html" {
        // 주소 찾기 창은 COOP를 붙이지 않아요: 이 창이 화면 파일을 열면 화면 쪽 COOP 때문에 떨어져 나가요.
        let res = (
            [
                (CONTENT_TYPE, HeaderValue::from_static(f.content_type)),
                (CONTENT_SECURITY_POLICY, HeaderValue::from_static(ADDR_CSP)),
            ],
            f.bytes,
        )
            .into_response();
        return nosniff(res);
    }
    let csp = if f.path == "barcode-worker.js" {
        WORKER_CSP
    } else {
        CSP
    };
    let mut res = (
        [
            (CONTENT_TYPE, HeaderValue::from_static(f.content_type)),
            (CONTENT_SECURITY_POLICY, HeaderValue::from_static(csp)),
        ],
        f.bytes,
    )
        .into_response();
    res.headers_mut().insert(
        HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static(COOP),
    );
    nosniff(res)
}

/// 보는 사람이 클라우드플레어까지 온 방식(`X-Forwarded-Proto`). 없거나(이 PC에서 연 것) 둘 이상이면 빈 글이에요.
fn visitor_scheme(headers: &HeaderMap) -> &[u8] {
    let mut all = headers.get_all("x-forwarded-proto").iter();
    match (all.next(), all.next()) {
        (Some(v), None) => v.as_bytes(),
        _ => b"",
    }
}

/// `GET /pc`·`GET /pc/` → `index.html`. 밖에서 `http://`로 연 사람은 https 공개 주소로 보내요(308): 그대로 주면 비밀번호가
/// 잠기지 않은 채 나가고 로그인도 안 돼요(설치 전 점검 CFREAL-6). 공개 주소가 https가 아니거나 없으면(설치 전), 또는
/// 클라우드플레어를 지나지 않았으면(127.0.0.1) 아무것도 달라지지 않아요.
pub async fn index(State(st): State<St>, headers: HeaderMap) -> Response {
    let public = st.settings.public_url();
    let public = public.filter(|url| url.starts_with("https://"));
    let scheme = visitor_scheme(&headers);
    if let (b"http", Some(url)) = (scheme, &public) {
        if let Ok(to) = HeaderValue::from_str(&format!("{url}/pc")) {
            return nosniff((StatusCode::PERMANENT_REDIRECT, [(LOCATION, to)]).into_response());
        }
    }
    let mut res = serve("index.html");
    if scheme == b"https" && public.is_some() {
        res.headers_mut()
            .insert(STRICT_TRANSPORT_SECURITY, HeaderValue::from_static(HSTS));
    }
    res
}

/// `GET /pc/{file}`. 자리 값을 못 읽으면(깨진 `%` 글) 없는 파일과 같아요.
pub async fn file(name: Result<Path<String>, PathRejection>) -> Response {
    match name {
        Ok(Path(name)) => serve(&name),
        Err(_) => serve(""),
    }
}
