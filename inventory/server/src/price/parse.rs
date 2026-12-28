//! 시세표 기존채널용 첫 표 읽기(설계 5-2 규칙 1~13). 칸 주소를 외우지 않고 머리글 글자로 찾아요.
//! 칸 번호는 0부터(A = 0)예요. 읽지 못한 것은 줄 번호·칸 주소·까닭만 남기고 칸 값은 담지 않아요.

use super::data::{Addon, Block, Book, ByCar, PRow, Region, Skip, Val, SKIP_KEEP, TABS};
use crate::slip::body::MONEY_MAX;
use crate::xlsx::{read_tabs, Sheet, XlsxError};
use std::collections::{BTreeMap, BTreeSet};

/// 파일 전체를 읽지 못한 까닭.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ParseError {
    /// `시세표 서울`·`시세표 충청` 탭이 둘 다 없어요.
    NoTabs,
    /// 엑셀 파일이 아니거나 망가졌어요.
    File(XlsxError),
}

/// 칸 글 하나를 읽은 결과(규칙 7).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ValRead {
    Val(Val),
    Empty,
    Bad,
}

const NO_HEAD: &str = "머리 줄을 찾지 못했어요";
const NO_CAR: &str = "통신사를 찾지 못했어요";
const SAME_TYPE: &str = "같은 통신사에 같은 칸이 또 있어요";
const BAD_CELL: &str = "읽지 못한 칸이에요";
const NO_NAME: &str = "이름이 없어요";
const LONG_NAME: &str = "이름이 너무 길어요";
const DUP_SAME: &str = "같은 이름이 위에 또 있어서 위 줄을 써요";
const DUP_DIFF: &str = "같은 이름인데 값이 달라요";
const HEADLESS: &str = "머리 줄이 없어요";
const ADDON_NO_CAR: &str = "부가서비스의 통신사를 찾지 못했어요";
const ADDON_DUP: &str = "같은 부가서비스가 또 있어요";

/// 이름 글자 수 한도.
const NAME_LEN: usize = crate::limits::PRICE_NAME_MAX;
/// 조건 글 글자 수 한도(보여 주기만 해요).
const COND_LEN: usize = 200;
/// 이름 앞뒤에 붙는 꾸밈 글자.
const MARKS: [char; 4] = ['★', '▲', '▼', '☆'];
/// 첫 표 가격 칸 무리가 끊기는 사이(이보다 더 벌어지면 다른 사본이에요).
const GAP_MAX: usize = 3;
/// 통신사 줄을 찾는 머리 줄 위 줄 수.
const CAR_ABOVE: u32 = 3;

/// 단가표 파일 → 판. 세 탭 중 있는 것만 읽어요(하나도 없으면 `NoTabs`).
pub fn parse_book(bytes: &[u8]) -> Result<Book, ParseError> {
    let names: Vec<&str> = TABS.iter().map(|(_, tab)| *tab).collect();
    let sheets = read_tabs(bytes, &names).map_err(ParseError::File)?;
    if sheets.is_empty() {
        return Err(ParseError::NoTabs);
    }
    let regions = sheets
        .iter()
        .filter_map(|s| {
            TABS.iter()
                .find(|(_, tab)| *tab == s.tab)
                .map(|(key, _)| (key.to_string(), parse_region(s)))
        })
        .collect();
    Ok(Book { regions })
}

/// 칸 글 → 값(규칙 7). 숫자는 만원이라 × 10,000 해서 원으로 돌려줘요.
pub fn read_val(text: &str) -> ValRead {
    let t = text.trim();
    if t.is_empty() {
        return ValRead::Empty;
    }
    if let Some(w) = decimal_won(t) {
        return ValRead::Val(Val::Won(w));
    }
    if t.starts_with("재고없음") {
        return ValRead::Val(Val::Out);
    }
    if t.starts_with("문의") {
        return ValRead::Val(Val::Ask);
    }
    if t.starts_with("0원") {
        return ValRead::Val(Val::Won(0));
    }
    let man = t.strip_suffix('원').map(str::trim_end).unwrap_or(t);
    if let Some(num) = man.strip_suffix('만') {
        if let Some(w) = decimal_won(num) {
            return ValRead::Val(Val::Won(w));
        }
    }
    ValRead::Bad
}

/// 요금제 조건 글에서 괄호 속 월정액(`(109,000)`·`(69,000원)`·`(69000)`)을 원으로.
pub fn fee_of(cond: &str) -> Option<i64> {
    let mut rest = cond;
    while let Some(i) = rest.find('(') {
        let after = &rest[i + 1..];
        let j = after.find(')')?;
        let inner = after[..j].trim();
        let inner = inner.strip_suffix('원').unwrap_or(inner).trim_end();
        if let Some(v) = money_digits(inner) {
            return Some(v);
        }
        rest = &after[j + 1..];
    }
    None
}

/// `109,000`(쉼표 묶음) 또는 `69000`(4~6자리)만 금액으로 봐요(`(120)` 같은 메모는 아니에요).
fn money_digits(s: &str) -> Option<i64> {
    let digits = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit());
    if s.contains(',') {
        let mut parts = s.split(',');
        let head = parts.next()?;
        if !(digits(head) && head.len() <= 3) {
            return None;
        }
        let mut n = 1;
        for p in parts {
            if !(digits(p) && p.len() == 3) {
                return None;
            }
            n += 1;
        }
        if !(2..=3).contains(&n) {
            return None;
        }
        s.replace(',', "").parse().ok()
    } else if digits(s) && (4..=6).contains(&s.len()) {
        s.parse().ok()
    } else {
        None
    }
}

/// 숫자 글(만원, 소수 가능) → 원. 금액 한도를 넘으면 없음.
fn decimal_won(s: &str) -> Option<i64> {
    let s = s.trim();
    let body = s.strip_prefix('-').unwrap_or(s);
    let (int, frac) = match body.split_once('.') {
        Some((a, b)) => (a, Some(b)),
        None => (body, None),
    };
    let digits = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit());
    if !digits(int) || int.len() > 9 || frac.is_some_and(|f| !digits(f)) {
        return None;
    }
    let x: f64 = s.parse().ok()?;
    let w = (x * 10_000.0).round();
    if !w.is_finite() || w.abs() > MONEY_MAX as f64 {
        return None;
    }
    Some(w as i64)
}

/// 머리글 칸이면 (유형, 괄호 메모). 낱말 뒤에는 괄호 글만 올 수 있어요(규칙 1).
fn label(text: &str) -> Option<(&'static str, String)> {
    let t = text.trim();
    const WORDS: [(&str, &str); 5] = [
        ("번호이동", "mnp"),
        ("기기변경", "chg"),
        ("번이", "mnp"),
        ("기변", "chg"),
        ("신규", "new"),
    ];
    for (word, kind) in WORDS {
        if let Some(rest) = t.strip_prefix(word) {
            let rest = rest.trim();
            if rest.is_empty() {
                return Some((kind, String::new()));
            }
            if rest.starts_with('(') && rest.ends_with(')') {
                return Some((kind, rest.to_string()));
            }
            return None;
        }
    }
    None
}

/// 기종 이름 칸의 글 → 이름: 앞뒤 꾸밈 글자를 떼고, 줄바꿈(Alt+Enter) · 겹친 빈칸은 한 칸으로(기종 맞추기 · 추가 조건은 제어
/// 글자가 있는 이름을 저장하지 못해요).
fn name_of(text: &str) -> String {
    text.trim_matches(|c: char| MARKS.contains(&c) || c.is_whitespace())
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// `SK`·`KT`·`LG`로 시작하는 글의 통신사.
fn car_prefix(text: &str) -> Option<&'static str> {
    let t = text.trim_start();
    ["SK", "KT", "LG"].into_iter().find(|c| t.starts_with(c))
}

/// 통신사 글뿐인 칸(부가 표).
fn car_only(text: &str) -> Option<&'static str> {
    match text.trim() {
        "SK" | "SKT" => Some("SK"),
        "KT" => Some("KT"),
        "LG" | "LGU+" | "LG U+" => Some("LG"),
        _ => None,
    }
}

fn is_val(text: &str) -> bool {
    matches!(read_val(text), ValRead::Val(_))
}

fn is_won(text: &str) -> bool {
    matches!(read_val(text), ValRead::Val(Val::Won(_)))
}

/// 칸 번호 → `A`·`B`…`AA`.
fn col_letters(mut i: usize) -> String {
    let mut s = Vec::new();
    loop {
        s.push(b'A' + (i % 26) as u8);
        if i < 26 {
            break;
        }
        i = i / 26 - 1;
    }
    s.reverse();
    String::from_utf8(s).unwrap_or_default()
}

fn at(col: usize, row: u32) -> String {
    format!("{}{row}", col_letters(col))
}

/// 줄 번호로 찾는 칸 글.
struct Grid<'a> {
    rows: BTreeMap<u32, &'a [String]>,
}

impl<'a> Grid<'a> {
    fn new(sheet: &'a Sheet) -> Grid<'a> {
        Grid {
            rows: sheet.rows.iter().map(|(r, c)| (*r, c.as_slice())).collect(),
        }
    }

    fn get(&self, r: u32, c: usize) -> &'a str {
        self.rows
            .get(&r)
            .and_then(|cells| cells.get(c))
            .map(|s| s.trim())
            .unwrap_or("")
    }

    fn row(&self, r: u32) -> &'a [String] {
        self.rows.get(&r).copied().unwrap_or(&[])
    }

    fn nums(&self) -> impl Iterator<Item = u32> + '_ {
        self.rows.keys().copied()
    }
}

/// 첫 표 범위: 표 이름 칸과 마지막 가격 칸.
#[derive(Clone, Copy)]
struct Span {
    name: usize,
    end: usize,
}

impl Span {
    /// 가격 칸 쪽(표 이름 칸 오른쪽).
    fn price(&self, c: usize) -> bool {
        c > self.name && c <= self.end
    }
}

/// 읽지 못한 것 모으기(같은 것은 한 번, 처음 `SKIP_KEEP`개만).
#[derive(Default)]
struct Skips {
    list: Vec<Skip>,
    n: u32,
}

impl Skips {
    fn add(&mut self, row: u32, col: Option<String>, why: &str) {
        let s = Skip {
            row,
            col,
            why: why.to_string(),
        };
        if self.list.contains(&s) {
            return;
        }
        self.n += 1;
        if self.list.len() < SKIP_KEEP {
            self.list.push(s);
        }
    }
}

fn labels_of(g: &Grid, r: u32) -> Vec<(usize, &'static str, String)> {
    g.row(r)
        .iter()
        .enumerate()
        .filter_map(|(c, t)| label(t).map(|(k, n)| (c, k, n)))
        .collect()
}

/// 가격 칸 쪽의 통신사 칸들(칸 번호 차례).
fn cars_at(g: &Grid, r: u32, span: Span) -> Vec<(usize, &'static str)> {
    (span.name + 1..=span.end)
        .filter_map(|c| car_prefix(g.get(r, c)).map(|car| (c, car)))
        .collect()
}

/// 머리 줄 위 3줄 안: 통신사 칸이 있고 머리 칸에 읽을 값이 없는 줄 중 통신사가 가장 많은 줄,
/// 같으면 머리 줄에 가까운 줄(규칙 3·6). 조건 칸 하나가 `LG …`로 시작해도 통신사 줄로 고르지 않아요.
fn carrier_row(g: &Grid, h: u32, cols: &[usize], span: Span) -> Option<u32> {
    let mut best: Option<(usize, u32)> = None;
    for r in (h.saturating_sub(CAR_ABOVE)..h).rev() {
        if cols.iter().any(|&c| is_val(g.get(r, c))) {
            continue;
        }
        let n = cars_at(g, r, span)
            .iter()
            .map(|x| x.1)
            .collect::<BTreeSet<_>>()
            .len();
        if n > 0 && best.is_none_or(|(m, _)| n > m) {
            best = Some((n, r));
        }
    }
    best.map(|(_, r)| r)
}

/// 칸의 통신사 = 그 칸과 같거나 왼쪽의 가장 가까운 통신사 칸.
fn car_of(col: usize, cars: &[(usize, &'static str)]) -> Option<&'static str> {
    cars.iter()
        .rev()
        .find(|(c, _)| *c <= col)
        .map(|(_, car)| *car)
}

/// 통신사의 요금제 조건 글: 통신사 칸의 나머지 글 + 통신사 줄과 머리 줄 사이 그 통신사 칸들의 글.
fn cond_text(
    g: &Grid,
    crow: u32,
    h: u32,
    cars: &[(usize, &'static str)],
    car: &str,
    span: Span,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    for (i, &(c, cc)) in cars.iter().enumerate() {
        if cc != car {
            continue;
        }
        let cell = g.get(crow, c);
        let rest = cell[cell.len().min(cc.len())..]
            .trim_start_matches(['/', ' '])
            .trim();
        if !rest.is_empty() {
            parts.push(rest.to_string());
        }
        // 같은 통신사 칸이 이어지면 앞 칸이 범위를 맡아요.
        if i > 0 && cars[i - 1].1 == car {
            continue;
        }
        let end = cars[i + 1..]
            .iter()
            .find(|(_, x)| *x != car)
            .map(|(c2, _)| *c2)
            .unwrap_or(span.end + 1);
        for r in crow + 1..h {
            for col in c..end {
                let t = g.get(r, col);
                if !t.is_empty() {
                    parts.push(t.to_string());
                }
            }
        }
    }
    parts
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// 시세표 탭 하나 → 지역 결과.
pub fn parse_region(sheet: &Sheet) -> Region {
    let g = Grid::new(sheet);
    let mut skips = Skips::default();
    let empty = |skips: Skips| Region {
        tab: sheet.tab.clone(),
        blocks: Vec::new(),
        addons: Vec::new(),
        skipped: skips.list,
        skip_n: skips.n,
    };
    // 1. 첫 머리 줄 · 2. 첫 표 범위
    let Some(h0) = g.nums().find(|&r| labels_of(&g, r).len() >= 2) else {
        skips.add(0, None, NO_HEAD);
        return empty(skips);
    };
    let l0 = labels_of(&g, h0);
    let Some(name_col) = l0[0].0.checked_sub(1) else {
        skips.add(0, None, NO_HEAD);
        return empty(skips);
    };
    let mut end_col = l0[0].0;
    for (c, _, _) in &l0 {
        if c - end_col > GAP_MAX {
            break;
        }
        end_col = *c;
    }
    let span = Span {
        name: name_col,
        end: end_col,
    };
    // 8. 표의 끝
    let end_row = g.nums().find(|&r| {
        let t = g.get(r, name_col);
        r > h0 && (t.starts_with("부가서비스") || t.starts_with("공통사항"))
    });
    let before_end = |r: u32| end_row.is_none_or(|e| r < e);
    // 5. 머리 줄들
    let heads: Vec<u32> = g
        .nums()
        .filter(|&r| {
            r >= h0 && before_end(r) && labels_of(&g, r).iter().any(|(c, _, _)| span.price(*c))
        })
        .collect();
    // 4. 통신사별 이름 칸(첫 머리 줄로 한 번)
    let h0_cols: Vec<usize> = l0.iter().map(|x| x.0).filter(|c| span.price(*c)).collect();
    let h0_cars = carrier_row(&g, h0, &h0_cols, span)
        .map(|r| cars_at(&g, r, span))
        .unwrap_or_default();
    let mut name_cols: BTreeMap<&str, usize> = BTreeMap::new();
    for &c in &h0_cols {
        if let Some(car) = car_of(c, &h0_cars) {
            name_cols.entry(car).or_insert_with(|| {
                if c - 1 != name_col && !h0_cols.contains(&(c - 1)) {
                    c - 1
                } else {
                    name_col
                }
            });
        }
    }
    let ctx = Ctx {
        g: &g,
        span,
        name_cols: &name_cols,
    };
    let mut blocks = Vec::new();
    for (i, &h) in heads.iter().enumerate() {
        let next = heads.get(i + 1).copied();
        let stop = |r: u32| next.is_some_and(|n| r >= n) || !before_end(r);
        if let Some(b) = ctx.block(h, &stop, &mut skips) {
            blocks.push(b);
        }
    }
    let addons = ctx.addons(&mut skips);
    Region {
        tab: sheet.tab.clone(),
        blocks,
        addons,
        skipped: skips.list,
        skip_n: skips.n,
    }
}

/// 한 탭을 읽는 동안 같이 쓰는 것.
struct Ctx<'a> {
    g: &'a Grid<'a>,
    span: Span,
    name_cols: &'a BTreeMap<&'a str, usize>,
}

/// 블록의 가격 칸: (칸 번호, 통신사, 유형).
type ColMap = Vec<(usize, &'static str, &'static str)>;

impl Ctx<'_> {
    /// 머리 줄 `h`의 블록(가격 칸이 하나도 없거나 줄이 없으면 없음).
    fn block(&self, h: u32, stop: &dyn Fn(u32) -> bool, skips: &mut Skips) -> Option<Block> {
        let g = self.g;
        let labs: Vec<(usize, &'static str, String)> = labels_of(g, h)
            .into_iter()
            .filter(|(c, _, _)| self.span.price(*c))
            .collect();
        let cols: Vec<usize> = labs.iter().map(|x| x.0).collect();
        let crow = carrier_row(g, h, &cols, self.span);
        let cars = crow.map(|r| cars_at(g, r, self.span)).unwrap_or_default();
        let mut colmap: ColMap = Vec::new();
        let mut note: ByCar<BTreeMap<String, String>> = BTreeMap::new();
        for (c, kind, memo) in labs {
            let Some(car) = car_of(c, &cars) else {
                skips.add(h, Some(at(c, h)), NO_CAR);
                continue;
            };
            if colmap.iter().any(|(_, cc, kk)| *cc == car && *kk == kind) {
                skips.add(h, Some(at(c, h)), SAME_TYPE);
                continue;
            }
            colmap.push((c, car, kind));
            if !memo.is_empty() {
                note.entry(car.to_string())
                    .or_default()
                    .insert(kind.to_string(), memo);
            }
        }
        if colmap.is_empty() {
            return None;
        }
        let block_cars: BTreeSet<&str> = colmap.iter().map(|x| x.1).collect();
        let mut cond = BTreeMap::new();
        let mut fee = BTreeMap::new();
        for car in &block_cars {
            let text = crow
                .map(|cr| cond_text(g, cr, h, &cars, car, self.span))
                .unwrap_or_default();
            fee.insert(car.to_string(), fee_of(&text));
            cond.insert(car.to_string(), text.chars().take(COND_LEN).collect());
        }
        // 6. 가격 줄
        let mut rows = Vec::new();
        let mut broke = None;
        for r in g.nums().filter(|&r| r > h) {
            if stop(r) {
                break;
            }
            let any_val = colmap.iter().any(|(c, _, _)| is_val(g.get(r, *c)));
            if !any_val && !cars_at(g, r, self.span).is_empty() {
                broke = Some(r);
                break;
            }
            // 가격이 없는 꾸밈 줄만 말없이 건너뛰어요(규칙 13 줄은 숫자가 가격 칸 오른쪽에 있어요). 가격이 있으면 `name_of`가
            // 꾸밈 글자를 떼고 읽어요.
            let priced = any_val || colmap.iter().any(|(c, _, _)| is_won(g.get(r, c + 1)));
            if !priced && g.get(r, self.span.name).starts_with(MARKS) {
                continue;
            }
            if let Some(pr) = self.price_row(r, &colmap, skips) {
                rows.push(pr);
            }
        }
        // 11. 통신사 줄 다음, 머리 줄 없이 숫자가 있는 줄
        if let Some(b) = broke {
            for r in g.nums().filter(|&r| r > b) {
                if stop(r) {
                    break;
                }
                if (self.span.name + 1..=self.span.end).any(|c| is_won(g.get(r, c))) {
                    skips.add(r, None, HEADLESS);
                }
            }
        }
        let rows = dedupe(rows, skips);
        if rows.is_empty() {
            return None;
        }
        Some(Block {
            head: h,
            cond,
            fee,
            note,
            rows,
        })
    }

    /// 가격 줄 하나(값이 하나도 없으면 없음).
    fn price_row(&self, r: u32, colmap: &ColMap, skips: &mut Skips) -> Option<PRow> {
        let g = self.g;
        let mut names: BTreeMap<String, String> = BTreeMap::new();
        let mut cells: BTreeMap<String, BTreeMap<String, Val>> = BTreeMap::new();
        for &(c, car, kind) in colmap {
            let text = g.get(r, c);
            match read_val(text) {
                ValRead::Empty => {}
                ValRead::Val(v) => {
                    cells
                        .entry(car.to_string())
                        .or_default()
                        .insert(kind.to_string(), v);
                }
                ValRead::Bad => {
                    // 13. 가격 칸에 이름, 오른쪽(머리 칸이 아닌) 칸에 숫자 → 이 칸 유형의 값
                    let right = c + 1;
                    let right_won = if colmap.iter().any(|x| x.0 == right) {
                        None
                    } else {
                        match read_val(g.get(r, right)) {
                            ValRead::Val(Val::Won(w)) => Some(w),
                            _ => None,
                        }
                    };
                    let name = name_of(text);
                    match right_won {
                        Some(w) if !name.is_empty() && name.chars().count() <= NAME_LEN => {
                            names.insert(car.to_string(), name);
                            cells
                                .entry(car.to_string())
                                .or_default()
                                .insert(kind.to_string(), Val::Won(w));
                        }
                        _ => skips.add(r, Some(at(c, r)), BAD_CELL),
                    }
                }
            }
        }
        let cars: Vec<String> = cells.keys().cloned().collect();
        for car in cars {
            if names.contains_key(&car) {
                continue;
            }
            let nc = self
                .name_cols
                .get(car.as_str())
                .copied()
                .unwrap_or(self.span.name);
            let own = name_of(g.get(r, nc));
            let name = if own.is_empty() {
                name_of(g.get(r, self.span.name))
            } else {
                own
            };
            if name.is_empty() {
                cells.remove(&car);
                skips.add(r, Some(at(nc, r)), NO_NAME);
            } else if name.chars().count() > NAME_LEN {
                cells.remove(&car);
                skips.add(r, Some(at(nc, r)), LONG_NAME);
            } else {
                names.insert(car, name);
            }
        }
        if cells.is_empty() {
            return None;
        }
        Some(PRow {
            row: r,
            names,
            cells,
        })
    }

    /// 9. 부가서비스 미가입 추가금 표들.
    fn addons(&self, skips: &mut Skips) -> Vec<Addon> {
        let g = self.g;
        let span = self.span;
        let heads: Vec<(u32, usize, usize)> = g
            .nums()
            .filter_map(|r| {
                let cell = |c: &usize| g.get(r, *c);
                let n = (span.name..=span.end)
                    .find(|c| cell(c).contains("부가서비스") && !cell(c).contains("미가입"))?;
                let a = (span.name..=span.end).find(|c| cell(c).contains("미가입"))?;
                Some((r, n, a))
            })
            .collect();
        let mut out: Vec<Addon> = Vec::new();
        for (i, &(h, nc, ac)) in heads.iter().enumerate() {
            let next = heads.get(i + 1).map(|x| x.0);
            // 바로 위 줄에서 이름 칸에 가장 가까운 통신사 칸
            let mut car = (span.name..=span.end)
                .filter_map(|c| {
                    car_only(g.get(h.saturating_sub(1), c)).map(|car| (c.abs_diff(nc), car))
                })
                .min_by_key(|x| x.0)
                .map(|x| x.1);
            let mut prev = h;
            let mut blank = 0;
            for r in g.nums().filter(|&r| r > h) {
                if next.is_some_and(|n| r >= n) {
                    break;
                }
                blank += (r - prev - 1) as usize;
                prev = r;
                if blank >= 2 {
                    break;
                }
                if let Some(c) = (span.name..nc).find_map(|c| car_only(g.get(r, c))) {
                    car = Some(c);
                }
                // 줄바꿈(Alt+Enter) · 겹친 빈칸은 한 칸으로(조건 글과 같게). 접수 값 검사가 제어 글자를 막아요.
                let folded = g
                    .get(r, nc)
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
                let name = folded.as_str();
                if name.is_empty() {
                    blank += 1;
                    if blank >= 2 {
                        break;
                    }
                    continue;
                }
                blank = 0;
                if car_only(name).is_some()
                    || name.starts_with("별도")
                    || name.starts_with("공통")
                    || name.starts_with('-')
                {
                    break;
                }
                let Some(car) = car else {
                    skips.add(r, None, ADDON_NO_CAR);
                    continue;
                };
                if name.chars().count() > NAME_LEN {
                    skips.add(r, Some(at(nc, r)), LONG_NAME);
                    continue;
                }
                if out.iter().any(|a| a.car == car && a.name == name) {
                    skips.add(r, None, ADDON_DUP);
                    continue;
                }
                let add = match read_val(g.get(r, ac)) {
                    ValRead::Val(Val::Won(w)) => Some(w),
                    _ => None,
                };
                out.push(Addon {
                    car: car.to_string(),
                    name: name.to_string(),
                    add,
                });
            }
        }
        out
    }
}

/// 규칙 10. 한 블록 안 같은 이름 줄: 값이 같으면 처음 줄만, 다르면 둘 다 빼고 알려요. 통신사마다 이름이 따로라서, 한
/// 통신사만 이름이 같으면 그 통신사 값만 그렇게 해요(최종 점검 SRVSALES-6).
fn dedupe(rows: Vec<PRow>, skips: &mut Skips) -> Vec<PRow> {
    // (통신사, 이름)마다 블록에서 처음 나온 값, 그리고 그와 다른 값이 또 나온 것
    let mut first = BTreeMap::new();
    let mut clashed = BTreeSet::new();
    for pr in &rows {
        for (car, name) in &pr.names {
            let (key, cells) = ((car.clone(), name.clone()), pr.cells.get(car));
            if *first.entry(key.clone()).or_insert(cells) != cells {
                clashed.insert(key);
            }
        }
    }
    let mut kept: Vec<PRow> = Vec::new();
    let mut clash: Vec<BTreeMap<String, String>> = Vec::new();
    for pr in rows {
        if clash.contains(&pr.names) {
            skips.add(pr.row, None, DUP_DIFF);
        } else if let Some(i) = kept.iter().position(|k| k.names == pr.names) {
            if kept[i].cells == pr.cells {
                skips.add(pr.row, None, DUP_SAME);
            } else {
                let first = kept.remove(i);
                skips.add(first.row, None, DUP_DIFF);
                skips.add(pr.row, None, DUP_DIFF);
                clash.push(first.names);
            }
        } else {
            kept.push(pr);
        }
    }
    let mut used = BTreeSet::new();
    for pr in &mut kept {
        let mut whys = BTreeSet::new();
        pr.names.retain(|car, name| {
            let key = (car.clone(), name.clone());
            let why = if clashed.contains(&key) {
                DUP_DIFF
            } else if used.insert(key) {
                return true;
            } else {
                DUP_SAME
            };
            pr.cells.remove(car);
            whys.insert(why);
            false
        });
        for why in whys {
            skips.add(pr.row, None, why);
        }
    }
    kept.retain(|pr| !pr.names.is_empty());
    kept
}
