//! 보내기 대기: 한 줄(입고 묶음 하나 또는 일 하나, 약속 5-1)이 `outbox/<id>.json` 하나예요. 일 줄은 `batch_id` 칸에 `action_id`를 넣어요.
//! 펌프 밖에서 고칠 때마다 `rev`를 올리고, 펌프는 보낼 때의 `rev`가 그대로일 때만 답을 적어요.

use crate::draft::{AppModel, Draft, DraftPhone};
use crate::http::{blocked_late, sort_action, sort_batch, special, Key, Shown, Sort, Special};
use crate::scan::{brand_code, ScanLabel, ScanPhone};
use crate::session::AppCore;
use crate::text::{clean_text, TEXT_MAX};
use crate::APP_VERSION;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io;

/// 받은 영수증을 남겨 두는 기간(200을 받은 때부터).
pub const RECEIPT_KEEP_MS: i64 = 14 * 86_400_000;

/// 늦게 와서 거절된 일·되살린 뒤 안 되는 일을 다시 보내는 시간(약속 0-3).
pub const LATE_RETRY_MS: i64 = 2 * 3_600_000;

/// 다시 보내기 간격: 5분 → 10분 → 20분 → 20분…(`tries`는 지금까지 거절된 수).
pub fn retry_gap_ms(tries: u32) -> i64 {
    match tries {
        0 | 1 => 5 * 60_000,
        2 => 10 * 60_000,
        _ => 20 * 60_000,
    }
}

/// 일 종류의 화면 글(약속 1-2).
pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        "sell" => "판매(개통)",
        "customer_out" => "고객분출",
        "customer_back" => "되돌림",
        "send" => "보내기",
        "receive" => "받기",
        "receive_other" => "수령 변경",
        "take_over" => "이관",
        "revive" => "철회 재입고",
        "defect_on" => "불량",
        "defect_off" => "정상",
        "cancel_send" => "보내기 취소",
        "return" => "반품",
        "lost" => "분실",
        "cancel_out" => "나감 취소",
        "fix_place" => "위치 고치기",
        _ => "일",
    }
}

/// 펌프 한 번의 결과.
#[derive(Default, Debug, Serialize)]
pub struct Pump {
    pub sent: u32,
    pub received: u32,
    pub needs_fix: u32,
    pub left: u32,
}

/// '고칠 것 있음'의 단추.
#[derive(Deserialize, Debug, Clone)]
pub enum FixAction {
    Resend,
    ChoosePlace { place_id: i64, reason: String },
    DropBlocked { count_reason: Option<String> },
    AsMe,
    BackToDraft,
    Discard { confirms: u8 },
}

impl FixAction {
    fn name(&self) -> &'static str {
        match self {
            FixAction::Resend => "resend",
            FixAction::ChoosePlace { .. } => "choose_place",
            FixAction::DropBlocked { .. } => "drop_blocked",
            FixAction::AsMe => "as_me",
            FixAction::BackToDraft => "back_to_draft",
            FixAction::Discard { .. } => "discard",
        }
    }
}

/// 화면에 보일 단추들. [고치기](`back_to_draft`)는 서버가 이 묶음을 확실히 저장하지 않았을 때만이에요(설계 5-3):
/// 고칠 것 있음이고, 앞서 보낸 것이 서버에 갔을 수도 있는 표시(`maybe_saved`)가 없을 때. [버리기]는 늘 있어요.
pub fn actions_of(it: &Item) -> Vec<&'static str> {
    let mut out = Vec::new();
    if it.kind == RowKind::Action {
        // 일 줄(정해 둔 것): [안 되는 번호 빼고 다시 보내기] · [내 이름으로] · [위치 고르기] · [다시 보내기] · [버리기]. [고치기]는 없어요.
        match it.state {
            State::Received | State::Passed => return out,
            State::Sending => {}
            State::NeedsFix => {
                if let Some(f) = &it.fix {
                    match f.code.as_str() {
                        "action_blocked" if f.units.as_array().map(|a| !a.is_empty()).unwrap_or(false) => out.push("drop_blocked"),
                        "owner_changed" => out.push("as_me"),
                        "place_unmapped" => out.push("choose_place"),
                        "bad_request" if f.field.as_deref() == Some("place_id") => out.push("choose_place"),
                        _ => {}
                    }
                }
                out.push("resend");
            }
        }
        out.push("discard");
        return out;
    }
    match it.state {
        State::Received | State::Passed => return out,
        State::Sending => {}
        State::NeedsFix => {
            if let Some(f) = &it.fix {
                match f.code.as_str() {
                    "not_working" => out.push("resend"),
                    "place_unmapped" => out.push("choose_place"),
                    "bad_request" if f.field.as_deref() == Some("place_id") => out.push("choose_place"),
                    "batch_blocked" | "bad_number" | "bad_carrier" => out.push("drop_blocked"),
                    "owner_changed" => out.push("as_me"),
                    _ => {}
                }
            }
        }
    }
    if it.state == State::NeedsFix && !it.maybe_saved {
        out.push("back_to_draft");
    }
    out.push("discard");
    out
}

fn state_name(s: &State) -> &'static str {
    match s {
        State::Sending => "sending",
        State::NeedsFix => "needs_fix",
        State::Received => "received",
        State::Passed => "passed",
    }
}

pub(crate) fn fix_from(a: &crate::http::Answer, code: &str, message: &str) -> Fix {
    let e = a.json.as_ref().and_then(|j| j.get("error")).cloned().unwrap_or(Value::Null);
    Fix {
        code: code.to_string(),
        message: message.to_string(),
        units: e.get("units").cloned().unwrap_or(Value::Null),
        field: e.get("field").and_then(Value::as_str).map(str::to_string),
        store: e.get("store").and_then(Value::as_str).map(str::to_string),
        late: e.get("late").and_then(Value::as_bool).unwrap_or(false),
    }
}

/// 사람이 고친 번호의 (브랜드, 번호).
fn unit_key(u: &Value) -> (String, String) {
    (
        u.get("brand").and_then(Value::as_str).unwrap_or("").to_string(),
        u.get("number").and_then(Value::as_str).unwrap_or("").to_uppercase(),
    )
}

fn phone_key(p: &DraftPhone) -> (String, String) {
    (brand_code(&p.phone.brand).unwrap_or("").to_string(), p.phone.number.to_uppercase())
}

pub(crate) fn source_of(read: &str) -> &'static str {
    match read {
        "auto" => "자동",
        "photo" => "사진",
        "corrected" => "고침",
        _ => "직접",
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub enum State {
    #[default]
    Sending,
    NeedsFix,
    Received,
    /// 넘김: 되살린 뒤 다시 보낸 일이 끝내 안 됐어요. 서버의 `replay_failed`로 개통실이 봐요(약속 5-5).
    Passed,
}

/// 한 줄의 종류(약속 5-1). 0.1.0이 남긴 줄은 칸이 없어서 입고예요.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub enum RowKind {
    #[default]
    Batch,
    Action,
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
    /// 일이 늦게 와서 거절됐어요(`action_blocked`의 `late`).
    pub late: bool,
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
    /// 입고면 묶음 번호, 일이면 일 번호.
    pub batch_id: String,
    pub kind: RowKind,
    pub body: Value,
    /// 등록한 사람(이름, 세대 값).
    pub by: Option<(String, String)>,
    pub shared: bool,
    pub state: State,
    pub hold: Option<Hold>,
    pub fix: Option<Fix>,
    pub photos: Vec<HeldPhoto>,
    /// [등록] 때 사본을 만들지 못해 라벨 사진이 빠진 폰 수(찍은 번호만. 결과 글이 알려요).
    pub photos_lost: u32,
    pub answer: Option<Value>,
    pub created_at: i64,
    pub received_at: Option<i64>,
    pub photos_asked_at: Option<i64>,
    /// 펌프 밖에서 고칠 때마다 +1.
    pub rev: u64,
    /// [등록] 때의 초안 사본(사진은 `photos/<sha>.jpg`를 가리켜요).
    pub draft: Option<Draft>,
    /// 서버가 이미 저장했을 수도 있어요: `POST batches`를 내보내기 전에 켜고, 서버가 이 묶음을 거절하면(그 답이 곧
    /// 저장하지 않았다는 증거예요. 저장했다면 처음 결과를 줬을 거예요) 꺼요. 로그인 기다림·업데이트 기다림은 그대로 둬요.
    pub maybe_saved: bool,
    /// 이 때(폰 시각) 전에는 보내지 않아요(늦은 거절·되살린 뒤 다시 보내기의 간격).
    pub next_at: i64,
    /// 늦은 거절·되살린 뒤 거절이 온 수.
    pub tries: u32,
    /// 되살린 뒤 다시 보내기를 그만두는 때(처음 거절 + 2시간).
    pub retry_until: Option<i64>,
    /// 넘긴 때(이때부터 14일 뒤 지워요).
    pub passed_at: Option<i64>,
    /// 일 줄: 번호 → `모델명 색상`(카톡에만 써요. 서버로 보내지 않아요).
    pub names: BTreeMap<String, String>,
}

/// 일 줄의 모델 요약(번호 차례로 처음 나온 이름부터): `"갤럭시 A17 블랙 2 · 아이폰 16 1"`. 이름을 모르면 `""`.
pub fn models_of(it: &Item) -> String {
    let mut counts: Vec<(String, usize)> = Vec::new();
    let units = it.body.get("units").and_then(Value::as_array).cloned().unwrap_or_default();
    for u in &units {
        let Some(name) = u.get("number").and_then(Value::as_str).and_then(|n| it.names.get(n)) else { continue };
        match counts.iter_mut().find(|(k, _)| k == name) {
            Some((_, c)) => *c += 1,
            None => counts.push((name.clone(), 1)),
        }
    }
    counts.iter().map(|(k, c)| format!("{k} {c}")).collect::<Vec<_>>().join(" · ")
}

/// 본문 `units`의 (브랜드, 대문자 번호).
pub fn row_numbers(it: &Item) -> Vec<(String, String)> {
    it.body.get("units").and_then(Value::as_array).map(|a| a.iter().map(unit_key).collect()).unwrap_or_default()
}

/// 일 줄이 앞의 줄을 기다리나: 앞에서 받음·넘김이 아닌 줄(입고 줄 포함)과 번호가 하나라도 겹치면(약속 5-2).
pub fn waits_behind(it: &Item, earlier: &[Item]) -> bool {
    if it.kind != RowKind::Action {
        return false;
    }
    let mine = row_numbers(it);
    earlier.iter().filter(|e| e.batch_id != it.batch_id && !matches!(e.state, State::Received | State::Passed)).any(|e| {
        row_numbers(e).iter().any(|n| mine.contains(n))
    })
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

    /// 지금 로그인한 사람(이름, 세대 값).
    fn current_person(&self) -> Option<(String, String)> {
        let me = self.store().local().me?;
        let p = me.get("person")?;
        Some((p.get("name")?.as_str()?.to_string(), p.get("gen").and_then(Value::as_str).unwrap_or("").to_string()))
    }

    /// 묶음 하나를 한 번 보내요(통신하는 동안 파일 잠금을 잡지 않아요). 등록한 사람의 열쇠로만 보내요.
    pub fn send_one(&self, batch_id: &str) -> Sort {
        let Some(it) = self.item(batch_id) else { return Sort::Sending };
        if it.state == State::Received {
            return Sort::Received;
        }
        let Some(key) = self.item_key(&it) else {
            let hold = if it.shared { Hold::BatchLogin } else { Hold::Login };
            self.write_if_same_rev(batch_id, it.rev, |x| x.hold = Some(hold));
            return Sort::Sending;
        };
        if !it.shared {
            if let (Some(now), Some(by)) = (self.current_person(), it.by.as_ref()) {
                if &now != by {
                    let message = if it.kind == RowKind::Action {
                        format!("{} 님이 한 일이에요. 내 이름으로 보내거나 버려 주세요", by.0)
                    } else {
                        format!("{} 님이 [등록]한 입고예요. 실물을 보고 내 이름으로 [등록]하거나 버려 주세요", by.0)
                    };
                    let fix = Fix { code: "owner_changed".into(), message: message.clone(), ..Fix::default() };
                    self.write_if_same_rev(batch_id, it.rev, |x| {
                        x.state = State::NeedsFix;
                        x.fix = Some(fix);
                    });
                    return Sort::NeedsFix { code: "owner_changed".into(), message };
                }
            }
        }
        // 내보내기 전에 '서버에 갔을 수도 있음'을 먼저 적어요. 못 적으면 보내지 않아요.
        if !it.maybe_saved && self.write_if_same_rev(batch_id, it.rev, |x| x.maybe_saved = true).is_none() {
            return Sort::Sending;
        }
        let (path, action) = match it.kind {
            RowKind::Batch => ("/api/v1/batches", false),
            RowKind::Action => ("/api/v1/actions", true),
        };
        let a = self.post(path, Some(&key), &it.body, false);
        let sort = if action { sort_action(&a, batch_id) } else { sort_batch(&a, batch_id) };
        // 늦게 와서 거절된 일: 만든 때 + 2시간까지는 '고칠 것 있음'으로 가지 않고 간격을 두고 다시 보내요(약속 5-3).
        if action && blocked_late(&a) && self.now_ms() < it.created_at + LATE_RETRY_MS {
            let (code, message) = match &sort {
                Sort::NeedsFix { code, message } => (code.clone(), message.clone()),
                _ => ("action_blocked".to_string(), String::new()),
            };
            let fix = fix_from(&a, &code, &message);
            let now = self.now_ms();
            self.write_if_same_rev(batch_id, it.rev, |x| {
                x.tries += 1;
                x.next_at = now + retry_gap_ms(x.tries);
                x.fix = Some(fix);
                x.maybe_saved = false;
            });
            return Sort::Sending;
        }
        match &sort {
            Sort::Received => {
                let answer = Value::Object(a.json.clone().unwrap_or_default());
                self.write_if_same_rev(batch_id, it.rev, |x| self.mark_received(x, &answer));
            }
            Sort::Sending => {}
            Sort::NeedsFix { code, message } => match special(code) {
                // 업데이트 표시는 observe가 적어요. 묶음은 그대로 둬요.
                Special::TooOld => {}
                Special::Login => {
                    let hold = if it.shared { Hold::BatchLogin } else { Hold::Login };
                    self.write_if_same_rev(batch_id, it.rev, |x| x.hold = Some(hold));
                }
                _ => {
                    let fix = fix_from(&a, code, message);
                    self.write_if_same_rev(batch_id, it.rev, |x| {
                        x.state = State::NeedsFix;
                        x.fix = Some(fix);
                        x.maybe_saved = false;
                    });
                }
            },
        }
        sort
    }

    /// 보내기 펌프: 보내는 중이고 기다리는 것이 없는 묶음을 차례로 보내고, 14일 지난 영수증을 지워요.
    /// 다른 펌프·[등록]·고치기가 잠금을 잡고 있으면 바로 돌아가요.
    pub fn pump(&self) -> Pump {
        let Some(_g) = self.try_pump_lock() else { return Pump::default() };
        self.set_pump_left(false);
        let mut p = Pump::default();
        for it in self.items() {
            if self.store().local().update_needed.as_deref() == Some(APP_VERSION) {
                break;
            }
            if it.state != State::Sending || it.hold.is_some() {
                continue;
            }
            if it.next_at > self.now_ms() || self.is_behind(&it) {
                continue;
            }
            // 펌프 잠금을 기다리는 쪽이 있으면 줄 사이에서 비켜 줘요(줄마다 기한을 다 기다리게 돼요). 하나는 꼭 보내고, 남은 줄은 다음
            // 펌프가 차례대로 보내요.
            if p.sent > 0 && self.pump_waited() {
                break;
            }
            p.sent += 1;
            match self.send_one(&it.batch_id) {
                Sort::Received => p.received += 1,
                Sort::NeedsFix { .. } => {
                    if self.item(&it.batch_id).map(|x| x.state == State::NeedsFix).unwrap_or(false) {
                        p.needs_fix += 1;
                    }
                }
                Sort::Sending => {}
            }
        }
        if self.store().local().update_needed.as_deref() != Some(APP_VERSION) {
            self.run_jobs();
        }
        if self.store().local().update_needed.as_deref() != Some(APP_VERSION) {
            for it in self.items() {
                if it.state == State::Received && it.photos.iter().any(|p| !p.done) && self.photos_step(&it.batch_id) {
                    break;
                }
            }
        }
        self.drop_old_photos();
        let now = self.now_ms();
        for it in self.items() {
            let ended = match it.state {
                State::Received => it.received_at,
                State::Passed => it.passed_at,
                _ => None,
            };
            if ended.map(|r| now - r >= RECEIPT_KEEP_MS).unwrap_or(false) {
                let _ = self.store().remove(&item_name(&it.batch_id));
                let shas: Vec<String> = it.photos.iter().map(|p| p.sha256.clone()).collect();
                self.drop_orphan_photos(&shas);
            }
        }
        self.prune_batch_keys();
        p.left = self.items().iter().filter(|i| i.state == State::Sending).count() as u32;
        p
    }

    /// 일 줄이 앞의 줄을 기다리나(앞 줄 상태는 새로 읽어요).
    pub(crate) fn is_behind(&self, it: &Item) -> bool {
        if it.kind != RowKind::Action {
            return false;
        }
        let earlier: Vec<Item> = self.items().into_iter().take_while(|x| x.batch_id != it.batch_id).collect();
        waits_behind(it, &earlier)
    }

    /// 로그인이 되면 그 열쇠로 풀리는 기다림을 지워요(기기 열쇠 → `Login`, 그 묶음의 열쇠 → `BatchLogin`).
    pub(crate) fn release_holds(&self, batch: Option<&str>) {
        for it in self.items() {
            let release = match (batch, &it.hold) {
                (Some(b), Some(Hold::BatchLogin)) => it.batch_id == b,
                (None, Some(Hold::Login)) => !it.shared,
                _ => false,
            };
            if release {
                let _ = self.update_item(&it.batch_id, |x| x.hold = None);
            }
        }
    }

    /// 폰이 [공용 폰으로] 바뀌거나 [해제]돼 한 사람의 폰이 됐으면, 안 끝난 줄도 지금 폰에 맞는 열쇠로 보내게 해요(공용 폰은 그 줄의
    /// 이름·비밀번호, 개인 폰은 기기 열쇠). 그대로 두면 [로그인]을 해도 줄이 보는 열쇠가 생기지 않아요. 등록한 사람과 내용은 그대로라서,
    /// 다른 사람의 폰이 됐으면 보내지 않고 물어요(`owner_changed`). 그렇게 묻던 줄은 공용 폰이 되면 다시 보내는 중이에요: 공용 폰의 기기에는
    /// 사람이 없어서 [내 이름으로]가 늘 막혀요. `rev`가 올라가서 보내던 중이던 답은 안 적히고, 같은 번호로 다시 보내면 서버가 처음 결과를 줘요.
    pub(crate) fn align_rows(&self, shared: bool, has_person: bool) {
        let open = |x: &Item| matches!(x.state, State::Sending | State::NeedsFix) && x.shared != shared;
        let keys = self.store().keys().batch;
        for it in self.items().iter().filter(|it| open(it)) {
            let _ = self.update_item(&it.batch_id, |x| {
                if !open(x) {
                    return;
                }
                x.shared = shared;
                if shared && x.fix.as_ref().is_some_and(|f| f.code == "owner_changed") {
                    x.state = State::Sending;
                    x.fix = None;
                    x.next_at = 0;
                }
                x.hold = match x.state {
                    State::Sending if shared && !keys.contains_key(&x.batch_id) => Some(Hold::BatchLogin),
                    State::Sending if !shared && !has_person => Some(Hold::Login),
                    _ => None,
                };
            });
        }
    }

    /// 화면용 보내기 대기 목록.
    pub fn outbox_view(&self) -> Vec<Value> {
        self.items().iter().map(|it| self.row_view(it)).collect()
    }

    /// 보내기 대기의 한 줄(화면용).
    pub fn row_view(&self, it: &Item) -> Value {
        let lists = self.store().local().lists;
        let named = |key: &str, idk: &str, id: Option<i64>| -> Option<String> {
            let id = id?;
            lists.as_ref()?.get(key)?.as_array()?.iter().find(|s| s[idk].as_i64() == Some(id))?["name"].as_str().map(str::to_string)
        };
        let supplier_of = |id: Option<i64>| named("suppliers", "supplier_id", id);
        let now = self.now_ms();
        let action = it.kind == RowKind::Action;
        let kind = it.body.get("kind").and_then(Value::as_str).unwrap_or("");
        let count = it.body.get("units").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
        let title = action.then(|| {
            if kind == "send" {
                let to = named("places", "place_id", it.body.get("to_place_id").and_then(Value::as_i64)).unwrap_or_else(|| "받을 곳".into());
                format!("보내기 {count}대 → {to}")
            } else {
                format!("{} {count}대", kind_label(kind))
            }
        });
        let sending = it.state == State::Sending;
        let supplier = it
            .body
            .get("supplier_name")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| supplier_of(it.body.get("supplier_id").and_then(Value::as_i64)));
        json!({
            "batch_id": it.batch_id,
            "kind": if action { "action" } else { "batch" },
            "action": action.then_some(kind),
            "title": title,
            "retrying": sending && it.next_at > now,
            "behind": sending && self.is_behind(it),
            "late": it.fix.as_ref().map(|f| f.late).unwrap_or(false),
            "state": state_name(&it.state),
            "hold": it.hold.as_ref().map(|h| match h { Hold::Login => "login", Hold::BatchLogin => "batch_login" }),
            "fix": it.fix,
            "actions": actions_of(it),
            // [버리기]를 물을 때 '서버에 이미 갔을 수도 있어요'를 붙여요.
            "maybe_on_pc": it.state == State::Sending || it.maybe_saved,
            "units": it.body.get("units").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0),
            "photos_lost": it.photos_lost,
            "supplier": supplier,
            "registered_at": it.body.get("registered_at"),
            // 화면 U4: 그 줄의 때(입고는 등록한 때, 일은 처리한 때)와 모델 요약.
            "at": it.body.get(if action { "done_at" } else { "registered_at" }).and_then(Value::as_i64),
            "models": models_of(it),
            "received_at": it.received_at,
            "by": it.by.as_ref().map(|b| b.0.clone()),
            "answer": it.answer.as_ref().map(|a| json!({
                "registered_label": a.get("registered_label"),
                "registered_at": a.get("registered_at"),
                "place": a.get("place"),
                "flags": a.get("flags"),
                "done_label": a.get("done_label"),
                "done_at": a.get("done_at"),
                "to_place": a.get("to_place"),
                "move_id": a.get("move_id"),
            })),
        })
    }

    /// 사진이 다른 묶음·초안에 안 쓰이면 지워요([등록]이 저장하는 중이면 끝난 뒤에 봐요).
    fn drop_orphan_photos(&self, shas: &[String]) {
        for sha in shas {
            let _g = self.intake_lock();
            if !self.photo_in_use(sha, None) {
                self.store().drop_photo(sha);
            }
        }
    }

    /// '고칠 것 있음'의 단추(펌프 잠금을 기다려 잡아요). 고친 뒤 한 번 보내 봐요([버리기]·[초안으로 되돌리기] 빼고).
    pub fn fix(&self, batch_id: &str, action: FixAction) -> Result<(), Shown> {
        let _g = self.pump_lock();
        let Some(it) = self.item(batch_id) else { return Err(Shown::new("not_found", "그 일이 없어요(이미 처리됐어요)")) };
        if !actions_of(&it).contains(&action.name()) {
            return Err(Shown::new("bad_request", "지금은 그 단추를 쓸 수 없어요"));
        }
        let store_err = |_| Shown::new("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요");
        match action {
            FixAction::Resend => {
                self.update_item(batch_id, |x| {
                    x.state = State::Sending;
                    x.fix = None;
                    x.next_at = 0;
                })
                .map_err(store_err)?;
            }
            FixAction::ChoosePlace { place_id, reason } => {
                let Some(reason) = clean_text(&reason, TEXT_MAX) else {
                    return Err(Shown::new("place_reason", "매장이 다른 사유를 넣어 주세요"));
                };
                self.update_item(batch_id, |x| {
                    x.body["place_id"] = json!(place_id);
                    x.body["place_reason"] = json!(reason);
                    if let Some(d) = x.draft.as_mut() {
                        d.place_id = Some(place_id);
                        d.place_reason = Some(reason.clone());
                    }
                    x.state = State::Sending;
                    x.fix = None;
                })
                .map_err(store_err)?;
            }
            FixAction::DropBlocked { .. } if it.kind == RowKind::Action => {
                // 일: 안 되는 번호만 빼고 같은 action_id로 다시 보내요(거절된 일은 서버에 남지 않아요, 약속 5-3).
                let listed: Vec<(String, String)> =
                    it.fix.as_ref().and_then(|f| f.units.as_array()).map(|a| a.iter().map(unit_key).collect()).unwrap_or_default();
                let units: Vec<Value> = it.body.get("units").and_then(Value::as_array).cloned().unwrap_or_default();
                let kept: Vec<Value> = units.into_iter().filter(|u| !listed.contains(&unit_key(u))).collect();
                if kept.is_empty() {
                    return Err(Shown::new("all_blocked", "안 되는 번호를 빼면 남는 폰이 없어요. 이 일은 [버리기] 해 주세요"));
                }
                self.update_item(batch_id, |x| {
                    x.body["units"] = Value::Array(kept);
                    x.state = State::Sending;
                    x.fix = None;
                    x.next_at = 0;
                })
                .map_err(store_err)?;
            }
            FixAction::DropBlocked { count_reason } => {
                let fix = it.fix.clone().unwrap_or_default();
                let listed: Vec<(String, String)> =
                    fix.units.as_array().map(|a| a.iter().map(unit_key).collect()).unwrap_or_default();
                let carrier_only = fix.code == "bad_carrier";
                let units: Vec<Value> = it.body.get("units").and_then(Value::as_array).cloned().unwrap_or_default();
                let kept: Vec<Value> = units
                    .into_iter()
                    .filter_map(|mut u| {
                        if !listed.contains(&unit_key(&u)) {
                            Some(u)
                        } else if carrier_only {
                            u["carrier"] = json!("unknown");
                            Some(u)
                        } else {
                            None
                        }
                    })
                    .collect();
                if kept.is_empty() {
                    return Err(Shown::new(
                        "all_blocked",
                        "막힌 번호를 빼면 남는 폰이 없어요. 이 입고는 [버리기] 해 주세요",
                    ));
                }
                let declared = it.body.get("declared_count").and_then(Value::as_u64).unwrap_or(0) as usize;
                let reason = count_reason
                    .as_deref()
                    .and_then(|r| clean_text(r, TEXT_MAX))
                    .or_else(|| it.body.get("count_reason").and_then(Value::as_str).map(str::to_string));
                if kept.len() != declared && reason.is_none() {
                    return Err(Shown::new("count_reason", "찍은 대수와 넣은 대수가 달라요. 사유를 넣어 주세요"));
                }
                let keep_shas: Vec<String> = kept
                    .iter()
                    .flat_map(|u| u.get("photos").and_then(Value::as_array).cloned().unwrap_or_default())
                    .filter_map(|p| p.get("sha256").and_then(Value::as_str).map(str::to_string))
                    .collect();
                self.update_item(batch_id, |x| {
                    x.body["units"] = Value::Array(kept);
                    x.body["count_reason"] = json!(reason);
                    x.photos.retain(|p| keep_shas.contains(&p.sha256));
                    if let Some(d) = x.draft.as_mut() {
                        if carrier_only {
                            for p in &mut d.phones {
                                if listed.contains(&phone_key(p)) {
                                    p.carrier = "unknown".into();
                                }
                            }
                        } else {
                            d.phones.retain(|p| !listed.contains(&phone_key(p)));
                        }
                        d.count_reason = reason.clone();
                    }
                    x.state = State::Sending;
                    x.fix = None;
                })
                .map_err(store_err)?;
            }
            FixAction::AsMe => {
                let Some(me) = self.current_person() else {
                    return Err(Shown::new("no_person", "이름·비밀번호를 넣어 주세요"));
                };
                self.update_item(batch_id, |x| {
                    x.by = Some(me);
                    x.state = State::Sending;
                    x.fix = None;
                    x.next_at = 0;
                })
                .map_err(store_err)?;
            }
            FixAction::BackToDraft => {
                // 초안을 쓰고 줄을 지울 때까지 [등록]의 저장이 끼어들지 못하게 해요(그 초안을 또 옮기면 둘 다 사라져요).
                let _i = self.intake_lock();
                // 빈 초안은 첫 화면에도 안 보여요: 막으면 무엇을 버려야 하는지 알 수 없어요.
                if self.draft().is_some_and(|d| !d.is_blank()) {
                    return Err(Shown::new("draft_exists", "만들던 입고를 먼저 [등록]하거나 버려 주세요"));
                }
                let mut d = it.draft.clone().unwrap_or_else(|| self.draft_from_body(&it));
                d.scanning = false;
                // 사진 종류가 없는 예전 초안 사본(이번 판 전에 [등록]한 묶음)도 묶음이 들고 있는 사진 종류로 채워요(marked가 label로 바뀌지 않게).
                for h in &it.photos {
                    d.photo_kinds.entry(h.sha256.clone()).or_insert_with(|| h.kind.clone());
                }
                // 7일 정리로 지운 사진 파일은 없는 것으로 해요.
                for p in &mut d.phones {
                    if p.phone.photo.as_deref().map(|f| !std::path::Path::new(f).exists()).unwrap_or(false) {
                        p.phone.photo = None;
                    }
                }
                self.store().write("draft.json", &d).map_err(store_err)?;
                self.store().remove(&item_name(batch_id)).map_err(store_err)?;
                return Ok(());
            }
            FixAction::Discard { confirms } => {
                if confirms < 2 {
                    return Err(Shown::new("confirm_needed", "한 번 더 눌러야 버려요"));
                }
                self.store().remove(&item_name(batch_id)).map_err(store_err)?;
                let shas: Vec<String> = it.photos.iter().map(|p| p.sha256.clone()).collect();
                self.drop_orphan_photos(&shas);
                return Ok(());
            }
        }
        // 일 줄은 앞의 같은 번호 줄이 끝날 때까지 펌프가 보내요(약속 5-2).
        if let Some(cur) = self.item(batch_id) {
            if !self.is_behind(&cur) {
                self.send_one(batch_id);
            }
        }
        Ok(())
    }

    /// 초안 사본이 없는 예전 묶음: 본문으로 초안을 다시 만들어요.
    fn draft_from_body(&self, it: &Item) -> Draft {
        let b = &it.body;
        let s = |k: &str| b.get(k).and_then(Value::as_str).map(str::to_string);
        let phones = b
            .get("units")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
            .iter()
            .map(|u| {
                let us = |k: &str| u.get(k).and_then(Value::as_str).map(str::to_string);
                let brand = if us("brand").as_deref() == Some("apple") { "아이폰" } else { "갤럭시" };
                let photo = u
                    .get("photos")
                    .and_then(Value::as_array)
                    .and_then(|a| a.first())
                    .and_then(|p| p.get("sha256"))
                    .and_then(Value::as_str)
                    .map(|sha| self.store().photo_path(sha).to_string_lossy().into_owned());
                let shown = u.get("app_model").filter(|m| m.is_object()).map(|m| AppModel {
                    model: m.get("model").and_then(Value::as_str).unwrap_or("").into(),
                    colour: m.get("colour").and_then(Value::as_str).unwrap_or("").into(),
                    capacity: m.get("capacity").and_then(Value::as_str).unwrap_or("").into(),
                    from: us("name_from"),
                });
                DraftPhone {
                    phone: ScanPhone {
                        brand: brand.into(),
                        number: us("number").unwrap_or_default(),
                        source: source_of(us("read").as_deref().unwrap_or("")).into(),
                        original: us("original_number"),
                        raw: us("raw"),
                        format: us("format"),
                        photo,
                        code: us("code"),
                        gtin: us("gtin"),
                        doubt: u.get("gtin_doubt").and_then(Value::as_bool),
                        label: us("label_key").map(|k| ScanLabel { key: Some(k), ..ScanLabel::default() }),
                        code_one_colour: u.get("code_one_colour").and_then(Value::as_bool),
                        ..ScanPhone::default()
                    },
                    carrier: us("carrier").unwrap_or_else(|| "unknown".into()),
                    defect: u.get("defect").and_then(Value::as_bool).unwrap_or(false),
                    retyped: None,
                    shown,
                    carrier_by: None,
                }
            })
            .collect();
        Draft {
            batch_id: it.batch_id.clone(),
            supplier_id: b.get("supplier_id").and_then(Value::as_i64),
            supplier_name: s("supplier_name"),
            receive_method: s("receive_method").unwrap_or_else(|| "parcel".into()),
            tracking_no: s("tracking_no"),
            declared_count: b.get("declared_count").and_then(Value::as_u64).map(|n| n as u32),
            count_reason: s("count_reason"),
            note: s("note"),
            place_id: b.get("place_id").and_then(Value::as_i64),
            place_reason: s("place_reason"),
            carrier: "unknown".into(),
            phones,
            created_at: it.created_at,
            ..Draft::default()
        }
    }
}
