//! 폰클 처음 재고 들여오기 Task 4: 미리 보기 · 들여오기 · 지난 들여오기 · 되돌리기 주소(관리자만).
//! 값은 모두 지어낸 것이에요(진짜 번호·매장·거래처 없음).

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use goodphone_server::clock::kst_day_start_ms;
use goodphone_server::events::{self, Actor, NewEvent};
use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use goodphone_server::xlsx::{self, Cell};
use serde_json::{json, Value};

const HEAD: [&str; 16] = [
    "입고일",
    "현황",
    "일련번호",
    "종류",
    "모델명",
    "색상",
    "상태",
    "결제",
    "입고가",
    "입고처",
    "통신사",
    "출고처",
    "출고일",
    "판매일",
    "비고",
    "처리직원",
];

/// 갤럭시 한 대(재고, 출고처 다산). `over`로 칸을 바꿔요.
fn row(number: &str, over: &[(&str, &str)]) -> Vec<String> {
    HEAD.iter()
        .map(|h| {
            if let Some((_, v)) = over.iter().find(|(k, _)| k == h) {
                return v.to_string();
            }
            match *h {
                "입고일" => "2026-12-01",
                "현황" => "출고",
                "일련번호" => number,
                "종류" => "휴대폰",
                "모델명" => "SM-X100N_256G",
                "색상" => "블랙",
                "상태" => "정상",
                "결제" => "여신",
                "입고가" => "1000000",
                "입고처" => "새거래처",
                "통신사" => "SKT",
                "출고처" => "다산",
                "출고일" => "2026-12-02",
                _ => "",
            }
            .to_string()
        })
        .collect()
}

/// 머리글 한 줄 + 폰 줄들의 xlsx를 base64 글로.
fn file(rows: Vec<Vec<String>>) -> String {
    let body: Vec<Vec<Cell>> = rows
        .into_iter()
        .map(|r| r.into_iter().map(Cell::Text).collect())
        .collect();
    BASE64.encode(xlsx::write_sheet("재고(입출고)", &HEAD, &body))
}

/// 다산 재고 두 대 · 고객분출 한 대(위치는 골라야 해요).
fn three() -> String {
    file(vec![
        row("0000101", &[]),
        row("0000102", &[("색상", "화이트")]),
        row(
            "0000103",
            &[("출고처", "고객분출"), ("출고일", "2026-12-03")],
        ),
    ])
}

fn preview(h: &Http, f: &str, choices: Value) -> Resp {
    h.post(
        "/pc/api/pk-import/preview",
        &json!({ "file": f, "choices": choices }),
    )
}

fn commit(h: &Http, f: &str, choices: Value, plan: &str) -> Resp {
    h.post(
        "/pc/api/pk-import/commit",
        &json!({ "file": f, "choices": choices, "plan": plan }),
    )
}

/// 미리 보기 → 그 지문으로 들여오기. 들여오기 답을 돌려줘요.
fn import(ts: &TestServer, f: &str, choices: Value) -> Value {
    let h = ts.pc_admin();
    let p = preview(&h, f, choices.clone());
    assert_eq!(p.status, 200, "미리 보기 {}", p.code());
    let pv = p.json();
    assert_eq!(pv["ready"], true, "고를 것이 다 골라져야 해요");
    let r = commit(&h, f, choices, pv["plan"].as_str().unwrap());
    assert_eq!(r.status, 200, "들여오기 {}", r.code());
    r.json()
}

fn place(ts: &TestServer, name: &str) -> i64 {
    seed::place_id(ts, name)
}

fn count(ts: &TestServer, sql: &str) -> i64 {
    ts.read(|c| c.query_row(sql, [], |r| r.get(0)).unwrap())
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

fn day(d: &str) -> i64 {
    kst_day_start_ms(d).unwrap()
}

/// 이 들여오기 묶음들에 든 것 말고는 아무것도 없는지(실패한 들여오기 뒤).
fn nothing_imported(ts: &TestServer) {
    assert_eq!(count(ts, "SELECT COUNT(*) FROM stock_imports"), 0);
    assert_eq!(
        count(
            ts,
            "SELECT COUNT(*) FROM batches WHERE import_id IS NOT NULL"
        ),
        0
    );
    assert_eq!(
        count(
            ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'stock_imported'"
        ),
        0
    );
    assert_eq!(
        count(ts, "SELECT COUNT(*) FROM suppliers WHERE name = '새거래처'"),
        0
    );
}

#[test]
fn only_admin_and_body_limits() {
    let ts = TestServer::start();
    seed::office(&ts, &["박시험"]);
    let office = ts.pc_office("박시험");
    let f = three();
    assert_err(&preview(&office, &f, json!({})), 403, "forbidden");
    assert_err(&commit(&office, &f, json!({}), "x"), 403, "forbidden");
    assert_err(&office.get("/pc/api/pk-import"), 403, "forbidden");
    let id = "00000000-0000-4000-8000-000000000001";
    assert_err(
        &office.post(&format!("/pc/api/pk-import/{id}/undo"), &json!({})),
        403,
        "forbidden",
    );

    let h = ts.pc_admin();
    // 몸이 6MB를 넘으면 413.
    let big = "A".repeat(6 * 1024 * 1024 + 8);
    assert_err(&preview(&h, &big, json!({})), 413, "too_large");
    // 풀어 낸 파일이 4MB를 넘어도 413.
    let four = BASE64.encode(vec![0u8; 4 * 1024 * 1024 + 1]);
    assert_err(&preview(&h, &four, json!({})), 413, "too_large");
    // base64 아님 · xlsx 아님 · 글 아님 → 400 pk_file.
    let r = preview(&h, "@@@", json!({}));
    assert_err(&r, 400, "pk_file");
    assert_eq!(r.json()["error"]["reason"], "base64");
    let r = preview(&h, &BASE64.encode(b"not a zip"), json!({}));
    assert_err(&r, 400, "pk_file");
    assert_eq!(r.json()["error"]["reason"], "not_xlsx");
    let r = h.post("/pc/api/pk-import/preview", &json!({ "file": 5 }));
    assert_err(&r, 400, "pk_file");
    // 고르기 모양이 틀리면 400 choices.
    assert_err(&preview(&h, &f, json!([1])), 400, "choices");
    // 들여오기의 지문은 글이어야 해요.
    let r = h.post(
        "/pc/api/pk-import/commit",
        &json!({ "file": f, "choices": {} }),
    );
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "plan");
    nothing_imported(&ts);
}

#[test]
fn preview_then_commit_makes_rows() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let f = three();
    let p = preview(&h, &f, json!({}));
    assert_eq!(p.status, 200);
    let pv = p.json();
    assert_eq!(pv["add"], 3);
    assert_eq!(pv["ready"], false, "고객분출 위치를 아직 안 골랐어요");
    assert_eq!(
        pv["stores_unknown"],
        json!([{ "store": "고객분출", "count": 1 }])
    );
    assert_eq!(pv["new_suppliers"], json!(["새거래처"]));
    assert_eq!(pv["new_colours"], 2);
    // 안 골랐으면 들여오기는 400 choices.
    let r = commit(&h, &f, json!({}), pv["plan"].as_str().unwrap());
    assert_err(&r, 400, "choices");
    nothing_imported(&ts);

    let changdong = place(&ts, "창동");
    let dasan = place(&ts, "다산");
    let now = ts.state.clock.now_ms();
    let done = import(&ts, &f, json!({ "stores": { "고객분출": changdong } }));
    assert_eq!(done["units"], 3);
    assert_eq!(done["batches"], 2, "다산 하나 · 창동 하나");
    let import_id = done["import_id"].as_str().unwrap().to_string();

    // 묶음 칸.
    type B = (String, String, String, String, String, i64, i64, i64);
    type C = (Option<i64>, String, String, String, String, i64, i64);
    let batches: Vec<(B, C)> = ts.read(|c| {
        let mut s = c
            .prepare(
                "SELECT state, reg_role, reg_name, reg_display, receive_method, registered_at,
                        phone_registered_at, received_at,
                        confirmed_at, confirmed_by, pk_done_by, note, first_result,
                        pk_done_at, place_id
                 FROM batches WHERE import_id = ?1 ORDER BY place_id",
            )
            .unwrap();
        s.query_map([&import_id], |r| {
            Ok((
                (
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                ),
                (
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                ),
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    });
    assert_eq!(batches.len(), 2);
    let d1 = day("2026-12-01");
    for (a, b) in &batches {
        assert_eq!(
            a,
            &(
                "confirmed".to_string(),
                "office".to_string(),
                "관리자".to_string(),
                "관리자 · 폰클 가져오기".to_string(),
                "other".to_string(),
                d1,
                d1,
                now
            )
        );
        assert_eq!(b.0, Some(d1), "확인한 때 = 입고일 0시");
        assert_eq!(
            (b.1.as_str(), b.2.as_str(), b.3.as_str()),
            ("관리자", "폰클에서 가져옴", "폰클에서 가져옴")
        );
        assert_eq!(
            serde_json::from_str::<Value>(&b.4).unwrap(),
            json!({"import": true})
        );
        assert_eq!(b.5, now, "폰클 넣은 때 = 들여온 때");
    }
    let places: Vec<i64> = batches.iter().map(|(_, b)| b.6).collect();
    let mut want = vec![dasan, changdong];
    want.sort();
    assert_eq!(places, want);

    // 폰 칸.
    type U = (
        String,
        String,
        i64,
        i64,
        Option<i64>,
        Option<i64>,
        String,
        bool,
    );
    let units: Vec<U> = ts.read(|c| {
        let mut s = c
            .prepare(
                "SELECT u.number, u.state, u.place_id, u.state_at, u.confirmed_at, u.cost,
                        u.read_how, u.model_id IS NOT NULL
                 FROM units u JOIN batches b ON b.batch_id = u.batch_id
                 WHERE b.import_id = ?1 ORDER BY u.number",
            )
            .unwrap();
        s.query_map([&import_id], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    });
    let d2 = day("2026-12-02");
    let d3 = day("2026-12-03");
    let manual = "manual".to_string();
    assert_eq!(
        units,
        vec![
            (
                "0000101".into(),
                "stock".into(),
                dasan,
                d2,
                Some(d1),
                Some(1_000_000),
                manual.clone(),
                true
            ),
            (
                "0000102".into(),
                "stock".into(),
                dasan,
                d2,
                Some(d1),
                Some(1_000_000),
                manual.clone(),
                true
            ),
            (
                "0000103".into(),
                "customer_out".into(),
                changdong,
                d3,
                Some(d1),
                Some(1_000_000),
                manual,
                true
            ),
        ]
    );
    // 새로 만든 거래처·모델명·색.
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM suppliers WHERE name = '새거래처' AND deleted = 0"
        ),
        1
    );
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
             WHERE n.model_name = 'SM-X100N_256G' AND n.capacity = '256GB'"
        ),
        2
    );
    // 기록: 폰마다 stock_imported {import_id}.
    let data: Vec<String> = ts.read(|c| {
        let mut s = c
            .prepare("SELECT data FROM events WHERE kind = 'stock_imported' ORDER BY unit_id")
            .unwrap();
        s.query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    });
    assert_eq!(data.len(), 3);
    for d in data {
        assert_eq!(
            serde_json::from_str::<Value>(&d).unwrap(),
            json!({ "import_id": import_id })
        );
    }
    // 들여오기 기록 한 줄(수만).
    let (units_n, batches_n, by, summary): (i64, i64, String, String) = ts.read(|c| {
        c.query_row(
            "SELECT units, batches, by_display, summary FROM stock_imports WHERE import_id = ?1",
            [&import_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    });
    assert_eq!((units_n, batches_n, by.as_str()), (3, 2, "관리자"));
    let summary: Value = serde_json::from_str(&summary).unwrap();
    assert_eq!(summary["skipped"]["live"], 0);
    assert!(
        !summary.to_string().contains("0000101"),
        "요약에 번호가 없어요"
    );
}

#[test]
fn same_file_twice_is_nothing() {
    let ts = TestServer::start();
    let f = file(vec![row("0000101", &[])]);
    import(&ts, &f, json!({}));
    let h = ts.pc_admin();
    let pv = preview(&h, &f, json!({})).json();
    assert_eq!(
        (pv["add"].as_i64(), pv["skipped"]["live"].as_i64()),
        (Some(0), Some(1))
    );
    let r = commit(&h, &f, json!({}), pv["plan"].as_str().unwrap());
    assert_err(&r, 400, "pk_nothing");
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM stock_imports"), 1);
}

#[test]
fn plan_changed_between_preview_and_commit() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let f = file(vec![row("0000101", &[]), row("0000102", &[])]);
    let pv = preview(&h, &f, json!({})).json();
    // 그사이 앱이 같은 번호를 등록했어요.
    seed::batch(
        &ts,
        "다산",
        "pending",
        &[("samsung", "0000102", None)],
        "2026-12-04",
    );
    let units_before = count(&ts, "SELECT COUNT(*) FROM units");
    let r = commit(&h, &f, json!({}), pv["plan"].as_str().unwrap());
    assert_err(&r, 409, "pk_plan_changed");
    nothing_imported(&ts);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM units"), units_before);
    // 지문이 아예 다른 글이어도 409.
    let r = commit(&h, &f, json!({}), "0000");
    assert_err(&r, 409, "pk_plan_changed");
}

#[test]
fn half_failure_leaves_nothing() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let f = file(vec![
        row("0000101", &[]),
        row("0000102", &[("입고일", "2026-11-01")]),
    ]);
    let pv = preview(&h, &f, json!({})).json();
    // 두 번째 묶음의 폰을 넣을 때 DB가 거절하게 만들어요(시험 전용 걸개).
    ts.write(|tx| {
        tx.execute_batch(
            "CREATE TRIGGER boom BEFORE INSERT ON units WHEN NEW.number = '0000102'
             BEGIN SELECT RAISE(ABORT, 'boom'); END;",
        )
    })
    .unwrap();
    let units_before = count(&ts, "SELECT COUNT(*) FROM units");
    let r = commit(&h, &f, json!({}), pv["plan"].as_str().unwrap());
    assert_eq!(r.status, 500);
    nothing_imported(&ts);
    assert_eq!(count(&ts, "SELECT COUNT(*) FROM units"), units_before);
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM model_names WHERE model_name = 'SM-X100N_256G'"
        ),
        0
    );
}

#[test]
fn lists_stay_quiet() {
    let ts = TestServer::start();
    // 최근(14일 안) 입고 한 묶음 · 오래된 입고 한 묶음.
    let f = file(vec![
        row("0000101", &[]),
        row(
            "0000102",
            &[("입고일", "2026-10-01"), ("출고일", "2026-10-02")],
        ),
    ]);
    import(&ts, &f, json!({}));
    let h = ts.pc_admin();
    let pending = h.get("/pc/api/batches?state=pending").json();
    assert_eq!(pending["pending_count"], 0);
    assert_eq!(pending["batches"], json!([]));
    let recent = h.get("/pc/api/batches?state=confirmed").json();
    assert_eq!(
        recent["batches"].as_array().unwrap().len(),
        1,
        "최근 입고일만"
    );
    let todo = h.get("/pc/api/batches?state=confirmed&pk=todo").json();
    assert_eq!(todo["batches"], json!([]), "폰클에 이미 있어요");
    let cost = h.get("/pc/api/cost-wait").json();
    assert_eq!(cost["total"], 0);
    let checks = h.get("/pc/api/checks").json();
    assert_eq!(checks["open_count"], 0);
}

/// 가져온 폰도 거래처 · 모델의 평소 통신사를 알려 줘요(PS2-1). 되돌린 들여오기의 폰은 안 세요.
#[test]
fn imported_phones_tell_the_usual_carrier() {
    let ts = TestServer::start();
    let h = ts.pc_admin();
    let usual = || {
        let of = |path: &str, list: &str| {
            let v = h.get(path).json();
            let lines = v[list].as_array().unwrap().iter();
            let mut all: Vec<Value> = lines
                .filter(|x| x["name"] == "새거래처" || x["model_name"] == "SM-X100N_256G")
                .map(|x| x["usual_carrier"].clone())
                .collect();
            all.dedup();
            all
        };
        (
            of("/pc/api/intake/lists", "suppliers"),
            of("/pc/api/intake/models?q=SM-X100N", "models"),
        )
    };
    let choices = json!({ "stores": { "고객분출": place(&ts, "창동") } });
    let done = import(&ts, &three(), choices);
    assert_eq!(usual(), (vec![json!("SKT")], vec![json!("SKT")]));
    let id = done["import_id"].as_str().unwrap();
    let r = h.post(&format!("/pc/api/pk-import/{id}/undo"), &json!({}));
    assert_eq!(r.status, 200, "되돌리기 {}", r.code());
    let (suppliers, models) = usual();
    for left in [suppliers, models].concat() {
        assert_eq!(left, Value::Null, "되돌린 폰을 셌어요");
    }
}

#[test]
fn customer_out_check_says_from_pk() {
    let ts = TestServer::start();
    let f = file(vec![row(
        "0000101",
        &[
            ("입고일", "2026-11-20"),
            ("출고처", "고객분출"),
            ("출고일", "2026-11-24"),
        ],
    )]);
    let dasan = place(&ts, "다산");
    import(&ts, &f, json!({ "stores": { "고객분출": dasan } }));
    let checks = ts.pc_admin().get("/pc/api/checks").json();
    let lines = checks["checks"].as_array().unwrap();
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0]["kind"], "customer_out_long");
    assert_eq!(lines[0]["actor"], "폰클에서 가져옴");
    assert_eq!(lines[0]["place_name"], "다산");
    // 나중에 개통실이 앱에서 불량으로 표시해도 내보낸 사람은 여전히 폰클에서 온 거예요(최종 점검 SRVSTOCK-5).
    let park = ts.login("박시험", "735190");
    let r = ts.app_action(&park, "defect_on", &["0000101"], json!({}));
    assert_eq!(r.status, 200, "{}", r.code());
    let checks = ts.pc_admin().get("/pc/api/checks").json();
    assert_eq!(checks["checks"][0]["actor"], "폰클에서 가져옴", "{checks}");
    assert_eq!(checks["checks"][0]["reason"], Value::Null);
}

#[test]
fn undo_rules() {
    let ts = TestServer::start();
    let f = three();
    let changdong = place(&ts, "창동");
    let choices = json!({ "stores": { "고객분출": changdong } });
    let done = import(&ts, &f, choices.clone());
    let id = done["import_id"].as_str().unwrap().to_string();
    let h = ts.pc_admin();
    let now = ts.state.clock.now_ms();

    let r = h.post(&format!("/pc/api/pk-import/{id}/undo"), &json!({}));
    assert_eq!(r.status, 200, "되돌리기 {}", r.code());
    let row = r.json();
    assert_eq!(
        (
            row["import_id"].as_str(),
            row["undone_at"].as_i64(),
            row["can_undo"].as_bool()
        ),
        (Some(id.as_str()), Some(now), Some(false))
    );
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM units WHERE state = 'rejected' AND rejected_via = 'batch'
               AND rejected_reason = '폰클 가져오기 되돌림'"
        ),
        3
    );
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM batches WHERE state = 'rejected'
               AND rejected_reason = '폰클 가져오기 되돌림' AND import_id IS NOT NULL"
        ),
        2
    );
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM events WHERE kind = 'stock_import_undone'"
        ),
        2,
        "묶음마다 한 줄"
    );
    // [최근 반려]에 쏟아지지 않아요.
    let rejected = h.get("/pc/api/batches?state=rejected").json();
    assert_eq!(rejected["batches"], json!([]));
    // 두 번 → 그대로 200.
    ts.advance(std::time::Duration::from_secs(60));
    let again = h.post(&format!("/pc/api/pk-import/{id}/undo"), &json!({}));
    assert_eq!(again.status, 200);
    assert_eq!(again.json()["undone_at"].as_i64(), Some(now));
    // 되돌린 번호는 다시 들여올 수 있어요.
    let again = import(&ts, &f, choices);
    let id2 = again["import_id"].as_str().unwrap().to_string();
    // 한 대를 판 뒤에는 409 pk_import_used, 아무것도 안 바뀌어요.
    seed::mark_out(&ts, "0000101", "sale", true);
    let r = h.post(&format!("/pc/api/pk-import/{id2}/undo"), &json!({}));
    assert_err(&r, 409, "pk_import_used");
    assert_eq!(r.json()["error"]["count"], 1);
    assert_eq!(
        count(
            &ts,
            "SELECT COUNT(*) FROM units WHERE state IN ('stock','customer_out')"
        ),
        2
    );
    // 상태가 같아도 다른 기록이 붙은 폰은 쓴 폰이에요.
    let unit_id = count(
        &ts,
        "SELECT unit_id FROM units WHERE number = '0000102' AND state = 'stock'",
    );
    ts.write(|tx| {
        events::append(
            tx,
            &NewEvent {
                at: now,
                kind: events::UNIT_EDITED,
                batch_id: None,
                unit_id: Some(unit_id),
                actor: &Actor::system(),
                place_id: None,
                reason: None,
                data: None,
                obs_key: None,
            },
        )
        .map(|_| ())
    })
    .unwrap();
    let r = h.post(&format!("/pc/api/pk-import/{id2}/undo"), &json!({}));
    assert_err(&r, 409, "pk_import_used");
    assert_eq!(r.json()["error"]["count"], 2);
    // 없는 들여오기 → 404.
    let none = "00000000-0000-4000-8000-000000000009";
    assert_err(
        &h.post(&format!("/pc/api/pk-import/{none}/undo"), &json!({})),
        404,
        "not_found",
    );
    assert_err(
        &h.post("/pc/api/pk-import/xyz/undo", &json!({})),
        404,
        "not_found",
    );
}

#[test]
fn admin_batch_undo_is_blocked_on_imports() {
    let ts = TestServer::start();
    let done = import(&ts, &file(vec![row("0000101", &[])]), json!({}));
    let id = done["import_id"].as_str().unwrap().to_string();
    let batch_id: String = ts.read(|c| {
        c.query_row(
            "SELECT batch_id FROM batches WHERE import_id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap()
    });
    let h = ts.pc_admin();
    let r = h.post(
        &format!("/pc/api/batches/{batch_id}/undo-confirm"),
        &json!({ "reason": "시험" }),
    );
    assert_err(&r, 409, "bad_state");
    assert_eq!(
        h.post(&format!("/pc/api/pk-import/{id}/undo"), &json!({}))
            .status,
        200
    );
    let r = h.post(
        &format!("/pc/api/batches/{batch_id}/undo-reject"),
        &json!({ "reason": "시험" }),
    );
    assert_err(&r, 409, "bad_state");
    // 한 대씩 되살리기([빼기] 되돌리기)도 들여오기 되돌림으로 반려된 폰은 못 살려요.
    let unit_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE batch_id = ?1",
            [&batch_id],
            |r| r.get(0),
        )
        .unwrap()
    });
    let r = h.post(
        &format!("/pc/api/units/{unit_id}/undo-reject"),
        &json!({ "reason": "시험" }),
    );
    assert_err(&r, 409, "bad_state");
    assert_eq!(
        count(&ts, "SELECT COUNT(*) FROM units WHERE state = 'rejected'"),
        1
    );
}

/// 폰클에서 가져온 재고가 거래처마다 그 폰을 어느 이름으로 넣는지 말해 줘요: 첫날부터 부르는 이름으로 붙인 폰의 폰클 이름이 저절로
/// 정해져요(붙여넣기 입고 설계 3-2). 새것은 파일의 차례가 아니라 입고일로 봐요.
#[test]
fn imported_stock_tells_each_suppliers_name() {
    let ts = TestServer::start();
    let (plain, new) = ("SM-S942N_256G", "SM-S942N_256G-NEW");
    let phone = |n: usize, supplier: &str, name: &str, day: &str| {
        let over = [("입고처", supplier), ("모델명", name), ("입고일", day), ("출고일", day)];
        row(&format!("{n:07}"), &over)
    };
    let mut rows: Vec<Vec<String>> = Vec::new();
    rows.extend((101..111).map(|n| phone(n, "가상거래처1", plain, "2026-12-01")));
    rows.push(phone(111, "가상거래처2", new, "2026-12-01"));
    rows.push(phone(112, "가상거래처1", new, "2026-10-01"));
    import(&ts, &file(rows), json!({}));
    let id = |n: u8| count(&ts, &format!("SELECT supplier_id FROM suppliers WHERE name = '가상거래처{n}'"));
    let line = |supplier: Value| {
        json!({"brand": "samsung", "number": "7100101", "name": "S26 256 블랙", "supplier_id": supplier})
    };
    let lines = [json!(id(1)), json!(id(2)), Value::Null].map(line);
    let r = ts.pc_office("박시험").post("/pc/api/intake/read", &json!({ "rows": lines }));
    assert_eq!(r.status, 200, "{}", r.code());
    let v = r.json();
    let told = |i: usize| (v["rows"][i]["model"]["model_name"].clone(), v["rows"][i]["how"].clone());
    assert_eq!(told(0), (json!(plain), json!("supplier")));
    assert_eq!(told(1), (json!(new), json!("supplier")));
    assert_eq!(told(2), (Value::Null, Value::Null), "거래처를 모르면 물어요");
}

#[test]
fn list_recent_with_can_undo() {
    let ts = TestServer::start();
    let a = import(&ts, &file(vec![row("0000101", &[])]), json!({}));
    ts.advance(std::time::Duration::from_secs(60));
    let b = import(&ts, &file(vec![row("0000102", &[])]), json!({}));
    seed::mark_out(&ts, "0000102", "sale", true);
    let h = ts.pc_admin();
    let list = h.get("/pc/api/pk-import").json();
    let rows = list["imports"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["import_id"], b["import_id"], "최근 것 먼저");
    assert_eq!(rows[0]["can_undo"], false, "판 폰이 있어요");
    assert_eq!(rows[1]["import_id"], a["import_id"]);
    assert_eq!(rows[1]["can_undo"], true);
    assert_eq!(rows[1]["units"], 1);
    assert_eq!(rows[1]["batches"], 1);
    assert_eq!(rows[1]["by_display"], "관리자");
    assert_eq!(rows[1]["undone_at"], Value::Null);
    let keys: Vec<&String> = rows[1].as_object().unwrap().keys().collect();
    assert_eq!(
        keys,
        vec![
            "at",
            "batches",
            "by_display",
            "can_undo",
            "import_id",
            "undone_at",
            "units"
        ]
    );
}
