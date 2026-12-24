//! 단가표 한 판의 모양(설계 5-3). 돈은 모두 원 단위 정수예요(시세표 만원 × 10,000).
//! 통신사 열쇠는 `"SK"`·`"KT"`·`"LG"`, 유형 열쇠는 `"mnp"`(번호이동)·`"chg"`(기기변경)·`"new"`(신규)예요.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::collections::BTreeMap;

/// 지역 → 읽는 탭 이름(설계 3장). 이 세 탭만 풀어요(세종은 따로 쓰는 시세표, 사장님 2026-12-19).
pub const TABS: [(&str, &str); 3] = [
    ("서울", "시세표 서울"),
    ("충청", "시세표 충청"),
    ("세종", "시세표 세종"),
];

/// 한 지역에 남기는 읽지 못한 줄 수(그 너머는 수만 세요).
pub const SKIP_KEEP: usize = 200;

/// 통신사별 값.
pub type ByCar<T> = BTreeMap<String, T>;

/// 가격 칸 값: 원 · 재고없음 · 문의.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Val {
    Won(i64),
    Out,
    Ask,
}

impl Serialize for Val {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Val::Won(w) => s.serialize_i64(*w),
            Val::Out => s.serialize_str("없음"),
            Val::Ask => s.serialize_str("문의"),
        }
    }
}

impl<'de> Deserialize<'de> for Val {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        match serde_json::Value::deserialize(d)? {
            serde_json::Value::Number(n) => n
                .as_i64()
                .map(Val::Won)
                .ok_or_else(|| D::Error::custom("원은 정수예요")),
            serde_json::Value::String(s) if s == "없음" => Ok(Val::Out),
            serde_json::Value::String(s) if s == "문의" => Ok(Val::Ask),
            _ => Err(D::Error::custom("가격 칸 값이 아니에요")),
        }
    }
}

/// 가격 줄 하나(엑셀 줄 번호 · 통신사별 이름 · 통신사별 유형 값).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PRow {
    pub row: u32,
    pub names: ByCar<String>,
    pub cells: ByCar<BTreeMap<String, Val>>,
}

/// 블록(기종 무리) 하나: 머리 줄 번호 · 통신사별 요금제 조건 글과 월정액 · 머리글 메모 · 가격 줄들.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Block {
    pub head: u32,
    pub cond: ByCar<String>,
    pub fee: ByCar<Option<i64>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub note: ByCar<BTreeMap<String, String>>,
    pub rows: Vec<PRow>,
}

/// 부가서비스 미가입 추가금 한 줄(`add`가 없으면 "금액 없음").
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Addon {
    pub car: String,
    pub name: String,
    pub add: Option<i64>,
}

/// 읽지 못한 줄·칸(`col`은 `J16` 꼴 칸 주소, 줄 전체면 없음). 칸 값은 담지 않아요.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Skip {
    pub row: u32,
    pub col: Option<String>,
    pub why: String,
}

/// 한 지역(탭) 결과.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Region {
    pub tab: String,
    pub blocks: Vec<Block>,
    pub addons: Vec<Addon>,
    /// 처음 `SKIP_KEEP`개만.
    pub skipped: Vec<Skip>,
    /// 읽지 못한 것 전체 수.
    pub skip_n: u32,
}

impl Region {
    /// 엑셀 줄 번호로 가격 줄 찾기(블록과 함께).
    pub fn find_row(&self, row: u32) -> Option<(&Block, &PRow)> {
        self.blocks
            .iter()
            .find_map(|b| b.rows.iter().find(|r| r.row == row).map(|r| (b, r)))
    }
}

/// 단가표 한 판(지역 열쇠 `"서울"`·`"충청"`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Book {
    pub regions: BTreeMap<String, Region>,
}
