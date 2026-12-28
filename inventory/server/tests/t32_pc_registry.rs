//! PC 주소 등록부 시험(약속 2-7·2-8, 설계 11-6): `/pc/api`의 줄(1단계 49 + 2단계 + 판매 ① + 판매 ② + 판매 ③ + 폰클 들여오기·대량입고 파일 + 판매 ④ 단가표 + 붙여넣기 입고)이 약속의 표와 같고, 모든 주소가 `Origin` →
//! 쓰기 멈춤 → 세션 → 역할 → 자리 값 차례로 막고, 모든 답에 공통 머리글이 붙어요. 시험 서버의 PC 명령 셋, PC로
//! 일한 뒤에도 앱 API에 입고가·결제가 없음, PC 로그인 뒤 로그·답에 비밀이 없음도 봐요. 시험 값은 모두 지어낸
//! 것이에요.

use goodphone_server::ids;
use goodphone_server::pc;
use goodphone_server::testkit::{body, seed, Http, Resp, TestServer};
use serde_json::{json, Value};

const ROUTES: [&str; 119] = [
    "POST /login",
    "POST /login/wait",
    "POST /logout",
    "GET /session",
    "POST /session/active",
    "GET /lists",
    "GET /batches",
    "GET /batches/{batch_id}",
    "PATCH /batches/{batch_id}",
    "POST /batches/{batch_id}/confirm",
    "POST /batches/{batch_id}/reject",
    "POST /batches/{batch_id}/carrier",
    "POST /batches/{batch_id}/pk-done",
    "POST /units/{unit_id}/remove",
    "PATCH /units/{unit_id}",
    "GET /units/{unit_id}/model",
    "POST /units/{unit_id}/model",
    "GET /models",
    "POST /model-names",
    "PATCH /model-names/{model_name_id}",
    "POST /model-names/{model_name_id}/fill-cost",
    "POST /models",
    "PATCH /models/{model_id}",
    "GET /models/{model_id}/keys",
    "POST /model-keys",
    "POST /model-keys/forget",
    "POST /models/import",
    "GET /observations",
    "GET /suppliers",
    "POST /suppliers",
    "PATCH /suppliers/{supplier_id}",
    "GET /cost-wait",
    "POST /cost-wait/apply",
    "POST /cost-wait/paste",
    "POST /lookup",
    "GET /settings",
    "PATCH /settings",
    "GET /places",
    "POST /places",
    "PATCH /places/{place_id}",
    "GET /place-aliases",
    "PUT /place-aliases",
    "GET /roster",
    "POST /roster/refresh",
    "GET /devices",
    "POST /devices/{device_id}/approve",
    "POST /devices/{device_id}/reject",
    "POST /devices/{device_id}/release",
    "POST /devices/{device_id}/share",
    "POST /batches/{batch_id}/undo-confirm",
    "POST /batches/{batch_id}/undo-reject",
    "POST /units/{unit_id}/undo-reject",
    "GET /status",
    "POST /update-now",
    "GET /address-qr.svg",
    // 2단계 약속 3-1: 한 대 버튼 다섯.
    "POST /units/{unit_id}/return",
    "POST /units/{unit_id}/lost",
    "POST /units/{unit_id}/cancel-send",
    "POST /units/{unit_id}/cancel-out",
    "POST /units/{unit_id}/place",
    // 2단계 약속 3-1: 이동 목록·보기, 확인할 것.
    "GET /moves",
    "GET /moves/{move_id}",
    "GET /checks",
    "POST /checks/{check_id}/done",
    // 2단계 약속 3-1·3-2: 모델별 현황.
    "GET /stock",
    "GET /stock/units",
    // 2단계 약속 3-1: 재고조사.
    "GET /stocktakes",
    "GET /stocktakes/{stocktake_id}",
    // 판매 ① 약속 3-1.
    "GET /sales/data",
    "GET /sales/admin",
    "GET /sales/detail",
    "GET /sales/runs",
    "GET /sales/changes",
    "POST /sales/fetch",
    "PUT /sales/admin/{key}",
    "GET /sales/source",
    "PUT /sales/source",
    // 판매 ② 약속 3장.
    "POST /slips",
    "GET /slips/mine",
    "GET /slips/serial",
    "GET /slips/lists",
    "GET /slips/{no}",
    "GET /slips/{no}/form",
    "GET /slips",
    "POST /slips/{no}/resend",
    "GET /ledger",
    "PUT /ledger",
    "POST /ledger/key",
    "POST /ledger/key/put",
    "GET /ledger/names",
    "PUT /ledger/names/{kind}",
    "POST /ledger/lists/fetch",
    "GET /forms/kit",
    "PUT /forms/kit",
    "GET /forms/status",
    "POST /forms/bg/fetch",
    "GET /forms/checks",
    "PUT /forms/checks/{doc}/{page}",
    "GET /forms/conf",
    "PUT /forms/conf",
    "GET /notice/kit",
    "PUT /notice/kit",
    "POST /pk-import/preview",
    "POST /pk-import/commit",
    "GET /pk-import",
    "POST /pk-import/{import_id}/undo",
    "POST /pk-file",
    "POST /price-tables",
    "GET /price-tables",
    "POST /price-tables/{table_id}/use",
    "GET /price",
    "GET /price/conf",
    "PUT /price/conf",
    "GET /intake/lists",
    "POST /intake/read",
    "GET /intake/models",
    "POST /intake/photo",
    "POST /intake",
    "POST /intake/fill",
];

/// 관리자만 되는 43줄.
const ADMIN_ONLY: [&str; 43] = [
    "GET /settings",
    "PATCH /settings",
    "GET /places",
    "POST /places",
    "PATCH /places/{place_id}",
    "GET /place-aliases",
    "PUT /place-aliases",
    "GET /roster",
    "POST /roster/refresh",
    "GET /devices",
    "POST /devices/{device_id}/approve",
    "POST /devices/{device_id}/reject",
    "POST /devices/{device_id}/release",
    "POST /devices/{device_id}/share",
    "POST /batches/{batch_id}/undo-confirm",
    "POST /batches/{batch_id}/undo-reject",
    "POST /units/{unit_id}/undo-reject",
    "GET /status",
    "POST /update-now",
    "POST /units/{unit_id}/cancel-out",
    "PUT /sales/admin/{key}",
    "GET /sales/source",
    "PUT /sales/source",
    "POST /slips/{no}/resend",
    "GET /ledger",
    "PUT /ledger",
    "POST /ledger/key",
    "POST /ledger/key/put",
    "GET /ledger/names",
    "PUT /ledger/names/{kind}",
    "POST /ledger/lists/fetch",
    "PUT /forms/kit",
    "PUT /forms/conf",
    "PUT /notice/kit",
    "POST /pk-import/preview",
    "POST /pk-import/commit",
    "GET /pk-import",
    "POST /pk-import/{import_id}/undo",
    "POST /price-tables",
    "GET /price-tables",
    "POST /price-tables/{table_id}/use",
    "GET /price/conf",
    "PUT /price/conf",
];

/// 쓰기 멈춤에도 읽기로 치는 `POST`들.
const READ_POSTS: [&str; 8] = [
    "POST /session/active",
    "POST /lookup",
    "POST /models/import",
    "POST /cost-wait/paste",
    "POST /pk-import/preview",
    "POST /pk-file",
    "POST /intake/read",
    "POST /intake/photo",
];

const BAD_IMG: &str = "<img src=x onerror=window.__gp_pwned=1>거래처";
const BAD_NOTE: &str = "<script>window.__gp_pwned=2</script>";
const BAD_REASON: &str = "<img src=x onerror=window.__gp_pwned=3>사유";

fn split(route: &str) -> (&str, &str) {
    route.split_once(' ').unwrap()
}

/// 자리 값을 채운 주소: `{batch_id}`는 `batch`, 나머지는 `num`.
fn fill(path: &str, batch: &str, num: &str) -> String {
    let mut out = String::new();
    let mut rest = path;
    while let Some(at) = rest.find('{') {
        out.push_str(&rest[..at]);
        let end = rest[at..].find('}').unwrap() + at;
        out.push_str(if &rest[at..=end] == "{batch_id}" {
            batch
        } else {
            num
        });
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    format!("/pc/api{out}")
}

/// 그 메서드로 본문 `{}`(GET은 본문 없음)를 보내요.
fn send(h: &Http, method: &str, path: &str) -> Resp {
    let empty = json!({});
    match method {
        "GET" => h.get(path),
        "POST" => h.post(path, &empty),
        "PATCH" => h.patch(path, &empty),
        "PUT" => h.put(path, &empty),
        other => panic!("모르는 메서드 {other}"),
    }
}

fn assert_code(r: &Resp, status: u16, code: &str, what: &str) {
    assert_eq!(r.status, status, "{what}");
    assert_eq!(r.code(), code, "{what}");
}

#[test]
fn route_list_is_the_contract_table() {
    let mut got: Vec<String> = pc::route_list()
        .into_iter()
        .map(|(m, p)| format!("{m} {p}"))
        .collect();
    got.sort();
    let mut want: Vec<String> = ROUTES.iter().map(|r| r.to_string()).collect();
    want.sort();
    assert_eq!(got, want);
}

#[test]
fn every_pc_route_guards_in_order() {
    let ts = TestServer::start();
    let uuid = ids::new_uuid_v4();
    // ① 쿠키·Origin 없음.
    let bare = ts.http();
    for route in ROUTES {
        let (m, p) = split(route);
        let r = send(&bare, m, &fill(p, &uuid, "1"));
        if m == "GET" {
            assert_code(&r, 401, "unauthorized", route);
        } else {
            assert_code(&r, 403, "bad_origin", route);
        }
    }
    // ② Origin 있음 + 쿠키 없음 + 옮기는 중.
    let origin = ts.pc();
    ts.state.mode.set_moving(true);
    for route in ROUTES {
        let (m, p) = split(route);
        let r = send(&origin, m, &fill(p, &uuid, "1"));
        if m == "GET" || READ_POSTS.contains(&route) {
            assert_code(&r, 401, "unauthorized", route);
        } else {
            assert_code(&r, 503, "moving", route);
        }
    }
    ts.state.mode.set_moving(false);
    // ③ 개통실 쿠키 → 관리자 전용은 403.
    let office = ts.pc_office("박시험");
    for route in ADMIN_ONLY {
        let (m, p) = split(route);
        let r = send(&office, m, &fill(p, &uuid, "1"));
        assert_code(&r, 403, "forbidden", route);
    }
    // ④ 관리자 쿠키 + 틀린 자리 값 → 404.
    let admin = ts.pc_admin();
    let mut checked = 0;
    for route in ROUTES.iter().filter(|r| r.contains('{')) {
        let (m, p) = split(route);
        for num in ["abc", "0"] {
            let r = send(&admin, m, &fill(p, "not-a-uuid", num));
            assert_code(&r, 404, "not_found", &format!("{route} {num}"));
            checked += 1;
        }
    }
    assert_eq!(checked, 2 * 39);
}

/// 직원 세션이 되는 주소(약속 3-1·4-2): 세션·손댄 알림·나가기·로그인 둘과 판매 읽기 넷(바뀐 것은 화면 U2), 판매 ② 접수
/// 다섯(약속 3장), 판매 ③ 서식지 읽기 넷과 다시 인쇄 값, 판매 ④ 상담용 단가표 받기, [입고하기](붙여넣기 입고).
const STAFF_OK: [&str; 26] = [
    "POST /login",
    "POST /login/wait",
    "POST /logout",
    "GET /session",
    "POST /session/active",
    "GET /sales/data",
    "GET /sales/admin",
    "GET /sales/detail",
    "GET /sales/changes",
    "POST /slips",
    "GET /slips/mine",
    "GET /slips/serial",
    "GET /slips/lists",
    "GET /slips/{no}",
    "GET /slips/{no}/form",
    "GET /forms/kit",
    "GET /forms/status",
    "GET /forms/checks",
    "GET /forms/conf",
    "GET /notice/kit",
    "GET /price",
    "GET /intake/lists",
    "POST /intake/read",
    "GET /intake/models",
    "POST /intake/photo",
    "POST /intake",
];

#[test]
fn staff_cookie_forbidden_everywhere_but_sales() {
    let ts = TestServer::start();
    let uuid = ids::new_uuid_v4();
    let staff = ts.pc_staff("김시험");
    for route in ROUTES.iter().filter(|r| !STAFF_OK.contains(r)) {
        let (m, p) = split(route);
        let r = send(&staff, m, &fill(p, &uuid, "1"));
        assert_code(&r, 403, "forbidden", route);
    }
    // 직원 주소는 문지기를 지나요(나가기는 세션을 끝내니 맨 끝에).
    for route in [
        "GET /session",
        "POST /session/active",
        "GET /sales/data",
        "GET /sales/admin",
        "GET /sales/detail",
        "GET /sales/changes",
        "GET /slips/mine",
        "GET /slips/serial",
        "GET /slips/lists",
        "GET /slips/{no}",
        "GET /slips/{no}/form",
        "GET /forms/kit",
        "GET /forms/status",
        "GET /forms/checks",
        "GET /forms/conf",
        "GET /notice/kit",
        "GET /price",
        "POST /slips",
        "GET /intake/lists",
        "POST /intake/read",
        "GET /intake/models",
        "POST /intake/photo",
        "POST /intake",
    ] {
        let (m, p) = split(route);
        let r = send(&staff, m, &fill(p, &uuid, "1"));
        assert!(
            r.status != 401 && r.status != 403,
            "{route}: {} {}",
            r.status,
            r.code()
        );
    }
    assert_eq!(send(&staff, "POST", "/pc/api/logout").status, 200);
    assert_eq!(send(&staff, "GET", "/pc/api/session").status, 401);
}

fn assert_api_headers(ts: &TestServer, r: &Resp, status: u16) {
    assert_eq!(r.status, status);
    assert_eq!(
        r.header("content-type").as_deref(),
        Some("application/json; charset=utf-8"),
        "{status}"
    );
    let epoch = ts.http().get("/api/v1/hello").json()["epoch"].clone();
    assert_eq!(
        r.header("x-gp-epoch").map(Value::from),
        Some(epoch),
        "{status}"
    );
    assert!(
        r.header("x-gp-now")
            .is_some_and(|v| v.parse::<i64>().is_ok()),
        "{status}"
    );
    assert_eq!(
        r.header("cache-control").as_deref(),
        Some("no-store"),
        "{status}"
    );
    assert_eq!(
        r.header("x-robots-tag").as_deref(),
        Some("noindex, nofollow"),
        "{status}"
    );
}

#[test]
fn every_pc_answer_has_the_headers() {
    let ts = TestServer::start();
    let office = ts.pc_office("박시험");
    assert_api_headers(&ts, &office.get("/pc/api/session"), 200);
    assert_api_headers(&ts, &ts.pc().get("/pc/api/session"), 401);
    assert_api_headers(&ts, &ts.http().post("/pc/api/lookup", &json!({})), 403);
    assert_api_headers(&ts, &office.get("/pc/api/nope"), 404);
    assert_api_headers(&ts, &office.request("DELETE", "/pc/api/session"), 405);
    let confirmed = seed::batch(
        &ts,
        "본점",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-04",
    );
    let r = office.post(&format!("/pc/api/batches/{confirmed}/confirm"), &json!({}));
    assert_eq!(r.code(), "bad_state");
    assert_api_headers(&ts, &r, 409);
    let big = vec![b' '; 1_048_577];
    let r = office.post_raw("/pc/api/lookup", &big);
    assert_eq!(r.code(), "too_large");
    assert_api_headers(&ts, &r, 413);
}

/// 가장 큰 대기 PC 기기 번호.
fn pending_pc(ts: &TestServer) -> Option<i64> {
    ts.read(|c| {
        c.query_row(
            "SELECT MAX(device_id) FROM devices WHERE kind = 'pc' AND state = 'pending'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    })
}

#[test]
fn testkit_commands_for_the_pc() {
    let ts = TestServer::start();
    assert_eq!(ts.command("pc public_url"), Ok(ts.base.clone()));
    assert_eq!(
        ts.state.settings.public_url().as_deref(),
        Some(ts.base.as_str())
    );
    assert_eq!(ts.command("pc pending"), Err("none".to_string()));
    let r = ts.pc().post(
        "/pc/api/login",
        &json!({"as": "office", "name": "박시험", "pin": "735190"}),
    );
    assert_eq!(r.json()["status"], "pending");
    let id = pending_pc(&ts).unwrap();
    assert_eq!(ts.command("pc pending"), Ok(id.to_string()));
    assert_eq!(ts.command("pc nope"), Err("bad arguments".to_string()));

    let batch_id = ts.command("seed pc_demo").unwrap();
    assert!(ids::is_uuid_v4(&batch_id));
    let v = ts
        .pc_admin()
        .get(&format!("/pc/api/batches/{batch_id}"))
        .json();
    assert_eq!(v["supplier"]["name"].as_str(), Some(BAD_IMG));
    assert_eq!(v["note"].as_str(), Some(BAD_NOTE));
    assert_eq!(v["count_reason"].as_str(), Some(BAD_REASON));
    assert_eq!(v["declared_count"], 4);
    let units = v["units"].as_array().unwrap();
    assert_eq!(units.len(), 3);
    assert_eq!(
        units[0]["model"]["pet_name"].as_str(),
        Some("<b>펫</b> A17")
    );
    assert_eq!(units[0]["model"]["release_price"], 319000);
    assert_eq!(units[1]["model"], Value::Null);
    assert_eq!(
        units[1]["app_model"],
        json!({"model": "<b>굵게</b> 갤럭시", "colour": "그레이", "capacity": "128GB"})
    );
    assert_eq!(units[2]["number"], "0000003");
    let office = ts
        .pc_office("박시험")
        .get(&format!("/pc/api/batches/{batch_id}"));
    assert_eq!(office.json()["confirm_blockers"], json!(["model_missing"]));
}

/// 앱 API 답 글에 입고가·결제가 하나도 없어요.
fn assert_no_cost(text: &str, what: &str) {
    for bad in ["cost", "payment", "319000", "300000", "여신"] {
        assert!(!text.contains(bad), "{what}에 {bad}가 있어요");
    }
}

#[test]
fn app_api_still_has_no_cost_after_pc_work() {
    let ts = TestServer::start();
    let model = seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    ts.write(|tx| {
        tx.execute(
            "UPDATE model_names SET release_price = 319000
             WHERE model_name_id = (SELECT model_name_id FROM models WHERE model_id = ?1)",
            [model],
        )
    })
    .unwrap();
    seed::model_key(&ts, "gtin", "8800000000015", model);
    let mut unit = body::unit_auto("0000001");
    unit["gtin"] = json!("8800000000015");
    let batch_id = ts.app_batch("김시험", "0420", vec![unit.clone()]);

    let office = ts.pc_office("박시험");
    let r = office.post(&format!("/pc/api/batches/{batch_id}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let view = office.get(&format!("/pc/api/batches/{batch_id}")).json();
    let unit_id = view["units"][0]["unit_id"].as_i64().unwrap();
    assert_eq!(view["units"][0]["cost"], 319000);
    let r = office.patch(
        &format!("/pc/api/units/{unit_id}"),
        &json!({"cost": 300000, "payment": "여신"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let r = office.patch(
        &format!("/pc/api/batches/{batch_id}"),
        &json!({"payment": "여신"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());

    // 김시험은 이미 한 폰으로 등록했으니(새 폰은 승인을 기다려요) 다른 사람의 앱으로 봐요.
    ts.work_today("이시험", "창동");
    let token = ts.login("이시험", "1357");
    let app = ts.http().with_token(&token);
    let check = app.post(
        "/api/v1/check",
        &json!({"batch_id": ids::new_uuid_v4(), "units": [unit]}),
    );
    assert_eq!(check.status, 200, "{}", check.code());
    assert_no_cost(&String::from_utf8_lossy(&check.body), "check");
    for path in ["/api/v1/me", "/api/v1/lists"] {
        let r = app.get(path);
        assert_eq!(r.status, 200, "{path}");
        assert_no_cost(&String::from_utf8_lossy(&r.body), path);
    }
    let new_id = ids::new_uuid_v4();
    let mut b = body::batch(
        &new_id,
        seed::supplier_id(&ts, "시험거래처"),
        vec![body::unit_auto("0000002")],
    );
    b["registered_at"] = json!(ts.state.clock.now_ms());
    let r = app.post("/api/v1/batches", &b);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_no_cost(&String::from_utf8_lossy(&r.body), "batches");
}

#[test]
fn no_secret_in_logs_after_pc_logins() {
    const OFFICE_PIN: &str = "917253";
    const ADMIN_PIN: &str = "86420975";
    let ts = TestServer::start();
    ts.door.set_pin("박시험", OFFICE_PIN);
    ts.door.set_admin_pin(ADMIN_PIN);
    let mut bodies: Vec<Vec<u8>> = Vec::new();
    let mut secrets: Vec<String> = vec![OFFICE_PIN.to_string(), ADMIN_PIN.to_string()];

    let pc = ts.pc();
    let wrong = pc.post(
        "/pc/api/login",
        &json!({"as": "office", "name": "박시험", "pin": "000000"}),
    );
    assert_eq!(wrong.code(), "bad_credentials");
    bodies.push(wrong.body.clone());
    let first = pc.post(
        "/pc/api/login",
        &json!({"as": "office", "name": "박시험", "pin": OFFICE_PIN}),
    );
    let v = first.json();
    assert_eq!(v["status"], "pending");
    // 대기표는 그것을 건네는 이 답에만 있어요(로그와 다른 답에는 없어요).
    let ticket = v["wait_ticket"].as_str().unwrap().to_string();
    let bid = first.cookie("__Host-gp_bid").unwrap();
    let first_body = String::from_utf8_lossy(&first.body).to_string();
    let id = pending_pc(&ts).unwrap();
    assert_eq!(
        ts.command(&format!("device approve {id}")),
        Ok(String::new())
    );
    let ok = pc
        .with_cookie(&format!("__Host-gp_bid={bid}"))
        .post("/pc/api/login/wait", &json!({ "wait_ticket": ticket }));
    assert_eq!(ok.json()["status"], "ok");
    secrets.push(ok.cookie("__Host-gp_pc").unwrap());
    bodies.push(ok.body.clone());

    let wrong = pc.post("/pc/api/login", &json!({"as": "admin", "pin": "00000000"}));
    assert_eq!(wrong.code(), "bad_credentials");
    bodies.push(wrong.body.clone());
    let admin = pc.post("/pc/api/login", &json!({"as": "admin", "pin": ADMIN_PIN}));
    assert_eq!(admin.json()["status"], "ok");
    secrets.push(admin.cookie("__Host-gp_pc").unwrap());
    bodies.push(admin.body.clone());

    ts.settle_alerts();
    let lines = ts.log.lines();
    assert!(!lines.is_empty());
    for line in &lines {
        assert!(
            !line.contains(ticket.as_str()),
            "로그 한 줄에 대기표가 있어요"
        );
    }
    for b in &bodies {
        assert!(
            !String::from_utf8_lossy(b).contains(ticket.as_str()),
            "답 본문에 대기표가 있어요"
        );
    }
    for secret in &secrets {
        assert!(
            !first_body.contains(secret.as_str()),
            "대기 답에 비밀이 있어요"
        );
        assert!(secret.len() >= 6);
        for line in &lines {
            assert!(
                !line.contains(secret.as_str()),
                "로그 한 줄에 비밀이 있어요"
            );
        }
        for b in &bodies {
            assert!(
                !String::from_utf8_lossy(b).contains(secret.as_str()),
                "답 본문에 비밀이 있어요"
            );
        }
    }
}
