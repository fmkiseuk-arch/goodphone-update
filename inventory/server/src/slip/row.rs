//! 장부 줄 만들기(판매 ② 약속 1-3): 이름표(1-4)를 거친 값, 빈 글은 빼고 정수 0은 넣어요. 같은 차례로
//! 화면에 보일 `first`(1-2 상세, 1-5로 가린 값)와 경고, 이름표가 아직 없는 우리 값(`need`)도 만들어요.

use super::body::{norm_serial, phone_shape, rrn_shape, SlipBody};
use super::lists::Lists;
use super::mask::{mask, MaskKind};
use super::names;
use crate::sales::diff::won;
use rusqlite::Connection;
use serde_json::{json, Value};

/// 장부 칸 값(약속 0-1: 글 · 정수 · 날짜).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Cell {
    Text(String),
    Int(i64),
    Date(String),
}

impl Cell {
    /// 입구에 가는 모양(`Date` → `{"date": …}`).
    pub fn to_json(&self) -> Value {
        match self {
            Cell::Text(s) => json!(s),
            Cell::Int(n) => json!(n),
            Cell::Date(d) => json!({ "date": d }),
        }
    }

    /// `to_json`의 반대(잠근 줄을 풀어 다시 보낼 때). 다른 모양이면 `None`.
    pub fn from_json(v: &Value) -> Option<Cell> {
        match v {
            Value::String(s) => Some(Cell::Text(s.clone())),
            Value::Number(n) => n.as_i64().map(Cell::Int),
            Value::Object(o) if o.len() == 1 => {
                o.get("date")?.as_str().map(|d| Cell::Date(d.to_string()))
            }
            _ => None,
        }
    }
}

/// 만든 장부 줄.
#[derive(Debug, Clone, Default)]
pub struct Built {
    /// 입구에 가는 그대로(약속 1-3 차례).
    pub row: Vec<(String, Cell)>,
    /// 화면 글(이름표가 없어 우리 이름을 넣었거나 자동으로 맞춘 것).
    pub warn: Vec<String>,
    /// 접수 한 줄 보기의 상품 글.
    pub goods: String,
    /// `row`와 같은 칸·차례, 값은 가린 것(손님 값은 1-5, 메모·특이사항은 감춤).
    pub first: Vec<(String, String)>,
    /// 이름표에 아직 없는 우리 값 `(kind, ours)`(관리자 [자료]의 '채울 이름').
    pub need: Vec<(String, String)>,
}

/// 장부 칸 이름(약속 1-3 표 차례). 입구가 머리글과 견줘요.
pub const COLS: [&str; 42] = [
    "통신사",
    "대리점",
    "유형",
    "전통신사",
    "고객명",
    "전화번호",
    "주민번호",
    "단말",
    "색상",
    "일련번호",
    "유심",
    "택배주소",
    "매장",
    "판매자",
    "판매루트",
    "판매일자",
    "특이사항",
    "요금제/인터넷",
    "요금혜택/결합",
    "보험/원스톱",
    "부가1/tv요금",
    "부가2/1세탑",
    "부가3/2세탑요금제",
    "현금/할부",
    "공시/선약",
    "출고가",
    "공통지원금",
    "추가지원금",
    "기타지원금",
    "현금가",
    "판매 메모",
    "현금",
    "이체",
    "추입",
    "은행",
    "계좌",
    "예금주",
    "고객구분",
    "대리인",
    "대리인관계",
    "대리인 연락처",
    "대리인 주민번호",
];

/// 장부 머리글에 꼭 있어야 하는 칸(약속 1-3의 '꼭', 입구 4-1 ④ · 4-2 ③).
pub const MUST: [&str; 5] = ["통신사", "고객명", "일련번호", "매장", "판매일자"];

/// 처음 기록(`first`)에서 가리거나 '(적음)'으로 숨겨 두는 칸. 보여 줄 때는 잠근 줄(`row`)의 같은 이름 글로
/// 풀어요(사장님 결정 2026-12-19, 2번: 판매사 앱 · PC 모두 손님 값을 가리지 않아요). 저장하는 `shown`은
/// 그대로 가린 값이라 DB에 손님 값 평문이 새로 생기지 않아요.
pub const OPEN_FIELDS: [&str; 11] = [
    "고객명",
    "전화번호",
    "주민번호",
    "택배주소",
    "특이사항",
    "판매 메모",
    "계좌",
    "예금주",
    "대리인",
    "대리인 연락처",
    "대리인 주민번호",
];

/// 메모·특이사항 대신 보이는 글.
const HIDDEN: &str = "(적음)";
/// 일련번호를 개통실이 채울 때 특이사항 앞에 붙는 글.
const NO_SERIAL: &str = "[일련번호 없음]";

/// 장부 '통신사' 칸(약속 1-3): 모바일·세컨은 `sale.car`, 유선은 `wcar`를 짧은 글로(ETC는 통신사 글).
pub fn car_short(b: &SlipBody) -> String {
    let s = &b.sale;
    if !s.wired() {
        return s.car.trim().to_string();
    }
    match s.wcar.trim() {
        "SKB" => "SK",
        "KT" => "KT",
        "LGUPLUS" => "LG",
        _ => s.car.trim(),
    }
    .to_string()
}

/// 접수 한 줄 보기의 상품 글: `SK 이동 · 갤럭시 S25 256GB`, 유선 `SKT 유선 · 인터넷+TV`.
fn goods(b: &SlipBody) -> String {
    let s = &b.sale;
    if s.wired() {
        return format!("{} 유선 · {}", s.car.trim(), s.dev.trim());
    }
    let dev = if b.deal.usim_only {
        "유심"
    } else {
        s.dev.trim()
    };
    format!("{} {} · {}", s.car.trim(), s.typ.trim(), dev)
}

/// `공시` → `공시`, `선약N` → `선N`.
fn dc_short(dc: &str) -> String {
    match dc.trim().strip_prefix("선약") {
        Some(n) => format!("선{n}"),
        None => dc.trim().to_string(),
    }
}

/// 단말 자동 맞추기(약속 1-4): `SM-S931N 256GB` → `S931_256`이 그 통신사 목록에 하나뿐이면 그것, 그런
/// 것이 없으면 `S931`이 하나뿐이면 그것.
fn auto_device(l: &Lists, car: &str, code: &str) -> Option<String> {
    let code = code.trim();
    let rest = code.strip_prefix("SM-").unwrap_or(code);
    let (body, tail) = rest.split_once(' ').unwrap_or((rest, ""));
    let m = body.trim_end_matches(|c: char| c.is_ascii_uppercase());
    if m.is_empty() || car.is_empty() {
        return None;
    }
    let cap: String = tail
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(char::is_ascii_digit)
        .collect();
    let hits = |want: &str| -> Vec<&String> {
        l.devices
            .iter()
            .filter(|(k, s)| k.starts_with(car) && s == want)
            .map(|(_, s)| s)
            .collect()
    };
    if !cap.is_empty() {
        let mc = hits(&format!("{m}_{cap}"));
        match mc.len() {
            1 => return Some(mc[0].clone()),
            0 => {}
            _ => return None,
        }
    }
    let only = hits(m);
    (only.len() == 1).then(|| only[0].clone())
}

/// 요금제 자동 맞추기(약속 1-4): 요금제 칸 값 가운데 `planFull` 또는 `plan`과 같은 것이 하나뿐이면 그것.
fn auto_plan(l: &Lists, plan_full: &str, plan: &str) -> Option<String> {
    let (full, short) = (plan_full.trim(), plan.trim());
    let hits: Vec<&String> = l
        .plans
        .plan_col()
        .iter()
        .filter(|v| !v.is_empty() && (v.as_str() == full || v.as_str() == short))
        .collect();
    (hits.len() == 1).then(|| hits[0].clone())
}

struct Maker<'c> {
    c: &'c Connection,
    out: Built,
}

impl Maker<'_> {
    fn text_as(&mut self, name: &str, v: &str, vis: impl FnOnce(&str) -> String) {
        let v = v.trim();
        if v.is_empty() {
            return;
        }
        let shown = vis(v);
        // 가리거나 숨긴 칸은 모두 OPEN_FIELDS에 있어야 보여 줄 때 풀려요.
        debug_assert!(shown == v || OPEN_FIELDS.contains(&name), "{name}");
        self.out.first.push((name.to_string(), shown));
        self.out
            .row
            .push((name.to_string(), Cell::Text(v.to_string())));
    }

    fn text(&mut self, name: &str, v: &str) {
        self.text_as(name, v, str::to_string);
    }

    fn masked(&mut self, name: &str, v: &str, kind: MaskKind) {
        self.text_as(name, v, |v| mask(kind, v));
    }

    fn int(&mut self, name: &str, n: i64, zero: bool) {
        if n == 0 && !zero {
            return;
        }
        self.out.first.push((name.to_string(), won(n as f64)));
        self.out.row.push((name.to_string(), Cell::Int(n)));
    }

    fn date(&mut self, name: &str, d: &str) {
        self.out.first.push((name.to_string(), d.to_string()));
        self.out
            .row
            .push((name.to_string(), Cell::Date(d.to_string())));
    }

    /// 이름표로 바꾼 장부 글. 없으면 자동 맞추기, 그것도 없으면 우리 이름 그대로(둘 다 경고).
    /// `show`가 비면 빈 글(칸을 보내지 않아요).
    fn named(
        &mut self,
        kind: &str,
        label: &str,
        key: &str,
        show: &str,
        auto: impl FnOnce() -> Option<String>,
    ) -> rusqlite::Result<String> {
        let show = show.trim();
        if show.is_empty() {
            return Ok(String::new());
        }
        if let Some(l) = names::get(self.c, kind, key)? {
            return Ok(l);
        }
        self.out.need.push((kind.to_string(), key.to_string()));
        Ok(match auto() {
            Some(a) => {
                self.out.warn.push(format!(
                    "장부 이름이 없어서 장부 목록에서 자동으로 맞췄어요: {label} {show} → {a}"
                ));
                a
            }
            None => {
                self.out.warn.push(format!(
                    "장부 이름이 없어서 우리 이름 그대로 넣었어요: {label} {show}"
                ));
                show.to_string()
            }
        })
    }

    /// 이름표 칸 하나: `kind`의 `<앞>|<우리 값>` → 장부 글 → `name` 칸.
    fn named_cell(
        &mut self,
        name: &str,
        kind: &str,
        label: &str,
        head: &str,
        ours: &str,
    ) -> rusqlite::Result<()> {
        let key = format!("{head}|{}", ours.trim());
        let v = self.named(kind, label, &key, ours, || None)?;
        self.text(name, &v);
        Ok(())
    }
}

/// 장부 줄 한 줄을 만들어요(약속 1-3 표 차례). `kst_date`는 저장한 날의 한국 날짜(`YYYY-MM-DD`).
pub fn build(
    c: &Connection,
    b: &SlipBody,
    place_id: i64,
    place_name: &str,
    seller: &str,
    kst_date: &str,
    lists: Option<&Lists>,
) -> rusqlite::Result<Built> {
    let (s, d, u) = (&b.sale, &b.deal, &b.cust);
    let wired = s.wired();
    let car = car_short(b);
    let mut m = Maker {
        c,
        out: Built {
            goods: goods(b),
            ..Built::default()
        },
    };

    m.text("통신사", &car);
    m.text("대리점", &d.agency);
    m.text("유형", if wired { "유선" } else { &s.typ });
    if wired {
        let typ = s.typ.trim();
        let v = names::get(c, "wtype", typ)?.unwrap_or_else(|| typ.to_string());
        m.text("전통신사", &v);
    } else if s.typ.trim() == "이동" {
        m.text("전통신사", &d.prev_car);
    }
    m.masked("고객명", &u.name, MaskKind::Name);
    let phone = phone_shape(&u.phone).unwrap_or_else(|| u.phone.clone());
    m.masked("전화번호", &phone, MaskKind::Phone);
    let rrn = rrn_shape(&u.rrn).unwrap_or_else(|| u.rrn.clone());
    let rrn_kind = if u.corp() {
        MaskKind::Corp
    } else {
        MaskKind::Rrn
    };
    m.masked("주민번호", &rrn, rrn_kind);

    if wired {
        m.text("단말", &s.dev);
    } else if d.usim_only {
        m.text("단말", "유심");
    } else {
        // `code`가 비면(목록에 없는 단말) 단말 이름으로 찾아요.
        let ours = if s.code.trim().is_empty() {
            s.dev.trim()
        } else {
            s.code.trim()
        };
        let key = format!("{car}|{ours}");
        let v = m.named("device", "단말", &key, ours, || {
            lists.and_then(|l| auto_device(l, &car, ours))
        })?;
        m.text("단말", &v);
    }
    if !wired {
        // 유심만 접수의 단말은 상담에서 자리만 채운 것이라, 그 색상도 넣지 않아요(전체 점검 SLIP-1).
        if !d.usim_only {
            m.text("색상", &s.color);
        }
        if !d.serial_later && !d.usim_only {
            let serial = norm_serial(&d.serial).unwrap_or_else(|| d.serial.clone());
            m.text("일련번호", &serial);
        }
    }
    m.text("유심", &d.usim);
    m.masked("택배주소", &u.addr, MaskKind::Addr);
    let store = m.named("store", "매장", &place_id.to_string(), place_name, || {
        None
    })?;
    m.text("매장", &store);
    m.text("판매자", seller);
    m.text("판매루트", &d.route);
    m.date("판매일자", kst_date);

    let note = d.note.trim();
    if !wired && d.serial_later {
        let full = format!("{NO_SERIAL} {note}");
        let shown = if note.is_empty() {
            NO_SERIAL.to_string()
        } else {
            format!("{NO_SERIAL} {HIDDEN}")
        };
        m.text_as("특이사항", &full, |_| shown);
    } else {
        m.text_as("특이사항", note, |_| HIDDEN.to_string());
    }

    if wired {
        let w = s.wcar.trim();
        m.named_cell("요금제/인터넷", "wired", "유선 상품", w, &s.plan)?;
        m.named_cell("요금혜택/결합", "wired", "유선 상품", w, &s.benefit)?;
        m.text("보험/원스톱", &s.chg);
        m.named_cell("부가1/tv요금", "wired", "유선 상품", w, &s.ins)?;
        m.named_cell("부가2/1세탑", "wired", "유선 상품", w, &s.a1)?;
        m.named_cell("부가3/2세탑요금제", "wired", "유선 상품", w, &s.a2)?;
        m.text("현금/할부", "유선");
        m.text("공시/선약", "유선");
    } else {
        let plan = if s.plan_full.trim().is_empty() {
            s.plan.trim()
        } else {
            s.plan_full.trim()
        };
        let key = format!("{car}|{plan}");
        let v = m.named("plan", "요금제", &key, plan, || {
            lists.and_then(|l| auto_plan(l, &s.plan_full, &s.plan))
        })?;
        m.text("요금제/인터넷", &v);
        m.named_cell("요금혜택/결합", "benefit", "요금혜택", &car, &s.benefit)?;
        m.named_cell("보험/원스톱", "ins", "보험", &car, &s.ins)?;
        m.named_cell("부가1/tv요금", "add", "부가", &car, &s.a1)?;
        m.named_cell("부가2/1세탑", "add", "부가", &car, &s.a2)?;
        m.named_cell("부가3/2세탑요금제", "add", "부가", &car, &s.a3)?;
        m.text("현금/할부", if d.usim_only { "현금" } else { &s.pay });
        m.text("공시/선약", &dc_short(&s.dc));
        let z = |n: i64| if d.usim_only { 0 } else { n };
        m.int("출고가", z(s.price), true);
        m.int("공통지원금", z(s.sup), true);
        m.int("추가지원금", z(s.ext), true);
        // 사장님 답(2026-12-19): 제휴카드 카드가는 장부의 할부원금 칸(식 칸)에 잡혀요. 기타지원금은 0으로 두어
        // 식(출고가 − 공통 − 추가 − 기타 − 현금가)이 카드가를 할부원금에 담게 해요.
        m.int("기타지원금", 0, true);
        m.int("현금가", z(s.cash), true);
    }

    m.text_as("판매 메모", &d.memo, |_| HIDDEN.to_string());
    m.int("현금", d.cash_in, false);
    m.int("이체", d.transfer, false);
    m.int("추입", d.extra_in, false);
    m.text("은행", &d.bank);
    m.masked("계좌", &d.account, MaskKind::Account);
    m.masked("예금주", &d.holder, MaskKind::Name);
    if u.kind.trim() != "개인" {
        m.text("고객구분", &u.kind);
    }
    m.masked("대리인", &u.agent, MaskKind::Name);
    m.text("대리인관계", &u.agent_rel);
    let agent_phone = phone_shape(&u.agent_phone).unwrap_or_else(|| u.agent_phone.clone());
    m.masked("대리인 연락처", &agent_phone, MaskKind::Phone);
    let agent_rrn = rrn_shape(&u.agent_rrn).unwrap_or_else(|| u.agent_rrn.clone());
    m.masked("대리인 주민번호", &agent_rrn, MaskKind::Rrn);

    Ok(m.out)
}
