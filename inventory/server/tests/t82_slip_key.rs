//! 판매 ② 계획 A Task 9: 접수 열쇠를 입구에 맡기기(약속 0-3 · 1-6 · 4-4)와 되살리기에서 받기. 열쇠는 데이터 폴더의
//! `slip.key`에만 있고 DB·백업에는 없어요. 손님·장부 값은 모두 지어낸 것이에요.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use goodphone_server::backup::{self, delta, full};
use goodphone_server::db::settings;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::door::{CallClass, DoorState};
use goodphone_server::ops;
use goodphone_server::restore::{self, Pick};
use goodphone_server::setup::gate::SETUP_COOKIE;
use goodphone_server::slip::lock;
use goodphone_server::slip::row::COLS;
use goodphone_server::slip::{lists, names};
use goodphone_server::testkit::{seed, Http, Opts, Resp, TestServer, DOOR_KEY, T0};
use rusqlite::params;
use serde_json::{json, Value};
use std::io::Write;
use std::net::TcpStream;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const KIM: (&str, &str) = ("김시험", "0420");
const ADMIN_PIN: &str = "735190";
const DOOR_URL: &str = "https://script.google.com/macros/s/TEST/exec";
const MIN: Duration = Duration::from_secs(60);

fn heads() -> Vec<&'static str> {
    let mut h = vec!["순번", "줄"];
    h.extend(COLS);
    h
}

/// 장부 머리글 · 대리점 `SK|AB` · 매장 이름표 · 명단 사본 · 장부 연결 표시.
fn prepare(ts: &TestServer) {
    ts.door.set_ledger(&heads(), &[]);
    let cd = seed::place_id(ts, "창동");
    let roster = json!({
        "at": T0,
        "staff": [{"name": "김시험", "home_store": "창동", "test": false, "gen": "g1", "dup": false}],
        "stores": ["창동"]
    });
    ts.write(|tx| {
        names::put_kind(tx, "agency", &[("SK|AB".into(), "AB".into())], T0)?;
        names::put_kind(tx, "store", &[(cd.to_string(), "창동점".into())], T0)?;
        settings::set_json(
            tx,
            lists::SET_KEY,
            &json!({"tab": "굳폰", "title": "가짜 판매 장부", "set_at": T0, "missing": []}),
        )?;
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('roster', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![roster.to_string(), T0],
        )
    })
    .unwrap();
}

/// 접수를 보낼 수 있는 서버(뒤의 일은 시험이 직접 돌려요)와 출근한 직원의 열쇠.
fn server() -> (TestServer, String) {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    prepare(&ts);
    ts.work_today(KIM.0, "창동");
    let tok = ts.login(KIM.0, KIM.1);
    (ts, tok)
}

/// 검사 정답 파일의 바른 몸(새 `req`, 일련번호만 바꿔요).
fn body(serial: &str) -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = all["base"].clone();
    b["req"] = json!(goodphone_server::ids::new_uuid_v4());
    b["deal"]["serial"] = json!(serial);
    b
}

fn post_raw(ts: &TestServer, tok: &str, serial: &str) -> Resp {
    ts.http()
        .with_token(tok)
        .post("/api/v1/slips", &body(serial))
}

/// 접수 한 건(저장돼야 해요) → 접수번호.
fn post(ts: &TestServer, tok: &str, serial: &str) -> String {
    let r = post_raw(ts, tok, serial);
    assert_eq!(r.status, 200, "{} {}", r.code(), r.json());
    r.json()["slip"]["no"].as_str().unwrap().to_string()
}

fn key_path(ts: &TestServer) -> PathBuf {
    ts.state.cfg.data_dir.join(lock::KEY_FILE)
}

/// 데이터 폴더의 열쇠 파일(32바이트).
fn key_of(ts: &TestServer) -> [u8; 32] {
    std::fs::read(key_path(ts))
        .expect("열쇠 파일")
        .try_into()
        .expect("32바이트")
}

/// `local_kv`의 맡긴 표시(글 그대로).
fn escrow_mark(ts: &TestServer) -> Option<String> {
    ts.read(|c| {
        c.query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [lock::ESCROW_KV],
            |r| r.get(0),
        )
        .ok()
    })
}

/// 저장된 접수(만든 차례): (장부 상태, 마지막 실패).
fn states(ts: &TestServer) -> Vec<(String, Option<String>)> {
    ts.read(|c| {
        let mut s = c
            .prepare(
                "SELECT s.ledger_state, o.last_err FROM slips s
                 LEFT JOIN slip_out o ON o.slip_id = s.slip_id ORDER BY s.slip_id",
            )
            .unwrap();
        s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    })
}

fn wait_until(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(secs);
    while !ok() {
        assert!(Instant::now() < until, "{secs}초 안에 {what}이 안 됐어요");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn key_escrowed_once() {
    let (ts, tok) = server();
    // 열쇠 파일이 없으면 맡길 것도 없어요(뒤의 일이 열쇠를 만들지 않아요).
    ts.tick();
    assert_eq!(ts.door.count("vault_put"), 0);
    assert!(!key_path(&ts).exists());
    post(&ts, &tok, "4812401");
    let key = key_of(&ts);
    assert_eq!(escrow_mark(&ts), None);
    let did = ts.tick();
    assert!(did.contains(&"slip_key"), "{did:?}");
    assert_eq!(
        ts.door.vault().as_deref(),
        Some(BASE64.encode(key).as_str())
    );
    assert_eq!(escrow_mark(&ts), Some(lock::fingerprint(&key)));
    // 다음 시계는 부르지 않아요.
    let did = ts.tick();
    assert!(!did.contains(&"slip_key"), "{did:?}");
    assert_eq!(ts.door.count("vault_put"), 1);
    // 맡긴 표시가 다른 열쇠의 것이면(되살린 DB 등) 다시 맡겨요. 같은 열쇠라 입구는 그대로 받아요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE local_kv SET value = 'ffffffffffffffff' WHERE key = ?1",
            [lock::ESCROW_KV],
        )
    })
    .unwrap();
    ts.tick();
    assert_eq!(ts.door.count("vault_put"), 2);
    assert_eq!(escrow_mark(&ts), Some(lock::fingerprint(&key)));
    assert_eq!(
        ts.door.vault().as_deref(),
        Some(BASE64.encode(key).as_str())
    );
}

#[test]
fn vault_exists_is_quiet() {
    let (ts, tok) = server();
    let other = BASE64.encode([7u8; 32]);
    ts.run(ts.state.door.vault_put(&other)).expect("다른 열쇠");
    post(&ts, &tok, "4812401");
    ts.tick();
    assert_eq!(ts.door.count("vault_put"), 2);
    // 입구의 열쇠는 그대로, 맡긴 표시는 없고, 오류 표에 한 줄.
    assert_eq!(ts.door.vault().as_deref(), Some(other.as_str()));
    assert_eq!(escrow_mark(&ts), None);
    let rows: Vec<_> = ts
        .state
        .core
        .errors()
        .into_iter()
        .filter(|r| r.code == "slip_key_escrow")
        .collect();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].n, 1);
    // 10분 안에는 다시 부르지 않아요. 접수는 계속 받아요.
    ts.advance(MIN);
    ts.tick();
    assert_eq!(ts.door.count("vault_put"), 2);
    post(&ts, &tok, "4812402");
    assert_eq!(
        states(&ts),
        vec![("sent".to_string(), None), ("sent".to_string(), None)]
    );
    // 10분 뒤 다시 해 봐요(오류 표는 같은 줄의 수만 올라요).
    ts.advance(10 * MIN);
    ts.tick();
    assert_eq!(ts.door.count("vault_put"), 3);
    let rows: Vec<_> = ts
        .state
        .core
        .errors()
        .into_iter()
        .filter(|r| r.code == "slip_key_escrow")
        .collect();
    assert_eq!((rows.len(), rows[0].n), (1, 2));
}

/// 옛 서버: 설치 끝 → 전체 백업 → 장부가 바빠 못 넣은 접수 하나(→ `wait`) → (맡기기) → 바뀐 줄 백업.
fn old_server(escrow: bool) -> TestServer {
    let (ts, tok) = server();
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    ts.door.ledger_fail("ledger_busy", 1);
    post(&ts, &tok, "4812401");
    assert_eq!(states(&ts)[0].0, "wait");
    if escrow {
        // 뒤의 일 시계 한 번: 바뀐 줄 백업과 열쇠 맡기기를 함께 해요.
        let did = ts.tick();
        assert!(
            did.contains(&"delta") && did.contains(&"slip_key"),
            "{did:?}"
        );
        assert!(ts.door.vault().is_some());
    } else {
        let plan = delta::delta_due(&ts.state, ts.state.clock.now_ms()).expect("바뀜 있음");
        ts.run(delta::run_delta(&ts.state, plan))
            .unwrap_or_else(|e| panic!("바뀐 줄 백업: {e:?}"));
    }
    ts
}

/// 같은 가짜 입구·시계를 쓰는 새 PC에서 입구로 되살려요: 목록 → 고르기 → `start` → `staged` → 멈춤 3 → 다시 켜기.
fn restore_on_new_pc(old: &TestServer) -> TestServer {
    restore_with_key(old, None)
}

/// `restore_on_new_pc`인데, 되살리기 앞에 새 PC 데이터 폴더에 열쇠 파일을 먼저 둬요(`pre`).
fn restore_with_key(old: &TestServer, pre: Option<[u8; 32]>) -> TestServer {
    let ts2 = TestServer::start_with(Opts {
        world: false,
        jobs: false,
        door: Some(old.door.clone()),
        clock: Some(old.clock.clone()),
        ..Opts::default()
    });
    ts2.write(|tx| {
        settings::set_json(tx, "door_url", &json!(DOOR_URL))?;
        settings::set_json(tx, "door_key", &json!(DOOR_KEY))
    })
    .expect("입구 설정");
    ts2.state
        .settings
        .reload_sync(&ts2.state.db)
        .expect("설정 다시 읽기");
    assert!(!key_path(&ts2).exists());
    if let Some(k) = pre {
        lock::write_key(&ts2.state.cfg.data_dir, &k).expect("먼저 둔 열쇠");
    }
    let list = ts2
        .run(ts2.state.door.call_without_epoch(
            "backup_list",
            json!({"admin_pin": ADMIN_PIN}),
            CallClass::Person,
        ))
        .expect("목록");
    let pick: Pick = restore::pick_from_list(&list, None).expect("고를 것");
    // [PC 옮기기]의 마지막 백업은 전체 하나로 끝날 수 있어요(그 뒤에 바뀐 줄이 없으면).
    assert!(pick.delta.is_some() || old.state.mode.moving());
    let st = ts2.state.clone();
    ts2.run(async move { restore::start(&st, ADMIN_PIN.to_string(), pick) })
        .expect("시작");
    wait_until("staged", 30, || {
        let p = ts2
            .state
            .core
            .restore
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        assert_ne!(p.state, "failed", "되살리기 실패: {:?}", p.error);
        p.state == "staged"
    });
    wait_until("멈춤 3", 10, || {
        ts2.state.core.exit_requested() == Some(3)
    });
    ts2.restart()
}

#[test]
fn restore_brings_key() {
    let old = old_server(true);
    let key = key_of(&old);
    let adds = old.door.count("ledger_add");
    let ts2 = restore_on_new_pc(&old);
    assert_eq!(key_of(&ts2), key);
    // 다시 넣기 차례(slip_out)는 백업에 없어서 되살린 접수는 '실패 0번, 지금 보낼 때'예요
    assert_eq!(states(&ts2), vec![("wait".to_string(), None)]);
    ts2.advance(MIN);
    ts2.tick();
    assert_eq!(states(&ts2), vec![("sent".to_string(), None)]);
    assert_eq!(old.door.count("ledger_add"), adds + 1);
    let v = ts2.pc_admin().get("/pc/api/ledger").json();
    assert_eq!(v["key"], "ok");
    // 로그에는 결과 코드만, 열쇠는 없어요.
    let b64 = BASE64.encode(key);
    let lines = ts2.state.log.lines();
    assert!(
        lines
            .iter()
            .any(|l| l.contains("restore_slip_key") && l.contains("ok")),
        "{lines:?}"
    );
    for l in lines.iter().chain(old.state.log.lines().iter()) {
        assert!(!l.contains(&b64), "로그에 열쇠가 있어요");
    }
}

#[test]
fn restore_without_vault_marks_key_missing() {
    let old = old_server(false);
    assert_eq!(old.door.vault(), None);
    let ts2 = restore_on_new_pc(&old);
    assert!(!key_path(&ts2).exists());
    ts2.advance(MIN);
    ts2.tick();
    assert_eq!(
        states(&ts2),
        vec![("wait".to_string(), Some("key_missing".to_string()))]
    );
    // 뒤의 일은 열쇠를 새로 만들지도, 맡기지도 않아요.
    assert!(!key_path(&ts2).exists());
    assert_eq!(old.door.count("vault_put"), 0);
    assert!(ts2
        .state
        .log
        .lines()
        .iter()
        .any(|l| l.contains("restore_slip_key") && l.contains("no_vault")));
    let admin = ts2.pc_admin();
    let v = admin.get("/pc/api/ledger").json();
    assert_eq!(v["key"], "missing");
    let notices = admin.get("/pc/api/session").json()["notices"].clone();
    assert!(
        notices
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["code"] == "slip_key"),
        "{notices}"
    );
}

#[test]
fn no_key_with_slips_refuses() {
    let (ts, tok) = server();
    post(&ts, &tok, "4812401");
    std::fs::remove_file(key_path(&ts)).unwrap();
    let ts = ts.restart();
    let r = post_raw(&ts, &tok, "4812402");
    assert_eq!((r.status, r.code()), (503, "slip_key_missing".to_string()));
    assert!(!key_path(&ts).exists());
    assert_eq!(states(&ts).len(), 1);
}

/// 바이트 줄 안에 `needle`이 있는지.
fn has(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

#[test]
fn backup_has_no_key() {
    let (ts, tok) = server();
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    post(&ts, &tok, "4812401");
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    post(&ts, &tok, "4812402");
    let key = key_of(&ts);
    let plan = delta::delta_due(&ts.state, ts.state.clock.now_ms()).expect("바뀜 있음");
    ts.run(delta::run_delta(&ts.state, plan))
        .unwrap_or_else(|e| panic!("바뀐 줄 백업: {e:?}"));
    let secrets: Vec<Vec<u8>> = ts.read(|c| {
        let mut s = c
            .prepare("SELECT secret FROM slips ORDER BY slip_id")
            .unwrap();
        s.query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    });
    let hex_lower: String = key.iter().map(|b| format!("{b:02x}")).collect();
    let needles: Vec<Vec<u8>> = vec![
        key.to_vec(),
        BASE64.encode(key).into_bytes(),
        hex_lower.clone().into_bytes(),
        hex_lower.to_uppercase().into_bytes(),
    ];
    let folders = ts.door.drive_backups();
    let mut saw_delta = false;
    for f in &folders {
        let gz: Vec<u8> = f.parts.values().flatten().copied().collect();
        let plain = backup::gunzip(&gz, 256 << 20).expect("풀기");
        for n in &needles {
            assert!(!has(&plain, n), "{}에 열쇠가 있어요", f.backup_id);
        }
        if f.backup_id.starts_with("delta") {
            saw_delta = true;
            let v: Value = serde_json::from_slice(&plain).expect("JSON");
            let t = v["tables"]
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["name"] == "slips")
                .expect("slips 표");
            let at = t["columns"]
                .as_array()
                .unwrap()
                .iter()
                .position(|c| c == "secret")
                .expect("secret 칸");
            let rows = t["rows"].as_array().unwrap();
            assert_eq!(rows.len(), 1, "전체 뒤의 접수 하나");
            let cell = &rows[0][at];
            let got = BASE64.decode(cell["b64"].as_str().expect("b64")).unwrap();
            assert_eq!(got, secrets[1]);
        }
    }
    assert!(saw_delta);
}

fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{} {}", r.code(), r.json());
    r.json()
}

/// 데이터 폴더의 `slip.key.bak-*` 파일들의 내용.
fn baks(ts: &TestServer) -> Vec<Vec<u8>> {
    let mut out: Vec<Vec<u8>> = std::fs::read_dir(&ts.state.cfg.data_dir)
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with(&format!("{}.bak-", lock::KEY_FILE))
        })
        .map(|e| std::fs::read(e.path()).unwrap())
        .collect();
    out.sort();
    out
}

fn slip_key_notice(ts: &TestServer) -> Option<String> {
    let v = ts.pc_admin().get("/pc/api/session").json();
    v["notices"]
        .as_array()?
        .iter()
        .find(|n| n["code"] == "slip_key")
        .map(|n| n["message"].as_str().unwrap().to_string())
}

/// 되살리기 때 입구가 답하지 않아 열쇠를 못 받았어도, 관리자가 열쇠를 다시 받으면 못 보낸 접수가 바로 나가요.
#[test]
fn key_fetch_after_restore_miss() {
    let old = old_server(true);
    let key = key_of(&old);
    old.door.set_op_mode("vault_get", FakeMode::NoAnswer);
    let ts2 = restore_on_new_pc(&old);
    old.door.set_op_mode("vault_get", FakeMode::Normal);
    assert!(!key_path(&ts2).exists());
    ts2.advance(MIN);
    ts2.tick();
    assert_eq!(
        states(&ts2),
        vec![("wait".to_string(), Some("key_missing".to_string()))]
    );
    let admin = ts2.pc_admin();
    let r = admin.post("/pc/api/ledger/key", &json!({"admin_pin": "000000"}));
    assert_eq!(r.code(), "bad_credentials");
    assert!(!key_path(&ts2).exists());
    let v = ok(&admin.post("/pc/api/ledger/key", &json!({"admin_pin": ADMIN_PIN})));
    assert_eq!(v["key"], "ok");
    assert_eq!(key_of(&ts2), key);
    assert_eq!(slip_key_notice(&ts2), None);
    ts2.tick();
    assert_eq!(states(&ts2), vec![("sent".to_string(), None)]);
}

/// 열쇠 파일이 접수와 맞지 않으면 `wrong`으로 알리고, 그 열쇠로는 새 접수를 잠그지 않아요. 맡긴 열쇠를 다시 받으면
/// 틀린 열쇠는 `.bak`으로 남기고 바꿔요.
#[test]
fn wrong_key_is_found_and_fetched() {
    let (ts, tok) = server();
    post(&ts, &tok, "4812401");
    let key = key_of(&ts);
    ts.tick();
    assert_eq!(
        ts.door.vault().as_deref(),
        Some(BASE64.encode(key).as_str())
    );
    std::fs::write(key_path(&ts), [9u8; 32]).unwrap();
    let ts = ts.restart();
    let admin = ts.pc_admin();
    assert_eq!(admin.get("/pc/api/ledger").json()["key"], "wrong");
    assert_eq!(
        slip_key_notice(&ts).as_deref(),
        Some("접수 열쇠가 맞지 않아요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [열쇠 다시 받기]를 눌러 주세요")
    );
    let r = post_raw(&ts, &tok, "4812402");
    assert_eq!((r.status, r.code()), (503, "slip_key_missing".to_string()));
    let v = ok(&admin.post("/pc/api/ledger/key", &json!({"admin_pin": ADMIN_PIN})));
    assert_eq!(v["key"], "ok");
    assert_eq!(key_of(&ts), key);
    assert_eq!(baks(&ts), vec![vec![9u8; 32]]);
    post(&ts, &tok, "4812402");
    assert_eq!(states(&ts).len(), 2);
}

/// 맡긴 열쇠가 지금 접수와 맞지 않으면 바꾸지 않아요(409 `bad_state` + `vault_wrong`). 맡긴 것이 없으면 `no_vault`.
#[test]
fn key_fetch_refuses_other_key() {
    let (ts, tok) = server();
    let admin = ts.pc_admin();
    let r = admin.post("/pc/api/ledger/key", &json!({"admin_pin": ADMIN_PIN}));
    assert_eq!((r.status, r.code()), (409, "bad_state".to_string()));
    assert_eq!(r.json()["error"]["door_code"], "no_vault");
    ts.run(ts.state.door.vault_put(&BASE64.encode([7u8; 32])))
        .expect("다른 열쇠");
    post(&ts, &tok, "4812401");
    let key = key_of(&ts);
    let r = admin.post("/pc/api/ledger/key", &json!({"admin_pin": ADMIN_PIN}));
    assert_eq!((r.status, r.code()), (409, "bad_state".to_string()));
    assert_eq!(r.json()["error"]["door_code"], "vault_wrong");
    assert_eq!(key_of(&ts), key);
    assert!(baks(&ts).is_empty());
}

/// 새 PC에 먼저 생긴 열쇠가 있어도, 되살린 접수에 맞는 맡긴 열쇠로 바꿔요(먼저 있던 것은 `.bak`).
#[test]
fn restore_swaps_fresh_key_for_vault_key() {
    let old = old_server(true);
    let key = key_of(&old);
    let ts2 = restore_with_key(&old, Some([9u8; 32]));
    assert_eq!(key_of(&ts2), key);
    assert_eq!(baks(&ts2), vec![vec![9u8; 32]]);
    assert!(ts2
        .state
        .log
        .lines()
        .iter()
        .any(|l| l.contains("restore_slip_key") && l.contains("replaced")));
    ts2.advance(MIN);
    ts2.tick();
    assert_eq!(states(&ts2), vec![("sent".to_string(), None)]);
}

/// 같은 PC에 되살리기: 입구에는 옛 열쇠가 맡겨져 있어도, 이 PC의 열쇠가 되살린 접수에 맞으면 그대로 둬요.
#[test]
fn restore_keeps_key_that_fits() {
    let old = old_server(false);
    let key = key_of(&old);
    let other = BASE64.encode([7u8; 32]);
    old.run(old.state.door.vault_put(&other)).expect("옛 열쇠");
    let ts2 = restore_with_key(&old, Some(key));
    assert_eq!(key_of(&ts2), key);
    assert!(baks(&ts2).is_empty());
    ts2.advance(MIN);
    ts2.tick();
    assert_eq!(states(&ts2), vec![("sent".to_string(), None)]);
}

/// 입구에 다른 열쇠가 이미 있어 맡기지 못하면 관리자 화면 맨 위에 알려요.
#[test]
fn escrow_refused_is_noticed() {
    let (ts, tok) = server();
    ts.run(ts.state.door.vault_put(&BASE64.encode([7u8; 32])))
        .expect("다른 열쇠");
    post(&ts, &tok, "4812401");
    assert_eq!(slip_key_notice(&ts), None);
    ts.tick();
    assert_eq!(
        slip_key_notice(&ts).as_deref(),
        Some("접수 열쇠를 입구에 맡기지 못했어요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [이 PC 열쇠 맡기기]를 눌러 주세요")
    );
}

/// 막다른 길 풀기: 입구에 옛 열쇠가 있어 맡기지 못하면(`vault_exists`) 관리자가 비밀번호로 이 PC 열쇠를 바꿔
/// 맡겨요. 틀린 비밀번호는 아무것도 안 바꾸고, 맡긴 뒤에는 알림이 사라지고 다시 부르지 않아요.
#[test]
fn escrow_dead_end_admin_puts_key() {
    let (ts, tok) = server();
    let other = BASE64.encode([7u8; 32]);
    ts.run(ts.state.door.vault_put(&other)).expect("다른 열쇠");
    post(&ts, &tok, "4812401");
    ts.tick();
    let admin = ts.pc_admin();
    let v = admin.get("/pc/api/ledger").json();
    assert_eq!(
        (
            v["key"].as_str(),
            v["escrow_failed"].as_bool(),
            v["escrow_clash"].as_bool()
        ),
        (Some("unescrowed"), Some(true), Some(true))
    );
    let r = admin.post("/pc/api/ledger/key/put", &json!({"admin_pin": "000000"}));
    assert_eq!(r.code(), "bad_credentials");
    assert_eq!(ts.door.vault().as_deref(), Some(other.as_str()));
    let v = ok(&admin.post("/pc/api/ledger/key/put", &json!({"admin_pin": ADMIN_PIN})));
    assert_eq!(
        (
            v["key"].as_str(),
            v["escrow_failed"].as_bool(),
            v["escrow_clash"].as_bool()
        ),
        (Some("ok"), Some(false), Some(false))
    );
    let mine = BASE64.encode(key_of(&ts));
    assert_eq!(ts.door.vault().as_deref(), Some(mine.as_str()));
    // 밀려난 열쇠는 입구 옛 목록에 남아요(새 눈 I2).
    assert_eq!(ts.door.vault_old(), vec![other.clone()]);
    assert_eq!(escrow_mark(&ts), Some(lock::fingerprint(&key_of(&ts))));
    assert_eq!(slip_key_notice(&ts), None);
    let n = ts.door.count("vault_put");
    ts.advance(11 * MIN);
    ts.tick();
    assert_eq!(ts.door.count("vault_put"), n);
    // 접수가 계속 같은 열쇠로 잠겨요.
    post(&ts, &tok, "4812402");
    assert_eq!(states(&ts).len(), 2);
}

/// 입구가 잠깐 안 닿아 맡기지 못한 것은 바꿔 맡기기 알림을 띄우지 않아요: 알림·단추는 입구에 다른 열쇠가 있을
/// 때(`vault_exists`)만이에요(새 눈 I2).
#[test]
fn escrow_down_is_not_clash() {
    let (ts, tok) = server();
    ts.door.set_op_mode("vault_put", FakeMode::NoAnswer);
    post(&ts, &tok, "4812401");
    ts.tick();
    let v = ts.pc_admin().get("/pc/api/ledger").json();
    assert_eq!(
        (
            v["key"].as_str(),
            v["escrow_failed"].as_bool(),
            v["escrow_clash"].as_bool()
        ),
        (Some("unescrowed"), Some(true), Some(false))
    );
    assert_eq!(slip_key_notice(&ts), None);
}

/// 입구 열쇠가 바꿔 맡겨져 지금 열쇠가 접수에 맞지 않아도, [열쇠 다시 받기]는 옛 목록에서 맞는 열쇠를 찾아요(새 눈 I2).
#[test]
fn key_fetch_finds_old_key() {
    let (ts, tok) = server();
    post(&ts, &tok, "4812401");
    ts.tick();
    let key = key_of(&ts);
    assert_eq!(ts.door.vault(), Some(BASE64.encode(key)));
    let other = BASE64.encode([7u8; 32]);
    assert!(ts
        .run(ts.state.door.vault_replace(&other, ADMIN_PIN))
        .expect("바꿔 맡기기"));
    std::fs::remove_file(key_path(&ts)).unwrap();
    let v = ok(&ts
        .pc_admin()
        .post("/pc/api/ledger/key", &json!({"admin_pin": ADMIN_PIN})));
    assert_eq!(v["key"], "ok");
    assert_eq!(key_of(&ts), key);
}

/// 되살리기도 입구의 지금 열쇠가 되살린 접수에 맞지 않으면 옛 목록에서 맞는 열쇠를 찾아요(새 눈 I2).
#[test]
fn restore_finds_old_key() {
    let old = old_server(true);
    let key = key_of(&old);
    let other = BASE64.encode([7u8; 32]);
    assert!(old
        .run(old.state.door.vault_replace(&other, ADMIN_PIN))
        .expect("바꿔 맡기기"));
    let ts2 = restore_on_new_pc(&old);
    assert_eq!(key_of(&ts2), key);
    ts2.advance(MIN);
    ts2.tick();
    assert_eq!(states(&ts2), vec![("sent".to_string(), None)]);
}

/// 이 PC에 열쇠 파일이 없거나 지금 접수를 못 풀면 맡기지 않아요(409 `bad_state`, 입구를 부르지 않아요).
#[test]
fn key_put_refuses_without_fitting_key() {
    let (ts, tok) = server();
    post(&ts, &tok, "4812401");
    let admin = ts.pc_admin();
    std::fs::write(key_path(&ts), [9u8; 32]).unwrap();
    let n = ts.door.count("vault_put");
    let r = admin.post("/pc/api/ledger/key/put", &json!({"admin_pin": ADMIN_PIN}));
    assert_eq!((r.status, r.code()), (409, "bad_state".to_string()));
    std::fs::remove_file(key_path(&ts)).unwrap();
    let r = admin.post("/pc/api/ledger/key/put", &json!({"admin_pin": ADMIN_PIN}));
    assert_eq!((r.status, r.code()), (409, "bad_state".to_string()));
    assert_eq!(ts.door.count("vault_put"), n);
}

/// 설치를 마친 서버(설치 화면도 켜요) → (서버, 출근한 직원의 열쇠, 설치 화면 세션 쿠키).
fn finished_server() -> (TestServer, String, String) {
    let ts = TestServer::start_with(Opts {
        setup: true,
        jobs: false,
        ..Opts::default()
    });
    prepare(&ts);
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    ts.work_today(KIM.0, "창동");
    let tok = ts.login(KIM.0, KIM.1);
    let r = ts
        .setup()
        .post("/setup/api/login", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200, "설치 화면 로그인");
    let cookie = format!("{SETUP_COOKIE}={}", r.cookie(SETUP_COOKIE).expect("쿠키"));
    (ts, tok, cookie)
}

/// 설치 화면의 [PC 옮기기].
fn press_move(setup: &Http) -> Resp {
    setup.post("/setup/api/move", &json!({ "on": true }))
}

/// [PC 옮기기]를 누르고, 서버가 열쇠를 맡기기 시작하면 답을 기다리지 않고 화면을 닫아요.
fn press_move_and_close(ts: &TestServer, cookie: &str) {
    let base = ts.setup_base.clone().expect("설치 화면");
    let host = base.trim_start_matches("http://");
    let body = json!({ "on": true }).to_string();
    let mut s = TcpStream::connect(host).expect("연결");
    let head = format!(
        "POST /setup/api/move HTTP/1.1\r\nHost: {host}\r\nOrigin: {base}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
        body.len()
    );
    s.write_all(format!("{head}{body}").as_bytes())
        .expect("보내기");
    wait_until("맡기기 시작", 10, || ts.door.count("vault_put") > 0);
    assert!(ts.state.mode.moving());
}

fn message(r: &Resp) -> String {
    r.json()["error"]["message"]
        .as_str()
        .unwrap_or_default()
        .to_string()
}

fn wait_last_backup(setup: &Http) {
    wait_until("마지막 백업", 20, || {
        setup.get("/setup/api/state").json()["last_full"]["ok"] == json!(true)
    });
}

/// 첫 접수 바로 뒤(뒤의 일 시계가 돌기 전)에 [PC 옮기기]를 눌러도, 마지막 백업보다 먼저 접수 열쇠를 입구에 한 번
/// 맡겨요. 그래서 새 PC가 그 접수를 읽어요(BRIDGE-1).
#[test]
fn moving_escrows_the_key_before_the_last_backup() {
    let (ts, tok, cookie) = finished_server();
    let setup = ts.setup().with_cookie(&cookie);
    post(&ts, &tok, "4812401");
    let key = key_of(&ts);
    assert_eq!((ts.door.vault(), escrow_mark(&ts)), (None, None));
    let r = press_move(&setup);
    assert_eq!(r.status, 200, "{} {}", r.code(), message(&r));
    assert_eq!(r.json(), json!({ "moving": true, "backup": "running" }));
    wait_last_backup(&setup);
    assert!(ts.state.mode.moving());
    assert_eq!(ts.door.vault(), Some(BASE64.encode(key)));
    assert_eq!(escrow_mark(&ts), Some(lock::fingerprint(&key)));
    let ops: Vec<String> = ts.door.seen().into_iter().map(|s| s.op).collect();
    let put: Vec<usize> = (0..ops.len()).filter(|i| ops[*i] == "vault_put").collect();
    let backup = ops.iter().position(|op| op.starts_with("backup_"));
    assert_eq!(put.len(), 1, "{ops:?}");
    assert!(backup.is_some_and(|at| put[0] < at), "{ops:?}");
    // 새 PC에서 되살리면 접수 열쇠도 와요.
    let ts2 = restore_on_new_pc(&ts);
    assert_eq!(key_of(&ts2), key);
    let v = ts2.pc_admin().get("/pc/api/ledger").json();
    assert_eq!(v["key"], "ok");
}

/// 접수를 한 번도 안 받았으면 맡길 열쇠가 없어요: 입구를 부르지 않고 그대로 옮겨요(BRIDGE-1).
#[test]
fn moving_without_slips_has_no_key_to_escrow() {
    let (ts, _tok, cookie) = finished_server();
    let setup = ts.setup().with_cookie(&cookie);
    ts.door.set_op_mode("vault_put", FakeMode::NoAnswer);
    assert_eq!(press_move(&setup).status, 200);
    wait_last_backup(&setup);
    assert!(ts.state.mode.moving());
    assert_eq!(ts.door.count("vault_put"), 0);
    assert!(!key_path(&ts).exists());
}

/// 접수 열쇠를 못 맡기면 옮기지 않고 까닭과 할 일을 말해요. 서버는 평소대로 접수를 받고, 다시 누르면 10분을 기다리지
/// 않고 바로 다시 맡겨 봐요(BRIDGE-1).
#[test]
fn moving_stops_when_the_key_cannot_be_escrowed() {
    let (ts, tok, cookie) = finished_server();
    let setup = ts.setup().with_cookie(&cookie);
    ts.door.set_op_mode("vault_put", FakeMode::NoAnswer);
    post(&ts, &tok, "4812401");
    // 뒤의 일이 이미 한 번 실패했어요(그 뒤 10분은 다시 안 해 봐요).
    ts.tick();
    assert!(ts.state.slip.escrow_failed());
    let backups = ts.door.drive_backups().len();
    let r = press_move(&setup);
    assert_eq!((r.status, r.code()), (503, "attendance_down".to_string()));
    assert_eq!(
        message(&r),
        "접수 열쇠를 출퇴근에 맡기지 못해서 옮기기를 시작하지 않았어요. 인터넷과 출퇴근 연결을 확인하고 [PC 옮기기]를 다시 눌러 주세요"
    );
    assert!(!ts.state.mode.moving());
    let v = setup.get("/setup/api/state").json();
    assert_eq!(
        (&v["mode"], &v["moving_since"]),
        (&json!("normal"), &Value::Null)
    );
    post(&ts, &tok, "4812402");
    assert_eq!(ts.door.drive_backups().len(), backups);
    // 연결이 돌아온 뒤 다시 눌러요.
    ts.door.set_op_mode("vault_put", FakeMode::Normal);
    let r = press_move(&setup);
    assert_eq!(r.status, 200, "{} {}", r.code(), message(&r));
    wait_last_backup(&setup);
    assert_eq!(ts.door.vault(), Some(BASE64.encode(key_of(&ts))));
}

/// 입구에 다른 열쇠가 있어 못 맡기면 어디서 무엇을 눌러야 하는지 말해요. 누르면 옮길 수 있어요(BRIDGE-1).
#[test]
fn moving_says_where_to_put_the_key_when_another_is_there() {
    let (ts, tok, cookie) = finished_server();
    let setup = ts.setup().with_cookie(&cookie);
    ts.run(ts.state.door.vault_put(&BASE64.encode([7u8; 32])))
        .expect("다른 열쇠");
    post(&ts, &tok, "4812401");
    let r = press_move(&setup);
    assert_eq!((r.status, r.code()), (409, "bad_state".to_string()));
    assert_eq!(
        message(&r),
        "출퇴근에 다른 접수 열쇠가 있어서 옮기기를 시작하지 않았어요. PC 화면 [설정] ⑧ 판매 장부 연결에서 [이 PC 열쇠 맡기기]를 누르고 [PC 옮기기]를 다시 눌러 주세요"
    );
    assert!(!ts.state.mode.moving());
    ok(&ts
        .pc_admin()
        .post("/pc/api/ledger/key/put", &json!({"admin_pin": ADMIN_PIN})));
    assert_eq!(press_move(&setup).status, 200);
    wait_last_backup(&setup);
}

/// 접수에 맞지 않는 열쇠 파일(`wrong`)은 맡겨도 새 PC에 쓸모가 없어요. 맞는 열쇠는 입구에 있으니 옮기기를 막지
/// 않아요(BRIDGE-1).
#[test]
fn moving_is_not_stopped_by_a_wrong_key_file() {
    let (ts, tok, cookie) = finished_server();
    let setup = ts.setup().with_cookie(&cookie);
    post(&ts, &tok, "4812401");
    ts.tick();
    let key = key_of(&ts);
    std::fs::write(key_path(&ts), [9u8; 32]).unwrap();
    assert_eq!(press_move(&setup).status, 200);
    wait_last_backup(&setup);
    assert_eq!(ts.door.vault(), Some(BASE64.encode(key)));
}

/// 맡기는 동안 입구가 '재고 서버가 아니에요'라고 하면 그 말을 해요(인터넷 탓이 아니에요, BRIDGE-1).
#[test]
fn moving_says_not_active_when_the_door_says_so() {
    let (ts, tok, cookie) = finished_server();
    let setup = ts.setup().with_cookie(&cookie);
    post(&ts, &tok, "4812401");
    ts.door.set_op_mode("vault_put", FakeMode::NotActive);
    let r = press_move(&setup);
    assert_eq!((r.status, r.code()), (503, "not_active".to_string()));
    assert!(ts.state.mode.not_active());
    assert!(!ts.state.mode.moving());
}

/// 맡기는 답을 기다리다 설치 화면을 닫아도(연결 끊김), 못 맡겼으면 옮기는 중에서 나와요. 아니면 접수가 까닭 없이
/// 막힌 채로 남아요(BRIDGE-1).
#[test]
fn moving_lets_go_when_the_screen_is_closed() {
    let (ts, tok, cookie) = finished_server();
    post(&ts, &tok, "4812401");
    ts.door.set_op_mode("vault_put", FakeMode::NoAnswer);
    ts.door
        .set_delay(Some("vault_put"), None, Duration::from_millis(500));
    press_move_and_close(&ts, &cookie);
    wait_until("옮기는 중에서 나오기", 20, || {
        !ts.state.mode.moving()
    });
    post(&ts, &tok, "4812402");
}

/// 맡기는 답을 기다리다 화면을 다시 열어 [옮기기 취소] 뒤 [PC 옮기기]를 또 누르면, 먼저 누른 것이 늦게 실패해도 새로
/// 시작한 옮기기는 풀리지 않아요. 풀리면 '옮기는 중'이라고 답하고도 입고를 받아서, 그 입고가 새 PC에 없어요(BRIDGE-1).
#[test]
fn moving_again_is_not_undone_by_the_first_try() {
    let (ts, tok, cookie) = finished_server();
    let setup = ts.setup().with_cookie(&cookie);
    post(&ts, &tok, "4812401");
    ts.door
        .set_op_mode("vault_put", FakeMode::NonJson(DoorState::Unreachable));
    ts.door
        .set_delay(Some("vault_put"), None, Duration::from_millis(700));
    press_move_and_close(&ts, &cookie);
    let r = setup.post("/setup/api/move", &json!({ "on": false }));
    assert_eq!(r.status, 200);
    ts.clock.add(1_000);
    let r = std::thread::scope(|s| {
        // 두 번째 맡기기가 나간 뒤(첫 번째는 이미 실패했어요)부터 입구가 다시 돼요.
        s.spawn(|| {
            wait_until("두 번째 맡기기", 10, || {
                ts.door.count("vault_put") > 1
            });
            ts.door.set_op_mode("vault_put", FakeMode::Normal);
        });
        press_move(&setup)
    });
    assert_eq!(r.status, 200, "{} {}", r.code(), message(&r));
    assert!(ts.state.mode.moving());
    wait_last_backup(&setup);
    assert!(ts.state.mode.moving());
}
