//! 계획 3a Task 1: 가짜 입구의 운영 기능(백업·상태·업데이트·probe)과 판 번호 없는 부르기.
//! 조각은 시험 안에서 만든 바이트예요. 실패할 때 본문 전체를 찍지 않고 `code`만 찍어요.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use goodphone_server::clock;
use goodphone_server::door::{CallClass, Door, DoorErr, RawReply};
use goodphone_server::ids;
use goodphone_server::testkit::{TestServer, DOOR_KEY, T0};
use serde_json::{json, Value};
use std::time::Duration;

const DAY_MS: i64 = 86_400_000;
const ADMIN_PIN: &str = "735190";

fn epoch(ts: &TestServer) -> String {
    ts.state.settings.epoch()
}

/// 봉투를 직접 만들어 가짜 입구에 보내요(입구의 답을 그대로 봐요). `epoch`이 `None`이면 `null`이에요.
fn raw_with(ts: &TestServer, op: &str, fields: Value, epoch: Option<&str>) -> Value {
    let mut env = fields.as_object().cloned().unwrap_or_default();
    env.insert("key".into(), json!(DOOR_KEY));
    env.insert("op".into(), json!(op));
    env.insert("req".into(), json!(ids::new_uuid_v4()));
    env.insert("server".into(), json!(ts.state.server_id));
    env.insert("epoch".into(), epoch.map_or(Value::Null, Value::from));
    match ts.door.send(
        "https://script.google.com/macros/s/TEST/exec",
        &Value::Object(env),
        Duration::from_secs(5),
    ) {
        RawReply::Json(v) => v,
        _ => panic!("{op}: 답이 JSON이 아니에요"),
    }
}

fn raw(ts: &TestServer, op: &str, fields: Value) -> Value {
    let e = epoch(ts);
    raw_with(ts, op, fields, Some(&e))
}

/// 답의 코드(`ok:true`면 `"ok"`).
fn code(v: &Value) -> String {
    if v["ok"] == json!(true) {
        "ok".to_string()
    } else {
        v["code"].as_str().unwrap_or("?").to_string()
    }
}

fn full_id(ts: &TestServer, ms: i64) -> String {
    let date = clock::kst_date(ms).replace('-', "");
    format!("db-{date}-140503-{}", epoch(ts))
}

fn part(ts: &TestServer, id: &str, seq: u32, bytes: &[u8]) -> Value {
    raw(
        ts,
        "backup_part",
        json!({"backup_id": id, "seq": seq, "sha256": ids::sha256_hex(bytes), "data": B64.encode(bytes)}),
    )
}

/// 약속 4-7의 열세 칸.
fn manifest(
    ts: &TestServer,
    kind: &str,
    id: &str,
    parts: &[(u32, &[u8])],
    base: Option<&str>,
    created_at: i64,
) -> Value {
    let mut all = Vec::new();
    let rows: Vec<Value> = parts
        .iter()
        .map(|(seq, b)| {
            all.extend_from_slice(b);
            json!({"seq": seq, "size": b.len(), "sha256": ids::sha256_hex(b)})
        })
        .collect();
    json!({
        "v": 1, "kind": kind, "backup_id": id, "epoch": epoch(ts), "server": ts.state.server_id,
        "server_version": "0.1.0", "schema_version": 1, "created_at": created_at,
        "chg_max": if kind == "photos" { Value::Null } else { json!(7) },
        "base_backup_id": base, "parts": rows, "total_size": all.len(), "sha256": ids::sha256_hex(&all)
    })
}

fn done(ts: &TestServer, id: &str, m: &Value) -> Value {
    raw(ts, "backup_done", json!({"backup_id": id, "manifest": m}))
}

fn list(ts: &TestServer) -> Value {
    raw_with(ts, "backup_list", json!({"admin_pin": ADMIN_PIN}), None)
}

fn bytes(tag: u8, n: usize) -> Vec<u8> {
    (0..n).map(|i| tag.wrapping_add((i % 251) as u8)).collect()
}

#[test]
fn epochless_only_for_five_ops() {
    let ts = TestServer::start();
    let got = ts.run(ts.state.door.call_without_epoch(
        "backup_list",
        json!({"admin_pin": ADMIN_PIN}),
        CallClass::Person,
    ));
    let reply = got.unwrap_or_else(|e| panic!("backup_list: {e:?}"));
    assert!(reply.get("epochs").is_some_and(Value::is_array));
    let last = ts.door.seen().pop().expect("받은 요청");
    assert_eq!(last.op, "backup_list");
    assert_eq!(last.epoch, None);

    let refused = ts.run(ts.state.door.call_without_epoch(
        "status",
        json!({}),
        CallClass::Background,
    ));
    match refused {
        Err(DoorErr::Refused { code, .. }) => assert_eq!(code, "bad_request"),
        other => panic!("status는 판 번호 없이 보내지 않아요: {:?}", other.err()),
    }
    assert_eq!(ts.door.count("status"), 0);

    let _ = ts.run(
        ts.state
            .door
            .call("update_info", json!({}), CallClass::Background),
    );
    let last = ts.door.seen().pop().expect("받은 요청");
    assert_eq!(last.op, "update_info");
    assert_eq!(last.epoch, Some(epoch(&ts)));
}

#[test]
fn backup_part_rules() {
    let ts = TestServer::start();
    let now = ts.state.clock.now_ms();
    let b = bytes(1, 1000);
    let other_epoch = format!(
        "db-{}-140503-{}",
        clock::kst_date(now).replace('-', ""),
        "0".repeat(32)
    );
    assert_eq!(code(&part(&ts, &other_epoch, 1, &b)), "bad_backup_id");
    let old = full_id(&ts, now - 3 * DAY_MS);
    assert_eq!(code(&part(&ts, &old, 1, &b)), "bad_backup_id");
    let id = full_id(&ts, now);
    let wrong = raw(
        &ts,
        "backup_part",
        json!({"backup_id": id, "seq": 1, "sha256": ids::sha256_hex(b"other"), "data": B64.encode(&b)}),
    );
    assert_eq!(code(&wrong), "bad_hash");
    let big = vec![7u8; 4_194_305];
    assert_eq!(code(&part(&ts, &id, 1, &big)), "bad_request");
    let bad_seq = raw(
        &ts,
        "backup_part",
        json!({"backup_id": id, "seq": 0, "sha256": ids::sha256_hex(&b), "data": B64.encode(&b)}),
    );
    assert_eq!(code(&bad_seq), "bad_request");
    let ok = part(&ts, &id, 1, &b);
    assert_eq!(code(&ok), "ok");
    assert_eq!(ok["seq"], json!(1));
    assert_eq!(ok["size"], json!(1000));
    assert_eq!(ts.door.day_bytes(), 1000);
    // 어제 날짜도 받아요.
    let yesterday = full_id(&ts, now - DAY_MS);
    assert_eq!(code(&part(&ts, &yesterday, 1, &b)), "ok");
    ts.door.set_day_bytes(314_572_000);
    assert_eq!(code(&part(&ts, &id, 2, &b)), "quota_day");
    assert_eq!(ts.door.day_bytes(), 314_572_000);
}

#[test]
fn backup_done_list_get() {
    let ts = TestServer::start();
    let now = ts.state.clock.now_ms();
    let id = full_id(&ts, now);
    let (p1, p2) = (bytes(3, 5000), bytes(9, 1234));
    assert_eq!(code(&part(&ts, &id, 1, &p1)), "ok");
    assert_eq!(code(&part(&ts, &id, 2, &p2)), "ok");
    let m = manifest(&ts, "full", &id, &[(1, &p1), (2, &p2)], None, now);
    let d = done(&ts, &id, &m);
    assert_eq!(code(&d), "ok");
    assert_eq!(d["parts"], json!(2));
    assert_eq!(d["total_size"], json!(6234));

    let l = list(&ts);
    assert_eq!(code(&l), "ok");
    assert_eq!(l["current_epoch"], json!(epoch(&ts)));
    let e = &l["epochs"][0];
    assert_eq!(e["epoch"], json!(epoch(&ts)));
    assert_eq!(e["fulls"][0]["backup_id"], json!(id));
    assert_eq!(e["fulls"][0]["total_size"], json!(6234));
    assert_eq!(e["fulls"][0]["parts"], json!(2));
    assert_eq!(e["delta"], Value::Null);
    assert_eq!(ts.door.drive_backups().len(), 1);

    // 조각 2가 없는 다른 백업
    let id2 = full_id(&ts, now - DAY_MS);
    assert_eq!(code(&part(&ts, &id2, 1, &p1)), "ok");
    let m2 = manifest(&ts, "full", &id2, &[(1, &p1), (2, &p2)], None, now);
    let d2 = done(&ts, &id2, &m2);
    assert_eq!(code(&d2), "parts_missing");
    assert_eq!(d2["missing"], json!([2]));
    // 다 모이지 않은 것은 목록에 없어요.
    let l = list(&ts);
    assert_eq!(l["epochs"][0]["fulls"].as_array().map(Vec::len), Some(1));
    // 모양이 틀린 manifest
    let mut bad = m.clone();
    bad["total_size"] = json!(1);
    assert_eq!(code(&done(&ts, &id, &bad)), "bad_request");
    let mut other_kind = m.clone();
    other_kind["kind"] = json!("delta");
    assert_eq!(code(&done(&ts, &id, &other_kind)), "bad_backup_id");

    let got = raw_with(
        &ts,
        "backup_get",
        json!({"admin_pin": ADMIN_PIN, "backup_id": id}),
        None,
    );
    assert_eq!(code(&got), "ok");
    assert_eq!(got["manifest"], m);
    let got = raw_with(
        &ts,
        "backup_get",
        json!({"admin_pin": ADMIN_PIN, "backup_id": id, "seq": 1}),
        None,
    );
    assert_eq!(code(&got), "ok");
    assert_eq!(got["seq"], json!(1));
    assert_eq!(got["size"], json!(5000));
    assert_eq!(got["sha256"], json!(ids::sha256_hex(&p1)));
    assert_eq!(got["data"], json!(B64.encode(&p1)));

    let fails_before = ts.door.admin_fail_count();
    let wrong = raw_with(
        &ts,
        "backup_get",
        json!({"admin_pin": "000001", "backup_id": id}),
        None,
    );
    assert_eq!(code(&wrong), "bad_admin_pin");
    let wrong = raw_with(&ts, "backup_list", json!({"admin_pin": "000001"}), None);
    assert_eq!(code(&wrong), "bad_admin_pin");
    assert_eq!(ts.door.admin_fail_count(), fails_before + 2);
    let missing = full_id(&ts, now - 9 * DAY_MS);
    let none = raw_with(
        &ts,
        "backup_get",
        json!({"admin_pin": ADMIN_PIN, "backup_id": missing}),
        None,
    );
    assert_eq!(code(&none), "no_backup");
    // backup_get은 꼴만 봐서 옛 날짜도 꼴이 맞으면 no_backup, 꼴이 틀리면 bad_backup_id예요.
    let bad_name = raw_with(
        &ts,
        "backup_get",
        json!({"admin_pin": ADMIN_PIN, "backup_id": "db-nope"}),
        None,
    );
    assert_eq!(code(&bad_name), "bad_backup_id");
}

#[test]
fn delta_slot_rewrite_hides_until_done() {
    let ts = TestServer::start();
    let now = ts.state.clock.now_ms();
    let full = full_id(&ts, now);
    let p = bytes(5, 3000);
    assert_eq!(code(&part(&ts, &full, 1, &p)), "ok");
    let fm = manifest(&ts, "full", &full, &[(1, &p)], None, now);
    assert_eq!(code(&done(&ts, &full, &fm)), "ok");

    let a = format!("delta-{}-A", epoch(&ts));
    let q = bytes(6, 700);
    assert_eq!(code(&part(&ts, &a, 1, &q)), "ok");
    let am = manifest(&ts, "delta", &a, &[(1, &q)], Some(&full), now + 1000);
    assert_eq!(code(&done(&ts, &a, &am)), "ok");
    // delta의 base는 full 이름이어야 해요.
    let mut no_base = am.clone();
    no_base["base_backup_id"] = Value::Null;
    assert_eq!(code(&done(&ts, &a, &no_base)), "bad_request");
    assert_eq!(list(&ts)["epochs"][0]["delta"]["backup_id"], json!(a));

    assert_eq!(code(&part(&ts, &a, 1, &q)), "ok");
    assert_eq!(list(&ts)["epochs"][0]["delta"], Value::Null);
    assert_eq!(code(&done(&ts, &a, &am)), "ok");
    assert_eq!(list(&ts)["epochs"][0]["delta"]["backup_id"], json!(a));
}

fn good_status() -> Value {
    json!({"v":1,"reason":"daily","mode":"normal","sent_at":1796360703000_i64,"server_version":"0.1.0","schema_version":1,
        "started_at":1796300000000_i64,"restarts":[{"stopped_at":1796299000000_i64,"started_at":1796300000000_i64}],
        "errors":[{"at":1796350000000_i64,"code":"backup_full","n":2}],
        "backup":{"full_at":1796320000000_i64,"full_ok":true,"delta_at":null,"delta_ok":null,"photos_at":null,"photos_ok":null},
        "update":{"last_check_at":null,"last_result":"none","staged_version":null},
        "disk_free_mb":120000,"db_size_mb":12,"photos_size_mb":300,"clock_offset_ms":-800,
        "windows":{"build":null,"active_hours_start":null,"active_hours_end":null,"reboot_pending":null,"smart_app_control":"unknown"},
        "cloudflared":{"version":null,"service":null}})
}

#[test]
fn status_validates_fields() {
    let ts = TestServer::start();
    let bad = raw(
        &ts,
        "status",
        json!({"status": {"v":1,"reason":"daily","windows":{"build":"김시험"}}}),
    );
    assert_eq!(code(&bad), "bad_status_field");
    let mut memo = good_status();
    memo["memo"] = json!("x");
    assert_eq!(
        code(&raw(&ts, "status", json!({ "status": memo }))),
        "bad_status_field"
    );
    let mut rows = good_status();
    rows["restarts"] = json!(vec![json!({"stopped_at":1,"started_at":2}); 21]);
    assert_eq!(
        code(&raw(&ts, "status", json!({ "status": rows }))),
        "bad_status_field"
    );
    let mut no_v = good_status();
    no_v["v"] = json!(2);
    assert_eq!(
        code(&raw(&ts, "status", json!({ "status": no_v }))),
        "bad_status_field"
    );
    assert_eq!(
        code(&raw(&ts, "status", json!({"status": [1]}))),
        "bad_request"
    );
    assert_eq!(ts.door.drive_status(), None);

    let ok = raw(&ts, "status", json!({"status": good_status()}));
    assert_eq!(code(&ok), "ok");
    assert_eq!(ok["drive"], json!({"used_mb": 1000, "free_mb": 14000}));
    let saved = ts.door.drive_status().expect("상태.json");
    assert_eq!(saved["server"], json!(ts.state.server_id));
    assert_eq!(saved["epoch"], json!(epoch(&ts)));
    assert!(saved["received_at"].is_i64());
    assert_eq!(saved["code_ver"], json!("fake"));
    assert_eq!(saved["reason"], json!("daily"));
    assert_eq!(saved["drive"], json!({"used_mb": 1000, "free_mb": 14000}));

    ts.door.set_drive_space(None, None);
    let ok = raw(&ts, "status", json!({"status": good_status()}));
    assert_eq!(ok["drive"], json!({"used_mb": null, "free_mb": null}));
}

#[test]
fn update_info_and_parts() {
    let ts = TestServer::start();
    let none = raw(&ts, "update_info", json!({}));
    assert_eq!(code(&none), "ok");
    assert_eq!(none["available"], json!(false));
    assert_eq!(none["manifest"], Value::Null);

    let small = bytes(2, 100);
    let info = |version: &str, b: &[u8]| json!({"v":1,"version":version,"size":b.len(),"sha256":ids::sha256_hex(b),"sig":"ab".repeat(64)});
    ts.door.put_update("0.9.0", &small, info("0.9.0", &small));
    let big = bytes(4, 5_000_000);
    ts.door.put_update("0.10.0", &big, info("0.10.0", &big));
    let got = raw(&ts, "update_info", json!({}));
    assert_eq!(code(&got), "ok");
    assert_eq!(got["manifest"]["version"], json!("0.10.0"));
    assert_eq!(got["available"], json!(true));

    let mut joined = Vec::new();
    for seq in 1..=3 {
        let p = raw(&ts, "update_part", json!({"version": "0.10.0", "seq": seq}));
        assert_eq!(code(&p), "ok");
        assert_eq!(p["total"], json!(3));
        let data = B64
            .decode(p["data"].as_str().expect("data"))
            .expect("base64");
        assert_eq!(p["size"], json!(data.len()));
        joined.extend(data);
    }
    assert!(joined == big, "이은 조각이 넣은 바이트와 달라요");
    assert_eq!(
        code(&raw(
            &ts,
            "update_part",
            json!({"version": "0.10.0", "seq": 4})
        )),
        "bad_request"
    );
    assert_eq!(
        code(&raw(&ts, "update_part", json!({"version": "v1", "seq": 1}))),
        "bad_request"
    );
    assert_eq!(
        code(&raw(
            &ts,
            "update_part",
            json!({"version": "0.11.0", "seq": 1})
        )),
        "no_update"
    );
}

#[test]
fn probe_needs_public_url() {
    let ts = TestServer::start();
    assert_eq!(code(&raw(&ts, "probe", json!({}))), "no_public_url");
    let hello = ts.run(ts.state.door.hello(Some("https://inv.example.com")));
    assert!(hello.is_ok());
    ts.door.set_probe(true, 200, Some(&epoch(&ts)));
    let got = raw(&ts, "probe", json!({}));
    assert_eq!(code(&got), "ok");
    assert_eq!(got["reachable"], json!(true));
    assert_eq!(got["http"], json!(200));
    assert_eq!(got["epoch"], json!(epoch(&ts)));
    assert_eq!(
        ts.door.public_url().as_deref(),
        Some("https://inv.example.com")
    );
}

#[test]
fn secrets_and_data_hidden_in_seen() {
    let ts = TestServer::start();
    let now = ts.state.clock.now_ms();
    let id = full_id(&ts, now);
    let b = bytes(8, 300);
    let sent = B64.encode(&b);
    assert_eq!(code(&part(&ts, &id, 1, &b)), "ok");
    let _ = list(&ts);
    let _ = ts.run(ts.state.door.call_without_epoch(
        "backup_get",
        json!({"admin_pin": ADMIN_PIN, "backup_id": id, "seq": 1}),
        CallClass::Person,
    ));
    let seen = ts.door.seen();
    let parts: Vec<_> = seen.iter().filter(|s| s.op == "backup_part").collect();
    assert!(!parts.is_empty());
    assert!(parts.iter().all(|s| s.fields["data"] == json!("<hidden>")));
    for s in &seen {
        let text = s.fields.to_string();
        assert!(!text.contains(ADMIN_PIN), "{}: 비밀번호가 보여요", s.op);
        assert!(!text.contains(DOOR_KEY), "{}: 공유 키가 보여요", s.op);
        assert!(!text.contains(&sent), "{}: 조각 글이 보여요", s.op);
    }
    // T0가 시험의 기본 시각이에요(한국 날짜 2026-12-04).
    assert_eq!(clock::kst_date(T0), "2026-12-04");
}
