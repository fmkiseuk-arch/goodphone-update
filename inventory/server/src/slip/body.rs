//! 접수 몸 읽기(판매 ② 약속 1-1의 1번)와 검사(3·4번). 검사 글과 차례는 화면의 `slip-fields.js` `check`와
//! 같아요(정답: `pc/test/slip-check.json`). 손님 값은 오류 글·로그에 넣지 않아요(칸 이름만).

use crate::error::{ApiError, Code};
use crate::intake::body::uuid;
use crate::limits::{
    FORMS_FORM_C_MAX, FORMS_FORM_DOCS_MAX, FORMS_FORM_MAX, FORMS_FORM_N_MAX, FORMS_FORM_TEXT_MAX,
    FORMS_FORM_VALS_MAX, FORMS_V_MAX,
};
use crate::price::calc::PriceReq;
use serde_json::{Map, Value};

/// 금액 칸의 가장 큰 값(원).
pub const MONEY_MAX: i64 = 99_999_999;

/// 상담 계산 파일의 견적 줄(`Q.cur`·`QW.cur`)에서 접수에 쓰는 칸(약속 1-1 `sale`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Sale {
    pub sk: String,
    pub car: String,
    pub wcar: String,
    pub typ: String,
    pub dev: String,
    pub code: String,
    pub color: String,
    pub plan: String,
    pub plan_full: String,
    pub benefit: String,
    pub chg: String,
    pub ins: String,
    pub a1: String,
    pub a2: String,
    pub a3: String,
    pub pay: String,
    pub dc: String,
    pub price: i64,
    pub sup: i64,
    pub ext: i64,
    pub card_amt: i64,
    pub cash: i64,
    pub p: i64,
}

impl Sale {
    /// 유선 접수인지.
    pub fn wired(&self) -> bool {
        self.sk == "유선"
    }
}

/// 손님 칸(약속 1-1 `cust`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Cust {
    pub kind: String,
    pub name: String,
    pub phone: String,
    pub rrn: String,
    pub agent: String,
    pub agent_rel: String,
    pub agent_phone: String,
    pub agent_rrn: String,
    pub addr: String,
}

impl Cust {
    /// 법인 손님인지(`rrn`이 법인번호).
    pub fn corp(&self) -> bool {
        self.kind == "법인"
    }

    /// 법정대리인(대표) 칸이 있어야 하는지.
    pub fn needs_agent(&self) -> bool {
        self.kind == "미성년자" || self.kind == "법인"
    }
}

/// 접수 정보 칸(약속 1-1 `deal`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Deal {
    pub agency: String,
    pub prev_car: String,
    pub serial: String,
    pub serial_later: bool,
    pub usim_only: bool,
    pub usim: String,
    pub route: String,
    pub note: String,
    pub memo: String,
    pub cash_in: i64,
    pub transfer: i64,
    pub extra_in: i64,
    pub bank: String,
    pub account: String,
    pub holder: String,
}

/// 개통실·관리자가 대신 접수할 때의 매장(위치)·판매자.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AsWho {
    pub place_id: i64,
    pub seller: String,
}

/// 접수 몸 한 건.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SlipBody {
    pub req: String,
    pub sale: Sale,
    pub cust: Cust,
    pub deal: Deal,
    pub as_who: Option<AsWho>,
    pub dup_ok: bool,
    /// 인쇄 값(약속 1-7)을 다시 쓴 JSON 글. 없으면 다시 인쇄할 값이 없는 접수예요.
    pub form: Option<String>,
    /// 단가표에서 고른 값(판매 ④ 설계 5-6). 금액은 서버가 다시 계산해요. 없으면 단가표 없는 접수예요.
    pub price: Option<PriceReq>,
}

/// 손님 구분.
pub const CUST_KINDS: [&str; 3] = ["개인", "미성년자", "법인"];
/// 이동의 전 통신사.
pub const PREV_CARS: [&str; 4] = ["SK", "KT", "LG", "알뜰"];

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 칸 하나를 읽는 도구: 모르는 칸을 막고, 읽은 칸을 세요.
struct Obj<'a> {
    map: &'a Map<String, Value>,
    path: &'static str,
}

impl<'a> Obj<'a> {
    fn of(v: Option<&'a Value>, path: &'static str) -> Result<Obj<'a>, ApiError> {
        match v {
            Some(Value::Object(map)) => Ok(Obj { map, path }),
            _ => Err(bad(path)),
        }
    }

    fn name(&self, key: &str) -> String {
        if self.path.is_empty() {
            key.to_string()
        } else {
            format!("{}.{key}", self.path)
        }
    }

    /// 이 몸이 아는 칸 이름만 있는지.
    fn only(&self, keys: &[&str]) -> Result<(), ApiError> {
        match self.map.keys().find(|k| !keys.contains(&k.as_str())) {
            Some(k) => Err(bad(&self.name(k))),
            None => Ok(()),
        }
    }

    /// 글 칸(없거나 `null`이면 빈 글). 줄바꿈 말고 제어 글자는 안 돼요.
    fn text(&self, key: &str, max: usize) -> Result<String, ApiError> {
        match self.map.get(key) {
            None | Some(Value::Null) => Ok(String::new()),
            Some(Value::String(s)) => {
                let ctrl = s
                    .chars()
                    .any(|c| c != '\n' && ((c as u32) < 0x20 || c == '\u{7f}'));
                if ctrl || s.chars().count() > max {
                    return Err(bad(&self.name(key)));
                }
                Ok(s.clone())
            }
            Some(_) => Err(bad(&self.name(key))),
        }
    }

    /// 글 칸이고 빈 글이거나 정한 값 가운데 하나.
    fn pick(&self, key: &str, ok: impl Fn(&str) -> bool) -> Result<String, ApiError> {
        let s = self.text(key, 40)?;
        if s.is_empty() || ok(&s) {
            Ok(s)
        } else {
            Err(bad(&self.name(key)))
        }
    }

    /// 금액 칸(없으면 0). 0 ~ 99,999,999 정수.
    fn money(&self, key: &str) -> Result<i64, ApiError> {
        match self.map.get(key) {
            None | Some(Value::Null) => Ok(0),
            Some(Value::Number(n)) => match n.as_i64() {
                Some(x) if (0..=MONEY_MAX).contains(&x) => Ok(x),
                _ => Err(bad(&self.name(key))),
            },
            Some(_) => Err(bad(&self.name(key))),
        }
    }

    fn flag(&self, key: &str) -> Result<bool, ApiError> {
        match self.map.get(key) {
            None | Some(Value::Null) => Ok(false),
            Some(Value::Bool(b)) => Ok(*b),
            Some(_) => Err(bad(&self.name(key))),
        }
    }
}

const SALE_KEYS: [&str; 23] = [
    "sk", "car", "wcar", "typ", "dev", "code", "color", "plan", "planFull", "benefit", "chg",
    "ins", "a1", "a2", "a3", "pay", "dc", "price", "sup", "ext", "cardAmt", "cash", "P",
];
const CUST_KEYS: [&str; 9] = [
    "kind",
    "name",
    "phone",
    "rrn",
    "agent",
    "agent_rel",
    "agent_phone",
    "agent_rrn",
    "addr",
];
const DEAL_KEYS: [&str; 15] = [
    "agency",
    "prev_car",
    "serial",
    "serial_later",
    "usim_only",
    "usim",
    "route",
    "note",
    "memo",
    "cash_in",
    "transfer",
    "extra_in",
    "bank",
    "account",
    "holder",
];

/// 상담 글 칸의 길이(약속 0-2).
const SALE_TEXT_MAX: usize = 200;

fn pay_ok(s: &str) -> bool {
    s == "현금"
        || s == "유선"
        || s.strip_prefix("할부")
            .is_some_and(|n| !n.is_empty() && n.len() <= 2 && n.bytes().all(|b| b.is_ascii_digit()))
}

fn dc_ok(s: &str) -> bool {
    matches!(s, "공시" | "선약12" | "선약24" | "유선")
}

fn read_sale(v: Option<&Value>) -> Result<Sale, ApiError> {
    let o = Obj::of(v, "sale")?;
    o.only(&SALE_KEYS)?;
    let t = |k: &str| o.text(k, SALE_TEXT_MAX);
    let sk = t("sk")?;
    if !matches!(sk.as_str(), "모바일" | "세컨" | "유선") {
        return Err(bad("sale.sk"));
    }
    let pay = t("pay")?;
    if !pay.is_empty() && !pay_ok(&pay) {
        return Err(bad("sale.pay"));
    }
    let dc = t("dc")?;
    if !dc.is_empty() && !dc_ok(&dc) {
        return Err(bad("sale.dc"));
    }
    Ok(Sale {
        sk,
        car: t("car")?,
        wcar: t("wcar")?,
        typ: t("typ")?,
        dev: t("dev")?,
        code: t("code")?,
        color: t("color")?,
        plan: t("plan")?,
        plan_full: t("planFull")?,
        benefit: t("benefit")?,
        chg: t("chg")?,
        ins: t("ins")?,
        a1: t("a1")?,
        a2: t("a2")?,
        a3: t("a3")?,
        pay,
        dc,
        price: o.money("price")?,
        sup: o.money("sup")?,
        ext: o.money("ext")?,
        card_amt: o.money("cardAmt")?,
        cash: o.money("cash")?,
        p: o.money("P")?,
    })
}

fn read_cust(v: Option<&Value>) -> Result<Cust, ApiError> {
    let o = Obj::of(v, "cust")?;
    o.only(&CUST_KEYS)?;
    let kind = o.text("kind", 10)?;
    if !CUST_KINDS.contains(&kind.as_str()) {
        return Err(bad("cust.kind"));
    }
    Ok(Cust {
        kind,
        name: o.text("name", 40)?,
        phone: o.text("phone", 20)?,
        rrn: o.text("rrn", 20)?,
        agent: o.text("agent", 40)?,
        agent_rel: o.text("agent_rel", 40)?,
        agent_phone: o.text("agent_phone", 20)?,
        agent_rrn: o.text("agent_rrn", 20)?,
        addr: o.text("addr", 200)?,
    })
}

fn read_deal(v: Option<&Value>) -> Result<Deal, ApiError> {
    let o = Obj::of(v, "deal")?;
    o.only(&DEAL_KEYS)?;
    Ok(Deal {
        agency: o.text("agency", 40)?,
        prev_car: o.pick("prev_car", |_| true)?,
        // 빈칸·하이픈이 섞여 올 수 있어 40자까지 받고, 다듬은 4~20자는 `check`가 봐요.
        serial: o.text("serial", 40)?,
        serial_later: o.flag("serial_later")?,
        usim_only: o.flag("usim_only")?,
        usim: o.text("usim", 40)?,
        route: o.text("route", 40)?,
        note: o.text("note", 500)?,
        memo: o.text("memo", 500)?,
        cash_in: o.money("cash_in")?,
        transfer: o.money("transfer")?,
        extra_in: o.money("extra_in")?,
        bank: o.text("bank", 40)?,
        account: o.text("account", 30)?,
        holder: o.text("holder", 40)?,
    })
}

fn read_as(v: Option<&Value>) -> Result<Option<AsWho>, ApiError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(_) => {
            let o = Obj::of(v, "as")?;
            o.only(&["place_id", "seller"])?;
            let place_id = match o.map.get("place_id") {
                Some(Value::Number(n)) => n.as_i64().ok_or_else(|| bad("as.place_id"))?,
                _ => return Err(bad("as.place_id")),
            };
            Ok(Some(AsWho {
                place_id,
                seller: o.text("seller", 40)?,
            }))
        }
    }
}

/// 몸 읽기(약속 1-1의 1번): 모양·모르는 칸·종류·제어 글자·길이·금액 범위. 틀리면 `bad_request` + `field`.
pub fn parse(v: &Value) -> Result<SlipBody, ApiError> {
    let top = Obj::of(Some(v), "")?;
    top.only(&[
        "req", "sale", "cust", "deal", "as", "dup_ok", "form", "price",
    ])?;
    let req = uuid(v.get("req"), "req")?;
    Ok(SlipBody {
        req,
        sale: read_sale(v.get("sale"))?,
        cust: read_cust(v.get("cust"))?,
        deal: read_deal(v.get("deal"))?,
        as_who: read_as(v.get("as"))?,
        dup_ok: top.flag("dup_ok")?,
        form: read_form(v.get("form"))?,
        price: match v.get("price") {
            None | Some(Value::Null) => None,
            Some(p) => Some(PriceReq::read(p).ok_or_else(|| bad("price"))?),
        },
    })
}

/// 인쇄 값의 열쇠(약속 1-7). 아홉 개 모두 있어야 해요.
const FORM_KEYS: [&str; 9] = [
    "kit_v",
    "docs",
    "age",
    "store_on",
    "date",
    "vals",
    "c",
    "n",
    "card_info",
];
/// 손님 값으로 보이는 열쇠의 앞(대소문자 무시).
const FORM_CUST: [&str; 6] = ["name", "phone", "rrn", "addr", "cust", "agent"];

/// 인쇄 값 읽기(약속 1-7·0-2). 틀리면 무엇이든 400 `bad_request` `field: "form"`.
/// 맞으면 다시 쓴 JSON 글(열쇠는 차례대로)을 돌려줘요.
pub fn read_form(v: Option<&Value>) -> Result<Option<String>, ApiError> {
    let v = match v {
        None | Some(Value::Null) => return Ok(None),
        Some(v) => v,
    };
    if !form_ok(v) {
        return Err(bad("form"));
    }
    let text = serde_json::to_string(v).map_err(|_| bad("form"))?;
    if text.len() > FORMS_FORM_MAX {
        return Err(bad("form"));
    }
    Ok(Some(text))
}

fn form_ok(v: &Value) -> bool {
    let Some(m) = v.as_object() else { return false };
    if m.len() != FORM_KEYS.len() || !FORM_KEYS.iter().all(|k| m.contains_key(*k)) {
        return false;
    }
    let kit_v = m["kit_v"].as_str().unwrap_or("");
    let docs_ok = m["docs"].as_array().is_some_and(|d| {
        (1..=FORMS_FORM_DOCS_MAX).contains(&d.len())
            && d.iter()
                .all(|k| k.as_str().is_some_and(crate::forms::kit::is_doc_key))
    });
    let c_ok = m["c"].as_object().is_some_and(|c| {
        c.len() <= FORMS_FORM_C_MAX && c.iter().all(|(k, v)| check_key(k) && v.is_boolean())
    });
    kit_v.len() <= FORMS_V_MAX
        && crate::forms::kit::is_v(kit_v)
        && docs_ok
        && matches!(m["age"].as_str(), Some("성인" | "청소년"))
        && m["store_on"].is_boolean()
        && m["date"].as_str().is_some_and(ymd_ok)
        && texts_ok(&m["vals"], FORMS_FORM_VALS_MAX)
        && c_ok
        && texts_ok(&m["n"], FORMS_FORM_N_MAX)
        && m["card_info"].as_str().is_some_and(form_text_ok)
}

/// `vals`·`n`: 값 열쇠 `^[A-Za-z][A-Za-z0-9_]{0,15}$`, 손님 열쇠 막기, 값은 200자까지 글.
fn texts_ok(v: &Value, max: usize) -> bool {
    v.as_object().is_some_and(|o| {
        o.len() <= max
            && o.iter()
                .all(|(k, v)| val_key(k) && !cust_key(k) && v.as_str().is_some_and(form_text_ok))
    })
}

/// 값 표·이름 열쇠: 영문으로 시작하고 영문·숫자·밑줄 16자까지(위치표 칸 이름 `model_serial`).
fn val_key(k: &str) -> bool {
    let b = k.as_bytes();
    (1..=16).contains(&b.len())
        && b[0].is_ascii_alphabetic()
        && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
}

fn check_key(k: &str) -> bool {
    (1..=16).contains(&k.len()) && k.bytes().all(|c| c.is_ascii_alphanumeric())
}

fn cust_key(k: &str) -> bool {
    let low = k.to_ascii_lowercase();
    FORM_CUST.iter().any(|p| low.starts_with(p))
}

/// 값 글: 200자까지, 줄바꿈 말고 제어 글자는 안 돼요.
fn form_text_ok(s: &str) -> bool {
    s.chars().count() <= FORMS_FORM_TEXT_MAX
        && !s
            .chars()
            .any(|c| c != '\n' && ((c as u32) < 0x20 || c == '\u{7f}'))
}

/// `YYYY-MM-DD`이고 있는 날.
fn ymd_ok(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let num = |r: std::ops::Range<usize>| -> Option<u32> {
        let t = &s[r];
        t.bytes()
            .all(|c| c.is_ascii_digit())
            .then(|| t.parse().ok())?
    };
    let (Some(y), Some(m), Some(d)) = (num(0..4), num(5..7), num(8..10)) else {
        return false;
    };
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap(y) => 29,
        2 => 28,
        _ => return false,
    };
    y >= 2000 && (1..=days).contains(&d)
}

/// 하이픈·빈칸을 뺀 숫자들(숫자 말고 다른 글자가 있으면 `None`).
fn digits(s: &str) -> Option<String> {
    let d: String = s
        .chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .collect();
    if d.bytes().all(|b| b.is_ascii_digit()) {
        Some(d)
    } else {
        None
    }
}

/// 일련번호 다듬기: 빈칸·하이픈을 빼고 대문자. 영문·숫자 4~20자가 아니면 `None`.
pub fn norm_serial(s: &str) -> Option<String> {
    let n: String = s
        .chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .collect::<String>()
        .to_ascii_uppercase();
    let ok = (4..=20).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_alphanumeric());
    ok.then_some(n)
}

/// 전화번호를 장부 꼴로(약속 1-3): 11자리 3-4-4, 10자리 3-3-4(02는 2-4-4), 9자리 02만 2-3-4.
pub fn phone_shape(s: &str) -> Option<String> {
    let d = digits(s)?;
    if !d.starts_with('0') {
        return None;
    }
    let seoul = d.starts_with("02");
    let cut = |a: usize, b: usize| Some(format!("{}-{}-{}", &d[..a], &d[a..a + b], &d[a + b..]));
    match (d.len(), seoul) {
        (11, false) => cut(3, 4),
        (10, true) => cut(2, 4),
        (10, false) => cut(3, 3),
        (9, true) => cut(2, 3),
        _ => None,
    }
}

/// 주민번호·법인번호를 장부 꼴로(약속 1-3): 숫자 13자리 → `XXXXXX-XXXXXXX`. 아니면 `None`.
pub fn rrn_shape(s: &str) -> Option<String> {
    let d = digits(s)?;
    (d.len() == 13).then(|| format!("{}-{}", &d[..6], &d[6..]))
}

/// 손님 전화번호로 받는지: 숫자 10~11자리이고 0으로 시작.
fn phone_ok(s: &str) -> bool {
    digits(s).is_some_and(|d| (10..=11).contains(&d.len()) && d.starts_with('0'))
}

fn leap(y: u32) -> bool {
    (y.is_multiple_of(4) && !y.is_multiple_of(100)) || y.is_multiple_of(400)
}

/// 주민번호(외국인 등록번호 포함)·법인번호 확인. 법인은 숫자 13자리만 봐요.
pub fn rrn_ok(s: &str, corp: bool) -> bool {
    let Some(d) = digits(s) else { return false };
    if d.len() != 13 {
        return false;
    }
    if corp {
        return true;
    }
    let n = |i: usize, j: usize| d[i..j].parse::<u32>().unwrap_or(0);
    let century = match d.as_bytes()[6] {
        b'1' | b'2' | b'5' | b'6' => 1900,
        b'3' | b'4' | b'7' | b'8' => 2000,
        _ => return false,
    };
    let (y, m, day) = (century + n(0, 2), n(2, 4), n(4, 6));
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap(y) => 29,
        2 => 28,
        _ => return false,
    };
    (1..=days).contains(&day)
}

/// 구분은 `개인`인데 주민번호로 보면 만 19세가 안 된 손님인지(화면 `minorAsAdult`와 같은 규칙, 전체 점검
/// SLIP-5). `kst_date`는 한국 날짜 `YYYY-MM-DD`. 주민번호나 날짜를 못 읽으면 `false`. 막는 검사가 아니라
/// 경고 한 줄에만 써요.
pub fn minor_as_adult(c: &Cust, kst_date: &str) -> bool {
    if c.kind != "개인" || !rrn_ok(&c.rrn, false) {
        return false;
    }
    let Some(d) = digits(&c.rrn) else {
        return false;
    };
    let t: Vec<&str> = kst_date.split('-').collect();
    let today = match t.as_slice() {
        [y, m, day] if y.len() == 4 && m.len() == 2 && day.len() == 2 => {
            match (y.parse::<u32>(), m.parse::<u32>(), day.parse::<u32>()) {
                (Ok(y), Ok(m), Ok(day)) => (y, m, day),
                _ => return false,
            }
        }
        _ => return false,
    };
    let n = |i: usize, j: usize| d[i..j].parse::<u32>().unwrap_or(0);
    let century = match d.as_bytes()[6] {
        b'1' | b'2' | b'5' | b'6' => 1900,
        _ => 2000,
    };
    let (y, m, day) = (century + n(0, 2), n(2, 4), n(4, 6));
    // 만 나이: 올해 생일이 아직이면 한 살 빼요. 태어난 해가 올해보다 뒤면(잘못 적은 번호) 미성년자로 봐요.
    let before_birthday = (today.1, today.2) < (m, day);
    (today.0 as i64 - y as i64 - i64::from(before_birthday)) < 19
}

/// 이름 칸(고객명·대리인·관계·은행·예금주) 규칙: 한글(완성된 글자)·영문·띄어쓰기와 법인 이름에 쓰는
/// `( ) . , & · - '`만, 글자가 하나는 있어야 해요. 숫자·자음만·다른 기호는 오타로 봐요(화면 `nameOk`와 같아요).
/// `digits_ok`(법인의 고객명 · 예금주)면 숫자도 받아요: 등록된 법인 이름에는 숫자가 들어갈 수 있어요(전체 점검 SLIP-10).
pub fn name_ok(s: &str, digits_ok: bool) -> bool {
    let t = s.trim();
    let hangul = |c: char| ('\u{AC00}'..='\u{D7A3}').contains(&c);
    let letter = |c: char| hangul(c) || c.is_ascii_alphabetic();
    !t.is_empty()
        && t.chars().any(letter)
        && t.chars().all(|c| {
            letter(c)
                || (digits_ok && c.is_ascii_digit())
                || c.is_whitespace()
                || ".,&·()'-".contains(c)
        })
}

/// 계좌: 숫자·하이픈·빈칸만, 숫자가 하나는 있어야 해요(화면 `accountOk`와 같아요).
pub fn account_ok(s: &str) -> bool {
    let t = s.trim();
    t.chars().any(|c| c.is_ascii_digit())
        && t.chars()
            .all(|c| c.is_ascii_digit() || c == '-' || c.is_whitespace())
}

/// 검사(약속 1-1의 3·4번)에서 처음 걸린 것: (칸, 화면 글). 차례는 손님 → 상품 → 접수 정보 → 금액이에요.
pub fn check(b: &SlipBody) -> Option<(String, &'static str)> {
    let fail = |f: &str, m: &'static str| Some((f.to_string(), m));
    let c = &b.cust;
    if c.name.trim().is_empty() {
        return fail("cust.name", "고객명을 적어 주세요");
    }
    if !name_ok(&c.name, c.corp()) {
        return fail("cust.name", "고객명은 한글·영문으로만 적어 주세요");
    }
    if c.phone.trim().is_empty() {
        return fail("cust.phone", "전화번호를 적어 주세요");
    }
    if !phone_ok(&c.phone) {
        return fail("cust.phone", "전화번호는 0으로 시작하는 10~11자리예요");
    }
    if c.rrn.trim().is_empty() {
        let m = if c.corp() {
            "법인번호를 적어 주세요"
        } else {
            "주민번호를 적어 주세요"
        };
        return fail("cust.rrn", m);
    }
    if !rrn_ok(&c.rrn, c.corp()) {
        let m = if c.corp() {
            "법인번호를 확인해 주세요"
        } else {
            "주민번호를 확인해 주세요"
        };
        return fail("cust.rrn", m);
    }
    if c.needs_agent() {
        let agent = [
            ("cust.agent", &c.agent),
            ("cust.agent_rel", &c.agent_rel),
            ("cust.agent_phone", &c.agent_phone),
            ("cust.agent_rrn", &c.agent_rrn),
        ];
        if let Some((f, _)) = agent.iter().find(|(_, v)| v.trim().is_empty()) {
            return fail(f, "법정대리인(대표) 정보를 모두 적어 주세요");
        }
        if !name_ok(&c.agent, false) {
            return fail(
                "cust.agent",
                "법정대리인(대표) 이름은 한글·영문으로만 적어 주세요",
            );
        }
        if !name_ok(&c.agent_rel, false) {
            return fail("cust.agent_rel", "관계는 한글·영문으로만 적어 주세요");
        }
        if !phone_ok(&c.agent_phone) {
            return fail("cust.agent_phone", "대리인 연락처를 확인해 주세요");
        }
        // 미성년자의 부모도 법인의 대표도 사람이라 주민번호 규칙으로 봐요.
        if !rrn_ok(&c.agent_rrn, false) {
            return fail("cust.agent_rrn", "대리인 주민번호를 확인해 주세요");
        }
    }
    let s = &b.sale;
    let d = &b.deal;
    if s.pay.is_empty() {
        return fail("sale.pay", "현금/할부를 골라 주세요");
    }
    if s.dc.is_empty() {
        return fail("sale.dc", "공시/선약을 골라 주세요");
    }
    if s.wired() {
        if s.plan.trim().is_empty() && !s.dev.contains("기타") {
            return fail("sale.plan", "인터넷 상품을 골라 주세요");
        }
    } else {
        if s.plan.trim().is_empty() {
            return fail("sale.plan", "요금제를 골라 주세요");
        }
        if !d.usim_only && s.dev.trim().is_empty() {
            return fail("sale.dev", "단말을 골라 주세요");
        }
    }
    if d.agency.trim().is_empty() {
        return fail("deal.agency", "대리점을 골라 주세요");
    }
    if !s.wired() {
        if s.typ == "이동" && !PREV_CARS.contains(&d.prev_car.as_str()) {
            return fail("deal.prev_car", "전 통신사를 골라 주세요");
        }
        if !d.usim_only && !d.serial_later {
            if d.serial.trim().is_empty() {
                return fail(
                    "deal.serial",
                    "일련번호를 적거나 [일련번호는 개통실이 채워요]를 눌러 주세요",
                );
            }
            if norm_serial(&d.serial).is_none() {
                return fail("deal.serial", "일련번호를 확인해 주세요");
            }
        }
        if !d.usim_only {
            // 추가지원금은 출고가 − 공시지원금까지예요(계산 파일의 한도, 전체 점검 CALC-3). 옛 앱 · 손으로 만든 몸이 더 크게
            // 보내면 장부의 할부원금이 0 아래로 가요(전체 점검 2차 MFLOWSALE-2). 공시가 출고가보다 큰 것은 알리기만 해요(CALC-5).
            if s.ext > (s.price - s.sup).max(0) {
                return fail(
                    "sale.ext",
                    "추가지원금이 출고가 − 공시지원금보다 커요. 상담을 다시 계산해 주세요",
                );
            }
            // 계산 파일처럼 출고가 − 공시 − 추가가 0 아래면 0이에요(지원금이 출고가보다 큰 단말).
            let left = (s.price - s.sup - s.ext).max(0) - s.card_amt - s.cash;
            // 현금 결제는 계산 파일이 10원 아래를 버려서(사장님 기본 검사) 0~9원 남을 수 있어요. 할부는 꼭 맞아요.
            let ok = if s.pay == "현금" {
                (0..=9).contains(&left)
            } else {
                left == s.p
            };
            if !ok {
                return fail("sale", "금액이 계산과 달라요. 상담을 다시 계산해 주세요");
            }
        }
    }
    // 은행·계좌·예금주는 비워도 되고, 적었으면 오타를 봐요(유선도).
    if !d.bank.trim().is_empty() && !name_ok(&d.bank, false) {
        return fail("deal.bank", "은행은 한글·영문으로만 적어 주세요");
    }
    if !d.account.trim().is_empty() && !account_ok(&d.account) {
        return fail("deal.account", "계좌는 숫자와 -만 적어 주세요");
    }
    if !d.holder.trim().is_empty() && !name_ok(&d.holder, c.corp()) {
        return fail("deal.holder", "예금주는 한글·영문으로만 적어 주세요");
    }
    None
}
