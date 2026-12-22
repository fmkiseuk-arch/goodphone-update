//! 계획 3a Task 15: 진짜 `Ops`(1B 서버 상태 · 지금 업데이트 · 맨 위 알림).

use goodphone_server::backup::{delta, full};
use goodphone_server::jobs::{self, HelloOutcome};
use goodphone_server::ops::{self, kv_set, status};
use goodphone_server::pc::notices::{restored_text, rolled_back_text};
use goodphone_server::pc::ops::{NoOps, Ops};
use goodphone_server::server_version;
use goodphone_server::testkit::{seed, Opts, TestServer};
use goodphone_server::update::fetch::staged_exe;
use serde_json::{json, Value};
use std::sync::Arc;

const HOUR: i64 = 3_600_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;
/// 2026-12-04 21:05 한국 시간.
const KST_1204_2105: i64 = KST_1205 - 2 * HOUR - 55 * 60_000;
/// 2027-01-09 08:59 한국 시간.
const KST_0109_0859: i64 = KST_1205 + 35 * 24 * HOUR + 8 * HOUR + 59 * 60_000;
const OPS_KEYS: [&str; 8] = [
    "restarts",
    "errors",
    "backup",
    "update",
    "windows",
    "cloudflared",
    "drive",
    "restored",
];
/// 되살림 줄의 뒤쪽.
const REDO_TAIL: &str =
    "그 뒤 폰 앱 입고는 폰에서 다시 오는 중이에요. PC에서 한 입고·확인·값 넣기는 다시 해 주세요. 그 뒤 접수는 판매 장부에서 먼저 찾아봐요. 장부에 있으면 다시 접수하지 않아요. 장부에 없을 때만 다시 접수해요.";

fn server() -> TestServer {
    TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    })
}

fn status_of(ts: &TestServer) -> Value {
    let r = ts.pc_admin().get("/pc/api/status");
    assert_eq!(r.status, 200);
    r.json()
}

fn notices(ts: &TestServer) -> Vec<Value> {
    let r = ts.pc_admin().get("/pc/api/session");
    assert_eq!(r.status, 200);
    r.json()["notices"].as_array().cloned().unwrap_or_default()
}

fn codes(ts: &TestServer) -> Vec<String> {
    notices(ts)
        .iter()
        .filter_map(|n| n["code"].as_str().map(str::to_string))
        .collect()
}

#[test]
fn fresh_server_matches_not_yet() {
    let ts = TestServer::start();
    let v = status_of(&ts);
    let not_yet = NoOps.report();
    for key in OPS_KEYS {
        assert_eq!(v[key], not_yet[key], "{key}");
    }
    assert_eq!(v["can_update_now"], json!(false));
    assert!(codes(&ts).is_empty(), "{:?}", codes(&ts));
}

#[test]
fn status_shows_real_values() {
    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, st.clock.now_ms()).expect("설치 끝");
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("full: {}", e.code()));
    ts.clock.add(11 * 60_000);
    seed::supplier(&ts, "바뀜거래처", None);
    let plan = delta::delta_due(st, st.clock.now_ms()).expect("바뀐 줄 때");
    ts.run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("delta: {}", e.code()));
    ts.door.set_drive_space(Some(2000), Some(13000));
    ts.run(status::send(st, "daily")).expect("상태 보내기");
    let full_at: i64 = ts.read(|c| {
        c.query_row(
            "SELECT finished_at FROM backup_runs WHERE kind = 'full'",
            [],
            |r| r.get(0),
        )
        .expect("장부")
    });
    let v = status_of(&ts);
    assert_eq!(v["backup"]["full_ok"], json!(true));
    assert_eq!(v["backup"]["full_at"], json!(full_at));
    assert_eq!(v["backup"]["delta_ok"], json!(true));
    assert_eq!(v["drive"], json!({ "used_mb": 2000, "free_mb": 13000 }));
    assert_eq!(v["update"]["last_result"], json!("none"));
    ts.win.set_build(Some("26200.1234"));
    ts.win.set_active_hours(Some(8), Some(2));
    ts.win.set_cloudflared(Some("2025.11.1"), Some("running"));
    let v = status_of(&ts);
    assert_eq!(v["windows"]["build"], json!("26200.1234"));
    assert_eq!(v["windows"]["active_hours_start"], json!(8));
    assert_eq!(v["windows"]["active_hours_end"], json!(2));
    assert_eq!(
        v["cloudflared"],
        json!({ "version": "2025.11.1", "service": "running" })
    );
}

#[test]
fn notices_line() {
    let ts = server();
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, st.clock.now_ms()).expect("설치 끝");
    assert!(!codes(&ts).contains(&"backup_stale".to_string()));
    ts.clock.add(37 * HOUR);
    assert!(codes(&ts).contains(&"backup_stale".to_string()));
    ts.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("full: {}", e.code()));
    assert!(!codes(&ts).contains(&"backup_stale".to_string()));
    ts.win.set_sac("eval");
    let list = notices(&ts);
    let sac = list
        .iter()
        .find(|n| n["code"] == json!("sac_on"))
        .expect("sac_on");
    assert_eq!(
        sac["message"],
        json!("스마트 앱 컨트롤이 켜져 있어요. 업데이트가 막힐 수 있어요")
    );
    ts.win.set_sac("on");
    assert!(codes(&ts).contains(&"sac_on".to_string()));
    ts.win.set_sac("off");
    assert!(!codes(&ts).contains(&"sac_on".to_string()));
}

/// 점검 OPSSAFE-4: 재고 서버가 된 지 36시간이 넘도록 ⑤ [끝내기]를 안 눌렀으면 맨 위 줄이 까닭과 할 일을 말해요(백업도
/// 업데이트도 [끝내기] 뒤에만 해요). 새로 설치하는 중인 PC(36시간 안)와 '재고 서버 아님'에서는 나오지 않아요.
#[test]
fn unfinished_setup_is_told_after_36_hours() {
    let ts = server();
    let hello = |ts: &TestServer| ts.run(jobs::hello_once(&ts.state));
    // 새로 깐 PC: 출퇴근이 아직 재고 서버라고 한 적이 없어요. 며칠을 두어도 조용해요.
    ts.clock.add(100 * HOUR);
    assert!(codes(&ts).is_empty(), "{:?}", codes(&ts));
    // 재고 서버가 됐어요. 10분마다 하는 hello가 때를 뒤로 미루지 않아요.
    assert_eq!(hello(&ts), HelloOutcome::Ok);
    ts.clock.add(35 * HOUR);
    assert_eq!(hello(&ts), HelloOutcome::Ok);
    assert!(codes(&ts).is_empty(), "36시간 안: {:?}", codes(&ts));
    ts.clock.add(2 * HOUR);
    let line = json!({
        "code": "setup_open",
        "message": "설치가 아직 안 끝나서 백업을 안 하고 있어요. 서버 PC의 설치 화면에서 ⑤ [끝내기]를 눌러 주세요",
    });
    assert_eq!(notices(&ts), vec![line.clone()]);
    // 서버를 다시 켜도 처음부터 세지 않아요. 알림만 하고 백업은 여전히 [끝내기] 뒤에만 해요.
    let ts = ts.restart();
    assert_eq!(notices(&ts), vec![line]);
    let now = ts.state.clock.now_ms();
    assert!(!full::full_due(&ts.state, now));
    assert!(delta::delta_due(&ts.state, now).is_none());
    // '재고 서버 아님'에서는 안 나와요. 다시 재고 서버가 되면 그때부터 새로 세요.
    assert!(ts.state.mode.enter_not_active(now));
    assert_eq!(codes(&ts), ["not_active"]);
    assert_eq!(hello(&ts), HelloOutcome::Ok);
    assert!(codes(&ts).is_empty(), "{:?}", codes(&ts));
    ts.clock.add(37 * HOUR);
    assert_eq!(codes(&ts), ["setup_open"]);
    // [끝내기]를 누르면 사라지고, 그 뒤는 평소의 백업 알림이에요.
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    assert!(codes(&ts).is_empty(), "{:?}", codes(&ts));
    ts.clock.add(37 * HOUR);
    assert_eq!(codes(&ts), ["backup_stale"]);
}

#[test]
fn restored_banner_text() {
    let ts = server();
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        kv_set(
            tx,
            "ops_restored",
            &json!({ "backup_at": KST_1204_2105, "at": now }),
            now,
        )
    })
    .expect("되살림 기록");
    let list = notices(&ts);
    let restored = list
        .iter()
        .find(|n| n["code"] == json!("restored"))
        .expect("restored 줄");
    assert_eq!(
        restored["message"],
        json!(format!("12월 4일 21시 백업에서 되살렸어요. {REDO_TAIL}"))
    );
    assert_eq!(
        restored_text(KST_1204_2105),
        format!("12월 4일 21시 백업에서 되살렸어요. {REDO_TAIL}")
    );
    assert!(restored_text(KST_0109_0859).starts_with("1월 9일 8시 백업에서"));
    assert!(restored_text(KST_1205).starts_with("12월 5일 0시 백업에서"));
    // 되돌림 줄(최종 점검 CRASH-1)은 분까지 말해요. 사흘 동안 보이는 줄이라 되돌린 때도 말해요: '그 뒤'라고만 하면 되돌린 뒤에
    // 잘 저장한 것까지 다시 하라는 말로 읽혀요(새 눈 CRASH-1).
    let min = 60_000;
    assert_eq!(
        rolled_back_text(KST_0109_0859, KST_0109_0859 + 4 * min),
        "새 판이 안 돼서 1월 9일 8시 59분 자료로 돌아갔어요(9시 3분에 되돌렸어요). 그 사이 폰 앱 입고는 폰에서 다시 오는 중이에요. 그 사이 PC에서 한 입고·확인·값 넣기는 다시 해 주세요. 그 사이 접수는 판매 장부에서 먼저 찾아봐요. 장부에 있으면 다시 접수하지 않아요. 장부에 없을 때만 다시 접수해요."
    );
    // 자정을 넘겼으면 되돌린 날짜도 말해요.
    assert!(
        rolled_back_text(KST_1205 - 2 * min, KST_1205 + min).starts_with(
            "새 판이 안 돼서 12월 4일 23시 58분 자료로 돌아갔어요(12월 5일 0시 1분에 되돌렸어요). "
        )
    );
    // 켠 바로 뒤에는 아직 고치지 않은 PC 시계라 자료의 때보다 앞설 수 있어요. 그래도 거꾸로 말하지 않아요.
    assert!(rolled_back_text(KST_1205, KST_1205 - min)
        .starts_with("새 판이 안 돼서 12월 5일 0시 0분 자료로 돌아갔어요(0시 0분에 되돌렸어요). "));
    let v = status_of(&ts);
    assert_eq!(
        v["restored"],
        json!({ "backup_at": KST_1204_2105, "at": now })
    );
    ts.clock.add(71 * HOUR);
    assert!(codes(&ts).contains(&"restored".to_string()));
    ts.clock.add(2 * HOUR);
    assert!(!codes(&ts).contains(&"restored".to_string()));
}

#[test]
fn update_now_needs_staged() {
    let program = tempfile::tempdir().expect("프로그램 폴더");
    let ts = TestServer::start_with(Opts {
        jobs: false,
        program_dir: Some(program.path().to_path_buf()),
        ..Opts::default()
    });
    let admin = ts.pc_admin();
    let r = admin.post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    let stage = |version: &str| {
        let exe = staged_exe(program.path(), version);
        std::fs::create_dir_all(exe.parent().expect("폴더")).expect("폴더");
        std::fs::write(&exe, b"exe").expect("exe");
        let now = ts.state.clock.now_ms();
        let v = json!({
            "last_check_at": now, "last_result": "staged", "staged_version": version
        });
        ts.write(|tx| kv_set(tx, "ops_update", &v, now))
            .expect("ops_update");
    };
    // 판만 적고 파일이 없으면 안 돼요.
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        kv_set(
            tx,
            "ops_update",
            &json!({"last_check_at": now, "last_result": "staged", "staged_version": "0.7.7"}),
            now,
        )
    })
    .expect("ops_update");
    assert_eq!(status_of(&ts)["can_update_now"], json!(false));
    stage("0.7.7");
    assert_eq!(status_of(&ts)["can_update_now"], json!(true));
    assert_eq!(ts.state.core.update_now_since(), None);
    let r = admin.post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({ "started": true }));
    assert_eq!(ts.state.core.update_now_since(), Some(now));
    ts.state.core.clear_update_now();
    assert_eq!(ts.state.core.update_now_since(), None);
    // 재시작을 기다리면 안 돼요.
    ts.win.set_reboot_pending(Some(true));
    assert_eq!(status_of(&ts)["can_update_now"], json!(false));
    assert_eq!(admin.post("/pc/api/update-now", &json!({})).status, 409);
    ts.win.set_reboot_pending(None);
    assert_eq!(status_of(&ts)["can_update_now"], json!(true));
    // 지금 판과 같으면 안 돼요.
    stage(server_version());
    assert_eq!(status_of(&ts)["can_update_now"], json!(false));
    let r = admin.post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    // 판 바꾸기를 이미 요청했으면 안 돼요.
    stage("0.7.7");
    assert_eq!(status_of(&ts)["can_update_now"], json!(true));
    ts.state.core.set_switch_requested();
    assert_eq!(status_of(&ts)["can_update_now"], json!(false));
}

#[test]
fn no_cycle() {
    let ts = server();
    // 한 번 읽어 진짜 `Ops`가 상태를 쓰게 해요.
    status_of(&ts);
    let weak = Arc::downgrade(&ts.state);
    assert!(Arc::strong_count(&ts.state) >= 1);
    drop(ts);
    assert!(weak.upgrade().is_none(), "AppState가 남아 있어요");
}
