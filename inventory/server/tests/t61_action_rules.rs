//! 2단계 일의 종류·규칙·영수증(순수 함수, 계획 2A Task 4 · 약속 1-2·1-3·4장 · 설계 3-2).

use goodphone_server::action::kind::Kind;
use goodphone_server::action::receipt::{self, ActionReceipt};
use goodphone_server::action::rules::{can, group, message, UnitNow, Viewer, Who};
use goodphone_server::intake::receipt as batch_receipt;
use serde_json::{json, Value};

/// 위치 번호: 여기(창동)·다른 곳(다산)·세 번째(본점).
const HERE: i64 = 3;
const OTHER: i64 = 5;
const THIRD: i64 = 7;

fn place_name(id: i64) -> String {
    match id {
        HERE => "창동".to_string(),
        OTHER => "다산".to_string(),
        THIRD => "본점".to_string(),
        _ => "센터".to_string(),
    }
}

fn unit(state: &str, place: i64) -> UnitNow {
    UnitNow {
        state: state.to_string(),
        place_id: place,
        to_place_id: None,
        out_kind: None,
        confirmed: true,
        defect: false,
    }
}

fn transit(from: i64, to: i64) -> UnitNow {
    UnitNow {
        to_place_id: Some(to),
        ..unit("transit", from)
    }
}

fn out(kind: &str, confirmed: bool) -> UnitNow {
    UnitNow {
        out_kind: Some(kind.to_string()),
        confirmed,
        ..unit("out", OTHER)
    }
}

fn defective(mut u: UnitNow) -> UnitNow {
    u.defect = true;
    u
}

fn staff(here: Option<i64>) -> Viewer {
    Viewer {
        who: Who::Staff,
        here,
    }
}

fn office(here: Option<i64>) -> Viewer {
    Viewer {
        who: Who::Office,
        here,
    }
}

fn names(kinds: Vec<Kind>) -> Vec<&'static str> {
    kinds.into_iter().map(Kind::as_str).collect()
}

/// (설명, 폰, 기대 group, 기대 can) 표를 한 사람 눈으로 확인해요.
fn check_table(v: &Viewer, rows: Vec<(&str, Option<UnitNow>, &str, Vec<&str>)>) {
    for (what, u, want_group, want_can) in rows {
        assert_eq!(group(v, u.as_ref()), want_group, "{what}: group");
        assert_eq!(names(can(v, u.as_ref())), want_can, "{what}: can");
    }
}

#[test]
fn staff_groups_and_can_table() {
    let v = staff(Some(HERE));
    check_table(
        &v,
        vec![
            (
                "재고 여기",
                Some(unit("stock", HERE)),
                "stock_here",
                vec!["sell", "customer_out", "send", "defect_on"],
            ),
            (
                "재고 여기(불량)",
                Some(defective(unit("stock", HERE))),
                "stock_here",
                vec!["sell", "customer_out", "send", "defect_off"],
            ),
            (
                "재고 다른 곳",
                Some(unit("stock", OTHER)),
                "elsewhere",
                vec!["take_over"],
            ),
            (
                "확인대기 여기",
                Some(unit("pending", HERE)),
                "pending_here",
                vec!["sell"],
            ),
            (
                "확인대기 여기(불량): 직원은 재고만 불량을 바꿔요",
                Some(defective(unit("pending", HERE))),
                "pending_here",
                vec!["sell"],
            ),
            (
                "확인대기 다른 곳",
                Some(unit("pending", OTHER)),
                "elsewhere",
                vec!["take_over"],
            ),
            (
                "이동중 받을 곳 = 여기",
                Some(transit(OTHER, HERE)),
                "incoming_here",
                vec!["receive", "sell"],
            ),
            (
                "이동중 보낸 곳 = 여기",
                Some(transit(HERE, OTHER)),
                "outgoing_here",
                vec!["cancel_send"],
            ),
            (
                "이동중 둘 다 아님",
                Some(transit(OTHER, THIRD)),
                "transit_elsewhere",
                vec!["receive_other"],
            ),
            (
                "고객분출 여기",
                Some(unit("customer_out", HERE)),
                "customer_out_here",
                vec!["sell", "customer_back"],
            ),
            (
                "고객분출 다른 곳",
                Some(unit("customer_out", OTHER)),
                "customer_out_elsewhere",
                vec![],
            ),
            (
                "나감 판매",
                Some(out("sale", true)),
                "out_revivable",
                vec!["revive"],
            ),
            (
                "나감 판매(확인 전)",
                Some(out("sale", false)),
                "out_revivable",
                vec!["revive"],
            ),
            (
                "나감 분실",
                Some(out("lost", true)),
                "out_revivable",
                vec!["revive"],
            ),
            (
                "나감 반품",
                Some(out("return", true)),
                "out_returned",
                vec![],
            ),
            ("반려", Some(unit("rejected", HERE)), "unknown", vec![]),
            ("모름", None, "unknown", vec![]),
        ],
    );
}

#[test]
fn staff_without_here_can_nothing() {
    let v = staff(None);
    check_table(
        &v,
        vec![
            ("재고", Some(unit("stock", HERE)), "elsewhere", vec![]),
            ("확인대기", Some(unit("pending", HERE)), "elsewhere", vec![]),
            (
                "이동중",
                Some(transit(OTHER, HERE)),
                "transit_elsewhere",
                vec![],
            ),
            (
                "고객분출",
                Some(unit("customer_out", HERE)),
                "customer_out_elsewhere",
                vec![],
            ),
            (
                "나감 판매",
                Some(out("sale", true)),
                "out_revivable",
                vec![],
            ),
            (
                "나감 반품",
                Some(out("return", true)),
                "out_returned",
                vec![],
            ),
            ("모름", None, "unknown", vec![]),
        ],
    );
}

#[test]
fn office_table() {
    // 위치를 안 고르면 폰마다 '여기' = 그 폰 위치(이동중이면 받을 곳).
    let v = office(None);
    check_table(
        &v,
        vec![
            (
                "재고",
                Some(unit("stock", HERE)),
                "stock_here",
                vec!["sell", "customer_out", "send", "defect_on"],
            ),
            (
                "재고(불량)",
                Some(defective(unit("stock", OTHER))),
                "stock_here",
                vec!["sell", "customer_out", "send", "defect_off"],
            ),
            (
                "확인대기: 개통실은 살아 있는 폰이면 불량·정상도 돼요",
                Some(unit("pending", OTHER)),
                "pending_here",
                vec!["sell", "defect_on"],
            ),
            (
                "이동중",
                Some(transit(HERE, OTHER)),
                "incoming_here",
                vec!["receive", "sell", "cancel_send", "defect_on"],
            ),
            (
                "고객분출 다른 곳도",
                Some(unit("customer_out", OTHER)),
                "customer_out_here",
                vec!["sell", "customer_back", "defect_on"],
            ),
            (
                "나감 분실",
                Some(out("lost", true)),
                "out_revivable",
                vec!["revive"],
            ),
            (
                "나감 반품",
                Some(out("return", true)),
                "out_returned",
                vec![],
            ),
            ("반려", Some(unit("rejected", HERE)), "unknown", vec![]),
            ("모름", None, "unknown", vec![]),
        ],
    );
    // 위치를 고르면 그 위치가 '여기'예요.
    let v = office(Some(HERE));
    check_table(
        &v,
        vec![
            (
                "재고 여기",
                Some(unit("stock", HERE)),
                "stock_here",
                vec!["sell", "customer_out", "send", "defect_on"],
            ),
            (
                "재고 다른 곳",
                Some(unit("stock", OTHER)),
                "elsewhere",
                vec!["take_over"],
            ),
            (
                "확인대기 다른 곳",
                Some(unit("pending", OTHER)),
                "elsewhere",
                vec!["take_over"],
            ),
            (
                "이동중 받을 곳 = 여기",
                Some(transit(OTHER, HERE)),
                "incoming_here",
                vec!["receive", "sell", "cancel_send", "defect_on"],
            ),
            (
                "이동중 보낸 곳 = 여기",
                Some(transit(HERE, OTHER)),
                "outgoing_here",
                vec!["cancel_send"],
            ),
            (
                "이동중 둘 다 아님",
                Some(transit(OTHER, THIRD)),
                "transit_elsewhere",
                vec!["receive_other"],
            ),
            (
                "고객분출 다른 곳",
                Some(unit("customer_out", OTHER)),
                "customer_out_elsewhere",
                vec![],
            ),
        ],
    );
}

#[test]
fn messages_for_rows_without_can() {
    let v = staff(Some(HERE));
    let m = |u: Option<UnitNow>| message(&v, u.as_ref(), &place_name);
    assert_eq!(
        m(Some(unit("customer_out", OTHER))).as_deref(),
        Some("다산이나 개통실에 알려 주세요")
    );
    assert_eq!(
        m(Some(unit("customer_out", 99))).as_deref(),
        Some("센터나 개통실에 알려 주세요")
    );
    assert_eq!(
        m(Some(out("return", true))).as_deref(),
        Some("다시 들어왔으면 입고 화면에서 찍어 주세요")
    );
    assert_eq!(m(None).as_deref(), Some("입고 화면에서 찍어 주세요"));
    assert_eq!(
        m(Some(unit("rejected", HERE))).as_deref(),
        Some("반려된 번호예요. 입고 화면에서 찍어 주세요")
    );
    assert_eq!(m(Some(unit("stock", HERE))), None);
    assert_eq!(m(Some(transit(OTHER, HERE))), None);
}

#[test]
fn kind_parse_roundtrip_and_reason_rules() {
    let all = [
        "sell",
        "customer_out",
        "customer_back",
        "send",
        "receive",
        "receive_other",
        "take_over",
        "revive",
        "defect_on",
        "defect_off",
        "cancel_send",
        "return",
        "lost",
        "cancel_out",
        "fix_place",
    ];
    for s in all {
        let k = Kind::parse(s).unwrap_or_else(|| panic!("{s}"));
        assert_eq!(k.as_str(), s);
    }
    assert_eq!(Kind::parse("Sell"), None);
    assert_eq!(Kind::parse(""), None);
    assert_eq!(Kind::parse("move"), None);
    let reason: Vec<&str> = all
        .iter()
        .copied()
        .filter(|s| Kind::parse(s).unwrap().needs_reason())
        .collect();
    assert_eq!(
        reason,
        [
            "receive_other",
            "take_over",
            "revive",
            "cancel_send",
            "return",
            "lost",
            "cancel_out",
            "fix_place"
        ]
    );
    let pc_only: Vec<&str> = all
        .iter()
        .copied()
        .filter(|s| !Kind::parse(s).unwrap().from_app())
        .collect();
    assert_eq!(pc_only, ["return", "lost", "cancel_out", "fix_place"]);
}

const KEY: [u8; 32] = [7u8; 32];

fn action_body() -> Value {
    json!({
        "action_id": "7d0c2a8e-5b1f-4c3d-9e6a-1f2b3c4d5e6f",
        "kind": "send",
        "units": [
            {"brand": "samsung", "number": "0000002"},
            {"brand": "samsung", "number": "0000001"}
        ],
        "to_place_id": OTHER,
        "reason": null,
        "note": null,
        "place_id": null,
        "place_reason": null,
        "done_at": 1_796_360_700_000_i64,
        "clock_offset_ms": -1200,
        "seen_place_id": HERE,
        "receipt": null
    })
}

fn fields(body: &Value) -> ActionReceipt {
    ActionReceipt {
        action_id: body["action_id"].as_str().unwrap().to_string(),
        kind: "send".to_string(),
        name: "김시험".to_string(),
        gen: "9c1f0a7b".to_string(),
        role: "staff".to_string(),
        display: "다산 김시험 · 창동".to_string(),
        done_at: 1_796_360_698_800,
        place_id: Some(HERE),
        to_place_id: Some(OTHER),
        flags: vec!["place_guess".to_string()],
        content_hash: receipt::content_hash(body),
    }
}

fn with_receipt(mut body: Value, r: Value) -> Value {
    body["receipt"] = r;
    body
}

#[test]
fn action_receipt_roundtrip() {
    let body = action_body();
    let f = fields(&body);
    let sig = receipt::sign(&KEY, &f);
    assert_eq!(sig.len(), 64);
    let r = receipt::to_json(&f, &sig);
    assert_eq!(r["v"], 1);
    assert_eq!(r["sig"], sig);
    assert_eq!(r["to_place_id"], OTHER);
    let back = receipt::verify(&KEY, &with_receipt(body.clone(), r.clone()));
    assert_eq!(back, Some(f.clone()));
    // 열쇠가 다르면 안 돼요.
    assert_eq!(
        receipt::verify(&[8u8; 32], &with_receipt(body.clone(), r.clone())),
        None
    );
    // 위치가 없는(개통실) 영수증도 돼요.
    let f2 = ActionReceipt {
        place_id: None,
        to_place_id: None,
        flags: vec![],
        role: "office".to_string(),
        ..f
    };
    let sig2 = receipt::sign(&KEY, &f2);
    let r2 = receipt::to_json(&f2, &sig2);
    assert_eq!(r2["place_id"], Value::Null);
    assert_eq!(
        receipt::verify(&KEY, &with_receipt(body, r2)),
        Some(f2.clone())
    );
}

#[test]
fn changed_body_fails() {
    let body = action_body();
    let f = fields(&body);
    let r = receipt::to_json(&f, &receipt::sign(&KEY, &f));
    let mut changed = body.clone();
    changed["units"][0]["number"] = json!("0000003");
    assert_eq!(
        receipt::verify(&KEY, &with_receipt(changed, r.clone())),
        None
    );
    let mut other_id = body.clone();
    other_id["action_id"] = json!("00000000-0000-4000-8000-000000000000");
    assert_eq!(
        receipt::verify(&KEY, &with_receipt(other_id, r.clone())),
        None
    );
    let mut other_kind = body.clone();
    other_kind["kind"] = json!("sell");
    assert_eq!(
        receipt::verify(&KEY, &with_receipt(other_kind, r.clone())),
        None
    );
    // 영수증의 칸을 고쳐도 서명이 안 맞아요.
    let mut tampered = r.clone();
    tampered["place_id"] = json!(OTHER);
    assert_eq!(receipt::verify(&KEY, &with_receipt(body, tampered)), None);
}

#[test]
fn batch_receipt_never_verifies_as_action() {
    // 같은 열쇠로 서명한 묶음 영수증을 일 본문에 붙여도 안 통해요.
    let body = action_body();
    let bf = batch_receipt::ReceiptFields {
        batch_id: body["action_id"].as_str().unwrap().to_string(),
        name: "김시험".to_string(),
        gen: "9c1f0a7b".to_string(),
        role: "staff".to_string(),
        display: "다산 김시험 · 창동".to_string(),
        registered_at: 1_796_360_698_800,
        place_id: HERE,
        flags: vec![],
        content_hash: receipt::content_hash(&body),
    };
    let br = batch_receipt::to_json(&bf, &batch_receipt::sign(&KEY, &bf));
    assert_eq!(receipt::verify(&KEY, &with_receipt(body.clone(), br)), None);

    // 거꾸로: 일 영수증을 묶음 본문에 붙여도 안 통해요.
    let f = fields(&body);
    let ar = receipt::to_json(&f, &receipt::sign(&KEY, &f));
    let batch_body = json!({
        "batch_id": body["action_id"],
        "registered_at": 1_796_360_698_800_i64,
        "units": [],
        "receipt": ar
    });
    assert_eq!(batch_receipt::verify(&KEY, &batch_body), None);
}

#[test]
fn units_order_does_not_change_hash() {
    let body = action_body();
    let mut flipped = body.clone();
    flipped["units"] = json!([
        {"brand": "samsung", "number": "0000001"},
        {"brand": "samsung", "number": "0000002"}
    ]);
    assert_eq!(
        receipt::content_hash(&body),
        receipt::content_hash(&flipped)
    );
    // 해시에 넣지 않는 칸(`receipt`·모르는 칸·폰의 다른 칸)은 해시를 바꾸지 않아요.
    let mut extra = body.clone();
    extra["receipt"] = json!({"v": 1});
    extra["something"] = json!(1);
    extra["units"][0]["read"] = json!("scan");
    assert_eq!(receipt::content_hash(&body), receipt::content_hash(&extra));
    // 해시에 넣는 칸은 바꿔요.
    let mut noted = body.clone();
    noted["note"] = json!("메모");
    assert_ne!(receipt::content_hash(&body), receipt::content_hash(&noted));
    assert_eq!(receipt::content_hash(&body).len(), 64);
}
