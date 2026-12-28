//! 판매 ③ 계획 A Task 5: 장 확인(약속 1-8 · 2장 `forms/checks`). 위치표는 지어낸 것이에요.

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

fn put_kit(h: &Http, text: &str) {
    ok(&h.put_raw("/pc/api/forms/kit", text.as_bytes()));
}

/// 지금 위치표의 그 서식·장 지문.
fn fp(h: &Http, doc: &str, page: usize) -> String {
    let k = ok(&h.get("/pc/api/forms/kit"));
    k["fps"][doc][page].as_str().unwrap().to_string()
}

fn put_check(h: &Http, doc: &str, page: &str, body: &Value) -> Resp {
    h.put(&format!("/pc/api/forms/checks/{doc}/{page}"), body)
}

fn body(fp: &str, state: &str, dx: i64, dy: i64, memo: &str) -> Value {
    json!({"fp": fp, "state": state, "dx": dx, "dy": dy, "memo": memo})
}

fn events(ts: &TestServer) -> Vec<(String, String)> {
    ts.read(|c| {
        c.prepare(
            "SELECT actor_name, data FROM events WHERE kind = 'forms_check' ORDER BY event_id",
        )
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
    })
}

fn chg_of(ts: &TestServer, doc: &str, page: i64) -> i64 {
    let doc = doc.to_string();
    ts.read(move |c| {
        c.query_row(
            "SELECT chg FROM form_checks WHERE doc = ?1 AND page = ?2",
            rusqlite::params![doc, page],
            |r| r.get(0),
        )
        .unwrap()
    })
}

/// 키트를 넣고 개통실 손님을 돌려줘요.
fn setup(ts: &TestServer) -> Http {
    put_kit(&ts.pc_admin(), KIT);
    ts.pc_office(PARK)
}

#[test]
fn put_ok_then_list() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let f = fp(&office, "SKT_NEW", 0);
    let row = ok(&put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&f, "ok", 0, -2, ""),
    ));
    assert_eq!(row["doc"], "SKT_NEW");
    assert_eq!(row["page"], 0);
    assert_eq!(row["fp"], f.as_str());
    assert_eq!(row["state"], "ok");
    assert_eq!(
        (row["dx"].as_i64(), row["dy"].as_i64()),
        (Some(0), Some(-2))
    );
    assert_eq!(row["memo"], "");
    assert_eq!(row["by"], PARK);
    assert!(row["at"].as_i64().unwrap() > 0);
    assert_eq!(
        row.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["at", "by", "doc", "dx", "dy", "fp", "memo", "page", "state"]
    );
    let list = ok(&office.get("/pc/api/forms/checks"));
    assert_eq!(list, json!({"rows": [row]}));
    let s = ok(&office.get("/pc/api/forms/status"));
    assert_eq!(s["checks"], json!({"ok": 1, "fix": 0, "todo": 4}));
    // 고칠 것 하나 더.
    let f1 = fp(&office, "SKT_NEW", 1);
    ok(&put_check(
        &office,
        "SKT_NEW",
        "1",
        &body(&f1, "fix", 3, 0, "글씨가 칸 밖"),
    ));
    let s = ok(&office.get("/pc/api/forms/status"));
    assert_eq!(s["checks"], json!({"ok": 1, "fix": 1, "todo": 3}));
    // 다시 확인 전으로.
    ok(&put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&f, "todo", 0, 0, ""),
    ));
    let s = ok(&office.get("/pc/api/forms/status"));
    assert_eq!(s["checks"], json!({"ok": 0, "fix": 1, "todo": 4}));
    let rows = ok(&office.get("/pc/api/forms/checks"))["rows"].clone();
    assert_eq!(rows.as_array().unwrap().len(), 2, "서식·장 차례");
    assert_eq!(
        (rows[0]["page"].as_i64(), rows[1]["page"].as_i64()),
        (Some(0), Some(1))
    );
}

#[test]
fn stale_fp_409() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let other = fp(&office, "SKT_NEW", 1);
    let r = put_check(&office, "SKT_NEW", "0", &body(&other, "ok", 0, 0, ""));
    assert_eq!((r.status, r.code().as_str()), (409, "forms_stale"));
    let n: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM form_checks", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(n, 0);
}

#[test]
fn unknown_page_404() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let f = fp(&office, "SKT_NEW", 0);
    for (doc, page) in [
        ("SKT_NEW", "2"),
        ("SKT_NEW", "5"),
        ("NOPE", "0"),
        ("skt_new", "0"),
        ("SKT_NEW", "-1"),
        ("SKT_NEW", "01"),
        ("SKT_NEW", "x"),
    ] {
        let r = put_check(&office, doc, page, &body(&f, "ok", 0, 0, ""));
        assert_eq!(
            (r.status, r.code().as_str()),
            (404, "not_found"),
            "{doc}/{page}"
        );
    }
}

#[test]
fn bad_values_400() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let f = fp(&office, "SKT_NEW", 0);
    let good = body(&f, "ok", 0, 0, "");
    let with = |k: &str, v: Value| {
        let mut b = good.clone();
        b[k] = v;
        b
    };
    let long: String = "가".repeat(201);
    let cases = [
        (with("state", json!("done")), "state"),
        (with("state", json!(null)), "state"),
        (with("dx", json!(201)), "dx"),
        (with("dx", json!(-201)), "dx"),
        (with("dy", json!(1.5)), "dy"),
        (with("dy", json!("2")), "dy"),
        (with("memo", json!(long)), "memo"),
        (with("memo", json!(7)), "memo"),
        (with("fp", json!(3)), "fp"),
        (with("extra", json!(1)), "extra"),
        (json!({"fp": f, "state": "ok", "dx": 0, "dy": 0}), "memo"),
    ];
    for (b, field) in cases {
        let r = put_check(&office, "SKT_NEW", "0", &b);
        assert_eq!((r.status, r.code().as_str()), (400, "bad_request"), "{b}");
        assert_eq!(r.json()["error"]["field"], field, "{b}");
    }
    // 끝값은 돼요.
    let memo: String = "가".repeat(200);
    ok(&put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&f, "fix", -200, 200, &memo),
    ));
}

#[test]
fn same_body_no_event() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let f = fp(&office, "SKT_NEW", 0);
    let b = body(&f, "ok", 0, -2, "");
    let first = ok(&put_check(&office, "SKT_NEW", "0", &b));
    let chg = chg_of(&ts, "SKT_NEW", 0);
    ts.advance(std::time::Duration::from_secs(5));
    let second = ok(&put_check(&ts.pc_admin(), "SKT_NEW", "0", &b));
    assert_eq!(second, first, "바뀐 게 없으면 그대로(누가·언제도)");
    assert_eq!(chg_of(&ts, "SKT_NEW", 0), chg, "바뀜 번호 그대로");
    assert_eq!(events(&ts).len(), 1);
    ok(&put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&f, "ok", 0, -3, ""),
    ));
    assert!(chg_of(&ts, "SKT_NEW", 0) > chg);
    let ev = events(&ts);
    assert_eq!(ev.len(), 2);
    assert_eq!(ev[1].0, PARK);
    let data: Value = serde_json::from_str(&ev[1].1).unwrap();
    assert_eq!(
        data,
        json!({"doc": "SKT_NEW", "page": 0, "state": "ok", "dx": 0, "dy": -3})
    );
}

#[test]
fn event_has_no_memo() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let f = fp(&office, "SKT_NEW", 0);
    ok(&put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&f, "fix", 0, 0, "모델칸비밀메모"),
    ));
    // 메모만 바꿔도 바뀐 것이에요.
    ok(&put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&f, "fix", 0, 0, "다른비밀메모"),
    ));
    let ev = events(&ts);
    assert_eq!(ev.len(), 2);
    for (_, data) in &ev {
        assert!(!data.contains("비밀메모"), "메모 글은 기록에 없어요");
        assert!(!data.contains("memo"));
    }
    let log = ts.log.lines().join("\n");
    assert!(!log.contains("비밀메모"), "메모 글은 로그에 없어요");
}

/// 지어낸 위치표의 판을 바꾸고, `SKT_NEW` 1장의 첫 칸 `x`를 1 옮기고, 서식 차례를 거꾸로 쓴 글.
fn kit_v2() -> String {
    let mut k: Value = serde_json::from_str(KIT).unwrap();
    k["v"] = json!("t-2");
    let x = k["docs"]["SKT_NEW"]["p"][1][1][0][0].as_f64().unwrap();
    k["docs"]["SKT_NEW"]["p"][1][1][0][0] = json!(x + 1.0);
    let docs = k["docs"].as_object().unwrap();
    let parts: Vec<String> = docs
        .iter()
        .rev()
        .map(|(name, d)| format!("{}:{}", json!(name), d))
        .collect();
    format!(
        "{{\"kind\":{},\"v\":{},\"store_fmt\":{},\"docs\":{{{}}},\"rules\":{}}}",
        k["kind"],
        k["v"],
        k["store_fmt"],
        parts.join(","),
        k["rules"]
    )
}

#[test]
fn same_page_keeps_check_across_kits() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let f0 = fp(&office, "SKT_NEW", 0);
    let f1 = fp(&office, "SKT_NEW", 1);
    ok(&put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&f0, "ok", 0, -2, ""),
    ));
    ok(&put_check(
        &office,
        "SKT_NEW",
        "1",
        &body(&f1, "fix", 1, 1, ""),
    ));
    put_kit(&ts.pc_admin(), &kit_v2());
    assert_eq!(
        fp(&office, "SKT_NEW", 0),
        f0,
        "바뀌지 않은 장은 지문이 같아요"
    );
    assert_ne!(fp(&office, "SKT_NEW", 1), f1);
    let rows = ok(&office.get("/pc/api/forms/checks"))["rows"].clone();
    let rows = rows.as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["page"], 0);
    assert_eq!(rows[0]["state"], "ok");
    assert_eq!(rows[0]["dy"], -2);
    let s = ok(&office.get("/pc/api/forms/status"));
    assert_eq!(s["checks"], json!({"ok": 1, "fix": 0, "todo": 4}));
    let n: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM form_checks", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(n, 2, "옛 줄은 DB에 남아요");
    // 옛 지문으로 넣으면 409예요.
    let r = put_check(&office, "SKT_NEW", "1", &body(&f1, "ok", 0, 0, ""));
    assert_eq!(r.status, 409);
}

#[test]
fn staff_cannot_put() {
    let ts = TestServer::start();
    let office = setup(&ts);
    let f = fp(&office, "SKT_NEW", 0);
    ts.work_today(KIM, "창동");
    let staff = ts.pc_staff(KIM);
    let r = put_check(&staff, "SKT_NEW", "0", &body(&f, "ok", 0, 0, ""));
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    assert_eq!(ok(&staff.get("/pc/api/forms/checks")), json!({"rows": []}));
    let r = ts.pc().get("/pc/api/forms/checks");
    assert_eq!(r.status, 401);
}

#[test]
fn no_kit_404() {
    let ts = TestServer::start();
    let office = ts.pc_office(PARK);
    let r = office.get("/pc/api/forms/checks");
    assert_eq!((r.status, r.code().as_str()), (404, "forms_no_kit"));
    let r = put_check(
        &office,
        "SKT_NEW",
        "0",
        &body(&"0".repeat(16), "ok", 0, 0, ""),
    );
    assert_eq!((r.status, r.code().as_str()), (404, "forms_no_kit"));
}
