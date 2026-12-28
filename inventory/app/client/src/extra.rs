//! 번호 찾기 · 최근 입고 · 카톡 글 · 주소 바꾸기 · 첫 화면 상태(설계 5-6·5-1, 약속 2-6·2-2).

use crate::address::address_ok;
use crate::http::{shown, Api, Key, Shown};
use crate::outbox::{source_of, RowKind, State};
use crate::scan::PASTED;
use crate::session::{batch_ended, hello_ok, kst_date, kst_md_hm, AppCore, Work};
use crate::text::normalize_number;
use crate::{build_domain, APP_VERSION, BUILD_URL};
use goodphone_core::{analyze_live, share_text, Listed};
use serde_json::{json, Value};

const NO_TODAY: &str = "오늘 근무 위치를 아직 못 받았어요";

/// URL 쿼리 값의 퍼센트 인코딩(영문·숫자·`-_.~`만 그대로).
pub(crate) fn pct(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn method_name(m: &str) -> &'static str {
    match m {
        "parcel" => "택배",
        "quick" => "퀵",
        "direct" => "직접",
        _ => "기타",
    }
}

/// 카톡 글의 머리 두 줄.
pub fn kakao_header(answer: &Value, body: &Value, lists: &Value) -> String {
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    let place = answer.get("place").and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or("");
    let label = s(answer, "registered_label").unwrap_or_default();
    let at = answer.get("registered_at").and_then(Value::as_i64).map(kst_md_hm).unwrap_or_default();
    let supplier_id = body.get("supplier_id").and_then(Value::as_i64);
    let listed_name = supplier_id.and_then(|id| {
        lists.get("suppliers")?.as_array()?.iter().find(|x| x.get("supplier_id").and_then(Value::as_i64) == Some(id))?.get("name")?.as_str().map(str::to_string)
    });
    let supplier = listed_name.or_else(|| s(body, "supplier_name")).unwrap_or_else(|| "거래처 모름".into());
    let method = method_name(body.get("receive_method").and_then(Value::as_str).unwrap_or(""));
    let how = match s(body, "tracking_no").filter(|t| !t.is_empty()) {
        Some(t) => format!("{method}({t})"),
        None => method.to_string(),
    };
    let units: Vec<Value> = body.get("units").and_then(Value::as_array).cloned().unwrap_or_default();
    let carrier_of = |u: &Value| u.get("carrier").and_then(Value::as_str).unwrap_or("unknown").to_string();
    // 목록 차례 → 목록에 없는 통신사(나온 차례) → 모름.
    let mut order: Vec<String> = lists
        .get("carriers")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    for u in &units {
        let c = carrier_of(u);
        if c != "unknown" && !order.contains(&c) {
            order.push(c);
        }
    }
    order.push("unknown".into());
    let parts: Vec<String> = order
        .iter()
        .filter_map(|c| {
            let n = units.iter().filter(|u| &carrier_of(u) == c).count();
            let name = if c == "unknown" { "모름" } else { c.as_str() };
            (n > 0).then(|| format!("{name} {n}"))
        })
        .collect();
    format!("[입고] {place} · {label} · {at}\n{supplier} · {how} · {}대({})", units.len(), parts.join(" · "))
}

/// 본문의 폰 한 대 → core의 `Listed`(이름은 화면에 보인 이름 `app_model`, 없으면 붙여 넣은 글의 모델).
fn listed_of(u: &Value) -> Listed {
    let s = |k: &str| u.get(k).and_then(Value::as_str).map(str::to_string);
    let name = u.get("app_model").filter(|m| m.is_object()).map(|m| {
        ["model", "colour", "capacity"]
            .iter()
            .filter_map(|k| m.get(*k).and_then(Value::as_str))
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    });
    Listed {
        brand: if s("brand").as_deref() == Some("apple") { "아이폰" } else { "갤럭시" }.into(),
        number: s("number").unwrap_or_default(),
        // 붙여 넣은 번호는 손으로 친 것이 아니에요: 줄마다 '(직접 넣음)'이 붙지 않게요.
        source: if s("via").as_deref() == Some("paste") { PASTED } else { source_of(s("read").as_deref().unwrap_or("")) }.into(),
        original: s("original_number"),
        name: name.filter(|n| !n.is_empty()).or_else(|| s("name_text")),
        code: s("code"),
        doubt: u.get("gtin_doubt").and_then(Value::as_bool),
    }
}

impl AppCore {
    fn device_key(&self) -> Option<Key> {
        self.store().keys().device.map(Key)
    }

    /// 사람이 있는 열쇠: 사람이 있는 기기 열쇠, 공용 폰이면 아직 안 끝난 것 중 기한이 가장 늦은 묶음 열쇠(없으면 사람 없는 기기 열쇠).
    fn person_key(&self) -> Option<Key> {
        let keys = self.store().keys();
        let local = self.store().local();
        let has_person = local.me.as_ref().map(|m| m.get("person").map(Value::is_object).unwrap_or(false)).unwrap_or(false);
        if let (Some(d), true) = (keys.device.clone(), has_person) {
            return Some(Key(d));
        }
        let expires = |b: &str| local.batch_me.get(b).and_then(|m| m["session"]["expires_at"].as_i64()).unwrap_or(0);
        let now = self.server_now_ms();
        let live = keys.batch.iter().filter(|(b, _)| !batch_ended(local.batch_me.get(*b), now));
        live.max_by_key(|(b, _)| expires(b)).map(|(_, t)| Key(t.clone())).or(keys.device.map(Key))
    }

    fn answer_of(a: crate::http::Answer) -> Result<Value, Shown> {
        if a.ok() {
            Ok(Value::Object(a.json.unwrap_or_default()))
        } else {
            Err(shown(&a))
        }
    }

    /// 번호 찾기: 넣은 차례대로, 같은 번호는 한 번, 빈 것은 빼요.
    pub fn lookup(&self, inputs: &[String]) -> Vec<Result<Value, Shown>> {
        let mut seen: Vec<String> = Vec::new();
        for i in inputs {
            let n = normalize_number(i);
            if !n.is_empty() && !seen.contains(&n) {
                seen.push(n);
            }
        }
        seen.iter()
            .map(|n| {
                let Some(key) = self.device_key() else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
                Self::answer_of(self.get(&format!("/api/v1/lookup?n={}", pct(n)), Some(&key)))
            })
            .collect()
    }

    /// 우리 매장 최근 입고.
    pub fn recent(&self) -> Result<Value, Shown> {
        let Some(key) = self.person_key() else { return Err(Shown::new("unauthorized", "로그인해 주세요")) };
        Self::answer_of(self.get("/api/v1/batches/recent", Some(&key)))
    }

    /// 받은 묶음의 카톡 글: 머리 두 줄 + 빈 줄 + 0단계와 같은 번호 목록.
    pub fn kakao(&self, batch_id: &str) -> Option<String> {
        let it = self.item(batch_id)?;
        let answer = it.answer.as_ref()?;
        let lists = self.store().local().lists.unwrap_or(Value::Null);
        let header = kakao_header(answer, &it.body, &lists);
        let listed: Vec<Listed> =
            it.body.get("units").and_then(Value::as_array).map(|a| a.iter().map(listed_of).collect()).unwrap_or_default();
        Some(format!("{header}\n\n{}", share_text(&listed, &analyze_live(&[]))))
    }

    /// 받은 보내기 일의 카톡 글(설계 4-4): 머리 한 줄 + 빈 줄 + 0단계와 같은 번호 목록. 받은 `send` 줄이 아니면 `None`.
    pub fn kakao_move(&self, action_id: &str) -> Option<String> {
        let it = self.item(action_id)?;
        if it.kind != RowKind::Action || it.state != State::Received || it.body.get("kind").and_then(Value::as_str) != Some("send") {
            return None;
        }
        let answer = it.answer.as_ref()?;
        let name_of = |k: &str, none: &str| {
            answer.get(k).and_then(|p| p.get("name")).and_then(Value::as_str).filter(|n| !n.is_empty()).unwrap_or(none).to_string()
        };
        let units: Vec<Value> = it.body.get("units").and_then(Value::as_array).cloned().unwrap_or_default();
        let count = answer.get("count").and_then(Value::as_u64).unwrap_or(units.len() as u64);
        let label = answer.get("done_label").and_then(Value::as_str).unwrap_or("");
        let at = answer.get("done_at").and_then(Value::as_i64).map(kst_md_hm).unwrap_or_default();
        let header = format!("[이동] {} → {} · {label} · {at} · {count}대", name_of("place", "보낸 곳"), name_of("to_place", "받을 곳"));
        let listed: Vec<Listed> = units
            .iter()
            .map(|u| {
                let number = u.get("number").and_then(Value::as_str).unwrap_or("").to_string();
                Listed {
                    brand: if u.get("brand").and_then(Value::as_str) == Some("apple") { "아이폰" } else { "갤럭시" }.into(),
                    name: it.names.get(&number).cloned(),
                    number,
                    source: "자동".into(),
                    original: None,
                    code: None,
                    doubt: None,
                }
            })
            .collect();
        Some(format!("{header}\n\n{}", share_text(&listed, &analyze_live(&[]))))
    }

    /// 주소 바꾸기: 우리 도메인의 `inv…` 주소만.
    pub fn set_address(&self, input: &str) -> Result<String, Shown> {
        match address_ok(input, build_domain()) {
            Some(url) => self.set_address_to(&url),
            None => Err(Shown::new(
                "bad_address",
                &format!("우리 재고 서버 주소가 아니에요. {BUILD_URL} 처럼 넣거나 PC [설정 → ⑦ 앱 주소]의 QR을 찍어 주세요"),
            )),
        }
    }

    /// 그 주소의 `hello`를 확인하고 저장해요(주소 규칙은 보지 않아요: 시험용). 열쇠·설치 번호·보내기 대기·영수증은 그대로.
    #[doc(hidden)]
    pub fn set_address_to(&self, url: &str) -> Result<String, Shown> {
        let a = Api::new(url, self.timeouts(), self.clock().clone()).get("/api/v1/hello", None);
        let ok = a.ok() && a.json.as_ref().map(hello_ok).unwrap_or(false);
        if !ok {
            return Err(Shown::new("no_hello", "그 주소에서 재고 서버가 답하지 않아요"));
        }
        self.store()
            .update_local(|l| l.base_url = Some(url.to_string()))
            .map_err(|_| Shown::new("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요"))?;
        self.set_api(url);
        Ok(url.to_string())
    }

    /// 첫 화면의 근무 줄(오늘 받은 근무만).
    fn work_line(&self) -> String {
        let local = self.store().local();
        let today = kst_date(self.server_now_ms());
        let Some((day, w)) = local.work_day.clone() else { return NO_TODAY.into() };
        if day != today {
            return NO_TODAY.into();
        }
        let Ok(w) = serde_json::from_value::<Work>(w) else { return NO_TODAY.into() };
        if w.working == Some(false) {
            return "출근부터 찍어 주세요".into();
        }
        if w.unmapped {
            return match &w.store {
                Some(s) => format!("출퇴근 매장 '{s}'이 재고 위치와 이어지지 않았어요"),
                None => "출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요".into(),
            };
        }
        if w.guess {
            return format!("근무 매장: {}(출근 위치가 없어 소속으로)", w.place_name.clone().unwrap_or_default());
        }
        let display = local.me.as_ref().and_then(|m| m.get("person")?.get("display")?.as_str().map(str::to_string));
        display.or(w.place_name).unwrap_or_else(|| NO_TODAY.into())
    }

    /// 첫 화면 상태.
    pub fn status(&self) -> Value {
        let items = self.items();
        let count = |f: &dyn Fn(&crate::outbox::Item) -> bool| items.iter().filter(|i| f(i)).count();
        let local = self.store().local();
        json!({
            "version": APP_VERSION,
            "base_url": self.base(),
            // 기기 열쇠가 있을 때만요: [해제]된 공용 폰에 지난 일 열쇠가 남아 있어도 다시 로그인해야 해요.
            "signed_in": self.store().keys().device.is_some(),
            // 관리자 승인 기다림(대기표가 남아 있어요). 화면은 앱을 다시 켜도 비밀번호 없이 다시 물어요.
            "waiting": self.store().keys().wait.is_some(),
            "me": local.me,
            "work_line": self.work_line(),
            "outbox": {
                "sending": count(&|i| i.state == State::Sending),
                "needs_fix": count(&|i| i.state == State::NeedsFix),
                "held": count(&|i| i.hold.is_some() && i.state != State::Received),
                "unreadable": self.store().unreadable("outbox"),
            },
            "update_needed": local.update_needed.as_deref() == Some(APP_VERSION),
            "warning": self.pending_warning(),
            "resent": {"count": local.resent.0, "last": local.resent.1},
            "scan_for": local.scan_for,
            "incoming": local.incoming,
            // 화면 U4: 첫 화면 '하던 일'(입고 초안 폰 · 처리 초안 번호 · 조사 초안 번호). 초안이 없으면 null(처리는 0).
            "doing": {
                "intake": self.draft().map(|d| d.phones.len()),
                "act": self.act_draft().units.len(),
                "stocktake": self.stocktake_get().map(|d| d.units.len()),
            },
            "recent_names": local.recent_names,
        })
    }
}
