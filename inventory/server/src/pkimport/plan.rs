//! 폰클 [엑셀다운로드] 파일 판단(폰클 들여오기 설계 2-2 ~ 2-6). 미리 보기와 들여오기가 이 판단 하나를 같이 써요.
//! DB는 읽기만 해요. 들어갈 폰·건너뛸 이유·위치·새로 만들 이름표·묶음 나누기와 그 전체의 지문(`hash`)을 돌려줘요.

use crate::clock;
use crate::error::{ApiError, Code};
use crate::ids;
use crate::limits::{MONEY_MAX, TEXT_MAX, UNITS_MAX};
use crate::numbers;
use crate::xlsx::{self, Sheet, XlsxError};
use goodphone_core::{number_ok, Brand};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// 먼저 고르는 탭 이름(없으면 첫 탭).
pub const TAB: &str = "재고(입출고)";
/// 파일 한 번에 받는 줄 수(일련번호가 빈 줄은 빼고).
pub const ROWS_MAX: usize = 5000;
/// 미리 보기에 보여 주는 잘못된 줄 수.
pub const BAD_ROWS_MAX: usize = 50;
/// 손님에게 먼저 나간 폰의 출고처 글.
pub const CUSTOMER_OUT: &str = "고객분출";
/// 머리글을 찾는 줄(1번 ~ 5번).
const HEAD_ROWS: u32 = 5;
/// 꼭 있어야 하는 머리글(설계 2-2).
pub const REQUIRED: [&str; 10] = [
    "입고일",
    "현황",
    "일련번호",
    "종류",
    "모델명",
    "색상",
    "입고가",
    "입고처",
    "통신사",
    "출고처",
];
/// 있으면 쓰는 머리글.
const OPTIONAL: [&str; 7] = [
    "상태",
    "결제",
    "비고",
    "판매일",
    "반품일",
    "분실일",
    "출고일",
];
/// 건너뜀 이유(판단 차례, 설계 2-3).
pub const REASONS: [&str; 8] = [
    "gone",
    "status",
    "bad_number",
    "bad_row",
    "dup_in_file",
    "live",
    "known_out",
    "no_place",
];
/// 고르기에 넣을 수 있는 출고처 수.
const CHOICES_MAX: usize = 1000;

/// 관리자의 고르기: 모르는 출고처마다 위치(또는 `None` = 들여오지 않음), 출고처 없는 폰의 위치.
/// `home`이 `None`이면 아직 안 고른 것, `Some(None)`이면 들여오지 않음이에요.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Choices {
    pub stores: BTreeMap<String, Option<i64>>,
    pub home: Option<Option<i64>>,
}

impl Choices {
    /// `{stores: {"<출고처>": place_id 또는 null}, home: place_id 또는 null}`. `home`이 없으면 안 고른 것이에요.
    /// 모양이 틀리면 400 `choices`.
    pub fn from_json(v: &Value) -> Result<Choices, ApiError> {
        let obj = v.as_object().ok_or_else(bad_choices)?;
        let mut c = Choices::default();
        match obj.get("stores") {
            None | Some(Value::Null) => {}
            Some(Value::Object(m)) if m.len() <= CHOICES_MAX => {
                for (k, x) in m {
                    c.stores.insert(k.trim().to_string(), place_of(x)?);
                }
            }
            Some(_) => return Err(bad_choices()),
        }
        if let Some(x) = obj.get("home") {
            c.home = Some(place_of(x)?);
        }
        Ok(c)
    }
}

fn place_of(x: &Value) -> Result<Option<i64>, ApiError> {
    match x {
        Value::Null => Ok(None),
        Value::Number(n) => match n.as_i64() {
            Some(id) if (1..=2_147_483_647).contains(&id) => Ok(Some(id)),
            _ => Err(bad_choices()),
        },
        _ => Err(bad_choices()),
    }
}

fn bad_choices() -> ApiError {
    ApiError::of(Code::PkChoices)
}

/// 400 `pk_file`(`reason`).
pub fn pk_file(reason: &str) -> ApiError {
    ApiError::of(Code::PkFile).with("reason", Value::from(reason))
}

/// 들어갈 폰 한 대.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewUnit {
    /// 파일의 줄 번호.
    pub row: u32,
    pub brand: &'static str,
    pub number: String,
    pub kind: String,
    pub model_name: String,
    pub colour: String,
    /// 설정 통신사 목록의 글 또는 `unknown`.
    pub carrier: String,
    pub supplier: Option<String>,
    pub payment: Option<String>,
    pub cost: i64,
    pub defect: bool,
    pub note: Option<String>,
    pub in_date: String,
    /// 출고일(날짜일 때만). 지금 상태가 된 때로 써요.
    pub out_date: Option<String>,
    /// 출고처가 `고객분출`이면 참(상태 `customer_out`).
    pub customer_out: bool,
    /// 위치. `None`은 아직 안 고른 것이에요(그럼 `ready`가 거짓).
    pub place: Option<i64>,
}

impl NewUnit {
    pub fn state(&self) -> &'static str {
        if self.customer_out {
            "customer_out"
        } else {
            "stock"
        }
    }
}

/// 묶음 하나(입고일 · 입고처 · 위치 · 결제가 같은 폰, 500대까지).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Group {
    pub in_date: String,
    pub supplier: Option<String>,
    pub place_id: i64,
    pub payment: Option<String>,
    /// `Plan::add`의 차례 번호들.
    pub units: Vec<usize>,
}

/// 새로 만들 모델 이름표.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewModelName {
    pub model_name: String,
    pub kind: String,
    pub capacity: Option<String>,
    pub pet_name: Option<String>,
}

/// 판단 결과.
#[derive(Clone, Debug)]
pub struct Plan {
    pub tab: String,
    /// 줄 수(일련번호가 빈 줄 빼고).
    pub rows: usize,
    /// 들어갈 폰(위치를 아직 안 고른 폰도 들어 있어요).
    pub add: Vec<NewUnit>,
    /// 위치가 정해진 폰의 묶음.
    pub groups: Vec<Group>,
    /// 이유마다 건너뛴 수(이유 여덟 개가 늘 다 있어요).
    pub skipped: BTreeMap<&'static str, usize>,
    /// 번호·칸이 틀린 줄(처음 50개).
    pub bad_rows: Vec<Value>,
    /// 위치마다 (번호, 이름, 대수).
    pub by_place: Vec<(i64, String, usize)>,
    /// 위치를 모르는 출고처마다 대수(이름 차례).
    pub stores_unknown: Vec<(String, usize)>,
    /// 출고처 없는 폰(입고·회수)이 있어서 그 위치를 골라야 해요.
    pub need_home: bool,
    pub new_model_names: Vec<NewModelName>,
    /// 새로 더할 (모델명, 색).
    pub new_colours: Vec<(String, String)>,
    /// 새로 만들 거래처(이름, 그 거래처 첫 줄의 결제).
    pub new_suppliers: Vec<(String, Option<String>)>,
    pub carriers_unknown: Vec<String>,
    /// 고를 것이 다 골라졌어요.
    pub ready: bool,
    /// 들어갈 내용 전체의 지문(SHA-256 16진수).
    pub hash: String,
}

impl Plan {
    /// 미리 보기 답(설계 2-9).
    pub fn preview_json(&self) -> Value {
        let skipped: serde_json::Map<String, Value> = self
            .skipped
            .iter()
            .map(|(k, n)| (k.to_string(), Value::from(*n)))
            .collect();
        json!({
            "tab": self.tab,
            "rows": self.rows,
            "add": self.add.len(),
            "batches": self.groups.len(),
            "skipped": skipped,
            "bad_rows": self.bad_rows,
            "by_place": self.by_place.iter().map(|(id, name, n)| json!({
                "place_id": id, "name": name, "count": n
            })).collect::<Vec<_>>(),
            "stores_unknown": self.stores_unknown.iter().map(|(s, n)| json!({
                "store": s, "count": n
            })).collect::<Vec<_>>(),
            "need_home": self.need_home,
            "new_model_names": self.new_model_names.iter().map(|m| json!({
                "model_name": m.model_name, "kind": m.kind, "capacity": m.capacity,
                "pet_name": m.pet_name
            })).collect::<Vec<_>>(),
            "new_colours": self.new_colours.len(),
            "new_suppliers": self.new_suppliers.iter().map(|(n, _)| n).collect::<Vec<_>>(),
            "carriers_unknown": self.carriers_unknown,
            "ready": self.ready,
            "plan": self.hash,
        })
    }
}

/// 받은 바이트를 엑셀 한 탭으로 읽어요(`재고(입출고)` 탭, 없으면 첫 탭). 아니면 400 `pk_file`.
pub fn read_file(bytes: &[u8]) -> Result<Sheet, ApiError> {
    xlsx::read_sheet(bytes, TAB).map_err(|e| match e {
        XlsxError::TooBig => pk_file("too_big"),
        XlsxError::Zip(_) | XlsxError::Missing(_) => pk_file("not_xlsx"),
    })
}

/// 번호 모양으로 브랜드(아이폰 영어 대문자·숫자 10자 → `apple`, 숫자 7자 → `samsung`). 둘 다 아니면 `None`.
pub fn brand_of_number(n: &str) -> Option<&'static str> {
    if number_ok(&Brand::Apple, n) {
        Some("apple")
    } else if number_ok(&Brand::Samsung, n) {
        Some("samsung")
    } else {
        None
    }
}

const GB: [&str; 6] = ["16", "32", "64", "128", "256", "512"];
const TB: [&str; 2] = ["1", "2"];

/// 폰클 모델명에서 용량(`_256G` → `256GB`, `_1T` → `1TB`, 아이폰 꼴 `…-256` → `256GB`). 못 찾으면 `None`.
pub fn capacity_of(name: &str) -> Option<String> {
    let unit_after = |sep: char, bare_ok: bool| -> Option<String> {
        for (i, _) in name.match_indices(sep) {
            let rest = &name[i + 1..];
            let n = rest.bytes().take_while(u8::is_ascii_digit).count();
            let (digits, after) = rest.split_at(n);
            let mut tail = after.chars();
            let next = tail.next();
            let end_ok = |c: Option<char>| matches!(c, None | Some('-' | ' ' | '('));
            match next {
                Some('G') if GB.contains(&digits) => return Some(format!("{digits}GB")),
                Some('T') if TB.contains(&digits) && (sep == '_' || end_ok(tail.next())) => {
                    return Some(format!("{digits}TB"))
                }
                c if bare_ok && GB.contains(&digits) && end_ok(c) => {
                    return Some(format!("{digits}GB"))
                }
                _ => {}
            }
        }
        None
    };
    unit_after('_', false).or_else(|| unit_after('-', true))
}

/// 모델명 끝 괄호 안의 글(펫네임). 없거나 비면 `None`.
pub fn pet_name_of(name: &str) -> Option<String> {
    let t = name.trim_end();
    let body = t.strip_suffix(')')?;
    let open = body.rfind('(')?;
    let inner = body[open + 1..].trim();
    (!inner.is_empty()).then(|| inner.to_string())
}

/// 날짜 글(`YYYY-MM-DD`, 뒤에 시각이 붙어도 돼요) 또는 엑셀 날짜 일련값 → `YYYY-MM-DD`. 2000~2099년만.
pub fn date_of(s: &str) -> Option<String> {
    let d = if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        xlsx::serial_date(s)?
    } else {
        let (d, rest) = (s.get(..10)?, s.get(10..)?);
        if !(rest.is_empty() || rest.starts_with(' ') || rest.starts_with('T')) {
            return None;
        }
        d.to_string()
    };
    clock::kst_day_start_ms(&d)?;
    d.starts_with("20").then_some(d)
}

/// 원 단위 정수(쉼표는 빼요) 0 ~ 1억. 아니면 `None`.
fn money_of(s: &str) -> Option<i64> {
    let digits: String = s.chars().filter(|c| *c != ',').collect();
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) || digits.len() > 12 {
        return None;
    }
    let v: i64 = digits.parse().ok()?;
    (0..=MONEY_MAX).contains(&v).then_some(v)
}

/// 머리글 줄 번호와 머리글 이름 → 칸 번호.
struct Cols {
    at: u32,
    idx: HashMap<String, usize>,
}

impl Cols {
    fn get(&self, name: &str) -> Option<usize> {
        self.idx.get(name).copied()
    }
}

fn header(sheet: &Sheet) -> Result<Cols, ApiError> {
    let found = sheet.rows.iter().find(|(r, cells)| {
        *r <= HEAD_ROWS
            && cells.iter().any(|c| c.trim() == "일련번호")
            && cells.iter().any(|c| c.trim() == "모델명")
    });
    let Some((at, cells)) = found else {
        return Err(pk_file("missing").with("missing", json!(REQUIRED)));
    };
    let mut idx = HashMap::new();
    for (i, c) in cells.iter().enumerate() {
        let name = c.trim();
        if REQUIRED.contains(&name) || OPTIONAL.contains(&name) {
            idx.entry(name.to_string()).or_insert(i);
        }
    }
    let missing: Vec<&str> = REQUIRED
        .iter()
        .copied()
        .filter(|h| !idx.contains_key(*h))
        .collect();
    if !missing.is_empty() {
        return Err(pk_file("missing").with("missing", json!(missing)));
    }
    Ok(Cols { at: *at, idx })
}

fn cell(cells: &[String], at: Option<usize>) -> &str {
    at.and_then(|i| cells.get(i)).map_or("", |s| s.trim())
}

/// 출고처 → 위치를 정하는 데 쓰는 표들.
struct Places {
    /// 매장 짝(빈칸 지운 이름 → 위치, 쓰는 위치만).
    alias: HashMap<String, i64>,
    /// 쓰는 위치 이름 → 번호.
    by_name: HashMap<String, i64>,
    /// 쓰는 위치 번호 → 이름.
    names: HashMap<i64, String>,
}

fn places(conn: &Connection) -> rusqlite::Result<Places> {
    let mut names = HashMap::new();
    let mut by_name = HashMap::new();
    let mut stmt =
        conn.prepare("SELECT place_id, name FROM places WHERE deleted = 0 AND active = 1")?;
    for r in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let (id, name) = r?;
        by_name.insert(name.trim().to_string(), id);
        names.insert(id, name);
    }
    let mut alias = HashMap::new();
    let mut stmt = conn.prepare("SELECT store, place_id FROM place_alias WHERE deleted = 0")?;
    for r in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
        let (store, id) = r?;
        if names.contains_key(&id) {
            alias.insert(store.trim().to_string(), id);
        }
    }
    Ok(Places {
        alias,
        by_name,
        names,
    })
}

/// 번호 판단(1~7)을 지난 줄.
struct Cand<'a> {
    row: u32,
    brand: &'static str,
    number: &'a str,
    cells: &'a [String],
    in_date: String,
    cost: i64,
}

/// 파일 판단(설계 2-2 ~ 2-6). 머리글이 없으면 400 `pk_file`(`missing`), 줄이 많으면 400 `pk_file`(`too_many`),
/// 고르기가 틀리면(파일에 없는 출고처 이름 · 쓰지 않는 위치) 400 `choices`예요.
pub fn plan(
    conn: &Connection,
    carriers: &[String],
    sheet: &Sheet,
    choices: &Choices,
) -> Result<Plan, ApiError> {
    let cols = header(sheet)?;
    let col = |name: &str| cols.get(name);
    let data: Vec<(u32, &[String])> = sheet
        .rows
        .iter()
        .filter(|(r, cells)| *r > cols.at && !cell(cells, col("일련번호")).is_empty())
        .map(|(r, cells)| (*r, cells.as_slice()))
        .collect();
    if data.len() > ROWS_MAX {
        return Err(pk_file("too_many").with("max", Value::from(ROWS_MAX)));
    }
    let pl = places(conn)?;
    // 고르기 확인: 파일의 출고처에 있는 이름만, 쓰는 위치만.
    let stores_in_file: HashSet<&str> = data
        .iter()
        .map(|(_, cells)| cell(cells, col("출고처")))
        .collect();
    for (name, id) in &choices.stores {
        if !stores_in_file.contains(name.as_str()) {
            return Err(bad_choices().field("stores"));
        }
        if id.is_some_and(|id| !pl.names.contains_key(&id)) {
            return Err(bad_choices().field("stores"));
        }
    }
    if let Some(Some(id)) = choices.home {
        if !pl.names.contains_key(&id) {
            return Err(bad_choices().field("home"));
        }
    }

    let mut skipped: BTreeMap<&'static str, usize> = REASONS.iter().map(|r| (*r, 0)).collect();
    let mut skip = |reason: &'static str| *skipped.entry(reason).or_default() += 1;
    let mut bad_rows = Vec::new();
    let mut seen: HashSet<(&'static str, &str)> = HashSet::new();
    let mut cands: Vec<Cand> = Vec::new();
    for (row, cells) in &data {
        let get = |name: &str| cell(cells, col(name));
        if ["판매일", "반품일", "분실일"]
            .iter()
            .any(|h| !get(h).is_empty())
        {
            skip("gone");
            continue;
        }
        if !matches!(get("현황"), "입고" | "출고" | "회수") {
            skip("status");
            continue;
        }
        let number = get("일련번호");
        let Some(brand) = brand_of_number(number) else {
            skip("bad_number");
            if bad_rows.len() < BAD_ROWS_MAX {
                bad_rows.push(json!({"row": row, "reason": "bad_number"}));
            }
            continue;
        };
        let in_date = date_of(get("입고일"));
        let cost = money_of(get("입고가"));
        let field = if get("모델명").is_empty() {
            Some("모델명")
        } else if get("색상").is_empty() {
            Some("색상")
        } else if in_date.is_none() {
            Some("입고일")
        } else if cost.is_none() {
            Some("입고가")
        } else {
            None
        };
        let (Some(in_date), Some(cost), None) = (in_date, cost, field) else {
            skip("bad_row");
            if bad_rows.len() < BAD_ROWS_MAX {
                bad_rows.push(json!({"row": row, "reason": "bad_row", "field": field}));
            }
            continue;
        };
        if !seen.insert((brand, number)) {
            skip("dup_in_file");
            continue;
        }
        if numbers::find_live(conn, brand, number)?.is_some() {
            skip("live");
            continue;
        }
        if numbers::last_out(conn, brand, number, false)?.is_some() {
            skip("known_out");
            continue;
        }
        cands.push(Cand {
            row: *row,
            brand,
            number,
            cells,
            in_date,
            cost,
        });
    }

    // 위치(설계 2-4)와 값(2-5).
    let mut unknown: BTreeMap<String, usize> = BTreeMap::new();
    let mut need_home = false;
    let mut add: Vec<NewUnit> = Vec::new();
    let mut model_ids: HashMap<String, Option<i64>> = HashMap::new();
    let mut new_names: BTreeMap<String, NewModelName> = BTreeMap::new();
    let mut new_colours: BTreeSet<(String, String)> = BTreeSet::new();
    let mut supplier_ids: HashMap<String, bool> = HashMap::new();
    let mut new_suppliers: BTreeMap<String, Option<String>> = BTreeMap::new();
    let mut carriers_unknown: BTreeSet<String> = BTreeSet::new();
    for c in cands {
        let get = |name: &str| cell(c.cells, col(name));
        let store = get("출고처");
        let customer_out = store == CUSTOMER_OUT;
        let known = if store.is_empty() || customer_out {
            None
        } else {
            pl.alias
                .get(store)
                .or_else(|| pl.by_name.get(store))
                .copied()
        };
        let chosen: Option<Option<i64>> = match known {
            Some(id) => Some(Some(id)),
            None if store.is_empty() => {
                need_home = true;
                choices.home
            }
            None => {
                *unknown.entry(store.to_string()).or_default() += 1;
                choices.stores.get(store).copied()
            }
        };
        let place = match chosen {
            Some(None) => {
                skip("no_place");
                continue;
            }
            Some(Some(id)) => Some(id),
            None => None,
        };
        let model_name = get("모델명").to_string();
        let colour = get("색상").to_string();
        let kind = match get("종류") {
            "" => "휴대폰".to_string(),
            k => k.to_string(),
        };
        let name_id = match model_ids.get(&model_name) {
            Some(id) => *id,
            None => {
                let id: Option<i64> = conn
                    .query_row(
                        "SELECT model_name_id FROM model_names WHERE model_name = ?1",
                        [&model_name],
                        |r| r.get(0),
                    )
                    .optional()?;
                model_ids.insert(model_name.clone(), id);
                id
            }
        };
        match name_id {
            None => {
                new_names
                    .entry(model_name.clone())
                    .or_insert_with(|| NewModelName {
                        model_name: model_name.clone(),
                        kind: kind.clone(),
                        capacity: capacity_of(&model_name),
                        pet_name: pet_name_of(&model_name),
                    });
                new_colours.insert((model_name.clone(), colour.clone()));
            }
            Some(id) => {
                let has: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM models WHERE model_name_id = ?1 AND colour = ?2)",
                    rusqlite::params![id, colour],
                    |r| r.get(0),
                )?;
                if !has {
                    new_colours.insert((model_name.clone(), colour.clone()));
                }
            }
        }
        let payment = Some(get("결제").to_string()).filter(|p| !p.is_empty());
        let supplier = Some(get("입고처").to_string()).filter(|s| !s.is_empty());
        if let Some(name) = &supplier {
            let exists = match supplier_ids.get(name) {
                Some(e) => *e,
                None => {
                    let e: bool = conn.query_row(
                        "SELECT EXISTS(SELECT 1 FROM suppliers WHERE name = ?1)",
                        [name],
                        |r| r.get(0),
                    )?;
                    supplier_ids.insert(name.clone(), e);
                    e
                }
            };
            if !exists {
                new_suppliers
                    .entry(name.clone())
                    .or_insert_with(|| payment.clone());
            }
        }
        let raw_carrier = get("통신사");
        let carrier = carriers
            .iter()
            .find(|k| k.as_str() == raw_carrier)
            .or_else(|| {
                (raw_carrier == "LGT")
                    .then(|| carriers.iter().find(|k| k.starts_with("LG")))
                    .flatten()
            })
            .cloned()
            .unwrap_or_else(|| {
                carriers_unknown.insert(raw_carrier.to_string());
                "unknown".to_string()
            });
        let status = get("상태");
        let note: String = get("비고").chars().take(TEXT_MAX).collect();
        add.push(NewUnit {
            row: c.row,
            brand: c.brand,
            number: c.number.to_string(),
            kind,
            model_name,
            colour,
            carrier,
            supplier,
            payment,
            cost: c.cost,
            defect: !status.is_empty() && status != "정상",
            note: Some(note).filter(|n| !n.is_empty()),
            in_date: c.in_date,
            out_date: date_of(get("출고일")),
            customer_out,
            place,
        });
    }

    // 묶음 나누기(설계 2-6): 처음 나온 차례로, 500대씩.
    type Key = (String, Option<String>, i64, Option<String>);
    let mut keys: Vec<(Key, Vec<usize>)> = Vec::new();
    let mut key_at: HashMap<Key, usize> = HashMap::new();
    for (i, u) in add.iter().enumerate() {
        let Some(place_id) = u.place else { continue };
        let key = (
            u.in_date.clone(),
            u.supplier.clone(),
            place_id,
            u.payment.clone(),
        );
        let at = *key_at.entry(key.clone()).or_insert_with(|| {
            keys.push((key, Vec::new()));
            keys.len() - 1
        });
        keys[at].1.push(i);
    }
    let mut groups = Vec::new();
    for ((in_date, supplier, place_id, payment), units) in keys {
        for chunk in units.chunks(UNITS_MAX) {
            groups.push(Group {
                in_date: in_date.clone(),
                supplier: supplier.clone(),
                place_id,
                payment: payment.clone(),
                units: chunk.to_vec(),
            });
        }
    }

    let mut counts: BTreeMap<i64, usize> = BTreeMap::new();
    for u in &add {
        if let Some(id) = u.place {
            *counts.entry(id).or_default() += 1;
        }
    }
    let mut by_place: Vec<(i64, String, usize)> = counts
        .into_iter()
        .map(|(id, n)| (id, pl.names.get(&id).cloned().unwrap_or_default(), n))
        .collect();
    by_place.sort_by(|a, b| a.1.cmp(&b.1));
    let ready = unknown.keys().all(|k| choices.stores.contains_key(k))
        && (!need_home || choices.home.is_some());

    let mut plan = Plan {
        tab: sheet.tab.clone(),
        rows: data.len(),
        add,
        groups,
        skipped,
        bad_rows,
        by_place,
        stores_unknown: unknown.into_iter().collect(),
        need_home,
        new_model_names: new_names.into_values().collect(),
        new_colours: new_colours.into_iter().collect(),
        new_suppliers: new_suppliers.into_iter().collect(),
        carriers_unknown: carriers_unknown.into_iter().collect(),
        ready,
        hash: String::new(),
    };
    plan.hash = fingerprint(&plan, choices);
    Ok(plan)
}

/// 들어갈 내용 전체를 정해진 차례로 이은 글의 SHA-256(설계 2-9 `plan`).
fn fingerprint(p: &Plan, choices: &Choices) -> String {
    let mut s = String::from("pk-plan 1\n");
    for u in &p.add {
        let place = u.place.map_or("-".to_string(), |id| id.to_string());
        s.push_str(&format!(
            "u|{}|{}|{}|{}|{}\n",
            u.row,
            u.brand,
            u.number,
            place,
            u.state()
        ));
    }
    for (k, n) in &p.skipped {
        s.push_str(&format!("s|{k}|{n}\n"));
    }
    for (i, g) in p.groups.iter().enumerate() {
        s.push_str(&format!("g|{i}|{}\n", g.units.len()));
    }
    for m in &p.new_model_names {
        s.push_str(&format!("m|{}\n", m.model_name));
    }
    for (m, c) in &p.new_colours {
        s.push_str(&format!("c|{m}|{c}\n"));
    }
    for (n, _) in &p.new_suppliers {
        s.push_str(&format!("p|{n}\n"));
    }
    for (k, v) in &choices.stores {
        s.push_str(&format!("x|{k}|{v:?}\n"));
    }
    s.push_str(&format!("h|{:?}\n", choices.home));
    ids::sha256_hex(s.as_bytes())
}
