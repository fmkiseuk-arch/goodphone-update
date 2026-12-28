//! 시험용 서버(`testkit` 피처. 계획 1B·4도 써요): 진짜 서버를 임시 폴더·빈 포트(`127.0.0.1:0`)·가짜 출퇴근
//! 입구·시험 시계·가짜 디스크로, 자기 스레드의 tokio 런타임에서 띄워요. 손님(`Http`)은 ureq로 불러요.
//! 기본 세상과 씨앗 도우미의 값은 모두 지어낸 것이에요.

use crate::auth::devices;
use crate::clock::TestClock;
use crate::config::{ServerConfig, Timing};
use crate::db::{self, settings, Db};
use crate::disk::FakeDisk;
use crate::door::fake::{FakeDoor, FakeMode};
use crate::door::DoorState;
use crate::error::ApiError;
use crate::events::{Actor, Role};
use crate::intake::arrows::{self, Arrow};
use crate::jobs::{self, HelloOutcome};
use crate::log::Log;
use crate::ops::win::FakeWin;
use crate::sales::fake::FakeWeb;
use crate::{build_state, ids, serve, update, Parts, St};
use ring::rand::{SecureRandom, SystemRandom};
use rusqlite::{params, Connection, OpenFlags, Transaction, TransactionBehavior};
use serde_json::{json, Value};
use std::future::Future;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{mpsc, Arc, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::runtime::{Handle, Runtime};
use tokio::sync::oneshot;

/// 시험의 기본 시각(2026-12-04 14:05:03 한국 시간).
pub const T0: i64 = 1_796_360_703_000;
/// 가짜 입구의 공유 키.
pub const DOOR_KEY: &str = "TEST-DOOR-KEY";

/// 기본 세상의 입구 주소(가짜 입구는 주소를 보지 않아요).
const DOOR_URL: &str = "https://script.google.com/macros/s/TEST/exec";
/// 손님이 기본으로 보내는 앱 버전 머리글.
const VERSION_HEADER: &str = "X-Gp-App-Version";
const APP_VERSION: &str = "0.1.0";
/// 기본 세상의 가짜 입구 사람: (이름, 비밀번호, 소속 매장).
const PEOPLE: [(&str, &str, &str); 4] = [
    ("김시험", "0420", "다산"),
    ("이시험", "1357", "창동"),
    ("박시험", "735190", "사무실(왕)"),
    ("테스트", "2468", "다산"),
];
/// 처음 디스크의 남은 자리(1TB). 사진 시험이 줄여요.
const DISK_START: u64 = 1 << 40;
/// `seed pc_demo`에서 김시험이 쓰는 폰의 설치 번호(지어낸 값).
const PC_DEMO_INSTALL: &str = "00000000-0000-4000-8000-0000000000d0";
/// `seed stage2_demo`에서 이시험이 쓰는 폰의 설치 번호(지어낸 값).
const STAGE2_DEMO_INSTALL: &str = "00000000-0000-4000-8000-0000000000d1";
/// 끌 때 처리 중인 요청을 기다리는 시간. 넘으면 연결을 그냥 끊어요.
const STOP_GRACE: Duration = Duration::from_secs(3);
/// 손님 요청 하나의 기한.
const HTTP_TIMEOUT: Duration = Duration::from_secs(60);
/// 손님이 읽는 답 본문의 한도.
const RESP_MAX: u64 = 64 * 1024 * 1024;
/// `seed batches <n>`의 가장 큰 n.
const SEED_BATCHES_MAX: usize = 500;
/// `seed sales_demo`의 지어낸 제로노트 주소(진짜 주소는 저장소에 넣지 않아요).
const SALES_DEMO_BASE: &str = "https://zn.example.com";
/// `seed sales_demo`가 지어낸 그림 주소에 주는 1×1 투명 PNG.
const PNG_1X1: [u8; 68] = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0b, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x60, 0x00, 0x02, 0x00,
    0x00, 0x05, 0x00, 0x01, 0x7a, 0x5e, 0xab, 0x3f, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
];
/// `seed forms_demo`의 시험 위치표(지어낸 서식 4개, 그림 경로는 모두 `t/`).
const FORMS_DEMO_KIT: &str = include_str!("../pc/test/forms-kit.json");
/// `seed forms_demo`의 매장 전화(지어낸 번호).
const FORMS_DEMO_PHONE: &str = "02-000-0000";
/// 서식지 미리 받기를 기다리는 가장 긴 시간.
const FORMS_WAIT: Duration = Duration::from_secs(30);
/// `settle_alerts`가 기다리는 가장 긴 시간.
const SETTLE_MAX: Duration = Duration::from_secs(3);
/// 뒤의 일이 없을 때 켤 때 문이 열리기를 `startup_gate`보다 더 기다리는 시간.
const GATE_SLACK: Duration = Duration::from_secs(1);
/// 뒤의 일을 켰을 때 첫 하루 명단을 `startup_gate` + 뒤에서 부르는 기한보다 더 기다리는 시간.
const ROSTER_SLACK: Duration = Duration::from_secs(2);

/// 시험용 서버를 띄우는 선택. `Default`: `T0`, 기한은 그대로 두고 `startup_gate` 300ms·`hello_retry`
/// 200ms, 임시 폴더, 기본 세상 넣기, 뒤의 일 켜기, 문 열림 기다리기.
pub struct Opts {
    pub now_ms: i64,
    pub timing: Timing,
    /// 이 폴더를 데이터 폴더로 써요(끝나도 지우지 않아요). `None`이면 임시 폴더를 만들고 끝나면 지워요.
    pub data_dir: Option<PathBuf>,
    pub world: bool,
    /// 뒤의 일(`jobs::start`: 켠 뒤 첫 `hello`·문 열기 타이머·`hello` 돌기)을 켜요. 거짓이면 켜자마자
    /// 문을 열고(아니면 모든 `/api/v1`이 `busy`예요) `hello`는 시험이 `hello_now`로 불러요.
    pub jobs: bool,
    /// 참이면 `start_with`가 문이 열릴 때까지, 뒤의 일을 켰으면 첫 하루 명단을 마칠 때까지 기다렸다 돌려줘요
    /// (길어야 `startup_gate` + `door_background_deadline` + 2초. 그 안에 첫 명단을 못 마치면 시험이 멈춰요).
    /// 거짓이면 바로 돌려줘요(문이 닫힌 동안을 보는 시험이 써요).
    pub wait_gate: bool,
    /// 미리 만든 가짜 입구. `None`이면 이 서버의 시계와 `DOOR_KEY`로 만들어요.
    pub door: Option<Arc<FakeDoor>>,
    /// 미리 만든 시험 시계. 주면 그 시계를 그대로 쓰고 `now_ms`는 보지 않아요.
    pub clock: Option<Arc<TestClock>>,
    /// 서버 로그를 보낼 곳. `None`이면 메모리 로그(`TestServer::log`)를 만들어요.
    pub log: Option<Arc<Log>>,
    /// 미리 만든 가짜 윈도우. `None`이면 새로 만들어요(모두 모름, 스마트 앱 컨트롤 `"unknown"`).
    pub win: Option<Arc<FakeWin>>,
    /// 미리 만든 가짜 바깥 HTTP(판매 ①). `None`이면 빈 것을 만들어요(모든 주소 404).
    pub sales_web: Option<Arc<FakeWeb>>,
    /// 프로그램 폴더(계획 3a의 `current`·`versions/`·`staging/`). `None`이면 없어요.
    pub program_dir: Option<PathBuf>,
    /// 설치 화면(47181)도 `127.0.0.1:0`에서 띄워요(`TestServer::setup_base`).
    pub setup: bool,
    /// 뒤의 일 시계(`ops::tick::start`)도 켜요. 처음 값은 거짓이고 시험은 `TestServer::tick`을 바로 불러요.
    pub ops_jobs: bool,
}

impl Default for Opts {
    fn default() -> Self {
        Opts {
            now_ms: T0,
            timing: Timing {
                startup_gate: Duration::from_millis(300),
                hello_retry: Duration::from_millis(200),
                forms_gap: Duration::ZERO,
                ..Timing::default()
            },
            data_dir: None,
            world: true,
            jobs: true,
            wait_gate: true,
            door: None,
            clock: None,
            log: None,
            win: None,
            sales_web: None,
            program_dir: None,
            setup: false,
            ops_jobs: false,
        }
    }
}

/// 떠 있는 시험용 서버. 놓으면(`Drop`) 서버를 끄고 DB를 닫은 뒤 임시 폴더를 지워요.
pub struct TestServer {
    /// `http://127.0.0.1:<포트>`
    pub base: String,
    pub state: St,
    pub clock: Arc<TestClock>,
    pub door: Arc<FakeDoor>,
    pub disk: Arc<FakeDisk>,
    pub log: Arc<Log>,
    pub win: Arc<FakeWin>,
    /// 가짜 바깥 HTTP(판매 ①: 제로노트·그림).
    pub sales_web: Arc<FakeWeb>,
    /// 설치 화면 주소 `http://127.0.0.1:<포트>`(`Opts.setup`일 때만).
    pub setup_base: Option<String>,
    setup: bool,
    timing: Timing,
    jobs: bool,
    ops_jobs: bool,
    wait_gate: bool,
    program_dir: Option<PathBuf>,
    runtime: Handle,
    stop: Option<oneshot::Sender<()>>,
    thread: Option<JoinHandle<()>>,
    /// 맨 뒤에 둬요: 서버를 끄고 DB를 닫은 다음에 지워져야 해요(윈도우는 열린 파일을 못 지워요).
    temp: Option<tempfile::TempDir>,
}

/// 서버를 띄울 때 넘기는 것들. 다시 켤 때도 같은 것을 넘겨요.
struct Pieces {
    clock: Arc<TestClock>,
    door: Arc<FakeDoor>,
    disk: Arc<FakeDisk>,
    log: Arc<Log>,
    win: Arc<FakeWin>,
    sales_web: Arc<FakeWeb>,
    program_dir: Option<PathBuf>,
    setup: bool,
    timing: Timing,
    jobs: bool,
    ops_jobs: bool,
    wait_gate: bool,
    data_dir: PathBuf,
    temp: Option<tempfile::TempDir>,
}

/// 서버 스레드가 켠 뒤 알려 주는 것(상태, 듣는 주소, 런타임 손잡이). 못 켜면 까닭 글이에요.
type Ready = Result<(St, SocketAddr, Option<SocketAddr>, Handle), String>;

impl TestServer {
    /// 기본 선택으로 띄워요.
    pub fn start() -> TestServer {
        TestServer::start_with(Opts::default())
    }

    pub fn start_with(o: Opts) -> TestServer {
        let clock = o.clock.unwrap_or_else(|| TestClock::at(o.now_ms));
        let door = o
            .door
            .unwrap_or_else(|| FakeDoor::new(clock.clone(), DOOR_KEY));
        let (data_dir, temp) = match o.data_dir {
            Some(dir) => (dir, None),
            None => {
                let temp = temp_dir();
                (temp.path().to_path_buf(), Some(temp))
            }
        };
        let pieces = Pieces {
            clock,
            door,
            disk: FakeDisk::with(DISK_START),
            log: o.log.unwrap_or_else(Log::memory),
            win: o.win.unwrap_or_else(FakeWin::new),
            sales_web: o.sales_web.unwrap_or_else(FakeWeb::new),
            program_dir: o.program_dir,
            setup: o.setup,
            timing: o.timing,
            jobs: o.jobs,
            ops_jobs: o.ops_jobs,
            wait_gate: o.wait_gate,
            data_dir,
            temp,
        };
        launch(pieces, o.world)
    }

    /// 서버와 DB를 닫고 같은 데이터 폴더·시계·가짜 입구(그리고 같은 가짜 디스크·로그·가짜 윈도우·프로그램
    /// 폴더)로 다시 띄워요.
    /// 기본 세상은 다시 넣지 않아요. 포트는 새로 받아요. `jobs`·`wait_gate`는 처음 켤 때의 것을 그대로 써요.
    pub fn restart(mut self) -> TestServer {
        self.shutdown();
        let pieces = Pieces {
            clock: Arc::clone(&self.clock),
            door: Arc::clone(&self.door),
            disk: Arc::clone(&self.disk),
            log: Arc::clone(&self.log),
            win: Arc::clone(&self.win),
            sales_web: Arc::clone(&self.sales_web),
            program_dir: self.program_dir.clone(),
            setup: self.setup,
            timing: self.timing,
            jobs: self.jobs,
            ops_jobs: self.ops_jobs,
            wait_gate: self.wait_gate,
            data_dir: self.state.cfg.data_dir.clone(),
            temp: self.temp.take(),
        };
        launch(pieces, false)
    }

    /// 옛 백업으로 되살린 DB를 흉내 낸 새 서버: 새 임시 폴더의 새 DB에 이 서버의 `settings`(영수증 열쇠 포함.
    /// `epoch`만 새 값)·`places`·`place_alias`·`suppliers`를 같은 번호로 옮겨 넣고 띄워요. 묶음·폰·기기·열쇠는
    /// 없어요. 가짜 입구와 시계는 같이 쓰고, 기한·`jobs`·`wait_gate`도 이 서버의 것을 써요.
    pub fn restored_copy(&self) -> TestServer {
        let temp = temp_dir();
        let data_dir = temp.path().to_path_buf();
        let db_path = ServerConfig::new(data_dir.clone()).db_path();
        // 표와 처음 설정을 만들고 닫은 뒤 옮겨 넣어요. 켤 때 읽는 설정 사본이 옮긴 값이 돼요.
        Db::open(&db_path, Log::memory())
            .unwrap_or_else(|e| panic!("되살릴 DB를 만들지 못했어요: {e:?}"))
            .close();
        copy_restored(&db_path, &self.state.cfg.db_path())
            .unwrap_or_else(|e| panic!("되살릴 DB에 옮겨 넣지 못했어요: {e}"));
        let pieces = Pieces {
            clock: Arc::clone(&self.clock),
            door: Arc::clone(&self.door),
            disk: FakeDisk::with(DISK_START),
            log: Log::memory(),
            win: Arc::clone(&self.win),
            sales_web: Arc::clone(&self.sales_web),
            program_dir: None,
            setup: self.setup,
            timing: self.timing,
            jobs: self.jobs,
            ops_jobs: self.ops_jobs,
            wait_gate: self.wait_gate,
            data_dir,
            temp: Some(temp),
        };
        launch(pieces, false)
    }

    /// 설치 화면(47181) 손님: `setup_base`에 `Origin: <setup_base>`를 단 손님(`Opts.setup`이 아니면 시험이 멈춰요).
    pub fn setup(&self) -> Http {
        let base = self
            .setup_base
            .clone()
            .unwrap_or_else(|| panic!("설치 화면 없이 띄운 시험 서버예요(Opts.setup)"));
        Http::new(&base).with_header("Origin", &base)
    }

    /// `update_keys()`로 서명한 판 정보(크기·SHA-256은 `exe_gz`의 것).
    pub fn signed_update(&self, version: &str, exe_gz: &[u8]) -> Value {
        let (seed, public) = update_keys();
        let size = exe_gz.len() as u64;
        let sha256 = ids::sha256_hex(exe_gz);
        let sig = update::sign_seed(seed, public, version, size, &sha256)
            .unwrap_or_else(|e| panic!("시험 판 정보에 서명하지 못했어요: {e}"));
        update::manifest_json(version, size, &sha256, &sig)
    }

    /// 지금 `hello`를 한 번 해요(`jobs::hello_once`를 서버의 런타임에서).
    pub fn hello_now(&self) -> HelloOutcome {
        self.run(jobs::hello_once(&self.state))
    }

    /// 뒤의 일 시계를 한 번 돌려요(`ops::tick::tick`) → 이번에 한 일의 이름.
    pub fn tick(&self) -> Vec<&'static str> {
        self.run(crate::ops::tick::tick(&self.state))
    }

    /// 빈칸으로 나눈 글 명령 하나를 해요(스크립트용 시험 서버가 한 줄마다 불러요). 답은 `Ok("")` 또는
    /// `Ok(<값>)`, 실패는 `Err(<까닭>)`이에요. 모르는 명령은 `unknown command: <첫 낱말>`, 인자가 틀리면
    /// `bad arguments`예요. 비밀번호는 답에도 로그에도 되풀이하지 않아요.
    pub fn command(&self, line: &str) -> Result<String, String> {
        let words: Vec<&str> = line.split_whitespace().collect();
        let Some((first, rest)) = words.split_first() else {
            return Err("bad arguments".to_string());
        };
        let done = || Ok(String::new());
        match (*first, rest) {
            ("now", []) => Ok(self.state.clock.now_ms().to_string()),
            ("clock", ["set", ms]) => {
                self.clock.set(parse_ms(ms)?);
                done()
            }
            ("clock", ["add", ms]) => {
                self.clock.add(parse_ms(ms)?);
                done()
            }
            ("door", ["mode", mode]) => {
                let mode = match *mode {
                    "normal" => FakeMode::Normal,
                    "not_active" => FakeMode::NotActive,
                    "bad_key" => FakeMode::BadKey,
                    "no_answer" => FakeMode::NoAnswer,
                    "old_deploy" => FakeMode::NonJson(DoorState::OldDeploy),
                    "access_setting" => FakeMode::NonJson(DoorState::AccessSetting),
                    "quota" => FakeMode::NonJson(DoorState::Quota),
                    _ => return Err(bad_args()),
                };
                self.door.set_mode(mode);
                done()
            }
            ("door", ["person", name, pin, home]) => {
                let home = if *home == "-" { None } else { Some(*home) };
                self.door.add_person(name, Some(pin), home);
                done()
            }
            ("door", ["set_pin", name, pin]) => {
                self.door.set_pin(name, pin);
                done()
            }
            ("door", ["remove", name]) => {
                self.door.remove_person(name);
                done()
            }
            ("door", ["clock_in", name, date]) => {
                self.door.clock_in(name, date, None);
                done()
            }
            ("door", ["clock_in", name, date, store]) => {
                self.door.clock_in(name, date, Some(store));
                done()
            }
            ("door", ["clock_out", name, date]) => {
                self.door.clock_out(name, date);
                done()
            }
            ("hello", []) => Ok(match self.hello_now() {
                HelloOutcome::Ok => "ok",
                HelloOutcome::NotActive => "not_active",
                HelloOutcome::Down => "down",
            }
            .to_string()),
            ("mode", ["moving", on]) => {
                self.state.mode.set_moving(parse_on(on)?);
                done()
            }
            ("mode", ["clock_wrong", on]) => {
                self.state.mode.set_clock_wrong(parse_on(on)?);
                done()
            }
            ("disk", [bytes]) => {
                self.disk.set(bytes.parse().map_err(|_| bad_args())?);
                done()
            }
            ("seed", ["office", name]) => {
                seed::office(self, &[name]);
                done()
            }
            ("seed", ["model", model_name, colour, gtin]) => {
                let id = seed::model(self, model_name, colour, None, None);
                seed::model_key(self, "gtin", gtin, id);
                Ok(id.to_string())
            }
            ("seed", ["pc_demo"]) => self.seed_pc_demo(),
            ("seed", ["stage2_demo"]) => self.seed_stage2_demo(),
            ("seed", ["sales_demo"]) => self.seed_sales_demo(),
            ("seed", ["slips_demo"]) => self.seed_slips_demo(),
            ("seed", ["forms_demo"]) => self.seed_forms_demo(),
            // 판매 ④ e2e: 지어낸 단가표 파일(`price::fixture::price_book`)을 그 경로에 써요.
            // 계획 C 클라이언트 시험: 지어낸 단가표를 지금 판으로 넣어요(PC로 올린 것과 같아요).
            ("price", ["demo"]) => self.price_demo(),
            ("price", ["book", path]) => {
                std::fs::write(path, crate::price::fixture::price_book(None))
                    .map_err(|e| format!("write {e}"))?;
                done()
            }
            ("forms", ["bg_drop", n]) => {
                let n: usize = n.parse().map_err(|_| bad_args())?;
                self.forms_bg_drop(n)
            }
            ("work", ["today", name, store]) => {
                self.work_today(name, store);
                done()
            }
            ("ledger", ["rows"]) => {
                serde_json::to_string(&self.door.ledger_rows()).map_err(|e| format!("json {e}"))
            }
            ("ledger", ["fail", code, n]) => {
                let n: usize = n.parse().map_err(|_| "bad arguments".to_string())?;
                self.door.ledger_fail(code, n);
                done()
            }
            ("ledger", ["heads", "full"]) => {
                self.door.set_ledger(&demo_ledger_heads(None), &[]);
                done()
            }
            ("ledger", ["heads", "drop", name]) => {
                self.door.set_ledger(&demo_ledger_heads(Some(*name)), &[]);
                done()
            }
            ("ledger", ["vault_conflict"]) => {
                // 입구에 옛 열쇠가 남은 것처럼: 다른 열쇠를 두고 맡긴 표시를 지운 뒤 맡기기를 한 번 해요.
                use base64::Engine as _;
                let other = base64::engine::general_purpose::STANDARD.encode([7u8; 32]);
                self.door.set_vault(Some(other));
                self.write(|tx| {
                    tx.execute(
                        "DELETE FROM local_kv WHERE key = ?1",
                        [crate::slip::lock::ESCROW_KV],
                    )
                })
                .map_err(|e| format!("db {e}"))?;
                self.run(crate::slip::escrow(&self.state));
                Ok(if self.state.slip.escrow_failed() {
                    "failed"
                } else {
                    "not_failed"
                }
                .to_string())
            }
            ("ledger", ["vault_conflict_left"]) => {
                // `vault_conflict`가 둔 다른 열쇠가 입구에 그대로 있는지(바꿔 맡기기 물음에 [아니요]를 눌렀을 때).
                use base64::Engine as _;
                let other = base64::engine::general_purpose::STANDARD.encode([7u8; 32]);
                Ok(if self.door.vault().as_deref() == Some(other.as_str()) {
                    "yes"
                } else {
                    "no"
                }
                .to_string())
            }
            ("ledger", ["lists", "demo"]) => {
                self.door.set_ledger_lists(demo_ledger_lists());
                done()
            }
            ("slips", ["count"]) => self
                .read(|c| c.query_row("SELECT COUNT(*) FROM slips", [], |r| r.get::<_, i64>(0)))
                .map(|n| n.to_string())
                .map_err(|e| format!("db {e}")),
            ("sales", ["bump", car, won]) => {
                if !crate::sales::CARS.contains(car) {
                    return Err(bad_args());
                }
                let won: i64 = won.parse().map_err(|_| bad_args())?;
                zn::bump_support(&self.sales_web, SALES_DEMO_BASE, car, won);
                self.sales_fetch_wait()
            }
            ("seed", ["batches", n]) => {
                let n: usize = n.parse().map_err(|_| bad_args())?;
                if !(1..=SEED_BATCHES_MAX).contains(&n) {
                    return Err(bad_args());
                }
                self.seed_batches(n)
            }
            // 점검 STOCK-1 화면 시험: 그 번호의 폰을 [확인] 전에 팔린 것(나감 · 판매, 확인 표시 없음)으로 바꿔요.
            ("seed", ["sold", number]) => {
                let found = self.read(|c| {
                    c.query_row(
                        "SELECT EXISTS(SELECT 1 FROM units WHERE number = ?1)",
                        [number],
                        |r| r.get::<_, bool>(0),
                    )
                });
                if !matches!(found, Ok(true)) {
                    return Err(bad_args());
                }
                seed::mark_out(self, number, "sale", false);
                done()
            }
            ("pc", ["public_url"]) => {
                let _ = self.pc();
                Ok(self.base.clone())
            }
            ("pc", ["pending"]) => match self.read(|c| {
                c.query_row(
                    "SELECT MAX(device_id) FROM devices WHERE kind = 'pc' AND state = 'pending'",
                    [],
                    |r| r.get::<_, Option<i64>>(0),
                )
            }) {
                Ok(Some(id)) => Ok(id.to_string()),
                Ok(None) => Err("none".to_string()),
                Err(e) => Err(format!("db {e}")),
            },
            ("devices", []) => Ok(self.devices_json()),
            ("device", [action, id]) => {
                let id: i64 = id.parse().map_err(|_| bad_args())?;
                let now = self.state.clock.now_ms();
                let admin = Actor {
                    name: Some("관리자".to_string()),
                    gen: None,
                    role: Role::Admin,
                    display: Some("관리자".to_string()),
                    device_id: None,
                };
                let result = match *action {
                    "approve" => self
                        .write(|tx| devices::approve(tx, id, &admin, now))
                        .map(|_| ()),
                    "reject" => self.write(|tx| devices::reject(tx, id, &admin, now)),
                    "release" => self.write(|tx| devices::release(tx, id, &admin, now)),
                    "share" => self.write(|tx| devices::share(tx, id, &admin, now)),
                    _ => return Err(bad_args()),
                };
                result
                    .map(|_| String::new())
                    .map_err(|e| e.code.to_string())
            }
            ("batch", [action, batch_id, reason @ ..]) => {
                let arrow = match *action {
                    "confirm" => Arrow::Confirm,
                    "reject" => Arrow::RejectBatch,
                    _ => return Err(bad_args()),
                };
                let reason = if reason.is_empty() {
                    None
                } else {
                    Some(reason.join(" "))
                };
                let now = self.state.clock.now_ms();
                let office = Actor {
                    name: Some("박시험".to_string()),
                    gen: None,
                    role: Role::Office,
                    display: Some("박시험".to_string()),
                    device_id: None,
                };
                self.write(|tx| {
                    arrows::apply(tx, batch_id, None, arrow, &office, reason.as_deref(), now)
                })
                .map(|_| String::new())
                .map_err(|e| e.code.to_string())
            }
            ("sweep_test", []) => self
                .run(jobs::sweep_test_batches(&self.state))
                .map(|n| n.to_string())
                .map_err(|e| e.code.to_string()),
            (
                "clock" | "door" | "mode" | "disk" | "seed" | "device" | "batch" | "now" | "hello"
                | "devices" | "sweep_test" | "pc" | "sales" | "forms",
                _,
            ) => Err(bad_args()),
            _ => Err(format!("unknown command: {first}")),
        }
    }

    /// `seed batches <n>`: 긴 목록을 보려고 `창동`에 폰 하나씩 든 확인 대기 묶음 n개를 넣고 n을 돌려줘요. 번호는
    /// 지어낸 `000…`이고, 지금 폰 번호들과 겹치지 않게 가장 큰 `unit_id` 뒤로 이어요.
    fn seed_batches(&self, n: usize) -> Result<String, String> {
        let last: i64 = self
            .read(|c| {
                c.query_row("SELECT COALESCE(MAX(unit_id), 0) FROM units", [], |r| {
                    r.get(0)
                })
            })
            .map_err(|e| format!("db {e}"))?;
        let in_date = crate::clock::kst_date(self.state.clock.now_ms());
        for i in 0..n {
            let number = format!("{:07}", 1000 + last + i as i64);
            seed::batch(
                self,
                "창동",
                "pending",
                &[("samsung", &number, None)],
                &in_date,
            );
        }
        Ok(n.to_string())
    }

    /// `seed sales_demo`(판매 ① 계획 3C): 제로노트 주소를 지어낸 `https://zn.example.com`으로 두고 `zn::world(…, 4)`,
    /// SKT 같은 기종 두 용량(`zn::cap_pair`, 화면 U2), 상세 답(`zn::details`), 관리 값 `xdev`에 나쁜 펫네임 한 줄(화면이 글자로만 그리는지 보려는 시험 값)과 `set`의
    /// `새 항목 보이기`를 모두 `Y`로 넣은 뒤 받기 한 번을 끝까지 기다려 자료 판 번호를 돌려줘요.
    fn seed_sales_demo(&self) -> Result<String, String> {
        zn::world(&self.sales_web, SALES_DEMO_BASE, 4);
        zn::cap_pair(&self.sales_web, SALES_DEMO_BASE);
        zn::details(&self.sales_web, SALES_DEMO_BASE);
        let now = self.state.clock.now_ms();
        let (_, admin) = self
            .read(crate::sales::store::admin_all)
            .map_err(|e| format!("db {e}"))?;
        let mut set = admin.get("set").cloned().unwrap_or_else(|| json!({}));
        set["새 항목 보이기"] = json!({ "SKT": "Y", "KT": "Y", "LGUPLUS": "Y" });
        let xdev = json!([[
            "KT",
            "5G",
            "삼성",
            "<img src=x onerror=window.__gp_pwned=6>폰",
            "SM-X999N",
            990000,
            "2026-01-02"
        ]]);
        self.write(|tx| crate::sales::store::source_put(tx, SALES_DEMO_BASE, now))
            .map_err(|e| format!("db {e}"))?;
        self.write(|tx| {
            crate::sales::store::admin_put(tx, "set", &set, now)?;
            crate::sales::store::admin_put(tx, "xdev", &xdev, now)
        })
        .map_err(|e| e.code.to_string())?;
        self.sales_fetch_wait()
    }

    /// 받기 한 번을 시작해 끝까지 기다리고(30초까지), 지어낸 세상의 그림 주소에 1×1 PNG를 등록한 뒤 지금 자료 판
    /// 번호를 돌려줘요. 시험 서버는 뒤의 일 시계가 꺼져 있어 받기는 이 명령들만 시작해요.
    fn sales_fetch_wait(&self) -> Result<String, String> {
        use crate::sales::fetch::{self, Why};
        let (run, _) = self
            .run(async { fetch::start(&self.state, "auto", Why::Daily) })
            .map_err(|e| e.code.to_string())?;
        let until = Instant::now() + Duration::from_secs(30);
        while self
            .state
            .sales
            .running
            .lock()
            .map(|r| r.is_some())
            .unwrap_or(false)
        {
            if Instant::now() > until {
                return Err(format!("sales fetch {run} still running"));
            }
            thread::sleep(Duration::from_millis(5));
        }
        let urls: Vec<String> = self
            .read(|c| -> rusqlite::Result<Vec<String>> {
                let mut st = c.prepare("SELECT url FROM sales_images")?;
                let rows = st.query_map([], |r| r.get::<_, String>(0))?;
                rows.collect()
            })
            .map_err(|e| format!("db {e}"))?;
        for url in urls {
            if self.sales_web.answer_of(&url).is_none() {
                self.sales_web.answer_bytes(&url, PNG_1X1.to_vec());
            }
        }
        match self.read(crate::sales::store::latest_ok) {
            Ok(Some(id)) => Ok(id.to_string()),
            Ok(None) => Err(format!("sales fetch {run} failed")),
            Err(e) => Err(format!("db {e}")),
        }
    }

    /// `seed forms_demo`(판매 ③ 계획 B e2e): 제로노트 주소를 `https://zn.example.com`으로 두고, 시험 위치표
    /// (`pc/test/forms-kit.json`)의 그림 경로마다 지어낸 서식지 바탕(`demo_form_png`)을 가짜 웹에 등록한 뒤 위치표를
    /// 넣고 미리 받기가 끝날 때까지 기다려요(30초). 모든 매장의 전화 `02-000-0000`, 대리점 `SK|AB`가 있으면 그
    /// 서식지 이름 `에이비`도 넣어요. 답은 받아 둔 그림 수. 다시 해도 같아요.
    fn seed_forms_demo(&self) -> Result<String, String> {
        let info =
            crate::forms::kit::check(FORMS_DEMO_KIT).map_err(|f| format!("kit {}", f.msg))?;
        let png = demo_form_png();
        for path in info.bgs.keys() {
            let url = format!("{SALES_DEMO_BASE}/{path}");
            self.sales_web.pass(&url);
            self.sales_web.answer_bytes(&url, png.to_vec());
        }
        let now = self.state.clock.now_ms();
        self.write(|tx| {
            crate::sales::store::source_put(tx, SALES_DEMO_BASE, now)?;
            crate::forms::store::kit_put(tx, FORMS_DEMO_KIT, &info, "관리자", now)
        })
        .map_err(|e| format!("db {e}"))?;
        self.write(|tx| {
            let stores: Vec<Value> = crate::slip::store::active_places(tx)?
                .iter()
                .map(|p| json!({"place_id": p["place_id"], "phone": FORMS_DEMO_PHONE}))
                .collect();
            let has_ab = crate::slip::names::agencies(tx)?
                .get("SK")
                .is_some_and(|l| l.iter().any(|n| n == "AB"));
            let mut body = json!({ "stores": stores });
            if has_ab {
                body["agencies"] = json!({"SK": [{"name": "AB", "form": "에이비"}]});
            }
            crate::forms::store::conf_put(tx, &body, now).map(|_| ())
        })
        .map_err(|e| e.code.to_string())?;
        crate::forms::store::forget(&self.state);
        self.run(async { crate::forms::bg::start_prefetch(&self.state) });
        let until = Instant::now() + FORMS_WAIT;
        while self.state.forms.fetching.load(Ordering::SeqCst) {
            if Instant::now() > until {
                return Err("forms prefetch still running".to_string());
            }
            thread::sleep(Duration::from_millis(5));
        }
        let dir = &self.state.cfg.data_dir;
        let have = info
            .ids
            .iter()
            .filter(|id| crate::forms::bg::bg_path(dir, id).is_file())
            .count();
        Ok(have.to_string())
    }

    /// `forms bg_drop <n>`: 지금 위치표의 경로 차례 `n`번째 그림을 가짜 웹에서 늘 404로 바꾸고, 받아 둔 파일과
    /// 실패 기억을 지워요(계획 B '못 받은 그림' e2e). 답은 `ok`.
    fn forms_bg_drop(&self, n: usize) -> Result<String, String> {
        let info = self
            .run(crate::forms::store::loaded(&self.state))
            .map_err(|e| e.code.to_string())?
            .ok_or_else(|| "no kit".to_string())?;
        let (path, id) = info.bgs.iter().nth(n).ok_or_else(bad_args)?;
        self.sales_web.fail(
            &format!("{SALES_DEMO_BASE}/{path}"),
            crate::sales::web::WebErr::Status(404),
        );
        let file = crate::forms::bg::bg_path(&self.state.cfg.data_dir, id);
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("remove {e}")),
        }
        self.state.forms.img.forget_fail(id);
        Ok("ok".to_string())
    }

    /// 판매 ④ 계획 C 클라이언트 시험: 지어낸 단가표(`price::fixture::price_book`)를 읽어 지금 판으로 넣어요.
    fn price_demo(&self) -> Result<String, String> {
        let bytes = crate::price::fixture::price_book(None);
        let book = crate::price::parse::parse_book(&bytes).map_err(|e| format!("parse {e:?}"))?;
        let now = self.state.clock.now_ms();
        let meta = crate::price::store::NewMeta {
            by_display: "관리자".to_string(),
            file_name: "가상 단가표.xlsm".to_string(),
            file_size: bytes.len() as i64,
            file_sha256: ids::sha256_hex(&bytes),
        };
        let id = self
            .write(|tx| crate::price::store::insert(tx, &book, &meta, now))
            .map_err(|e| format!("write {e}"))?;
        Ok(id.to_string())
    }

    /// 판매 ② 접수 e2e: 가짜 장부 연결(순번·줄 + 약속 1-3 칸), 대리점 SK|AB·KT|CD·LG|EF, 판매루트 둘, 명단 사본
    /// (직원가·김시험, 소속은 가짜 입구와 같은 다산), 창동 재고 한 대(0000777, 다른 매장 재고 줄을 보려고).
    fn seed_slips_demo(&self) -> Result<String, String> {
        self.door.set_ledger(&demo_ledger_heads(None), &[]);
        let now = self.state.clock.now_ms();
        let roster = json!({
            "at": now,
            "staff": [
                {"name": "직원가", "home_store": "다산", "test": false, "gen": "e1", "dup": false},
                {"name": "김시험", "home_store": "다산", "test": false, "gen": "e2", "dup": false}
            ],
            "stores": ["다산", "창동"]
        });
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        self.write(|tx| {
            crate::slip::names::put_kind(
                tx,
                "agency",
                &[pair("SK|AB", "AB"), pair("KT|CD", "CD"), pair("LG|EF", "EF")],
                now,
            )?;
            crate::slip::names::put_kind(
                tx,
                "route",
                &[pair("기존고객", "기존고객"), pair("지인소개", "지인소개")],
                now,
            )?;
            tx.execute(
                "INSERT INTO local_kv(key, value, updated_at) VALUES ('roster', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![roster.to_string(), now],
            )?;
            Ok(())
        })
        .map_err(|e: rusqlite::Error| format!("db {e}"))?;
        seed::batch(
            self,
            "창동",
            "stock",
            &[("samsung", "0000777", None)],
            "2026-12-18",
        );
        Ok(String::new())
    }

    /// `seed pc_demo`(PC 끝에서 끝 시험의 세상): 모델 `SM-A175N_128G`/`그레이`(펫네임에 나쁜 글, 출고가 319000)와
    /// 열쇠 `gtin` `8800000000015`, 나쁜 글 이름의 거래처(`release_price`), `김시험`이 오늘 `창동`에서 출근해 앱으로
    /// 등록한 묶음 하나(비고·대수 까닭에 나쁜 글, 알린 대수 4, 폰 셋)를 넣고 묶음 번호를 돌려줘요. 나쁜 글은 화면이
    /// 글자 그대로 그리는지 보려는 시험 값이에요.
    fn seed_pc_demo(&self) -> Result<String, String> {
        let model = seed::model(
            self,
            "SM-A175N_128G",
            "그레이",
            Some("128GB"),
            Some("<b>펫</b> A17"),
        );
        self.write(|tx| {
            tx.execute(
                "UPDATE model_names SET release_price = 319000
                 WHERE model_name_id = (SELECT model_name_id FROM models WHERE model_id = ?1)",
                [model],
            )
        })
        .map_err(|e| format!("db {e}"))?;
        seed::model_key(self, "gtin", "8800000000015", model);
        let supplier = seed::supplier(self, "<img src=x onerror=window.__gp_pwned=1>거래처", None);
        self.work_today("김시험", "창동");
        let r = self.login_on(PC_DEMO_INSTALL, "김시험", "0420", None);
        let token = match r.json()["token"].as_str() {
            Some(token) => token.to_string(),
            None => return Err(format!("login {}", r.code())),
        };
        let gtin = |mut u: Value, g: &str| {
            u["gtin"] = json!(g);
            u
        };
        let mut second = gtin(body::unit_auto("0000002"), "8800000000022");
        second["app_model"] =
            json!({"model": "<b>굵게</b> 갤럭시", "colour": "그레이", "capacity": "128GB"});
        let units = vec![
            gtin(body::unit_auto("0000001"), "8800000000015"),
            second,
            gtin(body::unit_auto("0000003"), "8800000000015"),
        ];
        let batch_id = crate::ids::new_uuid_v4();
        let mut b = body::batch(&batch_id, supplier, units);
        b["registered_at"] = json!(self.state.clock.now_ms());
        b["note"] = json!("<script>window.__gp_pwned=2</script>");
        b["declared_count"] = json!(4);
        b["count_reason"] = json!("<img src=x onerror=window.__gp_pwned=3>사유");
        let r = self.http().with_token(&token).post("/api/v1/batches", &b);
        if r.status != 200 {
            return Err(format!("register {}", r.code()));
        }
        Ok(batch_id)
    }

    /// 그 설치 번호로 로그인해 열쇠를 돌려줘요(시험 세상 넣기용: 안 되면 `Err("login <코드>")`).
    fn demo_token(&self, install_id: &str, name: &str, pin: &str) -> Result<String, String> {
        let r = self.login_on(install_id, name, pin, None);
        match (r.status, r.json()["token"].as_str()) {
            (200, Some(token)) => Ok(token.to_string()),
            _ => Err(format!("login {}", r.code())),
        }
    }

    /// `seed stage2_demo`(PC 끝에서 끝 시험의 2단계 세상, `seed pc_demo`의 묶음을 확인한 뒤): 앱 주소로만 만들어요.
    /// 김시험(오늘 창동)이 `0000001`을 다산으로 보내고(비고에 나쁜 글), 이시험이 오늘 다산에서 `0000002`를
    /// 이관하고(사유에 나쁜 글), 다산 재고조사를 끝내요(찍은 번호 `0000002`·`0000009`: 찍힘 1 · 남는 것 1 ·
    /// 오는 중 1). 그보다 먼저 김시험이 창동 재고조사를 빈 찍기로 끝내고 없는 것 첫 번호를 나중에 찾았다고 알려요(화면 U4).
    /// 이동 번호를 돌려줘요.
    fn seed_stage2_demo(&self) -> Result<String, String> {
        let dasan = seed::place_id(self, "다산");
        self.work_today("김시험", "창동");
        let kim = self.demo_token(PC_DEMO_INSTALL, "김시험", "0420")?;
        // 화면 U4: 보내기 전에 김시험이 창동 재고조사를 아무것도 안 찍고 끝낸 뒤, 없는 것 첫 번호를 나중에 찾았다고 알려요.
        let chang = json!({
            "stocktake_id": crate::ids::new_uuid_v4(),
            "place_id": seed::place_id(self, "창동"),
            "supplier_id": null,
            "started_at": self.state.clock.now_ms(),
            "units": [],
        });
        let r = self
            .http()
            .with_token(&kim)
            .post("/api/v1/stocktakes", &chang);
        if r.status != 200 {
            return Err(format!("stocktake 창동 {}", r.code()));
        }
        let first = r.json()["missing"][0].clone();
        if first.is_null() {
            return Err("stocktake 창동: 없는 것이 없어요".to_string());
        }
        let found = json!({
            "stocktake_id": chang["stocktake_id"],
            "numbers": [{ "brand": first["brand"], "number": first["number"] }],
        });
        let r = self
            .http()
            .with_token(&kim)
            .post("/api/v1/stocktakes/found", &found);
        if r.status != 200 {
            return Err(format!("stocktake found {}", r.code()));
        }
        let r = self.app_action(
            &kim,
            "send",
            &["0000001"],
            json!({ "to_place_id": dasan, "note": "<img src=x onerror=window.__gp_pwned=4>비고" }),
        );
        let move_id = match (r.status, r.json()["move_id"].as_str()) {
            (200, Some(id)) => id.to_string(),
            _ => return Err(format!("send {}", r.code())),
        };
        self.work_today("이시험", "다산");
        let lee = self.demo_token(STAGE2_DEMO_INSTALL, "이시험", "1357")?;
        let r = self.app_action(
            &lee,
            "take_over",
            &["0000002"],
            json!({ "reason": "<img src=x onerror=window.__gp_pwned=5>이관" }),
        );
        if r.status != 200 {
            return Err(format!("take_over {}", r.code()));
        }
        let take = json!({
            "stocktake_id": crate::ids::new_uuid_v4(),
            "place_id": dasan,
            "supplier_id": null,
            "started_at": self.state.clock.now_ms(),
            // 새 앱처럼 번호마다 찍었는지(`read`)를 보내요(점검 MFLOWSTOCK-4: 없으면 PC에 '손입력 여부 모름'이 붙어요).
            "units": [
                { "brand": "samsung", "number": "0000002", "read": "scan" },
                { "brand": "samsung", "number": "0000009", "read": "scan" },
            ],
        });
        let r = self
            .http()
            .with_token(&lee)
            .post("/api/v1/stocktakes", &take);
        if r.status != 200 {
            return Err(format!("stocktake {}", r.code()));
        }
        Ok(move_id)
    }

    /// 기기 목록을 JSON 한 줄로(`[{"device_id","install_id","person","state","shared"}]`).
    fn devices_json(&self) -> String {
        let rows = self.read(|c| {
            let mut st = c
                .prepare(
                    "SELECT device_id, install_id, person, state, shared FROM devices
                     WHERE deleted = 0 ORDER BY device_id",
                )
                .unwrap_or_else(|e| panic!("기기 목록을 읽지 못했어요: {e}"));
            let rows = st
                .query_map([], |r| {
                    Ok(json!({
                        "device_id": r.get::<_, i64>(0)?,
                        "install_id": r.get::<_, String>(1)?,
                        "person": r.get::<_, Option<String>>(2)?,
                        "state": r.get::<_, String>(3)?,
                        "shared": r.get::<_, i64>(4)? != 0,
                    }))
                })
                .unwrap_or_else(|e| panic!("기기 목록을 읽지 못했어요: {e}"));
            rows.collect::<rusqlite::Result<Vec<Value>>>()
                .unwrap_or_else(|e| panic!("기기 목록을 읽지 못했어요: {e}"))
        });
        Value::Array(rows).to_string()
    }

    /// 이 서버로 보내는 손님(기본 머리글 `X-Gp-App-Version: 0.1.0`).
    pub fn http(&self) -> Http {
        Http::new(&self.base)
    }

    /// 서버의 런타임에서 `f`를 끝까지 돌려요(`tokio::spawn`·`spawn_blocking`도 그 런타임에 가요).
    pub fn run<F: Future>(&self, f: F) -> F::Output {
        self.runtime.block_on(f)
    }

    /// DB를 읽어요. 부를 때마다 읽기 전용 연결을 새로 열어요(서버의 `Db`를 쓰지 않아요).
    pub fn read<T>(&self, f: impl FnOnce(&Connection) -> T) -> T {
        let conn = self.connect(OpenFlags::SQLITE_OPEN_READ_ONLY);
        f(&conn)
    }

    /// 그 SQL이 표를 어떻게 찾는지(`EXPLAIN QUERY PLAN`의 글 줄들). 인자 자리는 비워 둬요.
    pub fn plan(&self, sql: &str) -> Vec<String> {
        self.read(|c| {
            let mut st = c.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))?;
            let mut rows = st.raw_query();
            let mut out = Vec::new();
            while let Some(r) = rows.next()? {
                out.push(r.get(3)?);
            }
            Ok(out)
        })
        .unwrap_or_else(|e: rusqlite::Error| panic!("물음을 살펴보지 못했어요: {e}"))
    }

    /// DB에 써요. 부를 때마다 자기 연결을 열어 `BEGIN IMMEDIATE`(서버의 쓰기를 `busy_timeout`만큼
    /// 기다려요) → `f` → `Ok`면 커밋, `Err`면 되돌려요.
    pub fn write<T, E>(&self, f: impl FnOnce(&Transaction) -> Result<T, E>) -> Result<T, E> {
        let mut conn = self.connect(OpenFlags::SQLITE_OPEN_READ_WRITE);
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .unwrap_or_else(|e| panic!("시험 DB 쓰기를 시작하지 못했어요: {e}"));
        match f(&tx) {
            Ok(value) => {
                tx.commit()
                    .unwrap_or_else(|e| panic!("시험 DB 쓰기를 마치지 못했어요: {e}"));
                Ok(value)
            }
            Err(e) => {
                let _ = tx.rollback();
                Err(e)
            }
        }
    }

    pub fn data_dir(&self) -> &Path {
        &self.state.cfg.data_dir
    }

    /// 가짜 입구에 그 사람의 오늘(서버 시계의 한국 날짜) 출근을 그 매장으로 찍어요.
    pub fn work_today(&self, name: &str, store: &str) {
        let today = crate::clock::kst_date(self.state.clock.now_ms());
        self.door.clock_in(name, &today, Some(store));
    }

    /// 새 설치 번호로 로그인해 열쇠를 돌려줘요. 바로 `ok`가 아니면(대기·실패) 시험이 실패해요.
    pub fn login(&self, name: &str, pin: &str) -> String {
        let install_id = crate::ids::new_uuid_v4();
        let r = self.login_on(&install_id, name, pin, None);
        let v = r.json();
        if r.status != 200 || v["status"] != "ok" {
            panic!(
                "{name} 로그인이 바로 되지 않았어요(상태 {}, 코드 {:?}, status {:?})",
                r.status,
                r.code(),
                v["status"].as_str()
            );
        }
        match v["token"].as_str() {
            Some(token) => token.to_string(),
            None => panic!("{name} 로그인 답에 열쇠가 없어요"),
        }
    }

    /// 앱으로 묶음 하나를 등록하고 묶음 번호를 돌려줘요: 개통실이 아니면 오늘 `창동` 출근을 찍고 → 새 설치
    /// 번호로 로그인 → 거래처 `시험거래처`의 `body::batch`(등록 시각은 서버 시계의 지금, 개통실이면 위치
    /// `본점`)를 보내요. 200이 아니면 시험이 실패해요.
    pub fn app_batch(&self, name: &str, pin: &str, units: Vec<Value>) -> String {
        let office = crate::auth::key::role_of(&self.state.settings, name) == Role::Office;
        if !office {
            self.work_today(name, "창동");
        }
        let token = self.login(name, pin);
        let batch_id = crate::ids::new_uuid_v4();
        let mut b = body::batch(&batch_id, seed::supplier_id(self, "시험거래처"), units);
        b["registered_at"] = json!(self.state.clock.now_ms());
        if office {
            b["place_id"] = json!(seed::place_id(self, "본점"));
        }
        let r = self.http().with_token(&token).post("/api/v1/batches", &b);
        if r.status != 200 {
            panic!(
                "{name}의 묶음 등록이 되지 않았어요(상태 {}, 코드 {:?})",
                r.status,
                r.code()
            );
        }
        batch_id
    }

    /// 일 본문(`POST /api/v1/actions`, 2단계 약속 2-3): 새 일 번호, `done_at` = 서버 시계의 지금, 차이 0, 갤럭시
    /// 번호들. 나머지 칸은 `null`이고 `extra`(객체)의 칸이 덮어써요.
    pub fn action_body(&self, kind: &str, numbers: &[&str], extra: Value) -> Value {
        let units: Vec<Value> = numbers
            .iter()
            .map(|n| json!({ "brand": "samsung", "number": n }))
            .collect();
        let mut b = json!({
            "action_id": crate::ids::new_uuid_v4(),
            "kind": kind,
            "units": units,
            "to_place_id": null,
            "reason": null,
            "note": null,
            "place_id": null,
            "place_reason": null,
            "done_at": self.state.clock.now_ms(),
            "clock_offset_ms": 0,
            "seen_place_id": null,
            "receipt": null,
        });
        if let (Some(o), Value::Object(e)) = (b.as_object_mut(), extra) {
            for (k, v) in e {
                o.insert(k, v);
            }
        }
        b
    }

    /// 그 열쇠로 `action_body`를 보내요.
    pub fn app_action(&self, token: &str, kind: &str, numbers: &[&str], extra: Value) -> Resp {
        self.http()
            .with_token(token)
            .post("/api/v1/actions", &self.action_body(kind, numbers, extra))
    }

    /// 그 설치 번호로 `POST /api/v1/login`을 보내요(`device_model`은 `null`).
    pub fn login_on(
        &self,
        install_id: &str,
        name: &str,
        pin: &str,
        batch_id: Option<&str>,
    ) -> Resp {
        self.http().post(
            "/api/v1/login",
            &json!({
                "name": name,
                "pin": pin,
                "install_id": install_id,
                "device_model": null,
                "batch_id": batch_id,
            }),
        )
    }

    /// PC 손님: 서버의 공개 주소(`public_url`)가 이 서버의 주소가 아니면 그것으로 바꾸고(설정 사본도 다시 읽어요)
    /// `Origin: <주소>`를 단 손님을 돌려줘요. 쿠키는 없어요.
    pub fn pc(&self) -> Http {
        if self.state.settings.public_url().as_deref() != Some(self.base.as_str()) {
            let base = self.base.clone();
            self.write(|tx| settings::set_json(tx, "public_url", &json!(base)))
                .unwrap_or_else(|e| panic!("공개 주소를 넣지 못했어요: {e}"));
            self.state
                .settings
                .reload_sync(&self.state.db)
                .unwrap_or_else(|e| panic!("설정을 다시 읽지 못했어요: {}", e.message));
        }
        Http::new(&self.base).with_header("Origin", &self.base)
    }

    /// 개통실로 로그인한 PC 손님: 승인된 PC 기기 줄(새 브라우저 번호, 주인 = 이름)과 PC 세션(역할 `office`,
    /// 가짜 입구의 소속·세대 값)을 바로 넣고 두 쿠키를 단 `pc()` 손님이에요. 입구에도 `office_names`에도 묻지 않아요.
    pub fn pc_office(&self, name: &str) -> Http {
        let (home_store, gen) = self
            .door
            .who(name)
            .unwrap_or_else(|| panic!("가짜 입구에 {name}이(가) 한 사람으로 없어요"));
        self.pc_session(name, Role::Office, Some(&gen), home_store.as_deref())
    }

    /// 직원으로 로그인한 PC 손님(역할 `staff`, 판매 ① 약속 4장). 길은 `pc_office`와 같아요.
    pub fn pc_staff(&self, name: &str) -> Http {
        let (home_store, gen) = self
            .door
            .who(name)
            .unwrap_or_else(|| panic!("가짜 입구에 {name}이(가) 한 사람으로 없어요"));
        self.pc_session(name, Role::Staff, Some(&gen), home_store.as_deref())
    }

    /// 관리자로 로그인한 PC 손님(이름 `관리자`, 세대 값 없음). 길은 `pc_office`와 같아요.
    pub fn pc_admin(&self) -> Http {
        self.pc_session("관리자", Role::Admin, None, None)
    }

    fn pc_session(
        &self,
        name: &str,
        role: Role,
        gen: Option<&str>,
        home_store: Option<&str>,
    ) -> Http {
        let pc = self.pc();
        let bid = crate::ids::new_uuid_v4();
        let now = self.state.clock.now_ms();
        let token = self
            .write(|tx| {
                tx.execute(
                    "INSERT INTO devices(kind, install_id, person, state, first_seen_at, last_seen_at,
                         approved_by)
                     VALUES ('pc', ?1, ?2, 'approved', ?3, ?3, '관리자')",
                    params![bid, name, now],
                )?;
                let device_id = tx.last_insert_rowid();
                crate::pc::session::issue_pc_session(
                    tx, device_id, role, name, gen, home_store, false, now,
                )
                .map(|(token, _)| token)
            })
            .unwrap_or_else(|e: rusqlite::Error| panic!("PC 세션을 넣지 못했어요: {e}"));
        pc.with_cookie(&format!("__Host-gp_pc={token}; __Host-gp_bid={bid}"))
    }

    /// 답한 뒤 보내는 중인 알림(`state.pending_alerts`)이 0이 될 때까지 길어야 3초 기다려요.
    pub fn settle_alerts(&self) {
        let until = Instant::now() + SETTLE_MAX;
        while self.state.pending_alerts.load(Ordering::SeqCst) > 0 && Instant::now() < until {
            thread::sleep(Duration::from_millis(5));
        }
    }

    /// 보내는 중인 알림이 끝나기를 기다린 뒤(`settle_alerts`) 시계를 `d`만큼 옮겨요. 알림을 보내는 요청 바로 뒤에
    /// 시계를 옮기는 시험은 `clock.add` 대신 이것을 써요(알림의 답이 옮긴 뒤에 오면 서버 시계의 구글 차이가
    /// 옮긴 만큼으로 잡혀요).
    pub fn advance(&self, d: Duration) {
        self.settle_alerts();
        let ms = i64::try_from(d.as_millis()).expect("옮길 시간이 너무 길어요");
        self.clock.add(ms);
    }

    /// 문이 열리고, 뒤의 일을 켰으면 첫 하루 명단까지 마칠 때까지 기다려요(첫 명단이 시험 몸통과 겹쳐 시험이
    /// 만든 열쇠를 끊는 일이 없게요). 명단은 문이 열린 뒤 뒤에서 부르는 기한 안에 끝나니 길어야 `startup_gate` +
    /// `door_background_deadline` + 2초 기다리고, 그래도 못 마쳤으면 조용히 돌려주지 않고 시험을 멈춰요(돌려주면
    /// 뒤의 시험이 가끔 깨져요). 뒤의 일이 없으면 문은 이미 열려 있고 길어야 `startup_gate` + 1초예요.
    fn wait_for_gate(&self) {
        let limit = if self.jobs {
            self.timing.startup_gate + self.timing.door_background_deadline + ROSTER_SLACK
        } else {
            self.timing.startup_gate + GATE_SLACK
        };
        let until = Instant::now() + limit;
        let rostered = || self.state.roster_tries.load(Ordering::SeqCst) >= 1;
        let ready = || self.state.mode.gate_open() && (!self.jobs || rostered());
        while !ready() && Instant::now() < until {
            thread::sleep(Duration::from_millis(5));
        }
        if self.jobs && !rostered() {
            panic!(
                "시험 서버의 첫 하루 명단이 {limit:?} 안에 끝나지 않았어요(startup_gate + 뒤에서 부르는 기한 + 2초). \
                 입구의 명단 지연을 줄이거나 wait_gate: false로 켜 주세요"
            );
        }
    }

    /// `cfg.db_path()`에 `Db`와 같은 PRAGMA로 자기 연결을 열어요.
    fn connect(&self, flags: OpenFlags) -> Connection {
        let conn = Connection::open_with_flags(
            self.state.cfg.db_path(),
            flags | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .unwrap_or_else(|e| panic!("시험 DB를 열지 못했어요: {e}"));
        db::configure(&conn).unwrap_or_else(|e| panic!("시험 DB를 맞추지 못했어요: {e}"));
        conn
    }

    /// 서버를 끄고(멈춤 신호 → 처리 중인 요청을 기다림 → 런타임 끄기 → DB 닫기) 서버 스레드를 기다려요.
    /// 두 번 불러도 돼요.
    fn shutdown(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(thread) = self.thread.take() {
            // 서버 스레드가 panic 했어도 시험은 이미 그 답으로 실패했어요.
            let _ = thread.join();
        }
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// 명령 인자가 틀렸을 때의 까닭.
fn bad_args() -> String {
    "bad arguments".to_string()
}

fn parse_ms(text: &str) -> Result<i64, String> {
    text.parse().map_err(|_| bad_args())
}

fn parse_on(text: &str) -> Result<bool, String> {
    match text {
        "on" => Ok(true),
        "off" => Ok(false),
        _ => Err(bad_args()),
    }
}

/// 업데이트 시험에 새 판으로 올릴 시험 exe. 나가는 exe처럼(`Cargo.toml`의 `strip`) 디버그 글을 빼요: 리눅스 디버그 exe에는
/// 줄 번호 표가 40MB 넘게 들어 있어서 그대로 올리면 풀린 exe의 상한(`update::fetch::UNZIP_MAX`)을 넘어요. 윈도우는 `.pdb`에 따로 있어요.
pub fn update_exe(exe: &str) -> Vec<u8> {
    let dir = tempfile::tempdir().expect("임시");
    let lean = dir.path().join("exe");
    let strip = || {
        let mut cmd = std::process::Command::new("strip");
        cmd.arg("--strip-debug").arg("-o").arg(&lean).arg(exe);
        cmd.status().is_ok_and(|s| s.success())
    };
    let from = if cfg!(target_os = "linux") && strip() { lean.as_path() } else { Path::new(exe) };
    std::fs::read(from).expect("시험 exe")
}

/// 시험 업데이트 서명 열쇠 (씨앗, 공개 열쇠): 시험 프로세스에서 한 번 무작위로 만들어 같이 써요(버리는 열쇠).
pub fn update_keys() -> &'static ([u8; 32], [u8; 32]) {
    static KEYS: OnceLock<([u8; 32], [u8; 32])> = OnceLock::new();
    KEYS.get_or_init(|| {
        let mut seed = [0u8; 32];
        SystemRandom::new()
            .fill(&mut seed)
            .unwrap_or_else(|_| panic!("시험 열쇠를 만들지 못했어요"));
        let public = update::public_from_seed(&seed);
        (seed, public)
    })
}

/// 끝에서 끝 판 바꾸기에 쓰는 판 셋 `[하나 아래, v, 하나 위]`. 아래는 끝 숫자에서 하나 빼고, 0이면 앞자리에서
/// 빌려요(`0.1.0` → `0.0.9`, `2.0.0` → `1.9.9`). 위는 끝 숫자에 하나 더해요. `0.0.0`이나 판 번호가 아니면 None이에요.
pub fn e2e_versions(v: &str) -> Option<[String; 3]> {
    let (major, minor, patch) = ids::version_triplet(v)?;
    let below = match (major, minor, patch) {
        (_, _, 1..) => (major, minor, patch - 1),
        (_, 1.., 0) => (major, minor - 1, 9),
        (1.., 0, 0) => (major - 1, 9, 9),
        _ => return None,
    };
    let above = (major, minor, patch.checked_add(1)?);
    let text = |(a, b, c): (u32, u32, u32)| format!("{a}.{b}.{c}");
    Some([text(below), v.to_string(), text(above)])
}

/// 끝에서 끝 시험(계획 3b Task 7)의 연결 정보 한 줄에 쓰는 지어낸 배포 주소.
pub const E2E_DEPLOY_URL: &str = "https://script.google.com/macros/s/TESTDEPLOY/exec";

/// `E2E_DEPLOY_URL#gpinv1.` + `a` 43자(가짜 입구의 지어낸 공유 키).
pub fn e2e_line() -> String {
    format!("{E2E_DEPLOY_URL}#gpinv1.{}", "a".repeat(43))
}

/// 진짜 exe(`e2e` 피처)가 `GP_E2E_DOOR`로 부르는 가짜 입구 HTTP 서버. 놓으면 멈춰요.
pub struct E2eDoor {
    /// `http://127.0.0.1:<포트>/`
    pub base: String,
    pub fake: Arc<FakeDoor>,
    stop: Option<oneshot::Sender<()>>,
    runtime: Option<Runtime>,
}

impl Drop for E2eDoor {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_timeout(Duration::from_secs(5));
        }
    }
}

/// `127.0.0.1:0`에서 `POST /macros/s/{id}/exec`를 받아 본문 봉투를 `fake`에 넘겨요: JSON 답이면 200 JSON,
/// 아니면 빈 본문 502예요.
pub fn e2e_door(fake: Arc<FakeDoor>) -> E2eDoor {
    use axum::extract::DefaultBodyLimit;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("e2e-door")
        .enable_all()
        .build()
        .unwrap_or_else(|e| panic!("가짜 입구 런타임: {e}"));
    let listener = runtime
        .block_on(TcpListener::bind((Ipv4Addr::LOCALHOST, 0)))
        .unwrap_or_else(|e| panic!("가짜 입구 포트: {e}"));
    let port = listener
        .local_addr()
        .unwrap_or_else(|e| panic!("가짜 입구 주소: {e}"))
        .port();
    let app = axum::Router::new()
        .route("/macros/s/{id}/exec", axum::routing::post(e2e_exec))
        .layer(DefaultBodyLimit::max(64 << 20))
        .with_state(Arc::clone(&fake));
    let (stop, stopped) = oneshot::channel::<()>();
    runtime.spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = stopped.await;
            })
            .await;
    });
    E2eDoor {
        base: format!("http://127.0.0.1:{port}/"),
        fake,
        stop: Some(stop),
        runtime: Some(runtime),
    }
}

async fn e2e_exec(
    axum::extract::State(fake): axum::extract::State<Arc<FakeDoor>>,
    body: axum::body::Bytes,
) -> axum::response::Response {
    use crate::door::{Door, RawReply};
    use axum::http::StatusCode;
    use axum::response::IntoResponse;
    let Ok(envelope) = serde_json::from_slice::<Value>(&body) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let reply = tokio::task::spawn_blocking(move || {
        fake.send(E2E_DEPLOY_URL, &envelope, Duration::from_secs(30))
    })
    .await;
    match reply {
        Ok(RawReply::Json(v)) => (StatusCode::OK, axum::Json(v)).into_response(),
        _ => StatusCode::BAD_GATEWAY.into_response(),
    }
}

/// 가짜 연결 프로그램(`examples/fake_cloudflared`)의 꼬리 64바이트 `GPFAKECF:<판>:<ok|broken>`(빈칸으로 채움)를
/// 붙이거나(없으면) 바꿔요(있으면). 윈도우 exe 뒤에 붙인 바이트는 실행에 상관없어요(계획 3b Task 6·7).
pub fn fake_cloudflared_bytes(base: &[u8], version: &str, ok: bool) -> Vec<u8> {
    const TAIL: usize = 64;
    let mut tail = format!("GPFAKECF:{version}:{}", if ok { "ok" } else { "broken" }).into_bytes();
    assert!(tail.len() <= TAIL, "꼬리가 64바이트를 넘어요");
    tail.resize(TAIL, b' ');
    let has_tail = base.len() >= TAIL && base[base.len() - TAIL..].starts_with(b"GPFAKECF:");
    let keep = if has_tail {
        base.len() - TAIL
    } else {
        base.len()
    };
    let mut out = base[..keep].to_vec();
    out.extend_from_slice(&tail);
    out
}

/// 비어 있는 127.0.0.1 포트 하나: `127.0.0.1:0`에 묶어 포트를 읽고 놓아요(자식 프로세스 시험용).
/// 놓은 포트는 운영체제가 다른 시험에 또 줄 수 있어요. 같이 도는 시험 둘이 같은 포트를 받으면 한 시험이
/// 다른 시험의 서버 답을 받으니, 이 프로세스에서 한 번 준 번호는 다시 주지 않아요.
pub fn free_port() -> u16 {
    static GIVEN: std::sync::Mutex<std::collections::BTreeSet<u16>> =
        std::sync::Mutex::new(std::collections::BTreeSet::new());
    let mut given = GIVEN.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let port = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .and_then(|l| l.local_addr())
            .map(|a| a.port())
            .unwrap_or_else(|e| panic!("빈 포트를 찾지 못했어요: {e}"));
        if given.insert(port) {
            return port;
        }
    }
}

/// 끝나면 지워지는 새 임시 폴더.
fn temp_dir() -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix("goodphone-test-")
        .tempdir()
        .unwrap_or_else(|e| panic!("임시 폴더를 만들지 못했어요: {e}"))
}

/// 되살린 DB로 옮기는 것: 설정(`epoch`만 빼고)·위치·짝·거래처를 같은 번호로. `chg`는 트리거가 새로 채워요.
const RESTORED_COPY: &str = "
    INSERT INTO settings(key, value, deleted)
        SELECT key, value, deleted FROM old.settings WHERE key <> 'epoch'
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, deleted = excluded.deleted;
    INSERT INTO places(place_id, name, sort, active, deleted)
        SELECT place_id, name, sort, active, deleted FROM old.places;
    INSERT INTO place_alias(store, place_id, deleted)
        SELECT store, place_id, deleted FROM old.place_alias;
    INSERT INTO suppliers(supplier_id, name, cost_rule, default_payment, default_carrier, active,
            deleted)
        SELECT supplier_id, name, cost_rule, default_payment, default_carrier, active, deleted
        FROM old.suppliers;";

/// `old_db`를 붙여(`ATTACH`는 트랜잭션 밖에서만 돼요) 한 트랜잭션에서 `new_db`로 옮겨 넣어요.
fn copy_restored(new_db: &Path, old_db: &Path) -> rusqlite::Result<()> {
    let mut conn = Connection::open(new_db)?;
    db::configure(&conn)?;
    let old = old_db
        .to_str()
        .ok_or_else(|| rusqlite::Error::InvalidPath(old_db.to_path_buf()))?;
    conn.execute("ATTACH DATABASE ?1 AS old", [old])?;
    let tx = conn.transaction()?;
    tx.execute_batch(RESTORED_COPY)?;
    tx.commit()?;
    conn.execute_batch("DETACH DATABASE old")
}

/// 서버 스레드가 켜는 뒤의 일과 설치 화면.
struct Work {
    jobs: bool,
    ops_jobs: bool,
    setup: bool,
}

/// 서버 스레드를 띄우고 들을 준비가 될 때까지(`wait_gate`면 문이 열릴 때까지도) 기다려요.
fn launch(p: Pieces, world: bool) -> TestServer {
    let mut cfg = ServerConfig::new(p.data_dir.clone());
    cfg.listen = SocketAddr::from((Ipv4Addr::LOCALHOST, 0));
    cfg.timing = p.timing;
    cfg.trust_cf_ip = true;
    cfg.program_dir = p.program_dir.clone();
    let parts = Parts {
        cfg,
        pc_clock: p.clock.clone(),
        door: p.door.clone(),
        disk: p.disk.clone(),
        log: Arc::clone(&p.log),
        win: p.win.clone(),
        sales_web: p.sales_web.clone(),
    };
    let world_door = world.then(|| Arc::clone(&p.door));
    let work = Work {
        jobs: p.jobs,
        ops_jobs: p.ops_jobs,
        setup: p.setup,
    };
    let (ready_tx, ready_rx) = mpsc::channel::<Ready>();
    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    let thread = thread::Builder::new()
        .name("test-server".to_string())
        .spawn(move || run_server(parts, world_door, work, ready_tx, stop_rx))
        .unwrap_or_else(|e| panic!("시험 서버 스레드를 만들지 못했어요: {e}"));
    let (state, addr, setup_addr, runtime) = match ready_rx.recv() {
        Ok(Ok(ready)) => ready,
        Ok(Err(why)) => {
            let _ = thread.join();
            panic!("시험 서버를 켜지 못했어요: {why}");
        }
        Err(_) => {
            let _ = thread.join();
            panic!("시험 서버 스레드가 켜는 중에 멈췄어요");
        }
    };
    let ts = TestServer {
        base: format!("http://{addr}"),
        state,
        clock: p.clock,
        door: p.door,
        disk: p.disk,
        log: p.log,
        win: p.win,
        sales_web: p.sales_web,
        setup_base: setup_addr.map(|a| format!("http://{a}")),
        setup: p.setup,
        timing: p.timing,
        jobs: p.jobs,
        ops_jobs: p.ops_jobs,
        wait_gate: p.wait_gate,
        program_dir: p.program_dir,
        runtime,
        stop: Some(stop_tx),
        thread: Some(thread),
        temp: p.temp,
    };
    // 시험 서버는 시험 열쇠로 서명한 판 정보를 받아요(다시 켤 때도).
    ts.state.core.set_update_key(update_keys().1);
    if ts.wait_gate {
        ts.wait_for_gate();
    }
    ts
}

/// 서버 스레드: 런타임 밖에서 상태를 만들고(기본 세상도 여기서 넣어요) → 런타임(일꾼 2)을 만들어
/// 빈 포트에서 들을 준비를 하고 → 뒤의 일을 켜거나(`jobs`) 문을 바로 열고 → 들어요 → 멈춤 신호가 오면
/// 뒤의 일을 멈추고 끈 뒤 DB를 닫아요.
fn run_server(
    parts: Parts,
    world: Option<Arc<FakeDoor>>,
    work: Work,
    ready: mpsc::Sender<Ready>,
    stop: oneshot::Receiver<()>,
) {
    let state = match build_state(parts) {
        Ok(state) => state,
        Err(e) => {
            let _ = ready.send(Err(e.to_string()));
            return;
        }
    };
    if let Some(door) = world {
        if let Err(e) = seed_world(&state, &door) {
            state.db.clone().close();
            let _ = ready.send(Err(format!("기본 세상을 넣지 못했어요: {}", e.message)));
            return;
        }
    }
    let (runtime, listener, addr) = match listen(&state) {
        Ok(listening) => listening,
        Err(e) => {
            state.db.clone().close();
            let _ = ready.send(Err(format!("빈 포트에서 듣지 못했어요: {e}")));
            return;
        }
    };
    let setup = if work.setup {
        let bound = runtime
            .block_on(TcpListener::bind((Ipv4Addr::LOCALHOST, 0)))
            .and_then(|l| Ok((l.local_addr()?, l)));
        match bound {
            Ok(bound) => Some(bound),
            Err(e) => {
                state.db.clone().close();
                let _ = ready.send(Err(format!("설치 화면 포트에서 듣지 못했어요: {e}")));
                return;
            }
        }
    } else {
        None
    };
    let setup_addr = setup.as_ref().map(|(a, _)| *a);
    let jobs = if work.jobs {
        let _in_runtime = runtime.enter();
        Some(jobs::start(&state))
    } else {
        state.mode.open_gate();
        None
    };
    let ticker = work.ops_jobs.then(|| {
        let _in_runtime = runtime.enter();
        crate::ops::tick::start(&state)
    });
    if ready
        .send(Ok((
            Arc::clone(&state),
            addr,
            setup_addr,
            runtime.handle().clone(),
        )))
        .is_ok()
    {
        runtime.block_on(serve_until_stopped(
            Arc::clone(&state),
            listener,
            setup.map(|(_, l)| l),
            stop,
        ));
    }
    if let Some(ticker) = ticker {
        ticker.abort();
    }
    if let Some(jobs) = jobs {
        jobs.stop();
    }
    runtime.shutdown_timeout(STOP_GRACE);
    state.db.clone().close();
}

/// 런타임을 만들고 `cfg.listen`(`127.0.0.1:0`)에서 들을 준비를 해요.
fn listen(state: &St) -> std::io::Result<(Runtime, TcpListener, SocketAddr)> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("test-server-worker")
        .enable_all()
        .build()?;
    let listener = runtime.block_on(TcpListener::bind(state.cfg.listen))?;
    let addr = listener.local_addr()?;
    Ok((runtime, listener, addr))
}

/// 멈춤 신호가 올 때까지(또는 `TestServer`가 사라질 때까지) 들어요. 신호 뒤에는 처리 중인 요청을
/// `STOP_GRACE`까지만 기다려요.
async fn serve_until_stopped(
    state: St,
    listener: TcpListener,
    setup: Option<TcpListener>,
    stop: oneshot::Receiver<()>,
) {
    let (stopping, stopped) = oneshot::channel::<()>();
    // 설치 화면(47181)도 같은 멈춤 신호로 멈춰요.
    let (setup_stop, setup_wait) = tokio::sync::watch::channel(false);
    let setup_task = setup.map(|l| {
        let mut wait = setup_wait.clone();
        tokio::spawn(crate::setup::serve_setup(
            Arc::clone(&state),
            l,
            async move {
                let _ = wait.wait_for(|stop| *stop).await;
            },
        ))
    });
    let signal = async move {
        let _ = stop.await;
        let _ = setup_stop.send(true);
        let _ = stopping.send(());
    };
    let grace = async move {
        if stopped.await.is_ok() {
            tokio::time::sleep(STOP_GRACE).await;
        } else {
            std::future::pending::<()>().await;
        }
    };
    tokio::select! {
        _ = serve(state, listener, signal) => {}
        _ = grace => {}
    }
    if let Some(task) = setup_task {
        let _ = tokio::time::timeout(STOP_GRACE, task).await;
    }
}

/// 기본 세상: 가짜 입구의 사람 넷, 위치 셋과 짝 셋, 거래처 하나, 사무실 이름·입구 주소·공유 키 설정.
/// e2e 서식지 바탕 그림: 960×1390 2비트 회색 PNG(흰 바탕, 가장자리 6px 회색 테두리). 압축하지 않은 저장
/// 블록으로 만들어요(새 상자 없이). 한 번 만든 바이트를 다시 써요.
fn demo_form_png() -> &'static [u8] {
    static PNG: OnceLock<Vec<u8>> = OnceLock::new();
    PNG.get_or_init(|| {
        const W: usize = 960;
        const H: usize = 1390;
        const EDGE: usize = 6;
        let mut raw = Vec::with_capacity((W / 4 + 1) * H);
        for y in 0..H {
            raw.push(0);
            for bx in 0..W / 4 {
                let mut byte = 0u8;
                for k in 0..4 {
                    let x = bx * 4 + k;
                    let edge = x < EDGE || y < EDGE || x >= W - EDGE || y >= H - EDGE;
                    byte |= (if edge { 2 } else { 3 }) << (6 - 2 * k);
                }
                raw.push(byte);
            }
        }
        let mut z = vec![0x78, 0x01];
        let mut parts = raw.chunks(65_535).peekable();
        while let Some(part) = parts.next() {
            z.push(u8::from(parts.peek().is_none()));
            let n = part.len() as u16;
            z.extend_from_slice(&n.to_le_bytes());
            z.extend_from_slice(&(!n).to_le_bytes());
            z.extend_from_slice(part);
        }
        z.extend_from_slice(&adler32(&raw).to_be_bytes());
        let mut ihdr = Vec::with_capacity(13);
        ihdr.extend_from_slice(&(W as u32).to_be_bytes());
        ihdr.extend_from_slice(&(H as u32).to_be_bytes());
        ihdr.extend_from_slice(&[2, 0, 0, 0, 0]);
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        let end: Vec<u8> = Vec::new();
        for (kind, data) in [(b"IHDR", &ihdr), (b"IDAT", &z), (b"IEND", &end)] {
            png.extend_from_slice(&(data.len() as u32).to_be_bytes());
            let start = png.len();
            png.extend_from_slice(kind);
            png.extend_from_slice(data);
            let crc = crc32(&png[start..]);
            png.extend_from_slice(&crc.to_be_bytes());
        }
        png
    })
}

fn crc32(b: &[u8]) -> u32 {
    let mut c = 0xffff_ffff_u32;
    for &x in b {
        c ^= u32::from(x);
        for _ in 0..8 {
            c = if c & 1 == 1 {
                0xedb8_8320 ^ (c >> 1)
            } else {
                c >> 1
            };
        }
    }
    !c
}

fn adler32(b: &[u8]) -> u32 {
    let (mut a, mut s) = (1u32, 0u32);
    for &x in b {
        a = (a + u32::from(x)) % 65_521;
        s = (s + a) % 65_521;
    }
    (s << 16) | a
}

fn seed_world(state: &St, door: &FakeDoor) -> Result<(), ApiError> {
    for (name, pin, store) in PEOPLE {
        door.add_person(name, Some(pin), Some(store));
    }
    state.db.write_sync(|tx| {
        let main = insert_place(tx, "본점", 0)?;
        let changdong = insert_place(tx, "창동", 1)?;
        let dasan = insert_place(tx, "다산", 2)?;
        for (store, place_id) in [("다산", dasan), ("창동", changdong), ("사무실(왕)", main)]
        {
            insert_alias(tx, store, place_id)?;
        }
        insert_supplier(tx, "시험거래처", Some("SKT"))?;
        settings::set_json(tx, "office_names", &json!(["박시험"]))?;
        settings::set_json(tx, "door_url", &json!(DOOR_URL))?;
        settings::set_json(tx, "door_key", &json!(DOOR_KEY))?;
        Ok(())
    })?;
    state.settings.reload_sync(&state.db)
}

fn insert_place(tx: &Transaction, name: &str, sort: i64) -> rusqlite::Result<i64> {
    db::insert_with_random_id(
        tx,
        "INSERT INTO places(place_id, name, sort) VALUES (?1, ?2, ?3)",
        &[&name, &sort],
    )
}

fn insert_alias(tx: &Transaction, store: &str, place_id: i64) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO place_alias(store, place_id) VALUES (?1, ?2)
         ON CONFLICT(store) DO UPDATE SET place_id = excluded.place_id, deleted = 0",
        params![store, place_id],
    )?;
    Ok(())
}

fn insert_supplier(
    tx: &Transaction,
    name: &str,
    default_carrier: Option<&str>,
) -> rusqlite::Result<i64> {
    db::insert_with_random_id(
        tx,
        "INSERT INTO suppliers(supplier_id, name, default_carrier) VALUES (?1, ?2, ?3)",
        &[&name, &default_carrier],
    )
}

/// DB 파일들(`goodphone.sqlite`, `-wal`, `-shm` 가운데 있는 것)의 바이트를 이어 붙여요. WAL이라 새 내용은
/// `-wal`에만 있을 수 있어요('비밀이 DB 파일에 없음' 시험들이 같이 써요).
pub fn db_bytes(ts: &TestServer) -> Vec<u8> {
    let db_path = ts.state.cfg.db_path();
    let mut bytes = Vec::new();
    for suffix in ["", "-wal", "-shm"] {
        let mut name = db_path.clone().into_os_string();
        name.push(suffix);
        if let Ok(found) = std::fs::read(PathBuf::from(name)) {
            bytes.extend_from_slice(&found);
        }
    }
    bytes
}

/// 앱 응답(`/api/v1`)의 어떤 깊이에도 없어야 하는 칸 이름(약속 2-1). 계획 1B·4의 시험도 이 목록으로 봐요.
pub const FORBIDDEN_APP_KEYS: [&str; 17] = [
    "cost",
    "cost_auto",
    "cost_cleared",
    "cost_rule",
    "cost_wait",
    "cost_wait_count",
    "cost_wait_fill",
    "payment",
    "payment_own",
    "payment_methods",
    "default_payment",
    "release_price",
    "marks",
    "data",
    "auto",
    "before",
    "after",
];

/// JSON의 모든 깊이에서 객체 칸 이름을 보고 `FORBIDDEN_APP_KEYS`에 든 칸의 경로를 돌려줘요(`units[0].cost`처럼.
/// 맨 위 칸은 이름만이에요). 걸린 칸의 값 안도 계속 봐요. 값은 돌려주지 않아요(실패 글에 찍어도 돼요).
pub fn forbidden_keys_in(v: &Value) -> Vec<String> {
    fn walk(v: &Value, path: &str, out: &mut Vec<String>) {
        match v {
            Value::Object(m) => {
                for (k, x) in m {
                    let here = if path.is_empty() {
                        k.clone()
                    } else {
                        format!("{path}.{k}")
                    };
                    if FORBIDDEN_APP_KEYS.contains(&k.as_str()) {
                        out.push(here.clone());
                    }
                    walk(x, &here, out);
                }
            }
            Value::Array(items) => {
                for (i, x) in items.iter().enumerate() {
                    walk(x, &format!("{path}[{i}]"), out);
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(v, "", &mut out);
    out
}

/// 시험이 DB에 줄을 넣는 도우미. 번호는 무작위로 정해요(차례 번호는 트리거가 막아요).
pub mod seed {
    use super::{insert_alias, insert_place, insert_supplier, TestServer};
    use crate::db::settings;
    use rusqlite::{params, OptionalExtension};
    use serde_json::json;

    /// 설정 `office_names`(개통실 사람)를 이 이름들로 바꾸고 설정 사본을 다시 읽어요.
    pub fn office(ts: &TestServer, names: &[&str]) {
        ts.write(|tx| settings::set_json(tx, "office_names", &json!(names)))
            .unwrap_or_else(|e| panic!("사무실 이름을 넣지 못했어요: {e}"));
        ts.state
            .settings
            .reload_sync(&ts.state.db)
            .unwrap_or_else(|e| panic!("설정을 다시 읽지 못했어요: {}", e.message));
    }

    /// 위치를 넣고 그 번호를 돌려줘요.
    pub fn place(ts: &TestServer, name: &str, sort: i64) -> i64 {
        ts.write(|tx| insert_place(tx, name, sort))
            .unwrap_or_else(|e| panic!("위치 {name}을(를) 넣지 못했어요: {e}"))
    }

    /// 번호를 정해서 위치를 넣어요(되살린 DB 흉내용).
    pub fn place_with_id(ts: &TestServer, id: i64, name: &str, sort: i64) {
        ts.write(|tx| {
            tx.execute(
                "INSERT INTO places(place_id, name, sort) VALUES (?1, ?2, ?3)",
                params![id, name, sort],
            )
        })
        .unwrap_or_else(|e| panic!("위치 {name}을(를) 넣지 못했어요: {e}"));
    }

    /// 출퇴근 매장 이름 → 위치의 짝을 넣어요(이미 있으면 그 위치로 바꿔요).
    pub fn alias(ts: &TestServer, store: &str, place_id: i64) {
        ts.write(|tx| insert_alias(tx, store, place_id))
            .unwrap_or_else(|e| panic!("짝 {store}을(를) 넣지 못했어요: {e}"));
    }

    /// 거래처를 넣고 그 번호를 돌려줘요.
    pub fn supplier(ts: &TestServer, name: &str, default_carrier: Option<&str>) -> i64 {
        ts.write(|tx| insert_supplier(tx, name, default_carrier))
            .unwrap_or_else(|e| panic!("거래처 {name}을(를) 넣지 못했어요: {e}"))
    }

    /// 모델(모델명 + 색상)을 넣고 그 번호를 돌려줘요. 같은 모델명·색상이 이미 있으면 그 번호예요.
    pub fn model(
        ts: &TestServer,
        model_name: &str,
        colour: &str,
        capacity: Option<&str>,
        pet_name: Option<&str>,
    ) -> i64 {
        ts.write(|tx| {
            let found: Option<i64> = tx
                .query_row(
                    "SELECT model_name_id FROM model_names WHERE model_name = ?1",
                    [model_name],
                    |r| r.get(0),
                )
                .optional()?;
            let name_id = match found {
                Some(id) => id,
                None => {
                    tx.execute(
                        "INSERT INTO model_names(model_name, pet_name, capacity) VALUES (?1, ?2, ?3)",
                        params![model_name, pet_name, capacity],
                    )?;
                    tx.last_insert_rowid()
                }
            };
            let model: Option<i64> = tx
                .query_row(
                    "SELECT model_id FROM models WHERE model_name_id = ?1 AND colour = ?2",
                    params![name_id, colour],
                    |r| r.get(0),
                )
                .optional()?;
            match model {
                Some(id) => Ok(id),
                None => {
                    tx.execute(
                        "INSERT INTO models(model_name_id, colour) VALUES (?1, ?2)",
                        params![name_id, colour],
                    )?;
                    Ok(tx.last_insert_rowid())
                }
            }
        })
        .unwrap_or_else(|e: rusqlite::Error| panic!("모델 {model_name}을(를) 넣지 못했어요: {e}"))
    }

    /// 박스의 열쇠(`gtin`·`label_key`·`code`) → 모델의 짝을 넣어요(이미 있으면 그 모델로 바꿔요).
    pub fn model_key(ts: &TestServer, kind: &str, key: &str, model_id: i64) {
        let at = ts.state.clock.now_ms();
        ts.write(|tx| {
            tx.execute(
                "INSERT INTO model_keys(kind, key, model_id, at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(kind, key) DO UPDATE SET model_id = excluded.model_id, deleted = 0",
                params![kind, key, model_id, at],
            )
        })
        .unwrap_or_else(|e| panic!("열쇠 {kind}을(를) 넣지 못했어요: {e}"));
    }

    /// 묶음과 폰 줄을 바로 넣고 묶음 번호를 돌려줘요. `state`는 폰의 상태예요(`rejected`면 사유는
    /// `다른 매장 박스`, 반려한 때는 넣을 때의 서버 시계. `pending`·`rejected`가 아니면 확인 표시가 붙어요). `units`는 (브랜드, 번호, 모델 번호)예요.
    pub fn batch(
        ts: &TestServer,
        place: &str,
        state: &str,
        units: &[(&str, &str, Option<i64>)],
        in_date: &str,
    ) -> String {
        insert_batch(ts, place, state, units, in_date, false)
    }

    /// 그 번호의 마지막 폰을 나감(`out`, `out_kind` = `kind`)으로 바꿔요(판매 흉내). `confirmed`면 확인 표시도
    /// 붙여요. 나간 때·지금 상태가 된 때는 서버 시계예요. 묶음 상태도 다시 맞춰요.
    pub fn mark_out(ts: &TestServer, number: &str, kind: &str, confirmed: bool) {
        let now = ts.state.clock.now_ms();
        ts.write(|tx| {
            let (unit_id, batch_id): (i64, String) = tx.query_row(
                "SELECT unit_id, batch_id FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1",
                [number],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            tx.execute(
                "UPDATE units SET prev_state = state, prev_place_id = place_id, state = 'out',
                     out_kind = ?2, out_at = ?3, state_at = ?3,
                     confirmed_at = CASE WHEN ?4 THEN COALESCE(confirmed_at, ?3) ELSE confirmed_at END
                 WHERE unit_id = ?1",
                params![unit_id, kind, now, confirmed],
            )?;
            crate::intake::arrows::recompute_batch_state(tx, &batch_id)?;
            Ok(())
        })
        .unwrap_or_else(|e: rusqlite::Error| panic!("{number}을(를) 나감으로 바꾸지 못했어요: {e}"));
    }

    /// 그 번호의 마지막 폰에 `UPDATE units SET <sql_set>`을 해요(시험 전용: 상태를 바로 만들 때).
    pub fn set_unit(ts: &TestServer, number: &str, sql_set: &str) {
        let sql = format!(
            "UPDATE units SET {sql_set} WHERE unit_id =
                 (SELECT unit_id FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1)"
        );
        ts.write(|tx| tx.execute(&sql, [number]))
            .unwrap_or_else(|e| panic!("{number}을(를) 바꾸지 못했어요: {e}"));
    }

    /// 그 번호의 마지막 폰에 2단계 일이 있었던 것처럼 `last_action_id`만 채워요.
    pub fn touch_action(ts: &TestServer, number: &str, action_id: &str) {
        ts.write(|tx| {
            tx.execute(
                "UPDATE units SET last_action_id = ?2 WHERE unit_id =
                     (SELECT unit_id FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1)",
                params![number, action_id],
            )
        })
        .unwrap_or_else(|e| panic!("{number}에 일 번호를 넣지 못했어요: {e}"));
    }

    /// `batch`와 같지만 시험 묶음(`test = 1`)이에요.
    pub fn test_batch(
        ts: &TestServer,
        place: &str,
        state: &str,
        units: &[(&str, &str, Option<i64>)],
        in_date: &str,
    ) -> String {
        insert_batch(ts, place, state, units, in_date, true)
    }

    fn insert_batch(
        ts: &TestServer,
        place: &str,
        state: &str,
        units: &[(&str, &str, Option<i64>)],
        in_date: &str,
        test: bool,
    ) -> String {
        let place_id = place_id(ts, place);
        let batch_id = crate::ids::new_uuid_v4();
        let at = ts.state.clock.now_ms();
        let batch_state = match state {
            "pending" => "pending",
            "rejected" => "rejected",
            _ => "confirmed",
        };
        let rejected = state == "rejected";
        let reason = rejected.then_some("다른 매장 박스");
        let rejected_at = rejected.then_some(at);
        let count = units.len() as i64;
        let id = batch_id.clone();
        ts.write(|tx| {
            tx.execute(
                "INSERT INTO batches(batch_id, state, place_id, receive_method, declared_count,
                     unit_count, reg_name, reg_gen, reg_role, reg_display, reg_label,
                     registered_at, phone_registered_at, clock_offset_ms, received_at, in_date,
                     test, content_hash, first_result, rejected_at, rejected_reason)
                 VALUES (?1, ?2, ?3, 'parcel', ?4, ?4, '김시험', 'g', 'staff', '다산 김시험',
                     '다산 김시험', ?5, ?5, 0, ?5, ?6, ?7, 'x', '{}', ?8, ?9)",
                params![
                    id,
                    batch_state,
                    place_id,
                    count,
                    at,
                    in_date,
                    test,
                    rejected_at,
                    reason
                ],
            )?;
            for (brand, number, model_id) in units {
                // 확인 대기·반려가 아닌 폰은 개통실이 확인한 폰이에요(판 2의 확인 표시).
                let confirmed_at = (batch_state == "confirmed").then_some(at);
                tx.execute(
                    "INSERT INTO units(batch_id, brand, number, state, place_id, test, carrier,
                         model_id, read_how, rejected_via, rejected_reason, rejected_at,
                         confirmed_at, state_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'unknown', ?7, 'manual', ?8, ?9, ?10, ?11, ?12)",
                    params![
                        id,
                        brand,
                        number,
                        state,
                        place_id,
                        test,
                        model_id,
                        rejected.then_some("batch"),
                        reason,
                        rejected_at,
                        confirmed_at,
                        at
                    ],
                )?;
            }
            Ok(())
        })
        .unwrap_or_else(|e: rusqlite::Error| panic!("묶음을 넣지 못했어요: {e}"));
        batch_id
    }

    /// 지어낸 JPEG 바이트: `FF D8 FF E0`으로 시작하고 나머지를 `tag`의 바이트로 되풀이해 채운 `len`바이트예요
    /// (태그가 다르면 SHA-256이 달라요).
    pub fn jpeg(tag: &str, len: usize) -> Vec<u8> {
        [0xFF, 0xD8, 0xFF, 0xE0]
            .into_iter()
            .chain(tag.bytes().cycle())
            .take(len)
            .collect()
    }

    /// 이름으로 위치 번호를 찾아요.
    pub fn place_id(ts: &TestServer, name: &str) -> i64 {
        ts.read(|c| {
            c.query_row("SELECT place_id FROM places WHERE name = ?1", [name], |r| {
                r.get(0)
            })
        })
        .unwrap_or_else(|e| panic!("위치 {name}이(가) 없어요: {e}"))
    }

    /// 이름으로 거래처 번호를 찾아요.
    pub fn supplier_id(ts: &TestServer, name: &str) -> i64 {
        ts.read(|c| {
            c.query_row(
                "SELECT supplier_id FROM suppliers WHERE name = ?1",
                [name],
                |r| r.get(0),
            )
        })
        .unwrap_or_else(|e| panic!("거래처 {name}이(가) 없어요: {e}"))
    }
}

/// 등록 본문(`POST /api/v1/batches`)을 만드는 도우미. 값은 모두 지어낸 것이에요.
pub mod body {
    use super::T0;
    use goodphone_core::{number_of, Brand, Read};
    use serde_json::{json, Value};

    /// 갤럭시 원문의 검사 글자 후보(CODE39 글자).
    const CHECK_CHARS: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";

    /// 갤럭시 한 대(자동 읽기, `CODE_128`, 통신사 `SKT`). 원문은 `SMA175AA` + 번호 + 검사 글자 하나예요.
    /// 검사 글자는 core가 그 원문에서 이 번호를 읽어 내는 첫 글자예요(예: `0000001` → `SMA175AA00000018`).
    pub fn unit_auto(number: &str) -> Value {
        let raw = CHECK_CHARS
            .chars()
            .map(|c| format!("SMA175AA{number}{c}"))
            .find(|raw| {
                let read = Read {
                    raw: raw.to_string(),
                    format: "CODE_128".to_string(),
                    bbox: [0.0; 4],
                    t_ms: None,
                    axis: None,
                };
                number_of(&read) == Some((Brand::Samsung, number.to_string()))
            })
            .unwrap_or_else(|| panic!("번호 {number}의 갤럭시 원문을 만들지 못했어요"));
        json!({
            "brand": "samsung",
            "number": number,
            "read": "auto",
            "raw": raw,
            "format": "CODE_128",
            "carrier": "SKT",
        })
    }

    /// 아이폰 한 대(손입력, 통신사 `SKT`).
    pub fn unit_manual(number: &str) -> Value {
        json!({
            "brand": "apple",
            "number": number,
            "read": "manual",
            "carrier": "SKT",
        })
    }

    /// 묶음 본문: `registered_at = T0`, `clock_offset_ms = 0`, 택배, 알린 대수 = 폰 수, 나머지 칸은 `null`.
    pub fn batch(batch_id: &str, supplier_id: i64, units: Vec<Value>) -> Value {
        json!({
            "batch_id": batch_id,
            "supplier_id": supplier_id,
            "supplier_name": null,
            "receive_method": "parcel",
            "tracking_no": null,
            "declared_count": units.len(),
            "count_reason": null,
            "note": null,
            "place_id": null,
            "place_reason": null,
            "registered_at": T0,
            "clock_offset_ms": 0,
            "seen_place_id": null,
            "units": units,
            "receipt": null,
        })
    }
}

/// 시험 손님(ureq). 4xx·5xx도 오류가 아니라 답으로 읽고, 프록시를 쓰지 않아요.
/// 열쇠(`with_token`)를 들 수 있어서 `Debug`를 만들지 않아요.
#[derive(Clone)]
pub struct Http {
    base: String,
    agent: ureq::Agent,
    headers: Vec<(String, String)>,
}

impl Http {
    /// `base`(`http://127.0.0.1:<포트>`)로 보내는 손님. 기본 머리글은 `X-Gp-App-Version: 0.1.0`이에요.
    pub fn new(base: &str) -> Http {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .proxy(None)
            .max_redirects(0)
            .timeout_global(Some(HTTP_TIMEOUT))
            .build()
            .into();
        Http {
            base: base.trim_end_matches('/').to_string(),
            agent,
            headers: vec![(VERSION_HEADER.to_string(), APP_VERSION.to_string())],
        }
    }

    pub fn get(&self, path: &str) -> Resp {
        self.send("GET", path, None)
    }

    /// JSON 본문으로 `POST`.
    pub fn post(&self, path: &str, body: &Value) -> Resp {
        let text = body.to_string();
        self.send("POST", path, Some(("application/json", text.as_bytes())))
    }

    /// 바이트 그대로 `POST`(`Content-Type: application/json`. 깨진 JSON·큰 본문 시험용).
    pub fn post_raw(&self, path: &str, body: &[u8]) -> Resp {
        self.send("POST", path, Some(("application/json", body)))
    }

    /// 바이트 그대로 `PUT`(`Content-Type: image/jpeg`. 사진 올리기용).
    pub fn put_bytes(&self, path: &str, body: &[u8]) -> Resp {
        self.send("PUT", path, Some(("image/jpeg", body)))
    }

    /// 바이트 그대로 `PUT`(`Content-Type: application/json`. 받은 글 그대로 저장하는 서식지 위치표용).
    pub fn put_raw(&self, path: &str, body: &[u8]) -> Resp {
        self.send("PUT", path, Some(("application/json", body)))
    }

    /// JSON 본문으로 `PATCH`.
    pub fn patch(&self, path: &str, body: &Value) -> Resp {
        let text = body.to_string();
        self.send("PATCH", path, Some(("application/json", text.as_bytes())))
    }

    /// JSON 본문으로 `PUT`.
    pub fn put(&self, path: &str, body: &Value) -> Resp {
        let text = body.to_string();
        self.send("PUT", path, Some(("application/json", text.as_bytes())))
    }

    /// 본문 없이 아무 메서드로.
    pub fn request(&self, method: &str, path: &str) -> Resp {
        self.send(method, path, None)
    }

    /// `Authorization: Bearer <열쇠>`를 단 손님.
    pub fn with_token(&self, token: &str) -> Http {
        self.with_header("Authorization", &format!("Bearer {token}"))
    }

    /// 앱 버전 머리글을 바꾼 손님(`None`이면 머리글을 빼요).
    pub fn with_version(&self, v: Option<&str>) -> Http {
        let mut http = self.without(VERSION_HEADER);
        if let Some(v) = v {
            http.headers
                .push((VERSION_HEADER.to_string(), v.to_string()));
        }
        http
    }

    /// 머리글 하나를 단 손님(같은 이름이 있으면 바꿔요).
    pub fn with_header(&self, k: &str, v: &str) -> Http {
        let mut http = self.without(k);
        http.headers.push((k.to_string(), v.to_string()));
        http
    }

    /// `Cookie: <글>`을 단 손님(있던 `Cookie`는 바꿔요).
    pub fn with_cookie(&self, cookie: &str) -> Http {
        self.with_header("Cookie", cookie)
    }

    /// 그 이름의 머리글을 뺀 손님.
    pub fn without_header(&self, k: &str) -> Http {
        self.without(k)
    }

    fn without(&self, k: &str) -> Http {
        let mut http = self.clone();
        http.headers
            .retain(|(name, _)| !name.eq_ignore_ascii_case(k));
        http
    }

    /// 보내고 답을 끝까지 읽어요. 연결이 안 되거나 끊기면 시험이 실패해요(머리글·본문은 찍지 않아요).
    fn send(&self, method: &str, path: &str, body: Option<(&str, &[u8])>) -> Resp {
        let mut req = ureq::http::Request::builder()
            .method(method)
            .uri(format!("{}{path}", self.base));
        for (k, v) in &self.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let sent = match body {
            Some((content_type, bytes)) => req
                .header("Content-Type", content_type)
                .body(bytes)
                .map(|req| self.agent.run(req)),
            None => req.body(()).map(|req| self.agent.run(req)),
        };
        let mut res = match sent {
            Ok(Ok(res)) => res,
            Ok(Err(e)) => panic!("{method} {path}: 답을 받지 못했어요({e})"),
            Err(e) => panic!("{method} {path}: 요청을 만들지 못했어요({e})"),
        };
        let status = res.status().as_u16();
        let headers = res
            .headers()
            .iter()
            .map(|(k, v)| {
                let v = String::from_utf8_lossy(v.as_bytes()).into_owned();
                (k.as_str().to_string(), v)
            })
            .collect();
        let body = res
            .body_mut()
            .with_config()
            .limit(RESP_MAX)
            .read_to_vec()
            .unwrap_or_else(|e| panic!("{method} {path}: 답 본문을 읽지 못했어요({e})"));
        Resp {
            status,
            headers,
            body,
        }
    }
}

/// 받은 답. 본문에 열쇠가 들 수 있어서 `Debug`를 만들지 않아요.
pub struct Resp {
    pub status: u16,
    /// (이름(소문자), 값). 같은 이름이 여럿이면 받은 순서대로 다 있어요.
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Resp {
    /// 본문을 JSON으로 읽어요. JSON이 아니면 시험이 실패해요(본문은 찍지 않아요).
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or_else(|e| {
            panic!(
                "답 본문이 JSON이 아니에요(상태 {}, {}바이트): {e}",
                self.status,
                self.body.len()
            )
        })
    }

    /// `error.code`. 없으면 빈 글이에요.
    pub fn code(&self) -> String {
        serde_json::from_slice::<Value>(&self.body)
            .ok()
            .and_then(|v| v.get("error")?.get("code")?.as_str().map(str::to_string))
            .unwrap_or_default()
    }

    /// 머리글 값(이름은 대소문자를 가리지 않아요. 여럿이면 처음 것).
    pub fn header(&self, name: &str) -> Option<String> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.clone())
    }

    /// 모든 `Set-Cookie` 값(받은 순서대로).
    pub fn set_cookies(&self) -> Vec<String> {
        self.headers
            .iter()
            .filter(|(k, _)| k.eq_ignore_ascii_case("set-cookie"))
            .map(|(_, v)| v.clone())
            .collect()
    }

    /// 그 이름의 첫 `Set-Cookie`에서 `=` 뒤 `;` 앞의 값(지우는 답이면 `""`). 없으면 `None`이에요.
    pub fn cookie(&self, name: &str) -> Option<String> {
        self.set_cookies().iter().find_map(|c| {
            let first = c.split(';').next()?;
            let (k, v) = first.split_once('=')?;
            (k.trim() == name).then(|| v.trim().to_string())
        })
    }
}

/// 지어낸 제로노트 세상(판매 ① 계획 3B Task 6). 답은 모두 지어낸 JSON이고 주소는 시험 주소(`https://zn.example.com`)예요.
pub mod zn {
    use crate::sales::fake::FakeWeb;
    use crate::sales::fetch::{
        req_card_info, req_cards, req_device_info, req_devices, req_ins, req_plans, req_sups,
        req_usim, req_wired,
    };
    use crate::sales::{CARS, WIRED, WTYPES};
    use serde_json::{json, Value};

    fn ci(car: &str) -> usize {
        CARS.iter().position(|c| *c == car).expect("통신사")
    }

    fn put(fake: &FakeWeb, url: &str, data: Value) {
        fake.answer(url, &json!({ "data": data }).to_string());
    }

    /// 단말 코드(통신사가 달라도 같아요). 셋째(2번)는 워치예요.
    pub fn code(i: usize) -> String {
        format!("SM-T{i:02}")
    }

    /// 그 통신사의 단말 번호(통신사마다 달라요).
    pub fn idx(car: &str, i: usize) -> String {
        (1000 * (ci(car) + 1) + i).to_string()
    }

    fn plan_rows(car: &str, i: usize) -> Value {
        let watch = i == 2;
        let rows: Vec<Value> = (0..5)
            .map(|k| {
                let base = 200_000 + i as i64 * 10_000 + k as i64 * 1_000;
                let (mnp, chg, new) = if watch {
                    (base, base, base)
                } else {
                    (base, base - 50_000, base - 100_000)
                };
                json!({
                    "plan_idx": 100 * (ci(car) + 1) + k,
                    "plan_name": format!("요금제{k}"),
                    "price": if k % 2 == 0 { json!(30_000 + k * 10_000) } else { json!(format!("{},000", 30 + k * 10)) },
                    "data": "10GB", "voice": "무제한", "join_yn": "Y",
                    "support_money_mnp": mnp, "support_money_change": chg, "support_money": new,
                })
            })
            .collect();
        Value::from(rows)
    }

    fn card(idx: i64, name: &str) -> Value {
        json!({
            "card_idx": idx, "card_name": name, "monthly_discount": 15000, "interest": "",
            "benefit": "<p>전월 30만원 이상 15,000원</p>", "promotion_name": null, "promotion_contents": "",
            "annual_fee_dom": 10000, "annual_fee_int": 12000, "card_image": format!("/img/card/{idx}.png"),
            "issue_contact": "1588-0000", "issue_method": "온라인", "contents": "상세 글",
        })
    }

    fn card_info(fake: &FakeWeb, base: &str, idx: i64) {
        put(
            fake,
            &req_card_info(base, idx).url,
            json!({
                "issue_url": format!("https://card.example.com/apply/{idx}"),
                "qr_image": format!("/img/qr/{idx}.png"), "qr_event_image": "",
                "min_charge": 0, "auto_transfer": "자동이체", "issue_contact": "",
            }),
        );
    }

    /// 통신사 하나의 세상: 단말 `n`대(셋째는 워치, 나머지는 폰) + 걸러질 단말 둘, 단말마다 요금제 다섯,
    /// 부가·보험·유심·카드 pre·post 둘씩과 카드 상세, 그 통신사 자리의 유선(다섯 종류 × 둘), 단말 상세(색 둘).
    pub fn world_car(fake: &FakeWeb, base: &str, car: &str, n: usize) {
        let c = ci(car);
        let mut devs: Vec<Value> = (0..n)
            .map(|i| {
                json!({
                    "device_idx": idx(car, i), "device_name": code(i),
                    "model_name": if i == 2 { format!("시험워치 {i}") } else { format!("시험폰 {i}") },
                    "release_dt": "2025-03-01", "factory_price": 1_000_000 + i as i64 * 10_000,
                    "manufacturer_name": "삼성", "product_group": if i == 2 { "SMARTWATCH" } else { "PHONE" },
                })
            })
            .collect();
        devs.push(json!({"device_idx": "9001", "device_name": "OLD-1", "model_name": "옛폰",
            "release_dt": "2023-01-01", "factory_price": 1, "manufacturer_name": "삼성", "product_group": "PHONE"}));
        devs.push(json!({"device_idx": "9002", "device_name": "ACC-1", "model_name": "부속",
            "release_dt": "2025-01-01", "factory_price": 1, "manufacturer_name": "삼성", "product_group": "ACCESSORY"}));
        put(fake, &req_devices(base, car).url, Value::from(devs));
        for i in 0..n {
            put(
                fake,
                &req_plans(base, car, &idx(car, i)).url,
                plan_rows(car, i),
            );
            put(
                fake,
                &req_device_info(base, &idx(car, i)).url,
                json!({"color": [
                    {"color_name": "블랙", "device_image": format!("https://img.example.com/{}-black.png", code(i))},
                    {"color_name": "화이트", "device_image": ""},
                ]}),
            );
        }
        put(
            fake,
            &req_sups(base, car).url,
            json!([
                {"service_name": "부가A", "service_fee": 3300, "service_type": "부가"},
                {"service_name": "부가B", "service_fee": "5,500", "service_type": "부가"},
            ]),
        );
        put(
            fake,
            &req_ins(base, car).url,
            json!([
                {"insurance_name": "보험A", "insurance_fee": 5000, "target_device": "전체", "compensation_type": "분실·파손"},
                {"insurance_name": "보험B", "insurance_fee": 7000, "target_device": "아이폰", "compensation_type": "파손"},
            ]),
        );
        put(
            fake,
            &req_usim(base, car).url,
            json!([
                {"usim_type": "일반 유심", "usim_fee": 7700}, {"usim_type": "eSIM", "usim_fee": 2750},
            ]),
        );
        let k = 10 * (c as i64 + 1);
        put(
            fake,
            &req_cards(base, car, "PRE").url,
            json!([
                card(k + 1, "[신한] 제휴카드A"),
                card(k + 2, "[현대] 제휴카드B")
            ]),
        );
        put(
            fake,
            &req_cards(base, car, "POST").url,
            json!([card(k + 3, "DC카드A"), card(k + 4, "DC카드B")]),
        );
        for i in 1..=4 {
            card_info(fake, base, k + i);
        }
        let wcar = WIRED[c].0;
        for t in WTYPES {
            let rows: Vec<Value> = (1..=2)
                .map(|j| json!({
                    "product_key": format!("{wcar}-{t}-{j}"), "product_name": format!("{t} 상품{j}"),
                    "product_price": 30_000 + j * 3_300, "product_install": 36_000,
                    "internet_speed": if t == "INTERNET" { 500 * j } else { 0 },
                }))
                .collect();
            put(fake, &req_wired(base, wcar, t).url, Value::from(rows));
        }
    }

    /// 화면 U2(용량 단추): SKT 단말 목록에 같은 기종 두 용량 `용량폰 256GB`(`SM-C256`)·`용량폰 512GB`(`SM-C512`)를
    /// 더해요. 요금제·상세(색 둘)는 0번 단말 것과 같은 모양이에요. `world` 다음에 불러요.
    pub fn cap_pair(fake: &FakeWeb, base: &str) {
        let car = "SKT";
        let pair = [
            ("1090", "SM-C256", "용량폰 256GB", 1_200_000),
            ("1091", "SM-C512", "용량폰 512GB", 1_400_000),
        ];
        edit(fake, &req_devices(base, car).url, |devs| {
            for (i, code, name, price) in pair {
                devs.push(json!({
                    "device_idx": i, "device_name": code, "model_name": name,
                    "release_dt": "2025-03-01", "factory_price": price,
                    "manufacturer_name": "삼성", "product_group": "PHONE",
                }));
            }
        });
        for (i, code, _, _) in pair {
            put(fake, &req_plans(base, car, i).url, plan_rows(car, 0));
            put(
                fake,
                &req_device_info(base, i).url,
                json!({"color": [
                    {"color_name": "블랙", "device_image": format!("https://img.example.com/{code}-black.png")},
                    {"color_name": "화이트", "device_image": ""},
                ]}),
            );
        }
    }

    /// 통신사 셋 × 단말 `devs_per_car`대의 세상.
    pub fn world(fake: &FakeWeb, base: &str, devs_per_car: usize) {
        for car in CARS {
            world_car(fake, base, car, devs_per_car);
        }
    }

    /// 상세(약속 1-3)의 지어낸 답: 요금제 번호마다 설명, 유선 상품마다 채널 수가 든 설명(PC [상담] 정보 칸 e2e).
    /// `world`에는 넣지 않아요(상세가 없는 경우를 보는 시험이 있어서요).
    pub fn details(fake: &FakeWeb, base: &str) {
        use crate::sales::detail::{req_plan_info, req_wired_info};
        for c in 0..CARS.len() {
            for k in 0..5 {
                let idx = 100 * (c as i64 + 1) + k;
                let body = json!({ "data": {
                    "plan_name": format!("요금제{k}"), "voice": "무제한", "sms": "기본 제공", "data": "10GB",
                    "video": "", "plan_contents": "시험 요금제 설명<br>둘째 줄",
                }});
                fake.answer(&req_plan_info(base, idx).url, &body.to_string());
            }
            let wcar = WIRED[c].0;
            for t in WTYPES {
                for j in 1..=2 {
                    let key = format!("{wcar}-{t}-{j}");
                    let body =
                        json!({ "data": { "contents": "<p>시험 상품 설명</p><p>채널 230개</p>" } });
                    fake.answer(&req_wired_info(base, wcar, &key).url, &body.to_string());
                }
            }
        }
    }

    /// 정해 둔 답의 `data` 목록을 고쳐 다시 등록해요.
    fn edit(fake: &FakeWeb, url: &str, f: impl FnOnce(&mut Vec<Value>)) {
        let body = fake.answer_of(url).expect("정해 둔 답");
        let mut v: Value = serde_json::from_slice(&body).expect("JSON");
        f(v["data"].as_array_mut().expect("data 목록"));
        fake.answer(url, &v.to_string());
    }

    /// 단말 목록 답의 단말 번호(걸러질 단말 빼고, 요금제 목록이 있는 것).
    fn dev_idxs(fake: &FakeWeb, base: &str, car: &str) -> Vec<String> {
        let body = fake
            .answer_of(&req_devices(base, car).url)
            .expect("단말 목록");
        let v: Value = serde_json::from_slice(&body).expect("JSON");
        v["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|d| d["device_idx"].as_str().map(str::to_string))
            .filter(|i| fake.answer_of(&req_plans(base, car, i).url).is_some())
            .collect()
    }

    /// 그 통신사 공시(세 유형 모두)에 `won`원을 더해 다시 등록해요.
    pub fn bump_support(fake: &FakeWeb, base: &str, car: &str, won: i64) {
        for i in dev_idxs(fake, base, car) {
            edit(fake, &req_plans(base, car, &i).url, |rows| {
                for p in rows {
                    for k in ["support_money_mnp", "support_money_change", "support_money"] {
                        p[k] = json!(p[k].as_i64().unwrap_or(0) + won);
                    }
                }
            });
        }
    }

    /// 그 통신사에 새 부가·보험·제휴카드(상세 포함)·유선 인터넷 상품·요금제를 하나씩 더해요.
    pub fn add_items(fake: &FakeWeb, base: &str, car: &str) {
        let c = ci(car);
        edit(fake, &req_sups(base, car).url, |r| {
            r.push(json!({"service_name": format!("새부가-{car}"), "service_fee": 9900, "service_type": "부가"}));
        });
        edit(fake, &req_ins(base, car).url, |r| {
            r.push(
                json!({"insurance_name": format!("새보험-{car}"), "insurance_fee": 8000,
                "target_device": "전체", "compensation_type": "파손"}),
            );
        });
        let idx = 10 * (c as i64 + 1) + 5;
        edit(fake, &req_cards(base, car, "PRE").url, |r| {
            r.push(card(idx, &format!("새카드-{car}")));
        });
        card_info(fake, base, idx);
        let wcar = WIRED[c].0;
        edit(fake, &req_wired(base, wcar, "INTERNET").url, |r| {
            r.push(
                json!({"product_key": format!("new-{wcar}"), "product_name": "새 인터넷",
                "product_price": 44_000, "product_install": 36_000, "internet_speed": 1000}),
            );
        });
        for i in dev_idxs(fake, base, car) {
            edit(fake, &req_plans(base, car, &i).url, |r| {
                r.push(json!({"plan_idx": 100 * (c + 1) + 9, "plan_name": "새요금제", "price": 99_000,
                    "data": "무제한", "voice": "무제한", "join_yn": "Y",
                    "support_money_mnp": 1000, "support_money_change": 1000, "support_money": 1000}));
            });
        }
    }
}

/// 가짜 장부 머리글: 순번·줄 + 약속 1-3 칸. `drop`이 있으면 그 칸을 빼요(빠진 칸·꼭 칸 없음 시험).
fn demo_ledger_heads(drop: Option<&str>) -> Vec<&'static str> {
    let mut heads = vec!["순번", "줄"];
    heads.extend(
        crate::slip::row::COLS
            .iter()
            .copied()
            .filter(|c| Some(*c) != drop),
    );
    heads
}

/// 가짜 장부 목록(약속 4-3 모양, 지어낸 값): 요금제 칸 일곱 · 단말 열쇠 · 대리점(SK에 아직 안 켠 GH).
fn demo_ledger_lists() -> Value {
    json!({
        "plans": {
            "heads": ["요금제", "기타", "보험", "부가1", "부가2", "부가3", "구간"],
            "cols": [["프라임", "라이트"], ["카드할인"], ["폰교체패스"], ["필수팩L"], [], [], ["A", "B"]]
        },
        "devices": [["SKS942_256", "S942_256"], ["SKF776_512", "F776_512"]],
        "agencies": [["SK", "AB"], ["SK", "GH"], ["KT", "CD"], ["LG", "EF"]]
    })
}

#[cfg(test)]
mod tests {
    use super::free_port;
    use std::collections::BTreeSet;

    /// 병렬 시험 둘이 같은 빈 포트를 받으면 한 시험이 다른 시험의 서버 답을 받아요(윈도우 CI t42에서 본 일).
    #[test]
    fn free_port_never_repeats() {
        let mut seen = BTreeSet::new();
        for _ in 0..3000 {
            let p = free_port();
            assert!(seen.insert(p), "같은 포트 {p}를 두 번 줬어요");
        }
    }
}
