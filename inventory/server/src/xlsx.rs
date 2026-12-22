//! 엑셀(xlsx) 표 한 장 읽고 쓰기(폰클 처음 재고 들여오기 · 대량입고 파일, 설계 2026-12-19 3장). 새 상자 없이
//! 압축은 flate2로 풀고 눌러요. 그림·식·꾸밈은 보지 않고 칸 글만 다뤄요.

use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use flate2::{Compression, Crc};
use std::io::{Read, Write};

/// 읽은 탭 하나: 탭 이름과 (엑셀 줄 번호, 칸 글들). 빈 줄은 없을 수 있어요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sheet {
    pub tab: String,
    pub rows: Vec<(u32, Vec<String>)>,
}

/// 읽지 못한 까닭(화면에 보일 글은 부르는 쪽이 정해요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum XlsxError {
    /// zip 모양이 아니거나 망가졌어요.
    Zip(&'static str),
    /// 엑셀 파일에 있어야 할 부분이 없어요.
    Missing(&'static str),
    /// 풀어 낸 크기가 한도를 넘어요(압축 폭탄 막기).
    TooBig,
}

/// 쓸 칸 하나.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Cell {
    Text(String),
    Num(i64),
    /// 숫자 글을 그대로 값으로 써요(`-0.5` 같은 소수, 시험용).
    Real(String),
    /// 오류 칸(`#N/A` 같은 글, 시험용).
    Err(String),
    Empty,
}

/// 엑셀 파일에서 탭 하나를 읽어요. `prefer_tab` 이름의 탭이 있으면 그 탭, 없으면 첫 탭이에요.
pub fn read_sheet(bytes: &[u8], prefer_tab: &str) -> Result<Sheet, XlsxError> {
    let list = entries(bytes)?;
    let mut budget = TOTAL_MAX;
    let tabs = tab_list(bytes, &list, &mut budget)?;
    let (tab, rid) = tabs
        .iter()
        .find(|(name, _)| name == prefer_tab)
        .or_else(|| tabs.first())
        .ok_or(XlsxError::Missing("sheet"))?;
    let rels = rel_targets(bytes, &list, &mut budget)?;
    let path = tab_path(&rels, rid)?;
    let shared = shared_of(bytes, &list, &mut budget)?;
    let sheet =
        part_text(bytes, &list, &path, &mut budget)?.ok_or(XlsxError::Missing("sheet part"))?;
    let mut parsed = PARSED_MAX;
    Ok(Sheet {
        tab: tab.clone(),
        rows: sheet_rows(&sheet, &shared, &mut parsed)?,
    })
}

/// 엑셀 파일에서 이름이 **정확히 같은** 탭만 `names` 차례대로 읽어요(판매 ④ 설계 3장). 없는 이름은 건너뛰고,
/// 다른 탭은 압축도 풀지 않아요. 하나도 없으면 빈 목록이에요(글자 모음도 풀지 않아요).
pub fn read_tabs(bytes: &[u8], names: &[&str]) -> Result<Vec<Sheet>, XlsxError> {
    let list = entries(bytes)?;
    let mut budget = TOTAL_MAX;
    let tabs = tab_list(bytes, &list, &mut budget)?;
    let want: Vec<&(String, String)> = names
        .iter()
        .filter_map(|n| tabs.iter().find(|(name, _)| name == n))
        .collect();
    if want.is_empty() {
        return Ok(Vec::new());
    }
    let rels = rel_targets(bytes, &list, &mut budget)?;
    let shared = shared_of(bytes, &list, &mut budget)?;
    let mut out = Vec::with_capacity(want.len());
    let mut parsed = PARSED_MAX;
    for (tab, rid) in want {
        let path = tab_path(&rels, rid)?;
        let sheet =
            part_text(bytes, &list, &path, &mut budget)?.ok_or(XlsxError::Missing("sheet part"))?;
        out.push(Sheet {
            tab: tab.clone(),
            rows: sheet_rows(&sheet, &shared, &mut parsed)?,
        });
    }
    Ok(out)
}

/// zip 안 부분 하나를 글로 풀어요(없으면 `None`).
fn part_text(
    bytes: &[u8],
    list: &[Entry],
    name: &str,
    budget: &mut usize,
) -> Result<Option<String>, XlsxError> {
    match list.iter().find(|e| e.name == name) {
        None => Ok(None),
        Some(e) => {
            let raw = entry_data(bytes, e, budget)?;
            String::from_utf8(raw)
                .map(Some)
                .map_err(|_| XlsxError::Zip("UTF-8이 아니에요"))
        }
    }
}

/// 책의 탭들: (탭 이름, 관계 번호) 차례대로.
fn tab_list(
    bytes: &[u8],
    list: &[Entry],
    budget: &mut usize,
) -> Result<Vec<(String, String)>, XlsxError> {
    let workbook = part_text(bytes, list, "xl/workbook.xml", budget)?
        .ok_or(XlsxError::Missing("xl/workbook.xml"))?;
    Ok(Xml::new(&workbook)
        .filter_map(|ev| match ev {
            Ev::Start {
                name: "sheet",
                attrs,
                ..
            } => Some((attr(attrs, "name")?, attr(attrs, "id")?)),
            _ => None,
        })
        .collect())
}

/// 책의 관계들: (관계 번호, 대상).
fn rel_targets(
    bytes: &[u8],
    list: &[Entry],
    budget: &mut usize,
) -> Result<Vec<(String, String)>, XlsxError> {
    let rels = part_text(bytes, list, "xl/_rels/workbook.xml.rels", budget)?
        .ok_or(XlsxError::Missing("xl/_rels/workbook.xml.rels"))?;
    Ok(Xml::new(&rels)
        .filter_map(|ev| match ev {
            Ev::Start {
                name: "Relationship",
                attrs,
                ..
            } => Some((attr(attrs, "Id")?, attr(attrs, "Target")?)),
            _ => None,
        })
        .collect())
}

/// 관계 번호 → zip 안 탭 부분 경로.
fn tab_path(rels: &[(String, String)], rid: &str) -> Result<String, XlsxError> {
    let target = rels
        .iter()
        .find(|(id, _)| id == rid)
        .map(|(_, t)| t)
        .ok_or(XlsxError::Missing("sheet target"))?;
    Ok(match target.strip_prefix('/') {
        Some(abs) => abs.to_string(),
        None => format!("xl/{}", target.trim_start_matches("./")),
    })
}

/// 글자 모음(없으면 빈 목록).
fn shared_of(bytes: &[u8], list: &[Entry], budget: &mut usize) -> Result<Vec<String>, XlsxError> {
    Ok(
        match part_text(bytes, list, "xl/sharedStrings.xml", budget)? {
            Some(s) => shared_strings(&s),
            None => Vec::new(),
        },
    )
}

/// 탭 하나짜리 엑셀 파일을 만들어요. 1번 줄은 머리글(노란 칸), 2번 줄부터 `rows`예요.
pub fn write_sheet(tab: &str, header: &[&str], rows: &[Vec<Cell>]) -> Vec<u8> {
    let mut sheet = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
         <worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>",
    );
    sheet.push_str("<row r=\"1\">");
    for (i, h) in header.iter().enumerate() {
        sheet.push_str(&format!(
            "<c r=\"{}1\" s=\"1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>",
            col_name(i),
            esc(h)
        ));
    }
    sheet.push_str("</row>");
    for (n, row) in rows.iter().enumerate() {
        let r = n + 2;
        sheet.push_str(&format!("<row r=\"{r}\">"));
        for (i, cell) in row.iter().enumerate() {
            sheet.push_str(&cell_xml(cell, i, r));
        }
        sheet.push_str("</row>");
    }
    sheet.push_str("</sheetData></worksheet>");
    let workbook = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
         <workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" \
         xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\
         <sheets><sheet name=\"{}\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>",
        esc(tab)
    );
    zip_parts(
        &[
            ("[Content_Types].xml", CONTENT_TYPES.as_bytes()),
            ("_rels/.rels", ROOT_RELS.as_bytes()),
            ("xl/workbook.xml", workbook.as_bytes()),
            ("xl/_rels/workbook.xml.rels", WORKBOOK_RELS.as_bytes()),
            ("xl/styles.xml", STYLES.as_bytes()),
            ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
        ],
        true,
    )
}

/// 칸 하나의 XML(빈 칸은 빈 글).
fn cell_xml(cell: &Cell, col: usize, r: usize) -> String {
    let at = format!("{}{r}", col_name(col));
    match cell {
        Cell::Text(s) => format!(
            "<c r=\"{at}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>",
            esc(s)
        ),
        Cell::Num(v) => format!("<c r=\"{at}\"><v>{v}</v></c>"),
        Cell::Real(v) => format!("<c r=\"{at}\"><v>{}</v></c>", esc(v)),
        Cell::Err(v) => format!("<c r=\"{at}\" t=\"e\"><v>{}</v></c>", esc(v)),
        Cell::Empty => String::new(),
    }
}

/// `write_book` 탭 하나의 줄들: (엑셀 줄 번호, A부터 칸들).
pub type BookRows = Vec<(u32, Vec<Cell>)>;

/// 탭 여러 개짜리 엑셀 파일(시험용, 판매 ④ 계획 A Task 1). 줄 번호를 직접 주고, 칸은 A부터 차례예요.
pub fn write_book(tabs: &[(&str, BookRows)]) -> Vec<u8> {
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
    let mut parts: Vec<(String, Vec<u8>)> = Vec::new();
    let mut types = format!(
        "{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
         <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
         <Default Extension=\"xml\" ContentType=\"application/xml\"/>\
         <Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>"
    );
    let mut sheets = String::new();
    let mut rels = format!(
        "{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
    );
    for (n, (tab, rows)) in tabs.iter().enumerate() {
        let i = n + 1;
        types.push_str(&format!(
            "<Override PartName=\"/xl/worksheets/sheet{i}.xml\" \
             ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
        ));
        sheets.push_str(&format!(
            "<sheet name=\"{}\" sheetId=\"{i}\" r:id=\"rId{i}\"/>",
            esc(tab)
        ));
        rels.push_str(&format!(
            "<Relationship Id=\"rId{i}\" \
             Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" \
             Target=\"worksheets/sheet{i}.xml\"/>"
        ));
        let mut xml = format!(
            "{head}<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>"
        );
        for (r, cells) in rows {
            xml.push_str(&format!("<row r=\"{r}\">"));
            for (c, cell) in cells.iter().enumerate() {
                xml.push_str(&cell_xml(cell, c, *r as usize));
            }
            xml.push_str("</row>");
        }
        xml.push_str("</sheetData></worksheet>");
        parts.push((format!("xl/worksheets/sheet{i}.xml"), xml.into_bytes()));
    }
    types.push_str(
        "<Override PartName=\"/xl/styles.xml\" \
         ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/></Types>",
    );
    rels.push_str(&format!(
        "<Relationship Id=\"rId{}\" \
         Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" \
         Target=\"styles.xml\"/></Relationships>",
        tabs.len() + 1
    ));
    let workbook = format!(
        "{head}<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" \
         xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\
         <sheets>{sheets}</sheets></workbook>"
    );
    let mut all: Vec<(&str, &[u8])> = vec![
        ("[Content_Types].xml", types.as_bytes()),
        ("_rels/.rels", ROOT_RELS.as_bytes()),
        ("xl/workbook.xml", workbook.as_bytes()),
        ("xl/_rels/workbook.xml.rels", rels.as_bytes()),
        ("xl/styles.xml", STYLES.as_bytes()),
    ];
    for (name, data) in &parts {
        all.push((name.as_str(), data.as_slice()));
    }
    zip_parts(&all, true)
}

/// 엑셀 날짜 일련값(1900 체계) 글 → `YYYY-MM-DD`. 숫자가 아니거나 범위 밖이면 `None`이에요.
/// 엑셀은 1900-02-29(일련값 60)가 있는 것처럼 세서 61부터는 1899-12-30에서 세요.
pub fn serial_date(s: &str) -> Option<String> {
    let v: f64 = s.trim().parse().ok()?;
    if !v.is_finite() {
        return None;
    }
    let serial = v.floor() as i64;
    if !(1..=2_958_465).contains(&serial) || serial == 60 {
        return None;
    }
    // 1970-01-01 = 일련값 25569(61부터의 셈).
    let days = if serial < 60 {
        serial - 25_568
    } else {
        serial - 25_569
    };
    let (y, m, d) = civil_from_days(days);
    Some(format!("{y:04}-{m:02}-{d:02}"))
}

/// 1970-01-01부터 날 수 → (해, 달, 날). (그레고리력, 하워드 히넌트의 셈)
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 한 부분을 풀었을 때 크기 한도(32MB).
const ENTRY_MAX: usize = 32 * 1024 * 1024;
/// 파일 하나에서 풀어 내는 크기 합의 한도(64MB).
const TOTAL_MAX: usize = 64 * 1024 * 1024;
/// 한 줄에서 읽는 칸 수 한도(그 너머 칸은 버려요). 사람이 만든 단가표도 몇백 칸을 넘지 않아요.
const COL_MAX: usize = 1024;
/// 파일 하나에서 읽어 낸 칸의 크기 합 한도(128MB): 칸 글 길이 + 칸 자리마다 글 머리 크기. 압축을 푼 XML이
/// 한도 안이어도 큰 공유 문자열을 여러 칸이 가리키거나 먼 칸만 있는 줄이 많으면 크게 불어나요(새 눈 보안 점검 3).
const PARSED_MAX: usize = 128 * 1024 * 1024;
/// 글자 참조 하나(`&amp;` · `&#x0000AC00;`)의 가장 긴 바이트 수.
const REF_MAX: usize = 32;

const SIG_LOCAL: u32 = 0x0403_4b50;
const SIG_CENTRAL: u32 = 0x0201_4b50;
const SIG_END: u32 = 0x0605_4b50;

/// zip 중앙 목록의 한 줄.
struct Entry {
    name: String,
    method: u16,
    crc: u32,
    size: usize,
    offset: usize,
}

fn u16_at(b: &[u8], at: usize) -> Result<u16, XlsxError> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or(XlsxError::Zip("파일이 잘렸어요"))
}

fn u32_at(b: &[u8], at: usize) -> Result<u32, XlsxError> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or(XlsxError::Zip("파일이 잘렸어요"))
}

/// 중앙 목록을 읽어요(끝에서 '중앙 목록 끝' 표시를 찾아요).
fn entries(bytes: &[u8]) -> Result<Vec<Entry>, XlsxError> {
    if bytes.len() < 22 {
        return Err(XlsxError::Zip("zip이 아니에요"));
    }
    let lowest = bytes.len().saturating_sub(22 + 65_535);
    let end = (lowest..=bytes.len() - 22)
        .rev()
        .find(|&i| u32_at(bytes, i).ok() == Some(SIG_END))
        .ok_or(XlsxError::Zip("zip이 아니에요"))?;
    let count = u16_at(bytes, end + 10)?;
    let dir_size = u32_at(bytes, end + 12)?;
    let dir_at = u32_at(bytes, end + 16)?;
    if count == 0xFFFF || dir_at == 0xFFFF_FFFF || dir_size == 0xFFFF_FFFF {
        return Err(XlsxError::Zip("zip64는 읽지 않아요"));
    }
    if dir_at as usize + dir_size as usize > end {
        return Err(XlsxError::Zip("목록 위치가 맞지 않아요"));
    }
    let mut at = dir_at as usize;
    let mut out = Vec::with_capacity(count as usize);
    for _ in 0..count {
        if u32_at(bytes, at)? != SIG_CENTRAL {
            return Err(XlsxError::Zip("목록이 망가졌어요"));
        }
        let flags = u16_at(bytes, at + 8)?;
        let method = u16_at(bytes, at + 10)?;
        let crc = u32_at(bytes, at + 16)?;
        let size = u32_at(bytes, at + 20)? as usize;
        let name_len = u16_at(bytes, at + 28)? as usize;
        let extra_len = u16_at(bytes, at + 30)? as usize;
        let comment_len = u16_at(bytes, at + 32)? as usize;
        let offset = u32_at(bytes, at + 42)? as usize;
        let name = bytes
            .get(at + 46..at + 46 + name_len)
            .ok_or(XlsxError::Zip("파일이 잘렸어요"))?;
        if flags & 1 == 1 {
            return Err(XlsxError::Zip("암호가 걸린 파일이에요"));
        }
        out.push(Entry {
            name: String::from_utf8_lossy(name).into_owned(),
            method,
            crc,
            size,
            offset,
        });
        at += 46 + name_len + extra_len + comment_len;
    }
    Ok(out)
}

/// 한 부분을 풀어요. 크기는 중앙 목록 것을 믿고(뒤에 붙는 크기 표시가 있어도 돼요), 풀어 낸 바이트의 CRC를 맞춰 봐요.
fn entry_data(bytes: &[u8], e: &Entry, budget: &mut usize) -> Result<Vec<u8>, XlsxError> {
    if u32_at(bytes, e.offset)? != SIG_LOCAL {
        return Err(XlsxError::Zip("부분 머리가 망가졌어요"));
    }
    let name_len = u16_at(bytes, e.offset + 26)? as usize;
    let extra_len = u16_at(bytes, e.offset + 28)? as usize;
    let start = e.offset + 30 + name_len + extra_len;
    let data = bytes
        .get(start..start + e.size)
        .ok_or(XlsxError::Zip("파일이 잘렸어요"))?;
    let limit = ENTRY_MAX.min(*budget);
    let out = match e.method {
        0 => data.to_vec(),
        8 => {
            let mut out = Vec::new();
            DeflateDecoder::new(data)
                .take(limit as u64 + 1)
                .read_to_end(&mut out)
                .map_err(|_| XlsxError::Zip("압축을 풀 수 없어요"))?;
            out
        }
        _ => return Err(XlsxError::Zip("모르는 압축 방식이에요")),
    };
    if out.len() > limit {
        return Err(XlsxError::TooBig);
    }
    let mut crc = Crc::new();
    crc.update(&out);
    if crc.sum() != e.crc {
        return Err(XlsxError::Zip("내용이 망가졌어요"));
    }
    *budget -= out.len();
    Ok(out)
}

/// 부분들을 zip 하나로(`deflate`면 눌러요). 이름은 UTF-8 표시를 켜요.
fn zip_parts(parts: &[(&str, &[u8])], deflate: bool) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in parts {
        let mut crc = Crc::new();
        crc.update(data);
        let (method, body): (u16, Vec<u8>) = if deflate {
            let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
            enc.write_all(data).expect("메모리에 쓰기");
            (8, enc.finish().expect("메모리에 쓰기"))
        } else {
            (0, data.to_vec())
        };
        let offset = out.len() as u32;
        let head = |sig: u32, central: bool| {
            let mut h = Vec::new();
            h.extend_from_slice(&sig.to_le_bytes());
            if central {
                h.extend_from_slice(&20u16.to_le_bytes()); // 만든 판
            }
            h.extend_from_slice(&20u16.to_le_bytes()); // 필요한 판
            h.extend_from_slice(&0x0800u16.to_le_bytes()); // 이름이 UTF-8
            h.extend_from_slice(&method.to_le_bytes());
            h.extend_from_slice(&0u16.to_le_bytes()); // 시각
            h.extend_from_slice(&0x0021u16.to_le_bytes()); // 날짜 1980-01-01
            h.extend_from_slice(&crc.sum().to_le_bytes());
            h.extend_from_slice(&(body.len() as u32).to_le_bytes());
            h.extend_from_slice(&(data.len() as u32).to_le_bytes());
            h.extend_from_slice(&(name.len() as u16).to_le_bytes());
            h.extend_from_slice(&0u16.to_le_bytes()); // 덧붙임 길이
            if central {
                h.extend_from_slice(&0u16.to_le_bytes()); // 설명 길이
                h.extend_from_slice(&0u16.to_le_bytes()); // 디스크
                h.extend_from_slice(&0u16.to_le_bytes()); // 안쪽 속성
                h.extend_from_slice(&0u32.to_le_bytes()); // 바깥 속성
                h.extend_from_slice(&offset.to_le_bytes());
            }
            h.extend_from_slice(name.as_bytes());
            h
        };
        out.extend_from_slice(&head(SIG_LOCAL, false));
        out.extend_from_slice(&body);
        central.extend_from_slice(&head(SIG_CENTRAL, true));
    }
    let dir_at = out.len() as u32;
    out.extend_from_slice(&central);
    out.extend_from_slice(&SIG_END.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(parts.len() as u16).to_le_bytes());
    out.extend_from_slice(&(parts.len() as u16).to_le_bytes());
    out.extend_from_slice(&(central.len() as u32).to_le_bytes());
    out.extend_from_slice(&dir_at.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

/// XML 한 조각.
enum Ev<'a> {
    Start {
        name: &'a str,
        attrs: &'a str,
        empty: bool,
    },
    End(&'a str),
    Text(String),
}

/// 작은 XML 읽개: 태그 이름은 앞붙이(`x:`)를 떼고, 글은 풀어 줘요. 처리 지시·설명·DOCTYPE은 건너뛰어요.
struct Xml<'a> {
    s: &'a str,
    i: usize,
}

impl<'a> Xml<'a> {
    fn new(s: &'a str) -> Self {
        Xml { s, i: 0 }
    }

    fn skip_past(&mut self, end: &str) {
        self.i = match self.s[self.i..].find(end) {
            Some(p) => self.i + p + end.len(),
            None => self.s.len(),
        };
    }
}

impl<'a> Iterator for Xml<'a> {
    type Item = Ev<'a>;

    fn next(&mut self) -> Option<Ev<'a>> {
        loop {
            let rest = &self.s[self.i..];
            if rest.is_empty() {
                return None;
            }
            if !rest.starts_with('<') {
                let len = rest.find('<').unwrap_or(rest.len());
                self.i += len;
                return Some(Ev::Text(unescape(&rest[..len])));
            }
            if rest.starts_with("<?") {
                self.skip_past("?>");
                continue;
            }
            if rest.starts_with("<!--") {
                self.skip_past("-->");
                continue;
            }
            if let Some(body) = rest.strip_prefix("<![CDATA[") {
                let len = body.find("]]>").unwrap_or(body.len());
                let text = body[..len].to_string();
                self.skip_past("]]>");
                return Some(Ev::Text(text));
            }
            if rest.starts_with("<!") {
                self.skip_past(">");
                continue;
            }
            // 태그 끝 '>'를 찾아요(따옴표 안의 '>'는 건너뛰어요).
            let mut quote = None;
            let mut close = None;
            for (p, ch) in rest.char_indices().skip(1) {
                match (quote, ch) {
                    (Some(q), c) if c == q => quote = None,
                    (Some(_), _) => {}
                    (None, '"') | (None, '\'') => quote = Some(ch),
                    (None, '>') => {
                        close = Some(p);
                        break;
                    }
                    _ => {}
                }
            }
            // 끝이 잘린 태그는 거기서 끝이에요(잘린 자리가 여러 바이트 글자 가운데여도 멈추지 않게).
            let close = close?;
            let inner = &self.s[self.i + 1..self.i + close];
            self.i += close + 1;
            if let Some(name) = inner.strip_prefix('/') {
                return Some(Ev::End(local(name.trim())));
            }
            let (inner, empty) = match inner.strip_suffix('/') {
                Some(x) => (x, true),
                None => (inner, false),
            };
            let split = inner
                .find(|c: char| c.is_whitespace())
                .unwrap_or(inner.len());
            return Some(Ev::Start {
                name: local(&inner[..split]),
                attrs: &inner[split..],
                empty,
            });
        }
    }
}

/// 앞붙이(`x:`)를 뗀 이름.
fn local(name: &str) -> &str {
    name.rsplit_once(':').map_or(name, |(_, l)| l)
}

/// 속성 글에서 (앞붙이를 뗀) 이름이 `key`인 값.
fn attr(attrs: &str, key: &str) -> Option<String> {
    let mut rest = attrs;
    loop {
        rest = rest.trim_start();
        let eq = rest.find('=')?;
        let name = rest[..eq].trim();
        let after = rest[eq + 1..].trim_start();
        let q = after.chars().next()?;
        if q != '"' && q != '\'' {
            return None;
        }
        let end = after[1..].find(q)? + 1;
        if local(name) == key {
            return Some(unescape(&after[1..end]));
        }
        rest = &after[end + 1..];
    }
}

/// XML 글 풀기: 이름 있는 다섯 개와 숫자 글자 참조. 모르는 것은 그대로 둬요.
fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(p) = rest.find('&') {
        out.push_str(&rest[..p]);
        rest = &rest[p..];
        // 가까이에서만 찾아요. `;` 없는 `&`가 길게 이어진 파일은 `&`마다 글 끝까지 찾느라 아주 오래 걸려요(최종 점검 APIFUZZ-5).
        let semi = rest.bytes().take(REF_MAX).position(|b| b == b';');
        let decoded = semi.and_then(|semi| {
            let name = &rest[1..semi];
            let ch = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ => {
                    let num = name.strip_prefix('#')?;
                    let code = match num.strip_prefix(['x', 'X']) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                        None => num.parse().ok()?,
                    };
                    char::from_u32(code)
                }
            }?;
            Some((ch, semi))
        });
        match decoded {
            Some((ch, semi)) => {
                out.push(ch);
                rest = &rest[semi + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// XML 글로 쓰기: 특수 글자를 바꾸고, XML에 넣을 수 없는 제어 글자는 빼요.
fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(ch),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

/// 칸 번호(0부터) → 칸 글자(A, B, …, Z, AA, …).
fn col_name(mut i: usize) -> String {
    let mut out = Vec::new();
    loop {
        out.push(b'A' + (i % 26) as u8);
        if i < 26 {
            break;
        }
        i = i / 26 - 1;
    }
    out.reverse();
    String::from_utf8(out).expect("ASCII")
}

/// 칸 주소(`AB12`)의 글자 → 칸 번호(0부터). 글자가 없으면 `None`이에요.
fn col_index(cell_ref: &str) -> Option<usize> {
    let letters: Vec<u8> = cell_ref
        .bytes()
        .take_while(u8::is_ascii_alphabetic)
        .collect();
    if letters.is_empty() || letters.len() > 3 {
        return None;
    }
    let mut n = 0usize;
    for b in letters {
        n = n * 26 + (b.to_ascii_uppercase() - b'A') as usize + 1;
    }
    Some(n - 1)
}

/// 공유 문자열 표: `<si>`마다 안의 `<t>` 글을 이어요(읽는 법 `<rPh>` 안의 글은 빼요).
fn shared_strings(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur: Option<String> = None;
    let mut in_t = false;
    let mut in_rph = 0usize;
    for ev in Xml::new(xml) {
        match ev {
            Ev::Start {
                name: "si", empty, ..
            } => {
                if empty {
                    out.push(String::new());
                } else {
                    cur = Some(String::new());
                }
            }
            Ev::End("si") => out.push(cur.take().unwrap_or_default()),
            Ev::Start {
                name: "rPh",
                empty: false,
                ..
            } => in_rph += 1,
            Ev::End("rPh") => in_rph = in_rph.saturating_sub(1),
            Ev::Start {
                name: "t",
                empty: false,
                ..
            } => in_t = true,
            Ev::End("t") => in_t = false,
            Ev::Text(t) if in_t && in_rph == 0 => {
                if let Some(c) = cur.as_mut() {
                    c.push_str(&t);
                }
            }
            _ => {}
        }
    }
    out
}

/// 숫자 칸 글: 정수 모양이면 그대로, 소수·지수 꼴이 정수 값이면 정수 글, 아니면 받은 글 그대로예요.
fn number_text(v: &str) -> String {
    let v = v.trim();
    let digits = v.strip_prefix('-').unwrap_or(v);
    if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
        return v.to_string();
    }
    match v.parse::<f64>() {
        Ok(f) if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", f as i64),
        _ => v.to_string(),
    }
}

/// 탭 XML → (줄 번호, 칸 글들). 값이 없는 칸은 빼고, 사이가 빈 칸은 빈 글로 채워요. 칸이 하나도 없는 줄은 빼요.
/// 읽어 낸 크기는 `parsed`에서 빼고, 모자라면 `TooBig`이에요.
fn sheet_rows(
    xml: &str,
    shared: &[String],
    parsed: &mut usize,
) -> Result<Vec<(u32, Vec<String>)>, XlsxError> {
    let mut rows = Vec::new();
    let mut row: Option<(u32, Vec<String>)> = None;
    let mut last_row = 0u32;
    let mut next_col = 0usize;
    // (칸 번호, 칸 모양 t, 모은 값)
    let mut cell: Option<(usize, String, String)> = None;
    let mut in_v = false;
    let mut in_t = false;
    let mut in_rph = 0usize;
    let finish = |row: &mut Option<(u32, Vec<String>)>, rows: &mut Vec<(u32, Vec<String>)>| {
        if let Some((r, mut cells)) = row.take() {
            while cells.last().is_some_and(String::is_empty) {
                cells.pop();
            }
            if !cells.is_empty() {
                rows.push((r, cells));
            }
        }
    };
    for ev in Xml::new(xml) {
        match ev {
            Ev::Start {
                name: "row",
                attrs,
                empty,
            } => {
                finish(&mut row, &mut rows);
                let r = attr(attrs, "r")
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(last_row.saturating_add(1));
                last_row = r;
                next_col = 0;
                if !empty {
                    row = Some((r, Vec::new()));
                }
            }
            Ev::End("row") => finish(&mut row, &mut rows),
            Ev::Start {
                name: "c",
                attrs,
                empty,
            } => {
                let col = attr(attrs, "r")
                    .and_then(|s| col_index(&s))
                    .unwrap_or(next_col);
                next_col = col + 1;
                if !empty {
                    cell = Some((col, attr(attrs, "t").unwrap_or_default(), String::new()));
                }
            }
            Ev::End("c") => {
                if let (Some((col, kind, value)), Some((_, cells))) = (cell.take(), row.as_mut()) {
                    let text = match kind.as_str() {
                        "s" => value
                            .trim()
                            .parse::<usize>()
                            .ok()
                            .and_then(|i| shared.get(i).cloned())
                            .unwrap_or_default(),
                        "inlineStr" | "str" | "e" | "b" => value,
                        _ => number_text(&value),
                    };
                    // 빈 칸은 줄을 늘리지 않고, 너무 먼 칸은 버려요(마지막 점검 Minor 2).
                    if col < COL_MAX && !text.is_empty() {
                        let grow = (col + 1).saturating_sub(cells.len());
                        let cost = grow * std::mem::size_of::<String>() + text.len();
                        *parsed = parsed.checked_sub(cost).ok_or(XlsxError::TooBig)?;
                        if cells.len() <= col {
                            cells.resize(col + 1, String::new());
                        }
                        cells[col] = text;
                    }
                }
                in_v = false;
                in_t = false;
            }
            Ev::Start {
                name: "v",
                empty: false,
                ..
            } => in_v = true,
            Ev::End("v") => in_v = false,
            Ev::Start {
                name: "rPh",
                empty: false,
                ..
            } => in_rph += 1,
            Ev::End("rPh") => in_rph = in_rph.saturating_sub(1),
            Ev::Start {
                name: "t",
                empty: false,
                ..
            } => in_t = true,
            Ev::End("t") => in_t = false,
            Ev::Text(t) => {
                if let Some((_, _, value)) = cell.as_mut() {
                    if in_v || (in_t && in_rph == 0) {
                        value.push_str(&t);
                    }
                }
            }
            _ => {}
        }
    }
    finish(&mut row, &mut rows);
    Ok(rows)
}

const CONTENT_TYPES: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
<Default Extension=\"xml\" ContentType=\"application/xml\"/>\
<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>\
<Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>\
<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>\
</Types>";

const ROOT_RELS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>\
</Relationships>";

const WORKBOOK_RELS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>\
<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>\
</Relationships>";

/// 꾸밈 두 개: 0 = 보통, 1 = 노란 칸(머리글).
const STYLES: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">\
<fonts count=\"1\"><font><sz val=\"10\"/><name val=\"맑은 고딕\"/></font></fonts>\
<fills count=\"3\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill>\
<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFFFFF00\"/><bgColor indexed=\"64\"/></patternFill></fill></fills>\
<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>\
<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>\
<cellXfs count=\"2\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>\
<xf numFmtId=\"0\" fontId=\"0\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyFill=\"1\"/></cellXfs>\
<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>\
</styleSheet>";

#[cfg(test)]
mod tests {
    use super::*;

    fn text(s: &str) -> Cell {
        Cell::Text(s.to_string())
    }

    #[test]
    fn write_then_read_same_values() {
        let bytes = write_sheet(
            "입고표준폼",
            &["번호", "입고일", "일련번호", "비고"],
            &[
                vec![
                    Cell::Num(1),
                    text("2026-12-01"),
                    text("0012345"),
                    text("a<b & \"c\""),
                ],
                vec![
                    Cell::Num(2),
                    text("2026-12-02"),
                    text("K7QX2MPL4D"),
                    Cell::Empty,
                ],
            ],
        );
        // 엑셀 프로그램 쪽 확인용: 이름을 주면 만든 파일을 그 자리에 남겨요.
        if let Ok(path) = std::env::var("GP_XLSX_OUT") {
            std::fs::write(path, &bytes).unwrap();
        }
        let sheet = read_sheet(&bytes, "입고표준폼").unwrap();
        assert_eq!(sheet.tab, "입고표준폼");
        assert_eq!(
            sheet.rows,
            vec![
                (
                    1,
                    vec![
                        "번호".into(),
                        "입고일".into(),
                        "일련번호".into(),
                        "비고".into()
                    ]
                ),
                (
                    2,
                    vec![
                        "1".into(),
                        "2026-12-01".into(),
                        "0012345".into(),
                        "a<b & \"c\"".into()
                    ]
                ),
                (
                    3,
                    vec!["2".into(), "2026-12-02".into(), "K7QX2MPL4D".into()]
                ),
            ]
        );
    }

    /// 엑셀이 다시 저장한 꼴: 공유 문자열 · 숫자 칸 · 빠진 칸 · 두 탭(두 번째 탭을 골라요) · 읽는 법 글(rPh)은 빼요.
    #[test]
    fn reads_shared_strings_and_picks_tab() {
        let workbook = r#"<?xml version="1.0"?><workbook xmlns:r="x"><sheets>
            <sheet name="첫 탭" sheetId="1" r:id="rId1"/><sheet name="재고(입출고)" sheetId="2" r:id="rId2"/>
            </sheets></workbook>"#;
        let rels = r#"<Relationships><Relationship Id="rId1" Type="w" Target="worksheets/sheet1.xml"/>
            <Relationship Id="rId2" Type="w" Target="/xl/worksheets/sheet2.xml"/></Relationships>"#;
        let shared = r#"<sst><si><t>일련번호</t></si><si><r><t>모</t></r><r><t>델&amp;명</t></r><rPh><t>X</t></rPh></si>
            <si><t xml:space="preserve"> 앞뒤 </t></si></sst>"#;
        let sheet2 = r#"<worksheet><sheetData>
            <row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2" t="s"><v>1</v></c></row>
            <row r="3"><c r="A3"><v>1234567</v></c><c r="B3" t="inlineStr"><is><t>&#xAC00;&#44032;</t></is></c>
              <c r="C3" t="s"><v>2</v></c><c r="D3" t="str"><f>A1</f><v>식값</v></c><c r="E3" t="b"><v>1</v></c><c r="F3"/></row>
            <row><c t="inlineStr"><is><t>r없음</t></is></c></row>
            </sheetData></worksheet>"#;
        let sheet1 = r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>아님</t></is></c></row></sheetData></worksheet>"#;
        let bytes = zip_parts(
            &[
                ("xl/workbook.xml", workbook.as_bytes()),
                ("xl/_rels/workbook.xml.rels", rels.as_bytes()),
                ("xl/sharedStrings.xml", shared.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet1.as_bytes()),
                ("xl/worksheets/sheet2.xml", sheet2.as_bytes()),
            ],
            false,
        );
        let sheet = read_sheet(&bytes, "재고(입출고)").unwrap();
        assert_eq!(sheet.tab, "재고(입출고)");
        assert_eq!(
            sheet.rows,
            vec![
                (2, vec!["일련번호".into(), "".into(), "모델&명".into()]),
                (
                    3,
                    vec![
                        "1234567".into(),
                        "가가".into(),
                        " 앞뒤 ".into(),
                        "식값".into(),
                        "1".into()
                    ]
                ),
                (4, vec!["r없음".into()]),
            ]
        );
        // 찾는 탭이 없으면 첫 탭.
        assert_eq!(read_sheet(&bytes, "없는 탭").unwrap().tab, "첫 탭");
    }

    #[test]
    fn number_cells_keep_plain_text() {
        let sheet = r#"<worksheet><sheetData><row r="1"><c r="A1"><v>1254000</v></c><c r="B1"><v>45992</v></c>
            <c r="C1"><v>1.5</v></c><c r="D1"><v>1.0E3</v></c></row></sheetData></worksheet>"#;
        let bytes = one_sheet_zip(sheet);
        let rows = read_sheet(&bytes, "").unwrap().rows;
        assert_eq!(rows[0].1, vec!["1254000", "45992", "1.5", "1000"]);
    }

    /// 풀어 낸 XML은 한도 안이어도 읽은 칸이 크게 불어나면 멈춰요(새 눈 보안 점검 3): 큰 공유 문자열을
    /// 여러 칸이 가리키는 파일 · 줄마다 아주 먼 칸 하나만 있는 파일.
    #[test]
    fn parsed_size_is_bounded() {
        let big = "가".repeat(400_000); // 1.2MB 글 하나
        let shared = format!("<sst><si><t>{big}</t></si></sst>");
        let mut sheet = String::from("<worksheet><sheetData>");
        for r in 1..=120 {
            sheet.push_str(&format!(
                r#"<row r="{r}"><c r="A{r}" t="s"><v>0</v></c></row>"#
            ));
        }
        sheet.push_str("</sheetData></worksheet>");
        let bytes = zip_parts(
            &[
                ("xl/workbook.xml", br#"<workbook><sheets><sheet name="t" r:id="rId1"/></sheets></workbook>"#),
                (
                    "xl/_rels/workbook.xml.rels",
                    br#"<Relationships><Relationship Id="rId1" Target="worksheets/s.xml"/></Relationships>"#,
                ),
                ("xl/sharedStrings.xml", shared.as_bytes()),
                ("xl/worksheets/s.xml", sheet.as_bytes()),
            ],
            true,
        );
        assert_eq!(read_sheet(&bytes, "t"), Err(XlsxError::TooBig));
        assert_eq!(read_tabs(&bytes, &["t"]), Err(XlsxError::TooBig));

        let mut far = String::from("<worksheet><sheetData>");
        for r in 1..=6000 {
            far.push_str(&format!(
                r#"<row r="{r}"><c r="AMJ{r}" t="inlineStr"><is><t>x</t></is></c></row>"#
            ));
        }
        far.push_str("</sheetData></worksheet>");
        assert_eq!(
            read_sheet(&one_sheet_zip(&far), "t"),
            Err(XlsxError::TooBig)
        );

        // 보통 크기(5000줄 × 40칸)는 그대로 읽어요.
        let mut fine = String::from("<worksheet><sheetData>");
        for r in 1..=5000 {
            fine.push_str(&format!(r#"<row r="{r}">"#));
            for c in 0..40u8 {
                let col = (b'A' + c % 26) as char;
                let col = if c < 26 {
                    col.to_string()
                } else {
                    format!("A{col}")
                };
                fine.push_str(&format!(
                    r#"<c r="{col}{r}" t="inlineStr"><is><t>칸{c}값</t></is></c>"#
                ));
            }
            fine.push_str("</row>");
        }
        fine.push_str("</sheetData></worksheet>");
        let rows = read_sheet(&one_sheet_zip(&fine), "t").unwrap().rows;
        assert_eq!(rows.len(), 5000);
        assert_eq!(rows[4999].1.len(), 40);
    }

    #[test]
    fn serial_dates() {
        assert_eq!(serial_date("45992").as_deref(), Some("2025-12-01"));
        assert_eq!(serial_date("46010").as_deref(), Some("2025-12-19"));
        assert_eq!(serial_date("61").as_deref(), Some("1900-03-01"));
        assert_eq!(serial_date("45992.75").as_deref(), Some("2025-12-01"));
        assert_eq!(serial_date("0"), None);
        assert_eq!(serial_date("abc"), None);
        assert_eq!(serial_date("2026-12-01"), None);
        assert_eq!(serial_date("3000000"), None);
    }

    #[test]
    fn broken_files_are_errors() {
        assert!(matches!(read_sheet(b"", ""), Err(XlsxError::Zip(_))));
        assert!(matches!(
            read_sheet(b"PK\x03\x04 not a zip at all", ""),
            Err(XlsxError::Zip(_))
        ));
        // zip이지만 엑셀이 아니에요.
        let bytes = zip_parts(&[("hello.txt", b"hi")], true);
        assert!(matches!(read_sheet(&bytes, ""), Err(XlsxError::Missing(_))));
        // 끝을 잘라 낸 파일.
        let good = write_sheet("t", &["a"], &[]);
        assert!(matches!(
            read_sheet(&good[..good.len() - 30], ""),
            Err(XlsxError::Zip(_))
        ));
        // 내용을 바꾼 파일(CRC가 달라요).
        let mut bad = zip_parts(&[("xl/workbook.xml", b"<workbook/>")], false);
        let at = find(&bad, b"<workbook/>").unwrap();
        bad[at + 1] = b'W';
        assert!(matches!(read_sheet(&bad, ""), Err(XlsxError::Zip(_))));
    }

    #[test]
    fn huge_entry_is_too_big() {
        let zeros = vec![b' '; ENTRY_MAX + 1];
        let bytes = zip_parts(&[("xl/workbook.xml", &zeros)], true);
        assert!(bytes.len() < 1_000_000);
        assert_eq!(read_sheet(&bytes, ""), Err(XlsxError::TooBig));
    }

    /// 마지막 점검 Minor 2: 아주 먼 칸(XFD)은 버리고, 빈 칸 때문에 줄을 늘리지 않아요(메모리 폭탄 막기).
    #[test]
    fn far_columns_are_dropped() {
        let sheet = r#"<worksheet><sheetData>
            <row r="1"><c r="A1" t="inlineStr"><is><t>가</t></is></c><c r="XFD1" s="3"></c></row>
            <row r="2"><c r="B2"><v>7</v></c><c r="XFC2" t="inlineStr"><is><t>멀어요</t></is></c></row>
            </sheetData></worksheet>"#;
        let got = read_sheet(&one_sheet_zip(sheet), "t").unwrap();
        assert_eq!(
            got.rows,
            vec![(1, vec!["가".into()]), (2, vec!["".into(), "7".into()])]
        );
        assert!(got.rows.iter().all(|(_, c)| c.len() <= COL_MAX));
    }

    /// 마지막 점검 Minor 3: 끝이 잘린 태그(여러 바이트 글자로 끝나도)는 멈추지 않고 거기서 끝나요.
    #[test]
    fn cut_tags_do_not_panic() {
        for tail in [
            "<",
            "<c r=\"A1",
            "<c r=\"가",
            "<row r=\"1\"><c t=\"inlineStr\"><is><t>나",
        ] {
            let sheet =
                format!("<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row>{tail}");
            let got = read_sheet(&one_sheet_zip(&sheet), "t").unwrap();
            assert_eq!(got.rows[0], (1, vec!["1".to_string()]), "{tail}");
        }
    }

    #[test]
    fn unescape_keeps_unknown() {
        assert_eq!(
            unescape("&amp;&lt;&#xAC00;&#44032;&#x0000AC00;&nbsp;& 가;&"),
            "&<가가가&nbsp;& 가;&"
        );
    }

    /// 최종 점검 APIFUZZ-5: 망가진 파일에 `;` 없는 `&`가 아주 길게 이어져도 금방 끝나요(예전에는 `&`마다 글 끝까지 찾아서
    /// 200만 개면 몇 분이 걸렸어요).
    #[test]
    fn unescape_of_many_bare_amps_is_fast() {
        let amps = "&".repeat(2_000_000);
        let started = std::time::Instant::now();
        assert!(unescape(&amps) == amps);
        let took = started.elapsed();
        assert!(took < std::time::Duration::from_secs(20), "{took:?}");
    }

    /// 최종 점검 APIFUZZ-5: 줄 번호가 가장 큰 수인 줄 다음에 번호 없는 줄이 와도 멈추지 않아요.
    #[test]
    fn row_after_last_number_does_not_panic() {
        let sheet = format!(
            r#"<worksheet><sheetData><row r="{}"><c r="A1"><v>1</v></c></row>
            <row><c><v>2</v></c></row></sheetData></worksheet>"#,
            u32::MAX
        );
        let got = read_sheet(&one_sheet_zip(&sheet), "t").unwrap();
        assert_eq!(
            got.rows,
            vec![(u32::MAX, vec!["1".into()]), (u32::MAX, vec!["2".into()])]
        );
    }

    fn one_sheet_zip(sheet: &str) -> Vec<u8> {
        zip_parts(
            &[
                ("xl/workbook.xml", br#"<workbook><sheets><sheet name="t" r:id="rId1"/></sheets></workbook>"#),
                (
                    "xl/_rels/workbook.xml.rels",
                    br#"<Relationships><Relationship Id="rId1" Target="worksheets/s.xml"/></Relationships>"#,
                ),
                ("xl/worksheets/s.xml", sheet.as_bytes()),
            ],
            true,
        )
    }

    fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
        hay.windows(needle.len()).position(|w| w == needle)
    }
}
