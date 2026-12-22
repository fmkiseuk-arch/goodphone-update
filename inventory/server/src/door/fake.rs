//! 가짜 출퇴근 입구(시험용). 시험이 명단·출퇴근 기록·답의 모양·지연을 정하고, 받은 요청은 비밀을
//! 가린 채 적어 둬요. 진짜 입구(계획 2)의 순서와 규칙을 따라요(약속 3-1~3-4, 1-12).
//! 공유 키를 들고 있어서 `Debug`를 만들지 않아요.

use super::{Door, DoorState, RawReply, NO_EPOCH_OPS};
use crate::clock::{self, Clock};
use crate::ids;
use crate::limits::{gateway_blank, gateway_space, NAME_MAX};
use crate::slip::row::{COLS, MUST};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// 기록에서 비밀 대신 넣는 글.
const HIDDEN: &str = "<hidden>";
/// 기록에서 가리는 칸(비밀, 그리고 커서 기록에 두지 않는 조각 `data`).
const SECRET_FIELDS: [&str; 5] = ["key", "pin", "admin_pin", "data", "k"];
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
/// 가짜 입구가 아는 기능(1A의 일곱 + 계획 3a의 운영 여덟). 나머지는 `set_op_mode(op, Raw(…))`로 시험이 답을 정해요.
const KNOWN_OPS: [&str; 20] = [
    "hello",
    "login",
    "today",
    "admin",
    "claim",
    "roster",
    "alert",
    "backup_part",
    "backup_done",
    "backup_list",
    "backup_get",
    "status",
    "update_info",
    "update_part",
    "probe",
    "ledger_set",
    "ledger_add",
    "ledger_lists",
    "vault_put",
    "vault_get",
];
/// 재고 서버가 아니어도 `not_active`로 답하지 않는 기능(약속 3-1의 5).
const FREE_OPS: [&str; 5] = ["admin", "claim", "backup_list", "backup_get", "vault_get"];
/// 백업 조각 하나의 바이트 상한(4MB, 약속 4-7).
const PART_MAX: usize = 4_194_304;
/// 백업 조각 번호의 상한.
const SEQ_MAX: u64 = 99_999;
/// 하루(입구 시계의 한국 날짜)에 받는 백업 바이트 상한(300MB).
const DAY_BYTES: u64 = 314_572_800;
/// `backup_done`의 `manifest` JSON 글자 상한(256KB).
const MANIFEST_MAX: usize = 262_144;
/// `status`의 상태 JSON 글자 상한.
const STATUS_MAX: usize = 16_384;
/// 상태 표의 줄 상한(`restarts`·`errors`).
const STATUS_ROWS_MAX: usize = 20;
/// 상태 글 칸의 길이 상한.
const STATUS_TEXT_MAX: usize = 40;
/// 업데이트 조각 하나(2MB).
const UPDATE_PART: usize = 2_097_152;
/// 처음 드라이브 쓴 양·남은 양(MB).
const DRIVE_START: (Option<i64>, Option<i64>) = (Some(1000), Some(14000));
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
    /// 일은 규칙대로 다 하는데 답만 못 받아요(구글이 일을 마친 뒤 끊기거나 늦어요. 점검 OPSSAFE-1).
    LostAnswer,
    /// JSON이 아닌 답(그 연결 상태로 나눠 본 것).
    NonJson(DoorState),
    /// 이 JSON을 그대로 답해요(`now`도 더하지 않아요).
    Raw(Value),
}

/// 가짜 입구가 받은 요청 하나. `fields`는 봉투에서 `op`·`req`·`server`·`epoch`을 뺀 나머지이고,
/// `key`·`pin`·`admin_pin`과 조각 `data`는 `"<hidden>"`으로 바꿔 적어요.
#[derive(Clone, Debug)]
pub struct Seen {
    pub op: String,
    pub req: String,
    pub server: String,
    pub epoch: Option<String>,
    pub fields: Value,
}

/// 가짜 드라이브의 백업 폴더 하나(약속 4-7). `manifest`가 있어야 다 모인 백업이에요.
#[derive(Clone, Debug)]
pub struct DriveFolder {
    pub backup_id: String,
    pub parts: BTreeMap<u32, Vec<u8>>,
    pub manifest: Option<Value>,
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
    /// 가짜 드라이브 [재고 백업]: 백업 이름 → 폴더.
    drive: BTreeMap<String, DriveFolder>,
    /// 마지막 `상태.json`(입구가 더한 칸 포함).
    status: Option<Value>,
    /// 판 → (판 정보, `exe.gz` 바이트).
    updates: BTreeMap<String, (Value, Vec<u8>)>,
    /// `probe`의 답 (`reachable`, `http`, `epoch`).
    probe: (bool, u16, Option<String>),
    /// 드라이브 (쓴 양, 남은 양) MB.
    drive_space: (Option<i64>, Option<i64>),
    /// `hello`가 받아 둔 공개 주소.
    public_url: Option<String>,
    /// 마지막으로 판 번호를 보낸 `hello`의 그 값(`backup_list`의 `current_epoch`).
    last_epoch: Option<String>,
    /// (한국 날짜, 그날 받은 백업 조각 바이트).
    bytes_day: (String, u64),
    /// 가짜 판매 장부와 맡긴 열쇠(판매 ② 약속 4장).
    ledger: FakeLedger,
}

/// 가짜 판매 장부: '굳폰' 탭의 1번 줄 머리글과 넣은 줄, 연결 여부, 목록 칸, 맡긴 열쇠.
#[derive(Default)]
struct FakeLedger {
    /// 장부를 열 수 있으면 그 1번 줄. `None`이면 `ledger_access`.
    heads: Option<Vec<String>>,
    /// 식이 있는 칸(머리글 글).
    formula: BTreeSet<String>,
    /// 입구에 `inv:ledger`가 있어요.
    connected: bool,
    /// 2번 줄부터의 줄: 머리글 글 → 값.
    rows: Vec<BTreeMap<String, Value>>,
    /// 다음 몇 번의 `ledger_add`를 이 코드로 거절해요.
    fail: Option<(String, usize)>,
    /// `ledger_lists`의 `lists`.
    lists: Value,
    /// `inv:vault`.
    vault: Option<String>,
    /// `inv:vault_old`: 바꿔 맡길 때 밀려난 열쇠들(새것 먼저, 10벌까지).
    vault_old: Vec<String>,
    /// 같은 `req`의 처음 답(약속 4-2 ①).
    done: HashMap<String, Value>,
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
                drive: BTreeMap::new(),
                status: None,
                updates: BTreeMap::new(),
                probe: (false, 0, None),
                drive_space: DRIVE_START,
                public_url: None,
                last_epoch: None,
                bytes_day: (String::new(), 0),
                ledger: FakeLedger {
                    lists: json!({"plans": {"heads": [], "cols": []}, "devices": [], "agencies": []}),
                    ..FakeLedger::default()
                },
            }),
        })
    }

    /// 장부를 연결해요: 1번 줄 머리글과 식이 있는 칸(머리글 글). 넣은 줄은 그대로예요.
    pub fn set_ledger(&self, heads: &[&str], formula_cols: &[&str]) {
        let mut inner = self.inner();
        inner.ledger.heads = Some(heads.iter().map(|h| h.to_string()).collect());
        inner.ledger.formula = formula_cols.iter().map(|h| h.to_string()).collect();
        inner.ledger.connected = true;
    }

    /// 넣은 줄(2번 줄부터): 머리글 글 → 값. 2번째 칸 머리글에 `rid`가 있어요.
    pub fn ledger_rows(&self) -> Vec<BTreeMap<String, Value>> {
        self.inner().ledger.rows.clone()
    }

    /// 입구의 장부 연결(`inv:ledger`)을 없애요.
    pub fn ledger_unset(&self) {
        self.inner().ledger.connected = false;
    }

    /// 다음 `n`번의 `ledger_add`를 `code`로 거절해요.
    pub fn ledger_fail(&self, code: &str, n: usize) {
        self.inner().ledger.fail = (n > 0).then(|| (code.to_string(), n));
    }

    /// 맡긴 열쇠(`inv:vault`)를 바로 바꿔요(옛 설치가 남긴 열쇠를 흉내 내는 시험용).
    pub fn set_vault(&self, k: Option<String>) {
        self.inner().ledger.vault = k;
    }

    /// `ledger_lists`가 돌려줄 `lists`.
    pub fn set_ledger_lists(&self, v: Value) {
        self.inner().ledger.lists = v;
    }

    /// 맡긴 열쇠(`inv:vault`).
    pub fn vault(&self) -> Option<String> {
        self.inner().ledger.vault.clone()
    }

    /// 입구의 옛 열쇠 목록(새것 먼저).
    pub fn vault_old(&self) -> Vec<String> {
        self.inner().ledger.vault_old.clone()
    }

    /// 가짜 드라이브의 백업 폴더들(이름 차례). 다 모이지 않은 것도 있어요.
    pub fn drive_backups(&self) -> Vec<DriveFolder> {
        self.inner().drive.values().cloned().collect()
    }

    /// 마지막으로 받은 `상태.json`(입구가 더한 `server`·`epoch`·`received_at`·`code_ver`·`drive` 포함).
    pub fn drive_status(&self) -> Option<Value> {
        self.inner().status.clone()
    }

    /// [재고 서버 업데이트]에 판 정보와 `exe.gz`를 넣어요(같은 판이면 바꿔요).
    pub fn put_update(&self, version: &str, exe_gz: &[u8], manifest: Value) {
        self.inner()
            .updates
            .insert(version.to_string(), (manifest, exe_gz.to_vec()));
    }

    /// `probe`의 답(처음은 `false`·0·`null`).
    pub fn set_probe(&self, reachable: bool, http: u16, epoch: Option<&str>) {
        self.inner().probe = (reachable, http, epoch.map(str::to_string));
    }

    /// 드라이브 쓴 양·남은 양(MB). `None`은 못 읽은 것(`null`)이에요. 처음은 1000·14000이에요.
    pub fn set_drive_space(&self, used_mb: Option<i64>, free_mb: Option<i64>) {
        self.inner().drive_space = (used_mb, free_mb);
    }

    /// `hello`가 받아 둔 공개 주소.
    pub fn public_url(&self) -> Option<String> {
        self.inner().public_url.clone()
    }

    /// 오늘(입구 시계의 한국 날짜) 받은 백업 조각 바이트.
    pub fn day_bytes(&self) -> u64 {
        let today = clock::kst_date(self.now());
        let inner = self.inner();
        if inner.bytes_day.0 == today {
            inner.bytes_day.1
        } else {
            0
        }
    }

    /// 오늘 받은 양을 미리 채워요(하루 상한 시험).
    pub fn set_day_bytes(&self, n: u64) {
        let today = clock::kst_date(self.now());
        self.inner().bytes_day = (today, n);
    }

    /// 입구 시계(PC 시각 + `set_skew_ms`).
    fn now(&self) -> i64 {
        let skew = self.inner().skew_ms;
        self.clock.pc_now_ms().saturating_add(skew)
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
            FakeMode::Normal | FakeMode::NotActive | FakeMode::BadKey | FakeMode::LostAnswer => {}
        }
        let now = self.clock.pc_now_ms().saturating_add(inner.skew_ms);
        let mut reply = inner.reply(op, envelope, &mode, &self.key, now);
        if mode == FakeMode::LostAnswer {
            return RawReply::NoAnswer;
        }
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
                if let Some(url) = body.get("public_url").and_then(Value::as_str) {
                    self.public_url = Some(url.to_string());
                }
                if let Some(epoch) = body.get("epoch").and_then(Value::as_str) {
                    self.last_epoch = Some(epoch.to_string());
                }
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
            "backup_part" => self.backup_part(body, now),
            "backup_done" => self.backup_done(body, now),
            "backup_list" => match self.admin_pin_ok(body, "admin_pin", now) {
                Ok(()) => self.backup_list(),
                Err(refusal) => refusal,
            },
            "backup_get" => match self.admin_pin_ok(body, "admin_pin", now) {
                Ok(()) => self.backup_get(body),
                Err(refusal) => refusal,
            },
            "status" => self.status(body, now),
            "update_info" => self.update_info(),
            "update_part" => self.update_part(body),
            "probe" => self.probe(),
            "ledger_set" => self.ledger_set(body, now),
            "ledger_add" => self.ledger_add(body),
            "ledger_lists" => self.ledger_lists(now),
            "vault_put" => self.vault_put(body, now),
            "vault_get" => match self.admin_pin_ok(body, "admin_pin", now) {
                Ok(()) => match &self.ledger.vault {
                    Some(k) if self.ledger.vault_old.is_empty() => json!({"ok": true, "k": k}),
                    Some(k) => json!({"ok": true, "k": k, "old": self.ledger.vault_old}),
                    None => fail("no_vault", ledger_msg("no_vault")),
                },
                Err(refusal) => refusal,
            },
            _ => fail("unknown_op", "모르는 기능이에요"),
        }
    }

    /// `ledger_set`(약속 4-1): 관리자 비밀번호 → 번호·탭 모양 → 장부 열기 → 꼭 칸 → 연결.
    fn ledger_set(&mut self, body: &Map<String, Value>, now: i64) -> Value {
        if let Err(refusal) = self.admin_pin_ok(body, "admin_pin", now) {
            return refusal;
        }
        let book_ok = body.get("book").and_then(Value::as_str).is_some_and(|b| {
            (25..=80).contains(&b.len())
                && b.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
        });
        let tab_ok = body
            .get("tab")
            .and_then(Value::as_str)
            .is_some_and(|t| (1..=50).contains(&t.chars().count()));
        if !(book_ok && tab_ok) {
            return bad_request();
        }
        let Some(heads) = self.ledger.heads.clone() else {
            return fail("ledger_access", ledger_msg("ledger_access"));
        };
        let lacking: Vec<&str> = MUST
            .iter()
            .copied()
            .filter(|m| find_head(&heads, m).is_none())
            .collect();
        if !lacking.is_empty() {
            let mut reply = fail("ledger_shape", ledger_msg("ledger_shape"));
            reply["missing"] = json!(lacking);
            return reply;
        }
        self.ledger.connected = true;
        let missing: Vec<&str> = COLS
            .iter()
            .copied()
            .filter(|c| !MUST.contains(c) && find_head(&heads, c).is_none())
            .collect();
        json!({"ok": true, "title": "가짜 판매 장부", "cols": heads.len(), "missing": missing})
    }

    /// `ledger_add`(약속 4-2를 줄여서): 같은 `req`면 처음 답, 같은 `rid`면 `already`, 머리글에 없는 이름은
    /// `missing`, 식 칸은 건너뛰고, `=`·`+`·`-`·`@`로 시작하는 글에는 `'`를 붙여요.
    fn ledger_add(&mut self, body: &Map<String, Value>) -> Value {
        let rid = body
            .get("rid")
            .and_then(Value::as_str)
            .filter(|r| r.len() == 8 && r.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')));
        let row = body.get("row").and_then(Value::as_object).filter(|r| {
            r.len() <= 60
                && r.values().all(|v| match v {
                    Value::String(_) => true,
                    Value::Number(n) => n.is_i64(),
                    Value::Object(o) => {
                        o.len() == 1 && o.get("date").and_then(Value::as_str).is_some()
                    }
                    _ => false,
                })
        });
        let (Some(rid), Some(row)) = (rid, row) else {
            return bad_request();
        };
        let req = body
            .get("req")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if let Some(first) = self.ledger.done.get(&req) {
            return first.clone();
        }
        if !self.ledger.connected {
            return fail("ledger_unset", ledger_msg("ledger_unset"));
        }
        if let Some((code, n)) = self.ledger.fail.take() {
            if n > 1 {
                self.ledger.fail = Some((code.clone(), n - 1));
            }
            return fail(&code, ledger_msg(&code));
        }
        let Some(heads) = self.ledger.heads.clone() else {
            return fail("ledger_access", ledger_msg("ledger_access"));
        };
        let lacking: Vec<&str> = MUST
            .iter()
            .copied()
            .filter(|m| find_head(&heads, m).is_none())
            .collect();
        if !lacking.is_empty() || heads.len() < 2 {
            let mut reply = fail("ledger_shape", ledger_msg("ledger_shape"));
            reply["missing"] = json!(lacking);
            return reply;
        }
        let b = heads[1].clone();
        if let Some(at) = self
            .ledger
            .rows
            .iter()
            .position(|r| r.get(&b).and_then(Value::as_str) == Some(rid))
        {
            return json!({"ok": true, "row": at + 2, "missing": [], "already": true});
        }
        let mut line = BTreeMap::new();
        let mut missing = Vec::new();
        for (name, v) in row {
            let Some(head) = find_head(&heads, name) else {
                missing.push(name.clone());
                continue;
            };
            if self.ledger.formula.contains(head) {
                continue;
            }
            let v = match v.as_str() {
                Some(t) if t.starts_with(['=', '+', '-', '@']) => Value::from(format!("'{t}")),
                _ => v.clone(),
            };
            line.insert(head.clone(), v);
        }
        line.insert(b, Value::from(rid));
        self.ledger.rows.push(line);
        let reply = json!({
            "ok": true,
            "row": self.ledger.rows.len() + 1,
            "missing": missing,
            "already": false,
        });
        self.ledger.done.insert(req, reply.clone());
        reply
    }

    /// `ledger_lists`(약속 4-3): 연결된 장부의 목록 칸.
    fn ledger_lists(&self, now: i64) -> Value {
        if !self.ledger.connected {
            return fail("ledger_unset", ledger_msg("ledger_unset"));
        }
        json!({"ok": true, "lists": self.ledger.lists, "at": now})
    }

    /// `vault_put`(약속 4-4): base64 44자(32바이트). 없으면 두고, 같으면 그대로, 다르면 `vault_exists`.
    /// 다를 때 `admin_pin`이 오면 관리자 비밀번호를 보고 바꿔 맡겨요(`replaced: true`).
    fn vault_put(&mut self, body: &Map<String, Value>, now: i64) -> Value {
        let Some(k) = body
            .get("k")
            .and_then(Value::as_str)
            .filter(|k| k.len() == 44 && BASE64.decode(k).is_ok_and(|bytes| bytes.len() == 32))
        else {
            return bad_request();
        };
        match self.ledger.vault.clone() {
            Some(had) if had != k => {
                if !body.contains_key("admin_pin") {
                    return fail("vault_exists", ledger_msg("vault_exists"));
                }
                if let Err(refusal) = self.admin_pin_ok(body, "admin_pin", now) {
                    return refusal;
                }
                // 입구 스크립트처럼 밀려난 열쇠를 옛 목록 맨 앞에 쌓아요(새로 맡기는 것은 빼요, 10벌까지).
                self.ledger.vault_old.retain(|x| x != &had && x != k);
                self.ledger.vault_old.insert(0, had);
                self.ledger.vault_old.truncate(10);
                self.ledger.vault = Some(k.to_string());
                json!({"ok": true, "stored": true, "replaced": true})
            }
            _ => {
                self.ledger.vault = Some(k.to_string());
                json!({"ok": true, "stored": true})
            }
        }
    }

    /// `invOpBackupPart_`의 순서: 이름(`bad_backup_id`) → 칸 모양(`bad_request`) → 바이트 1~4MB(`bad_request`)
    /// → 해시(`bad_hash`) → 하루 300MB(`quota_day`) → 다 모인 폴더면 `manifest`부터 지우기 → 저장(같은 `seq`는
    /// 덮어써요) → 하루 양.
    fn backup_part(&mut self, body: &Map<String, Value>, now: i64) -> Value {
        let Some((id, _)) = self.backup_now(body, now) else {
            return bad_backup_id();
        };
        let seq = body.get("seq").and_then(Value::as_u64);
        let sha = body.get("sha256").and_then(Value::as_str);
        let data = body.get("data").and_then(Value::as_str);
        let (Some(seq), Some(sha), Some(data)) = (seq, sha, data) else {
            return bad_request();
        };
        if !(1..=SEQ_MAX).contains(&seq) || !ids::is_sha256_hex(sha) || data.len() % 4 != 0 {
            return bad_request();
        }
        let Ok(bytes) = BASE64.decode(data) else {
            return bad_request();
        };
        let size = bytes.len();
        if !(1..=PART_MAX).contains(&size) {
            return bad_request();
        }
        if ids::sha256_hex(&bytes) != sha {
            return fail("bad_hash", "조각의 해시가 맞지 않아요");
        }
        let today = clock::kst_date(now);
        let used = if self.bytes_day.0 == today {
            self.bytes_day.1
        } else {
            0
        };
        if used + size as u64 > DAY_BYTES {
            return fail("quota_day", "오늘 받을 수 있는 백업 양을 넘었어요");
        }
        let folder = self.drive.entry(id.clone()).or_insert_with(|| DriveFolder {
            backup_id: id,
            parts: BTreeMap::new(),
            manifest: None,
        });
        folder.manifest = None;
        // `seq`는 1~99,999라 u32에 들어가요.
        folder.parts.insert(seq as u32, bytes);
        self.bytes_day = (today, used + size as u64);
        json!({"ok": true, "seq": seq, "size": size})
    }

    /// 봉투의 `backup_id`가 지금 쓸 수 있는 이름이면 (이름, 뜻)(`invBackupNow_`): full·delta는 이름의 판 번호가
    /// 봉투의 `epoch`과 같고, full·photos는 날짜가 입구 시계로 오늘이나 어제예요.
    fn backup_now(&self, body: &Map<String, Value>, now: i64) -> Option<(String, BackupName)> {
        let id = body.get("backup_id").and_then(Value::as_str)?;
        let name = backup_name(id)?;
        let epoch = body.get("epoch").and_then(Value::as_str);
        if name.kind != "photos" && name.epoch.as_deref() != epoch {
            return None;
        }
        if let Some(date) = &name.date {
            let today = clock::kst_date(now);
            let yesterday = clock::kst_prev_date(&today);
            if *date != today && Some(date) != yesterday.as_ref() {
                return None;
            }
        }
        Some((id.to_string(), name))
    }

    /// `invOpBackupDone_`의 순서: 이름과 `manifest`의 종류·이름·판 번호(`bad_backup_id`) → 열세 칸의 모양
    /// (`bad_request`) → 조각이 다 있는지(`parts_missing` + `missing`) → 크기·해시(`bad_hash`) → `manifest`를
    /// 남기고 목록에 없는 조각을 지워요.
    fn backup_done(&mut self, body: &Map<String, Value>, now: i64) -> Value {
        let epoch = body
            .get("epoch")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let server = body
            .get("server")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let m = body.get("manifest");
        let Some((id, name)) = self.backup_now(body, now) else {
            return bad_backup_id();
        };
        if let Some(m) = m.and_then(Value::as_object) {
            let same = m.get("kind").and_then(Value::as_str) == Some(name.kind)
                && m.get("backup_id").and_then(Value::as_str) == Some(id.as_str())
                && m.get("epoch").and_then(Value::as_str) == Some(epoch);
            if !same {
                return bad_backup_id();
            }
        }
        let Some(m) = m.filter(|m| manifest_ok(m, name.kind, server)) else {
            return bad_request();
        };
        let parts: Vec<(u32, usize, String)> = m["parts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| {
                Some((
                    u32::try_from(p.get("seq")?.as_u64()?).ok()?,
                    usize::try_from(p.get("size")?.as_u64()?).ok()?,
                    p.get("sha256")?.as_str()?.to_string(),
                ))
            })
            .collect();
        let empty = BTreeMap::new();
        let stored = self.drive.get(&id).map_or(&empty, |f| &f.parts);
        let missing: Vec<u32> = parts
            .iter()
            .filter(|(seq, _, _)| !stored.contains_key(seq))
            .map(|(seq, _, _)| *seq)
            .collect();
        if !missing.is_empty() {
            let mut reply = fail("parts_missing", "아직 받지 못한 조각이 있어요");
            reply["missing"] = json!(missing);
            return reply;
        }
        let bad = parts.iter().any(|(seq, size, sha)| {
            stored
                .get(seq)
                .is_none_or(|b| b.len() != *size || ids::sha256_hex(b) != *sha)
        });
        if bad {
            return fail("bad_hash", "조각의 크기나 해시가 맞지 않아요");
        }
        let Some(folder) = self.drive.get_mut(&id) else {
            return bad_request();
        };
        folder
            .parts
            .retain(|seq, _| parts.iter().any(|(s, _, _)| s == seq));
        folder.manifest = Some(m.clone());
        json!({"ok": true, "parts": parts.len(), "total_size": m["total_size"]})
    }

    /// `invOpBackupList_`: 다 모인 폴더만. 판 번호마다 full은 새 이름부터, delta는 두 자리 가운데 `created_at`이
    /// 큰 것 하나(없으면 `null`). 판 번호는 가장 새 `created_at`부터, photos는 새 이름부터.
    fn backup_list(&self) -> Value {
        struct Group {
            epoch: String,
            fulls: Vec<Value>,
            delta: Option<Value>,
            top: i64,
        }
        let mut groups: Vec<Group> = Vec::new();
        let mut photos: Vec<Value> = Vec::new();
        for (id, folder) in &self.drive {
            let (Some(m), Some(name)) = (&folder.manifest, backup_name(id)) else {
                continue;
            };
            let row = json!({
                "backup_id": id, "created_at": m["created_at"], "total_size": m["total_size"],
                "parts": m["parts"].as_array().map_or(0, Vec::len), "chg_max": m["chg_max"],
                "base_backup_id": m["base_backup_id"]
            });
            let created_at = m["created_at"].as_i64().unwrap_or(0);
            let Some(epoch) = name.epoch else {
                photos.push(row);
                continue;
            };
            let at = match groups.iter().position(|g| g.epoch == epoch) {
                Some(at) => at,
                None => {
                    groups.push(Group {
                        epoch,
                        fulls: Vec::new(),
                        delta: None,
                        top: 0,
                    });
                    groups.len() - 1
                }
            };
            let group = &mut groups[at];
            if name.kind == "full" {
                group.fulls.push(row);
            } else if group
                .delta
                .as_ref()
                .is_none_or(|d| created_at > d["created_at"].as_i64().unwrap_or(0))
            {
                group.delta = Some(row);
            }
            group.top = group.top.max(created_at);
        }
        // 드라이브 목록은 이름 차례라 거꾸로 하면 새 이름부터예요.
        photos.reverse();
        groups.sort_by(|a, b| b.top.cmp(&a.top));
        let epochs: Vec<Value> = groups
            .into_iter()
            .map(|g| {
                let mut fulls = g.fulls;
                fulls.reverse();
                json!({"epoch": g.epoch, "fulls": fulls, "delta": g.delta})
            })
            .collect();
        json!({"ok": true, "current_epoch": self.last_epoch, "epochs": epochs, "photos": photos})
    }

    /// `invOpBackupGet_`: 이름의 꼴만 봐요(날짜·판 번호는 안 봐요). `seq`가 없으면 `{manifest}`(다 모인 것만),
    /// 있으면 그 조각 `{seq, size, sha256, data}`.
    fn backup_get(&self, body: &Map<String, Value>) -> Value {
        let Some(id) = body
            .get("backup_id")
            .and_then(Value::as_str)
            .filter(|id| backup_name(id).is_some())
        else {
            return bad_backup_id();
        };
        let Some(folder) = self.drive.get(id) else {
            return no_backup();
        };
        let seq = match body.get("seq") {
            None | Some(Value::Null) => {
                return match &folder.manifest {
                    Some(m) => json!({"ok": true, "manifest": m}),
                    None => no_backup(),
                };
            }
            Some(seq) => match seq.as_u64().filter(|s| (1..=SEQ_MAX).contains(s)) {
                Some(seq) => seq,
                None => return bad_request(),
            },
        };
        // `seq`는 1~99,999라 u32에 들어가요.
        match folder.parts.get(&(seq as u32)) {
            Some(bytes) => json!({
                "ok": true, "seq": seq, "size": bytes.len(), "sha256": ids::sha256_hex(bytes),
                "data": BASE64.encode(bytes)
            }),
            None => no_backup(),
        }
    }

    /// `invOpStatus_`: 객체이고 16,384자 안(`bad_request`) → `v`가 1이고 칸 표에 맞음(`bad_status_field`) →
    /// 서버 번호·판 번호·받은 때·코드 버전·드라이브를 더해 `상태.json`으로 남겨요.
    fn status(&mut self, body: &Map<String, Value>, now: i64) -> Value {
        let Some(st) = body.get("status").and_then(Value::as_object) else {
            return bad_request();
        };
        // 진짜 입구는 `JSON.stringify(st).length`(UTF-16 글자 수)로 봐요.
        let text = Value::Object(st.clone()).to_string();
        if text.encode_utf16().count() > STATUS_MAX {
            return bad_request();
        }
        if st.get("v").and_then(Value::as_i64) != Some(1) || !fields_ok(st, STATUS_RULE) {
            return fail("bad_status_field", "상태의 칸이 맞지 않아요");
        }
        let (used_mb, free_mb) = self.drive_space;
        let drive = json!({"used_mb": used_mb, "free_mb": free_mb});
        let mut out = st.clone();
        out.insert(
            "server".into(),
            body.get("server").cloned().unwrap_or(Value::Null),
        );
        out.insert(
            "epoch".into(),
            body.get("epoch").cloned().unwrap_or(Value::Null),
        );
        out.insert("received_at".into(), Value::from(now));
        out.insert("code_ver".into(), Value::from("fake"));
        out.insert("drive".into(), drive.clone());
        self.status = Some(Value::Object(out));
        json!({"ok": true, "drive": drive})
    }

    /// `invOpUpdateInfo_`: 판 정보 가운데 판(숫자로 견줌)이 가장 높은 것과, `exe.gz`가 있고 크기가 같은지.
    fn update_info(&self) -> Value {
        let best = self
            .updates
            .iter()
            .filter_map(|(v, entry)| Some((ids::version_triplet(v)?, entry)))
            .max_by_key(|(triplet, _)| *triplet);
        match best {
            Some((_, (manifest, exe))) => {
                let available = manifest.get("size").and_then(Value::as_u64)
                    == Some(exe.len() as u64)
                    && !exe.is_empty();
                json!({"ok": true, "available": available, "manifest": manifest})
            }
            None => json!({"ok": true, "available": false, "manifest": null}),
        }
    }

    /// `invOpUpdatePart_`: `version`이 `숫자.숫자.숫자`이고 `seq`가 1 이상(`bad_request`) → 그 판의 `exe.gz`
    /// (`no_update`) → `seq`가 조각 수 안(`bad_request`) → 2MB 조각.
    fn update_part(&self, body: &Map<String, Value>) -> Value {
        let version = body.get("version").and_then(Value::as_str);
        let seq = body.get("seq").and_then(Value::as_u64);
        let (Some(version), Some(seq)) = (version, seq) else {
            return bad_request();
        };
        if ids::version_triplet(version).is_none() || seq < 1 {
            return bad_request();
        }
        let Some((_, exe)) = self.updates.get(version) else {
            return fail("no_update", "그 판의 업데이트가 없어요");
        };
        let total = exe.len().div_ceil(UPDATE_PART) as u64;
        if seq > total {
            return bad_request();
        }
        let from = (seq as usize - 1) * UPDATE_PART;
        let chunk = &exe[from..exe.len().min(from + UPDATE_PART)];
        json!({"ok": true, "seq": seq, "total": total, "size": chunk.len(), "data": BASE64.encode(chunk)})
    }

    /// `invOpProbe_`: `hello`가 공개 주소를 준 적이 없으면 `no_public_url`, 있으면 `set_probe`의 값.
    fn probe(&self) -> Value {
        if self.public_url.is_none() {
            return fail("no_public_url", "공개 주소를 아직 몰라요");
        }
        let (reachable, http, epoch) = &self.probe;
        json!({"ok": true, "reachable": reachable, "http": http, "epoch": epoch, "ms": 1})
    }

    /// 약속 3-2의 순서: 명단(`no_such_name`·`sample_name`·`dup_name`) → `name_locked` → `no_pin` → `bad_pin`.
    /// 이름은 빈칸을 모두 빼고 맞춰요.
    fn login(&self, body: &Map<String, Value>, now: i64) -> Value {
        let name = body.get("name").and_then(Value::as_str);
        let pin = body.get("pin").and_then(Value::as_str);
        let (Some(name), Some(pin)) = (name, pin) else {
            return bad_request();
        };
        // 진짜 입구처럼: 빈칸(U+FEFF도)을 뺀 이름이 비었거나 UTF-16 60단위를 넘거나, 비밀번호가 빈칸뿐이면
        // 세지 않고 `bad_request`예요.
        let wanted = compact(name);
        if wanted.is_empty() || wanted.encode_utf16().count() > NAME_MAX || gateway_blank(pin) {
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
            .map(|p| p.trim_matches(gateway_space))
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
                "관리자 비밀번호가 너무 쉬워요. 출퇴근 시트 [설정] 탭의 관리자PIN을 6자리 이상으로 바꿔 주세요",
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

    /// 약속 1-12: 정한 코드만 받고, 코드마다 꼭 있어야 하는 칸이 있어요. `name`은 명단의 이름 그대로
    /// (`관리자`는 `new_browser`에서만), `n`은 0~99999의 정수예요. 틀리면 `bad_request`이고 적지 않아요.
    fn alert(&mut self, body: &Map<String, Value>) -> Value {
        let Some(code) = body.get("code").and_then(Value::as_str) else {
            return bad_request();
        };
        let (needs_name, needs_n) = match code {
            "login_fail_name" => (true, true),
            "login_fail_all" | "admin_fail" | "disk_low" | "ledger_stuck" => (false, true),
            "new_browser" | "device_wait" => (true, false),
            "sales_fail" => (false, false),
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

/// 약속 4-5의 실패 글.
fn ledger_msg(code: &str) -> &'static str {
    match code {
        "ledger_unset" => "아직 판매 장부가 연결되지 않았어요.",
        "ledger_access" => {
            "판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요."
        }
        "ledger_no_tab" => "판매 장부에 그 탭이 없어요.",
        "ledger_shape" => "판매 장부의 칸이 약속과 달라요.",
        "ledger_busy" => "판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.",
        "vault_exists" => "이미 다른 열쇠가 맡겨져 있어요.",
        "no_vault" => "맡긴 열쇠가 없어요.",
        _ => "판매 장부에 넣지 못했어요.",
    }
}

/// 장부 칸 열쇠(약속 0-1): 빈칸과 괄호 `(…)`를 괄호째 빼고, '대리인/대표' 이름은 '대리인'으로 봐요.
fn col_key(s: &str) -> String {
    let mut out = String::new();
    let mut depth = 0usize;
    for c in s.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            c if depth == 0 && !c.is_whitespace() => out.push(c),
            _ => {}
        }
    }
    out.replace("대리인/대표", "대리인")
}

/// 이름과 같은 머리글.
fn find_head<'a>(heads: &'a [String], name: &str) -> Option<&'a String> {
    let k = col_key(name);
    heads.iter().find(|h| col_key(h) == k)
}

fn bad_request() -> Value {
    fail("bad_request", "보낸 내용이 맞지 않아요")
}

fn bad_backup_id() -> Value {
    fail("bad_backup_id", "백업 이름이 맞지 않아요")
}

fn no_backup() -> Value {
    fail("no_backup", "그 백업이 없어요")
}

/// 백업 이름의 뜻(`invBackupId_`): 종류 `full`·`delta`·`photos`, 날짜 `YYYY-MM-DD`(delta는 없음), 판 번호(photos는 없음).
struct BackupName {
    kind: &'static str,
    date: Option<String>,
    epoch: Option<String>,
}

/// 약속 4-7의 이름 꼴: `db-YYYYMMDD-HHMMSS-<epoch>`, `delta-<epoch>-A|B`, `photos-YYYYMMDD-HHMMSS`. 없는 날짜면 `None`.
fn backup_name(id: &str) -> Option<BackupName> {
    if let Some(rest) = id.strip_prefix("delta-") {
        let (epoch, slot) = rest.split_at_checked(32)?;
        return (is_hex32(epoch) && (slot == "-A" || slot == "-B")).then(|| BackupName {
            kind: "delta",
            date: None,
            epoch: Some(epoch.to_string()),
        });
    }
    if let Some(rest) = id.strip_prefix("db-") {
        let (stamp, epoch) = rest.split_at_checked(15)?;
        let epoch = epoch.strip_prefix('-').filter(|e| is_hex32(e))?;
        return Some(BackupName {
            kind: "full",
            date: Some(stamp_date(stamp)?),
            epoch: Some(epoch.to_string()),
        });
    }
    let stamp = id.strip_prefix("photos-")?;
    Some(BackupName {
        kind: "photos",
        date: Some(stamp_date(stamp)?),
        epoch: None,
    })
}

/// `YYYYMMDD-HHMMSS`(시 00~23, 분·초 00~59) → `YYYY-MM-DD`. 없는 날짜면 `None`.
fn stamp_date(stamp: &str) -> Option<String> {
    let b = stamp.as_bytes();
    if b.len() != 15 || b[8] != b'-' {
        return None;
    }
    let digits = b[..8].iter().chain(&b[9..]).all(u8::is_ascii_digit);
    let two = |i: usize| (b[i] - b'0') * 10 + (b[i + 1] - b'0');
    if !digits || two(9) > 23 || two(11) > 59 || two(13) > 59 {
        return None;
    }
    let date = format!("{}-{}-{}", &stamp[0..4], &stamp[4..6], &stamp[6..8]);
    // 전날을 셀 수 있으면 있는 날짜예요.
    clock::kst_prev_date(&date).map(|_| date)
}

/// 정수 칸(진짜 입구의 `invInt_`).
fn int_of(v: Option<&Value>) -> Option<i64> {
    v?.as_i64()
}

/// `backup_done`의 `manifest` 모양(약속 4-7의 열세 칸). 이름·종류·판 번호는 앞에서 봤어요.
fn manifest_ok(m: &Value, kind: &str, server: &str) -> bool {
    let Some(o) = m.as_object() else {
        return false;
    };
    let Some(parts) = o.get("parts").and_then(Value::as_array) else {
        return false;
    };
    let base_ok = match o.get("base_backup_id") {
        Some(Value::String(base)) => {
            kind == "delta" && backup_name(base).is_some_and(|b| b.kind == "full")
        }
        Some(Value::Null) => kind != "delta",
        _ => false,
    };
    let head_ok = m.to_string().encode_utf16().count() <= MANIFEST_MAX
        && int_of(o.get("v")) == Some(1)
        && !parts.is_empty()
        && int_of(o.get("created_at")).is_some()
        && o.get("chg_max")
            .is_some_and(|c| c.is_null() || c.as_i64().is_some())
        && base_ok
        && o.get("server").and_then(Value::as_str) == Some(server)
        && o.get("server_version")
            .and_then(Value::as_str)
            .is_some_and(|s| s.chars().count() <= 40)
        && int_of(o.get("schema_version")).is_some()
        && o.get("sha256")
            .and_then(Value::as_str)
            .is_some_and(ids::is_sha256_hex);
    if !head_ok {
        return false;
    }
    let mut seqs = BTreeSet::new();
    let mut sum: i64 = 0;
    for p in parts {
        let seq = int_of(p.get("seq"));
        let size = int_of(p.get("size"));
        let sha_ok = p
            .get("sha256")
            .and_then(Value::as_str)
            .is_some_and(ids::is_sha256_hex);
        match (seq, size) {
            (Some(seq), Some(size))
                if (1..=SEQ_MAX as i64).contains(&seq)
                    && (1..=PART_MAX as i64).contains(&size)
                    && sha_ok
                    && seqs.insert(seq) =>
            {
                sum += size;
            }
            _ => return false,
        }
    }
    int_of(o.get("total_size")) == Some(sum)
}

/// 상태 JSON 칸 표의 규칙(`Code.gs`의 `INV_ST_`). 글자: `T` 0~9999999999999 · `M` 0~99999999 · `N` 0~99999 ·
/// `H` 0~23 · `O` ±9999999999999 정수, `B` 참·거짓, `S` 영문·숫자·`._-` 40자까지, `OneOf` 그 가운데 하나인 글,
/// `Obj` 안의 칸 표, `Rows` 그 칸 표의 줄 20개까지. `v`는 `status`가 따로 봐요.
enum Rule {
    V,
    T,
    M,
    N,
    H,
    O,
    B,
    S,
    OneOf(&'static [&'static str]),
    Obj(&'static [(&'static str, Rule)]),
    Rows(&'static [(&'static str, Rule)]),
}

/// 약속 4-8의 칸 표.
const STATUS_RULE: &[(&str, Rule)] = &[
    ("v", Rule::V),
    ("reason", Rule::OneOf(&["daily", "error", "start"])),
    (
        "mode",
        Rule::OneOf(&["normal", "moving", "not_active", "clock_wrong", "setup"]),
    ),
    ("sent_at", Rule::T),
    ("server_version", Rule::S),
    ("schema_version", Rule::N),
    ("started_at", Rule::T),
    (
        "restarts",
        Rule::Rows(&[("stopped_at", Rule::T), ("started_at", Rule::T)]),
    ),
    (
        "errors",
        Rule::Rows(&[("at", Rule::T), ("code", Rule::S), ("n", Rule::N)]),
    ),
    (
        "backup",
        Rule::Obj(&[
            ("full_at", Rule::T),
            ("full_ok", Rule::B),
            ("delta_at", Rule::T),
            ("delta_ok", Rule::B),
            ("photos_at", Rule::T),
            ("photos_ok", Rule::B),
        ]),
    ),
    (
        "update",
        Rule::Obj(&[
            ("last_check_at", Rule::T),
            (
                "last_result",
                Rule::OneOf(&[
                    "none",
                    "staged",
                    "installed",
                    "rolled_back",
                    "bad_signature",
                    "self_test_failed",
                    "skipped",
                ]),
            ),
            ("staged_version", Rule::S),
        ]),
    ),
    ("disk_free_mb", Rule::M),
    ("db_size_mb", Rule::M),
    ("photos_size_mb", Rule::M),
    ("clock_offset_ms", Rule::O),
    (
        "windows",
        Rule::Obj(&[
            ("build", Rule::S),
            ("active_hours_start", Rule::H),
            ("active_hours_end", Rule::H),
            ("reboot_pending", Rule::B),
            (
                "smart_app_control",
                Rule::OneOf(&["off", "on", "eval", "unknown"]),
            ),
        ]),
    ),
    (
        "cloudflared",
        Rule::Obj(&[
            ("version", Rule::S),
            ("service", Rule::OneOf(&["running", "stopped", "missing"])),
        ]),
    ),
];

/// 객체의 칸이 모두 표에 있고 규칙에 맞는지(없는 칸·`null`은 맞아요).
fn fields_ok(v: &Map<String, Value>, rule: &[(&str, Rule)]) -> bool {
    v.iter().all(|(k, x)| {
        rule.iter()
            .find(|(name, _)| name == k)
            .is_some_and(|(_, r)| status_ok(x, r))
    })
}

/// 값 하나가 규칙에 맞는지(`invStatusOk_`). `null`은 늘 맞아요.
fn status_ok(v: &Value, rule: &Rule) -> bool {
    if v.is_null() {
        return true;
    }
    let within = |lo: i64, hi: i64| v.as_i64().is_some_and(|n| (lo..=hi).contains(&n));
    match rule {
        Rule::V => v.as_i64() == Some(1),
        Rule::T => within(0, 9_999_999_999_999),
        Rule::M => within(0, 99_999_999),
        Rule::N => within(0, 99_999),
        Rule::H => within(0, 23),
        Rule::O => within(-9_999_999_999_999, 9_999_999_999_999),
        Rule::B => v.is_boolean(),
        Rule::S => v.as_str().is_some_and(|s| {
            s.len() <= STATUS_TEXT_MAX
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
        }),
        Rule::OneOf(list) => v.as_str().is_some_and(|s| list.contains(&s)),
        Rule::Obj(fields) => v.as_object().is_some_and(|o| fields_ok(o, fields)),
        Rule::Rows(fields) => v.as_array().is_some_and(|rows| {
            rows.len() <= STATUS_ROWS_MAX
                && rows
                    .iter()
                    .all(|row| row.as_object().is_some_and(|o| fields_ok(o, fields)))
        }),
    }
}

/// 소문자 16진수 32자인지(서버 번호·DB 판 번호).
fn is_hex32(s: &str) -> bool {
    ids::unhex(s).is_some_and(|bytes| bytes.len() == 16)
}

/// 빈칸을 모두 뺀 이름(빈칸은 진짜 입구가 보는 대로: U+FEFF도 빈칸).
fn compact(name: &str) -> String {
    name.chars().filter(|c| !gateway_space(*c)).collect()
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
