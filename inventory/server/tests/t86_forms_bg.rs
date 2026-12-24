//! 판매 ③ 계획 A Task 4: 바탕 그림 받기와 미리 받기(약속 1-10 · 2장 `forms/bg`). 그림은 시험이 만든 머리
//! 바이트뿐이고, 그림 경로는 지어낸 위치표의 `t/…`예요.

use goodphone_server::forms::{bg, kit};
use goodphone_server::sales::store;
use goodphone_server::testkit::{Http, Resp, TestServer};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const KIT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/forms-kit.json"
));
const BASE: &str = "https://zn.example.com";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR-synthetic";
const KIM: &str = "김시험";
const PARK: &str = "박시험";

fn ok(r: &Resp) -> Value {
    assert_eq!(
        r.status,
        200,
        "{} {}",
        r.code(),
        String::from_utf8_lossy(&r.body)
    );
    r.json()
}

/// 제로노트 주소를 넣은 시험 서버.
fn server() -> TestServer {
    let ts = TestServer::start();
    ts.write(|tx| store::source_put(tx, BASE, 0)).unwrap();
    ts
}

/// 위치표의 (그림 경로, 그림 번호), 경로 차례.
fn bgs() -> Vec<(String, String)> {
    let info = kit::check(KIT).unwrap();
    info.bgs.into_iter().collect()
}

fn url(path: &str) -> String {
    format!("{BASE}/{path}")
}

fn answer_all(ts: &TestServer) -> Vec<(String, String)> {
    let all = bgs();
    for (p, _) in &all {
        ts.sales_web.answer_bytes(&url(p), PNG.to_vec());
    }
    all
}

fn put_kit(h: &Http) {
    ok(&h.put_raw("/pc/api/forms/kit", KIT.as_bytes()));
}

/// 미리 받기가 끝날 때까지 기다린 상태.
fn idle(h: &Http) -> Value {
    for _ in 0..500 {
        let s = ok(&h.get("/pc/api/forms/status"));
        if s["bg"]["fetching"] == false {
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("미리 받기가 5초 안에 끝나지 않았어요");
}

fn file(ts: &TestServer, id: &str) -> std::path::PathBuf {
    bg::bg_path(&ts.state.cfg.data_dir, id)
}

fn get_bg(h: &Http, id: &str) -> Resp {
    h.get(&format!("/pc/forms/bg/{id}"))
}

fn nosniff(r: &Resp) {
    assert_eq!(
        r.header("x-content-type-options").as_deref(),
        Some("nosniff"),
        "{}",
        r.status
    );
}

#[test]
fn bg_fetch_once_then_file() {
    let ts = server();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    assert_eq!(all.len(), 4);
    put_kit(&admin);
    let s = idle(&admin);
    assert_eq!(
        s["bg"],
        json!({"all": 4, "have": 4, "failed": 0, "fetching": false})
    );
    for (p, id) in &all {
        assert!(file(&ts, id).is_file(), "{p}");
        assert_eq!(ts.sales_web.calls(&url(p)), 1, "{p}");
    }
    let (p, id) = &all[0];
    let r = get_bg(&admin, id);
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-type").as_deref(), Some("image/png"));
    nosniff(&r);
    assert_eq!(r.body, PNG);
    let total = ts.sales_web.total();
    assert_eq!(get_bg(&admin, id).body, PNG);
    assert_eq!(
        ts.sales_web.calls(&url(p)),
        1,
        "받아 둔 그림은 다시 받지 않아요"
    );
    assert_eq!(ts.sales_web.total(), total);
}

#[test]
fn bg_unknown_id_404() {
    let ts = server();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    put_kit(&admin);
    idle(&admin);
    let total = ts.sales_web.total();
    let r = get_bg(&admin, &"ab".repeat(32));
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    nosniff(&r);
    let id = &all[0].1;
    for bad in [&id[..63], &id.to_ascii_uppercase()] {
        let r = get_bg(&admin, bad);
        assert_eq!((r.status, r.code().as_str()), (400, "bad_request"), "{bad}");
        nosniff(&r);
    }
    assert_eq!(
        ts.sales_web.total(),
        total,
        "모르는 번호는 바깥을 부르지 않아요"
    );
}

#[test]
fn bg_wrong_type_404_not_saved() {
    let ts = server();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    let (p, id) = &all[1];
    ts.sales_web.answer(&url(p), "<html>로그인</html>");
    put_kit(&admin);
    let s = idle(&admin);
    assert_eq!(
        s["bg"],
        json!({"all": 4, "have": 3, "failed": 1, "fetching": false})
    );
    assert_eq!(ts.sales_web.calls(&url(p)), 1);
    let r = get_bg(&admin, id);
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    nosniff(&r);
    assert!(!file(&ts, id).exists(), "그림이 아니면 저장하지 않아요");
    assert_eq!(
        ts.sales_web.calls(&url(p)),
        1,
        "10분 안에는 다시 부르지 않아요"
    );
    ts.advance(Duration::from_secs(9 * 60));
    assert_eq!(get_bg(&admin, id).status, 404);
    assert_eq!(ts.sales_web.calls(&url(p)), 1);
    ts.advance(Duration::from_secs(60));
    ts.sales_web.answer_bytes(&url(p), PNG.to_vec());
    let r = get_bg(&admin, id);
    assert_eq!(r.status, 200);
    assert_eq!(ts.sales_web.calls(&url(p)), 2, "10분 뒤에는 다시 불러요");
    assert!(file(&ts, id).is_file());
}

#[test]
fn bg_too_big_404() {
    let ts = server();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    let big = |n: usize| {
        let mut b = PNG.to_vec();
        b.resize(n, 0);
        b
    };
    ts.sales_web.answer_bytes(&url(&all[0].0), big(8_388_608));
    ts.sales_web.answer_bytes(&url(&all[1].0), big(8_388_609));
    put_kit(&admin);
    let s = idle(&admin);
    assert_eq!(s["bg"]["have"], 3);
    assert_eq!(s["bg"]["failed"], 1);
    assert_eq!(
        get_bg(&admin, &all[0].1).body.len(),
        8_388_608,
        "8MB는 돼요"
    );
    let r = get_bg(&admin, &all[1].1);
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    assert!(!file(&ts, &all[1].1).exists());
}

#[test]
fn bg_no_source_404() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    put_kit(&admin);
    let s = idle(&admin);
    assert_eq!(
        s["bg"],
        json!({"all": 4, "have": 0, "failed": 4, "fetching": false})
    );
    assert_eq!(
        ts.sales_web.total(),
        0,
        "제로노트 주소가 없으면 받지 않아요"
    );
    let r = get_bg(&admin, &all[0].1);
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    nosniff(&r);
    assert_eq!(ts.sales_web.total(), 0);
}

#[test]
fn bg_same_id_fetched_once_with_prefetch() {
    let ts = server();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    let (p, id) = &all[0];
    ts.sales_web.delay(&url(p), 300);
    put_kit(&admin);
    let got: Vec<Resp> = std::thread::scope(|s| {
        let hs: Vec<_> = (0..3).map(|_| s.spawn(|| get_bg(&admin, id))).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for r in &got {
        assert_eq!(r.status, 200);
        assert_eq!(r.body, PNG);
    }
    idle(&admin);
    assert_eq!(ts.sales_web.calls(&url(p)), 1, "바깥 부름은 한 번이에요");
}

#[test]
fn prefetch_one_at_a_time_skips_failed() {
    let ts = server();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    for (p, _) in &all {
        ts.sales_web.delay(&url(p), 100);
    }
    let (bad, _) = &all[2];
    ts.sales_web
        .answer_bytes(&url(bad), b"not a picture".to_vec());
    let t0 = Instant::now();
    put_kit(&admin);
    let s = idle(&admin);
    assert!(
        t0.elapsed() >= Duration::from_millis(350),
        "한 번에 한 장씩 받아요: {:?}",
        t0.elapsed()
    );
    assert_eq!(
        s["bg"],
        json!({"all": 4, "have": 3, "failed": 1, "fetching": false})
    );
    for (p, _) in &all {
        assert_eq!(ts.sales_web.calls(&url(p)), 1, "{p}");
    }
}

#[test]
fn fetch_button() {
    let ts = server();
    ts.work_today(KIM, "창동");
    let office = ts.pc_office(PARK);
    let r = office.post("/pc/api/forms/bg/fetch", &json!({}));
    assert_eq!((r.status, r.code().as_str()), (404, "forms_no_kit"));
    let all = answer_all(&ts);
    let (bad, bad_id) = &all[3];
    ts.sales_web.answer_bytes(&url(bad), b"<html>".to_vec());
    ts.sales_web.delay(&url(&all[0].0), 300);
    put_kit(&ts.pc_admin());
    assert_eq!(
        ok(&office.post("/pc/api/forms/bg/fetch", &json!({}))),
        json!({"started": false}),
        "도는 중이면 새로 시작하지 않아요"
    );
    assert_eq!(idle(&office)["bg"]["failed"], 1);
    assert_eq!(ts.sales_web.calls(&url(bad)), 1);
    // 고친 뒤 [지금 다 받기]는 10분을 기다리지 않고 실패한 그림을 다시 받아요.
    ts.sales_web.answer_bytes(&url(bad), PNG.to_vec());
    assert_eq!(
        ok(&office.post("/pc/api/forms/bg/fetch", &json!({}))),
        json!({"started": true})
    );
    let s = idle(&office);
    assert_eq!(
        s["bg"],
        json!({"all": 4, "have": 4, "failed": 0, "fetching": false})
    );
    assert_eq!(ts.sales_web.calls(&url(bad)), 2);
    assert!(file(&ts, bad_id).is_file());
    assert_eq!(
        ts.sales_web.calls(&url(&all[0].0)),
        1,
        "있는 그림은 다시 받지 않아요"
    );
    let staff = ts.pc_staff(KIM);
    let r = staff.post("/pc/api/forms/bg/fetch", &json!({}));
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    let r = office.post("/pc/api/forms/bg/fetch", &json!({"x": 1}));
    assert_eq!(r.status, 400);
}

#[test]
fn boot_prefetch_once_from_tick() {
    let ts = server();
    let all = answer_all(&ts);
    put_kit(&ts.pc_admin());
    idle(&ts.pc_admin());
    // 그림이 다 있으면 켠 뒤에도 미리 받지 않아요.
    let ts = ts.restart();
    assert!(!ts.tick().contains(&"forms_boot"));
    // 다른 PC로 되살린 것처럼 그림 폴더가 비었어요.
    std::fs::remove_dir_all(ts.state.cfg.data_dir.join("sales").join("forms")).unwrap();
    let ts = ts.restart();
    assert!(ts.tick().contains(&"forms_boot"));
    let admin = ts.pc_admin();
    let s = idle(&admin);
    assert_eq!(s["bg"]["have"], 4);
    assert!(!ts.tick().contains(&"forms_boot"), "켠 뒤 한 번만이에요");
    for (p, id) in &all {
        assert!(file(&ts, id).is_file());
        assert_eq!(ts.sales_web.calls(&url(p)), 2, "{p}");
    }
}

#[test]
fn staff_can_get_bg() {
    let ts = server();
    let all = answer_all(&ts);
    put_kit(&ts.pc_admin());
    idle(&ts.pc_admin());
    ts.work_today(KIM, "창동");
    let r = get_bg(&ts.pc_staff(KIM), &all[0].1);
    assert_eq!(r.status, 200);
    assert_eq!(r.body, PNG);
    let r = get_bg(&ts.pc(), &all[0].1);
    assert_eq!(r.status, 401);
    nosniff(&r);
}

/// 상태가 '받는 중 아님'이면 그때 받은 그림 수도 끝난 뒤의 것이어야 해요(마지막 그림을 받는 사이에 센 수를
/// 내보내면 화면이 '못 받은 그림'을 잠깐 잘못 보여요).
#[test]
fn status_never_idle_with_missing_picture() {
    let ts = server();
    let admin = ts.pc_admin();
    let all = answer_all(&ts);
    put_kit(&admin);
    idle(&admin);
    let (last_path, last_id) = all.last().unwrap();
    ts.sales_web.delay(&url(last_path), 20);
    for round in 0..30 {
        std::fs::remove_file(file(&ts, last_id)).unwrap();
        let r = ok(&admin.post("/pc/api/forms/bg/fetch", &json!({})));
        assert_eq!(r["started"], true, "round {round}");
        loop {
            let s = ok(&admin.get("/pc/api/forms/status"));
            if s["bg"]["fetching"] == false {
                assert_eq!(s["bg"]["have"], 4, "round {round}");
                break;
            }
        }
    }
}
