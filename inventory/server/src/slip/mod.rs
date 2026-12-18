//! 판매 ② 접수(코드 이름 `slip`, 약속 `2026-12-18-sales2-contracts.md`). 판매사가 [접수 확정]을 누르면
//! 몸을 검사하고, 장부 줄을 만들어 잠가 저장한 뒤, 출퇴근 입구로 '굳폰' 탭에 한 줄을 넣어요.

pub mod body;
pub mod lists;
pub mod lock;
pub mod mask;
pub mod names;
pub mod row;
