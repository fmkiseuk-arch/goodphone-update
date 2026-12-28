//! 판매 ④ 계획 C Task 3: 단가표 받기(`GET /api/v1/price`). 답 JSON은 그대로 화면에 주고 폰에 아무것도 쓰지 않아요.
//! 단가표는 서버의 지어낸 판(`price demo`)이에요.
mod support;

use goodphone_client::slip::SlipErr;
use serde_json::Value;
use support::app::logged_in;
use support::kit::Kit;
use support::TempDir;

fn code(e: &SlipErr) -> &str {
    e.code.as_str()
}

#[test]
fn price_none_then_table() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = logged_in(&mut kit, t.path(), "김시험", "0420", true).0;
    let e = core.price(None).unwrap_err();
    assert_eq!(code(&e), "price_no_table");
    kit.cmd("price demo");
    let p = core.price(None).unwrap();
    let tag = p["tag"].as_str().unwrap().to_string();
    assert!(tag.starts_with('t'), "{tag}");
    assert!(p["table"]["table_id"].as_i64().unwrap() >= 1);
    assert!(p["table"]["book"]["regions"].is_object());
    assert!(p["conf"].is_object());
    // 창동은 지역을 정하지 않았어요 → 서울.
    assert_eq!(p["my_region"], "서울");
    let same = core.price(Some(&tag)).unwrap();
    assert_eq!(same["same"], Value::Bool(true));
    assert_eq!(same["tag"], Value::String(tag.clone()));
    assert!(same.get("table").is_none());
    // 다른 표지(또는 빈 글)면 통째로 받아요.
    assert!(core.price(Some("t0c0")).unwrap()["table"].is_object());
    assert!(core.price(Some("")).unwrap()["table"].is_object());
}

#[test]
fn price_needs_login() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = logged_in(&mut kit, t.path(), "김시험", "0420", true).0;
    core.store().update_keys(|k| k.device = None).unwrap();
    let e = core.price(None).unwrap_err();
    assert_eq!((code(&e), e.message.as_str()), ("unauthorized", "로그인해 주세요"));
}
