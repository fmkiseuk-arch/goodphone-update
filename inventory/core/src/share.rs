//! 번호와 사진 같이 보내기: 카톡 등으로 보내는 글(번호 목록).

use serde::{Deserialize, Serialize};

use crate::label::{Analysis, UnitGuess};

/// 찍는 화면의 최종 목록에 있는 폰 한 대(보내는 글을 만들 때 필요한 것만).
/// `source`: "자동", "사진", "직접"(손으로 넣음), "고침"(읽은 번호를 손으로 고침). `original`: 고치기 전에 읽힌 번호.
/// 0.0.13부터: `name` = 이름표의 이름("모델 색상 용량", 결과 화면이 이름표에서 찾아 넣어요),
/// `code` = 찍는 화면이 정한 모델 코드(그 번호 바코드의 앞부분), `doubt` = 찍는 화면이 열쇠를 정한 결과인지의 표시(true/false가 있으면 0.0.13 결과).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct Listed {
    pub brand: String,
    pub number: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub original: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub doubt: Option<bool>,
}

/// 그 폰에 붙은 바코드 정보: 번호로 찾고, 고친 번호면 고치기 전에 읽힌 번호로 찾아요(0.0.12 결과).
fn unit_of<'a>(p: &Listed, analysis: &'a Analysis) -> Option<&'a UnitGuess> {
    let find = |n: &str| analysis.units.iter().find(|u| u.rep_no.as_deref() == Some(n));
    find(&p.number).or_else(|| p.original.as_deref().and_then(find))
}

/// 이름표의 이름(빈칸뿐이면 없는 것).
fn name_of(p: &Listed) -> Option<&str> {
    p.name.as_deref().map(str::trim).filter(|n| !n.is_empty())
}

/// 모델 코드. 0.0.13 결과(`doubt`가 있어요)는 찍는 화면이 정한 것만 써요: 고친 번호가 다른 박스 번호이면
/// 읽힌 박스의 코드를 빌려 쓰지 않게(두 글자까지 고친 것은 찍는 화면이 읽힌 박스의 코드를 이미 붙여 줘요).
/// 0.0.12 결과는 그때처럼 분석에서 찾아요.
fn code_of<'a>(p: &'a Listed, analysis: &'a Analysis) -> Option<&'a str> {
    if p.doubt.is_some() {
        return p.code.as_deref();
    }
    p.code.as_deref().or_else(|| unit_of(p, analysis).and_then(|u| u.code.as_deref()))
}

/// 보내는 글. 첫 줄은 몇 대인지, 그 아래로 한 대씩 빈 줄로 나눠서:
/// `번호. 모델 (직접 넣음 / 고침)`, 빈 줄, 폰클번호만 있는 줄(카톡에서 두 번 눌러 번호만 바로 복사해요).
/// 모델은 이름(브랜드로 시작하지 않으면 브랜드를 앞에 붙여요), 이름이 없으면 `브랜드 모델 코드`, 그것도 없으면 브랜드만.
/// 이름이 하나라도 있으면 목록 끝에 빈 줄 하나, `모델별 대수`, 모델마다 한 줄 `· 이름 n대`
/// (많은 순, 같으면 먼저 나온 순, 이름이 없는 폰은 `모델 모름`). 0.1.0 시험3 사장님: 번호 목록이 먼저, 요약은 줄을 나눠서.
/// 2026-12-11 사장님: 한 줄에 번호와 이름을 이어 쓰면 길어서 잘려 보이고 번호만 복사하기 어려워요 → 모델 줄, 그 아래 번호 줄.
/// 이름은 사장님이 이름표에 적은 것, 모델 코드는 **그 번호의 바코드 자체에서 나온 것**("SMS942EV")만 적어요.
/// 상품 바코드·IMEI 숫자는 적지 않아요(그 정보는 같이 보내는 라벨 사진에 찍혀 있어요).
pub fn share_text(phones: &[Listed], analysis: &Analysis) -> String {
    let count = |b: &str| phones.iter().filter(|p| p.brand == b).count();
    let brands: Vec<String> = ["아이폰", "갤럭시"]
        .iter()
        .filter(|b| count(b) > 0)
        .map(|b| format!("{b} {}", count(b)))
        .collect();
    let mut blocks = vec![if brands.is_empty() {
        format!("굳폰 재고 {}대", phones.len())
    } else {
        format!("굳폰 재고 {}대 ({})", phones.len(), brands.join(" · "))
    }];
    for (i, p) in phones.iter().enumerate() {
        let model = match (name_of(p), code_of(p, analysis)) {
            (Some(name), _) if name.starts_with(p.brand.as_str()) => name.to_string(),
            (Some(name), _) => format!("{} {name}", p.brand),
            (None, Some(code)) => format!("{} {code}", p.brand),
            (None, None) => p.brand.clone(),
        };
        let mark = match (p.source.as_str(), p.original.as_deref()) {
            ("직접", _) => " (직접 넣음)".to_string(),
            ("고침", Some(read)) => format!(" (고침, 읽힌 번호 {read})"),
            ("고침", None) => " (고침)".to_string(),
            _ => String::new(),
        };
        blocks.push(format!("{}. {model}{mark}\n\n{}", i + 1, p.number));
    }
    if phones.iter().any(|p| name_of(p).is_some()) {
        let mut models: Vec<(&str, usize)> = Vec::new();
        for p in phones {
            let name = name_of(p).unwrap_or("모델 모름");
            match models.iter_mut().find(|(n, _)| *n == name) {
                Some(found) => found.1 += 1,
                None => models.push((name, 1)),
            }
        }
        models.sort_by(|a, b| b.1.cmp(&a.1)); // 안정 정렬이라 같은 수는 먼저 나온 순서 그대로예요
        let mut summary = vec!["모델별 대수".to_string()];
        summary.extend(models.iter().map(|(name, n)| format!("· {name} {n}대")));
        blocks.push(summary.join("\n"));
    }
    blocks.join("\n\n")
}
