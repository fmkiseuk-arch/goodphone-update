//! 값이 새지 않음 · 모든 주소의 머리글과 문지기 시험(약속 0-2·0-3·0-4·2-1, 설계 13장).
//! `samples()`는 `/api/v1`의 주소마다 진짜 요청으로 답을 모으는 등록부예요. 주소를 더하고 견본을 잊으면
//! `every_route_has_a_sample`이 실패해요. 시험 값은 모두 지어낸 것이에요.
//! 열쇠·대기표·비밀번호와 답 본문은 실패 글에 찍지 않아요.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use goodphone_server::api_v1::route_list;
use goodphone_server::auth::{devices, roster};
use goodphone_server::clock::{kst_date, TestClock};
use goodphone_server::config::Timing;
use goodphone_server::db::settings;
use goodphone_server::door::fake::FakeDoor;
use goodphone_server::events::{self, Actor, NewEvent, Role};
use goodphone_server::ids;
use goodphone_server::intake::arrows::{self, Arrow};
use goodphone_server::sales;
use goodphone_server::testkit::body::{batch, unit_auto, unit_manual};
use goodphone_server::testkit::{
    forbidden_keys_in, seed, zn, Http, Opts, Resp, TestServer, DOOR_KEY, FORBIDDEN_APP_KEYS, T0,
};
use rusqlite::params;
use rusqlite::types::ValueRef;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::Duration;

/// 김시험의 비밀번호와 틀린 비밀번호('비밀이 새지 않음' 시험만 쓰는 값).
const KIM_PIN: &str = "73519046";
const WRONG_PIN: &str = "86420975";
/// 앱에 가면 안 되는 값: 입고가·출고가·결제.
const COST: i64 = 7_777_777;
const RELEASE_PRICE: i64 = 3_333_333;
const PAYMENT: &str = "시험결제";
/// 붙여 넣은 모델 글(붙여넣기 입고). 사람이 붙인 글 그대로라 무엇이 섞였을지 몰라서 앱에는 안 가요.
const PASTED: &str = "시험붙인글 256 블랙";
const INSTALL_A: &str = "00000000-0000-4000-8000-0000000017a1";
const INSTALL_B: &str = "00000000-0000-4000-8000-0000000017b1";
const INSTALL_C: &str = "00000000-0000-4000-8000-0000000017c1";
const INSTALL_D: &str = "00000000-0000-4000-8000-0000000017d1";
const INSTALL_E: &str = "00000000-0000-4000-8000-0000000017e1";
const GTIN_A: &str = "8800000000015";
const GTIN_B: &str = "8800000000022";
/// 입고가·결제를 넣어 두는 폰의 번호.
const PRICED: &str = "0000011";
/// 견본에서 올리는 사진, 올리지 않고 기다리게 두는 사진(413 시험용), 아무도 기다리지 않는 사진.
const SENT_TAG: &str = "t17-sent";
const WANTED_TAG: &str = "t17-wanted";
const STRAY_TAG: &str = "t17-stray";
const PHOTO_LEN: usize = 2048;
/// JSON 한도 + 1바이트, 사진 한도 + 1바이트.
const JSON_OVER: usize = 1_048_577;
const PHOTO_OVER: usize = 8_388_609;
const VERSION: (&str, &str) = ("X-Gp-App-Version", "0.1.0");
const BATCHES: &str = "/api/v1/batches";
const OK: (u16, &str) = (200, "");
/// 약속 2-1의 앱 주소 표.
const CONTRACT_ROUTES: [(&str, &str); 28] = [
    ("GET", "/hello"),
    ("POST", "/login"),
    ("POST", "/login/wait"),
    ("POST", "/logout"),
    ("GET", "/me"),
    ("GET", "/lists"),
    ("POST", "/check"),
    ("POST", "/batches"),
    ("GET", "/batches/{batch_id}/photos"),
    ("PUT", "/photos/{sha256}"),
    ("GET", "/lookup"),
    ("GET", "/batches/recent"),
    // 2단계 약속 2-1.
    ("POST", "/actions"),
    ("POST", "/look"),
    ("GET", "/moves/incoming"),
    ("GET", "/stock"),
    ("POST", "/stocktakes"),
    // 화면 U4: 재고조사 나중에 찾음.
    ("POST", "/stocktakes/found"),
    // 판매 ① 약속 2-1.
    ("GET", "/sales/data"),
    ("GET", "/sales/admin"),
    ("GET", "/sales/detail"),
    ("GET", "/sales/img/{img}"),
    // 판매 ② 약속 2장.
    ("POST", "/slips"),
    ("GET", "/slips/mine"),
    ("GET", "/slips/serial"),
    ("GET", "/slips/lists"),
    ("GET", "/slips/{no}"),
    // 판매 ④ 계획 C: 앱 단가표 받기.
    ("GET", "/price"),
];

/// 주소 하나의 견본 답. `pattern`은 `route_list()`의 글 그대로예요.
struct Sample {
    method: &'static str,
    pattern: &'static str,
    what: &'static str,
    resp: Resp,
}

// ---- 도우미 ----

/// 뒤의 일 없이 켜요(켤 때의 `hello`·하루 명단이 견본 사이에 끼어들지 않아요. 문은 바로 열려요).
fn start() -> TestServer {
    TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    })
}

/// `i`번째 지어낸 묶음 번호(UUID v4 꼴).
fn batch_n(i: u32) -> String {
    format!("17171717-1717-4717-8717-{i:012}")
}

/// `k`번째 지어낸 설치 번호(UUID v4 꼴).
fn install(k: u32) -> String {
    format!("00000000-0000-4000-8000-{:012x}", 0x1700 + k)
}

/// 지어낸 사진 한 장과 그 이름(SHA-256).
fn photo(tag: &str) -> (Vec<u8>, String) {
    let bytes = seed::jpeg(tag, PHOTO_LEN);
    let sha = ids::sha256_hex(&bytes);
    (bytes, sha)
}

fn unit(brand: &str, number: &str) -> Value {
    json!({ "brand": brand, "number": number, "read": "manual" })
}

fn with(mut u: Value, k: &str, v: Value) -> Value {
    u[k] = v;
    u
}

fn text(v: &Value, field: &str) -> String {
    v[field]
        .as_str()
        .unwrap_or_else(|| panic!("답에 {field} 칸이 없어요"))
        .to_string()
}

fn admin() -> Actor {
    Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    }
}

fn office_actor() -> Actor {
    Actor {
        name: Some("박시험".to_string()),
        gen: None,
        role: Role::Office,
        display: Some("사무실(왕) 박시험".to_string()),
        device_id: None,
    }
}

fn device_id_of(ts: &TestServer, install_id: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE kind = 'app' AND install_id = ?1",
            [install_id],
            |r| r.get(0),
        )
    })
    .unwrap_or_else(|e| panic!("기기 줄이 없어요: {e}"))
}

fn approve(ts: &TestServer, device_id: i64) {
    let at = ts.state.clock.now_ms();
    ts.write(|tx| devices::approve(tx, device_id, &admin(), at))
        .unwrap_or_else(|e| panic!("기기를 승인하지 못했어요: {}", e.code));
}

fn share(ts: &TestServer, device_id: i64) {
    let at = ts.state.clock.now_ms();
    ts.write(|tx| devices::share(tx, device_id, &admin(), at))
        .unwrap_or_else(|e| panic!("공용 폰으로 바꾸지 못했어요: {}", e.code));
}

fn confirm(ts: &TestServer, batch_id: &str) {
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        arrows::apply(
            tx,
            batch_id,
            None,
            Arrow::Confirm,
            &office_actor(),
            None,
            now,
        )
    })
    .unwrap_or_else(|e| panic!("묶음을 확인하지 못했어요: {}", e.code));
}

/// 설정의 결제 목록, 거래처의 기본 결제·입고가 규칙, 모델명의 출고가를 넣어요. 같은 모델명의 두 색(열쇠는
/// `GTIN_A`·`GTIN_B`)의 모델 번호를 돌려줘요.
fn plant_settings(ts: &TestServer) -> (i64, i64) {
    ts.write(|tx| settings::set_json(tx, "payment_methods", &json!(["여신", PAYMENT])))
        .unwrap_or_else(|e| panic!("결제 목록을 넣지 못했어요: {e}"));
    ts.state
        .settings
        .reload_sync(&ts.state.db)
        .unwrap_or_else(|e| panic!("설정을 다시 읽지 못했어요: {}", e.code));
    ts.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET default_payment = ?1, cost_rule = 'cost_wait'
             WHERE name = '시험거래처'",
            [PAYMENT],
        )
    })
    .unwrap_or_else(|e| panic!("거래처 값을 넣지 못했어요: {e}"));
    let a = seed::model(ts, "SM-T017", "블랙", Some("256GB"), Some("시험폰"));
    let b = seed::model(ts, "SM-T017", "그레이", Some("256GB"), Some("시험폰"));
    seed::model_key(ts, "gtin", GTIN_A, a);
    seed::model_key(ts, "gtin", GTIN_B, b);
    ts.write(|tx| {
        tx.execute(
            "UPDATE model_names SET release_price = ?1 WHERE model_name = 'SM-T017'",
            [RELEASE_PRICE],
        )
    })
    .unwrap_or_else(|e| panic!("출고가를 넣지 못했어요: {e}"));
    (a, b)
}

/// 확인된 그 폰에 입고가(저절로 들어간 값)·결제를, 그 묶음에 사람이 넣은 결제를 넣고, 그 폰의 `cost_set`·
/// `payment_set` 기록(`data`에 `before`·`after`·`auto`)을 남겨요.
fn plant_unit_values(ts: &TestServer, batch_id: &str) {
    let at = ts.state.clock.now_ms();
    ts.write(|tx| {
        let unit_id: i64 = tx.query_row(
            "SELECT unit_id FROM units WHERE batch_id = ?1 AND number = ?2",
            params![batch_id, PRICED],
            |r| r.get(0),
        )?;
        tx.execute(
            "UPDATE units SET cost = ?1, cost_auto = 1, payment = ?2, via = 'paste', name_text = ?4,
                 name_key = '시험붙인글256블랙' WHERE unit_id = ?3",
            params![COST, PAYMENT, unit_id, PASTED],
        )?;
        tx.execute(
            "INSERT INTO model_texts(key, text, model_id, by_name, by_gen, by_role, by_display, at)
             SELECT name_key, name_text, model_id, '박시험', '', 'office', '박시험', ?2
             FROM units WHERE unit_id = ?1",
            params![unit_id, at],
        )?;
        tx.execute(
            "UPDATE batches SET payment = ?1, payment_own = 1 WHERE batch_id = ?2",
            params![PAYMENT, batch_id],
        )?;
        let actor = office_actor();
        let changes = [
            (
                events::COST_SET,
                json!({ "before": null, "after": COST, "auto": true }),
            ),
            (
                events::PAYMENT_SET,
                json!({ "before": null, "after": PAYMENT, "auto": false }),
            ),
        ];
        for (kind, data) in &changes {
            events::append(
                tx,
                &NewEvent {
                    at,
                    kind,
                    batch_id: Some(batch_id),
                    unit_id: Some(unit_id),
                    actor: &actor,
                    place_id: None,
                    reason: None,
                    data: Some(data),
                    obs_key: None,
                },
            )?;
        }
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap_or_else(|e| panic!("폰의 값을 넣지 못했어요: {e}"));
}

/// 넣어 둔 값이 정말 DB에 있는지(없으면 '새지 않음'을 본 것이 아니에요).
fn assert_planted(ts: &TestServer) {
    assert!(
        ts.state
            .settings
            .payment_methods()
            .iter()
            .any(|p| p == PAYMENT),
        "결제 목록 설정에 넣어 둔 값이 없어요"
    );
    let count = |sql: &str| -> i64 {
        ts.read(|c| c.query_row(sql, [], |r| r.get(0)))
            .unwrap_or_else(|e| panic!("{sql}: {e}"))
    };
    let checks = [
        "SELECT COUNT(*) FROM suppliers WHERE default_payment = '시험결제' AND cost_rule = 'cost_wait'",
        "SELECT COUNT(*) FROM model_names WHERE release_price = 3333333",
        "SELECT COUNT(*) FROM units WHERE cost = 7777777 AND cost_auto = 1 AND payment = '시험결제'",
        "SELECT COUNT(*) FROM batches WHERE payment = '시험결제' AND payment_own = 1",
        "SELECT COUNT(*) FROM units u JOIN model_texts t ON t.key = u.name_key AND t.model_id = u.model_id
         WHERE u.name_text = '시험붙인글 256 블랙'",
        "SELECT COUNT(*) FROM events WHERE kind = 'cost_set' AND unit_id IS NOT NULL",
        "SELECT COUNT(*) FROM events WHERE kind = 'payment_set' AND unit_id IS NOT NULL",
    ];
    for sql in checks {
        assert_eq!(count(sql), 1, "{sql}");
    }
}

/// 답이 `want`(상태, 코드. 200이면 빈 글)인지 보고 견본에 넣은 뒤, 본문 JSON을 돌려줘요(JSON이 아니면 `null`).
fn keep(
    out: &mut Vec<Sample>,
    method: &'static str,
    pattern: &'static str,
    what: &'static str,
    want: (u16, &str),
    resp: Resp,
) -> Value {
    assert_eq!((resp.status, resp.code().as_str()), want, "{what}");
    let v = serde_json::from_slice(&resp.body).unwrap_or(Value::Null);
    out.push(Sample {
        method,
        pattern,
        what,
        resp,
    });
    v
}

/// 등록부: `/api/v1`의 모든 주소에 진짜 요청을 보내 답을 모아요(`route_list()`에 주소가 늘면 여기에도 견본을
/// 더해요). 기본 세상의 서버에서 불러요. 김시험은 `KIM_PIN`으로 로그인해요. 그 전에 앱에 가면 안 되는 값(결제
/// 목록·거래처의 기본 결제와 입고가 규칙·출고가, 뒤에 그 폰의 입고가·결제와 그 기록)을 DB에 일부러 넣어 둬요.
fn samples(ts: &TestServer) -> Vec<Sample> {
    let mut out = Vec::new();
    ts.door.set_pin("김시험", KIM_PIN);
    ts.work_today("김시험", "창동");
    let (model_a, _) = plant_settings(ts);
    seed::batch(
        ts,
        "다산",
        "stock",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    seed::batch(
        ts,
        "다산",
        "stock",
        &[("samsung", "0000003", Some(model_a))],
        "2026-12-01",
    );
    seed::batch(
        ts,
        "다산",
        "rejected",
        &[("samsung", "0000004", None)],
        "2026-12-01",
    );
    let http = ts.http();

    keep(
        &mut out,
        "GET",
        "/hello",
        "hello",
        OK,
        http.get("/api/v1/hello"),
    );

    // 로그인: 처음 폰은 바로 열쇠, 둘째 폰은 대기표, 틀린 비밀번호는 401. 대기표는 승인 전에 pending, 뒤에 열쇠.
    let v = keep(
        &mut out,
        "POST",
        "/login",
        "login ok(직원의 첫 폰)",
        OK,
        ts.login_on(INSTALL_A, "김시험", KIM_PIN, None),
    );
    assert_eq!(v["status"], "ok");
    let v = keep(
        &mut out,
        "POST",
        "/login",
        "login pending(직원의 둘째 폰)",
        OK,
        ts.login_on(INSTALL_B, "김시험", KIM_PIN, None),
    );
    assert_eq!(v["status"], "pending");
    let ticket = text(&v, "wait_ticket");
    keep(
        &mut out,
        "POST",
        "/login",
        "login 401(틀린 비밀번호)",
        (401, "bad_credentials"),
        ts.login_on(INSTALL_C, "김시험", WRONG_PIN, None),
    );
    let wait = || http.post("/api/v1/login/wait", &json!({ "wait_ticket": ticket }));
    let v = keep(
        &mut out,
        "POST",
        "/login/wait",
        "login/wait pending",
        OK,
        wait(),
    );
    assert_eq!(v["status"], "pending");
    approve(ts, device_id_of(ts, INSTALL_B));
    let v = keep(&mut out, "POST", "/login/wait", "login/wait ok", OK, wait());
    assert_eq!(v["status"], "ok");
    let staff = http.with_token(&text(&v, "token"));
    let v = keep(
        &mut out,
        "POST",
        "/login",
        "login ok(개통실)",
        OK,
        ts.login_on(INSTALL_E, "박시험", "735190", None),
    );
    let office = http.with_token(&text(&v, "token"));
    let v = keep(
        &mut out,
        "POST",
        "/login",
        "login ok(공용 폰이 될 폰)",
        OK,
        ts.login_on(INSTALL_D, "이시험", "1357", None),
    );
    // 공용 폰으로 바꾸면 그 열쇠는 사람 없는 열쇠가 돼요.
    let nobody = http.with_token(&text(&v, "token"));
    share(ts, device_id_of(ts, INSTALL_D));
    let v = keep(
        &mut out,
        "POST",
        "/login",
        "login ok(공용 폰의 묶음 열쇠)",
        OK,
        ts.login_on(INSTALL_D, "이시험", "1357", Some(&batch_n(9))),
    );
    let batch_key = http.with_token(&text(&v, "token"));

    let v = keep(
        &mut out,
        "GET",
        "/me",
        "me(근무 중인 직원)",
        OK,
        staff.get("/api/v1/me"),
    );
    assert_eq!(v["work"]["working"], true);
    let v = keep(
        &mut out,
        "GET",
        "/me",
        "me(개통실)",
        OK,
        office.get("/api/v1/me"),
    );
    assert_eq!(v["person"]["role"], "office");
    let v = keep(
        &mut out,
        "GET",
        "/me",
        "me(공용 폰의 사람 없는 열쇠)",
        OK,
        nobody.get("/api/v1/me"),
    );
    assert_eq!(v["person"], Value::Null);
    let v = keep(
        &mut out,
        "GET",
        "/me",
        "me(묶음 열쇠)",
        OK,
        batch_key.get("/api/v1/me"),
    );
    assert_eq!(v["session"]["scope"], "batch");
    keep(
        &mut out,
        "GET",
        "/lists",
        "lists",
        OK,
        staff.get("/api/v1/lists"),
    );

    // 판정 다섯 가지가 다 든 미리 검사 한 번. 새 폰과 다른 모델 폰은 출고가를 넣은 모델명이에요.
    let units = vec![
        with(unit("samsung", "0000001"), "gtin", json!(GTIN_A)),
        unit("samsung", "0000002"),
        with(unit("samsung", "0000003"), "gtin", json!(GTIN_B)),
        unit("samsung", "0000004"),
        unit("samsung", "12"),
    ];
    let v = keep(
        &mut out,
        "POST",
        "/check",
        "check(판정 다섯 가지)",
        OK,
        staff.post(
            "/api/v1/check",
            &json!({ "batch_id": batch_n(1), "units": units }),
        ),
    );
    let verdicts: Vec<&str> = v["units"]
        .as_array()
        .map(|u| u.iter().filter_map(|x| x["verdict"].as_str()).collect())
        .unwrap_or_default();
    assert_eq!(
        verdicts,
        [
            "new",
            "blocked",
            "blocked_other_model",
            "rejected_before",
            "invalid"
        ]
    );

    // 등록: 새 묶음(사진 둘), 같은 묶음 번호 다시, 이미 재고에 있는 번호, 번호 규칙, 통신사 없음.
    let sid = seed::supplier_id(ts, "시험거래처");
    let (sent, sent_sha) = photo(SENT_TAG);
    let (_, wanted_sha) = photo(WANTED_TAG);
    let mut priced = with(unit_auto(PRICED), "gtin", json!(GTIN_A));
    priced["photos"] = json!([
        { "sha256": sent_sha, "kind": "label" },
        { "sha256": wanted_sha, "kind": "label" },
    ]);
    let new_batch = batch(&batch_n(1), sid, vec![priced, unit_manual("TESTSN0017")]);
    keep(
        &mut out,
        "POST",
        "/batches",
        "batches 200(새 묶음)",
        OK,
        staff.post(BATCHES, &new_batch),
    );
    keep(
        &mut out,
        "POST",
        "/batches",
        "batches 200(같은 batch_id 다시)",
        OK,
        staff.post(BATCHES, &new_batch),
    );
    keep(
        &mut out,
        "POST",
        "/batches",
        "batches 409(이미 재고에 있는 번호)",
        (409, "batch_blocked"),
        staff.post(
            BATCHES,
            &batch(&batch_n(2), sid, vec![unit_auto("0000002")]),
        ),
    );
    keep(
        &mut out,
        "POST",
        "/batches",
        "batches 400(번호 규칙)",
        (400, "bad_number"),
        staff.post(
            BATCHES,
            &batch(&batch_n(3), sid, vec![unit_manual("TESTSN000012")]),
        ),
    );
    keep(
        &mut out,
        "POST",
        "/batches",
        "batches 400(통신사 없음)",
        (400, "bad_carrier"),
        staff.post(
            BATCHES,
            &batch(
                &batch_n(4),
                sid,
                vec![with(unit_auto("0000005"), "carrier", Value::Null)],
            ),
        ),
    );
    confirm(ts, &batch_n(1));
    plant_unit_values(ts, &batch_n(1));

    keep(
        &mut out,
        "GET",
        "/batches/{batch_id}/photos",
        "사진 목록",
        OK,
        staff.get(&format!("/api/v1/batches/{}/photos", batch_n(1))),
    );
    keep(
        &mut out,
        "PUT",
        "/photos/{sha256}",
        "사진 200(기다리는 사진)",
        OK,
        staff.put_bytes(&format!("/api/v1/photos/{sent_sha}"), &sent),
    );
    let (stray, stray_sha) = photo(STRAY_TAG);
    keep(
        &mut out,
        "PUT",
        "/photos/{sha256}",
        "사진 409(아무도 기다리지 않는 사진)",
        (409, "photo_not_wanted"),
        staff.put_bytes(&format!("/api/v1/photos/{stray_sha}"), &stray),
    );

    let v = keep(
        &mut out,
        "GET",
        "/lookup",
        "lookup(값을 넣어 둔 폰)",
        OK,
        staff.get(&format!("/api/v1/lookup?n={PRICED}")),
    );
    assert_eq!(v["units"].as_array().map(Vec::len), Some(1));
    keep(
        &mut out,
        "GET",
        "/batches/recent",
        "recent(직원)",
        OK,
        staff.get("/api/v1/batches/recent"),
    );
    keep(
        &mut out,
        "GET",
        "/batches/recent",
        "recent(개통실)",
        OK,
        office.get("/api/v1/batches/recent"),
    );
    // 2단계 찍으면 할 일: 값을 넣어 둔 폰·모델 있는 폰·반려·모르는 번호(줄에 금지 칸이 없어야 해요).
    let look_units = json!({"units": [
        {"brand": "samsung", "number": PRICED},
        {"brand": "samsung", "number": "0000003"},
        {"brand": "samsung", "number": "0000004"},
        {"brand": "samsung", "number": "9999999"}
    ]});
    keep(
        &mut out,
        "POST",
        "/look",
        "look(직원)",
        OK,
        staff.post("/api/v1/look", &look_units),
    );
    keep(
        &mut out,
        "POST",
        "/look",
        "look(개통실)",
        OK,
        office.post("/api/v1/look", &look_units),
    );
    // 2단계 받을 이동: 다산(값을 넣어 둔 폰 있음)에서 창동으로 보낸 박스를 받는 쪽에서 봐요.
    let send = ts.action_body(
        "send",
        &["0000003"],
        json!({ "to_place_id": seed::place_id(ts, "창동") }),
    );
    let sent = office.post("/api/v1/actions", &send);
    assert_eq!(sent.status, 200, "보내기 {}", sent.code());
    keep(
        &mut out,
        "GET",
        "/moves/incoming",
        "moves/incoming(직원)",
        OK,
        staff.get("/api/v1/moves/incoming"),
    );
    keep(
        &mut out,
        "GET",
        "/moves/incoming",
        "moves/incoming(개통실)",
        OK,
        office.get("/api/v1/moves/incoming"),
    );
    // 2단계 모델 찾기: 값을 넣어 둔 폰의 모델(줄에 입고가·결제가 없어야 해요).
    keep(
        &mut out,
        "GET",
        "/stock",
        "stock(직원)",
        OK,
        staff.get("/api/v1/stock?q=T017%20%EB%B8%94%EB%9E%99"),
    );
    keep(
        &mut out,
        "GET",
        "/stock",
        "stock(개통실)",
        OK,
        office.get("/api/v1/stock?q=SM-T017"),
    );
    // 2단계 재고조사: 창동에서 값을 넣어 둔 폰과 다른 매장 폰·모르는 번호를 찍어요(줄에 금지 칸이 없어야 해요).
    let take = json!({
        "stocktake_id": ids::new_uuid_v4(),
        "place_id": seed::place_id(ts, "창동"),
        "supplier_id": null,
        "started_at": ts.state.clock.now_ms(),
        "units": [
            {"brand": "samsung", "number": PRICED},
            {"brand": "samsung", "number": "0000002"},
            {"brand": "samsung", "number": "9999999"}
        ]
    });
    keep(
        &mut out,
        "POST",
        "/stocktakes",
        "stocktakes(직원)",
        OK,
        staff.post("/api/v1/stocktakes", &take),
    );
    // 화면 U4: 그 조사의 나중에 찾음(답에 번호·수만 있어야 해요).
    let found = json!({
        "stocktake_id": take["stocktake_id"],
        "numbers": [
            {"brand": "samsung", "number": PRICED},
            {"brand": "samsung", "number": "9999999"}
        ]
    });
    keep(
        &mut out,
        "POST",
        "/stocktakes/found",
        "stocktakes/found(직원)",
        OK,
        staff.post("/api/v1/stocktakes/found", &found),
    );
    // 2단계 일: 값을 넣어 둔 창동 재고를 팔아요(답과 영수증에 금지 칸이 없어야 해요). 다산 재고는 막혀요.
    let mut sell = ts.action_body("sell", &[PRICED], json!({}));
    keep(
        &mut out,
        "POST",
        "/actions",
        "actions 판매(값을 넣어 둔 폰)",
        OK,
        staff.post("/api/v1/actions", &sell),
    );
    sell["units"] = json!([{"brand": "samsung", "number": "0000002"}]);
    sell["action_id"] = json!(ids::new_uuid_v4());
    keep(
        &mut out,
        "POST",
        "/actions",
        "actions 409(다른 위치 재고)",
        (409, "action_blocked"),
        staff.post("/api/v1/actions", &sell),
    );
    // 판매 ①(약속 2-1): 한 번 받은 뒤의 자료·관리 값·요금제 상세(사람 없는 공용 폰 열쇠로), 그리고 등록 안 된
    // 그림 번호의 JSON 404(그림 바이트 답은 t72 `img_headers`가 봐요).
    sales_ready(ts);
    keep(
        &mut out,
        "GET",
        "/sales/data",
        "sales/data(공용 폰)",
        OK,
        nobody.get("/api/v1/sales/data"),
    );
    keep(
        &mut out,
        "GET",
        "/sales/admin",
        "sales/admin(공용 폰)",
        OK,
        nobody.get("/api/v1/sales/admin"),
    );
    keep(
        &mut out,
        "GET",
        "/sales/detail",
        "sales/detail 요금제(직원)",
        OK,
        staff.get("/api/v1/sales/detail?kind=plan&id=101"),
    );
    keep(
        &mut out,
        "GET",
        "/sales/img/{img}",
        "sales/img 404(등록 안 된 번호)",
        (404, "not_found"),
        staff.get(&format!("/api/v1/sales/img/{}", "a".repeat(64))),
    );
    // 판매 ②(약속 2장): 가짜 장부를 연결하고 접수 한 건 → 내 접수 · 일련번호 · 목록 · 상세.
    let slip_no = slips_ready(ts, &staff);
    keep(
        &mut out,
        "GET",
        "/slips/mine",
        "slips/mine(직원)",
        OK,
        staff.get("/api/v1/slips/mine"),
    );
    keep(
        &mut out,
        "GET",
        "/slips/serial",
        "slips/serial(직원)",
        OK,
        staff.get("/api/v1/slips/serial?n=4812345"),
    );
    keep(
        &mut out,
        "GET",
        "/slips/lists",
        "slips/lists(직원)",
        OK,
        staff.get("/api/v1/slips/lists"),
    );
    // 판매 ④ 계획 C: 단가표 받기(판 없음 → 지어낸 판). 흉내 판가표 값이 답에 없는지는 t99가 따로 봐요.
    keep(
        &mut out,
        "GET",
        "/price",
        "price 판 없음(직원)",
        (404, "price_no_table"),
        staff.get("/api/v1/price"),
    );
    let up = ts.pc_admin().post(
        "/pc/api/price-tables",
        &json!({"file": BASE64.encode(goodphone_server::price::fixture::price_book(None)), "name": "가상 단가표.xlsm"}),
    );
    assert_eq!(up.status, 200, "단가표 올리기");
    keep(
        &mut out,
        "GET",
        "/price",
        "price(직원)",
        OK,
        staff.get("/api/v1/price"),
    );
    keep(
        &mut out,
        "GET",
        "/slips/{no}",
        "slips/{no}(직원)",
        OK,
        staff.get(&format!("/api/v1/slips/{slip_no}")),
    );
    keep(
        &mut out,
        "POST",
        "/slips",
        "slips 같은 req 다시(직원)",
        OK,
        staff.post("/api/v1/slips", &slip_body()),
    );
    keep(
        &mut out,
        "POST",
        "/logout",
        "logout(묶음 열쇠)",
        OK,
        batch_key.post("/api/v1/logout", &json!({})),
    );
    out
}

/// 판매 ② 견본의 접수 몸(검사 정답 파일의 바른 몸, `req`는 늘 같아요).
fn slip_body() -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = all["base"].clone();
    b["deal"]["serial"] = json!("4812345");
    b
}

/// 가짜 장부(머리글: 순번·줄 + 약속 1-3의 칸)와 대리점 `SK|AB`를 넣고 직원으로 접수 한 건을 넣어 접수번호를
/// 돌려줘요.
fn slips_ready(ts: &TestServer, staff: &Http) -> String {
    let mut heads = vec!["순번", "줄"];
    heads.extend(goodphone_server::slip::row::COLS);
    ts.door.set_ledger(&heads, &[]);
    ts.write(|tx| {
        goodphone_server::slip::names::put_kind(tx, "agency", &[("SK|AB".into(), "AB".into())], 0)
    })
    .unwrap();
    let r = staff.post("/api/v1/slips", &slip_body());
    assert_eq!(r.status, 200, "{}", r.code());
    let v: Value = serde_json::from_slice(&r.body).unwrap();
    v["slip"]["no"].as_str().unwrap().to_string()
}

/// 지어낸 제로노트 세상에서 받기 한 번을 끝내고 요금제 101의 상세 답을 넣어 둬요.
fn sales_ready(ts: &TestServer) {
    const ZN: &str = "https://zn.example.com";
    zn::world(&ts.sales_web, ZN, 3);
    ts.write(|tx| sales::store::source_put(tx, ZN, 0)).unwrap();
    let (_, fresh) = ts
        .run(async { sales::fetch::start(&ts.state, "auto", sales::fetch::Why::Daily) })
        .unwrap();
    assert!(fresh);
    let until = std::time::Instant::now() + Duration::from_secs(30);
    while ts.state.sales.running.lock().unwrap().is_some() {
        assert!(std::time::Instant::now() < until, "받기가 끝나지 않아요");
        std::thread::sleep(Duration::from_millis(5));
    }
    let plan = json!({"data": {
        "plan_name": "시험요금제", "voice": "기본제공", "sms": "기본제공", "data": "무제한",
        "video": "", "plan_contents": "안내"
    }});
    ts.sales_web.answer(
        &sales::detail::req_plan_info(ZN, 101).url,
        &plan.to_string(),
    );
}

/// 주소 꼴의 자리 값을 채운 `/api/v1` 경로(`{batch_id}` → 새 UUID v4, `{sha256}`·`{img}` → `a` 64자).
fn filled(pattern: &str) -> String {
    let path = pattern
        .replace("{batch_id}", &ids::new_uuid_v4())
        .replace("{sha256}", &"a".repeat(64))
        .replace("{img}", &"a".repeat(64));
    format!("/api/v1{path}")
}

/// 머리글은 `headers`만 달고(앱 버전 머리글도 주지 않으면 없어요) 본문 `body`를 붙여 보내요. `GET`에도 본문을
/// 붙여요. 4xx·5xx도 답으로 읽고, 프록시를 쓰지 않아요.
fn send(ts: &TestServer, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into();
    let url = format!("{}{path}", ts.base);
    let mut req = match method {
        "GET" => agent.get(url.as_str()).force_send_body(),
        "POST" => agent.post(url.as_str()),
        "PUT" => agent.put(url.as_str()),
        other => panic!("{other}: 보낼 줄 모르는 메서드예요"),
    };
    req = req.header("Content-Type", "application/json");
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let mut res = req
        .send(body)
        .unwrap_or_else(|e| panic!("{method} {path}: 답을 받지 못했어요({e})"));
    let status = res.status().as_u16();
    let headers = res
        .headers()
        .iter()
        .map(|(k, v)| {
            let v = String::from_utf8_lossy(v.as_bytes()).into_owned();
            (k.as_str().to_string(), v)
        })
        .collect();
    let body = res
        .body_mut()
        .read_to_vec()
        .unwrap_or_else(|e| panic!("{method} {path}: 답 본문을 읽지 못했어요({e})"));
    Resp {
        status,
        headers,
        body,
    }
}

fn is_hello(method: &str, pattern: &str) -> bool {
    (method, pattern) == ("GET", "/hello")
}

/// 표의 모든 칸을 글로(NULL은 빼요).
fn cells(ts: &TestServer, table: &str) -> Vec<String> {
    ts.read(|c| {
        let mut stmt = c
            .prepare(&format!("SELECT * FROM {table}"))
            .unwrap_or_else(|e| panic!("{table}: {e}"));
        let n = stmt.column_count();
        let mut rows = stmt.query([]).unwrap_or_else(|e| panic!("{table}: {e}"));
        let mut out = Vec::new();
        while let Some(row) = rows.next().unwrap_or_else(|e| panic!("{table}: {e}")) {
            for i in 0..n {
                match row.get_ref(i).unwrap_or_else(|e| panic!("{table}: {e}")) {
                    ValueRef::Null => {}
                    ValueRef::Integer(x) => out.push(x.to_string()),
                    ValueRef::Real(x) => out.push(x.to_string()),
                    ValueRef::Text(t) | ValueRef::Blob(t) => {
                        out.push(String::from_utf8_lossy(t).into_owned())
                    }
                }
            }
        }
        out
    })
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

/// 모든 깊이의 글 값 가운데 열쇠(`gp1_`)·대기표(`gw1_`)를 모아요.
fn tokens_in(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) if s.starts_with("gp1_") || s.starts_with("gw1_") => out.push(s.clone()),
        Value::Array(items) => items.iter().for_each(|x| tokens_in(x, out)),
        Value::Object(m) => m.values().for_each(|x| tokens_in(x, out)),
        _ => {}
    }
}

/// 그 이름(빈칸 뺀 글)의 오늘(서버 시계의 한국 날짜) 틀림 수.
fn fails_today(ts: &TestServer, who: &str) -> i64 {
    let today = kst_date(ts.state.clock.now_ms());
    ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM login_failures WHERE who = ?1 AND kst_date = ?2",
            params![who, today],
            |r| r.get(0),
        )
    })
    .unwrap_or_else(|e| panic!("틀림을 세지 못했어요: {e}"))
}

/// 머리글 다섯과, 200이 아니면 실패 모양(약속 0-2·0-3).
fn assert_api_answer(what: &str, r: &Resp, epoch: &str) {
    assert_eq!(
        r.header("cache-control").as_deref(),
        Some("no-store"),
        "{what}"
    );
    assert_eq!(
        r.header("x-robots-tag").as_deref(),
        Some("noindex, nofollow"),
        "{what}"
    );
    assert_eq!(r.header("x-gp-epoch").as_deref(), Some(epoch), "{what}");
    assert!(
        r.header("x-gp-now")
            .and_then(|now| now.parse::<i64>().ok())
            .is_some(),
        "{what}: X-Gp-Now가 정수가 아니에요"
    );
    assert_eq!(
        r.header("content-type").as_deref(),
        Some("application/json; charset=utf-8"),
        "{what}"
    );
    if r.status != 200 {
        let v: Value = serde_json::from_slice(&r.body)
            .unwrap_or_else(|_| panic!("{what}: 본문이 JSON이 아니에요"));
        let top: Vec<&String> = v
            .as_object()
            .map(|m| m.keys().collect())
            .unwrap_or_default();
        assert_eq!(top, ["error"], "{what}");
        assert!(
            v["error"]["code"].is_string(),
            "{what}: code가 글이 아니에요"
        );
        assert!(
            v["error"]["message"]
                .as_str()
                .is_some_and(|m| !m.is_empty()),
            "{what}: message가 비었어요"
        );
    }
}

// ---- 주소 표와 등록부 ----

#[test]
fn route_list_is_the_contract_table() {
    let mut got = route_list();
    got.sort();
    let mut want = CONTRACT_ROUTES.to_vec();
    want.sort();
    assert_eq!(got, want);
}

#[test]
fn every_route_has_a_sample() {
    let ts = start();
    let all = samples(&ts);
    let sampled: BTreeSet<(&str, &str)> = all.iter().map(|s| (s.method, s.pattern)).collect();
    let routes: BTreeSet<(&str, &str)> = route_list().into_iter().collect();
    let missing: Vec<String> = routes
        .difference(&sampled)
        .map(|(m, p)| format!("{m} {p}"))
        .collect();
    let unknown: Vec<String> = sampled
        .difference(&routes)
        .map(|(m, p)| format!("{m} {p}"))
        .collect();
    assert!(
        missing.is_empty() && unknown.is_empty(),
        "견본이 없는 주소: {missing:?} · 주소 표에 없는 견본: {unknown:?}"
    );
}

// ---- 값이 새지 않음 ----

#[test]
fn forbidden_keys_in_finds_any_depth() {
    assert_eq!(
        FORBIDDEN_APP_KEYS,
        [
            "cost",
            "cost_auto",
            "cost_cleared",
            "cost_rule",
            "cost_wait",
            "cost_wait_count",
            "cost_wait_fill",
            "payment",
            "payment_own",
            "payment_methods",
            "default_payment",
            "release_price",
            "marks",
            "data",
            "auto",
            "before",
            "after",
        ]
    );
    assert_eq!(
        forbidden_keys_in(&json!({"a": [{"b": {"cost": 1}}], "data": null})),
        ["a[0].b.cost", "data"]
    );
    assert_eq!(
        forbidden_keys_in(&json!({"costs": 1, "payment_x": 2})),
        Vec::<String>::new()
    );
    for key in FORBIDDEN_APP_KEYS {
        assert_eq!(
            forbidden_keys_in(&json!({ "units": [{ key: 0 }] })),
            [format!("units[0].{key}")]
        );
    }
}

#[test]
fn no_cost_or_payment_reaches_the_app() {
    let ts = start();
    let all = samples(&ts);
    assert_planted(&ts);
    for s in &all {
        let v: Value = serde_json::from_slice(&s.resp.body)
            .unwrap_or_else(|_| panic!("{}: 본문이 JSON이 아니에요", s.what));
        assert!(v.is_object(), "{}: 본문이 JSON 객체가 아니에요", s.what);
        let hits = forbidden_keys_in(&v);
        assert!(hits.is_empty(), "{}: 앱에 가면 안 되는 칸 {hits:?}", s.what);
        for needle in ["7777777", "3333333", PAYMENT, "시험붙인글"] {
            assert!(
                !contains(&s.resp.body, needle.as_bytes()),
                "{}: 본문에 앱에 가면 안 되는 값 {needle}",
                s.what
            );
        }
    }
}

// ---- 머리글과 문지기 ----

#[test]
fn every_api_answer_has_the_headers() {
    let ts = start();
    let mut answers: Vec<(String, Resp)> = samples(&ts)
        .into_iter()
        .map(|s| (format!("{} {} {}", s.method, s.pattern, s.what), s.resp))
        .collect();
    let http = ts.http();
    let epoch = text(&http.get("/api/v1/hello").json(), "epoch");
    for (method, pattern) in route_list() {
        let wrong = if method == "GET" { "POST" } else { "GET" };
        let r = http.request(wrong, &filled(pattern));
        assert_eq!(
            (r.status, r.code().as_str()),
            (405, "method_not_allowed"),
            "{wrong} {pattern}"
        );
        answers.push((format!("{wrong} {pattern}(틀린 메서드)"), r));
    }
    let r = http.get("/api/v1/nope");
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    answers.push(("GET /api/v1/nope".to_string(), r));

    let authed = http.with_token(&ts.login("테스트", "2468"));
    let r = authed.post_raw("/api/v1/check", &vec![b'x'; JSON_OVER]);
    assert_eq!((r.status, r.code().as_str()), (413, "too_large"), "check");
    answers.push(("POST /api/v1/check(1MB + 1)".to_string(), r));
    let (_, wanted_sha) = photo(WANTED_TAG);
    let r = authed.put_bytes(
        &format!("/api/v1/photos/{wanted_sha}"),
        &seed::jpeg(WANTED_TAG, PHOTO_OVER),
    );
    assert_eq!((r.status, r.code().as_str()), (413, "too_large"), "photo");
    answers.push(("PUT /api/v1/photos(8MB + 1)".to_string(), r));

    for (what, r) in &answers {
        assert_api_answer(what, r, &epoch);
    }
}

#[test]
fn every_route_checks_the_version_first() {
    let ts = start();
    for (method, pattern) in route_list() {
        let r = send(&ts, method, &filled(pattern), &[], b"x");
        if is_hello(method, pattern) {
            assert_eq!(r.status, 200, "{method} {pattern}");
            continue;
        }
        assert_eq!(
            (r.status, r.code().as_str()),
            (403, "app_too_old"),
            "{method} {pattern}"
        );
        assert_eq!(
            r.json()["error"]["min_app_version"],
            "0.1.0",
            "{method} {pattern}"
        );
    }
}

#[test]
fn write_routes_stop_before_the_key() {
    let ts = start();
    ts.state.mode.set_moving(true);
    for (method, pattern) in route_list() {
        let r = send(&ts, method, &filled(pattern), &[VERSION], b"x");
        let want = if is_hello(method, pattern) {
            OK
        } else if method == "GET"
            || (method, pattern) == ("POST", "/check")
            // 2단계 약속 2-2: `look`은 읽기라 쓰기 멈춤 중에도 돼요.
            || (method, pattern) == ("POST", "/look")
        {
            (401, "unauthorized")
        } else {
            (503, "moving")
        };
        assert_eq!((r.status, r.code().as_str()), want, "{method} {pattern}");
    }
}

#[test]
fn not_active_and_busy_answer_only_hello() {
    // ① 열쇠를 받아 둔 서버가 '재고 서버 아님'이 되면 맞는 열쇠·버전이어도 `hello`만 답해요.
    let ts = start();
    let bearer = format!("Bearer {}", ts.login("이시험", "1357"));
    assert!(ts.state.mode.enter_not_active(ts.state.clock.now_ms()));
    for (method, pattern) in route_list() {
        let headers = [VERSION, ("Authorization", bearer.as_str())];
        let r = send(&ts, method, &filled(pattern), &headers, b"x");
        let want = if is_hello(method, pattern) {
            OK
        } else {
            (503, "not_active")
        };
        assert_eq!((r.status, r.code().as_str()), want, "{method} {pattern}");
    }
    drop(ts);

    // ② 켠 뒤 첫 `hello`의 답(2초 뒤)을 기다리는 동안에도 `hello`만 답해요.
    let clock = TestClock::at(T0);
    let door = FakeDoor::new(clock.clone(), DOOR_KEY);
    door.set_delay(Some("hello"), None, Duration::from_secs(2));
    let ts = TestServer::start_with(Opts {
        timing: Timing {
            startup_gate: Duration::from_secs(5),
            ..Opts::default().timing
        },
        wait_gate: false,
        clock: Some(clock),
        door: Some(door),
        ..Opts::default()
    });
    for (method, pattern) in route_list() {
        let r = send(&ts, method, &filled(pattern), &[VERSION], b"x");
        let want = if is_hello(method, pattern) {
            OK
        } else {
            (503, "busy")
        };
        assert_eq!((r.status, r.code().as_str()), want, "{method} {pattern}");
    }
    assert!(
        !ts.state.mode.gate_open(),
        "문이 열리기 전에 다 묻지 못했어요"
    );
}

// ---- 비밀이 남지 않음 ----

#[test]
fn no_secret_anywhere_after_all_samples() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Default::default()
    });
    ts.door.set_pin("김시험", KIM_PIN);
    // 알림의 이름을 찾을 명단을 남겨요.
    assert!(
        ts.run(roster::sweep(&ts.state)).is_ok(),
        "명단을 받지 못했어요"
    );
    let all = samples(&ts);
    let mut tokens = Vec::new();
    for s in &all {
        if let Ok(v) = serde_json::from_slice::<Value>(&s.resp.body) {
            tokens_in(&v, &mut tokens);
        }
    }
    assert!(
        tokens.iter().any(|t| t.starts_with("gp1_")),
        "받은 열쇠가 없어요"
    );
    assert!(
        tokens.iter().any(|t| t.starts_with("gw1_")),
        "받은 대기표가 없어요"
    );

    // 김시험의 오늘 틀림이 정확히 11개가 될 때까지, 잠금에 걸리지 않게 설치 번호와 주소를 바꿔 가며 틀려요.
    let mut k: u32 = 0;
    while fails_today(&ts, "김시험") < 11 {
        k += 1;
        assert!(k <= 11, "김시험의 틀림이 11개가 되지 않아요");
        let r = ts
            .http()
            .with_header("CF-Connecting-IP", &format!("203.0.113.{k}"))
            .post(
                "/api/v1/login",
                &json!({ "name": "김시험", "pin": WRONG_PIN, "install_id": install(k),
                         "device_model": null, "batch_id": null }),
            );
        assert_eq!(
            (r.status, r.code().as_str()),
            (401, "bad_credentials"),
            "{k}번째 틀림"
        );
    }
    assert_eq!(fails_today(&ts, "김시험"), 11);
    ts.settle_alerts();
    let name_alert = (
        "login_fail_name".to_string(),
        Some("김시험".to_string()),
        Some(11),
    );
    assert_eq!(
        ts.door
            .alerts()
            .iter()
            .filter(|a| **a == name_alert)
            .count(),
        1,
        "이름 알림이 한 번 가야 해요"
    );
    assert!(
        ts.run(roster::sweep(&ts.state)).is_ok(),
        "명단을 받지 못했어요"
    );

    let mut places: Vec<(&str, String)> = vec![("로그", ts.log.lines().join("\n"))];
    for table in ["events", "local_kv", "login_failures", "today_seen"] {
        places.push((table, cells(&ts, table).join("\n")));
    }
    places.push(("입구 기록", format!("{:?}", ts.door.seen())));
    let mut secrets: Vec<(&str, String)> = vec![
        ("비밀번호", KIM_PIN.to_string()),
        ("틀린 비밀번호", WRONG_PIN.to_string()),
        ("공유 키", DOOR_KEY.to_string()),
        ("영수증 열쇠", ids::hex(&ts.state.settings.receipt_key())),
    ];
    secrets.extend(tokens.into_iter().map(|t| ("열쇠·대기표", t)));
    for (place, hay) in &places {
        assert!(!hay.is_empty(), "{place}이(가) 비었어요");
        for (kind, secret) in &secrets {
            assert!(
                !hay.contains(secret.as_str()),
                "{place}에 {kind}이(가) 남았어요"
            );
        }
    }
}
