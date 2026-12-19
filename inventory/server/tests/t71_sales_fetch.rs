//! 판매 ① 계획 3B Task 6·7: 받기 한 번(지어낸 제로노트 세상, 시험 시계). 다시 하기 · 멈춤 · 앞 판 쓰기 · 색상 ·
//! 그림 등록 · 새 항목 숨기기 · 켤 때 정리 · 매일 09:15 받기.

use goodphone_server::sales::fetch::{
    self, req_cards, req_device_info, req_devices, req_plans, req_sups, req_wired, Why,
};
use goodphone_server::sales::web::WebErr;
use goodphone_server::sales::{store, CARS, WIRED, WTYPES};
use goodphone_server::testkit::{zn, TestServer, T0};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

const BASE: &str = "https://zn.example.com";
const HOUR: i64 = 3_600_000;

fn server(devs: usize) -> TestServer {
    let ts = TestServer::start();
    zn::world(&ts.sales_web, BASE, devs);
    ts.write(|tx| store::source_put(tx, BASE, 0)).unwrap();
    ts
}

fn start(ts: &TestServer, by: &str, why: Why) -> (i64, bool) {
    ts.run(async { fetch::start(&ts.state, by, why) }).unwrap()
}

fn wait(ts: &TestServer) {
    let until = Instant::now() + Duration::from_secs(30);
    while ts.state.sales.running.lock().unwrap().is_some() {
        assert!(Instant::now() < until, "받기가 끝나지 않아요");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// 받기 한 번을 끝까지(새로 시작해야 해요).
fn fetch(ts: &TestServer, why: Why) -> i64 {
    let by = if matches!(why, Why::Manual) {
        "김직원"
    } else {
        "auto"
    };
    let (run, fresh) = start(ts, by, why);
    assert!(fresh, "새로 시작해야 해요");
    wait(ts);
    run
}

fn run_row(ts: &TestServer, run: i64) -> Value {
    ts.read(|c| store::run_get(c, run).unwrap().expect("받기 기록"))
}

fn snap(ts: &TestServer, id: i64) -> Value {
    store::snap_read(ts.data_dir(), id).expect("자료 묶음 파일")
}

fn problems(row: &Value) -> Vec<String> {
    row["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap().to_string())
        .collect()
}

fn notes(s: &Value) -> Vec<String> {
    s["notes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap().to_string())
        .collect()
}

fn codes(s: &Value, car: &str) -> Vec<String> {
    s["car"][car]["devs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d[0].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn first_fetch_builds_snap() {
    let ts = server(3);
    let run = fetch(&ts, Why::Daily);
    let row = run_row(&ts, run);
    assert_eq!(row["result"], "ok", "{row}");
    assert_eq!(row["changes"], 0);
    assert_eq!(row["id"], run);
    assert_eq!(row["by"], "auto");
    assert_eq!(problems(&row), Vec::<String>::new());
    let s = snap(&ts, run);
    assert_eq!(s["id"], run);
    let v = s["v"].as_str().unwrap();
    assert_eq!(v.len(), 16, "YYYY-MM-DD HH:mm: {v}");
    assert_eq!(s["cv"], json!({"SKT": v, "KT": v, "LGUPLUS": v}));
    assert_eq!(s["notes"], json!([]));
    for car in ["SKT", "KT", "LGUPLUS"] {
        let c = &s["car"][car];
        let plans = c["plans"].as_array().unwrap();
        assert_eq!(plans.len(), 5);
        let fees: Vec<i64> = plans.iter().map(|p| p[2].as_i64().unwrap()).collect();
        assert!(
            fees.windows(2).all(|w| w[0] <= w[1]),
            "월요금 차례 {fees:?}"
        );
        assert_eq!(
            codes(&s, car),
            [zn::code(0), zn::code(1), zn::code(2)],
            "걸러질 단말은 빼요"
        );
        assert!(c["devs"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d[6] == "SMARTWATCH"));
        for kind in ["pre", "post"] {
            let cards = c["cards"][kind].as_array().unwrap();
            assert_eq!(cards.len(), 2);
            for x in cards {
                assert_eq!(x.as_array().unwrap().len(), 19);
                assert_eq!(x[17], 0, "카드 상세 채움");
                assert_eq!(x[18], "자동이체");
            }
        }
        assert_eq!(c["sups"].as_array().unwrap().len(), 2);
        assert_eq!(c["ins"].as_array().unwrap().len(), 2);
        assert_eq!(c["usim"].as_array().unwrap().len(), 2);
    }
    assert_eq!(s["wired"]["SKB"]["INTERNET"].as_array().unwrap().len(), 2);
    let keys: BTreeSet<&String> = s["colors"].as_object().unwrap().keys().collect();
    let want: Vec<String> = (0..3).map(zn::code).collect();
    assert_eq!(
        keys,
        want.iter().collect::<BTreeSet<_>>(),
        "색상 키는 단말 코드"
    );
    let black = &s["colors"][zn::code(0)][0];
    assert_eq!(black[0], "블랙");
    assert_eq!(black[1].as_str().unwrap().len(), 64, "그림 번호");
    assert_eq!(s["colors"][zn::code(0)][1], json!(["화이트", null]));
    // 그림 등록: 카드 그림 · QR · 단말 색 그림
    let imgs: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM sales_images", [], |r| r.get(0))
            .unwrap()
    });
    assert!(imgs >= 12 * 2 + 3, "그림 {imgs}개");
    let card_img = s["car"]["SKT"]["cards"]["pre"][0][10]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        ts.read(|c| store::img_url_of(c, &card_img).unwrap())
            .as_deref(),
        Some("https://zn.example.com/img/card/11.png")
    );
    // 단말 번호 표
    assert_eq!(
        ts.read(|c| store::devidx_get(c, "KT", &zn::code(1)).unwrap()),
        Some(zn::idx("KT", 1))
    );
}

#[test]
fn fetch_twice_gives_same_run() {
    let ts = server(3);
    ts.sales_web
        .delay(&req_plans(BASE, "SKT", &zn::idx("SKT", 0)).url, 400);
    let (run, fresh) = start(&ts, "auto", Why::Daily);
    assert!(fresh);
    assert_eq!(start(&ts, "김직원", Why::Manual), (run, false));
    wait(&ts);
    assert_eq!(run_row(&ts, run)["result"], "ok");
    let n: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM sales_runs", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(n, 1, "겹쳐 받지 않아요");
}

#[test]
fn second_fetch_diffs() {
    let ts = server(3);
    let r1 = fetch(&ts, Why::Daily);
    ts.clock.add(HOUR);
    zn::bump_support(&ts.sales_web, BASE, "KT", 10_000);
    let r2 = fetch(&ts, Why::Manual);
    assert!(r2 > r1);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "ok");
    assert_eq!(row["by"], "김직원");
    let ch = ts.read(|c| store::changes_of(c, r2).unwrap());
    assert_eq!(row["changes"], ch.len());
    assert!(
        ch.iter().any(|x| x["car"] == "KT" && x["what"] == "sup"),
        "{ch:?}"
    );
    assert!(ch.iter().all(|x| x["car"] == "KT"), "{ch:?}");
    let against: Option<i64> = ts.read(|c| {
        c.query_row("SELECT against FROM sales_runs WHERE run = ?1", [r2], |r| {
            r.get(0)
        })
        .unwrap()
    });
    assert_eq!(against, Some(r1));
}

#[test]
fn empty_list_uses_previous() {
    let ts = server(3);
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    ts.clock.add(HOUR);
    ts.sales_web
        .answer(&req_cards(BASE, "KT", "PRE").url, r#"{"data":[]}"#);
    let r2 = fetch(&ts, Why::Manual);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial", "{row}");
    let s2 = snap(&ts, r2);
    assert_eq!(
        s2["car"]["KT"]["cards"]["pre"],
        s1["car"]["KT"]["cards"]["pre"]
    );
    assert!(
        notes(&s2).iter().any(|n| n.starts_with("KT ")),
        "{:?}",
        notes(&s2)
    );
    assert!(
        problems(&row).iter().any(|p| p.starts_with("KT ")),
        "{:?}",
        problems(&row)
    );
    let v2 = s2["v"].as_str().unwrap();
    assert_ne!(v2, s1["v"].as_str().unwrap());
    assert_eq!(s2["cv"]["KT"], v2, "목록 하나라서 통신사 시각은 이번 것");
    assert_eq!(s2["cv"]["SKT"], v2);
}

#[test]
fn car_fallback_when_devices_halve() {
    let ts = server(12);
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    ts.clock.add(HOUR);
    zn::world_car(&ts.sales_web, BASE, "LGUPLUS", 5);
    let r2 = fetch(&ts, Why::Manual);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial");
    let s2 = snap(&ts, r2);
    assert_eq!(
        s2["car"]["LGUPLUS"], s1["car"]["LGUPLUS"],
        "그 통신사 전부 앞 판"
    );
    assert_eq!(s2["cv"]["LGUPLUS"], s1["v"]);
    assert_eq!(s2["cv"]["SKT"], s2["v"]);
    assert!(
        notes(&s2).iter().any(|n| n.starts_with("LG ")),
        "{:?}",
        notes(&s2)
    );
    assert!(
        problems(&row).iter().any(|p| p.starts_with("LG ")),
        "{:?}",
        problems(&row)
    );
}

#[test]
fn missing_car_without_previous() {
    let ts = server(3);
    ts.sales_web
        .fail(&req_devices(BASE, "LGUPLUS").url, WebErr::Status(500));
    let run = fetch(&ts, Why::Daily);
    let row = run_row(&ts, run);
    assert_eq!(row["result"], "partial");
    let s = snap(&ts, run);
    assert!(s["car"].get("LGUPLUS").is_none(), "앞 판이 없으면 빼요");
    assert!(s["cv"].get("LGUPLUS").is_none());
    assert!(s["car"].get("SKT").is_some());
    assert!(
        problems(&row).iter().any(|p| p.starts_with("LG 단말 목록")),
        "{:?}",
        problems(&row)
    );
}

#[test]
fn retries_then_ok() {
    let ts = server(3);
    ts.sales_web.fail_times(&req_sups(BASE, "SKT").url, 2);
    let run = fetch(&ts, Why::Daily);
    let row = run_row(&ts, run);
    assert_eq!(row["result"], "ok", "{row}");
    assert_eq!(row["failed_calls"], 0);
    assert_eq!(ts.sales_web.calls(&req_sups(BASE, "SKT").url), 3);
    assert_eq!(row["calls"], ts.sales_web.total(), "다시 한 수도 세요");
}

#[test]
fn stop_after_five_in_a_row() {
    let ts = server(6);
    let r1 = fetch(&ts, Why::Daily);
    let fake = &ts.sales_web;
    for car in ["SKT", "KT", "LGUPLUS"] {
        for i in 0..6 {
            fake.fail(&req_plans(BASE, car, &zn::idx(car, i)).url, WebErr::Timeout);
        }
    }
    let others = |f: &goodphone_server::sales::fake::FakeWeb| -> usize {
        ["KT", "LGUPLUS"]
            .iter()
            .flat_map(|car| (0..6).map(move |i| req_plans(BASE, car, &zn::idx(car, i)).url))
            .map(|u| f.calls(&u))
            .sum()
    };
    let before_total = fake.total();
    let before_others = others(fake);
    ts.clock.add(HOUR);
    let r2 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "failed");
    assert_eq!(row["id"], Value::Null);
    assert!(
        problems(&row)
            .iter()
            .any(|p| p.contains("제로노트가 계속 안 돼요")),
        "{:?}",
        problems(&row)
    );
    let used = fake.total() - before_total;
    assert!(used <= 1 + 40, "멈춰야 해요: {used}");
    assert_eq!(
        others(fake),
        before_others,
        "다른 통신사 요금제 목록은 부르지 않아요"
    );
    assert_eq!(row["calls"], used);
    assert_eq!(ts.read(|c| store::latest_ok(c).unwrap()), Some(r1));
    assert_eq!(snap(&ts, r1)["id"], r1, "앞 판 파일 그대로");
    ts.settle_alerts();
    let fails = |ts: &TestServer| {
        ts.door
            .alerts()
            .iter()
            .filter(|a| a.0 == "sales_fail")
            .count()
    };
    let errs = |ts: &TestServer| -> Vec<i64> {
        ts.state
            .core
            .errors()
            .iter()
            .filter(|e| e.code == "sales_fetch")
            .map(|e| e.n)
            .collect()
    };
    assert_eq!(fails(&ts), 1);
    assert_eq!(
        ts.door
            .alerts()
            .iter()
            .find(|a| a.0 == "sales_fail")
            .unwrap()
            .1,
        None
    );
    let e1 = errs(&ts);
    assert_eq!(e1.len(), 1);
    // [지금 받기] 실패는 화면이 보여 줘요: 알림·오류 줄이 늘지 않아요
    ts.clock.add(HOUR);
    let r3 = fetch(&ts, Why::Manual);
    assert_eq!(run_row(&ts, r3)["result"], "failed");
    ts.settle_alerts();
    assert_eq!(fails(&ts), 1);
    assert_eq!(errs(&ts), e1);
}

#[test]
fn support_fail_threshold_boundaries() {
    let ts = server(3);
    let fake = &ts.sales_web;
    // (가) SK 한 대(1/3)만 실패 → 그 단말만 빼요
    fake.fail(&req_plans(BASE, "SKT", &zn::idx("SKT", 0)).url, WebErr::Net);
    let r1 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r1);
    assert_eq!(row["result"], "partial");
    let s1 = snap(&ts, r1);
    assert_eq!(codes(&s1, "SKT"), [zn::code(1), zn::code(2)]);
    assert!(
        problems(&row).contains(&"SK 단말 1개 공시 못 받음".to_string()),
        "{:?}",
        problems(&row)
    );
    assert_eq!(s1["cv"]["SKT"], s1["v"]);
    // (나) SK 두 대(2/3) 실패 → SK 전부 앞 판
    fake.pass(&req_plans(BASE, "SKT", &zn::idx("SKT", 0)).url);
    fake.fail(&req_plans(BASE, "SKT", &zn::idx("SKT", 1)).url, WebErr::Net);
    fake.fail(&req_plans(BASE, "SKT", &zn::idx("SKT", 2)).url, WebErr::Net);
    ts.clock.add(HOUR);
    let r2 = fetch(&ts, Why::Manual);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial");
    let s2 = snap(&ts, r2);
    assert_eq!(s2["car"]["SKT"], s1["car"]["SKT"]);
    assert_eq!(s2["cv"]["SKT"], s1["v"]);
    assert_eq!(s2["cv"]["KT"], s2["v"]);
    assert!(
        problems(&row).iter().any(|p| p.starts_with("SK ")),
        "{:?}",
        problems(&row)
    );
    assert!(
        notes(&s2).iter().any(|n| n.starts_with("SK ")),
        "{:?}",
        notes(&s2)
    );
}

#[test]
fn colors_once() {
    let ts = server(3);
    fetch(&ts, Why::Daily);
    ts.clock.add(HOUR);
    fetch(&ts, Why::Manual);
    let fake = &ts.sales_web;
    let first: usize = (0..3)
        .map(|i| fake.calls(&req_device_info(BASE, &zn::idx("SKT", i)).url))
        .sum();
    let rest: usize = ["KT", "LGUPLUS"]
        .iter()
        .flat_map(|car| (0..3).map(move |i| req_device_info(BASE, &zn::idx(car, i)).url))
        .map(|u| fake.calls(&u))
        .sum();
    assert_eq!(first, 3, "단말 코드마다 한 번, 첫 통신사의 단말 번호로");
    assert_eq!(rest, 0);
}

#[test]
fn new_items_hidden_when_set_n() {
    let ts = server(3);
    let set = json!({"새 항목 보이기": {"SKT": "N", "KT": "Y", "LGUPLUS": ""}});
    ts.write(|tx| store::admin_put(tx, "set", &set, 0).map(|_| ()))
        .unwrap();
    let hide_rev = |ts: &TestServer| ts.read(|c| store::admin_all(c).unwrap());
    let auto_events = |ts: &TestServer| -> Vec<Value> {
        ts.read(|c| {
            c.prepare("SELECT data FROM events WHERE kind = 'settings_changed'")
                .unwrap()
                .query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .map(|t| serde_json::from_str::<Value>(&t.unwrap()).unwrap())
                .filter(|d| d["by"] == "auto")
                .collect()
        })
    };
    let (rev0, vals0) = hide_rev(&ts);
    fetch(&ts, Why::Daily);
    let (rev1, vals1) = hide_rev(&ts);
    assert_eq!(
        (rev1, &vals1["hide"]),
        (rev0, &vals0["hide"]),
        "첫 받기는 숨기지 않아요"
    );
    ts.clock.add(HOUR);
    for car in ["SKT", "KT"] {
        zn::world_car(&ts.sales_web, BASE, car, 4); // 새 단말 하나
        zn::add_items(&ts.sales_web, BASE, car);
    }
    let r2 = fetch(&ts, Why::Manual);
    assert_eq!(run_row(&ts, r2)["result"], "ok");
    let (rev2, vals2) = hide_rev(&ts);
    assert_eq!(
        vals2["hide"],
        json!({"부가": ["SK|새부가-SKT"], "보험": ["SK|새보험-SKT"], "카드": ["SK|제휴카드|새카드-SKT"], "유선": ["SKT|new-SKB"]})
    );
    assert!(rev2 > rev1);
    let ev = auto_events(&ts);
    assert_eq!(ev.len(), 1);
    assert_eq!(ev[0]["what"], "sales_admin");
    assert_eq!(ev[0]["field"], "hide");
    assert!(ev[0]["after"].as_str().unwrap().chars().count() <= 200);
    ts.clock.add(HOUR);
    fetch(&ts, Why::Manual);
    let (rev3, vals3) = hide_rev(&ts);
    assert_eq!(
        (rev3, &vals3["hide"]),
        (rev2, &vals2["hide"]),
        "새 것이 없으면 그대로"
    );
    assert_eq!(auto_events(&ts).len(), 1);
}

#[test]
fn restart_marks_running_failed() {
    let ts = TestServer::start();
    let now = ts.state.clock.now_ms();
    let run = ts
        .write(|tx| store::run_start(tx, "auto", "daily", now))
        .unwrap();
    let ts = ts.restart();
    let row = run_row(&ts, run);
    assert_eq!(row["result"], "failed");
    assert_eq!(row["problems"], json!(["서버가 다시 켜져서 멈췄어요"]));
    let restarted: i64 = ts.read(|c| {
        c.query_row(
            "SELECT restarted FROM sales_runs WHERE run = ?1",
            [run],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(restarted, 1);
    assert!(ts.state.sales.running.lock().unwrap().is_none());
}

#[test]
fn no_source_no_fetch() {
    let ts = TestServer::start();
    zn::world(&ts.sales_web, BASE, 3);
    let e = ts
        .run(async { fetch::start(&ts.state, "auto", Why::Daily) })
        .unwrap_err();
    assert_eq!(e.body()["error"]["code"], "sales_off");
    assert_eq!(ts.sales_web.total(), 0);
    let n: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM sales_runs", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(n, 0);
}

#[test]
fn secret_url_not_in_logs() {
    let ts = server(3);
    ts.sales_web
        .fail(&req_sups(BASE, "KT").url, WebErr::Status(503));
    ts.sales_web
        .fail(&req_devices(BASE, "LGUPLUS").url, WebErr::Timeout);
    let run = fetch(&ts, Why::Daily);
    ts.clock.add(HOUR);
    fetch(&ts, Why::Manual);
    let lines = ts.log.lines();
    assert!(
        lines.iter().any(|l| l.contains("sales")),
        "받기 로그가 있어요: {lines:?}"
    );
    for l in &lines {
        assert!(!l.contains("zn.example.com"), "로그에 주소: {l}");
        assert!(!l.contains("https://"), "로그에 주소: {l}");
    }
    let texts: Vec<String> = ts.read(|c| {
        c.prepare("SELECT COALESCE(data, '') || COALESCE(reason, '') FROM events")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert!(texts.iter().all(|t| !t.contains("zn.example.com")));
    let row = run_row(&ts, run).to_string();
    assert!(!row.contains("zn.example.com"), "{row}");
}

const DAY: i64 = 86_400_000;

/// 시험 시계 날에서 `days`일 뒤 KST `h:m`.
fn kst(days: i64, h: i64, m: i64) -> i64 {
    let midnight = (T0 + 9 * HOUR).div_euclid(DAY) * DAY - 9 * HOUR;
    midnight + days * DAY + (h * 60 + m) * 60_000
}

fn last_run(ts: &TestServer) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT MAX(run) FROM sales_runs", [], |r| r.get(0))
            .unwrap()
    })
}

fn has_sales(ts: &TestServer) -> bool {
    ts.tick().contains(&"sales")
}

#[test]
fn tick_starts_sales_at_915() {
    // 주소가 비면 받지 않아요.
    let empty = TestServer::start();
    empty.clock.set(kst(1, 9, 15));
    assert!(!has_sales(&empty));

    let ts = server(3);
    ts.clock.set(kst(1, 9, 14));
    assert!(!has_sales(&ts), "09:14는 아직이에요");
    ts.clock.set(kst(1, 9, 15));
    assert!(has_sales(&ts));
    wait(&ts);
    let r1 = last_run(&ts);
    assert_eq!(run_row(&ts, r1)["result"], "ok");
    ts.clock.set(kst(1, 9, 20));
    assert!(!has_sales(&ts), "그날 자동은 한 번이에요");

    // 다음 날 자동 받기가 실패하면 그날은 다시 안 해요.
    for car in CARS {
        ts.sales_web
            .fail(&req_devices(BASE, car).url, WebErr::Timeout);
    }
    for (wcar, _) in WIRED {
        for t in WTYPES {
            ts.sales_web
                .fail(&req_wired(BASE, wcar, t).url, WebErr::Timeout);
        }
    }
    ts.clock.set(kst(2, 9, 15));
    assert!(has_sales(&ts));
    wait(&ts);
    let r2 = last_run(&ts);
    assert!(r2 > r1);
    assert_eq!(run_row(&ts, r2)["result"], "failed");
    for (h, m) in [(11, 0), (20, 0)] {
        ts.clock.set(kst(2, h, m));
        assert!(!has_sales(&ts), "{h}:{m}에 다시 하면 안 돼요");
    }
    // 사람이 [지금 받기]를 누르면 그날도 받아요(주소 `POST sales/fetch`는 Task 9).
    let (_, fresh) = start(&ts, "김직원", Why::Manual);
    assert!(fresh);
    wait(&ts);
    // 그다음 날은 다시 자동이에요.
    ts.clock.set(kst(3, 9, 15));
    assert!(has_sales(&ts));
    wait(&ts);
}

#[test]
fn tick_fetches_when_latest_file_missing() {
    let ts = server(3);
    ts.clock.set(kst(1, 9, 15));
    assert!(has_sales(&ts));
    wait(&ts);
    let r1 = last_run(&ts);
    // 되살린 뒤처럼 성공 판의 파일이 없으면 새벽에도 바로 받아요(60분에 한 번까지).
    std::fs::remove_file(store::snap_path(ts.data_dir(), r1)).unwrap();
    ts.clock.set(kst(2, 3, 0));
    assert!(has_sales(&ts));
    wait(&ts);
    let r2 = last_run(&ts);
    assert_eq!(run_row(&ts, r2)["result"], "ok");
    let why: String = ts.read(move |c| {
        c.query_row("SELECT why FROM sales_runs WHERE run = ?1", [r2], |r| {
            r.get(0)
        })
        .unwrap()
    });
    assert_eq!(why, "missing");
    ts.clock.set(kst(2, 3, 30));
    assert!(!has_sales(&ts), "새 판 파일이 있어요");
}

/// 마지막 점검 A1: 요금제 목록이 모두 비어 오면(단말은 있는데 요금제 0개) 그 통신사는 앞 판을 통째로 써요
/// (앞 요금제만 끼우면 단말 공시 줄과 어긋나 공시가 0원으로 보여요).
#[test]
fn empty_plan_lists_take_whole_previous_carrier() {
    let ts = server(3);
    let fake = &ts.sales_web;
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    for i in 0..3 {
        fake.answer(
            &req_plans(BASE, "SKT", &zn::idx("SKT", i)).url,
            r#"{"data":[]}"#,
        );
    }
    ts.clock.add(HOUR);
    let r2 = fetch(&ts, Why::Manual);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial");
    let s2 = snap(&ts, r2);
    assert_eq!(s2["car"]["SKT"], s1["car"]["SKT"], "SK는 앞 판 그대로");
    assert_eq!(s2["cv"]["SKT"], s1["v"]);
    assert_eq!(s2["cv"]["KT"], s2["v"]);
    assert!(
        problems(&row).contains(&"SK 요금제 0개 → 앞 자료를 써요".to_string()),
        "{:?}",
        problems(&row)
    );
    assert!(
        notes(&s2)
            .iter()
            .any(|n| n.starts_with("SK 요금제가 0개라 ")),
        "{:?}",
        notes(&s2)
    );
}

/// 앞 판이 없을 때 요금제 0개인 통신사는 빼요(요금제 없는 통신사를 새 자료처럼 보이지 않게).
#[test]
fn empty_plan_lists_without_previous_drop_carrier() {
    let ts = server(3);
    for i in 0..3 {
        ts.sales_web.answer(
            &req_plans(BASE, "SKT", &zn::idx("SKT", i)).url,
            r#"{"data":[]}"#,
        );
    }
    let r1 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r1);
    assert_eq!(row["result"], "partial");
    let s1 = snap(&ts, r1);
    assert!(
        s1["car"].get("SKT").is_none(),
        "요금제 없는 SK는 빼요: {}",
        s1["car"]
    );
    assert!(s1["car"].get("KT").is_some());
    assert!(
        problems(&row).contains(&"SK 요금제 0개".to_string()),
        "{:?}",
        problems(&row)
    );
}

/// 마지막 점검 A2: 통신사 자료를 다 받은 뒤 고를 수 있는 단계(유선 15목록)가 연달아 실패해 멈춰도 받기를 버리지
/// 않아요: 못 받은 것은 앞 판으로 채운 새 묶음이고 결과는 '일부 어제 자료'(알림 없음)예요.
#[test]
fn optional_phase_stop_keeps_run() {
    let ts = server(3);
    let fake = &ts.sales_web;
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    for (wcar, _) in WIRED {
        for t in WTYPES {
            fake.fail(&req_wired(BASE, wcar, t).url, WebErr::Net);
        }
    }
    ts.clock.add(HOUR);
    let r2 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial", "{:?}", problems(&row));
    let s2 = snap(&ts, r2);
    assert_eq!(s2["id"], r2);
    assert_eq!(s2["wired"], s1["wired"], "유선은 앞 판");
    assert_eq!(s2["cv"]["SKT"], s2["v"], "통신사 자료는 새것");
    assert!(
        problems(&row).contains(&fetch::STOPPED_PART.to_string()),
        "{:?}",
        problems(&row)
    );
    ts.settle_alerts();
    assert_eq!(
        ts.door
            .alerts()
            .iter()
            .filter(|a| a.0 == "sales_fail")
            .count(),
        0,
        "일부 어제 자료는 실패 알림이 아니에요"
    );
}

/// 마지막 점검 A3: 서버를 끄라는 요청이 오면 받기가 남은 부름을 하지 않고 끝나요(꺼질 때 붙잡지 않게). 실패 알림은
/// 보내지 않아요.
#[test]
fn exit_request_stops_fetch() {
    let ts = server(3);
    let fake = &ts.sales_web;
    for car in CARS {
        for i in 0..3 {
            fake.delay(&req_plans(BASE, car, &zn::idx(car, i)).url, 700);
        }
    }
    let (run, fresh) = start(&ts, "auto", Why::Daily);
    assert!(fresh);
    let until = Instant::now() + Duration::from_secs(5);
    while fake.calls(&req_plans(BASE, "SKT", &zn::idx("SKT", 0)).url) == 0 {
        assert!(Instant::now() < until, "SK 요금제를 부르지 않았어요");
        std::thread::sleep(Duration::from_millis(5));
    }
    ts.state.core.request_exit(0);
    wait(&ts);
    let later: usize = ["KT", "LGUPLUS"]
        .iter()
        .flat_map(|car| (0..3).map(move |i| req_plans(BASE, car, &zn::idx(car, i)).url))
        .map(|u| fake.calls(&u))
        .sum();
    assert_eq!(later, 0, "끄라는 요청 뒤에는 부르지 않아요");
    let row = run_row(&ts, run);
    assert_eq!(row["result"], "failed");
    assert!(
        problems(&row).contains(&fetch::EXITING.to_string()),
        "{:?}",
        problems(&row)
    );
    ts.settle_alerts();
    assert_eq!(
        ts.door
            .alerts()
            .iter()
            .filter(|a| a.0 == "sales_fail")
            .count(),
        0,
        "끄느라 멈춘 받기는 알림을 보내지 않아요"
    );
}
