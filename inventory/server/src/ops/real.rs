//! 진짜 `Ops`(계획 3a Task 15): 1B 서버 상태 자리(`GET /pc/api/status`·`POST /pc/api/update-now`·맨 위 알림)에
//! 백업·업데이트·윈도우·연결 프로그램·드라이브·되살림의 값을 넣어요.
//!
//! `Ops`의 함수는 막지 않는 함수라서 비동기 일꾼 위에서 불려요. 그래서 DB·파일·윈도우를 읽는 값은 모두 사본에
//! 두고 돌려주기만 해요. 사본은 `refresh`(부르는 쪽이 읽기 전에 기다려요)가 막는 일 자리(`spawn_blocking`)에서
//! 새로 만들어요. 서버 상태를 `Weak`로 들고 있어서 서로 붙잡지 않아요. 상태가 사라졌으면 `NoOps`의 값이에요.

use super::status::{backup_part, update_part};
use super::{
    kv_get, setup_done_at, CLAIMED_KEY, RESTORED_NOTICE_MS, ROLLED_BACK_KEY, STALE_MS,
};
use crate::backup::last_run;
use crate::error::{ApiError, Code};
use crate::pc::ops::{NoOps, Ops};
use crate::update::fetch::staged_exe;
use crate::update::install::{newer_than_running, rolled_back_blocks};
use crate::{AppState, St};
use serde_json::{json, Value};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, PoisonError, RwLock, Weak};

/// 드라이브(`{used_mb, free_mb, at}`, 상태 보내기가 적어요).
const DRIVE_KEY: &str = "ops_drive";
/// 되살린 기록(`{backup_at, at}`, 되살리기가 적어요).
const RESTORED_KEY: &str = "ops_restored";
/// 업데이트 기록(되돌린 판 `bad_version`을 보려고 그대로 읽어요. 보여 주는 값은 `update_part`의 세 칸).
const UPDATE_KEY: &str = "ops_update";

/// 읽어 둔 값. 읽지 못한 칸은 `NoOps`와 같은 '아직 몰라요'예요.
#[derive(Clone)]
struct Snapshot {
    backup: Value,
    update: Value,
    windows: Value,
    cloudflared: Value,
    drive: Value,
    restored: Value,
    /// 새 판을 되돌리면서 DB도 돌아간 기록(`{data_at, at}`). 맨 위 줄만 써요.
    rolled_back: Value,
    /// 설치 끝 때.
    setup_done_at: Option<i64>,
    /// 재고 서버가 된 때(설치를 끝내기 전에만 적혀요).
    claimed_at: Option<i64>,
    /// 지금 판 번호의 마지막 성공한 full이 끝난 때.
    last_full_ok_at: Option<i64>,
    /// 받아 둔 새 판이 지금보다 높고, 되돌린 판보다 높고, 그 exe가 있는지.
    staged_ready: bool,
    /// 윈도우가 재시작을 기다리는지.
    reboot_pending: Option<bool>,
    /// 스마트 앱 컨트롤.
    sac: &'static str,
}

impl Snapshot {
    /// 지금 값을 읽어요(막는 함수: DB·파일·윈도우).
    fn read(st: &St) -> Snapshot {
        let win = &st.core.win;
        let (hours_start, hours_end) = win.active_hours();
        let (cf_version, cf_service) = win.cloudflared();
        let reboot_pending = win.reboot_pending();
        let sac = win.smart_app_control();
        let epoch = st.settings.epoch();
        let kv = st
            .db
            .read_sync(move |c| {
                Ok((
                    kv_get(c, DRIVE_KEY)?,
                    kv_get(c, RESTORED_KEY)?,
                    last_run(c, "full", &epoch, true)?,
                    kv_get(c, UPDATE_KEY)?,
                    kv_get(c, CLAIMED_KEY)?,
                    kv_get(c, ROLLED_BACK_KEY)?,
                ))
            })
            .ok();
        let (drive, restored, last_full, stored_update, claimed, rolled_back) =
            kv.unwrap_or((None, None, None, None, None, None));
        let stored_update = stored_update.unwrap_or(Value::Null);
        let drive = drive.unwrap_or(Value::Null);
        let restored = restored
            .filter(|r| r["backup_at"].is_i64() && r["at"].is_i64())
            .map(|r| json!({ "backup_at": r["backup_at"], "at": r["at"] }))
            .unwrap_or(Value::Null);
        let rolled_back = rolled_back
            .filter(|r| r["data_at"].is_i64() && r["at"].is_i64())
            .unwrap_or(Value::Null);
        let update = update_part(st);
        let staged_ready = match (
            st.cfg.program_dir.as_deref(),
            update["staged_version"].as_str(),
        ) {
            (Some(dir), Some(v)) => {
                newer_than_running(v)
                    && !rolled_back_blocks(&stored_update, v)
                    && staged_exe(dir, v).is_file()
            }
            _ => false,
        };
        Snapshot {
            backup: backup_part(st),
            update,
            windows: json!({
                "build": win.build().as_deref().and_then(super::status::clean),
                "active_hours_start": hours_start.filter(|h| *h <= 23),
                "active_hours_end": hours_end.filter(|h| *h <= 23),
                "reboot_pending": reboot_pending,
                "smart_app_control": sac,
            }),
            cloudflared: json!({
                "version": cf_version.as_deref().and_then(super::status::clean),
                "service": cf_service,
            }),
            drive: json!({
                "used_mb": drive["used_mb"].as_u64(),
                "free_mb": drive["free_mb"].as_u64(),
            }),
            restored,
            rolled_back,
            setup_done_at: setup_done_at(&st.cfg),
            claimed_at: claimed.and_then(|v| v.as_i64()),
            last_full_ok_at: last_full.map(|r| r.finished_at.unwrap_or(r.started_at)),
            staged_ready,
            reboot_pending,
            sac,
        }
    }
}

/// 진짜 `Ops`.
pub struct RealOps {
    st: Weak<AppState>,
    snap: RwLock<Snapshot>,
}

impl RealOps {
    /// 서버 상태를 `Weak`로 들고, 처음 사본을 바로 읽어요(`build_state`는 런타임 밖이에요).
    pub fn new(st: &St) -> RealOps {
        RealOps {
            st: Arc::downgrade(st),
            snap: RwLock::new(Snapshot::read(st)),
        }
    }

    fn snap(&self) -> Snapshot {
        self.snap
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl Ops for RealOps {
    fn report(&self) -> Value {
        let Some(st) = self.st.upgrade() else {
            return NoOps.report();
        };
        let s = self.snap();
        json!({
            "restarts": st.core.restarts(),
            "errors": st.core.errors(),
            "backup": s.backup,
            "update": s.update,
            "windows": s.windows,
            "cloudflared": s.cloudflared,
            "drive": s.drive,
            "restored": s.restored,
            "rolled_back": s.rolled_back,
        })
    }

    /// `setup_open`이나 `backup_stale` → `restored` → `rolled_back` → `sac_on`(해당하는 것만). `setup_open`은 재고 서버가 된 지
    /// 36시간이 넘도록 [끝내기]를 안 눌러 백업을 안 하고 있음이에요(점검 OPSSAFE-4). '재고 서버 아님'에서는 안 줘요.
    fn notices(&self) -> Vec<&'static str> {
        let Some(st) = self.st.upgrade() else {
            return Vec::new();
        };
        let now = st.clock.now_ms();
        let s = self.snap();
        let mut out = Vec::new();
        match s.setup_done_at {
            Some(done) => {
                let since = done.max(s.last_full_ok_at.unwrap_or(i64::MIN));
                if now - since > STALE_MS {
                    out.push("backup_stale");
                }
            }
            None if st.mode.not_active() => {}
            None => {
                if s.claimed_at.is_some_and(|at| now - at > STALE_MS) {
                    out.push("setup_open");
                }
            }
        }
        for (code, record) in [("restored", &s.restored), ("rolled_back", &s.rolled_back)] {
            if record["at"]
                .as_i64()
                .is_some_and(|at| now - at < RESTORED_NOTICE_MS)
            {
                out.push(code);
            }
        }
        if matches!(s.sac, "on" | "eval") {
            out.push("sac_on");
        }
        out
    }

    /// 프로그램 폴더 · 받아 둔 새 판(지금보다 높고 exe가 있음) · 재시작 대기 아님 · 아직 판 바꾸기를 요청하지 않음.
    fn can_update_now(&self) -> bool {
        let Some(st) = self.st.upgrade() else {
            return false;
        };
        let s = self.snap();
        st.cfg.program_dir.is_some()
            && s.staged_ready
            && s.reboot_pending != Some(true)
            && !st.core.switch_requested()
    }

    /// 할 수 없으면 409 `bad_state`. 되면 [지금 업데이트]를 표시만 해요(바꾸기 요청은 `tick`이 해요).
    fn update_now(&self) -> Result<(), ApiError> {
        let Some(st) = self.st.upgrade() else {
            return Err(ApiError::of(Code::BadState));
        };
        if !self.can_update_now() {
            return Err(ApiError::of(Code::BadState));
        }
        st.core.set_update_now(st.clock.now_ms());
        st.log.line("update_now", &[]);
        Ok(())
    }

    /// 사본을 막는 일 자리에서 새로 읽어요. 상태가 사라졌거나 읽기 일이 실패하면 사본은 그대로예요.
    fn refresh(&self) -> Pin<Box<dyn Future<Output = ()> + Send + '_>> {
        Box::pin(async move {
            let Some(st) = self.st.upgrade() else {
                return;
            };
            if let Ok(snap) = tokio::task::spawn_blocking(move || Snapshot::read(&st)).await {
                *self.snap.write().unwrap_or_else(PoisonError::into_inner) = snap;
            }
        })
    }
}
