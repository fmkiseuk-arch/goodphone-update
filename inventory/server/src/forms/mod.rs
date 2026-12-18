//! 판매 ③ 서식지 인쇄(약속 문서 `2026-12-18-sales3-contracts.md`): 관리자가 넣은 칸 위치표를 검사·저장하고,
//! 바탕 그림을 받아 두고, 장 확인과 서식지 설정을 PC에 내줘요. 진짜 위치표·그림은 저장소에 없어요.

pub mod api;
pub mod bg;
pub mod kit;
pub mod store;

use kit::KitInfo;
use std::sync::{Arc, Mutex};

/// 지금 위치표 기억의 열쇠와 값: (판 `v`, 넣은 때 `at`, 바뀜 번호 `chg`, 검사한 것).
pub type KitCache = Option<(String, i64, i64, Arc<KitInfo>)>;

/// 서식지 일의 기억.
#[derive(Default)]
pub struct FormsCtx {
    /// 지금 위치표(DB 줄의 `v`·`at`·`chg`가 같을 때만 써요. 되살리기 뒤에도 맞아요).
    pub kit: Mutex<KitCache>,
}

impl FormsCtx {
    pub fn new() -> FormsCtx {
        FormsCtx::default()
    }
}
