//! 뒤의 일 시계(계획 3a Task 16): `TICK_EVERY`마다 한 번, 차례대로 살아 있다는 표시와 쓰기 수 → 업데이트 결과
//! 파일 → 연결 프로그램 `probe` 부탁(3b Task 6) → 살피기(오류 표) → 전체 또는 사진 → 바뀐 줄 → 상태 →
//! 업데이트 확인 → 판 바꾸기 요청 → 날이 바뀌면 정리.
//!
//! 한 일이 실패해도 다음 일로 가요(백업·업데이트 확인의 실패는 그 일이 오류 표에 남기고, 상태 보내기·정리의
//! 실패는 로그 한 줄이에요). 이름은 그 일을 했을 때(성공 여부와 상관없이) 차례대로 넣어요. DB·파일·윈도우를
//! 읽는 판단(`*_due`·살피기·정리)은 막는 일 자리(`spawn_blocking`)에서 해요.

use super::runlog;
use super::{kst_stamp_ms, kv_get, kv_set, status, QUIET_NOW_MS, ROLLED_BACK_KEY};
use crate::backup::{delta, full, photos as photo_backup};
use crate::door::DoorState;
use crate::log::io_kind;
use crate::pc::notices::CLOCK_NOTICE_MS;
use crate::update::fetch::{check_and_fetch, check_due, staged_exe};
use crate::update::install::{install_due, newer_than_running, request_switch, rolled_back_blocks};
use crate::{clock, ids, photos, St};
use serde_json::{json, Map, Value};
use std::io;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;

/// `tick` 사이의 쉼(끝난 뒤부터 세요).
pub const TICK_EVERY: Duration = Duration::from_secs(30);
/// [지금 업데이트]가 조용해지기를 기다리는 가장 긴 때(10분). 지나면 거두고 `update_install`을 남겨요.
pub const UPDATE_NOW_WAIT_MS: i64 = 600_000;

/// 시작 프로그램이 판 바꾸기의 결과를 적는 파일(`<D>/update-result.json`).
const RESULT_FILE: &str = "update-result.json";
const UPDATE_KEY: &str = "ops_update";

/// 한 번 돌아요 → 이번에 한 일의 이름(차례대로).
pub async fn tick(st: &St) -> Vec<&'static str> {
    let mut did = Vec::new();

    // 1. 살아 있다는 표시 · 쓰기 수 · 업데이트 결과 파일.
    let now = st.clock.now_ms();
    let result = blocking(st, move |st| {
        if let Err(e) = runlog::beat(&st.cfg.data_dir, now) {
            st.log.line("run_record", &[("kind", io_kind(&e))]);
        }
        st.core.observe_writes(st.db.write_count(), now);
        read_result(st)
    })
    .await
    .flatten();
    if let Some(result) = result {
        apply_result(st, result).await;
        did.push("update_result");
    }
    // 연결 프로그램 업데이트(예약 작업)가 부탁한 `probe`에 답해요(계획 3b Task 6).
    if crate::cfupdate::answer_probe_request(st).await {
        did.push("cf_probe");
    }

    // 2. 살피기(오류 표에만 남겨요).
    let now = st.clock.now_ms();
    blocking(st, move |st| look_around(st, now)).await;

    // 3. 전체, 아니면 사진.
    let now = st.clock.now_ms();
    if due(st, move |st| full::full_due(st, now)).await {
        let _ = full::run_full(st).await;
        did.push("full");
    } else if due(st, move |st| photo_backup::photos_due(st, now)).await {
        let _ = photo_backup::run_photos(st).await;
        did.push("photos");
    }

    // 4. 바뀐 줄.
    let now = st.clock.now_ms();
    if let Some(plan) = blocking(st, move |st| delta::delta_due(st, now))
        .await
        .flatten()
    {
        let _ = delta::run_delta(st, plan).await;
        did.push("delta");
    }

    // 5. 상태.
    let now = st.clock.now_ms();
    if let Some(reason) = blocking(st, move |st| status::status_due(st, now))
        .await
        .flatten()
    {
        match status::send(st, reason).await {
            Ok(()) => st.core.status_send_ok(),
            Err(code) => {
                st.core.status_send_failed(reason, st.clock.now_ms());
                st.log.line(
                    "status_send_failed",
                    &[("reason", reason.to_string()), ("code", code)],
                );
            }
        }
        did.push("status");
    }

    // 6. 업데이트 확인(실패는 `check_and_fetch`가 오류 표에 남겨요).
    let now = st.clock.now_ms();
    if due(st, move |st| check_due(st, now)).await {
        let _ = check_and_fetch(st).await;
        did.push("update_check");
    }

    // 6½. 판매 받기(약속 0-3): 매일 09:15, 되살린 뒤 파일이 없으면 바로. 받기는 뒤에서 돌고 기다리지 않아요.
    let now = st.clock.now_ms();
    let started = blocking(st, move |st| {
        let why = crate::sales::due::due(&crate::sales::due::due_in(st, now)?)?;
        crate::sales::fetch::start(st, "auto", why).ok()
    })
    .await
    .flatten();
    if matches!(started, Some((_, true))) {
        did.push("sales");
    }

    // 6¾. 판매 접수(약속 0-3): 열쇠 맡기기 → 못 넣은 접수 다시 넣기 → 멈춤 알림 → 장부 목록 매일 받기(뒤에서 돌고
    // 기다리지 않아요).
    if crate::slip::escrow(st).await {
        did.push("slip_key");
    }
    if crate::slip::send::tick(st).await.tried > 0 {
        did.push("slips");
    }
    if crate::slip::send::stuck_alert(st).await {
        did.push("ledger_stuck");
    }
    let started = blocking(st, |st| {
        let due = crate::slip::lists::due(st);
        if due {
            // 받기가 시작되기 전의 다음 `tick`이 또 시작하지 않게 미리 적어요.
            st.slip.note_lists_try(st.clock.now_ms());
        }
        due
    })
    .await
    .unwrap_or(false);
    if started {
        let one = Arc::clone(st);
        tokio::spawn(async move {
            let _ = crate::slip::lists::fetch_now(&one).await;
        });
        did.push("ledger_lists");
    }

    // 6⅞. 서식지(판매 ③ 약속 1-10): 켠 뒤 처음 한 번, 위치표가 있고 없는 바탕 그림이 있으면 미리 받기(뒤에서 돌고
    // 기다리지 않아요).
    if crate::forms::bg::boot_check(st).await {
        did.push("forms_boot");
    }

    // 7. 판 바꾸기 요청: [지금 업데이트]를 눌렀으면 그것만(60초 조용하면), 아니면 새벽 설치 창.
    let now = st.clock.now_ms();
    match st.core.update_now_since() {
        Some(since) => {
            if st.core.switch_requested() {
                st.core.clear_update_now();
            } else if st.core.quiet_ms(now) >= QUIET_NOW_MS {
                st.core.clear_update_now();
                switch_to_staged(st, "now").await;
                did.push("switch");
            } else if now - since >= UPDATE_NOW_WAIT_MS {
                st.core.clear_update_now();
                st.core.note_error("update_install", now);
                st.log.line("update_now_expired", &[]);
            }
        }
        None => {
            if due(st, move |st| install_due(st, now)).await {
                switch_to_staged(st, "window").await;
                did.push("switch");
            }
        }
    }

    // 8. 날이 바뀌었으면 정리(켠 뒤 첫 `tick`은 견줄 날이 없어요).
    let now = st.clock.now_ms();
    let today = clock::kst_date(now);
    let before = st.core.swap_tick_day(today.clone());
    if before.is_some_and(|day| day != today) {
        blocking(st, move |st| prune(st, now)).await;
        did.push("prune");
    }
    did
}

/// `TICK_EVERY`마다 `tick`을 돌려요(첫 `tick`은 바로, 그 뒤 끝날 때마다 30초 쉬고. 한 번에 하나). 한 `tick`이
/// panic 해도 시계는 다음 `tick`으로 가요. 손잡이를 `abort`하면 돌고 있던 `tick`도 멈춰요.
pub fn start(st: &St) -> JoinHandle<()> {
    let st = Arc::clone(st);
    tokio::spawn(async move {
        loop {
            let one = Arc::clone(&st);
            let mut running = AbortOnDrop(tokio::spawn(async move {
                tick(&one).await;
            }));
            if let Err(e) = (&mut running.0).await {
                if e.is_panic() {
                    st.log.line("tick_panic", &[]);
                }
            }
            tokio::time::sleep(TICK_EVERY).await;
        }
    })
}

/// 놓으면 그 일을 멈춰요(바깥 시계를 `abort`하면 안의 `tick`도 멈추게요).
struct AbortOnDrop(JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// 막는 일 자리에서 `f`를 돌려요. 그 일이 panic 하면 `None`이에요.
async fn blocking<T, F>(st: &St, f: F) -> Option<T>
where
    T: Send + 'static,
    F: FnOnce(&St) -> T + Send + 'static,
{
    let st = Arc::clone(st);
    tokio::task::spawn_blocking(move || f(&st)).await.ok()
}

/// 막는 일 자리에서 '할 때인지'를 봐요(panic 하면 아니에요).
async fn due<F>(st: &St, f: F) -> bool
where
    F: FnOnce(&St) -> bool + Send + 'static,
{
    blocking(st, f).await.unwrap_or(false)
}

/// 업데이트 결과 파일의 값: 결과(`installed`·`rolled_back`·`refused`)와 판(`숫자.숫자.숫자`일 때만).
type UpdateResult = (&'static str, Option<String>);

/// `<D>/update-result.json`: 없거나 읽지 못하면 `None`. 있으면 `Some(Some((installed|rolled_back|refused, 판)))`, 모양이
/// 틀리면 `Some(None)`.
fn read_result(st: &St) -> Option<Option<UpdateResult>> {
    let text = std::fs::read_to_string(st.cfg.data_dir.join(RESULT_FILE)).ok()?;
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if v.get("v").and_then(Value::as_i64) != Some(1) {
        return Some(None);
    }
    let result = match v.get("result").and_then(Value::as_str) {
        Some("installed") => "installed",
        Some("rolled_back") => "rolled_back",
        Some("refused") => "refused",
        _ => return Some(None),
    };
    let version = v
        .get("version")
        .and_then(Value::as_str)
        .filter(|s| ids::version_triplet(s).is_some())
        .map(str::to_string);
    Some(Some((result, version)))
}

/// 결과를 `ops_update`(`last_check_at`은 그대로, `staged_version`은 비움)에 적고 파일을 지워요. `rolled_back`이면
/// 그 판을 `bad_version`으로 적고(그 판과 그보다 낮은 판은 다시 받지도 바꾸지도 않아요) 오류 표에 남겨요. 모양이
/// 틀린 파일은 적지 않고 지워요. DB에 적지 못했으면 파일을 두고 다음 `tick`에 다시 해요. `refused`(시작 프로그램이
/// 바꾸기 요청을 거절함, 점검 O3)는 `ops_update`를 그대로 두고 '요청함'만 풀어 다음에 다시 하게 하고 오류 표에
/// `update_install`을 남겨요. 되돌리기로 DB도 업데이트 직전 사본으로 돌아갔으면 그 사본의 때를 같이 적어요(맨 위 줄
/// `rolled_back`이 그 뒤에 넣은 것을 다시 하라고 말해요, 최종 점검 CRASH-1).
async fn apply_result(st: &St, result: Option<UpdateResult>) {
    let path = st.cfg.data_dir.join(RESULT_FILE);
    let Some((result, version)) = result else {
        st.log.line("update_result_bad", &[]);
        remove_result(st, &path);
        return;
    };
    let now = st.clock.now_ms();
    if result == "refused" {
        st.core.clear_switch_requested();
        remove_result(st, &path);
        st.core.note_error("update_install", now);
        st.log
            .line("update_result", &[("result", result.to_string())]);
        return;
    }
    let data_at = match (&version, result) {
        (Some(v), "rolled_back") => {
            let v = v.clone();
            blocking(st, move |st| rolled_back_data_at(st, &v))
                .await
                .flatten()
        }
        _ => None,
    };
    let written = st
        .db
        .write(move |tx| {
            if let Some(data_at) = data_at {
                let v = json!({ "data_at": data_at, "at": now });
                kv_set(tx, ROLLED_BACK_KEY, &v, now)?;
            }
            let mut u = match kv_get(tx, UPDATE_KEY)? {
                Some(Value::Object(m)) => m,
                _ => Map::new(),
            };
            u.entry("last_check_at").or_insert(Value::Null);
            u.insert("last_result".to_string(), json!(result));
            u.insert("staged_version".to_string(), Value::Null);
            if let (Some(v), "rolled_back") = (version, result) {
                u.insert("bad_version".to_string(), json!(v));
            }
            kv_set(tx, UPDATE_KEY, &Value::Object(u), now)?;
            Ok(())
        })
        .await;
    if written.is_err() {
        st.log
            .line("update_result_failed", &[("result", result.to_string())]);
        return;
    }
    remove_result(st, &path);
    if result == "rolled_back" {
        st.core.note_error("rolled_back", now);
    }
    st.log
        .line("update_result", &[("result", result.to_string())]);
}

/// `version`을 되돌리면서 DB도 바꿨으면 지금 자료의 때(업데이트 직전 사본을 뜬 때). 시작 프로그램이 되돌리기 전 DB를
/// `<D>/db/before-rollback-<옛 판>-to-<version>-<한국 때>/`로 옮겨 두니(`launcher::rollback_aside_dir`), DB가 든 그런
/// 폴더 가운데 가장 새 것의 이름에 든 때예요. 되돌리기를 그만뒀으면 DB를 제자리로 돌려놔서 없어요.
fn rolled_back_data_at(st: &St, version: &str) -> Option<i64> {
    let db = st.cfg.db_path();
    let to = format!("-to-{version}-");
    std::fs::read_dir(db.parent()?)
        .ok()?
        .flatten()
        .filter(|e| e.path().join(db.file_name().unwrap_or_default()).is_file())
        .filter_map(|e| {
            let name = e.file_name();
            let rest = name.to_str()?.strip_prefix("before-rollback-")?;
            kst_stamp_ms(rest.split_once(to.as_str())?.1)
        })
        .max()
}

fn remove_result(st: &St, path: &std::path::Path) {
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => st
            .log
            .line("update_result_remove_failed", &[("kind", io_kind(&e))]),
    }
}

/// 살피기: PC 시계 5분 넘게 틀림 · 스마트 앱 컨트롤 켜짐 · 디스크 모자람 · 입구가 안 됨(불러 본 적이 있을 때만).
/// 이어지는 상태라 시작할 때 오류 표에 적고, 이어지는 동안은 한 시간에 한 번까지만 다시 적어요.
fn look_around(st: &St, now: i64) {
    let core = &st.core;
    let clock_off = st
        .clock
        .pc_minus_google_ms()
        .is_some_and(|d| d.unsigned_abs() > CLOCK_NOTICE_MS.unsigned_abs());
    core.note_condition("clock_off", clock_off, now);
    let sac_on = matches!(core.win.smart_app_control(), "on" | "eval");
    core.note_condition("sac_on", sac_on, now);
    core.note_condition("disk_low", photos::disk_low(st), now);
    let door = st.door.status();
    let door_down = door.state != DoorState::Ok && door.last_try_at.is_some();
    core.note_condition("door_down", door_down, now);
}

/// 받아 둔 새 판(지금보다 높고 되돌린 판보다 높고 exe가 있음)으로 바꿔 달라고 해요. 없거나 요청이 실패하면
/// `update_install`.
async fn switch_to_staged(st: &St, why: &'static str) {
    let staged = blocking(st, |st| {
        let dir = st.cfg.program_dir.clone()?;
        let update = st
            .db
            .read_sync(|c| Ok(kv_get(c, UPDATE_KEY)?))
            .ok()
            .flatten()?;
        let v = update.get("staged_version")?.as_str()?.to_string();
        (newer_than_running(&v)
            && !rolled_back_blocks(&update, &v)
            && staged_exe(&dir, &v).is_file())
        .then_some(v)
    })
    .await
    .flatten();
    let failed = match staged {
        Some(v) => request_switch(st, &v).await.err(),
        None => Some("no_staged".to_string()),
    };
    if let Some(code) = failed {
        st.core.note_error("update_install", st.clock.now_ms());
        st.log.line(
            "update_switch_failed",
            &[("why", why.to_string()), ("code", code)],
        );
    }
}

/// 날마다 정리: 30일보다 오래된 로그 파일(PC 시각) · 7일보다 오래된 PC 안 사본.
fn prune(st: &St, now: i64) {
    if let Err(e) = runlog::prune_logs(&st.cfg.data_dir, st.clock.pc_now_ms()) {
        st.log.line(
            "prune_failed",
            &[("what", "logs".to_string()), ("kind", io_kind(&e))],
        );
    }
    if let Err(e) = full::prune_local(st, now) {
        st.log.line(
            "prune_failed",
            &[("what", "local".to_string()), ("kind", io_kind(&e))],
        );
    }
}
