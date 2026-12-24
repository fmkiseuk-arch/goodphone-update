//! 스캐너 결과 JSON(`LiveScan`·`PhotoImport`)에서 앱이 쓰는 칸만 읽어요. 칸이 빠져도 읽혀요.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// 스캐너 목록의 폰 한 대.
#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ScanPhone {
    pub brand: String,
    pub number: String,
    pub source: String,
    pub original: Option<String>,
    pub raw: Option<String>,
    pub format: Option<String>,
    pub photo: Option<String>,
    pub code: Option<String>,
    pub gtin: Option<String>,
    pub doubt: Option<bool>,
    pub label: Option<ScanLabel>,
    pub label_doubt: Option<bool>,
    pub code_one_colour: Option<bool>,
    /// 모델 코드만으로 앱 표에서 낸 이름 `{model, colour, capacity}`(0.1.0, 이름 찾는 순서 ⑥). 그대로 날라요.
    pub code_name: Option<Value>,
    /// 네모 코드 앞 3자의 모델 `{model, colour: "", capacity: ""}`(완성본, 이름 찾는 순서 ⑦). 초안의 폰에 남아 입고 2/3 화면이 읽어요.
    /// 서버로는 안 가요(열쇠가 아니에요).
    pub matrix_name: Option<Value>,
    /// 자기 라벨의 갤럭시 색 줄에 `자가유통`이 있음(Task 11이 스캐너에 더해요).
    pub self_dist: Option<bool>,
    /// [붙여넣기]로 넣은 폰에만 있어요(스캐너는 안 줘요).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pasted: Option<Pasted>,
}

/// 붙인 글에서 읽은 것: 모델 글(서버가 상품 표에서 찾아요) · 이 폰의 비고 · 노란 글의 까닭(`zero`·`money`·`above`·`ask`, 화면만 써요).
#[derive(Deserialize, Serialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Pasted {
    pub name_text: Option<String>,
    pub note: Option<String>,
    pub doubts: Vec<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct ScanLabel {
    pub model: Option<String>,
    pub colour: Option<String>,
    pub capacity: Option<String>,
    pub key: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ScanDevice {
    pub model: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ScanResult {
    pub phones: Vec<ScanPhone>,
    pub label_keys: Option<Map<String, Value>>,
    pub device: Option<ScanDevice>,
}

/// 스캐너의 브랜드 글 → 약속의 `brand`.
pub fn brand_code(scanner: &str) -> Option<&'static str> {
    match scanner {
        "아이폰" | "apple" => Some("apple"),
        "갤럭시" | "samsung" => Some("samsung"),
        _ => None,
    }
}

/// [붙여넣기]로 넣은 폰의 `source`.
pub const PASTED: &str = "붙임";

/// 스캐너의 `source` → 약속의 `read`.
pub fn read_code(source: &str) -> Option<&'static str> {
    match source {
        "자동" => Some("auto"),
        "사진" => Some("photo"),
        // 붙여 넣은 번호도 박스를 찍은 것은 아니에요. 붙인 것인지는 `via`가 따로 말해요.
        "직접" | PASTED => Some("manual"),
        "고침" => Some("corrected"),
        _ => None,
    }
}

/// 사진 파일 이름: `label-`→`label`, `marked-`→`marked`. JPEG(`.jpg`·`.jpeg`)만.
pub fn photo_kind(path: &str) -> Option<&'static str> {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    let lower = name.to_lowercase();
    if !(lower.ends_with(".jpg") || lower.ends_with(".jpeg")) {
        return None;
    }
    if name.starts_with("label-") {
        Some("label")
    } else if name.starts_with("marked-") {
        Some("marked")
    } else {
        None
    }
}
