//! 계획 3a Task 7: 상태 파일(약속 4-8 칸만)과 켤 때·매일·오류 때 보내기.

use goodphone_server::backup::full;
use goodphone_server::ops::{self, status};
use goodphone_server::testkit::{Opts, TestServer, T0};
use serde_json::{json, Value};

const MIN: i64 = 60_000;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 86_400_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;

fn server() -> TestServer {
    TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    })
}

fn keys(v: &Value) -> Vec<String> {
    let mut k: Vec<String> = v.as_object().expect("객체").keys().cloned().collect();
    k.sort();
    k
}

fn sorted(list: &[&str]) -> Vec<String> {
    let mut k: Vec<String> = list.iter().map(|s| s.to_string()).collect();
    k.sort();
    k
}

fn kv(ts: &TestServer, key: &str) -> Option<Value> {
    ts.read(|c| ops::kv_get(c, key)).expect("local_kv")
}

#[test]
fn status_fields_exact() {
    let ts = server();
    let st = &ts.state;
    assert_eq!(
        status::STATUS_FIELDS,
        [
            "v",
            "reason",
            "mode",
            "sent_at",
            "server_version",
            "schema_version",
            "started_at",
            "restarts",
            "errors",
            "backup",
            "update",
            "disk_free_mb",
            "db_size_mb",
            "photos_size_mb",
            "clock_offset_ms",
            "windows",
            "cloudflared"
        ]
    );
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    let t = KST_1205 + 4 * HOUR;
    ts.clock.set(t);
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    let v = status::build(st, "daily");
    assert_eq!(keys(&v), sorted(&status::STATUS_FIELDS));
    assert_eq!(v["v"], json!(1));
    assert_eq!(v["reason"], json!("daily"));
    assert_eq!(v["mode"], json!("normal"));
    assert_eq!(v["sent_at"], json!(st.clock.now_ms()));
    assert_eq!(
        v["server_version"],
        json!(goodphone_server::server_version())
    );
    // 표 판이 5가 됐어요(판매 ② 접수 표 slips·ledger_names).
    assert_eq!(v["schema_version"], json!(5));
    assert_eq!(v["started_at"], json!(st.core.started_at));
    assert_eq!(
        keys(&v["backup"]),
        sorted(&[
            "full_at",
            "full_ok",
            "delta_at",
            "delta_ok",
            "photos_at",
            "photos_ok"
        ])
    );
    assert_eq!(v["backup"]["full_ok"], json!(true));
    assert!(v["backup"]["full_at"].is_i64());
    assert_eq!(v["backup"]["delta_ok"], Value::Null);
    assert_eq!(
        v["update"],
        json!({"last_check_at": null, "last_result": "none", "staged_version": null})
    );
    assert_eq!(
        keys(&v["windows"]),
        sorted(&[
            "build",
            "active_hours_start",
            "active_hours_end",
            "reboot_pending",
            "smart_app_control"
        ])
    );
    assert_eq!(keys(&v["cloudflared"]), sorted(&["version", "service"]));
    assert!(v["disk_free_mb"].is_u64());
    assert!(v["db_size_mb"].is_u64());
    assert_eq!(v["photos_size_mb"], json!(0));

    ts.run(status::send(st, "daily"))
        .unwrap_or_else(|e| panic!("보내기: {e}"));
    let got = ts.door.drive_status().expect("상태.json");
    assert_eq!(got["reason"], json!("daily"));
    assert_eq!(got["server"], json!(st.server_id));
    assert_eq!(got["epoch"], json!(st.settings.epoch()));
    let drive = kv(&ts, "ops_drive").expect("ops_drive");
    assert_eq!(drive["used_mb"], json!(1000));
    assert_eq!(drive["free_mb"], json!(14000));
    assert_eq!(drive["at"], json!(t));
}

#[test]
fn strings_are_cleaned() {
    assert_eq!(status::clean("26200.1234"), Some("26200.1234".to_string()));
    assert_eq!(status::clean(""), Some(String::new()));
    assert_eq!(
        status::clean("2026.11.0-beta_1"),
        Some("2026.11.0-beta_1".to_string())
    );
    assert_eq!(status::clean("26200.1234 (시험)"), None);
    assert_eq!(status::clean(&"9".repeat(41)), None);
    assert_eq!(status::clean(&"9".repeat(40)), Some("9".repeat(40)));

    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    ts.win.set_build(Some("26200.1234 (시험)"));
    ts.win.set_cloudflared(Some("2026.11.0"), Some("running"));
    ts.win.set_active_hours(Some(8), Some(2));
    ts.win.set_sac("eval");
    let v = status::build(st, "start");
    assert_eq!(v["windows"]["build"], Value::Null);
    assert_eq!(v["windows"]["active_hours_start"], json!(8));
    assert_eq!(v["windows"]["active_hours_end"], json!(2));
    assert_eq!(v["windows"]["smart_app_control"], json!("eval"));
    assert_eq!(v["cloudflared"]["version"], json!("2026.11.0"));
    assert_eq!(v["cloudflared"]["service"], json!("running"));
    ts.run(status::send(st, "start"))
        .unwrap_or_else(|e| panic!("보내기: {e}"));
    assert!(ts.door.drive_status().is_some());
}

#[test]
fn mode_order() {
    let ts = server();
    let st = &ts.state;
    assert_eq!(status::mode_of(st), "setup");
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    assert_eq!(status::mode_of(st), "normal");
    st.mode.set_clock_wrong(true);
    assert_eq!(status::mode_of(st), "clock_wrong");
    st.mode.set_moving(true);
    assert_eq!(status::mode_of(st), "moving");
    st.mode.enter_not_active(T0);
    assert_eq!(status::mode_of(st), "not_active");
}

#[test]
fn due_order_and_limits() {
    let ts = server();
    let st = &ts.state;
    let t = KST_1205 + 2 * HOUR;
    ts.clock.set(t);
    assert_eq!(status::status_due(st, t), None, "설치 전");
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    assert_eq!(status::status_due(st, t), Some("start"));
    ts.run(status::send(st, "start"))
        .unwrap_or_else(|e| panic!("보내기: {e}"));
    assert_eq!(status::status_due(st, t + MIN), None, "04:00 전");
    let boot = kv(&ts, "ops_status").expect("ops_status");
    assert_eq!(boot["boot"], json!(st.core.started_at));

    st.core.note_error("backup_full", t + MIN);
    assert_eq!(status::status_due(st, t + MIN), Some("error"));
    ts.run(status::send(st, "error"))
        .unwrap_or_else(|e| panic!("보내기: {e}"));
    assert_eq!(status::status_due(st, t + MIN), None);
    // 그날 오류 상태는 6번까지예요.
    for (i, code) in ["code_a", "code_b", "code_c", "code_d", "code_e", "code_f"]
        .into_iter()
        .enumerate()
    {
        let at = t + (2 + i as i64) * MIN;
        st.core.note_error(code, at);
        if i < 5 {
            assert_eq!(status::status_due(st, at), Some("error"), "{code}");
            ts.run(status::send(st, "error"))
                .unwrap_or_else(|e| panic!("보내기: {e}"));
        } else {
            assert_eq!(status::status_due(st, at), None, "일곱째 오류");
        }
    }
    let s = kv(&ts, "ops_status").expect("ops_status");
    assert_eq!(s["errors"], json!(6));
    assert_eq!(s["day"], json!("2026-12-05"));

    // 한국 04:00 → 매일 상태
    let t4 = KST_1205 + 4 * HOUR;
    ts.clock.set(t4);
    assert_eq!(status::status_due(st, t4), Some("daily"));
    ts.run(status::send(st, "daily"))
        .unwrap_or_else(|e| panic!("보내기: {e}"));
    assert_eq!(status::status_due(st, t4 + HOUR), None, "오늘 보냈어요");
    assert_eq!(status::status_due(st, t4 + 19 * HOUR), None, "그날 밤");
    // 다음 날: 04:00 전에는 없고, 04:00에 다시
    assert_eq!(status::status_due(st, t4 + DAY - HOUR), None);
    assert_eq!(status::status_due(st, t4 + DAY), Some("daily"));
    ts.clock.set(t4 + DAY);
    ts.run(status::send(st, "daily"))
        .unwrap_or_else(|e| panic!("보내기: {e}"));
    let s = kv(&ts, "ops_status").expect("ops_status");
    assert_eq!(s["day"], json!("2026-12-06"));
    assert_eq!(s["errors"], json!(0));
    assert_eq!(s["daily"], json!(true));
    // 다음 날의 오류는 다시 셀 수 있어요.
    st.core.note_error("backup_delta", t4 + DAY + MIN);
    assert_eq!(status::status_due(st, t4 + DAY + MIN), Some("error"));

    // 다시 켜면 start
    ts.clock.set(t4 + DAY + 2 * MIN);
    let ts = ts.restart();
    assert_eq!(
        status::status_due(&ts.state, t4 + DAY + 3 * MIN),
        Some("start")
    );
}

#[test]
fn send_failure_is_quiet() {
    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    ts.door
        .set_op_mode("status", goodphone_server::door::fake::FakeMode::NoAnswer);
    assert!(ts.run(status::send(st, "start")).is_err());
    assert!(
        st.core.errors().is_empty(),
        "보내기 실패는 오류 표에 넣지 않아요"
    );
    assert_eq!(status::status_due(st, st.clock.now_ms()), Some("start"));
}

#[test]
fn not_sent_when_not_active() {
    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    assert_eq!(status::status_due(st, T0), Some("start"));
    st.mode.enter_not_active(T0);
    assert_eq!(status::status_due(st, T0), None);
}

/// 오래 이어진 오류의 `n`은 입구의 칸 규칙(`INV_ST_`의 `n`: 0~99999) 안에 머물러서 상태가 거절되지 않아요.
#[test]
fn error_n_stays_in_door_range() {
    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    let t = st.clock.now_ms();
    for _ in 0..100_000 {
        st.core.note_error("clock_off", t);
    }
    ts.run(status::send(st, "daily"))
        .unwrap_or_else(|e| panic!("보내기: {e}"));
    let sent = ts.door.drive_status().expect("상태");
    assert_eq!(sent["errors"][0]["code"], json!("clock_off"));
    assert_eq!(sent["errors"][0]["n"], json!(99_999));
}
