//! 바탕 그림(약속 1-10 · 2장): 자리 `<데이터 폴더>/sales/forms/<번호 앞 2자>/<번호>`. 지우지 않고 백업에 넣지 않아요.
//! 주소는 제로노트 주소 + `/` + 그림 경로(약속 2장 끝), 받기 규칙은 판매 ① 그림과 같아요(종류는 앞 바이트, 실패
//! 10분 기억, 같은 번호는 한 번만). 미리 받기는 위치표를 넣은 뒤·[지금 다 받기]·켠 뒤 처음 한 번만 돌고, 없는
//! 그림을 경로 차례로 한 장씩 받은 뒤 `timing.forms_gap`만큼 쉬어요. 로그에는 결과 종류만 남겨요(주소·경로 없음).

use super::kit::{self, KitInfo};
use super::store;
use crate::error::{ApiError, Code};
use crate::limits::{FORMS_BG_FAIL_MS, FORMS_BG_MAX};
use crate::sales::img::{self, Rule};
use crate::St;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering::SeqCst;
use std::sync::Arc;

/// 바탕 그림의 받기 규칙.
const RULE: Rule = Rule {
    max: FORMS_BG_MAX,
    fail_ms: FORMS_BG_FAIL_MS,
    tag: "forms_bg",
    save_tag: "forms_bg_save",
};

/// 그림 번호의 파일 자리.
pub fn bg_path(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("sales").join("forms").join(&id[..2]).join(id)
}

/// 바탕 그림 주소: 제로노트 주소가 비었거나 경로·호스트가 규칙에 안 맞으면 `None`(판매 ① 그림 주소 규칙).
pub fn bg_url(base: &str, path: &str) -> Option<String> {
    if base.is_empty() || !kit::path_ok(path) {
        return None;
    }
    crate::sales::web::img_url(base, &format!("/{path}"))
}

fn not_found() -> ApiError {
    ApiError::of(Code::NotFound)
}

/// 그림 하나: (바이트, `Content-Type`). 받아 둔 파일 → 지금 위치표의 번호인지 → 한 번만 받기.
pub async fn image(st: &St, id: &str) -> Result<(Vec<u8>, &'static str), ApiError> {
    if !img::is_id(id) {
        return Err(ApiError::of(Code::BadRequest));
    }
    if let Some(got) = img::read_file(&bg_path(&st.cfg.data_dir, id)) {
        return Ok(got);
    }
    let info = store::loaded(st).await?.ok_or_else(not_found)?;
    let rel = path_of(&info, id).ok_or_else(not_found)?;
    fetch(st, id, &rel, true).await
}

/// 위치표에서 그 번호의 그림 경로.
fn path_of(info: &KitInfo, id: &str) -> Option<String> {
    info.bgs
        .iter()
        .find(|(_, v)| v.as_str() == id)
        .map(|(k, _)| k.clone())
}

/// 제로노트 주소를 읽어 한 번만 받기로 받아요.
async fn fetch(
    st: &St,
    id: &str,
    rel: &str,
    heed_fail: bool,
) -> Result<(Vec<u8>, &'static str), ApiError> {
    let base = st
        .db
        .read(|c| crate::sales::store::source_get(c).map_err(ApiError::from))
        .await?;
    let url = bg_url(&base, rel);
    let path = bg_path(&st.cfg.data_dir, id);
    img::fetch_once(st, &st.forms.img, &RULE, id, &path, url, heed_fail).await
}

/// 미리 받기가 끝나면(멈춰도) 깃발을 내려요.
struct Running(St);

impl Drop for Running {
    fn drop(&mut self) {
        self.0.forms.fetching.store(false, SeqCst);
    }
}

/// 미리 받기를 시작해요(런타임 안에서 불러요). 돌고 있으면 거짓.
pub fn start_prefetch(st: &St) -> bool {
    if st
        .forms
        .fetching
        .compare_exchange(false, true, SeqCst, SeqCst)
        .is_err()
    {
        return false;
    }
    let run = Running(Arc::clone(st));
    tokio::spawn(async move {
        prefetch(&run.0).await;
        drop(run);
    });
    true
}

/// 없는 그림을 경로 차례로 한 장씩. 이번 돌기는 실패 기억을 넘어 모두 한 번씩 받아 보고, 실패한 그림은 이 돌기에서
/// 다시 받지 않아요.
async fn prefetch(st: &St) {
    let Ok(Some(info)) = store::loaded(st).await else {
        return;
    };
    let gap = st.cfg.timing.forms_gap;
    let (mut got, mut failed) = (0usize, 0usize);
    for (rel, id) in &info.bgs {
        if bg_path(&st.cfg.data_dir, id).is_file() {
            continue;
        }
        match fetch(st, id, rel, false).await {
            Ok(_) => got += 1,
            Err(_) => failed += 1,
        }
        if !gap.is_zero() {
            tokio::time::sleep(gap).await;
        }
    }
    st.log.line(
        "forms_bg_prefetch",
        &[("got", got.to_string()), ("failed", failed.to_string())],
    );
}

/// (모든 그림, 받아 둔 그림, 실패 기억에 있는 그림).
pub fn counts(st: &St, info: &KitInfo, now: i64) -> (usize, usize, usize) {
    let dir = &st.cfg.data_dir;
    let (mut have, mut failed) = (0, 0);
    for id in &info.ids {
        if bg_path(dir, id).is_file() {
            have += 1;
        } else if st.forms.img.failed_recently(id, now, FORMS_BG_FAIL_MS) {
            failed += 1;
        }
    }
    (info.ids.len(), have, failed)
}

/// 켠 뒤 처음 한 번만: 위치표가 있고 없는 그림이 있으면 미리 받기를 시작해요(다른 PC로 되살린 뒤). 시작했으면 참.
pub async fn boot_check(st: &St) -> bool {
    if st.forms.booted.swap(true, SeqCst) {
        return false;
    }
    let Ok(Some(info)) = store::loaded(st).await else {
        return false;
    };
    let dir = &st.cfg.data_dir;
    if info.ids.iter().all(|id| bg_path(dir, id).is_file()) {
        return false;
    }
    start_prefetch(st)
}

#[cfg(test)]
mod tests {
    use super::bg_url;

    const ZN: &str = "https://zn.example.com";

    #[test]
    fn url_rules() {
        assert_eq!(
            bg_url(ZN, "t/skt/a_01.jpg?260101").as_deref(),
            Some("https://zn.example.com/t/skt/a_01.jpg?260101")
        );
        assert_eq!(
            bg_url("https://zn.example.com/", "t/a.png").as_deref(),
            Some("https://zn.example.com/t/a.png")
        );
        assert_eq!(bg_url("", "t/a.png"), None, "주소가 비면 받지 않아요");
        for bad in ["/t/a.png", "t/../a.png", "t//a.png", "t/a b.png", ""] {
            assert_eq!(bg_url(ZN, bad), None, "{bad}");
        }
        for base in [
            "http://zn.example.com",
            "https://10.0.0.5",
            "https://localhost",
        ] {
            assert_eq!(bg_url(base, "t/a.png"), None, "{base}");
        }
    }
}
