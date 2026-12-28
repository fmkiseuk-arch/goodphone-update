//! 굳폰 재고 서버(가게 PC). 앱 API(`/api/v1`)를 받고 출퇴근 입구에 직원을 물어요.

pub mod action;
pub mod api_v1;
pub mod auth;
pub mod backup;
pub mod cfupdate;
pub mod clock;
pub mod config;
pub mod db;
pub mod disk;
pub mod door;
pub mod error;
pub mod events;
pub mod forms;
pub mod http;
pub mod ids;
pub mod install;
pub mod intake;
pub mod jcs;
pub mod jobs;
pub mod launcher;
pub mod limits;
pub mod log;
pub mod lookup;
pub mod mode;
pub mod models;
pub mod notice;
pub mod numbers;
pub mod ops;
pub mod pc;
pub mod photos;
pub mod pkimport;
pub mod price;
pub mod restore;
pub mod sales;
pub mod selftest;
pub mod setup;
pub mod slip;
pub mod stock;
pub mod stocktake;
#[cfg(feature = "testkit")]
pub mod testkit;
pub mod update;
#[cfg(windows)]
pub mod winsvc;
pub mod work;
pub mod xlsx;

use clock::{Clock, ServerClock};
use config::ServerConfig;
use db::settings::SettingsCache;
use db::{Db, DbOpenError};
use disk::Disk;
use door::{Door, DoorClient};
use log::Log;
use mode::ModeCtl;
use ops::win::WinProbe;
use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::atomic::AtomicUsize;
use std::sync::{Arc, Mutex};

/// 시험용 도구(`testkit` 피처)를 넣어 빌드했는지. `cargo test`는 켜고 진짜 exe는 꺼요.
pub const TESTKIT: bool = cfg!(feature = "testkit");

/// 서버 판 번호(`Cargo.toml`의 `version`).
pub fn server_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// 서버 하나가 함께 쓰는 것들. 설정 사본과 입구 부르기가 비밀(영수증 열쇠·공유 키)을 들고 있어서
/// `Debug`를 만들지 않아요.
pub struct AppState {
    pub cfg: ServerConfig,
    pub server_id: String,
    pub clock: Arc<ServerClock>,
    pub log: Arc<Log>,
    pub db: Db,
    pub settings: Arc<SettingsCache>,
    pub mode: Arc<ModeCtl>,
    pub door: Arc<DoorClient>,
    pub disk: Arc<dyn Disk>,
    /// 답한 뒤 `tokio::spawn`으로 보내는 중인 알림 수(Task 9). 시험이 0이 될 때까지 기다릴 수 있게 늘 있어요.
    pub pending_alerts: AtomicUsize,
    /// 하루 명단(`jobs`의 `daily_roster`)을 해 본 수(되든 안 되든). 시험 서버가 첫 명단을 기다릴 수 있게 늘 있어요.
    pub roster_tries: AtomicUsize,
    /// 로그인 차례 지도(Task 9): `ip:<주소>`·`who:<빈칸 뺀 이름>`마다 로그인을 하나씩 돌리는 잠금이에요.
    /// 아무도 쥐거나 기다리지 않는 칸은 지워요.
    pub login_locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// 쓰기 멈춤 동안 PC 화면이 알린 '손댔어요'(세션 번호 → 마지막으로 알린 때). 그동안은 DB에 적지 못해서 여기에
    /// 기억해 두고, 멈춤이 풀리면 자동 로그아웃이 이때부터 세요(`pc::session`). 서버를 다시 켜면 비어요.
    pub pc_pings: Mutex<HashMap<i64, i64>>,
    /// 서버 상태 자리(1B는 '아직 몰라요', 계획 3이 진짜를 넣어요)와 켠 때.
    pub ops: pc::ops::OpsCell,
    /// 운영 바탕(계획 3a): 윈도우 읽기, 프로그램 폴더, 재시작·오류 표, 끝 요청, 조용함.
    pub core: Arc<ops::Core>,
    /// 판매 ①: 제로노트 부르기와 받기 상태.
    pub sales: Arc<sales::SalesCtx>,
    /// 판매 ② 접수: 열쇠 기억과 장부 넣기 자물쇠.
    pub slip: Arc<slip::SlipCtx>,
    /// 판매 ③ 서식지: 위치표 기억·바탕 그림 받기.
    pub forms: Arc<forms::FormsCtx>,
}

/// 처리기와 층이 받는 상태.
pub type St = Arc<AppState>;

/// `build_state`의 재료 가운데 바꿔 끼우는 것들(진짜 exe는 진짜를, 시험은 가짜를 넣어요).
pub struct Parts {
    pub cfg: ServerConfig,
    pub pc_clock: Arc<dyn Clock>,
    pub door: Arc<dyn Door>,
    pub disk: Arc<dyn Disk>,
    pub log: Arc<Log>,
    /// 윈도우 상태 읽기(리눅스 진짜 exe는 `NoWin`, 시험은 `FakeWin`).
    pub win: Arc<dyn WinProbe>,
    /// 바깥 HTTP(판매 ①: 진짜 exe는 `HttpWeb`, 시험은 `FakeWeb`).
    pub sales_web: Arc<dyn sales::web::SalesWeb>,
}

/// 서버를 켜지 못한 까닭.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StartError {
    Db(DbOpenError),
    Io(String),
    /// 맞춰 둔 되살리기를 바꿔 넣지 못했어요(코드). 다시 켜면 이어 해요.
    Restore(String),
}

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StartError::Db(DbOpenError::SchemaNewer { found, known }) => write!(
                f,
                "이 서버보다 새 DB예요(DB 표 버전 {found}, 이 서버는 {known}까지 알아요). 새 판의 서버로 켜 주세요."
            ),
            StartError::Db(DbOpenError::Sqlite(why)) => write!(f, "DB를 열지 못했어요: {why}"),
            StartError::Db(DbOpenError::Io(why)) => write!(f, "DB 폴더를 쓰지 못했어요: {why}"),
            StartError::Io(why) => write!(f, "서버를 켜지 못했어요: {why}"),
            StartError::Restore(code) => write!(f, "되살리기를 마치지 못했어요: {code}"),
        }
    }
}

/// DB를 열지 못한 까닭의 종류(로그용. 경로·SQL 글은 넣지 않아요).
fn db_open_kind(e: &DbOpenError) -> &'static str {
    match e {
        DbOpenError::SchemaNewer { .. } => "schema_newer",
        DbOpenError::Sqlite(_) => "sqlite",
        DbOpenError::Io(_) => "io",
    }
}

/// 서버 상태를 만들어요: 데이터 폴더 → 서버 번호 → 받다 만 되살리기 파일 비우기 → 맞춰 둔 되살리기 바꿔 넣기 →
/// DB 열기(바꿔 넣은 DB가 안 열리면 옛 DB로 되돌려 다시) → 사진 맞춰 보기 → 만드는 중인 백업 사본 비우기 →
/// 설정 사본 → 상태 깃발 → 입구 부르기 → 운영 바탕(켜짐 기록과 재시작 표). 동기 함수라 tokio 런타임 **밖에서** 불러요(`main`은 `block_on` 앞에서, 시험용 서버는 서버 스레드가
/// 런타임에 들어가기 전에). 런타임 안에서는 `serve`만 돌아요.
pub fn build_state(parts: Parts) -> Result<St, StartError> {
    let Parts {
        cfg,
        pc_clock,
        door,
        disk,
        log,
        win,
        sales_web,
    } = parts;
    std::fs::create_dir_all(&cfg.data_dir)
        .map_err(|e| StartError::Io(format!("{}: {e}", cfg.data_dir.display())))?;
    // 서버 번호를 못 읽으면 켜지 않아요(새 번호로 켜면 입구가 이 PC를 다른 서버로 봐요). 어느 파일인지와
    // 오류 종류를 로그에 남겨요.
    let server_id = config::load_or_create_server_id(&cfg).map_err(|e| {
        log.line(
            "server_id",
            &[
                ("file", cfg.server_id_file().display().to_string()),
                ("kind", log::io_kind(&e)),
            ],
        );
        StartError::Io(e.to_string())
    })?;
    let clock = Arc::new(ServerClock::new(pc_clock));
    // 되살리기(계획 3a): 받다 만 파일을 비우고, 맞춰 둔 것이 있으면 DB를 열기 전에 바꿔 넣어요.
    if let Err(e) = restore::clear_download_dir(&cfg) {
        log.line("restore_download_clear", &[("kind", log::io_kind(&e))]);
    }
    if let Err(e) = restore::clear_held(&cfg) {
        log.line("restore_held_clear", &[("kind", log::io_kind(&e))]);
    }
    let had_pending = cfg.restore_dir().join("pending.json").exists();
    let applied = restore::apply_pending(&cfg, clock.now_ms()).map_err(|code| {
        log.line("restore_apply", &[("code", code)]);
        StartError::Restore("restore_apply".to_string())
    })?;
    if had_pending && !cfg.db_path().is_file() {
        // 이 길에서는 빈 DB를 만들지 않아요.
        log.line(
            "restore_apply",
            &[("code", "restore_db_missing".to_string())],
        );
        return Err(StartError::Restore("restore_db_missing".to_string()));
    }
    let mut restore_failed = false;
    let db = match Db::open(&cfg.db_path(), Arc::clone(&log)) {
        Ok(db) => db,
        Err(e) => {
            let restore::Applied::Applied { before } = &applied else {
                return Err(StartError::Db(e));
            };
            // 바꿔 넣은 DB가 열리지 않아요: 그것을 치우고 옛 DB로 켜요.
            let failed = restore::undo_apply(&cfg, before, clock.now_ms())
                .map_err(|e| StartError::Io(e.to_string()))?;
            log.line(
                "restore_failed",
                &[
                    ("why", db_open_kind(&e).to_string()),
                    ("moved_to", failed.display().to_string()),
                ],
            );
            restore_failed = true;
            Db::open(&cfg.db_path(), Arc::clone(&log)).map_err(StartError::Db)?
        }
    };
    // 시작 프로그램이 업데이트를 되돌렸으면(`rotate-epoch`) 판 번호를 새로 만들어요(같은 트랜잭션에서 `pc` 열쇠도
    // 끝나요). 그리고 이미 그 판이거나 더 옛 판인 '받아 둔 판'은 잊어요.
    after_update_boot(&cfg, &db, clock.now_ms(), &log);
    // 듣기 전에 한 번: 임시 사진을 지우고, 받았다는데 파일이 없거나 크기가 다른 사진을 다시 기다려요(설계 5-5).
    if let Err(e) = photos::reconcile(&cfg, &db, clock.now_ms(), &log) {
        db.close();
        return Err(StartError::Io(e.message));
    }
    // 끊긴 백업이 남긴 반쯤 만든 사본(계획 3a). 못 지워도 켜요(다음 켤 때 다시 해 봐요).
    match std::fs::remove_dir_all(cfg.work_dir()) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            log.line("backup_work_clear", &[("kind", log::io_kind(&e))]);
        }
        _ => {}
    }
    let settings = match SettingsCache::load(&db) {
        Ok(settings) => settings,
        Err(_) => {
            db.close();
            return Err(StartError::Db(DbOpenError::Sqlite(
                "설정 표를 읽지 못했어요".to_string(),
            )));
        }
    };
    let started_at = clock.now_ms();
    let mode = ModeCtl::load(cfg.mode_file(), Arc::clone(&log));
    let door = DoorClient::new(
        door,
        Arc::clone(&settings),
        server_id.clone(),
        Arc::clone(&clock),
        Arc::clone(&mode),
        cfg.timing,
        Arc::clone(&log),
    );
    let restarts = ops::runlog::boot(&cfg.data_dir, started_at).unwrap_or_else(|e| {
        log.line("run_record", &[("kind", log::io_kind(&e))]);
        Vec::new()
    });
    // 이 판이 데이터 폴더를 열었다고 남겨요(지운 뒤 옛 zip으로 다시 설치하는 것을 설치가 막아요). 못 써도 켜요.
    if let Err(e) = ops::runlog::write_last_version(&cfg.data_dir, server_version()) {
        log.line("last_version", &[("kind", log::io_kind(&e))]);
    }
    let core = Arc::new(ops::Core::new(
        win,
        cfg.program_dir.clone(),
        started_at,
        restarts,
    ));
    if restore_failed {
        core.note_error("restore_failed", started_at);
    }
    // 서버가 꺼질 때 받던 판매 받기는 끝내 멈춘 것으로 남겨요(약속 0-3). 못 써도 켜요.
    if db
        .write_sync(move |tx| {
            sales::store::running_to_failed(tx, started_at).map_err(error::ApiError::from)
        })
        .is_err()
    {
        log.line("sales_restart_mark", &[("result", "failed".to_string())]);
    }
    let st = Arc::new(AppState {
        cfg,
        server_id,
        clock,
        log,
        db,
        settings,
        mode,
        door,
        disk,
        pending_alerts: AtomicUsize::new(0),
        roster_tries: AtomicUsize::new(0),
        login_locks: Mutex::new(HashMap::new()),
        pc_pings: Mutex::new(HashMap::new()),
        ops: pc::ops::OpsCell::new(started_at),
        core,
        sales: Arc::new(sales::SalesCtx::new(sales_web)),
        slip: Arc::new(slip::SlipCtx::new()),
        forms: Arc::new(forms::FormsCtx::new()),
    });
    // 1B 서버 상태 자리에 진짜 값(계획 3a Task 15). `RealOps`는 상태를 `Weak`로 들어요.
    st.ops.set(Arc::new(ops::real::RealOps::new(&st)));
    Ok(st)
}

/// 켤 때 업데이트 뒤처리(계획 3a Task 11, DB를 연 뒤·설정을 읽기 전): `<D>/rotate-epoch`가 있으면 새 판 번호를
/// 만들고 표시를 지워요(로그 `epoch_rotated why=rolled_back`) · `ops_update.staged_version`이 지금보다 높지 않으면
/// 그 칸만 `null`로 써요. 실패해도 켜요(로그만 남기고 다음 켤 때 다시 해요).
fn after_update_boot(cfg: &ServerConfig, db: &Db, now_ms: i64, log: &Log) {
    let marker = cfg.data_dir.join("rotate-epoch");
    if marker.exists() {
        match db.write_sync(move |tx| Ok(db::settings::new_epoch(tx, now_ms)?)) {
            Ok(_) => {
                if let Err(e) = std::fs::remove_file(&marker) {
                    log.line("rotate_marker", &[("kind", log::io_kind(&e))]);
                }
                log.line("epoch_rotated", &[("why", "rolled_back".to_string())]);
            }
            Err(_) => log.line("epoch_rotate_failed", &[]),
        }
    }
    let cleared = db.write_sync(move |tx| {
        let Some(serde_json::Value::Object(mut u)) = ops::kv_get(tx, "ops_update")? else {
            return Ok(false);
        };
        let old_staged = u
            .get("staged_version")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|v| !update::install::newer_than_running(v));
        if !old_staged {
            return Ok(false);
        }
        u.insert("staged_version".to_string(), serde_json::Value::Null);
        ops::kv_set(tx, "ops_update", &serde_json::Value::Object(u), now_ms)?;
        Ok(true)
    });
    match cleared {
        Ok(true) => log.line("staged_cleared", &[]),
        Ok(false) => {}
        Err(_) => log.line("staged_clear_failed", &[]),
    }
}

/// `listener`에서 앱 API를 받아요. `shutdown`이 끝나면 새 연결을 그만 받고, 처리 중인 요청을 마친 뒤
/// 돌아와요. 접속 주소(`ConnectInfo<SocketAddr>`)를 처리기가 읽을 수 있게 넘겨요.
pub async fn serve(
    state: St,
    listener: tokio::net::TcpListener,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> std::io::Result<()> {
    axum::serve(
        listener,
        http::router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown)
    .await
}
