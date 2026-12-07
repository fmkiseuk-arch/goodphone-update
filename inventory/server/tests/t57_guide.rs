//! 계획 3b Task 9: 사장님 안내서(`inventory/docs/1단계-설치-안내.md`)의 절 차례·꼭 들어갈 말·터미널 말 없음·지어낸
//! 주소만, 개발자 메모(`inventory/server/README.md`), 출퇴근 안내서의 설치 화면 단계 번호.

use std::fs;

const GUIDE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/1단계-설치-안내.md");
const README: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/README.md");
const ATTENDANCE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../attendance/README.md");

fn read(path: &str) -> String {
    fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"))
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
        "UPDATE_SIGNING_KEY",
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
