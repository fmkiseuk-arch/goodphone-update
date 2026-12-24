//! 앱 로그인 시험: 처음 폰은 내 폰, 둘째 폰은 대기표와 승인(예전 폰은 해제), 거절·해제·공용 폰, 묶음 열쇠의
//! 24시간, 기기 열쇠의 60일과 '마지막으로 쓴 때', `me`·`lists`·`logout`, 입구 답 바꾸기, 모양 검사,
//! 버전·열쇠·쓰기 멈춤의 차례, 비밀이 새지 않음. 시험 값은 모두 지어낸 것이에요.
//! 열쇠·대기표 글은 실패 글에도 찍히지 않게 `assert_eq!`로 견주지 않아요.

use goodphone_server::auth::devices;
use goodphone_server::auth::key::{self, Key, Person, Scope};
use goodphone_server::db::settings;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::door::DoorState;
use goodphone_server::events::{Actor, Role};
use goodphone_server::ids;
use goodphone_server::testkit::{self, seed, Resp, TestServer, T0};
use rusqlite::params;
use rusqlite::types::ValueRef;
use serde_json::{json, Value};

const MIN: i64 = 60 * 1000;
const HOUR: i64 = 60 * MIN;
const DAY: i64 = 24 * HOUR;
const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
const INSTALL_B: &str = "00000000-0000-4000-8000-00000000000b";
const INSTALL_C: &str = "00000000-0000-4000-8000-00000000000c";
const BATCH_1: &str = "11111111-1111-4111-8111-111111111111";
const PC_1: &str = "00000000-0000-4000-8000-0000000000c1";
const PC_2: &str = "00000000-0000-4000-8000-0000000000c2";
const TODAY: &str = "2026-12-04";
const WAIT_MESSAGE: &str = "관리자 승인을 기다리고 있어요";

// ---- 도우미 ----

fn assert_api_error(r: &Resp, status: u16, code: &str) {
    assert_eq!(r.status, status, "{code}");
    assert_eq!(r.code(), code);
}

fn now(ts: &TestServer) -> i64 {
    ts.state.clock.now_ms()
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

fn token_in(v: &Value, field: &str) -> String {
    v[field]
        .as_str()
        .unwrap_or_else(|| panic!("답에 {field} 칸이 없어요"))
        .to_string()
}

/// 그 설치 번호로 로그인해서 바로 `ok`이면 열쇠를 돌려줘요.
fn login_ok(ts: &TestServer, install_id: &str, name: &str, pin: &str) -> String {
    let r = ts.login_on(install_id, name, pin, None);
    assert_eq!(r.status, 200, "{name}: {}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "ok", "{name}");
    token_in(&v, "token")
}

/// 그 설치 번호로 로그인해서 `pending`이면 대기표를 돌려줘요.
fn login_pending(ts: &TestServer, install_id: &str, name: &str, pin: &str) -> String {
    let r = ts.login_on(install_id, name, pin, None);
    assert_eq!(r.status, 200, "{name}: {}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "pending", "{name}");
    assert_eq!(v["message"], WAIT_MESSAGE);
    let ticket = token_in(&v, "wait_ticket");
    assert!(ticket.starts_with("gw1_"), "대기표 앞머리가 달라요");
    ticket
}

fn me(ts: &TestServer, token: &str) -> Resp {
    ts.http().with_token(token).get("/api/v1/me")
}

fn wait(ts: &TestServer, ticket: &str) -> Resp {
    ts.http()
        .post("/api/v1/login/wait", &json!({ "wait_ticket": ticket }))
}

fn logout(ts: &TestServer, token: &str) -> Resp {
    ts.http()
        .with_token(token)
        .post("/api/v1/logout", &json!({}))
}

/// `login/wait`가 `{"status":"pending"}` 하나만 답했는지(답 전체는 찍지 않아요).
fn assert_pending(r: &Resp) {
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "pending");
    assert_eq!(v.as_object().map(|m| m.len()), Some(1), "칸이 더 있어요");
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

fn state_of(ts: &TestServer, device_id: i64) -> String {
    ts.read(|c| {
        c.query_row(
            "SELECT state FROM devices WHERE device_id = ?1",
            [device_id],
            |r| r.get(0),
        )
    })
    .unwrap()
}

fn person_of(ts: &TestServer, device_id: i64) -> Option<String> {
    ts.read(|c| {
        c.query_row(
            "SELECT person FROM devices WHERE device_id = ?1",
            [device_id],
            |r| r.get(0),
        )
    })
    .unwrap()
}

fn last_seen(ts: &TestServer, device_id: i64) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT last_seen_at FROM devices WHERE device_id = ?1",
            [device_id],
            |r| r.get(0),
        )
    })
    .unwrap()
}

/// 열쇠·대기표 줄의 (`last_used_at`, `expires_at`, `ended_why`).
fn session_of(ts: &TestServer, token: &str) -> (i64, i64, Option<String>) {
    let hash = ids::sha256_hex(token.as_bytes());
    ts.read(|c| {
        c.query_row(
            "SELECT last_used_at, expires_at, ended_why FROM sessions WHERE token_hash = ?1",
            [hash],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    })
    .unwrap_or_else(|e| panic!("열쇠 줄이 없어요: {e}"))
}

fn event_count(ts: &TestServer, kind: &str) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM events WHERE kind = ?1", [kind], |r| {
            r.get(0)
        })
    })
    .unwrap()
}

fn event_data(ts: &TestServer, kind: &str) -> Vec<Value> {
    ts.read(|c| {
        let mut stmt = c
            .prepare("SELECT data FROM events WHERE kind = ?1 ORDER BY event_id")
            .unwrap();
        let rows = stmt.query_map([kind], |r| r.get::<_, String>(0)).unwrap();
        rows.map(|text| serde_json::from_str(&text.unwrap()).unwrap())
            .collect()
    })
}

fn approve(ts: &TestServer, device_id: i64) -> Option<i64> {
    let at = now(ts);
    ts.write(|tx| devices::approve(tx, device_id, &admin(), at))
        .unwrap()
}

fn reject(ts: &TestServer, device_id: i64) {
    let at = now(ts);
    ts.write(|tx| devices::reject(tx, device_id, &admin(), at))
        .unwrap();
}

fn release(ts: &TestServer, device_id: i64) {
    let at = now(ts);
    ts.write(|tx| devices::release(tx, device_id, &admin(), at))
        .unwrap();
}

fn share(ts: &TestServer, device_id: i64) {
    let at = now(ts);
    ts.write(|tx| devices::share(tx, device_id, &admin(), at))
        .unwrap();
}

/// PC 브라우저 줄(1B가 만드는 것)을 흉내 내 넣고 번호를 돌려줘요.
fn insert_pc(ts: &TestServer, browser: &str, person: &str, state: &str) -> i64 {
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO devices(kind, install_id, person, state, shared, first_seen_at, last_seen_at)
             VALUES ('pc', ?1, ?2, ?3, 0, ?4, ?4)",
            params![browser, person, state, T0],
        )?;
        Ok::<_, rusqlite::Error>(tx.last_insert_rowid())
    })
    .unwrap()
}

/// 표의 모든 칸을 글로(NULL은 빼요).
fn cells(ts: &TestServer, table: &str) -> Vec<String> {
    ts.read(|c| {
        let mut stmt = c.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let n = stmt.column_count();
        let mut rows = stmt.query([]).unwrap();
        let mut out = Vec::new();
        while let Some(row) = rows.next().unwrap() {
            for i in 0..n {
                match row.get_ref(i).unwrap() {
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

fn is_hex32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// 객체의 칸 이름(정렬).
fn keys(v: &Value) -> Vec<String> {
    let mut keys: Vec<String> = v
        .as_object()
        .unwrap_or_else(|| panic!("객체가 아니에요"))
        .keys()
        .cloned()
        .collect();
    keys.sort();
    keys
}

/// 모든 깊이의 칸 이름 길(정렬, 겹침 없음).
fn key_paths(v: &Value) -> Vec<String> {
    fn walk(v: &Value, prefix: &str, out: &mut Vec<String>) {
        match v {
            Value::Object(m) => {
                for (k, x) in m {
                    let path = format!("{prefix}/{k}");
                    out.push(path.clone());
                    walk(x, &path, out);
                }
            }
            Value::Array(items) => {
                for x in items {
                    walk(x, &format!("{prefix}[]"), out);
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(v, "", &mut out);
    out.sort();
    out.dedup();
    out
}

fn set_setting(ts: &TestServer, key: &str, value: Value) {
    ts.write(|tx| settings::set_json(tx, key, &value)).unwrap();
    ts.state.settings.reload_sync(&ts.state.db).unwrap();
}

// ---- 폰 등록 ----

#[test]
fn first_phone_is_mine() {
    let ts = TestServer::start();
    let r = ts.http().post(
        "/api/v1/login",
        &json!({"name": "김시험", "pin": "0420", "install_id": INSTALL_A,
                "device_model": "SM-A000X", "batch_id": null}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "ok");
    let token = token_in(&v, "token");
    assert!(token.starts_with("gp1_"), "열쇠 앞머리가 달라요");
    assert_eq!(token.len(), 4 + 43);
    assert!(token[4..]
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
    assert_eq!(v["me"]["person"]["name"], "김시험");
    assert_eq!(v["me"]["device"]["shared"], false);
    assert_eq!(v["me"]["session"]["scope"], "device");

    let a = device_id_of(&ts, INSTALL_A);
    assert_eq!(v["me"]["device"]["device_id"], a);
    assert_eq!(state_of(&ts, a), "approved");
    assert_eq!(person_of(&ts, a).as_deref(), Some("김시험"));
    let (shared, model, first, approved_by): (bool, Option<String>, i64, Option<String>) = ts
        .read(|c| {
            c.query_row(
                "SELECT shared, model, first_seen_at, approved_by FROM devices WHERE device_id = ?1",
                [a],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
        })
        .unwrap();
    assert!(!shared);
    assert_eq!(model.as_deref(), Some("SM-A000X"));
    assert_eq!(first, T0);
    assert_eq!(approved_by, None, "저절로 된 승인은 승인한 사람이 없어요");
    assert_eq!(last_seen(&ts, a), T0);
    assert_eq!(me(&ts, &token).status, 200);
    assert_eq!(event_count(&ts, "device_approved"), 0);

    // 같은 폰에서 다시 로그인: 예전 열쇠는 끝나고(`replaced`), 모델은 왔을 때만 고쳐요.
    ts.clock.add(MIN);
    let again = login_ok(&ts, INSTALL_A, "김시험", "0420");
    assert_api_error(&me(&ts, &token), 401, "unauthorized");
    assert_eq!(session_of(&ts, &token).2.as_deref(), Some("replaced"));
    assert_eq!(me(&ts, &again).status, 200);
    assert_eq!(last_seen(&ts, a), T0 + MIN);
    let model_now = |ts: &TestServer| -> Option<String> {
        ts.read(|c| {
            c.query_row("SELECT model FROM devices WHERE device_id = ?1", [a], |r| {
                r.get(0)
            })
        })
        .unwrap()
    };
    assert_eq!(model_now(&ts).as_deref(), Some("SM-A000X"));
    let r = ts.http().post(
        "/api/v1/login",
        &json!({"name": "김시험", "pin": "0420", "install_id": INSTALL_A,
                "device_model": "SM-B000X", "batch_id": null}),
    );
    assert_eq!(r.status, 200);
    assert_eq!(model_now(&ts).as_deref(), Some("SM-B000X"));
    let rows: i64 = ts
        .read(|c| c.query_row("SELECT COUNT(*) FROM devices", [], |r| r.get(0)))
        .unwrap();
    assert_eq!(rows, 1, "설치 번호마다 한 줄이에요");
}

#[test]
fn token_is_stored_as_hash_only() {
    let ts = TestServer::start();
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('probe', ?1, ?2)",
            params!["\"PROBE-73519046\"", T0],
        )
    })
    .unwrap();
    assert!(
        contains(&testkit::db_bytes(&ts), b"PROBE-73519046"),
        "검사가 DB 파일(-wal 포함)을 못 읽어요"
    );

    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");
    assert_eq!(ticket.len(), 4 + 43);
    let hashes: Vec<String> = ts.read(|c| {
        let mut stmt = c.prepare("SELECT token_hash FROM sessions").unwrap();
        let rows = stmt.query_map([], |r| r.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    });
    assert!(hashes.contains(&ids::sha256_hex(token.as_bytes())));
    assert!(hashes.contains(&ids::sha256_hex(ticket.as_bytes())));

    let bytes = testkit::db_bytes(&ts);
    assert!(
        !contains(&bytes, token.as_bytes()),
        "DB 파일에 열쇠 글이 있어요"
    );
    assert!(
        !contains(&bytes, ticket.as_bytes()),
        "DB 파일에 대기표 글이 있어요"
    );
    let all = cells(&ts, "sessions");
    assert!(!all.is_empty());
    assert!(
        !all.iter().any(|cell| *cell == token || *cell == ticket),
        "sessions 칸에 열쇠·대기표 글이 있어요"
    );
}

#[test]
fn second_phone_waits_until_approved_and_old_phone_is_released() {
    let ts = TestServer::start();
    let first = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");
    for _ in 0..3 {
        assert_pending(&wait(&ts, &ticket));
    }
    let a = device_id_of(&ts, INSTALL_A);
    let b = device_id_of(&ts, INSTALL_B);
    assert_eq!(state_of(&ts, b), "pending");
    assert_eq!(person_of(&ts, b).as_deref(), Some("김시험"));
    assert_eq!(
        me(&ts, &first).status,
        200,
        "승인 전에는 첫 폰이 그대로예요"
    );

    assert_eq!(approve(&ts, b), Some(a));
    assert_eq!(state_of(&ts, a), "released");
    assert_eq!(state_of(&ts, b), "approved");
    let approved_by: Option<String> = ts
        .read(|c| {
            c.query_row(
                "SELECT approved_by FROM devices WHERE device_id = ?1",
                [b],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_eq!(approved_by.as_deref(), Some("관리자"));
    assert_api_error(&me(&ts, &first), 401, "unauthorized");
    assert_eq!(session_of(&ts, &first).2.as_deref(), Some("released"));
    // 대기표는 열쇠가 아니에요.
    assert_api_error(&me(&ts, &ticket), 401, "unauthorized");

    let r = wait(&ts, &ticket);
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "ok");
    let second = token_in(&v, "token");
    assert!(second.starts_with("gp1_"), "열쇠 앞머리가 달라요");
    assert_eq!(v["me"]["person"]["name"], "김시험");
    assert_eq!(v["me"]["device"]["device_id"], b);
    assert_eq!(v["me"]["session"]["scope"], "device");
    assert_eq!(me(&ts, &second).status, 200);
    assert_eq!(session_of(&ts, &ticket).2.as_deref(), Some("used"));
    assert_api_error(&wait(&ts, &ticket), 401, "unauthorized");

    assert_eq!(event_count(&ts, "device_approved"), 1);
    assert_eq!(event_count(&ts, "device_released"), 1);
    assert_eq!(
        event_data(&ts, "device_approved"),
        vec![json!({"device_id": b, "person": "김시험"})]
    );
    assert_eq!(
        event_data(&ts, "device_released"),
        vec![json!({"device_id": a, "person": "김시험"})]
    );
}

#[test]
fn other_person_on_my_phone_is_device_owned() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let r = ts.login_on(INSTALL_A, "이시험", "1357", None);
    assert_api_error(&r, 403, "device_owned");
    let message = r.json()["error"]["message"].as_str().unwrap().to_string();
    assert!(message.contains("김시험"), "{message}");
    assert!(!message.contains('{'), "{message}");
    let a = device_id_of(&ts, INSTALL_A);
    assert_eq!(state_of(&ts, a), "approved");
    assert_eq!(person_of(&ts, a).as_deref(), Some("김시험"));
    assert_eq!(me(&ts, &token).status, 200);
}

/// 출퇴근에서 이름을 바꾼 사람은 자기 폰인데도 '다른 사람 폰'으로 막혀요. 글이 '공용 폰'만 말하면 관리자가 그 폰을 공용으로
/// 바꿔 버려서, 이름이 바뀌었으면 [해제]라고 말해요. 해제하면 새 이름으로 바로 들어가요(SRVCORE-1).
#[test]
fn renamed_person_is_told_to_ask_for_release() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.remove_person("김시험");
    ts.door.add_person("김시험B", Some("0420"), Some("다산"));
    let r = ts.login_on(INSTALL_A, "김시험B", "0420", None);
    assert_api_error(&r, 403, "device_owned");
    let message = r.json()["error"]["message"].as_str().unwrap().to_string();
    assert!(message.contains("김시험 님 폰"), "{message}");
    assert!(
        message.contains("이름이나 폰 주인이 바뀌었으면"),
        "{message}"
    );
    assert!(message.contains("[해제]"), "{message}");
    let a = device_id_of(&ts, INSTALL_A);
    release(&ts, a);
    login_ok(&ts, INSTALL_A, "김시험B", "0420");
    assert_eq!(state_of(&ts, a), "approved");
    assert_eq!(person_of(&ts, a).as_deref(), Some("김시험B"));
}

#[test]
fn rejected_phone_stays_rejected_until_release() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");
    let b = device_id_of(&ts, INSTALL_B);
    reject(&ts, b);
    assert_eq!(state_of(&ts, b), "rejected");
    assert_eq!(event_count(&ts, "device_rejected"), 1);
    assert_eq!(
        event_data(&ts, "device_rejected"),
        vec![json!({"device_id": b, "person": "김시험"})]
    );

    assert_api_error(
        &ts.login_on(INSTALL_B, "김시험", "0420", None),
        403,
        "device_rejected",
    );
    assert_api_error(
        &ts.login_on(INSTALL_B, "이시험", "1357", None),
        403,
        "device_rejected",
    );
    assert_api_error(&wait(&ts, &ticket), 403, "device_rejected");
    assert_eq!(state_of(&ts, b), "rejected");

    release(&ts, b);
    assert_eq!(state_of(&ts, b), "released");
    assert_api_error(&wait(&ts, &ticket), 401, "unauthorized");
    // 해제된 폰은 '처음 보는 폰'처럼: 김시험은 승인된 폰(A)이 있어 대기, 이시험은 바로 내 폰.
    let again = login_pending(&ts, INSTALL_B, "김시험", "0420");
    assert_pending(&wait(&ts, &again));
    let lee = login_ok(&ts, INSTALL_B, "이시험", "1357");
    assert_eq!(state_of(&ts, b), "approved");
    assert_eq!(person_of(&ts, b).as_deref(), Some("이시험"));
    assert_eq!(me(&ts, &lee).status, 200);
    assert_api_error(&wait(&ts, &again), 401, "unauthorized");
}

#[test]
fn pending_phone_other_person_ends_first_wait() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    let first_wait = login_pending(&ts, INSTALL_B, "김시험", "0420");
    let lee = login_ok(&ts, INSTALL_B, "이시험", "1357");
    assert_api_error(&wait(&ts, &first_wait), 401, "unauthorized");
    assert_eq!(session_of(&ts, &first_wait).2.as_deref(), Some("replaced"));
    let b = device_id_of(&ts, INSTALL_B);
    assert_eq!(state_of(&ts, b), "approved");
    assert_eq!(person_of(&ts, b).as_deref(), Some("이시험"));
    assert_eq!(me(&ts, &lee).json()["person"]["name"], "이시험");
}

/// 보낸 `device_wait` 알림의 이름들(보낸 차례대로).
fn device_waits(ts: &TestServer) -> Vec<Option<String>> {
    ts.settle_alerts();
    ts.door
        .alerts()
        .into_iter()
        .filter(|a| a.0 == "device_wait")
        .map(|a| a.1)
        .collect()
}

/// 화면 U5: 폰이 새로 승인 대기에 들어갈 때만 사장님께 알려요(같은 폰으로 다시 눌러도 한 번).
#[test]
fn second_phone_wait_tells_the_owner_once() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    assert_eq!(
        device_waits(&ts),
        Vec::<Option<String>>::new(),
        "첫 폰은 바로 내 폰"
    );
    login_pending(&ts, INSTALL_B, "김시험", "0420");
    assert_eq!(device_waits(&ts), vec![Some("김시험".to_string())]);
    login_pending(&ts, INSTALL_B, "김시험", "0420");
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    assert_eq!(
        device_waits(&ts).len(),
        1,
        "같은 대기·승인된 내 폰은 알리지 않아요"
    );

    // 대기 중인 그 폰에 (내 폰이 있는) 다른 사람이 로그인: 그 사람의 새 대기예요.
    login_ok(&ts, INSTALL_C, "이시험", "1357");
    login_pending(&ts, INSTALL_B, "이시험", "1357");
    assert_eq!(
        device_waits(&ts),
        vec![Some("김시험".to_string()), Some("이시험".to_string())]
    );

    // 해제된 폰으로 다시 로그인해서 대기로 돌아가요.
    let b = device_id_of(&ts, INSTALL_B);
    let c = device_id_of(&ts, INSTALL_C);
    assert_eq!(approve(&ts, b), Some(c));
    assert_eq!(state_of(&ts, c), "released");
    login_pending(&ts, INSTALL_C, "이시험", "1357");
    assert_eq!(device_waits(&ts).len(), 3);
    assert_eq!(device_waits(&ts)[2].as_deref(), Some("이시험"));

    // 공용 폰은 대기가 없어요.
    let a = device_id_of(&ts, INSTALL_A);
    share(&ts, a);
    let r = ts.login_on(INSTALL_A, "이시험", "1357", None);
    assert_eq!(r.json()["status"], "ok");
    assert_eq!(device_waits(&ts).len(), 3);
}

/// 출퇴근 코드가 아직 `device_wait`을 몰라 거절해도 로그인 답은 그대로 `pending`이에요.
#[test]
fn wait_answer_does_not_depend_on_the_alert() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.door.set_op_mode(
        "alert",
        FakeMode::Raw(json!({"ok": false, "code": "bad_alert_code", "msg": "모르는 알림이에요"})),
    );
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");
    ts.settle_alerts();
    assert_pending(&wait(&ts, &ticket));
    assert_eq!(ts.door.count("alert"), 1, "한 번 보내 보고 말아요");
}

#[test]
fn pending_same_person_gets_new_ticket() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    let first = login_pending(&ts, INSTALL_B, "김시험", "0420");
    let second = login_pending(&ts, INSTALL_B, "김시험", "0420");
    assert!(first != second, "같은 대기표를 다시 줬어요");
    assert_api_error(&wait(&ts, &first), 401, "unauthorized");
    assert_eq!(session_of(&ts, &first).2.as_deref(), Some("replaced"));
    assert_pending(&wait(&ts, &second));
    let b = device_id_of(&ts, INSTALL_B);
    assert_eq!(state_of(&ts, b), "pending");
    assert_eq!(person_of(&ts, b).as_deref(), Some("김시험"));
}

#[test]
fn release_cuts_keys_at_once() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    assert_eq!(me(&ts, &token).status, 200);
    let a = device_id_of(&ts, INSTALL_A);
    release(&ts, a);
    assert_api_error(&me(&ts, &token), 401, "unauthorized");
    assert_eq!(session_of(&ts, &token).2.as_deref(), Some("released"));
    assert_eq!(
        event_data(&ts, "device_released"),
        vec![json!({"device_id": a, "person": "김시험"})]
    );
}

#[test]
fn shared_phone_keys() {
    let ts = TestServer::start();
    let own = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let a = device_id_of(&ts, INSTALL_A);
    share(&ts, a);
    assert_eq!(event_count(&ts, "device_shared"), 1);
    assert_eq!(
        event_data(&ts, "device_shared"),
        vec![json!({"device_id": a, "person": "김시험"})]
    );

    // 원래 열쇠는 사람 없는 열쇠가 돼요.
    let r = me(&ts, &own);
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["person"], Value::Null);
    assert_eq!(v["work"], Value::Null);
    assert_eq!(v["default_place_id"], Value::Null);
    assert_eq!(v["device"]["shared"], true);
    assert_eq!(v["session"]["scope"], "device");
    let (name, gen, test): (Option<String>, Option<String>, bool) = ts
        .read(|c| {
            c.query_row(
                "SELECT name, gen, test FROM sessions WHERE token_hash = ?1",
                [ids::sha256_hex(own.as_bytes())],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
        })
        .unwrap();
    assert_eq!((name, gen, test), (None, None, false));

    // `batch_id` 없이: 사람 없는 기기 열쇠(예전 사람 없는 열쇠는 끝나요).
    let r = ts.login_on(INSTALL_A, "이시험", "1357", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "ok");
    let shared_key = token_in(&v, "token");
    assert_eq!(v["me"]["person"], Value::Null);
    assert_eq!(v["me"]["work"], Value::Null);
    assert_eq!(v["me"]["device"]["shared"], true);
    assert_eq!(v["me"]["device"]["device_id"], a);
    assert_eq!(v["me"]["session"]["scope"], "device");
    assert_api_error(&me(&ts, &own), 401, "unauthorized");
    assert_eq!(session_of(&ts, &own).2.as_deref(), Some("replaced"));

    // `batch_id`와 함께: 그 사람·그 묶음의 묶음 열쇠.
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(BATCH_1));
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "ok");
    let batch_key = token_in(&v, "token");
    let m = &v["me"];
    assert_eq!(m["session"]["scope"], "batch");
    assert_eq!(m["session"]["batch_id"], BATCH_1);
    assert_eq!(m["session"]["expires_at"], T0 + 86_400_000);
    assert_eq!(m["session"]["register_until_at"], T0 + 7_200_000);
    assert_eq!(m["person"]["name"], "이시험");
    assert_eq!(m["device"]["shared"], true);
    assert_eq!(m["device"]["device_id"], a);
    let got = me(&ts, &batch_key).json();
    assert_eq!(got["session"], m["session"]);
    assert_eq!(me(&ts, &shared_key).status, 200, "기기 열쇠는 그대로예요");

    // 같은 묶음으로 다시: 예전 묶음 열쇠는 끝나요.
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(BATCH_1));
    let batch_key2 = token_in(&r.json(), "token");
    assert_api_error(&me(&ts, &batch_key), 401, "unauthorized");
    assert_eq!(session_of(&ts, &batch_key).2.as_deref(), Some("replaced"));
    assert_eq!(me(&ts, &batch_key2).status, 200);
    assert_eq!(me(&ts, &shared_key).status, 200);

    // 공용 폰은 승인도 '내 폰' 자리도 안 바뀌어요.
    assert_eq!(state_of(&ts, a), "approved");
    assert_eq!(person_of(&ts, a).as_deref(), Some("김시험"));
    let lee_own = login_ok(&ts, INSTALL_C, "이시험", "1357");
    assert_eq!(state_of(&ts, device_id_of(&ts, INSTALL_C)), "approved");
    assert_eq!(me(&ts, &lee_own).status, 200);
}

#[test]
fn batch_key_ends_after_24_hours() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    let a = device_id_of(&ts, INSTALL_A);
    share(&ts, a);
    let device_key = login_ok(&ts, INSTALL_A, "이시험", "1357");
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(BATCH_1));
    let batch_key = token_in(&r.json(), "token");

    ts.clock.add(DAY - 1);
    assert_eq!(me(&ts, &batch_key).status, 200);
    ts.clock.add(2);
    let r = me(&ts, &batch_key);
    assert_api_error(&r, 401, "unauthorized");
    let message = r.json()["error"]["message"].as_str().unwrap().to_string();
    assert!(message.contains("24시간"), "{message}");
    assert_eq!(me(&ts, &device_key).status, 200);

    // 묶음 열쇠로 `logout`: 그 열쇠만 끝나요.
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(BATCH_1));
    let batch_key = token_in(&r.json(), "token");
    let r = logout(&ts, &batch_key);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json(), json!({}));
    assert_api_error(&me(&ts, &batch_key), 401, "unauthorized");
    assert_eq!(session_of(&ts, &batch_key).2.as_deref(), Some("logout"));
    assert_eq!(me(&ts, &device_key).status, 200);
}

#[test]
fn device_key_lives_60_days_from_last_use() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let a = device_id_of(&ts, INSTALL_A);
    assert_eq!(session_of(&ts, &token).1, T0 + 60 * DAY);

    ts.clock.add(59 * DAY);
    let r = me(&ts, &token);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["session"]["expires_at"], T0 + 119 * DAY);
    assert_eq!(session_of(&ts, &token).1, T0 + 119 * DAY);
    assert_eq!(last_seen(&ts, a), T0 + 59 * DAY);

    ts.clock.add(59 * DAY);
    assert_eq!(me(&ts, &token).status, 200);
    ts.clock.add(60 * DAY + 1);
    assert_api_error(&me(&ts, &token), 401, "unauthorized");
}

#[test]
fn key_touch_rules() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let a = device_id_of(&ts, INSTALL_A);
    assert_eq!(session_of(&ts, &token).0, T0);
    assert_eq!(last_seen(&ts, a), T0);

    ts.clock.set(T0 + 30 * MIN);
    assert_eq!(me(&ts, &token).status, 200);
    assert_eq!(session_of(&ts, &token).0, T0);
    assert_eq!(last_seen(&ts, a), T0);

    ts.clock.set(T0 + HOUR);
    assert_eq!(me(&ts, &token).status, 200);
    let (used, expires, _) = session_of(&ts, &token);
    assert_eq!(used, T0 + HOUR);
    assert_eq!(expires, T0 + HOUR + 60 * DAY);
    assert_eq!(last_seen(&ts, a), T0 + HOUR);

    // 쓰기 멈춤에는 곁들인 쓰기를 건너뛰어요.
    ts.state.mode.set_moving(true);
    ts.clock.set(T0 + 3 * HOUR);
    assert_eq!(me(&ts, &token).status, 200);
    assert_eq!(session_of(&ts, &token).0, T0 + HOUR);
    assert_eq!(last_seen(&ts, a), T0 + HOUR);
    ts.state.mode.set_moving(false);

    // 곁들인 쓰기가 실패해도 읽기는 돼요(로그 한 줄만).
    let touch_lines = |ts: &TestServer| {
        ts.log
            .lines()
            .iter()
            .filter(|l| l.contains("key_touch"))
            .count()
    };
    assert_eq!(touch_lines(&ts), 0);
    ts.write(|tx| {
        tx.execute_batch(
            "CREATE TRIGGER t BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'x'); END",
        )
    })
    .unwrap();
    ts.clock.set(T0 + 5 * HOUR);
    assert_eq!(me(&ts, &token).status, 200);
    assert_eq!(session_of(&ts, &token).0, T0 + HOUR);
    assert_eq!(last_seen(&ts, a), T0 + HOUR);
    assert_eq!(touch_lines(&ts), 1);
}

#[test]
fn approve_pc_browser_does_not_release_phones() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let a = device_id_of(&ts, INSTALL_A);
    let pc1 = insert_pc(&ts, PC_1, "김시험", "pending");
    assert_eq!(approve(&ts, pc1), None);
    assert_eq!(state_of(&ts, pc1), "approved");
    assert_eq!(state_of(&ts, a), "approved");
    assert_eq!(me(&ts, &token).status, 200);
    assert_eq!(event_count(&ts, "device_released"), 0);
    assert_eq!(event_count(&ts, "device_approved"), 1);

    let pc2 = insert_pc(&ts, PC_2, "김시험", "pending");
    assert_eq!(approve(&ts, pc2), None);
    assert_eq!(state_of(&ts, pc1), "approved");
    assert_eq!(state_of(&ts, pc2), "approved");
    assert_eq!(state_of(&ts, a), "approved");
    assert_eq!(event_count(&ts, "device_released"), 0);
}

#[test]
fn pc_browser_row_does_not_count_as_a_phone() {
    let ts = TestServer::start();
    let pc = insert_pc(&ts, PC_1, "박시험", "approved");
    let pc_hash = ids::sha256_hex(b"TEST-PC-COOKIE-1");
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO sessions(token_hash, kind, scope, device_id, name, role, test, created_at,
                 last_used_at, expires_at)
             VALUES (?1, 'key', 'pc', ?2, '박시험', 'office', 0, ?3, ?3, ?4)",
            params![pc_hash, pc, T0, T0 + 12 * HOUR],
        )
    })
    .unwrap();

    login_ok(&ts, INSTALL_A, "박시험", "735190");
    let a = device_id_of(&ts, INSTALL_A);
    login_pending(&ts, INSTALL_B, "박시험", "735190");
    assert_eq!(approve(&ts, device_id_of(&ts, INSTALL_B)), Some(a));
    assert_eq!(state_of(&ts, pc), "approved");
    let ended: Option<i64> = ts
        .read(|c| {
            c.query_row(
                "SELECT ended_at FROM sessions WHERE token_hash = ?1",
                [pc_hash],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_eq!(ended, None);
}

#[test]
fn device_actions_check_state() {
    let ts = TestServer::start();
    login_ok(&ts, INSTALL_A, "김시험", "0420");
    let a = device_id_of(&ts, INSTALL_A);
    let at = now(&ts);
    let code_of = |r: Result<(), goodphone_server::error::ApiError>| match r {
        Ok(()) => "ok".to_string(),
        Err(e) => format!("{} {}", e.status, e.code),
    };
    let approve_code =
        |ts: &TestServer, id: i64| match ts.write(|tx| devices::approve(tx, id, &admin(), at)) {
            Ok(_) => "ok".to_string(),
            Err(e) => format!("{} {}", e.status, e.code),
        };

    // 없는 기기는 404.
    let missing = a + 1000;
    assert_eq!(approve_code(&ts, missing), "404 not_found");
    for act in [devices::reject, devices::release, devices::share] {
        assert_eq!(
            code_of(ts.write(|tx| act(tx, missing, &admin(), at))),
            "404 not_found"
        );
    }
    // 승인된 폰: 승인·거절은 409, 공용은 돼요.
    assert_eq!(approve_code(&ts, a), "409 bad_state");
    assert_eq!(
        code_of(ts.write(|tx| devices::reject(tx, a, &admin(), at))),
        "409 bad_state"
    );
    assert_eq!(
        code_of(ts.write(|tx| devices::share(tx, a, &admin(), at))),
        "ok"
    );
    assert_eq!(
        code_of(ts.write(|tx| devices::share(tx, a, &admin(), at))),
        "409 bad_state",
        "이미 공용이에요"
    );
    // 대기 중인 폰과 PC 브라우저는 공용으로 못 바꿔요.
    login_ok(&ts, INSTALL_B, "이시험", "1357");
    login_pending(&ts, INSTALL_C, "이시험", "1357");
    let c = device_id_of(&ts, INSTALL_C);
    assert_eq!(
        code_of(ts.write(|tx| devices::share(tx, c, &admin(), at))),
        "409 bad_state"
    );
    let pc = insert_pc(&ts, PC_1, "박시험", "approved");
    assert_eq!(
        code_of(ts.write(|tx| devices::share(tx, pc, &admin(), at))),
        "409 bad_state"
    );
    // 해제된 것을 다시 해제하면 409. 거절된 것은 해제할 수 있어요.
    assert_eq!(
        code_of(ts.write(|tx| devices::release(tx, a, &admin(), at))),
        "ok"
    );
    assert_eq!(state_of(&ts, a), "released");
    let shared: bool = ts
        .read(|c| {
            c.query_row(
                "SELECT shared FROM devices WHERE device_id = ?1",
                [a],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert!(!shared, "해제하면 공용도 풀려요");
    assert_eq!(
        code_of(ts.write(|tx| devices::release(tx, a, &admin(), at))),
        "409 bad_state"
    );
    assert_eq!(
        code_of(ts.write(|tx| devices::reject(tx, c, &admin(), at))),
        "ok"
    );
    assert_eq!(approve_code(&ts, c), "409 bad_state");
    assert_eq!(
        code_of(ts.write(|tx| devices::release(tx, c, &admin(), at))),
        "ok"
    );
    // 실패한 일은 기록을 남기지 않아요.
    assert_eq!(event_count(&ts, "device_shared"), 1);
    assert_eq!(event_count(&ts, "device_released"), 2);
    assert_eq!(event_count(&ts, "device_rejected"), 1);
    assert_eq!(event_count(&ts, "device_approved"), 0);
}

#[test]
fn key_helpers() {
    let ts = TestServer::start();
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let a = device_id_of(&ts, INSTALL_A);
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");
    let b = device_id_of(&ts, INSTALL_B);
    let lee = login_ok(&ts, INSTALL_C, "이시험", "1357");
    let person = Person {
        name: "김시험".to_string(),
        gen: "0123456789abcdef0123456789abcdef".to_string(),
        home_store: Some("다산".to_string()),
        test: false,
    };

    // 묶음 열쇠·대기표의 기한.
    let batch = ts
        .write(|tx| key::issue(tx, a, Scope::Batch, Some(&person), Some(BATCH_1), T0))
        .unwrap();
    assert!(
        batch.starts_with("gp1_") && batch.len() == 47,
        "열쇠 모양이 달라요"
    );
    let extra_wait = ts.write(|tx| key::issue_wait(tx, b, &person, T0)).unwrap();
    assert!(
        extra_wait.starts_with("gw1_") && extra_wait.len() == 47,
        "대기표 모양이 달라요"
    );
    let row = |token: &str| -> (String, String, i64, Option<String>) {
        ts.read(|c| {
            c.query_row(
                "SELECT kind, scope, expires_at, batch_id FROM sessions WHERE token_hash = ?1",
                [ids::sha256_hex(token.as_bytes())],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
        })
        .unwrap()
    };
    assert_eq!(
        row(&batch),
        (
            "key".to_string(),
            "batch".to_string(),
            T0 + DAY,
            Some(BATCH_1.to_string())
        )
    );
    assert_eq!(row(&extra_wait).0, "wait");
    assert_eq!(row(&extra_wait).2, T0 + DAY);

    // 역할은 그때그때 설정을 봐요.
    assert_eq!(key::role_of(&ts.state.settings, "박시험"), Role::Office);
    assert_eq!(key::role_of(&ts.state.settings, "김시험"), Role::Staff);
    seed::office(&ts, &["김시험"]);
    assert_eq!(key::role_of(&ts.state.settings, "김시험"), Role::Office);
    assert_eq!(key::role_of(&ts.state.settings, "박시험"), Role::Staff);

    let with_person = Key {
        session_id: 1,
        scope: Scope::Batch,
        device_id: a,
        shared: true,
        person: Some(person.clone()),
        batch_id: Some(BATCH_1.to_string()),
        created_at: T0,
        expires_at: T0 + DAY,
    };
    assert_eq!(with_person.register_until_at(), Some(T0 + 2 * HOUR));
    assert_eq!(with_person.person().unwrap().name, "김시험");
    let actor = with_person
        .actor(&ts.state.settings, "다산 김시험")
        .unwrap();
    assert_eq!(actor.name.as_deref(), Some("김시험"));
    assert_eq!(actor.gen.as_deref(), Some(person.gen.as_str()));
    assert_eq!(actor.role, Role::Office);
    assert_eq!(actor.display.as_deref(), Some("다산 김시험"));
    assert_eq!(actor.device_id, Some(a));
    let without = Key {
        scope: Scope::Device,
        person: None,
        batch_id: None,
        ..with_person
    };
    assert_eq!(without.register_until_at(), None);
    assert_eq!(
        without.person().map(|_| ()).unwrap_err().code,
        "need_person"
    );
    let e = without.actor(&ts.state.settings, "x").unwrap_err();
    assert_eq!((e.status, e.code), (403, "need_person"));

    // 그 이름의 열쇠·대기표를 모두(기기·묶음·PC 열쇠, 대기표) 끝내요.
    let pc = insert_pc(&ts, PC_1, "김시험", "approved");
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO sessions(token_hash, kind, scope, device_id, name, role, test, created_at,
                 last_used_at, expires_at)
             VALUES (?1, 'key', 'pc', ?2, '김시험', 'office', 0, ?3, ?3, ?4)",
            params![ids::sha256_hex(b"TEST-PC-COOKIE-2"), pc, T0, T0 + 12 * HOUR],
        )
    })
    .unwrap();
    let at = now(&ts);
    let n = ts
        .write(|tx| key::end_for_name(tx, "김시험", "roster", at))
        .unwrap();
    assert_eq!(n, 5, "기기 열쇠·대기표 둘·묶음 열쇠·PC 열쇠");
    assert_api_error(&me(&ts, &kim), 401, "unauthorized");
    assert_api_error(&me(&ts, &batch), 401, "unauthorized");
    assert_api_error(&wait(&ts, &ticket), 401, "unauthorized");
    assert_eq!(session_of(&ts, &kim).2.as_deref(), Some("roster"));
    assert_eq!(me(&ts, &lee).status, 200, "다른 사람의 열쇠는 그대로예요");
    let again = ts
        .write(|tx| key::end_for_name(tx, "김시험", "roster", at))
        .unwrap();
    assert_eq!(again, 0);

    // 기기의 열쇠·대기표를 모두 끝내요.
    let c = device_id_of(&ts, INSTALL_C);
    let n = ts
        .write(|tx| key::end_for_device(tx, c, "released", at))
        .unwrap();
    assert_eq!(n, 1);
    assert_api_error(&me(&ts, &lee), 401, "unauthorized");
}

// ---- me · lists · logout ----

#[test]
fn me_shape_for_staff_and_office() {
    let ts = TestServer::start();
    ts.door.clock_in("김시험", TODAY, Some("창동"));
    let kim = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let park = login_ok(&ts, INSTALL_B, "박시험", "735190");
    let changdong = seed::place_id(&ts, "창동");
    let main = seed::place_id(&ts, "본점");

    let r = me(&ts, &kim);
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(
        keys(&v),
        ["default_place_id", "device", "person", "session", "work"]
    );
    assert_eq!(
        keys(&v["person"]),
        ["display", "gen", "home_store", "name", "role", "test"]
    );
    assert_eq!(keys(&v["device"]), ["device_id", "shared"]);
    assert_eq!(
        keys(&v["session"]),
        ["batch_id", "expires_at", "register_until_at", "scope"]
    );
    assert_eq!(
        keys(&v["work"]),
        [
            "as_of",
            "guess",
            "place_id",
            "place_name",
            "source",
            "store",
            "unmapped",
            "working"
        ]
    );
    assert_eq!(v["person"]["name"], "김시험");
    assert!(is_hex32(v["person"]["gen"].as_str().unwrap()));
    assert_eq!(v["person"]["role"], "staff");
    assert_eq!(v["person"]["home_store"], "다산");
    assert_eq!(v["person"]["display"], "다산 김시험 · 창동");
    assert_eq!(v["person"]["test"], false);
    assert_eq!(v["device"]["device_id"], device_id_of(&ts, INSTALL_A));
    assert_eq!(v["device"]["shared"], false);
    assert_eq!(v["session"]["scope"], "device");
    assert_eq!(v["session"]["batch_id"], Value::Null);
    assert_eq!(v["session"]["expires_at"], T0 + 60 * DAY);
    assert_eq!(v["session"]["register_until_at"], Value::Null);
    assert_eq!(
        v["work"],
        json!({"working": true, "place_id": changdong, "place_name": "창동", "store": "창동",
               "guess": false, "unmapped": false, "source": "live", "as_of": T0})
    );
    assert_eq!(v["default_place_id"], Value::Null);

    let p = me(&ts, &park).json();
    assert_eq!(p["person"]["role"], "office");
    assert_eq!(p["person"]["display"], "사무실(왕) 박시험");
    assert_eq!(p["work"]["working"], false);
    assert_eq!(p["default_place_id"], main);

    // 역할은 저장하지 않고 그때그때 봐요: 사무실 근무 중이면 근무 위치가 기본이에요.
    seed::office(&ts, &["김시험"]);
    let v = me(&ts, &kim).json();
    assert_eq!(v["person"]["role"], "office");
    assert_eq!(v["default_place_id"], changdong);
    let p = me(&ts, &park).json();
    assert_eq!(p["person"]["role"], "staff");
    assert_eq!(p["default_place_id"], Value::Null);
}

#[test]
fn me_work_variants() {
    // (a) 짝이 없는 근무 매장 + (c) 로그인 답의 `me`와 `GET me`의 칸 이름이 같아요.
    let ts = TestServer::start();
    ts.door.clock_in("김시험", TODAY, Some("신규점"));
    let r = ts.login_on(INSTALL_A, "김시험", "0420", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let login_me = r.json()["me"].clone();
    let token = token_in(&r.json(), "token");
    let got = me(&ts, &token).json();
    assert_eq!(
        got["work"],
        json!({"working": true, "place_id": null, "place_name": null, "store": "신규점",
               "guess": false, "unmapped": true, "source": "live", "as_of": T0})
    );
    assert_eq!(got["person"]["display"], "다산 김시험");
    assert_eq!(key_paths(&login_me), key_paths(&got));
    assert_eq!(login_me["work"], got["work"]);
    drop(ts);

    // (b) 오늘 줄이 없고 입구도 안 되면 `none`.
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    ts.clock.add(DAY);
    ts.door.set_mode(FakeMode::NoAnswer);
    let r = me(&ts, &token);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        r.json()["work"],
        json!({"working": null, "place_id": null, "place_name": null, "store": null,
               "guess": false, "unmapped": false, "source": "none", "as_of": null})
    );
}

#[test]
fn no_home_store_logs_in() {
    let ts = TestServer::start();
    ts.door.add_person("최시험", Some("2468"), None);
    let r = ts.login_on(INSTALL_A, "최시험", "2468", None);
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["status"], "ok");
    assert_eq!(v["me"]["person"]["home_store"], Value::Null);
    assert_eq!(v["me"]["person"]["display"], "최시험");
}

#[test]
fn lists_shape_and_order() {
    let ts = TestServer::start();
    let token = ts.login("김시험", "0420");
    seed::supplier(&ts, "하시험거래처", Some("KT"));
    seed::supplier(&ts, "가시험거래처", Some("없는통신사"));
    let off = seed::supplier(&ts, "나시험거래처", None);
    let gone = seed::supplier(&ts, "다시험거래처", None);
    seed::place(&ts, "가시험위치", 1);
    let off_place = seed::place(&ts, "사시험위치", 0);
    let gone_place = seed::place(&ts, "아시험위치", 0);
    ts.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET active = 0 WHERE supplier_id = ?1",
            [off],
        )?;
        tx.execute(
            "UPDATE suppliers SET deleted = 1 WHERE supplier_id = ?1",
            [gone],
        )?;
        tx.execute(
            "UPDATE places SET active = 0 WHERE place_id = ?1",
            [off_place],
        )?;
        tx.execute(
            "UPDATE places SET deleted = 1 WHERE place_id = ?1",
            [gone_place],
        )
    })
    .unwrap();

    let r = ts.http().with_token(&token).get("/api/v1/lists");
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(
        keys(&v),
        ["carriers", "places", "receive_methods", "suppliers"]
    );
    assert_eq!(
        v["receive_methods"],
        json!(["parcel", "quick", "direct", "other"])
    );
    assert_eq!(v["carriers"], json!(["SKT", "KT", "LG U+", "자급제"]));

    let places = v["places"].as_array().unwrap();
    let names: Vec<&str> = places.iter().map(|p| p["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["본점", "가시험위치", "창동", "다산"]);
    for p in places {
        assert_eq!(keys(p), ["name", "place_id"]);
        assert_eq!(
            p["place_id"],
            seed::place_id(&ts, p["name"].as_str().unwrap())
        );
    }

    let suppliers = v["suppliers"].as_array().unwrap();
    let names: Vec<&str> = suppliers
        .iter()
        .map(|s| s["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["가시험거래처", "시험거래처", "하시험거래처"]);
    for s in suppliers {
        assert_eq!(
            keys(s),
            ["default_carrier", "name", "supplier_id", "usual_carrier"]
        );
        assert_eq!(
            s["supplier_id"],
            seed::supplier_id(&ts, s["name"].as_str().unwrap())
        );
    }
    let carriers: Vec<&Value> = suppliers.iter().map(|s| &s["default_carrier"]).collect();
    assert_eq!(carriers, [&Value::Null, &json!("SKT"), &json!("KT")]);
}

#[test]
fn logout_ends_key() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let r = logout(&ts, &token);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json(), json!({}));
    assert_api_error(&me(&ts, &token), 401, "unauthorized");
    assert_eq!(session_of(&ts, &token).2.as_deref(), Some("logout"));
    assert_api_error(&logout(&ts, &token), 401, "unauthorized");

    // 본문이 없어도 돼요.
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let r = ts
        .http()
        .with_token(&token)
        .request("POST", "/api/v1/logout");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_api_error(&me(&ts, &token), 401, "unauthorized");
}

// ---- 입구의 답 · 모양 · 차례 ----

#[test]
fn login_maps_every_door_reply() {
    let ts = TestServer::start();
    let park = login_ok(&ts, INSTALL_C, "박시험", "735190");

    let wrong = ts.login_on(INSTALL_A, "김시험", "9999", None);
    let nobody = ts.login_on(INSTALL_A, "없는시험", "0420", None);
    let sample = ts.login_on(INSTALL_A, "예시직원", "0420", None);
    for r in [&wrong, &nobody, &sample] {
        assert_api_error(r, 401, "bad_credentials");
    }
    assert!(
        wrong.body == nobody.body && nobody.body == sample.body,
        "답이 서로 달라요"
    );

    ts.door.add_duplicate("이시험");
    assert_api_error(
        &ts.login_on(INSTALL_A, "이시험", "1357", None),
        403,
        "dup_name",
    );

    ts.door.add_person("정시험", None, Some("다산"));
    let r = ts.login_on(INSTALL_A, "정시험", "0420", None);
    assert_api_error(&r, 403, "no_pin");
    assert_eq!(
        r.json()["error"]["message"],
        "아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서)."
    );

    ts.door.lock_name("김시험", 120);
    let r = ts.login_on(INSTALL_A, "김시험", "0420", None);
    assert_api_error(&r, 429, "login_locked");
    assert_eq!(r.json()["error"]["retry_after_s"], 120);
    ts.door.lock_name("김시험", 0);

    for mode in [
        FakeMode::NoAnswer,
        FakeMode::BadKey,
        FakeMode::NonJson(DoorState::OldDeploy),
    ] {
        ts.door.set_mode(mode);
        assert_api_error(
            &ts.login_on(INSTALL_A, "김시험", "0420", None),
            503,
            "attendance_down",
        );
    }
    ts.door.set_mode(FakeMode::Normal);
    let rows: i64 = ts
        .read(|c| c.query_row("SELECT COUNT(*) FROM devices", [], |r| r.get(0)))
        .unwrap();
    assert_eq!(rows, 1, "실패한 로그인은 기기 줄을 만들지 않아요");

    ts.door.set_mode(FakeMode::NotActive);
    assert_api_error(
        &ts.login_on(INSTALL_A, "김시험", "0420", None),
        503,
        "not_active",
    );
    assert_api_error(&me(&ts, &park), 503, "not_active");
}

#[test]
fn login_bad_shapes_are_400_with_field() {
    let ts = TestServer::start();
    let base = json!({"name": "김시험", "pin": "0420", "install_id": INSTALL_A,
                      "device_model": null, "batch_id": null});
    let cases = [
        ("pin", json!(420)),
        ("pin", json!("   ")),
        ("pin", json!("")),
        ("pin", json!("1".repeat(61))),
        ("install_id", json!("abc")),
        ("install_id", json!(INSTALL_A.to_uppercase())),
        ("name", json!("가".repeat(61))),
        ("name", json!("")),
        ("name", json!("   ")),
        ("name", json!("김\n시험")),
        ("name", json!(7)),
        ("batch_id", json!("x")),
        ("batch_id", json!(1)),
        ("device_model", json!("M".repeat(61))),
        ("device_model", json!(5)),
    ];
    for (field, value) in cases {
        let mut body = base.clone();
        body[field] = value;
        let r = ts.http().post("/api/v1/login", &body);
        assert_api_error(&r, 400, "bad_request");
        assert_eq!(r.json()["error"]["field"], field);
    }
    for field in ["name", "pin", "install_id"] {
        let mut body = base.clone();
        body.as_object_mut().unwrap().remove(field);
        let r = ts.http().post("/api/v1/login", &body);
        assert_api_error(&r, 400, "bad_request");
        assert_eq!(r.json()["error"]["field"], field);
    }
    assert_api_error(
        &ts.http().post("/api/v1/login", &json!([1])),
        400,
        "bad_request",
    );
    assert_api_error(
        &ts.http()
            .post("/api/v1/login/wait", &json!({"wait_ticket": 5})),
        400,
        "bad_request",
    );
    assert_eq!(ts.door.count("login"), 0);
}

#[test]
fn login_blank_for_the_gateway_is_400() {
    // 점검 DOOR-5: 출퇴근 입구(자바스크립트)는 U+FEFF도 빈칸으로 보고, 이름 길이를 빈칸을 뺀 UTF-16 단위로 세요. 그런
    // 값을 입구에 보내면 `bad_request`로 답해 연결 상태까지 틀려지니, 입구에 묻지 않고 여기서 400이에요.
    let ts = TestServer::start();
    let state = ts.state.door.status().state;
    let base = json!({"name": "김시험", "pin": "0420", "install_id": INSTALL_A,
                      "device_model": null, "batch_id": null});
    let face = "\u{1f600}";
    let cases = [
        ("pin", json!("\u{feff}")),
        ("pin", json!(" \u{feff}\u{3000}\u{feff} ")),
        ("name", json!("\u{feff}")),
        ("name", json!("\u{feff} \u{3000}\u{feff}")),
        ("name", json!(face.repeat(40))),
        ("name", json!(face.repeat(31))),
    ];
    for (field, value) in cases {
        let mut body = base.clone();
        body[field] = value.clone();
        let r = ts.http().post("/api/v1/login", &body);
        assert_api_error(&r, 400, "bad_request");
        assert_eq!(r.json()["error"]["field"], field, "{value}");
    }
    assert_eq!(ts.door.count("login"), 0);
    assert_eq!(ts.state.door.status().state, state);
    let failures: i64 = ts
        .read(|c| c.query_row("SELECT COUNT(*) FROM login_failures", [], |r| r.get(0)))
        .expect("틀림 수");
    assert_eq!(failures, 0, "모양이 틀린 것은 세지 않아요");
    // 입구가 받는 가장 긴 이름(빈칸을 빼고 UTF-16 60단위)은 전처럼 입구에 물어요.
    let mut body = base.clone();
    body["name"] = json!(format!(" {} ", face.repeat(30)));
    let r = ts.http().post("/api/v1/login", &body);
    assert_ne!(r.status, 400, "{}", r.code());
    assert_eq!(ts.door.count("login"), 1);
}

#[test]
fn version_is_checked_before_key() {
    let ts = TestServer::start();
    let r = ts.http().with_version(None).get("/api/v1/me");
    assert_api_error(&r, 403, "app_too_old");
    assert_eq!(r.json()["error"]["min_app_version"], "0.1.0");
    assert_api_error(
        &ts.http().with_version(Some("0.0.9")).get("/api/v1/me"),
        403,
        "app_too_old",
    );
    assert_api_error(
        &ts.http()
            .with_version(None)
            .with_token("gp1_wrong")
            .post("/api/v1/logout", &json!({})),
        403,
        "app_too_old",
    );

    set_setting(&ts, "min_app_version", json!("0.2.0"));
    assert_api_error(
        &ts.login_on(INSTALL_A, "김시험", "0420", None),
        403,
        "app_too_old",
    );
    assert_eq!(ts.door.count("login"), 0);
    assert_eq!(ts.http().get("/api/v1/hello").status, 200);
}

#[test]
fn no_key_is_401() {
    let ts = TestServer::start();
    let http = ts.http();
    let bogus = http.with_token("gp1_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    let basic = http.with_header("Authorization", "Basic Z3AxXw==");
    let refused = [
        ("me", http.get("/api/v1/me")),
        ("lists", http.get("/api/v1/lists")),
        ("logout", http.post("/api/v1/logout", &json!({}))),
        ("me bogus", bogus.get("/api/v1/me")),
        ("lists bogus", bogus.get("/api/v1/lists")),
        ("logout bogus", bogus.post("/api/v1/logout", &json!({}))),
        ("me basic", basic.get("/api/v1/me")),
    ];
    for (what, r) in &refused {
        assert_eq!(r.status, 401, "{what}");
        assert_eq!(r.code(), "unauthorized", "{what}");
    }
}

#[test]
fn login_is_503_in_every_write_stop_state() {
    let ts = TestServer::start();
    let token = login_ok(&ts, INSTALL_A, "김시험", "0420");
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "0420");
    let asked = ts.door.count("login");

    for code in ["moving", "clock_wrong"] {
        match code {
            "moving" => ts.state.mode.set_moving(true),
            _ => ts.state.mode.set_clock_wrong(true),
        }
        assert_api_error(&ts.login_on(INSTALL_C, "이시험", "1357", None), 503, code);
        assert_api_error(&wait(&ts, &ticket), 503, code);
        assert_api_error(&logout(&ts, &token), 503, code);
        assert_eq!(ts.door.count("login"), asked, "{code}");
        assert_eq!(me(&ts, &token).status, 200, "{code}");
        assert_eq!(
            ts.http().with_token(&token).get("/api/v1/lists").status,
            200,
            "{code}"
        );
        ts.state.mode.set_moving(false);
        ts.state.mode.set_clock_wrong(false);
    }
    assert_eq!(
        session_of(&ts, &token).2,
        None,
        "멈춤 동안의 logout은 열쇠를 안 끝내요"
    );

    ts.state.mode.enter_not_active(T0);
    assert_api_error(
        &ts.login_on(INSTALL_C, "이시험", "1357", None),
        503,
        "not_active",
    );
    assert_api_error(&me(&ts, &token), 503, "not_active");
    assert_api_error(
        &ts.http().with_token(&token).get("/api/v1/lists"),
        503,
        "not_active",
    );
    assert_api_error(
        &ts.http()
            .with_version(None)
            .with_token("gp1_wrong")
            .get("/api/v1/me"),
        503,
        "not_active",
    );
    assert_api_error(
        &ts.http().with_version(None).post(
            "/api/v1/login",
            &json!({"name": "김시험", "pin": "0420", "install_id": INSTALL_C}),
        ),
        503,
        "not_active",
    );
    assert_eq!(ts.door.count("login"), asked);
}

#[test]
fn secrets_never_in_logs_events_or_door_records() {
    let ts = TestServer::start();
    ts.door.set_pin("김시험", "73519046");
    let token = login_ok(&ts, INSTALL_A, "김시험", "73519046");
    assert_api_error(
        &ts.login_on(INSTALL_A, "김시험", "86420975", None),
        401,
        "bad_credentials",
    );
    let ticket = login_pending(&ts, INSTALL_B, "김시험", "73519046");
    approve(&ts, device_id_of(&ts, INSTALL_B));
    let r = wait(&ts, &ticket);
    assert_eq!(r.status, 200);
    let second = token_in(&r.json(), "token");
    assert_eq!(me(&ts, &second).status, 200);

    let logs = ts.log.lines().join("\n");
    let events = cells(&ts, "events").join("\n");
    let door = format!("{:?}", ts.door.seen());
    assert!(!logs.is_empty() && !events.is_empty() && !door.is_empty());
    for (what, hay) in [("로그", &logs), ("기록", &events), ("입구 기록", &door)] {
        for needle in [
            "73519046",
            "86420975",
            "TEST-DOOR-KEY",
            token.as_str(),
            ticket.as_str(),
            second.as_str(),
        ] {
            assert!(!hay.contains(needle), "{what}에 비밀이 남았어요");
        }
    }
}
