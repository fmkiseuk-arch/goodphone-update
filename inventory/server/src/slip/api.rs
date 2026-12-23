//! 앱 주소(약속 2장): `POST /slips`, `GET /slips/mine`·`/slips/serial`·`/slips/lists`·`/slips/{no}`. 모두 사람
//! 있는 열쇠예요(공용 폰 열쇠는 403 `need_person`). 답 몸을 만드는 함수는 PC 주소(약속 3장)도 같이 써요.

use super::{body, create, names, store, Who};
use crate::auth::key::{self, Key};
use crate::clock::kst_date;
use crate::error::{ApiError, Code};
use crate::http::gate::Gate;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::limits::{DRAIN_MAX, SLIP_BODY_MAX, SLIP_DUP_DAYS, SLIP_MINE_DAYS};
use crate::models;
use crate::numbers;
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use serde_json::{json, Value};
use std::collections::HashMap;

type Q = Result<Query<HashMap<String, String>>, QueryRejection>;

const DAY_MS: i64 = 86_400_000;
/// `n`으로 받는 가장 긴 글(다듬기 전, 약속 0-2의 일련번호 40자).
const SERIAL_RAW_MAX: usize = 40;

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 앱 열쇠의 사람(역할은 설정 `office_names`로 그때그때). 공용 폰에서 일 하나(입고 · 할 일)에만 쓰라고 준 열쇠는 사람이
/// 있어도 사람 없는 공용 폰 열쇠와 같은 답이에요(1단계 설계 4-3, 최종 점검 ROLE-1). 단가표(`price::api`)도 이것을 써요.
pub fn app_who(st: &St, key: &Key) -> Result<Who, ApiError> {
    if key.scope == key::Scope::Batch {
        return Err(ApiError::of(Code::NeedPerson));
    }
    let p = key.person()?;
    Ok(Who {
        name: p.name.clone(),
        gen: Some(p.gen.clone()),
        role: key::role_of(&st.settings, &p.name),
        device_id: Some(key.device_id),
        display: Some(p.name.clone()),
    })
}

/// `POST /api/v1/slips`(약속 2-2). 몸은 32KB까지.
pub async fn app_post(
    gate: Result<Gate, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let who = gate.and(key).and_then(|k| app_who(&st, &k));
    let who = match who {
        Ok(w) => w,
        Err(e) => {
            drain(body, DRAIN_MAX).await;
            return Err(e);
        }
    };
    let v = ApiJson::read_max(body, SLIP_BODY_MAX).await?;
    Ok(Out(create::create(&st, &who, v).await?))
}

pub async fn app_mine(_: Gate, key: Key, State(st): State<St>) -> ApiResult {
    let who = app_who(&st, &key)?;
    Ok(Out(mine(&st, &who).await?))
}

pub async fn app_serial(_: Gate, key: Key, State(st): State<St>, q: Q) -> ApiResult {
    let who = app_who(&st, &key)?;
    let q = q.map(|Query(m)| m).map_err(|_| bad("n"))?;
    Ok(Out(serial(&st, &who, q.get("n").map(String::as_str)).await?))
}

pub async fn app_lists(_: Gate, key: Key, State(st): State<St>) -> ApiResult {
    let who = app_who(&st, &key)?;
    Ok(Out(lists(&st, &who).await?))
}

pub async fn app_one(_: Gate, key: Key, State(st): State<St>, Path(no): Path<String>) -> ApiResult {
    let who = app_who(&st, &key)?;
    Ok(Out(one(&st, &who, no).await?))
}

/// 직원이 자기 접수의 손님 값을 그대로 보는 첫날(한국 날짜): [내 접수]와 같은 7일(오늘 포함).
/// 상세 · 같은 `req`로 다시 보내기도 이 날보다 앞선 것은 가린 값이에요.
pub(super) fn open_since(now: i64) -> String {
    kst_date(now - (SLIP_MINE_DAYS - 1) * DAY_MS)
}

/// [내 접수](약속 2-3): 내가 누른 접수, 오늘 포함 7일(한국 날짜), 새것 먼저.
pub async fn mine(st: &St, who: &Who) -> Result<Value, ApiError> {
    let now = st.clock.now_ms();
    let since = open_since(now);
    let name = who.name.clone();
    let key = st.slip.view_key(st).await;
    let rows = st
        .db
        .read(move |c| {
            let ids = store::mine(c, &name, &since)?;
            let rows: rusqlite::Result<Vec<Value>> = ids
                .into_iter()
                .map(|id| store::view(c, id, now, false, key.as_ref()))
                .collect();
            Ok(rows?)
        })
        .await?;
    Ok(json!({ "rows": rows }))
}

/// 오늘 근무 위치(일하지 않거나 모르면 `None`).
pub(crate) async fn my_place(st: &St, who: &Who) -> Result<Option<i64>, ApiError> {
    let w = work::sure(st, &who.name).await;
    let view = st.db.read(move |c| Ok(work::view(c, &w)?)).await?;
    Ok(view.place_id.filter(|_| view.working == Some(true)))
}

/// 다듬은 일련번호의 꼴로 아는 브랜드(재고 번호 규칙): 갤럭시는 7자리 숫자, 아이폰은 10자. 다른 꼴은 모르는
/// 번호라 재고에서 찾지 않아요.
pub(super) fn serial_brand(n: &str) -> Option<&'static str> {
    if n.len() == 7 && n.bytes().all(|b| b.is_ascii_digit()) {
        Some("samsung")
    } else if n.len() == 10 {
        Some("apple")
    } else {
        None
    }
}

/// 일련번호 보기(약속 2-4): 살아 있는 폰(없으면 마지막으로 나간 폰)과 30일 안 접수. 살아 있는 폰이면 어느 폰인지(모델)도
/// 줘요: 옆 상자의 번호를 넣은 것을 바로 알게요(점검 FLOWALL-4). 직원도 보는 답이라 입고가 · 거래처는 넣지 않아요.
pub async fn serial(st: &St, who: &Who, n: Option<&str>) -> Result<Value, ApiError> {
    let n = n
        .filter(|s| s.chars().count() <= SERIAL_RAW_MAX)
        .and_then(body::norm_serial)
        .ok_or_else(|| bad("n"))?;
    let here = if who.office() {
        None
    } else {
        my_place(st, who).await?
    };
    let now = st.clock.now_ms();
    st.db
        .read(move |c| {
            let brand = serial_brand(&n);
            let stock = match brand {
                Some(brand) => match numbers::find_live(c, brand, &n)? {
                    Some(u) => {
                        let model = match u.model_id {
                            Some(id) => models::by_id(c, id)?,
                            None => None,
                        };
                        Some(json!({
                            "state": u.state,
                            "place_name": u.place_name,
                            "here": here == Some(u.place_id),
                            "model": model.map(|m| m.to_app_json()),
                        }))
                    }
                    None => None,
                },
                None => None,
            };
            // 살아 있는 폰이 없으면 마지막으로 나간 폰(판매·반품·분실 등)의 종류·때(이음새 점검 5).
            let out = match brand {
                Some(brand) if stock.is_none() => numbers::last_out(c, brand, &n, false)?
                    .map(|(kind, at)| json!({ "kind": kind, "at": at })),
                _ => None,
            };
            let dup = store::last_by_serial(c, &n, now - SLIP_DUP_DAYS * DAY_MS)?;
            // 꼴을 모르는 번호는 재고에서 찾지 않았다고 알려요(화면이 '재고에 없는 번호예요'라고 하지 않게, 2차 FLOWS-4).
            let shape = if brand.is_some() {
                Value::Null
            } else {
                json!("unknown")
            };
            Ok(json!({ "n": n, "stock": stock, "out": out, "dup": dup, "shape": shape }))
        })
        .await
}

/// 접수 화면의 목록(약속 2-5): 켜진 대리점·판매루트, 개통실·관리자는 위치·판매자도.
pub async fn lists(st: &St, who: &Who) -> Result<Value, ApiError> {
    let office = who.office();
    st.db
        .read(move |c| {
            let agencies = names::agencies(c)?;
            let routes = names::routes(c)?;
            let as_who = if office {
                let mut sellers = Vec::new();
                for (name, home) in store::sellers(c)? {
                    let place_id = match home {
                        Some(h) => work::place_of_store(c, &h)?.map(|(id, _)| id),
                        None => None,
                    };
                    sellers.push(json!({ "name": name, "place_id": place_id }));
                }
                json!({ "places": store::active_places(c)?, "sellers": sellers })
            } else {
                Value::Null
            };
            Ok(json!({ "agencies": agencies, "routes": routes, "as": as_who }))
        })
        .await
}

/// 접수 상세(약속 2-6): 직원은 자기가 누른 것만(아니면 404), 개통실·관리자는 모두. 직원은 [내 접수]와 같은
/// 7일(오늘 포함) 안의 것만 손님 값을 그대로 보고, 지난 것은 가린 값으로 봐요(번호만 알면 계속 열리지 않게).
pub async fn one(st: &St, who: &Who, no: String) -> Result<Value, ApiError> {
    let office = who.office();
    let name = who.name.clone();
    let now = st.clock.now_ms();
    let since = open_since(now);
    let key = st.slip.view_key(st).await;
    st.db
        .read(move |c| {
            let found = store::by_no(c, &no)?.filter(|(_, by)| office || *by == name);
            let Some((id, _)) = found else {
                return Err(ApiError::of(Code::NotFound));
            };
            let key = if office || store::kst_date_of(c, id)? >= since {
                key
            } else {
                None
            };
            Ok(json!({ "slip": store::view(c, id, now, true, key.as_ref())? }))
        })
        .await
}

/// 다시 인쇄 값(판매 ③ 약속 2장 `GET slips/{no}/form`): 직원은 자기가 누른 것만(아니면 404),
/// 개통실·관리자는 모두. 인쇄 값이 없으면 404 `forms_no_form`.
pub async fn form(st: &St, who: &Who, no: String) -> Result<Value, ApiError> {
    let office = who.office();
    let name = who.name.clone();
    st.db
        .read(move |c| {
            let found = store::form_of(c, &no)?.filter(|(by, _)| office || *by == name);
            let Some((_, form)) = found else {
                return Err(ApiError::of(Code::NotFound));
            };
            let form = form.ok_or_else(|| ApiError::of(Code::FormsNoForm))?;
            let form: Value =
                serde_json::from_str(&form).map_err(|_| ApiError::of(Code::FormsNoForm))?;
            Ok(json!({ "form": form }))
        })
        .await
}
