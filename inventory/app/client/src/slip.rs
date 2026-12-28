//! 판매 ② 계획 D Task 1: 접수 서버 부르기(약속 2장). 접수는 보내기 대기열에 넣지 않고 폰에 아무것도 쓰지 않아요
//! (약속 6-2): 서버에 못 닿으면 오류만 돌려주고, 값은 화면 메모리에 남아요. 답 JSON은 그대로 화면에 줘요.
//! 기기 열쇠(사람 있는 열쇠)로만 불러요. 공용 폰의 기기 열쇠는 서버가 403 `need_person`으로 답해요.
//! 판매 ④ 단가표 받기(계획 C)도 같은 열쇠 · 같은 실패 모양이라 여기 있어요.

use crate::extra::pct;
use crate::http::{shown, Answer};
use crate::session::AppCore;
use serde::Serialize;
use serde_json::{Map, Value};
use std::time::Duration;

/// 접수 보내기 기한: 서버는 입구(출근 확인) 8초 + 첫 장부 넣기 6초(약속 1-1의 7번)까지 기다릴 수 있어요.
/// 그보다 넉넉하게, 요청 기한 30초보다는 짧게 둬요.
pub const SLIP_POST_WITHIN: Duration = Duration::from_secs(25);
/// 접수번호로 받는 가장 긴 글(`261210-0003` 꼴).
const NO_MAX: usize = 20;
/// 서버 실패에서 화면에 같이 주는 칸(`slip_bad`의 `field`, `slip_dup`의 `no`·`at`·`store`).
const EXTRA: [&str; 5] = ["field", "no", "at", "store", "retry_after_s"];
const LOGIN_FIRST: &str = "로그인해 주세요";
const BAD_BODY: &str = "접수 내용을 확인해 주세요";
const BAD_NO: &str = "접수번호가 이상해요";
/// 단가표 표지(`t{판}c{설정 판}`)로 받는 가장 긴 글. 더 길면 표지 없이 통째로 받아요.
const TAG_MAX: usize = 40;

/// 접수 부르기 실패: 화면에는 `{code, message, …extra}` 한 덩어리로 가요.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SlipErr {
    pub code: String,
    pub message: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl SlipErr {
    fn new(code: &str, message: &str) -> SlipErr {
        SlipErr { code: code.into(), message: message.into(), extra: Map::new() }
    }

    fn of(a: &Answer) -> SlipErr {
        let s = shown(a);
        let mut extra = Map::new();
        if let Some(err) = a.json.as_ref().and_then(|j| j.get("error")).and_then(Value::as_object) {
            for k in EXTRA {
                if let Some(v) = err.get(k) {
                    extra.insert(k.to_string(), v.clone());
                }
            }
        }
        SlipErr { code: s.code, message: s.message, extra }
    }
}

fn answer(a: Answer) -> Result<Value, SlipErr> {
    if !a.ok() {
        return Err(SlipErr::of(&a));
    }
    Ok(Value::Object(a.json.unwrap_or_default()))
}

fn no_ok(no: &str) -> bool {
    (1..=NO_MAX).contains(&no.len()) && no.bytes().all(|b| b.is_ascii_digit() || b == b'-')
}

impl AppCore {
    fn slip_key(&self) -> Result<crate::http::Key, SlipErr> {
        self.key_for(None).ok_or_else(|| SlipErr::new("unauthorized", LOGIN_FIRST))
    }

    fn slip_get_path(&self, path: &str) -> Result<Value, SlipErr> {
        let key = self.slip_key()?;
        answer(self.get(path, Some(&key)))
    }

    /// `POST /api/v1/slips`(약속 2-2) → `{slip}`. 몸은 화면이 만든 그대로 보내요(같은 `req`면 서버가 같은 접수를 줘요).
    pub fn post_slip(&self, body: &Value) -> Result<Value, SlipErr> {
        if !body.is_object() {
            return Err(SlipErr::new("bad_request", BAD_BODY));
        }
        let key = self.slip_key()?;
        answer(self.post_within("/api/v1/slips", Some(&key), body, SLIP_POST_WITHIN))
    }

    /// [내 접수](약속 2-3) → `{rows}`.
    pub fn slips_mine(&self) -> Result<Value, SlipErr> {
        self.slip_get_path("/api/v1/slips/mine")
    }

    /// 접수 상세(약속 2-6) → `{slip}`(처음 입력 기록 `first` 포함). 접수번호 모양이 아니면 서버에 묻지 않아요.
    pub fn slip_get(&self, no: &str) -> Result<Value, SlipErr> {
        if !no_ok(no) {
            return Err(SlipErr::new("bad_request", BAD_NO));
        }
        self.slip_get_path(&format!("/api/v1/slips/{no}"))
    }

    /// 일련번호 보기(약속 2-4) → `{n, stock, dup}`. 다듬기는 서버가 해요.
    pub fn slip_serial(&self, n: &str) -> Result<Value, SlipErr> {
        self.slip_get_path(&format!("/api/v1/slips/serial?n={}", pct(n)))
    }

    /// 접수 칸 목록(약속 2-5) → `{agencies, routes, as}`.
    pub fn slip_lists(&self) -> Result<Value, SlipErr> {
        self.slip_get_path("/api/v1/slips/lists")
    }

    /// 판매 ④ 단가표 받기(계획 C) → `{tag, table: {table_id, at, book}, conf, my_region}`, 같은 표지면
    /// `{tag, same: true, my_region}`. 판이 없으면 `price_no_table`. 폰에는 남기지 않아요(화면 메모리만).
    pub fn price(&self, have: Option<&str>) -> Result<Value, SlipErr> {
        match have.filter(|h| !h.is_empty() && h.len() <= TAG_MAX) {
            Some(h) => self.slip_get_path(&format!("/api/v1/price?have={}", pct(h))),
            None => self.slip_get_path("/api/v1/price"),
        }
    }
}
