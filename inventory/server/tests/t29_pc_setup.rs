//! PC 거래처·설정·위치·짝 맞춤·명단 시험(약속 2-7, 2-13, 설계 4-1·6-3·11-2): 거래처 만들기·고치기와 기록,
//! 관리자만 보는 설정과 칸 검사, 로그인한 채로 개통실에서 빠지면 끊김, 위치와 매장 짝, 명단 사본. 시험 값은 모두
//! 지어낸 것이에요.

use goodphone_server::auth::roster;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::testkit::{seed, Http, Opts, Resp, TestServer};
use serde_json::{json, Value};
use std::time::Duration;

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

/// 점검 FLOWS-3: 거래처를 고친 답에 확인 대기 묶음 수(입고가 없는 폰이 있는 것)를 줘요. 화면이 '[확인] 때 새
/// 방법으로 정해져요'라고 알려요. [확인]은 지금처럼 그때의 거래처 방법으로 입고가를 정해요.
#[test]
fn supplier_patch_reports_pending_batches() {
    let ts = TestServer::start();
    let model = seed::model(&ts, "SM-T100N", "블랙", None, None);
    seed::model_key(&ts, "gtin", "8800000000015", model);
    ts.write(|tx| tx.execute("UPDATE model_names SET release_price = 319000", []))
        .unwrap();
    let unit = |number: &str| {
        let mut u = goodphone_server::testkit::body::unit_auto(number);
        u["gtin"] = json!("8800000000015");
        u
    };
    let sup = seed::supplier_id(&ts, "시험거래처");
    let h = ts.pc_office("박시험");
    let path = format!("/pc/api/suppliers/{sup}");
    let r = h.patch(&path, &json!({"cost_rule": "cost_wait"}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["pending_batches"], 0);
    let waiting = ts.app_batch("김시험", "0420", vec![unit("0000001"), unit("0000002")]);
    // 입고가가 모두 있는 확인 대기 묶음은 세지 않아요.
    ts.app_batch("박시험", "735190", vec![unit("0000003")]);
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET cost = 300000 WHERE number = '0000003'",
            [],
        )
    })
    .unwrap();
    let r = h.patch(&path, &json!({"cost_rule": "release_price"}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["cost_rule"], "release_price");
    assert_eq!(r.json()["pending_batches"], 1);
    // 다른 칸만 고쳐도 같은 수를 줘요.
    assert_eq!(
        h.patch(&path, &json!({"default_carrier": "KT"})).json()["pending_batches"],
        1
    );
    let r = h.post(&format!("/pc/api/batches/{waiting}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["cost_wait_count"], 0);
    let costs: Vec<(Option<i64>, i64)> = ts.read(|c| {
        let mut stmt = c
            .prepare("SELECT cost, cost_auto FROM units WHERE number IN ('0000001', '0000002')")
            .unwrap();
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        rows
    });
    assert_eq!(costs, vec![(Some(319_000), 1), (Some(319_000), 1)]);
    assert_eq!(
        h.patch(&path, &json!({"cost_rule": "cost_wait"})).json()["pending_batches"],
        0
    );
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

const MINUTE: Duration = Duration::from_secs(60);

/// 화면이 '방금 손댔어요'를 알리는 요청(`POST session/active`).
fn ping(h: &Http) -> Resp {
    h.post("/pc/api/session/active", &json!({}))
}

/// 새 화면이 로그인하자마자 하는 것처럼, 손댄 것을 한 번 알린 세션.
fn pinged(h: Http) -> Http {
    let r = ping(&h);
    assert_eq!(r.status, 200, "{}", r.code());
    h
}

/// 그 이름의 PC 세션 가운데 `idle`로 끝난 것의 수.
fn idle_ended(ts: &TestServer, name: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM sessions WHERE name = ?1 AND scope = 'pc' AND ended_why = 'idle'",
            [name],
            |r| r.get(0),
        )
        .unwrap()
    })
}

/// 그 이름의 가장 최근 세션의 (만든 때, 마지막으로 손댄 때).
fn used(ts: &TestServer, name: &str) -> (i64, i64) {
    ts.read(|c| {
        c.query_row(
            "SELECT created_at, last_used_at FROM sessions WHERE name = ?1
             ORDER BY session_id DESC LIMIT 1",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    })
}

/// 자동 로그아웃은 서버도 지켜요(안티 직원 점검 AUTH-1): 관리자는 처음 값(켜짐 · 30분)이라, 화면이 손댄 것을 더
/// 알리지 않은 채 30분 + 여유 2분이 넘으면 어느 주소든 401이고 그 세션이 `idle`로 끝나요. 탭을 닫고 떠난 PC에서
/// 주소를 직접 쳐도, 화면의 '마지막으로 손댄 때'를 지워도 들어가지 못해요.
#[test]
fn idle_logout_is_enforced_by_the_server() {
    let ts = start();
    // 로그인한 그 순간(시계가 그대로)에 알려도 '알린 세션'이에요.
    let a = pinged(ts.pc_admin());
    let (made, at) = used(&ts, "관리자");
    assert_eq!(at, made + 1, "알린 때는 만든 때보다 늘 뒤예요");
    let b = pinged(ts.pc_admin());
    assert_eq!(a.get("/pc/api/session").status, 200);
    assert_eq!(b.get("/pc/api/slips").status, 200);
    ts.advance(32 * MINUTE);
    assert_eq!(a.get("/pc/api/session").status, 200, "30분 + 여유 2분까지는 돼요");
    ts.advance(Duration::from_millis(2));
    let r = b.get("/pc/api/slips");
    assert_eq!((r.status, r.code()), (401, "unauthorized".to_string()));
    assert_eq!(ended_why(&ts, "관리자").as_deref(), Some("idle"));
    let r = a.get("/pc/api/session");
    assert_eq!((r.status, r.code()), (401, "unauthorized".to_string()));
    assert_eq!(idle_ended(&ts, "관리자"), 2);
    // 끝난 세션은 손댄 것을 알려도 되살아나지 않아요.
    assert_eq!(ping(&a).status, 401);
    assert_eq!(a.get("/pc/api/session").status, 401);
}

/// 화면이 손댄 것을 알리면(`POST session/active`) 그때부터 다시 세요. 30초마다 저절로 읽는 것(`GET session` 등)은
/// 손댄 것이 아니라서 늘리지 않아요. 손 놓은 지 오래된 세션은 알림으로도 되살리지 못해요.
#[test]
fn idle_logout_counts_only_the_ping() {
    let ts = start();
    let h = pinged(ts.pc_admin());
    let (t0, _) = used(&ts, "관리자");
    ts.advance(20 * MINUTE);
    let r = ping(&h);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json(), json!({}));
    assert_eq!(used(&ts, "관리자").1, t0 + 20 * 60_000);
    ts.advance(20 * MINUTE);
    assert_eq!(h.get("/pc/api/session").status, 200, "20분에 알렸으니 40분에도 돼요");
    assert_eq!(h.get("/pc/api/slips").status, 200);
    assert_eq!(used(&ts, "관리자").1, t0 + 20 * 60_000, "읽기는 늘리지 않아요");
    // 30초마다 읽기만 하면 마지막 알림(20분)에서 32분이 넘는 때 끊겨요.
    let mut cut_at = None;
    for step in 1..=66 {
        ts.advance(Duration::from_secs(30));
        if h.get("/pc/api/session").status == 401 {
            cut_at = Some(step);
            break;
        }
    }
    // 40분 + 12분 30초 = 마지막 알림에서 32분 30초.
    assert_eq!(cut_at, Some(25));
    assert_eq!(ended_why(&ts, "관리자").as_deref(), Some("idle"));
    // 바꾸는 요청이라 `Origin`이 있어야 하고, 쿠키가 없으면 401이에요.
    let fresh = pinged(ts.pc_admin());
    assert_eq!(ping(&fresh.without_header("Origin")).code(), "bad_origin");
    assert_eq!(ping(&ts.pc()).status, 401);
    // 손 놓은 지 33분인 세션은 알림으로 되살아나지 않아요.
    ts.advance(33 * MINUTE);
    assert_eq!(ping(&fresh).status, 401);
    assert_eq!(idle_ended(&ts, "관리자"), 2);
}

/// 서버는 화면이 손댄 것을 한 번이라도 알린 세션만 세요. 한 번도 알리지 않은 세션(서버를 업데이트하기 전부터 열려
/// 있던 옛 화면은 알릴 줄 몰라요)은 서버가 끊지 않아요: 그 화면이 일하는 중에 30분마다 로그아웃되지 않게요. 그런
/// 화면은 예전처럼 화면이 스스로 로그아웃하고, 새로 고쳐서 한 번 알리면 그때부터 서버도 세요.
#[test]
fn idle_logout_waits_for_the_first_ping() {
    let ts = start();
    let old = ts.pc_admin();
    let (made, at) = used(&ts, "관리자");
    assert_eq!(at, made, "알리지 않은 세션은 만든 때 그대로예요");
    ts.advance(33 * MINUTE);
    assert_eq!(old.get("/pc/api/session").status, 200, "알린 적 없는 세션은 끊지 않아요");
    ts.advance(5 * 60 * MINUTE);
    assert_eq!(old.get("/pc/api/slips").status, 200);
    assert_eq!(idle_ended(&ts, "관리자"), 0);
    // 화면을 새로 고쳐 처음 알리면(늦었어도 받아요) 그때부터 세요.
    let r = ping(&old);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(used(&ts, "관리자").1, made + (33 + 300) * 60_000);
    ts.advance(32 * MINUTE);
    assert_eq!(old.get("/pc/api/session").status, 200);
    ts.advance(Duration::from_millis(1));
    assert_eq!(old.get("/pc/api/session").status, 401);
    assert_eq!(ended_why(&ts, "관리자").as_deref(), Some("idle"));
    // 12시간 기한은 알리지 않은 세션에도 그대로예요.
    let never = ts.pc_admin();
    ts.advance(12 * 60 * MINUTE);
    assert_eq!(never.get("/pc/api/session").status, 401);
    assert_eq!(idle_ended(&ts, "관리자"), 1);
}

/// 자동 로그아웃을 껐으면 서버도 끊지 않아요(로그인 그대로, 12시간 기한만). 개통실·직원은 처음 값이 꺼짐이고, 켜면
/// 고른 시간(10분) + 여유 2분 뒤에 끊겨요. 쓰기 멈춤 중에는 손댄 것을 적지 못하니 끊지 않고, 그동안 알린 것은 서버가
/// 기억해 뒀다가 멈춤이 풀리면 그때부터 세요.
#[test]
fn idle_logout_follows_the_role_setting() {
    let ts = start();
    let admin = pinged(ts.pc_admin());
    let r = admin.patch("/pc/api/settings", &json!({"admin_idle_logout": false}));
    assert_eq!(r.status, 200, "{}", r.code());
    ts.advance(11 * 60 * MINUTE);
    assert_eq!(admin.get("/pc/api/session").status, 200, "껐으면 11시간 뒤에도 돼요");
    assert_eq!(admin.get("/pc/api/slips").status, 200);
    // 12시간 기한은 그대로예요.
    ts.advance(60 * MINUTE);
    assert_eq!(admin.get("/pc/api/session").status, 401);
    assert_eq!(idle_ended(&ts, "관리자"), 0);

    // 개통실·직원: 처음엔 꺼져 있어 13분(그리고 3시간) 손 놓아도 그대로예요.
    let office = pinged(ts.pc_office("박시험"));
    let staff = pinged(ts.pc_staff("김시험"));
    ts.advance(13 * MINUTE);
    assert_eq!(office.get("/pc/api/session").status, 200);
    ts.advance(3 * 60 * MINUTE);
    assert_eq!(office.get("/pc/api/session").status, 200);
    assert_eq!(staff.get("/pc/api/session").status, 200);
    // 켜고 10분으로 고르면: 방금 손댄(알린) 개통실은 12분까지 되고, 그 뒤에 끊겨요. 3시간 넘게 손 놓은 직원은 바로 끊겨요.
    assert_eq!(ping(&office).status, 200);
    let admin = pinged(ts.pc_admin());
    let r = admin.patch(
        "/pc/api/settings",
        &json!({"admin_idle_logout": true, "office_staff_idle_logout": true,
                "idle_logout_minutes": 10}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(office.get("/pc/api/session").status, 200);
    assert_eq!(staff.get("/pc/api/session").status, 401);
    assert_eq!(ended_why(&ts, "김시험").as_deref(), Some("idle"));
    ts.advance(12 * MINUTE);
    assert_eq!(office.get("/pc/api/lists").status, 200);
    ts.advance(MINUTE);
    let r = office.get("/pc/api/lists");
    assert_eq!((r.status, r.code()), (401, "unauthorized".to_string()));
    assert_eq!(ended_why(&ts, "박시험").as_deref(), Some("idle"));
    // 관리자도 같은 시간(10분)을 써요.
    assert_eq!(admin.get("/pc/api/session").status, 401);
    assert_eq!(idle_ended(&ts, "관리자"), 1);

    // 쓰기 멈춤 중에는 끊지 않고, 알림을 DB에 적지도 않아요. 그동안 손댄 것은 서버가 기억해 뒀다가 멈춤이 풀리면
    // 그때부터 세요(새 눈 점검 AUTH-1: 멈춤이 고른 시간 + 2분보다 길면, 그동안 계속 일하던 사람도 풀리자마자 끊겨
    // 적던 접수가 지워졌어요). 그동안 손대지 않은 세션은 풀리면 끊겨요.
    let busy = pinged(ts.pc_admin());
    let away = pinged(ts.pc_admin());
    let at = used(&ts, "관리자").1;
    let written_after = |ts: &TestServer| -> i64 {
        ts.read(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM sessions WHERE name = '관리자' AND last_used_at > ?1",
                [at],
                |r| r.get(0),
            )
            .unwrap()
        })
    };
    ts.state.mode.set_moving(true);
    for _ in 0..2 {
        ts.advance(11 * MINUTE);
        let r = ping(&busy);
        assert_eq!(r.status, 200, "{}", r.code());
        assert_eq!(r.json(), json!({}));
    }
    assert_eq!(written_after(&ts), 0, "쓰기 멈춤 중에는 아무것도 적지 않아요");
    assert_eq!(busy.get("/pc/api/session").status, 200);
    assert_eq!(away.get("/pc/api/session").status, 200, "멈춤 중에는 끊지 않아요");
    ts.state.mode.set_moving(false);
    assert_eq!(busy.get("/pc/api/session").status, 200, "멈춤 동안 손댔으면 풀린 뒤에도 이어져요");
    assert_eq!(busy.get("/pc/api/slips").status, 200);
    assert_eq!(away.get("/pc/api/session").status, 401, "멈춤 동안 손대지 않았으면 풀린 뒤 끊겨요");
    assert_eq!(idle_ended(&ts, "관리자"), 2);
    // 기억한 때(멈춤 중 마지막 알림)에서 12분까지 되고, 더 알리지 않으면 그 뒤에 끊겨요.
    ts.advance(12 * MINUTE);
    assert_eq!(busy.get("/pc/api/session").status, 200);
    ts.advance(MINUTE);
    assert_eq!(busy.get("/pc/api/session").status, 401);
    assert_eq!(idle_ended(&ts, "관리자"), 3);
    // 멈춤 전에 이미 손 놓은 지 오래된 세션은 멈춤 동안 알려도 되살아나지 않아요.
    let stale = pinged(ts.pc_admin());
    ts.advance(13 * MINUTE);
    ts.state.mode.set_moving(true);
    assert_eq!(ping(&stale).status, 200);
    assert_eq!(stale.get("/pc/api/session").status, 200);
    ts.state.mode.set_moving(false);
    assert_eq!(stale.get("/pc/api/session").status, 401);
    assert_eq!(idle_ended(&ts, "관리자"), 4);
    // 풀린 뒤 처음 알리면 DB에 적고, 그때부터는 전처럼 DB의 때로 세요.
    let back = pinged(ts.pc_admin());
    ts.state.mode.set_moving(true);
    ts.advance(5 * MINUTE);
    assert_eq!(ping(&back).status, 200);
    ts.state.mode.set_moving(false);
    ts.advance(5 * MINUTE);
    assert_eq!(ping(&back).status, 200);
    assert_eq!(used(&ts, "관리자").1, used(&ts, "관리자").0 + 10 * 60_000);
    ts.advance(12 * MINUTE);
    assert_eq!(back.get("/pc/api/session").status, 200);
    ts.advance(MINUTE);
    assert_eq!(back.get("/pc/api/session").status, 401);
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

/// APIFUZZ-4: 터무니없이 큰 순서를 받아 두면 그 뒤로 순서 없이 위치를 더할 때마다 500이었어요(가장 큰 순서 + 1이 넘쳐요).
/// 그런 순서는 처음부터 받지 않아요.
#[test]
fn place_order_stays_in_range() {
    let ts = start();
    let h = ts.pc_admin();
    let path = format!("/pc/api/places/{}", seed::place_id(&ts, "창동"));
    for sort in [i64::MAX, i64::MIN, 1_000_000_001, -1_000_000_001] {
        let r = h.post("/pc/api/places", &json!({"name": "먼위치", "sort": sort}));
        assert_bad(&r, "sort");
        assert_bad(&h.patch(&path, &json!({ "sort": sort })), "sort");
    }
    let r = h.post("/pc/api/places", &json!({"name": "새위치"}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["sort"], 3);
    let r = h.patch(&path, &json!({"sort": 1_000_000_000}));
    assert_eq!(r.status, 200, "{}", r.code());
    let r = h.post("/pc/api/places", &json!({"name": "맨끝위치"}));
    assert_eq!(r.status, 200, "{}", r.code());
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

/// 글 목록 칸에 그 글이 있는지.
fn has(v: &Value, list: &str, text: &str) -> bool {
    v[list].as_array().unwrap().iter().any(|x| x == text)
}

/// [명단 새로 받기](`POST roster/refresh`, 관리자, 실무자 점검 DOOR-3): 출퇴근에 새로 넣은 사람·매장은 다음 명단
/// 받기까지 사본에 없어서 개통실 고르기·매장 짝에 보이지 않아요. 관리자가 누르면 지금 다시 받아요. 입구가 안 되면 503
/// `attendance_down`이고 예전 사본은 그대로예요.
#[test]
fn roster_refresh() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ts.run(roster::sweep(&ts.state)).unwrap();
    let admin = ts.pc_admin();
    let office = ts.pc_office("박시험");
    let old = admin.get("/pc/api/roster").json();
    ts.door.add_person("새직원", Some("246813"), Some("새매장"));
    ts.advance(5 * MINUTE);
    // 다시 받기 전에는 예전 사본 그대로예요(읽기는 입구를 부르지 않아요).
    let before = ts.door.count("roster");
    assert_eq!(admin.get("/pc/api/roster").json(), old);
    assert!(!names_of(&old, "staff").contains(&"새직원".to_string()));
    assert!(!has(&admin.get("/pc/api/place-aliases").json(), "unmapped", "새매장"));
    assert_bad(
        &admin.patch("/pc/api/settings", &json!({"office_names": ["박시험", "새직원"]})),
        "office_names",
    );
    assert_eq!(ts.door.count("roster"), before);
    // 개통실은 못 해요. 모르는 칸은 400이에요.
    let r = office.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!((r.status, r.code()), (403, "forbidden".to_string()));
    assert_bad(&admin.post("/pc/api/roster/refresh", &json!({"x": 1})), "x");
    assert_eq!(ts.door.count("roster"), before);

    let r = admin.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let mut v = r.json();
    assert_eq!(ts.door.count("roster"), before + 1);
    // 답은 `GET roster`와 같은 모양에 이번에 끊은 수(`ended`)를 더한 것이에요(3차 점검 A5-setup-1).
    assert_eq!(v.as_object().unwrap().len(), 4);
    assert_eq!(v["ended"], 0);
    v.as_object_mut().unwrap().remove("ended");
    assert!(names_of(&v, "staff").contains(&"새직원".to_string()));
    assert!(has(&v, "stores", "새매장"));
    assert_eq!(v["fetched_at"], ts.state.clock.now_ms());
    assert_eq!(admin.get("/pc/api/roster").json(), v);
    assert!(has(&admin.get("/pc/api/place-aliases").json(), "unmapped", "새매장"));
    // 이제 새 사람을 개통실로 고를 수 있고, 로그인해 있던 개통실 사람은 그대로예요.
    let r = admin.patch("/pc/api/settings", &json!({"office_names": ["박시험", "새직원"]}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(office.get("/pc/api/session").status, 200);

    // 입구가 안 되면 503이고 예전 사본은 그대로예요.
    ts.door.add_person("더새직원", Some("246813"), Some("더새매장"));
    ts.door.set_op_mode("roster", FakeMode::NoAnswer);
    let r = admin.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!((r.status, r.code()), (503, "attendance_down".to_string()));
    assert_eq!(admin.get("/pc/api/roster").json(), v);
    // 쓰기 멈춤이면 그 503이에요(입구를 부르지 않아요).
    ts.door.set_op_mode("roster", FakeMode::Normal);
    let before = ts.door.count("roster");
    ts.state.mode.set_moving(true);
    let r = admin.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!((r.status, r.code()), (503, "moving".to_string()));
    ts.state.mode.set_moving(false);
    assert_eq!(ts.door.count("roster"), before);
    assert_eq!(admin.get("/pc/api/roster").json(), v);
}

/// 3차 점검 A5-setup-1 · A10-docs-2: [명단 새로 받기]는 출퇴근 명단에 같은 세대 값으로 남은 사람(마지막 근무일이 오늘이나
/// 앞날인 '퇴사 예정')의 로그인을 끊지 않아요. 비밀번호를 바꿔 세대 값이 달라지면 끊겨요. 답의 `ended`는 이번에 끊은
/// 로그인 수라서 PC가 '로그인 ○개를 끊었어요'·'이번에 새로 끊은 로그인은 없어요'를 보여 줄 수 있어요.
#[test]
fn roster_refresh_tells_how_many_it_ended() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ts.run(roster::sweep(&ts.state)).unwrap();
    let admin = ts.pc_admin();
    let office = ts.pc_office("박시험");
    // 명단에 같은 세대 값으로 남아 있으면 눌러도 그대로예요.
    let r = admin.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["ended"], 0);
    assert_eq!(ended_why(&ts, "박시험"), None);
    assert_eq!(office.get("/pc/api/session").status, 200);
    // 비밀번호를 바꾸면(세대 값이 달라져요) 그 사람의 로그인이 끊겨요.
    ts.door.set_pin("박시험", "864209");
    let r = admin.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["ended"], 1);
    assert_eq!(ended_why(&ts, "박시험").as_deref(), Some("roster"));
    assert_eq!(office.get("/pc/api/session").status, 401);
    // 다시 눌러도 더 끊을 것이 없고, 관리자 로그인은 그대로예요.
    let r = admin.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["ended"], 0);
}

/// 3차 점검 새 눈 A5-setup-1: `ended`는 누를 때 아직 쓸 수 있던 로그인(열쇠)만 세요. 기한(12시간)이 지나 이미 못 쓰는
/// PC 로그인과 승인 대기표도 같이 끝내지만 세지는 않아요(매일 PC에 로그인하던 사람이 빠지면 지난 로그인까지 세어
/// 수가 크게 부풀었어요).
#[test]
fn roster_refresh_counts_only_live_logins() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ts.run(roster::sweep(&ts.state)).unwrap();
    let yesterday = ts.pc_office("박시험");
    ts.advance(Duration::from_millis(
        u64::try_from(goodphone_server::limits::PC_SESSION_MS).unwrap() + 1,
    ));
    assert_eq!(yesterday.get("/pc/api/session").status, 401);
    let today = ts.pc_office("박시험");
    let admin = ts.pc_admin();
    // 다른 브라우저에서 승인을 기다리는 대기표도 하나 있어요(로그인은 아니에요).
    let (home_store, gen) = ts.door.who("박시험").unwrap();
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO devices(kind, install_id, person, state, first_seen_at, last_seen_at)
             VALUES ('pc', 'wait-browser', '박시험', 'pending', ?1, ?1)",
            [now],
        )?;
        let device_id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO sessions(token_hash, kind, scope, device_id, name, gen, role, home_store,
                 created_at, last_used_at, expires_at)
             VALUES ('hash-wait-pc', 'wait', 'pc', ?1, '박시험', ?2, 'office', ?3, ?4, ?4, ?5)",
            rusqlite::params![device_id, gen, home_store, now, now + 60_000],
        )
    })
    .unwrap();
    ts.door.set_pin("박시험", "864209");
    let r = admin.post("/pc/api/roster/refresh", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["ended"], 1);
    // 세지 않은 것도 모두 끝냈어요.
    let open: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM sessions WHERE name = '박시험' AND ended_at IS NULL",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(open, 0);
    assert_eq!(today.get("/pc/api/session").status, 401);
}
