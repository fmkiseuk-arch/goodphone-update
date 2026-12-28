//! 묶음 등록(`POST /api/v1/batches`, 약속 2-5의 기본 길) 시험. 시험 값은 모두 지어낸 것이에요
//! (접속 주소는 문서용 주소 203.0.113.x예요).

use goodphone_server::intake::receipt::{content_hash, sign, ReceiptFields};
use goodphone_server::testkit::body::{batch, unit_auto, unit_manual};
use goodphone_server::testkit::{seed, Http, Resp, TestServer, T0};
use rusqlite::types::FromSql;
use rusqlite::ToSql;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::sync::Barrier;
use std::thread;
use std::time::{Duration, Instant};

const BATCH_1: &str = "11111111-1111-4111-8111-111111111111";
const BATCH_2: &str = "22222222-2222-4222-8222-222222222222";
const BATCH_3: &str = "33333333-3333-4333-8333-333333333333";
const BATCH_4: &str = "44444444-4444-4444-8444-444444444444";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const GTIN_A: &str = "8800000000015";
const GTIN_B: &str = "8800000000022";
const BATCHES: &str = "/api/v1/batches";

/// 같은 글자 64개(16진수 사진 이름).
fn sha(c: char) -> String {
    std::iter::repeat_n(c, 64).collect()
}

/// `i`번째 지어낸 묶음 번호(UUID v4 꼴).
fn batch_n(i: u32) -> String {
    format!("55555555-5555-4555-8555-{i:012}")
}

/// `i`번째 지어낸 갤럭시 번호(7자리).
fn number_n(i: u32) -> String {
    format!("{i:07}")
}

/// 지어낸 설치 번호(UUID v4 꼴).
fn install(i: u32) -> String {
    format!("00000000-0000-4000-8000-{i:012x}")
}

fn with(mut v: Value, k: &str, x: Value) -> Value {
    v[k] = x;
    v
}

fn post(ts: &TestServer, token: &str, body: &Value) -> Resp {
    ts.http().with_token(token).post(BATCHES, body)
}

fn ok(ts: &TestServer, token: &str, body: &Value) -> Value {
    let r = post(ts, token, body);
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

fn assert_bad(r: &Resp, field: &str) {
    assert_eq!(r.status, 400, "{field}");
    assert_eq!(r.code(), "bad_request", "{field}");
    assert_eq!(r.json()["error"]["field"], field);
}

/// 한 줄 한 칸을 읽어요.
fn one<T: FromSql>(ts: &TestServer, sql: &str, p: &[&dyn ToSql]) -> T {
    ts.read(|c| c.query_row(sql, p, |r| r.get(0)))
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

fn count(ts: &TestServer, sql: &str, p: &[&dyn ToSql]) -> i64 {
    one(ts, sql, p)
}

/// 그 묶음의 줄 수: (묶음, 폰, 폰의 사진).
fn rows_of(ts: &TestServer, batch_id: &str) -> (i64, i64, i64) {
    (
        count(
            ts,
            "SELECT COUNT(*) FROM batches WHERE batch_id = ?1",
            &[&batch_id],
        ),
        count(
            ts,
            "SELECT COUNT(*) FROM units WHERE batch_id = ?1",
            &[&batch_id],
        ),
        count(
            ts,
            "SELECT COUNT(*) FROM unit_photos up JOIN units u ON u.unit_id = up.unit_id
             WHERE u.batch_id = ?1",
            &[&batch_id],
        ),
    )
}

fn supplier(ts: &TestServer) -> i64 {
    seed::supplier_id(ts, "시험거래처")
}

/// 기본 세상 + `김시험`이 오늘 `창동`에 출근 + `김시험`의 열쇠.
fn start() -> (TestServer, String) {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let t = ts.login("김시험", "0420");
    (ts, t)
}

/// 그 열쇠의 세대 값(`GET me`).
fn gen_of(ts: &TestServer, token: &str) -> String {
    let r = ts.http().with_token(token).get("/api/v1/me");
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()["person"]["gen"].as_str().unwrap().to_string()
}

/// DB `settings`의 영수증 열쇠.
fn receipt_key(ts: &TestServer) -> [u8; 32] {
    let text: String = one(
        ts,
        "SELECT value FROM settings WHERE key = 'receipt_key'",
        &[],
    );
    let hex: String = serde_json::from_str(&text).unwrap();
    let bytes = goodphone_server::ids::unhex(&hex).unwrap();
    bytes.try_into().unwrap()
}

/// `INSTALL_A`에서 그 사람(아직 기기가 없는 사람)으로 로그인한 뒤 공용 폰으로 바꿔요
/// → (사람 없는 열쇠, 기기 번호).
fn shared_phone(ts: &TestServer, name: &str, pin: &str) -> (String, i64) {
    let own = ts.login_on(INSTALL_A, name, pin, None).json()["token"]
        .as_str()
        .unwrap()
        .to_string();
    let device_id: i64 = one(
        ts,
        "SELECT device_id FROM devices WHERE install_id = ?1",
        &[&INSTALL_A],
    );
    let at = ts.state.clock.now_ms();
    let admin = goodphone_server::events::Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: goodphone_server::events::Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    (own, device_id)
}

/// 두 요청을 두 스레드에서 같이 보내요.
fn together(a: (Http, Value), b: (Http, Value)) -> (Resp, Resp) {
    let barrier = Barrier::new(2);
    thread::scope(|s| {
        let ha = s.spawn(|| {
            barrier.wait();
            a.0.post(BATCHES, &a.1)
        });
        let hb = s.spawn(|| {
            barrier.wait();
            b.0.post(BATCHES, &b.1)
        });
        (ha.join().unwrap(), hb.join().unwrap())
    })
}

#[test]
fn register_ok_shape() {
    let (ts, t) = start();
    let mut u1 = unit_auto("0000001");
    // 시험 도우미의 원문은 약속 2-5의 보기와 같아요.
    assert_eq!(u1["raw"], "SMA175AA00000018");
    u1["photos"] =
        json!([{"sha256": sha('b'), "kind": "marked"}, {"sha256": sha('a'), "kind": "label"}]);
    let mut u2 = unit_manual("TESTSN0001");
    u2["photos"] = json!([{"sha256": sha('c'), "kind": "label"}]);
    let body = batch(BATCH_1, supplier(&ts), vec![u1, u2]);
    let v = ok(&ts, &t, &body);

    let keys: BTreeSet<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
    let want: BTreeSet<&str> = [
        "batch_id",
        "state",
        "unit_count",
        "place",
        "registered_by",
        "registered_label",
        "registered_at",
        "in_date",
        "flags",
        "missing_photos",
        "receipt",
    ]
    .into();
    assert_eq!(keys, want);
    let changdong = seed::place_id(&ts, "창동");
    assert_eq!(v["batch_id"], BATCH_1);
    assert_eq!(v["state"], "pending");
    assert_eq!(v["unit_count"], 2);
    assert_eq!(v["place"], json!({"place_id": changdong, "name": "창동"}));
    assert_eq!(v["registered_by"], "다산 김시험 · 창동");
    assert_eq!(v["registered_label"], "다산 김시험");
    assert_eq!(v["registered_at"], T0);
    assert_eq!(v["in_date"], "2026-12-04");
    assert_eq!(v["flags"], json!([]));
    assert_eq!(v["missing_photos"], json!([sha('a'), sha('b'), sha('c')]));

    let r = &v["receipt"];
    let rkeys: BTreeSet<&str> = r.as_object().unwrap().keys().map(String::as_str).collect();
    let rwant: BTreeSet<&str> = [
        "v",
        "batch_id",
        "name",
        "gen",
        "role",
        "display",
        "registered_at",
        "place_id",
        "flags",
        "content_hash",
        "sig",
    ]
    .into();
    assert_eq!(rkeys, rwant);
    let gen = gen_of(&ts, &t);
    assert_eq!(r["v"], 1);
    assert_eq!(r["batch_id"], BATCH_1);
    assert_eq!(r["name"], "김시험");
    assert_eq!(r["gen"], gen.as_str());
    assert_eq!(r["role"], "staff");
    assert_eq!(r["display"], "다산 김시험 · 창동");
    assert_eq!(r["registered_at"], T0);
    assert_eq!(r["place_id"], changdong);
    assert_eq!(r["flags"], json!([]));
    assert_eq!(r["content_hash"], content_hash(&body).as_str());
    let fields = ReceiptFields {
        batch_id: BATCH_1.to_string(),
        name: "김시험".to_string(),
        gen,
        role: "staff".to_string(),
        display: "다산 김시험 · 창동".to_string(),
        registered_at: T0,
        place_id: changdong,
        flags: Vec::new(),
        content_hash: content_hash(&body),
    };
    assert_eq!(r["sig"], sign(&receipt_key(&ts), &fields).as_str());
    // 처음 결과에는 상태와 사진 목록을 적지 않아요.
    let first: String = one(
        &ts,
        "SELECT first_result FROM batches WHERE batch_id = ?1",
        &[&BATCH_1],
    );
    let first: Value = serde_json::from_str(&first).unwrap();
    assert!(first.get("state").is_none());
    assert!(first.get("missing_photos").is_none());
    assert_eq!(first["receipt"], v["receipt"]);
}

#[test]
fn same_batch_id_again_returns_first_result() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    let body = batch(BATCH_1, sid, vec![unit_auto("0000001")]);
    let first = ok(&ts, &t, &body);
    assert_eq!(ok(&ts, &t, &body), first);
    // 본문이 달라도(폰이 달라도) 처음 결과예요.
    let other = batch(
        BATCH_1,
        sid,
        vec![unit_auto("0000002"), unit_auto("0000003")],
    );
    assert_eq!(ok(&ts, &t, &other), first);
    // 다른 사람의 열쇠, 사람 없는 열쇠로 보내도 처음 결과예요.
    let lee = ts.login("이시험", "1357");
    assert_eq!(ok(&ts, &lee, &other), first);
    let (nobody, _) = shared_phone(&ts, "박시험", "735190");
    assert_eq!(ok(&ts, &nobody, &other), first);
    assert_eq!(rows_of(&ts, BATCH_1), (1, 1, 0));
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'batch_registered'",
            &[]
        ),
        1
    );
}

#[test]
fn same_batch_id_twice_at_once_both_get_200() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    ts.door
        .set_delay(Some("today"), None, Duration::from_millis(200));
    let http = ts.http().with_token(&t);
    for i in 0..16 {
        let batch_id = batch_n(i);
        let body = batch(&batch_id, sid, vec![unit_auto(&number_n(100 + i))]);
        let before = ts.door.count("today");
        let (a, b) = together((http.clone(), body.clone()), (http.clone(), body));
        assert_eq!(
            (a.status, b.status),
            (200, 200),
            "{} {}",
            a.code(),
            b.code()
        );
        assert_eq!(a.json()["receipt"], b.json()["receipt"]);
        assert_eq!(rows_of(&ts, &batch_id), (1, 1, 0));
        // 둘 다 새 등록의 길로 가서 입구에 물었어요.
        assert_eq!(ts.door.count("today"), before + 2);
    }
}

#[test]
fn same_number_two_connections_one_wins() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    let http = ts.http().with_token(&t);
    for i in 0..16 {
        let number = number_n(200 + i);
        let a = batch(&batch_n(2 * i), sid, vec![unit_auto(&number)]);
        let b = batch(&batch_n(2 * i + 1), sid, vec![unit_auto(&number)]);
        let (ra, rb) = together((http.clone(), a), (http.clone(), b));
        let mut got = [(ra.status, ra.code()), (rb.status, rb.code())];
        got.sort();
        assert_eq!(
            got,
            [(200, String::new()), (409, "batch_blocked".to_string())]
        );
        assert_eq!(
            count(
                &ts,
                "SELECT COUNT(*) FROM units WHERE brand = 'samsung' AND number = ?1
                 AND state IN ('pending','stock','transit','customer_out') AND test = 0",
                &[&number]
            ),
            1
        );
    }
}

#[test]
fn blocked_number_rejects_the_whole_batch() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    let mut u1 = unit_auto("0000001");
    u1["photos"] = json!([{"sha256": sha('a'), "kind": "label"}]);
    let u3 = unit_manual("TESTSN0001");
    let body = batch(
        BATCH_1,
        sid,
        vec![u1.clone(), unit_auto("0000002"), u3.clone()],
    );
    let r = post(&ts, &t, &body);
    assert_eq!((r.status, r.code().as_str()), (409, "batch_blocked"));
    let e = &r.json()["error"];
    assert_eq!(
        e["message"],
        "이미 재고에 있는 번호가 1개 있어요. 빼고 다시 등록해 주세요."
    );
    assert_eq!(
        e["units"],
        json!([{
            "brand": "samsung",
            "number": "0000002",
            "verdict": "blocked",
            "message": "창동 재고에 이미 있어요(12/1 입고)",
            "where": {"state": "stock", "place_name": "창동", "in_date": "2026-12-01"},
        }])
    );
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
    let a = sha('a');
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM photos WHERE sha256 = ?1", &[&a]),
        0
    );
    // 그 한 대를 빼고 같은 묶음 번호로 다시 보내면 받아요.
    let v = ok(&ts, &t, &batch(BATCH_1, sid, vec![u1, u3]));
    assert_eq!(v["unit_count"], 2);
    assert_eq!(rows_of(&ts, BATCH_1), (1, 2, 1));
}

#[test]
fn blocked_other_model_at_register_is_observed_once() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    let a = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    let b = seed::model(&ts, "SM-A175N_128G", "블랙", None, None);
    seed::model_key(&ts, "gtin", GTIN_A, a);
    seed::model_key(&ts, "gtin", GTIN_B, b);
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", Some(a))],
        "2026-12-01",
    );
    let body = batch(
        BATCH_1,
        sid,
        vec![with(unit_auto("0000001"), "gtin", json!(GTIN_B))],
    );
    for _ in 0..2 {
        let r = post(&ts, &t, &body);
        assert_eq!((r.status, r.code().as_str()), (409, "batch_blocked"));
        assert_eq!(
            r.json()["error"]["units"][0]["verdict"],
            "blocked_other_model"
        );
    }
    let data: Vec<String> = ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT data FROM events WHERE kind = 'obs_same_number_other_model'
                 ORDER BY event_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<String>, _>>()
            .unwrap();
        rows
    });
    assert_eq!(data.len(), 1);
    let data: Value = serde_json::from_str(&data[0]).unwrap();
    assert_eq!(data["via"], "batches");
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
}

#[test]
fn bad_number_is_400_with_units() {
    let (ts, t) = start();
    let body = batch(
        BATCH_1,
        supplier(&ts),
        vec![unit_auto("0000001"), unit_manual("TESTSN000012")],
    );
    let r = post(&ts, &t, &body);
    assert_eq!((r.status, r.code().as_str()), (400, "bad_number"));
    let units = r.json()["error"]["units"].clone();
    assert_eq!(units.as_array().unwrap().len(), 1);
    assert_eq!(units[0]["brand"], "apple");
    assert_eq!(units[0]["number"], "TESTSN000012");
    assert_eq!(units[0]["verdict"], "invalid");
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
}

#[test]
fn carrier_is_required() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    let one_unit = |batch_id: &str, carrier: Value| {
        batch(
            batch_id,
            sid,
            vec![with(unit_auto("0000001"), "carrier", carrier)],
        )
    };
    let r = post(&ts, &t, &one_unit(BATCH_1, Value::Null));
    assert_eq!((r.status, r.code().as_str()), (400, "bad_carrier"));
    let units = r.json()["error"]["units"].clone();
    assert_eq!(
        units,
        json!([{"brand": "samsung", "number": "0000001", "verdict": "new",
                "message": "통신사를 골라 주세요"}])
    );
    let r = post(&ts, &t, &one_unit(BATCH_1, json!("알뜰")));
    assert_eq!((r.status, r.code().as_str()), (400, "bad_carrier"));
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
    ok(&ts, &t, &one_unit(BATCH_1, json!("unknown")));
    let skt = batch(
        BATCH_2,
        sid,
        vec![with(unit_auto("0000002"), "carrier", json!("SKT"))],
    );
    ok(&ts, &t, &skt);
    let carriers: Vec<String> = ts.read(|c| {
        let mut stmt = c
            .prepare("SELECT carrier FROM units ORDER BY number")
            .unwrap();
        let rows = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<String>, _>>()
            .unwrap();
        rows
    });
    assert_eq!(carriers, ["unknown", "SKT"]);
}

#[test]
fn registrant_comes_from_the_key_not_the_body() {
    let (ts, t) = start();
    let mut body = batch(BATCH_1, supplier(&ts), vec![unit_auto("0000001")]);
    body["name"] = json!("박시험");
    body["registered_by"] = json!("사무실(왕) 박시험");
    body["role"] = json!("office");
    let v = ok(&ts, &t, &body);
    assert_eq!(v["receipt"]["name"], "김시험");
    assert_eq!(v["receipt"]["role"], "staff");
    let gen = gen_of(&ts, &t);
    let (name, reg_gen, role): (String, String, String) = ts.read(|c| {
        c.query_row(
            "SELECT reg_name, reg_gen, reg_role FROM batches WHERE batch_id = ?1",
            [BATCH_1],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (name.as_str(), reg_gen.as_str(), role.as_str()),
        ("김시험", gen.as_str(), "staff")
    );
    let (actor, actor_gen): (String, String) = ts.read(|c| {
        c.query_row(
            "SELECT actor_name, actor_gen FROM events WHERE kind = 'batch_registered'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (actor.as_str(), actor_gen.as_str()),
        ("김시험", gen.as_str())
    );
}

#[test]
fn who_may_register() {
    let ts = TestServer::start();
    ts.work_today("이시험", "창동");
    let sid = supplier(&ts);
    let (nobody, device_id) = shared_phone(&ts, "김시험", "0420");
    let batch_key = ts
        .login_on(INSTALL_A, "이시험", "1357", Some(BATCH_1))
        .json()["token"]
        .as_str()
        .unwrap()
        .to_string();
    let r = post(
        &ts,
        &nobody,
        &batch(BATCH_1, sid, vec![unit_auto("0000001")]),
    );
    assert_eq!((r.status, r.code().as_str()), (403, "need_person"));
    let r = post(
        &ts,
        &batch_key,
        &batch(BATCH_2, sid, vec![unit_auto("0000001")]),
    );
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
    assert_eq!(rows_of(&ts, BATCH_2), (0, 0, 0));
    let v = ok(
        &ts,
        &batch_key,
        &batch(BATCH_1, sid, vec![unit_auto("0000001")]),
    );
    assert_eq!(v["receipt"]["name"], "이시험");
    let (name, device): (String, i64) = ts.read(|c| {
        c.query_row(
            "SELECT reg_name, reg_device_id FROM batches WHERE batch_id = ?1",
            [BATCH_1],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((name.as_str(), device), ("이시험", device_id));
}

#[test]
fn payment_is_filled_from_supplier_default() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    ok(&ts, &t, &batch(BATCH_1, sid, vec![unit_auto("0000001")]));
    let (supplier_id, payment, own): (Option<i64>, Option<String>, i64) = ts.read(|c| {
        c.query_row(
            "SELECT supplier_id, payment, payment_own FROM batches WHERE batch_id = ?1",
            [BATCH_1],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (supplier_id, payment.as_deref(), own),
        (Some(sid), Some("여신"), 0)
    );
    let (unit_payment, cost): (Option<String>, Option<i64>) = ts.read(|c| {
        c.query_row(
            "SELECT payment, cost FROM units WHERE batch_id = ?1",
            [BATCH_1],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((unit_payment, cost), (None, None));

    let mut body = batch(BATCH_2, sid, vec![unit_auto("0000002")]);
    body["supplier_id"] = Value::Null;
    body["supplier_name"] = json!("새거래처");
    ok(&ts, &t, &body);
    let (supplier_id, name, payment): (Option<i64>, Option<String>, Option<String>) =
        ts.read(|c| {
            c.query_row(
                "SELECT supplier_id, supplier_name, payment FROM batches WHERE batch_id = ?1",
                [BATCH_2],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        });
    assert_eq!(
        (supplier_id, name.as_deref(), payment),
        (None, Some("새거래처"), None)
    );
}

#[test]
fn unknown_or_unused_ids_are_400_with_field() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    let missing = (1i64..)
        .find(|id| {
            count(
                &ts,
                "SELECT COUNT(*) FROM suppliers WHERE supplier_id = ?1",
                &[id],
            ) == 0
        })
        .unwrap();
    let body = |supplier_id: i64| batch(BATCH_1, supplier_id, vec![unit_auto("0000001")]);
    assert_bad(&post(&ts, &t, &body(missing)), "supplier_id");
    ts.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET active = 0 WHERE supplier_id = ?1",
            [sid],
        )
    })
    .unwrap();
    assert_bad(&post(&ts, &t, &body(sid)), "supplier_id");
    ts.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET active = 1 WHERE supplier_id = ?1",
            [sid],
        )
    })
    .unwrap();

    // 개통실이 고른 위치가 없거나 안 쓰는 것이에요.
    let office = ts.login("박시험", "735190");
    let missing_place = (1i64..)
        .find(|id| {
            count(
                &ts,
                "SELECT COUNT(*) FROM places WHERE place_id = ?1",
                &[id],
            ) == 0
        })
        .unwrap();
    let at = |place_id: i64| with(body(sid), "place_id", json!(place_id));
    assert_bad(&post(&ts, &office, &at(missing_place)), "place_id");
    let dasan = seed::place_id(&ts, "다산");
    ts.write(|tx| tx.execute("UPDATE places SET active = 0 WHERE place_id = ?1", [dasan]))
        .unwrap();
    assert_bad(&post(&ts, &office, &at(dasan)), "place_id");
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
}

#[test]
fn count_reason_needed_when_counts_differ() {
    let (ts, t) = start();
    let body = with(
        batch(
            BATCH_1,
            supplier(&ts),
            vec![unit_auto("0000001"), unit_auto("0000002")],
        ),
        "declared_count",
        json!(3),
    );
    assert_bad(&post(&ts, &t, &body), "count_reason");
    let v = ok(
        &ts,
        &t,
        &with(body, "count_reason", json!("한 대는 내일 와요")),
    );
    assert_eq!(v["unit_count"], 2);
    let (declared, reason): (i64, String) = ts.read(|c| {
        c.query_row(
            "SELECT declared_count, count_reason FROM batches WHERE batch_id = ?1",
            [BATCH_1],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((declared, reason.as_str()), (3, "한 대는 내일 와요"));
}

#[test]
fn office_registers_to_chosen_place_without_attendance() {
    let ts = TestServer::start();
    let office = ts.login("박시험", "735190");
    let dasan = seed::place_id(&ts, "다산");
    let body = batch(BATCH_1, supplier(&ts), vec![unit_auto("0000001")]);
    assert_bad(&post(&ts, &office, &body), "place_id");
    let v = ok(&ts, &office, &with(body, "place_id", json!(dasan)));
    assert_eq!(v["place"], json!({"place_id": dasan, "name": "다산"}));
    assert_eq!(v["registered_by"], "사무실(왕) 박시험");
    assert_eq!(v["receipt"]["role"], "office");
    let role: String = one(
        &ts,
        "SELECT reg_role FROM batches WHERE batch_id = ?1",
        &[&BATCH_1],
    );
    assert_eq!(role, "office");
}

#[test]
fn staff_must_be_working_and_mapped() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let body = batch(BATCH_1, supplier(&ts), vec![unit_auto("0000001")]);
    let r = post(&ts, &t, &body);
    assert_eq!((r.status, r.code().as_str()), (409, "not_working"));
    ts.work_today("김시험", "창동");
    ts.write(|tx| {
        tx.execute(
            "UPDATE place_alias SET deleted = 1 WHERE store = '창동'",
            [],
        )
    })
    .unwrap();
    let r = post(&ts, &t, &body);
    assert_eq!((r.status, r.code().as_str()), (409, "place_unmapped"));
    let e = &r.json()["error"];
    assert_eq!(e["store"], "창동");
    assert!(e["message"].as_str().unwrap().contains("'창동'"));
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
}

#[test]
fn one_event_per_unit_with_who_and_where() {
    let (ts, t) = start();
    let body = batch(
        BATCH_1,
        supplier(&ts),
        vec![
            unit_auto("0000001"),
            unit_auto("0000002"),
            unit_manual("TESTSN0001"),
        ],
    );
    ok(&ts, &t, &body);
    let changdong = seed::place_id(&ts, "창동");
    type Row = (i64, Option<i64>, i64, String, String, String, Option<i64>);
    let rows: Vec<Row> = ts.read(|c| {
        let mut stmt = c
            .prepare(
                "SELECT at, unit_id, place_id, actor_name, actor_role, actor_display, actor_device_id
                 FROM events WHERE kind = 'batch_registered' AND batch_id = ?1 ORDER BY unit_id",
            )
            .unwrap();
        let rows = stmt
            .query_map([BATCH_1], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })
            .unwrap()
            .collect::<Result<Vec<Row>, _>>()
            .unwrap();
        rows
    });
    assert_eq!(rows.len(), 3);
    let units: BTreeSet<i64> = rows.iter().filter_map(|r| r.1).collect();
    assert_eq!(units.len(), 3);
    for (at, _, place_id, name, role, display, device) in &rows {
        assert_eq!(*at, T0);
        assert_eq!(*place_id, changdong);
        assert_eq!(name, "김시험");
        assert_eq!(role, "staff");
        assert_eq!(display, "다산 김시험 · 창동");
        assert!(device.is_some());
    }
}

#[test]
fn model_is_bound_from_table_keys() {
    let (ts, t) = start();
    let a = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    seed::model_key(&ts, "gtin", GTIN_A, a);
    let body = batch(
        BATCH_1,
        supplier(&ts),
        vec![
            with(unit_auto("0000001"), "gtin", json!(GTIN_A)),
            with(unit_auto("0000002"), "gtin", json!(GTIN_B)),
        ],
    );
    ok(&ts, &t, &body);
    let model_of = |number: &str| -> Option<i64> {
        one(
            &ts,
            "SELECT model_id FROM units WHERE number = ?1",
            &[&number],
        )
    };
    assert_eq!(model_of("0000001"), Some(a));
    assert_eq!(model_of("0000002"), None);
}

/// 옆 상자의 상품 바코드가 붙어 온 갤럭시는 모델 없이 들어가고, 그 상품 바코드는 의심으로 남아요: 개통실이 맞는 이름을 붙일 때 그 바코드를 이 모델의
/// 것으로 배우지 않게요(배우면 진짜 그 바코드의 폰이 다음부터 이 모델로 들어가요).
#[test]
fn a_product_barcode_of_another_galaxy_is_kept_as_a_doubt() {
    let (ts, t) = start();
    let other = seed::model(&ts, "SM-S942N_256G", "화이트", None, None);
    seed::model_key(&ts, "gtin", GTIN_B, other);
    let unit = |number: &str, code: &str| {
        let u = json!({ "brand": "samsung", "number": number, "read": "manual", "carrier": "SKT" });
        with(with(u, "gtin", json!(GTIN_B)), "code", json!(code))
    };
    // 앱의 [붙여넣기]로 글이 같이 온 폰도 같은 셈이에요. 글이 번호 바코드의 기종을 말하면 그 모델이에요
    let a17 = seed::model(&ts, "SM-A175N_128G", "그레이", None, None);
    let mut pasted = unit("0000003", "SMA175AA");
    pasted["via"] = json!("paste");
    pasted["name_text"] = json!("A17 LTE 128 그레이");
    // 제 라벨이 말하는 모델과 달라도 상품 바코드가 의심이에요
    let black = seed::model(&ts, "SM-S942N_256G", "블랙", None, None);
    seed::model_key(&ts, "code", "SMS942EK", black);
    let label = with(unit("0000004", "SMS942EK"), "code_one_colour", json!(true));
    let own = with(unit("0000005", "SMS942NB"), "gtin_doubt", json!(true));
    let units = vec![unit("0000001", "SMA175AA"), unit("0000002", "SMS942NB"), pasted, label, own];
    ok(&ts, &t, &batch(BATCH_1, supplier(&ts), units));
    // 서버가 의심으로 바꾼 것만 등록 기록에 적어 둬요: 이름을 붙일 때 다시 물어요
    let row = |number: &str| -> (Option<i64>, String, bool, Option<bool>) {
        let sql = "SELECT u.model_id, u.gtin, u.gtin_doubt, json_extract(e.data, '$.gtin_doubt')
                   FROM units u JOIN events e ON e.unit_id = u.unit_id WHERE u.number = ?1";
        ts.read(|c| c.query_row(sql, [number], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))))
            .unwrap()
    };
    let gtin = || GTIN_B.to_string();
    assert_eq!(row("0000001"), (None, gtin(), true, Some(true)));
    assert_eq!(row("0000002"), (Some(other), gtin(), false, None));
    assert_eq!(row("0000003"), (Some(a17), gtin(), true, Some(true)));
    assert_eq!(row("0000004"), (Some(black), gtin(), true, Some(true)));
    assert_eq!(row("0000005"), (None, gtin(), true, None));
}

#[test]
fn test_person_makes_a_test_batch() {
    let ts = TestServer::start();
    ts.work_today("테스트", "창동");
    ts.work_today("김시험", "창동");
    let tester = ts.login("테스트", "2468");
    let kim = ts.login("김시험", "0420");
    let sid = supplier(&ts);
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    // 재고에 살아 있는 번호도 받아요.
    let v = ok(
        &ts,
        &tester,
        &batch(
            BATCH_1,
            sid,
            vec![unit_auto("0000001"), unit_auto("0000002")],
        ),
    );
    assert_eq!(v["flags"], json!(["test"]));
    assert_eq!(v["receipt"]["flags"], json!(["test"]));
    let test: i64 = one(
        &ts,
        "SELECT test FROM batches WHERE batch_id = ?1",
        &[&BATCH_1],
    );
    assert_eq!(test, 1);
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM units WHERE batch_id = ?1 AND test = 1",
            &[&BATCH_1]
        ),
        2
    );
    // 시험 묶음의 번호는 막지 않아요.
    let v = ok(&ts, &kim, &batch(BATCH_2, sid, vec![unit_auto("0000002")]));
    assert_eq!(v["flags"], json!([]));
}

#[test]
fn odd_shapes_are_400_with_field_never_500() {
    let (ts, t) = start();
    let sid = supplier(&ts);
    let base = batch(
        BATCH_1,
        sid,
        vec![unit_auto("0000001"), unit_auto("0000002")],
    );
    let mut bad_name = with(base.clone(), "supplier_id", Value::Null);
    bad_name["supplier_name"] = json!("시험\n거래처");
    let many: Vec<Value> = (1..=501).map(|i| unit_auto(&number_n(i))).collect();
    let mut bad_photo = base.clone();
    bad_photo["units"][0]["photos"] = json!([{"sha256": "xyz", "kind": "label"}]);
    let cases: Vec<(Value, &str)> = vec![
        (with(base.clone(), "tracking_no", json!(12)), "tracking_no"),
        (with(base.clone(), "note", json!("가".repeat(201))), "note"),
        (bad_name, "supplier_name"),
        (batch(BATCH_1, sid, many), "units"),
        (
            with(base.clone(), "declared_count", json!(2.5)),
            "declared_count",
        ),
        (
            with(base.clone(), "registered_at", json!("어제")),
            "registered_at",
        ),
        (with(base.clone(), "units", json!({})), "units"),
        (
            with(base.clone(), "receive_method", json!("post")),
            "receive_method",
        ),
        (
            with(base.clone(), "supplier_name", json!("시험거래처")),
            "supplier_name",
        ),
        (bad_photo, "units[0].photos"),
    ];
    for (body, field) in &cases {
        assert_bad(&post(&ts, &t, body), field);
    }
    assert_eq!(ts.http().get("/api/v1/hello").status, 200);
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
}

/// 그 길이(바이트)의 JSON 객체 본문.
fn padded(len: usize) -> Vec<u8> {
    let head = format!("{{\"batch_id\":\"{BATCH_1}\",\"pad\":\"");
    let tail = "\"}";
    let mut bytes = head.into_bytes();
    bytes.resize(len - tail.len(), b'x');
    bytes.extend_from_slice(tail.as_bytes());
    assert_eq!(bytes.len(), len);
    bytes
}

#[test]
fn json_over_1mb_is_413() {
    let (ts, t) = start();
    let r = ts
        .http()
        .with_token(&t)
        .post_raw(BATCHES, &padded(1_048_577));
    assert_eq!((r.status, r.code().as_str()), (413, "too_large"));
}

#[test]
fn big_batch_with_old_version_gets_403() {
    let (ts, t) = start();
    let big = padded(900_000);
    let old = ts.http().with_token(&t).with_version(None);
    for _ in 0..10 {
        let r = old.post_raw(BATCHES, &big);
        assert_eq!((r.status, r.code().as_str()), (403, "app_too_old"));
    }
    let keyless = ts.http();
    for _ in 0..10 {
        let r = keyless.post_raw(BATCHES, &big);
        assert_eq!((r.status, r.code().as_str()), (401, "unauthorized"));
    }
}

#[test]
fn same_batch_after_restart_returns_first_result() {
    let (ts, t) = start();
    let body = batch(BATCH_1, supplier(&ts), vec![unit_auto("0000001")]);
    let first = ok(&ts, &t, &body);
    let ts = ts.restart();
    assert_eq!(ok(&ts, &t, &body), first);
}

#[test]
fn slow_door_does_not_hold_the_writer() {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    ts.work_today("이시험", "창동");
    let kim = ts.login("김시험", "0420");
    let lee = ts.login("이시험", "1357");
    let sid = supplier(&ts);
    // 느린 입구 답(3초)과 견줘요. 정해 둔 0.5초로 재면 느린 윈도우 CI(디버그 빌드·시험 여럿이 함께 돎)에서
    // 붙잡히지 않았는데도 0.69초가 걸려 깨졌어요. 붙잡혔다면 김시험은 이시험의 답(3초)이 온 뒤에야 끝나요.
    let slow_door = Duration::from_secs(3);
    ts.door.set_delay(Some("today"), Some("이시험"), slow_door);
    let slow = ts.http().with_token(&lee);
    let body_a = batch(BATCH_1, sid, vec![unit_auto("0000001")]);
    let a = thread::spawn(move || slow.post(BATCHES, &body_a));
    thread::sleep(Duration::from_millis(100));
    let started = Instant::now();
    let r = post(&ts, &kim, &batch(BATCH_2, sid, vec![unit_auto("0000002")]));
    let took = started.elapsed();
    assert_eq!(r.status, 200, "{}", r.code());
    assert!(!a.is_finished(), "이시험 요청이 먼저 끝났어요: {took:?}");
    assert!(took < slow_door / 2, "{took:?}");
    let ra = a.join().unwrap();
    assert_eq!(ra.status, 200, "{}", ra.code());
}

#[test]
fn ip_login_limit_does_not_block_register() {
    let (ts, t) = start();
    let http = ts.http().with_header("CF-Connecting-IP", "203.0.113.9");
    for i in 1..=21u32 {
        let r = http.post(
            "/api/v1/login",
            &json!({"name": format!("없는사람{i}"), "pin": "0000", "install_id": install(100 + i),
                    "device_model": null, "batch_id": null}),
        );
        assert_eq!((r.status, r.code().as_str()), (401, "bad_credentials"));
    }
    let r = http.post(
        "/api/v1/login",
        &json!({"name": "김시험", "pin": "0420", "install_id": install(999),
                "device_model": null, "batch_id": null}),
    );
    assert_eq!((r.status, r.code().as_str()), (429, "login_locked"));
    let mine = http.with_token(&t);
    let r = mine.post(
        BATCHES,
        &batch(BATCH_3, supplier(&ts), vec![unit_auto("0000001")]),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let r = mine.post(
        "/api/v1/check",
        &json!({"batch_id": BATCH_4, "units": [unit_auto("0000002")]}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
}

#[test]
fn register_is_503_in_write_stop() {
    let (ts, t) = start();
    ts.state.mode.set_moving(true);
    let r = post(
        &ts,
        &t,
        &batch(BATCH_1, supplier(&ts), vec![unit_auto("0000001")]),
    );
    assert_eq!((r.status, r.code().as_str()), (503, "moving"));
    assert_eq!(rows_of(&ts, BATCH_1), (0, 0, 0));
}
