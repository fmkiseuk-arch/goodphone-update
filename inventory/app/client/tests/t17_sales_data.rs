//! 판매 ① 계획 3D Task 2: 상담 자료(`sales/data`)·관리 값(`sales/admin`)을 받아 폰에 두기(약속 2-2·2-3).
//! 값은 모두 지어낸 것이에요.
mod support;

use goodphone_client::http::{OFFLINE_MESSAGE, SALES_BODY_MAX};
use goodphone_client::session::AppCore;
use serde_json::{json, Value};
use std::path::Path;
use support::app::{logged_in, stub_core};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::TempDir;

const DATA: &str = "/api/v1/sales/data";
const ADMIN: &str = "/api/v1/sales/admin";

fn snap41() -> Value {
    json!({"v": "2026-12-16 09:15", "car": {}})
}

fn data(id: i64, snap: Value) -> Reply {
    Reply::json(200, json!({"id": id, "same": false, "snap": snap}))
}

fn data41() -> Reply {
    data(41, snap41())
}

fn admin7() -> Reply {
    Reply::json(200, json!({"rev": 7, "same": false, "values": {"set": {}}}))
}

fn same_data(id: i64) -> Reply {
    Reply::json(200, json!({"id": id, "same": true}))
}

fn same_admin(rev: i64) -> Reply {
    Reply::json(200, json!({"rev": rev, "same": true}))
}

fn core_at(base: &str, dir: &Path) -> AppCore {
    stub_core(base, dir, TestClock::at(T0))
}

/// 가짜 서버에서 41·7을 한 번 받아 폰에 둔 앱(서버는 살려 둬요).
fn seeded(dir: &Path) -> (AppCore, Stub) {
    let s = Stub::start(vec![data41(), admin7()]);
    let core = core_at(&s.base(), dir);
    let v = core.sales_sync(None, None);
    assert_eq!(v["id"], 41);
    assert_eq!(v["rev"], 7);
    (core, s)
}

fn ver(core: &AppCore) -> Value {
    core.store().read::<Value>("sales/ver.json").ok().flatten().unwrap_or(Value::Null)
}

fn paths(s: &Stub) -> Vec<String> {
    s.seen().into_iter().map(|x| x.path).collect()
}

#[test]
fn first_sync_stores_both() {
    let t = TempDir::new();
    let s = Stub::start(vec![data41(), admin7()]);
    let core = core_at(&s.base(), t.path());
    let v = core.sales_sync(None, None);
    assert_eq!(v["id"], 41);
    assert_eq!(v["rev"], 7);
    assert_eq!(v["snap"]["v"], "2026-12-16 09:15");
    assert_eq!(v["values"]["set"], json!({}));
    assert!(v["error"].is_null(), "{v}");
    assert_eq!(paths(&s), vec![DATA.to_string(), ADMIN.to_string()], "처음에는 have 없이");
    let w = ver(&core);
    assert_eq!(w["id"], 41);
    assert_eq!(w["rev"], 7);
    assert_eq!(w["base"], core.base());
}

#[test]
fn second_sync_sends_have_and_skips_big() {
    let t = TempDir::new();
    let (core, s) = seeded(t.path());
    s.push(same_data(41));
    s.push(same_admin(7));
    let v = core.sales_sync(Some(41), Some(7));
    let p = paths(&s);
    assert_eq!(p[2], format!("{DATA}?have=41"));
    assert_eq!(p[3], format!("{ADMIN}?have=7"));
    assert_eq!(v["id"], 41);
    assert_eq!(v["rev"], 7);
    assert!(v.get("snap").is_none(), "화면이 가진 판이면 자료를 다시 넘기지 않아요");
    assert!(v.get("values").is_none());
    assert!(v["error"].is_null());
}

#[test]
fn app_restart_gets_stored() {
    let t = TempDir::new();
    let (_core, s) = seeded(t.path());
    drop(_core);
    s.push(same_data(41));
    s.push(same_admin(7));
    let core = core_at(&s.base(), t.path());
    let v = core.sales_sync(None, None);
    let p = paths(&s);
    assert_eq!(p[2], format!("{DATA}?have=41"), "폰에 둔 판으로 물어요");
    assert_eq!(p[3], format!("{ADMIN}?have=7"));
    assert_eq!(v["snap"]["v"], "2026-12-16 09:15", "다시 켠 화면에는 폰의 자료를 줘요");
    assert_eq!(v["values"]["set"], json!({}));
    assert!(v["error"].is_null());
}

/// 폰에 둔 꼴(정한 것)을 손으로 써요.
fn put_stored(core: &AppCore, base: &str) {
    let st = core.store();
    st.write("sales/snap.json", &json!({"base": base, "id": 41, "snap": snap41()})).unwrap();
    st.write("sales/admin.json", &json!({"base": base, "rev": 7, "values": {"set": {}}})).unwrap();
    st.write("sales/ver.json", &json!({"base": base, "id": 41, "rev": 7})).unwrap();
}

#[test]
fn offline_uses_stored() {
    let t = TempDir::new();
    let core = core_at(&closed_base(), t.path());
    put_stored(&core, &core.base());
    let v = core.sales_sync(None, None);
    assert_eq!(v["id"], 41);
    assert_eq!(v["snap"]["v"], "2026-12-16 09:15");
    assert_eq!(v["values"]["set"], json!({}));
    assert!(v["error"]["status"].is_null(), "{v}");
    assert_eq!(v["error"]["code"], "offline");
    assert_eq!(v["error"]["message"], OFFLINE_MESSAGE);
    assert_eq!(core.calls("GET"), 1, "닿지 않으면 관리 값은 부르지 않아요");
}

#[test]
fn no_data_anywhere() {
    let t = TempDir::new();
    let s = Stub::start(vec![
        Reply::json(404, json!({"error": {"code": "sales_no_data", "message": "아직 받은 자료가 없어요"}})),
        admin7(),
    ]);
    let core = core_at(&s.base(), t.path());
    let v = core.sales_sync(None, None);
    assert!(v["id"].is_null());
    assert!(v.get("snap").is_none());
    assert_eq!(v["error"]["status"], 404);
    assert_eq!(v["error"]["code"], "sales_no_data");
    assert_eq!(v["rev"], 7, "관리 값은 따로 받아요");
}

#[test]
fn big_snap_reads() {
    let t = TempDir::new();
    let big = "가".repeat(700_000); // 2.1MB
    let huge = "가".repeat(2_200_000); // 6.6MB
    assert!(huge.len() as u64 > SALES_BODY_MAX);
    let s = Stub::start(vec![
        data(50, json!({"v": "2026-12-16 09:15", "car": {}, "notes": big})),
        admin7(),
        data(51, json!({"v": "2026-12-17 09:15", "car": {}, "notes": huge})),
        same_admin(7),
    ]);
    let core = core_at(&s.base(), t.path());
    let v = core.sales_sync(None, None);
    assert_eq!(v["id"], 50);
    assert_eq!(v["snap"]["notes"].as_str().map(str::len), Some(2_100_000));
    assert!(v["error"].is_null(), "{}", v["error"]);
    assert_eq!(ver(&core)["id"], 50);
    let v = core.sales_sync(Some(50), Some(7));
    assert_eq!(v["error"]["code"], "not_json", "한도보다 큰 답");
    assert_eq!(v["id"], 50, "폰의 앞 자료 그대로");
    assert_eq!(ver(&core)["id"], 50);
    let kept = core.store().read::<Value>("sales/snap.json").unwrap().unwrap();
    assert_eq!(kept["id"], 50);
}

#[test]
fn torn_snap_refetches() {
    let t = TempDir::new();
    let (core, s) = seeded(t.path());
    std::fs::write(t.path().join("sales/snap.json"), b"{\"base\":\"htt").unwrap();
    s.push(data41());
    s.push(same_admin(7));
    let v = core.sales_sync(None, None);
    let p = paths(&s);
    assert_eq!(p[2], DATA, "깨진 자료 파일이면 have 없이 다시 받아요");
    assert_eq!(p[3], format!("{ADMIN}?have=7"), "관리 값은 멀쩡해요");
    assert_eq!(v["snap"]["v"], "2026-12-16 09:15");
    let broken: Vec<String> = std::fs::read_dir(t.path().join("broken"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert!(broken.iter().any(|n| n.starts_with("snap.json.")), "{broken:?}");

    // 판 파일이 다른 자료를 가리키면(반쯤 쓰다 꺼짐) 그 자료는 없는 것으로 봐요.
    core.store().write("sales/ver.json", &json!({"base": core.base(), "id": 40, "rev": 7})).unwrap();
    s.push(data41());
    s.push(same_admin(7));
    let v = core.sales_sync(None, None);
    assert_eq!(paths(&s)[4], DATA);
    assert_eq!(v["id"], 41);
    assert_eq!(ver(&core)["id"], 41);
}

#[test]
fn other_server_ignored() {
    let t = TempDir::new();
    let (core, _a) = seeded(t.path());
    let b = Stub::start(vec![data41(), admin7()]);
    core.set_api(&b.base());
    let v = core.sales_sync(None, None);
    assert_eq!(paths(&b), vec![DATA.to_string(), ADMIN.to_string()], "다른 서버의 판은 묻지 않아요");
    assert_eq!(v["id"], 41);
    assert_eq!(ver(&core)["base"], b.base());
}

#[test]
fn same_false_without_snap() {
    let t = TempDir::new();
    let (core, s) = seeded(t.path());
    s.push(Reply::json(200, json!({"id": 42, "same": false})));
    s.push(same_admin(7));
    let v = core.sales_sync(Some(41), Some(7));
    assert_eq!(v["error"]["code"], "not_json");
    assert_eq!(v["error"]["status"], 200);
    assert_eq!(v["id"], 41, "폰은 41 그대로");
    assert_eq!(ver(&core)["id"], 41);
}

#[test]
fn no_key() {
    let t = TempDir::new();
    let (core, s) = seeded(t.path());
    core.store()
        .update_keys(|k| {
            k.device = None;
            k.batch.clear();
        })
        .unwrap();
    let v = core.sales_sync(None, None);
    assert_eq!(v["error"]["code"], "unauthorized");
    assert_eq!(v["error"]["status"], 401);
    assert_eq!(v["id"], 41);
    assert_eq!(v["snap"]["v"], "2026-12-16 09:15", "폰에 자료가 있으면 그대로 줘요");
    assert_eq!(s.seen().len(), 2, "열쇠가 없으면 부르지 않아요");
    assert!(core.sales_refresh().is_some_and(|e| e.code == "unauthorized"));
}

#[test]
fn real_server_sync() {
    let t = TempDir::new();
    let mut kit = Kit::start(&[]);
    let n: i64 = kit.cmd("seed sales_demo").parse().expect("받기 번호");
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let v = core.sales_sync(None, None);
    assert!(v["error"].is_null(), "{}", v["error"]);
    assert_eq!(v["id"], n);
    let mut cars: Vec<&String> = v["snap"]["car"].as_object().expect("car").keys().collect();
    cars.sort();
    assert_eq!(cars, vec!["KT", "LGUPLUS", "SKT"]);
    assert_eq!(v["values"]["xdev"].as_array().map(Vec::len), Some(1));
    kit.quit();
}

/// 마지막 점검 B1: 처음 [상담]을 열 때 받기가 오래 걸려도(받기가 자물쇠를 쥐고 서버 답을 기다리는 동안에도) 폰에 둔
/// 자료를 바로 줘요. 서버는 부르지 않아요.
#[test]
fn stored_answers_at_once_while_sync_waits() {
    let t = TempDir::new();
    let (core, s) = seeded(t.path());
    s.push(same_data(41).delay_ms(1500));
    s.push(same_admin(7));
    std::thread::scope(|sc| {
        let slow = sc.spawn(|| core.sales_sync(Some(41), Some(7)));
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while s.seen().len() < 3 {
            assert!(std::time::Instant::now() < until, "받기가 서버에 닿지 않았어요");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let t0 = std::time::Instant::now();
        let v = core.sales_stored();
        assert!(t0.elapsed() < std::time::Duration::from_millis(500), "받기를 기다렸어요({:?})", t0.elapsed());
        assert_eq!(v["id"], 41);
        assert_eq!(v["rev"], 7);
        assert_eq!(v["snap"]["v"], "2026-12-16 09:15");
        assert_eq!(v["values"]["set"], json!({}));
        assert!(v["error"].is_null(), "{v}");
        let w = slow.join().unwrap();
        assert!(w["error"].is_null(), "{w}");
    });
    assert_eq!(s.seen().len(), 4, "폰에 둔 자료 읽기는 서버를 부르지 않아요");
}

/// 폰에 둔 것이 없거나 다른 서버 것이면 빈 답(id·rev null, snap·values 없음, error null)이고 서버를 부르지 않아요.
#[test]
fn stored_empty_or_other_server() {
    let t = TempDir::new();
    let core = core_at(&closed_base(), t.path());
    let v = core.sales_stored();
    assert!(v["id"].is_null() && v["rev"].is_null(), "{v}");
    assert!(v.get("snap").is_none() && v.get("values").is_none(), "{v}");
    assert!(v["error"].is_null(), "{v}");
    put_stored(&core, "https://other.example.com");
    let v = core.sales_stored();
    assert!(v.get("snap").is_none(), "다른 서버 자료는 주지 않아요: {v}");
    put_stored(&core, &core.base());
    let v = core.sales_stored();
    assert_eq!(v["id"], 41);
    assert_eq!(v["snap"]["v"], "2026-12-16 09:15");
    assert_eq!(core.calls("GET"), 0, "서버를 부르지 않아요");
}
