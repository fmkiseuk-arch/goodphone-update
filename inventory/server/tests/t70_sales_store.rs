//! 판매 ① 계획 3B: 판매 표와 저장. Task 1은 표 판 3(판매 표 일곱) · 처음 관리 값(지어낸 최소 값),
//! Task 5는 받기 기록 · 관리 값 · 자료 묶음 파일 · 관리 값 검사예요.

use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V3};
use goodphone_server::ops;
use goodphone_server::sales::store::{self, RunEnd};
use goodphone_server::sales::{admin_vals, ADMIN_KEYS};
use goodphone_server::testkit::TestServer;
use rusqlite::Connection;
use serde_json::{json, Value};

/// 판 3에서 더한 표 일곱(계획 3B '정한 것').
const SALES_TABLES: [&str; 7] = [
    "sales_source",
    "sales_admin",
    "sales_runs",
    "sales_changes",
    "sales_images",
    "sales_devinfo",
    "sales_devidx",
];
/// 약속 1-2의 `set` 이름 아홉.
const SET_NAMES: [&str; 9] = [
    "주요요금제 5G",
    "주요요금제 LTE",
    "주요요금제 키즈",
    "주요요금제 워치",
    "주요요금제 태블릿",
    "추가지원금 모바일",
    "추가지원금 세컨",
    "보험 기본",
    "새 항목 보이기",
];
const SEED: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/sales/seed.json"));

fn user_version(c: &Connection) -> i64 {
    c.pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap()
}

fn has_table(c: &Connection, name: &str) -> bool {
    c.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
        [name],
        |r| r.get::<_, i64>(0),
    )
    .unwrap()
        == 1
}

fn admin_chg(c: &Connection, key: &str) -> i64 {
    c.query_row("SELECT chg FROM sales_admin WHERE key = ?1", [key], |r| {
        r.get(0)
    })
    .unwrap()
}

#[test]
fn schema_is_v3() {
    // 화면 U1 마지막 점검에서 판 4(찾아보기만 더함), 판매 ②에서 판 5(접수 표), 판매 ③에서 판 6(서식지 표), 폰클 들여오기에서 판 7, 판매 ④에서 판 8, 붙여넣기 입고에서 판 9가 됐어요. 판매 표는 판 3 그대로예요.
    assert_eq!(SCHEMA_VERSION, 9);
    assert_eq!(TRACKED_V3, ["sales_source", "sales_admin"]);
    let ts = TestServer::start();
    ts.read(|c| {
        assert_eq!(user_version(c), SCHEMA_VERSION);
        for t in SALES_TABLES {
            assert!(has_table(c, t), "{t} 표가 없어요");
        }
        let src: Vec<(i64, String)> = c
            .prepare("SELECT id, base FROM sales_source")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(src, vec![(1, String::new())]);
        let rows: Vec<(String, String, i64)> = c
            .prepare("SELECT key, value, rev FROM sales_admin ORDER BY key")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        let mut keys: Vec<&str> = rows.iter().map(|r| r.0.as_str()).collect();
        let mut want = ADMIN_KEYS.to_vec();
        keys.sort_unstable();
        want.sort_unstable();
        assert_eq!(keys, want);
        for (k, v, rev) in &rows {
            assert_eq!(*rev, 1, "{k}의 rev");
            serde_json::from_str::<Value>(v)
                .unwrap_or_else(|e| panic!("{k} 값이 JSON이 아니에요: {e}"));
        }
    });
}

#[test]
fn v2_db_moves_to_v3() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v2.sqlite");
    let mut conn = Connection::open(&path).unwrap();
    schema::migrate_to(&mut conn, 2).expect("판 2 만들기");
    conn.execute(
        "INSERT INTO checks(kind, action_id, created_at) VALUES ('take_over', 'a1', 1000)",
        [],
    )
    .unwrap();
    assert!(!has_table(&conn, "sales_admin"));
    schema::migrate(&mut conn).expect("지금 판으로 올리기");
    assert_eq!(user_version(&conn), SCHEMA_VERSION);
    let n: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM checks WHERE action_id = 'a1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 1, "옛 줄 그대로");
    for t in SALES_TABLES {
        assert!(has_table(&conn, t), "{t} 표가 없어요");
    }
    assert_eq!(
        ops::kv_get(&conn, schema::FULL_AFTER_SCHEMA).unwrap(),
        Some(json!(SCHEMA_VERSION))
    );
}

#[test]
fn tracked_v3_rows_get_chg_and_never_delete() {
    let ts = TestServer::start();
    let before = ts.read(|c| admin_chg(c, "note"));
    assert!(before > 0, "처음 값도 바뀜 번호를 받아요");
    ts.write(|tx| {
        tx.execute(
            "UPDATE sales_admin SET value = '{\"요금제 유지일\":{\"SKT\":\"185\"}}' WHERE key = 'note'",
            [],
        )
    })
    .unwrap();
    let after = ts.read(|c| admin_chg(c, "note"));
    assert!(after > before, "고치면 바뀜 번호가 올라요");
    for t in TRACKED_V3 {
        let r = ts.write(|tx| tx.execute(&format!("DELETE FROM {t}"), []));
        let e = r.expect_err("지우기는 실패해요");
        assert!(e.to_string().contains("rows are never deleted"), "{t}: {e}");
    }
}

#[test]
fn seed_is_small_and_made_up() {
    let v: Value = serde_json::from_str(SEED).expect("seed.json은 JSON");
    let obj = v.as_object().expect("seed.json은 키 묶음");
    let mut keys: Vec<&str> = obj.keys().map(String::as_str).collect();
    let mut want = ADMIN_KEYS.to_vec();
    keys.sort_unstable();
    want.sort_unstable();
    assert_eq!(keys, want);
    for name in obj["set"].as_object().unwrap().keys() {
        assert!(SET_NAMES.contains(&name.as_str()), "set 이름 {name}");
    }
    // 처음 설치한 서버의 [상담]에 지어낸 부가·결합이 손님 앞에 보이지 않게 비워 둬요(마지막 점검: 시험부가).
    // 진짜 목록은 사장님이 [자료]에서 파일로 넣어요.
    for k in ["combos", "adds"] {
        assert_eq!(obj[k], json!([]), "{k}은 비워 둬요");
    }
    assert!(!SEED.contains('@'));
    assert!(!SEED.contains("http"));
    let mut run = 0;
    for ch in SEED.chars() {
        run = if ch.is_ascii_digit() { run + 1 } else { 0 };
        assert!(run <= 15, "긴 숫자가 있어요");
    }
}

// ---------- Task 5: 저장 ----------

/// 판 3까지 올린 파일 DB(사본을 뜰 수 있게 파일로).
fn file_db(dir: &std::path::Path, name: &str) -> Connection {
    let mut c = Connection::open(dir.join(name)).unwrap();
    schema::migrate(&mut c).expect("판 3 만들기");
    c
}

fn with_tx<T>(c: &mut Connection, f: impl FnOnce(&rusqlite::Transaction) -> T) -> T {
    let tx = c.transaction().unwrap();
    let v = f(&tx);
    tx.commit().unwrap();
    v
}

fn adds_row(name: &str, fee: i64) -> Value {
    json!(["SK", "부가1", name, fee, false, true])
}

#[test]
fn admin_put_same_value_keeps_rev() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = file_db(dir.path(), "a.sqlite");
    let v1 = json!([adds_row("부가갑", 3300)]);
    assert_eq!(
        with_tx(&mut c, |tx| store::admin_put(tx, "adds", &v1, 0).unwrap()),
        Some(2)
    );
    assert_eq!(
        with_tx(&mut c, |tx| store::admin_put(tx, "adds", &v1, 0).unwrap()),
        None
    );
    let (rev, vals) = store::admin_all(&c).unwrap();
    assert_eq!(rev, 2);
    assert_eq!(vals["adds"], v1);
    assert_eq!(vals.len(), 9, "아홉 키 모두");
    let v2 = json!([adds_row("부가갑", 4400)]);
    assert_eq!(
        with_tx(&mut c, |tx| store::admin_put(
            tx,
            "adds",
            &v2,
            60_000 * 1000
        )
        .unwrap()),
        Some(1000)
    );
    // 모르는 키는 404, 모양이 틀리면 400 bad_admin_value(field = 키)
    let e = with_tx(&mut c, |tx| {
        store::admin_put(tx, "nope", &json!({}), 0).unwrap_err()
    });
    assert_eq!(e.body()["error"]["code"], "not_found");
    let e = with_tx(&mut c, |tx| {
        store::admin_put(tx, "adds", &json!([["SKT"]]), 0).unwrap_err()
    });
    assert_eq!(e.body()["error"]["code"], "bad_admin_value");
    assert_eq!(e.body()["error"]["field"], "adds");
}

#[test]
fn ids_never_repeat_after_restore() {
    assert_eq!(store::next_id(5, 0), 6);
    assert_eq!(store::next_id(5, 60_000 * 100), 100);
    assert_eq!(store::next_id(100, 60_000 * 100 + 59_999), 101);
    let dir = tempfile::tempdir().unwrap();
    let mut c = file_db(dir.path(), "live.sqlite");
    let t = 60_000 * 1000 + 30_000;
    let r1 = with_tx(&mut c, |tx| {
        store::run_start(tx, "auto", "daily", t).unwrap()
    });
    let rev1 = with_tx(&mut c, |tx| {
        store::admin_put(tx, "adds", &json!([adds_row("가", 1)]), t).unwrap()
    })
    .unwrap();
    let copy = dir.path().join("restored.sqlite");
    c.execute_batch(&format!("VACUUM INTO '{}'", copy.display()))
        .unwrap();
    let r2 = with_tx(&mut c, |tx| {
        store::run_start(tx, "auto", "manual", t).unwrap()
    });
    let r3 = with_tx(&mut c, |tx| {
        store::run_start(tx, "auto", "manual", t + 1).unwrap()
    });
    let rev2 = with_tx(&mut c, |tx| {
        store::admin_put(tx, "adds", &json!([adds_row("나", 1)]), t).unwrap()
    })
    .unwrap();
    let rev3 = with_tx(&mut c, |tx| {
        store::admin_put(tx, "adds", &json!([adds_row("다", 1)]), t).unwrap()
    })
    .unwrap();
    assert!(r1 < r2 && r2 < r3 && rev1 < rev2 && rev2 < rev3);
    // 되살린 PC: 몇 분 뒤 새 번호가 화면이 가진 옛 번호보다 커요
    let mut back = Connection::open(&copy).unwrap();
    let later = t + 3 * 60_000;
    let r4 = with_tx(&mut back, |tx| {
        store::run_start(tx, "auto", "manual", later).unwrap()
    });
    let rev4 = with_tx(&mut back, |tx| {
        store::admin_put(tx, "adds", &json!([adds_row("라", 1)]), later).unwrap()
    })
    .unwrap();
    assert!(r4 > r3, "{r4} > {r3}");
    assert!(rev4 > rev3, "{rev4} > {rev3}");
}

#[test]
fn seed_passes_admin_check() {
    let seed: Value = serde_json::from_str(SEED).unwrap();
    for k in ADMIN_KEYS {
        admin_vals::check(k, &seed[k]).unwrap_or_else(|e| panic!("{k}: {e}"));
    }
}

#[test]
fn admin_check_rules() {
    use admin_vals::check;
    let ok = |k: &str, v: Value| check(k, &v).unwrap_or_else(|e| panic!("{k} {v}: {e}"));
    let bad = |k: &str, v: Value| assert!(check(k, &v).is_err(), "{k} {v} 는 틀려야 해요");
    // set · note
    ok(
        "set",
        json!({"주요요금제 5G": {"SKT": "5GX 프라임", "KT": "", "LGUPLUS": "x"}}),
    );
    bad("set", json!({"주요요금제 6G": {"SKT": "x"}}));
    bad("set", json!({"주요요금제 5G": {"SK": "x"}}));
    bad("set", json!({"새 항목 보이기": {"SKT": "예"}}));
    ok(
        "set",
        json!({"새 항목 보이기": {"SKT": "Y", "KT": "N", "LGUPLUS": ""}}),
    );
    bad("set", json!({"보험 기본": {"SKT": "가".repeat(201)}}));
    bad("note", json!({"요금제 유지일": {"SKT": "3651"}}));
    ok("note", json!({"요금제 유지일": {"SKT": "185", "KT": ""}}));
    bad("note", json!({"요금제 유지일": {"SKT": "열흘"}}));
    bad("note", json!({"없는 이름": {"SKT": "1"}}));
    // hide
    ok("hide", json!({"단말": ["SK|SM-A"], "유선": ["LG U+|k1"]}));
    bad("hide", json!({"단말": ["가".repeat(201)]}));
    bad("hide", json!({"data": ["SK|x"]}));
    // adds
    ok(
        "adds",
        json!([adds_row("부가갑", 0), adds_row("부가을", 1_000_000)]),
    );
    bad("adds", json!([["SK", "부가4", "이름", 3300, false, true]]));
    bad("adds", json!([["SK", "부가1", "", 3300, false, true]]));
    bad(
        "adds",
        json!([["SK", "부가1", "이름", 1_000_001, false, true]]),
    );
    bad(
        "adds",
        json!([["SK", "부가1", "이름", 3300.5, false, true]]),
    );
    bad("adds", json!([["SK", "부가1", "이름", 3300, "N", true]]));
    bad("adds", json!([["SKT", "부가1", "이름", 3300, false, true]]));
    bad("adds", json!([["SK", "부가1", "이름", 3300, false]]));
    let many: Vec<Value> = (0..5001)
        .map(|i| adds_row(&format!("부가{i}"), 0))
        .collect();
    bad("adds", Value::Array(many));
    let full: Vec<Value> = (0..5000)
        .map(|i| adds_row(&format!("부가{i}"), 0))
        .collect();
    ok("adds", Value::Array(full));
    // combos
    let combo = |speed: Value| {
        json!([
            "KT",
            "결합갑",
            "",
            speed,
            null,
            null,
            null,
            null,
            0,
            "",
            "",
            true
        ])
    };
    ok(
        "combos",
        json!([
            combo(json!("30%")),
            combo(json!(5500)),
            combo(json!(null)),
            combo(json!("12.5%"))
        ]),
    );
    bad("combos", json!([combo(json!("30퍼"))]));
    bad("combos", json!([combo(json!("100%"))]));
    bad("combos", json!([combo(json!(-1))]));
    bad(
        "combos",
        json!([["KT", "", "", null, null, null, null, null, 0, "", "", true]]),
    );
    // xdev
    let xdev = |date: &str| json!(["LG", "5G", "삼성", "갤럭시", "SM-X", 1_000_000, date]);
    ok("xdev", json!([xdev("2026-13-01"), xdev("")]));
    bad("xdev", json!([xdev("2026/12/01")]));
    bad(
        "xdev",
        json!([["LG", "6G", "삼성", "갤럭시", "SM-X", 1_000_000, ""]]),
    );
    bad(
        "xdev",
        json!([["LG", "5G", "삼성", "갤럭시", "SM-X", 10_000_001, ""]]),
    );
    // xsup
    ok(
        "xsup",
        json!([["SK", "SM-X", "5GX 프라임", 300_000, null, 200_000, true]]),
    );
    bad(
        "xsup",
        json!([["SK", "SM-X", "5GX 프라임", null, null, null, true]]),
    );
    bad(
        "xsup",
        json!([["SK", "SM-X", "5GX 프라임", 300_000, -5, null, true]]),
    );
    // insfix · cardx
    ok("insfix", json!({"SK|보험갑": ["", "파손", "", "", ""]}));
    ok(
        "cardx",
        json!({"SK|제휴카드|카드갑": ["https://card.example.com/a"]}),
    );
    bad(
        "cardx",
        json!({"SK|제휴카드|카드갑": ["http://card.example.com/a"]}),
    );
    bad(
        "cardx",
        json!({"SK|제휴카드|카드갑": [format!("https://e.example.com/{}", "a".repeat(500))]}),
    );
    for k in ["data", "auto", "before"] {
        bad("insfix", json!({ k: ["", "", "", "", ""] }));
        bad("cardx", json!({ k: ["https://card.example.com/a"] }));
    }
    // 키마다 모양: 객체 자리에 배열, 배열 자리에 객체
    bad("set", json!([]));
    bad("adds", json!({}));
}

#[test]
fn runs_and_changes() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = file_db(dir.path(), "r.sqlite");
    let r1 = with_tx(&mut c, |tx| {
        store::run_start(tx, "auto", "daily", 0).unwrap()
    });
    let r2 = with_tx(&mut c, |tx| {
        store::run_start(tx, "김직원", "manual", 0).unwrap()
    });
    assert_eq!((r1, r2), (1, 2));
    let why: Vec<String> = c
        .prepare("SELECT why FROM sales_runs ORDER BY run")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(why, ["daily", "manual"]);
    assert_eq!(store::latest_ok(&c).unwrap(), None);
    let ch = vec![
        json!({"car": "SKT", "what": "dev_add", "name": "폰A", "text": "1,000"}),
        json!({"car": "KT", "what": "plan_fee", "name": "요금갑", "text": "1→2"}),
        json!({"car": "", "what": "more", "name": "", "text": "외 3건"}),
    ];
    let problems: Vec<String> = (0..25).map(|i| format!("문제 {i}")).collect();
    with_tx(&mut c, |tx| {
        store::run_finish(
            tx,
            r2,
            &RunEnd {
                result: "partial",
                calls: 612,
                failed_calls: 3,
                problems: problems.clone(),
                changes: ch.clone(),
                against: Some(1),
                ended_at: 5000,
            },
        )
        .unwrap()
    });
    let recent = store::runs_recent(&c, 10).unwrap();
    assert_eq!(recent.len(), 2);
    let mut want_problems = problems.clone();
    want_problems.truncate(20);
    assert_eq!(
        recent[0],
        json!({"run": 2, "by": "김직원", "started_at": 0, "ended_at": 5000, "result": "partial",
               "id": 2, "calls": 612, "failed_calls": 3, "problems": want_problems, "changes": 3})
    );
    assert_eq!(recent[1]["by"], "auto");
    assert_eq!(recent[1]["result"], "running");
    assert_eq!(recent[1]["id"], Value::Null);
    assert_eq!(recent[1]["ended_at"], Value::Null);
    assert_eq!(store::run_get(&c, r2).unwrap(), Some(recent[0].clone()));
    assert_eq!(store::run_get(&c, 99).unwrap(), None);
    assert_eq!(store::changes_of(&c, r2).unwrap(), ch);
    assert_eq!(store::latest_ok(&c).unwrap(), Some(2));
    assert_eq!(
        with_tx(&mut c, |tx| store::running_to_failed(tx, 9000).unwrap()),
        1
    );
    let r = store::run_get(&c, r1).unwrap().unwrap();
    assert_eq!(r["result"], "failed");
    assert_eq!(r["problems"], json!(["서버가 다시 켜져서 멈췄어요"]));
    assert_eq!(r["ended_at"], 9000);
    assert_eq!(r["id"], Value::Null);
    let restarted: i64 = c
        .query_row("SELECT restarted FROM sales_runs WHERE run = 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(restarted, 1);
    assert_eq!(
        with_tx(&mut c, |tx| store::running_to_failed(tx, 9000).unwrap()),
        0
    );
}

#[test]
fn source_images_colors_and_due_facts() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = file_db(dir.path(), "s.sqlite");
    assert_eq!(store::source_get(&c).unwrap(), "");
    assert!(with_tx(&mut c, |tx| store::source_put(
        tx,
        "https://zn.example.com",
        5
    )
    .unwrap()));
    assert!(!with_tx(&mut c, |tx| store::source_put(
        tx,
        "https://zn.example.com",
        6
    )
    .unwrap()));
    assert_eq!(store::source_get(&c).unwrap(), "https://zn.example.com");
    // 그림 등록: 처음 받기 번호를 지켜요
    let url = "https://img.example.com/a.jpg";
    let img = goodphone_server::ids::sha256_hex(url.as_bytes());
    with_tx(&mut c, |tx| store::img_register(tx, url, 7).unwrap());
    with_tx(&mut c, |tx| store::img_register(tx, url, 8).unwrap());
    assert_eq!(store::img_url_of(&c, &img).unwrap().as_deref(), Some(url));
    assert_eq!(store::img_url_of(&c, "0").unwrap(), None);
    let first: i64 = c
        .query_row("SELECT first_run FROM sales_images", [], |r| r.get(0))
        .unwrap();
    assert_eq!(first, 7);
    // 색상 · 단말 번호
    with_tx(&mut c, |tx| {
        store::devinfo_put(tx, "SM-A", &json!([["블랙", null]]), 1).unwrap()
    });
    with_tx(&mut c, |tx| {
        store::devinfo_put(tx, "SM-A", &json!([["화이트", img]]), 2).unwrap()
    });
    with_tx(&mut c, |tx| {
        store::devinfo_put(tx, "SM-B", &json!([]), 2).unwrap()
    });
    let codes = store::devinfo_codes(&c).unwrap();
    assert_eq!(codes.len(), 2);
    assert!(codes.contains("SM-A"));
    let got = store::devinfo_for(&c, &["SM-A".to_string(), "SM-Z".to_string()]).unwrap();
    assert_eq!(Value::Object(got), json!({"SM-A": [["화이트", img]]}));
    with_tx(&mut c, |tx| {
        store::devidx_put(tx, "SKT", "SM-A", "11").unwrap()
    });
    with_tx(&mut c, |tx| {
        store::devidx_put(tx, "SKT", "SM-A", "12").unwrap()
    });
    assert_eq!(
        store::devidx_get(&c, "SKT", "SM-A").unwrap().as_deref(),
        Some("12")
    );
    assert_eq!(store::devidx_get(&c, "KT", "SM-A").unwrap(), None);
    // 받을 때 사실: 오늘(KST) 자동 받기를 시작했나 · 마지막 '파일 없음' 받기 시작 시각
    let day = 1_765_810_800_000_i64; // KST 2025-12-16 00:00
    let today = goodphone_server::clock::kst_date(day + 10 * 3_600_000);
    assert_eq!(store::due_facts(&c, &today).unwrap(), (false, None));
    let rd = with_tx(&mut c, |tx| {
        store::run_start(tx, "auto", "daily", day + 9 * 3_600_000 + 16 * 60_000).unwrap()
    });
    assert_eq!(store::due_facts(&c, &today).unwrap(), (true, None));
    // 서버가 꺼져 멈춘 자동 받기는 '그날 시작'으로 세지 않아요
    with_tx(&mut c, |tx| {
        store::running_to_failed(tx, day + 10 * 3_600_000).unwrap()
    });
    assert_eq!(store::due_facts(&c, &today).unwrap(), (false, None));
    let _ = rd;
    let rm = day + 11 * 3_600_000;
    with_tx(&mut c, |tx| {
        store::run_start(tx, "auto", "missing", rm).unwrap()
    });
    assert_eq!(store::due_facts(&c, &today).unwrap(), (false, Some(rm)));
    // 어제 시작한 자동 받기는 오늘로 세지 않아요
    let yesterday = goodphone_server::clock::kst_date(day - 3_600_000);
    assert_eq!(store::due_facts(&c, &yesterday).unwrap().0, false);
}

#[test]
fn snap_file_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let v = json!({"id": 41, "v": "2025-12-16 09:15", "car": {"SKT": {"devs": [["SM-A", "폰A"]]}}});
    store::snap_write(dir.path(), 41, &v).unwrap();
    assert!(store::snap_path(dir.path(), 41).is_file());
    assert_eq!(store::snap_read(dir.path(), 41).unwrap(), v);
    let big = json!({"x": "a".repeat(7 * 1024 * 1024)});
    let e = store::snap_write(dir.path(), 42, &big).unwrap_err();
    assert_eq!(e.kind(), std::io::ErrorKind::InvalidData);
    assert!(!store::snap_path(dir.path(), 42).exists());
    let snap_dir = store::snap_path(dir.path(), 42)
        .parent()
        .unwrap()
        .to_path_buf();
    let names: Vec<String> = std::fs::read_dir(&snap_dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, ["41.json.gz"], "임시 파일도 남지 않아요");
    assert!(store::snap_read(dir.path(), 43).is_err());
}
