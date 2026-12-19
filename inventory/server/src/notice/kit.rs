//! 안내장 문구 파일 검사(판매 ③-2 설계 5-2 · 5-3). 화면 `notice-kit.js`의 `checkNotice`와 **같은 차례**로 보고,
//! 처음 걸린 것 하나만 돌려줘요. 차례와 정답은 둘이 함께 쓰는 `pc/test/notice-kit-check.json`에 있어요.
//! 서버는 모양·이름·종류·한도만 봐요(토큰·꾸미기 표지는 화면이 봐요). 오류 글에 문구를 넣지 않아요.

use crate::forms::kit::{
    is_v, KitFault, MSG_LONG, MSG_MANY, MSG_NEED, MSG_RANGE, MSG_SHAPE, MSG_UNKNOWN,
};
use crate::limits::{
    FORMS_V_MAX, NOTICE_LINE_MAX, NOTICE_LIST_MAX, NOTICE_NUM_MAX, NOTICE_TEXT_MAX,
};
use serde_json::{Map, Number, Value};

/// 문구 파일의 `kind`.
pub const KIND: &str = "gp-notice";
/// 통신사 열쇠(`*` = 모든 통신사).
pub const CARS: [&str; 4] = ["*", "SKT", "KT", "LGUPLUS"];

pub const MSG_KIND: &str = "안내장 문구 파일이 아니에요";
pub const MSG_ITEM: &str = "모르는 항목이에요";
pub const MSG_CAR: &str = "모르는 통신사예요";

const TOP_KEYS: [&str; 3] = ["kind", "v", "vals"];

/// 항목 값의 종류.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// 정수 0 ~ 10,000,000.
    Num,
    /// 글 1,500자.
    Text,
    /// 글 0 ~ 12줄, 줄마다 600자.
    List,
}

/// 항목 이름과 종류(설계 5-2 표). 화면 `NOTICE_ITEMS`와 같아요.
pub const ITEMS: [(&str, Kind); 48] = [
    ("휴대폰 약정 개월", Kind::Num),
    ("인터넷TV 약정 개월", Kind::Num),
    ("휴대폰 유지일", Kind::Num),
    ("계약서 인터넷TV 유지일", Kind::Num),
    ("교환 가능 일수", Kind::Num),
    ("가이드라인", Kind::Num),
    ("회사 이름", Kind::Text),
    ("개인정보 보관", Kind::Text),
    ("손해 배상", Kind::Text),
    ("요금제 미유지 위약금", Kind::Text),
    ("부가 미유지 위약금", Kind::Text),
    ("카톡 채널", Kind::Text),
    ("DC카드 보증금", Kind::Text),
    ("제휴카드 할부 수수료", Kind::Text),
    ("보험 가입 기한", Kind::Text),
    ("유심 새것", Kind::Text),
    ("유심 eSIM", Kind::Text),
    ("유심 기존", Kind::Text),
    ("견적 동의", Kind::Text),
    ("안내장 제목", Kind::Text),
    ("안내장 휴대폰", Kind::Text),
    ("안내장 인터넷TV", Kind::Text),
    ("안내장 요금제 주의", Kind::Text),
    ("안내장 요금제 유지", Kind::Text),
    ("요금제 안내", Kind::Text),
    ("안내장 가이드라인", Kind::Text),
    ("부가 주의", Kind::Text),
    ("부가서비스", Kind::Text),
    ("부가 경고", Kind::Text),
    ("안내장 아래 띠", Kind::Text),
    ("동의서 제목", Kind::Text),
    ("동의서 머리말", Kind::Text),
    ("동의서 경고", Kind::Text),
    ("동의서 동의", Kind::Text),
    ("DC 본문", Kind::Text),
    ("DC 동의", Kind::Text),
    ("제휴 머리", Kind::Text),
    ("제휴 지원금", Kind::Text),
    ("제휴 동의", Kind::Text),
    ("견적 유의사항", Kind::List),
    ("안내사항", Kind::List),
    ("동의서 질문", Kind::List),
    ("DC 인정 조건", Kind::List),
    ("DC 미인정 조건", Kind::List),
    ("제휴 조건", Kind::List),
    ("제휴 안내사항", Kind::List),
    ("선택약정 요금제", Kind::List),
    ("공통지원 요금제", Kind::List),
];

/// 검사를 지난 문구 파일에서 서버가 쓰는 것.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoticeInfo {
    pub v: String,
    /// `vals`의 항목 수.
    pub keys: usize,
}

type R<T> = Result<T, KitFault>;

fn bad<T>(field: &str, msg: &'static str) -> R<T> {
    Err(KitFault {
        field: field.to_string(),
        msg,
    })
}

fn kind_of(name: &str) -> Option<Kind> {
    ITEMS.iter().find(|(n, _)| *n == name).map(|(_, k)| *k)
}

/// 정수인가(14.0처럼 소수 0도 정수예요. 화면 JSON은 둘을 가르지 못해요).
fn num_ok(n: &Number) -> bool {
    if let Some(i) = n.as_i64() {
        return (0..=NOTICE_NUM_MAX).contains(&i);
    }
    if n.as_u64().is_some() {
        return false;
    }
    n.as_f64()
        .is_some_and(|x| x.fract() == 0.0 && (0.0..=NOTICE_NUM_MAX as f64).contains(&x))
}

/// 한 값(통신사 하나 또는 통신사 없는 값)의 종류·한도.
fn value(field: &str, kind: Kind, v: &Value) -> R<()> {
    match kind {
        Kind::Num => match v {
            Value::Number(n) if num_ok(n) => Ok(()),
            Value::Number(_) => bad(field, MSG_RANGE),
            _ => bad(field, MSG_SHAPE),
        },
        Kind::Text => match v {
            Value::String(s) if s.chars().count() > NOTICE_TEXT_MAX => bad(field, MSG_LONG),
            Value::String(_) => Ok(()),
            _ => bad(field, MSG_SHAPE),
        },
        Kind::List => {
            let Value::Array(a) = v else {
                return bad(field, MSG_SHAPE);
            };
            if a.len() > NOTICE_LIST_MAX {
                return bad(field, MSG_MANY);
            }
            for (i, x) in a.iter().enumerate() {
                let f = format!("{field}.{i}");
                match x {
                    Value::String(s) if s.chars().count() > NOTICE_LINE_MAX => {
                        return bad(&f, MSG_LONG)
                    }
                    Value::String(_) => {}
                    _ => return bad(&f, MSG_SHAPE),
                }
            }
            Ok(())
        }
    }
}

fn vals(m: &Map<String, Value>) -> R<()> {
    for (name, v) in m {
        let field = format!("vals.{name}");
        let Some(kind) = kind_of(name) else {
            return bad(&field, MSG_ITEM);
        };
        match v {
            Value::Object(cars) => {
                if cars.is_empty() {
                    return bad(&field, MSG_SHAPE);
                }
                for (car, x) in cars {
                    let f = format!("{field}.{car}");
                    if !CARS.contains(&car.as_str()) {
                        return bad(&f, MSG_CAR);
                    }
                    value(&f, kind, x)?;
                }
            }
            _ => value(&field, kind, v)?,
        }
    }
    Ok(())
}

/// 문구 파일 글을 검사해요. 차례: JSON → 맨 위 객체 → kind → 모르는 맨 위 열쇠 → v → vals → 항목마다.
pub fn check(text: &str) -> R<NoticeInfo> {
    let Ok(root) = serde_json::from_str::<Value>(text) else {
        return bad("", MSG_SHAPE);
    };
    let Value::Object(top) = root else {
        return bad("", MSG_SHAPE);
    };
    if top.get("kind").and_then(Value::as_str) != Some(KIND) {
        return bad("kind", MSG_KIND);
    }
    if let Some(k) = top.keys().find(|k| !TOP_KEYS.contains(&k.as_str())) {
        return bad(k, MSG_UNKNOWN);
    }
    let v = match top.get("v") {
        None => return bad("v", MSG_NEED),
        Some(Value::String(s)) if is_v(s) => s.clone(),
        Some(_) => return bad("v", MSG_SHAPE),
    };
    if v.chars().count() > FORMS_V_MAX {
        return bad("v", MSG_LONG);
    }
    let m = match top.get("vals") {
        None => return bad("vals", MSG_NEED),
        Some(Value::Object(m)) => m,
        Some(_) => return bad("vals", MSG_SHAPE),
    };
    vals(m)?;
    Ok(NoticeInfo { v, keys: m.len() })
}
