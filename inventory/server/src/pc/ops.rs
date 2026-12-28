//! 서버 상태 자리 `Ops`(약속 2-13, 4-8, 설계 11장). 서비스·백업·업데이트·윈도우·연결 프로그램은 계획 3이 진짜
//! `Ops`를 넣어 채우고, 1B는 '아직 몰라요'(`NoOps`)를 둬요. `GET /status`·`POST /update-now`가 여기 있어요.

use super::gate::{pass, AdminGet, AdminWrite};
use crate::db::schema::SCHEMA_VERSION;
use crate::error::{ApiError, Code};
use crate::http::scope::{drain, ApiResult, Out};
use crate::limits::DRAIN_MAX;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use axum::http::header::CONTENT_TYPE;
use axum::http::HeaderValue;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Map, Value};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, PoisonError, RwLock};

/// 바이트 → MB(내림).
const MB: u64 = 1_048_576;
/// 상태 글의 판.
const STATUS_V: i64 = 1;
/// `report()`가 주는 칸들(빠지면 `NoOps`의 값).
const OPS_KEYS: [&str; 8] = [
    "restarts",
    "errors",
    "backup",
    "update",
    "windows",
    "cloudflared",
    "drive",
    "restored",
];
/// `GET /status`의 칸 차례(약속 2-13). `status_json`의 `Value`는 칸을 이름 차례로 들고 있어서, 답은 이 차례로
/// 써요.
pub const STATUS_KEYS: [&str; 20] = [
    "v",
    "mode",
    "sent_at",
    "server_version",
    "schema_version",
    "started_at",
    "restarts",
    "errors",
    "backup",
    "update",
    "disk_free_mb",
    "db_size_mb",
    "photos_size_mb",
    "clock_offset_ms",
    "windows",
    "cloudflared",
    "drive",
    "door",
    "can_update_now",
    "restored",
];

/// 서버 PC 쪽 일(계획 3이 진짜를 넣어요).
pub trait Ops: Send + Sync + 'static {
    /// `{restarts, errors, backup, update, windows, cloudflared, drive, restored}`. 빠진 칸은 `NoOps`의 값이에요.
    /// 진짜 `Ops`는 `rolled_back{data_at, at}`도 줘요(맨 위 줄만 쓰고 상태 답에는 안 실어요).
    fn report(&self) -> Value;
    /// 화면 맨 위 줄에 더할 코드: `setup_open`·`backup_stale`·`restored`·`rolled_back`·`sac_on` 가운데.
    fn notices(&self) -> Vec<&'static str>;
    /// 받아 둔 새 판이 있고 윈도우가 재시작을 기다리지 않는지.
    fn can_update_now(&self) -> bool;
    /// 지금 업데이트를 시작해요.
    fn update_now(&self) -> Result<(), ApiError>;
    /// 위의 함수들이 돌려줄 값을 새로 읽어 둬요(계획 3a의 진짜 `Ops`는 DB·파일을 막는 일 자리에서 읽어 사본을
    /// 고쳐요. 위의 함수들은 막지 않아요). 읽기 전에 부르는 쪽이 기다려요. 기본은 아무것도 안 해요.
    fn refresh(&self) -> Pin<Box<dyn Future<Output = ()> + Send + '_>> {
        Box::pin(std::future::ready(()))
    }
}

/// 1B의 기본값: 아무것도 아직 몰라요.
pub struct NoOps;

impl Ops for NoOps {
    fn report(&self) -> Value {
        json!({
            "restarts": [],
            "errors": [],
            "backup": {
                "full_at": null, "full_ok": null, "delta_at": null, "delta_ok": null,
                "photos_at": null, "photos_ok": null,
            },
            "update": { "last_check_at": null, "last_result": "none", "staged_version": null },
            "windows": {
                "build": null, "active_hours_start": null, "active_hours_end": null,
                "reboot_pending": null, "smart_app_control": "unknown",
            },
            "cloudflared": { "version": null, "service": null },
            "drive": { "used_mb": null, "free_mb": null },
            "restored": null,
        })
    }

    fn notices(&self) -> Vec<&'static str> {
        Vec::new()
    }

    fn can_update_now(&self) -> bool {
        false
    }

    fn update_now(&self) -> Result<(), ApiError> {
        Err(ApiError::of(Code::BadState))
    }
}

/// 서버가 켠 때와 지금의 `Ops`(바꿔 끼울 수 있어요).
pub struct OpsCell {
    started_at: i64,
    ops: RwLock<Arc<dyn Ops>>,
}

impl OpsCell {
    /// `NoOps`로 시작해요.
    pub fn new(started_at: i64) -> OpsCell {
        OpsCell {
            started_at,
            ops: RwLock::new(Arc::new(NoOps)),
        }
    }

    pub fn set(&self, ops: Arc<dyn Ops>) {
        *self.ops.write().unwrap_or_else(PoisonError::into_inner) = ops;
    }

    pub fn get(&self) -> Arc<dyn Ops> {
        Arc::clone(&self.ops.read().unwrap_or_else(PoisonError::into_inner))
    }

    pub fn started_at(&self) -> i64 {
        self.started_at
    }
}

/// 쓰기 멈춤 까닭 → 상태 글(`not_active` → `moving` → `clock_wrong` → `normal`).
fn mode_of(st: &St) -> &'static str {
    match st.mode.write_stop() {
        Some(Code::NotActive) => "not_active",
        Some(Code::Moving) => "moving",
        Some(Code::ClockWrong) => "clock_wrong",
        _ => "normal",
    }
}

/// 그 파일의 크기(없거나 못 읽으면 0).
fn file_len(path: &PathBuf) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// 서버 상태(약속 2-13). 칸은 `STATUS_KEYS`예요(`Value`는 이름 차례로 들고 있어요).
pub async fn status_json(st: &St) -> Result<Value, ApiError> {
    let ops = st.ops.get();
    ops.refresh().await;
    let report = ops.report();
    let defaults = NoOps.report();
    let db_path = st.cfg.db_path();
    let mut wal = db_path.clone().into_os_string();
    wal.push("-wal");
    let wal = PathBuf::from(wal);
    let db_bytes = tokio::task::spawn_blocking(move || file_len(&db_path) + file_len(&wal))
        .await
        .map_err(|_| ApiError::of(Code::Internal))?;
    let photo_bytes: i64 = st
        .db
        .read(|c| {
            Ok(c.query_row(
                "SELECT COALESCE(SUM(size), 0) FROM photos WHERE received_at IS NOT NULL",
                [],
                |r| r.get(0),
            )?)
        })
        .await?;
    let door = st.door.status();
    let mut out = Map::new();
    out.insert("v".into(), json!(STATUS_V));
    out.insert("mode".into(), json!(mode_of(st)));
    out.insert("sent_at".into(), json!(st.clock.now_ms()));
    out.insert("server_version".into(), json!(crate::server_version()));
    out.insert("schema_version".into(), json!(SCHEMA_VERSION));
    out.insert("started_at".into(), json!(st.ops.started_at()));
    for key in OPS_KEYS {
        let v = report.get(key).unwrap_or(&defaults[key]).clone();
        out.insert(key.into(), v);
    }
    out.insert(
        "disk_free_mb".into(),
        json!(st.disk.free_bytes(&st.cfg.data_dir).map(|b| b / MB)),
    );
    out.insert("db_size_mb".into(), json!(db_bytes / MB));
    out.insert(
        "photos_size_mb".into(),
        json!(u64::try_from(photo_bytes).unwrap_or(0) / MB),
    );
    out.insert(
        "clock_offset_ms".into(),
        json!(st.clock.pc_minus_google_ms()),
    );
    out.insert(
        "door".into(),
        json!({
            "state": door.state.as_str(),
            "last_ok_at": door.last_ok_at,
            "code_ver": door.code_ver,
            "needs_redeploy": door.needs_redeploy,
        }),
    );
    out.insert("can_update_now".into(), json!(ops.can_update_now()));
    Ok(Value::Object(out))
}

/// `GET /pc/api/status`(관리자): `status_json`을 `STATUS_KEYS` 차례로 써요.
pub async fn status(_g: AdminGet, State(st): State<St>) -> Result<Response, ApiError> {
    Ok(status_body(&status_json(&st).await?))
}

/// `status_json`의 값을 `STATUS_KEYS` 차례의 JSON 답으로 써요(설치 화면 47181의 `GET /setup/api/status`도 써요).
pub fn status_body(v: &Value) -> Response {
    let fields: Vec<String> = STATUS_KEYS
        .iter()
        .map(|k| format!("\"{k}\":{}", v.get(*k).unwrap_or(&Value::Null)))
        .collect();
    let mut res = format!("{{{}}}", fields.join(",")).into_response();
    res.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    res
}

/// `POST /pc/api/update-now`(관리자, 본문은 읽어 버려요): 지금 할 수 없으면 409 `bad_state`.
pub async fn update_now(
    g: Result<AdminWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (_g, body) = pass(g, body).await?;
    drain(body, DRAIN_MAX).await;
    let ops = st.ops.get();
    ops.refresh().await;
    if !ops.can_update_now() {
        return Err(ApiError::of(Code::BadState));
    }
    ops.update_now()?;
    Ok(Out(json!({ "started": true })))
}
