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
use crate::St;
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
        }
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

    /// 접수 열쇠(약속 1-6): 기억한 것, 없으면 `slip.key` 파일. 파일이 없을 때 새로 만드는 것은 DB에 접수가 하나도
    /// 없을 때뿐이에요. 열쇠가 없거나 틀리면 `None`(옛 접수를 못 읽게 새로 만들지 않아요).
    pub async fn key(&self, st: &St) -> Result<Option<[u8; 32]>, ApiError> {
        if let Some(k) = *self.key.lock().unwrap_or_else(PoisonError::into_inner) {
            return Ok(Some(k));
        }
        let has_slips = st.db.read(|c| Ok(store::has_any(c)?)).await?;
        match lock::load_or_make(&st.cfg.data_dir, has_slips) {
            Ok(k) => {
                *self.key.lock().unwrap_or_else(PoisonError::into_inner) = Some(k);
                Ok(Some(k))
            }
            Err(lock::KeyErr::Missing | lock::KeyErr::Bad) => Ok(None),
            Err(lock::KeyErr::Io(_)) => Err(ApiError::of(Code::Internal)),
        }
    }
}
