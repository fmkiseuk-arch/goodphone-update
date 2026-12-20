//! 판매 ① 계획 3B Task 6·7: 받기 한 번(지어낸 제로노트 세상, 시험 시계). 다시 하기 · 멈춤 · 앞 판 쓰기 · 색상 ·
//! 그림 등록 · 새 항목 숨기기 · 켤 때 정리 · 매일 09:15 받기.

use goodphone_server::sales::fetch::{
    self, req_cards, req_device_info, req_devices, req_plans, req_sups, req_usim, req_wired, Why,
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

/// 2차 점검 SRVREST-2: 공시 목록을 못 받은 단말이 몇 대뿐(1/3 아래)이면 그 단말이 그날 [상담]에서 사라졌어요. 앞 판에
/// 그 단말이 있으면 단말 줄은 그대로 두고 공시만 앞 판 것을 쓰며, 상담 화면 알림에 그 단말 코드를 적어요.
#[test]
fn failed_plan_list_keeps_previous_support() {
    let ts = server(10);
    let fake = &ts.sales_web;
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    assert_eq!(s1["car"]["SKT"]["devs"].as_array().unwrap().len(), 10);
    let vec_of = |s: &Value, code: &str| -> Value {
        let car = &s["car"]["SKT"];
        let d = car["devs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d[0] == code)
            .unwrap_or_else(|| panic!("{code} 단말 줄"))
            .clone();
        car["vecs"][d[5].as_u64().unwrap() as usize].clone()
    };
    let lost = zn::code(4);
    let kept = vec_of(&s1, &lost);
    // 이튿날: SK 공시가 오르고, 4번 단말의 공시 목록은 끝내 못 받아요.
    ts.clock.add(24 * HOUR);
    zn::bump_support(fake, BASE, "SKT", 10_000);
    fake.fail(&req_plans(BASE, "SKT", &zn::idx("SKT", 4)).url, WebErr::Net);
    let r2 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial", "{row}");
    assert!(
        problems(&row).contains(&"SK 단말 1개 공시 못 받음".to_string()),
        "{:?}",
        problems(&row)
    );
    let s2 = snap(&ts, r2);
    assert_eq!(
        codes(&s2, "SKT"),
        codes(&s1, "SKT"),
        "단말 열 대 그대로, 차례도 그대로"
    );
    assert_eq!(vec_of(&s2, &lost), kept, "못 받은 단말은 앞 판 공시");
    assert_ne!(
        vec_of(&s2, &zn::code(5)),
        vec_of(&s1, &zn::code(5)),
        "받은 단말은 새 공시"
    );
    assert_eq!(s2["cv"]["SKT"], s2["v"], "통신사는 이번 자료");
    let when = s1["v"].as_str().unwrap().to_string();
    let (date, hm) = when.split_once(' ').unwrap();
    let mut md = date.split('-').skip(1).map(|x| x.parse::<u32>().unwrap());
    let note = format!(
        "SK {lost} 공시는 {}월 {}일 {hm} 자료예요",
        md.next().unwrap(),
        md.next().unwrap()
    );
    assert!(notes(&s2).contains(&note), "{:?}", notes(&s2));
    // 사흘째에도 못 받으면 그대로 처음 받은 날 공시이고, 알림의 날짜도 그날이에요.
    ts.clock.add(24 * HOUR);
    let r3 = fetch(&ts, Why::Daily);
    let s3 = snap(&ts, r3);
    assert_eq!(codes(&s3, "SKT"), codes(&s1, "SKT"));
    assert_eq!(vec_of(&s3, &lost), kept);
    assert!(notes(&s3).contains(&note), "{:?}", notes(&s3));
    // 받은 대로 바뀐 것: 앞 판과 같은 단말 줄이라 '단말 빠짐'이 아니에요.
    let ch = ts.read(|c| store::changes_of(c, r2).unwrap());
    assert!(!ch.iter().any(|x| x["what"] == "dev_del"), "{ch:?}");
}

/// 3차 점검 A4-fetch-1(검토 반영): 통신사를 통째로 앞 판으로 쓴 날에도 앞 판의 '… 공시는 ○월 ○일 자료예요' 알림을
/// 옮겨요. 그래야 그다음 날 같은 단말 공시를 또 못 받아도 날짜가 처음 받은 날로 이어져요.
#[test]
fn whole_previous_carrier_keeps_support_note() {
    let ts = server(12);
    let fake = &ts.sales_web;
    let r1 = fetch(&ts, Why::Daily);
    let lost = zn::code(4);
    let note = format!("SK {lost} 공시는 {} 자료예요", md(&snap(&ts, r1)["v"]));
    // 둘째 날: 4번 단말 공시만 못 받아요.
    ts.clock.add(24 * HOUR);
    let plans4 = req_plans(BASE, "SKT", &zn::idx("SKT", 4)).url;
    fake.fail(&plans4, WebErr::Net);
    let r2 = fetch(&ts, Why::Daily);
    let s2 = snap(&ts, r2);
    assert!(notes(&s2).contains(&note), "{:?}", notes(&s2));
    // 셋째 날: SK 단말 목록을 못 받아 SK 통째로 앞 판(둘째 날)을 써요. 4번 단말 공시는 여전히 첫날 것이에요.
    ts.clock.add(24 * HOUR);
    let devs = req_devices(BASE, "SKT").url;
    fake.fail(&devs, WebErr::Status(500));
    let r3 = fetch(&ts, Why::Daily);
    let s3 = snap(&ts, r3);
    assert!(notes(&s3).contains(&note), "{:?}", notes(&s3));
    // 넷째 날: SK는 다시 받지만 4번 단말 공시는 또 못 받아요. 날짜는 둘째 날로 밀리지 않고 첫날이에요.
    ts.clock.add(24 * HOUR);
    fake.pass(&devs);
    let r4 = fetch(&ts, Why::Daily);
    let s4 = snap(&ts, r4);
    assert_eq!(s4["cv"]["SKT"], s4["v"]);
    assert!(notes(&s4).contains(&note), "{:?}", notes(&s4));
    // 다섯째 날: 4번 단말 공시를 또 못 받고 SK 단말이 다섯으로 줄어 SK 통째로 앞 판을 써요. 같은 알림은 한 번만이에요.
    ts.clock.add(24 * HOUR);
    zn::world_car(fake, BASE, "SKT", 5);
    let r5 = fetch(&ts, Why::Daily);
    let s5 = snap(&ts, r5);
    assert_eq!(s5["cv"]["SKT"], s4["v"], "SK는 앞 판");
    let n5 = notes(&s5);
    assert_eq!(n5.iter().filter(|n| **n == note).count(), 1, "{n5:?}");
}

/// 앞 판이 없거나 앞 판에도 없던 단말은 그대로 빠지고, 요금제가 바뀌었으면 앞 판 공시를 이번 요금제 차례로 옮겨요(앞
/// 판에 없던 요금제는 빈칸).
#[test]
fn failed_plan_list_maps_previous_support_to_new_plans() {
    let ts = server(10);
    let fake = &ts.sales_web;
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    ts.clock.add(24 * HOUR);
    zn::add_items(fake, BASE, "SKT");
    fake.fail(&req_plans(BASE, "SKT", &zn::idx("SKT", 4)).url, WebErr::Net);
    // 단말 목록은 받았어요: 4번 단말의 출고가가 바뀌었어요.
    let url = req_devices(BASE, "SKT").url;
    let mut list: Value = serde_json::from_slice(&fake.answer_of(&url).unwrap()).unwrap();
    for d in list["data"].as_array_mut().unwrap() {
        if d["device_name"] == zn::code(4) {
            d["factory_price"] = json!(990_000);
        }
    }
    fake.answer(&url, &list.to_string());
    let r2 = fetch(&ts, Why::Daily);
    let s2 = snap(&ts, r2);
    let car1 = &s1["car"]["SKT"];
    let car2 = &s2["car"]["SKT"];
    let plan_ids = |car: &Value| -> Vec<i64> {
        car["plans"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p[0].as_i64().unwrap())
            .collect()
    };
    let (p1, p2) = (plan_ids(car1), plan_ids(car2));
    assert_eq!(p2.len(), p1.len() + 1, "새 요금제 하나");
    let row_of = |car: &Value, code: &str| -> Value {
        car["devs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d[0] == code)
            .unwrap_or_else(|| panic!("{code} 단말 줄"))
            .clone()
    };
    let lost = zn::code(4);
    let v1 = &car1["vecs"][row_of(car1, &lost)[5].as_u64().unwrap() as usize];
    let v2 = &car2["vecs"][row_of(car2, &lost)[5].as_u64().unwrap() as usize];
    for (at, id) in p2.iter().enumerate() {
        let want = match p1.iter().position(|k| k == id) {
            Some(old) => v1[old].clone(),
            None => Value::Null,
        };
        assert_eq!(v2[at], want, "요금제 {id}");
    }
    // 단말 정보(출고가 등)는 이번에 받은 단말 목록 것이에요(공시만 앞 판).
    assert_eq!(row_of(car2, &lost)[3], json!(990_000));
    assert_ne!(row_of(car1, &lost)[3], json!(990_000));
    assert_eq!(row_of(car2, &lost)[1], row_of(car1, &lost)[1]);
    // 앞 판에 없던 단말은 그대로 빠져요.
    fake.fail(&req_plans(BASE, "KT", &zn::idx("KT", 4)).url, WebErr::Net);
    zn::world_car(fake, BASE, "LGUPLUS", 11);
    fake.fail(
        &req_plans(BASE, "LGUPLUS", &zn::idx("LGUPLUS", 10)).url,
        WebErr::Net,
    );
    ts.clock.add(24 * HOUR);
    let r3 = fetch(&ts, Why::Daily);
    let s3 = snap(&ts, r3);
    assert!(codes(&s3, "KT").contains(&lost));
    assert_eq!(
        codes(&s3, "LGUPLUS").len(),
        10,
        "{:?}",
        codes(&s3, "LGUPLUS")
    );
    assert!(!codes(&s3, "LGUPLUS").contains(&zn::code(10)));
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
    assert_eq!(
        ev[0]["added"], vals2["hide"],
        "처음 숨긴 것이라 더한 것이 전부예요"
    );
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

/// 2차 점검 SRVREST-6: 숨긴 목록이 길면 기록이 전체의 앞 200자라 앞뒤가 같았어요. 이제 새로 숨긴 것만 적어요.
#[test]
fn auto_hide_record_lists_added_items() {
    let ts = server(3);
    let set = json!({"새 항목 보이기": {"SKT": "N", "KT": "Y", "LGUPLUS": ""}});
    let old: Vec<String> = (0..30).map(|k| format!("SK|가상부가{k:02}")).collect();
    let hide = json!({"부가": old.clone()});
    ts.write(|tx| {
        store::admin_put(tx, "set", &set, 0)?;
        store::admin_put(tx, "hide", &hide, 0).map(|_| ())
    })
    .unwrap();
    fetch(&ts, Why::Daily);
    ts.clock.add(HOUR);
    zn::add_items(&ts.sales_web, BASE, "SKT");
    fetch(&ts, Why::Manual);
    let ev: Vec<Value> = ts.read(|c| {
        c.prepare("SELECT data FROM events WHERE kind = 'settings_changed'")
            .unwrap()
            .query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .map(|t| serde_json::from_str::<Value>(&t.unwrap()).unwrap())
            .filter(|d| d["by"] == "auto")
            .collect()
    });
    assert_eq!(ev.len(), 1);
    assert!(ev[0].to_string().contains("SK|새부가-SKT"), "{}", ev[0]);
    assert_eq!(
        ev[0]["added"],
        json!({"부가": ["SK|새부가-SKT"], "보험": ["SK|새보험-SKT"], "카드": ["SK|제휴카드|새카드-SKT"],
               "유선": ["SKT|new-SKB"]})
    );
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

/// SK 단말 셋(0~2번)의 요금제 목록을 `n`개(지어낸 가상요금제, 번호 700부터)로, 공시는 모두 `sup`으로 바꿔요.
fn skt_plans(ts: &TestServer, n: usize, sup: Value) {
    let rows: Vec<Value> = (0..n)
        .map(|k| {
            json!({
                "plan_idx": 700 + k, "plan_name": format!("가상요금제{k:02}"),
                "price": 30_000 + k * 1_000, "data": "10GB", "voice": "무제한", "join_yn": "Y",
                "support_money_mnp": sup, "support_money_change": sup, "support_money": sup,
            })
        })
        .collect();
    let body = json!({ "data": rows }).to_string();
    for i in 0..3 {
        ts.sales_web
            .answer(&req_plans(BASE, "SKT", &zn::idx("SKT", i)).url, &body);
    }
}

/// 2차 점검 SRVREST-1: 요금제 목록이 크게 줄어 오면(앞 10개 이상 → 절반 아래) 단말 규칙처럼 그 통신사는 앞 판을
/// 통째로 쓰고 결과는 '일부 어제 자료'예요(빈 목록만 막아서 30개가 10개로 줄어도 그대로 저장됐어요).
#[test]
fn shrunk_plan_list_takes_whole_previous_carrier() {
    let ts = server(3);
    skt_plans(&ts, 30, json!(300_000));
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    assert_eq!(s1["car"]["SKT"]["plans"].as_array().unwrap().len(), 30);
    ts.clock.add(24 * HOUR);
    skt_plans(&ts, 10, json!(300_000));
    let r2 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial", "{row}");
    let s2 = snap(&ts, r2);
    assert_eq!(s2["car"]["SKT"]["plans"].as_array().unwrap().len(), 30);
    assert_eq!(s2["car"]["SKT"], s1["car"]["SKT"], "SK는 앞 판 그대로");
    assert_eq!(s2["cv"]["SKT"], s1["v"]);
    assert_eq!(s2["cv"]["KT"], s2["v"]);
    assert!(
        problems(&row).contains(&"SK 요금제 10개(앞 30개) → 앞 자료를 써요".to_string()),
        "{:?}",
        problems(&row)
    );
    assert!(
        notes(&s2)
            .iter()
            .any(|n| n.starts_with("SK 요금제가 10개로 줄어 ")),
        "{:?}",
        notes(&s2)
    );
    // 절반 이상 남으면 줄어든 그대로 새 자료예요.
    ts.clock.add(24 * HOUR);
    skt_plans(&ts, 15, json!(300_000));
    let r3 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r3);
    assert_eq!(row["result"], "ok", "{row}");
    let s3 = snap(&ts, r3);
    assert_eq!(s3["car"]["SKT"]["plans"].as_array().unwrap().len(), 15);
}

/// 3차 점검 A4-fetch-1: 요금제가 크게 줄어 앞 판을 쓴 다음 받기에도 같은 개수로 오면 정말 줄어든 것으로 보고 새
/// 요금제를 써요(전에는 앞 판의 긴 목록과만 견줘 새 요금제가 끝내 들어오지 못했어요).
#[test]
fn shrunk_plan_list_taken_when_repeated() {
    let ts = server(3);
    skt_plans(&ts, 30, json!(300_000));
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    ts.clock.add(24 * HOUR);
    skt_plans(&ts, 10, json!(300_000));
    let r2 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r2)["result"], "partial");
    let s2 = snap(&ts, r2);
    assert_eq!(s2["car"]["SKT"]["plans"].as_array().unwrap().len(), 30);
    assert_eq!(s2["cv"]["SKT"], s1["v"]);
    // 둘째 10개: 줄어든 채 이어져서 새 요금제를 써요.
    ts.clock.add(24 * HOUR);
    let r3 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r3);
    assert_eq!(row["result"], "ok", "{row}");
    let s3 = snap(&ts, r3);
    assert_eq!(s3["car"]["SKT"]["plans"].as_array().unwrap().len(), 10);
    assert_eq!(s3["cv"]["SKT"], s3["v"]);
    assert!(
        notes(&s3).contains(&"SK 요금제가 10개로 줄어든 채 이어져 새 요금제를 써요".to_string()),
        "{:?}",
        notes(&s3)
    );
}

/// 4차 점검 B4-fetch-1: 요금제가 크게 줄어 앞 판을 쓴 날 [지금 받기]를 한 번 더 눌러 같은 개수로 와도 같은 날이라
/// 그대로 앞 자료예요(잠깐 짧은 목록을 다시 받기 한 번으로 받아들이지 않아요). 다음 날 받기에도 같은 개수면 새
/// 요금제를 써요.
#[test]
fn shrunk_plan_list_same_day_repeat_keeps_previous() {
    let ts = server(3);
    skt_plans(&ts, 30, json!(300_000));
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    ts.clock.add(24 * HOUR);
    skt_plans(&ts, 10, json!(300_000));
    let r2 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r2)["result"], "partial");
    // 5분 뒤 [지금 받기]도 10개: 같은 날이라 그대로 첫날 요금제(30개)를 써요.
    ts.clock.add(5 * 60_000);
    let r3 = fetch(&ts, Why::Manual);
    let row = run_row(&ts, r3);
    assert_eq!(row["result"], "partial", "{row}");
    let s3 = snap(&ts, r3);
    assert_eq!(s3["car"]["SKT"]["plans"].as_array().unwrap().len(), 30);
    assert_eq!(s3["cv"]["SKT"], s1["v"]);
    assert!(
        problems(&row).contains(&"SK 요금제 10개(앞 30개) → 앞 자료를 써요".to_string()),
        "{:?}",
        problems(&row)
    );
    // 다음 날도 10개: 줄어든 채 이어져서 새 요금제를 써요.
    ts.clock.add(24 * HOUR);
    let r4 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r4);
    assert_eq!(row["result"], "ok", "{row}");
    let s4 = snap(&ts, r4);
    assert_eq!(s4["car"]["SKT"]["plans"].as_array().unwrap().len(), 10);
    assert!(
        notes(&s4).contains(&"SK 요금제가 10개로 줄어든 채 이어져 새 요금제를 써요".to_string()),
        "{:?}",
        notes(&s4)
    );
}

/// 부가·보험·카드 목록도 크게 줄어 오면(앞 10개 이상 → 절반 아래) 빈 목록처럼 그 목록만 앞 판을 써요. 유심은
/// 비어도 되는 목록이라 줄어도 받은 그대로예요.
#[test]
fn shrunk_list_uses_previous_list() {
    let ts = server(3);
    let fake = &ts.sales_web;
    let sups = |n: usize| {
        let rows: Vec<Value> = (0..n)
            .map(|k| json!({"service_name": format!("가상부가{k:02}"), "service_fee": 3300, "service_type": "부가"}))
            .collect();
        json!({ "data": rows }).to_string()
    };
    let usim = |n: usize| {
        let rows: Vec<Value> = (0..n)
            .map(|k| json!({"usim_type": format!("가상유심{k:02}"), "usim_fee": 7700}))
            .collect();
        json!({ "data": rows }).to_string()
    };
    fake.answer(&req_sups(BASE, "SKT").url, &sups(20));
    fake.answer(&req_usim(BASE, "SKT").url, &usim(12));
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    assert_eq!(s1["car"]["SKT"]["sups"].as_array().unwrap().len(), 20);
    ts.clock.add(24 * HOUR);
    fake.answer(&req_sups(BASE, "SKT").url, &sups(5));
    fake.answer(&req_usim(BASE, "SKT").url, &usim(2));
    let r2 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial", "{row}");
    let s2 = snap(&ts, r2);
    assert_eq!(s2["car"]["SKT"]["sups"], s1["car"]["SKT"]["sups"]);
    assert_eq!(s2["car"]["SKT"]["usim"].as_array().unwrap().len(), 2);
    assert_eq!(
        s2["cv"]["SKT"], s2["v"],
        "목록 하나라서 통신사 시각은 이번 것"
    );
    assert!(
        problems(&row).contains(&"SK 부가 5개(앞 20개) → 앞 자료를 써요".to_string()),
        "{:?}",
        problems(&row)
    );
    assert!(
        notes(&s2)
            .iter()
            .any(|n| n.starts_with("SK 부가 목록이 5개로 줄어 ")),
        "{:?}",
        notes(&s2)
    );
    assert!(
        !problems(&row).iter().any(|p| p.contains("유심")),
        "{:?}",
        problems(&row)
    );
}

/// 자료 묶음의 `v`(`YYYY-MM-DD HH:mm`) → 알림 글의 `M월 D일 HH:mm`.
fn md(v: &Value) -> String {
    let s = v.as_str().expect("v");
    let (date, hm) = s.split_once(' ').expect("날짜와 시각");
    let mut it = date.split('-').skip(1);
    let m: u32 = it.next().unwrap().parse().unwrap();
    let d: u32 = it.next().unwrap().parse().unwrap();
    format!("{m}월 {d}일 {hm}")
}

/// SK 부가 목록을 `n`개(지어낸 가상부가)로 바꿔요.
fn skt_sups(ts: &TestServer, n: usize) {
    let rows: Vec<Value> = (0..n)
        .map(|k| json!({"service_name": format!("가상부가{k:02}"), "service_fee": 3300, "service_type": "부가"}))
        .collect();
    ts.sales_web.answer(
        &req_sups(BASE, "SKT").url,
        &json!({ "data": rows }).to_string(),
    );
}

/// 3차 점검 A4-fetch-1: 앞 판 목록을 쓸 때 알림 날짜는 그 목록을 실제로 받은 날이에요(다음 날 앞 판의 받기 시각으로
/// 밀리지 않아요). 크게 줄어든 목록이 다음 받기에도 같은 개수로 오면 정말 줄어든 것으로 보고 새 목록을 써요.
#[test]
fn shrunk_list_keeps_first_date_then_takes_repeat() {
    let ts = server(3);
    skt_sups(&ts, 20);
    let r1 = fetch(&ts, Why::Daily);
    let d1 = md(&snap(&ts, r1)["v"]);
    // 둘째 날 5개: 앞 판(첫날) 20개를 써요.
    ts.clock.add(24 * HOUR);
    skt_sups(&ts, 5);
    let r2 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r2)["result"], "partial");
    let s2 = snap(&ts, r2);
    assert_eq!(s2["car"]["SKT"]["sups"].as_array().unwrap().len(), 20);
    assert!(
        notes(&s2).contains(&format!("SK 부가 목록이 5개로 줄어 {d1} 자료를 써요")),
        "{:?}",
        notes(&s2)
    );
    // 셋째 날 6개(앞 받기와 개수가 달라요): 그대로 앞 자료이고, 날짜는 둘째 날이 아니라 첫날이에요.
    ts.clock.add(24 * HOUR);
    skt_sups(&ts, 6);
    let r3 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r3)["result"], "partial");
    let s3 = snap(&ts, r3);
    assert_eq!(s3["car"]["SKT"]["sups"].as_array().unwrap().len(), 20);
    assert!(
        notes(&s3).contains(&format!("SK 부가 목록이 6개로 줄어 {d1} 자료를 써요")),
        "{:?}",
        notes(&s3)
    );
    // 넷째 날도 6개: 줄어든 채 이어져서 새 목록을 써요(결과는 성공, 상담 화면에 알려요).
    ts.clock.add(24 * HOUR);
    let r4 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r4);
    assert_eq!(row["result"], "ok", "{row}");
    let s4 = snap(&ts, r4);
    assert_eq!(s4["car"]["SKT"]["sups"].as_array().unwrap().len(), 6);
    assert_eq!(s4["cv"]["SKT"], s4["v"]);
    assert!(
        notes(&s4).contains(&"SK 부가 목록이 6개로 줄어든 채 이어져 새 목록을 써요".to_string()),
        "{:?}",
        notes(&s4)
    );
    // 다섯째 날은 그대로 새 자료예요(알림 없음).
    ts.clock.add(24 * HOUR);
    let r5 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r5)["result"], "ok");
    assert!(
        notes(&snap(&ts, r5)).is_empty(),
        "{:?}",
        notes(&snap(&ts, r5))
    );
    // 이틀 내리 못 받아도 날짜는 그 목록을 받은 날(다섯째 날)이에요.
    ts.sales_web
        .fail(&req_sups(BASE, "SKT").url, WebErr::Status(500));
    let d5 = md(&snap(&ts, r5)["v"]);
    ts.clock.add(24 * HOUR);
    let r6 = fetch(&ts, Why::Daily);
    let s6 = snap(&ts, r6);
    assert!(
        notes(&s6).contains(&format!("SK 부가 목록을 못 받아 {d5} 자료를 써요")),
        "{:?}",
        notes(&s6)
    );
    ts.clock.add(24 * HOUR);
    let r7 = fetch(&ts, Why::Daily);
    let s7 = snap(&ts, r7);
    assert_eq!(s7["car"]["SKT"]["sups"].as_array().unwrap().len(), 6);
    assert!(
        notes(&s7).contains(&format!("SK 부가 목록을 못 받아 {d5} 자료를 써요")),
        "{:?}",
        notes(&s7)
    );
}

/// 4차 점검 B4-fetch-1: 목록이 크게 줄어 앞 판을 쓴 날 [지금 받기]를 한 번 더 눌러 같은 개수로 와도 같은 날이라
/// 그대로 앞 자료예요. 다음 날 받기에도 같은 개수면 새 목록을 써요.
#[test]
fn shrunk_list_same_day_repeat_keeps_previous() {
    let ts = server(3);
    skt_sups(&ts, 20);
    let r1 = fetch(&ts, Why::Daily);
    let d1 = md(&snap(&ts, r1)["v"]);
    ts.clock.add(24 * HOUR);
    skt_sups(&ts, 5);
    let r2 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r2)["result"], "partial");
    // 5분 뒤 [지금 받기]도 5개: 같은 날이라 그대로 첫날 20개를 써요.
    ts.clock.add(5 * 60_000);
    let r3 = fetch(&ts, Why::Manual);
    let row = run_row(&ts, r3);
    assert_eq!(row["result"], "partial", "{row}");
    let s3 = snap(&ts, r3);
    assert_eq!(s3["car"]["SKT"]["sups"].as_array().unwrap().len(), 20);
    assert!(
        notes(&s3).contains(&format!("SK 부가 목록이 5개로 줄어 {d1} 자료를 써요")),
        "{:?}",
        notes(&s3)
    );
    // 다음 날도 5개: 줄어든 채 이어져서 새 목록을 써요.
    ts.clock.add(24 * HOUR);
    let r4 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r4);
    assert_eq!(row["result"], "ok", "{row}");
    let s4 = snap(&ts, r4);
    assert_eq!(s4["car"]["SKT"]["sups"].as_array().unwrap().len(), 5);
    assert!(
        notes(&s4).contains(&"SK 부가 목록이 5개로 줄어든 채 이어져 새 목록을 써요".to_string()),
        "{:?}",
        notes(&s4)
    );
}

/// 3차 점검 A4-fetch-1(검토 반영): 유선 목록도 이틀 넘게 못 받거나 비어 오면 알림 날짜는 그 목록을 실제로 받은
/// 날이에요(앞 판의 받기 시각으로 날마다 하루씩 밀리지 않아요).
#[test]
fn wired_list_keeps_first_date() {
    let ts = server(3);
    let fake = &ts.sales_web;
    let r1 = fetch(&ts, Why::Daily);
    let s1 = snap(&ts, r1);
    let d1 = md(&s1["v"]);
    let url = req_wired(BASE, "KT", "INTERNET").url;
    fake.fail(&url, WebErr::Status(500));
    let want = format!("KT 유선 인터넷 목록을 못 받아 {d1} 자료를 써요");
    for day in 2..=3 {
        ts.clock.add(24 * HOUR);
        let r = fetch(&ts, Why::Daily);
        let s = snap(&ts, r);
        assert_eq!(s["wired"]["KT"]["INTERNET"], s1["wired"]["KT"]["INTERNET"]);
        assert!(notes(&s).contains(&want), "{day}일째 {:?}", notes(&s));
    }
    // 넷째 날은 빈 목록으로 와도 그대로 첫날 자료이고 날짜도 첫날이에요.
    fake.pass(&url);
    fake.answer(&url, r#"{"data":[]}"#);
    ts.clock.add(24 * HOUR);
    let r4 = fetch(&ts, Why::Daily);
    let s4 = snap(&ts, r4);
    assert_eq!(s4["wired"]["KT"]["INTERNET"], s1["wired"]["KT"]["INTERNET"]);
    assert!(
        notes(&s4).contains(&format!("KT 유선 인터넷 목록이 비어 {d1} 자료를 써요")),
        "{:?}",
        notes(&s4)
    );
}

/// 공시를 읽을 수 없는 모양("500,000원")으로 보내면 모두 0원이 돼요. 앞 판은 아니었는데 공시 칸이 절반 넘게 0원이면
/// '일부 어제 자료'로 적어 [자료]에서 알 수 있게 해요(받은 자료는 그대로 써요).
#[test]
fn support_turned_mostly_zero_is_partial() {
    let ts = server(3);
    skt_plans(&ts, 5, json!(300_000));
    fetch(&ts, Why::Daily);
    ts.clock.add(24 * HOUR);
    skt_plans(&ts, 5, json!("500,000원"));
    let r2 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r2);
    assert_eq!(row["result"], "partial", "{row}");
    assert!(
        problems(&row).contains(&"SK 공시가 절반 넘게 0원이에요(앞 자료는 아니었어요)".to_string()),
        "{:?}",
        problems(&row)
    );
    // 3차 점검 A4-fetch-3: 상담 화면에도 알려요.
    let warn = "SK 공시가 대부분 0원으로 왔어요. 공시를 확인하고 상담해요".to_string();
    assert!(
        notes(&snap(&ts, r2)).contains(&warn),
        "{:?}",
        notes(&snap(&ts, r2))
    );
    // 이튿날도 0원이면 앞 판도 0원이지만, 앞 판에 남긴 표시로 계속 '일부 어제 자료'와 알림이에요.
    ts.clock.add(24 * HOUR);
    let r3 = fetch(&ts, Why::Daily);
    let row = run_row(&ts, r3);
    assert_eq!(row["result"], "partial", "{row}");
    assert!(
        problems(&row).contains(&"SK 공시가 절반 넘게 0원이에요(앞 자료도 그랬어요)".to_string()),
        "{:?}",
        problems(&row)
    );
    assert!(
        notes(&snap(&ts, r3)).contains(&warn),
        "{:?}",
        notes(&snap(&ts, r3))
    );
    // 공시가 다시 읽히면 알림이 없어져요.
    ts.clock.add(24 * HOUR);
    skt_plans(&ts, 5, json!(300_000));
    let r4 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r4)["result"], "ok");
    assert!(!notes(&snap(&ts, r4)).contains(&warn));
    // 다시 0원이 되면 또 알리고, 이어지는 동안 계속 알려요.
    ts.clock.add(24 * HOUR);
    skt_plans(&ts, 5, json!(0));
    let r5 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r5)["result"], "partial");
    ts.clock.add(24 * HOUR);
    let r6 = fetch(&ts, Why::Daily);
    assert_eq!(run_row(&ts, r6)["result"], "partial", "표시가 이어져요");
    assert!(notes(&snap(&ts, r6)).contains(&warn));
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
