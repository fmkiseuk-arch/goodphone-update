//! 판매 ② 계획 A Task 8: PC 주소(약속 3장) — 접수·목록·다시 넣기, 판매 장부 연결, 이름표, 목록 받기, 맨 위
//! 알림 줄. 장부 번호·손님 값은 모두 지어낸 것이에요.

use goodphone_server::slip::row::COLS;
use goodphone_server::slip::{lists, lock, names};
use goodphone_server::testkit::{seed, Http, Resp, TestServer, T0};
use rusqlite::params;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const KIM: &str = "김시험";
const PARK: &str = "박시험";
const PIN: &str = "482913";
/// 지어낸 장부 번호(30자).
const BOOK: &str = "FAKEBOOK_abcdefghijklmnopqrstu";
const SEC: Duration = Duration::from_secs(1);

fn heads() -> Vec<&'static str> {
    let mut h = vec!["순번", "줄"];
    h.extend(COLS);
    h
}

fn link() -> String {
    format!("https://docs.google.com/spreadsheets/d/{BOOK}/edit#gid=0")
}

/// 장부 머리글 · 관리자 비밀번호 · 대리점 `SK|AB` · 매장 이름표 · 명단 사본.
fn server() -> TestServer {
    let ts = TestServer::start();
    ts.door.set_ledger(&heads(), &[]);
    ts.door.set_admin_pin(PIN);
    let cd = seed::place_id(&ts, "창동");
    let roster = json!({
        "at": T0,
        "staff": [{"name": KIM, "home_store": "창동", "test": false, "gen": "g1", "dup": false}],
        "stores": ["창동"]
    });
    ts.write(|tx| {
        names::put_kind(tx, "agency", &[("SK|AB".into(), "AB".into())], T0)?;
        names::put_kind(tx, "store", &[(cd.to_string(), "창동점".into())], T0)?;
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

/// 개통실·관리자의 접수 몸(창동, 판매자 김시험).
fn office_body(ts: &TestServer, serial: &str) -> Value {
    let mut b = body(serial);
    b["as"] = json!({"place_id": seed::place_id(ts, "창동"), "seller": KIM});
    b
}

fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{} {}", r.code(), r.json());
    r.json()
}

fn post_slip(ts: &TestServer, h: &Http, serial: &str) -> Value {
    ok(&h.post("/pc/api/slips", &office_body(ts, serial)))["slip"].clone()
}

fn no_of(slip: &Value) -> String {
    slip["no"].as_str().unwrap().to_string()
}

fn set_ledger(ts: &TestServer, admin: &Http) -> Value {
    ok(&admin.put(
        "/pc/api/ledger",
        &json!({"link": link(), "tab": "굳폰", "admin_pin": PIN}),
    ));
    let _ = ts;
    ok(&admin.get("/pc/api/ledger"))
}

fn wait_until(limit: Duration, f: impl Fn() -> bool) -> bool {
    let until = Instant::now() + limit;
    while Instant::now() < until {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    f()
}

fn codes(v: &Value) -> Vec<String> {
    v["notices"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["code"].as_str().unwrap().to_string())
        .collect()
}

fn notice(v: &Value, code: &str) -> Option<String> {
    v["notices"]
        .as_array()?
        .iter()
        .find(|n| n["code"] == code)
        .map(|n| n["message"].as_str().unwrap().to_string())
}

#[test]
fn staff_session_can_post() {
    let ts = server();
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    let s = ok(&staff.post("/pc/api/slips", &body("4812401")))["slip"].clone();
    assert_eq!(s["store"], "창동");
    assert_eq!(s["seller"], KIM);
    assert_eq!(s["by"], KIM);
    assert_eq!(s["ledger"]["state"], "sent");
    let no = no_of(&s);
    let mine = ok(&staff.get("/pc/api/slips/mine"));
    assert_eq!(mine["rows"].as_array().unwrap().len(), 1);
    assert_eq!(
        ok(&staff.get(&format!("/pc/api/slips/{no}")))["slip"]["no"],
        no.as_str()
    );
    assert_eq!(ok(&staff.get("/pc/api/slips/lists"))["as"], Value::Null);
    let seen = ok(&staff.get("/pc/api/slips/serial?n=4812401"));
    assert_eq!(seen["dup"]["no"], no.as_str());
    // 직원은 as를 보낼 수 없어요.
    let r = staff.post("/pc/api/slips", &office_body(&ts, "4812402"));
    assert_eq!((r.status, r.code()), (400, "bad_request".to_string()));
}

#[test]
fn staff_cannot_list_all() {
    let ts = server();
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    for path in ["/pc/api/slips", "/pc/api/ledger", "/pc/api/ledger/names"] {
        let r = staff.get(path);
        assert_eq!(
            (r.status, r.code()),
            (403, "forbidden".to_string()),
            "{path}"
        );
    }
    let r = staff.post("/pc/api/slips/261204-0001/resend", &json!({}));
    assert_eq!(r.status, 403);
}

#[test]
fn office_list_order() {
    let ts = server();
    let office = ts.pc_office(PARK);
    let nos: Vec<String> = (0..5)
        .map(|i| {
            let s = post_slip(&ts, &office, &format!("48124{}", 10 + i));
            ts.advance(SEC);
            no_of(&s)
        })
        .collect();
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        let set = |no: &str, state: &str, warn: &str, missing: &str| {
            tx.execute(
                "UPDATE slips SET ledger_state = ?2, warn = ?3, ledger_missing = ?4,
                    ledger_row = CASE WHEN ?2 = 'sent' THEN 5 ELSE NULL END
                 WHERE no = ?1",
                params![no, state, warn, missing],
            )
        };
        set(&nos[0], "sent", "[]", "[]")?;
        set(&nos[1], "sent", "[\"판매루트 이름 없음\"]", "[]")?;
        set(&nos[2], "wait", "[]", "[]")?;
        set(&nos[3], "wait", "[]", "[]")?;
        set(&nos[4], "sent", "[]", "[\"판매 메모\"]")?;
        tx.execute(
            "UPDATE slips SET created_at = ?2 WHERE no = ?1",
            params![nos[2], now - 660_000],
        )
    })
    .unwrap();
    let rows = ok(&office.get("/pc/api/slips"))["rows"].clone();
    let got: Vec<&str> = rows
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["no"].as_str().unwrap())
        .collect();
    assert_eq!(got, [&nos[2], &nos[3], &nos[4], &nos[1], &nos[0]]);
    assert_eq!(rows[0]["ledger"]["state"], "stuck");
    assert_eq!(rows[1]["ledger"]["state"], "wait");
    // 사장님 결정(2026-12-19, 2번): 개통실 목록도 손님 값을 그대로.
    assert_eq!(rows[0]["cust"]["name"], "홍시험");
    assert_eq!(rows[0]["cust"]["phone"], "010-0000-0000");
    // 다른 매장만 · 기간 틀림.
    let other = seed::place_id(&ts, "다산");
    let r = ok(&office.get(&format!("/pc/api/slips?store={other}")));
    assert!(r["rows"].as_array().unwrap().is_empty());
    let cd = seed::place_id(&ts, "창동");
    let r = ok(&office.get(&format!("/pc/api/slips?store={cd}&days=1")));
    assert_eq!(r["rows"].as_array().unwrap().len(), 5);
    for bad in ["days=0", "days=32", "days=x", "store=abc"] {
        let r = office.get(&format!("/pc/api/slips?{bad}"));
        assert_eq!(
            (r.status, r.code()),
            (400, "bad_request".to_string()),
            "{bad}"
        );
    }
}

/// 셋째 점검 FLOWALL-3: 같은 일련번호를 알고 또 넣은 접수(`dup_of`)도 경고예요. 다른 경고가 하나도 없어도 그 뒤에 낸
/// 말끔한 접수보다 앞에 와요.
#[test]
fn office_list_puts_a_known_duplicate_up() {
    let ts = server();
    let office = ts.pc_office(PARK);
    let first = no_of(&post_slip(&ts, &office, "4812431"));
    ts.advance(SEC);
    let mut b = office_body(&ts, "4812431");
    b["dup_ok"] = json!(true);
    let again = no_of(&ok(&office.post("/pc/api/slips", &b))["slip"]);
    ts.advance(SEC);
    let clean = no_of(&post_slip(&ts, &office, "4812432"));
    // 장부 이름표를 다 채운 매장처럼 다른 경고는 없어요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE slips SET ledger_state = 'sent', ledger_row = 5, warn = '[]', ledger_missing = '[]'",
            [],
        )
    })
    .unwrap();
    let rows = ok(&office.get("/pc/api/slips"))["rows"].clone();
    let got: Vec<&str> = rows
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["no"].as_str().unwrap())
        .collect();
    assert_eq!(got, [&again, &clean, &first]);
    assert_eq!(rows[0]["dup_of"], first.as_str());
    assert_eq!(rows[1]["dup_of"], Value::Null);
}

/// 전체 점검 SLIP-4: 500줄에서 잘렸으면 `more: true`로 알려요. 줄 수(500)와 차례는 그대로예요.
#[test]
fn office_list_says_more() {
    let ts = server();
    let office = ts.pc_office(PARK);
    let cd = seed::place_id(&ts, "창동");
    let other = seed::place_id(&ts, "다산");
    let now = ts.state.clock.now_ms();
    let day = goodphone_server::clock::kst_date(now);
    // 지어낸 접수 줄(t74와 같은 모양): 손님 값 자리에는 지어낸 바이트예요.
    let put = |from: i64, to: i64, place: i64| {
        ts.write(|tx| {
            for n in from..to {
                tx.execute(
                    "INSERT INTO slips(req, no, rid, kst_date, seq, created_at, updated_at, by_name,
                                       by_role, seller, place_id, sk, car, typ, goods, serial,
                                       serial_later, usim_only, shown, secret, warn, ledger_state,
                                       ledger_row, ledger_missing)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, '박시험', 'office', '김시험', ?7, '모바일',
                             'SK', '이동', 'SK 이동 · 가상폰 A', '', 0, 0, '{}', x'01020304', '[]',
                             'sent', 5, '[]')",
                    params![
                        format!("00000000-0000-4000-8000-{n:012}"),
                        format!("261218-{:04}", n + 1),
                        format!("{n:08x}"),
                        day,
                        n + 1,
                        now - n,
                        place
                    ],
                )?;
            }
            Ok::<_, rusqlite::Error>(())
        })
        .unwrap();
    };
    let len = |r: &Value| r["rows"].as_array().unwrap().len();
    put(0, 500, cd);
    let r = ok(&office.get("/pc/api/slips"));
    assert_eq!((len(&r), &r["more"]), (500, &json!(false)), "딱 500줄");
    put(500, 501, other);
    let r = ok(&office.get("/pc/api/slips"));
    assert_eq!((len(&r), &r["more"]), (500, &json!(true)), "501줄");
    // 가장 오래된 한 줄이 잘려요(차례는 그대로).
    assert_eq!(r["rows"][0]["no"], "261218-0001");
    assert_eq!(r["rows"][499]["no"], "261218-0500");
    // 매장을 고르면 500줄 안이라 다 보여요.
    let r = ok(&office.get(&format!("/pc/api/slips?store={other}")));
    assert_eq!((len(&r), &r["more"]), (1, &json!(false)), "다른 매장만");
    let r = ok(&office.get(&format!("/pc/api/slips?store={cd}")));
    assert_eq!((len(&r), &r["more"]), (500, &json!(false)), "한 매장 500줄");
}

#[test]
fn admin_resend_pulls_forward() {
    let ts = server();
    let admin = ts.pc_admin();
    ts.door.ledger_unset();
    let s = post_slip(&ts, &admin, "4812420");
    assert_eq!(s["ledger"]["state"], "wait");
    let no = no_of(&s);
    // 장부를 다시 연결해도 10분 뒤까지는 기다려요. [다시 넣기]는 바로 보내요.
    ts.door.set_ledger(&heads(), &[]);
    let r = ok(&admin.post(&format!("/pc/api/slips/{no}/resend"), &json!({})));
    assert_eq!(r["slip"]["ledger"]["state"], "sent");
    assert_eq!(ts.door.ledger_rows().len(), 1);
    let data: String = ts.read(|c| {
        c.query_row(
            "SELECT data FROM events WHERE kind = 'slip_resend'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(
        serde_json::from_str::<Value>(&data).unwrap(),
        json!({"no": no})
    );
    // 개통실은 못 해요.
    let office = ts.pc_office(PARK);
    let r = office.post(&format!("/pc/api/slips/{no}/resend"), &json!({}));
    assert_eq!(r.status, 403);
}

#[test]
fn resend_failure_answers_wait() {
    let ts = server();
    let admin = ts.pc_admin();
    ts.door.ledger_fail("ledger_busy", 2);
    let no = no_of(&post_slip(&ts, &admin, "4812421"));
    let r = ok(&admin.post(&format!("/pc/api/slips/{no}/resend"), &json!({})));
    assert_eq!(r["slip"]["ledger"]["state"], "wait");
    assert_eq!(r["slip"]["ledger"]["err"], "ledger_busy");
    let tries: i64 = ts.read(|c| {
        c.query_row(
            "SELECT o.tries FROM slips s JOIN slip_out o ON o.slip_id = s.slip_id WHERE s.no = ?1",
            [&no],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(tries, 2);
}

#[test]
fn resend_sent_is_bad_state() {
    let ts = server();
    let admin = ts.pc_admin();
    let no = no_of(&post_slip(&ts, &admin, "4812422"));
    let r = admin.post(&format!("/pc/api/slips/{no}/resend"), &json!({}));
    assert_eq!((r.status, r.code()), (409, "bad_state".to_string()));
    let r = admin.post("/pc/api/slips/261204-0099/resend", &json!({}));
    assert_eq!((r.status, r.code()), (404, "not_found".to_string()));
    assert_eq!(ts.door.count("ledger_add"), 1);
}

#[test]
fn ledger_put_parses_link() {
    let ts = server();
    let admin = ts.pc_admin();
    let v = set_ledger(&ts, &admin);
    assert_eq!(v["set"], true);
    assert_eq!(v["tab"], "굳폰");
    assert_eq!(v["title"], "가짜 판매 장부");
    assert_eq!(v["missing"], json!([]));
    let seen = ts.door.seen();
    let s = seen.iter().rev().find(|s| s.op == "ledger_set").unwrap();
    assert_eq!(s.fields["book"], BOOK);
    assert_eq!(s.fields["tab"], "굳폰");
    let all: String = ts.read(|c| {
        c.query_row(
            "SELECT group_concat(key || '=' || value, ';') FROM settings",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert!(!all.contains(BOOK), "설정에 장부 번호가 없어요");
    let ev: String = ts.read(|c| {
        c.query_row(
            "SELECT data FROM events WHERE kind = 'ledger_set'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert!(!ev.contains(BOOK));
    assert_eq!(
        serde_json::from_str::<Value>(&ev).unwrap(),
        json!({"tab": "굳폰", "missing": []})
    );
    // 연결하면 장부 목록 받기를 바로 시작해요.
    assert!(wait_until(Duration::from_secs(10), || ts
        .door
        .count("ledger_lists")
        == 1));
    // 링크 끝이 달라도 번호만 꺼내요.
    for l in [
        format!("https://docs.google.com/spreadsheets/d/{BOOK}"),
        format!("https://docs.google.com/spreadsheets/d/{BOOK}/edit?usp=sharing"),
        format!("https://docs.google.com/spreadsheets/u/0/d/{BOOK}/edit"),
    ] {
        ok(&admin.put(
            "/pc/api/ledger",
            &json!({"link": l, "tab": "굳폰", "admin_pin": PIN}),
        ));
        let seen = ts.door.seen();
        let s = seen.iter().rev().find(|s| s.op == "ledger_set").unwrap();
        assert_eq!(s.fields["book"], BOOK, "{l}");
    }
}

/// 전체 점검 S2A-4: 장부 연결을 고치면(PUT 성공) 장부 탓(연결 안 됨·권한·탭·머리글)으로 기다리던 접수는 바로 보낼
/// 차례가 되고, 다른 까닭(열쇠 없음 등)으로 기다리는 것은 그대로예요.
#[test]
fn ledger_put_makes_ledger_waits_due_now() {
    let ts = server();
    let admin = ts.pc_admin();
    let later = T0 + 3_600_000;
    ts.write(|tx| {
        for (id, err) in [
            (9001, "ledger_shape"),
            (9002, "ledger_no_tab"),
            (9003, "ledger_access"),
            (9004, "ledger_unset"),
            (9005, "key_missing"),
        ] {
            tx.execute(
                "INSERT INTO slip_out(slip_id, tries, next_try_at, last_err) VALUES (?1, 3, ?2, ?3)",
                params![id, later, err],
            )?;
        }
        Ok::<(), rusqlite::Error>(())
    })
    .unwrap();
    set_ledger(&ts, &admin);
    let due: Vec<(i64, i64)> = ts.read(|c| {
        let mut q = c
            .prepare("SELECT slip_id, next_try_at FROM slip_out ORDER BY slip_id")
            .unwrap();
        let rows = q
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        rows
    });
    assert_eq!(
        due,
        vec![(9001, 0), (9002, 0), (9003, 0), (9004, 0), (9005, later)]
    );
}

#[test]
fn ledger_put_bad_link_400() {
    let ts = server();
    let admin = ts.pc_admin();
    let long = "a".repeat(81);
    for (l, tab, pin, field) in [
        (
            "https://example.com/x".to_string(),
            "굳폰",
            Some(PIN),
            "link",
        ),
        (String::new(), "굳폰", Some(PIN), "link"),
        (
            "https://docs.google.com/spreadsheets/d/short/edit".to_string(),
            "굳폰",
            Some(PIN),
            "link",
        ),
        (
            "https://docs.google.com/spreadsheets/d/bad.chars!abcdefghijklmnopqrst/edit"
                .to_string(),
            "굳폰",
            Some(PIN),
            "link",
        ),
        (
            format!("https://docs.google.com/spreadsheets/d/{long}/edit"),
            "굳폰",
            Some(PIN),
            "link",
        ),
        (link(), "", Some(PIN), "tab"),
        (link(), &"탭".repeat(51), Some(PIN), "tab"),
        (link(), "굳폰", None, "admin_pin"),
    ] {
        let mut b = json!({"link": l, "tab": tab});
        if let Some(pin) = pin {
            b["admin_pin"] = json!(pin);
        }
        let r = admin.put("/pc/api/ledger", &b);
        assert_eq!(
            (r.status, r.code()),
            (400, "bad_request".to_string()),
            "{b}"
        );
        assert_eq!(r.json()["error"]["field"], field, "{b}");
    }
    assert_eq!(ts.door.count("ledger_set"), 0);
}

#[test]
fn ledger_put_shape_409() {
    let ts = server();
    let admin = ts.pc_admin();
    ts.door.set_ledger(&["순번", "줄", "고객명"], &[]);
    let r = admin.put(
        "/pc/api/ledger",
        &json!({"link": link(), "tab": "굳폰", "admin_pin": PIN}),
    );
    assert_eq!((r.status, r.code()), (409, "bad_state".to_string()));
    let v = r.json();
    assert_eq!(v["error"]["door_code"], "ledger_shape");
    assert!(!v["error"]["missing"].as_array().unwrap().is_empty());
    assert_eq!(ok(&admin.get("/pc/api/ledger"))["set"], false);
    // 비밀번호가 틀리면 입구의 코드 그대로.
    ts.door.set_ledger(&heads(), &[]);
    let r = admin.put(
        "/pc/api/ledger",
        &json!({"link": link(), "tab": "굳폰", "admin_pin": "000000"}),
    );
    assert_eq!(
        r.code(),
        "bad_credentials",
        "입구 거절은 door_to_api 그대로"
    );
}

#[test]
fn ledger_get_status() {
    let ts = server();
    let admin = ts.pc_admin();
    let v = ok(&admin.get("/pc/api/ledger"));
    assert_eq!(v["set"], false);
    assert_eq!(
        (v["wait"].clone(), v["stuck"].clone()),
        (json!(0), json!(0))
    );
    assert_eq!(v["last_ok_at"], Value::Null);
    assert_eq!(v["key"], "ok", "접수가 없으면 열쇠도 아직 없어도 돼요");
    set_ledger(&ts, &admin);
    let sent = post_slip(&ts, &admin, "4812430");
    ts.door.ledger_fail("ledger_busy", 1000);
    post_slip(&ts, &admin, "4812431");
    post_slip(&ts, &admin, "4812432");
    let v = ok(&admin.get("/pc/api/ledger"));
    assert_eq!(
        (v["wait"].clone(), v["stuck"].clone()),
        (json!(2), json!(0))
    );
    assert_eq!(v["last_err"], "ledger_busy");
    assert_eq!(v["last_ok_at"], sent["ledger"]["at"]);
    assert_eq!(v["key"], "unescrowed");
    assert!(v["lists_at"].is_i64() || v["lists_at"].is_null());
    ts.advance(SEC * 600);
    post_slip(&ts, &admin, "4812433");
    let v = ok(&admin.get("/pc/api/ledger"));
    assert_eq!(
        (v["wait"].clone(), v["stuck"].clone()),
        (json!(1), json!(2))
    );
    // 맡긴 표시가 지문과 같으면 ok, 열쇠 파일이 없으면 missing.
    let key: [u8; 32] = std::fs::read(ts.state.cfg.data_dir.join(lock::KEY_FILE))
        .unwrap()
        .try_into()
        .unwrap();
    let mark = lock::fingerprint(&key);
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![lock::ESCROW_KV, mark, T0],
        )
    })
    .unwrap();
    assert_eq!(ok(&admin.get("/pc/api/ledger"))["key"], "ok");
    std::fs::remove_file(ts.state.cfg.data_dir.join(lock::KEY_FILE)).unwrap();
    assert_eq!(ok(&admin.get("/pc/api/ledger"))["key"], "missing");
}

#[test]
fn names_put_replaces_kind() {
    let ts = server();
    let admin = ts.pc_admin();
    let r = ok(&admin.put(
        "/pc/api/ledger/names/plan",
        &json!({"rows": [["SK|가", "가 요금제"], ["SK|나", "나 요금제"]]}),
    ));
    assert_eq!(r, json!({"n": 2}));
    let v = ok(&admin.get("/pc/api/ledger/names"));
    assert_eq!(
        v["names"]["plan"],
        json!([["SK|가", "가 요금제"], ["SK|나", "나 요금제"]])
    );
    assert_eq!(v["names"]["agency"], json!([["SK|AB", "AB"]]));
    ok(&admin.put(
        "/pc/api/ledger/names/plan",
        &json!({"rows": [["SK|가", "새 요금제"]]}),
    ));
    let v = ok(&admin.get("/pc/api/ledger/names"));
    assert_eq!(v["names"]["plan"], json!([["SK|가", "새 요금제"]]));
    let deleted: i64 = ts.read(|c| {
        c.query_row(
            "SELECT deleted FROM ledger_names WHERE kind = 'plan' AND ours = 'SK|나'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(deleted, 1);
    let ev: String = ts.read(|c| {
        c.query_row(
            "SELECT data FROM events WHERE kind = 'ledger_names' ORDER BY event_id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(
        serde_json::from_str::<Value>(&ev).unwrap(),
        json!({"kind": "plan", "n": 1})
    );
    // 틀린 종류는 404, 틀린 줄은 400 rows.
    let r = admin.put("/pc/api/ledger/names/nope", &json!({"rows": []}));
    assert_eq!(r.status, 404);
    let too_many: Vec<Value> = (0..5001).map(|i| json!([format!("SK|{i}"), "x"])).collect();
    for bad in [
        json!({"rows": "x"}),
        json!({}),
        json!({"rows": [["SK|가"]]}),
        json!({"rows": [["SK|가", "a", "b"]]}),
        json!({"rows": [["", "a"]]}),
        json!({"rows": [["SK|가", 3]]}),
        json!({"rows": [["SK|가", "가".repeat(101)]]}),
        json!({"rows": too_many}),
    ] {
        let r = admin.put("/pc/api/ledger/names/plan", &bad);
        assert_eq!((r.status, r.code()), (400, "bad_request".to_string()));
        assert_eq!(r.json()["error"]["field"], "rows");
    }
    let v = ok(&admin.get("/pc/api/ledger/names"));
    assert_eq!(v["names"]["plan"], json!([["SK|가", "새 요금제"]]));
}

#[test]
fn names_needed_lists_warned_values() {
    let ts = server();
    let admin = ts.pc_admin();
    post_slip(&ts, &admin, "4812440");
    let need: Vec<(String, String)> = ts.read(|c| {
        let shown: String = c
            .query_row("SELECT shown FROM slips", [], |r| r.get(0))
            .unwrap();
        let v: Value = serde_json::from_str(&shown).unwrap();
        v["need"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                (
                    p[0].as_str().unwrap().to_string(),
                    p[1].as_str().unwrap().to_string(),
                )
            })
            .collect()
    });
    assert!(!need.is_empty(), "견본 접수는 이름표가 비어 경고가 있어요");
    let v = ok(&admin.get("/pc/api/ledger/names"));
    for (kind, ours) in &need {
        let list = v["needed"][kind].as_array().unwrap();
        assert!(list.contains(&json!(ours)), "{kind} {ours}");
    }
    // 이름표를 적으면 그 값은 빠져요.
    let (kind, ours) = need[0].clone();
    ok(&admin.put(
        &format!("/pc/api/ledger/names/{kind}"),
        &json!({"rows": [[ours, "장부 글"]]}),
    ));
    let v = ok(&admin.get("/pc/api/ledger/names"));
    let left = v["needed"][&kind].as_array().cloned().unwrap_or_default();
    assert!(!left.contains(&json!(ours)));
    // 30일이 지난 접수의 경고는 보지 않아요(세션은 12시간이라 다시 들어가요).
    ts.advance(SEC * 86_400 * 31);
    let admin = ts.pc_admin();
    let v = ok(&admin.get("/pc/api/ledger/names"));
    let all: usize = v["needed"]
        .as_object()
        .unwrap()
        .values()
        .map(|l| l.as_array().unwrap().len())
        .sum();
    assert_eq!(all, 0);
}

#[test]
fn lists_fetch_needs_set() {
    let ts = server();
    let admin = ts.pc_admin();
    let r = admin.post("/pc/api/ledger/lists/fetch", &json!({}));
    assert_eq!((r.status, r.code()), (409, "ledger_not_set".to_string()));
    assert_eq!(ts.door.count("ledger_lists"), 0);
    let lists = json!({"plans": {"heads": ["요금제"], "cols": [["5G 시험"]]}, "devices": [], "agencies": [["SK", "AB"]]});
    ts.door.set_ledger_lists(lists.clone());
    set_ledger(&ts, &admin);
    let r = ok(&admin.post("/pc/api/ledger/lists/fetch", &json!({})));
    assert_eq!(r["lists"], lists);
    assert_eq!(r["lists_at"], json!(ts.state.clock.now_ms()));
    let v = ok(&admin.get("/pc/api/ledger/names"));
    assert_eq!(v["lists"], lists);
    assert_eq!(v["lists_at"], r["lists_at"]);
    let saved = ts.read(|c| lists::raw(c).unwrap()).unwrap();
    assert_eq!(saved.1, lists);
}

/// 출퇴근에 새로 넣은 판매자(실무자 점검 DOOR-3): 명단 사본에 없어서 개통실이 판매자로 고르지 못하다가, 관리자가
/// [명단 새로 받기](`POST roster/refresh`)를 누르면 바로 고를 수 있고 그 사람 이름으로 접수가 돼요.
#[test]
fn new_seller_after_roster_refresh() {
    const NEW: &str = "새판매";
    let ts = server();
    let admin = ts.pc_admin();
    let office = ts.pc_office(PARK);
    ts.door.add_person(NEW, Some("246813"), Some("창동"));
    let seller_names = |v: &Value| -> Vec<String> {
        v["as"]["sellers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["name"].as_str().unwrap().to_string())
            .collect()
    };
    let mut b = office_body(&ts, "4812431");
    b["as"]["seller"] = json!(NEW);
    assert!(!seller_names(&ok(&office.get("/pc/api/slips/lists"))).contains(&NEW.to_string()));
    let r = office.post("/pc/api/slips", &b);
    assert_eq!((r.status, r.code()), (400, "bad_request".to_string()));
    assert_eq!(r.json()["error"]["field"], "as.seller");

    ok(&admin.post("/pc/api/roster/refresh", &json!({})));
    let v = ok(&office.get("/pc/api/slips/lists"));
    assert!(seller_names(&v).contains(&NEW.to_string()), "{}", v["as"]["sellers"]);
    let s = ok(&office.post("/pc/api/slips", &b))["slip"].clone();
    assert_eq!((s["store"].as_str(), s["seller"].as_str()), (Some("창동"), Some(NEW)));
}

#[test]
fn notices_only_office_admin() {
    let ts = server();
    let admin = ts.pc_admin();
    let office = ts.pc_office(PARK);
    ts.door.ledger_fail("ledger_busy", 1000);
    post_slip(&ts, &admin, "4812450");
    let v = ok(&office.get("/pc/api/session"));
    assert!(!codes(&v).contains(&"ledger_stuck".to_string()), "10분 전");
    ts.advance(SEC * 600);
    for h in [&office, &admin] {
        let v = ok(&h.get("/pc/api/session"));
        assert_eq!(
            notice(&v, "ledger_stuck").as_deref(),
            Some("장부에 못 넣은 접수가 1건 있어요")
        );
    }
    let staff = ts.pc_staff(KIM);
    let v = ok(&staff.get("/pc/api/session"));
    assert!(v.get("notices").is_none());
    // 장부에 없는 칸 · 열쇠 파일 없음.
    let mut few = vec!["순번", "줄"];
    few.extend(
        COLS.iter()
            .filter(|c| **c != "판매 메모" && **c != "택배주소"),
    );
    ts.door.set_ledger(&few, &[]);
    let r = admin.put(
        "/pc/api/ledger",
        &json!({"link": link(), "tab": "굳폰", "admin_pin": PIN}),
    );
    assert_eq!(r.status, 200, "{}", r.json());
    std::fs::remove_file(ts.state.cfg.data_dir.join(lock::KEY_FILE)).unwrap();
    let v = ok(&office.get("/pc/api/session"));
    let missing = notice(&v, "ledger_missing").unwrap();
    assert!(
        missing.starts_with("장부에 없는 칸이 있어요: "),
        "{missing}"
    );
    assert!(
        missing.contains("판매 메모") && missing.contains("택배주소"),
        "{missing}"
    );
    assert_eq!(
        notice(&v, "slip_key").as_deref(),
        Some("접수 열쇠 파일이 없어요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [열쇠 다시 받기]를 눌러 주세요")
    );
    let order: Vec<String> = codes(&v)
        .into_iter()
        .filter(|c| ["ledger_stuck", "ledger_missing", "slip_key"].contains(&c.as_str()))
        .collect();
    assert_eq!(order, ["ledger_stuck", "ledger_missing", "slip_key"]);
}

/// 연결한 뒤 개통실이 장부에서 칸을 지우면, 그 뒤 접수에서 빠진 칸도 맨 위 알림 줄에 떠요(최근 7일).
#[test]
fn missing_after_connect_is_noticed() {
    let ts = server();
    let admin = ts.pc_admin();
    let got = set_ledger(&ts, &admin);
    assert_eq!(got["missing"], json!([]), "{got}");
    let v = ok(&admin.get("/pc/api/session"));
    assert!(notice(&v, "ledger_missing").is_none());
    let few: Vec<&str> = heads().into_iter().filter(|c| *c != "출고가").collect();
    ts.door.set_ledger(&few, &[]);
    let s = post_slip(&ts, &admin, "4812460");
    assert_eq!(s["ledger"]["state"], "sent");
    let v = ok(&admin.get("/pc/api/session"));
    assert_eq!(
        notice(&v, "ledger_missing").as_deref(),
        Some("장부에 없는 칸이 있어요: 출고가")
    );
    // 일주일이 지나면 그 접수 때문에는 더 안 떠요.
    ts.advance(SEC * 86_400 * 8);
    let v = ok(&ts.pc_admin().get("/pc/api/session"));
    assert!(notice(&v, "ledger_missing").is_none());
}

#[test]
fn sales_write_checks_origin() {
    let ts = server();
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    let r = staff
        .without_header("Origin")
        .post("/pc/api/slips", &body("4812460"));
    assert_eq!((r.status, r.code()), (403, "bad_origin".to_string()));
    ts.state.mode.set_moving(true);
    let r = staff.post("/pc/api/slips", &body("4812461"));
    assert_eq!((r.status, r.code()), (503, "moving".to_string()));
    ts.state.mode.set_moving(false);
    let count: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM slips", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(count, 0);
}
