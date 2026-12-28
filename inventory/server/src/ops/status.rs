//! 상태 파일(약속 4-8): 입구가 [재고 백업]/`상태.json`에 남기는 서버 상태와 보내는 때(켤 때 `start`, 새 오류
//! `error`(그날 6번까지), 한국 04:00 뒤 하루 한 번 `daily`). 칸은 약속 4-8의 17개뿐이고 글은
//! `^[A-Za-z0-9._-]{0,40}$`만 넣어요(재고 내용이 들어갈 자리가 없게).

use super::{kv_get, kv_set, setup_done_at, STATUS_DAILY_KST_MIN, STATUS_ERRORS_PER_DAY};
use crate::backup::{self, last_run};
use crate::clock;
use crate::db::schema::SCHEMA_VERSION;
use crate::door::CallClass;
use crate::error::Code;
use crate::St;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

/// 약속 4-8의 칸(이 차례). `build`는 이 칸만 넣어요.
pub const STATUS_FIELDS: [&str; 17] = [
    "v",
    "reason",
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
];
/// 바이트 → MB(내림).
const MB: u64 = 1_048_576;
/// 상태에 넣는 글의 길이 한도.
const TEXT_MAX: usize = 40;
/// 보낸 기록(`{day, daily, errors, boot}`).
const STATUS_KEY: &str = "ops_status";
/// 입구가 알려 준 드라이브(`{used_mb, free_mb, at}`).
const DRIVE_KEY: &str = "ops_drive";
/// 업데이트가 남기는 것(`{last_check_at, last_result, staged_version}`, 계획 3a Task 9~).
const UPDATE_KEY: &str = "ops_update";
/// 업데이트 결과로 받는 값(약속 4-8).
const LAST_RESULTS: [&str; 7] = [
    "none",
    "staged",
    "installed",
    "rolled_back",
    "bad_signature",
    "self_test_failed",
    "skipped",
];

/// `^[A-Za-z0-9._-]{0,40}$`이면 그대로, 아니면 `None`.
pub fn clean(s: &str) -> Option<String> {
    (s.len() <= TEXT_MAX
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-')))
    .then(|| s.to_string())
}

/// 상태의 `mode`: 재고 서버 아님 → 옮기는 중 → 시계 틀림 → 설치 전 → 보통.
pub fn mode_of(st: &St) -> &'static str {
    match st.mode.write_stop() {
        Some(Code::NotActive) => "not_active",
        Some(Code::Moving) => "moving",
        Some(Code::ClockWrong) => "clock_wrong",
        _ if setup_done_at(&st.cfg).is_none() => "setup",
        _ => "normal",
    }
}

/// `{full_at, full_ok, delta_at, delta_ok, photos_at, photos_ok}`: 지금 판 번호의 종류마다 마지막 시도의
/// `finished_at`(없으면 `started_at`)과 `ok`. 없으면 `null`.
pub fn backup_part(st: &St) -> Value {
    let epoch = st.settings.epoch();
    let runs = st.db.read_sync(move |c| {
        let mut out = Vec::new();
        for kind in ["full", "delta", "photos"] {
            out.push((kind, last_run(c, kind, &epoch, false)?));
        }
        Ok(out)
    });
    let mut part = Map::new();
    for (kind, run) in runs.unwrap_or_default() {
        let (at, ok) = match run {
            Some(r) => (Some(r.finished_at.unwrap_or(r.started_at)), r.ok),
            None => (None, None),
        };
        part.insert(format!("{kind}_at"), json!(at));
        part.insert(format!("{kind}_ok"), json!(ok));
    }
    for kind in ["full", "delta", "photos"] {
        part.entry(format!("{kind}_at")).or_insert(Value::Null);
        part.entry(format!("{kind}_ok")).or_insert(Value::Null);
    }
    Value::Object(part)
}

/// `ops_update`의 `{last_check_at, last_result, staged_version}`(맞지 않는 값은 `null`·`none`), 없으면
/// `{last_check_at: null, last_result: "none", staged_version: null}`.
pub fn update_part(st: &St) -> Value {
    let stored = st
        .db
        .read_sync(|c| Ok(kv_get(c, UPDATE_KEY)?))
        .ok()
        .flatten()
        .unwrap_or(Value::Null);
    let last_check_at = stored["last_check_at"].as_i64();
    let last_result = stored["last_result"]
        .as_str()
        .filter(|r| LAST_RESULTS.contains(r))
        .unwrap_or("none");
    let staged_version = stored["staged_version"].as_str().and_then(clean);
    json!({
        "last_check_at": last_check_at,
        "last_result": last_result,
        "staged_version": staged_version,
    })
}

/// 상태 하나(약속 4-8의 17칸).
pub fn build(st: &St, reason: &str) -> Value {
    let db_path = st.cfg.db_path();
    let mut wal = db_path.clone().into_os_string();
    wal.push("-wal");
    let db_bytes = file_len(&db_path) + file_len(&PathBuf::from(wal));
    let photo_bytes: i64 = st
        .db
        .read_sync(|c| {
            Ok(c.query_row(
                "SELECT COALESCE(SUM(size), 0) FROM photos WHERE received_at IS NOT NULL",
                [],
                |r| r.get(0),
            )?)
        })
        .unwrap_or(0);
    let win = &st.core.win;
    let (hours_start, hours_end) = win.active_hours();
    let (cf_version, cf_service) = win.cloudflared();
    let mut out = Map::new();
    out.insert("v".into(), json!(1));
    out.insert("reason".into(), json!(reason));
    out.insert("mode".into(), json!(mode_of(st)));
    out.insert("sent_at".into(), json!(st.clock.now_ms()));
    out.insert("server_version".into(), json!(crate::server_version()));
    out.insert("schema_version".into(), json!(SCHEMA_VERSION));
    out.insert("started_at".into(), json!(st.core.started_at));
    out.insert("restarts".into(), json!(st.core.restarts()));
    out.insert("errors".into(), json!(st.core.errors()));
    out.insert("backup".into(), backup_part(st));
    out.insert("update".into(), update_part(st));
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
        "windows".into(),
        json!({
            "build": win.build().as_deref().and_then(clean),
            "active_hours_start": hours_start.filter(|h| *h <= 23),
            "active_hours_end": hours_end.filter(|h| *h <= 23),
            "reboot_pending": win.reboot_pending(),
            "smart_app_control": win.smart_app_control(),
        }),
    );
    out.insert(
        "cloudflared".into(),
        json!({
            "version": cf_version.as_deref().and_then(clean),
            "service": cf_service,
        }),
    );
    Value::Object(out)
}

/// 그 파일의 크기(없거나 못 읽으면 0).
fn file_len(path: &PathBuf) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// 보낸 기록 `{day, daily, errors, boot}`. 저장된 날이 `today`가 아니면 그날 값(`daily`·`errors`)을 비워요.
fn sent_record(stored: Option<Value>, today: &str) -> (bool, u32, Option<i64>) {
    let stored = stored.unwrap_or(Value::Null);
    let boot = stored["boot"].as_i64();
    if stored["day"].as_str() != Some(today) {
        return (false, 0, boot);
    }
    let daily = stored["daily"].as_bool().unwrap_or(false);
    let errors = stored["errors"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .unwrap_or(0);
    (daily, errors, boot)
}

/// 지금 보낼 상태: 설치 끝이 아니거나 '재고 서버 아님'이면 `None`. 이번에 켠 뒤 아직이면 `start` → 새 오류가
/// 있고 그날 오류 상태가 6번 안이면 `error` → 한국 04:00 뒤이고 그날 `daily`를 안 보냈으면 `daily`.
/// 보내지 못한 종류는 30분 쉬어요(`Core::status_resting`). 쉬는 동안에도 차례는 그대로라 `daily`는 앞의 것을 기다려요.
/// `start`가 쉬는 동안에는 `error`만 갈 수 있고, `error`는 쉬는 중에도 새 오류 종류가 생기면 바로 가요.
pub fn status_due(st: &St, now_ms: i64) -> Option<&'static str> {
    if setup_done_at(&st.cfg).is_none() || st.mode.not_active() {
        return None;
    }
    let stored = st.db.read_sync(|c| Ok(kv_get(c, STATUS_KEY)?)).ok()?;
    let (daily, errors, boot) = sent_record(stored, &clock::kst_date(now_ms));
    let core = &st.core;
    let error_waiting = core.new_errors() > 0 && errors < STATUS_ERRORS_PER_DAY;
    let error_now = error_waiting && !core.status_resting("error", now_ms);
    if boot != Some(core.started_at) {
        if !core.status_resting("start", now_ms) {
            return Some("start");
        }
        return error_now.then_some("error");
    }
    if error_waiting {
        return error_now.then_some("error");
    }
    if super::kst_minute(now_ms) >= STATUS_DAILY_KST_MIN
        && !daily
        && !core.status_resting("daily", now_ms)
    {
        return Some("daily");
    }
    None
}

/// 상태를 보내요(`status`, 뒤에서) → 답의 `drive`를 `ops_drive`로, 보낸 기록을 `ops_status`로 고쳐요(`error`면
/// 그날 `errors + 1`, `daily`면 `daily`, `start`면 `boot`). 보낸 상태가 오류 목록을 실어 가므로 성공하면 새 오류
/// 수를 비워요. 실패는 `Err(코드)`이고 오류 표에 넣지 않아요.
pub async fn send(st: &St, reason: &str) -> Result<(), String> {
    let status = build(st, reason);
    let reply = st
        .door
        .call("status", json!({ "status": status }), CallClass::Background)
        .await
        .map_err(|e| backup::door_err(e).code())?;
    let now = st.clock.now_ms();
    let today = clock::kst_date(now);
    let drive = reply.get("drive").filter(|d| d.is_object()).cloned();
    let reason = reason.to_string();
    let started_at = st.core.started_at;
    st.db
        .write(move |tx| {
            if let Some(d) = drive {
                let used = d.get("used_mb").and_then(Value::as_u64);
                let free = d.get("free_mb").and_then(Value::as_u64);
                kv_set(
                    tx,
                    DRIVE_KEY,
                    &json!({"used_mb": used, "free_mb": free, "at": now}),
                    now,
                )?;
            }
            let (mut daily, mut errors, mut boot) = sent_record(kv_get(tx, STATUS_KEY)?, &today);
            match reason.as_str() {
                "error" => errors += 1,
                "daily" => daily = true,
                "start" => boot = Some(started_at),
                _ => {}
            }
            kv_set(
                tx,
                STATUS_KEY,
                &json!({"day": today, "daily": daily, "errors": errors, "boot": boot}),
                now,
            )?;
            Ok(())
        })
        .await
        .map_err(|e| e.code.to_string())?;
    st.core.clear_new_errors();
    Ok(())
}
