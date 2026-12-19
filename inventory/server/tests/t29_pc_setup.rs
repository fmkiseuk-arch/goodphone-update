//! PC 거래처·설정·위치·짝 맞춤·명단 시험(약속 2-7, 2-13, 설계 4-1·6-3·11-2): 거래처 만들기·고치기와 기록,
//! 관리자만 보는 설정과 칸 검사, 로그인한 채로 개통실에서 빠지면 끊김, 위치와 매장 짝, 명단 사본. 시험 값은 모두
//! 지어낸 것이에요.

use goodphone_server::auth::roster;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::testkit::{seed, Opts, Resp, TestServer};
use serde_json::{json, Value};

fn start() -> TestServer {
    let ts = TestServer::start();
    ts.run(roster::sweep(&ts.state)).unwrap();
    ts
}

fn datas(ts: &TestServer, kind: &str) -> Vec<Value> {
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT data FROM events WHERE kind = ?1 ORDER BY event_id")
            .unwrap();
        st.query_map([kind], |r| r.get::<_, String>(0))
            .unwrap()
            .map(|r| serde_json::from_str(&r.unwrap()).unwrap())
            .collect()
    })
}

fn settings_events(ts: &TestServer, what: &str) -> Vec<Value> {
    datas(ts, "settings_changed")
        .into_iter()
        .filter(|d| d["what"] == what)
        .collect()
}

fn assert_bad(r: &Resp, field: &str) {
    assert_eq!(r.status, 400, "{field}: {}", r.code());
    assert_eq!(r.code(), "bad_request", "{field}");
    assert_eq!(r.json()["error"]["field"], field);
}

fn ended_why(ts: &TestServer, name: &str) -> Option<String> {
    ts.read(|c| {
        c.query_row(
            "SELECT ended_why FROM sessions WHERE name = ?1 ORDER BY session_id DESC LIMIT 1",
            [name],
            |r| r.get(0),
        )
        .unwrap()
    })
}

fn names_of(v: &Value, list: &str) -> Vec<String> {
    v[list]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["name"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn suppliers_crud() {
    let ts = start();
    let h = ts.pc_office("박시험");
    let r = h.post("/pc/api/suppliers", &json!({"name": " 새거래처 "}));
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    let id = v["supplier_id"].as_i64().unwrap();
    assert!((1..=2_147_483_647).contains(&id));
    assert_eq!(
        v,
        json!({"supplier_id": id, "name": "새거래처", "cost_rule": "release_price",
               "default_payment": "여신", "default_carrier": null, "active": true})
    );
    let created = settings_events(&ts, "supplier");
    assert_eq!(
        created,
        vec![json!({"what": "supplier", "id": id, "field": null, "before": null, "after": v})]
    );
    let r = h.post("/pc/api/suppliers", &json!({"name": "새거래처"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "duplicate");
    assert_eq!(r.json()["error"]["field"], "name");
    let r = h.post(
        "/pc/api/suppliers",
        &json!({"name": "다른거래처", "default_carrier": "없는"}),
    );
    assert_eq!(r.status, 400);
    assert_eq!(r.code(), "bad_carrier");
    assert_eq!(r.json()["error"]["field"], "default_carrier");
    let r = h.post(
        "/pc/api/suppliers",
        &json!({"name": "다른거래처", "cost_rule": "free"}),
    );
    assert_bad(&r, "cost_rule");
    let r = h.post(
        "/pc/api/suppliers",
        &json!({"name": "다른거래처", "default_payment": "없는결제"}),
    );
    assert_bad(&r, "default_payment");
    assert_bad(&h.post("/pc/api/suppliers", &json!({"name": ""})), "name");
    assert_bad(
        &h.post("/pc/api/suppliers", &json!({"name": "가".repeat(61)})),
        "name",
    );
    let r = h.post(
        "/pc/api/suppliers",
        &json!({"name": "원가거래처", "cost_rule": "cost_wait", "default_carrier": "KT"}),
    );
    assert_eq!(r.json()["cost_rule"], "cost_wait");
    assert_eq!(r.json()["default_carrier"], "KT");

    let path = format!("/pc/api/suppliers/{id}");
    let r = h.patch(&path, &json!({"active": false, "default_carrier": "SKT"}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["active"], false);
    assert_eq!(r.json()["default_carrier"], "SKT");
    let token = ts.login("김시험", "0420");
    let app = ts.http().with_token(&token).get("/api/v1/lists").json();
    assert!(!names_of(&app, "suppliers").contains(&"새거래처".to_string()));
    let pc = h.get("/pc/api/suppliers").json();
    assert_eq!(
        names_of(&pc, "suppliers"),
        ["새거래처", "시험거래처", "원가거래처"]
    );
    assert_eq!(pc["suppliers"][0]["active"], false);
    let r = h.patch(&path, &json!({"default_carrier": null}));
    assert_eq!(r.json()["default_carrier"], Value::Null);
    let edits: Vec<Value> = settings_events(&ts, "supplier")
        .into_iter()
        .filter(|d| d["id"] == id && !d["field"].is_null())
        .collect();
    assert_eq!(
        edits,
        vec![
            json!({"what": "supplier", "id": id, "field": "default_carrier", "before": null, "after": "SKT"}),
            json!({"what": "supplier", "id": id, "field": "active", "before": true, "after": false}),
            json!({"what": "supplier", "id": id, "field": "default_carrier", "before": "SKT", "after": null}),
        ]
    );
    // 같은 값은 기록이 없어요.
    let before = datas(&ts, "settings_changed").len();
    assert_eq!(h.patch(&path, &json!({"active": false})).status, 200);
    assert_eq!(datas(&ts, "settings_changed").len(), before);
    for (b, field) in [
        (json!({"name": null}), "name"),
        (json!({"active": null}), "active"),
        (json!({"cost_rule": "free"}), "cost_rule"),
        (json!({"price": 1}), "price"),
    ] {
        assert_bad(&h.patch(&path, &b), field);
    }
    let r = h.patch(&path, &json!({"name": "시험거래처"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.json()["error"]["field"], "name");
    assert_eq!(
        h.patch("/pc/api/suppliers/999999999", &json!({"active": true}))
            .status,
        404
    );
    assert_eq!(h.patch("/pc/api/suppliers/x", &json!({})).status, 404);

    // 확인된 폰이 있는 거래처의 `cost_rule`을 바꿔도 그 폰의 입고가는 그대로예요.
    let b = seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-04",
    );
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2 WHERE batch_id = ?1",
            rusqlite::params![b, id],
        )?;
        tx.execute("UPDATE units SET cost = 319000, cost_auto = 1", [])
    })
    .unwrap();
    let r = h.patch(&path, &json!({"cost_rule": "cost_wait"}));
    assert_eq!(r.json()["cost_rule"], "cost_wait");
    let cost: (Option<i64>, i64) = ts.read(|c| {
        c.query_row("SELECT cost, cost_auto FROM units", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap()
    });
    assert_eq!(cost, (Some(319_000), 1));
    assert_eq!(ts.pc().get("/pc/api/suppliers").status, 401);
}

#[test]
fn settings_admin_only_and_validated() {
    let ts = start();
    let office = ts.pc_office("박시험");
    let r = office.get("/pc/api/settings");
    assert_eq!(r.status, 403);
    assert_eq!(r.code(), "forbidden");
    assert_eq!(
        office
            .patch("/pc/api/settings", &json!({"payment_methods": ["여신"]}))
            .status,
        403
    );
    let h = ts.pc_admin();
    let r = h.get("/pc/api/settings");
    assert_eq!(r.status, 200);
    assert_eq!(
        r.json(),
        json!({"office_names": ["박시험"], "payment_methods": ["여신"],
               "carriers": ["SKT", "KT", "LG U+", "자급제"], "min_app_version": "0.1.0",
               "admin_idle_logout": true, "office_staff_idle_logout": false,
               "idle_logout_minutes": 30, "app_hide_recents": false})
    );
    let r = h.patch(
        "/pc/api/settings",
        &json!({"payment_methods": ["여신", "카드"]}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        r.json(),
        json!({"office_names": ["박시험"], "payment_methods": ["여신", "카드"],
               "carriers": ["SKT", "KT", "LG U+", "자급제"], "min_app_version": "0.1.0",
               "admin_idle_logout": true, "office_staff_idle_logout": false,
               "idle_logout_minutes": 30, "app_hide_recents": false})
    );
    assert_eq!(
        office.get("/pc/api/lists").json()["payment_methods"],
        json!(["여신", "카드"])
    );
    assert_eq!(
        settings_events(&ts, "settings"),
        vec![
            json!({"what": "settings", "id": null, "field": "payment_methods",
                    "before": ["여신"], "after": ["여신", "카드"]})
        ]
    );
    for (b, field) in [
        (json!({"payment_methods": []}), "payment_methods"),
        (
            json!({"payment_methods": ["여신", "여신"]}),
            "payment_methods",
        ),
        (json!({"payment_methods": [""]}), "payment_methods"),
        (json!({"payment_methods": "여신"}), "payment_methods"),
        (json!({"payment_methods": null}), "payment_methods"),
        (json!({"carriers": ["SKT", "unknown"]}), "carriers"),
        (json!({"carriers": []}), "carriers"),
        (json!({"min_app_version": "1.2"}), "min_app_version"),
        (json!({"min_app_version": 1}), "min_app_version"),
        (json!({"office_names": ["없는사람"]}), "office_names"),
        (
            json!({"office_names": ["박시험", "박시험"]}),
            "office_names",
        ),
        (json!({"office_names": "박시험"}), "office_names"),
        (json!({"door_key": "x"}), "door_key"),
    ] {
        assert_bad(&h.patch("/pc/api/settings", &b), field);
    }
    // 틀린 칸이 하나라도 있으면 아무것도 안 바뀌어요.
    let r = h.patch(
        "/pc/api/settings",
        &json!({"carriers": ["SKT"], "min_app_version": "x"}),
    );
    assert_bad(&r, "min_app_version");
    assert_eq!(ts.state.settings.carriers().len(), 4);
    let r = h.patch(
        "/pc/api/settings",
        &json!({"min_app_version": "0.2.0", "carriers": ["SKT", "KT"],
                "office_names": ["박시험", "이시험"]}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(ts.state.settings.min_app_version(), (0, 2, 0));
    let fields: Vec<String> = settings_events(&ts, "settings")
        .iter()
        .map(|d| d["field"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(
        fields,
        [
            "payment_methods",
            "office_names",
            "carriers",
            "min_app_version"
        ]
    );
    let last = settings_events(&ts, "settings").pop().unwrap();
    assert_eq!(last["before"], "0.1.0");
    assert_eq!(last["after"], "0.2.0");
}

/// 관리자 자동 로그아웃 켜기/끄기(사장님 요청): 처음엔 켜져 있고, 끄면 설정·세션 답에 꺼짐으로 나오고 기록이 남아요.
/// 켜진 채로 다시 켜면 기록이 없어요. 참·거짓이 아니면 400이에요.
#[test]
fn admin_idle_logout_toggle() {
    let ts = start();
    let h = ts.pc_admin();
    assert_eq!(h.get("/pc/api/settings").json()["admin_idle_logout"], true);
    assert_eq!(h.get("/pc/api/session").json()["idle_logout"], true);
    let r = h.patch("/pc/api/settings", &json!({"admin_idle_logout": true}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert!(settings_events(&ts, "settings").is_empty());
    for b in [json!("no"), json!(0), json!(null)] {
        assert_bad(
            &h.patch("/pc/api/settings", &json!({"admin_idle_logout": b})),
            "admin_idle_logout",
        );
    }
    let r = h.patch("/pc/api/settings", &json!({"admin_idle_logout": false}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["admin_idle_logout"], false);
    assert!(!ts.state.settings.admin_idle_logout());
    assert_eq!(h.get("/pc/api/session").json()["idle_logout"], false);
    assert_eq!(
        settings_events(&ts, "settings"),
        vec![
            json!({"what": "settings", "id": null, "field": "admin_idle_logout",
                    "before": true, "after": false})
        ]
    );
    // 개통실 세션 답의 `idle_logout`은 개통실·직원 켜기/끄기예요(관리자 것을 꺼도 그대로 꺼짐).
    let v = ts.pc_office("박시험").get("/pc/api/session").json();
    assert_eq!(v["idle_logout"], false, "{v}");
    let r = h.patch("/pc/api/settings", &json!({"admin_idle_logout": true}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert!(ts.state.settings.admin_idle_logout());
}

/// 개통실·직원 자동 로그아웃 켜기/끄기와 로그아웃 시간(사장님 요청 2026-12-19): 처음엔 꺼짐 · 30분이고, 세션 답에
/// 그 역할의 켜기/끄기(`idle_logout`)와 분(`idle_minutes`)이 나와요. 시간은 관리자와 같이 써요. 고른 값 밖이면 400이에요.
#[test]
fn office_staff_idle_logout_and_minutes() {
    let ts = start();
    let h = ts.pc_admin();
    let s = h.get("/pc/api/settings").json();
    assert_eq!(s["office_staff_idle_logout"], false);
    assert_eq!(s["idle_logout_minutes"], 30);
    for (who, v) in [
        (
            "office",
            ts.pc_office("박시험").get("/pc/api/session").json(),
        ),
        ("staff", ts.pc_staff("김시험").get("/pc/api/session").json()),
    ] {
        assert_eq!(v["idle_logout"], false, "{who}: {v}");
        assert_eq!(v["idle_minutes"], 30, "{who}: {v}");
    }
    let a = h.get("/pc/api/session").json();
    assert_eq!(
        (a["idle_logout"].clone(), a["idle_minutes"].clone()),
        (json!(true), json!(30))
    );
    for b in [json!("yes"), json!(1), json!(null)] {
        assert_bad(
            &h.patch("/pc/api/settings", &json!({"office_staff_idle_logout": b})),
            "office_staff_idle_logout",
        );
    }
    for m in [
        json!(0),
        json!(15),
        json!(-30),
        json!(30.5),
        json!("30"),
        json!(null),
        json!(721),
    ] {
        assert_bad(
            &h.patch("/pc/api/settings", &json!({"idle_logout_minutes": m})),
            "idle_logout_minutes",
        );
    }
    // 처음 값 그대로면 기록이 없어요.
    let r = h.patch(
        "/pc/api/settings",
        &json!({"office_staff_idle_logout": false, "idle_logout_minutes": 30}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert!(settings_events(&ts, "settings").is_empty());
    let r = h.patch(
        "/pc/api/settings",
        &json!({"office_staff_idle_logout": true, "idle_logout_minutes": 120}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["office_staff_idle_logout"], true);
    assert_eq!(r.json()["idle_logout_minutes"], 120);
    assert!(ts.state.settings.office_staff_idle_logout());
    assert_eq!(ts.state.settings.idle_logout_minutes(), 120);
    for v in [
        ts.pc_office("박시험").get("/pc/api/session").json(),
        ts.pc_staff("김시험").get("/pc/api/session").json(),
    ] {
        assert_eq!(
            (v["idle_logout"].clone(), v["idle_minutes"].clone()),
            (json!(true), json!(120)),
            "{v}"
        );
    }
    let a = h.get("/pc/api/session").json();
    assert_eq!(
        (a["idle_logout"].clone(), a["idle_minutes"].clone()),
        (json!(true), json!(120))
    );
    assert_eq!(
        settings_events(&ts, "settings"),
        vec![
            json!({"what": "settings", "id": null, "field": "office_staff_idle_logout",
                    "before": false, "after": true}),
            json!({"what": "settings", "id": null, "field": "idle_logout_minutes",
                    "before": 30, "after": 120}),
        ]
    );
    for m in [10, 20, 30, 60, 120, 240, 480] {
        let r = h.patch("/pc/api/settings", &json!({"idle_logout_minutes": m}));
        assert_eq!(r.json()["idle_logout_minutes"], m, "{m}");
    }
}

/// 폰 앱 최근 앱 목록 화면 가리기 켜기/끄기(사장님 요청 2026-12-19): 처음엔 꺼짐이고, 바꾼 값은 `hello`의
/// `hide_recents`로 폰에 가요(열쇠 없이 읽어요). 참·거짓이 아니면 400이에요.
#[test]
fn app_hide_recents_toggle() {
    let ts = start();
    let h = ts.pc_admin();
    assert_eq!(ts.http().get("/api/v1/hello").json()["hide_recents"], false);
    for b in [json!("on"), json!(0), json!(null)] {
        assert_bad(
            &h.patch("/pc/api/settings", &json!({"app_hide_recents": b})),
            "app_hide_recents",
        );
    }
    let r = h.patch("/pc/api/settings", &json!({"app_hide_recents": true}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["app_hide_recents"], true);
    assert!(ts.state.settings.app_hide_recents());
    assert_eq!(ts.http().get("/api/v1/hello").json()["hide_recents"], true);
    assert_eq!(
        settings_events(&ts, "settings"),
        vec![
            json!({"what": "settings", "id": null, "field": "app_hide_recents",
                    "before": false, "after": true})
        ]
    );
    let r = h.patch("/pc/api/settings", &json!({"app_hide_recents": false}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(ts.http().get("/api/v1/hello").json()["hide_recents"], false);
}

#[test]
fn office_removed_while_logged_in_is_cut() {
    let ts = start();
    let office = ts.pc_office("박시험");
    assert_eq!(office.get("/pc/api/session").status, 200);
    let admin = ts.pc_admin();
    let r = admin.patch("/pc/api/settings", &json!({"office_names": []}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["office_names"], json!([]));
    let r = office.get("/pc/api/session");
    assert_eq!(r.status, 401);
    assert_eq!(r.code(), "unauthorized");
    assert_eq!(ended_why(&ts, "박시험").as_deref(), Some("role"));
    assert_eq!(office.get("/pc/api/session").status, 401);

    let r = admin.patch("/pc/api/settings", &json!({"office_names": ["박시험"]}));
    assert_eq!(r.status, 200, "{}", r.code());
    let again = ts.pc_office("박시험");
    assert_eq!(again.get("/pc/api/session").status, 200);
    ts.door.remove_person("박시험");
    ts.run(roster::sweep(&ts.state)).unwrap();
    assert_eq!(again.get("/pc/api/session").status, 401);
    assert_eq!(ended_why(&ts, "박시험").as_deref(), Some("roster"));
    // 명단에서 빠진 사람은 개통실 이름으로 넣을 수 없어요.
    let r = admin.patch("/pc/api/settings", &json!({"office_names": ["박시험"]}));
    assert_bad(&r, "office_names");
    assert_eq!(admin.get("/pc/api/session").status, 200);
}

#[test]
fn places_and_aliases() {
    let ts = start();
    // 출근 기록의 매장도 명단 사본의 `stores`에 들어가요.
    ts.work_today("김시험", "새매장");
    ts.run(roster::sweep(&ts.state)).unwrap();
    let h = ts.pc_admin();
    assert_eq!(ts.pc_office("박시험").get("/pc/api/places").status, 403);
    let v = h.get("/pc/api/places").json();
    assert_eq!(names_of(&v, "places"), ["본점", "창동", "다산"]);
    let r = h.post("/pc/api/places", &json!({"name": "새위치"}));
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    let new_id = v["place_id"].as_i64().unwrap();
    assert!((1..=2_147_483_647).contains(&new_id));
    assert_eq!(
        v,
        json!({"place_id": new_id, "name": "새위치", "sort": 3, "active": true})
    );
    let r = h.post("/pc/api/places", &json!({"name": "새위치"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "duplicate");
    assert_eq!(r.json()["error"]["field"], "name");
    let r = h.post("/pc/api/places", &json!({"name": "앞위치", "sort": -1}));
    assert_eq!(r.json()["sort"], -1);
    assert_bad(
        &h.post("/pc/api/places", &json!({"name": "반위치", "sort": 1.5})),
        "sort",
    );
    let v = h.get("/pc/api/places").json();
    assert_eq!(
        names_of(&v, "places"),
        ["앞위치", "본점", "창동", "다산", "새위치"]
    );
    let path = format!("/pc/api/places/{new_id}");
    let r = h.patch(&path, &json!({"active": false}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["active"], false);
    assert_bad(&h.patch(&path, &json!({"sort": null})), "sort");
    assert_eq!(h.patch(&path, &json!({"name": "창동"})).code(), "duplicate");
    let places = settings_events(&ts, "place");
    assert_eq!(places.len(), 3);
    assert_eq!(places[2]["field"], "active");
    // 안 쓰는 위치도 목록에 남아요.
    assert!(names_of(&h.get("/pc/api/places").json(), "places").contains(&"새위치".to_string()));

    let changdong = seed::place_id(&ts, "창동");
    let v = h.get("/pc/api/place-aliases").json();
    assert_eq!(v["unmapped"], json!(["새매장"]));
    assert_eq!(v["aliases"].as_array().unwrap().len(), 3);
    let r = h.put(
        "/pc/api/place-aliases",
        &json!({"store": "다산", "place_id": new_id}),
    );
    assert_bad(&r, "place_id");
    let r = h.put(
        "/pc/api/place-aliases",
        &json!({"store": "다산", "place_id": 999_999_999}),
    );
    assert_bad(&r, "place_id");
    let r = h.put(
        "/pc/api/place-aliases",
        &json!({"store": "새매장", "place_id": changdong}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert!(v["aliases"]
        .as_array()
        .unwrap()
        .contains(&json!({"store": "새매장", "place_id": changdong})));
    assert_eq!(v["unmapped"], json!([]));
    let r = h.put(
        "/pc/api/place-aliases",
        &json!({"store": "새매장", "place_id": null}),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["unmapped"], json!(["새매장"]));
    assert!(!v["aliases"]
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["store"] == "새매장"));
    let deleted: i64 = ts.read(|c| {
        c.query_row(
            "SELECT deleted FROM place_alias WHERE store = '새매장'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(deleted, 1);
    let r = h.put(
        "/pc/api/place-aliases",
        &json!({"store": "새매장", "place_id": changdong}),
    );
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["unmapped"], json!([]));
    assert_eq!(
        settings_events(&ts, "place_alias"),
        vec![
            json!({"what": "place_alias", "id": "새매장", "field": "place_id", "before": null, "after": changdong}),
            json!({"what": "place_alias", "id": "새매장", "field": "place_id", "before": changdong, "after": null}),
            json!({"what": "place_alias", "id": "새매장", "field": "place_id", "before": null, "after": changdong}),
        ]
    );
    let v = h.get("/pc/api/place-aliases").json();
    let stores: Vec<&str> = v["aliases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["store"].as_str().unwrap())
        .collect();
    let mut sorted = stores.clone();
    sorted.sort();
    assert_eq!(stores, sorted);
    for (b, field) in [
        (json!({"store": "", "place_id": changdong}), "store"),
        (json!({"store": "새매장"}), "place_id"),
        (json!({"store": "새매장", "place_id": "1"}), "place_id"),
    ] {
        assert_bad(&h.put("/pc/api/place-aliases", &b), field);
    }
}

#[test]
fn roster_copy() {
    let ts = start();
    let h = ts.pc_admin();
    assert_eq!(ts.pc_office("박시험").get("/pc/api/roster").status, 403);
    let r = h.get("/pc/api/roster");
    assert_eq!(r.status, 200);
    let v = r.json();
    let at: i64 = ts.read(|c| {
        c.query_row(
            "SELECT json_extract(value, '$.at') FROM local_kv WHERE key = 'roster'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(v["fetched_at"], at);
    let kim = v["staff"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "김시험")
        .unwrap();
    assert_eq!(
        *kim,
        json!({"name": "김시험", "home_store": "다산", "test": false})
    );
    assert_eq!(v["stores"], json!(["다산", "사무실(왕)", "창동"]));
    assert_eq!(v.as_object().unwrap().len(), 3);

    let fresh = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let before = fresh.door.count("roster");
    let r = fresh.pc_admin().get("/pc/api/roster");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(fresh.door.count("roster"), before + 1);
    assert_eq!(r.json()["staff"].as_array().unwrap().len(), 4);

    let down = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    down.door.set_op_mode("roster", FakeMode::NoAnswer);
    let r = down.pc_admin().get("/pc/api/roster");
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "attendance_down");
    let r = down
        .pc_admin()
        .patch("/pc/api/settings", &json!({"office_names": ["박시험"]}));
    assert_eq!(r.status, 503);
    assert_eq!(r.code(), "attendance_down");
}
