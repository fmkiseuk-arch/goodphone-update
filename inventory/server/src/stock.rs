//! 모델별 현황(2단계 약속 0-2·1-6·2-5·3-2 · 설계 9장). PC 표(`table`)·칸의 번호 목록(`units`)·앱 모델 찾기
//! (`search`)가 한 번의 `GROUP BY model_id, state, place_id` 세기를 같이 써요.
//! 살아 있는 폰 = 확인대기 · 재고 · 고객분출 · 이동중. 고객분출·이동중은 위치 칸에 넣지 않아요.

use crate::action::look::stored_place;
use crate::auth::key::{self, Key};
use crate::config::ServerConfig;
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::http::gate::Gate;
use crate::http::scope::{ApiResult, Out};
use crate::limits::{STOCK_Q_MAX, STOCK_Q_MIN, STOCK_ROWS_MAX};
use crate::pc::view;
use crate::work;
use crate::St;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

/// 살아 있는 상태(SQL 조각).
const LIVE: &str = "('pending','stock','customer_out','transit')";

/// 찾는 말 `q`: 빈칸을 뺀 글자가 2~40자(약속 0-2). 아니면 400 `q`. 답은 빈칸으로 나눈 소문자 조각이에요.
pub fn pieces(raw: &str) -> Result<Vec<String>, ApiError> {
    let n = raw.chars().filter(|c| !c.is_whitespace()).count();
    if !(STOCK_Q_MIN..=STOCK_Q_MAX).contains(&n) || raw.chars().any(char::is_control) {
        return Err(ApiError::of(Code::BadRequest).field("q"));
    }
    Ok(raw.split_whitespace().map(str::to_lowercase).collect())
}

/// 모델 한 줄의 이름 칸.
struct Model {
    model_id: i64,
    model_name: String,
    pet_name: Option<String>,
    colour: String,
    capacity: Option<String>,
}

impl Model {
    /// 조각이 모두 모델명·펫네임·색상·용량 가운데 어딘가에 들어 있어요(대소문자 무시).
    fn matches(&self, pieces: &[String]) -> bool {
        let hay = [
            Some(self.model_name.as_str()),
            self.pet_name.as_deref(),
            Some(self.colour.as_str()),
            self.capacity.as_deref(),
        ]
        .map(|s| s.unwrap_or("").to_lowercase());
        pieces.iter().all(|p| hay.iter().any(|h| h.contains(p)))
    }

    fn app_json(&self) -> Value {
        json!({
            "model_name": self.model_name,
            "pet_name": self.pet_name,
            "colour": self.colour,
            "capacity": self.capacity,
        })
    }
}

fn model_of(conn: &Connection, model_id: i64) -> rusqlite::Result<Option<Model>> {
    conn.query_row(
        "SELECT m.model_id, n.model_name, n.pet_name, m.colour, n.capacity
         FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
         WHERE m.model_id = ?1",
        [model_id],
        |r| {
            Ok(Model {
                model_id: r.get(0)?,
                model_name: r.get(1)?,
                pet_name: r.get(2)?,
                colour: r.get(3)?,
                capacity: r.get(4)?,
            })
        },
    )
    .optional()
}

/// 한 줄(또는 합계)의 수.
#[derive(Default)]
struct Counts {
    total: i64,
    defect: i64,
    /// 위치 번호 → (재고, 확인대기).
    by_place: BTreeMap<i64, (i64, i64)>,
    customer_out: i64,
    transit: i64,
}

impl Counts {
    fn add(&mut self, state: &str, place_id: i64, n: i64, defect: i64) {
        self.total += n;
        self.defect += defect;
        match state {
            "stock" => self.by_place.entry(place_id).or_default().0 += n,
            "pending" => self.by_place.entry(place_id).or_default().1 += n,
            "customer_out" => self.customer_out += n,
            _ => self.transit += n,
        }
    }

    fn absorb(&mut self, other: &Counts) {
        self.total += other.total;
        self.defect += other.defect;
        for (place, (s, p)) in &other.by_place {
            let c = self.by_place.entry(*place).or_default();
            c.0 += s;
            c.1 += p;
        }
        self.customer_out += other.customer_out;
        self.transit += other.transit;
    }

    /// PC 표의 수 칸(`by_place`는 보여 줄 위치마다, 없으면 0).
    fn pc_json(&self, places: &[(i64, String)]) -> Map<String, Value> {
        let mut by_place = Map::new();
        for (id, _) in places {
            let (s, p) = self.by_place.get(id).copied().unwrap_or_default();
            by_place.insert(id.to_string(), json!({ "stock": s, "pending": p }));
        }
        let mut m = Map::new();
        m.insert("total".into(), json!(self.total));
        m.insert("defect".into(), json!(self.defect));
        m.insert("by_place".into(), Value::Object(by_place));
        m.insert("customer_out".into(), json!(self.customer_out));
        m.insert("transit".into(), json!(self.transit));
        m
    }
}

/// 살아 있는 폰을 (모델, 상태, 위치)로 한 번에 세요. `supplier_id`가 있으면 그 거래처로 들어온 폰만이에요.
fn counted(
    conn: &Connection,
    supplier_id: Option<i64>,
    test: bool,
) -> rusqlite::Result<HashMap<Option<i64>, Counts>> {
    let sql = format!(
        "SELECT u.model_id, u.state, u.place_id, COUNT(*), COALESCE(SUM(u.defect != 0), 0)
         FROM units u JOIN batches b ON b.batch_id = u.batch_id
         WHERE u.deleted = 0 AND u.test = ?1 AND u.state IN {LIVE}
           AND (?2 IS NULL OR b.supplier_id = ?2)
         GROUP BY u.model_id, u.state, u.place_id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![test, supplier_id], |r| {
        Ok((
            r.get::<_, Option<i64>>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, i64>(4)?,
        ))
    })?;
    let mut out: HashMap<Option<i64>, Counts> = HashMap::new();
    for row in rows {
        let (model_id, state, place_id, n, defect) = row?;
        out.entry(model_id)
            .or_default()
            .add(&state, place_id, n, defect);
    }
    Ok(out)
}

/// 모든 위치(지운 것 빼고)를 위치 순서로: (번호, 이름, 쓰는 중).
fn all_places(conn: &Connection) -> rusqlite::Result<Vec<(i64, String, bool)>> {
    let mut stmt = conn.prepare(
        "SELECT place_id, name, active FROM places WHERE deleted = 0 ORDER BY sort, name, place_id",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    rows.collect()
}

/// 이름이 붙은 모델 줄들(조각에 맞는 것만), 모델명·색상 차례.
fn named_rows(
    conn: &Connection,
    counts: &mut HashMap<Option<i64>, Counts>,
    pieces: &[String],
) -> rusqlite::Result<Vec<(Model, Counts)>> {
    let ids: Vec<i64> = counts.keys().filter_map(|k| *k).collect();
    let mut rows = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(model) = model_of(conn, id)? else {
            continue;
        };
        if model.matches(pieces) {
            let c = counts.remove(&Some(id)).unwrap_or_default();
            rows.push((model, c));
        }
    }
    rows.sort_by(|(a, _), (b, _)| {
        (&a.model_name, &a.colour, a.model_id).cmp(&(&b.model_name, &b.colour, b.model_id))
    });
    Ok(rows)
}

/// PC 모델별 현황(약속 3-2): `{places, rows, totals}`. 시험 폰은 `test`가 참일 때만 세요(PC는 늘 거짓).
/// 조각(`pieces`)이 비어 있지 않으면 맞는 모델만 나오고 모델 없음 줄은 빠져요.
pub fn table(
    conn: &Connection,
    supplier_id: Option<i64>,
    pieces: &[String],
    test: bool,
) -> rusqlite::Result<Value> {
    let mut counts = counted(conn, supplier_id, test)?;
    let used: Vec<i64> = counts
        .values()
        .flat_map(|c| c.by_place.keys().copied())
        .collect();
    let places: Vec<(i64, String)> = all_places(conn)?
        .into_iter()
        .filter(|(id, _, active)| *active || used.contains(id))
        .map(|(id, name, _)| (id, name))
        .collect();
    let named = named_rows(conn, &mut counts, pieces)?;
    let none = if pieces.is_empty() {
        counts.remove(&None)
    } else {
        None
    };
    let mut totals = Counts::default();
    let mut rows = Vec::with_capacity(named.len() + 1);
    for (m, c) in &named {
        totals.absorb(c);
        let mut v = c.pc_json(&places);
        v.insert("model_id".into(), json!(m.model_id));
        v.insert("model_name".into(), json!(m.model_name));
        v.insert("pet_name".into(), json!(m.pet_name));
        v.insert("colour".into(), json!(m.colour));
        v.insert("capacity".into(), json!(m.capacity));
        rows.push(Value::Object(v));
    }
    if let Some(c) = none {
        totals.absorb(&c);
        let mut v = c.pc_json(&places);
        for k in ["model_id", "model_name", "pet_name", "colour", "capacity"] {
            v.insert(k.into(), Value::Null);
        }
        rows.push(Value::Object(v));
    }
    let place_list: Vec<Value> = places
        .iter()
        .map(|(id, name)| json!({ "place_id": id, "name": name }))
        .collect();
    Ok(json!({
        "places": place_list,
        "rows": rows,
        "totals": Value::Object(totals.pc_json(&places)),
    }))
}

/// 칸 이름(약속 3-2의 `column`)과 SQL 조건, 위치가 꼭 있는지(`stock`·`pending`).
fn column_cond(column: &str) -> Option<(&'static str, bool)> {
    Some(match column {
        "total" => (
            "u.state IN ('pending','stock','customer_out','transit')",
            false,
        ),
        "defect" => (
            "u.state IN ('pending','stock','customer_out','transit') AND u.defect != 0",
            false,
        ),
        "stock" => ("u.state = 'stock'", true),
        "pending" => ("u.state = 'pending'", true),
        "customer_out" => ("u.state = 'customer_out'", false),
        "transit" => ("u.state = 'transit'", false),
        _ => return None,
    })
}

/// 표의 칸 하나의 폰들(1약속 2-9의 한 대 모양), 번호 차례. `model`이 `None`이면 모델 없음, 시험 폰은 빼요.
/// 칸 이름이 틀리면 400 `column`, `stock`·`pending`에 위치가 없으면 400 `place_id`예요. 위치는 `stock`·`pending`
/// 칸에서만 봐요(다른 칸은 위치별이 아니에요).
pub fn units(
    conn: &Connection,
    cfg: &ServerConfig,
    model: Option<i64>,
    place_id: Option<i64>,
    column: &str,
    supplier_id: Option<i64>,
    now: i64,
) -> Result<Vec<Value>, ApiError> {
    let (cond, by_place) =
        column_cond(column).ok_or_else(|| ApiError::of(Code::BadRequest).field("column"))?;
    if by_place && place_id.is_none() {
        return Err(ApiError::of(Code::BadRequest).field("place_id"));
    }
    let place = if by_place { place_id } else { None };
    let sql = format!(
        "SELECT u.unit_id FROM units u JOIN batches b ON b.batch_id = u.batch_id
         WHERE u.deleted = 0 AND u.test = 0 AND {cond}
           AND ((?1 IS NULL AND u.model_id IS NULL) OR u.model_id = ?1)
           AND (?2 IS NULL OR b.supplier_id = ?2)
           AND (?3 IS NULL OR u.place_id = ?3)
         ORDER BY u.number, u.unit_id"
    );
    let ids = {
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![model, supplier_id, place], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<Vec<i64>>>()?
    };
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(v) = view::unit_json(conn, cfg, id, now)? {
            out.push(v);
        }
    }
    Ok(out)
}

/// 앱 모델 찾기(약속 2-5): `{place, more, rows}`. 맞는 모델 가운데 살아 있는 폰이 있는 것만, 50줄까지.
/// `places`는 재고나 확인대기가 있는 위치만, 일하는 곳(`here`)을 맨 앞에, 나머지는 위치 순서예요.
pub fn search(
    conn: &Connection,
    pieces: &[String],
    here: Option<i64>,
    test: bool,
) -> rusqlite::Result<Value> {
    let mut counts = counted(conn, None, test)?;
    let order: Vec<(i64, String)> = all_places(conn)?
        .into_iter()
        .map(|(id, name, _)| (id, name))
        .collect();
    let mut named = named_rows(conn, &mut counts, pieces)?;
    let more = named.len() > STOCK_ROWS_MAX;
    named.truncate(STOCK_ROWS_MAX);
    let mut rows = Vec::with_capacity(named.len());
    for (m, c) in &named {
        let mut places: Vec<&(i64, String)> = order
            .iter()
            .filter(|(id, _)| c.by_place.get(id).is_some_and(|(s, p)| s + p > 0))
            .collect();
        places.sort_by_key(|(id, _)| Some(*id) != here);
        let places: Vec<Value> = places
            .into_iter()
            .map(|(id, name)| {
                let (s, p) = c.by_place[id];
                json!({ "place_id": id, "name": name, "stock": s, "pending": p })
            })
            .collect();
        rows.push(json!({
            "model": m.app_json(),
            "places": places,
            "customer_out": c.customer_out,
            "transit": c.transit,
        }));
    }
    let place = match here {
        Some(id) => {
            json!({ "place_id": id, "name": work::place_name(conn, id)?.unwrap_or_default() })
        }
        None => Value::Null,
    };
    Ok(json!({ "place": place, "more": more, "rows": rows }))
}

/// `GET /api/v1/stock?q=`: 열쇠는 무엇이든 돼요(사람 없는 열쇠는 진짜 폰, 일하는 곳 없음). 입구에 묻지 않고
/// 직원은 저장된 근무 위치(`work::stored`)를 맨 앞에 둬요.
pub async fn app_stock(
    _: Gate,
    key: Key,
    State(st): State<St>,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> ApiResult {
    let raw = query.ok().and_then(|Query(mut q)| q.remove("q"));
    let pieces = pieces(&raw.unwrap_or_default())?;
    let person = key.person().ok().cloned();
    let role = person
        .as_ref()
        .map_or(Role::Staff, |p| key::role_of(&st.settings, &p.name));
    let test = person.as_ref().is_some_and(|p| p.test);
    let now = st.clock.now_ms();
    let v = st
        .db
        .read(move |c| {
            let here = match (&person, role) {
                (Some(p), Role::Staff) => stored_place(c, &p.name, now)?,
                _ => None,
            };
            Ok(search(c, &pieces, here, test)?)
        })
        .await?;
    Ok(Out(v))
}
