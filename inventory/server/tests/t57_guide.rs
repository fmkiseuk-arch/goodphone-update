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
    assert!(five.contains("F5"), "첫 백업 결과는 새로 고침해야 보여요");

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
    assert!(help.contains("보낸 내용이 맞지 않아요"));
    assert!(code_has("error.rs", "보낸 내용이 맞지 않아요"));
    assert!(help.contains("개발자에게 먼저 알려요"), "{help}");
    assert!(
        !help.contains("키를 바꾸는 순서는"),
        "0.1.0은 설치를 마친 뒤 ①이 다시 안 보여요"
    );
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

fn pc_has(words: &str) -> bool {
    let dir = format!("{}/pc", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_dir(&dir)
        .expect("pc 폴더")
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "js"))
        .any(|e| {
            std::fs::read_to_string(e.path())
                .unwrap_or_default()
                .contains(words)
        })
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
    // ⑤ 뒤 F5에서 '하는 중'이 보일 수 있어요.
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
/// 풀어 쓴 글에는 시트 · 회사 이름을 넣지 않아요(공개 저장소예요). 사본과 일부러 다르게 한 것은 여섯이에요(CONSULT-5).
#[test]
fn sales1_guide_copy_word_and_show_button() {
    let text = read(SALES1);
    assert!(
        text.contains("사본("),
        "'사본'이 무엇인지 처음 나올 때 풀어 써요"
    );
    let first = text.find("사본").expect("사본");
    let open = "사본(전에 쓰던 상담 시트의 사본)과 일부러 다르게 한 것이 여섯 있어요.";
    assert!(
        text[first..].starts_with(open),
        "풀어 쓴 자리가 처음 나오는 자리이고, 이름 없이 풀어 써요"
    );
    assert!(
        text.contains("\n  6. 추가지원금 칸을 비우면 바로 자동 값으로 돌아가요"),
        "사본과 다르게 한 것 6번(추가지원금 칸 비우기)"
    );
    assert!(
        text.contains("1번 · 4번 · 6번 자리는 금액이 달라도 정상이에요"),
        "사본과 나란히 볼 때 금액이 다른 자리에 6번도 있어요"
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
    let text = read(GUIDE);
    let leaver = text
        .lines()
        .find(|l| l.contains("그만두"))
        .expect("그만둔 직원 줄");
    for words in [
        "퇴사",
        "**[설정 → ⑥ 폰 · 브라우저]**",
        "**[해제]** → **[예]**",
        "① 개통실 사람",
        "한 시간",
    ] {
        assert!(leaver.contains(words), "{words}: {leaver}");
    }
    let app = read(APP_GUIDE);
    let leaver = app
        .lines()
        .find(|l| l.contains("그만두"))
        .expect("앱 안내의 그만둔 직원 줄");
    for words in ["퇴사", "**[해제]** → **[예]**", "한 시간"] {
        assert!(leaver.contains(words), "{words}: {leaver}");
    }
    let stranger = text
        .lines()
        .find(|l| l.contains("내가 하지 않았는데"))
        .expect("모르는 관리자 로그인 줄");
    for words in [
        "관리자 비밀번호를 바꾸고",
        "**[설정 → ⑥ 폰 · 브라우저]**",
        "**[해제]** → **[예]**",
        "12시간",
    ] {
        assert!(stranger.contains(words), "{words}: {stranger}");
    }
    assert!(pc_has("section('⑥ 폰 · 브라우저'") && pc_has("section('① 개통실 사람'"));
    assert!(pc_has("release: ['해제'"));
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
    ] {
        assert!(office.contains(warn), "개통실 절에 경고 글: {warn}");
        assert!(code_has("slip/create.rs", warn), "서버 글과 달라요: {warn}");
    }
    for said in [
        "주민번호로 보면 미성년자예요. 구분을 미성년자로 바꾸고 법정대리인을 적어야 해요",
        "적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?",
        "적어 둔 접수 정보를 지우고 이어서 상담할까요? 손님 정보는 그대로 둬요.",
        "30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 다시 적어 주세요.",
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
