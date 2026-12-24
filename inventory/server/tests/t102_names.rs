//! 붙여넣기 입고 묶음 PS: DB 판 9(폰의 들어온 길 · 모델 글, 기억한 모델 글 `model_texts`)와 모델 글 맞추기.
//! 값은 모두 지어낸 것이에요.

use goodphone_server::backup::{delta, full};
use goodphone_server::db::schema::{self, SCHEMA_VERSION, TRACKED_V9};
use goodphone_server::intake::names::{
    keeps, key_of, other_read, pins, rememberable, split_name, Ask, Finder, Found, CANDIDATES_MAX,
};
use goodphone_server::models::{self, Keys, ModelHit};
use goodphone_server::ops;
use goodphone_server::restore;
use goodphone_server::testkit::{seed, Opts, TestServer, T0};
use rusqlite::{params, Connection};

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

/// 표의 모든 줄을 글로(칸 이름 = 값). 판을 올려도 옛 값이 그대로인지 견줘요.
fn dump(c: &Connection, table: &str, only: &[String]) -> Vec<String> {
    let list = only
        .iter()
        .map(|x| format!("\"{x}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let mut st = c
        .prepare(&format!("SELECT {list} FROM {table} ORDER BY rowid"))
        .unwrap();
    let n = only.len();
    let rows = st
        .query_map([], |r| {
            Ok((0..n)
                .map(|i| format!("{}={:?}", only[i], r.get_ref(i).unwrap()))
                .collect::<Vec<_>>()
                .join(" | "))
        })
        .unwrap();
    rows.map(Result::unwrap).collect()
}

fn put_text(c: &Connection, key: &str, text: &str, model_id: i64) -> rusqlite::Result<usize> {
    c.execute(
        "INSERT INTO model_texts(key, text, model_id, by_name, by_role, by_display, at)
         VALUES (?1, ?2, ?3, '박시험', 'office', '박시험', 1000)",
        params![key, text, model_id],
    )
}

// ───────── DB 판 9 ─────────

#[test]
fn schema_v9_unit_columns_and_model_texts() {
    assert_eq!(SCHEMA_VERSION, 9);
    assert_eq!(TRACKED_V9, ["model_texts"]);
    let ts = TestServer::start();
    ts.read(|c| {
        assert_eq!(user_version(c), 9);
        let units = cols(c, "units");
        assert_eq!(
            units[units.len() - 3..],
            ["via", "name_text", "name_key"],
            "판 9의 칸은 맨 뒤예요"
        );
        assert_eq!(
            cols(c, "model_texts"),
            [
                "key",
                "text",
                "model_id",
                "by_name",
                "by_gen",
                "by_role",
                "by_display",
                "at",
                "chg",
                "deleted"
            ]
        );
        for index in [
            "units_name_key",
            "units_gtin",
            "units_model",
            "model_texts_model",
        ] {
            let n: i64 = c
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?1",
                    [index],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(n, 1, "{index}");
        }
    });
    let m = seed::model(&ts, "UIP17PR-256 (아이폰 17 프로 256G)", "실버", None, None);
    ts.write(|tx| put_text(tx, "UIP17PR256실버", "UIP17PR-256 실버", m))
        .unwrap();
    let chg: i64 = ts.read(|c| {
        c.query_row("SELECT chg FROM model_texts", [], |r| r.get(0))
            .unwrap()
    });
    assert!(chg > 0, "바뀜 번호가 찍혀요");
    let err = ts
        .write(|tx| tx.execute("DELETE FROM model_texts", []))
        .expect_err("지우기는 막혀요");
    assert!(err.to_string().contains("rows are never deleted"), "{err}");
}

/// 폰과 묶음이 든 판 8 DB를 올려요: 옛 칸의 값은 한 글자도 안 바뀌고 새 칸은 비어 있어요.
#[test]
fn v8_db_with_units_moves_to_v9_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let mut conn = Connection::open(dir.path().join("v8.sqlite")).unwrap();
    schema::migrate_to(&mut conn, 8).expect("판 8 만들기");
    conn.execute_batch(
        "INSERT INTO places(place_id, name) VALUES (7, '시험점');
         INSERT INTO model_names(model_name_id, model_name) VALUES (31, 'SM-S942N_256G');
         INSERT INTO models(model_id, model_name_id, colour) VALUES (41, 31, '블랙');
         INSERT INTO model_keys(kind, key, model_id, at) VALUES ('gtin', '8806097679431', 41, 1);
         INSERT INTO batches(batch_id, state, place_id, receive_method, declared_count, unit_count,
             reg_name, reg_gen, reg_role, reg_display, reg_label, registered_at, phone_registered_at,
             clock_offset_ms, received_at, in_date, content_hash, first_result)
         VALUES ('b1', 'pending', 7, 'parcel', 2, 2, '김시험', 'g', 'staff', '다산 김시험', '다산 김시험',
             1000, 1000, 0, 1000, '2026-12-04', 'x', '{}');
         INSERT INTO units(batch_id, brand, number, state, place_id, carrier, read_how, model_id, gtin,
             code, note, state_at)
         VALUES ('b1', 'samsung', '1234567', 'pending', 7, 'SKT', 'auto', 41, '8806097679431',
             'SMS942NA', '박스 훼손', 1000);
         INSERT INTO units(batch_id, brand, number, state, place_id, carrier, read_how, app_model, state_at)
         VALUES ('b1', 'apple', 'GPTEST0001', 'pending', 7, 'unknown', 'manual',
             '{\"model\":\"아이폰 17 프로\"}', 1000);",
    )
    .unwrap();
    let tables = [
        "units",
        "batches",
        "models",
        "model_names",
        "model_keys",
        "places",
    ];
    let before: Vec<(Vec<String>, Vec<String>)> = tables
        .iter()
        .map(|t| {
            let have = cols(&conn, t);
            let rows = dump(&conn, t, &have);
            (have, rows)
        })
        .collect();
    assert!(!cols(&conn, "units").iter().any(|c| c == "via"));

    schema::migrate(&mut conn).expect("판 9로 올리기");
    assert_eq!(user_version(&conn), 9);
    for (t, (have, rows)) in tables.iter().zip(&before) {
        assert!(!rows.is_empty(), "{t}에 줄이 있어야 견줄 수 있어요");
        assert_eq!(&dump(&conn, t, have), rows, "{t}의 옛 값이 그대로예요");
    }
    let empty: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM units WHERE via IS NULL AND name_text IS NULL AND name_key IS NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(empty, 2, "옛 폰의 새 칸은 비어 있어요");
    let full: String = conn
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [schema::FULL_AFTER_SCHEMA],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(full, "9", "판을 올리면 전체 백업 표시");
    // 두 번 올려도 그대로예요.
    schema::migrate(&mut conn).expect("한 번 더");
    assert_eq!(user_version(&conn), 9);
}

/// 10분 백업 → 되살리기에 새 표와 새 칸이 가요(판 8일 때 받은 전체 백업 위에도 더해져요).
#[test]
fn ten_minute_backup_and_restore_carry_v9() {
    assert!(schema::tracked().any(|t| t == "model_texts"));
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    let model = seed::model(
        &ts,
        "SM-S942N_256G",
        "블랙",
        Some("256G"),
        Some("갤럭시 S26"),
    );
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "1234567", Some(model))],
        "2026-12-01",
    );
    let base = ts
        .run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("전체 백업: {}", e.code()));
    ts.write(|tx| {
        put_text(tx, "SMS942N256블랙", "SM-S942N 256 블랙", model)?;
        tx.execute(
            "UPDATE units SET via = 'paste', name_text = 'SM-S942N 256 블랙', name_key = 'SMS942N256블랙'",
            [],
        )
    })
    .unwrap();
    let (bundle, _) =
        ts.read(|c| delta::collect(c, base.chg_max.expect("전체의 바뀜 번호")).unwrap());
    let table = |name: &str| {
        bundle["tables"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == name)
            .unwrap_or_else(|| panic!("10분 백업에 {name}"))
            .clone()
    };
    assert_eq!(table("model_texts")["rows"].as_array().unwrap().len(), 1);
    assert_eq!(table("units")["rows"].as_array().unwrap().len(), 1);

    // 판 8 전체 백업을 흉내 내요: 되살릴 때 판을 먼저 올리고 바뀐 줄을 더해요.
    let dir = tempfile::tempdir().unwrap();
    let mut old = Connection::open(dir.path().join("restored.sqlite")).unwrap();
    schema::migrate_to(&mut old, 8).unwrap();
    restore::prepare_staged(&mut old).expect("되살릴 DB 판 올리기");
    let all = ts.read(|c| delta::collect(c, 0).unwrap().0);
    delta::apply(&mut old, &all).unwrap_or_else(|e| panic!("바뀐 줄 더하기: {}", e.code()));
    let text: (String, String, i64) = old
        .query_row("SELECT key, text, model_id FROM model_texts", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .unwrap();
    assert_eq!(
        text,
        (
            "SMS942N256블랙".to_string(),
            "SM-S942N 256 블랙".to_string(),
            model
        )
    );
    let unit: (Option<String>, Option<String>, Option<String>) = old
        .query_row("SELECT via, name_text, name_key FROM units", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .unwrap();
    assert_eq!(
        unit,
        (
            Some("paste".to_string()),
            Some("SM-S942N 256 블랙".to_string()),
            Some("SMS942N256블랙".to_string())
        )
    );
}

// ───────── 모델 글 맞추기 (PS-2) ─────────

type Phone = (
    &'static str,
    Option<&'static str>,
    Option<&'static str>,
    &'static [&'static str],
);

const S26: &[&str] = &[
    "블랙",
    "화이트",
    "코발트 바이올렛",
    "스카이 블루",
    "핑크 골드",
    "실버 쉐도우",
];

/// 폰클 이름의 모양만 따른 모델 표(모델명 · 펫네임 · 용량 · 색). 이름이 서로 겹치는 것들을 일부러 모았어요.
const PHONES: &[Phone] = &[
    (
        "UIP17-256 (아이폰 17 256G)",
        Some("아이폰 17 256G"),
        Some("256GB"),
        &["블랙", "화이트", "세이지", "라벤더", "미스트 블루"],
    ),
    (
        "UIP17-512 (아이폰 17 512G)",
        Some("아이폰 17 512G"),
        Some("512GB"),
        &["블랙", "미스트 블루"],
    ),
    (
        "UIP17E-256 (아이폰 17e 256G)",
        Some("아이폰 17e 256G"),
        Some("256GB"),
        &["블랙", "화이트", "핑크"],
    ),
    (
        "UIP17PR-256 (아이폰 17 프로 256G)",
        Some("아이폰 17 프로 256G"),
        Some("256GB"),
        &["실버", "딥 블루", "코스믹 오렌지"],
    ),
    (
        "UIP17PR-512 (아이폰 17 프로 512G)",
        Some("아이폰 17 프로 512G"),
        Some("512GB"),
        &["실버", "코스믹 오렌지"],
    ),
    (
        "UIP17PR-1T (아이폰 17 프로 1T)",
        Some("아이폰 17 프로 1T"),
        Some("1TB"),
        &["실버"],
    ),
    (
        "UIP17PM-256 (아이폰 17 프로맥스 256G)",
        Some("아이폰 17 프로맥스 256G"),
        Some("256GB"),
        &["실버", "딥 블루", "코스믹 오렌지"],
    ),
    (
        "UIP17PM-512 (아이폰 17 프로 맥스 512G)",
        Some("아이폰 17 프로 맥스 512G"),
        None,
        &["실버", "코스믹 오렌지"],
    ),
    (
        "UIPA-256 (아이폰 에어 256G)",
        Some("아이폰 에어 256G"),
        Some("256GB"),
        &[
            "스카이 블루",
            "클라우드 화이트",
            "스페이스 블랙",
            "라이트 골드",
        ],
    ),
    (
        "UIP16-128 (아이폰 16 128G)",
        Some("아이폰 16 128G"),
        Some("128GB"),
        &["블랙", "화이트", "핑크", "틸", "울트라마린"],
    ),
    (
        "UIP16PL-128 (아이폰 16 플러스 128G)",
        Some("아이폰 16 플러스 128G"),
        Some("128GB"),
        &["블랙", "화이트", "울트라마린"],
    ),
    (
        "UIP16PR-128 (아이폰 16 프로 128G)",
        Some("아이폰 16 프로 128G"),
        Some("128GB"),
        &[
            "블랙 티타늄",
            "화이트 티타늄",
            "내추럴 티타늄",
            "데저트 티타늄",
        ],
    ),
    ("SM-S942N_256G", Some("갤럭시 S26 256G"), Some("256GB"), S26),
    ("SM-S942N_512G", Some("갤럭시 S26 512G"), Some("512GB"), S26),
    (
        "SM-S947N_256G",
        Some("갤럭시 S26+ 256G"),
        Some("256GB"),
        S26,
    ),
    (
        "SM-S948N_256G",
        Some("갤럭시 S26 울트라 256G"),
        Some("256GB"),
        S26,
    ),
    (
        "SM-S948N_512G",
        Some("갤럭시 S26 울트라 512G"),
        Some("512GB"),
        S26,
    ),
    (
        "SM-S741N_256G",
        Some("갤럭시 S26 FE 256G"),
        Some("256GB"),
        &["그라파이트", "블루베리", "피스타치오"],
    ),
    (
        "SM-F776N_256G",
        Some("갤럭시 Z 플립8 256G"),
        Some("256GB"),
        &["핑크", "그라파이트", "크림", "민트"],
    ),
    (
        "SM-F971N_256G",
        Some("갤럭시 Z 폴드8 256G"),
        Some("256GB"),
        &["라벤더", "그라파이트", "크림"],
    ),
    (
        "SM-F976N_256G",
        Some("갤럭시 Z 폴드8 울트라 256G"),
        Some("256GB"),
        &["바이올렛 쉐도우", "그라파이트", "크림"],
    ),
    (
        "SM-A165N_128G",
        Some("갤럭시 A16 128G"),
        Some("128GB"),
        &["라이트 그린", "그레이", "블랙"],
    ),
    (
        "SM-A175N_128G",
        Some("갤럭시 A17 128G"),
        Some("128GB"),
        &["라이트 블루", "그레이", "블랙"],
    ),
    ("SM-R530N", Some("갤럭시 버즈3"), None, &["화이트", "실버"]),
];

/// 모델 표만 든 메모리 DB.
fn table(rows: &[Phone]) -> Connection {
    let mut c = Connection::open_in_memory().unwrap();
    schema::migrate(&mut c).unwrap();
    for (name, pet, cap, colours) in rows {
        c.execute(
            "INSERT INTO model_names(model_name, pet_name, capacity) VALUES (?1, ?2, ?3)",
            params![name, pet, cap],
        )
        .unwrap();
        let id = c.last_insert_rowid();
        for colour in *colours {
            c.execute(
                "INSERT INTO models(model_name_id, colour) VALUES (?1, ?2)",
                params![id, colour],
            )
            .unwrap();
        }
    }
    c
}

/// 폰클에서 가져온 표처럼 펫네임도 용량도 빈 모델 표. 갤럭시는 코드뿐이에요.
fn code_only() -> Connection {
    let rows: Vec<Phone> = PHONES.iter().map(|p| (p.0, None, None, p.3)).collect();
    table(&rows)
}

/// 글로만 찾아요(바코드 없음).
fn find(c: &Connection, brand: &str, text: &str) -> Found {
    find_with(&mut Finder::new(T0), c, brand, text)
}

fn find_with(f: &mut Finder, c: &Connection, brand: &str, text: &str) -> Found {
    f.resolve(c, &named(brand, text)).unwrap()
}

fn named<'a>(brand: &'a str, text: &'a str) -> Ask<'a> {
    Ask {
        brand,
        keys: no_keys(),
        name: Some(text),
        supplier: None,
        carrier: None,
    }
}

fn no_keys() -> Keys<'static> {
    Keys {
        gtin: None,
        gtin_doubt: false,
        label_key: None,
        code: None,
        code_one_colour: false,
    }
}

/// `UIP17PR-256 실버`처럼 괄호 앞 모델명과 색.
fn short(m: &ModelHit) -> String {
    let head = m.model_name.split('(').next().unwrap_or_default().trim();
    format!("{head} {}", m.colour)
}

fn picked(f: &Found) -> Option<String> {
    f.model.as_ref().map(short)
}

fn cands(f: &Found) -> Vec<String> {
    f.candidates.iter().map(short).collect()
}

fn brand_for(want: &str) -> &'static str {
    if want.starts_with("SM-") {
        "samsung"
    } else {
        "apple"
    }
}

#[test]
fn key_of_folds_case_spaces_and_separators() {
    for (text, key) in [
        ("UIP17PR-256 실버", Some("UIP17PR256실버")),
        ("uip17pr_256  실버", Some("UIP17PR256실버")),
        ("UIP17PR/256·(실버),", Some("UIP17PR256실버")),
        ("[UIP17PR] 256 실버", Some("UIP17PR256실버")),
        ("ＵＩＰ１７ＰＲ－２５６\u{3000}실버", Some("UIP17PR256실버")),
        ("UIP17PR\u{200B}-256\u{00A0}실버", Some("UIP17PR256실버")),
        // 자모가 나뉜 한글(아이폰 · 맥에서 복사한 글)
        ("\u{1109}\u{1175}\u{11AF}\u{1107}\u{1165}", Some("실버")),
        ("S26+ 256", Some("S26+256")),
        ("", None),
        (" -_/ ", None),
    ] {
        assert_eq!(key_of(text).as_deref(), key, "{text:?}");
    }
}

#[test]
fn split_name_takes_colour_and_capacity_out() {
    for (text, model, colour, capacity) in [
        ("아이폰 17 프로 256 실버", "아이폰 17 프로", "실버", "256GB"),
        ("아이폰17프로 실버 256GB", "아이폰 17 프로", "실버", "256GB"),
        ("아이폰17프로256기가실버", "아이폰 17 프로", "실버", "256GB"),
        (
            "갤럭시 S26 울트라 1TB 코발트바이올렛",
            "갤럭시 S26 울트라",
            "코발트 바이올렛",
            "1TB",
        ),
        // 코드에 든 용량은 이름의 한 부분이라 그대로 두고 용량 칸도 채워요
        ("UIP17PR-256 실버", "UIP17PR-256", "실버", "256GB"),
        ("UIP17PR-256-실버", "UIP17PR-256", "실버", "256GB"),
        (
            "SM-S942N_512G 스카이 블루",
            "SM-S942N_512G",
            "스카이 블루",
            "512GB",
        ),
        ("SM-S942N 512 Sky Blue", "SM-S942N", "스카이 블루", "512GB"),
        ("버즈3 화이트", "버즈 3", "화이트", ""),
        ("UIP17PR-256 새벽빛", "UIP17PR-256", "새벽빛", "256GB"),
        ("실버", "", "실버", ""),
        ("S26 라이트 블루", "S26", "라이트 블루", ""),
        // 숫자와 그 단위는 한 말이에요
        ("17프로 1테라 실버", "17 프로", "실버", "1TB"),
        ("17프맥 2 TB 실버", "17 프맥", "실버", "2TB"),
        ("S26 256 블랙 3대", "S26", "블랙", "256GB"),
        ("", "", "", ""),
    ] {
        let s = split_name(text);
        let got = (
            s.model.as_deref().unwrap_or(""),
            s.colour.as_deref().unwrap_or(""),
            s.capacity.as_deref().unwrap_or(""),
        );
        assert_eq!(got, (model, colour, capacity), "{text:?}");
    }
    // app_model의 칸은 60자까지예요(앱이 보내는 것과 같아요)
    let long = split_name(&"가나다라마바사 ".repeat(15));
    assert_eq!(long.model.unwrap().chars().count(), 60);
}

#[test]
fn rememberable_needs_a_model_word_or_a_number() {
    for text in [
        "UIP17PR-256 실버",
        "아이폰 17 프로 256 실버",
        "아이폰 에어 256 실버",
        "17 256 실버",
        "버즈3 화이트",
        "SM-S942NZKEKOO",
        "MG6K4KH/A",
        "퀀텀6 블루",
    ] {
        assert!(rememberable(text), "{text:?}");
    }
    for text in [
        "",
        "실버",
        "딥 블루",
        "실버 256",
        "256GB",
        "안녕하세요",
        "입고 부탁드려요",
        "특가 실버",
        "아이폰 실버",
        "갤럭시 256 블랙",
        "3대",
        "라이트 블루 128",
    ] {
        assert!(!rememberable(text), "{text:?}");
    }
}

/// 글 → 저절로 골라야 하는 모델(괄호 앞 모델명 + 색).
const SURE: &[(&str, &str)] = &[
    // 코드만
    ("UIP17PR-256 실버", "UIP17PR-256 실버"),
    ("uip17pr-256 실버", "UIP17PR-256 실버"),
    ("UIP17PR 256 실버", "UIP17PR-256 실버"),
    ("UIP17PR_256 실버", "UIP17PR-256 실버"),
    ("UIP17PR256실버", "UIP17PR-256 실버"),
    ("UIP17PR-256-실버", "UIP17PR-256 실버"),
    ("UIP17PR-256G 실버", "UIP17PR-256 실버"),
    ("UIP17PR256GB실버", "UIP17PR-256 실버"),
    ("실버 UIP17PR-256", "UIP17PR-256 실버"),
    ("IP17PR-256 실버", "UIP17PR-256 실버"),
    ("아이폰 UIP17PR-256 실버", "UIP17PR-256 실버"),
    ("UIP17PRO-256 실버", "UIP17PR-256 실버"),
    ("UIP17PROMAX-256 실버", "UIP17PM-256 실버"),
    ("UIP17PR-1TB 실버", "UIP17PR-1T 실버"),
    ("UIP17PR 1T 실버", "UIP17PR-1T 실버"),
    ("UIP17PR-1024 실버", "UIP17PR-1T 실버"),
    ("UIP17-256 블랙", "UIP17-256 블랙"),
    ("UIP17256 블랙", "UIP17-256 블랙"),
    ("UIP17E-256 핑크", "UIP17E-256 핑크"),
    ("UIP17PM-256 실버", "UIP17PM-256 실버"),
    ("UIPA-256 스카이블루", "UIPA-256 스카이 블루"),
    ("UIP16PL-128 블랙", "UIP16PL-128 블랙"),
    // 이름 전체
    ("UIP17PR-256 (아이폰 17 프로 256G) 실버", "UIP17PR-256 실버"),
    ("UIP17PR-256 아이폰 17 프로 256G 실버", "UIP17PR-256 실버"),
    (
        "UIP17PM-512 (아이폰 17 프로 맥스 512G) 코스믹 오렌지",
        "UIP17PM-512 코스믹 오렌지",
    ),
    // 괄호 안 한글만 · 펫네임 + 용량
    ("아이폰 17 프로 256G 실버", "UIP17PR-256 실버"),
    ("아이폰17프로 256 실버", "UIP17PR-256 실버"),
    ("아이폰17프로256실버", "UIP17PR-256 실버"),
    ("아이폰 17 Pro 실버 256GB", "UIP17PR-256 실버"),
    ("iPhone 17 Pro 256GB Silver", "UIP17PR-256 실버"),
    ("iphone17pro256gb silver", "UIP17PR-256 실버"),
    ("IPHONE17PR 256 실버", "UIP17PR-256 실버"),
    ("17 프로 256 실버", "UIP17PR-256 실버"),
    ("17프로 256기가 실버", "UIP17PR-256 실버"),
    ("17프로 256 기가 실버", "UIP17PR-256 실버"),
    ("17pro 256 실버", "UIP17PR-256 실버"),
    ("17프로 1테라 실버", "UIP17PR-1T 실버"),
    ("아이폰 17 프로 새상품 256 실버", "UIP17PR-256 실버"),
    // 프로맥스의 여러 이름
    ("17프로맥스 256 실버", "UIP17PM-256 실버"),
    ("17 프로 맥스 256 실버", "UIP17PM-256 실버"),
    ("17프맥 256 실버", "UIP17PM-256 실버"),
    ("17PM 256 실버", "UIP17PM-256 실버"),
    ("17 PM 256 실버", "UIP17PM-256 실버"),
    ("17 pro max 256 실버", "UIP17PM-256 실버"),
    ("iPhone 17 Pro Max 512GB Silver", "UIP17PM-512 실버"),
    ("IP17PM 256 실버", "UIP17PM-256 실버"),
    ("아이폰 17프로맥스 512G 오렌지", "UIP17PM-512 코스믹 오렌지"),
    // 17 · 17e · 에어 · 플러스
    ("아이폰 17 256 블랙", "UIP17-256 블랙"),
    ("17 256G 블랙", "UIP17-256 블랙"),
    ("아이폰17 512 미스트블루", "UIP17-512 미스트 블루"),
    ("아이폰 17e 256 핑크", "UIP17E-256 핑크"),
    ("17E 256 핑크", "UIP17E-256 핑크"),
    ("17 e 256 핑크", "UIP17E-256 핑크"),
    ("17-E256G 핑크", "UIP17E-256 핑크"),
    ("아이폰17E 256GB 화이트", "UIP17E-256 화이트"),
    ("아이폰 에어 256 스카이 블루", "UIPA-256 스카이 블루"),
    ("iPhone Air 256 Sky Blue", "UIPA-256 스카이 블루"),
    ("아이폰 16 플러스 128 울트라마린", "UIP16PL-128 울트라마린"),
    ("16+ 128 블랙", "UIP16PL-128 블랙"),
    ("16 plus 128 black", "UIP16PL-128 블랙"),
    ("아이폰 16 128 울트라마린", "UIP16-128 울트라마린"),
    // 갤럭시 코드
    ("SM-S942N_256G 블랙", "SM-S942N_256G 블랙"),
    ("sm-s942n_256g 블랙", "SM-S942N_256G 블랙"),
    ("SM-S942N 256 블랙", "SM-S942N_256G 블랙"),
    ("SMS942N256 블랙", "SM-S942N_256G 블랙"),
    ("SM-S942N256 블랙", "SM-S942N_256G 블랙"),
    ("S942N 256G 블랙", "SM-S942N_256G 블랙"),
    ("갤럭시 SM-S942N_256G 블랙", "SM-S942N_256G 블랙"),
    (
        "갤럭시 S26 울트라 SM-S948N 256GB 블랙",
        "SM-S948N_256G 블랙",
    ),
    ("SM-S942NZKEKOO 256 블랙", "SM-S942N_256G 블랙"),
    ("SMS942NZKE 256GB 블랙", "SM-S942N_256G 블랙"),
    ("SM-R530N 화이트", "SM-R530N 화이트"),
    // 갤럭시 이름
    ("갤럭시 S26 256 블랙", "SM-S942N_256G 블랙"),
    ("S26 256 블랙", "SM-S942N_256G 블랙"),
    ("갤럭시 S 26 256 블랙", "SM-S942N_256G 블랙"),
    (
        "갤S26 256GB 코발트바이올렛",
        "SM-S942N_256G 코발트 바이올렛",
    ),
    ("Galaxy S26 256GB Black", "SM-S942N_256G 블랙"),
    ("GALAXYS26 256 BLACK", "SM-S942N_256G 블랙"),
    ("S26256 블랙", "SM-S942N_256G 블랙"),
    ("S26+ 256 블랙", "SM-S947N_256G 블랙"),
    ("S26 + 256 블랙", "SM-S947N_256G 블랙"),
    ("S26 플러스 256 블랙", "SM-S947N_256G 블랙"),
    ("S26plus 256 블랙", "SM-S947N_256G 블랙"),
    ("S26 울트라 256 블랙", "SM-S948N_256G 블랙"),
    ("S26울트라 512 블랙", "SM-S948N_512G 블랙"),
    ("갤럭시 S 26 울트라 256 블랙", "SM-S948N_256G 블랙"),
    ("갤럭시 S26 Ultra 512GB Black", "SM-S948N_512G 블랙"),
    ("S26 FE 256 그래파이트", "SM-S741N_256G 그라파이트"),
    ("s26fe 256 블루베리", "SM-S741N_256G 블루베리"),
    ("Z플립8 256 핑크", "SM-F776N_256G 핑크"),
    ("플립8 256 핑크", "SM-F776N_256G 핑크"),
    ("8플립 256 핑크", "SM-F776N_256G 핑크"),
    ("크림 8 폴드 256", "SM-F971N_256G 크림"),
    ("갤럭시 Z Flip8 256 민트", "SM-F776N_256G 민트"),
    ("ZFLIP8 256 크림", "SM-F776N_256G 크림"),
    ("Flip8 256 크림", "SM-F776N_256G 크림"),
    ("Z 플립 8 256 크림", "SM-F776N_256G 크림"),
    ("Z폴드8 256 라벤더", "SM-F971N_256G 라벤더"),
    ("폴드8 256GB 크림", "SM-F971N_256G 크림"),
    ("폴드8 울트라 256 그라파이트", "SM-F976N_256G 그라파이트"),
    ("A17 128 그레이", "SM-A175N_128G 그레이"),
    ("갤럭시 A17 128G 라이트블루", "SM-A175N_128G 라이트 블루"),
    ("갤럭시 A 17 128 블랙", "SM-A175N_128G 블랙"),
    ("버즈3 화이트", "SM-R530N 화이트"),
    ("갤럭시 버즈 3 실버", "SM-R530N 실버"),
    // 색: 같은 뜻 · 하나에만 든 낱말
    ("UIP17PR-256 오렌지", "UIP17PR-256 코스믹 오렌지"),
    ("UIP17PR-256 ORANGE", "UIP17PR-256 코스믹 오렌지"),
    ("UIP17PR-256 cosmic orange", "UIP17PR-256 코스믹 오렌지"),
    ("UIP17PR-256 블루", "UIP17PR-256 딥 블루"),
    ("UIP17PR-256 은색", "UIP17PR-256 실버"),
    ("UIP17-256 검정", "UIP17-256 블랙"),
    ("S26 256 흰색", "SM-S942N_256G 화이트"),
    ("S26 256 바이올렛", "SM-S942N_256G 코발트 바이올렛"),
    ("S26 256 실버", "SM-S942N_256G 실버 쉐도우"),
    ("S26 256 실버섀도우", "SM-S942N_256G 실버 쉐도우"),
    (
        "아이폰 16 프로 128 네추럴티타늄",
        "UIP16PR-128 내추럴 티타늄",
    ),
    ("16프로 128 티타늄 블랙", "UIP16PR-128 블랙 티타늄"),
    ("16프로 128 데저트", "UIP16PR-128 데저트 티타늄"),
];

#[test]
fn a_full_name_finds_exactly_one_model() {
    let c = table(PHONES);
    let mut wrong = Vec::new();
    for (text, want) in SURE {
        let f = find(&c, brand_for(want), text);
        if picked(&f).as_deref() != Some(want) || f.how != Some("name") || !f.candidates.is_empty()
        {
            wrong.push(format!(
                "{text:?}: 바람 {want:?}, 나옴 {:?} how={:?} 후보={:?}",
                picked(&f),
                f.how,
                cands(&f)
            ));
        }
    }
    assert!(wrong.is_empty(), "{}개\n{}", wrong.len(), wrong.join("\n"));
    // 자모가 나뉜 한글로 와도 같아요(맥 · 아이폰에서 복사한 글)
    let nfd = "아이폰 17 프로 256 실버"
        .chars()
        .map(|ch| match u32::from(ch) {
            code @ 0xAC00..=0xD7A3 => {
                let k = code - 0xAC00;
                let mut s: String = [0x1100 + k / 588, 0x1161 + k % 588 / 28]
                    .into_iter()
                    .filter_map(char::from_u32)
                    .collect();
                if k % 28 > 0 {
                    s.extend(char::from_u32(0x11A7 + k % 28));
                }
                s
            }
            _ => ch.to_string(),
        })
        .collect::<String>();
    assert_ne!(nfd, "아이폰 17 프로 256 실버");
    assert_eq!(
        picked(&find(&c, "apple", &nfd)).as_deref(),
        Some("UIP17PR-256 실버")
    );
}

/// 헷갈리는 글: 저절로 고르면 안 돼요. 셋째 칸은 맨 앞에 나와야 하는 후보(정해 두지 않은 것은 빈 글).
const ASK: &[(&str, &str, &str)] = &[
    // 용량이 없어요(그 이름에 용량이 하나뿐이어도)
    ("apple", "아이폰 17 프로 딥블루", "UIP17PR-256 딥 블루"),
    ("apple", "UIP17PR 실버", ""),
    ("apple", "17e 핑크", "UIP17E-256 핑크"),
    ("samsung", "SM-S948N 블랙", ""),
    ("samsung", "SM-S942NZKEKOO", ""),
    ("samsung", "SM-F776NZWA 크림", "SM-F776N_256G 크림"),
    // 색이 없어요
    ("apple", "UIP17PR-256", ""),
    ("apple", "아이폰 17 프로 1T", "UIP17PR-1T 실버"),
    ("samsung", "갤럭시 S26 256G", ""),
    // 색이 둘 · 여러 색에 든 낱말
    ("apple", "UIP17PR-256 실버 딥블루", ""),
    ("apple", "UIP17PR-256 실버/오렌지", ""),
    ("apple", "아이폰 16 프로 128 티타늄", ""),
    // 용량이 둘
    ("apple", "아이폰 17 프로 256 512 실버", ""),
    // 표에 없는 색 · 용량 · 세대 · 갈래
    ("apple", "UIP17PR-256 새벽빛", ""),
    ("apple", "아이폰 17 프로 128 실버", ""),
    ("apple", "아이폰 18 프로 256 실버", ""),
    ("apple", "아이폰 17 플러스 256 블랙", ""),
    ("apple", "아이폰 17 맥스 256 실버", "UIP17PM-256 실버"),
    (
        "apple",
        "아이폰 17 에어 256 스카이블루",
        "UIPA-256 스카이 블루",
    ),
    ("samsung", "S26 엣지 256 블랙", ""),
    ("samsung", "S27 256 블랙", ""),
    ("samsung", "S26 256 울트라마린", ""),
    ("samsung", "플립 256 핑크", "SM-F776N_256G 핑크"),
    ("samsung", "플립9 256 핑크", ""),
    ("samsung", "플립8 울트라 256 그라파이트", ""),
    ("samsung", "폴드8 플립8 256 그라파이트", ""),
    ("samsung", "Z8 256 크림", ""),
    // 하나로 못 정하는 줄임말
    ("apple", "17P 256 실버", "UIP17PR-256 실버"),
    ("apple", "16P 128 블랙", ""),
    ("apple", "17 P256 실버", "UIP17PR-256 실버"),
    ("samsung", "S26U 256 블랙", "SM-S948N_256G 블랙"),
    // 비슷한 코드: 코드 뒤에 글자가 더 이어지거나 앞 글자가 달라요
    ("apple", "UIP17PRX-256 실버", ""),
    ("apple", "UIP17P-256 실버", ""),
    ("apple", "AIP17PR-256 실버", "UIP17PR-256 실버"),
    ("apple", "UIP17PR-256-NP 실버", "UIP17PR-256 실버"),
    ("samsung", "SM-S942K_256G 블랙", ""),
    ("samsung", "SMS942EV", ""),
    ("samsung", "SM-S9421 256 블랙", ""),
    // 이름의 A17과 코드의 A175는 다른 글이에요
    ("samsung", "A175 128 블랙", "SM-A175N_128G 블랙"),
    ("samsung", "A177 128 블랙", ""),
    ("samsung", "A1 128 블랙", ""),
    // 글 안에서 말이 서로 달라요
    ("apple", "UIP17-256 아이폰 17 프로 256G 실버", ""),
    ("apple", "UIP17PR-256 아이폰 17 256G 실버", ""),
    ("apple", "UIP17PR-256 UIP17-256 실버", ""),
    ("apple", "UIP17PR-256 512GB 실버", ""),
    ("samsung", "SM-S942N 256 S26 울트라 블랙", ""),
    ("samsung", "아이폰 SM-S942N 256 블랙", ""),
    ("apple", "갤럭시 17 프로 256 실버", ""),
    // 모르는 말이 섞였어요
    ("apple", "아이폰 17 프로 256 리퍼 실버", "UIP17PR-256 실버"),
    ("apple", "아이폰 17 프로 A급 256 실버", "UIP17PR-256 실버"),
    (
        "samsung",
        "갤럭시 S26 울트라 12GB 256GB 블랙",
        "SM-S948N_256G 블랙",
    ),
    // 램 · 대수처럼 세대가 아닌 숫자가 더 있어도 맞는 모델은 후보로 줘요
    (
        "samsung",
        "갤럭시 S26 울트라 12/256 블랙",
        "SM-S948N_256G 블랙",
    ),
    ("samsung", "S26 12+256 블랙", "SM-S942N_256G 블랙"),
    ("apple", "아이폰 17 프로 256 실버 2", "UIP17PR-256 실버"),
    ("apple", "아이폰 17 프로 2026 256 실버", "UIP17PR-256 실버"),
    // 통신 방식은 한쪽에만 적기도 해요(A32 LTE와 A32 5G처럼 다른 모델일 때도 있어 저절로는 아니에요)
    ("samsung", "A17 LTE 128 블랙", "SM-A175N_128G 블랙"),
    ("samsung", "갤럭시 A17 5G 128 블랙", "SM-A175N_128G 블랙"),
    ("samsung", "플립8 5G 256 크림", "SM-F776N_256G 크림"),
    // 갤럭시 번호인데 숫자만 적은 이름(A17일 수도 있어요)
    ("samsung", "17 256 블랙", ""),
    // 다른 물건
    ("apple", "아이패드 미니 7 128 블랙", ""),
    ("samsung", "버즈3 프로 화이트", ""),
    ("samsung", "갤럭시 탭 S10 256 그레이", ""),
    // 모델 말이 없어요
    ("apple", "실버", ""),
    ("apple", "256", ""),
    ("apple", "실버 256", ""),
    ("apple", "안녕하세요", ""),
    ("apple", "아이폰 실버", ""),
    ("samsung", "갤럭시 256 블랙", ""),
    ("apple", "특가 실버", ""),
    ("apple", "( )", ""),
];

#[test]
fn a_doubtful_name_is_never_picked_alone() {
    asks_all(&table(PHONES), ASK);
}

fn asks_all(c: &Connection, texts: &[(&str, &str, &str)]) {
    let mut wrong = Vec::new();
    for (brand, text, first) in texts {
        let f = find(c, brand, text);
        if f.model.is_some() || f.how.is_some() {
            wrong.push(format!("{text:?}: 골라 버림 {:?}", picked(&f)));
        }
        let list = cands(&f);
        if !first.is_empty() && list.first().map(String::as_str) != Some(*first) {
            wrong.push(format!("{text:?}: 첫 후보 바람 {first:?}, 나옴 {list:?}"));
        }
        if list.len() > CANDIDATES_MAX {
            wrong.push(format!("{text:?}: 후보가 {}개", list.len()));
        }
    }
    assert!(wrong.is_empty(), "{}개\n{}", wrong.len(), wrong.join("\n"));
}

/// 부르는 이름이 같은 두 폰(LTE와 5G) 가운데 하나인지. 코드뿐인 표에서는 이름만으로 어느 쪽인지 몰라요.
fn lte_or_5g(want: &str) -> bool {
    want.starts_with("SM-A165N") || want.starts_with("SM-A175N")
}

/// 코드뿐인 표에서 이름으로 적은 글을 물어야 하는지: LTE · 5G를 말하지 않은 A16 · A17, 이름 표에 없는 버즈.
fn asks_by_name(want: &str, text: &str) -> bool {
    let code = text.to_uppercase().replace([' ', '-', '_'], "");
    let named = !["A165", "A175", "R530"].iter().any(|c| code.contains(c));
    named && (lte_or_5g(want) || want.starts_with("SM-R530N"))
}

/// 재고의 갤럭시는 거의 코드뿐이에요. 앞의 두 표(저절로 · 물음)를 그 표로도 그대로 돌려요.
#[test]
fn code_only_rows_are_found_by_their_called_names() {
    let c = code_only();
    let mut wrong = Vec::new();
    for (text, want) in SURE {
        let f = find(&c, brand_for(want), text);
        let sure = !asks_by_name(want, text);
        let right = (sure.then(|| (*want).to_string()), sure.then_some("name"));
        if what(&f) != right {
            wrong.push(format!(
                "{text:?}: 바람 {right:?}, 나옴 {:?} 후보={:?}",
                what(&f),
                cands(&f)
            ));
        }
        if !sure && lte_or_5g(want) && cands(&f)[0] != *want {
            wrong.push(format!("{text:?}: 첫 후보 {:?}", cands(&f)));
        }
    }
    assert!(wrong.is_empty(), "{}개\n{}", wrong.len(), wrong.join("\n"));
    // 하나만 달라요: A175는 LTE 폰이라, LTE라고 적으면 그 폰이에요
    let lte = "A17 LTE 128 블랙";
    let ask: Vec<_> = ASK.iter().filter(|a| a.1 != lte).copied().collect();
    assert_eq!(ask.len() + 1, ASK.len());
    asks_all(&c, &ask);
    let a17 = Some("SM-A175N_128G 블랙".to_string());
    assert_eq!(what(&find(&c, "samsung", lte)), (a17, Some("name")));
}

/// 한 이름이 LTE 폰과 5G 폰을 같이 가리켜요(`A17` = A175 · A176 버디5). 글이 LTE · 5G · 버디를 말할 때만 저절로예요. 둘 가운데 하나만
/// 표에 있어도요: 없는 쪽이 처음 들어온 것일 수 있어요.
#[test]
fn one_name_of_an_lte_and_a_5g_phone_asks_which() {
    let colours = &["블랙", "그레이"];
    for (name, buddy, lte, five) in [
        ("A15", "버디3", "SM-A155N_128G", "SM-A156L_128G"),
        ("A16", "버디4", "SM-A165N_128G", "SM-A166L_128G"),
        ("A17", "버디5", "SM-A175N_128G", "SM-A176L_128G"),
    ] {
        let row = |code: &'static str| -> Phone { (code, None, None, colours) };
        for codes in [&[lte][..], &[five], &[lte, five]] {
            let rows: Vec<Phone> = codes.iter().map(|code| row(code)).collect();
            let c = table(&rows);
            let has = |code: &str| {
                let one = codes.contains(&code);
                one.then(|| format!("{code} 블랙"))
            };
            for (text, want) in [
                (format!("{name} 128 블랙"), None),
                (format!("갤럭시 {name} 128G 블랙"), None),
                (format!("{name} LTE 128 블랙"), has(lte)),
                (format!("{name} 128 블랙 LTE"), has(lte)),
                (format!("{name} 5G 128 블랙"), has(five)),
                // 붙여 쓰면 코드 A175와 글자가 같아요
                (format!("갤럭시 {name}5G 128G 블랙"), None),
                (format!("{buddy} 128 블랙"), has(five)),
                (format!("갤럭시 {buddy} 5G 128 블랙"), has(five)),
                ("버디 128 블랙".to_string(), None),
                (format!("{name} LTE 5G 128 블랙"), None),
            ] {
                let f = find(&c, "samsung", &text);
                assert_eq!(picked(&f), want, "{text:?} {codes:?}");
                assert_eq!(f.how, want.map(|_| "name"), "{text:?}");
            }
            // 물을 때는 표에 있는 두 폰이 다 후보예요
            let mut list = cands(&find(&c, "samsung", &format!("{name} 128 블랙")));
            list.sort();
            let all: Vec<String> = codes.iter().map(|code| format!("{code} 블랙")).collect();
            assert_eq!(list, all, "{name}");
        }
        // 이름만 적은 글은 어느 쪽으로도 배우지 않고, 통신 방식을 적은 글은 다른 쪽 폰으로 배우지 않아요
        let c = table(&[row(lte), row(five)]);
        let (lte, five) = (format!("{lte} 블랙"), format!("{five} 블랙"));
        for (text, one, learned) in [
            (format!("{name} 128 블랙"), &lte, false),
            (format!("{name} 128 블랙"), &five, false),
            (format!("{name} LTE 128 블랙 1"), &lte, true),
            (format!("{name} LTE 128 블랙 1"), &five, false),
            (format!("{name} 5G 128 블랙 1"), &five, true),
            (format!("{name} 5G 128 블랙 1"), &lte, false),
            (format!("{buddy} 128 블랙 1"), &five, true),
        ] {
            assert_eq!(learns(&c, "samsung", &text, one), learned, "{text:?} {one}");
        }
    }
}

/// LTE인지 5G인지 말하지 않은 글은 한 번 골라도 그 폰의 것이에요. 같은 글로 온 폰이 있어도, 예전에 기억한 글이어도 어느 거래처에서나 또
/// 물어요: 두 폰은 값이 달라요. 물을 때는 그 거래처가 늘 넣던 쪽이 맨 앞이에요.
#[test]
fn a_text_that_names_both_phones_is_asked_every_time() {
    let colours = &["블랙", "그레이"];
    let c = table(&[
        ("SM-A175N_128G", None, None, colours),
        ("SM-A175N_128G-NEW", None, None, colours),
        ("SM-A176L_128G", None, None, colours),
    ]);
    let (lte, new, five) = ("SM-A175N_128G 블랙", "SM-A175N_128G-NEW 블랙", "SM-A176L_128G 블랙");
    let text = "A17 128 블랙";
    let key = key_of(text).unwrap();
    let hit = |want: &str| models::by_id(&c, id_of(&c, want)).unwrap().unwrap();
    for want in [lte, new, five] {
        assert!(!keeps(text, &hit(want)), "{want}: 사람이 시켜도 기억하지 않아요");
    }
    for from in [1, 2] {
        let set = format!("name_text = '{text}', name_key = '{key}', confirmed_at = 1000");
        came_from(&c, from, lte, &set);
        put_text(&c, &key, text, id_of(&c, lte)).ok();
        for supplier in [Some(1), Some(2), Some(9), None] {
            let ask = Ask {
                supplier,
                ..named("samsung", text)
            };
            let f = look(&c, &ask);
            assert_eq!((what(&f), f.by_supplier), ((None, None), true), "{supplier:?} {f:?}");
        }
    }
    stocked(&c, 3, "SM-A175N_128G 그레이", 2);
    stocked(&c, 4, five, 1);
    stocked(&c, 5, new, 1);
    for (supplier, want) in [(3, lte), (4, five), (5, new)] {
        for text in [text, "갤럭시 A17 128G 블랙", "A17 128 블랙 2"] {
            let f = ask_from(&c, supplier, "samsung", text);
            assert_eq!((what(&f), cands(&f)[0].as_str()), ((None, None), want), "{text:?}");
        }
        // 글이 말하면 거래처와 상관없이 그 폰이에요
        let f = ask_from(&c, supplier, "samsung", "A17 5G 128 블랙");
        assert_eq!(what(&f), by(five, "name"), "{supplier}");
    }
}

/// 통신 방식까지 적은 글은 다른 쪽 폰이 아니에요: 적은 쪽 폰에 없는 색이면 그 폰의 새 색이고, 다른 쪽 폰의 바코드가 오면 물어요.
#[test]
fn a_written_network_is_never_the_other_phone() {
    let c = table(&[
        ("SM-A175N_128G", None, None, &["블랙", "실버"]),
        ("SM-A176L_128G", None, None, &["블랙", "그레이"]),
    ]);
    let gtin = "8806097679431";
    for (text, mine, theirs) in [
        ("A17 5G 128 실버", "SM-A176L_128G", "SM-A175N_128G 실버"),
        ("A17 LTE 128 그레이", "SM-A175N_128G", "SM-A176L_128G 그레이"),
    ] {
        let f = find(&c, "samsung", text);
        let new = f.suggest.as_ref().map(|new| new.model_name.as_str());
        assert_eq!((what(&f), new), ((None, None), Some(mine)), "{text:?} {f:?}");
        assert!(cands(&f)[0].starts_with(mine), "{text:?} {:?}", cands(&f));
        bind(&c, gtin, theirs);
        let ask = Ask {
            brand: "samsung",
            ..with_gtin(gtin, Some(text))
        };
        let f = look(&c, &ask);
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(cands(&f)[0], theirs, "{text:?}");
    }
    // 적은 쪽 폰은 꼬리 붙은 이름뿐이에요. 다른 쪽 폰의 새 색으로 만들자고 하면 안 돼요
    let c = table(&[
        ("SM-A175N_128G", None, None, &["블랙"]),
        ("SM-A176L_128G-NEW", None, None, &["블랙"]),
    ]);
    let f = find(&c, "samsung", "A17 5G 128 실버");
    assert_eq!((what(&f), f.suggest), ((None, None), None));
}

/// 표가 A175를 `갤럭시 A17`이라고 불러도, 코드뿐인 A176(A17 5G)이 같이 있으면 `A17`은 어느 폰인지 몰라요.
#[test]
fn a_written_name_does_not_hide_the_5g_phone_of_the_same_name() {
    let c = table(&[
        ("SM-A175N_128G", Some("갤럭시 A17 128G"), None, &["블랙"]),
        ("SM-A176L_128G", None, None, &["블랙"]),
    ]);
    let (lte, five) = ("SM-A175N_128G 블랙", "SM-A176L_128G 블랙");
    for (text, want) in [
        ("A17 128 블랙", None),
        ("A17 5G 128 블랙", Some(five)),
        ("버디5 128 블랙", Some(five)),
        ("SM-A175N 128 블랙", Some(lte)),
    ] {
        let f = find(&c, "samsung", text);
        assert_eq!(picked(&f).as_deref(), want, "{text:?}");
    }
    assert_eq!(cands(&find(&c, "samsung", "A17 128 블랙")), [lte, five]);
}

/// 5G뿐인 기종(A25 · A35 · A36 · A37)은 5G를 안 적어도 그 폰이에요. LTE라고 적었으면 물어요.
#[test]
fn a_5g_only_phone_does_not_need_5g_in_the_text() {
    for (name, code, pet) in [
        ("A25", "SM-A256N_128G", None),
        ("A35", "SM-A356N_128G", None),
        ("A36", "SM-A366N_128G", None),
        ("A37", "SM-A376N_128G", None),
        ("A36", "SM-A366N_128G", Some("갤럭시 A36 5G 128G")),
        ("A36", "SM-A366N_128G", Some("갤럭시 A36 128G")),
    ] {
        let c = table(&[(code, pet, None, &["블랙"])]);
        let one = Some(format!("{code} 블랙"));
        for (text, want) in [
            (format!("{name} 128 블랙"), one.clone()),
            (format!("{name} 5G 128 블랙"), one.clone()),
            (format!("갤럭시 {name} 128G 블랙"), one.clone()),
            (format!("{name} LTE 128 블랙"), None),
            (format!("{name} 128 화이트"), None),
            (format!("{name} 블랙"), None),
            (format!("{name} 128"), None),
        ] {
            assert_eq!(picked(&find(&c, "samsung", &text)), want, "{text:?} {pet:?}");
        }
        // 없는 폰을 새로 만들자고 하지 않고 그 폰을 물어요
        let f = find(&c, "samsung", &format!("{name} LTE 128 블랙"));
        assert_eq!((cands(&f), f.suggest), (vec![format!("{code} 블랙")], None), "{pet:?}");
    }
    // 이름 표에 없는 코드는 이름을 몰라요. 버디5를 A17이라고만 적은 표는 어느 폰인지 몰라요
    let c = table(&[
        ("SM-A186N_128G", None, None, &["블랙"]),
        ("SM-A176L_128G", Some("갤럭시 A17 128G"), None, &["블랙"]),
    ]);
    for text in ["A18 128 블랙", "A18 5G 128 블랙", "A17 128 블랙"] {
        assert_eq!(picked(&find(&c, "samsung", text)), None, "{text:?}");
    }
    let named = |pet: &'static str, text: &str| {
        let c = table(&[("SM-A176L_128G", Some(pet), None, &["블랙"])]);
        picked(&find(&c, "samsung", text)).is_some()
    };
    for pet in ["갤럭시 A17 5G 128G", "갤럭시 버디5 128G"] {
        for text in ["A17 5G 128 블랙", "버디5 128 블랙"] {
            assert!(named(pet, text), "{pet} {text:?}");
        }
        assert!(!named(pet, "A17 128 블랙"), "{pet}");
    }
}

/// 그 모델을 적는 여러 모양. 코드와 이름 모두 용량과 색까지 다 적은 글이에요.
fn ways(name: &str, pet: &str, colour: &str) -> Vec<String> {
    let head = name.split('(').next().unwrap_or_default().trim();
    let glued = |s: &str| s.replace([' ', '-', '_'], "");
    let mut out = vec![
        format!("{head} {colour}"),
        format!("{} {}", glued(head), glued(colour)),
        format!("{} {colour}", head.replace(['-', '_'], " ")),
        format!("{}{}", glued(head).to_lowercase(), glued(colour)),
        format!("{name} {colour}"),
        format!("{pet} {colour}"),
        format!("{}{}", glued(pet), glued(colour)),
        format!("{colour} {pet}"),
        format!("{} {colour}", pet.to_lowercase()),
    ];
    for (ko, en) in [
        ("아이폰", "iPhone"),
        ("갤럭시", "Galaxy"),
        ("프로", "Pro"),
        ("맥스", "Max"),
        ("울트라", "Ultra"),
        ("플러스", "Plus"),
        ("폴드", "Fold"),
        ("플립", "Flip"),
        ("에어", "Air"),
        ("버즈", "Buds"),
    ] {
        if pet.contains(ko) {
            out.push(format!("{} {colour}", pet.replace(ko, en)));
            out.push(format!("{} {colour}", pet.replace(ko, &en.to_uppercase())));
        }
    }
    out.push(format!(
        "{} {colour}",
        pet.replace("아이폰 ", "").replace("갤럭시 ", "")
    ));
    out
}

/// 모든 모델을 여러 모양으로 적어 보면 늘 그 모델이고, 그 모델이나 그 색이 표에 없을 때 **다른 모델을 고르는 일은 없어요**.
#[test]
fn every_model_is_found_and_never_replaced_by_its_neighbour() {
    finds_every_model(&table(PHONES), |_, _| false);
}

#[test]
fn every_model_is_found_in_a_code_only_table() {
    finds_every_model(&code_only(), asks_by_name);
}

/// `asks`는 모델과 글을 보고 물어야 하는 글인지예요.
fn finds_every_model(c: &Connection, asks: fn(&str, &str) -> bool) {
    let mut all = Finder::new(T0);
    let mut wrong = Vec::new();
    let mut tried = 0;
    let gone = |table: &str, id: i64, deleted: i64| {
        let sql = format!("UPDATE {table}s SET deleted = ?2 WHERE {table}_id = ?1");
        assert_eq!(c.execute(&sql, params![id, deleted]).unwrap(), 1);
    };
    for (i, (name, pet, _, colours)) in PHONES.iter().enumerate() {
        let name_id = i as i64 + 1;
        let brand = brand_for(name);
        let head = name.split('(').next().unwrap().trim();
        for colour in *colours {
            let want = format!("{head} {colour}");
            let texts = ways(name, pet.unwrap(), colour);
            for text in &texts {
                tried += 1;
                let f = find_with(&mut all, c, brand, text);
                let right = (!asks(&want, text)).then_some(&want);
                if picked(&f).as_ref() != right {
                    wrong.push(format!("{text:?}: 바람 {right:?}, 나옴 {:?}", picked(&f)));
                }
            }
            // 그 모델명이 통째로 없을 때와 그 색만 없을 때
            let model_id = c
                .query_row(
                    "SELECT model_id FROM models WHERE model_name_id = ?1 AND colour = ?2",
                    params![name_id, colour],
                    |r| r.get(0),
                )
                .unwrap();
            for (table, id) in [("model_name", name_id), ("model", model_id)] {
                gone(table, id, 1);
                let mut fresh = Finder::new(T0);
                for text in &texts {
                    let f = find_with(&mut fresh, c, brand, text);
                    if f.model.is_some() {
                        wrong.push(format!("{text:?}({table} 없음): {:?}", picked(&f)));
                    }
                }
                gone(table, id, 0);
            }
        }
    }
    assert!(tried > 700, "{tried}");
    assert!(
        wrong.is_empty(),
        "{}/{tried}\n{}",
        wrong.len(),
        wrong[..wrong.len().min(60)].join("\n")
    );
}

/// 늘 같은 차례로 나오는 무작위 수(xorshift).
struct Dice(u64);

impl Dice {
    fn roll(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n as u64) as usize
    }

    fn pick<'a>(&mut self, list: &[&'a str]) -> &'a str {
        list[self.roll(list.len())]
    }
}

/// (만든 곳, 이름 토막들의 여러 말, 표의 괄호 앞 코드). 코드가 빈 것은 표에 없는 모델이에요.
type Kind = (
    &'static str,
    &'static [&'static [&'static str]],
    &'static str,
);

const PRO: &[&str] = &["프로", "Pro", "PRO", "pro"];
const MAX: &[&str] = &["맥스", "Max", "MAX", "max"];
const PLUS: &[&str] = &["플러스", "Plus", "PLUS", "+"];
const ULTRA: &[&str] = &["울트라", "Ultra", "ULTRA"];
const FLIP: &[&str] = &["Z플립", "플립", "Z Flip", "Flip", "Z 플립"];
const FOLD: &[&str] = &["Z폴드", "폴드", "Z Fold", "FOLD", "Z 폴드"];

const KINDS: &[Kind] = &[
    ("아이폰", &[&["17"]], "UIP17"),
    ("아이폰", &[&["17"], &["e", "E"]], "UIP17E"),
    ("아이폰", &[&["17"], PRO], "UIP17PR"),
    ("아이폰", &[&["17"], PRO, MAX], "UIP17PM"),
    (
        "아이폰",
        &[&["17"], &["프맥", "PM", "프로맥스", "ProMax"]],
        "UIP17PM",
    ),
    ("아이폰", &[&["에어", "Air", "AIR"]], "UIPA"),
    ("아이폰", &[&["16"]], "UIP16"),
    ("아이폰", &[&["16"], PLUS], "UIP16PL"),
    ("아이폰", &[&["16"], PRO], "UIP16PR"),
    ("갤럭시", &[&["S26", "s26", "S 26"]], "SM-S942N"),
    ("갤럭시", &[&["S26", "s26"], PLUS], "SM-S947N"),
    ("갤럭시", &[&["S26", "S 26"], ULTRA], "SM-S948N"),
    ("갤럭시", &[&["S26"], &["FE", "fe"]], "SM-S741N"),
    ("갤럭시", &[FLIP, &["8"]], "SM-F776N"),
    ("갤럭시", &[FOLD, &["8"]], "SM-F971N"),
    ("갤럭시", &[FOLD, &["8"], ULTRA], "SM-F976N"),
    ("갤럭시", &[&["A16", "a16", "A 16"]], "SM-A165N"),
    ("갤럭시", &[&["A17", "a17", "A 17"]], "SM-A175N"),
    // 표에 없는 것들
    ("아이폰", &[&["18"]], ""),
    ("아이폰", &[&["18"], PRO], ""),
    ("아이폰", &[&["17"], PLUS], ""),
    ("아이폰", &[&["17"], &["미니", "mini"]], ""),
    ("아이폰", &[&["16"], &["e", "E"]], ""),
    ("아이폰", &[&["16"], PRO, MAX], ""),
    ("아이폰", &[&["SE"], &["3"]], ""),
    ("갤럭시", &[&["S25"], ULTRA], ""),
    ("갤럭시", &[&["S26"], &["엣지", "Edge"]], ""),
    ("갤럭시", &[&["S2"]], ""),
    ("갤럭시", &[FLIP, &["7"]], ""),
    ("갤럭시", &[FLIP, &["8"], &["FE"]], ""),
    ("갤럭시", &[FLIP, &["8"], ULTRA], ""),
    ("갤럭시", &[FOLD, &["9"]], ""),
    ("갤럭시", &[&["A1"]], ""),
    ("갤럭시", &[&["A36"]], ""),
    ("갤럭시", &[&["탭", "Tab"], &["S26"]], ""),
    ("갤럭시", &[&["버즈", "Buds"], &["3"], PRO], ""),
];

/// 색 글 → 표의 색(그 줄의 색 가운데 똑같거나, 그 낱말들이 하나에만 들었거나). 다른 색의 말이 더 든 색(골드 · 핑크 골드)은
/// 물어야 해요.
fn colour_in(colours: &[&str], said: &[&str]) -> Option<String> {
    let same = |a: &str| match a {
        "그래파이트" => "그라파이트".to_string(),
        "섀도우" => "쉐도우".to_string(),
        a => a.to_string(),
    };
    let said: Vec<String> = said.iter().map(|w| same(w)).collect();
    let words = |c: &str| c.split(' ').map(str::to_string).collect::<Vec<_>>();
    let mut said_sorted = said.clone();
    said_sorted.sort();
    for c in colours {
        let mut w = words(c);
        w.sort();
        if w == said_sorted {
            return Some((*c).to_string());
        }
    }
    let part: Vec<&&str> = colours
        .iter()
        .filter(|c| said.iter().all(|w| words(c).contains(w)))
        .collect();
    let vague = |w: &String| ["티타늄", "라이트", "딥", "쉐도우"].contains(&w.as_str());
    let other = |c: &str| {
        let mut more = words(c).into_iter().filter(|w| !said.contains(w));
        more.any(|w| ["핑크", "골드", "블루", "블랙", "화이트", "실버"].contains(&w.as_str()))
    };
    (part.len() == 1 && !said.iter().all(vague) && !other(part[0])).then(|| (*part[0]).to_string())
}

/// 무작위로 지은 글 6,000개: 표에 없는 모델 · 용량 · 색이 섞여 있어요. 고른 것은 늘 맞아야 하고, 다 적은 글은 거의 다 찾아야 해요.
/// 사람이 맞는 모델을 고르면 글과 어긋난다고 하지 않아야 해요(그래야 기억해요). 펫네임이 없는 표에서도요.
#[test]
fn random_texts_never_pick_a_wrong_model() {
    let c = table(PHONES);
    let mut f = Finder::new(T0);
    let bare = code_only();
    let mut f_bare = Finder::new(T0);
    let (mut told, mut others, mut kept) = (0, 0, 0);
    let mut dice = Dice(20_261_222);
    let caps: [(&str, &[&str]); 5] = [
        (
            "128",
            &["128", "128G", "128GB", "128gb", "128기가", "128 기가"],
        ),
        (
            "256",
            &["256", "256G", "256GB", "256g", "256기가", "256 GB"],
        ),
        ("512", &["512", "512G", "512GB", "512기가"]),
        ("1T", &["1T", "1TB", "1테라", "1024", "1024GB", "1 TB"]),
        ("", &[""]),
    ];
    let colours: &[&[&str]] = &[
        &["실버"],
        &["딥", "블루"],
        &["코스믹", "오렌지"],
        &["오렌지"],
        &["블랙"],
        &["화이트"],
        &["미스트", "블루"],
        &["스카이", "블루"],
        &["라이트", "블루"],
        &["라이트", "그린"],
        &["블루"],
        &["핑크"],
        &["핑크", "골드"],
        &["골드"],
        &["코발트", "바이올렛"],
        &["바이올렛"],
        &["그래파이트"],
        &["크림"],
        &["민트"],
        &["티타늄"],
        &["블랙", "티타늄"],
        &["데저트", "티타늄"],
        &["네이비"],
        &["울트라마린"],
        &["그레이"],
        &[],
    ];
    let english = |w: &str| {
        match w {
            "실버" => "Silver",
            "딥" => "Deep",
            "블루" => "Blue",
            "오렌지" => "Orange",
            "블랙" => "BLACK",
            "화이트" => "white",
            "라이트" => "Light",
            "그린" => "Green",
            "핑크" => "Pink",
            "골드" => "GOLD",
            "스카이" => "Sky",
            _ => "",
        }
        .to_string()
    };
    let (mut asked, mut full, mut wrong) = (0, 0, Vec::new());
    let mut bare_asked = 0;
    for i in 0..6000 {
        let (maker, parts, code) = KINDS[dice.roll(KINDS.len())];
        let (cap, cap_words) = caps[[0, 1, 1, 1, 2, 2, 3, 4][dice.roll(8)]];
        let mut said: Vec<&str> = colours[dice.roll(colours.len())].to_vec();
        // 절반은 그 모델에 있는 색으로 지어요
        let own: Vec<&Phone> = PHONES
            .iter()
            .filter(|p| {
                p.0.split(['-', '_']).collect::<String>().starts_with(&{
                    let glued: String = code.split('-').collect();
                    format!("{glued}{}", if code.starts_with("SM") { "" } else { cap })
                })
            })
            .filter(|_| !code.is_empty())
            .collect();
        if i % 2 == 0 && !own.is_empty() {
            let row = own[dice.roll(own.len())];
            said = row.3[dice.roll(row.3.len())].split(' ').collect();
        }
        let said = said.as_slice();
        // 글 짓기
        let glue = dice.pick(&["", "", " ", " ", " ", "-", "_"]);
        let mut name = parts
            .iter()
            .map(|words| dice.pick(words).to_string())
            .collect::<Vec<_>>()
            .join(glue);
        match (maker, dice.roll(4)) {
            ("아이폰", 0) => name = format!("iPhone{glue}{name}"),
            ("아이폰", 1) => name = format!("아이폰{glue}{name}"),
            ("갤럭시", 0) => name = format!("Galaxy {name}"),
            ("갤럭시", 1) => name = format!("갤럭시{glue}{name}"),
            _ => {}
        }
        let mut colour: Vec<String> = said.iter().map(|w| (*w).to_string()).collect();
        if dice.roll(3) == 0 && said.iter().all(|w| !english(w).is_empty()) {
            colour = said.iter().map(|w| english(w)).collect();
        }
        let colour = colour.join(dice.pick(&["", " "]));
        let mut out = vec![name, dice.pick(cap_words).to_string()];
        out.insert([0, 1, 2, 2, 2][dice.roll(5)], colour);
        if dice.roll(6) == 0 {
            out.push(dice.pick(&["정품", "새상품", "미개봉"]).to_string());
        }
        out.retain(|w| !w.is_empty());
        let text = out.join(dice.pick(&["", " ", " ", " ", "  ", " / ", "_"]));
        // 맞는 답
        let row = PHONES.iter().find(|p| {
            let head = p.0.split('(').next().unwrap().trim().replace('_', "-");
            let want = format!("{code}-{cap}");
            !code.is_empty() && !cap.is_empty() && (head == want || head == format!("{want}G"))
        });
        let want = row.and_then(|row| {
            let head = row.0.split('(').next().unwrap().trim();
            (!said.is_empty())
                .then(|| colour_in(row.3, said))
                .flatten()
                .map(|c| format!("{head} {c}"))
        });
        let brand = if maker == "아이폰" {
            "apple"
        } else {
            "samsung"
        };
        let got = picked(&find_with(&mut f, &c, brand, &text));
        if let Some(want) = &want {
            let right = id_of(&c, want);
            let next = right % 90 + 1;
            for (table, f) in [(&c, &mut f), (&bare, &mut f_bare)] {
                if f.fights(table, brand, &text, right).unwrap() {
                    wrong.push(format!("{text:?}: {want:?}을 골랐는데 어긋난대요"));
                }
                let hit = models::by_id(table, right).unwrap().unwrap();
                kept += usize::from(pins(&text, &hit));
                told += 1;
                others += usize::from(f.fights(table, brand, &text, next).unwrap());
            }
        }
        // 코드뿐인 표에서는 LTE인지 5G인지 말하지 않은 A16 · A17만 물어요
        let sure = want.clone().filter(|want| !lte_or_5g(want));
        let bare_got = picked(&find_with(&mut f_bare, &bare, brand, &text));
        if bare_got.is_some() && bare_got != sure {
            wrong.push(format!(
                "{text:?}: 코드뿐인 표에서 바람 {sure:?}, 나옴 {bare_got:?}"
            ));
        }
        if want.is_some() {
            full += 1;
            asked += usize::from(got.is_none());
            bare_asked += usize::from(bare_got != sure);
        }
        if got.is_some() && got != want {
            wrong.push(format!("{text:?}: 바람 {want:?}, 나옴 {got:?}"));
        } else if got != want {
            println!("물음: {text:?} (바람 {want:?})");
        }
    }
    assert!(
        wrong.is_empty(),
        "틀린 것 {}개\n{}",
        wrong.len(),
        wrong[..wrong.len().min(40)].join("\n")
    );
    assert!(full > 600, "{full}");
    assert!(asked * 20 < full, "물은 것 {asked} / {full}");
    assert!(bare_asked * 20 < full, "코드뿐인 표 {bare_asked} / {full}");
    println!("다른 모델이면 어긋난다고 함 {others} / {told}, 기억할 만함 {kept}");
    assert!(kept * 100 >= told * 99, "기억할 만한 것 {kept} / {told}");
}

#[test]
fn a_new_colour_is_suggested_with_the_model_name() {
    let c = table(PHONES);
    let suggest = |brand: &str, text: &str| {
        find(&c, brand, text)
            .suggest
            .map(|s| (s.model_name, s.colour))
    };
    let pro = "UIP17PR-256 (아이폰 17 프로 256G)".to_string();
    for (text, colour) in [
        ("UIP17PR-256 새벽빛", "새벽빛"),
        ("아이폰 17 프로 256 새벽빛", "새벽빛"),
        ("UIP17PR-256 네이비", "네이비"),
        ("UIP17PR-256 스페이스블랙", "스페이스 블랙"),
        ("UIP17PR-256 Space Black", "스페이스 블랙"),
        ("17프로 256 미스틱 실버", "미스틱 실버"),
    ] {
        assert_eq!(
            suggest("apple", text),
            Some((pro.clone(), colour.to_string())),
            "{text:?}"
        );
    }
    // 이름이 하나로 안 정해졌거나, 색이 없거나, 이미 있는 색 둘이면 권하지 않아요
    for text in [
        "아이폰 17 프로 새벽빛",
        "UIP17PR-256",
        "UIP17PR-256 실버 딥블루",
        "UIP17PR-256 NP2 실버",
        "아이폰 18 프로 256",
        "아이폰 18 프로 새벽빛",
        "새벽빛",
    ] {
        assert_eq!(suggest("apple", text), None, "{text:?}");
    }
    // 저절로 정해진 것에도 없어요
    assert_eq!(suggest("apple", "UIP17PR-256 실버"), None);
    // 색이 하나도 없는 모델명(모델 표에서 이름만 만든 것)
    c.execute(
        "INSERT INTO model_names(model_name) VALUES ('UIP18PR-256 (아이폰 18 프로 256G)')",
        [],
    )
    .unwrap();
    assert_eq!(
        suggest("apple", "UIP18PR-256 버건디"),
        Some((
            "UIP18PR-256 (아이폰 18 프로 256G)".to_string(),
            "버건디".to_string()
        ))
    );
}

/// 같은 폰이 앞 글자만 다른 두 이름으로 있으면 코드로 적었을 때만 저절로예요.
#[test]
fn twins_with_different_first_letters_ask_unless_the_code_is_written() {
    let mut rows = PHONES.to_vec();
    rows.push((
        "AIP17PR-256 (아이폰 17 프로 256G)",
        Some("아이폰 17 프로 256G"),
        Some("256GB"),
        &["실버", "딥 블루", "코스믹 오렌지"],
    ));
    let c = table(&rows);
    for (text, want) in [
        ("UIP17PR-256 실버", "UIP17PR-256 실버"),
        ("AIP17PR-256 실버", "AIP17PR-256 실버"),
        ("AIP17PR-256 (아이폰 17 프로 256G) 실버", "AIP17PR-256 실버"),
    ] {
        assert_eq!(
            picked(&find(&c, "apple", text)).as_deref(),
            Some(want),
            "{text:?}"
        );
    }
    for text in [
        "아이폰 17 프로 256 실버",
        "IP17PR-256 실버",
        "17프로 256 실버",
    ] {
        let f = find(&c, "apple", text);
        assert_eq!(picked(&f), None, "{text:?}");
        let mut two = cands(&f)[..2].to_vec();
        two.sort();
        assert_eq!(two, ["AIP17PR-256 실버", "UIP17PR-256 실버"], "{text:?}");
    }
}

/// 덧말이 붙은 모델명(`-NP` · 2026)은 글에도 그 덧말이 있어야 저절로예요.
#[test]
fn extra_words_in_the_table_must_be_in_the_text() {
    let extra: Phone = (
        "UIP17-256-NP",
        Some("아이폰 17 2026 256G"),
        Some("256GB"),
        &["블랙", "화이트"],
    );
    let mut both = PHONES.to_vec();
    both.push(extra);
    let c = table(&both);
    for (text, want) in [
        ("UIP17-256 블랙", "UIP17-256 블랙"),
        ("아이폰 17 256 블랙", "UIP17-256 블랙"),
        ("UIP17-256-NP 블랙", "UIP17-256-NP 블랙"),
        ("UIP17-256 NP 블랙", "UIP17-256-NP 블랙"),
        ("아이폰 17 2026 256G 블랙", "UIP17-256-NP 블랙"),
    ] {
        assert_eq!(
            picked(&find(&c, "apple", text)).as_deref(),
            Some(want),
            "{text:?}"
        );
    }
    let only = table(&[extra]);
    for text in ["UIP17-256 블랙", "아이폰 17 256 블랙"] {
        let f = find(&only, "apple", text);
        assert_eq!(picked(&f), None, "{text:?}");
        assert_eq!(cands(&f)[0], "UIP17-256-NP 블랙", "{text:?}");
    }
}

/// 펫네임이 없는 갤럭시 줄: 부르는 이름으로도 저절로예요. A17은 LTE인지 5G인지 몰라서, 맞는 코드를 후보 맨 앞에 줘요.
#[test]
fn galaxy_rows_without_a_pet_name_are_found_by_their_name() {
    let rows: Vec<Phone> = PHONES
        .iter()
        .filter(|p| p.0.starts_with("SM-"))
        .map(|p| (p.0, None, None, p.3))
        .collect();
    let c = table(&rows);
    for (text, want) in [
        ("S26 울트라 256 블랙", "SM-S948N_256G 블랙"),
        ("S26+ 256 블랙", "SM-S947N_256G 블랙"),
        ("S26 512 블랙", "SM-S942N_512G 블랙"),
        ("Z플립8 256 크림", "SM-F776N_256G 크림"),
    ] {
        let f = find(&c, "samsung", text);
        assert_eq!(picked(&f).as_deref(), Some(want), "{text:?}");
    }
    let f = find(&c, "samsung", "A17 128 그레이");
    assert_eq!(picked(&f), None);
    assert_eq!(cands(&f)[0], "SM-A175N_128G 그레이", "{:?}", cands(&f));
    for (text, want) in [
        ("SM-S948N_256G 블랙", Some("SM-S948N_256G 블랙")),
        // 코드가 적혀 있고 이름도 그 코드의 이름이에요
        (
            "갤럭시 S26 울트라 SM-S948N 256 블랙",
            Some("SM-S948N_256G 블랙"),
        ),
        ("갤럭시 S26+ SM-S948N 256 블랙", None),
    ] {
        assert_eq!(
            picked(&find(&c, "samsung", text)).as_deref(),
            want,
            "{text:?}"
        );
    }
}

/// 이름을 손으로 지은 모델 표(코드가 없거나 뜻을 모르는 말)도 글자 그대로면 맞아요.
#[test]
fn hand_made_names_match_by_their_own_words() {
    let c = table(&[
        ("아이폰 17 프로 256G", None, None, &["실버"]),
        ("키즈폰 무너", None, None, &["블루", "핑크"]),
        ("키즈폰", None, None, &["블루"]),
        ("LG 폴더2 X3", None, Some("32"), &["블랙"]),
        ("갤럭시 와이드9 128G", Some("와이드9"), None, &["실버"]),
        ("아이폰 XR 64G", None, None, &["블랙"]),
        ("아이폰 XS 64G", None, None, &["블랙"]),
        ("XX18-128-KR", None, None, &["블랙"]),
        ("UIP15-128", None, None, &["핑크"]),
        ("AIP16P-256", None, None, &["블랙"]),
        ("SM-S931N 256G", None, None, &["블랙"]),
        (
            "UIP15PR 256 (아이폰 15 프로 256G)",
            None,
            None,
            &["딥 블루"],
        ),
        ("IPHONE 14 PRO 128", None, None, &["딥 퍼플"]),
        ("UIP8PL-64", None, None, &["블랙"]),
        ("UIP8-64", None, None, &["블랙"]),
        ("REDMI NOTE 14 256", None, None, &["블랙"]),
        ("갤럭시 A32 LTE 64G", None, None, &["블랙"]),
        ("갤럭시 A32 5G 64G", None, None, &["블랙"]),
    ]);
    for (brand, text, want) in [
        (
            "apple",
            "아이폰 17 프로 256 실버",
            Some("아이폰 17 프로 256G 실버"),
        ),
        ("samsung", "키즈폰 무너 블루", Some("키즈폰 무너 블루")),
        ("samsung", "키즈폰 블루", Some("키즈폰 블루")),
        ("samsung", "키즈폰 뽀로로 블루", None),
        ("samsung", "LG 폴더2 X3 32G 블랙", Some("LG 폴더2 X3 블랙")),
        (
            "samsung",
            "와이드9 128 실버",
            Some("갤럭시 와이드9 128G 실버"),
        ),
        ("apple", "아이폰 XR 64 블랙", Some("아이폰 XR 64G 블랙")),
        ("apple", "아이폰 XS 64 블랙", Some("아이폰 XS 64G 블랙")),
        ("apple", "아이폰 64 블랙", None),
        ("samsung", "XX18-128-KR 블랙", Some("XX18-128-KR 블랙")),
        ("samsung", "XX18-128 블랙", None),
        // 펫네임이 없어도 아이폰 코드는 코드가 말해 줘요. P는 프로인지 플러스인지 몰라요
        ("apple", "아이폰 15 128 핑크", Some("UIP15-128 핑크")),
        ("apple", "아이폰 8 플러스 64 블랙", Some("UIP8PL-64 블랙")),
        ("apple", "8플러스 64 블랙", Some("UIP8PL-64 블랙")),
        ("apple", "아이폰 8 64 블랙", Some("UIP8-64 블랙")),
        ("apple", "AIP16P-256 블랙", Some("AIP16P-256 블랙")),
        ("apple", "아이폰 16 프로 256 블랙", None),
        ("apple", "아이폰 16 플러스 256 블랙", None),
        ("apple", "IP16P-256 블랙", None),
        // 빈칸으로 지은 코드 · 영어 이름
        ("samsung", "SM-S931N_256G 블랙", Some("SM-S931N 256G 블랙")),
        ("samsung", "SM-S931N 256 블랙", Some("SM-S931N 256G 블랙")),
        ("samsung", "SM-S931N_512G 블랙", None),
        ("apple", "UIP15PR-256 블루", Some("UIP15PR 256 딥 블루")),
        (
            "apple",
            "아이폰 15 프로 256 딥블루",
            Some("UIP15PR 256 딥 블루"),
        ),
        (
            "apple",
            "아이폰 14 프로 128 퍼플",
            Some("IPHONE 14 PRO 128 딥 퍼플"),
        ),
        (
            "apple",
            "iPhone14Pro 128GB Deep Purple",
            Some("IPHONE 14 PRO 128 딥 퍼플"),
        ),
        (
            "samsung",
            "redmi note 14 256 블랙",
            Some("REDMI NOTE 14 256 블랙"),
        ),
        ("samsung", "노트 14 256 블랙", None),
        (
            "samsung",
            "A32 LTE 64 블랙",
            Some("갤럭시 A32 LTE 64G 블랙"),
        ),
        ("samsung", "A32 5G 64 블랙", Some("갤럭시 A32 5G 64G 블랙")),
        ("samsung", "A32 64 블랙 5G", Some("갤럭시 A32 5G 64G 블랙")),
        ("samsung", "A32 64 블랙", None),
    ] {
        assert_eq!(picked(&find(&c, brand, text)).as_deref(), want, "{text:?}");
    }
    // P는 프로일 수도 플러스일 수도 있어서 묻되, 앞의 8은 대수가 아니라 세대예요
    assert_eq!(picked(&find(&c, "apple", "8P 64 블랙")), None);
    let hit = models::by_id(&c, id_of(&c, "UIP8PL-64 블랙"))
        .unwrap()
        .unwrap();
    assert!(keeps("8P 64 블랙", &hit));
}

/// 표의 줄이 스스로 말이 안 맞으면(코드는 17, 펫네임은 17 프로) 이름으로는 안 골라요. 코드를 그대로 적으면 돼요.
#[test]
fn a_row_that_contradicts_itself_is_matched_by_code_only() {
    let c = table(&[(
        "UIP17-256 (아이폰 17 프로 256G)",
        Some("아이폰 17 프로 256G"),
        Some("512GB"),
        &["실버"],
    )]);
    for text in ["아이폰 17 프로 256 실버", "아이폰 17 256 실버"] {
        assert_eq!(picked(&find(&c, "apple", text)), None, "{text:?}");
    }
    assert_eq!(
        picked(&find(&c, "apple", "UIP17-256 실버")).as_deref(),
        Some("UIP17-256 실버")
    );
}

/// 번호는 갤럭시인데 글은 아이폰이면(시트의 줄이 밀렸거나 잘못 적었어요) 고르지 않고 물어요. 그 모델은 첫 후보예요.
#[test]
fn kind_warn_when_the_number_and_the_name_disagree() {
    let c = table(PHONES);
    let (silver, black) = ("UIP17PR-256 실버", "SM-S942N_256G 블랙");
    for (brand, text, model) in [
        ("apple", "UIP17PR-256 실버", silver),
        ("samsung", "S26 256 블랙", black),
        ("apple", "17 프로 256 실버", silver),
    ] {
        let f = find(&c, brand, text);
        assert_eq!(what(&f), (Some(model.to_string()), Some("name")));
        assert!(!f.kind_warn, "{brand} {text:?}");
    }
    for (brand, text, model) in [
        ("samsung", "UIP17PR-256 실버", silver),
        ("samsung", "아이폰 17 프로 256 실버", silver),
        ("apple", "S26 256 블랙", black),
        ("apple", "SM-S942N_256G 블랙", black),
    ] {
        let f = find(&c, brand, text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(cands(&f), [model]);
        assert!(f.kind_warn, "{brand} {text:?}");
    }
    // 표에 없는 모델이어도 글이 말하는 갈래가 번호와 다르면 알려요
    for (brand, text) in [
        ("samsung", "아이폰 18 프로 256 실버"),
        ("samsung", "MG6K4KH/A"),
        ("apple", "S27 256 블랙"),
        ("apple", "갤럭시 256"),
    ] {
        let f = find(&c, brand, text);
        assert_eq!((what(&f), f.kind_warn), ((None, None), true), "{text:?}");
    }
    for (brand, text) in [
        ("apple", "아이폰 18 프로 256 실버"),
        ("apple", "MG6K4KH/A"),
        ("samsung", "S27 256 블랙"),
        ("samsung", "17 256 블랙"),
        ("samsung", "새벽빛"),
        ("", "아이폰 17 프로 256 실버"),
        ("", "S26 256 블랙"),
    ] {
        assert!(!find(&c, brand, text).kind_warn, "{brand} {text:?}");
    }
    // 갈래를 모르는 이름이면 거짓이에요
    let c = table(&[("키즈폰 무너", None, None, &["블루"])]);
    for brand in ["apple", "samsung"] {
        let f = find(&c, brand, "키즈폰 무너 블루");
        assert!(f.model.is_some());
        assert!(!f.kind_warn);
    }
}

#[test]
fn empty_table_and_odd_texts_do_not_break() {
    let empty = table(&[]);
    let c = table(PHONES);
    let long = "UIP17PR-256 (아이폰 17 프로 256G) 특별판 한정 수량 골드 에디션 가나다라마바사";
    let long: String = long.chars().take(60).collect();
    c.execute("INSERT INTO model_names(model_name) VALUES (?1)", [&long])
        .unwrap();
    c.execute(
        "INSERT INTO models(model_name_id, colour) VALUES (last_insert_rowid(), ?1)",
        ["색".repeat(60)],
    )
    .unwrap();
    let texts = [
        "UIP17PR-256 실버".to_string(),
        "가".repeat(120),
        "A".repeat(120),
        "1".repeat(120),
        "EPUMAEPUMA".repeat(12),
        "프로맥스".repeat(30),
        "+".repeat(120),
        "17PMPMPM256256".repeat(8),
        "S26S26S26".repeat(13),
        "\u{0000}\u{FFFF}😀 17 프로 256 실버".to_string(),
        "İ ß ﬁ 17".to_string(),
        "ᄀ".repeat(60),
        "%_\\'\";--".to_string(),
        long.clone(),
    ];
    for text in &texts {
        for brand in ["apple", "samsung", ""] {
            let f = find(&empty, brand, text);
            assert!(f.model.is_none() && f.candidates.is_empty());
            // 표가 비었어도 새 모델은 권해요. 이름 · 색은 칸의 한도 안이고 이상한 글자가 없어요
            for part in f.suggest.iter().flat_map(|s| [&s.model_name, &s.colour]) {
                assert!((1..=60).contains(&part.chars().count()), "{part:?}");
                assert!(!part.contains(['\u{0000}', '\u{FFFF}', '😀']), "{part:?}");
            }
            find(&c, brand, text);
            split_name(text);
            rememberable(text);
            key_of(text);
        }
    }
    let f = find(&c, "apple", &format!("{long} {}", "색".repeat(60)));
    assert_eq!(f.model.map(|m| m.model_name), Some(long));
}

// ───────── 바코드 · 기억한 글 · 최근에 들어온 것 ─────────

const GTIN: &str = "8806097679431";
const DAY: i64 = 24 * 60 * 60 * 1000;

/// 표에서 `UIP17PR-256 실버`의 모델 번호.
fn id_of(c: &Connection, want: &str) -> i64 {
    let mut st = c
        .prepare(
            "SELECT m.model_id, n.model_name, m.colour FROM models m
             JOIN model_names n ON n.model_name_id = m.model_name_id",
        )
        .unwrap();
    let mut rows = st.query([]).unwrap();
    while let Some(r) = rows.next().unwrap() {
        let (id, name, colour): (i64, String, String) =
            (r.get(0).unwrap(), r.get(1).unwrap(), r.get(2).unwrap());
        if format!("{} {colour}", name.split('(').next().unwrap().trim()) == want {
            return id;
        }
    }
    panic!("{want}이(가) 표에 없어요");
}

fn bind(c: &Connection, gtin: &str, want: &str) {
    c.execute(
        "INSERT INTO model_keys(kind, key, model_id, at) VALUES ('gtin', ?1, ?2, 1000)
         ON CONFLICT(kind, key) DO UPDATE SET model_id = excluded.model_id, deleted = 0",
        params![gtin, id_of(c, want)],
    )
    .unwrap();
}

/// 며칠 전에 들어온 폰 한 대. `set`은 units에 더 채울 칸(SQL)이에요.
fn arrive(c: &Connection, days_ago: i64, model: Option<&str>, set: &str) {
    c.execute(
        "INSERT OR IGNORE INTO places(place_id, name) VALUES (1, '다산')",
        [],
    )
    .unwrap();
    let n: i64 = c
        .query_row("SELECT COUNT(*) FROM units", [], |r| r.get(0))
        .unwrap();
    c.execute(
        "INSERT INTO batches(batch_id, place_id, receive_method, declared_count, unit_count,
             reg_name, reg_gen, reg_role, reg_display, reg_label, registered_at,
             phone_registered_at, clock_offset_ms, received_at, in_date, content_hash, first_result)
         VALUES (?1, 1, 'parcel', 1, 1, '박시험', '', 'office', '박시험', '박시험', ?2, ?2, 0, ?2,
             '2026-12-01', '', '')",
        params![format!("B{n}"), T0 - days_ago * DAY],
    )
    .unwrap();
    c.execute(
        "INSERT INTO units(batch_id, brand, number, state, place_id, carrier, model_id, read_how)
         VALUES (?1, 'apple', ?2, 'stock', 1, 'unknown', ?3, 'auto')",
        params![
            format!("B{n}"),
            format!("GPTEST{n:04}"),
            model.map(|want| id_of(c, want))
        ],
    )
    .unwrap();
    let sql = format!("UPDATE units SET {set} WHERE unit_id = last_insert_rowid()");
    c.execute(&sql, []).unwrap();
}

fn with_gtin<'a>(gtin: &'a str, text: Option<&'a str>) -> Ask<'a> {
    Ask {
        keys: Keys {
            gtin: Some(gtin),
            ..no_keys()
        },
        name: text,
        ..named("apple", "")
    }
}

fn look(c: &Connection, ask: &Ask) -> Found {
    Finder::new(T0).resolve(c, ask).unwrap()
}

/// (모델, 어떻게)
fn what(f: &Found) -> (Option<String>, Option<&'static str>) {
    (picked(f), f.how)
}

#[test]
fn a_remembered_text_comes_before_the_table_names() {
    let c = table(PHONES);
    let text = "17프로 256 새벽빛";
    assert_eq!(what(&find(&c, "apple", text)), (None, None));
    let deep = id_of(&c, "UIP17PR-256 딥 블루");
    put_text(&c, &key_of(text).unwrap(), text, deep).unwrap();
    for same in [text, "17프로-256 (새벽빛)", "17프로  256/새벽빛"] {
        assert_eq!(
            what(&find(&c, "apple", same)),
            (Some("UIP17PR-256 딥 블루".to_string()), Some("text")),
            "{same:?}"
        );
    }
    // 이름만 보면 실버인 글도 사람이 다르게 붙였으면 그 말을 들어요
    let silver = "UIP17PR-256 실버";
    put_text(
        &c,
        &key_of(silver).unwrap(),
        silver,
        id_of(&c, "UIP17PM-256 실버"),
    )
    .unwrap();
    assert_eq!(
        what(&find(&c, "apple", silver)),
        (Some("UIP17PM-256 실버".to_string()), Some("text"))
    );
    // 지운 글 · 지워진 모델에 붙은 글은 없는 것과 같아요
    c.execute("UPDATE model_texts SET deleted = 1", []).unwrap();
    assert_eq!(
        what(&find(&c, "apple", silver)),
        (Some("UIP17PR-256 실버".to_string()), Some("name"))
    );
    assert_eq!(what(&find(&c, "apple", text)), (None, None));
    c.execute("UPDATE model_texts SET deleted = 0", []).unwrap();
    c.execute("UPDATE models SET deleted = 1 WHERE model_id = ?1", [deep])
        .unwrap();
    assert_eq!(what(&find(&c, "apple", text)), (None, None));
    // 색을 말하지 않는 글은 기억해 두었어도 첫 후보로만 줘요
    let bare = "UIP17PR-256";
    let orange = "UIP17PR-256 코스믹 오렌지";
    put_text(&c, &key_of(bare).unwrap(), bare, id_of(&c, orange)).unwrap();
    let f = find(&c, "apple", bare);
    assert_eq!(what(&f), (None, None));
    assert_eq!(cands(&f)[0], orange);
    assert_eq!(cands(&f).iter().filter(|x| *x == orange).count(), 1);
}

#[test]
fn a_barcode_that_disagrees_with_the_text_asks() {
    let c = table(PHONES);
    bind(&c, GTIN, "UIP17PR-256 실버");
    let silver = Some("UIP17PR-256 실버".to_string());
    assert_eq!(
        what(&look(&c, &with_gtin(GTIN, None))),
        (silver.clone(), Some("gtin"))
    );
    for text in [
        "UIP17PR-256 실버",
        "아이폰 17 프로 256 실버",
        "아이폰 17 프로",
        "17P 256 실버",
        "실버",
        "256",
        "안녕하세요",
        "새벽빛",
        "",
    ] {
        assert_eq!(
            what(&look(&c, &with_gtin(GTIN, Some(text)))),
            (silver.clone(), Some("gtin")),
            "{text:?}"
        );
    }
    for (text, second) in [
        ("딥블루", ""),
        ("512", ""),
        ("UIP17PM-256", ""),
        ("아이폰 17 256 블랙", "UIP17-256 블랙"),
        ("UIP17PR-512 실버", "UIP17PR-512 실버"),
        ("UIP17PR-256 딥블루", "UIP17PR-256 딥 블루"),
        ("아이폰 17 256", ""),
        ("UIPA-256 스카이블루", "UIPA-256 스카이 블루"),
        ("갤럭시 S26 256 블랙", "SM-S942N_256G 블랙"),
        ("SM-S942NZKEKOO", ""),
    ] {
        let f = look(&c, &with_gtin(GTIN, Some(text)));
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(cands(&f)[0], "UIP17PR-256 실버", "{text:?}");
        if !second.is_empty() {
            assert_eq!(cands(&f)[1], second, "{text:?}");
        }
        assert!(f.suggest.is_none(), "{text:?}");
    }
    // 사람이 붙여 준 글이 바코드와 같은 모델이면 이름이 달라 보여도 돼요
    let odd = "17 맥스 256 은색";
    let same = id_of(&c, "UIP17PR-256 실버");
    put_text(&c, &key_of(odd).unwrap(), odd, same).unwrap();
    assert_eq!(
        what(&look(&c, &with_gtin(GTIN, Some(odd)))),
        (silver, Some("gtin"))
    );
    // 다른 모델이면 물어요
    let other = id_of(&c, "UIP17PM-256 실버");
    c.execute("UPDATE model_texts SET model_id = ?1", [other])
        .unwrap();
    let f = look(&c, &with_gtin(GTIN, Some(odd)));
    assert_eq!(what(&f), (None, None));
    assert_eq!(cands(&f)[..2], ["UIP17PR-256 실버", "UIP17PM-256 실버"]);
    // 의심스러운 상품 바코드는 안 봐요
    let mut ask = with_gtin(GTIN, Some("UIP17PM-256 실버"));
    ask.keys.gtin_doubt = true;
    assert_eq!(
        what(&look(&c, &ask)),
        (Some("UIP17PM-256 실버".to_string()), Some("name"))
    );
    // 갤럭시 모델에 붙은 바코드인데 번호는 아이폰이에요
    bind(&c, GTIN, "SM-S942N_256G 블랙");
    let f = look(&c, &with_gtin(GTIN, None));
    assert_eq!((what(&f), f.kind_warn), ((None, None), true));
    assert_eq!(cands(&f), ["SM-S942N_256G 블랙"]);
}

/// 갤럭시 번호 바코드에는 기종이 적혀 있어요(`SMA175AA`). 상품 바코드나 글로 찾은 모델이 다른 기종이면 옆 박스의 바코드가 붙었거나 글을 잘못 적은
/// 것이라 고르지 않고 물어요.
#[test]
fn code_warn_when_the_number_barcode_names_another_model() {
    let c = table(PHONES);
    let (fold, black) = ("SM-F971N_256G 라벤더", "SM-S942N_256G 블랙");
    bind(&c, GTIN, fold);
    // 최근에 들어온 A17은 그레이예요
    arrive(&c, 3, Some("SM-A175N_128G 그레이"), "brand = 'samsung'");
    let a175 = ["그레이", "라이트 블루", "블랙"].map(|colour| format!("SM-A175N_128G {colour}"));
    let mut finder = Finder::new(T0);
    let mut ask = |code: Option<&str>, one_colour: bool, gtin: Option<&str>, text: Option<&str>| {
        let keys = Keys {
            gtin,
            code,
            code_one_colour: one_colour,
            ..no_keys()
        };
        let ask = Ask {
            keys,
            name: text,
            ..named("samsung", "")
        };
        finder.resolve(&c, &ask).unwrap()
    };
    let gtin = Some(GTIN);
    // 번호에 적힌 기종의 모델이 먼저이고, 틀린 모델은 맨 뒤예요
    let own_first = |wrong: &[&str]| {
        let wrong = wrong.iter().map(|m| m.to_string());
        a175.iter().cloned().chain(wrong).collect::<Vec<_>>()
    };
    let warned = |f: Found, codes: [&str; 2], wrong: &[&str]| {
        assert_eq!((what(&f), cands(&f)), ((None, None), own_first(wrong)));
        assert_eq!(f.code_warn, Some(codes.map(str::to_string)));
        assert!(!f.kind_warn && f.suggest.is_none());
    };
    // 기종을 모르는 번호(CT85M…)와 같은 기종의 번호는 그대로예요. 같은 바코드라도 코드가 다르면 다시 봐요
    for code in [None, Some("CT85M"), Some("SMF971EV"), Some("SMF971NZ")] {
        let f = ask(code, false, gtin, None);
        assert_eq!(what(&f), (Some(fold.to_string()), Some("gtin")), "{code:?}");
        assert_eq!(f.code_warn, None);
    }
    // 상품 바코드가 틀린 것이면 그 바코드만 빼고 찾아요: 글이 번호와 같은 말을 하면 그 모델이에요
    let next = |f: &Found| f.next.as_ref().map(|m| format!("{} {}", m.model_name, m.colour));
    let f = ask(Some("SMA175AA"), false, gtin, None);
    assert_eq!((what(&f), cands(&f)), ((None, None), own_first(&[fold])));
    assert_eq!((next(&f), f.code_warn), (Some(fold.to_string()), None));
    let f = ask(Some("SMS942NB"), false, gtin, Some("SM-S942N 256 블랙"));
    assert_eq!(what(&f), (Some(black.to_string()), Some("name")));
    assert_eq!(next(&f), Some(fold.to_string()));
    let f = ask(Some("SMA175AA"), false, None, Some("SM-S942N 256 블랙"));
    warned(f, ["A175", "S942"], &[black]);
    // 글도 바코드도 틀렸으면 둘 다 뒤예요
    let f = ask(Some("SMA175AA"), false, gtin, Some("SM-S942N 256 블랙"));
    assert_eq!(next(&f), Some(fold.to_string()));
    warned(f, ["A175", "S942"], &[black, fold]);
    let f = ask(Some("SMA175AA"), false, gtin, Some("SM-F971N 256 라벤더"));
    warned(f, ["A175", "F971"], &[fold]);
    // 그 기종의 모델이 많아도 여덟까지이고 틀린 모델도 들어 있어요. 표에 그 기종이 없으면 틀린 모델뿐이에요
    let f = ask(Some("SMS942EK"), false, gtin, None);
    let mut all = cands(&f);
    assert_eq!(all.len(), CANDIDATES_MAX);
    assert_eq!(all.pop().as_deref(), Some(fold));
    assert!(all.iter().all(|m| m.starts_with("SM-S942N_")), "{all:?}");
    let f = ask(Some("SMA366NK"), false, gtin, None);
    assert_eq!(cands(&f), [fold]);
    // 다른 까닭으로 물을 때도(아는 것이 없어서 최근에 들어온 것만 있어요) 기종이 다른 후보는 뒤예요
    arrive(&c, 1, Some(black), "brand = 'samsung'");
    let keys = Keys {
        code: Some("SMA175AA"),
        ..no_keys()
    };
    let f = look(&c, &Ask { keys, name: None, ..named("samsung", "") });
    assert_eq!(cands(&f), [a175[0].as_str(), black]);
    // 사람이 그 코드에 붙인 모델은 그 사람의 말을 들어요
    c.execute(
        "INSERT INTO model_keys(kind, key, model_id, at) VALUES ('code', 'SMA175AB', ?1, 1000)",
        [id_of(&c, black)],
    )
    .unwrap();
    let f = ask(Some("SMA175AB"), true, None, None);
    assert_eq!(what(&f), (Some(black.to_string()), Some("code")));
    assert_eq!(f.code_warn, None);
    // 이름에 코드가 없는 모델은 기종을 몰라요
    let ultra = "갤럭시 S26 울트라 256G";
    let grey: &[&str] = &["그레이"];
    let all = [
        (ultra, None, None, grey),
        ("SM-A175N_128G", None, None, grey),
        ("SM-F971N_256G", None, None, grey),
    ];
    let c = table(&all);
    let [ultra, a17, fold] = all.map(|(name, ..)| format!("{name} 그레이"));
    let with = |text: Option<&str>| {
        let keys = Keys {
            gtin,
            code: Some("SMA175AA"),
            ..no_keys()
        };
        let ask = Ask {
            keys,
            name: text,
            ..named("samsung", "")
        };
        look(&c, &ask)
    };
    bind(&c, GTIN, &ultra);
    let f = with(None);
    assert_eq!((f.how, f.code_warn), (Some("gtin"), None));
    // 그런 모델이 글과 상관없이 최근에 들어온 것일 뿐이면 그 기종의 것 뒤예요
    bind(&c, GTIN, &fold);
    arrive(&c, 1, Some(&ultra), "brand = 'samsung'");
    assert_eq!(cands(&with(Some("키즈폰"))), [a17, ultra, fold]);
}

/// 앱이 상자에서 읽는 갤럭시 이름은 앱 안 표(`LabelTables.kt`)의 것이에요. 서버가 아는 그 기종의 이름과 다르면 맞는 상품 바코드까지 의심해서 이름이 안
/// 붙어요.
#[test]
fn the_names_in_the_app_never_doubt_their_own_model() {
    let file = "../app/plugins/boxscan/android/src/main/java/LabelTables.kt";
    let table = std::fs::read_to_string(file).unwrap();
    let rows = table.lines().filter_map(|line| line.trim().strip_prefix('"')?.split_once('|'));
    let rows = rows.map(|(code, rest)| (code, rest.split('|').next().unwrap_or_default()));
    let rows: Vec<(&str, &str)> = rows.filter(|(_, name)| name.starts_with("갤럭시")).collect();
    assert!(rows.len() > 30, "표를 {}줄만 읽었어요", rows.len());
    let keys = Keys {
        code: Some("CT85M"),
        ..no_keys()
    };
    for (code, name) in rows {
        let model = ModelHit {
            model_id: 1,
            matched_kind: "gtin",
            model_name: format!("SM-{code}_256G"),
            pet_name: None,
            colour: "블랙".to_string(),
            capacity: None,
        };
        assert!(!other_read(&model, &keys, Some(name)), "{code} {name}");
    }
}

/// 아이폰은 라벨에 적힌 이름(`iPhone 17 Pro Max`)을 그대로 읽어요. 폰클의 이름은 `UIP17PM-256` · `AIP17PM-256` · `IP17PM_256G` · `IPPM18_256G`처럼
/// 여러 꼴이라, 같은 폰을 다르다고 하면 맞는 상품 바코드로도 이름이 안 붙어요.
#[test]
fn the_names_on_iphone_labels_never_doubt_their_own_model() {
    let phones: [(&str, &[&str]); 21] = [
        ("13", &["AIP13-128", "IP13"]),
        ("14", &["IP14"]),
        ("14 Pro", &["AIP14P", "IPP14"]),
        ("14 Pro Max", &["IPPM14"]),
        ("15", &["AIP15-128", "IP15", "IPHONE 15"]),
        ("15 Plus", &["AIP15PS-128", "IP15PL"]),
        ("15 Pro", &["AIP15P-128", "IP15P"]),
        ("15 Pro Max", &["AIP15PM-256", "IP15PM"]),
        ("16", &["AIP16-128", "IP16_128", "UIP16-128", "UIP16W", "IPHONE 16_256G"]),
        ("16e", &["AIP16E-128", "IP16E_128", "UIP16E-128", "UIP16EW", "IPHONE 16E_128G"]),
        ("16 Plus", &["AIP16PS-128", "IP16PL_128", "UIP16PLW"]),
        ("16 Pro", &["AIP16P-128", "IP16P_128", "UIP16PR-128", "UIP16PRW"]),
        ("16 Pro Max", &["AIP16PM-256", "IP16PM_256", "UIP16PM-256", "UIP16PMW"]),
        ("17", &["AIP17-256", "IP17_256G", "UIP17-256", "UIP17W", "IPHONE 17_256G"]),
        ("17e", &["AIP17E-256", "IP17E_256G", "UIP17E-256", "UIP17E"]),
        ("17 Pro", &["AIP17P-256", "IP17P_256G", "UIP17PR-256", "UIP17PRW"]),
        ("17 Pro Max", &["AIP17PM-256", "IP17PM_256G", "UIP17PM-256", "UIP17PMW"]),
        ("18 Pro", &["AIP18P-256", "IP18P_256G", "IPP18_256G", "UIP18PR-256", "UIP18PRW"]),
        ("18 Pro Max", &["AIP18PM-256", "IP18PM_256G", "IPPM18_256G", "UIP18PM-256", "UIP18PMW"]),
        ("Air", &["IPHONE AIR_256G"]),
        ("Duo", &["IP DUO", "IP-DUO", "IPHONE DUO", "UIPDW"]),
    ];
    let of = |name: &str| ModelHit {
        model_id: 1,
        matched_kind: "gtin",
        model_name: name.to_string(),
        pet_name: None,
        colour: "블랙".to_string(),
        capacity: None,
    };
    let keys = no_keys();
    let mut wrong = Vec::new();
    for (label, names) in phones {
        let read = format!("아이폰 {label}");
        let doubted = names.iter().filter(|name| other_read(&of(name), &keys, Some(&read)));
        wrong.extend(doubted.map(|name| format!("{read} ↔ {name}")));
    }
    assert_eq!(wrong, Vec::<String>::new());
    for (read, name) in [("아이폰 17", "UIP17PR-256"), ("아이폰 17 Pro", "AIP17PM-256"), ("아이폰 16", "IP16E_128")] {
        assert!(other_read(&of(name), &keys, Some(read)), "{read} ↔ {name}");
    }
}

/// 기억하지 않은 상품 바코드라도, 90일 안에 그 바코드로 들어온 폰들이 모두 번호와 다른 회사나 기종이면 옆 상자의 것이에요. 모르는 바코드는 의심하지
/// 않아요.
#[test]
fn a_barcode_that_came_with_another_galaxy_is_of_the_next_box() {
    let c = table(PHONES);
    let next = |brand: &str, code: Option<&str>, doubt: bool| {
        let keys = Keys {
            gtin: Some(GTIN),
            gtin_doubt: doubt,
            code,
            ..no_keys()
        };
        let mut finder = Finder::new(T0);
        let (model, next) = finder.by_keys(&c, brand, &keys).unwrap();
        assert_eq!(finder.by_keys(&c, brand, &keys).unwrap().1, next);
        // 최근 폰을 보고 모델을 정하지는 않아요(카메라로 온 폰은 기억한 열쇠로만 찾아요)
        assert!(model.is_none_or(|m| m.matched_kind == "gtin"));
        next.map(|m| format!("{} {}", m.model_name, m.colour))
    };
    let a175 = || next("samsung", Some("SMA175AA"), false);
    let (fold, other) = ("SM-F971N_256G 라벤더", "SM-S942N_256G 블랙");
    arrive(&c, 1, Some("UIP17PR-256 실버"), "gtin = NULL");
    assert_eq!(a175(), None, "처음 보는 바코드");
    let gtin = format!("gtin = '{GTIN}', brand = 'samsung'");
    arrive(&c, 100, Some(fold), &gtin);
    assert_eq!(a175(), None, "오래된 폰");
    // 제 번호와 다른 기종으로 잘못 넣은 폰은 그 바코드가 누구의 것인지 말해 주지 못해요
    arrive(&c, 2, Some(fold), &format!("{gtin}, code = 'SMA175AA'"));
    arrive(&c, 2, Some(fold), &format!("gtin = '{GTIN}', brand = 'apple'"));
    assert_eq!(a175(), None, "잘못 넣은 폰");
    arrive(&c, 2, Some(fold), &format!("{gtin}, code = 'SMF971NZ'"));
    assert_eq!(a175().as_deref(), Some(fold));
    // 그 폰들의 모델이 서로 달라도 모두 다른 기종이면 옆 상자의 것이에요
    arrive(&c, 2, Some(other), &gtin);
    assert_eq!(a175().as_deref(), Some(other), "가장 나중에 온 폰의 것");
    for code in [None, Some("CT85M"), Some("SMF971EV")] {
        assert_eq!(next("samsung", code, false), None, "{code:?}");
    }
    // 회사가 다른 것은 코드가 없어도 알아요
    assert_eq!(next("apple", None, false).as_deref(), Some(other));
    // 다시 보는 묶음의 폰은 세지 않아요(맨 끝에 들어온 것이 `B5`예요)
    let keys = Keys {
        gtin: Some(GTIN),
        code: Some("SMA175AA"),
        ..no_keys()
    };
    let mut apart = Finder::new(T0).apart_from("B5");
    let (_, left) = apart.by_keys(&c, "samsung", &keys).unwrap();
    assert_eq!(left.map(|m| m.model_name).as_deref(), Some("SM-F971N_256G"));
    // 앱이 이미 의심한 것은 아무것도 말하지 않아요
    assert_eq!(next("samsung", Some("SMA175AA"), true), None);
    // 기억한 것이 먼저예요
    bind(&c, GTIN, fold);
    assert_eq!(a175().as_deref(), Some(fold));
    assert_eq!(next("samsung", Some("SMF971EV"), false), None);
    // 잊은 바코드면 잊은 뒤에 온 폰만 봐요
    c.execute(
        "UPDATE model_keys SET deleted = 1, at = ?1",
        [T0 - 86_400_000],
    )
    .unwrap();
    assert_eq!(a175(), None);
}

#[test]
fn units_that_came_within_ninety_days_help() {
    let c = table(PHONES);
    let orange = "UIP17PR-256 코스믹 오렌지";
    let gtin = format!("gtin = '{GTIN}', confirmed_at = 1000");
    let recent = |ask: &Ask| what(&look(&c, ask));
    let only = |model: Option<&str>, days: i64, set: &str| {
        c.execute("UPDATE units SET deleted = 1", []).unwrap();
        arrive(&c, days, model, set);
    };
    let found = (Some(orange.to_string()), Some("recent"));

    only(Some(orange), 89, &gtin);
    assert_eq!(recent(&with_gtin(GTIN, None)), found);
    assert_eq!(recent(&with_gtin(GTIN, Some("오렌지"))), found);
    assert_eq!(recent(&with_gtin("8800000000046", None)), (None, None));
    // 글이 다른 색을 말하면 물어요
    let f = look(&c, &with_gtin(GTIN, Some("실버")));
    assert_eq!(what(&f), (None, None));
    assert_eq!(cands(&f)[0], orange);
    for (model, days, set) in [
        (Some(orange), 91, gtin.clone()),
        (None, 1, gtin.clone()),
        (Some(orange), 1, format!("{gtin}, state = 'rejected'")),
        (Some(orange), 1, format!("{gtin}, test = 1")),
        (Some(orange), 1, format!("{gtin}, deleted = 1")),
        (Some(orange), 1, format!("{gtin}, gtin_doubt = 1")),
    ] {
        only(model, days, &set);
        assert_eq!(recent(&with_gtin(GTIN, None)), (None, None), "{set} {days}");
    }
    // 같은 바코드가 두 모델로 들어왔으면 둘 다 후보로 줘요(새 것 먼저). 확인 전인 폰이 다른 말을 해도 그래요
    let waiting = format!("gtin = '{GTIN}'");
    for second in [&gtin, &waiting] {
        only(Some(orange), 5, &gtin);
        arrive(&c, 3, Some("UIP17PR-256 실버"), second);
        let f = look(&c, &with_gtin(GTIN, None));
        assert_eq!(what(&f), (None, None), "{second}");
        assert_eq!(cands(&f), ["UIP17PR-256 실버", orange], "{second}");
    }
    // [확인]한 폰이 하나도 없으면 앞쪽 후보로만 줘요: 직원이 잘못 고른 것일 수 있어요
    only(Some(orange), 2, &waiting);
    arrive(&c, 1, Some("UIP17PM-256 실버"), "gtin = NULL");
    for text in [None, Some("오렌지")] {
        let f = look(&c, &with_gtin(GTIN, text));
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(cands(&f)[0], orange, "{text:?}");
    }
    arrive(&c, 1, Some(orange), &gtin);
    assert_eq!(recent(&with_gtin(GTIN, None)), found);

    // 한 색 코드
    let code = |one: bool| Ask {
        keys: Keys {
            code: Some("MG6K4"),
            code_one_colour: one,
            ..no_keys()
        },
        name: None,
        ..named("apple", "")
    };
    only(Some(orange), 2, "code = 'MG6K4', code_one_colour = 1, confirmed_at = 1000");
    assert_eq!(recent(&code(true)), found);
    assert_eq!(recent(&code(false)), (None, None));
    only(Some(orange), 2, "code = 'MG6K4', code_one_colour = 0, confirmed_at = 1000");
    assert_eq!(recent(&code(true)), (None, None));
    only(Some(orange), 2, "code = 'MG6K4', code_one_colour = 1");
    arrive(&c, 1, Some("UIP17PM-256 실버"), "gtin = NULL");
    let f = look(&c, &code(true));
    assert_eq!((what(&f), cands(&f)[0].as_str()), ((None, None), orange), "확인 전이에요");

    // 같은 글(색까지 적은 것만)
    let text = |text: &'static str| named("apple", text);
    for (said, want) in [
        ("17P 256 오렌지", found.clone()),
        ("17프로 256 새벽빛", (None, None)),
        ("17프로 256", (None, None)),
        ("17프로 오렌지", (None, None)),
    ] {
        let key = key_of(said).unwrap();
        only(
            Some(orange),
            2,
            &format!("name_text = '{said}', name_key = '{key}'"),
        );
        assert_eq!(recent(&text(said)), want, "{said:?}");
    }
}

/// 글이 이름 · 용량 · 색까지 그대로 말하는 모델이 표에 있으면 그것과 다른 모델은 어긋난 것이에요. 이름을 대충 적은 폰 한 대(S26 FE를
/// `S26`으로)가 바르게 적힌 다음 폰들을 끌고 가면 안 돼요.
#[test]
fn a_text_that_names_another_model_is_not_led_by_one_odd_phone() {
    let c = table(&[
        ("SM-S942N_256G", None, None, &["블랙", "화이트"]),
        ("SM-S741N_256G", None, None, &["블랙", "화이트"]),
        ("SM-S947N_256G", None, None, &["실버"]),
    ]);
    let (s26, fe) = ("SM-S942N_256G 블랙", "SM-S741N_256G 블랙");
    let look_at = |gtin: Option<&str>, text: &str| {
        let keys = Keys { gtin, ..no_keys() };
        let ask = Ask {
            keys,
            ..named("samsung", text)
        };
        look(&c, &ask)
    };
    let arrived = |model: &str, text: &str| {
        c.execute("UPDATE units SET deleted = 1", []).unwrap();
        let key = key_of(text).unwrap();
        let set = format!("brand = 'samsung', name_text = '{text}', name_key = '{key}'");
        arrive(&c, 2, Some(model), &set);
    };
    let text = "S26 256 블랙";
    let named = (Some(s26.to_string()), Some("name"));
    assert_eq!(what(&look_at(None, text)), named);
    // 같은 글로 들어온 폰이 FE였어도, 색이 화이트였어도 글이 말하는 모델이에요
    for odd in [fe, "SM-S942N_256G 화이트", s26] {
        arrived(odd, text);
        assert_eq!(what(&look_at(None, text)), named, "{odd}");
    }
    // 바코드가 말하는 모델과 달라도 물어요
    c.execute("UPDATE units SET deleted = 1", []).unwrap();
    bind(&c, GTIN, fe);
    let f = look_at(Some(GTIN), text);
    assert_eq!(what(&f), (None, None));
    assert_eq!(cands(&f)[..2], [fe, s26]);
    // 그 모델의 색이 아직 표에 없어도(새 색) 다른 모델로 넘어가지 않아요
    let new_colour = "S26 256 실버";
    arrived("SM-S947N_256G 실버", new_colour);
    assert_eq!(what(&look_at(None, new_colour)), (None, None));
    // 색을 표와 다르게 부른 글은 어느 색인지 모르니 앞의 폰은 첫 후보로만 줘요. 바코드는 믿어요
    let (white, other_word) = ("SM-S942N_256G 화이트", "S26 256 새벽빛");
    arrived(white, other_word);
    let f = look_at(None, other_word);
    assert_eq!(what(&f), (None, None));
    assert_eq!(cands(&f)[0], white);
    bind(&c, GTIN, white);
    assert_eq!(
        what(&look_at(Some(GTIN), other_word)),
        (Some(white.to_string()), Some("gtin"))
    );
}

// ───────── 거래처마다 다른 폰클 이름 (PS4-1) ─────────

const SILVER: &str = "아이폰 17 프로 256 실버";
const UIP: &str = "UIP17PR-256 실버";
const AIP: &str = "AIP17PR-256 실버";

/// 같은 폰이 다른 이름으로도 있는 표: 앞 글자가 다른 것, 꼬리(`-NEW`)만 더 붙은 것, 꼬리를 펫네임이 말로도 적은 것(2026).
fn twin_table() -> Connection {
    let mut rows = PHONES.to_vec();
    let more: [Phone; 3] = [
        (
            "AIP17PR-256 (아이폰 17 프로 256G)",
            Some("아이폰 17 프로 256G"),
            Some("256GB"),
            &["실버", "딥 블루"],
        ),
        ("SM-S948N_256G-NEW", None, None, &["블랙", "화이트"]),
        (
            "UIP17-256-NP",
            Some("아이폰 17 2026 256G"),
            Some("256GB"),
            &["블랙", "화이트"],
        ),
    ];
    rows.extend(more);
    table(&rows)
}

/// 그 거래처에서 온 폰 한 대. `set`은 `arrive`와 같아요.
fn came_from(c: &Connection, supplier: i64, want: &str, set: &str) {
    c.execute(
        "INSERT OR IGNORE INTO suppliers(supplier_id, name) VALUES (?1, ?2)",
        params![supplier, format!("가상거래처{supplier}")],
    )
    .unwrap();
    arrive(c, 30, Some(want), set);
    c.execute(
        "UPDATE batches SET supplier_id = ?1
         WHERE batch_id = (SELECT batch_id FROM units ORDER BY unit_id DESC LIMIT 1)",
        [supplier],
    )
    .unwrap();
}

/// 그 거래처에서 와 재고가 된 폰 `n`대. 뒤에 부를수록 새것이에요.
fn stocked(c: &Connection, supplier: i64, want: &str, n: usize) {
    for _ in 0..n {
        came_from(c, supplier, want, "confirmed_at = 1000 + unit_id");
    }
}

fn ask_from(c: &Connection, supplier: i64, brand: &str, text: &str) -> Found {
    let ask = Ask {
        supplier: Some(supplier),
        ..named(brand, text)
    };
    look(c, &ask)
}

fn by(want: &str, how: &'static str) -> (Option<String>, Option<&'static str>) {
    (Some(want.to_string()), Some(how))
}

/// 같은 폰이 여러 이름으로 있으면 그 거래처가 그 폰을 늘 넣던 이름이에요.
#[test]
fn the_name_a_supplier_always_used_is_picked() {
    let c = twin_table();
    let ask = |supplier: i64, text: &str| ask_from(&c, supplier, "apple", text);
    let both = |f: &Found| {
        let mut two = cands(f)[..2].to_vec();
        two.sort();
        two == [AIP, UIP]
    };
    // 아직 그 폰을 넣은 적이 없는 거래처면 물어요
    let f = ask(1, SILVER);
    assert_eq!(what(&f), (None, None));
    assert!(both(&f) && f.by_supplier, "{f:?}");
    // 색은 달랐어도 그 폰의 이름이에요
    stocked(&c, 1, "AIP17PR-256 딥 블루", 1);
    stocked(&c, 2, UIP, 3);
    for (supplier, want, other) in [(1, AIP, UIP), (2, UIP, AIP)] {
        let f = ask(supplier, SILVER);
        assert_eq!(what(&f), by(want, "supplier"), "{supplier}");
        assert_eq!(cands(&f), [other], "눌러서 바꿀 다른 이름이에요");
        assert!(f.by_supplier && f.suggest.is_none(), "{f:?}");
    }
    // 글에 코드를 적었으면 언제나 그 코드예요
    let f = ask(1, "UIP17PR-256 실버");
    assert_eq!((what(&f), f.by_supplier), (by(UIP, "name"), false));
    // 다른 폰만 넣던 거래처도, 거래처를 모르는 줄도 물어요
    stocked(&c, 3, "UIP17PM-256 실버", 2);
    for f in [ask(3, SILVER), find(&c, "apple", SILVER)] {
        assert_eq!(what(&f), (None, None));
        assert!(both(&f), "{f:?}");
    }
    // 이름이 하나뿐인 폰은 지금 그대로예요
    let f = ask(1, "17 프로맥스 256 실버");
    assert_eq!(what(&f), by("UIP17PM-256 실버", "name"));
    assert!(!f.by_supplier && f.candidates.is_empty(), "{f:?}");
    // 세대 · 용량 · 색 가운데 빠진 것이 있거나 두 색을 적었으면 물어요
    for text in [
        "아이폰 17 프로 256",
        "17프로 실버",
        "아이폰 프로 256 실버",
        "17프로 256 실버/딥블루",
        "17프로 256 김가상",
    ] {
        assert_eq!(what(&ask(1, text)), (None, None), "{text:?}");
    }
    // 번호는 갤럭시인데 글은 아이폰이에요
    let f = ask_from(&c, 1, "samsung", SILVER);
    assert_eq!((what(&f), f.kind_warn), ((None, None), true));
}

/// 재고가 된 폰을 새것부터 열 대만 봐요. 하나라도 다른 이름이면 물어요.
#[test]
fn ten_newest_phones_in_stock_must_agree() {
    let c = twin_table();
    let now = || picked(&ask_from(&c, 1, "apple", SILVER));
    let aip = Some(AIP.to_string());
    stocked(&c, 1, UIP, 3);
    stocked(&c, 1, AIP, 9);
    assert_eq!(now(), None, "열 대째가 다른 이름이에요");
    stocked(&c, 1, AIP, 1);
    assert_eq!(now(), aip);
    // 다른 폰은 세지 않아요
    stocked(&c, 1, "UIP17PM-256 실버", 12);
    assert_eq!(now(), aip);
    // 재고가 된 적이 없는 폰 · 반려 · 시험 · 뺀 폰과, 늦게 적었지만 먼저 들어온 폰(폰클 가져오기)
    for set in [
        "state = 'pending'",
        "confirmed_at = 9000, state = 'rejected'",
        "confirmed_at = 9000, test = 1",
        "confirmed_at = 9000, deleted = 1",
        "confirmed_at = 1",
    ] {
        came_from(&c, 1, UIP, set);
        assert_eq!(now(), aip, "{set}");
    }
    // 나간 폰도 재고였던 폰이에요
    came_from(&c, 1, UIP, "confirmed_at = 9000, state = 'transit'");
    assert_eq!(now(), None);
}

/// 그 거래처의 이름에 그 색이 아직 없으면, 다른 거래처의 이름을 고르지 않고 그 이름으로 새 색을 만들자고 해요.
#[test]
fn a_colour_missing_from_the_suppliers_name_is_suggested_there() {
    let c = twin_table();
    stocked(&c, 1, AIP, 2);
    let name = "AIP17PR-256 (아이폰 17 프로 256G)";
    for (text, colour) in [
        ("아이폰 17 프로 256 오렌지", "코스믹 오렌지"),
        ("아이폰 17 프로 256 버건디", "버건디"),
    ] {
        let f = ask_from(&c, 1, "apple", text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        let new = f.suggest.clone().map(|s| (s.model_name, s.colour));
        let want = (name.to_string(), colour.to_string());
        assert_eq!(new, Some(want), "{text:?}");
        assert!(f.by_supplier && !f.candidates.is_empty(), "{f:?}");
    }
    let f = ask_from(&c, 1, "apple", "아이폰 17 프로 256 오렌지");
    assert_eq!(cands(&f)[0], "UIP17PR-256 코스믹 오렌지");
    // 90일 안에 같은 상품 바코드로 왔던 폰(기억하지는 않은 것)도 어느 폰인지만 말해요
    came_from(&c, 2, "UIP17PR-256 코스믹 오렌지", &format!("gtin = '{GTIN}', confirmed_at = 1000"));
    let coded = |supplier: i64, text: Option<&str>| {
        let ask = Ask {
            supplier: Some(supplier),
            ..with_gtin(GTIN, text)
        };
        look(&c, &ask)
    };
    for text in [None, Some("아이폰 17 프로 256 오렌지")] {
        for (supplier, new) in [(1, Some(name)), (9, None)] {
            let f = coded(supplier, text);
            let orange = "UIP17PR-256 코스믹 오렌지";
            assert_eq!((what(&f), cands(&f)[0].as_str()), ((None, None), orange), "{text:?}");
            assert_eq!(f.suggest.map(|new| new.model_name).as_deref(), new, "{text:?}");
        }
    }
    // 바코드는 오렌지로 왔는데 글은 실버예요
    let f = coded(1, Some(SILVER));
    assert_eq!(what(&f), by(AIP, "supplier"));
    // 다른 이름에서라도 두 색으로 갈리는 말이면 어느 색인지 몰라요
    let blue = "아이폰 17 프로 256 블루";
    let deep = by("AIP17PR-256 딥 블루", "supplier");
    assert_eq!(what(&ask_from(&c, 1, "apple", blue)), deep);
    add_colour(&c, "UIP17PR-256 (아이폰 17 프로 256G)", "미스트 블루");
    let f = ask_from(&c, 1, "apple", blue);
    assert_eq!((what(&f), f.suggest), ((None, None), None));
}

/// 꼬리(`-NEW` · `-NP`)만 더 붙은 이름도 같은 폰이에요.
#[test]
fn a_name_with_only_a_tail_more_follows_the_supplier() {
    let c = twin_table();
    let (old, new) = ("SM-S948N_256G 블랙", "SM-S948N_256G-NEW 블랙");
    let (plain, np) = ("UIP17-256 블랙", "UIP17-256-NP 블랙");
    for (always, never, mixed, one, two) in [(1, 2, 3, old, new), (1, 2, 3, plain, np)] {
        stocked(&c, always, one, 2);
        stocked(&c, never, two, 2);
        stocked(&c, mixed, one, 1);
        stocked(&c, mixed, two, 1);
    }
    let s26 = |supplier: i64, text: &str| what(&ask_from(&c, supplier, "samsung", text));
    let text = "S26 울트라 256 블랙";
    assert_eq!(s26(1, text), by(old, "supplier"));
    assert_eq!(s26(2, text), by(new, "supplier"));
    for unknown in [3, 9] {
        assert_eq!(s26(unknown, text), (None, None), "{unknown}");
        let mut two = cands(&ask_from(&c, unknown, "samsung", text))[..2].to_vec();
        two.sort();
        assert_eq!(two, [old, new], "{unknown}");
    }
    // 꼬리나 폰클 코드를 적은 글은 그대로예요
    assert_eq!(s26(1, "S26 울트라 NEW 256 블랙"), by(new, "name"));
    assert_eq!(s26(1, "SM-S948N_256G-NEW 블랙"), by(new, "name"));
    assert_eq!(s26(2, "SM-S948N_256G 블랙"), by(old, "name"));
    // 꼬리를 펫네임이 말로도 적었으면(2026), 거래처로 모를 때는 지금처럼 꼬리 없는 이름이에요
    let i17 = |supplier: i64| what(&ask_from(&c, supplier, "apple", "아이폰 17 256 블랙"));
    assert_eq!(i17(1), by(plain, "supplier"));
    assert_eq!(i17(2), by(np, "supplier"));
    assert_eq!(i17(3), (None, None), "섞여 있어요");
    assert_eq!(i17(9), by(plain, "name"));
    // 늘 `-NP`로 넣던 거래처의 글이 그 이름에서는 색이 갈리면, 꼬리 없는 이름으로 넘어가지 않고 물어요
    for colour in ["블루", "미스트 블루"] {
        add_colour(&c, "UIP17-256-NP", colour);
    }
    let blue = |supplier: i64| what(&ask_from(&c, supplier, "apple", "아이폰 17 256 블루"));
    assert_eq!(blue(2), (None, None));
    assert_eq!(blue(9), by("UIP17-256 미스트 블루", "name"));
}

/// 색 뒤(비고 칸 · 줄 끝)나 글머리에 따로 적은 NEW는 폰클 이름의 꼬리일 수도, '새 폰'이라는 말일 수도 있어요. 늘 `-NEW`로 넣던 거래처의 폰만
/// 저절로 `-NEW`이고, 아니면 두 이름 가운데 물어요. 말없이 `-NEW`로 넣으면 그 거래처의 평소 이름까지 뒤집혀요.
#[test]
fn a_new_beside_the_phone_may_only_mean_a_new_phone() {
    let c = twin_table();
    let (old, new) = ("SM-S948N_256G 블랙", "SM-S948N_256G-NEW 블랙");
    stocked(&c, 1, old, 2);
    stocked(&c, 2, new, 2);
    stocked(&c, 3, old, 1);
    stocked(&c, 3, new, 1);
    let ask = |supplier: i64, text: &str| ask_from(&c, supplier, "samsung", text);
    let two = |f: &Found, why: &str| {
        assert_eq!((what(f), f.by_supplier), ((None, None), true), "{why}");
        let mut two = cands(f)[..2].to_vec();
        two.sort();
        assert_eq!(two, [old, new], "{why}");
    };
    let late = [
        "S26 울트라 256 블랙 NEW",
        "S26 울트라 256 블랙 (new)",
        "S26 울트라 256 블랙NEW",
        "블랙 S26 울트라 256 NEW",
        "SM-S948N 256 블랙 NEW",
        "SM-S948N_256G 블랙 NEW",
        "NEW S26 울트라 256 블랙",
        "삼성 NEW S26 울트라 256 블랙",
        "[new] SM-S948N 256 블랙",
    ];
    for text in late {
        assert_eq!(what(&ask(2, text)), by(new, "supplier"), "{text:?}");
        for supplier in [1, 3, 9] {
            two(&ask(supplier, text), &format!("{supplier} {text:?}"));
        }
        assert_eq!(cands(&ask(1, text))[0], old, "평소 이름이 앞이에요: {text:?}");
        // 어느 이름을 골라도 글과 다른 모델을 고른 것이 아니에요
        for want in [old, new] {
            let mut f = Finder::new(T0);
            let id = id_of(&c, want);
            assert!(!f.differs(&c, "samsung", text, id).unwrap() && !f.fights(&c, "samsung", text, id).unwrap());
        }
    }
    // 이름의 자리에 적은 NEW는 이름이에요
    for text in ["S26 울트라 NEW 256 블랙", "S26 울트라 256 NEW 블랙", "블랙 SM-S948N_256G-NEW", "SM-S948N_256G-NEW 블랙 NEW"] {
        for supplier in [1, 2, 3, 9] {
            assert_eq!(what(&ask(supplier, text)), by(new, "name"), "{supplier} {text:?}");
        }
    }
    // 바코드로 어느 폰인지 알아도 같아요
    bind(&c, GTIN, new);
    let boxed = |supplier: i64| {
        let ask = Ask { brand: "samsung", supplier: Some(supplier), ..with_gtin(GTIN, Some(late[0])) };
        look(&c, &ask)
    };
    assert_eq!(what(&boxed(2)), by(new, "supplier"));
    for supplier in [1, 3, 9] {
        two(&boxed(supplier), &format!("바코드 {supplier}"));
    }
    // 사람이 고르면 이 거래처의 같은 글은 그 이름이에요. 두 가지로 골랐으면 물어요
    let set = |text: &str| format!("state = 'pending', name_text = '{text}', name_key = '{}'", key_of(text).unwrap());
    came_from(&c, 1, old, &set(late[0]));
    assert_eq!([what(&ask(1, late[0])), what(&boxed(1))], [by(old, "recent"), by(old, "recent")]);
    two(&ask(3, late[0]), "다른 거래처");
    two(&boxed(3), "바코드 다른 거래처");
    came_from(&c, 3, new, &set(late[0]));
    assert_eq!(what(&ask(3, late[0])), by(new, "recent"), "섞어 넣던 거래처여도 같은 글에 고른 이름이 있어요");
    came_from(&c, 1, new, &set(late[0]));
    two(&ask(1, late[0]), "두 가지로 골랐어요");
    two(&boxed(1), "바코드 두 가지로 골랐어요");
    // 저절로 붙은 이름은 그 거래처의 이름이라고 말해 주지 않아요
    came_from(&c, 5, new, &format!("confirmed_at = 1000, {}", &set(late[0])["state = 'pending', ".len()..]));
    logged(&c, "batch_registered", r#"{"name_how":"recent"}"#);
    two(&ask(5, "S26 울트라 256 블랙"), "저절로 붙은 폰만 있는 거래처");
    // 표의 이름만으로는 못 정하는 줄임말도 같아요. 다른 거래처의 같은 글에 고른 이름을 따라가지 않아요
    let short = "S26U 256 블랙 NEW";
    came_from(&c, 7, new, &set(short));
    assert_eq!(what(&ask(2, short)), by(new, "supplier"));
    for supplier in [1, 3, 9] {
        two(&ask(supplier, short), &format!("{supplier} {short:?}"));
    }
    came_from(&c, 1, old, &set(short));
    assert_eq!([what(&ask(1, short)), what(&ask(7, short))], [by(old, "recent"), by(new, "recent")]);
    // `-NEW`가 표에 없는 폰은 물어요. 그 이름을 아직 안 만들었을 수 있어요. 바코드로 알거나 사람이 고른 글이면 하나뿐인 그 이름이에요
    let (one, text) = ("SM-S942N_256G 블랙", "S26 256 블랙 NEW");
    let f = ask(1, text);
    assert_eq!((what(&f), cands(&f)[0].as_str()), ((None, None), one));
    bind(&c, "8800000000046", one);
    let boxed = Ask { brand: "samsung", supplier: Some(1), ..with_gtin("8800000000046", Some(text)) };
    assert_eq!(what(&look(&c, &boxed)), by(one, "gtin"));
    came_from(&c, 1, one, &set(text));
    assert_eq!(what(&ask(1, text)), by(one, "recent"));
}

/// 만든 곳의 코드(`SM-S948N` · 소매 코드)는 어느 폰인지까지만 말해요. 용량이나 꼬리를 붙여 적은 것만 폰클 이름을 적은 것이에요.
#[test]
fn a_makers_code_tells_the_phone_and_the_supplier_the_name() {
    let c = twin_table();
    let (old, new) = ("SM-S948N_256G 블랙", "SM-S948N_256G-NEW 블랙");
    stocked(&c, 1, old, 2);
    stocked(&c, 2, new, 2);
    let ask = |supplier: i64, text: &str| ask_from(&c, supplier, "samsung", text);
    for text in [
        "SM-S948N 256 블랙",
        "S948N 256G 블랙",
        "SM-S948N 블랙 256GB",
        "SM-S948N/256G/블랙",
        "SM-S948NZKEKOO 256GB 블랙",
        "갤럭시 S26 울트라 SM-S948N 256 블랙",
    ] {
        assert_eq!(what(&ask(1, text)), by(old, "supplier"), "{text:?}");
        assert_eq!(what(&ask(2, text)), by(new, "supplier"), "{text:?}");
        let f = ask(9, text);
        assert_eq!((what(&f), f.by_supplier), ((None, None), true), "{text:?}");
        let mut two = cands(&f)[..2].to_vec();
        two.sort();
        assert_eq!(two, [old, new], "{text:?}");
        assert!(!learns(&c, "samsung", text, old), "{text:?}");
    }
    for supplier in [1, 2, 9] {
        for text in ["SM-S948N_256G 블랙", "S948N_256G 블랙", "SM-S948N256 블랙", "SM-S948N-256G 블랙"] {
            assert_eq!(what(&ask(supplier, text)), by(old, "name"), "{supplier} {text:?}");
        }
        for text in ["SM-S948N_256G-NEW 블랙", "SM-S948N-NEW 256 블랙", "SM-S948N 256 NEW 블랙"] {
            assert_eq!(what(&ask(supplier, text)), by(new, "name"), "{supplier} {text:?}");
        }
        // 이름이 하나뿐인 폰은 지금 그대로예요
        assert_eq!(what(&ask(supplier, "SM-S942N 256 블랙")), by("SM-S942N_256G 블랙", "name"));
    }
    // 그 거래처의 이름에 그 색이 아직 없으면 그 이름의 새 색이에요
    let new_colour = ask(2, "SM-S948N 256 민트").suggest.unwrap();
    assert_eq!((new_colour.model_name.as_str(), new_colour.colour.as_str()), ("SM-S948N_256G-NEW", "민트"));
    // 색을 안 적은 글의 색은 바코드가 말해요
    bind(&c, GTIN, new);
    for text in ["SM-S948N 256", "SM-S948N", "S26 울트라 256"] {
        let ask = |supplier: i64| {
            let ask = Ask { brand: "samsung", supplier: Some(supplier), ..with_gtin(GTIN, Some(text)) };
            what(&look(&c, &ask))
        };
        assert_eq!([ask(1), ask(2)], [by(old, "supplier"), by(new, "supplier")], "{text:?}");
        assert_eq!(ask(9), (None, None), "{text:?}");
    }
}

/// 최근은 온 차례예요. 먼저 온 묶음을 늦게 [확인]해도 그 이름이 가장 새것이 되지 않아요.
#[test]
fn the_usual_name_goes_by_when_the_phones_came() {
    let c = twin_table();
    let (old, new) = ("SM-S948N_256G 블랙", "SM-S948N_256G-NEW 블랙");
    let came = |supplier: i64, want: &str, day: i64, confirmed: i64, n: usize| {
        for _ in 0..n {
            came_from(&c, supplier, want, &format!("confirmed_at = {confirmed}"));
            let last = "UPDATE batches SET registered_at = ?1 WHERE batch_id = (SELECT batch_id FROM units ORDER BY unit_id DESC LIMIT 1)";
            c.execute(last, [T0 - 30 * DAY + day]).unwrap();
        }
    };
    let ask = |supplier: i64| what(&ask_from(&c, supplier, "samsung", "S26 울트라 256 블랙"));
    // 먼저 온 열 대는 예전 이름이고, 뒤에 온 것부터 확인했어요
    came(1, old, 1, 9000, 10);
    came(1, new, 2, 5000, 4);
    assert_eq!(ask(1), (None, None), "아직 두 이름이 섞여 있어요");
    came(1, new, 3, 6000, 6);
    assert_eq!(ask(1), by(new, "supplier"));
    // 같은 때에 온 것은 확인한 차례예요
    came(2, old, 1, 5000, 10);
    came(2, new, 1, 9000, 10);
    assert_eq!(ask(2), by(new, "supplier"));
}

/// 방금 넣은 폰(이나 그 묶음)의 기록 한 줄.
fn logged(c: &Connection, kind: &str, data: &str) {
    let sql = "INSERT INTO events(at, kind, batch_id, unit_id, actor_role, data)
               SELECT 1, ?1, batch_id, CASE WHEN ?1 <> 'batch_edited' THEN unit_id END, 'office', ?2
               FROM units ORDER BY unit_id DESC LIMIT 1";
    c.execute(sql, params![kind, data]).unwrap();
}

/// 그 거래처에서 와 재고가 된 폰 한 대. `how`는 그 폰의 이름을 어떻게 정했는지예요.
fn stocked_by(c: &Connection, supplier: i64, want: &str, how: &str) {
    stocked(c, supplier, want, 1);
    logged(c, "batch_registered", &format!(r#"{{"name_how":"{how}"}}"#));
    logged(c, "batch_confirmed", "null");
}

/// 저절로 붙은 이름은 세지 않아요: 세면 한 번 틀린 이름이 저를 뒷받침해서, 거래처가 이름을 바꿔도 다시 묻지 않아요. 사람이 고르거나 글이 말한
/// 이름만 세요.
#[test]
fn an_automatic_name_does_not_back_itself_up() {
    let c = twin_table();
    let ask = |supplier: i64| what(&ask_from(&c, supplier, "apple", SILVER));
    for (supplier, how) in (1..).zip(["supplier", "recent", "text", "gtin", "label_key", "code"]) {
        stocked_by(&c, supplier, AIP, how);
        assert_eq!(ask(supplier), (None, None), "{how}");
        stocked_by(&c, supplier, UIP, "hand");
        stocked_by(&c, supplier, AIP, how);
        assert_eq!(ask(supplier), by(UIP, "supplier"), "{how}");
        stocked_by(&c, supplier, AIP, "name");
        assert_eq!(ask(supplier), (None, None), "{how}: 이제 두 이름이 섞였어요");
    }
    // 기억한 글이나 바코드로 찾았어도 그 글이 폰클 이름을 적은 것이면 글이 말한 이름이에요
    for (supplier, how) in (11..).zip(["text", "gtin", "recent"]) {
        for (text, want) in [(SILVER, (None, None)), ("AIP17PR-256 실버", by(AIP, "supplier"))] {
            came_from(&c, supplier, AIP, &format!("confirmed_at = 1000, name_text = '{text}', name_key = '-'"));
            logged(&c, "batch_registered", &format!(r#"{{"name_how":"{how}"}}"#));
            assert_eq!(ask(supplier), want, "{how} {text}");
        }
    }
    // 나중에 사람이 이름을 붙이면 그 이름이에요. 거래처를 따라 바뀐 것은 여전히 저절로 정한 것이에요
    stocked_by(&c, 9, AIP, "supplier");
    logged(&c, "model_bound", r#"{"name_how":"supplier"}"#);
    assert_eq!(ask(9), (None, None));
    logged(&c, "model_bound", r#"{"before":1,"after":2}"#);
    assert_eq!(ask(9), by(AIP, "supplier"));
    // 폰클에서 가져온 재고의 이름도 사람이 정한 것이에요
    stocked(&c, 10, UIP, 1);
    logged(&c, "stock_imported", r#"{"import_id":"X"}"#);
    assert_eq!(ask(10), by(UIP, "supplier"));
}

/// 그 폰의 다른 이름이 모델 표에 새로 생겼으면, 이름이 하나뿐이던 때의 폰은 어느 이름인지 말해 주지 못해요. 그 거래처로 한 번은 물어요.
#[test]
fn a_new_name_in_the_table_is_asked_once() {
    let c = twin_table();
    let (old, new) = ("SM-S942N_256G 블랙", "SM-S942N_256G-NEW 블랙");
    let text = "S26 256 블랙";
    let pending = |supplier: i64, want: &str, how: &str| {
        let set = format!("state = 'pending', name_text = '{text}', name_key = '{}'", key_of(text).unwrap());
        came_from(&c, supplier, want, &set);
        logged(&c, "batch_registered", &format!(r#"{{"name_how":"{how}"}}"#));
    };
    let ask = |supplier: i64| what(&ask_from(&c, supplier, "samsung", text));
    stocked_by(&c, 1, old, "name");
    pending(2, old, "name");
    assert_eq!([ask(1), ask(2)], [by(old, "name"), by(old, "name")]);
    c.execute("INSERT INTO model_names(model_name, capacity) VALUES ('SM-S942N_256G-NEW', '256G')", []).unwrap();
    add_colour(&c, "SM-S942N_256G-NEW", "블랙");
    for supplier in [1, 2] {
        let f = ask_from(&c, supplier, "samsung", text);
        assert_eq!((what(&f), f.by_supplier), ((None, None), true), "{supplier}");
        let mut two = cands(&f)[..2].to_vec();
        two.sort();
        assert_eq!(two, [old, new], "{supplier}");
    }
    // 저절로 붙은 폰은 답이 아니에요. 사람이 한 번 고르면 다음부터는 저절로예요: 확인하기 전에는 같은 글만, 확인하면 그 폰은 모두
    pending(1, old, "recent");
    assert_eq!(ask(1), (None, None));
    pending(1, old, "hand");
    assert_eq!(ask(1), by(old, "recent"));
    // 이름은 그대로이고 색만 새로 생긴 것은 새 이름이 아니에요
    add_colour(&c, "SM-S942N_256G-NEW", "민트");
    assert_eq!(ask(1), by(old, "recent"));
    stocked_by(&c, 2, new, "hand");
    assert_eq!(ask(2), by(new, "supplier"));
    // 색을 별명으로 적은 글을 기억한 뒤에 새 이름이 생겨도 같아요
    let dusk = "S26+ 256 새벽빛";
    put_text(&c, &key_of(dusk).unwrap(), dusk, id_of(&c, "SM-S947N_256G 블랙")).unwrap();
    let dusky = || what(&ask_from(&c, 3, "samsung", dusk));
    assert_eq!(dusky(), by("SM-S947N_256G 블랙", "text"));
    c.execute("INSERT INTO model_names(model_name, capacity) VALUES ('SM-S947N_256G-NEW', '256G')", []).unwrap();
    add_colour(&c, "SM-S947N_256G-NEW", "블랙");
    assert_eq!(dusky(), (None, None));
    let mut two = cands(&ask_from(&c, 3, "samsung", dusk))[..2].to_vec();
    two.sort();
    assert_eq!(two, ["SM-S947N_256G 블랙", "SM-S947N_256G-NEW 블랙"]);
}

/// 새 이름이 다른 거래처의 폰으로만 들어왔으면 그 거래처의 이름이에요. 이 거래처는 늘 넣던 이름 그대로라 다시 묻지 않아요.
#[test]
fn a_new_name_of_another_supplier_is_not_asked_here() {
    let c = twin_table();
    let (old, new) = ("SM-S942N_256G 블랙", "SM-S942N_256G-NEW 블랙");
    let ask = |supplier: i64| what(&ask_from(&c, supplier, "samsung", "S26 256 블랙"));
    let (asked, usual) = ((None, None), by(old, "supplier"));
    stocked_by(&c, 1, old, "hand");
    c.execute("INSERT INTO model_names(model_name, capacity) VALUES ('SM-S942N_256G-NEW', '256G')", []).unwrap();
    add_colour(&c, "SM-S942N_256G-NEW", "블랙");
    assert_eq!(ask(1), asked, "아직 누구의 이름인지 몰라요");
    // 거래처를 안 적은 묶음의 폰과 반려한 폰은 누구의 이름인지 말해 주지 않아요
    arrive(&c, 30, Some(new), "state = 'pending'");
    came_from(&c, 2, new, "state = 'rejected'");
    assert_eq!(ask(1), asked);
    came_from(&c, 2, new, "state = 'pending'");
    assert_eq!(ask(1), usual);
    // 그 묶음의 거래처를 바로잡는 중이면 그 묶음의 폰은 아직 누구의 것도 아니에요
    let last = c.query_row("SELECT batch_id FROM units ORDER BY unit_id DESC LIMIT 1", [], |r| r.get::<_, String>(0));
    let again = Ask { supplier: Some(1), ..named("samsung", "S26 256 블랙") };
    let f = Finder::new(T0).apart_from(&last.unwrap()).resolve(&c, &again).unwrap();
    assert_eq!(what(&f), asked);
    // 이 거래처의 폰도 그 이름으로 들어왔으면 이름을 바꿨을 수 있어요
    came_from(&c, 1, new, "state = 'pending'");
    assert_eq!(ask(1), asked);
}

/// [확인]한 뒤에 묶음의 거래처를 고쳤으면 그 폰의 이름은 앞 거래처의 것일 수 있어요. 새 거래처의 이름으로 세지 않아요.
#[test]
fn a_supplier_corrected_after_confirm_does_not_count() {
    let c = twin_table();
    let ask = |supplier: i64| what(&ask_from(&c, supplier, "apple", SILVER));
    let edited = |field: &str| logged(&c, "batch_edited", &format!(r#"{{"field":"{field}","before":1,"after":2}}"#));
    // 확인하기 전에 고친 것은 확인한 사람이 봤어요
    stocked(&c, 1, UIP, 1);
    logged(&c, "batch_registered", r#"{"name_how":"hand"}"#);
    edited("supplier_id");
    assert_eq!(ask(1), (None, None), "아직 확인 전이에요");
    logged(&c, "batch_confirmed", "null");
    assert_eq!(ask(1), by(UIP, "supplier"));
    stocked_by(&c, 2, UIP, "hand");
    edited("note");
    assert_eq!(ask(2), by(UIP, "supplier"), "비고만 고쳤어요");
    edited("supplier_id");
    assert_eq!(ask(2), (None, None));
    // 그 뒤에 사람이 이름을 다시 붙이면 이 거래처의 이름이에요
    logged(&c, "model_bound", r#"{"before":1,"after":2}"#);
    assert_eq!(ask(2), by(UIP, "supplier"));
    // 앞의 같은 글로 온 폰도 그래요
    let set = format!("confirmed_at = 1000, name_text = '{SILVER}', name_key = '{}'", key_of(SILVER).unwrap());
    came_from(&c, 3, UIP, &set);
    logged(&c, "batch_registered", r#"{"name_how":"hand"}"#);
    logged(&c, "batch_confirmed", "null");
    assert_eq!(ask(3), by(UIP, "supplier"));
    edited("supplier_id");
    assert_eq!(ask(3), (None, None));
}

/// 꼬리가 기종의 말(`-PRO` · `-LTE`)이면 같은 폰의 다른 이름이 아니에요.
#[test]
fn a_tail_that_names_another_phone_is_not_a_twin() {
    let c = table(&[
        ("UIP17-256", None, None, &["블랙"]),
        ("UIP17-256-PRO", None, None, &["블랙"]),
        ("SM-L330N_44MM", Some("갤럭시 워치8 44mm"), None, &["블랙"]),
        ("SM-S942N_256G", None, None, &["블랙"]),
        ("SM-S942N_256G-5G", None, None, &["블랙"]),
    ]);
    stocked(&c, 1, "UIP17-256-PRO 블랙", 3);
    stocked(&c, 1, "SM-S942N_256G-5G 블랙", 3);
    for (brand, text, want) in [
        ("apple", "아이폰 17 256 블랙", "UIP17-256 블랙"),
        ("samsung", "S26 256 블랙", "SM-S942N_256G 블랙"),
    ] {
        let f = ask_from(&c, 1, brand, text);
        assert_eq!((what(&f), f.by_supplier), (by(want, "name"), false), "{text:?}");
    }
}

/// 기억한 글은 어느 폰의 어느 색인지까지만 말해요: 다른 거래처의 폰에서 배웠을 수 있어요. 이름은 거래처의 평소이고, 거래처로 모르거나
/// 섞여 있으면 그 색의 이름들 가운데 물어요.
#[test]
fn a_remembered_text_yields_to_the_suppliers_usual_name() {
    let c = twin_table();
    stocked(&c, 1, AIP, 2);
    stocked(&c, 2, UIP, 1);
    stocked(&c, 2, AIP, 1);
    let teach = |text: &str, want: &str| {
        put_text(&c, &key_of(text).unwrap(), text, id_of(&c, want)).unwrap();
    };
    for (text, taught, other) in [
        (SILVER, UIP, AIP),
        // 표의 이름만으로는 못 읽는 글도 사람이 가르친 폰의 이름이 여럿이면 같아요
        (
            "17프로 256 하늘색",
            "UIP17PR-256 딥 블루",
            "AIP17PR-256 딥 블루",
        ),
    ] {
        teach(text, taught);
        let ask = |supplier: i64| ask_from(&c, supplier, "apple", text);
        for f in [ask(9), find(&c, "apple", text)] {
            assert_eq!((what(&f), f.by_supplier), ((None, None), true), "{text:?}");
            assert_eq!(cands(&f)[..2], [taught, other], "{text:?}");
            assert_eq!(f.phone, Some(id_of(&c, taught)), "어느 폰의 어느 색인지는 알아요: {text:?}");
        }
        let f = ask(1);
        assert_eq!(what(&f), by(other, "supplier"), "{text:?}");
        assert_eq!(cands(&f), [taught], "{text:?}");
        let f = ask(2);
        assert_eq!(what(&f), (None, None), "섞여 있어요: {text:?}");
        assert_eq!(cands(&f)[0], taught, "{text:?}");
    }
    // 그 이름에 없는 색을 가르친 글이면 그 이름 + 그 색을 권해요
    teach("17프로 256 새벽빛", "UIP17PR-256 코스믹 오렌지");
    let f = ask_from(&c, 1, "apple", "17프로 256 새벽빛");
    assert_eq!(what(&f), (None, None));
    let new = f.suggest.map(|s| (s.model_name, s.colour)).unwrap();
    assert_eq!(new.0, "AIP17PR-256 (아이폰 17 프로 256G)");
    assert_eq!(new.1, "코스믹 오렌지");
    // 사람이 글과 다른 폰이라고 한 글은 그 폰이에요
    let odd = "아이폰 17 프로 256 딥블루";
    teach(odd, "UIP17PM-256 딥 블루");
    let f = ask_from(&c, 1, "apple", odd);
    assert_eq!(what(&f), by("UIP17PM-256 딥 블루", "text"));
    // 이름이 하나뿐인 폰을 가르친 글은 지금 그대로예요
    let plain = "17맥스 256 하늘색";
    teach(plain, "UIP17PM-256 딥 블루");
    let f = ask_from(&c, 1, "apple", plain);
    assert_eq!((what(&f), f.by_supplier), (by("UIP17PM-256 딥 블루", "text"), false));
}

/// 기억한 글은 글의 말보다 먼저예요. 이름이 여럿인 폰을 가르친 글도 그래요: 글에 적힌 색이 달라도 가르친 색의 이름들 가운데 묻고, 그 거래처의
/// 폰에 사람이 고른 이름이 있으면 그 이름이에요.
#[test]
fn a_remembered_text_tells_the_colour_of_a_phone_with_many_names() {
    let c = twin_table();
    let (uip, aip) = ("UIP17PR-256 딥 블루", "AIP17PR-256 딥 블루");
    put_text(&c, &key_of(SILVER).unwrap(), SILVER, id_of(&c, uip)).unwrap();
    let boxed = |supplier: i64| {
        let ask = Ask { supplier: Some(supplier), ..with_gtin(GTIN, Some(SILVER)) };
        look(&c, &ask)
    };
    let two = |f: &Found| {
        assert_eq!((what(f), f.by_supplier), ((None, None), true));
        let mut two = cands(f)[..2].to_vec();
        two.sort();
        two
    };
    let f = ask_from(&c, 9, "apple", SILVER);
    assert_eq!((two(&f), f.phone), (vec![aip.to_string(), uip.to_string()], Some(id_of(&c, uip))));
    // 바코드가 같은 색이라고 하면 이름만 몰라요. 다른 색이라고 하면 둘 다 보여 줘요
    bind(&c, GTIN, aip);
    let f = boxed(9);
    assert_eq!((two(&f), f.phone), (vec![aip.to_string(), uip.to_string()], Some(id_of(&c, aip))));
    bind(&c, GTIN, UIP);
    let f = boxed(9);
    assert_eq!((what(&f), f.phone), ((None, None), None));
    assert_eq!(cands(&f)[..3], [UIP, uip, aip]);
    // 이 거래처의 같은 글에 사람이 고른 이름
    let set = format!("state = 'pending', name_text = '{SILVER}', name_key = '{}'", key_of(SILVER).unwrap());
    came_from(&c, 9, aip, &set);
    assert_eq!(what(&ask_from(&c, 9, "apple", SILVER)), by(aip, "recent"));
    assert_eq!(two(&ask_from(&c, 8, "apple", SILVER)), [aip, uip]);
}

/// 90일 안의 같은 글은 어느 폰인지까지만 말해요. 이름은 그 거래처의 것이에요.
#[test]
fn phones_with_the_same_text_tell_the_phone_not_the_name() {
    let c = twin_table();
    // 줄임말은 표의 이름만으로는 못 정해요
    let short = "17P 256 실버";
    for text in [SILVER, short] {
        c.execute("UPDATE units SET deleted = 1", []).unwrap();
        let ask = |supplier: i64| ask_from(&c, supplier, "apple", text);
        let key = key_of(text).unwrap();
        // 1번 거래처에서 와서 아직 확인 대기인 폰
        let set = format!("state = 'pending', name_text = '{text}', name_key = '{key}'");
        came_from(&c, 1, UIP, &set);
        assert_eq!(what(&ask(1)), by(UIP, "recent"), "{text:?}");
        for f in [ask(2), find(&c, "apple", text)] {
            assert_eq!(what(&f), (None, None), "{text:?}");
            assert_eq!(cands(&f)[..2], [UIP, AIP], "{text:?}");
            assert!(f.by_supplier, "{text:?}");
        }
        stocked(&c, 2, "AIP17PR-256 딥 블루", 1);
        let f = ask(2);
        assert_eq!(what(&f), by(AIP, "supplier"), "{text:?}");
        assert_eq!(cands(&f), [UIP], "{text:?}");
        // 두 이름으로 왔던 글이어도 다른 이름은 한 번씩만 보여요
        came_from(&c, 3, AIP, &set);
        assert_eq!(cands(&ask(2)), [UIP], "{text:?}");
        // 그 거래처의 폰이 여러 이름이면 물어요
        stocked(&c, 2, UIP, 1);
        assert_eq!(what(&ask(2)), (None, None), "{text:?}");
    }
    // 앞의 폰의 색이 그 거래처의 이름에 없으면, 다른 이름을 고르지 않고 그 이름으로 새 색을 만들자고 해요
    let text = "17P 256 코스믹오렌지";
    let key = key_of(text).unwrap();
    let set = format!("state = 'pending', name_text = '{text}', name_key = '{key}'");
    came_from(&c, 1, "UIP17PR-256 코스믹 오렌지", &set);
    stocked(&c, 4, AIP, 1);
    let f = ask_from(&c, 4, "apple", text);
    assert_eq!((what(&f), cands(&f)[0].as_str()), ((None, None), "UIP17PR-256 코스믹 오렌지"));
    let new = f.suggest.map(|s| (s.model_name, s.colour));
    let name = "AIP17PR-256 (아이폰 17 프로 256G)";
    assert_eq!(new, Some((name.to_string(), "코스믹 오렌지".to_string())));
}

/// 같은 글이 서로 다른 폰 · 다른 색으로 왔으면, 그 가운데 하나만 이름이 여럿이거나 하나만 그 거래처의 이름에 있어도 물어요.
#[test]
fn the_same_text_that_came_as_two_phones_asks() {
    let mut rows = PHONES.to_vec();
    let more: [Phone; 2] = [
        ("AIP16PR-128 (아이폰 16 프로 128G)", None, None, &["블랙 티타늄"]),
        ("AIP17PR-256 (아이폰 17 프로 256G)", None, None, &["실버", "딥 블루"]),
    ];
    rows.extend(more);
    let c = table(&rows);
    add_colour(&c, "UIP17PR-256 (아이폰 17 프로 256G)", "미스트 블루");
    let came = |supplier: i64, text: &str, want: &str| {
        let key = key_of(text).unwrap();
        let set = format!("state = 'pending', name_text = '{text}', name_key = '{key}'");
        came_from(&c, supplier, want, &set);
    };
    // 16P는 프로로도 플러스로도 왔어요. 이름이 둘인 것은 프로뿐이에요
    let text = "16P 128 블랙";
    came(2, text, "UIP16PL-128 블랙");
    assert_eq!(what(&ask_from(&c, 9, "apple", text)), by("UIP16PL-128 블랙", "recent"));
    came(1, text, "UIP16PR-128 블랙 티타늄");
    stocked(&c, 3, "AIP16PR-128 블랙 티타늄", 1);
    for supplier in [1, 2, 3, 9] {
        let f = ask_from(&c, supplier, "apple", text);
        assert_eq!(what(&f), (None, None), "{supplier}");
        assert!(cands(&f).contains(&"UIP16PL-128 블랙".to_string()), "{supplier}");
    }
    // 블루는 딥 블루로도 미스트 블루로도 왔어요. 그 거래처의 이름에는 딥 블루만 있어요
    let text = "17P 256 블루";
    stocked(&c, 4, "AIP17PR-256 실버", 1);
    came(1, text, "UIP17PR-256 딥 블루");
    let deep = by("AIP17PR-256 딥 블루", "supplier");
    assert_eq!(what(&ask_from(&c, 4, "apple", text)), deep);
    came(1, text, "UIP17PR-256 미스트 블루");
    let f = ask_from(&c, 4, "apple", text);
    assert_eq!((what(&f), f.suggest), ((None, None), None));
}

/// 상품 바코드는 어느 폰의 어느 색인지까지만 말해요. 이름이 여럿인 폰이면 이름은 글이, 글이 안 말하면 거래처가 정해요. 바코드에 처음 붙은
/// 이름이 모든 거래처의 이름이 되면 안 돼요.
#[test]
fn a_barcode_tells_the_phone_and_the_supplier_the_name() {
    let c = twin_table();
    add_colour(&c, "UIP17PR-256 (아이폰 17 프로 256G)", "가상 핑크");
    bind(&c, GTIN, UIP);
    stocked(&c, 1, AIP, 1);
    stocked(&c, 2, AIP, 1);
    stocked(&c, 2, UIP, 1);
    let ask = |supplier: Option<i64>, text: Option<&str>| {
        let ask = Ask {
            supplier,
            ..with_gtin(GTIN, text)
        };
        look(&c, &ask)
    };
    let short = Some("아이폰 17 프로");
    for text in [None, Some(""), Some("실버"), short, Some("17P 256"), Some(SILVER)] {
        let f = ask(Some(1), text);
        assert_eq!((what(&f), cands(&f)), (by(AIP, "supplier"), vec![UIP.to_string()]), "{text:?}");
        assert!(f.by_supplier, "{text:?}");
        // 섞어 넣던 곳, 처음 오는 곳, 거래처를 모를 때는 그 색의 이름들 가운데 물어요
        for supplier in [Some(2), Some(9), None] {
            let f = ask(supplier, text);
            assert_eq!((what(&f), f.by_supplier), ((None, None), true), "{supplier:?} {text:?}");
            assert_eq!(cands(&f)[..2], [UIP, AIP], "{supplier:?} {text:?}");
        }
    }
    // 글이 이름까지 말하면 그 이름이에요
    for supplier in [Some(1), Some(9), None] {
        assert_eq!(what(&ask(supplier, Some(UIP))), by(UIP, "gtin"), "{supplier:?}");
        assert_eq!(what(&ask(supplier, Some(AIP))), by(AIP, "name"), "{supplier:?}");
    }
    // 바코드는 실버인데 글은 딥 블루예요
    let f = ask(Some(1), Some("아이폰 17 프로 256 딥블루"));
    assert_eq!(what(&f), (None, None));
    assert_eq!(cands(&f)[..2], [UIP, "AIP17PR-256 딥 블루"]);

    // 그 거래처의 이름에 그 색이 아직 없어요
    bind(&c, GTIN, "UIP17PR-256 가상 핑크");
    for text in [None, short] {
        let f = ask(Some(1), text);
        assert_eq!((what(&f), f.by_supplier), ((None, None), true), "{text:?}");
        assert_eq!(cands(&f)[0], "UIP17PR-256 가상 핑크", "{text:?}");
        let new = f.suggest.unwrap();
        assert_eq!(new.model_name, "AIP17PR-256 (아이폰 17 프로 256G)", "{text:?}");
        assert_eq!(new.colour, "가상 핑크", "{text:?}");
    }

    // 꼬리(`-NEW`)만 더 붙은 이름도 같아요. 거래처를 모르면 그 통신사의 이름이 앞이에요
    bind(&c, GTIN, "SM-S948N_256G-NEW 블랙");
    stocked(&c, 1, "SM-S948N_256G 화이트", 1);
    came_from(&c, 3, "SM-S948N_256G 블랙", "carrier = 'KT', confirmed_at = 1000");
    let ask = |supplier: i64, text: Option<&str>| {
        let ask = Ask {
            brand: "samsung",
            supplier: Some(supplier),
            carrier: Some("KT"),
            ..with_gtin(GTIN, text)
        };
        look(&c, &ask)
    };
    for text in [None, Some("S26 울트라 256 블랙")] {
        assert_eq!(what(&ask(1, text)), by("SM-S948N_256G 블랙", "supplier"), "{text:?}");
        let f = ask(9, text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(cands(&f)[..2], ["SM-S948N_256G 블랙", "SM-S948N_256G-NEW 블랙"], "{text:?}");
    }
}

/// 아직 기억하지 않은 바코드가 두 거래처에서 다른 이름으로 들어왔어도, 어느 폰의 어느 색인지는 알아요.
#[test]
fn phones_with_the_same_barcode_tell_the_phone_not_the_name() {
    let c = twin_table();
    let boxed = format!("gtin = '{GTIN}', confirmed_at = 1000 + unit_id");
    came_from(&c, 1, AIP, &boxed);
    came_from(&c, 2, UIP, &boxed);
    let ask = |supplier: i64, text: Option<&str>| {
        let ask = Ask {
            supplier: Some(supplier),
            ..with_gtin(GTIN, text)
        };
        look(&c, &ask)
    };
    for text in [None, Some("아이폰 17 프로 256"), Some("실버")] {
        for (supplier, name) in [(1, AIP), (2, UIP)] {
            let f = ask(supplier, text);
            assert_eq!((what(&f), f.by_supplier), (by(name, "supplier"), true), "{text:?}");
        }
        let f = ask(9, text);
        assert_eq!((what(&f), f.by_supplier), ((None, None), true), "{text:?}");
        let mut two = cands(&f)[..2].to_vec();
        two.sort();
        assert_eq!(two, [AIP, UIP], "{text:?}");
    }
    // 번호는 갤럭시예요. 이름을 물을 것이 아니라 줄이 밀린 거예요
    let shifted = || {
        let ask = Ask {
            brand: "samsung",
            supplier: Some(9),
            ..with_gtin(GTIN, None)
        };
        let f = look(&c, &ask);
        assert_eq!((what(&f), f.kind_warn), ((None, None), true), "{f:?}");
    };
    shifted();
    // 같은 바코드가 다른 색으로도 왔으면 거래처를 알아도 물어요
    came_from(&c, 1, "AIP17PR-256 딥 블루", &boxed);
    for supplier in [1, 2, 9] {
        assert_eq!(what(&ask(supplier, None)), (None, None), "{supplier}");
    }
    // 바코드를 기억한 뒤에도 갈래가 다르면 알려요
    bind(&c, GTIN, AIP);
    shifted();
}

/// 거래처로 모르면 묻되, 그 통신사로 늘 들어오던 이름이 맨 앞이에요. 통신사로 고르지는 않아요.
#[test]
fn the_usual_name_of_the_carrier_only_leads() {
    let c = twin_table();
    for (supplier, want, carrier) in [(1, AIP, "KT"), (2, UIP, "SKT"), (3, AIP, "LG U+"), (3, UIP, "LG U+")] {
        let set = format!("confirmed_at = 1000 + unit_id, carrier = '{carrier}'");
        came_from(&c, supplier, want, &set);
    }
    let first = |supplier: Option<i64>, carrier: &str, text: &str| {
        let ask = Ask {
            supplier,
            carrier: Some(carrier),
            ..named("apple", text)
        };
        let f = look(&c, &ask);
        assert_eq!(what(&f), (None, None), "{carrier} {text:?}");
        cands(&f)[0].clone()
    };
    // 어느 폰인지 덜 말한 글(`17P`는 플러스일 수도 있어요)도 같아요
    for text in [SILVER, "17P 256 실버"] {
        for supplier in [None, Some(3), Some(9)] {
            assert_eq!(first(supplier, "KT", text), AIP, "{supplier:?} {text}");
            assert_eq!(first(supplier, "SKT", text), UIP, "{supplier:?} {text}");
        }
        first(None, "LG U+", text);
        first(None, "unknown", text);
    }
    // 그 거래처의 이름이 통신사의 것보다 먼저예요
    assert_eq!(first(Some(1), "SKT", "17P 256 실버"), AIP);
    assert_eq!(first(Some(2), "KT", "17P 256 실버"), UIP);
}

/// 색을 안 적어서 물을 때도 그 거래처의 이름이 먼저예요. 이름마다 색이 많아도 보여 주는 여덟 개 밖으로 밀리지 않아요.
#[test]
fn the_usual_name_leads_when_the_colour_is_asked() {
    let c = twin_table();
    let uip = "UIP17PR-256 (아이폰 17 프로 256G)";
    for colour in ["블랙", "화이트", "블루", "그린", "핑크", "퍼플"] {
        add_colour(&c, uip, colour);
    }
    stocked(&c, 1, AIP, 1);
    stocked(&c, 2, UIP, 1);
    came_from(&c, 3, AIP, "confirmed_at = 1000, carrier = 'KT'");
    let mine = |supplier: i64, carrier: &str| {
        let ask = Ask {
            supplier: Some(supplier),
            carrier: Some(carrier),
            ..named("apple", "아이폰 17 프로 256")
        };
        let f = look(&c, &ask);
        assert_eq!((what(&f), f.candidates.len()), ((None, None), 8));
        let first = &cands(&f)[..2];
        ["AIP", "UIP"].map(|lead| first.iter().all(|name| name.starts_with(lead)))
    };
    assert_eq!(mine(1, "SKT"), [true, false]);
    assert_eq!(mine(2, "KT"), [false, true], "거래처가 먼저예요");
    assert_eq!(mine(9, "KT"), [true, false], "모르는 거래처면 통신사예요");
}

/// 표에 없는 색 말로 물을 때도 그래요. 꼬리(`-NEW`)만 더 붙은 이름이 후보에서 통째로 빠지면, 늘 그 이름으로 넣던 거래처의 폰에 다른 이름을 고르게 돼요.
#[test]
fn the_usual_name_leads_when_the_colour_is_not_in_the_table() {
    let c = twin_table();
    let (old, new) = ("SM-S948N_256G", "SM-S948N_256G-NEW");
    stocked(&c, 1, "SM-S948N_256G 블랙", 1);
    stocked(&c, 2, "SM-S948N_256G-NEW 블랙", 1);
    for text in ["S26 울트라 256 퍼플", "S26 울트라 256 그린", "SM-S948N 256 네이비"] {
        for (supplier, names) in [(1, [old, new]), (2, [new, old])] {
            let f = ask_from(&c, supplier, "samsung", text);
            assert_eq!(what(&f), (None, None), "{supplier} {text:?}");
            let mut shown: Vec<&str> = f.candidates.iter().map(|m| m.model_name.as_str()).collect();
            shown.dedup();
            assert_eq!(shown, names, "{supplier} {text:?}");
            assert_eq!(f.suggest.unwrap().model_name, names[0], "{supplier} {text:?}");
        }
        let f = ask_from(&c, 9, "samsung", text);
        assert!(f.candidates.iter().any(|m| m.model_name == new), "처음 온 거래처: {text:?}");
    }
}

/// 평소 이름이 앞이어도 색이 먼저예요: 글이 말하는 색, 그다음 같은 글로 왔던 폰의 색, 그 색 안에서 그 거래처(모르면 통신사)의 이름.
#[test]
fn the_colour_comes_before_the_usual_name() {
    let c = twin_table();
    let carrier = |c: &Connection, supplier: i64, want: &str, carrier: &str| {
        let set = format!("confirmed_at = 1000 + unit_id, carrier = '{carrier}'");
        came_from(c, supplier, want, &set);
    };
    let ask = |supplier: i64, carrier: &str, brand: &str, text: &str| {
        let ask = Ask {
            supplier: Some(supplier),
            carrier: Some(carrier),
            ..named(brand, text)
        };
        let f = look(&c, &ask);
        assert_eq!(what(&f), (None, None), "{supplier} {carrier} {text:?}");
        f
    };
    // 민트는 `-NEW`에만 있는데 늘 들어오던 이름은 꼬리 없는 것이에요
    add_colour(&c, "SM-S948N_256G-NEW", "민트");
    carrier(&c, 1, "SM-S948N_256G 블랙", "KT");
    let text = "S26 울트라 256 민트";
    for supplier in [1, 9] {
        let f = ask(supplier, "KT", "samsung", text);
        assert_eq!(cands(&f)[0], "SM-S948N_256G-NEW 민트", "{supplier}");
    }
    let new = ask(1, "KT", "samsung", text).suggest.unwrap();
    assert_eq!((new.model_name.as_str(), new.colour.as_str()), ("SM-S948N_256G", "민트"));

    // 색을 거래처만의 말로 적은 글: 앞의 폰의 색을 이 거래처의 이름으로 먼저 보여 줘요
    let text = "17프로 256 새벽빛";
    let key = key_of(text).unwrap();
    let set = format!("state = 'pending', name_text = '{text}', name_key = '{key}'");
    came_from(&c, 3, "UIP17PR-256 딥 블루", &set);
    carrier(&c, 2, AIP, "SKT");
    carrier(&c, 5, UIP, "LG U+");
    let two = ["AIP17PR-256 딥 블루", "UIP17PR-256 딥 블루"];
    for (supplier, carrier, want) in [(2, "KT", two), (9, "SKT", two), (5, "SKT", [two[1], two[0]])] {
        assert_eq!(cands(&ask(supplier, carrier, "apple", text))[..2], want, "{supplier}");
    }
    // 기억한 글의 색도 그래요: 거래처의 폰이 섞여 있으면 통신사의 이름이 앞이에요
    let text = "17프로 256 하늘색";
    let key = key_of(text).unwrap();
    put_text(&c, &key, text, id_of(&c, "UIP17PR-256 딥 블루")).unwrap();
    carrier(&c, 6, UIP, "LG U+");
    carrier(&c, 6, AIP, "LG U+");
    assert_eq!(cands(&ask(6, "SKT", "apple", text))[..2], two);
}

/// 이름이 여럿인 폰의 글은 저절로 기억하지 않아요: 다른 거래처의 같은 글까지 그 이름이 돼요. 글이 이름까지 말하면 기억해요.
#[test]
fn a_text_that_cannot_tell_the_name_is_not_learned() {
    let c = twin_table();
    for (brand, text, want, learned) in [
        ("apple", SILVER, UIP, false),
        ("apple", SILVER, AIP, false),
        ("apple", "17P 256 실버", UIP, false),
        ("apple", "17프로 256 자급 실버", UIP, false),
        ("apple", "UIP17PR-256 실버", UIP, true),
        // 표에 없는 코드 조각도 앞 글자는 이름을 말해요
        ("apple", "UIP17P 256 실버", UIP, true),
        ("apple", "UIP17P 256 실버", AIP, false),
        ("apple", "17맥스 256 실버", "UIP17PM-256 실버", true),
        ("samsung", "S26U 256 블랙", "SM-S948N_256G 블랙", false),
        ("samsung", "S26U 256 블랙", "SM-S948N_256G-NEW 블랙", false),
        ("samsung", "S26U NEW 256 블랙", "SM-S948N_256G-NEW 블랙", true),
        ("samsung", "S26U 256 블랙 NEW", "SM-S948N_256G-NEW 블랙", false),
        ("samsung", "S26U 256 블랙 NEW", "SM-S948N_256G 블랙", false),
        // 그 폰의 이름이 하나뿐이면 NEW가 무슨 뜻이든 사람이 고른 그 폰이에요
        ("samsung", "S26 256 블랙 NEW", "SM-S942N_256G 블랙", true),
        ("samsung", "SM-S948N_256G 블랙", "SM-S948N_256G 블랙", true),
        ("samsung", "SM-S948N 256 블랙", "SM-S948N_256G 블랙", false),
        ("samsung", "S26U 512 블랙", "SM-S948N_512G 블랙", true),
        ("apple", "아이폰 17 256 블랙", "UIP17-256 블랙", false),
        ("apple", "아이폰 17 2026 256 블랙", "UIP17-256-NP 블랙", true),
    ] {
        assert_eq!(learns(&c, brand, text, want), learned, "{text:?} → {want}");
    }
}

#[test]
fn candidates_are_names_first_then_the_newest_and_at_most_eight() {
    let c = table(PHONES);
    // 오래된 것부터: 갤럭시도 섞여 있어요
    for (days, want) in [
        (40, "UIP17PR-256 실버"),
        (30, "UIP17PR-256 딥 블루"),
        (20, "UIP16-128 핑크"),
        (12, "SM-S942N_256G 블랙"),
        (10, "UIP17PR-512 실버"),
        (5, "UIP17PM-256 딥 블루"),
    ] {
        arrive(&c, days, Some(want), "gtin = NULL");
    }
    // 이름이 맞는 것(용량을 몰라요) 가운데 최근에 들어온 것 먼저, 안 들어온 것은 뒤
    assert_eq!(
        cands(&find(&c, "apple", "UIP17PR 실버")),
        ["UIP17PR-512 실버", "UIP17PR-256 실버", "UIP17PR-1T 실버"]
    );
    // 이름이 없으면 그 갈래의 최근 것
    let f = look(&c, &with_gtin(GTIN, None));
    assert_eq!(
        cands(&f),
        [
            "UIP17PM-256 딥 블루",
            "UIP17PR-512 실버",
            "UIP16-128 핑크",
            "UIP17PR-256 딥 블루",
            "UIP17PR-256 실버"
        ]
    );
    // 색만 적었으면 그 색만
    assert_eq!(
        cands(&find(&c, "apple", "딥블루")),
        ["UIP17PM-256 딥 블루", "UIP17PR-256 딥 블루"]
    );
    // 용량만 적었으면 다른 용량은 빼요
    assert_eq!(cands(&find(&c, "apple", "128")), ["UIP16-128 핑크"]);
    // 이름이 맞는 줄에 그 색이 없으면 그 줄의 색들을 줘요(실버가 있는 17 프로를 보여 주지 않아요)
    let f = find(&c, "apple", "아이폰 17 256 실버");
    let all = cands(&f);
    assert_eq!(all.len(), 5);
    assert!(all.iter().all(|x| x.starts_with("UIP17-256 ")), "{all:?}");
    assert_eq!(f.suggest.unwrap().colour, "실버");
    // 많아도 여덟
    let all = cands(&find(&c, "samsung", "S26"));
    assert_eq!(all.len(), CANDIDATES_MAX);
    assert_eq!(all[0], "SM-S942N_256G 블랙");
}

#[test]
fn only_texts_that_say_colour_and_capacity_are_kept() {
    let hit = |name: &str, pet: Option<&str>, colour: &str, capacity: Option<&str>| ModelHit {
        model_id: 1,
        matched_kind: "model_id",
        model_name: name.to_string(),
        pet_name: pet.map(str::to_string),
        colour: colour.to_string(),
        capacity: capacity.map(str::to_string),
    };
    let pro = hit(
        "UIP17PR-256 (아이폰 17 프로 256G)",
        Some("아이폰 17 프로 256G"),
        "딥 블루",
        Some("256GB"),
    );
    for text in [
        "UIP17PR-256 딥블루",
        "17프로 256 블루",
        "17P 256G 블루",
        "MG6K4KH/A",
        "UIP17PR-256 리퍼 딥블루",
        "17 프로 자급 256 파랑",
    ] {
        assert!(pins(text, &pro), "{text:?}");
    }
    for text in [
        "UIP17PR-256",
        "UIP17PR 딥블루",
        "UIP17PR-512 딥블루",
        "UIP17PR-256 리퍼",
        "UIP17PR-256 실버 딥블루",
        "UIP17PR-256 새벽빛",
        "17프로 256 네이비",
        "17 프로 자급 256 청",
        "딥블루 256",
        "새벽빛",
        "안녕하세요 256 딥블루",
        "17 프로 256/512 딥블루",
    ] {
        assert!(!pins(text, &pro), "{text:?}");
    }
    // 이름이 모르는 말뿐인 모델은 그 말을 다 적은 글만이에요
    let mi = hit("샤오미 14T 256G", None, "블랙", None);
    assert!(pins("샤오미 14T 256 블랙", &mi) && pins("14T 샤오미 256G 블랙", &mi));
    for text in [
        "14T 256 블랙",
        "샤오미 256 블랙",
        "샤오미 14T 프로 256 블랙",
    ] {
        assert!(!pins(text, &mi), "{text:?}");
    }
    // 용량이 안 적힌 모델명이어도 용량을 둘 말한 글은 아니에요
    let bare = hit("아이폰 17 프로", None, "딥 블루", None);
    assert!(pins("17 프로 256 딥블루", &bare));
    assert!(!pins("17 프로 256/512 딥블루", &bare));
    let galaxy = hit("SM-S942N_256G", None, "티타늄 블랙", None);
    assert!(pins("SM-S942NZKEKOO", &galaxy));
    assert!(pins("S26 256 블랙", &galaxy));
    // 여러 색에 붙는 말만으로는 어느 색인지 몰라요
    assert!(!pins("S26 256 티타늄", &galaxy));
    assert!(!pins("SMS942EV", &galaxy));
    // 용량이 없는 물건
    let buds = hit("SM-R530N", Some("갤럭시 버즈3"), "화이트", None);
    assert!(pins("버즈3 화이트", &buds));
    assert!(!pins("버즈3", &buds));
    // 덧말은 색이 아니에요
    let np = hit("UIP17-256-NP", None, "블랙", None);
    assert!(pins("UIP17-256-NP 블랙", &np));
    assert!(!pins("UIP17-256-NP", &np));
    // 다른 만든 곳을 말하는 글(시트의 줄이 밀렸어요)
    let black = hit("SM-S942N_256G", None, "블랙", None);
    for text in ["아이폰 18 프로 256 블랙", "UIP18PR-256 블랙", "MG6K4KH/A"] {
        assert!(!pins(text, &black), "{text:?}");
    }
    for text in [
        "갤럭시 S27 256 딥블루",
        "S27 256 딥블루",
        "SM-S942N 256 딥블루",
        "SM-S942NZKEKOO",
    ] {
        assert!(!pins(text, &pro), "{text:?}");
    }
}

/// 모델 2,000줄에 서로 다른 글 500줄. 디버그 빌드에 다른 일과 같이 도는 기계라 넉넉히 봐요(놓아 둔 빌드는 1초 안).
#[test]
fn two_thousand_models_and_five_hundred_texts_are_quick() {
    let mut c = Connection::open_in_memory().unwrap();
    schema::migrate(&mut c).unwrap();
    let kinds = ["", "PR", "PM", "PL"];
    let words = ["", " 프로", " 프로맥스", " 플러스"];
    let tx = c.transaction().unwrap();
    let mut names = 0;
    // 32와 64는 용량으로 읽혀요
    let gens: Vec<usize> = (10..72).filter(|gen| ![32, 64].contains(gen)).collect();
    for gen in &gens {
        for (kind, word) in kinds.iter().zip(words) {
            for cap in [64, 128, 256, 512] {
                for galaxy in [false, true] {
                    names += 1;
                    let (name, pet) = if galaxy {
                        (
                            format!("SM-X{gen}{}N_{cap}G", names % 10),
                            format!("갤럭시 S{gen}{word} {cap}G"),
                        )
                    } else {
                        (
                            format!("UIP{gen}{kind}-{cap} (아이폰 {gen}{word} {cap}G)"),
                            format!("아이폰 {gen}{word} {cap}G"),
                        )
                    };
                    tx.execute(
                        "INSERT OR IGNORE INTO model_names(model_name, pet_name) VALUES (?1, ?2)",
                        params![name, pet],
                    )
                    .unwrap();
                    for colour in ["실버", "딥 블루", "코스믹 오렌지"] {
                        tx.execute(
                            "INSERT OR IGNORE INTO models(model_name_id, colour)
                             SELECT model_name_id, ?2 FROM model_names WHERE model_name = ?1",
                            params![name, colour],
                        )
                        .unwrap();
                    }
                }
            }
        }
    }
    tx.commit().unwrap();
    let start = std::time::Instant::now();
    let mut f = Finder::new(T0);
    let mut right = 0;
    for i in 0..500 {
        let (gen, cap) = (gens[i % 60], [64, 128, 256, 512][i % 4]);
        let text = format!("아이폰 {gen}{} {cap} 오렌지 {}", words[i / 60 % 4], i % 7);
        find_with(&mut f, &c, "apple", &text);
        let text = format!("아이폰 {gen}{} {cap} 오렌지", words[i / 60 % 4]);
        let hit = find_with(&mut f, &c, "apple", &text).model;
        right += usize::from(hit.is_some_and(|m| m.colour == "코스믹 오렌지"));
    }
    let took = start.elapsed();
    assert_eq!(right, 500);
    assert!(took.as_secs() < 15, "{took:?}");
    println!("모델 {names}줄, 글 1,000번: {took:?}");
}

// ───────── 새 눈 검토에서 찾은 것 ─────────

/// 사람이 `want`를 골랐을 때 그 글을 저절로 기억하는지(`naming.rs keys_for`와 같은 물음).
fn learns(c: &Connection, brand: &str, text: &str, want: &str) -> bool {
    let hit = models::by_id(c, id_of(c, want)).unwrap().unwrap();
    let mut f = Finder::new(T0);
    pins(text, &hit)
        && !f.fights(c, brand, text, hit.model_id).unwrap()
        && !f.other_names(c, brand, text, hit.model_id).unwrap()
}

/// 있는 모델명에 색을 더해요.
fn add_colour(c: &Connection, name: &str, colour: &str) {
    let sql = "INSERT INTO models(model_name_id, colour)
               SELECT model_name_id, ?2 FROM model_names WHERE model_name = ?1";
    assert_eq!(c.execute(sql, [name, colour]).unwrap(), 1);
}

/// 영문으로 **부르는** 이름(`S27+ 256`)은 코드가 아니에요. 코드로 보면 `+`가 사라져서 S27 글이 S27+로 저절로 들어가요.
#[test]
fn a_plus_in_a_hand_made_name_is_not_lost() {
    type Case = (
        &'static str,
        &'static str,
        &'static [&'static str],
        &'static [&'static str],
    );
    let cases: &[Case] = &[
        (
            "samsung",
            "S27+ 256",
            &[
                "S27+ 256 블랙",
                "S27 플러스 256G 블랙",
                "갤럭시 S27+ 256GB 블랙",
            ],
            &[
                "S27 256 블랙",
                "S27 256G 블랙",
                "갤럭시 S27 256 블랙",
                "S27 울트라 256 블랙",
            ],
        ),
        (
            "samsung",
            "S26+",
            &["S26+ 블랙", "갤럭시 S26 플러스 블랙"],
            &["S26 블랙", "S26 256 블랙", "갤럭시 S26 블랙"],
        ),
        (
            "samsung",
            "Galaxy S26+ 256GB",
            &["S26+ 256 블랙", "Galaxy S26+ 256GB Black"],
            &["S26 256 블랙", "Galaxy S26 256GB Black"],
        ),
        (
            "apple",
            "iPhone 16+ 128GB",
            &[
                "아이폰 16 플러스 128 블랙",
                "16+ 128 블랙",
                "iPhone 16+ 128GB 블랙",
            ],
            &[
                "아이폰 16 128 블랙",
                "16 128 블랙",
                "iPhone 16 128GB 블랙",
                "아이폰 16 프로 128 블랙",
            ],
        ),
        (
            "samsung",
            "Tab A9+ 64",
            &[
                "Tab A9+ 64 블랙",
                "탭 A9+ 64 블랙",
                "갤럭시 탭 A9 플러스 64G 블랙",
            ],
            &["Tab A9 64 블랙", "탭 A9 64 블랙", "갤럭시 탭 A9 64G 블랙"],
        ),
        (
            "samsung",
            "REDMI NOTE 14+ 256",
            &["Redmi Note 14+ 256 블랙"],
            &["Redmi Note 14 256 블랙"],
        ),
    ];
    for (brand, name, its, others) in cases {
        let c = table(&[(name, None, None, &["블랙"])]);
        let want = Some(format!("{name} 블랙"));
        for text in *its {
            assert_eq!(
                what(&find(&c, brand, text)),
                (want.clone(), Some("name")),
                "{name}: {text:?}"
            );
        }
        for text in *others {
            assert_eq!(
                what(&find(&c, brand, text)),
                (None, None),
                "{name}: {text:?}"
            );
        }
    }
    // 진짜 S26이 표에 있으면 그것이에요
    let c = table(&[
        ("SM-S942N_256G", None, None, &["블랙"]),
        ("S26+ 256", None, None, &["블랙"]),
    ]);
    let s26 = Some("SM-S942N_256G 블랙".to_string());
    let f = find(&c, "samsung", "S26 256 블랙");
    assert_eq!(what(&f), (s26, Some("name")));
    assert!(learns(&c, "samsung", "S26 256 블랙", "SM-S942N_256G 블랙"));
    assert!(!learns(&c, "samsung", "S26 256 블랙", "S26+ 256 블랙"));
}

/// 손으로 만든 짧은 이름 하나(`S26 256` 민트)가 그 세대의 글을 모두 붙잡으면 안 돼요: S26+ · 울트라는 저절로이고, 같은 폰의 이름이 둘이 된
/// S26은 색까지 맞는 모델이 맨 앞이에요(글은 기억하지 않고 거래처가 늘 넣던 이름을 따라가요).
#[test]
fn a_short_hand_made_name_does_not_hold_its_generation() {
    let c = table(&[
        ("SM-S942N_256G", None, None, &["블랙", "화이트"]),
        ("SM-S947N_256G", None, None, &["블랙", "화이트"]),
        ("SM-S948N_256G", None, None, &["블랙", "화이트"]),
        ("S26 256", None, None, &["민트"]),
    ]);
    for (text, want, sure) in [
        ("S26 256 블랙", "SM-S942N_256G 블랙", false),
        ("S26+ 256 블랙", "SM-S947N_256G 블랙", true),
        ("S26 울트라 256 블랙", "SM-S948N_256G 블랙", true),
    ] {
        let f = find(&c, "samsung", text);
        assert_eq!(picked(&f), sure.then(|| want.to_string()), "{text:?}");
        assert!(sure || cands(&f)[0] == want, "{text:?} {:?}", cands(&f));
        assert_eq!(f.suggest, None, "{text:?} 이미 있는 색이에요");
        assert_eq!(learns(&c, "samsung", text, want), sure, "{text:?}");
        assert!(!learns(&c, "samsung", text, "S26 256 민트"), "{text:?}");
    }
    let f = find(&c, "samsung", "S26 256 민트");
    assert_eq!((what(&f), cands(&f)[0].as_str()), ((None, None), "S26 256 민트"));
    // 이름이 똑같은 줄이 있으면 짧은 이름의 줄은 후보에도 안 와요
    let c = table(&[
        ("S27 256", None, None, &["블랙"]),
        ("S27 울트라 256", None, None, &["화이트"]),
        ("iPhone 18 Pro 256", None, None, &["실버"]),
        ("iPhone 18 Pro Max 256", None, None, &["블랙"]),
    ]);
    for (brand, text, want) in [
        (
            "samsung",
            "갤럭시 S27 울트라 256G 블랙",
            "S27 울트라 256 화이트",
        ),
        (
            "apple",
            "iPhone 18 Pro Max 256 실버",
            "iPhone 18 Pro Max 256 블랙",
        ),
    ] {
        let f = find(&c, brand, text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(cands(&f), [want], "{text:?}");
    }
    assert_eq!(
        what(&find(&c, "samsung", "갤럭시 S27 256G 블랙")),
        (Some("S27 256 블랙".to_string()), Some("name"))
    );
}

/// 시트의 줄이 밀린 폰 한 대로 잘못 배우지 않아요. 이름 표에 `5G`가 든 기종(A36 · A37)도 같아요.
#[test]
fn a_shifted_row_is_not_learned_for_5g_models_either() {
    let c = table(&[
        ("SM-A366N_128G", None, None, &["블랙"]),
        ("SM-A376N_128G", None, None, &["블랙"]),
        ("SM-A165N_128G", None, None, &["블랙"]),
        ("SM-A175N_128G", None, None, &["블랙"]),
    ]);
    let (a36, a37) = ("SM-A366N_128G 블랙", "SM-A376N_128G 블랙");
    for (text, right, wrong) in [
        ("A36 128 블랙", a36, a37),
        ("A36 5G 128 블랙", a36, a37),
        ("갤럭시 A37 128G 블랙", a37, a36),
        ("A16 LTE 128 블랙", "SM-A165N_128G 블랙", "SM-A175N_128G 블랙"),
    ] {
        assert!(learns(&c, "samsung", text, right), "{text:?} → {right}");
        assert!(!learns(&c, "samsung", text, wrong), "{text:?} → {wrong}");
    }
}

/// 이름 표에 없는 새 기종도 코드 · 용량 · 색이 맞으면 저절로예요. 글에 부르는 이름이 같이 적혀 있어도요.
#[test]
fn a_new_code_with_its_name_beside_it_is_found() {
    let c = table(&[
        ("SM-S952N_256G", None, None, &["블랙"]),
        ("SM-F731N_256G", None, None, &["민트"]),
        ("SM-S958N_256G", Some("갤럭시 S27 울트라"), None, &["블랙"]),
    ]);
    let s27 = Some("SM-S952N_256G 블랙");
    for (text, want) in [
        ("SM-S952N_256G 블랙", s27),
        ("SM-S952N_256G 갤럭시 S27 블랙", s27),
        ("갤럭시 S27 SM-S952N 256 블랙", s27),
        (
            "SM-F731N_256G 갤럭시 Z 플립5 민트",
            Some("SM-F731N_256G 민트"),
        ),
        // 다른 코드의 이름을 적었으면 둘 가운데 하나는 틀린 거예요
        ("SM-S952N_256G 갤럭시 S26 블랙", None),
        ("SM-S952N_256G 갤럭시 A36 블랙", None),
        ("SM-S952N_256G 갤럭시 S27 울트라 블랙", None),
        ("SM-S952N_256G 아이폰 17 블랙", None),
        ("SM-S952N_512G 갤럭시 S27 블랙", None),
        ("SM-S952N_256G 갤럭시 S27 민트", None),
    ] {
        assert_eq!(
            picked(&find(&c, "samsung", text)).as_deref(),
            want,
            "{text:?}"
        );
    }
}

/// 대수 · 차례 번호로 적은 맨숫자를 세대로 읽지 않아요. 읽으면 후보도 못 주고(`1 S26 …`), 아이폰 에어는 고른 뒤에도 매번 물어요.
/// 덧말이 붙은 글이라 처음 한 번은 물어요.
#[test]
fn a_count_or_a_line_number_is_not_a_generation() {
    let c = table(PHONES);
    for (brand, text, want) in [
        (
            "apple",
            "아이폰 에어 256 스카이 블루 1",
            "UIPA-256 스카이 블루",
        ),
        (
            "apple",
            "1 아이폰 에어 256 스카이 블루",
            "UIPA-256 스카이 블루",
        ),
        ("apple", "1 에어 256 스카이 블루", "UIPA-256 스카이 블루"),
        ("samsung", "3 S26 256 화이트", "SM-S942N_256G 화이트"),
        ("samsung", "1 S26+ 블랙 256", "SM-S947N_256G 블랙"),
        ("samsung", "12. S 26 울트라 256 블랙", "SM-S948N_256G 블랙"),
        ("samsung", "블랙 12 S26 256", "SM-S942N_256G 블랙"),
        ("samsung", "7 플립8 256 핑크", "SM-F776N_256G 핑크"),
        ("samsung", "1 8플립 256 핑크", "SM-F776N_256G 핑크"),
        ("samsung", "12 Z 폴드 8 256 크림", "SM-F971N_256G 크림"),
        ("samsung", "12 SM-S942N 256 블랙", "SM-S942N_256G 블랙"),
        ("apple", "16 아이폰17 256 블랙", "UIP17-256 블랙"),
        ("apple", "16. 17프로 256 실버", "UIP17PR-256 실버"),
        ("apple", "16 17PM 256 실버", "UIP17PM-256 실버"),
        ("apple", "1 17 256 블랙", "UIP17-256 블랙"),
        ("apple", "12 UIP17PR-256 실버", "UIP17PR-256 실버"),
        ("apple", "12 UIP17-256 블랙", "UIP17-256 블랙"),
        ("samsung", "12 갤럭시 S26 256 블랙", "SM-S942N_256G 블랙"),
    ] {
        let f = find(&c, brand, text);
        assert_eq!(
            cands(&f).first().map(String::as_str),
            Some(want),
            "{text:?}"
        );
        assert!(learns(&c, brand, text, want), "{text:?}");
    }
    // 줄임말도 이름의 시작이에요. 하나로 못 정하니 물어요
    for (brand, text, want) in [
        ("apple", "16 17P 256 실버", "UIP17PR-256 실버"),
        ("samsung", "12 S26U 256 블랙", "SM-S948N_256G 블랙"),
    ] {
        let list = cands(&find(&c, brand, text));
        assert_eq!(list.first().map(String::as_str), Some(want), "{text:?}");
    }
    // 뒤의 숫자가 용량이면 앞의 숫자가 세대예요
    let f = find(&c, "apple", "17 아이폰 256 블랙");
    assert_eq!(picked(&f).as_deref(), Some("UIP17-256 블랙"));
    // 어느 쪽이 세대인지 모르면 물어요
    for (brand, text) in [
        ("apple", "16 17 256 블랙"),
        ("samsung", "A17 A16 128 블랙"),
        ("samsung", "8 플립7 256 핑크"),
    ] {
        assert_eq!(picked(&find(&c, brand, text)), None, "{text:?}");
    }
}

/// 색 · 용량 뒤에 떨어져 있는 갈래는 요금제(플러스)나 같이 온 다른 물건(에어팟 · 워치 울트라)의 말일 수도 있어요.
#[test]
fn a_variant_apart_from_its_generation_is_asked() {
    let c = table(PHONES);
    for (brand, text, want) in [
        (
            "samsung",
            "S26 256 블랙 플러스",
            &["SM-S947N_256G 블랙", "SM-S942N_256G 블랙"][..],
        ),
        (
            "samsung",
            "폴드8 256 울트라 크림",
            &["SM-F976N_256G 크림", "SM-F971N_256G 크림"],
        ),
        (
            "apple",
            "17프로 256 실버 맥스",
            &["UIP17PM-256 실버", "UIP17PR-256 실버"],
        ),
        (
            "samsung",
            "플러스 요금제 블랙 S26 256",
            &["SM-S947N_256G 블랙", "SM-S942N_256G 블랙"],
        ),
        (
            "apple",
            "아이폰17 256 화이트 e",
            &["UIP17E-256 화이트", "UIP17-256 화이트"],
        ),
        ("apple", "아이폰17 256 블랙 에어팟", &["UIP17-256 블랙"]),
        ("samsung", "S26 256 블랙 버즈4", &["SM-S942N_256G 블랙"]),
        (
            "samsung",
            "S26 256 블랙 워치 울트라",
            &["SM-S942N_256G 블랙"],
        ),
    ] {
        let f = find(&c, brand, text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        let first: Vec<String> = cands(&f).into_iter().take(want.len()).collect();
        assert_eq!(first, want, "{text:?}");
        assert_eq!(f.suggest, None, "{text:?}");
        assert!(!learns(&c, brand, text, want[0]), "{text:?}");
    }
    assert_eq!(find(&c, "samsung", "S27 256 블랙 플러스").suggest, None);
    // 사람이 [다음부터도]라고 하면 어느 쪽으로든 기억해요
    for want in ["SM-S947N_256G 블랙", "SM-S942N_256G 블랙"] {
        let hit = models::by_id(&c, id_of(&c, want)).unwrap().unwrap();
        assert!(keeps("S26 256 블랙 플러스", &hit), "{want}");
    }
    // 이어서 적었거나, 세대부터 다시 적었거나, 코드로 적은 글은 그대로 저절로 찾아요
    for (brand, text, want) in [
        ("samsung", "블랙 S26 플러스 256", "SM-S947N_256G 블랙"),
        ("samsung", "S26(울트라) 256 블랙", "SM-S948N_256G 블랙"),
        (
            "apple",
            "17프로 256 실버 아이폰 17 프로",
            "UIP17PR-256 실버",
        ),
        (
            "apple",
            "UIP17PR-256 실버 아이폰 17 프로",
            "UIP17PR-256 실버",
        ),
        (
            "samsung",
            "SM-S948N 256 블랙 S26 울트라",
            "SM-S948N_256G 블랙",
        ),
    ] {
        assert_eq!(
            picked(&find(&c, brand, text)).as_deref(),
            Some(want),
            "{text:?}"
        );
    }
}

/// 글의 색이 표에 없을 때, 그 말이 들어갔을 뿐인 **다른 색**(실버 → 실버블루)을 저절로 고르지 않아요. 꾸미는 말만 더 있으면
/// (오렌지 → 코스믹 오렌지) 저절로예요.
#[test]
fn a_colour_inside_another_colour_is_asked() {
    for (colour, said, sure) in [
        ("티타늄 실버블루", "실버", false),
        ("티타늄 실버블루", "티타늄 실버", false),
        ("티타늄 실버블루", "블루", false),
        ("티타늄 화이트실버", "실버", false),
        ("티타늄 화이트실버", "화이트", false),
        ("블루 블랙", "블랙", false),
        ("블루블랙", "블루", false),
        ("핑크 골드", "골드", false),
        ("로즈 골드", "골드", false),
        ("코스믹 오렌지", "오렌지", true),
        ("코스믹 오렌지", "코스믹", true),
        ("딥 블루", "블루", true),
        ("미스트 블루", "블루", true),
        ("티타늄 블랙", "블랙", true),
        ("제트블랙", "블랙", true),
        ("스페이스 블랙", "블랙", true),
        ("클라우드 화이트", "화이트", true),
        ("라이트 골드", "골드", true),
        ("실버 쉐도우", "실버", true),
        ("코발트 바이올렛", "바이올렛", true),
        ("티타늄 제이드그린", "그린", true),
        ("코랄레드", "레드", true),
        ("티타늄 실버블루", "실버블루", true),
        ("티타늄 실버블루", "실버 블루", true),
    ] {
        let c = table(&[("SM-S938N_256G", None, None, &[])]);
        add_colour(&c, "SM-S938N_256G", colour);
        let f = find(&c, "samsung", &format!("SM-S938N_256G {said}"));
        let one = format!("SM-S938N_256G {colour}");
        let new = f.suggest.as_ref().map(|s| s.colour.clone());
        if sure {
            assert_eq!(what(&f), (Some(one), Some("name")), "{said} · {colour}");
        } else {
            assert_eq!(what(&f), (None, None), "{said} · {colour}");
            assert_eq!(cands(&f), [one], "{said} · {colour}");
            assert_eq!(new.as_deref(), Some(said), "새 색일 수 있어요");
        }
    }
}

/// 그 글로 이틀 전에 들어온 폰 한 대만 남겨요.
fn came_as(c: &Connection, brand: &str, text: &str, model: &str) {
    c.execute("UPDATE units SET deleted = 1", []).unwrap();
    c.execute("UPDATE model_texts SET deleted = 1", []).unwrap();
    let key = key_of(text).unwrap();
    let set = format!("brand = '{brand}', name_text = '{text}', name_key = '{key}'");
    arrive(c, 2, Some(model), &set);
}

/// 그 글만 기억해 둬요(들어온 폰은 없어요).
fn kept_as(c: &Connection, text: &str, model: &str) {
    c.execute("UPDATE units SET deleted = 1", []).unwrap();
    c.execute("UPDATE model_texts SET deleted = 1", []).unwrap();
    let id = id_of(c, model);
    c.execute(
        "INSERT INTO model_texts(key, text, model_id, at) VALUES (?1, ?2, ?3, 1000)
         ON CONFLICT(key) DO UPDATE SET model_id = excluded.model_id, deleted = 0",
        params![key_of(text).unwrap(), text, id],
    )
    .unwrap();
}

/// 색을 말하지 않는 글은 덧말(수량 · 램 · 통신사 · 등급 · 매장 · 사람 이름)이 붙어도 폰마다 물어요. 한 대에 고른 색이 같은 글의 다음
/// 폰에 저절로 들어가면 안 돼요: 고른 모델은 첫 후보로만 줘요.
#[test]
fn a_text_without_a_colour_is_asked_for_every_phone() {
    let c = table(PHONES);
    let extras = [
        "",
        "1",
        "12",
        "12GB",
        "2대",
        "2026",
        "SKT",
        "KT",
        "LGU+",
        "LG",
        "A급",
        "S급",
        "박스",
        "풀박스",
        "자급",
        "자급제",
        "교품",
        "리퍼",
        "창동",
        "김가상",
        "BK",
        "NP",
    ];
    let mut texts: Vec<(&str, String, &str)> = Vec::new();
    for (brand, base, want) in [
        ("apple", "17프로 256", "UIP17PR-256 코스믹 오렌지"),
        ("apple", "UIP17PR-256", "UIP17PR-256 코스믹 오렌지"),
        ("samsung", "S26 울트라 256", "SM-S948N_256G 핑크 골드"),
    ] {
        texts.extend(extras.map(|extra| (brand, format!("{base} {extra}"), want)));
    }
    for text in [
        "S26 울트라 12GB 256GB",
        "S26 울트라 12/256",
        "S26울트라 12+256G",
    ] {
        texts.push(("samsung", text.to_string(), "SM-S948N_256G 핑크 골드"));
    }
    for (brand, text, want) in &texts {
        assert!(!learns(&c, brand, text, want), "{text:?}");
        came_as(&c, brand, text, want);
        let f = find(&c, brand, text);
        assert_eq!(what(&f), (None, None), "들어온 폰이 있어도: {text:?}");
        assert_eq!(cands(&f)[0], *want, "{text:?}");
        kept_as(&c, text, want);
        let f = find(&c, brand, text);
        assert_eq!(what(&f), (None, None), "기억해 두었어도: {text:?}");
        assert_eq!(cands(&f)[0], *want, "{text:?}");
    }
}

/// 세대를 말하지 않는 글(`울트라 256 블랙`)은 한 번 골랐어도 다시 둘로 물어요. 값이 다른 폰이에요.
#[test]
fn a_text_without_its_generation_is_asked_again() {
    let c = table(&[
        ("SM-S938N_256G", None, None, &["티타늄 블랙"]),
        ("SM-S948N_256G", None, None, &["블랙"]),
        ("SM-F766N_256G", None, None, &["핑크"]),
        ("SM-F776N_256G", None, None, &["핑크"]),
        (
            "UIP17PM-256 (아이폰 17 프로맥스 256G)",
            None,
            None,
            &["실버"],
        ),
        (
            "UIP18PM-256 (아이폰 18 프로맥스 256G)",
            None,
            None,
            &["실버"],
        ),
    ]);
    let ultra = ["SM-S938N_256G 티타늄 블랙", "SM-S948N_256G 블랙"];
    let flip = ["SM-F766N_256G 핑크", "SM-F776N_256G 핑크"];
    let max = ["UIP17PM-256 실버", "UIP18PM-256 실버"];
    for (brand, text, two) in [
        ("samsung", "울트라 256 블랙", ultra),
        ("samsung", "갤럭시 울트라 256G 블랙", ultra),
        ("samsung", "플립 256 핑크", flip),
        ("apple", "프맥 256 실버", max),
        ("apple", "아이폰 맥스 256 실버", max),
    ] {
        for chosen in two {
            assert!(!learns(&c, brand, text, chosen), "{text:?} → {chosen}");
            for remember in [false, true] {
                if remember {
                    kept_as(&c, text, chosen);
                } else {
                    came_as(&c, brand, text, chosen);
                }
                let f = find(&c, brand, text);
                assert_eq!(what(&f), (None, None), "{text:?} → {chosen}");
                let mut list = cands(&f);
                assert_eq!(list[0], chosen, "{text:?}");
                list.sort();
                assert_eq!(list, two, "{text:?} → {chosen}");
            }
        }
    }
}

/// `S26울` · `S26플`은 S26 울트라 · S26+를 줄여 적은 것이에요. 잘못 적은 갈래(`S26울트러`)는 같은 세대를 모두 후보로 줘요: S26
/// 하나만 보여 주면 틀린 줄 모르고 눌러요. 그런 글은 기억하지도, 새 색으로 권하지도 않아요.
#[test]
fn a_misspelt_variant_shows_its_whole_generation() {
    let (s26, plus, ultra) = (
        "SM-S942N_256G 블랙",
        "SM-S947N_256G 블랙",
        "SM-S948N_256G 블랙",
    );
    let bare = table(&[
        ("SM-S942N_256G", None, None, &["블랙", "화이트"]),
        ("SM-S947N_256G", None, None, &["블랙", "화이트"]),
        ("SM-S948N_256G", None, None, &["블랙", "화이트"]),
    ]);
    let named = table(&[
        (
            "SM-S942N_256G",
            Some("갤럭시 S26"),
            None,
            &["블랙", "화이트"],
        ),
        (
            "SM-S947N_256G",
            Some("갤럭시 S26+"),
            None,
            &["블랙", "화이트"],
        ),
        (
            "SM-S948N_256G",
            Some("갤럭시 S26 울트라"),
            None,
            &["블랙", "화이트"],
        ),
    ]);
    for c in [&bare, &named] {
        for (text, want) in [
            ("S26울 256 블랙", ultra),
            ("S26 울 256 블랙", ultra),
            ("갤럭시 S26플 256G 블랙", plus),
        ] {
            let f = find(c, "samsung", text);
            assert_eq!((what(&f), cands(&f)), ((None, None), vec![want.into()]));
            for model in [s26, plus, ultra] {
                assert_eq!(
                    learns(c, "samsung", text, model),
                    model == want,
                    "{text:?} → {model}"
                );
            }
        }
        for text in [
            "S26울트러 256 블랙",
            "S26 울드라 256 블랙",
            "갤럭시 S26 프러스 256 블랙",
            "S26 ULTR 256 블랙",
        ] {
            let f = find(c, "samsung", text);
            assert_eq!(what(&f), (None, None), "{text:?}");
            let mut list = cands(&f);
            list.sort();
            assert_eq!(list, [s26, plus, ultra], "{text:?}");
            assert_eq!(f.suggest, None, "{text:?}");
            for model in [s26, plus, ultra] {
                assert!(!learns(c, "samsung", text, model), "{text:?} → {model}");
            }
            // 바코드는 잘못 적은 이름보다 믿을 만해요
            bind(c, GTIN, ultra);
            let ask = Ask {
                brand: "samsung",
                ..with_gtin(GTIN, Some(text))
            };
            assert_eq!(what(&look(c, &ask)), (Some(ultra.into()), Some("gtin")));
        }
    }
    let c = table(PHONES);
    let list = cands(&find(&c, "apple", "17프로맥 256 실버"));
    for want in ["UIP17PR-256 실버", "UIP17PM-256 실버"] {
        assert!(list.contains(&want.to_string()), "{want} {list:?}");
    }
}

/// 글의 색 · 이름이 표에 아직 없어서 다른 모델을 골랐으면 그 글은 기억하지 않아요: 나중에 표에 더하면 글이 말하는 대로예요. 사람이
/// [다음부터도]라고 했어도, 그 뒤에 글과 똑같은 모델이 표에 생기면 둘 가운데 물어요.
#[test]
fn a_text_is_not_learned_as_another_colour_or_name() {
    let pro = "UIP17PR-256 (아이폰 17 프로 256G)";
    let c = table(&[
        (pro, None, None, &["딥 블루"]),
        ("SM-S942N_256G", None, None, &["화이트"]),
        ("SM-S947N_256G", None, None, &["블랙"]),
        ("SM-S938N_256G", None, None, &["티타늄 실버블루"]),
    ]);
    let (deep, silver) = ("UIP17PR-256 딥 블루", "UIP17PR-256 실버");
    for (brand, text, chosen) in [
        ("apple", "UIP17PR-256 실버", deep),
        ("apple", "17프로 256 네이비", deep),
        ("apple", "17프로 256 새벽빛", deep),
        ("apple", "UIP17PR-256 실버/블루", deep),
        ("samsung", "S26 256 블랙", "SM-S942N_256G 화이트"),
        ("samsung", "S26 256 블랙", "SM-S947N_256G 블랙"),
        ("samsung", "SM-S948N 256 블랙", "SM-S947N_256G 블랙"),
        ("samsung", "S27 256 블랙", "SM-S947N_256G 블랙"),
        (
            "samsung",
            "SM-S938N_256G 실버",
            "SM-S938N_256G 티타늄 실버블루",
        ),
    ] {
        assert!(!learns(&c, brand, text, chosen), "{text:?} → {chosen}");
    }
    let text = "UIP17PR-256 실버";
    kept_as(&c, text, deep);
    let kept = (Some(deep.to_string()), Some("text"));
    assert_eq!(
        what(&find(&c, "apple", text)),
        kept,
        "사람이 그러라고 했어요"
    );
    add_colour(&c, pro, "실버");
    let f = find(&c, "apple", text);
    assert_eq!(what(&f), (None, None));
    assert_eq!(cands(&f), [silver, deep]);
    // 실버가 있는데도 다시 그러라고 하면 그 말을 들어요
    kept_as(&c, text, deep);
    assert_eq!(what(&find(&c, "apple", text)), kept);
    // 그 글로 딥 블루가 들어온 적이 있을 뿐이면 글이 말하는 실버예요
    came_as(&c, "apple", text, deep);
    assert_eq!(
        what(&find(&c, "apple", text)),
        (Some(silver.to_string()), Some("name"))
    );
}

/// 모델과 상관없는 말(사람 이름 · 동네 · 매장 · 긴 숫자)이 남은 글은 사람이 [다음부터도]라고 해도 기억하지 않아요. 기억한 글은 지워지지
/// 않고 백업에도 가요. 수량 · 램 · 통신사 · 등급은 괜찮아요.
#[test]
fn a_text_with_words_about_people_is_never_kept() {
    let c = table(PHONES);
    let hit = models::by_id(&c, id_of(&c, "UIP17PR-256 실버"));
    let silver = hit.unwrap().unwrap();
    for text in [
        "17프로 256 실버 김가상",
        "김가상 17프로 256 실버",
        "17프로 256 홍가상 서울시 강남구",
        "17프로 256 실버 1234",
        "17프로 256 실버 창동",
        "UIP17PR-256 실버 KIM",
        "UIP17PR-256 MG6K4KH/A 김가상",
        "MG6K4KH/A 김가상",
    ] {
        assert!(!pins(text, &silver), "{text:?}");
        assert!(!keeps(text, &silver), "{text:?}");
    }
    for text in [
        "17프로 256 실버",
        "UIP17PR-256 실버 1",
        "17프로 256 실버 2대",
        "17프로 256 실버 SKT",
        "17프로 256 실버 LGU+",
        "17프로 256 실버 자급제",
        "17프로 256 실버 A급 풀박스",
        "17프로 256 실버 유플 풀박",
        "엘지 17프로 256 실버 단품 정상",
        "17프로 256 실버 교환 본체",
        "17프로 12/256 실버",
        "17프로 12GB 256GB 실버",
        "UIP17PR-256 MG6K4KH/A",
    ] {
        assert!(pins(text, &silver), "{text:?}");
        assert!(keeps(text, &silver), "{text:?}");
    }
}

/// 사람이 [다음부터도]라고 하면 글의 색 · 이름과 다른 모델이어도 들어요(거래처마다 부르는 말이 달라요). 그래도 세대 · 용량 · 색을 다 말한
/// 글이어야 하고, 색이 아닌 말은 색으로 치지 않아요.
#[test]
fn a_person_may_insist_only_on_a_full_text() {
    let c = table(PHONES);
    let model = |want: &str| models::by_id(&c, id_of(&c, want)).unwrap().unwrap();
    let deep = model("UIP17PR-256 딥 블루");
    for text in [
        "UIP17PR-256 실버",
        "17프로 256 네이비",
        "17프로 256 새벽빛",
        "17프로 256 하늘색",
        "17프로 256 딥블",
        "17 256 블루",
        "17프로 256 새벽빛 1 SKT",
    ] {
        assert!(!pins(text, &deep), "{text:?}");
        assert!(keeps(text, &deep), "{text:?}");
    }
    for text in [
        "UIP17PR-256",
        "17프로 256",
        "17프로 실버",
        "17프로 512 실버",
        "프로 256 실버",
        "UIP17PR-256 1",
        "17프로 256 12",
        "17프로 256 SKT",
        "17프로 256 BK",
        "17프로 256 A급",
        "17프로 256 풀박스",
        "17프로 256 창동",
        "17프로 256 김가상",
        "17프로 256 실버/블루",
        "17프로 256 티타늄",
        "갤럭시 S27 256 블루",
        "새벽빛 256",
    ] {
        assert!(!keeps(text, &deep), "{text:?}");
    }
}

/// 색을 바꾸는 말(다크 · 라이트 · 딥)이 더 적힌 글은 그 색이라고 배우지 않아요. 제품 줄의 말(티타늄 · 어썸 · 팬텀)은 있어도 없어도 같은
/// 색이에요.
#[test]
fn a_deeper_colour_is_not_learned_as_the_plain_one() {
    let c = table(&[("SM-S942N_256G", None, None, &["블루", "블랙"])]);
    for (text, colour, learned) in [
        ("S26 256 다크 블루", "블루", false),
        ("S26 256 라이트블루", "블루", false),
        ("S26 256 딥 블루", "블루", false),
        ("S26 256 티타늄 블랙", "블랙", true),
        ("S26 256 팬텀블랙", "블랙", true),
        ("S26 256 어썸 블루", "블루", true),
    ] {
        let want = format!("SM-S942N_256G {colour}");
        assert_eq!(what(&find(&c, "samsung", text)), (None, None), "{text:?}");
        assert_eq!(learns(&c, "samsung", text, &want), learned, "{text:?}");
    }
}

/// 이름 표의 이름에 `5G`가 든 기종도 코드로 적은 글을 손으로 만든 이름의 모델로 배워요.
#[test]
fn a_code_is_learned_for_a_hand_made_name() {
    let c = table(&[
        ("갤럭시 A36 128G", None, None, &["블랙"]),
        ("갤럭시 S26 256G", None, None, &["블랙"]),
    ]);
    let (a36, s26) = ("갤럭시 A36 128G 블랙", "갤럭시 S26 256G 블랙");
    for (text, right, wrong) in [
        ("SM-A366N_128G 블랙", a36, s26),
        ("SM-S942N_256G 블랙", s26, a36),
    ] {
        assert!(learns(&c, "samsung", text, right), "{text:?} → {right}");
        assert!(!learns(&c, "samsung", text, wrong), "{text:?} → {wrong}");
    }
}

/// 새 모델을 만들어요. 이름이 이미 있으면 그 이름에 색만 더해요.
fn make(c: &Connection, name: &str, colour: &str) {
    let sql = "INSERT OR IGNORE INTO model_names(model_name) VALUES (?1)";
    c.execute(sql, [name]).unwrap();
    add_colour(c, name, colour);
}

/// 새 색 · 새 기종이면 색을 뺀 모델명과 그 색을 권해요. 붙인 글을 통째로 이름으로 만들면 색마다 다른 모델명이 생겨요.
#[test]
fn a_new_model_is_suggested_without_the_colour_in_its_name() {
    let pro = "UIP17PR-256 (아이폰 17 프로 256G)";
    let rows: &[Phone] = &[
        ("SM-S942N_256G", None, None, &["블랙", "화이트"]),
        ("SM-S948N_256G", None, None, &["블랙"]),
        ("SM-S948N_512G", None, None, &["블랙"]),
        ("SM-A366N_128G", None, None, &["블랙"]),
        ("SM-A175N_128G", None, None, &["블랙"]),
        (pro, None, None, &["실버"]),
    ];
    // 권한 대로 만든 뒤 같은 글은: 저절로(auto) · 한 번 고르면 배움(once) · 늘 물음(ask)
    let (auto, once, ask) = (0, 1, 2);
    for (brand, text, name, colour, then) in [
        // 표에 코드만 있는 갤럭시의 새 색
        ("samsung", "S26 256 민트", "SM-S942N_256G", "민트", auto),
        (
            "samsung",
            "갤럭시 S26 울트라 256G 네이비",
            "SM-S948N_256G",
            "네이비",
            auto,
        ),
        ("samsung", "A36 128 민트", "SM-A366N_128G", "민트", auto),
        // LTE인지 5G인지 말하지 않은 글은 새 색을 권해도 어느 폰인지는 늘 물어요
        ("samsung", "A17 128 민트", "SM-A175N_128G", "민트", ask),
        // 있는 이름의 새 색. 색 뒤의 모르는 말(사람 이름)은 색이 아니에요
        ("apple", "17프로 256 미스틱 실버", pro, "미스틱 실버", auto),
        ("apple", "17프로 256 네이비 SKT", pro, "네이비", once),
        ("apple", "17프로 256 네이비 김가상", pro, "네이비", ask),
        // 표에 없는 기종 · 용량
        (
            "apple",
            "아이폰 18 프로 256 실버",
            "아이폰 18 프로 256G",
            "실버",
            auto,
        ),
        (
            "apple",
            "김가상 아이폰 18 프로 256 실버 창동",
            "아이폰 18 프로 256G",
            "실버",
            ask,
        ),
        (
            "apple",
            "아이폰18프로 1T 딥블루",
            "아이폰 18 프로 1T",
            "딥 블루",
            auto,
        ),
        ("apple", "UIP18PR-256 실버", "UIP18PR-256", "실버", auto),
        ("apple", "uip18pr 512 실버 1", "UIP18PR-512", "실버", once),
        ("apple", "UIP18PM1T 실버", "UIP18PM1T", "실버", auto),
        (
            "samsung",
            "S27 울트라 512 블랙",
            "S27 울트라 512G",
            "블랙",
            auto,
        ),
        ("samsung", "S26+ 256G 민트", "S26+ 256G", "민트", auto),
        (
            "samsung",
            "SM-S952N 256 블랙",
            "SM-S952N_256G",
            "블랙",
            auto,
        ),
        (
            "samsung",
            "SM-S952N_256G 갤럭시 S27 블랙",
            "SM-S952N_256G",
            "블랙",
            auto,
        ),
        (
            "samsung",
            "SM-S942N_512G 블랙",
            "SM-S942N_512G",
            "블랙",
            auto,
        ),
        (
            "samsung",
            "샤오미 14T 256 블랙",
            "샤오미 14T 256G",
            "블랙",
            auto,
        ),
    ] {
        let c = table(rows);
        let f = find(&c, brand, text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        let got = f.suggest.map(|s| (s.model_name, s.colour));
        assert_eq!(got, Some((name.into(), colour.into())), "{text:?}");
        make(&c, name, colour);
        let one = format!("{} {colour}", name.split('(').next().unwrap().trim());
        let f = find(&c, brand, text);
        assert_eq!(picked(&f), (then == auto).then(|| one.clone()), "{text:?}");
        assert!(then == auto || cands(&f)[0] == one, "{text:?}");
        assert_eq!(learns(&c, brand, text, &one), then != ask, "{text:?}");
    }
    let c = table(rows);
    for (brand, text) in [
        ("samsung", "S26 울트라 민트"),
        ("samsung", "S27 울트라 256"),
        ("samsung", "S27 울트라 256/512 블랙"),
        ("samsung", "S27울트러 256 블랙"),
        ("samsung", "S26 256 민트 울트라"),
        ("samsung", "256 민트"),
        // 번호와 갈래가 다르면 시트의 줄이 밀린 거예요
        ("apple", "S27 울트라 256 블랙"),
        ("samsung", "아이폰 18 프로 256 실버"),
        ("apple", "S26 256 민트"),
    ] {
        assert_eq!(find(&c, brand, text).suggest, None, "{brand} {text:?}");
    }
}

/// 표에 있는 모델을 새로 만들라고 하지 않아요. 네 글자 코드에 다른 말이 붙으면 이름이 안 맞아 찾은 것이 없는데, 권하려던 이름이 표의
/// 모델이면 그 모델이 후보예요.
#[test]
fn a_model_in_the_table_is_never_suggested_as_new() {
    let c = table(PHONES);
    for text in ["S942 256 블랙 5G", "S942 256 블랙 울트라워치"] {
        let f = find(&c, "samsung", text);
        assert_eq!(picked(&f), None, "{text:?}");
        assert_eq!(
            cands(&f).first().map(String::as_str),
            Some("SM-S942N_256G 블랙"),
            "{text:?}"
        );
        assert!(f.suggest.is_none(), "{text:?}: {:?}", f.suggest);
    }
    // 그 모델의 새 색과 새 용량은 그대로 권해요
    for (text, name, colour) in [
        ("S942 256 네이비 5G", "SM-S942N_256G", "네이비"),
        ("S942 1T 블랙 5G", "SM-S942N_1T", "블랙"),
    ] {
        let f = find(&c, "samsung", text);
        let new = f.suggest.as_ref();
        let new = new.map(|s| (s.model_name.as_str(), s.colour.as_str()));
        assert_eq!(new, Some((name, colour)), "{text:?}");
    }
}

/// 권한 이름이 글과 다른 기종을 말하면 안 돼요: `S27 U`를 S27로 만들면 울트라가 S27로 들어가요.
#[test]
fn a_suggested_name_says_the_same_model() {
    let c = table(PHONES);
    let name = |brand: &str, text: &str| find(&c, brand, text).suggest.map(|s| s.model_name);
    for (brand, text, want) in [
        // 띄어 쓴 갈래 · 세대
        ("samsung", "S27 U 256 블랙", "S27 울트라 256G"),
        ("samsung", "S27 + 256 블랙", "S27 + 256G"),
        ("samsung", "S 27 울트라 256 블랙", "S 27 울트라 256G"),
        ("samsung", "A 18 128 블랙", "A 18 128G"),
        ("samsung", "폴드 9 U 256 블랙", "폴드 9 울트라 256G"),
        ("samsung", "S27 F E 256 블랙", "S27 F E 256G"),
        ("apple", "아이폰 18 E 128 블랙", "아이폰 18 E 128G"),
        ("apple", "18 P 256 블랙", "18 P 256G"),
        // 램 · 수량 · 등급은 이름이 아니에요
        ("samsung", "S27 울트라 12/256 블랙", "S27 울트라 256G"),
        ("samsung", "S27 울트라 256 블랙 1", "S27 울트라 256G"),
        // 세대와 용량을 붙여 적은 글
        ("samsung", "S27256 블랙", "S27 256G"),
        ("samsung", "폴드9256G 블랙", "폴드 9 256G"),
        ("samsung", "엑스커버7128 블랙", "엑스커버 7 128G"),
        ("apple", "18256기가 블랙", "18 256G"),
        ("samsung", "S27 울트라 2대 256 블랙", "S27 울트라 256G"),
        ("samsung", "S27 울트라 A급 256 블랙", "S27 울트라 256G"),
        ("samsung", "S27 A급 256 블랙", "S27 256G"),
        ("samsung", "S27 U+ 256 블랙", "S27 256G"),
        ("samsung", "S27 일반 256 블랙", "S27 256G"),
        ("samsung", "엑스커버7 일반 128 블랙", "엑스커버 7 128G"),
        ("samsung", "엑스커버7 A급 128 블랙", "엑스커버 7 128G"),
        ("apple", "18기본 256 블랙", "18 256G"),
        // 갤럭시에는 에어가 없어요
        ("samsung", "S27A 256 블랙", "S27A 256G"),
        ("samsung", "S27 256 블랙 + 케이스", "S27 256G"),
        ("samsung", "S27 256 + 케이스 블랙", "S27 256G"),
        (
            "samsung",
            "S27 울트라 (S27 울트라) 256 블랙",
            "S27 울트라 256G",
        ),
        // 용량
        ("apple", "아이폰 18 프로 1테라 실버", "아이폰 18 프로 1T"),
        ("apple", "17프맥 2 TB 실버", "17 프맥 2T"),
        ("apple", "UIP18PR 2TB 실버", "UIP18PR-2T"),
        ("samsung", "SM-S958N 2TB 블랙", "SM-S958N_2T"),
        // 국내 코드는 N으로 끝나요
        ("samsung", "S952 256 블랙", "SM-S952N_256G"),
        ("samsung", "SM-S952N 256 블랙 울트라", "SM-S952N_256G"),
        // 앞의 차례 번호
        ("apple", "1. 아이폰18 256 블랙", "아이폰 18 256G"),
        ("apple", "16 18프로 1T 블랙", "18 프로 1T"),
        ("samsung", "7 플립9 256 핑크", "플립 9 256G"),
        ("samsung", "7 폴드 9 256 핑크", "폴드 9 256G"),
        ("samsung", "12 SM-S952N 256 블랙", "SM-S952N_256G"),
        ("apple", "12 UIP18PR-256 실버", "UIP18PR-256"),
        ("apple", "12 UIP18-256 블랙", "UIP18-256"),
        ("apple", "IP18PR-256 실버", "IP18PR-256"),
        // 코드 옆의 이름이 같은 폰을 말해요. 이름을 모르는 코드이거나, 코드의 이름을 달리 부르기도 해요
        ("apple", "UIP18PR 아이폰 18 프로 512 실버", "UIP18PR-512"),
        ("apple", "UIP18 A급 5G 128 블랙", "UIP18-128"),
        ("samsung", "SM-S952N S27 울트라 256 블랙", "SM-S952N_256G"),
        ("samsung", "SM-S948N S26 울 1T 블랙", "SM-S948N_1T"),
        ("samsung", "SM-A556S A55 5G 128 블랙", "SM-A556S_128G"),
        // 만든 곳까지 한 말인 것
        ("apple", "아이패드 11프 128 블랙", "아이패드 11 프로 128G"),
        (
            "samsung",
            "갤탭 S11울 256 블랙",
            "갤럭시 탭 S11 울트라 256G",
        ),
        // 이름이 아닌 말에 붙은 용량. 용량을 빼고 만들면 256도 1T도 그 모델이 돼요
        (
            "apple",
            "UIPA-512 아이폰 17 에어 블랙",
            "아이폰 17 에어 512G",
        ),
    ] {
        assert_eq!(name(brand, text).as_deref(), Some(want), "{text:?}");
    }
    // 모델을 둘 적은 글, 색을 빼면 뜻이 달라지는 글
    for (brand, text) in [
        ("samsung", "A17 128 그레이 A18 128 블랙"),
        ("apple", "S27 아이폰 18 256 블랙"),
        ("samsung", "S26 플립7 256 네이비"),
        ("samsung", "S27울 플8 256 블랙"),
        ("samsung", "폴드9 플립9 256 네이비"),
        ("apple", "18 블랙 P 256"),
        // 코드와 옆에 적은 이름이 다른 폰을 말해요. 코드대로 만들면 플러스가 일반으로 들어가요
        ("apple", "UIP18플 128 블랙"),
        ("apple", "UIP18 (아이폰 18 프로 256G) 블랙"),
        ("samsung", "SM-S942N 플러스 512 블랙"),
        ("samsung", "SM-S942N S26 울트라 512 블랙"),
        ("samsung", "SM-S942N SM-S952N 512 블랙"),
        ("samsung", "B14 갤럭시 울트라 256 블랙"),
        ("samsung", "갤럭시 아이폰 18 128 블랙"),
        ("samsung", "갤럭시 UIP18PR-256 실버"),
    ] {
        assert_eq!(name(brand, text), None, "{text:?}");
    }
}

/// 두 낱말로 된 색을 적은 글에는 그 색이 먼저예요: 제트 블랙이라고 적었는데 블랙을 맨 위에 두면 잘못 누르기 쉬워요.
#[test]
fn a_two_word_colour_comes_before_its_part() {
    let colours: &[&str] = &["블랙", "블루", "제트 블랙", "미스트 블루"];
    let titanium: &[&str] = &["블랙", "티타늄 블랙", "티타늄 제트블랙"];
    let c = table(&[
        ("SM-F766N_256G", None, None, colours),
        ("SM-S938N_256G", None, None, titanium),
    ]);
    for (text, first) in [
        ("플립7 256 제트블랙 1", "SM-F766N_256G 제트 블랙"),
        ("플립7 256 제트 블랙 신규", "SM-F766N_256G 제트 블랙"),
        ("SM-F766N 256 미스트블루 A급", "SM-F766N_256G 미스트 블루"),
        ("플립7 256 블랙 1", "SM-F766N_256G 블랙"),
        ("플립7 256 블루 신규", "SM-F766N_256G 블루"),
        ("S25 울트라 256 제트블랙 1", "SM-S938N_256G 티타늄 제트블랙"),
        ("S25 울트라 256 티타늄블랙 1", "SM-S938N_256G 티타늄 블랙"),
        ("S25 울트라 256 블랙 1", "SM-S938N_256G 블랙"),
    ] {
        let list = cands(&find(&c, "samsung", text));
        assert_eq!(
            list.first().map(String::as_str),
            Some(first),
            "{text:?}: {list:?}"
        );
    }
}

/// 색까지 적힌 이름으로 이미 만든 모델(`S26 울트라 256 블랙` / 블랙)도 같은 글이면 저절로예요. 색만 다른 글은 아니에요.
#[test]
fn a_model_named_with_its_colour_is_found_by_its_own_text() {
    for (brand, name, colour, other) in [
        (
            "samsung",
            "S26 울트라 256 블랙",
            "블랙",
            "S26 울트라 256 화이트",
        ),
        (
            "samsung",
            "SM-S948N 256 블랙",
            "블랙",
            "SM-S948N 256 화이트",
        ),
        (
            "samsung",
            "SM-S948N_256G BLACK",
            "블랙",
            "S26 울트라 256 화이트",
        ),
        (
            "apple",
            "아이폰 18 프로 256 실버",
            "실버",
            "아이폰 18 프로 256 블랙",
        ),
        ("samsung", "플립8 256 네이비", "네이비", "플립8 256 핑크"),
        ("apple", "UIP17PR-256 딥블루", "딥 블루", "UIP17PR-256 실버"),
    ] {
        let c = table(&[]);
        make(&c, name, colour);
        let one = format!("{name} {colour}");
        let f = find(&c, brand, name);
        assert_eq!(what(&f), (Some(one.clone()), Some("name")), "{name:?}");
        assert!(learns(&c, brand, name, &one), "{name:?}");
        let f = find(&c, brand, other);
        assert_eq!(what(&f), (None, None), "{name:?}: {other:?}");
        assert!(!learns(&c, brand, other, &one), "{name:?}: {other:?}");
    }
}

// ───────── 줄임말 · 새 모델 권하기 (검토 반영) ─────────

/// 매장에서 늘 쓰는 줄임말도 모델의 말이에요: 한 자리 숫자 앞의 폴 · 플은 폴드 · 플립, 세대 바로 뒤의 플은 플러스, 일반 · 기본 · 노말은
/// 갈래가 없다는 말이에요. 모르는 말로 보면 맞는 후보가 사라지고 가르칠 수도 없어요.
#[test]
fn everyday_short_words_find_their_model() {
    let c = table(&[
        ("SM-F966N_256G", None, None, &["블루 쉐도우", "제트 블랙"]),
        ("SM-F766N_256G", None, None, &["블루 쉐도우", "제트 블랙"]),
        ("SM-S942N_256G", None, None, &["블랙", "퍼플"]),
        ("SM-S947N_256G", None, None, &["블랙"]),
        ("SM-S948N_256G", None, None, &["블랙"]),
        ("UIP17-256 (아이폰 17 256G)", None, None, &["블랙"]),
        ("UIP17PR-256 (아이폰 17 프로 256G)", None, None, &["실버"]),
        (
            "UIP17PM-256 (아이폰 17 프로맥스 256G)",
            None,
            None,
            &["실버"],
        ),
        ("UIP16PL-128 (아이폰 16 플러스 128G)", None, None, &["블랙"]),
    ]);
    let (fold, flip) = ("SM-F966N_256G 블루 쉐도우", "SM-F766N_256G 블루 쉐도우");
    let (s26, plus, iphone) = ("SM-S942N_256G 블랙", "SM-S947N_256G 블랙", "UIP17-256 블랙");
    for (brand, text, want) in [
        ("samsung", "폴7 256 블루쉐도우", fold),
        ("samsung", "폴 7 256 블루쉐도우", fold),
        ("samsung", "Z폴7 256 블루쉐도우", fold),
        ("samsung", "z 폴7 256 블루쉐도우", fold),
        ("samsung", "제트폴7 256 블루쉐도우", fold),
        ("samsung", "지폴7 256 블루쉐도우", fold),
        ("samsung", "갤폴7 256 블루쉐도우", fold),
        ("samsung", "갤럭시 Z폴7 256 블루쉐도우", fold),
        ("samsung", "폴7256 블루쉐도우", fold),
        ("samsung", "폴7기본 256 블루쉐도우", fold),
        ("samsung", "12. 폴7 256 블루쉐도우", fold),
        ("samsung", "1. 폴 7 256 블루쉐도우", fold),
        ("samsung", "플7 256 블루쉐도우", flip),
        ("samsung", "Z플7 256 블루쉐도우", flip),
        ("samsung", "제트 플7 256 블루쉐도우", flip),
        ("samsung", "제트 플립7 256 블루쉐도우", flip),
        ("samsung", "지플립7 256 블루쉐도우", flip),
        ("samsung", "갤Z플7 256G 블루쉐도우", flip),
        // 앞의 12는 차례 번호예요
        ("samsung", "12. 플7 256 블루쉐도우", flip),
        // 제트는 색이기도 해요
        ("samsung", "플7 256 제트블랙", "SM-F766N_256G 제트 블랙"),
        (
            "samsung",
            "플7 일반 256 제트블랙",
            "SM-F766N_256G 제트 블랙",
        ),
        ("samsung", "S26 일반 256 블랙", s26),
        ("samsung", "S26기본 256 블랙", s26),
        ("samsung", "갤럭시 S26 노말 256 블랙", s26),
        ("samsung", "S26 노멀 256GB 블랙", s26),
        ("samsung", "S26 256 퍼플 1", "SM-S942N_256G 퍼플"),
        // 세대 바로 뒤의 플은 플러스 그대로예요. 한 글자라 저절로는 안 골라요
        ("samsung", "S26플 256 블랙", plus),
        ("samsung", "S26 플 256 블랙", plus),
        ("samsung", "S26플 2대 256 블랙", plus),
        ("apple", "16플 128 블랙", "UIP16PL-128 블랙"),
        ("apple", "16플 1 128 블랙", "UIP16PL-128 블랙"),
        ("apple", "17프 256 실버", "UIP17PR-256 실버"),
        ("apple", "아이폰17프 256 실버", "UIP17PR-256 실버"),
    ] {
        let f = find(&c, brand, text);
        let first = picked(&f).or_else(|| cands(&f).first().cloned());
        assert_eq!(first.as_deref(), Some(want), "{text:?}");
        if want == plus || brand == "apple" {
            assert_eq!(what(&f), (None, None), "{text:?}");
        }
        assert_eq!(f.suggest, None, "{text:?}");
        assert!(learns(&c, brand, text, want), "{text:?}");
        kept_as(&c, text, want);
        let got = what(&find(&c, brand, text));
        assert_eq!(got, (Some(want.into()), Some("text")), "{text:?}");
        c.execute("UPDATE model_texts SET deleted = 1", []).unwrap();
    }
    // 아이폰은 표에 이름이 있어서 갈래가 없다는 말까지 적으면 저절로예요
    for text in [
        "17 일반 256 블랙",
        "17기본 256 블랙",
        "아이폰 17 노말 256 블랙",
    ] {
        assert_eq!(
            picked(&find(&c, "apple", text)).as_deref(),
            Some(iphone),
            "{text:?}"
        );
    }
    // 갤럭시에는 프로가 없어요. 잘못 적은 갈래라 그 세대를 다 보여 줘요
    for text in ["S26프 256 블랙", "S 26 프 256 블랙"] {
        assert_eq!(cands(&find(&c, "samsung", text)).len(), 3, "{text:?}");
    }
    // 등급의 A와 통신사의 U는 갈래의 줄임말이 아니에요
    for (brand, text, want) in [
        ("apple", "17 A급 256 블랙", iphone),
        ("samsung", "S26 U+ 256 블랙", s26),
    ] {
        let f = find(&c, brand, text);
        assert_eq!(cands(&f), [want], "{text:?}");
        assert!(learns(&c, brand, text, want), "{text:?}");
    }
    // 갈래를 또 적었으면 어느 쪽인지 몰라요
    for (brand, text) in [
        ("samsung", "S26 일반 울트라 256 블랙"),
        ("apple", "17일반 프로 256 실버"),
        ("samsung", "S26 일반 창동 256 블랙"),
    ] {
        assert_eq!(what(&find(&c, brand, text)), (None, None), "{text:?}");
    }
    // 펫네임이 있는 표에서는 폴드7 · 플립7이라고 적은 것과 같아요
    let c = table(&[
        (
            "SM-F966N_256G",
            Some("갤럭시 Z 폴드7 256G"),
            None,
            &["블루 쉐도우"],
        ),
        (
            "SM-F766N_256G",
            Some("갤럭시 Z 플립7 256G"),
            None,
            &["블루 쉐도우"],
        ),
        (
            "SM-F776N_256G",
            Some("갤럭시 Z 플립8 256G"),
            None,
            &["블루 쉐도우"],
        ),
    ]);
    for (text, want) in [("폴7 256 블루쉐도우", fold), ("Z플7 256 블루쉐도우", flip)] {
        assert_eq!(
            picked(&find(&c, "samsung", text)).as_deref(),
            Some(want),
            "{text:?}"
        );
    }
    for text in [
        "폴8 256 블루쉐도우",
        "플9 256 블루쉐도우",
        "플 256 블루쉐도우",
    ] {
        assert_eq!(picked(&find(&c, "samsung", text)), None, "{text:?}");
    }
}

/// 모르는 이름 바로 뒤의 번호는 세대예요: `엑스커버7`을 `엑스커버`로 만들면 다음에 온 엑스커버8이 그 모델이 돼요. 세대를 모르는 글이면
/// 권하지 않아요(그러면 화면이 적힌 이름을 그대로 채워요).
#[test]
fn a_suggested_name_keeps_the_number_of_an_unknown_name() {
    let suggest = |c: &Connection, brand: &str, text: &str| {
        let new = find(c, brand, text).suggest;
        new.map(|s| format!("{} / {}", s.model_name, s.colour))
    };
    for (text, new, next, next_new) in [
        (
            "엑스커버7 128 블랙",
            "엑스커버 7 128G / 블랙",
            "엑스커버8 128 블랙",
            "엑스커버 8 128G / 블랙",
        ),
        (
            "엑스커버 7 128 블랙",
            "엑스커버 7 128G / 블랙",
            "엑스커버 8 128 블랙",
            "엑스커버 8 128G / 블랙",
        ),
        (
            "갤럭시 엑스커버7 128 블랙",
            "갤럭시 엑스커버 7 128G / 블랙",
            "엑스커버8 128 블랙",
            "엑스커버 8 128G / 블랙",
        ),
        (
            "1. 엑스커버7 128 블랙",
            "엑스커버 7 128G / 블랙",
            "1. 엑스커버8 128 블랙",
            "엑스커버 8 128G / 블랙",
        ),
        (
            "엑스커버7 128 블랙 2",
            "엑스커버 7 128G / 블랙",
            "엑스커버8 128 블랙 2",
            "엑스커버 8 128G / 블랙",
        ),
        (
            "스타일폴더2 64 네이비",
            "스타일폴더 2 64G / 네이비",
            "스타일폴더3 64 네이비",
            "스타일폴더 3 64G / 네이비",
        ),
        (
            "탭액티브5 128 블랙",
            "탭액티브 5 128G / 블랙",
            "탭액티브6 128 블랙",
            "탭액티브 6 128G / 블랙",
        ),
        (
            "키즈폰2 64 블루",
            "키즈폰 2 64G / 블루",
            "키즈폰3 64 블루",
            "키즈폰 3 64G / 블루",
        ),
        (
            "효도폰3 32 블랙",
            "효도폰 3 32G / 블랙",
            "효도폰4 32 블랙",
            "효도폰 4 32G / 블랙",
        ),
        (
            "춘식이2 64 블랙",
            "춘식이 2 64G / 블랙",
            "춘식이3 64 블랙",
            "춘식이 3 64G / 블랙",
        ),
        (
            "트라이폴드2 512 블랙",
            "트라이폴드 2 512G / 블랙",
            "트라이폴드3 512 블랙",
            "트라이폴드 3 512G / 블랙",
        ),
        (
            "레드미 9 128 블랙",
            "레드미 9 128G / 블랙",
            "레드미 14 128 블랙",
            "레드미 14 128G / 블랙",
        ),
        (
            "폴7 256 블루쉐도우",
            "폴드 7 256G / 블루 쉐도우",
            "폴9 256 블루쉐도우",
            "폴드 9 256G / 블루 쉐도우",
        ),
        (
            "12. 플7 256 블루쉐도우",
            "플립 7 256G / 블루 쉐도우",
            "12. 플9 256 블루쉐도우",
            "플립 9 256G / 블루 쉐도우",
        ),
        (
            "XCOVER7 128 블랙",
            "XCOVER7 128G / 블랙",
            "XCOVER8 128 블랙",
            "XCOVER8 128G / 블랙",
        ),
    ] {
        let c = table(PHONES);
        assert_eq!(suggest(&c, "", text).as_deref(), Some(new), "{text:?}");
        let (name, colour) = new.split_once(" / ").unwrap();
        make(&c, name, colour);
        // 같은 글은 그 모델이고, 다음 세대의 글은 그 모델이 아니라 제 이름의 새 모델이에요
        let one = format!("{name} {colour}");
        let f = find(&c, "", text);
        assert_eq!(
            cands(&f).first().or(picked(&f).as_ref()),
            Some(&one),
            "{text:?}"
        );
        assert!(learns(&c, "", text, &one), "{text:?}");
        let f = find(&c, "", next);
        assert_eq!(what(&f), (None, None), "{next:?}");
        assert!(!cands(&f).contains(&one), "{next:?} {:?}", cands(&f));
        assert_eq!(suggest(&c, "", next).as_deref(), Some(next_new), "{next:?}");
        assert!(!learns(&c, "", next, &one), "{next:?}");
    }
    let c = table(PHONES);
    for text in [
        // 세대가 없어요
        "울트라 256 블랙",
        "갤럭시 울트라 256G 블랙",
        "플립 512 네이비",
        "프맥 128 실버",
        "엑스커버 128 블랙",
        "엑스커버 2대 128 블랙",
        // 어느 것이 세대인지 몰라요
        "17. 키즈폰2 64 블루",
        "김가상 3 S27 256 블랙",
        "춘식이2 키즈폰3 64 블루",
        "128 엑스커버7 블랙",
    ] {
        assert_eq!(suggest(&c, "", text), None, "{text:?}");
    }
    // 만든 곳 앞의 말은 사람 이름이에요
    assert_eq!(
        suggest(&c, "", "김가상 1 아이폰 18 프로 256 실버").as_deref(),
        Some("아이폰 18 프로 256G / 실버")
    );
    // 이름과 떨어진 번호는 대수나 차례예요. 그 번호의 모델로 저절로 고르지도, 기억하지도 않아요
    make(&c, "키즈폰 2 64G", "블루");
    make(&c, "레드미 14 128G", "블랙");
    for (text, one) in [
        ("키즈폰 64 블루 2", "키즈폰 2 64G 블루"),
        ("2. 키즈폰 64 블루", "키즈폰 2 64G 블루"),
        ("레드미 128 블랙 14", "레드미 14 128G 블랙"),
    ] {
        let f = find(&c, "", text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(cands(&f).first().map(String::as_str), Some(one), "{text:?}");
        assert!(!learns(&c, "", text, one), "{text:?}");
    }
    // 용량이나 색을 먼저 적어도 이름에 붙은 번호는 세대예요
    for text in ["키즈폰2 64 블루 3", "64 키즈폰2 블루", "블루 키즈폰 2 64"] {
        let f = find(&c, "", text);
        let one = picked(&f).or(cands(&f).first().cloned());
        assert_eq!(one.as_deref(), Some("키즈폰 2 64G 블루"), "{text:?}");
        assert!(learns(&c, "", text, "키즈폰 2 64G 블루"), "{text:?}");
    }
}

/// 사람이 줄여 지은 이름들.
const SHORT_NAMES: &[Phone] = &[
    ("S26울 256", None, None, &["블랙", "화이트"]),
    ("S26플 256G", None, None, &["블랙"]),
    ("S27U 256G", None, None, &["블랙"]),
    ("갤럭시 S25울 512", None, None, &["블랙"]),
    ("폴드9 U 256G", None, None, &["네이비"]),
    ("아이폰 16플 128", None, None, &["블랙", "핑크"]),
    ("아이폰 15 플 128", None, None, &["블랙"]),
    ("아이폰 17프 256", None, None, &["실버", "딥 블루"]),
    ("아이폰 17A 256", None, None, &["스카이 블루"]),
    ("아이폰 18P 256", None, None, &["실버"]),
    ("19P 256G", None, None, &["실버"]),
    ("픽셀 9A 128G", None, None, &["블랙"]),
    ("SM-S938N_256G (S25울)", None, None, &["블랙"]),
    ("UIP15PL-256 (아이폰 15플 256)", None, None, &["블랙"]),
];

/// 표의 모든 모델은 제 이름과 제 색을 적은 글로 나와요. 이름에 줄임말이 들었어도 그래야 해요: 제 이름과도 안 맞으면 만든 모델을 또
/// 만들라고 해요.
#[test]
fn every_model_answers_to_its_own_name() {
    let own = |rows: &[Phone]| {
        let c = table(rows);
        for (name, _, _, colours) in rows {
            for colour in *colours {
                let text = format!("{name} {colour}");
                let one = format!("{} {colour}", name.split('(').next().unwrap().trim());
                let got = what(&find(&c, "", &text));
                assert_eq!(got, (Some(one.clone()), Some("name")), "{text:?}");
                assert!(learns(&c, "", &text, &one), "{text:?}");
            }
        }
    };
    own(PHONES);
    own(SHORT_NAMES);
    for row in SHORT_NAMES {
        own(&[*row]);
    }

    // 뜻이 하나뿐인 줄임말은 풀어 적은 글로도 그 모델이에요. 갈래가 없는 글은 그 모델이 아니에요
    for (name, colour, text, plain, new) in [
        (
            "S26울 256",
            "블랙",
            "S26 울트라 256 블랙",
            "S26 256 블랙",
            "S26 256G",
        ),
        (
            "S26플 256G",
            "블랙",
            "S26+ 256 블랙",
            "S26 256 블랙",
            "S26 256G",
        ),
        (
            "S27U-256",
            "블랙",
            "S27 울트라 256 블랙",
            "S27 256 블랙",
            "S27 256G",
        ),
        (
            "아이폰 16플 128",
            "블랙",
            "아이폰16 플러스 128 블랙",
            "아이폰16 128 블랙",
            "아이폰 16 128G",
        ),
        (
            "아이폰 17프 256",
            "실버",
            "아이폰17 프로 256 실버",
            "아이폰17 256 실버",
            "아이폰 17 256G",
        ),
    ] {
        let c = table(&[]);
        make(&c, name, colour);
        let one = format!("{name} {colour}");
        let f = find(&c, "", text);
        assert_eq!(what(&f), (Some(one), Some("name")), "{name:?}: {text:?}");
        let f = find(&c, "", plain);
        assert_eq!(what(&f), (None, None), "{name:?}: {plain:?}");
        let got = f.suggest.map(|s| s.model_name);
        assert_eq!(got.as_deref(), Some(new), "{name:?}: {plain:?}");
    }
}

/// 권한 대로 만든 뒤에는 같은 글도, 풀어 적은 글도 그 모델이에요. 줄임말 그대로 권하면(`S27 울 256G`) 다음에 온 `S27 울트라`가 두 번째
/// 모델이 돼요.
#[test]
fn a_model_made_as_suggested_is_found_again() {
    for (text, name, colour, full) in [
        (
            "S27울 256 블랙",
            "S27 울트라 256G",
            "블랙",
            "S27 울트라 256 블랙",
        ),
        (
            "S27 울 256 블랙",
            "S27 울트라 256G",
            "블랙",
            "S27 울트라 256 블랙",
        ),
        (
            "S27U 256 블랙",
            "S27 울트라 256G",
            "블랙",
            "갤럭시 S27울트라 256G 블랙",
        ),
        ("S27플 256 블랙", "S27 플러스 256G", "블랙", "S27+ 256 블랙"),
        (
            "갤럭시 S27울 512 블랙 1",
            "갤럭시 S27 울트라 512G",
            "블랙",
            "S27 울트라 512 블랙",
        ),
        (
            "폴드9U 256 네이비",
            "폴드 9 울트라 256G",
            "네이비",
            "폴드9 울트라 256 네이비",
        ),
        (
            "1. S27울 256 블랙",
            "S27 울트라 256G",
            "블랙",
            "S27 울트라 256 블랙",
        ),
        (
            "아이폰 18플 128 블랙",
            "아이폰 18 플러스 128G",
            "블랙",
            "18 플러스 128 블랙",
        ),
        (
            "18플 128 블랙",
            "18 플러스 128G",
            "블랙",
            "18 플러스 128 블랙",
        ),
        ("18프 256 실버", "18 프로 256G", "실버", "18 프로 256 실버"),
        ("18A 256 블랙", "18 에어 256G", "블랙", "18 에어 256 블랙"),
        // 하나로 못 정하는 줄임말과 갈래가 아닌 글자(픽셀 9A)는 적힌 그대로예요
        ("18P 256 실버", "18P 256G", "실버", "18P 256G 실버"),
        (
            "픽셀 9A 128 블랙",
            "픽셀 9A 128G",
            "블랙",
            "픽셀9A 128GB 블랙",
        ),
    ] {
        let c = table(PHONES);
        let f = find(&c, "", text);
        let got = f.suggest.map(|s| (s.model_name, s.colour));
        assert_eq!(got, Some((name.into(), colour.into())), "{text:?}");
        make(&c, name, colour);
        let one = format!("{name} {colour}");
        let f = find(&c, "", full);
        assert_eq!(picked(&f).as_ref(), Some(&one), "{text:?}: {full:?}");
        let f = find(&c, "", text);
        assert_eq!(
            cands(&f).first().or(picked(&f).as_ref()),
            Some(&one),
            "{text:?}"
        );
        assert_eq!(f.suggest, None, "{text:?}");
        assert!(learns(&c, "", text, &one), "{text:?}");
        kept_as(&c, text, &one);
        assert_eq!(picked(&find(&c, "", text)).as_ref(), Some(&one), "{text:?}");
    }
}

/// 새 색으로 권하는 것은 색의 말뿐이에요. 사람 이름 · 매장 · 일정(`신규`)의 말로 색을 만들면 안 되고, 그 말을 뺀 색이 이미 있으면 새로
/// 만들 것이 아니라 그 모델이 후보예요.
#[test]
fn only_a_colour_word_is_suggested_as_a_new_colour() {
    let c = table(PHONES);
    let pro = "UIP17PR-256 (아이폰 17 프로 256G)";
    for (text, want) in [
        // 표에 있는 이름
        ("S26 256 창동 블랙", None),
        ("S26 256 신규", None),
        ("S26 256 택배", None),
        ("S26 256 김가상 창동", None),
        (
            "S26 256 창동 네이비 신규",
            Some(("SM-S942N_256G", "네이비")),
        ),
        ("17프로 256 김가상 네이비", Some((pro, "네이비"))),
        ("17프로 256 새벽빛", Some((pro, "새벽빛"))),
        ("17프로 256 김가상 새벽빛", Some((pro, "새벽빛"))),
        ("17프로 256 미스틱 실버", Some((pro, "미스틱 실버"))),
        // 표에 없는 이름
        ("S27 256 신규", None),
        ("S27 256 김가상 택배", None),
        ("S27 256 김가상 네이비", Some(("S27 256G", "네이비"))),
        ("S27 256 신규 새벽빛", Some(("S27 256G", "새벽빛"))),
        (
            "S27 256 라이트 블루 창동",
            Some(("S27 256G", "라이트 블루")),
        ),
        // 제트는 플립의 Z예요
        ("제트 플립9 256 실버", Some(("Z 플립 9 256G", "실버"))),
        ("플립9 256 제트 블랙", Some(("플립 9 256G", "제트 블랙"))),
    ] {
        let f = find(&c, "", text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        let got = f.suggest.as_ref();
        let got = got.map(|s| (s.model_name.as_str(), s.colour.as_str()));
        assert_eq!(got, want, "{text:?}");
    }
    let f = find(&c, "samsung", "S26 256 창동 블랙");
    assert_eq!(cands(&f)[0], "SM-S942N_256G 블랙");
}

/// 표에는 부르는 이름만 있고 글은 코드인 때도 있어요. 코드가 부르는 이름의 모델이 있으면 새로 만들 것이 아니라 그 모델이 후보예요.
#[test]
fn a_code_finds_a_model_that_only_has_its_name() {
    let rows: &[Phone] = &[
        ("갤럭시 S26 256G", None, None, &["블랙", "화이트"]),
        ("갤럭시 S26 512G", None, None, &["블랙"]),
        ("갤럭시 S26 울트라 256G", None, None, &["블랙"]),
        ("갤럭시 Z 폴드8 울트라 512G", None, None, &["블랙"]),
        ("갤럭시 A36 128G", None, None, &["블랙"]),
    ];
    let c = table(rows);
    for (text, want) in [
        ("SM-S942N 256 블랙", "갤럭시 S26 256G 블랙"),
        ("SM-S942N_256G 블랙", "갤럭시 S26 256G 블랙"),
        ("s942n512 블랙", "갤럭시 S26 512G 블랙"),
        ("S948 256 블랙 1", "갤럭시 S26 울트라 256G 블랙"),
        ("SM-F976N 512 블랙", "갤럭시 Z 폴드8 울트라 512G 블랙"),
        ("SM-A366N 128 블랙", "갤럭시 A36 128G 블랙"),
    ] {
        let f = find(&c, "samsung", text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert_eq!(
            cands(&f).first().map(String::as_str),
            Some(want),
            "{text:?}"
        );
        assert_eq!(f.suggest, None, "{text:?}");
        assert!(learns(&c, "samsung", text, want), "{text:?}");
        kept_as(&c, text, want);
        let got = what(&find(&c, "samsung", text));
        assert_eq!(got, (Some(want.into()), Some("text")), "{text:?}");
    }
    // 용량이나 색을 안 적은 글도 새 모델이 아니라 그 이름의 모델이 후보예요
    for text in ["SM-S942N 256", "SM-S942N 블랙", "SM-S942N"] {
        let f = find(&c, "samsung", text);
        assert_eq!(what(&f), (None, None), "{text:?}");
        assert!(
            cands(&f)[0].starts_with("갤럭시 S26 "),
            "{text:?} {:?}",
            cands(&f)
        );
    }
    // 새 색은 있는 이름에 더하고, 표에 없는 용량 · 기종은 코드로 권해요
    for (text, name, colour) in [
        ("SM-S942N 256 네이비", "갤럭시 S26 256G", "네이비"),
        ("SM-S942N 1T 블랙", "SM-S942N_1T", "블랙"),
        ("SM-S947N 256 블랙", "SM-S947N_256G", "블랙"),
        ("SM-S952N 256 블랙", "SM-S952N_256G", "블랙"),
    ] {
        let f = find(&c, "samsung", text);
        let new = f.suggest.as_ref();
        let new = new.map(|s| (s.model_name.as_str(), s.colour.as_str()));
        assert_eq!(new, Some((name, colour)), "{text:?}");
    }
}
