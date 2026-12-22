//! 계획 3a Task 4: 10분 바뀐 줄 백업(판 번호마다 A·B)과 바뀐 줄 더하기. Review Focus 1: 전체 + 바뀐 줄로 되살린
//! DB가 지금 DB와 같아요.

use goodphone_server::backup::{self, delta, full, Manifest};
use goodphone_server::db::schema;
use goodphone_server::db::settings;
use goodphone_server::door::CallClass;
use goodphone_server::ids;
use goodphone_server::ops;
use goodphone_server::restore::pick_from_list;
use goodphone_server::testkit::{seed, Opts, TestServer, T0};
use rusqlite::{params, Connection};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::Path;

const MIN: i64 = 60_000;
const DAY: i64 = 86_400_000;

/// 뒤의 일(`hello`·명단)이 DB를 건드리지 않게 끄고 띄워요. 설치는 끝난 것으로 해요.
fn server() -> TestServer {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    ops::mark_setup_done(&ts.state.cfg, T0).expect("설치 끝");
    ts
}

fn epoch(ts: &TestServer) -> String {
    ts.state.settings.epoch()
}

fn meta_chg(conn: &Connection) -> i64 {
    conn.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))
        .expect("meta")
}

fn cell(v: rusqlite::types::ValueRef<'_>) -> Value {
    use rusqlite::types::ValueRef;
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => json!(i),
        ValueRef::Real(f) => json!(f),
        ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
        ValueRef::Blob(b) => json!(format!("blob:{}", ids::hex(b))),
    }
}

/// `schema::tracked()` + `events`의 모든 줄(기본 키 차례)과 `meta.chg`. 판 2의 표도 들어가요(계획 2A Task 1).
fn dump(conn: &Connection) -> Value {
    let mut out = Map::new();
    for table in schema::tracked().chain(["events"]) {
        let mut pk: Vec<(i64, String)> = conn
            .prepare(&format!("PRAGMA table_info(\"{table}\")"))
            .expect("표")
            .query_map([], |r| Ok((r.get::<_, i64>(5)?, r.get::<_, String>(1)?)))
            .expect("칸")
            .map(|x| x.expect("칸"))
            .filter(|(p, _)| *p > 0)
            .collect();
        pk.sort();
        let order: Vec<String> = pk.into_iter().map(|(_, c)| format!("\"{c}\"")).collect();
        let mut stmt = conn
            .prepare(&format!(
                "SELECT * FROM \"{table}\" ORDER BY {}",
                order.join(", ")
            ))
            .expect("줄");
        let n = stmt.column_count();
        let rows: Vec<Value> = stmt
            .query_map([], |r| {
                Ok(Value::Array(
                    (0..n).map(|i| cell(r.get_ref(i).expect("값"))).collect(),
                ))
            })
            .expect("줄")
            .map(|x| x.expect("줄"))
            .collect();
        out.insert(table.to_string(), Value::Array(rows));
    }
    out.insert("meta.chg".into(), json!(meta_chg(conn)));
    Value::Object(out)
}

/// 가짜 드라이브의 전체를 받아 풀어서 `path`에 써요.
fn restore_full(ts: &TestServer, m: &Manifest, path: &Path) {
    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 full");
    let gz: Vec<u8> = folder.parts.values().flatten().copied().collect();
    let bytes = backup::gunzip(&gz, 1 << 30).expect("gunzip");
    fs::write(path, bytes).expect("쓰기");
}

fn open(path: &Path) -> Connection {
    let conn = Connection::open(path).expect("열기");
    conn.pragma_update(None, "foreign_keys", "ON")
        .expect("pragma");
    conn.pragma_update(None, "recursive_triggers", "ON")
        .expect("pragma");
    conn
}

fn full(ts: &TestServer) -> Manifest {
    ts.run(full::run_full(&ts.state))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"))
}

fn unit_id(ts: &TestServer, number: &str) -> i64 {
    let number = number.to_string();
    ts.read(move |c| {
        c.query_row(
            "SELECT unit_id FROM units WHERE number = ?1",
            [number],
            |r| r.get(0),
        )
        .expect("폰")
    })
}

#[test]
fn full_plus_delta_equals_live() {
    let ts = server();
    // 전체 전에 있어야 하는 것: 번호를 서로 바꿀 두 폰, 이름을 바꿀 위치, 거래처, 매장 짝, PC 기기.
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "5550001", None), ("samsung", "5550002", None)],
        "2026-12-01",
    );
    let (x, y) = (unit_id(&ts, "5550001"), unit_id(&ts, "5550002"));
    let test_place = seed::place(&ts, "시험위치", 9);
    let supplier = seed::supplier(&ts, "델타거래처", None);
    seed::alias(&ts, "시험매장", test_place);
    let device: i64 = ts
        .write(|tx| {
            tx.execute(
                "INSERT INTO devices(kind, install_id, person, state, first_seen_at, last_seen_at)
                 VALUES ('pc', 'test-browser-1', '관리자', 'approved', ?1, ?1)",
                [T0],
            )?;
            Ok::<_, rusqlite::Error>(tx.last_insert_rowid())
        })
        .expect("기기");
    let m = full(&ts);
    let base_chg = m.chg_max.expect("chg_max");

    let places = ["본점", "창동", "다산"];
    let states = ["stock", "pending", "transit"];
    let mut sessions: Vec<i64> = Vec::new();
    let mut x_lcg: u64 = 0x2545_F491_4F6C_DD1D;
    let mut next = move || {
        x_lcg = x_lcg
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (x_lcg >> 33) as usize
    };
    for i in 0..200usize {
        let t = T0 + i as i64 * 1000;
        if i == 100 {
            // 두 폰의 번호를 서로 바꿔요: 셋째 임시 번호를 거쳐, 끝난 줄끼리는 겹치지 않지만 바뀐 차례로 더하면
            // units_live·units_batch_number가 잠깐 겹쳐요.
            ts.write(|tx| {
                tx.execute(
                    "UPDATE units SET number = '5559999' WHERE unit_id = ?1",
                    [x],
                )?;
                tx.execute(
                    "UPDATE units SET number = '5550001' WHERE unit_id = ?1",
                    [y],
                )?;
                tx.execute(
                    "UPDATE units SET number = '5550002' WHERE unit_id = ?1",
                    [x],
                )
            })
            .expect("번호 바꾸기");
            continue;
        }
        match next() % 8 {
            0 => {
                let number = format!("{}", 6_000_000 + i);
                seed::batch(
                    &ts,
                    places[next() % 3],
                    states[next() % 3],
                    &[("samsung", &number, None)],
                    "2026-12-02",
                );
            }
            1 => {
                ts.write(|tx| {
                    tx.execute(
                        "UPDATE places SET name = ?1 WHERE place_id = ?2",
                        params![format!("시험위치{i}"), test_place],
                    )
                })
                .expect("위치 이름");
            }
            2 => {
                ts.write(|tx| {
                    tx.execute(
                        "UPDATE suppliers SET active = 1 - active WHERE supplier_id = ?1",
                        [supplier],
                    )
                })
                .expect("거래처");
            }
            3 => {
                ts.write(|tx| {
                    tx.execute(
                        "UPDATE place_alias SET deleted = 1 WHERE store = '시험매장'",
                        [],
                    )?;
                    tx.execute(
                        "INSERT INTO place_alias(store, place_id) VALUES ('시험매장', ?1)
                         ON CONFLICT(store) DO UPDATE SET deleted = 0, place_id = excluded.place_id",
                        [test_place],
                    )
                })
                .expect("매장 짝");
            }
            4 => {
                ts.write(|tx| {
                    settings::set_json(tx, "carriers", &json!(["SKT", "KT", format!("LGU{i}")]))
                })
                .expect("설정");
            }
            5 => {
                let id = ts
                    .write(|tx| {
                        tx.execute(
                            "INSERT INTO sessions(token_hash, kind, scope, device_id, name, role,
                                 created_at, last_used_at, expires_at)
                             VALUES (?1, 'key', 'pc', ?2, '김시험', 'staff', ?3, ?3, ?4)",
                            params![
                                ids::sha256_hex(format!("tok{i}").as_bytes()),
                                device,
                                t,
                                t + 3_600_000
                            ],
                        )?;
                        Ok::<_, rusqlite::Error>(tx.last_insert_rowid())
                    })
                    .expect("세션");
                sessions.push(id);
            }
            6 => {
                if let Some(&id) = sessions.get(next() % sessions.len().max(1)) {
                    ts.write(|tx| {
                        tx.execute(
                            "UPDATE sessions SET ended_at = ?1, ended_why = 'logout' WHERE session_id = ?2",
                            params![t, id],
                        )
                    })
                    .expect("세션 끝");
                }
            }
            _ => {
                ts.write(|tx| {
                    tx.execute(
                        "INSERT INTO events(at, kind, actor_role, reason) VALUES (?1, 'test_note', 'system', ?2)",
                        params![t, format!("n{i}")],
                    )
                })
                .expect("기록");
            }
        }
    }
    let (bundle, chg_max) = ts
        .read(move |c| delta::collect(c, base_chg))
        .expect("모으기");
    let live = ts.read(dump);
    assert_eq!(chg_max, live["meta.chg"].as_i64().expect("chg"));
    assert_eq!(bundle["v"], json!(1));
    assert_eq!(bundle["from_chg"], json!(base_chg));
    let names: Vec<&str> = bundle["tables"]
        .as_array()
        .expect("표")
        .iter()
        .map(|t| t["name"].as_str().expect("이름"))
        .collect();
    // 판 2에서 더한 표가 판 1 표 뒤, `events` 앞에 와요(계획 2A Task 1).
    let mut want: Vec<&str> = schema::tracked().collect();
    want.push("events");
    assert_eq!(names, want);

    let dir = tempfile::tempdir().expect("임시 폴더");
    let path = dir.path().join("restored.sqlite");
    restore_full(&ts, &m, &path);
    let mut conn = open(&path);
    assert_ne!(dump(&conn), live, "전체만으로는 지금과 달라야 해요");
    let applied = delta::apply(&mut conn, &bundle).unwrap_or_else(|e| panic!("더하기: {e:?}"));
    assert!(applied > 0);
    let restored = dump(&conn);
    for (table, rows) in live.as_object().expect("표") {
        assert!(restored[table] == *rows, "{table}이(가) 달라요");
    }
    assert!(restored == live);
}

/// 점검 OPSSAFE-1: 되살릴 전체(F2)가 바뀐 줄의 바탕(F1)보다 새것이어도 더한 결과가 지금 DB와 똑같아요. 바뀐 줄에는 F1
/// 뒤에 바뀐 줄이 모두 들어 있어서, F2에도 이미 있는 줄은 그대로 두고 그 뒤의 것만 새로 들어가요.
#[test]
fn older_base_delta_on_a_newer_full_equals_live() {
    let ts = server();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "5550001", None), ("samsung", "5550002", None)],
        "2026-12-01",
    );
    let (x, y) = (unit_id(&ts, "5550001"), unit_id(&ts, "5550002"));
    let number = |unit: i64, to: &'static str| {
        ts.write(move |tx| {
            tx.execute(
                "UPDATE units SET number = ?1 WHERE unit_id = ?2",
                params![to, unit],
            )
        })
        .expect("번호");
    };
    let note = |text: &'static str| {
        ts.write(move |tx| {
            tx.execute(
                "INSERT INTO events(at, kind, actor_role, reason) VALUES (?1, 'test_note', 'system', ?2)",
                params![T0, text],
            )
        })
        .expect("기록");
    };
    let f1 = full(&ts);
    // F1과 F2 사이: F2에도, F1을 바탕으로 한 바뀐 줄에도 똑같이 들어 있는 줄들이에요.
    number(x, "5550003");
    seed::supplier(&ts, "사이거래처", None);
    note("사이");
    ts.clock.add(MIN);
    let f2 = full(&ts);
    assert_ne!(f1.backup_id, f2.backup_id);
    // F2 뒤: 바뀐 줄에만 있어요. 사이에 바뀐 폰(x)도 한 번 더 바뀌고, 두 폰의 번호가 맞물려요.
    number(y, "5550004");
    number(x, "5550002");
    seed::supplier(&ts, "뒤거래처", None);
    note("뒤");
    let after = f1.chg_max.expect("chg_max");
    let (bundle, chg_max) = ts.read(move |c| delta::collect(c, after)).expect("모으기");
    let f2_chg = f2.chg_max.expect("chg_max");
    assert!(
        after < f2_chg && f2_chg < chg_max,
        "{after} {f2_chg} {chg_max}"
    );
    let live = ts.read(dump);

    let dir = tempfile::tempdir().expect("임시 폴더");
    let path = dir.path().join("restored.sqlite");
    restore_full(&ts, &f2, &path);
    let mut conn = open(&path);
    delta::apply(&mut conn, &bundle).unwrap_or_else(|e| panic!("더하기: {e:?}"));
    let restored = dump(&conn);
    for (table, rows) in live.as_object().expect("표") {
        assert!(
            restored[table] == *rows,
            "{table}이(가) 달라요\n되살린 것: {}\n지금 것: {rows}",
            restored[table]
        );
    }
    assert!(restored == live);
}

#[test]
fn delta_due_rules() {
    let ts = server();
    let st = &ts.state;
    let t = T0 + 10 * MIN;
    assert!(delta::delta_due(st, t).is_none(), "full 전");
    ts.clock.set(t);
    full(&ts);
    assert!(delta::delta_due(st, t).is_none(), "바뀜 없음");
    seed::supplier(&ts, "바뀜1", None);
    let plan = delta::delta_due(st, t).expect("바뀜 있음");
    assert_eq!(plan.slot, 'A');
    ts.run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("delta: {e:?}"));
    seed::supplier(&ts, "바뀜2", None);
    assert!(delta::delta_due(st, t + 9 * MIN).is_none(), "10분 안");
    let t2 = t + 11 * MIN;
    let plan = delta::delta_due(st, t2).expect("11분 뒤");
    assert_eq!(plan.slot, 'B');
    ts.clock.set(t2);
    ts.run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("delta: {e:?}"));
    // 바뀐 것이 없으면 10분이 지나도 안 해요.
    assert!(delta::delta_due(st, t2 + 11 * MIN).is_none());
    seed::supplier(&ts, "바뀜3", None);
    let plan = delta::delta_due(st, t2 + 11 * MIN).expect("또 바뀜");
    assert_eq!(plan.slot, 'A');
    ts.run(settings::rotate_epoch(st)).expect("판 번호");
    assert!(
        delta::delta_due(st, t2 + 30 * MIN).is_none(),
        "새 판 번호의 full 전"
    );
}

/// 점검 LONGRUN-4 · SRVCORE-2: 시계가 앞섰을 때의 바뀐 줄 백업이 앞날로 남아도 그 뒤의 10분 백업을 막지 않고, 10분 쉼도
/// 그대로 지켜요.
#[test]
fn a_delta_dated_ahead_does_not_block_or_loop() {
    let ts = server();
    let st = &ts.state;
    full(&ts);
    let run = |at: i64| {
        ts.clock.set(at);
        let plan = delta::delta_due(st, at).expect("바뀜 있음");
        ts.run(delta::run_delta(st, plan))
            .unwrap_or_else(|e| panic!("delta: {e:?}"))
    };
    seed::supplier(&ts, "앞날바뀜", None);
    assert_eq!(run(T0 + 2 * DAY).backup_id, format!("delta-{}-A", epoch(&ts)));
    // 시계가 맞았어요. 바뀐 것이 없으면 안 하고, 있으면 해요.
    let t = T0 + 5 * MIN;
    ts.clock.set(t);
    assert!(delta::delta_due(st, t).is_none(), "바뀜 없음");
    seed::supplier(&ts, "바뀜1", None);
    assert_eq!(run(t).backup_id, format!("delta-{}-B", epoch(&ts)));
    seed::supplier(&ts, "바뀜2", None);
    assert!(delta::delta_due(st, t + 9 * MIN).is_none(), "10분 안");
    assert!(delta::delta_due(st, t + 11 * MIN).is_some(), "11분 뒤");
}

/// 검토 SRVCORE-2: 되살리기 목록은 판 번호마다 두 자리 가운데 `created_at`이 큰 것 하나만 줘요. 시계가 앞섰을 때 올린 것이
/// 앞날로 남아 있으면 시계를 맞춘 뒤의 새것이 목록에 안 나와서, 되살리면 그 사이에 한 일이 말없이 빠졌어요. 이제 새 바뀐
/// 줄의 `created_at`은 늘 다른 자리의 것보다 커요. 두 자리가 다 앞날이어도 바로 다음 것부터 맞아요.
#[test]
fn the_newest_delta_is_listed_after_the_clock_is_right() {
    let ts = server();
    let st = &ts.state;
    full(&ts);
    let run = |at: i64, name: &str| {
        ts.clock.set(at);
        seed::supplier(&ts, name, None);
        let plan = delta::delta_due(st, at).expect("바뀜 있음");
        ts.run(delta::run_delta(st, plan))
            .unwrap_or_else(|e| panic!("{name}: {e:?}"))
    };
    // 목록에도, 되살리기가 고르는 것에도 방금 올린 것이 나와요.
    let picked = |m: &Manifest| {
        let list = ts
            .run(st.door.call_without_epoch(
                "backup_list",
                json!({"admin_pin": "735190"}),
                CallClass::BackupPart,
            ))
            .expect("목록");
        let pick = pick_from_list(&list, Some(&epoch(&ts))).expect("고르기");
        assert_eq!(pick.delta.as_deref(), Some(m.backup_id.as_str()));
        assert_eq!(
            list["epochs"][0]["delta"]["chg_max"],
            json!(ts.read(meta_chg))
        );
    };
    let ahead = run(T0 + 2 * DAY, "앞날바뀜1");
    assert_eq!(ahead.created_at, T0 + 2 * DAY, "보통 때는 그때 그대로");
    picked(&ahead);
    // 시계가 맞았어요: 다른 자리에 올린 새것이 나와요.
    picked(&run(T0 + 5 * MIN, "바뀜1"));
    // 두 자리가 다 앞날이에요.
    run(T0 + 3 * DAY, "앞날바뀜2");
    run(T0 + 3 * DAY + 11 * MIN, "앞날바뀜3");
    picked(&run(T0 + 20 * MIN, "바뀜2"));
    picked(&run(T0 + 31 * MIN, "바뀜3"));
    // 진짜 때가 앞날로 적힌 때를 지나면 다시 그때 그대로예요.
    let later = run(T0 + 4 * DAY, "바뀜4");
    assert_eq!(later.created_at, T0 + 4 * DAY);
    picked(&later);
}

#[test]
fn delta_round_trip_on_drive() {
    let ts = server();
    let st = &ts.state;
    let fm = full(&ts);
    seed::supplier(&ts, "바뀜1", None);
    let plan = delta::delta_due(st, ts.state.clock.now_ms()).expect("바뀜 있음");
    let m = ts
        .run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("delta: {e:?}"));
    let e = epoch(&ts);
    assert_eq!(m.backup_id, format!("delta-{e}-A"));
    let folder = ts
        .door
        .drive_backups()
        .into_iter()
        .find(|f| f.backup_id == m.backup_id)
        .expect("드라이브의 delta");
    let manifest = folder.manifest.expect("다 모임");
    assert_eq!(manifest["base_backup_id"], json!(fm.backup_id));
    let live_chg = ts.read(meta_chg);
    assert_eq!(manifest["chg_max"], json!(live_chg));
    assert_eq!(m.chg_max, Some(live_chg));
    // PC 안 사본도 같은 것이에요.
    let local = st.cfg.backup_dir().join("local").join(&m.backup_id);
    let (lm, bytes) = backup::read_folder(&local).expect("PC 안 사본");
    assert_eq!(lm, m);
    let bundle: Value =
        serde_json::from_slice(&backup::gunzip(&bytes, 1 << 30).expect("gunzip")).expect("JSON");
    assert_eq!(bundle["chg_max"], json!(live_chg));

    let list = ts
        .run(st.door.call_without_epoch(
            "backup_list",
            json!({"admin_pin": "735190"}),
            CallClass::Person,
        ))
        .expect("목록");
    assert_eq!(list["epochs"][0]["delta"]["backup_id"], json!(m.backup_id));
    assert_eq!(
        list["epochs"][0]["fulls"][0]["backup_id"],
        json!(fm.backup_id)
    );
}

#[test]
fn apply_refuses_bad_shape() {
    let ts = server();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "7770001", None)],
        "2026-12-01",
    );
    let m = full(&ts);
    let dir = tempfile::tempdir().expect("임시 폴더");
    let path = dir.path().join("restored.sqlite");
    restore_full(&ts, &m, &path);
    let mut conn = open(&path);
    let before = dump(&conn);

    let code = |r: Result<usize, backup::BackupErr>| r.err().map(|e| e.code());
    let v2 = json!({"v": 2, "from_chg": 0, "chg_max": 1, "tables": []});
    assert_eq!(
        code(delta::apply(&mut conn, &v2)).as_deref(),
        Some("delta_shape")
    );
    let nope = json!({"v": 1, "from_chg": 0, "chg_max": 1,
        "tables": [{"name": "nope", "columns": ["a"], "rows": [[1]]}]});
    assert_eq!(
        code(delta::apply(&mut conn, &nope)).as_deref(),
        Some("delta_shape")
    );
    let col = json!({"v": 1, "from_chg": 0, "chg_max": 1,
        "tables": [{"name": "places", "columns": ["place_id", "nope"], "rows": [[1, 2]]}]});
    assert_eq!(
        code(delta::apply(&mut conn, &col)).as_deref(),
        Some("delta_shape")
    );
    assert!(dump(&conn) == before);

    // 모양은 맞지만 다시 만든 고유 색인이 겹쳐요: 앞에서 더한 줄까지 모두 되돌려요.
    let (mut all, _) = delta::collect(&conn, 0).expect("모으기");
    let tables = all["tables"].as_array_mut().expect("표");
    let units = tables
        .iter_mut()
        .find(|t| t["name"] == json!("units"))
        .expect("units");
    let columns: Vec<String> = units["columns"]
        .as_array()
        .expect("칸")
        .iter()
        .map(|c| c.as_str().expect("칸").to_string())
        .collect();
    let mut twin = units["rows"][0].clone();
    let id_at = columns
        .iter()
        .position(|c| c == "unit_id")
        .expect("unit_id");
    let chg_at = columns.iter().position(|c| c == "chg").expect("chg");
    twin[id_at] = json!(999_999);
    twin[chg_at] = json!(1_000_000);
    units["rows"].as_array_mut().expect("줄").push(twin);
    // 앞의 표에도 바뀐 줄을 하나 넣어요(되돌림을 보려고).
    let places = tables
        .iter_mut()
        .find(|t| t["name"] == json!("places"))
        .expect("places");
    let name_at = places["columns"]
        .as_array()
        .expect("칸")
        .iter()
        .position(|c| c == "name")
        .expect("name");
    places["rows"][0][name_at] = json!("바뀐이름");
    assert_eq!(
        code(delta::apply(&mut conn, &all)).as_deref(),
        Some("delta_conflict")
    );
    assert!(dump(&conn) == before, "실패한 더하기가 남았어요");
}
