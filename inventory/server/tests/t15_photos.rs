//! 사진 시험: 묶음의 사진 목록(`GET /api/v1/batches/{batch_id}/photos`), 사진 받기(`PUT /api/v1/photos/{sha256}`),
//! 켤 때 맞춰 보기(`photos::reconcile`). 시험 값과 사진 바이트는 모두 지어낸 것이에요.

use goodphone_server::door::fake::FakeMode;
use goodphone_server::events::{Actor, Role};
use goodphone_server::ids::sha256_hex;
use goodphone_server::intake::arrows::{self, Arrow};
use goodphone_server::limits::{DISK_MIN, PHOTO_MAX};
use goodphone_server::photos::path_of;
use goodphone_server::testkit::body::{batch, unit_auto};
use goodphone_server::testkit::{seed, Resp, TestServer, T0};
use rusqlite::types::FromSql;
use rusqlite::ToSql;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::thread;
use std::time::{Duration, Instant};

const INSTALL_A: &str = "00000000-0000-4000-8000-00000000000a";
/// 어느 묶음에도 없는 UUID v4.
const NO_BATCH: &str = "99999999-9999-4999-8999-999999999999";
/// 큰 엉뚱한 본문(약 4MB).
const BIG_JUNK: usize = 4_000_000;

/// `i`번째 지어낸 묶음 번호(UUID v4 꼴).
fn batch_n(i: u32) -> String {
    format!("66666666-6666-4666-8666-{i:012}")
}

/// `i`번째 지어낸 갤럭시 번호(7자리).
fn number_n(i: u32) -> String {
    format!("{i:07}")
}

/// 지어낸 사진 한 장과 그 이름(SHA-256).
struct Pic {
    bytes: Vec<u8>,
    sha: String,
}

fn pic(tag: &str, len: usize) -> Pic {
    let bytes = seed::jpeg(tag, len);
    let sha = sha256_hex(&bytes);
    Pic { bytes, sha }
}

fn one<T: FromSql>(ts: &TestServer, sql: &str, p: &[&dyn ToSql]) -> T {
    ts.read(|c| c.query_row(sql, p, |r| r.get(0)))
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

/// 기본 세상 + `김시험`이 오늘 `창동`에 출근하고 로그인.
fn start() -> (TestServer, String) {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let t = ts.login("김시험", "0420");
    (ts, t)
}

/// `i`번째 번호의 갤럭시 한 대. 사진은 모두 `label`이에요.
fn unit_with(i: u32, shas: &[&str]) -> Value {
    let mut u = unit_auto(&number_n(i));
    u["photos"] = Value::Array(
        shas.iter()
            .map(|sha| json!({"sha256": sha, "kind": "label"}))
            .collect(),
    );
    u
}

fn body_of(ts: &TestServer, batch_id: &str, units: Vec<Value>) -> Value {
    batch(batch_id, seed::supplier_id(ts, "시험거래처"), units)
}

/// 등록하고 200의 본문을 돌려줘요.
fn register(ts: &TestServer, token: &str, body: &Value) -> Value {
    let r = ts.http().with_token(token).post("/api/v1/batches", body);
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

fn photos_path(batch_id: &str) -> String {
    format!("/api/v1/batches/{batch_id}/photos")
}

/// 사진 목록(200이어야 해요).
fn list(ts: &TestServer, token: &str, batch_id: &str) -> Value {
    let r = ts.http().with_token(token).get(&photos_path(batch_id));
    assert_eq!(r.status, 200, "{}", r.code());
    r.json()
}

/// 목록의 (사진 이름, `action`).
fn actions(v: &Value) -> Vec<(String, String)> {
    v["photos"]
        .as_array()
        .unwrap_or_else(|| panic!("photos가 목록이 아니에요"))
        .iter()
        .map(|p| {
            (
                p["sha256"].as_str().unwrap_or_default().to_string(),
                p["action"].as_str().unwrap_or_default().to_string(),
            )
        })
        .collect()
}

fn put(ts: &TestServer, token: &str, sha: &str, bytes: &[u8]) -> Resp {
    ts.http()
        .with_token(token)
        .put_bytes(&format!("/api/v1/photos/{sha}"), bytes)
}

fn assert_stored(r: &Resp) {
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json(), json!({"stored": true}));
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

/// 사진 줄의 (`size`, `received_at`, `wanted_since`).
fn photo_row(ts: &TestServer, sha: &str) -> (Option<i64>, Option<i64>, i64) {
    ts.read(|c| {
        c.query_row(
            "SELECT size, received_at, wanted_since FROM photos WHERE sha256 = ?1",
            [sha],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    })
    .unwrap_or_else(|e| panic!("사진 줄이 없어요: {e}"))
}

fn received_at(ts: &TestServer, sha: &str) -> Option<i64> {
    photo_row(ts, sha).1
}

fn photo_file(ts: &TestServer, sha: &str) -> PathBuf {
    path_of(&ts.state.cfg, sha)
}

/// 임시 폴더(`photos_tmp_dir`) 안의 것들. 폴더는 켤 때 만들어져 있어야 해요.
fn tmp_files(ts: &TestServer) -> Vec<PathBuf> {
    std::fs::read_dir(ts.state.cfg.photos_tmp_dir())
        .unwrap_or_else(|e| panic!("임시 폴더를 읽지 못했어요: {e}"))
        .map(|e| e.unwrap_or_else(|e| panic!("{e}")).path())
        .collect()
}

/// `f`가 참이 될 때까지 길어야 `limit` 기다려요. 참이 됐는지 돌려줘요.
fn wait_until(limit: Duration, mut f: impl FnMut() -> bool) -> bool {
    let until = Instant::now() + limit;
    loop {
        if f() {
            return true;
        }
        if Instant::now() >= until {
            return false;
        }
        thread::sleep(Duration::from_millis(10));
    }
}

/// 서버에 바로 붙어 `PUT /api/v1/photos/<sha>`의 머리글(`framing`은 본문 길이를 알리는 머리글 한 줄)을 보낸 연결.
fn raw_put(ts: &TestServer, token: &str, sha: &str, framing: &str) -> TcpStream {
    let addr = ts.base.trim_start_matches("http://");
    let mut s = TcpStream::connect(addr).unwrap_or_else(|e| panic!("연결하지 못했어요: {e}"));
    s.set_read_timeout(Some(Duration::from_secs(30)))
        .unwrap_or_else(|e| panic!("{e}"));
    let head = format!(
        "PUT /api/v1/photos/{sha} HTTP/1.1\r\nHost: {addr}\r\nX-Gp-App-Version: 0.1.0\r\n\
         Authorization: Bearer {token}\r\n{framing}\r\n\r\n"
    );
    s.write_all(head.as_bytes())
        .unwrap_or_else(|e| panic!("머리글을 보내지 못했어요: {e}"));
    s
}

/// 연결에서 답 하나를 읽어요: (상태, JSON 본문). 본문 길이는 `Content-Length`로 알아요.
fn read_reply(s: &mut TcpStream) -> (u16, Value) {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        s.read_exact(&mut byte)
            .unwrap_or_else(|e| panic!("답 머리를 읽지 못했어요: {e}"));
        head.push(byte[0]);
    }
    let head = String::from_utf8_lossy(&head).into_owned();
    let status: u16 = head
        .split(' ')
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| panic!("상태 줄이 이상해요"));
    let len: usize = head
        .lines()
        .find_map(|line| {
            let (k, v) = line.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case("content-length")
                .then(|| v.trim().parse().ok())?
        })
        .unwrap_or_else(|| panic!("Content-Length가 없어요"));
    let mut body = vec![0u8; len];
    s.read_exact(&mut body)
        .unwrap_or_else(|e| panic!("답 본문을 읽지 못했어요: {e}"));
    let v = serde_json::from_slice(&body).unwrap_or_else(|e| panic!("JSON이 아니에요: {e}"));
    (status, v)
}

fn office() -> Actor {
    Actor {
        name: Some("박시험".to_string()),
        gen: None,
        role: Role::Office,
        display: Some("사무실(왕) 박시험".to_string()),
        device_id: None,
    }
}

/// `INSTALL_A`에서 그 사람으로 로그인한 뒤 공용 폰으로 바꿔요 → 사람 없는 열쇠.
fn nobody_key(ts: &TestServer, name: &str, pin: &str) -> String {
    let r = ts.login_on(INSTALL_A, name, pin, None);
    assert_eq!(r.status, 200, "{}", r.code());
    let token = r.json()["token"].as_str().unwrap_or_default().to_string();
    let device_id: i64 = one(
        ts,
        "SELECT device_id FROM devices WHERE install_id = ?1",
        &[&INSTALL_A],
    );
    let at = ts.state.clock.now_ms();
    let admin = Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap_or_else(|e| panic!("공용 폰으로 바꾸지 못했어요: {e:?}"));
    token
}

#[test]
fn jpeg_seed_shape() {
    let a = seed::jpeg("A", 10);
    assert_eq!(
        a,
        [0xFF, 0xD8, 0xFF, 0xE0, b'A', b'A', b'A', b'A', b'A', b'A']
    );
    let ab = seed::jpeg("AB", 7);
    assert_eq!(ab, [0xFF, 0xD8, 0xFF, 0xE0, b'A', b'B', b'A']);
    assert_ne!(
        sha256_hex(&seed::jpeg("A", 3000)),
        sha256_hex(&seed::jpeg("B", 3000))
    );
}

#[test]
fn register_then_list_then_put() {
    let (ts, kim) = start();
    let (a, b) = (pic("A", 3000), pic("B", 3000));
    let body = body_of(
        &ts,
        &batch_n(1),
        vec![unit_with(1, &[&a.sha]), unit_with(2, &[&b.sha])],
    );
    let v = register(&ts, &kim, &body);
    assert_eq!(v["missing_photos"], json!([a.sha, b.sha]));

    let l = list(&ts, &kim, &batch_n(1));
    let mut keys: Vec<&String> = l
        .as_object()
        .map(|o| o.keys().collect())
        .unwrap_or_default();
    keys.sort();
    assert_eq!(keys, ["photos", "state"]);
    assert_eq!(l["state"], "pending");
    assert_eq!(
        l["photos"],
        json!([
            {"sha256": a.sha, "action": "send"},
            {"sha256": b.sha, "action": "send"},
        ])
    );

    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));
    let on_disk = std::fs::read(photo_file(&ts, &a.sha))
        .unwrap_or_else(|e| panic!("받은 사진 파일이 없어요: {e}"));
    assert!(on_disk == a.bytes, "파일 바이트가 보낸 것과 달라요");
    let (size, received, _) = photo_row(&ts, &a.sha);
    assert_eq!((size, received), (Some(3000), Some(T0)));

    assert_eq!(
        actions(&list(&ts, &kim, &batch_n(1))),
        [
            (a.sha.clone(), "skip".to_string()),
            (b.sha.clone(), "send".to_string())
        ]
    );
    let again = register(&ts, &kim, &body);
    assert_eq!(again["missing_photos"], json!([b.sha]));
}

#[test]
fn stored_photo_again_is_200_without_reading_body() {
    let (ts, kim) = start();
    let a = pic("A", 3000);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(1), vec![unit_with(1, &[&a.sha])]),
    );
    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));

    assert_stored(&put(&ts, &kim, &a.sha, b""));
    assert_stored(&put(&ts, &kim, &a.sha, b"not a jpeg at all"));
    let junk = vec![0x5Au8; BIG_JUNK];
    for _ in 0..10 {
        assert_stored(&put(&ts, &kim, &a.sha, &junk));
    }
    let on_disk = std::fs::read(photo_file(&ts, &a.sha)).unwrap_or_default();
    assert!(on_disk == a.bytes, "받아 둔 사진 파일이 바뀌었어요");
    assert_eq!(photo_row(&ts, &a.sha).0, Some(3000));
}

#[test]
fn unwanted_is_409_before_body_checks() {
    let (ts, kim) = start();
    let nobody_wants = sha256_hex(b"no batch has this photo");
    let r = put(&ts, &kim, &nobody_wants, b"not a jpeg at all");
    assert_err(&r, 409, "photo_not_wanted");
    let rows: i64 = one(
        &ts,
        "SELECT COUNT(*) FROM photos WHERE sha256 = ?1",
        &[&nobody_wants],
    );
    assert_eq!(rows, 0);
    let junk = vec![0x5Au8; BIG_JUNK];
    for _ in 0..10 {
        assert_err(
            &put(&ts, &kim, &nobody_wants, &junk),
            409,
            "photo_not_wanted",
        );
    }
    assert!(!photo_file(&ts, &nobody_wants).exists());
}

#[test]
fn photo_bad_cases() {
    let (ts, kim) = start();
    let (a, b) = (pic("A", 3000), pic("B", 3000));
    let not_jpeg = vec![0x42u8; 3000];
    let x = sha256_hex(&not_jpeg);
    register(
        &ts,
        &kim,
        &body_of(
            &ts,
            &batch_n(1),
            vec![unit_with(1, &[&a.sha]), unit_with(2, &[&x])],
        ),
    );
    for (name, sent) in [(&a.sha, &b.bytes), (&x, &not_jpeg)] {
        let r = put(&ts, &kim, name, sent);
        assert_err(&r, 400, "photo_bad");
        assert!(
            !photo_file(&ts, name).exists(),
            "사진 폴더에 파일이 생겼어요"
        );
        assert_eq!(received_at(&ts, name), None);
        assert!(tmp_files(&ts).is_empty(), "임시 파일이 남았어요");
    }
    assert_eq!(
        actions(&list(&ts, &kim, &batch_n(1))),
        [
            (a.sha.clone(), "send".to_string()),
            (x.clone(), "send".to_string())
        ]
    );
}

#[test]
fn size_limit_counts_bytes() {
    let (ts, kim) = start();
    let (full, over) = (pic("FULL", PHOTO_MAX), pic("OVER", PHOTO_MAX + 1));
    assert_eq!(full.bytes.len(), 8_388_608);
    register(
        &ts,
        &kim,
        &body_of(
            &ts,
            &batch_n(1),
            vec![unit_with(1, &[&full.sha]), unit_with(2, &[&over.sha])],
        ),
    );
    assert_stored(&put(&ts, &kim, &full.sha, &full.bytes));
    assert_eq!(photo_row(&ts, &full.sha).0, Some(8_388_608));
    for _ in 0..10 {
        assert_err(&put(&ts, &kim, &over.sha, &over.bytes), 413, "too_large");
    }
    assert!(!photo_file(&ts, &over.sha).exists());
    assert_eq!(received_at(&ts, &over.sha), None);
    assert!(tmp_files(&ts).is_empty(), "임시 파일이 남았어요");
}

#[test]
fn chunked_body_is_counted_too() {
    let (ts, kim) = start();
    let over = pic("OVER", PHOTO_MAX + 1);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(1), vec![unit_with(1, &[&over.sha])]),
    );
    let mut s = raw_put(&ts, &kim, &over.sha, "Transfer-Encoding: chunked");
    for chunk in over.bytes.chunks(64 * 1024) {
        s.write_all(format!("{:x}\r\n", chunk.len()).as_bytes())
            .and_then(|()| s.write_all(chunk))
            .and_then(|()| s.write_all(b"\r\n"))
            .unwrap_or_else(|e| panic!("조각을 보내지 못했어요: {e}"));
    }
    s.write_all(b"0\r\n\r\n")
        .unwrap_or_else(|e| panic!("끝 조각을 보내지 못했어요: {e}"));
    let (status, v) = read_reply(&mut s);
    assert_eq!(
        (status, v["error"]["code"].as_str()),
        (413, Some("too_large"))
    );
    assert!(tmp_files(&ts).is_empty(), "임시 파일이 남았어요");
    assert_eq!(received_at(&ts, &over.sha), None);
}

#[test]
fn half_upload_leaves_nothing_and_retry_is_stored() {
    let (ts, kim) = start();
    let c = pic("C", 100_000);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(1), vec![unit_with(1, &[&c.sha])]),
    );
    let mut s = raw_put(&ts, &kim, &c.sha, "Content-Length: 100000");
    s.write_all(&c.bytes[..50_000])
        .unwrap_or_else(|e| panic!("본문 앞을 보내지 못했어요: {e}"));
    // 받으면서 임시 파일에 써요: 보낸 앞 50,000바이트가 임시 파일에 있어요.
    let writing = wait_until(Duration::from_secs(30), || {
        let files = tmp_files(&ts);
        files.len() == 1 && std::fs::metadata(&files[0]).is_ok_and(|m| m.len() == 50_000)
    });
    assert!(writing, "받는 중인 임시 파일이 보이지 않아요");
    drop(s);
    let cleaned = wait_until(Duration::from_secs(30), || tmp_files(&ts).is_empty());
    assert!(cleaned, "끊긴 뒤에 임시 파일이 남았어요");
    assert!(!photo_file(&ts, &c.sha).exists());
    assert_eq!(received_at(&ts, &c.sha), None);
    assert_eq!(
        actions(&list(&ts, &kim, &batch_n(1))),
        [(c.sha.clone(), "send".to_string())]
    );

    assert_stored(&put(&ts, &kim, &c.sha, &c.bytes));
    let on_disk = std::fs::read(photo_file(&ts, &c.sha)).unwrap_or_default();
    assert!(on_disk == c.bytes, "파일 바이트가 보낸 것과 달라요");
}

#[test]
fn disk_low_says_later_and_503() {
    let (ts, kim) = start();
    let (a, b) = (pic("A", 3000), pic("B", 3000));
    register(
        &ts,
        &kim,
        &body_of(
            &ts,
            &batch_n(1),
            vec![unit_with(1, &[&a.sha]), unit_with(2, &[&b.sha])],
        ),
    );
    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));
    ts.disk.set(DISK_MIN - 1);

    let l = list(&ts, &kim, &batch_n(1));
    assert_eq!(
        l["photos"],
        json!([
            {"sha256": a.sha, "action": "skip"},
            {"sha256": b.sha, "action": "later", "retry_after_s": 600},
        ])
    );

    let r = put(&ts, &kim, &b.sha, &b.bytes);
    assert_err(&r, 503, "disk_low");
    assert_eq!(r.json()["error"]["retry_after_s"], 600);
    ts.settle_alerts();
    let one_alert = vec![("disk_low".to_string(), None, Some(2047))];
    assert_eq!(ts.door.alerts(), one_alert);

    assert_err(&put(&ts, &kim, &b.sha, &b.bytes), 503, "disk_low");
    ts.settle_alerts();
    assert_eq!(ts.door.alerts(), one_alert, "하루 한 번이에요");
    assert_eq!(received_at(&ts, &b.sha), None);

    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));
    ts.disk.set(DISK_MIN);
    assert_stored(&put(&ts, &kim, &b.sha, &b.bytes));
}

/// 2차 점검 FLOWS-7: 디스크 알림은 보내기 전에 '오늘 보냄'을 적어서, 그때 입구가 안 되면 그날은 사장님이 아무것도
/// 못 들었어요. 이제 입구가 보냈다고 할 때만 적고, 못 보냈으면(닿지 않음 · `sent: false`) 10분 뒤의 거절 때 다시
/// 보내요. 거절 답은 알림을 기다리지 않아요.
#[test]
fn disk_low_alert_retried_until_sent() {
    let (ts, kim) = start();
    let b = pic("B", 3000);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(1), vec![unit_with(1, &[&b.sha])]),
    );
    let sent_date = |ts: &TestServer| -> Option<String> {
        ts.read(|c| {
            c.query_row(
                "SELECT value FROM local_kv WHERE key = 'alert_disk_low_date'",
                [],
                |r| r.get(0),
            )
            .ok()
        })
    };
    let refuse = |ts: &TestServer| {
        assert_err(&put(ts, &kim, &b.sha, &b.bytes), 503, "disk_low");
        ts.settle_alerts();
    };
    ts.disk.set(DISK_MIN - 1);
    ts.door.set_op_mode("alert", FakeMode::NoAnswer);
    refuse(&ts);
    assert!(ts.door.alerts().is_empty());
    assert_eq!(sent_date(&ts), None, "못 보냈으면 오늘 보냄을 적지 않아요");
    ts.door.set_op_mode("alert", FakeMode::Normal);
    ts.door.set_alert_sent(false);
    ts.advance(Duration::from_secs(600));
    refuse(&ts);
    let one = ("disk_low".to_string(), None, Some(2047));
    assert_eq!(ts.door.alerts(), vec![one.clone()]);
    assert_eq!(sent_date(&ts), None, "입구가 보내지 못했다고 했어요");
    refuse(&ts);
    assert_eq!(ts.door.alerts().len(), 1, "10분 안에는 다시 묻지 않아요");
    ts.door.set_alert_sent(true);
    ts.advance(Duration::from_secs(600));
    refuse(&ts);
    assert_eq!(ts.door.alerts(), vec![one.clone(), one.clone()]);
    assert!(sent_date(&ts).is_some());
    ts.advance(Duration::from_secs(600));
    refuse(&ts);
    assert_eq!(ts.door.alerts().len(), 2, "보낸 날은 더 보내지 않아요");
}

#[test]
fn rejected_batch_photos_are_skipped() {
    let (ts, kim) = start();
    let (a, b) = (pic("A", 3000), pic("B", 3000));
    register(
        &ts,
        &kim,
        &body_of(
            &ts,
            &batch_n(1),
            vec![unit_with(1, &[&a.sha]), unit_with(2, &[&b.sha])],
        ),
    );
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        arrows::apply(
            tx,
            &batch_n(1),
            None,
            Arrow::RejectBatch,
            &office(),
            Some("다른 매장 박스"),
            now,
        )
    })
    .unwrap_or_else(|e| panic!("반려하지 못했어요: {e:?}"));
    let l = list(&ts, &kim, &batch_n(1));
    assert_eq!(l["state"], "rejected");
    assert_eq!(
        actions(&l),
        [
            (a.sha.clone(), "skip".to_string()),
            (b.sha.clone(), "skip".to_string())
        ]
    );
    assert_err(&put(&ts, &kim, &b.sha, &b.bytes), 409, "photo_not_wanted");

    ts.clock.add(60_000);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(2), vec![unit_with(3, &[&b.sha])]),
    );
    assert_eq!(photo_row(&ts, &b.sha).2, T0 + 60_000);
    assert_eq!(
        actions(&list(&ts, &kim, &batch_n(2))),
        [(b.sha.clone(), "send".to_string())]
    );
    assert_stored(&put(&ts, &kim, &b.sha, &b.bytes));
}

#[test]
fn one_photo_for_many_units() {
    let (ts, kim) = start();
    let a = pic("A", 3000);
    register(
        &ts,
        &kim,
        &body_of(
            &ts,
            &batch_n(1),
            vec![unit_with(1, &[&a.sha]), unit_with(2, &[&a.sha])],
        ),
    );
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(2), vec![unit_with(3, &[&a.sha])]),
    );
    let photos: i64 = one(
        &ts,
        "SELECT COUNT(*) FROM photos WHERE sha256 = ?1",
        &[&a.sha],
    );
    let links: i64 = one(
        &ts,
        "SELECT COUNT(*) FROM unit_photos WHERE sha256 = ?1",
        &[&a.sha],
    );
    assert_eq!((photos, links), (1, 3));
    assert_eq!(
        actions(&list(&ts, &kim, &batch_n(1))),
        [(a.sha.clone(), "send".to_string())]
    );

    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));
    for id in [batch_n(1), batch_n(2)] {
        assert_eq!(
            actions(&list(&ts, &kim, &id)),
            [(a.sha.clone(), "skip".to_string())],
            "{id}"
        );
    }
}

#[test]
fn startup_reconcile() {
    let (ts, kim) = start();
    let (a, b) = (pic("A", 3000), pic("B", 3000));
    let body = body_of(
        &ts,
        &batch_n(1),
        vec![unit_with(1, &[&a.sha]), unit_with(2, &[&b.sha])],
    );
    register(&ts, &kim, &body);
    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));
    assert_stored(&put(&ts, &kim, &b.sha, &b.bytes));
    std::fs::remove_file(photo_file(&ts, &a.sha))
        .unwrap_or_else(|e| panic!("사진 파일을 지우지 못했어요: {e}"));
    std::fs::write(ts.state.cfg.photos_tmp_dir().join("junk.part"), b"junk")
        .unwrap_or_else(|e| panic!("임시 파일을 만들지 못했어요: {e}"));
    ts.clock.add(60_000);

    let ts = ts.restart();
    assert_eq!(photo_row(&ts, &a.sha), (None, None, T0 + 60_000));
    assert!(tmp_files(&ts).is_empty(), "켤 때 임시 폴더를 비워야 해요");
    assert_eq!(photo_row(&ts, &b.sha), (Some(3000), Some(T0), T0));
    assert_eq!(
        actions(&list(&ts, &kim, &batch_n(1))),
        [
            (a.sha.clone(), "send".to_string()),
            (b.sha.clone(), "skip".to_string())
        ]
    );
    let again = register(&ts, &kim, &body);
    assert_eq!(again["missing_photos"], json!([a.sha]));

    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));
    let on_disk = std::fs::read(photo_file(&ts, &a.sha)).unwrap_or_default();
    assert!(on_disk == a.bytes, "다시 받은 파일이 보낸 것과 달라요");
    assert_eq!(received_at(&ts, &b.sha), Some(T0));
}

/// 로그 줄의 `kind=` 값(빈칸 앞까지).
fn kind_in(line: &str) -> Option<&str> {
    line.split(' ')
        .find_map(|field| field.strip_prefix("kind="))
}

/// `needle`이 든 로그 줄들.
fn log_lines_with(ts: &TestServer, needle: &str) -> Vec<String> {
    ts.log
        .lines()
        .into_iter()
        .filter(|line| line.contains(needle))
        .collect()
}

#[test]
fn start_survives_a_locked_temp_file() {
    // 임시 폴더에 지우지 못하는 것(`x.part`라는 비어 있지 않은 폴더. 리눅스·윈도우 모두 `remove_file`이
    // 실패해요)이 있어도 켜지고, 그것은 로그 한 줄만 남기고 건너뛰고, 사진 맞춰 보기의 DB 쪽도 그대로 해요.
    let (ts, kim) = start();
    let a = pic("A", 3000);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(1), vec![unit_with(1, &[&a.sha])]),
    );
    assert_stored(&put(&ts, &kim, &a.sha, &a.bytes));
    std::fs::remove_file(photo_file(&ts, &a.sha))
        .unwrap_or_else(|e| panic!("사진 파일을 지우지 못했어요: {e}"));
    let stuck = ts.state.cfg.photos_tmp_dir().join("x.part");
    std::fs::create_dir_all(&stuck).unwrap_or_else(|e| panic!("폴더를 만들지 못했어요: {e}"));
    std::fs::write(stuck.join("inner"), b"junk")
        .unwrap_or_else(|e| panic!("폴더 안 파일을 만들지 못했어요: {e}"));
    ts.clock.add(60_000);

    let ts = ts.restart();
    assert_eq!(ts.http().get("/api/v1/hello").status, 200);
    assert_eq!(photo_row(&ts, &a.sha), (None, None, T0 + 60_000));
    let named = log_lines_with(&ts, "x.part");
    assert_eq!(
        named.len(),
        1,
        "x.part를 적은 로그 줄은 하나여야 해요: {named:?}"
    );
    assert!(
        kind_in(&named[0]).is_some_and(|kind| !kind.is_empty()),
        "오류 종류(kind)가 없어요: {}",
        named[0]
    );
}

#[test]
fn photo_rename_failure_is_logged() {
    // 사진의 앞 2자 폴더 자리가 파일이라 받은 사진을 제자리로 옮기지 못해요. 500 `internal`이고, 오류 종류를
    // 적은 로그 한 줄이 남아요(사진 이름·열쇠는 그 줄에 없어요). 임시 파일은 남지 않고 DB는 '기다리는 중'이에요.
    let (ts, kim) = start();
    let a = pic("A", 3000);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(1), vec![unit_with(1, &[&a.sha])]),
    );
    std::fs::write(ts.state.cfg.photos_dir().join(&a.sha[..2]), b"not a folder")
        .unwrap_or_else(|e| panic!("파일을 만들지 못했어요: {e}"));

    assert_err(&put(&ts, &kim, &a.sha, &a.bytes), 500, "internal");
    assert_eq!(received_at(&ts, &a.sha), None);
    assert!(tmp_files(&ts).is_empty(), "임시 파일이 남으면 안 돼요");
    let failed = log_lines_with(&ts, "kind=");
    assert_eq!(
        failed.len(),
        1,
        "오류 종류를 적은 로그 줄은 하나여야 해요: {failed:?}"
    );
    assert!(
        kind_in(&failed[0]).is_some_and(|kind| !kind.is_empty()),
        "{}",
        failed[0]
    );
    assert!(!failed[0].contains(&a.sha), "로그에 사진 이름이 있어요");
    assert!(!failed[0].contains(&kim), "로그에 열쇠가 있어요");
}

/// 윈도우에서 진짜 `.part` 파일을 남이 지우지 못하게(`share_mode(0)`) 연 채로 다시 켜요.
#[cfg(windows)]
#[test]
fn start_survives_an_open_temp_file() {
    use std::os::windows::fs::OpenOptionsExt;
    let ts = TestServer::start();
    let held = ts.state.cfg.photos_tmp_dir().join("x.part");
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .share_mode(0)
        .open(&held)
        .unwrap_or_else(|e| panic!("임시 파일을 열지 못했어요: {e}"));
    let ts = ts.restart();
    assert_eq!(ts.http().get("/api/v1/hello").status, 200);
    let named = log_lines_with(&ts, "x.part");
    assert_eq!(
        named.len(),
        1,
        "x.part를 적은 로그 줄은 하나여야 해요: {named:?}"
    );
    assert!(
        kind_in(&named[0]).is_some_and(|kind| !kind.is_empty()),
        "오류 종류(kind)가 없어요: {}",
        named[0]
    );
    // 임시 폴더를 지울 수 있게 서버보다 먼저 닫아요.
    drop(file);
}

#[test]
fn photo_routes_keys_and_ids() {
    let (ts, kim) = start();
    let (a, b) = (pic("A", 3000), pic("B", 3000));
    register(
        &ts,
        &kim,
        &body_of(
            &ts,
            &batch_n(1),
            vec![unit_with(1, &[&a.sha]), unit_with(2, &[&b.sha])],
        ),
    );

    // 열쇠 없음.
    assert_err(
        &ts.http().get(&photos_path(&batch_n(1))),
        401,
        "unauthorized",
    );
    let r = ts
        .http()
        .put_bytes(&format!("/api/v1/photos/{}", a.sha), &a.bytes);
    assert_err(&r, 401, "unauthorized");

    // 공용 폰의 사람 없는 열쇠와 다른 묶음의 묶음 열쇠도 돼요.
    let nobody = nobody_key(&ts, "박시험", "735190");
    let r = ts.login_on(INSTALL_A, "이시험", "1357", Some(&batch_n(99)));
    assert_eq!(r.status, 200, "{}", r.code());
    let other_batch_key = r.json()["token"].as_str().unwrap_or_default().to_string();
    for (who, token, p) in [
        ("사람 없는 열쇠", &nobody, &a),
        ("다른 묶음의 묶음 열쇠", &other_batch_key, &b),
    ] {
        let r = ts.http().with_token(token).get(&photos_path(&batch_n(1)));
        assert_eq!(r.status, 200, "{who} {}", r.code());
        assert_stored(&put(&ts, token, &p.sha, &p.bytes));
    }

    let http = ts.http().with_token(&kim);
    assert_err(&http.get(&photos_path(NO_BATCH)), 404, "not_found");
    let r = http.get(&photos_path("abc"));
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "batch_id");
    let r = http.put_bytes("/api/v1/photos/XYZ", &a.bytes);
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "sha256");

    // 깨진 퍼센트 글자도 처리기의 JSON 400이에요(axum 추출기의 글자 답이 아니에요).
    let junk = vec![0x5Au8; BIG_JUNK];
    for (r, field) in [
        (http.get(&photos_path("%FF")), "batch_id"),
        (http.put_bytes("/api/v1/photos/%FF", &junk), "sha256"),
    ] {
        assert_err(&r, 400, "bad_request");
        assert_eq!(r.json()["error"]["field"], field);
        let content_type = r.header("content-type").unwrap_or_default();
        assert!(content_type.starts_with("application/json"), "{field}");
        assert!(r.header("x-gp-epoch").is_some(), "{field}");
        assert!(r.header("x-gp-now").is_some(), "{field}");
    }
}

#[test]
fn photos_in_write_stop() {
    let (ts, kim) = start();
    let a = pic("A", 3000);
    register(
        &ts,
        &kim,
        &body_of(&ts, &batch_n(1), vec![unit_with(1, &[&a.sha])]),
    );
    ts.state.mode.set_moving(true);
    assert_err(&put(&ts, &kim, &a.sha, &a.bytes), 503, "moving");
    assert_eq!(
        actions(&list(&ts, &kim, &batch_n(1))),
        [(a.sha.clone(), "send".to_string())]
    );
    assert_eq!(received_at(&ts, &a.sha), None);
}
