//! 공통 HTTP 층 시험: `hello`의 모양, 모든 답의 머리글(`Cache-Control`·`X-Robots-Tag`·`X-Gp-*`),
//! 길잡이가 내는 404·405와 추출기의 글자 답도 JSON 실패로, 처리 중 panic → 500, JSON 본문 한도와
//! 남은 본문 버리기, 로그 한 줄, 시험용 서버(다시 켜기·기본 세상), 실행 파일의 새 DB 거절.
//! 시험 값은 모두 지어낸 것이에요.

use axum::extract::Path;
use axum::http::StatusCode;
use axum::middleware::from_fn_with_state;
use axum::routing::{get, post};
use axum::Router;
use goodphone_server::api_v1::route_list;
use goodphone_server::db::settings;
use goodphone_server::error::{ApiError, Code};
use goodphone_server::http::scope::{api_scope, ApiJson, Out};
use goodphone_server::testkit::{Http, Resp, TestServer, DOOR_KEY, T0};
use serde_json::json;
use std::collections::HashSet;
use std::io::Read;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const JSON_MAX: usize = 1_048_576;

fn is_hex32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// 설정 표에 적힌 DB 판 번호.
fn db_epoch(ts: &TestServer) -> String {
    let epoch = ts.read(|c| settings::get_json(c, "epoch").unwrap());
    epoch.unwrap().as_str().unwrap().to_string()
}

/// 본문이 정확히 `{"error":{"code","message"}}` 꼴이고 코드가 `code`, 글이 비어 있지 않아요.
fn assert_error_shape(r: &Resp, code: &str) {
    let v = r.json();
    let top: Vec<&String> = v.as_object().unwrap().keys().collect();
    assert_eq!(top, ["error"]);
    let error = v["error"].as_object().unwrap();
    let mut keys: Vec<&str> = error.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["code", "message"]);
    assert_eq!(error["code"], code);
    assert!(error["message"].as_str().is_some_and(|m| !m.is_empty()));
}

/// `/api/v1`과 같은 꼴의 실패: 상태, 코드, JSON 머리글.
fn assert_api_error(r: &Resp, status: u16, code: &str) {
    assert_eq!(r.status, status, "{code}");
    assert_error_shape(r, code);
    assert_eq!(
        r.header("content-type").as_deref(),
        Some("application/json; charset=utf-8")
    );
}

/// 시험용 길잡이를 시험 서버의 런타임에서 빈 포트로 띄우고 그 주소를 돌려줘요.
fn serve_on(ts: &TestServer, app: Router) -> String {
    ts.run(async move {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await });
        format!("http://{addr}")
    })
}

/// `{"a":"xxx…"}` 꼴의 맞는 JSON 객체를 정확히 `len`바이트로.
fn json_object_of_len(len: usize) -> Vec<u8> {
    let pad = len - br#"{"a":""}"#.len();
    format!(r#"{{"a":"{}"}}"#, "x".repeat(pad)).into_bytes()
}

#[test]
fn hello_shape() {
    let ts = TestServer::start();
    let r = ts.http().get("/api/v1/hello");
    assert_eq!(r.status, 200);
    assert_eq!(
        r.header("content-type").as_deref(),
        Some("application/json; charset=utf-8")
    );
    let v = r.json();
    let keys: Vec<&String> = v.as_object().unwrap().keys().collect();
    assert_eq!(
        keys,
        [
            "epoch",
            "hide_recents",
            "min_app_version",
            "now",
            "server_version"
        ]
    );
    assert_eq!(v["hide_recents"], false);
    assert_eq!(v["server_version"], goodphone_server::server_version());
    assert_eq!(v["min_app_version"], "0.1.0");
    assert_eq!(v["now"], T0);
    let epoch = v["epoch"].as_str().unwrap();
    assert!(is_hex32(epoch), "{epoch}");
    assert_eq!(epoch, db_epoch(&ts));

    // 버전 머리글이 없어도, 엉뚱한 열쇠가 있어도 `hello`는 답해요.
    let r = ts.http().with_version(None).get("/api/v1/hello");
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["epoch"], epoch);
    let r = ts
        .http()
        .with_header("Authorization", "Bearer gp1_wrong")
        .get("/api/v1/hello");
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["epoch"], epoch);
}

#[test]
fn api_headers_on_success_and_router_errors() {
    let ts = TestServer::start();
    let epoch = db_epoch(&ts);
    let http = ts.http();
    let call = |method: &str| match method {
        "GET hello" => http.get("/api/v1/hello"),
        "GET nope" => http.get("/api/v1/nope"),
        "POST hello" => http.post("/api/v1/hello", &json!({"a": 1})),
        _ => unreachable!(),
    };
    for (now, step) in [(T0, 0), (T0 + 5000, 5000)] {
        ts.clock.add(step);
        for (what, status, code) in [
            ("GET hello", 200, None),
            ("GET nope", 404, Some("not_found")),
            ("POST hello", 405, Some("method_not_allowed")),
        ] {
            let r = call(what);
            assert_eq!(r.status, status, "{what}");
            assert_eq!(r.header("x-gp-epoch"), Some(epoch.clone()), "{what}");
            assert_eq!(r.header("x-gp-now"), Some(now.to_string()), "{what}");
            assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
            assert_eq!(
                r.header("x-robots-tag").as_deref(),
                Some("noindex, nofollow")
            );
            assert_eq!(
                r.header("content-type").as_deref(),
                Some("application/json; charset=utf-8")
            );
            if let Some(code) = code {
                assert_error_shape(&r, code);
            }
        }
    }
}

#[test]
fn outside_api_has_cache_headers_but_no_gp_headers() {
    let ts = TestServer::start();
    let r = ts.http().get("/nope");
    assert_eq!(r.status, 404);
    assert!(r.body.is_empty());
    assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
    assert_eq!(
        r.header("x-robots-tag").as_deref(),
        Some("noindex, nofollow")
    );
    assert_eq!(r.header("x-gp-epoch"), None);
    assert_eq!(r.header("x-gp-now"), None);
}

#[test]
fn router_errors_answer_after_reading_the_body() {
    // 본문을 읽지 않고 답하면 큰 본문을 보내던 쪽은 답 대신 연결 오류를 받아요.
    let ts = TestServer::start();
    let http = ts.http();
    let big = vec![b'x'; 4_000_000];
    for _ in 0..5 {
        assert_api_error(&http.post_raw("/api/v1/nope", &big), 404, "not_found");
        assert_api_error(
            &http.post_raw("/api/v1/hello", &big),
            405,
            "method_not_allowed",
        );
    }
}

/// 처리 중에 panic 하는 처리기. 반환 타입을 적어 두지 않으면 rustc 1.97에서 never 타입 기본값
/// 경고(`dependency_on_unit_never_type_fallback`, 기본이 오류)에 걸려요.
async fn boom() -> Out {
    panic!("boom")
}

#[test]
fn panic_in_handler_is_500_json_and_server_lives() {
    let ts = TestServer::start();
    let app = Router::new()
        .route("/boom", get(boom))
        .route("/fine", get(|| async { Out(json!({"fine": true})) }))
        .layer(from_fn_with_state(ts.state.clone(), api_scope));
    let http = Http::new(&serve_on(&ts, app));
    for _ in 0..2 {
        let r = http.get("/boom");
        assert_api_error(&r, 500, "internal");
        assert_eq!(r.header("x-gp-epoch"), Some(db_epoch(&ts)));
        assert_eq!(r.header("x-gp-now"), Some(T0.to_string()));
        // 바로 다음 요청도 답해요.
        let r = http.get("/fine");
        assert_eq!(r.status, 200);
        assert_eq!(r.json(), json!({"fine": true}));
    }
    assert_eq!(ts.http().get("/api/v1/hello").status, 200);
}

#[test]
fn text_failures_become_api_errors() {
    let ts = TestServer::start();
    let app = Router::new()
        .route(
            "/n/{n}",
            get(|Path(n): Path<u32>| async move { Out(json!({ "n": n })) }),
        )
        .route(
            "/status/{code}",
            get(|Path(code): Path<u16>| async move {
                (StatusCode::from_u16(code).unwrap(), "글자 답")
            }),
        )
        .route("/conflict", get(|| async { ApiError::of(Code::Duplicate) }))
        .layer(from_fn_with_state(ts.state.clone(), api_scope));
    let http = Http::new(&serve_on(&ts, app));

    // axum의 `Path` 추출기가 스스로 낸 400 글자 답.
    let r = http.get("/n/abc");
    assert_api_error(&r, 400, "bad_request");
    assert_eq!(r.header("x-gp-epoch"), Some(db_epoch(&ts)));
    let ok = http.get("/n/7");
    assert_eq!(ok.status, 200);
    assert_eq!(ok.json(), json!({"n": 7}));

    for (status, want_status, code) in [
        (400, 400, "bad_request"),
        (404, 404, "not_found"),
        (405, 405, "method_not_allowed"),
        (413, 413, "too_large"),
        (418, 500, "internal"),
        (503, 500, "internal"),
    ] {
        let r = http.get(&format!("/status/{status}"));
        assert_api_error(&r, want_status, code);
        assert!(r.header("x-gp-now").is_some());
    }
    // 400보다 작은 답과 이미 JSON인 실패는 그대로예요.
    let r = http.get("/status/200");
    assert_eq!(r.status, 200);
    assert_eq!(r.body, "글자 답".as_bytes());
    assert_api_error(&http.get("/conflict"), 409, "duplicate");
}

#[test]
fn api_json_limits() {
    let ts = TestServer::start();
    let app = Router::new()
        .route(
            "/echo",
            post(|ApiJson(v): ApiJson| async move {
                Out(json!({ "a_len": v["a"].as_str().map(str::len) }))
            }),
        )
        .layer(from_fn_with_state(ts.state.clone(), api_scope));
    let http = Http::new(&serve_on(&ts, app));

    // 1MB를 1바이트 넘는 맞는 JSON: 413을 연결 오류 없이 읽어요(남은 본문을 버리고 답해요).
    let over = json_object_of_len(JSON_MAX + 1);
    for _ in 0..10 {
        assert_api_error(&http.post_raw("/echo", &over), 413, "too_large");
    }
    // 8MB를 넘는 본문도 413이에요.
    let huge = vec![b' '; 8_388_609];
    assert_api_error(&http.post_raw("/echo", &huge), 413, "too_large");
    // 정확히 1MB의 맞는 JSON은 받아요.
    let r = http.post_raw("/echo", &json_object_of_len(JSON_MAX));
    assert_eq!(r.status, 200);
    assert_eq!(r.json(), json!({"a_len": JSON_MAX - 8}));
    // 객체가 아니거나 깨졌거나 비었으면 400이에요.
    for bad in [&b"[1,2]"[..], b"\"x\"", b"{\"a\":", b""] {
        assert_api_error(&http.post_raw("/echo", bad), 400, "bad_request");
    }
}

#[test]
fn api_log_line_leaves_out_the_query() {
    let ts = TestServer::start();
    assert_eq!(ts.http().get("/api/v1/nope?n=TESTSN0001").status, 404);
    let lines = ts.log.lines();
    let http_lines: Vec<&str> = lines
        .iter()
        .filter_map(|line| line.split_once(' ').map(|(_, rest)| rest))
        .filter(|rest| rest.starts_with("http "))
        .collect();
    assert_eq!(http_lines.len(), 1, "{http_lines:?}");
    let (head, ms) = http_lines[0].rsplit_once(" ms=").unwrap();
    assert_eq!(head, "http method=GET path=/api/v1/nope status=404");
    assert!(ms.parse::<u64>().is_ok(), "{ms}");
    assert!(lines.iter().all(|line| !line.contains("TESTSN0001")));
}

#[test]
fn restart_keeps_epoch_and_server_id() {
    let ts = TestServer::start();
    let epoch = ts.http().get("/api/v1/hello").json()["epoch"].clone();
    let server_id = ts.state.server_id.clone();
    let data_dir = ts.data_dir().to_path_buf();
    let old_base = ts.base.clone();

    let ts = ts.restart();
    assert_ne!(ts.base, old_base);
    assert_eq!(ts.data_dir(), data_dir);
    assert_eq!(ts.state.server_id, server_id);
    let r = ts.http().get("/api/v1/hello");
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["epoch"], epoch);
    // 기본 세상을 다시 넣지 않아요.
    let places: i64 = ts.read(|c| {
        c.query_row("SELECT count(*) FROM places", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(places, 3);
}

#[test]
fn world_is_seeded() {
    let ts = TestServer::start();
    let places: Vec<(i64, String, i64)> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT place_id, name, sort FROM places WHERE active = 1 AND deleted = 0 ORDER BY sort")
            .unwrap();
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)));
        rows.unwrap().collect::<Result<_, _>>().unwrap()
    });
    let named: Vec<(&str, i64)> = places.iter().map(|(_, n, s)| (n.as_str(), *s)).collect();
    assert_eq!(named, [("본점", 0), ("창동", 1), ("다산", 2)]);
    assert!(places
        .iter()
        .all(|(id, _, _)| (1..=2_147_483_647).contains(id)));

    let aliases: Vec<(String, String)> = ts.read(|c| {
        let mut st = c
            .prepare(
                "SELECT a.store, p.name FROM place_alias a JOIN places p ON p.place_id = a.place_id
                 WHERE a.deleted = 0 ORDER BY a.store",
            )
            .unwrap();
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)));
        rows.unwrap().collect::<Result<_, _>>().unwrap()
    });
    let aliases: Vec<(&str, &str)> = aliases
        .iter()
        .map(|(s, p)| (s.as_str(), p.as_str()))
        .collect();
    assert_eq!(
        aliases,
        [("다산", "다산"), ("사무실(왕)", "본점"), ("창동", "창동")]
    );

    let suppliers: Vec<(i64, String, Option<String>)> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT supplier_id, name, default_carrier FROM suppliers WHERE deleted = 0")
            .unwrap();
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)));
        rows.unwrap().collect::<Result<_, _>>().unwrap()
    });
    assert_eq!(suppliers.len(), 1);
    assert_eq!(suppliers[0].1, "시험거래처");
    assert_eq!(suppliers[0].2.as_deref(), Some("SKT"));
    assert!((1..=2_147_483_647).contains(&suppliers[0].0));

    let office = ts.read(|c| settings::get_json(c, "office_names").unwrap());
    assert_eq!(office, Some(json!(["박시험"])));
    assert_eq!(ts.state.settings.office_names(), ["박시험"]);
    assert!(ts.state.settings.door_url().is_some());
    // 공유 키는 실패 글에도 찍지 않아요.
    assert!(
        ts.state.settings.door_key().as_deref() == Some(DOOR_KEY),
        "공유 키가 설정 사본에 없어요"
    );
    assert!(ts.state.cfg.trust_cf_ip);

    // 가짜 입구의 사람들(설정의 입구 주소·공유 키로 진짜 `DoorClient`가 불러요).
    for (name, pin, store, test) in [
        ("김시험", "0420", "다산", false),
        ("이시험", "1357", "창동", false),
        ("박시험", "735190", "사무실(왕)", false),
        ("테스트", "2468", "다산", true),
    ] {
        let reply = ts
            .run(ts.state.door.login(name, pin))
            .unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(reply.person.name, name);
        assert_eq!(reply.person.home_store.as_deref(), Some(store), "{name}");
        assert_eq!(reply.person.test, test, "{name}");
    }
}

#[test]
fn route_list_has_hello_once() {
    let list = route_list();
    assert_eq!(
        list.iter().filter(|r| **r == ("GET", "/hello")).count(),
        1,
        "{list:?}"
    );
    let unique: HashSet<&(&str, &str)> = list.iter().collect();
    assert_eq!(unique.len(), list.len(), "{list:?}");
}

#[test]
fn exe_refuses_a_newer_db() {
    let dir = tempfile::tempdir().unwrap();
    let db_dir = dir.path().join("db");
    std::fs::create_dir_all(&db_dir).unwrap();
    let conn = rusqlite::Connection::open(db_dir.join("goodphone.sqlite")).unwrap();
    // 표 판이 9가 돼서(붙여넣기 입고) '더 새 판'은 10이에요.
    conn.pragma_update(None, "user_version", 10).unwrap();
    drop(conn);

    let mut child = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("run")
        .arg("--data-dir")
        .arg(dir.path())
        .args(["--listen", "127.0.0.1:0"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(20);
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break status;
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!("새 DB인데 서버가 끝나지 않았어요");
        }
        thread::sleep(Duration::from_millis(20));
    };
    let mut stderr = String::new();
    child
        .stderr
        .take()
        .unwrap()
        .read_to_string(&mut stderr)
        .unwrap();
    assert!(!status.success());
    assert!(stderr.contains("이 서버보다 새 DB예요"), "{stderr}");
}

/// 한 연결로 `GET`(본문 `body`가 붙은) 하나와 본문 없는 `GET hello` 하나를 차례로 보내고, 서버가 닫을 때까지
/// (길어야 5초) 받은 글을 돌려줘요.
fn two_gets_on_one_connection(ts: &TestServer, path: &str, headers: &str, body: &str) -> String {
    use std::io::Write;
    use std::net::TcpStream;
    let addr = ts.base.trim_start_matches("http://");
    let mut s = TcpStream::connect(addr).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let head = format!(
        "GET {path} HTTP/1.1\r\nHost: {addr}\r\n{headers}Content-Length: {}\r\n\r\n",
        body.len()
    );
    let second = format!("GET /api/v1/hello HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    // 머리만 먼저 보내고 본문은 조금 뒤에 보내요(본문이 늦게 닿는 손님. 서버가 본문을 기다리지 않고
    // 답한 뒤 연결을 닫으면, 남은 본문 때문에 연결이 끊겨요).
    s.write_all(head.as_bytes()).unwrap();
    thread::sleep(Duration::from_millis(300));
    let _ = s.write_all(body.as_bytes());
    let _ = s.write_all(second.as_bytes());
    let mut got = Vec::new();
    let _ = s.read_to_end(&mut got);
    String::from_utf8_lossy(&got).into_owned()
}

#[test]
fn get_with_a_body_reads_the_body_and_keeps_the_connection() {
    // 본문이 붙은 `GET`도 서버가 본문을 다 읽고 답해요. 안 읽고 닫으면 윈도우는 연결을 끊어(RST)
    // 손님이 답을 못 받아요. 그래서 같은 연결의 다음 요청에도 답이 와야 해요.
    let ts = TestServer::start();
    let version = format!("X-Gp-App-Version: {}\r\n", "0.1.0");
    for (path, headers) in [
        ("/api/v1/hello", String::new()),
        ("/api/v1/me", version.clone()),
        ("/api/v1/lists", version),
    ] {
        let got = two_gets_on_one_connection(&ts, path, &headers, "xyz");
        assert_eq!(
            got.matches("HTTP/1.1 ").count(),
            2,
            "{path}: 답이 둘 와야 해요\n{got}"
        );
    }
}
