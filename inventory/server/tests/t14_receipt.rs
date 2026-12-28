//! 영수증 다시 받기(약속 2-5의 3, 4-4, 4-5)와 DB 판 번호(약속 4-3) 시험. '되살린 서버'는 `restored_copy()`
//! (옛 백업으로 되살린 DB 흉내)이고, 그 서버에서는 새로 로그인해 열쇠를 받아요. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::db::settings::{self, rotate_epoch};
use goodphone_server::intake::receipt::{content_hash, sign, to_json, verify, ReceiptFields};
use goodphone_server::testkit::body::{batch, unit_auto, unit_manual};
use goodphone_server::testkit::{seed, Opts, Resp, TestServer, T0};
use rusqlite::types::FromSql;
use rusqlite::ToSql;
use serde_json::{json, Value};

const BATCHES: &str = "/api/v1/batches";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const DAY: i64 = 24 * 60 * 60_000;
/// 지어낸 세대 값(16진수 32자).
const FAKE_GEN: &str = "00000000000000000000000000000000";

/// `i`번째 지어낸 묶음 번호(UUID v4 꼴).
fn batch_n(i: u32) -> String {
    format!("14141414-1414-4414-8414-{i:012}")
}

/// `i`번째 지어낸 갤럭시 번호(7자리).
fn number_n(i: u32) -> String {
    format!("{i:07}")
}

fn with(mut v: Value, k: &str, x: Value) -> Value {
    v[k] = x;
    v
}

/// 본문에 영수증을 붙여요.
fn with_receipt(body: &Value, receipt: &Value) -> Value {
    with(body.clone(), "receipt", receipt.clone())
}

fn post(ts: &TestServer, token: &str, body: &Value) -> Resp {
    ts.http().with_token(token).post(BATCHES, body)
}

fn ok(ts: &TestServer, token: &str, body: &Value) -> Value {
    let r = post(ts, token, body);
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

/// 한 줄 한 칸을 읽어요.
fn one<T: FromSql>(ts: &TestServer, sql: &str, p: &[&dyn ToSql]) -> T {
    ts.read(|c| c.query_row(sql, p, |r| r.get(0)))
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

/// 그 묶음의 줄 수: (묶음, 폰).
fn rows_of(ts: &TestServer, batch_id: &str) -> (i64, i64) {
    (
        one(
            ts,
            "SELECT COUNT(*) FROM batches WHERE batch_id = ?1",
            &[&batch_id],
        ),
        one(
            ts,
            "SELECT COUNT(*) FROM units WHERE batch_id = ?1",
            &[&batch_id],
        ),
    )
}

fn supplier(ts: &TestServer) -> i64 {
    seed::supplier_id(ts, "시험거래처")
}

/// 원래 서버: 기본 세상 + `김시험`이 오늘 `창동`에 출근 + `김시험`의 열쇠.
fn start() -> (TestServer, String) {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let t = ts.login("김시험", "0420");
    (ts, t)
}

/// 그 열쇠로 묶음 `i`(지어낸 갤럭시 한 대)를 등록해요 → (본문, 200의 답).
fn registered(ts: &TestServer, token: &str, i: u32) -> (Value, Value) {
    let body = batch(&batch_n(i), supplier(ts), vec![unit_auto(&number_n(i))]);
    let v = ok(ts, token, &body);
    (body, v)
}

/// 되살린 서버와 그 서버에서 받은 `이시험`의 열쇠. `이시험`의 출근은 찍지 않아요.
fn restored(ts: &TestServer) -> (TestServer, String) {
    let rs = ts.restored_copy();
    let t = rs.login("이시험", "1357");
    (rs, t)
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
    let admin = goodphone_server::events::Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: goodphone_server::events::Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    token
}

/// 409 `batch_blocked`의 `units[]`가 그 번호 한 대인지 봐요.
fn assert_blocked(r: &Resp, brand: &str, number: &str) {
    assert_err(r, 409, "batch_blocked");
    let units = r.json()["error"]["units"].clone();
    assert_eq!(units.as_array().map(Vec::len), Some(1));
    assert_eq!(units[0]["brand"], brand);
    assert_eq!(units[0]["number"], number);
    assert_eq!(units[0]["verdict"], "blocked");
}

/// 영수증을 붙인 본문의 한 곳을 바꿔요.
fn change(sent: &mut Value, what: &str, other_place: i64) {
    match what {
        "note" => sent["note"] = json!("바뀐 비고"),
        "display" => sent["receipt"]["display"] = json!("다산 김시험"),
        "place_id" => sent["receipt"]["place_id"] = json!(other_place),
        "flags" => sent["receipt"]["flags"] = json!(["phone_clock"]),
        "sig" => {
            let sig = sent["receipt"]["sig"].as_str().unwrap().to_string();
            let last = if sig.ends_with('0') { '1' } else { '0' };
            sent["receipt"]["sig"] = json!(format!("{}{last}", &sig[..63]));
        }
        "v" => sent["receipt"]["v"] = json!(2),
        _ => panic!("모르는 바꿈 {what}"),
    }
}

#[test]
fn existing_batch_gives_the_same_result_to_any_key() {
    let (ts, kim) = start();
    let (body, first) = registered(&ts, &kim, 1);
    let lee = ts.login("이시험", "1357");
    let nobody = nobody_key(&ts, "박시험", "735190");
    let sent = with_receipt(&body, &first["receipt"]);
    assert_eq!(ok(&ts, &lee, &sent), first);
    assert_eq!(ok(&ts, &nobody, &sent), first);
    assert_eq!(rows_of(&ts, &batch_n(1)), (1, 1));
}

#[test]
fn restored_db_takes_the_receipt_as_first_registered() {
    let (ts, kim) = start();
    let (body1, first1) = registered(&ts, &kim, 1);
    let (body2, first2) = registered(&ts, &kim, 2);
    let (body3, first3) = registered(&ts, &kim, 3);
    assert_eq!(first1["registered_by"], "다산 김시험 · 창동");
    assert_eq!(first1["place"]["name"], "창동");
    let (rs, lee) = restored(&ts);
    let nobody = nobody_key(&rs, "김시험", "0420");
    // 공용 폰(`INSTALL_A`)에서 받은 다른 묶음의 묶음 열쇠.
    let r = rs.login_on(INSTALL_A, "이시험", "1357", Some(&batch_n(99)));
    assert_eq!(r.status, 200, "{}", r.code());
    let other_batch_key = r.json()["token"].as_str().unwrap().to_string();
    assert_eq!(rows_of(&rs, &batch_n(1)), (0, 0));

    for (who, token, body, first) in [
        ("이시험", &lee, &body1, &first1),
        ("사람 없는 열쇠", &nobody, &body2, &first2),
        ("다른 묶음의 묶음 열쇠", &other_batch_key, &body3, &first3),
    ] {
        let batch_id = body["batch_id"].as_str().unwrap();
        let today_before = rs.door.count("today");
        let v = ok(&rs, token, &with_receipt(body, &first["receipt"]));
        assert_eq!(rs.door.count("today"), today_before, "{who}");
        for k in [
            "registered_by",
            "registered_label",
            "registered_at",
            "place",
            "flags",
            "receipt",
        ] {
            assert_eq!(v[k], first[k], "{who} {k}");
        }
        assert_eq!(&v, first, "{who}");

        let (name, gen, device, phone_at, received_at): (String, String, Option<i64>, i64, i64) =
            rs.read(|c| {
                c.query_row(
                    "SELECT reg_name, reg_gen, reg_device_id, phone_registered_at, received_at
                 FROM batches WHERE batch_id = ?1",
                    [batch_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .unwrap()
            });
        assert_eq!(name, "김시험", "{who}");
        assert_eq!(gen, first["receipt"]["gen"].as_str().unwrap(), "{who}");
        assert_eq!(device, None, "{who}");
        assert_eq!((phone_at, received_at), (T0, T0), "{who}");
        let actors: Vec<(String, Option<i64>)> = rs.read(|c| {
            let mut stmt = c
                .prepare(
                    "SELECT actor_name, actor_device_id FROM events
                     WHERE kind = 'batch_registered' AND batch_id = ?1",
                )
                .unwrap();
            let rows = stmt
                .query_map([batch_id], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap();
            rows.collect::<rusqlite::Result<_>>().unwrap()
        });
        assert_eq!(actors, vec![("김시험".to_string(), None)], "{who}");
    }
}

#[test]
fn receipt_ignores_time_rules() {
    let long_ago = T0 - 20 * DAY;
    let ts = TestServer::start_with(Opts {
        now_ms: long_ago,
        ..Opts::default()
    });
    ts.work_today("김시험", "창동");
    let kim = ts.login("김시험", "0420");
    let body = with(
        batch(&batch_n(1), supplier(&ts), vec![unit_auto(&number_n(1))]),
        "registered_at",
        json!(long_ago),
    );
    let first = ok(&ts, &kim, &body);
    assert_eq!(first["registered_at"], long_ago);
    assert_eq!(first["in_date"], "2026-11-14");

    ts.clock.set(T0);
    let (rs, lee) = restored(&ts);
    let v = ok(&rs, &lee, &with_receipt(&body, &first["receipt"]));
    assert_eq!(v, first);
    assert_eq!(v["flags"], json!([]));
    let (registered_at, received_at, phone_clock, in_date): (i64, i64, bool, String) =
        rs.read(|c| {
            c.query_row(
                "SELECT registered_at, received_at, flag_phone_clock, in_date
                 FROM batches WHERE batch_id = ?1",
                [batch_n(1)],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
        });
    assert_eq!((registered_at, received_at), (long_ago, T0));
    assert!(!phone_clock);
    assert_eq!(in_date, "2026-11-14");
}

#[test]
fn one_changed_field_makes_it_a_new_registration() {
    let (ts, kim) = start();
    let whats = ["note", "display", "place_id", "flags", "sig", "v"];
    let firsts: Vec<(Value, Value)> = (1..=whats.len() as u32)
        .map(|i| registered(&ts, &kim, i))
        .collect();
    let (rs, lee) = restored(&ts);
    rs.work_today("이시험", "창동");
    let nobody = nobody_key(&rs, "김시험", "0420");
    let dasan = seed::place_id(&rs, "다산");

    for (what, (body, first)) in whats.into_iter().zip(&firsts) {
        let batch_id = body["batch_id"].as_str().unwrap();
        let mut sent = with_receipt(body, &first["receipt"]);
        change(&mut sent, what, dasan);
        // 새 등록이라 사람 없는 열쇠는 안 돼요.
        assert_err(&post(&rs, &nobody, &sent), 403, "need_person");
        assert_eq!(rows_of(&rs, batch_id), (0, 0), "{what}");
        // 보낸 사람(`이시험`, 오늘 `창동` 근무)의 새 등록으로 들어가요.
        let v = ok(&rs, &lee, &sent);
        assert_eq!(v["registered_by"], "창동 이시험", "{what}");
        assert_eq!(v["receipt"]["name"], "이시험", "{what}");
        assert_ne!(v["receipt"]["sig"], first["receipt"]["sig"], "{what}");
        let name: String = one(
            &rs,
            "SELECT reg_name FROM batches WHERE batch_id = ?1",
            &[&batch_id],
        );
        assert_eq!(name, "이시험", "{what}");
    }
}

#[test]
fn receipt_skips_number_and_carrier_rules_but_not_blocked() {
    let (ts, kim) = start();
    let (body1, first1) = registered(&ts, &kim, 1);
    let (body2, first2) = registered(&ts, &kim, 2);
    assert_eq!(body1["units"][0]["carrier"], "SKT");
    let (rs, lee) = restored(&ts);
    rs.write(|tx| settings::set_json(tx, "carriers", &json!(["KT", "LG U+", "자급제"])))
        .unwrap();
    rs.state.settings.reload_sync(&rs.state.db).unwrap();
    // 새 등록이면 이제 `SKT`는 안 받아요.
    rs.work_today("이시험", "창동");
    let fresh = batch(&batch_n(9), supplier(&rs), vec![unit_auto(&number_n(9))]);
    assert_err(&post(&rs, &lee, &fresh), 400, "bad_carrier");

    let v = ok(&rs, &lee, &with_receipt(&body1, &first1["receipt"]));
    assert_eq!(v, first1);
    let carrier: String = one(
        &rs,
        "SELECT carrier FROM units WHERE batch_id = ?1",
        &[&batch_n(1)],
    );
    assert_eq!(carrier, "SKT");

    // 그사이 같은 번호가 다른 묶음으로 들어와 있으면 막혀요.
    let n2 = number_n(2);
    seed::batch(
        &rs,
        "창동",
        "stock",
        &[("samsung", n2.as_str(), None)],
        "2026-12-01",
    );
    let r = post(&rs, &lee, &with_receipt(&body2, &first2["receipt"]));
    assert_blocked(&r, "samsung", &n2);
    assert_eq!(rows_of(&rs, &batch_n(2)), (0, 0));
}

#[test]
fn receipt_with_unused_supplier_and_place_is_accepted() {
    let (ts, kim) = start();
    let (body, first) = registered(&ts, &kim, 1);
    let (rs, lee) = restored(&ts);
    let sid = supplier(&rs);
    let changdong = seed::place_id(&rs, "창동");
    // 같은 번호로 옮겨 왔어요.
    assert_eq!(sid, supplier(&ts));
    assert_eq!(changdong, seed::place_id(&ts, "창동"));
    rs.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET active = 0 WHERE supplier_id = ?1",
            [sid],
        )?;
        tx.execute(
            "UPDATE places SET active = 0 WHERE place_id = ?1",
            [changdong],
        )
    })
    .unwrap();

    let v = ok(&rs, &lee, &with_receipt(&body, &first["receipt"]));
    assert_eq!(v, first);
    let (s, p, payment): (Option<i64>, i64, Option<String>) = rs.read(|c| {
        c.query_row(
            "SELECT supplier_id, place_id, payment FROM batches WHERE batch_id = ?1",
            [batch_n(1)],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (s, p, payment.as_deref()),
        (Some(sid), changdong, Some("여신"))
    );
}

#[test]
fn receipt_with_unknown_supplier_goes_in_without_supplier() {
    let (ts, kim) = start();
    // 옛 백업이라 아래에서 새로 만든 거래처를 몰라요.
    let (rs, lee) = restored(&ts);
    let newer = seed::supplier(&ts, "가시험거래처", None);
    let body = batch(&batch_n(1), newer, vec![unit_auto(&number_n(1))]);
    let first = ok(&ts, &kim, &body);

    let v = ok(&rs, &lee, &with_receipt(&body, &first["receipt"]));
    assert_eq!(v, first);
    let (s, name, payment): (Option<i64>, Option<String>, Option<String>) = rs.read(|c| {
        c.query_row(
            "SELECT supplier_id, supplier_name, payment FROM batches WHERE batch_id = ?1",
            [batch_n(1)],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!((s, name, payment), (None, None, None));
    // 다른 거래처 줄에 붙지 않아요.
    let attached: i64 = one(
        &rs,
        "SELECT COUNT(*) FROM batches WHERE supplier_id IS NOT NULL",
        &[],
    );
    assert_eq!(attached, 0);
}

#[test]
fn receipt_with_unknown_place_is_400_field_place_id() {
    let ts = TestServer::start();
    // 옛 백업이라 아래에서 새로 만든 위치를 몰라요.
    let (rs, lee) = restored(&ts);
    let newer = seed::place(&ts, "가시험위치", 5);
    let park = ts.login("박시험", "735190");
    let body = with(
        batch(&batch_n(1), supplier(&ts), vec![unit_auto(&number_n(1))]),
        "place_id",
        json!(newer),
    );
    let first = ok(&ts, &park, &body);
    assert_eq!(first["receipt"]["role"], "office");
    assert_eq!(first["receipt"]["place_id"], newer);

    let r = post(&rs, &lee, &with_receipt(&body, &first["receipt"]));
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "place_id");
    assert_eq!(rows_of(&rs, &batch_n(1)), (0, 0));
}

#[test]
fn receipt_unknown_seen_place_is_ignored() {
    let (ts, kim) = start();
    // 옛 백업이라 아래에서 새로 만든 위치를 몰라요.
    let (rs, lee) = restored(&ts);
    let newer = seed::place(&ts, "가시험위치", 5);
    let body = with(
        batch(&batch_n(1), supplier(&ts), vec![unit_auto(&number_n(1))]),
        "seen_place_id",
        json!(newer),
    );
    let first = ok(&ts, &kim, &body);
    let kept: Option<i64> = one(
        &ts,
        "SELECT seen_place_id FROM batches WHERE batch_id = ?1",
        &[&batch_n(1)],
    );
    assert_eq!(kept, Some(newer));

    let v = ok(&rs, &lee, &with_receipt(&body, &first["receipt"]));
    assert_eq!(v, first);
    let stored: Option<i64> = one(
        &rs,
        "SELECT seen_place_id FROM batches WHERE batch_id = ?1",
        &[&batch_n(1)],
    );
    assert_eq!(stored, None);
}

#[test]
fn test_batch_receipt_stays_test() {
    let ts = TestServer::start();
    ts.work_today("테스트", "창동");
    ts.work_today("김시험", "창동");
    let tester = ts.login("테스트", "2468");
    let kim = ts.login("김시험", "0420");
    let n1 = number_n(1);
    let test_body = batch(&batch_n(1), supplier(&ts), vec![unit_auto(&n1)]);
    let test_first = ok(&ts, &tester, &test_body);
    assert_eq!(test_first["receipt"]["flags"], json!(["test"]));
    // 원래 서버에서는 시험 묶음의 번호가 막지 않아서 같은 번호로 보통 묶음이 들어가요.
    let plain_body = batch(&batch_n(2), supplier(&ts), vec![unit_auto(&n1)]);
    let plain_first = ok(&ts, &kim, &plain_body);
    assert_eq!(plain_first["receipt"]["flags"], json!([]));

    let (rs, lee) = restored(&ts);
    let live = seed::batch(
        &rs,
        "창동",
        "stock",
        &[("samsung", n1.as_str(), None)],
        "2026-12-01",
    );
    let v = ok(&rs, &lee, &with_receipt(&test_body, &test_first["receipt"]));
    assert_eq!(v, test_first);
    let batch_test: i64 = one(
        &rs,
        "SELECT test FROM batches WHERE batch_id = ?1",
        &[&batch_n(1)],
    );
    let unit_tests: Vec<i64> = rs.read(|c| {
        let mut stmt = c
            .prepare("SELECT test FROM units WHERE batch_id = ?1")
            .unwrap();
        let rows = stmt.query_map([batch_n(1)], |r| r.get(0)).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    });
    assert_eq!((batch_test, unit_tests), (1, vec![1]));
    // 살아 있는 줄은 그대로예요.
    let (state, test): (String, i64) = rs.read(|c| {
        c.query_row(
            "SELECT state, test FROM units WHERE batch_id = ?1",
            [&live],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((state.as_str(), test), ("stock", 0));

    // `test`가 없는 영수증은 살아 있는 번호에 막혀요.
    let r = post(
        &rs,
        &lee,
        &with_receipt(&plain_body, &plain_first["receipt"]),
    );
    assert_blocked(&r, "samsung", &n1);
    assert_eq!(rows_of(&rs, &batch_n(2)), (0, 0));
}

#[test]
fn receipt_rechecks_live_numbers_even_if_rules_now_reject_it() {
    let ts = TestServer::start();
    let (rs, lee) = restored(&ts);
    let sn = "TESTSN000012";
    let live = seed::batch(&rs, "창동", "stock", &[("apple", sn, None)], "2026-12-01");
    let body = batch(&batch_n(1), supplier(&rs), vec![unit_manual(sn)]);
    // 오늘 규칙으로는 손입력이 안 되는 번호예요(새 등록이면 400 `bad_number`).
    rs.work_today("이시험", "창동");
    assert_err(&post(&rs, &lee, &body), 400, "bad_number");

    let f = ReceiptFields {
        batch_id: batch_n(1),
        name: "김시험".to_string(),
        gen: FAKE_GEN.to_string(),
        role: "staff".to_string(),
        display: "다산 김시험 · 창동".to_string(),
        registered_at: T0,
        place_id: seed::place_id(&rs, "창동"),
        flags: Vec::new(),
        content_hash: content_hash(&body),
    };
    let sig = sign(&rs.state.settings.receipt_key(), &f);
    let r = post(&rs, &lee, &with_receipt(&body, &to_json(&f, &sig)));
    assert_blocked(&r, "apple", sn);
    assert_eq!(
        r.json()["error"]["units"][0]["where"],
        json!({"state": "stock", "place_name": "창동", "in_date": "2026-12-01"})
    );
    assert_eq!(rows_of(&rs, &batch_n(1)), (0, 0));
    assert_eq!(rows_of(&rs, &live), (1, 1));
}

#[test]
fn epoch_header_follows_settings() {
    let (ts, kim) = start();
    let hello_epoch = |ts: &TestServer| -> String {
        let r = ts.http().get("/api/v1/hello");
        assert_eq!(r.status, 200, "{}", r.code());
        r.json()["epoch"].as_str().unwrap().to_string()
    };
    // 성공·실패 가리지 않고 모든 답의 머리글이 같아요.
    let assert_all = |ts: &TestServer, token: &str, epoch: &str| {
        let answers = [
            ts.http().get("/api/v1/hello"),
            ts.http().with_token(token).get("/api/v1/me"),
            ts.http().get("/api/v1/me"),
            ts.http()
                .with_version(None)
                .with_token(token)
                .get("/api/v1/me"),
            ts.http().get("/api/v1/no-such-path"),
            ts.http().with_token(token).post(BATCHES, &json!({})),
        ];
        let statuses: Vec<u16> = answers.iter().map(|r| r.status).collect();
        assert_eq!(statuses, vec![200, 200, 401, 403, 404, 400]);
        for r in &answers {
            assert_eq!(
                r.header("x-gp-epoch").as_deref(),
                Some(epoch),
                "{}",
                r.status
            );
        }
    };
    let epoch = hello_epoch(&ts);
    assert_eq!(epoch.len(), 32);
    assert_all(&ts, &kim, &epoch);

    let rotated = ts.run(rotate_epoch(&ts.state)).unwrap();
    assert_ne!(rotated, epoch);
    assert_eq!(hello_epoch(&ts), rotated);
    // 앱 열쇠는 그대로 돼요(`GET me` 200도 `assert_all` 안에 있어요).
    assert_all(&ts, &kim, &rotated);

    let (rs, lee) = restored(&ts);
    let restored_epoch = hello_epoch(&rs);
    assert_ne!(restored_epoch, rotated);
    assert_all(&rs, &lee, &restored_epoch);
}

#[test]
fn verify_unit_cases() {
    let key = [b'k'; 32];
    let body = batch(&batch_n(1), 4, vec![unit_auto(&number_n(1))]);
    let f = ReceiptFields {
        batch_id: batch_n(1),
        name: "김시험".to_string(),
        gen: FAKE_GEN.to_string(),
        role: "staff".to_string(),
        display: "다산 김시험 · 창동".to_string(),
        registered_at: T0,
        place_id: 3,
        flags: vec!["no_attendance".to_string(), "phone_clock".to_string()],
        content_hash: content_hash(&body),
    };
    let good = with_receipt(&body, &to_json(&f, &sign(&key, &f)));
    assert_eq!(verify(&key, &good), Some(f.clone()));
    // 다른 열쇠로 만든 서명은 안 맞아요.
    assert_eq!(verify(&[b'j'; 32], &good), None);

    let receipt_with = |k: &str, x: Value| {
        let mut sent = good.clone();
        sent["receipt"][k] = x;
        sent
    };
    let sig = good["receipt"]["sig"].as_str().unwrap();
    // 영수증의 묶음 번호가 본문과 다르면(해시·서명이 맞아도) 안 돼요.
    let other = ReceiptFields {
        batch_id: batch_n(2),
        ..f.clone()
    };
    let other_batch = with_receipt(&body, &to_json(&other, &sign(&key, &other)));
    let mut no_v = good.clone();
    no_v["receipt"].as_object_mut().unwrap().remove("v");
    let cases = [
        ("receipt: null", with(good.clone(), "receipt", Value::Null)),
        ("receipt 없음", body.clone()),
        ("receipt: \"x\"", with(good.clone(), "receipt", json!("x"))),
        ("flags: \"a\"", receipt_with("flags", json!("a"))),
        ("flags: [1]", receipt_with("flags", json!([1]))),
        ("sig 63자", receipt_with("sig", json!(&sig[..63]))),
        ("sig 대문자", receipt_with("sig", json!(sig.to_uppercase()))),
        ("v: 2", receipt_with("v", json!(2))),
        ("v 없음", no_v),
        (
            "registered_at 글",
            receipt_with("registered_at", json!(T0.to_string())),
        ),
        (
            "본문의 note",
            with(good.clone(), "note", json!("바뀐 비고")),
        ),
        ("다른 묶음 번호", other_batch),
    ];
    for (what, sent) in cases {
        assert_eq!(verify(&key, &sent), None, "{what}");
    }
}
