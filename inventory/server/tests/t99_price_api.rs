//! 판매 ④ 계획 A Task 4: 단가표 주소(올리기 · 지난 판 · 되돌리기 · 상담용 받기 · 설정).
//! 값은 모두 지어낸 것이에요(진짜 단가표·대리점 없음). 흉내 판가표 값 7777과 다른 사본 값 8888은 어느
//! 답에도 나오면 안 돼요.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use goodphone_server::price::fixture::{price_book, price_chung, price_mimic, price_seoul};
use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use goodphone_server::xlsx::{write_book, BookRows, Cell};
use serde_json::{json, Value};
use std::time::Duration;

const KIM: &str = "김시험";
const PARK: &str = "박시험";

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

fn upload(h: &Http, bytes: &[u8]) -> Resp {
    h.post(
        "/pc/api/price-tables",
        &json!({"file": BASE64.encode(bytes), "name": "가상 단가표.xlsm"}),
    )
}

fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
    r.json()
}

fn count(ts: &TestServer, sql: &str) -> i64 {
    ts.read(|c| c.query_row(sql, [], |r| r.get(0)).unwrap())
}

/// `settings_changed` 기록 중 `what`이 그것인 줄의 data 글.
fn settings(ts: &TestServer, what: &str) -> Vec<Value> {
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT data FROM events WHERE kind = 'settings_changed' ORDER BY event_id")
            .unwrap();
        let rows: Vec<String> = st
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        rows.into_iter()
            .map(|s| serde_json::from_str::<Value>(&s).unwrap())
            .filter(|v| v["what"] == what)
            .collect()
    })
}

fn conf_body(v: i64) -> Value {
    json!({
        "v": v,
        "store_region": {},
        "matches": [{"dev": "가상폰 A 256G", "name": "가상폰 A"}],
        "extra": [{"car": "SK", "agency": "가상대리점", "name": "가상폰 A", "typ": "all",
                   "fee": 77000, "add": 30000, "memo": ""}],
        "conds": [{"name": "가상 할부 개통", "car": "", "agency": "", "typ": "all",
                   "add": 50000, "memo": ""}],
    })
}

#[test]
fn upload_saves_and_summarizes() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let v = ok(&upload(&h, &price_book(None)));
    assert_eq!(v["table_id"], 1);
    assert_eq!(v["summary"]["서울"]["addons"], 5);
    assert_eq!(v["summary"]["서울"]["skipped"], 6);
    assert!(v["summary"]["충청"].is_object());
    let sk = v["skipped"]["서울"].as_array().unwrap();
    assert!(!sk.is_empty() && sk.len() <= 20);
    assert!(sk[0]["row"].is_u64() && sk[0]["why"].is_string());
    assert!(v["diff"].is_null(), "처음 판은 견줄 게 없어요");
    let list = ok(&h.get("/pc/api/price-tables"));
    let tables = list["tables"].as_array().unwrap();
    assert_eq!(tables.len(), 1);
    assert_eq!(tables[0]["current"], true);
    assert_eq!(tables[0]["file_name"], "가상 단가표.xlsm");
    assert_eq!(tables[0]["by"], "관리자");
    let rec = settings(&ts, "price_table");
    assert_eq!(rec.len(), 1);
    assert_eq!(rec[0]["id"], 1);
    assert_eq!(rec[0]["after"]["file_name"], "가상 단가표.xlsm");
    assert_eq!(rec[0]["after"]["summary"]["서울"]["addons"], 5);
    let text = rec[0].to_string();
    assert!(!text.contains("가상폰"), "기록엔 수만 남겨요");
}

#[test]
fn upload_bad_file_400_price_file() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let r = h.post(
        "/pc/api/price-tables",
        &json!({"file": "@@@", "name": "가"}),
    );
    assert_err(&r, 400, "price_file");
    assert_eq!(r.json()["error"]["reason"], "base64");
    let r = upload(&h, b"not a zip");
    assert_err(&r, 400, "price_file");
    assert_eq!(r.json()["error"]["reason"], "not_xlsx");
    let r = h.post("/pc/api/price-tables", &json!({"file": 5, "name": "가"}));
    assert_err(&r, 400, "price_file");
    // 이름: 글이 아니거나 120자 넘으면 400 name.
    let f = BASE64.encode(price_book(None));
    let r = h.post("/pc/api/price-tables", &json!({"file": f, "name": 3}));
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "name");
    let r = h.post(
        "/pc/api/price-tables",
        &json!({"file": f, "name": "가".repeat(121)}),
    );
    assert_eq!(r.json()["error"]["field"], "name");
    let r = h.post(
        "/pc/api/price-tables",
        &json!({"file": f, "zzz": 1, "name": "가"}),
    );
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "zzz");
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM price_tables"), 0);
}

#[test]
fn upload_too_big_413() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    // 몸이 22MB를 넘으면 413.
    let big = "A".repeat(22 * 1_048_576 + 8);
    let r = h.post("/pc/api/price-tables", &json!({"file": big, "name": "가"}));
    assert_err(&r, 413, "too_large");
    // 풀어 낸 파일이 16MB를 넘어도 413.
    let r = upload(&h, &vec![0u8; 16 * 1_048_576 + 1]);
    assert_err(&r, 413, "too_large");
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM price_tables"), 0);
}

#[test]
fn upload_no_tabs_400() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let bytes = write_book(&[
        ("시세표서울", price_seoul()),
        ("흉내 판가표", price_mimic()),
    ]);
    let r = upload(&h, &bytes);
    assert_err(&r, 400, "price_no_tabs");
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM price_tables"), 0);
}

#[test]
fn admin_only_routes_403_for_staff_and_office() {
    let ts = TestServer::start();
    seed::office(&ts, &[PARK]);
    ts.work_today(KIM, "창동");
    let f = BASE64.encode(price_book(None));
    for h in [ts.pc_staff(KIM), ts.pc_office(PARK)] {
        let r = h.post("/pc/api/price-tables", &json!({"file": f, "name": "가"}));
        assert_err(&r, 403, "forbidden");
        assert_err(&h.get("/pc/api/price-tables"), 403, "forbidden");
        assert_err(
            &h.post("/pc/api/price-tables/1/use", &json!({})),
            403,
            "forbidden",
        );
        assert_err(&h.get("/pc/api/price/conf"), 403, "forbidden");
        assert_err(
            &h.put("/pc/api/price/conf", &conf_body(0)),
            403,
            "forbidden",
        );
    }
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM price_tables"), 0);
}

/// 서울 시세표에서 8줄(가상폰 B 512G)을 빼고, 17줄(중가 블록 가상폰 A) KT 번호이동을 22 → 32로.
fn seoul_changed() -> BookRows {
    price_seoul()
        .into_iter()
        .filter(|(r, _)| *r != 8)
        .map(|(r, mut c)| {
            if r == 17 {
                c[5] = Cell::Num(32);
            }
            (r, c)
        })
        .collect()
}

#[test]
fn diff_against_previous() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    ok(&upload(&h, &price_book(None)));
    let second = write_book(&[
        ("흉내 판가표", price_mimic()),
        ("시세표 서울", seoul_changed()),
        ("시세표 충청", price_chung()),
    ]);
    let v = ok(&upload(&h, &second));
    assert_eq!(v["table_id"], 2);
    let d = &v["diff"];
    assert_eq!(d["removed"], json!(["서울 · 가상폰 B 512G"]));
    assert_eq!(d["removed_n"], 1);
    assert_eq!(d["added"], json!([]));
    assert_eq!(d["added_n"], 0);
    assert_eq!(d["changed_cells"], 1);
    // 같은 파일을 또 올리면 달라진 게 없어요.
    let v = ok(&upload(&h, &second));
    assert_eq!(v["diff"]["removed_n"], 0);
    assert_eq!(v["diff"]["changed_cells"], 0);
}

/// 이미 올린 파일(지문이 같은 것)을 또 올리면 `same_as`로 그 판을 알려요. 막지 않고 그대로 저장해요(점검 ADMIN-9).
#[test]
fn upload_tells_same_file() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let first = price_book(None);
    let v1 = ok(&upload(&h, &first));
    assert_eq!(v1["table_id"], 1);
    assert!(v1.get("same_as").is_some_and(Value::is_null), "{v1}");
    let v2 = ok(&upload(
        &h,
        &write_book(&[("시세표 서울", seoul_changed())]),
    ));
    assert!(v2.get("same_as").is_some_and(Value::is_null), "{v2}");
    // 지난 판(판 1)의 파일을 또 올려요: 저장은 되고(판 3) 같은 파일이 판 1이라고 알려요.
    let v3 = ok(&upload(&h, &first));
    assert_eq!(v3["table_id"], 3);
    let at1 = count(&ts, "SELECT at FROM price_tables WHERE table_id = 1");
    assert_eq!(v3["same_as"], json!({"table_id": 1, "at": at1}));
    assert!(v3["diff"].is_object() && v3["summary"]["서울"].is_object());
    // 같은 파일이 여럿이면 가장 새 판을 알려요.
    let v4 = ok(&upload(&h, &first));
    assert_eq!(v4["same_as"]["table_id"], 3);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM price_tables"), 4);
    assert_eq!(ok(&h.get("/pc/api/price"))["table"]["table_id"], 4);
}

#[test]
fn use_old_table() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    ok(&upload(&h, &price_book(None)));
    ok(&upload(
        &h,
        &write_book(&[("시세표 서울", seoul_changed())]),
    ));
    assert_eq!(ok(&h.get("/pc/api/price"))["table"]["table_id"], 2);
    let v = ok(&h.post("/pc/api/price-tables/1/use", &json!({})));
    assert_eq!(v["table_id"], 1);
    let p = ok(&h.get("/pc/api/price"));
    assert_eq!(p["table"]["table_id"], 1);
    assert!(p["table"]["data"]["regions"]["충청"].is_object());
    let list = ok(&h.get("/pc/api/price-tables"));
    let cur: Vec<_> = list["tables"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| (t["table_id"].as_i64().unwrap(), t["current"] == true))
        .collect();
    assert_eq!(cur, vec![(2, false), (1, true)]);
    assert_err(
        &h.post("/pc/api/price-tables/99/use", &json!({})),
        404,
        "not_found",
    );
    let rec = settings(&ts, "price_table");
    let used = rec.iter().find(|r| r["field"] == "current").unwrap();
    assert_eq!(
        (used["before"].clone(), used["after"].clone()),
        (json!(2), json!(1))
    );
}

#[test]
fn price_get_same_tag() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    ok(&upload(&h, &price_book(None)));
    let p = ok(&h.get("/pc/api/price"));
    assert_eq!(p["tag"], "t1c0");
    assert_eq!(p["conf"]["v"], 0);
    let same = ok(&h.get("/pc/api/price?have=t1c0"));
    assert_eq!(
        same,
        json!({"tag": "t1c0", "same": true, "my_region": null})
    );
    ok(&h.put("/pc/api/price/conf", &conf_body(0)));
    let p = ok(&h.get("/pc/api/price?have=t1c0"));
    assert_eq!(p["tag"], "t1c1");
    assert_eq!(p["conf"]["conds"][0]["name"], "가상 할부 개통");
    assert!(p["table"].is_object());
}

#[test]
fn price_get_staff_ok_no_table_404() {
    let ts = TestServer::start();
    seed::office(&ts, &[PARK]);
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    assert_err(&staff.get("/pc/api/price"), 404, "price_no_table");
    ok(&upload(&ts.pc_admin(), &price_book(None)));
    let p = ok(&staff.get("/pc/api/price"));
    assert_eq!(p["table"]["table_id"], 1);
    assert!(p["table"]["at"].is_i64());
    assert!(p["conf"]["store_region"].is_object());
    let p = ok(&ts.pc_office(PARK).get("/pc/api/price"));
    assert_eq!(p["tag"], "t1c0");
}

/// 계획 B Task 1: 상담 지역 처음 값. 직원은 오늘 매장의 지역(정하지 않았으면 서울), 오늘 매장이 없으면 null.
#[test]
fn price_get_my_region() {
    let ts = TestServer::start();
    seed::office(&ts, &[PARK]);
    let h = ts.pc_admin();
    ok(&upload(&h, &price_book(None)));
    let cd = seed::place_id(&ts, "창동");
    let mut body = conf_body(0);
    body["store_region"] = json!({ cd.to_string(): "충청" });
    ok(&h.put("/pc/api/price/conf", &body));
    ts.work_today(KIM, "창동");
    let kim = ts.pc_staff(KIM);
    let p = ok(&kim.get("/pc/api/price"));
    assert_eq!(p["my_region"], "충청");
    let tag = p["tag"].as_str().unwrap().to_string();
    let same = ok(&kim.get(&format!("/pc/api/price?have={tag}")));
    assert_eq!(same["same"], true);
    assert_eq!(same["my_region"], "충청", "같은 판이어도 지역은 매번");
    // 출근을 찍기 전에 [상담]을 열어 둔 직원도, 찍고 나서 다시 열면 바로 자기 매장의 지역이에요.
    let lee = ts.pc_staff("이시험");
    assert_eq!(ok(&lee.get("/pc/api/price"))["my_region"], Value::Null);
    ts.advance(Duration::from_secs(60));
    ts.work_today("이시험", "다산");
    ts.advance(Duration::from_secs(30));
    let lee = ok(&lee.get("/pc/api/price"));
    assert_eq!(lee["my_region"], "서울", "정하지 않은 매장은 서울");
    let office = ok(&ts.pc_office(PARK).get("/pc/api/price"));
    assert_eq!(office["my_region"], Value::Null);
    assert_eq!(ok(&h.get("/pc/api/price"))["my_region"], Value::Null);
}

#[test]
fn conf_put_get_and_conflict() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let empty = ok(&h.get("/pc/api/price/conf"));
    assert_eq!(empty["v"], 0);
    assert_eq!(empty["conds"], json!([]));
    let saved = ok(&h.put("/pc/api/price/conf", &conf_body(0)));
    assert_eq!(saved["v"], 1);
    assert_eq!(saved["extra"][0]["add"], 30000);
    assert_eq!(ok(&h.get("/pc/api/price/conf")), saved);
    assert_err(
        &h.put("/pc/api/price/conf", &conf_body(0)),
        409,
        "price_conf_changed",
    );
    let mut bad = conf_body(1);
    bad["conds"][0]["typ"] = json!("x");
    let r = h.put("/pc/api/price/conf", &bad);
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "conds.0.typ");
    let rec = settings(&ts, "price_conf");
    assert_eq!(rec.len(), 1, "바뀐 것만 기록");
    assert!(rec[0]["after"].as_str().unwrap().contains("가상 할부 개통"));
}

/// 최종 점검 SRVSALES-4 · APIFUZZ-1: 공통 조건이 여러 줄이라 설정 글이 길어도(예전에는 앞 200자만 견줬어요) 뒤쪽의 추가 조건 ·
/// 매장 지역 바꿈이 기록에 남고, 앞뒤 글에는 바뀐 것만 있어요.
#[test]
fn conf_change_is_recorded_even_with_many_conds() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let (cd, ds) = (
        seed::place_id(&ts, "창동").to_string(),
        seed::place_id(&ts, "다산").to_string(),
    );
    let extra = |name: &str, add: i64| {
        json!({"car": "SK", "agency": "가상대리점", "name": name, "typ": "all", "fee": 77000,
               "add": add, "memo": ""})
    };
    let conds: Vec<Value> = (1..=5)
        .map(|n| {
            json!({"name": format!("가상 조건 {n}"), "car": "", "agency": "", "typ": "all",
                   "add": 50000, "memo": ""})
        })
        .collect();
    let mut body = json!({
        "v": 0,
        "store_region": {cd.as_str(): "서울", ds.as_str(): "서울"},
        "matches": [{"dev": "가상폰 A 256G", "name": "가상폰 A"}, {"dev": "가상폰 B 256G", "name": "가상폰 B"}],
        "extra": [extra("가상폰 A", 30000), extra("가상폰 B", 20000), extra("가상폰 C", -5000)],
        "conds": conds,
    });
    // 고쳐서 저장하고, 늘어난 기록의 앞뒤 글을 돌려줘요.
    let mut save = |edit: &dyn Fn(&mut Value)| -> Vec<[Value; 2]> {
        let had = settings(&ts, "price_conf").len();
        edit(&mut body);
        let saved = ok(&h.put("/pc/api/price/conf", &body));
        body["v"] = saved["v"].clone();
        assert_eq!(saved, body, "저장한 값은 그대로");
        let recs = settings(&ts, "price_conf");
        recs[had..]
            .iter()
            .map(|r| [r["before"].clone(), r["after"].clone()])
            .collect()
    };
    let text = |v: Value| json!(v.to_string());
    assert_eq!(save(&|_| {}).len(), 1, "처음 저장");
    let rec = save(&|b| b["extra"][2]["add"] = json!(-50000));
    let want = |add: i64| text(json!({ "extra": [extra("가상폰 C", add)] }));
    assert_eq!(rec, [[want(-5000), want(-50000)]]);
    let rec = save(&|b| b["store_region"][cd.as_str()] = json!("충청"));
    let want = |region: &str| text(json!({ "store_region": {cd.as_str(): region} }));
    assert_eq!(rec, [[want("서울"), want("충청")]]);
    let none: [[Value; 2]; 0] = [];
    assert_eq!(save(&|_| {}), none, "같은 값이면 기록이 없어요");
    // 줄 차례만 바꿔도 기록해요(자리가 바뀐 줄만).
    let rec = save(&|b| b["matches"].as_array_mut().unwrap().swap(0, 1));
    let pair = |x: &str| json!({"dev": format!("가상폰 {x} 256G"), "name": format!("가상폰 {x}")});
    let want = |x: &str, y: &str| text(json!({ "matches": [pair(x), pair(y)] }));
    assert_eq!(rec, [[want("A", "B"), want("B", "A")]]);
}

#[test]
fn nothing_of_mimic_tab_in_any_response() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let mut texts = vec![];
    for r in [
        upload(&h, &price_book(None)),
        upload(&h, &price_book(None)),
        h.get("/pc/api/price-tables"),
        h.post("/pc/api/price-tables/1/use", &json!({})),
        h.get("/pc/api/price"),
    ] {
        assert_eq!(r.status, 200);
        texts.push(String::from_utf8_lossy(&r.body).to_string());
    }
    let data: Vec<String> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT data || summary FROM price_tables")
            .unwrap();
        let rows = st.query_map([], |r| r.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    });
    texts.extend(data);
    let ev: Vec<String> = ts.read(|c| {
        let mut st = c.prepare("SELECT data FROM events").unwrap();
        let rows = st.query_map([], |r| r.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    });
    texts.extend(ev);
    for t in &texts {
        for bad in [
            "7777",
            "77770000",
            "8888",
            "88880000",
            "흉내",
            "마진",
            "리베이트",
        ] {
            assert!(!t.contains(bad), "{bad}");
        }
    }
}

// ── 계획 C Task 1: 앱 주소 `GET /api/v1/price`(사람 열쇠). 답은 PC 상담용 받기와 같은 모양이에요. ──

const KIM_PIN: &str = "0420";
const PARK_PIN: &str = "735190";

fn app_get(ts: &TestServer, tok: &str, path: &str) -> Resp {
    ts.http().with_token(tok).get(path)
}

#[test]
fn app_price_staff_gets_table() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let up = ok(&upload(&h, &price_book(None)));
    let cd = seed::place_id(&ts, "창동");
    let mut body = conf_body(0);
    body["store_region"] = json!({ cd.to_string(): "충청" });
    ok(&h.put("/pc/api/price/conf", &body));
    ts.work_today(KIM, "창동");
    let tok = ts.login(KIM, KIM_PIN);
    let p = ok(&app_get(&ts, &tok, "/api/v1/price"));
    assert_eq!(p["table"]["table_id"], up["table_id"]);
    assert!(p["table"]["at"].is_i64());
    // 앱 답에는 `data` 칸을 두지 않아요(t17): 판 내용은 `table.book`.
    assert!(p["table"]["book"]["regions"].is_object());
    assert!(p["table"].get("data").is_none());
    assert_eq!(p["conf"]["conds"][0]["name"], "가상 할부 개통");
    assert_eq!(p["my_region"], "충청");
    let tag = p["tag"].as_str().unwrap().to_string();
    let same = ok(&app_get(&ts, &tok, &format!("/api/v1/price?have={tag}")));
    assert_eq!(same, json!({"tag": tag, "same": true, "my_region": "충청"}));
    // PC 상담용 받기와 같은 답이에요(관리자 PC는 매장이 없어 my_region만, 판 내용 칸은 이름만 달라요).
    let mut pc = ok(&h.get("/pc/api/price"));
    pc["my_region"] = json!("충청");
    let book = pc["table"].as_object_mut().unwrap().remove("data").unwrap();
    pc["table"]["book"] = book;
    assert_eq!(p, pc);
}

#[test]
fn app_price_no_table_404() {
    let ts = TestServer::start();
    ts.work_today(KIM, "창동");
    let tok = ts.login(KIM, KIM_PIN);
    assert_err(&app_get(&ts, &tok, "/api/v1/price"), 404, "price_no_table");
}

#[test]
fn app_price_office_null_region() {
    let ts = TestServer::start();
    seed::office(&ts, &[PARK]);
    ok(&upload(&ts.pc_admin(), &price_book(None)));
    let tok = ts.login(PARK, PARK_PIN);
    let p = ok(&app_get(&ts, &tok, "/api/v1/price"));
    assert_eq!(p["my_region"], Value::Null);
    assert_eq!(p["table"]["table_id"], 1);
    // 출근하지 않은 직원도 null(매장을 모르면 지역도 몰라요).
    let tok = ts.login(KIM, KIM_PIN);
    assert_eq!(
        ok(&app_get(&ts, &tok, "/api/v1/price"))["my_region"],
        Value::Null
    );
}

#[test]
fn app_price_needs_person() {
    let ts = TestServer::start();
    ok(&upload(&ts.pc_admin(), &price_book(None)));
    let install = goodphone_server::ids::new_uuid_v4();
    let tok = ts.login_on(&install, KIM, KIM_PIN, None).json()["token"]
        .as_str()
        .unwrap()
        .to_string();
    let device_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE install_id = ?1",
            [&install],
            |r| r.get(0),
        )
        .unwrap()
    });
    let admin = goodphone_server::events::Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: goodphone_server::events::Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    let at = ts.state.clock.now_ms();
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    assert_err(&app_get(&ts, &tok, "/api/v1/price"), 403, "need_person");
    // 공용 폰에서 일 하나에만 쓰는 열쇠도 단가표를 못 봐요(최종 점검 ROLE-1).
    let batch = goodphone_server::ids::new_uuid_v4();
    let v = ok(&ts.login_on(&install, KIM, KIM_PIN, Some(&batch)));
    let one_job = v["token"].as_str().unwrap();
    assert_err(&app_get(&ts, one_job, "/api/v1/price"), 403, "need_person");
    assert_err(&ts.http().get("/api/v1/price"), 401, "unauthorized");
}
