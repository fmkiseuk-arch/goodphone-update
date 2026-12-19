//! 미리 검사(`check`)와 [등록] → 보내기 대기. [등록]은 보내기 펌프와 같은 잠금을 잡아요(두 번 눌러도 하나씩).

use crate::draft::unit_of;
use crate::http::{shown, Shown};
use crate::outbox::{item_name, HeldPhoto, Item, State};
use crate::scan::{photo_kind, read_code};
use crate::session::{kst_date, AppCore, Me, Work};
use crate::text::{clean_text, normalize_number, NAME_MAX, TEXT_MAX, TRACKING_MAX};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

/// 한 묶음의 가장 많은 대수(약속 0-5).
pub const UNITS_MAX: usize = 500;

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

fn is_manual(source: &str) -> bool {
    matches!(read_code(source), Some("manual") | Some("corrected") | None)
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

    /// [등록]: 막을 것을 보고 → 사진 사본 → 보내기 대기에 저장 → 초안 지우기 → 한 번 보내 봐요.
    pub fn register(&self, retyped: &BTreeMap<String, String>) -> Result<Item, Refused> {
        let _g = self.pump_lock();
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
            .filter(|p| match p.phone.photo.as_deref() {
                Some(path) => photo_kind(path).is_none() || !Path::new(path).is_file(),
                None => true,
            })
            .map(|p| p.phone.number.clone())
            .collect();
        if !no_photo.is_empty() {
            return Err(Refused { numbers: no_photo, ..refuse("manual_photo", "손으로 넣은 번호는 라벨 사진이 있어야 해요") });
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
        let mut snap = d.clone();
        let mut units = Vec::with_capacity(d.phones.len());
        for (i, p) in d.phones.iter().enumerate() {
            let mut photos = Vec::new();
            let mut copied = None;
            if let Some((path, kind)) = p.phone.photo.as_deref().and_then(|path| photo_kind(path).map(|k| (path, k))) {
                if let Ok(Some(sha)) = self.store().put_photo(Path::new(path)) {
                    photos.push(json!({"sha256": sha, "kind": kind}));
                    if !held.iter().any(|h| h.sha256 == sha) {
                        held.push(HeldPhoto { sha256: sha.clone(), kind: kind.to_string(), done: false, next_at: 0 });
                    }
                    copied = Some(self.store().photo_path(&sha).to_string_lossy().into_owned());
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
            created_at: now,
            draft: Some(snap),
            ..Item::default()
        };
        let save_err = |_| refuse("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요");
        self.store()
            .update_if::<Item>(&item_name(&d.batch_id), |cur| match cur {
                Some(_) => None,
                None => Some(item.clone()),
            })
            .map_err(save_err)?;
        let _ = self.store().remove("draft.json");
        self.send_one(&d.batch_id);
        Ok(self.item(&d.batch_id).unwrap_or(item))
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

