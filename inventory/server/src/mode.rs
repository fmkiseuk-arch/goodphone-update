//! 서버 상태 깃발: 재고 서버 아님·옮기는 중·서버 시계 틀림·켠 뒤 문 열림.
//! 다시 켜도 남아야 하는 '재고 서버 아님'과 '옮기는 중'(계획 3a Task 14)만 상태 파일(`<data>/mode.json`)에
//! 적어요. 파일에는 하나만 있어요: '재고 서버 아님'이 '옮기는 중'을 덮어서 이겨요.

use crate::config::write_whole_file;
use crate::error::Code;
use crate::log::{io_kind, Log};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// `moving_since`의 '없음'.
const NO_SINCE: i64 = i64::MIN;

/// 서버 상태 깃발들. 읽기는 잠금 없이 하고, 파일을 쓰는 바꾸기는 한 번에 하나씩 해요.
pub struct ModeCtl {
    file: PathBuf,
    /// 상태 파일을 못 쓰면 여기에 남겨요.
    log: Arc<Log>,
    not_active: AtomicBool,
    moving: AtomicBool,
    clock_wrong: AtomicBool,
    gate_open: AtomicBool,
    /// 옮기는 중에 들어간 때(`since_at`). 옮기는 중이 아니면 `NO_SINCE`.
    moving_since: AtomicI64,
    /// 파일 쓰기와 '재고 서버 아님' 깃발 바꾸기를 묶어서 한 번에 하나씩 해요.
    writing: Mutex<()>,
}

impl ModeCtl {
    /// 상태 파일을 읽어요. `{"mode":"not_active",…}`면 처음부터 '재고 서버 아님'이고 문도 열려 있어요
    /// (켠 뒤 첫 `hello`를 기다리지 않아요). `{"mode":"moving","since_at":<ms>}`면 옮기는 중으로 시작해요(문은
    /// 보통처럼 첫 `hello`를 기다려요). 파일이 없거나 못 읽으면 보통 상태이고 문은 닫혀 있어요.
    pub fn load(mode_file: PathBuf, log: Arc<Log>) -> Arc<ModeCtl> {
        let stored = fs::read_to_string(&mode_file)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .unwrap_or(Value::Null);
        let mode = stored.get("mode").and_then(Value::as_str);
        let not_active = mode == Some("not_active");
        let moving = mode == Some("moving");
        let since = stored
            .get("since_at")
            .and_then(Value::as_i64)
            .filter(|_| moving)
            .unwrap_or(NO_SINCE);
        Arc::new(ModeCtl {
            file: mode_file,
            log,
            not_active: AtomicBool::new(not_active),
            moving: AtomicBool::new(moving),
            clock_wrong: AtomicBool::new(false),
            gate_open: AtomicBool::new(not_active),
            moving_since: AtomicI64::new(since),
            writing: Mutex::new(()),
        })
    }

    /// 이 PC가 더 이상 재고 서버가 아닌지(약속 1-10의 '재고 서버 아님').
    pub fn not_active(&self) -> bool {
        self.not_active.load(Ordering::SeqCst)
    }

    /// 서버를 옮기는 중인지(계획 3이 켜요).
    pub fn moving(&self) -> bool {
        self.moving.load(Ordering::SeqCst)
    }

    /// 옮기는 중에 들어간 때(옮기는 중이 아니면 `None`).
    pub fn moving_since(&self) -> Option<i64> {
        let since = self.moving_since.load(Ordering::SeqCst);
        (self.moving() && since != NO_SINCE).then_some(since)
    }

    /// 서버 시계가 구글 시각과 1시간 넘게 다른지.
    pub fn clock_wrong(&self) -> bool {
        self.clock_wrong.load(Ordering::SeqCst)
    }

    /// 켠 뒤 첫 `hello`가 끝나 앱 API의 문이 열렸는지.
    pub fn gate_open(&self) -> bool {
        self.gate_open.load(Ordering::SeqCst)
    }

    /// '재고 서버 아님'으로 들어가요. 먼저 상태 파일에 `{"mode":"not_active","since_at":<ms>}`를
    /// 임시 파일 → 이름 바꾸기로 쓰고 깃발을 세워요. 이미 그 상태면 아무것도 안 하고 `false`예요.
    pub fn enter_not_active(&self, now_ms: i64) -> bool {
        let _writing = self.writing();
        if self.not_active() {
            return false;
        }
        let text = json!({"mode": "not_active", "since_at": now_ms}).to_string();
        // 파일을 못 써도 깃발은 세워요(로그만 남겨요). 입구가 이 PC는 재고 서버가 아니라고 했으니 계속 받으면
        // 안 돼요. 파일이 없으면 다시 켤 때 첫 `hello`까지 문이 닫혀 있다가 입구에서 같은 답을 다시 받아요.
        self.write_file(&text);
        self.not_active.store(true, Ordering::SeqCst);
        true
    }

    /// '재고 서버 아님'에서 나와요: 상태 파일에 `{"mode":"normal"}`을 쓰고 깃발을 내려요. 옮기는 중 깃발은
    /// 그대로예요. 그 옮기는 중이 파일에 있던 것(`enter_moving`)이면 파일도 다시 `moving`으로 써요(덮였던 것을
    /// 되돌려요).
    pub fn leave_not_active(&self) {
        let _writing = self.writing();
        // 파일을 못 써도 깃발은 내려요(로그만 남겨요). 파일이 남아 다시 켤 때 '재고 서버 아님'으로 시작해도
        // `hello`가 `ok:true`로 돌아오면 다시 풀려요.
        let text = match self.moving_since() {
            Some(since) => json!({"mode": "moving", "since_at": since}),
            None => json!({"mode": "normal"}),
        };
        self.write_file(&text.to_string());
        self.not_active.store(false, Ordering::SeqCst);
    }

    /// 옮기는 중으로 들어가요: '재고 서버 아님'이면 아무것도 안 하고 `false`. 아니면 상태 파일에
    /// `{"mode":"moving","since_at":<ms>}`를 쓰고 깃발을 세워요(이미 옮기는 중이면 때를 새로 적어요).
    pub fn enter_moving(&self, now_ms: i64) -> bool {
        let _writing = self.writing();
        if self.not_active() {
            return false;
        }
        // 파일을 못 써도 깃발은 세워요(로그만 남겨요). 다시 켜면 보통으로 시작해요.
        self.write_file(&json!({"mode": "moving", "since_at": now_ms}).to_string());
        self.moving_since.store(now_ms, Ordering::SeqCst);
        self.moving.store(true, Ordering::SeqCst);
        true
    }

    /// 옮기는 중에서 나와요: 깃발을 내리고, '재고 서버 아님'이 아니면 상태 파일에 `{"mode":"normal"}`을 써요
    /// ('재고 서버 아님'이면 파일은 그대로예요).
    pub fn leave_moving(&self) {
        let _writing = self.writing();
        if !self.not_active() {
            self.write_file(&json!({"mode": "normal"}).to_string());
        }
        self.moving.store(false, Ordering::SeqCst);
        self.moving_since.store(NO_SINCE, Ordering::SeqCst);
    }

    /// 옮기는 중 깃발만 바꿔요. 파일에 적지 않아요(시험과 `command`가 써요. 설치 화면은 `enter_moving`).
    pub fn set_moving(&self, on: bool) {
        self.moving.store(on, Ordering::SeqCst);
    }

    /// 서버 시계 틀림 깃발. 입구의 답이 올 때마다 다시 맞춰요.
    pub fn set_clock_wrong(&self, on: bool) {
        self.clock_wrong.store(on, Ordering::SeqCst);
    }

    /// 켠 뒤의 문을 열어요(다시 닫지 않아요).
    pub fn open_gate(&self) {
        self.gate_open.store(true, Ordering::SeqCst);
    }

    /// 쓰기를 멈추는 까닭 하나. 먼저 맞는 것: 재고 서버 아님 → 옮기는 중 → 시계 틀림.
    pub fn write_stop(&self) -> Option<Code> {
        if self.not_active() {
            Some(Code::NotActive)
        } else if self.moving() {
            Some(Code::Moving)
        } else if self.clock_wrong() {
            Some(Code::ClockWrong)
        } else {
            None
        }
    }

    /// 상태 파일을 통째로 써요. 못 쓰면 파일과 오류 종류를 로그 한 줄에 남겨요.
    fn write_file(&self, text: &str) {
        if let Err(e) = write_whole_file(&self.file, text) {
            self.log.line(
                "mode_file",
                &[
                    ("file", self.file.display().to_string()),
                    ("kind", io_kind(&e)),
                ],
            );
        }
    }

    fn writing(&self) -> MutexGuard<'_, ()> {
        // 지키는 값이 없어서 잠금이 망가져도 그대로 써요.
        self.writing.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
