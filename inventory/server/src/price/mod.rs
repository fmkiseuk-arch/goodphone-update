//! 판매 ④ 단가표(설계 2026-12-19): 시세표 서울·충청의 기존채널용 첫 표만 읽어 판으로 저장하고, 상담·접수에서
//! 손님에게 받을 금액을 계산해요. 판가표·RB표·대리점 탭은 열지 않아요.

pub mod api;
pub mod calc;
pub mod data;
pub mod parse;
pub mod store;

#[cfg(feature = "testkit")]
pub mod fixture;
