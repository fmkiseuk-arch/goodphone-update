//! `AppCore`: 앱 안 파일과 서버 통신을 묶어요. 로그인·승인 대기·`me`·`lists`·로그아웃·앱 열기.
//! 로그인은 멱등이 아니라서(틀림을 세요) 절대 저절로 다시 보내지 않아요(약속 0-6).

use crate::address::address_ok;
use crate::draft::Draft;
use crate::ids::{is_uuid_v4, uuid_v4};
use crate::scan::ScanResult;
use crate::http::{shown, Answer, Api, Key, PhoneClock, Shown, Timeouts};
use crate::store::Store;
use crate::text::{clean_text, NAME_MAX};
use crate::{build_domain, APP_VERSION, BUILD_URL};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::time::{Duration, Instant};

/// 공용 폰 최근 이름 단추 수(화면 U4).
pub const RECENT_NAMES_MAX: usize = 5;

/// 서버가 주는 `me`(약속 2-2).
#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Me {
    pub person: Option<Person>,
    #[serde(default)]
    pub device: Value,
    pub session: Session,
    #[serde(default)]
    pub work: Option<Work>,
    #[serde(default)]
    pub default_place_id: Option<i64>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Person {
    pub name: String,
    #[serde(default)]
    pub gen: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub home_store: Option<String>,
    #[serde(default)]
    pub display: String,
    #[serde(default)]
    pub test: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Session {
    pub scope: String,
    #[serde(default)]
    pub batch_id: Option<String>,
    #[serde(default)]
    pub expires_at: i64,
    #[serde(default)]
    pub register_until_at: Option<i64>,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Work {
    pub working: Option<bool>,
    pub place_id: Option<i64>,
    pub place_name: Option<String>,
    pub store: Option<String>,
    pub guess: bool,
    pub unmapped: bool,
    pub source: String,
    pub as_of: Option<i64>,
}

pub enum LoginOutcome {
    Ok(Me),
    Pending { message: String },
}

/// 보내기 대기가 남아 로그아웃을 막았어요.
#[derive(Debug)]
pub struct LogoutBlocked {
    /// 안 보낸 입고 줄 수.
    pub unsent: usize,
    /// 안 보낸 일(판매·이동) 줄 수.
    pub actions: usize,
    pub unreadable: usize,
    pub message: String,
}

const WAIT_MESSAGE: &str = "관리자 승인을 기다리고 있어요";

/// 그 일의 열쇠가 끝났나(공용 폰의 일 열쇠는 24시간). 언제 끝나는지 모르면 끝나지 않은 것으로 봐요.
pub(crate) fn batch_ended(me: Option<&Value>, now_ms: i64) -> bool {
    let until = me.and_then(|m| m["session"]["expires_at"].as_i64()).unwrap_or(0);
    until > 0 && until <= now_ms
}

/// 펌프 잠금을 기한을 두고 기다릴 때 다시 잡아 보는 사이.
const PUMP_POLL: Duration = Duration::from_millis(20);

/// 펌프 잠금을 기다리는 동안 세워 두는 표시(잡았거나 그만두면 내려요).
struct PumpWait<'a>(&'a AtomicUsize);

impl PumpWait<'_> {
    fn new(n: &AtomicUsize) -> PumpWait<'_> {
        n.fetch_add(1, Ordering::SeqCst);
        PumpWait(n)
    }
}

impl Drop for PumpWait<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

pub struct AppCore {
    store: Store,
    api: RwLock<Arc<Api>>,
    clock: Arc<dyn PhoneClock>,
    timeouts: Timeouts,
    pump: Mutex<()>,
    /// 펌프 잠금을 기다리는 쪽의 수.
    pump_waits: AtomicUsize,
    /// 펌프 잠금을 못 잡아 다음 펌프에 맡긴 줄이 있나.
    pump_left: AtomicBool,
    intake: Mutex<()>,
    epoch: Mutex<()>,
    sales: Mutex<()>,
    stocktake: Mutex<()>,
    calls: Mutex<HashMap<String, u32>>,
}

/// 한국 시각(UTC+9)의 (년, 월, 일, 시, 분).
fn kst_parts(ms: i64) -> (i64, u32, u32, u32, u32) {
    let secs = ms.div_euclid(1000) + 9 * 3600;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // 날짜 계산(Howard Hinnant의 civil_from_days).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = if m <= 2 { y + 1 } else { y };
    (y, m, d, (rem / 3600) as u32, ((rem % 3600) / 60) as u32)
}

/// 한국 날짜 `"YYYY-MM-DD"`(폰 시간대와 상관없이 UTC+9).
pub fn kst_date(ms: i64) -> String {
    let (y, m, d, _, _) = kst_parts(ms);
    format!("{y:04}-{m:02}-{d:02}")
}

/// 한국 시각 `"M/D HH:mm"`.
pub fn kst_md_hm(ms: i64) -> String {
    let (_, m, d, h, mi) = kst_parts(ms);
    format!("{m}/{d} {h:02}:{mi:02}")
}

fn version_parts(v: &str) -> Option<[u64; 3]> {
    let mut it = v.split('.');
    let mut out = [0u64; 3];
    for slot in out.iter_mut() {
        let p = it.next()?;
        if p.is_empty() || !p.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        *slot = p.parse().ok()?;
    }
    if it.next().is_some() {
        return None;
    }
    Some(out)
}

/// `a ≤ b`(숫자.숫자.숫자를 숫자로 견줘요). 꼴이 틀리면 거짓.
pub fn version_le(a: &str, b: &str) -> bool {
    match (version_parts(a), version_parts(b)) {
        (Some(a), Some(b)) => a <= b,
        _ => false,
    }
}

/// `hello`의 모양: `server_version`·`min_app_version`이 글, `now`가 정수, `epoch`가 소문자 16진수 32자.
pub fn hello_ok(json: &Map<String, Value>) -> bool {
    let text = |k: &str| json.get(k).map(Value::is_string).unwrap_or(false);
    let now = json.get("now").map(|v| v.is_i64() || v.is_u64()).unwrap_or(false);
    let epoch = json
        .get("epoch")
        .and_then(Value::as_str)
        .map(|e| e.len() == 32 && e.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)))
        .unwrap_or(false);
    text("server_version") && text("min_app_version") && now && epoch
}

fn parse_me(v: Option<&Value>) -> Option<Me> {
    serde_json::from_value(v?.clone()).ok()
}

impl AppCore {
    /// 주소: 인자(시험용, 저장하지 않아요) → 우리 도메인 안의 저장된 주소 → 빌드 주소(저장된 값은 지워요).
    /// 쓰기가 실패해도(폰이 꽉 참) 열어요: 설치 번호는 로그인이 만들고 못 만들면 `storage`로 알려요.
    pub fn open(dir: &Path, base: Option<&str>, t: Timeouts, clock: Arc<dyn PhoneClock>) -> io::Result<AppCore> {
        let store = Store::open(dir)?;
        let base = match base {
            Some(b) => b.to_string(),
            None => {
                let saved = store.local().base_url;
                match saved.as_deref().and_then(|u| address_ok(u, build_domain())) {
                    Some(u) => u,
                    None => {
                        if saved.is_some() {
                            let _ = store.update_local(|l| l.base_url = None);
                        }
                        BUILD_URL.to_string()
                    }
                }
            }
        };
        let api = Arc::new(Api::new(&base, t, clock.clone()));
        Ok(AppCore {
            store,
            api: RwLock::new(api),
            clock,
            timeouts: t,
            pump: Mutex::new(()),
            pump_waits: AtomicUsize::new(0),
            pump_left: AtomicBool::new(false),
            intake: Mutex::new(()),
            epoch: Mutex::new(()),
            sales: Mutex::new(()),
            stocktake: Mutex::new(()),
            calls: Mutex::new(HashMap::new()),
        })
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn timeouts(&self) -> Timeouts {
        self.timeouts
    }

    pub fn clock(&self) -> &Arc<dyn PhoneClock> {
        &self.clock
    }

    pub fn now_ms(&self) -> i64 {
        self.clock.now_ms()
    }

    /// 서버 시각 = 폰 시각 + 폰 시계 차이.
    pub fn server_now_ms(&self) -> i64 {
        self.now_ms() + self.store.local().clock_offset_ms.unwrap_or(0)
    }

    /// 지금 서버 주소.
    pub fn base(&self) -> String {
        self.api().base().to_string()
    }

    pub fn api(&self) -> Arc<Api> {
        self.api.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn set_api(&self, base: &str) {
        let api = Arc::new(Api::new(base, self.timeouts, self.clock.clone()));
        *self.api.write().unwrap_or_else(|e| e.into_inner()) = api;
    }

    /// 보내기 펌프·고치기·로그아웃과 [등록]의 보내기를 하나씩 하게 하는 잠금. 펌프는 기다리는 쪽이 있으면 줄 사이(`pump_waited`)와
    /// 사진 사이(`pump_wanted`)에서 비켜 줘요.
    pub fn pump_lock(&self) -> MutexGuard<'_, ()> {
        let _w = PumpWait::new(&self.pump_waits);
        self.pump.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 펌프 잠금을 `limit`까지만 기다려서 잡아요. 그때까지 못 잡으면 `None`.
    pub(crate) fn pump_lock_within(&self, limit: Duration) -> Option<MutexGuard<'_, ()>> {
        let _w = PumpWait::new(&self.pump_waits);
        let t0 = Instant::now();
        loop {
            if let Some(g) = self.try_pump_lock() {
                return Some(g);
            }
            if t0.elapsed() >= limit {
                self.set_pump_left(true);
                return None;
            }
            std::thread::sleep(PUMP_POLL);
        }
    }

    /// 펌프 잠금을 지금 기다리는 쪽이 있나.
    pub(crate) fn pump_waited(&self) -> bool {
        self.pump_waits.load(Ordering::SeqCst) > 0
    }

    /// 남은 사진보다 먼저 할 것이 있나: 지금 기다리는 쪽이나, 다음 펌프에 맡긴 줄.
    pub(crate) fn pump_wanted(&self) -> bool {
        self.pump_waited() || self.pump_left.load(Ordering::SeqCst)
    }

    /// 펌프 잠금을 못 잡은 [등록]·[처리]가 그 줄을 다음 펌프에 맡겨요(`true`): 사진을 올리던 펌프는 거기서 멈춰요. 새로 시작한 펌프는 줄부터
    /// 보내니까 내려요(`false`).
    pub(crate) fn set_pump_left(&self, left: bool) {
        self.pump_left.store(left, Ordering::SeqCst);
    }

    /// 입고를 초안 ↔ 보내기 대기로 옮기는 일, 초안 고치기, 사진 파일 지우기를 하나씩 하게 하는 잠금: 같은 초안을 두 번 옮기거나,
    /// 옮기는 중에 붙은 폰을 초안과 같이 지우거나, 옮기는 중인 입고의 사진 사본을 지우지 않게 해요. 로그아웃 말고는 통신하는 동안
    /// 잡지 않아요([등록]이 사진 올리기를 기다리지 않게). 펌프 잠금과 같이 잡을 때는 펌프 잠금이 먼저예요.
    pub fn intake_lock(&self) -> MutexGuard<'_, ()> {
        self.intake.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 판 번호 기록(`seen_epochs`·`jobs.json`)을 하나씩 고치게 하는 잠금. 통신하는 동안에는 잡지 않아요.
    pub(crate) fn epoch_lock(&self) -> MutexGuard<'_, ()> {
        self.epoch.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 상담 자료 확인(받기·폰에 쓰기)을 하나씩 하게 하는 잠금(앱을 켤 때 미리 받기와 [상담] 확인이 겹치지 않게).
    pub(crate) fn sales_lock(&self) -> MutexGuard<'_, ()> {
        self.sales.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 재고조사 초안을 읽고 고쳐 쓰는 일을 하나씩 하게 하는 잠금. 통신하는 동안에는 잡지 않아요.
    pub(crate) fn stocktake_lock(&self) -> MutexGuard<'_, ()> {
        self.stocktake.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 펌프 잠금을 기다리지 않고 잡아 봐요.
    pub(crate) fn try_pump_lock(&self) -> Option<MutexGuard<'_, ()>> {
        match self.pump.try_lock() {
            Ok(g) => Some(g),
            Err(std::sync::TryLockError::Poisoned(e)) => Some(e.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) => None,
        }
    }

    /// 이 AppCore가 보낸 요청 수(메서드마다, 시험용).
    #[doc(hidden)]
    pub fn calls(&self, method: &str) -> u32 {
        self.calls.lock().unwrap_or_else(|e| e.into_inner()).get(method).copied().unwrap_or(0)
    }

    fn count(&self, method: &str) {
        *self.calls.lock().unwrap_or_else(|e| e.into_inner()).entry(method.to_string()).or_insert(0) += 1;
    }

    /// 요청 뒤 공통: 시계 차이·업데이트 표시, 401이면 그 열쇠를 지워요.
    fn after(&self, a: &Answer, key: Option<&Key>, hello: bool) {
        self.observe(a, hello);
        if a.code() == Some("unauthorized") {
            if let Some(k) = key {
                self.drop_key(&k.0);
            }
        }
    }

    pub fn get(&self, path: &str, key: Option<&Key>) -> Answer {
        self.count("GET");
        let a = self.api().get(path, key);
        self.after(&a, key, path == "/api/v1/hello");
        a
    }

    /// 큰 JSON 답(상담 자료)을 읽는 `get`(세기·`after`는 같아요).
    pub fn get_big(&self, path: &str, key: Option<&Key>) -> Answer {
        self.count("GET");
        let a = self.api().get_big(path, key);
        self.after(&a, key, false);
        a
    }

    /// 바이트 답(상담 그림)을 읽는 `get`(세기·`after`는 같아요: 401이면 열쇠 버리기, `app_too_old`면 업데이트 표시).
    pub fn get_bytes(&self, path: &str, key: Option<&Key>, limit: u64) -> (Answer, Option<Vec<u8>>) {
        self.count("GET");
        let (a, bytes) = self.api().get_bytes(path, key, limit);
        self.after(&a, key, false);
        (a, bytes)
    }

    pub fn post(&self, path: &str, key: Option<&Key>, body: &Value, login: bool) -> Answer {
        self.count("POST");
        let a = self.api().post(path, key, body, login);
        self.after(&a, key, false);
        a
    }

    /// 기한을 정한 `post`(세기·`after`는 같아요).
    pub fn post_within(&self, path: &str, key: Option<&Key>, body: &Value, within: std::time::Duration) -> Answer {
        self.count("POST");
        let a = self.api().post_within(path, key, body, within);
        self.after(&a, key, false);
        a
    }

    pub fn put_jpeg(&self, path: &str, key: &Key, bytes: &[u8]) -> Answer {
        self.count("PUT");
        let a = self.api().put_jpeg(path, key, bytes);
        self.after(&a, Some(key), false);
        a
    }

    /// 모든 답 뒤에 불러요: 우리 서버의 셀 수 있는 답이면 시계 차이, 2xx면 업데이트 표시 풀기,
    /// `app_too_old`면 업데이트 표시.
    pub fn observe(&self, a: &Answer, hello: bool) {
        self.note_epoch(a, hello);
        let offset = a.offset_ms(hello);
        let ok2xx = a.counts(hello) && matches!(a.status, Some(200..=299));
        let too_old = a.code() == Some("app_too_old");
        if offset.is_none() && !ok2xx && !too_old {
            return;
        }
        let _ = self.store.update_local(|l| {
            if let Some(o) = offset {
                l.clock_offset_ms = Some(o);
            }
            if ok2xx {
                l.update_needed = None;
            }
            if too_old {
                l.update_needed = Some(APP_VERSION.to_string());
            }
        });
    }

    /// 그 값의 열쇠(기기 또는 그 묶음)만 지워요.
    fn drop_key(&self, token: &str) {
        let mut dropped: Vec<String> = Vec::new();
        let _ = self.store.update_keys(|k| {
            if k.device.as_deref() == Some(token) {
                k.device = None;
            }
            k.batch.retain(|b, v| {
                if v == token {
                    dropped.push(b.clone());
                    false
                } else {
                    true
                }
            });
        });
        if !dropped.is_empty() {
            let _ = self.store.update_local(|l| {
                for b in &dropped {
                    l.batch_me.remove(b);
                }
            });
        }
    }

    /// 끝난 일 열쇠와 그 `me`를 치워요(펌프 끝에 불러요). 두면 일마다 하나씩 쌓여서, 답마다 다시 쓰는 `local.json`이 계속 커져요.
    /// 그 일이 보내기 대기에 있으면 서버가 끝난 열쇠를 거절한 때처럼 이름·비밀번호를 다시 기다려요.
    pub(crate) fn prune_batch_keys(&self) {
        let now = self.server_now_ms();
        let keys = self.store.keys().batch;
        let ended: Vec<String> =
            self.store.local().batch_me.iter().filter(|(_, m)| batch_ended(Some(m), now)).map(|(b, _)| b.clone()).collect();
        if ended.is_empty() {
            return;
        }
        // 그사이 다시 로그인해서 새로 받은 열쇠와 `me`는 남겨요.
        if self.store.update_keys(|k| k.batch.retain(|b, t| !ended.contains(b) || keys.get(b) != Some(t))).is_ok() {
            let _ = self.store.update_local(|l| l.batch_me.retain(|b, m| !ended.contains(b) || !batch_ended(Some(m), now)));
        }
    }

    /// 공용 폰: 그 묶음의 batch 열쇠, 아니면 기기 열쇠.
    pub fn key_for(&self, batch_id: Option<&str>) -> Option<Key> {
        let k = self.store.keys();
        if let Some(b) = batch_id {
            if let Some(t) = k.batch.get(b) {
                return Some(Key(t.clone()));
            }
        }
        k.device.map(Key)
    }

    /// 기기 열쇠, 없으면 아직 안 끝난 것 중 기한이 가장 늦은 batch 열쇠(그 묶음 번호와 같이).
    fn pick_key(&self) -> Option<(Key, Option<String>)> {
        let k = self.store.keys();
        if let Some(d) = k.device {
            return Some((Key(d), None));
        }
        let local = self.store.local();
        let expires = |b: &str| local.batch_me.get(b).and_then(|m| m["session"]["expires_at"].as_i64()).unwrap_or(0);
        let now = self.server_now_ms();
        k.batch
            .iter()
            .filter(|(b, _)| !batch_ended(local.batch_me.get(*b), now))
            .max_by_key(|(b, _)| expires(b))
            .map(|(b, t)| (Key(t.clone()), Some(b.clone())))
    }

    /// 기기 열쇠, 없으면 아직 안 끝난 것 중 `local.batch_me`의 `session.expires_at`이 가장 늦은 batch 열쇠.
    pub fn any_key(&self) -> Option<Key> {
        self.pick_key().map(|(k, _)| k)
    }

    /// 로그인·대기의 `ok` 답을 저장해요. batch 범위면 그 묶음의 열쇠(기기 열쇠·`me`는 그대로), 아니면 기기 열쇠.
    fn keep_login(&self, json: &Map<String, Value>, asked_batch: Option<&str>) -> Result<Me, Shown> {
        let token = json.get("token").and_then(Value::as_str);
        let me_v = json.get("me").cloned();
        let (Some(token), Some(me)) = (token, parse_me(me_v.as_ref())) else {
            return Err(Shown::new("not_json", crate::http::NOT_JSON_MESSAGE));
        };
        let me_v = me_v.unwrap_or(Value::Null);
        let batch = if me.session.scope == "batch" {
            me.session.batch_id.clone().or_else(|| asked_batch.map(str::to_string))
        } else {
            None
        };
        let io_err = |_| Shown::new("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요");
        match &batch {
            Some(b) => {
                // `me`를 먼저 적어요: 끝난 열쇠를 치우는 쪽(`prune_batch_keys`)이 앞 `me`를 보고 새 열쇠를 지우지 않게.
                self.store.update_local(|l| {
                    l.batch_me.insert(b.clone(), me_v.clone());
                })
                .map_err(io_err)?;
                self.store.update_keys(|k| {
                    k.batch.insert(b.clone(), token.to_string());
                })
                .map_err(io_err)?;
            }
            None => {
                self.store.update_keys(|k| k.device = Some(token.to_string())).map_err(io_err)?;
                self.keep_me(&me, &me_v);
            }
        }
        self.release_holds(batch.as_deref());
        Ok(me)
    }

    fn keep_me(&self, me: &Me, me_v: &Value) {
        let day = kst_date(self.server_now_ms());
        let work = me_v.get("work").filter(|w| w.is_object()).cloned();
        let has_person = me.person.is_some();
        let _ = self.store.update_local(|l| {
            l.me = Some(me_v.clone());
            if has_person {
                l.work_day = work.map(|w| (day, w));
            } else {
                // 공용 폰의 기기 열쇠로는 받을 이동 수를 다시 물을 수 없어요: 앞 사람의 수를 남기지 않아요.
                l.incoming = None;
            }
        });
        if let Some(shared) = me.device["shared"].as_bool() {
            self.align_rows(shared, has_person);
        }
    }

    /// 이름·비밀번호 로그인(60초까지 기다려요). 저절로 다시 보내지 않아요.
    pub fn login(&self, name: &str, pin: &str, batch_id: Option<&str>) -> Result<LoginOutcome, Shown> {
        let Some(name) = clean_text(name, NAME_MAX) else {
            return Err(Shown::new("bad_request", "이름을 넣어 주세요"));
        };
        let install_id = self
            .store
            .install_id()
            .map_err(|_| Shown::new("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요"))?;
        let body = json!({
            "name": name,
            "pin": pin,
            "install_id": install_id,
            "device_model": self.store.local().device_model,
            "batch_id": batch_id,
        });
        let a = self.post("/api/v1/login", None, &body, true);
        let out = self.login_answer(&a, batch_id)?;
        if let (LoginOutcome::Ok(_), Some(_)) = (&out, batch_id) {
            let _ = self.store.update_local(|l| {
                l.recent_names.retain(|n| n != &name);
                l.recent_names.insert(0, name.clone());
                l.recent_names.truncate(RECENT_NAMES_MAX);
            });
        }
        Ok(out)
    }

    fn login_answer(&self, a: &Answer, batch_id: Option<&str>) -> Result<LoginOutcome, Shown> {
        let json = match (a.ok(), a.json.as_ref()) {
            (true, Some(j)) => j,
            _ => return Err(shown(a)),
        };
        match json.get("status").and_then(Value::as_str) {
            Some("ok") => {
                let me = self.keep_login(json, batch_id)?;
                if batch_id.is_none() {
                    let _ = self.store.update_keys(|k| k.wait = None);
                }
                Ok(LoginOutcome::Ok(me))
            }
            Some("pending") => {
                if let Some(t) = json.get("wait_ticket").and_then(Value::as_str) {
                    let t = t.to_string();
                    let _ = self.store.update_keys(|k| k.wait = Some(t));
                }
                let message = json.get("message").and_then(Value::as_str).unwrap_or(WAIT_MESSAGE).to_string();
                Ok(LoginOutcome::Pending { message })
            }
            _ => Err(Shown::new("not_json", crate::http::NOT_JSON_MESSAGE)),
        }
    }

    /// 승인 대기표로 다시 물어요.
    pub fn login_wait(&self) -> Result<LoginOutcome, Shown> {
        let Some(ticket) = self.store.keys().wait else {
            return Err(Shown::new("no_wait", "기다리는 로그인이 없어요. 다시 로그인해 주세요"));
        };
        let a = self.post("/api/v1/login/wait", None, &json!({ "wait_ticket": ticket }), false);
        if matches!(a.status, Some(401) | Some(403)) && a.code().is_some() {
            let _ = self.store.update_keys(|k| k.wait = None);
            return Err(shown(&a));
        }
        let out = self.login_answer(&a, None)?;
        if let LoginOutcome::Ok(_) = out {
            let _ = self.store.update_keys(|k| k.wait = None);
        }
        Ok(out)
    }

    fn me_with(&self, key: &Key, batch: Option<&str>) -> Result<Me, Shown> {
        let a = self.get("/api/v1/me", Some(key));
        if !a.ok() {
            return Err(shown(&a));
        }
        let me_v = Value::Object(a.json.clone().unwrap_or_default());
        let Some(me) = parse_me(Some(&me_v)) else {
            return Err(Shown::new("not_json", crate::http::NOT_JSON_MESSAGE));
        };
        match batch {
            Some(b) => {
                let b = b.to_string();
                let _ = self.store.update_local(|l| {
                    l.batch_me.insert(b, me_v.clone());
                });
            }
            None => self.keep_me(&me, &me_v),
        }
        Ok(me)
    }

    /// `GET me`. 실패면 `Shown`이고 저장된 `me`는 남아요.
    pub fn me(&self) -> Result<Me, Shown> {
        let Some((key, batch)) = self.pick_key() else {
            return Err(Shown::new("unauthorized", "로그인해 주세요"));
        };
        self.me_with(&key, batch.as_deref())
    }

    /// `GET lists`. 받으면 저장하고, 못 받으면 저장해 둔 것을 줘요.
    pub fn lists(&self) -> Result<Value, Shown> {
        let saved = self.store.local().lists;
        let Some(key) = self.any_key() else {
            return saved.ok_or_else(|| Shown::new("unauthorized", "로그인해 주세요"));
        };
        let a = self.get("/api/v1/lists", Some(&key));
        if a.ok() {
            let v = Value::Object(a.json.clone().unwrap_or_default());
            let _ = self.store.update_local(|l| l.lists = Some(v.clone()));
            return Ok(v);
        }
        saved.ok_or_else(|| shown(&a))
    }

    /// 로그아웃. 보내기 대기가 남았으면 두 번 확인(`discard_confirms == 2`)해야 지우고 나가요.
    /// 서버의 답과 상관없이 폰의 열쇠를 지워요(설치 번호는 그대로).
    pub fn logout(&self, discard_confirms: u8) -> Result<(), LogoutBlocked> {
        let _g = self.pump_lock();
        // 저장하는 중인 [등록]은 끝난 뒤에 세고, 세고 나서 열쇠를 지울 때까지 새로 저장하지 못하게 해요.
        let _i = self.intake_lock();
        let mut unsent = Vec::new();
        let mut unreadable = Vec::new();
        let mut actions = 0;
        for n in self.store.names("outbox") {
            let name = format!("outbox/{n}.json");
            match self.store.read::<Value>(&name) {
                Ok(Some(v)) => match v.get("state").and_then(Value::as_str) {
                    Some("Sending") | Some("NeedsFix") => {
                        if v.get("kind").and_then(Value::as_str) == Some("Action") {
                            actions += 1;
                        }
                        unsent.push(name)
                    }
                    Some("Received") | Some("Passed") => {}
                    _ => unreadable.push(name),
                },
                Ok(None) | Err(_) => {}
            }
        }
        let (n, m) = (unsent.len() - actions, unreadable.len());
        if n + actions + m > 0 && discard_confirms < 2 {
            // 0인 쪽은 빼요(입고만이면 1단계 글 그대로).
            let mut parts = Vec::new();
            if n > 0 || actions == 0 {
                parts.push(format!("입고 {n}건"));
            }
            if actions > 0 {
                parts.push(format!("판매·이동 {actions}건"));
            }
            let mut message = format!("아직 안 보낸 {}이 있어요", parts.join(" · "));
            if m > 0 {
                message.push_str(&format!(" · 읽지 못한 입고 {m}건"));
            }
            return Err(LogoutBlocked { unsent: n, actions, unreadable: m, message });
        }
        for name in &unsent {
            let _ = self.store.remove(name);
        }
        for name in &unreadable {
            let _ = self.store.set_aside(name);
        }
        if let Some(key) = self.any_key() {
            let _ = self.post("/api/v1/logout", Some(&key), &json!({}), false);
        }
        let _ = self.store.update_keys(|k| {
            k.device = None;
            k.batch.clear();
            k.wait = None;
        });
        let _ = self.store.update_local(|l| {
            l.me = None;
            l.batch_me.clear();
            l.work_day = None;
            l.incoming = None;
        });
        Ok(())
    }

    /// 앱을 켤 때와 돌아올 때: `hello`(열쇠 없이) → 열쇠가 있으면 `me`. `hello`의 `hide_recents`(참일 때만 켜짐)를
    /// 적어 둬요. `hello`가 안 되거나 모양이 틀리면 마지막 값 그대로예요.
    pub fn app_opened(&self) {
        let a = self.get("/api/v1/hello", None);
        if let (true, Some(j)) = (a.ok(), a.json.as_ref()) {
            if hello_ok(j) {
                let min = j.get("min_app_version").and_then(Value::as_str).unwrap_or("");
                let hide = j.get("hide_recents") == Some(&Value::Bool(true));
                let fresh = version_le(min, APP_VERSION);
                let _ = self.store.update_local(|l| {
                    if fresh {
                        l.update_needed = None;
                    }
                    l.hide_recents = hide;
                });
            }
        }
        if let Some((key, batch)) = self.pick_key() {
            let _ = self.me_with(&key, batch.as_deref());
        }
        self.ask_photo_lists();
        self.drop_unused_photos();
    }
}

impl AppCore {
    /// 최근 앱 목록에서 화면을 가릴지(마지막으로 받은 `hello`, 관리자 [설정] ⑩).
    pub fn hide_recents(&self) -> bool {
        self.store.local().hide_recents
    }
}

// ---- 입고 초안(Task 5) ----

fn storage_err() -> Shown {
    Shown::new("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요")
}

impl AppCore {
    /// 저장된 입고 초안.
    pub fn draft(&self) -> Option<Draft> {
        self.store.read::<Draft>("draft.json").ok().flatten()
    }

    /// 새 입고 초안(묶음 번호 = 새 UUID v4). 이미 초안이 있으면 그것을 그대로 줘요(찍은 폰을 잃지 않게).
    pub fn draft_new(&self) -> Draft {
        let now = self.now_ms();
        let made = self.store.update_if::<Draft>("draft.json", |cur| match cur {
            Some(_) => None,
            None => Some(Draft::new(uuid_v4(), now)),
        });
        match made {
            Ok(Some(d)) => d,
            _ => self.draft().unwrap_or_else(|| Draft::new(uuid_v4(), now)),
        }
    }

    /// 화면이 고친 초안을 저장해요. 그 묶음이 이미 보내기 대기에 있으면 거절해요(늦게 온 저장이 초안을 되살리지 않게).
    pub fn draft_save(&self, d: &Draft) -> Result<(), Shown> {
        if !is_uuid_v4(&d.batch_id) {
            return Err(Shown::new("bad_request", "입고 번호가 틀려요"));
        }
        let _g = self.intake_lock();
        let outbox = self.store.dir().join(format!("outbox/{}.json", d.batch_id));
        let mut registered = false;
        self.store
            .update_if::<Draft>("draft.json", |_| {
                if outbox.exists() {
                    registered = true;
                    None
                } else {
                    Some(d.clone())
                }
            })
            .map_err(|_| storage_err())?;
        if registered {
            return Err(Shown::new("already_registered", "이미 [등록]한 입고예요"));
        }
        Ok(())
    }

    /// 스캐너를 열기 전에 이번 라운드의 통신사와 `scanning`을 먼저 저장해요.
    pub fn draft_begin_scan(&self, carrier: &str) -> Result<Draft, Shown> {
        let _g = self.intake_lock();
        let now = self.now_ms();
        self.store
            .update_if::<Draft>("draft.json", |cur| {
                let mut d = cur.unwrap_or_else(|| Draft::new(uuid_v4(), now));
                d.begin_scan(carrier);
                Some(d)
            })
            .map_err(|_| storage_err())?
            .ok_or_else(storage_err)
    }

    /// 스캔 결과를 초안에 붙여요. 통신사 목록은 저장해 둔 `lists`의 것이에요.
    pub fn draft_attach(&self, scan: Value) -> Result<Draft, Shown> {
        let scan: ScanResult = serde_json::from_value(scan).map_err(|_| Shown::new("bad_scan", "스캔 결과를 읽지 못했어요"))?;
        let carriers: Vec<String> = self
            .store
            .local()
            .lists
            .as_ref()
            .and_then(|l| l.get("carriers"))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|c| c.as_str().map(str::to_string)).collect())
            .unwrap_or_default();
        if let Some(model) = scan.device.as_ref().and_then(|d| d.model.as_deref()).and_then(|m| clean_text(m, NAME_MAX)) {
            let _ = self.store.update_local(|l| l.device_model = Some(model));
        }
        let _g = self.intake_lock();
        let now = self.now_ms();
        self.store
            .update_if::<Draft>("draft.json", |cur| {
                let mut d = cur.unwrap_or_else(|| Draft::new(uuid_v4(), now));
                d.attach(&scan, &carriers);
                Some(d)
            })
            .map_err(|_| storage_err())?
            .ok_or_else(storage_err)
    }

    /// 초안을 버려요.
    pub fn draft_drop(&self) {
        let _ = self.store.remove("draft.json");
    }
}
