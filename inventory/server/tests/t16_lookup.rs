//! 번호 찾기(`GET lookup`)·최근 입고(`GET batches/recent`)·시험 묶음 6시간 뒤 반려의 시험.
//! 시험 값은 모두 지어낸 것이에요.

use goodphone_server::config::Timing;
use goodphone_server::error::ApiError;
use goodphone_server::events::{self, Actor, NewEvent, Role};
use goodphone_server::intake::arrows::{self, Arrow};
use goodphone_server::jobs;
use goodphone_server::testkit::body::{batch, unit_auto, unit_manual};
use goodphone_server::testkit::{seed, Opts, Resp, TestServer, T0};
use rusqlite::types::FromSql;
use rusqlite::ToSql;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const BATCHES: &str = "/api/v1/batches";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const GTIN_A: &str = "8800000000015";
const WHO: &str = "사무실(왕) 박시험";
const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
const REASON: &str = "다른 매장 박스";

/// `i`번째 지어낸 묶음 번호(UUID v4 꼴).
fn batch_n(i: u32) -> String {
    format!("16161616-1616-4616-8616-{i:012}")
}

fn office() -> Actor {
    Actor {
        name: Some("박시험".to_string()),
        gen: None,
        role: Role::Office,
        display: Some(WHO.to_string()),
        device_id: None,
    }
}

fn one<T: FromSql>(ts: &TestServer, sql: &str, p: &[&dyn ToSql]) -> T {
    ts.read(|c| c.query_row(sql, p, |r| r.get(0)))
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

/// 한 줄의 칸 이름들(정렬).
fn keys(v: &Value) -> Vec<String> {
    let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
    k.sort();
    k
}

fn names(list: &[&str]) -> Vec<String> {
    let mut k: Vec<String> = list.iter().map(|s| s.to_string()).collect();
    k.sort();
    k
}

/// 진짜 등록: 서버 시계를 `registered_at`으로 두고(폰 시계와 같아요) 보내요. 묶음 번호를 돌려줘요.
fn register_at(
    ts: &TestServer,
    token: &str,
    id: &str,
    units: Vec<Value>,
    registered_at: i64,
) -> String {
    ts.clock.set(registered_at);
    let sid = seed::supplier_id(ts, "시험거래처");
    let mut b = batch(id, sid, units);
    b["registered_at"] = json!(registered_at);
    let r = ts.http().with_token(token).post(BATCHES, &b);
    assert_eq!(r.status, 200, "{}", r.code());
    id.to_string()
}

fn register(ts: &TestServer, token: &str, id: &str, units: Vec<Value>) -> String {
    register_at(ts, token, id, units, T0)
}

fn apply(
    ts: &TestServer,
    batch_id: &str,
    unit: Option<i64>,
    arrow: Arrow,
    reason: Option<&str>,
) -> Result<Vec<i64>, ApiError> {
    let now = ts.state.clock.now_ms();
    // 판 2부터 `apply`가 `Applied`를 돌려줘요(계획 2A Task 2). 1단계 시험은 바뀐 폰만 봐요.
    ts.write(|tx| arrows::apply(tx, batch_id, unit, arrow, &office(), reason, now))
        .map(|a| a.moved)
}

fn lookup(ts: &TestServer, token: &str, n: &str) -> Resp {
    ts.http()
        .with_token(token)
        .get(&format!("/api/v1/lookup?n={n}"))
}

fn lookup_ok(ts: &TestServer, token: &str, n: &str) -> Value {
    let r = lookup(ts, token, n);
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

fn recent(ts: &TestServer, token: &str) -> Resp {
    ts.http().with_token(token).get("/api/v1/batches/recent")
}

fn recent_ok(ts: &TestServer, token: &str) -> Value {
    let r = recent(ts, token);
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

fn batch_ids(v: &Value) -> Vec<String> {
    v["batches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["batch_id"].as_str().unwrap().to_string())
        .collect()
}

/// 폰의 (상태, 반려 경로, 반려 사유).
fn unit_marks(ts: &TestServer, number: &str) -> (String, Option<String>, Option<String>) {
    ts.read(|c| {
        c.query_row(
            "SELECT state, rejected_via, rejected_reason FROM units WHERE number = ?1",
            [number],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    })
}

/// `INSTALL_A`에서 그 사람으로 로그인한 뒤 공용 폰으로 바꿔요 → 사람 없는 열쇠.
fn nobody_key(ts: &TestServer, name: &str, pin: &str) -> String {
    let r = ts.login_on(INSTALL_A, name, pin, None);
    assert_eq!(r.status, 200, "{}", r.code());
    let token = r.json()["token"].as_str().unwrap().to_string();
    let device_id: i64 = one(
        ts,
        "SELECT device_id FROM devices WHERE install_id = ?1",
        &[&INSTALL_A],
    );
    let at = ts.state.clock.now_ms();
    let admin = Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    token
}

/// 공용 폰(`INSTALL_A`)에서 그 묶음의 묶음 열쇠를 받아요.
fn batch_key(ts: &TestServer, name: &str, pin: &str, batch_id: &str) -> String {
    let r = ts.login_on(INSTALL_A, name, pin, Some(batch_id));
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()["token"].as_str().unwrap().to_string()
}

/// 기본 세상 + `김시험`이 오늘 `창동`에 출근.
fn start() -> (TestServer, String) {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let t = ts.login("김시험", "0420");
    (ts, t)
}

#[test]
fn lookup_shape_and_app_events() {
    let (ts, t) = start();
    let a = seed::model(&ts, "SM-T001", "블랙", Some("256GB"), Some("시험폰"));
    seed::model_key(&ts, "gtin", GTIN_A, a);
    let mut unit = unit_auto("0000001");
    unit["gtin"] = json!(GTIN_A);
    register(&ts, &t, &batch_n(1), vec![unit]);
    ts.clock.set(T0 + 1_000);
    apply(&ts, &batch_n(1), None, Arrow::Confirm, None).unwrap();

    let v = lookup_ok(&ts, &t, "0000001");
    assert_eq!(v["query"], "0000001");
    let units = v["units"].as_array().unwrap();
    assert_eq!(units.len(), 1);
    let u = &units[0];
    assert_eq!(
        keys(u),
        names(&[
            "brand",
            "number",
            "state",
            "place_name",
            "defect",
            "carrier",
            "model",
            "in_date",
            "supplier_name",
            "events",
            // 2단계(약속 2-1): 이동중 받을 곳, 나감 종류·날. `confirmed`는 나감일 때만 와요.
            "to_place_name",
            "out_kind",
            "out_date"
        ])
    );
    assert_eq!(u["brand"], "samsung");
    assert_eq!(u["number"], "0000001");
    assert_eq!(u["state"], "stock");
    assert_eq!(u["place_name"], "창동");
    assert_eq!(u["defect"], false);
    assert_eq!(u["carrier"], "SKT");
    assert_eq!(u["in_date"], "2026-12-04");
    assert_eq!(u["supplier_name"], "시험거래처");
    assert_eq!(
        keys(&u["model"]),
        names(&["model_name", "pet_name", "colour", "capacity"])
    );
    assert_eq!(u["model"]["model_name"], "SM-T001");
    assert_eq!(
        u["events"],
        json!([
            {"at": T0 + 1_000, "kind": "batch_confirmed", "actor": WHO,
             "place_name": "창동", "reason": null},
            {"at": T0, "kind": "batch_registered", "actor": "다산 김시험 · 창동",
             "place_name": "창동", "reason": null},
        ])
    );
    for e in u["events"].as_array().unwrap() {
        assert_eq!(
            keys(e),
            names(&["at", "kind", "actor", "place_name", "reason"])
        );
    }
}

#[test]
fn lookup_shows_only_app_kinds() {
    let (ts, t) = start();
    register(&ts, &t, &batch_n(1), vec![unit_auto("0000001")]);
    apply(&ts, &batch_n(1), None, Arrow::Confirm, None).unwrap();
    let unit_id: i64 = one(&ts, "SELECT unit_id FROM units LIMIT 1", &[]);
    let actor = office();
    let secret = json!({"before": null, "after": 7777777, "auto": false});
    ts.write(|tx| {
        for kind in [
            events::COST_SET,
            events::PAYMENT_SET,
            events::UNIT_EDITED,
            events::OBS_SAME_NUMBER_OTHER_MODEL,
        ] {
            events::append(
                tx,
                &NewEvent {
                    at: T0 + 5_000,
                    kind,
                    batch_id: Some(&batch_n(1)),
                    unit_id: Some(unit_id),
                    actor: &actor,
                    place_id: None,
                    reason: None,
                    data: Some(&secret),
                    obs_key: None,
                },
            )?;
        }
        Ok::<(), rusqlite::Error>(())
    })
    .unwrap();

    let r = lookup(&ts, &t, "0000001");
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["units"][0]["events"].as_array().unwrap().len(), 2);
    let text = String::from_utf8(r.body.clone()).unwrap();
    for bad in ["7777777", "before", "after"] {
        assert!(!text.contains(bad), "{bad}");
    }
}

#[test]
fn lookup_normalizes_query() {
    let (ts, t) = start();
    register(&ts, &t, &batch_n(1), vec![unit_manual("TESTSN0001")]);
    for n in ["testsn-0001", "%20TESTSN%200001%20"] {
        let v = lookup_ok(&ts, &t, n);
        assert_eq!(v["query"], "TESTSN0001", "{n}");
        assert_eq!(v["units"].as_array().unwrap().len(), 1, "{n}");
    }
    let long = "A".repeat(41);
    for n in ["", "---", long.as_str()] {
        let r = lookup(&ts, &t, n);
        assert_err(&r, 400, "bad_request");
        assert_eq!(r.json()["error"]["field"], "n", "{n:?}");
    }
    let r = ts.http().with_token(&t).get("/api/v1/lookup");
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "n");
    // 40자는 돼요.
    let ok40 = "A".repeat(40);
    assert_eq!(lookup_ok(&ts, &t, &ok40)["units"], json!([]));
}

#[test]
fn lookup_lists_every_life_newest_first() {
    let (ts, t) = start();
    register(&ts, &t, &batch_n(1), vec![unit_auto("0000001")]);
    apply(&ts, &batch_n(1), None, Arrow::RejectBatch, Some(REASON)).unwrap();
    register_at(
        &ts,
        &t,
        &batch_n(2),
        vec![unit_auto("0000001")],
        T0 + MINUTE,
    );

    let v = lookup_ok(&ts, &t, "0000001");
    let units = v["units"].as_array().unwrap();
    assert_eq!(units.len(), 2);
    assert_eq!(units[0]["state"], "pending");
    assert_eq!(units[1]["state"], "rejected");
    let first = &units[1]["events"][0];
    assert_eq!(first["kind"], "batch_rejected");
    assert_eq!(first["reason"], REASON);
    assert_eq!(units[1]["events"].as_array().unwrap().len(), 2);
}

#[test]
fn lookup_marks_test_units_and_typed_supplier() {
    let ts = TestServer::start();
    ts.work_today("테스트", "창동");
    ts.work_today("김시험", "창동");
    let tester = ts.login("테스트", "2468");
    let kim = ts.login("김시험", "0420");
    register(&ts, &tester, &batch_n(1), vec![unit_auto("0000001")]);
    let sid = seed::supplier_id(&ts, "시험거래처");
    let mut b = batch(&batch_n(2), sid, vec![unit_auto("0000002")]);
    b["supplier_id"] = Value::Null;
    b["supplier_name"] = json!("새거래처");
    let r = ts.http().with_token(&kim).post(BATCHES, &b);
    assert_eq!(r.status, 200, "{}", r.code());

    let v = lookup_ok(&ts, &kim, "0000001");
    let u = &v["units"][0];
    assert_eq!(u["test"], true);
    // 2단계(약속 2-1)에서 칸 셋이 늘었어요(`to_place_name`·`out_kind`·`out_date`).
    assert_eq!(keys(u).len(), 14);
    let v = lookup_ok(&ts, &kim, "0000002");
    let u = &v["units"][0];
    assert!(u.get("test").is_none());
    assert_eq!(keys(u).len(), 13);
    assert_eq!(u["supplier_name"], "새거래처");
}

#[test]
fn lookup_any_key_any_time() {
    let ts = TestServer::start();
    ts.work_today("박시험", "사무실(왕)");
    ts.work_today("이시험", "창동");
    let park = ts.login("박시험", "735190");
    register_into(&ts, &park, &batch_n(1), "0000001", "다산", T0);
    // 김시험은 아직 출근하지 않았어요.
    let kim = ts.login("김시험", "0420");
    let nobody = nobody_key(&ts, "이시험", "1357");
    let bkey = batch_key(&ts, "이시험", "1357", &batch_n(2));

    let before = ts.door.count("today");
    for token in [&nobody, &bkey, &kim] {
        let v = lookup_ok(&ts, token, "0000001");
        assert_eq!(v["units"].as_array().unwrap().len(), 1);
    }
    assert_eq!(lookup_ok(&ts, &kim, "0000999")["units"], json!([]));
    assert_err(
        &ts.http().get("/api/v1/lookup?n=0000001"),
        401,
        "unauthorized",
    );
    assert_eq!(ts.door.count("today"), before);
}

/// 지어낸 한 대짜리 묶음에 `place_id`를 정해 넣어요(사무실이 다른 위치에 넣을 때).
fn register_into(
    ts: &TestServer,
    token: &str,
    id: &str,
    number: &str,
    place: &str,
    registered_at: i64,
) {
    ts.clock.set(registered_at);
    let sid = seed::supplier_id(ts, "시험거래처");
    let mut b = batch(id, sid, vec![unit_auto(number)]);
    b["registered_at"] = json!(registered_at);
    b["place_id"] = json!(seed::place_id(ts, place));
    let r = ts.http().with_token(token).post(BATCHES, &b);
    assert_eq!(r.status, 200, "{}", r.code());
}

#[test]
fn recent_for_staff_is_the_work_place() {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    ts.work_today("이시험", "창동");
    ts.work_today("박시험", "사무실(왕)");
    let kim = ts.login("김시험", "0420");
    let lee = ts.login("이시험", "1357");
    let park = ts.login("박시험", "735190");
    register_at(&ts, &kim, &batch_n(1), vec![unit_auto("0000001")], T0);
    register_at(
        &ts,
        &lee,
        &batch_n(2),
        vec![unit_auto("0000002")],
        T0 + MINUTE,
    );
    register_into(&ts, &park, &batch_n(3), "0000003", "다산", T0 + MINUTE);

    ts.clock.set(T0 + MINUTE);
    let v = recent_ok(&ts, &kim);
    assert_eq!(
        v["place"],
        json!({"place_id": seed::place_id(&ts, "창동"), "name": "창동"})
    );
    assert_eq!(batch_ids(&v), vec![batch_n(2), batch_n(1)]);
    for b in v["batches"].as_array().unwrap() {
        assert_eq!(
            keys(b),
            names(&[
                "batch_id",
                "registered_at",
                "registered_by",
                "supplier_name",
                "unit_count",
                "state",
                "reason"
            ])
        );
    }
    let first = &v["batches"][1];
    assert_eq!(first["registered_at"], T0);
    assert_eq!(first["registered_by"], "다산 김시험 · 창동");
    assert_eq!(first["supplier_name"], "시험거래처");
    assert_eq!(first["unit_count"], 1);
    assert_eq!(first["state"], "pending");
    assert_eq!(first["reason"], Value::Null);

    // 14일 경계: 이시험은 소속이 창동이라 출근 기록이 없는 날에도 창동이에요.
    ts.clock.set(T0 + 14 * DAY);
    let v = recent_ok(&ts, &lee);
    assert_eq!(v["place"]["name"], "창동");
    assert_eq!(batch_ids(&v), vec![batch_n(2), batch_n(1)]);
    ts.clock.set(T0 + 14 * DAY + 1);
    let v = recent_ok(&ts, &lee);
    assert_eq!(batch_ids(&v), vec![batch_n(2)]);
}

#[test]
fn recent_before_clock_in_uses_home_place() {
    let ts = TestServer::start();
    ts.work_today("박시험", "사무실(왕)");
    let park = ts.login("박시험", "735190");
    register_into(&ts, &park, &batch_n(1), "0000001", "다산", T0);
    let kim = ts.login("김시험", "0420");
    let v = recent_ok(&ts, &kim);
    assert_eq!(v["place"]["name"], "다산");
    assert_eq!(batch_ids(&v), vec![batch_n(1)]);
}

#[test]
fn recent_for_office_and_unmapped_is_mine() {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    ts.work_today("이시험", "창동");
    ts.work_today("박시험", "사무실(왕)");
    let kim = ts.login("김시험", "0420");
    let lee = ts.login("이시험", "1357");
    let park = ts.login("박시험", "735190");
    register(&ts, &kim, &batch_n(1), vec![unit_auto("0000001")]);
    register(&ts, &lee, &batch_n(2), vec![unit_auto("0000002")]);
    register_into(&ts, &park, &batch_n(3), "0000003", "다산", T0);
    register_into(&ts, &park, &batch_n(4), "0000004", "창동", T0);

    let v = recent_ok(&ts, &park);
    assert_eq!(v["place"], Value::Null);
    let mut got = batch_ids(&v);
    got.sort();
    assert_eq!(got, vec![batch_n(3), batch_n(4)]);

    // 김시험이 짝 없는 매장으로 근무를 옮겨요(기억한 10분이 지난 뒤).
    ts.clock.set(T0 + 11 * MINUTE);
    ts.work_today("김시험", "신규점");
    let v = recent_ok(&ts, &kim);
    assert_eq!(v["place"], Value::Null);
    assert_eq!(batch_ids(&v), vec![batch_n(1)]);
}

#[test]
fn recent_shows_state_reason_and_test() {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    ts.work_today("테스트", "다산");
    let kim = ts.login("김시험", "0420");
    let tester = ts.login("테스트", "2468");
    register_at(&ts, &kim, &batch_n(1), vec![unit_auto("0000001")], T0);
    register_at(
        &ts,
        &kim,
        &batch_n(2),
        vec![unit_auto("0000002")],
        T0 + MINUTE,
    );
    register_at(
        &ts,
        &tester,
        &batch_n(3),
        vec![unit_auto("0000003")],
        T0 + 2 * MINUTE,
    );
    apply(&ts, &batch_n(1), None, Arrow::RejectBatch, Some(REASON)).unwrap();
    apply(&ts, &batch_n(2), None, Arrow::Confirm, None).unwrap();

    let v = recent_ok(&ts, &kim);
    let by_id = |id: String| {
        v["batches"]
            .as_array()
            .unwrap()
            .iter()
            .find(|b| b["batch_id"] == id.as_str())
            .unwrap()
            .clone()
    };
    let rejected = by_id(batch_n(1));
    assert_eq!(rejected["state"], "rejected");
    assert_eq!(rejected["reason"], REASON);
    let confirmed = by_id(batch_n(2));
    assert_eq!(confirmed["state"], "confirmed");
    assert_eq!(confirmed["reason"], Value::Null);
    assert!(confirmed.get("test").is_none());

    // 테스트(소속 다산)의 목록에는 다산 위치의 시험 묶음이 `test: true`로 있어요.
    let v = recent_ok(&ts, &tester);
    assert_eq!(v["place"]["name"], "다산");
    let mine = v["batches"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["batch_id"] == batch_n(3).as_str())
        .unwrap();
    assert_eq!(mine["test"], true);
}

#[test]
fn recent_needs_person() {
    let ts = TestServer::start();
    ts.work_today("이시험", "창동");
    let lee = ts.login("이시험", "1357");
    register(&ts, &lee, &batch_n(1), vec![unit_auto("0000001")]);
    let nobody = nobody_key(&ts, "김시험", "0420");
    assert_err(&recent(&ts, &nobody), 403, "need_person");
    let bkey = batch_key(&ts, "이시험", "1357", &batch_n(2));
    let v = recent_ok(&ts, &bkey);
    assert_eq!(v["place"]["name"], "창동");
    assert_eq!(batch_ids(&v), vec![batch_n(1)]);
}

/// 테스트가 3대 등록 → 1대 빼기 → 확인(2대 `stock`) + 같은 때 김시험의 보통 묶음.
fn test_world() -> (TestServer, String) {
    let ts = TestServer::start();
    ts.work_today("테스트", "창동");
    ts.work_today("김시험", "창동");
    let tester = ts.login("테스트", "2468");
    let kim = ts.login("김시험", "0420");
    register(
        &ts,
        &tester,
        &batch_n(1),
        vec![
            unit_auto("0000001"),
            unit_auto("0000002"),
            unit_auto("0000003"),
        ],
    );
    register(&ts, &kim, &batch_n(2), vec![unit_auto("0000004")]);
    let removed: i64 = one(
        &ts,
        "SELECT unit_id FROM units WHERE number = '0000003'",
        &[],
    );
    apply(
        &ts,
        &batch_n(1),
        Some(removed),
        Arrow::RemoveUnit,
        Some("잘못 찍음"),
    )
    .unwrap();
    apply(&ts, &batch_n(1), None, Arrow::Confirm, None).unwrap();
    (ts, kim)
}

fn sweep(ts: &TestServer) -> usize {
    ts.run(jobs::sweep_test_batches(&ts.state))
        .unwrap_or_else(|e| panic!("{}", e.code))
}

#[test]
fn test_batch_is_rejected_6_hours_after_received() {
    let (ts, kim) = test_world();
    ts.clock.set(T0 + 6 * HOUR - 1);
    assert_eq!(sweep(&ts), 0);
    ts.clock.set(T0 + 6 * HOUR);
    assert_eq!(sweep(&ts), 2);

    for n in ["0000001", "0000002"] {
        assert_eq!(
            unit_marks(&ts, n),
            (
                "rejected".to_string(),
                Some("test".to_string()),
                Some("시험".to_string())
            ),
            "{n}"
        );
    }
    assert_eq!(unit_marks(&ts, "0000003").1.as_deref(), Some("remove"));
    assert_eq!(unit_marks(&ts, "0000004").0, "pending");
    let (state, by, at, reason): (String, Option<String>, Option<i64>, Option<String>) =
        ts.read(|c| {
            c.query_row(
                "SELECT state, rejected_by, rejected_at, rejected_reason FROM batches
                 WHERE batch_id = ?1",
                [batch_n(1)],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
        });
    assert_eq!(state, "rejected");
    assert_eq!(by.as_deref(), Some("서버"));
    assert_eq!(at, Some(T0 + 6 * HOUR));
    assert_eq!(reason.as_deref(), Some("시험"));
    let n: i64 = one(
        &ts,
        "SELECT COUNT(*) FROM events WHERE kind = 'batch_rejected' AND actor_role = 'system'",
        &[],
    );
    assert_eq!(n, 2);
    let v = lookup_ok(&ts, &kim, "0000001");
    assert_eq!(v["units"][0]["events"][0]["kind"], "batch_rejected");
    assert_eq!(v["units"][0]["events"][0]["actor"], "서버");
    assert_eq!(v["units"][0]["events"][0]["reason"], "시험");
    let normal: String = one(
        &ts,
        "SELECT state FROM batches WHERE batch_id = ?1",
        &[&batch_n(2)],
    );
    assert_eq!(normal, "pending");

    assert_eq!(sweep(&ts), 0);
    let r = apply(&ts, &batch_n(1), None, Arrow::UndoRejectBatch, None);
    assert_eq!(r.unwrap_err().code, "bad_state");
}

#[test]
fn test_sweep_waits_in_write_stop() {
    let (ts, _) = test_world();
    ts.clock.set(T0 + 6 * HOUR);
    ts.state.mode.set_moving(true);
    assert_eq!(sweep(&ts), 0);
    assert_eq!(unit_marks(&ts, "0000001").0, "stock");
    ts.state.mode.set_moving(false);
    assert_eq!(sweep(&ts), 2);
    assert_eq!(unit_marks(&ts, "0000001").0, "rejected");
}

#[test]
fn test_sweep_runs_on_its_own() {
    let ts = TestServer::start_with(Opts {
        timing: Timing {
            startup_gate: Duration::from_millis(300),
            hello_retry: Duration::from_millis(200),
            test_sweep_every: Duration::from_millis(100),
            ..Timing::default()
        },
        ..Opts::default()
    });
    ts.work_today("테스트", "창동");
    let tester = ts.login("테스트", "2468");
    register(&ts, &tester, &batch_n(1), vec![unit_auto("0000001")]);
    ts.clock.set(T0 + 6 * HOUR);
    // 되면 바로 끝나요. 30초는 느린 윈도우 CI까지 넉넉히 넣은 값이에요
    let until = Instant::now() + Duration::from_secs(30);
    loop {
        if unit_marks(&ts, "0000001").0 == "rejected" {
            break;
        }
        assert!(Instant::now() < until, "30초 안에 반려되지 않았어요");
        std::thread::sleep(Duration::from_millis(20));
    }
}
