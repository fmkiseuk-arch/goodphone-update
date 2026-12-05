//! 앱 API `/api/v1`의 주소 표와 처리기. 주소는 모두 `Routes`로만 더해서 (메서드, 경로) 목록이
//! 같이 생겨요(값이 새지 않음 시험의 등록부가 이 목록을 봐요).

use crate::http::scope::Out;
use crate::St;
use axum::extract::State;
use axum::handler::Handler;
use axum::routing::{self, MethodRouter};
use axum::Router;
use serde_json::json;

/// 주소 표를 만드는 도구: 주소를 길잡이에 걸면서 (메서드, 경로)를 목록에 더해요.
pub struct Routes {
    router: Router<St>,
    list: Vec<(&'static str, &'static str)>,
}

impl Routes {
    pub fn new() -> Routes {
        Routes {
            router: Router::new(),
            list: Vec::new(),
        }
    }

    pub fn get<H, T>(self, path: &'static str, h: H) -> Routes
    where
        H: Handler<T, St>,
        T: 'static,
    {
        self.add("GET", path, routing::get(h))
    }

    pub fn post<H, T>(self, path: &'static str, h: H) -> Routes
    where
        H: Handler<T, St>,
        T: 'static,
    {
        self.add("POST", path, routing::post(h))
    }

    pub fn put<H, T>(self, path: &'static str, h: H) -> Routes
    where
        H: Handler<T, St>,
        T: 'static,
    {
        self.add("PUT", path, routing::put(h))
    }

    /// (길잡이, (메서드, 경로) 목록).
    pub fn into_parts(self) -> (Router<St>, Vec<(&'static str, &'static str)>) {
        (self.router, self.list)
    }

    fn add(mut self, method: &'static str, path: &'static str, route: MethodRouter<St>) -> Routes {
        self.list.push((method, path));
        self.router = self.router.route(path, route);
        self
    }
}

impl Default for Routes {
    fn default() -> Self {
        Routes::new()
    }
}

/// `/api/v1`의 길잡이(상태는 아직 넣지 않았어요)와 (메서드, 경로) 목록.
pub fn build() -> (Router<St>, Vec<(&'static str, &'static str)>) {
    Routes::new().get("/hello", hello).into_parts()
}

/// `/api/v1`의 (메서드, 경로) 목록.
pub fn route_list() -> Vec<(&'static str, &'static str)> {
    build().1
}

/// `GET /api/v1/hello`(약속 2-2): 열쇠도 앱 버전도 보지 않아요.
async fn hello(State(st): State<St>) -> Out {
    Out(json!({
        "server_version": crate::server_version(),
        "min_app_version": st.settings.min_app_version_text(),
        "now": st.clock.now_ms(),
        "epoch": st.settings.epoch(),
    }))
}
