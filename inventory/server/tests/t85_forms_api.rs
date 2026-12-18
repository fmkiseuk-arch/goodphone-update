//! 판매 ③ 계획 A Task 3: 위치표 넣기·읽기·상태 주소(약속 2장 `forms/kit` · `forms/status`).

use goodphone_server::testkit::{Http, Resp, TestServer};
use serde_json::{json, Value};

const KIT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/forms-kit.json"
));
const KIM: &str = "김시험";
const PARK: &str = "박시험";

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

fn put_kit(h: &Http, text: &str) -> Resp {
    h.put_raw("/pc/api/forms/kit", text.as_bytes())
}

/// 바탕 위치표의 점 경로 하나를 바꾼 글.
fn kit_with(path: &[&str], v: Value) -> String {
    let mut k: Value = serde_json::from_str(KIT).unwrap();
    let mut cur = &mut k;
    for p in &path[..path.len() - 1] {
        cur = match p.parse::<usize>() {
            Ok(i) => &mut cur[i],
            Err(_) => &mut cur[*p],
        };
    }
    let last = path[path.len() - 1];
    match last.parse::<usize>() {
        Ok(i) => cur[i] = v,
        Err(_) => cur[last] = v,
    }
    k.to_string()
}

#[test]
fn no_kit_404() {
    let ts = TestServer::start();
    let r = ts.pc_admin().get("/pc/api/forms/kit");
    assert_eq!((r.status, r.code().as_str()), (404, "forms_no_kit"));
}

#[test]
fn put_then_get() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    let put = ok(&put_kit(&admin, KIT));
    assert_eq!(put, json!({"v": "t-1", "docs": 4, "pages": 5, "bgs": 4}));
    let got = ok(&admin.get("/pc/api/forms/kit"));
    assert_eq!(got["v"], "t-1");
    assert_eq!(
        got["kit_text"].as_str().unwrap(),
        KIT,
        "받은 글 그대로(바이트까지)"
    );
    let fps = got["fps"].as_object().unwrap();
    assert_eq!(fps.len(), 4);
    assert_eq!(fps["SKT_NEW"].as_array().unwrap().len(), 2);
    assert!(fps["SKT_NEW"][0].as_str().unwrap().len() == 16);
    let bgs = got["bgs"].as_object().unwrap();
    assert_eq!(bgs.len(), 4);
    let id = bgs["t/skt/a_01.jpg?260101"].as_str().unwrap();
    assert_eq!(id.len(), 64);
    assert_eq!(
        got.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["bgs", "fps", "kit_text", "tag", "v"]
    );
    assert!(!got["tag"].as_str().unwrap().is_empty());
}

#[test]
fn have_same() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    ok(&put_kit(&admin, KIT));
    let tag = ok(&admin.get("/pc/api/forms/kit"))["tag"]
        .as_str()
        .unwrap()
        .to_string();
    let got = ok(&admin.get(&format!("/pc/api/forms/kit?have={tag}")));
    assert_eq!(got, json!({"v": "t-1", "tag": tag, "same": true}));
    // 판 이름만으로는 같다고 하지 않아요(같은 판으로 다시 넣을 수 있어요).
    let by_v = ok(&admin.get("/pc/api/forms/kit?have=t-1"));
    assert!(by_v.get("kit_text").is_some());
    let other = ok(&admin.get("/pc/api/forms/kit?have=t-0"));
    assert!(other.get("kit_text").is_some());
}

#[test]
fn same_v_reupload_not_same() {
    // 마지막 점검: 같은 판(v)으로 칸 하나를 고쳐 다시 넣으면, 앞 글을 받아 둔 PC도 새 글을 받아요.
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    ok(&put_kit(&admin, KIT));
    let tag = ok(&admin.get("/pc/api/forms/kit"))["tag"]
        .as_str()
        .unwrap()
        .to_string();
    let fixed = kit_with(&["store_fmt"], json!("굳폰 {매장}점"));
    assert_ne!(fixed, KIT);
    ok(&put_kit(&admin, &fixed));
    let got = ok(&admin.get(&format!("/pc/api/forms/kit?have={tag}")));
    assert_eq!(got["v"], "t-1");
    assert_eq!(got.get("same"), None, "같은 판이어도 글이 바뀌었어요");
    assert_eq!(got["kit_text"].as_str().unwrap(), fixed);
    assert_ne!(got["tag"].as_str().unwrap(), tag);
}

#[test]
fn bad_kit_400_field() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    let r = put_kit(&admin, &kit_with(&["rules", "0", "3"], json!("NOPE")));
    assert_eq!((r.status, r.code().as_str()), (400, "forms_kit_bad"));
    let e = &r.json()["error"];
    assert_eq!(e["field"], "rules.0.3");
    assert!(e["message"].as_str().unwrap().contains("없는 서식이에요"));
    // 저장하지 않았어요.
    assert_eq!(admin.get("/pc/api/forms/kit").status, 404);
    let r = put_kit(&admin, "{");
    assert_eq!((r.status, r.code().as_str()), (400, "forms_kit_bad"));
    assert_eq!(r.json()["error"]["field"], "");
}

#[test]
fn put_admin_only() {
    let ts = TestServer::start();
    let office = ts.pc_office(PARK);
    assert_eq!(put_kit(&office, KIT).status, 403);
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    assert_eq!(put_kit(&staff, KIT).status, 403);
    assert_eq!(
        ts.pc().put_raw("/pc/api/forms/kit", KIT.as_bytes()).status,
        401
    );
}

#[test]
fn put_too_big_413() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    let mut big = KIT.trim_end().trim_end_matches('}').to_string();
    big.push_str(&format!(", \"pad\": \"{}\"}}", "a".repeat(1_048_576)));
    let r = put_kit(&admin, &big);
    assert_eq!((r.status, r.code().as_str()), (413, "too_large"));
}

#[test]
fn put_records_event() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    ok(&put_kit(&admin, KIT));
    let rows: Vec<(String, String)> = ts.read(|c| {
        c.prepare("SELECT actor_name, data FROM events WHERE kind = 'forms_kit'")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "관리자");
    let data: Value = serde_json::from_str(&rows[0].1).unwrap();
    assert_eq!(data, json!({"v": "t-1", "docs": 4, "pages": 5, "bgs": 4}));
    assert!(!rows[0].1.contains("굳폰"), "칸 글은 기록에 없어요");
    // 같은 몸을 다시 넣어도 기록은 매번 남아요(약속 0-4).
    ok(&put_kit(&admin, KIT));
    let n: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM events WHERE kind = 'forms_kit'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(n, 2);
}

#[test]
fn staff_can_read() {
    let ts = TestServer::start();
    ok(&put_kit(&ts.pc_admin(), KIT));
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    assert_eq!(ok(&staff.get("/pc/api/forms/kit"))["v"], "t-1");
    assert_eq!(ok(&staff.get("/pc/api/forms/status"))["kit"]["v"], "t-1");
    assert_eq!(ts.pc().get("/pc/api/forms/kit").status, 401);
}

#[test]
fn status_shape() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    assert_eq!(
        ok(&admin.get("/pc/api/forms/status")),
        json!({
            "kit": null,
            "bg": {"all": 0, "have": 0, "failed": 0, "fetching": false},
            "checks": {"ok": 0, "fix": 0, "todo": 0},
            "notice": null
        })
    );
    ok(&put_kit(&admin, KIT));
    let s = ok(&admin.get("/pc/api/forms/status"));
    assert_eq!(s["kit"]["v"], "t-1");
    assert_eq!(s["kit"]["by"], "관리자");
    assert_eq!(s["kit"]["docs"], 4);
    assert_eq!(s["kit"]["pages"], 5);
    assert!(s["kit"]["at"].as_i64().unwrap() > 0);
    assert_eq!(s["bg"]["all"], 4);
    assert_eq!(s["checks"], json!({"ok": 0, "fix": 0, "todo": 5}));
}

#[test]
fn new_kit_replaces() {
    let ts = TestServer::start();
    let admin = ts.pc_admin();
    ok(&put_kit(&admin, KIT));
    let second = kit_with(&["v"], json!("t-2"));
    assert_eq!(ok(&put_kit(&admin, &second))["v"], "t-2");
    let got = ok(&admin.get("/pc/api/forms/kit"));
    assert_eq!(got["v"], "t-2");
    assert_eq!(got["kit_text"].as_str().unwrap(), second);
    let rows: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM forms_kit", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(rows, 1);
}
