//! 받기 한 번(약속 0-3, 사본 `refreshData_`): 제로노트를 불러 자료 묶음(약속 1-1)을 만들고 파일로 둬요.
//! 일꾼 넷이 나눠 부르고, 실패하면 1초 → 2초 → 4초 쉬고 다시 해요. 다시 해도 안 된 부름이 연달아 다섯이면
//! 멈춰요. 못 받은 부분은 앞 판 것을 쓰고 `notes`·`cv`로 알려요. 로그에는 부르는 이름과 결과 종류만 적어요.

use super::parse::{self, CarIn};
use super::text::{js_string, str_};
use super::web::{img_id, zn_url, SalesWeb};
use super::{diff, newitems, store, CARS, CAR_SHORT, DEF_PLAN, WIRED, WTYPES};
use crate::auth::lockout;
use crate::error::{ApiError, Code};
use crate::events::{Actor, SETTINGS_CHANGED};
use crate::limits::{
    SALES_AT_ONCE, SALES_COLORS_PER_RUN, SALES_REPLY_MAX, SALES_RETRIES, SALES_STOP_AFTER,
};
use crate::log::Log;
use crate::St;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tokio::runtime::Handle;

/// 멈췄을 때의 문제 글(약속 0-3).
pub const STOPPED: &str = "제로노트가 계속 안 돼요(사이트 점검 중일 수 있어요)";
/// 고를 수 있는 단계(카드 상세·유선·색상)에서 멈췄을 때의 문제 글: 받기는 버리지 않고 못 받은 것을 앞 판으로 채워요.
pub const STOPPED_PART: &str =
    "제로노트가 계속 안 돼 중간에 멈췄어요 · 못 받은 것은 앞 자료를 써요";
/// 서버를 끄느라 받기를 멈췄을 때의 문제 글(알림은 보내지 않아요).
pub const EXITING: &str = "서버를 끄느라 받기를 멈췄어요";
/// 새로 받은 통신사가 하나도 없을 때의 문제 글(받기는 실패예요).
pub const NO_FRESH: &str = "통신사 셋 모두 새 자료를 못 받았어요";
/// 자료 묶음이 6MB를 넘을 때의 문제 글.
pub const TOO_BIG: &str = "자료가 너무 커요";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

// ---------- 부르는 주소 ----------

/// 제로노트 부름 하나: 로그에 적는 이름과 주소(주소는 로그에 적지 않아요).
pub struct Req {
    pub name: &'static str,
    pub url: String,
}

fn req(base: &str, name: &'static str, query: &[(&str, &str)]) -> Req {
    Req {
        name,
        url: zn_url(base, name, query),
    }
}

pub fn req_devices(base: &str, car: &str) -> Req {
    req(base, "get_device_list", &[("telecom_id", car)])
}

pub fn req_plans(base: &str, car: &str, device_idx: &str) -> Req {
    req(
        base,
        "get_mobile_plan_list",
        &[("telecom_id", car), ("device_idx", device_idx)],
    )
}

pub fn req_sups(base: &str, car: &str) -> Req {
    let plan = DEF_PLAN(car).to_string();
    req(
        base,
        "get_sup_service_list",
        &[("telecom_id", car), ("plan_idx", &plan), ("keyword", "")],
    )
}

pub fn req_ins(base: &str, car: &str) -> Req {
    req(base, "get_insurance_list", &[("telecom_id", car)])
}

pub fn req_usim(base: &str, car: &str) -> Req {
    req(base, "get_usim_list", &[("telecom_id", car)])
}

/// 카드 목록: `kind`는 `PRE`(제휴카드)·`POST`(DC카드).
pub fn req_cards(base: &str, car: &str, kind: &str) -> Req {
    req(
        base,
        "get_card_list",
        &[
            ("telecom_id", car),
            ("card_type", "LIGHT"),
            ("sort_type", ""),
            ("dif_card_idx", ""),
            ("category", kind),
        ],
    )
}

pub fn req_card_info(base: &str, card_idx: i64) -> Req {
    let i = card_idx.to_string();
    req(base, "get_card_info", &[("card_idx", &i)])
}

pub fn req_wired(base: &str, wcar: &str, kind: &str) -> Req {
    req(
        base,
        "get_internet_product_list",
        &[
            ("broadband_id", wcar),
            ("product_type", kind),
            ("product_group", ""),
        ],
    )
}

pub fn req_device_info(base: &str, device_idx: &str) -> Req {
    req(base, "get_device_info", &[("device_idx", device_idx)])
}

// ---------- 시작 ----------

/// 받기를 시작한 까닭(받기 기록 `why`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    /// 매일 09:15 자동 받기.
    Daily,
    /// 마지막 성공 판의 파일이 없어서(되살린 뒤) 자동으로.
    Missing,
    /// 사람이 [지금 받기]를 누름.
    Manual,
}

impl Why {
    pub fn as_str(self) -> &'static str {
        match self {
            Why::Daily => "daily",
            Why::Missing => "missing",
            Why::Manual => "manual",
        }
    }
}

/// 받기를 시작해요(런타임 안에서 불러요). 주소가 비면 `sales_off`, 받는 중이면 `(그 번호, false)`,
/// 아니면 기록을 넣고 막는 일 하나로 받기를 돌린 뒤 `(새 번호, true)`. `by`는 `auto` 또는 사람 이름이에요.
pub fn start(st: &St, by: &str, why: Why) -> Result<(i64, bool), ApiError> {
    let mut running = lock(&st.sales.running);
    if let Some(run) = *running {
        return Ok((run, false));
    }
    let base = st
        .db
        .read_sync(|c| store::source_get(c).map_err(ApiError::from))?;
    if base.is_empty() {
        return Err(ApiError::of(Code::SalesOff));
    }
    let now = st.clock.now_ms();
    let by_name = by.to_string();
    let run = st.db.write_sync(move |tx| {
        store::run_start(tx, &by_name, why.as_str(), now).map_err(ApiError::from)
    })?;
    *running = Some(run);
    drop(running);
    let st2 = Arc::clone(st);
    let rt = Handle::current();
    tokio::task::spawn_blocking(move || run_blocking(st2, run, why != Why::Manual, base, rt));
    Ok((run, true))
}

// ---------- 부르기 ----------

/// '연달아 5'(약속 0-3): 일꾼 넷을 합친 끝난 차례로 세요.
#[derive(Default, Debug)]
pub struct Streak {
    pub n: u32,
}

impl Streak {
    /// 부름 하나가 끝났어요(`ok`: 성공). 다시 해도 안 된 부름이 연달아 `SALES_STOP_AFTER`개가 되면 참(멈출 때).
    pub fn note(&mut self, ok: bool) -> bool {
        if ok {
            self.n = 0;
            false
        } else {
            self.n += 1;
            self.n >= SALES_STOP_AFTER
        }
    }
}

/// 받기 하나의 부르는 사람: 다시 하기 · 연달아 세기 · 멈춤 · 부른 수. 서버를 끄라는 요청도 멈춤이에요(마지막 점검 A3).
struct Caller<'a> {
    web: &'a dyn SalesWeb,
    log: &'a Log,
    core: &'a crate::ops::Core,
    streak: Mutex<Streak>,
    calls: AtomicI64,
    failed: AtomicI64,
    stopped: AtomicBool,
}

impl<'a> Caller<'a> {
    fn new(web: &'a dyn SalesWeb, log: &'a Log, core: &'a crate::ops::Core) -> Caller<'a> {
        Caller {
            web,
            log,
            core,
            streak: Mutex::new(Streak::default()),
            calls: AtomicI64::new(0),
            failed: AtomicI64::new(0),
            stopped: AtomicBool::new(false),
        }
    }

    fn stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst) || self.exiting()
    }

    /// 서버를 끄라는 요청이 왔나요(남은 부름을 하지 않고 받기를 끝내요).
    fn exiting(&self) -> bool {
        self.core.exit_requested().is_some()
    }

    /// 멈춘 까닭 글: 서버를 끄는 중이면 `EXITING`, 아니면 `STOPPED`.
    fn stop_why(&self) -> &'static str {
        if self.exiting() {
            EXITING
        } else {
            STOPPED
        }
    }

    /// 부름 하나(실패하면 `SALES_RETRIES`번 더). 답이 JSON이 아니어도 실패예요. 멈췄으면 부르지 않고 `None`.
    fn one(&self, r: &Req) -> Option<Value> {
        let mut last = String::new();
        for n in 0..=SALES_RETRIES {
            if self.stopped() {
                return None;
            }
            if n > 0 {
                self.web.pause(n - 1);
                if self.stopped() {
                    return None;
                }
            }
            self.calls.fetch_add(1, Ordering::SeqCst);
            match self.web.get(&r.url, SALES_REPLY_MAX) {
                Ok(body) => match serde_json::from_slice::<Value>(&body) {
                    Ok(v) => {
                        lock(&self.streak).note(true);
                        return Some(v);
                    }
                    Err(_) => last = "not_json".to_string(),
                },
                Err(e) => last = e.to_string(),
            }
        }
        self.failed.fetch_add(1, Ordering::SeqCst);
        self.log.line(
            "sales_call",
            &[("name", r.name.to_string()), ("result", last)],
        );
        if lock(&self.streak).note(false) {
            self.stopped.store(true, Ordering::SeqCst);
        }
        None
    }

    /// 여러 부름을 일꾼 `SALES_AT_ONCE`명이 나눠 불러요. 답은 부름 차례 그대로예요.
    fn many(&self, reqs: &[Req]) -> Vec<Option<Value>> {
        let next = AtomicUsize::new(0);
        let out: Vec<Mutex<Option<Value>>> = reqs.iter().map(|_| Mutex::new(None)).collect();
        std::thread::scope(|s| {
            for _ in 0..SALES_AT_ONCE.min(reqs.len()) {
                s.spawn(|| loop {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    let Some(r) = reqs.get(i) else { break };
                    let v = self.one(r);
                    *lock(&out[i]) = v;
                });
            }
        });
        out.into_iter()
            .map(|m| m.into_inner().unwrap_or_else(PoisonError::into_inner))
            .collect()
    }
}

// ---------- 받기 ----------

/// 받기 한 번의 끝.
struct Done {
    result: &'static str,
    problems: Vec<String>,
    changes: Vec<Value>,
    against: Option<i64>,
    /// 새 항목 숨기기에 쓰는 앞 판과 새 판(`ok`·`partial`이고 앞 판이 있을 때만).
    pair: Option<(Value, Value)>,
}

impl Done {
    fn failed(mut problems: Vec<String>, why: &str) -> Done {
        problems.push(why.to_string());
        Done {
            result: "failed",
            problems,
            changes: Vec::new(),
            against: None,
            pair: None,
        }
    }
}

/// KST `YYYY-MM-DD HH:mm`(약속 0-1 `v`).
pub fn kst_stamp(ms: i64) -> String {
    let mins = (ms + 9 * 3_600_000).rem_euclid(86_400_000) / 60_000;
    format!(
        "{} {:02}:{:02}",
        crate::clock::kst_date(ms),
        mins / 60,
        mins % 60
    )
}

/// `YYYY-MM-DD HH:mm` → `M월 D일 HH:mm`(알림 글). 꼴이 다르면 그대로.
fn md_hm(stamp: &str) -> String {
    let parts: Option<(u32, u32, &str)> = (|| {
        let (date, hm) = stamp.split_once(' ')?;
        let mut it = date.split('-');
        let _y = it.next()?;
        Some((it.next()?.parse().ok()?, it.next()?.parse().ok()?, hm))
    })();
    match parts {
        Some((m, d, hm)) => format!("{m}월 {d}일 {hm}"),
        None => stamp.to_string(),
    }
}

/// 유선 종류의 보이는 이름.
fn wired_kind(t: &str) -> &'static str {
    match t {
        "INTERNET" => "인터넷",
        "WIFI" => "와이파이",
        "TV" => "TV",
        "SETTOP" => "셋톱",
        _ => "전화",
    }
}

fn is_empty_list(v: Option<&Value>) -> bool {
    v.and_then(Value::as_array).is_none_or(Vec::is_empty)
}

/// 막는 일: 받기 한 번을 돌리고, 무슨 일이 있어도 기록을 끝내고 받는 중 표시를 풀어요.
fn run_blocking(st: St, run: i64, by_auto: bool, base: String, rt: Handle) {
    let caller = Caller::new(st.sales.web.as_ref(), &st.log, &st.core);
    let done =
        catch_unwind(AssertUnwindSafe(|| go(&st, run, &base, &caller))).unwrap_or_else(|_| {
            st.log
                .line("sales_fetch_panic", &[("run", run.to_string())]);
            Done::failed(Vec::new(), "받는 중 서버 안에서 문제가 생겼어요")
        });
    let now = st.clock.now_ms();
    let calls = caller.calls.load(Ordering::SeqCst);
    let failed_calls = caller.failed.load(Ordering::SeqCst);
    let result = done.result;
    let n_changes = done.changes.len();
    let end = store::RunEnd {
        result,
        calls,
        failed_calls,
        problems: done.problems,
        changes: done.changes,
        against: done.against,
        ended_at: now,
    };
    let pair = done.pair;
    let log = Arc::clone(&st.log);
    let written = st.db.write_sync(move |tx| {
        store::run_finish(tx, run, &end)?;
        if let Some((prev, snap)) = pair {
            hide_new_items(tx, &prev, &snap, now, &log);
        }
        Ok(())
    });
    if written.is_err() {
        st.log.line("sales_fetch_save", &[("run", run.to_string())]);
    }
    *lock(&st.sales.latest) = None;
    // 서버를 끄느라 멈춘 받기는 실패 알림을 보내지 않아요(다시 켜면 다음 받기가 해요).
    if by_auto && result == "failed" && st.core.exit_requested().is_none() {
        let _in_rt = rt.enter();
        lockout::spawn_alert(&st, "sales_fail", None, None);
        st.core.note_error("sales_fetch", now);
    }
    st.log.line(
        "sales_fetch",
        &[
            ("run", run.to_string()),
            ("result", result.to_string()),
            ("calls", calls.to_string()),
            ("failed_calls", failed_calls.to_string()),
            ("changes", n_changes.to_string()),
        ],
    );
    *lock(&st.sales.running) = None;
}

/// 새 항목 보이기 = N인 통신사의 새 항목을 숨겨요(약속 1-2). 못 하면 로그만 남기고 받기는 그대로 끝내요.
fn hide_new_items(tx: &rusqlite::Transaction, prev: &Value, snap: &Value, now: i64, log: &Log) {
    let Ok((_, vals)) = store::admin_all(tx) else {
        return;
    };
    let old = vals.get("hide").cloned().unwrap_or_else(|| json!({}));
    let Some(new) = newitems::hide_new(prev, snap, &vals["set"], &old) else {
        return;
    };
    match store::admin_put(tx, "hide", &new, now) {
        Ok(Some(_)) => {
            // 2차 점검 SRVREST-6: 숨긴 목록 전체의 앞 200자가 아니라 이번에 새로 숨긴 것만 묶음마다 적어요.
            let mut added = Map::new();
            for (group, items) in new.as_object().into_iter().flatten() {
                let had = &old[group.as_str()];
                let fresh: Vec<Value> = items
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|x| !had.as_array().is_some_and(|h| h.contains(x)))
                    .cloned()
                    .collect();
                if !fresh.is_empty() {
                    added.insert(group.clone(), Value::from(fresh));
                }
            }
            let data = json!({
                "what": "sales_admin",
                "field": "hide",
                "by": "auto",
                "added": added,
            });
            let r = crate::pc::record::record(
                tx,
                SETTINGS_CHANGED,
                &Actor::system(),
                None,
                None,
                None,
                None,
                &data,
                now,
            );
            if r.is_err() {
                log.line("sales_hide", &[("result", "record_failed".to_string())]);
            }
        }
        Ok(None) => {}
        Err(_) => log.line("sales_hide", &[("result", "bad_value".to_string())]),
    }
}

/// 통신사 하나를 새로 만든 결과.
struct Built {
    car: &'static str,
    val: Value,
    /// 실제로 받은 요금제 수(`val`에는 `kept` 단말의 앞 판 요금제를 되살린 줄도 있어요).
    plans: usize,
    /// 공시를 못 받아 앞 판 것을 쓴 단말 코드(`parse::keep_prev_sups`).
    kept: Vec<String>,
    /// 못 받은 목록(`sups`·`ins`·`usim`·`pre`·`post`).
    failed: Vec<&'static str>,
    /// 상세를 앞 판 것으로 둔 카드(`parse::keep_card_info`).
    info: Map<String, Value>,
}

/// 앞 판에서 고르기.
struct Prev<'a>(Option<&'a Value>);

impl Prev<'_> {
    fn car(&self, car: &str) -> Option<&Value> {
        self.0?.get("car")?.get(car).filter(|v| v.is_object())
    }

    /// 그 통신사 자료가 만들어진 때(`cv`, 없으면 앞 판 `v`).
    fn when(&self, car: &str) -> String {
        let p = self.0;
        p.and_then(|p| p.get("cv")?.get(car)?.as_str())
            .or_else(|| p.and_then(|p| p.get("v")?.as_str()))
            .unwrap_or("")
            .to_string()
    }

    /// 그 목록을 실제로 받은 때(앞 판도 앞 목록을 썼으면 `lv`에 적힌 그때, 없으면 그 통신사 때). 3차 점검 A4-fetch-1.
    fn list_when(&self, car: &str, k: &str) -> String {
        self.0
            .and_then(|p| p.get("lv")?.get(car)?.get(k)?.as_str())
            .map_or_else(|| self.when(car), str::to_string)
    }

    /// 앞 판에서도 더 앞 판 상세를 쓴 카드들(`lv.<통신사>.info.<목록>`: 카드 번호 → 실제로 받은 때). 최종 점검 SRVSALES-2.
    fn card_lv(&self, car: &str, k: &str) -> Option<&Value> {
        self.0?.get("lv")?.get(car)?.get("info")?.get(k)
    }

    /// 그 카드의 상세를 실제로 받은 때(앞 판도 더 앞 판 상세를 썼으면 거기 적힌 그때, 없으면 그 목록 때).
    fn card_when(&self, car: &str, k: &str, id: i64) -> String {
        self.card_lv(car, k)
            .and_then(|m| m.get(id.to_string())?.as_str())
            .map_or_else(|| self.list_when(car, k), str::to_string)
    }

    /// 앞 받기에서 그 목록(`plans`는 요금제)을 실제로 받은 개수(`ln`, 앞 판으로 바꿔 끼우기 전). 3차 점검 A4-fetch-1.
    fn got(&self, car: &str, k: &str) -> Option<usize> {
        let n = self.0?.get("ln")?.get(car)?.get(k)?.as_u64()?;
        usize::try_from(n).ok()
    }

    /// 앞 판에서 공시가 대부분 0원이라 알린 통신사인지(`zw`). 3차 점검 A4-fetch-3.
    fn zero_warned(&self, car: &str) -> bool {
        self.0
            .and_then(|p| p.get("zw")?.as_array())
            .is_some_and(|l| l.iter().any(|c| c.as_str() == Some(car)))
    }

    fn wired(&self, wcar: &str, t: &str) -> Option<&Value> {
        self.0?.get("wired")?.get(wcar)?.get(t)
    }

    /// 그 유선 목록을 실제로 받은 때(앞 판도 앞 목록을 썼으면 `lv.wired`에 적힌 그때, 없으면 앞 판 `v`). 3차 점검
    /// A4-fetch-1(검토 반영).
    fn wired_when(&self, wcar: &str, t: &str) -> String {
        self.0
            .and_then(|p| p.get("lv")?.get("wired")?.get(wcar)?.get(t)?.as_str())
            .map_or_else(|| self.when(""), str::to_string)
    }

    /// `head`로 시작하는 앞 판 알림(앞 판도 앞 공시를 썼으면 그 날짜를 그대로 이어 써요).
    fn note(&self, head: &str) -> Option<String> {
        self.0?
            .get("notes")?
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .find(|n| n.starts_with(head))
            .map(str::to_string)
    }
}

fn go(st: &St, run: i64, base: &str, caller: &Caller) -> Done {
    let now = st.clock.now_ms();
    let v = kst_stamp(now);
    let data_dir = st.cfg.data_dir.clone();
    let prev_id = st
        .db
        .read_sync(|c| store::latest_ok(c).map_err(ApiError::from))
        .ok()
        .flatten();
    let prev_snap: Option<Value> = prev_id.and_then(|id| store::snap_read(&data_dir, id).ok());
    let prev = Prev(prev_snap.as_ref());
    // 4차 점검 B4-fetch-1: '줄어든 채 이어짐'은 앞 판을 다른 날 받았을 때만이에요(같은 날 [지금 받기]를 한 번 더
    // 눌러 잠깐 짧은 목록이 또 와도 앞 자료를 써요). `v`는 `YYYY-MM-DD HH:mm`이라 앞 10글자가 날짜예요.
    let prev_other_day = prev
        .0
        .and_then(|p| p.get("v")?.as_str())
        .is_some_and(|pv| pv.get(..10) != v.get(..10));
    let mut problems: Vec<String> = Vec::new();
    let mut notes: Vec<String> = Vec::new();
    let mut imgs: Vec<String> = Vec::new();
    let mut cars: Map<String, Value> = Map::new();
    let mut cv: Map<String, Value> = Map::new();
    // 3차 점검 A4-fetch-1: 통신사마다 앞 판으로 바꿔 끼운 목록을 실제로 받은 때(`lv`)와 이번에 실제로 받은 개수(`ln`).
    let mut lv: Map<String, Value> = Map::new();
    let mut ln: Map<String, Value> = Map::new();
    let mut fresh_cars: HashSet<&'static str> = HashSet::new();
    // 3차 점검 A4-fetch-3: 공시가 대부분 0원이라 알린 통신사(`zw`).
    let mut zw: Vec<Value> = Vec::new();
    let mut built: Vec<Built> = Vec::new();
    let mut fresh_devs: Vec<(&'static str, Vec<Value>)> = Vec::new();

    // 통신사 셋을 차례로 그대로 써요(앞 판은 마지막에 끼워요). 통신사 차례가 자료 묶음 차례예요.
    let mut order: Vec<&'static str> = Vec::new();
    let take_prev = |car: &'static str,
                     why: &str,
                     cars: &mut Map<String, Value>,
                     cv: &mut Map<String, Value>,
                     notes: &mut Vec<String>| {
        if let Some(pc) = prev.car(car) {
            let when = prev.when(car);
            cars.insert(car.to_string(), pc.clone());
            cv.insert(car.to_string(), json!(when));
            notes.push(format!(
                "{} {why} {} 자료를 써요",
                CAR_SHORT(car),
                md_hm(&when)
            ));
            // 앞 판의 단말별 '… 공시는 ○월 ○일 자료예요' 알림도 옮겨요(같은 자료라 그대로 맞고, 다음 받기가 그 처음
            // 날짜를 이어 써요). 이번 받기가 이미 넣은 같은 줄은 다시 넣지 않아요. 3차 점검 A4-fetch-1(검토 반영).
            let head = format!("{} ", CAR_SHORT(car));
            let old = prev.0.and_then(|p| p.get("notes")?.as_array());
            for n in old.into_iter().flatten().filter_map(Value::as_str) {
                let sup =
                    n.starts_with(&head) && n.contains(" 공시는 ") && n.ends_with(" 자료예요");
                if sup && !notes.iter().any(|x| x == n) {
                    notes.push(n.to_string());
                }
            }
        }
    };

    for car in CARS {
        order.push(car);
        let s = CAR_SHORT(car);
        let Some(list) = caller.one(&req_devices(base, car)) else {
            if caller.stopped() {
                break;
            }
            problems.push(format!("{s} 단말 목록을 못 받아 앞 자료를 써요"));
            take_prev(car, "단말 목록을 못 받아", &mut cars, &mut cv, &mut notes);
            continue;
        };
        let devs = parse::pick_devs(&list);
        let reqs: Vec<Req> = devs
            .iter()
            .map(|d| req_plans(base, car, &js_string(&d["device_idx"])))
            .collect();
        let mut lists = caller.many(&reqs);
        if caller.stopped() {
            break;
        }
        // 통신사를 통째로 앞 판으로 쓰는 1/3 규칙은 답이 끝내 안 온 단말만 세요. 요금제 없이 온 단말까지 세면, 정말로 요금제가
        // 없어진 단말이 많은 통신사는 앞 판에서 영영 벗어나지 못해요(최종 점검 SRVSALES-1, 검토 반영).
        let lost = lists.iter().filter(|l| l.is_none()).count();
        parse::empty_as_missing(&devs, &mut lists, prev.car(car));
        let miss = lists.iter().filter(|l| l.is_none()).count();
        if miss > 0 {
            problems.push(format!("{s} 단말 {miss}개 공시 못 받음"));
            if lost * 3 > devs.len() {
                take_prev(car, "단말 공시를 못 받아", &mut cars, &mut cv, &mut notes);
                continue;
            }
        }
        let extra = caller.many(&[
            req_sups(base, car),
            req_ins(base, car),
            req_usim(base, car),
            req_cards(base, car, "PRE"),
            req_cards(base, car, "POST"),
        ]);
        if caller.stopped() {
            break;
        }
        let failed: Vec<&'static str> = ["sups", "ins", "usim", "pre", "post"]
            .into_iter()
            .zip(&extra)
            .filter(|(_, x)| x.is_none())
            .map(|(k, _)| k)
            .collect();
        let mut it = extra.into_iter();
        let mut next = || it.next().flatten();
        let input = CarIn {
            devs: devs.clone(),
            lists,
            sups: next(),
            ins: next(),
            usim: next(),
            pre: next(),
            post: next(),
        };
        let (mut val, im) = parse::build_car(&input, base);
        let plans = val["plans"].as_array().map_or(0, Vec::len);
        let mut kept = Vec::new();
        // 2차 점검 SRVREST-2: 공시를 못 받은 단말은 빼지 않고 앞 판 공시를 쓰고 상담 화면에 알려요.
        if let Some(pc) = prev.car(car).filter(|_| miss > 0) {
            let when = md_hm(&prev.when(car));
            kept = parse::keep_prev_sups(&mut val, &input, pc);
            for code in &kept {
                let head = format!("{s} {code} 공시는 ");
                notes.push(
                    prev.note(&head)
                        .unwrap_or_else(|| format!("{head}{when} 자료예요")),
                );
            }
        }
        imgs.extend(im);
        fresh_devs.push((car, devs));
        built.push(Built {
            car,
            val,
            plans,
            kept,
            failed,
            info: Map::new(),
        });
    }
    if caller.stopped() {
        return Done::failed(problems, caller.stop_why());
    }
    // 여기부터는 고를 수 있는 단계(카드 상세·유선·색상): 연달아 실패해 멈춰도 받기를 버리지 않고 못 받은 것을
    // 앞 판으로 채워요(마지막 점검 A2). 서버를 끄는 중이면 끝내요.
    let mut part_noted = false;
    let mut part_stop = |problems: &mut Vec<String>, caller: &Caller| -> bool {
        if caller.exiting() {
            return true;
        }
        if caller.stopped() && !part_noted {
            part_noted = true;
            problems.push(STOPPED_PART.to_string());
        }
        false
    };

    // 카드 상세: 새로 만든 통신사의 카드 번호(겹침 빼고).
    let mut ids: Vec<i64> = Vec::new();
    let mut seen = HashSet::new();
    for b in &built {
        for kind in ["pre", "post"] {
            for x in b.val["cards"][kind].as_array().into_iter().flatten() {
                if let Some(id) = x[0].as_i64().filter(|i| *i != 0) {
                    if seen.insert(id) {
                        ids.push(id);
                    }
                }
            }
        }
    }
    let reqs: Vec<Req> = ids.iter().map(|i| req_card_info(base, *i)).collect();
    let answers = caller.many(&reqs);
    if part_stop(&mut problems, caller) {
        return Done::failed(problems, EXITING);
    }
    let mut infos = std::collections::HashMap::new();
    let mut nf = 0;
    for (id, a) in ids.iter().zip(answers) {
        match a.and_then(|a| a.get("data").filter(|d| d.is_object()).cloned()) {
            Some(d) => {
                infos.insert(*id, d);
            }
            None => nf += 1,
        }
    }
    if nf > 0 {
        problems.push(format!("카드 상세 {nf}개 못 받음"));
    }
    for b in &mut built {
        imgs.extend(parse::apply_card_info(&mut b.val, &infos, base));
        let car = b.car;
        let when = |k: &str, id| prev.card_when(car, k, id);
        b.info = parse::keep_card_info(&mut b.val, &infos, prev.car(car), when);
    }

    // 앞 판 쓰기(사본 규칙): 단말 수가 크게 줄면 통신사 전부 → 못 받았거나 빈 목록은 그 목록만.
    let mut fresh_n = 0;
    for b in built {
        let (car, mut val) = (b.car, b.val);
        let s = CAR_SHORT(car);
        let pc = prev.car(car);
        // 이번에 실제로 받은 개수(앞 판으로 바꿔 끼우기 전): 다음 받기가 '줄어든 채 이어짐'을 이것과 견줘요.
        let mut got = Map::new();
        got.insert("plans".to_string(), json!(b.plans));
        for k in LISTS.into_iter().filter(|k| !b.failed.contains(k)) {
            let n = list_of(&val, k)
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            got.insert(k.to_string(), json!(n));
        }
        ln.insert(car.to_string(), Value::Object(got));
        for k in &b.failed {
            let has = prev_list(pc, k).is_some();
            let tail = if has {
                "앞 자료를 써요"
            } else {
                "못 받음"
            };
            let msg = if has {
                format!("{s} {} 목록을 못 받아 {tail}", label(k))
            } else {
                format!("{s} {} 목록을 {tail}", label(k))
            };
            problems.push(msg);
        }
        let nd = val["devs"].as_array().map_or(0, Vec::len);
        let pd = pc.and_then(|p| p["devs"].as_array()).map_or(0, Vec::len);
        if pd > 0 && (nd == 0 || (pd >= 10 && nd * 2 < pd)) {
            problems.push(format!("{s} 단말 {nd}개(앞 {pd}개) → 앞 자료를 써요"));
            let reason = format!("단말이 {nd}개로 줄어");
            take_prev(car, &reason, &mut cars, &mut cv, &mut notes);
            continue;
        }
        if nd == 0 {
            problems.push(format!("{s} 단말 0개"));
            continue;
        }
        // 요금제가 0개면 단말 공시 줄도 비어요: 앞 요금제만 끼우면 공시가 0원으로 보여서 통신사를 통째로 앞 판으로
        // 써요. 앞 판이 없으면 그 통신사는 빼요(마지막 점검 A1).
        if b.plans == 0 {
            if pc.is_some() {
                problems.push(format!("{s} 요금제 0개 → 앞 자료를 써요"));
                take_prev(car, "요금제가 0개라", &mut cars, &mut cv, &mut notes);
            } else {
                problems.push(format!("{s} 요금제 0개"));
            }
            continue;
        }
        // 2차 점검 SRVREST-1: 요금제가 크게 줄면(앞 10개 이상 → 절반 아래) 단말 규칙처럼 통신사를 통째로 앞 판으로 써요.
        // 이번에 못 받은 단말만 쓰던 요금제는 견주지 않아요(받은 단말의 목록이 줄었는지 보는 규칙이에요. SRVSALES-1 검토 반영).
        let np = b.plans;
        let pp = pc.map_or(0, |p| parse::plans_besides(p, &b.kept));
        if pp >= 10 && np * 2 < pp {
            // 3차 점검 A4-fetch-1: 앞 받기에서도 같은 개수로 받았으면(줄어든 채 이어짐) 정말 줄어든 것이라 새 요금제를 써요.
            // 앞 받기가 다른 날일 때만이에요(4차 점검 B4-fetch-1).
            if prev_other_day && prev.got(car, "plans") == Some(np) {
                notes.push(format!(
                    "{s} 요금제가 {np}개로 줄어든 채 이어져 새 요금제를 써요"
                ));
            } else {
                problems.push(format!("{s} 요금제 {np}개(앞 {pp}개) → 앞 자료를 써요"));
                let reason = format!("요금제가 {np}개로 줄어");
                take_prev(car, &reason, &mut cars, &mut cv, &mut notes);
                continue;
            }
        }
        // 공시를 못 읽는 모양으로 바뀌면 모두 0원이 돼요: 앞 판은 아니었는데 절반 넘게 0원이면 알려요(자료는 그대로).
        // 3차 점검 A4-fetch-3: 상담 화면에도 알리고, 판에 표시(`zw`)를 남겨 0원이 이어지는 동안 계속 알려요.
        if zero_half(&val, &b.kept) == Some(true) {
            let was = prev.zero_warned(car);
            if was || pc.and_then(|p| zero_half(p, &b.kept)) == Some(false) {
                let tail = if was {
                    "도 그랬어요"
                } else {
                    "는 아니었어요"
                };
                problems.push(format!("{s} 공시가 절반 넘게 0원이에요(앞 자료{tail})"));
                notes.push(zero_note(s));
                zw.push(json!(car));
            }
        }
        let mut lv_car = Map::new();
        for k in LISTS {
            let failed = b.failed.contains(&k);
            // 앞 10개 이상이던 목록이 절반 아래로 줄어도 빈 목록처럼 앞 판을 써요(유심은 비어도 돼서 빼요).
            let n = list_of(&val, k)
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            let p = pc
                .and_then(|p| list_of(p, k))
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            let shrunk = k != "usim" && n > 0 && p >= 10 && n * 2 < p;
            // 3차 점검 A4-fetch-1: 앞 받기에서도 같은 개수로 받았으면(줄어든 채 이어짐) 새 목록을 써요. 앞 받기가 다른
            // 날일 때만이에요(4차 점검 B4-fetch-1).
            if shrunk && prev_other_day && prev.got(car, k) == Some(n) {
                notes.push(format!(
                    "{s} {} 목록이 {n}개로 줄어든 채 이어져 새 목록을 써요",
                    label(k)
                ));
                continue;
            }
            if !(failed || shrunk || (k != "usim" && is_empty_list(list_of(&val, k)))) {
                continue;
            }
            let Some(l) = prev_list(pc, k) else { continue };
            *list_mut(&mut val, k) = l;
            // 알림 날짜는 그 목록을 실제로 받은 때예요(다음 판에도 옮겨 적어 날마다 하루씩 밀리지 않게).
            let at = prev.list_when(car, k);
            let when = md_hm(&at);
            lv_car.insert(k.to_string(), json!(at));
            if failed {
                notes.push(format!(
                    "{s} {} 목록을 못 받아 {when} 자료를 써요",
                    label(k)
                ));
            } else if shrunk {
                problems.push(format!("{s} {} {n}개(앞 {p}개) → 앞 자료를 써요", label(k)));
                notes.push(format!(
                    "{s} {} 목록이 {n}개로 줄어 {when} 자료를 써요",
                    label(k)
                ));
            } else {
                problems.push(format!("{s} {} 0개 → 앞 자료를 써요", label(k)));
                notes.push(format!("{s} {} 목록이 비어 {when} 자료를 써요", label(k)));
            }
        }
        // 최종 점검 SRVSALES-2: 앞 판 상세를 쓴 카드를 알려요. 목록을 통째로 앞 판으로 바꿔 끼웠으면 앞 판에 적힌 그때예요.
        let mut info = b.info;
        for k in ["pre", "post"] {
            if lv_car.contains_key(k) {
                info.remove(k);
                info.extend(prev.card_lv(car, k).map(|m| (k.to_string(), m.clone())));
            }
        }
        if !info.is_empty() {
            let info = Value::Object(info);
            notes.extend(card_notes(s, &info));
            lv_car.insert("info".to_string(), info);
        }
        if !lv_car.is_empty() {
            lv.insert(car.to_string(), Value::Object(lv_car));
        }
        cars.insert(car.to_string(), val);
        cv.insert(car.to_string(), json!(v));
        fresh_cars.insert(car);
        fresh_n += 1;
    }
    // 통신사를 통째로 앞 판으로 쓴 것은 앞 판의 목록 때(`lv`)와 공시 0원 표시(`zw`)도 그대로 옮겨요(3차 점검
    // A4-fetch-1 · A4-fetch-3. 같은 자료라 0원도 그대로예요).
    for car in CARS
        .into_iter()
        .filter(|c| !fresh_cars.contains(c) && cars.contains_key(*c))
    {
        if let Some(l) = prev
            .0
            .and_then(|p| p.get("lv")?.get(car))
            .filter(|l| l.is_object())
        {
            lv.insert(car.to_string(), l.clone());
            notes.extend(card_notes(CAR_SHORT(car), &l["info"]));
        }
        if prev.zero_warned(car) {
            notes.push(zero_note(CAR_SHORT(car)));
            zw.push(json!(car));
        }
    }
    // 새로 받은 통신사가 하나도 없으면(모두 앞 판이거나 빠짐) 실패예요: 뒤 단계가 멈춰도 받기를 살리는 규칙(A2)이
    // 사이트가 내려간 날을 '일부 어제 자료'로 감추지 않게요.
    if fresh_n == 0 {
        return Done::failed(problems, NO_FRESH);
    }

    // 유선 15목록: 못 받았거나 빈 목록은 앞 판 것.
    let mut wreqs = Vec::new();
    for (wcar, _) in WIRED {
        for t in WTYPES {
            wreqs.push(req_wired(base, wcar, t));
        }
    }
    let wres = caller.many(&wreqs);
    if part_stop(&mut problems, caller) {
        return Done::failed(problems, EXITING);
    }
    let mut grid: [[Option<Value>; 5]; 3] = Default::default();
    let mut wfail = [[false; 5]; 3];
    for (n, a) in wres.into_iter().enumerate() {
        wfail[n / 5][n % 5] = a.is_none();
        grid[n / 5][n % 5] = a;
    }
    let mut wired = parse::build_wired(&grid);
    // 앞 판으로 채운 유선 목록을 실제로 받은 때(`lv.wired`, 다음 판에도 옮겨 적어 날마다 하루씩 밀리지 않게).
    let mut wlv: Map<String, Value> = Map::new();
    for (i, (wcar, wname)) in WIRED.iter().enumerate() {
        for (k, t) in WTYPES.iter().enumerate() {
            let kind = wired_kind(t);
            let empty = is_empty_list(wired[*wcar].get(*t));
            if !(wfail[i][k] || empty) {
                continue;
            }
            match prev.wired(wcar, t).filter(|l| !is_empty_list(Some(l))) {
                Some(l) => {
                    wired[*wcar][*t] = l.clone();
                    let at = prev.wired_when(wcar, t);
                    let pwhen = md_hm(&at);
                    if let Value::Object(m) = wlv.entry(*wcar).or_insert_with(|| json!({})) {
                        m.insert((*t).to_string(), json!(at));
                    }
                    let why = if wfail[i][k] {
                        "목록을 못 받아"
                    } else {
                        "목록이 비어"
                    };
                    problems.push(format!("{wname} 유선 {kind} {why} 앞 자료를 써요"));
                    notes.push(format!("{wname} 유선 {kind} {why} {pwhen} 자료를 써요"));
                }
                None if wfail[i][k] => problems.push(format!("{wname} 유선 {kind} 목록을 못 받음")),
                None => {}
            }
        }
    }
    if !wlv.is_empty() {
        lv.insert("wired".to_string(), Value::Object(wlv));
    }

    // 색상: 이번 단말 코드 중 아직 안 받은 것(첫 통신사의 단말 번호로), 200개까지.
    let mut pairs: Vec<(&'static str, String, String)> = Vec::new();
    let mut first: Vec<(String, String)> = Vec::new();
    let mut seen_codes = HashSet::new();
    for (car, devs) in &fresh_devs {
        for d in devs {
            let code = str_(&d["device_name"]);
            let idx = js_string(&d["device_idx"]);
            if code.is_empty() {
                continue;
            }
            pairs.push((car, code.clone(), idx.clone()));
            if seen_codes.insert(code.clone()) {
                first.push((code, idx));
            }
        }
    }
    let have = st
        .db
        .read_sync(|c| store::devinfo_codes(c).map_err(ApiError::from))
        .unwrap_or_default();
    let todo: Vec<(String, String)> = first
        .into_iter()
        .filter(|(code, _)| !have.contains(code))
        .take(SALES_COLORS_PER_RUN)
        .collect();
    let reqs: Vec<Req> = todo
        .iter()
        .map(|(_, idx)| req_device_info(base, idx))
        .collect();
    let answers = caller.many(&reqs);
    if part_stop(&mut problems, caller) {
        return Done::failed(problems, EXITING);
    }
    let mut colors_put: Vec<(String, Value)> = Vec::new();
    for ((code, _), a) in todo.into_iter().zip(answers) {
        let Some(a) = a else { continue };
        let (cols, im) = parse::colors_of(&a, base);
        if cols.is_empty() {
            continue;
        }
        imgs.extend(im);
        let rows: Vec<Value> = cols
            .into_iter()
            .map(|(name, url)| json!([name, url.as_deref().map(img_id)]))
            .collect();
        colors_put.push((code, Value::from(rows)));
    }

    // 저장: 색상 · 단말 번호 · 그림 등록.
    let mut uniq = HashSet::new();
    imgs.retain(|u| uniq.insert(u.clone()));
    let pairs_owned: Vec<(String, String, String)> = pairs
        .into_iter()
        .map(|(c, code, idx)| (c.to_string(), code, idx))
        .collect();
    let saved = st.db.write_sync(move |tx| {
        for (code, cols) in &colors_put {
            store::devinfo_put(tx, code, cols, now)?;
        }
        for (car, code, idx) in &pairs_owned {
            store::devidx_put(tx, car, code, idx)?;
        }
        for u in &imgs {
            store::img_register(tx, u, run)?;
        }
        Ok(())
    });
    if saved.is_err() {
        return Done::failed(problems, "받은 색상·그림을 저장하지 못했어요");
    }

    if cars.is_empty() {
        return Done::failed(problems, "통신사 셋 모두 자료를 못 받았어요");
    }
    // 통신사 차례대로 다시 모아요(앞 판 통신사를 끼운 자리 그대로).
    let mut car_out = Map::new();
    for car in &order {
        if let Some(c) = cars.remove(*car) {
            car_out.insert((*car).to_string(), c);
        }
    }
    let mut codes: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for c in car_out.values() {
        for d in c["devs"].as_array().into_iter().flatten() {
            if let Some(code) = d[0].as_str() {
                if seen.insert(code.to_string()) {
                    codes.push(code.to_string());
                }
            }
        }
    }
    let colors = st
        .db
        .read_sync(move |c| store::devinfo_for(c, &codes).map_err(ApiError::from))
        .unwrap_or_default();
    let snap = json!({
        "id": run,
        "v": v,
        "cv": cv,
        "lv": lv,
        "ln": ln,
        "zw": zw,
        "notes": notes,
        "car": car_out,
        "wired": wired,
        "colors": colors,
    });
    if let Err(e) = store::snap_write(&data_dir, run, &snap) {
        if e.kind() == std::io::ErrorKind::InvalidData {
            return Done::failed(problems, TOO_BIG);
        }
        st.log
            .line("sales_snap_write", &[("kind", crate::log::io_kind(&e))]);
        return Done::failed(problems, "자료 파일을 쓰지 못했어요");
    }
    let changes = prev_snap
        .as_ref()
        .map(|p| diff::changes(p, &snap))
        .unwrap_or_default();
    let result = if problems.is_empty() { "ok" } else { "partial" };
    Done {
        result,
        problems,
        changes,
        against: prev_snap.as_ref().and(prev_id),
        pair: prev_snap.map(|p| (p, snap)),
    }
}

/// 앞 판 쓰기를 보는 목록(유심은 비어도 괜찮아서 못 받았을 때만). 요금제 0개는 통신사를 통째로 앞 판으로 써요.
const LISTS: [&str; 5] = ["sups", "ins", "usim", "pre", "post"];

fn label(k: &str) -> &'static str {
    match k {
        "sups" => "부가",
        "ins" => "보험",
        "usim" => "유심",
        "pre" => "제휴카드",
        "post" => "DC카드",
        _ => "요금제",
    }
}

fn list_of<'a>(car: &'a Value, k: &str) -> Option<&'a Value> {
    match k {
        "pre" | "post" => car.get("cards")?.get(k),
        _ => car.get(k),
    }
}

fn list_mut<'a>(car: &'a mut Value, k: &str) -> &'a mut Value {
    match k {
        "pre" | "post" => &mut car["cards"][k],
        _ => &mut car[k],
    }
}

/// 앞 판 통신사의 그 목록(비었으면 `None`).
fn prev_list(pc: Option<&Value>, k: &str) -> Option<Value> {
    list_of(pc?, k).filter(|l| !is_empty_list(Some(l))).cloned()
}

/// 앞 판 카드 상세를 쓴 알림(`info`는 `lv.<통신사>.info`): 실제로 받은 때마다 한 줄이에요.
fn card_notes(s: &str, info: &Value) -> Vec<String> {
    let mut at_of: BTreeMap<&str, HashSet<&String>> = BTreeMap::new();
    let lists = info.as_object().into_iter().flat_map(Map::values);
    for (id, at) in lists.filter_map(Value::as_object).flatten() {
        at_of
            .entry(at.as_str().unwrap_or(""))
            .or_default()
            .insert(id);
    }
    at_of
        .iter()
        .map(|(at, ids)| format!("{s} 카드 상세 {}개는 {} 자료예요", ids.len(), md_hm(at)))
        .collect()
}

/// 앱·PC 답에서 단말마다의 공시 알림을 그대로 두는 줄 수(통신사마다).
const SUP_NOTES_SHOWN: usize = 4;

/// 앱·PC 답의 알림: `SK <단말 코드> 공시는 <때> 자료예요`가 한 통신사에 네 줄을 넘으면 첫 줄 자리에 한 줄로 묶어요. 단말이 많은 날
/// 상담 화면의 입력 칸과 다른 알림이 밀려나지 않게요. 줄바꿈 앞이 보이는 글이고, 뒤는 눌러서 펼치는 단말 코드예요. 판 파일의 알림은
/// 단말마다 그대로 둬요: 다음 받기가 그 글에서 처음 받은 때를 이어 써요(`Prev::note`). 최종 점검 SRVSALES-1(검토 반영).
pub fn fold_sup_notes(notes: &mut Vec<Value>) {
    for s in CARS.map(CAR_SHORT) {
        let split = |n: &Value| -> Option<(String, String)> {
            let n = n.as_str()?.strip_prefix(s)?.strip_prefix(' ')?;
            let (code, at) = n.strip_suffix(" 자료예요")?.split_once(" 공시는 ")?;
            Some((code.to_string(), at.to_string()))
        };
        let mut by_at: Vec<(String, Vec<String>)> = Vec::new();
        for (code, at) in notes.iter().filter_map(split) {
            match by_at.iter_mut().find(|(a, _)| *a == at) {
                Some((_, codes)) => codes.push(code),
                None => by_at.push((at, vec![code])),
            }
        }
        let n: usize = by_at.iter().map(|(_, codes)| codes.len()).sum();
        if n <= SUP_NOTES_SHOWN {
            continue;
        }
        let mut one = format!("{s} 단말 {n}개 공시는 ");
        if let [(at, codes)] = &by_at[..] {
            one += &format!("{at} 자료예요\n{}", codes.join(" · "));
        } else {
            one += "앞 자료예요";
            for (at, codes) in &by_at {
                one += &format!("\n{at} 자료: {}", codes.join(" · "));
            }
        }
        let first = notes.iter().position(|n| split(n).is_some());
        notes.retain(|n| split(n).is_none());
        notes.insert(first.unwrap_or(0), Value::from(one));
    }
}

/// 공시가 대부분 0원일 때 상담 화면 알림(3차 점검 A4-fetch-3).
fn zero_note(s: &str) -> String {
    format!("{s} 공시가 대부분 0원으로 왔어요. 공시를 확인하고 상담해요")
}

/// 단말마다의 공시 칸(빈칸 빼고) 중 0원(세 유형 모두 0)이 절반 넘는지. 칸이 없으면 `None`(2차 점검 SRVREST-1). 이번에 앞 판
/// 공시를 쓴 단말(`kept`)은 이번 것도 앞 판도 세지 않아요(같은 단말끼리 견줘요. SRVSALES-1 검토 반영).
fn zero_half(car: &Value, kept: &[String]) -> Option<bool> {
    let (mut cells, mut zeros) = (0usize, 0usize);
    let devs = car["devs"].as_array().into_iter().flatten();
    for d in devs.filter(|d| !kept.iter().any(|c| d[0] == **c)) {
        let Some(vec) = d[5]
            .as_u64()
            .and_then(|at| car["vecs"].get(usize::try_from(at).ok()?))
            .and_then(Value::as_array)
        else {
            continue;
        };
        for cell in vec.iter().filter(|c| !c.is_null()) {
            cells += 1;
            let zero = |x: &Value| x.as_f64() == Some(0.0);
            if zero(cell) || cell.as_array().is_some_and(|a| a.iter().all(zero)) {
                zeros += 1;
            }
        }
    }
    (cells > 0).then_some(zeros * 2 > cells)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn streak_counts_finished_order() {
        let mut s = Streak::default();
        for _ in 0..4 {
            assert!(!s.note(false));
        }
        assert!(!s.note(true));
        for _ in 0..4 {
            assert!(!s.note(false));
        }
        assert!(s.note(false), "다섯째에 멈춰요");
    }

    #[test]
    fn stamps() {
        // 2025-12-16 00:00 KST
        let day = 1_765_810_800_000_i64;
        assert_eq!(
            kst_stamp(day + 9 * 3_600_000 + 15 * 60_000),
            "2025-12-16 09:15"
        );
        assert_eq!(md_hm("2025-12-05 09:15"), "12월 5일 09:15");
        assert_eq!(md_hm("이상"), "이상");
    }

    /// 최종 점검 SRVSALES-1(검토 반영): 단말마다의 공시 알림이 한 통신사에 넷을 넘으면 첫 줄 자리에 한 줄로 묶이고, 다른 알림은
    /// 제자리에 그대로예요.
    #[test]
    fn many_sup_notes_fold_into_one_line() {
        let phones = |s: &str, at: &str, codes: std::ops::Range<usize>| -> Vec<String> {
            let line = |i| format!("{s} SM-T{i:02} 공시는 {at} 자료예요");
            codes.map(line).collect()
        };
        let text = |l: &[&str]| -> Vec<String> { l.iter().map(|s| s.to_string()).collect() };
        let fold = |l: Vec<Vec<String>>| {
            let mut notes: Vec<Value> = l.concat().into_iter().map(Value::from).collect();
            fold_sup_notes(&mut notes);
            notes
        };
        let (old, new) = ("12월 31일 09:15", "1월 2일 09:15");
        let before = text(&["SK 단말 공시를 못 받아 1월 2일 09:15 자료를 써요"]);
        let between = text(&["SK 카드 상세 2개는 12월 31일 09:15 자료예요"]);
        let after = text(&["LG 공시가 대부분 0원으로 왔어요. 공시를 확인하고 상담해요"]);
        let got = fold(vec![
            before.clone(),
            phones("SK", old, 0..3),
            between.clone(),
            phones("SK", old, 3..5),
            phones("KT", old, 0..4),
            phones("LG", new, 0..1),
            phones("LG", old, 1..4),
            phones("LG", new, 4..6),
            after.clone(),
        ]);
        let want = [
            before,
            text(&["SK 단말 5개 공시는 12월 31일 09:15 자료예요\nSM-T00 · SM-T01 · SM-T02 · SM-T03 · SM-T04"]),
            between,
            phones("KT", old, 0..4),
            text(&["LG 단말 6개 공시는 앞 자료예요\n1월 2일 09:15 자료: SM-T00 · SM-T04 · SM-T05\n12월 31일 09:15 자료: SM-T01 · SM-T02 · SM-T03"]),
            after,
        ];
        assert_eq!(got, want.concat());
        assert_eq!(fold(vec![]), Vec::<Value>::new());
    }
}
