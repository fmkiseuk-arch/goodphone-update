//! 그림(약속 1-5): 등록된 번호만, 화면이 처음 달라고 할 때 받아 `<data>/sales/img/<앞 2자>/<번호>`에
//! 두고 지우지 않아요. 종류는 앞 바이트로 정해요(JPEG·PNG·GIF·WEBP). 실패는 10분 기억하고, 같은 번호를
//! 동시에 여럿이 달라고 하면 한 번만 받아요. 받기 차례(`fetch_once`)는 판매 ③ 바탕 그림도 같이 써요.

use super::store;
use crate::error::{ApiError, Code};
use crate::limits::{SALES_IMG_FAIL_MS, SALES_IMG_MAX};
use crate::log::io_kind;
use crate::St;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

/// 실패 기억의 가장 많은 수(넘으면 오래된 것부터 버려요).
const FAIL_MAX: usize = 1000;

/// 그림 일의 기억(실패 · 받는 중 자물쇠).
#[derive(Default)]
pub struct ImgState {
    /// 번호 → 마지막 실패 시각.
    fail: Mutex<HashMap<String, i64>>,
    /// 번호마다 자물쇠 하나(받는 동안만 있어요).
    busy: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 받기 규칙: 가장 큰 크기, 실패 기억 시간, 로그 줄 이름(결과 · 저장 실패).
pub(crate) struct Rule {
    pub max: u64,
    pub fail_ms: i64,
    pub tag: &'static str,
    pub save_tag: &'static str,
}

/// 판매 그림의 받기 규칙.
const SALES: Rule = Rule {
    max: SALES_IMG_MAX,
    fail_ms: SALES_IMG_FAIL_MS,
    tag: "sales_img",
    save_tag: "sales_img_save",
};

impl ImgState {
    /// `fail_ms` 안에 실패했나요.
    pub(crate) fn failed_recently(&self, id: &str, now: i64, fail_ms: i64) -> bool {
        lock(&self.fail).get(id).is_some_and(|t| now - t < fail_ms)
    }

    /// 그 번호의 실패 기억을 지워요(시험 도구 `forms bg_drop`).
    pub(crate) fn forget_fail(&self, id: &str) {
        lock(&self.fail).remove(id);
    }

    pub(crate) fn note_fail(&self, id: &str, now: i64) {
        let mut f = lock(&self.fail);
        f.insert(id.to_string(), now);
        while f.len() > FAIL_MAX {
            let Some(old) = f.iter().min_by_key(|(_, t)| **t).map(|(k, _)| k.clone()) else {
                break;
            };
            f.remove(&old);
        }
    }
}

/// 앞 바이트로 정한 종류.
pub fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if b.len() >= 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// 그림 파일 자리.
pub fn img_path(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("sales").join("img").join(&id[..2]).join(id)
}

pub(crate) fn is_id(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn not_found() -> ApiError {
    ApiError::of(Code::NotFound)
}

/// 있으면 파일을 읽어요(종류를 모르면 없는 것으로).
pub(crate) fn read_file(path: &Path) -> Option<(Vec<u8>, &'static str)> {
    let b = std::fs::read(path).ok()?;
    let ct = sniff(&b)?;
    Some((b, ct))
}

/// 그림 하나: (바이트, `Content-Type`).
pub async fn image(st: &St, id: &str) -> Result<(Vec<u8>, &'static str), ApiError> {
    if !is_id(id) {
        return Err(ApiError::of(Code::BadRequest));
    }
    let path = img_path(&st.cfg.data_dir, id);
    if let Some(got) = read_file(&path) {
        return Ok(got);
    }
    let id_s = id.to_string();
    let url = st
        .db
        .read(move |c| store::img_url_of(c, &id_s).map_err(ApiError::from))
        .await?
        .ok_or_else(not_found)?;
    fetch_once(st, &st.sales.img, &SALES, id, &path, Some(url), true).await
}

/// 한 번만 받기: (실패 기억) → 번호 자물쇠 → 다시 파일 → (실패 기억) → 막는 일로 받기. `url`이 없으면 받지 않고
/// 실패로 기억해요. `heed_fail`이 거짓이면(서식지 미리 받기) 실패 기억을 넘어 한 번 받아요. 실패는 404.
pub(crate) async fn fetch_once(
    st: &St,
    imgs: &ImgState,
    rule: &Rule,
    id: &str,
    path: &Path,
    url: Option<String>,
    heed_fail: bool,
) -> Result<(Vec<u8>, &'static str), ApiError> {
    let failed = || heed_fail && imgs.failed_recently(id, st.clock.now_ms(), rule.fail_ms);
    if failed() {
        return Err(not_found());
    }
    let gate = Arc::clone(
        lock(&imgs.busy)
            .entry(id.to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
    );
    let held = gate.lock().await;
    // 기다리는 동안 다른 요청이 받았거나 실패했을 수 있어요.
    let out = if let Some(got) = read_file(path) {
        Ok(got)
    } else if failed() {
        Err(not_found())
    } else {
        let got = match url {
            Some(url) => {
                let st2 = Arc::clone(st);
                let p2 = path.to_path_buf();
                let (max, tag, save_tag) = (rule.max, rule.tag, rule.save_tag);
                tokio::task::spawn_blocking(move || download(&st2, &url, &p2, max, tag, save_tag))
                    .await
                    .ok()
                    .flatten()
            }
            None => {
                st.log
                    .line(rule.tag, &[("result", "no_source".to_string())]);
                None
            }
        };
        match got {
            Some(got) => Ok(got),
            None => {
                imgs.note_fail(id, st.clock.now_ms());
                Err(not_found())
            }
        }
    };
    drop(held);
    lock(&imgs.busy).remove(id);
    out
}

/// 막는 일: 받아서 종류를 보고 임시 파일 → 이름 바꾸기. 못 받거나 다른 종류면 `None`.
fn download(
    st: &St,
    url: &str,
    path: &Path,
    max: u64,
    tag: &'static str,
    save_tag: &'static str,
) -> Option<(Vec<u8>, &'static str)> {
    let body = match st.sales.web.get(url, max) {
        Ok(b) => b,
        Err(e) => {
            st.log.line(tag, &[("result", e.to_string())]);
            return None;
        }
    };
    let Some(ct) = sniff(&body) else {
        st.log.line(tag, &[("result", "not_image".to_string())]);
        return None;
    };
    let saved = (|| {
        std::fs::create_dir_all(path.parent()?).ok()?;
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, &body).ok()?;
        std::fs::rename(&tmp, path).ok()
    })();
    if saved.is_none() {
        // 못 저장해도 이번 답은 줘요(다음에 다시 받아요).
        let kind = std::fs::metadata(path.parent().unwrap_or(path))
            .err()
            .map(|e| io_kind(&e))
            .unwrap_or_else(|| "write".to_string());
        st.log.line(save_tag, &[("kind", kind)]);
    }
    Some((body, ct))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniff_kinds() {
        assert_eq!(sniff(b"\xff\xd8\xff\xdb"), Some("image/jpeg"));
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
        assert_eq!(sniff(b"GIF87a"), Some("image/gif"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBP"), Some("image/webp"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WAVE"), None);
        assert_eq!(sniff(b"<html>"), None);
        assert_eq!(sniff(b""), None);
    }

    #[test]
    fn ids_are_lower_hex_64() {
        assert!(is_id(&"0a".repeat(32)));
        assert!(!is_id(&"0A".repeat(32)));
        assert!(!is_id("abc"));
        assert!(!is_id(&"a".repeat(65)));
    }

    #[test]
    fn fail_memory_caps() {
        let s = ImgState::default();
        for i in 0..(FAIL_MAX + 5) {
            s.note_fail(&format!("{i}"), i as i64);
        }
        let f = lock(&s.fail);
        assert_eq!(f.len(), FAIL_MAX);
        assert!(!f.contains_key("0"), "오래된 것부터 버려요");
    }
}
