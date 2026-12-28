//! 모델 글 맞추기(붙여넣기 입고 설계 3-2): 시트 · 카톡에서 붙인 모델 글과 바코드로 모델 표의 모델을 찾아요.
//!
//! 틀린 모델을 저절로 고르는 것이 가장 나쁜 실패예요(모델 · 색이 틀리면 돈이 틀려요). 그래서 글의 낱말이 **남김없이**
//! 한 모델로 설명될 때만 고르고, 모르는 말 · 빠진 말 · 둘 이상 · 바코드와 다른 말이면 후보로만 줘요.

use crate::models::{self, Keys, ModelHit};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::rc::Rc;
use std::sync::OnceLock;

/// 후보로 주는 수.
pub const CANDIDATES_MAX: usize = 8;
/// '최근에 들어온 같은 것'으로 보는 기간(90일).
const RECENT_MS: i64 = 90 * 24 * 60 * 60 * 1000;
/// 최근 것을 볼 때 읽는 폰 수(뒤에서부터).
const RECENT_UNITS: i64 = 10_000;
/// 거래처가 그 폰을 늘 어느 이름으로 넣었는지 볼 때 새것부터 보는 대수.
const USUAL_UNITS: usize = 10;
/// `units.app_model` 한 칸의 글자 수(앱이 보내는 것과 같은 한도).
const PART_MAX: usize = crate::limits::NAME_MAX;

// ───────── 글 다듬기 ─────────

/// 복사할 때 딸려 온 것을 정리해요: 안 보이는 글자, 전각 글자, 긴 줄표, 여러 빈칸 글자, 자모가 나뉜 한글(NFC).
fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let c = match c {
            '\u{AD}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2069}'
            | '\u{FEFF}' => continue,
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(u32::from(c) - 0xFEE0).unwrap_or(c),
            '\u{2010}'..='\u{2015}' | '\u{2212}' | '\u{FE63}' => '-',
            c if c.is_whitespace() => ' ',
            c => c,
        };
        match out.chars().next_back().and_then(|last| joined(last, c)) {
            Some(both) => {
                out.pop();
                out.push(both);
            }
            None => out.push(c),
        }
    }
    out
}

/// 나뉜 한글 자모를 모아 써요: 첫소리 + 가운뎃소리, 그 글자 + 끝소리.
fn joined(a: char, b: char) -> Option<char> {
    let (a, b) = (u32::from(a), u32::from(b));
    let code = match (a, b) {
        (0x1100..=0x1112, 0x1161..=0x1175) => 0xAC00 + ((a - 0x1100) * 21 + (b - 0x1161)) * 28,
        (0xAC00..=0xD7A3, 0x11A8..=0x11C2) if (a - 0xAC00).is_multiple_of(28) => a + (b - 0x11A7),
        _ => return None,
    };
    char::from_u32(code)
}

/// 견줄 때 쓰는 글 열쇠: 대문자로 바꾸고 빈칸 · `-` · `_` · `/` · `·` · 괄호 · 쉼표를 뺀 글. 남는 것이 없으면 `None`.
pub fn key_of(text: &str) -> Option<String> {
    let key: String = tidy(text)
        .chars()
        .filter(|c| {
            !matches!(
                c,
                ' ' | '-' | '_' | '/' | '·' | 'ㆍ' | '・' | '(' | ')' | '[' | ']' | ','
            )
        })
        .flat_map(char::to_uppercase)
        .collect();
    (!key.is_empty()).then_some(key)
}

// ───────── 낱말 ─────────

/// 만든 곳. 글에 없어도 되지만 있으면 맞아야 해요.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Maker {
    Apple,
    Samsung,
}

/// 낱말 표가 가리키는 뜻.
#[derive(Clone, Copy, Debug)]
enum Is {
    Maker(Maker),
    Name(&'static str),
    MakerName(Maker, &'static str),
    Two(&'static str, &'static str),
    /// 하나로 못 정하는 줄임말(`17P`는 프로일 수도 플러스일 수도 있어요).
    Short(&'static [&'static str]),
    Colour(&'static str),
    Loose(Loose),
    Skip,
}

/// 글에서 읽은 낱말 하나.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Word {
    Maker(Maker),
    /// 꼭 맞아야 하는 이름 조각: 세대(`17` · `S26`)와 갈래(`PRO` · `MAX` · `FOLD`).
    Name(String),
    Short(&'static [&'static str]),
    /// 용량(GB).
    Cap(u32),
    Colour {
        said: String,
        is: &'static str,
    },
    /// 아이폰 코드의 앞 글자(`UIP17PR`의 `U`).
    Lead(String),
    /// 갤럭시 코드: 네 글자(`S942`), 지역까지(`S942N`), 뒤에 색 · 메모리 글자가 붙은 상품 코드인지.
    Code {
        four: String,
        base: String,
        sku: bool,
    },
    /// 모르는 말.
    Other(String),
    // 아래는 앞뒤를 이어 볼 때까지만 있어요(`settle`이 정해요).
    Num(String),
    Letter(char),
    Loose(Loose, String),
}

/// 앞뒤의 말에 따라 뜻이 달라지는 말.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Loose {
    /// '라이트': 색 옆이면 색의 말(라이트 블루), 아니면 이름의 말(탭 라이트).
    Light,
    /// 폴드 · 플립 앞의 `Z`(있어도 없어도 같은 모델).
    Zed,
    Giga,
    Tera,
    /// 세는 말(3대). 앞의 숫자와 함께 버려요.
    Count,
    /// 갈래가 없다는 말(`S26 일반` · `17기본`).
    Base,
}

use Is::{Loose as L, Maker as K, MakerName as KN, Name as N};
use Loose::{Base, Count, Giga, Light, Tera, Zed};
use Maker::{Apple, Samsung};

/// 이름의 말들.
const NAME_WORDS: &[(&[&str], Is)] = &[
    (&["아이폰", "애플", "IPHONE", "APPLE"], K(Apple)),
    (
        &["갤럭시", "갤", "삼성", "삼성전자", "GALAXY", "SAMSUNG"],
        K(Samsung),
    ),
    (&["아이패드", "IPAD"], KN(Apple, "IPAD")),
    (&["애플워치", "APPLEWATCH"], KN(Apple, "WATCH")),
    (&["에어팟", "AIRPODS", "AIRPOD"], KN(Apple, "AIRPODS")),
    (&["갤탭"], KN(Samsung, "TAB")),
    (&["프로", "PRO"], N("PRO")),
    (&["맥스", "MAX"], N("MAX")),
    (&["프맥"], Is::Two("PRO", "MAX")),
    (&["플러스", "PLUS"], N("PLUS")),
    (&["울트라", "ULTRA"], N("ULTRA")),
    (&["에어", "AIR"], N("AIR")),
    (&["미니", "MINI"], N("MINI")),
    (&["폴드", "FOLD"], N("FOLD")),
    (&["플립", "FLIP"], N("FLIP")),
    (&["엣지", "EDGE"], N("EDGE")),
    (&["노트", "NOTE"], N("NOTE")),
    (&["버즈", "BUDS"], N("BUDS")),
    (&["워치", "WATCH"], N("WATCH")),
    (&["탭", "TAB"], N("TAB")),
    (&["퀀텀", "QUANTUM"], N("QUANTUM")),
    (&["점프", "JUMP"], N("JUMP")),
    (&["와이드", "WIDE"], N("WIDE")),
    (&["버디", "BUDDY"], N("BUDDY")),
    (&["클래식", "CLASSIC"], N("CLASSIC")),
    (&["LITE"], N("LITE")),
    (&["LTE"], N("LTE")),
    (&["FE"], N("FE")),
    (&["SE"], N("SE")),
    (&["라이트", "LIGHT"], L(Light)),
    (&["Z"], L(Zed)),
    (&["기가"], L(Giga)),
    (&["테라"], L(Tera)),
    (&["대", "개"], L(Count)),
    (
        &[
            "정품",
            "국내",
            "국내용",
            "새상품",
            "새제품",
            "신품",
            "미개봉",
            "단말기",
            "휴대폰",
            "핸드폰",
            "스마트폰",
            "폰",
            "모델",
            "모델명",
            "기종",
            "색상",
            "용량",
            "컬러",
            "세대",
        ],
        Is::Skip,
    ),
];

/// 뒤에 제 번호가 오는 폰 이름(`폴드 8` · `버디 5`).
const NUMBERED: &[&str] = &["FOLD", "FLIP", "NOTE", "QUANTUM", "JUMP", "WIDE", "BUDDY"];

/// 색의 말들(첫째가 대표 글). 표의 색도 글의 색도 이것으로 풀어 견줘요.
const COLOUR_WORDS: &[&[&str]] = &[
    &["실버", "은색", "SILVER"],
    &["블랙", "검정", "검정색", "검은색", "BLACK"],
    &["화이트", "흰색", "하얀색", "하양", "백색", "WHITE"],
    &["골드", "금색", "GOLD"],
    &["그레이", "회색", "GRAY", "GREY"],
    &["그래파이트", "그라파이트", "GRAPHITE"],
    &["블루", "파랑", "파란색", "파랑색", "BLUE"],
    &["네이비", "남색", "NAVY"],
    &["퍼플", "보라", "보라색", "PURPLE"],
    &["바이올렛", "바이올릿", "VIOLET"],
    &["핑크", "분홍", "분홍색", "PINK"],
    &["그린", "초록", "초록색", "녹색", "GREEN"],
    &["민트", "MINT"],
    &["레드", "빨강", "빨간색", "RED"],
    &["오렌지", "주황", "주황색", "ORANGE"],
    &["옐로", "옐로우", "노랑", "노란색", "YELLOW"],
    &["크림", "CREAM"],
    &["베이지", "BEIGE"],
    &["라벤더", "LAVENDER"],
    &["라일락", "LILAC"],
    &["티타늄", "타이타늄", "티타니움", "TITANIUM"],
    &["내추럴", "내츄럴", "네추럴", "네츄럴", "NATURAL"],
    &["데저트", "DESERT"],
    &["코발트", "COBALT"],
    &["미드나이트", "MIDNIGHT"],
    &["스타라이트", "STARLIGHT"],
    &["울트라마린", "ULTRAMARINE"],
    &["세이지", "SAGE"],
    &["라임", "LIME"],
    &["브론즈", "BRONZE"],
    &["코랄", "CORAL"],
    &["아이보리", "IVORY"],
    &["카키", "KHAKI"],
    &["브라운", "BROWN"],
    &["버건디", "BURGUNDY"],
    &["섀도우", "쉐도우", "섀도", "쉐도", "SHADOW"],
    &["문라이트", "MOONLIGHT"],
    &["인디고", "INDIGO"],
    &["딥", "DEEP"],
    &["다크", "DARK"],
    &["틸", "TEAL"],
    &["로즈", "ROSE"],
    &["스카이", "SKY"],
    &["스페이스", "SPACE"],
    &["클라우드", "CLOUD"],
    &["코스믹", "COSMIC"],
    &["미스트", "MIST"],
    &["아이시", "ICY"],
    &["아이스", "ICE"],
    &["제트", "JET"],
    &["어썸", "AWESOME"],
    &["팬텀", "PHANTOM"],
    &["미스틱", "MYSTIC"],
    &["퍼시픽", "PACIFIC"],
    &["시에라", "SIERRA"],
    &["알파인", "ALPINE"],
    &["크래프티드", "CRAFTED"],
    &["샌드", "SAND"],
    &["피치", "PEACH"],
    &["와인", "WINE"],
    &["차콜", "CHARCOAL"],
    &["블루베리", "BLUEBERRY"],
    &["피스타치오", "PISTACHIO"],
    &["오닉스", "ONYX"],
    &["마블", "MARBLE"],
    &["앰버", "AMBER"],
    &["제이드", "JADE"],
    &["올리브", "OLIVE"],
];

/// 위의 말 가운데 다른 색을 **꾸미는** 말. 나머지는 그 자체로 한 색이에요: `오렌지`는 코스믹 오렌지를 덜 적은 것이지만 `실버`와
/// 실버블루는 다른 색이에요.
const DRESSING: &[&str] = &[
    "티타늄",
    "내추럴",
    "데저트",
    "코발트",
    "미드나이트",
    "섀도우",
    "문라이트",
    "딥",
    "다크",
    "라이트",
    "스카이",
    "스페이스",
    "클라우드",
    "코스믹",
    "미스트",
    "아이시",
    "아이스",
    "제트",
    "어썸",
    "팬텀",
    "미스틱",
    "퍼시픽",
    "시에라",
    "알파인",
    "크래프티드",
    "샌드",
    "코랄",
    "오닉스",
    "마블",
    "앰버",
    "제이드",
];

/// 그 자체로 한 색인 말인지(꾸미는 말 · 모르는 말은 아니에요).
fn is_hue(word: &str) -> bool {
    !DRESSING.contains(&word) && COLOUR_WORDS.iter().any(|words| words[0] == word)
}

/// 세대 바로 뒤에만 오는 줄임말(`17PM` · `17E` · `UIP17PR` · `S26울`).
const SUFFIXES: &[(&str, Is)] = &[
    ("PRM", Is::Two("PRO", "MAX")),
    ("PM", Is::Two("PRO", "MAX")),
    ("PR", N("PRO")),
    ("PL", N("PLUS")),
    ("E", N("E")),
    ("P", Is::Short(&["PRO", "PLUS"])),
    ("U", Is::Short(&["ULTRA"])),
    ("M", Is::Short(&["MINI", "MAX"])),
    ("A", Is::Short(&["AIR"])),
    ("울", Is::Short(&["ULTRA"])),
    ("플", Is::Short(&["PLUS"])),
    ("프", Is::Short(&["PRO"])),
    ("일반", L(Base)),
    ("기본", L(Base)),
    ("노말", L(Base)),
    ("노멀", L(Base)),
];

/// 갤럭시 코드 → 부르는 이름(앱 `LabelTables`의 이름과 같아요). 재고의 갤럭시는 거의 코드뿐이라, 펫네임이 없는 줄은 이 이름으로
/// 불러요. 글의 코드와 이름이 서로 다른 말을 하는지도 이것으로 봐요.
const GALAXY_NAMES: &[(&str, &str)] = &[
    ("S921", "S24"),
    ("S926", "S24+"),
    ("S928", "S24 울트라"),
    ("S721", "S24 FE"),
    ("S931", "S25"),
    ("S936", "S25+"),
    ("S937", "S25 엣지"),
    ("S938", "S25 울트라"),
    ("S731", "S25 FE"),
    ("S942", "S26"),
    ("S947", "S26+"),
    ("S948", "S26 울트라"),
    ("S741", "S26 FE"),
    ("F741", "Z 플립6"),
    ("F766", "Z 플립7"),
    ("F761", "Z 플립7 FE"),
    ("F776", "Z 플립8"),
    ("F956", "Z 폴드6"),
    ("F966", "Z 폴드7"),
    ("F971", "Z 폴드8"),
    ("F976", "Z 폴드8 울트라"),
    ("A155", "A15"),
    ("A165", "A16"),
    ("A175", "A17"),
    ("A185", "A18"),
    ("A256", "A25 5G"),
    ("A356", "A35 5G"),
    ("A366", "A36 5G"),
    ("A376", "A37 5G"),
    ("A156", "버디3"),
    ("A166", "버디4"),
    ("A176", "버디5"),
    ("A556", "퀀텀5"),
    ("A566", "퀀텀6"),
    ("M156", "와이드7"),
    ("M166", "와이드8"),
    ("M176", "와이드9"),
    ("M366", "점프4"),
    ("A276", "점프5"),
];

/// 부르는 이름이 같은 두 폰: 이름, LTE 폰의 코드, 5G 폰의 코드. 이름만 적은 글은 어느 폰인지 말하지 않아요(하나만 표에 있어도요).
/// 위의 표에 `5G`라고 적힌 A25 · A35 · A36 · A37은 5G뿐이에요.
const LTE_AND_5G: &[(&str, &str, &str)] = &[
    ("A15", "A155", "A156"),
    ("A16", "A165", "A166"),
    ("A17", "A175", "A176"),
    ("A18", "A185", "A186"),
];

/// 첫 글자 → 그 글자로 시작하는 낱말들(긴 것 먼저: 울트라마린 > 울트라).
fn vocabulary() -> &'static HashMap<char, Vec<(&'static str, Is)>> {
    static WORDS: OnceLock<HashMap<char, Vec<(&'static str, Is)>>> = OnceLock::new();
    WORDS.get_or_init(|| {
        let mut by: HashMap<char, Vec<(&'static str, Is)>> = HashMap::new();
        let names = NAME_WORDS
            .iter()
            .flat_map(|(words, is)| words.iter().map(move |w| (*w, *is)));
        let colours = COLOUR_WORDS
            .iter()
            .flat_map(|words| words.iter().map(move |w| (*w, Is::Colour(words[0]))));
        for (word, is) in names.chain(colours) {
            if let Some(c) = word.chars().next() {
                by.entry(c).or_default().push((word, is));
            }
        }
        for list in by.values_mut() {
            list.sort_by_key(|(w, _)| std::cmp::Reverse(w.len()));
        }
        by
    })
}

/// 숫자 글 → 용량(GB). 단위가 없으면 흔한 용량만 용량으로 봐요(17은 세대예요).
fn capacity(num: &str, unit: &str) -> Option<u32> {
    match (num, unit) {
        ("1", "T" | "TB") => Some(1024),
        ("2", "T" | "TB") => Some(2048),
        ("32" | "64" | "128" | "256" | "512" | "1024", "" | "G" | "GB") => num.parse().ok(),
        _ => None,
    }
}

/// 통째로 용량인 글(`256` · `256GB` · `1T`).
fn capacity_text(s: &str) -> Option<u32> {
    let n = s.bytes().take_while(u8::is_ascii_digit).count();
    capacity(&s[..n], &s[n..])
}

/// 끝에 붙은 용량을 떼요: `UIP17PR256G` → (`UIP17PR`, 256).
fn cut_capacity(s: &str) -> Option<(&str, u32)> {
    ["1024", "512", "256", "128", "64", "32", "1", "2"]
        .iter()
        .find_map(|num| {
            let units: &[&str] = if num.len() == 1 {
                &["TB", "T"]
            } else {
                &["", "GB", "G"]
            };
            units.iter().find_map(|unit| {
                let head = s.strip_suffix(unit)?.strip_suffix(num)?;
                (!head.is_empty()).then_some((head, capacity(num, unit)?))
            })
        })
}

/// 용량의 화면 글(폰클 가져오기와 같은 모양).
fn capacity_words(gb: u32) -> String {
    match gb {
        1024 | 2048 => format!("{}TB", gb / 1024),
        _ => format!("{gb}GB"),
    }
}

/// 같은 갈래의 글자가 이어진 조각.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Class {
    Hangul,
    Latin,
    Plus,
    Alien,
}

#[derive(Clone, Debug)]
struct Piece {
    class: Class,
    text: String,
    /// 앞 조각과 `_` · `-` 말고 다른 것(빈칸 · `/` …)으로 떨어져 있는지. 폰클 이름은 용량을 `_`로 붙여 적어요.
    gap: bool,
}

fn class_of(c: char) -> Option<Class> {
    match c {
        '가'..='힣' | 'ㄱ'..='ㆎ' if c != 'ㆍ' => Some(Class::Hangul),
        '+' => Some(Class::Plus),
        c if c.is_ascii_alphanumeric() => Some(Class::Latin),
        c if c.is_alphanumeric() => Some(Class::Alien),
        _ => None,
    }
}

/// 폴드 · 플립을 줄여 적은 말을 풀어 써요: `폴7` → 폴드7, `Z플7` → Z플립7, `제트 플립7` · `지폴7` → Z 플립7 · Z폴드7. 한 자리 세대
/// 앞에서만 그렇게 읽어요: 세대 바로 뒤의 플(`16플 2`)은 플러스이고, 제트는 색(제트 블랙)이기도 해요.
fn unfold(text: String) -> String {
    let han = |c: char| class_of(c) == Some(Class::Hangul);
    let number = |c: char| c.is_ascii_digit();
    let known = |s: &str| cut(s, false, &mut Vec::new(), &mut HashSet::new());
    let mut out = String::new();
    let mut from = 0;
    for (at, word) in text.match_indices(['폴', '플']) {
        let (front, tail) = (&text[..at], &text[at + word.len()..]);
        let end = if word == "폴" { "드" } else { "립" };
        // 앞에 붙은 말. 제트는 띄어 적기도 해요
        let mut head = &front[front.trim_end_matches(han).len()..];
        let mut gap = "";
        if head.is_empty() {
            let near = front.trim_end_matches(' ');
            let last = &near[near.trim_end_matches(han).len()..];
            if last.ends_with("제트") {
                (head, gap) = (last, &front[near.len()..]);
            }
        }
        let zed = head.strip_suffix("제트");
        let zed = zed.or_else(|| head.strip_suffix("지").filter(|_| !known(head)));

        let next = tail.trim_start_matches([' ', '-', '_']);
        let (num, unit) = next.split_at(next.len() - next.trim_start_matches(number).len());
        // 용량(`1T`) · 통신 방식(`5G`) · 대수(`3대`)가 아니어야 해요
        let units = ["G", "g", "T", "t", "기가", "테라", "대", "개"];
        let gen = num.len() == 1 && !units.iter().any(|u| unit.starts_with(u))
            || gen_and_capacity(num).is_some_and(|(gen, _)| gen.len() == 1);
        let close = next.len() == tail.len();
        let plus = word == "플" && head.is_empty() && front.ends_with(number);
        // 띄어 적은 `S26 256 블랙 플 1`의 플은 무슨 말인지 몰라요
        let clear = close || word == "폴" || !front.contains(number);
        let short = gen && clear && !plus;

        let whole = tail.starts_with(end) && zed.is_some();
        if !(short || whole) || !known(zed.unwrap_or(head)) {
            continue;
        }
        let lead = zed.map_or(0, |lead| head.len() - lead.len() + gap.len());
        out.push_str(&text[from..at - lead]);
        if zed.is_some() {
            out.push('Z');
            out.push_str(gap);
        }
        out.push_str(word);
        if short {
            out.push_str(end);
        }
        from = at + word.len();
    }
    out.push_str(&text[from..]);
    out
}

/// 글을 조각으로 나눠요: 빈칸 · 기호에서 끊고, 한글과 영문 · 숫자의 경계에서도 끊어요.
fn pieces_of(text: &str) -> Vec<Piece> {
    let mut out: Vec<Piece> = Vec::new();
    let mut last = None;
    let mut gap = false;
    for c in unfold(tidy(text)).chars().flat_map(char::to_uppercase) {
        let class = class_of(c);
        gap |= class.is_none() && !matches!(c, '_' | '-');
        if let Some(class) = class {
            match out.last_mut() {
                Some(p) if last == Some(class) && class != Class::Plus => p.text.push(c),
                _ => out.push(Piece {
                    class,
                    text: c.to_string(),
                    gap: std::mem::take(&mut gap),
                }),
            }
        }
        last = class;
    }
    out
}

fn push(out: &mut Vec<Word>, word: &str, is: Is) {
    match is {
        Is::Maker(m) => out.push(Word::Maker(m)),
        Is::Name(n) => out.push(Word::Name(n.to_string())),
        Is::MakerName(m, n) => {
            out.push(Word::Maker(m));
            out.push(Word::Name(n.to_string()));
        }
        Is::Two(a, b) => {
            out.push(Word::Name(a.to_string()));
            out.push(Word::Name(b.to_string()));
        }
        Is::Short(alts) => out.push(Word::Short(alts)),
        Is::Colour(is) => out.push(Word::Colour {
            said: word.to_string(),
            is,
        }),
        Is::Loose(loose) => out.push(Word::Loose(loose, word.to_string())),
        Is::Skip => {}
    }
}

/// 조각을 아는 낱말로 **남김없이** 나눠요(긴 낱말 먼저, 안 되면 돌아와서 다른 길로). 모르는 것이 남으면 거짓이에요.
/// `after_gen`은 바로 앞이 세대인지(`17PM`의 `PM`), `dead`는 이미 안 되는 것으로 드러난 자리예요.
fn cut(s: &str, after_gen: bool, out: &mut Vec<Word>, dead: &mut HashSet<(usize, bool)>) -> bool {
    let Some(first) = s.chars().next() else {
        return true;
    };
    if dead.contains(&(s.len(), after_gen)) {
        return false;
    }
    let at = out.len();
    let digits = s.bytes().take_while(u8::is_ascii_digit).count();
    if digits > 0 {
        let (num, rest) = s.split_at(digits);
        for unit in ["GB", "G", "TB", "T"] {
            if let (Some(tail), Some(cap)) = (rest.strip_prefix(unit), capacity(num, unit)) {
                out.push(Word::Cap(cap));
                if cut(tail, false, out, dead) {
                    return true;
                }
                out.truncate(at);
            }
        }
        if let Some(tail) = rest.strip_prefix('G').filter(|_| num == "5") {
            out.push(Word::Name("5G".to_string()));
            if cut(tail, false, out, dead) {
                return true;
            }
            out.truncate(at);
        }
        if let Some((gen, cap)) = gen_and_capacity(num) {
            out.push(Word::Num(gen.to_string()));
            out.push(Word::Cap(cap));
            if cut(past_unit(rest), false, out, dead) {
                return true;
            }
            out.truncate(at);
        }
        if digits <= 4 {
            out.push(Word::Num(num.to_string()));
            if cut(rest, true, out, dead) {
                return true;
            }
            out.truncate(at);
        }
    } else {
        if matches!(first, 'S' | 'A' | 'M' | 'F') {
            let tail = &s[1..];
            let n = tail.bytes().take_while(u8::is_ascii_digit).count();
            let (num, rest) = tail.split_at(n);
            let split = match n {
                1 | 2 => Some((num, None)),
                _ => gen_and_capacity(num).map(|(gen, cap)| (gen, Some(cap))),
            };
            if let Some((gen, cap)) = split {
                out.push(Word::Name(format!("{first}{gen}")));
                out.extend(cap.map(Word::Cap));
                let tail = if cap.is_some() { past_unit(rest) } else { rest };
                if cut(tail, cap.is_none(), out, dead) {
                    return true;
                }
                out.truncate(at);
            }
        }
        // 갤럭시에는 프로가 없어요: `S26프`는 갈래를 잘못 적은 거예요
        let galaxy = matches!(out.as_slice(), [.., Word::Letter(_), Word::Num(_)]);
        let bare = matches!(out.last(), Some(Word::Num(_))) && !galaxy;
        let suffixes = SUFFIXES.iter();
        let suffixes = suffixes.filter(|(word, _)| after_gen && (bare || *word != "프"));
        let words = vocabulary().get(&first).into_iter().flatten();
        for (word, is) in words.chain(suffixes) {
            if let Some(tail) = s.strip_prefix(word) {
                push(out, word, *is);
                if cut(tail, false, out, dead) {
                    return true;
                }
                out.truncate(at);
            }
        }
    }
    dead.insert((s.len(), after_gen));
    false
}

/// 용량 숫자 뒤의 단위를 지나요.
fn past_unit(s: &str) -> &str {
    s.strip_prefix("GB")
        .or_else(|| s.strip_prefix('G'))
        .unwrap_or(s)
}

/// 세대와 용량이 붙은 숫자: `17256` → (`17`, 256). 숫자 자체가 용량이면 아니에요.
fn gen_and_capacity(num: &str) -> Option<(&str, u32)> {
    if num.len() < 4 || capacity(num, "").is_some() {
        return None;
    }
    let (gen, cap) = cut_capacity(num)?;
    (gen.len() <= 2).then_some((gen, cap))
}

/// 세대와 용량을 붙여 적은 토막에서 용량을 뗀 것: `S27256G` → S27.
fn without_capacity(part: &str) -> Option<&str> {
    let digit = |c: char| c.is_ascii_digit();
    let front = &part[..=part.rfind(digit)?];
    let from = front.trim_end_matches(digit).len();
    let (gen, _) = gen_and_capacity(&front[from..])?;
    Some(&front[..from + gen.len()])
}

/// 아이폰 코드(`UIP17PR` · `IP17PM`)의 앞 글자와 뒤쪽. 플립(`FLIP7`)은 아니에요.
fn apple_code(p: &str) -> Option<(&str, &str)> {
    let at = p.find("IP").filter(|at| *at <= 2)?;
    let (lead, body) = (&p[..at], &p[at + 2..]);
    let letters = lead.bytes().all(|b| b.is_ascii_uppercase());
    (letters && lead != "FL" && body.starts_with(|c: char| c.is_ascii_digit()))
        .then_some((lead, body))
}

/// 갤럭시 코드로 읽은 것.
struct Galaxy<'a> {
    four: &'a str,
    base: &'a str,
    sku: bool,
    cap: Option<u32>,
}

/// 갤럭시 코드: `SMS942N` · `S942N256` · `S942`, 뒤에 색 · 메모리 글자가 이어지는 소매 코드(`S942NZKEKOO`)와 줄 바코드
/// 앞부분(`SMA175AA`). 그 밖의 글자가 이어지면 아니에요.
fn galaxy_code(p: &str) -> Option<Galaxy<'_>> {
    let s = p.strip_prefix("SM").unwrap_or(p);
    let b = s.as_bytes();
    if b.len() < 4 || !b[0].is_ascii_uppercase() || !b[1..4].iter().all(u8::is_ascii_digit) {
        return None;
    }
    let (four, rest) = s.split_at(4);
    let of = |base, sku, cap| {
        Some(Galaxy {
            four,
            base,
            sku,
            cap,
        })
    };
    if rest.is_empty() {
        return of(four, false, None);
    }
    if let Some(cap) = capacity_text(rest) {
        return of(four, false, Some(cap));
    }
    if !rest.starts_with(|c: char| c.is_ascii_uppercase()) {
        return None;
    }
    let (base, tail) = (&s[..5], &s[5..]);
    let letters = rest.bytes().all(|b| b.is_ascii_uppercase());
    match (tail.len(), capacity_text(tail)) {
        (0, _) => of(base, false, None),
        (_, Some(cap)) => of(base, false, Some(cap)),
        (1, _) if letters => of(four, true, None),
        (3, _) if letters => of(base, true, None),
        (6, _) if letters && tail[3..].starts_with("KO") => of(base, true, None),
        _ => None,
    }
}

/// 영문 · 숫자 조각 하나의 낱말들.
fn latin(p: &str, after_gen: bool, out: &mut Vec<Word>) {
    match p {
        "G" | "GB" => return push(out, p, L(Giga)),
        "T" | "TB" => return push(out, p, L(Tera)),
        "EA" | "PCS" => return push(out, p, L(Count)),
        "SM" => return push(out, p, K(Samsung)),
        "MM" if after_gen => return,
        _ => {}
    }
    if let (1, Some(c @ ('S' | 'A' | 'M' | 'F'))) = (p.len(), p.chars().next()) {
        if !(after_gen && matches!(c, 'A' | 'M')) {
            return out.push(Word::Letter(c));
        }
    }
    let at = out.len();
    let mut dead = HashSet::new();
    // 세대 뒤의 `E256`은 갤럭시 코드가 아니라 17e의 e와 용량이에요
    if after_gen && cut(p, true, out, &mut dead) {
        return;
    }
    out.truncate(at);
    dead.clear();
    let known = match (apple_code(p), galaxy_code(p)) {
        (Some((lead, body)), _) => {
            out.push(Word::Maker(Apple));
            if !lead.is_empty() {
                out.push(Word::Lead(lead.to_string()));
            }
            cut(body, false, out, &mut dead)
        }
        (None, Some(g)) => {
            out.push(Word::Code {
                four: g.four.to_string(),
                base: g.base.to_string(),
                sku: g.sku,
            });
            out.extend(g.cap.map(Word::Cap));
            true
        }
        (None, None) => !after_gen && cut(p, false, out, &mut dead),
    };
    if !known {
        out.truncate(at);
        out.push(Word::Other(p.to_string()));
    }
}

/// 세대(`17` · `S26`)가 이미 나왔는지.
fn has_gen(words: &[Word]) -> bool {
    words.iter().any(|w| match w {
        Word::Name(n) => is_gen(n),
        Word::Num(n) => capacity(n, "").is_none(),
        _ => false,
    })
}

/// 아이폰의 세대(`17`)인지. 갤럭시의 세대에는 글자가 붙어요(`S26`).
fn is_iphone_gen(w: &Word) -> bool {
    matches!(w, Word::Name(n) if n.bytes().all(|b| b.is_ascii_digit()))
}

/// 조각들 → 낱말들.
fn words_of(pieces: &[Piece]) -> Vec<Word> {
    words_beside(pieces, &[])
}

/// 코드(`code`의 낱말들)를 떼어 낸 나머지 조각의 낱말들.
fn words_beside(pieces: &[Piece], code: &[Word]) -> Vec<Word> {
    let mut out: Vec<Word> = Vec::new();
    for p in pieces {
        let after_gen = match out.last() {
            Some(Word::Num(n)) => capacity(n, "").is_none(),
            Some(Word::Name(n)) => n.ends_with(|c: char| c.is_ascii_digit()),
            _ => false,
        };
        match p.class {
            Class::Latin => latin(&p.text, after_gen, &mut out),
            Class::Hangul => {
                let at = out.len();
                if !cut(&p.text, after_gen, &mut out, &mut HashSet::new()) {
                    out.truncate(at);
                    out.push(Word::Other(p.text.clone()));
                }
            }
            // 'S26+'의 플러스. 통신사 'U+'나 '12GB+256GB' · '12+256'의 더하기는 갈래가 아니에요.
            Class::Plus
                if after_gen
                    && !matches!(out.as_slice(), [front @ .., Word::Num(_)] if has_gen(front)) =>
            {
                out.push(Word::Name("PLUS".to_string()))
            }
            Class::Plus | Class::Alien => out.push(Word::Other(p.text.clone())),
        }
    }
    settle(out, code)
}

/// 제 세대를 가진 이름의 시작인지(`S26` · `아이폰 17` · `Z 폴드 8` · `17 프로`).
fn starts_name(words: &[Word]) -> bool {
    let gen = |n: &str| capacity(n, "").is_none();
    match words {
        [Word::Name(name), Word::Num(n), ..] if NUMBERED.contains(&name.as_str()) => gen(n),
        [Word::Name(name), ..] => is_gen(name),
        [Word::Maker(_) | Word::Letter(_) | Word::Lead(_), Word::Num(n), ..] => gen(n),
        [Word::Num(n), Word::Name(_) | Word::Short(_) | Word::Loose(Base, _), ..] => gen(n),
        [Word::Maker(_) | Word::Loose(Zed, _), rest @ ..] => starts_name(rest),
        _ => false,
    }
}

/// 앞뒤를 봐야 아는 낱말을 정해요: `S 26` → S26, `256 기가` → 용량, `3대` → 버림, 라이트, 폴드 앞의 Z. `code`는 글에서 먼저 떼어 낸
/// 코드의 낱말이에요.
fn settle(mut words: Vec<Word>, code: &[Word]) -> Vec<Word> {
    // 등급(`17 A급`)의 A와 통신사(`S26 U+`)의 U는 갈래의 줄임말이 아니에요
    for i in 1..words.len() {
        let letter = match (&words[i - 1], &words[i]) {
            (Word::Short(["AIR"]), Word::Other(s)) if s == "급" => "A",
            (Word::Short(["ULTRA"]), Word::Other(s)) if s == "+" => "U",
            _ => continue,
        };
        words[i - 1] = Word::Other(letter.to_string());
    }
    let foldable = words
        .iter()
        .any(|w| matches!(w, Word::Name(n) if n == "FOLD" || n == "FLIP"));
    let loose = |w: Option<&Word>| match w {
        Some(Word::Loose(kind, _)) => Some(*kind),
        _ => None,
    };
    let coloured =
        |w: Option<&Word>| matches!(w, Some(Word::Colour { .. })) || loose(w) == Some(Light);
    let mut out: Vec<Word> = Vec::with_capacity(words.len());
    let mut i = 0;
    while i < words.len() {
        let next = words.get(i + 1);
        let mut used = 1;
        match &words[i] {
            Word::Letter(c) => match next {
                Some(Word::Num(n)) if n.len() <= 2 => {
                    out.push(Word::Name(format!("{c}{n}")));
                    used = 2;
                }
                _ => out.push(Word::Other(c.to_string())),
            },
            Word::Num(n) => match (loose(next), capacity(n, "")) {
                (Some(Count), _) => used = 2,
                (Some(Tera), _) if capacity(n, "T").is_some() => {
                    out.extend(capacity(n, "T").map(Word::Cap));
                    used = 2;
                }
                (_, Some(cap)) => out.push(Word::Cap(cap)),
                // 램(12GB)일 수도 있어요
                (Some(Giga), None) => {
                    out.push(Word::Other(format!("{n}GB")));
                    used = 2;
                }
                _ => {
                    let gen = Word::Name(n.clone());
                    let coded = |w: &Word| matches!(w, Word::Code { .. });
                    let coded = !code.is_empty() || out.iter().any(coded);
                    let name =
                        |w: &Word| matches!(w, Word::Name(_) | Word::Maker(_) | Word::Lead(_));
                    let beside = out.last().is_some_and(name);
                    // 세대를 이미 적었으면 다른 맨숫자는 램 · 대수 · 연도예요(`S26 12/256` · `17 2026`). 코드를 적었을 때도
                    // 이름 바로 뒤(`SM-F776N 플립 8`)가 아니면 그래요(`SM-S942N 256 블랙 1`)
                    let told = has_gen(&out) || has_gen(code) || coded && !beside;
                    let again = out.contains(&gen) || code.contains(&gen);
                    // 뒤에 이름이 따로 있으면 차례 번호이고(`12 S26`), 이름과 떨어진 한 자리 수는 대수예요(`아이폰 에어 256 블랙 1`).
                    // 바로 뒤가 갈래면 세대예요(`8플립`)
                    let rest = &words[i + 1..];
                    let kind = matches!(rest, [Word::Name(_) | Word::Short(_), ..]);
                    let count = !beside && (starts_name(rest) || n.len() == 1 && !kind);
                    out.push(if count || told && !again {
                        Word::Other(n.clone())
                    } else {
                        gen
                    });
                }
            },
            Word::Loose(Light, said) => {
                let before = i.checked_sub(1).and_then(|p| words.get(p));
                out.push(if coloured(next) || coloured(before) {
                    Word::Colour {
                        said: said.clone(),
                        is: "라이트",
                    }
                } else {
                    Word::Name("LITE".to_string())
                });
            }
            Word::Loose(Zed, _) if foldable => {}
            Word::Loose(Giga | Tera, _) => {}
            // 뒤에 갈래를 또 적었으면(`S26 일반 울트라`) 어느 쪽인지 몰라요
            Word::Loose(Base, _) if !words[i + 1..].iter().any(is_kind) => {}
            Word::Loose(_, said) => out.push(Word::Other(said.clone())),
            // 세대와 떨어져 적은 e(`아이폰17 256 블랙 e`)도 17e라는 말일 수 있어요
            Word::Other(s) if s == "E" && out.iter().any(is_iphone_gen) => {
                out.push(Word::Name(s.clone()));
            }
            w => out.push(w.clone()),
        }
        i += used;
    }
    out
}

/// 뜻이 하나뿐인 줄임말(`S26울` · `16플`)을 그 뜻의 이름 조각으로 바꿔요. 둘 이상인 것(`17P`)은 그대로 둬요.
fn spelt(words: Vec<Word>) -> Vec<Word> {
    let words = words.into_iter().map(|w| match w {
        Word::Short([one]) => Word::Name((*one).to_string()),
        w => w,
    });
    words.collect()
}

/// 낱말의 견줄 글(색은 대표 글).
fn plain(w: &Word) -> String {
    match w {
        Word::Colour { is, .. } => (*is).to_string(),
        Word::Name(s) | Word::Other(s) | Word::Lead(s) | Word::Num(s) => s.clone(),
        Word::Code { base, .. } => base.clone(),
        Word::Cap(gb) => capacity_words(*gb),
        Word::Maker(m) => format!("{m:?}"),
        Word::Short(alts) => alts.concat(),
        Word::Letter(c) => c.to_string(),
        Word::Loose(_, s) => s.clone(),
    }
}

fn has_digit(s: &str) -> bool {
    s.bytes().any(|b| b.is_ascii_digit())
}

/// 세대를 말하는 이름 조각인지(`17` · `S26`).
fn is_gen(name: &str) -> bool {
    has_digit(name) && name != "5G"
}

/// 갈래를 말하는 낱말인지(`PRO` · `17P`의 P).
fn is_kind(w: &Word) -> bool {
    let kind = |n: &str| !is_gen(n) && n != "5G" && n != "LTE";
    matches!(w, Word::Short(_)) || matches!(w, Word::Name(n) if kind(n))
}

/// 모델도 색도 바꾸지 않는 덧말인지: 수량 · 램(`2` · `12GB`), 통신사, 등급(`A급`), 상자 · 상품 상태.
fn is_idle(s: &str) -> bool {
    let digits = s.bytes().take_while(u8::is_ascii_digit).count();
    let small = matches!((digits, &s[digits..]), (1 | 2, "" | "GB"));
    let letter = s.len() == 1 && s.bytes().all(|b| b.is_ascii_uppercase());
    small || letter || s == "+" || NOT_COLOURS.contains(&s)
}

/// 색의 이름처럼 끝나는 말인지(`새벽빛` · `하늘색`). 사람 이름 · 매장 이름과 달라요(`한빛`은 사람 이름이에요).
fn is_shade_like(s: &str) -> bool {
    s.chars().count() > 1 && s.ends_with(['색', '빛']) && !s.ends_with("한빛")
}

/// 갈래를 잘못 적은 것일 수 있는 말인지(`울트러` · `ULTR`).
fn is_misspelt(s: &str) -> bool {
    let letters = hangul(s) || s.bytes().all(|b| b.is_ascii_uppercase());
    letters && !is_idle(s) && !is_shade_like(s)
}

/// 이름의 말만으로 아는 만든 곳.
fn maker_by_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<Maker> {
    names.into_iter().find_map(|n| match n {
        "IPAD" | "AIRPODS" => Some(Apple),
        "FOLD" | "FLIP" | "BUDS" | "TAB" | "QUANTUM" | "JUMP" | "WIDE" | "BUDDY" => Some(Samsung),
        n if n.len() > 1 && n.starts_with(['S', 'A', 'F']) && has_digit(n) => Some(Samsung),
        _ => None,
    })
}

/// 낱말들을 갈래마다 모은 것.
#[derive(Default)]
struct Gist<'a> {
    /// 이름 조각 → 나온 수.
    names: BTreeMap<&'a str, usize>,
    shorts: Vec<&'static [&'static str]>,
    caps: BTreeSet<u32>,
    makers: Vec<Maker>,
    lead: Option<&'a str>,
    four: Option<&'a str>,
    /// 색의 말과 모르는 말(나온 차례).
    rest: Vec<&'a Word>,
    /// 이름 바로 뒤의 모르는 말(`S26 울트러`). 갈래를 잘못 적은 것일 수 있어요.
    odd: Option<&'a Word>,
    /// 모르는 이름과 바로 뒤의 번호(`엑스커버7` · `레드미 14`).
    numbers: Vec<(&'a str, &'a str)>,
}

impl<'a> Gist<'a> {
    fn of(words: &'a [Word]) -> Gist<'a> {
        let mut g = Gist::default();
        let mut named = false;
        for two in words.windows(2) {
            if let [Word::Other(name), Word::Name(n) | Word::Other(n)] = two {
                if is_misspelt(name) && n.bytes().all(|b| b.is_ascii_digit()) {
                    g.numbers.push((name, n));
                }
            }
        }
        for w in words {
            if named && matches!(w, Word::Other(s) if is_misspelt(s)) {
                g.odd = Some(w);
            }
            named = matches!(w, Word::Name(_) | Word::Short(_));
            match w {
                Word::Maker(m) => g.makers.push(*m),
                Word::Name(n) => *g.names.entry(n).or_default() += 1,
                Word::Short(alts) => g.shorts.push(alts),
                Word::Cap(gb) => {
                    g.caps.insert(*gb);
                }
                Word::Lead(lead) => g.lead = Some(lead),
                Word::Code { four, .. } => g.four = Some(four),
                w => g.rest.push(w),
            }
        }
        g
    }

    fn maker(&self) -> Option<Maker> {
        let coded = match (self.lead, self.four) {
            (Some(_), _) => Some(Apple),
            (_, Some(_)) => Some(Samsung),
            _ => None,
        };
        self.makers
            .first()
            .copied()
            .or(coded)
            .or_else(|| maker_by_names(self.names.keys().copied()))
    }

    fn named(&self) -> bool {
        !self.names.is_empty() || !self.shorts.is_empty()
    }

    /// 이름 바로 뒤의 모르는 말이 줄의 말로도 설명되지 않고 남았는지.
    fn strays(&self, rest: &[&Word]) -> bool {
        self.odd.is_some_and(|odd| rest.contains(&odd))
    }

    /// 이름을 두 번 적었는데 서로 다른지(`UIP17PR 아이폰 17`: 17은 두 번, 프로는 한 번).
    fn uneven(&self) -> bool {
        let mut times = self.names.values();
        times.next().is_some_and(|first| times.any(|n| n != first))
    }

    /// 이름 조각이 `names`와 남김없이 같은지. 줄임말은 그 뜻 가운데 하나면 돼요.
    fn same_names(&self, names: &BTreeSet<String>) -> bool {
        let mut left: BTreeSet<&str> = names.iter().map(String::as_str).collect();
        self.names.keys().all(|n| left.remove(n))
            && self
                .shorts
                .iter()
                .all(|alts| alts.iter().any(|alt| left.remove(alt)))
            && left.is_empty()
    }

    /// 이름은 같고 통신 방식(5G · LTE)만 한쪽에 더 적었는지.
    fn same_but_network(&self, names: &BTreeSet<String>) -> bool {
        let bare = |n: &&str| *n != "5G" && *n != "LTE";
        let mine = self.names.keys().copied().filter(bare);
        self.shorts.is_empty() && mine.eq(names.iter().map(String::as_str).filter(bare))
    }

    /// LTE 폰과 5G 폰을 같이 부르는 이름만 적었는지(`A17 128 블랙`). 5G · LTE 가운데 하나나 코드 · 버디까지 적어야 어느 폰인지 알아요.
    fn either_network(&self) -> bool {
        let net = |n: &&str| *n == "5G" || *n == "LTE";
        let nets = self.names.keys().copied().filter(net).count();
        let mut name = self.names.keys().copied().filter(|n| !net(n));
        let both = |name: &str| LTE_AND_5G.iter().any(|(one, ..)| *one == name);
        let bare = self.shorts.is_empty() && self.four.is_none() && nets != 1;
        bare && name.next().is_some_and(both) && name.next().is_none()
    }

    /// 통신 방식을 서로 다르게 적었는지: `A17 5G`는 LTE 폰(A175)이 아니에요.
    fn other_network(&self, names: &BTreeSet<String>) -> bool {
        let apart = |a: &str, b: &str| self.names.contains_key(a) && names.contains(b);
        apart("5G", "LTE") || apart("LTE", "5G")
    }

    /// 표의 이름과 다르게 적었지만 뜻이 하나뿐인지: 맥스는 프로 맥스뿐이고(`17 맥스`), 세대가 없는 모델에 세대를 붙여 적기도 해요
    /// (`17 에어`).
    fn means(&self, names: &BTreeSet<String>) -> bool {
        let mut mine: BTreeSet<&str> = self.names.keys().copied().collect();
        if mine.contains("MAX") && names.contains("MAX") && names.contains("PRO") {
            mine.insert("PRO");
        }
        if !names.iter().any(|n| is_gen(n)) {
            mine.retain(|n| !is_gen(n));
        }
        self.shorts.is_empty() && !mine.is_empty() && mine.iter().eq(names)
    }

    /// 글이 이 이름을 그대로 말하는지(통신 방식은 한쪽에만 있어도 돼요: 표의 이름은 `A36 5G`인데 글은 `A36`).
    fn calls(&self, names: &BTreeSet<String>) -> bool {
        self.same_names(names) || self.same_but_network(names) && !self.other_network(names)
    }

    /// 이름이 다르지만 덜 적은 것일 수 있는지: 표에 말이 더 있거나(`17 맥스` → 17 프로 맥스), 세대가 없는 모델에 세대를
    /// 붙여 적었어요(`17 에어`).
    fn near_names(&self, names: &BTreeSet<String>) -> bool {
        let gen_free = !names.iter().any(|n| is_gen(n));
        self.names
            .keys()
            .all(|n| names.contains(*n) || (gen_free && is_gen(n)))
            && self
                .shorts
                .iter()
                .all(|alts| alts.iter().any(|alt| names.contains(*alt)))
            && (self.names.keys().any(|n| names.contains(*n)) || !self.shorts.is_empty())
    }
}

/// 폰클 이름의 꼬리(`SM-S942N_256G-NEW`)이기도 하고 '새 폰'이라는 말이기도 한 낱말.
const NEW: &str = "NEW";

/// 붙인 글 하나를 풀어 놓은 것.
struct Said {
    key: Option<String>,
    pieces: Vec<Piece>,
    words: Vec<Word>,
    /// 이름의 자리 밖에 적은 NEW를 뺀 글인지(`without_new_mark`).
    newish: bool,
}

impl Said {
    fn of(text: &str) -> Said {
        let pieces = pieces_of(text);
        Said {
            key: key_of(text),
            words: words_of(&pieces),
            pieces,
            newish: false,
        }
    }

    /// 표의 코드를 뺀 나머지 낱말.
    fn without(&self, at: &CodeAt) -> Vec<Word> {
        let code = words_of(&self.pieces[at.from..at.to]);
        let left = self.pieces[..at.from].iter().chain(&self.pieces[at.to..]);
        words_beside(&left.cloned().collect::<Vec<Piece>>(), &code)
    }

    /// 색 · 용량을 사이에 두고 세대와 떨어져 있는 갈래(`S26 256 블랙 플러스`)를 뺀 글. 그런 갈래는 요금제나 같이 온 다른 물건의 말일
    /// 수도 있어요. 없으면 `None`이에요.
    fn clipped(&self) -> Option<Said> {
        let aside = |w: &Word| matches!(w, Word::Cap(_) | Word::Colour { .. });
        let kind = |w: &Word| matches!(w, Word::Name(n) if !is_gen(n) && n != "5G" && n != "LTE");
        let mut words: Vec<Word> = Vec::with_capacity(self.words.len());
        for part in self.words.split_inclusive(aside) {
            let apart = part.iter().any(kind) && !has_gen(part);
            words.extend(part.iter().filter(|w| !apart || aside(w)).cloned());
        }
        let clipped = has_gen(&words) && words.len() < self.words.len();
        clipped.then(|| Said {
            key: self.key.clone(),
            pieces: self.pieces.clone(),
            words,
            newish: self.newish,
        })
    }

    /// 색 뒤나 맨 앞에 따로 적은 NEW(`S26 256 블랙 NEW` · `NEW S26 …`)를 뺀 글. 폰클 이름의 꼬리(`SM-S942N_256G-NEW 블랙`)는 모델 말과 색
    /// 사이에 와서, 이런 NEW는 '새 폰'이라는 말일 수도 있어요. 없으면 `None`이에요.
    fn without_new_mark(&self) -> Option<Said> {
        let mark = |i: &usize| {
            let before = &self.pieces[..*i];
            let apart = self.pieces[*i].gap || before.last().is_none_or(|p| p.class != Class::Latin);
            let before = words_of(before);
            let first = before.iter().all(|w| matches!(w, Word::Maker(_)));
            apart && (first || before.iter().any(is_shade))
        };
        let at = (0..self.pieces.len()).filter(|i| self.pieces[*i].text == NEW).find(mark)?;
        let mut pieces = self.pieces.clone();
        pieces.remove(at);
        Some(Said {
            key: self.key.clone(),
            words: words_of(&pieces),
            pieces,
            newish: true,
        })
    }

    /// 갤럭시 코드를 부르는 이름으로 바꾼 글(`SM-S942N 256 블랙` → S26 256 블랙). 코드가 없거나 이름을 모르는 코드면 `None`이에요.
    fn by_name(&self) -> Option<Said> {
        let mut words: Vec<Word> = Vec::with_capacity(self.words.len());
        let mut coded = false;
        for w in &self.words {
            if let Word::Code { four, .. } = w {
                let (_, name) = GALAXY_NAMES.iter().find(|(code, _)| code == four)?;
                words.extend(words_of(&pieces_of(name)));
                coded = true;
            } else {
                words.push(w.clone());
            }
        }
        coded.then_some(Said {
            key: None,
            pieces: Vec::new(),
            words,
            newish: self.newish,
        })
    }

    /// 글이 말하는 만든 곳.
    fn maker(&self) -> Option<Maker> {
        let part = |w: &Word| matches!(w, Word::Other(_)) && is_product_code(w);
        let apple = self.words.iter().any(part).then_some(Apple);
        apple.or_else(|| Gist::of(&self.words).maker())
    }
}

// ───────── 글만으로 아는 것 ─────────

/// `split_name`의 답.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SplitName {
    pub model: Option<String>,
    pub colour: Option<String>,
    pub capacity: Option<String>,
}

/// 색으로 읽은 말들의 화면 글(붙여 쓴 것은 띄우고, 영어는 우리말로).
fn colour_text(rest: &[&Word]) -> String {
    let said = |w: &&Word| match w {
        Word::Colour { said, is } if said.is_ascii() => (*is).to_string(),
        Word::Colour { said, .. } => said.clone(),
        w => plain(w),
    };
    rest.iter().map(said).collect::<Vec<_>>().join(" ")
}

/// 새 색으로 권할 수 있는 말: 아는 색의 말과 색의 이름 같은 말(`새벽빛`). 다른 모르는 말은 사람 이름 · 매장 · 일정(`신규`)과 가를 수
/// 없어요.
fn is_shade(w: &Word) -> bool {
    matches!(w, Word::Colour { .. }) || matches!(w, Word::Other(s) if is_shade_like(s))
}

/// 글의 색 말들로 권할 색. 색 말이 없거나 너무 길면 `None`이에요.
fn shade_text(words: &[&Word]) -> Option<String> {
    let shades: Vec<&Word> = words.iter().copied().filter(|w| is_shade(w)).collect();
    let text = colour_text(&shades);
    (!text.is_empty() && text.chars().count() <= PART_MAX).then_some(text)
}

/// 색의 말뿐인지.
fn is_colour(words: &[Word]) -> bool {
    !words.is_empty() && words.iter().all(|w| matches!(w, Word::Colour { .. }))
}

/// 색의 토막을 뺀 글.
fn without_colour(text: &str) -> String {
    let mut parts = chunks(text);
    parts.retain(|part| !is_colour(&words_of(&pieces_of(part))));
    parts.join(" ")
}

fn hangul(s: &str) -> bool {
    s.chars().all(|c| class_of(c) == Some(Class::Hangul))
}

/// 글을 빈칸 · 괄호와 한글의 경계에서 나눈 토막. 코드는 통째로 남고(`SM-S942N_256G`), 숫자는 제 단위와 같이 있어요(`1테라` ·
/// `2 TB` · `3대`).
fn chunks(text: &str) -> Vec<&str> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut last = None;
    for (i, c) in text.char_indices() {
        if matches!(c, ' ' | '(' | ')' | '[' | ']' | ',' | '/' | '·') {
            last = None;
            continue;
        }
        let han = class_of(c) == Some(Class::Hangul);
        let end = i + c.len_utf8();
        match out.last_mut() {
            Some(part) if last == Some(han) => part.1 = end,
            _ => out.push((i, end)),
        }
        last = Some(han);
    }
    let mut whole: Vec<(usize, usize)> = Vec::with_capacity(out.len());
    for (from, to) in out {
        match whole.last_mut() {
            Some(before) if is_unit(&text[before.0..before.1], &text[from..to]) => before.1 = to,
            _ => whole.push((from, to)),
        }
    }
    let trimmed = whole
        .into_iter()
        .map(|(from, to)| text[from..to].trim_matches(['-', '_']));
    trimmed.filter(|p| !p.is_empty()).collect()
}

/// `part`가 바로 앞 토막의 단위인지. 떼어 놓으면 `1테라`의 1이 세대로, `A급`의 A가 모델 글자로 보여요.
fn is_unit(before: &str, part: &str) -> bool {
    let part = part.to_uppercase();
    let number = before.bytes().all(|b| b.is_ascii_digit());
    let units = [
        "G", "GB", "기가", "T", "TB", "테라", "대", "개", "EA", "PCS",
    ];
    number && units.contains(&part.as_str()) || is_letter(before) && part == "급"
}

/// 영문 한 글자인지.
fn is_letter(s: &str) -> bool {
    s.len() == 1 && s.bytes().all(|b| b.is_ascii_alphabetic())
}

/// 글에서 색 낱말과 용량 낱말을 떼어 내요. 코드에 든 용량(`UIP17PR-256`)은 이름의 한 부분이라 이름에도 남겨요.
/// 색을 모르겠으면 용량 뒤에 남은 한글 말을 색으로 봐요(`… 256 새벽빛`).
pub fn split_name(text: &str) -> SplitName {
    let clean = tidy(text);
    let parts: Vec<(&str, Vec<Word>)> = chunks(&clean)
        .into_iter()
        .map(|p| (p, words_of(&pieces_of(p))))
        .collect();
    let mut model: Vec<&str> = Vec::new();
    let mut colour: Vec<Word> = Vec::new();
    let mut caps: Vec<u32> = Vec::new();
    // 용량 뒤의 모르는 한글 말이 `model`에서 시작하는 자리
    let mut after = None;
    for (i, (part, words)) in parts.iter().enumerate() {
        caps.extend(words.iter().filter_map(|w| match w {
            Word::Cap(gb) => Some(*gb),
            _ => None,
        }));
        let beside = |at: Option<usize>| {
            at.and_then(|at| parts.get(at))
                .is_some_and(|(_, words)| is_colour(words))
        };
        let light = *part == "라이트" || part.eq_ignore_ascii_case("light");
        if light && (beside(Some(i + 1)) || beside(i.checked_sub(1))) {
            colour.push(Word::Colour {
                said: "라이트".to_string(),
                is: "라이트",
            });
        } else if is_colour(words) {
            colour.extend(words.iter().cloned());
        } else if words.iter().any(|w| !matches!(w, Word::Cap(_))) {
            let unknown =
                !caps.is_empty() && matches!(words.as_slice(), [Word::Other(s)] if hangul(s));
            after = after.filter(|_| unknown).or(unknown.then_some(model.len()));
            model.push(part);
        }
    }
    if let (true, Some(at)) = (colour.is_empty(), after) {
        let words = model.split_off(at);
        colour.extend(words.into_iter().map(|p| Word::Other(p.to_string())));
    }
    let some = |s: String| {
        let s: String = s.chars().take(PART_MAX).collect();
        let s = s.trim().to_string();
        (!s.is_empty()).then_some(s)
    };
    SplitName {
        model: some(model.join(" ")),
        colour: some(colour_text(&colour.iter().collect::<Vec<_>>())),
        capacity: caps.first().map(|gb| capacity_words(*gb)),
    }
}

/// 모델명 · 펫네임 · 용량 칸이 말하는 용량(`256GB`). 저장 용량이 아니면(`44mm`) 용량 칸의 글을 다듬은 것이고, 아무 데도 없으면
/// `None`이에요.
pub fn capacity_of(name: &str, pet_name: Option<&str>, capacity: Option<&str>) -> Option<String> {
    let cap = Row::of(name, pet_name, capacity).cap;
    cap.map(capacity_words)
        .or_else(|| capacity.and_then(key_of))
}

/// 기억할 만한 글인지: 색 · 용량을 빼도 숫자나 모델 낱말이 남아야 해요. 만든 곳만 적은 글(`아이폰 실버`)은 어느 모델인지
/// 말하지 않아서 아니에요.
pub fn rememberable(text: &str) -> bool {
    words_of(&pieces_of(text)).iter().any(|w| match w {
        Word::Name(_) | Word::Short(_) | Word::Lead(_) | Word::Code { .. } => true,
        Word::Other(s) => has_digit(s),
        _ => false,
    })
}

/// 한 번 고르면 같이 바뀌는 폰들의 이름(설계 3-4): 상품 바코드 → 코드(한 색) → 기억할 만한 글. 없으면 그 폰만이에요.
pub fn group_of(keys: &Keys, name: Option<&str>) -> Option<String> {
    let gtin = keys.gtin.filter(|_| !keys.gtin_doubt);
    let code = keys.code.filter(|_| keys.code_one_colour);
    gtin.map(|g| format!("gtin:{g}"))
        .or_else(|| code.map(|c| format!("code:{c}")))
        .or_else(|| {
            let key = key_of(name.filter(|n| rememberable(n))?)?;
            Some(format!("text:{key}"))
        })
}

/// 이 글을 그 모델로 **저절로** 기억해도 되는지. 글이 세대 · 용량 · 색을 다 말하고, 그 말이 그 모델과 같아야 해요: `UIP17PR-256
/// 1`을 실버로 기억하면 다음에 온 딥 블루도 실버가 되고, `울트라 256 블랙`을 S25로 기억하면 S26도 S25가 돼요. 표에 아직 없는
/// 색 · 기종이라 다른 모델을 고른 글도 아니에요.
pub fn pins(text: &str, model: &ModelHit) -> bool {
    grip(text, model) == Some(true)
}

/// 사람이 [다음부터도]라고 한 글을 그 모델로 기억할 수 있는지. 부르는 말은 거래처마다 달라서 글의 이름 · 색이 달라도 들어요. LTE와 5G를
/// 같이 부르는 글(`A17 128 블랙`)은 아니에요: 다음 폰이 어느 쪽인지 몰라요.
pub fn keeps(text: &str, model: &ModelHit) -> bool {
    grip(text, model).is_some() && !Gist::of(&Said::of(text).words).either_network()
}

/// 글이 그 모델을 얼마나 단단히 가리키나: `Some(true)`면 저절로, `Some(false)`면 사람이 시켰을 때만 기억해요. `None`은 기억하면 안
/// 되는 글이에요: 세대 · 용량 · 색 가운데 빠진 것이 있거나, 모델과 상관없는 말(사람 이름 · 동네 · 매장)이 남았거나, 아이폰이라고 적힌
/// 글을 갤럭시로(시트의 줄이 밀렸을 때) 붙이려는 거예요.
fn grip(text: &str, model: &ModelHit) -> Option<bool> {
    if !rememberable(text) {
        return None;
    }
    let said = Said::of(text);
    // 이름의 자리 밖에 적은 NEW는 어느 폰인지를 바꾸지 않아요
    let said = said.without_new_mark().unwrap_or(said);
    let table = Table::one(Row::of(
        &model.model_name,
        model.pet_name.as_deref(),
        model.capacity.as_deref(),
    ));
    let row = &table.rows[0];
    let maker = said.maker();
    if maker.is_some() && row.maker.is_some() && maker != row.maker {
        return None;
    }
    let at = table.code_in(&said.pieces);
    let left = at.as_ref().map(|at| said.without(at));
    let g = Gist::of(left.as_deref().unwrap_or(&said.words));
    // 한 색 · 한 용량을 통째로 가리키는 코드(`SM-S942NZKEKOO` · `MG6K4KH/A`)
    let product = said.words.iter().any(is_product_code);

    // 이름: 그 줄의 코드를 적었거나 세대까지 말했어야 해요
    let same_four = match (g.four, row.four.as_deref()) {
        (None, _) => true,
        (Some(four), Some(mine)) => four == mine,
        (Some(four), None) => is_name_of(&galaxy_names(four), &row.names),
    };
    let coded = product || at.is_some() || g.four.is_some() && same_four;
    let mut rest: Vec<&Word> = g.rest.clone();
    let spelt = take(&mut rest, &row.extras) && !row.extras.is_empty();
    take(&mut rest, &row.tail);
    let gen_free = !row.names.is_empty() && !row.names.iter().any(|n| is_gen(n));
    let gen_said = g.four.is_some() || g.names.keys().any(|n| is_gen(n));
    let numbered = row.numbered(&g);
    // 이름이 모르는 말뿐인 모델(`키즈폰 무너`)은 그 말을 다 적었으면 돼요
    let odd_name = spelt && numbered && row.names.is_empty();
    if !(coded || gen_free || gen_said || odd_name) {
        return None;
    }
    let same_name = same_four
        && !g.uneven()
        && (coded || numbered)
        && match (g.named(), row.names.is_empty()) {
            (false, _) => coded || odd_name,
            // 이름을 모르는 새 코드예요
            (true, true) => !row.code.is_empty() && !is_known_galaxy(&g),
            (true, false) if g.other_network(&row.names) => false,
            (true, false) => {
                let also = row.also.iter().any(|names| g.same_names(names));
                also || g.calls(&row.names) || g.means(&row.names) || row.wrote(&g)
            }
        };

    let mut caps = g.caps.clone();
    caps.extend(at.and_then(|at| at.cap));
    let whole = product && caps.is_empty();
    let other_cap = row.cap.is_some_and(|cap| !caps.iter().eq([&cap]));
    if caps.len() > 1 || !whole && other_cap {
        return None;
    }

    // 색: 모델명에 적힌 색(`S26 울트라 256 블랙`)도 그 모델의 색이에요
    let mut mine = Shade::of(0, &model.colour).words;
    mine.extend(row.hues.iter().cloned());
    let mut hues: BTreeSet<String> = BTreeSet::new();
    let mut nickname = false;
    for w in rest {
        match w {
            w if is_product_code(w) => {}
            Word::Other(s) if !mine.contains(s) => {
                if !is_idle(s) {
                    if !is_nickname(s, &model.colour) {
                        return None;
                    }
                    nickname = true;
                }
            }
            w => {
                hues.insert(plain(w));
            }
        }
    }
    let clear = |hue: &String| !VAGUE_COLOURS.contains(&hue.as_str());
    let coloured = hues.iter().any(clear) || !hues.is_empty() && hues == mine;
    // 두 색을 같이 적은 글(`실버/블루`)은 어느 색인지 말하지 않아요
    let two = hues.iter().filter(|hue| is_hue(hue)).count() > 1;
    let mixed = two && hues.iter().any(|hue| is_hue(hue) && !mine.contains(hue));
    if !(coloured || nickname || product) || mixed {
        return None;
    }
    // 제품 줄의 말은 한쪽에만 있어도 같은 색이에요. 다크 · 라이트는 색을 바꿔요
    hues.retain(|hue| mine.contains(hue) || !["티타늄", "어썸", "팬텀"].contains(&hue.as_str()));
    let same_colour = !nickname && (hues.is_empty() || covers(&mine, &hues));
    // 떨어져 있는 갈래(`S26 256 블랙 플러스`)는 이름이 아닐 수도 있어서, 시켰을 때만 기억해요
    Some(same_name && same_colour && said.clipped().is_none())
}

/// 표에 없는 색 말로 볼 수 있는지: 색의 이름 같은 말(`새벽빛` · `하늘색`)과 그 모델의 색을 줄인 말(`딥블` → 딥 블루). 다른 모르는 말은
/// 사람 이름 · 매장 이름과 가를 수 없어요.
fn is_nickname(s: &str, colour: &str) -> bool {
    let words: Vec<String> = words_of(&pieces_of(colour))
        .iter()
        .map(|w| match w {
            Word::Colour { said, .. } => said.clone(),
            w => plain(w),
        })
        .collect();
    let short = (0..words.len()).any(|from| {
        let whole = words[from..].concat();
        let mut chars = whole.chars();
        whole.chars().next() == s.chars().next() && s.chars().all(|c| chars.any(|x| x == c))
    });
    hangul(s) && (is_shade_like(s) || short)
}

/// 색 · 용량까지 정해진 상품 코드인지: 갤럭시 소매 코드(모델 5자 + 색 · 메모리 3자), 애플 상품 번호(`MG6K4KH`).
fn is_product_code(w: &Word) -> bool {
    match w {
        Word::Code { base, sku, .. } => *sku && base.len() == 5,
        Word::Other(s) => {
            s.len() == 7 && s.starts_with('M') && s.ends_with("KH") && s.is_ascii() && has_digit(s)
        }
        _ => false,
    }
}

// ───────── 모델 표 ─────────

/// 여러 색에 붙는 말. 이 말만으로는 어느 색인지 몰라요.
const VAGUE_COLOURS: &[&str] = &[
    "티타늄",
    "라이트",
    "딥",
    "다크",
    "어썸",
    "팬텀",
    "미스틱",
    "섀도우",
];

/// 색 자리에 와도 색이 아닌 말: 상품 상태 · 상자 · 통신사 · 등급(`A급`).
const NOT_COLOURS: &[&str] = &[
    "리퍼",
    "중고",
    "전시",
    "진열",
    "반품",
    "교품",
    "교환",
    "양품",
    "정상",
    "단품",
    "본체",
    "개봉",
    "특가",
    "행사",
    "공기계",
    "자급",
    "자급제",
    "가개통",
    "벌크",
    "박스",
    "풀박스",
    "풀박",
    "상자",
    "급",
    "SK",
    "SKT",
    "KT",
    "LG",
    "LGU",
    "LGT",
    "엘지",
    "유플러스",
    "유플",
];

/// 모델 표의 색 하나.
struct Shade {
    model_id: i64,
    /// 바뀜 번호. 기억한 글보다 크면 그 뒤에 생긴(이름을 바꾼) 모델이에요.
    chg: i64,
    colour: String,
    key: Option<String>,
    words: BTreeSet<String>,
}

impl Shade {
    fn of(model_id: i64, colour: &str) -> Shade {
        Shade {
            model_id,
            chg: 0,
            colour: colour.to_string(),
            key: key_of(colour),
            words: words_of(&pieces_of(colour)).iter().map(plain).collect(),
        }
    }

    /// 다른 이름의 같은 색인지(`딥 블루` · `딥블루`).
    fn same_colour(&self, other: &Shade) -> bool {
        self.key.is_some() && self.key == other.key || self.words == other.words
    }
}

/// 글의 색 말(`said`)이 그 색을 덜 적은 것인지(`오렌지` → 코스믹 오렌지). 다른 색의 말이 더 있으면(`실버` · 실버블루) 아니에요.
fn covers(colour: &BTreeSet<String>, said: &BTreeSet<String>) -> bool {
    let more = colour.difference(said).any(|w| is_hue(w));
    said.is_subset(colour) && !(more && said.iter().any(|w| is_hue(w)))
}

/// 모델 표의 모델명 한 줄.
struct Row {
    model_name: String,
    pet_name: Option<String>,
    capacity: Option<String>,
    /// 괄호 앞 코드를 용량 앞까지 붙여 쓴 글(`UIP17PR` · `SMS942N`). 코드로 지은 이름이 아니면 빈 글이에요.
    code: String,
    /// 코드의 용량 뒤에 더 붙은 말(`UIP17-256-NP`의 `NP`).
    tail: Vec<String>,
    /// 그 꼬리가 말하는 기종(`-PRO` · `-LTE`). 다르면 다른 폰이에요.
    tail_names: BTreeSet<String>,
    lead: Option<String>,
    four: Option<String>,
    cap: Option<u32>,
    names: BTreeSet<String>,
    /// 말로 적힌 이름에 줄임말이 있으면(`S26울` · `아이폰 17P`) 적힌 그대로: 이름 조각과 줄임말.
    shorts: Vec<(BTreeSet<String>, Vec<&'static [&'static str]>)>,
    /// 이름에 하나로 못 정하는 줄임말(`17P`)이 있는지. 적힌 그대로인 글만 저절로 골라요.
    vague: bool,
    /// 그 폰만 부르는 다른 이름들(버디5의 `A17 5G`, A36 5G의 `A36`).
    also: Vec<BTreeSet<String>>,
    /// 이름의 모르는 말(`키즈폰 무너`). 글에도 있어야 해요.
    extras: Vec<String>,
    /// 그 말 바로 뒤의 번호(`엑스커버 7`). 글의 번호가 다르면 다른 기종이에요.
    numbers: Vec<(String, String)>,
    /// 이름에 적힌 색 말(`S26 울트라 256 블랙`). 글에도 있어야 하고, 글에서는 그대로 색이기도 해요.
    hues: Vec<String>,
    /// 이름을 믿고 저절로 고르면 안 되는 줄: 표가 스스로 다른 말을 해요(코드는 17, 펫네임은 17 프로). 코드를 그대로 적은 글에는
    /// 상관없어요.
    unsure: bool,
    /// 이름이 `GALAXY_NAMES`에서 온 것인지(표에는 코드뿐이에요).
    guessed: bool,
    maker: Option<Maker>,
    shades: Vec<Shade>,
}

fn owned(g: &Gist) -> BTreeSet<String> {
    g.names.keys().map(|n| (*n).to_string()).collect()
}

/// 코드에서 앞 글자 · 용량 · 꼬리를 나눈 것.
struct CodeParts {
    code: String,
    cap: Option<u32>,
    tail: Vec<String>,
}

/// 영문으로 **부르는** 이름인지(`S27+ 256` · `iPhone 16+ 128GB` · `Tab A9`). 코드로 보면 `+`가 사라지고, 같은 세대의 글(S27
/// 울트라)까지 그 줄의 것이 돼요. 하나로 못 정하는 줄임말(`17P`)은 적힌 그대로만 맞게 코드로 둬요.
fn called(head: &str) -> bool {
    let pieces = pieces_of(head);
    let words = words_of(&pieces);
    let first = words.iter().find(|w| !matches!(w, Word::Maker(_)));
    let coded = pieces.iter().any(|p| apple_code(&p.text).is_some());
    let short = words.iter().any(|w| matches!(w, Word::Short(_)));
    head.contains('+') || matches!(first, Some(Word::Name(_))) && !coded && !short
}

/// 모델명의 괄호 앞이 영문 코드면 나눠요(`SM-S942N_256G` → `SMS942N` · 256, `UIP17-256-NP` → `UIP17` · 256 · `NP`).
fn code_parts(head: &str) -> Option<CodeParts> {
    let letters = head.bytes().any(|b| b.is_ascii_alphabetic());
    if !head.is_ascii() || !letters || !has_digit(head) || called(head) {
        return None;
    }
    let parts: Vec<&str> = head
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|p| !p.is_empty())
        .collect();
    let at = parts
        .iter()
        .skip(1)
        .position(|p| capacity_text(p).is_some())
        .map(|i| i + 1);
    let whole = parts[..at.unwrap_or(parts.len())].concat();
    let glued = match galaxy_code(&whole) {
        Some(g) => g.cap.map(|cap| (format!("SM{}", g.base), cap)),
        None => cut_capacity(&whole).map(|(code, cap)| (code.to_string(), cap)),
    };
    Some(match (at, glued) {
        (Some(at), _) => CodeParts {
            code: whole,
            cap: capacity_text(parts[at]),
            tail: parts[at + 1..].iter().map(|p| (*p).to_string()).collect(),
        },
        (None, Some((code, cap))) => CodeParts {
            code,
            cap: Some(cap),
            tail: Vec::new(),
        },
        (None, None) => CodeParts {
            code: whole,
            cap: None,
            tail: Vec::new(),
        },
    })
}

/// 통신 방식(5G · LTE)을 뺀 이름: 표는 `A36 5G`인데 `A36`이라고 불러요.
fn bare_names(names: &BTreeSet<String>) -> BTreeSet<&str> {
    let names = names.iter().map(String::as_str);
    names.filter(|n| *n != "5G" && *n != "LTE").collect()
}

/// 갤럭시 코드 앞 네 글자의 부르는 이름들. 첫째가 표의 이름이고, 나머지도 그 폰만 부르는 말이에요. 표에 없는 코드면 비어요.
fn galaxy_names(four: &str) -> Vec<BTreeSet<String>> {
    let Some((_, name)) = GALAXY_NAMES.iter().find(|(code, _)| *code == four) else {
        return Vec::new();
    };
    let of = |name: &str| owned(&Gist::of(&words_of(&pieces_of(name))));
    match LTE_AND_5G
        .iter()
        .find(|(_, lte, five)| four == *lte || four == *five)
    {
        Some((_, lte, _)) if four == *lte => vec![of(&format!("{name} LTE"))],
        Some((both, ..)) => vec![
            of(name),
            of(&format!("{name} 5G")),
            of(&format!("{both} 5G")),
        ],
        None if name.ends_with("5G") => vec![of(name), of(name.trim_end_matches("5G"))],
        None => vec![of(name)],
    }
}

/// 표에 적힌 이름이 그 코드의 이름인지. 통신 방식은 안 적기도 해요. 버디5를 `A17`이라고만 적은 줄은 어느 폰인지 몰라요.
fn is_name_of(known: &[BTreeSet<String>], names: &BTreeSet<String>) -> bool {
    let first = known.first();
    first.is_none_or(|name| bare_names(name) == bare_names(names)) || known.contains(names)
}

/// 글의 이름이 `GALAXY_NAMES`의 이름인지. 이름을 모르는 새 코드 옆에 있으면(`SM-S952N 갤럭시 S26`) 둘 가운데 하나는 틀린
/// 거예요.
fn is_known_galaxy(said: &Gist) -> bool {
    let mut known = GALAXY_NAMES.iter().flat_map(|(four, _)| galaxy_names(four));
    known.any(|names| said.calls(&names))
}

impl Row {
    fn of(model_name: &str, pet_name: Option<&str>, capacity: Option<&str>) -> Row {
        let clean = tidy(model_name).to_uppercase();
        let (head, inner) = clean.split_once('(').unwrap_or((&clean, ""));
        // 색까지 적은 이름(`SM-S948N 256 블랙`)은 색을 떼고 코드를 봐요
        let coded = code_parts(head.trim()).or_else(|| code_parts(&without_colour(head)));
        let mut hues: Vec<String> = Vec::new();
        for w in words_of(&pieces_of(head)) {
            if matches!(w, Word::Colour { .. }) && !hues.contains(&plain(&w)) {
                hues.push(plain(&w));
            }
        }
        // 표에 말로 적힌 이름들(괄호 안 · 펫네임, 코드로 안 지었으면 모델명 자체)
        let written: Vec<Vec<Word>> = [
            if coded.is_some() { inner } else { &clean },
            pet_name.unwrap_or(""),
        ]
        .into_iter()
        .map(|text| words_of(&pieces_of(text)))
        .collect();
        let shorts = written.iter().map(|w| Gist::of(w));
        let shorts = shorts.filter(|g| !g.shorts.is_empty());
        let shorts = shorts.map(|g| (owned(&g), g.shorts)).collect();
        let written: Vec<Vec<Word>> = written.into_iter().map(spelt).collect();
        let told: Vec<Gist> = written.iter().map(|w| Gist::of(w)).collect();
        let head_words = coded
            .as_ref()
            .map(|c| words_of(&pieces_of(&c.code)))
            .unwrap_or_default();
        let head_words = spelt(head_words);
        let head = Gist::of(&head_words);
        let (code, code_cap, mut tail) = match coded {
            Some(c) => (c.code, c.cap, c.tail),
            None => (String::new(), None, Vec::new()),
        };
        tail.retain(|word| !is_colour(&words_of(&pieces_of(word))));
        let tail_names = owned(&Gist::of(&words_of(&pieces_of(&tail.join(" ")))));

        let mut names = BTreeSet::new();
        let mut unsure = false;
        let mut vague = false;
        let mut guessed = false;
        for g in told.iter().filter(|g| g.named()) {
            vague |= !g.shorts.is_empty();
            unsure |= g.uneven();
            if names.is_empty() {
                names = owned(g);
            } else {
                unsure |= names != owned(g);
            }
        }
        let lead = told.iter().fold(head.lead, |lead, g| lead.or(g.lead));
        let four = told.iter().fold(head.four, |four, g| four.or(g.four));
        let mut also = four.map(galaxy_names).unwrap_or_default();
        if !names.is_empty() {
            // 코드가 말하는 이름과 견줘요
            unsure |= (head.named() && !head.same_names(&names)) || !is_name_of(&also, &names);
        } else if head.named() {
            names = owned(&head);
            vague = !head.shorts.is_empty();
        } else if let Some(name) = also.first() {
            names = name.clone();
            guessed = true;
        }
        // 이름이 적힌 줄은 LTE라고 안 적었으면 `A17 LTE`도 물어요
        also.retain(|name| *name != names && !name.contains("LTE"));

        let mut extras: Vec<String> = Vec::new();
        for w in told.iter().flat_map(|g| &g.rest) {
            let list = match w {
                Word::Colour { .. } => &mut hues,
                _ => &mut extras,
            };
            let w = plain(w);
            if !list.contains(&w) && !tail.contains(&w) {
                list.push(w);
            }
        }
        let numbers = told.iter().flat_map(|g| &g.numbers);
        let numbers = numbers.map(|(name, n)| ((*name).to_string(), (*n).to_string()));
        // 손으로 적는 칸이라 `256기가`도 와요
        let column = words_of(&pieces_of(capacity.unwrap_or("")));
        let column = column.iter().find_map(|w| match w {
            Word::Cap(cap) => Some(*cap),
            _ => None,
        });
        let mut caps: Vec<u32> = code_cap.into_iter().collect();
        caps.extend(told.iter().flat_map(|g| g.caps.iter().copied()));
        caps.extend(column);
        unsure |= caps.iter().any(|cap| Some(cap) != caps.first());
        let maker = told
            .iter()
            .chain([&head])
            .find_map(Gist::maker)
            .or_else(|| maker_by_names(names.iter().map(String::as_str)));
        Row {
            model_name: model_name.to_string(),
            pet_name: pet_name.map(str::to_string),
            capacity: capacity.map(str::to_string),
            lead: lead.map(str::to_string),
            four: four.map(str::to_string),
            cap: caps.first().copied(),
            code,
            tail,
            tail_names,
            names,
            shorts,
            vague,
            also,
            extras,
            numbers: numbers.collect(),
            hues,
            unsure,
            guessed,
            maker,
            shades: Vec::new(),
        }
    }

    /// 이름의 번호를 글도 그 이름 바로 뒤에 적었는지. 떨어진 번호(`키즈폰 64 블루 2`)는 대수나 차례예요.
    fn numbered(&self, said: &Gist) -> bool {
        let mut mine = self.numbers.iter();
        mine.all(|(name, n)| said.numbers.contains(&(name, n)))
    }

    /// 글이 줄임말로 지은 이름을 적힌 그대로 적었는지(`S26울` · `17P`).
    fn wrote(&self, said: &Gist) -> bool {
        let same = |(names, shorts): &(BTreeSet<String>, Vec<_>)| {
            *shorts == said.shorts && *names == owned(said)
        };
        self.shorts.iter().any(same)
    }

    /// 이 줄의 이름 가운데 글이 말하는 것. 어느 것도 아니면 표의 이름이에요.
    fn name_for(&self, said: &Gist) -> &BTreeSet<String> {
        let all = || std::iter::once(&self.names).chain(&self.also);
        let same = all().find(|names| said.same_names(names));
        same.or_else(|| all().find(|names| said.calls(names)))
            .or_else(|| all().find(|names| said.same_but_network(names)))
            .unwrap_or(&self.names)
    }

    /// 이름의 꼬리가 `-NEW`인지.
    fn is_new(&self) -> bool {
        self.tail.iter().any(|word| word == NEW)
    }

    /// 폰클 이름만 다른 같은 폰인지(`UIP17PR-256` · `AIP17PR-256`, `SM-S942N_256G` · `SM-S942N_256G-NEW`). 이름을 믿을 수 없는
    /// 줄은 아니에요.
    fn same_phone(&self, other: &Row) -> bool {
        let named = match (&self.four, &other.four) {
            (Some(mine), Some(theirs)) => mine == theirs,
            _ => !self.names.is_empty() && self.names == other.names,
        };
        // 펫네임이 꼬리를 말로도 적은 이름(`-NP` · 아이폰 17 2026)도 꼬리만 다른 이름이에요
        let bare = |row: &Row| row.extras.is_empty() || !row.tail.is_empty();
        named
            && self.cap == other.cap
            && ![self, other].iter().any(|row| row.unsure || row.vague)
            && self.tail_names == other.tail_names
            && (self.extras == other.extras || bare(self) && bare(other))
    }

    /// 다른 기종의 줄인지(갤럭시 코드 · 회사 · 이름). 색과 용량은 안 보고, 하나라도 기종을 모르면 아니에요.
    fn other_phone(&self, other: &Row) -> bool {
        if let (Some(mine), Some(theirs)) = (&self.four, &other.four) {
            return mine != theirs;
        }
        let known = |row: &Row| !row.names.is_empty() && !row.vague && !row.unsure;
        let called = |row: &Row, names: &BTreeSet<String>| {
            let mut all = std::iter::once(&row.names).chain(&row.also);
            // 세대를 안 적은 이름(`프로` · `폴드`)은 덜 적은 것일 수 있어요
            let part = |a: &BTreeSet<String>, b: &BTreeSet<String>| {
                !a.iter().any(|n| is_gen(n)) && a.is_subset(b)
            };
            all.any(|had| bare_names(had) == bare_names(names) || part(had, names) || part(names, had))
        };
        let apart = known(self) && known(other);
        let apart = apart && !called(self, &other.names) && !called(other, &self.names);
        self.other_maker(other.maker) || apart
    }

    /// 번호의 갈래와 다른 회사의 줄인지. 갈래를 모르는 이름이면 아니에요.
    fn other_maker(&self, brand: Option<Maker>) -> bool {
        brand.is_some() && self.maker.is_some() && self.maker != brand
    }

    fn shade_like(&self, colour: &Shade) -> Option<&Shade> {
        self.shades.iter().find(|shade| shade.same_colour(colour))
    }

    /// 이름에 적힌 색이 글에도 있는지.
    fn has_hues(&self, rest: &[&Word]) -> bool {
        let said = |hue: &String| rest.iter().any(|w| plain(w) == *hue);
        self.hues.iter().all(said)
    }

    /// 코드를 그대로 적은 글과 견줘요. `left`는 코드를 뺀 나머지 말, `cap`은 코드에 붙어 있던 용량, `elsewhere`는 나머지 말이 표의
    /// 다른 갤럭시 코드의 이름인지예요.
    fn fit_code<'a>(&self, left: &Gist<'a>, cap: Option<u32>, elsewhere: bool) -> Option<Fit<'a>> {
        let mut caps = left.caps.clone();
        caps.extend(cap);
        let mut rank = capacity_rank(&caps, self.cap)?;
        let mut rest = left.rest.clone();
        if !take(&mut rest, &self.tail) {
            rank = rank.max(PART);
        }
        take(&mut rest, &self.extras);
        if !self.has_hues(&rest) {
            rank = rank.max(PART);
        }
        let same = left.same_but_network(self.name_for(left)) || self.wrote(left);
        let same = !left.uneven() && same;
        // 이름을 모르는 새 갤럭시 코드 옆의 이름은 그 코드의 이름이에요(다른 코드의 이름이 아니라면)
        let its_own = self.names.is_empty()
            && self.four.is_some()
            && !(elsewhere || left.uneven() || is_known_galaxy(left));
        if left.named() && !same && !its_own {
            rank = rank.max(if self.names.is_empty() { PART } else { LOOSE });
        }
        let other_maker = left.makers.iter().any(|m| self.maker != Some(*m));
        if other_maker || left.lead.is_some() || left.four.is_some() {
            rank = rank.max(LOOSE);
        }
        let guess = false;
        Some(Fit { rank, rest, guess })
    }

    /// 이름으로 적은 글과 견줘요. 서로 다른 말을 하면 `None`이에요.
    fn fit_name<'a>(&self, said: &Gist<'a>, brand: Option<Maker>) -> Option<Fit<'a>> {
        let mut rank = capacity_rank(&said.caps, self.cap)?;
        let mut raise = |to: u8| rank = rank.max(to);
        let mut network = false;
        let coded = [said.lead.map(|_| Apple), said.four.map(|_| Samsung)];
        for maker in said
            .makers
            .iter()
            .copied()
            .chain(coded.into_iter().flatten())
        {
            match self.maker {
                Some(mine) if mine != maker => return None,
                Some(_) => {}
                None => raise(PART),
            }
        }
        // 갤럭시 번호에 `17 256 블랙`만 적었으면 아이폰 17이 아니라 A17일 수 있어요
        if said.maker().is_none() && brand.is_some() && self.maker.is_some_and(|m| brand != Some(m))
        {
            raise(PART);
        }

        let other = |(name, n): &(&str, &str)| {
            let mut mine = self.numbers.iter();
            mine.any(|(word, number)| word == name && number != n)
        };
        if said.numbers.iter().any(other) {
            return None;
        }

        let mut rest = said.rest.clone();
        let before = rest.len();
        if !take(&mut rest, &self.extras) || !self.numbered(said) {
            raise(PART);
        }
        let mut met = rest.len() < before;
        if !self.has_hues(&rest) {
            raise(PART);
        }
        // 꼬리(`-NP`)가 가리키는 것을 펫네임이 말로도 적었으면(`아이폰 17 2026`) 그 말로 충분해요
        if !take(&mut rest, &self.tail) && self.extras.is_empty() {
            raise(PART);
        }
        let own = self.wrote(said);
        let names = self.name_for(said);
        match (said.named(), names.is_empty()) {
            (true, false) if own || said.same_names(names) => {
                met = true;
                if !own && !said.shorts.is_empty() || said.uneven() {
                    raise(LOOSE);
                }
            }
            (true, false) if said.same_but_network(names) => {
                met = true;
                network = true;
            }
            // 갈래를 잘못 적은 글이면 이름이 똑같은 줄과 같은 자리예요
            (true, false) if said.near_names(names) => {
                met = true;
                raise(if said.strays(&rest) { PART } else { NEAR });
            }
            (true, false) => return None,
            // 이름을 모르는 줄(코드만 있는 줄)이거나, 글에 이름이 없어요
            (true, true) | (false, false) => raise(NEAR),
            (false, true) => {}
        }
        if said.lead.is_some() && said.lead != self.lead.as_deref() {
            raise(LOOSE);
        }
        match (said.four, self.four.as_deref()) {
            (None, _) => {}
            // 지역 글자가 없거나 달라요(`A175` · `S942K`)
            (Some(four), Some(mine)) if four == mine => {
                met = true;
                raise(PART);
            }
            (Some(_), Some(_)) if said.named() => raise(NEAR),
            (Some(_), Some(_)) => return None,
            (Some(_), None) => raise(LOOSE),
        }
        if !met {
            raise(APART);
        }
        let guess = rank == FULL && self.guessed && !said.other_network(names);
        if self.unsure || network || self.vague && !own {
            rank = rank.max(PART);
        }
        Some(Fit { rank, rest, guess })
    }

    fn hit(&self, shade: &Shade, how: &'static str) -> ModelHit {
        ModelHit {
            model_id: shade.model_id,
            matched_kind: how,
            model_name: self.model_name.clone(),
            pet_name: self.pet_name.clone(),
            colour: shade.colour.clone(),
            capacity: self.capacity.clone(),
        }
    }

    /// 남은 말의 색. 모델명에 적힌 색 말은 색일 수도(`S26 울트라 256 블랙`) 이름의 한 부분일 수도(`골드 에디션`) 있어요.
    fn shade_of(&self, rest: &[&Word]) -> Option<usize> {
        let mut bare = rest.to_vec();
        take(&mut bare, &self.hues);
        self.one_shade(rest).or_else(|| self.one_shade(&bare))
    }

    /// 남은 말로 색을 하나로 정해요: 똑같은 글 → 같은 낱말들 → 하나에만 든 낱말(`오렌지` → 코스믹 오렌지). 그 말이 든 색이
    /// 하나뿐이어도 다른 색(`실버` · 실버블루)이면 정하지 않아요: 표에는 들어온 적 있는 색만 있어요.
    fn one_shade(&self, rest: &[&Word]) -> Option<usize> {
        if rest.is_empty() {
            return None;
        }
        let only = |fits: &dyn Fn(&Shade) -> bool| {
            let mut found = self.shades.iter().enumerate().filter(|(_, s)| fits(s));
            match (found.next(), found.next()) {
                (Some((i, _)), None) => Ok(Some(i)),
                (None, _) => Ok(None),
                _ => Err(()),
            }
        };
        let key: String = rest
            .iter()
            .map(|w| match w {
                Word::Colour { said, .. } => said.clone(),
                w => plain(w),
            })
            .collect();
        let words: BTreeSet<String> = rest.iter().map(|w| plain(w)).collect();
        let vague = words.iter().all(|w| VAGUE_COLOURS.contains(&w.as_str()));
        let found = only(&|s| s.key.as_ref() == Some(&key))
            .and_then(|i| i.map_or_else(|| only(&|s| s.words == words), |i| Ok(Some(i))))
            .and_then(|i| match i {
                None if !vague => only(&|s| words.is_subset(&s.words))
                    .map(|i| i.filter(|i| covers(&self.shades[*i].words, &words))),
                i => Ok(i),
            });
        found.unwrap_or_default()
    }

    /// 표에 없는 색이면 그 색의 글(새 모델 만들기에 채울 말).
    fn new_colour(&self, rest: &[&Word]) -> Option<String> {
        let mut rest = rest.to_vec();
        rest.retain(|w| !matches!(w, Word::Other(s) if is_idle(s)));
        // 아는 색 뒤의 모르는 말은 색이 아니에요(사람 이름 · 매장)
        let last = rest.iter().rposition(|w| matches!(w, Word::Colour { .. }));
        rest.truncate(last.map_or(rest.len(), |i| i + 1));
        let colour_like = |w: &&Word| match w {
            Word::Colour { .. } => true,
            Word::Other(s) => hangul(s),
            _ => false,
        };
        // 모르는 영문 · 숫자(`NP2`)가 있으면 다른 기종일 수 있어요
        if !rest.iter().all(colour_like) {
            return None;
        }
        rest.retain(|w| is_shade(w));
        let words: BTreeSet<String> = rest.iter().map(|w| plain(w)).collect();
        let part = self.shades.iter().any(|s| covers(&s.words, &words));
        // 있는 색 둘을 같이 적은 글(`실버 딥블루`)이에요
        let whole = self.shades.iter().any(|s| s.words.is_subset(&words));
        let known = |w: &String| self.shades.iter().any(|s| s.words.contains(w));
        let mixed = whole && words.iter().all(known);
        shade_text(&rest).filter(|_| !part && !mixed)
    }
}

/// 줄의 말들을 글의 남은 말에서 빼요. 하나라도 글에 없으면 거짓이에요.
fn take(rest: &mut Vec<&Word>, words: &[String]) -> bool {
    let mut all = true;
    for word in words {
        let before = rest.len();
        rest.retain(|w| plain(w) != *word);
        all &= rest.len() < before;
    }
    all
}

/// 글과 한 줄이 얼마나 맞나(`Fit.rank`). 0일 때만 저절로 골라요.
const FULL: u8 = 0;
/// 이름은 맞는데 용량이나 덧말이 한쪽에만 있어요.
const PART: u8 = 1;
/// 하나로 못 정하는 줄임말이거나, 코드와 이름이 서로 달라요.
const LOOSE: u8 = 2;
/// 이름의 일부만 맞아요.
const NEAR: u8 = 3;
/// 어긋나지는 않지만 맞은 말도 없어요.
const APART: u8 = 4;

struct Fit<'a> {
    rank: u8,
    /// 줄의 말로 설명하고 남은 말. 이것이 색이어야 해요.
    rest: Vec<&'a Word>,
    /// 이름이 `GALAXY_NAMES`에서 온 줄에 이름 · 용량이 맞는지(통신 방식은 몰라도요).
    guess: bool,
}

fn capacity_rank(said: &BTreeSet<u32>, cap: Option<u32>) -> Option<u8> {
    match (said.len(), cap) {
        (0, None) => Some(FULL),
        (0, Some(_)) | (_, None) => Some(PART),
        (n, Some(cap)) if said.contains(&cap) => Some(if n == 1 { FULL } else { LOOSE }),
        _ => None,
    }
}

/// 글에 없는 색의 `shade_rank`.
const UNSAID: u8 = u8::MAX;

/// 후보의 색이 글과 얼마나 맞나(작을수록 먼저). 글의 색 말을 덜 남긴 것, 그다음 글에 없는 말이 적은 것이 먼저예요: `제트 블랙`이라고
/// 적은 글에 블랙을 맨 위에 두면 잘못 누르기 쉬워요.
fn shade_rank(rest: &[&Word], shade: &Shade, picked: bool) -> u8 {
    let said: BTreeSet<String> = rest.iter().map(|w| plain(w)).collect();
    let both = said.intersection(&shade.words).count();
    let left = |w: &&&Word| matches!(w, Word::Colour { .. }) && !shade.words.contains(&plain(w));
    let left = rest.iter().filter(left).count();
    match both {
        _ if picked => 0,
        0 => UNSAID,
        _ => {
            let rank = u8::try_from(1 + 8 * left + shade.words.len() - both);
            rank.unwrap_or(UNSAID).min(UNSAID - 1)
        }
    }
}

/// 살아 있는 모델 표 전체. 한 요청에 한 번 읽어요.
struct Table {
    rows: Vec<Row>,
    by_code: HashMap<String, Vec<usize>>,
    /// 이름 조각 · 모르는 말 · 갤럭시 코드 네 글자 → 줄.
    by_word: HashMap<String, Vec<usize>>,
    /// 모델 번호 → (줄, 색).
    place: HashMap<i64, (usize, usize)>,
}

/// 글에서 찾은 표의 코드.
struct CodeAt {
    from: usize,
    to: usize,
    cap: Option<u32>,
    code: String,
}

impl Table {
    fn empty() -> Table {
        Table {
            rows: Vec::new(),
            by_code: HashMap::new(),
            by_word: HashMap::new(),
            place: HashMap::new(),
        }
    }

    /// 모델명 하나만 든 표(글이 그 코드를 적었는지 볼 때).
    fn one(row: Row) -> Table {
        let mut table = Table::empty();
        table.add(row);
        table
    }

    fn add(&mut self, row: Row) {
        let at = self.rows.len();
        if !row.code.is_empty() {
            self.by_code.entry(row.code.clone()).or_default().push(at);
        }
        let names = row.names.iter().chain(row.also.iter().flatten());
        for word in names.chain(&row.extras).chain(&row.four) {
            self.by_word.entry(word.clone()).or_default().push(at);
        }
        self.rows.push(row);
    }

    fn load(conn: &Connection) -> rusqlite::Result<Table> {
        let mut table = Table::empty();
        let mut last = None;
        let mut st = conn.prepare(
            "SELECT n.model_name_id, n.model_name, n.pet_name, n.capacity, m.model_id, m.colour,
                    m.chg
             FROM model_names n
             LEFT JOIN models m ON m.model_name_id = n.model_name_id AND m.deleted = 0
             WHERE n.deleted = 0
             ORDER BY n.model_name_id, m.model_id",
        )?;
        let mut found = st.query([])?;
        while let Some(r) = found.next()? {
            let id: i64 = r.get(0)?;
            if last != Some(id) {
                last = Some(id);
                let (name, pet, cap): (String, Option<String>, Option<String>) =
                    (r.get(1)?, r.get(2)?, r.get(3)?);
                table.add(Row::of(&name, pet.as_deref(), cap.as_deref()));
            }
            if let (Some(model_id), Some(colour), Some(row)) = (
                r.get::<_, Option<i64>>(4)?,
                r.get::<_, Option<String>>(5)?,
                table.rows.last_mut(),
            ) {
                row.shades.push(Shade {
                    chg: r.get(6)?,
                    ..Shade::of(model_id, &colour)
                });
                let shade = row.shades.len() - 1;
                table.place.insert(model_id, (table.rows.len() - 1, shade));
            }
        }
        Ok(table)
    }

    /// 글의 영문 조각을 셋까지 이어 표의 코드와 **통째로** 같은 것을 찾아요. 긴 코드가 이겨요. 소매 코드는 앞 코드로 봐요.
    fn code_in(&self, pieces: &[Piece]) -> Option<CodeAt> {
        let mut best: Option<CodeAt> = None;
        for from in 0..pieces.len() {
            let mut joined = String::new();
            let next = pieces.iter().enumerate().skip(from).take(3);
            for (to, piece) in next.take_while(|(_, piece)| piece.class == Class::Latin) {
                joined.push_str(&piece.text);
                let mut ways = vec![(joined.clone(), None)];
                ways.extend(cut_capacity(&joined).map(|(code, cap)| (code.to_string(), Some(cap))));
                if let Some(g) = galaxy_code(&joined) {
                    ways.push((format!("SM{}", g.base), g.cap));
                }
                for (code, cap) in ways {
                    let longer = best.as_ref().is_none_or(|b| code.len() > b.code.len());
                    if longer && self.by_code.contains_key(&code) {
                        best = Some(CodeAt {
                            from,
                            to: to + 1,
                            cap,
                            code,
                        });
                    }
                }
            }
        }
        best
    }

    /// 글의 말이 하나라도 있는 줄들.
    fn near(&self, said: &Gist) -> BTreeSet<usize> {
        let others = said.rest.iter().map(|w| plain(w));
        let names = said.names.keys().map(|n| (*n).to_string());
        let shorts = said.shorts.iter().flat_map(|alts| alts.iter());
        names
            .chain(others)
            .chain(shorts.map(|alt| (*alt).to_string()))
            .chain(said.four.map(str::to_string))
            .filter_map(|word| self.by_word.get(&word))
            .flatten()
            .copied()
            .collect()
    }

    fn row_of(&self, model_id: i64) -> Option<usize> {
        self.place.get(&model_id).map(|(row, _)| *row)
    }

    fn shade(&self, model_id: i64) -> Option<(&Row, &Shade)> {
        let (row, shade) = *self.place.get(&model_id)?;
        Some((&self.rows[row], &self.rows[row].shades[shade]))
    }

    /// 그 갤럭시 기종(`A175`)의 모델들. 최근에 들어온 것부터예요.
    fn series(&self, four: &str, news: &Recent) -> Vec<ModelHit> {
        let same = |row: &&Row| row.four.as_deref() == Some(four);
        let rows = self.rows.iter().filter(same);
        let hits = rows.flat_map(|row| row.shades.iter().map(|shade| row.hit(shade, "model_id")));
        let mut hits: Vec<ModelHit> = hits.collect();
        hits.sort_by_key(|m| news.order(m.model_id));
        hits
    }

    /// 글로 찾아요. 이름의 자리 밖에 적은 NEW는 `-NEW`인 이름도 있는 폰이면 빼고 읽어요: 이름의 꼬리인지 '새 폰'이라는 말인지 몰라요
    /// (`Reading::newish`).
    fn read(&self, said: &Said, brand: Option<Maker>, news: &Recent) -> Reading {
        let bare = said.without_new_mark();
        if let Some(bare) = &bare {
            let out = self.read(bare, brand, news);
            let mut phone = out.twins.iter().map(|twin| twin.row).chain(out.named.iter().copied());
            if phone.any(|i| self.rows[i].is_new()) {
                return out;
            }
        }
        let whole = Gist::of(&said.words);
        let code = self.code_in(&said.pieces);
        let left_words = code.as_ref().map(|at| said.without(at));
        let left = left_words.as_deref().map(Gist::of);
        let coded: &[usize] = code
            .as_ref()
            .and_then(|at| self.by_code.get(&at.code))
            .map_or(&[], Vec::as_slice);
        // 만든 곳의 코드만 적은 글(`SM-S942N 256`)은 폰클 이름을 적은 것이 아니에요. 용량을 붙여 적은 것(`SM-S942N_256G`)이 폰클 이름이에요
        let whole_name = |at: &CodeAt| {
            let next = said.pieces.get(at.to).filter(|p| !p.gap);
            at.cap.is_some() || next.is_some_and(|p| capacity_text(&p.text).is_some())
        };
        let nameless = code.as_ref().is_some_and(|at| !whole_name(at))
            && coded.iter().all(|i| self.rows[*i].four.is_some());
        let nameless = nameless || said.newish && !coded.is_empty();

        // 갈래가 떨어져 있으면 저절로 고르지 않아요
        let clipped = said.clipped();
        let mut near = self.near(&whole);
        near.retain(|i| !coded.contains(i));
        let mut fits: Vec<(usize, Fit)> = Vec::new();
        if let (Some(at), Some(left)) = (&code, &left) {
            let elsewhere = near.iter().any(|&i| {
                let row = &self.rows[i];
                left.named() && row.four.is_some() && left.calls(row.name_for(left))
            });
            fits.extend(
                coded
                    .iter()
                    .filter_map(|&i| Some((i, self.rows[i].fit_code(left, at.cap, elsewhere)?))),
            );
        }
        for i in near {
            let row = &self.rows[i];
            if let Some(mut fit) = row.fit_name(&whole, brand) {
                // 표의 코드를 적은 글은 그 코드의 줄에서만 저절로 골라요
                if !coded.is_empty() {
                    fit.rank = fit.rank.max(LOOSE);
                }
                // 이름 뒤의 모르는 말이 그 줄의 색도 아니면(`S26 울트러`) 이 줄이라고 말한 것이 아니에요
                let stray = whole.strays(&fit.rest) && row.shade_of(&fit.rest).is_none();
                if stray || clipped.is_some() {
                    fit.rank = fit.rank.max(PART);
                }
                if fit.rank < APART {
                    fits.push((i, fit));
                }
            }
        }

        // 글의 모르는 말을 가장 많이 설명한 줄만 남겨요(`UIP17-256-NP`는 `UIP17-256`이 아니라 `-NP` 줄이에요)
        let full = || fits.iter().filter(|(_, fit)| fit.rank == FULL);
        let unknown = |(i, fit): &(usize, Fit)| {
            let known = |w: &str| self.rows[*i].shades.iter().any(|s| s.words.contains(w));
            let others = fit
                .rest
                .iter()
                .filter(|w| matches!(w, Word::Other(s) if !known(s)));
            others.count()
        };
        let least = full().map(unknown).min();
        let sure: Vec<usize> = full()
            .filter(|f| Some(unknown(f)) == least)
            .map(|(i, _)| *i)
            .collect();
        let mut out = Reading {
            coded: coded.to_vec(),
            nameless,
            newish: said.newish || bare.is_some(),
            ..Reading::default()
        };
        for (i, fit) in &fits {
            let row = &self.rows[*i];
            let told = if coded.is_empty() {
                fit.rank < NEAR && (whole.calls(row.name_for(&whole)) || row.wrote(&whole))
            } else {
                coded.contains(i)
            };
            let shade = row.shade_of(&fit.rest).filter(|_| told);
            // 갈래를 잘못 적은 글(`S26 울트러`)은 S26이라고 말한 것이 아니에요
            if told && (shade.is_some() || !whole.strays(&fit.rest)) {
                out.named.push(*i);
            }
            out.exact.extend(shade.map(|k| row.shades[k].model_id));
        }
        let rest_of = |i: usize| {
            let fit = fits.iter().find(|(at, _)| *at == i);
            fit.map_or(&[][..], |(_, fit)| fit.rest.as_slice())
        };
        // 표가 A175를 `갤럭시 A17`이라고 불러도, 5G인 A176이 표에 같이 있으면 `A17`은 어느 폰인지 몰라요
        let guessed = |fit: &Fit| fit.guess && fit.rank > FULL;
        let either = coded.is_empty() && fits.iter().any(|(_, fit)| guessed(fit));
        let twins = if (coded.is_empty() || nameless) && clipped.is_none() && !either {
            self.twins(&sure, &fits)
        } else {
            Vec::new()
        };
        // 꼬리만 더 붙은 이름이 있으면 어느 이름인지 몰라요. 펫네임이 꼬리를 말로도 적은 줄이면, 그 말이 없는 글은 꼬리 없는 이름이에요
        let split = twins.iter().any(|i| {
            let more = !sure.contains(i);
            more && (said.newish || sure.iter().all(|k| self.rows[*k].extras == self.rows[*i].extras))
        });
        if let ([one], false) = (sure.as_slice(), either || split) {
            let row = &self.rows[*one];
            let shade = row.shade_of(rest_of(*one));
            out.model = shade.map(|k| row.shades[k].model_id);
        }
        // 새 색: 이름 · 용량이 맞는 줄이 하나뿐인데 그 색이 표에 없어요. 이름만 믿을 수 없을 뿐 그 색까지 맞는 모델이 다른 줄에
        // 있으면 새로 만들 것이 아니에요
        if out.model.is_none() && out.exact.is_empty() && clipped.is_none() {
            let guessed = fits.iter().filter(|(_, fit)| fit.guess).map(|(i, _)| *i);
            let one = match sure.as_slice() {
                [one] => vec![*one],
                [] => guessed.collect(),
                _ => Vec::new(),
            };
            if let [one] = one.as_slice() {
                let (row, rest) = (&self.rows[*one], rest_of(*one));
                let colour = row.new_colour(rest).filter(|_| !whole.strays(rest));
                out.suggest = colour.map(|colour| Suggest {
                    model_name: row.model_name.clone(),
                    colour,
                });
            }
        }
        out.twins = self.colours_of(&twins, &whole, rest_of);
        out.sure = sure;

        // 후보: 가장 잘 맞는 줄들의 색. 이름의 일부만 맞은 줄은 더 나은 줄이 없을 때만 줘요(`17 256 실버`에 17 프로를
        // 보여 주면 잘못 누르기 쉬워요)
        let better = fits.iter().any(|(_, fit)| fit.rank < NEAR);
        let mut found: Vec<(u8, u8, usize, i64)> = Vec::new();
        for (i, fit) in fits.iter().filter(|(_, fit)| fit.rank < NEAR || !better) {
            let row = &self.rows[*i];
            let picked = row.shade_of(&fit.rest);
            found.extend(row.shades.iter().enumerate().map(|(k, shade)| {
                (
                    fit.rank,
                    shade_rank(&fit.rest, shade, picked == Some(k)),
                    news.order(shade.model_id),
                    shade.model_id,
                )
            }));
        }
        // 모자라면 최근에 들어온 모델 가운데 글과 어긋나지 않는 것
        for (order, model_id) in news.models.iter().enumerate() {
            let Some(&(i, k)) = self.place.get(model_id) else {
                continue;
            };
            let row = &self.rows[i];
            if fits.iter().any(|(at, _)| *at == i) || (brand.is_some() && row.maker != brand) {
                continue;
            }
            if let Some(fit) = row.fit_name(&whole, brand) {
                let shade = shade_rank(&fit.rest, &row.shades[k], false);
                found.push((APART, shade, order, *model_id));
            }
        }
        // 글에 적힌 색이 있으면 그 색만 줘요. 가장 잘 맞는 줄에 그 색이 없으면 그 줄(폰클 이름이 여럿이면 그 이름 모두)의 색을 모두 보여 줘요
        if whole.rest.iter().any(|w| matches!(w, Word::Colour { .. })) {
            let best = found.iter().map(|f| f.0).min().filter(|r| *r < APART);
            let said = |rank: u8| found.iter().any(|f| f.0 == rank && f.1 < UNSAID);
            let bare = best.filter(|rank| !said(*rank));
            let named = |id: i64| self.row_of(id).is_some_and(|row| twins.contains(&row));
            found.retain(|f| f.1 < UNSAID || Some(f.0) == bare || bare.is_some() && named(f.3));
        }
        // 글이 이름 · 용량 · 색까지 그대로 말하는 모델이 맨 앞이에요
        found.sort_unstable_by_key(|f| (!out.exact.contains(&f.3), *f));
        let named = said.words.iter().any(is_naming);
        let apart = found.iter().filter(|f| named && f.0 == APART);
        out.apart = apart.map(|f| f.3).collect();
        out.candidates = found.into_iter().map(|(_, _, _, id)| id).collect();
        if let Some(clipped) = clipped {
            // 떨어진 갈래가 이름이 아닐 때의 모델도 같이 물어요
            let other = self.read(&clipped, brand, news);
            let names = other.twins.iter().filter_map(|twin| twin.model);
            let other = other.model.map_or_else(|| names.collect(), |id| vec![id]);
            let at = out.candidates.len().min(1);
            out.candidates.splice(at..at, other);
        }
        out
    }

    /// 이름 · 용량을 다 말한 글이 가리키는 폰의 이름이 여럿이면 그 줄들. 꼬리(`-NEW`)만 더 붙은 이름은 글에 꼬리가 없어도 들고, 색이
    /// 하나도 없는 줄은 쓰지 않는 이름이에요.
    fn twins(&self, sure: &[usize], fits: &[(usize, Fit)]) -> Vec<usize> {
        let used = |i: &usize| !self.rows[*i].shades.is_empty();
        let mut names: Vec<usize> = sure.iter().copied().filter(used).collect();
        let Some(first) = names.first().map(|i| &self.rows[*i]) else {
            return Vec::new();
        };
        let tailed = |i: &usize| used(i) && !self.rows[*i].tail.is_empty();
        if !sure.iter().any(tailed) {
            let more = fits.iter().map(|(i, _)| *i).filter(tailed);
            names.extend(more.filter(|i| self.rows[*i].same_phone(first)));
        }
        let same = names.iter().all(|i| self.rows[*i].same_phone(first));
        if same && names.len() > 1 {
            names
        } else {
            Vec::new()
        }
    }

    /// 그 이름들에서 글이 말하는 색. 한 이름에만 없는 색은 그 이름의 새 색이고, 한 이름에서라도 갈리는 말이면 어느 색인지 몰라요.
    fn colours_of<'a>(
        &self,
        twins: &[usize],
        whole: &Gist,
        rest_of: impl Fn(usize) -> &'a [&'a Word],
    ) -> Vec<Twin> {
        let named = |i: usize| {
            let row = &self.rows[i];
            row.shade_of(rest_of(i)).map(|k| &row.shades[k])
        };
        let colour = twins.iter().find_map(|i| named(*i));
        let clear = twins.iter().all(|i| match (named(*i), colour) {
            (Some(shade), Some(colour)) => shade.same_colour(colour),
            (None, Some(colour)) => self.rows[*i].shade_like(colour).is_none(),
            _ => true,
        });
        let new = |i: usize| match colour {
            Some(colour) => Some(colour.colour.clone()),
            None => {
                let rest = rest_of(i);
                let new = self.rows[i].new_colour(rest);
                new.filter(|_| !whole.strays(rest))
            }
        };
        let twins = twins.iter().map(|&row| {
            let model = named(row).filter(|_| clear).map(|shade| shade.model_id);
            let new = if clear && model.is_none() { new(row) } else { None };
            Twin { row, model, new }
        });
        twins.collect()
    }

    /// 글이 그 모델의 폰을 말해도 폰클 이름은 못 가리는 줄들(그 모델의 줄도 들어 있어요). 이름이 하나뿐이거나 글이 이름까지 말하면(코드 ·
    /// 꼬리) 비어요.
    fn names_of(&self, said: &Said, reading: &Reading, model_id: i64) -> Vec<usize> {
        let Some(&(at, _)) = self.place.get(&model_id) else {
            return Vec::new();
        };
        if reading.twins.iter().any(|twin| twin.row == at) {
            return reading.twins.iter().map(|twin| twin.row).collect();
        }
        if !reading.coded.is_empty() && !reading.nameless || reading.sure == [at] {
            return Vec::new();
        }
        let bare = said.without_new_mark();
        let said = bare.as_ref().unwrap_or(said);
        let words: Vec<String> = said.words.iter().map(plain).collect();
        let says = |list: &[String]| list.iter().all(|word| words.contains(word));
        let tailed = |row: &Row| !row.tail.is_empty() && says(&row.tail);
        let lead = Gist::of(&said.words).lead;
        let row = &self.rows[at];
        let other = |other: &Row| {
            other.same_phone(row)
                && !other.shades.is_empty()
                && tailed(other) == tailed(row)
                && says(&other.hues)
                && lead.is_none_or(|lead| other.lead.as_deref() == Some(lead))
        };
        let names = (0..self.rows.len()).filter(|i| *i == at || other(&self.rows[*i]));
        let names: Vec<usize> = names.collect();
        if names.len() > 1 {
            names
        } else {
            Vec::new()
        }
    }

    /// 그 모델이 `names` 가운데 한 이름의 `colour`인지.
    fn is_twin(&self, names: &[usize], model_id: i64, colour: &str) -> bool {
        let colour = Shade::of(0, colour);
        let place = self.place.get(&model_id);
        place.is_some_and(|(row, k)| {
            names.contains(row) && self.rows[*row].shades[*k].same_colour(&colour)
        })
    }

    /// 그 모델과, 같은 색의 다른 이름들.
    fn every_name(&self, names: &[usize], model_id: i64) -> Vec<i64> {
        let others = names.iter().filter_map(|row| self.twin(*row, model_id).model);
        std::iter::once(model_id).chain(others).collect()
    }

    /// `chg`(바뀜 번호) 뒤에 `names`에 새로 생긴, `row` 말고 다른 이름들(색만 새로 생긴 것은 아니에요).
    fn newer_names(&self, names: &[usize], row: usize, chg: i64) -> Vec<usize> {
        let since = |i: usize| self.rows[i].shades.iter().map(|shade| shade.chg).min();
        let newer = |i: &usize| *i != row && since(*i).is_some_and(|since| since > chg);
        names.iter().copied().filter(newer).collect()
    }

    /// 두 모델이 폰클 이름만 다른 같은 폰의 같은 색인지.
    fn same_but_name(&self, one: i64, other: i64) -> bool {
        let rows = (self.row_of(one), self.row_of(other));
        match (self.shade(one), self.shade(other)) {
            (Some((a, x)), Some((b, y))) => rows.0 != rows.1 && a.same_phone(b) && x.same_colour(y),
            _ => false,
        }
    }

    /// 그 이름(`row`)에서 그 모델과 같은 색.
    fn twin(&self, row: usize, model_id: i64) -> Twin {
        let colour = self.shade(model_id).map(|(_, shade)| shade);
        let model = colour.and_then(|colour| self.rows[row].shade_like(colour));
        let model = model.map(|shade| shade.model_id);
        let new = colour.filter(|_| model.is_none());
        let new = new.map(|colour| colour.colour.clone());
        Twin { row, model, new }
    }

    /// 글이 그대로 말하는 모델이 표에 따로 있는지.
    fn fights(&self, reading: &Reading, model_id: i64) -> bool {
        if let Some(told) = reading.model {
            return told != model_id;
        }
        // 색까지 그대로 맞는 모델이 있으면 그것만 봐요: 이름만 맞고 그 색이 없는 줄(`S26 256` 민트)이 막으면 안 돼요
        if !reading.exact.is_empty() {
            return !reading.exact.contains(&model_id);
        }
        let row = self.row_of(model_id);
        // 같은 폰의 다른 폰클 이름은 다른 모델을 말한 것이 아니에요
        if reading.twins.iter().any(|twin| Some(twin.row) == row) {
            return false;
        }
        let elsewhere = |rows: &[usize]| !rows.is_empty() && row.is_none_or(|i| !rows.contains(&i));
        elsewhere(&reading.sure) || elsewhere(&reading.coded) || elsewhere(&reading.named)
    }

    /// 바코드로 찾은 모델이 글과 어긋나지 않는지. 글이 다른 모델을 말하면 둘 가운데 하나는 틀린 거라 물어야 해요.
    fn agrees(&self, said: &Said, reading: &Reading, model_id: i64) -> bool {
        let Some(&(i, k)) = self.place.get(&model_id) else {
            return true;
        };
        if self.fights(reading, model_id) {
            return false;
        }
        if reading.model.is_some() {
            return true;
        }
        // 이름의 자리 밖에 적은 NEW는 어느 폰인지를 바꾸지 않아요
        let bare = said.without_new_mark();
        let whole = Gist::of(&bare.as_ref().unwrap_or(said).words);
        let row = &self.rows[i];
        let Some(fit) = row.fit_name(&whole, row.maker) else {
            // 코드는 같은데 이름을 다르게 적은 글이면 코드와 바코드를 믿어요
            return reading.coded.contains(&i);
        };
        let coloured = fit.rest.iter().any(|w| matches!(w, Word::Colour { .. }));
        !coloured || shade_rank(&fit.rest, &row.shades[k], false) < UNSAID
    }
}

/// 글로 찾은 것.
#[derive(Clone, Default)]
struct Reading {
    model: Option<i64>,
    /// 이름과 용량이 남김없이 맞은 줄.
    sure: Vec<usize>,
    /// 글에 적힌 코드의 줄.
    coded: Vec<usize>,
    /// 그 코드가 만든 곳의 코드뿐이라 폰클 이름은 말하지 않는지.
    nameless: bool,
    /// 이름의 자리 밖에 적은 NEW가 있는지. `-NEW`인 이름도 있는 폰이면 그 이름을 말한 것인지 몰라요(`Usual::for_text`).
    newish: bool,
    /// 글이 이름과 용량을 그대로 말하는 줄(펫네임이 없어 저절로는 못 고르는 줄도)과, 그 가운데 색까지 맞는 모델.
    named: Vec<usize>,
    exact: Vec<i64>,
    /// 글이 말하는 폰의 폰클 이름이 여럿일 때 그 이름들.
    twins: Vec<Twin>,
    /// 기억한 글로 어느 폰의 어느 색인지는 아는데 폰클 이름은 모를 때, 그 글의 모델.
    taught: Option<i64>,
    /// 같은 글에 사람이 고른 적이 있는 모델(기억한 글 · 앞의 폰). 후보보다 앞이에요.
    hints: Vec<i64>,
    /// 맞는 차례대로 모두(여덟 개만 보여 주는 것은 `ask_which`가 해요).
    candidates: Vec<i64>,
    /// `candidates` 가운데 글의 이름과 상관없이 최근에 들어와서 넣은 것(글이 이름을 말할 때만).
    apart: Vec<i64>,
    /// 후보 가운데 앞에 둘 이름(거래처나 통신사의 평소 이름).
    lead: Option<usize>,
    /// 그 거래처의 평소 이름에 아직 없는 색. 다른 거래처의 이름을 고르지 않고 그 이름으로 만들자고 해요.
    fresh: Vec<Suggest>,
    suggest: Option<Suggest>,
}

/// 폰클 이름이 여럿인 폰의 이름 하나.
#[derive(Clone)]
struct Twin {
    row: usize,
    /// 글이 말하는 색의 모델.
    model: Option<i64>,
    /// 그 색이 이 이름에 아직 없으면 그 색의 글.
    new: Option<String>,
}

impl Reading {
    /// 글이 말하는 이름 · 용량의 줄이 표에 하나도 없는지.
    fn is_blank(&self) -> bool {
        self.sure.is_empty() && self.named.is_empty()
    }
}

/// 최근에 들어온 폰(반려 · 시험 빼고).
#[derive(Default)]
struct Recent {
    /// 모델 번호, 최근에 들어온 차례.
    models: Vec<i64>,
    order: HashMap<i64, usize>,
    /// 코드(한 색) → 그 코드로 들어온 폰들의 (모델, [확인]했는지)(90일 안).
    codes: HashMap<String, BTreeSet<(i64, bool)>>,
    /// 모델 → 그 모델의 폰이 들어온 거래처들.
    from: HashMap<i64, BTreeSet<i64>>,
    /// 잊은 바코드 · 글((종류, 열쇠) → 잊은 때).
    forgotten: HashMap<(String, String), i64>,
}

impl Recent {
    fn load(conn: &Connection, since: i64, apart: &str) -> rusqlite::Result<Recent> {
        let mut out = Recent::default();
        let mut st = conn.prepare(
            "SELECT kind, key, at FROM model_keys WHERE deleted = 1
             UNION ALL SELECT 'text', key, at FROM model_texts WHERE deleted = 1",
        )?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            out.forgotten.insert((r.get(0)?, r.get(1)?), r.get(2)?);
        }
        let mut st = conn.prepare(
            "SELECT u.model_id, CASE WHEN u.code_one_colour = 1 THEN u.code END, b.received_at,
                    u.confirmed_at IS NOT NULL, CASE WHEN b.batch_id <> ?2 THEN b.supplier_id END
             FROM units u JOIN batches b ON b.batch_id = u.batch_id
             WHERE u.model_id IS NOT NULL AND u.test = 0 AND u.deleted = 0 AND u.state <> 'rejected'
             ORDER BY u.unit_id DESC LIMIT ?1",
        )?;
        let mut rows = st.query(params![RECENT_UNITS, apart])?;
        while let Some(r) = rows.next()? {
            let model_id: i64 = r.get(0)?;
            if !out.order.contains_key(&model_id) {
                out.order.insert(model_id, out.models.len());
                out.models.push(model_id);
            }
            if let Some(supplier) = r.get(4)? {
                out.from.entry(model_id).or_default().insert(supplier);
            }
            let code: Option<String> = r.get(1)?;
            let came: i64 = r.get(2)?;
            if let Some(code) = code.filter(|code| came >= out.since("code", code, since)) {
                let same = out.codes.entry(code).or_default();
                same.insert((model_id, r.get(3)?));
            }
        }
        Ok(out)
    }

    fn order(&self, model_id: i64) -> usize {
        self.order.get(&model_id).copied().unwrap_or(usize::MAX)
    }

    /// 그 열쇠로 들어온 폰을 언제 것부터 믿을지. 잊은 열쇠는 잊은 뒤에 들어온 폰부터예요: 잘못 기억해서 들어간 앞의 폰을 믿으면 잊어도
    /// 같은 모델이 또 들어가요.
    fn since(&self, kind: &str, key: &str, since: i64) -> i64 {
        let gone = self.forgotten.get(&(kind.to_string(), key.to_string()));
        gone.map_or(since, |at| since.max(at + 1))
    }
}

// ───────── 찾기 ─────────

/// 한 대에 대해 묻는 것.
pub struct Ask<'a> {
    pub brand: &'a str,
    pub keys: Keys<'a>,
    pub name: Option<&'a str>,
    /// 그 폰이 온 거래처(모르면 `None`). 폰클 이름이 여럿인 폰의 이름은 거래처가 정해요.
    pub supplier: Option<i64>,
    /// 그 폰의 통신사. 후보의 차례에만 써요.
    pub carrier: Option<&'a str>,
}

/// 이름이나 색이 표에 없을 때 권하는 새 모델([새 모델 만들기]에 채워요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Suggest {
    pub model_name: String,
    pub colour: String,
}

#[derive(Clone, Debug, Default)]
pub struct Found {
    pub model: Option<ModelHit>,
    /// 어떻게 찾았나: `gtin` · `label_key` · `code` · `text` · `supplier` · `name` · `recent`.
    pub how: Option<&'static str>,
    /// 모델을 못 정했을 때와, `supplier`로 정했을 때의 같은 폰의 다른 이름들.
    pub candidates: Vec<ModelHit>,
    pub suggest: Option<Suggest>,
    /// 글이나 모델 이름의 갈래(아이폰 · 갤럭시)가 번호와 달라요. 그러면 고르지 않고 물어요.
    pub kind_warn: bool,
    /// 번호 바코드에 적힌 기종과 찾은 모델의 기종(`A175` · `F766`). 서로 다를 때만 있고, 그러면 고르지 않고 물어요: 옆 박스의
    /// 상품 바코드가 붙었거나 글을 잘못 적은 거예요. 찾은 모델은 후보의 맨 뒤예요.
    pub code_warn: Option<[String; 2]>,
    /// 옆 상자의 것으로 본 상품 바코드(`Finder::by_keys`)의 모델. 그 바코드는 빼고 찾았어요.
    pub next: Option<ModelHit>,
    /// 폰클 이름이 여럿인 폰이라 거래처가 바뀌면 다시 찾아야 하는지.
    pub by_supplier: bool,
    /// 어느 폰의 어느 색인지는 알고 이름만 모를 때, 그 폰 · 그 색의 모델 하나.
    pub phone: Option<i64>,
    /// `supplier`로 정했을 때, 어느 폰인지를 말한 기억(`gtin` · `label_key` · `code` · `text`). 글과 모델 표로만 알았으면 `None`이에요.
    pub told_by: Option<&'static str>,
}

impl Found {
    /// 옆 상자의 것으로 본 상품 바코드를 의심으로 둔 열쇠.
    pub fn sure<'a>(&self, keys: &Keys<'a>) -> Keys<'a> {
        Keys {
            gtin_doubt: keys.gtin_doubt || self.next.is_some(),
            ..*keys
        }
    }
}

/// 표에 없는 이름의 새 모델(`아이폰 18 프로 256 실버` → 아이폰 18 프로 256G · 실버). 붙인 글을 통째로 이름으로 만들면 색이 이름에
/// 들어가서, 색마다 다른 모델명이 생겨요. 코드로 적었으면 지금 표의 모양(`SM-S948N_256G` · `UIP17PR-256`)을 따라요.
fn new_model(text: &str, said: &Said) -> Option<Suggest> {
    let g = Gist::of(&said.words);
    let mut caps = g.caps.iter();
    let (Some(cap), None) = (caps.next(), caps.next()) else {
        return None;
    };
    // 모델을 둘 적은 글(`A17 … A18 …` · `S27 아이폰 18 …` · `S26 플립7 …` · `폴드7 플립7 …` · `17. 키즈폰2 …`)은 이름을 몰라요
    let gens = g.names.keys().filter(|n| is_gen(n)).count();
    let numbers = numbers_told(&said.words).into_iter();
    let gens = gens + numbers.filter(|(_, n)| !g.names.contains_key(n)).count();
    let folds = g.names.keys().filter(|n| NUMBERED.contains(n)).count();
    let late = |w: &[Word]| match w {
        [Word::Maker(_), Word::Other(s)] => has_digit(s),
        [Word::Name(n), Word::Other(s)] => NUMBERED.contains(&n.as_str()) && has_digit(s),
        _ => false,
    };
    let made_by = |maker: Maker, coded: bool| coded || g.makers.contains(&maker);
    let makers = made_by(Apple, g.lead.is_some()) && made_by(Samsung, g.four.is_some());
    let unsure = g.odd.is_some() || gens > 1 || folds > 1 || makers || said.clipped().is_some();
    if unsure || said.words.windows(2).any(late) || !rememberable(text) {
        return None;
    }
    let colour = shade_text(&said.words.iter().collect::<Vec<_>>())?;
    let size = capacity_words(*cap);
    let size = size.trim_end_matches('B');
    let clean = unfold(tidy(text));
    let mut left: Vec<Option<&str>> = chunks(&clean).into_iter().map(Some).collect();
    let whole = names_said(&left);
    let mut name: Vec<&str> = Vec::new();
    let (mut capped, mut sized, mut known) = (false, false, false);
    // 이름에 세대가 있는지(모르는 말에 든 숫자 `14T`도요). `울트라 256`으로 만들면 다음 세대의 울트라도 그 모델이 돼요
    let mut dated = gens == 1;
    for i in 0..left.len() {
        let Some(part) = left[i].take() else {
            continue;
        };
        let words = words_of(&pieces_of(part));
        let has_cap = words.iter().any(|w| matches!(w, Word::Cap(_)));
        for w in &words {
            let model_name = match w {
                // 국내 코드는 N으로 끝나요. 조각(`S952`)을 그대로 이름으로 만들면 다음에 온 `SM-S952N`과 안 맞아요
                Word::Code { base, .. } if base.len() == 4 => format!("SM-{base}N_{size}"),
                Word::Code { base, .. } => format!("SM-{base}_{size}"),
                Word::Lead(_) if has_cap => part.to_uppercase(),
                Word::Lead(_) => format!("{}-{}", part.to_uppercase(), size.trim_end_matches('G')),
                _ => continue,
            };
            let crossed = is_crossed(&words, &said.words);
            return (!crossed).then_some(Suggest { model_name, colour });
        }
        let maker = words.iter().any(|w| matches!(w, Word::Maker(_)));
        // 이어 읽으면 아는 말(`S27 일반`)은 이름에 안 넣어요
        let strange = |w: &Word| matches!(w, Word::Other(s) if !is_idle(s));
        let strange = |w: &Word| strange(w) && said.words.contains(w);
        let strange = words.iter().any(strange) || is_letter(part);
        let aside = |w: &Word| matches!(w, Word::Cap(_) | Word::Colour { .. });
        let aside = words.iter().all(aside);
        // 빼도 같은 이름이면 램 · 수량이에요. 토막만 보면 `12/256`의 12도 세대 같고 `S27 U`의 U도 모르는 글자예요
        let named = maker || !aside && names_said(&left) != whole;
        // 만든 곳 앞과 용량 뒤의 모르는 말은 이름이 아니에요(사람 이름 · 매장)
        if maker && !known {
            name.clear();
            (sized, dated) = (false, gens == 1);
        }
        if named || strange && !capped {
            // 세대와 용량을 붙여 적었으면(`S27256`) 용량은 떼고, 밑에서 바르게 붙여요
            let bare = without_capacity(part);
            name.push(bare.unwrap_or(part));
            sized |= has_cap && bare.is_none();
            dated |= words
                .iter()
                .any(|w| matches!(w, Word::Other(s) if !is_idle(s) && has_digit(s)));
        }
        if named || strange || has_cap || is_colour(&words) {
            left[i] = Some(part);
        }
        known |= named;
        capped |= has_cap;
    }
    let full = full_name(&said.words);
    sized &= full.is_none();
    let mut model_name = full.unwrap_or_else(|| name.join(" "));
    if !sized {
        model_name = format!("{model_name} {size}");
    }
    let same = names_said(&[Some(&model_name)]) == whole;
    let short = model_name.chars().count() <= PART_MAX;
    (same && short && dated).then_some(Suggest { model_name, colour })
}

/// 코드 옆에 적은 이름이 다른 폰을 말하는지(`UIP16플 128` · `SM-S942N 플러스`). 갤럭시 코드는 달리 부르기도 해서(퀀텀5는 A55예요)
/// 다른 코드의 이름일 때만이에요.
fn is_crossed(code: &[Word], said: &[Word]) -> bool {
    let mut beside = said.to_vec();
    for w in code {
        if let Some(at) = beside.iter().position(|other| other == w) {
            beside.remove(at);
        }
    }
    beside.retain(|w| !matches!(w, Word::Name(n) if n == "5G" || n == "LTE"));
    let beside = spelt(beside);
    let (g, mine) = (Gist::of(&beside), Gist::of(code));
    if g.four.is_some_and(|four| mine.four != Some(four)) {
        return true;
    }
    let own: Vec<BTreeSet<String>> = match mine.four {
        Some(four) => galaxy_names(four).into_iter().collect(),
        None => vec![owned(&mine)],
    };
    if !g.named() || own.iter().any(|own| g.near_names(own)) {
        return false;
    }
    let mut names = owned(&g);
    if !names.iter().any(|n| is_gen(n)) {
        names.extend(own.into_iter().flatten().filter(|n| is_gen(n)));
    }
    let other = |(four, _): &(&str, &str)| {
        let mut its = galaxy_names(four).into_iter();
        mine.four != Some(four) && its.any(|its| bare_names(&its) == bare_names(&names))
    };
    mine.four.is_none() || GALAXY_NAMES.iter().any(other)
}

/// 뜻이 하나뿐인 줄임말로 적은 이름을 풀어 쓴 것(`S27울` → S27 울트라). 줄임말 그대로 만들면 다음에 온 `S27 울트라`가 두 번째
/// 모델이 돼요. 그런 줄임말이 없거나 이름에 모르는 말이 섞였으면(픽셀 9A의 A는 에어가 아니에요) `None`이에요.
fn full_name(words: &[Word]) -> Option<String> {
    let mut out: Vec<&str> = Vec::new();
    let (mut short, mut capped, mut strange) = (false, false, false);
    let maker = Gist::of(words).maker();
    for w in words {
        let part = match w {
            // 갤럭시에는 에어가 없어요
            Word::Short(["AIR"]) if maker == Some(Samsung) => return None,
            Word::Maker(_) if out.is_empty() && !capped => {
                strange = false;
                if *w == Word::Maker(Apple) {
                    "아이폰"
                } else {
                    "갤럭시"
                }
            }
            Word::Name(n) => {
                let whole = |(_, is): &&(&[&str], Is)| matches!(is, KN(Apple, name) if name == n);
                let whole = NAME_WORDS.iter().find(whole);
                match whole.filter(|_| maker == Some(Apple)) {
                    // 만든 곳까지 한 말이에요(아이패드 · 애플워치)
                    Some((words, _)) => {
                        out.retain(|part| *part != "아이폰");
                        words[0]
                    }
                    None => spoken(n),
                }
            }
            Word::Short([one]) => {
                short = true;
                spoken(one)
            }
            Word::Cap(_) => {
                capped = true;
                continue;
            }
            Word::Other(s) => {
                strange |= !capped && !is_idle(s);
                continue;
            }
            Word::Maker(_) | Word::Colour { .. } => continue,
            _ => return None,
        };
        if !out.contains(&part) {
            out.push(part);
        }
    }
    (short && !strange).then(|| out.join(" "))
}

/// 이름 조각을 부르는 말(`ULTRA` → 울트라).
fn spoken(name: &str) -> &str {
    let mut words = NAME_WORDS.iter();
    let known = words.find(|(_, is)| matches!(is, N(n) if *n == name));
    known.map_or(name, |(words, _)| words[0])
}

/// 모르는 이름과 그 번호(`엑스커버7`). 만든 곳 앞의 것(`김가상 1 아이폰 …`)과 용량 뒤의 것(`… 창동 2`)은 이름이 아니에요.
fn numbers_told(words: &[Word]) -> Vec<(&str, &str)> {
    let maker = words.iter().position(|w| matches!(w, Word::Maker(_)));
    let words = &words[maker.unwrap_or(0)..];
    let cap = words.iter().position(|w| matches!(w, Word::Cap(_)));
    Gist::of(&words[..cap.unwrap_or(words.len())]).numbers
}

/// 글이 말하는 이름: 이름 조각, 줄임말, 모르는 이름의 번호.
type Told = (
    Vec<String>,
    Vec<&'static [&'static str]>,
    Vec<(String, String)>,
);

/// 토막들을 이은 글이 말하는 이름.
fn names_said(parts: &[Option<&str>]) -> Told {
    let parts: Vec<&str> = parts.iter().flatten().copied().collect();
    let words = spelt(words_of(&pieces_of(&parts.join(" "))));
    let g = Gist::of(&words);
    let names = g.names.keys().map(|n| (*n).to_string());
    let numbers = numbers_told(&words).into_iter();
    let numbers = numbers.map(|(name, n)| (name.to_string(), n.to_string()));
    (names.collect(), g.shorts, numbers.collect())
}

fn maker_of_brand(brand: &str) -> Option<Maker> {
    match brand {
        "apple" => Some(Apple),
        "samsung" => Some(Samsung),
        _ => None,
    }
}

/// 한 요청 동안 모델을 찾아 주는 것. 모델 표와 최근 폰은 처음 쓸 때 한 번만 읽고, 같은 물음은 다시 셈하지 않아요.
/// 읽은 뒤에 바뀐 모델 표는 몰라요(같은 트랜잭션에서 새 모델을 만들 거면 먼저 다 찾아 두세요).
pub struct Finder {
    now_ms: i64,
    table: Option<Rc<Table>>,
    recent: Option<Rc<Recent>>,
    done: HashMap<String, Found>,
    /// 거래처나 통신사마다 재고가 된 폰들의 (모델명 줄, 폰)(새것부터).
    came: HashMap<String, Rc<Vec<(usize, i64)>>>,
    /// 그 폰들로 이미 셈한 평소 이름((누구, 그 폰의 이름들) → 답).
    usual: HashMap<(String, Vec<usize>), Usual>,
    /// 세지 않을 묶음.
    apart: String,
    /// 기억하지 않은 상품 바코드마다 그것으로 들어온 폰들의 모델(`owners_of`).
    owners: HashMap<String, Vec<ModelHit>>,
    /// `fights`가 이미 읽은 글((brand, 글) → 읽은 것).
    said: HashMap<(String, String), Reading>,
}

/// 누구의 폰을 셀지.
enum Whose<'a> {
    Supplier(i64),
    Carrier(&'a str),
}

/// 그 폰을 지금까지 어느 이름으로 넣었나.
#[derive(Clone, Copy)]
enum Usual {
    /// 넣은 적이 없어요.
    Unknown,
    /// 새것부터 열 대가 모두 이 줄이에요.
    One(usize),
    Mixed,
}

impl Usual {
    /// 그 글의 폰을 저절로 정해도 되는 평소 이름만. NEW가 '새 폰'이라는 말일 수도 있는 글(`newish`)인데 `-NEW`인 이름도 있는 폰이면, 늘
    /// `-NEW`로 넣던 거래처만 믿어요.
    fn for_text(self, table: &Table, names: &[usize], newish: bool) -> Usual {
        let new = |row: usize| table.rows[row].is_new();
        let unsure = newish && names.iter().any(|row| new(*row));
        match self {
            Usual::One(row) if new(row) => self,
            _ if unsure => Usual::Unknown,
            _ => self,
        }
    }
}

impl Finder {
    pub fn new(now_ms: i64) -> Finder {
        Finder {
            now_ms,
            table: None,
            recent: None,
            done: HashMap::new(),
            came: HashMap::new(),
            usual: HashMap::new(),
            apart: String::new(),
            owners: HashMap::new(),
            said: HashMap::new(),
        }
    }

    /// 거래처의 평소 이름과 상품 바코드의 임자를 볼 때 이 묶음의 폰은 빼요: [확인]한 묶음을 다시 볼 때 제 폰이 저를 뒷받침하면 안 돼요.
    pub fn apart_from(mut self, batch_id: &str) -> Finder {
        self.apart = batch_id.to_string();
        self
    }

    /// 두 모델이 폰클 이름만 다른 같은 폰 · 같은 색인지. 폰클 이름은 거래처마다 달라요.
    pub fn only_named_apart(&mut self, conn: &Connection, a: i64, b: i64) -> rusqlite::Result<bool> {
        let table = self.table(conn)?;
        let at = |id: i64| {
            let (row, shade) = *table.place.get(&id)?;
            Some((&table.rows[row], &table.rows[row].shades[shade]))
        };
        Ok(match (at(a), at(b)) {
            (Some((row, shade)), Some((other, hue))) => row.same_phone(other) && shade.same_colour(hue),
            _ => false,
        })
    }

    fn table(&mut self, conn: &Connection) -> rusqlite::Result<Rc<Table>> {
        if self.table.is_none() {
            self.table = Some(Rc::new(Table::load(conn)?));
        }
        Ok(self
            .table
            .clone()
            .unwrap_or_else(|| Rc::new(Table::empty())))
    }

    fn recent(&mut self, conn: &Connection) -> rusqlite::Result<Rc<Recent>> {
        if self.recent.is_none() {
            let since = self.now_ms - RECENT_MS;
            self.recent = Some(Rc::new(Recent::load(conn, since, &self.apart)?));
        }
        Ok(self.recent.clone().unwrap_or_default())
    }

    /// 그 폰(`names`)을 `whose`가 지금까지 넣던 이름. 한 번이라도 재고가 된 폰만 온 차례로 새것부터 봐요. 거래처의 것은 이름을 사람이 고르거나
    /// 글이 말한 폰만 세요(`vouches`). 통신사의 것은 후보의 차례에만 써서 가리지 않아요.
    fn usual(
        &mut self,
        conn: &Connection,
        table: &Table,
        whose: Whose,
        names: &[usize],
    ) -> rusqlite::Result<Usual> {
        if names.is_empty() {
            return Ok(Usual::Unknown);
        }
        let picks_name = matches!(whose, Whose::Supplier(_));
        let (which, whose) = match whose {
            Whose::Supplier(id) => ("b.supplier_id = ?1", id.to_string()),
            Whose::Carrier(name) => (
                "u.carrier = ?1 AND u.unit_id > (SELECT MAX(unit_id) FROM units) - ?3",
                name.to_string(),
            ),
        };
        let key = format!("{which} {whose}");
        let same = (key.clone(), names.to_vec());
        if let Some(usual) = self.usual.get(&same) {
            return Ok(*usual);
        }
        let came = match self.came.get(&key) {
            Some(came) => came.clone(),
            None => {
                let mut st = conn.prepare(&format!(
                    "SELECT u.model_id, u.unit_id
                     FROM batches b JOIN units u ON u.batch_id = b.batch_id
                     WHERE {which} AND b.batch_id <> ?2 AND b.deleted = 0
                       AND u.confirmed_at IS NOT NULL AND u.model_id IS NOT NULL
                       AND u.state <> 'rejected' AND u.test = 0 AND u.deleted = 0
                     ORDER BY b.registered_at DESC, u.confirmed_at DESC, u.unit_id DESC LIMIT ?3"
                ))?;
                let values = params![whose, self.apart, RECENT_UNITS];
                let ids = st.query_map(values, |r| Ok((r.get::<_, i64>(0)?, r.get(1)?)))?;
                let ids = ids.collect::<rusqlite::Result<Vec<(i64, i64)>>>()?;
                let rows = ids.iter().filter_map(|(id, unit)| Some((table.row_of(*id)?, *unit)));
                let came: Rc<Vec<(usize, i64)>> = Rc::new(rows.collect());
                self.came.insert(key, came.clone());
                came
            }
        };
        let mut usual = Usual::Unknown;
        let mut left = USUAL_UNITS;
        for (row, unit_id) in came.iter().filter(|(row, _)| names.contains(row)) {
            if picks_name && !self.vouches(conn, *unit_id, *row, names)? {
                continue;
            }
            left -= 1;
            usual = match usual {
                Usual::Unknown => Usual::One(*row),
                Usual::One(first) if first != *row => Usual::Mixed,
                same => same,
            };
            if left == 0 || matches!(usual, Usual::Mixed) {
                break;
            }
        }
        self.usual.insert(same, usual);
        Ok(usual)
    }

    /// 그 폰이 `names` 가운데 `row`가 제 거래처의 이름이라고 말해 주는지.
    /// - 사람이 고르거나 글이 말한 이름만이에요. 저절로 붙은 이름까지 세면 한 번 틀린 이름이 저를 뒷받침해요.
    /// - 그 뒤에 다른 이름이 표에 새로 생겼으면, 이름이 하나뿐이던 때의 폰이라 몰라요(`renamed`).
    /// - [확인]한 뒤에 묶음의 거래처를 고쳤으면 앞 거래처의 이름일 수 있어요. 그 뒤에 사람이 이름을 다시 붙인 것만 세요.
    fn vouches(
        &mut self,
        conn: &Connection,
        unit_id: i64,
        row: usize,
        names: &[usize],
    ) -> rusqlite::Result<bool> {
        let (how, said) = named_by(conn, unit_id)?;
        let told = match how.as_str() {
            _ if self.renamed(conn, unit_id, said, row, names)? => false,
            BY_HAND | "name" => true,
            "supplier" => false,
            // 기억한 글 · 바코드로 찾았어도 그 글이 폰클 이름을 적은 것일 수 있어요
            _ => self.text_names(conn, unit_id)?,
        };
        if !told {
            return Ok(false);
        }
        let mut st = conn.prepare_cached(
            "SELECT NOT EXISTS (
                 SELECT 1 FROM events e
                 WHERE e.batch_id = (SELECT batch_id FROM units WHERE unit_id = ?1)
                   AND e.kind = 'batch_edited' AND json_extract(e.data, '$.field') = 'supplier_id'
                   AND e.chg > ?2 AND e.chg > (
                       SELECT COALESCE(MAX(chg), 0) FROM events
                       WHERE unit_id = ?1 AND kind = 'batch_confirmed'))",
        )?;
        st.query_row([unit_id, said], |r| r.get(0))
    }

    /// `said`(바뀜 번호) 뒤에 그 폰의 거래처가 이름을 바꿨을 수 있는지: `row` 말고 다른 이름이 표에 새로 생겼어요. 다른 거래처의 폰으로만
    /// 들어온 이름은 그 거래처의 것이라 괜찮아요.
    fn renamed(
        &mut self,
        conn: &Connection,
        unit_id: i64,
        said: i64,
        row: usize,
        names: &[usize],
    ) -> rusqlite::Result<bool> {
        let table = self.table(conn)?;
        let newer = table.newer_names(names, row, said);
        if newer.is_empty() {
            return Ok(false);
        }
        let mut st = conn.prepare_cached(
            "SELECT b.supplier_id FROM units u JOIN batches b ON b.batch_id = u.batch_id
             WHERE u.unit_id = ?1",
        )?;
        let mine: Option<i64> = st.query_row([unit_id], |r| r.get(0))?;
        let recent = self.recent(conn)?;
        let of_others = |i: &usize| {
            let shades = table.rows[*i].shades.iter();
            let from = shades.filter_map(|shade| recent.from.get(&shade.model_id));
            let from: BTreeSet<Option<i64>> = from.flatten().copied().map(Some).collect();
            !from.is_empty() && !from.contains(&mine)
        };
        Ok(!newer.iter().all(of_others))
    }

    /// 그 모델로 들어온 `units` 가운데 하나라도 그 이름이 제 거래처의 이름이라고 말해 주는지.
    fn any_vouches(
        &mut self,
        conn: &Connection,
        units: &[i64],
        model_id: i64,
        names: &[usize],
    ) -> rusqlite::Result<bool> {
        let Some(row) = self.table(conn)?.row_of(model_id) else {
            return Ok(false);
        };
        for unit_id in units {
            if self.vouches(conn, *unit_id, row, names)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// 그 폰의 글이 제 폰클 이름까지 말하는지.
    fn text_names(&mut self, conn: &Connection, unit_id: i64) -> rusqlite::Result<bool> {
        let sql = "SELECT brand, name_text, model_id FROM units
                   WHERE unit_id = ?1 AND name_text IS NOT NULL AND model_id IS NOT NULL";
        let mut st = conn.prepare_cached(sql)?;
        let unit = st.query_row([unit_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)));
        let Some((brand, text, model_id)): Option<(String, String, i64)> = unit.optional()? else {
            return Ok(false);
        };
        let (table, reading) = self.read(conn, &brand, &text)?;
        Ok(table.names_of(&Said::of(&text), reading, model_id).is_empty())
    }

    fn usual_of_supplier(
        &mut self,
        conn: &Connection,
        table: &Table,
        ask: &Ask,
        names: &[usize],
    ) -> rusqlite::Result<Usual> {
        match ask.supplier {
            Some(id) => self.usual(conn, table, Whose::Supplier(id), names),
            None => Ok(Usual::Unknown),
        }
    }

    /// 물을 때 후보의 맨 앞에 둘 이름: 그 거래처의 것, 모르거나 섞여 있으면 그 통신사로 늘 들어오던 것. 통신사로 고르면 거래처로 고를
    /// 때보다 자주 틀려서, 고르지는 않고 앞에만 둬요.
    fn leading(
        &mut self,
        conn: &Connection,
        table: &Table,
        ask: &Ask,
        names: &[usize],
    ) -> rusqlite::Result<Option<usize>> {
        let carrier = ask.carrier.filter(|name| *name != "unknown");
        let whose = [
            ask.supplier.map(Whose::Supplier),
            carrier.map(Whose::Carrier),
        ];
        for one in whose.into_iter().flatten() {
            if let Usual::One(row) = self.usual(conn, table, one, names)? {
                return Ok(Some(row));
            }
        }
        Ok(None)
    }

    /// 붙은 열쇠로 찾은 모델과, 옆 상자의 것으로 보이는 상품 바코드의 모델. 여러 상자를 같이 비추면 옆 상자의 상품 바코드가 붙어 올 수
    /// 있어요: 제 라벨의 열쇠(`label_key` · 한 색뿐인 `code`)가 다른 모델이라고 하거나, 그런 것이 없는데 번호의 회사나 상자에 적힌 기종과
    /// 다르면 상품 바코드를 의심하고 제 라벨의 것을 써요. 기억하지 않은 바코드는 90일 안에 그것으로 들어온 폰들이 모두 다른 회사나 기종일 때만
    /// 의심해요(그때 모델의 `matched_kind`는 `recent`).
    pub fn by_keys(
        &mut self,
        conn: &Connection,
        brand: &str,
        keys: &Keys,
    ) -> rusqlite::Result<(Option<ModelHit>, Option<ModelHit>)> {
        self.by_box(conn, brand, keys, None)
    }

    /// `by_keys`인데 앱이 그 상자에서 읽은 모델 이름(`read`)과도 견줘요(`other_read`).
    pub fn by_box(
        &mut self,
        conn: &Connection,
        brand: &str,
        keys: &Keys,
        read: Option<&str>,
    ) -> rusqlite::Result<(Option<ModelHit>, Option<ModelHit>)> {
        let of_next = |m: &ModelHit| of_next_box(m, brand, keys) || other_read(m, keys, read);
        let hit = models::find_by_keys(conn, keys)?;
        let Some(coded) = hit.as_ref().filter(|m| m.matched_kind == "gtin") else {
            let Some(gtin) = keys.gtin.filter(|_| !keys.gtin_doubt) else {
                return Ok((hit, None));
            };
            let known = self.owners_of(conn, gtin)?;
            let next = known.iter().all(of_next);
            return Ok((hit, known.first().filter(|_| next).cloned()));
        };
        let own = Keys {
            gtin_doubt: true,
            ..*keys
        };
        let own = models::find_by_keys(conn, &own)?;
        let (id, next) = (coded.model_id, of_next(coded));
        let next = match &own {
            // 앱이 읽은 이름이 상품 바코드와 맞는데 제 라벨의 기억만 다른 기종이면, 이름을 잘못 읽은 폰에서 그 라벨을 배운 거예요
            Some(own) if !next && other_read(own, keys, read) && other_phone(own, coded) => false,
            Some(own) => own.model_id != id && !self.only_named_apart(conn, own.model_id, id)?,
            None => next,
        };
        Ok(if next { (own, hit) } else { (hit, None) })
    }

    /// 기억하지 않은 상품 바코드로 90일 안에 들어온 폰들의 모델(새것부터). 제 상자에 적힌 기종과 다른 모델이 붙은 폰은 그 바코드가 누구의 것인지
    /// 말해 주지 못해요: 한 묶음에 틀린 모델을 고른 것을 고칠 때, 그 폰들이 서로를 뒷받침하면 안 돼요.
    fn owners_of(&mut self, conn: &Connection, gtin: &str) -> rusqlite::Result<&[ModelHit]> {
        if !self.owners.contains_key(gtin) {
            let recent = self.recent(conn)?;
            let since = recent.since("gtin", gtin, self.now_ms - RECENT_MS);
            let mut st = conn.prepare(
                "SELECT u.model_id, u.brand, u.code, u.label_key
                 FROM units u JOIN batches b ON b.batch_id = u.batch_id
                 WHERE u.gtin = ?1 AND u.gtin_doubt = 0 AND u.model_id IS NOT NULL AND u.test = 0
                   AND u.deleted = 0 AND u.state <> 'rejected' AND b.received_at >= ?2
                   AND b.batch_id <> ?3
                 GROUP BY 1, 2, 3, 4 ORDER BY MAX(u.unit_id) DESC",
            )?;
            let mut rows = st.query(params![gtin, since, self.apart])?;
            let mut known = Vec::new();
            while let Some(r) = rows.next()? {
                let (id, brand): (i64, String) = (r.get(0)?, r.get(1)?);
                let (code, label_key): (Option<String>, Option<String>) = (r.get(2)?, r.get(3)?);
                let keys = Keys {
                    gtin: None,
                    gtin_doubt: false,
                    label_key: label_key.as_deref(),
                    code: code.as_deref(),
                    code_one_colour: false,
                };
                let model = models::by_id(conn, id)?;
                let model = model.filter(|m| !of_next_box(m, &brand, &keys));
                known.extend(model.map(|m| ModelHit {
                    matched_kind: "recent",
                    ..m
                }));
            }
            self.owners.insert(gtin.to_string(), known);
        }
        Ok(&self.owners[gtin])
    }

    /// 열쇠 → 기억한 글 → 모델 표의 이름 → 90일 안의 같은 것. 서로 다른 말을 하면 고르지 않고 후보로 줘요. 폰은 알아도 폰클 이름이
    /// 여럿이면 그 거래처가 늘 넣던 이름이에요. 옆 상자의 상품 바코드는 빼고 찾아요.
    pub fn resolve(&mut self, conn: &Connection, ask: &Ask) -> rusqlite::Result<Found> {
        let k = &ask.keys;
        let same = format!(
            "{:?}",
            (
                ask.brand,
                k.gtin.filter(|_| !k.gtin_doubt),
                k.label_key,
                (k.code, k.code_one_colour),
                ask.name,
                ask.supplier,
                ask.carrier,
            )
        );
        if let Some(found) = self.done.get(&same) {
            return Ok(found.clone());
        }
        let next = self.by_keys(conn, ask.brand, k)?.1;
        let keys = Keys {
            gtin_doubt: k.gtin_doubt || next.is_some(),
            ..*k
        };
        let mut found = self.look(conn, &Ask { keys, ..*ask })?;
        // 번호와 갈래가 다르면 시트의 줄이 밀렸거나 이름을 잘못 적은 거예요
        let brand = maker_of_brand(ask.brand);
        let said = ask.name.and_then(|text| Said::of(text).maker());
        let phone = found.candidates.iter().find(|m| Some(m.model_id) == found.phone);
        found.kind_warn = (found.model.as_ref().or(phone).or(next.as_ref()))
            .is_some_and(|m| other_kind(m, ask.brand))
            || (brand.is_some() && said.is_some_and(|m| Some(m) != brand));
        if found.kind_warn {
            found.suggest = None;
        }
        // 그 코드로 찾은 모델은 사람이 그 코드에 붙인 것이에요
        let other = found.model.as_ref().filter(|m| m.matched_kind != "code");
        found.code_warn = other.zip(k.code).and_then(|(m, code)| other_code(m, code));
        let odd = found.kind_warn || found.code_warn.is_some();
        // 틀린 모델들: 글이나 열쇠가 말하는 것과, 옆 상자의 바코드가 말하는 것
        let mut wrong = Vec::new();
        if let Some(hit) = found.model.take_if(|_| odd) {
            found.how = None;
            found.candidates.clear();
            wrong.push(hit);
        }
        if found.model.is_none() {
            let more = |m: &ModelHit| wrong.iter().all(|had| had.model_id != m.model_id);
            let more = next.clone().filter(more);
            wrong.extend(more);
            self.own_first(conn, ask, wrong, &mut found.candidates)?;
        }
        found.next = next;
        self.done.insert(same, found.clone());
        Ok(found)
    }

    /// 고르지 못한 폰의 후보(`all`)는 상자에 적힌 기종의 것이 먼저예요. 틀린 모델(`wrong`)이 있으면 그 기종의 모델을 최근 것부터 채우고 틀린 것은
    /// 맨 뒤에 둬요: 맨 앞이나 혼자 있으면 그것을 누르기 쉬워요.
    fn own_first(
        &mut self,
        conn: &Connection,
        ask: &Ask,
        wrong: Vec<ModelHit>,
        all: &mut Vec<ModelHit>,
    ) -> rusqlite::Result<()> {
        let k = &ask.keys;
        if wrong.is_empty() {
            all.sort_by_cached_key(|m| other_galaxy(m, k).is_some());
            return Ok(());
        }
        if let Some((_, four)) = galaxy_on(k) {
            let recent = self.recent(conn)?;
            all.extend(self.table(conn)?.series(&four, &recent));
        }
        // 글과 상관없이 최근에 들어온 것은 그 기종의 것 뒤예요
        all.sort_by_key(|m| m.matched_kind == "apart");
        let mut seen: HashSet<i64> = wrong.iter().map(|m| m.model_id).collect();
        all.retain(|m| seen.insert(m.model_id) && !of_next_box(m, ask.brand, k));
        all.truncate(CANDIDATES_MAX - wrong.len());
        all.extend(wrong.into_iter().map(|hit| ModelHit {
            matched_kind: "model_id",
            ..hit
        }));
        Ok(())
    }

    fn look(&mut self, conn: &Connection, ask: &Ask) -> rusqlite::Result<Found> {
        let brand = maker_of_brand(ask.brand);
        let keyed = models::find_by_keys(conn, &ask.keys)?;
        let Some(text) = ask.name.filter(|text| key_of(text).is_some()) else {
            if let Some(hit) = keyed {
                return self.by_barcode(conn, ask, hit, &Said::of(""), &Reading::default());
            }
            let mut names = Vec::new();
            let mut found = self.by_recent(conn, ask, brand, None, &mut names)?;
            found.by_supplier = !names.is_empty();
            return Ok(found);
        };
        let said = Said::of(text);
        let table = self.table(conn)?;
        let recent = self.recent(conn)?;
        let mut reading = table.read(&said, brand, &recent);
        if reading.is_blank() {
            reading.suggest = new_model(text, &said);
            // 권하려던 이름이나(`S942 256 블랙 5G`) 코드의 부르는 이름이 표에 있으면 새로 만들 것이 아니라 그 모델이 후보예요
            let new = reading.suggest.iter();
            let new = new.map(|s| Said::of(&format!("{} {}", s.model_name, s.colour)));
            let ways: Vec<Said> = new.chain(said.by_name()).collect();
            let mut known = ways.iter().map(|said| table.read(said, brand, &recent));
            if let Some(known) = known.find(|known| !known.is_blank()) {
                reading.candidates.splice(0..0, known.candidates);
                reading.suggest = known.suggest;
            }
        }
        let remembered = remembered(conn, text)?;
        // 기억한 글은 이름보다 먼저예요. 세대 · 용량 · 색을 다 말하지 않는 글이거나, 글과 똑같은 모델이 그 뒤에 표에 생겼으면 첫
        // 후보로만 줘요
        let mut taught = None;
        if let Some((hit, chg)) = &remembered {
            let told = reading.model.iter().chain(&reading.exact);
            let newer = told
                .filter(|id| **id != hit.model_id)
                .filter_map(|id| table.shade(*id))
                .any(|(_, shade)| shade.chg > *chg);
            if keeps(text, hit) && !newer {
                taught = Some(hit.model_id);
            } else {
                reading.exact.extend(reading.model.take());
                reading.hints.push(hit.model_id);
            }
        }
        // 폰클 이름이 여럿인 폰의 이름은 거래처가 정해요. 기억한 글은 다른 거래처의 폰에서 배웠을 수 있어서 어느 폰의 어느 색인지까지만
        // 말해요
        let mut names = match taught {
            Some(id) => table.names_of(&said, &reading, id),
            None => reading.twins.iter().map(|twin| twin.row).collect(),
        };
        // LTE와 5G를 같이 부르는 글(`A17`)이면 두 폰의 이름 모두 가운데 물어요
        let either = names.is_empty() && reading.model.is_none() && reading.coded.is_empty();
        let either = either && Gist::of(&said.words).either_network();
        // 어느 폰인지 덜 말한 글(`17P 256`)로 물을 때는 첫 후보의 폰의 이름들이에요
        let first = reading.candidates.first().filter(|_| names.is_empty());
        let first = match either {
            true => Some(reading.named.clone()),
            false => first.map(|id| table.names_of(&said, &reading, *id)),
        };
        reading.lead = self.leading(conn, &table, ask, first.as_ref().unwrap_or(&names))?;
        let usual = self.usual_of_supplier(conn, &table, ask, &names)?;
        match usual.for_text(&table, &names, reading.newish) {
            Usual::One(row) => {
                let twin = match taught {
                    Some(id) => Some(table.twin(row, id)),
                    None => reading.twins.iter().find(|twin| twin.row == row).cloned(),
                };
                // 바코드가 다른 폰이나 다른 색이라고 하면 물어요
                let coded = |colour: &str| {
                    let hit = keyed.as_ref();
                    hit.is_none_or(|hit| table.is_twin(&names, hit.model_id, colour))
                };
                match twin {
                    Some(Twin {
                        model: Some(id), ..
                    }) => match table.shade(id) {
                        Some((_, shade)) if coded(&shade.colour) => {
                            let keyed = keyed.as_ref().map(|hit| hit.matched_kind);
                            let told_by = keyed.or(taught.map(|_| "text"));
                            let found = by_supplier(&table, id, &names);
                            return Ok(Found { told_by, ..found });
                        }
                        _ => taught = Some(id),
                    },
                    Some(Twin {
                        new: Some(colour), ..
                    }) if coded(&colour) => {
                        let first = keyed.iter().map(|hit| hit.model_id).chain(taught);
                        let first: Vec<i64> = first.collect();
                        let model_name = table.rows[row].model_name.clone();
                        let new = Suggest { model_name, colour };
                        if !first.is_empty() {
                            return Ok(Found {
                                suggest: Some(new),
                                by_supplier: true,
                                ..ask_which(&table, first, &reading)
                            });
                        }
                        reading.exact.extend(reading.model.take());
                        reading.fresh.push(new);
                    }
                    // 색이 갈리는 말이거나 바코드가 다른 말을 해요. 다른 이름으로 넘어가지는 않아요
                    _ => {
                        let other = |id: &mut i64| table.row_of(*id) != Some(row);
                        reading.exact.extend(reading.model.take_if(other));
                    }
                }
            }
            usual => {
                let mixed = matches!(usual, Usual::Mixed);
                reading.exact.extend(reading.model.take_if(|_| mixed));
                if let Some(id) = taught.take_if(|_| !names.is_empty()) {
                    // 글에 다른 색이 적혀 있어도 사람이 가르친 색이에요
                    reading.model = None;
                    reading.exact = table.every_name(&names, id);
                    reading.hints.extend(&reading.exact);
                    reading.taught = Some(id);
                }
            }
        }
        let how = if remembered.is_some() { "text" } else { "name" };
        if taught.is_some() {
            reading.model = taught;
            reading.sure.clear();
            reading.coded.clear();
        }
        let agrees = |hit: &ModelHit| match reading.taught {
            Some(id) => id == hit.model_id || table.same_but_name(id, hit.model_id),
            None => table.agrees(&said, &reading, hit.model_id),
        };
        let mut found = match (keyed, reading.model) {
            (Some(hit), Some(id)) if id == hit.model_id => settled(hit),
            // 바코드는 어느 폰의 어느 색인지까지만 말해요: 이름은 글이, 글이 안 말하면 거래처가 정해요
            (Some(hit), Some(id)) if table.same_but_name(hit.model_id, id) => {
                let told = table.shade(id).map(|(row, shade)| row.hit(shade, how));
                settled(told.unwrap_or(hit))
            }
            (Some(hit), _) if agrees(&hit) => {
                let found = self.by_barcode(conn, ask, hit, &said, &reading)?;
                match found.phone.filter(|_| reading.newish) {
                    // NEW 때문에 평소 이름으로 못 정했어요. 이 거래처의 같은 글에 사람이 고른 이름이 있으면 그 이름이에요
                    Some(id) => {
                        let mut names = table.names_of(&said, &reading, id);
                        let taught = Some(id);
                        let named = Some((&said, text, Reading { taught, ..reading }));
                        let picked = self.by_recent(conn, ask, brand, named, &mut names)?;
                        if picked.model.is_some() { picked } else { found }
                    }
                    None => found,
                }
            }
            (Some(hit), other) => {
                let mut first = vec![hit.model_id];
                first.extend(other);
                ask_which(&table, first, &reading)
            }
            (None, Some(id)) => {
                let hit = table.shade(id).map(|(row, shade)| row.hit(shade, how));
                hit.map(settled).unwrap_or_default()
            }
            (None, None) => {
                let named = Some((&said, text, reading));
                self.by_recent(conn, ask, brand, named, &mut names)?
            }
        };
        found.by_supplier |= !names.is_empty() || either && found.model.is_none();
        Ok(found)
    }

    /// 바코드로 어느 폰의 어느 색인지 알아요(글이 있으면 글과도 맞아요). 그 폰의 폰클 이름이 여럿이면 거래처가 늘 넣던 이름이고, 그것도
    /// 모르면 그 색의 이름들 가운데 물어요.
    fn by_barcode(
        &mut self,
        conn: &Connection,
        ask: &Ask,
        hit: ModelHit,
        said: &Said,
        reading: &Reading,
    ) -> rusqlite::Result<Found> {
        let table = self.table(conn)?;
        let id = hit.model_id;
        let names = table.names_of(said, reading, id);
        // 번호와 갈래가 다른 바코드는 이름이 아니라 폰이 틀린 거예요(`resolve`가 알려요)
        if names.is_empty() || other_kind(&hit, ask.brand) {
            return Ok(settled(hit));
        }
        let (mut first, mut suggest) = (Vec::new(), None);
        let usual = self.usual_of_supplier(conn, &table, ask, &names)?;
        if let Usual::One(row) = usual.for_text(&table, &names, reading.newish) {
            let twin = table.twin(row, id);
            if let Some(id) = twin.model {
                let told_by = Some(hit.matched_kind);
                return Ok(Found { told_by, ..by_supplier(&table, id, &names) });
            }
            // 그 거래처의 이름에 그 색이 아직 없어요
            let model_name = table.rows[row].model_name.clone();
            suggest = twin.new.map(|colour| Suggest { model_name, colour });
            first.push(id);
        }
        let lead = self.leading(conn, &table, ask, &names)?;
        let mut same: Vec<i64> = names.iter().filter_map(|row| table.twin(*row, id).model).collect();
        same.sort_by_key(|one| (table.row_of(*one) != lead, *one != id));
        first.extend(same);
        Ok(Found {
            suggest,
            by_supplier: true,
            phone: Some(id),
            ..ask_which(&table, first, reading)
        })
    }

    /// 앱 카메라가 바코드로 찾은 모델(`hit`)에 그 묶음의 거래처가 쓰는 폰클 이름을 붙여요. 바코드에 먼저 붙은 이름은 다른 거래처의 것일 수
    /// 있어서, 이름이 여럿인 폰인데 거래처로 모르면 비워서 물어요.
    pub fn name_for_supplier(
        &mut self,
        conn: &Connection,
        ask: &Ask,
        hit: ModelHit,
    ) -> rusqlite::Result<Option<ModelHit>> {
        let found = self.by_barcode(conn, ask, hit, &Said::of(""), &Reading::default())?;
        Ok(found.model)
    }

    /// 90일 안에 같은 바코드 · 코드 · 글로 들어온 폰의 모델. 그 폰들의 모델이 서로 다르면 후보로만 줘요. 바코드 · 코드가 같은 폰은
    /// [확인]한 것이 하나라도 있어야 믿어요: 직원이 고른 것은 그 폰의 모델만 정해요(설계 3-7). 그 폰의 이름이 여럿이면 `names`에 그
    /// 이름들을 더해요.
    fn by_recent(
        &mut self,
        conn: &Connection,
        ask: &Ask,
        brand: Option<Maker>,
        named: Option<(&Said, &str, Reading)>,
        names: &mut Vec<usize>,
    ) -> rusqlite::Result<Found> {
        let table = self.table(conn)?;
        let recent = self.recent(conn)?;
        let since = self.now_ms - RECENT_MS;
        let k = &ask.keys;
        let mut boxed: Vec<(i64, bool)> = Vec::new();
        if let Some(gtin) = k.gtin.filter(|_| !k.gtin_doubt) {
            let since = recent.since("gtin", gtin, since);
            let came = recent_of(conn, "u.gtin = ?1 AND u.gtin_doubt = 0", gtin, since)?;
            boxed.extend(came.into_iter().map(|one| (one.model_id, one.confirmed)));
        }
        if let Some(code) = k.code.filter(|_| k.code_one_colour) {
            boxed.extend(recent.codes.get(code).into_iter().flatten());
        }
        let confirmed = boxed.iter().any(|(_, confirmed)| *confirmed);
        let boxed = boxed.into_iter();
        // 앞의 폰들: (모델, 정해도 되는지, 이 거래처의 폰인지). 정하면 안 되는 것(색 없는 글로 온 폰의 색)은 앞쪽 후보로만 줘요
        let mut came: Vec<(i64, bool, bool)> = boxed.map(|(id, _)| (id, confirmed, false)).collect();
        // 이 거래처에서 같은 글로 온 폰들(모델마다)
        let mut here: HashMap<i64, Vec<i64>> = HashMap::new();
        let blank = Said::of("");
        let (said, mut reading) = match named {
            Some((said, text, reading)) => {
                if let Some(key) = &said.key {
                    let either = Gist::of(&said.words).either_network();
                    let since = recent.since("text", key, since);
                    for one in recent_of(conn, "u.name_key = ?1", key, since)? {
                        let Some((row, shade)) = table.shade(one.model_id) else {
                            continue;
                        };
                        let mut taught = reading.taught.iter();
                        let taught = taught.any(|id| *id == one.model_id || table.same_but_name(*id, one.model_id));
                        let told = !either && (taught || pins(text, &row.hit(shade, "recent")));
                        let from_here = one.supplier.is_some() && one.supplier == ask.supplier;
                        if from_here {
                            here.entry(one.model_id).or_default().push(one.unit_id);
                        }
                        if told || !row.other_maker(brand) {
                            came.push((one.model_id, told, from_here));
                        }
                    }
                }
                (said, reading)
            }
            None => (&blank, table.read(&blank, brand, &recent)),
        };
        let mut ids: BTreeSet<i64> = BTreeSet::new();
        // 거래처의 평소 이름으로 정한 것과, 어느 폰인지는 알아도 이 거래처의 이름은 모르는 것
        let mut usual = None;
        let mut open: Vec<(Vec<usize>, i64)> = Vec::new();
        open.extend(reading.taught.map(|id| (names.clone(), id)));
        let mut hints = Vec::new();
        let mut seen = HashSet::new();
        for (id, told, from_here) in came.into_iter().filter(|one| seen.insert(*one)) {
            if !told {
                hints.push(id);
                continue;
            }
            // 이름이 여럿인 폰이면 그 글과 바코드는 어느 폰인지까지만 말해요. 번호와 갈래가 다르면 이름이 아니라 폰이 틀린 거예요
            let other = table.shade(id).is_some_and(|(row, _)| row.other_maker(brand));
            let twins = if other { Vec::new() } else { table.names_of(said, &reading, id) };
            let always = self.usual_of_supplier(conn, &table, ask, &twins)?;
            match always.for_text(&table, &twins, reading.newish) {
                Usual::One(at) => {
                    let twin = table.twin(at, id);
                    usual = usual.or(twin.model);
                    ids.extend(twin.model);
                    let model_name = table.rows[at].model_name.clone();
                    let new = twin.new.map(|colour| Suggest { model_name, colour });
                    let fresh = &mut reading.fresh;
                    fresh.extend(new.filter(|new| !fresh.contains(new)));
                    hints.extend(twin.model.is_none().then_some(id));
                }
                Usual::Unknown
                    if twins.is_empty()
                        || from_here && self.any_vouches(conn, &here[&id], id, &twins)? =>
                {
                    ids.insert(id);
                }
                _ => {
                    hints.push(id);
                    open.push((twins.clone(), id));
                }
            }
            for at in twins {
                if !names.contains(&at) {
                    names.push(at);
                }
            }
        }
        // 기억한 글이 말하는 폰이 앞이에요
        let at = reading.taught.map_or(0, |_| reading.hints.len());
        reading.hints.splice(at..at, hints);
        ids.retain(|id| table.place.contains_key(id));
        if let Some((_, shade)) = usual.and_then(|id| table.shade(id)) {
            // 같은 바코드의 폰이 같은 폰의 다른 이름이면 거래처의 이름이에요
            ids.retain(|id| usual == Some(*id) || !table.is_twin(names, *id, &shade.colour));
        }
        // 같은 글이 다른 폰으로도 왔으면 물어요
        let elsewhere = |one: i64| {
            open.iter().any(|(twins, id)| {
                let shade = table.shade(*id).map(|(_, shade)| shade);
                !shade.is_some_and(|shade| table.is_twin(twins, one, &shade.colour))
            })
        };
        let agrees = |id: i64| reading.taught.is_some() || table.agrees(said, &reading, id);
        if let (1, Some(id), true) = (ids.len(), ids.first(), reading.fresh.is_empty()) {
            if !elsewhere(*id) && agrees(*id) {
                if usual == Some(*id) {
                    return Ok(by_supplier(&table, *id, names));
                }
                if let Some((row, shade)) = table.shade(*id) {
                    return Ok(settled(row.hit(shade, "recent")));
                }
            }
        }
        if !names.is_empty() {
            reading.lead = self.leading(conn, &table, ask, names)?;
        }
        let elsewhere = |id: &i64| reading.lead.is_some() && reading.lead != table.row_of(*id);
        let mut came: Vec<i64> = ids.into_iter().collect();
        came.sort_by_key(|id| (elsewhere(id), recent.order(*id)));
        // 글이 그대로 말하는 모델이 먼저예요: 이름을 대충 적은 폰이 최근에 들어왔다고 맨 앞에 두면 잘못 누르기 쉬워요
        let told = reading.hints.iter().chain(&reading.candidates).copied();
        let mut first: Vec<i64> = told.filter(|id| reading.exact.contains(id)).collect();
        first.sort_by_key(elsewhere);
        // 같은 글 · 바코드가 다른 폰으로도 왔으면 새 색을 권하지 않아요
        let new = match reading.fresh.as_slice() {
            [new] => {
                let mut others = came.iter().chain(open.iter().map(|(_, id)| id));
                others.all(|id| table.is_twin(names, *id, &new.colour)).then(|| new.clone())
            }
            _ => None,
        };
        // 앞의 폰들이 모두 같은 폰의 같은 색이면 이름만 모르는 거예요
        let mut others = came.iter().chain(open.iter().map(|(_, id)| id));
        let phone = others.next().copied().filter(|one| {
            others.all(|id| id == one || table.same_but_name(*one, *id))
                && (reading.taught.is_some() || table.agrees(said, &reading, *one))
        });
        first.extend(came);
        let mut found = ask_which(&table, first, &reading);
        found.phone = phone;
        if !reading.fresh.is_empty() {
            found.suggest = new;
        }
        Ok(found)
    }

    /// `came`에 들어온 폰이 온 뒤에 그 열쇠를 잊었는지. 그 폰은 잊은 모델로 들어온 것일 수 있어요.
    pub fn forgot_after(
        &mut self,
        conn: &Connection,
        kind: &str,
        key: &str,
        came: i64,
    ) -> rusqlite::Result<bool> {
        Ok(self.recent(conn)?.since(kind, key, came) > came)
    }

    /// 글이 스스로 다른 모델을 말하는지(기억한 것과 바코드는 안 봐요). 사람이 다르게 고른 글을 저절로 기억하지 않으려고 써요.
    pub fn fights(
        &mut self,
        conn: &Connection,
        brand: &str,
        text: &str,
        model_id: i64,
    ) -> rusqlite::Result<bool> {
        let (table, reading) = self.read(conn, brand, text)?;
        Ok(table.fights(reading, model_id))
    }

    /// 바코드로 그 모델을 알아도 글이 다른 말을 해서 또 묻게 되는지.
    pub fn asks_still(
        &mut self,
        conn: &Connection,
        brand: &str,
        text: &str,
        model_id: i64,
    ) -> rusqlite::Result<bool> {
        let (table, reading) = self.read(conn, brand, text)?;
        Ok(!table.agrees(&Said::of(text), reading, model_id))
    }

    /// 그 모델의 폰이 여러 폰클 이름으로 있는데 글은 어느 이름인지 말하지 않는지. 이름은 거래처마다 달라서 이런 글은 저절로 기억하지
    /// 않아요: 다른 거래처의 같은 글까지 그 이름이 돼요. LTE와 5G를 같이 부르는 글도 그래요.
    pub fn other_names(
        &mut self,
        conn: &Connection,
        brand: &str,
        text: &str,
        model_id: i64,
    ) -> rusqlite::Result<bool> {
        let (table, reading) = self.read(conn, brand, text)?;
        let said = Said::of(text);
        let either = Gist::of(&said.words).either_network();
        Ok(either || !table.names_of(&said, reading, model_id).is_empty())
    }

    /// 그 줄의 글(`by_text`)이나 바코드를 이 모델로 기억해도 폰클 이름을 또 묻는지: 이 거래처가 그 폰을 여러 이름으로 넣었거나, 넣은 적이
    /// 없는데 바코드만 기억했어요(기억한 글로 온 이 거래처의 폰은 사람이 고른 그 이름으로 붙어요: `by_recent`).
    pub fn asks_name(
        &mut self,
        conn: &Connection,
        ask: &Ask,
        model_id: i64,
        by_text: bool,
    ) -> rusqlite::Result<bool> {
        let text = ask.name.unwrap_or_default();
        let (table, reading) = self.read(conn, ask.brand, text)?;
        let newish = reading.newish;
        let names = table.names_of(&Said::of(text), reading, model_id);
        let usual = self.usual_of_supplier(conn, &table, ask, &names)?;
        Ok(match usual.for_text(&table, &names, newish) {
            Usual::One(_) => false,
            Usual::Mixed => true,
            Usual::Unknown => !by_text && !names.is_empty(),
        })
    }

    /// 이 모델의 폰클 이름이 그 거래처의 이름과 다를 수 있는지: 이름이 여럿인 폰인데 글이 이름을 말하지 않았고, 그 거래처가 늘 넣던 이름이 이
    /// 이름이 아니거나 몰라요.
    pub fn may_differ(
        &mut self,
        conn: &Connection,
        ask: &Ask,
        model_id: i64,
    ) -> rusqlite::Result<bool> {
        let text = ask.name.unwrap_or_default();
        let (table, reading) = self.read(conn, ask.brand, text)?;
        let names = table.names_of(&Said::of(text), reading, model_id);
        let usual = self.usual_of_supplier(conn, &table, ask, &names)?;
        let same = matches!(usual, Usual::One(row) if Some(row) == table.row_of(model_id));
        Ok(!names.is_empty() && !same)
    }

    /// 두 모델이 폰클 이름만 다른 같은 폰의 같은 색인지. 바코드는 어느 폰의 어느 색인지까지만 말해서, 이런 둘 사이에서는 바코드가 틀린
    /// 것이 아니에요.
    pub fn same_but_name(
        &mut self,
        conn: &Connection,
        one: i64,
        other: i64,
    ) -> rusqlite::Result<bool> {
        Ok(self.table(conn)?.same_but_name(one, other))
    }

    fn read(
        &mut self,
        conn: &Connection,
        brand: &str,
        text: &str,
    ) -> rusqlite::Result<(Rc<Table>, &Reading)> {
        let table = self.table(conn)?;
        let recent = self.recent(conn)?;
        let same = (brand.to_string(), text.to_string());
        let reading = self
            .said
            .entry(same)
            .or_insert_with(|| table.read(&Said::of(text), maker_of_brand(brand), &recent));
        Ok((table, reading))
    }

    /// 붙인 글이 그 모델과 다른 말(세대 · 용량 · 색)을 하는지. 표에 없는 색 · 용량을 말해도 달라요. 덜 적었을 뿐인 글은 아니에요.
    pub fn differs(
        &mut self,
        conn: &Connection,
        brand: &str,
        text: &str,
        model_id: i64,
    ) -> rusqlite::Result<bool> {
        let table = self.table(conn)?;
        let said = Said::of(text);
        let reading = table.read(&said, maker_of_brand(brand), &Recent::default());
        Ok(!table.agrees(&said, &reading, model_id))
    }
}

/// 어느 폰인지 말하려는 낱말인지: 이름 · 코드와, 모르는 말(`키즈폰`)도요.
fn is_naming(w: &Word) -> bool {
    match w {
        Word::Name(_) | Word::Short(_) | Word::Lead(_) | Word::Code { .. } => true,
        Word::Other(s) => !is_idle(s),
        _ => false,
    }
}

/// 글에 적힌 폰 이름(`UIP18PR-256 (아이폰 18 프로) 실버` → `아이폰 18 프로`). 세대나 만든 곳과 같이 적은 이름 하나뿐일 때만이에요:
/// 코드 뒤의 `5G` · 매장 · 사람 이름은 폰 이름이 아니에요.
pub fn phone_name(text: &str) -> Option<String> {
    let clean = tidy(text);
    let read = |part: &str| words_of(&pieces_of(part));
    let coded = |w: &Word| matches!(w, Word::Lead(_) | Word::Code { .. });
    let parts = chunks(&clean).into_iter();
    let parts = parts.filter(|part| !read(part).iter().any(coded));
    let mut left: Vec<Option<&str>> = parts.map(Some).collect();
    let whole = names_said(&left);
    let mut runs: Vec<String> = vec![String::new()];
    for i in 0..left.len() {
        let part = left[i].take()?;
        let maker = read(part).iter().any(|w| matches!(w, Word::Maker(_)));
        match runs.last_mut() {
            Some(run) if maker || names_said(&left) != whole => *run = format!("{run} {part}"),
            _ => runs.push(String::new()),
        }
        left[i] = Some(part);
    }
    runs.retain(|run| {
        let words = read(run);
        let maker = words.iter().any(|w| matches!(w, Word::Maker(_)));
        let network = |n: &str| n == "5G" || n == "LTE";
        words.iter().any(|w| match w {
            Word::Name(n) => is_gen(n) || maker && !network(n),
            Word::Short(_) => maker,
            _ => false,
        })
    });
    match runs.as_slice() {
        [run] => Some(run.trim().to_string()),
        _ => None,
    }
}

/// 모델 이름의 갈래(아이폰 · 갤럭시)가 번호와 다른지. 갈래를 모르는 이름이면 아니에요.
pub fn other_kind(hit: &ModelHit, brand: &str) -> bool {
    let row = Row::of(&hit.model_name, hit.pet_name.as_deref(), None);
    let brand = maker_of_brand(brand);
    brand.is_some() && row.maker.is_some_and(|m| Some(m) != brand)
}

/// 번호 바코드의 코드(`SMA175AA`)와 모델 이름의 코드(`SM-F766N_256G`)가 서로 다른 기종이면 그 둘. 하나라도 기종을 모르면 None이에요.
pub fn other_code(hit: &ModelHit, code: &str) -> Option<[String; 2]> {
    let number = galaxy_code(code)?.four;
    let model = Row::of(&hit.model_name, hit.pet_name.as_deref(), None).four?;
    (number != model).then(|| [number.to_string(), model])
}

/// 상자에 적힌 갤럭시의 기종과 그 자리(`번호 바코드는` · `A175`). 번호 바코드의 코드(`SMA175AA`)에, 거기에 없으면(자가유통 `CT85M`) 라벨의 제품
/// 코드(`SM-A175NZKA`)에 있어요.
pub fn galaxy_on(keys: &Keys) -> Option<(&'static str, String)> {
    let read = [("번호 바코드는", keys.code), ("라벨은", keys.label_key)];
    read.into_iter().find_map(|(on, code)| {
        let code = key_of(code?)?;
        Some((on, galaxy_code(&code)?.four.to_string()))
    })
}

/// 그 모델이 상자에 적힌 기종과 다르면 어디에 적혔는지와 그 둘(`번호 바코드는` · `A175` · `S942`).
pub fn other_galaxy(hit: &ModelHit, keys: &Keys) -> Option<(&'static str, [String; 2])> {
    let (on, number) = galaxy_on(keys)?;
    Some((on, other_code(hit, &number)?))
}

/// 그 모델이 번호의 회사나 상자에 적힌 기종과 달라서 이 상자의 것일 수 없는지.
pub fn of_next_box(hit: &ModelHit, brand: &str, keys: &Keys) -> bool {
    other_kind(hit, brand) || other_galaxy(hit, keys).is_some()
}

/// 상자에 기종이 안 적혀 있으면(자가유통 `CT85M` · 아이폰) 앱이 그 상자에서 읽은 모델 이름(`read`)과 다른 기종의 모델인지. 못 알아듣는 이름이면
/// 아니에요.
pub fn other_read(hit: &ModelHit, keys: &Keys, read: Option<&str>) -> bool {
    let read = read.filter(|_| galaxy_on(keys).is_none());
    let model = || Row::of(&hit.model_name, hit.pet_name.as_deref(), None);
    read.is_some_and(|name| Row::of(name, None, None).other_phone(&model()))
}

/// 상품 바코드가 같은 두 상자에 적힌 코드와 라벨이 같은 상품이라고 하는지. 둘 다 읽혔을 때만 견주고, 알 수 없으면 없어요. 이통사 코드(`SMA175AA`)와 자가유통
/// 코드(`CT85M`)는 말이 달라서 못 견주고, 두 색이 같이 쓰는 코드도 있어서 코드가 같은 것만으로는 몰라요.
pub fn same_goods(a: &Keys, b: &Keys) -> Option<bool> {
    let code = |keys: &Keys| key_of(keys.code?);
    if code(a).zip(code(b)).is_some_and(|(a, b)| a.len() == b.len() && a != b) {
        return Some(false);
    }
    let label = |keys: &Keys| label_goods(&key_of(keys.label_key?)?);
    label(a).zip(label(b)).map(|(a, b)| a == b)
}

/// 라벨 열쇠에서 어느 상품인지 말하는 자리: 갤럭시 `SM-A175NZKA`는 기종 `A175`와 색 · 용량 `ZKA`, 아이폰 부품 번호 `MG8J4KH/A`는 앞의 다섯 자. 글씨를 읽은 것이라 같은
/// 상품도 나머지 글자는 다르게 읽힐 수 있어요. 색과 용량까지 읽히지 않았거나 둘 다 아닌 글이면 없어요.
fn label_goods(key: &str) -> Option<String> {
    if let Some(g) = galaxy_code(key).filter(|g| g.sku) {
        let sku = key.strip_prefix("SM").unwrap_or(key);
        return sku.get(5..8).map(|tail| format!("{}{tail}", g.four));
    }
    let part = key.len() == 8 && key.ends_with('A') && !key.starts_with("SM");
    key.get(..5).filter(|_| part).map(str::to_string)
}

/// 두 모델이 서로 다른 기종인지. 색 · 용량 · 폰클 이름만 다르면 아니고, 하나라도 기종을 모르면 아니에요.
pub fn other_phone(a: &ModelHit, b: &ModelHit) -> bool {
    let row = |m: &ModelHit| Row::of(&m.model_name, m.pet_name.as_deref(), None);
    row(a).other_phone(&row(b))
}

/// 폰클 이름만 다른 같은 폰의 같은 색인지. 이름은 거래처마다 달라서, 바코드를 다른 거래처의 이름으로 기억하고 있을 수 있어요.
pub fn same_but_name(a: &ModelHit, b: &ModelHit) -> bool {
    let row = |m: &ModelHit| Row::of(&m.model_name, m.pet_name.as_deref(), m.capacity.as_deref());
    let shade = |m: &ModelHit| Shade::of(m.model_id, &m.colour);
    row(a).same_phone(&row(b)) && shade(a).same_colour(&shade(b))
}

fn settled(hit: ModelHit) -> Found {
    Found {
        how: Some(hit.matched_kind),
        model: Some(hit),
        ..Found::default()
    }
}

/// 거래처가 늘 넣던 이름으로 정했어요. 후보는 같은 폰 · 같은 색의 다른 이름들이에요.
fn by_supplier(table: &Table, model_id: i64, names: &[usize]) -> Found {
    let Some((row, shade)) = table.shade(model_id) else {
        return Found::default();
    };
    let others = names.iter().map(|i| &table.rows[*i]);
    let others = others.filter(|other| other.model_name != row.model_name);
    let same = |other: &Row| Some(other.hit(other.shade_like(shade)?, "model_id"));
    let mut found = settled(row.hit(shade, "supplier"));
    found.candidates = others.filter_map(same).take(CANDIDATES_MAX).collect();
    found.by_supplier = true;
    found
}

/// 못 정했어요: `first`를 앞에 두고 후보를 줘요. 앞에 둘 이름(`lead`)이 있으면, 글이나 앞의 폰이 말하는 색 먼저, 그 색 안에서 그 이름
/// 먼저예요: 민트라고 적었는데 늘 들어오던 이름의 블랙이 앞에 있으면 잘못 누르기 쉬워요.
/// 글의 이름과 상관없이 최근에 들어온 모델은 `matched_kind`가 `apart`예요.
fn ask_which(table: &Table, first: Vec<i64>, reading: &Reading) -> Found {
    let mut rest: Vec<i64> = reading.hints.iter().chain(&reading.candidates).copied().collect();
    if reading.lead.is_some() {
        let shade = |id: &i64| table.shade(*id).map(|(_, shade)| shade);
        let told: Vec<&Shade> = reading.exact.iter().chain(&reading.hints).filter_map(shade).collect();
        rest.sort_by_key(|id| {
            let said = shade(id).is_some_and(|shade| told.iter().any(|one| one.same_colour(shade)));
            (!said, table.row_of(*id) != reading.lead)
        });
    }
    let mut seen = HashSet::new();
    // 그 글로 온 폰의 모델이거나, 후보에 두 번 있으면(표의 이름이 말한 것) 글과 상관있어요
    let told = |id: &i64| {
        let twice = reading.candidates.iter().filter(|had| *had == id).count() > 1;
        twice || first.contains(id) || reading.hints.contains(id)
    };
    let kind = |id: &i64| match reading.apart.contains(id) && !told(id) {
        true => "apart",
        false => "model_id",
    };
    Found {
        candidates: first
            .iter()
            .chain(&rest)
            .filter(|id| seen.insert(**id))
            .filter_map(|id| Some((table.shade(*id)?, kind(id))))
            .map(|((row, shade), kind)| row.hit(shade, kind))
            .take(CANDIDATES_MAX)
            .collect(),
        suggest: reading.suggest.clone().filter(|_| first.is_empty()),
        ..Found::default()
    }
}

/// 사람이 골라 준 글(`model_texts`)의 모델과 그 줄의 바뀜 번호. 지워진 모델에 붙은 글은 없는 것과 같아요.
fn remembered(conn: &Connection, text: &str) -> rusqlite::Result<Option<(ModelHit, i64)>> {
    let Some(key) = key_of(text) else {
        return Ok(None);
    };
    let found: Option<(i64, i64)> = conn
        .query_row(
            "SELECT model_id, chg FROM model_texts WHERE key = ?1 AND deleted = 0",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match found {
        Some((id, chg)) => Ok(models::by_id(conn, id)?.map(|hit| (hit, chg))),
        None => Ok(None),
    }
}

/// 기록의 `name_how`가 이것이면 사람이 고른 모델이에요.
pub const BY_HAND: &str = "hand";

/// 그 폰의 모델을 마지막으로 어떻게 정했나(`Found::how`이거나 `hand`: 사람이 골랐거나, 적기 전의 기록이라 몰라요)와 그때의 바뀜 번호.
pub fn named_by(conn: &Connection, unit_id: i64) -> rusqlite::Result<(String, i64)> {
    let mut st = conn.prepare_cached(
        "SELECT COALESCE(json_extract(data, '$.name_how'), ?2), chg FROM events
         WHERE unit_id = ?1 AND kind IN ('batch_registered', 'stock_imported', 'model_bound')
         ORDER BY event_id DESC LIMIT 1",
    )?;
    let last = st.query_row(params![unit_id, BY_HAND], |r| Ok((r.get(0)?, r.get(1)?)));
    Ok(last.optional()?.unwrap_or_else(|| (BY_HAND.to_string(), i64::MAX)))
}

/// 90일 안에 들어온 폰 한 대.
struct Came {
    unit_id: i64,
    model_id: i64,
    supplier: Option<i64>,
    /// 한 번이라도 [확인]한 폰인지.
    confirmed: bool,
}

/// `since` 뒤에 들어온 폰 가운데 `which`가 맞는 것들(새 것부터 200대만 봐요).
fn recent_of(
    conn: &Connection,
    which: &str,
    key: &str,
    since: i64,
) -> rusqlite::Result<Vec<Came>> {
    let mut st = conn.prepare(&format!(
        "SELECT u.unit_id, u.model_id, b.supplier_id, u.confirmed_at IS NOT NULL
         FROM units u JOIN batches b ON b.batch_id = u.batch_id
         WHERE {which} AND u.model_id IS NOT NULL AND u.test = 0 AND u.deleted = 0
           AND u.state <> 'rejected' AND b.received_at >= ?2
         ORDER BY u.unit_id DESC LIMIT 200"
    ))?;
    let rows = st.query_map(params![key, since], |r| {
        Ok(Came {
            unit_id: r.get(0)?,
            model_id: r.get(1)?,
            supplier: r.get(2)?,
            confirmed: r.get(3)?,
        })
    })?;
    rows.collect()
}
