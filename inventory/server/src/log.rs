//! 로그 한 줄 쓰기. 진짜 exe는 날마다 파일에(계획 3a), 시험에서는 메모리에 모아요.

use crate::clock::{self, Clock};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

/// 로그. 비밀(비밀번호·공유 키·열쇠·대기표)과 요청 본문·머리글은 넘기지 않아요.
pub struct Log {
    sink: Sink,
}

enum Sink {
    Stderr,
    Memory(Mutex<Vec<String>>),
    Files(Files),
}

/// 날마다 파일(`<dir>/<prefix>-YYYYMMDD.log`, PC 시각의 한국 날짜). 열어 둔 그날 파일을 다시 써요.
struct Files {
    dir: PathBuf,
    prefix: &'static str,
    /// 표준 오류에도 같이 써요.
    stderr: bool,
    open: Mutex<Option<(String, File)>>,
}

/// 로그 파일 이름 `<prefix>-YYYYMMDD.log`(PC 시각의 한국 날짜).
pub(crate) fn file_name(prefix: &str, pc_now_ms: i64) -> String {
    format!(
        "{prefix}-{}.log",
        clock::kst_date(pc_now_ms).replace('-', "")
    )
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

    /// 날마다 파일에 덧붙이는 로그: 한 줄을 쓸 때 PC 시각의 한국 날짜로 `<dir>/<prefix>-YYYYMMDD.log`를 골라요
    /// (날이 바뀌면 새 파일). 쓰기 실패는 버려요.
    pub fn files(dir: PathBuf, prefix: &'static str) -> Arc<Log> {
        Log::with_files(dir, prefix, false)
    }

    /// `files`와 같고 표준 오류에도 같이 써요(사람이 띄운 `run`).
    pub fn files_and_stderr(dir: PathBuf, prefix: &'static str) -> Arc<Log> {
        Log::with_files(dir, prefix, true)
    }

    fn with_files(dir: PathBuf, prefix: &'static str, stderr: bool) -> Arc<Log> {
        Arc::new(Log {
            sink: Sink::Files(Files {
                dir,
                prefix,
                stderr,
                open: Mutex::new(None),
            }),
        })
    }

    /// 한 줄을 써요: `<UTC ISO 시각> <what> k=v …`. 시각은 고치지 않은 PC 시각이에요.
    /// 줄바꿈 같은 제어 글자는 `\n`처럼 바꿔 써서 한 번 부르면 늘 한 줄이에요.
    pub fn line(&self, what: &str, fields: &[(&str, String)]) {
        let pc_now = clock::SystemClock.pc_now_ms();
        let mut text = format!("{} {what}", clock::utc_iso(pc_now));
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
            Sink::Files(files) => {
                if files.stderr {
                    let _ = writeln!(io::stderr().lock(), "{text}");
                }
                files.append(&text, pc_now);
            }
        }
    }

    /// 지금까지 쓴 줄. 메모리 로그일 때만 채워져요.
    pub fn lines(&self) -> Vec<String> {
        match &self.sink {
            Sink::Stderr | Sink::Files(_) => Vec::new(),
            Sink::Memory(lines) => lines.lock().unwrap_or_else(PoisonError::into_inner).clone(),
        }
    }
}

impl Files {
    /// 그날 파일에 한 줄을 덧붙여요. 못 쓰면 버리고 다음 줄에 파일을 다시 열어 봐요.
    fn append(&self, text: &str, pc_now_ms: i64) {
        let name = file_name(self.prefix, pc_now_ms);
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if open.as_ref().is_none_or(|(day, _)| *day != name) {
            *open = None;
            let _ = fs::create_dir_all(&self.dir);
            let file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(self.dir.join(&name));
            match file {
                Ok(file) => *open = Some((name, file)),
                Err(_) => return,
            }
        }
        if let Some((_, file)) = open.as_mut() {
            if writeln!(file, "{text}").is_err() {
                *open = None;
            }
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
