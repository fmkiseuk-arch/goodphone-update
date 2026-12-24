//! PC 관리자 시험(약속 2-13, 4-2, 설계 4-3·6-4·11-2): 폰·브라우저 목록과 승인·거절·해제·공용, 되돌리기(관리자만,
//! 사유가 꼭 있어야, 입고가는 그대로, 살아 있는 번호), 서버 상태(계획 3이 채울 칸은 '아직 몰라요'), 지금 업데이트,
//! 화면 맨 위 줄의 `Ops` 알림, 앱 주소 QR(SVG). 시험 값은 모두 지어낸 것이에요.

use goodphone_server::db::settings;
use goodphone_server::error::{ApiError, Code};
use goodphone_server::pc::ops::Ops;
use goodphone_server::testkit::{body, seed, Http, Resp, TestServer};
use qrcodegen::{QrCode, QrCodeEcc};
use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, Visitor};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fmt;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

const INSTALL_B: &str = "00000000-0000-4000-8000-00000000000b";

/// 시험용 `Ops`: 지금 업데이트를 할 수 있는지, 알림 코드, `update_now`를 부른 수.
struct FakeOps {
    can: bool,
    codes: Vec<&'static str>,
    calls: AtomicUsize,
}

impl Ops for FakeOps {
    fn report(&self) -> Value {
        json!({})
    }
    fn notices(&self) -> Vec<&'static str> {
        self.codes.clone()
    }
    fn can_update_now(&self) -> bool {
        self.can
    }
    fn update_now(&self) -> Result<(), ApiError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

fn fake(can: bool, codes: Vec<&'static str>) -> Arc<FakeOps> {
    Arc::new(FakeOps {
        can,
        codes,
        calls: AtomicUsize::new(0),
    })
}

fn one(ts: &TestServer, q: &str) -> i64 {
    ts.read(|c| c.query_row(q, [], |r| r.get(0)).unwrap())
}

fn device_of(ts: &TestServer, q: &str) -> i64 {
    one(ts, &format!("SELECT device_id FROM devices WHERE {q}"))
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

/// 앱 기기 A(승인, 열쇠) · B(같은 사람의 새 폰, 대기) · 브라우저 C(개통실 로그인, 대기). (열쇠, A, B, C).
fn three_devices(ts: &TestServer) -> (String, i64, i64, i64) {
    let token = ts.login("김시험", "0420");
    let r = ts.login_on(INSTALL_B, "김시험", "0420", None);
    assert_eq!(r.json()["status"], "pending");
    let r = ts.pc().post(
        "/pc/api/login",
        &json!({"as": "office", "name": "박시험", "pin": "735190"}),
    );
    assert_eq!(r.json()["status"], "pending");
    ts.settle_alerts();
    let a = device_of(
        ts,
        "kind = 'app' AND state = 'approved' AND person = '김시험'",
    );
    let b = device_of(ts, &format!("install_id = '{INSTALL_B}'"));
    let c = device_of(ts, "kind = 'pc' AND state = 'pending'");
    (token, a, b, c)
}

fn device_action(h: &Http, id: i64, action: &str) -> Resp {
    h.post(&format!("/pc/api/devices/{id}/{action}"), &json!({}))
}

#[test]
fn devices_list_and_replaces() {
    let ts = TestServer::start();
    let (_, a, b, c) = three_devices(&ts);
    let h = ts.pc_admin();
    let r = h.get("/pc/api/devices");
    assert_eq!(r.status, 200);
    let v = r.json();
    let devices = v["devices"].as_array().unwrap();
    let states: Vec<&str> = devices
        .iter()
        .map(|d| d["state"].as_str().unwrap())
        .collect();
    assert_eq!(states[..2], ["pending", "pending"]);
    assert!(states[2..].iter().all(|s| *s == "approved"), "{states:?}");
    let row = |id: i64| devices.iter().find(|d| d["device_id"] == id).unwrap();
    assert_eq!(row(b)["replaces"], json!({"device_id": a, "model": null}));
    assert_eq!(row(c)["replaces"], Value::Null);
    assert_eq!(row(a)["replaces"], Value::Null);
    let keys: BTreeSet<&str> = row(b)
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        BTreeSet::from([
            "device_id",
            "kind",
            "person",
            "state",
            "shared",
            "model",
            "first_seen_at",
            "last_seen_at",
            "approved_by",
            "replaces",
            "as",
            "requested_at",
            "app_version"
        ])
    );
    // 대기 줄의 요청 시각은 마지막 대기표의 때(처음 본 때 이상)예요. 아무 일도 안 한 기기의 앱 판은 null이에요.
    assert!(row(c)["requested_at"].as_i64().unwrap() >= row(c)["first_seen_at"].as_i64().unwrap());
    assert_eq!(row(a)["requested_at"], row(a)["first_seen_at"]);
    assert_eq!(row(a)["app_version"], Value::Null);
    assert_eq!(row(c)["app_version"], Value::Null);
    assert_eq!(row(b)["kind"], "app");
    assert_eq!(row(b)["person"], "김시험");
    assert_eq!(row(b)["shared"], false);
    assert_eq!(row(c)["kind"], "pc");
    assert_eq!(row(c)["person"], "박시험");
    // 대기 둘은 `last_seen_at` 늦은 것부터(같으면 `device_id` 큰 것부터)예요.
    let pending: Vec<(i64, i64)> = devices[..2]
        .iter()
        .map(|d| {
            (
                d["last_seen_at"].as_i64().unwrap(),
                d["device_id"].as_i64().unwrap(),
            )
        })
        .collect();
    let mut sorted = pending.clone();
    sorted.sort_by(|x, y| y.cmp(x));
    assert_eq!(pending, sorted);
    assert_err(
        &ts.pc_office("박시험").get("/pc/api/devices"),
        403,
        "forbidden",
    );
}

#[test]
fn approve_reject_release_share() {
    let ts = TestServer::start();
    let (token, a, b, c) = three_devices(&ts);
    let h = ts.pc_admin();
    let r = device_action(&h, b, "approve");
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["state"], "approved");
    assert_eq!(v["released_device_id"], a);
    assert_eq!(v["approved_by"], "관리자");
    assert_eq!(ts.http().with_token(&token).get("/api/v1/me").status, 401);
    assert_err(&device_action(&h, b, "approve"), 409, "bad_state");
    let r = device_action(&h, c, "reject");
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["state"], "rejected");
    assert!(v.get("released_device_id").is_none());
    let v = device_action(&h, b, "share").json();
    assert_eq!(v["shared"], true);
    let v = device_action(&h, b, "release").json();
    assert_eq!(v["state"], "released");
    assert_eq!(v["shared"], false);
    assert_err(&device_action(&h, b, "release"), 409, "bad_state");
    assert_err(&device_action(&h, 999_999_999, "approve"), 404, "not_found");
    let r = h.post("/pc/api/devices/abc/approve", &json!({}));
    assert_err(&r, 404, "not_found");
    assert_err(
        &device_action(&ts.pc_office("박시험"), b, "release"),
        403,
        "forbidden",
    );
    let by: String = ts.read(|c| {
        c.query_row(
            "SELECT actor_name FROM events WHERE kind = 'device_approved'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(by, "관리자");
    let rows = h.get("/pc/api/devices").json();
    let states: Vec<&str> = rows["devices"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["state"].as_str().unwrap())
        .collect();
    let rank = |s: &str| {
        ["pending", "approved", "released", "rejected"]
            .iter()
            .position(|x| *x == s)
    };
    let ranks: Vec<_> = states.iter().map(|s| rank(s)).collect();
    let mut sorted = ranks.clone();
    sorted.sort();
    assert_eq!(ranks, sorted, "{states:?}");
    assert_eq!(states.last(), Some(&"rejected"));
}

/// 최종 점검 ROLE-2: [승인]을 묻는 동안 다른 사람이 그 폰으로 로그인하면, 화면에 보인 사람이 아니라 그 사람이 승인되고 그
/// 사람의 원래 폰이 풀렸어요. 화면이 보낸 이름과 지금 기다리는 사람이 다르면 승인하지 않아요.
#[test]
fn approve_refuses_when_the_waiting_person_changed() {
    let ts = TestServer::start();
    ts.login("김시험", "0420");
    let lee = ts.login("이시험", "1357");
    for (name, pin) in [("김시험", "0420"), ("이시험", "1357")] {
        let r = ts.login_on(INSTALL_B, name, pin, None);
        assert_eq!(r.json()["status"], "pending", "{name}");
    }
    ts.settle_alerts();
    let lee_old = device_of(
        &ts,
        "kind = 'app' AND state = 'approved' AND person = '이시험'",
    );
    let b = device_of(&ts, &format!("install_id = '{INSTALL_B}'"));
    let h = ts.pc_admin();
    let url = format!("/pc/api/devices/{b}/approve");
    let me = || ts.http().with_token(&lee).get("/api/v1/me").status;
    let state = |id: i64| -> String {
        ts.read(|c| {
            c.query_row(
                "SELECT state FROM devices WHERE device_id = ?1",
                [id],
                |r| r.get(0),
            )
            .unwrap()
        })
    };
    let r = h.post(&url, &json!({"person": "김시험"}));
    assert_err(&r, 409, "bad_state");
    assert_eq!(
        r.json()["error"]["message"],
        "그 사이 다른 사람이 이 폰으로 승인을 요청했어요. 목록을 다시 보고 눌러 주세요"
    );
    assert_eq!(
        (state(b).as_str(), state(lee_old).as_str()),
        ("pending", "approved")
    );
    assert_eq!(me(), 200);
    let r = h.post(&url, &json!({"person": "이시험"}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["state"], "approved");
    assert_eq!(r.json()["released_device_id"], lee_old);
    assert_eq!(me(), 401);
}

/// 갤럭시 A17(출고가 319000)과 그 바코드.
fn seed_a17(ts: &TestServer) {
    let m = goodphone_server::testkit::seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    goodphone_server::testkit::seed::model_key(ts, "gtin", "8800000000015", m);
    ts.write(|tx| {
        tx.execute(
            "UPDATE model_names SET release_price = 319000 WHERE model_name = 'SM-A175N_128G'",
            [],
        )
    })
    .unwrap();
}

fn g(number: &str) -> Value {
    let mut unit = body::unit_auto(number);
    unit["gtin"] = json!("8800000000015");
    unit
}

fn units_of(ts: &TestServer, batch_id: &str) -> Vec<(String, String, Option<i64>, i64)> {
    ts.read(|c| {
        let mut st = c
            .prepare(
                "SELECT number, state, cost, cost_auto FROM units WHERE batch_id = ?1
                 ORDER BY unit_id",
            )
            .unwrap();
        st.query_map([batch_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
    })
}

#[test]
fn undo_needs_admin_and_reason() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let b = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let office = ts.pc_office("박시험");
    let r = office.post(&format!("/pc/api/batches/{b}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let path = format!("/pc/api/batches/{b}/undo-confirm");
    assert_err(
        &office.post(&path, &json!({"reason": "잘못 확인"})),
        403,
        "forbidden",
    );
    let h = ts.pc_admin();
    let r = h.post(&path, &json!({}));
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "reason");
    let r = h.post(&path, &json!({"reason": " "}));
    assert_eq!(r.json()["error"]["field"], "reason");
    let r = h.post(&path, &json!({"reason": "가".repeat(201)}));
    assert_eq!(r.json()["error"]["field"], "reason");
    let r = h.post(&path, &json!({"reason": "잘못 확인"}));
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["state"], "pending");
    assert_eq!(v["batch_id"], b.as_str());
    for u in v["units"].as_array().unwrap() {
        assert_eq!(u["state"], "pending");
        assert_eq!(u["cost"], 319000);
        assert_eq!(u["cost_auto"], true);
    }
    let undone: Vec<(Option<i64>, String)> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT unit_id, reason FROM events WHERE kind = 'undone' ORDER BY event_id")
            .unwrap();
        st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    assert_eq!(undone.len(), 2);
    assert!(undone
        .iter()
        .all(|(u, reason)| u.is_some() && reason == "잘못 확인"));
    assert_err(&h.post(&path, &json!({"reason": "또"})), 409, "bad_state");
    let r = office.post(&format!("/pc/api/batches/{b}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        units_of(&ts, &b),
        vec![
            ("0000001".to_string(), "stock".to_string(), Some(319_000), 1),
            ("0000002".to_string(), "stock".to_string(), Some(319_000), 1),
        ]
    );
    assert_eq!(
        one(&ts, "SELECT COUNT(*) FROM events WHERE kind = 'cost_set'"),
        2
    );
}

#[test]
fn undo_reject() {
    let ts = TestServer::start();
    seed_a17(&ts);
    let x = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000002"), g("0000003"), g("0000004")],
    );
    let office = ts.pc_office("박시험");
    let four = one(&ts, "SELECT unit_id FROM units WHERE number = '0000004'");
    let two = one(&ts, "SELECT unit_id FROM units WHERE number = '0000002'");
    let r = office.post(
        &format!("/pc/api/units/{four}/remove"),
        &json!({"reason": "불량"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let r = office.post(
        &format!("/pc/api/batches/{x}/reject"),
        &json!({"reason": "다른 매장 박스"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let h = ts.pc_admin();
    let unit_undo = |id: i64, reason: &str| {
        h.post(
            &format!("/pc/api/units/{id}/undo-reject"),
            &json!({ "reason": reason }),
        )
    };
    // [반려]로 반려된 폰은 한 대씩 되돌리지 않아요.
    assert_err(&unit_undo(two, "잘못 반려"), 409, "bad_state");
    assert_eq!(unit_undo(two, "").json()["error"]["field"], "reason");
    assert_err(
        &office.post(
            &format!("/pc/api/units/{four}/undo-reject"),
            &json!({"reason": "잘못 뺌"}),
        ),
        403,
        "forbidden",
    );
    let r = h.post(
        &format!("/pc/api/batches/{x}/undo-reject"),
        &json!({"reason": "잘못 반려"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["state"], "pending");
    let states: Vec<String> = units_of(&ts, &x).into_iter().map(|u| u.1).collect();
    assert_eq!(states, ["pending", "pending", "rejected"]);
    let r = unit_undo(four, "잘못 뺌");
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json()["unit_id"], four);
    assert_eq!(r.json()["state"], "pending");
    assert_err(&unit_undo(999_999_999, "잘못 뺌"), 404, "not_found");

    // 반려된 번호가 다른 묶음에 살아 있으면 되돌리지 않아요.
    let a = ts.app_batch("이시험", "1357", vec![g("0000001")]);
    let r = office.post(
        &format!("/pc/api/batches/{a}/reject"),
        &json!({"reason": "다른 매장 박스"}),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    ts.app_batch("박시험", "735190", vec![g("0000001")]);
    let r = h.post(
        &format!("/pc/api/batches/{a}/undo-reject"),
        &json!({"reason": "잘못 반려"}),
    );
    assert_err(&r, 409, "number_alive");
    assert_eq!(r.json()["error"]["units"][0]["number"], "0000001");
    assert_eq!(units_of(&ts, &a)[0].1, "rejected");
}

/// 답 본문의 맨 위 칸 이름(받은 차례 그대로).
fn top_keys(bytes: &[u8]) -> Vec<String> {
    struct Keys(Vec<String>);
    struct KeysVisitor;
    impl<'de> Visitor<'de> for KeysVisitor {
        type Value = Keys;
        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("JSON 객체")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut m: A) -> Result<Keys, A::Error> {
            let mut out = Vec::new();
            while let Some((k, _)) = m.next_entry::<String, IgnoredAny>()? {
                out.push(k);
            }
            Ok(Keys(out))
        }
    }
    impl<'de> Deserialize<'de> for Keys {
        fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Keys, D::Error> {
            d.deserialize_map(KeysVisitor)
        }
    }
    serde_json::from_slice::<Keys>(bytes).unwrap().0
}

#[test]
fn status_has_not_yet_defaults() {
    let ts = TestServer::start();
    ts.disk.set(107_374_182_400);
    let h = ts.pc_admin();
    let r = h.get("/pc/api/status");
    assert_eq!(r.status, 200);
    assert_eq!(
        top_keys(&r.body),
        [
            "v",
            "mode",
            "sent_at",
            "server_version",
            "schema_version",
            "started_at",
            "restarts",
            "errors",
            "backup",
            "update",
            "disk_free_mb",
            "db_size_mb",
            "photos_size_mb",
            "clock_offset_ms",
            "windows",
            "cloudflared",
            "drive",
            "door",
            "can_update_now",
            "restored"
        ]
    );
    let v = r.json();
    assert_eq!(v["v"], 1);
    assert_eq!(v["mode"], "normal");
    assert_eq!(v["sent_at"], ts.state.clock.now_ms());
    assert_eq!(v["server_version"], goodphone_server::server_version());
    // 표 판이 9가 됐어요(기억한 모델 글, 붙여넣기 입고).
    assert_eq!(v["schema_version"], 9);
    assert_eq!(v["started_at"], ts.state.ops.started_at());
    assert_eq!(v["disk_free_mb"], 102_400);
    assert!(v["db_size_mb"].as_i64().unwrap() >= 0);
    assert_eq!(v["photos_size_mb"], 0);
    assert_eq!(v["can_update_now"], false);
    let no_ops = json!({"restarts":[],"errors":[],"backup":{"full_at":null,"full_ok":null,"delta_at":null,"delta_ok":null,"photos_at":null,"photos_ok":null},"update":{"last_check_at":null,"last_result":"none","staged_version":null},"windows":{"build":null,"active_hours_start":null,"active_hours_end":null,"reboot_pending":null,"smart_app_control":"unknown"},"cloudflared":{"version":null,"service":null},"drive":{"used_mb":null,"free_mb":null},"restored":null});
    for (k, want) in no_ops.as_object().unwrap() {
        assert_eq!(v[k], *want, "{k}");
    }
    let door: BTreeSet<&str> = v["door"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        door,
        BTreeSet::from(["state", "last_ok_at", "code_ver", "needs_redeploy"])
    );
    assert!(v["door"]["state"].is_string());
    ts.state.mode.set_moving(true);
    let r = h.get("/pc/api/status");
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["mode"], "moving");
    ts.state.mode.set_moving(false);
    assert_err(
        &ts.pc_office("박시험").get("/pc/api/status"),
        403,
        "forbidden",
    );
}

#[test]
fn update_now_is_bad_state_until_plan_3() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    assert_err(&h.post("/pc/api/update-now", &json!({})), 409, "bad_state");
    let ops = fake(true, vec![]);
    ts.state.ops.set(ops.clone());
    assert_eq!(h.get("/pc/api/status").json()["can_update_now"], true);
    let r = h.post("/pc/api/update-now", &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(r.json(), json!({"started": true}));
    assert_eq!(ops.calls.load(Ordering::SeqCst), 1);
    assert_err(
        &ts.pc_office("박시험")
            .post("/pc/api/update-now", &json!({})),
        403,
        "forbidden",
    );
    assert_eq!(ops.calls.load(Ordering::SeqCst), 1);
    // `update_now`의 실패는 그대로 답이에요.
    struct Failing;
    impl Ops for Failing {
        fn report(&self) -> Value {
            json!({"restored": {"backup_at": 1, "at": 2}})
        }
        fn notices(&self) -> Vec<&'static str> {
            vec![]
        }
        fn can_update_now(&self) -> bool {
            true
        }
        fn update_now(&self) -> Result<(), ApiError> {
            Err(ApiError::of(Code::BadState))
        }
    }
    ts.state.ops.set(Arc::new(Failing));
    assert_err(&h.post("/pc/api/update-now", &json!({})), 409, "bad_state");
    let v = h.get("/pc/api/status").json();
    assert_eq!(v["restored"], json!({"backup_at": 1, "at": 2}));
    assert_eq!(v["restarts"], json!([]));
}

#[test]
fn ops_notices_line() {
    let ts = TestServer::start();
    ts.state.ops.set(fake(
        false,
        vec![
            "rolled_back",
            "sac_on",
            "backup_stale",
            "restored",
            "what",
            "setup_open",
        ],
    ));
    let h = ts.pc_office("박시험");
    let v = h.get("/pc/api/session").json();
    assert_eq!(
        v["notices"],
        json!([
            {"code": "setup_open", "message": "설치가 아직 안 끝나서 백업을 안 하고 있어요. 서버 PC의 설치 화면에서 ⑤ [끝내기]를 눌러 주세요"},
            {"code": "backup_stale", "message": "백업이 하루 넘게 안 됐어요"},
            {"code": "restored", "message": "백업에서 되살린 서버예요. 서버 상태를 확인해 주세요"},
            {"code": "rolled_back", "message": "새 판이 안 돼서 업데이트 전 자료로 돌아간 서버예요. 서버 상태를 확인해 주세요"},
            {"code": "sac_on", "message": "스마트 앱 컨트롤이 켜져 있어요. 업데이트가 막힐 수 있어요"},
        ])
    );
    ts.state.mode.set_moving(true);
    let codes: Vec<String> = h.get("/pc/api/session").json()["notices"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["code"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(
        codes,
        [
            "moving",
            "setup_open",
            "backup_stale",
            "restored",
            "rolled_back",
            "sac_on"
        ]
    );
}

/// `d`의 `M{x},{y}` 모음.
fn path_cells(svg: &str) -> BTreeSet<(i32, i32)> {
    let start = svg.find(" d=\"").unwrap() + 4;
    let d = &svg[start..start + svg[start..].find('"').unwrap()];
    d.split('M')
        .filter(|s| !s.is_empty())
        .map(|s| {
            assert!(s.ends_with("h1v1h-1z"), "{s}");
            let xy = s.trim_end_matches("h1v1h-1z");
            let (x, y) = xy.split_once(',').unwrap();
            (x.parse().unwrap(), y.parse().unwrap())
        })
        .collect()
}

/// 빈칸 + `on` + 영문자 + `=` 꼴(이벤트 속성)이 있는지.
fn has_on_attr(s: &str) -> bool {
    let b = s.as_bytes();
    (0..b.len()).any(|i| {
        if !(b[i].is_ascii_whitespace() && b[i + 1..].starts_with(b"on")) {
            return false;
        }
        let rest = &b[i + 3..];
        let letters = rest.iter().take_while(|c| c.is_ascii_alphabetic()).count();
        letters > 0 && rest.get(letters) == Some(&b'=')
    })
}

#[test]
fn address_qr_svg() {
    let ts = TestServer::start();
    let h = ts.pc_office("박시험");
    let r = h.get("/pc/api/address-qr.svg");
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-type").as_deref(), Some("image/svg+xml"));
    assert_eq!(
        r.header("x-content-type-options").as_deref(),
        Some("nosniff")
    );
    assert!(r.header("x-gp-epoch").is_some());
    assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
    let svg = String::from_utf8(r.body.clone()).unwrap();
    assert!(svg.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\""));
    assert!(svg.ends_with("</svg>"));
    for (tag, n) in [("<svg", 1), ("</svg>", 1), ("<rect", 1), ("<path", 1)] {
        assert_eq!(svg.matches(tag).count(), n, "{tag}");
    }
    assert_eq!(svg.matches("/>").count(), 2);
    let names: BTreeSet<&str> = svg
        .split('<')
        .skip(1)
        .map(|s| s.split([' ', '>']).next().unwrap())
        .collect();
    assert_eq!(names, BTreeSet::from(["svg", "rect", "path", "/svg"]));
    assert!(!svg.contains("<script") && !svg.contains("<text") && !svg.contains("href"));
    assert!(!has_on_attr(&svg));
    assert!(!svg.contains(&ts.base));
    assert!(!svg.contains("127.0.0.1"));
    let qr = QrCode::encode_text(&ts.base, QrCodeEcc::Medium).unwrap();
    let d = qr.size() + 8;
    assert!(svg.contains(&format!("viewBox=\"0 0 {d} {d}\"")));
    let mut want = BTreeSet::new();
    for y in 0..qr.size() {
        for x in 0..qr.size() {
            if qr.get_module(x, y) {
                want.insert((x + 4, y + 4));
            }
        }
    }
    assert_eq!(path_cells(&svg), want);

    assert_err(
        &ts.pc()
            .without_header("Cookie")
            .get("/pc/api/address-qr.svg"),
        401,
        "unauthorized",
    );
    assert_err(
        &h.post("/pc/api/address-qr.svg", &json!({})),
        405,
        "method_not_allowed",
    );
    ts.write(|tx| settings::set_json(tx, "public_url", &Value::Null))
        .unwrap();
    ts.state.settings.reload_sync(&ts.state.db).unwrap();
    assert_err(&h.get("/pc/api/address-qr.svg"), 404, "not_found");
}

/// 기기 줄의 앱 판(화면 U1): 그 기기가 한 일과 등록한 묶음 가운데 가장 늦게 받은 것의 판이에요.
#[test]
fn device_app_version_is_latest_work() {
    let ts = TestServer::start();
    let (token, a, _, _) = three_devices(&ts);
    let h = ts.pc_admin();
    let version_of = |id: i64| {
        let v = h.get("/pc/api/devices").json();
        v["devices"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["device_id"] == id)
            .unwrap()["app_version"]
            .clone()
    };
    assert_eq!(version_of(a), Value::Null);
    // 앱이 판 일(시험 손님의 기본 머리글은 0.1.0)이면 그 판이에요.
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    ts.work_today("김시험", "창동");
    let body = ts.action_body("sell", &["0000001"], json!({}));
    let r = ts.http().with_token(&token).post("/api/v1/actions", &body);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(version_of(a), json!("0.1.0"));
    // 그 뒤에 받은 그 기기의 묶음 판이 더 늦으면 그것이에요.
    let batch = seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000002", None)],
        "2026-12-01",
    );
    let later = ts.state.clock.now_ms() + 60_000;
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET reg_device_id = ?1, app_version = '0.3.0', received_at = ?2 WHERE batch_id = ?3",
            rusqlite::params![a, later, batch],
        )
    })
    .unwrap();
    assert_eq!(version_of(a), json!("0.3.0"));
}

/// 점검 MFLOWADMIN-6: 상담·접수만 쓰는 폰도, 업데이트한 뒤 아직 입고·이동을 안 한 폰도 앱이 서버에 닿을 때 보낸 판이
/// 보여요(앱 버전 머리글). 판 일을 보낸 판보다 그 뒤에 닿은 판이 늦으면 그것이에요.
#[test]
fn device_app_version_from_any_request() {
    let ts = TestServer::start();
    let (token, a, b, _) = three_devices(&ts);
    let h = ts.pc_admin();
    let version_of = |id: i64| {
        let v = h.get("/pc/api/devices").json();
        v["devices"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["device_id"] == id)
            .unwrap()["app_version"]
            .clone()
    };
    let app = |v: &str| ts.http().with_token(&token).with_version(Some(v));
    assert_eq!(version_of(a), Value::Null);
    // 상담 자료만 읽는 폰(0.7.2): 답이 무엇이든 열쇠가 맞으면 그 판이에요.
    let r = app("0.7.2").get("/api/v1/sales/data");
    assert_ne!(r.status, 401, "{:?}", r.code());
    assert_eq!(version_of(a), json!("0.7.2"));
    // 0.7.1로 판 일을 보내면 그 판, 업데이트한 0.7.3으로 읽기만 해도 그 뒤라 0.7.3이에요.
    ts.advance(std::time::Duration::from_secs(60));
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "0000001", None)],
        "2026-12-01",
    );
    ts.work_today("김시험", "창동");
    let body = ts.action_body("sell", &["0000001"], json!({}));
    let r = app("0.7.1").post("/api/v1/actions", &body);
    assert_eq!(r.status, 200, "{:?}", r.code());
    assert_eq!(version_of(a), json!("0.7.1"));
    ts.advance(std::time::Duration::from_secs(60));
    let r = app("0.7.3").get("/api/v1/sales/data");
    assert_ne!(r.status, 401, "{:?}", r.code());
    assert_eq!(version_of(a), json!("0.7.3"));
    // 판 꼴이 아닌 머리글은 적지 않아요(gate가 막아요).
    let r = app("0.7").get("/api/v1/sales/data");
    assert_ne!(r.status, 200);
    assert_eq!(version_of(a), json!("0.7.3"));
    // 그 기기를 처음 본 때보다 먼저 적힌 값(예전에 같은 번호를 쓴 기기의 것)은 보지 않아요.
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '\"0.6.0\"', 0)",
            [format!("app_seen.{b}")],
        )
    })
    .unwrap();
    assert_eq!(version_of(b), Value::Null);
}

/// 해제한 브라우저가 다시 로그인을 기다리면 요청 시각은 새 대기 때이고, 처음 본 때는 그대로예요(화면 U1).
#[test]
fn device_requested_at_after_release() {
    let ts = TestServer::start();
    let login = json!({"as": "office", "name": "박시험", "pin": "735190"});
    let r = ts.pc().post("/pc/api/login", &login);
    assert_eq!(r.json()["status"], "pending");
    // 같은 브라우저: 손님은 쿠키를 들고 있지 않아서 브라우저 번호를 손으로 붙여요.
    let bid = r.cookie("__Host-gp_bid").unwrap();
    let pc = ts.pc().with_cookie(&format!("__Host-gp_bid={bid}"));
    let c = device_of(&ts, "kind = 'pc' AND state = 'pending'");
    let h = ts.pc_admin();
    let row = || {
        let v = h.get("/pc/api/devices").json();
        v["devices"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["device_id"] == c)
            .unwrap()
            .clone()
    };
    let first = row();
    assert_eq!(first["requested_at"], first["first_seen_at"]);
    ts.advance(std::time::Duration::from_secs(600));
    assert_eq!(device_action(&h, c, "release").status, 200);
    ts.advance(std::time::Duration::from_secs(600));
    let again_at = ts.state.clock.now_ms();
    assert_eq!(pc.post("/pc/api/login", &login).json()["status"], "pending");
    let again = row();
    assert_eq!(again["state"], "pending");
    assert_eq!(again["first_seen_at"], first["first_seen_at"]);
    assert_eq!(again["requested_at"], json!(again_at));
}

#[test]
fn device_app_version_query_uses_indexes() {
    // 마지막 점검(12-17): /devices는 [설정]에서 10초마다 불리고 기기마다 앱 판을 찾아요. 묶음·일 표를 기기마다
    // 처음부터 끝까지 훑으면 기록이 쌓일수록 느려져서, 두 표 모두 기기 번호 찾아보기(index)로 찾아야 해요.
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("goodphone.sqlite");
    goodphone_server::db::Db::open(&path, goodphone_server::log::Log::memory())
        .unwrap()
        .close();
    let conn = rusqlite::Connection::open(&path).unwrap();
    let sql = format!(
        "EXPLAIN QUERY PLAN {}",
        goodphone_server::pc::admin::APP_VERSION_SQL
    );
    let mut stmt = conn.prepare(&sql).unwrap();
    let plan: Vec<String> = stmt
        .query_map([7_i64], |r| r.get::<_, String>(3))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for table in ["batches", "actions"] {
        let lines: Vec<&String> = plan.iter().filter(|l| l.contains(table)).collect();
        assert!(!lines.is_empty(), "{plan:?}");
        assert!(
            lines.iter().all(|l| l.starts_with("SEARCH")),
            "{table}: {plan:?}"
        );
    }
}
