//! 판매 ④ 계획 A Task 5: 접수에 단가표 금액 남기기. 서버가 판매사가 고른 줄로 다시 계산해서 남겨요(화면의
//! 금액 숫자는 받지 않아요). 값은 모두 지어낸 것이에요.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use goodphone_server::price::fixture::{price_book, price_chung, price_seoul};
use goodphone_server::slip::names;
use goodphone_server::slip::row::COLS;
use goodphone_server::testkit::{seed, Http, Resp, TestServer, T0};
use goodphone_server::xlsx::{write_book, Cell};
use rusqlite::params;
use serde_json::{json, Value};

const KIM: &str = "김시험";
const PARK: &str = "박시험";

/// 장부 연결 · 대리점 `SK|AB` · 매장 이름표 · 명단 사본(t89와 같아요).
fn server() -> TestServer {
    let ts = TestServer::start();
    let mut heads = vec!["순번", "줄"];
    heads.extend(COLS);
    ts.door.set_ledger(&heads, &[]);
    let cd = seed::place_id(&ts, "창동");
    let ds = seed::place_id(&ts, "다산");
    let roster = json!({
        "at": T0,
        "staff": [
            {"name": KIM, "home_store": "다산", "test": false, "gen": "g1", "dup": false},
            {"name": "이시험", "home_store": "창동", "test": false, "gen": "g2", "dup": false}
        ],
        "stores": ["다산", "창동"]
    });
    ts.write(|tx| {
        names::put_kind(tx, "agency", &[("SK|AB".into(), "AB".into())], T0)?;
        names::put_kind(
            tx,
            "store",
            &[
                (cd.to_string(), "창동점".into()),
                (ds.to_string(), "다산점".into()),
            ],
            T0,
        )?;
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('roster', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![roster.to_string(), T0],
        )
    })
    .unwrap();
    ts
}

fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{} {}", r.code(), r.json());
    r.json()
}

fn bad_price(r: &Resp, what: &str) {
    assert_eq!(
        (r.status, r.code().as_str()),
        (400, "bad_request"),
        "{what}"
    );
    assert_eq!(r.json()["error"]["field"], "price", "{what}");
}

fn upload(ts: &TestServer, bytes: &[u8]) {
    ok(&ts.pc_admin().post(
        "/pc/api/price-tables",
        &json!({"file": BASE64.encode(bytes), "name": "가상.xlsm"}),
    ));
}

/// 대리점 AB의 추가 조건 한 줄 + 공통 조건 한 줄.
fn conf(ts: &TestServer) {
    ok(&ts.pc_admin().put(
        "/pc/api/price/conf",
        &json!({
            "v": 0, "store_region": {}, "matches": [],
            "extra": [{"car": "SK", "agency": "AB", "name": "가상폰 A", "typ": "all",
                       "fee": 77000, "add": 30000, "memo": "지어낸 조건"}],
            "conds": [{"name": "가상 할부 개통", "car": "", "agency": "", "typ": "all",
                       "add": 50000, "memo": ""}],
        }),
    ));
}

/// t89와 같은 SK 이동 접수(지어낸 손님).
fn body(serial: &str) -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = all["base"].clone();
    b["req"] = json!(goodphone_server::ids::new_uuid_v4());
    b["deal"]["serial"] = json!(serial);
    b
}

/// 지어낸 서울 시세표 6줄(가상폰 A): SK 번호이동 -7만.
fn price(table_id: i64) -> Value {
    json!({"table_id": table_id, "region": "서울", "car": "SK", "typ": "mnp", "row": 6,
           "unjoined": [], "conds": ["가상 할부 개통"], "plan_fee": 77000})
}

fn with_price(serial: &str, p: Value) -> Value {
    let mut b = body(serial);
    b["price"] = p;
    b
}

fn staff(ts: &TestServer) -> Http {
    ts.work_today(KIM, "창동");
    ts.pc_staff(KIM)
}

fn count(ts: &TestServer) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM slips", [], |r| r.get(0))
            .unwrap()
    })
}

#[test]
fn slip_with_price_saves_recomputed() {
    let ts = server();
    upload(&ts, &price_book(None));
    conf(&ts);
    let kim = staff(&ts);
    // 화면이 금액을 보내도 받지 않아요: 몸엔 줄·안 든 부가·조건 이름·요금제 월정액뿐이에요.
    let s = ok(&kim.post("/pc/api/slips", &with_price("4812401", price(1))))["slip"].clone();
    let p = &s["price"];
    assert_eq!(p["table_id"], 1);
    assert_eq!(p["name"], "가상폰 A");
    assert_eq!(p["base"], -70000);
    assert_eq!(
        p["extra"],
        json!([{"text": "77,000 요금제 +3만", "add": 30000, "memo": "지어낸 조건"}])
    );
    assert_eq!(
        p["conds"],
        json!([{"name": "가상 할부 개통", "add": 50000, "memo": ""}])
    );
    assert_eq!(p["total"], 10000);
    let no = s["no"].as_str().unwrap();
    let again = ok(&kim.get(&format!("/pc/api/slips/{no}")));
    assert_eq!(&again["slip"]["price"], p);
    seed::office(&ts, &[PARK]);
    let office = ok(&ts.pc_office(PARK).get(&format!("/pc/api/slips/{no}")));
    assert_eq!(&office["slip"]["price"], p);
    let saved: String = ts.read(|c| {
        c.query_row("SELECT price FROM slips", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(&serde_json::from_str::<Value>(&saved).unwrap(), p);
}

#[test]
fn old_table_still_used() {
    let ts = server();
    upload(&ts, &price_book(None));
    // 새 판: 6줄·9줄(같은 이름) SK 번호이동 -7 → -5.
    let seoul = price_seoul()
        .into_iter()
        .map(|(r, mut c)| {
            if r == 6 || r == 9 {
                c[2] = Cell::Num(-5);
            }
            (r, c)
        })
        .collect();
    upload(
        &ts,
        &write_book(&[("시세표 서울", seoul), ("시세표 충청", price_chung())]),
    );
    let kim = staff(&ts);
    let one = ok(&kim.post("/pc/api/slips", &with_price("4812401", price(1))))["slip"].clone();
    assert_eq!(one["price"]["base"], -70000, "손님에게 말한 그 판");
    let two = ok(&kim.post("/pc/api/slips", &with_price("4812402", price(2))))["slip"].clone();
    assert_eq!(two["price"]["base"], -50000);
}

#[test]
fn car_or_typ_mismatch_400() {
    let ts = server();
    upload(&ts, &price_book(None));
    let kim = staff(&ts);
    let mut p = price(1);
    p["car"] = json!("KT");
    bad_price(
        &kim.post("/pc/api/slips", &with_price("4812401", p)),
        "통신사 다름",
    );
    let mut p = price(1);
    p["typ"] = json!("chg");
    bad_price(
        &kim.post("/pc/api/slips", &with_price("4812401", p)),
        "유형 다름",
    );
    assert_eq!(count(&ts), 0);
}

#[test]
fn price_without_table_or_row_400() {
    let ts = server();
    let kim = staff(&ts);
    bad_price(
        &kim.post("/pc/api/slips", &with_price("4812401", price(1))),
        "판 없음",
    );
    upload(&ts, &price_book(None));
    let mut p = price(1);
    p["row"] = json!(999);
    bad_price(
        &kim.post("/pc/api/slips", &with_price("4812401", p)),
        "없는 줄",
    );
    let mut p = price(1);
    p["unjoined"] = json!(["없는 부가"]);
    bad_price(
        &kim.post("/pc/api/slips", &with_price("4812401", p)),
        "없는 부가",
    );
    assert_eq!(count(&ts), 0);
}

#[test]
fn second_or_wired_with_price_400() {
    let ts = server();
    upload(&ts, &price_book(None));
    let kim = staff(&ts);
    for sk in ["세컨", "유선"] {
        let mut b = with_price("4812401", price(1));
        b["sale"]["sk"] = json!(sk);
        bad_price(&kim.post("/pc/api/slips", &b), sk);
    }
    assert_eq!(count(&ts), 0);
}

#[test]
fn slip_without_price_null() {
    let ts = server();
    let kim = staff(&ts);
    let s = ok(&kim.post("/pc/api/slips", &body("4812401")))["slip"].clone();
    assert_eq!(s["price"], Value::Null);
    let saved: Option<String> = ts.read(|c| {
        c.query_row("SELECT price FROM slips", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(saved, None);
    // `null`도 단가표 없는 접수예요.
    let s = ok(&kim.post("/pc/api/slips", &with_price("4812402", Value::Null)))["slip"].clone();
    assert_eq!(s["price"], Value::Null);
}

/// 전체 점검 SLIP-1: 유심만 접수는 상담에서 고른 단말이 자리만 채운 것이라, 그 단말의 단가표 값을 남기지 않아요
/// (옛 화면이 보내도요). 같은 몸에서 유심만을 끄면 그대로 남아요.
#[test]
fn usim_only_drops_price() {
    let ts = server();
    upload(&ts, &price_book(None));
    conf(&ts);
    let kim = staff(&ts);
    let mut b = with_price("", price(1));
    b["deal"]["usim_only"] = json!(true);
    b["deal"]["usim"] = json!("eSIM");
    let s = ok(&kim.post("/pc/api/slips", &b))["slip"].clone();
    assert_eq!(s["price"], Value::Null);
    let saved: Option<String> = ts.read(|c| {
        c.query_row("SELECT price FROM slips", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(saved, None);
    // 통신사·유형이 접수와 다른 단가표 몸은 유심만이어도 그대로 400이에요.
    let mut p = price(1);
    p["car"] = json!("KT");
    let mut b = with_price("", p);
    b["deal"]["usim_only"] = json!(true);
    bad_price(&kim.post("/pc/api/slips", &b), "유심만 + 통신사 다름");
    // 유심만이 아니면 지금처럼 남겨요.
    let s = ok(&kim.post("/pc/api/slips", &with_price("4812403", price(1))))["slip"].clone();
    assert_eq!(s["price"]["total"], 10000);
}

#[test]
fn bad_price_shape_400() {
    let ts = server();
    upload(&ts, &price_book(None));
    let kim = staff(&ts);
    let mut p = price(1);
    p["total"] = json!(10000);
    bad_price(
        &kim.post("/pc/api/slips", &with_price("4812401", p)),
        "모르는 칸(합계)",
    );
    bad_price(
        &kim.post("/pc/api/slips", &with_price("4812401", json!("가"))),
        "객체 아님",
    );
    assert_eq!(count(&ts), 0);
}
