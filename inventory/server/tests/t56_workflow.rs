//! 계획 3b Task 8: GitHub Actions 작업 흐름(`.github/workflows/inventory-server.yml`)을 글로 읽어 줄 단위로 봐요(YAML
//! 크레이트 없이). 이 가지·손으로만 돌고, 다른 회사 액션이 없고, 서명 비밀값은 서명 단계 하나(와 '열쇠가 있는지'
//! 한 줄)에만 있고, 열쇠가 아직 없으면 `package`는 알림만 남기고 나머지 단계를 건너뛰어요(빨갛게 되지 않아요,
//! 관리자 결정). Review Focus 5.

const WORKFLOW: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../.github/workflows/inventory-server.yml"
));

/// 사장님 안내서(1절)와 열쇠 만들기 화면이 쓰라고 하는 GitHub 비밀값 이름. 사장님이 이 이름으로 넣었어요
/// (GitHub는 비밀값 이름을 바꾸거나 값을 보여 주지 않아서, 작업 흐름을 이 이름에 맞췄어요).
const SECRET_NAME: &str = "YOUKEY";
/// 서명 단계의 비밀값 줄(서명 도구는 환경 변수 `UPDATE_SIGNING_KEY`로 받아요).
const SIGN_ENV_LINE: &str = "          UPDATE_SIGNING_KEY: ${{ secrets.YOUKEY }}";
/// `package` 작업의 '열쇠가 있는지' 줄(값은 `true`·`false` 글뿐이에요).
const HAS_KEY_LINE: &str = "      HAS_SIGNING_KEY: ${{ secrets.YOUKEY != '' }}";
const GUIDE: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../docs/1단계-설치-안내.md"
));
const KEYGEN: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../tools/keygen.html"));
const GATED: &str = "if: env.HAS_SIGNING_KEY == 'true'";
const NOT_GATED: &str = "if: env.HAS_SIGNING_KEY != 'true'";

fn lines() -> Vec<&'static str> {
    WORKFLOW.lines().collect()
}

/// `marker` 줄(정확히 같음)의 번호.
fn line_at(marker: &str) -> usize {
    lines()
        .iter()
        .position(|l| *l == marker)
        .unwrap_or_else(|| panic!("{marker:?} 줄이 없어요"))
}

/// 작업 하나의 줄들(`  <이름>:`부터 다음 작업 전까지).
fn job(name: &str) -> Vec<&'static str> {
    let all = lines();
    let start = line_at(&format!("  {name}:"));
    let end = all
        .iter()
        .enumerate()
        .skip(start + 1)
        .find(|(_, l)| {
            l.len() > 2 && l.starts_with("  ") && !l.starts_with("   ") && l.ends_with(':')
        })
        .map_or(all.len(), |(i, _)| i);
    all[start..end].to_vec()
}

/// 작업 줄들을 단계(`- name:`·`- uses:`부터 다음 단계 전까지)로 나눠요.
fn steps(job: &[&'static str]) -> Vec<Vec<&'static str>> {
    let mut out: Vec<Vec<&'static str>> = Vec::new();
    for l in job {
        let t = l.trim_start();
        if t.starts_with("- name:") || t.starts_with("- uses:") {
            out.push(vec![l]);
        } else if let Some(step) = out.last_mut() {
            step.push(l);
        }
    }
    out
}

fn has(step: &[&str], needle: &str) -> bool {
    step.iter().any(|l| l.contains(needle))
}

/// 비밀값 이름이나 서명 도구의 환경 변수 이름이 나오는 줄이에요.
fn names_key(l: &str) -> bool {
    l.contains("UPDATE_SIGNING_KEY") || l.contains(SECRET_NAME)
}

fn has_key(step: &[&str]) -> bool {
    step.iter().any(|l| names_key(l))
}

#[test]
fn triggers_only_branch_and_dispatch() {
    let all = lines();
    assert!(all.contains(&"    branches: [ccr-880a1e86-rwmdpf]"));
    assert!(all.contains(&"  workflow_dispatch:"));
    for bad in [
        "branches-ignore",
        "tags:",
        "pull_request",
        "schedule:",
        "contents: write",
        "gh release",
        "create-release",
        "release:",
    ] {
        assert!(!WORKFLOW.contains(bad), "{bad}");
    }
    assert!(
        !WORKFLOW
            .replace("actions/upload-artifact@v6", "")
            .contains("upload"),
        "upload 가지·올리기가 있어요"
    );
}

#[test]
fn node24_actions() {
    let uses: Vec<&str> = lines()
        .iter()
        .filter_map(|l| {
            let t = l.trim_start().trim_start_matches("- ");
            t.strip_prefix("uses:").map(str::trim)
        })
        .collect();
    assert!(!uses.is_empty());
    for u in uses {
        assert!(
            u == "actions/checkout@v6" || u == "actions/upload-artifact@v6",
            "{u}"
        );
    }
}

#[test]
fn secret_only_in_sign_step() {
    let all = lines();
    // `secrets.`은 정확히 두 번: 서명 단계의 env 줄과 '열쇠가 있는지' 줄.
    assert_eq!(WORKFLOW.matches("secrets.").count(), 2);
    let named: Vec<&str> = all.iter().copied().filter(|l| names_key(l)).collect();
    assert_eq!(
        named,
        [HAS_KEY_LINE, SIGN_ENV_LINE],
        "비밀값 이름이 나오는 줄"
    );
    // '열쇠가 있는지' 줄은 package 작업의 env에 있어요(단계 밖).
    let package = job("package");
    let first_step = package
        .iter()
        .position(|l| *l == "    steps:")
        .expect("package steps");
    assert!(package[..first_step].contains(&HAS_KEY_LINE));
    // 비밀값이 든 단계는 하나: `update_key.exe pack`만 돌리고 `cargo`가 없어요.
    let package_steps = steps(&package);
    let with_key: Vec<&Vec<&str>> = package_steps.iter().filter(|s| has_key(s)).collect();
    assert_eq!(with_key.len(), 1, "비밀값이 든 단계는 하나");
    let sign = with_key[0];
    assert!(sign.contains(&SIGN_ENV_LINE));
    assert!(sign
        .iter()
        .any(|l| l.trim_start().starts_with("run:") && l.contains("update_key.exe pack")));
    assert!(!has(sign, "cargo"), "서명 단계에서 cargo를 불러요");
    for job_name in ["test", "windows-e2e"] {
        assert!(!job(job_name).iter().any(|l| names_key(l)));
    }
    // 그 앞에 비밀값 없이 서명 도구를 빌드해요.
    let sign_at = package_steps
        .iter()
        .position(|s| has_key(s))
        .expect("서명 단계");
    let tool = package_steps[..sign_at]
        .iter()
        .find(|s| s[0].trim_start() == "- name: 서명 도구 빌드")
        .expect("서명 도구 빌드 단계");
    assert!(tool
        .iter()
        .any(|l| l.trim() == "run: cargo build --locked --release --example update_key"));
    assert!(!has(tool, "secrets.") && !has_key(tool));
    // 비밀값을 찍는 줄이 없어요.
    for l in &all {
        if names_key(l) || l.contains("secrets.") {
            let lower = l.to_ascii_lowercase();
            for bad in ["echo", "write-host", "write-output"] {
                assert!(!lower.contains(bad), "{l}");
            }
        }
    }
    // 권한은 읽기만.
    let at = line_at("permissions:");
    assert_eq!(all[at + 1], "  contents: read");
    assert_eq!(all[at + 2], "concurrency:");
}

/// 작업 흐름이 읽는 비밀값 이름이 사장님 안내서·열쇠 만들기 화면이 쓰라고 하는 이름과 같아요(다르면 열쇠를 넣어도
/// 꾸러미가 "열쇠 없음"으로 건너뛰어져요. 2026-12-09에 그랬어요). 사장님 글에는 도구 안쪽 이름
/// `UPDATE_SIGNING_KEY`가 나오지 않아요(헷갈려서 다른 이름으로 넣지 않게요).
#[test]
fn secret_name_matches_owner_docs() {
    assert_eq!(
        WORKFLOW.matches(&format!("secrets.{SECRET_NAME}")).count(),
        2,
        "작업 흐름이 비밀값 {SECRET_NAME}을 읽어요"
    );
    assert!(
        GUIDE.contains(&format!("이름 칸에 `{SECRET_NAME}`를 쓰고")),
        "안내서 1절의 비밀값 이름"
    );
    assert!(
        KEYGEN.contains(&format!("이름 {SECRET_NAME}에만 붙여 넣어요")),
        "열쇠 만들기 화면의 비밀값 이름"
    );
    for (name, text) in [("안내서", GUIDE), ("keygen.html", KEYGEN)] {
        assert!(!text.contains("UPDATE_SIGNING_KEY"), "{name}");
    }
}

/// 관리자 결정: 서명 열쇠가 아직 없으면 `package`는 첫 단계에서 한국어 알림만 남기고, 뒤 단계는 모두
/// `HAS_SIGNING_KEY`가 `true`일 때만 돌아요(작업이 빨갛게 되지 않아요).
#[test]
fn package_steps_gated_on_key() {
    let package_steps = steps(&job("package"));
    assert!(package_steps.len() >= 2);
    let notice = &package_steps[0];
    assert!(notice.iter().any(|l| l.trim() == NOT_GATED), "{notice:?}");
    assert!(has(notice, "::notice"), "{notice:?}");
    assert!(!has_key(notice) && !has(notice, "secrets."), "{notice:?}");
    // 알림 글은 한국어예요.
    assert!(
        notice
            .iter()
            .any(|l| l.contains("::notice") && l.chars().any(|c| ('가'..='힣').contains(&c))),
        "{notice:?}"
    );
    for step in &package_steps[1..] {
        assert!(step.iter().any(|l| l.trim() == GATED), "{step:?}");
    }
}

#[test]
fn package_is_plain_signed_build() {
    let package = job("package").join("\n");
    for want in [
        "needs: [test, windows-e2e]",
        "+crt-static",
        "cargo build --locked --release",
        "if-no-files-found: error",
    ] {
        assert!(package.contains(want), "{want}");
    }
    assert!(!package.contains("--features"));
}

#[test]
fn e2e_job_runs_lifecycle() {
    let e2e = job("windows-e2e");
    let run_at = e2e
        .iter()
        .position(|l| l.contains("--features e2e --test t55_e2e"))
        .expect("t55 단계");
    let build_at = e2e
        .iter()
        .position(|l| l.contains("cargo build --locked --features e2e --example fake_cloudflared"))
        .expect("가짜 연결 프로그램 빌드");
    assert!(build_at < run_at);
    assert!(e2e.contains(&"          GP_WINDOWS_E2E: '1'"));
}

#[test]
fn node_test_required() {
    let test_steps = steps(&job("test"));
    let cargo_test = test_steps
        .iter()
        .find(|s| s.iter().any(|l| l.trim() == "run: cargo test --locked"))
        .expect("cargo test 단계");
    let env_at = cargo_test
        .iter()
        .position(|l| l.trim() == "env:")
        .expect("env:");
    assert!(cargo_test[env_at + 1..]
        .iter()
        .any(|l| l.trim() == "GP_REQUIRE_NODE: '1'"));
}
