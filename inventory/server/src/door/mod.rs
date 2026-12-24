//! 출퇴근 입구를 부르는 쪽(약속 3-1, 3-2): 봉투, 기한, 같은 요청 번호로 다시 보내기, 동시에 2개까지(백업은
//! 따로 하나 더), 답 나눠 보기와 엄격한 읽기, 서버 시계 맞추기, 연결 상태, API 실패로 바꾸기.
//! 입구는 늘 트랜잭션 밖에서 불러요(`Db::write`의 클로저 안에서 부르지 않아요).

#[cfg(any(test, feature = "testkit"))]
pub mod fake;
pub mod http;

use crate::clock::ServerClock;
use crate::config::Timing;
use crate::db::settings::SettingsCache;
use crate::error::{ApiError, Code};
use crate::ids;
use crate::limits::CLOCK_WRONG_MS;
use crate::log::Log;
use crate::mode::ModeCtl;
use crate::slip::row::Cell;
use serde_json::{json, Map, Value};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio::time::Instant;

/// 한 번 부를 때 보내는 횟수의 한도(처음 하나 + 다시 보내기 둘).
const MAX_SENDS: usize = 3;
/// 입구를 동시에 부르는 수(약속 3-1). 백업(`BackupPart`·`BackupDone`)은 여기에 들지 않고 따로 하나예요.
const AT_ONCE: usize = 2;
/// 봉투의 `epoch`을 `null`로 보내도 되는 기능(약속 3-1). 그 밖의 기능은 늘 판 번호를 보내요.
pub const NO_EPOCH_OPS: [&str; 6] = [
    "hello",
    "admin",
    "claim",
    "backup_list",
    "backup_get",
    "vault_get",
];

/// 입구와의 연결 상태(약속 1-9).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DoorState {
    Ok,
    BadKey,
    NotActive,
    OldDeploy,
    AccessSetting,
    Quota,
    Unreachable,
}

impl DoorState {
    /// 약속 1-9의 글.
    pub fn as_str(self) -> &'static str {
        match self {
            DoorState::Ok => "ok",
            DoorState::BadKey => "bad_key",
            DoorState::NotActive => "not_active",
            DoorState::OldDeploy => "old_deploy",
            DoorState::AccessSetting => "access_setting",
            DoorState::Quota => "quota",
            DoorState::Unreachable => "unreachable",
        }
    }
}

/// 입구가 돌려준 날것의 답.
#[derive(Clone, Debug)]
pub enum RawReply {
    /// JSON 객체.
    Json(Value),
    /// JSON이 아닌 답을 나눠 본 연결 상태(`OldDeploy`·`AccessSetting`·`Quota`·`Unreachable`).
    NonJson(DoorState),
    /// 연결 실패·기한 넘음·TLS 실패·구글의 429나 5xx 화면. 같은 봉투를 다시 보내도 돼요.
    NoAnswer,
}

/// 출퇴근 입구. 진짜는 HTTPS(`http::HttpDoor`), 시험은 `fake::FakeDoor`예요.
pub trait Door: Send + Sync + 'static {
    /// 봉투 하나를 보내고 답을 기다려요. 막는 호출이고 `timeout` 안에 끝나요.
    fn send(&self, url: &str, envelope: &Value, timeout: Duration) -> RawReply;
}

/// 입구 부르기의 실패.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DoorErr {
    /// 입구가 답했지만 거절했어요(`bad_pin`·`dup_name`·`not_active` 등, 약속 1-11).
    Refused {
        code: String,
        msg: String,
        retry_after_s: Option<u64>,
        /// 입구가 붙인 빠진 칸 이름(판매 ② 약속 4-1·4-2의 `ledger_shape`). 없으면 빈 목록이에요.
        missing: Vec<String>,
    },
    /// 출퇴근 연결이 안 돼요. 까닭은 연결 상태예요.
    Down(DoorState),
}

/// 누가 기다리는 부르기인지. 기한과 자리가 달라요.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CallClass {
    /// 사람이 기다려요(`door_deadline`, 8초).
    Person,
    /// 뒤에서 해요(`door_background_deadline`, 30초). 한 번에 하나예요.
    Background,
    /// `probe`(`door_probe_deadline`, 75초). `Background`와 같은 '한 번에 하나' 자리를 써요.
    Probe,
    /// `backup_part`와 설치 화면의 `backup_list`(`door_backup_part_deadline`, 120초). 백업만의 자리 하나를 써요: 백업이
    /// 길어져도 장부 넣기·명단·`hello`(뒤쪽 자리)와 직원 로그인이 기다리지 않게요(점검 GASREAL-2 · OPSSAFE-1).
    BackupPart,
    /// `backup_done`(`door_backup_done_deadline`, 300초). 자리는 `BackupPart`와 같아요. 답이 없어도 다시 보내지 않아요
    /// (입구가 아직 그 일을 하는 중일 수 있어요. 다음 백업이 처음부터 해요).
    BackupDone,
}

impl CallClass {
    fn is_backup(self) -> bool {
        matches!(self, CallClass::BackupPart | CallClass::BackupDone)
    }
}

/// `ledger_add`의 답(약속 4-2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LedgerAdded {
    /// 장부의 줄 번호(2부터).
    pub row: i64,
    /// 머리글에 없어서 넣지 못한 이름.
    pub missing: Vec<String>,
    /// 같은 `rid`가 이미 있었어요.
    pub already: bool,
}

/// `ledger_set`의 답(약속 4-1).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LedgerSet {
    pub title: String,
    pub cols: i64,
    pub missing: Vec<String>,
}

/// 입구와의 연결 상태와 마지막으로 성공한 `hello`의 값(약속 2-13의 `door{…}`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DoorStatus {
    pub state: DoorState,
    /// 마지막으로 연결 상태가 `ok`였던 때(서버 시계).
    pub last_ok_at: Option<i64>,
    /// 마지막으로 입구를 불러 본 때(서버 시계).
    pub last_try_at: Option<i64>,
    /// 마지막으로 성공한 `hello`의 `code_ver`. 켠 뒤 아직 없으면 `None`이에요.
    pub code_ver: Option<String>,
    /// 마지막으로 성공한 `hello`의 `needs_redeploy`. 켠 뒤 아직 없으면 `None`이에요.
    pub needs_redeploy: Option<bool>,
}

/// `hello`의 답.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HelloReply {
    pub code_ver: String,
    pub needs_redeploy: bool,
}

/// `login`의 답.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoginReply {
    pub person: DoorPerson,
    pub today: DoorToday,
}

/// `login`이 준 사람. `home_store`는 [직원] 매장이 비었으면 `None`이에요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DoorPerson {
    pub name: String,
    pub home_store: Option<String>,
    pub test: bool,
    pub gen: String,
}

/// `login`이 준 오늘 근무(지금 기준).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DoorToday {
    pub working: bool,
    pub work_store: Option<String>,
    pub guess: bool,
    pub work_date: Option<String>,
}

/// `today`의 한 사람(약속 3-4).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TodayPerson {
    pub name: String,
    pub found: bool,
    pub dup: bool,
    pub gen: Option<String>,
    pub home_store: Option<String>,
    pub test: bool,
    pub working: bool,
    pub work_store: Option<String>,
    pub work_date: Option<String>,
    pub guess: bool,
}

/// `roster`의 답: 재직 직원과 매장 이름들.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Roster {
    pub staff: Vec<RosterStaff>,
    pub stores: Vec<String>,
}

/// 명단의 한 사람. 재직 중 같은 이름이 둘이면 `dup`이고 `gen`이 없어요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RosterStaff {
    pub name: String,
    pub home_store: Option<String>,
    pub test: bool,
    pub gen: Option<String>,
    pub dup: bool,
}

/// 출퇴근 입구를 부르는 쪽. 봉투에 공유 키를 넣으므로 `Debug`를 만들지 않아요.
pub struct DoorClient {
    door: Arc<dyn Door>,
    settings: Arc<SettingsCache>,
    server_id: String,
    clock: Arc<ServerClock>,
    mode: Arc<ModeCtl>,
    timing: Timing,
    log: Arc<Log>,
    /// 입구를 동시에 부르는 자리 둘.
    all: Arc<Semaphore>,
    /// 뒤에서 하는 일(`Background`·`Probe`)이 함께 쓰는 자리 하나.
    background: Arc<Semaphore>,
    /// 백업(`BackupPart`·`BackupDone`)만의 자리 하나.
    backup: Arc<Semaphore>,
    status: Mutex<DoorStatus>,
}

/// 부르는 동안 쥐고 있는 자리. 막는 `send`가 정말 끝날 때까지 놓지 않아요.
struct Slots {
    /// 뒤의 일이나 백업의 '한 번에 하나' 자리.
    _one: Option<OwnedSemaphorePermit>,
    _all: Option<OwnedSemaphorePermit>,
}

/// 한 번 부른 결과, 상태에 남길 연결 상태(`None`이면 그대로 둬요), 로그의 결과 코드.
struct Outcome<T> {
    result: Result<T, DoorErr>,
    state: Option<DoorState>,
    code: String,
}

impl<T> Outcome<T> {
    fn down(state: DoorState, code: &str) -> Outcome<T> {
        Outcome {
            result: Err(DoorErr::Down(state)),
            state: Some(state),
            code: code.to_string(),
        }
    }
}

/// `f`를 스레드 하나를 띄워 돌리고 끝나기를 기다려요. 서버를 끌 때 `spawn_blocking`은 돌던 일이 끝나기를 기다리지만
/// 이 스레드는 기다리지 않아요: 몇 분 걸리는 백업 부르기가 끄기 · 되살린 뒤 다시 켜기 · 업데이트를 붙잡지 않게요(점검
/// OPSSAFE-1). 띄우지 못했거나 `f`가 panic 하면 `None`이에요.
async fn on_own_thread<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    std::thread::Builder::new()
        .name("backup-send".to_string())
        .spawn(move || {
            let _ = tx.send(f());
        })
        .ok()?;
    rx.await.ok()
}

impl DoorClient {
    pub fn new(
        door: Arc<dyn Door>,
        settings: Arc<SettingsCache>,
        server_id: String,
        clock: Arc<ServerClock>,
        mode: Arc<ModeCtl>,
        timing: Timing,
        log: Arc<Log>,
    ) -> Arc<DoorClient> {
        Arc::new(DoorClient {
            door,
            settings,
            server_id,
            clock,
            mode,
            timing,
            log,
            all: Arc::new(Semaphore::new(AT_ONCE)),
            background: Arc::new(Semaphore::new(1)),
            backup: Arc::new(Semaphore::new(1)),
            status: Mutex::new(DoorStatus {
                state: DoorState::Ok,
                last_ok_at: None,
                last_try_at: None,
                code_ver: None,
                needs_redeploy: None,
            }),
        })
    }

    /// 아무 기능이나 불러요. `ok:true`면 답 전체를 돌려줘요(1B의 `admin`, 계획 3의 `claim`·백업·업데이트).
    pub async fn call(&self, op: &str, fields: Value, class: CallClass) -> Result<Value, DoorErr> {
        self.ask(op, fields, class, Some).await
    }

    /// 봉투의 `epoch`을 `null`로 보내요(약속 3-1. 설치 화면의 연결 확인·되살리기). `NO_EPOCH_OPS` 밖의
    /// 기능이면 보내지 않고 `Refused{code:"bad_request"}`예요.
    pub async fn call_without_epoch(
        &self,
        op: &str,
        fields: Value,
        class: CallClass,
    ) -> Result<Value, DoorErr> {
        if !NO_EPOCH_OPS.contains(&op) {
            return Err(DoorErr::Refused {
                code: "bad_request".to_string(),
                msg: "판 번호 없이 보낼 수 없는 기능이에요".to_string(),
                retry_after_s: None,
                missing: Vec::new(),
            });
        }
        self.ask_with(op, fields, class, false, Some).await
    }

    /// 설치를 마친 서버의 [연결 확인]: 붙여 넣은 한 줄의 주소·키로 판 번호 없는 `hello`를 한 번 해 봐요(사람이
    /// 기다림). 설정의 주소·키는 쓰지 않고, 연결 상태도 남기지 않고, `not_active` 답에도 '재고 서버 아님'으로
    /// 들어가지 않아요(틀린 한 줄 하나로 지금 되는 연결이 끊기지 않게. 점검 MFLOWOPS-1).
    pub async fn try_hello(&self, url: &str, key: &str) -> Result<(), DoorErr> {
        let req = ids::new_uuid_v4();
        let started = Instant::now();
        let fields = json!({ "server_version": crate::server_version() });
        let reply = self
            .exchange(
                "hello",
                &req,
                fields,
                None,
                CallClass::Person,
                Some((url, key)),
            )
            .await;
        let not_active = matches!(&reply, Ok(r) if r.get("ok") == Some(&Value::Bool(false))
            && r.get("code").and_then(Value::as_str) == Some("not_active"));
        let outcome = if not_active {
            Outcome {
                result: Err(DoorErr::Refused {
                    code: "not_active".to_string(),
                    msg: String::new(),
                    retry_after_s: None,
                    missing: Vec::new(),
                }),
                state: None,
                code: "not_active".to_string(),
            }
        } else {
            self.judge("hello", reply, |_| Some(()))
        };
        // 봉투와 답의 본문은 쓰지 않아요(공유 키가 들어 있어요).
        self.log.line(
            "door",
            &[
                ("op", "hello_try".to_string()),
                ("req", req),
                ("ms", started.elapsed().as_millis().to_string()),
                ("result", outcome.code),
            ],
        );
        outcome.result
    }

    /// `hello`(뒤에서). 성공하면 `code_ver`·`needs_redeploy`를 `status()`에 남겨요.
    /// `public_url`은 있을 때만 보내요.
    pub async fn hello(&self, public_url: Option<&str>) -> Result<HelloReply, DoorErr> {
        let mut fields = Map::new();
        fields.insert(
            "server_version".to_string(),
            Value::from(crate::server_version()),
        );
        if let Some(url) = public_url {
            fields.insert("public_url".to_string(), Value::from(url));
        }
        let hello = self
            .ask(
                "hello",
                Value::Object(fields),
                CallClass::Background,
                read_hello,
            )
            .await?;
        self.remember_hello(&hello);
        Ok(hello)
    }

    /// `login`(사람이 기다려요).
    pub async fn login(&self, name: &str, pin: &str) -> Result<LoginReply, DoorErr> {
        let mut fields = Map::new();
        fields.insert("name".to_string(), Value::from(name));
        fields.insert("pin".to_string(), Value::from(pin));
        self.ask(
            "login",
            Value::Object(fields),
            CallClass::Person,
            read_login,
        )
        .await
    }

    /// `today`(사람이 기다려요). `at`은 있을 때만 보내요. 같은 이름을 두 번 물어도 한 번만 묻고,
    /// 물은 순서대로 한 사람에 한 줄씩 돌려줘요.
    pub async fn today(
        &self,
        names: &[String],
        at: Option<i64>,
    ) -> Result<Vec<TodayPerson>, DoorErr> {
        let mut asked: Vec<&str> = Vec::with_capacity(names.len());
        for name in names {
            if !asked.contains(&name.as_str()) {
                asked.push(name);
            }
        }
        let mut fields = Map::new();
        fields.insert("names".to_string(), Value::from(asked.clone()));
        if let Some(at) = at {
            fields.insert("at".to_string(), Value::from(at));
        }
        self.ask(
            "today",
            Value::Object(fields),
            CallClass::Person,
            move |reply| read_today(reply, &asked),
        )
        .await
    }

    /// `roster`(뒤에서).
    pub async fn roster(&self) -> Result<Roster, DoorErr> {
        self.ask(
            "roster",
            Value::Object(Map::new()),
            CallClass::Background,
            read_roster,
        )
        .await
    }

    /// `alert`(뒤에서). 돌려주는 값은 `sent`(하루 상한에 걸리면 거짓)예요. `name`·`n`은 있을 때만 보내요.
    pub async fn alert(
        &self,
        code: &str,
        name: Option<&str>,
        n: Option<i64>,
    ) -> Result<bool, DoorErr> {
        let mut fields = Map::new();
        fields.insert("code".to_string(), Value::from(code));
        if let Some(name) = name {
            fields.insert("name".to_string(), Value::from(name));
        }
        if let Some(n) = n {
            fields.insert("n".to_string(), Value::from(n));
        }
        self.ask(
            "alert",
            Value::Object(fields),
            CallClass::Background,
            |reply| reply.get("sent")?.as_bool(),
        )
        .await
    }

    /// `ledger_add`(뒤에서, 약속 4-2): 판매 장부 '굳폰' 탭에 한 줄. 같은 `rid`면 `already`예요.
    pub async fn ledger_add(
        &self,
        rid: &str,
        row: &[(String, Cell)],
    ) -> Result<LedgerAdded, DoorErr> {
        let cells: Map<String, Value> = row
            .iter()
            .map(|(name, cell)| (name.clone(), cell.to_json()))
            .collect();
        self.ask(
            "ledger_add",
            json!({ "rid": rid, "row": cells }),
            CallClass::Background,
            |reply| {
                Some(LedgerAdded {
                    row: reply.get("row")?.as_i64().filter(|n| *n >= 2)?,
                    missing: texts(reply.get("missing")?)?,
                    already: flag(&reply, "already")?,
                })
            },
        )
        .await
    }

    /// `ledger_set`(사람이 기다려요, 약속 4-1): 관리자 비밀번호로 장부를 연결해요. 장부 번호는 입구가 들어요.
    pub async fn ledger_set(
        &self,
        admin_pin: &str,
        book: &str,
        tab: &str,
    ) -> Result<LedgerSet, DoorErr> {
        self.ask(
            "ledger_set",
            json!({ "admin_pin": admin_pin, "book": book, "tab": tab }),
            CallClass::Person,
            |reply| {
                Some(LedgerSet {
                    title: text(&reply, "title")?,
                    cols: reply.get("cols")?.as_i64()?,
                    missing: texts(reply.get("missing")?)?,
                })
            },
        )
        .await
    }

    /// `ledger_lists`(뒤에서, 약속 4-3): 장부의 목록 칸. 답의 `lists`를 그대로 돌려줘요.
    pub async fn ledger_lists(&self) -> Result<Value, DoorErr> {
        self.ask(
            "ledger_lists",
            Value::Object(Map::new()),
            CallClass::Background,
            |reply| reply.get("lists").filter(|v| v.is_object()).cloned(),
        )
        .await
    }

    /// `vault_put`(뒤에서, 약속 4-4): 접수 열쇠 한 벌을 맡겨요(`k` = base64 44자).
    pub async fn vault_put(&self, k_b64: &str) -> Result<(), DoorErr> {
        self.ask(
            "vault_put",
            json!({ "k": k_b64 }),
            CallClass::Background,
            |reply| flag(&reply, "stored").filter(|s| *s).map(|_| ()),
        )
        .await
    }

    /// `vault_put {k, admin_pin}`(사람이, 약속 4-4): 입구에 다른 열쇠가 있어도 관리자 비밀번호로 이 열쇠를 바꿔
    /// 맡겨요(옛 설치가 남긴 열쇠로 막힌 길 풀기). 정말 바꿨으면 참, 이미 같았거나 비어 있었으면 거짓.
    pub async fn vault_replace(&self, k_b64: &str, admin_pin: &str) -> Result<bool, DoorErr> {
        self.ask(
            "vault_put",
            json!({ "k": k_b64, "admin_pin": admin_pin }),
            CallClass::Person,
            |reply| {
                flag(&reply, "stored")
                    .filter(|s| *s)
                    .map(|_| flag(&reply, "replaced").unwrap_or(false))
            },
        )
        .await
    }

    /// `vault_get`(판 번호 없이, 약속 4-4): 맡긴 열쇠와 바꿔 맡길 때 밀려난 옛 열쇠들을 받아요(되살리기).
    /// 옛 입구 스크립트처럼 `old`가 없으면 빈 목록이에요.
    pub async fn vault_get(&self, admin_pin: &str) -> Result<VaultKeys, DoorErr> {
        self.ask_with(
            "vault_get",
            json!({ "admin_pin": admin_pin }),
            CallClass::Background,
            false,
            |reply| {
                let old = match reply.get("old") {
                    None => Vec::new(),
                    Some(v) => texts(v)?,
                };
                Some(VaultKeys {
                    k: text(&reply, "k")?,
                    old,
                })
            },
        )
        .await
    }

    /// 지금의 연결 상태.
    pub fn status(&self) -> DoorStatus {
        self.status_slot().clone()
    }

    /// 한 번 불러요: 봉투를 보내고(다시 보내기 포함) → 답을 나눠 읽고 → 상태에 남기고 → 로그 한 줄.
    async fn ask<T>(
        &self,
        op: &str,
        fields: Value,
        class: CallClass,
        read: impl FnOnce(Value) -> Option<T> + Send,
    ) -> Result<T, DoorErr> {
        self.ask_with(op, fields, class, true, read).await
    }

    /// `ask`와 같고, `with_epoch`이 거짓이면 봉투의 `epoch`이 `null`이에요.
    async fn ask_with<T>(
        &self,
        op: &str,
        fields: Value,
        class: CallClass,
        with_epoch: bool,
        read: impl FnOnce(Value) -> Option<T> + Send,
    ) -> Result<T, DoorErr> {
        let req = ids::new_uuid_v4();
        let started = Instant::now();
        let epoch = with_epoch.then(|| self.settings.epoch());
        let reply = self.exchange(op, &req, fields, epoch, class, None).await;
        let outcome = self.judge(op, reply, read);
        self.record(outcome.state);
        // 봉투와 답의 본문은 쓰지 않아요(비밀번호·공유 키가 들어 있어요).
        self.log.line(
            "door",
            &[
                ("op", op.to_string()),
                ("req", req),
                ("ms", started.elapsed().as_millis().to_string()),
                ("result", outcome.code),
            ],
        );
        outcome.result
    }

    /// 봉투를 만들어 기한 안에서 보내요. 답이 없으면 남은 시간이 `door_retry_floor` 이상일 때만
    /// 같은 봉투(같은 `req`)를 다시 보내요(모두 많아야 세 번, `BackupDone`은 한 번만). 자리를 기다리는 시간도 기한에
    /// 들어가요.
    /// `epoch`이 `None`이면 봉투의 `epoch`은 JSON `null`이에요. `to`(주소, 키)가 있으면 설정 대신 그것으로
    /// 보내요(`try_hello`).
    async fn exchange(
        &self,
        op: &str,
        req: &str,
        fields: Value,
        epoch: Option<String>,
        class: CallClass,
        to: Option<(&str, &str)>,
    ) -> Result<Value, DoorState> {
        let (url, key) = match to {
            Some((url, key)) => (Some(url.to_string()), Some(key.to_string())),
            None => (self.settings.door_url(), self.settings.door_key()),
        };
        let (Some(url), Some(key)) = (url, key) else {
            return Err(DoorState::Unreachable);
        };
        let mut envelope = match fields {
            Value::Object(fields) => fields,
            _ => Map::new(),
        };
        envelope.insert("key".to_string(), Value::from(key));
        envelope.insert("op".to_string(), Value::from(op));
        envelope.insert("req".to_string(), Value::from(req));
        envelope.insert("server".to_string(), Value::from(self.server_id.as_str()));
        envelope.insert("epoch".to_string(), epoch.map_or(Value::Null, Value::from));
        let envelope = Arc::new(Value::Object(envelope));
        let url: Arc<str> = Arc::from(url);

        let deadline = Instant::now() + self.deadline(class);
        let mut slots = match tokio::time::timeout_at(deadline, self.slots(class)).await {
            Ok(Some(slots)) => slots,
            _ => return Err(DoorState::Unreachable),
        };
        let sends = match class {
            CallClass::BackupDone => 1,
            _ => MAX_SENDS,
        };
        for sent in 0..sends {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() || (sent > 0 && left < self.timing.door_retry_floor) {
                break;
            }
            let door = Arc::clone(&self.door);
            let (url, envelope) = (Arc::clone(&url), Arc::clone(&envelope));
            // 자리를 같이 넘겨서, 기다리던 쪽이 사라져도 `send`가 끝날 때까지 자리를 쥐고 있어요.
            let send = move || (door.send(&url, &envelope, left), slots);
            let done = if class.is_backup() {
                on_own_thread(send).await
            } else {
                tokio::task::spawn_blocking(send).await.ok()
            };
            let Some((reply, back)) = done else {
                return Err(DoorState::Unreachable);
            };
            slots = back;
            match reply {
                RawReply::Json(reply) => return Ok(reply),
                RawReply::NonJson(state) => return Err(state),
                RawReply::NoAnswer => {}
            }
        }
        Err(DoorState::Unreachable)
    }

    /// 자리를 받아요. 뒤의 일은 '한 번에 하나' 자리를 먼저 받아서, 기다리는 동안 사람의 자리를 잡지 않아요. 백업은
    /// 백업만의 자리만 받아요.
    async fn slots(&self, class: CallClass) -> Option<Slots> {
        let one = match class {
            CallClass::Person => None,
            CallClass::Background | CallClass::Probe => Some(&self.background),
            CallClass::BackupPart | CallClass::BackupDone => Some(&self.backup),
        };
        let one = match one {
            Some(slot) => Some(Arc::clone(slot).acquire_owned().await.ok()?),
            None => None,
        };
        let all = if class.is_backup() {
            None
        } else {
            Some(Arc::clone(&self.all).acquire_owned().await.ok()?)
        };
        Some(Slots {
            _one: one,
            _all: all,
        })
    }

    fn deadline(&self, class: CallClass) -> Duration {
        match class {
            CallClass::Person => self.timing.door_deadline,
            CallClass::Background => self.timing.door_background_deadline,
            CallClass::Probe => self.timing.door_probe_deadline,
            CallClass::BackupPart => self.timing.door_backup_part_deadline,
            CallClass::BackupDone => self.timing.door_backup_done_deadline,
        }
    }

    /// 답을 나눠 봐요. 정수 `now`가 있으면(성공이든 실패든) 서버 시계를 맞추고 시계 틀림 깃발을 고쳐요.
    fn judge<T>(
        &self,
        op: &str,
        reply: Result<Value, DoorState>,
        read: impl FnOnce(Value) -> Option<T>,
    ) -> Outcome<T> {
        let reply = match reply {
            Ok(reply) => reply,
            Err(state) => return Outcome::down(state, state.as_str()),
        };
        if let Some(google_now) = reply.get("now").and_then(Value::as_i64) {
            let pc_minus_google = self.clock.observe_google(google_now);
            self.mode
                .set_clock_wrong(pc_minus_google.unsigned_abs() > CLOCK_WRONG_MS.unsigned_abs());
        }
        let old_deploy = DoorState::OldDeploy;
        match reply.get("ok").and_then(Value::as_bool) {
            Some(true) => match read(reply) {
                Some(value) => Outcome {
                    result: Ok(value),
                    state: Some(DoorState::Ok),
                    code: DoorState::Ok.as_str().to_string(),
                },
                None => Outcome::down(old_deploy, old_deploy.as_str()),
            },
            Some(false) => self.refusal(op, &reply),
            None => Outcome::down(old_deploy, old_deploy.as_str()),
        }
    }

    /// `ok:false`의 답(약속 3-2의 표).
    fn refusal<T>(&self, op: &str, reply: &Value) -> Outcome<T> {
        let Some(code) = reply.get("code").and_then(Value::as_str) else {
            return Outcome::down(DoorState::OldDeploy, DoorState::OldDeploy.as_str());
        };
        match code {
            "bad_key" => Outcome::down(DoorState::BadKey, code),
            "unknown_op" => Outcome::down(DoorState::OldDeploy, code),
            // 알림의 `bad_request`는 서버가 보낸 칸이 틀린 것이라 입구는 멀쩡해요. 상태를 바꾸지 않아요. 사람이 친 값을
            // 싣는 `login`·`admin`·`claim`도 같아요: 친 값이 틀린 것이지 연결이 끊긴 것이 아니에요(점검 DOOR-5).
            "bad_request" if matches!(op, "alert" | "login" | "admin" | "claim") => Outcome {
                result: Err(DoorErr::Down(DoorState::Unreachable)),
                state: None,
                code: code.to_string(),
            },
            "bad_request" | "internal" => Outcome::down(DoorState::Unreachable, code),
            _ => {
                let state = if code == "not_active" {
                    self.mode.enter_not_active(self.clock.now_ms());
                    DoorState::NotActive
                } else {
                    DoorState::Ok
                };
                Outcome {
                    result: Err(DoorErr::Refused {
                        code: code.to_string(),
                        msg: reply
                            .get("msg")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                        retry_after_s: reply.get("retry_after_s").and_then(Value::as_u64),
                        missing: reply.get("missing").and_then(texts).unwrap_or_default(),
                    }),
                    state: Some(state),
                    code: code.to_string(),
                }
            }
        }
    }

    /// 연결 상태를 남겨요. `ok`면 마지막으로 된 때도 고쳐요.
    fn record(&self, state: Option<DoorState>) {
        let Some(state) = state else {
            return;
        };
        let now = self.clock.now_ms();
        let mut status = self.status_slot();
        status.state = state;
        status.last_try_at = Some(now);
        if state == DoorState::Ok {
            status.last_ok_at = Some(now);
        }
    }

    fn remember_hello(&self, hello: &HelloReply) {
        let mut status = self.status_slot();
        status.code_ver = Some(hello.code_ver.clone());
        status.needs_redeploy = Some(hello.needs_redeploy);
    }

    fn status_slot(&self) -> MutexGuard<'_, DoorStatus> {
        // 값을 바꾸는 동안 panic 할 일이 없어서, 잠금이 망가졌어도 값은 그대로 써요.
        self.status.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// 입구의 실패를 API 실패로 바꿔요(약속 3-2의 표).
pub fn door_to_api(e: &DoorErr) -> ApiError {
    let DoorErr::Refused {
        code,
        msg,
        retry_after_s,
        ..
    } = e
    else {
        // 기다려도 안 풀리는 까닭(키·배포·접근 설정·사용량)에는 '잠시 뒤 다시'라고 하지 않아요(점검 DOOR-2).
        // 코드와 상태(503 `attendance_down`)는 그대로예요.
        return match e {
            DoorErr::Down(
                DoorState::BadKey
                | DoorState::OldDeploy
                | DoorState::AccessSetting
                | DoorState::Quota,
            ) => ApiError::of(Code::AttendanceDown)
                .msg("출퇴근 연결이 안 돼요. 관리자에게 알려 주세요"),
            _ => ApiError::of(Code::AttendanceDown),
        };
    };
    match code.as_str() {
        // 무엇이 틀렸는지 알 수 없게 본문이 모두 같아요(입구의 글을 쓰지 않아요).
        "bad_pin" | "no_such_name" | "sample_name" | "bad_admin_pin" => {
            ApiError::of(Code::BadCredentials)
        }
        "dup_name" => ApiError::of(Code::DupName),
        "no_pin" if msg.trim().is_empty() => ApiError::of(Code::NoPin),
        "no_pin" => ApiError::of(Code::NoPin).msg(msg.as_str()),
        "weak_admin_pin" => ApiError::of(Code::WeakAdminPin),
        "name_locked" | "admin_locked" => match retry_after_s {
            Some(secs) => ApiError::of(Code::LoginLocked).retry_after(*secs),
            None => ApiError::of(Code::LoginLocked),
        },
        "not_active" => ApiError::of(Code::NotActive),
        _ => ApiError::of(Code::AttendanceDown),
    }
}

/// `vault_get`의 답(약속 4-4): 맡긴 열쇠(`k`)와 관리자가 바꿔 맡길 때 밀려난 옛 열쇠들(`old`, 새것 먼저). 되살리기와
/// [열쇠 다시 받기]는 지금 접수에 맞는 것을 `k` → `old` 차례로 골라요(새 눈 I2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultKeys {
    pub k: String,
    pub old: Vec<String>,
}

// ---- 엄격한 읽기: 약속 3-2의 칸이 모두 있고 종류가 맞아야 해요. `null`은 정한 칸만 받아요. ----

fn text(v: &Value, key: &str) -> Option<String> {
    v.get(key)?.as_str().map(str::to_string)
}

fn flag(v: &Value, key: &str) -> Option<bool> {
    v.get(key)?.as_bool()
}

/// 글이거나 `null`인 칸. 칸이 없거나 다른 종류면 읽기 실패(`None`)예요.
fn text_or_null(v: &Value, key: &str) -> Option<Option<String>> {
    match v.get(key)? {
        Value::Null => Some(None),
        Value::String(s) => Some(Some(s.clone())),
        _ => None,
    }
}

fn texts(v: &Value) -> Option<Vec<String>> {
    v.as_array()?
        .iter()
        .map(|x| x.as_str().map(str::to_string))
        .collect()
}

fn read_hello(reply: Value) -> Option<HelloReply> {
    Some(HelloReply {
        code_ver: text(&reply, "code_ver")?,
        needs_redeploy: flag(&reply, "needs_redeploy")?,
    })
}

fn read_login(reply: Value) -> Option<LoginReply> {
    let person = reply.get("person")?;
    let today = reply.get("today")?;
    // 1단계는 `manager_of`를 쓰지 않지만 칸은 있어야 해요.
    texts(person.get("manager_of")?)?;
    Some(LoginReply {
        person: DoorPerson {
            name: text(person, "name")?,
            home_store: text_or_null(person, "home_store")?,
            test: flag(person, "test")?,
            gen: text(person, "gen")?,
        },
        today: DoorToday {
            working: flag(today, "working")?,
            work_store: text_or_null(today, "work_store")?,
            guess: flag(today, "guess")?,
            work_date: text_or_null(today, "work_date")?,
        },
    })
}

fn read_today_row(row: &Value) -> Option<TodayPerson> {
    Some(TodayPerson {
        name: text(row, "name")?,
        found: flag(row, "found")?,
        dup: flag(row, "dup")?,
        gen: text_or_null(row, "gen")?,
        home_store: text_or_null(row, "home_store")?,
        test: flag(row, "test")?,
        working: flag(row, "working")?,
        work_store: text_or_null(row, "work_store")?,
        work_date: text_or_null(row, "work_date")?,
        guess: flag(row, "guess")?,
    })
}

/// 줄은 모두 읽혀야 하고, 물은 이름마다 이름이 정확히 같은 줄이 꼭 하나 있어야 해요.
/// 묻지 않은 이름의 줄은 버려요.
fn read_today(reply: Value, asked: &[&str]) -> Option<Vec<TodayPerson>> {
    let rows: Vec<TodayPerson> = reply
        .get("people")?
        .as_array()?
        .iter()
        .map(read_today_row)
        .collect::<Option<_>>()?;
    asked
        .iter()
        .map(|name| {
            let mut same = rows.iter().filter(|row| row.name == *name);
            match (same.next(), same.next()) {
                (Some(row), None) => Some(row.clone()),
                _ => None,
            }
        })
        .collect()
}

/// 직원이 하나도 없으면 엉터리 답으로 봐요(엉터리 답 하나가 모든 열쇠를 끊지 않게).
fn read_roster(reply: Value) -> Option<Roster> {
    let staff: Vec<RosterStaff> = reply
        .get("staff")?
        .as_array()?
        .iter()
        .map(|row| {
            Some(RosterStaff {
                name: text(row, "name")?,
                home_store: text_or_null(row, "home_store")?,
                test: flag(row, "test")?,
                gen: text_or_null(row, "gen")?,
                dup: flag(row, "dup")?,
            })
        })
        .collect::<Option<_>>()?;
    if staff.is_empty() {
        return None;
    }
    Some(Roster {
        staff,
        stores: texts(reply.get("stores")?)?,
    })
}
