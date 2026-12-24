//! PC 묶음 목록·묶음 보기·고르기 목록 시험(약속 2-7, 2-9): 화면의 고르기 목록, 확인 대기는 오래된 것부터이고
//! 시험 묶음은 수에서 빠짐, 목록 줄·묶음 보기·폰·기록의 모양, 최근 확인·반려 14일, 내 묶음 막힘, 사진 상태,
//! 틀린 주소 자리. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::clock::{kst_date, kst_day_start_ms, kst_prev_date};
use goodphone_server::events::{Actor, Role};
use goodphone_server::intake::arrows::{self, Arrow};
use goodphone_server::pc::view::ROW_SELECT;
use goodphone_server::photos;
use goodphone_server::testkit::{body, seed, TestServer};
use rusqlite::params;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const DAY_MS: i64 = 86_400_000;

fn keys_of(v: &Value) -> Vec<String> {
    let mut keys: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    keys
}

fn sorted(list: &[&str]) -> Vec<String> {
    let mut v: Vec<String> = list.iter().map(|s| s.to_string()).collect();
    v.sort();
    v
}

const ROW_KEYS: [&str; 20] = [
    "batch_id",
    "state",
    "place",
    "registered_by",
    "registered_at",
    "in_date",
    "supplier",
    "supplier_name",
    "receive_method",
    "tracking_no",
    "declared_count",
    "unit_count",
    "count_reason",
    "flags",
    "marks",
    "confirmed",
    "rejected",
    // 화면 U3: 폰클 넣음 표시와 내 묶음.
    "pk_done_at",
    "pk_done_by",
    "mine",
];

const VIEW_EXTRA: [&str; 14] = [
    "payment",
    "payment_own",
    "note",
    "place_reason",
    "received_at",
    "clock_offset_ms",
    "app_version",
    "confirm_blockers",
    "units",
    "events",
    "last_costs",
    // 붙여넣기 입고: 이름 붙일 폰들(한 가지 글끼리), 글 · 바코드와 다른 모델이 붙은 폰들.
    "text_differs",
    "key_differs",
    "to_name",
];

const UNIT_KEYS: [&str; 25] = [
    "unit_id",
    "brand",
    "number",
    "state",
    "place_id",
    "read",
    "original_number",
    "model",
    "model_source",
    "app_model",
    "keys",
    "carrier",
    "defect",
    "cost",
    "cost_auto",
    "payment",
    "payment_own",
    "note",
    "removed_reason",
    "photos",
    // 2단계(계획 2A Task 3): 나감 종류·확인 여부·이동중 받을 곳.
    "out_kind",
    "confirmed",
    "to_place_name",
    // 붙여넣기 입고: 들어온 길 · 붙여 넣은 모델 글.
    "via",
    "name_text",
];

/// 모델 표의 갤럭시 A17 그레이와 그 바코드.
fn seed_a17(ts: &TestServer) -> i64 {
    let model_id = seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::model_key(ts, "gtin", "8800000000015", model_id);
    model_id
}

/// 바코드가 있는 갤럭시 한 대.
fn g(number: &str) -> Value {
    let mut unit = body::unit_auto(number);
    unit["gtin"] = json!("8800000000015");
    unit
}

fn office_actor() -> Actor {
    Actor {
        name: Some("박시험".to_string()),
        gen: Some("g".to_string()),
        role: Role::Office,
        display: Some("사무실(왕) 박시험".to_string()),
        device_id: None,
    }
}

fn row_of(list: &Value, batch_id: &str) -> Option<Value> {
    list["batches"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["batch_id"] == batch_id)
        .cloned()
}

#[test]
fn lists_for_the_screen() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    let v = office.get("/pc/api/lists").json();
    let names: Vec<&str> = v["places"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["본점", "창동", "다산"]);
    assert_eq!(v["places"][1]["place_id"], seed::place_id(&ts, "창동"));
    assert_eq!(keys_of(&v["places"][0]), sorted(&["place_id", "name"]));
    assert_eq!(v["carriers"], json!(["SKT", "KT", "LG U+", "자급제"]));
    assert_eq!(v["payment_methods"], json!(["여신"]));
    assert_eq!(
        v["receive_methods"],
        json!(["parcel", "quick", "direct", "other"])
    );
    assert_eq!(
        keys_of(&v),
        sorted(&["places", "carriers", "payment_methods", "receive_methods"])
    );
    ts.write(|tx| tx.execute("UPDATE places SET active = 0 WHERE name = '다산'", []))
        .unwrap();
    let v = office.get("/pc/api/lists").json();
    assert_eq!(v["places"].as_array().unwrap().len(), 2);
}

#[test]
fn pending_list_oldest_first_and_count_skips_test() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let a = ts.app_batch("김시험", "0420", vec![g("0000001")]);
    ts.clock.add(1000);
    let b = ts.app_batch("이시험", "1357", vec![g("0000002")]);
    ts.clock.add(1000);
    let c = ts.app_batch("박시험", "735190", vec![g("0000003")]);
    ts.clock.add(1000);
    let t = seed::test_batch(
        &ts,
        "다산",
        "pending",
        &[("samsung", "0000004", None)],
        "2026-12-04",
    );
    let v = ts.pc_office("박시험").get("/pc/api/batches").json();
    assert_eq!(v["pending_count"], 3);
    let ids: Vec<&str> = v["batches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["batch_id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [a.as_str(), b.as_str(), c.as_str(), t.as_str()]);
    assert_eq!(row_of(&v, &t).unwrap()["flags"], json!(["test"]));
    let explicit = ts
        .pc_office("박시험")
        .get("/pc/api/batches?state=pending")
        .json();
    assert_eq!(explicit, v);
}

#[test]
fn row_shape() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), body::unit_manual("TESTSN0001")],
    );
    let v = ts.pc_office("박시험").get("/pc/api/batches").json();
    let row = row_of(&v, &id).unwrap();
    assert_eq!(keys_of(&row), sorted(&ROW_KEYS));
    assert_eq!(row["state"], "pending");
    assert_eq!(row["registered_by"], "다산 김시험 · 창동");
    assert_eq!(row["place"]["name"], "창동");
    assert_eq!(row["place"]["place_id"], seed::place_id(&ts, "창동"));
    assert_eq!(row["supplier"]["name"], "시험거래처");
    assert_eq!(
        row["supplier"]["supplier_id"],
        seed::supplier_id(&ts, "시험거래처")
    );
    assert_eq!(row["supplier_name"], Value::Null);
    assert_eq!(row["declared_count"], 2);
    assert_eq!(row["unit_count"], 2);
    assert_eq!(row["flags"], json!([]));
    assert_eq!(
        row["marks"],
        // 판 2에서 `sold_unconfirmed`(확인 전 판매 수)를 더했어요(계획 2A Task 2).
        // 2단계 원가 대기 = 원가 없음 + 반려 아님이라 확인 대기 폰 둘도 세요. `out_before`는 Task 3.
        // `name_kinds`(붙여넣기 입고)는 이름 붙일 글의 가짓수, `cost_left`는 [확인]이 채우지 못할 입고가예요.
        // `carrier_odd`(평소와 다른 통신사) · `carrier_guess`(짐작으로 넣은 통신사)는 t104가 봐요.
        json!({"new_model": 1, "name_kinds": 1, "text_differs": 0, "key_differs": 0, "manual": 1, "carrier_unknown": 0,
               "carrier_odd": 0, "carrier_guess": 0,
               "photos_have": 0, "photos_want": 0, "cost_wait": 2, "cost_left": 2,
               "sold_unconfirmed": 0, "out_before": 0})
    );
    assert_eq!(row["confirmed"], Value::Null);
    assert_eq!(row["rejected"], Value::Null);
    assert_eq!(row["receive_method"], "parcel");
    assert!(row["registered_at"].is_i64());
    assert_eq!(row["in_date"], "2026-12-04");
}

#[test]
fn recent_tabs_are_14_days() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let a = ts.app_batch("김시험", "0420", vec![g("0000001")]);
    let b = ts.app_batch("이시험", "1357", vec![g("0000002")]);
    ts.clock.add(5000);
    let t1 = ts.state.clock.now_ms();
    ts.write(|tx| arrows::apply(tx, &a, None, Arrow::Confirm, &office_actor(), None, t1))
        .unwrap();
    ts.write(|tx| {
        arrows::apply(
            tx,
            &b,
            None,
            Arrow::RejectBatch,
            &office_actor(),
            Some("다른 매장 박스"),
            t1,
        )
    })
    .unwrap();
    let office = ts.pc_office("박시험");
    let v = office.get("/pc/api/batches?state=confirmed").json();
    assert_eq!(v["batches"].as_array().unwrap().len(), 1);
    assert_eq!(
        row_of(&v, &a).unwrap()["confirmed"],
        json!({"by": "사무실(왕) 박시험", "at": t1, "reason": null})
    );
    assert_eq!(v["pending_count"], 0);
    let v = office.get("/pc/api/batches?state=rejected").json();
    assert_eq!(v["batches"].as_array().unwrap().len(), 1);
    assert_eq!(
        row_of(&v, &b).unwrap()["rejected"],
        json!({"by": "사무실(왕) 박시험", "at": t1, "reason": "다른 매장 박스"})
    );
    ts.clock.add(14 * DAY_MS - 5000);
    let office = ts.pc_office("박시험");
    assert_eq!(
        office.get("/pc/api/batches?state=confirmed").json()["batches"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    ts.clock.add(5001);
    let office = ts.pc_office("박시험");
    for state in ["confirmed", "rejected"] {
        let v = office.get(&format!("/pc/api/batches?state={state}")).json();
        assert!(v["batches"].as_array().unwrap().is_empty(), "{state}");
    }
}

/// 팔린 폰이 2만 대 쌓인 세상: 60일 전에 확인한 묶음 194개에 100대씩, 지난 14일 안에 확인한 묶음 200개에 3대씩.
/// 줄마다 바뀜 번호를 찍는 트리거가 돌지 않게 `chg`를 1로 넣어요.
fn seed_sold_20000(ts: &TestServer) {
    let place = seed::place_id(ts, "다산");
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        tx.execute(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 394)
             INSERT INTO batches(batch_id, state, place_id, receive_method, declared_count,
                 unit_count, reg_name, reg_gen, reg_role, reg_display, reg_label, registered_at,
                 phone_registered_at, clock_offset_ms, received_at, in_date, content_hash,
                 first_result, confirmed_by, confirmed_at, chg)
             SELECT printf('00000000-0000-4000-8000-%012d', i), 'confirmed', ?1, 'parcel', 3, 3,
                 '김시험', 'g', 'staff', '다산 김시험', '다산 김시험', at, at, 0, at, '2026-12-01',
                 'x', '{}', '사무실(왕) 박시험', at, 1
             FROM (SELECT i, CASE WHEN i <= 194 THEN ?2 - 60 * ?3 ELSE ?2 - i * 60000 END AS at
                   FROM n)",
            params![place, now, DAY_MS],
        )?;
        tx.execute(
            "WITH RECURSIVE n(j) AS (SELECT 0 UNION ALL SELECT j + 1 FROM n WHERE j < 19999)
             INSERT INTO units(batch_id, brand, number, state, place_id, carrier, read_how,
                 confirmed_at, out_kind, out_at, state_at, chg)
             SELECT printf('00000000-0000-4000-8000-%012d',
                           CASE WHEN j < 19400 THEN 1 + j / 100 ELSE 195 + (j - 19400) / 3 END),
                 'samsung', printf('T%06d', j), 'out', ?1, 'SKT', 'auto', ?2, 'sale', ?2, ?2, 1
             FROM n",
            params![place, now - 60 * DAY_MS],
        )
    })
    .unwrap();
}

/// 최종 점검 LONGRUN-1: 묶음 목록의 하위 물음 하나가 팔린 폰 모두를 줄마다 훑어서, 몇 달 뒤면 [최근 확인]이 몇 초씩
/// 걸리고 그동안 다른 매장도 기다렸어요. 묶음의 폰은 상태가 아니라 묶음 번호로 찾아야 해요.
#[test]
fn list_queries_find_units_by_batch() {
    let ts = TestServer::start();
    for cond in [
        "b.batch_id = ?1",
        "b.state = 'pending' ORDER BY b.registered_at, b.received_at, b.batch_id",
        "b.state = 'confirmed' AND b.confirmed_at > ? ORDER BY b.confirmed_at DESC, b.batch_id",
        "b.state = 'confirmed' AND b.confirmed_at >= ? AND b.confirmed_at < ? AND b.supplier_id = ?
             AND b.pk_done_at IS NULL AND b.test = 0 ORDER BY b.confirmed_at DESC, b.batch_id",
        "b.state = 'rejected' AND b.rejected_at > ? AND b.import_id IS NULL
             ORDER BY b.rejected_at DESC, b.batch_id",
    ] {
        let plan = ts.plan(&format!("{ROW_SELECT} WHERE b.deleted = 0 AND {cond}"));
        let units: Vec<&String> = plan.iter().filter(|l| l.contains(" u ")).collect();
        assert_eq!(units.len(), 9, "{cond}: {plan:?}");
        for line in units {
            assert!(line.starts_with("SEARCH u "), "{cond}: {plan:?}");
            assert!(line.contains("units_batch_number"), "{cond}: {plan:?}");
        }
        assert!(
            !plan.iter().any(|l| l.contains("units_state_place")),
            "{cond}: {plan:?}"
        );
    }
}

/// 같은 지적의 걸리는 시간: 팔린 폰 2만 대에서 최근 확인 묶음 200개도, 확인 대기 묶음 50개도 1초 안에 답해요(고치기
/// 전에는 줄마다 2만 줄을 읽어 몇 초였어요). 기계가 바쁠 수 있어서 세 번 가운데 가장 빠른 것을 봐요.
#[test]
fn lists_stay_fast_with_20000_sold_phones() {
    let ts = TestServer::start();
    seed_sold_20000(&ts);
    for i in 0..50 {
        seed::batch(
            &ts,
            "다산",
            "pending",
            &[("samsung", &format!("P{i:06}"), None)],
            "2026-12-04",
        );
    }
    let office = ts.pc_office("박시험");
    for (state, rows) in [("confirmed", 200), ("pending", 50)] {
        let mut best = Duration::MAX;
        for _ in 0..3 {
            let started = Instant::now();
            let v = office.get(&format!("/pc/api/batches?state={state}")).json();
            best = best.min(started.elapsed());
            assert_eq!(v["batches"].as_array().unwrap().len(), rows, "{state}");
        }
        assert!(best < Duration::from_secs(1), "{state}: {best:?}");
    }
}

#[test]
fn batch_view_shape() {
    let ts = TestServer::start();
    let model_id = seed_a17(&ts);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), body::unit_manual("TESTSN0001")],
    );
    let office = ts.pc_office("박시험");
    let r = office.get(&format!("/pc/api/batches/{id}"));
    assert_eq!(r.status, 200);
    let v = r.json();
    let mut want: Vec<&str> = ROW_KEYS.to_vec();
    want.extend(VIEW_EXTRA);
    assert_eq!(keys_of(&v), sorted(&want));
    assert_eq!(v["payment"], "여신");
    assert_eq!(v["payment_own"], false);
    assert_eq!(v["note"], Value::Null);
    assert_eq!(v["place_reason"], Value::Null);
    assert_eq!(v["app_version"], "0.1.0");
    assert_eq!(v["clock_offset_ms"], 0);
    assert!(v["received_at"].is_i64());
    assert_eq!(v["confirm_blockers"], json!(["model_missing"]));

    let units = v["units"].as_array().unwrap();
    assert_eq!(units.len(), 2);
    let first = &units[0];
    assert_eq!(keys_of(first), sorted(&UNIT_KEYS));
    let name_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT model_name_id FROM models WHERE model_id = ?1",
            [model_id],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(
        first["model"],
        json!({"model_id": model_id, "model_name_id": name_id, "model_name": "SM-A175N_128G",
               "pet_name": "갤럭시 A17", "colour": "그레이", "capacity": "128GB", "kind": "휴대폰",
               "release_price": null})
    );
    assert_eq!(first["brand"], "samsung");
    assert_eq!(first["number"], "0000001");
    assert_eq!(first["state"], "pending");
    assert_eq!(first["read"], "auto");
    assert_eq!(first["model_source"], "table");
    assert_eq!(first["app_model"], Value::Null);
    assert_eq!(first["keys"]["gtin"], "8800000000015");
    assert_eq!(first["carrier"], "SKT");
    assert_eq!(first["defect"], false);
    assert_eq!(first["cost"], Value::Null);
    assert_eq!(first["cost_auto"], false);
    assert_eq!(first["payment"], "여신");
    assert_eq!(first["payment_own"], false);
    assert_eq!(first["removed_reason"], Value::Null);
    assert_eq!(first["photos"], json!([]));
    assert_eq!(first["via"], Value::Null);
    assert_eq!(first["name_text"], Value::Null);
    assert_eq!(units[1]["model_source"], "new");
    assert_eq!(units[1]["model"], Value::Null);
    assert_eq!(units[1]["read"], "manual");

    let events = v["events"].as_array().unwrap();
    let registered: Vec<&Value> = events
        .iter()
        .filter(|e| e["kind"] == "batch_registered")
        .collect();
    assert_eq!(registered.len(), 2);
    let e = registered[0];
    assert_eq!(
        keys_of(e),
        sorted(&["event_id", "at", "kind", "actor", "batch_id", "unit_id", "reason", "data"])
    );
    assert_eq!(
        keys_of(&e["actor"]),
        sorted(&["name", "display", "role", "gen", "device_id"])
    );
    assert_eq!(e["actor"]["name"], "김시험");
    assert_eq!(e["actor"]["role"], "staff");
    assert_eq!(e["batch_id"], id.as_str());
}

#[test]
fn own_batch_blocker() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let id = ts.app_batch("박시험", "735190", vec![g("0000002")]);
    let v = ts
        .pc_office("박시험")
        .get(&format!("/pc/api/batches/{id}"))
        .json();
    assert_eq!(v["confirm_blockers"][0], "own_batch");
    assert_eq!(v["place"]["name"], "본점");
    let v = ts.pc_admin().get(&format!("/pc/api/batches/{id}")).json();
    let blockers = v["confirm_blockers"].as_array().unwrap();
    assert!(!blockers.iter().any(|b| b == "own_batch"));
}

/// 화면 U3: 내 묶음(개통실 본인이 앱으로 등록한 묶음)과 '폰클 넣음' 표시(확인한 묶음만, 같은 값이면 기록 없음).
#[test]
fn pk_done_mark_and_mine() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let own = ts.app_batch("박시험", "735190", vec![g("0000002")]);
    let kim = ts.app_batch("김시험", "0420", vec![g("0000001")]);
    let office = ts.pc_office("박시험");
    let v = office.get("/pc/api/batches?state=pending").json();
    assert_eq!(row_of(&v, &own).unwrap()["mine"], true);
    assert_eq!(row_of(&v, &kim).unwrap()["mine"], false);
    assert_eq!(row_of(&v, &kim).unwrap()["pk_done_at"], Value::Null);
    let v = ts.pc_admin().get("/pc/api/batches?state=pending").json();
    assert_eq!(row_of(&v, &own).unwrap()["mine"], false);
    let view = office.get(&format!("/pc/api/batches/{own}")).json();
    assert_eq!(view["mine"], true);

    let path = format!("/pc/api/batches/{kim}/pk-done");
    let r = office.post(&path, &json!({"done": true}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    let now = ts.state.clock.now_ms();
    ts.write(|tx| arrows::apply(tx, &kim, None, Arrow::Confirm, &office_actor(), None, now))
        .unwrap();
    let r = office.post(&path, &json!({"done": "x"}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "done");
    let pk_events = |v: &Value| {
        v["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["kind"] == "pk_done")
            .cloned()
            .collect::<Vec<Value>>()
    };
    ts.clock.add(1000);
    let at = ts.state.clock.now_ms();
    let r = office.post(&path, &json!({"done": true}));
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["pk_done_by"], "사무실(왕) 박시험");
    assert_eq!(v["pk_done_at"], at);
    let marks = pk_events(&v);
    assert_eq!(marks.len(), 1);
    assert_eq!(marks[0]["data"], json!({"done": true}));
    assert_eq!(marks[0]["unit_id"], Value::Null);
    let list = office.get("/pc/api/batches?state=confirmed").json();
    assert_eq!(row_of(&list, &kim).unwrap()["pk_done_at"], at);
    // 같은 값은 바꾸지 않고 기록도 남기지 않아요.
    ts.clock.add(1000);
    let v = office.post(&path, &json!({"done": true})).json();
    assert_eq!(v["pk_done_at"], at);
    assert_eq!(pk_events(&v).len(), 1);
    let v = office.post(&path, &json!({"done": false})).json();
    assert_eq!(v["pk_done_at"], Value::Null);
    assert_eq!(v["pk_done_by"], Value::Null);
    let marks = pk_events(&v);
    assert_eq!(marks.len(), 2);
    assert!(marks.iter().any(|e| e["data"] == json!({"done": false})));
    let r = office.post(
        &format!(
            "/pc/api/batches/{}/pk-done",
            goodphone_server::ids::new_uuid_v4()
        ),
        &json!({"done": true}),
    );
    assert_eq!(r.status, 404);
}

/// 최근 확인 목록의 줄 번호들(차례 그대로).
fn ids_of(list: &Value) -> Vec<String> {
    list["batches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["batch_id"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn confirmed_filters_and_totals() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let s1 = seed::supplier(&ts, "거래처일", None);
    let s2 = seed::supplier(&ts, "거래처이", None);
    // 같은 사람이 새 설치로 다시 로그인하면 기기 승인 대기가 걸려서, 한 번 로그인한 열쇠로 넷을 올려요.
    ts.work_today("김시험", "창동");
    let token = ts.login("김시험", "0420");
    let supplier = seed::supplier_id(&ts, "시험거래처");
    let upload = |units: Vec<Value>| {
        let batch_id = goodphone_server::ids::new_uuid_v4();
        let mut b = body::batch(&batch_id, supplier, units);
        b["registered_at"] = json!(ts.state.clock.now_ms());
        let r = ts.http().with_token(&token).post("/api/v1/batches", &b);
        assert_eq!(r.status, 200, "{}", r.code());
        batch_id
    };
    let a = upload(vec![g("0000001"), g("0000002")]);
    let b = upload(vec![g("0000003")]);
    let c = upload(vec![g("0000004")]);
    let d = upload(vec![g("0000005")]);
    let confirm = |batch: &str, supplier: i64| {
        let now = ts.state.clock.now_ms();
        ts.write(|tx| {
            tx.execute(
                "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
                params![batch, supplier],
            )
        })
        .unwrap();
        ts.write(|tx| arrows::apply(tx, batch, None, Arrow::Confirm, &office_actor(), None, now))
            .unwrap();
        now
    };
    confirm(&a, s1);
    ts.clock.add(DAY_MS);
    let tb = confirm(&b, s2);
    ts.clock.add(DAY_MS);
    confirm(&c, s1);
    ts.write(|tx| {
        for (number, cost) in [
            ("0000001", Some(300_000)),
            ("0000002", None),
            ("0000003", Some(200_000)),
            ("0000004", Some(100_000)),
        ] {
            tx.execute(
                "UPDATE units SET cost = ?2 WHERE number = ?1",
                params![number, cost],
            )?;
        }
        tx.execute(
            "UPDATE batches SET pk_done_at = 1, pk_done_by = '사무실(왕) 박시험' WHERE batch_id = ?1",
            [&a],
        )
    })
    .unwrap();
    let office = ts.pc_office("박시험");
    let get = |q: &str| office.get(&format!("/pc/api/batches?state=confirmed{q}"));

    let v = get("").json();
    assert_eq!(ids_of(&v), vec![c.clone(), b.clone(), a.clone()]);
    assert_eq!(
        v["totals"],
        json!({"batch_count": 3, "unit_count": 4, "cost_sum": 600_000, "cost_wait": 1})
    );
    let day_b = kst_date(tb);
    let v = get(&format!("&from={day_b}&to={day_b}")).json();
    assert_eq!(ids_of(&v), vec![b.clone()]);
    assert_eq!(
        v["totals"],
        json!({"batch_count": 1, "unit_count": 1, "cost_sum": 200_000, "cost_wait": 0})
    );
    let v = get(&format!("&supplier_id={s1}")).json();
    assert_eq!(ids_of(&v), vec![c.clone(), a.clone()]);
    let v = get("&pk=todo").json();
    assert_eq!(ids_of(&v), vec![c.clone(), b.clone()]);

    // 한국 자정 경계: 그날 0시 1ms 전에 확인한 묶음은 그 전날 묶음이에요.
    let day_c = kst_date(ts.state.clock.now_ms());
    let edge = kst_day_start_ms(&day_c).unwrap() - 1;
    ts.write(|tx| arrows::apply(tx, &d, None, Arrow::Confirm, &office_actor(), None, edge))
        .unwrap();
    let v = get(&format!("&from={day_c}&to={day_c}")).json();
    assert!(!ids_of(&v).contains(&d));
    assert!(ids_of(&v).contains(&c));
    let prev = kst_prev_date(&day_c).unwrap();
    // 그 전날은 B를 확인한 날이고, D는 그날 끝(23:59:59.999)이라 B보다 위예요.
    let v = get(&format!("&from={prev}&to={prev}")).json();
    assert_eq!(ids_of(&v), vec![d.clone(), b.clone()]);

    let now = ts.state.clock.now_ms();
    let today = kst_date(now);
    let far = kst_date(now - 93 * DAY_MS);
    let edge92 = kst_date(now - 92 * DAY_MS);
    for (q, field) in [
        (format!("&from={today}"), "to"),
        (format!("&to={today}"), "from"),
        (format!("&from=2026-13-01&to={today}"), "from"),
        (format!("&from={today}&to=2026-12-1"), "to"),
        (format!("&from={today}&to={prev}"), "to"),
        (format!("&from={far}&to={today}"), "from"),
        ("&supplier_id=a".to_string(), "supplier_id"),
        ("&pk=done".to_string(), "pk"),
    ] {
        let r = get(&q);
        assert_eq!(r.status, 400, "{q}");
        assert_eq!(r.json()["error"]["field"], field, "{q}");
    }
    assert_eq!(get(&format!("&from={edge92}&to={today}")).status, 200);
    let v = office.get("/pc/api/batches?state=pending").json();
    assert!(v.get("totals").is_none());
}

/// 확인까지 해 본 시험 묶음은 [최근 확인]에 '시험' 표시로 보이지만, 합계(묶음·대수·입고가 합·원가 대기)에서는
/// 빠져요(시험 묶음은 숫자에서 빠져요). 폰클에 넣지 않으니 '폰클 안 넣음만'(`pk=todo`)에도 없어요(점검 MFLOWSTOCK-7).
#[test]
fn confirmed_totals_skip_test_batches() {
    let ts = TestServer::start();
    let real = seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000001", None), ("samsung", "0000002", None)],
        "2026-12-04",
    );
    let trial = seed::test_batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000003", None), ("samsung", "0000004", None)],
        "2026-12-04",
    );
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET confirmed_at = ?1 WHERE batch_id IN (?2, ?3)",
            params![now, real, trial],
        )?;
        tx.execute(
            "UPDATE units SET cost = 300000 WHERE number IN ('0000001', '0000003')",
            [],
        )
    })
    .unwrap();
    let office = ts.pc_office("박시험");
    for q in ["", "&pk=todo"] {
        let v = office
            .get(&format!("/pc/api/batches?state=confirmed{q}"))
            .json();
        let mut ids = ids_of(&v);
        ids.sort();
        if q.is_empty() {
            assert_eq!(ids, sorted(&[real.as_str(), trial.as_str()]), "{q}");
            assert_eq!(row_of(&v, &trial).unwrap()["flags"], json!(["test"]));
        } else {
            assert_eq!(ids, sorted(&[real.as_str()]), "{q}");
        }
        assert_eq!(
            v["totals"],
            json!({"batch_count": 1, "unit_count": 2, "cost_sum": 300_000, "cost_wait": 1}),
            "{q}"
        );
    }
}

#[test]
fn last_costs_per_model_name() {
    let ts = TestServer::start();
    let grey = seed_a17(&ts);
    let black = seed::model(
        &ts,
        "SM-A175N_128G",
        "블랙",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    let name_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT model_name_id FROM models WHERE model_id = ?1",
            [grey],
            |r| r.get(0),
        )
        .unwrap()
    });
    let other = seed::supplier(&ts, "다른거래처", None);
    ts.work_today("김시험", "창동");
    let token = ts.login("김시험", "0420");
    let supplier = seed::supplier_id(&ts, "시험거래처");
    let upload = |units: Vec<Value>| {
        let batch_id = goodphone_server::ids::new_uuid_v4();
        let mut b = body::batch(&batch_id, supplier, units);
        b["registered_at"] = json!(ts.state.clock.now_ms());
        let r = ts.http().with_token(&token).post("/api/v1/batches", &b);
        assert_eq!(r.status, 200, "{}", r.code());
        batch_id
    };
    let a = upload(vec![g("0000001")]);
    let b = upload(vec![g("0000002")]);
    let d = upload(vec![g("0000003")]);
    let c = upload(vec![g("0000004")]);
    let e = upload(vec![g("0000005")]);
    let confirm = |batch: &str, number: &str, cost: i64| {
        let now = ts.state.clock.now_ms();
        ts.write(|tx| arrows::apply(tx, batch, None, Arrow::Confirm, &office_actor(), None, now))
            .unwrap();
        ts.write(|tx| {
            tx.execute(
                "UPDATE units SET cost = ?2 WHERE number = ?1",
                params![number, cost],
            )
        })
        .unwrap();
    };
    confirm(&a, "0000001", 300_000);
    ts.clock.add(3_600_000);
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET model_id = ?1 WHERE number = '0000002'",
            [black],
        )
    })
    .unwrap();
    confirm(&b, "0000002", 310_000);
    ts.clock.add(3_600_000);
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
            params![d, other],
        )
    })
    .unwrap();
    confirm(&d, "0000003", 999_000);
    let at_of = |number: &str| -> i64 {
        ts.read(|c| {
            c.query_row(
                "SELECT confirmed_at FROM units WHERE number = ?1",
                [number],
                |r| r.get(0),
            )
            .unwrap()
        })
    };
    let office = ts.pc_office("박시험");
    let view = |batch: &str| office.get(&format!("/pc/api/batches/{batch}")).json();
    assert_eq!(
        view(&c)["last_costs"],
        json!([{"model_name_id": name_id, "cost": 310_000, "at": at_of("0000002")}])
    );
    // 반려된 폰의 값은 보지 않아요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET state = 'rejected', rejected_reason = '시험' WHERE number = '0000002'",
            [],
        )
    })
    .unwrap();
    assert_eq!(
        view(&c)["last_costs"],
        json!([{"model_name_id": name_id, "cost": 300_000, "at": at_of("0000001")}])
    );
    // 거래처가 없으면 비어 있어요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = NULL, supplier_name = '모르는곳' WHERE batch_id = ?1",
            [&e],
        )
    })
    .unwrap();
    assert_eq!(view(&e)["last_costs"], json!([]));
}

#[test]
fn photo_status_values() {
    let ts = TestServer::start();
    let id = seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000005", None)],
        "2026-12-04",
    );
    let unit_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE batch_id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap()
    });
    let now = ts.state.clock.now_ms();
    let stored = "a".repeat(64);
    let waiting = "b".repeat(64);
    let lost = "c".repeat(64);
    let bytes = seed::jpeg("stored", 100);
    let path = photos::path_of(&ts.state.cfg, &stored);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, &bytes).unwrap();
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO photos(sha256, size, received_at, wanted_since) VALUES (?1, ?2, ?3, ?3)",
            params![stored, bytes.len() as i64, now],
        )?;
        tx.execute(
            "INSERT INTO photos(sha256, wanted_since) VALUES (?1, ?2)",
            params![waiting, now - 86_400_000],
        )?;
        tx.execute(
            "INSERT INTO photos(sha256, wanted_since) VALUES (?1, ?2)",
            params![lost, now - 604_800_000],
        )?;
        for (sha, kind) in [(&stored, "label"), (&waiting, "label"), (&lost, "marked")] {
            tx.execute(
                "INSERT INTO unit_photos(unit_id, sha256, kind) VALUES (?1, ?2, ?3)",
                params![unit_id, sha, kind],
            )?;
        }
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap();
    let v = ts
        .pc_office("박시험")
        .get(&format!("/pc/api/batches/{id}"))
        .json();
    assert_eq!(
        v["units"][0]["photos"],
        json!([
            {"sha256": stored, "kind": "label", "status": "stored"},
            {"sha256": waiting, "kind": "label", "status": "waiting"},
            {"sha256": lost, "kind": "marked", "status": "lost"},
        ])
    );
    assert_eq!(v["marks"]["photos_want"], 3);
    assert_eq!(v["marks"]["photos_have"], 1);
}

#[test]
fn bad_ids_and_state() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    let r = office.get("/pc/api/batches/not-a-uuid");
    assert_eq!(r.status, 404);
    assert_eq!(r.code(), "not_found");
    let r = office.get(&format!(
        "/pc/api/batches/{}",
        goodphone_server::ids::new_uuid_v4()
    ));
    assert_eq!(r.status, 404);
    let r = office.get("/pc/api/batches?state=other");
    assert_eq!(r.status, 400);
    assert_eq!(r.code(), "bad_request");
    assert_eq!(r.json()["error"]["field"], "state");
    assert_eq!(ts.pc().get("/pc/api/batches").status, 401);
}
