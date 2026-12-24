//! 판매 ③ 계획 A Task 6: 서식지 설정(약속 1-9 · 2장 `forms/conf`). 매장·대리점·전화는 지어낸 값이에요.

use goodphone_server::slip::names;
use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use serde_json::{json, Value};

const KIM: &str = "김시험";
const LEE: &str = "이시험";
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

/// 대리점 `SK|AB`·`KT|CD`를 켠 시험 서버.
fn server() -> TestServer {
    let ts = TestServer::start();
    ts.write(|tx| {
        names::put_kind(
            tx,
            "agency",
            &[
                ("SK|AB".to_string(), "AB".to_string()),
                ("KT|CD".to_string(), "CD".to_string()),
            ],
            0,
        )
    })
    .unwrap();
    ts
}

fn conf(h: &Http) -> Value {
    ok(&h.get("/pc/api/forms/conf"))
}

fn put(h: &Http, body: &Value) -> Resp {
    h.put("/pc/api/forms/conf", body)
}

/// 그 이름의 위치 번호.
fn place(h: &Http, name: &str) -> i64 {
    conf(h)["stores"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == name)
        .unwrap_or_else(|| panic!("{name} 위치가 없어요"))["place_id"]
        .as_i64()
        .unwrap()
}

fn bad(r: &Resp, field: &str) {
    assert_eq!(
        (r.status, r.code().as_str()),
        (400, "bad_request"),
        "{field}"
    );
    assert_eq!(r.json()["error"]["field"], field);
}

#[test]
fn conf_lists_places_and_agencies() {
    let ts = server();
    let c = conf(&ts.pc_admin());
    let stores = c["stores"].as_array().unwrap();
    let names: Vec<&str> = stores.iter().map(|s| s["name"].as_str().unwrap()).collect();
    assert!(
        names.contains(&"창동") && names.contains(&"다산"),
        "{names:?}"
    );
    for s in stores {
        assert_eq!(s["form_name"], "");
        assert_eq!(s["phone"], "");
        assert_eq!(
            s.as_object().unwrap().keys().collect::<Vec<_>>(),
            ["form_name", "name", "phone", "place_id"]
        );
    }
    assert_eq!(
        c["agencies"],
        json!({
            "KT": [{"name": "CD", "form": ""}],
            "LG": [],
            "SK": [{"name": "AB", "form": ""}]
        })
    );
    assert_eq!(c["here"], Value::Null);
    assert_eq!(
        c.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["agencies", "here", "stores"]
    );
}

#[test]
fn put_and_get() {
    let ts = server();
    let admin = ts.pc_admin();
    let cd = place(&admin, "창동");
    let ds = place(&admin, "다산");
    let got = ok(&put(
        &admin,
        &json!({
            "stores": [{"place_id": cd, "form_name": "굳폰 시험점", "phone": "02-000-0000"}],
            "agencies": {"SK": [{"name": "AB", "form": "에이비"}]}
        }),
    ));
    let again = conf(&admin);
    assert_eq!(got, again, "답은 GET과 같아요");
    let find = |id: i64| {
        again["stores"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["place_id"] == id)
            .unwrap()
            .clone()
    };
    assert_eq!(find(cd)["form_name"], "굳폰 시험점");
    assert_eq!(find(cd)["phone"], "02-000-0000");
    assert_eq!(find(ds)["form_name"], "", "보내지 않은 매장은 그대로");
    assert_eq!(
        again["agencies"]["SK"],
        json!([{"name": "AB", "form": "에이비"}])
    );
    assert_eq!(again["agencies"]["KT"], json!([{"name": "CD", "form": ""}]));
    // 전화만 보내면 매장 서식지 이름은 그대로예요. 읽기만 하는 `name`은 같이 와도 돼요.
    ok(&put(
        &admin,
        &json!({"stores": [{"place_id": cd, "name": "아무거나", "phone": "02-111-1111"}]}),
    ));
    let s = conf(&admin);
    let row = s["stores"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["place_id"] == cd)
        .unwrap()
        .clone();
    assert_eq!(row["form_name"], "굳폰 시험점");
    assert_eq!(row["phone"], "02-111-1111");
    assert_eq!(row["name"], "창동");
}

#[test]
fn clear_keeps_row() {
    let ts = server();
    let admin = ts.pc_admin();
    let cd = place(&admin, "창동");
    ok(&put(
        &admin,
        &json!({"stores": [{"place_id": cd, "form_name": "굳폰 시험점"}]}),
    ));
    ok(&put(
        &admin,
        &json!({"stores": [{"place_id": cd, "form_name": "  "}]}),
    ));
    let s = conf(&admin);
    let row = s["stores"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["place_id"] == cd)
        .unwrap()
        .clone();
    assert_eq!(row["form_name"], "");
    let n: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM form_conf WHERE kind = 'store_name' AND v = '' AND deleted = 0",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(n, 1, "표 줄은 남아요");
}

#[test]
fn unknown_place_400() {
    let ts = server();
    let admin = ts.pc_admin();
    bad(
        &put(
            &admin,
            &json!({"stores": [{"place_id": 999, "form_name": "x"}]}),
        ),
        "stores.0.place_id",
    );
    bad(
        &put(&admin, &json!({"stores": [{"form_name": "x"}]})),
        "stores.0.place_id",
    );
    bad(&put(&admin, &json!({"stores": {}})), "stores");
    bad(&put(&admin, &json!({"here": 1})), "here");
    let cd = place(&admin, "창동");
    bad(
        &put(&admin, &json!({"stores": [{"place_id": cd, "x": 1}]})),
        "stores.0.x",
    );
}

#[test]
fn unknown_agency_400() {
    let ts = server();
    let admin = ts.pc_admin();
    bad(
        &put(
            &admin,
            &json!({"agencies": {"SK": [{"name": "ZZ", "form": "x"}]}}),
        ),
        "agencies.SK.0.name",
    );
    bad(
        &put(
            &admin,
            &json!({"agencies": {"XX": [{"name": "AB", "form": "x"}]}}),
        ),
        "agencies.XX.0.name",
    );
    bad(
        &put(&admin, &json!({"agencies": {"SK": {"name": "AB"}}})),
        "agencies.SK",
    );
    let n: i64 = ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM form_conf", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(n, 0, "틀리면 아무것도 쓰지 않아요");
}

#[test]
fn too_long_400() {
    let ts = server();
    let admin = ts.pc_admin();
    let cd = place(&admin, "창동");
    let s = |n: usize| "가".repeat(n);
    bad(
        &put(
            &admin,
            &json!({"stores": [{"place_id": cd, "form_name": s(41)}]}),
        ),
        "stores.0.form_name",
    );
    bad(
        &put(
            &admin,
            &json!({"stores": [{"place_id": cd, "phone": "0".repeat(21)}]}),
        ),
        "stores.0.phone",
    );
    bad(
        &put(
            &admin,
            &json!({"agencies": {"SK": [{"name": "AB", "form": s(41)}]}}),
        ),
        "agencies.SK.0.form",
    );
    bad(
        &put(
            &admin,
            &json!({"stores": [{"place_id": cd, "form_name": "줄\n바꿈"}]}),
        ),
        "stores.0.form_name",
    );
    ok(&put(
        &admin,
        &json!({
            "stores": [{"place_id": cd, "form_name": s(40), "phone": "0".repeat(20)}],
            "agencies": {"SK": [{"name": "AB", "form": s(40)}]}
        }),
    ));
}

#[test]
fn put_admin_only() {
    let ts = server();
    let admin = ts.pc_admin();
    let cd = place(&admin, "창동");
    let body = json!({"stores": [{"place_id": cd, "form_name": "x"}]});
    let r = put(&ts.pc_office(PARK), &body);
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    ts.work_today(KIM, "창동");
    let r = put(&ts.pc_staff(KIM), &body);
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"));
    assert_eq!(ts.pc().get("/pc/api/forms/conf").status, 401);
}

#[test]
fn here_for_staff() {
    let ts = server();
    let cd = place(&ts.pc_admin(), "창동");
    ts.work_today(KIM, "창동");
    assert_eq!(conf(&ts.pc_staff(KIM))["here"], cd);
    assert_eq!(conf(&ts.pc_office(PARK))["here"], Value::Null);
    assert_eq!(
        conf(&ts.pc_staff(LEE))["here"],
        Value::Null,
        "출근하지 않았으면 몰라요"
    );
}

fn setting_events(ts: &TestServer) -> Vec<Value> {
    let rows: Vec<String> = ts.read(|c| {
        c.prepare("SELECT data FROM events WHERE kind = 'settings_changed' ORDER BY event_id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    rows.iter()
        .map(|d| serde_json::from_str::<Value>(d).unwrap())
        .filter(|d| d["what"] == "forms_conf")
        .collect()
}

#[test]
fn put_records_settings_changed() {
    let ts = server();
    let admin = ts.pc_admin();
    let cd = place(&admin, "창동");
    let body = json!({
        "stores": [{"place_id": cd, "form_name": "굳폰 시험점", "phone": "02-000-0000"}],
        "agencies": {"SK": [{"name": "AB", "form": "에이비"}]}
    });
    ok(&put(&admin, &body));
    let ev = setting_events(&ts);
    assert_eq!(ev.len(), 1);
    let k = cd.to_string();
    assert_eq!(
        ev[0]["changed"],
        json!([
            {"kind": "store_name", "k": k, "before": "", "after": "굳폰 시험점"},
            {"kind": "store_phone", "k": k, "before": "", "after": "02-000-0000"},
            {"kind": "agency", "k": "SK|AB", "before": "", "after": "에이비"},
        ]),
        "바뀐 칸만 앞뒤 값으로 적어요"
    );
    // 같은 몸은 바뀐 게 없어 기록도 없어요.
    ok(&put(&admin, &body));
    assert_eq!(setting_events(&ts).len(), 1);
}

/// 2차 점검 SRVREST-6: 기록이 설정 전체 JSON 글의 앞 200자였어서(대리점이 앞) 뒤쪽 매장 전화를 바꾸면 앞뒤 글이
/// 같았어요. 이제 바뀐 칸만 그 매장 번호와 앞뒤 값으로 적어요.
#[test]
fn record_names_the_changed_store_phone() {
    let ts = server();
    for (i, name) in ["가상매장A", "가상매장B", "가상매장C"].iter().enumerate() {
        seed::place(&ts, name, 10 + i as i64);
    }
    let admin = ts.pc_admin();
    let stores = conf(&admin)["stores"].as_array().unwrap().clone();
    assert_eq!(stores.len(), 6);
    let all: Vec<Value> = stores
        .iter()
        .enumerate()
        .map(|(i, s)| {
            json!({"place_id": s["place_id"], "form_name": format!("가상서식지{i}"),
                   "phone": format!("02-000-000{i}")})
        })
        .collect();
    let body = json!({"stores": all, "agencies": {"SK": [{"name": "AB", "form": "에이비"}]}});
    ok(&put(&admin, &body));
    let id4 = stores[4]["place_id"].as_i64().unwrap();
    ok(&put(
        &admin,
        &json!({"stores": [{"place_id": id4, "phone": "02-999-9999"}]}),
    ));
    let ev = setting_events(&ts);
    assert_eq!(ev.len(), 2);
    let last = ev.last().unwrap();
    assert!(
        last.to_string().contains("02-000-0004") && last.to_string().contains("02-999-9999"),
        "{last}"
    );
    assert_eq!(
        last["changed"],
        json!([{"kind": "store_phone", "k": id4.to_string(), "before": "02-000-0004",
                "after": "02-999-9999"}])
    );
}

#[test]
fn staff_can_read() {
    let ts = server();
    ts.work_today(KIM, "창동");
    let c = conf(&ts.pc_staff(KIM));
    assert_eq!(c["agencies"]["SK"][0]["name"], "AB");
}
