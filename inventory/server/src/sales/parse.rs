//! 제로노트 답 → 자료 묶음 조각(약속 1-1)과 상세(약속 1-3). 사본 `refreshData_`·`getPlanInfo`·
//! `getWiredInfo`·`getDevCard`의 규칙 그대로예요. 순수 함수만 있고, 부르기는 `fetch`·`detail`이 해요.

use super::text::{
    card_txt_v, channels, cut, detail_txt, jnum, js_cmp, js_string, js_truthy, num_, str_,
};
use super::web::{img_id, img_url};
use super::{DEV_GROUPS, WIRED, WTYPES};
use crate::limits::SALES_SINCE;
use serde_json::{json, Map, Value};
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};

static NULL: Value = Value::Null;

/// `v[k]`(없으면 `null`).
fn g<'a>(v: &'a Value, k: &str) -> &'a Value {
    v.get(k).unwrap_or(&NULL)
}

/// 사본 `(v.data || [])`.
fn rows(v: &Value) -> &[Value] {
    g(v, "data").as_array().map(Vec::as_slice).unwrap_or(&[])
}

fn opt_rows(v: &Option<Value>) -> &[Value] {
    v.as_ref().map(rows).unwrap_or(&[])
}

/// 통신사 하나를 만드는 재료(제로노트 답 원문).
pub struct CarIn {
    /// `pick_devs`로 거른 단말 원문.
    pub devs: Vec<Value>,
    /// 단말마다 요금제 목록 답(`get_mobile_plan_list`). `None`은 끝내 못 받은 단말이에요.
    pub lists: Vec<Option<Value>>,
    pub sups: Option<Value>,
    pub ins: Option<Value>,
    pub usim: Option<Value>,
    /// 카드 `PRE`(제휴카드)·`POST`(DC카드).
    pub pre: Option<Value>,
    pub post: Option<Value>,
}

/// 단말 목록 답에서 단말 묶음 넷 안이고 출시일이 `SALES_SINCE` 이후인 것(글 비교, 사본과 같아요).
pub fn pick_devs(list: &Value) -> Vec<Value> {
    rows(list)
        .iter()
        .filter(|d| {
            g(d, "product_group")
                .as_str()
                .is_some_and(|p| DEV_GROUPS.contains(&p))
                && js_cmp(&js_string(g(d, "release_dt")), SALES_SINCE) != Ordering::Less
        })
        .cloned()
        .collect()
}

/// 요금제 번호(음 아닌 정수만).
fn plan_key(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().filter(|k| *k >= 0).or_else(|| {
            n.as_f64()
                .filter(|x| x.fract() == 0.0 && *x >= 0.0 && *x < 9e15)
                .map(|x| x as i64)
        }),
        Value::String(s) => {
            let t = s.trim();
            (!t.is_empty() && t.len() < 16 && t.bytes().all(|b| b.is_ascii_digit()))
                .then(|| t.parse().ok())
                .flatten()
        }
        _ => None,
    }
}

struct PlanRow {
    name: String,
    price: f64,
    data: String,
    voice: String,
    join: String,
}

/// 원 → 공시 칸(원 ÷ 100).
fn sup_won(x: f64) -> Value {
    jnum(x / 100.0)
}

/// 사본 `refreshData_`의 통신사 하나: 요금제·단말·공시 벡터·부가·보험·유심·카드. 카드 그림 주소도 돌려줘요.
pub fn build_car(c: &CarIn, base: &str) -> (Value, Vec<String>) {
    let mut plans: BTreeMap<i64, PlanRow> = BTreeMap::new();
    let mut sups_of: Vec<(&Value, HashMap<i64, [f64; 3]>)> = Vec::new();
    for (d, list) in c.devs.iter().zip(&c.lists) {
        let Some(list) = list else { continue };
        let mut m = HashMap::new();
        for p in rows(list) {
            let Some(k) = plan_key(g(p, "plan_idx")) else {
                continue;
            };
            plans.entry(k).or_insert_with(|| PlanRow {
                name: str_(g(p, "plan_name")),
                price: num_(g(p, "price")),
                data: str_(g(p, "data")),
                voice: str_(g(p, "voice")),
                join: str_(g(p, "join_yn")),
            });
            m.insert(
                k,
                [
                    num_(g(p, "support_money_mnp")),
                    num_(g(p, "support_money_change")),
                    num_(g(p, "support_money")),
                ],
            );
        }
        sups_of.push((d, m));
    }
    let mut ids: Vec<i64> = plans
        .iter()
        .filter(|(_, p)| p.price > 0.0)
        .map(|(k, _)| *k)
        .collect();
    ids.sort_by(|a, b| {
        let (pa, pb) = (&plans[a], &plans[b]);
        pa.price
            .partial_cmp(&pb.price)
            .unwrap_or(Ordering::Equal)
            .then_with(|| js_cmp(&pa.name, &pb.name))
    });

    let mut vecs: Vec<Value> = Vec::new();
    let mut vidx: HashMap<String, usize> = HashMap::new();
    let mut devs = Vec::new();
    for (d, m) in &sups_of {
        let vec: Vec<Value> = ids
            .iter()
            .map(|k| match m.get(k) {
                None => Value::Null,
                Some(s) if s[0] == s[1] && s[1] == s[2] => sup_won(s[0]),
                Some(s) => json!([sup_won(s[0]), sup_won(s[1]), sup_won(s[2])]),
            })
            .collect();
        let vec = Value::from(vec);
        let at = *vidx.entry(vec.to_string()).or_insert_with(|| {
            vecs.push(vec.clone());
            vecs.len() - 1
        });
        devs.push(dev_row(d, at));
    }

    let mut seen = HashSet::new();
    let mut sups: Vec<Value> = Vec::new();
    for s in opt_rows(&c.sups) {
        let (name, fee) = (str_(g(s, "service_name")), jnum(num_(g(s, "service_fee"))));
        if name.is_empty() || !seen.insert(format!("{name}|{fee}")) {
            continue;
        }
        sups.push(json!([name, fee, str_(g(s, "service_type"))]));
    }
    sups.sort_by(|a, b| js_cmp(a[0].as_str().unwrap_or(""), b[0].as_str().unwrap_or("")));

    let mut seen = HashSet::new();
    let mut ins = Vec::new();
    for s in opt_rows(&c.ins) {
        let name = str_(g(s, "insurance_name"));
        let fee = jnum(num_(g(s, "insurance_fee")));
        let target = str_(g(s, "target_device"));
        if name.is_empty() || !seen.insert(format!("{name}|{fee}|{target}")) {
            continue;
        }
        ins.push(json!([name, fee, target, str_(g(s, "compensation_type"))]));
    }

    let usim: Vec<Value> = opt_rows(&c.usim)
        .iter()
        .map(|s| json!([str_(g(s, "usim_type")), jnum(num_(g(s, "usim_fee")))]))
        .collect();

    let mut imgs = Vec::new();
    let pre = card_rows(&c.pre, base, &mut imgs);
    let post = card_rows(&c.post, base, &mut imgs);
    let car = json!({
        "plans": ids.iter().map(|k| {
            let p = &plans[k];
            json!([k, p.name, jnum(p.price), p.data, p.voice, p.join])
        }).collect::<Vec<_>>(),
        "devs": devs,
        "vecs": vecs,
        "sups": sups,
        "ins": ins,
        "usim": usim,
        "cards": { "pre": pre, "post": post },
    });
    (car, imgs)
}

/// 단말 줄 7칸(약속 1-1): 단말 원문 + 공시 벡터 자리 `at`.
fn dev_row(d: &Value, at: usize) -> Value {
    json!([
        str_(g(d, "device_name")),
        str_(g(d, "model_name")),
        str_(g(d, "release_dt")),
        jnum(num_(g(d, "factory_price"))),
        str_(g(d, "manufacturer_name")),
        at,
        str_(g(d, "product_group")),
    ])
}

/// 단말 줄 `row`의 공시 벡터(`car`는 그 줄이 있는 통신사).
fn vec_of<'a>(car: &'a Value, row: &Value) -> Option<&'a Vec<Value>> {
    let at = usize::try_from(row[5].as_u64()?).ok()?;
    g(car, "vecs").get(at)?.as_array()
}

/// 앞 판 통신사 `prev`에서 단말 코드가 `code`인 줄의 공시 벡터.
fn prev_vec<'a>(prev: &'a Value, code: &str) -> Option<&'a Vec<Value>> {
    let mut devs = g(prev, "devs").as_array()?.iter();
    let row = devs.find(|row| !code.is_empty() && row[0].as_str() == Some(code))?;
    vec_of(prev, row)
}

/// 앞 판 통신사 `prev`의 요금제 수. `codes` 단말만 쓰던 요금제는 빼요.
pub fn plans_besides(prev: &Value, codes: &[String]) -> usize {
    let (mut theirs, mut others) = (HashSet::new(), HashSet::new());
    for row in g(prev, "devs").as_array().into_iter().flatten() {
        let set = if codes.iter().any(|c| row[0] == **c) {
            &mut theirs
        } else {
            &mut others
        };
        let vec = vec_of(prev, row).into_iter().flatten().enumerate();
        set.extend(vec.filter(|(_, x)| !x.is_null()).map(|(i, _)| i));
    }
    let n = g(prev, "plans").as_array().map_or(0, Vec::len);
    n.saturating_sub(theirs.difference(&others).count())
}

/// 답은 왔는데 요금제가 하나도 없는 단말(빈 목록 · 오류 글만 있는 답)을 끝내 못 받은 단말(`None`)로 바꿔요(최종 점검
/// SRVSALES-1: 그 단말만 그날 요금제를 고를 수 없었는데 아무 알림이 없었어요). 앞 판 통신사 `prev`의 같은 단말 코드에
/// 공시가 하나라도 있었고, 이번에 요금제를 받은 단말이 하나라도 있을 때만이에요. 앞 판에 없던 새 단말은 빈 채로
/// 두고, 통신사 전체가 빈 날은 '요금제 0개' 규칙이 맡아요.
pub fn empty_as_missing(devs: &[Value], lists: &mut [Option<Value>], prev: Option<&Value>) {
    let has = |l: &Option<Value>| !opt_rows(l).is_empty();
    let Some(prev) = prev.filter(|_| lists.iter().any(has)) else {
        return;
    };
    for (d, list) in devs.iter().zip(lists).filter(|(_, l)| !has(l)) {
        let old = prev_vec(prev, &str_(g(d, "device_name")));
        if old.is_some_and(|v| v.iter().any(|x| !x.is_null())) {
            *list = None;
        }
    }
}

/// 요금제 줄의 차례: 월요금 → 이름 → 번호(`build_car`가 세우는 차례와 같아요).
fn plan_cmp(a: &Value, b: &Value) -> Ordering {
    let fee = |p: &Value| num_(&p[2]);
    fee(a)
        .partial_cmp(&fee(b))
        .unwrap_or(Ordering::Equal)
        .then_with(|| js_cmp(&str_(&a[1]), &str_(&b[1])))
        .then_with(|| a[0].as_i64().cmp(&b[0].as_i64()))
}

/// 앞 판 통신사 `prev`에서 `codes` 단말이 쓰던(공시가 있던) 요금제 가운데 이번 표에 없는 줄을 제 차례 자리에 되살려요.
/// 이미 있는 공시 벡터의 그 자리는 `null`이에요.
fn revive_plans(car: &mut Value, prev: &Value, codes: &[String]) {
    let olds: Vec<&Vec<Value>> = codes.iter().filter_map(|c| prev_vec(prev, c)).collect();
    let rows = g(prev, "plans").as_array().into_iter().flatten();
    for (i, p) in rows.enumerate() {
        let used = |v: &&Vec<Value>| v.get(i).is_some_and(|x| !x.is_null());
        let Some(plans) = car["plans"].as_array_mut() else {
            return;
        };
        if !olds.iter().any(used) || plans.iter().any(|q| q[0] == p[0]) {
            continue;
        }
        let at = plans.partition_point(|q| plan_cmp(q, p) == Ordering::Less);
        plans.insert(at, p.clone());
        for v in car["vecs"].as_array_mut().into_iter().flatten() {
            if let Some(v) = v.as_array_mut() {
                v.insert(at, Value::Null);
            }
        }
    }
}

/// 요금제 목록을 끝내 못 받은 단말(`c.lists`의 `None`)을 앞 판 통신사 `prev`의 같은 단말 코드 줄의 공시로 채워요(2차
/// 점검 SRVREST-2: 몇 대만 못 받으면 그 단말이 그날 [상담]에서 사라졌어요). 단말 줄은 이번 목록 것이고, 공시 벡터만
/// 앞 판 것을 이번 요금제 차례로 옮겨요(앞 판에 없던 요금제는 `null`). 그 단말들만 쓰던 요금제는 이번 표에 없어서 앞 판
/// 줄을 되살려요(최종 점검 SRVSALES-1: 안 그러면 워치 · 키즈폰은 고를 요금제가 없어졌어요). 앞 판에도 없는 단말은 그대로
/// 빠지고, 단말 차례는 목록 차례 그대로예요. `car`는 같은 `c`로 `build_car`가 만든 것이고, 채운 단말 코드를 돌려줘요.
pub fn keep_prev_sups(car: &mut Value, c: &CarIn, prev: &Value) -> Vec<String> {
    if c.lists.iter().all(Option::is_some) {
        return Vec::new();
    }
    let missing = c.devs.iter().zip(&c.lists).filter(|(_, l)| l.is_none());
    let codes: Vec<String> = missing.map(|(d, _)| str_(g(d, "device_name"))).collect();
    revive_plans(car, prev, &codes);
    let plan_ids = |car: &Value| -> Vec<Option<i64>> {
        g(car, "plans")
            .as_array()
            .into_iter()
            .flatten()
            .map(|p| p[0].as_i64())
            .collect()
    };
    let (ids, old_ids) = (plan_ids(car), plan_ids(prev));
    let mut vecs: Vec<Value> = g(car, "vecs").as_array().cloned().unwrap_or_default();
    let mut vidx: HashMap<String, usize> = vecs
        .iter()
        .enumerate()
        .map(|(i, v)| (v.to_string(), i))
        .collect();
    let mut fresh = g(car, "devs")
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter();
    let mut devs = Vec::new();
    let mut kept = Vec::new();
    for (d, list) in c.devs.iter().zip(&c.lists) {
        if list.is_some() {
            devs.extend(fresh.next());
            continue;
        }
        let code = str_(g(d, "device_name"));
        let Some(old) = prev_vec(prev, &code) else {
            continue;
        };
        let vec: Vec<Value> = ids
            .iter()
            .map(|k| {
                old_ids
                    .iter()
                    .position(|o| o.is_some() && o == k)
                    .and_then(|at| old.get(at))
                    .cloned()
                    .unwrap_or(Value::Null)
            })
            .collect();
        let vec = Value::from(vec);
        let at = *vidx.entry(vec.to_string()).or_insert_with(|| {
            vecs.push(vec.clone());
            vecs.len() - 1
        });
        devs.push(dev_row(d, at));
        kept.push(code);
    }
    car["devs"] = Value::from(devs);
    car["vecs"] = Value::from(vecs);
    kept
}

/// 카드 줄 19칸(약속 1-1). [14]~[18]은 비워 두고 `apply_card_info`가 채워요.
fn card_rows(j: &Option<Value>, base: &str, imgs: &mut Vec<String>) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for x in opt_rows(j) {
        let name = str_(g(x, "card_name"));
        let idx = jnum(num_(g(x, "card_idx")));
        if name.is_empty() || !seen.insert(idx.to_string()) {
            continue;
        }
        let bf = card_txt_v(g(x, "benefit"));
        let pm = card_txt_v(g(x, "promotion_contents"));
        let im = str_(g(x, "card_image"));
        let url = if im.is_empty() {
            None
        } else {
            img_url(base, &im)
        };
        let pic = url.as_deref().map(img_id).unwrap_or_default();
        imgs.extend(url);
        out.push(json!([
            idx,
            name,
            jnum(num_(g(x, "monthly_discount"))),
            str_(g(x, "interest")),
            cut(&bf, 1500),
            [bf, pm],
            g(x, "promotion_name").clone(),
            cut(&pm, 1500),
            jnum(num_(g(x, "annual_fee_dom"))),
            jnum(num_(g(x, "annual_fee_int"))),
            pic,
            cut(&str_(g(x, "issue_contact")), 40),
            cut(&str_(g(x, "issue_method")), 60),
            cut(&card_txt_v(g(x, "contents")), 1000),
            "",
            "",
            "",
            0,
            "",
        ]));
    }
    out
}

/// 그림 글 → (그림 번호 또는 `""`), 등록할 주소는 `imgs`에.
fn img_cell(base: &str, raw: &Value, imgs: &mut Vec<String>) -> Value {
    let p = str_(raw);
    if p.is_empty() {
        return json!("");
    }
    match img_url(base, &p) {
        Some(u) => {
            let id = img_id(&u);
            imgs.push(u);
            json!(id)
        }
        None => json!(""),
    }
}

/// 카드 상세(`get_card_info`, 카드 번호 → 답의 `data`)로 카드 줄 [14]~[18]을 채우고 [11]이 비면 발급 전화를
/// 채워요(사본). 상세가 없는 카드는 빈 칸이에요. 그림 주소를 돌려줘요.
pub fn apply_card_info(car: &mut Value, infos: &HashMap<i64, Value>, base: &str) -> Vec<String> {
    let mut imgs = Vec::new();
    let empty = json!({});
    for t in ["pre", "post"] {
        let Some(list) = car
            .get_mut("cards")
            .and_then(|c| c.get_mut(t))
            .and_then(Value::as_array_mut)
        else {
            continue;
        };
        for row in list.iter_mut() {
            let Some(x) = row.as_array_mut() else {
                continue;
            };
            if x.is_empty() || !js_truthy(&x[0]) {
                continue;
            }
            let id = x[0]
                .as_i64()
                .or_else(|| x[0].as_f64().map(|f| f as i64))
                .unwrap_or(0);
            let d = infos.get(&id).unwrap_or(&empty);
            while x.len() < 19 {
                x.push(json!(""));
            }
            x[14] = json!(cut(&str_(g(d, "issue_url")), 500));
            x[15] = img_cell(base, g(d, "qr_image"), &mut imgs);
            x[16] = img_cell(base, g(d, "qr_event_image"), &mut imgs);
            x[17] = jnum(num_(g(d, "min_charge")));
            x[18] = json!(cut(&str_(g(d, "auto_transfer")), 40));
            if !js_truthy(&x[11]) && js_truthy(g(d, "issue_contact")) {
                x[11] = json!(cut(&str_(g(d, "issue_contact")), 40));
            }
        }
    }
    imgs
}

/// 상세를 한 번도 못 받은 카드의 결제 구분([18]). 빈 글은 화면 · 카드 발급 안내에 '자동이체 불필요'로 나와서 모르는 값에는
/// 쓰지 않아요.
const NO_CARD_INFO: &str = "자료 없음";

/// 상세를 못 받은 카드(`infos`에 번호가 없는 카드)의 [14]~[18]을 앞 판 통신사 `prev`의 같은 번호 카드 것으로 채워요([11]이
/// 비면 그것도). 앞 판에 없는 카드는 [18]을 '자료 없음'으로 적어요. `apply_card_info` 바로 다음에 불러요(최종 점검
/// SRVSALES-2). 앞 판 상세를 쓴 카드를 `{목록: {카드 번호: 그 상세를 실제로 받은 때}}`로 돌려줘요(`when(목록, 번호)`는
/// 앞 판 카드의 그때예요).
pub fn keep_card_info(
    car: &mut Value,
    infos: &HashMap<i64, Value>,
    prev: Option<&Value>,
    when: impl Fn(&str, i64) -> String,
) -> Map<String, Value> {
    let mut olds: HashMap<i64, (&str, &Vec<Value>)> = HashMap::new();
    for k in ["pre", "post"] {
        let list = prev.and_then(|p| g(p, "cards").get(k)?.as_array());
        for x in list.into_iter().flatten().filter_map(Value::as_array) {
            if let (19, Some(id)) = (x.len(), x[0].as_i64().filter(|i| *i != 0)) {
                olds.entry(id).or_insert((k, x));
            }
        }
    }
    let mut kept = Map::new();
    for t in ["pre", "post"] {
        let list = car.get_mut("cards").and_then(|c| c.get_mut(t));
        let rows = list.and_then(Value::as_array_mut).into_iter().flatten();
        let mut at = Map::new();
        for x in rows.filter_map(Value::as_array_mut) {
            let id = x[0].as_i64().unwrap_or(0);
            if infos.contains_key(&id) {
                continue;
            }
            let Some((k, old)) = olds.get(&id) else {
                x[18] = json!(NO_CARD_INFO);
                continue;
            };
            x[14..].clone_from_slice(&old[14..]);
            if !js_truthy(&x[11]) {
                x[11] = old[11].clone();
            }
            // 앞 판에서도 한 번도 못 받은 카드면 받은 때가 없어요.
            if old[18] != NO_CARD_INFO {
                at.insert(id.to_string(), json!(when(k, id)));
            }
        }
        if !at.is_empty() {
            kept.insert(t.to_string(), Value::Object(at));
        }
    }
    kept
}

/// 유선 상품 목록(유선 통신사 셋 × 종류 다섯, `get_internet_product_list` 답) →
/// `{SKB:{INTERNET:[[키, 이름, 월요금, 설치비, 속도]],…},…}`. 빈 키·겹친 키는 빼요. `None`은 `[]`.
pub fn build_wired(lists: &[[Option<Value>; 5]; 3]) -> Value {
    let mut out = Map::new();
    for (i, (wcar, _)) in WIRED.iter().enumerate() {
        let mut kinds = Map::new();
        for (k, t) in WTYPES.iter().enumerate() {
            let mut seen = HashSet::new();
            let list: Vec<Value> = opt_rows(&lists[i][k])
                .iter()
                .filter_map(|p| {
                    let key = str_(g(p, "product_key"));
                    if key.is_empty() || !seen.insert(key.clone()) {
                        return None;
                    }
                    Some(json!([
                        key,
                        str_(g(p, "product_name")),
                        jnum(num_(g(p, "product_price"))),
                        jnum(num_(g(p, "product_install"))),
                        jnum(num_(g(p, "internet_speed"))),
                    ]))
                })
                .collect();
            kinds.insert((*t).to_string(), Value::from(list));
        }
        out.insert((*wcar).to_string(), Value::Object(kinds));
    }
    Value::Object(out)
}

/// 단말 상세 답(`get_device_info`)의 색상 → (색 이름, 그림 주소)들(빈 이름은 빼요)과 등록할 주소.
pub fn colors_of(info: &Value, base: &str) -> (Vec<(String, Option<String>)>, Vec<String>) {
    let mut out = Vec::new();
    let mut imgs = Vec::new();
    let list = g(g(info, "data"), "color").as_array();
    for c in list.map(Vec::as_slice).unwrap_or(&[]) {
        let name = str_(g(c, "color_name"));
        if name.is_empty() {
            continue;
        }
        let raw = str_(g(c, "device_image"));
        let url = if raw.is_empty() {
            None
        } else {
            img_url(base, &raw)
        };
        imgs.extend(url.clone());
        out.push((name, url));
    }
    (out, imgs)
}

/// 요금제 상세(`get_mobile_plan_info` 답, 사본 `getPlanInfo`). 이름이 비면 `None`(제로노트에 없음).
pub fn plan_detail(r: &Value) -> Option<Value> {
    let d = g(r, "data");
    if !js_truthy(d) || !js_truthy(g(d, "plan_name")) {
        return None;
    }
    let txt = detail_txt(&str_(g(d, "plan_contents")), 2);
    Some(json!({
        "voice": str_(g(d, "voice")),
        "sms": str_(g(d, "sms")),
        "data_text": str_(g(d, "data")),
        "video": str_(g(d, "video")),
        "txt": cut(&txt, 3000),
    }))
}

/// 유선 상품 상세(`get_internet_product` 답, 사본 `getWiredInfo`). 글이 비면 `None`.
pub fn wired_detail(r: &Value) -> Option<Value> {
    let c = g(g(r, "data"), "contents");
    if !js_truthy(c) {
        return None;
    }
    let txt = detail_txt(&js_string(c), 1);
    Some(json!({ "txt": cut(&txt, 1500), "ch": channels(&txt) }))
}

/// 사본 `getDevCard`의 `unit`: 값이 있고 '미지원'·'없음'이 아니면 단위를 붙여요.
fn unit(v: &Value, u: &Value) -> String {
    let v = str_(v);
    if !v.is_empty() && !v.contains("미지원") && !v.contains("없음") {
        v + &str_(u)
    } else {
        v
    }
}

fn join_some(parts: &[String], sep: &str) -> String {
    parts
        .iter()
        .filter(|p| !p.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join(sep)
}

/// 단말 상세(`get_device_info` 답, 사본 `getDevCard`의 `out`). 그림 칸은 그림 번호, 그림 없는 색상은 빼요.
pub fn device_detail(r: &Value, base: &str) -> (Option<Value>, Vec<String>) {
    let d = g(r, "data");
    if !js_truthy(d) {
        return (None, Vec::new());
    }
    let s = |k: &str| str_(g(d, k));
    let pre = |label: &str, v: String| {
        if v.is_empty() {
            v
        } else {
            format!("{label}{v}")
        }
    };
    let mut cam = join_some(
        &[
            pre("전면 ", s("camera_main_f")),
            pre("후면 ", s("camera_main_b")),
        ],
        " / ",
    );
    if cam.is_empty() {
        cam = s("camera_info");
    }
    if cam.is_empty() {
        cam = s("camera");
    }
    let size = s("size");
    let display = join_some(
        &[
            s("display"),
            if size.is_empty() {
                size
            } else {
                format!("({size}인치)")
            },
        ],
        " ",
    );
    let battery = join_some(
        &[
            unit(g(d, "battery"), g(d, "battery_unit")),
            s("usim"),
            s("charge_type"),
        ],
        " / ",
    );
    let ram = s("ram");
    let memory = join_some(
        &[
            if ram.is_empty() {
                ram
            } else {
                format!("{ram}GB")
            },
            pre("내장 ", unit(g(d, "memory_emb"), g(d, "memory_emb_unit"))),
            if s("memory_ext").is_empty() {
                String::new()
            } else {
                format!("외장 {}", unit(g(d, "memory_ext"), g(d, "memory_ext_unit")))
            },
        ],
        " / ",
    );
    let spec: Vec<Value> = [
        ("CPU", s("cpu")),
        ("디스플레이", display),
        ("카메라", cam),
        ("배터리", battery),
        ("메모리", memory),
    ]
    .into_iter()
    .filter(|(_, v)| !v.is_empty())
    .map(|(k, v)| json!([k, v]))
    .collect();
    let mut imgs = Vec::new();
    let colors: Vec<Value> = g(d, "color")
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(|c| {
            let raw = str_(g(c, "device_image"));
            if raw.is_empty() {
                return None;
            }
            let u = img_url(base, &raw)?;
            let id = img_id(&u);
            imgs.push(u);
            Some(json!([str_(g(c, "color_name")), id]))
        })
        .collect();
    let out = json!({
        "name": s("model_name"),
        "maker": s("manufacturer_name"),
        "net": s("network_type"),
        "spec": spec,
        "colors": colors,
    });
    (Some(out), imgs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sales::web::img_id;
    use serde_json::{json, Value};
    use std::collections::HashMap;

    const ZN: &str = "https://zn.example.com";

    fn dev(idx: i64, code: &str, name: &str, rel: &str, price: &str, group: &str) -> Value {
        json!({"device_idx": idx, "device_name": code, "model_name": name, "release_dt": rel,
               "factory_price": price, "manufacturer_name": "삼성", "product_group": group})
    }

    fn plan(idx: Value, name: &str, price: &str, join: &str, sup: [&str; 3]) -> Value {
        json!({"plan_idx": idx, "plan_name": name, "price": price, "data": "10GB", "voice": "기본",
               "join_yn": join, "support_money_mnp": sup[0], "support_money_change": sup[1],
               "support_money": sup[2]})
    }

    fn card(idx: Value, name: &str) -> Value {
        json!({"card_idx": idx, "card_name": name, "monthly_discount": "15,000", "interest": "연 5%",
               "benefit": "<b>최대</b>&nbsp;10,000원<br/>실적&amp;30만",
               "promotion_name": "봄 행사", "promotion_contents": "추가 5,000원<br>~'26.12.31",
               "annual_fee_dom": "10,000", "annual_fee_int": 12000, "card_image": "/c/1.png",
               "issue_contact": "", "issue_method": "온라인", "contents": "<p>상세</p>"})
    }

    #[test]
    fn pick_devs_filters_group_and_date() {
        let list = json!({"data": [
            dev(101, "SM-T001N", "시험폰", "2025-02-07", "1,155,000", "PHONE"),
            dev(102, "SM-X002N", "시험 탭", "2025-03-01", "880,000", "TABLET"),
            dev(103, "SM-T003N", "옛 시험폰", "2024-05-31", "500000", "PHONE"),
            dev(104, "ACC-1", "액세서리", "2025-01-01", "10000", "ACCESSORY"),
            dev(105, "SM-T005N", "경계 시험폰", "2024-06-01", "700000", "PHONE"),
            dev(106, "KW-1", "시험 워치", "2025-01-01", "300000", "SMARTWATCH"),
        ]});
        let picked: Vec<String> = pick_devs(&list)
            .iter()
            .map(|d| d["device_name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(picked, ["SM-T001N", "SM-X002N", "SM-T005N", "KW-1"]);
        assert!(pick_devs(&json!({})).is_empty());
        assert!(pick_devs(&json!({"data": "x"})).is_empty());
    }

    fn car_in() -> CarIn {
        let l1 = json!({"data": [
            plan(json!("2901"), "시험 프라임", "89,000", "S", ["500,000", "500,000", "500,000"]),
            plan(json!(2902), "시험 베이직", "55000", "Y", ["293,450", "200000", "100000"]),
            plan(json!(2903), "0원 요금제", "0", "S", ["1", "1", "1"]),
            plan(json!(2904), "가 요금제", "55000", "N", ["0", "0", ""]),
        ]});
        let l2 = json!({"data": [
            plan(json!(2901), "다른 이름", "99000", "N", ["300000", "200000", "100000"]),
            plan(json!(2905), "태블릿 요금제", "33000", "S", ["100000", "100000", "100000"]),
        ]});
        CarIn {
            devs: vec![
                dev(
                    101,
                    "SM-T001N",
                    "갤럭시 시험폰 256GB",
                    "2025-02-07",
                    "1,155,000",
                    "PHONE",
                ),
                dev(
                    102,
                    "SM-X002N",
                    "갤럭시 탭 시험",
                    "2025-03-01",
                    "880,000",
                    "TABLET",
                ),
                dev(
                    105,
                    "SM-T005N",
                    "경계 시험폰",
                    "2024-06-01",
                    "700000",
                    "PHONE",
                ),
                dev(107, "SM-T007N", "공시 없는 폰", "2025-01-01", "1", "PHONE"),
            ],
            lists: vec![Some(l1.clone()), Some(l2), Some(l1), None],
            sups: Some(json!({"data": [
                {"service_name": "하 부가", "service_fee": "9,900", "service_type": "부가"},
                {"service_name": "가 부가", "service_fee": 3300, "service_type": "부가"},
                {"service_name": "하 부가", "service_fee": "9900", "service_type": "부가"},
                {"service_name": "", "service_fee": 100, "service_type": "부가"},
                {"service_name": "하 부가", "service_fee": 5500, "service_type": "유료"},
            ]})),
            ins: Some(json!({"data": [
                {"insurance_name": "파손 시험", "insurance_fee": "5,500", "target_device": "아이폰", "compensation_type": "파손"},
                {"insurance_name": "파손 시험", "insurance_fee": 5500, "target_device": "아이폰", "compensation_type": "다른 글"},
                {"insurance_name": "파손 시험", "insurance_fee": 5500, "target_device": "갤럭시", "compensation_type": "파손"},
            ]})),
            usim: Some(json!({"data": [{"usim_type": "일반 유심", "usim_fee": "7,700"}]})),
            pre: Some(
                json!({"data": [card(json!("11"), "시험카드"), card(json!(11), "겹친 카드"), card(json!(12), "")]}),
            ),
            post: None,
        }
    }

    #[test]
    fn build_car_matches_rules() {
        let (car, imgs) = build_car(&car_in(), ZN);
        assert_eq!(
            car["plans"],
            json!([
                [2905, "태블릿 요금제", 33000, "10GB", "기본", "S"],
                [2904, "가 요금제", 55000, "10GB", "기본", "N"],
                [2902, "시험 베이직", 55000, "10GB", "기본", "Y"],
                [2901, "시험 프라임", 89000, "10GB", "기본", "S"],
            ])
        );
        assert_eq!(
            car["vecs"],
            json!([
                [null, 0, [2934.5, 2000, 1000], 5000],
                [1000, null, null, [3000, 2000, 1000]],
            ])
        );
        assert_eq!(
            car["devs"],
            json!([
                [
                    "SM-T001N",
                    "갤럭시 시험폰 256GB",
                    "2025-02-07",
                    1155000,
                    "삼성",
                    0,
                    "PHONE"
                ],
                [
                    "SM-X002N",
                    "갤럭시 탭 시험",
                    "2025-03-01",
                    880000,
                    "삼성",
                    1,
                    "TABLET"
                ],
                [
                    "SM-T005N",
                    "경계 시험폰",
                    "2024-06-01",
                    700000,
                    "삼성",
                    0,
                    "PHONE"
                ],
            ])
        );
        assert_eq!(
            car["sups"],
            json!([
                ["가 부가", 3300, "부가"],
                ["하 부가", 9900, "부가"],
                ["하 부가", 5500, "유료"]
            ])
        );
        assert_eq!(
            car["ins"],
            json!([
                ["파손 시험", 5500, "아이폰", "파손"],
                ["파손 시험", 5500, "갤럭시", "파손"]
            ])
        );
        assert_eq!(car["usim"], json!([["일반 유심", 7700]]));
        assert_eq!(car["cards"]["post"], json!([]));
        assert_eq!(imgs, ["https://zn.example.com/c/1.png"]);
    }

    #[test]
    fn vec_is_one_number_only_when_all_three_match() {
        let l = json!({"data": [
            plan(json!(1), "가", "10000", "S", ["100000", "100000", "50000"]),
            plan(json!(2), "나", "20000", "S", ["70000", "70000", "70000"]),
        ]});
        let c = CarIn {
            devs: vec![dev(1, "A", "에이", "2025-01-01", "1", "PHONE")],
            lists: vec![Some(l)],
            sups: None,
            ins: None,
            usim: None,
            pre: None,
            post: None,
        };
        let (car, imgs) = build_car(&c, ZN);
        assert_eq!(car["vecs"], json!([[[1000, 1000, 500], 700]]));
        assert_eq!(car["cards"], json!({"pre": [], "post": []}));
        assert!(imgs.is_empty());
    }

    #[test]
    fn card_row_19_fields() {
        let mut input = car_in();
        let long = "가".repeat(2000);
        if let Some(pre) = input.pre.as_mut() {
            pre["data"][0]["benefit"] = json!(long);
        }
        let (car, _) = build_car(&input, ZN);
        let rows = car["cards"]["pre"].as_array().unwrap();
        assert_eq!(rows.len(), 1, "겹친 번호·빈 이름은 빠져요");
        let r = rows[0].as_array().unwrap();
        assert_eq!(r.len(), 19);
        assert_eq!(r[0], json!(11));
        assert_eq!(r[1], json!("시험카드"));
        assert_eq!(r[2], json!(15000));
        assert_eq!(r[3], json!("연 5%"));
        assert_eq!(r[4].as_str().unwrap().chars().count(), 1500);
        assert_eq!(
            r[5][0].as_str().unwrap().chars().count(),
            2000,
            "[5]는 자르지 않아요"
        );
        assert_eq!(r[5][1], json!("추가 5,000원 ~'26.12.31"));
        assert_eq!(r[6], json!("봄 행사"));
        assert_eq!(r[7], json!("추가 5,000원 ~'26.12.31"));
        assert_eq!((r[8].clone(), r[9].clone()), (json!(10000), json!(12000)));
        assert_eq!(r[10], json!(img_id("https://zn.example.com/c/1.png")));
        assert_eq!((r[11].clone(), r[12].clone()), (json!(""), json!("온라인")));
        assert_eq!(r[13], json!("상세"));
        assert_eq!(
            r[14..19],
            [json!(""), json!(""), json!(""), json!(0), json!("")]
        );
    }

    /// 최종 점검 SRVSALES-1: 요금제 없이 온 답은 앞 판에 공시가 있던 단말만, 그리고 다른 단말은 요금제를 받았을 때만 못
    /// 받은 것으로 바꿔요.
    #[test]
    fn empty_answers_count_as_missing_only_with_previous_support() {
        let devs: Vec<Value> = ["SM-T001N", "SM-T002N", "SM-T003N", "SM-T004N", "SM-T005N"]
            .iter()
            .enumerate()
            .map(|(i, code)| dev(i as i64, code, "가상폰", "2025-02-07", "1000", "PHONE"))
            .collect();
        let ok =
            json!({"data": [plan(json!(1), "가상요금제", "55,000", "Y", ["100", "100", "100"])]});
        let (empty, err) = (json!({"data": []}), json!({"error": "busy"}));
        // 1번은 요금제를 받음 · 2번은 앞 판에 공시(0원도 공시예요) · 3번은 앞 판도 빈 줄 · 4번은 앞 판에 없음 · 5번은 오류 글.
        let lists = [&ok, &empty, &empty, &empty, &err].map(|v| Some(v.clone()));
        let prev = json!({
            "devs": [["SM-T001N", "", "", 0, "", 0, ""], ["SM-T002N", "", "", 0, "", 1, ""],
                     ["SM-T003N", "", "", 0, "", 2, ""], ["SM-T005N", "", "", 0, "", 0, ""]],
            "vecs": [[5000, null], [null, 0], [null, null]],
        });
        let mut got = lists.clone();
        empty_as_missing(&devs, &mut got, Some(&prev));
        let kept: Vec<bool> = got.iter().map(Option::is_some).collect();
        assert_eq!(kept, [true, false, true, true, false]);
        // 앞 판이 없거나, 요금제를 받은 단말이 하나도 없으면 그대로예요.
        let mut got = lists.clone();
        empty_as_missing(&devs, &mut got, None);
        assert_eq!(got, lists);
        let all_empty = [&empty, &empty, &err, &empty, &empty].map(|v| Some(v.clone()));
        let mut got = all_empty.clone();
        empty_as_missing(&devs, &mut got, Some(&prev));
        assert_eq!(got, all_empty);
    }

    /// 폰 · 워치 · 태블릿 한 대씩과 요금제 목록 답. 워치만 쓰는 요금제가 표의 맨 앞 · 가운데 · 맨 뒤에 있어요.
    fn phone_watch_tablet(lists: [Option<Value>; 3]) -> CarIn {
        let codes = [
            ("SM-T001N", "PHONE"),
            ("SM-R002N", "SMARTWATCH"),
            ("SM-X003N", "TABLET"),
        ];
        let devs = codes
            .iter()
            .enumerate()
            .map(|(i, (code, grp))| dev(i as i64, code, "가상 기기", "2025-02-07", "1000", grp));
        CarIn {
            devs: devs.collect(),
            lists: lists.to_vec(),
            ..car_in()
        }
    }

    fn own_lists() -> [Value; 3] {
        let p = |id: i64, name: &str, fee: &str| {
            plan(json!(id), name, fee, "Y", ["100,000", "50,000", "0"])
        };
        [
            json!({"data": [p(10, "나 요금제", "55,000"), p(20, "가 요금제", "70,000")]}),
            json!({"data": [
                p(40, "가 요금제", "99,000"),
                p(12, "나 요금제", "55,000"),
                p(30, "가 요금제", "55,000"),
                p(20, "가 요금제", "70,000"),
                p(5, "하 요금제", "11,000"),
            ]}),
            json!({"data": [p(7, "가 요금제", "33,000")]}),
        ]
    }

    fn plan_ids(car: &Value) -> Vec<i64> {
        let plans = car["plans"].as_array().unwrap().iter();
        plans.map(|p| p[0].as_i64().unwrap()).collect()
    }

    /// 최종 점검 SRVSALES-1(검토 반영): 못 받은 단말이 쓰던 요금제는 제 차례(월요금 → 이름 → 번호)에 되살아나요. 그래서
    /// 나머지 답이 그대로면 요금제 표도, 단말마다의 공시도 앞 판과 똑같아요.
    #[test]
    fn missing_phone_brings_back_its_own_plans_in_order() {
        let [phone, watch, tablet] = own_lists().map(Some);
        let (prev, _) = build_car(
            &phone_watch_tablet([phone.clone(), watch, tablet.clone()]),
            ZN,
        );
        assert_eq!(plan_ids(&prev), [5, 7, 30, 10, 12, 20, 40]);
        let input = phone_watch_tablet([phone.clone(), None, tablet]);
        let (mut car, _) = build_car(&input, ZN);
        assert_eq!(plan_ids(&car), [7, 10, 20]);
        assert_eq!(keep_prev_sups(&mut car, &input, &prev), ["SM-R002N"]);
        assert_eq!(car["plans"], prev["plans"]);
        for i in 0..3 {
            let (new, old) = (&car["devs"][i], &prev["devs"][i]);
            assert_eq!(new[0], old[0], "단말 차례");
            assert_eq!(vec_of(&car, new), vec_of(&prev, old), "{}", new[0]);
        }
        // 받은 단말에서 없어진 요금제(태블릿의 7번)는 되살리지 않아요.
        let input = phone_watch_tablet([phone, None, Some(json!({"data": []}))]);
        let (mut car, _) = build_car(&input, ZN);
        keep_prev_sups(&mut car, &input, &prev);
        assert_eq!(plan_ids(&car), [5, 30, 10, 12, 20, 40]);
    }

    #[test]
    fn plans_besides_leaves_out_plans_of_those_phones_only() {
        let (prev, _) = build_car(&phone_watch_tablet(own_lists().map(Some)), ZN);
        let n = |codes: &[&str]| {
            let codes: Vec<String> = codes.iter().map(|c| c.to_string()).collect();
            plans_besides(&prev, &codes)
        };
        assert_eq!(n(&[]), 7);
        assert_eq!(n(&["SM-R002N"]), 3, "폰도 쓰는 20번은 남아요");
        assert_eq!(n(&["SM-T001N", "SM-R002N"]), 1);
        assert_eq!(n(&["SM-T009N"]), 7, "앞 판에 없던 단말");
        assert_eq!(plans_besides(&json!({}), &[]), 0);
    }

    #[test]
    fn card_info_fills_14_to_18() {
        let (mut car, _) = build_car(&car_in(), ZN);
        let mut infos = HashMap::new();
        infos.insert(
            11,
            json!({"issue_url": "https://card.example.com/apply", "qr_image": "/qr/1.png",
                   "qr_event_image": "https://192.168.0.9/e.png", "min_charge": "10,000",
                   "auto_transfer": "자동이체", "issue_contact": "1500-0000"}),
        );
        let imgs = apply_card_info(&mut car, &infos, ZN);
        let r = &car["cards"]["pre"][0];
        assert_eq!(r[14], json!("https://card.example.com/apply"));
        assert_eq!(r[15], json!(img_id("https://zn.example.com/qr/1.png")));
        assert_eq!(r[16], json!(""), "안쪽 주소 그림은 등록하지 않아요");
        assert_eq!(r[17], json!(10000));
        assert_eq!(r[18], json!("자동이체"));
        assert_eq!(
            r[11],
            json!("1500-0000"),
            "발급 전화가 비면 상세에서 채워요"
        );
        assert_eq!(imgs, ["https://zn.example.com/qr/1.png"]);
    }

    /// 최종 점검 SRVSALES-2: 상세를 못 받은 카드만 앞 판의 같은 번호 카드 것을 써요(발급 전화는 비었을 때만). 앞 판에 없거나 앞
    /// 판도 못 받은 카드는 '자료 없음'이고 받은 때가 없어요.
    #[test]
    fn missing_card_info_uses_previous_row() {
        let row = |id: i64, tel: &str, url: &str, auto: &str| {
            let mut x = vec![json!(""); 19];
            x[0] = json!(id);
            x[11] = json!(tel);
            x[14] = json!(url);
            x[18] = json!(auto);
            Value::from(x)
        };
        let blank = |id: i64, tel: &str| row(id, tel, "", "");
        let url = "https://card.example.com/apply";
        let prev = json!({"cards": {
            "pre": [row(11, "1588-0000", url, "자동이체"), row(12, "1588-0000", url, "자동이체"),
                    row(13, "", "", "자료 없음")],
            "post": [row(15, "", url, "")],
        }});
        let mut car = json!({"cards": {
            "pre": [blank(11, ""), blank(12, "1500-0000"), blank(13, ""), blank(14, ""), blank(16, ""),
                    blank(0, "")],
            "post": [blank(15, "")],
        }});
        let infos = HashMap::from([(16, json!({"auto_transfer": ""}))]);
        let kept = keep_card_info(&mut car, &infos, Some(&prev), |k, id| format!("{k} {id}"));
        let want = json!({
            "pre": [row(11, "1588-0000", url, "자동이체"), row(12, "1500-0000", url, "자동이체"),
                    row(13, "", "", "자료 없음"), row(14, "", "", "자료 없음"), blank(16, ""),
                    row(0, "", "", "자료 없음")],
            "post": [row(15, "", url, "")],
        });
        assert_eq!(car["cards"], want);
        let at = json!({"pre": {"11": "pre 11", "12": "pre 12"}, "post": {"15": "post 15"}});
        assert_eq!(Value::Object(kept), at);
        // 앞 판이 아예 없으면 못 받은 카드는 모두 '자료 없음'이에요.
        let mut first = json!({"cards": {"pre": [blank(11, "")], "post": []}});
        assert!(keep_card_info(&mut first, &infos, None, |_, _| String::new()).is_empty());
        assert_eq!(first["cards"]["pre"][0][18], "자료 없음");
    }

    #[test]
    fn wired_dedup() {
        let row = |k: &str, n: &str| {
            json!({"product_key": k, "product_name": n, "product_price": "38,500",
                                            "product_install": 36000, "internet_speed": "1000"})
        };
        let mut lists: [[Option<Value>; 5]; 3] = Default::default();
        lists[0][0] = Some(
            json!({"data": [row("k1", "기가 1G"), row("k1", "겹침"), row("", "빈 키"), row("k2", "500M")]}),
        );
        lists[2][4] = Some(json!({"data": []}));
        let w = build_wired(&lists);
        assert_eq!(
            w["SKB"]["INTERNET"],
            json!([
                ["k1", "기가 1G", 38500, 36000, 1000],
                ["k2", "500M", 38500, 36000, 1000]
            ])
        );
        assert_eq!(w["SKB"]["WIFI"], json!([]));
        assert_eq!(w["LGUPLUS"]["PHONE"], json!([]));
        assert_eq!(w["KT"]["TV"], json!([]));
        assert_eq!(w.as_object().unwrap().len(), 3);
    }

    #[test]
    fn colors_keep_named_rows() {
        let info = json!({"data": {"color": [
            {"color_name": "아이시 블루", "device_image": "https://img.example.com/b.png"},
            {"color_name": "실버", "device_image": ""},
            {"color_name": "", "device_image": "https://img.example.com/x.png"},
            {"color_name": "블랙", "device_image": "http://img.example.com/k.png"},
        ]}});
        let (colors, imgs) = colors_of(&info, ZN);
        assert_eq!(
            colors,
            vec![
                (
                    "아이시 블루".to_string(),
                    Some("https://img.example.com/b.png".to_string())
                ),
                ("실버".to_string(), None),
                ("블랙".to_string(), None),
            ]
        );
        assert_eq!(imgs, ["https://img.example.com/b.png"]);
        assert!(colors_of(&json!({"data": null}), ZN).0.is_empty());
    }

    #[test]
    fn details() {
        assert_eq!(plan_detail(&json!({"data": {"plan_name": ""}})), None);
        assert_eq!(plan_detail(&json!({})), None);
        let p = plan_detail(
            &json!({"data": {"plan_name": "시험", "voice": "무제한", "sms": "기본",
            "data": "100GB", "video": "300분", "plan_contents": "혜택\n하나<br>둘<br><br><br>셋"}}),
        )
        .unwrap();
        assert_eq!(p["data_text"], json!("100GB"));
        assert!(p.get("data").is_none());
        assert_eq!(p["txt"], json!("혜택 하나\n둘\n\n셋"));
        assert_eq!(
            (p["voice"].clone(), p["sms"].clone(), p["video"].clone()),
            (json!("무제한"), json!("기본"), json!("300분"))
        );
        let long =
            plan_detail(&json!({"data": {"plan_name": "x", "plan_contents": "가".repeat(4000)}}))
                .unwrap();
        assert_eq!(long["txt"].as_str().unwrap().chars().count(), 3000);

        assert_eq!(wired_detail(&json!({"data": {"contents": ""}})), None);
        assert_eq!(wired_detail(&json!({"data": null})), None);
        let w =
            wired_detail(&json!({"data": {"contents": "기본<br>\n\n인기 채널 236개"}})).unwrap();
        assert_eq!(w, json!({"txt": "기본\n인기 채널 236개", "ch": 236}));

        let info = json!({"data": {"model_name": "갤럭시 시험", "manufacturer_name": "삼성",
            "network_type": "5G", "cpu": "시험칩", "display": "AMOLED", "size": "6.2",
            "camera_main_f": "12MP", "camera_main_b": "", "camera_info": "무시",
            "battery": "미지원", "battery_unit": "mAh", "usim": "eSIM", "charge_type": "",
            "ram": "12", "memory_emb": "256", "memory_emb_unit": "GB", "memory_ext": "",
            "color": [{"color_name": "블루", "device_image": "https://img.example.com/b.png"},
                      {"color_name": "실버", "device_image": ""}]}});
        let (d, imgs) = device_detail(&info, ZN);
        let d = d.unwrap();
        assert_eq!(d["name"], json!("갤럭시 시험"));
        assert_eq!(d["maker"], json!("삼성"));
        assert_eq!(d["net"], json!("5G"));
        assert_eq!(
            d["spec"],
            json!([
                ["CPU", "시험칩"],
                ["디스플레이", "AMOLED (6.2인치)"],
                ["카메라", "전면 12MP"],
                ["배터리", "미지원 / eSIM"],
                ["메모리", "12GB / 내장 256GB"]
            ])
        );
        assert_eq!(
            d["colors"],
            json!([["블루", img_id("https://img.example.com/b.png")]])
        );
        assert_eq!(imgs, ["https://img.example.com/b.png"]);
        let (d2, _) = device_detail(
            &json!({"data": {"battery": "4000", "battery_unit": "mAh", "camera_info": "후면 50MP"}}),
            ZN,
        );
        assert_eq!(
            d2.unwrap()["spec"],
            json!([["카메라", "후면 50MP"], ["배터리", "4000mAh"]])
        );
        assert_eq!(device_detail(&json!({"data": null}), ZN).0, None);
    }
}
