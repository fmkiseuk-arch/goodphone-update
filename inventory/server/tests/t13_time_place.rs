//! 등록의 시각·위치·출근 규칙(약속 2-5의 표) 시험: 폰 시계 고치기, 늦게 도착한 묶음, 근무 위치와 표시
//! (`place_guess`·`place_changed`·`no_attendance`·`phone_clock`), 입구가 안 될 때의 같은 날 값, 묶음 열쇠의
//! 2시간. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::door::fake::FakeMode;
use goodphone_server::testkit::body::{batch, unit_auto};
use goodphone_server::testkit::{seed, Opts, Resp, TestServer, T0};
use rusqlite::types::FromSql;
use rusqlite::ToSql;
use serde_json::{json, Value};

const BATCHES: &str = "/api/v1/batches";
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
/// 2026-12-05 00:00(한국): `T0` 다음 한국 날짜가 시작하는 때.
const NEXT_DAY: i64 = 1_796_396_400_000;
/// 2026-12-04 02:00(한국).
const TWO_AM: i64 = 1_796_317_200_000;
const TODAY: &str = "2026-12-04";
const NO_STORE: &str = "출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요";

/// `i`번째 지어낸 묶음 번호(UUID v4 꼴).
fn batch_n(i: u32) -> String {
    format!("13131313-1313-4313-8313-{i:012}")
}

/// 묶음 `i`: 지어낸 갤럭시 한 대(번호도 `i`로 지어내요), 폰의 [등록] 시각 `registered_at`.
fn body_at(ts: &TestServer, i: u32, registered_at: i64) -> Value {
    let sid = seed::supplier_id(ts, "시험거래처");
    let mut b = batch(&batch_n(i), sid, vec![unit_auto(&format!("{i:07}"))]);
    b["registered_at"] = json!(registered_at);
    b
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

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

fn me(ts: &TestServer, token: &str) -> Resp {
    ts.http().with_token(token).get("/api/v1/me")
}

/// 한 줄 한 칸을 읽어요.
fn one<T: FromSql>(ts: &TestServer, sql: &str, p: &[&dyn ToSql]) -> T {
    ts.read(|c| c.query_row(sql, p, |r| r.get(0)))
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

fn batch_rows(ts: &TestServer, batch_id: &str) -> i64 {
    one(
        ts,
        "SELECT COUNT(*) FROM batches WHERE batch_id = ?1",
        &[&batch_id],
    )
}

/// 묶음의 표시 칸: (`place_guess`, `place_changed`, `no_attendance`, `phone_clock`).
fn flag_cols(ts: &TestServer, batch_id: &str) -> (bool, bool, bool, bool) {
    ts.read(|c| {
        c.query_row(
            "SELECT flag_place_guess, flag_place_changed, flag_no_attendance, flag_phone_clock
             FROM batches WHERE batch_id = ?1",
            [batch_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
    })
    .unwrap_or_else(|e| panic!("{batch_id}: {e}"))
}

fn place(ts: &TestServer, name: &str) -> i64 {
    seed::place_id(ts, name)
}

fn place_json(ts: &TestServer, name: &str) -> Value {
    json!({"place_id": place(ts, name), "name": name})
}

/// 위치를 안 쓰는 것으로 바꿔요.
fn deactivate(ts: &TestServer, place_id: i64) {
    ts.write(|tx| {
        tx.execute(
            "UPDATE places SET active = 0 WHERE place_id = ?1",
            [place_id],
        )
    })
    .unwrap();
}

/// 기본 세상 + `김시험`이 오늘 `창동`에 출근 + `김시험`의 열쇠.
fn start() -> (TestServer, String) {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let t = ts.login("김시험", "0420");
    (ts, t)
}

/// `INSTALL_A`에서 그 사람으로 로그인한 뒤 공용 폰으로 바꿔요.
fn shared_phone(ts: &TestServer, name: &str, pin: &str) {
    let r = ts.login_on(INSTALL_A, name, pin, None);
    assert_eq!(r.status, 200, "{}", r.code());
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
}

/// 공용 폰(`INSTALL_A`)에서 그 묶음의 묶음 열쇠를 받아요.
fn batch_key(ts: &TestServer, name: &str, pin: &str, batch_id: &str) -> String {
    let r = ts.login_on(INSTALL_A, name, pin, Some(batch_id));
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()["token"].as_str().unwrap().to_string()
}

#[test]
fn offset_corrects_registered_at() {
    let (ts, t) = start();
    assert_eq!(ts.state.clock.now_ms(), 1_796_360_703_000);
    let b = with(
        body_at(&ts, 1, 1_796_360_700_000),
        "clock_offset_ms",
        json!(-1200),
    );
    let v = ok(&ts, &t, &b);
    assert_eq!(v["registered_at"], 1_796_360_698_800i64);
    assert_eq!(v["receipt"]["registered_at"], 1_796_360_698_800i64);
    assert_eq!(v["flags"], json!([]));
    let (registered, phone, offset, received): (i64, i64, i64, i64) = ts.read(|c| {
        c.query_row(
            "SELECT registered_at, phone_registered_at, clock_offset_ms, received_at
             FROM batches WHERE batch_id = ?1",
            [batch_n(1)],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (registered, phone, offset, received),
        (1_796_360_698_800, 1_796_360_700_000, -1200, T0)
    );
}

#[test]
fn in_date_is_korea_date_of_t() {
    let ts = TestServer::start_with(Opts {
        now_ms: 1_796_396_401_000,
        ..Opts::default()
    });
    ts.work_today("김시험", "창동");
    let t = ts.login("김시험", "0420");
    let v = ok(&ts, &t, &body_at(&ts, 1, 1_796_396_399_000));
    assert_eq!(v["registered_at"], 1_796_396_399_000i64);
    assert_eq!(v["in_date"], "2026-12-04");
    let in_date: String = one(
        &ts,
        "SELECT in_date FROM batches WHERE batch_id = ?1",
        &[&batch_n(1)],
    );
    assert_eq!(in_date, "2026-12-04");
}

#[test]
fn phone_clock_flag_cases() {
    let (ts, t) = start();
    // 폰 시각이 6분 앞서면 받은 때로 고쳐요.
    let v = ok(&ts, &t, &body_at(&ts, 1, T0 + 6 * MINUTE));
    assert_eq!(v["registered_at"], T0);
    assert_eq!(v["flags"], json!(["phone_clock"]));
    assert_eq!(v["receipt"]["flags"], json!(["phone_clock"]));
    assert_eq!(flag_cols(&ts, &batch_n(1)), (false, false, false, true));
    // 16일 전이어도 받은 때로 고쳐요.
    let v = ok(&ts, &t, &body_at(&ts, 2, T0 - 16 * DAY));
    assert_eq!(v["registered_at"], T0);
    assert_eq!(v["in_date"], TODAY);
    assert_eq!(v["flags"], json!(["phone_clock"]));
    // 차이가 6분이면 표시하지만 시각은 고친 값 그대로예요.
    let b = with(body_at(&ts, 3, T0), "clock_offset_ms", json!(-6 * MINUTE));
    let v = ok(&ts, &t, &b);
    assert_eq!(v["registered_at"], T0 - 6 * MINUTE);
    assert_eq!(v["flags"], json!(["phone_clock"]));
    assert_eq!(flag_cols(&ts, &batch_n(3)), (false, false, false, true));
}

#[test]
fn on_time_without_attendance_is_not_working() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    let b = body_at(&ts, 1, T0);
    assert_err(&post(&ts, &t, &b), 409, "not_working");
    assert_eq!(batch_rows(&ts, &batch_n(1)), 0);
    ts.work_today("김시험", "창동");
    let v = ok(&ts, &t, &b);
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!([]));
}

#[test]
fn late_batch_asks_today_at_t() {
    let ts = TestServer::start();
    ts.door.clock_in("김시험", TODAY, Some("창동"));
    let t = ts.login("김시험", "0420");
    ts.clock.set(NEXT_DAY + 10 * HOUR);
    let v = ok(&ts, &t, &body_at(&ts, 1, T0));
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!([]));
    assert_eq!(v["registered_at"], T0);
    assert_eq!(v["in_date"], TODAY);
    assert_eq!(v["registered_by"], "다산 김시험 · 창동");
    let last = ts
        .door
        .seen()
        .into_iter()
        .rev()
        .find(|s| s.op == "today")
        .unwrap();
    assert_eq!(last.fields["at"], T0);
    assert_eq!(last.fields["names"], json!(["김시험"]));
}

#[test]
fn late_batch_five_am_rule() {
    let ts = TestServer::start_with(Opts {
        now_ms: TWO_AM + 8 * HOUR,
        ..Opts::default()
    });
    ts.door.clock_in("김시험", "2026-12-03", Some("창동"));
    let t = ts.login("김시험", "0420");
    // 새벽 2시의 묶음: 어제 출근하고 퇴근을 안 찍은 근무예요.
    let v = ok(&ts, &t, &body_at(&ts, 1, TWO_AM));
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!([]));
    assert_eq!(v["in_date"], TODAY);
    // 새벽 5시의 묶음: 출근 기록이 없어요(소속의 위치로 받고 표시해요).
    let v = ok(&ts, &t, &body_at(&ts, 2, TWO_AM + 3 * HOUR));
    assert_eq!(v["place"], place_json(&ts, "다산"));
    assert_eq!(v["flags"], json!(["no_attendance"]));
}

#[test]
fn late_without_attendance_is_accepted_with_flag() {
    let ts = TestServer::start();
    let t = ts.login("김시험", "0420");
    ts.clock.set(T0 + HOUR);
    let changdong = place(&ts, "창동");
    let main = place(&ts, "본점");

    let b = with(body_at(&ts, 1, T0), "seen_place_id", json!(changdong));
    let v = ok(&ts, &t, &b);
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!(["no_attendance"]));
    assert_eq!(flag_cols(&ts, &batch_n(1)), (false, false, true, false));

    let v = ok(&ts, &t, &body_at(&ts, 2, T0));
    assert_eq!(v["place"], place_json(&ts, "다산"));
    assert_eq!(v["flags"], json!(["no_attendance"]));

    let mut b = with(body_at(&ts, 3, T0), "place_id", json!(main));
    b["place_reason"] = json!("본점에서 받았어요");
    let v = ok(&ts, &t, &b);
    assert_eq!(v["place"], place_json(&ts, "본점"));
    assert_eq!(v["flags"], json!(["no_attendance", "place_changed"]));
    assert_eq!(
        v["receipt"]["flags"],
        json!(["no_attendance", "place_changed"])
    );
    assert_eq!(flag_cols(&ts, &batch_n(3)), (false, true, true, false));
}

#[test]
fn guess_flag_when_clock_in_store_is_empty() {
    let ts = TestServer::start();
    ts.door.clock_in("김시험", TODAY, None);
    let t = ts.login("김시험", "0420");
    let v = ok(&ts, &t, &body_at(&ts, 1, T0));
    assert_eq!(v["place"], place_json(&ts, "다산"));
    assert_eq!(v["flags"], json!(["place_guess"]));
    assert_eq!(flag_cols(&ts, &batch_n(1)), (true, false, false, false));
}

#[test]
fn place_changed_needs_reason() {
    let (ts, t) = start();
    let dasan = place(&ts, "다산");
    let changdong = place(&ts, "창동");

    let b = with(body_at(&ts, 1, T0), "place_id", json!(dasan));
    let r = post(&ts, &t, &b);
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "place_reason");
    assert_eq!(batch_rows(&ts, &batch_n(1)), 0);

    let v = ok(&ts, &t, &with(b, "place_reason", json!("다산 박스예요")));
    assert_eq!(v["place"], place_json(&ts, "다산"));
    assert_eq!(v["flags"], json!(["place_changed"]));
    let reason: String = one(
        &ts,
        "SELECT place_reason FROM batches WHERE batch_id = ?1",
        &[&batch_n(1)],
    );
    assert_eq!(reason, "다산 박스예요");
    assert_eq!(flag_cols(&ts, &batch_n(1)), (false, true, false, false));

    // 고른 위치가 근무 위치와 같으면 표시하지 않아요.
    let mut b = with(body_at(&ts, 2, T0), "place_id", json!(changdong));
    b["place_reason"] = json!("창동 박스예요");
    let v = ok(&ts, &t, &b);
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!([]));
}

#[test]
fn unmapped_store_paths() {
    let ts = TestServer::start();
    ts.work_today("김시험", "신규점");
    let t = ts.login("김시험", "0420");
    let dasan = place(&ts, "다산");
    let changdong = place(&ts, "창동");

    let r = post(&ts, &t, &body_at(&ts, 1, T0));
    assert_err(&r, 409, "place_unmapped");
    let e = &r.json()["error"];
    assert_eq!(e["store"], "신규점");
    assert!(e["message"].as_str().unwrap().contains("'신규점'"));
    assert_eq!(batch_rows(&ts, &batch_n(1)), 0);

    // 위치를 골라 같은 묶음 번호로 다시 보내요.
    let mut b = with(body_at(&ts, 1, T0), "place_id", json!(dasan));
    b["place_reason"] = json!("신규점 박스를 다산에 둬요");
    let v = ok(&ts, &t, &b);
    assert_eq!(v["place"], place_json(&ts, "다산"));
    assert_eq!(v["flags"], json!(["place_changed"]));

    // 늦게 도착한 묶음이면 폰이 알던 위치로 받아요.
    ts.clock.set(T0 + HOUR);
    let b = with(body_at(&ts, 2, T0), "seen_place_id", json!(changdong));
    let v = ok(&ts, &t, &b);
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!(["place_guess"]));
    assert_eq!(flag_cols(&ts, &batch_n(2)), (true, false, false, false));

    // 짝이 안 쓰는 위치를 가리키면 짝이 없는 것과 같아요.
    let main = place(&ts, "본점");
    deactivate(&ts, main);
    seed::alias(&ts, "신규점", main);
    let r = post(&ts, &t, &body_at(&ts, 3, T0 + HOUR));
    assert_err(&r, 409, "place_unmapped");
    assert_eq!(r.json()["error"]["store"], "신규점");
}

#[test]
fn unmapped_without_any_store_has_null_store() {
    let ts = TestServer::start();
    ts.door.add_person("이시험", Some("1357"), None);
    let t = ts.login("이시험", "1357");
    ts.clock.set(T0 + HOUR);
    let r = post(&ts, &t, &body_at(&ts, 1, T0));
    assert_err(&r, 409, "place_unmapped");
    let e = &r.json()["error"];
    assert_eq!(e["store"], Value::Null);
    assert_eq!(e["message"], NO_STORE);
    assert_eq!(batch_rows(&ts, &batch_n(1)), 0);
}

#[test]
fn unknown_seen_place_id_is_ignored() {
    let (ts, t) = start();
    let missing = (1i64..)
        .find(|id| {
            one::<i64>(
                &ts,
                "SELECT COUNT(*) FROM places WHERE place_id = ?1",
                &[id],
            ) == 0
        })
        .unwrap();
    let main = place(&ts, "본점");
    deactivate(&ts, main);
    for (i, seen) in [(1, missing), (2, main)] {
        let v = ok(
            &ts,
            &t,
            &with(body_at(&ts, i, T0), "seen_place_id", json!(seen)),
        );
        assert_eq!(v["place"], place_json(&ts, "창동"));
        let stored: Option<i64> = one(
            &ts,
            "SELECT seen_place_id FROM batches WHERE batch_id = ?1",
            &[&batch_n(i)],
        );
        assert_eq!(stored, None);
    }
    // 늦게 도착했고 출근 기록이 없을 때도 없는 값처럼 봐요(소속의 위치로 받아요).
    ts.door.clear_work("김시험", TODAY);
    ts.clock.set(T0 + HOUR);
    for (i, seen) in [(3, missing), (4, main)] {
        let v = ok(
            &ts,
            &t,
            &with(body_at(&ts, i, T0), "seen_place_id", json!(seen)),
        );
        assert_eq!(v["place"], place_json(&ts, "다산"));
        assert_eq!(v["flags"], json!(["no_attendance"]));
    }
}

#[test]
fn garbage_today_at_register_uses_same_day_value() {
    let (ts, t) = start();
    assert_eq!(me(&ts, &t).status, 200);
    ts.door.set_op_mode(
        "today",
        FakeMode::Raw(json!({"ok": true, "now": T0, "people": []})),
    );
    let v = ok(&ts, &t, &body_at(&ts, 1, T0));
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!([]));
    // 엉터리 답으로 열쇠를 끊지 않았어요.
    let r = me(&ts, &t);
    assert_eq!(r.status, 200, "{}", r.code());
}

#[test]
fn huge_times_are_phone_clock_not_500() {
    let (ts, t) = start();
    let v = ok(&ts, &t, &body_at(&ts, 1, i64::MAX));
    assert_eq!(v["flags"], json!(["phone_clock"]));
    assert_eq!(v["registered_at"], T0);
    let phone: i64 = one(
        &ts,
        "SELECT phone_registered_at FROM batches WHERE batch_id = ?1",
        &[&batch_n(1)],
    );
    assert_eq!(phone, i64::MAX);

    let b = with(body_at(&ts, 2, T0), "clock_offset_ms", json!(i64::MIN));
    let v = ok(&ts, &t, &b);
    assert_eq!(v["flags"], json!(["phone_clock"]));
    assert_eq!(v["registered_at"], T0);
}

#[test]
fn door_down_uses_same_day_value() {
    let (ts, t) = start();
    assert_eq!(me(&ts, &t).status, 200);
    ts.door.set_mode(FakeMode::NoAnswer);
    let v = ok(&ts, &t, &body_at(&ts, 1, T0));
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!([]));
    assert_eq!(v["registered_by"], "다산 김시험 · 창동");

    // 남긴 값이 '출근 전'이면 409가 아니라 503이에요(그 뒤에 출근을 찍었을 수 있어요).
    ts.write(|tx| {
        tx.execute(
            "UPDATE today_seen SET working = 0, work_store = NULL WHERE name = '김시험'",
            [],
        )
    })
    .unwrap();
    assert_err(&post(&ts, &t, &body_at(&ts, 2, T0)), 503, "attendance_down");

    // 남긴 값이 없으면 503이에요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE today_seen SET deleted = 1 WHERE name = '김시험'",
            [],
        )
    })
    .unwrap();
    assert_err(&post(&ts, &t, &body_at(&ts, 3, T0)), 503, "attendance_down");
    assert_eq!(batch_rows(&ts, &batch_n(2)), 0);
    assert_eq!(batch_rows(&ts, &batch_n(3)), 0);

    // 한국 날짜가 바뀐 뒤에는 그 날짜의 남긴 값이 없어서 503이에요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE today_seen SET deleted = 0, working = 1, work_store = '창동'
             WHERE name = '김시험'",
            [],
        )
    })
    .unwrap();
    ts.clock.set(NEXT_DAY + HOUR);
    assert_err(
        &post(&ts, &t, &body_at(&ts, 4, NEXT_DAY + HOUR)),
        503,
        "attendance_down",
    );
    // 늦게 도착한 묶음은 그 시각의 한국 날짜의 남긴 값을 써요.
    let v = ok(&ts, &t, &body_at(&ts, 5, T0));
    assert_eq!(v["place"], place_json(&ts, "창동"));
    assert_eq!(v["flags"], json!([]));
}

#[test]
fn today_seen_survives_restart() {
    let (ts, t) = start();
    assert_eq!(me(&ts, &t).status, 200);
    let ts = ts.restart();
    ts.door.set_mode(FakeMode::NoAnswer);
    let v = ok(&ts, &t, &body_at(&ts, 1, T0));
    assert_eq!(v["place"], place_json(&ts, "창동"));
}

#[test]
fn office_is_accepted_when_door_is_down() {
    let ts = TestServer::start();
    let office = ts.login("박시험", "735190");
    ts.door.set_mode(FakeMode::NoAnswer);
    let dasan = place(&ts, "다산");
    let v = ok(
        &ts,
        &office,
        &with(body_at(&ts, 1, T0), "place_id", json!(dasan)),
    );
    assert_eq!(v["place"], place_json(&ts, "다산"));
    assert_eq!(v["flags"], json!([]));
    assert_eq!(v["receipt"]["role"], "office");
}

#[test]
fn gen_change_at_register_cuts_the_key() {
    let (ts, t) = start();
    ts.door.set_pin("김시험", "735190");
    assert_err(&post(&ts, &t, &body_at(&ts, 1, T0)), 401, "unauthorized");
    assert_err(&me(&ts, &t), 401, "unauthorized");
    assert_eq!(batch_rows(&ts, &batch_n(1)), 0);

    ts.work_today("이시험", "창동");
    let lee = ts.login("이시험", "1357");
    ts.door.remove_person("이시험");
    assert_err(&post(&ts, &lee, &body_at(&ts, 2, T0)), 401, "unauthorized");
    assert_err(&me(&ts, &lee), 401, "unauthorized");
    assert_eq!(batch_rows(&ts, &batch_n(2)), 0);
}

#[test]
fn door_not_active_at_register_is_503_and_enters_mode() {
    let (ts, t) = start();
    ts.door.set_op_mode("today", FakeMode::NotActive);
    assert_err(&post(&ts, &t, &body_at(&ts, 1, T0)), 503, "not_active");
    assert!(ts.state.mode.not_active());
    assert_eq!(batch_rows(&ts, &batch_n(1)), 0);
}

#[test]
fn batch_key_two_hour_rule() {
    let ts = TestServer::start();
    shared_phone(&ts, "김시험", "0420");
    let (x, y, z) = (batch_n(1), batch_n(2), batch_n(3));
    let kx = batch_key(&ts, "이시험", "1357", &x);
    let ky = batch_key(&ts, "이시험", "1357", &y);
    let kz = batch_key(&ts, "이시험", "1357", &z);
    ts.work_today("이시험", "창동");

    // ① 폰 시각이 3시간 앞서도 받은 때로 고쳐져 2시간 안이에요.
    let v = ok(&ts, &kz, &body_at(&ts, 3, T0 + 3 * HOUR));
    assert_eq!(v["flags"], json!(["phone_clock"]));
    assert_eq!(v["registered_at"], T0);

    // ② 정확히 2시간은 되고, 그보다 1ms 늦으면 입구에 묻기 전에 401이에요.
    ts.clock.set(T0 + 7_201_000);
    let v = ok(&ts, &kx, &body_at(&ts, 1, T0 + 7_200_000));
    assert_eq!(v["flags"], json!([]));
    let before = ts.door.count("today");
    let r = post(&ts, &ky, &body_at(&ts, 2, T0 + 7_200_001));
    assert_err(&r, 401, "unauthorized");
    assert!(r.json()["error"]["message"]
        .as_str()
        .unwrap()
        .contains("2시간"));
    assert_eq!(ts.door.count("today"), before);

    // ③ 늦게 도착해도 [등록] 시각이 2시간을 넘었으면 401이에요.
    ts.clock.set(T0 + 5 * HOUR);
    let r = post(&ts, &ky, &body_at(&ts, 2, T0 + 7_200_001));
    assert_err(&r, 401, "unauthorized");
    assert_eq!(ts.door.count("today"), before);
    assert_eq!(batch_rows(&ts, &y), 0);
}
