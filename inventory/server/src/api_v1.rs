//! 앱 API `/api/v1`의 주소 표와 처리기. 주소는 모두 `Routes`로만 더해서 (메서드, 경로) 목록이
//! 같이 생겨요(값이 새지 않음 시험의 등록부가 이 목록을 봐요).

use crate::auth::key::{self, Key};
use crate::auth::{login, roster};
use crate::error::ApiError;
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiResult, Out};
use crate::intake::body::RECEIVE_METHODS;
use crate::intake::usual::Usual;
use crate::intake::{check, register};
use crate::limits::DRAIN_MAX;
use crate::work::{self, Source};
use crate::St;
use crate::{lookup, photos};
use axum::body::Body;
use axum::extract::State;
use axum::handler::Handler;
use axum::routing::{self, MethodRouter};
use axum::Router;
use serde_json::{json, Value};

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
    Routes::new()
        .get("/hello", hello)
        .post("/login", login::login)
        .post("/login/wait", login::wait)
        .post("/logout", logout)
        .get("/me", me)
        .get("/lists", lists)
        .post("/check", check::check)
        .post("/batches", register::batches)
        .get("/lookup", lookup::lookup)
        .get("/batches/recent", lookup::recent)
        .get("/batches/{batch_id}/photos", photos::list)
        .put("/photos/{sha256}", photos::put)
        .post("/look", crate::action::look::look)
        .get("/moves/incoming", crate::action::moves::incoming)
        .get("/stock", crate::stock::app_stock)
        .post("/stocktakes", crate::stocktake::post)
        .post("/stocktakes/found", crate::stocktake::found_post)
        .post("/actions", crate::action::handler::actions)
        .get("/sales/data", crate::sales::api::app_data)
        .get("/sales/admin", crate::sales::api::app_admin)
        .get("/sales/detail", crate::sales::api::app_detail)
        .get("/sales/img/{img}", crate::sales::api::app_img)
        .post("/slips", crate::slip::api::app_post)
        .get("/slips/mine", crate::slip::api::app_mine)
        .get("/slips/serial", crate::slip::api::app_serial)
        .get("/slips/lists", crate::slip::api::app_lists)
        .get("/slips/{no}", crate::slip::api::app_one)
        .get("/price", crate::price::api::app_get)
        .into_parts()
}

/// `/api/v1`의 (메서드, 경로) 목록.
pub fn route_list() -> Vec<(&'static str, &'static str)> {
    build().1
}

/// `GET /api/v1/hello`(약속 2-2): 열쇠도 앱 버전도 보지 않아요. `hide_recents`는 폰 앱이 최근 앱 목록에서 화면을
/// 가릴지예요([설정], 로그인 화면도 가리게 열쇠 없이 줘요).
async fn hello(State(st): State<St>) -> Out {
    Out(json!({
        "server_version": crate::server_version(),
        "min_app_version": st.settings.min_app_version_text(),
        "now": st.clock.now_ms(),
        "epoch": st.settings.epoch(),
        "hide_recents": st.settings.app_hide_recents(),
    }))
}

/// 로그인 답의 `me`와 `GET me`가 같이 쓰는 모양(약속 2-2): `person`·`device`·`session`·`work`·
/// `default_place_id`. 사람 없는 열쇠(공용 폰)면 `person`·`work`·`default_place_id`가 `null`이에요.
/// 역할은 저장하지 않고 지금 설정(`office_names`)으로 봐요. 오늘 근무는 입구에 물을 수 있어서 트랜잭션 밖에서 불러요.
/// 그때 입구에 방금 물은 답이 그 사람을 못 찾았거나 세대 값이 열쇠와 다르면 그 이름의 열쇠를 모두 끝내고 401이에요
/// (`roster::check_gen`).
pub async fn me_json(st: &St, key: &Key) -> Result<Value, ApiError> {
    let device = json!({ "device_id": key.device_id, "shared": key.shared });
    let session = json!({
        "scope": key.scope.as_str(),
        "batch_id": key.batch_id,
        "expires_at": key.expires_at,
        "register_until_at": key.register_until_at(),
    });
    let Some(person) = key.person.clone() else {
        return Ok(json!({
            "person": null,
            "device": device,
            "session": session,
            "work": null,
            "default_place_id": null,
        }));
    };
    let role = key::role_of(&st.settings, &person.name);
    let asked_from = st.clock.now_ms();
    // '일하지 않음'은 10분 기억만 믿지 않고 한 번 더 물어요: 출근 전에 앱을 켠 사람이 출근을 찍고 돌아오면 바로
    // [찍어서 처리]와 [받을 이동]을 쓰게요(그 두 주소는 여기서 저장한 값만 봐요. 점검 FLOWALL-1).
    let now_work = work::sure(st, &person.name).await;
    // 입구에 방금 물은 답이면 세대 값을 봐요(설계 4-4). 기억한 답(10분)·남겨 둔 답으로는 끊지 않아요.
    if let Some(seen) = now_work
        .seen
        .as_ref()
        .filter(|s| now_work.source == Source::Live && s.asked_at >= asked_from)
    {
        roster::check_gen(st, &person, seen).await?;
    }
    let name = person.name.clone();
    let home = person.home_store.clone();
    let (view, display, default_place_id) = st
        .db
        .read(move |c| {
            let view = work::view(c, &now_work)?;
            let (display, _label) =
                work::display(c, home.as_deref(), &name, now_work.seen.as_ref())?;
            let default_place_id = work::default_place_id(c, role, &view)?;
            Ok((view, display, default_place_id))
        })
        .await?;
    Ok(json!({
        "person": {
            "name": person.name,
            "gen": person.gen,
            "role": role.as_str(),
            "home_store": person.home_store,
            "display": display,
            "test": person.test,
        },
        "device": device,
        "session": session,
        "work": view.to_json(),
        "default_place_id": default_place_id,
    }))
}

/// `GET /api/v1/me`(약속 2-2).
async fn me(_: Gate, key: Key, State(st): State<St>) -> ApiResult {
    Ok(Out(me_json(&st, &key).await?))
}

/// `GET /api/v1/lists`(약속 2-2): 사용 중인 거래처(이름 순)·위치(순서 값, 같으면 이름 순), 수령 방법,
/// 통신사(설정). 거래처의 기본 통신사가 비었거나 지금 통신사 목록에 없으면 평소 통신사(`usual_carrier`, 모르면 `null`)로 채워요. 얼마나
/// 늘 그랬는지(`usual_how`)는 알 때만 있어요. 이름 순은 SQLite의 기본(바이트) 순이에요.
async fn lists(_: Gate, _: Key, State(st): State<St>) -> ApiResult {
    let carriers = st.settings.carriers();
    let known = carriers.clone();
    let (suppliers, places) = st
        .db
        .read(move |c| {
            let mut stmt = c.prepare(
                "SELECT supplier_id, name, default_carrier FROM suppliers
                 WHERE deleted = 0 AND active = 1
                 ORDER BY name",
            )?;
            let mut usual = Usual::new(known.clone());
            let suppliers = stmt
                .query_map([], |r| {
                    let carrier: Option<String> = r.get(2)?;
                    let carrier = carrier.filter(|c| known.contains(c));
                    let often = usual.often_of_supplier(c, r.get(0)?)?;
                    let usual = often.as_ref().map(|o| &o.carrier);
                    let mut row = json!({
                        "supplier_id": r.get::<_, i64>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "default_carrier": carrier.as_ref().or(usual),
                        "usual_carrier": usual,
                    });
                    if let Some(often) = &often {
                        row["usual_how"] = json!(often.how);
                    }
                    Ok(row)
                })?
                .collect::<rusqlite::Result<Vec<Value>>>()?;
            let mut stmt = c.prepare(
                "SELECT place_id, name FROM places
                 WHERE deleted = 0 AND active = 1
                 ORDER BY sort, name",
            )?;
            let places = stmt
                .query_map([], |r| {
                    Ok(json!({
                        "place_id": r.get::<_, i64>(0)?,
                        "name": r.get::<_, String>(1)?,
                    }))
                })?
                .collect::<rusqlite::Result<Vec<Value>>>()?;
            Ok((suppliers, places))
        })
        .await?;
    Ok(Out(json!({
        "suppliers": suppliers,
        "receive_methods": RECEIVE_METHODS,
        "carriers": carriers,
        "places": places,
    })))
}

/// `POST /api/v1/logout`(약속 2-2): 그 열쇠만 끝내고(`logout`) `{}`. 본문은 보지 않고 읽어 버려요.
async fn logout(
    gate: Result<Gate, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    drain(body, DRAIN_MAX).await;
    gate?;
    let key = key?;
    let now = st.clock.now_ms();
    let session_id = key.session_id;
    st.db
        .write(move |tx| Ok(key::end(tx, session_id, "logout", now)?))
        .await?;
    Ok(Out(json!({})))
}
