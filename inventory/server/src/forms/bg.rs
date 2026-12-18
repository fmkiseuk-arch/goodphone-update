//! 바탕 그림(약속 1-10 · 2장): 자리 `<데이터 폴더>/sales/forms/<번호 앞 2자>/<번호>`. 지우지 않고 백업에 넣지 않아요.

use super::kit::KitInfo;
use crate::St;
use std::path::{Path, PathBuf};

/// 그림 번호의 파일 자리.
pub fn bg_path(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("sales").join("forms").join(&id[..2]).join(id)
}

/// (모든 그림, 받아 둔 그림, 실패 기억에 있는 그림).
pub fn counts(st: &St, info: &KitInfo, _now: i64) -> (usize, usize, usize) {
    let dir = &st.cfg.data_dir;
    let have = info
        .ids
        .iter()
        .filter(|id| bg_path(dir, id).is_file())
        .count();
    (info.ids.len(), have, 0)
}
