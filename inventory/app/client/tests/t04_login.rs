//! Task 4: AppCore · 로그인 · 승인 대기 · me · 로그아웃 · 앱 열기 · CI.
mod support;

use goodphone_client::http::{Key, Timeouts};
use goodphone_client::ids::is_uuid_v4;
use goodphone_client::session::{hello_ok, kst_date, kst_md_hm, version_le, AppCore, LoginOutcome};
use goodphone_client::{build_domain, BUILD_URL};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use support::kit::{kit_app, Kit, T0};
use support::stub::{Reply, Stub, TestClock};
use support::TempDir;

const B: &str = "0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11";
const EPOCH: &str = "5f3a9c0e1b2d4f6a8c7e9d0b1a2f3c4d";

fn stub_app(stub: &Stub, dir: &std::path::Path) -> AppCore {
    AppCore::open(dir, Some(&stub.base()), Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap()
}

fn hello_json() -> Value {
    json!({"server_version":"0.1.0","min_app_version":"0.1.0","now":T0,"epoch":EPOCH})
}

fn me_json(scope: &str, batch_id: Option<&str>) -> Value {
    json!({"person":null,"device":{"device_id":3,"shared":true},
           "session":{"scope":scope,"batch_id":batch_id,"expires_at":T0 + 86_400_000,"register_until_at":null},
           "work":null,"default_place_id":null})
}

#[test]
fn first_login_is_my_phone() {
    let mut kit = Kit::start(&[]);
    kit.cmd("door clock_in 김시험 2026-12-04 창동");
    let t = TempDir::new();
    let (core, _c) = kit_app(&kit, t.path());
    let me = match core.login("김시험", "0420", None) {
        Ok(LoginOutcome::Ok(me)) => me,
        _ => panic!("로그인이 안 됐어요"),
    };
    let p = me.person.as_ref().unwrap();
    assert_eq!(p.display, "다산 김시험 · 창동");
    assert_eq!(me.session.scope, "device");
    assert!(core.store().keys().device.unwrap().starts_with("gp1_"));
    let again = core.me().ok().expect("me");
    assert_eq!(again.person.unwrap().name, "김시험");
    assert!(core.store().local().work_day.is_some());
}

#[test]
fn name_is_cleaned_but_pin_is_not() {
    let s = Stub::start(vec![Reply::json(401, json!({"error":{"code":"bad_credentials","message":"x"}}))]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    assert!(core.login(" 김 시험\n", " 0420", None).is_err());
    let body = s.seen()[0].json();
    assert_eq!(body["name"], "김 시험");
    assert_eq!(body["pin"], " 0420");
    assert!(is_uuid_v4(body["install_id"].as_str().unwrap()));
    assert_eq!(body["batch_id"], Value::Null);
    assert_eq!(s.seen()[0].path, "/api/v1/login");

    let t2 = TempDir::new();
    let empty = stub_app(&s, t2.path());
    assert_eq!(empty.login(" \n", "0420", None).err().unwrap().code, "bad_request");
    assert_eq!(s.seen().len(), 1, "빈 이름은 서버에 보내지 않아요");

    let kit = Kit::start(&[]);
    let t3 = TempDir::new();
    let (core, _c) = kit_app(&kit, t3.path());
    let e = core.login("김시험", "0421", None).err().expect("틀린 비밀번호");
    assert_eq!(e.code, "bad_credentials");
    assert!(!e.message.is_empty());
}

#[test]
fn second_phone_waits_for_approval() {
    let mut kit = Kit::start(&[]);
    let (t1, t2) = (TempDir::new(), TempDir::new());
    let (first, _c1) = kit_app(&kit, t1.path());
    assert!(matches!(first.login("김시험", "0420", None), Ok(LoginOutcome::Ok(_))));
    let (second, _c2) = kit_app(&kit, t2.path());
    match second.login("김시험", "0420", None) {
        Ok(LoginOutcome::Pending { message }) => assert_eq!(message, "관리자 승인을 기다리고 있어요"),
        _ => panic!("승인 대기여야 해요"),
    }
    assert!(second.store().keys().wait.unwrap().starts_with("gw1_"));
    assert!(matches!(second.login_wait(), Ok(LoginOutcome::Pending { .. })));
    let id = kit.device_id(&second.store().install_id().unwrap());
    kit.cmd(&format!("device approve {id}"));
    match second.login_wait() {
        Ok(LoginOutcome::Ok(me)) => assert_eq!(me.person.unwrap().name, "김시험"),
        _ => panic!("승인 뒤에는 로그인돼야 해요"),
    }
    let keys = second.store().keys();
    assert!(keys.device.is_some());
    assert!(keys.wait.is_none());
}

#[test]
fn locked_login_shows_wait_time() {
    let kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = kit_app(&kit, t.path());
    for _ in 0..5 {
        assert_eq!(core.login("김시험", "9999", None).err().unwrap().code, "bad_credentials");
    }
    let e = core.login("김시험", "9999", None).err().unwrap();
    assert_eq!(e.code, "login_locked");
    assert!(matches!(e.retry_after_s, Some(1..=600)), "{:?}", e.retry_after_s);
}

#[test]
fn slow_login_waits_and_never_retries() {
    let t = Timeouts { request: Duration::from_secs(1), login: Duration::from_secs(3), ..Timeouts::default() };
    let ok = json!({"status":"ok","token":"gp1_slow","me":me_json("device", None)});
    let s = Stub::start(vec![Reply::json(200, ok).delay_ms(2_000)]);
    let d = TempDir::new();
    let core = AppCore::open(d.path(), Some(&s.base()), t, Arc::new(TestClock::at(T0))).unwrap();
    assert!(matches!(core.login("김시험", "0420", None), Ok(LoginOutcome::Ok(_))));
    assert_eq!(s.seen().len(), 1);

    let s = Stub::start(vec![Reply::json(200, json!({"status":"ok"})).delay_ms(4_000)]);
    let d = TempDir::new();
    let core = AppCore::open(d.path(), Some(&s.base()), t, Arc::new(TestClock::at(T0))).unwrap();
    assert_eq!(core.login("김시험", "0420", None).err().unwrap().code, "offline");
    std::thread::sleep(Duration::from_millis(1_500));
    assert_eq!(s.seen().len(), 1, "로그인은 저절로 다시 보내지 않아요");
    assert_eq!(core.calls("POST"), 1);
}

#[test]
fn me_without_home_store() {
    let mut kit = Kit::start(&[]);
    kit.cmd("door person 소속없음 8642 -");
    kit.cmd("door clock_in 소속없음 2026-12-04 창동");
    let t = TempDir::new();
    let (core, _c) = kit_app(&kit, t.path());
    let me = match core.login("소속없음", "8642", None) {
        Ok(LoginOutcome::Ok(me)) => me,
        _ => panic!("로그인"),
    };
    let p = me.person.unwrap();
    assert_eq!(p.home_store, None);
    assert_eq!(p.display, "소속없음 · 창동");

    let mut kit = Kit::start(&[]);
    kit.cmd("door person 소속없음 8642 -");
    let t = TempDir::new();
    let (core, _c) = kit_app(&kit, t.path());
    let me = match core.login("소속없음", "8642", None) {
        Ok(LoginOutcome::Ok(me)) => me,
        _ => panic!("로그인"),
    };
    let w = me.work.unwrap();
    assert_eq!(w.working, Some(false));
    assert_eq!(w.place_id, None);
}

#[test]
fn version_and_hello_shape() {
    assert!(version_le("0.1.0", "0.1.0"));
    assert!(version_le("0.0.15", "0.1.0"));
    assert!(!version_le("0.2.0", "0.1.0"));
    assert!(!version_le("0.1", "0.1.0"));
    let good = hello_json();
    assert!(hello_ok(good.as_object().unwrap()));
    let mut short = good.clone();
    short["epoch"] = json!(&EPOCH[1..]);
    assert!(!hello_ok(short.as_object().unwrap()));
    let mut upper = good.clone();
    upper["epoch"] = json!(EPOCH.to_uppercase());
    assert!(!hello_ok(upper.as_object().unwrap()));
    let mut text_now = good.clone();
    text_now["now"] = json!("1796360703000");
    assert!(!hello_ok(text_now.as_object().unwrap()));
    assert_eq!(kst_date(T0), "2026-12-04");
    assert_eq!(kst_md_hm(T0), "12/4 14:05");
    assert_eq!(kst_date(T0 + 10 * 3_600_000), "2026-12-05");
}

#[test]
fn app_opened_asks_hello_then_me() {
    let s = Stub::start(vec![Reply::json(200, hello_json())]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    core.app_opened();
    let seen = s.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!((seen[0].method.as_str(), seen[0].path.as_str()), ("GET", "/api/v1/hello"));
    assert_eq!(seen[0].header("authorization"), None);

    let s = Stub::start(vec![Reply::json(200, hello_json()), Reply::json(200, me_json("device", None)).epoch(EPOCH).now(T0)]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    core.store().update_keys(|k| k.device = Some("gp1_dev".into())).unwrap();
    core.store().update_local(|l| l.update_needed = Some("0.2.0".into())).unwrap();
    core.app_opened();
    let seen = s.seen();
    assert_eq!(seen.len(), 2);
    assert_eq!(seen[1].path, "/api/v1/me");
    assert_eq!(seen[1].header("authorization"), Some("Bearer gp1_dev"));
    assert!(core.store().local().me.is_some());
    assert_eq!(core.store().local().update_needed, None);

    let s = Stub::start(vec![Reply::json(200, hello_json()), Reply::json(200, me_json("batch", Some(B)))]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    core.store().update_keys(|k| {
        k.batch.insert(B.into(), "gp1_batch".into());
    })
    .unwrap();
    core.store().update_local(|l| {
        l.batch_me.insert(B.into(), json!({"old":true}));
    })
    .unwrap();
    core.app_opened();
    let seen = s.seen();
    assert_eq!(seen.len(), 2);
    assert_eq!(seen[1].header("authorization"), Some("Bearer gp1_batch"));
    assert_eq!(core.store().local().batch_me[B]["session"]["scope"], "batch");
    assert!(core.store().local().me.is_none());
}

#[test]
fn stored_address_outside_domain_is_reset() {
    let t = TempDir::new();
    {
        let core = AppCore::open(t.path(), None, Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap();
        core.store().update_local(|l| l.base_url = Some("https://inv.other.test".into())).unwrap();
        core.store().update_keys(|k| k.device = Some("gp1_keep".into())).unwrap();
        core.store().write(&format!("outbox/{B}.json"), &json!({"batch_id":B,"state":"Sending"})).unwrap();
    }
    let id = goodphone_client::store::Store::open(t.path()).unwrap().install_id().unwrap();
    let core = AppCore::open(t.path(), None, Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap();
    assert_eq!(core.base(), BUILD_URL);
    assert_eq!(core.store().local().base_url, None);
    assert_eq!(core.store().keys().device.as_deref(), Some("gp1_keep"));
    assert_eq!(core.store().names("outbox"), vec![B.to_string()]);
    assert_eq!(core.store().install_id().unwrap(), id);

    let mine = format!("https://inv2.{}", build_domain());
    core.store().update_local(|l| l.base_url = Some(mine.clone())).unwrap();
    let core = AppCore::open(t.path(), None, Timeouts::default(), Arc::new(TestClock::at(T0))).unwrap();
    assert_eq!(core.base(), mine);
    assert_eq!(core.store().local().base_url, Some(mine));
}

#[test]
fn logout_blocked_while_outbox_has_batches() {
    let s = Stub::start(vec![Reply::json(200, json!({}))]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    let id = core.store().install_id().unwrap();
    core.store().update_keys(|k| k.device = Some("gp1_dev".into())).unwrap();
    core.store().write(&format!("outbox/{B}.json"), &json!({"batch_id":B,"state":"Sending"})).unwrap();
    core.store().write("outbox/r.json", &json!({"batch_id":"r","state":"Received"})).unwrap();
    for confirms in [0, 1] {
        let e = core.logout(confirms).err().expect("막혀야 해요");
        assert_eq!(e.unsent, 1);
        assert_eq!(e.unreadable, 0);
        assert_eq!(e.message, "아직 안 보낸 입고 1건이 있어요");
        assert!(core.store().keys().device.is_some());
    }
    assert!(s.seen().is_empty());
    core.logout(2).unwrap();
    assert!(!t.path().join(format!("outbox/{B}.json")).exists());
    assert!(t.path().join("outbox/r.json").exists(), "영수증은 남겨요");
    assert_eq!(core.store().keys().device, None);
    assert_eq!(core.store().install_id().unwrap(), id);
    assert_eq!(s.seen()[0].path, "/api/v1/logout");
    assert_eq!(s.seen()[0].header("authorization"), Some("Bearer gp1_dev"));
}

#[test]
fn wrong_shape_item_blocks_logout() {
    let s = Stub::start(vec![Reply::json(200, json!({}))]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    core.store().update_keys(|k| k.device = Some("gp1_dev".into())).unwrap();
    std::fs::create_dir_all(t.path().join("outbox")).unwrap();
    std::fs::write(t.path().join("outbox/x.json"), b"[1,2]").unwrap();
    std::fs::write(t.path().join("outbox/y.json"), br#"{"state":"Later"}"#).unwrap();
    let e = core.logout(0).err().unwrap();
    assert_eq!((e.unsent, e.unreadable), (0, 2));
    assert_eq!(e.message, "아직 안 보낸 입고 0건이 있어요 · 읽지 못한 입고 2건");
    core.logout(2).unwrap();
    let broken: Vec<String> = std::fs::read_dir(t.path().join("broken"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(broken.len(), 2);
    assert!(broken.iter().any(|n| n.starts_with("x.json.")) && broken.iter().any(|n| n.starts_with("y.json.")));
}

#[test]
fn logout_clears_key_even_if_server_fails() {
    let s = Stub::start(vec![Reply::text(500, "text/html", "<html>oops</html>")]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    core.store()
        .update_keys(|k| {
            k.device = Some("gp1_dev".into());
            k.batch.insert(B.into(), "gp1_b".into());
            k.wait = Some("gw1_w".into());
        })
        .unwrap();
    core.logout(0).unwrap();
    let k = core.store().keys();
    assert_eq!(k.device, None);
    assert!(k.batch.is_empty());
    assert_eq!(k.wait, None);
    assert_eq!(s.seen().len(), 1);
}

#[test]
fn unauthorized_drops_only_that_key() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = kit_app(&kit, t.path());
    assert!(matches!(core.login("김시험", "0420", None), Ok(LoginOutcome::Ok(_))));
    core.store()
        .update_keys(|k| {
            k.batch.insert(B.into(), "gp1_other".into());
        })
        .unwrap();
    let id = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device release {id}"));
    assert_eq!(core.me().err().unwrap().code, "unauthorized");
    let keys = core.store().keys();
    assert_eq!(keys.device, None);
    assert_eq!(keys.batch.get(B).map(String::as_str), Some("gp1_other"));
    let _ = Key("x".into());
}

#[test]
fn ci_workflow_runs_client_tests() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.github/workflows/inventory-server.yml");
    let text = std::fs::read_to_string(path).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    for want in [
        "cargo test -p goodphone-client --locked",
        "--example testkit_server",
        "'inventory/app/client/**'",
        "'inventory/Cargo.lock'",
        "runs-on: ubuntu-latest",
    ] {
        assert!(text.contains(want), "{want}");
    }
    assert!(lines.contains(&"    branches: [ccr-880a1e86-rwmdpf]"));
    assert!(lines.contains(&"  workflow_dispatch:"));
    for l in &lines {
        let t = l.trim_start();
        for bad in ["tags:", "tags-ignore:", "release:", "branches-ignore:", "pull_request", "schedule:"] {
            assert!(!t.starts_with(bad), "{l}");
        }
    }
}

// ---- 최종 검토 I2: 화면이 승인 기다림을 알 수 있어요(앱을 다시 켜도) ----

#[test]
fn status_waiting_follows_the_wait_ticket() {
    let pending = || Reply::json(200, json!({"status":"pending","wait_ticket":"gw1_test","message":"관리자 승인을 기다리고 있어요"}));
    let s = Stub::start(vec![pending()]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    assert_eq!(core.status()["waiting"], false);
    assert!(matches!(core.login("김시험", "0420", None), Ok(LoginOutcome::Pending { .. })));
    assert_eq!(core.status()["waiting"], true);
    assert_eq!(core.status()["signed_in"], false);
    // 앱을 다시 켜도 기다리는 중이에요.
    drop(core);
    let core = stub_app(&s, t.path());
    assert_eq!(core.status()["waiting"], true);
    s.push(Reply::json(200, json!({"status":"ok","token":"gp1_dev","me":me_json("device", None)})));
    assert!(matches!(core.login_wait(), Ok(LoginOutcome::Ok(_))));
    assert_eq!(core.status()["waiting"], false);
    assert_eq!(core.status()["signed_in"], true);

    s.push(pending());
    assert!(matches!(core.login("김시험", "0420", None), Ok(LoginOutcome::Pending { .. })));
    assert_eq!(core.status()["waiting"], true);
    s.push(Reply::json(200, json!({})));
    core.logout(0).unwrap();
    assert_eq!(core.status()["waiting"], false);
}

// ---- 최종 검토 M1: 폰이 꽉 차도(쓰기 실패) 앱이 열려요 ----

#[test]
fn open_survives_unwritable_folder() {
    use std::os::unix::fs::PermissionsExt;
    let t = TempDir::new();
    let app = t.path().join("app");
    std::fs::create_dir_all(&app).unwrap();
    // 우리 도메인 밖 주소가 저장돼 있으면 열 때 지우려고 써요(그 쓰기도 실패해요).
    std::fs::write(app.join("local.json"), json!({"base_url":"https://inv.other.test"}).to_string()).unwrap();
    std::fs::set_permissions(&app, std::fs::Permissions::from_mode(0o555)).unwrap();
    let dir = if std::fs::write(app.join("probe"), b"x").is_err() {
        app.clone()
    } else {
        println!("알림: root라서 읽기 전용(0555) 폴더에도 써져요. 부모가 보통 파일인 경로로 쓰기를 막아요");
        let _ = std::fs::remove_file(app.join("probe"));
        let file = t.path().join("file");
        std::fs::write(&file, b"x").unwrap();
        file.join("app")
    };
    // 폴더 권한은 로그인까지 다 본 뒤에 되돌려요(먼저 되돌리면 root가 아닐 때 설치 번호가 적혀 버려요).
    let opened = AppCore::open(&dir, None, Timeouts::default(), Arc::new(TestClock::at(T0)));
    let seen = opened.map(|core| {
        let base = core.base();
        let login = core.login("김시험", "0420", None).map(|_| ()).map_err(|e| e.code);
        (base, login, core.calls("POST"))
    });
    std::fs::set_permissions(&app, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (base, login, posts) = seen.expect("쓰지 못해도 열려요");
    assert_eq!(base, BUILD_URL);
    match login {
        Err(code) => assert_eq!(code, "storage"),
        Ok(()) => panic!("설치 번호를 적지 못하면 로그인하지 않아요"),
    }
    assert_eq!(posts, 0, "설치 번호를 적지 못하면 서버에 보내지 않아요");
}

// ---- 화면 U4 Task 2: 공용 폰의 최근 이름(이 폰에서 로그인에 성공한 이름 5개) ----

#[test]
fn recent_names_only_after_shared_login_success() {
    let ok_batch = |b: &str| Reply::json(200, json!({"status":"ok","token":"gp1_b","me":me_json("batch", Some(b))}));
    let bad = || Reply::json(401, json!({"error":{"code":"bad_credentials","message":"x"}}));
    let s = Stub::start(vec![ok_batch(B), ok_batch(B), ok_batch(B), bad()]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    assert_eq!(core.status()["recent_names"], json!([]));
    for name in ["가시험", "나시험", "가시험"] {
        assert!(matches!(core.login(name, "0420", Some(B)), Ok(LoginOutcome::Ok(_))));
    }
    assert_eq!(core.status()["recent_names"], json!(["가시험", "나시험"]));
    assert!(core.login("다시험", "9999", Some(B)).is_err(), "틀린 비밀번호");
    assert_eq!(core.status()["recent_names"], json!(["가시험", "나시험"]));
    // 기기 로그인(묶음 없음)은 최근 이름에 넣지 않아요.
    s.push(Reply::json(200, json!({"status":"ok","token":"gp1_dev","me":me_json("device", None)})));
    assert!(matches!(core.login("라시험", "0420", None), Ok(LoginOutcome::Ok(_))));
    assert_eq!(core.status()["recent_names"], json!(["가시험", "나시험"]));
    for name in ["마시험", "바시험", "사시험", "아시험"] {
        s.push(ok_batch(B));
        assert!(matches!(core.login(name, "0420", Some(B)), Ok(LoginOutcome::Ok(_))));
    }
    assert_eq!(core.status()["recent_names"], json!(["아시험", "사시험", "바시험", "마시험", "가시험"]));
}

/// 폰 앱 최근 앱 목록 화면 가리기(사장님 요청 2026-12-19): `hello`의 `hide_recents`가 참이면 켜고, 거짓이거나 없으면
/// 꺼요. `hello`가 안 되거나 모양이 틀리면 마지막 값을 그대로 쓰고, 앱을 다시 열어도(새 AppCore) 그 값이 남아요.
#[test]
fn hide_recents_follows_hello() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let core = stub_app(&s, t.path());
    assert!(!core.hide_recents(), "처음엔 꺼짐");
    let mut on = hello_json();
    on["hide_recents"] = json!(true);
    s.push(Reply::json(200, on.clone()));
    core.app_opened();
    assert!(core.hide_recents());
    s.push(Reply::json(503, json!({"error":{"code":"busy","message":"x"}})));
    core.app_opened();
    assert!(core.hide_recents(), "hello가 안 되면 마지막 값 그대로");
    let mut bad = on.clone();
    bad["epoch"] = json!("x");
    s.push(Reply::json(200, bad));
    core.app_opened();
    assert!(core.hide_recents(), "모양이 틀린 hello는 보지 않아요");
    drop(core);
    let core = stub_app(&s, t.path());
    assert!(core.hide_recents(), "다시 열어도 마지막 값");
    for v in [json!(false), json!("true"), json!(1)] {
        s.push(Reply::json(200, on.clone()));
        core.app_opened();
        assert!(core.hide_recents());
        let mut off = hello_json();
        off["hide_recents"] = v.clone();
        s.push(Reply::json(200, off));
        core.app_opened();
        assert!(!core.hide_recents(), "{v}");
    }
    s.push(Reply::json(200, on));
    core.app_opened();
    s.push(Reply::json(200, hello_json()));
    core.app_opened();
    assert!(!core.hide_recents(), "옛 서버(칸 없음)면 꺼짐");
}
