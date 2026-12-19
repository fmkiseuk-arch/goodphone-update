//! 정해 둔 답을 차례로 주는 작은 HTTP 서버(std만 써요)와 시험 시계.
#![allow(dead_code)]

use goodphone_client::http::PhoneClock;
use serde_json::Value;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// 요청 하나에 줄 답 하나.
#[derive(Clone)]
pub struct Reply {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
    delay_ms: u64,
}

impl Reply {
    pub fn json(status: u16, v: Value) -> Reply {
        Reply {
            status,
            headers: vec![("Content-Type".into(), "application/json; charset=utf-8".into())],
            body: v.to_string().into_bytes(),
            delay_ms: 0,
        }
    }
    pub fn text(status: u16, ctype: &str, body: &str) -> Reply {
        Reply { status, headers: vec![("Content-Type".into(), ctype.into())], body: body.as_bytes().to_vec(), delay_ms: 0 }
    }
    /// 바이트 그대로의 답(그림 등).
    pub fn bytes(status: u16, ctype: &str, bytes: Vec<u8>) -> Reply {
        Reply { status, headers: vec![("Content-Type".into(), ctype.into())], body: bytes, delay_ms: 0 }
    }
    pub fn epoch(self, e: &str) -> Reply {
        self.header("X-Gp-Epoch", e)
    }
    pub fn now(self, ms: i64) -> Reply {
        self.header("X-Gp-Now", &ms.to_string())
    }
    pub fn delay_ms(mut self, ms: u64) -> Reply {
        self.delay_ms = ms;
        self
    }
    pub fn header(mut self, k: &str, v: &str) -> Reply {
        self.headers.push((k.into(), v.into()));
        self
    }
}

/// 스텁이 받은 요청 하나(머리글 이름은 소문자).
#[derive(Clone, Debug)]
pub struct Seen {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Seen {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
}

pub struct Stub {
    port: u16,
    queue: Arc<Mutex<std::collections::VecDeque<Reply>>>,
    seen: Arc<Mutex<Vec<Seen>>>,
    stop: Arc<AtomicBool>,
}

impl Stub {
    pub fn start(replies: Vec<Reply>) -> Stub {
        Stub::start_with(replies, None)
    }

    /// 차례로 준 답을 다 쓰면 `fallback`을 계속 줘요.
    pub fn with_fallback(replies: Vec<Reply>, fallback: Reply) -> Stub {
        Stub::start_with(replies, Some(fallback))
    }

    fn start_with(replies: Vec<Reply>, fallback: Option<Reply>) -> Stub {
        let listener = TcpListener::bind("127.0.0.1:0").expect("스텁 포트");
        let port = listener.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let queue = Arc::new(Mutex::new(replies.into_iter().collect::<std::collections::VecDeque<_>>()));
        let (s2, st2, q2) = (seen.clone(), stop.clone(), queue.clone());
        let fallback = Arc::new(fallback);
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                if st2.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(conn) = conn else { continue };
                let (s3, q3, f3) = (s2.clone(), q2.clone(), fallback.clone());
                std::thread::spawn(move || serve(conn, s3, q3, f3));
            }
        });
        Stub { port, queue, seen, stop }
    }

    pub fn base(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    /// 줄 답을 뒤에 더해요.
    pub fn push(&self, r: Reply) {
        self.queue.lock().unwrap().push_back(r);
    }

    pub fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }
}

impl Drop for Stub {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

fn serve(
    conn: TcpStream,
    seen: Arc<Mutex<Vec<Seen>>>,
    queue: Arc<Mutex<std::collections::VecDeque<Reply>>>,
    fallback: Arc<Option<Reply>>,
) {
    let _ = conn.set_read_timeout(Some(Duration::from_secs(10)));
    let mut r = BufReader::new(conn.try_clone().unwrap());
    let mut line = String::new();
    if r.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let mut headers = Vec::new();
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).unwrap_or(0) == 0 {
            break;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.push((k.trim().to_lowercase(), v.trim().to_string()));
        }
    }
    let len: usize = headers.iter().find(|(k, _)| k == "content-length").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
    let mut body = vec![0u8; len];
    if r.read_exact(&mut body).is_err() {
        return;
    }
    seen.lock().unwrap().push(Seen { method, path, headers, body });
    let reply = queue
        .lock()
        .unwrap()
        .pop_front()
        .or_else(|| (*fallback).clone())
        .unwrap_or_else(|| Reply::text(500, "text/plain", "스텁 답이 다 떨어졌어요"));
    if reply.delay_ms > 0 {
        std::thread::sleep(Duration::from_millis(reply.delay_ms));
    }
    let mut out = format!("HTTP/1.1 {} X\r\n", reply.status);
    for (k, v) in &reply.headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str(&format!("Content-Length: {}\r\nConnection: close\r\n\r\n", reply.body.len()));
    let mut w = conn;
    let _ = w.write_all(out.as_bytes());
    let _ = w.write_all(&reply.body);
    let _ = w.flush();
    let _ = w.shutdown(std::net::Shutdown::Both);
}

/// 듣는 곳이 없는 127.0.0.1 포트.
pub fn closed_base() -> String {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    drop(l);
    format!("http://127.0.0.1:{port}")
}

/// 시험이 정하는 폰 시계(ms).
#[derive(Clone)]
pub struct TestClock(pub Arc<AtomicI64>);

impl TestClock {
    pub fn at(ms: i64) -> TestClock {
        TestClock(Arc::new(AtomicI64::new(ms)))
    }
    pub fn set(&self, ms: i64) {
        self.0.store(ms, Ordering::SeqCst);
    }
    pub fn add(&self, ms: i64) {
        self.0.fetch_add(ms, Ordering::SeqCst);
    }
}

impl PhoneClock for TestClock {
    fn now_ms(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

/// 받은 요청을 `target`(진짜 시험 서버)으로 그대로 넘기는 중계. 처음 `drop_first`번은 서버가 답해도 손님에게 주지 않고
/// 연결을 끊어요(서버는 받아 저장했는데 답을 잃은 경우). 그다음부터는 서버의 답을 그대로 돌려줘요.
pub struct Forward {
    port: u16,
    forwarded: Arc<std::sync::atomic::AtomicUsize>,
    stop: Arc<AtomicBool>,
}

impl Forward {
    pub fn start(target: &str, drop_first: usize) -> Forward {
        let listener = TcpListener::bind("127.0.0.1:0").expect("중계 포트");
        let port = listener.local_addr().unwrap().port();
        let forwarded = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let target = target.trim_start_matches("http://").trim_end_matches('/').to_string();
        let (f2, st2) = (forwarded.clone(), stop.clone());
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                if st2.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(conn) = conn else { continue };
                let n = f2.fetch_add(1, Ordering::SeqCst);
                relay(conn, &target, n < drop_first);
            }
        });
        Forward { port, forwarded, stop }
    }

    pub fn base(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    /// 서버로 넘긴 요청 수.
    pub fn forwarded(&self) -> usize {
        self.forwarded.load(Ordering::SeqCst)
    }
}

impl Drop for Forward {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

/// 요청 하나를 서버로 넘기고 서버의 답을 끝까지 받아요. `lose`면 그 답을 버리고 연결만 끊어요.
fn relay(conn: TcpStream, target: &str, lose: bool) {
    let _ = conn.set_read_timeout(Some(Duration::from_secs(10)));
    let mut r = BufReader::new(conn.try_clone().unwrap());
    let mut line = String::new();
    if r.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let mut head = format!("{}\r\nHost: {target}\r\nConnection: close\r\n", line.trim_end());
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).unwrap_or(0) == 0 {
            break;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        let name = h.split(':').next().unwrap_or("").trim().to_lowercase();
        if name == "content-length" {
            len = h.split_once(':').and_then(|(_, v)| v.trim().parse().ok()).unwrap_or(0);
        }
        if name != "host" && name != "connection" {
            head.push_str(h);
            head.push_str("\r\n");
        }
    }
    head.push_str("\r\n");
    let mut body = vec![0u8; len];
    if r.read_exact(&mut body).is_err() {
        return;
    }
    let mut up = TcpStream::connect(target).expect("중계: 시험 서버에 닿지 않아요");
    let _ = up.set_read_timeout(Some(Duration::from_secs(60)));
    up.write_all(head.as_bytes()).and_then(|_| up.write_all(&body)).expect("중계: 서버로 보내지 못했어요");
    let mut answer = Vec::new();
    let _ = up.read_to_end(&mut answer);
    let mut w = conn;
    if !lose {
        let _ = w.write_all(&answer);
        let _ = w.flush();
    }
    let _ = w.shutdown(std::net::Shutdown::Both);
}
