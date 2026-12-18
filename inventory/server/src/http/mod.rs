//! 길잡이 조립: `/api/v1`을 끼우고, 맨 바깥 층 하나가 모든 답에 저장 금지·검색 금지 머리글을 붙여요
//! (약속 0-2, 설계 11-6). 1B가 같은 함수에 `/pc`·`/pc/api`·`/pc/photos`를, 판매 ①이 `/pc/sales/img`를 끼워요.

pub mod gate;
pub mod scope;

use crate::{api_v1, pc, St};
use axum::http::header::CACHE_CONTROL;
use axum::http::{HeaderName, HeaderValue};
use axum::middleware;
use axum::response::Response;
use axum::routing::get;
use axum::Router;

const X_ROBOTS_TAG: HeaderName = HeaderName::from_static("x-robots-tag");

/// 47180의 길잡이. `/api/v1` 안은 API 층(`scope::api_scope`) → 문지기 층(`gate::early`) → 길 찾기
/// 차례로 지나요(나중에 건 층이 바깥이에요). 없는 주소·틀린 메서드도 두 층을 지나고 JSON 실패로 답해요.
/// `/pc/api`도 같은 API 층을 지나요(문지기 층은 없어요). `/pc/photos`와 화면 파일(`/pc`·`/pc/`·`/pc/{file}`)은
/// API 층 밖이에요. 그 밖의 주소는 지금은 빈 404예요.
pub fn router(state: St) -> Router {
    let (api, _routes) = api_v1::build();
    let api = api
        .fallback(scope::not_found)
        .method_not_allowed_fallback(scope::method_not_allowed)
        .layer(middleware::from_fn_with_state(state.clone(), gate::early))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            scope::api_scope,
        ));
    // `/pc/api`: 같은 API 층(404·405 JSON, `X-Gp-*`)이고 `gate::early`는 두르지 않아요(앱 API만이에요).
    let (pc_api, _pc_routes) = pc::build();
    let pc_api = pc_api
        .fallback(scope::not_found)
        .method_not_allowed_fallback(scope::method_not_allowed)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            scope::api_scope,
        ));
    // `/pc/photos`: API 층 밖이에요(`X-Gp-*` 없음). 바깥 층의 `no-store`·`X-Robots-Tag`는 붙어요.
    let pc_photos = Router::new()
        .route("/{sha256}", get(pc::photos::photo))
        .route("/{sha256}/thumb", get(pc::photos::photo_thumb));
    // `/pc/sales/img`: 판매 그림(약속 1-5·3-1). `/pc/photos`와 같은 자리(API 층 밖)예요.
    let pc_sales = Router::new().route("/img/{img}", get(crate::sales::api::pc_img));
    // `/pc/forms/bg`: 판매 ③ 서식지 바탕 그림(약속 2장). `/pc/sales/img`와 같은 자리예요.
    let pc_forms = Router::new().route("/bg/{id}", get(crate::forms::api::bg_get));
    Router::new()
        .route("/pc", get(pc::files::index))
        .route("/pc/", get(pc::files::index))
        .route("/pc/{file}", get(pc::files::file))
        .nest("/api/v1", api)
        .nest("/pc/api", pc_api)
        .nest("/pc/photos", pc_photos)
        .nest("/pc/sales", pc_sales)
        .nest("/pc/forms", pc_forms)
        .layer(middleware::map_response(no_store))
        .with_state(state)
}

/// 맨 바깥 층: 길잡이가 스스로 낸 답(404·405 등)까지 모든 답에 붙여요.
async fn no_store(mut res: Response) -> Response {
    let headers = res.headers_mut();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(X_ROBOTS_TAG, HeaderValue::from_static("noindex, nofollow"));
    res
}
