//! 접수 한 건(약속 1-1의 차례 2~7): 역할·매장·판매자 → 검사 → 대리점 → 같은 일련번호 → 잠가 저장 →
//! 장부 넣기 시작 → 6초까지 기다려 답. 같은 `req`면 몸을 보지 않고 그 접수의 지금 보기예요(0-4).

use super::body::{self, SlipBody};
use super::mask::{mask, MaskKind};
use super::store::{self, NewSlip};
use super::{api, lists, names, row, send, Who};
use crate::clock::kst_date;
use crate::error::{ApiError, Code};
use crate::events::{self, NewEvent, Role, SLIP_ADD};
use crate::intake::judge::out_kind_text;
use crate::intake::place::{place_error, PlaceErr};
use crate::limits::{SLIP_DAY_MAX_PER_PERSON, SLIP_DUP_DAYS, SLIP_WAIT_MS};
use crate::numbers;
use crate::price;
use crate::work;
use crate::St;
use serde_json::{json, Value};
use std::time::Duration;

const DAY_MS: i64 = 86_400_000;
/// 이 통신사에 켜진 대리점이 아닐 때(약속 1-1의 5).
const AGENCY_OFF: &str = "이 통신사에 켜진 대리점이 아니에요. 대리점을 다시 골라 주세요";
/// 구분이 개인인데 주민번호로는 만 19세가 안 될 때 접수에 남기는 경고(손님 값은 넣지 않아요).
const MINOR_AS_ADULT: &str = "주민번호로는 미성년자인데 구분이 개인이에요";
/// 번호 꼴로 브랜드를 모르는 일련번호의 경고(재고와 맞춰 보지 못했어요, 전체 점검 2차 FLOWS-4).
const SHAPE_UNKNOWN: &str = "재고 번호 꼴이 아니에요(갤럭시 7자리 · 아이폰 10자리)";
/// 판매사 한 사람의 하루 접수 한도를 넘었을 때(전체 점검 AUTH-6).
const DAY_CAP: &str = "오늘 접수를 너무 많이 보냈어요. 개통실에 알려 주세요";

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 저장 쓰기의 결과.
enum Kept {
    /// 같은 `req`가 이미 있었어요(번호, 누른 사람).
    Already(i64, String),
    New(i64),
}

/// 단가표 값 다시 계산(판매 ④ 설계 5-6): 모바일 접수만, 고른 통신사·유형이 접수와 같고, 그 판·줄·부가가 있어야
/// 해요. 틀리면 400 `bad_request` `field: "price"`. 오래된 판도 그대로 써요(손님에게 말한 그 판).
fn price_of(
    tx: &rusqlite::Transaction,
    b: &SlipBody,
    car: &str,
    agency: &str,
) -> Result<Option<String>, ApiError> {
    let Some(p) = &b.price else {
        return Ok(None);
    };
    let typ = match b.sale.typ.trim() {
        "이동" => "mnp",
        "기변" => "chg",
        "신규" => "new",
        _ => "",
    };
    if b.sale.sk.trim() != "모바일" || p.car != car || p.typ != typ {
        return Err(bad("price"));
    }
    // 유심만 접수의 단말은 상담에서 자리만 채운 것이라, 그 단말의 단가표 값은 남기지 않아요(옛 화면이 보내도요,
    // 전체 점검 SLIP-1).
    if b.deal.usim_only {
        return Ok(None);
    }
    let (at, book) = price::store::get(tx, p.table_id)?.ok_or_else(|| bad("price"))?;
    let conf = price::store::conf_get(tx)?;
    let v = price::calc::quote(&book, at, &conf, p, agency).map_err(|_| bad("price"))?;
    Ok(Some(v.to_string()))
}

/// 저장하는 일련번호를 재고와 맞춰 본 경고 한 줄(전체 점검 SLIP-8). 판매사에게 잠깐 보이는 일련번호 알림 줄
/// (약속 2-4)과 같은 규칙 · 같은 글이에요: 번호 꼴로 브랜드를 아는 것만 재고에서 찾고, 접수 매장(개통실은 고른 매장)의
/// 재고 · 고객분출이면 줄이 없어요. 꼴을 모르는 번호(워치 · 태블릿 · 갤럭시 긴 S/N · IMEI)는 재고와 맞춰 보지 못했다고
/// 한 줄 남겨요(전체 점검 2차 FLOWS-4). 막지 않고 재고도 바꾸지 않아요. 빈 번호(장부에 안 보내는 것)는 보지 않아요.
fn stock_line(
    tx: &rusqlite::Transaction,
    serial: &str,
    place_id: i64,
) -> rusqlite::Result<Option<String>> {
    if serial.is_empty() {
        return Ok(None);
    }
    let Some(brand) = api::serial_brand(serial) else {
        return Ok(Some(SHAPE_UNKNOWN.to_string()));
    };
    if let Some(u) = numbers::find_live(tx, brand, serial)? {
        return Ok(match u.state.as_str() {
            "transit" => Some(format!("이동 중인 폰이에요({}에서)", u.place_name)),
            _ if u.place_id == place_id => None,
            "customer_out" => Some(format!("{} 고객분출 폰이에요", u.place_name)),
            _ => Some(format!("다른 매장({}) 재고예요", u.place_name)),
        });
    }
    Ok(Some(match numbers::last_out(tx, brand, serial, false)? {
        Some((kind, _)) => format!("이미 나간 번호예요({})", out_kind_text(&kind)),
        None => "재고에 없는 번호예요".to_string(),
    }))
}

/// `POST slips`(약속 2-2). 답은 `{"slip": SlipView}`.
pub async fn create(st: &St, who: &Who, v: Value) -> Result<Value, ApiError> {
    let req = crate::intake::body::uuid(v.get("req"), "req")?;
    let r = req.clone();
    if let Some((id, by)) = st.db.read(move |c| Ok(store::by_req(c, &r)?)).await? {
        return again(st, who, id, &by).await;
    }
    let b = body::parse(&v)?;
    let (place_id, place_name, seller) = decide(st, who, &b).await?;
    if let Some((field, msg)) = body::check(&b) {
        return Err(ApiError::of(Code::SlipBad).msg(msg).field(&field));
    }
    let key = st
        .slip
        .key(st)
        .await?
        .ok_or_else(|| ApiError::of(Code::SlipKeyMissing))?;
    let now = st.clock.now_ms();
    let who2 = who.clone();
    let kept = st
        .db
        .write(move |tx| {
            if let Some((id, by)) = store::by_req(tx, &b.req)? {
                return Ok(Kept::Already(id, by));
            }
            let car = row::car_short(&b);
            let agency = b.deal.agency.trim();
            let on = names::agencies(tx)?;
            if !on.get(&car).is_some_and(|l| l.iter().any(|a| a == agency)) {
                return Err(ApiError::of(Code::SlipBad)
                    .msg(AGENCY_OFF)
                    .field("deal.agency"));
            }
            let price = price_of(tx, &b, &car, agency)?;
            // 장부에 안 보내는 일련번호(유선 · 개통실이 채움 · 유심만)는 남기지도, 겹침을 보지도 않아요.
            let unsent = b.sale.wired() || b.deal.serial_later || b.deal.usim_only;
            let serial = if unsent || b.deal.serial.trim().is_empty() {
                String::new()
            } else {
                body::norm_serial(&b.deal.serial).unwrap_or_default()
            };
            let dup = store::last_by_serial(tx, &serial, now - SLIP_DUP_DAYS * DAY_MS)?;
            if let Some(d) = &dup {
                if !(who2.office() && b.dup_ok) {
                    return Err(ApiError::of(Code::SlipDup)
                        .with("no", d["no"].clone())
                        .with("at", d["at"].clone())
                        .with("store", d["store"].clone()));
                }
            }
            let dup_of = dup.and_then(|d| d["no"].as_str().map(str::to_string));
            let kst = kst_date(now);
            // 판매사 한 사람이 하루 접수번호를 다 써 버리지 못하게 해요(개통실 · 관리자는 한도가 없어요). 같은
            // `req`를 다시 보낸 것은 위에서 이미 답했어요.
            if !who2.office()
                && store::count_by_day(tx, &who2.name, &kst)? >= SLIP_DAY_MAX_PER_PERSON
            {
                return Err(ApiError::of(Code::SlipBad).msg(DAY_CAP));
            }
            let stock_warn = stock_line(tx, &serial, place_id)?;
            let lists = lists::cached(tx)?.map(|(_, l)| l);
            let mut built =
                row::build(tx, &b, place_id, &place_name, &seller, &kst, lists.as_ref())?;
            // 막지 않고 알리기만 해요(개통실 목록의 '경고 있는 것'으로 올라와요, 전체 점검 SLIP-8 · SLIP-5).
            built.warn.extend(stock_warn);
            if body::minor_as_adult(&b.cust, &kst) {
                built.warn.push(MINOR_AS_ADULT.to_string());
            }
            let pairs = |v: &[(String, String)]| -> Vec<Value> {
                v.iter().map(|(a, b)| json!([a, b])).collect()
            };
            let shown = json!({
                "cust": {
                    "name": mask(MaskKind::Name, &b.cust.name),
                    "phone": mask(MaskKind::Phone, &b.cust.phone),
                },
                "first": pairs(&built.first),
                "need": pairs(&built.need),
            });
            let c = &b.cust;
            let plain = json!({
                "row": built.row.iter().map(|(k, v)| json!([k, v.to_json()])).collect::<Vec<_>>(),
                "cust": {
                    "kind": c.kind, "name": c.name, "phone": c.phone, "rrn": c.rrn,
                    "agent": c.agent, "agent_rel": c.agent_rel, "agent_phone": c.agent_phone,
                    "agent_rrn": c.agent_rrn, "addr": c.addr,
                },
            });
            let new = NewSlip {
                req: b.req.clone(),
                kst_date: kst,
                created_at: now,
                by_name: who2.name.clone(),
                by_gen: who2.gen.clone(),
                by_role: role_text(who2.role),
                device_id: who2.device_id,
                seller,
                place_id,
                sk: b.sale.sk.clone(),
                car,
                typ: b.sale.typ.clone(),
                goods: built.goods.clone(),
                serial,
                serial_later: b.deal.serial_later,
                usim_only: b.deal.usim_only,
                shown: shown.to_string(),
                plain: plain.to_string().into_bytes(),
                warn: json!(built.warn).to_string(),
                dup_of: dup_of.clone(),
                form: b.form.clone(),
                price,
            };
            let saved = store::insert(tx, &new, &key)?;
            let data =
                json!({"no": saved.no, "rid": saved.rid, "place_id": place_id, "dup_of": dup_of});
            events::append(
                tx,
                &NewEvent {
                    at: now,
                    kind: SLIP_ADD,
                    batch_id: None,
                    unit_id: None,
                    actor: &who2.actor(),
                    place_id: Some(place_id),
                    reason: None,
                    data: Some(&data),
                    obs_key: None,
                },
            )?;
            Ok(Kept::New(saved.slip_id))
        })
        .await?;
    let id = match kept {
        Kept::Already(id, by) => return again(st, who, id, &by).await,
        Kept::New(id) => id,
    };
    // 첫 넣기: 6초까지 기다리고, 넘어도 보내기는 뒤에서 계속돼요(약속 0-3).
    let st2 = st.clone();
    let sending = tokio::spawn(async move { send::send_one(&st2, id).await });
    let _ = tokio::time::timeout(Duration::from_millis(SLIP_WAIT_MS), sending).await;
    answer(st, who, id).await
}

fn role_text(role: Role) -> &'static str {
    match role {
        Role::Office => "office",
        Role::Admin => "admin",
        Role::Staff | Role::System => "staff",
    }
}

/// 이미 저장된 `req`(약속 0-4): 같은 사람이면 지금 보기, 다른 사람이면 409 `bad_state`.
async fn again(st: &St, who: &Who, id: i64, by: &str) -> Result<Value, ApiError> {
    if by != who.name {
        return Err(ApiError::of(Code::BadState));
    }
    answer(st, who, id).await
}

/// 접수 답. 직원은 상세와 같이 7일(오늘 포함) 지난 자기 접수를 가린 값으로 받아요(같은 `req`로 다시
/// 보내 손님 값을 계속 열지 못하게, 새 눈 보안 점검 1). 개통실 · 관리자는 그대로예요.
async fn answer(st: &St, who: &Who, id: i64) -> Result<Value, ApiError> {
    let now = st.clock.now_ms();
    let key = st.slip.view_key(st).await;
    let office = who.office();
    let since = api::open_since(now);
    let v = st
        .db
        .read(move |c| {
            let key = if office || store::kst_date_of(c, id)? >= since {
                key
            } else {
                None
            };
            Ok(store::view(c, id, now, false, key.as_ref())?)
        })
        .await?;
    Ok(json!({ "slip": v }))
}

/// 역할·매장·판매자(약속 2-1): (위치 번호, 위치 이름, 판매자).
async fn decide(st: &St, who: &Who, b: &SlipBody) -> Result<(i64, String, String), ApiError> {
    if !who.office() {
        if b.as_who.is_some() {
            return Err(bad("as"));
        }
        if b.dup_ok {
            return Err(bad("dup_ok"));
        }
        let w = work::sure(st, &who.name).await;
        let view = st.db.read(move |c| Ok(work::view(c, &w)?)).await?;
        return match (view.working, view.place_id, view.place_name) {
            (Some(true), Some(id), Some(name)) => Ok((id, name, who.name.clone())),
            (Some(true), _, _) => Err(place_error(PlaceErr::Unmapped {
                store: view.store.unwrap_or_default(),
            })),
            (Some(false), _, _) => Err(ApiError::of(Code::NotWorking)),
            (None, _, _) => Err(ApiError::of(Code::AttendanceDown)),
        };
    }
    let a = b.as_who.clone().ok_or_else(|| bad("as.place_id"))?;
    st.db
        .read(move |c| {
            let name = store::active_place(c, a.place_id)?.ok_or_else(|| bad("as.place_id"))?;
            let seller = a.seller.trim().to_string();
            if !store::sellers(c)?.iter().any(|(n, _)| *n == seller) {
                return Err(bad("as.seller"));
            }
            Ok((a.place_id, name, seller))
        })
        .await
}
