//! 번호와 사진 같이 보내기: 카톡 등으로 보내는 글(번호 목록).

use serde::{Deserialize, Serialize};

use crate::label::{Analysis, UnitGuess};

/// 찍는 화면의 최종 목록에 있는 폰 한 대(보내는 글을 만들 때 필요한 것만).
/// `source`: "자동", "사진", "직접"(손으로 넣음), "고침"(읽은 번호를 손으로 고침). `original`: 고치기 전에 읽힌 번호.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Listed {
    pub brand: String,
    pub number: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub original: Option<String>,
}

/// 그 폰에 붙은 바코드 정보: 번호로 찾고, 고친 번호면 고치기 전에 읽힌 번호로 찾아요.
fn unit_of<'a>(p: &Listed, analysis: &'a Analysis) -> Option<&'a UnitGuess> {
    let find = |n: &str| analysis.units.iter().find(|u| u.rep_no.as_deref() == Some(n));
    find(&p.number).or_else(|| p.original.as_deref().and_then(find))
}

/// 보내는 글. 첫 줄은 몇 대인지, 그 아래로 한 줄에 한 대씩:
/// `번호. 브랜드 폰클번호 · 모델 코드 · 상품 바코드 (직접 넣음 / 고침)`.
/// 모델 코드(갤럭시 "SMS942EV", 아이폰 부품 번호)와 상품 바코드는 읽힌 것만 적어요. 받는 사람이 모델·색상·용량을 가릴 수 있어요.
pub fn share_text(phones: &[Listed], analysis: &Analysis) -> String {
    let count = |b: &str| phones.iter().filter(|p| p.brand == b).count();
    let brands: Vec<String> = ["아이폰", "갤럭시"]
        .iter()
        .filter(|b| count(b) > 0)
        .map(|b| format!("{b} {}", count(b)))
        .collect();
    let mut lines = vec![if brands.is_empty() {
        format!("굳폰 재고 {}대", phones.len())
    } else {
        format!("굳폰 재고 {}대 ({})", phones.len(), brands.join(" · "))
    }];
    for (i, p) in phones.iter().enumerate() {
        let mut line = format!("{}. {} {}", i + 1, p.brand, p.number);
        if let Some(u) = unit_of(p, analysis) {
            if let Some(code) = u.code.as_ref().or(u.model.as_ref()) {
                line.push_str(&format!(" · {code}"));
            }
            if let Some(ean) = &u.ean {
                line.push_str(&format!(" · 상품 {ean}"));
            }
        }
        match (p.source.as_str(), p.original.as_deref()) {
            ("직접", _) => line.push_str(" (직접 넣음)"),
            ("고침", Some(read)) => line.push_str(&format!(" (고침, 읽힌 번호 {read})")),
            ("고침", None) => line.push_str(" (고침)"),
            _ => {}
        }
        lines.push(line);
    }
    lines.join("\n")
}
