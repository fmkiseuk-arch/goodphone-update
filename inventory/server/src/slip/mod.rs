//! 판매 ② 접수(코드 이름 `slip`, 약속 `2026-12-18-sales2-contracts.md`). 판매사가 [접수 확정]을 누르면
//! 몸을 검사하고, 장부 줄을 만들어 잠가 저장한 뒤, 출퇴근 입구로 '굳폰' 탭에 한 줄을 넣어요.

pub mod api;
pub mod body;
pub mod create;
pub mod lists;
pub mod lock;
pub mod mask;
pub mod names;
pub mod row;
pub mod send;
pub mod store;

use crate::error::{ApiError, Code};
use crate::events::{Actor, Role};
use crate::limits::LEDGER_RETRY_MAX_MS;
use crate::St;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use std::sync::{Mutex, PoisonError};

/// 접수를 누른 사람(약속 2-1). 관리자는 `name`이 '관리자'예요.
#[derive(Clone, Debug)]
pub struct Who {
    pub name: String,
    pub gen: Option<String>,
    pub role: Role,
    pub device_id: Option<i64>,
    pub display: Option<String>,
}

impl Who {
    /// 개통실·관리자(매장·판매자를 `as`로 골라요).
    pub fn office(&self) -> bool {
        matches!(self.role, Role::Office | Role::Admin)
    }

    /// 기록의 '누가'.
    pub fn actor(&self) -> Actor {
        Actor {
            name: Some(self.name.clone()),
            gen: self.gen.clone(),
            role: self.role,
            display: self.display.clone(),
            device_id: self.device_id,
        }
    }
}

/// 접수 상태: 열쇠 기억과 장부 넣기 자물쇠(서버 전체에서 한 번에 하나, 약속 0-3).
pub struct SlipCtx {
    key: Mutex<Option<[u8; 32]>>,
    pub send: tokio::sync::Mutex<()>,
    /// 장부 목록을 마지막으로 받아 본 때(성공·실패 모두, 메모리에만).
    lists_try: Mutex<Option<i64>>,
    /// 열쇠 맡기기가 마지막으로 실패한 때(메모리에만, 10분 뒤 다시 해요).
    escrow_fail: Mutex<Option<i64>>,
    /// 마지막 실패가 입구에 다른 열쇠가 있어서(`vault_exists`)인지. 관리자 [이 PC 열쇠 맡기기]는 이때만 보여요(새 눈 I2).
    escrow_clash: Mutex<bool>,
}

impl Default for SlipCtx {
    fn default() -> Self {
        SlipCtx::new()
    }
}

impl SlipCtx {
    pub fn new() -> SlipCtx {
        SlipCtx {
            key: Mutex::new(None),
            send: tokio::sync::Mutex::new(()),
            lists_try: Mutex::new(None),
            escrow_fail: Mutex::new(None),
            escrow_clash: Mutex::new(false),
        }
    }

    /// 입구에서 다시 받은 열쇠를 기억하고, 맡기기 실패 표시를 지워요.
    pub fn set_key(&self, key: [u8; 32]) {
        *self.key.lock().unwrap_or_else(PoisonError::into_inner) = Some(key);
        *self
            .escrow_fail
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = None;
        *self
            .escrow_clash
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = false;
    }

    /// 열쇠 맡기기가 입구에 다른 열쇠가 있어 실패한 채인지(잠깐 안 닿은 것은 아니에요).
    pub fn escrow_clash(&self) -> bool {
        *self
            .escrow_clash
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// 열쇠 맡기기가 실패한 채인지(다음 시도 전까지).
    pub fn escrow_failed(&self) -> bool {
        self.escrow_fail
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_some()
    }

    /// 장부 목록을 받아 본 때를 적어요.
    pub fn note_lists_try(&self, at: i64) {
        *self
            .lists_try
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(at);
    }

    /// 장부 목록을 마지막으로 받아 본 때.
    pub fn lists_tried_at(&self) -> Option<i64> {
        *self
            .lists_try
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// 보여 줄 때 쓰는 열쇠(사장님 결정 2026-12-19, 2번: 손님 값을 가리지 않고 보여요). [`Slip::key`]와 같지만
    /// 읽기만 하는 길이라 열쇠 파일을 새로 만들지 않고(읽은 바이트를 그대로 확인해요), 없거나 틀리거나 못 읽으면
    /// `None`(가린 값으로 보여요).
    pub async fn view_key(&self, st: &St) -> Option<[u8; 32]> {
        if let Some(k) = *self.key.lock().unwrap_or_else(PoisonError::into_inner) {
            return Some(k);
        }
        let k = lock::read_key(&st.cfg.data_dir)?;
        if !st.db.read(move |c| Ok(lock::fits(c, &k)?)).await.ok()? {
            return None;
        }
        *self.key.lock().unwrap_or_else(PoisonError::into_inner) = Some(k);
        Some(k)
    }

    /// 접수 열쇠(약속 1-6): 기억한 것, 없으면 `slip.key` 파일. 파일이 없을 때 새로 만드는 것은 DB에 접수가 하나도
    /// 없을 때뿐이에요. 열쇠가 없거나 틀리면(가장 최근 접수를 못 풀면) `None`(옛 접수를 못 읽게 새로 만들거나
    /// 틀린 열쇠로 잠그지 않아요).
    pub async fn key(&self, st: &St) -> Result<Option<[u8; 32]>, ApiError> {
        if let Some(k) = *self.key.lock().unwrap_or_else(PoisonError::into_inner) {
            return Ok(Some(k));
        }
        let has_slips = st.db.read(|c| Ok(store::has_any(c)?)).await?;
        match lock::load_or_make(&st.cfg.data_dir, has_slips) {
            Ok(k) => {
                if !st.db.read(move |c| Ok(lock::fits(c, &k)?)).await? {
                    return Ok(None);
                }
                *self.key.lock().unwrap_or_else(PoisonError::into_inner) = Some(k);
                Ok(Some(k))
            }
            Err(lock::KeyErr::Missing | lock::KeyErr::Bad) => Ok(None),
            Err(lock::KeyErr::Io(_)) => Err(ApiError::of(Code::Internal)),
        }
    }
}

/// 열쇠 맡기기(약속 0-3 · 1-6, 뒤의 일 시계 6¾ 맨 앞): 열쇠 파일이 있고 맡긴 표시가 그 지문과 다르면 입구에
/// `vault_put`. 받으면 표시를 적고, 실패하면(다른 열쇠가 이미 맡겨짐 `vault_exists` 등) 오류 표에
/// `slip_key_escrow`를 올리고 10분 뒤 다시 해요. 접수는 막지 않아요. 입구를 불렀으면 참이에요.
pub async fn escrow(st: &St) -> bool {
    let now = st.clock.now_ms();
    let failed_at = *st
        .slip
        .escrow_fail
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if failed_at.is_some_and(|at| (0..LEDGER_RETRY_MAX_MS).contains(&(now - at))) {
        return false;
    }
    escrow_now(st).await
}

/// [`escrow`]와 같은 일을 10분 쉬지 않고 바로 해요: 사람이 [PC 옮기기]를 눌렀을 때예요(다시 누르면 다시 해 봐야 해요).
pub async fn escrow_now(st: &St) -> bool {
    let Some(key) = lock::read_key(&st.cfg.data_dir) else {
        return false;
    };
    let due = st
        .db
        .read(move |c| Ok(lock::escrow_due(c, &key)?))
        .await
        .unwrap_or(false);
    if !due {
        return false;
    }
    let result = st.door.vault_put(&BASE64.encode(key)).await;
    let now = st.clock.now_ms();
    match result {
        Ok(()) => {
            let saved = st
                .db
                .write(move |tx| Ok(lock::mark_escrowed(tx, &key, now)?))
                .await;
            *st.slip
                .escrow_fail
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = None;
            *st.slip
                .escrow_clash
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = false;
            let outcome = if saved.is_ok() { "ok" } else { "mark_failed" };
            st.log
                .line("slip_key_escrow", &[("result", outcome.to_string())]);
        }
        Err(e) => {
            *st.slip
                .escrow_fail
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = Some(now);
            *st.slip
                .escrow_clash
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = matches!(
                &e,
                crate::door::DoorErr::Refused { code, .. } if code == "vault_exists"
            );
            st.core.note_error("slip_key_escrow", now);
            let code = match &e {
                crate::door::DoorErr::Refused { code, .. } => code.clone(),
                crate::door::DoorErr::Down(state) => state.as_str().to_string(),
            };
            st.log.line("slip_key_escrow", &[("result", code)]);
        }
    }
    true
}
