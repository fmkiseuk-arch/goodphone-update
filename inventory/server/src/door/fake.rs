//! 가짜 출퇴근 입구(시험용). 시험이 명단·출퇴근 기록·답의 모양·지연을 정하고, 받은 요청은 비밀을
//! 가린 채 적어 둬요. 진짜 입구(계획 2)의 순서와 규칙을 따라요(약속 3-1~3-4, 1-12).
//! 공유 키를 들고 있어서 `Debug`를 만들지 않아요.

use super::{Door, DoorState, RawReply};
use crate::clock::{self, Clock};
use crate::ids;
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// 기록에서 비밀 대신 넣는 글.
const HIDDEN: &str = "<hidden>";
/// 기록에서 가리는 칸.
const SECRET_FIELDS: [&str; 3] = ["key", "pin", "admin_pin"];
const SAMPLE_NAME: &str = "예시직원";
const ADMIN_NAME: &str = "관리자";
const TEST_NAME: &str = "테스트";
const DEFAULT_ADMIN_PIN: &str = "735190";
/// 관리자 비밀번호 틀림을 이만큼 넘게 세면(11번째) 1시간 막아요(약속 3-5).
pub const ADMIN_FAIL_LIMIT: u32 = 10;
/// 관리자 틀림을 세는 창이자 막는 시간(1시간).
pub const ADMIN_LOCK_MS: i64 = 3_600_000;
/// 출퇴근 `weakAdminPin_`의 쉬운 비밀번호 목록.
const WEAK_ADMIN_PINS: [&str; 9] = [
    "123456",
    "654321",
    "012345",
    "123123",
    "112233",
    "121212",
    "1234567",
    "12345678",
    "123456789",
];
/// `no_pin`의 글(설계 4-2의 문장).
const NO_PIN_MSG: &str = "아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서).";
/// 1A의 가짜 입구가 아는 기능. 나머지는 `set_op_mode(op, Raw(…))`로 시험이 답을 정해요.
const KNOWN_OPS: [&str; 7] = [
    "hello", "login", "today", "admin", "claim", "roster", "alert",
];
/// 재고 서버가 아니어도 `not_active`로 답하지 않는 기능(약속 3-1의 5).
const FREE_OPS: [&str; 4] = ["admin", "claim", "backup_list", "backup_get"];
/// `epoch`이 없어도(`null`) 되는 기능.
const NO_EPOCH_OPS: [&str; 5] = ["hello", "admin", "claim", "backup_list", "backup_get"];
/// `today`의 `names` 한도(약속 3-6).
const NAMES_MAX: usize = 50;
/// 알림 `n`의 한도(약속 1-12).
const ALERT_N_MAX: i64 = 99_999;
const MINUTE_MS: i64 = 60_000;
const DAY_MS: i64 = 24 * 60 * MINUTE_MS;
/// `today`의 `at`은 지금 + 5분까지, 지금 − 16일까지예요(약속 3-4).
const AT_AHEAD_MS: i64 = 5 * MINUTE_MS;
const AT_BEHIND_MS: i64 = 16 * DAY_MS;
/// 이 시(한국 시간) 전이면 어제 출근하고 퇴근을 안 찍은 근무가 이어져요(새벽 5시 규칙).
const NIGHT_END_HOUR: u32 = 5;

/// 가짜 입구가 답하는 법.
#[derive(Clone, Debug, PartialEq)]
pub enum FakeMode {
    /// 규칙대로 답해요.
    Normal,
    /// 이 서버 번호가 지금 재고 서버가 아니에요(`admin`·`claim`·`backup_list`·`backup_get` 말고는 `not_active`).
    NotActive,
    /// 키가 틀린 것처럼 `bad_key`로 답해요.
    BadKey,
    /// 답이 없어요(연결 실패처럼 바로 돌아와요).
    NoAnswer,
    /// JSON이 아닌 답(그 연결 상태로 나눠 본 것).
    NonJson(DoorState),
    /// 이 JSON을 그대로 답해요(`now`도 더하지 않아요).
    Raw(Value),
}

/// 가짜 입구가 받은 요청 하나. `fields`는 봉투에서 `op`·`req`·`server`·`epoch`을 뺀 나머지이고,
/// `key`·`pin`·`admin_pin`은 `"<hidden>"`으로 바꿔 적어요.
#[derive(Clone, Debug)]
pub struct Seen {
    pub op: String,
    pub req: String,
    pub server: String,
    pub epoch: Option<String>,
    pub fields: Value,
}

/// 가짜 출퇴근 입구.
pub struct FakeDoor {
    clock: Arc<dyn Clock>,
    key: String,
    inner: Mutex<Inner>,
}

struct Inner {
    people: Vec<Person>,
    /// (이름 그대로, 한국 날짜) → 그날의 출퇴근 줄.
    work: HashMap<(String, String), WorkRow>,
    mode: FakeMode,
    op_modes: HashMap<String, FakeMode>,
    fail_next: usize,
    delays: Vec<Delay>,
    /// 빈칸을 뺀 이름 → `retry_after_s`.
    locks: HashMap<String, u64>,
    alert_sent: bool,
    skew_ms: i64,
    admin_pin: String,
    /// 관리자 비밀번호 틀림의 칸 `{창이 시작한 때, 횟수, 막힌 끝}`(약속 3-5).
    admin_window_at: i64,
    admin_fails: u32,
    admin_locked_until: Option<i64>,
    /// 입구가 스스로 사장님께 보낸 알림 코드(예: `admin_locked`).
    door_alerts: Vec<String>,
    needs_redeploy: bool,
    seen: Vec<Seen>,
    alerts: Vec<(String, Option<String>, Option<i64>)>,
    running: HashMap<String, usize>,
    running_all: usize,
    peaks: HashMap<String, usize>,
    peak_all: usize,
    spans: Vec<Span>,
}

/// [직원]의 한 줄(재직).
struct Person {
    name: String,
    pin: Option<String>,
    home_store: Option<String>,
}

/// [출퇴근기록]의 한 줄.
#[derive(Default)]
struct WorkRow {
    clocked_in: bool,
    /// 찍은매장. 비었으면 소속으로 짐작해요.
    store: Option<String>,
    clocked_out: bool,
}

struct Delay {
    op: Option<String>,
    name: Option<String>,
    wait: Duration,
}

/// 한 번의 `send`가 시작하고 끝난 때.
struct Span {
    op: String,
    start: Instant,
    end: Option<Instant>,
}

impl FakeDoor {
    /// `now`는 `clock`의 PC 시각 + `set_skew_ms`의 차이예요. `key`가 맞는 공유 키예요.
    pub fn new(clock: Arc<dyn Clock>, key: &str) -> Arc<FakeDoor> {
        Arc::new(FakeDoor {
            clock,
            key: key.to_string(),
            inner: Mutex::new(Inner {
                people: Vec::new(),
                work: HashMap::new(),
                mode: FakeMode::Normal,
                op_modes: HashMap::new(),
                fail_next: 0,
                delays: Vec::new(),
                locks: HashMap::new(),
                alert_sent: true,
                skew_ms: 0,
                admin_pin: DEFAULT_ADMIN_PIN.to_string(),
                admin_window_at: 0,
                admin_fails: 0,
                admin_locked_until: None,
                door_alerts: Vec::new(),
                needs_redeploy: false,
                seen: Vec::new(),
                alerts: Vec::new(),
                running: HashMap::new(),
                running_all: 0,
                peaks: HashMap::new(),
                peak_all: 0,
                spans: Vec::new(),
            }),
        })
    }

    /// 재직 직원을 넣어요(이름이 그대로 같은 사람이 있으면 그 사람을 고쳐요). `pin`이 `None`이면 비밀번호가
    /// 아직 없고, `home_store`가 `None`이면 [직원] 매장이 비어 답의 `home_store`가 `null`이에요.
    pub fn add_person(&self, name: &str, pin: Option<&str>, home_store: Option<&str>) {
        let mut guard = self.inner();
        let inner = &mut *guard;
        let pin = pin.map(str::to_string);
        let home_store = home_store.map(str::to_string);
        match inner.people.iter_mut().find(|p| p.name == name) {
            Some(person) => {
                person.pin = pin;
                person.home_store = home_store;
            }
            None => inner.people.push(Person {
                name: name.to_string(),
                pin,
                home_store,
            }),
        }
    }

    /// 비밀번호를 바꿔요(세대 값이 달라져요).
    pub fn set_pin(&self, name: &str, pin: &str) {
        for person in self.inner().people.iter_mut().filter(|p| p.name == name) {
            person.pin = Some(pin.to_string());
        }
    }

    /// 명단에서 빼요(퇴사).
    pub fn remove_person(&self, name: &str) {
        self.inner().people.retain(|p| p.name != name);
    }

    /// 같은 이름의 재직 직원을 하나 더 넣어요(소속은 같고 비밀번호는 없어요).
    pub fn add_duplicate(&self, name: &str) {
        let mut inner = self.inner();
        let home_store = inner
            .people
            .iter()
            .find(|p| p.name == name)
            .and_then(|p| p.home_store.clone());
        inner.people.push(Person {
            name: name.to_string(),
            pin: None,
            home_store,
        });
    }

    /// 그날 출근을 찍어요. `store`가 `None`이면 찍은매장이 비어 소속으로 짐작해요(`guess`).
    pub fn clock_in(&self, name: &str, kst_date: &str, store: Option<&str>) {
        self.inner().work.insert(
            (name.to_string(), kst_date.to_string()),
            WorkRow {
                clocked_in: true,
                store: store.map(str::to_string),
                clocked_out: false,
            },
        );
    }

    /// 그날 퇴근을 찍어요.
    pub fn clock_out(&self, name: &str, kst_date: &str) {
        self.inner()
            .work
            .entry((name.to_string(), kst_date.to_string()))
            .or_default()
            .clocked_out = true;
    }

    /// 그날의 출퇴근 줄을 지워요.
    pub fn clear_work(&self, name: &str, kst_date: &str) {
        self.inner()
            .work
            .remove(&(name.to_string(), kst_date.to_string()));
    }

    /// 모든 기능이 답하는 법.
    pub fn set_mode(&self, mode: FakeMode) {
        self.inner().mode = mode;
    }

    /// 그 기능만 답하는 법(`set_mode`보다 앞서요). `Normal`을 주면 따로 정한 것을 지워 `set_mode`를 따라요.
    pub fn set_op_mode(&self, op: &str, mode: FakeMode) {
        let mut inner = self.inner();
        if mode == FakeMode::Normal {
            inner.op_modes.remove(op);
        } else {
            inner.op_modes.insert(op.to_string(), mode);
        }
    }

    /// 다음 `n`번의 `send`는 바로 `NoAnswer`예요(남은 수를 `n`으로 맞춰요).
    pub fn fail_next(&self, n: usize) {
        self.inner().fail_next = n;
    }

    /// 답하기 전에 기다리는 시간. `op`·`name`이 `None`이면 아무것이나예요(`name`은 봉투의 `name`이나
    /// `names`에 든 이름). 여럿이 맞으면 더 자세한 것(`op`과 `name` → `op` → `name` → 아무것이나)이고,
    /// 같은 (`op`, `name`)을 다시 주면 바꿔요. 기다리는 시간이 `send`의 `timeout`보다 길면 `timeout`만큼
    /// 기다린 뒤 `NoAnswer`예요.
    pub fn set_delay(&self, op: Option<&str>, name: Option<&str>, d: Duration) {
        let mut inner = self.inner();
        let (op, name) = (op.map(str::to_string), name.map(str::to_string));
        inner.delays.retain(|x| !(x.op == op && x.name == name));
        inner.delays.push(Delay { op, name, wait: d });
    }

    /// 그 이름(빈칸을 빼고 맞춰요)의 `login`을 막아요. `retry_after_s`가 0이면 풀어요.
    pub fn lock_name(&self, name: &str, retry_after_s: u64) {
        let mut inner = self.inner();
        if retry_after_s == 0 {
            inner.locks.remove(&compact(name));
        } else {
            inner.locks.insert(compact(name), retry_after_s);
        }
    }

    /// `alert`의 답 `sent`(기본 참. 거짓이면 하루 상한에 걸린 것이에요).
    pub fn set_alert_sent(&self, sent: bool) {
        self.inner().alert_sent = sent;
    }

    /// 그 이름(빈칸을 빼고 맞춰요)의 재직 직원이 한 사람이면 (소속, 세대 값): `login` 답과 같은 값이에요.
    /// 없거나 같은 이름이 둘이면 `None`이에요.
    pub fn who(&self, name: &str) -> Option<(Option<String>, String)> {
        let wanted = compact(name);
        let inner = self.inner();
        let mut found = inner.people.iter().filter(|p| compact(&p.name) == wanted);
        match (found.next(), found.next()) {
            (Some(person), None) => Some((person.home_store.clone(), gen_of(person))),
            _ => None,
        }
    }

    /// 구글 시각 − PC 시각(ms).
    pub fn set_skew_ms(&self, ms: i64) {
        self.inner().skew_ms = ms;
    }

    /// 관리자 비밀번호(기본 `735190`).
    pub fn set_admin_pin(&self, pin: &str) {
        self.inner().admin_pin = pin.to_string();
    }

    /// 관리자 비밀번호 틀림의 지금 창의 횟수(창이 1시간을 넘겼으면 0).
    pub fn admin_fail_count(&self) -> u32 {
        let now = self.clock.pc_now_ms();
        let inner = self.inner();
        let now = now.saturating_add(inner.skew_ms);
        if now - inner.admin_window_at > ADMIN_LOCK_MS {
            0
        } else {
            inner.admin_fails
        }
    }

    /// 입구가 스스로 사장님께 보낸 알림 코드(보낸 차례대로).
    pub fn door_alerts(&self) -> Vec<String> {
        self.inner().door_alerts.clone()
    }

    /// `hello`의 `needs_redeploy`(기본 거짓).
    pub fn set_needs_redeploy(&self, on: bool) {
        self.inner().needs_redeploy = on;
    }

    /// 받은 요청(받은 순서대로). `fail_next`·`NoAnswer`·지연으로 실패시킨 시도도 있어요.
    pub fn seen(&self) -> Vec<Seen> {
        self.inner().seen.clone()
    }

    /// 받은 요청 가운데 그 `op`의 수.
    pub fn count(&self, op: &str) -> usize {
        self.inner().seen.iter().filter(|s| s.op == op).count()
    }

    /// 받아들인 알림(코드, 이름, n). `sent`가 거짓이었던 것도 적혀요. 칸이 틀려 `bad_request`였던 것은 없어요.
    pub fn alerts(&self) -> Vec<(String, Option<String>, Option<i64>)> {
        self.inner().alerts.clone()
    }

    /// 그 `op`(없으면 모두)을 동시에 처리한 가장 많은 수. `send`가 시작할 때 +1, 끝낼 때 −1로 세요.
    pub fn peak(&self, op: Option<&str>) -> usize {
        let inner = self.inner();
        match op {
            Some(op) => inner.peaks.get(op).copied().unwrap_or(0),
            None => inner.peak_all,
        }
    }

    /// `a`의 한 호출과 `b`의 다른 한 호출이 시간이 겹친 적이 있는지.
    pub fn overlapped(&self, a: &str, b: &str) -> bool {
        let inner = self.inner();
        let now = Instant::now();
        let spans = &inner.spans;
        spans.iter().enumerate().any(|(i, x)| {
            x.op == a
                && spans.iter().enumerate().any(|(j, y)| {
                    i != j
                        && y.op == b
                        && x.start < y.end.unwrap_or(now)
                        && y.start < x.end.unwrap_or(now)
                })
        })
    }

    fn inner(&self) -> MutexGuard<'_, Inner> {
        // 시험 하나가 panic 해도 다른 시험의 기록은 그대로 써요.
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// 받은 요청을 적고 세기 시작해요. (시작한 때의 자리, 바로 실패시킬지, 기다릴 시간)
    fn begin(&self, op: &str, envelope: &Value) -> (usize, bool, Duration) {
        let mut guard = self.inner();
        let inner = &mut *guard;
        inner.seen.push(seen_of(envelope));
        inner.running_all += 1;
        inner.peak_all = inner.peak_all.max(inner.running_all);
        let running = inner.running.entry(op.to_string()).or_default();
        *running += 1;
        let running = *running;
        let peak = inner.peaks.entry(op.to_string()).or_default();
        *peak = (*peak).max(running);
        inner.spans.push(Span {
            op: op.to_string(),
            start: Instant::now(),
            end: None,
        });
        let span = inner.spans.len() - 1;
        let fail = inner.fail_next > 0;
        if fail {
            inner.fail_next -= 1;
        }
        let wait = if fail {
            Duration::ZERO
        } else {
            inner.delay_for(op, envelope)
        };
        (span, fail, wait)
    }

    fn end(&self, op: &str, span: usize) {
        let mut guard = self.inner();
        let inner = &mut *guard;
        inner.running_all = inner.running_all.saturating_sub(1);
        if let Some(running) = inner.running.get_mut(op) {
            *running = running.saturating_sub(1);
        }
        if let Some(span) = inner.spans.get_mut(span) {
            span.end = Some(Instant::now());
        }
    }

    fn answer(&self, op: &str, envelope: &Value) -> RawReply {
        let mut guard = self.inner();
        let inner = &mut *guard;
        let mode = inner.op_modes.get(op).unwrap_or(&inner.mode).clone();
        match mode {
            FakeMode::NoAnswer => return RawReply::NoAnswer,
            FakeMode::NonJson(state) => return RawReply::NonJson(state),
            FakeMode::Raw(reply) => return RawReply::Json(reply),
            FakeMode::Normal | FakeMode::NotActive | FakeMode::BadKey => {}
        }
        let now = self.clock.pc_now_ms().saturating_add(inner.skew_ms);
        let mut reply = inner.reply(op, envelope, &mode, &self.key, now);
        if let Value::Object(fields) = &mut reply {
            fields.insert("now".to_string(), Value::from(now));
        }
        RawReply::Json(reply)
    }
}

impl Door for FakeDoor {
    fn send(&self, _url: &str, envelope: &Value, timeout: Duration) -> RawReply {
        let op = envelope
            .get("op")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let (span, fail, wait) = self.begin(&op, envelope);
        let reply = if fail {
            RawReply::NoAnswer
        } else {
            if !wait.is_zero() {
                thread::sleep(wait.min(timeout));
            }
            if wait > timeout {
                RawReply::NoAnswer
            } else {
                self.answer(&op, envelope)
            }
        };
        self.end(&op, span);
        reply
    }
}

impl Inner {
    fn delay_for(&self, op: &str, envelope: &Value) -> Duration {
        let names = names_in(envelope);
        self.delays
            .iter()
            .filter(|d| {
                d.op.as_deref().is_none_or(|x| x == op)
                    && d.name.as_deref().is_none_or(|x| names.contains(&x))
            })
            .max_by_key(|d| (d.op.is_some(), d.name.is_some()))
            .map_or(Duration::ZERO, |d| d.wait)
    }

    /// 약속 3-1의 순서: 본문 → 키 → 봉투 칸의 모양 → 모르는 기능 → `not_active` → 기능마다의 일.
    fn reply(&mut self, op: &str, envelope: &Value, mode: &FakeMode, key: &str, now: i64) -> Value {
        let Some(body) = envelope.as_object() else {
            return bad_request();
        };
        let key_ok = body
            .get("key")
            .and_then(Value::as_str)
            .is_some_and(|k| ids::ct_eq(k.as_bytes(), key.as_bytes()));
        if !key_ok || *mode == FakeMode::BadKey {
            return fail("bad_key", "공유 키가 맞지 않아요");
        }
        let op_ok = body.get("op").is_some_and(Value::is_string);
        let req_ok = body
            .get("req")
            .and_then(Value::as_str)
            .is_some_and(ids::is_uuid_v4);
        let server_ok = body
            .get("server")
            .and_then(Value::as_str)
            .is_some_and(is_hex32);
        let epoch_ok = match body.get("epoch") {
            Some(Value::String(epoch)) => is_hex32(epoch),
            None | Some(Value::Null) => NO_EPOCH_OPS.contains(&op),
            Some(_) => false,
        };
        if !(op_ok && req_ok && server_ok && epoch_ok) {
            return bad_request();
        }
        if !KNOWN_OPS.contains(&op) {
            return fail("unknown_op", "모르는 기능이에요");
        }
        if *mode == FakeMode::NotActive && !FREE_OPS.contains(&op) {
            return fail("not_active", "이 서버는 지금 재고 서버가 아니에요");
        }
        match op {
            "hello" => {
                json!({"ok": true, "code_ver": "fake", "needs_redeploy": self.needs_redeploy})
            }
            "login" => self.login(body, now),
            "today" => self.today(body, now),
            "admin" => match self.admin_pin_ok(body, "pin", now) {
                Ok(()) => json!({"ok": true}),
                Err(refusal) => refusal,
            },
            "claim" => match self.admin_pin_ok(body, "admin_pin", now) {
                Ok(()) => {
                    if self.mode == FakeMode::NotActive {
                        self.mode = FakeMode::Normal;
                    }
                    json!({"ok": true, "claimed": true})
                }
                Err(refusal) => refusal,
            },
            "roster" => self.roster(),
            "alert" => self.alert(body),
            _ => fail("unknown_op", "모르는 기능이에요"),
        }
    }

    /// 약속 3-2의 순서: 명단(`no_such_name`·`sample_name`·`dup_name`) → `name_locked` → `no_pin` → `bad_pin`.
    /// 이름은 빈칸을 모두 빼고 맞춰요.
    fn login(&self, body: &Map<String, Value>, now: i64) -> Value {
        let name = body.get("name").and_then(Value::as_str);
        let pin = body.get("pin").and_then(Value::as_str);
        let (Some(name), Some(pin)) = (name, pin) else {
            return bad_request();
        };
        let wanted = compact(name);
        if wanted.is_empty() || pin.trim().is_empty() {
            return bad_request();
        }
        if wanted == SAMPLE_NAME {
            return fail("sample_name", "예시 직원으로는 로그인할 수 없어요");
        }
        let matches: Vec<&Person> = self
            .people
            .iter()
            .filter(|p| compact(&p.name) == wanted)
            .collect();
        let person = match matches.as_slice() {
            [] => return fail("no_such_name", "명단에 없는 이름이에요"),
            [one] => *one,
            _ => return fail("dup_name", "같은 이름이 둘 있어요. 사장님께 말해 주세요"),
        };
        if let Some(&retry_after_s) = self.locks.get(&wanted) {
            let mut reply = fail("name_locked", "여러 번 틀려서 한 시간 동안 막혔어요");
            reply["retry_after_s"] = Value::from(retry_after_s);
            return reply;
        }
        let stored = person.pin.as_deref().unwrap_or_default();
        if stored.is_empty() {
            return fail("no_pin", NO_PIN_MSG);
        }
        if !ids::ct_eq(pin.as_bytes(), stored.as_bytes()) {
            return fail("bad_pin", "비밀번호가 맞지 않아요");
        }
        let work = self.work_of(person, now);
        json!({
            "ok": true,
            "person": {
                "name": person.name, "home_store": person.home_store, "manager_of": [],
                "test": person.name == TEST_NAME, "gen": gen_of(person)
            },
            "today": {
                "working": work.working, "work_store": work.store, "guess": work.guess,
                "work_date": work.date
            }
        })
    }

    /// 약속 3-4. 이름은 명단의 이름과 정확히 같아야 해요.
    fn today(&self, body: &Map<String, Value>, now: i64) -> Value {
        let Some(list) = body.get("names").and_then(Value::as_array) else {
            return bad_request();
        };
        let Some(names) = list
            .iter()
            .map(Value::as_str)
            .collect::<Option<Vec<&str>>>()
        else {
            return bad_request();
        };
        if names.len() > NAMES_MAX {
            return bad_request();
        }
        let at = match body.get("at") {
            None | Some(Value::Null) => now,
            Some(at) => match at.as_i64() {
                Some(at)
                    if at <= now.saturating_add(AT_AHEAD_MS)
                        && at >= now.saturating_sub(AT_BEHIND_MS) =>
                {
                    at
                }
                _ => return bad_request(),
            },
        };
        let people: Vec<Value> = names.iter().map(|name| self.today_row(name, at)).collect();
        json!({"ok": true, "people": people})
    }

    fn today_row(&self, name: &str, at: i64) -> Value {
        let found = self
            .people
            .iter()
            .find(|p| p.name == name && p.name != SAMPLE_NAME);
        let dup = found.is_some() && self.same_name_count(name) >= 2;
        match found {
            Some(person) if !dup => {
                let work = self.work_of(person, at);
                json!({
                    "name": name, "found": true, "dup": false, "gen": gen_of(person),
                    "home_store": person.home_store, "test": name == TEST_NAME,
                    "working": work.working, "work_store": work.store, "guess": work.guess,
                    "work_date": work.date
                })
            }
            _ => json!({
                "name": name, "found": false, "dup": dup, "gen": null, "home_store": null,
                "test": false, "working": false, "work_store": null, "guess": false, "work_date": null
            }),
        }
    }

    /// 새벽 5시 규칙(약속 3-4): 그날 출근을 찍었으면 그날(퇴근을 찍어도), 아니고 5시 전이면 어제 출근하고
    /// 퇴근을 안 찍은 줄. `work_store`는 찍은매장 → 소속이고, 찍은매장이 비었으면 `guess`예요.
    fn work_of(&self, person: &Person, t: i64) -> Work {
        let day = clock::kst_date(t);
        let shift = match self.work_row(&person.name, &day) {
            Some(row) if row.clocked_in => Some((row, day)),
            _ if clock::kst_hour(t) < NIGHT_END_HOUR => {
                clock::kst_prev_date(&day).and_then(|prev| {
                    self.work_row(&person.name, &prev)
                        .filter(|row| row.clocked_in && !row.clocked_out)
                        .map(|row| (row, prev))
                })
            }
            _ => None,
        };
        let Some((row, date)) = shift else {
            return Work {
                working: false,
                store: None,
                guess: false,
                date: None,
            };
        };
        let stamped = row
            .store
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        Work {
            working: true,
            store: stamped
                .map(str::to_string)
                .or_else(|| person.home_store.clone()),
            guess: stamped.is_none(),
            date: Some(date),
        }
    }

    fn work_row(&self, name: &str, date: &str) -> Option<&WorkRow> {
        self.work.get(&(name.to_string(), date.to_string()))
    }

    /// 빈칸을 뺀 이름이 같은 재직 직원 수(`dup`·`dup_name`의 판단, 약속 3-3).
    fn same_name_count(&self, name: &str) -> usize {
        let wanted = compact(name);
        self.people
            .iter()
            .filter(|p| compact(&p.name) == wanted)
            .count()
    }

    /// `admin {pin}`·`claim {admin_pin}`(약속 3-2·3-5): ① 막힌 동안에는 비밀번호를 보지 않고 `admin_locked`(세지
    /// 않아요) ② 앞뒤 빈칸을 뺀 값이 비었거나 글이 아니면 `bad_request` ③ 틀리면 세요(창이 1시간을 넘겼으면 새 창).
    /// 11번째에서 1시간 막고 `admin_locked` 알림을 보내지만 그 답은 아직 `bad_admin_pin` ④ 맞지만 쉬우면
    /// `weak_admin_pin`(세지 않아요) ⑤ 맞으면 `Ok`.
    fn admin_pin_ok(
        &mut self,
        body: &Map<String, Value>,
        field: &str,
        now: i64,
    ) -> Result<(), Value> {
        if let Some(until) = self.admin_locked_until.filter(|&until| until > now) {
            let left_s = ((until - now + 999) / 1000).max(1);
            let mut reply = fail("admin_locked", "여러 번 틀려서 한 시간 동안 막혔어요");
            reply["retry_after_s"] = Value::from(left_s);
            return Err(reply);
        }
        let Some(pin) = body
            .get(field)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|p| !p.is_empty())
        else {
            return Err(bad_request());
        };
        if !ids::ct_eq(pin.as_bytes(), self.admin_pin.as_bytes()) {
            if self.admin_fails == 0 || now - self.admin_window_at > ADMIN_LOCK_MS {
                self.admin_window_at = now;
                self.admin_fails = 1;
            } else {
                self.admin_fails += 1;
            }
            if self.admin_fails == ADMIN_FAIL_LIMIT + 1 {
                self.admin_locked_until = Some(now + ADMIN_LOCK_MS);
                self.door_alerts.push("admin_locked".to_string());
            }
            return Err(fail("bad_admin_pin", "관리자 비밀번호가 맞지 않아요"));
        }
        if weak_admin_pin(pin) {
            return Err(fail(
                "weak_admin_pin",
                "관리자 비밀번호가 너무 쉬워요. 출퇴근 앱에서 바꿔 주세요",
            ));
        }
        Ok(())
    }

    /// 재직 직원(`예시직원` 빼고). 같은 이름이 둘이면 한 줄에 `dup:true`·`gen:null`이에요.
    fn roster(&self) -> Value {
        let mut staff = Vec::new();
        let mut listed: Vec<&str> = Vec::new();
        for person in &self.people {
            if person.name == SAMPLE_NAME || listed.contains(&person.name.as_str()) {
                continue;
            }
            listed.push(&person.name);
            let dup = self.same_name_count(&person.name) >= 2;
            let gen = if dup {
                Value::Null
            } else {
                Value::from(gen_of(person))
            };
            staff.push(json!({
                "name": person.name, "home_store": person.home_store,
                "test": person.name == TEST_NAME, "gen": gen, "dup": dup
            }));
        }
        let stores: BTreeSet<&str> = self
            .people
            .iter()
            .filter_map(|p| p.home_store.as_deref())
            .chain(self.work.values().filter_map(|w| w.store.as_deref()))
            .collect();
        json!({"ok": true, "staff": staff, "stores": stores.into_iter().collect::<Vec<_>>()})
    }

    /// 약속 1-12: 다섯 코드만 받고, 코드마다 꼭 있어야 하는 칸이 있어요. `name`은 명단의 이름 그대로
    /// (`관리자`는 `new_browser`에서만), `n`은 0~99999의 정수예요. 틀리면 `bad_request`이고 적지 않아요.
    fn alert(&mut self, body: &Map<String, Value>) -> Value {
        let Some(code) = body.get("code").and_then(Value::as_str) else {
            return bad_request();
        };
        let (needs_name, needs_n) = match code {
            "login_fail_name" => (true, true),
            "login_fail_all" | "admin_fail" | "disk_low" => (false, true),
            "new_browser" => (true, false),
            _ => return fail("bad_alert_code", "모르는 알림이에요"),
        };
        let name = match body.get("name") {
            None | Some(Value::Null) => None,
            Some(Value::String(name)) => Some(name.as_str()),
            Some(_) => return bad_request(),
        };
        let n = match body.get("n") {
            None | Some(Value::Null) => None,
            Some(n) => match n.as_i64() {
                Some(n) if (0..=ALERT_N_MAX).contains(&n) => Some(n),
                _ => return bad_request(),
            },
        };
        if (needs_name && name.is_none()) || (needs_n && n.is_none()) {
            return bad_request();
        }
        if let Some(name) = name {
            let on_roster = name != SAMPLE_NAME && self.people.iter().any(|p| p.name == name);
            if !on_roster && !(name == ADMIN_NAME && code == "new_browser") {
                return bad_request();
            }
        }
        self.alerts
            .push((code.to_string(), name.map(str::to_string), n));
        json!({"ok": true, "sent": self.alert_sent})
    }
}

/// 한 사람의 근무(약속 3-4의 `working`·`work_store`·`guess`·`work_date`).
struct Work {
    working: bool,
    store: Option<String>,
    guess: bool,
    date: Option<String>,
}

/// 출퇴근 `weakAdminPin_`과 같은 쉬운 비밀번호: 앞뒤 빈칸을 뺀 길이가 6 미만, 한 글자만 되풀이, 또는 목록의 값.
fn weak_admin_pin(pin: &str) -> bool {
    let pin = pin.trim();
    let mut chars = pin.chars();
    let first = chars.next();
    pin.chars().count() < 6 || chars.all(|c| Some(c) == first) || WEAK_ADMIN_PINS.contains(&pin)
}

fn fail(code: &str, msg: &str) -> Value {
    json!({"ok": false, "code": code, "msg": msg})
}

fn bad_request() -> Value {
    fail("bad_request", "보낸 내용이 맞지 않아요")
}

/// 소문자 16진수 32자인지(서버 번호·DB 판 번호).
fn is_hex32(s: &str) -> bool {
    ids::unhex(s).is_some_and(|bytes| bytes.len() == 16)
}

/// 빈칸을 모두 뺀 이름.
fn compact(name: &str) -> String {
    name.chars().filter(|c| !c.is_whitespace()).collect()
}

/// 가짜 세대 값: `sha256_hex("fake-gen\n" + 이름 + "\n" + 비밀번호)`의 앞 32자(비밀번호가 없으면 빈 글).
fn gen_of(person: &Person) -> String {
    let pin = person.pin.as_deref().unwrap_or_default();
    let mut gen = ids::sha256_hex(format!("fake-gen\n{}\n{pin}", person.name).as_bytes());
    gen.truncate(32);
    gen
}

/// 봉투의 `name`과 `names`에 든 이름들(지연을 고를 때 써요).
fn names_in(envelope: &Value) -> Vec<&str> {
    let mut names: Vec<&str> = envelope
        .get("name")
        .and_then(Value::as_str)
        .into_iter()
        .collect();
    if let Some(list) = envelope.get("names").and_then(Value::as_array) {
        names.extend(list.iter().filter_map(Value::as_str));
    }
    names
}

/// 받은 봉투를 기록 한 줄로: 비밀 칸은 가려요.
fn seen_of(envelope: &Value) -> Seen {
    let text = |key: &str| {
        envelope
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let mut fields = envelope.as_object().cloned().unwrap_or_default();
    for key in ["op", "req", "server", "epoch"] {
        fields.remove(key);
    }
    for key in SECRET_FIELDS {
        if let Some(value) = fields.get_mut(key) {
            *value = Value::from(HIDDEN);
        }
    }
    Seen {
        op: text("op"),
        req: text("req"),
        server: text("server"),
        epoch: envelope
            .get("epoch")
            .and_then(Value::as_str)
            .map(str::to_string),
        fields: Value::Object(fields),
    }
}
