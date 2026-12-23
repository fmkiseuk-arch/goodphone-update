//! 사진 올리기(약속 2-6, 설계 5-5): 받은 묶음의 사진을 기기 열쇠로 올리고, 앱을 열 때 서버의 사진 목록을 다시
//! 묻고, 받은 지 7일이 지난 사진 파일을 지워요. 사진 실패는 묶음 상태를 바꾸지 않아요.

use crate::draft::Draft;
use crate::http::Key;
use crate::outbox::{item_name, Item, State};
use crate::session::AppCore;
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::Path;

/// 받은 묶음의 사진 파일을 남겨 두는 기간(받은 때부터).
pub const PHOTO_KEEP_MS: i64 = 7 * 86_400_000;
/// 앱을 열 때 사진 목록을 다시 묻는 간격.
pub const PHOTO_ASK_MS: i64 = 3_600_000;
/// 아무 데서도 안 쓰는 사진 사본도 만든 때부터 이만큼은 남겨 둬요.
pub const PHOTO_FRESH_MS: i64 = 3_600_000;
/// 서버가 `retry_after_s`를 주지 않은 503의 기다림(초).
pub const LATER_DEFAULT_S: i64 = 600;

impl AppCore {
    fn photo_key(&self) -> Option<Key> {
        self.store().keys().device.map(Key)
    }

    /// 그 사진을 `except` 말고 다른 묶음(그 초안 사본 포함)이나 `draft.json`이 아직 쓰는지.
    pub(crate) fn photo_in_use(&self, sha: &str, except: Option<&str>) -> bool {
        let path = self.store().photo_path(sha).to_string_lossy().into_owned();
        let points = |phones: &[crate::draft::DraftPhone]| phones.iter().any(|p| p.phone.photo.as_deref() == Some(path.as_str()));
        let in_items = self.items().iter().filter(|i| Some(i.batch_id.as_str()) != except).any(|i| {
            i.photos.iter().any(|p| p.sha256 == sha) || i.draft.as_ref().map(|d| points(&d.phones)).unwrap_or(false)
        });
        in_items || self.draft().map(|d| points(&d.phones)).unwrap_or(false)
    }

    /// 그 묶음의 사진 파일을 지워요(다른 곳이 쓰는 것은 남겨요. [등록]이 저장하는 중이면 끝난 뒤에 봐요).
    fn drop_files_of(&self, batch_id: &str, shas: &[String]) {
        for sha in shas {
            let _g = self.intake_lock();
            if !self.photo_in_use(sha, Some(batch_id)) {
                self.store().drop_photo(sha);
            }
        }
    }

    fn set_photo(&self, batch_id: &str, sha: &str, f: impl Fn(&mut crate::outbox::HeldPhoto)) {
        let _ = self.update_item(batch_id, |x| {
            for p in x.photos.iter_mut().filter(|p| p.sha256 == sha) {
                f(p);
            }
        });
    }

    /// 펌프 차례: `done`이 아니고 때가 된 사진을 기기 열쇠로(공용 폰도) 올려요. 서버에 닿지 못했거나(남은 사진마다 기한을 다
    /// 기다리게 돼요) 먼저 할 것이 있으면(`pump_wanted`) 거기서 멈추고 참을 돌려줘요. 남은 사진은 다음 펌프가 이어서 올려요.
    pub fn photos_step(&self, batch_id: &str) -> bool {
        let Some(it) = self.item(batch_id) else { return false };
        if it.state != State::Received {
            return false;
        }
        let Some(key) = self.photo_key() else { return false };
        let (mut ask, mut stop) = (false, false);
        for p in it.photos.iter().filter(|p| !p.done) {
            if p.next_at > self.now_ms() {
                continue;
            }
            if self.pump_wanted() {
                stop = true;
                break;
            }
            let Ok(bytes) = std::fs::read(self.store().photo_path(&p.sha256)) else {
                // 파일이 없으면 보낼 수 없어요.
                self.set_photo(batch_id, &p.sha256, |h| h.done = true);
                continue;
            };
            let a = self.put_jpeg(&format!("/api/v1/photos/{}", p.sha256), &key, &bytes);
            let stored = a.status == Some(200)
                && a.json.as_ref().and_then(|j| j.get("stored")) == Some(&Value::Bool(true));
            if stored {
                self.set_photo(batch_id, &p.sha256, |h| h.done = true);
                continue;
            }
            match (a.status, a.code()) {
                (Some(409), Some("photo_not_wanted")) => {
                    self.set_photo(batch_id, &p.sha256, |h| h.done = true);
                    ask = true;
                }
                (Some(400), Some("photo_bad")) | (Some(413), Some("too_large")) => {
                    self.set_photo(batch_id, &p.sha256, |h| h.done = true);
                }
                (Some(503), _) => {
                    let wait = a.retry_after_s().map(|s| s as i64).unwrap_or(LATER_DEFAULT_S);
                    let next = self.now_ms() + wait * 1000;
                    self.set_photo(batch_id, &p.sha256, |h| h.next_at = next);
                }
                // 연결 실패: 이 사진과 남은 사진을 다음 펌프에 다시 해요.
                (None, _) => {
                    stop = true;
                    break;
                }
                // 그 밖: 다음 펌프에 다시 해요.
                _ => {}
            }
        }
        if ask {
            self.ask_photo_list(batch_id);
        }
        stop
    }

    /// 서버의 그 묶음 사진 목록(`GET /api/v1/batches/{id}/photos`)대로 할 일을 고쳐요.
    pub(crate) fn ask_photo_list(&self, batch_id: &str) {
        let Some(key) = self.photo_key() else { return };
        let a = self.get(&format!("/api/v1/batches/{batch_id}/photos"), Some(&key));
        let now = self.now_ms();
        if a.status.is_some() {
            let _ = self.update_item(batch_id, |x| x.photos_asked_at = Some(now));
        }
        if a.status == Some(404) && a.code() == Some("not_found") {
            self.on_photos_404(batch_id, a.epoch.as_deref());
            return;
        }
        let Some(j) = a.json.as_ref().filter(|_| a.status == Some(200)) else { return };
        let Some(lines) = j.get("photos").and_then(Value::as_array) else { return };
        let mut want = false;
        let mut skip: Vec<String> = Vec::new();
        for line in lines {
            let Some(sha) = line.get("sha256").and_then(Value::as_str) else { continue };
            match line.get("action").and_then(Value::as_str) {
                Some("send") => {
                    want = true;
                    self.set_photo(batch_id, sha, |h| {
                        h.done = false;
                        h.next_at = now;
                    });
                }
                Some("later") => {
                    want = true;
                    let wait = line.get("retry_after_s").and_then(Value::as_i64).unwrap_or(LATER_DEFAULT_S);
                    self.set_photo(batch_id, sha, |h| {
                        h.done = false;
                        h.next_at = now + wait * 1000;
                    });
                }
                Some("skip") => {
                    self.set_photo(batch_id, sha, |h| h.done = true);
                    skip.push(sha.to_string());
                }
                _ => {}
            }
        }
        self.drop_files_of(batch_id, &skip);
        if j.get("state").and_then(Value::as_str) != Some("pending") && !want {
            self.finish_photos(batch_id);
        }
    }

    /// 그 묶음의 사진 파일을 모두 지우고 사진을 모두 `done`으로 해요.
    fn finish_photos(&self, batch_id: &str) {
        let Some(it) = self.item(batch_id) else { return };
        let shas: Vec<String> = it.photos.iter().map(|p| p.sha256.clone()).collect();
        let _ = self.update_item(batch_id, |x| x.photos.iter_mut().for_each(|p| p.done = true));
        self.drop_files_of(batch_id, &shas);
    }

    fn has_photo_files(&self, it: &Item) -> bool {
        it.photos.iter().any(|p| self.store().photo_path(&p.sha256).exists())
    }

    /// 앱을 열 때: 받은 지 7일 안이고 사진 파일이 남은 묶음마다, 마지막으로 물은 지 1시간이 넘었으면 목록을 물어요.
    pub(crate) fn ask_photo_lists(&self) {
        let now = self.now_ms();
        for it in self.items() {
            let fresh = it.received_at.map(|r| now - r <= PHOTO_KEEP_MS).unwrap_or(false);
            let due = it.photos_asked_at.map(|t| now - t > PHOTO_ASK_MS).unwrap_or(true);
            if it.state == State::Received && fresh && due && self.has_photo_files(&it) {
                self.ask_photo_list(&it.batch_id);
            }
        }
    }

    /// 앱을 열 때: 초안도 보내기 대기도 안 쓰는 사진 사본을 지워요([고치기 → 초안으로]로 되돌린 초안을 버리거나 그 초안에서 폰을 빼면 어느
    /// 줄의 것도 아니라 다른 정리가 못 봐요). 읽지 못하는 입고나 초안이 있으면 그 사진인지 몰라서 하나도 지우지 않아요.
    pub(crate) fn drop_unused_photos(&self) {
        let _g = self.intake_lock();
        let Ok(draft) = self.store().read::<Draft>("draft.json") else { return };
        let mut drafts: Vec<Draft> = draft.into_iter().collect();
        let mut used = BTreeSet::new();
        for n in self.store().names("outbox") {
            let Ok(row) = self.store().read::<Item>(&item_name(&n)) else { return };
            let Some(it) = row else { continue };
            used.extend(it.photos.into_iter().map(|p| p.sha256));
            drafts.extend(it.draft);
        }
        for p in drafts.iter().flat_map(|d| &d.phones) {
            let name = p.phone.photo.as_deref().and_then(|f| Path::new(f).file_stem());
            used.extend(name.map(|n| n.to_string_lossy().into_owned()));
        }
        for (sha, made_at) in self.store().photo_copies() {
            if !used.contains(&sha) && self.now_ms() - made_at >= PHOTO_FRESH_MS {
                self.store().drop_photo(&sha);
            }
        }
    }

    /// 펌프 차례: 받은 지 7일이 지난 묶음의 사진 파일을 지워요(영수증은 14일까지 남아요).
    pub(crate) fn drop_old_photos(&self) {
        let now = self.now_ms();
        for it in self.items() {
            let old = it.received_at.map(|r| now - r > PHOTO_KEEP_MS).unwrap_or(false);
            if it.state == State::Received && old && (self.has_photo_files(&it) || it.photos.iter().any(|p| !p.done)) {
                self.finish_photos(&it.batch_id);
            }
        }
    }
}
