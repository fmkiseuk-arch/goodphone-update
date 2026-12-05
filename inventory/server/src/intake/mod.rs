//! 폰 묶음을 받는 길(미리 검사 `check`, 등록 `batches`)이 같이 쓰는 것: 본문 모양 읽기, 판정, 미리 검사,
//! 등록(시각·위치 정하기, 내용 해시와 영수증).

pub mod body;
pub mod check;
pub mod judge;
pub mod place;
pub mod receipt;
pub mod register;
