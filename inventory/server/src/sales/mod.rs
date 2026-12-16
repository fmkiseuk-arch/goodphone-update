//! 판매 ①: 제로노트 자료를 매일 받아 자료 묶음(약속 1-1)으로 두고, 관리 값·상세·그림과 함께 앱·PC에 줘요
//! (판매 ① 설계 5장, 약속 0~4장). 받기 규칙의 정본은 사본 `refreshData_`·`diffData_`예요(저장소 밖).

pub mod admin_vals;
pub mod api;
pub mod detail;
pub mod diff;
pub mod due;
pub mod fake;
pub mod fetch;
pub mod img;
pub mod newitems;
pub mod parse;
pub mod store;
pub mod text;
pub mod web;

use serde_json::Value;
use std::sync::{Arc, Mutex};
use web::SalesWeb;

/// 판매 일의 상태(서버 하나에 하나). 뒤 Task가 칸을 더해요(받는 중 표시·자료 기억·상세 기억).
pub struct SalesCtx {
    /// 바깥 HTTP(진짜는 `HttpWeb`, 시험은 `FakeWeb`).
    pub web: Arc<dyn SalesWeb>,
    /// 받는 중인 받기 번호(하나만 돌아요).
    pub running: Mutex<Option<i64>>,
    /// 마지막 성공 판 기억(번호, 자료 묶음). 받기가 끝나면 비워서 다음에 파일에서 다시 읽어요.
    pub latest: Mutex<Option<(i64, Arc<Value>)>>,
    /// 상세 기억(약속 1-3).
    pub detail: Mutex<detail::DetailCache>,
    /// 지금 받는 상세의 키별 자물쇠(같은 것을 동시에 물으면 제로노트는 한 번만 불러요).
    pub detail_wait: detail::DetailWait,
    /// 그림 실패 기억 · 받는 중 자물쇠(약속 1-5).
    pub img: img::ImgState,
}

impl SalesCtx {
    pub fn new(web: Arc<dyn SalesWeb>) -> SalesCtx {
        SalesCtx {
            web,
            running: Mutex::new(None),
            latest: Mutex::new(None),
            detail: Mutex::new(detail::DetailCache::default()),
            detail_wait: detail::DetailWait::default(),
            img: img::ImgState::default(),
        }
    }
}

/// 통신사 셋(자료 묶음 `car`의 키, 차례 그대로).
pub const CARS: [&str; 3] = ["SKT", "KT", "LGUPLUS"];

/// 관리 값·숨김 키의 짧은 통신사 이름(사본 `CAR_GRP`): SKT → SK, KT → KT, LGUPLUS → LG.
pub const CAR_SHORT: fn(&str) -> &'static str = car_short;

/// 유선 통신사 키와 보이는 이름(사본 `WCAR`, 기타 빼고).
pub const WIRED: [(&str, &str); 3] = [("SKB", "SKT"), ("KT", "KT"), ("LGUPLUS", "LG U+")];

/// 유선 상품 종류 다섯(제로노트 부르는 종류, 자료 묶음 `wired.<wcar>`의 키).
pub const WTYPES: [&str; 5] = ["INTERNET", "WIFI", "TV", "SETTOP", "PHONE"];

/// 단말 묶음 넷(제로노트 `device_group`).
pub const DEV_GROUPS: [&str; 4] = ["PHONE", "KIDSPHONE", "SMARTWATCH", "TABLET"];

/// 통신사마다 기본 요금제 번호(사본 `DEF_PLAN`): SKT 2901, KT 2578, LGUPLUS 1097.
pub const DEF_PLAN: fn(&str) -> i64 = def_plan;

/// 관리 값 아홉 키(약속 1-2).
pub const ADMIN_KEYS: [&str; 9] = [
    "set", "note", "hide", "adds", "insfix", "combos", "cardx", "xdev", "xsup",
];

fn car_short(car: &str) -> &'static str {
    match car {
        "SKT" => "SK",
        "KT" => "KT",
        "LGUPLUS" => "LG",
        _ => "",
    }
}

fn def_plan(car: &str) -> i64 {
    match car {
        "SKT" => 2901,
        "KT" => 2578,
        "LGUPLUS" => 1097,
        _ => 0,
    }
}
