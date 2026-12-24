//! 붙여넣기 입고 묶음 PS2: 거래처와 모델의 평소 통신사(설계 3-3). 값은 모두 지어낸 것이에요.

use goodphone_server::ids;
use goodphone_server::intake::usual::{
    usual_carrier_of_model, usual_carrier_of_supplier, Often, Usual, LOOK_SQL, MODEL_SQL, NEWER_SQL,
    SUPPLIER_SQL,
};
use goodphone_server::testkit::{body, forbidden_keys_in, seed, Http, Opts, Resp, TestServer};
use rusqlite::params;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

const PRO: &str = "UIP17PR-256 (아이폰 17 프로 256G)";
const LGU: &str = "LG U+";

/// 아이폰 17 프로 256의 실버 · 딥블루.
fn pro(ts: &TestServer) -> (i64, i64) {
    let of = |colour: &str| seed::model(ts, PRO, colour, Some("256G"), Some("아이폰 17 프로"));
    (of("실버"), of("딥블루"))
}

/// 설정에 있는 통신사 목록.
fn known() -> Vec<String> {
    ["SKT", "KT", LGU, "자급제"].map(String::from).to_vec()
}

fn of_supplier(ts: &TestServer, id: i64) -> Option<String> {
    ts.read(|c| usual_carrier_of_supplier(c, id, &known()))
        .unwrap()
}

fn of_model(ts: &TestServer, id: i64) -> Option<String> {
    ts.read(|c| usual_carrier_of_model(c, id, &known()))
        .unwrap()
}

/// 겹치지 않는 지어낸 번호.
fn number() -> String {
    static N: AtomicUsize = AtomicUsize::new(0);
    format!("GPT{:07}", N.fetch_add(1, Ordering::Relaxed))
}

/// 그 거래처에서 온 묶음(폰마다 모델과 통신사). 부를 때마다 1분씩 뒤예요. 묶음 번호와 폰 번호들.
fn put(
    ts: &TestServer,
    state: &str,
    supplier: Option<i64>,
    phones: &[(Option<i64>, &str)],
) -> (String, Vec<String>) {
    ts.advance(Duration::from_secs(60));
    let numbers: Vec<String> = phones.iter().map(|_| number()).collect();
    let units: Vec<_> = numbers
        .iter()
        .zip(phones)
        .map(|(n, (model, _))| ("apple", n.as_str(), *model))
        .collect();
    let id = seed::batch(ts, "창동", state, &units, "2026-12-01");
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2, confirmed_at = CASE WHEN ?3 THEN received_at END
             WHERE batch_id = ?1",
            params![id, supplier, state != "pending"],
        )?;
        for (number, (_, carrier)) in numbers.iter().zip(phones) {
            tx.execute(
                "UPDATE units SET carrier = ?2 WHERE number = ?1",
                params![number, carrier],
            )?;
        }
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap();
    (id, numbers)
}

/// 그 거래처에서 그 모델로 들어와 확인한 묶음(통신사는 먼저 넣은 폰부터).
fn came(
    ts: &TestServer,
    supplier: Option<i64>,
    model: Option<i64>,
    carriers: &[&str],
) -> (String, Vec<String>) {
    let phones: Vec<_> = carriers.iter().map(|c| (model, *c)).collect();
    put(ts, "stock", supplier, &phones)
}

// ───────── 셈 ─────────

#[test]
fn usual_carrier_is_the_one_almost_every_phone_had() {
    let ts = TestServer::start();
    let (lg, kt) = (|n: usize| vec![LGU; n], |n: usize| vec!["KT"; n]);
    let cases = [
        ("폰이 없으면 몰라요", vec![], None),
        ("한 대뿐이어도 모두 같아요", lg(1), Some(LGU)),
        ("열 대가 안 되면 하나만 달라도 몰라요", [lg(8), kt(1)].concat(), None),
        ("열 대에 하나는 봐줘요", [lg(9), kt(1)].concat(), Some(LGU)),
        ("열아홉 대에 둘은 열에 아홉이 안 돼요", [lg(17), kt(2)].concat(), None),
        ("스무 대에 둘은 열에 아홉이에요", [lg(18), kt(2)].concat(), Some(LGU)),
        ("새것부터 30대만 봐요", [kt(40), lg(30)].concat(), Some(LGU)),
        ("새것 30대에 셋이 달라요", [lg(40), kt(3)].concat(), Some(LGU)),
        ("새것 30대에 넷이 달라요", [lg(40), kt(4)].concat(), None),
        (
            "모름 · 빈 글 · 목록에 없는 통신사는 안 세요",
            vec!["unknown", LGU, "", "없는 통신사", "unknown"],
            Some(LGU),
        ),
        ("모름뿐이면 몰라요", vec!["unknown", "unknown"], None),
    ];
    for (n, (why, carriers, want)) in cases.into_iter().enumerate() {
        let supplier = seed::supplier(&ts, &format!("거래처 {n}"), None);
        let model = seed::model(&ts, &format!("모델 {n}"), "블랙", None, None);
        came(&ts, Some(supplier), Some(model), &carriers);
        let want = want.map(String::from);
        assert_eq!(of_supplier(&ts, supplier), want, "거래처: {why}");
        assert_eq!(of_model(&ts, model), want, "모델: {why}");
    }
}

/// 늦게 확인한 것이 새것이에요: 먼저 올린 묶음을 나중에 확인했으면 그 폰부터 봐요.
#[test]
fn newer_means_confirmed_later() {
    let ts = TestServer::start();
    let supplier = seed::supplier(&ts, "가 거래처", None);
    let model = pro(&ts).0;
    let (first, _) = came(&ts, Some(supplier), Some(model), &[LGU; 30]);
    came(&ts, Some(supplier), Some(model), &["KT"; 30]);
    let both = || (of_supplier(&ts, supplier), of_model(&ts, model));
    assert_eq!(both(), (Some("KT".into()), Some("KT".into())));
    ts.advance(Duration::from_secs(60));
    let now = ts.state.clock.now_ms();
    ts.write(|tx| {
        tx.execute_batch(&format!(
            "UPDATE batches SET confirmed_at = {now} WHERE batch_id = '{first}';
             UPDATE units SET confirmed_at = {now} WHERE batch_id = '{first}';"
        ))
    })
    .unwrap();
    assert_eq!(both(), (Some(LGU.into()), Some(LGU.into())));
}

/// 한 번이라도 재고가 된 폰만 세요. 지금 나갔거나 옮기는 중이어도 세고, 확인 대기만 있던 것 · 반려(되돌린 들여오기도) · 지운 것 ·
/// 시험 묶음은 안 세요.
#[test]
fn only_phones_that_became_stock_are_counted() {
    let ts = TestServer::start();
    let model = pro(&ts).0;
    let cases = [
        ("state = 'stock'", true),
        ("state = 'transit'", true),
        ("state = 'customer_out'", true),
        ("state = 'out', out_kind = 'sale', out_at = 1", true),
        ("state = 'out', out_kind = 'sale', out_at = 1, confirmed_at = NULL", false),
        ("state = 'pending', confirmed_at = NULL", false),
        ("state = 'pending'", false), // 되돌린 들여오기의 반려를 취소하면 확인 표시가 남아 있어요
        ("state = 'rejected', confirmed_at = NULL", false),
        ("state = 'rejected'", false),
        ("test = 1", false),
        ("deleted = 1", false),
    ];
    for (n, (set, counted)) in cases.into_iter().enumerate() {
        let supplier = seed::supplier(&ts, &format!("거래처 {n}"), None);
        let (_, numbers) = came(&ts, Some(supplier), Some(model), &[LGU]);
        seed::set_unit(&ts, &numbers[0], set);
        let want = counted.then(|| LGU.to_string());
        assert_eq!(of_supplier(&ts, supplier), want, "거래처: {set}");
        assert_eq!(of_model(&ts, model), want, "모델: {set}");
        // 다음 것만 세게 치워요
        seed::set_unit(&ts, &numbers[0], "deleted = 1");
    }
    // 지운 묶음의 폰
    let supplier = seed::supplier(&ts, "지운 묶음 거래처", None);
    let (id, _) = came(&ts, Some(supplier), None, &[LGU]);
    ts.write(|tx| tx.execute("UPDATE batches SET deleted = 1 WHERE batch_id = ?1", [id]))
        .unwrap();
    assert_eq!(of_supplier(&ts, supplier), None);
}

/// 몇 달 뒤 폰이 많아져도 그 거래처 · 그 모델의 폰만 읽어요.
#[test]
fn usual_carrier_queries_use_their_indexes() {
    let ts = TestServer::start();
    let plan = ts.plan(SUPPLIER_SQL);
    assert!(
        plan[0].contains("INDEX batches_supplier (supplier_id=?"),
        "{plan:?}"
    );
    assert!(
        plan[1].contains("INDEX units_batch_number (batch_id=?)"),
        "{plan:?}"
    );
    let plan = ts.plan(MODEL_SQL);
    assert!(
        plan[0].contains("INDEX units_model (model_id=?"),
        "{plan:?}"
    );
    let plan = ts.plan(NEWER_SQL);
    assert_eq!(plan.len(), 2, "차례를 따로 세우지 않아요: {plan:?}");
    assert!(
        plan[1].contains("INDEX batches_supplier (supplier_id=? AND confirmed_at>?)"),
        "{plan:?}"
    );
    let plan = ts.plan(LOOK_SQL);
    for index in ["units_batch_number (batch_id=?)", "events_unit (unit_id=?)"] {
        assert!(plan.iter().any(|p| p.contains(index)), "{plan:?}");
    }
    assert!(!plan.iter().any(|p| p.contains("SCAN")), "{plan:?}");
}

/// 한 요청 안에서 같은 모델 · 같은 거래처는 한 번만 물어요.
#[test]
fn one_request_asks_once() {
    let ts = TestServer::start();
    let supplier = seed::supplier(&ts, "가 거래처", None);
    let model = pro(&ts).0;
    came(&ts, Some(supplier), None, &[LGU]);
    let mut usual = Usual::new(known());
    let one = Often {
        carrier: LGU.into(),
        how: "few",
    };
    let same_id = ts.read(|c| {
        [
            usual.often_of_supplier(c, supplier).unwrap(),
            usual.often_of_model(c, supplier).unwrap(),
        ]
    });
    assert_eq!(same_id, [Some(one.clone()), None], "거래처와 모델은 번호가 같아도 남이에요");
    came(&ts, Some(supplier), Some(model), &[LGU]);
    let mut usual = Usual::new(known());
    let ask = |usual: &mut Usual| {
        ts.read(|c| {
            (
                usual.often_of_supplier(c, supplier).unwrap(),
                usual.often_of_model(c, model).unwrap(),
            )
        })
    };
    assert_eq!(ask(&mut usual), (Some(one.clone()), Some(one.clone())));
    came(&ts, Some(supplier), Some(model), &["KT"]);
    assert_eq!(ask(&mut usual), (Some(one.clone()), Some(one.clone())));
    assert_eq!(ask(&mut Usual::new(known())), (None, None));
}

// ───────── 주는 곳 ─────────

/// 200이고 값(입고가 · 출고가 · 결제) 칸이 하나도 없는 답.
fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
    let v = r.json();
    assert_eq!(forbidden_keys_in(&v), Vec::<String>::new(), "{v}");
    v
}

/// 직원(김시험) · 개통실(박시험) · 관리자의 PC.
fn everyone(ts: &TestServer) -> [Http; 3] {
    [
        ts.pc_staff("김시험"),
        ts.pc_office("박시험"),
        ts.pc_admin(),
    ]
}

/// 김시험(오늘 창동)의 앱.
fn kim(ts: &TestServer) -> Http {
    ts.work_today("김시험", "창동");
    ts.http().with_token(&ts.login("김시험", "0420"))
}

/// 거래처 목록을 주는 두 곳([입고하기] · 앱)은 [거래처 관리]에 비어 있는 기본 통신사를 평소 통신사로 채워 줘요. 사람이 정한 것은
/// 그대로 이기고, 배운 것은 어디에도 적지 않아요. [입고하기]에는 배워서 채운 것인지(`default_auto`)도 줘요.
#[test]
fn both_lists_fill_a_blank_default_with_the_usual_carrier() {
    let ts = TestServer::start();
    let blank = seed::supplier(&ts, "가 거래처", None);
    let set = seed::supplier(&ts, "나 거래처", Some("KT"));
    let gone = seed::supplier(&ts, "다 거래처", Some("없어진 통신사"));
    let new = seed::supplier(&ts, "라 거래처", None);
    let usual = seed::supplier_id(&ts, "시험거래처");
    for id in [blank, set, gone] {
        came(&ts, Some(id), None, &[LGU, LGU]);
    }
    came(&ts, Some(new), None, &["KT", LGU]);
    let supplier = |id: i64, name: &str, default: Value, usual: Value| json!({"supplier_id": id, "name": name, "default_carrier": default, "usual_carrier": usual});
    let want = json!([
        supplier(blank, "가 거래처", json!(LGU), json!(LGU)),
        supplier(set, "나 거래처", json!("KT"), json!(LGU)),
        supplier(gone, "다 거래처", json!(LGU), json!(LGU)),
        supplier(new, "라 거래처", Value::Null, Value::Null),
        supplier(usual, "시험거래처", json!("SKT"), Value::Null),
    ]);
    let mut want = want;
    for n in [0, 1, 2] {
        want[n]["usual_how"] = json!("few");
    }
    assert_eq!(ok(&kim(&ts).get("/api/v1/lists"))["suppliers"], want);
    for n in [0, 2] {
        want[n]["default_auto"] = json!(true);
    }
    for h in everyone(&ts) {
        assert_eq!(ok(&h.get("/pc/api/intake/lists"))["suppliers"], want);
    }

    // [거래처 관리]는 사람이 정한 값만 보여 줘요
    let v = ts.pc_office("박시험").get("/pc/api/suppliers").json();
    let kept: Vec<(&Value, bool)> = v["suppliers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| (&s["default_carrier"], s.get("usual_carrier").is_some()))
        .collect();
    assert_eq!(kept.len(), 5);
    assert!(kept.iter().all(|(_, told)| !told));
    assert_eq!((kept[0].0, kept[1].0), (&Value::Null, &json!("KT")));
    let saved: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM suppliers WHERE default_carrier = ?1",
            [LGU],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(saved, 0);
}

/// 화면이 '늘'이라고 말해도 되는지도 줘요: 열 대가 안 되면 `few`, 열 대부터는 모두 같으면 `all`, 다른 것이 섞였으면 `most`.
#[test]
fn how_usual_it_was_comes_along() {
    let ts = TestServer::start();
    let cases = [
        (vec![LGU; 1], json!("few")),
        (vec![LGU; 9], json!("few")),
        (vec![LGU; 10], json!("all")),
        (vec![LGU; 40], json!("all")),
        ([vec![LGU; 9], vec!["KT"; 1]].concat(), json!("most")),
        ([vec![LGU; 9], vec!["unknown"; 3]].concat(), json!("few")),
        (vec![LGU, "KT"], Value::Null),
        (vec![], Value::Null),
    ];
    let mut want = Vec::new();
    for (n, (carriers, how)) in cases.into_iter().enumerate() {
        let supplier = seed::supplier(&ts, &format!("거래처 {n}"), None);
        let model = seed::model(&ts, &format!("모델 {n}"), "블랙", None, None);
        came(&ts, Some(supplier), Some(model), &carriers);
        want.push((supplier, model, how));
    }
    let h = ts.pc_staff("김시험");
    let lists = ok(&h.get("/pc/api/intake/lists"));
    let models = ok(&h.get("/pc/api/intake/models"));
    for (supplier, model, how) in want {
        for (list, key, id) in [
            (&lists["suppliers"], "supplier_id", supplier),
            (&models["models"], "model_id", model),
        ] {
            let mut rows = list.as_array().unwrap().iter();
            let row = rows.find(|x| x[key] == id).unwrap();
            // 평소를 모르면 칸이 없어요
            assert_eq!(row.get("usual_how").cloned().unwrap_or_default(), how, "{row}");
            assert_eq!(row["usual_carrier"].is_null(), how.is_null(), "{row}");
        }
    }
}

/// 모델을 정한 줄 · 고를 후보 · 찾은 모델 · 앱의 미리 검사에 그 모델의 평소 통신사가 같이 와요.
#[test]
fn models_come_with_their_usual_carrier() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    came(&ts, None, Some(silver), &[LGU]);
    came(&ts, None, Some(blue), &["KT", LGU]);
    let row = |number: &str, name: &str| json!({"brand": "apple", "number": number, "name": name});
    let usual = |v: &Value| {
        let list = v.as_array().unwrap();
        let mut out: Vec<(i64, Value)> = list
            .iter()
            .map(|m| (m["model_id"].as_i64().unwrap(), m["usual_carrier"].clone()))
            .collect();
        out.sort_by_key(|(id, _)| *id);
        out
    };
    let both = vec![(silver, json!(LGU)), (blue, Value::Null)];
    let ask = json!({"rows": [
        row("GPTEST0001", "아이폰17프로 256 실버"),
        row("GPTEST0002", "아이폰17프로 256 딥블루"),
        row("GPTEST0003", "아이폰 17 프로 256"),
        row("GPTEST0004", ""),
    ]});
    for h in everyone(&ts) {
        let v = ok(&h.post("/pc/api/intake/read", &ask));
        let rows = v["rows"].as_array().unwrap();
        assert_eq!(rows[0]["model"]["model_id"], silver);
        assert_eq!(rows[0]["model"]["usual_carrier"], LGU);
        assert_eq!(rows[1]["model"]["model_id"], blue);
        assert_eq!(
            rows[1]["model"].get("usual_carrier"),
            Some(&Value::Null),
            "섞였으면 비워서 와요"
        );
        assert_eq!(rows[2]["model"], Value::Null);
        assert_eq!(usual(&rows[2]["candidates"]), both);
        assert_eq!(rows[3]["model"], Value::Null);
        let v = ok(&h.get("/pc/api/intake/models"));
        assert_eq!(usual(&v["models"]), both);
        // 그 줄의 모델을 찾을 때(`find`)도요
        let find = json!({"rows": [row("GPTEST0004", "")], "find": "17 프로"});
        let v = ok(&h.post("/pc/api/intake/read", &find));
        assert_eq!(usual(&v["models"]), both);
    }

    let pasted = |number: &str, name: &str| {
        let mut u = body::unit_manual(number);
        u["via"] = json!("paste");
        u["name_text"] = json!(name);
        u
    };
    let v = ok(&kim(&ts).post(
        "/api/v1/check",
        &json!({"batch_id": ids::new_uuid_v4(), "units": [
            pasted("GPTEST0001", "아이폰17프로 256 실버"),
            pasted("GPTEST0002", "아이폰17프로 256 딥블루"),
            pasted("GPTEST0003", "아이폰 17 프로 256"),
        ]}),
    ));
    let told: Vec<Option<&Value>> = v["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u.get("usual_carrier"))
        .collect();
    let null = Value::Null;
    assert_eq!(told, [Some(&json!(LGU)), Some(&null), Some(&null)]);
    // 몇 대뿐이면 앱도 '늘'이라고 하지 않게 얼마나 늘 그랬는지도 줘요. 모르면 그 칸이 없어요
    let how = |n: usize| v["units"][n].get("usual_how");
    assert_eq!([how(0), how(1), how(2)], [Some(&json!("few")), None, None]);
}

/// 그 폰의 통신사 알림 칸들(`carrier_usual` · `carrier_usual_by` · `carrier_usual_how` · `carrier_guess`)만.
fn told(u: &Value) -> Value {
    let cells = u.as_object().unwrap().iter();
    cells
        .filter(|(key, _)| key.starts_with("carrier_"))
        .map(|(key, v)| (key.clone(), v.clone()))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

fn said(carrier: &str, by: &str, how: &str) -> Value {
    json!({"carrier_usual": carrier, "carrier_usual_by": by, "carrier_usual_how": how})
}

/// 확인 화면의 폰마다의 알림과, 묶음 표시의 (평소와 다른 폰, 짐작한 폰) 수. 목록의 표시도 같은 수여야 해요.
fn seen(h: &Http, id: &str) -> (Vec<Value>, (Value, Value)) {
    let r = h.get(&format!("/pc/api/batches/{id}"));
    assert_eq!(r.status, 200, "{}", r.json());
    let v = r.json();
    let list = h.get(&format!("/pc/api/batches?state={}", v["state"].as_str().unwrap()));
    let rows = list.json()["batches"].as_array().unwrap().clone();
    let row = rows.iter().find(|b| b["batch_id"] == id).unwrap();
    assert_eq!(row["marks"], v["marks"], "목록과 묶음 보기가 다른 말을 해요");
    let mark = |key: &str| v["marks"][key].clone();
    let units = v["units"].as_array().unwrap().iter().map(told).collect();
    (units, (mark("carrier_odd"), mark("carrier_guess")))
}

fn marks(odd: i64, guess: i64) -> (Value, Value) {
    (json!(odd), json!(guess))
}

/// 200이어야 하는 일.
fn done(r: Resp) -> Value {
    assert_eq!(r.status, 200, "{}", r.json());
    r.json()
}

/// 개통실 확인 화면: 통신사가 평소와 다른 폰만 그 평소 것을 말해 줘요. 거래처가 먼저고, 거래처로 모르면 모델이에요. 거래처를 바꾸거나 통신사를
/// 고치면 다시 견주고, [확인]을 막지 않아요. 목록과 위 표시 줄에는 그런 폰의 수가 있어요('모름'은 따로 세는 표시가 있어서 빼요).
#[test]
fn the_confirm_screen_tells_carriers_that_are_not_the_usual_one() {
    let ts = TestServer::start();
    let (silver, blue) = pro(&ts);
    let [had, new] = ["가 거래처", "나 거래처"].map(|n| seed::supplier(&ts, n, None));
    came(&ts, Some(had), None, &[LGU; 10]);
    came(&ts, None, Some(silver), &["KT"; 2]);
    let phones = [
        (Some(silver), LGU),
        (Some(silver), "SKT"),
        (Some(blue), "KT"),
        (Some(silver), "unknown"),
    ];
    let (id, _) = put(&ts, "pending", Some(had), &phones);
    let h = ts.pc_office("박시험");
    let path = format!("/pc/api/batches/{id}");
    let same = || json!({});
    let by_supplier = || said(LGU, "supplier", "all");
    let by_model = || said("KT", "model", "few");
    let of_had = || {
        let units = vec![same(), by_supplier(), by_supplier(), by_supplier()];
        (units, marks(2, 0))
    };
    assert_eq!(seen(&h, &id), of_had());

    // 아직 모르는 거래처로 바꾸면 모델과 견줘요(딥블루는 모델로도 몰라요)
    done(h.patch(&path, &json!({ "supplier_id": new })));
    let units = vec![by_model(), by_model(), same(), by_model()];
    assert_eq!(seen(&h, &id), (units, marks(2, 0)));
    done(h.patch(&path, &json!({ "supplier_id": had })));
    assert_eq!(seen(&h, &id), of_had());
    done(h.patch(&path, &json!({ "supplier_id": new })));

    // 통신사를 고친 폰의 답
    let units = h.get(&path).json()["units"].clone();
    let unit = |n: usize| format!("/pc/api/units/{}", units[n]["unit_id"]);
    let set = |n: usize, carrier: &str| {
        told(&done(h.patch(&unit(n), &json!({ "carrier": carrier }))))
    };
    assert_eq!(set(1, "KT"), same());
    assert_eq!(set(1, "SKT"), by_model());

    // 뺀 폰에는 말하지 않고, 다른 것이 남아 있어도 확인할 수 있어요
    done(h.post(
        &format!("{}/remove", unit(3)),
        &json!({ "reason": "잘못 올림" }),
    ));
    let units = vec![by_model(), by_model(), same(), same()];
    assert_eq!(seen(&h, &id), (units.clone(), marks(2, 0)));
    assert_eq!(h.get(&path).json()["confirm_blockers"], json!([]));
    done(h.post(&format!("{path}/confirm"), &json!({})));

    // 확인이 끝난 묶음은 할 일이 없어서 말하지 않아요. 통신사를 바꾼 거래처의 옛 묶음마다 뜨면 거짓말이 돼요
    assert_eq!(seen(&h, &id), (vec![same(); 4], marks(0, 0)));
    assert_eq!(set(1, "SKT"), same());
    // [확인]을 되돌리면 다시 봐야 해요. 이 묶음의 폰은 평소로 안 세요
    let undo = json!({ "reason": "잘못 확인" });
    done(ts.pc_admin().post(&format!("{path}/undo-confirm"), &undo));
    assert_eq!(seen(&h, &id), (units, marks(2, 0)));

    // 반려한 묶음도요
    let (id, _) = put(&ts, "pending", Some(had), &[(Some(silver), "SKT")]);
    assert_eq!(seen(&h, &id), (vec![by_supplier()], marks(1, 0)));
    let no = json!({ "reason": "다른 매장 박스" });
    done(h.post(&format!("/pc/api/batches/{id}/reject"), &no));
    assert_eq!(seen(&h, &id), (vec![same()], marks(0, 0)));
}

/// [확인]을 되돌렸는데 벌써 팔린 폰이 남은 묶음: 그 폰은 같이 잘못 들어왔을 수 있어서 평소로 안 세요. 목록의 수도 같아요.
#[test]
fn a_sold_phone_of_the_same_batch_does_not_vouch_for_the_rest() {
    let ts = TestServer::start();
    let model = pro(&ts).0;
    let new = seed::supplier(&ts, "가 거래처", None);
    came(&ts, None, Some(model), &[LGU; 2]);
    let phones = [(Some(model), "KT"), (Some(model), LGU)];
    let (id, numbers) = put(&ts, "pending", Some(new), &phones);
    let h = ts.pc_office("박시험");
    let odd = vec![said(LGU, "model", "few"), json!({})];
    assert_eq!(seen(&h, &id), (odd.clone(), marks(1, 0)));

    let path = format!("/pc/api/batches/{id}");
    done(h.post(&format!("{path}/confirm"), &json!({})));
    let now = ts.state.clock.now_ms();
    let sold = format!("state = 'out', out_kind = 'sale', out_at = {now}");
    seed::set_unit(&ts, &numbers[1], &sold);
    seed::set_unit(&ts, &numbers[0], "state = 'pending', confirmed_at = NULL");
    ts.write(|tx| tx.execute("UPDATE batches SET state = 'pending' WHERE batch_id = ?1", [&id]))
        .unwrap();
    assert_eq!(seen(&h, &id), (odd, marks(1, 0)));
    // 다른 묶음에는 그 팔린 폰이 그 거래처의 평소예요
    let (other, _) = put(&ts, "pending", Some(new), &[(None, "KT")]);
    let by_supplier = said(LGU, "supplier", "few");
    assert_eq!(seen(&h, &other), (vec![by_supplier], marks(1, 0)));
}

/// 사람이 정한 거래처의 기본 통신사가 있으면 그것과 먼저 견줘요: 통신사를 바꾸기로 하고 기본을 고친 거래처에서 맞는 폰마다 노란 글이 뜨면 안
/// 돼요. 지금 목록에 없는 통신사를 정해 뒀으면 평소와 견줘요.
#[test]
fn a_default_set_by_a_person_comes_before_the_usual_one() {
    let ts = TestServer::start();
    let model = pro(&ts).0;
    let supplier = seed::supplier(&ts, "바름시험", None);
    came(&ts, Some(supplier), Some(model), &[LGU; 20]);
    let phones = [(Some(model), "KT"), (Some(model), LGU)];
    let (id, _) = put(&ts, "pending", Some(supplier), &phones);
    let h = ts.pc_office("박시험");
    let usual = said(LGU, "supplier", "all");
    let same = || json!({});
    assert_eq!(seen(&h, &id), (vec![usual.clone(), same()], marks(1, 0)));

    let path = format!("/pc/api/suppliers/{supplier}");
    done(h.patch(&path, &json!({ "default_carrier": "KT" })));
    let set = json!({"carrier_usual": "KT", "carrier_usual_by": "default"});
    assert_eq!(seen(&h, &id), (vec![same(), set], marks(1, 0)));

    ts.write(|tx| {
        let sql = "UPDATE suppliers SET default_carrier = '없어진 통신사' WHERE supplier_id = ?1";
        tx.execute(sql, [supplier])
    })
    .unwrap();
    assert_eq!(seen(&h, &id), (vec![usual, same()], marks(1, 0)));
}

/// [입고하기]가 거래처로 몰라서 짐작으로 넣은 통신사(`carrier_guess`)는 확인 화면에서도 그렇다고 말해요: 고치거나, 거래처로 알게 되거나,
/// 확인하면 없어져요. 직원이 넣은 것도 같고, 사람이 고른 것에는 말하지 않아요.
#[test]
fn a_carrier_guessed_from_the_model_is_told_until_confirmed() {
    let ts = TestServer::start();
    let model = pro(&ts).0;
    let [known, new] = ["가 거래처", "나 거래처"].map(|n| seed::supplier(&ts, n, None));
    came(&ts, Some(known), None, &[LGU; 3]);
    came(&ts, None, Some(model), &[LGU; 2]);
    ts.work_today("김시험", "창동");
    let unit = |number: &str, guess: Value| json!({"brand": "apple", "number": number, "via": "paste", "name": "아이폰17프로 256 실버", "carrier": LGU, "carrier_guess": guess});
    let batch = |place: Value, units: Vec<Value>| json!({"batch_id": ids::new_uuid_v4(), "supplier_id": new, "supplier_name": null, "receive_method": "parcel", "tracking_no": null, "note": null, "place_id": place, "place_reason": null, "units": units});
    let h = ts.pc_office("박시험");
    let guess = || json!({"carrier_guess": true});
    let same = || json!({});

    let b = batch(
        Value::Null,
        vec![
            unit("GPTEST0001", json!(true)),
            unit("GPTEST0002", json!(true)),
            unit("GPTEST0003", json!(false)),
            unit("GPTEST0004", Value::Null),
        ],
    );
    ok(&ts.pc_staff("김시험").post("/pc/api/intake", &b));
    let id = b["batch_id"].as_str().unwrap();
    let units = vec![guess(), guess(), same(), same()];
    assert_eq!(seen(&h, id), (units, marks(0, 2)));

    // 고친 폰은 사람이 정한 것이에요. 고친 것이 모델의 평소와 다르면 그 말을 해요
    let path = format!("/pc/api/batches/{id}");
    let first = h.get(&path).json()["units"][0]["unit_id"].clone();
    let set = |carrier: &str| {
        let path = format!("/pc/api/units/{first}");
        told(&done(h.patch(&path, &json!({ "carrier": carrier }))))
    };
    let odd = said(LGU, "model", "few");
    assert_eq!(set("KT"), odd);
    let units = vec![odd, guess(), same(), same()];
    assert_eq!(seen(&h, id), (units.clone(), marks(1, 1)));

    // 아는 거래처로 바꾸면 거래처와 견줘요
    done(h.patch(&path, &json!({ "supplier_id": known })));
    let by_supplier = said(LGU, "supplier", "few");
    let of_known = vec![by_supplier, same(), same(), same()];
    assert_eq!(seen(&h, id), (of_known, marks(1, 0)));
    done(h.patch(&path, &json!({ "supplier_id": new })));
    assert_eq!(seen(&h, id), (units, marks(1, 1)));

    done(h.post(&format!("{path}/confirm"), &json!({})));
    assert_eq!(seen(&h, id), (vec![same(); 4], marks(0, 0)));

    // 개통실이 넣은 것도 같고, 모양이 틀리면 안 받아요
    let place = || json!(seed::place_id(&ts, "창동"));
    let b = batch(place(), vec![unit("GPTEST0011", json!("네"))]);
    let r = h.post("/pc/api/intake", &b);
    let field = r.json()["error"]["field"].clone();
    assert_eq!((r.status, field), (400, json!("units[0].carrier_guess")));
    // '모름'은 짐작이라고 와도 짐작이 아니에요
    let mut unknown = unit("GPTEST0012", json!(true));
    unknown["carrier"] = json!("unknown");
    let b = batch(place(), vec![unit("GPTEST0011", json!(true)), unknown]);
    ok(&h.post("/pc/api/intake", &b));
    // 앞의 묶음을 확인했어도 네 대 가운데 하나가 달라서 거래처로는 아직 몰라요
    let id = b["batch_id"].as_str().unwrap();
    assert_eq!(seen(&h, id), (vec![guess(), same()], marks(0, 1)));
}

/// 앱도 거래처로 몰라서 모델로 짐작해 넣은 통신사는 그렇다고 알려요. 확인 화면의 말은 PC에서 넣은 것과 같아요. 예전 앱은 그 칸이 없어요.
#[test]
fn the_app_tells_a_guessed_carrier_too() {
    let ts = TestServer::start();
    let model = pro(&ts).0;
    let new = seed::supplier(&ts, "나 거래처", None);
    came(&ts, None, Some(model), &[LGU; 2]);
    let unit = |number: &str, guess: Option<Value>| {
        let mut u = body::unit_manual(number);
        u["via"] = json!("paste");
        u["name_text"] = json!("아이폰17프로 256 실버");
        u["carrier"] = json!(LGU);
        if let Some(guess) = guess {
            u["carrier_guess"] = guess;
        }
        u
    };
    let app = kim(&ts);
    let id = ids::new_uuid_v4();
    let units = vec![unit("GPTEST0001", Some(json!(true))), unit("GPTEST0002", None)];
    ok(&app.post("/api/v1/batches", &body::batch(&id, new, units)));
    let h = ts.pc_office("박시험");
    let units = vec![json!({"carrier_guess": true}), json!({})];
    assert_eq!(seen(&h, &id), (units, marks(0, 1)));

    let odd = vec![unit("GPTEST0003", Some(json!("네")))];
    let r = app.post("/api/v1/batches", &body::batch(&ids::new_uuid_v4(), new, odd));
    let field = r.json()["error"]["field"].clone();
    assert_eq!((r.status, field), (400, json!("units[0].carrier_guess")));
}

/// [입고하기]가 들고 있는 '지난번에 넣은 묶음'의 지금(`last`). 화면은 넣은 순간만 알아서, 그 뒤에 개통실이 고쳤거나 반려했거나 같은 거래처로 새로
/// 확인된 것이 있으면 여기서 알아요. 묻지 않았거나 이제 없는 묶음이면 `null`이에요.
#[test]
fn the_last_batch_comes_back_as_it_is_now() {
    let ts = TestServer::start();
    let [had, other] = ["가 거래처", "나 거래처"].map(|n| seed::supplier(&ts, n, None));
    let staff = ts.pc_staff("김시험");
    let h = ts.pc_office("박시험");
    let ask = |h: &Http, id: Value| {
        let row = json!({"brand": "apple", "number": "GPTEST0001"});
        ok(&h.post("/pc/api/intake/read", &json!({"rows": [row], "last": id})))["last"].clone()
    };
    let last = |id: &str| ask(&staff, json!(id));
    let is = |supplier: i64, carrier: Value| json!({"supplier_id": supplier, "carrier": carrier, "guess": false});
    let model = pro(&ts).0;
    let put = |state: &str, supplier: i64, carriers: &[&str]| {
        let phones: Vec<_> = carriers.iter().map(|c| (Some(model), *c)).collect();
        put(&ts, state, Some(supplier), &phones)
    };
    let set = |sql: &str, id: &str| {
        ts.write(|tx| tx.execute(&format!("UPDATE batches SET {sql} WHERE batch_id = ?1"), [id]))
            .unwrap();
    };
    came(&ts, Some(had), None, &[LGU; 30]);

    // 확인 대기면 넣은 그대로, 개통실이 폰을 고치면 고친 것이에요. 확인해도 같아요
    let (id, _) = put("pending", had, &["SKT", "SKT"]);
    assert_eq!(last(&id), is(had, json!("SKT")));
    let path = format!("/pc/api/batches/{id}");
    let units = h.get(&path).json()["units"].clone();
    for (n, want) in [(0, Value::Null), (1, json!(LGU))] {
        let unit = format!("/pc/api/units/{}", units[n]["unit_id"]);
        done(h.patch(&unit, &json!({ "carrier": LGU })));
        assert_eq!(last(&id), is(had, want), "섞였으면 어느 것인지 몰라요");
    }
    done(h.post(&format!("{path}/confirm"), &json!({})));
    assert_eq!(last(&id), is(had, json!(LGU)));
    for h in everyone(&ts) {
        assert_eq!(ask(&h, json!(id)), is(had, json!(LGU)));
    }

    // 뺀 폰은 안 세고, 모름 · 목록에 없는 통신사면 비워서 와요
    let (id, numbers) = put("pending", had, &["SKT", "KT"]);
    seed::set_unit(&ts, &numbers[0], "state = 'rejected'");
    assert_eq!(last(&id), is(had, json!("KT")));
    for odd in ["unknown", "없는 통신사"] {
        seed::set_unit(&ts, &numbers[1], &format!("carrier = '{odd}'"));
        assert_eq!(last(&id), is(had, Value::Null), "{odd}");
    }

    // 개통실이 거래처를 고치면 그 거래처의 것이에요
    seed::set_unit(&ts, &numbers[1], "carrier = 'KT'");
    done(h.patch(&format!("/pc/api/batches/{id}"), &json!({ "supplier_id": other })));
    assert_eq!(last(&id), is(other, json!("KT")));

    // 그 뒤에 같은 거래처로 들어와 확인된 것이 있으면 그것이에요. 확인 대기 · 시험 · 지운 묶음, 다른 거래처의 것은 아니에요
    let (early, _) = put("pending", had, &["자급제"]);
    let (id, _) = put("pending", had, &["SKT"]);
    let (wait, _) = put("pending", had, &["KT"]);
    let (test, _) = put("stock", had, &["KT"]);
    set("test = 1", &test);
    let (gone, _) = put("stock", had, &["KT"]);
    set("deleted = 1", &gone);
    put("stock", other, &["KT"]);
    // 먼저 들어온 것을 나중에 확인해도 더 새로운 소식은 아니에요
    ts.advance(Duration::from_secs(60));
    done(h.post(&format!("/pc/api/batches/{early}/confirm"), &json!({})));
    assert_eq!(last(&id), is(had, json!("SKT")));
    done(h.post(&format!("/pc/api/batches/{wait}/confirm"), &json!({})));
    assert_eq!(last(&id), is(had, json!("KT")));
    put("stock", had, &[LGU; 3]);
    assert_eq!(last(&id), is(had, json!(LGU)));
    assert_eq!(last(&early), is(had, json!(LGU)));

    // 반려했거나 지웠거나 없는 묶음이면 잊어요. 반려를 되돌리면 돌아와요
    let (id, _) = put("pending", other, &["SKT"]);
    let no = json!({ "reason": "통신사가 틀려요" });
    done(h.post(&format!("/pc/api/batches/{id}/reject"), &no));
    assert_eq!(last(&id), Value::Null);
    done(ts.pc_admin().post(&format!("/pc/api/batches/{id}/undo-reject"), &no));
    assert_eq!(last(&id), is(other, json!("SKT")));
    set("deleted = 1", &id);
    assert_eq!(last(&id), Value::Null);
    for odd in [json!(ids::new_uuid_v4()), json!("없는 묶음"), json!(7), Value::Null] {
        assert_eq!(ask(&staff, odd.clone()), Value::Null, "{odd}");
    }
    let row = json!({"rows": [{"brand": "apple", "number": "GPTEST0001"}]});
    assert_eq!(ok(&staff.post("/pc/api/intake/read", &row))["last"], Value::Null);
}

/// 짐작한 채 넣은 묶음이면 그렇다고도 말해요(`guess`). 개통실이 통신사를 고치거나 확인하면 짐작이 아니에요. 새 거래처로 적은 이름이면 개통실이 거래처를
/// 정한 뒤에 그 번호가 와요.
#[test]
fn the_last_batch_tells_whether_its_carrier_is_still_a_guess() {
    let ts = TestServer::start();
    let staff = ts.pc_staff("김시험");
    ts.work_today("김시험", "창동");
    let h = ts.pc_office("박시험");
    let new = seed::supplier(&ts, "가 거래처", None);
    pro(&ts);
    let put = |numbers: [&str; 2], supplier: Value, name: Value| {
        ts.advance(Duration::from_secs(60));
        let units: Vec<_> = numbers
            .iter()
            .map(|n| json!({"brand": "apple", "number": n, "via": "paste", "name": "아이폰17프로 256 실버", "carrier": LGU, "carrier_guess": true}))
            .collect();
        let b = json!({"batch_id": ids::new_uuid_v4(), "supplier_id": supplier, "supplier_name": name, "receive_method": "parcel", "tracking_no": null, "note": null, "place_id": null, "place_reason": null, "units": units});
        ok(&staff.post("/pc/api/intake", &b));
        b["batch_id"].as_str().unwrap().to_string()
    };
    let last = |id: &str| {
        let row = json!({"brand": "apple", "number": "GPTEST0001"});
        ok(&staff.post("/pc/api/intake/read", &json!({"rows": [row], "last": id})))["last"].clone()
    };
    let is = |supplier: Value, carrier: Value, guess: bool| json!({"supplier_id": supplier, "carrier": carrier, "guess": guess});

    let id = put(["GPTEST0011", "GPTEST0012"], json!(new), Value::Null);
    assert_eq!(last(&id), is(json!(new), json!(LGU), true));
    let path = format!("/pc/api/batches/{id}");
    let units = h.get(&path).json()["units"].clone();
    for unit in units.as_array().unwrap() {
        done(h.patch(&format!("/pc/api/units/{}", unit["unit_id"]), &json!({ "carrier": "KT" })));
    }
    assert_eq!(last(&id), is(json!(new), json!("KT"), false));

    let id = put(["GPTEST0013", "GPTEST0014"], Value::Null, json!("마루시험"));
    assert_eq!(last(&id), is(Value::Null, json!(LGU), true));
    let path = format!("/pc/api/batches/{id}");
    done(h.patch(&path, &json!({ "supplier_id": new })));
    assert_eq!(last(&id), is(json!(new), json!(LGU), true));
    done(h.post(&format!("{path}/confirm"), &json!({})));
    assert_eq!(last(&id), is(json!(new), json!(LGU), false));
}

/// 목록은 화면을 열 때마다, 읽기는 500줄까지 물어요. 폰 5만 대가 쌓여도 거래처 60곳 · 모델 500가지에 금방 답해야 해요.
#[test]
fn fifty_thousand_phones_do_not_slow_the_answers() {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    for n in 0..60 {
        seed::supplier(&ts, &format!("거래처 {n:02}"), None);
    }
    let place = seed::place_id(&ts, "창동");
    ts.write(|tx| {
        tx.execute_batch(&format!(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
             INSERT INTO model_names(model_name_id, model_name) SELECT 1000 + i, printf('SM-X%03dN_256G', i) FROM n;
             INSERT INTO models(model_id, model_name_id, colour)
                 SELECT model_name_id, model_name_id, '블랙' FROM model_names WHERE model_name_id > 1000;
             WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 4999)
             INSERT INTO batches(batch_id, state, place_id, supplier_id, receive_method, declared_count,
                 unit_count, reg_name, reg_gen, reg_role, reg_display, reg_label, registered_at,
                 phone_registered_at, clock_offset_ms, received_at, in_date, content_hash, first_result,
                 confirmed_at)
             SELECT 'b' || i, 'confirmed', {place},
                 (SELECT supplier_id FROM suppliers WHERE name = printf('거래처 %02d', i % 60)), 'parcel',
                 10, 10, '김시험', 'g', 'staff', '다산 김시험', '다산 김시험', i, i, 0, i, '2026-12-01', 'x',
                 '{{}}', i FROM n;
             WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 49999)
             INSERT INTO units(batch_id, brand, number, state, place_id, carrier, model_id, read_how,
                 confirmed_at, state_at)
             SELECT 'b' || (i / 10), 'samsung', printf('%07d', i), 'stock', {place}, 'LG U+',
                 1001 + i % 500, 'manual', i / 10, i / 10 FROM n;"
        ))
    })
    .unwrap();
    let h = ts.pc_staff("김시험");
    let timed = |what: &str, ask: &dyn Fn() -> Value| {
        let from = Instant::now();
        let v = ask();
        let took = from.elapsed();
        println!("{what}: {took:?}");
        // 다듬지 않은 빌드이고 여럿이 쓰는 기계일 수 있어요. 한없이 느려지는 것만 막아요
        assert!(took < Duration::from_secs(20), "{what} {took:?}");
        v
    };
    let v = timed("목록", &|| ok(&h.get("/pc/api/intake/lists")));
    let told = |v: &Value| v["usual_carrier"] == LGU;
    let suppliers = v["suppliers"].as_array().unwrap();
    assert_eq!(suppliers.iter().filter(|s| told(s)).count(), 60);
    let rows: Vec<Value> = (0..500)
        .map(|n| {
            json!({"brand": "samsung", "number": format!("{:07}", 1_000_000 + n),
                "name": format!("SM-X{:03}N 256 블랙", n + 1)})
        })
        .collect();
    let ask = json!({ "rows": rows });
    let v = timed("500줄", &|| ok(&h.post("/pc/api/intake/read", &ask)));
    let rows = v["rows"].as_array().unwrap();
    assert!(rows.iter().all(|r| told(&r["model"])), "{}", rows[0]);
    let v = timed("모델 찾기", &|| ok(&h.get("/pc/api/intake/models")));
    assert!(v["models"].as_array().unwrap().iter().all(told));

    // 확인 대기 목록과 확인 화면: 거래처로 모르는 묶음은 모델마다 물어요
    let new = seed::supplier(&ts, "새 거래처", None);
    let phones: Vec<_> = (1001..=1500).map(|model| (Some(model), "KT")).collect();
    let (id, _) = put(&ts, "pending", Some(new), &phones);
    for n in 0..60 {
        let known = seed::supplier_id(&ts, &format!("거래처 {n:02}"));
        put(&ts, "pending", Some(known), &[(None, "KT")]);
    }
    let h = ts.pc_office("박시험");
    let v = timed("확인 대기 목록", &|| done(h.get("/pc/api/batches?state=pending")));
    let odd = |b: &Value| b["marks"]["carrier_odd"].as_i64().unwrap();
    let rows = v["batches"].as_array().unwrap();
    assert_eq!((rows.len(), rows.iter().map(odd).sum::<i64>()), (61, 560));
    let v = timed("확인 화면", &|| done(h.get(&format!("/pc/api/batches/{id}"))));
    assert_eq!(odd(&v), 500);
}
