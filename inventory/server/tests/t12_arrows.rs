//! 상태 화살표(확인·반려·빼기·되돌리기)의 상태와 기록 시험. 시험 값은 모두 지어낸 것이에요.

use goodphone_server::error::ApiError;
use goodphone_server::events::{Actor, Role};
use goodphone_server::intake::arrows::{self, Arrow};
use goodphone_server::testkit::body::{batch, unit_auto, unit_manual};
use goodphone_server::testkit::{seed, TestServer};
use rusqlite::types::FromSql;
use rusqlite::ToSql;
use serde_json::Value;

const BATCH_A: &str = "11111111-1111-4111-8111-111111111111";
const BATCH_B: &str = "22222222-2222-4222-8222-222222222222";
const WHO: &str = "사무실(왕) 박시험";

fn office() -> Actor {
    Actor {
        name: Some("박시험".to_string()),
        gen: None,
        role: Role::Office,
        display: Some(WHO.to_string()),
        device_id: None,
    }
}

fn one<T: FromSql>(ts: &TestServer, sql: &str, p: &[&dyn ToSql]) -> T {
    ts.read(|c| c.query_row(sql, p, |r| r.get(0)))
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

/// 기본 세상 + `김시험`이 오늘 `창동`에 출근.
fn start() -> (TestServer, String) {
    let ts = TestServer::start();
    ts.work_today("김시험", "창동");
    let t = ts.login("김시험", "0420");
    (ts, t)
}

/// 진짜 등록으로 묶음을 만들고 폰 번호들을 돌려줘요.
fn register(ts: &TestServer, token: &str, id: &str, units: Vec<Value>) -> Vec<i64> {
    let supplier = seed::supplier_id(ts, "시험거래처");
    let r = ts
        .http()
        .with_token(token)
        .post("/api/v1/batches", &batch(id, supplier, units));
    assert_eq!(r.status, 200, "{}", r.code());
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT unit_id FROM units WHERE batch_id = ?1 ORDER BY unit_id")
            .unwrap();
        st.query_map([id], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<i64>, _>>()
            .unwrap()
    })
}

fn apply(
    ts: &TestServer,
    batch_id: &str,
    unit: Option<i64>,
    arrow: Arrow,
    reason: Option<&str>,
) -> Result<Vec<i64>, ApiError> {
    let now = ts.state.clock.now_ms();
    // 판 2부터 `apply`가 `Applied`를 돌려줘요(계획 2A Task 2). 1단계 시험은 바뀐 폰만 봐요.
    ts.write(|tx| arrows::apply(tx, batch_id, unit, arrow, &office(), reason, now))
        .map(|a| a.moved)
}

fn unit_state(ts: &TestServer, id: i64) -> String {
    one(ts, "SELECT state FROM units WHERE unit_id = ?1", &[&id])
}

/// 묶음의 상태(없는 묶음이면 `-`).
fn batch_state(ts: &TestServer, id: &str) -> String {
    ts.read(|c| {
        c.query_row("SELECT state FROM batches WHERE batch_id = ?1", [id], |r| {
            r.get(0)
        })
        .unwrap_or_else(|_| "-".to_string())
    })
}

fn events_of(ts: &TestServer, id: &str) -> i64 {
    one(
        ts,
        "SELECT COUNT(*) FROM events WHERE batch_id = ?1",
        &[&id],
    )
}

/// 그 묶음의 기록 종류를 오래된 순서로.
fn kinds(ts: &TestServer, id: &str) -> Vec<String> {
    ts.read(|c| {
        let mut st = c
            .prepare("SELECT kind FROM events WHERE batch_id = ?1 ORDER BY event_id")
            .unwrap();
        st.query_map([id], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<String>, _>>()
            .unwrap()
    })
}

/// 묶음의 최근 확인·반려 네 칸 + 확인한 때: (confirmed_by, confirmed_at, rejected_by, rejected_at, rejected_reason).
type Marks = (
    Option<String>,
    Option<i64>,
    Option<String>,
    Option<i64>,
    Option<String>,
);

fn marks(ts: &TestServer, id: &str) -> Marks {
    ts.read(|c| {
        c.query_row(
            "SELECT confirmed_by, confirmed_at, rejected_by, rejected_at, rejected_reason
             FROM batches WHERE batch_id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap()
    })
}

/// 폰의 반려 세 칸.
fn unit_rejection(ts: &TestServer, id: i64) -> (Option<String>, Option<String>, Option<i64>) {
    ts.read(|c| {
        c.query_row(
            "SELECT rejected_via, rejected_reason, rejected_at FROM units WHERE unit_id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
    })
}

/// 걸음마다: 바뀐 폰 수와 폰마다 기록 하나, 종류가 맞아야 해요.
fn step(
    ts: &TestServer,
    id: &str,
    unit: Option<i64>,
    arrow: Arrow,
    reason: Option<&str>,
    kind: &str,
    n: usize,
) -> Vec<i64> {
    let before = events_of(ts, id);
    let changed = apply(ts, id, unit, arrow, reason).unwrap_or_else(|e| panic!("{}", e.code));
    assert_eq!(changed.len(), n);
    assert_eq!(events_of(ts, id), before + n as i64);
    let k = kinds(ts, id);
    assert!(k[k.len() - n..].iter().all(|x| x == kind), "{k:?}");
    changed
}

#[test]
fn every_arrow_works() {
    let (ts, t) = start();
    let units = register(
        &ts,
        &t,
        BATCH_A,
        vec![unit_auto("0000001"), unit_manual("TESTSN0001")],
    );
    assert_eq!(units.len(), 2);
    let t1 = ts.state.clock.now_ms() + 1_000;
    let t2 = t1 + 1_000;

    ts.clock.set(t1);
    step(
        &ts,
        BATCH_A,
        None,
        Arrow::Confirm,
        None,
        "batch_confirmed",
        2,
    );
    assert!(units.iter().all(|u| unit_state(&ts, *u) == "stock"));
    assert_eq!(batch_state(&ts, BATCH_A), "confirmed");
    let m = marks(&ts, BATCH_A);
    assert_eq!((m.0.as_deref(), m.1), (Some(WHO), Some(t1)));

    step(
        &ts,
        BATCH_A,
        None,
        Arrow::UndoConfirm,
        Some("잘못 눌렀어요"),
        "undone",
        2,
    );
    assert!(units.iter().all(|u| unit_state(&ts, *u) == "pending"));
    assert_eq!(batch_state(&ts, BATCH_A), "pending");

    step(
        &ts,
        BATCH_A,
        Some(units[0]),
        Arrow::RemoveUnit,
        Some("박스 없음"),
        "unit_removed",
        1,
    );
    assert_eq!(unit_state(&ts, units[0]), "rejected");
    assert_eq!(unit_state(&ts, units[1]), "pending");
    assert_eq!(batch_state(&ts, BATCH_A), "pending");
    let (via, reason, at) = unit_rejection(&ts, units[0]);
    assert_eq!(via.as_deref(), Some("remove"));
    assert_eq!(reason.as_deref(), Some("박스 없음"));
    assert!(at.is_some());

    step(
        &ts,
        BATCH_A,
        Some(units[0]),
        Arrow::UndoRejectUnit,
        Some("다시 찾았어요"),
        "undone",
        1,
    );
    assert_eq!(unit_state(&ts, units[0]), "pending");
    assert_eq!(unit_rejection(&ts, units[0]), (None, None, None));

    ts.clock.set(t2);
    step(
        &ts,
        BATCH_A,
        None,
        Arrow::RejectBatch,
        Some("다른 매장 박스"),
        "batch_rejected",
        2,
    );
    assert!(units.iter().all(|u| unit_state(&ts, *u) == "rejected"));
    assert_eq!(batch_state(&ts, BATCH_A), "rejected");
    assert_eq!(unit_rejection(&ts, units[1]).0.as_deref(), Some("batch"));
    let m = marks(&ts, BATCH_A);
    assert_eq!(
        m,
        (
            Some(WHO.to_string()),
            Some(t1),
            Some(WHO.to_string()),
            Some(t2),
            Some("다른 매장 박스".to_string())
        )
    );

    step(
        &ts,
        BATCH_A,
        None,
        Arrow::UndoRejectBatch,
        Some("잘못 반려했어요"),
        "undone",
        2,
    );
    assert!(units.iter().all(|u| unit_state(&ts, *u) == "pending"));
    assert_eq!(batch_state(&ts, BATCH_A), "pending");
    assert_eq!(unit_rejection(&ts, units[1]), (None, None, None));
    assert_eq!(marks(&ts, BATCH_A), m, "묶음의 네 칸은 그대로예요");
}

#[test]
fn refused_arrows() {
    let (ts, t) = start();
    let a = register(&ts, &t, BATCH_A, vec![unit_auto("0000001")]);
    let b = register(&ts, &t, BATCH_B, vec![unit_manual("TESTSN0001")]);
    apply(&ts, BATCH_A, None, Arrow::Confirm, None).unwrap();
    apply(
        &ts,
        BATCH_B,
        None,
        Arrow::RejectBatch,
        Some("다른 매장 박스"),
    )
    .unwrap();

    let check = |id: &str, unit: Option<i64>, arrow: Arrow, status: u16, code: &str| {
        let (events, bs) = (events_of(&ts, id), batch_state(&ts, id));
        let e = apply(&ts, id, unit, arrow, Some("사유")).unwrap_err();
        assert_eq!((e.status, e.code), (status, code));
        assert_eq!(events_of(&ts, id), events);
        assert_eq!(batch_state(&ts, id), bs);
    };
    check(BATCH_A, None, Arrow::Confirm, 409, "bad_state");
    check(BATCH_A, None, Arrow::RejectBatch, 409, "bad_state");
    check(BATCH_B, None, Arrow::Confirm, 409, "bad_state");
    check(BATCH_A, Some(a[0]), Arrow::RemoveUnit, 409, "bad_state");
    check(BATCH_B, Some(b[0]), Arrow::UndoRejectUnit, 409, "bad_state");
    check(BATCH_B, None, Arrow::UndoConfirm, 409, "bad_state");
    check(BATCH_A, None, Arrow::UndoRejectBatch, 409, "bad_state");
    check(
        "99999999-9999-4999-8999-999999999999",
        None,
        Arrow::Confirm,
        404,
        "not_found",
    );
    check(BATCH_A, Some(b[0]), Arrow::RemoveUnit, 404, "not_found");
    check(BATCH_A, Some(987_654), Arrow::RemoveUnit, 404, "not_found");
    assert_eq!(unit_state(&ts, a[0]), "stock");
    assert_eq!(unit_state(&ts, b[0]), "rejected");
}

/// 최종 점검 LONGRUN-1: 화살표도 묶음의 폰을 상태가 아니라 묶음 번호로 찾아요(상태로 찾으면 지금까지 팔린 폰을 모두
/// 읽어서 몇 달 뒤에 느려져요).
#[test]
fn arrow_queries_find_units_by_batch() {
    let ts = TestServer::start();
    let mut queries = vec![arrows::SOLD_UNCONFIRMED_SQL.to_string()];
    for extra in [
        "",
        " AND confirmed_at IS NULL",
        " AND last_action_id IS NULL",
    ] {
        queries.push(arrows::pick_sql(extra));
    }
    for sql in queries {
        let plan = ts.plan(&sql);
        assert!(
            plan[0].contains("INDEX units_batch_number (batch_id=?)"),
            "{sql}: {plan:?}"
        );
    }
}

#[test]
fn undo_reject_is_refused_when_number_is_alive_elsewhere() {
    let (ts, t) = start();
    let a = register(
        &ts,
        &t,
        BATCH_A,
        vec![unit_auto("0000001"), unit_manual("TESTSN0001")],
    );
    apply(
        &ts,
        BATCH_A,
        None,
        Arrow::RejectBatch,
        Some("다른 매장 박스"),
    )
    .unwrap();
    register(&ts, &t, BATCH_B, vec![unit_auto("0000001")]);

    let events = events_of(&ts, BATCH_A);
    let e = apply(&ts, BATCH_A, None, Arrow::UndoRejectBatch, Some("사유")).unwrap_err();
    assert_eq!((e.status, e.code), (409, "number_alive"));
    let units = e.body()["error"]["units"].as_array().unwrap().clone();
    assert_eq!(units.len(), 1);
    assert_eq!(units[0]["number"], "0000001");
    assert_eq!(units[0]["where"]["state"], "pending");
    assert_eq!(batch_state(&ts, BATCH_A), "rejected");
    assert!(a.iter().all(|u| unit_state(&ts, *u) == "rejected"));
    assert_eq!(events_of(&ts, BATCH_A), events);

    let e = apply(
        &ts,
        BATCH_A,
        Some(a[0]),
        Arrow::UndoRejectUnit,
        Some("사유"),
    )
    .unwrap_err();
    assert_eq!(e.code, "bad_state", "묶음 반려로 반려된 폰이에요");
}

#[test]
fn undo_reject_unit_is_refused_when_number_is_alive_elsewhere() {
    let (ts, t) = start();
    let a = register(
        &ts,
        &t,
        BATCH_A,
        vec![unit_auto("0000001"), unit_manual("TESTSN0001")],
    );
    apply(
        &ts,
        BATCH_A,
        Some(a[0]),
        Arrow::RemoveUnit,
        Some("박스 없음"),
    )
    .unwrap();
    register(&ts, &t, BATCH_B, vec![unit_auto("0000001")]);
    let e = apply(
        &ts,
        BATCH_A,
        Some(a[0]),
        Arrow::UndoRejectUnit,
        Some("사유"),
    )
    .unwrap_err();
    assert_eq!((e.status, e.code), (409, "number_alive"));
    assert_eq!(unit_state(&ts, a[0]), "rejected");
}

/// 최종 점검 NEWEYE-3과 같은 구멍: [빼기]한 번호가 다시 들어와 팔렸으면 살아 있는 곳은 없지만, 옛 기록을 되돌려 [확인]하면
/// 손님이 가진 폰이 재고가 돼요. 가장 새 기록에서만 고쳐요.
#[test]
fn undo_reject_unit_is_refused_when_the_number_was_sold_later() {
    let (ts, t) = start();
    let a = register(
        &ts,
        &t,
        BATCH_A,
        vec![unit_auto("0000001"), unit_manual("TESTSN0001")],
    );
    apply(
        &ts,
        BATCH_A,
        Some(a[0]),
        Arrow::RemoveUnit,
        Some("박스 없음"),
    )
    .unwrap();
    let b = register(&ts, &t, BATCH_B, vec![unit_auto("0000001")]);
    apply(&ts, BATCH_B, None, Arrow::Confirm, None).unwrap();
    seed::mark_out(&ts, "0000001", "sale", true);

    let events = events_of(&ts, BATCH_A);
    let e = apply(
        &ts,
        BATCH_A,
        Some(a[0]),
        Arrow::UndoRejectUnit,
        Some("사유"),
    )
    .unwrap_err();
    assert_eq!((e.status, e.code), (409, "bad_state"));
    assert_eq!(
        e.message,
        "이 번호는 뒤에 다시 들어와 나간 기록이 있어요. 가장 새 기록에서 해 주세요"
    );
    assert_eq!(unit_state(&ts, a[0]), "rejected");
    assert_eq!(unit_state(&ts, b[0]), "out");
    assert_eq!(events_of(&ts, BATCH_A), events);
}

/// 묶음 [반려]를 되돌릴 때도 같아요: 하나라도 뒤에 나갔으면 아무것도 바꾸지 않고, 어느 번호인지 말해요.
#[test]
fn undo_reject_batch_is_refused_when_a_number_was_sold_later() {
    let (ts, t) = start();
    let a = register(
        &ts,
        &t,
        BATCH_A,
        vec![unit_auto("0000001"), unit_manual("TESTSN0001")],
    );
    apply(
        &ts,
        BATCH_A,
        None,
        Arrow::RejectBatch,
        Some("다른 매장 박스"),
    )
    .unwrap();
    let b = register(&ts, &t, BATCH_B, vec![unit_manual("TESTSN0001")]);
    // [확인] 전에 팔린 폰도 같아요.
    seed::mark_out(&ts, "TESTSN0001", "sale", false);

    let events = events_of(&ts, BATCH_A);
    let e = apply(&ts, BATCH_A, None, Arrow::UndoRejectBatch, Some("사유")).unwrap_err();
    assert_eq!((e.status, e.code), (409, "bad_state"));
    assert_eq!(
        e.message,
        "TESTSN0001: 이 번호는 뒤에 다시 들어와 나간 기록이 있어요. 가장 새 기록에서 해 주세요"
    );
    assert_eq!(batch_state(&ts, BATCH_A), "rejected");
    assert!(a.iter().all(|u| unit_state(&ts, *u) == "rejected"));
    assert_eq!(unit_state(&ts, b[0]), "out");
    assert_eq!(events_of(&ts, BATCH_A), events);
}

/// 나갔다가 다시 들어온 폰을 잘못 뺀 것은 그대로 되돌려요: 앞서 나간 기록은 막지 않아요.
#[test]
fn undo_reject_unit_ignores_an_older_sale_of_the_number() {
    let (ts, t) = start();
    register(&ts, &t, BATCH_A, vec![unit_auto("0000001")]);
    apply(&ts, BATCH_A, None, Arrow::Confirm, None).unwrap();
    seed::mark_out(&ts, "0000001", "sale", true);
    let b = register(&ts, &t, BATCH_B, vec![unit_auto("0000001")]);
    apply(
        &ts,
        BATCH_B,
        Some(b[0]),
        Arrow::RemoveUnit,
        Some("박스 없음"),
    )
    .unwrap();
    let changed = apply(
        &ts,
        BATCH_B,
        Some(b[0]),
        Arrow::UndoRejectUnit,
        Some("사유"),
    )
    .unwrap();
    assert_eq!(changed, vec![b[0]]);
    assert_eq!(unit_state(&ts, b[0]), "pending");
}

#[test]
fn undo_reject_batch_leaves_removed_units() {
    let (ts, t) = start();
    let a = register(
        &ts,
        &t,
        BATCH_A,
        vec![unit_auto("0000001"), unit_manual("TESTSN0001")],
    );
    apply(
        &ts,
        BATCH_A,
        Some(a[0]),
        Arrow::RemoveUnit,
        Some("박스 없음"),
    )
    .unwrap();
    apply(
        &ts,
        BATCH_A,
        None,
        Arrow::RejectBatch,
        Some("다른 매장 박스"),
    )
    .unwrap();
    let changed = apply(&ts, BATCH_A, None, Arrow::UndoRejectBatch, Some("사유")).unwrap();
    assert_eq!(changed, vec![a[1]]);
    assert_eq!(unit_state(&ts, a[0]), "rejected");
    assert_eq!(unit_rejection(&ts, a[0]).0.as_deref(), Some("remove"));
    assert_eq!(unit_state(&ts, a[1]), "pending");
    assert_eq!(batch_state(&ts, BATCH_A), "pending");
}

#[test]
fn remove_last_pending_rejects_the_batch() {
    let (ts, t) = start();
    let a = register(&ts, &t, BATCH_A, vec![unit_auto("0000001")]);
    let now = ts.state.clock.now_ms() + 5_000;
    ts.clock.set(now);
    apply(
        &ts,
        BATCH_A,
        Some(a[0]),
        Arrow::RemoveUnit,
        Some("박스 없음"),
    )
    .unwrap();
    assert_eq!(batch_state(&ts, BATCH_A), "rejected");
    assert_eq!(
        marks(&ts, BATCH_A),
        (
            None,
            None,
            Some(WHO.to_string()),
            Some(now),
            Some("박스 없음".to_string())
        )
    );
}

#[test]
fn test_units_skip_the_alive_check_and_test_rejections_cannot_be_undone() {
    let (ts, _t) = start();
    let id = seed::test_batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000009", None)],
        "2026-12-04",
    );
    let live = seed::batch(
        &ts,
        "창동",
        "pending",
        &[("samsung", "0000009", None)],
        "2026-12-04",
    );
    let u: i64 = one(&ts, "SELECT unit_id FROM units WHERE batch_id = ?1", &[&id]);
    apply(&ts, &id, Some(u), Arrow::RemoveUnit, Some("사유")).unwrap();
    apply(&ts, &id, Some(u), Arrow::UndoRejectUnit, Some("사유")).unwrap();
    assert_eq!(unit_state(&ts, u), "pending");
    assert_eq!(batch_state(&ts, &live), "pending");

    // 'test' 로 반려된 폰은 되돌릴 수 없어요.
    ts.write(|tx| {
        tx.execute(
            "UPDATE units SET state='rejected', rejected_via='test', rejected_at=1 WHERE unit_id=?1",
            [u],
        )
    })
    .unwrap();
    let e = apply(&ts, &id, Some(u), Arrow::UndoRejectUnit, Some("사유")).unwrap_err();
    assert_eq!(e.code, "bad_state");
}
