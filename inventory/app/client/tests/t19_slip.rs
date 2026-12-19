//! 판매 ② 계획 D Task 1: 접수 서버 부르기(약속 2장). 접수는 보내기 대기열에 넣지 않고 폰에 아무것도 쓰지 않아요.
//! 손님 값은 모두 지어낸 것이에요(`홍시험`, `010-0000-0000`, `900101-1000000`).
mod support;

use goodphone_client::slip::SlipErr;
use serde_json::{json, Value};
use std::path::Path;
use support::app::{kit_app_login, logged_in, stub_core};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
use support::TempDir;

/// 서버·화면이 함께 읽는 검사 정답 파일의 바른 몸(새 `req`, 일련번호만 바꿔요).
fn body(req: &str, serial: &str) -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = all["base"].clone();
    b["req"] = json!(req);
    b["deal"]["serial"] = json!(serial);
    b
}

const REQ1: &str = "7d0c2a8e-5b1f-4c3d-9e6a-1f2b3c4d5e61";
const REQ2: &str = "7d0c2a8e-5b1f-4c3d-9e6a-1f2b3c4d5e62";

/// 접수 시험 세상(가짜 장부·대리점·판매루트)에 김시험이 창동에 출근해 로그인한 앱.
fn kim(kit: &mut Kit, dir: &Path) -> goodphone_client::session::AppCore {
    kit.cmd("seed slips_demo");
    logged_in(kit, dir, "김시험", "0420", true).0
}

fn code(e: &SlipErr) -> &str {
    e.code.as_str()
}

/// 폴더 안 모든 파일의 바이트에 `needle`이 있는지.
fn any_file_has(dir: &Path, needle: &[u8]) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else { return false };
    rd.flatten().any(|e| {
        let p = e.path();
        if p.is_dir() {
            any_file_has(&p, needle)
        } else {
            std::fs::read(&p).map(|b| b.windows(needle.len()).any(|w| w == needle)).unwrap_or(false)
        }
    })
}

#[test]
fn post_then_mine() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = kim(&mut kit, t.path());
    let v = core.post_slip(&body(REQ1, "1234567")).unwrap();
    let slip = &v["slip"];
    let no = slip["no"].as_str().unwrap().to_string();
    assert!(!no.is_empty());
    assert_eq!(slip["cust"]["name"], "홍시험");
    assert_eq!(slip["seller"], "김시험");
    assert_eq!(slip["store"], "창동");
    let mine = core.slips_mine().unwrap();
    let rows = mine["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["no"], no.as_str());
    // 접수는 폰에 아무 데도 남지 않아요(이름도, 주민번호도)
    assert!(!any_file_has(t.path(), "홍시험".as_bytes()));
    assert!(!any_file_has(t.path(), "900101".as_bytes()));
    assert!(!any_file_has(t.path(), no.as_bytes()));
}

#[test]
fn same_req_twice_same_no() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = kim(&mut kit, t.path());
    let a = core.post_slip(&body(REQ1, "1234567")).unwrap();
    let b = core.post_slip(&body(REQ1, "1234567")).unwrap();
    assert_eq!(a["slip"]["no"], b["slip"]["no"]);
    assert_eq!(kit.cmd("slips count"), "1");
}

#[test]
fn serial_lookup() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = kim(&mut kit, t.path());
    // 창동 재고(시험 세상의 0000777): 내 근무 매장이에요
    let s = core.slip_serial("0000777").unwrap();
    assert_eq!(s["n"], "0000777");
    assert_eq!(s["stock"]["place_name"], "창동");
    assert_eq!(s["stock"]["here"], true);
    assert_eq!(s["dup"], Value::Null);
    // 접수한 일련번호는 빈칸·하이픈을 빼고 찾아요(주소에 빈칸이 들어가도 돼요)
    let no = core.post_slip(&body(REQ1, "1234567")).unwrap()["slip"]["no"].clone();
    let s = core.slip_serial("1234 -567").unwrap();
    assert_eq!(s["n"], "1234567");
    assert_eq!(s["stock"], Value::Null);
    assert_eq!(s["dup"]["no"], no);
    // 모양이 틀리면 서버가 `field: n`
    let e = core.slip_serial("12").unwrap_err();
    assert_eq!((code(&e), e.extra.get("field")), ("bad_request", Some(&json!("n"))));
}

#[test]
fn lists_shape() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = kim(&mut kit, t.path());
    let l = core.slip_lists().unwrap();
    assert_eq!(l["agencies"]["SK"], json!(["AB"]));
    assert_eq!(l["agencies"]["KT"], json!(["CD"]));
    assert_eq!(l["agencies"]["LG"], json!(["EF"]));
    assert_eq!(l["routes"], json!(["기존고객", "지인소개"]));
    assert_eq!(l["as"], Value::Null);
}

#[test]
fn get_other_404() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = kim(&mut kit, t.path());
    let no = core.post_slip(&body(REQ1, "1234567")).unwrap()["slip"]["no"].as_str().unwrap().to_string();
    // 내 것은 처음 입력 기록까지(손님 값 그대로)
    let mine = core.slip_get(&no).unwrap();
    assert_eq!(mine["slip"]["no"], no.as_str());
    assert!(mine["slip"]["first"].as_array().is_some_and(|f| !f.is_empty()));
    // 다른 직원은 못 봐요
    kit.cmd("door person 이시험 1357 다산");
    kit.cmd("door clock_in 이시험 2026-12-04 창동");
    let t2 = TempDir::new();
    let other = kit_app_login(&kit, t2.path(), "이시험", "1357");
    let e = other.slip_get(&no).unwrap_err();
    assert_eq!(code(&e), "not_found");
    // 접수번호 모양이 아니면 서버에 묻지 않아요
    for bad in ["", "../hello", "261204-0001/x", &"1".repeat(40)] {
        let e = core.slip_get(bad).unwrap_err();
        assert_eq!(code(&e), "bad_request", "{bad}");
    }
}

#[test]
fn dup_error_has_no() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = kim(&mut kit, t.path());
    let first = core.post_slip(&body(REQ1, "1234567")).unwrap()["slip"]["no"].clone();
    let e = core.post_slip(&body(REQ2, "1234567")).unwrap_err();
    assert_eq!(code(&e), "slip_dup");
    assert_eq!(e.message, "이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요");
    assert_eq!(e.extra.get("no"), Some(&first));
    assert_eq!(e.extra.get("store"), Some(&json!("창동")));
    assert!(e.extra.get("at").and_then(Value::as_i64).is_some());
    // 화면에 가는 모양: {code, message, no, at, store}
    let shown = serde_json::to_value(&e).unwrap();
    assert_eq!(shown["code"], "slip_dup");
    assert_eq!(shown["no"], first);
    // 칸이 틀린 접수는 `field`를 같이
    let mut b = body(REQ2, "7654321");
    b["cust"]["phone"] = json!("12");
    let e = core.post_slip(&b).unwrap_err();
    assert_eq!(code(&e), "slip_bad");
    assert_eq!(e.extra.get("field"), Some(&json!("cust.phone")));
    assert_eq!(kit.cmd("slips count"), "1");
}

#[test]
fn public_key_is_need_person() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let core = kim(&mut kit, t.path());
    // 개통실이 이 폰을 공용으로 바꾸면 기기 열쇠에 사람이 없어요
    let dev = kit.device_id(&core.store().install_id().unwrap());
    kit.cmd(&format!("device share {dev}"));
    for e in [
        core.slips_mine().unwrap_err(),
        core.slip_lists().unwrap_err(),
        core.post_slip(&body(REQ1, "1234567")).unwrap_err(),
    ] {
        assert_eq!(code(&e), "need_person");
    }
    assert_eq!(kit.cmd("slips count"), "0");
    // 열쇠가 하나도 없으면 서버에 묻지 않고 로그인 안내
    core.store().update_keys(|k| k.device = None).unwrap();
    let e = core.slips_mine().unwrap_err();
    assert_eq!((code(&e), e.message.as_str()), ("unauthorized", "로그인해 주세요"));
}

/// APPSALES-5: 서버 PC가 꺼져 터널이 HTML 오류 쪽(502)을 주면 접수 칸 목록·접수 보내기가 '서버 PC'를 보라고 해요(와이파이 로그인 글이 아니에요).
/// 코드는 `not_json` 그대로라 화면은 같은 req로 [다시 보내기]를 둬요.
#[test]
fn server_pc_down_says_so() {
    let s = Stub::start(vec![
        Reply::text(502, "text/html", "<html>bad gateway</html>"),
        Reply::text(502, "text/html", "<html>bad gateway</html>"),
    ]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    for e in [core.slip_lists().unwrap_err(), core.post_slip(&body(REQ1, "1234567")).unwrap_err()] {
        assert_eq!(code(&e), "not_json");
        assert_eq!(e.message, "서버가 답하지 않아요. 서버 PC가 꺼져 있거나 다시 켜지는 중일 수 있어요. 조금 뒤 다시 하고, 계속되면 관리자에게 알려 주세요");
    }
}

/// APPSALES-2: 서버는 접수 하나에 입구 확인 8초 + 장부 넣기 6초까지 걸릴 수 있어요. 앱의 기한이 그보다 넉넉해야
/// 들어간 접수를 '답을 못 받음'으로 잘못 알리는 일이 줄어요(요청 기한 30초보다는 짧게).
#[test]
fn post_waits_longer_than_server_worst_case() {
    use goodphone_client::slip::SLIP_POST_WITHIN;
    use std::time::Duration;
    assert!(SLIP_POST_WITHIN >= Duration::from_secs(20), "{SLIP_POST_WITHIN:?}");
    assert!(SLIP_POST_WITHIN < goodphone_client::http::Timeouts::default().request, "{SLIP_POST_WITHIN:?}");
}

#[test]
fn post_not_queued_when_offline() {
    let t = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let e = core.post_slip(&body(REQ1, "1234567")).unwrap_err();
    assert_eq!(code(&e), "offline");
    // 보내기 대기열에도, 폰 어디에도 접수 값이 없어요
    let outbox = std::fs::read_dir(t.path().join("outbox")).map(|d| d.count()).unwrap_or(0);
    assert_eq!(outbox, 0);
    assert!(!any_file_has(t.path(), "홍시험".as_bytes()));
    assert!(!any_file_has(t.path(), "900101".as_bytes()));
    assert!(!any_file_has(t.path(), REQ1.as_bytes()));
}

#[test]
fn post_sends_body_as_is_with_device_key() {
    let s = Stub::start(vec![Reply::json(200, json!({"slip": {"no": "261204-0001"}}))]);
    let t = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let b = body(REQ1, "1234567");
    let v = core.post_slip(&b).unwrap();
    assert_eq!(v["slip"]["no"], "261204-0001");
    let seen = s.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!((seen[0].method.as_str(), seen[0].path.as_str()), ("POST", "/api/v1/slips"));
    assert_eq!(seen[0].header("authorization"), Some("Bearer gp1_dev"));
    assert_eq!(seen[0].json(), b);
    // 몸이 객체가 아니면 보내지 않아요
    let e = core.post_slip(&json!([1])).unwrap_err();
    assert_eq!(code(&e), "bad_request");
    assert_eq!(s.seen().len(), 1);
}
