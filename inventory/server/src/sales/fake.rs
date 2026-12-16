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
        self.with(|i| {
            *i.calls.entry(url.to_string()).or_insert(0) += 1;
            i.total += 1;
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
}
