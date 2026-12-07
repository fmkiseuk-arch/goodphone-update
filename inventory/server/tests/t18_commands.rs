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
