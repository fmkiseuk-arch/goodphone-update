//! 로그 한 줄 쓰기. 시험에서는 메모리에 모아요.

use crate::clock::{self, Clock};
use std::io::{self, Write};
use std::sync::{Arc, Mutex, PoisonError};

/// 로그. 비밀(비밀번호·공유 키·열쇠·대기표)과 요청 본문·머리글은 넘기지 않아요.
pub struct Log {
    sink: Sink,
}

enum Sink {
    Stderr,
    Memory(Mutex<Vec<String>>),
}

impl Log {
    /// 표준 오류로 내보내는 로그.
    pub fn stderr() -> Arc<Log> {
        Arc::new(Log { sink: Sink::Stderr })
    }

    /// 줄을 메모리에 모으는 로그(시험용).
    pub fn memory() -> Arc<Log> {
        Arc::new(Log {
            sink: Sink::Memory(Mutex::new(Vec::new())),
        })
    }

    /// 한 줄을 써요: `<UTC ISO 시각> <what> k=v …`. 시각은 고치지 않은 PC 시각이에요.
    /// 줄바꿈 같은 제어 글자는 `\n`처럼 바꿔 써서 한 번 부르면 늘 한 줄이에요.
    pub fn line(&self, what: &str, fields: &[(&str, String)]) {
        let mut text = format!("{} {what}", clock::utc_iso(clock::SystemClock.pc_now_ms()));
        for (key, value) in fields {
            text.push(' ');
            text.push_str(key);
            text.push('=');
            text.push_str(value);
        }
        let text = escape_controls(&text);
        match &self.sink {
            Sink::Stderr => {
                // 로그를 못 써도 서버는 계속 돌아요.
                let _ = writeln!(io::stderr().lock(), "{text}");
            }
            Sink::Memory(lines) => lines
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(text),
        }
    }

    /// 지금까지 쓴 줄. 메모리 로그일 때만 채워져요.
    pub fn lines(&self) -> Vec<String> {
        match &self.sink {
            Sink::Stderr => Vec::new(),
            Sink::Memory(lines) => lines.lock().unwrap_or_else(PoisonError::into_inner).clone(),
        }
    }
}

/// 로그에 적는 I/O 오류의 종류(`io::ErrorKind`의 이름, 예: `PermissionDenied`). 오류 글은 적지 않아요.
pub fn io_kind(e: &io::Error) -> String {
    format!("{:?}", e.kind())
}

fn escape_controls(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_control() {
            out.extend(c.escape_default());
        } else {
            out.push(c);
        }
    }
    out
}
