//! PC [입고하기](붙여넣기 입고 설계 3-3~3-7): 붙여 넣은 줄 · 찍개 · 바코드 사진 · 직접 친 번호로 바로 입고해요. 매장 직원도
//! 써서, 여기 답에는 값(입고가 · 출고가 · 결제)이 하나도 없어요. 읽기 주소 넷은 아무것도 적지 않아요: 저장은 사람이
//! [입고 완료]나 [확인 대기 n대에 넣기](개통실 · 관리자)를 누를 때만 해요.

use super::batches::active_places;
use super::cost::put_cost;
use super::edit::fill_unit;
use super::gate::{pass, AnyRead, OfficeWrite, SalesGet, SalesWrite};
use super::input;
use super::models::search_words;
use super::naming::{
    disputes, find_or_create_model, found_again, ieyo, keeps, name_by_text, remember_filled,
    remember_picked, said_so,
};
use super::session::PcSession;
use super::view::confirm_blockers;
use crate::db::settings::SettingsCache;
use crate::error::{ApiError, Code};
use crate::events::{Actor, Role};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::intake::body::{self, BatchIn, UnitIn, RECEIVE_METHODS};
use crate::intake::judge::{self, Judged, Verdict};
use crate::intake::names::{self, Ask, Finder, Found};
use crate::intake::place::{decide_place, place_error, read_att, PlaceIn};
use crate::intake::register::{self, NewBatch, Outcome, Registrant};
use crate::intake::usual::{last_now, Usual};
use crate::limits::{
    INTAKE_BARCODES_MAX, INTAKE_BODY_MAX, INTAKE_MODELS_MAX, INTAKE_PHOTOS_MAX, NAME_MAX, UNITS_MAX,
};
use crate::models::{self, Keys, ModelHit};
use crate::numbers::{find_live, last_out_unit, LiveUnit};
use crate::work::{self, Source};
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use goodphone_core::{
    analyze, classify, label_gtins, number_of, same_model_gtins, Brand, Kind, Read,
};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// 폰이 들어온 길: 붙여넣기 · 찍개 · 바코드 사진 · 직접 침.
const VIAS: [&str; 4] = ["paste", "scan", "photo", "typed"];
/// [새 모델 만들기]의 칸.
const NEW_MODEL: [&str; 5] = ["model_name", "colour", "pet_name", "capacity", "kind"];

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 1~500줄의 목록.
fn rows_of<'a>(v: &'a Value, field: &str) -> Result<&'a [Value], ApiError> {
    match v.get(field) {
        Some(Value::Array(rows)) if (1..=UNITS_MAX).contains(&rows.len()) => Ok(rows),
        _ => Err(bad(field)),
    }
}

/// 아는 칸만 옮겨요. 빈 글은 없는 것으로 봐요(화면의 빈 칸이 그대로 와요).
fn known(from: &Map<String, Value>, cells: &[&str]) -> Map<String, Value> {
    let blank = |v: &Value| v.as_str().is_some_and(|s| s.trim().is_empty());
    let kept = cells.iter().filter_map(|cell| {
        let v = from.get(*cell).filter(|v| !blank(v))?;
        Some((cell.to_string(), v.clone()))
    });
    kept.collect()
}

// ───────── 고를 것들 ─────────

/// `GET /pc/api/intake/lists`: 거래처 · 통신사 · 받은 방법 · 매장과 붙인 글에서 모델 칸을 알아볼 이름들. 직원은 오늘 일하는
/// 매장(`work`), 개통실 · 관리자는 먼저 골라 둘 매장(`default_place_id`)이 같이 와요.
pub async fn lists(g: SalesGet, State(st): State<St>) -> ApiResult {
    let role = g.s.role;
    let seen = match role {
        Role::Staff => Some(work::sure(&st, &g.s.name).await),
        Role::Office => Some(work::current(&st, &g.s.name).await),
        _ => None,
    };
    let carriers = st.settings.carriers();
    let known = carriers.clone();
    let mut v = st
        .db
        .read(move |c| {
            let view = seen.map(|w| work::view(c, &w)).transpose()?;
            let (at_work, place_id) = match (role, &view) {
                (Role::Staff, Some(view)) => (view.to_json(), None),
                (_, Some(view)) => (Value::Null, work::default_place_id(c, role, view)?),
                (_, None) => (Value::Null, work::head_office(c)?.map(|(id, _)| id)),
            };
            Ok(json!({
                "suppliers": suppliers(c, &known)?,
                "places": active_places(c)?,
                "work": at_work,
                "default_place_id": place_id,
                "names": model_names(c)?,
            }))
        })
        .await?;
    v["role"] = json!(role.as_str());
    v["carriers"] = json!(carriers);
    v["receive_methods"] = json!(RECEIVE_METHODS);
    Ok(Out(v))
}

/// 쓰는 거래처. 기본 통신사가 지금 목록에 없는 글이면 비워요(그대로 보내면 등록이 거절돼요). 비었으면 평소 통신사를 채워 주고
/// 그렇다고 말해요(`default_auto`: 화면은 사람이 정한 기본을 더 믿어요).
fn suppliers(conn: &Connection, carriers: &[String]) -> rusqlite::Result<Vec<Value>> {
    let mut usual = Usual::new(carriers.to_vec());
    let mut stmt = conn.prepare(
        "SELECT supplier_id, name, default_carrier FROM suppliers
         WHERE deleted = 0 AND active = 1 ORDER BY name",
    )?;
    let rows = stmt.query_map([], |r| {
        let carrier: Option<String> = r.get(2)?;
        let carrier = carrier.filter(|c| carriers.contains(c));
        let often = usual.often_of_supplier(conn, r.get(0)?)?;
        let usual = often.as_ref().map(|o| &o.carrier);
        let mut row = json!({
            "supplier_id": r.get::<_, i64>(0)?,
            "name": r.get::<_, String>(1)?,
            "default_carrier": carrier.as_ref().or(usual),
            "usual_carrier": usual,
        });
        if let Some(often) = &often {
            row["usual_how"] = json!(often.how);
            if carrier.is_none() {
                row["default_auto"] = json!(true);
            }
        }
        Ok(row)
    })?;
    rows.collect()
}

/// 살아 있는 모델명과 펫네임.
fn model_names(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT model_name AS name FROM model_names WHERE deleted = 0
         UNION SELECT pet_name FROM model_names WHERE deleted = 0 AND pet_name IS NOT NULL
         ORDER BY name",
    )?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    rows.collect()
}

// ───────── 붙인 줄 물어보기 ─────────

/// `POST /pc/api/intake/read`: 줄마다 판정(지금 앱의 미리 검사와 같은 글)과 찾은 모델. 줄에 거래처(`supplier_id`)가 있으면 그
/// 거래처가 늘 넣던 이름으로 찾아요. `find`(찾는 글)가 있으면 첫 줄에 고를 모델들(`models`)도 줘요: 붙인 글은 주소에 적지 않아요.
pub async fn read(g: Result<AnyRead, ApiError>, State(st): State<St>, body: Body) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, INTAKE_BODY_MAX).await?;
    // `last`: 이 사람이 지난번에 넣은 묶음. 화면은 넣은 순간만 알아서, 그 묶음의 지금을 같이 줘요
    let last = v["last"].as_str().unwrap_or_default().to_string();
    let carriers = st.settings.carriers();
    let last = st.db.read(move |c| Ok(last_now(c, &last, &carriers)?));
    let last = last.await?;
    let units = rows_of(&v, "rows")?
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let supplier = format!("rows[{i}].supplier_id");
            let supplier = body::supplier_id(row.get("supplier_id"), &supplier)?;
            Ok((unit_of(&format!("rows[{i}]"), row)?, supplier))
        })
        .collect::<Result<Vec<(UnitIn, Option<i64>)>, ApiError>>()?;
    let find = match v.get("find").filter(|v| !v.is_null()) {
        Some(q) => Some(q.as_str().ok_or_else(|| bad("find"))?.to_string()),
        None => None,
    };
    let (test, now) = (g.s.test, st.clock.now_ms());
    let mut usual = Usual::new(st.settings.carriers());
    let office = g.s.role != Role::Staff;
    let mut v = st
        .db
        .read(move |c| {
            let mut finder = Finder::new(now);
            let lines = units.iter();
            let lines = lines.map(|(u, supplier)| told(c, &mut finder, u, *supplier, test, office));
            let mut rows = lines.collect::<rusqlite::Result<Vec<Value>>>()?;
            for row in &mut rows {
                tell_usual(c, &mut usual, &mut row["model"])?;
                for hit in row["candidates"].as_array_mut().into_iter().flatten() {
                    tell_usual(c, &mut usual, hit)?;
                }
            }
            let mut v = json!({ "rows": rows });
            if let (Some(q), Some((u, supplier))) = (find, units.first()) {
                let ask = ask_of(u, *supplier);
                let found = finder.resolve(c, &ask)?;
                let hits = search(c, &q, now)?;
                let mut models = choices(c, &mut finder, &ask, &found, &hits, office)?;
                for model in models.as_array_mut().into_iter().flatten() {
                    tell_usual(c, &mut usual, model)?;
                }
                v["models"] = models;
            }
            Ok(v)
        })
        .await?;
    v["last"] = json!(last);
    Ok(Out(v))
}

/// 화면이 보낸 한 줄에서 등록이 아는 칸.
fn cells_of(place: &str, row: &Value) -> Result<Value, ApiError> {
    let Value::Object(row) = row else {
        return Err(bad(place));
    };
    let mut unit = known(
        row,
        &[
            "brand",
            "number",
            "raw",
            "format",
            "gtin",
            "gtin_doubt",
            "code",
            "code_one_colour",
            "carrier",
            "defect",
            "note",
        ],
    );
    // 바코드 종류는 원문을 다시 읽을 때만 써요
    if !unit.contains_key("raw") && unit.get("format").is_some_and(Value::is_string) {
        unit.remove("format");
    }
    Ok(Value::Object(unit))
}

fn name_of(place: &str, row: &Value) -> Result<Option<String>, ApiError> {
    body::name_text(row.get("name"), &format!("{place}.name"))
}

fn unit_of(place: &str, row: &Value) -> Result<UnitIn, ApiError> {
    let mut u = body::parse_unit(place, &cells_of(place, row)?)?;
    u.name_text = name_of(place, row)?;
    Ok(u)
}

fn ask_of(u: &UnitIn, supplier: Option<i64>) -> Ask<'_> {
    Ask {
        brand: &u.brand,
        keys: u.keys(),
        name: u.name_text.as_deref(),
        supplier,
        carrier: u.carrier.as_deref(),
    }
}

/// 그 줄에 고를 모델들. 가르칠 수 있는 사람(`office`)에게는 고르면 다음에 저절로 붙는지(`keeps`)도 말해요. 번호와 갈래가 다른 글은
/// 기억하지 않아요.
fn choices(
    conn: &Connection,
    finder: &mut Finder,
    ask: &Ask,
    found: &Found,
    hits: &[ModelHit],
    office: bool,
) -> rusqlite::Result<Value> {
    let ask = &Ask {
        keys: found.sure(&ask.keys),
        ..*ask
    };
    let one = |m: &ModelHit| {
        let mut v = model_json(m);
        if office {
            v["keeps"] = match found.kind_warn || found.code_warn.is_some() {
                true => Value::Null,
                false => json!(keeps(conn, finder, ask, m)?),
            };
        }
        Ok(v)
    };
    let all = hits.iter().map(one);
    Ok(Value::Array(all.collect::<rusqlite::Result<_>>()?))
}

/// 그 번호로 이미 확인 대기에 있는 폰.
struct Waiting {
    unit: LiveUnit,
    /// [확인] 전에 벌써 나간 폰이면 나감 종류. 번호는 비었어도 [확인]이 그 폰의 모델 · 통신사를 보고, 새로 넣으면 같은 폰이 둘이 돼요.
    out: Option<String>,
    /// 그 묶음의 거래처.
    supplier: Option<i64>,
    /// 벌써 적힌 통신사(`모름`이면 없어요).
    carrier: Option<String>,
    /// 벌써 적힌 입고가(원).
    cost: Option<i64>,
    /// 비어 있는 것: `model` · `carrier` · `cost`.
    left: Vec<&'static str>,
}

fn waiting(conn: &Connection, u: &UnitIn) -> rusqlite::Result<Option<Waiting>> {
    let id = match find_live(conn, &u.brand, &u.number)? {
        Some(live) => Some(live.unit_id),
        None => last_out_unit(conn, &u.brand, &u.number)?,
    };
    conn.query_row(
        "SELECT b.supplier_id, u.model_id IS NULL, u.carrier = 'unknown', u.cost IS NULL,
                NULLIF(u.carrier, 'unknown'), u.unit_id, u.batch_id, u.place_id, p.name, b.in_date,
                u.model_id, CASE WHEN u.state = 'out' THEN COALESCE(u.out_kind, 'sale') END,
                u.cost
         FROM units u JOIN batches b ON b.batch_id = u.batch_id
         JOIN places p ON p.place_id = u.place_id
         WHERE u.unit_id = ?1
           AND (u.state = 'pending' OR (u.state = 'out' AND u.confirmed_at IS NULL))",
        [id],
        |r| {
            let empty: [bool; 3] = [r.get(1)?, r.get(2)?, r.get(3)?];
            let cells = ["model", "carrier", "cost"].into_iter().zip(empty);
            Ok(Waiting {
                unit: LiveUnit {
                    unit_id: r.get(5)?,
                    batch_id: r.get(6)?,
                    state: "pending".to_string(),
                    place_id: r.get(7)?,
                    place_name: r.get(8)?,
                    in_date: r.get(9)?,
                    model_id: r.get(10)?,
                    to_place_name: None,
                },
                out: r.get(11)?,
                supplier: r.get(0)?,
                carrier: r.get(4)?,
                cost: r.get(12)?,
                left: cells.filter_map(|(cell, empty)| empty.then_some(cell)).collect(),
            })
        },
    )
    .optional()
}

/// 글이 확인 대기에 있는 그 폰과 다른 말을 하면 그 까닭과 할 일: 시트의 줄이 밀렸으면 모델도 입고가도 옆 폰의 것이에요. 거래처마다 이름만 다른 같은
/// 폰과, 사람이 그 모델이라고 한 글은 아니에요.
fn mismatch(
    conn: &Connection,
    finder: &mut Finder,
    u: &UnitIn,
    there: &Waiting,
    found: Option<&ModelHit>,
) -> rusqlite::Result<Option<String>> {
    let unit = there.unit.unit_id;
    let what = match (there.unit.model_id, found) {
        (Some(id), Some(m)) if m.model_id == id => None,
        (Some(id), _) => {
            let has = models::by_id(conn, id)?;
            let other = match &u.name_text {
                Some(text) => {
                    finder.differs(conn, &u.brand, text, id)?
                        && !said_so(conn, finder, unit, text, id)?
                }
                None => found
                    .zip(has.as_ref())
                    .is_some_and(|(m, has)| !names::same_but_name(m, has)),
            };
            has.filter(|_| other).map(|m| {
                let ieyo = ieyo(&m.colour);
                let what = format!("그 폰에 붙은 모델은 {} {}{ieyo}", m.model_name, m.colour);
                (what, "이름 바꾸기")
            })
        }
        (None, Some(m)) if disputes(conn, finder, unit, m)? => Some((
            "그 폰의 상자 바코드는 다른 모델이에요".to_string(),
            "이름 붙이기",
        )),
        _ => None,
    };
    Ok(what.map(|(what, go)| {
        format!(
            "{what}. 글과 달라서 여기서는 안 넣어요. 상자를 보고, 글이 맞으면 [묶음 보기]에서 [{go}]를 눌러 주세요"
        )
    }))
}

/// 답의 한 줄(설계 3-4). 번호가 규칙에 안 맞으면 모델 칸은 모두 비워요. 이미 확인 대기에 있는 폰이면 그 묶음의 거래처로 찾고, 무엇이
/// 비었는지도 말해요: 채울 수 있는 개통실 · 관리자(`office`)에게만이에요.
fn told(
    conn: &Connection,
    finder: &mut Finder,
    u: &UnitIn,
    supplier: Option<i64>,
    test: bool,
    office: bool,
) -> rusqlite::Result<Value> {
    let there = match office && !test {
        true => waiting(conn, u)?,
        false => None,
    };
    let supplier = there.as_ref().and_then(|w| w.supplier).or(supplier);
    let mut found = Found::default();
    let mut judged = judge::judge_with(conn, u, test, true, || {
        found = finder.resolve(conn, &ask_of(u, supplier))?;
        Ok(found.model.clone())
    })?;
    let sold = there.as_ref().filter(|_| judged.verdict == Verdict::OutBefore);
    if let Some((unit, kind)) = sold.and_then(|there| Some((&there.unit, there.out.as_ref()?))) {
        let (said, kind) = (judge::blocked_message(unit), judge::out_kind_text(kind));
        judged = Judged {
            verdict: Verdict::Blocked,
            message: Some(format!("{said}. 확인 전에 {kind}한 폰이에요")),
            have: Some(unit.clone()),
            model: judged.model,
            gtin_doubt: judged.gtin_doubt,
        };
    }
    // 모델을 비워 두는 까닭이에요. 기종이 다른 것은 사람이 모델을 고르면 없어지거나 달라져서 `message`와 따로 줘요
    let ask = &ask_of(u, supplier);
    let empty = found.model.is_none();
    if found.kind_warn {
        judged.also(kind_text(&u.brand));
    }
    let code_warn = code_text(&found, ask).filter(|_| empty && judged.open());
    let why = why_unsure(&found, ask).filter(|_| empty);
    let warn = match &there {
        Some(there) if why.is_none() => mismatch(conn, finder, u, there, found.model.as_ref())?,
        _ => why,
    };
    let name = u
        .name_text
        .as_deref()
        .filter(|_| judged.verdict != Verdict::Invalid);
    // 갈래나 기종이 다른 폰을 같은 글 · 바코드의 다른 폰들과 묶으면 하나를 고를 때 모두 바뀌어요. 옆 상자의 바코드로도 안 묶어요
    let group = match judged.verdict {
        Verdict::Invalid => None,
        _ if found.kind_warn || found.code_warn.is_some() => None,
        _ => names::group_of(&found.sure(&u.keys()), name),
    };
    let hits = &found.candidates;
    let candidates = choices(conn, finder, ask, &found, hits, office && empty)?;
    let mut line = json!({
        "message": null,
        "where": null,
        "group": group,
        "model": found.model.as_ref().map(model_json),
        "how": found.how,
        "by_supplier": found.by_supplier,
        "candidates": candidates,
        "suggest": found.suggest.map(|s| json!({"model_name": s.model_name, "colour": s.colour})),
        "kind_warn": found.kind_warn,
        // 새 모델 만들기 창을 채워 줄 글
        "split": name.map(|name| {
            let s = names::split_name(name);
            json!({"model": s.model, "colour": s.colour, "capacity": s.capacity})
        }),
    });
    // 이름은 거래처가 정했어도 어느 폰인지는 기억한 바코드나 글이 말했어요. 그 기억을 잊을 수 있게 말해요
    if let Some(kind) = found.told_by {
        line["told_by"] = json!(kind);
    }
    if let (Some(line), Value::Object(judged)) = (line.as_object_mut(), judge::line(u, &judged)) {
        line.extend(judged);
    }
    if let Some(why) = code_warn {
        line["code_warn"] = json!(why);
    }
    if let (Some(place), Some(there)) = (line["where"].as_object_mut(), there) {
        place.insert("unit_id".to_string(), json!(there.unit.unit_id));
        place.insert("batch_id".to_string(), json!(there.unit.batch_id));
        place.insert("supplier_id".to_string(), json!(there.supplier));
        place.insert("left".to_string(), json!(there.left));
        place.insert("carrier".to_string(), json!(there.carrier));
        place.insert("cost".to_string(), json!(there.cost));
        place.insert("warn".to_string(), json!(warn));
    }
    Ok(line)
}

/// 번호와 글 · 바코드가 다른 회사 폰이라고 할 때의 말.
fn kind_text(brand: &str) -> &'static str {
    if brand == "apple" {
        "번호는 아이폰인데 같이 온 모델은 갤럭시예요. 모델을 확인해 주세요"
    } else {
        "번호는 갤럭시인데 같이 온 모델은 아이폰이에요. 모델을 확인해 주세요"
    }
}

/// 상자에 적힌 기종과 다른 모델이 같이 왔으면 그 말(회사는 같아요).
fn code_text(found: &Found, ask: &Ask) -> Option<String> {
    if let Some([number, model]) = &found.code_warn {
        return Some(format!(
            "번호 바코드는 SM-{number}인데 같이 온 모델은 달라요(SM-{model}). 모델을 확인해 주세요"
        ));
    }
    let (on, [number, model]) = names::other_galaxy(found.next.as_ref()?, &ask.keys)?;
    Some(format!(
        "{on} SM-{number}인데 같이 온 모델은 달라요(SM-{model}). 모델을 확인해 주세요"
    ))
}

/// 번호와 글 · 바코드가 다른 말을 하면 그 말: 상자에 적힌 기종과 다르거나 회사가 달라요.
pub(super) fn why_unsure(found: &Found, ask: &Ask) -> Option<String> {
    let kind = found.kind_warn.then(|| kind_text(ask.brand).to_string());
    code_text(found, ask).or(kind)
}

pub(super) fn model_json(m: &ModelHit) -> Value {
    json!({
        "model_id": m.model_id,
        "model_name": m.model_name,
        "pet_name": m.pet_name,
        "colour": m.colour,
        "capacity": m.capacity,
    })
}

/// 모델에 평소 통신사(와 알면 얼마나 늘 그랬는지 `usual_how`)를 더해요. 화면은 사람이 고른 모델을 받은 그대로 들고 있어서, 고를
/// 후보에도 있어야 통신사가 따라가요.
fn tell_usual(conn: &Connection, usual: &mut Usual, model: &mut Value) -> rusqlite::Result<()> {
    if let Some(id) = model["model_id"].as_i64() {
        let often = usual.often_of_model(conn, id)?;
        model["usual_carrier"] = json!(often.as_ref().map(|o| &o.carrier));
        if let Some(often) = often {
            model["usual_how"] = json!(often.how);
        }
    }
    Ok(())
}

// ───────── 모델 찾기 ─────────

/// `GET /pc/api/intake/models?q=`: 고를 모델 50개까지, 최근에 들어온 차례.
pub async fn models(
    _g: SalesGet,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let Ok(Query(mut q)) = query else {
        return Err(bad("q"));
    };
    let q = q.remove("q").unwrap_or_default();
    let now = st.clock.now_ms();
    let mut usual = Usual::new(st.settings.carriers());
    let hits = st
        .db
        .read(move |c| {
            let mut hits: Vec<Value> = search(c, &q, now)?.iter().map(model_json).collect();
            for hit in &mut hits {
                tell_usual(c, &mut usual, hit)?;
            }
            Ok(hits)
        })
        .await?;
    Ok(Out(json!({ "models": hits })))
}

/// 낱말이 모두 모델명 · 펫네임 · 용량 · 색 가운데 하나에 든 모델. 붙여 친 말(`17프로`)도 찾게 빈칸과 `-`를 뺀 이름도 봐요.
/// 그래도 없는데 모델을 말하는 글이면 붙인 글처럼 읽어요(이름이 `SM-S942N_256G`뿐인 갤럭시를 `S26 블랙`으로 찾게).
fn search(conn: &Connection, q: &str, now_ms: i64) -> rusqlite::Result<Vec<ModelHit>> {
    let words: Vec<String> = search_words(q).iter().map(|w| format!("%{w}%")).collect();
    let mut sql = String::from(
        "SELECT m.model_id, n.model_name, n.pet_name, m.colour, n.capacity
         FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
         LEFT JOIN (SELECT model_id, MAX(unit_id) AS last FROM units
                    WHERE model_id IS NOT NULL AND test = 0 AND deleted = 0
                      AND state <> 'rejected' GROUP BY model_id) u ON u.model_id = m.model_id
         WHERE m.deleted = 0 AND n.deleted = 0",
    );
    for i in 1..=words.len() {
        sql.push_str(&format!(
            " AND (n.model_name LIKE ?{i} ESCAPE '\\' OR n.pet_name LIKE ?{i} ESCAPE '\\'
                OR n.capacity LIKE ?{i} ESCAPE '\\' OR m.colour LIKE ?{i} ESCAPE '\\'
                OR REPLACE(REPLACE(n.model_name || '/' || COALESCE(n.pet_name, ''), ' ', ''), '-', '')
                   LIKE ?{i} ESCAPE '\\')"
        ));
    }
    sql.push_str(&format!(
        " ORDER BY u.last DESC, n.model_name, m.colour LIMIT {INTAKE_MODELS_MAX}"
    ));
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(&words), |r| {
        Ok(ModelHit {
            model_id: r.get(0)?,
            matched_kind: "model_id",
            model_name: r.get(1)?,
            pet_name: r.get(2)?,
            colour: r.get(3)?,
            capacity: r.get(4)?,
        })
    })?;
    let hits = rows.collect::<rusqlite::Result<Vec<ModelHit>>>()?;
    if !hits.is_empty() || !names::rememberable(q) {
        return Ok(hits);
    }
    let keys = Keys {
        gtin: None,
        gtin_doubt: false,
        label_key: None,
        code: None,
        code_one_colour: false,
    };
    let ask = Ask {
        brand: "",
        keys,
        name: Some(q),
        supplier: None,
        carrier: None,
    };
    let found = Finder::new(now_ms).resolve(conn, &ask)?;
    Ok(found.model.into_iter().chain(found.candidates).collect())
}

// ───────── 바코드 사진 ─────────

/// 바코드 원문의 가장 긴 글자 수(등록이 받는 `raw`와 같아요). 폰 번호 바코드는 20자 안이에요.
const RAW_MAX: usize = 200;

/// `POST /pc/api/intake/photo`: 사진마다 읽힌 바코드를 폰마다 묶어 `read`에 그대로 보낼 줄로 줘요. 폰에 안 쓴 바코드는
/// 몇 개인지, 폰 번호를 못 읽은 사진과 상자가 있는지 알려 줘요(조용히 빠지지 않게).
pub async fn photo(g: Result<AnyRead, ApiError>, body: Body) -> ApiResult {
    let (_g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, INTAKE_BODY_MAX).await?;
    let photos = match v.get("photos") {
        Some(Value::Array(photos)) if photos.len() <= INTAKE_PHOTOS_MAX => photos,
        _ => return Err(bad("photos")),
    };
    let photos = photos
        .iter()
        .enumerate()
        .map(|(i, photo)| barcodes_of(&format!("photos[{i}]"), photo))
        .collect::<Result<Vec<Vec<Read>>, ApiError>>()?;
    Ok(Out(phones_in(&photos)))
}

fn barcodes_of(place: &str, photo: &Value) -> Result<Vec<Read>, ApiError> {
    let list = match photo {
        Value::Array(list) if list.len() <= INTAKE_BARCODES_MAX => list,
        _ => return Err(bad(place)),
    };
    let mut out = Vec::with_capacity(list.len());
    for (j, one) in list.iter().enumerate() {
        let at = |cell: &str| format!("{place}[{j}].{cell}");
        let Value::Object(one) = one else {
            return Err(bad(&format!("{place}[{j}]")));
        };
        let raw = one.get("raw").and_then(Value::as_str);
        let raw = raw.ok_or_else(|| bad(&at("raw")))?;
        let format = one.get("format").unwrap_or(&Value::Null);
        // 없어도 돼요(그러면 상품 바코드가 의심이에요)
        let axis = match one.get("axis") {
            None | Some(Value::Null) => None,
            Some(v) => Some(four(v).ok_or_else(|| bad(&at("axis")))?),
        };
        out.push(Read {
            // 앞뒤 빈칸은 지우지 않아요: 갤럭시 바코드의 끝 검사 글자가 빈칸일 수 있어요
            raw: raw.trim_matches(|c: char| c.is_control()).to_string(),
            format: input::text(format, &at("format"), 40)?,
            bbox: corners(one.get("bbox")).ok_or_else(|| bad(&at("bbox")))?,
            t_ms: None,
            axis,
        });
    }
    Ok(out)
}

/// 숫자 넷.
fn four(v: &Value) -> Option<[f32; 4]> {
    let list = v.as_array().filter(|list| list.len() == 4)?;
    let mut at = [0f32; 4];
    for (at, v) in at.iter_mut().zip(list) {
        *at = v.as_f64().map(|n| n as f32).filter(|n| n.is_finite())?;
    }
    Some(at)
}

/// `[x0, y0, x1, y1]`. 뒤집혀 와도 왼쪽 · 위가 먼저가 되게 바로잡아요(읽는 방향인 `axis`는 온 그대로 써요).
fn corners(v: Option<&Value>) -> Option<[f32; 4]> {
    let [a, b, c, d] = four(v?)?;
    Some([a.min(c), b.min(d), a.max(c), b.max(d)])
}

/// 사진들에서 찾은 폰 한 대.
struct Phone {
    brand: Brand,
    number: String,
    raw: String,
    format: String,
    code: Option<String>,
    /// 이 폰 것이 분명한 상품 바코드와, 다른 상자 것일 수도 있는 것.
    sure: Vec<String>,
    unsure: Vec<String>,
}

/// `boxes`는 사진마다 폰보다 많은 상품 바코드 수(`skipped.boxes`는 그 합)예요: 상자마다 하나라서, 남으면 번호가 가려진 상자가 있을 수 있어요.
/// 바코드는 읽혔는데 폰 번호가 없는 사진은 `null`이고, `skipped.photos`는 그런 사진 수예요.
fn phones_in(photos: &[Vec<Read>]) -> Value {
    let mut phones: Vec<Phone> = Vec::new();
    let mut imeis: HashSet<String> = HashSet::new();
    let mut others: HashSet<String> = HashSet::new();
    let mut boxes: Vec<Option<usize>> = Vec::new();
    for photo in photos {
        let (reads, odd): (Vec<Read>, Vec<Read>) = photo.iter().cloned().partition(|r| {
            r.raw.chars().count() <= RAW_MAX && !r.raw.chars().any(char::is_control)
        });
        others.extend(odd.into_iter().map(|r| r.raw));
        for r in reads.iter().filter(|r| number_of(r).is_none()) {
            match classify(&r.raw) {
                (Kind::Imei, v) => imeis.insert(v),
                (_, v) => others.insert(v),
            };
        }
        let found = phones_of(&reads);
        boxes.push(match found.len() {
            0 => photo.is_empty().then_some(0),
            n => Some(product_places(&reads).saturating_sub(n)),
        });
        for phone in found {
            match phones
                .iter_mut()
                .find(|p| p.brand == phone.brand && p.number == phone.number)
            {
                Some(have) => have.add(phone),
                None => phones.push(phone),
            }
        }
    }
    let rows: Vec<Value> = phones
        .into_iter()
        .map(|p| {
            // 다른 사진에서 또렷하게 읽혔으면 그것을 써요. 또렷한 것끼리 다르면 어느 것인지 몰라요
            let gtin = p.sure.first().or(p.unsure.first());
            if let Some(gtin) = gtin {
                others.remove(gtin);
            }
            json!({
                "brand": if p.brand == Brand::Apple { "apple" } else { "samsung" },
                "number": p.number,
                "raw": p.raw,
                "format": p.format,
                "gtin": gtin,
                "gtin_doubt": gtin.is_some() && p.sure.len() != 1,
                "code": p.code,
                // 그 코드가 한 색뿐인지는 앱의 표에만 있어서 여기서는 몰라요
                "code_one_colour": false,
            })
        })
        .collect();
    let blank = boxes.iter().filter(|n| n.is_none()).count();
    let skipped = json!({"imei": imeis.len(), "other": others.len(), "photos": blank,
        "boxes": boxes.iter().flatten().sum::<usize>()});
    json!({"rows": rows, "skipped": skipped, "boxes": boxes})
}

fn add_new(have: &mut Vec<String>, more: impl IntoIterator<Item = String>) {
    for v in more {
        if !have.contains(&v) {
            have.push(v);
        }
    }
}

impl Phone {
    /// 같은 폰이 다른 사진에도 있어요.
    fn add(&mut self, more: Phone) {
        add_new(&mut self.sure, more.sure);
        add_new(&mut self.unsure, more.unsure);
        if self.code.is_none() && more.code.is_some() {
            (self.code, self.raw, self.format) = (more.code, more.raw, more.format);
        }
    }
}

fn product_code(raw: &str) -> Option<String> {
    match classify(raw) {
        (Kind::Ean13, v) => Some(v),
        _ => None,
    }
}

/// 사진 한 장에서 상품 바코드가 보이는 자리 수. 택배 송장(CODE_128) 13자리도 검사 숫자가 우연히 맞을 수 있어서, 상품 바코드의 꼴로 읽힌 것만
/// 세요. 같은 자리에서 두 번 읽힌 것은 하나이고, 자리를 모르면(크기가 없는 네모) 값이 같은 것을 하나로 봐요.
fn product_places(reads: &[Read]) -> usize {
    let nowhere = |at: &[f32; 4]| at[0] == at[2] && at[1] == at[3];
    // 가운데가 그 네모 안인지. 기울여 찍은 옆 상자의 것은 네모가 겹쳐도 가운데는 밖이에요
    let inside = |a: &[f32; 4], b: &[f32; 4]| {
        let (x, y) = ((a[0] + a[2]) / 2.0, (a[1] + a[3]) / 2.0);
        (b[0]..=b[2]).contains(&x) && (b[1]..=b[3]).contains(&y)
    };
    let mut seen: Vec<(String, [f32; 4])> = Vec::new();
    for r in reads {
        let striped = matches!(r.format.as_str(), "EAN_13" | "UPC_A");
        let Some(gtin) = product_code(&r.raw).filter(|_| striped) else {
            continue;
        };
        let again = seen.iter().any(|(v, at)| {
            if nowhere(at) || nowhere(&r.bbox) {
                *v == gtin
            } else {
                inside(at, &r.bbox) || inside(&r.bbox, at)
            }
        });
        if !again {
            seen.push((gtin, r.bbox));
        }
    }
    seen.len()
}

/// 사진 한 장의 폰들. 상품 바코드는 번호와 같은 라벨에 있는 것(core `label_gtins`, 한 모델뿐이면 `same_model_gtins`도)만 확실해요. 그런
/// 것이 없으면 core가 묶어 준 가까운 것을 의심으로 줘요: 옆 상자 것일 수 있어요(설계 3-6).
fn phones_of(reads: &[Read]) -> Vec<Phone> {
    let mut own = label_gtins(reads);
    own.extend(same_model_gtins(reads));
    let mut out = Vec::new();
    for u in analyze(reads).units {
        let mine: Vec<&Read> = reads
            .iter()
            .filter(|r| number_of(r).is_some_and(|(_, n)| Some(n) == u.rep_no))
            .collect();
        let with_code = |r: &&&Read| {
            let code = u.code.as_deref();
            code.is_some_and(|code| r.raw.to_uppercase().starts_with(code))
        };
        let (Some(read), Some(number)) = (mine.iter().find(with_code).or(mine.first()), u.rep_no)
        else {
            continue;
        };
        let near = u.raws.iter().filter_map(|raw| product_code(raw));
        let (mut sure, mut unsure) = (Vec::new(), Vec::new());
        match own.get(&number) {
            Some(gtin) => sure.push(gtin.clone()),
            None => add_new(&mut unsure, near),
        }
        out.push(Phone {
            brand: u.brand,
            number,
            raw: read.raw.clone(),
            format: read.format.clone(),
            code: u.code,
            sure,
            unsure,
        });
    }
    out
}

// ───────── [입고 완료] ─────────

/// 화면이 보낸 묶음.
struct Order {
    batch: BatchIn,
    /// 정리한 본문(영수증의 내용 해시를 만들어요).
    raw: Value,
    /// 폰마다 등록의 칸 말고 더 온 것(`batch.units`와 같은 차례).
    lines: Vec<Line>,
    /// [다음부터도]라고 한 줄들(`read`가 준 `group` 글).
    rebind: HashSet<String>,
}

struct Line {
    model_id: Option<i64>,
    new_model: Option<Map<String, Value>>,
    /// 개통실 · 관리자가 고른 줄인지(그 폰의 바코드와 글을 고른 모델에 붙여요).
    picked: bool,
    /// 저절로 찾은 모델이 아니라 사람이 고른 모델인지.
    by_hand: bool,
    cost: Option<i64>,
}

/// 누가 어느 매장에 넣나.
struct Owner {
    reg: Registrant,
    place_id: i64,
    flags: Vec<String>,
    test: bool,
}

/// `POST /pc/api/intake`(설계 3-7): 화면의 목록을 확인 대기 묶음 하나로 넣어요. 번호 · 통신사 · 거래처 · 막힌 번호의 규칙과
/// 넣기는 앱 등록의 것(`body` · `register::insert`) 그대로예요. 같은 `batch_id`면 처음 답이에요.
pub async fn post(g: Result<SalesWrite, ApiError>, State(st): State<St>, body: Body) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, INTAKE_BODY_MAX).await?;
    let s = g.s;
    // 답을 못 받아 다시 보낸 묶음이면 본문의 나머지는 보지 않아요
    let batch_id = body::uuid(v.get("batch_id"), "batch_id")?;
    let who = s.clone();
    let first = st
        .db
        .read(move |c| match register::existing_reply(c, &batch_id)? {
            Some(reply) => Ok(Some(with_confirm(c, reply, &who)?)),
            None => Ok(None),
        })
        .await?;
    if let Some(v) = first {
        return Ok(Out(v));
    }
    let now = st.clock.now_ms();
    let order = order_of(&v, s.role != Role::Staff, now)?;
    let owner = owner_of(&st, &s, &order.batch).await?;
    register::finish(&st, move |tx, settings| {
        put_in(tx, settings, &order, owner, &s, now)
    })
    .await
}

fn order_of(v: &Value, office: bool, now: i64) -> Result<Order, ApiError> {
    let rows = rows_of(v, "units")?;
    let at = |i: usize| format!("units[{i}]");
    let units = rows.iter().enumerate().map(|(i, r)| cells_of(&at(i), r));
    let units = units.collect::<Result<Vec<Value>, ApiError>>()?;
    let mut raw = known(
        input::obj(v)?,
        &[
            "batch_id",
            "supplier_id",
            "supplier_name",
            "receive_method",
            "tracking_no",
            "note",
            "place_id",
            "place_reason",
        ],
    );
    // 대수는 서버가 세고, 시각은 서버 시각이에요
    raw.insert("declared_count".to_string(), json!(rows.len()));
    raw.insert("registered_at".to_string(), json!(now));
    raw.insert("clock_offset_ms".to_string(), json!(0));
    raw.insert("units".to_string(), Value::Array(units));
    let raw = Value::Object(raw);
    let mut batch = body::parse_batch(&raw)?;
    let rebind = if office {
        rebind_of(v)?
    } else {
        HashSet::new()
    };
    let phones = batch.units.iter_mut().zip(rows).enumerate();
    let lines = phones
        .map(|(i, (u, row))| line_of(&at(i), row, u, office))
        .collect::<Result<Vec<Line>, ApiError>>()?;
    Ok(Order {
        batch,
        raw,
        lines,
        rebind,
    })
}

/// [다음부터도]라고 한 줄들.
fn rebind_of(v: &Value) -> Result<HashSet<String>, ApiError> {
    let Some(v) = v.get("rebind").filter(|v| !v.is_null()) else {
        return Ok(HashSet::new());
    };
    let list = v.as_array().ok_or_else(|| bad("rebind"))?;
    let groups = list.iter().map(|one| one.as_str().map(str::to_string));
    groups.collect::<Option<_>>().ok_or_else(|| bad("rebind"))
}

/// 폰 한 줄의 나머지 칸. 직원이 보낸 입고가와 '골랐어요' 표시는 읽지 않아요.
fn line_of(place: &str, row: &Value, u: &mut UnitIn, office: bool) -> Result<Line, ApiError> {
    let at = |cell: &str| format!("{place}.{cell}");
    let given = |cell: &str| row.get(cell).filter(|v| !v.is_null());
    let via = given("via").and_then(Value::as_str);
    let via = via.filter(|via| VIAS.contains(via));
    let via = via.ok_or_else(|| bad(&at("via")))?;
    if via == "photo" && u.raw.is_some() {
        u.read = "photo".to_string();
    }
    u.via = Some(via.to_string());
    u.name_text = name_of(place, row)?;
    u.carrier_guess = body::flag(given("carrier_guess"), &at("carrier_guess"))?;
    let model_id = match given("model_id") {
        Some(v) => {
            let id = v.as_i64().filter(|id| *id >= 1);
            Some(id.ok_or_else(|| bad(&at("model_id")))?)
        }
        None => None,
    };
    let new_model = match given("new_model") {
        Some(Value::Object(m)) if office && model_id.is_none() => Some(known(m, &NEW_MODEL)),
        Some(_) => return Err(bad(&at("new_model"))),
        None => None,
    };
    let picked = body::flag(given("picked").filter(|_| office), &at("picked"))?;
    let by_hand = picked || body::flag(given("by_hand"), &at("by_hand"))?;
    let cost = given("cost").filter(|_| office);
    let cost = cost.map(|v| input::money(v, &at("cost"))).transpose()?;
    Ok(Line {
        model_id,
        new_model,
        picked,
        by_hand,
        cost,
    })
}

/// 넣는 사람과 매장: 개통실 · 관리자는 고른 매장, 직원은 오늘 일하는 매장(다른 매장이면 사유가 꼭 있어야 해요).
async fn owner_of(st: &St, s: &PcSession, b: &BatchIn) -> Result<Owner, ApiError> {
    let mut reg = Registrant {
        name: s.name.clone(),
        gen: s.gen.clone().unwrap_or_default(),
        role: Role::Office,
        display: s.display.clone(),
        label: s.display.clone(),
        device_id: Some(s.device_id),
    };
    let of_test = |test: bool| test.then(|| "test".to_string());
    if s.role != Role::Staff {
        return Ok(Owner {
            reg,
            place_id: b.place_id.ok_or_else(|| bad("place_id"))?,
            flags: of_test(s.test).into_iter().collect(),
            test: s.test,
        });
    }
    let w = work::sure(st, &s.name).await;
    let live = w.source == Source::Live;
    // 출퇴근이 안 될 때 '출근 전'으로 남은 값은 믿지 않아요(그 뒤에 출근을 찍었을 수 있어요)
    let seen = w.seen.filter(|seen| seen.working || live);
    let (att, _) = read_att(st, seen.as_ref(), None).await?;
    let placed = decide_place(&PlaceIn {
        role: Role::Staff,
        late: false,
        body_place: b.place_id,
        seen_place: None,
        att,
    })
    .map_err(place_error)?;
    if placed.flags.contains(&"place_changed") && b.place_reason.is_none() {
        return Err(bad("place_reason"));
    }
    let test = seen.as_ref().map_or(s.test, |seen| seen.test);
    let (name, home) = (s.name.clone(), s.home_store.clone());
    (reg.display, reg.label) = st
        .db
        .read(move |c| Ok(work::display(c, home.as_deref(), &name, seen.as_ref())?))
        .await?;
    reg.role = Role::Staff;
    let flags = placed.flags.iter().map(|f| f.to_string());
    Ok(Owner {
        reg,
        place_id: placed.place_id,
        flags: flags.chain(of_test(test)).collect(),
        test,
    })
}

/// 그 줄에서 저절로 찾은 모델과, 가르칠 바코드 · 글의 이름(`rebind`에 오는 것). 기종이 달라서 비운 모델도 그 바코드가 말하는 모델이에요: 다른 것을
/// 골랐다고 그 바코드가 고른 모델의 것은 아니에요.
fn taught(u: &UnitIn, found: &Found) -> (Option<i64>, Option<String>) {
    let blanked = found.candidates.last(); // 비운 모델은 맨 뒤예요
    let blanked = blanked.filter(|_| found.code_warn.is_some());
    let auto = found.model.as_ref().or(blanked).map(|m| m.model_id);
    (auto, names::group_of(&found.sure(&u.keys()), u.name_text.as_deref()))
}

/// 쓰기 한 번에서: 모델 정하기 → 등록 → 새 모델 · 입고가 · 기억하기. 막힌 번호가 있거나 뒤의 것이 틀리면 앞의 것도 남지
/// 않아요.
fn put_in(
    tx: &Transaction,
    settings: &SettingsCache,
    order: &Order,
    owner: Owner,
    s: &PcSession,
    now: i64,
) -> Result<Outcome, ApiError> {
    let b = &order.batch;
    let at = |i: usize, cell: &str| bad(&format!("units[{i}].{cell}"));
    let mut finder = Finder::new(now);
    // 폰마다: 저절로 찾은 것과 가르칠 바코드 · 글의 이름, 넣을 모델과 상품 바코드가 의심스러운지
    let mut autos = Vec::with_capacity(order.lines.len());
    let mut models_in = Vec::with_capacity(order.lines.len());
    for (i, (u, line)) in b.units.iter().zip(&order.lines).enumerate() {
        let found = finder.resolve(tx, &ask_of(u, b.supplier_id))?;
        let gtin_doubt = found.sure(&u.keys()).gtin_doubt;
        autos.push(taught(u, &found));
        let model = match (line.model_id, &line.new_model) {
            (Some(id), _) => {
                let mut hit = models::by_id(tx, id)?.ok_or_else(|| at(i, "model_id"))?;
                if line.by_hand {
                    hit.matched_kind = names::BY_HAND;
                } else if let Some(auto) = found.model.filter(|auto| auto.model_id == id) {
                    hit.matched_kind = auto.matched_kind;
                }
                Some(hit)
            }
            (None, Some(_)) => None,
            (None, None) => found.model,
        };
        models_in.push((model, gtin_doubt));
    }
    let new = NewBatch {
        b,
        raw_body: &order.raw,
        reg: owner.reg,
        t: now,
        received_at: now,
        place_id: owner.place_id,
        flags: owner.flags,
        test: owner.test,
        app_version: Some("pc".to_string()),
        trusted: false,
        models: Some(models_in),
    };
    let reply = match register::insert(tx, settings, &new)? {
        Outcome::Stored(reply) => reply,
        Outcome::Existing(reply) => return Ok(Outcome::Existing(with_confirm(tx, reply, s)?)),
        blocked => return Ok(blocked),
    };
    let actor = s.actor();
    let units: Vec<i64> = {
        let mut stmt =
            tx.prepare("SELECT unit_id FROM units WHERE batch_id = ?1 ORDER BY unit_id")?;
        let rows = stmt.query_map([&b.batch_id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut picks = HashMap::new();
    for (i, (unit_id, line)) in units.iter().zip(&order.lines).enumerate() {
        let mut model_id = line.model_id;
        if let Some(new) = &line.new_model {
            let made = find_or_create_model(tx, new, &actor, now);
            let made = made.map_err(|e| match e.status {
                400 => at(i, "new_model").msg(e.message),
                _ => e,
            })?;
            tx.execute(
                "UPDATE units SET model_id = ?2 WHERE unit_id = ?1",
                params![unit_id, made],
            )?;
            model_id = Some(made);
        }
        if let Some(cost) = line.cost {
            put_cost(tx, &actor, *unit_id, cost, now)?;
        }
        if line.picked {
            let (auto, group) = &autos[i];
            let again = group.as_ref().is_some_and(|group| order.rebind.contains(group));
            // 저절로 맞은 모델을 [이번만] 바꾼 폰에서는 배우지 않아요
            if again || auto.is_none_or(|auto| Some(auto) == model_id) {
                picks.insert(*unit_id, again);
            }
        }
    }
    remember_picked(tx, &b.batch_id, &picks, &actor, now)?;
    Ok(Outcome::Stored(with_confirm(tx, reply, s)?))
}

/// 등록 답에 이 사람이 [확인]할 수 있는 묶음인지를 더해요: 직원은 못 하고, 개통실은 자기가 넣은 묶음을 못 해요(모델 · 통신사가
/// 비었는지는 확인 화면이 알려 줘요).
fn with_confirm(conn: &Connection, mut reply: Value, s: &PcSession) -> rusqlite::Result<Value> {
    let id = reply["batch_id"].as_str().unwrap_or_default().to_string();
    let never = ["own_batch", "not_pending"];
    let can = s.role != Role::Staff
        && !confirm_blockers(conn, &id, s)?
            .iter()
            .any(|why| never.contains(why));
    reply["can_confirm"] = json!(can);
    Ok(reply)
}

// ───────── [확인 대기 n대에 넣기] ─────────

/// 이미 확인 대기에 있는 폰 한 대에 넣을 것.
struct Blank {
    unit_id: i64,
    number: String,
    model_id: Option<i64>,
    new_model: Option<Map<String, Value>>,
    carrier: Option<String>,
    cost: Option<i64>,
    /// 붙인 글의 모델 말.
    name: Option<String>,
    /// 사람이 고른 모델인지(저절로 찾은 것이면 아니에요).
    by_hand: bool,
    /// 사람이 모델을 고른 줄이면 물은 그대로(바코드 · 글).
    picked: Option<UnitIn>,
}

/// 한 줄을 어떻게 했나.
enum Put {
    /// 넣은 폰: 묶음, 넣은 칸(모델 · 통신사 · 입고가).
    Filled(String, [bool; 3]),
    /// 채울 것이 없거나 그사이 바뀌었어요. 보낸 것이 벌써 그대로 들어 있으면 참이에요.
    Kept(bool),
    /// 그 폰의 바코드나 번호가 다른 모델이라고 해요.
    Clash,
}

/// `POST /pc/api/intake/fill`(설계 3-11) `{rows:[{unit_id, number, model_id 또는 new_model, carrier, cost, name, picked}], rebind}`: 매장이 먼저
/// 올린 폰에 거래처 글의 모델 · 통신사 · 입고가를 한 번에 넣어요. 비어 있는 칸만 채우고 있는 값은 덮지 않아요. 고른 줄(`picked`)은 물은 바코드 칸과
/// `brand`도 보내고, 새 폰(`post`)처럼 기억해요. → `{filled:[{unit_id, model, carrier, cost}], kept, same, clash, batches}`: 넣은 폰(칸마다
/// 넣었는지), 그대로 둔 폰, 그 가운데 보낸 것이 벌써 그대로 들어 있던 폰과 바코드가 다른 모델이라고 한 폰, 넣은 폰들의 묶음이에요.
pub async fn fill(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, INTAKE_BODY_MAX).await?;
    let rows = rows_of(&v, "rows")?.iter().enumerate();
    let rows = rows.map(|(i, row)| blank_of(&st, &format!("rows[{i}]"), row));
    let rows = rows.collect::<Result<Vec<Blank>, ApiError>>()?;
    let mut seen = HashSet::new();
    if !rows.iter().all(|row| seen.insert(row.unit_id)) {
        return Err(bad("rows"));
    }
    let rebind = rebind_of(&v)?;
    let (actor, now) = (g.s.actor(), st.clock.now_ms());
    let v = st
        .db
        .write(move |tx| fill_in(tx, &rows, &rebind, &actor, now))
        .await?;
    Ok(Out(v))
}

fn blank_of(st: &St, place: &str, sent: &Value) -> Result<Blank, ApiError> {
    let at = |cell: &str| format!("{place}.{cell}");
    let cells = [
        "unit_id", "number", "model_id", "new_model", "carrier", "cost", "name", "picked", "by_hand",
    ];
    let row = known(sent.as_object().ok_or_else(|| bad(place))?, &cells);
    let given = |cell: &str| row.get(cell).filter(|v| !v.is_null());
    let id_of = |cell: &str| {
        let id = given(cell).map(|v| v.as_i64().filter(|id| *id >= 1));
        id.map(|id| id.ok_or_else(|| bad(&at(cell)))).transpose()
    };
    let number = given("number").and_then(Value::as_str);
    let model_id = id_of("model_id")?;
    let new_model = match given("new_model") {
        Some(Value::Object(m)) if model_id.is_none() => Some(known(m, &NEW_MODEL)),
        Some(_) => return Err(bad(&at("new_model"))),
        None => None,
    };
    let carrier = given("carrier").map(|v| input::carrier(st, v, &at("carrier")));
    let cost = given("cost").map(|v| input::money(v, &at("cost")));
    let name = body::name_text(given("name"), &at("name"))?;
    if name.as_ref().is_some_and(|name| name.chars().count() > NAME_MAX) {
        return Err(bad(&at("name")));
    }
    let picked = body::flag(given("picked"), &at("picked"))?;
    Ok(Blank {
        unit_id: id_of("unit_id")?.ok_or_else(|| bad(&at("unit_id")))?,
        number: number.ok_or_else(|| bad(&at("number")))?.to_string(),
        model_id,
        new_model,
        carrier: carrier.transpose()?,
        cost: cost.transpose()?,
        name,
        by_hand: body::flag(given("by_hand"), &at("by_hand"))?,
        picked: picked.then(|| unit_of(place, sent)).transpose()?,
    })
}

/// 보낸 모델을 어떻게 정했나(폰 → 기록의 `name_how`): 사람이 골랐거나(새 모델도), 그 묶음의 거래처로 지금 다시 찾아 같은 모델이 나온 까닭이에요.
/// 새로 넣은 폰(`put_in`)과 같아서, 거래처를 바로잡으면 저절로 정한 이름만 따라가고 사람이 고른 이름은 남아요.
fn hows_of(conn: &Connection, rows: &[Blank], now: i64) -> Result<HashMap<i64, &'static str>, ApiError> {
    let mut finder = Finder::new(now);
    let mut hows = HashMap::new();
    for row in rows {
        if row.by_hand || row.new_model.is_some() {
            hows.insert(row.unit_id, names::BY_HAND);
        } else if row.model_id.is_some() {
            let found = found_again(conn, &mut finder, row.unit_id, row.name.as_deref())?;
            let found = found.filter(|(id, _)| Some(*id) == row.model_id);
            hows.extend(found.map(|(_, how)| (row.unit_id, how)));
        }
    }
    Ok(hows)
}

/// 고른 줄마다 물은 바코드 · 글(옆 상자의 것으로 보이는 상품 바코드는 의심으로)과, 그 가운데 기억할 것(폰 → 다른 모델에 붙은 것도 바꿀지). 새 폰을 넣을
/// 때(`put_in`)와 같은 규칙이고, 넣기 전에 봐요: 넣고 나면 그 폰들이 저를 뒷받침해요.
fn picks_of<'a>(
    conn: &Connection,
    rows: &'a [Blank],
    rebind: &HashSet<String>,
    now: i64,
) -> rusqlite::Result<(HashMap<i64, Ask<'a>>, HashMap<i64, bool>)> {
    let mut finder = Finder::new(now);
    let mut supplier = conn.prepare(
        "SELECT b.supplier_id FROM units u JOIN batches b ON b.batch_id = u.batch_id
         WHERE u.unit_id = ?1",
    )?;
    let (mut asks, mut picks) = (HashMap::new(), HashMap::new());
    for row in rows {
        let Some(u) = &row.picked else {
            continue;
        };
        let supplier = supplier.query_row([row.unit_id], |r| r.get(0)).optional()?;
        let ask = ask_of(u, supplier.flatten());
        let found = finder.resolve(conn, &ask)?;
        let (auto, group) = taught(u, &found);
        let again = group.is_some_and(|group| rebind.contains(&group));
        // 저절로 맞은 모델을 [이번만] 바꾼 폰에서는 배우지 않아요
        if again || auto.is_none_or(|auto| Some(auto) == row.model_id) {
            picks.insert(row.unit_id, again);
        }
        let keys = found.sure(&ask.keys);
        asks.insert(row.unit_id, Ask { keys, ..ask });
    }
    Ok((asks, picks))
}

fn fill_in(
    tx: &Transaction,
    rows: &[Blank],
    rebind: &HashSet<String>,
    actor: &Actor,
    now: i64,
) -> Result<Value, ApiError> {
    for (i, row) in rows.iter().enumerate() {
        if let Some(id) = row.model_id {
            models::by_id(tx, id)?.ok_or_else(|| bad(&format!("rows[{i}].model_id")))?;
        }
    }
    let hows = hows_of(tx, rows, now)?;
    let (asks, mut picks) = picks_of(tx, rows, rebind, now)?;
    let mut finder = Finder::new(now);
    let (mut filled, mut batches) = (Vec::new(), Vec::new());
    let (mut kept, mut same, mut clash) = (Vec::new(), Vec::new(), Vec::new());
    for (i, row) in rows.iter().enumerate() {
        let id = row.unit_id;
        let (ask, how) = (asks.get(&id), hows.get(&id).copied());
        let put = put_blank(tx, &mut finder, row, ask, how, actor, now);
        let put = put.map_err(|e| match e.status {
            400 => bad(&format!("rows[{i}].new_model")).msg(e.message),
            _ => e,
        })?;
        match put {
            Put::Filled(batch_id, [model, carrier, cost]) => {
                filled.push(json!({
                    "unit_id": id, "model": model, "carrier": carrier, "cost": cost,
                }));
                if !model {
                    picks.remove(&id);
                }
                if !batches.contains(&batch_id) {
                    batches.push(batch_id);
                }
                continue;
            }
            Put::Kept(true) => same.push(id),
            Put::Kept(false) => {}
            Put::Clash => clash.push(id),
        }
        picks.remove(&id);
        kept.push(id);
    }
    remember_filled(tx, &batches, &asks, &picks, actor, now)?;
    Ok(json!({
        "filled": filled, "kept": kept, "same": same, "clash": clash, "batches": batches,
    }))
}

/// 지금 그 폰에 있는 것.
struct There {
    batch_id: String,
    number: String,
    open: bool,
    model_id: Option<i64>,
    carrier: String,
    cost: Option<i64>,
    no_text: bool,
}

/// 줄 하나. `ask`는 고른 줄의 바코드 · 글이에요. 새 모델의 칸이 틀리면 400이에요(나머지 칸은 벌써 봤어요).
fn put_blank(
    tx: &Transaction,
    finder: &mut Finder,
    row: &Blank,
    ask: Option<&Ask>,
    how: Option<&str>,
    actor: &Actor,
    now: i64,
) -> Result<Put, ApiError> {
    let there = tx
        .query_row(
            "SELECT batch_id, number,
                    state = 'pending' OR (state = 'out' AND confirmed_at IS NULL),
                    model_id, carrier, cost, name_text IS NULL
             FROM units WHERE unit_id = ?1 AND deleted = 0",
            [row.unit_id],
            |r| {
                Ok(There {
                    batch_id: r.get(0)?,
                    number: r.get(1)?,
                    open: r.get(2)?,
                    model_id: r.get(3)?,
                    carrier: r.get(4)?,
                    cost: r.get(5)?,
                    no_text: r.get(6)?,
                })
            },
        )
        .optional()?;
    let Some(there) = there.filter(|there| there.number == row.number) else {
        return Ok(Put::Kept(false));
    };
    let named = row.model_id.is_some() || row.new_model.is_some();
    let model = there.open && there.model_id.is_none() && named;
    let carrier = row.carrier.as_ref();
    let put_carrier = carrier.filter(|_| there.open && there.carrier == "unknown");
    let put_cost = row.cost.filter(|_| there.open && there.cost.is_none());
    let agrees = says_model(tx, row, there.model_id)?;
    let cells = [model, put_carrier.is_some(), put_cost.is_some()];
    if cells == [false; 3] {
        let said = named || carrier.is_some() || row.cost.is_some();
        let same = agrees
            && carrier.is_none_or(|carrier| *carrier == there.carrier)
            && row.cost.is_none_or(|cost| Some(cost) == there.cost);
        return Ok(Put::Kept(said && same));
    }
    if model && !put_model(tx, finder, row, how, actor, now)? {
        return Ok(Put::Clash);
    }
    fill_unit(tx, row.unit_id, put_carrier.cloned(), put_cost, actor, now)?;
    // 다른 모델이 붙은 폰에 그 글을 적으면 다음에 온 같은 글이 그 모델로 붙어요
    let name = row.name.as_ref();
    if let Some(name) = name.filter(|_| there.no_text && (model || agrees)) {
        tx.execute(
            "UPDATE units SET name_text = ?2, name_key = ?3 WHERE unit_id = ?1",
            params![row.unit_id, name, names::key_of(name)],
        )?;
    }
    // 고른 줄의 상품 바코드도 그 상자의 것이라 비어 있으면 적어요: 반려하면 기억한 것을 그 폰의 것으로 찾아 잊어요
    let asked = ask.filter(|_| model).map(|ask| &ask.keys);
    if let Some((gtin, keys)) = asked.and_then(|keys| Some((keys.gtin?, keys))) {
        tx.execute(
            "UPDATE units SET gtin = ?2, gtin_doubt = ?3 WHERE unit_id = ?1 AND gtin IS NULL",
            params![row.unit_id, gtin, keys.gtin_doubt],
        )?;
    }
    Ok(Put::Filled(there.batch_id, cells))
}

/// 모델을 붙여요. 그 폰의 바코드나 번호가 다른 모델이라고 하면 `false`이고, 만들던 새 모델도 남기지 않아요.
fn put_model(
    tx: &Transaction,
    finder: &mut Finder,
    row: &Blank,
    how: Option<&str>,
    actor: &Actor,
    now: i64,
) -> Result<bool, ApiError> {
    tx.execute_batch("SAVEPOINT new_model")?;
    let made = row.new_model.as_ref();
    let made = made.map(|new| find_or_create_model(tx, new, actor, now));
    let model = made.transpose()?.or(row.model_id);
    let model = model.map(|id| models::by_id(tx, id)).transpose()?.flatten();
    let put = match &model {
        Some(model) => !disputes(tx, finder, row.unit_id, model)?,
        None => false,
    };
    if let Some(model) = model.filter(|_| put) {
        let asked = row.picked.as_ref().map(|u| ask_of(u, None));
        name_by_text(tx, row.unit_id, &model, how.unwrap_or("text"), asked.as_ref(), actor, now)?;
    }
    tx.execute_batch(match put {
        true => "RELEASE new_model",
        false => "ROLLBACK TO new_model; RELEASE new_model",
    })?;
    Ok(put)
}

/// 보낸 모델이 그 폰의 모델과 같은 말인지. 모델을 안 보냈으면 다른 말을 한 것이 아니에요.
fn says_model(conn: &Connection, row: &Blank, model_id: Option<i64>) -> rusqlite::Result<bool> {
    let Some(new) = &row.new_model else {
        return Ok(row.model_id.is_none_or(|id| Some(id) == model_id));
    };
    let has = model_id.map(|id| models::by_id(conn, id)).transpose()?;
    let cell = |cell: &str| new.get(cell).and_then(Value::as_str).map(str::trim);
    Ok(has.flatten().is_some_and(|m| {
        cell("model_name") == Some(m.model_name.as_str()) && cell("colour") == Some(m.colour.as_str())
    }))
}
