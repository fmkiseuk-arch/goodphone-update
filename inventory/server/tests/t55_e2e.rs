//! 계획 3b Task 7: 가짜 출퇴근(`e2e` 피처)으로 끝에서 끝. 리눅스·윈도우 모두 진짜 exe의 `run`을 띄워 설치 화면으로
//! 연결 → `claim` → 공개 주소 → 끝내기 → 첫 백업 → 되살리기까지 하고, 윈도우 CI(`GP_WINDOWS_E2E=1`)에서는
//! 서비스 등록부터 지우기까지 해요(Review Focus 1). 비밀번호·키는 지어낸 시험 값이고 어디에도 찍지 않아요.
#![cfg(feature = "e2e")]

use goodphone_server::clock::SystemClock;
use goodphone_server::door::fake::{FakeDoor, FakeMode};
use goodphone_server::setup::gate::SETUP_COOKIE;
use goodphone_server::testkit::{e2e_door, e2e_line, free_port, E2eDoor, Http};
use serde_json::{json, Value};
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// 시험용 관리자 비밀번호(지어낸 값).
const ADMIN_PIN: &str = "735190";
const PUBLIC: &str = "https://inv.example.com";
const EXE: &str = env!("CARGO_BIN_EXE_goodphone-server");

/// 새 서버의 가짜 입구(공유 키 `a` 43자).
fn fake_door() -> Arc<FakeDoor> {
    let fake = FakeDoor::new(Arc::new(SystemClock), &"a".repeat(43));
    fake.set_admin_pin(ADMIN_PIN);
    fake.set_mode(FakeMode::NotActive);
    fake
}

fn wait_until(what: &str, limit: Duration, mut ok: impl FnMut() -> bool) {
    let until = Instant::now() + limit;
    while !ok() {
        assert!(Instant::now() < until, "{what}: {limit:?} 기다려도 안 돼요");
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// `GET http://127.0.0.1:<port>/api/v1/hello`가 200이면 그 JSON.
fn hello(port: u16) -> Option<Value> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .timeout_global(Some(Duration::from_secs(3)))
        .build()
        .into();
    let mut r = agent
        .get(format!("http://127.0.0.1:{port}/api/v1/hello"))
        .call()
        .ok()?;
    if r.status().as_u16() != 200 {
        return None;
    }
    serde_json::from_slice(&r.body_mut().read_to_vec().ok()?).ok()
}

/// `GET http://127.0.0.1:<port><path>`의 상태 숫자. 연결이 안 되면 `None`.
fn status_of(port: u16, path: &str) -> Option<u16> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .timeout_global(Some(Duration::from_secs(3)))
        .build()
        .into();
    let r = agent
        .get(format!("http://127.0.0.1:{port}{path}"))
        .call()
        .ok()?;
    Some(r.status().as_u16())
}

/// 설치 화면 손님(`Origin`이 그 주소).
fn setup_http(port: u16) -> Http {
    let base = format!("http://127.0.0.1:{port}");
    Http::new(&base).with_header("Origin", &base)
}

/// 설치 화면 차례: 연결 → `claim` → 공개 주소 → 끝내기 → `wait` 안에 첫 전체 백업 하나와 켠 뒤 상태.
fn setup_flow(setup: &Http, door: &E2eDoor, wait: Duration) {
    let r = setup.post("/setup/api/connect", &json!({ "line": e2e_line() }));
    assert_eq!(r.status, 200, "connect");
    assert_eq!(r.json()["result"], json!("not_active"), "connect");
    let r = setup.post("/setup/api/claim", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200, "claim");
    assert_eq!(r.json()["claimed"], json!(true), "claim");
    let r = setup.post("/setup/api/public-url", &json!({ "url": PUBLIC }));
    assert_eq!(r.status, 200, "public-url");
    let r = setup.post("/setup/api/finish", &json!({}));
    assert_eq!(r.status, 200, "finish");
    wait_until("첫 전체 백업과 켠 뒤 상태", wait, || {
        let full = door
            .fake
            .drive_backups()
            .iter()
            .any(|f| f.backup_id.starts_with("db-") && f.manifest.is_some());
        let started = door
            .fake
            .drive_status()
            .is_some_and(|s| s["reason"] == json!("start"));
        full && started
    });
    let fulls = door
        .fake
        .drive_backups()
        .iter()
        .filter(|f| f.backup_id.starts_with("db-") && f.manifest.is_some())
        .count();
    assert_eq!(fulls, 1, "전체 백업은 하나");
}

/// 진짜 exe의 `run`(가짜 입구, 바쁜 때 끔). 프록시 환경은 빼요(가짜 입구는 이 PC 안이에요).
fn spawn_run(d: &Path, api: u16, setup: u16, door: &E2eDoor) -> Child {
    spawn_run_with(d, api, setup, door, &[])
}

/// `spawn_run`에 환경 변수를 더해서.
fn spawn_run_with(d: &Path, api: u16, setup: u16, door: &E2eDoor, env: &[(&str, &str)]) -> Child {
    let mut cmd = Command::new(EXE);
    cmd.arg("run")
        .arg("--data-dir")
        .arg(d)
        .arg("--listen")
        .arg(format!("127.0.0.1:{api}"))
        .arg("--setup-listen")
        .arg(format!("127.0.0.1:{setup}"))
        .arg("--supervised")
        .env("GP_E2E_DOOR", &door.base)
        .env("GP_E2E_NOT_BUSY", "1");
    for proxy in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        cmd.env_remove(proxy);
    }
    cmd.envs(env.iter().copied());
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("서버를 띄워요")
}

fn wait_exit(child: &mut Child, within: Duration) -> ExitStatus {
    let until = Instant::now() + within;
    loop {
        if let Some(status) = child.try_wait().expect("기다리기") {
            return status;
        }
        if Instant::now() > until {
            let _ = child.kill();
            panic!("{within:?} 안에 끝나지 않았어요");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn wait_hello(child: &mut Child, port: u16, within: Duration) -> Value {
    let until = Instant::now() + within;
    loop {
        if let Some(v) = hello(port) {
            return v;
        }
        if Instant::now() > until {
            let _ = child.kill();
            panic!("{within:?} 안에 hello가 200이 아니에요");
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

#[test]
fn e2e_door_round_trip() {
    let door = e2e_door(fake_door());
    assert!(door.base.starts_with("http://127.0.0.1:") && door.base.ends_with('/'));
    let tmp = tempfile::tempdir().expect("임시");
    let d = tmp.path().join("D");
    let (api, setup_port) = (free_port(), free_port());
    let mut child = spawn_run(&d, api, setup_port, &door);
    wait_hello(&mut child, api, Duration::from_secs(20));
    wait_until("설치 화면", Duration::from_secs(10), || {
        status_of(setup_port, "/setup/api/state") == Some(200)
    });
    let setup = setup_http(setup_port);
    setup_flow(&setup, &door, Duration::from_secs(30));
    // 설치가 끝났으니 세션이 있어야 해요.
    let r = setup.post("/setup/api/login", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200, "login");
    let cookie = r.cookie(SETUP_COOKIE).expect("세션 쿠키");
    let admin = setup.with_cookie(&format!("{SETUP_COOKIE}={cookie}"));
    let r = admin.post(
        "/setup/api/restore/list",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200, "restore/list");
    // 검토 OPS-3: 되살린 적이 없는 서버의 '되살린 때'는 null이에요.
    let before = admin.get("/setup/api/state").json();
    assert_eq!(before["need_login"], json!(false), "{before}");
    assert!(
        before.get("restored_at").is_some_and(Value::is_null),
        "{before}"
    );
    let r = admin.post(
        "/setup/api/restore/start",
        &json!({ "admin_pin": ADMIN_PIN }),
    );
    assert_eq!(r.status, 200, "restore/start");
    // 맞춰 둔 뒤 끝 코드 3으로 끝나요(시작 프로그램이 다시 띄워요).
    let status = wait_exit(&mut child, Duration::from_secs(30));
    assert_eq!(status.code(), Some(3));
    let pending = d.join("restore").join("pending.json");
    assert!(pending.is_file(), "맞춘 되살리기가 없어요");
    // 같은 데이터 폴더로 다시 켜면 되살려 넣고 들어요.
    let mut child = spawn_run(&d, api, setup_port, &door);
    wait_hello(&mut child, api, Duration::from_secs(20));
    assert!(!pending.exists(), "되살리기를 넣지 않았어요");
    // 검토 OPS-3: 다시 켜진 서버에 다시 로그인하면 상태의 '되살린 때'가 생겨 있어요. 설치 화면은 이 값이 달라진
    // 것을 보고서야 '되살렸어요'라고 해요(서버가 다시 켜진 것만으로는 말하지 않아요).
    wait_until("설치 화면", Duration::from_secs(10), || {
        status_of(setup_port, "/setup/api/state") == Some(200)
    });
    let locked = setup.get("/setup/api/state").json();
    assert_eq!(locked["need_login"], json!(true), "{locked}");
    assert!(locked.get("restored_at").is_none(), "{locked}");
    let r = setup.post("/setup/api/login", &json!({ "admin_pin": ADMIN_PIN }));
    assert_eq!(r.status, 200, "다시 로그인");
    let cookie = r.cookie(SETUP_COOKIE).expect("세션 쿠키");
    let after = setup
        .with_cookie(&format!("{SETUP_COOKIE}={cookie}"))
        .get("/setup/api/state")
        .json();
    assert!(after["restored_at"].is_i64(), "{after}");
    assert_eq!(after["restore_failed"], json!(false), "{after}");
    drop(child.stdin.take());
    let status = wait_exit(&mut child, Duration::from_secs(15));
    assert_eq!(status.code(), Some(0));
}

/// 마지막 검토 I2: `GP_E2E_KEEP_ON_EOF=1`(이 피처에서만)이면 시작 프로그램 밑의 `run`이 표준 입력이 끝나도 멈추지
/// 않아요. 그래서 윈도우 끝에서 끝 10단계에서 자식을 끝낼 수 있는 것은 잡 오브젝트뿐이에요.
#[test]
fn keep_on_eof_flag_ignores_stdin_eof() {
    use goodphone_server::launcher::E2E_KEEP_ON_EOF_ENV;
    assert_eq!(E2E_KEEP_ON_EOF_ENV, "GP_E2E_KEEP_ON_EOF");
    let door = e2e_door(fake_door());
    let tmp = tempfile::tempdir().expect("임시");
    let d = tmp.path().join("D");
    let (api, setup_port) = (free_port(), free_port());
    let mut child = spawn_run_with(&d, api, setup_port, &door, &[(E2E_KEEP_ON_EOF_ENV, "1")]);
    wait_hello(&mut child, api, Duration::from_secs(20));
    drop(child.stdin.take());
    std::thread::sleep(Duration::from_secs(3));
    let alive = child.try_wait().expect("기다리기").is_none();
    let answers = hello(api).is_some();
    let _ = child.kill();
    let _ = child.wait();
    assert!(alive, "표준 입력이 끝나자 멈췄어요");
    assert!(answers, "표준 입력이 끝난 뒤 hello에 답하지 않아요");
}

/// 윈도우 서비스 등록부터 지우기까지(Review Focus 1). 깨끗한 CI 머신의 진짜 `%ProgramFiles%`·`%ProgramData%`를
/// 써서 `GP_WINDOWS_E2E=1`일 때만 돌아요.
#[cfg(windows)]
#[test]
fn windows_service_lifecycle() {
    if std::env::var("GP_WINDOWS_E2E").as_deref() != Ok("1") {
        eprintln!("건너뜀: GP_WINDOWS_E2E=1이 아니에요");
        return;
    }
    win::lifecycle();
}

#[cfg(windows)]
mod win {
    use super::{fake_door, hello, setup_flow, setup_http, status_of, EXE};
    use goodphone_server::cfupdate::{STATE_FILE, WORK_DIR};
    use goodphone_server::install::{default_dirs, CF_TASK};
    use goodphone_server::launcher::E2E_KEEP_ON_EOF_ENV;
    use goodphone_server::launcher::{read_current, write_current, SERVICE_NAME};
    use goodphone_server::ops::win_real::service_state;
    use goodphone_server::server_version;
    use goodphone_server::testkit::{e2e_door, e2e_versions, fake_cloudflared_bytes};
    use goodphone_server::update::fetch::staged_exe;
    use goodphone_server::winsvc::{process_in_job, start_service, stop_service};
    use serde_json::{json, Value};
    use std::fs;
    use std::io::Write;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    const CF: &str = "Cloudflared";
    const API: u16 = 47180;
    const SETUP: u16 = 47181;

    fn fail(step: u8, why: impl std::fmt::Display) -> ! {
        panic!("{step}단계: {why}")
    }

    fn ensure(step: u8, ok: bool, why: impl std::fmt::Display) {
        if !ok {
            fail(step, why)
        }
    }

    /// 명령을 부르고 (끝 코드, 표준 출력 + 표준 오류).
    fn cmd(program: &str, args: &[&str]) -> (Option<i32>, String) {
        match Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .output()
        {
            Ok(out) => {
                let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
                text.push_str(&String::from_utf8_lossy(&out.stderr));
                (out.status.code(), text)
            }
            Err(e) => (None, format!("띄우지 못했어요: {e}")),
        }
    }

    /// `dir`에서 `cmd /c <file>`을 표준 입력 `input`으로(`within` 넘으면 죽여요) → (끝 코드, 출력).
    fn run_cmd_file(
        dir: &Path,
        file: &str,
        input: &str,
        within: Duration,
    ) -> (Option<i32>, String) {
        let mut child = Command::new("cmd")
            .args(["/c", file])
            .current_dir(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap_or_else(|e| panic!("{file}: 띄우지 못했어요: {e}"));
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(input.as_bytes());
        }
        let started = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if started.elapsed() < within => {
                    std::thread::sleep(Duration::from_millis(250))
                }
                _ => {
                    let _ = child.kill();
                    break;
                }
            }
        }
        match child.wait_with_output() {
            Ok(out) => {
                let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
                text.push_str(&String::from_utf8_lossy(&out.stderr));
                (out.status.code(), text)
            }
            Err(e) => (None, format!("기다리지 못했어요: {e}")),
        }
    }

    fn state(name: &str) -> &'static str {
        service_state(name).unwrap_or("unknown")
    }

    fn wait_state(step: u8, name: &str, want: &str, within: Duration) {
        let until = Instant::now() + within;
        while state(name) != want {
            if Instant::now() > until {
                fail(
                    step,
                    format!(
                        "{name}가 {within:?} 안에 {want}가 아니에요({})",
                        state(name)
                    ),
                );
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    fn wait_for<T>(step: u8, what: &str, within: Duration, mut f: impl FnMut() -> Option<T>) -> T {
        let until = Instant::now() + within;
        loop {
            if let Some(v) = f() {
                return v;
            }
            if Instant::now() > until {
                fail(step, format!("{what}: {within:?} 기다려도 안 돼요"));
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    fn wait_hello(step: u8, within: Duration) -> Value {
        wait_for(step, "hello 200", within, || hello(API))
    }

    fn read_json(path: &Path) -> Option<Value> {
        serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
    }

    fn run_pid(d: &Path) -> Option<u32> {
        read_json(&d.join("run.json"))?["pid"]
            .as_u64()?
            .try_into()
            .ok()
    }

    fn pid_alive(pid: u32) -> bool {
        let filter = format!("PID eq {pid}");
        let (_, out) = cmd("tasklist", &["/FI", &filter, "/NH", "/FO", "CSV"]);
        out.contains(&format!("\"{pid}\""))
    }

    fn meta_chg(d: &Path) -> i64 {
        let db = d.join("db").join("goodphone.sqlite");
        let conn = rusqlite::Connection::open(&db).unwrap_or_else(|e| panic!("DB 열기: {e}"));
        let _ = conn.busy_timeout(Duration::from_secs(10));
        conn.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))
            .unwrap_or_else(|e| panic!("meta.chg: {e}"))
    }

    /// 지금 DB의 사본(업데이트 직전 사본 흉내).
    fn vacuum_into(step: u8, d: &Path, name: &str) -> PathBuf {
        let dir = d.join("backup").join("pre-update");
        fs::create_dir_all(&dir).unwrap_or_else(|e| fail(step, format!("사본 폴더: {e}")));
        let out = dir.join(name);
        let _ = fs::remove_file(&out);
        let conn = rusqlite::Connection::open(d.join("db").join("goodphone.sqlite"))
            .unwrap_or_else(|e| fail(step, format!("DB 열기: {e}")));
        conn.busy_timeout(Duration::from_secs(10))
            .unwrap_or_else(|e| fail(step, format!("기다림: {e}")));
        conn.execute("VACUUM INTO ?1", [out.to_string_lossy().as_ref()])
            .unwrap_or_else(|e| fail(step, format!("VACUUM INTO: {e}")));
        out
    }

    /// 새 판을 `staging`에 두고 바꾸기 요청을 써요(자식이 하는 일 흉내).
    fn request_switch(step: u8, p: &Path, d: &Path, version: &str, copy: &str) {
        let staged = staged_exe(p, version);
        fs::create_dir_all(staged.parent().expect("판 폴더"))
            .unwrap_or_else(|e| fail(step, format!("staging: {e}")));
        fs::copy(EXE, &staged).unwrap_or_else(|e| fail(step, format!("staging exe: {e}")));
        let db = vacuum_into(step, d, copy);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|t| t.as_millis() as i64)
            .unwrap_or(0);
        let req = json!({"v": 1, "version": version, "pre_update_db": db, "requested_at": now});
        let tmp = p.join("switch-request.json.tmp");
        fs::write(&tmp, req.to_string()).unwrap_or_else(|e| fail(step, format!("요청: {e}")));
        fs::rename(&tmp, p.join("switch-request.json"))
            .unwrap_or_else(|e| fail(step, format!("요청: {e}")));
    }

    fn versions(p: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(p.join("versions"))
            .map(|l| {
                l.flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }

    /// `icacls <path>`의 칸들(`이름:(권한)…`).
    fn acl_entries(path: &Path) -> Vec<String> {
        let text = path.display().to_string();
        let (_, out) = cmd("icacls", &[&text]);
        let mut entries = Vec::new();
        for (i, line) in out.lines().enumerate() {
            let line = if i == 0 {
                line.strip_prefix(text.as_str()).unwrap_or(line)
            } else {
                line
            };
            let line = line.trim();
            if line.is_empty() {
                break;
            }
            entries.push(line.to_string());
        }
        entries
    }

    fn remove_dir_retry(path: &Path) {
        for _ in 0..20 {
            if !path.exists() || fs::remove_dir_all(path).is_ok() {
                return;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    /// 앞 실행이나 이번 실행이 남긴 서비스·예약 작업·폴더를 지워요.
    fn clean(p: &Path, d: &Path) {
        for name in [SERVICE_NAME, CF] {
            let _ = cmd("sc.exe", &["stop", name]);
        }
        for name in [SERVICE_NAME, CF] {
            let until = Instant::now() + Duration::from_secs(60);
            while !matches!(state(name), "stopped" | "missing") && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(500));
            }
            let _ = cmd("sc.exe", &["delete", name]);
        }
        // `state`는 멈추는 중도 "stopped"로 봐서, 지우기 표시만 되고 아직 남아 있을 수 있어요.
        // 서비스 관리자가 정말 지울 때(멈춤이 끝나고 핸들이 닫힐 때)까지 기다려요.
        for name in [SERVICE_NAME, CF] {
            let until = Instant::now() + Duration::from_secs(60);
            while state(name) != "missing" && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(500));
            }
        }
        let _ = cmd("schtasks", &["/Delete", "/TN", CF_TASK, "/F"]);
        remove_dir_retry(p);
        remove_dir_retry(d);
    }

    /// 시험이 어디서 끝나든(실패해도) 치워요.
    struct Cleanup(PathBuf, PathBuf);

    impl Drop for Cleanup {
        fn drop(&mut self) {
            clean(&self.0, &self.1);
        }
    }

    pub fn lifecycle() {
        let (p, d) = default_dirs().unwrap_or_else(|e| fail(0, e));
        // 0. 치우기.
        clean(&p, &d);
        ensure(0, !p.exists() && !d.exists(), "앞 실행의 폴더가 남았어요");
        let tmp = tempfile::tempdir().expect("임시");
        let _cleanup = Cleanup(p.clone(), d.clone());

        // 1. 가짜 입구.
        let door = e2e_door(fake_door());

        // 2. 가짜 연결 프로그램 서비스.
        // 시험 exe의 자리는 cargo 판마다 달라요(`target/debug/deps/` 또는
        // `target/debug/build/<꾸러미>/<해시>/out/`). 위로 올라가며 `examples/fake_cloudflared.exe`가 있는 곳을 찾아요.
        let fake_src = std::env::current_exe()
            .ok()
            .and_then(|t| {
                t.ancestors()
                    .map(|d| d.join("examples").join("fake_cloudflared.exe"))
                    .find(|p| p.is_file())
            })
            .unwrap_or_else(|| {
                fail(
                    2,
                    "먼저 cargo build --locked --features e2e --example fake_cloudflared",
                )
            });
        let fake_bytes = fs::read(&fake_src).unwrap_or_else(|e| fail(2, e));
        let cf_dir = tmp.path().join("cf");
        fs::create_dir_all(&cf_dir).unwrap_or_else(|e| fail(2, e));
        let cf_exe = cf_dir.join("cloudflared.exe");
        fs::write(
            &cf_exe,
            fake_cloudflared_bytes(&fake_bytes, "2026.1.0", true),
        )
        .unwrap_or_else(|e| fail(2, e));
        let bin_path = format!("\"{}\" service", cf_exe.display());
        let (code, out) = cmd(
            "sc.exe",
            &["create", CF, "binPath=", &bin_path, "start=", "auto"],
        );
        ensure(2, code == Some(0), format!("sc create {CF}: {out}"));
        let (code, out) = cmd("sc.exe", &["start", CF]);
        ensure(2, code == Some(0), format!("sc start {CF}: {out}"));
        wait_state(2, CF, "running", Duration::from_secs(30));

        // 3. zip 흉내 → 설치.cmd.
        let zip = tmp.path().join("zip");
        fs::create_dir_all(&zip).unwrap_or_else(|e| fail(3, e));
        fs::copy(EXE, zip.join("goodphone-server.exe")).unwrap_or_else(|e| fail(3, e));
        let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("dist");
        for file in ["설치.cmd", "지우기.cmd"] {
            fs::copy(dist.join(file), zip.join(file)).unwrap_or_else(|e| fail(3, e));
        }
        let (code, out) = run_cmd_file(&zip, "설치.cmd", "\r\n", Duration::from_secs(600));
        ensure(
            3,
            code == Some(0),
            format!("설치.cmd 끝 코드 {code:?}: {out}"),
        );

        // 4. 설치 확인.
        let (_, qc) = cmd("sc.exe", &["qc", SERVICE_NAME]);
        ensure(
            4,
            qc.contains(r"NT SERVICE\GoodphoneInventory"),
            "가상 계정으로 안 돌아요. install::DEFAULT_ACCOUNT를 Account::LocalSystem으로 바꾸고 이 시험의 기대값을 바꿔요(계획 3b 읽은 법)",
        );
        ensure(
            4,
            qc.contains("AUTO_START") && qc.contains("(DELAYED)"),
            format!("자동(지연) 시작이 아니에요: {qc}"),
        );
        let (_, qf) = cmd("sc.exe", &["qfailure", SERVICE_NAME]);
        for want in ["5000", "10000", "30000", "86400"] {
            ensure(
                4,
                qf.contains(want),
                format!("실패 동작에 {want}가 없어요: {qf}"),
            );
        }
        let (_, flag) = cmd("sc.exe", &["qfailureflag", SERVICE_NAME]);
        ensure(4, flag.contains("TRUE"), format!("실패 표시: {flag}"));
        let d_acl = acl_entries(&d);
        ensure(
            4,
            d_acl
                .iter()
                .any(|e| e.starts_with(r"NT SERVICE\GoodphoneInventory:")),
            format!("데이터 폴더 권한에 서비스 계정이 없어요: {d_acl:?}"),
        );
        ensure(
            4,
            !d_acl.iter().any(|e| e.starts_with(r"BUILTIN\Users:")),
            format!("데이터 폴더를 사용자가 열어요: {d_acl:?}"),
        );
        let (code, task) = cmd("schtasks", &["/Query", "/TN", CF_TASK, "/V", "/FO", "LIST"]);
        ensure(4, code == Some(0), format!("예약 작업이 없어요: {task}"));
        ensure(
            4,
            task.contains(r"cfupdate\goodphone-server.exe"),
            format!("예약 작업이 사본을 부르지 않아요: {task}"),
        );
        // 사본 폴더는 물려받은 권한을 끊었고, 사본은 그 폴더의 세 권한만 물려받아요(Review Focus 3).
        let cf_copy_dir = p.join("cfupdate");
        let dir_acl = acl_entries(&cf_copy_dir);
        ensure(
            4,
            !dir_acl.iter().any(|e| e.contains("(I)")),
            format!("사본 폴더가 권한을 물려받아요: {dir_acl:?}"),
        );
        let copy_acl = acl_entries(&cf_copy_dir.join("goodphone-server.exe"));
        let mut names: Vec<&str> = copy_acl
            .iter()
            .map(|e| e.split_once(':').map_or(e.as_str(), |(n, _)| n))
            .collect();
        names.sort_unstable();
        ensure(
            4,
            names
                == [
                    r"BUILTIN\Administrators",
                    r"BUILTIN\Users",
                    r"NT AUTHORITY\SYSTEM",
                ],
            format!("사본 권한: {copy_acl:?}"),
        );
        let has = |who: &str, right: &str| {
            copy_acl
                .iter()
                .any(|e| e.starts_with(&format!("{who}:")) && e.ends_with(right))
        };
        ensure(
            4,
            has(r"NT AUTHORITY\SYSTEM", "(F)")
                && has(r"BUILTIN\Administrators", "(F)")
                && has(r"BUILTIN\Users", "(RX)"),
            format!("사본 권한: {copy_acl:?}"),
        );
        ensure(
            4,
            !copy_acl.iter().any(|e| e.contains("NT SERVICE")),
            format!("서비스 계정이 사본을 고칠 수 있어요: {copy_acl:?}"),
        );
        // 예약 작업의 작업 폴더(되돌림 사본·로그·상태 파일)도 물려받지 않은 세 권한만이고 서비스 계정 몫이 없어요
        // (마지막 검토 I1).
        let work_acl = acl_entries(&cf_copy_dir.join(WORK_DIR));
        ensure(
            4,
            !work_acl.is_empty() && !work_acl.iter().any(|e| e.contains("(I)")),
            format!("작업 폴더가 권한을 물려받아요: {work_acl:?}"),
        );
        let mut work_names: Vec<&str> = work_acl
            .iter()
            .map(|e| e.split_once(':').map_or(e.as_str(), |(n, _)| n))
            .collect();
        work_names.sort_unstable();
        work_names.dedup();
        ensure(
            4,
            work_names
                == [
                    r"BUILTIN\Administrators",
                    r"BUILTIN\Users",
                    r"NT AUTHORITY\SYSTEM",
                ],
            format!("작업 폴더 권한: {work_acl:?}"),
        );
        let (_, cf_fail) = cmd("sc.exe", &["qfailure", CF]);
        ensure(
            4,
            cf_fail.contains("RESTART"),
            format!("{CF} 실패 동작: {cf_fail}"),
        );

        // 5. 서비스에 가짜 입구 주기(reg의 줄 나눔은 글자 두 개 `\0`). `keep_on_eof`면 자식이 표준 입력 끝을
        // 무시해요(10단계만).
        let set_service_env = |step: u8, keep_on_eof: bool| {
            let mut env_value = format!(
                r"GP_E2E_DOOR={}\0GP_E2E_NOT_BUSY=1\0GP_E2E_CONFIRM_SECS=20",
                door.base
            );
            if keep_on_eof {
                env_value.push_str(&format!(r"\0{E2E_KEEP_ON_EOF_ENV}=1"));
            }
            let key = format!(r"HKLM\SYSTEM\CurrentControlSet\Services\{SERVICE_NAME}");
            let (code, out) = cmd(
                "reg",
                &[
                    "add",
                    &key,
                    "/v",
                    "Environment",
                    "/t",
                    "REG_MULTI_SZ",
                    "/d",
                    &env_value,
                    "/f",
                ],
            );
            ensure(step, code == Some(0), format!("reg add: {out}"));
        };
        set_service_env(5, false);
        stop_service(SERVICE_NAME, Duration::from_secs(60)).unwrap_or_else(|e| fail(5, e));
        start_service(SERVICE_NAME, Duration::from_secs(60)).unwrap_or_else(|e| fail(5, e));
        wait_hello(5, Duration::from_secs(60));

        // 6. 설치 화면.
        wait_for(6, "설치 화면", Duration::from_secs(30), || {
            (status_of(SETUP, "/setup/api/state") == Some(200)).then_some(())
        });
        let setup = setup_http(SETUP);
        setup_flow(&setup, &door, Duration::from_secs(60));
        let beat = |d: &Path| read_json(&d.join("run.json")).and_then(|v| v["beat_at"].as_i64());
        let first_beat = beat(&d).unwrap_or_else(|| fail(6, "run.json이 없어요"));
        wait_for(6, "beat_at이 늘어요", Duration::from_secs(45), || {
            beat(&d).filter(|b| *b > first_beat)
        });
        let e1 = wait_hello(6, Duration::from_secs(10))["epoch"]
            .as_str()
            .unwrap_or_else(|| fail(6, "hello에 epoch이 없어요"))
            .to_string();
        let server_id = fs::read_to_string(d.join("server_id")).unwrap_or_else(|e| fail(6, e));

        // 7. 건강한 판 바꾸기. 판 번호는 이 exe의 판에서 셈해요(판을 올려도 그대로 맞아요): 옛 판 폴더는 하나
        // 아래(같은 exe), 바꿀 판은 이 판, 8번의 망가진 판은 하나 위(이 exe는 이 판으로 답해서 '안 섬').
        let [below, now, above] =
            e2e_versions(server_version()).unwrap_or_else(|| fail(7, "판 번호를 셈하지 못했어요"));
        stop_service(SERVICE_NAME, Duration::from_secs(60)).unwrap_or_else(|e| fail(7, e));
        let old_dir = p.join("versions").join(&below);
        fs::create_dir_all(&old_dir).unwrap_or_else(|e| fail(7, e));
        fs::copy(
            p.join("versions").join(&now).join("goodphone-server.exe"),
            old_dir.join("goodphone-server.exe"),
        )
        .unwrap_or_else(|e| fail(7, e));
        write_current(&p, &below).unwrap_or_else(|e| fail(7, e));
        start_service(SERVICE_NAME, Duration::from_secs(60)).unwrap_or_else(|e| fail(7, e));
        wait_hello(7, Duration::from_secs(60));
        request_switch(7, &p, &d, &now, "e2e-1.sqlite");
        wait_for(
            7,
            &format!("{now}으로 바꾸고 확정"),
            Duration::from_secs(90),
            || {
                (read_current(&p).ok().as_deref() == Some(now.as_str())
                    && !p.join("launcher-state.json").exists()
                    && hello(API).is_some())
                .then_some(())
            },
        );
        let mut want = vec![below.clone(), now.clone()];
        want.sort();
        ensure(
            7,
            versions(&p) == want,
            format!("판 폴더: {:?}", versions(&p)),
        );

        // 8. 망가진 판(다른 판으로 답해요) 되돌리기.
        request_switch(8, &p, &d, &above, "e2e-2.sqlite");
        let e2 = wait_for(
            8,
            &format!("{now}으로 되돌림"),
            Duration::from_secs(360),
            || {
                let back = read_current(&p).ok().as_deref() == Some(now.as_str())
                    && !p.join("versions").join(&above).exists()
                    && !p.join("launcher-state.json").exists();
                let epoch = hello(API)?["epoch"].as_str()?.to_string();
                (back && epoch != e1).then_some(epoch)
            },
        );
        let id_now = fs::read_to_string(d.join("server_id")).unwrap_or_else(|e| fail(8, e));
        ensure(8, id_now == server_id, "서버 번호가 바뀌었어요");
        wait_for(
            8,
            "입구에 새 판 번호로 hello",
            Duration::from_secs(60),
            || {
                let seen = door.fake.seen();
                let last = seen.iter().rev().find(|s| s.op == "hello")?;
                (last.server == server_id.trim() && last.epoch.as_deref() == Some(e2.as_str()))
                    .then_some(())
            },
        );
        if let Some(mode) = read_json(&d.join("mode.json")) {
            ensure(
                8,
                mode["mode"] != json!("not_active"),
                "재고 서버 아님이 됐어요",
            );
        }

        // 9. 자식 강제 종료 → 시작 프로그램이 다시 띄워요.
        let child_pid = run_pid(&d).unwrap_or_else(|| fail(9, "run.json의 pid가 없어요"));
        let (code, out) = cmd("taskkill", &["/F", "/PID", &child_pid.to_string()]);
        ensure(9, code == Some(0), format!("taskkill: {out}"));
        let new_child = wait_for(9, "다른 pid로 hello", Duration::from_secs(30), || {
            let pid = run_pid(&d).filter(|pid| *pid != child_pid)?;
            hello(API).map(|_| pid)
        });

        // 10. 시작 프로그램 강제 종료 → 잡 오브젝트가 자식도 끝내고, 실패 동작이 다시 켜요. 자식이 표준 입력 끝에
        // 멈추지 않게(GP_E2E_KEEP_ON_EOF=1) 다시 켜서, 자식을 끝낼 수 있는 것은 잡뿐이에요(마지막 검토 I2). 서비스
        // 나무는 cargo의 잡 밖이라 잡 안에 있는지도 그대로 봐요.
        set_service_env(10, true);
        stop_service(SERVICE_NAME, Duration::from_secs(60)).unwrap_or_else(|e| fail(10, e));
        start_service(SERVICE_NAME, Duration::from_secs(60)).unwrap_or_else(|e| fail(10, e));
        let kept_child = wait_for(
            10,
            "표준 입력 끝을 무시하는 자식",
            Duration::from_secs(60),
            || {
                let pid = run_pid(&d).filter(|pid| *pid != new_child)?;
                hello(API).map(|_| pid)
            },
        );
        ensure(
            10,
            matches!(process_in_job(kept_child), Ok(true)),
            format!("자식이 잡 안에 없어요: {:?}", process_in_job(kept_child)),
        );
        let (_, q) = cmd("sc.exe", &["queryex", SERVICE_NAME]);
        let launcher_pid = q
            .lines()
            .find_map(|l| {
                l.trim()
                    .strip_prefix("PID")?
                    .trim()
                    .strip_prefix(':')?
                    .trim()
                    .parse::<u32>()
                    .ok()
            })
            .filter(|pid| *pid != 0)
            .unwrap_or_else(|| fail(10, format!("서비스 PID: {q}")));
        let (code, out) = cmd("taskkill", &["/F", "/PID", &launcher_pid.to_string()]);
        ensure(10, code == Some(0), format!("taskkill: {out}"));
        wait_for(
            10,
            "자식도 끝나요(잡 오브젝트)",
            Duration::from_secs(10),
            || (!pid_alive(kept_child)).then_some(()),
        );
        wait_hello(10, Duration::from_secs(60));
        // 다음 단계의 멈춤(다시 설치·지우기)이 표준 입력으로 깔끔하게 되게 되돌려요(이번 멈춤은 30초 뒤 죽여요).
        set_service_env(10, false);
        stop_service(SERVICE_NAME, Duration::from_secs(90)).unwrap_or_else(|e| fail(10, e));
        start_service(SERVICE_NAME, Duration::from_secs(60)).unwrap_or_else(|e| fail(10, e));
        wait_hello(10, Duration::from_secs(60));

        // 11. 연결 프로그램 업데이트가 망가지면 되돌려요. 사본·상태 파일은 작업 폴더에 있고 D에는 없어요.
        let work = p.join("cfupdate").join(WORK_DIR);
        let cf_update = |step: u8, code: i32| {
            let out = Command::new(p.join("cfupdate").join("goodphone-server.exe"))
                .args(["cloudflared-update", "--data-dir"])
                .arg(&d)
                .arg("--force")
                .env("GP_E2E_NOT_BUSY", "1")
                .stdin(Stdio::null())
                .output()
                .unwrap_or_else(|e| fail(step, e));
            let text = String::from_utf8_lossy(&out.stdout).into_owned();
            ensure(
                step,
                out.status.code() == Some(code),
                format!("cloudflared-update: {text}"),
            );
            read_json(&work.join(STATE_FILE)).unwrap_or_else(|| fail(step, "결과 파일이 없어요"))
        };
        let cf_version = |step: u8| {
            let (_, out) = cmd(&cf_exe.display().to_string(), &["--version"]);
            ensure(step, !out.is_empty(), "판을 읽지 못했어요");
            out
        };
        fs::write(
            cf_dir.join("fake-next.bin"),
            fake_cloudflared_bytes(&fake_bytes, "2026.2.0", false),
        )
        .unwrap_or_else(|e| fail(11, e));
        let result = cf_update(11, 0);
        ensure(
            11,
            result["result"] == json!("rolled_back"),
            format!("결과: {result}"),
        );
        let v = cf_version(11);
        ensure(11, v.contains("2026.1.0"), format!("판: {v}"));
        ensure(
            11,
            work.join("cloudflared")
                .join("cloudflared-2026.1.0.exe")
                .is_file(),
            "작업 폴더에 되돌림 사본이 없어요",
        );
        ensure(
            11,
            !d.join("cloudflared").exists() && !d.join("cloudflared-update.json").exists(),
            "D에 사본이나 상태 파일이 있어요",
        );
        wait_state(11, CF, "running", Duration::from_secs(60));

        // 12. 연결 프로그램 업데이트(서버의 tick이 probe 요청에 답해요).
        fs::write(
            cf_dir.join("fake-next.bin"),
            fake_cloudflared_bytes(&fake_bytes, "2026.3.0", true),
        )
        .unwrap_or_else(|e| fail(12, e));
        door.fake.set_probe(true, 200, Some(&e2));
        let result = cf_update(12, 0);
        ensure(
            12,
            result["result"] == json!("updated"),
            format!("결과: {result}"),
        );
        let v = cf_version(12);
        ensure(12, v.contains("2026.3.0"), format!("판: {v}"));
        // 못 받았으면(진짜처럼 끝 코드 10) '이미 새 판'이 아니라 실패로 적어 하루 뒤에 다시 해요(설치 전 점검 CFREAL-4).
        let mark = cf_dir.join("fake-fail");
        fs::write(&mark, b"").unwrap_or_else(|e| fail(12, e));
        let result = cf_update(12, 1);
        fs::remove_file(&mark).unwrap_or_else(|e| fail(12, e));
        ensure(
            12,
            result["result"] == json!("failed") && result["why"] == json!("update"),
            format!("결과: {result}"),
        );
        ensure(12, state(CF) == "running", "도는 서비스를 멈췄어요");
        // 업데이트가 판은 그대로 두고 서비스만 멈춰 놓으면 다시 켜요(설치 전 점검 WINREAL-2).
        let mark = cf_dir.join("fake-stop");
        fs::write(&mark, b"").unwrap_or_else(|e| fail(12, e));
        let result = cf_update(12, 0);
        fs::remove_file(&mark).unwrap_or_else(|e| fail(12, e));
        ensure(
            12,
            result["result"] == json!("current"),
            format!("결과: {result}"),
        );
        wait_state(12, CF, "running", Duration::from_secs(10));

        // 13. 예약 작업을 SYSTEM으로 한 번 돌려요(검토 M10): `<P>`의 빈칸과 /TR 따옴표, 작업 폴더 권한을 진짜로
        // 거쳐요. 방금 업데이트해서 '때가 아님'(가게 시간이면 '바쁨')으로 끝나고, 그 줄을 작업 폴더 로그에 써요.
        let task_lines = || -> usize {
            fs::read_dir(work.join("logs"))
                .map(|l| {
                    l.flatten()
                        .filter(|e| e.file_name().to_string_lossy().starts_with("cfupdate"))
                        .filter_map(|e| fs::read_to_string(e.path()).ok())
                        .map(|t| {
                            t.lines()
                                .filter(|l| {
                                    l.contains(" cfupdate result=not_due")
                                        || l.contains(" cfupdate result=busy")
                                })
                                .count()
                        })
                        .sum()
                })
                .unwrap_or(0)
        };
        let before = task_lines();
        let (code, out) = cmd("schtasks", &["/Run", "/TN", CF_TASK]);
        ensure(13, code == Some(0), format!("schtasks /Run: {out}"));
        let until = Instant::now() + Duration::from_secs(120);
        while task_lines() <= before {
            if Instant::now() > until {
                let (_, query) = cmd("schtasks", &["/Query", "/TN", CF_TASK, "/V", "/FO", "LIST"]);
                fail(
                    13,
                    format!("예약 작업이 작업 폴더 로그에 쓰지 않았어요: {query}"),
                );
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        let d_logs: Vec<String> = fs::read_dir(d.join("logs"))
            .map(|l| {
                l.flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.starts_with("cfupdate"))
                    .collect()
            })
            .unwrap_or_default();
        ensure(
            13,
            d_logs.is_empty(),
            format!("D\\logs에 cfupdate 로그: {d_logs:?}"),
        );

        // 14. 설치.cmd 두 번째(다시 설치): 데이터는 그대로예요.
        let chg_before = meta_chg(&d);
        let (code, out) = run_cmd_file(&zip, "설치.cmd", "1\r\n\r\n", Duration::from_secs(600));
        ensure(
            14,
            code == Some(0),
            format!("설치.cmd 끝 코드 {code:?}: {out}"),
        );
        wait_hello(14, Duration::from_secs(60));
        let id_now = fs::read_to_string(d.join("server_id")).unwrap_or_else(|e| fail(14, e));
        ensure(14, id_now == server_id, "서버 번호가 바뀌었어요");
        let chg_after = meta_chg(&d);
        ensure(
            14,
            chg_after >= chg_before,
            format!("meta.chg {chg_before} → {chg_after}"),
        );

        // 15. 지우기(연결 프로그램은 남겨요).
        let (code, out) = run_cmd_file(&zip, "지우기.cmd", "\r\n", Duration::from_secs(300));
        ensure(
            15,
            code == Some(0),
            format!("지우기.cmd 끝 코드 {code:?}: {out}"),
        );
        ensure(15, state(CF) == "running", format!("{CF}: {}", state(CF)));
        let (code, out) = cmd("sc.exe", &["query", SERVICE_NAME]);
        ensure(15, code == Some(1060), format!("서비스가 남았어요: {out}"));
        ensure(15, !p.exists(), "프로그램 폴더가 남았어요");
        let id_now = fs::read_to_string(d.join("server_id")).unwrap_or_else(|e| fail(15, e));
        ensure(
            15,
            id_now == server_id,
            "데이터 폴더의 서버 번호가 없어졌어요",
        );
        let (code, _) = cmd("schtasks", &["/Query", "/TN", CF_TASK]);
        ensure(15, code != Some(0), "예약 작업이 남았어요");

        // 16. 치우기: 연결 프로그램 서비스와 데이터 폴더.
        clean(&p, &d);
        ensure(16, state(CF) == "missing", format!("{CF}: {}", state(CF)));
        ensure(16, !d.exists(), "데이터 폴더가 남았어요");
    }
}
