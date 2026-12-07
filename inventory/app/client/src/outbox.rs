//! 보내기 대기: 묶음 하나가 `outbox/<batch_id>.json` 하나예요.
//! 펌프 밖에서 고칠 때마다 `rev`를 올리고, 펌프는 보낼 때의 `rev`가 그대로일 때만 답을 적어요.

use crate::draft::{AppModel, Draft, DraftPhone};
use crate::http::{sort_batch, special, Key, Shown, Sort, Special};
use crate::scan::{brand_code, ScanLabel, ScanPhone};
use crate::session::AppCore;
use crate::text::{clean_text, TEXT_MAX};
use crate::APP_VERSION;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io;

/// 받은 영수증을 남겨 두는 기간(200을 받은 때부터).
pub const RECEIPT_KEEP_MS: i64 = 14 * 86_400_000;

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
    match it.state {
        State::Received => return out,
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
    /// 서버가 이미 저장했을 수도 있어요: `POST batches`를 내보내기 전에 켜고, 서버가 이 묶음을 거절하면(그 답이 곧
    /// 저장하지 않았다는 증거예요. 저장했다면 처음 결과를 줬을 거예요) 꺼요. 로그인 기다림·업데이트 기다림은 그대로 둬요.
    pub maybe_saved: bool,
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
                    let message = format!("{} 님이 [등록]한 입고예요. 실물을 보고 내 이름으로 [등록]하거나 버려 주세요", by.0);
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
        let a = self.post("/api/v1/batches", Some(&key), &it.body, false);
        let sort = sort_batch(&a, batch_id);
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
        let mut p = Pump::default();
        for it in self.items() {
            if self.store().local().update_needed.as_deref() == Some(APP_VERSION) {
                break;
            }
            if it.state != State::Sending || it.hold.is_some() {
                continue;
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
                if it.state == State::Received && it.photos.iter().any(|p| !p.done) {
                    self.photos_step(&it.batch_id);
                }
            }
        }
        self.drop_old_photos();
        let now = self.now_ms();
        for it in self.items() {
            if it.state == State::Received && it.received_at.map(|r| now - r >= RECEIPT_KEEP_MS).unwrap_or(false) {
                let _ = self.store().remove(&item_name(&it.batch_id));
                let shas: Vec<String> = it.photos.iter().map(|p| p.sha256.clone()).collect();
                self.drop_orphan_photos(&shas);
            }
        }
        p.left = self.items().iter().filter(|i| i.state == State::Sending).count() as u32;
        p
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

    /// 화면용 보내기 대기 목록.
    pub fn outbox_view(&self) -> Vec<Value> {
        let lists = self.store().local().lists;
        let supplier_of = |id: Option<i64>| -> Option<String> {
            let id = id?;
            lists.as_ref()?.get("suppliers")?.as_array()?.iter().find(|s| s["supplier_id"].as_i64() == Some(id))?["name"]
                .as_str()
                .map(str::to_string)
        };
        self.items()
            .iter()
            .map(|it| {
                let supplier = it
                    .body
                    .get("supplier_name")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or_else(|| supplier_of(it.body.get("supplier_id").and_then(Value::as_i64)));
                json!({
                    "batch_id": it.batch_id,
                    "state": state_name(&it.state),
                    "hold": it.hold.as_ref().map(|h| match h { Hold::Login => "login", Hold::BatchLogin => "batch_login" }),
                    "fix": it.fix,
                    "actions": actions_of(it),
                    // [버리기]를 물을 때 '서버에 이미 갔을 수도 있어요'를 붙여요.
                    "maybe_on_pc": it.state == State::Sending || it.maybe_saved,
                    "units": it.body.get("units").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0),
                    "supplier": supplier,
                    "registered_at": it.body.get("registered_at"),
                    "received_at": it.received_at,
                    "by": it.by.as_ref().map(|b| b.0.clone()),
                    "answer": it.answer.as_ref().map(|a| json!({
                        "registered_label": a.get("registered_label"),
                        "registered_at": a.get("registered_at"),
                        "place": a.get("place"),
                        "flags": a.get("flags"),
                    })),
                })
            })
            .collect()
    }

    /// 사진이 다른 묶음·초안에 안 쓰이면 지워요.
    fn drop_orphan_photos(&self, shas: &[String]) {
        for sha in shas {
            if !self.photo_in_use(sha, None) {
                self.store().drop_photo(sha);
            }
        }
    }

    /// '고칠 것 있음'의 단추(펌프 잠금을 기다려 잡아요). 고친 뒤 한 번 보내 봐요([버리기]·[초안으로 되돌리기] 빼고).
    pub fn fix(&self, batch_id: &str, action: FixAction) -> Result<(), Shown> {
        let _g = self.pump_lock();
        let Some(it) = self.item(batch_id) else { return Err(Shown::new("not_found", "그 입고가 없어요")) };
        if !actions_of(&it).contains(&action.name()) {
            return Err(Shown::new("bad_request", "이 입고에는 그 단추가 없어요"));
        }
        let store_err = |_| Shown::new("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요");
        match action {
            FixAction::Resend => {
                self.update_item(batch_id, |x| {
                    x.state = State::Sending;
                    x.fix = None;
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
                })
                .map_err(store_err)?;
            }
            FixAction::BackToDraft => {
                if self.draft().is_some() {
                    return Err(Shown::new("draft_exists", "만들던 입고를 먼저 [등록]하거나 버려 주세요"));
                }
                let mut d = it.draft.clone().unwrap_or_else(|| self.draft_from_body(&it));
                d.scanning = false;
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
        self.send_one(batch_id);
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
