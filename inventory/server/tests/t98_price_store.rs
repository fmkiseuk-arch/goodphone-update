//! 판매 ④ 계획 A Task 3: DB 판 8(단가표 판 `price_tables` · 설정 `price_conf` · `slips.price`)과 저장.

use goodphone_server::backup::delta;
use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V8};
use goodphone_server::error::ApiError;
use goodphone_server::price::data::Book;
use goodphone_server::price::fixture::price_book;
use goodphone_server::price::parse::parse_book;
use goodphone_server::price::store::{self, Conf, NewMeta};
use goodphone_server::testkit::{seed, TestServer};
use rusqlite::Connection;
use serde_json::{json, Value};

fn user_version(c: &Connection) -> i64 {
    c.pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap()
}

fn cols(c: &Connection, table: &str) -> Vec<String> {
    c.prepare(&format!("PRAGMA table_info({table})"))
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn book() -> Book {
    parse_book(&price_book(None)).expect("지어낸 단가표")
}

fn meta(name: &str) -> NewMeta {
    NewMeta {
        by_display: "관리자".into(),
        file_name: name.into(),
        file_size: 1234,
        file_sha256: "ab".repeat(32),
    }
}

fn put(ts: &TestServer, name: &str, now: i64) -> i64 {
    let b = book();
    ts.write(|tx| store::insert(tx, &b, &meta(name), now))
        .unwrap()
}

fn conf_put(ts: &TestServer, body: Value) -> Result<(Conf, Conf), ApiError> {
    ts.write(|tx| store::conf_put(tx, &body, "관리자", 5000))
}

fn field(e: &ApiError) -> String {
    e.extra
        .get("field")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

#[test]
fn schema_v8_tables_and_slips_price() {
    // 붙여넣기 입고에서 판 9(모델 글)가 됐어요. 단가표 표는 판 8 그대로예요.
    assert!(SCHEMA_VERSION >= 8);
    assert_eq!(TRACKED_V8, ["price_tables", "price_conf"]);
    let ts = TestServer::start();
    ts.read(|c| {
        assert_eq!(user_version(c), SCHEMA_VERSION);
        assert_eq!(
            cols(c, "price_tables"),
            [
                "table_id",
                "at",
                "by_display",
                "file_name",
                "file_size",
                "file_sha256",
                "data",
                "summary",
                "current",
                "chg",
                "deleted"
            ]
        );
        assert_eq!(
            cols(c, "price_conf"),
            ["id", "v", "body", "by_display", "at", "chg", "deleted"]
        );
        assert_eq!(cols(c, "slips").last().map(String::as_str), Some("price"));
        let idx: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'price_tables_current'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx, 1, "지금 판은 하나만");
    });
    put(&ts, "단가표.xlsm", 1000);
    let err = ts
        .write(|tx| tx.execute("DELETE FROM price_tables", []))
        .expect_err("지우기는 막혀요");
    assert!(err.to_string().contains("rows are never deleted"), "{err}");
}

#[test]
fn v7_db_migrates_to_v8() {
    let dir = tempfile::tempdir().unwrap();
    let mut conn = Connection::open(dir.path().join("v7.sqlite")).unwrap();
    schema::migrate_to(&mut conn, 7).expect("판 7 만들기");
    conn.execute(
        "INSERT INTO places(place_id, name) VALUES (7, '시험점')",
        [],
    )
    .unwrap();
    assert!(!cols(&conn, "slips").iter().any(|c| c == "price"));
    schema::migrate_to(&mut conn, 8).expect("판 8로 올리기");
    assert_eq!(user_version(&conn), 8);
    assert!(cols(&conn, "slips").iter().any(|c| c == "price"));
    let n: i64 = conn
        .query_row("SELECT COUNT(*) FROM places WHERE place_id = 7", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(n, 1, "옛 줄 그대로");
    let full: String = conn
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [schema::FULL_AFTER_SCHEMA],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(full, "8", "판을 올리면 전체 백업 표시");
}

#[test]
fn price_tables_go_into_ten_minute_backup() {
    assert!(schema::tracked().any(|t| t == "price_tables"));
    assert!(schema::tracked().any(|t| t == "price_conf"));
    let ts = TestServer::start();
    let before = ts.read(|c| delta::collect(c, 0).unwrap().1);
    put(&ts, "단가표.xlsm", 1000);
    conf_put(
        &ts,
        json!({"v": 0, "store_region": {}, "matches": [], "extra": [], "conds": []}),
    )
    .unwrap();
    ts.read(|c| {
        let (pack, _) = delta::collect(c, before).unwrap();
        for name in ["price_tables", "price_conf"] {
            let one = pack["tables"]
                .as_array()
                .unwrap()
                .iter()
                .find(|x| x["name"] == name)
                .unwrap_or_else(|| panic!("10분 백업에 {name}"));
            assert_eq!(one["rows"].as_array().unwrap().len(), 1, "{name}");
        }
    });
}

#[test]
fn insert_moves_current() {
    let ts = TestServer::start();
    assert!(ts.read(|c| store::current(c).unwrap()).is_none());
    let a = put(&ts, "첫째.xlsm", 1000);
    let b = put(&ts, "둘째.xlsm", 2000);
    assert_ne!(a, b);
    let (id, at, got) = ts.read(|c| store::current(c).unwrap()).expect("지금 판");
    assert_eq!((id, at), (b, 2000));
    assert_eq!(got, book());
    let n: i64 = ts.read(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM price_tables WHERE current = 1",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(n, 1);
    let (at_a, book_a) = ts.read(|c| store::get(c, a).unwrap()).expect("옛 판");
    assert_eq!(at_a, 1000);
    assert_eq!(book_a, book());
    assert!(ts.read(|c| store::get(c, 999).unwrap()).is_none());
}

#[test]
fn use_table_switches_and_404() {
    let ts = TestServer::start();
    let a = put(&ts, "첫째.xlsm", 1000);
    let _b = put(&ts, "둘째.xlsm", 2000);
    ts.write(|tx| store::use_table(tx, a)).unwrap();
    assert_eq!(ts.read(|c| store::current(c).unwrap()).unwrap().0, a);
    let err = ts.write(|tx| store::use_table(tx, 999)).unwrap_err();
    assert_eq!((err.status, err.code), (404, "not_found"));
    assert_eq!(ts.read(|c| store::current(c).unwrap()).unwrap().0, a);
}

#[test]
fn list_newest_first_limit_and_summary() {
    let ts = TestServer::start();
    let a = put(&ts, "첫째.xlsm", 1000);
    let b = put(&ts, "둘째.xlsm", 2000);
    let c3 = put(&ts, "셋째.xlsm", 3000);
    let list = ts.read(|c| store::list(c, 2).unwrap());
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["table_id"], json!(c3));
    assert_eq!(list[1]["table_id"], json!(b));
    assert_eq!(list[0]["current"], json!(true));
    assert_eq!(list[1]["current"], json!(false));
    assert_eq!(list[0]["file_name"], "셋째.xlsm");
    assert_eq!(list[0]["file_size"], 1234);
    assert_eq!(list[0]["by"], "관리자");
    assert_eq!(list[0]["at"], 3000);
    assert!(list.iter().all(|x| x["table_id"] != json!(a)));
    let bk = book();
    let s = &list[0]["summary"];
    for (key, r) in &bk.regions {
        let rows: usize = r.blocks.iter().map(|b| b.rows.len()).sum();
        assert_eq!(s[key]["models"], json!(rows), "{key}");
        assert_eq!(s[key]["addons"], json!(r.addons.len()), "{key}");
        assert_eq!(s[key]["skipped"], json!(r.skip_n), "{key}");
    }
    // 지어낸 서울 표: 가상폰 A 줄 하나에 '재고없음' 하나 · '문의' 하나가 있어요(t97).
    assert!(s["서울"]["out"].as_u64().unwrap() >= 1);
    assert!(s["서울"]["ask"].as_u64().unwrap() >= 1);
    assert!(s["서울"]["cells"].as_u64().unwrap() > s["서울"]["out"].as_u64().unwrap());
    assert_eq!(s["서울"]["skipped"], json!(6));
    assert_eq!(s["서울"]["addons"], json!(5));
}

#[test]
fn conf_roundtrip_bumps_v() {
    let ts = TestServer::start();
    let p = seed::place(&ts, "가상점", 1);
    let q = seed::place(&ts, "가상점2", 2);
    let empty = ts.read(|c| store::conf_get(c).unwrap());
    assert_eq!(empty.v, 0);
    assert!(empty.store_region.is_empty() && empty.matches.is_empty() && empty.extra.is_empty());
    assert!(empty.conds.is_empty());
    assert_eq!(empty.region_of(p), "서울", "처음엔 모두 서울");
    let body = json!({
        "v": 0,
        "store_region": {p.to_string(): "충청", q.to_string(): "세종"},
        "matches": [{"dev": "가상폰 A 256G", "name": "가상폰 A"}],
        "extra": [{"car": "SK", "agency": "가상대리점", "name": "가상폰 A", "typ": "all",
                   "fee": 77000, "add": 30000, "memo": "지어낸 조건"}],
        "conds": [
            {"name": "가상 할부 개통", "car": "", "agency": "", "typ": "all", "add": 50000, "memo": ""},
            {"name": "가상 기변 1년 미만", "car": "KT", "agency": "가상대리점", "typ": "chg",
             "add": 100000, "memo": "지어낸 차감"},
            {"name": "가상 할부 개통", "car": "LG", "agency": "", "typ": "all", "add": -10000},
        ],
    });
    let (before, after) = conf_put(&ts, body).unwrap();
    assert_eq!(before, empty);
    assert_eq!(after.v, 1);
    assert_eq!(after.region_of(p), "충청");
    assert_eq!(after.matches[0].dev, "가상폰 A 256G");
    assert_eq!(after.extra[0].add, 30000);
    assert_eq!(after.extra[0].typ, "all");
    assert_eq!(after.region_of(q), "세종");
    assert_eq!(after.conds.len(), 3);
    assert_eq!(after.conds[0].car, "", "빈 통신사 = 모두");
    assert_eq!(after.conds[1].typ, "chg");
    assert_eq!(after.conds[1].add, 100000);
    assert_eq!(after.conds[2].add, -10000, "빼 주는 금액은 -");
    assert_eq!(after.conds[2].memo, "");
    let got = ts.read(|c| store::conf_get(c).unwrap());
    assert_eq!(got, after);
    let by: String = ts.read(|c| {
        c.query_row("SELECT by_display FROM price_conf WHERE id = 1", [], |r| {
            r.get(0)
        })
        .unwrap()
    });
    assert_eq!(by, "관리자");
    let (_, again) = conf_put(
        &ts,
        json!({"v": 1, "store_region": {}, "matches": [], "extra": [], "conds": []}),
    )
    .unwrap();
    assert_eq!(again.v, 2);
    assert_eq!(again.region_of(p), "서울");
}

#[test]
fn conf_stale_v_conflicts() {
    let ts = TestServer::start();
    let body = json!({"v": 0, "store_region": {}, "matches": [], "extra": [], "conds": []});
    conf_put(&ts, body.clone()).unwrap();
    let err = conf_put(&ts, body).unwrap_err();
    assert_eq!((err.status, err.code), (409, "price_conf_changed"));
    assert_eq!(ts.read(|c| store::conf_get(c).unwrap()).v, 1);
}

#[test]
fn conf_rejects_bad_fields() {
    let ts = TestServer::start();
    let p = seed::place(&ts, "가상점", 1);
    let good_extra = json!({"car": "SK", "agency": "가상대리점", "name": "가상폰 A", "typ": "mnp",
                            "fee": 77000, "add": 30000, "memo": ""});
    let with = |k: &str, v: Value| {
        let mut e = good_extra.clone();
        e[k] = v;
        json!({"v": 0, "store_region": {}, "matches": [], "extra": [e], "conds": []})
    };
    let good_cond = json!({"name": "가상 할부 개통", "car": "", "agency": "", "typ": "all",
                           "add": 50000, "memo": ""});
    let cond = |k: &str, v: Value| {
        let mut e = good_cond.clone();
        e[k] = v;
        json!({"v": 0, "store_region": {}, "matches": [], "extra": [], "conds": [e]})
    };
    let cases: Vec<(Value, String)> = vec![
        (cond("name", json!("")), "conds.0.name".into()),
        (cond("name", json!("가".repeat(81))), "conds.0.name".into()),
        (cond("car", json!("SKT")), "conds.0.car".into()),
        (cond("typ", json!("new")), "conds.0.typ".into()),
        (cond("add", json!(1.5)), "conds.0.add".into()),
        (cond("add", json!(-100_000_001)), "conds.0.add".into()),
        (
            cond("agency", json!("가".repeat(61))),
            "conds.0.agency".into(),
        ),
        (cond("zzz", json!(1)), "conds.0.zzz".into()),
        (
            json!({"v": 0, "store_region": {}, "matches": [], "extra": [],
                   "conds": [good_cond.clone(), good_cond.clone()]}),
            "conds.1.name".into(),
        ),
        (
            json!({"v": 0, "store_region": {}, "matches": [], "extra": [],
                   "conds": vec![good_cond.clone(); 101]}),
            "conds".into(),
        ),
        (
            json!({"v": 0, "store_region": {}, "matches": [], "extra": []}),
            "conds".into(),
        ),
        (
            json!({"v": 0, "store_region": {p.to_string(): "부산"}, "matches": [], "extra": [], "conds": []}),
            format!("store_region.{p}"),
        ),
        (
            json!({"v": 0, "store_region": {"999": "서울"}, "matches": [], "extra": [], "conds": []}),
            "store_region.999".into(),
        ),
        (with("typ", json!("x")), "extra.0.typ".into()),
        (with("car", json!("SKT")), "extra.0.car".into()),
        (with("add", json!(100_000_001)), "extra.0.add".into()),
        (with("add", json!(1.5)), "extra.0.add".into()),
        (with("fee", json!(0)), "extra.0.fee".into()),
        // 점검 ADMIN-3: 77처럼 만원으로 적은 월정액은 77,000원 요금제와 영영 맞지 않아서 받지 않아요(1,000원부터).
        (with("fee", json!(77)), "extra.0.fee".into()),
        (with("fee", json!(999)), "extra.0.fee".into()),
        (with("agency", json!("")), "extra.0.agency".into()),
        (with("name", json!("가".repeat(81))), "extra.0.name".into()),
        (with("memo", json!("가".repeat(201))), "extra.0.memo".into()),
        (with("zzz", json!(1)), "extra.0.zzz".into()),
        (
            json!({"v": 0, "store_region": {}, "matches": [{"dev": "", "name": "가상폰 A"}], "extra": [], "conds": []}),
            "matches.0.dev".into(),
        ),
        (
            json!({"v": 0, "store_region": {}, "matches": vec![json!({"dev": "가", "name": "나"}); 2001], "extra": [], "conds": []}),
            "matches".into(),
        ),
        (
            json!({"v": 0, "store_region": {}, "matches": [{"dev": "가", "name": "나"}, {"dev": "가", "name": "다"}], "extra": [], "conds": []}),
            "matches.1.dev".into(),
        ),
        (
            json!({"store_region": {}, "matches": [], "extra": [], "conds": []}),
            "v".into(),
        ),
        (
            json!({"v": 0, "store_region": {}, "matches": [], "extra": [], "zzz": 1}),
            "zzz".into(),
        ),
    ];
    for (body, want) in cases {
        let err = conf_put(&ts, body).unwrap_err();
        assert_eq!((err.status, err.code), (400, "bad_request"), "{want}");
        assert_eq!(field(&err), want);
    }
    assert_eq!(
        ts.read(|c| store::conf_get(c).unwrap()).v,
        0,
        "아무것도 안 바뀜"
    );
}

/// 점검 ADMIN-3: 추가 조건의 요금제 월정액은 원 단위예요. 가장 작은 값 1,000원은 받아요.
#[test]
fn conf_extra_fee_from_1000_won() {
    let ts = TestServer::start();
    let body = json!({"v": 0, "store_region": {}, "matches": [], "conds": [],
        "extra": [{"car": "SK", "agency": "가상대리점", "name": "가상폰 A", "typ": "mnp",
                   "fee": 1000, "add": 30000, "memo": ""}]});
    conf_put(&ts, body).unwrap();
    assert_eq!(ts.read(|c| store::conf_get(c).unwrap()).extra[0].fee, 1000);
}
