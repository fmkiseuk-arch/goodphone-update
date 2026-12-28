//! 스크립트용 글 명령(`TestServer::command`) 시험. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::testkit::{TestServer, T0};
use serde_json::Value;

const SECRET: &str = "86420975";

#[test]
fn testkit_commands_for_scripts() {
    let ts = TestServer::start();
    let mut answers: Vec<String> = Vec::new();
    let mut run = |line: &str| -> Result<String, String> {
        let r = ts.command(line);
        answers.push(format!("{r:?}"));
        r
    };

    assert_eq!(run("now"), Ok(T0.to_string()));
    assert_eq!(run("clock add 5000"), Ok(String::new()));
    assert_eq!(run("now"), Ok((T0 + 5000).to_string()));
    assert_eq!(run("now"), Ok("1796360708000".to_string()));

    assert_eq!(
        run(&format!("door set_pin 김시험 {SECRET}")),
        Ok(String::new())
    );
    let token = {
        let r = ts.login_on(
            "00000000-0000-4000-8000-0000000018a1",
            "김시험",
            SECRET,
            None,
        );
        assert_eq!(r.status, 200, "{}", r.code());
        let v = r.json();
        assert_eq!(v["status"], "ok");
        v["token"].as_str().unwrap().to_string()
    };

    assert_eq!(run("door mode not_active"), Ok(String::new()));
    assert_eq!(run("hello"), Ok("not_active".to_string()));
    assert_eq!(run("door mode normal"), Ok(String::new()));
    assert_eq!(run("hello"), Ok("ok".to_string()));

    let list = run("devices").unwrap();
    let list: Value = serde_json::from_str(&list).unwrap();
    let dev = list
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["person"] == "김시험")
        .expect("김시험의 기기");
    let id = dev["device_id"].as_i64().unwrap();
    assert_eq!(dev["state"], "approved");
    assert_eq!(dev["shared"], false);
    assert_eq!(run(&format!("device share {id}")), Ok(String::new()));
    let r = ts.http().with_token(&token).get("/api/v1/me");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["person"], Value::Null);
    assert_eq!(
        run(&format!("device share {id}")),
        Err("bad_state".to_string())
    );

    let e = run("nope").unwrap_err();
    assert!(e.starts_with("unknown command: nope"), "{e}");
    assert_eq!(run("clock add x"), Err("bad arguments".to_string()));
    assert_eq!(run("clock"), Err("bad arguments".to_string()));
    assert_eq!(run("sweep_test"), Ok("0".to_string()));

    for a in &answers {
        assert!(!a.contains(SECRET), "답에 비밀이 남았어요");
    }
    for l in ts.log.lines() {
        assert!(!l.contains(SECRET), "로그에 비밀이 남았어요");
    }
}

/// 로그를 직접 줄 수 있어요(예제 서버가 stderr 로그를 넘겨요). 준 로그에 서버 줄이 쌓여요.
#[test]
fn opts_log_receives_server_lines() {
    use goodphone_server::log::Log;
    let log = Log::memory();
    let ts = TestServer::start_with(goodphone_server::testkit::Opts {
        log: Some(log.clone()),
        ..Default::default()
    });
    let _ = ts.hello_now();
    assert!(!log.lines().is_empty(), "서버 로그가 준 로그에 와야 해요");
}

/// `seed batches <n>`: 긴 목록을 보려고 `창동`에 폰 하나씩 든 확인 대기 묶음 n개(1~500)를 넣어요.
#[test]
fn seed_batches_for_long_lists() {
    let ts = TestServer::start();
    let pending = || -> i64 {
        ts.read(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM batches WHERE state = 'pending'",
                [],
                |r| r.get(0),
            )
            .unwrap()
        })
    };
    let before = pending();
    assert_eq!(ts.command("seed batches 3"), Ok("3".to_string()));
    assert_eq!(pending(), before + 3);
    let h = ts.pc_office("박시험");
    let r = h.get("/pc/api/batches?state=pending");
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json()["batches"].as_array().unwrap().len() as i64,
        before + 3
    );
    for bad in ["seed batches 0", "seed batches 501", "seed batches x"] {
        assert_eq!(ts.command(bad), Err("bad arguments".to_string()), "{bad}");
    }
}

/// `seed sold <번호>`: 그 번호의 폰을 개통실 [확인] 전에 팔린 것(나감 · 판매, 확인 표시 없음)으로 바꿔요
/// (점검 STOCK-1 화면 시험이 써요). 없는 번호는 `bad arguments`예요.
#[test]
fn seed_sold_marks_a_phone_sold_before_confirm() {
    let ts = TestServer::start();
    assert_eq!(ts.command("seed batches 1"), Ok("1".to_string()));
    let number: String = ts.read(|c| {
        c.query_row(
            "SELECT number FROM units ORDER BY unit_id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(
        ts.command(&format!("seed sold {number}")),
        Ok(String::new())
    );
    let (state, kind, confirmed): (String, Option<String>, bool) = ts.read(|c| {
        c.query_row(
            "SELECT state, out_kind, confirmed_at IS NOT NULL FROM units WHERE number = ?1",
            [&number],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    });
    assert_eq!(
        (state.as_str(), kind.as_deref(), confirmed),
        ("out", Some("sale"), false)
    );
    // 묶음은 그대로 확인 대기이고, 묶음 보기에 '확인 전에 팔림' 표시가 서요.
    let batch: String = ts.read(|c| {
        c.query_row(
            "SELECT batch_id FROM units WHERE number = ?1",
            [&number],
            |r| r.get(0),
        )
        .unwrap()
    });
    let v = ts
        .pc_office("박시험")
        .get(&format!("/pc/api/batches/{batch}"))
        .json();
    assert_eq!(v["state"], "pending", "{v}");
    assert_eq!(v["marks"]["sold_unconfirmed"], 1, "{}", v["marks"]);
    assert_eq!(
        ts.command("seed sold 9999999"),
        Err("bad arguments".to_string())
    );
}

/// `seed sales_demo`·`sales bump`(판매 ① 계획 3C Task 2): 지어낸 제로노트 세상(`https://zn.example.com`)에서
/// 받기를 끝까지 하고 자료 판 번호를 돌려줘요. 관리 값 `xdev`에 나쁜 펫네임 한 줄, 그림은 1×1 PNG예요.
#[test]
fn seed_sales_demo_and_bump() {
    let ts = TestServer::start();
    let id: i64 = match ts.command("seed sales_demo") {
        Ok(s) => s.parse().expect("OK <숫자>"),
        Err(e) => panic!("seed sales_demo: {e}"),
    };
    let h = ts.pc_admin();
    let r = h.get("/pc/api/sales/data");
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["id"].as_i64(), Some(id));
    let cars = v["snap"]["car"].as_object().expect("snap.car");
    assert_eq!(cars.len(), 3);
    // 화면 U2 Task 5: SKT에 같은 기종 두 용량이 있어 [상담] 용량 단추를 볼 수 있어요.
    let skt: Vec<&str> = v["snap"]["car"]["SKT"]["devs"]
        .as_array()
        .expect("SKT devs")
        .iter()
        .filter_map(|d| d[0].as_str())
        .collect();
    for code in ["SM-C256", "SM-C512"] {
        assert!(skt.contains(&code), "{code}: {skt:?}");
    }
    let r = h.get("/pc/api/sales/admin");
    assert_eq!(r.status, 200, "{}", r.code());
    let a = r.json();
    assert_eq!(a["values"]["xdev"].as_array().map(Vec::len), Some(1));
    assert!(a["values"]["xdev"][0][3]
        .as_str()
        .unwrap()
        .contains("onerror"));
    for car in ["SKT", "KT", "LGUPLUS"] {
        assert_eq!(a["values"]["set"]["새 항목 보이기"][car], "Y", "{car}");
    }

    let colors = v["snap"]["colors"].as_object().expect("colors");
    let img = colors
        .values()
        .flat_map(|c| c.as_array().unwrap().iter())
        .find_map(|c| c[1].as_str())
        .expect("색상 그림 번호")
        .to_string();
    let r = h.get(&format!("/pc/sales/img/{img}"));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.header("content-type").as_deref(), Some("image/png"));

    // 상세(약속 1-3): 지어낸 요금제·유선 상품 설명이 있어요(PC [상담] 정보 칸 e2e, 3C Task 5).
    let r = h.get("/pc/api/sales/detail?kind=plan&id=100");
    assert_eq!(r.status, 200, "{}", r.code());
    let d = r.json();
    assert_eq!(d["detail"]["voice"], "무제한");
    assert!(
        d["detail"]["txt"].as_str().unwrap().contains('\n'),
        "줄바꿈"
    );
    let r = h.get("/pc/api/sales/detail?kind=wired&wcar=SKB&key=SKB-INTERNET-1");
    assert_eq!(r.status, 200, "{}", r.code());
    let d = r.json();
    assert_eq!(d["detail"]["ch"], 230);

    let bumped: i64 = match ts.command("sales bump KT 777700") {
        Ok(s) => s.parse().expect("OK <숫자>"),
        Err(e) => panic!("sales bump: {e}"),
    };
    assert!(bumped > id, "{bumped} > {id}");
    let r = h.get(&format!("/pc/api/sales/data?have={id}"));
    assert_eq!(r.json()["id"].as_i64(), Some(bumped));
    for bad in [
        "sales bump XX 1",
        "sales bump KT x",
        "sales",
        "sales bump KT",
    ] {
        assert_eq!(ts.command(bad), Err("bad arguments".to_string()), "{bad}");
    }
}
