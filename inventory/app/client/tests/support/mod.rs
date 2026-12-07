//! 시험 도우미: 임시 폴더 · 시험 원문 만들기. 값은 모두 지어낸 것이에요.
#![allow(dead_code)]

pub mod app;
pub mod kit;
pub mod stub;

use goodphone_core::{number_of, Brand, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// 시험마다 쓰는 임시 폴더. 끝나면(Drop) 지워요.
pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new() -> TempDir {
        static N: AtomicU64 = AtomicU64::new(0);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let p = std::env::temp_dir().join(format!(
            "gp-client-{}-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst),
            nanos
        ));
        std::fs::create_dir_all(&p).expect("임시 폴더를 만들지 못했어요");
        TempDir(p)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// 갤럭시 검사 글자 후보(CODE39 글자).
const CHECK_CHARS: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";

/// 갤럭시 원문 `SMA175AA{번호}{c}`: core가 그 원문에서 이 번호를 읽어 내는 첫 검사 글자 c(서버 시험 도우미와 같은 법).
pub fn galaxy_raw(number: &str) -> String {
    CHECK_CHARS
        .chars()
        .map(|c| format!("SMA175AA{number}{c}"))
        .find(|raw| {
            let read = Read { raw: raw.clone(), format: "CODE_128".into(), bbox: [0.0; 4], t_ms: None, axis: None };
            number_of(&read) == Some((Brand::Samsung, number.to_string()))
        })
        .unwrap_or_else(|| panic!("번호 {number}의 갤럭시 원문을 만들지 못했어요"))
}

/// 아이폰 일련번호 원문 `S{번호}`.
pub fn apple_raw(number: &str) -> String {
    format!("S{number}")
}
