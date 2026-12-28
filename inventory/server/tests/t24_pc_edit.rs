//! PC 묶음 고치기·폰 고치기 시험(약속 2-7, 2-9): 없는 칸은 그대로, 폰의 입고가·결제·통신사·불량·비고,
//! 묶음의 결제가 거래처를 따라감, 원가 대기 거래처로 바꾸면 저절로 든 입고가를 지움, 위치는 `pending`과
//! 사유가 있어야 함, 반려된 묶음과 칸 한도. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::db::settings;
use goodphone_server::testkit::{body, seed, Http, TestServer};
use serde_json::{json, Value};

fn g(number: &str) -> Value {
    let mut unit = body::unit_auto(number);
    unit["gtin"] = json!("8800000000015");
    unit
}

/// 갤럭시 A17(출고가 319000), 결제 목록 `여신`·`시험결제`, 거래처 B(기본 결제 `시험결제`)와 C(기본 결제
/// `여신`, 원가 대기). (B, C)를 돌려줘요.
fn world(ts: &TestServer) -> (i64, i64) {
    let model_id = seed::model(
        ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::model_key(ts, "gtin", "8800000000015", model_id);
    ts.write(|tx| {
        tx.execute(
            "UPDATE model_names SET release_price = 319000 WHERE model_name = 'SM-A175N_128G'",
            [],
        )?;
        settings::set_json(tx, "payment_methods", &json!(["여신", "시험결제"]))
    })
    .unwrap();
    ts.state.settings.reload_sync(&ts.state.db).unwrap();
    let b = seed::supplier(ts, "B거래처", None);
    let c = seed::supplier(ts, "C거래처", None);
    ts.write(|tx| {
        tx.execute(
            "UPDATE suppliers SET default_payment = '시험결제' WHERE supplier_id = ?1",
            [b],
        )?;
        tx.execute(
            "UPDATE suppliers SET default_payment = '여신', cost_rule = 'cost_wait'
             WHERE supplier_id = ?1",
            [c],
        )
    })
    .unwrap();
    (b, c)
}

fn sql(ts: &TestServer, q: &str) {
    ts.write(|tx| tx.execute(q, [])).unwrap();
}

fn count(ts: &TestServer, q: &str) -> i64 {
    ts.read(|c| c.query_row(q, [], |r| r.get(0)).unwrap())
}

fn unit_id(ts: &TestServer, number: &str) -> i64 {
    ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE number = ?1 ORDER BY unit_id DESC LIMIT 1",
            [number],
            |r| r.get(0),
        )
        .unwrap()
    })
}

/// 그 종류의 기록들 `(data, reason, actor_name, unit_id)`, 오래된 것부터.
fn events(
    ts: &TestServer,
    kind: &str,
) -> Vec<(Value, Option<String>, Option<String>, Option<i64>)> {
    ts.read(|c| {
        let mut st = c
            .prepare(
                "SELECT data, reason, actor_name, unit_id FROM events WHERE kind = ?1
                 ORDER BY event_id",
            )
            .unwrap();
        st.query_map([kind], |r| {
            let data: Option<String> = r.get(0)?;
            Ok((
                data.map(|d| serde_json::from_str(&d).unwrap())
                    .unwrap_or(Value::Null),
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
            ))
        })
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
    })
}

fn datas(ts: &TestServer, kind: &str) -> Vec<Value> {
    events(ts, kind).into_iter().map(|e| e.0).collect()
}

fn patch_unit(h: &Http, unit: i64, b: &Value) -> goodphone_server::testkit::Resp {
    h.patch(&format!("/pc/api/units/{unit}"), b)
}

fn patch_batch(h: &Http, batch_id: &str, b: &Value) -> goodphone_server::testkit::Resp {
    h.patch(&format!("/pc/api/batches/{batch_id}"), b)
}

#[test]
fn missing_field_keeps_value() {
    let ts = TestServer::start();
    world(&ts);
    ts.app_batch("김시험", "0420", vec![g("0000001")]);
    let unit = unit_id(&ts, "0000001");
    sql(
        &ts,
        "UPDATE units SET cost = 5000, payment = '시험결제' WHERE number = '0000001'",
    );
    let r = patch_unit(&ts.pc_office("박시험"), unit, &json!({"carrier": "KT"}));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["carrier"], "KT");
    assert_eq!(v["cost"], 5000);
    assert_eq!(v["payment"], "시험결제");
    assert_eq!(v["payment_own"], true);
    assert_eq!(
        datas(&ts, "unit_edited"),
        vec![json!({"field": "carrier", "before": "SKT", "after": "KT"})]
    );
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind IN ('cost_set', 'payment_set')"
        ),
        0
    );
}

#[test]
fn unit_cost_and_payment() {
    let ts = TestServer::start();
    world(&ts);
    ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let unit = unit_id(&ts, "0000001");
    let h = ts.pc_office("박시험");

    let v = patch_unit(&h, unit, &json!({"cost": 300000})).json();
    assert_eq!(v["cost"], 300000);
    assert_eq!(v["cost_auto"], false);
    assert_eq!(
        datas(&ts, "cost_set"),
        vec![json!({"before": null, "after": 300000, "auto": false})]
    );
    let v = patch_unit(&h, unit, &json!({"cost": null})).json();
    assert_eq!(v["cost"], Value::Null);
    assert_eq!(datas(&ts, "cost_set").len(), 2);
    assert_eq!(
        datas(&ts, "cost_set")[1],
        json!({"before": 300000, "after": null, "auto": false})
    );
    patch_unit(&h, unit, &json!({"cost": null}));
    assert_eq!(datas(&ts, "cost_set").len(), 2);
    // 저절로 든 값과 같은 값을 넣으면 사람이 넣은 값이 돼요(기록 하나).
    sql(
        &ts,
        "UPDATE units SET cost = 319000, cost_auto = 1 WHERE number = '0000001'",
    );
    let v = patch_unit(&h, unit, &json!({"cost": 319000})).json();
    assert_eq!(v["cost_auto"], false);
    assert_eq!(
        datas(&ts, "cost_set")[2],
        json!({"before": 319000, "after": 319000, "auto": false})
    );
    patch_unit(&h, unit, &json!({"cost": 319000}));
    assert_eq!(datas(&ts, "cost_set").len(), 3);

    let v = patch_unit(&h, unit, &json!({"payment": "시험결제"})).json();
    assert_eq!(v["payment"], "시험결제");
    assert_eq!(v["payment_own"], true);
    assert_eq!(
        datas(&ts, "payment_set"),
        vec![json!({"before": null, "after": "시험결제", "auto": false})]
    );
    let v = patch_unit(&h, unit, &json!({"payment": null})).json();
    assert_eq!(v["payment"], "여신");
    assert_eq!(v["payment_own"], false);
    assert_eq!(
        datas(&ts, "payment_set")[1],
        json!({"before": "시험결제", "after": null, "auto": false})
    );
    let r = patch_unit(&h, unit, &json!({"payment": "없는결제"}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "payment");

    for bad in [json!(100000001), json!(-1), json!(1.5), json!("300000")] {
        let r = patch_unit(&h, unit, &json!({ "cost": bad }));
        assert_eq!(r.status, 400, "{bad}");
        assert_eq!(r.code(), "bad_request");
        assert_eq!(r.json()["error"]["field"], "cost", "{bad}");
    }
    assert_eq!(
        patch_unit(&h, unit, &json!({"cost": 100000000})).json()["cost"],
        100000000
    );

    let v = patch_unit(&h, unit, &json!({"defect": true})).json();
    assert_eq!(v["defect"], true);
    // 2단계(설계 11-4): 불량은 `unit_edited`가 아니라 앱에도 가는 `unit_defect`로 남아요.
    assert!(datas(&ts, "unit_edited").is_empty());
    assert_eq!(datas(&ts, "unit_defect"), vec![json!({})]);
    let r = patch_unit(&h, unit, &json!({"note": "  "}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "note");
    let v = patch_unit(&h, unit, &json!({"note": " 액정 흠 "})).json();
    assert_eq!(v["note"], "액정 흠");
    let r = patch_unit(&h, unit, &json!({"price": 1}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "price");
    let r = patch_unit(&h, unit, &json!({"carrier": "unknown"}));
    assert_eq!(r.code(), "bad_carrier");
    let r = patch_unit(&h, unit, &json!({"defect": null}));
    assert_eq!(r.json()["error"]["field"], "defect");

    let before = count(&ts, "SELECT COUNT(*) FROM events");
    let r = patch_unit(&h, unit, &json!({"note": "다른 글", "cost": "x"}));
    assert_eq!(r.status, 400);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM events"), before);

    let other = unit_id(&ts, "0000002");
    let r = h.post(
        &format!("/pc/api/units/{other}/remove"),
        &json!({"reason": "박스 없음"}),
    );
    assert_eq!(r.status, 200);
    let r = patch_unit(&h, other, &json!({"note": "x"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    assert_eq!(patch_unit(&h, 999_999_999, &json!({})).status, 404);
}

/// 여러 대의 입고가를 한꺼번에 넣거나 되돌리는 화면은 알던 값(`was`)을 같이 보내요. 그사이 옆 사람이 고쳤거나 확인했으면
/// 그 폰은 그대로 두어요.
#[test]
fn a_cost_someone_else_changed_is_kept() {
    let ts = TestServer::start();
    let (b, _) = world(&ts);
    ts.app_batch("김시험", "0420", vec![g("0000001")]);
    let unit = unit_id(&ts, "0000001");
    let (h, other) = (ts.pc_office("박시험"), ts.pc_admin());
    let put = |cost: Value, was: Value| patch_unit(&h, unit, &json!({ "cost": cost, "was": was }));
    let kept = |cost: Value, was: Value| {
        let before = count(&ts, "SELECT COUNT(*) FROM events");
        let r = put(cost, was);
        assert_eq!((r.status, r.code()), (409, "changed".to_string()));
        assert_eq!(count(&ts, "SELECT COUNT(*) FROM events"), before);
        ts.read(|c| {
            let sql = "SELECT cost FROM units WHERE number = '0000001'";
            c.query_row(sql, [], |r| r.get::<_, Option<i64>>(0))
                .unwrap()
        })
    };
    let v = put(json!(290000), json!({"cost": null, "state": "pending"}));
    assert_eq!(v.json()["cost"], 290000);
    // 넣기: 아직 빈 칸인 줄 아는 화면이에요
    let was = json!({"cost": null, "state": "pending"});
    assert_eq!(kept(json!(310000), was), Some(290000));
    // 되돌리기: 옆 사람이 250,000으로 고친 칸은 안 지워요
    patch_unit(&other, unit, &json!({"cost": 250000}));
    let was = json!({"cost": 290000, "state": "pending"});
    assert_eq!(kept(Value::Null, was), Some(250000));
    // 값은 그대로여도 확인해서 재고가 됐으면 그대로 둬요
    let batch: String = ts.read(|c| {
        let sql = "SELECT batch_id FROM units WHERE unit_id = ?1";
        c.query_row(sql, [unit], |r| r.get(0)).unwrap()
    });
    assert_eq!(patch_batch(&h, &batch, &json!({"supplier_id": b})).status, 200);
    let r = h.post(&format!("/pc/api/batches/{batch}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.json());
    let was = json!({"cost": 250000, "state": "pending"});
    assert_eq!(kept(Value::Null, was), Some(250000));
    // 재고인 줄 아는 화면이면 고쳐져요. `was`가 없으면 전처럼 그냥 고쳐요
    let v = put(json!(260000), json!({"cost": 250000, "state": "stock"}));
    assert_eq!(v.json()["cost"], 260000);
    let v = patch_unit(&h, unit, &json!({"cost": 270000}));
    assert_eq!(v.json()["cost"], 270000);
    for bad in [
        json!(null),
        json!({}),
        json!({"cost": 270000}),
        json!({"cost": "270000", "state": "stock"}),
        json!({"cost": 270000, "state": 1}),
        json!({"cost": 270000, "state": "stock", "note": null}),
    ] {
        let r = put(json!(1), bad.clone());
        assert_eq!((r.status, &r.json()["error"]["field"]), (400, &json!("was")), "{bad}");
    }
}

#[test]
fn batch_payment_follows_supplier() {
    let ts = TestServer::start();
    let (b, c) = world(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let follower = unit_id(&ts, "0000002");
    let h = ts.pc_office("박시험");
    let own = unit_id(&ts, "0000001");
    assert_eq!(patch_unit(&h, own, &json!({"payment": "여신"})).status, 200);
    let start = datas(&ts, "payment_set").len();

    let r = patch_batch(&h, &id, &json!({ "supplier_id": b }));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["payment"], "시험결제");
    assert_eq!(v["payment_own"], false);
    assert_eq!(v["cost_cleared"], 0);
    assert_eq!(v["supplier"]["supplier_id"], b);
    let sets = events(&ts, "payment_set");
    assert_eq!(sets.len(), start + 1);
    assert_eq!(
        sets[start].0,
        json!({"before": "여신", "after": "시험결제", "auto": true})
    );
    assert_eq!(sets[start].3, None);
    let units = v["units"].as_array().unwrap();
    let f = units.iter().find(|u| u["unit_id"] == follower).unwrap();
    assert_eq!(f["payment"], "시험결제");
    assert_eq!(f["payment_own"], false);
    let o = units.iter().find(|u| u["unit_id"] == own).unwrap();
    assert_eq!(o["payment"], "여신");
    let edited = datas(&ts, "batch_edited");
    assert_eq!(edited.len(), 1);
    assert_eq!(edited[0]["field"], "supplier_id");
    assert_eq!(edited[0]["after"], b);

    let v = patch_batch(&h, &id, &json!({"payment": "여신"})).json();
    assert_eq!(v["payment_own"], true);
    assert_eq!(
        datas(&ts, "payment_set")[start + 1],
        json!({"before": "시험결제", "after": "여신", "auto": false})
    );

    let v = patch_batch(&h, &id, &json!({ "supplier_id": c })).json();
    assert_eq!(v["payment"], "여신");
    assert_eq!(v["payment_own"], true);
    assert_eq!(datas(&ts, "payment_set").len(), start + 2);

    let v = patch_batch(&h, &id, &json!({"payment": null})).json();
    assert_eq!(v["payment"], "여신");
    assert_eq!(v["payment_own"], false);
    assert_eq!(
        datas(&ts, "payment_set")[start + 2],
        json!({"before": "여신", "after": "여신", "auto": true})
    );
    patch_batch(&h, &id, &json!({"payment": null}));
    assert_eq!(datas(&ts, "payment_set").len(), start + 3);

    let v = patch_batch(&h, &id, &json!({ "supplier_id": b, "payment": null })).json();
    assert_eq!(v["payment"], "시험결제");
    assert_eq!(v["payment_own"], false);
    let sets = datas(&ts, "payment_set");
    assert_eq!(sets.len(), start + 4);
    assert_eq!(
        sets[start + 3],
        json!({"before": "여신", "after": "시험결제", "auto": true})
    );
}

#[test]
fn supplier_change_to_cost_wait_clears_auto_costs() {
    let ts = TestServer::start();
    let (_, c) = world(&ts);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), g("0000002"), g("0000003"), g("0000004")],
    );
    let h = ts.pc_office("박시험");
    let rejected = unit_id(&ts, "0000004");
    assert_eq!(
        h.post(
            &format!("/pc/api/units/{rejected}/remove"),
            &json!({"reason": "박스 없음"})
        )
        .status,
        200
    );
    assert_eq!(
        h.post(&format!("/pc/api/batches/{id}/confirm"), &json!({}))
            .status,
        200
    );
    sql(
        &ts,
        "UPDATE units SET cost = 5000, cost_auto = 0 WHERE number = '0000003'",
    );
    sql(
        &ts,
        "UPDATE units SET cost = 319000, cost_auto = 1 WHERE number = '0000004'",
    );
    let sets_before = datas(&ts, "cost_set").len();

    let r = patch_batch(&h, &id, &json!({ "supplier_id": c }));
    assert_eq!(r.status, 200);
    assert_eq!(r.json()["cost_cleared"], 3);
    let costs: Vec<(String, Option<i64>, i64)> = ts.read(|conn| {
        let mut st = conn
            .prepare(
                "SELECT number, cost, cost_auto FROM units WHERE batch_id = ?1 ORDER BY number",
            )
            .unwrap();
        st.query_map([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    assert_eq!(
        costs,
        vec![
            ("0000001".to_string(), None, 0),
            ("0000002".to_string(), None, 0),
            ("0000003".to_string(), Some(5000), 0),
            ("0000004".to_string(), None, 0),
        ]
    );
    let cleared: Vec<_> = events(&ts, "cost_set")
        .into_iter()
        .skip(sets_before)
        .collect();
    assert_eq!(cleared.len(), 3);
    for (data, reason, actor, _) in &cleared {
        assert_eq!(
            *data,
            json!({"before": 319000, "after": null, "auto": true})
        );
        assert_eq!(reason.as_deref(), Some("거래처 바꿈"));
        assert_eq!(actor.as_deref(), Some("박시험"));
    }
    assert!(cleared.iter().any(|e| e.3 == Some(rejected)));
    let edited = datas(&ts, "batch_edited");
    assert_eq!(edited.len(), 1);
    assert_eq!(edited[0]["field"], "supplier_id");
    assert_eq!(edited[0]["after"], c);

    let all = count(&ts, "SELECT COUNT(*) FROM events");
    let r = patch_batch(&h, &id, &json!({ "supplier_id": c }));
    assert_eq!(r.json()["cost_cleared"], 0);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM events"), all);
}

#[test]
fn place_change_needs_pending_and_reason() {
    let ts = TestServer::start();
    world(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let dasan = seed::place_id(&ts, "다산");
    let h = ts.pc_office("박시험");
    let r = patch_batch(&h, &id, &json!({ "place_id": dasan }));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "reason");
    let r = patch_batch(&h, &id, &json!({ "place_id": dasan, "reason": "   " }));
    assert_eq!(r.json()["error"]["field"], "reason");
    let r = patch_batch(
        &h,
        &id,
        &json!({ "place_id": dasan, "reason": "잘못 고름" }),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["place"]["name"], "다산");
    assert_eq!(v["place_reason"], "잘못 고름");
    for u in v["units"].as_array().unwrap() {
        assert_eq!(u["place_id"], dasan);
    }
    let edited = events(&ts, "batch_edited");
    assert_eq!(edited.len(), 1);
    assert_eq!(edited[0].0["field"], "place_id");
    assert_eq!(edited[0].0["after"], dasan);
    assert_eq!(edited[0].1.as_deref(), Some("잘못 고름"));
    assert_eq!(
        patch_batch(&h, &id, &json!({ "place_id": dasan })).status,
        200
    );
    assert_eq!(events(&ts, "batch_edited").len(), 1);

    let closed = seed::place(&ts, "폐점", 9);
    sql(&ts, "UPDATE places SET active = 0 WHERE name = '폐점'");
    let r = patch_batch(
        &h,
        &id,
        &json!({ "place_id": closed, "reason": "잘못 고름" }),
    );
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "place_id");

    assert_eq!(
        h.post(&format!("/pc/api/batches/{id}/confirm"), &json!({}))
            .status,
        200
    );
    let changdong = seed::place_id(&ts, "창동");
    let r = patch_batch(
        &h,
        &id,
        &json!({ "place_id": changdong, "reason": "잘못 고름" }),
    );
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
}

/// 묶음 위치를 바꿀 때는 묶음의 옛 위치에 그대로 있는 확인 대기 폰만 따라가요. 다른 매장이 이관했거나
/// [위치 고치기]로 이미 옮긴 폰은 그 자리에 남아요.
#[test]
fn place_change_leaves_phones_already_moved_elsewhere() {
    let ts = TestServer::start();
    world(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001"), g("0000002")]);
    let changdong = seed::place_id(&ts, "창동");
    let dasan = seed::place_id(&ts, "다산");
    let main = seed::place_id(&ts, "본점");
    // 묶음은 창동에 있고, 둘째 폰만 본점으로 옮겨졌어요(상태는 그대로 확인 대기).
    seed::set_unit(&ts, "0000002", &format!("place_id = {main}"));
    let h = ts.pc_office("박시험");
    let before = h.get(&format!("/pc/api/batches/{id}")).json();
    assert_eq!(before["place"]["place_id"], changdong);
    let r = patch_batch(
        &h,
        &id,
        &json!({ "place_id": dasan, "reason": "잘못 고름" }),
    );
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["place"]["name"], "다산");
    let place_of = |number: &str| {
        v["units"]
            .as_array()
            .unwrap()
            .iter()
            .find(|u| u["number"] == number)
            .map(|u| u["place_id"].clone())
            .unwrap()
    };
    assert_eq!(place_of("0000001"), dasan);
    assert_eq!(place_of("0000002"), main);
    // 폰 두 대 모두 확인 대기 그대로이고, 묶음 고침 기록은 한 줄이에요.
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM units WHERE state = 'pending'"),
        2
    );
    let edited = events(&ts, "batch_edited");
    assert_eq!(edited.len(), 1);
    assert_eq!(edited[0].0["before"], changdong);
    assert_eq!(edited[0].0["after"], dasan);
}

/// 최종 점검 SRVSTOCK-4: 한 대를 [빼기]한 뒤 묶음 위치를 바꾸고 [빼기 취소]하면, 그 한 대만 옛 매장에 남아 재고조사에서
/// 없는 것이 됐어요. [빼기]한 폰도 묶음을 따라가요. 언제 바뀌었는지(`state_at`)는 [빼기 취소]가 적어요.
#[test]
fn place_change_moves_removed_phones_too() {
    let ts = TestServer::start();
    world(&ts);
    let id = ts.app_batch(
        "김시험",
        "0420",
        vec![g("0000001"), g("0000002"), g("0000003")],
    );
    let dasan = seed::place_id(&ts, "다산");
    let main = seed::place_id(&ts, "본점");
    // 셋째는 [빼기]하기 전에 이미 본점으로 옮겨진 폰이에요(그 자리에 남아요).
    seed::set_unit(&ts, "0000003", &format!("place_id = {main}"));
    let h = ts.pc_office("박시험");
    let admin = ts.pc_admin();
    for number in ["0000002", "0000003"] {
        let r = h.post(
            &format!("/pc/api/units/{}/remove", unit_id(&ts, number)),
            &json!({ "reason": "박스가 비었어요" }),
        );
        assert_eq!(r.status, 200, "{}", r.code());
    }
    let state_at = |number: &str| -> i64 {
        ts.read(|c| {
            c.query_row(
                "SELECT state_at FROM units WHERE number = ?1",
                [number],
                |r| r.get(0),
            )
            .unwrap()
        })
    };
    let removed_at = state_at("0000002");
    ts.clock.add(60_000);
    let r = patch_batch(
        &h,
        &id,
        &json!({ "place_id": dasan, "reason": "잘못 고름" }),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(state_at("0000002"), removed_at);
    ts.clock.add(60_000);
    for number in ["0000002", "0000003"] {
        let r = admin.post(
            &format!("/pc/api/units/{}/undo-reject", unit_id(&ts, number)),
            &json!({ "reason": "박스 안에 있었어요" }),
        );
        assert_eq!(r.status, 200, "{}", r.code());
    }
    let r = h.post(&format!("/pc/api/batches/{id}/confirm"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let places: Vec<(String, String, i64)> = ts.read(|c| {
        let mut st = c
            .prepare("SELECT number, state, place_id FROM units ORDER BY number")
            .unwrap();
        st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    });
    let want = |number: &str, place: i64| (number.to_string(), "stock".to_string(), place);
    assert_eq!(
        places,
        vec![
            want("0000001", dasan),
            want("0000002", dasan),
            want("0000003", main)
        ]
    );
}

/// 같은 지적의 둘째: 창동을 세는 동안 확인 대기 묶음의 위치를 다산으로 바꾸면, 창동에서 찍힌 박스가 '조사 중에 바뀜' 표시
/// 없이 남는 것으로만 나왔어요. 위치가 바뀐 때도 `state_at`에 적어요.
#[test]
fn place_change_during_a_stocktake_is_marked_changed() {
    let ts = TestServer::start();
    world(&ts);
    let id = ts.app_batch("김시험", "0420", vec![g("0000001")]);
    let changdong = seed::place_id(&ts, "창동");
    let dasan = seed::place_id(&ts, "다산");
    ts.clock.add(3_600_000);
    let started_at = ts.state.clock.now_ms();
    ts.clock.add(60_000);
    let r = patch_batch(
        &ts.pc_office("박시험"),
        &id,
        &json!({ "place_id": dasan, "reason": "잘못 고름" }),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    ts.clock.add(60_000);
    ts.work_today("이시험", "창동");
    let lee = ts.login("이시험", "1357");
    let r = ts.http().with_token(&lee).post(
        "/api/v1/stocktakes",
        &json!({
            "stocktake_id": goodphone_server::ids::new_uuid_v4(),
            "place_id": changdong,
            "supplier_id": null,
            "started_at": started_at,
            "units": [{ "brand": "samsung", "number": "0000001" }],
        }),
    );
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    assert_eq!(v["extra"][0]["number"], "0000001");
    assert_eq!(v["extra"][0]["changed"], true, "{v}");
    assert_eq!(v["counts"]["changed"], 1, "{v}");
}

#[test]
fn rejected_batch_and_field_limits() {
    let ts = TestServer::start();
    world(&ts);
    let gone = ts.app_batch("김시험", "0420", vec![g("0000001")]);
    let h = ts.pc_office("박시험");
    assert_eq!(
        h.post(
            &format!("/pc/api/batches/{gone}/reject"),
            &json!({"reason": "다른 매장 박스"})
        )
        .status,
        200
    );
    let r = patch_batch(&h, &gone, &json!({"note": "x"}));
    assert_eq!(r.status, 409);
    assert_eq!(r.code(), "bad_state");
    assert_eq!(patch_batch(&h, &gone, &json!({})).status, 200);

    let id = ts.app_batch("이시험", "1357", vec![g("0000002")]);
    assert_eq!(
        h.post(&format!("/pc/api/batches/{id}/confirm"), &json!({}))
            .status,
        200
    );
    let r = patch_batch(&h, &id, &json!({"tracking_no": "TEST-0002"}));
    assert_eq!(r.status, 200);
    let v = r.json();
    assert_eq!(v["tracking_no"], "TEST-0002");
    assert_eq!(v["cost_cleared"], 0);
    assert_eq!(
        datas(&ts, "batch_edited"),
        vec![json!({"field": "tracking_no", "before": null, "after": "TEST-0002"})]
    );
    let r = patch_batch(&h, &id, &json!({"tracking_no": "T".repeat(41)}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "tracking_no");
    let r = patch_batch(&h, &id, &json!({"receive_method": "air"}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "receive_method");
    let r = patch_batch(&h, &id, &json!({"supplier_id": null}));
    assert_eq!(r.status, 400);
    assert_eq!(r.json()["error"]["field"], "supplier_id");
    let r = patch_batch(&h, &id, &json!({"supplier_id": 7}));
    assert_eq!(r.json()["error"]["field"], "supplier_id");
    let r = patch_batch(&h, &id, &json!({"state": "pending"}));
    assert_eq!(r.json()["error"]["field"], "state");
    let v = patch_batch(
        &h,
        &id,
        &json!({"tracking_no": null, "note": "메모", "receive_method": "quick"}),
    )
    .json();
    assert_eq!(v["tracking_no"], Value::Null);
    assert_eq!(v["note"], "메모");
    assert_eq!(v["receive_method"], "quick");
    assert_eq!(datas(&ts, "batch_edited").len(), 4);
    let r = ts
        .pc()
        .patch(&format!("/pc/api/batches/{id}"), &json!({"note": "x"}));
    assert_eq!(r.status, 401);
    let r = ts
        .pc_office("박시험")
        .without_header("Origin")
        .patch(&format!("/pc/api/batches/{id}"), &json!({"note": "x"}));
    assert_eq!(r.code(), "bad_origin");
}
