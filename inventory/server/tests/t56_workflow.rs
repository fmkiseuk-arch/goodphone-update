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

/// 설치 전 점검 CIBUILD-2: 시험 작업들은 디버그로 빌드한 exe만 켜 봐요. 서명해서 올리는 배포용 exe(최적화 · CRT 정적)도
/// 서명하기 전에 한 번 켜서 판과 화면을 봐요. 안 켜지면 서명하지 않아요.
#[test]
fn package_starts_release_exe_before_signing() {
    let package_steps = steps(&job("package"));
    let at = |needle: &str| {
        package_steps
            .iter()
            .position(|s| has(s, needle))
            .unwrap_or_else(|| panic!("{needle:?} 단계가 없어요"))
    };
    let smoke_at = package_steps
        .iter()
        .position(|s| has(s, r"target\release\goodphone-server.exe") && has(s, "/api/v1/hello"))
        .expect("배포용 exe를 켜 보는 단계가 없어요");
    let build = at("run: cargo build --locked --release");
    let sign = at("update_key.exe pack");
    let version = at("id: ver");
    assert!(build < version && version < smoke_at && smoke_at < sign);
    let smoke = &package_steps[smoke_at];
    for want in [
        "'run'",
        "'--data-dir'",
        "'--listen', '127.0.0.1:47180'",
        "'--setup-listen', '127.0.0.1:47181'",
        "http://127.0.0.1:47180/pc",
        "http://127.0.0.1:47181/",
        "${{ steps.ver.outputs.v }}",
        "throw",
        "Stop-Process -Id $p.Id",
    ] {
        assert!(has(smoke, want), "{want}");
    }
    for line in [GATED, "working-directory: inventory/server", "shell: pwsh"] {
        assert!(smoke.iter().any(|l| l.trim() == line), "{line}");
    }
    // `hello`가 판을 주는 칸 이름이에요(서버가 이름을 바꾸면 이 단계도 같이 바꿔요).
    assert!(has(smoke, "$hello.server_version -ne $v"));
    for bad in ["secrets.", "continue-on-error", "--features", "-Name"] {
        assert!(!has(smoke, bad), "{bad}");
    }
    assert!(!has_key(smoke));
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

/// 점검 TESTS-3: 서버가 같이 쓰는 규칙(번호 검사 등)은 `goodphone-core`에 있는데, 서버 폴더의 `cargo test`는 core의
/// 시험을 돌리지 않아요(작업 공간이 달라요). 그래서 `client` 작업이 `inventory`에서 core 시험도 돌려요.
#[test]
fn client_job_runs_core_tests() {
    let client_steps = steps(&job("client"));
    let core = client_steps
        .iter()
        .find(|s| {
            s.iter()
                .any(|l| l.trim() == "run: cargo test -p goodphone-core --locked")
        })
        .expect("client 작업에 core 시험 단계가 없어요");
    assert!(
        core.iter()
            .any(|l| l.trim() == "working-directory: inventory"),
        "{core:?}"
    );
}

/// 점검 TESTS-3(새 눈 검토): `client` 작업만으로는 꾸러미를 막지 못해요(`package`는 `client`를 기다리지 않아요).
/// 그래서 `package`가 기다리는 작업 가운데 하나도 core 시험을 돌려요(core 시험이 빨개지면 서명한 꾸러미를 만들지 않아요).
#[test]
fn package_waits_for_core_tests() {
    let package = job("package");
    let needs: Vec<&str> = package
        .iter()
        .find_map(|l| l.trim().strip_prefix("needs: [")?.strip_suffix(']'))
        .expect("package의 needs 줄")
        .split(',')
        .map(str::trim)
        .collect();
    // 건너뛰는 조건·실패 봐주기 없이 `inventory`에서 잠금 파일 그대로 돌리는 단계예요.
    let runs_core = |step: &Vec<&str>| {
        let line = |want: &str| step.iter().any(|l| l.trim() == want);
        line("run: cargo test -p goodphone-core --locked")
            && line("working-directory: inventory")
            && !step.iter().any(|l| {
                let t = l.trim_start().trim_start_matches("- ");
                t.starts_with("if:") || t.starts_with("continue-on-error")
            })
    };
    let gates: Vec<&str> = needs
        .iter()
        .copied()
        .filter(|name| steps(&job(name)).iter().any(runs_core))
        .collect();
    assert!(
        !gates.is_empty(),
        "package가 기다리는 작업({needs:?}) 가운데 core 시험을 돌리는 것이 없어요"
    );
}

/// 점검 TESTS-4: CI 시험이 읽는 파일만 고쳐 올려도 이 작업 흐름이 돌아요(앱 껍데기·플러그인·열쇠 만들기 화면·
/// 안내 첫 장·빌드 스크립트·출퇴근 코드와 안내·설계 문서 셋).
#[test]
fn paths_cover_files_the_tests_read() {
    let all = lines();
    let start = line_at("    paths:");
    let end = line_at("  workflow_dispatch:");
    assert!(start < end);
    let paths = &all[start + 1..end];
    for want in [
        "inventory/app/src-tauri/**",
        "inventory/app/plugins/**",
        "inventory/tools/**",
        "inventory/README.md",
        "inventory/Cargo.toml",
        "inventory/scripts/**",
        "attendance/Code.gs",
        "attendance/README.md",
        // t57_guide 의 install_guide_follows_the_second_final_fixes 가 [이름 바꾸기] 단추를 읽어요(DOC3A).
        "attendance/Admin.html",
        // t57_guide 의 attendance_readme_follows_the_late_fixes 가 대타 목록을 새로 받는 줄을 읽어요(DOC3L).
        "attendance/Index.html",
        // t57_guide 의 specs_use_made_up_examples 가 읽어요.
        "docs/superpowers/specs/2026-12-02-inventory-design.md",
        "docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md",
        "docs/superpowers/specs/2026-12-15-inventory-stage2-contracts.md",
        // t57_guide 의 contracts_name_every_address · contracts_name_every_error_code 가 설계 · 약속 문서를 모두 읽어요(DOC3A).
        "docs/superpowers/specs/**",
    ] {
        let line = format!("      - '{want}'");
        assert!(paths.contains(&line.as_str()), "paths에 {want}가 없어요");
    }
    // paths 아래는 모두 `      - '…'` 줄이나 설명 줄이에요(다른 열쇠가 끼어들지 않았어요).
    for l in paths {
        assert!(
            l.starts_with("      # ") || (l.starts_with("      - '") && l.ends_with('\'')),
            "{l}"
        );
    }
}

/// 점검 TESTS-12: `pc/test`와 `app/ui-test`의 `*.test.mjs`는 하나도 빠짐없이 작업 흐름의 `node --test` 줄에 적혀 있어요
/// (윈도우 러너의 파워셸은 `*`를 풀어 주지 않아서 이름을 하나하나 적어요. 새 시험 파일을 만들면 그 줄에도 넣어요).
#[test]
fn every_node_test_file_is_in_ci() {
    let listed: Vec<&str> = lines()
        .iter()
        .map(|l| l.trim().trim_start_matches("run: "))
        .filter(|l| l.starts_with("node --test "))
        .flat_map(str::split_whitespace)
        .collect();
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    for (dir, prefix, at_least) in [
        (root.join("pc/test"), "pc/test/", 18),
        (root.join("../app/ui-test"), "app/ui-test/", 3),
    ] {
        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".test.mjs"))
            .collect();
        names.sort();
        assert!(
            names.len() >= at_least,
            "{prefix}: 시험 파일이 {}개뿐이에요",
            names.len()
        );
        for name in &names {
            let arg = format!("{prefix}{name}");
            assert!(
                listed.contains(&arg.as_str()),
                "{arg}가 작업 흐름의 node --test 줄에 없어요(CI가 이 시험을 안 돌려요)"
            );
        }
    }
}

/// 점검 TESTS-1: 화면 끝에서 끝 시험 셋(PC · 사진 바코드 · 앱)이 CI의 `screens` 작업에서도 돌아요. 다른 회사 액션·비밀값 없이, 판을
/// 못 박은 Playwright로요. 깨끗한 러너에서 초록을 본 적이 아직 없어서 `package`는 이 작업을 기다리지 않아요
/// (`package_is_plain_signed_build`의 `needs` 줄. 초록을 본 뒤에 거기에 넣어요).
#[test]
fn screens_job_runs_both_e2e() {
    let screens = job("screens");
    assert!(screens.contains(&"    runs-on: ubuntu-latest"));
    let screen_steps = steps(&screens);
    let at = |run: &str| {
        screen_steps
            .iter()
            .position(|s| s.iter().any(|l| l.trim() == run))
            .unwrap_or_else(|| panic!("screens 작업에 {run:?} 단계가 없어요"))
    };
    let in_dir = |i: usize, dir: &str| {
        let want = format!("working-directory: {dir}");
        assert!(
            screen_steps[i].iter().any(|l| l.trim() == want),
            "{:?}",
            screen_steps[i]
        );
    };
    // `|| true` 같은 꼬리 없이 그대로 돌려요(끝 상태 1·2 모두 빨갛게).
    let pc = at("run: node pc/e2e/pc.e2e.cjs");
    in_dir(pc, "inventory/server");
    // 사진 속 바코드 읽기도 진짜 브라우저에서만 볼 수 있어요(Worker · wasm · 그 파일만의 CSP).
    let photo = at("run: node pc/e2e/barcode.e2e.cjs");
    in_dir(photo, "inventory/server");
    let app = at("run: node ui-test/ui.e2e.cjs");
    in_dir(app, "inventory/app");
    // 그 앞에: 판을 못 박은 Playwright와 그 Chromium, 미리 빌드한 시험 서버(PC 시험은 서버를 5분만 기다려요).
    let pinned = |word: &str| {
        word.strip_prefix("playwright@").is_some_and(|v| {
            v.split('.').count() == 3
                && v.split('.')
                    .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        })
    };
    assert!(pinned("playwright@1.2.3") && !pinned("playwright@latest") && !pinned("playwright"));
    let install = screen_steps
        .iter()
        .position(|s| s.iter().any(|l| l.split_whitespace().any(pinned)))
        .expect("판을 못 박은 playwright 설치 단계");
    in_dir(install, "inventory");
    assert!(has(&screen_steps[install], "install --with-deps chromium"));
    let build = at("run: cargo build --locked --features testkit --example testkit_server");
    in_dir(build, "inventory/server");
    assert!(install < pc && install < app && build < pc && pc < photo);
    // 비밀값·건너뛰는 조건·실패 봐주기·다른 회사 액션이 없어요. 조건은 하나뿐이에요: 뒤의 둘은 PC 쪽이 떨어져도 돌아요.
    let keep_going = "if: ${{ !cancelled() }}";
    for step in [photo, app] {
        assert!(screen_steps[step].iter().any(|l| l.trim() == keep_going));
    }
    for l in &screens {
        let t = l.trim_start().trim_start_matches("- ");
        assert!(!names_key(l) && !l.contains("secrets."), "{l}");
        assert!(
            (!t.starts_with("if:") || t == keep_going) && !t.starts_with("continue-on-error"),
            "{l}"
        );
        if let Some(u) = t.strip_prefix("uses:") {
            assert_eq!(u.trim(), "actions/checkout@v6");
        }
    }
    assert_eq!(screen_steps[0], ["      - uses: actions/checkout@v6"]);
}
