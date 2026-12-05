//! 서버 상태 깃발: 재고 서버 아님·옮기는 중·서버 시계 틀림·켠 뒤 문 열림.
//! 다시 켜도 남아야 하는 '재고 서버 아님'만 상태 파일(`<data>/mode.json`)에 적어요.

use crate::config::write_whole_file;
use crate::error::Code;
use crate::log::{io_kind, Log};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// 서버 상태 깃발들. 읽기는 잠금 없이 하고, 파일을 쓰는 바꾸기는 한 번에 하나씩 해요.
pub struct ModeCtl {
    file: PathBuf,
    /// 상태 파일을 못 쓰면 여기에 남겨요.
    log: Arc<Log>,
    not_active: AtomicBool,
    moving: AtomicBool,
    clock_wrong: AtomicBool,
    gate_open: AtomicBool,
    /// 파일 쓰기와 '재고 서버 아님' 깃발 바꾸기를 묶어서 한 번에 하나씩 해요.
    writing: Mutex<()>,
}

impl ModeCtl {
    /// 상태 파일을 읽어요. `{"mode":"not_active",…}`면 처음부터 '재고 서버 아님'이고 문도 열려 있어요
    /// (켠 뒤 첫 `hello`를 기다리지 않아요). 파일이 없거나 못 읽으면 보통 상태이고 문은 닫혀 있어요.
    pub fn load(mode_file: PathBuf, log: Arc<Log>) -> Arc<ModeCtl> {
        let not_active = fs::read_to_string(&mode_file)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .is_some_and(|v| v.get("mode").and_then(Value::as_str) == Some("not_active"));
        Arc::new(ModeCtl {
            file: mode_file,
            log,
            not_active: AtomicBool::new(not_active),
            moving: AtomicBool::new(false),
            clock_wrong: AtomicBool::new(false),
            gate_open: AtomicBool::new(not_active),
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

    /// '재고 서버 아님'에서 나와요: 상태 파일에 `{"mode":"normal"}`을 쓰고 깃발을 내려요.
    pub fn leave_not_active(&self) {
        let _writing = self.writing();
        // 파일을 못 써도 깃발은 내려요(로그만 남겨요). 파일이 남아 다시 켤 때 '재고 서버 아님'으로 시작해도
        // `hello`가 `ok:true`로 돌아오면 다시 풀려요.
        self.write_file(&json!({"mode": "normal"}).to_string());
        self.not_active.store(false, Ordering::SeqCst);
    }

    /// 옮기는 중 깃발. 파일에 적지 않아요(계획 3이 써요).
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
