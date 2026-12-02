//! 사진에서 읽은 바코드들을 라벨(한 대)별로 묶고, 한 대가 무엇인지 추정해요.
//! 규칙은 임시예요. 실제 박스 라벨 보고서를 본 뒤 계획 2에서 확정해요.

use serde::{Deserialize, Serialize};

use crate::codes::{classify, galaxy_rep_no, Kind};

/// 카메라가 읽은 바코드 하나. `bbox` = 왼쪽, 위, 오른쪽, 아래(사진 픽셀).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Read {
    pub raw: String,
    pub format: String,
    pub bbox: [f32; 4],
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum Brand {
    Apple,
    Samsung,
    Unknown,
}

/// 라벨 하나를 보고 추정한 한 대.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct UnitGuess {
    pub brand: Brand,
    pub rep_no: Option<String>,
    pub imeis: Vec<String>,
    pub serial: Option<String>,
    pub model: Option<String>,
    pub ean: Option<String>,
    pub others: Vec<String>,
    pub problems: Vec<String>,
    pub bbox: [f32; 4],
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Analysis {
    pub units: Vec<UnitGuess>,
    pub not_phone: Vec<UnitGuess>,
}

const TWO_LABELS: &str = "한 라벨에 일련번호가 여러 개예요. 라벨 두 개가 붙었을 수 있어요";

fn width(b: &[f32; 4]) -> f32 {
    b[2] - b[0]
}
fn height(b: &[f32; 4]) -> f32 {
    b[3] - b[1]
}

/// 두 바코드가 같은 라벨인지: 가로로 충분히 겹치고, 세로 간격이 바코드 높이의 1.5배 이하.
fn same_label(a: &[f32; 4], b: &[f32; 4]) -> bool {
    let overlap_x = a[2].min(b[2]) - a[0].max(b[0]);
    let gap_y = (a[1].max(b[1]) - a[3].min(b[3])).max(0.0);
    overlap_x >= 0.5 * width(a).min(width(b)) && gap_y <= 1.5 * height(a).max(height(b))
}

fn find(parent: &mut [usize], i: usize) -> usize {
    let mut root = i;
    while parent[root] != root {
        root = parent[root];
    }
    let mut cur = i;
    while parent[cur] != root {
        let next = parent[cur];
        parent[cur] = root;
        cur = next;
    }
    root
}

/// 같은 라벨의 바코드끼리 묶은 번호(입력 순서의 인덱스) 목록.
pub fn group_reads(reads: &[Read]) -> Vec<Vec<usize>> {
    let mut parent: Vec<usize> = (0..reads.len()).collect();
    for i in 0..reads.len() {
        for j in (i + 1)..reads.len() {
            if same_label(&reads[i].bbox, &reads[j].bbox) {
                let (a, b) = (find(&mut parent, i), find(&mut parent, j));
                if a != b {
                    parent[b] = a;
                }
            }
        }
    }
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut root_slot: Vec<Option<usize>> = vec![None; reads.len()];
    for i in 0..reads.len() {
        let root = find(&mut parent, i);
        match root_slot[root] {
            Some(slot) => groups[slot].push(i),
            None => {
                root_slot[root] = Some(groups.len());
                groups.push(vec![i]);
            }
        }
    }
    groups
}

fn push_unique(list: &mut Vec<String>, v: String) {
    if !list.contains(&v) {
        list.push(v);
    }
}

/// 한 라벨의 바코드들로 한 대를 추정해요.
pub fn guess_unit(reads: &[Read]) -> UnitGuess {
    let mut imeis = Vec::new();
    let (mut a10, mut a11, mut a12) = (Vec::new(), Vec::new(), Vec::new());
    let (mut samsung_model, mut apple_part, mut ean) = (None, None, None);
    let mut others = Vec::new();
    let mut problems = Vec::new();
    let mut bbox = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];

    for read in reads {
        bbox = [
            bbox[0].min(read.bbox[0]),
            bbox[1].min(read.bbox[1]),
            bbox[2].max(read.bbox[2]),
            bbox[3].max(read.bbox[3]),
        ];
        let (kind, v) = classify(&read.raw);
        match kind {
            Kind::Imei => push_unique(&mut imeis, v),
            Kind::Alnum10 => push_unique(&mut a10, v),
            Kind::Alnum11 => push_unique(&mut a11, v),
            Kind::Alnum12 => push_unique(&mut a12, v),
            Kind::SamsungModel => samsung_model = samsung_model.or(Some(v)),
            Kind::ApplePart => apple_part = apple_part.or(Some(v)),
            Kind::Ean13 => ean = ean.or(Some(v)),
            Kind::Other => {
                if v.len() == 15 && v.bytes().all(|b| b.is_ascii_digit()) {
                    problems.push(format!("IMEI 검증 숫자가 안 맞아요: {v}"));
                }
                push_unique(&mut others, v);
            }
        }
    }

    let brand = if samsung_model.is_some() {
        Brand::Samsung
    } else if apple_part.is_some() || !a10.is_empty() {
        Brand::Apple
    } else {
        Brand::Unknown
    };

    let serial = match brand {
        Brand::Apple => a10
            .first()
            .cloned()
            .or_else(|| a11.iter().find(|s| s.starts_with('S')).map(|s| s[1..].to_string()))
            .or_else(|| a12.first().cloned()),
        Brand::Samsung => a11.first().cloned(),
        Brand::Unknown => a10.first().or(a11.first()).or(a12.first()).cloned(),
    };

    let rep_no = match brand {
        Brand::Apple => serial.clone(),
        Brand::Samsung => imeis.first().and_then(|i| galaxy_rep_no(i)),
        Brand::Unknown => imeis.first().map(|i| i[8..].to_string()),
    };

    let serial_candidates = a10.len() + a11.len() + a12.len();
    if serial_candidates >= 2 || imeis.len() >= 3 {
        problems.push(TWO_LABELS.to_string());
    }

    if reads.is_empty() {
        bbox = [0.0; 4];
    }

    UnitGuess {
        brand,
        rep_no,
        imeis,
        serial,
        model: samsung_model.or(apple_part),
        ean,
        others,
        problems,
        bbox,
    }
}

fn area(b: &[f32; 4]) -> f32 {
    width(b) * height(b)
}

/// 같은 값 중복을 지우고(가장 큰 상자 하나), 라벨별로 묶고, 한 대씩 추정해요.
/// IMEI도 일련번호도 없는 묶음(택배 송장 등)은 `not_phone`으로 따로 둬요.
pub fn analyze(reads: &[Read]) -> Analysis {
    let mut unique: Vec<Read> = Vec::new();
    for read in reads {
        match unique.iter_mut().find(|u| u.raw.trim() == read.raw.trim()) {
            Some(existing) => {
                if area(&read.bbox) > area(&existing.bbox) {
                    *existing = read.clone();
                }
            }
            None => unique.push(read.clone()),
        }
    }

    let mut out = Analysis { units: Vec::new(), not_phone: Vec::new() };
    for group in group_reads(&unique) {
        let members: Vec<Read> = group.iter().map(|&i| unique[i].clone()).collect();
        let unit = guess_unit(&members);
        if unit.imeis.is_empty() && unit.serial.is_none() {
            out.not_phone.push(unit);
        } else {
            out.units.push(unit);
        }
    }
    out
}
