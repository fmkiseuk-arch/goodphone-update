//! 계획 3b Task 9: 사장님 안내서(`inventory/docs/1단계-설치-안내.md`)의 절 차례·꼭 들어갈 말·터미널 말 없음·지어낸
//! 주소만, 개발자 메모(`inventory/server/README.md`), 출퇴근 안내서의 설치 화면 단계 번호.

use std::fs;

const GUIDE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/1단계-설치-안내.md");
const README: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/README.md");
const ATTENDANCE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../attendance/README.md");
const APP_GUIDE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/1단계-앱-안내.md");
const SALES1: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/판매1-안내.md");
const SALES2: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/판매2-안내.md");
const SALES3: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/판매3-안내.md");
const SALES4: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/판매4-안내.md");
const STAGE2_GUIDE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/2단계-안내.md");
const APP_CONF: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../app/src-tauri/tauri.conf.json"
);
const SPEC_DESIGN: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../docs/superpowers/specs/2026-12-02-inventory-design.md"
);
const SPEC_STAGE1: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md"
);
const SPEC_STAGE2_CONTRACTS: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../docs/superpowers/specs/2026-12-15-inventory-stage2-contracts.md"
);

/// 파일의 글. 윈도우에서 받은 파일은 줄 끝이 달라서(CRLF), 두 줄에 걸친 글을 찾을 수 있게 하나로 맞춰요.
fn read(path: &str) -> String {
    fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}")).replace("\r\n", "\n")
}

/// `[0-9a-f]{64}`(씨앗·열쇠 꼴)가 있는지.
fn has_hex64(text: &str) -> bool {
    let mut run = 0;
    for b in text.bytes() {
        if b.is_ascii_digit() || (b'a'..=b'f').contains(&b) {
            run += 1;
            if run >= 64 {
                return true;
            }
        } else {
            run = 0;
        }
    }
    false
}

/// 안내서에서 예시로 써도 되는 전화번호 하나(지어낸 값). 전화번호 꼴은 이것만 나와요.
const SAMPLE_PHONE: &str = "010-1111-2222";
/// 숫자 묶음(전화·주민번호·긴 숫자 꼴) 가운데 써도 되는 것. 묶음 글 전체가 이 가운데 하나와 같아야 지나가요
/// (꼭 필요한 지어낸 값만 넣어요. 예: 지어낸 접수번호 예).
const NUMBER_OK: &[&str] = &[SAMPLE_PHONE];
/// 25자 이상인 영문·숫자 덩어리 가운데 써도 되는 것. 지금은 없어요(꼭 필요한 지어낸 값만 넣어요).
const LONG_TOKEN_OK: &[&str] = &[];
const LOOKS_LONG_NUMBER: &str = "9자리 이상 숫자(전화·주민번호·계좌 꼴)";
const LOOKS_RRN: &str = "주민번호 꼴(6자리-7자리)";
const LOOKS_PHONE: &str = "전화번호 꼴(예시 번호가 아님)";
const LOOKS_LONG_TOKEN: &str = "25자 이상 영문·숫자 덩어리(시트 주소·열쇠 꼴)";

/// `at`부터 이어지는 숫자 덩이의 끝.
fn digits_end(b: &[u8], mut at: usize) -> usize {
    while at < b.len() && b[at].is_ascii_digit() {
        at += 1;
    }
    at
}

/// 전화번호를 하이픈 말고 빈칸·점·괄호로 끊어 적은 꼴이 `start`에서 시작하면 그 끝을 돌려줘요: `0`으로 시작하는
/// 2~3자리, 3~4자리, 4자리가 이음 하나씩(`-`, 빈칸, `.`, `)`, `) `)으로 이어진 것이에요. 날짜·판 번호·시각의 끝
/// 덩이(바로 앞이 숫자와 `-`·`.`·`/`·`:`)에서는 시작하지 않아요.
fn loose_phone_end(b: &[u8], start: usize) -> Option<usize> {
    let tail = start >= 2
        && b[start - 2].is_ascii_digit()
        && matches!(b[start - 1], b'-' | b'.' | b'/' | b':');
    if b[start] != b'0' || tail {
        return None;
    }
    let mut at = start;
    for (i, lens) in [[2, 3], [3, 4], [4, 4]].iter().enumerate() {
        if i > 0 {
            at += match &b[at..] {
                [b')', b' ', ..] => 2,
                [b'-' | b' ' | b'.' | b')', ..] => 1,
                _ => return None,
            };
        }
        let end = digits_end(b, at);
        if !lens.contains(&(end - at)) {
            return None;
        }
        at = end;
    }
    Some(at)
}

/// 진짜 값처럼 보이는 것을 찾아 `(줄 번호, 무엇)`으로 돌려줘요. 값 자체는 돌려주지 않아요(시험 기록에 남지 않게).
/// - 숫자 묶음(숫자들이 하이픈 하나씩으로 이어진 것. 하이픈이 없으면 숫자 한 줄)을 하나로 봐요.
///   - 6자리-7자리는 주민번호 꼴, 2~3자리-3~4자리-4자리는 전화번호 꼴이에요.
///   - 그 밖에는 숫자를 모두 세어 9자리 이상이면 긴 숫자예요(계좌처럼 하이픈으로 끊어 적어도 같아요).
///   - 여기까지 안 걸렸으면 끊어 적은 꼴도 봐요: 빈칸·점·괄호로 끊은 전화번호(`loose_phone_end`), 6자리 빈칸 7자리.
///   - 묶음 글 전체가 `NUMBER_OK`의 값과 같으면 괜찮아요(평소에는 `SAMPLE_PHONE` 하나).
/// - 영문·숫자·`_`·`-`가 25자 이상 이어지고 영문이 하나라도 든 덩어리(`LONG_TOKEN_OK`만 괜찮아요).
fn real_looking(text: &str) -> Vec<(usize, &'static str)> {
    real_looking_with(text, NUMBER_OK)
}

/// `real_looking`과 같고, 숫자 묶음 통과 목록만 받아서 써요(목록이 듣는지 시험에서 보려고요).
fn real_looking_with(text: &str, number_ok: &[&str]) -> Vec<(usize, &'static str)> {
    let mut out = Vec::new();
    for (i, line) in text.lines().enumerate() {
        let b = line.as_bytes();
        let mut at = 0;
        while at < b.len() {
            if !b[at].is_ascii_digit() {
                at += 1;
                continue;
            }
            // 숫자 묶음 하나: 묶음 속 숫자 덩이들의 길이를 모아요.
            let start = at;
            let mut lens: Vec<usize> = Vec::new();
            loop {
                let from = at;
                while at < b.len() && b[at].is_ascii_digit() {
                    at += 1;
                }
                lens.push(at - from);
                if at + 1 < b.len() && b[at] == b'-' && b[at + 1].is_ascii_digit() {
                    at += 1;
                } else {
                    break;
                }
            }
            let mut kind = match lens.as_slice() {
                [6, 7] => Some(LOOKS_RRN),
                [2 | 3, 3 | 4, 4] => Some(LOOKS_PHONE),
                _ => (lens.iter().sum::<usize>() >= 9).then_some(LOOKS_LONG_NUMBER),
            };
            if kind.is_none() {
                // 끊어 적은 꼴: 맞으면 묶음을 그 끝까지로 넓혀요.
                if let Some(end) = loose_phone_end(b, start) {
                    kind = Some(LOOKS_PHONE);
                    at = end;
                } else if lens == [6] && b.get(at) == Some(&b' ') && digits_end(b, at + 1) == at + 8
                {
                    kind = Some(LOOKS_RRN);
                    at += 8;
                }
            }
            out.extend(
                kind.filter(|_| !number_ok.contains(&&line[start..at]))
                    .map(|k| (i + 1, k)),
            );
        }
        for token in line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-')) {
            if token.len() >= 25
                && token.bytes().any(|c| c.is_ascii_alphabetic())
                && !LONG_TOKEN_OK.contains(&token)
            {
                out.push((i + 1, LOOKS_LONG_TOKEN));
            }
        }
    }
    out
}

/// `dir` 아래(안쪽 폴더까지)의 `.md` 파일들.
fn md_files(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    for entry in fs::read_dir(dir).unwrap_or_else(|e| panic!("{}: {e}", dir.display())) {
        let path = entry.unwrap().path();
        if path.is_dir() {
            md_files(&path, out);
        } else if path.extension().is_some_and(|x| x == "md") {
            out.push(path);
        }
    }
}

/// `https?://[^\s)\]`'"]+`로 찾은 주소들.
fn urls(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(at) = ["http://", "https://"]
        .iter()
        .filter_map(|p| rest.find(p))
        .min()
    {
        let tail = &rest[at..];
        let end = tail
            .find(|c: char| c.is_whitespace() || matches!(c, ')' | ']' | '`' | '\'' | '"'))
            .unwrap_or(tail.len());
        out.push(tail[..end].to_string());
        rest = &tail[end.max(1)..];
    }
    out
}

/// 주소의 호스트(포트·경로 뺌).
fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let rest = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    rest.split(':').next().unwrap_or(rest)
}

#[test]
fn guide_has_sections_in_order() {
    let text = read(GUIDE);
    let heads: Vec<&str> = text
        .lines()
        .filter(|l| l.starts_with("# ") || l.starts_with("## "))
        .collect();
    assert_eq!(
        heads,
        [
            "# 굳폰 재고 서버 설치 안내 (1단계)",
            "## 처음 설치 체크리스트 (이 순서대로)",
            "## 1. 업데이트 서명 열쇠 만들기 (처음 한 번)",
            "## 2. PC 준비",
            "## 3. 클라우드플레어 연결",
            "## 4. 프로그램 깔기",
            "## V3·알약을 쓰면",
            "## 5. 설치 화면",
            "## 6. 설치하는 날 확인 (이 순서대로)",
            "## 되살리기 연습 (1단계 끝 확인)",
            "## 평소에는",
            "## 문제 해결",
            "## 지우기",
        ]
    );
}

#[test]
fn guide_has_must_phrases() {
    let text = read(GUIDE);
    for phrase in [
        "차단 해제",
        "관리자 권한으로 실행",
        "127.0.0.1:47181",
        "127.0.0.1:47180",
        "큰 조각 시험",
        "08:00~02:00",
        "AC 전원 복구",
        "스마트 앱 컨트롤",
        "PC 옮기기",
        "지우기.cmd",
        "YOUKEY",
        "재고 서버 업데이트",
        "재고 백업",
        "keygen.html",
        "25H2",
        "데스크톱",
        "카카오톡",
        "V3",
        "알약",
        "이 PC를 재고 서버로",
        "키 만들기",
        "출퇴근 쪽 준비",
        "받은 백업으로 되살리기",
        "연결이 둘",
        "2단계-안내.md",
    ] {
        assert!(text.contains(phrase), "{phrase}");
    }
    assert!(
        text.contains("../../attendance/README.md"),
        "출퇴근 안내서 링크"
    );
}

#[test]
fn guide_has_no_terminal() {
    let text = read(GUIDE);
    for bad in ["cargo", "터미널", "명령 프롬프트", "update_key"] {
        assert!(!text.contains(bad), "{bad}");
    }
    assert!(!text.to_ascii_lowercase().contains("powershell"));
}

#[test]
fn guide_has_only_fake_hosts() {
    let text = read(GUIDE);
    let found = urls(&text);
    assert!(!found.is_empty());
    for url in &found {
        assert!(
            ["127.0.0.1", "inv.example.com", "example.com"].contains(&host(url)),
            "{url}"
        );
    }
    // 15자리 넘는 숫자(토큰·계정 번호 꼴)가 없어요.
    let mut run = 0;
    for c in text.chars() {
        run = if c.is_ascii_digit() { run + 1 } else { 0 };
        assert!(run < 15, "15자리 넘는 숫자");
    }
    // 연결 정보 한 줄(`#gpinv1.<키>`) 꼴이 없어요.
    for (at, _) in text.match_indices("gpinv1.") {
        let next = text[at + "gpinv1.".len()..].chars().next();
        assert!(
            !next.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'),
            "연결 정보 한 줄 꼴"
        );
    }
    assert!(!has_hex64(&text));
    assert!(has_hex64(&"a".repeat(64)), "검사 자체");
}

#[test]
fn readme_has_dev_notes() {
    let text = read(README);
    for phrase in [
        "## 개발자 메모",
        "../docs/1단계-설치-안내.md",
        "keygen.html",
        "from_seed_and_public_key",
        "update_key.hex",
        "Google Drive 커넥터",
        "GP_REQUIRE_NODE",
        "fake_cloudflared",
    ] {
        assert!(text.contains(phrase), "{phrase}");
    }
    assert!(!has_hex64(&text));
}

#[test]
fn attendance_readme_step_number() {
    let text = read(ATTENDANCE);
    assert!(text.contains("③의 **[밖에서 닿는지 확인]**"));
    assert!(!text.contains("⑤의 '밖에서 열어 보기'"));
}

#[test]
fn guide_restore_copy_path() {
    // 마지막 검토 I4: 관리자 창에는 보통 탐색기에서 끌어다 놓을 수 없어요(UIPI). 경로를 복사해 붙여 넣어요.
    let text = read(GUIDE);
    assert!(text.contains("경로로 복사"));
    assert!(text.contains("Ctrl+V"));
    assert!(!text.contains("끌어다 놓"));
}

#[test]
fn guide_reinstall_newest_zip() {
    // 마지막 검토 I5: 지운 뒤 다시 설치하려면 드라이브의 가장 새 zip이 있어야 해요(옛 zip은 더 새 데이터를 못 열어요).
    let text = read(GUIDE);
    let at = text.find("## 지우기").expect("지우기 절");
    let part = &text[at..];
    assert!(!part.contains("다시 설치하면 그대로 이어져요"), "{part}");
    assert!(part.contains("가장 새 zip"), "{part}");
    assert!(part.contains("재고 서버 업데이트"), "{part}");
}

/// `head` 줄 다음부터 다음 `## ` 절 앞까지.
fn section<'a>(text: &'a str, head: &str) -> &'a str {
    let at = text.find(head).unwrap_or_else(|| panic!("{head}"));
    let rest = &text[at + head.len()..];
    &rest[..rest.find("\n## ").unwrap_or(rest.len())]
}

#[test]
fn guide_hostname_before_screen() {
    // 마지막 검토 I6: 공개 주소(3절 4번)를 설치 화면(5절)의 [밖에서 닿는지 확인]보다 먼저 해요. 3절 3번이 4절로 보내고,
    // 4절 끝이 3절 4번으로 돌려보내요. 누르는 길은 설계 11-2 그대로예요.
    let text = read(GUIDE);
    assert!(text.contains("Routes → Add route → Published application"));
    let three = section(&text, "## 3. 클라우드플레어 연결");
    assert!(three.contains("Published application"), "{three}");
    let four = section(&text, "## 4. 프로그램 깔기");
    let back = four.find("3절 4번").expect("4절이 3절 4번으로 돌려보내요");
    let on = four.find("5절").expect("4절 다음은 5절");
    assert!(back < on, "4절이 3절 4번보다 5절을 먼저 말해요: {four}");
    let list = section(&text, "## 처음 설치 체크리스트 (이 순서대로)");
    let p4 = list.find("(4절)").expect("4절");
    let p34 = list.find("3절 4번").expect("체크리스트의 3절 4번");
    let p5 = list.find("(5절)").expect("5절");
    assert!(p4 < p34 && p34 < p5, "{list}");
}

/// 코드(설치 프로그램·설치 화면)에 그 글이 정말 있는지. 안내서가 화면 글을 그대로 옮겼는지 볼 때 써요.
fn code_has(file: &str, words: &str) -> bool {
    let path = format!("{}/src/{file}", env!("CARGO_MANIFEST_DIR"));
    read(&path).contains(words)
}

#[test]
fn guide_install_day_review() {
    // 설치 전날 점검(12-14): 비밀 값이 사진에 찍히는 길을 막고, 바뀐 클라우드플레어 화면과
    // 검은 창·설치 화면에 실제로 나오는 글을 안내서에 적어요.
    let text = read(GUIDE);

    // 비밀 값이 보이는 화면은 사진을 찍지 않아요(3절 설치 명령 화면, 4절 검은 창).
    let three = section(&text, "## 3. 클라우드플레어 연결");
    let four = section(&text, "## 4. 프로그램 깔기");
    assert!(three.contains("사진을 찍지 않아요"), "{three}");
    assert!(four.contains("사진을 찍지 않아요"), "{four}");
    let top = &text[..text.find("## 처음 설치 체크리스트").expect("체크리스트")];
    assert!(top.contains("사진을 찍지 않아요"), "{top}");

    // 클라우드플레어: 지금 화면 이름(Service URL 한 칸, Bot traffic 필터, Analytics의 Events 탭, Add a replica).
    for words in [
        "Service URL",
        "`http://127.0.0.1:47180`",
        "Bot traffic",
        "Add a replica",
        "Configuration Rule",
        "Bypass cache",
        "Hostname",
    ] {
        assert!(three.contains(words), "{words}");
    }
    assert!(text.contains("**Security → Analytics**의 **Events** 탭"));
    assert!(!text.contains("**Security → Events**"));

    // 2절: 홈 에디션의 장치 암호화, 복구 키, BIOS 들어가는 길, 오전/오후를 헷갈리지 않는 사용 시간.
    let two = section(&text, "## 2. PC 준비");
    for words in [
        "장치 암호화",
        "aka.ms/myrecoverykey",
        "UEFI 펌웨어 설정",
        "오전 2:00",
        "Windows 보안",
        "26H1",
    ] {
        assert!(two.contains(words), "{words}");
    }

    // 4절: 압축은 '모두 압축 풀기'로, 검은 창 줄의 뜻, 설치 화면이 안 열릴 때.
    for words in [
        "모두 압축 풀기",
        "(건너뜀)",
        "연결 프로그램 서비스 등록",
        "설치를 마치지 못했어요",
        "http://127.0.0.1:47181",
    ] {
        assert!(four.contains(words), "{words}");
    }
    let done = "다 됐어요. 설치 화면을 ⑤까지";
    assert!(four.contains(done) && code_has("install/mod.rs", done));
    let no_tunnel = "아직 끝이 아니에요";
    assert!(four.contains(no_tunnel) && code_has("install/mod.rs", no_tunnel));

    // 5절: 설치 화면에 나오는 글을 코드와 똑같이 적어요.
    let five = section(&text, "## 5. 설치 화면");
    for words in [
        "연결 정보가 맞아요. 아직 이 PC는 재고 서버가 아니에요. ②로 가요.",
        "이 PC가 재고 서버가 됐어요.",
        "설치를 마쳤어요. 첫 백업을 하는 중이에요.",
        "설치를 마쳤어요. 바쁜 때라 첫 백업은 조금 뒤에 해요.",
    ] {
        assert!(five.contains(words), "{words}");
        assert!(code_has("setup/setup.js", words), "코드에 없는 글: {words}");
    }
    assert!(five.contains("밖에서 열려요") && code_has("setup/setup.js", "밖에서 열려요("));
    // 점검 OPS-11: [끝내기] 뒤에는 화면이 첫 백업 결과를 저절로 따라가요. 새로 고침(F5)을 시키지 않아요.
    let end = &five[five.find("⑤ **끝내기**").expect("⑤ 끝내기")..];
    assert!(!end.contains("F5"), "{end}");
    assert!(end.contains("저절로 바뀌어요"), "{end}");
    assert!(end.contains("'마지막 전체 백업: … 성공'"), "{end}");

    // 6절: pc_down은 보통 20~40분 뒤에 와요. 사용 시간은 [서버 상태]에 없어요. 백업 파일 이름은 두 안내서가 같아요.
    let six = section(&text, "## 6. 설치하는 날 확인 (이 순서대로)");
    assert!(six.contains("보통 20~40분"), "{six}");
    assert!(
        six.contains("manifest.json") && six.contains("상태.json"),
        "{six}"
    );
    assert!(!six.contains("사용 시간이 맞아요"), "{six}");

    // 문제 해결: 검은 창과 설치 화면의 오류 글, 0.1.0에서 연결 키를 바꾸면 안 되는 까닭.
    let help = section(&text, "## 문제 해결");
    for (words, file) in [
        ("모양이 달라요", "install/run.rs"),
        (
            "클라우드플레어 설치 파일(cloudflared)을 먼저 깔아요",
            "install/mod.rs",
        ),
        ("연결 프로그램(cloudflared)이 아직 없어요", "install/mod.rs"),
    ] {
        assert!(help.contains(words), "{words}");
        assert!(code_has(file, words), "코드에 없는 글: {words}");
    }
    // 최종 점검 TEXT-5: 설치 화면이 이제 무엇이 틀렸는지 말해요. 표의 줄도 그 글로 찾아요.
    for (words, file) in [
        ("연결 정보 한 줄이 맞지 않아요", "setup/steps.rs"),
        ("관리자 비밀번호를 넣어 주세요", "setup/mod.rs"),
    ] {
        help_row(&text, words);
        assert!(code_has(file, words), "코드에 없는 글: {words}");
    }
    // 점검 DOOR-1 · OPS-5 · MDOCSA-3: 연결 키를 바꾸는 진짜 순서(설치.cmd 메뉴 2로 설치 화면을 먼저 열어 둠 → 새 키 →
    // ①에 새 한 줄 → [연결 확인]). 새 키를 먼저 누르면 서버 PC에 갈 때까지 모든 매장이 끊겨요. 설치를 마친 뒤에도 ①이
    // 보여야 이 순서가 돼요.
    let row = help_row(&text, "연결 키를 바꿔야 해요");
    for words in [
        "[새 키 만들기]",
        "`설치.cmd`",
        "메뉴 **2**",
        "연결 다시 하기",
        "[연결 정보 보기]",
        "**[연결 확인]**",
        "연결됐어요. 이 PC가 재고 서버예요.",
    ] {
        assert!(row.contains(words), "{words}: {row}");
    }
    assert!(!row.contains("고친 판이 나온 뒤에"), "{row}");
    assert!(!row.contains("개발자에게 먼저 알려요"), "{row}");
    assert!(
        row.contains("0.7.5까지"),
        "옛 판은 먼저 업데이트해야 해요: {row}"
    );
    let new_key = row.find("[새 키 만들기]").expect(row);
    let menu2 = row.find("메뉴 **2**").expect(row);
    let check = row.find("**[연결 확인]**").expect(row);
    assert!(menu2 < new_key && new_key < check, "{row}");
    assert!(row.contains("연결이 바로 끊겨요"), "{row}");
    // 3차 점검 A10-docs-5: 직원도 쓰는 서버 PC에서 출퇴근 사장님 화면을 열었으니, 새 한 줄을 화면·클립보드에서 지우고
    // [이 폰에서 로그아웃] 뒤 탭을 닫아요([연결 확인] 뒤에 해요).
    for words in ["**[오늘]** 탭", "클립보드", "**[이 폰에서 로그아웃]**"] {
        assert!(row.contains(words), "{words}: {row}");
        assert!(check < row.find(words).unwrap(), "{words}: {row}");
    }
    assert!(code_has(
        "setup/setup.js",
        "연결됐어요. 이 PC가 재고 서버예요."
    ));
    assert!(code_has("install/run.rs", "연결 다시 하기"));
    assert!(code_has("setup/setup.js", "show(\"connect-box\", inside);"));
    assert!(!code_has(
        "setup/setup.js",
        "show(\"connect-box\", inside && !setupDone)"
    ));
    // 출퇴근 안내서도 같은 순서를 적어요(개발자를 기다리라고 하지 않아요).
    let door = read(ATTENDANCE);
    let step = door
        .lines()
        .find(|l| l.contains("[새 키 만들기]는 한 줄이 새어 나갔을 때만 눌러요"))
        .expect("출퇴근 안내서 4번");
    for words in ["`설치.cmd`", "메뉴 **2**", "연결 다시 하기", "[연결 확인]"] {
        assert!(step.contains(words), "{words}: {step}");
    }
    // '새어 나갔을 때만' 뒤의 할 일도 메뉴 2 → [새 키 만들기] → [연결 확인] 차례예요(점검 MDOCSA-3).
    let todo = &step[step.find("새어 나갔을 때만 눌러요").expect(step)..];
    let new_key = todo.find("[새 키 만들기]").expect(todo);
    let menu2 = todo.find("메뉴 **2**").expect(todo);
    let check = todo.find("[연결 확인]").expect(todo);
    assert!(menu2 < new_key && new_key < check, "{todo}");
    assert!(!step.contains("개발자에게 먼저 알려요"), "{step}");
    assert!(step.contains("0.7.5까지"), "{step}");
}

/// 문제 해결 표에서 '보이는 것' 칸에 `what`이 든 줄.
fn help_row<'a>(text: &'a str, what: &str) -> &'a str {
    row_in(section(text, "## 문제 해결"), what)
}

/// 어느 절의 표든 첫 칸에 `what`이 든 줄.
fn row_in<'a>(part: &'a str, what: &str) -> &'a str {
    part.lines()
        .find(|l| {
            l.starts_with('|')
                && l.split('|')
                    .nth(1)
                    .is_some_and(|first| first.contains(what))
        })
        .unwrap_or_else(|| panic!("표에 '{what}' 줄이 없어요"))
}

#[test]
fn guide_install_day_review_second_pass() {
    // 새 눈 확인(12-14): 한 줄이 화면에 남지 않게, 처음 설치 때 ②에서 누를 것, 검은 창 맨 아래 줄, 관리자 로그아웃.
    let text = read(GUIDE);
    let five = section(&text, "## 5. 설치 화면");
    // 출퇴근 사장님 화면의 한 줄 칸은 다른 탭으로 가야 지워져요(화면 안 [새로고침] 단추로는 안 지워져요).
    assert!(five.contains("**[오늘]** 탭"), "{five}");
    // ②에는 [백업에서 되살리기]와 관리자 비밀번호 칸도 같이 보여요. 처음 설치 때는 [새로 시작]만 눌러요.
    assert!(five.contains("처음 설치 때는 누르지 않아요"), "{five}");
    assert!(code_has("setup/setup.js", "\"새로 시작\""));
    // 설치.cmd는 끝에 pause가 있어서 맨 아래 줄은 윈도우의 '계속하려면 아무 키나 누르십시오'예요.
    let four = section(&text, "## 4. 프로그램 깔기");
    assert!(four.contains("계속하려면 아무 키나 누르십시오"), "{four}");
    let cmd = std::fs::read_to_string(format!("{}/dist/설치.cmd", env!("CARGO_MANIFEST_DIR")))
        .expect("설치.cmd");
    assert!(cmd.contains("pause"));
    // zip은 C:\gp-setup에 둬요(PC 클로드 확인이 이 폴더를 봐요).
    assert!(!four.contains("(보기: `C:\\gp-setup`)"), "{four}");
    // 서버 PC는 직원도 써요. 설치를 마치면 PC 화면에서 [로그아웃]을 눌러요.
    assert!(text.contains("**[로그아웃]**"));
    let pc = std::fs::read_to_string(format!("{}/pc/app.js", env!("CARGO_MANIFEST_DIR")))
        .expect("pc/app.js");
    assert!(pc.contains("'로그아웃'"));
}

/// 윈도우 CI는 파일을 CRLF로 받아요: 여러 줄 글(`\n`)도 같게 찾도록 줄 끝을 `\n`으로 맞춰 읽어요.
fn pc_has(words: &str) -> bool {
    let dir = format!("{}/pc", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_dir(&dir)
        .expect("pc 폴더")
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "js"))
        .any(|e| {
            std::fs::read_to_string(e.path())
                .unwrap_or_default()
                .replace("\r\n", "\n")
                .contains(words)
        })
}

/// 저장소의 다른 곳(재고 앱 · 폰 플러그인 · 출퇴근)에 그 글이 정말 있는지. 길은 저장소 맨 위부터예요.
fn repo_has(path: &str, words: &str) -> bool {
    read(&format!("{}/../../{path}", env!("CARGO_MANIFEST_DIR"))).replace("\r\n", "\n").contains(words)
}

/// 안내서에 없는 글을 모아요. 한 번 돌려서 다 보이게 끝에 `done`으로 한꺼번에 떨어뜨려요.
#[derive(Default)]
struct Missing(Vec<String>);

impl Missing {
    /// `part`(안내서의 한 줄 · 한 절)에 `words`가 다 있어야 해요.
    fn want(&mut self, id: &str, part: &str, words: &[&str]) {
        for w in words {
            if !part.contains(w) {
                self.0.push(format!("{id}: {w}"));
            }
        }
    }

    /// `ok`가 아니면 적어요(차례 · 없어야 할 글).
    fn hold(&mut self, id: &str, ok: bool, what: &str) {
        if !ok {
            self.0.push(format!("{id}: {what}"));
        }
    }

    fn done(self) {
        assert!(self.0.is_empty(), "안내서가 지금 화면과 달라요:\n{}", self.0.join("\n"));
    }
}

/// `what`이 든 첫 줄. 없으면 빈 글(그 줄의 글이 모두 '없음'으로 모여요).
fn line_in<'a>(part: &'a str, what: &str) -> &'a str {
    part.lines().find(|l| l.contains(what)).unwrap_or("")
}

#[test]
fn guide_install_day_review_final_check() {
    // 마지막 네 방향 확인(12-14): 새 재고 서버는 거래처·모델 표가 비어 있어서 첫 묶음 [확인]이 막혀요.
    let text = read(GUIDE);
    let five = section(&text, "## 5. 설치 화면");
    assert!(five.contains("**[거래처]** 탭"), "{five}");
    assert!(five.contains("**[새 거래처]**"), "{five}");
    assert!(pc_has("label: '거래처'") && pc_has("'새 거래처'"));
    let six = section(&text, "## 6. 설치하는 날 확인 (이 순서대로)");
    for words in [
        "거래처를 골라 주세요",
        "모델 이름을 붙여 주세요",
        "통신사 '모름'을 채워 주세요",
    ] {
        assert!(six.contains(words), "{words}");
        assert!(pc_has(words), "PC 화면에 없는 글: {words}");
    }
    for words in ["이름 붙이기", "새로 만들기", "만들고 붙이기"] {
        assert!(six.contains(words), "{words}");
        assert!(
            pc_has(&format!("'{words}'")),
            "PC 화면에 없는 단추: {words}"
        );
    }
    // V3·알약을 쓰면 검은 창의 (건너뜀)과 상관없이 예외를 넣어요.
    let four = section(&text, "## 4. 프로그램 깔기");
    assert!(four.contains("이 줄과 상관없이"), "{four}");
    // 탐색기는 확장자를 숨겨요. 크롬은 '의심스러운 파일 다운로드'로 받아요.
    assert!(four.contains("'설치'로 보여도 맞아요"), "{four}");
    assert!(four.contains("의심스러운 파일 다운로드"), "{four}");
    // ⑤ 뒤에 '하는 중'이 보일 수 있어요.
    assert!(five.contains("하는 중"), "{five}");
    assert!(code_has("setup/setup.js", "\"하는 중\""));
    // 클라우드플레어 지금 화면: Create a tunnel, 경로는 Subdomain·Domain 칸이에요.
    let three = section(&text, "## 3. 클라우드플레어 연결");
    assert!(three.contains("**Create a tunnel**"), "{three}");
    assert!(three.contains("**Subdomain**"), "{three}");
    assert!(!three.contains("Setup Environment"), "{three}");
    // 엣지도 비밀번호를 저장하자고 해요.
    let top = &text[..text.find("## 처음 설치 체크리스트").expect("체크리스트")];
    assert!(top.contains("엣지"), "{top}");
    // 출퇴근 사장님 화면은 탭을 닫기 전에 [이 폰에서 로그아웃]을 눌러요(닫은 탭 다시 열기로 열려요).
    assert!(text.contains("**[이 폰에서 로그아웃]**"));
    // ①에 다시 붙일 때는 칸을 먼저 비워요(남은 글과 합쳐지면 또 안 돼요).
    let help = section(&text, "## 문제 해결");
    assert!(help.contains("칸을 비운 뒤"), "{help}");
}

#[test]
fn guide_install_day_review_round3() {
    // 세 번째 확인(12-14): 시트는 [매장] 탭에서만 찍고, 거래처는 진짜 이름으로, 모델명은 폰클 모델명으로,
    // 첫 [확인] 뒤 '원가 대기'는 오류가 아니에요.
    let text = read(GUIDE);
    let top = &text[..text.find("## 처음 설치 체크리스트").expect("체크리스트")];
    // [직원] 탭에는 직원 비밀번호(재고 앱 비밀번호), [인사] 탭에는 개인 정보가 그대로 보여요.
    for words in ["**[직원]**", "**[인사]**", "**[매장]**"] {
        assert!(top.contains(words), "{words}: {top}");
    }
    let five = section(&text, "## 5. 설치 화면");
    assert!(five.contains("진짜 거래처 이름"), "{five}");
    assert!(five.contains("'없음'"), "{five}");
    assert!(pc_has("['', '없음']"), "기본 통신사 '없음'");
    let six = section(&text, "## 6. 설치하는 날 확인 (이 순서대로)");
    assert!(six.contains("폰클 모델명"), "{six}");
    assert!(six.contains("용량이 다르면 모델명도 달라요"), "{six}");
    assert!(six.contains("원가 대기"), "{six}");
    assert!(
        pc_has("원가 대기 ${r.cost_wait_count}대"),
        "첫 [확인] 뒤 글"
    );
    assert!(pc_has("이 모델의 원가 대기"), "[모델 표] 출고가로 채우기");
}

#[test]
fn guide_install_day_review_round4() {
    // 네 번째 확인(12-14): [새 거래처]만으로 앱 목록에 나와요([저장]은 기본 통신사를 고를 때만).
    // 첫 [확인]의 글은 4초만 떠요. [모델 표]는 그 줄의 [저장]을 눌러야 물어요.
    let text = read(GUIDE);
    let five = section(&text, "## 5. 설치 화면");
    assert!(five.contains("바로 앱의 거래처 목록에 나와요"), "{five}");
    assert!(code_has(
        "db/schema_v1.sql",
        "active          INTEGER NOT NULL DEFAULT 1"
    ));
    assert!(pc_has("'바뀐 것이 없어요'"));
    let six = section(&text, "## 6. 설치하는 날 확인 (이 순서대로)");
    assert!(six.contains("4초"), "{six}");
    assert!(pc_has("setTimeout(() => el.remove(), 4000)"));
    assert!(six.contains("**[최근 확인]**"), "{six}");
    assert!(pc_has("label: '최근 확인'"));
    assert!(six.contains("그 줄의 **[저장]**"), "{six}");
}

#[test]
fn guide_device_wait_box_refreshes() {
    // 화면 U1(12-17): [설정] 맨 위 '승인 기다림' 칸은 이 화면에 있는 동안 10초마다 저절로 새로 봐요.
    // 안내서도 그 칸에서 [승인]하라고 하고, 새로 고침(F5)을 시키지 않아요.
    let text = read(GUIDE);
    let five = section(&text, "## 5. 설치 화면");
    let line = five
        .lines()
        .find(|l| l.contains("**[설정]**") && l.contains("승인 기다림"))
        .expect("승인 기다림 줄");
    assert!(line.contains("10초"), "{line}");
    assert!(!line.contains("F5"), "{line}");
    assert!(pc_has("const WAIT_EVERY_MS = 10_000;"));
    assert!(pc_has("h('h2', {}, `승인 기다림 ${list.length}`)"));
}

#[test]
fn guide_checklist_has_supplier() {
    // 마지막 확인(12-14): 체크리스트에도 [거래처]가 있어야 첫 입고가 막히지 않아요(지시서 순서와 같아요).
    let text = read(GUIDE);
    let list = section(&text, "## 처음 설치 체크리스트 (이 순서대로)");
    let line = list
        .lines()
        .find(|l| l.contains("PC 화면 [설정]"))
        .expect("PC 화면 [설정] 줄");
    assert!(line.contains("[거래처]"), "{line}");
}

#[test]
fn guide_two_test_boxes() {
    // 여덟 번째 확인(12-14): 시험 박스가 둘이라 거래처가 다르면 둘 다 만들어요(비행기 모드에서는
    // 앱이 전에 받아 둔 목록만 보여요). 목록에 없는 거래처를 대신 고르지 않아요.
    let text = read(GUIDE);
    let five = section(&text, "## 5. 설치 화면");
    assert!(five.contains("둘 다 만들어요"), "{five}");
    let six = section(&text, "## 6. 설치하는 날 확인 (이 순서대로)");
    assert!(six.contains("목록에 없으면"), "{six}");
    assert!(six.contains("다른 거래처를 대신 고르지 않아요"), "{six}");
    assert!(pc_has("(목록에 없음)"));
}

#[test]
fn guide_antivirus_row_order() {
    // 아홉 번째 확인(12-14): 백신이 exe를 지웠으면 예외부터 넣고 다시 풀어요(거꾸로 하면 또 지워요).
    // 설치.cmd는 3절 3번까지 마친 뒤에만 실행해요(클라우드플레어 명령이 아직 없으면 멈춰요).
    let text = read(GUIDE);
    let row = text
        .lines()
        .find(|l| l.contains("내부 또는 외부 명령"))
        .expect("문제 해결 줄");
    let except = row.find("예외에 넣어요").expect(row);
    let unzip = row.find("다시 풀어요").expect(row);
    assert!(except < unzip, "{row}");
    assert!(row.contains("3절 3번까지"), "{row}");
}

#[test]
fn guide_antivirus_section_matches_row() {
    // 열 번째 확인(12-14): 'V3·알약을 쓰면' 절도 문제 해결 줄과 같은 차례여야 해요.
    // 처음 설치 전에는 메뉴 1이 없어요. 푼 폴더를 예외에 넣고, 지워졌으면 다시 풀어요.
    let text = read(GUIDE);
    let av = section(&text, "## V3·알약을 쓰면");
    assert!(av.contains("설치를 마친 뒤에 생겨요"), "{av}");
    let line = av
        .lines()
        .find(|l| l.contains("지웠거나 막았다고"))
        .expect("백신 줄");
    let except = line.find("예외에 넣어요").expect(line);
    let unzip = line.find("다시 풀어요").expect(line);
    assert!(except < unzip, "{line}");
    assert!(line.contains("goodphone-server-<판>"), "{line}");
    assert!(line.contains("처음 설치 전이면"), "{line}");
    assert!(code_has("install/run.rs", "다시 설치"));
}

/// 전체 점검 2차 DOCS-11: '사본'은 처음 나올 때 무엇인지 풀어 쓰고, PC [손님 보기]를 안내서가 알려 줘요.
/// 풀어 쓴 글에는 시트 · 회사 이름을 넣지 않아요(공개 저장소예요). 사본과 일부러 다르게 한 것은 일곱이에요(CONSULT-5 ·
/// 점검 MDOCSB-5: 3사 비교에서 다른 통신사 줄을 누르면 기기변경이 번호이동으로 바뀌어요).
#[test]
fn sales1_guide_copy_word_and_show_button() {
    let text = read(SALES1);
    assert!(
        text.contains("사본("),
        "'사본'이 무엇인지 처음 나올 때 풀어 써요"
    );
    let first = text.find("사본").expect("사본");
    let open = "사본(전에 쓰던 상담 시트의 사본)과 일부러 다르게 한 것이 일곱 있어요.";
    assert!(
        text[first..].starts_with(open),
        "풀어 쓴 자리가 처음 나오는 자리이고, 이름 없이 풀어 써요"
    );
    assert!(
        text.contains("\n  6. 추가지원금 칸을 비우면 바로 자동 값으로 돌아가요"),
        "사본과 다르게 한 것 6번(추가지원금 칸 비우기)"
    );
    assert!(
        text.contains("\n  7. 3사 비교에서 다른 통신사 줄을 누를 때 유형이 기기변경이면 번호이동으로 바뀌어요"),
        "사본과 다르게 한 것 7번(다른 통신사 줄을 누르면 번호이동)"
    );
    assert!(
        text.contains("1번 · 4번 · 6번 · 7번 자리는 금액이 달라도 정상이에요"),
        "사본과 나란히 볼 때 금액이 다른 자리에 6번 · 7번도 있어요"
    );
    assert!(text.contains("**[손님 보기]**"), "PC [손님 보기] 안내");
    assert!(pc_has("'손님 보기'"), "화면의 [손님 보기] 단추");
    assert!(
        read(SALES3).contains("상담 시트 사본"),
        "판매 ③ 안내서의 '사본'도 풀어 써요"
    );
}

#[test]
fn guide_idle_logout_warns_about_typed_slips() {
    // 실무자 점검 DOCS-7: 개통실·직원 화면의 자동 로그아웃을 켜면 그 화면에서 적던 접수의 손님 값도 같이 지워져요.
    let text = read(GUIDE);
    let line = text
        .lines()
        .find(|l| l.contains("**개통실·직원 화면 자동 로그아웃**"))
        .expect("개통실·직원 화면 자동 로그아웃 줄");
    assert!(line.contains("손님 값도"), "{line}");
    assert!(line.contains("10분·20분은 권하지 않아요"), "{line}");
    assert!(pc_has("' 개통실·직원 화면 자동 로그아웃'"));
}

#[test]
fn guide_tells_how_to_cut_a_login_at_once() {
    // 실무자 점검 AUTH-2 · DOOR-4: 그만둔 직원·새어 나간 비밀번호는 [해제]로 바로 끊고, 그냥 둬도 한 시간 안에
    // 명단으로 끊겨요. AUTH-5: 관리자 비밀번호만 바꾸면 이미 열린 관리자 로그인은 12시간까지 남아요.
    // 점검 MDOCSA-4: 퇴사는 [명단 새로 받기] 한 번으로 그 사람의 로그인이 모두 끊겨요(줄마다 [해제]하지 않아요).
    let text = read(GUIDE);
    let leaver = text
        .lines()
        .find(|l| l.contains("그만두"))
        .expect("그만둔 직원 줄");
    for words in [
        "퇴사",
        "**[명단 새로 받기]**",
        "**[설정 → ⑥ 폰 · 브라우저]**",
        "**[해제]** → **[예]**",
        "① 개통실 사람",
        "한 시간",
        // 3차 점검 A5-setup-1 · A10-docs-2: 마지막 근무일이 오늘이나 앞날이면 '퇴사 예정'이라 출퇴근 명단에 남아서
        // [명단 새로 받기]로 끊기지 않아요. 오늘 바로 막으려면 [비번]으로 새 번호를 정한 뒤 다시 눌러요.
        "어제",
        "퇴사 예정",
        "**[비번]**",
        "비워 두지",
        "[대신 퇴근 찍기]",
        // 새 눈 점검: 퇴사 예정인 개통실 사람은 ①에 그대로 체크돼 있어서, 오늘부터 빼려면 체크를 풀고 [저장]해요.
        "체크를 풀고",
    ] {
        assert!(leaver.contains(words), "{words}: {leaver}");
    }
    assert!(!leaver.contains("한 번에 바로 끊겨요"), "{leaver}");
    // 새 눈 점검 A10-docs-2: '앞날'은 앞으로 올 날이에요. 어제보다 이른 날을 '그 앞날'로 쓰면 반대로 읽혀요.
    assert!(!leaver.contains("그 앞날"), "{leaver}");
    // 4차 점검 B6-roster-1: 끊은 로그인 수는 4초 토스트 말고 ① 칸의 [명단 새로 받기] 옆 글에 남아요.
    assert!(leaver.contains("[명단 새로 받기] 옆"), "{leaver}");
    assert!(!leaver.contains("누른 뒤 뜨는 글"), "{leaver}");
    // 5차 점검 G2-3: 못 받으면(출퇴근 연결이 안 됨) 아무 로그인도 끊지 못해요. 그 글도 옆에 남고, 보이면 잠시 뒤 다시 눌러요.
    let failed = "명단을 받지 못해 로그인을 끊지 못했어요";
    assert!(leaver.contains(failed), "{leaver}");
    assert!(leaver.contains("잠시 뒤 다시 눌러요"), "{leaver}");
    assert!(pc_has(failed));
    // 4차 점검 B6-roster-2: 퇴사 예정인 개통실 사람을 마지막 근무일까지 두었으면 그다음 날 ①의 [저장]을 한 번 더 눌러요(누르기
    // 전까지는 서버가 그 이름을 개통실로 기억해요). 5차 점검 G2-4: 마지막 근무일이 앞날이어도 맞게 '마지막 근무일까지 … 그다음 날'이에요.
    let keep_today = &leaver[leaver.find("체크를 풀고").expect("체크를 풀고")..];
    for words in ["마지막 근무일까지 개통실로 두었으면", "그다음 날", "'명단에 없음'", "**[저장]**", "개통실로 기억"] {
        assert!(keep_today.contains(words), "{words}: {keep_today}");
    }
    assert!(!text.contains("오늘까지 개통실로 두었으면"), "{leaver}");
    let app = read(APP_GUIDE);
    let leaver = app
        .lines()
        .find(|l| l.contains("그만두"))
        .expect("앱 안내의 그만둔 직원 줄");
    for words in [
        "퇴사",
        "**[명단 새로 받기]**",
        "**[해제]** → **[예]**",
        "한 시간",
        "어제",
        "퇴사 예정",
        "**[비번]**",
        "비워 두지",
    ] {
        assert!(leaver.contains(words), "{words}: {leaver}");
    }
    assert!(
        !leaver.contains("(그 사람의 폰은 바로 로그아웃돼요)"),
        "{leaver}"
    );
    assert!(!leaver.contains("그 앞날"), "{leaver}");
    // 4차 점검 B6-roster-2: 개통실 사람이었으면 PC ①의 [저장]도(마지막 근무일까지 두었으면 그다음 날 한 번 더) 눌러요(5차 점검 G2-4).
    for words in ["개통실 사람이었으면", "**[저장]**", "마지막 근무일까지 개통실로 두었으면", "그다음 날"] {
        assert!(leaver.contains(words), "{words}: {leaver}");
    }
    assert!(!app.contains("오늘까지 개통실로 두었으면"), "{leaver}");
    assert!(pc_has("'명단 새로 받기'"));
    // [명단 새로 받기] 뒤 뜨는 글에 끊은 로그인 수가 나와요(0이면 이미 끊겼거나 퇴사 예정은 다음 날 끊긴다고 알려요).
    assert!(pc_has("이번에 새로 끊은 로그인은 없어요"));
    // 점검 MDOCSA-5: 관리자PIN은 출퇴근 시트 [설정] 탭에서만 바꿔요. 먼저 바꾸고 그다음 [해제]해요.
    let stranger = text
        .lines()
        .find(|l| l.contains("내가 하지 않았는데"))
        .expect("모르는 관리자 로그인 줄");
    for words in [
        "[설정] 탭",
        "관리자PIN",
        "**[설정 → ⑥ 폰 · 브라우저]**",
        "**[해제]** → **[예]**",
        "12시간",
    ] {
        assert!(stranger.contains(words), "{words}: {stranger}");
    }
    let pin = stranger.find("관리자PIN").expect(stranger);
    let release = stranger.find("[해제]").expect(stranger);
    assert!(pin < release, "{stranger}");
    assert!(pc_has("section('⑥ 폰 · 브라우저'") && pc_has("section('① 개통실 사람'"));
    assert!(pc_has("release: ['해제'"));
}

#[test]
fn stage2_guide_min_app_version_is_the_app_version() {
    // 3차 점검 A10-docs-7: '손입력 여부 모름(예전 앱)'은 최소 앱 버전으로 예전 앱을 막아야 더 안 생겨요. 그래서 2단계 1절
    // 3번이 올리라는 최소 앱 버전은 지금 앱 판(tauri.conf.json)과 같아야 해요(앱 판을 올리면 안내서 숫자도 같이 올려요).
    // 새 앱으로 올리기 전에 시작해 둔 조사는 그 뒤에 보내도 붙을 수 있어서 '새로 시작한 조사'에만 안 붙는다고 말해요.
    let guide = read(STAGE2_GUIDE);
    let conf: serde_json::Value = serde_json::from_str(&read(APP_CONF)).expect("tauri.conf.json");
    let version = conf["version"].as_str().expect("앱 판");
    let step = guide
        .lines()
        .find(|l| l.contains("**최소 앱 버전**"))
        .expect("2단계 1절 3번");
    assert!(step.contains(&format!("`{version}`")), "{version}: {step}");
    let unknown = guide
        .lines()
        .find(|l| l.contains("'손입력 여부 모름(예전 앱)'"))
        .expect("손입력 여부 모름 줄");
    assert!(unknown.contains("새로 시작한 조사"), "{unknown}");
    assert!(!unknown.contains("더 나오지 않아요"), "{unknown}");
}

#[test]
fn guides_say_new_attendance_code_goes_first() {
    // 7차 점검 VER-1(책임자 결정: 안내 한 줄): 재고 서버도 출퇴근 화면도 출퇴근 코드가 예전 것이라고 알려 주지 않아요
    // (출퇴근 needs_redeploy는 붙여 넣고 배포하지 않았을 때만 참). 그래서 새 판에 출퇴근 새 코드가 같이 나오면 서버보다 먼저
    // 출퇴근 안내서 '재고 서버 연결' 1~3번(붙여넣기 → setup → 같은 배포의 새 버전)대로 한다고 1단계-설치 '평소에는'의 업데이트 줄과
    // 2단계 1절 차례 글이 말해요. 마지막 점검 ver1-link-target: '코드를 고친 뒤 다시 배포하는 법' 절은 처음 들여올 때의 일회성
    // 지시('이번 버전부터 …')가 남아 있어서 그리로 보내지 않아요. 같은 안내서 34줄 · 문제 해결 표와 같은 절이에요.
    let att = read(ATTENDANCE);
    let conn = section(&att, "## 재고 서버 연결 (재고 서버를 쓸 때만)");
    assert!(conn.contains("그 뒤에 코드를 새로 올릴 때는 1~3번만 해요"), "{conn}");
    assert!(conn.contains("\n2. 위쪽 함수 고르는 칸에서 `setup`을 고르고"), "{conn}");
    // 새 눈 재확인 t57-weak-guards: 링크 글이 약속하는 1번(새 dist/Code.gs 통째로)과 3번(같은 배포의 새 버전)도 지켜요.
    assert!(conn.contains("(3번은 꼭 같은 배포의 새 버전으로)"), "{conn}");
    let step = |n: &str, next: &str| -> String {
        let at = conn.find(&format!("\n{n}. ")).unwrap_or_else(|| panic!("{n}번"));
        let rest = &conn[at + 1..];
        rest[..rest.find(&format!("\n{next}. ")).unwrap_or(rest.len())].to_string()
    };
    let one_step = step("1", "2");
    assert!(one_step.contains("`dist/Code.gs`") && one_step.contains("통째로"), "{one_step}");
    let three_step = step("3", "4");
    assert!(three_step.contains("연필(수정) → 버전: 새 버전 → 배포"), "{three_step}");
    assert!(three_step.contains("\"새 배포\"를 누르면 주소가 바뀌어서"), "{three_step}");
    let link = "[출퇴근 안내서](../../attendance/README.md) '재고 서버 연결'의 1~3번(새 `dist/Code.gs` 통째로 붙여넣기 → `setup` 실행 → 같은 배포의 새 버전으로 배포)대로";
    let text = read(GUIDE);
    let usual = section(&text, "## 평소에는");
    let update = usual
        .split("\n- ")
        .find(|b| b.starts_with("**업데이트**"))
        .expect("'평소에는'의 업데이트 줄");
    assert!(
        update.contains("새 판에 출퇴근 새 코드가 같이 나오면"),
        "{update}"
    );
    assert!(
        update.contains("서버보다 먼저") && update.contains(link),
        "{update}"
    );
    for doc in [&text, &read(STAGE2_GUIDE)] {
        assert!(!doc.contains("#코드를-고친-뒤-다시-배포하는-법"), "일회성 지시가 남은 절로 보내지 않아요");
    }
    let stage2 = read(STAGE2_GUIDE);
    let one = section(&stage2, "## 1. 2단계로 올리기");
    let first = one
        .find("새 판에 출퇴근 새 코드가 같이 나오면 그것부터")
        .expect(one);
    assert!(one[first..].contains(link), "{one}");
    // 차례 글이라 번호 목록(1번 서버)보다 앞에 있어요. 번호 목록 짜임(1~3번)은 그대로예요.
    assert!(first < one.find("\n1. **서버**").expect(one), "{one}");
    // 새 눈 재확인 stage2-two-1to3: 출퇴근 쪽 1~3번과 이 안내의 1~3번이 한 문단에 붙어 나오니 어느 쪽인지 적어요.
    assert!(one.contains("대로 한 뒤 아래 1번(서버)으로 가요."), "{one}");
    assert!(one.contains("늘 아래 1~3번(서버 → 앱 → 최소 앱 버전)을 모두 이 차례로 해요."), "{one}");
    assert!(!one.contains("대로 한 뒤 1번으로 가요.") && !one.contains("늘 1~3번을 모두"), "{one}");
}

#[test]
fn sales1_guide_names_the_jump_row_and_the_download() {
    // 실무자 점검 DOCS-3: [자료] 맨 위 바로가기 단추. ADMIN-8: ⑬을 다시 하기 전에 지금 값을 먼저 내려받아요.
    let text = read(SALES1);
    let one = section(&text, "## 1. 켜는 날 한 번 (관리자)");
    assert!(one.contains("바로가기"), "{one}");
    assert!(pc_has("마디 바로가기"));
    let row = text
        .lines()
        .find(|l| l.starts_with('|') && l.contains("⑬ 파일로 넣기"))
        .expect("문제 해결의 ⑬ 줄");
    assert!(row.contains("**[지금 값 내려받기]**"), "{row}");
    assert!(pc_has("'지금 값 내려받기'"));
    // 내려받는 파일 이름은 안내와 화면이 같아요(영문 이름: 한글 이름은 브라우저에 따라 'download'로 바뀌어요).
    assert!(one.contains("'goodphone-admin-날짜-시각.json'"), "{one}");
    assert!(pc_has("`goodphone-admin-${day}-"));
    assert!(pc_has("(goodphone-admin-날짜-시각.json)"));
}

/// 3차 점검 A7-logout-6 · A9-seams-4 · A10-docs-4: PC 로그아웃(자동 로그아웃 포함)은 상담 입력과 담은 견적을 비워요
/// (`wipeScreen`의 `consultClear` · `cartClear`). 안내서는 '상담 입력(금액)은 남아 있어요'라고 하면 안 돼요. 판매 ②
/// 안내의 PC 로그아웃 줄은 보내는 중이면 로그아웃이 안 되는 것과 [내 접수] 확인 물음을 화면 글 그대로 적어요.
/// 3차 점검 A3-auth-3 · A7-logout-2: 로그인 화면이 이름 칸에서 시작하니 같은 사람은 Tab으로 비밀번호 칸에 가요.
#[test]
fn sales_guides_say_what_pc_logout_clears() {
    let text = read(SALES1);
    let two = section(&text, "## 2. 매장 카운터 PC: 직원 로그인");
    assert!(!text.contains("상담 입력(금액)은 남아 있어요"), "{two}");
    assert!(two.contains("담은 견적도 비워져요"), "{two}");
    assert!(two.contains("최근 견적과 즐겨찾기는"), "{two}");
    assert!(two.contains("12시간 끝"), "{two}");
    assert!(pc_has("cartClear();\n  consultClear();"));
    assert!(two.contains("**Tab**"), "{two}");
    // 숫자를 잡으면 커서는 이름 칸이에요(새 눈 검토: 비밀번호 칸으로 가면 다음 사람이 앞사람 이름으로 보내요).
    let digits = "이름 칸에 숫자가 들어갔어요. 이름을 확인하고(같은 사람이면 Tab), 비밀번호는 아래 칸에 넣어 주세요";
    assert!(two.contains(digits), "{two}");
    assert!(pc_has(digits));
    let text = read(SALES2);
    let busy = "접수를 보내는 중이에요. 답을 받은 뒤 로그아웃해 주세요";
    assert!(text.contains(busy));
    assert!(pc_has(busy));
    let ask = "[내 접수]에서 확인한 뒤 로그아웃할까요?";
    assert!(text.contains(ask));
    assert!(pc_has("[내 접수]에서 확인한 뒤 ${out ? '로그아웃할까요?'"));
    // 5차 점검 G2-2 · B7-seam-office-words: 개통실·관리자 메뉴에는 [내 접수]가 없어서 PC 화면은 같은 물음을 메뉴 이름으로
    // 말해요(logic.js `slipListWord`). 접수 칸의 [접수] 단추와 헷갈리지 않게 '왼쪽 메뉴 [접수] 목록'이라고 해요.
    assert!(
        text.contains(&format!("{ask}'(개통실·관리자 화면은 [내 접수] 대신 '왼쪽 메뉴 [접수] 목록')라고 물어요")),
        "로그아웃 물음 인용 뒤에 개통실·관리자 말"
    );
    assert!(pc_has("replaceAll('[내 접수]', '왼쪽 메뉴 [접수] 목록')"));
    // 5차 점검 G2-1: 접수를 보내는 중에 로그인이 끝났을 때(401)도 로그인 화면 글에 [내 접수] 말이 붙어요.
    assert!(text.contains("보내는 중에 로그인이 끝났을 때"));
    assert!(pc_has("slipUnsure() || slipBusy()));"));
    // 7차 점검 i2-doc-1: [접수 확정]을 누를 때 이미 로그인이 끝나 있었으면 그 요청 자신이 401을 받아요. 서버가 문지기에서
    // 거절해 접수가 들어가지 않았으니 [내 접수] 말이 붙지 않아요(view-slip.js가 접수 요청을 keepScreen으로 보내고, catch에서
    // '보내는 중'을 내린 뒤 로그인 화면으로 가요, 6차 점검 G2-1-self401). 안내서도 그렇게 말해요.
    assert!(text.contains("이미 로그인이 끝나 있었으면 서버가 그 접수를 받지 않아서 이 말이 붙지 않아요"));
    assert!(pc_has("api('POST', '/slips', body, { timeoutMs: SEND_MS, keepScreen: true })"));
    // 7차 점검 다시 검토: 앞에서 답을 못 받은 접수가 있으면 값을 고쳐 다시 [접수 확정]을 눌러도 그 표시(SL.unsure)가 남아서
    // 첫 [접수 확정]의 401에도 말이 붙어요(slipUnsure가 stage 'fail' 말고 unsure · 30분 지움 줄도 봐요). 마지막 점검 i2-doc-1-over:
    // 그 표시는 [새 상담] · [이어서 …](slipClear)와 30분 지움 뒤 다시 적은 지 5초가 지나면 없어져요. 그래서 안내서는 '앞에서 답을 못
    // 받은 접수'가 아니라 화면에 보이는 것(접수 칸의 [다시 보내기] · [내 접수]부터 보라는 줄)으로 말하고, 지운 뒤 다시 적은 경우는
    // 말이 없어도 [내 접수]부터 보라고 따로 말해요.
    let unsure = "다만 [접수 확정]을 누를 때 접수 칸에 **[다시 보내기]**도, [내 접수](개통실·관리자는 왼쪽 메뉴 [접수] 목록)에서 먼저 확인하라는 줄('앞에서 보낸 접수가 들어갔을 수 있어요' · '30분 동안 입력이 없어서 …')도 없었는데 이미 로그인이 끝나 있었으면";
    assert!(text.contains(unsure));
    // 새 눈 재확인 sales2-f5-missing · sales2-office-alias: 새로 고침(F5)·창 닫기도 그 표시를 말 없이 지워요(SL은 처음 값,
    // 세션은 그대로). 개통실·관리자 화면은 [내 접수] 대신 [접수] 목록이에요(slipListWord).
    assert!(text.contains("그 전에 답을 못 받은 접수를 **[새 상담]**이나 '이어서 세컨 상담' · '이어서 유선 상담'으로 지웠거나, 새로 고침(F5)·창 닫기를 했거나, 30분이 지나 지워진 뒤 다시 적은 것이면, 말이 없어도 **[내 접수]**(개통실·관리자는 **[접수]**)부터 봐요(앞 접수가 들어갔을 수 있어요)."));
    assert!(text.contains("[내 접수](개통실·관리자는 왼쪽 메뉴 [접수] 목록)에서 먼저 확인하라는 줄"));
    // 새 눈 재확인 t57-weak-guards: 그 표시를 지우는 곳(slipClear)과 30분 지움 줄을 5초 뒤 치우는 곳, 단추 이름을 코드와 맞춰 봐요.
    let slip = read(concat!(env!("CARGO_MANIFEST_DIR"), "/pc/view-slip.js")).replace("\r\n", "\n");
    let clear_at = slip.find("export function slipClear(what) {").expect("slipClear");
    let clear = &slip[clear_at..clear_at + slip[clear_at..].find("\n}\n").expect("slipClear 끝")];
    assert!(clear.contains("SL.unsure = false;") && clear.contains("SL.idleNote = 0;"), "{clear}");
    assert!(slip.contains("const IDLE_NOTE_MS = 5_000;"));
    assert!(slip.contains("if (SL.idleNote && SL.lastInput - SL.idleNote >= IDLE_NOTE_MS) {"));
    assert!(pc_has("[['s', '이어서 세컨 상담'], ['w', '이어서 유선 상담']]"));
    assert!(!text.contains("앞에서 답을 못 받은 접수가 있었으면 말이 붙으니"));
    assert!(pc_has("return SL.stage === 'fail' || !!SL.unsure || !!(SL.idleNote && SL.idleUnsure)"));
    assert!(pc_has("앞에서 보낸 접수가 들어갔을 수 있어요"));
    assert!(pc_has("'30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수]에서 먼저 확인해 주세요.'"));
    assert!(pc_has("SL.unsure = false;"));
    // 말이 붙는 경우를 한데 모으고 '[내 접수]부터 봐요'를 그 뒤에, 붙지 않는 경우(처음부터 적어 보내요)는 맨 끝에 둬요.
    let net = text.find("'로그아웃을 서버에 알리지 못했어요'가 나올 때도 그 뒤에 붙어요").expect("인터넷 끊김 줄");
    let then = text.find("말이 붙었으면 다시 로그인한 뒤 **[내 접수]**(개통실·관리자는 **[접수]**)부터 봐요.").expect("붙었으면 줄");
    let but = text.find(unsure).expect("다만 줄");
    assert!(net < then && then < but, "붙는 경우 → [내 접수]부터 → 다만(붙지 않음) 차례");
    // 손대지 않아 자동으로 로그아웃되면 로그인 화면에 남는 글(app.js `IDLE_OUT`)도 화면 글 그대로 적어요.
    let idle = "오래 손대지 않아 자동으로 로그아웃됐어요. 적던 접수가 있었다면 지워졌어요";
    assert!(text.contains(idle));
    assert!(pc_has(idle));
}

#[test]
fn sales1_guide_partial_row_tells_shrink_and_zero_rules() {
    // 3차 점검 A4-fetch-1 · A4-fetch-3: '일부 어제 자료' 줄은 크게 줄면 앞 자료(다음 날 받기에도 같으면 새 자료),
    // 앞 공시 이어 쓰기, 공시가 대부분 0원일 때 할 일을 말해요. 서버가 넣는 글과 같은 말이에요.
    let text = read(SALES1);
    let row = help_row(&text, "결과가 '일부 어제 자료'예요");
    for words in [
        "절반 아래로 줄어 오면 앞 자료",
        "다음 날 받기에도 같은 개수",
        "줄어든 채 이어져",
        // 4차 점검 B4-fetch-1: 같은 날 다시 받아도 앞 자료인 것은 또 줄어 온 때뿐이에요(못 받았던 것은 새 자료가 돼요).
        "또 줄어 오면 그대로 앞 자료",
        "못 받았던 부분이나 제 개수로 돌아온 부분은 다시 받으면 새 자료",
        "공시는 ○월 ○일",
        "공시가 절반 넘게 0원이에요",
        "공시가 대부분 0원으로 왔어요",
        "개발자에게 바로 알려요",
    ] {
        assert!(row.contains(words), "{words}: {row}");
    }
    assert!(!row.contains("다시 눌러도 그대로 앞 자료"), "{row}");
    for words in [
        "줄어든 채 이어져 새 목록을 써요",
        "줄어든 채 이어져 새 요금제를 써요",
        " 공시는 ",
        "공시가 절반 넘게 0원이에요",
        "공시가 대부분 0원으로 왔어요",
    ] {
        assert!(code_has("sales/fetch.rs", words), "{words}");
    }
}

#[test]
fn guide_has_rows_for_red_lines() {
    // 점검 OPS-7: 사장님이 PC 화면에서 정말 보는 빨간 줄마다 '문제 해결'에 줄이 있어요. 같은 말이 화면 코드에도 있어야
    // 해요(화면 글을 바꾸면 이 시험이 떨어져서 안내서 줄이 혼자 남지 않아요).
    let text = read(GUIDE);
    let help = section(&text, "## 문제 해결");
    for words in [
        "시계가",
        "저장이 멈춰요",
        "디스크 공간이 모자라요",
        "남은 디스크가 적어요",
        "백업이 하루 넘게",
        "마지막 전체 백업이 실패했어요",
        "전체 백업이 하루 넘게 없어요",
        // 최종 점검 CONTRACT-1 · OPS2: 10분 백업 · 사진 백업이 실패한 줄과, 설치가 안 끝나 백업을 안 하는 줄.
        "10분 백업이 실패했어요",
        "사진 백업이 실패했어요",
        "설치가 아직 안 끝나서 백업을 안 하고 있어요",
        "출퇴근 연결이 안 돼요",
        "되돌림",
        "새 판 점검 실패",
        "서명이 맞지 않아",
        "윈도우가 다시 시작을 기다려서 건너뜀",
    ] {
        assert!(help.contains(words), "문제 해결에 '{words}'가 없어요");
        assert!(
            code_has("pc/notices.rs", words) || pc_has(words),
            "화면 코드에 '{words}'가 없어요"
        );
    }
    // 시계 줄: 윈도우 설정 길(명령이 아니에요)과, 그래도 안 되면 메뉴 1(시계를 다시 맞춰요).
    let clock = help_row(&text, "서버 PC 시계가");
    for words in [
        "시간 및 언어",
        "날짜 및 시간",
        "자동으로 시간 설정",
        "[지금 동기화]",
        "다시 시작",
        "메뉴 **1**",
    ] {
        assert!(clock.contains(words), "{words}: {clock}");
    }
    assert!(
        code_has("install/mod.rs", "w32tm"),
        "메뉴 1이 시계를 맞춰요"
    );
    // 디스크 줄: 데이터 폴더는 지우지 않아요.
    let disk = help_row(&text, "디스크 공간이 모자라요");
    assert!(disk.contains("2GB"), "{disk}");
    assert!(disk.contains("지우지 않아요"), "{disk}");
    // '건너뜀'은 윈도우가 다시 시작을 기다릴 때만 나와요. PC를 한 번 다시 시작해요.
    let skipped = help_row(&text, "윈도우가 다시 시작을 기다려서 건너뜀");
    assert!(skipped.contains("다시 시작해요"), "{skipped}");
    assert!(!help.contains("이번에는 건너뜀"), "옛 글이 남았어요");
}

#[test]
fn guide_explains_top_notices() {
    // 점검 DOCS-1 · DOOR-2: PC 화면 맨 위 줄과 [서버 상태]의 실패 글을 화면 그대로 옮겨 적고 할 일을 말해요.
    let text = read(GUIDE);
    let help = section(&text, "## 문제 해결");
    for words in [
        "서버 PC 시계가",
        "고칠 때까지 저장이 멈춰요",
        "디스크 공간이 모자라요. 새 사진을 미루고 있어요",
        "출퇴근 연결이 안 돼요",
        "백업이 하루 넘게 안 됐어요",
        "서버를 옮기는 중이에요. 보기만 돼요",
        "백업에서 되살린 서버예요",
        "스마트 앱 컨트롤이 켜져 있어요",
        // 출퇴근 연결이 안 되는 까닭마다의 글(DOOR-2). 닿지 않음은 인터넷 탓만이 아니고(2차 점검 MFLOWOPS-6), 키가
        // 달라지면 설치.cmd 2로 설치 화면을 열어요(MSEAMSRV-3).
        "출퇴근 연결이 안 돼요. 10분 넘게 그대로면 사장님께 알려 주세요",
        "출퇴근 연결 키가 달라요. 사장님이 서버 PC에서 설치.cmd 2(연결 다시 하기)로 설치 화면을 열고 ①에 새 연결 정보를 넣어야 해요",
        "출퇴근 코드가 예전 버전이에요",
        "출퇴근 웹 앱 접근 설정이 바뀌었어요",
        "출퇴근(구글) 사용량이 넘쳤어요",
    ] {
        assert!(
            code_has("pc/notices.rs", words),
            "notices.rs에 '{words}'가 없어요"
        );
        assert!(help.contains(words), "문제 해결에 '{words}'가 없어요");
    }
    for words in [
        "새 판이 안 돼서 이전 판으로 되돌림",
        "서명이 맞지 않아 받지 않음",
        "새 판 점검 실패",
        "새 버전으로 다시 배포해 주세요",
    ] {
        assert!(pc_has(words), "PC 화면에 '{words}'가 없어요");
        assert!(help.contains(words), "문제 해결에 '{words}'가 없어요");
    }
    // 새 줄은 "이 PC는 더 이상 재고 서버가 아니에요" 줄 바로 아래에 있어요(있던 줄의 차례는 그대로).
    let at = |what: &str| {
        help.find(what)
            .unwrap_or_else(|| panic!("문제 해결에 '{what}'가 없어요"))
    };
    assert!(at("이 PC는 더 이상 재고 서버가 아니에요") < at("서버 PC 시계가"));
    assert!(at("새 버전으로 다시 배포해 주세요") < at("출퇴근 매장 '○○'이 재고 위치와"));
    // 까닭마다 할 일: 키 → '연결 키를 바꿔야 해요' 줄, 예전 버전 → 출퇴근 안내서 '재고 서버 연결', 접근 설정 →
    // '액세스: 모든 사용자', 사용량 → 기다리기.
    let key = help_row(&text, "출퇴근 연결 키가 달라요");
    assert!(key.contains("'연결 키를 바꿔야 해요'"), "{key}");
    assert!(key.contains("[새 키 만들기]는 다시 누르지 않아요"), "{key}");
    // 직원 로그인 화면의 글: 기다리면 풀리는 까닭과 기다려도 안 풀리는 까닭이 달라요.
    let wait = "출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요";
    let tell = "출퇴근 연결이 안 돼요. 관리자에게 알려 주세요";
    assert!(code_has("error.rs", wait) && code_has("door/mod.rs", tell));
    assert!(help_row(&text, "10분 넘게 그대로면 사장님께 알려 주세요").contains(wait));
    assert!(!help.contains("출퇴근 연결이 안 돼요. 인터넷을 확인해 주세요"));
    assert!(key.contains(tell), "{key}");
    let old = help_row(&text, "출퇴근 코드가 예전 버전이에요");
    assert!(
        old.contains("(../../attendance/README.md)") && old.contains("'재고 서버 연결'"),
        "{old}"
    );
    assert!(old.contains("새 버전"), "{old}");
    let door = read(ATTENDANCE);
    assert!(door.contains("## 재고 서버 연결"));
    assert!(door.contains("버전: 새 버전"));
    let access = help_row(&text, "출퇴근 웹 앱 접근 설정이 바뀌었어요");
    assert!(access.contains("액세스: 모든 사용자"), "{access}");
    assert!(door.contains("'액세스: 모든 사용자'"));
    // 옮기는 중 → 끝내거나 [옮기기 취소], 되살림 → 판매 ② 안내, 스마트 앱 컨트롤 → 2절.
    let moving = help_row(&text, "서버를 옮기는 중이에요");
    assert!(moving.contains("**[옮기기 취소]**"), "{moving}");
    assert!(code_has("setup/page.html", ">옮기기 취소<"));
    let restored = help_row(&text, "백업에서 되살린 서버예요");
    assert!(restored.contains("(판매2-안내.md)"), "{restored}");
    // 점검 OPSSAFE-5: 되살린 뒤의 접수는 장부에서 찾아보고, 없을 때만 다시 접수해요. 화면과 안내서가 같은 말을 해요
    // (출퇴근 연결이 끊긴 채 PC가 고장 나면 그 접수는 백업에도 장부에도 없어요).
    let sales2 = read(SALES2);
    let back = sales2
        .lines()
        .find(|l| l.starts_with('|') && l.contains("백업에서 되살렸어요"))
        .expect("판매 ② 안내의 되살림 줄");
    for words in [
        "그 뒤 접수는 판매 장부에서 먼저 찾아봐요",
        "장부에 있으면 다시 접수하지 않아요",
        "장부에 없을 때만 다시 접수해요",
    ] {
        assert!(code_has("pc/notices.rs", words), "{words}");
        assert!(back.contains(words), "{words}: {back}");
    }
    assert!(!back.contains("이미 판매 장부에 들어가 있어요"), "{back}");
    // 최종 점검 CRASH-1 · NEWEYE-2: 새 판을 되돌리면 새 판으로 일하던 사이에 넣은 것이 빠져요. 되살린 뒤처럼 무엇을 다시 하는지와
    // 되돌리기 전 자료가 어디 있는지 말해요. PC에서 한 입고도 폰처럼 다시 오지 않아요. 되돌린 뒤에 한 것은 그대로라 '그 사이'라고 해요.
    let undone = help_row(&text, "이전 판으로 되돌림");
    for words in [
        "자료로 돌아갔어요(○시 ○분에 되돌렸어요). …",
        "되돌린 뒤에 넣은 것은 그대로예요",
        r"`db\before-rollback-…`",
        "그대로 있어요",
    ] {
        assert!(undone.contains(words), "{words}: {undone}");
    }
    assert!(code_has("launcher.rs", "before-rollback-"));
    assert!(code_has("pc/notices.rs", "자료로 돌아갔어요("));
    assert!(code_has("pc/notices.rs", "분에 되돌렸어요). "));
    assert!(code_has("pc/notices.rs", "PC에서 한 입고·확인·값 넣기는 다시"));
    for (row, slips) in [
        (undone, "그 사이 접수는 판매 장부에서 먼저 찾아봐요"),
        (restored, "그 뒤 접수는 판매 장부에서 먼저 찾아봐요"),
    ] {
        assert!(code_has("pc/notices.rs", slips), "{slips}");
        for words in [
            "PC에서 한 입고·확인·값 넣기는 다시",
            slips,
            "장부에 있으면 다시 접수하지 않아요",
            "장부에 없을 때만 다시 접수해요",
        ] {
            assert!(row.contains(words), "{words}: {row}");
        }
    }
    let sac = help_row(&text, "스마트 앱 컨트롤이 켜져 있어요");
    assert!(sac.contains("2절"), "{sac}");
}

#[test]
fn guide_update_and_restore_rows() {
    let text = read(GUIDE);
    // 점검 OPS-2: 저절로 되돌린 새 판은 메뉴 1로 다시 깔지 않아요(같은 판이 또 안 돼요). 그 화면을 개발자에게 보내요.
    let update = help_row(&text, "업데이트가 계속 안 돼요");
    assert!(update.contains("되돌림"), "{update}");
    assert!(update.contains("점검 실패"), "{update}");
    assert!(update.contains("하지 말고"), "{update}");
    assert!(update.contains("메뉴 **1**"), "{update}");
    // 메뉴 1이 답을 못 받으면 검은 창이 하는 말과, 판을 올리기 전에 남긴 자료 사본.
    for words in ["서비스는 켰지만 서버가 답하지 않아요", r"db\pre-install-…"] {
        assert!(update.contains(words), "{words}: {update}");
        assert!(code_has("install/run.rs", words), "{words}");
    }
    // 점검 OPS-4: 폴더로 되살릴 때는 전체(db-…)와 바뀐 줄(delta-…)·사진(photos-…)을 한 폴더에 풀어요. 검은 창의
    // 물음과 같은 말이에요.
    let folder = help_row(&text, "출퇴근에 닿지 않는데 되살려야 해요");
    for words in [
        "가장 새 db-… 폴더",
        "delta-…로 시작하는 폴더 모두",
        "photos-… 폴더",
        "전체 백업까지만 되살려요",
        "백업까지 되살려요.",
        "바꿀까요? 바꾸려면 y, 그만두려면 n을 치고 엔터를 눌러요",
        // 4차 점검 B5-setup-1: 맞추는 동안 기다리라는 말.
        "백업을 맞추는 중이에요",
    ] {
        assert!(folder.contains(words), "{words}: {folder}");
        assert!(code_has("install/run.rs", words), "{words}");
    }
    // 검토 OPS-4 · 메뉴 3: 바뀐 줄 폴더를 다 넣었는데 쓰지 않은 까닭, 그리고 바꿔 넣은 자료가 열리지 않았을 때의 말.
    // 점검 MFLOWOPS-5: 가장 새 전체 백업 폴더가 온전하지 않아 앞선 것으로 되살릴 때의 말.
    for words in [
        "앞선 것이라 쓰지 않았어요",
        "더 새 전체 백업의 것이라 쓰지 못했어요",
        "되살린 자료가 열리지 않아 예전 자료로 켰어요",
        "이 온전하지 않아",
    ] {
        assert!(folder.contains(words), "{words}: {folder}");
        assert!(code_has("install/run.rs", words), "{words}");
    }
    assert!(folder.contains("다시 할 것은 없어요"), "{folder}");
    assert!(folder.contains("'가장 새 전체 백업(db-…)"), "{folder}");
    assert!(code_has("install/run.rs", "가장 새 전체 백업("));
    // 점검 MFLOWOPS-7: 메뉴 3은 설치 화면처럼 설치를 마친 PC에서만 바꾸기 전에 물어요.
    assert!(folder.contains("설치를 마친 PC면"), "{folder}");
    assert!(!folder.contains("자료가 이미 있으면"), "{folder}");
    assert!(folder.contains("되살아나지 않은 것이에요"), "{folder}");
    assert!(folder.contains("한 폴더"), "{folder}");
    assert!(
        folder.contains("경로로 복사") && folder.contains("Ctrl+V"),
        "{folder}"
    );
    // 점검 OPS-1: 바꾼 뒤에도 예전 자료가 어디에 남는지 말해요.
    let broken = help_row(&text, "PC가 고장 났어요");
    for row in [folder, broken] {
        assert!(row.contains(r"db\before-restore-…"), "{row}");
        assert!(row.contains("그대로 있어요"), "{row}");
    }
    assert!(code_has("install/run.rs", r"db\before-restore-…"));
    assert!(code_has("restore.rs", "before-restore-"));
    // 설치를 마친 PC의 설치 화면은 되살리기 전에 한 번 물어요.
    assert!(broken.contains("바꿀까요?"), "{broken}");
    assert!(code_has(
        "setup/setup.js",
        "사라지고 모두 다시 로그인해요. 바꿀까요?"
    ));
    // 설치하는 날 [큰 조각 시험]을 누를 때, 같은 비밀번호 칸 바로 아래의 [백업에서 되살리기]는 누르지 않아요.
    let six = section(&text, "## 6. 설치하는 날 확인 (이 순서대로)");
    let big = six
        .lines()
        .find(|l| l.contains("[큰 조각 시험]을 한 번 눌러요"))
        .expect("큰 조각 시험 줄");
    assert!(
        big.contains("**[백업에서 되살리기]**는 누르지 않아요"),
        "{big}"
    );
    assert!(big.contains("**[취소]**"), "{big}");
}

#[test]
fn guide_menu3_tells_backup_before_asking() {
    // 점검 A5-setup-3: 메뉴 3은 어느 때의 백업까지 되살리는지(가장 새 전체 백업이 온전하지 않다는 말까지) 먼저 말하고
    // 그 때를 넣어 물어요. 다시 해야 하면 n으로 그만둬요(바뀐 것은 없어요). 엔터만 누르면 다시 물어요(4차 점검 B5-setup-1).
    let text = read(GUIDE);
    let folder = help_row(&text, "출퇴근에 닿지 않는데 되살려야 해요");
    let at = |words: &str| {
        folder
            .find(words)
            .unwrap_or_else(|| panic!("{words}: {folder}"))
    };
    assert!(at("백업까지 되살려요.") < at("바꿀까요?"), "{folder}");
    assert!(at("'가장 새 전체 백업(db-…)") < at("바꿀까요?"), "{folder}");
    assert!(
        at("백업을 맞추는 중이에요") < at("백업까지 되살려요."),
        "{folder}"
    );
    assert!(
        folder.contains("다른 키를 누르지 말고 기다려요"),
        "{folder}"
    );
    assert!(
        folder.contains("이 PC의 지금 자료를 ○월 ○일 ○시 ○분 백업으로 바꿔요"),
        "{folder}"
    );
    assert!(
        folder.contains("`n`을 치고 엔터를 눌러요(바뀐 것은 없어요)"),
        "{folder}"
    );
    assert!(folder.contains("엔터만 누르면 다시 물어요"), "{folder}");
    assert!(
        !folder.contains("엔터만 눌러요(바뀐 것은 없어요)"),
        "{folder}"
    );
    assert!(code_has(
        "install/run.rs",
        "이 PC의 지금 자료를 {} 백업으로 바꿔요"
    ));
    assert!(code_has("install/run.rs", "그만뒀어요. 바뀐 것은 없어요."));
}

#[test]
fn guide_watcher_program_needs_menu1_once() {
    // 점검 OPS-8: 서버를 지켜보는 프로그램(시작 프로그램)은 저절로 업데이트되지 않고 `설치.cmd`로만 바뀌어요. 0.6.0까지의
    // zip으로 깐 PC는 가장 새 zip으로 메뉴 1을 한 번 해야 새 되돌리기가 들어가요(더 옛 zip이면 파일을 안 바꿔요).
    let text = read(GUIDE);
    let usual = section(&text, "## 평소에는");
    for words in [
        "서버를 지켜보는 프로그램",
        "0.6.0까지",
        "가장 새 zip",
        "`설치.cmd` 메뉴 **1**을 한 번",
        "데이터는 그대로예요",
    ] {
        assert!(usual.contains(words), "{words}: {usual}");
    }
    // 메뉴 1의 이름과, 더 옛 zip이면 파일을 그대로 둔다는 검은 창의 말.
    assert!(code_has("install/run.rs", "다시 설치"));
    assert!(code_has(
        "install/mod.rs",
        "파일은 그대로 두고 설정만 다시 걸어요"
    ));
}

#[test]
fn guide_update_now_says_when() {
    // 점검 OPS-10: [지금 업데이트]는 바로 바꾸지 않아요. 1분 동안 입력이 없어야 바꾸고, 10분 안에 못 바꾸면 그만둬요.
    // PC 화면과 설치 화면이 같은 것을 묻고 같은 말을 해요.
    let text = read(GUIDE);
    let usual = section(&text, "## 평소에는");
    let ask = "지금 업데이트할까요? 서버가 잠깐 멈춰요";
    assert!(usual.contains(ask), "{usual}");
    assert!(pc_has(&format!("'{ask}'")));
    assert!(code_has("setup/setup.js", ask));
    let when = "1분 동안 입력이 없으면 바꿔요. 10분 안에 안 바뀌면 다시 눌러요";
    assert!(usual.contains(when), "{usual}");
    assert!(pc_has(&format!("'{when}'")));
    assert!(code_has("setup/setup.js", when));
    assert!(!pc_has("업데이트를 시작했어요"));
    assert!(!code_has("setup/setup.js", "업데이트를 시작했어요"));
}

#[test]
fn guide_uninstall_says_restart_before_reinstall() {
    // 점검 OPS-13: 지우다 만 파일은 윈도우가 다음에 켤 때 지워요. 그 전에 다시 설치하면 새 파일이 지워져요.
    let text = read(GUIDE);
    let part = section(&text, "## 지우기");
    let later = "다시 시작하면 마저 지워져요";
    assert!(part.contains(later), "{part}");
    assert!(code_has("install/run.rs", later));
    assert!(part.contains("다시 시작한 뒤에 설치"), "{part}");
    // 그래도 바로 설치하면 `설치.cmd`가 멈추고 하는 말.
    let stop = "지우다 만 파일이 남아 있어요. PC를 한 번 다시 시작한 뒤 설치.cmd를 다시 실행해요";
    assert!(code_has("install/mod.rs", stop));
    assert!(part.contains(stop), "{part}");
}

/// 판매 ② 접수 안내(계획 D Task 5): 절 차례(바뀌는 것 → 판매사 → 개통실 → 관리자 → 이럴 땐), 터미널 말·진짜 주소·
/// 긴 숫자·연결 정보 한 줄·64자 16진이 없어요.
#[test]
fn sales2_guide_safe_and_ordered() {
    let text = read(SALES2);
    // 실무자 점검 DOCS-7: 자동 로그아웃은 [설정] ⑨에서 역할마다 켜고 시간을 골라요(관리자 30분만이 아니에요).
    assert!(!text.contains("관리자 화면이 30분 동안"));
    assert!(text.contains("⑨ 자동 로그아웃"));
    assert!(pc_has("section('⑨ 자동 로그아웃'"));
    // 실무자 점검 SLIP-6 · UX-2: 12시간이 끝나기 15분 전부터 화면 맨 위에 미리 알려 줘요. 안내와 화면이 같은 말이에요.
    assert!(text.contains("끝나기 15분 전부터"));
    assert!(text.contains("'로그인이 ○분 뒤(○○:○○)에 끝나요'"));
    assert!(pc_has("EXPIRY_WARN_MIN = 15"));
    assert!(pc_has(")에 끝나요`"));
    let heads: Vec<&str> = text.lines().filter(|l| l.starts_with("## ")).collect();
    let want = [
        "## 1. 무엇이 바뀌나요",
        "## 2. 판매사",
        "## 3. 개통실",
        "## 4. 관리자",
        "## 5. 이럴 땐",
    ];
    assert_eq!(heads.len(), want.len(), "{heads:?}");
    for (h, w) in heads.iter().zip(want) {
        assert!(h.starts_with(w), "{h} ≠ {w}");
    }
    for bad in ["cargo", "터미널", "명령 프롬프트", "update_key"] {
        assert!(!text.contains(bad), "{bad}");
    }
    assert!(!text.to_ascii_lowercase().contains("powershell"));
    for url in urls(&text) {
        assert!(
            ["127.0.0.1", "inv.example.com", "example.com"].contains(&host(&url)),
            "{url}"
        );
    }
    let mut run = 0;
    for c in text.chars() {
        run = if c.is_ascii_digit() { run + 1 } else { 0 };
        assert!(run < 15, "15자리 넘는 숫자");
    }
    assert!(!text.contains("gpinv1."), "연결 정보 한 줄 꼴");
    assert!(!has_hex64(&text));
    // 전체 점검 DOCS-2: 폰 앱으로 낸 접수는 서식지를 다시 인쇄할 수 없다는 것을 판매사 절의 폰 앱 차례에서 먼저 말해요.
    let seller = &text[text.find("## 2. 판매사").unwrap()..text.find("## 3. 개통실").unwrap()];
    let app_note = seller.find("폰 앱으로 낸 접수").expect("판매사 절에 '폰 앱으로 낸 접수'");
    assert!(app_note < seller.find("### PC").unwrap(), "PC 절보다 앞(폰 앱 절)에 있어야 해요");
    assert!(seller[..app_note].contains("[판매 ③ 안내](판매3-안내.md)"));
    // 전체 점검 SLIP-4: [접수] 목록이 500줄에서 잘리면 화면이 알려 주는 글을 개통실 절에서 말해요(화면 글과 같아요).
    let office = &text[text.find("## 3. 개통실").unwrap()..text.find("## 4. 관리자").unwrap()];
    let more = "500줄까지만 보여요. 매장을 고르거나 기간을 줄여 주세요";
    assert!(office.contains(more), "{more}");
    assert!(
        read(concat!(env!("CARGO_MANIFEST_DIR"), "/pc/logic.js")).contains(more),
        "화면 글과 달라요"
    );
    // 전체 점검 DOCS-5: '상담에서 상품을 먼저 골라 주세요'는 다시 [접수]를 누를 때(확인 한 장을 만들 때) 나와요. 첫 [접수]는
    // 칸을 펼칠 뿐이라, 안내도 5번 차례에서 말해요.
    let no_sale = "상담에서 상품을 먼저 골라 주세요";
    let said = text.find(no_sale).expect(no_sale);
    let step5 = text.find("5. 다시 **[접수]**").expect("5번 차례");
    assert!(said > step5, "상품을 먼저 고르라는 글은 5번 차례에서 말해요");
    assert!(pc_has(no_sale), "화면 글과 달라요");
    assert!(seller.contains("손님 칸은 상담하면서 미리 적어도 돼요"));
    // 전체 점검 DOCS-6: 법인도 법정대리인(대표) 칸 넷을 모두 채워야 하고 주민번호 칸이 법인번호로 바뀌어요(화면의 검사와 같은 규칙).
    assert!(text.contains("법인번호") && text.contains("미성년자나 법인"), "법인 접수 안내");
    assert!(pc_has("법정대리인(대표) 정보를 모두 적어 주세요"));
    // 전체 점검 UX-11 · SLIP-11: 접수 뒤 단추는 '같은 손님으로 …'(다음 상담마다 하나)이고, PC에는 [새 손님 접수]가 있어요.
    assert!(!text.contains("같은 손님으로 다음 상품"));
    assert!(text.contains("**[새 손님 접수]**") && pc_has("'새 손님 접수'"));
    // 전체 점검 2차 새 눈 MDOCSB-1: 폰 앱 [새 손님 접수]도 담은 견적 · 단가표 칸을 남겨요(PC 절과 같게). 폰 앱의 물음은 뒤로 가기 ·
    // [처음]으로 닫히면 첫 화면으로 가요(적던 칸으로 돌아가지 않아요).
    let app_part = &seller[..seller.find("### PC").unwrap()];
    let new_cust = &app_part[app_part.find("**[새 손님 접수]**").unwrap()..];
    assert!(new_cust.contains("**담은 견적**") && new_cust.contains("먼저 비워요"), "폰 앱 [새 손님 접수]가 남기는 것");
    assert!(app_part.contains("폰 앱은 뒤로 가기 · **[처음]**으로 닫히고 첫 화면으로 가요"), "폰 앱 물음을 닫으면");
    // 전체 점검 3차(AUTH-6 · SLIP-5 · SLIP-8 · UX-3): 뒤에 생긴 막는 글 둘 · 경고 글 넷 · 물음 · 알림 줄도 서버 · 화면 글
    // 그대로 말해요(무슨 뜻이고 무엇을 하면 되는지).
    let table = section(&text, "## 5. 이럴 땐");
    for (file, said) in [
        ("slip/create.rs", "오늘 접수를 너무 많이 보냈어요. 개통실에 알려 주세요"),
        ("slip/store.rs", "오늘 접수번호를 다 썼어요. 관리자에게 알려 주세요"),
    ] {
        assert!(table.contains(said), "이럴 땐 표에: {said}");
        assert!(code_has(file, said), "서버 글과 달라요: {said}");
    }
    assert!(table.contains("하루 100건"), "하루 한도");
    assert!(code_has("limits.rs", "SLIP_DAY_MAX_PER_PERSON: i64 = 100"));
    for warn in [
        "재고에 없는 번호예요",
        "다른 매장(",
        "이미 나간 번호예요(",
        "주민번호로는 미성년자인데 구분이 개인이에요",
        // 전체 점검 2차 FLOWS-4: 꼴을 모르는 번호(워치 · 태블릿 · 긴 S/N · IMEI)는 재고와 맞춰 보지 못했다고 한 줄 남아요.
        "재고 번호 꼴이 아니에요(갤럭시 7자리 · 아이폰 10자리)",
    ] {
        assert!(office.contains(warn), "개통실 절에 경고 글: {warn}");
        assert!(code_has("slip/create.rs", warn), "서버 글과 달라요: {warn}");
    }
    for said in [
        "주민번호로 보면 미성년자예요. 구분을 미성년자로 바꾸고 법정대리인을 적어야 해요",
        "적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?",
        "적어 둔 접수 정보를 지우고 이어서 상담할까요? 손님 정보는 그대로 둬요.",
        "30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 다시 적어 주세요.",
        // 전체 점검 2차 MFLOWSALE-1: 답을 못 받은 접수를 30분 뒤 지웠을 때는 [내 접수]부터 보라고 해요.
        "30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수]에서 먼저 확인해 주세요.",
        // 4차 점검 B7-seams-1: 로그아웃 뒤 로그인 화면 글은 역할을 모르는 자리라 개통실·관리자의 [접수]도 같이 말해요.
        "보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수](개통실·관리자는 [접수])에서 먼저 확인해 주세요.",
    ] {
        assert!(seller.contains(said), "판매사 절에: {said}");
        assert!(pc_has(said), "화면 글과 달라요: {said}");
    }
    assert!(seller.contains("**[구분 바꾸기]**") && seller.contains("**[그대로 접수]**"));
    assert!(pc_has("'구분 바꾸기'") && pc_has("'그대로 접수'"));
    // 유심만 접수의 인쇄 물음(서식지 · 견적서·안내장 · 다시 인쇄가 같은 글로 물어요).
    assert!(seller.contains(
        "유심만 접수예요. 서식지에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?"
    ));
    assert!(pc_has(
        "유심만 접수예요. ${doc}에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?"
    ));
}

/// 설치 전 최종 점검(GUIDE2-1 · 2 · 3 · 6 · SRVSLIP-1 · LEDGERREAL): 판매 ② 안내가 켜는 날 정말 보는 경고 · 알림 줄을 화면
/// 그대로 옮겨 적고, 하는 차례가 화면이 되는 차례와 같아요.
#[test]
fn sales2_guide_final_check_before_install() {
    let text = read(SALES2);
    // GUIDE2-1: 장부 이름표를 채우기 전에는 거의 모든 접수에 붙는 경고예요. 판매사에게 물을 것이 아니라고 말해요.
    let office = section(&text, "## 3. 개통실");
    for warn in ["장부 이름이 없어서 우리 이름 그대로 넣었어요: ", "장부 이름이 없어서 장부 목록에서 자동으로 맞췄어요: "] {
        assert!(office.contains(warn), "개통실 절에: {warn}");
        assert!(code_has("slip/row.rs", warn), "서버 글과 달라요: {warn}");
    }
    for warn in ["장부에 없는 칸이라 못 넣었어요: ", "겹친 일련번호를 알고 넣었어요(앞 접수 "] {
        assert!(office.contains(warn), "개통실 절에: {warn}");
        assert!(pc_has(warn), "화면 글과 달라요: {warn}");
    }
    assert!(office.contains("재고 번호 경고와 미성년 경고는 대리점에 접수하기 전에"), "무엇만 카톡으로 묻는지");
    // GUIDE2-6 · GUIDE2-2: 접수가 막히거나 맨 위 줄이 안 없어질 때의 길이 '이럴 땐'에 있어요.
    let table = section(&text, "## 5. 이럴 땐");
    for (file, said) in [
        ("error.rs", "재고 위치와 이어지지 않았어요"),
        ("error.rs", "출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요"),
    ] {
        assert!(code_has(file, said), "서버 글과 달라요: {said}");
        let row = row_in(table, said);
        assert!(row.contains("대신 접수"), "{row}");
    }
    let gone = row_in(table, "장부에 없는 칸이 있어요");
    assert!(code_has("pc/notices.rs", "장부에 없는 칸이 있어요"));
    assert!(gone.contains("**[연결]**") && gone.contains("한 번 더"), "{gone}");
    // 4절의 차례: 머리글 · 드롭다운이 [연결]보다 먼저, '장부 이름이 없는 값'은 시험 접수 뒤에요(접수를 해야 나와요).
    let admin = section(&text, "## 4. 관리자");
    let at = |what: &str| admin.find(what).unwrap_or_else(|| panic!("관리자 절에 '{what}'가 없어요"));
    assert!(at("머리글을 먼저") < at("**[연결]**"), "머리글이 먼저예요");
    assert!(at("경고 표시") < at("**[연결]**"), "드롭다운이 먼저예요");
    assert!(at("시험 접수를 하나") < at("장부 이름이 없는 값"), "접수를 해야 나와요");
    assert!(pc_has("장부 이름이 없는 값"));
    // 시험 줄은 보고 나서 지워요. 줄째 지우고, 칸만 비우지 않아요(깔린 식이 지워져요).
    for words in ["할부원금", "자동검수", "**마감장부**", "[행 삭제]", "Delete 키로 칸만 비우지 않아요"] {
        assert!(at(words) > at("시험 접수를 하나"), "{words}");
    }
    assert!(at("자동검수") < at("[행 삭제]"), "지우기 전에 봐요");
    let guide = read(GUIDE);
    // OPSSAFE-5: 되살린 뒤 빠진 접수는 장부에서 먼저 찾고, 없을 때만 다시 접수해요. 재고 안내의 같은 줄도 같은 말이에요.
    for row in [row_in(table, "백업에서 되살렸어요"), help_row(&guide, "백업에서 되살린 서버예요")] {
        assert!(row.contains("장부에 있으면 다시 접수하지"), "{row}");
        assert!(row.contains("없을 때만 다시 접수해요"), "{row}");
    }
    // APPSCAN-3: 일련번호는 팔 폰 한 대만 찍어요.
    let seller = section(&text, "## 2. 판매사");
    let step4 = seller.lines().find(|l| l.contains("**[일련번호 찍기]**")).expect("일련번호 차례");
    assert!(step4.contains("한 대만"), "{step4}");
}

/// 설치 전 최종 점검(GUIDE2-4 · 5 · 7): 2단계 · 판매 ④ 안내가 화면에 없는 것을 말하지 않고, 누가 할 일인지 말해요.
#[test]
fn stage2_and_sales4_final_check_before_install() {
    let two = read(STAGE2_GUIDE);
    let cards = two.lines().find(|l| l.contains("남은 일이 카드로")).expect("[오늘] 줄");
    assert!(cards.contains("관리자에게는 승인 기다림 · 재고조사"), "{cards}");
    let today = read(concat!(env!("CARGO_MANIFEST_DIR"), "/pc/view-today.js"));
    let only = &today[today.find("ADMIN_ONLY").expect("ADMIN_ONLY")..];
    let only = &only[..only.find(']').expect("목록 끝")];
    assert!(only.contains("'devices'") && only.contains("'stocktakes'"), "{only}");
    let four = read(SALES4);
    let row = row_in(&four, "단가표에 이 용량이 없어요");
    assert!(pc_has("단가표에 이 용량이 없어요"));
    assert!(row.contains("대리점에 물어"), "{row}");
}

/// 설치 전 최종 점검(SECPRIV-1 · 2 · 3): 손님 자료와 그것을 여는 열쇠가 남는 자리마다 누가 · 언제 지우는지 말해요. 지금 쓰는
/// 재고 서버의 자료를 지우게 하는 글은 없어요.
#[test]
fn guide_says_who_can_open_the_data_and_when_to_wipe_it() {
    let text = read(GUIDE);
    let two = section(&text, "## 2. ");
    for words in ["일반 계정(표준 사용자)", "계정 추가", "주민번호", "데이터 폴더", "로그인하지 않아도"] {
        assert!(two.contains(words), "2절에 '{words}'가 없어요");
    }
    let wipe = section(&text, "## 지우기");
    let head = wipe.find("**자료까지 지우기**").expect("자료까지 지우기");
    let part = &wipe[head..];
    let at = |what: &str| part.find(what).unwrap_or_else(|| panic!("'{what}'가 없어요"));
    assert!(at("절대 하지 않아요") < at("GoodphoneInventory"), "지금 쓰는 서버에서는 안 한다는 말이 먼저예요");
    assert!(at("먼저 확인해요") < at("GoodphoneInventory"), "되살아난 것을 먼저 봐요");
    assert!(at("`지우기.cmd`") < at("GoodphoneInventory"));
    assert!(part.contains("휴지통을 비워요"));
    assert!(code_has("install/mod.rs", "DIR_NAME: &str = \"GoodphoneInventory\""), "폴더 이름이 코드와 달라요");
    // PC를 바꾼 뒤와 되살리기 연습 뒤: 본 PC를 확인한 다음 옛 PC(남는 PC)에서만 지워요.
    let moved = help_row(&text, "PC를 바꿔요");
    assert!(moved.contains("**옛 PC에서만**") && moved.contains("'자료까지 지우기'"), "{moved}");
    let drill = section(&text, "## 되살리기 연습");
    assert!(drill.contains("**남는 PC에서만**") && drill.contains("'자료까지 지우기'"));
    // 받은 백업 폴더도 확인한 뒤 지워요.
    let folder = help_row(&text, "출퇴근에 닿지 않는데 되살려야 해요");
    assert!(folder.contains("휴지통을 비워요") && folder.contains("데이터 폴더는 지우지 않아요"), "{folder}");
}

/// 설치 전 최종 점검(CFREAL-1 · 2 · OPSSAFE-3 · 4 · OPSINSTALL-2 · WINREAL-1 · PCADMIN-1 · 3 · GASREAL-1 · 3): 막혔을 때의 첫 길이
/// 정말 고쳐지는 길이에요.
#[test]
fn guide_final_check_before_install() {
    let text = read(GUIDE);
    // CFREAL-1: 밖에서 안 열리면 먼저 3절 4번(주소 짝 · Healthy), 그다음이 3절 0번이에요. 숫자마다 뜻이 있어요.
    let five = section(&text, "## 5. ");
    let from = five.find("[밖에서 닿는지 확인]").expect("5절 ③");
    let outside = &five[from..];
    for part in [outside, help_row(&text, "밖에서 안 열려요(530")] {
        let at = |what: &str| part.find(what).unwrap_or_else(|| panic!("'{what}'가 없어요: {part}"));
        assert!(at("3절 4번") < at("3절 0번"), "{part}");
        for words in ["530", "502", "Healthy", "`http://127.0.0.1:47180`", "빈칸"] {
            assert!(part.contains(words), "{words}: {part}");
        }
    }
    assert!(five.contains("502") && code_has("setup/setup.js", "밖에서 안 열려요("), "화면 글과 달라요");
    // 최종 점검 TEXT-6: 밖에서 열어 보지도 못한 것이면 3절을 다시 보지 않아요. 그 글을 5절 ③과 표에서 찾을 수 있어요.
    for words in ["출퇴근이 아직 이 주소를 몰라요", "밖에서 열리는지 확인하지 못했어요", "연결 안 됨"] {
        assert!(outside.contains(words), "{words}: {outside}");
        help_row(&text, words);
        assert!(code_has("setup/setup.js", words), "화면 글과 달라요: {words}");
    }
    let down = "재고 서버는 켜져 있는데 밖에서 주소가 안 열려요. 연결 프로그램을 확인해 주세요";
    let door = read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../attendance/Code.gs"));
    assert!(door.contains(down), "텔레그램 글과 달라요");
    let row = help_row(&text, down);
    assert!(row.contains("다시 시작") && row.contains("'멈춤'"), "{row}");
    // CFREAL-2: 고친 옛 PC가 다시 붙으면 PC 화면이 자꾸 로그아웃돼요. 인터넷부터 끊어요.
    let two = "재고 서버가 아닌 PC가 연결하고 있어요";
    assert!(door.contains(two), "텔레그램 글과 달라요");
    let both = help_row(&text, "연결이 둘");
    assert!(both.contains(two) && both.contains("로그아웃") && both.contains("인터넷을 끊고"), "{both}");
    let broken = help_row(&text, "PC가 고장 났어요");
    assert!(broken.contains("인터넷(랜선·와이파이)을 끊고") && broken.contains("`지우기.cmd`"), "{broken}");
    // OPSSAFE-3: 되살릴 때 [새로 시작]을 누르지 않아요.
    assert!(broken.contains("**[새로 시작]**은 누르지 않아요"), "{broken}");
    assert!(code_has("setup/setup.js", "\"새로 시작\""));
    // OPSSAFE-4: ⑤ [끝내기]를 누르기 전에는 백업을 하지 않아요.
    let stale = help_row(&text, "백업이 하루 넘게");
    assert!(stale.contains("**[끝내기]**") && stale.contains("'아직 설치 중이에요'"), "{stale}");
    assert!(code_has("setup/setup.js", "아직 설치 중이에요"));
    // OPSINSTALL-2: 파일 복사에서 막히면 한 번 더 해 봐요.
    let failed = text.lines().find(|l| l.contains("'설치를 마치지 못했어요: …'면")).expect("설치 실패 줄");
    assert!(failed.contains("'파일 복사'") && failed.contains("1분 뒤"), "{failed}");
    // WINREAL-1: 메뉴 2로 설치 화면이 비밀번호 없이 열리는지 설치하는 날 봐 두고, 폴더 창이 열릴 때의 길도 있어요.
    assert!(section(&text, "## 6. ").contains("메뉴 2를 한 번 해 봐요"));
    let key = help_row(&text, "연결 키를 바꿔야 해요");
    assert!(key.contains("폴더 창이 열리면") && key.contains("`http://127.0.0.1:47181`"), "{key}");
    assert!(help_row(&text, "출퇴근 연결 키가 달라요").contains("폴더 창"), "키가 이미 다를 때의 길");
    // PCADMIN-1 · 3: 켜 둔 화면이 언제 바뀌는지, 브라우저가 비밀번호를 저장할지 물으면 어떻게 하는지.
    for guide in [&text, &read(STAGE2_GUIDE)] {
        assert!(guide.contains("켜 둔 PC 화면은 다음에 로그인할 때 저절로 새 화면으로 바뀌어요"));
    }
    assert!(!read(STAGE2_GUIDE).contains("저절로 새로 열리지 않아요"));
    assert!(five.contains("**[안 함]**"));
    assert!(section(&read(SALES1), "## 2. ").contains("**[안 함]**"));
    // GASREAL-3 · 1: 구글이 잠깐 탈이 난 것이면 기다리면 풀려요. '휴지통으로 보냈어요'는 그날 안에 알려요.
    let old = help_row(&text, "출퇴근 코드가 예전 버전이에요");
    assert!(old.contains("10분 기다려도 그대로일 때만"), "{old}");
    let trash = read(ATTENDANCE);
    assert!(row_in(&trash, "휴지통으로 보냈어요").contains("오늘 안에"));
}

/// 설치 전 최종 고치기 두 번째(DOC3A): 그 뒤에 고친 설치 프로그램 · 서버 · 출퇴근의 글과 할 일이 설치 안내에 있어요.
#[test]
fn install_guide_follows_the_second_final_fixes() {
    let text = read(GUIDE);
    let four = section(&text, "## 4. ");
    let five = section(&text, "## 5. ");
    let six = section(&text, "## 6. ");
    let drill = section(&text, "## 되살리기 연습");
    let daily = section(&text, "## 평소에는");
    let help = section(&text, "## 문제 해결");
    let wipe = section(&text, "## 지우기");
    let mut m = Missing::default();

    // WINREAL-1: 메뉴 2에서 브라우저 대신 폴더 창이 뜨는 것은 개발자에게 알려요(검은 창도 그렇게 말해요).
    assert!(code_has("install/run.rs", "브라우저가 아니라 폴더 창이 떴으면 개발자에게 알려 주세요"));
    m.want("WINREAL-1 4절", line_in(four, "- **2** 연결 다시 하기"), &["폴더 창이 뜨면 개발자에게 알려요"]);
    m.want("WINREAL-1 6절", line_in(six, "메뉴 2를 한 번 해 봐요"), &["비밀번호 없이", "개발자에게"]);
    m.want("WINREAL-1 열쇠 줄", help_row(&text, "연결 키를 바꿔야 해요"), &["폴더 창이 열린 것은", "개발자에게 알려요"]);
    // OPSINSTALL-2: '파일 복사'에서 막히면 1분 뒤 한 번 더(메뉴가 나오면 1), 또 그러면 개발자에게.
    assert!(code_has("install/run.rs", "파일 복사") && code_has("main.rs", "설치를 마치지 못했어요: "));
    m.want(
        "OPSINSTALL-2",
        line_in(four, "'설치를 마치지 못했어요: …'면"),
        &["'파일 복사'", "1분 뒤", "메뉴가 나오면 **1**", "개발자에게"],
    );
    // WINREAL-3: 시계의 방아쇠는 처음 한 번만 지워요. 두 번째 설치부터 '(건너뜀)'이어도 괜찮아요.
    assert!(code_has("install/run.rs", "시계 맞추기 설정") && code_has("install/mod.rs", "\"triggerinfo\""));
    m.want("WINREAL-3", line_in(four, "`(건너뜀)`은"), &["'시계 맞추기 설정 … (건너뜀)'도 괜찮아요"]);
    // WINREAL-2: 멈춘 연결 프로그램은 서버가 스스로 다시 켜 봐요. 메뉴 1은 '없음'일 때만이에요(있는 것은 켜지 않아요).
    let down = help_row(&text, "재고 서버는 켜져 있는데 밖에서 주소가 안 열려요");
    for w in ["돌아가요", "멈춤", "없음", "연결 프로그램", "서버 상태"] {
        assert!(code_has("setup/setup.js", w), "설치 화면에 '{w}'가 없어요");
    }
    m.want("WINREAL-2", down, &["스스로 다시 켜 봐요", "'서버 상태' 표", "'없음'이면", "메뉴 **1**"]);
    // 못 켠 뒤 12시간이 지나면 다시 하고 예약 작업은 날마다 05:20에 떠요. 그래서 다음 날 새벽이면 꼭 한 번 더 해 봐요.
    // 그동안 밖에서 못 들어오니 기다리지 말라고 해요.
    assert!(
        code_has("cfupdate/mod.rs", "pub const RETRY_MS: i64 = 43_200_000;") && code_has("install/mod.rs", "\"05:20\""),
        "못 켠 뒤에 다시 하는 때를 바꿨으면 안내서의 '다음 날 새벽'과 이 시험도 같이 고쳐요"
    );
    m.want("WINREAL-2 다시 하는 때", down, &["안 되면 다음 날 새벽에", "기다리지 말고"]);
    // OPSSAFE-3: ②를 눌렀는데 출퇴근의 답이 늦은 글, 되살리기 목록(기다리는 때 · 백업한 때와 크기), 잘못 누른 [새로 시작].
    let late = "출퇴근에는 이 PC로 적었는데 아직 마무리가 안 됐어요";
    assert!(code_has("setup/setup.js", late) && code_has("setup/setup.js", "2분까지 걸릴 수 있어요"));
    m.want("OPSSAFE-3 5절", line_in(five, late), &["1분쯤 뒤", "관리자 비밀번호", "한 번 더"]);
    let broken = help_row(&text, "PC가 고장 났어요");
    m.want("OPSSAFE-3 고장 줄", broken, &["2분까지 걸릴 수 있어요", "백업한 때와 크기"]);
    // [새로 시작]과 [끝내기]를 다 누른 뒤에는 출퇴근이 아는 '지금' 판 번호가 빈 서버의 것이라, 골라져 있는 것이 그 빈 백업이에요. 그때 고를 것과
    // 고르는 칸을 말해요(아래의 백업 목록은 눌러도 골라지지 않아요). 설치를 마친 뒤에는 ⑤가 안 보여요. 정말 되살아나는지는 t45의
    // restore_after_finish_by_picking_the_old_backup 이 봐요.
    assert!(code_has("setup/setup.js", "option.selected = group.epoch === r.data.current_epoch;"));
    assert!(code_has("setup/page.html", "<label for=\"restore-epoch\">판 번호</label>"));
    assert!(code_has("setup/setup.js", "고른 백업은 아주 작아요("));
    assert!(code_has("setup/setup.js", "show(\"finish-box\", inside && !setupDone);"));
    m.want(
        "OPSSAFE-3 빈 백업",
        broken,
        &[
            "'판 번호' 칸",
            "크기가 눈에 띄게 작은 백업이면",
            "'고른 백업은 아주 작아요…'",
            "고장 나기 전에 만든 큰 백업을 골라요",
            "⑤ **[끝내기]**까지 눌렀어도",
            "로그인 칸이 보이면",
            "그 단추가 안 보이면 이미 끝낸 거예요",
        ],
    );
    m.want("OPSSAFE-3 연습", drill, &["2분까지 걸릴 수 있어요", "백업한 때와 크기"]);
    // SECPRIV-1 · 3: PC가 회사 밖으로 나가면 윈도우를 초기화해요. 메뉴 3 끝의 글과 안내서가 같은 일을 시켜요.
    assert!(code_has("install/run.rs", "(db-…, delta-…, photos-…)를 지우고 휴지통을 비워요"));
    assert!(code_has("install/mod.rs", "새 서버에서 예전 접수의 손님 이름이 보이는지 확인한 뒤 이 폴더를 지우고 휴지통을 비워요"));
    m.want("SECPRIV-1", wipe, &["회사 밖으로", "이 PC 초기화", "**[모든 항목 제거]**"]);
    // 윈도우의 [모든 항목 제거]는 처음에 파일만 지우고 드라이브는 정리하지 않아요. [설정 변경]에서 데이터 정리를 켜야 남이 되살리기 어려워요.
    m.want("SECPRIV-1 데이터 정리", wipe, &["**[설정 변경]**", "데이터 정리(드라이브 정리)를 **예**로", "파일만 지워서", "한두 시간"]);
    let reset: Vec<usize> = ["**[모든 항목 제거]**", "**[설정 변경]**", "데이터 정리(드라이브 정리)"].iter().filter_map(|w| wipe.find(w)).collect();
    m.hold("SECPRIV-1 데이터 정리", reset.len() == 3 && reset.windows(2).all(|w| w[0] < w[1]), "차례가 달라요");
    m.want("SECPRIV-1 고장 줄", broken, &["'자료까지 지우기'"]);
    // BRIDGE-1: [PC 옮기기]가 기다리는 글과, 접수 열쇠 때문에 시작하지 않은 글 둘.
    let moving = help_row(&text, "**PC를 바꿔요**");
    assert!(code_has("setup/setup.js", "옮길 준비를 하는 중이에요…"));
    for w in ["출퇴근에 다른 접수 열쇠가 있어서 옮기기를 시작하지 않았어요", "접수 열쇠를 출퇴근에 맡기지 못해서 옮기기를 시작하지 않았어요"] {
        assert!(code_has("setup/steps.rs", w), "steps.rs에 '{w}'가 없어요");
        m.want("BRIDGE-1", moving, &[w]);
    }
    assert!(pc_has("이 PC 열쇠 맡기기"));
    m.want("BRIDGE-1", moving, &["옮길 준비를 하는 중이에요…", "30초", "**[이 PC 열쇠 맡기기]**"]);
    // SRVCORE-1: 출퇴근에서 이름을 바꾼 뒤 재고 쪽에서 할 일.
    assert!(code_has("error.rs", "님 폰으로 등록돼 있어요") && repo_has("attendance/Admin.html", "id=\"hRename\">이름 바꾸기"));
    let renamed = line_in(help, "**[이름 바꾸기]**");
    m.want("SRVCORE-1", renamed, &["님 폰으로 등록돼 있어요", "**[명단 새로 받기]**", "**[저장]**", "**[해제]**", "새 이름으로"]);
    let order: Vec<usize> = ["[명단 새로 받기]", "[저장]", "[해제]", "새 이름으로 로그인"].iter().filter_map(|w| renamed.find(w)).collect();
    m.hold("SRVCORE-1", order.len() == 4 && order.windows(2).all(|w| w[0] < w[1]), "차례가 달라요");
    // TEXT-5: 설치 화면 ①과 관리자 비밀번호 칸의 글.
    assert!(code_has("setup/steps.rs", "연결 정보 한 줄이 맞지 않아요. 칸을 비우고(Ctrl+A → Delete)"));
    assert!(code_has("setup/mod.rs", "관리자 비밀번호를 넣어 주세요"));
    m.want("TEXT-5", help_row(&text, "연결 정보 한 줄이 맞지 않아요"), &["관리자 비밀번호를 넣어 주세요", "**Ctrl+A → Delete**"]);
    // CRASH-1: 새 판이 안 돼서 돌아간 뒤: 폰 입고는 저절로, PC에서 한 것은 다시, 접수는 장부 먼저.
    assert!(code_has("pc/notices.rs", "자료로 돌아갔어요(") && code_has("pc/notices.rs", "그 사이 접수는 판매 장부에서 먼저 찾아봐요"));
    m.want("CRASH-1", help_row(&text, "자료로 돌아갔어요("), &["다시 해요", "폰에서 저절로 다시 와요", "판매 장부에서 먼저 찾아봐요", "그 사이"]);
    // SLIPNO: 되살리거나 되돌린 날 접수번호가 뛰는 것은 고장이 아니에요.
    assert!(code_has("slip/store.rs", "SEQ_SKIP: i64 = 500"));
    m.want("SLIPNO", line_in(help, "접수번호가 갑자기 500"), &["고장이 아니에요", "개통실에 알려", "0001부터"]);
    // CFREAL-5: 클라우드플레어가 앱을 막은 글(와이파이 탓이 아니에요).
    let blocked = "서버 앞의 클라우드플레어가 앱을 막았어요. 와이파이 문제가 아니에요. 관리자에게 알려 주세요";
    assert!(repo_has("inventory/app/client/src/http.rs", blocked));
    m.want("CFREAL-5", line_in(help, blocked), &["3절 0번", "개발자에게"]);
    // ATTOPS-6: 구글의 실행 실패 메일. 출퇴근 안내서의 같은 줄과 말이 같아요.
    let mail = line_in(help, "Apps Script 실행 실패");
    for w in ["영어일 수 있어요", "10분마다 도는 일이 한 번 실패했다는 뜻이에요", "10분 뒤 저절로 다시 해요", "빨간 띠가 없으면 그대로 두세요", "며칠 이어서 오면"] {
        m.want("ATTOPS-6", mail, &[w]);
        m.want("ATTOPS-6 출퇴근 안내서", &read(ATTENDANCE), &[w]);
    }
    // NEWEYE-7: 되살리기 연습은 문을 닫은 뒤에 해요. 그동안 남는 PC에 들어간 것은 본 PC에 없어요(접수는 장부에만).
    m.want(
        "NEWEYE-7",
        drill,
        &["가게 문을 닫은 뒤에 해요", "새로 입고 · 확인 · 접수를 하지 않아요", "판매 장부에만 남아요", "다시 접수하지 마세요"],
    );
    // PAIR: 매장 짝은 처음 맞출 때 묻지 않아요. 바꾸거나 지울 때만 물어요.
    assert!(pc_has("짝을 맞췄어요") && pc_has("'짝 지우기'"));
    m.want("PAIR", line_in(five, "[설정 → ⑤ 매장 짝]"), &["처음 맞출 때는 묻지 않아요", "**[짝 지우기]**"]);
    // F5: 저절로 바뀌는 기능이 아직 없는 옛 화면은 처음 새 판으로 올린 날 한 번만 F5를 눌러요.
    m.want("F5", daily, &["처음 새 판으로 올린 날", "**F5**를 한 번"]);
    // LOGCHECK: 진짜 구글 드라이브에서 백업에 걸린 시간을 서버 기록에서 봐요(개발자가 보는 줄, 관리자 권한).
    assert!(code_has("config.rs", "\"logs\"") && code_has("ops/runlog.rs", "\"server-\""));
    let log = line_in(six, "op=backup_part");
    m.want("LOGCHECK", log, &["개발자", "관리자", "`logs`", "op=backup_list", "op=backup_done", "2분", "5분"]);
    m.done();
}

/// 설치 전 최종 고치기 두 번째(DOC3A): 판매 ① 안내가 고친 상담 화면과 같은 말을 해요.
#[test]
fn sales1_guide_follows_the_second_final_fixes() {
    let text = read(SALES1);
    let three = section(&text, "## 3. ");
    let mut m = Missing::default();
    // PCCONSULT-8: 할부 선납은 [손님 보기]에도 나와요.
    assert!(pc_has("`선납 현금 ${wonText(Q.sel.cash)}원`"));
    m.want("PCCONSULT-8", line_in(three, "**[손님 보기]**"), &["할부에 선납이 있으면", "'선납 현금 ○원'"]);
    // PCCONSULT-12: 돈 칸은 숫자와 '만'만 적은 글을 그 금액으로 읽고, 그 밖의 글은 숫자만 읽어요('30만5천'은 305).
    assert!(pc_has(r"/^\d{1,9}(\.\d+)?만$/.test(t)?String(wonSet(t)):v"));
    for label in ["'공시지원금 (고칠 수 있음)'", "'추가지원금(원)'", "'현금가(원)'", "'카드가(원)'", "'월 결합할인(원) · 자동'"] {
        assert!(pc_has(label), "상담 화면에 {label} 칸이 없어요");
    }
    m.want(
        "PCCONSULT-12",
        line_in(three, "'12.5만'"),
        &["공시지원금", "추가지원금", "현금가", "카드가", "월 결합할인", "'20만'", "'30만5천'", "숫자만 읽어요"],
    );
    // PCCONSULT-10: 다른 통신사를 봤다가 본래 통신사 줄로 돌아오면 다시 기기변경이에요(PC · 앱 같아요).
    let back = "if (S.car === chgCar && S.typ === 'mnp') {";
    let forget = "if (['sk', 'car', 'typ', 'devq'].includes(";
    for file in ["inventory/server/pc/view-consult.js", "inventory/app/ui/inv/consult.js"] {
        assert!(repo_has(file, back) && repo_has(file, forget), "{file}: 기기변경으로 되돌리는 줄이 없어요");
    }
    m.want(
        "PCCONSULT-10",
        line_in(section(&text, "## 4. "), "  7. 3사 비교에서"),
        &["본래 통신사 줄을 다시 누르면 기기변경으로 돌아와요", "판매구분 · 통신사 · 유형 · 단말을 손으로 바꿨으면"],
    );
    // SRVSALES-2: 카드 상세를 못 받은 날의 알림과, 한 번도 못 받은 카드.
    assert!(code_has("sales/fetch.rs", "{s} 카드 상세 {}개는 {} 자료예요"));
    assert!(code_has("sales/parse.rs", "NO_CARD_INFO: &str = \"자료 없음\"") && pc_has("brk('결제 구분', I.auto)"));
    m.want(
        "SRVSALES-2",
        line_in(section(&text, "## 문제 해결"), "카드 상세 ○개는 ○월 ○일 ○○:○○ 자료예요"),
        &["앞 자료", "'결제 구분'", "'자료 없음'", "카드사에 확인"],
    );
    // SRVSALES-1: 앞 공시를 쓴 단말이 한 통신사에 넷을 넘으면 알림이 한 줄로 묶이고, 누르면 단말 코드가 보여요(PC · 앱 같아요).
    assert!(code_has("sales/fetch.rs", "SUP_NOTES_SHOWN: usize = 4;") && code_has("sales/fetch.rs", "{s} 단말 {n}개 공시는 "));
    for file in ["inventory/server/pc/view-consult.js", "inventory/app/ui/inv/consult.js"] {
        assert!(repo_has(file, "h('summary', null, t), more.map("), "{file}: 눌러서 펼치는 알림이 없어요");
    }
    m.want(
        "SRVSALES-1",
        line_in(section(&text, "## 문제 해결"), "결과가 '일부 어제 자료'예요"),
        &["한 통신사에 넷을 넘으면 'SK 단말 ○개 공시는 …'처럼 한 줄로 묶여 나와요", "누르면 단말 코드가 보여요"],
    );
    // PCCONSULT-4: 저장한 요금제가 그날 자료에 없으면 다른 요금제로 열려요(금액도 달라져요).
    let gone = "저장한 요금제가 오늘 자료에 없어 ${now}(으)로 바뀌었어요";
    for file in ["inventory/server/pc/sales-text.js", "inventory/app/ui/inv/sales-text.js"] {
        assert!(repo_has(file, gone), "{file}: 요금제가 바뀌었다는 글이 없어요");
    }
    m.want("PCCONSULT-4", line_in(three, "- 즐겨찾기: 자주 쓰는"), &["'저장한 요금제가 오늘 자료에 없어 ○○(으)로 바뀌었어요'", "요금제를 다시 보고"]);
    m.done();
}

/// 설치 전 최종 고치기 두 번째(DOC3A): 판매 ② 안내가 고친 접수 화면 · 서버와 같은 말을 해요.
#[test]
fn sales2_guide_follows_the_second_final_fixes() {
    let text = read(SALES2);
    let seller = section(&text, "## 2. 판매사");
    let office = section(&text, "## 3. 개통실");
    let admin = section(&text, "## 4. 관리자");
    let table = section(&text, "## 5. 이럴 땐");
    let mut m = Missing::default();
    // APPSCAN-3: 두 대가 찍히면 칸에 넣지 않고, 찍힌 번호를 보여 주며 한 대만 찍으라고 해요.
    let two = "대가 찍혔어요(${[...found.keys()].join(' · ')}). 팔 폰 한 대만 찍어 주세요";
    assert!(repo_has("inventory/app/ui/inv/slip.js", two));
    m.want("APPSCAN-3", line_in(seller, "**[일련번호 찍기]**로"), &["**팔 폰 한 대만**", "칸에 넣지 않고", "'2대가 찍혔어요(찍힌 번호). 팔 폰 한 대만 찍어 주세요"]);
    // WX(MONEY-1): 할부 선납은 확인 한 장에 따로 나와요. HANDSELL-7 · PCSLIP-4: 알리기만 하고 막지 않는 줄 둘.
    assert!(pc_has("if (s.pay !== '현금' && Number(s.cash) > 0) add('선납 현금', won(s.cash) + '원');"));
    m.want("WX", line_in(seller, "5. 다시 **[접수]**"), &["할부에 선납이 있으면 '선납 현금' 줄도"]);
    for said in ["전 통신사가 새 통신사와 같아요. 기변이 아닌지 봐 주세요", "이 들어가요. 아니면 상담에서 보험을 빼 주세요"] {
        assert!(pc_has(said), "화면에 없어요: {said}");
        m.want("확인 한 장의 알림", seller, &[said]);
    }
    // WX(HANDSELL-2): 다음 손님으로 넘어갈 때 앞 손님의 약속 글은 비우고 한 줄로 알려요(폰 앱 · PC 같아요).
    assert!(pc_has("note: `앞 손님 때 적은 ") && pc_has("글은 상담에서 지웠어요. 이 손님과도 약속했으면 다시 적어 주세요."));
    for (id, line) in [("WX 폰 앱", "6. 끝나면 접수번호와 장부 상태"), ("WX PC", "단추 옆에 **[새 손님 접수]**가 있어요")] {
        let line = line_in(seller, line);
        m.want(id, line, &["변경판매 · 추가판매 글은 비우고(판매구분을 바꿔 안 보이던 칸도요)", "한 줄로 알려요", "이 손님과도 약속했으면 다시 적어요"]);
        let order = [line.find("위 상담은 그대로 있어요"), line.find("변경판매 · 추가판매 글은 비우고")];
        m.hold(id, order[0] < order[1], "'그대로 있어요' 뒤에 비우는 것을 말해요");
    }
    // PCSLIP-2 · 8(와 공시 고침 · 변경판매): 특이사항 맨 앞에 프로그램이 붙이는 표시 다섯.
    for (code, said) in [
        ("`[공시 고침: ${supAmt(edit)}]`", "[공시 고침: 자료 ○원 → ○원]"),
        ("`[변경판매: ${chg}]`", "[변경판매: …]"),
        ("`[제휴카드 카드가 ${won(s.cardAmt)}원]`", "[제휴카드 카드가 ○원]"),
        ("`[추가판매: ${more}]`", "[추가판매: …]"),
        ("`[TV2 셋톱: ${s.a3}]`", "[TV2 셋톱: …]"),
    ] {
        assert!(pc_has(code), "화면에 없어요: {code}");
        m.want("PCSLIP-2 · 8", office, &[said]);
    }
    m.want("PCSLIP-2 · 8", line_in(office, "특이사항 맨 앞"), &["프로그램이 붙인 표시", "장부에 따로 칸이 없는 값", "꼭 봐요"]);
    // SRVSLIP-1: 드롭다운을 '경고 표시'로 바꾸는 일이 [연결]과 첫 시험 접수보다 먼저예요. 멈춘 접수는 옛 이름 그대로 가요.
    let at = |w: &str| admin.find(w).unwrap_or(usize::MAX);
    let swap = at("'경고 표시'로 바꿔요");
    m.hold("SRVSLIP-1", swap < at("**[연결]**") && swap < at("시험 접수를 하나"), "'경고 표시'가 첫 시험 접수보다 먼저예요");
    m.want(
        "SRVSLIP-1",
        line_in(table, "장부가 값을 받지 않는 것 같아요"),
        &["**경고 표시**", "**[다시 넣기]**", "옛 이름 그대로 가요", "⑭는 다음 접수부터"],
    );
    m.want("SRVSLIP-1 설치 안내", line_in(&read(GUIDE), "- **판매 ②**(손님 접수"), &["첫 시험 접수를 하기 전에", "'경고 표시'"]);
    // SRVSLIP-2: 못 넣은 접수를 장부에 손으로 적으면 두 줄이 돼요.
    assert!(pc_has("장부에 손으로 적지 마세요. 풀리면 서버가 저절로 넣어요"));
    m.want("SRVSLIP-2", line_in(office, "**장부에 손으로 적지 마세요.**"), &["둘 중 하나를 지워요", "지워도 다시 들어가지 않아요"]);
    // SRVSLIP-5: [다시 넣기]의 답은 못 넣었다고 단정하지 않아요.
    assert!(pc_has("`아직 장부에 안 들어갔어요${why}. 30초쯤 뒤 목록을 다시 봐 주세요`"));
    m.want("SRVSLIP-5", line_in(office, "**못 넣은 접수**"), &["'아직 장부에 안 들어갔어요", "30초쯤 뒤 목록을 다시 봐 주세요'", "**[새로 보기]**"]);
    // SRVSLIP-X1: 출퇴근 연결이 끊긴 것은 저절로 다시 넣어요. 오래 가면 볼 곳은 [서버 상태]의 '출퇴근 연결' 줄이에요.
    assert!(pc_has("`출퇴근 연결: ${doorText(code)}. 풀리면 저절로 다시 넣어요`"));
    assert!(pc_has("{ id: 'status', label: '서버 상태' }") && pc_has("['출퇴근 연결', doorText(door.state)"));
    m.want("SRVSLIP-X1", line_in(table, "출퇴근 연결: …"), &["풀리면 저절로 다시 넣어요", "그대로 두면", "**[서버 상태]**의 '출퇴근 연결'"]);
    // ATTDOOR-1: 시험 줄은 칸만 비우지 말고 줄째 지워요(깔린 식이 남게).
    m.want("ATTDOOR-1", line_in(admin, "시험 줄을 지울 때는"), &["줄 번호를 오른쪽 클릭 → [행 삭제]", "Delete 키로 칸만 비우지 않아요"]);
    m.done();
}

/// 설치 전 최종 고치기 두 번째(DOC3A): 판매 ③ 안내가 고친 인쇄 창 · 장 확인 화면과 같은 말을 해요.
#[test]
fn sales3_guide_follows_the_second_final_fixes() {
    let text = read(SALES3);
    let first = section(&text, "## 2. 처음 한 번");
    let print = section(&text, "## 3. 서식지 인쇄하기");
    let check = section(&text, "## 5. 칸이 어긋나면");
    let mut m = Missing::default();
    // PCSLIP-3 · LEFT-4: 인쇄한 뒤 바꾸면 다시 묻는 값. 비운 채 인쇄한 전 통신사는 대리점 · 일련번호처럼 묻지 않아요.
    let asks = line_in(print, "'인쇄한 서식지와 달라요: …'");
    for (code, said) in [
        ("'전 통신사': S.typ === 'mnp'", "전 통신사"),
        ("원스톱: S.onestop === 'ON'", "원스톱"),
        ("추가판매: String(c.wextra", "추가판매"),
        ("if (place) diff.push('매장');", "매장"),
        ("diff.push('판매자')", "판매자"),
    ] {
        assert!(pc_has(code), "화면에 없어요: {code}");
        m.want("PCSLIP-3", asks, &[said]);
    }
    m.want("PCSLIP-3", asks, &["비어 있던 대리점·전 통신사·일련번호"]);
    // HANDSELL-6: 매장을 모르면 '매장 고르기'로 열리고, 고르기 전에는 [인쇄]가 잠겨요.
    assert!(pc_has("PICK_STORE: '매장 고르기'") && pc_has("NEED_STORE: '매장을 골라 주세요'"));
    m.want("HANDSELL-6", line_in(print, "매장은 오늘 출근한 매장으로"), &["출근을 찍기 전이거나", "'매장 고르기'", "매장을 골라야 **[인쇄 (○장)]**이 눌려요"]);
    // SAVE: 다른 사람이 먼저 저장한 장은 덮어쓰지 않고 알려요. 서식지 설정은 틀린 칸에 빨간 테두리를 보여요.
    assert!(pc_has("그 사이 ${theirs.by}님이 이 장을 저장했어요. 새 값을 보고 다시 눌러 주세요${typedText(at, at.saved)}") && pc_has("` · 적던 것: ${"));
    m.want(
        "SAVE",
        line_in(check, "님이 이 장을 저장했어요"),
        &["다른 사람이 먼저 저장했으면", "새 값을 보고 다시 눌러 주세요", "**[맞음]**", "**[고칠 것]**", "'적던 것: …'"],
    );
    // SEAMPC-8: 저장하지 않고 다른 장으로 가면 묻고, 떠난 뒤 저장이 안 되면 어느 장의 무엇인지 알려요.
    assert!(pc_has("장에 저장하지 않은 옮긴 양이나 메모가 있어요. 버리고 다른 장을 볼까요?") && pc_has("${doc.n} ${at.page + 1}장: ${why}${typedText(sent, at.saved)}"));
    m.want("SEAMPC-8", line_in(check, "저장하지 않고 다른 장을 누르면"), &["버리고 갈지 먼저 물어요", "어느 장의 무엇이 저장되지 않았는지", "그 장을 다시 열어"]);
    assert!(pc_has("notSaved(wrongCell(e.field, body));") && pc_has("cell.setAttribute('aria-invalid', 'true');"));
    m.want("SAVE", line_in(first, "**서식지 설정**"), &["저장되지 않으면 틀린 칸에 빨간 테두리가 보여요", "그 칸을 고치고 **[저장]**을 다시 눌러요"]);
    m.done();
}

/// 설치 전 최종 고치기 두 번째(DOC3A): 판매 ④ 안내가 고친 단가표 칸 · 올린 결과와 같은 말을 해요.
#[test]
fn sales4_guide_follows_the_second_final_fixes() {
    let text = read(SALES4);
    let first = section(&text, "## 2. ");
    let consult = section(&text, "## 3. ");
    let slip = section(&text, "## 4. ");
    let mut m = Missing::default();
    // SRVSALES-5: 이름이 같은데 값이 다른 두 줄은 읽지 않아요. 흔한 꼴(세 통신사 칸의 이름이 다 같음)이면 한 통신사 값만 달라도 줄째 빠져요
    // (t97의 same_name_of_one_carrier_is_checked). 결과 줄에는 어느 통신사인지 안 나와요. 엑셀에서 하나로 고쳐 다시 올려요.
    assert!(code_has("price/parse.rs", "DUP_DIFF: &str = \"같은 이름인데 값이 달라요\""));
    assert!(
        code_has("price/parse.rs", "} else if let Some(i) = kept.iter().position(|k| k.names == pr.names) {"),
        "이름이 다 같은 두 줄을 줄째 빼지 않게 고쳤으면 안내서의 이 줄과 이 시험도 같이 고쳐요"
    );
    m.want(
        "SRVSALES-5",
        line_in(first, "'같은 이름인데 값이 달라요'"),
        &["그 두 줄은 읽지 않았어요", "한 통신사 값만 달라도 세 통신사 값이 모두 빠져요", "엑셀에서 하나로 고쳐 다시 올려요"],
    );
    // SRVSALES-3: 이름 끝의 중가 · 저가 · 금액은 떼고 같은 기종으로 봐요. 앞에 빈칸이 없으면 떼지 않아요.
    assert!(pc_has(r"const TIER = /\s+(?:(?:중가|저가)\s*"));
    m.want("SRVSALES-3", line_in(consult, "**조건**에서 줄을 골라요"), &["'중가' · '저가' · '69,000원'", "같은 기종의 조건으로 보여요", "띄어쓰기 없이 붙은 이름은 떼지 않아요"]);
    // PCCONSULT-5: 손으로 체크한 뒤에도 상담에서 고르거나 뺀 부가는 따라가요.
    assert!(pc_has("else for (const n of Object.keys(init)) if (s.init && s.init[n] !== init[n]) s.joined[n] = init[n];"));
    m.want("PCCONSULT-5", line_in(consult, "3. **부가서비스**"), &["손으로 체크한 뒤에도", "상담에서 고르거나 뺀 부가는 따라가요"]);
    // PCCONSULT-1: 즐겨찾기 · 최근 견적을 불러와도 새 판으로 바뀌어요(앱 · PC 같아요). 올리는 관리자 줄도 같은 말이에요.
    for file in ["inventory/server/pc/view-consult.js", "inventory/app/ui/inv/consult.js"] {
        let code = read(&format!("{}/../../{file}", env!("CARGO_MANIFEST_DIR")));
        m.hold("PCCONSULT-1", code.matches("PB.reset();").count() >= 3, &format!("{file}: [새 상담] · 즐겨찾기 · 최근 견적 모두 새 판으로"));
    }
    m.want("PCCONSULT-1", line_in(consult, "'새 단가표가 있어요'"), &["즐겨찾기 · 최근 견적을 **[불러오기]**", "새 판으로 바뀌어요"]);
    // 판매4 경고: 단가표 이름의 월정액과 그 통신사 조건의 월정액이 다른 줄. 노란 줄로 먼저 보이는 것은 넷이에요.
    assert!(pc_has("원으로 적혀 있어요. 상담 요금제에 맞는지 확인해 주세요`"));
    m.want(
        "월정액 경고",
        slip,
        &["'고른 단가표 줄은 이름에 월 ○○원, 조건에 월 ○○원으로 적혀 있어요. 상담 요금제에 맞는지 확인해 주세요'", "위 네 줄은 상담 단가표 칸의"],
    );
    m.done();
}

const SPECS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/superpowers/specs");

/// 주소 속 자리 글(`{batch_id}` · `{id}`)을 모두 `{}`로: 문서와 코드가 자리 이름을 달리 적어도 견줘요.
fn holes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('{') {
        out.push_str(&rest[..=at]);
        rest = &rest[at + 1..];
        let end = rest.bytes().take_while(|b| b.is_ascii_alphanumeric() || *b == b'_').count();
        if end > 0 && rest[end..].starts_with('}') {
            rest = &rest[end..];
        }
    }
    out.push_str(rest);
    out
}

/// 문서에 `{메서드} {주소}`가 적혀 있는지. 한 줄에 `POST devices/{}/approve` · `reject`처럼 끝 토막만 이어 적은 것도 돼요.
fn names_address(docs: &str, own: &str, method: &str, path: &str) -> bool {
    let whole = |line: &str, words: &str| {
        line.match_indices(words).any(|(at, _)| {
            !line[at + words.len()..].starts_with(|c: char| c.is_ascii_alphanumeric() || "_-/{.".contains(c))
        })
    };
    let heads: Vec<String> = ["", "/", own, own.trim_start_matches('/')].iter().map(|pre| format!("{method} {pre}")).collect();
    docs.lines().any(|line| {
        heads.iter().any(|head| {
            whole(line, &format!("{head}{path}"))
                || path.rsplit_once('/').is_some_and(|(up, last)| {
                    line.find(&format!("{head}{up}/")).is_some_and(|at| line[at..].contains(&format!("`{last}`")))
                })
        })
    })
}

/// 약속문서(DOC3A): 서버의 모든 주소가 약속 · 설계 문서에 적혀 있어요. 코드에 주소를 더하고 문서에 안 적으면 떨어져요.
#[test]
fn contracts_name_every_address() {
    let mut docs = String::new();
    for e in fs::read_dir(SPECS).unwrap() {
        let p = e.unwrap().path();
        if p.extension().is_some_and(|x| x == "md") {
            docs.push_str(&holes(&read(p.to_str().unwrap())));
            docs.push('\n');
        }
    }
    let mut missing = Vec::new();
    for (own, list) in [("/pc/api/", goodphone_server::pc::route_list()), ("/api/v1/", goodphone_server::api_v1::route_list())] {
        assert!(list.len() > 20, "{own} 주소가 {}개뿐이에요", list.len());
        for (method, path) in list {
            if !names_address(&docs, own, method, &holes(path.trim_start_matches('/'))) {
                missing.push(format!("{method} {own}{}", path.trim_start_matches('/')));
            }
        }
    }
    assert!(missing.is_empty(), "약속 · 설계 문서에 없는 주소: {missing:#?}");
}

/// 약속문서(DOC3A): 서버의 실패 코드(`src/error.rs`의 표)도 모두 약속 · 설계 문서에 적혀 있어요.
#[test]
fn contracts_name_every_error_code() {
    let docs: String = fs::read_dir(SPECS)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "md"))
        .map(|p| read(p.to_str().unwrap()))
        .collect();
    let table = read(concat!(env!("CARGO_MANIFEST_DIR"), "/src/error.rs"));
    let codes: Vec<&str> = table.split("=> (").skip(1).filter_map(|x| x.trim_start().strip_prefix('"')?.split('"').next()).collect();
    assert!(codes.len() > 50, "{codes:?}");
    let missing: Vec<&&str> = codes.iter().filter(|c| !docs.contains(&format!("`{c}`"))).collect();
    assert!(missing.is_empty(), "약속 · 설계 문서에 없는 실패 코드: {missing:?}");
}

/// 약속문서(DOC3A): 고친 규칙이 설계 문서에 옛 말로 남아 있지 않아요(판매 ④ 5장의 줄 고르기 · 부가 체크, 판매 ① 5-1의 공시를 못 받은 단말).
#[test]
fn designs_follow_the_second_final_fixes() {
    let price = read(&format!("{SPECS}/2026-12-19-sales4-price-design.md"));
    let consult = read(&format!("{SPECS}/2026-12-16-sales1-consult-design.md"));
    let mut m = Missing::default();
    // 줄 고르기: 이름 끝에 적힌 금액이 먼저이고, 그다음이 블록 머리의 월정액이에요.
    assert!(pc_has("const fee = tierFee(name) ?? top;"));
    assert!(pc_has("return rows.find(r => r.fee === planFee) || rows.find(r => r.alt === planFee) || rows[0];"));
    let pick = line_in(&price, "- **줄 고르기**");
    m.want("줄 고르기", pick, &["**이름 끝에 적힌 금액이 먼저**", "없으면 그 블록 조건의 월정액", "둘이 다르면", "맨 위 블록의 줄"]);
    m.hold("줄 고르기", !pick.contains("**그 블록 조건의 월정액이 상담에서 고른 요금제 월정액과 같은 줄**"), "블록 조건만 보던 옛 규칙이 없어요");
    // SRVSALES-3: 이름 끝의 중가 · 저가 · 금액은 떼고 견줘요(앞에 빈칸이 있을 때만).
    m.want("SRVSALES-3", line_in(&price, "  - 자동: 두 이름을 다듬어 맞춰요."), &["이름 끝에 빈칸을 두고 붙은 `중가` · `저가` · `69,000원`은 떼고 견줘요"]);
    // PCCONSULT-5: 손으로 체크한 뒤에도 상담에서 고르거나 뺀 부가는 따라가요.
    m.want("PCCONSULT-5", line_in(&price, "- **부가 체크 처음 값**"), &["손으로 바꾼 뒤에도 상담에서 고르거나 뺀 그 부가는 따라가요"]);
    // 월정액이 두 가지로 적힌 줄의 알림.
    m.want("월정액 알림", line_in(&price, "  - 상담 요금제가 고른 조건의 월정액보다 낮거나"), &["이름의 월정액과 블록 조건의 월정액이 달라 한쪽에만 맞거나"]);
    // 앱도 같은 답을 받아요(칸 이름만 달라요).
    assert!(code_has("price/api.rs", "answer(&st, place, have, \"book\").await"));
    m.want("앱 단가표", line_in(&price, "`GET /api/v1/price?have=<표지>`"), &["`table.book`", "사람 열쇠"]);
    // SRVSALES-1 · 2차 점검 SRVREST-2: 공시를 못 받은 단말은 빼지 않고 앞 자료 공시를 써요.
    assert!(code_has("sales/fetch.rs", "if lost * 3 > devs.len() {"));
    assert!(code_has("sales/fetch.rs", "parse::keep_prev_sups(&mut val, &input, pc)"));
    let after = section(&consult, "다 받은 뒤 판단");
    m.hold("공시", !after.contains("못 받은 단말만 빼고 갱신해요"), "단말을 빼던 옛 규칙이 없어요");
    m.want("공시", after, &["1/3 이하로 못 받았으면, 못 받은 단말만 **어제 공시**를 쓰고", "상담 화면에 알려요", "그 통신사를 통째로 어제 자료로"]);
    m.done();
}

/// 설치 전 최종 고치기 두 번째(DOC3A ATTNEW): 출퇴근 안내서가 새 알림 · 밤 요약 · setup 끝 글을 코드와 같은 말로 알려 줘요.
#[test]
fn attendance_readme_follows_the_second_final_fixes() {
    let text = read(ATTENDANCE);
    let night = section(&text, "\n## 하루 마감 정리 (자동, 밤 11시 30분)");
    let door = section(&text, "\n## 재고 서버 연결 (재고 서버를 쓸 때만)");
    let help = section(&text, "\n## 문제 해결");
    let mut m = Missing::default();
    // ① 저절로 못 하는 밤을 사장님께 한 번 알려요. 새 코드를 처음 돌리면 앞서 빠진 밤도 한 번 와요(closeLost = 알린 마지막 밤).
    assert!(repo_has("attendance/Code.gs", "notify_(set, '밤 마감을 못 한 날이 있어요',"));
    assert!(repo_has("attendance/Code.gs", "d > (sent.closeLost || '')"));
    m.want(
        "밤 마감을 못 한 날",
        line_in(help, "\"밤 마감을 못 한 날이 있어요\" 알림"),
        &["저절로는 안 해요", "'하루 마감 정리'", "`결근?`", "`적립`", "새 코드를 넣은 바로 뒤에도 한 번 올 수 있어요", "같은 날짜로 또 오지는 않아요"],
    );
    m.want("하루 마감 정리", line_in(night, "`밤 마감을 못 한 날이 있어요`"), &["이미 마감한 달의 날짜도 알려요", "**[마감 취소]** → 고치기 → 다시 **[마감하기]**"]);
    // ② 밤 요약: 대타 · 외근 · 지원이 적힌 칸은 그대로 두고 기록이 없다고 알려요(하루 마감 정리 절에 이미 있어요).
    assert!(repo_has("attendance/Code.gs", "add('대타·외근·지원 등이 적힌 날인데 출퇴근 기록 없음', res.kept"));
    m.want("밤 요약", line_in(night, "칸에 `대타`·`외근`·지원 매장처럼"), &["**칸을 그대로 두고**", "사장님께 출퇴근 기록이 없다고 알려요", "결근으로 바꿔 주세요"]);
    // ③ setup 끝 글은 시트에 60초 떠 있어요. 실행 로그에는 남아요. 끝의 두 갈래('이미 쓰고 있으면' · '처음이면')는 안내의 3번과 같은 말이에요.
    assert!(repo_has("attendance/Code.gs", "이미 쓰고 있으면 배포 → 배포 관리 → 연필 → 버전: 새 버전 → 배포를 눌러 주세요"));
    assert!(repo_has("attendance/Code.gs", "새 배포 → 웹 앱으로 배포하세요.', 60);"));
    m.want(
        "setup 끝 글",
        line_in(door, "2. 위쪽 함수 고르는 칸에서 `setup`을 고르고"),
        &["'설정 완료!'", "시트의 글은 1분쯤 뒤에 사라지고, 실행 로그의 글은 남아 있어요", "'처음이면 … 웹 앱으로 배포하세요'는 처음 설치할 때 얘기예요"],
    );
    // ATTHR-6: 이제 돌려보내거나 퇴사로 취소된 요청의 사진도 휴지통으로 가요. 그 전에 남은 사진은 한 번 직접 지워요(건강 정보).
    assert!(repo_has("attendance/Code.gs", "/** 거절·취소(퇴사 정리도)·돌려보낸 요청의 증빙 사진을 휴지통으로"));
    assert!(repo_has("attendance/Code.gs", "r.state = '돌려보냄';") && repo_has("attendance/Code.gs", "r.done = stamp + ' 퇴사';"));
    assert!(repo_has("attendance/Code.gs", "first.date + ' ' + p.name + ' ' + (KIND_NAME[first.kind] || first.kind)"));
    assert!(repo_has("attendance/Code.gs", "여러 날 신청은 사진 한 장을 같이 써요"));
    // 같은 사진(증빙 칸의 주소)을 쓰는 다른 요청이 대기 · 수락 · 승인이면 코드도 사진을 남겨요. 손으로 지울 때도 같은 조건이에요.
    assert!(repo_has("attendance/Code.gs", "proofId_(q.proof) === fid && /대기|수락|승인/.test(q.state)"));
    m.want(
        "ATTHR-6",
        line_in(help, "- **[출퇴근 증빙] 폴더에"),
        &["점장이 돌려보낸 요청", "퇴사로 취소된 요청", "저절로 휴지통으로", "한 번만 직접 지워 주세요", "날짜·이름·종류", "`돌려보냄`·`취소`", "`증빙` 칸의 주소가 같아요", "`대기`·`수락`·`승인`인 날이 하나라도 있으면 지우지 않아요"],
    );
    m.done();
}

// ── 늦게 합쳐진 고침의 글(DOC3L) ──

/// LATE-APP: 뒤로 가기 · 키보드 · 아주 오래된 폰의 안내 · 출근 전 위치 글 · 비워지는 칸 · 기다리는 글을 안내들이 앱 화면 글 그대로 말해요.
#[test]
fn guides_follow_the_late_app_fixes() {
    const UI: &str = "inventory/app/ui";
    let app = read(APP_GUIDE);
    let top = &app[..app.find("\n## 1. ").expect("1절 앞")];
    let one = section(&app, "\n## 1. ");
    let intake = section(&app, "\n## 3. ");
    let mut m = Missing::default();

    // 뒤로 가기: 첫 화면과 로그인 화면에서는 앱을 끝내지 않고 물러나요. 그래서 '완전히 껐다가'는 최근 앱 목록에서 밀어야 돼요.
    assert!(repo_has("inventory/app/plugins/boxscan/android/src/main/java/BackPress.kt", "leave = { activity.moveTaskToBack(true) },"));
    m.want("뒤로 가기", line_in(top, "앱이 꺼지지 않고 뒤로 물러나기만"), &["첫 화면", "뒤로 가기", "보던 화면 그대로"]);
    let off = "앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜";
    assert!(repo_has(&format!("{UI}/inv/intake.js"), off) && repo_has("inventory/app/src-tauri/src/inv.rs", &format!("{off} 주세요")));
    m.want("완전히 끄기", line_in(top, &format!("'{off} 주세요'")), &["밀어서 끈 다음 다시 켜요", "뒤로 가기로는 꺼지지 않아요"]);
    // 키보드: 앱 틀이 키보드만큼 자리를 비우고, 그래도 가려진 칸은 화면이 데려와요.
    let shell = "inventory/app/src-tauri/gen/android/app/src/main/java/kr/goodphone/inventory/MainActivity.kt";
    assert!(repo_has(shell, "padForWebPage(findViewById(android.R.id.content))"));
    assert!(repo_has(&format!("{UI}/inv/dom.js"), "export function showTyped() {"));
    m.want("키보드", line_in(top, "키보드가 올라와도"), &["치는 칸", "맨 아래 단추", "키보드 위에"]);

    // 아주 오래된 폰: 화면 글을 index.html에서 그대로 가져와 견줘요.
    let html = read(concat!(env!("CARGO_MANIFEST_DIR"), "/../app/ui/index.html"));
    let note = &html[html.find("<p id=\"old-webview\"").expect("옛 웹뷰 안내")..];
    let note = &note[note.find('>').expect("여는 꺾쇠") + 1..note.find("</p>").expect("닫는 꺾쇠")];
    assert!(note.contains("WebView") && note.contains("Chrome"), "{note}");
    assert!(repo_has(&format!("{UI}/old-webview.js"), "note.hidden = false;\n  }, 5000);"));
    m.want("오래된 폰", line_in(one, &format!("'{note}'")), &["앱을 켜고"]);
    let after = &one[one.find(note).unwrap_or(one.len())..];
    m.want(
        "오래된 폰 할 일",
        after,
        &["**Android System WebView**", "**Chrome**", "**[업데이트]**", "최근 앱 목록에서 이 앱을 밀어서", "앱을 지우지 않아요", "저절로 없어지면", "캡처해서 보내 주세요"],
    );

    // 비밀번호 칸은 앱을 떠나면 비워져요(폰을 넘겨받은 사람이 그대로 들어가지 않게).
    assert!(repo_has(&format!("{UI}/inv/main.js"), "for (const id of ['login-pin', 'person-pin']) $(id).value = '';"));
    m.want("비밀번호 칸", line_in(section(&app, "\n## 2. "), "다른 앱에 다녀오면"), &["비밀번호 칸", "비워져", "다시 넣어요"]);

    // 오늘 출근을 안 찍었으면 위치를 골라도 서버가 안 받아요. 찍은 뒤에는 [등록]할 때 서버가 출퇴근에 새로 물어요.
    let js = format!("{UI}/inv/intake.js");
    let not_in = "아직 출근을 안 찍었어요. 출퇴근 앱에서 출근을 찍고 [등록]해 주세요";
    let no_today = "오늘 근무 위치를 아직 못 받았어요";
    let by_server = "(등록할 때 오늘 근무 매장으로 정해져요)";
    assert!(repo_has(&js, &format!("const NOT_IN = '{not_in}';")));
    assert!(repo_has(&js, &format!("const NO_TODAY_WORK = '{no_today}';")) && repo_has(&js, &format!("`${{NO_TODAY_WORK}}{by_server}`")));
    assert!(code_has("intake/place.rs", "Att::NotWorking { .. } if !i.late => Err(PlaceErr::NotWorking),"));
    assert!(code_has("intake/place.rs", "match work::fresh(st, &person.name, at).await {"));
    let step1 = &intake[intake.find("**입고 1/3").expect("1/3")..intake.find("**입고 2/3").expect("2/3")];
    let step3 = &intake[intake.find("**입고 3/3").expect("3/3")..];
    m.want(
        "출근 전",
        line_in(step1, &format!("'{not_in}'")),
        &["출근부터 찍어요", "위치를 골라도", "'출근부터 찍어 주세요'", "이 글이 남아 있어도 [등록]하면 돼요"],
    );
    m.want("근무를 못 받음", line_in(step1, &format!("'{no_today}{by_server}'")), &["그대로 하면 돼요", "서버가 오늘 근무 매장으로"]);
    // 3/3의 '근무 위치를 몰라요'는 이제 매장 짝이 없거나 공용 폰이 누구 것인지 잊었을 때만 나와요. 등록한 뒤에는 서버가 정한 매장이 보여요.
    assert!(repo_has(&js, "if (!work || work.unmapped || (work.working && !work.place_name)) return '근무 위치를 몰라요';"));
    assert!(repo_has(&js, "if (place) $('register-place').textContent = `위치: ${place}`;"));
    let unknown = line_in(step3, "'위치: 근무 위치를 몰라요'");
    m.want("이어지지 않은 매장", unknown, &["재고 위치와 이어지지 않", "**[← 2/3으로]** → **[← 1/3으로]**", "위치와 사유"]);
    m.hold("이어지지 않은 매장", !unknown.contains("출근을 찍었는지"), "출근 전에는 이 글이 아니라 '아직 출근을 안 찍었어요. …'가 나와요");
    m.want("3/3의 출근 전 글", line_in(step3, "'아직 출근을 안 찍었어요. …'"), &["1/3에 적은 대로"]);
    m.want("등록 뒤 위치", line_in(step3, "등록한 뒤에는"), &["'위치' 줄", "들어간 매장"]);

    // [번호 찾기]: 한 줄에 여럿 적어도 되고, 열 때마다 비워져요.
    let find = section(&app, "\n## 5. ");
    assert!(repo_has(&format!("{UI}/inv/lookup.js"), "const { numbers, dropped, unsure } = askNumbers(text);"));
    assert!(repo_has(&format!("{UI}/inv/lookup.js"), "find(numbers, leftOut(dropped, won, rrn, unsure));"));
    assert!(repo_has(&format!("{UI}/inv/lookup.js"), "$('lookup-text').value = '';\n  say($('lookup-msg'), '');\n  fill($('lookup-results'));"));
    m.want("번호 여럿", line_in(find, "쉼표나 빈칸으로"), &["하나씩 따로 찾아요"]);
    m.want("번호 찾기 비우기", line_in(find, "열 때마다"), &["앞에서 찾던 번호와 답은 비워져"]);
    assert!(repo_has(&format!("{UI}/inv/lookup.js"), "주민번호일 수 있어서 ${unsure}개는 안 찾았어요. 폰 번호면 그 번호만 붙여 주세요"));
    m.want("주민번호일 수 있는 번호", line_in(find, "'주민번호일 수 있어서 1개는 안 찾았어요. 폰 번호면 그 번호만 붙여 주세요'"), &["손님 글이 섞여서", "그 번호만 다시 붙여요"]);

    // [로그아웃]: 누르면 기다리는 글이 보여요(사진을 올리는 중이면 길어요).
    let out = "로그아웃하는 중이에요…";
    assert!(repo_has(&format!("{UI}/inv/settings.js"), &format!("const LOGOUT_WAIT = '{out}';")));
    m.want("로그아웃 기다림", line_in(section(&app, "\n## 6. "), &format!("'{out}'")), &["다시 누르지 않고", "2분까지"]);

    // 2단계 안내: 뺀 바로 뒤에 누른 단추, 방금 보낸 폰, 못 찾은 모델.
    let two = read(STAGE2_GUIDE);
    let act = section(&two, "\n## 2. ");
    let act_js = format!("{UI}/inv/act.js");
    let pulled = "방금 뺀 폰이 있어서 보내지 않았어요. 줄을 새로 그린 뒤 다시 눌러 주세요";
    let sent = "방금 보낸 폰이에요. 답을 기다리는 중이에요";
    assert!(repo_has(&act_js, &format!("const PULLED = '{pulled}';")) && repo_has(&act_js, &format!("const SENT_WAIT = '{sent}';")));
    m.want("[빼기] 뒤", line_in(act, &format!("'{pulled}'")), &["**[빼기]**", "줄이 바뀐 뒤 다시 눌러요"]);
    m.want("보낸 폰", line_in(act, &format!("'{sent}'")), &["답이 오면 그 줄이 저절로 바뀌어요", "다시 찍지 않아요"]);
    assert!(repo_has(&format!("{UI}/inv/stock.js"), "`'${q.trim()}' - 찾은 모델이 없어요.`"));
    m.want("못 찾은 모델", line_in(section(&two, "\n## 3. "), "- **[모델 찾기]**"), &["찾은 말과 함께 '찾은 모델이 없어요.'", "말을 줄여 다시 찾아요"]);

    // 판매 ② 안내: 뒤로 가기로 나가도 앱이 살아 있어서 적던 손님 값은 30분까지 남아요. 남이 폰을 쓸 때는 [로그아웃]이에요: [새 상담]은
    // 적던 것만 지우고, 로그인한 폰의 [내 접수]는 비밀번호를 묻지 않고 7일 치 손님 값을 가리지 않고 보여요.
    assert!(repo_has(&format!("{UI}/inv/slip.js"), "const IDLE_MS = 30 * 60_000;"));
    assert!(repo_has(&format!("{UI}/inv/home.js"), "$('btn-myslips').hidden = !(status.me && status.me.person);"));
    assert!(repo_has(&format!("{UI}/inv/main.js"), "mySlips: () => openMySlips(),"));
    let sales2 = read(SALES2);
    let left = line_in(section(&sales2, "\n## 2. "), "앱에서 나간 것은");
    m.want("접수 칸", left, &["뒤로 가기", "30분까지 남아 있어요", "먼저 [설정]에서 **[로그아웃]**해요", "로그인이 남아서", "[내 접수]의 손님 값이 그대로 열려요"]);
    m.hold("접수 칸", !left.contains("**[새 상담]**을 누르거나"), "[새 상담]만 누르고 폰을 넘기면 안 돼요");
    m.done();
}

/// LATE-ATT: 출퇴근 안내서가 출퇴근 4(지원 가는 날 · 대타)와 고른 휴무(`휴무?`)의 고침을 화면 글과 같은 말로 해요.
#[test]
fn attendance_readme_follows_the_late_fixes() {
    const GS: &str = "attendance/Code.gs";
    let text = read(ATTENDANCE);
    let mut m = Missing::default();
    // 대타 목록을 열어 둔 사이에 매장이나 시간이 바뀌었으면 막고, 화면이 새 목록을 받아요.
    let moved = "그사이 매장이나 시간이 바뀌었어요. 목록을 다시 확인해 주세요.";
    assert!(repo_has(GS, &format!("if (seen && seen !== r.what) throw new Error('{moved}');")));
    assert!(repo_has("attendance/Index.html", "if (/목록을 다시/.test(err.message)) loadReqs();"));
    m.want("바뀐 대타", line_in(&text, "| **대타 구하기** |"), &[moved, "안 받아져요", "새 목록이 바로 나와요"]);
    // 받은 대타는 같은 매장이어도 매장 이름까지 적어 둬서, 승인 카드와 알림에 보여요. 지원 근무로 읽지 않게요.
    assert!(repo_has(GS, "r.what = (v0.store ? v0.store + ' ' : '') + v0.what;"));
    m.want(
        "받은 대타의 매장 이름",
        line_in(&text, "- **직원 화면 대타 목록**"),
        &["승인 카드와 알림", "같은 매장 대타여도", "`가산 12:00-21:00`"],
    );
    // 며칠 휴가 묶음: 날마다 시간이 다르면 카드(Admin.html)와 알림(reqLine_)에서 시간을 빼요.
    assert!(repo_has(GS, ".some(function (x) { return x.what !== r.what; }) ? '' : r.what + ' 근무 → ')"));
    assert!(repo_has("attendance/Admin.html", "grp.some(function (x) { return x.what !== q.what; }) ? '' : esc(q.what) + ' 근무 → ')"));
    m.want("며칠 휴가", line_in(&text, "- **여러 날 휴가 묶음**"), &["날마다 근무 시간이 다르면", "시간은 나오지 않아요"]);
    // 고른 휴무인 채로 다른 매장에 나온 날(칸 '휴무? 가산')도 자기 매장에 나온 날처럼 안 쌓아요.
    assert!(repo_has(GS, "!WISH_RE.test(mark.split(' ')[0])"));
    m.want("고른 휴무", line_in(&text, "- **적립**은 밤 마감 정리가"), &["`휴무? 가산`", "쌓지 않아요"]);
    m.done();
}

/// LATE-PC: 두 곳에서 같이 고쳤을 때 · 파일 넣기로 없어지는 줄 · 저장이 안 된 값 · [넣기] 전에 떠날 때를 안내들이 PC 화면 글 그대로 말해요.
#[test]
fn guides_follow_the_late_pc_fixes() {
    let sales1 = read(SALES1);
    let sales2 = read(SALES2);
    let two = read(STAGE2_GUIDE);
    let install = read(GUIDE);
    let mut m = Missing::default();

    // [자료]의 표(④~⑫ · ⑭)와 [설정] ②: 저장하지 않고 알려요. 적던 것은 사람이 옮겨 적고, 떠날 때 묻는 것에는 [예]예요.
    let table = "다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요";
    assert!(pc_has(&format!("const GRID_CHANGED = '{table}';")));
    m.want(
        "[자료] 먼저 저장",
        line_in(section(&sales1, "\n## 문제 해결"), &format!("'{table}'")),
        &["**[자료]**", "저장되지 않았어요", "적던 줄을 사진으로", "**[예]**", "다시 적어 **[저장]**"],
    );
    let ledger = section(&sales2, "\n## 4. ");
    m.want("⑭ 먼저 저장", line_in(ledger, &format!("'{table}'")), &["저장되지 않은 거예요", "**[자료]**를 다시 열어"]);
    let field = "다른 곳에서 먼저 저장했어요. 이 칸을 적어 둔 뒤 화면을 다시 열어 주세요";
    assert!(pc_has(&format!("toast('{field}');")) && pc_has("section('② 결제 방식 · 통신사', drawLists)"));
    m.want(
        "[설정] 먼저 저장",
        line_in(section(&install, "\n## 문제 해결"), &format!("\"{field}\"")),
        &["② 결제 방식 · 통신사", "저장되지 않았어요", "**[예]**", "다시 고쳐 **[저장]**"],
    );

    // ⑬ 파일로 넣기: 파일에 든 표에 저장 안 한 줄이 있으면 물음 끝에 그 수가 붙어요. 파일은 그 표를 통째로 바꿔서, 먼저 저장한 줄도
    // 없어져요(저장한 줄은 다음 물음의 수에도 안 들어가서 말없이 없어져요). 그래서 넣은 뒤에 다시 적어요.
    assert!(pc_has("(lost ? ` 저장 안 한 줄 ${lost}개가 없어져요.` : '')"));
    assert!(pc_has("for (const [key, value] of got.puts) {\n        try {\n          await api('PUT', `/sales/admin/${key}`, { value });"));
    assert!(code_has("sales/store.rs", "ON CONFLICT(key) DO UPDATE SET value = excluded.value,"));
    let lost = line_in(section(&sales1, "\n## 1. "), "'저장 안 한 줄 ○개가 없어져요.'");
    m.want(
        "⑬ 없어지는 줄",
        lost,
        &["통째로", "먼저 [저장]해도 없어져요", "**[아니요]**", "파일을 넣은 뒤 그 표에 다시 적어 **[저장]**해요", "파일에 없는 표에 적던 줄은 그대로"],
    );
    m.hold("⑬ 없어지는 줄", !lost.contains("[저장]**부터"), "먼저 저장하면 살아남는다고 하지 않아요");
    // ⑭: 한쪽만 적은 줄은 저장하지 않고 빈 칸을 짚어 줘요.
    let half = "우리 이름과 장부 이름을 둘 다 적어 주세요";
    assert!(pc_has(&format!("cell.focus();\n          msg.tell('{half}');")));
    m.want("⑭ 빈 칸", line_in(ledger, &format!("'{half}'")), &["빨간 테두리", "채우고 다시 **[저장]**"]);

    // 묶음 보기: 저장이 안 된 값은 칸에 남지 않아요(마지막으로 아는 서버 값으로 돌아가요).
    let six = section(&two, "\n## 6. ");
    let off = "서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요";
    assert!(pc_has(&format!("message: '{off}'")) && pc_has("if (from) unsaved.add(from);\n      await reload(sent);"));
    m.want("저장 안 된 값", line_in(six, &format!("'{off}'")), &["저장되지 않은 거예요", "저장된 값으로 돌아가", "다시 넣어요"]);
    // [넣기]를 안 한 입고가: 다른 메뉴를 누르면 물어요.
    assert!(pc_has("return `저장 안 한 줄 ${unsaved}개의 고친 값이 사라져요. 계속할까요?`;"));
    assert!(pc_has("ctx.setLeave(() => [...boxes.values()].filter(b => b.value.trim()).length") && pc_has("ctx.setLeave(() => toPut + typedLeft())") && pc_has("const typedLeft = () => leftCosts()"));
    m.want(
        "안 넣은 입고가",
        line_in(six, "'저장 안 한 줄 ○개의 고친 값이 사라져요. 계속할까요?'"),
        &["[원가 대기]", "'모델별 입고가'", "**[넣기]**를 눌러야 들어가요", "**[아니요]**"],
    );
    m.done();
}

/// LATE-INSTALL: 설치 날 점검에서 확인된 안내서 글. 시험 접수의 판매일자 · 6절의 서버 기록 줄 · 직원 폰에서 안 열리는 앱 파일 · 폰 [상담]의 로그아웃이에요.
#[test]
fn install_day_late_lines() {
    let mut m = Missing::default();

    // 판매일자는 접수한 날이에요. 장부 파일의 시간대가 서울이 아니어도 출퇴근 코드가 그날로 맞춰서, 사장님이 시간대를 볼 일은 없어요.
    assert!(repo_has("attendance/Code.gs", "if (tz && tz !== 'Asia/Seoul') return Utilities.parseDate(v.date, tz, 'yyyy-MM-dd');"));
    let sales2 = read(SALES2);
    let trial = section(&sales2, "\n4. 왼쪽 메뉴 '판매'의 **[상담]**에서 시험 접수를");
    m.want("판매일자", line_in(trial, "전화번호 · 주민번호 · 판매일자가 윗줄과 같은 모양이에요."), &["판매일자는 오늘 날짜예요."]);
    let put = read(&format!("{SPECS}/2026-12-18-sales2-contracts.md"));
    m.want("판매일자 약속", line_in(&put, "날짜 값은 한국 날짜 0시의 `Date`"), &["장부 파일의 시간대가 서울이 아니면 그 시간대의 그날 0시"]);

    // 6절의 서버 기록 줄은 개발자만 봐요. 설치하는 날에는 [서버 상태]의 '마지막 전체 백업'이 '성공'인지만 봐요. 첫 백업 앞에는 '아직
    // 몰라요', 그 뒤에는 시각 뒤에 성공 · 실패 · 하는 중 · 끝나지 않음이 붙고, 저절로 바뀌지 않아서 [새로 고침]을 눌러야 새로 읽어요.
    assert!(pc_has("const UNKNOWN = '아직 몰라요';") && pc_has("let fullBackup = UNKNOWN;") && pc_has("['마지막 전체 백업', fullBackup],"));
    assert!(pc_has("fullBackup = `${fmtKst(backup.full_at)} · ${fullBackupText(backup.full_at, backup.full_ok, s.sent_at)}`;"));
    assert!(pc_has("if (ok === true) return '성공';\n  if (ok === false) return '실패';\n") && pc_has("? '끝나지 않음' : '하는 중';"));
    assert!(pc_has("on: { click: redraw } }, '새로 고침')"));
    let guide = read(GUIDE);
    let log = line_in(section(&guide, "## 6. 설치하는 날 확인 (이 순서대로)"), "op=backup_part");
    m.want(
        "서버 기록 줄",
        log,
        &[
            "개발자만 보는 줄",
            "사장님과 클로드는",
            "PC 화면 **[서버 상태]**의 '마지막 전체 백업'이 '… · 성공'인지만",
            "'하는 중'이나 '아직 몰라요'면",
            "**[새로 고침]**",
            "'실패'나 '끝나지 않음'이면 그 화면을 개발자에게",
        ],
    );
    m.hold("서버 기록 줄", !log.contains("개발자나 클로드"), "클로드에게 `logs`를 보라고 하지 않아요");
    m.hold("서버 기록 줄", !log.contains("날짜와 시각만"), "되면 '성공'이 붙어요. 날짜와 시각만 나오는 때는 없어요");

    // 직원 폰은 사장님과 다른 구글 계정이라 공유해 줘야 앱 파일이 열려요. 공유는 그 파일 하나만이에요.
    let app = read(APP_GUIDE);
    let first = section(&app, "\n## 1. ");
    let first = &first[..first.find("\n2. ").expect("1절 2번")];
    m.want("앱 파일이 안 열릴 때", line_in(first, "액세스 권한"), &["직원 폰", "요청 단추를 누르지 말고", "사장님께 말해요"]);
    m.want(
        "앱 파일 공유",
        line_in(first, "**그 앱 파일 하나만** 공유"),
        &["'링크가 있는 모든 사용자'", "'뷰어'", "카톡", "폴더와 설치 꾸러미는 공유하지 않아요"],
    );
    let two = read(STAGE2_GUIDE);
    m.want("새 판 공유", line_in(section(&two, "\n## 1. "), "새 판은 새 파일이라"), &["다시 공유", "(1단계-앱-안내.md) 1절"]);

    // 폰 [상담]도 로그아웃하면(손으로 · 저절로) 비워져요. 최근 견적 · 즐겨찾기는 그 폰에 남아요.
    let main = "inventory/app/ui/inv/main.js";
    assert!(repo_has("inventory/app/ui/inv/consult.js", "export function consultClear() {\n  tabStore.write(CART_KEY, []);\n  S = D ? calc.settle(D, calc.newState()) : null;"));
    let js = read(&format!("{}/../../{main}", env!("CARGO_MANIFEST_DIR"))).replace("\r\n", "\n");
    let own = &js[js.find("async loggedOut() {").expect("손으로 로그아웃")..];
    assert!(own[..own.find("\n  },").expect("끝")].contains("consultClear();"), "손으로 로그아웃하면 상담을 비워요");
    assert!(repo_has(main, "      noteKeyGone();\n      consultClear();"), "저절로 로그아웃돼도 상담을 비워요");
    let sales1 = read(SALES1);
    m.want(
        "폰 로그아웃",
        line_in(section(&sales1, "\n## 3. "), "폰의 상담 입력과 담은 견적도 비워져요"),
        &["같이 쓰는 폰은 다 쓰면", "**[새 상담]**", "[설정]에서 **[로그아웃]**해요", "저절로 로그아웃된 때도", "최근 견적과 즐겨찾기는 그 폰에 남아요"],
    );
    m.done();
}

/// 노트에서-빠진-것: 늦게 합쳐진 고침 가운데 안내서 · 설계 문서에 빠져 있던 둘. 유선의 월 요금 칸도 '3만'을 읽고, 폰 뒤로 가기는 앱을 끝내지 않아요.
#[test]
fn guides_have_the_left_out_notes() {
    let mut m = Missing::default();

    // MONEYDIFF-1: 유선의 월 요금 칸 셋도 다른 돈 칸처럼 '3만'을 읽어요. 칸 이름과 계산 파일은 PC와 앱이 같아요.
    for at in ["inventory/server/pc", "inventory/app/ui/inv"] {
        for label in ["'인터넷 월요금(원)'", "'TV 월요금(원)'", "'추가판매 월 요금'"] {
            assert!(repo_has(&format!("{at}/consult-fields.js"), label), "{at}: {label} 칸이 없어요");
        }
        for rule in ["case 'inetXFee':case 'tvXFee':S[id]=wonSet(v);break;", "case 'chWxFee':S.chWxFee=wonSet(v);break;"] {
            assert!(repo_has(&format!("{at}/sales-calc.js"), rule), "{at}: {rule}");
        }
    }
    let sales1 = read(SALES1);
    m.want(
        "MONEYDIFF-1",
        line_in(section(&sales1, "\n## 3. "), "'12.5만'"),
        &["유선의 월 요금 칸(인터넷 월요금 · TV 월요금 · 추가판매 월 요금)도", "'3만'"],
    );

    // 폰 뒤로 가기: 첫 화면 · 로그인 화면에서는 앱을 끝내지 않고 물러나기만 해요. 설계 문서의 '실기기에서 확인해요 · 안 되면 바꿔요'가 끝난 일이에요.
    let back = "inventory/app/plugins/boxscan/android/src/main/java/BackPress.kt";
    assert!(repo_has(back, "leave = { activity.moveTaskToBack(true) }") && repo_has(back, "const val WAIT_MS = 1000L"));
    let ui = read(&format!("{SPECS}/2026-12-17-ui-redesign-design.md"));
    m.want("뒤로 가기", line_in(&ui, "- **폰 뒤로 가기:**"), &["첫 화면과 로그인 화면에서 누르면 앱을 끝내지 않고 뒤로 물러나요", "`BackPress.kt`"]);
    let after = line_in(section(&ui, "- **앱 뒤로 가기:**"), "그렇게 바꿨어요");
    m.want("뒤로 가기 걱정", after, &["`BackPress.kt`", "페이지에 돌아갈 곳이 있는지 물어요", "1초"]);
    m.done();
}

// ── 붙여넣기 · 찍개 · 사진으로 입고(DOC3B) ──

/// 2단계 안내의 'PC에서 입고하기' 절.
fn pc_intake(two: &str) -> &str {
    section(two, "\n## PC에서 입고하기 (붙여넣기 · 찍개 · 사진)")
}

/// 그 절의 작은 마디(`### `). 없으면 빈 글이에요.
fn part_of<'a>(section: &'a str, head: &str) -> &'a str {
    let Some(at) = section.find(&format!("\n### {head}")) else {
        return "";
    };
    let rest = &section[at + 5..];
    &rest[..rest.find("\n### ").unwrap_or(rest.len())]
}

/// PASTEGUIDE: 붙여넣기로 입고. '열기 → 붙이기 → 보기 → [입고 완료]' 네 마디가 절의 맨 위에 차례대로 있고, 설치 안내 5절의 맨 끝 줄이
/// 그 절로 보내요(사장님께 '쓰는 법은 5절 끝에 있어요'라고 약속했어요).
#[test]
fn guides_teach_paste_intake() {
    let two = read(STAGE2_GUIDE);
    let part = pc_intake(&two);
    let mut m = Missing::default();
    let at = |what: &str| two.find(what).unwrap_or_else(|| panic!("{what}"));
    m.hold("자리", at("\n## 5. ") < at("\n## PC에서 입고하기") && at("\n## PC에서 입고하기") < at("\n## 6. "), "5절과 6절 사이");
    m.want("맨 위 길", line_in(&two, "입고는 1단계와 똑같아요"), &["'PC에서 입고하기'"]);

    // 네 마디: 메뉴는 직원 · 개통실 · 관리자 모두에게 보여요(세 역할의 메뉴에 있는지는 pc/test/logic.test.mjs가 봐요).
    assert!(pc_has("{ id: 'intake', label: '입고하기' }, { id: 'myslips', label: '내 접수' }"));
    let steps: Vec<&str> = part.lines().filter(|l| l.starts_with(|c: char| c.is_ascii_digit())).collect();
    m.hold("네 마디", steps.len() == 4, &format!("번호 줄이 {}개예요", steps.len()));
    m.hold("맨 위", part.find("\n1. ") < part.find("\n- "), "네 마디가 다른 줄보다 먼저예요");
    m.want("맨 위", part.lines().nth(2).unwrap_or(""), &["복사해서 붙이고", "[입고 완료]", "끝"]);
    let step = |n: usize| steps.get(n - 1).copied().unwrap_or("");
    m.want("1 열기", step(1), &["**[입고하기]**", "직원은 화면 맨 위", "개통실·관리자는 왼쪽 메뉴 '입고' 묶음"]);
    m.want("2 붙이기", step(2), &["카톡", "시트", "엑셀", "폰클", "**Ctrl+V**", "커서는 이미 큰 칸에", "줄을 맞추지 않아도 돼요"]);
    m.want("3 보기", step(3), &["위 '거래처' · '매장' 칸", "빨간 글", "노란 글"]);
    assert!(pc_has("`입고 완료 (${sum.send}대)`") && pc_has("ok ? `${ok}대를 넣었어요`"));
    assert!(pc_has("if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {"));
    m.want("4 넣기", step(4), &["**[입고 완료]**", "**Ctrl+Enter**", "'n대를 넣었어요'", "[확인 대기]", "[확인]하면 재고"]);

    // 머리줄이 있어야 입고가를 읽어요: 머리줄 없는 금액은 무슨 돈인지 몰라요.
    m.want("머리줄", line_in(part, "**머리줄"), &["일련번호", "입고가", "같이** 복사해요", "머리줄이 없으면 시트의 입고가는 읽지 않아요", "카톡 글의 금액은 '입고가'라고 적은 것만 읽어요"]);
    // 거래처 · 매장이 안 적힌 글은 위 칸에 미리 든 것으로 들어가요: 지난번 거래처와 기본 매장이에요. 칸이 비어 있을 때만 [입고 완료]가 멈춰요.
    assert!(pc_has("head.supplier = { id: last.supplier_id };") && pc_has("head.place = env.default_place_id;"));
    m.want("미리 든 칸", line_in(part, "글에 거래처나 매장이 없으면"), &["**위 칸에 미리 들어 있는 것으로 들어가요.**", "위 '거래처' · '매장' 칸을 꼭 보고"]);
    assert!(pc_has("S.last = JSON.parse(recall(pc, LAST_KEY + who));") && code_has("work.rs", "Ok(head_office(conn)?.map(|(id, _)| id))"));
    m.want("미리 든 것", line_in(part, "- 미리 들어 있는 거래처는"), &["이 PC에서 내가 지난번에 넣은 거래처", "지금 근무하는 매장이나 본점"]);
    assert!(pc_has("['new', '목록에 없어요(직접 적기)']"));
    m.want("새 거래처", line_in(part, "'목록에 없어요(직접 적기)'"), &["목록에 없는 새 거래처", "못 알아볼 수 있어요"]);
    assert!(pc_has("return { at: 'supplier', text: '거래처를 골라 주세요' };"));
    m.want("빈 칸", line_in(part, "'거래처를 골라 주세요'"), &["위 칸이 비어 있을 때만", "한 번 고르면"]);
    // 지난번 거래처가 들어 있던 칸에 먼저 넣은 폰은 그 거래처로 굳어요. 막지도 말하지도 않고 묶음 수로만 보여서, 알아보는 글과 고치는 자리를 같이 적어요.
    assert!(repo_has("inventory/server/pc/test/intake-list.test.mjs", "test('supplier: 지난번 거래처 · 기본 매장으로 보이던 번호도, 다음 글의 거래처 · 매장 · 통신사로 말없이 바뀌지 않아요'"));
    m.want("안 따라간 폰", line_in(part, "  - 따라가지 않은 폰은"), &["**지난번 거래처로 들어가요**", "'묶음 2개로 들어가요: …'", "그 줄의 '거래처' 칸", "위 칸에서 한 번만"]);
    let follow = line_in(part, "'앞에 넣은 2대도 ○○ 것으로 넣어요'");
    m.hold("비워 두기 단추", follow.find("'앞의 2대는 비워 두기'") < follow.find("지난번 거래처가 들어 있었으면"), "그 단추는 따라간 폰에만 나와요. '따라가지 않아요'보다 앞에 적어요");
    assert!(pc_has("`묶음 ${parts.length}개로 들어가요: "));
    m.want("섞인 글", line_in(part, "'묶음 2개로 들어가요: …'"), &["거래처와 매장마다"]);
    m.want("거래처 없이 먼저 넣은 번호", line_in(part, "'앞에 넣은 2대도 ○○ 것으로 넣어요'"), &["'거래처' 칸이 비어 있을 때 먼저 넣은 폰", "지난번 거래처가 들어 있었으면 따라가지 않아요", "다른 거래처", "'앞의 2대는 비워 두기'", "위 칸에서"]);
    assert!(pc_has("export const LIST_MAX = 1000;") && pc_has("한 번에 ${L.LIST_MAX}대까지예요"));
    m.want("이어 붙이기", line_in(part, "한 번에 1000대까지"), &["목록에 쌓여요", "같은 번호는 한 번만"]);
    // 일련번호만 모아 복사하기: 목록 맨 아래 · 늘 보이는 아래 줄 · 넣은 뒤의 결과 줄
    assert!(pc_has("`일련번호만 모음 ${n}개`") && pc_has("`일련번호 ${n}개 복사`") && pc_has("button('일련번호 복사', { class: 'link'"));
    m.want("일련번호 모음", line_in(part, "'일련번호만 모음'"), &["맨 아래", "한 줄에 하나씩", "**[일련번호 n개 복사]**", "한 대여도"]);
    m.want("넣은 뒤 일련번호", line_in(part, "**[일련번호 복사]**"), &["[입고 완료]를 누른 뒤", "결과 줄"]);
    assert!(pc_has("button('매장이 달라요'") && pc_has("입고가는 개통실이 넣어요. 빼고 읽었어요"));
    m.want("직원", line_in(part, "- **직원**은"), &["오늘 출근을 찍은 매장", "**[매장이 달라요]**", "사유", "입고가는 빼고 읽어요"]);

    // 설치 안내 5절의 맨 끝 줄.
    let install = read(GUIDE);
    let last = section(&install, "\n## 5. ").trim_end().lines().last().unwrap_or("");
    m.want("설치 안내 5절 끝", last, &["쓰는 법", "[2단계 안내](2단계-안내.md)", "'PC에서 입고하기'", "[재고 앱 안내](1단계-앱-안내.md) 3절"]);
    m.done();
}

/// PASTEGUIDE · 노트에서-빠진-것: 찍개. 커서가 어디 있든 되고, 보통(키보드) 모드 · Enter로 맞추고, 상자마다 번호 → 상품 바코드 차례예요.
#[test]
fn guides_teach_the_scanner() {
    let two = read(STAGE2_GUIDE);
    let scan = part_of(pc_intake(&two), "찍개");
    let mut m = Missing::default();
    // ALT 모드는 글쇠마다 Alt를 같이 눌러서, 글 칸 밖에서는 찍은 글자로 안 봐요. 끝 글쇠가 없으면 조용해진 뒤에 저절로 넣고 하루 한 번 말해요.
    assert!(pc_has("!ev.ctrlKey && !ev.altKey && !ev.metaKey"));
    assert!(pc_has("끝에 Enter를 안 보내는 찍개예요. 그대로 써도 돼요. 찍개 설정에서 Enter를 켜면 조금 더 빨라요"));
    m.want("찍개 맞추기", line_in(scan, "'ALT 모드'"), &["**보통(키보드) 모드**", "글 칸 밖에서 찍은 것을 못 알아봐요"]);
    m.want("끝 글쇠", line_in(scan, "**Enter**를 안 보내는"), &["그대로 써도 돼요", "1초쯤 뒤에 저절로 들어가요", "'끝에 Enter를 안 보내는 찍개예요 …'", "하루에 한 번"]);
    // 글쇠 사이가 90ms를 넘는 찍개는 사람 손과 못 가려요.
    assert!(pc_has("const SLOW_MS = 90;") && pc_has("직접 친 번호예요"));
    m.want("느린 찍개", line_in(scan, "**글자 사이 시간**"), &["'직접 친 번호예요'", "찍개 설명서", "가장 짧게", "Enter"]);
    m.want("잇기", scan, &["USB나 블루투스 찍개", "한글 자판이어도 읽어요", "대문자 잠금"]);
    // [입고하기]: 큰 칸 밖에서 누른 글자는 큰 칸으로 가요. 창이 떠 있으면 안 들어요.
    assert!(pc_has("if (dialogOpen()) return;") && pc_has("넣었어요 · 모두 ${S.list.rows.length}대"));
    m.want("커서", line_in(scan, "커서가 어디 있든"), &["[입고하기]", "'○○ 넣었어요 · 모두 n대'", "창이 떠 있으면 닫고"]);
    // 안 들어간 찍기만 소리로 알리고, [더 적기]에서 이 PC만 꺼요.
    assert!(pc_has("'안 들어간 찍기는 소리로 알리기'") && pc_has("const BUZZ_KEY = 'gp.pc.buzz';"));
    m.want("소리", line_in(scan, "**낮은 소리**"), &["안 들어간 찍기", "이미 있는 번호", "IMEI", "**[더 적기]**", "'안 들어간 찍기는 소리로 알리기'", "PC마다 따로"]);
    m.want("차례", line_in(scan, "**번호(S/N) → 상품 바코드**"), &["첫 상자부터 빠뜨리지 말고", "상자마다"]);
    assert!(pc_has("앞의 짝을 몰라요. 상자마다 어느 것을 먼저 찍었어요?"));
    assert!(pc_has("settle('번호를 먼저 찍어요', true, unit), settle('상품 바코드를 먼저 찍어요', false, ean)"));
    m.want(
        "짝",
        line_in(scan, "상자마다 어느 것을 먼저 찍었어요?'"),
        &["**[번호를 먼저 찍어요]**", "**[상품 바코드를 먼저 찍어요]**"],
    );
    assert!(pc_has("'aria-label': '모델 고정'") && pc_has("뒤에 찍거나 붙이는 번호 가운데 모델이 없는 것에 붙어요"));
    m.want("모델 고정", line_in(scan, "**[모델 고정]**"), &["같은 모델이 여러 대", "번호만", "**✕**"]);
    assert!(pc_has("say('IMEI는 넣지 않아요')"));
    m.want("IMEI", line_in(scan, "'IMEI는 넣지 않아요'"), &["일련번호(S/N) 바코드"]);
    m.done();
}

/// PASTEGUIDE: 상자 사진. 여러 상자 · 여러 장도 되고, 못 읽은 사진은 까닭이 나오고, 사진은 서버로 안 올라가요.
#[test]
fn guides_teach_box_photos() {
    let two = read(STAGE2_GUIDE);
    let photo = part_of(pc_intake(&two), "상자 사진");
    let mut m = Missing::default();
    assert!(pc_has("button('사진으로 입고'") && pc_has("Object.assign(cur.file, { multiple: true, hidden: true });"));
    m.want("고르기", line_in(photo, "**[사진으로 입고]**"), &["끌어다 놓거나", "Ctrl+V", "여러 장도"]);
    m.want("찍는 법", line_in(photo, "여섯 개까지"), &["한 장에", "정면에서", "흔들리지 않게", "사진 끝에 잘리지 않게"]);
    m.want("모델까지", line_in(photo, "번호 바코드와 상품 바코드"), &["같이 나와야"]);
    m.want("카톡 사진", line_in(photo, "카톡으로 받은 사진은"), &["한두 개씩"]);
    let none = "바코드를 못 읽었어요. 상자 앞에서 더 가까이, 흔들리지 않게 찍어 주세요";
    assert!(pc_has(none));
    assert!(pc_has("`사진 ${none}장에서는 폰 번호를 못 읽었어요`"));
    let missed = line_in(photo, &format!("'{none}'"));
    m.want("못 읽은 사진", missed, &["상자 수와 같은지", "'사진 n장에서는 폰 번호를 못 읽었어요'", "다시 찍거나", "번호를 큰 칸에"]);
    // 번호가 가려진 상자: 상품 바코드가 폰 번호보다 많으면 그 사진과 함께 말해요(18-2 E2E).
    assert!(pc_has("`상품 바코드가 폰 번호보다 ${n}개 많아요. 번호를 못 읽은 상자가 있으면 그 상자만 따로 찍어 주세요`"));
    m.want("번호가 가려진 상자", line_in(photo, "'상품 바코드가 폰 번호보다 1개 많아요'"), &["가려진 상자가 있는지", "그 상자만 따로 찍어요", "[확인해 주세요]"]);
    assert!(pc_has("아이폰 사진 파일(HEIC)은 이 브라우저가 못 열어요. 카톡으로 받은 사진이나 화면을 캡처한 사진을 넣어 주세요"));
    assert!(pc_has("L.addTip(S.list, '사진 파일이 아니에요', name)") && pc_has("L.addTip(S.list, f.why, f.name)") && pc_has("`사진 파일만 넣을 수 있어요: ${"));
    m.want("못 여는 파일", line_in(photo, "HEIC"), &["PDF", "동영상", "파일 이름과 까닭이 화면에", "화면을 캡처한 사진"]);
    m.want("아이폰", line_in(photo, "아이폰 상자"), &["모델을 물을 수 있어요"]);
    // 서버에는 바코드의 글과 자리만 보내요(그림은 이 브라우저의 Worker가 읽어요).
    assert!(pc_has("new Worker(new URL('./barcode-worker.js', import.meta.url), { type: 'module' })"));
    m.want("사진은 안 올라가요", line_in(photo, "**사진은 서버로 올라가지 않아요.**"), &["이 PC에서 바코드만 읽어요"]);
    m.done();
}

/// PASTEGUIDE: 저절로 채워지는 칸마다 무엇을 보고 채웠는지와 화면에서 보는 곳, 모델은 한 번만 고른다는 것.
#[test]
fn guides_say_what_fills_itself() {
    let two = read(STAGE2_GUIDE);
    let auto = part_of(pc_intake(&two), "저절로");
    let mut m = Missing::default();
    for (what, words) in [
        ("모델 · 색", &["폰클 이름(`UIP17PR-256 실버`)", "부르는 이름", "상품 바코드", "전에 골라 준 글", "'골라 주세요'"][..]),
        ("거래처", &["글에 적힌 거래처", "카톡을 보낸 사람 이름", "지난번에 넣은 거래처", "'카톡 보낸 사람: ○○'"]),
        ("통신사", &["글에 적힌 것", "기본 통신사", "'통신사도 ○○(으)로 바뀌었어요'"]),
        ("매장", &["오늘 출근한 매장", "글에 적힌 매장", "지금 근무하는 매장이나 본점으로 시작해요"]),
        ("운송장 번호", &["송장번호", "**[더 적기]**"]),
        ("비고 · 불량", &["시트의 칸과 글의 말", "'알림' 칸"]),
        ("입고가(개통실·관리자만)", &["머리줄이 있는 시트의 입고가 칸", "번호와 한 줄에 '입고가 95만'처럼 적은 금액", "'알림' 칸"]),
    ] {
        m.want(what, auto.lines().find(|l| l.starts_with(&format!("| {what}"))).unwrap_or(""), words);
    }
    assert!(pc_has("`통신사도 ${carriers.map(carrierText).join(' · ')}(으)로 바뀌었어요`") && pc_has("button('더 적기'") && pc_has("field('운송장 번호'"));
    assert!(pc_has("`카톡 보낸 사람: ${senders.join(', ')}`"));

    // 카톡 글의 금액은 '입고가'라고 적고 번호와 한 줄에 있는 것만 넣고, 나머지는 안 넣었다고 말해요. 비워 두고 [확인]하면 출고가가 들어가서 [원가 대기]에도 안 나와요.
    assert!(repo_has("inventory/server/pc/test/intake-list.test.mjs", "test('said_cost: 글에 입고가라고 적은 금액은 그 번호의 폰에 넣고, 어느 폰의 것인지 모르면 말해요'"));
    assert!(pc_has("개는 어느 폰의 것인지 몰라서 안 넣었어요. ${WHERE}`") && pc_has("개는 입고가인지 몰라서 안 넣었어요. 입고가면 ${WHERE}`") && pc_has("const WHERE = '[확인 대기]에서 적어 주세요';"));
    m.want("카톡 금액", line_in(auto, "**카톡 글의 금액은"), &["번호와 한 줄에", "'입고가'라고 적은 것만", "안 넣은 것은", "[확인 대기]", "입고가 칸에 적거나", "시트를 붙여요"]);
    assert!(code_has("pc/batches.rs", "(Some(\"release_price\"), Some(price)) = (rule.as_deref(), price)") && pc_has("'입고가 정하는 법'"));
    assert!(pc_has("const RULE_TEXT = { release_price: '출고가', ") && pc_has("return `확인하면 ${fmtWon(price)}`;"));
    // 글에 거래처가 없어 지난번 것으로 들어갈 때는 거래처 칸 밑에서 물어요. 막지는 않아요(사람이 볼 것만 말해요).
    assert!(pc_has("'지난번 거래처예요. 맞나요?'") && pc_has("button('맞아요'") && pc_has("거래처는 지난번 것이에요: ${last}`"));
    m.want("지난번 거래처", line_in(pc_intake(&two), "'지난번 거래처예요. 맞나요?'"), &["거래처 칸 밑에", "**[맞아요]**", "거래처를 골라요", "그대로 [입고 완료]를 눌러도"]);
    m.want("빈 입고가", line_in(auto, "'확인하면 ○○원'"), &["비워 두고 [확인]하면", "'입고가 정하는 법'이 '출고가'인 거래처", "[원가 대기]에도 안 나와요"]);

    // 모델은 한 번만: 개통실 · 관리자가 고르면 바로, 직원이 고른 것은 개통실이 [확인]할 때 기억해요. 안 골라도 들어가요.
    assert!(pc_has("`한 번 고르면 용량 · 색까지 적힌 글과 상품 바코드는 다음부터 저절로 붙어요.${") && pc_has("'안 고르고 넣어도 [확인]할 때 정할 수 있어요.'"));
    assert!(pc_has("' 폰클 이름이 여럿인 폰은 거래처를 보고 정해서, 모르면 또 물어요.'"));
    assert!(pc_has("안 골라도 돼요. 개통실이 확인할 때 정해요."));
    m.want("한 번만", line_in(auto, "**모델은 한 번만 골라요.**"), &["'골라 주세요'", "다음부터 저절로 붙어요", "직원이 고른 것은 개통실이 [확인]할 때 기억해요"]);
    // 용량 · 색이 빠졌거나 모델 칸에 다른 말이 섞인 글은 [다음부터도]라고 해도 기억하지 않아요(설계 3-7, 서버 시험은 t103).
    assert!(repo_has("inventory/server/tests/t103_intake_pc.rs", "fn always_never_teaches_a_text_with_a_name_or_without_a_colour()"));
    let design = read(&format!("{SPECS}/2026-12-23-paste-intake-design.md"));
    m.want("설계 3-7", part_of(&design, "3-7. "), &["빠진 말이 있거나 모르는 말", "기억하지 않고 폰마다 물어요"]);
    m.want("기억 안 하는 글", line_in(auto, "기억하지 않아요. 다음에"), &["용량이나 색이 빠진 글(`S26 블랙`)", "사람 이름", "또 물어요"]);
    m.want("안 골라도", line_in(auto, "**안 골라도 넣을 수 있어요.**"), &["개통실이 [확인]할 때"]);
    // 모델이 이미 붙은 폰을 바꿀 때 같은 글의 폰이 여러 대면 단추가 셋이에요: 그 폰만 · 이번에만 다 · 다음부터도.
    let asks = "[[n > 1 ? '이 번호만' : '이번만', null], ...(n > 1 ? [[`이번만 ${n}대`, all('group')]] : []), ['다음부터도', all('always')]]";
    assert!(pc_has("`다음부터도 이 모델로 할까요?${") && pc_has(asks));
    m.want("물음", line_in(auto, "'다음부터도 이 모델로 할까요?'"), &["**[이번만]**", "**[다음부터도]**"]);
    m.want("여러 대 물음", line_in(auto, "**[이 번호만]**"), &["모델이 이미 붙은 폰을 바꿀 때", "같은 글의 폰이 여러 대면", "**[이번만 n대]**", "직원 화면에서는 **[n대 모두]**"]);
    assert!(pc_has("['이 번호만', null], [`${n}대 모두`, "), "직원 화면의 여러 대 단추");
    assert!(pc_has("'새 모델 만들기'"));
    m.want("새 모델", line_in(auto, "**[새 모델 만들기]**"), &["개통실·관리자가"]);
    // 잘못 기억한 글 · 바코드는 그 줄에서 잊어요.
    assert!(pc_has("`이 ${KNOWN[known.kind]} 잊기`") && pc_has("const KNOWN = { text: '글', gtin: '바코드' };"));
    m.want("잊기", line_in(auto, "[이 글 잊기]"), &["개통실·관리자가", "[이 바코드 잊기]"]);
    // 폰클 이름이 여럿인 폰은 그 거래처의 새것부터 열 대가 모두 같은 이름일 때만 저절로예요(t102가 봐요).
    assert!(pc_has("'이 거래처에서 늘 들어오던 이름이에요'") && code_has("intake/names.rs", "새것부터 열 대가 모두 이 줄이에요"));
    m.want("거래처의 이름", line_in(auto, "**같은 폰에 폰클 이름이 여럿이면"), &["최근 열 대(그보다 적으면 있는 것 모두)가 같은 이름일 때만", "'이 거래처에서 늘 들어오던 이름이에요'", "처음 온 거래처면 물어요"]);
    // [확인 대기]에서 묶음의 거래처를 바로잡으면 저절로 붙은 이름만 따라가고, 몇 대가 어떻게 됐는지 말해요.
    assert!(pc_has("`거래처를 따라 모델 이름이 ${r.names_moved}대 바뀌었어요. 한 번 봐 주세요`") && pc_has("`이 거래처의 이름을 몰라서 ${r.names_cleared}대의 모델 이름을 비웠어요. [이름 붙이기]로 골라 주세요`"));
    assert!(pc_has("`이미 정한 모델 이름 ${r.names_kept}대는 그대로 뒀어요. 이 거래처의 이름과 다르면 [이름 바꾸기]로 고쳐 주세요`"));
    m.want("바로잡은 거래처", line_in(pc_intake(&two), "묶음의 거래처를 바로잡으면"), &["저절로 붙은 모델 이름은", "모르면 비워요", "**[이름 붙이기]**", "사람이 고른 이름과 [확인]한 폰은 그대로"]);
    // 갤럭시는 표에 코드만 있어도 부르는 이름으로 찾아요. 모르는 새 갤럭시는 펫네임을 적어 두면 맞아요(t102가 봐요).
    assert!(pc_has("pet_name: '펫네임'") && code_has("intake/names.rs", "(\"S942\", \"S26\"),") && code_has("intake/names.rs", "(\"A17\", \"A175\", \"A176\"),"));
    m.want("부르는 이름", line_in(auto, "갤럭시는 부르는 이름만"), &["`S26 256 블랙`", "처음부터 저절로"]);
    m.want("펫네임", line_in(auto, "펫네임 칸에"), &["[모델 표]", "`갤럭시 S26 256G`", "못 찾으면"]);
    m.want("LTE와 5G", line_in(auto, "LTE와 5G가 따로"), &["A17", "없으면 물어요"]);
    m.done();
}

/// PASTEGUIDE: 빨간 글 · 노란 글의 뜻과 할 일. 글은 화면과 서버의 글 그대로예요.
#[test]
fn guides_explain_red_and_yellow_notes() {
    let two = read(STAGE2_GUIDE);
    let notes = part_of(pc_intake(&two), "빨간 글 · 노란 글");
    let row = |what: &str| notes.lines().find(|l| l.starts_with('|') && l.contains(what)).unwrap_or("");
    let mut m = Missing::default();
    m.want("빨간 글", line_in(notes, "**빨간 글**"), &["빼고 들어가요", "그대로 [입고 완료]를 눌러도 돼요"]);
    m.want("노란 글", line_in(notes, "**노란 글**"), &["맞으면 그대로 둬요", "('여기서는 안 넣어요'라고 적힌 줄만 빼고요)"]);
    // 긴 목록은 노란 글이 화면 밖에 있어서 아래 줄이 세어 주고, 안 받을 수 있는 폰은 넣기 전에 한 번 물어요.
    assert!(pc_has("`노란 글 ${cur.yellows.length}대`") && pc_has("button('보기'") && pc_has("['빼고 넣기'") && pc_has("['같이 넣기'"));
    m.want("노란 글 세기", line_in(notes, "'노란 글 3대'"), &["화면 밖에", "**[보기]**", "다음 줄로"]);
    m.want("취소 말", line_in(notes, "**[빼고 넣기]**"), &["취소 · 반품 같은 말", "한 번 물어요", "**[같이 넣기]**"]);

    // 서버가 주는 까닭(judge.rs)과 화면의 글(intake-list.js DOUBT_TEXT · notesOf).
    let judge = |w: &str| code_has("intake/judge.rs", w);
    assert!(judge("\"{} {}에 이미 있어요({} 입고)\"") && judge("이동 중이에요({}에서)") && judge("{} 고객분출이에요") && judge("\"번호 규칙에 안 맞아요\""));
    assert!(judge("\"예전에 나감: {} {}\"") && judge("\"{} 반려: {}\""));
    for (what, words) in [
        ("○○ 재고에 이미 있어요(12/4 입고)", &["○○ 확인 대기에 이미 있어요", "그 번호만 빠져요", "**[찍어서 처리]**", "개통실 · 관리자는", "**[확인 대기 n대에 넣기]**"][..]),
        ("△△으로 이동 중이에요(○○에서)", &["○○ 고객분출이에요", "**[찍어서 처리]**"]),
        ("번호 규칙에 안 맞아요", &["**[빼기]**", "다시"]),
        ("예전에 나감: 12/4 판매", &["12/4 반려: …", "다시 들어온 폰이 맞으면 그대로"]),
    ] {
        m.want(what, row(what), words);
    }
    for (what, words) in [
        ("앞의 0이 빠진 것 같아 채웠어요", &["엑셀", "같은지"][..]),
        ("금액일 수도 있어요. 번호가 맞나요?", &["**[빼기]**"]),
        ("다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?", &["모델 이름을 눌러", "통신사 칸도"]),
        ("위 줄의 모델을 못 읽었어요. 모델을 골라 주세요", &["보고 골라요"]),
        ("직접 친 번호예요. 한 번 더 봐 주세요", &["같은지"]),
        ("원래 글을 한 번 더 봐 주세요. 취소 · 반품이나 다른 거래처 이야기가 곁에 있거나, 번호 · 색 · 통신사 · 입고가가 확실하지 않아요", &["**[빼기]**", "비어 있으면 골라요"]),
        ("플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?", &["S26 + 자급제", "상자를 보고", "모델 이름을 눌러"]),
        ("어느 상자의 상품 바코드인지 몰라요. 모델을 골라 주세요", &["상자를 보고"]),
    ] {
        assert!(pc_has(&format!("'{what}'")), "{what}");
        m.want(what, row(what), words);
    }
    assert!(pc_has("`번호는 ${KIND_TEXT[row.brand][0]}인데 모델은 ${KIND_TEXT[other][1]}`") && pc_has("['갤럭시', '갤럭시예요']"));
    m.want("종류", row("번호는 아이폰인데 모델은 갤럭시예요"), &["모델 이름을 눌러"]);
    assert!(pc_has("앞의 값을 그대로 뒀어요") && pc_has("const TAKE_NEW = ['새 값으로 바꾸기'") && pc_has("`새로 붙인 글: ${"));
    m.want("다른 값", row("새로 붙인 글: …"), &["**[새 값으로 바꾸기]**", "그대로"]);
    assert!(pc_has("`못 읽은 줄 ${bad.length}개`") && pc_has("button('고치기'") && pc_has("button('지우기'"));
    m.want("못 읽은 줄", row("못 읽은 줄 n개"), &["**[고치기]**", "**[지우기]**", "Enter"]);
    assert!(pc_has("답을 못 받았어요. 들어갔을 수도 있어서 같은 것을 다시 보내야 해요(두 번 들어가지 않아요)") && pc_has("`다시 보내기 (${count(unsure)}대)`"));
    m.want("답을 못 받음", row("답을 못 받았어요"), &["**[다시 보내기]**", "두 번 들어가지 않아요"]);
    // 통신사의 노란 글(logic.js)과, 번호 바코드에 든 모델 코드가 고른 모델과 다를 때 서버가 하는 말(pc/intake.rs).
    let last = "거래처로도 모델로도 몰라서 지난번 통신사로 넣었어요. 통신사가 맞나요?";
    let guess = "거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?";
    assert!(pc_has(&format!("GUESS_CARRIER = '{guess}'")) && pc_has(&format!("LAST_CARRIER = '{last}'")) && pc_has("|| '지금까지 늘'"));
    m.want("통신사", row(guess), &["이 거래처는 지금까지 늘 LG U+였어요", last, "다르면 바꾸고"]);
    assert!(code_has("pc/intake.rs", "번호 바코드는 SM-{number}인데 같이 온 모델은 달라요"));
    m.want("모델 코드", row("번호 바코드는 SM-A175인데 같이 온 모델은 달라요 …"), &["상자를 보고"]);
    // FNM: 확인 대기의 폰과 글이 다르면 안 넣고, 한 번호의 입고가가 여러 개면 비워요. 무엇을 하면 되는지까지 있어야 해요.
    assert!(code_has("pc/intake.rs", "그 폰에 붙은 모델은 {} {}{ieyo}") && code_has("pc/intake.rs", "그 폰의 상자 바코드는 다른 모델이에요"));
    assert!(code_has("pc/intake.rs", "{what}. 글과 달라서 여기서는 안 넣어요. 상자를 보고, 글이 맞으면 [묶음 보기]에서 [{go}]를 눌러 주세요"));
    m.want("그 폰과 글이 다름", row("그 폰에 붙은 모델은 … 글과 달라서 여기서는 안 넣어요"), &["그 폰의 상자 바코드는 다른 모델이에요 …", "상자를 봐요", "**[묶음 보기]**", "**[이름 바꾸기]**", "**[이름 붙이기]**", "그대로 둬요"]);
    assert!(pc_has("'글에 이 번호의 입고가가 여러 개라 안 넣었어요. [확인 대기]에서 적어 주세요'"));
    m.want("입고가 여러 개", row("글에 이 번호의 입고가가 여러 개라 안 넣었어요 …"), &["**[확인 대기]**", "입고가 칸에 적어요"]);
    // COE: 넣은 입고가 곁에 다른 금액이 있으면 넣고 말하고, 깎거나 고친 금액 · 두 대 값은 비우고 말해요.
    assert!(pc_has("`${where} 다른 금액이 있어요(") && pc_has("where: '비고에'") && pc_has("where: `${head.cells[i]} 칸에`"));
    m.want("입고가 곁의 다른 금액", row("비고에 다른 금액이 있어요(…). 넣은 입고가가 맞는지 봐 주세요"), &["입고가는 들어갔어요", "그대로 둬요", "**[확인 대기]**에서 그 폰의 입고가를 고쳐요"]);
    assert!(pc_has("수량이 2 이상인 줄이 ${others.length + 1}개 있어요. 넣은 입고가가 한 대 값인지 봐 주세요"));
    m.want("수량이 2 이상인 줄의 입고가", row("수량이 2 이상인 줄이 n개 있어요. 넣은 입고가가 한 대 값인지 봐 주세요"), &["입고가는 들어갔어요", "한 대 값이 맞으면 그대로 둬요", "**[확인 대기]**에서 그 폰의 입고가를 한 대 값으로 고쳐요"]);
    assert!(pc_has("할인하거나 정정한 금액이 따로 있어요(") && pc_has("한 대 값인지 알 수 없어요. 한 대 값만 남기고 붙여 주세요"));
    m.want("깎은 금액 · 두 대 값", line_in(&two, "깎거나 고친 금액이 따로 적혀 있으면"), &["비우고 까닭을 말해요", "'2대 합계'", "한 대 값을 물어서 적어요"]);
    m.done();
}

/// PASTEGUIDE: 잘못 붙였을 때. [되돌리기] · [빼기] · [비우기]와, 목록이 어디까지 남는지(메뉴 이동 · 새로 고침은 남고, 창 닫기 · 로그아웃은 지워져요).
#[test]
fn guides_say_how_to_undo_paste() {
    let two = read(STAGE2_GUIDE);
    let undo = part_of(pc_intake(&two), "잘못 붙였을 때");
    let mut m = Missing::default();
    assert!(pc_has("[['되돌리기', undoOne]]") && pc_has("ev.code === 'KeyZ'"));
    m.want("되돌리기", line_in(undo, "**[되돌리기]**"), &["**Ctrl+Z**", "큰 칸이 비어 있을 때"]);
    assert!(pc_has("sayBack(`비웠어요$"));
    m.want("빼기", line_in(undo, "**[빼기]**"), &["**[비우기]**", "되돌리기"]);
    assert!(pc_has("const tab = () => sessionStorage;") && pc_has("로그아웃하면 지워져요. 로그아웃할까요?") && pc_has("|| intakeLeft(frame.session))) return;"));
    m.want("남는 목록", line_in(undo, "다른 메뉴에 다녀와도"), &["F5", "**창을 닫거나 로그아웃하면 지워져요**", "먼저 물어요"]);
    m.want("넣은 뒤", line_in(undo, "이미 넣은 것"), &["개통실", "[확인 대기]", "[빼기]", "[반려]"]);
    m.done();
}

/// PASTEGUIDE: 개통실이 [확인 대기]에서 이어 하는 일. 붙인 글 · 채워진 이름 붙이기 창 · 입고가 칸에 시트 붙이기.
#[test]
fn guides_teach_the_office_side_of_paste() {
    let two = read(STAGE2_GUIDE);
    let office = part_of(pc_intake(&two), "개통실");
    let mut m = Missing::default();
    // FNM: 매장이 폰 앱으로 먼저 올리고 개통실이 거래처 글로 채우는 것이 보통 일이라 절의 맨 앞이에요.
    assert!(pc_has("`확인 대기 ${n}대에 넣기`") && pc_has("`이미 확인 대기에 있는 폰 ${") && pc_has("}, '묶음 보기')"));
    let first = office.lines().find(|l| l.starts_with("- ")).unwrap_or("");
    m.want(
        "먼저 올린 폰",
        first,
        &["폰 앱으로 먼저 올린 폰", "**[입고하기]**", "'이미 확인 대기에 있는 폰 4대예요 …'", "**[확인 대기 n대에 넣기]**", "모델 이름 · 통신사 · 입고가", "비어 있는 칸만", "**[묶음 보기]**", "[확인]"],
    );
    assert!(pc_has("`그 폰의 통신사는 ${has}") && pc_has("글과 다르니 묶음에서 봐 주세요`"));
    m.want("통신사가 다름", line_in(office, "'그 폰의 통신사는 KT예요. 글과 다르니 …'"), &["거래처 글이 달라요", "묶음에서 그 폰의 통신사를 고쳐요"]);
    assert!(pc_has("`그 폰의 입고가는 ${") && pc_has("`그 묶음의 거래처는 ${"));
    m.want("입고가가 다름", line_in(office, "'그 폰의 입고가는"), &["글이 달라요", "묶음에서 그 폰의 입고가를 고쳐요", "여기서는 안 바꿔요"]);
    m.want("거래처가 다름", line_in(office, "'그 묶음의 거래처는"), &["글의 거래처가 달라요", "묶음에서 거래처를 고쳐요", "모델 이름도 따라 바뀌어요"]);
    assert!(pc_has("취소 · 반품 같은 말이 있는") && pc_has("대 있어요. 같이 넣을까요?`"));
    m.want("취소 이야기", line_in(office, "'취소 · 반품 같은 말이 있는 폰이 1대 있어요."), &["**[빼고 넣기]**", "**[같이 넣기]**", "확인 대기에 그대로"]);
    assert!(pc_has("모델을 골라 주시면 그 폰도 넣어요`"));
    // 모르는 말이 섞인 글은 '골라 주세요' 칸에 안 모여요(설계 3-7). 그 줄에서 골라요.
    assert!(pc_has("edit ? '모델 고르기'"));
    m.want("모델을 모르면", line_in(office, "'모델을 골라 주시면 그 폰도 넣어요'"), &["'골라 주세요' 칸", "그 줄의 **[모델 고르기]**", "새 폰과 똑같이 기억해요"]);
    assert!(pc_has("아직 안 넣었어요. 목록을 봐 주세요`"));
    m.want("묶음 화면에 붙이기", line_in(office, "글 칸 밖에 붙여도"), &["[확인 대기] 목록", "묶음 화면", "번호와 모델이 같이 적힌 글", "[입고하기]", "[확인]까지 끝난 폰뿐이면 [번호 찾기]"]);
    assert!(code_has("pc/intake.rs", "{said}. 확인 전에 {kind}한 폰이에요"));
    m.want("확인 전에 팔린 폰", line_in(office, "'확인 전에 판매한 폰이에요'"), &["똑같이 넣어요", "모델 · 통신사가 비어 있으면", "[확인]이 막혀요"]);
    // 넣어도 비는 칸 · 안 넣는 것 · 넣을 것이 없는 폰
    assert!(pc_has("글에 없거나 확실하지 않아서 ${done ? '비어 있어요' : '못 넣어요'}"));
    m.want("비는 칸", line_in(office, "'입고가 2는 글에 없거나 확실하지 않아서 못 넣어요'"), &["빈 채로 남아요", "묶음에서 적어요"]);
    assert!(pc_has("`확인할 것 ${rest}개`") && pc_has("글에 적힌 것 가운데 안 넣은 것이 있어요"));
    m.want("안 넣는 것", line_in(office, "불량 · 비고 · 운송장은 안 들어가요"), &["'확인할 것 1개'", "**[묶음 보기]**", "**[지우기]**"]);
    assert!(pc_has("모델 · 통신사 · 입고가가 이미 다 들어 있어요. [묶음 보기]에서 [확인]해 주세요`"));
    m.want("다 찬 폰", line_in(office, "'이미 다 들어 있어요'"), &["**[묶음 보기]**", "[확인]해요"]);
    m.want("잘못 넣음", line_in(office, "[되돌리기]가 없어요"), &["**[이름 바꾸기]**", "통신사 · 입고가 칸"]);
    assert!(pc_has("`붙인 글: ${said}`") && pc_has("`다음 이름 붙이기 (${") && pc_has("맞는 모델이 있으면 색을 눌러 주세요. 바로 붙어요"));
    assert!(pc_has("h('h3', {}, '새로 만들기')") && pc_has("'만들고 붙이기'"));
    let name = line_in(office, "'붙인 글: …'");
    m.want("이름", name, &["**[다음 이름 붙이기]**", "색을 누르면 바로 붙어요", "'새로 만들기'", "채워져 있어요", "**[만들고 붙이기]**", "같은 글의 폰"]);
    // KOT3-3: 옆 상자의 상품 바코드가 붙어 온 폰. 창의 노란 글과, 고른 뒤의 두 물음이에요.
    m.want("옆 상자의 바코드", line_in(office, "'번호 바코드는 SM-A175인데 같이 온 모델은 달라요 …'"), &["상자를 보고 SM-A175 모델을", "옆 상자의 상품 바코드"]);
    assert!(code_has("pc/naming.rs", "상품 바코드는 {on}의 것인데 이 상자에 적힌 것과 달라요. 상자를 보고 골라 주세요"));
    m.want("상자와 다른 바코드", line_in(office, "'상품 바코드는 ○○의 것인데 이 상자에 적힌 것과 달라요 …'"), &["상자를 보고", "맨 뒤에 있는 것이 그 바코드의 모델", "찾기 칸"]);
    assert!(code_has("pc/naming.rs", "이 상품 바코드는 지금 {name} {colour}{} 기억돼 있어요") && pc_has("[['move', '바코드도 바꾸기'], ['leave', '이 폰만 이름 붙이기']]"));
    m.want("누구의 바코드", line_in(office, "'이 상품 바코드는 지금 ○○로 기억돼 있어요 …'"), &["잘 모르겠으면 **[이 폰만 이름 붙이기]**", "**[바코드도 바꾸기]**"]);
    assert!(code_has("pc/naming.rs", "이 바코드로 온 {} {} 폰이 벌써 {came}대예요"));
    m.want("같은 답을 되풀이", line_in(office, "'이 바코드로 온 ○○ 폰이 벌써 2대예요'"), &["잘못 기억된 것일 수", "상자 하나만 따로 찍은 폰도", "**[바코드도 바꾸기]**"]);
    assert!(pc_has("같은 바코드의 ${k}대는 안 바꿨어요. 상자를 보고 이름을 확인해 주세요`"));
    m.want("안 바꾼 폰", line_in(office, "'같은 바코드의 2대는 안 바꿨어요. 상자를 보고 이름을 확인해 주세요'"), &["라벨이나 코드가 다른 모델", "노란 글이 붙은 폰", "**[확인]**한 재고"]);
    m.want("잘못 바꾼 바코드", line_in(office, "**[바코드도 바꾸기]**를 잘못 눌렀으면"), &["먼저 모델을 고르고", "한 번 더 눌러요"]);
    assert!(code_has("pc/naming.rs", "{on} SM-{number}인데 SM-{picked} 모델을 골랐어요. 그래도 붙일까요?"));
    m.want("다른 기종", line_in(office, "SM-S942 모델을 골랐어요. 그래도 붙일까요?'"), &["**[아니요]**", "다시 골라요"]);
    assert!(code_has("pc/naming.rs", "번호는 아이폰인데 갤럭시 모델을 골랐어요. 그래도 붙일까요?"));
    m.want("다른 회사", line_in(office, "'번호는 아이폰인데 갤럭시 모델을 골랐어요 …'"), &["**[아니요]**", "똑같아요"]);
    assert!(pc_has("'바로 확인하면 돼요'") && pc_has("`글과 다른 모델이에요 · 붙인 글: ${said}`"));
    // [확인]이 출고가로 채울 입고가는 채울 것으로 안 세요(`cost_left`). 카톡의 금액은 빠졌을 수 있어서 그 값은 보고 눌러요.
    assert!(pc_has("'cost_left', 'sold_unconfirmed'"));
    m.want("바로 확인", line_in(office, "'바로 확인하면 돼요'"), &["'확인하면 ○○원'이 보이면 그 값이 맞는지만 보고", "**[확인]**"]);
    // 이미 이름이 있는 폰의 단추는 [이름 바꾸기]예요.
    assert!(pc_has("u.model ? '이름 바꾸기' : '이름 붙이기'"));
    m.want("글과 다름", line_in(office, "'글과 다른 모델이에요 · 붙인 글: …'"), &["**[이름 바꾸기]**"]);
    assert!(pc_has("text: '바코드와 다른 모델이에요', kind: 'key'"));
    m.want("바코드와 다름", line_in(office, "'바코드와 다른 모델이에요'"), &["다른 묶음에서 같은 바코드의 모델을 고치거나 잊어서", "먼저 온 묶음을 반려하거나 그 폰을 뺐을 때도", "상자를 보고", "**[이름 바꾸기]**", "맞으면 그대로 **[확인]**"]);
    assert!(pc_has("const cost = m.cost_left ?? m.cost_wait;") && pc_has("`원가 대기 ${cost}`"), "목록의 원가 대기 수");
    m.want("목록의 원가 대기", line_in(office, "목록의 '원가 대기 3'"), &["입고가를 직접 넣어야 하는 대수", "[확인]하면 출고가가 저절로 들어갈 폰은 세지 않아요"]);
    assert!(pc_has("대에 넣었어요`"));
    m.want(
        "입고가 붙이기",
        line_in(office, "입고가 칸 하나를 누르고"),
        &["일련번호와 입고가", "번호마다", "금액만 복사했으면", "아래로 차례대로", "'n대에 넣었어요'", "**[되돌리기]**"],
    );
    // 돈 칸: 이상한 값은 넣기 전에 묻고(확인할 글은 logic.js), 두 사람이 같은 칸을 고치면 말없이 덮지 않아요.
    assert!(pc_has("대에 입고가 ${fmtWon(cost)}을 넣을까요?") && pc_has("의 입고가가 그사이 ${won(was.cost)}으로 바뀌었어요. ${won(cost)}으로 바꿀까요?`"));
    m.want("이상한 입고가", line_in(office, "95만을 95로"), &["넣기 전에 물어요", "**[아니요]**", "앞의 값으로"]);
    m.want("둘이 고칠 때", line_in(office, "'그사이 ○원으로 바뀌었어요. ○원으로 바꿀까요?'"), &["둘이 같은 폰의 입고가", "**[아니요]**"]);
    assert!(pc_has("`출고가 ${fmtWon(price)}이 맞나요? 원 단위로 적어 주세요`"));
    m.want("이상한 출고가", line_in(office, "'출고가 ○원이 맞나요?'"), &["만 원보다 작거나 천만 원보다", "**[아니요]**", "원 단위로"]);
    assert!(pc_has("내가 등록한 묶음은 다른 사람이 확인해요"));
    m.want("내 묶음", line_in(office, "자기가 넣은 묶음을"), &["[확인]하지 못해요", "다른 개통실 사람이나 관리자"]);
    // 6절의 같은 규칙: 앱으로 등록한 것만이 아니에요.
    let six = section(&two, "\n## 6. ");
    m.want("6절 내 묶음", line_in(six, "'내가 등록한 묶음은 다른 사람이 확인해요'"), &["앱이나 PC [입고하기]로 등록한 묶음"]);
    m.done();
}

/// PASTEGUIDE: 다른 화면에서 붙이거나 찍으면 어디로 가는지, 번호 찾기 · 원가 대기 · 접수에 붙이는 법.
#[test]
fn guides_teach_paste_anywhere() {
    let two = read(STAGE2_GUIDE);
    let any = part_of(pc_intake(&two), "다른 화면에서");
    let mut m = Missing::default();
    assert!(pc_has("를 [번호 찾기]에서 찾았어요`") && pc_has("붙인 글을 [입고하기]로 가져왔어요`") && pc_has("[입고 완료]를 눌러야 들어가요`"));
    m.want(
        "어디로",
        line_in(any, "서버에 다 있는 번호면"),
        &["**[번호 찾기]**", "없는 번호가 하나라도 있으면 **[입고하기]**", "직원은 늘 [입고하기]", "**[입고 완료]**를 눌러야 들어가요"],
    );
    m.want("확인 대기에서", line_in(any, "번호와 모델이 같이 적힌 글"), &["**[확인 대기]**", "묶음 화면", "**[입고하기]**", "번호만", "[확인]까지 끝난 폰의 글은 [번호 찾기]"]);
    assert!(pc_has("return `창을 닫은 뒤 ${"));
    m.want("안 바뀔 때", line_in(any, "'창을 닫은 뒤 붙여 주세요'"), &["창이 떠 있거나", "상담 · 접수를 적는 중", "저장 안 한 것"]);
    assert!(pc_has("const MANY_MAX = 500;") && pc_has("copier('표', ") && pc_has("copier('일련번호', ") && pc_has("`${what} 복사`"));
    m.want("번호 찾기", line_in(any, "- **[번호 찾기]**:"), &["여러 줄을", "바로 찾아", "표로"]);
    m.want("여러 대", any, &["[불량으로] · [위치 고치기]", "한꺼번에 500대까지"]);
    m.want("표 복사", line_in(any, "**[표 복사]**"), &["시트", "**[일련번호 복사]**"]);
    assert!(pc_has("머리줄(일련번호 · 입고가)까지 복사해 주세요"));
    m.want("원가 대기", line_in(any, "- **[원가 대기]**:"), &["일련번호와 입고가", "미리", "**[넣기]**"]);
    assert!(pc_has("괄호 속 말 때문에 입고가인지 알 수 없어요. 입고가가 맞으면 ") && pc_has("입고가가 맞으면 그 말을 빼고 붙여 주세요"));
    m.want("무슨 돈인지 모르는 금액", line_in(any, "'매입가(VAT별도)'"), &["'단가(출고가)'", "넣지 않고 까닭을", "머리줄을 '입고가'로 고쳐서"]);
    m.want("접수", line_in(any, "- **접수**:"), &["손님", "나눠 들어가요", "[판매 ② 안내](판매2-안내.md) 2절"]);
    // 6절의 [원가 대기] 줄: 빠진 0은 이제 저절로 채워 찾아요.
    assert!(pc_has("· 앞의 0을 채워 찾았어요"));
    m.want("빠진 0", line_in(section(&two, "\n## 6. "), "'못 찾음 · 앞의 0이 빠졌을 수 있어요'"), &["'맞음 · 앞의 0을 채워 찾았어요'"]);
    m.done();
}

/// PASTEGUIDE: 앱 안내 3절의 [붙여넣기]와 카톡 [공유], 2단계 안내의 [번호 붙여넣기](찍어서 처리 · 재고조사).
#[test]
fn app_guide_teaches_paste() {
    const UI: &str = "inventory/app/ui";
    let app = read(APP_GUIDE);
    let intake = section(&app, "\n## 3. ");
    let from = intake.find("**붙여넣기로 입고").expect("붙여넣기로 입고 마디");
    let to = intake.find("**입고 1/3").expect("1/3");
    assert!(from < to, "붙여넣기 마디는 입고 1/3 앞이에요");
    let paste = &intake[from..to];
    let html = format!("{UI}/index.html");
    let mut m = Missing::default();
    assert!(repo_has(&html, "<button id=\"btn-paste1\" class=\"big\">붙여넣기</button>") && repo_has(&html, "<button id=\"btn-paste-ok\" class=\"primary\">넣기</button>"));
    m.want("붙여넣기", line_in(paste, "**[붙여넣기]**"), &["복사하고", "1/3 맨 위", "**[넣기]**", "2/3"]);
    let share = "굳폰 재고: 붙여넣기로 입고";
    assert!(repo_has("inventory/app/plugins/boxscan/android/src/main/AndroidManifest.xml", &format!("android:label=\"{share}\"")));
    assert!(repo_has(&format!("{UI}/inv/share-in.js"), "받은 글은 30분이 지나서 지웠어요"));
    m.want("공유", line_in(paste, "**[공유]**"), &["카톡", &format!("**[{share}]**"), "로그인한 뒤", "30분"]);
    assert!(repo_has(&format!("{UI}/inv/paste-rules.js"), "head = '같이 넣어요'"));
    m.want("같이 넣는 것", line_in(paste, "'같이 넣어요: …'"), &["거래처", "통신사", "송장 번호", "바로 2/3으로", "1/3"]);
    assert!(repo_has(&format!("{UI}/inv/paste.js"), "`일련번호 ${serials.length}개 복사`") && repo_has(&format!("{UI}/inv/intake.js"), "`일련번호 ${doneNumbers.length}개 복사`"));
    m.want("일련번호 모음", line_in(paste, "**[일련번호 n개 복사]**"), &["맨 아래", "한 줄에 하나씩", "한 대여도", "3/3"]);
    assert!(repo_has(&format!("{UI}/inv/paste.js"), "`확인할 줄 ${doubts}개 보기`") && repo_has(&html, "class=\"link\">글 고치기</button>"));
    m.want("볼 줄", line_in(paste, "**[확인할 줄 n개 보기]**"), &["노란 글", "**[글 고치기]**", "**[취소]**"]);
    assert!(repo_has(&format!("{UI}/inv/intake.js"), "`방금 붙인 ${n}대 되돌리기`"));
    // 박스를 먼저 찍고 글을 나중에 붙였을 때
    assert!(repo_has(&format!("{UI}/inv/paste-rules.js"), "대에 글의 내용을 더해요("));
    m.want("찍은 폰에 붙이기", line_in(paste, "'이미 목록에 있는 n대에 글의 내용을 더해요'"), &["모델 이름 · 통신사 · 비고"]);
    assert!(repo_has(&html, "이번에 온 대수") && repo_has(&format!("{UI}/inv/paste-rules.js"), "pair[0] === 'declared_count'"));
    m.want("되돌리기", line_in(paste, "**[방금 붙인 n대 되돌리기]**"), &["껐다 켠 뒤", "**[이 폰 빼기]**", "온 대수가 비어요", "**이번에 온 대수**"]);
    m.want("손으로 친 번호", line_in(paste, "손으로 친 번호"), &["라벨 사진이 없어도", "한 번 더", "그 박스를 찍으면"]);
    m.want("입고가", line_in(paste, "입고가는"), &["개통실이 PC에서", "**[매장이 달라요]**"]);
    m.want("한 번에", line_in(paste, "500대"), &["누를 때만"]);

    // 박스를 안 찍은 번호: 처리 화면은 찍은 것처럼, 재고조사는 '손입력'으로 세요.
    let two = read(STAGE2_GUIDE);
    assert!(repo_has(&html, "<button id=\"btn-act-paste\" class=\"link\">번호 붙여넣기</button>") && repo_has(&html, "<button id=\"btn-stocktake-paste\">번호 붙여넣기</button>"));
    m.want("찍어서 처리", line_in(section(&two, "\n## 2. "), "**[번호 붙여넣기]**"), &["카톡", "찍은 것처럼"]);
    m.want("재고조사", line_in(section(&two, "\n## 4. "), "**[번호 붙여넣기]**"), &["'손입력'"]);
    m.want("앱 번호 찾기", line_in(section(&app, "\n## 5. "), "글을 그대로 붙여도"), &["번호만"]);
    m.done();
}

/// 노트에서-빠진-것 · PASTEGUIDE: 직원 메뉴에 [입고하기]가 생겼고, PC 접수의 일련번호는 찍거나 붙여도 되고, 손님 정보는 한꺼번에 붙여요.
#[test]
fn sales_guides_follow_paste_intake() {
    let sales1 = read(SALES1);
    let sales2 = read(SALES2);
    let mut m = Missing::default();
    assert!(pc_has("{ id: 'consult', label: '상담' }, { id: 'intake', label: '입고하기' }, { id: 'myslips', label: '내 접수' }"));
    let tabs = line_in(section(&sales1, "\n## 2. "), "4. 직원 화면에는");
    m.want("직원 메뉴", tabs, &["**[상담]**", "**[입고하기]**", "**[내 접수]**", "(2단계-안내.md)", "입고는 출근을 찍어야"]);
    for (name, path) in [("설치", GUIDE), ("앱", APP_GUIDE), ("2단계", STAGE2_GUIDE), ("판매1", SALES1), ("판매2", SALES2), ("판매3", SALES3), ("판매4", SALES4)] {
        m.hold("직원 메뉴", !read(path).contains("탭만 있어요"), &format!("{name} 안내에 '탭만 있어요'가 없어요"));
    }

    // 접수: 손님 글을 통째로 붙이면 나눠 넣어요. 폰 앱과 PC가 같은 말이에요.
    let two = section(&sales2, "\n## 2. ");
    let whole = line_in(two, "통째로 붙이면");
    assert!(pc_has("}넣었어요`") && pc_has("이미 적혀 있어서 그대로 뒀어요") && pc_has("이 글은 못 넣었어요: "));
    // 앱의 손님 글 규칙은 slip-paste.js에 있다가 PC와 같이 쓰는 customer-split.js로 옮겨 가요. 어느 쪽에 있어도 돼요.
    let ui = concat!(env!("CARGO_MANIFEST_DIR"), "/../app/ui/inv");
    let app_has = |words: &str| ["slip-paste.js", "customer-split.js"].iter().any(|file| fs::read_to_string(format!("{ui}/{file}")).is_ok_and(|js| js.contains(words)));
    assert!(app_has("나눠 ") && app_has("이미 적혀 있어서 그대로 뒀어요") && app_has("이 글은 못 넣었어요: "));
    m.want(
        "손님 글",
        whole,
        &["이름 · 전화 · 주민번호 · 주소", "폰 앱 · PC 같아요", "**[되돌리기]**", "이미 적은 칸은 그대로", "'이 글은 못 넣었어요: …'", "특이사항 · 판매 메모"],
    );
    m.want("다른 손님의 글", line_in(two, "적힌 손님과 다른 사람의 글"), &["하나도 안 넣고", "새 손님이면 칸을 비우고 다시 붙여요"]);
    assert!(pc_has("달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요") && app_has("달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요"));
    // 구분은 저절로 안 바꾸고, 증거가 뚜렷할 때만 단추로 바꿔요. 되돌리면 구분까지 돌아가요.
    for (line, button) in [("손님이 미성년자예요", "미성년자로 바꾸고 넣기"), ("법인번호가 있어요", "법인으로 바꾸고 넣기")] {
        let said = format!("line: '{line}', button: '{button}'");
        assert!(pc_has(&said) && app_has(&said), "{said}");
        m.want(button, line_in(two, &format!("**[{button}]**")), &["저절로 바꾸지는 않아요", "법정대리인(대표) 칸까지", "구분 칸을 손으로 바꿔도 똑같이", "**[되돌리기]**는 구분까지"]);
    }
    assert!(pc_has("if (customerPicked(split, kind)) write(customerSwitch);") && repo_has("inventory/app/ui/inv/slip.js", "if (customerPicked(SL.split, SL.cust.kind)) takeSplit(customerSwitch("));
    assert!(pc_has("'구분을 개인으로 되돌렸어요'") && app_has("'구분을 개인으로 되돌렸어요'"));
    // 거꾸로 구분은 미성년자인데 어른의 주민번호면 물어요.
    assert!(pc_has("주민번호로 보면 어른이에요. 부모님 번호면 대리인 칸에 적고") && app_has("주민번호로 보면 어른이에요. 부모님 번호면 대리인 칸에 적고"));
    m.want("어른 물음", line_in(two, "구분은 미성년자인데"), &["어른의 주민번호", "돌아가서 고치고", "**[그대로 접수]**", "폰 앱 · PC 같아요"]);
    assert!(pc_has("한 대만 붙여 주세요`") && app_has("팔 폰의 번호 하나만 붙여 주세요"));
    m.want("앱 일련번호", line_in(two, "일련번호 칸에 그대로 붙여도"), &["번호만", "두 대"]);
    m.want("PC 일련번호", line_in(two, "매장 카운터 PC에 직원으로 로그인하면"), &["찍개로 찍거나", "붙이거나", "손으로 적어요(갤럭시 7자리 숫자, 아이폰 10자리)"]);
    m.done();
}

/// 노트에서-빠진-것: 붙여넣기 묶음들이 적어 준 말 가운데 안내서에 없던 것. [번호 찾기]의 글쇠와 여러 대 바꾸기(PX), [원가 대기]의
/// 머리줄(PX), 뒤 카메라(PB2), 자동 로그아웃과 답을 못 받은 묶음(PW), 개발 안내의 [공유] 시험(PA).
#[test]
fn guides_carry_the_notes_of_the_paste_bundles() {
    let two = read(STAGE2_GUIDE);
    let part = pc_intake(&two);
    let any = part_of(part, "다른 화면에서");
    let mut m = Missing::default();
    // Ctrl+Enter는 바로 찾고, 사람이 친 Enter(찍개처럼 빠르지 않아요)는 막지 않아서 그대로 새 줄이에요.
    assert!(pc_has("if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {\n      e.preventDefault();\n      find();\n"));
    assert!(pc_has("if (!keys.fast(e.timeStamp, whole, true)) return;\n      e.preventDefault();\n"));
    m.want("PX-3", line_in(any, "- **[번호 찾기]**:"), &["[찾기]를 안 눌러도", "**Enter**가 새 줄", "**Ctrl+Enter**가 [찾기]"]);
    assert!(pc_has("같이 할 수 있는 일이 없어요. 상태가 같은 폰만 골라 주세요") && pc_has("중간에 멈췄어요. "));
    // 찾은 폰은 모두 체크된 채로 나와요(체크를 뺀 번호만 기억해요). 모르고 누르면 다 바뀌어요.
    assert!(pc_has("let off = new Set();") && pc_has("box.checked = !off.has(number);"));
    m.want("PX-6", line_in(any, "처음부터 다 체크돼 있어요"), &["안 바꿀 폰은 체크를 빼고", "다 같이 할 수 있는 단추만"]);
    m.want("PX-6", line_in(any, "한꺼번에 500대까지"), &["바꾸는 중에 다른 메뉴로 가면 거기서 멈춰요"]);
    assert!(pc_has("머리줄(일련번호 · 입고가)까지 같이 복사해 붙여 주세요"));
    m.want("PX-4", line_in(any, "- **[원가 대기]**:"), &["줄을 통째로 복사할 때는", "머리줄까지 같이"]);
    // 앞 카메라 사진은 거울처럼 뒤집혀서 어느 상자의 상품 바코드인지 몰라요.
    assert!(repo_has("inventory/core/src/label.rs", "fn mirrored(reads: &[Read]) -> bool {"));
    m.want("PB2-1", line_in(part_of(part, "상자 사진"), "여섯 개까지"), &["뒤 카메라로"]);
    assert!(pc_has("오래 손대지 않아 자동으로 로그아웃됐어요") && pc_has("에 안 넣은 폰 ${left.n}대가 지워졌어요`"));
    m.want("PW-6", line_in(part_of(part, "잘못 붙였을 때"), "다른 메뉴에 다녀와도"), &["자동으로 로그아웃되면 묻지 않고 지워지니"]);
    assert!(pc_has("back: s.tries > 1 && s.batch_id") && pc_has("button('목록으로 돌려놓기', "));
    m.want("PW", row_in(part_of(part, "빨간 글"), "답을 못 받았어요"), &["다시 보내도 그대로면 **[목록으로 돌려놓기]**"]);
    assert!(repo_has("inventory/app/plugins/boxscan/android/src/test/java/TextShareActivityTest.kt", "class TextShareActivityTest"));
    m.want("PA-5", &read(concat!(env!("CARGO_MANIFEST_DIR"), "/../README.md")), &["`TextShareActivityTest`"]);
    m.done();
}

/// PASTESPEC: 붙여넣기 입고 설계(2026-12-23)가 합쳐진 코드와 같은 말을 해요: 주소의 칸과 한도 · 올리는 파일 · 단추와 화면 글 · 앱.
#[test]
fn paste_design_follows_the_code() {
    let design = read(&format!("{SPECS}/2026-12-23-paste-intake-design.md"));
    let mut m = Missing::default();
    // 2장: 용량으로 끝나는 열 글자의 보기는 진짜로 묻는 글이에요. 색과 용량을 붙여 쓴 `BLACK128GB`는 이름이라 안 물어요.
    assert!(pc_has("...(capEnd(u) && { doubt: ['ask'] })"));
    assert!(repo_has("inventory/server/pc/test/paste-read.test.mjs", "`OPPOX8P256[${P1}] ?ask`"));
    m.want("2장", section(&design, "\n## 2. "), &["끝이 용량인 열 글자(`OPPOX8P256`)"]);

    // 3-4 · 3-5 · 3-6: 꼭 있어야 하는 칸, 답의 `split`, 못 찾았을 때의 찾기, 긴 원문.
    let rows = part_of(&design, "3-4. ");
    assert!(code_has("pc/intake.rs", "\"split\": name.map(|name| {"));
    m.want("3-4", rows, &["`brand` · `number` 말고는 없어도 돼요"]);
    m.want("3-4", line_in(rows, "- `split`"), &["`{model, colour, capacity}`", "`split_name`", "[새 모델 만들기]"]);
    // 번호와 모델이 어긋난 폰은 같은 글의 폰들과 묶지 않아요(하나를 고르면 모두 바뀌니까요).
    assert!(code_has("pc/intake.rs", "        _ if found.kind_warn"));
    m.want("3-4", rows, &["번호와 모델이 어긋나거나 번호가 규칙에 안 맞으면 `group`은 `null`이에요"]);
    assert!(code_has("pc/intake.rs", "if !hits.is_empty() || !names::rememberable(q) {"));
    m.want("3-5", part_of(&design, "3-5. "), &["붙여 친 말(`17프로`)", "3-2처럼 읽어서"]);
    assert!(code_has("pc/intake.rs", "const RAW_MAX: usize = 200;") && code_has("pc/intake.rs", "r.raw.chars().count() <= RAW_MAX"));
    m.want("3-6", part_of(&design, "3-6. "), &["`raw`가 200자를 넘는 것은 `other`로만 세요"]);

    // 3-10: 이 설계로 더한 화면 파일은 모두 적혀 있어요.
    let files = part_of(&design, "3-10. ");
    for file in [
        "paste-read.js",
        "paste-everywhere.js",
        "view-intake.js",
        "intake-list.js",
        "intake-pick.js",
        "cost-paste.js",
        "lookup-many.js",
        "slip-paste.js",
        "barcode.js",
        "barcode-worker.js",
        "barcode-math.js",
        "zxing-reader.js",
        "zxing-share.js",
        "zxing_reader.wasm",
        "zxing-LICENSE.txt",
    ] {
        assert!(code_has("pc/files.rs", &format!("pc_file!(\"{file}\", ")), "{file}");
        m.want("3-10", files, &[&format!("`{file}`")]);
    }

    // 4-1: 큰 칸 옆의 단추, 못 읽은 줄의 단추, 물어볼 것의 노란 글, 한도, 모델 고정과 짝.
    let intake = part_of(&design, "4-1. ");
    assert!(pc_has("button('사진으로 입고', ") && pc_has("button('모델 고정', ") && pc_has("button('비우기', ") && pc_has("button('고치기', "));
    m.want("4-1", intake, &["[사진으로 입고] · [모델 고정] · [비우기]", "[고치기] · [지우기]"]);
    let ask = "원래 글을 한 번 더 봐 주세요. 취소 · 반품이나 다른 거래처 이야기가 곁에 있거나, 번호 · 색 · 통신사 · 입고가가 확실하지 않아요";
    assert!(pc_has(&format!("ask: '{ask}',")) && repo_has("inventory/app/ui/inv/paste-rules.js", &format!("ask: '{ask}',")));
    m.want("4-1", intake, &[&format!("물어볼 것(`ask`) \"{ask}\"")]);
    assert!(pc_has("export const LIST_MAX = 1000;") && pc_has("export const MAX_UNITS = LINE_MAX;") && pc_has("export const LINE_MAX = 500;"));
    m.want("4-1", intake, &["목록은 1,000대까지", "500대씩 나눠요"]);
    let twice = "맞으면 Enter를 한 번 더 눌러 주세요";
    assert!(pc_has(twice) && pc_has("상자마다 어느 것을 먼저 찍어요?"));
    m.want("4-1", intake, &[&format!("\"{twice}\""), "찍은 차례만으로 짝을 모르면"]);

    // 4-2 · 4-3: 안 옮기는 자리에서는 까닭을 말해요. 번호 칸마다 쓰는 것.
    let anywhere = part_of(&design, "4-2. ");
    assert!(pc_has("return `창을 닫은 뒤 ${") && pc_has("끝에 Enter를 안 보내는 찍개예요. 그대로 써도 돼요. 찍개 설정에서 Enter를 켜면 조금 더 빨라요"));
    m.want("4-2", anywhere, &["\"창을 닫은 뒤 찍어 주세요\"", "\"끝에 Enter를 안 보내는 찍개예요. 그대로 써도 돼요. 찍개 설정에서 Enter를 켜면 조금 더 빨라요\"", "주민번호가 든 글 같은 손님 글"]);
    assert!(pc_has("export const LOOK_MS = 120;") && pc_has("const SLOW_MS = 90;") && pc_has("? 600 : 400;") && pc_has("export const SEAM_MS = 1_000;") && pc_has("return seamOf(pace);") && pc_has("찍은 글이 이 칸에 들어갔어요. 칸을 봐 주세요") && pc_has("덜 읽혔어요. 다시 찍어 주세요"));
    m.want("4-2 찍개", anywhere, &["글쇠 사이 50ms 안", "90ms", "0.12초", "0.6초", "앞부분일 수 있는 글", "\"찍은 글이 이 칸에 들어갔어요. 칸을 봐 주세요\"", "\"덜 읽혔어요. 다시 찍어 주세요\"", "\"안 들어간 찍기는 소리로 알리기\""]);
    // 이어 찍은 둘이 붙었거나, 찍는 가운데 [입고 완료]를 누른 때
    for said in ["둘이 붙어서 못 읽었어요. 둘 다 다시 찍어 주세요", "찍은 것을 읽고 있어요. 잠깐 뒤에 다시 눌러 주세요"] {
        assert!(pc_has(said), "{said}");
        m.want("4-2 이어 찍기", &anywhere.replace("\n  ", " "), &[&format!("\"{said}\"")]);
    }
    let boxes = part_of(&design, "4-3. ");
    assert!(pc_has("번호라서 [번호 찾기]에서 찾았어요") && pc_has("입고가인지 출고가인지 알 수 없어서 넣지 않았어요."));
    m.want("4-3", boxes, &["`cost-paste.js`", "\"번호라서 [번호 찾기]에서 찾았어요\"", "머리줄까지 같이 붙이라고"]);
    m.hold("4-3", !boxes.contains("`readStock`"), "번호 칸은 `readStock`을 안 써요");

    // 5장: 카톡의 [공유], 박스를 안 찍은 번호를 붙이는 단추, 창에서 손으로 친 번호.
    let app = section(&design, "\n## 5. 앱");
    let share = "굳폰 재고: 붙여넣기로 입고";
    assert!(repo_has("inventory/app/plugins/boxscan/android/src/main/AndroidManifest.xml", &format!("android:label=\"{share}\"")));
    assert!(repo_has("inventory/app/ui/inv/share-in.js", "const KEEP_MS = 30 * 60_000;"));
    assert!(repo_has("inventory/app/ui/index.html", ">번호 붙여넣기</button>"));
    m.want("5장", app, &["[공유]", &format!("\"{share}\""), "30분", "[번호 붙여넣기]", "손으로 친 번호"]);
    // 7장: 쓰는 법이 있는 안내서예요.
    assert!(read(STAGE2_GUIDE).contains("\n## PC에서 입고하기 (붙여넣기 · 찍개 · 사진)"));
    m.want("7장", line_in(section(&design, "\n## 7. "), "- 안내서: "), &["2단계 안내의 'PC에서 입고하기'", "1단계 앱 안내 3절"]);
    m.done();
}

/// PASTESPEC: 앞서 굳은 약속 · 설계 문서들도 붙여넣기 입고로 더해진 표 · 칸 · 주소 · 직원 메뉴를 한 줄씩 알아요.
#[test]
fn contracts_know_the_paste_intake() {
    const FROM: &str = "2026-12-23 붙여넣기 입고";
    let server = read(SPEC_STAGE1);
    let contracts = read(&format!("{SPECS}/2026-12-04-inventory-stage1-contracts.md"));
    let mut m = Missing::default();
    // 표와 칸: DB 판 9(1단계 설계 9-3). 앱이 보내는 칸(1단계 약속 2-3)은 내용 해시에 안 들어가요(4-4의 칸은 굳었어요).
    assert!(code_has("db/schema.rs", "pub const SCHEMA_VERSION: i64 = 9;"));
    let tables = part_of(&server, "9-3. ");
    for column in ["via", "name_text", "name_key"] {
        assert!(code_has("db/schema_v9.sql", &format!("ALTER TABLE units ADD COLUMN {column} TEXT;")));
        m.want("9-3 units", line_in(tables, "  - 판 9("), &[&format!("`{column}`")]);
    }
    assert!(code_has("db/schema_v9.sql", "CREATE TABLE model_texts ("));
    m.want("9-3 model_texts", line_in(tables, "- `model_texts`("), &["판 9", FROM]);
    assert!(code_has("intake/body.rs", "via: Option<String>,") && !code_has("intake/receipt.rs", "name_text"));
    m.want("2-3", line_in(part_of(&contracts, "2-3. "), "| `via` · `name_text` |"), &["`\"paste\"`", "120자", "내용 해시(4-4)에는 안 들어가요", FROM]);

    // 주소: [입고하기] 다섯(직원도), [이름 붙이기] 창의 후보, 기억 잊기.
    let pc = part_of(&contracts, "2-7. ");
    for path in ["/intake/lists", "/intake/read", "/intake/models", "/intake/photo", "/intake\""] {
        assert!(code_has("pc/mod.rs", &format!("(\"{path}")), "{path}");
    }
    m.want("2-7", line_in(pc, "`GET intake/lists`"), &["`POST intake/read`", "`GET intake/models`", "`POST intake/photo`", "`POST intake`", "`staff`·`office`·`admin`", FROM]);
    assert!(code_has("pc/mod.rs", ".get(\"/units/{unit_id}/model\", naming::name_hints)") && code_has("pc/mod.rs", ".post(\"/model-keys/forget\", "));
    m.want("2-7", line_in(pc, "`GET units/{unit_id}/model`"), &["`POST model-keys/forget`", FROM]);
    assert!(code_has("pc/view.rs", "\"name_text\": ") && code_has("pc/view.rs", "\"to_name\".to_string(),") && code_has("pc/view.rs", "[\"name_kinds\"]"));
    m.want("2-9", line_in(part_of(&contracts, "2-9. "), "폰의 `via` · `name_text`"), &["`to_name`", "`text_differs`", "`name_kinds`", "`cost_left`", FROM]);
    assert!(code_has("pc/naming.rs", "\"same_text_unit_ids\": left,") && code_has("pc/naming.rs", "ApiError::of(Code::Changed)"));
    // 이미 이름이 있는 폰들도 물어요: 그 폰들의 지금 모델(`same_text_model_id`)을 받은 그대로 다시 보내야 붙어요.
    assert!(code_has("pc/naming.rs", "\"same_text_model_id\": left_model,"));
    m.want("2-11", line_in(part_of(&contracts, "2-11. "), "`same_text_unit_ids`"), &["`same`", "`same_text_model_id`", "바꾸기 전과 같은 모델", "`was`", "409 `changed`", "`text`", FROM]);

    // 직원 메뉴와 문지기: [상담] · [내 접수]만이던 옛 말에 [입고하기]를 붙여요.
    assert!(pc_has("{ id: 'consult', label: '상담' }, { id: 'intake', label: '입고하기' }, { id: 'myslips', label: '내 접수' }"));
    assert!(code_has("pc/intake.rs", "pub async fn lists(g: SalesGet,") && code_has("pc/intake.rs", "g: Result<SalesWrite, ApiError>"));
    let sales1 = read(&format!("{SPECS}/2026-12-16-sales1-contracts.md"));
    m.want("판매 ① 약속 3-1", line_in(&sales1, "- **직원 세션은 위 표의 '직원'이 있는 주소만**"), &["`intake`", FROM]);
    m.want("판매 ① 약속 3-7", line_in(&sales1, "화면은 `staff`면"), &["[입고하기]", FROM]);
    m.want("판매 ① 약속 4-2", line_in(&sales1, "- 지금 PC 주소의 문지기("), &["`intake`", FROM]);
    let consult = read(&format!("{SPECS}/2026-12-16-sales1-consult-design.md"));
    m.want("판매 ① 설계 5-5", line_in(&consult, "- 직원 PC 세션은"), &["[입고하기]", FROM]);
    let slips = read(&format!("{SPECS}/2026-12-18-sales2-intake-design.md"));
    m.want("판매 ② 설계 5-8", line_in(&slips, "- 직원 PC 세션은"), &["[입고하기]", FROM]);
    let ui = read(&format!("{SPECS}/2026-12-17-ui-redesign-design.md"));
    m.want("화면 설계 직원", line_in(&ui, "  - 직원: "), &["[입고하기]", FROM]);
    m.done();
}

/// 판매 ③ 서식지 안내(계획 B Task 9): 절 차례(바뀌는 것 → 처음 한 번 → 인쇄 → 다시 인쇄 → 어긋나면 → 이럴 땐), 꼭 있는 글,
/// 터미널 말·진짜 주소·긴 숫자·연결 정보 한 줄·64자 16진이 없어요.
#[test]
fn sales3_guide_safe_and_ordered() {
    let text = read(SALES3);
    // 실무자 점검 DOCS-3: 관리자 화면에서 ⑮ 서식지는 맨 아래가 아니에요(그 아래가 ⑯ 단가표). 맨 위 바로가기로 가요.
    assert!(!text.contains("맨 아래 **⑮ 서식지**"));
    assert!(text.contains("바로가기"));
    assert!(pc_has("마디 바로가기"));
    let heads: Vec<&str> = text.lines().filter(|l| l.starts_with("## ")).collect();
    let want = [
        "## 1. 무엇이 바뀌나요",
        "## 2. 처음 한 번 (관리자)",
        "## 3. 서식지 인쇄하기",
        "## 4. 접수 뒤 다시 인쇄",
        "## 5. 칸이 어긋나면",
        "## 6. 견적서·안내장",
        "## 7. 이럴 땐",
    ];
    assert_eq!(heads.len(), want.len(), "{heads:?}");
    for (h, w) in heads.iter().zip(want) {
        assert!(h.starts_with(w), "{h} ≠ {w}");
    }
    for need in [
        "[서식지 인쇄]",
        "위치표 파일 넣기",
        "배율은 기본(100%)",
        "고칠 것",
        "손님 이름·번호·주민번호·주소는 손으로",
        "[견적서·안내장]",
        "안내장 문구 파일 넣기",
        "이 장들 시험 인쇄",
        "안내장 문구가 아직 없어요",
        "폰 앱으로 낸 접수",
        "(PC에서 낸 접수만이에요)",
    ] {
        assert!(text.contains(need), "{need}");
    }
    // 전체 점검 DOCS-2: 다시 인쇄할 값이 없는 접수가 무엇인지 틀리게 말하던 글은 없어야 해요.
    assert!(!text.contains("서식지 인쇄 전에 한 접수는"));
    // 전체 점검 DOCS-4: PC 목록은 줄이 아니라 접수번호를 눌러야 상세가 열려요. 다시 인쇄는 PC에서만 돼요.
    let s4 = section(&text, "## 4. 접수 뒤 다시 인쇄");
    assert!(!s4.contains("그 줄을 눌러"), "PC에서는 줄을 눌러도 열리지 않아요");
    assert!(s4.matches("접수번호를 눌러").count() >= 2, "판매사 · 개통실 두 줄 모두");
    assert!(s4.contains("PC **[내 접수]**") && s4.contains("PC **[접수]**"));
    assert!(pc_has("줄의 접수번호를 누르면"), "화면 안내 글과 같은 말");
    // PC [내 접수] 안내 글도 [접수]처럼 접수번호를 누르라고 말해요.
    assert!(
        pc_has("내가 낸 접수예요. ${KAKAO_NOTE} 줄의 접수번호를 누르면 처음 입력한 기록을 봐요."),
        "[내 접수] 안내 글"
    );
    // 전체 점검 3차(UX-9 · SLIP-1): 연결이 느려 인쇄 값을 못 붙인 접수도 다시 인쇄가 안 된다고 말하고(확인 한 장의 줄 그대로),
    // 유심만 접수는 다시 인쇄하기 전에 묻는다고 말해요.
    assert!(s4.contains("연결이 느려 인쇄 값을 붙이지 못한 접수"));
    let lost = "인쇄 값을 붙이지 못해 빼고 보내요. 이 접수는 서식지 다시 인쇄가 안 돼요";
    assert!(s4.contains(lost) && pc_has(lost), "{lost}");
    assert!(s4.contains(
        "유심만 접수예요. 서식지에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?"
    ));
    for bad in ["cargo", "터미널", "명령 프롬프트", "update_key"] {
        assert!(!text.contains(bad), "{bad}");
    }
    assert!(!text.to_ascii_lowercase().contains("powershell"));
    for url in urls(&text) {
        assert!(
            ["127.0.0.1", "inv.example.com", "example.com"].contains(&host(&url)),
            "{url}"
        );
    }
    let mut run = 0;
    for c in text.chars() {
        run = if c.is_ascii_digit() { run + 1 } else { 0 };
        assert!(run < 15, "15자리 넘는 숫자");
    }
    assert!(!text.contains("gpinv1."), "연결 정보 한 줄 꼴");
    assert!(!has_hex64(&text));
}

/// 판매 ④ 단가표 안내(계획 B Task 6): 절 차례(바뀌는 것 → 처음 한 번 → 상담 → 접수 → 상세 → 이럴 땐), 꼭 있는 글,
/// 터미널 말·진짜 주소·긴 숫자·연결 정보 한 줄·64자 16진이 없어요.
#[test]
fn sales4_guide_safe_and_ordered() {
    let text = read(SALES4);
    let heads: Vec<&str> = text.lines().filter(|l| l.starts_with("## ")).collect();
    let want = [
        "## 1. 무엇이 바뀌나요",
        "## 2. 처음 한 번 (관리자)",
        "## 3. 상담에서",
        "## 4. 접수할 때",
        "## 5. 접수 상세",
        "## 6. 이럴 땐",
    ];
    assert_eq!(heads.len(), want.len(), "{heads:?}");
    for (h, w) in heads.iter().zip(want) {
        assert!(h.starts_with(w), "{h} ≠ {w}");
    }
    for need in [
        "⑯ 단가표",
        "[단가표 파일 올리기]",
        "'시세표 서울' · '시세표 충청' · '시세표 세종'",
        "[안 씀]",
        "기종 맞추기",
        "추가 조건",
        "공통 조건",
        "[이 판 쓰기]",
        "[새로 보기]",
        "단가표 기준 받을 금액",
        "접수는 막지 않아요",
        "매장 몫",
        "지어낸 것",
    ] {
        assert!(text.contains(need), "{need}");
    }
    // 점검 DOCS-9: 화면과 안내가 같은 말(대리점)을 쓰고, 대리점 목록이 어디서 오는지 알려요.
    assert!(text.contains("추가 조건(대리점 · 기종 · 요금제)"));
    assert!(pc_has("추가 조건(대리점 · 기종 · 요금제)"));
    assert!(!text.contains("추가 조건(거래처") && !pc_has("추가 조건(거래처"));
    assert!(text.contains("⑭ 장부 이름표") && pc_has("⑭ 장부 이름표에서 켜 둔 대리점"));
    // 점검 DOCS-10: 출근 전 상담은 서울 표로 보인다는 것과 매장마다 고를 지역을 알려요.
    assert!(section(&text, "## 3. 상담에서").contains("출근을 찍기 전"));
    assert!(section(&text, "## 2. 처음 한 번").contains("충청·아산"));
    assert!(pc_has("충청·아산 매장은 충청"));
    for bad in ["cargo", "터미널", "명령 프롬프트", "update_key"] {
        assert!(!text.contains(bad), "{bad}");
    }
    assert!(!text.to_ascii_lowercase().contains("powershell"));
    for url in urls(&text) {
        assert!(
            ["127.0.0.1", "inv.example.com", "example.com"].contains(&host(&url)),
            "{url}"
        );
    }
    let mut run = 0;
    for c in text.chars() {
        run = if c.is_ascii_digit() { run + 1 } else { 0 };
        assert!(run < 15, "15자리 넘는 숫자");
    }
    assert!(!text.contains("gpinv1."), "연결 정보 한 줄 꼴");
    assert!(!has_hex64(&text));
}

/// 점검 TESTS-5: 공개 저장소의 설계 문서에 진짜 화면에서 옮긴 것처럼 읽히는 재고 대수·거래처 이름을 두지 않아요.
/// 진짜 값을 여기에 적으면 이 시험이 그 값을 다시 퍼뜨려서, 지어낸 예라고 적혀 있는지와 지어낸 이름이 들어 있는지만 봐요.
#[test]
fn specs_use_made_up_examples() {
    let design = read(SPEC_DESIGN);
    let head = design
        .lines()
        .find(|l| l.starts_with("### 재고 위치"))
        .expect("재고 위치 절");
    assert!(head.contains("지어낸"), "{head}");
    assert!(!head.contains("화면)"), "{head}");
    // 그 절에서 대수를 말하는 줄은 지어낸 숫자라고 적은 크기 어림 줄 하나와, '예:'를 붙인 본점 줄뿐이에요.
    // (재고조사 '한 번에 200대'는 대수가 아니라 만들 때의 기준이라 그대로 있어요.)
    let part = section(&design, head);
    let size = part
        .lines()
        .find(|l| l.contains("전체 약"))
        .expect("크기 어림 줄");
    assert!(size.contains("지어낸 숫자"), "{size}");
    assert!(
        size.contains("한 번에 200대를 찍을 수 있어야 해요"),
        "{size}"
    );
    assert!(!size.contains("많게는"), "{size}");
    let main_store = part
        .lines()
        .find(|l| l.starts_with("- **본점**"))
        .expect("본점 줄");
    assert!(main_store.contains("(예: "), "{main_store}");
    // 입고 거래처 예는 지어낸 이름이에요(큰 설계 5-2, 1단계 설계 5-1의 화면 그림).
    let supplier = design
        .lines()
        .find(|l| l.contains("폰클 '입고처', 예:"))
        .expect("거래처 예 줄");
    assert!(supplier.contains("예: `가상거래처`)"), "{supplier}");
    let stage1 = read(SPEC_STAGE1);
    let screen = stage1
        .lines()
        .find(|l| l.starts_with("[입고 1/3]"))
        .expect("입고 화면 그림");
    assert!(screen.contains("거래처 [가상거래처 ▾]"), "{screen}");
    // 1단계 설계가 말하는 전체 대수도 큰 설계의 지어낸 숫자와 같아요.
    let total = size
        .split("전체 약 **")
        .nth(1)
        .and_then(|r| r.split("**").next())
        .expect("전체 대수");
    let sqlite = stage1
        .lines()
        .find(|l| l.contains("SQLite에 아주 작은 양"))
        .expect("SQLite 크기 줄");
    assert!(sqlite.contains(&format!("약 {total}·하루")), "{sqlite}");
    // 2단계 약속 문서의 재고조사 한도 풀이도 '한 매장의 대수'로 읽히지 않게, 1단계 약속 문서와 같은 말을 써요
    // (큰 설계의 만들 때 기준 '한 번에 200대'. 한도 숫자는 그대로예요).
    let stage2 = read(SPEC_STAGE2_CONTRACTS);
    let cap = stage2
        .lines()
        .find(|l| l.contains("`STOCKTAKE_MAX`"))
        .expect("재고조사 한도 줄");
    assert!(cap.contains("2,000대"), "{cap}");
    assert!(cap.contains("큰 설계의 '한 번에 200대'의 열 배"), "{cap}");
    assert!(!cap.contains("한 매장"), "{cap}");
}

/// 점검 TESTS-7: 안내서(`inventory/docs`의 모든 `.md`)에 진짜처럼 보이는 숫자·주소 덩어리가 없어요. 15자리 검사만으로는
/// 전화번호(11자리)·주민번호(13자리)·하이픈으로 끊은 번호·시트 주소가 지나가서, 더 촘촘한 검사를 모든 안내서에 돌려요.
#[test]
fn all_guides_have_no_real_looking_numbers() {
    // 검사 자체: 진짜처럼 보이는 것은 잡고, 지어낸 예시 번호와 평소 글은 지나가요(값은 모두 여기서 지어낸 것).
    let kinds =
        |t: &str| -> Vec<&'static str> { real_looking(t).into_iter().map(|(_, k)| k).collect() };
    let rrn = format!("{}-{}", "0".repeat(6), "0".repeat(7));
    for (text, want) in [
        ("1".repeat(11), LOOKS_LONG_NUMBER),
        ("1".repeat(9), LOOKS_LONG_NUMBER),
        (format!("번호{}예요", "7".repeat(13)), LOOKS_LONG_NUMBER),
        (
            format!("계좌 {}-{}-{}", "1".repeat(3), "2".repeat(2), "3".repeat(6)),
            LOOKS_LONG_NUMBER,
        ),
        (rrn.clone(), LOOKS_RRN),
        (format!("(예: 손님일 · {rrn})"), LOOKS_RRN),
        ("010-0000-0000".to_string(), LOOKS_PHONE),
        ("02-000-0000".to_string(), LOOKS_PHONE),
        (
            format!("전화{}로", SAMPLE_PHONE.replace('1', "3")),
            LOOKS_PHONE,
        ),
        (format!("{SAMPLE_PHONE}-1"), LOOKS_LONG_NUMBER),
        // 새 눈 검토: 전화번호를 빈칸·점·괄호로 끊어 적어도, 주민번호를 빈칸으로 끊어 적어도 잡아요.
        ("010 0000 0000".to_string(), LOOKS_PHONE),
        ("010.0000.0000".to_string(), LOOKS_PHONE),
        ("010 0000-0000".to_string(), LOOKS_PHONE),
        ("010-0000 0000".to_string(), LOOKS_PHONE),
        ("(02) 000-0000".to_string(), LOOKS_PHONE),
        ("(02)000-0000".to_string(), LOOKS_PHONE),
        ("손님 전화는 010 0000 0000이에요".to_string(), LOOKS_PHONE),
        // 예시 번호도 하이픈으로 적은 꼴 하나만 괜찮아요.
        (SAMPLE_PHONE.replace('-', " "), LOOKS_PHONE),
        (format!("{} {}", "0".repeat(6), "0".repeat(7)), LOOKS_RRN),
        (
            format!("(예: 손님일 · {} {})", "0".repeat(6), "0".repeat(7)),
            LOOKS_RRN,
        ),
        ("aB3-x_".repeat(5), LOOKS_LONG_TOKEN),
        ("a".repeat(25), LOOKS_LONG_TOKEN),
        (
            format!("주소 끝이 /d/{}/edit 이에요", "Zz9_".repeat(11)),
            LOOKS_LONG_TOKEN,
        ),
    ] {
        assert_eq!(kinds(&text), [want], "{want}");
    }
    // 줄 번호는 1부터 세고, 한 줄에 둘이 있으면 둘 다 나와요.
    assert_eq!(
        real_looking(&format!(
            "첫 줄\n둘째 줄 {}\n셋째 줄 {rrn} · 010-0000-0000",
            "5".repeat(10)
        )),
        [(2, LOOKS_LONG_NUMBER), (3, LOOKS_RRN), (3, LOOKS_PHONE)]
    );
    for ok in [
        format!("(예: 손님일 · {SAMPLE_PHONE})"),
        "1".repeat(8),
        "2026-10-14에 1.2.3-64비트(가게용) 앱을 깔아요".to_string(),
        "`goodphone-server-1.2.3.zip`을 `http://127.0.0.1:47181`에서 08:00~02:00".to_string(),
        "SM-Z900N_256G · 1,200,000원 · 99,990원".to_string(),
        // 날짜·판 번호·시각 뒤에 숫자가 빈칸으로 이어져도 전화번호 꼴이 아니에요.
        "2026-01-02 123 4567".to_string(),
        "2026.01.02 123 4567".to_string(),
        "0.7.5 판 · 09:02 123 4567 · 100 2000 3000".to_string(),
        "a".repeat(24),
        // 표의 가로줄처럼 영문이 없는 긴 줄은 덩어리가 아니에요.
        format!("|{}|{}|", "-".repeat(30), "-".repeat(30)),
    ] {
        assert_eq!(kinds(&ok), [] as [&str; 0], "{ok}");
    }
    // 숫자 묶음 통과 목록: 묶음 글 전체가 목록의 값과 같을 때만 지나가요(지어낸 접수번호 꼴로 확인해요).
    let made_up = format!("{}-{}", "0".repeat(6), "0".repeat(4));
    let text = format!("(예: 접수번호 {made_up})");
    assert_eq!(kinds(&text), [LOOKS_LONG_NUMBER]);
    assert!(real_looking_with(&text, &[made_up.as_str()]).is_empty());
    assert_eq!(
        real_looking_with(&format!("{made_up}-1"), &[made_up.as_str()]),
        [(1, LOOKS_LONG_NUMBER)],
        "목록 값 뒤에 숫자가 더 붙으면 다른 값이에요"
    );
    // 전화·주민번호 꼴도 같은 목록으로 지나가요. 평소 목록에는 예시 전화번호가 들어 있어요.
    assert!(real_looking_with(&rrn, &[rrn.as_str()]).is_empty());
    assert!(real_looking_with("010 0000 0000", &["010 0000 0000"]).is_empty());
    assert_eq!(real_looking_with(SAMPLE_PHONE, &[]), [(1, LOOKS_PHONE)]);
    assert!(NUMBER_OK.contains(&SAMPLE_PHONE));
    // 모든 안내서.
    let mut files = Vec::new();
    md_files(
        std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../docs")),
        &mut files,
    );
    assert!(files.len() >= 8, "안내서가 {}개뿐이에요", files.len());
    for path in files {
        let found = real_looking(&read(path.to_str().expect("경로")));
        assert!(
            found.is_empty(),
            "{}: 진짜처럼 보이는 값이 있어요(줄 번호, 무엇): {found:?}",
            path.file_name().unwrap().to_string_lossy()
        );
    }
}

/// 제목 줄에서 `word` 바로 뒤에 붙은 판 번호들(예: '서버 0.7.6' → "0.7.6").
fn versions_after<'a>(title: &'a str, word: &str) -> Vec<&'a str> {
    title
        .match_indices(word)
        .filter_map(|(i, _)| {
            let rest = &title[i + word.len()..];
            let end = rest
                .find(|c: char| !(c.is_ascii_digit() || c == '.'))
                .unwrap_or(rest.len());
            let v = rest[..end].trim_end_matches('.');
            (!v.is_empty()).then_some(v)
        })
        .collect()
}

fn version_tuple(v: &str) -> (u32, u32, u32) {
    let p: Vec<u32> = v.split('.').map(|x| x.parse().expect(v)).collect();
    (p[0], p[1], p[2])
}

#[test]
fn guide_titles_name_this_server_and_app_version() {
    // 최종본 점검 MDOCSA-2: 안내서 맨 위 제목의 '서버 0.x.y' · '앱 0.x.y'는 지금 판(Cargo.toml · tauri.conf.json)과 같아야 해요.
    // 판을 올릴 때 제목 하나를 빠뜨리면 사장님이 어느 판 안내인지 헷갈려요.
    let server = env!("CARGO_PKG_VERSION");
    let conf: serde_json::Value = serde_json::from_str(&read(APP_CONF)).expect("tauri.conf.json");
    let app = conf["version"].as_str().expect("앱 판");
    for path in [APP_GUIDE, STAGE2_GUIDE, SALES1, SALES2, SALES3, SALES4] {
        let text = read(path);
        let title = text.lines().next().expect(path);
        let servers = versions_after(title, "서버 ");
        let apps = versions_after(title, "앱 ");
        assert!(!servers.is_empty() || !apps.is_empty(), "{path}: {title}");
        for got in servers {
            assert_eq!(got, server, "{path}: {title}");
        }
        for got in apps {
            assert_eq!(got, app, "{path}: {title}");
        }
    }
}

#[test]
fn this_release_is_newer_than_the_old_cutoff() {
    // 최종본 점검 MTEST-3: 1단계-설치 · 출퇴근 안내서는 '0.7.5까지'를 옛 판(먼저 업데이트할 판)이라고 해요.
    // 그러니 지금 서버 판은 0.7.5보다 커야 해요. 앱도 0.7.3을 낸 뒤 화면 코드가 바뀌었으니 0.7.3보다 커야 해요.
    let server = env!("CARGO_PKG_VERSION");
    assert!(
        version_tuple(server) > (0, 7, 5),
        "안내서는 0.7.5까지를 옛 판이라 해요: 판을 올려요 ({server})"
    );
    let conf: serde_json::Value = serde_json::from_str(&read(APP_CONF)).expect("tauri.conf.json");
    let app = conf["version"].as_str().expect("앱 판");
    assert!(
        version_tuple(app) > (0, 7, 3),
        "앱 0.7.3을 낸 뒤 앱 코드가 바뀌었어요: 앱 판을 올려요 ({app})"
    );
}
