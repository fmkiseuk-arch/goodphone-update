//! PC [입고하기](붙여넣기 입고 설계 3-3~3-7): 붙여 넣은 줄 · 찍개 · 바코드 사진 · 직접 친 번호로 바로 입고해요. 매장 직원도
//! 써서, 여기 답에는 값(입고가 · 출고가 · 결제)이 하나도 없어요. 읽기 주소 넷은 아무것도 적지 않아요: 저장은 사람이
//! [입고 완료]를 누를 때만 해요.

use super::batches::active_places;
use super::cost::put_cost;
use super::gate::{pass, AnyRead, SalesGet, SalesWrite};
use super::input;
use super::models::search_words;
use super::naming::{find_or_create_model, remember_picked};
use super::session::PcSession;
use super::view::confirm_blockers;
use crate::db::settings::SettingsCache;
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::intake::body::{self, BatchIn, UnitIn, RECEIVE_METHODS};
use crate::intake::judge::{self, Verdict};
use crate::intake::names::{self, Ask, Finder, Found};
use crate::intake::place::{decide_place, place_error, read_att, PlaceIn};
use crate::intake::register::{self, NewBatch, Outcome, Registrant};
use crate::limits::{
    INTAKE_BARCODES_MAX, INTAKE_BODY_MAX, INTAKE_MODELS_MAX, INTAKE_PHOTOS_MAX, UNITS_MAX,
};
use crate::models::{self, Keys, ModelHit};
use crate::work::{self, Source};
use crate::St;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use goodphone_core::{analyze, classify, number_of, Brand, Kind, Read, UnitGuess};
use rusqlite::{params, params_from_iter, Connection, Transaction};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// 폰이 들어온 길: 붙여넣기 · 찍개 · 바코드 사진 · 직접 침.
const VIAS: [&str; 4] = ["paste", "scan", "photo", "typed"];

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

/// 쓰는 거래처. 기본 통신사가 지금 목록에 없는 글이면 비워요(그대로 보내면 등록이 거절돼요).
fn suppliers(conn: &Connection, carriers: &[String]) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(
        "SELECT supplier_id, name, default_carrier FROM suppliers
         WHERE deleted = 0 AND active = 1 ORDER BY name",
    )?;
    let rows = stmt.query_map([], |r| {
        let carrier: Option<String> = r.get(2)?;
        Ok(json!({
            "supplier_id": r.get::<_, i64>(0)?,
            "name": r.get::<_, String>(1)?,
            "default_carrier": carrier.filter(|c| carriers.contains(c)),
        }))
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

/// `POST /pc/api/intake/read`: 줄마다 판정(지금 앱의 미리 검사와 같은 글)과 찾은 모델.
pub async fn read(g: Result<AnyRead, ApiError>, State(st): State<St>, body: Body) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read_max(body, INTAKE_BODY_MAX).await?;
    let units = rows_of(&v, "rows")?
        .iter()
        .enumerate()
        .map(|(i, row)| unit_of(&format!("rows[{i}]"), row))
        .collect::<Result<Vec<UnitIn>, ApiError>>()?;
    let (test, now) = (g.s.test, st.clock.now_ms());
    let rows = st
        .db
        .read(move |c| {
            let mut finder = Finder::new(now);
            let lines = units.iter().map(|u| told(c, &mut finder, u, test));
            Ok(lines.collect::<rusqlite::Result<Vec<Value>>>()?)
        })
        .await?;
    Ok(Out(json!({ "rows": rows })))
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

fn ask_of(u: &UnitIn) -> Ask<'_> {
    Ask {
        brand: &u.brand,
        keys: u.keys(),
        name: u.name_text.as_deref(),
    }
}

/// 답의 한 줄(설계 3-4). 번호가 규칙에 안 맞으면 모델 칸은 모두 비워요.
fn told(conn: &Connection, finder: &mut Finder, u: &UnitIn, test: bool) -> rusqlite::Result<Value> {
    let mut found = Found::default();
    let mut judged = judge::judge_with(conn, u, test, true, || {
        found = finder.resolve(conn, &ask_of(u))?;
        Ok(found.model.clone())
    })?;
    // 모델을 비워 두는 까닭이에요. 어차피 못 넣는 번호는 못 넣는 까닭만 말해요
    let open = matches!(
        judged.verdict,
        Verdict::New | Verdict::OutBefore | Verdict::RejectedBefore
    );
    if found.kind_warn && open {
        let before = judged.message.map(|m| format!("{m} · "));
        judged.message = Some(before.unwrap_or_default() + kind_text(&u.brand));
    }
    let name = u
        .name_text
        .as_deref()
        .filter(|_| judged.verdict != Verdict::Invalid);
    // 갈래가 다른 폰을 같은 글의 다른 폰들과 묶으면 하나를 고를 때 모두 바뀌어요
    let group = match judged.verdict {
        Verdict::Invalid => None,
        _ if found.kind_warn => None,
        _ => names::group_of(&u.keys(), name),
    };
    let mut line = json!({
        "message": null,
        "where": null,
        "group": group,
        "model": found.model.as_ref().map(model_json),
        "how": found.how,
        "candidates": found.candidates.iter().map(model_json).collect::<Vec<_>>(),
        "suggest": found.suggest.map(|s| json!({"model_name": s.model_name, "colour": s.colour})),
        "kind_warn": found.kind_warn,
        // 새 모델 만들기 창을 채워 줄 글
        "split": name.map(|name| {
            let s = names::split_name(name);
            json!({"model": s.model, "colour": s.colour, "capacity": s.capacity})
        }),
    });
    if let (Some(line), Value::Object(judged)) = (line.as_object_mut(), judge::line(u, &judged)) {
        line.extend(judged);
    }
    Ok(line)
}

/// 번호와 글 · 바코드가 다른 회사 폰이라고 할 때의 말.
pub(super) fn kind_text(brand: &str) -> &'static str {
    if brand == "apple" {
        "번호는 아이폰인데 같이 온 모델은 갤럭시예요. 모델을 확인해 주세요"
    } else {
        "번호는 갤럭시인데 같이 온 모델은 아이폰이에요. 모델을 확인해 주세요"
    }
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
    let hits = st.db.read(move |c| Ok(search(c, &q, now)?)).await?;
    let hits: Vec<Value> = hits.iter().map(model_json).collect();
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
    };
    let found = Finder::new(now_ms).resolve(conn, &ask)?;
    Ok(found.model.into_iter().chain(found.candidates).collect())
}

// ───────── 바코드 사진 ─────────

/// 바코드 원문의 가장 긴 글자 수(등록이 받는 `raw`와 같아요). 폰 번호 바코드는 20자 안이에요.
const RAW_MAX: usize = 200;

/// `POST /pc/api/intake/photo`: 사진마다 읽힌 바코드를 폰마다 묶어 `read`에 그대로 보낼 줄로 줘요. 폰에 안 쓴 바코드는
/// 몇 개인지 알려 줘요(조용히 빠지지 않게).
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
        out.push(Read {
            // 앞뒤 빈칸은 지우지 않아요: 갤럭시 바코드의 끝 검사 글자가 빈칸일 수 있어요
            raw: raw.trim_matches(|c: char| c.is_control()).to_string(),
            format: input::text(format, &at("format"), 40)?,
            bbox: corners(one.get("bbox")).ok_or_else(|| bad(&at("bbox")))?,
            t_ms: None,
            axis: None,
        });
    }
    Ok(out)
}

/// `[x0, y0, x1, y1]`. 뒤집혀 와도 왼쪽 · 위가 먼저가 되게 바로잡아요.
fn corners(v: Option<&Value>) -> Option<[f32; 4]> {
    let list = v?.as_array().filter(|list| list.len() == 4)?;
    let mut at = [0f32; 4];
    for (at, v) in at.iter_mut().zip(list) {
        *at = v.as_f64().map(|n| n as f32).filter(|n| n.is_finite())?;
    }
    let [a, b, c, d] = at;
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

fn phones_in(photos: &[Vec<Read>]) -> Value {
    let mut phones: Vec<Phone> = Vec::new();
    let mut imeis: HashSet<String> = HashSet::new();
    let mut others: HashSet<String> = HashSet::new();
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
        for phone in phones_of(&reads) {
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
    json!({"rows": rows, "skipped": {"imei": imeis.len(), "other": others.len()}})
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

/// 사진 한 장의 폰들(core가 가까운 바코드끼리 묶어요). 폰이 여럿인데 상품 바코드가 폰마다 하나씩이 아니거나 짝의 모양이 이상하면,
/// 어느 상자 것인지 알 수 없어서 그 사진 것은 모두 의심이에요(설계 3-6).
fn phones_of(reads: &[Read]) -> Vec<Phone> {
    let units = analyze(reads).units;
    let gtins: Vec<Vec<String>> = units
        .iter()
        .map(|u| {
            let mut all = Vec::new();
            add_new(&mut all, u.raws.iter().filter_map(|raw| product_code(raw)));
            all
        })
        .collect();
    let mut spots: Vec<(String, [f32; 4])> = Vec::new();
    for r in reads {
        if let Some(gtin) = product_code(&r.raw) {
            if !spots.iter().any(|(g, at)| *g == gtin && meet(at, &r.bbox)) {
                spots.push((gtin, r.bbox));
            }
        }
    }
    let pairs: Vec<Option<Pair>> = units
        .iter()
        .zip(&gtins)
        .map(|(u, gtins)| Pair::of(u, gtins.first()?, reads))
        .collect();
    let mixed = (units.len() > 1
        && (spots.len() != units.len() || gtins.iter().any(|gtins| gtins.is_empty())))
        || !in_place(&units, &pairs);
    let alone = units.len() == 1;
    let mut out = Vec::with_capacity(units.len());
    for ((u, gtins), pair) in units.into_iter().zip(gtins).zip(pairs) {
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
        // 갤럭시 상자에는 880, 아이폰 상자에는 019로 시작하는 바코드가 있어요
        let stranger = if u.brand == Brand::Apple {
            "880"
        } else {
            "019"
        };
        let sure = !mixed
            && (alone || pair.is_some())
            && gtins.len() == 1
            && u.imeis.len() < 3
            && !gtins.iter().any(|gtin| gtin.starts_with(stranger));
        let (sure, unsure) = if sure {
            (gtins, Vec::new())
        } else {
            (Vec::new(), gtins)
        };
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

/// 두 자리가 겹치는지(같은 바코드가 두 번 읽힌 것).
fn meet(a: &[f32; 4], b: &[f32; 4]) -> bool {
    a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
}

/// 붙은 상품 바코드가 모두 제 상자의 자리에 있는지. 개수만으로는 몰라요: 한 상자의 상품 바코드와 옆 상자의 번호를 하나씩 못 읽거나,
/// 상자 하나가 거꾸로 놓이거나, 사진 끝이 잘려 한 칸씩 밀리면 개수는 맞는데 남의 것이 붙어요.
fn in_place(units: &[UnitGuess], pairs: &[Option<Pair>]) -> bool {
    [Brand::Apple, Brand::Samsung].iter().all(|brand| {
        let pairs: Vec<&Pair> = units
            .iter()
            .zip(pairs)
            .filter(|(u, _)| u.brand == *brand)
            .filter_map(|(_, pair)| pair.as_ref())
            .collect();
        pairs.iter().enumerate().all(|(i, pair)| {
            !pair.crossed(&pairs) && pairs[..i].iter().all(|other| pair.alike(other))
        })
    })
}

/// 번호 바코드와 거기 붙은 상품 바코드의 자리.
struct Pair {
    number: [f32; 4],
    gtin: [f32; 4],
}

impl Pair {
    /// 네모 코드로만 읽힌 번호는 라벨의 어디쯤인지 몰라서 없어요(폰이 여럿인 사진이면 그 폰의 것만 의심이에요).
    fn of(u: &UnitGuess, gtin: &str, reads: &[Read]) -> Option<Pair> {
        let numbers = reads.iter().filter(|r| {
            r.format != "DATA_MATRIX" && number_of(r).is_some_and(|(_, n)| Some(n) == u.rep_no)
        });
        let far = |pair: &Pair| {
            let (x, y) = pair.reach(&pair.gtin);
            x.hypot(y)
        };
        // 같은 값이 여러 상자에 있으면(같은 모델) 가까운 것이에요
        numbers
            .flat_map(|n| {
                let mine = reads
                    .iter()
                    .filter(|r| product_code(&r.raw).as_deref() == Some(gtin));
                mine.map(|g| Pair {
                    number: n.bbox,
                    gtin: g.bbox,
                })
            })
            .min_by(|a, b| far(a).total_cmp(&far(b)))
    }

    /// 번호 바코드의 가운데에서 그 자리의 가운데까지. 상품 바코드의 길이로 재서, 가까이 찍든 멀리 찍든 같아요.
    fn reach(&self, to: &[f32; 4]) -> (f32, f32) {
        let ((x0, y0), (x1, y1)) = (middle(&self.number), middle(to));
        let (w, h) = size(&self.gtin);
        let long = w.max(h).max(1.0);
        ((x1 - x0) / long, (y1 - y0) / long)
    }

    /// 방향과 거리가 비슷한지. 모델마다 라벨이 조금씩 달라서 멀리 있는 것일수록 더 봐줘요.
    fn alike(&self, other: &Pair) -> bool {
        let ((ax, ay), (bx, by)) = (self.reach(&self.gtin), other.reach(&other.gtin));
        let far = ax.hypot(ay).min(bx.hypot(by));
        ax * bx + ay * by > 0.0 && (ax - bx).hypot(ay - by) <= (0.1 + 0.3 * far).min(0.5)
    }

    /// 옆 상자 쪽에 있는지. 진짜 라벨은 상품 바코드가 번호의 오른쪽 위(뒤집으면 왼쪽 아래)예요(앱의 `ModelLink`가 상자 사진에서
    /// 잰 자리). 사진이 기운 만큼은 한 줄로 놓인 번호끼리 재서 빼고, 그런 번호가 없으면 번호 바코드가 기울어 보일 수 있는 만큼 봐줘요.
    fn crossed(&self, all: &[&Pair]) -> bool {
        let (w, h) = size(&self.number);
        // 세워 찍은 사진은 눕혀서 봐요
        let along = |to: &[f32; 4]| match self.reach(to) {
            (x, y) if h > w => (y, -x),
            at => at,
        };
        let (x, y) = along(&self.gtin);
        let wrong = |y: f32, least: f32| x * y > 0.0 && y.abs() >= least;
        let level: Vec<f32> = all
            .iter()
            .map(|p| along(&p.number))
            .filter(|(dx, dy)| *dx != 0.0 && dy.abs() <= 0.2 * dx.abs())
            .map(|(dx, dy)| y - x * dy / dx)
            .collect();
        let off = if level.is_empty() {
            let lean = w.min(h) / w.max(h).max(1.0);
            wrong(y, (x.abs() * lean - 0.2).max(0.12))
        } else {
            level.iter().any(|y| wrong(*y, 0.12))
        };
        x.abs() >= 0.25 && off
    }
}

fn middle(b: &[f32; 4]) -> (f32, f32) {
    ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0)
}

fn size(b: &[f32; 4]) -> (f32, f32) {
    (b[2] - b[0], b[3] - b[1])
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
    let rebind = match v.get("rebind").filter(|v| office && !v.is_null()) {
        Some(v) => {
            let list = v.as_array().ok_or_else(|| bad("rebind"))?;
            let groups = list.iter().map(|one| one.as_str().map(str::to_string));
            groups.collect::<Option<_>>().ok_or_else(|| bad("rebind"))?
        }
        None => HashSet::new(),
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
    let model_id = match given("model_id") {
        Some(v) => {
            let id = v.as_i64().filter(|id| *id >= 1);
            Some(id.ok_or_else(|| bad(&at("model_id")))?)
        }
        None => None,
    };
    let new_model = match given("new_model") {
        Some(Value::Object(m)) if office && model_id.is_none() => Some(known(
            m,
            &["model_name", "colour", "pet_name", "capacity", "kind"],
        )),
        Some(_) => return Err(bad(&at("new_model"))),
        None => None,
    };
    let picked = body::flag(given("picked").filter(|_| office), &at("picked"))?;
    let cost = given("cost").filter(|_| office);
    let cost = cost.map(|v| input::money(v, &at("cost"))).transpose()?;
    Ok(Line {
        model_id,
        new_model,
        picked,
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
    // 폰마다: 저절로 찾은 것, 넣을 모델
    let mut autos = Vec::with_capacity(order.lines.len());
    let mut models_in = Vec::with_capacity(order.lines.len());
    for (i, (u, line)) in b.units.iter().zip(&order.lines).enumerate() {
        let chosen = line.model_id.is_some() || line.new_model.is_some();
        let found = if chosen && !line.picked {
            Found::default()
        } else {
            finder.resolve(tx, &ask_of(u))?
        };
        autos.push(found.model.as_ref().map(|m| m.model_id));
        models_in.push(match (line.model_id, &line.new_model) {
            (Some(id), _) => Some(models::by_id(tx, id)?.ok_or_else(|| at(i, "model_id"))?),
            (None, Some(_)) => None,
            (None, None) => found.model,
        });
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
            let u = &b.units[i];
            let group = names::group_of(&u.keys(), u.name_text.as_deref());
            let again = group.is_some_and(|group| order.rebind.contains(&group));
            // 저절로 맞은 모델을 [이번만] 바꾼 폰에서는 배우지 않아요
            if again || autos[i].is_none_or(|auto| Some(auto) == model_id) {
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
