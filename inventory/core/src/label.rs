//! 사진에서 읽은 바코드들을 라벨(한 대)별로 묶고, 한 대가 무엇인지 추정해요.
//! 규칙은 임시예요. 실제 박스 라벨 보고서를 본 뒤 계획 2에서 확정해요.

use serde::{Deserialize, Serialize};

use crate::codes::{classify, samsung_kr_serial, Kind};

/// 카메라가 읽은 바코드 하나. `bbox` = 왼쪽, 위, 오른쪽, 아래(사진 픽셀).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Read {
    pub raw: String,
    pub format: String,
    pub bbox: [f32; 4],
    /// 훑기에서 그 값을 확정한 때(시작부터 ms). 한 장 찍기에는 없어요.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub t_ms: Option<u64>,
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
    /// 이 라벨에서 읽은 바코드 원문(위에서 아래 순서)
    pub raws: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Analysis {
    pub units: Vec<UnitGuess>,
    pub not_phone: Vec<UnitGuess>,
}

/// 바코드 하나를 나눠요. 네모난 2차원 코드(데이터매트릭스·QR)는 폰 번호로 쓰지 않아요.
/// 실제 라벨의 IMEI·일련번호는 모두 줄 바코드(Code128)였어요. 갤럭시 라벨의 데이터매트릭스("AXE…")는
/// 11자리라 아이폰 일련번호처럼 보여서 따로 한 대로 세는 일이 있었어요(2026-12-02).
fn classify_read(read: &Read) -> (Kind, String) {
    let (kind, v) = classify(&read.raw);
    match read.format.as_str() {
        "DATA_MATRIX" | "QR_CODE" | "AZTEC" | "PDF417" => (Kind::Other, v),
        _ => (kind, v),
    }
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
    let stacked = overlap_x >= 0.5 * width(a).min(width(b)) && gap_y <= 1.5 * height(a).max(height(b));
    // 같은 줄에 나란히: 위아래로 절반 넘게 겹치고, 옆 간격이 바코드 높이의 2.5배 이하
    // (아이폰 라벨은 왼쪽 줄 EID·일련번호·IMEI1, 오른쪽 줄 UPC·IMEI2로 나뉘어 있어요)
    let overlap_y = a[3].min(b[3]) - a[1].max(b[1]);
    let gap_x = (a[0].max(b[0]) - a[2].min(b[2])).max(0.0);
    let side_by_side = overlap_y >= 0.5 * height(a).min(height(b)) && gap_x <= 2.5 * height(a).max(height(b));
    stacked || side_by_side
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
    let mut kr_serials: Vec<String> = Vec::new();
    let mut raws: Vec<String> = Vec::new();
    let (mut a10, mut a11, mut a12) = (Vec::new(), Vec::new(), Vec::new());
    let (mut samsung_model, mut apple_part, mut ean) = (None, None, None);
    let mut others = Vec::new();
    let mut problems = Vec::new();
    let mut bbox = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];

    // 라벨 위쪽 바코드부터 봐요. 그래야 위에 있는 IMEI(IMEI1)가 대표 번호가 돼요.
    let mut ordered: Vec<&Read> = reads.iter().collect();
    ordered.sort_by(|a, b| {
        a.bbox[1]
            .partial_cmp(&b.bbox[1])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.bbox[0].partial_cmp(&b.bbox[0]).unwrap_or(std::cmp::Ordering::Equal))
    });

    for read in ordered {
        bbox = [
            bbox[0].min(read.bbox[0]),
            bbox[1].min(read.bbox[1]),
            bbox[2].max(read.bbox[2]),
            bbox[3].max(read.bbox[3]),
        ];
        push_unique(&mut raws, read.raw.trim().to_string());
        let (kind, v) = classify_read(read);
        match kind {
            Kind::Imei => push_unique(&mut imeis, v),
            Kind::Alnum10 => push_unique(&mut a10, v),
            Kind::Alnum11 => push_unique(&mut a11, v),
            Kind::Alnum12 => push_unique(&mut a12, v),
            Kind::SamsungModel => samsung_model = samsung_model.or(Some(v)),
            Kind::ApplePart => apple_part = apple_part.or(Some(v)),
            Kind::Ean13 => ean = ean.or(Some(v)),
            Kind::SamsungKr => {
                if let Some(s) = samsung_kr_serial(&v) {
                    push_unique(&mut kr_serials, s);
                }
            }
            Kind::Other => {
                if v.len() == 15 && v.bytes().all(|b| b.is_ascii_digit()) {
                    problems.push(format!("IMEI 검증 숫자가 안 맞아요: {v}"));
                }
                push_unique(&mut others, v);
            }
        }
    }

    // 아이폰 일련번호 바코드는 앞에 "S"가 붙어요("(S) Serial No."). 모델 번호는 바코드가 없어요(2026-12-02 아이폰 18 Pro).
    let apple_s_serial = a11.iter().find(|s| s.starts_with('S')).map(|s| s[1..].to_string());
    let samsung_ean = ean.as_deref().is_some_and(|e| e.starts_with("880609"));
    let brand = if samsung_model.is_some() || !kr_serials.is_empty() || samsung_ean {
        Brand::Samsung
    } else if apple_part.is_some() || !a10.is_empty() || apple_s_serial.is_some() {
        Brand::Apple
    } else {
        Brand::Unknown
    };

    let serial = match brand {
        Brand::Apple => a10.first().cloned().or(apple_s_serial).or_else(|| a12.first().cloned()),
        Brand::Samsung => kr_serials.first().cloned().or_else(|| a11.first().cloned()),
        Brand::Unknown => a10.first().or(a11.first()).or(a12.first()).cloned(),
    };

    let rep_no = match brand {
        Brand::Apple => serial.clone(),
        // 폰클 7자리는 IMEI 뒤 7자리가 아니었어요(2026-12-02 갤럭시 A17). 국내 라벨 바코드에서만 꺼내요.
        Brand::Samsung => kr_serials.first().cloned(),
        Brand::Unknown => imeis.first().map(|i| i[8..].to_string()),
    };

    let serial_candidates = a10.len() + a11.len() + a12.len() + kr_serials.len();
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
        raws,
    }
}

fn area(b: &[f32; 4]) -> f32 {
    width(b) * height(b)
}

fn center_inside(p: &[f32; 4], q: &[f32; 4]) -> bool {
    let (cx, cy) = ((p[0] + p[2]) / 2.0, (p[1] + p[3]) / 2.0);
    cx >= q[0] && cx <= q[2] && cy >= q[1] && cy <= q[3]
}

/// 겹친 조각에서 두 번 읽힌 같은 바코드인지: 겹치는 비율(IoU) 0.3 이상이거나 한쪽 가운데가 다른 쪽 안.
/// 같은 모델 박스들의 모델·상품 바코드는 값이 같아도 위치가 달라서 따로 남아요.
fn same_spot(a: &[f32; 4], b: &[f32; 4]) -> bool {
    let iw = (a[2].min(b[2]) - a[0].max(b[0])).max(0.0);
    let ih = (a[3].min(b[3]) - a[1].max(b[1])).max(0.0);
    let inter = iw * ih;
    let union = area(a) + area(b) - inter;
    let iou = if union > 0.0 { inter / union } else { 0.0 };
    iou >= 0.3 || center_inside(a, b) || center_inside(b, a)
}

/// 같은 자리의 같은 값 중복을 지우고(가장 큰 상자 하나), 라벨별로 묶고, 한 대씩 추정해요.
/// IMEI도 일련번호도 없는 묶음(택배 송장 등)은 `not_phone`으로 따로 둬요.
pub fn analyze(reads: &[Read]) -> Analysis {
    let mut unique: Vec<Read> = Vec::new();
    for read in reads {
        match unique
            .iter_mut()
            .find(|u| u.raw.trim() == read.raw.trim() && same_spot(&u.bbox, &read.bbox))
        {
            Some(existing) => {
                if area(&read.bbox) > area(&existing.bbox) {
                    *existing = read.clone();
                }
            }
            None => unique.push(read.clone()),
        }
    }

    let groups: Vec<Vec<Read>> = group_reads(&unique)
        .into_iter()
        .map(|g| g.iter().map(|&i| unique[i].clone()).collect())
        .collect();
    split_units(&groups)
}

/// 묶음마다 한 대를 추정하고, IMEI도 일련번호도 없는 묶음(택배 송장 등)은 따로 둬요.
fn split_units(groups: &[Vec<Read>]) -> Analysis {
    let mut out = Analysis { units: Vec::new(), not_phone: Vec::new() };
    for members in groups {
        let unit = guess_unit(members);
        if unit.imeis.is_empty() && unit.serial.is_none() {
            out.not_phone.push(unit);
        } else {
            out.units.push(unit);
        }
    }
    out
}

/// 훑기에서 같은 박스로 보는 시간 간격(ms). 이보다 오래 비면 다음 박스예요.
pub const LIVE_GAP_MS: u64 = 1000;

fn is_id(kind: &Kind) -> bool {
    matches!(kind, Kind::Imei | Kind::Alnum10 | Kind::Alnum11 | Kind::Alnum12 | Kind::SamsungKr)
}

/// 지금 박스에 이 번호를 넣으면 한 박스에 일련번호가 둘이 되거나 IMEI가 셋이 되는지.
fn conflicts(group: &[Read], kind: &Kind, value: &str) -> bool {
    let (mut imeis, mut serials) = (Vec::new(), Vec::new());
    for r in group {
        let (k, v) = classify_read(r);
        match k {
            Kind::Imei => imeis.push(v),
            Kind::Alnum10 | Kind::Alnum11 | Kind::Alnum12 | Kind::SamsungKr => serials.push(v),
            _ => {}
        }
    }
    match kind {
        Kind::Imei => imeis.len() >= 2 && !imeis.iter().any(|i| i == value),
        Kind::Alnum10 | Kind::Alnum11 | Kind::Alnum12 | Kind::SamsungKr => {
            !serials.is_empty() && !serials.iter().any(|s| s == value)
        }
        _ => false,
    }
}

/// 훑기 결과: 화면 가운데에서 한 대씩 읽어서 위치로는 박스를 나눌 수 없어요.
/// 읽은 순서(`t_ms`)대로 보면서, 간격이 [`LIVE_GAP_MS`]보다 길거나 일련번호·IMEI가 겹치면 다음 박스로 나눠요.
/// 이미 읽은 IMEI·일련번호가 다시 나오면 같은 박스를 다시 비춘 것이라 새로 세지 않아요.
pub fn analyze_live(reads: &[Read]) -> Analysis {
    let mut ordered: Vec<&Read> = reads.iter().collect();
    ordered.sort_by_key(|r| r.t_ms.unwrap_or(0));

    let mut groups: Vec<Vec<Read>> = Vec::new();
    let mut current: Option<usize> = None;
    let mut last_t: Option<u64> = None;

    for read in ordered {
        let t = read.t_ms.unwrap_or(0);
        let (kind, value) = classify_read(read);
        let id = is_id(&kind);

        if id {
            let again = groups.iter().position(|g| g.iter().any(|r| classify_read(r).1 == value));
            if let Some(gi) = again {
                current = Some(gi);
                last_t = Some(t);
                continue;
            }
        }

        let close_in_time = last_t.is_some_and(|lt| t.saturating_sub(lt) <= LIVE_GAP_MS);
        let start_new = match current {
            None => true,
            Some(gi) => !close_in_time || (id && conflicts(&groups[gi], &kind, &value)),
        };
        if start_new {
            groups.push(Vec::new());
            current = Some(groups.len() - 1);
        }
        let group = &mut groups[current.expect("방금 정했어요")];
        if !group.iter().any(|r| r.raw.trim() == read.raw.trim()) {
            group.push(read.clone());
        }
        last_t = Some(t);
    }
    split_units(&groups)
}
