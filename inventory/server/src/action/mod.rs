//! 2단계 일(판매·고객분출·이동·나감 …): 종류·규칙·영수증·본문·적용·주소(설계 3장 · 2단계 약속 1-2·1-3·2-3·4장).

pub mod apply;
pub mod body;
pub mod checks;
pub mod handler;
pub mod kind;
pub mod look;
pub mod moves;
pub mod receipt;
pub mod rules;

pub use kind::Kind;

use crate::events::{Actor, Role};

/// 일을 한 사람(열쇠·입구로 정해요. 서명이 맞는 영수증이면 영수증에 적힌 사람이에요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Doer {
    pub name: String,
    pub gen: String,
    pub role: Role,
    pub display: String,
    pub label: String,
    pub device_id: Option<i64>,
    /// 시험하는 사람이면 시험 폰만 보고 만져요(약속 1-6).
    pub test: bool,
}

impl Doer {
    /// 기록의 '누가'.
    pub fn actor(&self) -> Actor {
        Actor {
            name: Some(self.name.clone()),
            gen: Some(self.gen.clone()),
            role: self.role,
            display: Some(self.display.clone()),
            device_id: self.device_id,
        }
    }
}
