//! 계획 3b Task 6: `cloudflared-update`의 차례(`cfupdate::run`, 가짜 `CfHost`), 서버가 `probe` 요청에 답하기
//! (`tick`의 `cf_probe`), `cfupdate-` 로그 정리, 다른 OS의 명령. Review Focus 4: 업데이트가 안 되면 옛 파일로 되돌려요.

use goodphone_server::cfupdate::{
    read_probe_result, run, update_exit_ok, write_probe_request, CfHost, CfResult, EVERY_MS,
    PROBE_REQUEST, PROBE_RESULT, PROBE_TRIES, RETRY_MS, STATE_FILE, WORK_DIR,
};
use goodphone_server::ops::{self, runlog};
use goodphone_server::testkit::{fake_cloudflared_bytes, Opts, TestServer};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::fs;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const DAY: i64 = 24 * HOUR;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;
/// 한가한 때(한국 03:30).
const QUIET: i64 = KST_1205 + 3 * HOUR + 30 * MIN;

/// 시험의 연결 프로그램: 파일 글이 판을 정해요(`v1` = 2026.1.0, `v2` = 2026.2.0).
struct FakeHost {
    now: i64,
    exe: Option<PathBuf>,
    /// `run_update`가 exe에 쓰는 바이트(없으면 그대로).
    next: Option<Vec<u8>>,
    update_ok: bool,
    /// 진짜 `cloudflared update`는 새 판이 있으면 서비스를 스스로 멈춰요. 켜지 못하고 끝나면 멈춘 채예요.
    update_stops: bool,
    /// 파일을 바꾼 바로 뒤에 전기가 나가요(`run`이 거기서 끊겨요).
    power_cut: bool,
    /// 서비스가 지금 도는지.
    running: Cell<bool>,
    stop_ok: bool,
    /// `start_service`의 결과 차례(비면 `Ok`).
    starts: RefCell<VecDeque<Result<(), String>>>,
    /// `probe`의 답 차례(비면 `probe`).
    probes: RefCell<VecDeque<Option<bool>>>,
    probe: Option<bool>,
    /// 물음 사이에 쉰 횟수.
    pauses: Cell<u32>,
    calls: RefCell<Vec<&'static str>>,
}

impl FakeHost {
    fn new(dir: &Path) -> FakeHost {
        let exe = dir.join("cf").join("cloudflared.exe");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, b"v1").unwrap();
        FakeHost {
            now: QUIET,
            exe: Some(exe),
            next: Some(b"v2".to_vec()),
            update_ok: true,
            update_stops: false,
            power_cut: false,
            running: Cell::new(true),
            stop_ok: true,
            starts: RefCell::new(VecDeque::new()),
            probes: RefCell::new(VecDeque::new()),
            probe: Some(true),
            pauses: Cell::new(0),
            calls: RefCell::new(Vec::new()),
        }
    }

    fn calls(&self) -> Vec<&'static str> {
        self.calls.borrow().clone()
    }

    fn exe_bytes(&self) -> Vec<u8> {
        fs::read(self.exe.as_ref().unwrap()).unwrap()
    }
}

impl CfHost for FakeHost {
    fn now_ms(&self) -> i64 {
        self.now
    }

    fn exe(&self) -> Option<PathBuf> {
        self.exe.clone()
    }

    fn version(&self, exe: &Path) -> Option<String> {
        match fs::read(exe).ok()?.as_slice() {
            b"v1" => Some("2026.1.0".to_string()),
            b"v2" => Some("2026.2.0".to_string()),
            _ => None,
        }
    }

    fn run_update(&self, exe: &Path) -> Result<(), String> {
        self.calls.borrow_mut().push("update");
        if let Some(next) = &self.next {
            fs::write(exe, next).unwrap();
        }
        assert!(!self.power_cut, "전기가 나갔어요");
        if self.update_stops {
            self.running.set(false);
        }
        if self.update_ok {
            Ok(())
        } else {
            Err("update".to_string())
        }
    }

    fn service_running(&self) -> bool {
        self.running.get()
    }

    fn stop_service(&self) -> Result<(), String> {
        self.calls.borrow_mut().push("stop");
        if self.stop_ok {
            self.running.set(false);
            Ok(())
        } else {
            Err("stop".to_string())
        }
    }

    fn start_service(&self) -> Result<(), String> {
        self.calls.borrow_mut().push("start");
        let r = self.starts.borrow_mut().pop_front().unwrap_or(Ok(()));
        self.running.set(r.is_ok());
        r
    }

    fn probe(&self, _data_dir: &Path) -> Option<bool> {
        self.calls.borrow_mut().push("probe");
        self.probes.borrow_mut().pop_front().unwrap_or(self.probe)
    }

    fn pause(&self) {
        self.pauses.set(self.pauses.get() + 1);
    }
}

/// 새 판으로 다시 켠 뒤 밖에서 끝내 안 닿아 되돌릴 때의 부름 차례.
fn probed_to_the_end() -> Vec<&'static str> {
    let mut want = vec!["update", "stop", "start"];
    want.extend(vec!["probe"; PROBE_TRIES as usize]);
    want.extend(["stop", "start"]);
    want
}

/// 시험의 `<P>\cfupdate\work`(SYSTEM·관리자만 쓰는 곳. 사본·로그·상태 파일이 여기 있어요).
fn work(tmp: &Path) -> PathBuf {
    tmp.join("P").join("cfupdate").join(WORK_DIR)
}

fn state(w: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(w.join(STATE_FILE)).expect("상태 파일")).expect("JSON")
}

fn write_state(w: &Path, last_at: i64, result: &str) {
    fs::create_dir_all(w).unwrap();
    fs::write(
        w.join(STATE_FILE),
        json!({"v": 1, "last_at": last_at, "result": result, "from": "2026.1.0", "to": "2026.1.0"})
            .to_string(),
    )
    .unwrap();
}

fn copies(w: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(w.join("cloudflared"))
        .map(|l| {
            l.flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

#[test]
fn due_rules() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    fs::create_dir_all(&d).unwrap();
    // 한국 10:00은 바쁜 때: force여도 안 해요.
    let mut host = FakeHost::new(tmp.path());
    host.next = None;
    host.now = KST_1205 + 10 * HOUR;
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("busy"));
    assert_eq!(run(&host, &d, &w, true), CfResult::Skipped("busy"));
    assert!(
        !w.join(STATE_FILE).exists(),
        "바쁜 때는 상태 파일을 안 바꿔요"
    );
    assert!(host.calls().is_empty());
    host.now = QUIET;
    // 마지막 성공에서 28일.
    write_state(&w, QUIET - 27 * DAY, "updated");
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("not_due"));
    assert_eq!(state(&w)["last_at"], json!(QUIET - 27 * DAY), "안 바꿔요");
    write_state(&w, QUIET - 28 * DAY, "updated");
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::Current("2026.1.0".to_string())
    );
    assert_eq!(state(&w)["last_at"], json!(QUIET));
    assert_eq!(EVERY_MS, 28 * DAY);
    // 실패 뒤에는 다음 날 차례에 꼭 다시 해요. 예약은 하루 한 번이라 두 차례의 사이가 하루에서 몇 초 모자랄 때가
    // 있어요. 꼭 하루를 쉬면 그런 날은 건너뛰어 하루를 더 못 써요(셋째 점검 SEAMSRV-2).
    write_state(&w, QUIET - 11 * HOUR, "rolled_back");
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("not_due"));
    for (gap, result) in [(DAY - 5_000, "failed"), (DAY, "rolled_back"), (12 * HOUR, "failed")] {
        write_state(&w, QUIET - gap, result);
        assert_eq!(
            run(&host, &d, &w, false),
            CfResult::Current("2026.1.0".to_string()),
            "{gap} {result}"
        );
    }
    assert_eq!(RETRY_MS, 12 * HOUR);
    // 마지막 확인이 앞날이면(PC 시계가 앞서 있던 때) 그날을 기다리지 않고 해요(최종 점검 LEFT-5와 같은 꼴).
    write_state(&w, QUIET + 300 * DAY, "current");
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::Current("2026.1.0".to_string())
    );
    assert_eq!(state(&w)["last_at"], json!(QUIET));
    // force는 '때가 아님'을 건너뛰어요.
    write_state(&w, QUIET - HOUR, "current");
    assert_eq!(
        run(&host, &d, &w, true),
        CfResult::Current("2026.1.0".to_string())
    );
    // 깨진 상태 파일이면 때가 된 것으로 봐요.
    fs::write(w.join(STATE_FILE), "{").unwrap();
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::Current("2026.1.0".to_string())
    );
}

#[test]
fn no_service_skips() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.exe = None;
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("missing"));
    assert_eq!(state(&w)["result"], json!("missing"));
    assert!(host.calls().is_empty());
    // missing은 성공으로 쳐서 28일 뒤에 다시 봐요.
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("not_due"));
}

#[test]
fn same_version_is_current() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.next = None;
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::Current("2026.1.0".to_string())
    );
    assert_eq!(host.calls(), ["update"]);
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"]);
    assert_eq!(
        fs::read(w.join("cloudflared").join("cloudflared-2026.1.0.exe")).unwrap(),
        b"v1"
    );
    assert_eq!(state(&w)["result"], json!("current"));
    // 업데이트가 실패했고 판이 그대로면 실패예요.
    let d2 = tmp.path().join("D2");
    let w2 = tmp.path().join("P2").join("cfupdate").join(WORK_DIR);
    host.update_ok = false;
    assert_eq!(run(&host, &d2, &w2, false), CfResult::Failed("update"));
    assert_eq!(state(&w2)["result"], json!("failed"));
}

/// 설치 전 점검 CFREAL-4: `cloudflared update`는 새 판이 없으면 0, 바꿨으면 11, 못 받았으면 10으로 끝나요. 끝 코드를
/// 안 보면 인터넷이 끊긴 날도 '이미 새 판'으로 적어 28일 뒤에야 다시 했어요.
#[test]
fn update_exit_codes() {
    for code in [Some(0), Some(11)] {
        assert!(update_exit_ok(code), "{code:?}");
    }
    for code in [Some(10), Some(1), Some(2), Some(-1), None] {
        assert!(!update_exit_ok(code), "{code:?}");
    }
    // 진짜 윈도우 쪽(여기서는 빌드되지 않아요)이 이 규칙을 쓰는지는 코드 글로 봐요.
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/src/cfupdate/win.rs");
    let code = fs::read_to_string(path).expect("win.rs");
    let body = &code[code.find("fn run_update").expect("run_update")..];
    let body = &body[..body.find("\n    }").expect("run_update의 끝")];
    assert!(body.contains("update_exit_ok(status.code())"), "{body}");
    // 실패로 끝나고 판이 그대로면 하루 뒤에 다시 해요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.next = None;
    host.update_ok = false;
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("update"));
    assert_eq!(host.calls(), ["update"], "도는 서비스는 건드리지 않아요");
    host.now += RETRY_MS;
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("update"));
}

/// 설치 전 점검 WINREAL-2: 진짜 `cloudflared update`는 서비스를 스스로 멈추고 파일을 바꾼 뒤 바로 켜요. 파일을 못 바꾸고
/// (백신이 잡음) 켜기도 너무 이르면, 판은 그대로인데 서비스가 멈춘 채 남아 모든 매장이 끊겨요. 판이 그대로여도 전에 돌던
/// 서비스가 멈춰 있으면 다시 켜요. 사람이 전부터 멈춰 둔 서비스는 켜지 않아요.
#[test]
fn same_version_starts_the_service_the_update_left_stopped() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let host_with = |update_ok: bool| {
        let mut host = FakeHost::new(tmp.path());
        host.next = None;
        host.update_stops = true;
        host.update_ok = update_ok;
        host
    };
    let work_at = |name: &str| tmp.path().join(name).join("cfupdate").join(WORK_DIR);
    let current = CfResult::Current("2026.1.0".to_string());
    // ① 업데이트는 됐다는데 판이 그대로고 서비스가 멈췄어요.
    let (host, w) = (host_with(true), work_at("P1"));
    assert_eq!(run(&host, &d, &w, false), current);
    assert_eq!(host.calls(), ["update", "stop", "start"]);
    assert!(host.running.get(), "다시 켜 뒀어요");
    assert_eq!(state(&w)["result"], json!("current"));
    // ② 업데이트가 실패했어도 똑같이 켜요(결과는 실패라 하루 뒤에 다시 해요).
    let (host, w) = (host_with(false), work_at("P2"));
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("update"));
    assert_eq!(host.calls(), ["update", "stop", "start"]);
    assert!(host.running.get(), "다시 켜 뒀어요");
    // ③ 켜지지 않으면 실패로 적고, 하루 뒤에(그때는 처음부터 멈춰 있어요) 다시 켜 봐요.
    for update_ok in [true, false] {
        let (mut host, w) = (host_with(update_ok), work_at(&format!("P3{update_ok}")));
        host.starts.borrow_mut().push_back(Err("start".to_string()));
        assert_eq!(run(&host, &d, &w, false), CfResult::Failed("service"));
        assert_eq!(host.calls(), ["update", "stop", "start"]);
        assert_eq!(state(&w)["result"], json!("failed"));
        assert_eq!(state(&w)["why"], json!("service"));
        assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("not_due"));
        host.now += RETRY_MS;
        host.update_stops = false;
        host.update_ok = true;
        host.calls.borrow_mut().clear();
        assert!(!host.running.get());
        assert_eq!(run(&host, &d, &w, false), current);
        assert_eq!(host.calls(), ["update", "stop", "start"]);
        assert!(host.running.get(), "하루 뒤에 다시 켰어요");
    }
    // ④ 전부터 멈춰 있던 서비스는 그대로 둬요.
    for update_ok in [true, false] {
        let (host, w) = (host_with(update_ok), work_at(&format!("P4{update_ok}")));
        host.running.set(false);
        run(&host, &d, &w, false);
        assert_eq!(host.calls(), ["update"]);
        assert!(!host.running.get(), "일부러 멈춘 것은 켜지 않아요");
    }
}

#[test]
fn good_update_probes() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    fs::create_dir_all(w.join("cloudflared")).unwrap();
    fs::write(
        w.join("cloudflared").join("cloudflared-2025.9.0.exe"),
        b"old",
    )
    .unwrap();
    let host = FakeHost::new(tmp.path());
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::Updated {
            from: "2026.1.0".to_string(),
            to: "2026.2.0".to_string(),
        }
    );
    assert_eq!(host.calls(), ["update", "stop", "start", "probe"]);
    let s = state(&w);
    assert_eq!(s["result"], json!("updated"));
    assert_eq!(s["from"], json!("2026.1.0"));
    assert_eq!(s["to"], json!("2026.2.0"));
    assert_eq!(s["v"], json!(1));
    assert_eq!(s["last_at"], json!(QUIET));
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"], "사본은 하나");
    assert_eq!(host.exe_bytes(), b"v2");
    // cfupdate 로그 한 줄.
    let logs: Vec<String> = fs::read_dir(w.join("logs"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    assert!(logs.iter().any(|n| n.starts_with("cfupdate-")), "{logs:?}");
}

#[test]
fn failed_update_rolls_back() {
    let rolled = |why: &'static str| CfResult::RolledBack {
        from: "2026.1.0".to_string(),
        to: "2026.2.0".to_string(),
        why,
    };
    // ① 새 판의 서비스가 서지 않아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let host = FakeHost::new(tmp.path());
    host.starts.borrow_mut().push_back(Err("start".to_string()));
    assert_eq!(run(&host, &d, &w, false), rolled("service"));
    assert_eq!(host.calls(), ["update", "stop", "start", "stop", "start"]);
    assert_eq!(host.exe_bytes(), b"v1");
    assert_eq!(state(&w)["result"], json!("rolled_back"));
    // ② 밖에서 안 닿아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    assert_eq!(run(&host, &d, &w, false), rolled("probe"));
    assert_eq!(host.calls(), probed_to_the_end());
    assert_eq!(host.exe_bytes(), b"v1");
    // ③ 서버가 답하지 않아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = None;
    assert_eq!(run(&host, &d, &w, false), rolled("no_answer"));
    assert_eq!(host.exe_bytes(), b"v1");
    // 되돌린 뒤에는 하루 뒤에 다시 해 봐요.
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("not_due"));
    // ④ 되돌림의 시작도 실패해요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let host = FakeHost::new(tmp.path());
    host.starts
        .borrow_mut()
        .extend([Err("a".to_string()), Err("b".to_string())]);
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    assert_eq!(state(&w)["result"], json!("failed"));
    assert_eq!(host.exe_bytes(), b"v1", "파일은 되돌려 놨어요");
    // ⑤ 새 판을 읽지 못해요(바뀐 exe가 망가짐) → 되돌려요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.next = Some(b"broken".to_vec());
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::RolledBack {
            from: "2026.1.0".to_string(),
            to: String::new(),
            why: "no_version",
        }
    );
    assert_eq!(host.exe_bytes(), b"v1");
}

/// 설치 전 점검 CFREAL-3: 새 판으로 다시 켠 연결 프로그램은 밖에 이어지는 데 1~2분 걸릴 수 있어요(UDP가 막힌 곳은 몇 번
/// 해 본 뒤에야 HTTP/2로 바꿔요). 한 번 안 닿는다고 바로 되돌리지 않고 쉬어 가며 다시 물어요.
#[test]
fn probe_is_repeated_while_the_tunnel_reconnects() {
    let updated = CfResult::Updated {
        from: "2026.1.0".to_string(),
        to: "2026.2.0".to_string(),
    };
    for early in [
        vec![Some(false), Some(false)],
        // 구글이 한 번 답하지 않은 것도 다시 물어요.
        vec![None, Some(false)],
        vec![Some(false); PROBE_TRIES as usize - 1],
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path().join("D");
        let w = work(tmp.path());
        let host = FakeHost::new(tmp.path());
        let waits = early.len();
        host.probes.borrow_mut().extend(early);
        assert_eq!(run(&host, &d, &w, false), updated);
        assert_eq!(host.exe_bytes(), b"v2");
        let mut want = vec!["update", "stop", "start"];
        want.extend(vec!["probe"; waits + 1]);
        assert_eq!(host.calls(), want, "닿으면 더 묻지 않아요");
        assert_eq!(host.pauses.get() as usize, waits, "물음 사이에만 쉬어요");
        assert_eq!(state(&w)["result"], json!("updated"));
    }
    // 끝내 안 닿으면 되돌려요(마지막 답이 까닭이에요). 마지막 물음 뒤에는 쉬지 않아요.
    for (last, why) in [(Some(false), "probe"), (None, "no_answer")] {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path().join("D");
        let w = work(tmp.path());
        let mut host = FakeHost::new(tmp.path());
        host.probe = last;
        let r = run(&host, &d, &w, false);
        assert!(
            matches!(&r, CfResult::RolledBack { why: got, .. } if *got == why),
            "{r:?}"
        );
        assert_eq!(host.calls(), probed_to_the_end());
        assert_eq!(host.pauses.get(), PROBE_TRIES - 1);
        assert_eq!(host.exe_bytes(), b"v1");
    }
}

/// 2차 점검 SRVREST-5: 되돌림에서 사본을 제자리에 두지 못해도(디스크가 차거나 백신이 파일을 잡음) 멈춘 서비스를
/// 다시 켜 봐요(전에는 켜지 않아 연결 프로그램이 꺼진 채 남았어요). 결과는 그대로 실패라 하루 뒤에 다시 해요.
#[test]
fn rollback_starts_service_even_if_put_back_fails() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    // `.gp-new` 자리에 폴더가 있어 사본을 그리로 복사하지 못해요.
    let exe = host.exe.clone().unwrap();
    fs::create_dir_all(exe.with_file_name("cloudflared.exe.gp-new").join("x")).unwrap();
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    assert_eq!(host.calls(), probed_to_the_end());
    assert_eq!(host.exe_bytes(), b"v2", "exe는 건드리지 못했어요");
    assert_eq!(state(&w)["result"], json!("failed"));
    assert_eq!(state(&w)["why"], json!("rollback"));
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("not_due"));
    // 3차 점검 A4-fetch-2: 하루 뒤에는 새 업데이트가 아니라 남은 옛 판 사본으로 되돌림을 다시 해 봐요(옛 판 사본을
    // 지우고 망가진 새 판을 사본으로 두지 않아요). 아직도 안 되면 그대로 실패이고 사본도 그대로예요.
    host.now += RETRY_MS;
    host.calls.borrow_mut().clear();
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    assert_eq!(host.calls(), ["stop", "start"]);
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"]);
    assert_eq!(host.exe_bytes(), b"v2");
    assert_eq!(state(&w)["why"], json!("rollback"));
    // 막던 것이 풀리면 되돌려요.
    fs::remove_dir_all(exe.with_file_name("cloudflared.exe.gp-new")).unwrap();
    host.now += RETRY_MS;
    host.calls.borrow_mut().clear();
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::RolledBack {
            from: "2026.1.0".to_string(),
            to: "2026.2.0".to_string(),
            why: "retry",
        }
    );
    assert_eq!(host.calls(), ["stop", "start"]);
    assert_eq!(host.exe_bytes(), b"v1");
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"]);
    assert_eq!(state(&w)["result"], json!("rolled_back"));
}

/// 최종 점검 CRASH-3: 업데이트가 파일을 바꾸는 사이에 전기가 나가면 끝에서야 적는 상태 파일이 지난달 것 그대로라, 망가진
/// exe를 날마다 '판을 못 읽음'으로만 끝내고 바로 옆의 옛 판 사본을 쓰지 않았어요. 업데이트 앞에 '덜 끝남'을 적어 두고 다음
/// 날 옛 판을 되돌려요. 새 판이 멀쩡하면 하던 대로 해요.
#[test]
fn interrupted_update_puts_old_copy_back() {
    let rolled_back = CfResult::RolledBack {
        from: "2026.1.0".to_string(),
        to: String::new(),
        why: "retry",
    };
    let current = CfResult::Current("2026.2.0".to_string());
    let (stop_start, update) = (vec!["stop", "start"], vec!["update"]);
    for (written, next_day, code, calls, exe) in [
        (&b"broken"[..], rolled_back, "rolled_back", stop_start, b"v1"),
        (&b"v2"[..], current, "current", update, b"v2"),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path().join("D");
        let w = work(tmp.path());
        write_state(&w, QUIET - EVERY_MS, "updated");
        let mut host = FakeHost::new(tmp.path());
        host.next = Some(written.to_vec());
        host.power_cut = true;
        let cut = catch_unwind(AssertUnwindSafe(|| run(&host, &d, &w, false)));
        assert!(cut.is_err(), "도중에 끊겨야 해요");
        let s = state(&w);
        assert_eq!(s["result"], json!("failed"));
        assert_eq!(s["why"], json!("rollback"));
        assert_eq!(s["from"], json!("2026.1.0"));
        assert_eq!(s["last_at"], json!(QUIET));
        // 다시 켠 다음 날.
        host.power_cut = false;
        host.next = None;
        host.now += RETRY_MS;
        host.calls.borrow_mut().clear();
        assert_eq!(run(&host, &d, &w, false), next_day);
        assert_eq!(host.calls(), calls);
        assert_eq!(host.exe_bytes(), exe);
        assert_eq!(state(&w)["result"], json!(code));
    }
}

/// 3차 점검 A4-fetch-2: 새 판의 판을 읽지 못해(망가짐) 되돌리다 실패했으면, 하루 뒤에도 판을 못 읽는 그 exe를 옛 판
/// 사본으로 되돌려 봐요(전에는 '판을 못 읽음'으로만 끝나 날마다 그대로였어요).
#[test]
fn unreadable_new_version_rollback_is_retried() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.next = Some(b"broken".to_vec());
    let exe = host.exe.clone().unwrap();
    fs::create_dir_all(exe.with_file_name("cloudflared.exe.gp-new").join("x")).unwrap();
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    assert_eq!(host.exe_bytes(), b"broken");
    fs::remove_dir_all(exe.with_file_name("cloudflared.exe.gp-new")).unwrap();
    host.now += RETRY_MS;
    host.calls.borrow_mut().clear();
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::RolledBack {
            from: "2026.1.0".to_string(),
            to: String::new(),
            why: "retry",
        }
    );
    assert_eq!(host.calls(), ["stop", "start"]);
    assert_eq!(host.exe_bytes(), b"v1");
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"]);
    // 사람이 그 사이 다른 판을 깔았으면(앞 번의 새 판이 아니면) 되돌리지 않고 여느 때처럼 해요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    let exe = host.exe.clone().unwrap();
    fs::create_dir_all(exe.with_file_name("cloudflared.exe.gp-new").join("x")).unwrap();
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    fs::remove_dir_all(exe.with_file_name("cloudflared.exe.gp-new")).unwrap();
    fs::write(&exe, b"v1").unwrap();
    host.probe = Some(true);
    host.now += RETRY_MS;
    host.calls.borrow_mut().clear();
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::Updated {
            from: "2026.1.0".to_string(),
            to: "2026.2.0".to_string(),
        }
    );
    assert_eq!(host.calls(), ["update", "stop", "start", "probe"]);
}

/// 4차 점검 B4-fetch-2: 되돌림이 실패한 다음 날 판을 잠깐 못 읽거나(백신이 exe를 잡아 `--version`이 끝나지 않음)
/// 서비스를 잠깐 못 찾아도 되돌림 기록(실패·rollback)을 덮지 않아요. 그다음 날에도 옛 판 사본이 남아 다시 되돌려 봐요
/// (전에는 기록이 덮여 그다음 날 옛 판 사본을 지우고 '이미 새 판'으로 28일 동안 보지 않았어요).
#[test]
fn rollback_left_kept_when_version_unreadable_or_service_missing() {
    let back = CfResult::RolledBack {
        from: "2026.1.0".to_string(),
        to: "2026.2.0".to_string(),
        why: "retry",
    };
    // ① 다음 날 판을 못 읽어요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    let exe = host.exe.clone().unwrap();
    let held = exe.with_file_name("cloudflared.exe.gp-new");
    fs::create_dir_all(held.join("x")).unwrap();
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    fs::write(&exe, b"busy").unwrap();
    host.now += RETRY_MS;
    host.calls.borrow_mut().clear();
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    assert_eq!(host.calls(), ["stop", "start"]);
    assert_eq!(state(&w)["result"], json!("failed"));
    assert_eq!(state(&w)["why"], json!("rollback"));
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"]);
    // 그다음 날 판이 읽히고 막던 것이 풀리면 옛 판으로 되돌려요(옛 판 사본이 남아 있어요).
    fs::write(&exe, b"v2").unwrap();
    fs::remove_dir_all(&held).unwrap();
    host.now += RETRY_MS;
    host.calls.borrow_mut().clear();
    assert_eq!(run(&host, &d, &w, false), back);
    assert_eq!(host.calls(), ["stop", "start"]);
    assert_eq!(host.exe_bytes(), b"v1");
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"]);
    // ② 다음 날 서비스를 못 찾아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    let exe = host.exe.clone().unwrap();
    let held = exe.with_file_name("cloudflared.exe.gp-new");
    fs::create_dir_all(held.join("x")).unwrap();
    assert_eq!(run(&host, &d, &w, false), CfResult::Failed("rollback"));
    host.exe = None;
    host.now += RETRY_MS;
    host.calls.borrow_mut().clear();
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("missing"));
    assert!(host.calls().is_empty());
    assert_eq!(state(&w)["result"], json!("failed"));
    assert_eq!(state(&w)["why"], json!("rollback"));
    // 그다음 날 서비스가 다시 보이면 '때가 아님'이 아니라 되돌림을 다시 해 봐요.
    host.exe = Some(exe);
    fs::remove_dir_all(&held).unwrap();
    host.now += RETRY_MS;
    assert_eq!(run(&host, &d, &w, false), back);
    assert_eq!(host.calls(), ["stop", "start"]);
    assert_eq!(host.exe_bytes(), b"v1");
    assert_eq!(copies(&w), ["cloudflared-2026.1.0.exe"]);
}

/// `dir` 아래의 파일(폴더 빼고) 모두.
fn files_under(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(list) = fs::read_dir(dir) else {
        return out;
    };
    for entry in list.flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.extend(files_under(&path));
        } else {
            out.push(path);
        }
    }
    out
}

#[test]
fn cf_rollback_copy_outside_data_dir() {
    // 마지막 검토 I1: 서비스 계정이 고칠 수 있는 D에 SYSTEM 작업의 되돌림 사본·로그·상태 파일을 두지 않아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    assert_eq!(
        run(&host, &d, &w, false),
        CfResult::RolledBack {
            from: "2026.1.0".to_string(),
            to: "2026.2.0".to_string(),
            why: "probe",
        }
    );
    let made = files_under(tmp.path());
    let name_of = |p: &PathBuf| p.file_name().unwrap().to_string_lossy().to_string();
    let copy = made
        .iter()
        .find(|p| name_of(p) == "cloudflared-2026.1.0.exe")
        .expect("되돌림 사본");
    assert!(copy.starts_with(&w), "{}", copy.display());
    assert!(!copy.starts_with(&d), "{}", copy.display());
    let log = made
        .iter()
        .find(|p| name_of(p).starts_with("cfupdate-") && name_of(p).ends_with(".log"))
        .expect("cfupdate 로그");
    assert!(log.starts_with(&w), "{}", log.display());
    assert!(!log.starts_with(&d), "{}", log.display());
    assert_eq!(state(&w)["result"], json!("rolled_back"));
    assert!(
        files_under(&d).is_empty(),
        "D에 남긴 것: {:?}",
        files_under(&d)
    );
}

#[test]
fn cf_work_logs_pruned() {
    // 로그가 D 밖으로 옮겨 가서 서버의 정리가 닿지 않아요: 작업이 스스로 30일 넘은 것을 지워요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    fs::create_dir_all(w.join("logs")).unwrap();
    let old = w.join("logs").join("cfupdate-20261001.log");
    let new = w.join("logs").join("cfupdate-20261204.log");
    fs::write(&old, b"x\n").unwrap();
    fs::write(&new, b"x\n").unwrap();
    let mut host = FakeHost::new(tmp.path());
    host.now = KST_1205 + 10 * HOUR;
    assert_eq!(run(&host, &d, &w, false), CfResult::Skipped("busy"));
    assert!(!old.exists(), "30일 넘은 로그");
    assert!(new.exists());
}

/// 유닉스 심볼릭 링크로 '다른 곳을 가리키는 자리'(윈도우의 정션·심볼릭 링크)를 만들어요.
#[cfg(unix)]
#[test]
fn cf_refuses_reparse_points() {
    use goodphone_server::cfupdate::remove_probe_request;
    use std::os::unix::fs::symlink;
    let victim_file = |dir: &Path| {
        let v = dir.join("victim");
        fs::write(&v, b"keep").unwrap();
        v
    };
    // ① 작업 폴더(W)나 그 안의 logs·cloudflared가 다른 곳을 가리키면 아무것도 하지 않아요.
    for sub in [None, Some("logs"), Some("cloudflared")] {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path().join("D");
        let w = work(tmp.path());
        let elsewhere = tmp.path().join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        let link = match sub {
            None => w.clone(),
            Some(sub) => w.join(sub),
        };
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        symlink(&elsewhere, &link).unwrap();
        let host = FakeHost::new(tmp.path());
        assert_eq!(
            run(&host, &d, &w, true),
            CfResult::Failed("reparse"),
            "{sub:?}"
        );
        assert!(host.calls().is_empty(), "{sub:?}: {:?}", host.calls());
        assert!(files_under(&elsewhere).is_empty(), "{sub:?}");
        assert_eq!(host.exe_bytes(), b"v1");
    }
    // ② 사본의 임시 이름이 다른 파일을 가리켜도 따라가 쓰지 않아요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let victim = victim_file(tmp.path());
    fs::create_dir_all(w.join("cloudflared")).unwrap();
    symlink(
        &victim,
        w.join("cloudflared").join("cloudflared-2026.1.0.exe.tmp"),
    )
    .unwrap();
    let host = FakeHost::new(tmp.path());
    assert_eq!(run(&host, &d, &w, true), CfResult::Failed("copy"));
    assert_eq!(fs::read(&victim).unwrap(), b"keep");
    assert!(host.calls().is_empty());
    // ③ 상태 파일의 임시 이름이 다른 파일을 가리켜도.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let victim = victim_file(tmp.path());
    fs::create_dir_all(&w).unwrap();
    symlink(&victim, w.join("cloudflared-update.tmp")).unwrap();
    let mut host = FakeHost::new(tmp.path());
    host.next = None;
    assert_eq!(
        run(&host, &d, &w, true),
        CfResult::Current("2026.1.0".to_string())
    );
    assert_eq!(fs::read(&victim).unwrap(), b"keep");
    // ④ 되돌릴 때 연결 프로그램 폴더의 임시 이름이 다른 파일을 가리켜도.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    let w = work(tmp.path());
    let victim = victim_file(tmp.path());
    let mut host = FakeHost::new(tmp.path());
    host.probe = Some(false);
    symlink(
        &victim,
        tmp.path().join("cf").join("cloudflared.exe.gp-new"),
    )
    .unwrap();
    assert_eq!(run(&host, &d, &w, true), CfResult::Failed("rollback"));
    assert_eq!(fs::read(&victim).unwrap(), b"keep");
    // ⑤ D가 다른 곳을 가리키면 probe 요청을 쓰지도 지우지도 않아요.
    let tmp = tempfile::tempdir().unwrap();
    let elsewhere = tmp.path().join("elsewhere");
    fs::create_dir_all(&elsewhere).unwrap();
    let d = tmp.path().join("D");
    symlink(&elsewhere, &d).unwrap();
    assert!(write_probe_request(&d, QUIET).is_err());
    assert!(!elsewhere.join(PROBE_REQUEST).exists());
    fs::write(elsewhere.join(PROBE_REQUEST), b"{}").unwrap();
    assert!(remove_probe_request(&d).is_err());
    assert!(elsewhere.join(PROBE_REQUEST).exists(), "지우지 않아요");
    // ⑥ D 안의 요청 임시 이름이 다른 파일을 가리켜도.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    fs::create_dir_all(&d).unwrap();
    let victim = victim_file(tmp.path());
    symlink(&victim, d.join("cloudflared-probe-request.tmp")).unwrap();
    assert!(write_probe_request(&d, QUIET).is_err());
    assert_eq!(fs::read(&victim).unwrap(), b"keep");
    // 보통 폴더면 돼요.
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().join("D");
    write_probe_request(&d, QUIET).expect("요청");
    remove_probe_request(&d).expect("지우기");
    assert!(!d.join(PROBE_REQUEST).exists());
    remove_probe_request(&d).expect("없어도 돼요");
}

fn quiet_server() -> TestServer {
    TestServer::start_with(Opts {
        now_ms: QUIET,
        jobs: false,
        ..Opts::default()
    })
}

#[test]
fn probe_request_answered_by_tick() {
    let ts = quiet_server();
    ops::mark_setup_done(&ts.state.cfg, ts.state.clock.now_ms()).expect("설치 끝");
    ts.run(ts.state.door.hello(Some("https://inv.example.com")))
        .expect("hello");
    let d = ts.state.cfg.data_dir.clone();
    let epoch = ts.state.settings.epoch();
    ts.door.set_probe(true, 200, Some(&epoch));
    let now = ts.state.clock.pc_now_ms();
    write_probe_request(&d, now).expect("요청");
    assert!(ts.tick().contains(&"cf_probe"));
    assert_eq!(read_probe_result(&d, now), Some(true));
    assert!(!d.join(PROBE_REQUEST).exists(), "요청은 지워요");
    let r: Value =
        serde_json::from_str(&fs::read_to_string(d.join(PROBE_RESULT)).unwrap()).expect("JSON");
    assert_eq!(r["v"], json!(1));
    assert_eq!(r["request_at"], json!(now));
    assert_eq!(r["reachable"], json!(true));
    assert_eq!(r["ours"], json!(true));
    assert_eq!(r["http"], json!(200));
    // 다른 요청의 답은 쓰지 않아요.
    assert_eq!(read_probe_result(&d, now + 1), None);
    // 다른 서버가 답해요.
    ts.door.set_probe(true, 200, Some("other"));
    let now = now + 1000;
    write_probe_request(&d, now).expect("요청");
    assert!(ts.tick().contains(&"cf_probe"));
    assert_eq!(read_probe_result(&d, now), Some(false));
    // 밖에서 안 닿아요.
    ts.door.set_probe(false, 502, None);
    let now = now + 1000;
    write_probe_request(&d, now).expect("요청");
    ts.tick();
    assert_eq!(read_probe_result(&d, now), Some(false));
    // 11분 된 요청은 부르지 않고 지워요.
    let probes = ts.door.count("probe");
    let old = ts.state.clock.pc_now_ms() - 11 * MIN;
    write_probe_request(&d, old).expect("요청");
    assert!(!ts.tick().contains(&"cf_probe"));
    assert_eq!(ts.door.count("probe"), probes);
    assert!(!d.join(PROBE_REQUEST).exists());
    assert_eq!(read_probe_result(&d, old), None);
    // 깨진 요청도 지워요.
    fs::write(d.join(PROBE_REQUEST), "{").unwrap();
    assert!(!ts.tick().contains(&"cf_probe"));
    assert!(!d.join(PROBE_REQUEST).exists());
}

#[test]
fn cfupdate_logs_pruned() {
    let tmp = tempfile::tempdir().unwrap();
    let logs = tmp.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    let old = logs.join("cfupdate-20261001.log");
    let new = logs.join("cfupdate-20261204.log");
    fs::write(&old, b"x\n").unwrap();
    fs::write(&new, b"x\n").unwrap();
    runlog::prune_logs(tmp.path(), KST_1205 + 12 * HOUR).expect("정리");
    assert!(!old.exists());
    assert!(new.exists());
}

#[test]
fn fake_cloudflared_tail() {
    let base = b"MZ-fake-exe-bytes".to_vec();
    let a = fake_cloudflared_bytes(&base, "2026.1.0", true);
    assert_eq!(a.len(), base.len() + 64);
    assert!(a.starts_with(&base));
    let tail = String::from_utf8(a[a.len() - 64..].to_vec()).unwrap();
    assert_eq!(tail.trim_end(), "GPFAKECF:2026.1.0:ok");
    let b = fake_cloudflared_bytes(&a, "2026.2.0", false);
    assert_eq!(b.len(), a.len(), "꼬리를 바꿔요");
    let tail = String::from_utf8(b[b.len() - 64..].to_vec()).unwrap();
    assert_eq!(tail.trim_end(), "GPFAKECF:2026.2.0:broken");
}

#[cfg(not(windows))]
#[test]
fn command_off_windows() {
    let tmp = tempfile::tempdir().unwrap();
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("cloudflared-update")
        .arg("--data-dir")
        .arg(tmp.path())
        .stdin(std::process::Stdio::null())
        .output()
        .expect("cloudflared-update");
    assert_eq!(out.status.code(), Some(2));
}
