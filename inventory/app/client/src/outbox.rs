//! 보내기 대기: 묶음 하나가 `outbox/<batch_id>.json` 하나예요.
//! 펌프 밖에서 고칠 때마다 `rev`를 올리고, 펌프는 보낼 때의 `rev`가 그대로일 때만 답을 적어요.

use crate::draft::Draft;
use crate::http::{sort_batch, Key, Sort};
use crate::session::AppCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub enum State {
    #[default]
    Sending,
    NeedsFix,
    Received,
}

/// 로그인을 기다리는 묶음(업데이트 기다림은 `local.update_needed` 하나예요).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum Hold {
    Login,
    BatchLogin,
}

/// 고칠 것 있음: 서버의 코드·글 그대로.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Fix {
    pub code: String,
    pub message: String,
    pub units: Value,
    pub field: Option<String>,
    pub store: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct HeldPhoto {
    pub sha256: String,
    pub kind: String,
    pub done: bool,
    pub next_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Item {
    pub batch_id: String,
    pub body: Value,
    /// 등록한 사람(이름, 세대 값).
    pub by: Option<(String, String)>,
    pub shared: bool,
    pub state: State,
    pub hold: Option<Hold>,
    pub fix: Option<Fix>,
    pub photos: Vec<HeldPhoto>,
    pub answer: Option<Value>,
    pub created_at: i64,
    pub received_at: Option<i64>,
    pub photos_asked_at: Option<i64>,
    /// 펌프 밖에서 고칠 때마다 +1.
    pub rev: u64,
    /// [등록] 때의 초안 사본(사진은 `photos/<sha>.jpg`를 가리켜요).
    pub draft: Option<Draft>,
}

pub fn item_name(batch_id: &str) -> String {
    format!("outbox/{batch_id}.json")
}

impl AppCore {
    pub fn item(&self, batch_id: &str) -> Option<Item> {
        self.store().read::<Item>(&item_name(batch_id)).ok().flatten()
    }

    /// 보내기 대기의 묶음들(만든 차례).
    pub fn items(&self) -> Vec<Item> {
        let mut out: Vec<Item> =
            self.store().names("outbox").iter().filter_map(|n| self.store().read::<Item>(&item_name(n)).ok().flatten()).collect();
        out.sort_by(|a, b| a.created_at.cmp(&b.created_at).then(a.batch_id.cmp(&b.batch_id)));
        out
    }

    /// 잠금 안에서 다시 읽고 고친 뒤 `rev`를 올려요. 파일이 없으면 `None`.
    pub fn update_item(&self, batch_id: &str, f: impl FnOnce(&mut Item)) -> io::Result<Option<Item>> {
        self.store().update_if::<Item>(&item_name(batch_id), |cur| {
            let mut it = cur?;
            f(&mut it);
            it.rev += 1;
            Some(it)
        })
    }

    /// 그 묶음을 보낼 열쇠: 공용 폰은 그 묶음의 batch 열쇠, 아니면 기기 열쇠.
    pub(crate) fn item_key(&self, it: &Item) -> Option<Key> {
        let keys = self.store().keys();
        if it.shared {
            keys.batch.get(&it.batch_id).cloned().map(Key)
        } else {
            keys.device.map(Key)
        }
    }

    /// 펌프 밖의 고치기가 없었을 때만(`rev`가 그대로) 답을 적어요.
    pub(crate) fn write_if_same_rev(&self, batch_id: &str, rev: u64, f: impl FnOnce(&mut Item)) -> Option<Item> {
        self.store()
            .update_if::<Item>(&item_name(batch_id), |cur| {
                let mut it = cur?;
                if it.rev != rev {
                    return None;
                }
                f(&mut it);
                Some(it)
            })
            .ok()
            .flatten()
    }

    /// 받은 답을 적어요: 영수증, 받은 때, 서버가 기다리는 사진.
    pub(crate) fn mark_received(&self, it: &mut Item, answer: &Value) {
        let missing: Vec<&str> =
            answer.get("missing_photos").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        it.state = State::Received;
        it.answer = Some(answer.clone());
        it.received_at = Some(self.now_ms());
        it.hold = None;
        it.fix = None;
        for p in &mut it.photos {
            p.done = !missing.contains(&p.sha256.as_str());
        }
    }

    /// 묶음 하나를 한 번 보내요(통신하는 동안 파일 잠금을 잡지 않아요).
    pub fn send_one(&self, batch_id: &str) -> Sort {
        let Some(it) = self.item(batch_id) else { return Sort::Sending };
        if it.state == State::Received {
            return Sort::Received;
        }
        let Some(key) = self.item_key(&it) else { return Sort::Sending };
        let a = self.post("/api/v1/batches", Some(&key), &it.body, false);
        let sort = sort_batch(&a, batch_id);
        if sort == Sort::Received {
            let answer = Value::Object(a.json.clone().unwrap_or_default());
            self.write_if_same_rev(batch_id, it.rev, |x| self.mark_received(x, &answer));
        }
        sort
    }
}
