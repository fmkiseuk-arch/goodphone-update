//! PC 주소(판매 ② 약속 3장): 접수(직원·개통실·관리자), [접수] 목록·다시 넣기, 판매 장부 연결·이름표·목록
//! 받기. 장부 번호는 입구에만 보내고 서버에는 두지 않아요(설정에는 탭·제목·연결한 때·빠진 칸만).

use super::gate::{pass, AdminGet, AdminWrite, OfficeGet, SalesGet, SalesWrite};
use super::input;
use super::login::{admin_pin_call, admin_place};
use super::session::PcSession;
use crate::clock::kst_date;
use crate::db::settings;
use crate::door::{door_to_api, DoorErr};
use crate::error::{ApiError, Code};
use crate::events::{self, NewEvent, LEDGER_NAMES, LEDGER_SET, SLIP_RESEND};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::limits::{
    gateway_blank, LEDGER_NAMES_MAX, LEDGER_NAME_LEN, LEDGER_NEEDED_DAYS, LEDGER_STUCK_MS,
    SLIP_BODY_MAX, SLIP_LIST_DAYS, SLIP_LIST_DAYS_MAX, SLIP_LIST_MAX, SLIP_WAIT_MS,
};
use crate::slip::{api, create, lists, lock, names, send, store, Who};
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::HeaderMap;
use axum::Extension;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

type Q = Result<Query<HashMap<String, String>>, QueryRejection>;

const DAY_MS: i64 = 86_400_000;
/// 장부 탭 이름의 길이(약속 4-1: 1~50자).
const TAB_MAX: usize = 50;
/// 관리자 비밀번호 칸의 가장 긴 글(입구가 맞는지 봐요).
const PIN_MAX: usize = 64;
/// 입구가 이 코드로 장부 연결을 거절하면 409 `bad_state` + `door_code`·`missing`(약속 5장).
const LEDGER_SET_REFUSALS: [&str; 3] = ["ledger_access", "ledger_no_tab", "ledger_shape"];

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

fn not_found() -> ApiError {
    ApiError::of(Code::NotFound)
}

/// PC 세션의 사람(약속 2-1): 직원 세션은 직원, 개통실·관리자는 `as`로 매장·판매자를 골라요.
pub(crate) fn who(s: &PcSession) -> Who {
    Who {
        name: s.name.clone(),
        gen: s.gen.clone(),
        role: s.role,
        device_id: Some(s.device_id),
        display: Some(s.display.clone()),
    }
}

/// `POST /pc/api/slips`(약속 2-2와 같음). 몸은 32KB까지.
pub async fn post(g: Result<SalesWrite, ApiError>, State(st): State<St>, body: Body) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, SLIP_BODY_MAX).await?;
    Ok(Out(create::create(&st, &who(&g.s), v).await?))
}

/// `GET /pc/api/slips/mine`(약속 2-3과 같음).
pub async fn mine(g: SalesGet, State(st): State<St>) -> ApiResult {
    Ok(Out(api::mine(&st, &who(&g.s)).await?))
}

/// `GET /pc/api/slips/serial?n=`(약속 2-4와 같음. 개통실·관리자는 `here: false`).
pub async fn serial(g: SalesGet, State(st): State<St>, q: Q) -> ApiResult {
    let q = q.map(|Query(m)| m).map_err(|_| bad("n"))?;
    Ok(Out(api::serial(
        &st,
        &who(&g.s),
        q.get("n").map(String::as_str),
    )
    .await?))
}

/// `GET /pc/api/slips/lists`(약속 2-5와 같음).
pub async fn lists(g: SalesGet, State(st): State<St>) -> ApiResult {
    Ok(Out(api::lists(&st, &who(&g.s)).await?))
}

/// `GET /pc/api/slips/{no}`(약속 2-6과 같음).
pub async fn one(g: SalesGet, State(st): State<St>, Path(no): Path<String>) -> ApiResult {
    Ok(Out(api::one(&st, &who(&g.s), no).await?))
}

/// `GET /pc/api/slips/{no}/form`: 다시 인쇄 값(판매 ③). 직원은 자기가 누른 접수만이에요.
pub async fn form(g: SalesGet, State(st): State<St>, Path(no): Path<String>) -> ApiResult {
    Ok(Out(api::form(&st, &who(&g.s), no).await?))
}

/// `GET /pc/api/slips?days=&store=`(개통실·관리자): 모든 매장(또는 그 위치)의 접수. 차례는 멈춤 → 넣는 중 →
/// 빠진 칸이나 경고가 있는 것(겹친 일련번호를 알고 넣은 것도, 점검 FLOWALL-3) → 나머지, 그 안에서는 새것 먼저.
/// 500줄까지이고, 더 있어서 잘랐으면 `more: true`예요(화면이 '500줄까지만 보여요'를 알려요, 전체 점검 SLIP-4).
pub async fn list(_: OfficeGet, State(st): State<St>, q: Q) -> ApiResult {
    let q = q.map(|Query(m)| m).map_err(|_| bad("days"))?;
    let days = match q.get("days") {
        None => SLIP_LIST_DAYS,
        Some(s) => s
            .parse::<i64>()
            .ok()
            .filter(|d| (1..=SLIP_LIST_DAYS_MAX).contains(d))
            .ok_or_else(|| bad("days"))?,
    };
    let place = match q.get("store") {
        None => None,
        Some(s) => Some(
            s.parse::<i64>()
                .ok()
                .filter(|id| *id >= 1)
                .ok_or_else(|| bad("store"))?,
        ),
    };
    let now = st.clock.now_ms();
    let since = kst_date(now - (days - 1) * DAY_MS);
    let key = st.slip.view_key(&st).await;
    let (rows, more) = st
        .db
        .read(move |c| {
            let mut s = c.prepare(
                "SELECT slip_id FROM slips
                 WHERE deleted = 0 AND kst_date >= ?1 AND (?2 IS NULL OR place_id = ?2)
                 ORDER BY CASE
                     WHEN ledger_state = 'wait' AND created_at <= ?3 THEN 0
                     WHEN ledger_state = 'wait' THEN 1
                     WHEN ledger_missing NOT IN ('', '[]') OR warn NOT IN ('', '[]')
                         OR dup_of IS NOT NULL THEN 2
                     ELSE 3 END,
                   created_at DESC, slip_id DESC
                 LIMIT ?4",
            )?;
            // 한 줄 더 받아 보고, 있으면 잘랐다고 알려요(보이는 줄은 그대로 500줄).
            let mut ids = s
                .query_map(
                    params![since, place, now - LEDGER_STUCK_MS, SLIP_LIST_MAX + 1],
                    |r| r.get::<_, i64>(0),
                )?
                .collect::<Result<Vec<_>, _>>()?;
            let more = ids.len() as i64 > SLIP_LIST_MAX;
            ids.truncate(SLIP_LIST_MAX as usize);
            let rows: rusqlite::Result<Vec<Value>> = ids
                .into_iter()
                .map(|id| store::view(c, id, now, false, key.as_ref()))
                .collect();
            Ok((rows?, more))
        })
        .await?;
    Ok(Out(json!({ "rows": rows, "more": more })))
}

/// `POST /pc/api/slips/{no}/resend`(관리자): 못 넣은 접수를 지금 다시 넣어요(다음 보낼 때를 지금으로 당기고
/// 첫 넣기처럼 6초까지 기다려요). 이미 들어간 것은 409 `bad_state`. 기록 `slip_resend`.
pub async fn resend(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(no): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    input::only_fields(input::obj(&v)?, &[])?;
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let id = st
        .db
        .write(move |tx| {
            let Some((id, _)) = store::by_no(tx, &no)? else {
                return Err(not_found());
            };
            let state: String = tx.query_row(
                "SELECT ledger_state FROM slips WHERE slip_id = ?1",
                [id],
                |r| r.get(0),
            )?;
            if state == "sent" {
                return Err(ApiError::of(Code::BadState));
            }
            tx.execute(
                "INSERT INTO slip_out(slip_id, next_try_at) VALUES (?2, ?1)
                 ON CONFLICT(slip_id) DO UPDATE SET next_try_at = excluded.next_try_at",
                params![now, id],
            )?;
            let data = json!({ "no": no });
            events::append(
                tx,
                &NewEvent {
                    at: now,
                    kind: SLIP_RESEND,
                    batch_id: None,
                    unit_id: None,
                    actor: &actor,
                    place_id: None,
                    reason: None,
                    data: Some(&data),
                    obs_key: None,
                },
            )?;
            Ok(id)
        })
        .await?;
    let one = Arc::clone(&st);
    let sending = tokio::spawn(async move { send::send_one(&one, id).await });
    let _ = tokio::time::timeout(Duration::from_millis(SLIP_WAIT_MS), sending).await;
    let now = st.clock.now_ms();
    let key = st.slip.view_key(&st).await;
    let view = st
        .db
        .read(move |c| Ok(store::view(c, id, now, false, key.as_ref())?))
        .await?;
    Ok(Out(json!({ "slip": view })))
}

/// 링크에서 장부 번호를 꺼내요: `https://docs.google.com/spreadsheets/`(계정 자리 `u/0/`는 건너뜀) 다음의
/// `d/<번호>`. 번호는 25~80자 `[A-Za-z0-9_-]`. 아니면 `None`.
pub fn book_of(link: &str) -> Option<String> {
    let rest = link
        .trim()
        .strip_prefix("https://docs.google.com/spreadsheets/")?;
    let path = rest.split(['?', '#']).next()?;
    let mut prev = "";
    for part in path.split('/') {
        if prev == "d" {
            let ok = (25..=80).contains(&part.len())
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
            return ok.then(|| part.to_string());
        }
        prev = part;
    }
    None
}

/// `GET /pc/api/ledger`(관리자): 연결 상태 · 목록 받은 때 · 넣는 중·멈춤 수 · 마지막 성공·실패 · 열쇠 상태.
pub async fn ledger_get(_: AdminGet, State(st): State<St>) -> ApiResult {
    Ok(Out(ledger_status(&st).await?))
}

async fn ledger_status(st: &St) -> Result<Value, ApiError> {
    let since = st.clock.now_ms() - LEDGER_STUCK_MS;
    let dir = st.cfg.data_dir.clone();
    let escrow_failed = st.slip.escrow_failed();
    let escrow_clash = st.slip.escrow_clash();
    st.db
        .read(move |c| {
            let set = settings::get_json(c, lists::SET_KEY)?.filter(Value::is_object);
            let lists_at = lists::raw(c)?.map(|(at, _)| at);
            let (wait, stuck): (i64, i64) = c.query_row(
                "SELECT COALESCE(SUM(created_at > ?1), 0), COALESCE(SUM(created_at <= ?1), 0)
                 FROM slips WHERE ledger_state = 'wait' AND deleted = 0",
                [since],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let last_ok_at: Option<i64> = c.query_row(
                "SELECT MAX(ledger_at) FROM slips WHERE ledger_state = 'sent'",
                [],
                |r| r.get(0),
            )?;
            let last_err: Option<String> = c
                .query_row(
                    "SELECT o.last_err FROM slips s JOIN slip_out o ON o.slip_id = s.slip_id
                     WHERE s.ledger_state = 'wait' AND s.deleted = 0 AND o.last_err IS NOT NULL
                     ORDER BY s.slip_id DESC LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            let set_v = set.clone().unwrap_or(Value::Null);
            let out = json!({
                "set": set.is_some(),
                "tab": set_v.get("tab").cloned().unwrap_or(Value::Null),
                "title": set_v.get("title").cloned().unwrap_or(Value::Null),
                "set_at": set_v.get("set_at").cloned().unwrap_or(Value::Null),
                "missing": set_v.get("missing").cloned().unwrap_or_else(|| json!([])),
                "lists_at": lists_at,
                "wait": wait,
                "stuck": stuck,
                "last_ok_at": last_ok_at,
                "last_err": last_err,
                "key": lock::state(c, &dir)?,
                "escrow_failed": escrow_failed,
                "escrow_clash": escrow_clash,
            });
            Ok(out)
        })
        .await
}

/// 입구에서 받은 맡긴 열쇠를 쓰지 않는 까닭(409 `bad_state` + `door_code`).
fn vault_refused(code: &str, msg: &str) -> ApiError {
    ApiError::of(Code::BadState)
        .msg(msg)
        .with("door_code", json!(code))
}

/// `POST /pc/api/ledger/key`(관리자, 약속 3): 몸 `{admin_pin}` → 입구 `vault_get` → 맡긴 열쇠, 그다음 바꿔 맡길 때
/// 밀려난 옛 열쇠들 차례로 지금 접수에 맞는 첫 열쇠를 골라(새 눈 I2) `slip.key`를 그것으로(다른 것은
/// `slip.key.bak-<ms>`로 남겨요) → 맡긴 표시 → 열쇠가 없어 못 보낸 접수는 바로 보낼 차례로 → `GET /ledger`의 답.
/// 맡긴 열쇠가 없거나(`no_vault`) 모양이 틀리거나(`bad_vault`) 맞는 것이 없으면(`vault_wrong`) 409 `bad_state`이고
/// 아무것도 바꾸지 않아요.
pub async fn ledger_key(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &["admin_pin"])?;
    let pin = m
        .get("admin_pin")
        .and_then(Value::as_str)
        .filter(|p| !gateway_blank(p) && p.len() <= PIN_MAX)
        .ok_or_else(|| bad("admin_pin"))?
        .to_string();
    // 관리자 비밀번호 틀림은 로그인과 같이 세요(3차 점검 A3-auth-2).
    let (bid, ip) = admin_place(&st, g.s.device_id, &headers, peer).await?;
    let keys = match admin_pin_call(&st, &bid, &ip, st.door.vault_get(&pin)).await? {
        Ok(k) => k,
        Err(DoorErr::Refused { code, .. }) if code == "no_vault" => {
            return Err(vault_refused("no_vault", "입구에 맡긴 접수 열쇠가 없어요"));
        }
        Err(e) => return Err(door_to_api(&e)),
    };
    let decode = |k: &str| -> Option<[u8; 32]> {
        BASE64.decode(k.trim()).ok().and_then(|b| b.try_into().ok())
    };
    let now_key = decode(&keys.k)
        .ok_or_else(|| vault_refused("bad_vault", "입구에 맡긴 접수 열쇠 모양이 맞지 않아요"))?;
    let mut cands = vec![now_key];
    cands.extend(keys.old.iter().filter_map(|k| decode(k)));
    let picked = st
        .db
        .read(move |c| {
            for (i, k) in cands.iter().enumerate() {
                if lock::fits(c, k)? {
                    return Ok(Some((i, *k)));
                }
            }
            Ok(None)
        })
        .await?;
    let Some((from_old, key)) = picked.map(|(i, k)| (i > 0, k)) else {
        st.log
            .line("slip_key_fetch", &[("result", "vault_wrong".to_string())]);
        return Err(vault_refused(
            "vault_wrong",
            "입구에 맡긴 접수 열쇠가 지금 접수와 맞지 않아요",
        ));
    };
    let now = st.clock.now_ms();
    let replaced =
        lock::replace_key(&st.cfg.data_dir, &key, now).map_err(|_| ApiError::of(Code::Internal))?;
    st.slip.set_key(key);
    st.db
        .write(move |tx| {
            lock::mark_escrowed(tx, &key, now)?;
            tx.execute("DELETE FROM slip_out WHERE last_err = 'key_missing'", [])?;
            Ok(())
        })
        .await?;
    let result = if replaced { "replaced" } else { "same" };
    let from = if from_old { "old" } else { "now" };
    st.log.line(
        "slip_key_fetch",
        &[("result", result.to_string()), ("from", from.to_string())],
    );
    Ok(Out(ledger_status(&st).await?))
}

/// `POST /pc/api/ledger/key/put`(관리자, 약속 3): 몸 `{admin_pin}` → 이 PC의 열쇠 파일이 있고 지금 접수를 풀면
/// 입구 `vault_put {k, admin_pin}`(입구에 옛 열쇠가 있어도 바꿔 맡겨요) → 맡긴 표시 → 맡기기 실패 표시 지우기 →
/// `GET /ledger`의 답. 열쇠 파일이 없으면(`no_key`) 또는 접수를 못 풀면(`key_wrong`) 409 `bad_state`이고 입구를
/// 부르지 않아요. 로그 `slip_key_put`에는 결과 코드만.
pub async fn ledger_key_put(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &["admin_pin"])?;
    let pin = m
        .get("admin_pin")
        .and_then(Value::as_str)
        .filter(|p| !gateway_blank(p) && p.len() <= PIN_MAX)
        .ok_or_else(|| bad("admin_pin"))?
        .to_string();
    let key = lock::read_key(&st.cfg.data_dir).ok_or_else(|| {
        ApiError::of(Code::BadState)
            .msg("이 PC에 접수 열쇠 파일이 없어요. [열쇠 다시 받기]를 눌러 주세요")
            .with("key_code", json!("no_key"))
    })?;
    if !st.db.read(move |c| Ok(lock::fits(c, &key)?)).await? {
        return Err(ApiError::of(Code::BadState)
            .msg("이 PC의 접수 열쇠가 지금 접수와 맞지 않아요. [열쇠 다시 받기]를 눌러 주세요")
            .with("key_code", json!("key_wrong")));
    }
    let (bid, ip) = admin_place(&st, g.s.device_id, &headers, peer).await?;
    let key64 = BASE64.encode(key);
    let put = st.door.vault_replace(&key64, &pin);
    let replaced = match admin_pin_call(&st, &bid, &ip, put).await? {
        Ok(r) => r,
        Err(e) => {
            if let DoorErr::Refused { code, .. } = &e {
                st.log.line("slip_key_put", &[("result", code.clone())]);
            }
            return Err(door_to_api(&e));
        }
    };
    let now = st.clock.now_ms();
    st.slip.set_key(key);
    st.db
        .write(move |tx| Ok(lock::mark_escrowed(tx, &key, now)?))
        .await?;
    let result = if replaced { "replaced" } else { "stored" };
    st.log
        .line("slip_key_put", &[("result", result.to_string())]);
    Ok(Out(ledger_status(&st).await?))
}

/// `PUT /pc/api/ledger`(관리자): 몸 `{link, tab, admin_pin}` → 입구 `ledger_set`(번호는 입구만 들어요) →
/// 설정에 `{tab, title, set_at, missing}` · 기록 `ledger_set` · 장부 탓으로 기다리던 접수는 바로 보낼 차례로 →
/// 목록 받기를 뒤에서 시작 → `GET /ledger`의 답.
pub async fn ledger_put(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    input::only_fields(m, &["link", "tab", "admin_pin"])?;
    let book = m
        .get("link")
        .and_then(Value::as_str)
        .and_then(book_of)
        .ok_or_else(|| bad("link"))?;
    let tab = m
        .get("tab")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|t| (1..=TAB_MAX).contains(&t.chars().count()) && !t.chars().any(char::is_control))
        .ok_or_else(|| bad("tab"))?
        .to_string();
    let pin = m
        .get("admin_pin")
        .and_then(Value::as_str)
        .filter(|p| !gateway_blank(p) && p.len() <= PIN_MAX)
        .ok_or_else(|| bad("admin_pin"))?
        .to_string();
    let (bid, ip) = admin_place(&st, g.s.device_id, &headers, peer).await?;
    let set = match admin_pin_call(&st, &bid, &ip, st.door.ledger_set(&pin, &book, &tab)).await? {
        Ok(set) => set,
        Err(DoorErr::Refused { code, missing, .. })
            if LEDGER_SET_REFUSALS.contains(&code.as_str()) =>
        {
            st.log.line("ledger_set_refused", &[("code", code.clone())]);
            return Err(ApiError::of(Code::BadState)
                .with("door_code", json!(code))
                .with("missing", json!(missing)));
        }
        Err(e) => return Err(door_to_api(&e)),
    };
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let saved = json!({ "tab": tab, "title": set.title, "set_at": now, "missing": set.missing });
    let data = json!({ "tab": tab, "missing": set.missing });
    st.db
        .write(move |tx| {
            settings::set_json(tx, lists::SET_KEY, &saved)?;
            // 장부 탓으로 기다리던 접수는 바로 보낼 차례로(고친 뒤 10분을 더 기다리지 않게, 전체 점검 S2A-4).
            tx.execute(
                "UPDATE slip_out SET next_try_at = 0
                 WHERE last_err IN ('ledger_unset', 'ledger_access', 'ledger_no_tab', 'ledger_shape')",
                [],
            )?;
            events::append(
                tx,
                &NewEvent {
                    at: now,
                    kind: LEDGER_SET,
                    batch_id: None,
                    unit_id: None,
                    actor: &actor,
                    place_id: None,
                    reason: None,
                    data: Some(&data),
                    obs_key: None,
                },
            )?;
            Ok(())
        })
        .await?;
    st.log
        .line("ledger_set", &[("missing", set.missing.len().to_string())]);
    let one = Arc::clone(&st);
    tokio::spawn(async move {
        let _ = lists::fetch_now(&one).await;
    });
    Ok(Out(ledger_status(&st).await?))
}

/// `GET /pc/api/ledger/names`(관리자): 이름표 · 받아 둔 장부 목록 · 이름표가 필요한 우리 값(`needed`: 30일 안
/// 접수의 경고에 있고 아직 이름표에 없는 것).
pub async fn names_get(_: AdminGet, State(st): State<St>) -> ApiResult {
    let since = st.clock.now_ms() - LEDGER_NEEDED_DAYS * DAY_MS;
    let out = st
        .db
        .read(move |c| {
            let all = names::all(c)?;
            let mut needed: BTreeMap<String, BTreeSet<String>> = names::KINDS
                .iter()
                .map(|k| (k.to_string(), BTreeSet::new()))
                .collect();
            let mut s =
                c.prepare("SELECT shown FROM slips WHERE deleted = 0 AND created_at >= ?1")?;
            let shown = s
                .query_map([since], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            for text in shown {
                let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                for pair in v["need"].as_array().into_iter().flatten() {
                    let (Some(kind), Some(ours)) = (pair[0].as_str(), pair[1].as_str()) else {
                        continue;
                    };
                    let Some(list) = needed.get_mut(kind) else {
                        continue;
                    };
                    if !list.contains(ours) && names::get(c, kind, ours)?.is_none() {
                        list.insert(ours.to_string());
                    }
                }
            }
            let (lists_at, lists) = match lists::raw(c)? {
                Some((at, v)) => (json!(at), v),
                None => (Value::Null, Value::Null),
            };
            Ok(json!({
                "names": all,
                "lists": lists,
                "lists_at": lists_at,
                "needed": needed,
            }))
        })
        .await?;
    Ok(Out(out))
}

/// `PUT /pc/api/ledger/names/{kind}`(관리자): 몸 `{rows: [[ours, ledger]…]}` → 그 종류를 통째로 바꿔요(빠진 줄은
/// `deleted = 1`) → `{n}`. 기록 `ledger_names`. 모르는 종류는 404.
pub async fn names_put(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    Path(kind): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    if !names::KINDS.contains(&kind.as_str()) {
        return Err(not_found());
    }
    let m = input::obj(&v)?;
    input::only_fields(m, &["rows"])?;
    let rows = name_rows(m)?;
    let actor = g.s.actor();
    let now = st.clock.now_ms();
    let n = st
        .db
        .write(move |tx| {
            let n = names::put_kind(tx, &kind, &rows, now)?;
            let data = json!({ "kind": kind, "n": n });
            events::append(
                tx,
                &NewEvent {
                    at: now,
                    kind: LEDGER_NAMES,
                    batch_id: None,
                    unit_id: None,
                    actor: &actor,
                    place_id: None,
                    reason: None,
                    data: Some(&data),
                    obs_key: None,
                },
            )?;
            Ok(n)
        })
        .await?;
    Ok(Out(json!({ "n": n })))
}

/// 이름표 줄: 5,000줄까지, 줄마다 글 두 개(앞뒤 빈칸을 빼고 1~100자, 제어 글자 없음). 아니면 400 `rows`.
fn name_rows(m: &Map<String, Value>) -> Result<Vec<(String, String)>, ApiError> {
    let list = m
        .get("rows")
        .and_then(Value::as_array)
        .filter(|l| l.len() <= LEDGER_NAMES_MAX)
        .ok_or_else(|| bad("rows"))?;
    let cell = |v: &Value| -> Option<String> {
        let s = v.as_str()?.trim();
        let n = s.chars().count();
        ((1..=LEDGER_NAME_LEN).contains(&n) && !s.chars().any(char::is_control))
            .then(|| s.to_string())
    };
    list.iter()
        .map(|row| match row.as_array().map(Vec::as_slice) {
            Some([ours, ledger]) => Some((cell(ours)?, cell(ledger)?)),
            _ => None,
        })
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| bad("rows"))
}

/// `POST /pc/api/ledger/lists/fetch`(관리자): 입구 `ledger_lists`를 바로 불러요 → `{lists_at, lists}`.
/// 장부가 연결돼 있지 않으면 409 `ledger_not_set`.
pub async fn lists_fetch(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (_, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    input::only_fields(input::obj(&v)?, &[])?;
    let (at, got) = lists::fetch_now(&st).await?;
    Ok(Out(json!({ "lists_at": at, "lists": got })))
}

#[cfg(test)]
mod tests {
    use super::book_of;

    #[test]
    fn book_from_link() {
        let id = "TESTBOOK_0123456789abcdefghij";
        for link in [
            format!("https://docs.google.com/spreadsheets/d/{id}/edit#gid=0"),
            format!("https://docs.google.com/spreadsheets/d/{id}"),
            format!(" https://docs.google.com/spreadsheets/d/{id}/edit?usp=sharing "),
            format!("https://docs.google.com/spreadsheets/u/1/d/{id}/edit"),
        ] {
            assert_eq!(book_of(&link).as_deref(), Some(id), "{link}");
        }
        for link in [
            "",
            "https://example.com/spreadsheets/d/TESTBOOK_0123456789abcdefghij",
            "http://docs.google.com/spreadsheets/d/TESTBOOK_0123456789abcdefghij",
            "https://docs.google.com/spreadsheets/d/short",
            "https://docs.google.com/spreadsheets/d/TESTBOOK.0123456789abcdefghij",
            "https://docs.google.com/document/d/TESTBOOK_0123456789abcdefghij",
        ] {
            assert_eq!(book_of(link), None, "{link}");
        }
    }
}
