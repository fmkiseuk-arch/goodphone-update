//! 미리 검사(`check`)와 [등록] → 보내기 대기. [등록]의 저장은 `intake_lock`으로 하나씩 하고(두 번 눌러도 하나), 보내기만 펌프 잠금을
//! 기다려요: 펌프가 앞 입고의 사진을 올리는 중이어도 입고는 바로 보내기 대기에 남아요(설계 5-1).

use crate::draft::{unit_of, Draft, DraftPhone};
use crate::http::{shown, Shown};
use crate::outbox::{item_name, HeldPhoto, Item, State};
use crate::scan::{photo_kind, read_code, PASTED};
use crate::session::{kst_date, AppCore, Me, Work};
use crate::text::{clean_text, normalize_number, NAME_MAX, TEXT_MAX, TRACKING_MAX};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

/// 한 묶음의 가장 많은 대수(약속 0-5).
pub const UNITS_MAX: usize = 500;

/// [등록]이 저장한 뒤 보낼 차례(펌프 잠금)를 기다리는 시간. 바로 포기하지 않는 까닭: 받은 답의 화면에만 [카톡으로 보내기]가 있어요.
const SEND_WAIT: Duration = Duration::from_secs(10);

/// 앱이 [등록] 전에 막은 까닭.
#[derive(Debug, Serialize)]
pub struct Refused {
    pub code: String,
    pub message: String,
    pub numbers: Vec<String>,
}

fn refuse(code: &str, message: &str) -> Refused {
    Refused { code: code.into(), message: message.into(), numbers: Vec::new() }
}

const WARN_CLOCK_IN: &str = "출근을 찍었는지 확인해 주세요";

const STORAGE: &str = "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요";

/// 라벨 사진이 없는 손으로 넣은 번호: 같은 번호를 사진과 같이 한 번 더 넣으면 그 사진이 붙어요(`Draft::attach`).
const MANUAL_PHOTO: &str = "손으로 넣은 번호는 라벨 사진이 있어야 해요. [← 2/3으로] → [더 찍기] → 라벨을 네모에 맞추고 [직접 넣기]로 같은 번호를 한 번 더 넣어 주세요";

/// 한 번 더 넣기와 라벨 사진이 있어야 하는 폰(손으로 친 번호). 붙여 넣은 번호는 보낸 쪽의 글이라 잘못 칠 일이 없어요.
fn is_manual(source: &str) -> bool {
    source != PASTED && matches!(read_code(source), Some("manual") | Some("corrected") | None)
}

impl AppCore {
    /// 미리 검사(약속 2-4). 실패해도 [등록]은 막지 않아요.
    pub fn check(&self) -> Result<Value, Shown> {
        let Some(d) = self.draft() else { return Err(Shown::new("empty", "찍은 폰이 없어요")) };
        let Some(key) = self.key_for(Some(&d.batch_id)) else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        let units: Vec<Value> = d.phones.iter().map(|p| unit_of(p, Vec::new())).collect();
        let a = self.post("/api/v1/check", Some(&key), &json!({"batch_id": d.batch_id, "units": units}), false);
        if a.ok() {
            Ok(Value::Object(a.json.unwrap_or_default()))
        } else {
            Err(shown(&a))
        }
    }

    /// 오늘의 근무(오늘 받은 `work_day`, 없으면 그 `me`의 `work`).
    fn today_work(&self, me: &Me) -> Option<Work> {
        let today = kst_date(self.server_now_ms());
        match self.store().local().work_day {
            Some((day, w)) if day == today => serde_json::from_value(w).ok(),
            _ => me.work.clone(),
        }
    }

    /// 폰 한 대의 라벨 사진 `(경로, 종류, 사본의 sha)`. 찍은 사진(`label-`·`marked-`)은 아직 사본이 없어요(sha 없음).
    /// [고치기 → 초안으로]가 되돌린 초안의 사진은 처음 [등록]이 만든 사본(`photos/<sha>.jpg`)이에요: 그 sha와 처음 종류를 써요
    /// (2차 점검 SCAN-2: 사본 이름은 `label-`로 시작하지 않아서 사진이 빠지고, 손으로 넣은 폰은 등록이 막혔어요).
    fn photo_of<'a>(&self, d: &Draft, p: &'a DraftPhone) -> Option<(&'a str, String, Option<String>)> {
        let path = p.phone.photo.as_deref()?;
        if let Some(kind) = photo_kind(path) {
            return Some((path, kind.to_string(), None));
        }
        let sha = Path::new(path).file_stem()?.to_str()?;
        let is_sha = sha.len() == 64 && sha.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        if !is_sha || self.store().photo_path(sha) != Path::new(path) {
            return None;
        }
        let kind = if d.photo_kinds.get(sha).map(String::as_str) == Some("marked") { "marked" } else { "label" };
        Some((path, kind.to_string(), Some(sha.to_string())))
    }

    /// [등록]: 막을 것을 보고 → 사진 사본 → 보내기 대기에 저장 → 초안 지우기 → 한 번 보내 봐요.
    /// 보낼 차례가 `SEND_WAIT` 안에 오지 않으면 보내는 중인 줄을 그대로 돌려줘요(다음 펌프가 남은 사진보다 먼저 보내요).
    pub fn register(&self, retyped: &BTreeMap<String, String>) -> Result<Item, Refused> {
        let item = self.register_save(retyped)?;
        if let Some(_g) = self.pump_lock_within(SEND_WAIT) {
            // 기다리는 동안 펌프가 먼저 보냈으면(받음·고칠 것 있음·로그인 기다림) 또 보내지 않아요.
            if self.item(&item.batch_id).map(|x| x.state == State::Sending && x.hold.is_none()).unwrap_or(false) {
                self.send_one(&item.batch_id);
            }
        }
        Ok(self.item(&item.batch_id).unwrap_or(item))
    }

    /// [등록]의 저장까지(통신하지 않아요). 초안을 읽고 보내기 대기에 옮길 때까지 `intake_lock`을 잡아서, 두 번 눌러도 둘째는
    /// 초안이 없어요(`empty`). 줄을 먼저 저장하고 초안을 지워서, 그 사이에 앱이 꺼져도 입고는 보내기 대기에 남아요.
    fn register_save(&self, retyped: &BTreeMap<String, String>) -> Result<Item, Refused> {
        let _g = self.intake_lock();
        let d = match self.draft() {
            Some(d) if !d.phones.is_empty() => d,
            _ => return Err(refuse("empty", "찍은 폰이 없어요")),
        };
        if d.phones.len() > UNITS_MAX {
            return Err(refuse("too_many", "한 묶음은 500대까지예요. 나눠서 등록해 주세요"));
        }
        let manual: Vec<&crate::draft::DraftPhone> = d.phones.iter().filter(|p| is_manual(&p.phone.source)).collect();
        let not_retyped: Vec<String> = manual
            .iter()
            .filter(|p| {
                let typed = retyped.get(&p.phone.number).or(p.retyped.as_ref());
                typed.map(|t| normalize_number(t)) != Some(p.phone.number.to_uppercase())
            })
            .map(|p| p.phone.number.clone())
            .collect();
        if !not_retyped.is_empty() {
            return Err(Refused { numbers: not_retyped, ..refuse("manual_retype", "손으로 넣은 번호를 한 번 더 넣어 주세요") });
        }
        let no_photo: Vec<String> = manual
            .iter()
            .filter(|p| match self.photo_of(&d, p) {
                Some((path, _, _)) => !Path::new(path).is_file(),
                None => true,
            })
            .map(|p| p.phone.number.clone())
            .collect();
        if !no_photo.is_empty() {
            return Err(Refused { numbers: no_photo, ..refuse("manual_photo", MANUAL_PHOTO) });
        }
        let declared = match d.declared_count {
            Some(n) if n <= 9999 => n,
            Some(_) => return Err(refuse("declared_count", "몇 대 왔는지는 1~9999로 넣어 주세요")),
            None => return Err(refuse("declared_count", "몇 대 왔는지 넣어 주세요")),
        };
        let count_reason = clean_text(d.count_reason.as_deref().unwrap_or(""), TEXT_MAX);
        if declared as usize != d.phones.len() && count_reason.is_none() {
            return Err(refuse("count_reason", "찍은 대수와 넣은 대수가 달라요. 사유를 넣어 주세요"));
        }
        let supplier_name = clean_text(d.supplier_name.as_deref().unwrap_or(""), NAME_MAX);
        if d.supplier_id.is_none() && supplier_name.is_none() {
            return Err(refuse("supplier", "거래처를 골라 주세요"));
        }

        // 누가 등록하나: 그 묶음의 batch 열쇠(공용 폰), 아니면 사람 있는 기기 열쇠.
        let keys = self.store().keys();
        let local = self.store().local();
        let (me_v, shared) = if keys.batch.contains_key(&d.batch_id) {
            (local.batch_me.get(&d.batch_id).cloned(), true)
        } else if keys.device.is_some() {
            let shared = local.me.as_ref().and_then(|m| m["device"]["shared"].as_bool()).unwrap_or(false);
            (local.me.clone(), shared)
        } else {
            (None, false)
        };
        let me: Option<Me> = me_v.and_then(|v| serde_json::from_value(v).ok());
        let Some((me, person)) = me.and_then(|m| m.person.clone().map(|p| (m, p))) else {
            return Err(refuse("no_person", "이름·비밀번호를 넣어 주세요"));
        };
        if shared {
            if let Some(until) = me.session.register_until_at {
                if until < self.server_now_ms() {
                    return Err(refuse(
                        "register_window",
                        "입고를 시작한 지 2시간이 지났어요. 이름·비밀번호를 다시 넣어 주세요",
                    ));
                }
            }
        }
        let work = self.today_work(&me);
        let office = person.role == "office";
        if d.place_id.is_none() {
            let unmapped = work.as_ref().map(|w| w.unmapped).unwrap_or(false);
            let working_no_place = work.as_ref().map(|w| w.working == Some(true) && w.place_id.is_none()).unwrap_or(false);
            if office || unmapped || working_no_place {
                return Err(refuse("place", "위치를 골라 주세요"));
            }
        }
        let place_reason = clean_text(d.place_reason.as_deref().unwrap_or(""), TEXT_MAX);
        if !office && d.place_id.is_some() && place_reason.is_none() {
            return Err(refuse("place_reason", "매장이 다른 사유를 넣어 주세요"));
        }

        // 사진 사본과 폰마다의 칸.
        let mut held: Vec<HeldPhoto> = Vec::new();
        let mut photos_lost = 0;
        let mut snap = d.clone();
        snap.photo_kinds.clear();
        let mut units = Vec::with_capacity(d.phones.len());
        for (i, p) in d.phones.iter().enumerate() {
            let mut photos = Vec::new();
            let mut copied = None;
            if let Some((path, kind, copy)) = self.photo_of(&d, p) {
                // 되돌린 초안의 사본은 이미 그 자리에 있어요(다시 만들지 않아요). 찍은 사진은 사본을 만들어요.
                let made = match copy {
                    Some(sha) => Ok(Path::new(path).is_file().then_some(sha)),
                    None => self.store().put_photo(Path::new(path)),
                };
                // NEWEYE-4: 손으로 넣은 번호는 맞춰 볼 것이 이 사진뿐이라, 사본을 못 만들면 등록하지 않고 초안을 그대로 둬요.
                // 찍은 번호는 사진 없이 등록하고, 사진이 빠진 폰 수를 결과 글이 알려요.
                if is_manual(&p.phone.source) && !matches!(made, Ok(Some(_))) {
                    self.drop_copies(&held);
                    return Err(match made {
                        Ok(_) => Refused { numbers: vec![p.phone.number.clone()], ..refuse("manual_photo", MANUAL_PHOTO) },
                        Err(_) => refuse("storage", STORAGE),
                    });
                }
                let sha = made.ok().flatten();
                if sha.is_none() {
                    photos_lost += 1;
                }
                if let Some(sha) = sha {
                    photos.push(json!({"sha256": sha, "kind": kind}));
                    if !held.iter().any(|h| h.sha256 == sha) {
                        held.push(HeldPhoto { sha256: sha.clone(), kind: kind.clone(), done: false, next_at: 0 });
                    }
                    copied = Some(self.store().photo_path(&sha).to_string_lossy().into_owned());
                    snap.photo_kinds.insert(sha, kind);
                }
            }
            snap.phones[i].phone.photo = copied;
            units.push(unit_of(p, photos));
        }
        let (supplier_id, supplier_name) = match d.supplier_id {
            Some(id) => (Some(id), None),
            None => (None, supplier_name),
        };
        let today = kst_date(self.server_now_ms());
        let seen_place_id = match &local.work_day {
            Some((day, w)) if *day == today => w.get("place_id").and_then(Value::as_i64),
            _ => None,
        };
        let now = self.now_ms();
        let body = json!({
            "batch_id": d.batch_id,
            "supplier_id": supplier_id,
            "supplier_name": supplier_name,
            "receive_method": d.receive_method,
            "tracking_no": clean_text(d.tracking_no.as_deref().unwrap_or(""), TRACKING_MAX),
            "declared_count": declared,
            "count_reason": count_reason,
            "note": clean_text(d.note.as_deref().unwrap_or(""), TEXT_MAX),
            "place_id": d.place_id,
            "place_reason": if d.place_id.is_some() { place_reason } else { None },
            "registered_at": now,
            "clock_offset_ms": local.clock_offset_ms.unwrap_or(0),
            "seen_place_id": seen_place_id,
            "units": units,
            "receipt": null,
        });
        let item = Item {
            batch_id: d.batch_id.clone(),
            body,
            by: Some((person.name.clone(), person.gen.clone())),
            shared,
            state: State::Sending,
            photos: held,
            photos_lost,
            created_at: now,
            draft: Some(snap),
            ..Item::default()
        };
        self.store()
            .update_if::<Item>(&item_name(&d.batch_id), |cur| match cur {
                Some(_) => None,
                None => Some(item.clone()),
            })
            .map_err(|_| {
                self.drop_copies(&item.photos);
                refuse("storage", STORAGE)
            })?;
        let _ = self.store().remove_if::<Draft>("draft.json", |x| x.batch_id == d.batch_id);
        Ok(item)
    }

    /// 막힌 [등록]이 만든 사진 사본을 치워요(되돌린 초안과 다른 묶음이 쓰는 사본은 남겨요). `intake_lock`을 잡은 채로 불러요: 그 잠금을 또 잡는
    /// `drop_orphan_photos`는 여기서 부르면 멈춰요.
    fn drop_copies(&self, held: &[HeldPhoto]) {
        for h in held {
            if !self.photo_in_use(&h.sha256, None) {
                self.store().drop_photo(&h.sha256);
            }
        }
    }

    /// 한 번만 띄울 경고: 묶음이 보내는 중으로 남았고 오늘 출근 기록이 없으면 "출근을 찍었는지 확인해 주세요".
    pub fn take_warning(&self) -> Option<String> {
        let w = self.pending_warning()?;
        let today = kst_date(self.server_now_ms());
        let _ = self.store().update_local(|l| l.warned_day = Some(today));
        Some(w)
    }

    /// 띄울 경고가 있으면 그 글(띄웠다고 적지 않아요. 첫 화면 상태용).
    pub fn pending_warning(&self) -> Option<String> {
        let today = kst_date(self.server_now_ms());
        let local = self.store().local();
        if local.warned_day.as_deref() == Some(today.as_str()) {
            return None;
        }
        let (day, work) = local.work_day?;
        if day != today || work.get("working") != Some(&Value::Bool(false)) {
            return None;
        }
        if !self.items().iter().any(|i| i.state == State::Sending) {
            return None;
        }
        Some(WARN_CLOCK_IN.to_string())
    }
}

