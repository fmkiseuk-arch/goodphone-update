//! 판매 ③ 계획 A Task 7: 접수에 붙는 인쇄 값 `form`(약속 1-7)과 다시 인쇄 읽기(`GET slips/{no}/form`).
//! 손님 값·장부 번호·인쇄 값은 모두 지어낸 것이에요.

use goodphone_server::slip::names;
use goodphone_server::slip::row::COLS;
use goodphone_server::testkit::{seed, Http, Resp, TestServer, T0};
use rusqlite::params;
use serde_json::{json, Value};

const KIM: (&str, &str) = ("김시험", "0420");
const LEE: &str = "이시험";
const PARK: &str = "박시험";
/// 인쇄 값에만 있는 지어낸 글(장부·기록에 새면 안 돼요).
const MARK: &str = "SM-X000-인쇄시험";

fn heads() -> Vec<&'static str> {
    let mut h = vec!["순번", "줄"];
    h.extend(COLS);
    h
}

/// 장부 연결 · 대리점 `SK|AB` · 매장 이름표 · 명단 사본.
fn server() -> TestServer {
    let ts = TestServer::start();
    ts.door.set_ledger(&heads(), &[]);
    let cd = seed::place_id(&ts, "창동");
    let ds = seed::place_id(&ts, "다산");
    let roster = json!({
        "at": T0,
        "staff": [
            {"name": "김시험", "home_store": "다산", "test": false, "gen": "g1", "dup": false},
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

fn body(serial: &str) -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = all["base"].clone();
    b["req"] = json!(goodphone_server::ids::new_uuid_v4());
    b["deal"]["serial"] = json!(serial);
    b
}

/// 약속 1-7의 예(지어낸 값).
fn form() -> Value {
    json!({
        "kit_v": "t-1",
        "docs": ["SKT_NEW", "SKT_INS"],
        "age": "성인",
        "store_on": true,
        "date": "2026-12-18",
        "vals": {"model": MARK, "plan": "5G 시험 요금"},
        "c": {"mnp": true, "hal": false},
        "n": {"ins": "T 시험케어"},
        "card_info": ""
    })
}

fn with_form(serial: &str, f: Value) -> Value {
    let mut b = body(serial);
    b["form"] = f;
    b
}

fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{} {}", r.code(), r.json());
    r.json()
}

fn bad_form(r: &Resp, what: &str) {
    assert_eq!(
        (r.status, r.code().as_str()),
        (400, "bad_request"),
        "{what}"
    );
    assert_eq!(r.json()["error"]["field"], "form", "{what}");
}

/// 창동에 출근한 PC 직원 손님.
fn staff(ts: &TestServer, name: &str) -> Http {
    ts.work_today(name, "창동");
    ts.pc_staff(name)
}

fn post(h: &Http, b: &Value) -> Value {
    ok(&h.post("/pc/api/slips", b))["slip"].clone()
}

fn no_of(slip: &Value) -> String {
    slip["no"].as_str().unwrap().to_string()
}

fn form_of(h: &Http, no: &str) -> Resp {
    h.get(&format!("/pc/api/slips/{no}/form"))
}

#[test]
fn form_saved_and_returned() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    let s = post(&kim, &with_form("4812401", form()));
    assert_eq!(s["form"], true);
    let no = no_of(&s);
    assert_eq!(ok(&form_of(&kim, &no)), json!({ "form": form() }));
    assert_eq!(
        ok(&kim.get(&format!("/pc/api/slips/{no}")))["slip"]["form"],
        true
    );
    // 서버는 다시 쓴 JSON 글로 저장해요.
    let saved: String = ts.read(|c| {
        c.query_row("SELECT form FROM slips", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(serde_json::from_str::<Value>(&saved).unwrap(), form());
}

#[test]
fn no_form_404() {
    let ts = server();
    ts.work_today(KIM.0, "창동");
    let tok = ts.login(KIM.0, KIM.1);
    let r = ts
        .http()
        .with_token(&tok)
        .post("/api/v1/slips", &body("4812402"));
    let s = ok(&r)["slip"].clone();
    assert_eq!(s["form"], false);
    let no = no_of(&s);
    let r = form_of(&ts.pc_office(PARK), &no);
    assert_eq!((r.status, r.code().as_str()), (404, "forms_no_form"));
    let r = form_of(&ts.pc_office(PARK), "261218-9999");
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
}

#[test]
fn staff_other_form_404() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    let no = no_of(&post(&kim, &with_form("4812403", form())));
    let lee = staff(&ts, LEE);
    let r = form_of(&lee, &no);
    assert_eq!(
        (r.status, r.code().as_str()),
        (404, "not_found"),
        "있다는 것도 알리지 않아요"
    );
}

#[test]
fn office_reads_all() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    let no = no_of(&post(&kim, &with_form("4812404", form())));
    assert_eq!(ok(&form_of(&ts.pc_office(PARK), &no))["form"], form());
    assert_eq!(ok(&form_of(&ts.pc_admin(), &no))["form"], form());
    assert_eq!(form_of(&ts.pc(), &no).status, 401);
}

#[test]
fn form_customer_key_400() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    for (part, key) in [
        ("vals", "name"),
        ("vals", "phoneX"),
        ("n", "AddrA"),
        ("vals", "custKind"),
        ("vals", "RRN"),
        ("n", "agentName"),
    ] {
        let mut f = form();
        f[part][key] = json!("x");
        bad_form(&kim.post("/pc/api/slips", &with_form("4812405", f)), key);
    }
    let n: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM slips", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(n, 0);
}

#[test]
fn form_bad_shape_400() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    let set = |path: &[&str], v: Value| {
        let mut f = form();
        let mut cur = &mut f;
        for p in &path[..path.len() - 1] {
            cur = &mut cur[*p];
        }
        cur[path[path.len() - 1]] = v;
        f
    };
    let many_vals: serde_json::Map<String, Value> =
        (0..201).map(|i| (format!("k{i}"), json!("v"))).collect();
    let many_docs: Vec<Value> = (0..41).map(|i| json!(format!("D{i:02}"))).collect();
    let big_vals: serde_json::Map<String, Value> = (0..60)
        .map(|i| (format!("k{i}"), json!("가".repeat(50))))
        .collect();
    let cases: Vec<(&str, Value)> = vec![
        ("extra", set(&["extra"], json!(1))),
        ("not object", json!("form")),
        ("docs empty", set(&["docs"], json!([]))),
        ("docs 41", set(&["docs"], json!(many_docs))),
        ("docs key", set(&["docs"], json!(["10"]))),
        ("age", set(&["age"], json!("어린이"))),
        ("date", set(&["date"], json!("2026-13-01"))),
        ("kit_v", set(&["kit_v"], json!("판 1"))),
        ("store_on", set(&["store_on"], json!("yes"))),
        ("c.mnp", set(&["c", "mnp"], json!(1))),
        ("c key", set(&["c", "a-b"], json!(true))),
        (
            "vals 201 chars",
            set(&["vals", "plan"], json!("가".repeat(201))),
        ),
        ("vals number", set(&["vals", "plan"], json!(3))),
        ("vals key", set(&["vals", "1st"], json!("x"))),
        ("vals 201 keys", set(&["vals"], Value::Object(many_vals))),
        ("card_info", set(&["card_info"], json!("가".repeat(201)))),
        ("over 8KB", set(&["vals"], Value::Object(big_vals))),
    ];
    for (what, f) in cases {
        bad_form(&kim.post("/pc/api/slips", &with_form("4812406", f)), what);
    }
    // 끝값은 돼요.
    let ok_docs: Vec<Value> = (0..40).map(|i| json!(format!("D{i:02}"))).collect();
    let f = set(&["docs"], json!(ok_docs));
    let f = {
        let mut f = f;
        f["vals"]["plan"] = json!("가".repeat(200));
        f["age"] = json!("청소년");
        f
    };
    ok(&kim.post("/pc/api/slips", &with_form("4812407", f)));
}

#[test]
fn same_req_keeps_first_form() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    let b = with_form("4812408", form());
    let no = no_of(&post(&kim, &b));
    let mut again = b.clone();
    again["form"]["vals"]["model"] = json!("다른 값");
    let s = post(&kim, &again);
    assert_eq!(no_of(&s), no, "같은 req면 같은 접수");
    assert_eq!(ok(&form_of(&kim, &no))["form"], form(), "처음 것 그대로");
}

#[test]
fn app_body_with_form_ok() {
    let ts = server();
    ts.work_today(KIM.0, "창동");
    let tok = ts.login(KIM.0, KIM.1);
    let r = ts
        .http()
        .with_token(&tok)
        .post("/api/v1/slips", &with_form("4812409", form()));
    let s = ok(&r)["slip"].clone();
    assert_eq!(s["form"], true);
    assert_eq!(
        ok(&form_of(&ts.pc_office(PARK), &no_of(&s)))["form"],
        form()
    );
}

#[test]
fn form_not_in_ledger_row() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    let s = post(&kim, &with_form("4812410", form()));
    assert_eq!(s["ledger"]["state"], "sent");
    let rows = ts.door.ledger_rows();
    assert_eq!(rows.len(), 1);
    let text = serde_json::to_string(&rows[0]).unwrap();
    assert!(!text.contains(MARK), "인쇄 값은 장부에 가지 않아요");
    let events: Vec<String> = ts.read(|c| {
        c.prepare("SELECT data FROM events")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert!(events.iter().all(|d| !d.contains(MARK)), "기록에도 없어요");
    assert!(ts.log.lines().iter().all(|l| !l.contains(MARK)));
}

/// 위치표의 칸 이름 `model_serial`처럼 밑줄이 든 값 열쇠는 돼요(첫 글자는 영문, 16자까지).
#[test]
fn vals_key_underscore_ok() {
    let ts = server();
    let kim = staff(&ts, KIM.0);
    let mut f = form();
    f["vals"]["model_serial"] = json!("SM-X000 / AB12");
    let no = no_of(&post(&kim, &with_form("4812409", f.clone())));
    assert_eq!(ok(&form_of(&kim, &no))["form"], f);
    for key in ["_model", "model-serial", "a_b_c_d_e_f_g_h_i"] {
        let mut f = form();
        f["vals"][key] = json!("x");
        bad_form(&kim.post("/pc/api/slips", &with_form("4812410", f)), key);
    }
}
