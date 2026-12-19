//! DB 판 번호(설계 5-4, 약속 4-5): 셀 수 있는 답에서 처음 보는 판 번호를 보면 남겨 둔 영수증(14일 안의 받은
//! 묶음)을 한 번씩 다시 보내요. 할 일은 `jobs.json`에 적어 두고, 앱이 끊겨도 거기서 이어서 해요. 일이 다 끝난
//! 판 번호만 `seen_epochs`에 넣어요(두 번호가 번갈아 와도 한 번만 보내요).

use crate::http::{sort_action, sort_batch, special, Answer, Key, Sort, Special};
use crate::outbox::{fix_from, retry_gap_ms, Item, RowKind, State, LATE_RETRY_MS, RECEIPT_KEEP_MS};
use crate::session::AppCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const JOBS: &str = "jobs.json";

/// 남은 다시 보내기: (판 번호, 남은 batch_id들).
#[derive(Serialize, Deserialize, Default, Debug, Clone)]
#[serde(default)]
pub struct Jobs {
    pub open: Vec<(String, Vec<String>)>,
}

/// 다시 보내기 하나의 끝.
enum Step {
    /// 그 묶음의 일이 끝났어요.
    Done,
    /// 남겨 두고 다음 묶음으로.
    Keep,
    /// 남겨 두고 이번 펌프의 다시 보내기를 멈춰요(연결 실패·로그인·업데이트).
    Stop,
}

impl AppCore {
    /// 남은 다시 보내기.
    pub fn jobs(&self) -> Jobs {
        self.store().read::<Jobs>(JOBS).ok().flatten().unwrap_or_default()
    }

    /// [설정]의 한 줄: 다시 보낸 영수증 수와 마지막 때.
    pub fn resent(&self) -> (u32, Option<i64>) {
        self.store().local().resent
    }

    /// `observe`에서: 셀 수 있는 답의 판 번호가 `seen_epochs`에도 할 일에도 없으면 영수증 다시 보내기를 적어요.
    pub(crate) fn note_epoch(&self, a: &Answer, hello: bool) {
        if !a.counts(hello) {
            return;
        }
        let Some(epoch) = a.epoch.clone() else { return };
        let _g = self.epoch_lock();
        if self.store().local().seen_epochs.contains(&epoch) || self.jobs().open.iter().any(|(e, _)| *e == epoch) {
            return;
        }
        let now = self.now_ms();
        let mut rows: Vec<Item> = self
            .items()
            .into_iter()
            .filter(|i| {
                i.state == State::Received
                    && i.received_at.map(|r| now - r < RECEIPT_KEEP_MS).unwrap_or(false)
                    && i.answer.as_ref().and_then(|a| a.get("receipt")).map(Value::is_object).unwrap_or(false)
            })
            .collect();
        // 입고 묶음을 모두 먼저(등록 시각 순), 그다음 일을 [처리] 시각 순(약속 5-5).
        rows.sort_by_key(|i| replay_key(i));
        let ids: Vec<String> = rows.into_iter().map(|i| i.batch_id).collect();
        if ids.is_empty() {
            let _ = self.store().update_local(|l| {
                if !l.seen_epochs.contains(&epoch) {
                    l.seen_epochs.push(epoch.clone());
                }
            });
        } else {
            let _ = self.store().update::<Jobs>(JOBS, |j| j.open.push((epoch.clone(), ids)));
        }
    }

    /// 사진 목록이 404(되살린 DB가 그 묶음을 몰라요): 그 답의 판 번호로 그 묶음의 다시 보내기를 더해요.
    /// 그 판 번호를 이미 봤어도 일은 만들어요.
    pub(crate) fn on_photos_404(&self, batch_id: &str, epoch: Option<&str>) {
        let Some(epoch) = epoch else { return };
        let _g = self.epoch_lock();
        let _ = self.store().update::<Jobs>(JOBS, |j| match j.open.iter_mut().find(|(e, _)| e == epoch) {
            Some((_, ids)) => {
                if !ids.iter().any(|i| i == batch_id) {
                    ids.push(batch_id.to_string());
                }
            }
            None => j.open.push((epoch.to_string(), vec![batch_id.to_string()])),
        });
    }

    /// 펌프 차례: 남은 다시 보내기를 차례로 해요.
    pub(crate) fn run_jobs(&self) {
        'all: for (epoch, ids) in self.jobs().open {
            for id in ids {
                match self.resend_one(&id) {
                    Step::Done => self.job_done(&epoch, &id),
                    Step::Keep => {}
                    Step::Stop => break 'all,
                }
            }
            self.finish_epoch(&epoch);
        }
        // 멈췄어도 빈 일은 끝내요.
        for (epoch, ids) in self.jobs().open {
            if ids.is_empty() {
                self.finish_epoch(&epoch);
            }
        }
    }

    fn job_done(&self, epoch: &str, id: &str) {
        let _g = self.epoch_lock();
        let _ = self.store().update::<Jobs>(JOBS, |j| {
            for (e, ids) in j.open.iter_mut() {
                if e == epoch {
                    ids.retain(|i| i != id);
                }
            }
        });
    }

    /// 일이 빈 판 번호: `seen_epochs`에 먼저 넣고 일을 지워요.
    fn finish_epoch(&self, epoch: &str) {
        let _g = self.epoch_lock();
        if !self.jobs().open.iter().any(|(e, ids)| e == epoch && ids.is_empty()) {
            return;
        }
        let _ = self.store().update_local(|l| {
            if !l.seen_epochs.iter().any(|e| e == epoch) {
                l.seen_epochs.push(epoch.to_string());
            }
        });
        let _ = self.store().update::<Jobs>(JOBS, |j| j.open.retain(|(e, ids)| !(e == epoch && ids.is_empty())));
    }

    /// 영수증 하나를 다시 보내요: 본문 그대로 + `receipt`. 기기 열쇠, 없으면 그 묶음의 batch 열쇠.
    fn resend_one(&self, id: &str) -> Step {
        let Some(it) = self.item(id) else { return Step::Done };
        let receipt = it.answer.as_ref().and_then(|a| a.get("receipt")).filter(|r| r.is_object()).cloned();
        let Some(receipt) = receipt.filter(|_| it.state == State::Received) else { return Step::Done };
        if it.kind == RowKind::Action {
            return self.resend_action(&it, receipt);
        }
        let keys = self.store().keys();
        let Some(key) = keys.device.clone().or_else(|| keys.batch.get(id).cloned()) else { return Step::Stop };
        let mut body = it.body.clone();
        body["receipt"] = receipt;
        let a = self.post("/api/v1/batches", Some(&Key(key)), &body, false);
        match sort_batch(&a, id) {
            Sort::Received => {
                let answer = Value::Object(a.json.clone().unwrap_or_default());
                let _ = self.update_item(id, |x| x.answer = Some(answer));
                let now = self.now_ms();
                let _ = self.store().update_local(|l| l.resent = (l.resent.0 + 1, Some(now)));
                Step::Done
            }
            Sort::Sending if a.status.is_none() => Step::Stop,
            Sort::Sending => Step::Keep,
            Sort::NeedsFix { code, message } => match special(&code) {
                Special::Login | Special::TooOld => Step::Stop,
                _ => {
                    let fix = fix_from(&a, &code, &message);
                    // 거절은 지금 서버에 이 묶음이 없다는 증거예요(있으면 처음 결과를 줘요).
                    let _ = self.update_item(id, |x| {
                        x.state = State::NeedsFix;
                        x.fix = Some(fix);
                        x.received_at = None;
                        x.maybe_saved = false;
                    });
                    Step::Done
                }
            },
        }
    }

    /// 일 영수증 다시 보내기(약속 5-5): 기기 열쇠 → 그 일의 batch 열쇠 → 아무 열쇠. 안 되면 처음 거절 + 2시간까지
    /// 간격을 두고 다시 보내고, 그 뒤에도 안 되면 '넘김'으로 끝내요(직원에게 '고칠 것 있음'을 띄우지 않아요).
    fn resend_action(&self, it: &Item, receipt: Value) -> Step {
        let now = self.now_ms();
        if it.next_at > now {
            return Step::Keep;
        }
        let keys = self.store().keys();
        let key = keys.device.clone().or_else(|| keys.batch.get(&it.batch_id).cloned()).map(Key).or_else(|| self.any_key());
        let Some(key) = key else { return Step::Stop };
        let mut body = it.body.clone();
        body["receipt"] = receipt;
        let a = self.post("/api/v1/actions", Some(&key), &body, false);
        match sort_action(&a, &it.batch_id) {
            Sort::Received => {
                let answer = Value::Object(a.json.clone().unwrap_or_default());
                let _ = self.update_item(&it.batch_id, |x| {
                    x.answer = Some(answer);
                    x.next_at = 0;
                    x.retry_until = None;
                });
                let _ = self.store().update_local(|l| l.resent = (l.resent.0 + 1, Some(now)));
                Step::Done
            }
            Sort::Sending if a.status.is_none() => Step::Stop,
            Sort::Sending => Step::Keep,
            Sort::NeedsFix { code, .. } => match special(&code) {
                Special::Login | Special::TooOld => Step::Stop,
                _ => {
                    let until = it.retry_until.unwrap_or(now + LATE_RETRY_MS);
                    if it.retry_until.is_some() && now >= until {
                        let _ = self.update_item(&it.batch_id, |x| {
                            x.state = State::Passed;
                            x.passed_at = Some(now);
                            x.next_at = 0;
                        });
                        Step::Done
                    } else {
                        let _ = self.update_item(&it.batch_id, |x| {
                            x.tries += 1;
                            x.retry_until = Some(until);
                            x.next_at = now + retry_gap_ms(x.tries);
                        });
                        Step::Keep
                    }
                }
            },
        }
    }
}

/// 되살린 뒤 다시 보내는 차례의 열쇠: 입고(본문 `registered_at`) 먼저, 그다음 일(본문 `done_at`).
fn replay_key(it: &Item) -> (u8, i64) {
    match it.kind {
        RowKind::Batch => (0, it.body.get("registered_at").and_then(Value::as_i64).unwrap_or(it.created_at)),
        RowKind::Action => (1, it.body.get("done_at").and_then(Value::as_i64).unwrap_or(it.created_at)),
    }
}
