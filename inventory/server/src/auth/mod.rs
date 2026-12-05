//! 앱 로그인과 기기(설계 4-2·4-3·4-4, 약속 2-2·2-13·4-1): 열쇠·대기표(`key`), 로그인·승인 대기(`login`),
//! 기기 승인·거절·해제·공용(`devices`), 로그인 잠금·알림 기준(`lockout`), 세대 값·하루 명단으로 열쇠
//! 끊기(`roster`). 비밀번호는 입구에 넘기기만 하고 저장도 기록도 하지 않아요.

pub mod devices;
pub mod key;
pub mod lockout;
pub mod login;
pub mod roster;
