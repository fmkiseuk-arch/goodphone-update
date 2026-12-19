//! 업데이트 설치 요청(설계 11-3, 계획 3a Task 11): 받아 둔 새 판(`staging`)을 한국 02:00~05:00, 5분 동안 쓰기가
//! 없을 때 바꿔 달라고 시작 프로그램에 요청해요. 요청 전에 업데이트 직전 DB 사본을 만들어(새 것 2개만) 되돌릴 수
//! 있게 해요. 판을 실제로 바꾸는 일은 시작 프로그램(`launcher`)이 해요.

use crate::backup::full;
use crate::config::{sync_file, write_whole_file};
use crate::ids;
use crate::ops::{
    kst_minute, kst_stamp, kv_get, kv_set, setup_done_at, INSTALL_FROM_KST_MIN, INSTALL_TO_KST_MIN,
    QUIET_MS,
};
use crate::update::fetch::staged_exe;
use crate::{server_version, St};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// `local_kv`의 업데이트 키.
const UPDATE_KEY: &str = "ops_update";
/// 업데이트 직전 사본을 남기는 수.
const PRE_UPDATE_KEEP: usize = 2;

/// `<P>/switch-request.json`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SwitchRequest {
    pub v: u32,
    pub version: String,
    pub pre_update_db: PathBuf,
    pub requested_at: i64,
}

/// 설치 창(한국 02:00 ≤ t < 05:00)인지.
pub fn in_window(now_ms: i64) -> bool {
    (INSTALL_FROM_KST_MIN..INSTALL_TO_KST_MIN).contains(&kst_minute(now_ms))
}

/// `v`가 지금 도는 판보다 높은지(숫자 셋으로 견줌). 모양이 틀리면 거짓.
pub fn newer_than_running(v: &str) -> bool {
    match (
        ids::version_triplet(v),
        ids::version_triplet(server_version()),
    ) {
        (Some(new), Some(cur)) => new > cur,
        _ => false,
    }
}

/// `v`가 시작 프로그램이 되돌린 판(`ops_update.bad_version`)과 같거나 낮은지. 그런 판은 다시 받지도 바꾸지도
/// 않아요. 더 높은 판이 오면 그냥 견줘서 풀려요. 되돌린 판이 없으면 거짓, `v`의 모양이 틀리면 참이에요.
pub fn rolled_back_blocks(update: &Value, v: &str) -> bool {
    let Some(bad) = update["bad_version"]
        .as_str()
        .and_then(ids::version_triplet)
    else {
        return false;
    };
    ids::version_triplet(v).is_none_or(|t| t <= bad)
}

/// `ops_update`(없으면 `null`).
fn read_update(st: &St) -> Value {
    st.db
        .read_sync(|c| Ok(kv_get(c, UPDATE_KEY)?))
        .ok()
        .flatten()
        .unwrap_or(Value::Null)
}

/// 지금 설치를 요청할 때인지: 프로그램 폴더 · 설치 끝 · '재고 서버 아님' 아님 · 아직 요청 안 함 · 받아 둔 새 판(지금보다
/// 높고 되돌린 판보다 높고 exe가 있음) · 설치 창 · 재시작 대기 아님 · 5분 동안 쓰기 없음. 창 안인데 재시작 대기면 `last_result`를
/// `"skipped"`로 적어요(이미 그렇면 다시 쓰지 않아요. `staged_version`은 그대로).
pub fn install_due(st: &St, now_ms: i64) -> bool {
    let Some(program_dir) = st.cfg.program_dir.as_deref() else {
        return false;
    };
    if setup_done_at(&st.cfg).is_none() || st.mode.not_active() || st.core.switch_requested() {
        return false;
    }
    let update = read_update(st);
    let Some(staged) = update["staged_version"].as_str() else {
        return false;
    };
    if !newer_than_running(staged)
        || rolled_back_blocks(&update, staged)
        || !staged_exe(program_dir, staged).is_file()
        || !in_window(now_ms)
    {
        return false;
    }
    if st.core.win.reboot_pending() == Some(true) {
        if update["last_result"].as_str() != Some("skipped") {
            mark_skipped(st, now_ms);
        }
        return false;
    }
    st.core.quiet_ms(now_ms) >= QUIET_MS
}

/// `ops_update.last_result = "skipped"`(나머지 칸은 그대로).
fn mark_skipped(st: &St, now_ms: i64) {
    let written = st.db.write_sync(move |tx| {
        let mut u = match kv_get(tx, UPDATE_KEY)? {
            Some(Value::Object(m)) => m,
            _ => Map::new(),
        };
        u.insert("last_result".to_string(), json!("skipped"));
        for key in ["last_check_at", "staged_version"] {
            u.entry(key).or_insert(Value::Null);
        }
        kv_set(tx, UPDATE_KEY, &Value::Object(u), now_ms)?;
        Ok(())
    });
    if written.is_err() {
        st.log.line("update_kv", &[]);
    }
    st.log
        .line("update_skipped", &[("why", "reboot_pending".to_string())]);
}

/// 업데이트 직전 사본 폴더 안 파일을 이름의 때(`…-YYYYMMDD-HHMMSS.sqlite`)가 새 것부터 2개만 남기고 지워요 →
/// 지운 파일 이름.
fn prune_pre_update(dir: &Path) -> Vec<String> {
    let Ok(list) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = list
        .flatten()
        .filter(|e| e.path().is_file())
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .filter(|n| n.ends_with(".sqlite"))
        .collect();
    // 이름 끝의 때(15글자)로, 같으면 이름 전체로 견줘요(새 것이 앞).
    let stamp = |n: &str| {
        let stem = n.trim_end_matches(".sqlite");
        stem.get(stem.len().saturating_sub(15)..)
            .unwrap_or("")
            .to_string()
    };
    names.sort_by(|a, b| stamp(b).cmp(&stamp(a)).then_with(|| b.cmp(a)));
    let mut removed = Vec::new();
    for name in names.into_iter().skip(PRE_UPDATE_KEEP) {
        if fs::remove_file(dir.join(&name)).is_ok() {
            removed.push(name);
        }
    }
    removed
}

/// 시작 프로그램에 `version`으로 바꿔 달라고 해요: 업데이트 직전 사본
/// `<D>/backup/pre-update/<지금 판>-to-<v>-<한국 때>.sqlite`(확인 포함, 되돌리기의 하나뿐인 원본이라 디스크에 내림) →
/// 새 것 2개만 남김 → 장부 `pre_update` 줄 →
/// `<P>/switch-request.json` → `switch_requested`. 지금보다 높은 판이 아니면 아무것도 쓰지 않고 `Err("not_newer")`.
pub async fn request_switch(st: &St, version: &str) -> Result<SwitchRequest, String> {
    if !newer_than_running(version) {
        return Err("not_newer".to_string());
    }
    let Some(program_dir) = st.cfg.program_dir.clone() else {
        return Err("no_program_dir".to_string());
    };
    let now = st.clock.now_ms();
    let dir = st.cfg.backup_dir().join("pre-update");
    let name = format!(
        "{}-to-{version}-{}.sqlite",
        server_version(),
        kst_stamp(now)
    );
    let dest = dir.join(&name);
    let snap_st = Arc::clone(st);
    let snap_dest = dest.clone();
    let snap_dir = dir.clone();
    let (chg, removed) = tokio::task::spawn_blocking(move || {
        let chg = full::snapshot(&snap_st, &snap_dest).map_err(|e| e.code())?;
        sync_file(&snap_dest).map_err(|_| "io".to_string())?;
        Ok::<_, String>((chg, prune_pre_update(&snap_dir)))
    })
    .await
    .map_err(|_| "pre_update".to_string())??;
    let size = fs::metadata(&dest).map(|m| m.len() as i64).unwrap_or(0);
    let epoch = st.settings.epoch();
    let local = format!("backup/pre-update/{name}");
    st.db
        .write(move |tx| {
            let run_id = crate::backup::ledger_start(tx, "pre_update", &name, &epoch, None, now)?;
            tx.execute(
                "UPDATE backup_runs SET finished_at = ?2, ok = 1, chg_max = ?3, total_size = ?4,
                     local_path = ?5
                 WHERE run_id = ?1",
                params![run_id, now, chg, size, local],
            )?;
            for old in removed {
                tx.execute(
                    "UPDATE backup_runs SET removed_at = ?2
                     WHERE kind = 'pre_update' AND local_path = ?1 AND removed_at IS NULL",
                    params![format!("backup/pre-update/{old}"), now],
                )?;
            }
            Ok(())
        })
        .await
        .map_err(|_| "db".to_string())?;
    let req = SwitchRequest {
        v: 1,
        version: version.to_string(),
        pre_update_db: dest,
        requested_at: now,
    };
    let text = serde_json::to_string(&req).map_err(|_| "io".to_string())?;
    fs::create_dir_all(&program_dir).map_err(|_| "io".to_string())?;
    write_whole_file(&program_dir.join("switch-request.json"), &text)
        .map_err(|_| "io".to_string())?;
    st.core.set_switch_requested();
    st.log
        .line("switch_requested", &[("version", version.to_string())]);
    Ok(req)
}
