//! 시험용 바깥 HTTP: 주소마다 답·실패를 정해 두고 부른 수를 세요. 등록 안 된 주소는 `Status(404)`.

use super::web::{SalesWeb, WebErr};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Inner {
    answers: HashMap<String, Vec<u8>>,
    /// 늘 실패하는 주소.
    fails: HashMap<String, WebErr>,
    /// 앞으로 실패할 남은 수(`fail_times`, 실패는 `Net`).
    fail_left: HashMap<String, usize>,
    calls: HashMap<String, usize>,
    /// 답을 늦게 주는 주소(밀리초).
    delays: HashMap<String, u64>,
    total: usize,
}

/// 시험용 가짜 바깥 HTTP.
#[derive(Default)]
pub struct FakeWeb {
    inner: Mutex<Inner>,
}

impl FakeWeb {
    pub fn new() -> Arc<FakeWeb> {
        Arc::new(FakeWeb::default())
    }

    fn with<R>(&self, f: impl FnOnce(&mut Inner) -> R) -> R {
        f(&mut self.inner.lock().unwrap_or_else(|p| p.into_inner()))
    }

    /// 그 주소의 답(글).
    pub fn answer(&self, url: &str, body: &str) {
        self.answer_bytes(url, body.as_bytes().to_vec());
    }

    /// 그 주소의 답(바이트).
    pub fn answer_bytes(&self, url: &str, body: Vec<u8>) {
        self.with(|i| {
            i.answers.insert(url.to_string(), body);
        });
    }

    /// 그 주소는 늘 `err`로 실패해요.
    pub fn fail(&self, url: &str, err: WebErr) {
        self.with(|i| {
            i.fails.insert(url.to_string(), err);
        });
    }

    /// 그 주소는 앞으로 `n`번 `Net`으로 실패한 뒤 정한 답을 줘요.
    pub fn fail_times(&self, url: &str, n: usize) {
        self.with(|i| {
            i.fail_left.insert(url.to_string(), n);
        });
    }

    /// 그 주소의 답을 `ms`만큼 늦게 줘요(잠금 밖에서 기다려요).
    pub fn delay(&self, url: &str, ms: u64) {
        self.with(|i| {
            i.delays.insert(url.to_string(), ms);
        });
    }

    /// `fail`·`fail_times`·`delay`를 거둬요(그 주소는 다시 정한 답을 줘요).
    pub fn pass(&self, url: &str) {
        self.with(|i| {
            i.fails.remove(url);
            i.fail_left.remove(url);
            i.delays.remove(url);
        });
    }

    /// 그 주소에 정해 둔 답(없으면 `None`).
    pub fn answer_of(&self, url: &str) -> Option<Vec<u8>> {
        self.with(|i| i.answers.get(url).cloned())
    }

    /// 그 주소를 부른 수(실패 포함).
    pub fn calls(&self, url: &str) -> usize {
        self.with(|i| i.calls.get(url).copied().unwrap_or(0))
    }

    /// 모든 주소를 부른 수.
    pub fn total(&self) -> usize {
        self.with(|i| i.total)
    }

    /// 답·실패·부른 수를 모두 지워요.
    pub fn clear(&self) {
        self.with(|i| *i = Inner::default());
    }
}

impl SalesWeb for FakeWeb {
    fn get(&self, url: &str, limit: u64) -> Result<Vec<u8>, WebErr> {
        let wait = self.with(|i| {
            *i.calls.entry(url.to_string()).or_insert(0) += 1;
            i.total += 1;
            i.delays.get(url).copied()
        });
        if let Some(ms) = wait {
            std::thread::sleep(std::time::Duration::from_millis(ms));
        }
        self.with(|i| {
            if let Some(err) = i.fails.get(url) {
                return Err(err.clone());
            }
            if let Some(left) = i.fail_left.get_mut(url) {
                if *left > 0 {
                    *left -= 1;
                    return Err(WebErr::Net);
                }
            }
            let body = i.answers.get(url).ok_or(WebErr::Status(404))?;
            if body.len() as u64 > limit {
                return Err(WebErr::TooBig);
            }
            Ok(body.clone())
        })
    }

    /// 시험은 다시 하기 전에 쉬지 않아요.
    fn pause(&self, _n: u32) {}
}
