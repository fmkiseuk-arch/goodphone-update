//! 폰클 대량입고 파일(폰클 들여오기 설계 4장): 확인된 묶음 → 폰클 입고표준폼 xlsx. 개통실·관리자.
//! 값은 모두 지어낸 것이에요(진짜 번호·매장·거래처 없음).

use goodphone_server::ids;
use goodphone_server::testkit::{seed, Http, Resp, TestServer};
use goodphone_server::xlsx;
use serde_json::json;

const HEAD: [&str; 11] = [
    "번호",
    "입고일",
    "입고처",
    "종류",
    "모델명",
    "일련번호",
    "색상",
    "상태",
    "결제",
    "입고가",
    "비고",
];

fn get_file(h: &Http, ids: &[&str]) -> Resp {
    h.post("/pc/api/pk-file", &json!({ "batch_ids": ids }))
}

fn assert_err(r: &Resp, status: u16, code: &str) {
    assert_eq!((r.status, r.code().as_str()), (status, code));
}

/// 파일의 줄들(빈 끝 칸은 빈 글로 채워 11칸).
fn rows_of(r: &Resp) -> Vec<Vec<String>> {
    let sheet = xlsx::read_sheet(&r.body, "입고표준폼").expect("xlsx");
    assert_eq!(sheet.tab, "입고표준폼");
    sheet
        .rows
        .into_iter()
        .map(|(_, mut cells)| {
            cells.resize(11, String::new());
            cells
        })
        .collect()
}

fn line(cells: [&str; 11]) -> Vec<String> {
    cells.iter().map(|s| s.to_string()).collect()
}

#[test]
fn rows_follow_the_form() {
    let ts = TestServer::start();
    let model = seed::model(&ts, "SM-X100N_256G", "블랙", Some("256GB"), None);
    let sup = seed::supplier_id(&ts, "시험거래처");
    let b1 = seed::batch(
        &ts,
        "다산",
        "stock",
        &[
            ("samsung", "0000101", Some(model)),
            ("samsung", "0000102", None),
            ("samsung", "0000103", Some(model)),
            ("samsung", "0000104", Some(model)),
        ],
        "2026-12-01",
    );
    let b2 = seed::batch(
        &ts,
        "창동",
        "stock",
        &[("apple", "K7QX2MPL4D", None)],
        "2026-12-02",
    );
    ts.write(|tx| {
        tx.execute(
            "UPDATE batches SET supplier_id = ?2, payment = '여신' WHERE batch_id = ?1",
            rusqlite::params![b1, sup],
        )?;
        tx.execute(
            "UPDATE batches SET supplier_name = '목록밖거래처' WHERE batch_id = ?1",
            [&b2],
        )
    })
    .unwrap();
    seed::set_unit(&ts, "0000101", "cost = 500000, note = '박스 없음'");
    seed::set_unit(&ts, "0000102", "defect = 1, note = '액정'");
    seed::set_unit(
        &ts,
        "0000103",
        "state = 'rejected', rejected_via = 'remove', rejected_reason = '시험'",
    );
    seed::mark_out(&ts, "0000104", "sale", true);
    seed::set_unit(&ts, "0000104", "payment = '현금', cost = 700000");

    let h = ts.pc_office("박시험");
    let r = get_file(&h, &[&b1, &b2, &b1]);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(
        r.header("content-type").as_deref(),
        Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    );
    // 시험 시계는 2026-12-04 14:05(한국 시각).
    assert_eq!(
        r.header("content-disposition").as_deref(),
        Some("attachment; filename=\"pk-20261204-1405.xlsx\"")
    );
    assert_eq!(r.header("x-gp-no-model").as_deref(), Some("2"));
    assert_eq!(&r.body[..2], b"PK");

    let rows = rows_of(&r);
    assert_eq!(
        rows[0],
        HEAD.iter().map(|s| s.to_string()).collect::<Vec<_>>()
    );
    assert_eq!(
        rows[1..].to_vec(),
        vec![
            line([
                "1",
                "2026-12-01",
                "시험거래처",
                "휴대폰",
                "SM-X100N_256G",
                "0000101",
                "블랙",
                "정상",
                "여신",
                "500000",
                "박스 없음"
            ]),
            line([
                "2",
                "2026-12-01",
                "시험거래처",
                "",
                "",
                "0000102",
                "",
                "정상",
                "여신",
                "",
                "불량 액정"
            ]),
            line([
                "3",
                "2026-12-01",
                "시험거래처",
                "휴대폰",
                "SM-X100N_256G",
                "0000104",
                "블랙",
                "정상",
                "현금",
                "700000",
                ""
            ]),
            line([
                "4",
                "2026-12-02",
                "목록밖거래처",
                "",
                "",
                "K7QX2MPL4D",
                "",
                "정상",
                "",
                "",
                ""
            ]),
        ]
    );
    // 관리자도 받아요. 불량인데 비고가 없으면 '불량'만.
    seed::set_unit(&ts, "0000102", "note = NULL");
    let r = get_file(&ts.pc_admin(), &[&b1]);
    assert_eq!(r.status, 200);
    assert_eq!(rows_of(&r)[2][10], "불량");
}

/// 시험 묶음의 폰은 파일에 들어가지 않아요(확인까지 해 본 시험 묶음, 팔아 본 시험 폰도). 진짜 묶음과 섞여 있어도
/// 파일은 받아지고 진짜 묶음의 줄만 있어요.
#[test]
fn test_batch_units_stay_out() {
    let ts = TestServer::start();
    let real = seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000101", None)],
        "2026-12-01",
    );
    let trial = seed::test_batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000201", None), ("samsung", "0000202", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "0000201", "sale", true);
    let h = ts.pc_office("박시험");
    let r = get_file(&h, &[&trial, &real]);
    assert_eq!(r.status, 200, "{}", r.code());
    let numbers: Vec<(String, String)> = rows_of(&r)[1..]
        .iter()
        .map(|row| (row[0].clone(), row[5].clone()))
        .collect();
    assert_eq!(numbers, vec![("1".to_string(), "0000101".to_string())]);
    assert_eq!(r.header("x-gp-no-model").as_deref(), Some("1"));
    // 시험 묶음만 고르면 머리글만 있는 파일이에요(거절하지 않아요).
    let r = get_file(&h, &[&trial]);
    assert_eq!(r.status, 200, "{}", r.code());
    assert_eq!(rows_of(&r).len(), 1);
    assert_eq!(r.header("x-gp-no-model").as_deref(), Some("0"));
}

#[test]
fn refusals() {
    let ts = TestServer::start();
    let ok = seed::batch(
        &ts,
        "다산",
        "stock",
        &[("samsung", "0000101", None)],
        "2026-12-01",
    );
    let pending = seed::batch(
        &ts,
        "다산",
        "pending",
        &[("samsung", "0000102", None)],
        "2026-12-01",
    );
    let rejected = seed::batch(
        &ts,
        "다산",
        "rejected",
        &[("samsung", "0000103", None)],
        "2026-12-01",
    );
    let h = ts.pc_office("박시험");
    assert_err(&get_file(&h, &[&ok, &pending]), 409, "bad_state");
    assert_err(&get_file(&h, &[&rejected]), 409, "bad_state");
    let none = ids::new_uuid_v4();
    assert_err(&get_file(&h, &[&ok, &none]), 404, "not_found");
    assert_err(&get_file(&h, &[&ok, "not-a-uuid"]), 404, "not_found");
    let r = get_file(&h, &[]);
    assert_err(&r, 400, "bad_request");
    assert_eq!(r.json()["error"]["field"], "batch_ids");
    let many: Vec<String> = (0..201).map(|_| ids::new_uuid_v4()).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    assert_err(&get_file(&h, &many), 400, "bad_request");
    let r = h.post("/pc/api/pk-file", &json!({ "batch_ids": "x" }));
    assert_err(&r, 400, "bad_request");
    let r = h.post("/pc/api/pk-file", &json!({ "batch_ids": [5] }));
    assert_err(&r, 400, "bad_request");
    // 같은 번호 200개 + 1은 하나로 쳐요.
    let same: Vec<&str> = (0..201).map(|_| ok.as_str()).collect();
    assert_eq!(get_file(&h, &same).status, 200);
    // 직원은 403.
    let staff = ts.pc_staff("김시험");
    assert_err(&get_file(&staff, &[&ok]), 403, "forbidden");
}
