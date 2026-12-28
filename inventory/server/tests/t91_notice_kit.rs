//! 판매 ③-2 계획 Task 1: 안내장 문구 파일 검사·저장·주소(설계 5-2 · 5-3). 검사 정답은 화면과 함께 쓰는
//! `pc/test/notice-kit-check.json`이에요.

use goodphone_server::db::schema::TRACKED_V6;
use goodphone_server::forms::kit::KitFault;
use goodphone_server::notice::kit::{self, NoticeInfo};
use goodphone_server::testkit::{Http, Resp, TestServer};
use serde_json::{json, Value};

const KIT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/notice-kit.json"
));
const CASES: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/notice-kit-check.json"
));
const KIM: &str = "김시험";
const PARK: &str = "박시험";

/// 점 경로의 부모와 마지막 조각(숫자 조각은 배열 자리) — t84와 같은 방식.
fn parent<'a>(root: &'a mut Value, path: &str) -> (&'a mut Value, String) {
    let parts: Vec<&str> = path.split('.').collect();
    let (last, head) = parts.split_last().unwrap();
    let mut cur = root;
    for p in head {
        cur = match cur {
            Value::Array(a) => &mut a[p.parse::<usize>().unwrap()],
            Value::Object(o) => o.get_mut(*p).unwrap_or_else(|| panic!("경로 {path}")),
            _ => panic!("경로 {path}"),
        };
    }
    (cur, (*last).to_string())
}

fn set(root: &mut Value, path: &str, v: Value) {
    let (p, last) = parent(root, path);
    match p {
        Value::Array(a) => a[last.parse::<usize>().unwrap()] = v,
        Value::Object(o) => {
            o.insert(last, v);
        }
        _ => panic!("경로 {path}"),
    }
}

fn del(root: &mut Value, path: &str) {
    let (p, last) = parent(root, path);
    match p {
        Value::Array(a) => {
            a.remove(last.parse::<usize>().unwrap());
        }
        Value::Object(o) => {
            o.remove(&last);
        }
        _ => panic!("경로 {path}"),
    }
}

fn fault_json(r: &Result<NoticeInfo, KitFault>) -> Value {
    match r {
        Ok(_) => Value::Null,
        Err(f) => json!({"field": f.field, "msg": f.msg}),
    }
}

fn ok(r: &Resp) -> Value {
    assert_eq!(
        r.status,
        200,
        "{} {}",
        r.code(),
        String::from_utf8_lossy(&r.body)
    );
    r.json()
}

fn put(h: &Http, text: &str) -> Resp {
    h.put_raw("/pc/api/notice/kit", text.as_bytes())
}

#[test]
fn check_matches_shared_cases() {
    let cases: Value = serde_json::from_str(CASES).unwrap();
    let base: Value = serde_json::from_str(KIT).unwrap();
    let list = cases["cases"].as_array().unwrap();
    assert!(list.len() > 40, "정답 줄이 40개 넘게");
    let mut seen = 0;
    for c in list {
        let name = c["name"].as_str().unwrap();
        if c.get("js_only").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let text = match c.get("raw").and_then(Value::as_str) {
            Some(raw) => raw.to_string(),
            None => {
                let mut v = base.clone();
                if let Some(s) = c.get("set").and_then(Value::as_object) {
                    for (p, x) in s {
                        set(&mut v, p, x.clone());
                    }
                }
                if let Some(d) = c.get("del").and_then(Value::as_array) {
                    for p in d {
                        del(&mut v, p.as_str().unwrap());
                    }
                }
                v.to_string()
            }
        };
        assert_eq!(fault_json(&kit::check(&text)), c["fault"], "{name}");
        seen += 1;
    }
    assert!(seen > 40);
}

#[test]
fn info_counts() {
    let info = kit::check(KIT).expect("지어낸 문구 파일은 맞아요");
    assert_eq!(info.v, "t-1");
    let base: Value = serde_json::from_str(KIT).unwrap();
    assert_eq!(info.keys, base["vals"].as_object().unwrap().len());
    // 항목 표: 숫자 6 · 글 33 · 목록 9 (설계 5-2).
    let count = |k: kit::Kind| kit::ITEMS.iter().filter(|(_, x)| *x == k).count();
    assert_eq!(
        (
            count(kit::Kind::Num),
            count(kit::Kind::Text),
            count(kit::Kind::List)
        ),
        (6, 33, 9)
    );
}

#[test]
fn schema_has_notice_kit() {
    assert_eq!(
        TRACKED_V6,
        ["forms_kit", "form_checks", "form_conf", "notice_kit"]
    );
    let ts = TestServer::start();
    let cols: Vec<String> = ts.read(|c| {
        c.prepare("PRAGMA table_info(notice_kit)")
            .unwrap()
            .query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert_eq!(
        cols,
        ["id", "v", "body", "keys", "by_name", "at", "chg", "deleted"]
    );
}

#[test]
fn no_kit_404() {
    let ts = TestServer::start();
    let r = ts.pc_admin().get("/pc/api/notice/kit");
    assert_eq!((r.status, r.code().as_str()), (404, "notice_no_kit"));
}

#[test]
fn put_then_get_with_tag() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    let keys = kit::check(KIT).unwrap().keys;
    assert_eq!(ok(&put(&admin, KIT)), json!({"v": "t-1", "keys": keys}));
    let got = ok(&admin.get("/pc/api/notice/kit"));
    assert_eq!(
        got.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["kit_text", "tag", "v"]
    );
    assert_eq!(got["v"], "t-1");
    assert_eq!(got["kit_text"].as_str().unwrap(), KIT, "받은 글 그대로");
    let tag = got["tag"].as_str().unwrap().to_string();
    assert!(!tag.is_empty());
    let same = ok(&admin.get(&format!("/pc/api/notice/kit?have={tag}")));
    assert_eq!(same, json!({"v": "t-1", "tag": tag, "same": true}));
    // 같은 판으로 다시 넣으면 표지가 바뀌어요(내용이 다를 수 있어요).
    ok(&put(&admin, KIT));
    let again = ok(&admin.get(&format!("/pc/api/notice/kit?have={tag}")));
    assert_ne!(again["tag"], json!(tag));
    assert_eq!(again["kit_text"].as_str().unwrap(), KIT);
    let rows: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM notice_kit", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(rows, 1, "줄은 하나");
}

#[test]
fn bad_kit_400_field() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    let mut v: Value = serde_json::from_str(KIT).unwrap();
    v["vals"]["교환 가능 일수"] = json!("14");
    let r = put(&admin, &v.to_string());
    assert_eq!((r.status, r.code().as_str()), (400, "notice_kit_bad"));
    let body = r.json();
    assert_eq!(body["error"]["field"], "vals.교환 가능 일수");
    assert!(body["error"]["message"]
        .as_str()
        .unwrap()
        .contains("모양이 틀렸어요"));
    assert_eq!(admin.get("/pc/api/notice/kit").status, 404, "넣지 않았어요");
    let r = put(&admin, "{");
    assert_eq!((r.status, r.code().as_str()), (400, "notice_kit_bad"));
}

#[test]
fn put_admin_only() {
    let ts = TestServer::start();
    assert_eq!(put(&ts.pc_office(PARK), KIT).status, 403);
    ts.work_today(KIM, "창동");
    assert_eq!(put(&ts.pc_staff(KIM), KIT).status, 403);
    assert_eq!(put(&ts.pc(), KIT).status, 401);
}

#[test]
fn staff_can_read() {
    let ts = TestServer::start();
    ok(&put(&ts.pc_admin(), KIT));
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    assert_eq!(ok(&staff.get("/pc/api/notice/kit"))["v"], "t-1");
    assert_eq!(
        ok(&ts.pc_office(PARK).get("/pc/api/notice/kit"))["v"],
        "t-1"
    );
    assert_eq!(ts.pc().get("/pc/api/notice/kit").status, 401);
}

#[test]
fn too_large_413() {
    let ts = TestServer::start();
    let mut big = KIT.trim_end().trim_end_matches('}').to_string();
    big.push_str(&format!(", \"pad\": \"{}\"}}", "a".repeat(262_144)));
    let r = put(&ts.pc_admin(), &big);
    assert_eq!((r.status, r.code().as_str()), (413, "too_large"));
}

#[test]
fn put_records_event_without_text() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    ok(&put(&admin, KIT));
    ok(&put(&admin, KIT));
    let rows: Vec<(String, String)> = ts.read(|c| {
        c.prepare("SELECT actor_name, data FROM events WHERE kind = 'notice_kit'")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert_eq!(rows.len(), 2, "넣을 때마다 기록");
    assert_eq!(rows[0].0, "관리자");
    let keys = kit::check(KIT).unwrap().keys;
    let data: Value = serde_json::from_str(&rows[0].1).unwrap();
    assert_eq!(data, json!({"v": "t-1", "keys": keys}));
    assert!(!rows[0].1.contains("시험상사"), "문구는 기록에 없어요");
}

#[test]
fn status_has_notice() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    assert_eq!(
        ok(&admin.get("/pc/api/forms/status"))["notice"],
        Value::Null
    );
    ok(&put(&admin, KIT));
    let s = ok(&admin.get("/pc/api/forms/status"));
    let n = &s["notice"];
    assert_eq!(n["v"], "t-1");
    assert_eq!(n["by"], "관리자");
    assert_eq!(n["keys"], json!(kit::check(KIT).unwrap().keys));
    assert!(n["at"].as_i64().unwrap() > 0);
    assert_eq!(s["kit"], Value::Null, "서식지 위치표와는 따로예요");
}

/// 미룬 작은 것(③-2 점검): 화면이 먼저 보는 문구 파일 크기 한도가 서버 한도와 같아요.
#[test]
fn screen_size_limit_matches_server() {
    let js = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/pc/notice-kit.js"));
    let want = format!(
        "export const NOTICE_MAX_BYTES = {};",
        goodphone_server::limits::NOTICE_KIT_MAX
    );
    assert!(js.contains(&want), "pc/notice-kit.js에 {want}가 없어요");
}

/// 미룬 작은 것(③-2 점검): 400의 `field`와 글에 긴 열쇠를 그대로 싣지 않아요(60자까지 + `…`).
#[test]
fn bad_kit_long_field_clipped() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    let mut v: Value = serde_json::from_str(KIT).unwrap();
    let long = "가".repeat(300);
    v["vals"][long.as_str()] = json!("x");
    let r = put(&admin, &v.to_string());
    assert_eq!((r.status, r.code().as_str()), (400, "notice_kit_bad"));
    let body = r.json();
    let field = body["error"]["field"].as_str().unwrap();
    let want = format!("vals.{}…", "가".repeat(55));
    assert_eq!(field, want);
    assert_eq!(field.chars().count(), 61);
    let msg = body["error"]["message"].as_str().unwrap();
    assert!(
        msg.contains(&want) && !msg.contains(&long),
        "글에도 자른 열쇠만"
    );
    // 짧은 열쇠는 그대로예요.
    let mut s: Value = serde_json::from_str(KIT).unwrap();
    s["vals"]["모르는 항목"] = json!("x");
    let r = put(&admin, &s.to_string());
    assert_eq!(r.json()["error"]["field"], "vals.모르는 항목");
}
